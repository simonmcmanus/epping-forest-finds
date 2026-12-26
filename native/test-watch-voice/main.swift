import Foundation

// Test driver for test/watch-voice.test.js: reads {distances, directions, places, targets, rows, news, walk} and prints
// what the Watch says for each.

struct Place: Codable {
    var name: String
    var icon: String?
}
struct Target: Codable {
    var name: String
    var icon: String?
    var metres: Double
    var arrow: Double?
    var coins: String?
    var away: Bool?
}
struct News: Codable {
    var previous: String?
    var next: String
}
struct Step: Codable {
    var target: String
    var metres: Double
}
struct Input: Codable {
    var distances: [Double]
    var directions: [Double]
    var places: [Place]
    var targets: [Target]
    var rows: [Target]
    var news: [News]
    var walk: [Step]
}
struct Output: Codable {
    var distances: [String]
    var directions: [String]
    var places: [String]
    var targets: [String]
    var rows: [String]
    var news: [String]
    var walk: [Bool]
}

let input = try JSONDecoder().decode(Input.self, from: FileHandle.standardInput.readDataToEndOfFile())
var taps = ApproachTaps()
let start = Date(timeIntervalSince1970: 1_800_000_000)
let walk = input.walk.enumerated().map { index, step -> Bool in
    let now = start.addingTimeInterval(Double(index) * 5)
    _ = taps.tap(target: step.target, metres: step.metres,
                 fix: Fix(latitude: 51.65, longitude: 0.05, accuracy: 8, time: now), speed: 1.4, now: now)
    return taps.isAway(from: step.target)
}
let out = Output(
    distances: input.distances.map(Spoken.distance),
    directions: input.directions.map(Spoken.direction),
    places: input.places.map { Spoken.place($0.name, icon: $0.icon) },
    targets: input.targets.map {
        Spoken.target($0.name, icon: $0.icon, metres: $0.metres, arrow: $0.arrow, coins: $0.coins, away: $0.away ?? false)
    },
    rows: input.rows.map { Spoken.row($0.name, icon: $0.icon, metres: $0.metres, coins: $0.coins) },
    news: input.news.map { item in
        let news = { (kind: String) in ScreenNews(kind: kind, text: "now \(kind)") }
        return ScreenNews.say(news(item.next), after: item.previous.map(news)) ?? ""
    },
    walk: walk)
FileHandle.standardOutput.write(try JSONEncoder().encode(out))
