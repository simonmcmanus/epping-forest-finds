import Foundation

// Test driver for test/watch-coins.test.js: reads {walks: {name: [step]}, rewards} and prints what CoinMoment makes of each.

struct Step: Codable {
    var snapshot: WalkSnapshot?
    var nowMs: Double?
    var end: Bool?
    var relaunch: Bool?
}
struct Reward: Codable {
    var coins: Int
    var walkId: String
    var previous: Held?
    var shownWalkId: String
    var earnedAt: Double
    var shownAt: Double
}
struct Held: Codable {
    var walkId: String
    var coins: Int
    var earnedAt: Double
}
struct Aged: Codable {
    var snapshot: WalkSnapshot
    var nowMs: Double
}
struct Input: Codable {
    var walks: [String: [Step]]
    var rewards: [String: Reward]
    var taps: [Double]
    var stale: [String: Aged]
}
struct Shown: Codable {
    var coins: Int
    var canShow: Bool
    var label: String
}
struct Output: Codable {
    var walks: [String: [Int]]
    var rewards: [String: Shown]
    var taps: [Bool]
    var stale: [String: Bool]
}

// As the model does it: receive, then takeCoins, with the state kept across a relaunch.
func run(_ steps: [Step]) throws -> [Int] {
    var state = WalkState()
    var gains: [Int] = []
    for step in steps {
        if step.relaunch == true { state = try JSONDecoder().decode(WalkState.self, from: JSONEncoder().encode(state)) }
        if step.end == true { state.end() }
        if let snapshot = step.snapshot {
            state.receive(snapshot)
            gains.append(state.takeCoins(snapshot, nowMs: step.nowMs ?? snapshot.updatedAt))
        }
    }
    return gains
}

let input = try JSONDecoder().decode(Input.self, from: FileHandle.standardInput.readDataToEndOfFile())
let out = Output(
    walks: try input.walks.mapValues(run),
    rewards: input.rewards.mapValues { item in
        let previous = item.previous.map { CoinReward(walkId: $0.walkId, coins: $0.coins, earnedAt: $0.earnedAt) }
        let reward = CoinMoment.reward(item.coins, walkId: item.walkId, adding: previous, nowMs: item.earnedAt)
        return Shown(coins: reward.coins, canShow: CoinMoment.canShow(reward, walkId: item.shownWalkId, nowMs: item.shownAt),
                     label: CoinMoment.announcement(reward.coins))
    },
    taps: input.taps.map { CoinMoment.shouldTap(lastTapMs: 100_000, nowMs: 100_000 + $0) },
    stale: input.stale.mapValues { item in
        var state = WalkState()
        state.receive(item.snapshot)
        return state.isStale(nowMs: item.nowMs)
    })
FileHandle.standardOutput.write(try JSONEncoder().encode(out))
