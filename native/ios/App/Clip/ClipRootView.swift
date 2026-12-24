import SwiftUI

/// Only `.walk` and `.walkFailed`, both reached after the server has said "member", may mention a walk.
struct ClipRootView: View {
    @ObservedObject var model: ClipModel

    var body: some View {
        switch model.screen {
        case .walk(let url):
            page(url, member: true)
        case .website(let url):
            page(url, member: false)
        case .noSign:
            MessageScreen(title: "Scan a trail sign", detail: "Point your camera at the QR code on a trail sign.")
        case .signIn(let failed):
            MessageScreen(title: "Sign in to Epping Forest Finds", detail: failed ? "Sign-in didn’t work. Please try again." : nil,
                          button: "Sign in", action: { model.signIn() }, notNow: { model.showWebsite() })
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

    private func page(_ url: URL, member: Bool) -> some View {
        WalkWebView(url: url, member: member,
                    onFailure: { Task { @MainActor in model.pageDidFail() } },
                    onSignIn: { Task { @MainActor in model.signIn() } },
                    onSignOut: { Task { @MainActor in model.signOut() } })
            .ignoresSafeArea()
    }
}

private struct MessageScreen: View {
    let title: String
    var detail: String?
    var button: String?
    var action: () -> Void = {}
    var notNow: (() -> Void)?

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
        }
        .multilineTextAlignment(.center)
        .padding(24)
    }
}
