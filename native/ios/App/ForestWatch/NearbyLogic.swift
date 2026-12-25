import Foundation

// The Watch app's rules off a walk (spec/spec-native.md "Apple Watch"): when the nearby finds show, which one, and arriving
// at it. No UI, sensors or storage here.

/// What the iPhone's list and the Watch's own fix amount to.
enum NearbySight: Equatable {
    /// Nothing in the list is within reach.
    case nothing
    /// No fix good enough to give a distance.
    case locating
    case away(ForestWatchNearby.Item, metres: Double)
    case at(ForestWatchNearby.Item)
}

/// A find listed under what the screen is about, and how far off it is.
struct NearbyOther: Equatable, Identifiable {
    var item: ForestWatchNearby.Item
    var metres: Double
    var id: String { item.id }
}

struct NearbyGuide {
    /// A listed find this close to the place being walked to is that place; so is a place of the same name a little
    /// further off (as walksForPlace matches a stop, js/walks.js).
    static let sameSpotMetres = 3.0
    static let sameNameMetres = 30.0

    /// The iPhone card's "you're at a tree" distance, and how far off counts as having left it.
    static let atTreeMetres = Reach.autoMetres
    static let leaveMetres = Reach.autoLeaveMetres

    /// The find arrived at and not yet left.
    private var atId: String?
    /// Finds already tapped for.
    private var tapped: Set<String> = []

    /// Whether the nearby finds take the screen. A walk comes first: only with none to follow, or a finished one that the
    /// nearby card was turned on after.
    static func shows(_ list: ForestWatchNearby?, noWalk: Bool, finishedAt: Double?, nowMs: Double) -> Bool {
        guard let list = list, list.v == 2, nowMs < list.until else { return false }
        if noWalk { return true }
        guard let finishedAt = finishedAt else { return false }
        return list.since > finishedAt
    }

    /// The find the iPhone's card would show from here (a tree at hand first, else the nearest within reach), or the one
    /// arrived at, and whether to tap the wrist: once per find, on arriving.
    mutating func look(_ list: ForestWatchNearby, fix: Fix?, now: Date) -> (sight: NearbySight, tap: Bool) {
        let items = list.current(now: now)
        guard !items.isEmpty else { return (.nothing, false) }
        guard let fix = fix, Reach.isTrusted(fix, now: now) else { return (.locating, false) }
        let metres = { (item: ForestWatchNearby.Item) in Geo.distanceMetres(fix.latitude, fix.longitude, item.lat, item.lon) }
        // As at a walk stop, only a good fix says the walker is there.
        let good = Reach.supportsAutoCheckIn(fix, now: now)
        let near = items.map { (item: $0, metres: metres($0)) }
            .filter { $0.metres <= ForestWatchNearby.reach(station: $0.item.station, within: list.withinMetres) }
            .sorted { $0.metres < $1.metres }
        let tree = good ? near.first { $0.item.isTree && $0.metres <= NearbyGuide.atTreeMetres } : nil
        if let held = items.first(where: { $0.id == atId }), metres(held) <= NearbyGuide.leaveMetres,
           held.isTree || tree == nil {
            return (.at(held), false)
        }
        atId = nil
        guard let first = tree ?? near.first else { return (.nothing, false) }
        guard good, first.metres <= NearbyGuide.atTreeMetres else { return (.away(first.item, metres: first.metres), false) }
        atId = first.item.id
        return (.at(first.item), tapped.insert(first.item.id).inserted)
    }

    /// The two finds after the one on screen, nearest first.
    static func then(_ list: ForestWatchNearby?, after shown: ForestWatchNearby.Item, fix: Fix?, now: Date) -> [NearbyOther] {
        Array(others(list, fix: fix, now: now) { $0.id == shown.id }.prefix(2))
    }

    /// The one find listed as "also near" the place being walked to: the nearest that is not that place.
    static func alsoNear(_ list: ForestWatchNearby?, name: String, lat: Double, lon: Double, fix: Fix?, now: Date) -> [NearbyOther] {
        Array(others(list, fix: fix, now: now) { item in
            let apart = Geo.distanceMetres(lat, lon, item.lat, item.lon)
            // Trees share species names, so only the spot tells one from another.
            return apart <= sameSpotMetres || (!item.isTree && apart <= sameNameMetres && plain(item.name) == plain(name))
        }.prefix(1))
    }

    private static func plain(_ name: String) -> String {
        let lower = name.lowercased()
        let prefix = "blue plaque: "
        return lower.hasPrefix(prefix) ? String(lower.dropFirst(prefix.count)) : lower
    }

    /// What the list has within reach, nearest first. Nothing without a current list and a fix good enough for a distance.
    private static func others(_ list: ForestWatchNearby?, fix: Fix?, now: Date,
                               excluding: (ForestWatchNearby.Item) -> Bool) -> [NearbyOther] {
        guard let list = list, list.v == 2, now.timeIntervalSince1970 * 1000 < list.until,
              let fix = fix, Reach.isTrusted(fix, now: now) else { return [] }
        return list.current(now: now)
            .filter { !excluding($0) }
            .map { NearbyOther(item: $0, metres: Geo.distanceMetres(fix.latitude, fix.longitude, $0.lat, $0.lon)) }
            .filter { $0.metres <= ForestWatchNearby.reach(station: $0.item.station, within: list.withinMetres) }
            .sorted { $0.metres < $1.metres }
    }

    static func coinsText(_ coins: Int) -> String {
        coins == 1 ? "a coin" : "\(coins) coins"
    }

    /// What to do at a tree; nil at a place.
    static func atTreeText(_ item: ForestWatchNearby.Item) -> String? {
        guard item.isTree, let tag = item.tag else { return nil }
        guard let coins = item.coins else { return "Look for tag \(tag)" }
        return "Look for tag \(tag). Verify it on your iPhone to earn \(coinsText(coins))"
    }
}
