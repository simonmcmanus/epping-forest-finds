import SwiftUI
import UIKit
import WebKit

/// The website in a web view. With `member` (only after the native membership check has said so) beta-gate.js
/// tells the page's own (client-side) gate the same, without giving it the token. Otherwise it is the website
/// as anyone sees it. The page's sign-in link is handed to the Clip.
struct WalkWebView: UIViewRepresentable {
    let url: URL
    let member: Bool
    let onFailure: () -> Void
    let onSignIn: () -> Void
    let onLoad: (URL) -> Void

    func makeCoordinator() -> Coordinator {
        Coordinator(member: member, onFailure: onFailure, onSignIn: onSignIn, onLoad: onLoad)
    }

    func makeUIView(context: Context) -> WKWebView {
        let configuration = WKWebViewConfiguration()
        if !member {
            // Nothing a member's view stored (the page's cached membership answer above all) may reach this one.
            configuration.websiteDataStore = .nonPersistent()
        } else if let file = Bundle.main.url(forResource: "beta-gate", withExtension: "js"),
                  let source = try? String(contentsOf: file, encoding: .utf8) {
            // Fail closed: without the script the page would just drop to Nearby.
            configuration.userContentController.addUserScript(
                WKUserScript(source: source, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        }
        let webView = WKWebView(frame: .zero, configuration: configuration)
        webView.navigationDelegate = context.coordinator
        webView.uiDelegate = context.coordinator
        // The page handles the safe areas itself, as it does in Safari and in the full app.
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        // No white flash in dark mode while a page is on its way.
        webView.isOpaque = false
        webView.backgroundColor = UIColor(Theme.panel)
        webView.scrollView.backgroundColor = UIColor(Theme.panel)
        return webView
    }

    func updateUIView(_ webView: WKWebView, context: Context) {
        context.coordinator.onFailure = onFailure
        context.coordinator.onLoad = onLoad
        if context.coordinator.requested != url {
            context.coordinator.requested = url
            webView.load(URLRequest(url: url))
        }
    }

    // Replaces the page, so its scripts cannot write to the data store after it has been cleared.
    static func dismantleUIView(_ webView: WKWebView, coordinator: Coordinator) {
        webView.navigationDelegate = nil
        webView.uiDelegate = nil
        webView.stopLoading()
        webView.loadHTMLString("", baseURL: nil)
    }

    final class Coordinator: NSObject, WKNavigationDelegate, WKUIDelegate {
        let member: Bool
        var onFailure: () -> Void
        let onSignIn: () -> Void
        var onLoad: (URL) -> Void
        var requested: URL?

        init(member: Bool, onFailure: @escaping () -> Void, onSignIn: @escaping () -> Void,
             onLoad: @escaping (URL) -> Void) {
            self.member = member
            self.onFailure = onFailure
            self.onSignIn = onSignIn
            self.onLoad = onLoad
        }

        func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
            if let url = requested { onLoad(url) }
        }

        private func isSite(_ url: URL) -> Bool {
            url.scheme?.lowercased() == "https" && WalkInvocation.siteHosts.contains(url.host?.lowercased() ?? "")
        }

        private func openOutside(_ url: URL) {
            guard ["https", "http", "mailto", "tel"].contains(url.scheme?.lowercased() ?? "") else { return }
            UIApplication.shared.open(url)
        }

        // The web view stays on the site. Other links leave for Safari.
        func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction) async -> WKNavigationActionPolicy {
            guard let target = navigationAction.request.url else { return .cancel }
            // A new window (nil frame) is handled by createWebViewWith; frames inside the page are the page's business.
            guard let frame = navigationAction.targetFrame, frame.isMainFrame else { return .allow }
            if isSite(target) {
                // Web sign-in would leave for the provider and come back to Safari, not here: the Clip signs in itself.
                if target.path.hasPrefix("/api/auth/") {
                    if target.path == "/api/auth/login" { onSignIn() }
                    return .cancel
                }
                // The homepage is where the closed-alpha gate sends a full load of a gated screen: a member stays on the walk.
                if member && (target.path == "/" || target.path.isEmpty) {
                    if let walk = requested { webView.load(URLRequest(url: walk)) }
                    return .cancel
                }
                return .allow
            }
            if navigationAction.navigationType == .linkActivated { openOutside(target) }
            return .cancel
        }

        // A server error page is not the walk.
        func webView(_ webView: WKWebView, decidePolicyFor navigationResponse: WKNavigationResponse) async -> WKNavigationResponsePolicy {
            if navigationResponse.isForMainFrame,
               let response = navigationResponse.response as? HTTPURLResponse, response.statusCode >= 400 {
                onFailure()
                return .cancel
            }
            return .allow
        }

        func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                     for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
            if let target = navigationAction.request.url { openOutside(target) }
            return nil
        }

        // An App Clip has no motion data (CoreMotion does nothing), so the page is told no rather than asking.
        func webView(_ webView: WKWebView, requestDeviceOrientationAndMotionPermissionFor origin: WKSecurityOrigin,
                     initiatedByFrame frame: WKFrameInfo) async -> WKPermissionDecision {
            .deny
        }

        func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
            report(error)
        }

        // A load can still fail once the page has started to arrive.
        func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
            report(error)
        }

        private func report(_ error: Error) {
            let failure = error as NSError
            // Cancelled by a newer load, or by the policy above (WebKit's "frame load interrupted", 102).
            if failure.code == NSURLErrorCancelled || (failure.domain == "WebKitErrorDomain" && failure.code == 102) { return }
            onFailure()
        }

        func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
            webView.reload()
        }
    }
}
