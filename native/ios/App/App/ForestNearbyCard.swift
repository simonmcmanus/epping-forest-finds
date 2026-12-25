import Foundation

// The nearby card's rules (spec/spec-native.md "Nearby on the lock screen"). Foundation only, so
// test/nearby-lock-card.test.js can compile and run it.

/// The trees, places and walks js/nearby-lockscreen.js hands over to choose from, never the person's position.
struct ForestNearbyList: Codable {
    struct Tree: Codable {
        var key: String
        var name: String
        var tag: String
        var lat: Double
        var lon: Double
        /// What a verify of it pays; nil for nothing.
        var coins: Int?
        /// The name its reports are filed under ("tree:<record>").
        var target: String?
        /// The tree that pays the first-adventure reward.
        var adventure: Bool?
        /// What the card says when standing at it (js/arrival-story.js).
        var story: String?
    }

    struct Place: Codable {
        /// The filter it is listed under.
        var kind: String
        var name: String
        var lat: Double
        var lon: Double
        var icon: String
        /// The website path the app opens for it.
        var path: String
        var station: Bool?
        /// When an event ends, in milliseconds since 1970; nil for anything that does not.
        var ends: Double?
    }

    struct Walk: Codable {
        var name: String
        var lat: Double
        var lon: Double
        var path: String
    }

    struct Town: Codable {
        var slug: String
        var name: String
        /// A closed ring of [lon, lat].
        var border: [[Double]]
    }

    struct Empty: Codable {
        /// The filters' pictures, by their names in the widget data.
        var icons: [String]
        var text: String
    }

    var v: Int
    /// Whether this person can earn coins: without it the card says nothing about them.
    var coins: Bool
    /// How close a tree or place has to be to count as nearby: the app's walking radius. Stations and walks go further.
    var withinMetres: Double
    /// Nil while the client does not know yet; empty when there is nothing to show.
    var trees: [Tree]?
    /// Nil and empty as for `trees`.
    var places: [Place]?
    /// Empty for someone who does not see walks.
    var walks: [Walk]?
    /// Where the Verify button sends a check; nil for no button.
    var verify: ForestVerifyContext?
    /// What the card says when nothing is within reach; nil unless nothing was when the list was made.
    var empty: Empty?
}

enum ForestNearbyCard {
    /// Every town's border, from the data/towns.json the app ships for its own pages (public/), in the app's order; nil if
    /// it cannot be read. Read here, so the heading holds wherever the reader goes without the app sending a list.
    static func bundledTowns(in bundle: URL) -> [ForestNearbyList.Town]? {
        struct File: Decodable { var towns: [ForestNearbyList.Town] }
        let url = bundle.appendingPathComponent("public/data/towns.json")
        return (try? Data(contentsOf: url)).flatMap { try? JSONDecoder().decode(File.self, from: $0) }?.towns
    }

    /// The town the reader is in, by the app's own rule (js/towns.js townForPoint: the first whose border holds them), with
    /// its badge's name in the widget data. "Near you" outside every town.
    static func heading(lat: Double, lon: Double, towns: [ForestNearbyList.Town]?) -> (title: String, icon: String?) {
        guard let town = towns?.first(where: { contains($0.border, lat: lat, lon: lon) }) else { return ("Near you", nil) }
        return (town.name, "town-\(town.slug)-badge")
    }

    private static func contains(_ ring: [[Double]], lat: Double, lon: Double) -> Bool {
        guard var last = ring.last, last.count == 2 else { return false }
        var inside = false
        for point in ring where point.count == 2 {
            if (point[1] > lat) != (last[1] > lat), lon < (last[0] - point[0]) * (lat - point[1]) / (last[1] - point[1]) + point[0] {
                inside.toggle()
            }
            last = point
        }
        return inside
    }

    /// The places still there: the list is chosen while the app is on screen and read for up to three hours after.
    static func current(_ places: [ForestNearbyList.Place], nowMs: Double) -> [ForestNearbyList.Place] {
        places.filter { $0.ends.map { $0 >= nowMs } ?? true }
    }

    /// The finds the card draws, from all of them nearest first: the closest (large), and one small row under it. The walk
    /// takes that row where there is one; otherwise one more find, of another kind where there is one. At a tree, only it.
    static func finds<Find>(_ all: [Find], atTree: Bool, walk: Bool, kind: (Find) -> String) -> [Find] {
        guard let first = all.first else { return [] }
        if atTree || walk { return [first] }
        let others = all.dropFirst()
        let second = others.first { kind($0) != kind(first) } ?? others.first
        return [first] + (second.map { [$0] } ?? [])
    }
}
