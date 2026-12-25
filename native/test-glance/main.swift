import Foundation

// Test driver for test/forest-glance.test.js: reads {trends, cards, earns} and prints what ForestGlance makes of each.

struct Step: Decodable {
    var target: String, metres: Double, speed: Double
    init(from decoder: Decoder) throws {
        var values = try decoder.unkeyedContainer()
        target = try values.decode(String.self)
        metres = try values.decode(Double.self)
        speed = try values.decode(Double.self)
    }
}
struct Earn: Codable {
    var pays: Int?
    var atTree: Bool
}
struct Input: Decodable {
    var trends: [String: [Step?]]
    var cards: [ForestGlance]
    var earns: [Earn]
}
struct Output: Codable {
    var trends: [String: [String]]
    var cards: [ForestGlance]
    var notes: [String?]
}

let input = try JSONDecoder().decode(Input.self, from: FileHandle.standardInput.readDataToEndOfFile())
let out = Output(
    trends: input.trends.mapValues { steps in
        var trend = ForestTrend()
        return steps.map { step in
            guard let step = step else {
                trend = ForestTrend()
                return "none"
            }
            return trend.feed(target: step.target, metres: step.metres, speed: step.speed)?.rawValue ?? "none"
        }
    },
    cards: input.cards,
    notes: input.earns.map { ForestGlance.earnNote(pays: $0.pays, atTree: $0.atTree) })
FileHandle.standardOutput.write(try JSONEncoder().encode(out))
