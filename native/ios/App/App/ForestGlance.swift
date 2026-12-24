import Foundation

/// What the Apple Watch Smart Stack card shows (spec/spec-native.md "The card on Apple Watch"). The app fills it in and the
/// widget lays it out; the iPhone's lock screen and Dynamic Island ignore it. Compiled into both, and Foundation-only so
/// test/forest-glance.test.js can run it.
struct ForestGlance: Codable, Hashable {
    enum Face: String, Codable {
        /// Distance, name and (with a good fix) an arrow towards the next place.
        case way
        /// At a tree that can earn a coin.
        case coinTree
        case checkedIn
        case finished
        /// No distance to give: the card's own words say why.
        case message
    }

    var face: Face
    /// "240m" or "1.4km".
    var distance: String? = nil
    var name: String? = nil
    /// The coin line, which takes the place of the progress row.
    var note: String? = nil
    /// Degrees clockwise from the top of the dial, in (-180, 180]; nil draws no arrow.
    var arrow: Double? = nil
    /// The top of the dial is north rather than the direction of travel.
    var northUp: Bool? = nil

    private static let movingSpeed = 0.5
    private static let worstCourseAccuracy = 45.0
    private static let step = 15.0

    /// The arrow from a fix to a place. While moving with a usable course, up is the direction of travel; otherwise up is
    /// north. `course`, `speed` and `courseAccuracy` are Core Location's, negative when unknown. The compass is never used.
    static func arrow(fromLat: Double, fromLon: Double, toLat: Double, toLon: Double,
                      speed: Double, course: Double, courseAccuracy: Double) -> (degrees: Double, northUp: Bool) {
        let from = fromLat * .pi / 180
        let to = toLat * .pi / 180
        let east = (toLon - fromLon) * .pi / 180
        let y = sin(east) * cos(to)
        let x = cos(from) * sin(to) - sin(from) * cos(to) * cos(east)
        let bearing = atan2(y, x) * 180 / .pi
        let moving = speed >= movingSpeed && course >= 0 && courseAccuracy >= 0 && courseAccuracy <= worstCourseAccuracy
        // Whole steps, so that small GPS jitter seldom sends a new card (near a step boundary or threshold it still can).
        var degrees = ((moving ? bearing - course : bearing) / step).rounded() * step
        degrees = degrees.truncatingRemainder(dividingBy: 360)
        if degrees > 180 { degrees -= 360 }
        if degrees <= -180 { degrees += 360 }
        // Not -0.
        return (degrees + 0, !moving)
    }

    /// The nearby-trees card's coin line: what a verify of the tree pays, and none where it pays nothing (nil or 0).
    static func earnNote(pays: Int?, atTree: Bool) -> String? {
        guard let coins = pays, coins > 0 else { return nil }
        return "Verify \(atTree ? "the tree " : "")to earn \(coins == 1 ? "a coin" : "\(coins) coins")"
    }

    /// What VoiceOver says for the arrow.
    static func direction(_ degrees: Double, northUp: Bool) -> String {
        let compass = ["north", "north-east", "east", "south-east", "south", "south-west", "west", "north-west"]
        let relative = ["ahead", "ahead to the right", "to the right", "behind to the right",
                        "behind", "behind to the left", "to the left", "ahead to the left"]
        let turn = (degrees.truncatingRemainder(dividingBy: 360) + 360).truncatingRemainder(dividingBy: 360)
        let sector = Int((turn / 45).rounded()) % 8
        return northUp ? compass[sector] : relative[sector]
    }
}
