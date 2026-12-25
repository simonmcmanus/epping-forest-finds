import Foundation

/// What the Apple Watch Smart Stack card shows (spec/spec-native.md "The card on Apple Watch"). The app fills it in and the
/// widget lays it out; the iPhone's lock screen and Dynamic Island ignore it. Compiled into both, and Foundation-only so
/// test/forest-glance.test.js can run it.
struct ForestGlance: Codable, Hashable {
    enum Face: String, Codable {
        /// Distance and name of the next place, with "Warmer" or "Colder" when there is one to say.
        case way
        /// At a tree that can earn a coin.
        case coinTree
        /// At a place the nearby card shows.
        case arrived
        case checkedIn
        case finished
        /// No distance to give: the card's own words say why.
        case message
    }

    var face: Face
    /// Over the dial: "Heading to" for a picked place.
    var heading: String? = nil
    /// "240m" or "1.4km".
    var distance: String? = nil
    var name: String? = nil
    /// The coin line, which takes the place of the progress row.
    var note: String? = nil
    /// Whether the walker is getting closer (ForestTrend); nil says neither.
    var trend: Trend? = nil
    /// A place's picture in the widget's data (icons/<icon>.png); nil for a tree or a walk.
    var icon: String? = nil

    enum Trend: String, Codable {
        case warmer, colder
    }

    /// The nearby card's coin line: what a verify of the tree pays, and none where it pays nothing (nil or 0).
    static func earnNote(pays: Int?, atTree: Bool) -> String? {
        guard let coins = pays, coins > 0 else { return nil }
        return "Verify \(atTree ? "the tree " : "")to earn \(coins == 1 ? "a coin" : "\(coins) coins")"
    }
}

/// Warmer or colder towards one place, from the distance to it: the card's stand-in for a direction, which it cannot keep
/// up to date (it only changes when the iPhone sends a new one).
struct ForestTrend {
    /// Less than this from the reference is GPS noise.
    static let changeMetres = 10.0
    /// Core Location's speed, negative when unknown: below this the walker is taken to be standing still.
    static let movingSpeed = 0.5

    private(set) var word: ForestGlance.Trend?
    private var target: String?
    /// The distance the next word is judged against.
    private var reference = 0.0

    /// One usable fix: how far `target` is now and how fast the walker is moving. Repeating a fix changes nothing. A new
    /// target starts again from its distance. Without a usable fix, replace the whole value with a new one.
    mutating func feed(target next: String, metres: Double, speed: Double) -> ForestGlance.Trend? {
        if next != target {
            target = next
            reference = metres
            word = nil
        } else if speed < Self.movingSpeed {
            // The reference stays, so a slow walker's metres still add up.
            word = nil
        } else if abs(metres - reference) >= Self.changeMetres {
            word = metres < reference ? .warmer : .colder
            reference = metres
        }
        return word
    }
}
