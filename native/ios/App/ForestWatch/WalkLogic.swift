import Foundation

// The Watch app's rules (spec/spec-native.md "Apple Watch"): the snapshot from the iPhone, geometry, arrival, the next stop
// and merging. No UI, sensors or storage here. Times are milliseconds since 1970 unless a name says otherwise.

/// The walk as the iPhone sends it (walkSnapshotOf, js/walks.js). Fields the Watch does not use are not decoded.
struct WalkSnapshot: Codable, Equatable {
    struct Item: Codable, Equatable {
        var kind: String
        var stopIndex: Int?
        var name: String
        var lat: Double
        var lon: Double
        var reached: Bool
        /// A stop's arrival story (walkStopArrivalStory, js/arrival-story.js); absent when there is nothing to tell.
        var story: String?
    }

    /// Coins from the walk's verified trees: earned, of the total they can pay.
    struct Coins: Codable, Equatable {
        var earned: Int
        var total: Int
        /// Of those earned, how many came from another device's verifies; absent when none.
        var brought: Int?
    }

    var v: Int
    var walkId: String
    var title: String
    var items: [Item]
    var completedAt: Double?
    var updatedAt: Double
    /// Set on a snapshot sent only for a coin: when the walk was last sent for its own sake, which staleness counts from.
    var activeAt: Double?
    /// When the walk screen was last opened on the iPhone, or the walk started again; 0 or absent when not since it launched.
    var openedAt: Double?
    var coins: Coins?

    /// The walk's stops in walking order; tree checkpoints are not shown on the Watch.
    var stops: [Item] {
        items.filter { $0.kind == "stop" && $0.stopIndex != nil }.sorted { $0.stopIndex! < $1.stopIndex! }
    }
}

/// A stop reached on the Watch that the iPhone has not yet shown as reached.
struct PendingCheckIn: Codable, Equatable {
    var walkId: String
    var stopIndex: Int
    var checkedAt: Double
    /// Handed to the system for delivery.
    var sent = false
    var deliveredAt: Double?
}

/// Everything the Watch remembers between launches.
struct WalkState: Codable, Equatable {
    /// A walk untouched for this long is no longer followed, so an old walk never starts a workout session.
    static let staleAfterMs: Double = 12 * 60 * 60 * 1000
    /// How long after a check-in reaches the iPhone a snapshot with nothing reached is taken to be "Start again".
    static let applyGraceMs: Double = 10 * 1000

    var snapshot: WalkSnapshot?
    var pending: [PendingCheckIn] = []
    /// The stop most recently reached: the next stop is looked for after it.
    var lastReached: Int?
    /// The stop (by its position in `stops`) checked in on the Watch whose "checked in" screen is still up. Nothing
    /// checks in by itself until "Next stop" clears it, or a good fix puts the walker more than Reach.autoLeaveMetres
    /// further from it than checkedInMetres.
    var justCheckedIn: Int?
    /// How far from that stop the walker was at the check-in; until a fix good enough to say, nil.
    var checkedInMetres: Double?
    /// Stop indexes that do not check in by themselves until the walker has been beyond Reach.autoLeaveMetres of them.
    var held: Set<Int>?
    /// Set by "End walk": the snapshot's openedAt at that moment. The walk is not followed until the iPhone sends a newer
    /// one, or another walk; progress alone leaves it ended.
    var endedOpenedAt: Double?
    /// Set by takeCoins (CoinMoment.swift).
    var coinsHeld: CoinsHeld?

    var isEnded: Bool { endedOpenedAt != nil }

    var stops: [WalkSnapshot.Item] { snapshot?.stops ?? [] }

    func isReached(_ position: Int) -> Bool {
        guard let snapshot = snapshot, stops.indices.contains(position) else { return false }
        let stop = stops[position]
        return stop.reached || pending.contains { $0.walkId == snapshot.walkId && $0.stopIndex == stop.stopIndex }
    }

    var reachedCount: Int { stops.indices.filter(isReached).count }

    var isFinished: Bool {
        !stops.isEmpty && (snapshot?.completedAt != nil || reachedCount == stops.count)
    }

