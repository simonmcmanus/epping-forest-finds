import Foundation

/// What the extension reads and writes in the App Group it shares with the app.
enum SharedStore {
    static let suiteName = "group.uk.eppingforestfinds.app"
    /// Written by the app (App/ForestWidgetPlugin.swift).
    private static let stateKey = "aroundYouState"
    /// The widget's own: the last fix, so an old position can still be shown as "Last seen".
    private static let fixKey = "aroundYouLastFix"
    private static let shimmerKey = "aroundYouSmallCoinShimmer"
    private static let shimmerLock = NSLock()

    private static var defaults: UserDefaults? { UserDefaults(suiteName: suiteName) }

    private static func state(from store: UserDefaults?) -> AppState? {
        guard let json = store?.string(forKey: stateKey) else { return nil }
        return try? JSONDecoder().decode(AppState.self, from: Data(json.utf8))
    }

    static func state() -> AppState? { state(from: defaults) }

    /// Read the current state and advance the phase once, together. Concurrent small-widget timeline requests use
    /// the same stored phase; gallery snapshots and other families never read or consume a reward. No refresh is asked for here.
    static func stateForTimeline(now: Date, small: Bool) -> (AppState?, WalletShimmerState.Sweep?) {
        guard small else { return (state(), nil) }
        shimmerLock.lock()
        defer { shimmerLock.unlock() }
        let store = defaults
        let current = state(from: store)
        let saved = store?.data(forKey: shimmerKey)
        let previous = saved.flatMap { try? JSONDecoder().decode(WalletShimmerState.self, from: $0) }
        let update = WalletShimmerState.update(previous: previous, state: current, now: now.timeIntervalSince1970 * 1000)
        if update.record != previous {
            if let record = update.record, let bytes = try? JSONEncoder().encode(record) {
                store?.set(bytes, forKey: shimmerKey)
            } else {
                store?.removeObject(forKey: shimmerKey)
            }
        }
        return (current, update.sweep)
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
