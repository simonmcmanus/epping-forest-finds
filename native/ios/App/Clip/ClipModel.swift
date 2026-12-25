import Foundation
import WebKit

/// Which screen the Clip shows. Walks are not advertised outside the beta: nothing mentions one until the
/// server has said "member", and everyone else gets the website as it is.
@MainActor
final class ClipModel: ObservableObject {
    enum Screen: Equatable {
        case noSign          // opened without a sign's address
        case signIn(SignInNote)
        case working(String)
        case walk(URL)       // a member's view
        case website(URL)    // not signed in by choice, or not a member
        case checkFailed     // could not tell: offline or an error
        case walkFailed      // a member, but the page did not load
        case websiteFailed
    }

    /// Why the sign-in screen is up.
    enum SignInNote: Equatable {
        case plain
        case failed   // the last attempt did not work
        case ended    // the token expired or is no longer accepted
        case deleted  // the account has gone
    }

    /// Where the account screen has got to.
    enum AccountStep: Equatable {
        case ready, signingOut, deleting
        case failed  // deleting did not finish: still signed in
        case deleted
        case ended   // the sign-in had already ended
    }

    @Published private(set) var screen: Screen = SessionStore.wipePending ? .working("Signing out…") : .noSign
    /// Whether a token is held: every screen then offers the account screen.
    @Published private(set) var signedIn = !SessionStore.wipePending && SessionStore.load() != nil
    @Published private(set) var account: AccountStep = .ready
    @Published private(set) var signingIn = false
    /// Signed out or deleted, and the web view's data is still being removed. True from the start when the last
    /// removal did not finish, so nothing loads and nobody signs in before it has.
    @Published private(set) var wiping = SessionStore.wipePending
    @Published var showingAccount = false

    private var invocation: WalkInvocation?
    private let signInSheet = SignIn()
    private var attempt = 0
    /// Why the last session was lost, until the next sign-in: the sign-in screen keeps saying so.
    private var lostSession: SignInNote?
    var hasSign: Bool { invocation != nil }
    private var accountBusy: Bool { wiping || account == .signingOut || account == .deleting }

    func open(_ url: URL?) {
        guard let url = url, let next = WalkInvocation(url: url) else { return }
        invocation = next
        check()
    }

    /// On launch: a removal the last run did not finish.
    func finishPendingWipe() async {
        guard SessionStore.wipePending else { return }
        SessionStore.clear()
        SessionStore.needsFreshSignIn = true
        await removeWebData()
        // A sign scanned meanwhile is picked up now.
        check()
    }

    /// On launch: an expired token is ended even when no sign has been scanned.
    func endExpiredSession() {
        guard !accountBusy, SessionStore.load()?.isExpired == true else { return }
        end(.ended)
    }

    func check() {
        // Nothing loads while signing out or deleting; a sign scanned meanwhile is picked up afterwards.
        guard !accountBusy else { return }
        attempt += 1
        let mine = attempt
        let stored = SessionStore.load()
        if stored?.isExpired == true {
            end(.ended)
            return
        }
        signedIn = stored != nil
        // Set again even if unchanged: a sign scanned meanwhile brings "Not now" with it.
        if stored == nil, let note = lostSession {
            screen = .signIn(note)
            return
        }
        guard let sign = invocation else {
            screen = .noSign
            return
        }
        guard let session = stored else {
            screen = .signIn(.plain)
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
            // Also how a deletion whose answer was lost is found out.
            case .signedOut(let deleted): await discardSession(deleted ? .deleted : .ended)
            }
        }
    }

    /// The website as anyone sees it, with no sign-in.
    func showWebsite() {
        guard let sign = invocation else { return }
        attempt += 1
        screen = .website(sign.pageURL)
    }

    /// From the sign-in screen, the account screen once a sign-in has ended, or the web page's own sign-in link.
    /// Over a web page the sheet leaves the page where it is, so cancelling returns to it. A stored token means
    /// they are asking to switch account.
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
                lostSession = nil
                showingAccount = false
                account = .ready
                // A sign scanned while the sheet was up is checked now that there is a session.
                check()
            } catch SignIn.Failure.cancelled {
                if mine == attempt { screen = back }
            } catch {
                if mine == attempt {
                    showingAccount = false
                    screen = .signIn(.failed)
                }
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
        attempt += 1 // a membership check still running must not load a page or clear anything
        let session = SessionStore.load()
        Task {
            if let session = session {
                Task { await BetaAPI.logout(token: session.token) }
            }
            await discardSession(nil)
            showingAccount = false
        }
    }

    /// Only a sure "deleted" says so. Anything unfinished or unheard keeps the token, so it can be sent again.
    func deleteAccount() {
        guard !accountBusy, !signingIn else { return }
        guard let session = SessionStore.load(), !session.isExpired else {
            end(.ended)
            return
        }
        account = .deleting
        attempt += 1 // as for signing out
        let sign = invocation
        Task {
            let result = await BetaAPI.deleteAccount(token: session.token)
            if result == .deleted {
                await discardSession(.deleted)
                return
            }
            // The answer may have been lost, or the token refused: /api/auth/me says whether the account has gone.
            if let deleted = await BetaAPI.signedOut(token: session.token) {
                await discardSession(deleted ? .deleted : .ended)
            } else if result == .signedOut {
                await discardSession(.ended)
            } else {
                account = .failed
                // The check this interrupted, or a sign scanned meanwhile, is picked up now.
                if case .working = screen {
                    check()
                } else if invocation != sign {
                    check()
                }
            }
        }
    }

    private func end(_ note: SignInNote) {
        Task { await discardSession(note) }
    }

    /// Forgets the token, leaves any web page, and has the next sign-in ask who is signing in. `note` says why,
    /// when the person did not ask to sign out. Signing out and deletion also remove everything the web view
    /// stored; a session that only ended keeps it (walk progress, reports not yet sent).
    private func discardSession(_ note: SignInNote?) async {
        guard !wiping else { return }
        attempt += 1 // a membership answer still on its way is stale
        // Recorded before the token goes: the process may die before the data has.
        if note != .ended { SessionStore.wipePending = true }
        SessionStore.clear()
        SessionStore.needsFreshSignIn = true
        signedIn = false
        lostSession = note
        if note != .ended {
            wiping = true
            // The page goes before its data does.
            screen = .working("Signing out…")
            // Time for SwiftUI to take the web view down (WalkWebView.dismantleUIView), so it writes nothing after.
            try? await Task.sleep(nanoseconds: 500_000_000)
            await removeWebData()
        }
        if let note = note {
            // Offers Sign in, sign or no sign.
            screen = .signIn(note)
            account = note == .deleted ? .deleted : .ended
        } else {
            screen = invocation == nil ? .noSign : .signIn(.plain)
            account = .ready
        }
    }

    private func removeWebData() async {
        await WKWebsiteDataStore.default().removeData(ofTypes: WKWebsiteDataStore.allWebsiteDataTypes(),
                                                      modifiedSince: .distantPast)
        SessionStore.wipePending = false
        wiping = false
    }

    func pageDidFail() {
        switch screen {
        case .walk: screen = .walkFailed
        case .website: screen = .websiteFailed
        default: break
        }
    }
}