    /// The first stop not yet reached after the last one reached, wrapping round (walkNextStopIndex, js/walks.js).
    var nextStop: Int? {
        let total = stops.count
        guard total > 0, !isFinished else { return nil }
        let from = lastReached.flatMap { index in stops.firstIndex { $0.stopIndex == index } } ?? -1
        return (1...total).map { (from + $0) % total }.first { !isReached($0) }
    }

    func isStale(nowMs: Double) -> Bool {
        guard let snapshot = snapshot else { return false }
        let checked = pending.filter { $0.walkId == snapshot.walkId }.map { $0.checkedAt }.max() ?? 0
        return nowMs - max(snapshot.activeAt ?? snapshot.updatedAt, checked) > WalkState.staleAfterMs
    }

    /// Records a check-in at a stop (by its position in `stops`); false when it was already reached.
    mutating func checkIn(_ position: Int, fix: Fix?, nowMs: Double) -> Bool {
        guard let snapshot = snapshot, stops.indices.contains(position), !isReached(position) else { return false }
        let index = stops[position].stopIndex!
        pending.append(PendingCheckIn(walkId: snapshot.walkId, stopIndex: index, checkedAt: nowMs))
        lastReached = index
        justCheckedIn = position
        // A weaker fix (as "I'm here" allows) would be a poor mark to measure walking on from.
        let good = fix.flatMap { Reach.supportsAutoCheckIn($0, now: Date(timeIntervalSince1970: nowMs / 1000)) ? $0 : nil }
        checkedInMetres = good.map { Geo.distanceMetres($0.latitude, $0.longitude, stops[position].lat, stops[position].lon) }
        return true
    }

    mutating func end() {
        guard let snapshot = snapshot else { return }
        endedOpenedAt = snapshot.openedAt ?? 0
        justCheckedIn = nil
    }

    /// Checks in at the next stop when a good enough fix puts the walker on it; true when it did.
    mutating func autoCheckIn(_ fix: Fix?, now: Date) -> Bool {
        guard !isEnded, let fix = fix, Reach.supportsAutoCheckIn(fix, now: now) else { return false }
        let metres = { (stop: WalkSnapshot.Item) in Geo.distanceMetres(fix.latitude, fix.longitude, stop.lat, stop.lon) }
        let left = stops.filter { metres($0) > Reach.autoLeaveMetres }.map { $0.stopIndex! }
        held?.subtract(left)
        if let done = justCheckedIn, stops.indices.contains(done) {
            let away = metres(stops[done])
            let from = checkedInMetres ?? away
            checkedInMetres = from
            if away - from > Reach.autoLeaveMetres {
                // Walked on without tapping "Next stop". A next stop already within range must not follow on the spot.
                justCheckedIn = nil
                if let position = nextStop, metres(stops[position]) <= Reach.autoMetres {
                    held = (held ?? []).union([stops[position].stopIndex!])
                }
            }
        }
        guard justCheckedIn == nil, let position = nextStop, metres(stops[position]) <= Reach.autoMetres,
              held?.contains(stops[position].stopIndex!) != true else { return false }
        return checkIn(position, fix: fix, nowMs: now.timeIntervalSince1970 * 1000)
    }

