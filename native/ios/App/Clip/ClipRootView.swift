import SwiftUI
import UIKit

/// Only `.walk` and `.walkFailed`, both reached after the server has said "member", may mention a walk.
struct ClipRootView: View {
    @ObservedObject var model: ClipModel

    var body: some View {
        // A bar above the screen, not over it, so it never covers the page's own controls.
        VStack(spacing: 0) {
            if model.signedIn {
                AccountBar { model.openAccount() }
            }
            content
        }
        .sheet(isPresented: $model.showingAccount, onDismiss: announceScreen) {
            AccountScreen(model: model)
        }
        // While the account sheet is up it speaks for itself.
        .onChange(of: model.screen) { _ in
            if !model.showingAccount { announceScreen() }
        }
    }

    /// Says what the screen now shows. Briefly delayed, so a closing sheet does not cut it off.
    private func announceScreen() {
        let words: String
        if case .working(let label) = model.screen {
            words = label
        } else if let text = text(of: model.screen) {
            words = [text.title, text.detail].compactMap { $0 }.joined(separator: ". ")
        } else {
            return
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) {
            UIAccessibility.post(notification: .announcement, argument: words)
        }
    }

    /// The title and detail of a message screen; nil for a web page or the spinner.
    private func text(of screen: ClipModel.Screen) -> (title: String, detail: String?)? {
        let offline = "Check your connection and try again."
        switch screen {
        case .walk, .website, .working: return nil
        case .noSign: return ("Scan a trail sign", "Point your camera at the QR code on a trail sign.")
        case .signIn(let note): return ("Sign in to Epping Forest Finds", detail(note))
        case .checkFailed: return ("Couldn’t check your account", offline)
        case .walkFailed: return ("Couldn’t load the walk", offline)
        case .websiteFailed: return ("Couldn’t load the page", offline)
        }
    }

    @ViewBuilder private var content: some View {
        switch model.screen {
        case .walk(let url):
            page(url, member: true)
        case .website(let url):
            page(url, member: false)
        default:
            notice.frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }

    @ViewBuilder private var notice: some View {
        let words = text(of: model.screen)
        let title = words?.title ?? ""
        let detail = words?.detail
        switch model.screen {
        case .walk, .website:
            EmptyView()
        case .noSign:
            MessageScreen(title: title, detail: detail)
        case .signIn:
            MessageScreen(title: title, detail: detail,
                          button: "Sign in", action: { model.signIn() },
                          notNow: model.hasSign ? { model.showWebsite() } : nil, privacy: true)
        case .working(let label):
            ProgressView(label)
        case .checkFailed:
            MessageScreen(title: title, detail: detail,
                          button: "Try again", action: { model.check() }, notNow: { model.showWebsite() })
        case .walkFailed:
            MessageScreen(title: title, detail: detail, button: "Try again", action: { model.check() })
        case .websiteFailed:
            MessageScreen(title: title, detail: detail, button: "Try again", action: { model.showWebsite() })
        }
    }

    private func detail(_ note: ClipModel.SignInNote) -> String? {
        switch note {
        case .plain: return nil
        case .failed: return "Sign-in didn’t work. Please try again."
        case .ended: return "Your sign-in ended. Sign in again."
        case .deleted: return "Your account has been deleted and you have been signed out."
        }
    }

    private func page(_ url: URL, member: Bool) -> some View {
        // Under the account bar the page starts below it.
        let edges: Edge.Set = model.signedIn ? [.bottom, .horizontal] : .all
        return WalkPage(url: url, member: member,
                        onFailure: { Task { @MainActor in model.pageDidFail() } },
                        onSignIn: { Task { @MainActor in model.signIn() } })
            .ignoresSafeArea(.all, edges: edges)
    }
}

/// The web page, under a spinner until it starts to arrive.
private struct WalkPage: View {
    let url: URL
    let member: Bool
    let onFailure: () -> Void
    let onSignIn: () -> Void
    @State private var loaded: URL?

    var body: some View {
        ZStack {
            WalkWebView(url: url, member: member, onFailure: onFailure, onSignIn: onSignIn,
                        onLoad: { loaded = $0 })
            if loaded != url {
                ProgressView("Loading…")
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .background(Theme.panel)
            }
        }
    }
}

private struct AccountBar: View {
    let open: () -> Void

