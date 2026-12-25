import Foundation

// Test driver for test/nearby-lock-card.test.js: reads {bundle, lists, headings, rows, events, guide} and prints what the lock screen card's rules
// (native/ios/App/App/ForestNearbyCard.swift) make of each.

struct Input: Codable {
    struct Heading: Codable { var lat: Double; var lon: Double }
    struct Rows: Codable { var kinds: [String]; var atTree: Bool; var walk: Bool }
    var bundle: String
    var lists: [String: String]
    var headings: [String: Heading]
    var rows: [String: Rows]
    struct Events: Codable { var nowMs: Double; var places: [ForestNearbyList.Place] }
    var events: Events
    struct Guide: Codable {
        struct Words: Codable { var name: String; var tag: String?; var pays: Int?; var arrived: Bool }
        /// [metres away, ...] one fix after another.
        var walk: [Double]
        var words: [String: Words]
        struct Find: Codable { var name: String; var lat: Double; var lon: Double }
        struct Near: Codable { var lat: Double; var lon: Double; var reach: Double; var skip: String?; var finds: [Find] }
        var near: [String: Near]
        var destination: String
        struct CheckIn: Codable { var story: String?; var stop: Int; var total: Int; var finished: Bool }
        var checkIns: [String: CheckIn]
        /// What a card says of a verification: nil for no notice.
        var notices: [String: Bool?]
    }
    var guide: Guide
    struct Card: Codable {
        /// Metres from a checked-in tree, one fix after another.
        var tree: [Double]
        struct Access: Codable { var allowed: Bool; var precise: Bool }
        var access: [String: Access]
        struct Gone: Codable { var running: Bool; var closedByApp: Bool; var hasCard: Bool }
        var gone: [String: Gone]
        var distances: [Double]
    }
    var card: Card
}
struct Output: Codable {
    struct Heading: Codable { var title: String; var icon: String? }
    var headings: [String: Heading] = [:]
    var rows: [String: [String]] = [:]
    var empty: [String: ForestNearbyList.Empty] = [:]
    var decoded: [String] = []
    var current: [String] = []
    struct Words: Codable { var headline: String; var detail: String; var pill: String; var verify: Bool }
    var arrived: [Bool] = []
    var words: [String: Words] = [:]
    var near: [String: String] = [:]
    var picked = ""
    var stale: [String: Double] = [:]
    var checkIns: [String: String] = [:]
    var atTree: [Bool] = []
    var trouble: [String: String] = [:]
    var gone: [String: Bool] = [:]
    var distances: [String] = []
    var earned: [String] = []
}

let input = try JSONDecoder().decode(Input.self, from: FileHandle.standardInput.readDataToEndOfFile())
var out = Output()
let towns = ForestNearbyCard.bundledTowns(in: URL(fileURLWithPath: input.bundle))
for (name, json) in input.lists {
    let list = try JSONDecoder().decode(ForestNearbyList.self, from: Data(json.utf8))
    out.decoded.append(name)
    out.empty[name] = list.empty
}
for (name, asked) in input.headings {
    let heading = ForestNearbyCard.heading(lat: asked.lat, lon: asked.lon, towns: towns)
    out.headings[name] = Output.Heading(title: heading.title, icon: heading.icon)
}
for (name, asked) in input.rows {
    out.rows[name] = ForestNearbyCard.finds(asked.kinds, atTree: asked.atTree, walk: asked.walk) { $0 }
}
out.current = ForestNearbyCard.current(input.events.places, nowMs: input.events.nowMs).map { $0.name }
var there = false
for metres in input.guide.walk {
    there = ForestGuide.arrived(metres: metres, was: there)
    out.arrived.append(there)
}
for (name, asked) in input.guide.words {
    let words = ForestGuide.words(name: asked.name, tag: asked.tag, pays: asked.pays, arrived: asked.arrived)
    out.words[name] = Output.Words(headline: words.headline, detail: words.detail, pill: words.pill, verify: words.verify)
}
for (name, asked) in input.guide.near {
    let found = ForestGuide.alsoNear(asked.finds, lat: asked.lat, lon: asked.lon, reach: asked.reach,
                                     skip: { $0.name == asked.skip }, position: { (lat: $0.lat, lon: $0.lon) })
    out.near[name] = found?.name ?? ""
}
for (name, asked) in input.guide.checkIns {
    out.checkIns[name] = ForestGuide.checkInWords(story: asked.story, stop: asked.stop, of: asked.total, finished: asked.finished)
}
if !input.guide.destination.isEmpty {
    let picked = try JSONDecoder().decode(ForestDestination.self, from: Data(input.guide.destination.utf8))
    out.picked = "\(picked.name)|\(picked.tree?.tag ?? "")|\(picked.icon ?? "")|\(picked.path)"
}
var atTree = false
for metres in input.card.tree {
    atTree = ForestGuide.atCheckedTree(metres: metres, was: atTree)
    out.atTree.append(atTree)
}
for (name, asked) in input.card.access {
    out.trouble[name] = ForestGuide.locationTrouble(allowed: asked.allowed, precise: asked.precise) ?? ""
}
for (name, asked) in input.card.gone {
    out.gone[name] = ForestGuide.swipedWhileAway(running: asked.running, closedByApp: asked.closedByApp, hasCard: asked.hasCard)
}
out.distances = input.card.distances.map { ForestGuide.distance(metres: $0) }
out.earned = [ForestVerify.earned(1), ForestVerify.earned(2), ForestVerify.earned(nil)]
for (name, verified) in input.guide.notices {
    out.stale[name] = ForestGuide.staleSeconds(verified: verified)
}
out.decoded.sort()
let encoder = JSONEncoder()
encoder.outputFormatting = [.sortedKeys]
FileHandle.standardOutput.write(try encoder.encode(out))
