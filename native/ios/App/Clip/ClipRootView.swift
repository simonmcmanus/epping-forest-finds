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
        .sheet(isPresented: $model.showingAccount) {
            AccountScreen(model: model)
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
        switch model.screen {
        case .walk, .website:
            EmptyView()
        case .noSign:
            MessageScreen(title: "Scan a trail sign", detail: "Point your camera at the QR code on a trail sign.")
        case .signIn(let note):
            MessageScreen(title: "Sign in to Epping Forest Finds", detail: detail(note),
                          button: "Sign in", action: { model.signIn() },
                          notNow: model.hasSign ? { model.showWebsite() } : nil, privacy: true)
        case .working(let label):
            ProgressView(label)
        case .checkFailed:
            MessageScreen(title: "Couldn’t check your account", detail: "Check your connection and try again.",
                          button: "Try again", action: { model.check() }, notNow: { model.showWebsite() })
        case .walkFailed:
            MessageScreen(title: "Couldn’t load the walk", detail: "Check your connection and try again.",
                          button: "Try again", action: { model.check() })
        case .websiteFailed:
            MessageScreen(title: "Couldn’t load the page", detail: "Check your connection and try again.",
                          button: "Try again", action: { model.showWebsite() })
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
        return WalkWebView(url: url, member: member,
                           onFailure: { Task { @MainActor in model.pageDidFail() } },
                           onSignIn: { Task { @MainActor in model.signIn() } })
            .ignoresSafeArea(.all, edges: edges)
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

    private var busy: Bool { model.wiping || model.account == .signingOut || model.account == .deleting }
    private var over: Bool { model.account == .deleted || model.account == .ended }

    private var message: String? {
        switch model.account {
        case .failed: return "We couldn't delete everything. Try again."
        case .deleted: return "Your account has been deleted and you have been signed out."
        case .ended: return "Your sign-in ended. Sign in again to delete your account."
        case .ready, .signingOut, .deleting: return nil
        }
    }

    var body: some View {
        NavigationStack {
            List {
                if let message = message {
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
                        Button("Sign out") { model.signOut() }
                            .disabled(busy || model.signingIn)
                    } footer: {
                        Text("Signing out also clears what this App Clip saved on this iPhone, including your progress and any reports not yet sent.")
                    }
                    Section {
                        Button("Delete account", role: .destructive) { confirming = true }
                            .disabled(busy || model.signingIn)
                    } footer: {
                        Text("Delete your account and everything we hold for it.")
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
                Text("This removes your sign-in, and the coins, reports and photos on your account, from our servers, and clears what this App Clip saved on this iPhone, including your progress and any reports not yet sent. Reports already sent from this App Clip's page aren't linked to your account and are not removed. It can't be undone.")
            }
        }
        .interactiveDismissDisabled(busy)
        // Said aloud, as the website's status line is.
        .onChange(of: model.account) { _ in
            if let message = message {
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
        VStack(spacing: 16) {
            Image(systemName: "mappin.and.ellipse")
                .font(.largeTitle)
                .accessibilityHidden(true)
            Text(title)
                .font(.title2.bold())
            if let detail = detail {
                Text(detail)
                    .foregroundColor(.secondary)
            }
            if let button = button {
                Button(button, action: action)
                    .buttonStyle(.borderedProminent)
                    .controlSize(.large)
            }
            if let notNow = notNow {
                Button("Not now", action: notNow)
                    .controlSize(.large)
            }
            if privacy {
                PrivacyLink()
                    .font(.footnote)
            }
        }
        .multilineTextAlignment(.center)
        .padding(24)
    }
}
