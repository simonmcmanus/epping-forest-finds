import Foundation

// Test driver for test/widget-core.test.js: reads {folder, cases: [{name, …}]}, loads each case's data as the widget does,
// and prints {models: {name: model}, trees: {name: [the tree keys loaded]}}.

struct Case: Codable {
    var name: String
    /// A data folder other than the input's.
    var folder: String?
    var state: AppState?
    var fix: LocationFix?
    var authorisation: LocationAuthorisation
    var settings: WidgetSettings?
    var now: Double
}
struct ShimmerCase: Codable {
    var name: String
    var state: AppState?
    var now: Double
}
struct Input: Codable {
    var folder: String
    var cases: [Case]
    var shimmerCases: [ShimmerCase]?
}
struct Output: Codable {
    var models: [String: AroundYouModel] = [:]
    var trees: [String: [String]] = [:]
    var shimmers: [String: WalletShimmerState.Update] = [:]
}

let input = try JSONDecoder().decode(Input.self, from: FileHandle.standardInput.readDataToEndOfFile())
var out = Output()
for item in input.cases {
    let data = try AroundYou.loadData(folder: URL(fileURLWithPath: item.folder ?? input.folder), near: item.fix)
    out.trees[item.name] = data.items.filter { $0.kind == "tree" }.map { $0.key }.sorted()
    out.models[item.name] = AroundYou.model(data: data, state: item.state, fix: item.fix, authorisation: item.authorisation,
                                            settings: item.settings ?? WidgetSettings(),
                                            now: Date(timeIntervalSince1970: item.now / 1000), timeZone: TimeZone(identifier: "Europe/London")!)
}
// Simulate separate provider invocations, round-tripping the record exactly as the app group does.
var previous: WalletShimmerState? = nil
for item in input.shimmerCases ?? [] {
    let update = WalletShimmerState.update(previous: previous, state: item.state, now: item.now)
    out.shimmers[item.name] = update
    previous = try update.record.map { try JSONDecoder().decode(WalletShimmerState.self, from: JSONEncoder().encode($0)) }
}
let encoder = JSONEncoder()
encoder.outputFormatting = [.sortedKeys]
FileHandle.standardOutput.write(try encoder.encode(out))