    /// Takes the iPhone's latest snapshot. Check-ins it confirms are forgotten; "Start again" on the iPhone clears
    /// them too. Returns true for a "Start again".
    @discardableResult
    mutating func receive(_ next: WalkSnapshot) -> Bool {
        guard next.v == 1 else { return false }
        var restarted = false
        var reachedElsewhere = false
        let reachedNow = Set(next.stops.filter { $0.reached }.map { $0.stopIndex! })
        if let old = snapshot, old.walkId == next.walkId {
            let reachedBefore = Set(old.stops.filter { $0.reached }.map { $0.stopIndex! })
            if !reachedBefore.subtracting(reachedNow).isEmpty {
                restarted = true
                pending.removeAll { $0.walkId == next.walkId }
                lastReached = nil
            }
            let newlyReached = reachedNow.subtracting(reachedBefore)
            if let newest = newlyReached.max() { lastReached = newest }
            let ownCheckIns = Set(pending.filter { $0.walkId == next.walkId }.map { $0.stopIndex })
            reachedElsewhere = !newlyReached.subtracting(ownCheckIns).isEmpty
        } else {
            lastReached = reachedNow.max()
            justCheckedIn = nil
            held = nil
            endedOpenedAt = nil
        }
        if let ended = endedOpenedAt, (next.openedAt ?? 0) > ended { endedOpenedAt = nil }
        // "Start again" whose earlier snapshots never arrived: the iPhone had the check-in, yet now has nothing reached.
        if reachedNow.isEmpty && next.completedAt == nil {
            let count = pending.count
            pending.removeAll { entry in
                guard entry.walkId == next.walkId, let delivered = entry.deliveredAt else { return false }
                return next.updatedAt > delivered + WalkState.applyGraceMs
            }
            if pending.count != count {
                restarted = true
                lastReached = nil
            }
        }
        pending.removeAll { $0.walkId == next.walkId && reachedNow.contains($0.stopIndex) }
        snapshot = next
        if restarted {
            // The walker may still be standing on a stop that was just cleared.
            justCheckedIn = nil
            held = Set(next.stops.map { $0.stopIndex! })
        } else if reachedElsewhere, let position = nextStop {
            // Reached on the iPhone: the stop after it must not follow on the spot.
            held = (held ?? []).union([stops[position].stopIndex!])
        } else if reachedElsewhere && isFinished {
            // Finished on the iPhone: an earlier stop's story does not belong on "Walk finished".
            justCheckedIn = nil
        }
        return restarted
    }
}

/// A location fix. A negative accuracy is Core Location's "invalid".
struct Fix: Equatable {
    var latitude: Double
    var longitude: Double
    var accuracy: Double
    var time: Date
}

/// The check-in rules of js/walks.js (WALK_STOP_RANGE_METRES, WALK_STOP_LEAVE_METRES, walkFixIssue).
enum Reach {
    static let rangeMetres = 75.0
    static let leaveMetres = 90.0
    static let maxFixAge: TimeInterval = 2 * 60

    /// A stop checks in by itself within this distance, on a fix at least this accurate and this recent. Anything
    /// weaker is left to "I'm here".
    static let autoMetres = 10.0
    static let autoAccuracyMetres = 20.0
    static let autoMaxFixAge: TimeInterval = 15
    /// How far away counts as having left a held stop; more than autoMetres so GPS wobble does not release it.
    static let autoLeaveMetres = 15.0

    static func supportsAutoCheckIn(_ fix: Fix, now: Date) -> Bool {
        fix.accuracy >= 0 && fix.accuracy <= autoAccuracyMetres && now.timeIntervalSince(fix.time) <= autoMaxFixAge
    }

    static func isTrusted(_ fix: Fix?, now: Date) -> Bool {
        guard let fix = fix else { return false }
        return fix.accuracy >= 0 && fix.accuracy <= rangeMetres && now.timeIntervalSince(fix.time) <= maxFixAge
    }

    static func inRange(metres: Double, wasInRange: Bool) -> Bool {
        metres <= (wasInRange ? leaveMetres : rangeMetres)
    }
}

/// Warmer and colder taps on the way to the next stop: slow ticks within farMetres, quicker within nearMetres, one
/// "colder" when walking away, and nothing while standing still.
struct ApproachTaps {
    enum Tap: Equatable { case closer, colder }

    static let farMetres = 100.0
    static let nearMetres = 35.0
    static let farInterval: TimeInterval = 5
    static let nearInterval: TimeInterval = 2
    /// This much further than the closest so far is walking away.
    static let awayMetres = 10.0
    /// Closing in again by this much after that brings the taps back.
    static let backMetres = 3.0
    /// Not moving for this long is standing still.
    static let stillAfter: TimeInterval = 10
    static let movingSpeed = 0.5
    /// Without a speed, how far a fix must be from the last mark to count as movement.
    static let movedMetres = 5.0
    /// No taps this long after the arrival or check-in haptic.
    static let quietAfterAlert: TimeInterval = 3
    /// The least gap between a tap and a following alert, so the alert is not swallowed.
    static let gapBeforeAlert: TimeInterval = 0.5

