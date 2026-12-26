import Foundation

/// The rules of the lock screen card's Verify button (spec/spec-native.md "Verify on the card"). Foundation only, so
/// test/forest-verify.test.js compiles and runs it. The report is the one an in-app verify sends (js/community.js
/// communitySubmitReport); like it, it carries no sign-in token, only the device id.

/// Where to send a check and as whom, as js/nearby-lockscreen.js hands it over.
struct ForestVerifyContext: Codable {
    var url: String
    var deviceId: String
}

/// A check the button has sent, kept until the app has read it. Positions are the tree's, never the person's.
struct ForestVerifyRecord: Codable, Equatable {
    var id: String
    /// The tree's `#tree=` key.
    var key: String
    var target: String
    var deviceId: String
    var lat: Double
    var lon: Double
    var adventure: Bool
    var ts: Double
    /// The server has said it holds the report.
    var confirmed: Bool
    var serverTs: Double?
    /// Held by the server but not yet in this device's list: the app sends it again.
    var unlisted: Bool? = nil
}

enum ForestVerifyAnswer: Equatable {
    case confirmed(serverTs: Double?)
    /// Stored, but not yet in this device's list: the same report sent again adds it.
    case saved(serverTs: Double?)
    case refused
    case limited
    case offline
    /// It may or may not have arrived.
    case unknown
}

enum ForestVerify {
    static let atTreeMetres = 10.0
    static let worstAccuracy = 20.0
    static let fixLifetime = 20.0
    private static let unansweredLifetimeMs = 24.0 * 60 * 60 * 1000
    private static let keptRecords = 50
    private static let idCharacters = Array("abcdefghijklmnopqrstuvwxyz0123456789")

    static func newId() -> String {
        String((0..<24).map { _ in idCharacters[Int.random(in: 0..<idCharacters.count)] })
    }

    /// Why a tap cannot send, or nil. `metres`, `accuracy` and `age` describe the latest fix; nil for no fix.
    static func problem(metres: Double?, accuracy: Double?, age: Double?) -> String? {
        guard let metres = metres, let accuracy = accuracy, let age = age,
              accuracy >= 0, accuracy <= worstAccuracy, abs(age) <= fixLifetime else {
            return "Waiting for an accurate location. Try again."
        }
        return metres <= atTreeMetres ? nil : "Get within 10 m of the tree and try again."
    }

    /// The JSON an in-app verify posts. `lat`/`lon` are the person's, to the same 6 places.
    static func body(_ record: ForestVerifyRecord, lat: Double, lon: Double) throws -> Data {
        func six(_ value: Double) -> Double { (value * 1_000_000).rounded() / 1_000_000 }
        var report: [String: Any] = [
            "id": record.id, "deviceId": record.deviceId, "kind": "tree", "target": record.target, "status": "VERIFIED",
            "targetLat": record.lat, "targetLon": record.lon, "lat": six(lat), "lon": six(lon),
        ]
        if record.adventure { report["adventure"] = true }
        return try JSONSerialization.data(withJSONObject: report)
    }

    /// Only the server's own "ok" or "saved" is a success: anything else, a sign-in page included, is not.
    static func answer(status: Int, body: Data) -> ForestVerifyAnswer {
        let json = (try? JSONSerialization.jsonObject(with: body)) as? [String: Any] ?? [:]
        let stamp = [json["storedAt"], json["ts"]].compactMap { ($0 as? NSNumber)?.doubleValue }.first { $0 > 0 }
        if (200..<300).contains(status), json["ok"] as? Bool == true { return .confirmed(serverTs: stamp) }
        if json["saved"] as? Bool == true { return .saved(serverTs: stamp) }
        if status == 429 { return .limited }
        if (400..<500).contains(status), status != 408 { return .refused }
        return .unknown
    }

    /// What the card says when a check did not go through.
    static func message(_ answer: ForestVerifyAnswer) -> String {
        switch answer {
        case .offline: return "You're offline. Open the app to verify it."
        case .refused: return "Not accepted. Open the app to verify it."
        case .limited: return "Too many checks just now. Try again later."
        default: return "No answer. Open the app to verify it."
        }
    }

    /// With no number where the app could not tell what a verify pays.
    static func earned(_ coins: Int?) -> String {
        guard let coins = coins else { return "You earned a coin" }
        return coins == 1 ? "1 coin earned" : "\(coins) coins earned"
    }

    /// The record for this tree and device, so a second try sends the same report.
    static func record(for target: String, deviceId: String, in records: [ForestVerifyRecord]) -> ForestVerifyRecord? {
        records.first { $0.target == target && $0.deviceId == deviceId }
    }

    /// Whether a report first answered "saved" is still missing from this device's list after being sent again.
    static func unlisted(after again: ForestVerifyAnswer) -> Bool {
        if case .confirmed = again { return false }
        return true
    }

    /// `records` without the unanswered ones more than a day old.
    static func current(_ records: [ForestVerifyRecord], now: Double) -> [ForestVerifyRecord] {
        records.filter { $0.confirmed || now - $0.ts < unansweredLifetimeMs }
    }

    /// `records` with this one in place of any for the same tree and device, without old unanswered ones.
    static func keeping(_ record: ForestVerifyRecord, in records: [ForestVerifyRecord], now: Double) -> [ForestVerifyRecord] {
        let others = current(records, now: now).filter { !($0.target == record.target && $0.deviceId == record.deviceId) }
        return Array((others + [record]).suffix(keptRecords))
    }
}
