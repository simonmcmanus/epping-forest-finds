import AuthenticationServices
import Capacitor

/// Sign-in through the system's web authentication sheet (spec/spec-native.md "Native sign-in (client)").
///
/// `@capacitor/browser` opens an SFSafariViewController, which no longer shares Safari's cookies, so a
/// person already signed in to Auth0 in Safari would have to type their password again.
/// ASWebAuthenticationSession shares that Safari session: with an existing Auth0 login the person only
/// confirms the system "Sign In" prompt. The client builds the login URL and validates the callback
/// (state, single use); this plugin only runs the sheet and hands back the callback URL.
@objc(ForestAuthSessionPlugin)
public class ForestAuthSessionPlugin: CAPPlugin, CAPBridgedPlugin, ASWebAuthenticationPresentationContextProviding {
    public let identifier = "ForestAuthSessionPlugin"
    public let jsName = "ForestAuthSession"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "open", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "cancel", returnType: CAPPluginReturnPromise),
    ]

    private var session: ASWebAuthenticationSession?
    private var attempt = 0

    @objc func open(_ call: CAPPluginCall) {
        guard let raw = call.getString("url"),
              let url = URL(string: raw),
              url.scheme?.lowercased() == "https",
              url.host != nil,
              let scheme = call.getString("callbackScheme"), !scheme.isEmpty else {
            call.reject("Invalid sign-in address", "invalid_url")
            return
        }
        DispatchQueue.main.async {
            // A newer attempt replaces a live one; the older call settles as cancelled.
            self.session?.cancel()
            self.attempt += 1
            let mine = self.attempt
            let session = ASWebAuthenticationSession(url: url, callbackURLScheme: scheme) { [weak self] callbackURL, error in
                DispatchQueue.main.async {
                    // A replaced session finishing late must not clear its successor.
                    if let self = self, self.attempt == mine { self.session = nil }
                    if let callbackURL = callbackURL {
                        call.resolve(["url": callbackURL.absoluteString])
                    } else if let error = error as? ASWebAuthenticationSessionError, error.code == .canceledLogin {
                        call.reject("Sign-in cancelled", "cancelled")
                    } else {
                        call.reject("Sign-in failed", "failed")
                    }
                }
            }
            session.presentationContextProvider = self
            // false: reuse the person's Safari / Auth0 session, which is the point of this plugin.
            session.prefersEphemeralWebBrowserSession = false
            self.session = session
            if !session.start() {
                self.session = nil
                call.reject("Sign-in failed", "failed")
            }
        }
    }

    @objc func cancel(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.session?.cancel()
            self.session = nil
            call.resolve()
        }
    }

    public func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        bridge?.viewController?.view.window ?? ASPresentationAnchor()
    }
}
