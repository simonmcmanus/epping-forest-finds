import Foundation
import WebKit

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

    /// Where the account screen has got to.
    enum AccountStep: Equatable {
        case ready, signingOut, deleting
        case failed  // deleting did not finish: still signed in
        case deleted
        case ended   // the sign-in had already ended
    }

    @Published private(set) var screen: Screen = .noSign
    /// Whether a token is held: every screen then offers the account screen.
    @Published private(set) var signedIn = SessionStore.load() != nil
    @Published private(set) var account: AccountStep = .ready
    @Published var showingAccount = false

    private var invocation: WalkInvocation?
    private let signInSheet = SignIn()
    private var attempt = 0
    private var signingIn = false
    private var accountBusy: Bool { account == .signingOut || account == .deleting }

    func open(_ url: URL?) {
        guard let url = url, let next = WalkInvocation(url: url) else { return }
        invocation = next
        check()
    }

    func check() {
        // Nothing loads while signing out or deleting; a sign scanned meanwhile is picked up afterwards.
        guard !accountBusy, let sign = invocation else { return }
        attempt += 1
        let mine = attempt
        let stored = SessionStore.load()
        signedIn = stored != nil
        guard let session = stored else {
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
                signedIn = false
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
        guard !signingIn, !accountBusy else { return }
        signingIn = true
        attempt += 1
        let mine = attempt
        let freshAccount = SessionStore.needsFreshSignIn || SessionStore.load() != nil
        let back = screen
        if case .signIn = back { screen = .working("Signing in…") }
        Task {
            defer { signingIn = false }
            do {
                let session = try await signInSheet.run(freshAccount: freshAccount)
                SessionStore.save(session)
                SessionStore.needsFreshSignIn = false
                // A sign scanned while the sheet was up is checked now that there is a session.
                check()
            } catch SignIn.Failure.cancelled {
                if mine == attempt { screen = back }
            } catch {
                if mine == attempt { screen = .signIn(failed: true) }
            }
        }
    }

    func openAccount() {
        if !accountBusy { account = .ready }
        showingAccount = true
    }

    /// Forgets the token at once, offline included; revoking it on the server is not waited for.
    func signOut() {
        guard !accountBusy, !signingIn else { return }
        account = .signingOut
        let session = SessionStore.load()
        Task {
            if let session = session {
                Task { await BetaAPI.logout(token: session.token) }
            }
            await discardSession()
            account = .ready
            showingAccount = false
        }
    }

    /// Only a sure "deleted" says so. Anything unfinished or unheard keeps the token, so it can be sent again.
    func deleteAccount() {
        guard !accountBusy, !signingIn else { return }
        guard let session = SessionStore.load() else {
            signedIn = false
            account = .ended
            return
        }
        account = .deleting
        let sign = invocation
        Task {
            switch await BetaAPI.deleteAccount(token: session.token) {
            case .deleted:
                await discardSession()
                account = .deleted
            case .signedOut:
                await discardSession()
                account = .ended
            case .failed:
                account = .failed
                if invocation != sign { check() }
            }
        }
    }

    /// Forgets the token and what the web view stored, and leaves any web page.
    private func discardSession() async {
        attempt += 1 // a membership answer still on its way is stale
        SessionStore.clear()
        SessionStore.needsFreshSignIn = true
        signedIn = false
        // The page goes before its data does.
        screen = .working("Signing out…")
        await WKWebsiteDataStore.default().removeData(ofTypes: WKWebsiteDataStore.allWebsiteDataTypes(),
                                                      modifiedSince: .distantPast)
        screen = invocation == nil ? .noSign : .signIn(failed: false)
    }

    func pageDidFail() {
        switch screen {
        case .walk: screen = .walkFailed
        case .website: screen = .websiteFailed
        default: break
        }
    }
}
