import Foundation

// Test driver for test/watch-nearby.test.js: reads {sends, shows, walks, reads} and prints what the iPhone's list and the Watch's
// nearby rules make of each.

struct Send: Codable {
    var since: Double, lifetimeMs: Double
    var earnsCoins: Bool
    var withinMetres: Double
    var trees: [ForestWatchNearby.Item]?
    var places: [ForestWatchNearby.Item]?
    /// Where the iPhone is, when it has a fix.
    var from: [Double]?
}
struct Show: Codable {
    var list: Bool
    var noWalk: Bool
    var finishedAt: Double?
    var nowMs: Double
}
struct Step: Codable {
    var lat: Double, lon: Double, accuracy: Double, age: Double
}
struct Walked: Codable {
    var trees: [ForestWatchNearby.Item]?
    var places: [ForestWatchNearby.Item]?
    var steps: [Step?]
}
struct Input: Codable {
    var sends: [String: Send]
    var shows: [String: Show]
    var walks: [String: Walked]
    var reads: [String: String]
}
struct Seen: Codable {
    var sight: String
    var name: String?
    var metres: Double?
    var tap: Bool
    var text: String?
}
struct Output: Codable {
    var sent: [String: String]
    var shows: [String: Bool]
    var walks: [String: [Seen]]
    /// How many of each walk's list is still on at the driver's clock.
    var live: [String: Int]
    var reads: [String: Bool]
}

/// The list a walk is checked against: its trees and places, with no iPhone position.
func listOf(_ walk: Walked) -> ForestWatchNearby {
    ForestWatchNearby(since: 0, lifetimeMs: 1, earnsCoins: true, withinMetres: 800,
                      trees: walk.trees ?? [], places: walk.places ?? [], metres: nil)!
}

func made(_ send: Send) -> ForestWatchNearby? {
    ForestWatchNearby(since: send.since, lifetimeMs: send.lifetimeMs, earnsCoins: send.earnsCoins, withinMetres: send.withinMetres,
                      trees: send.trees, places: send.places,
                      metres: send.from.map { from in { lat, lon in Geo.distanceMetres(from[0], from[1], lat, lon) } })
}

let input = try JSONDecoder().decode(Input.self, from: FileHandle.standardInput.readDataToEndOfFile())
let now = Date(timeIntervalSince1970: 1_800_000_000)
let out = Output(
    sent: try input.sends.mapValues { send in
        try made(send).map { String(decoding: try JSONEncoder().encode($0), as: UTF8.self) } ?? ""
    },
    shows: input.shows.mapValues { show in
        let list = show.list ? ForestWatchNearby(since: 1000, lifetimeMs: 9000, earnsCoins: false, withinMetres: 800,
                                                 trees: [], places: [], metres: nil) : nil
        return NearbyGuide.shows(list, noWalk: show.noWalk, finishedAt: show.finishedAt, nowMs: show.nowMs)
    },
    walks: input.walks.mapValues { walk in
        var guide = NearbyGuide()
        let list = listOf(walk)
        return walk.steps.map { step in
            let fix = step.map { Fix(latitude: $0.lat, longitude: $0.lon, accuracy: $0.accuracy, time: now.addingTimeInterval(-$0.age)) }
            let (sight, tap) = guide.look(list, fix: fix, now: now)
            switch sight {
            case .nothing: return Seen(sight: "nothing", tap: tap)
            case .locating: return Seen(sight: "locating", tap: tap)
            case let .away(item, metres): return Seen(sight: "away", name: item.key ?? item.name, metres: metres.rounded(), tap: tap)
            case let .at(item): return Seen(sight: "at", name: item.key ?? item.name, tap: tap, text: NearbyGuide.atTreeText(item))
            }
        }
    },
    live: input.walks.mapValues { listOf($0).current(now: now).count },
    reads: input.reads.mapValues { ForestWatchNearby.read(["nearby": $0]) != nil }
        .merging(["absent": ForestWatchNearby.read([:]) != nil]) { first, _ in first })
FileHandle.standardOutput.write(try JSONEncoder().encode(out))