    private var target: String?
    private var closest: Double?
    /// The furthest reached since "colder"; nil when not walking away.
    private var farthest: Double?
    private var lastTap: Date?
    private var quietUntil = Date.distantPast
    private var mark: Fix?
    private var movedAt: Date?

    /// Walking away from `target`: from its "colder" tap until the walker closes in again.
    func isAway(from target: String) -> Bool { self.target == target && farthest != nil }

    /// For a new walk or an ended one. A quiet spell after an alert still runs out.
    mutating func reset() {
        let quiet = quietUntil
        self = ApproachTaps()
        quietUntil = quiet
    }

    /// An arrival or check-in haptic is about to play; returns how long to hold it so it clears the last tap.
    mutating func alert(at now: Date) -> TimeInterval {
        let wait = lastTap.map { max(0, ApproachTaps.gapBeforeAlert - now.timeIntervalSince($0)) } ?? 0
        quietUntil = now.addingTimeInterval(wait + ApproachTaps.quietAfterAlert)
        return wait
    }

    /// The tap to play now, if any. `target` names the stop being walked to, `metres` is the distance to it and `speed`
    /// is the fix's speed in metres a second, nil when unknown. Call about once a second.
    mutating func tap(target next: String, metres: Double, fix: Fix, speed: Double?, now: Date) -> Tap? {
        if next != target {
            target = next
            closest = nil
            farthest = nil
            lastTap = nil
        }
        guard Reach.supportsAutoCheckIn(fix, now: now) else { return nil }

        if let speed = speed {
            if speed >= ApproachTaps.movingSpeed { movedAt = fix.time }
            mark = fix
        } else if let last = mark {
            if Geo.distanceMetres(last.latitude, last.longitude, fix.latitude, fix.longitude) >= ApproachTaps.movedMetres {
                movedAt = fix.time
                mark = fix
            }
        } else {
            mark = fix
        }
        guard let moved = movedAt, now.timeIntervalSince(moved) < ApproachTaps.stillAfter else { return nil }

        guard metres <= ApproachTaps.farMetres else {
            closest = nil
            farthest = nil
            return nil
        }
        if let away = farthest {
            let furthest = max(away, metres)
            farthest = furthest
            guard furthest - metres >= ApproachTaps.backMetres else { return nil }
            farthest = nil
            closest = metres
        }
        let best = min(closest ?? metres, metres)
        closest = best
        // Within autoMetres the check-in takes over.
        guard metres > Reach.autoMetres, now >= quietUntil else { return nil }
        if metres - best >= ApproachTaps.awayMetres {
            farthest = metres
            lastTap = now
            return .colder
        }
        let interval = metres > ApproachTaps.nearMetres ? ApproachTaps.farInterval : ApproachTaps.nearInterval
        // A little slack, so a once-a-second timer firing early does not stretch the gap by a whole second.
        if let last = lastTap, now.timeIntervalSince(last) < interval - 0.25 { return nil }
        lastTap = now
        return .closer
    }
}

/// What VoiceOver reads on the Watch.
enum Spoken {
    static func distance(_ metres: Double) -> String {
        let short = Geo.format(metres)
        let km = short.hasSuffix("km")
        let number = String(short.dropLast(km ? 2 : 1))
        return "\(number) \(km ? "kilometre" : "metre")\(number == "1" ? "" : "s")"
    }

    /// Where an arrow turned this many degrees from straight ahead points.
    static func direction(_ degrees: Double) -> String {
        let turn = (degrees.truncatingRemainder(dividingBy: 360) + 360).truncatingRemainder(dividingBy: 360)
        let names = ["ahead", "ahead and right", "right", "behind and right", "behind", "behind and left", "left", "ahead and left"]
        return names[Int((turn + 22.5) / 45) % 8]
    }

