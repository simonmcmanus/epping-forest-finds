import Foundation

// Test driver for test/forest-verify.test.js: reads {tries, answers, record, lat, lon, ledger} and prints what ForestVerify makes of each.

struct Try: Codable {
    var metres: Double?
    var accuracy: Double?
    var age: Double?
}
struct Answer: Codable {
    var status: Int
    var body: String
}
struct Ledger: Codable {
    var records: [ForestVerifyRecord]
    var adding: ForestVerifyRecord
    var now: Double
}
struct Input: Codable {
    var tries: [Try]
    var answers: [Answer]
    var record: ForestVerifyRecord
    var lat: Double
    var lon: Double
    var ledger: Ledger
}
struct Verdict: Codable {
    var kind: String
    var serverTs: Double?
    var message: String
}
struct Output: Codable {
    var problems: [String?]
    var answers: [Verdict]
    var body: String
    var kept: [ForestVerifyRecord]
    var ids: [String]
    var current: [ForestVerifyRecord]
    var unlisted: [Bool]
}

func verdict(_ answer: ForestVerifyAnswer) -> Verdict {
    let message = ForestVerify.message(answer)
    switch answer {
    case .confirmed(let ts): return Verdict(kind: "confirmed", serverTs: ts, message: "")
    case .saved(let ts): return Verdict(kind: "saved", serverTs: ts, message: "")
    case .refused: return Verdict(kind: "refused", message: message)
    case .limited: return Verdict(kind: "limited", message: message)
    case .offline: return Verdict(kind: "offline", message: message)
    case .unknown: return Verdict(kind: "unknown", message: message)
    }
}

let input = try JSONDecoder().decode(Input.self, from: FileHandle.standardInput.readDataToEndOfFile())
let out = Output(
    problems: input.tries.map { ForestVerify.problem(metres: $0.metres, accuracy: $0.accuracy, age: $0.age) },
    answers: input.answers.map { verdict(ForestVerify.answer(status: $0.status, body: Data($0.body.utf8))) },
    body: String(decoding: try ForestVerify.body(input.record, lat: input.lat, lon: input.lon), as: UTF8.self),
    kept: ForestVerify.keeping(input.ledger.adding, in: input.ledger.records, now: input.ledger.now),
    ids: [ForestVerify.newId(), ForestVerify.newId()],
    current: ForestVerify.current(input.ledger.records, now: input.ledger.now),
    // What the second send of a saved report answered.
    unlisted: [.confirmed(serverTs: 1), .saved(serverTs: 1), .offline, .unknown, .confirmed(serverTs: nil)].map { ForestVerify.unlisted(after: $0) })
FileHandle.standardOutput.write(try JSONEncoder().encode(out))
