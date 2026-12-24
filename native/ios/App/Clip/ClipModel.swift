import Foundation

/// Which screen the Clip shows. Walks are not advertised outside the beta: nothing mentions one until the
/// server has said "member", and everyone else gets the website as it is.
@MainActor
final class ClipModel: ObservableObject {
    enum Screen: Equatable {
        case noSign          // opened without a sign's address
        case signIn(failed: Bool)
        case working(String)
        case walk(URL)       // a member's view
        case website(URL)    // not signed in by choice, or not a member
        case checkFailed     // could not tell: offline or an error
        case walkFailed      // a member, but the page did not load
        case websiteFailed
    }

    @Published private(set) var screen: Screen = .noSign

    private var invocation: WalkInvocation?
    private let signInSheet = SignIn()
    private var attempt = 0
    private var signingIn = false
    /// After a sign-out the next sign-in must ask who it is, not reuse Safari's session.
    private var signedOutHere = false

    func open(_ url: URL?) {
        guard let url = url, let next = WalkInvocation(url: url) else { return }
        invocation = next
        check()
    }

    func check() {
        guard let sign = invocation else { return }
        attempt += 1
        let mine = attempt
        guard let session = SessionStore.load() else {
            screen = .signIn(failed: false)
            return
        }
        screen = .working("Checking your account…")
        Task {
            let access = await BetaAPI.access(token: session.token)
            // A newer sign or retry has taken over.
            guard mine == attempt, invocation == sign else { return }
            switch access {
            case .member: screen = .walk(sign.pageURL)
            case .notMember: screen = .website(sign.pageURL)
            case .unknown: screen = .checkFailed
            case .signedOut:
                SessionStore.clear()
                screen = .signIn(failed: false)
            }
        }
    }

    /// The website as anyone sees it, with no sign-in.
    func showWebsite() {
        guard let sign = invocation else { return }
        attempt += 1
        screen = .website(sign.pageURL)
    }

    /// From the sign-in screen, or from the web page's own sign-in link. Over a web page the sheet leaves the
    /// page where it is, so cancelling returns to it. A stored token means they are asking to switch account.
    func signIn() {
        guard !signingIn else { return }
        signingIn = true
        attempt += 1
        let mine = attempt
        let freshAccount = signedOutHere || SessionStore.load() != nil
        let back = screen
        if case .signIn = back { screen = .working("Signing in…") }
        Task {
            defer { signingIn = false }
            do {
                let session = try await signInSheet.run(freshAccount: freshAccount)
                SessionStore.save(session)
                signedOutHere = false
                if mine == attempt { check() }
            } catch SignIn.Failure.cancelled {
                if mine == attempt { screen = back }
            } catch {
                if mine == attempt { screen = .signIn(failed: true) }
            }
        }
    }

    /// The web page's sign-out link: forget the token and carry on as the website.
    func signOut() {
        if let session = SessionStore.load() {
            Task { await BetaAPI.revoke(token: session.token) }
        }
        SessionStore.clear()
        signedOutHere = true
        showWebsite()
    }

    func pageDidFail() {
        switch screen {
        case .walk: screen = .walkFailed
        case .website: screen = .websiteFailed
        default: break
        }
    }
}
