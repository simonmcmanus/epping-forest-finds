import Foundation

// The Watch app's rules for the place picked on the iPhone (spec/spec-native.md "Apple Watch"): reading it, how long it
// lasts, what it takes the screen from, arriving at it and its picture. No UI, sensors or storage here.

/// The place the iPhone is navigating to, as the client sends it (js/watch-destination.js).
struct WatchDestination: Codable, Equatable {
    static let lifetimeMs = 3 * 3_600_000.0

    var name: String
    var latitude: Double
    var longitude: Double
    /// The app's picture for the place.
    var icon: String
    /// When it was picked: milliseconds since 1970.
    var at: Double

    /// The destination in an application context; nil when there is none, which the iPhone says with "".
    static func read(_ context: [String: Any]) -> WatchDestination? {
        (context["destination"] as? String).flatMap { try? JSONDecoder().decode(WatchDestination.self, from: Data($0.utf8)) }
    }

    func isCurrent(nowMs: Double) -> Bool { nowMs - at < WatchDestination.lifetimeMs }

    /// The asset catalog's picture for an icon, or its pin where there is none.
    static func assetName(_ icon: String?, has: (String) -> Bool) -> String {
        if let icon = icon, has("Place-\(icon)") { return "Place-\(icon)" }
        return "Place-pin"
    }
}

/// What has the screen: a destination comes before the nearby finds and the walk.
enum ScreenOwner: Equatable {
    case destination(WatchDestination)
    case nearby
    case walk

    static func pick(destination: WatchDestination?, showsNearby: Bool, nowMs: Double) -> ScreenOwner {
        if let destination = destination, destination.isCurrent(nowMs: nowMs) { return .destination(destination) }
        return showsNearby ? .nearby : .walk
    }
}

enum DestinationSight: Equatable {
    /// No fix good enough to give a distance.
    case locating
    case away(metres: Double)
    case arrived
}

struct DestinationGuide {
    /// The pick arrived at and not yet left, and the one last tapped for.
    private var arrivedAt: Double?
    private var tappedAt: Double?

    /// Arriving and leaving are as at a nearby find; the tap is once for each time the place is picked.
    mutating func look(_ destination: WatchDestination, fix: Fix?, now: Date) -> (sight: DestinationSight, tap: Bool) {
        guard let fix = fix, Reach.isTrusted(fix, now: now) else { return (.locating, false) }
        let metres = Geo.distanceMetres(fix.latitude, fix.longitude, destination.latitude, destination.longitude)
        if arrivedAt == destination.at && metres <= NearbyGuide.leaveMetres { return (.arrived, false) }
        arrivedAt = nil
        guard Reach.supportsAutoCheckIn(fix, now: now), metres <= NearbyGuide.atTreeMetres else { return (.away(metres: metres), false) }
        arrivedAt = destination.at
        let tap = tappedAt != destination.at
        tappedAt = destination.at
        return (.arrived, tap)
    }
}
