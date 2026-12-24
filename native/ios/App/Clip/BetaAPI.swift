import Foundation

/// The questions the Clip asks the site with its bearer token, and the sign-out.
enum BetaAccess {
    case member
    case notMember
    case signedOut // the server no longer accepts the token
    case unknown   // offline, an error, or the server could not tell: never reported as "not a member"
}

enum BetaAPI {
    static let base = URL(string: "https://\(WalkInvocation.siteHost)")!

    /// No cookies, no cache: the token in the header is the only credential.
    static let network: URLSession = {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.httpShouldSetCookies = false
        configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
        configuration.timeoutIntervalForRequest = 8
        return URLSession(configuration: configuration)
    }()

    private struct Features: Decodable {
        let community: Bool
        let unsure: Bool?
    }

    private struct Me: Decodable {
        let signedIn: Bool
    }

    private static func get<T: Decodable>(_ path: String, token: String) async -> T? {
        var request = URLRequest(url: base.appendingPathComponent(path))
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        guard let (data, response) = try? await network.data(for: request),
              (response as? HTTPURLResponse)?.statusCode == 200 else { return nil }
        return try? JSONDecoder().decode(T.self, from: data)
    }

    /// Ends the token on the server too. Best effort: it is discarded here either way.
    static func revoke(token: String) async {
        var request = URLRequest(url: base.appendingPathComponent("api/auth/native-logout"))
        request.httpMethod = "POST"
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        _ = try? await network.data(for: request)
    }

    static func access(token: String) async -> BetaAccess {
        guard let features: Features = await get("api/features", token: token) else { return .unknown }
        if features.community { return .member }
        if features.unsure == true { return .unknown }
        // /api/features answers "no" for a revoked or unreadable token too, so ask who the token is before saying no.
        guard let me: Me = await get("api/auth/me", token: token) else { return .unknown }
        return me.signedIn ? .notMember : .signedOut
    }
}
