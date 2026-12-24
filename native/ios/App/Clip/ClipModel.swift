import Foundation

/// Which screen the Clip shows. The walk is reached only through a membership answer of "member".
@MainActor
final class ClipModel: ObservableObject {
    enum Screen: Equatable {
        case noSign          // opened without a sign's address
        case signIn(failed: Bool)
        case working(String)
        case walk(URL)
        case noAccess
        case checkFailed     // could not tell: offline or an error
        case walkFailed      // a member, but the page did not load
    }

    @Published private(set) var screen: Screen = .noSign

    private var invocation: WalkInvocation?
    private let signInSheet = SignIn()
    private var attempt = 0

    func open(_ url: URL?) {
        guard let url = url, let next = WalkInvocation(url: url) else { return }
        invocation = next
        check()
    }

    func check() {
        guard invocation != nil else { return }
        guard let session = SessionStore.load() else {
            screen = .signIn(failed: false)
            return
        }
        attempt += 1
        let mine = attempt
        screen = .working("Checking your access…")
        Task {
            let access = await BetaAPI.access(token: session.token)
            // A newer sign or retry has taken over.
            guard mine == attempt, let walk = invocation else { return }
            switch access {
            case .member: screen = .walk(walk.pageURL)
            case .notMember: screen = .noAccess
            case .unknown: screen = .checkFailed
            case .signedOut:
                SessionStore.clear()
                screen = .signIn(failed: false)
            }
        }
    }

    func signIn(freshAccount: Bool = false) {
        attempt += 1
        let mine = attempt
        let back: Screen = screen == .noAccess ? .noAccess : .signIn(failed: false)
        screen = .working("Signing in…")
        Task {
            do {
                let session = try await signInSheet.run(freshAccount: freshAccount)
                SessionStore.save(session)
                if mine == attempt { check() }
            } catch SignIn.Failure.cancelled {
                if mine == attempt { screen = back }
            } catch {
                if mine == attempt { screen = .signIn(failed: true) }
            }
        }
    }

    func walkDidFail() {
        screen = .walkFailed
    }
}