    private static let kinds = [
        "art": "art", "beer": "pub", "celebrities": "famous people", "crown": "royal history", "education": "school",
        "event": "event", "film": "film", "ghost": "ghost story", "historic": "historic place", "literature": "literature",
        "medicine": "medicine", "plaques": "plaque", "blue-plaques": "blue plaque", "politics": "politics", "ponds": "pond",
        "science": "science", "social-history": "social history", "waymarked": "path",
        "wwII": "Second World War", "national-rail": "railway station", "underground": "Underground station",
        "bus": "bus stop",
    ]

    /// The words for a place's picture; nil for the pin, and for the walker, which gyms and walk stops share: neither says anything.
    private static func kind(_ icon: String?) -> String? {
        guard let icon = icon, !icon.isEmpty, icon != "pin", icon != "walking-large" else { return nil }
        if let known = kinds[icon] { return known }
        if icon.hasPrefix("landmark-") { return icon.dropFirst(9).replacingOccurrences(of: "-", with: " ") }
        if icon.hasPrefix("tree-") { return icon.dropFirst(5).replacingOccurrences(of: "-", with: " ") + " tree" }
        return icon.replacingOccurrences(of: "-", with: " ")
    }

    /// A name, with what its picture shows where the name does not already say it.
    static func place(_ name: String, icon: String?) -> String {
        guard let kind = kind(icon) else { return name }
        let said = kind.hasSuffix(" tree") ? String(kind.dropLast(5)) : kind
        return name.lowercased().contains(said.lowercased()) ? name : "\(name), \(kind)"
    }

    /// The arrow, distance and name as one sentence.
    static func target(_ name: String, icon: String?, metres: Double, arrow: Double?, coins: String?, away: Bool) -> String {
        [place(name, icon: icon), distance(metres), arrow.map { direction($0) }, away ? "further away" : nil, coins]
            .compactMap { $0 }.joined(separator: ", ")
    }

    /// A find listed under the target.
    static func row(_ name: String, icon: String?, metres: Double, coins: String?) -> String {
        target(name, icon: icon, metres: metres, arrow: nil, coins: coins, away: false)
    }
}

/// A screen as VoiceOver hears of it: `kind` says which screen, whatever the distance on it.
struct ScreenNews: Equatable {
    var kind: String
    var text: String

    /// What to announce on moving between screens; nil on the first, or on the same kind again.
    static func say(_ next: ScreenNews, after previous: ScreenNews?) -> String? {
        guard let previous = previous, previous.kind != next.kind else { return nil }
        return next.text
    }
}

enum Geo {
    static func distanceMetres(_ lat1: Double, _ lon1: Double, _ lat2: Double, _ lon2: Double) -> Double {
        let rad = Double.pi / 180
        let a = pow(sin((lat2 - lat1) * rad / 2), 2) + cos(lat1 * rad) * cos(lat2 * rad) * pow(sin((lon2 - lon1) * rad / 2), 2)
        return 2 * 6_371_000 * asin(min(1, sqrt(a)))
    }

    /// Degrees clockwise from true north, 0 up to 360.
    static func bearing(_ lat1: Double, _ lon1: Double, _ lat2: Double, _ lon2: Double) -> Double {
        let rad = Double.pi / 180
        let y = sin((lon2 - lon1) * rad) * cos(lat2 * rad)
        let x = cos(lat1 * rad) * sin(lat2 * rad) - sin(lat1 * rad) * cos(lat2 * rad) * cos((lon2 - lon1) * rad)
        return (atan2(y, x) / rad + 360).truncatingRemainder(dividingBy: 360)
    }

    /// The angle to draw the arrow at, taken the short way round from `previous` so it never spins the long way.
    static func unwrapped(_ angle: Double, near previous: Double) -> Double {
        var turn = (angle - previous).truncatingRemainder(dividingBy: 360)
        if turn > 180 { turn -= 360 }
        if turn < -180 { turn += 360 }
        return previous + turn
    }

    /// The app's distance format (formatDistance, js/normalize.js): "240m", "1.2km".
    static func format(_ metres: Double) -> String {
        if metres.rounded() < 1000 { return "\(Int(metres.rounded()))m" }
        let km = metres / 1000
        var text = String(format: km < 10 ? "%.1f" : "%.0f", km)
        if text.hasSuffix(".0") { text.removeLast(2) }
        return "\(text)km"
    }
}
