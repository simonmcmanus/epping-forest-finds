import Foundation

// Test driver for test/watch-destination.test.js: reads {contexts, screens, walks, icons, assets} and prints what the
// Watch's destination rules make of each.

struct Screen: Codable {
    var at: Double?
    var showsNearby: Bool
    var nowMs: Double
}
struct Step: Codable {
    var lat: Double, accuracy: Double, age: Double
}
struct Walked: Codable {
    var steps: [Step?]
    /// The step at which the iPhone picks the place afresh.
    var again: Int?
}
struct Input: Codable {
    var contexts: [String: String]
    var screens: [String: Screen]
    var walks: [String: Walked]
    var icons: [String]
    var assets: [String]
}
struct Seen: Codable {
    var sight: String
    var metres: Double?
    var tap: Bool
}
struct Output: Codable {
    var read: [String: WatchDestination?]
    var screens: [String: String]
    var walks: [String: [Seen]]
    var icons: [String: String]
}

let input = try JSONDecoder().decode(Input.self, from: FileHandle.standardInput.readDataToEndOfFile())
let now = Date(timeIntervalSince1970: 1_800_000_000)
func place(at: Double) -> WatchDestination {
    WatchDestination(name: "The Owl", latitude: 51.65, longitude: 0.05, icon: "beer", at: at)
}
let assets = Set(input.assets)
var read = input.contexts.mapValues { WatchDestination.read(["destination": $0]) }
read["absent"] = WatchDestination.read([:])
let out = Output(
    read: read,
    screens: input.screens.mapValues { screen in
        switch ScreenOwner.pick(destination: screen.at.map(place), showsNearby: screen.showsNearby, nowMs: screen.nowMs) {
        case .destination: return "destination"
        case .nearby: return "nearby"
        case .walk: return "walk"
        }
    },
    walks: input.walks.mapValues { walk in
        var guide = DestinationGuide()
        return walk.steps.enumerated().map { index, step in
            let fix = step.map { Fix(latitude: $0.lat, longitude: 0.05, accuracy: $0.accuracy, time: now.addingTimeInterval(-$0.age)) }
            let picked = place(at: walk.again.map { index >= $0 ? 2 : 1 } ?? 1)
            let (sight, tap) = guide.look(picked, fix: fix, now: now)
            switch sight {
            case .locating: return Seen(sight: "locating", tap: tap)
            case let .away(metres): return Seen(sight: "away", metres: metres.rounded(), tap: tap)
            case .arrived: return Seen(sight: "arrived", tap: tap)
            }
        }
    },
    icons: Dictionary(uniqueKeysWithValues: input.icons.map { key in (key, WatchDestination.assetName(key, has: { assets.contains($0) })) }))
FileHandle.standardOutput.write(try JSONEncoder().encode(out))