    var body: some View {
        HStack {
            Spacer()
            Button(action: open) {
                Label("Account", systemImage: "person.crop.circle")
                    .frame(minHeight: 44)
            }
        }
        .padding(.horizontal, 16)
        .background(.bar)
        .overlay(alignment: .bottom) { Divider() }
    }
}

private struct PrivacyLink: View {
    var body: some View {
        // A Link leaves for Safari.
        Link(destination: BetaAPI.base.appendingPathComponent("terms.html")) {
            Text("Privacy")
                .frame(minHeight: 44)
                .contentShape(Rectangle())
        }
    }
}

/// Signing out and deleting the account (App Store guideline 5.1.1(v)), worded as the website's Settings.
private struct AccountScreen: View {
    @ObservedObject var model: ClipModel
    @State private var confirming = false
    @State private var confirmingSignOut = false

    private var busy: Bool { model.wiping || model.account == .signingOut || model.account == .deleting }
    private var over: Bool { model.account == .deleted || model.account == .ended }

    private var message: String? {
        switch model.account {
        case .failed: return "We couldn’t delete everything. Try again."
        case .deleted: return "Your account has been deleted and you have been signed out."
        case .ended: return "Your sign-in ended. Sign in again."
        case .ready, .signingOut, .deleting: return nil
        }
    }

    var body: some View {
        NavigationStack {
            List {
                // A failed deletion is told beside its button, below.
                if let message = message, model.account != .failed {
                    Section { Text(message) }
                }
                if busy {
                    Section { ProgressView(model.account == .deleting ? "Deleting…" : "Signing out…") }
                }
                if model.account == .ended {
                    Section {
                        Button("Sign in") { model.signIn() }
                            .disabled(busy || model.signingIn)
                    }
                }
                if !over {
                    Section {
                        Button("Sign out") { confirmingSignOut = true }
                            .disabled(busy || model.signingIn)
                            .alert("Sign out?", isPresented: $confirmingSignOut) {
                                Button("Stay signed in", role: .cancel) {}
                                Button("Sign out", role: .destructive) { model.signOut() }
                            } message: {
                                Text("You will lose your progress and any reports not yet sent from this App Clip on this iPhone. They can’t be recovered. Your account is not deleted.")
                            }
                    } footer: {
                        Text("Signing out also clears what this App Clip saved on this iPhone, including your progress and any reports not yet sent.")
                            .foregroundColor(.primary)
                    }
                    Section {
                        if model.account == .failed, let message = message {
                            Text(message)
                        }
                        Button("Delete account", role: .destructive) { confirming = true }
                            .disabled(busy || model.signingIn)
                    } footer: {
                        Text("Delete your account and what is linked to it.")
                            .foregroundColor(.primary)
                    }
                }
                Section { PrivacyLink() }
            }
            .navigationTitle("Account")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { model.showingAccount = false }
                        .disabled(busy)
                }
            }
            .alert("Delete your account?", isPresented: $confirming) {
                Button("Keep it", role: .cancel) {}
                Button("Yes, delete it", role: .destructive) { model.deleteAccount() }
            } message: {
                Text("This removes your sign-in, and the coins, reports and photos on your account, from our servers, and clears what this App Clip saved on this iPhone, including your progress and any reports not yet sent. Reports already sent from this App Clip’s page aren’t linked to your account and are not removed. It can’t be undone.")
            }
        }
        .interactiveDismissDisabled(busy)
        // Said aloud, as the website's status line is.
        .onChange(of: model.account) { step in
            let progress: String? = step == .deleting ? "Deleting…" : step == .signingOut ? "Signing out…" : nil
            if let message = progress ?? message {
                UIAccessibility.post(notification: .announcement, argument: message)
            }
        }
    }
}

private struct MessageScreen: View {
    let title: String
    var detail: String?
    var button: String?
    var action: () -> Void = {}
    var notNow: (() -> Void)?
    var privacy = false

    var body: some View {
        // Scrolls when the text is too big for the screen, and is centred when it is not.
        GeometryReader { screen in
            ScrollView {
                content
                    .frame(maxWidth: .infinity, minHeight: screen.size.height)
            }
        }
    }

    private var content: some View {
        VStack(spacing: Space.s4) {
            Image(systemName: "mappin.and.ellipse")
                .font(.largeTitle)
                .accessibilityHidden(true)
            Text(title)
                .font(.title2.bold())
                .accessibilityAddTraits(.isHeader)
            if let detail = detail {
                Text(detail)
            }
            if let button = button {
                Button(action: action) {
                    Text(button)
                        .foregroundColor(Theme.ctaInk)
                }
                .buttonStyle(.borderedProminent)
                .tint(Theme.cta)
                .controlSize(.large)
            }
            if let notNow = notNow {
                Button(action: notNow) {
                    Text("Not now")
                        .frame(minWidth: 44, minHeight: 44)
                        .contentShape(Rectangle())
                }
                .controlSize(.large)
            }
            if privacy {
                PrivacyLink()
                    .font(.footnote)
            }
        }
        .multilineTextAlignment(.center)
        .padding(Space.s5)
    }
}
