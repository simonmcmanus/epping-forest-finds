import Foundation

/// What the extension reads and writes in the App Group it shares with the app.
enum SharedStore {
    static let suiteName = "group.uk.eppingforestfinds.app"
    /// Written by the app (App/ForestWidgetPlugin.swift).
    private static let stateKey = "aroundYouState"
    /// The widget's own: the last fix, so an old position can still be shown as "Last seen".
    private static let fixKey = "aroundYouLastFix"

    private static var defaults: UserDefaults? { UserDefaults(suiteName: suiteName) }

    static func state() -> AppState? {
        guard let json = defaults?.string(forKey: stateKey) else { return nil }
        return try? JSONDecoder().decode(AppState.self, from: Data(json.utf8))
    }

    static func lastFix() -> LocationFix? {
        guard let bytes = defaults?.data(forKey: fixKey) else { return nil }
        return try? JSONDecoder().decode(LocationFix.self, from: bytes)
    }

    static func saveLastFix(_ fix: LocationFix?) {
        guard let fix = fix, let bytes = try? JSONEncoder().encode(fix) else {
            defaults?.removeObject(forKey: fixKey)
            return
        }
        defaults?.set(bytes, forKey: fixKey)
    }
}
