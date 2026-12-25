import Foundation

/// How a request to delete the account ended.
enum AccountDeletion {
    case deleted
    case signedOut // the server no longer accepts the token: nothing is claimed about the account
    case failed    // not finished, or no usable answer: the token is kept so the same request can be sent again
}

/// What the Clip asks of the site with its bearer token.
enum BetaAccess {
    case member
    case notMember
    case signedOut(deleted: Bool) // the server no longer accepts the token; deleted: the account has gone
    case unknown   // offline, an error, or the server could not tell: never reported as "not a member"
}

enum BetaAPI {
    static let base = URL(string: "https://\(WalkInvocation.siteHost)")!

    /// No cookies, no cache: the token in the header is the only credential.
    static let network = makeSession(timeout: 8)
    /// Deleting takes the server far longer than a question does.
    private static let patientNetwork = makeSession(timeout: 30)
    private static let deletionAttempts = 3

    private static func makeSession(timeout: TimeInterval) -> URLSession {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.httpShouldSetCookies = false
        configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
        configuration.timeoutIntervalForRequest = timeout
        return URLSession(configuration: configuration)
    }

    private struct Features: Decodable {
        let community: Bool
        let unsure: Bool?
    }

    private struct Me: Decodable {
        let signedIn: Bool
        let accountDeleted: Bool?
    }

    private struct Deletion: Decodable {
        let deleted: Bool
    }

    private static func post(_ path: String, token: String) -> URLRequest {
        var request = URLRequest(url: base.appendingPathComponent(path))
        request.httpMethod = "POST"
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        return request
    }

    /// Revokes the token. Best effort: the Clip has already forgotten it.
    static func logout(token: String) async {
        _ = try? await network.data(for: post("api/auth/native-logout", token: token))
    }

    /// `{deleted: false}` means the server got part of the way: the same request carries on (js/community.js).
    static func deleteAccount(token: String) async -> AccountDeletion {
        var request = post("api/auth/delete-account", token: token)
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = Data(#"{"confirm":"delete"}"#.utf8)
        for _ in 0..<deletionAttempts {
            guard let (data, response) = try? await patientNetwork.data(for: request),
                  let status = (response as? HTTPURLResponse)?.statusCode else { return .failed }
            if status == 401 { return .signedOut }
            guard status == 200, let answer = try? JSONDecoder().decode(Deletion.self, from: data) else { return .failed }
            if answer.deleted { return .deleted }
        }
        return .failed
    }

    private static func get<T: Decodable>(_ path: String, token: String) async -> T? {
        var request = URLRequest(url: base.appendingPathComponent(path))
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        guard let (data, response) = try? await network.data(for: request),
              (response as? HTTPURLResponse)?.statusCode == 200 else { return nil }
        return try? JSONDecoder().decode(T.self, from: data)
    }

    static func access(token: String) async -> BetaAccess {
        guard let features: Features = await get("api/features", token: token) else { return .unknown }
        if features.community { return .member }
        if features.unsure == true { return .unknown }
        // /api/features answers "no" for a revoked or unreadable token too, so ask who the token is before saying no.
        guard let me: Me = await get("api/auth/me", token: token) else { return .unknown }
        return me.signedIn ? .notMember : .signedOut(deleted: me.accountDeleted == true)
    }

    /// Nil while the token is still accepted, or when that cannot be told; otherwise whether the account was deleted.
    static func signedOut(token: String) async -> Bool? {
        guard let me: Me = await get("api/auth/me", token: token), !me.signedIn else { return nil }
        return me.accountDeleted == true
    }
}
