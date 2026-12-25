import Foundation
import Security

/// The signed-in bearer token, kept in the Keychain on this device only. It is never given to the web page.
struct ClipSession: Codable {
    let token: String
    let expiresAt: Double // milliseconds since 1970, as /api/auth/native-token sends it

    var isExpired: Bool { expiresAt <= Date().timeIntervalSince1970 * 1000 }
}

enum SessionStore {
    private static let query: [String: Any] = [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: "uk.eppingforestfinds.app.Clip.session",
        kSecAttrAccount as String: "native",
    ]

    private static let freshSignInKey = "ff-clip-fresh-sign-in"

    /// Set by signing out, deleting the account or a session that ended: the next sign-in must not use what Safari
    /// remembers, which would sign them straight back in (or make the deleted account again). Cleared by that sign-in.
    static var needsFreshSignIn: Bool {
        get { UserDefaults.standard.bool(forKey: freshSignInKey) }
        set { UserDefaults.standard.set(newValue, forKey: freshSignInKey) }
    }

    private static let wipePendingKey = "ff-clip-wipe-pending"

    /// Set before the token is forgotten and cleared once the web view's data has gone, so a removal the process
    /// did not live to finish is finished at the next launch.
    static var wipePending: Bool {
        get { UserDefaults.standard.bool(forKey: wipePendingKey) }
        set { UserDefaults.standard.set(newValue, forKey: wipePendingKey) }
    }

    static func load() -> ClipSession? {
        var search = query
        search[kSecReturnData as String] = true
        search[kSecMatchLimit as String] = kSecMatchLimitOne
        var found: CFTypeRef?
        guard SecItemCopyMatching(search as CFDictionary, &found) == errSecSuccess,
              let data = found as? Data,
              let session = try? JSONDecoder().decode(ClipSession.self, from: data) else { return nil }
        // An expired one too: ClipModel ends it, and says so.
        return session
    }

    static func save(_ session: ClipSession) {
        guard let data = try? JSONEncoder().encode(session) else { return }
        clear()
        var item = query
        item[kSecValueData as String] = data
        item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        SecItemAdd(item as CFDictionary, nil)
    }

    static func clear() {
        SecItemDelete(query as CFDictionary)
    }
}
