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
        /// The app could not yet tell what a verify pays, so the card draws a coin with no number.
        var unsure: Bool? = nil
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

/// A place picked in the app, as js/nearby-lockscreen.js hands it over (spec/spec-native.md "A picked place on the lock
/// screen"). Never the person's position.
struct ForestDestination: Codable {
    var name: String
    var lat: Double
    var lon: Double
    /// The picture's name in the widget data; nil for a tree.
    var icon: String?
    /// The website path the app opens for it.
    var path: String
    /// When it was picked, in milliseconds since 1970: the same place picked again is a new one.
    var since: Double
    /// A tagged register tree, which the card can verify.
    var tree: ForestNearbyList.Tree?
}

enum ForestGuide {
    static let lifetimeMs = 3.0 * 60 * 60 * 1000
    static let arriveMetres = 10.0
    /// Once arrived, this far off before it is a walk again, so GPS wobble does not flip the card.
    static let leaveMetres = 15.0

    /// The walk card's "at the tree" after a check-in there: shown within 10 m, and held until past 25 m.
    static func atCheckedTree(metres: Double, was: Bool) -> Bool {
        metres <= (was ? 25 : arriveMetres)
    }

    /// Why a card cannot follow the person, or nil. It is what the card says when this changes under it.
    static func locationTrouble(allowed: Bool, precise: Bool) -> String? {
        if !allowed { return "Location is off" }
        return precise ? nil : "Precise Location is off"
    }

    static let locationRemedy = "Turn it on in iPhone Settings."

    /// A card that was up, with no app running to see it go, and not closed by the app as it quit: the person swiped it away.
    static func swipedWhileAway(running: Bool, closedByApp: Bool, hasCard: Bool) -> Bool {
        !running && !closedByApp && !hasCard
    }

    /// "120 m", as the lock screen cards and widgets write a distance (EFFWidgets/Core/Format.swift).
    static func distance(metres: Double) -> String {
        if metres.rounded() < 1000 { return "\(Int(metres.rounded())) m" }
        let km = metres / 1000
        var text = String(format: km < 10 ? "%.1f" : "%.0f", km)
        if text.hasSuffix(".0") { text.removeLast(2) }
        return "\(text) km"
    }

    /// How long after it is sent iOS may call a card stale. The app re-sends one within a minute or so; a card saying a
    /// verification is under way or failed (`verified` false) must not stand much past the minute that message lasts.
    static func staleSeconds(verified: Bool?) -> Double {
        verified == false ? 70 : 120
    }

    static func arrived(metres: Double, was: Bool) -> Bool {
        metres <= (was ? leaveMetres : arriveMetres)
    }

    /// As the widgets write it (EFFWidgets/Core/Format.swift): the app's walking pace of 5 km/h.
    static func walkingTime(metres: Double) -> String {
        let minutes = metres / (5000.0 / 60)
        return minutes < 1 ? "< 1 min" : "\(Int(minutes.rounded())) min"
    }

    struct Words: Equatable {
        var headline: String
        var detail: String
        /// The header's button: "Stop", or "Done" once there.
        var pill: String
        /// The card asks for the tree to be verified.
        var verify: Bool
    }

    /// `pays` is what a verify of the tree pays now; nil or 0 for a place or a tree that pays nothing.
    static func words(name: String, tag: String?, pays: Int?, arrived: Bool) -> Words {
        let full = tag.map { "\(name), tag \($0)" } ?? name
        guard arrived else { return Words(headline: full, detail: "", pill: "Stop", verify: false) }
        guard let tag = tag, (pays ?? 0) > 0 else { return Words(headline: "You've arrived", detail: full, pill: "Done", verify: false) }
        return Words(headline: "You're at the \(name == "Veteran tree" ? "veteran tree" : name)", detail: "Look for tag \(tag)",
                     pill: "Done", verify: true)
    }

    /// What a check-in says while a picked place's card covers the walk's: the stop reached, never the place.
    static func checkInWords(story: String?, stop: Int, of total: Int, finished: Bool) -> String {
        story ?? (finished ? "All stops reached" : "Stop \(stop) of \(total)")
    }

    /// The "also near" row: the first of `all` (nearest first) that is not where the card is already pointing, by name
    /// (`skip`) or by standing within `reach` metres of it.
    static func alsoNear<Find>(_ all: [Find], lat: Double, lon: Double, reach: Double, skip: (Find) -> Bool,
                               position: (Find) -> (lat: Double, lon: Double)) -> Find? {
        all.first { find in
            let at = position(find)
            // Flat ground is near enough over a few metres.
            let north = (at.lat - lat) * 111_320
            let east = (at.lon - lon) * 111_320 * cos(lat * .pi / 180)
            return !skip(find) && (north * north + east * east).squareRoot() > reach
        }
    }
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
    /// its badge's name in the widget data. "Nearby" outside every town.
    static func heading(lat: Double, lon: Double, towns: [ForestNearbyList.Town]?) -> (title: String, icon: String?) {
        guard let town = towns?.first(where: { contains($0.border, lat: lat, lon: lon) }) else { return ("Nearby", nil) }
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
