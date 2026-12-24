import SwiftUI

struct ClipRootView: View {
    @ObservedObject var model: ClipModel

    var body: some View {
        switch model.screen {
        case .walk(let url):
            WalkWebView(url: url, onFailure: { Task { @MainActor in model.walkDidFail() } })
                .ignoresSafeArea()
        case .noSign:
            MessageScreen(title: "Scan a trail sign", detail: "Point your camera at the QR code on a trail sign to open its walk.")
        case .signIn(let failed):
            MessageScreen(title: "This walk is in private beta", detail: failed ? "Sign-in didn’t work. Please try again." : nil, button: "Sign in") {
                model.signIn()
            }
        case .working(let label):
            ProgressView(label)
        case .noAccess:
            MessageScreen(title: "This walk is in private beta", detail: "This account doesn’t have access yet.", button: "Use a different account") {
                model.signIn(freshAccount: true)
            }
        case .checkFailed:
            MessageScreen(title: "Couldn’t check your access", detail: "Check your connection and try again.", button: "Try again") {
                model.check()
            }
        case .walkFailed:
            MessageScreen(title: "Couldn’t load the walk", detail: "Check your connection and try again.", button: "Try again") {
                model.check()
            }
        }
    }
}

private struct MessageScreen: View {
    let title: String
    var detail: String?
    var button: String?
    var action: () -> Void = {}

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
        }
        .multilineTextAlignment(.center)
        .padding(24)
    }
}
