import AuthenticationServices
import CryptoKit
import UIKit

/// The same PKCE-style handoff the full app uses (spec/spec-native.md "Native sign-in (server)", and
/// `nativeSignIn` in js/native.js): /api/auth/login?native=1 in the system sign-in sheet, back to
/// eppingforestfinds://auth, then the code and verifier are traded at /api/auth/native-token.
/// The sheet claims the callback scheme itself; an App Clip cannot register one.
final class SignIn: NSObject, ASWebAuthenticationPresentationContextProviding {
    enum Failure: Error {
        case cancelled
        case failed
    }

    private static let callbackScheme = "eppingforestfinds"
    private var sheet: ASWebAuthenticationSession?

    /// `freshAccount` leaves Safari's sign-in out of it, so the provider asks who is signing in.
    @MainActor
    func run(freshAccount: Bool) async throws -> ClipSession {
        let verifier = Self.randomToken(32)
        let state = Self.randomToken(24)
        let challenge = Self.base64url(Data(SHA256.hash(data: Data(verifier.utf8))))
        var login = URLComponents(url: BetaAPI.base.appendingPathComponent("api/auth/login"), resolvingAgainstBaseURL: false)!
        login.queryItems = [
            URLQueryItem(name: "native", value: "1"),
            URLQueryItem(name: "challenge", value: challenge),
            URLQueryItem(name: "nstate", value: state),
        ]
        let callback = try await present(login.url!, ephemeral: freshAccount)
        let code = try Self.code(from: callback, expecting: state)
        return try await Self.exchange(code: code, verifier: verifier)
    }

    @MainActor
    private func present(_ url: URL, ephemeral: Bool) async throws -> URL {
        sheet?.cancel()
        return try await withCheckedThrowingContinuation { continuation in
            // A continuation must be resumed once only, and a sheet that fails to start may also call back.
            var pending: CheckedContinuation<URL, Error>? = continuation
            let session = ASWebAuthenticationSession(url: url, callbackURLScheme: Self.callbackScheme) { callback, error in
                if let callback = callback {
                    pending?.resume(returning: callback)
                } else if let error = error as? ASWebAuthenticationSessionError, error.code == .canceledLogin {
                    pending?.resume(throwing: Failure.cancelled)
                } else {
                    pending?.resume(throwing: Failure.failed)
                }
                pending = nil
            }
            session.presentationContextProvider = self
            session.prefersEphemeralWebBrowserSession = ephemeral
            sheet = session
            if !session.start() {
                pending?.resume(throwing: Failure.failed)
                pending = nil
            }
        }
    }

    func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        UIApplication.shared.connectedScenes
            .compactMap { $0 as? UIWindowScene }
            .flatMap { $0.windows }
            .first { $0.isKeyWindow } ?? ASPresentationAnchor()
    }

    /// Only our own link carrying this attempt's state is accepted.
    private static func code(from callback: URL, expecting state: String) throws -> String {
        guard let parts = URLComponents(url: callback, resolvingAgainstBaseURL: false),
              parts.scheme?.lowercased() == callbackScheme, parts.host == "auth",
              parts.port == nil, parts.user == nil, parts.password == nil,
              parts.path.isEmpty || parts.path == "/" else { throw Failure.failed }
        let items = parts.queryItems ?? []
        func value(_ name: String) -> String? { items.first { $0.name == name }?.value }
        guard value("state") == state, value("error") == nil,
              let code = value("code"), !code.isEmpty, code.count <= 2048 else { throw Failure.failed }
        return code
    }

    private static func exchange(code: String, verifier: String) async throws -> ClipSession {
        var request = URLRequest(url: BetaAPI.base.appendingPathComponent("api/auth/native-token"))
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONEncoder().encode(["code": code, "verifier": verifier])
        guard let (data, response) = try? await BetaAPI.network.data(for: request),
              (response as? HTTPURLResponse)?.statusCode == 200,
              let session = try? JSONDecoder().decode(ClipSession.self, from: data),
              !session.token.isEmpty else { throw Failure.failed }
        return session
    }

    private static func base64url(_ data: Data) -> String {
        data.base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }

    private static func randomToken(_ byteCount: Int) -> String {
        // SymmetricKey is filled by the system's secure random generator.
        base64url(SymmetricKey(size: SymmetricKeySize(bitCount: byteCount * 8)).withUnsafeBytes { Data($0) })
    }
}
