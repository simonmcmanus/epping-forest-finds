import Foundation

// Test driver for test/nearby-lock-card.test.js: reads {bundle, lists, headings, rows, events} and prints what the lock screen card's rules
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
}
struct Output: Codable {
    struct Heading: Codable { var title: String; var icon: String? }
    var headings: [String: Heading] = [:]
    var rows: [String: [String]] = [:]
    var empty: [String: ForestNearbyList.Empty] = [:]
    var decoded: [String] = []
    var current: [String] = []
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
out.decoded.sort()
let encoder = JSONEncoder()
encoder.outputFormatting = [.sortedKeys]
FileHandle.standardOutput.write(try encoder.encode(out))
