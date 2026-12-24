import Foundation

// Test driver for test/widget-core.test.js: reads {data, cases: [{name, …}]} and prints {name: model}.

struct Case: Codable {
    var name: String
    var state: AppState?
    var fix: LocationFix?
    var authorisation: LocationAuthorisation
    var settings: WidgetSettings?
    var now: Double
}
struct Input: Codable {
    var data: WidgetData
    var cases: [Case]
}

let input = try JSONDecoder().decode(Input.self, from: FileHandle.standardInput.readDataToEndOfFile())
var out: [String: AroundYouModel] = [:]
for item in input.cases {
    out[item.name] = AroundYou.model(data: input.data, state: item.state, fix: item.fix, authorisation: item.authorisation,
                                     settings: item.settings ?? WidgetSettings(),
                                     now: Date(timeIntervalSince1970: item.now / 1000), timeZone: TimeZone(identifier: "Europe/London")!)
}
let encoder = JSONEncoder()
encoder.outputFormatting = [.sortedKeys]
FileHandle.standardOutput.write(try encoder.encode(out))
