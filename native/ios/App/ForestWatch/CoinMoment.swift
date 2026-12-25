import Foundation

// The coin-earned moment (spec/spec-native.md "Apple Watch"): when there is one, when it may still be shown, and whether
// it taps the wrist. No UI, sensors or storage here. Times are milliseconds since 1970.

/// The coins last seen for a walk, so that a rise can be told apart from a first sight.
struct CoinsHeld: Codable, Equatable {
    var walkId: String
    var earned: Int
}

/// Coins just earned, waiting to be shown or on screen.
struct CoinReward: Equatable {
    var walkId: String
    var coins: Int
    var earnedAt: Double
}

enum CoinMoment {
    /// How long a reward is still news: after this it is dropped unseen.
    static let keepMs: Double = 2 * 60 * 1000
    /// A coin tap this soon after another tap is left out.
    static let tapGapMs: Double = 2 * 1000

    static func isFresh(_ time: Double, nowMs: Double) -> Bool {
        nowMs - time <= keepMs
    }

    static func shouldTap(lastTapMs: Double, nowMs: Double) -> Bool {
        nowMs - lastTapMs >= tapGapMs
    }

    /// The reward to show for coins just earned, with any of the same walk's not yet dismissed added in.
    static func reward(_ coins: Int, walkId: String, adding previous: CoinReward?, nowMs: Double) -> CoinReward {
        var total = coins
        if let previous = previous, previous.walkId == walkId, isFresh(previous.earnedAt, nowMs: nowMs) {
            total += previous.coins
        }
        return CoinReward(walkId: walkId, coins: total, earnedAt: nowMs)
    }

    /// True while a waiting reward may still be shown: it is for the walk held, and recent.
    static func canShow(_ reward: CoinReward, walkId: String?, nowMs: Double) -> Bool {
        reward.walkId == walkId && isFresh(reward.earnedAt, nowMs: nowMs)
    }

    static func announcement(_ coins: Int) -> String {
        coins == 1 ? "1 coin earned" : "\(coins) coins earned"
    }
}

extension WalkState {
    /// The coins newly earned that a snapshot reports, once it has been taken with receive(). 0 for the first sight of a
    /// walk's coins, another walk, no rise, an ended walk, or a snapshot sent too long ago to be news.
    mutating func takeCoins(_ next: WalkSnapshot, nowMs: Double) -> Int {
        guard next.v == 1 else { return 0 }
        if coinsHeld?.walkId != next.walkId { coinsHeld = nil }
        // A total of 0 is also what the iPhone sends before it has loaded the walk's coin trees: nothing to go by.
        guard let coins = next.coins, coins.total > 0 else { return 0 }
        let before = coinsHeld
        coinsHeld = CoinsHeld(walkId: next.walkId, earned: coins.earned)
        guard let held = before, coins.earned > held.earned, !isEnded,
              CoinMoment.isFresh(next.updatedAt, nowMs: nowMs) else { return 0 }
        return coins.earned - held.earned
    }
}
