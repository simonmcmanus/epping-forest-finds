import Foundation

/// The nearby list as the iPhone hands it to the Watch app (spec/spec-native.md "Apple Watch"): the trees and places the
/// iPhone's card chooses from, never a position. Compiled into both; Foundation-only so test/watch-nearby.test.js can run it.
struct ForestWatchNearby: Codable, Equatable {
    struct Item: Codable, Equatable {
        var name: String
        var lat: Double
        var lon: Double
        /// A tree's page key and tag number; nil for a place.
        var key: String? = nil
        var tag: String? = nil
        /// What a verify of a tree pays; nil where it pays nothing or this person cannot earn coins.
        var coins: Int? = nil
        var station: Bool? = nil
        /// The name of a place's picture, the widget data's; nil for a tree.
        var icon: String? = nil
        /// When an event ends, in milliseconds since 1970; nil for anything that does not.
        var ends: Double? = nil

        var isTree: Bool { key != nil }
        /// Tells one find from another.
        var id: String { key ?? "\(name)@\(lat),\(lon)" }
    }

    /// Stations are shown this far off, past the walking radius.
    static let farMetres = 5_000.0
    /// An application context has a size limit: only the nearest this many trees and places are sent.
    static let limit = 100

    /// How close a find has to be to be shown: the iPhone card's rule and the Watch app's.
    static func reach(station: Bool?, within: Double) -> Double {
        station == true ? max(farMetres, within) : within
    }

    var v = 2
    /// When the nearby card was turned on, and when it stops by itself: milliseconds since 1970.
    var since: Double
    var until: Double
    var withinMetres: Double
    var items: [Item]

    /// The list in an application context; nil when the card is off, which the iPhone says with "".
    static func read(_ context: [String: Any]) -> ForestWatchNearby? {
        (context["nearby"] as? String).flatMap { try? JSONDecoder().decode(ForestWatchNearby.self, from: Data($0.utf8)) }
    }

    /// The items still on at `now`: an event past its end is left out. Every rule that reads the list goes through this, so
    /// a list whose events have all ended has nothing to show and does not turn location on.
    func current(now: Date) -> [Item] {
        items.filter { $0.ends.map { $0 >= now.timeIntervalSince1970 * 1000 } ?? true }
    }

    /// `trees` and `places` are nil while not known and empty when filtered off. Nil when, as on the iPhone's card, one is
    /// not known and the other has nothing. `metres` measures from the iPhone, to choose what is sent; it is not sent.
    init?(since: Double, lifetimeMs: Double, earnsCoins: Bool, withinMetres: Double, trees: [Item]?, places: [Item]?,
          metres: ((Double, Double) -> Double)?) {
        if (trees == nil && (places ?? []).isEmpty) || (places == nil && (trees ?? []).isEmpty) { return nil }
        self.since = since
        until = since + lifetimeMs
        self.withinMetres = withinMetres
        let trees = (trees ?? []).map { tree -> Item in
            var sent = tree
            if !earnsCoins || (tree.coins ?? 0) <= 0 { sent.coins = nil }
            return sent
        }
        let places = places ?? []
        if let metres = metres {
            // What is within reach goes first, so that nearer trees out of reach cannot crowd out a station that is in it.
            let ranked = (trees + places).map { item -> (item: Item, out: Int, metres: Double) in
                let away = metres(item.lat, item.lon)
                return (item, away <= Self.reach(station: item.station, within: withinMetres) ? 0 : 1, away)
            }
            items = ranked.sorted { ($0.out, $0.metres) < ($1.out, $1.metres) }.prefix(Self.limit).map { $0.item }
        } else {
            // No fix yet. Each list arrives nearest first, so take from them in turn.
            var mixed: [Item] = []
            for index in 0..<max(trees.count, places.count) {
                if index < trees.count { mixed.append(trees[index]) }
                if index < places.count { mixed.append(places[index]) }
            }
            items = Array(mixed.prefix(Self.limit))
        }
    }
}
