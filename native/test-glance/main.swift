import Foundation

// Test driver for test/forest-glance.test.js: reads {arrows, directions, cards} and prints what ForestGlance makes of each.

struct Fix: Codable {
    var fromLat: Double, fromLon: Double, toLat: Double, toLon: Double
    var speed: Double, course: Double, courseAccuracy: Double
}
struct Heading: Codable {
    var degrees: Double
    var northUp: Bool
}
struct Input: Codable {
    var arrows: [String: Fix]
    var directions: [Heading]
    var cards: [ForestGlance]
}
struct Output: Codable {
    var arrows: [String: Heading]
    var directions: [String]
    var cards: [ForestGlance]
}

let input = try JSONDecoder().decode(Input.self, from: FileHandle.standardInput.readDataToEndOfFile())
let out = Output(
    arrows: input.arrows.mapValues { fix in
        let arrow = ForestGlance.arrow(fromLat: fix.fromLat, fromLon: fix.fromLon, toLat: fix.toLat, toLon: fix.toLon,
                                       speed: fix.speed, course: fix.course, courseAccuracy: fix.courseAccuracy)
        return Heading(degrees: arrow.degrees, northUp: arrow.northUp)
    },
    directions: input.directions.map { ForestGlance.direction($0.degrees, northUp: $0.northUp) },
    cards: input.cards)
FileHandle.standardOutput.write(try JSONEncoder().encode(out))
