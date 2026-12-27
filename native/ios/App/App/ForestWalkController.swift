import ActivityKit
import CoreLocation
import UIKit

/// The walk snapshot js/walk-snapshot.js builds: walk data only, never the walker's position.
struct ForestWalkSnapshot: Codable {
    struct Coins: Codable { var earned: Int; var total: Int }
    struct Item: Codable {
        var kind: String
        var name: String
        var lat: Double
        var lon: Double
        var reached: Bool
        var stopIndex: Int?
        var order: Int?
        var coin: Bool?
        var verified: Bool?
        /// What the card says on checking in here (js/arrival-story.js); nil where there is nothing true to say.
        var story: String?

        var index: Int { (kind == "stop" ? stopIndex : order) ?? -1 }
        var key: String { "\(kind):\(index)" }
    }

    var v: Int
    var walkId: String
    var title: String
    var coins: Coins
    var items: [Item]
    var completedAt: Double?
    var updatedAt: Double
}

struct ForestWalkCheckIn: Codable {
    var kind: String
    var index: Int
    /// Milliseconds since 1970, the client's clock.
    var at: Double
}

/// One followed walk, kept across launches until the client stops it, so check-ins made while locked are not lost.
private struct ForestWalkState: Codable {
    var session: Double
    var metresPerMinute: Double
    var snapshot: ForestWalkSnapshot
    var checkIns: [ForestWalkCheckIn] = []
    var lastKey: String?
    var lastAt: Double?
    /// The last item's tree was verified while it was the last one.
    var lastVerified = false
    var ended = false
    /// The app took the card away as it quit, so its absence is not a swipe.
    var closedByApp: Bool?
}

/// What the walk card takes from ForestNearbyController, which sets itself as `companion`. This file never reaches for
/// that controller itself: each one's first use would then wait on the other's.
@available(iOS 16.1, *)
protocol ForestWalkCompanion: AnyObject {
    /// The picked place's card, which takes the walk card's place while there is one.
    func destinationContent() -> ForestWalkActivityAttributes.ContentState?
    /// The closest find that is not the stop being walked to.
    func alsoNear(from here: CLLocation, lat: Double, lon: Double) -> ForestWalkActivityAttributes.NearbyItem?
    /// The walk is over and its card `card` is about to go: true when the picked place takes it over instead.
    func takeOver(_ card: Activity<ForestWalkActivityAttributes>) -> Bool
    /// `card` was taken over, so it is no longer the walk's to change or end.
    func holds(_ card: Activity<ForestWalkActivityAttributes>) -> Bool
    /// The walk is no longer followed; `dismissed` when its card was swiped away.
    func walkEnded(dismissed: Bool)
    /// The app is quitting, so it is about to take every card away itself.
    func closingCards()
}

@available(iOS 16.1, *)
extension Activity {
    /// Still on the lock screen: a stale card is, though its words are old.
    var isUp: Bool { activityState != .ended && activityState != .dismissed }
}

/// Follows a walk on the lock screen: checks stops and trees in within 10 m, keeps the Live Activity up to date and stops
/// location when the walk finishes, is turned off, or after four hours. Nothing about the walker's position is stored or sent.
/// Use on the main thread.
final class ForestWalkController: NSObject, ForestWalkLocationListener {
    static let shared = ForestWalkController()

    private static let storageKey = "ffWalkActivity"
    private static let checkInMetres = 10.0
    private static let worstAccuracy = 20.0
    private static let fixLifetime = 20.0
    private static let justCheckedIn = 60.0
    static let maxDuration = 4.0 * 60 * 60
    private static let lingerAfterFinish = 15.0 * 60

    var onCheckIn: (() -> Void)?
    /// A ForestWalkCompanion.
    weak var companion: AnyObject?

    /// A walk is being followed, so its activity is the one card.
    var following: Bool { state.map { !$0.ended } ?? false }

    private var state: ForestWalkState?
    private var fix: CLLocation?
    /// Warmer or colder towards the next place, for the Watch card.
    private var trend = ForestTrend()
    private(set) var running = false
    /// The checked-in tree the card says the person is at.
    private var atTreeKey: String?
    private var timer: Timer?
    private var shown: Any?
    private var shownAt = Date.distantPast
    private var work: Task<Void, Never>?
    private var watcher: Task<Void, Never>?

    private override init() {
        super.init()
        if let data = UserDefaults.standard.data(forKey: Self.storageKey) {
            state = try? JSONDecoder().decode(ForestWalkState.self, from: data)
        }
        NotificationCenter.default.addObserver(self, selector: #selector(willTerminate), name: UIApplication.willTerminateNotification, object: nil)
        // A card left from before a relaunch has no location behind it: never leave its distance standing, and take away one
        // whose four hours ran out while the app was closed.
        if state?.ended == false, expired { finishOrExpire() } else { refresh() }
    }

    private var now: Double { Date().timeIntervalSince1970 * 1000 }
    private var expired: Bool {
        guard let state = state else { return true }
        return now - state.session >= Self.maxDuration * 1000
    }

    var stateForClient: [String: Any] {
        guard let state = state else { return ["active": false, "running": false, "checkIns": [Any]()] }
        return [
            "active": !state.ended && !expired,
            "running": running,
            "session": state.session,
            "walkId": state.snapshot.walkId,
            "checkIns": state.checkIns.map { ["kind": $0.kind, "index": $0.index, "at": $0.at] as [String: Any] },
        ]
    }

    // MARK: From the client

    /// A card swiped away while the app was not running: nothing saw it go, and it is not to come back by itself.
    @available(iOS 16.1, *)
    func noteSwipedAway() {
        guard let current = state, !current.ended else { return }
        let hasCard = walkActivities().contains { $0.attributes.walkId == current.snapshot.walkId && $0.isUp }
        guard ForestGuide.swipedWhileAway(running: running, closedByApp: current.closedByApp == true, hasCard: hasCard) else { return }
        dismissed()
    }

    @available(iOS 16.1, *)
    func start(snapshot: ForestWalkSnapshot, session: Double, metresPerMinute: Double) throws {
        let previous = state
        let resuming = state?.session == session && state?.snapshot.walkId == snapshot.walkId
        if resuming, state?.ended == true {
            // A finished walk keeps its last card. One swiped away gets a new card when the walker starts it again.
            if state?.snapshot.completedAt != nil { return }
            state?.ended = false
        }
        if !resuming {
            state = ForestWalkState(session: session, metresPerMinute: metresPerMinute, snapshot: snapshot)
        } else {
            apply(snapshot)
        }
        if expired || snapshot.completedAt != nil { finishOrExpire(); return }

        let content = makeContent()
        let existing = Activity<ForestWalkActivityAttributes>.activities
        var current = existing.first { $0.attributes.walkId == snapshot.walkId && $0.isUp }
        for other in existing where other.id != current?.id { end(other, after: nil) }
        if current == nil {
            do {
                current = try request(walkId: snapshot.walkId, content: content)
            } catch {
                // No card, so no location either. What the walk before this checked in stays for the client.
                stopLocation()
                state = previous
                state?.ended = true
                if state == nil { UserDefaults.standard.removeObject(forKey: Self.storageKey) }
                save()
                throw error
            }
            remember(content)
        }
        if let current = current { watch(current) }
        state?.closedByApp = nil
        running = true
        ForestWalkLocation.shared.add(self)
        scheduleTimer()
        save()
        refresh()
    }

    func update(snapshot: ForestWalkSnapshot, session: Double) {
        guard state?.session == session, state?.snapshot.walkId == snapshot.walkId, state?.ended == false else { return }
        apply(snapshot)
        save()
        if state?.snapshot.completedAt != nil || expired { finishOrExpire() } else { refresh() }
    }

    func stop() {
        stopLocation()
        if #available(iOS 16.1, *) {
            for activity in walkActivities() { end(activity, after: nil) }
        }
        state = nil
        shown = nil
        UserDefaults.standard.removeObject(forKey: Self.storageKey)
        ended(dismissed: false)
    }

    private func ended(dismissed: Bool) {
        if #available(iOS 16.1, *) { (companion as? ForestWalkCompanion)?.walkEnded(dismissed: dismissed) }
    }

    // The client's picture replaces ours, keeping what was checked in here and not merged there yet.
    private func apply(_ snapshot: ForestWalkSnapshot) {
        guard var next = state else { return }
        let before = Dictionary(next.snapshot.items.map { ($0.key, $0) }, uniquingKeysWith: { first, _ in first })
        let native = Set(next.checkIns.map { "\($0.kind):\($0.index)" })
        var merged = snapshot
        for i in merged.items.indices {
            let item = merged.items[i]
            if native.contains(item.key) { merged.items[i].reached = true }
            // Reached in the app (by tap, or by its own tree tick).
            if merged.items[i].reached, before[item.key]?.reached == false {
                next.lastKey = item.key
                next.lastAt = now
                next.lastVerified = false
            }
            if item.verified == true, before[item.key]?.verified == false, next.lastKey == item.key {
                next.lastVerified = true
            }
        }
        next.snapshot = merged
        state = next
    }

    // Every card but those ForestNearbyController looks after: the nearby-trees one and any it has taken over.
    @available(iOS 16.1, *)
    private func walkActivities() -> [Activity<ForestWalkActivityAttributes>] {
        let companion = self.companion as? ForestWalkCompanion
        return Activity<ForestWalkActivityAttributes>.activities.filter {
            $0.attributes.walkId != ForestWalkActivityAttributes.nearbyId && !(companion?.holds($0) ?? false)
        }
    }

    // MARK: Location

    func walkLocation(didUpdate locations: [CLLocation]) {
        guard var next = state, !next.ended else { return }
        if expired { finishOrExpire(); return }
        guard let location = locations.last,
              location.horizontalAccuracy >= 0, location.horizontalAccuracy <= Self.worstAccuracy,
              abs(location.timestamp.timeIntervalSinceNow) <= Self.fixLifetime else { return }
        fix = location
        var checkedIn = false
        for i in next.snapshot.items.indices where !next.snapshot.items[i].reached {
            let item = next.snapshot.items[i]
            guard location.distance(from: CLLocation(latitude: item.lat, longitude: item.lon)) <= Self.checkInMetres else { continue }
            next.snapshot.items[i].reached = true
            next.checkIns.append(ForestWalkCheckIn(kind: item.kind, index: item.index, at: now))
            next.lastKey = item.key
            next.lastAt = now
            next.lastVerified = false
            checkedIn = true
        }
        if checkedIn {
            let stops = next.snapshot.items.filter { $0.kind == "stop" }
            if !stops.isEmpty, stops.allSatisfy({ $0.reached }) { next.snapshot.completedAt = now }
        }
        state = next
        var alerting = false
        if checkedIn {
            save()
            onCheckIn?()
            // Only this moment lights the screen, and not while the app is already on it.
            alerting = UIApplication.shared.applicationState != .active
            if next.snapshot.completedAt != nil { finishOrExpire(alerting: alerting); return }
        }
        refresh(alerting: alerting)
    }

    func walkLocationAccessChanged() {
        if ForestWalkLocation.shared.trouble != nil { fix = nil }
        refresh()
    }

    // MARK: The card

    static func distanceText(_ metres: Double) -> String {
        if metres.rounded() < 1000 { return "\(Int(metres.rounded()))m" }
        let km = metres / 1000
        var text = String(format: km < 10 ? "%.1f" : "%.0f", km)
        if text.hasSuffix(".0") { text.removeLast(2) }
        return "\(text)km"
    }

    private func timeText(_ metres: Double, pace: Double) -> String {
        let minutes = metres / max(pace, 1)
        return minutes < 1 ? "Under 1 min" : "\(Int(minutes.rounded())) min"
    }

    /// The Watch card's face towards a place: its distance, name and whether it is getting closer. `here` is a fix good
    /// enough to use; `key` tells one place from another.
    static func wayGlance(from here: CLLocation, lat: Double, lon: Double, name: String, key: String, trend: inout ForestTrend) -> ForestGlance {
        let metres = here.distance(from: CLLocation(latitude: lat, longitude: lon))
        let word = trend.feed(target: key, metres: metres, speed: here.speed)
        return ForestGlance(face: .way, distance: distanceText(metres), name: name, trend: word)
    }

    @available(iOS 16.1, *)
    private func makeContent() -> ForestWalkActivityAttributes.ContentState {
        let walk = state!.snapshot
        let items = walk.items
        let total = items.count
        let last = items.firstIndex { $0.key == state!.lastKey }
        // The next one still to reach after the last check-in, wrapping round.
        let order = (1...max(total, 1)).map { ((last ?? -1) + $0) % max(total, 1) }
        let next = total == 0 ? nil : order.first(where: { !items[$0].reached })
        func position(_ i: Int?) -> String { i.map { "Stop \($0 + 1) of \(total)" } ?? "" }
        func link(_ i: Int?) -> URL? {
            var parts = URLComponents()
            parts.scheme = "eppingforestfinds"
            parts.host = "walk"
            parts.path = "/" + walk.walkId
            if let i = i { parts.queryItems = [URLQueryItem(name: items[i].kind, value: String(items[i].index))] }
            return parts.url
        }
        // The last check-in, for a minute after it.
        var justReached: ForestWalkSnapshot.Item?
        if let i = last, let at = state!.lastAt, now - at <= Self.justCheckedIn * 1000 { justReached = items[i] }
        var content = ForestWalkActivityAttributes.ContentState(
            title: walk.title, headline: "", detail: position(next), caption: nil,
            coins: walk.coins.total > 0 ? "\(walk.coins.earned) of \(walk.coins.total)" : nil,
            distance: nil, position: position(next), bars: items.map { $0.reached }, current: next,
            linkTitle: nil, linkURL: nil, url: link(next))

        let companion = self.companion as? ForestWalkCompanion
        // A picked place takes the card over, a finished walk's too; the walk goes on checking in underneath.
        if let destination = companion?.destinationContent() { return destination }
        if walk.completedAt != nil {
            content.headline = "Walk complete"
            content.detail = "All stops reached"
            content.position = ""
            content.current = nil
            content.url = link(nil)
            // The card names the place its story is about.
            if let item = justReached, let story = item.story {
                content.caption = "Checked in at \(item.name)"
                content.story = story
            }
            content.glance = ForestGlance(face: .finished)
            return content
        }
        content.glance = ForestGlance(face: .message)
        let location = fix.flatMap { abs($0.timestamp.timeIntervalSinceNow) <= Self.fixLifetime ? $0 : nil }
        guard let here = location else {
            trend = ForestTrend()
            atTreeKey = nil
            content.headline = "Looking for your location"
            if let trouble = ForestWalkLocation.shared.trouble {
                content.headline = trouble
                content.detail = ForestGuide.locationRemedy
            }
            return content
        }
        func metres(_ i: Int) -> Double { here.distance(from: CLLocation(latitude: items[i].lat, longitude: items[i].lon)) }
        if let i = next {
            let away = metres(i)
            content.distance = Self.distanceText(away)
            content.also = companion?.alsoNear(from: here, lat: items[i].lat, lon: items[i].lon)
            content.headline = items[i].name
            content.detail = "\(ForestGuide.distance(metres: away)) · \(timeText(away, pace: state!.metresPerMinute)) · \(position(i))"
            content.glance = Self.wayGlance(from: here, lat: items[i].lat, lon: items[i].lon, name: items[i].name,
                                            key: "\(walk.walkId) \(items[i].key)", trend: &trend)
        }
        guard let reached = last else { return content }
        let item = items[reached]
        content.story = justReached?.story
        let checkedIn = ForestGlance(face: .checkedIn, distance: next.map { Self.distanceText(metres($0)) })
        // Standing at a tree that pays a coin.
        let atTree = ForestGuide.atCheckedTree(metres: metres(reached), was: atTreeKey == item.key)
        atTreeKey = atTree ? item.key : nil
        // A tree checkpoint, or a stop that is a tree (both carry `coin`).
        if item.coin == true, atTree, item.verified != true || state!.lastVerified {
            content.headline = state!.lastVerified ? "Tree verified. You earned a coin" : "You're at a veteran tree"
            content.detail = "Checked in · \(position(reached))"
            content.url = link(reached)
            if !state!.lastVerified {
                content.linkTitle = "Verify the tree to earn a coin"
                content.linkURL = link(reached)
                content.glance = ForestGlance(face: .coinTree, distance: Self.distanceText(metres(reached)), name: item.name,
                                              note: "Verify the tree to earn a coin")
            } else {
                content.glance = checkedIn
            }
            return content
        }
        if justReached != nil {
            if let i = next { content.headline = "Next: \(items[i].name)" }
            content.caption = "Checked in at \(item.name)"
            content.glance = checkedIn
        }
        return content
    }

    @available(iOS 16.1, *)
    private func remember(_ content: ForestWalkActivityAttributes.ContentState) {
        shown = content
        shownAt = Date()
    }

    /// `alerting` lights the screen for this update: a check-in just made, never a routine refresh.
    func refresh(alerting: Bool = false) {
        guard #available(iOS 16.1, *), let state = state, !state.ended else { return }
        let content = makeContent()
        // Unchanged words are only re-sent once a minute, to push back the date the system calls them stale.
        if !alerting, let previous = shown as? ForestWalkActivityAttributes.ContentState, previous == content, Date().timeIntervalSince(shownAt) < 60 { return }
        let activities = Activity<ForestWalkActivityAttributes>.activities.filter { $0.attributes.walkId == state.snapshot.walkId }
        guard !activities.isEmpty else { return }
        remember(content)
        send(content, to: activities, alerting: alerting, staleAfter: ForestGuide.staleSeconds(verified: content.verified))
    }

    @available(iOS 16.1, *)
    private func send(_ content: ForestWalkActivityAttributes.ContentState, to activities: [Activity<ForestWalkActivityAttributes>],
                      alerting: Bool, staleAfter: TimeInterval?) {
        let walk = state?.snapshot
        let last = alerting ? walk?.items.firstIndex(where: { $0.key == state?.lastKey }) : nil
        let reached = last.flatMap { walk?.items[$0] }
        // A picked place's card says nothing of the stop, so the alert takes its words from the walk.
        var words = content.story ?? (content.detail.isEmpty ? content.headline : content.detail)
        if content.pill != nil, let walk = walk, let i = last {
            words = ForestGuide.checkInWords(story: walk.items[i].story, stop: i + 1, of: walk.items.count,
                                             finished: walk.completedAt != nil)
        }
        let body = words
        enqueue {
            for activity in activities {
                if #available(iOS 16.2, *) {
                    // A Live Activity alert asks for no notification permission.
                    let alert = reached.map {
                        AlertConfiguration(title: "Checked in at \($0.name)", body: "\(body)", sound: .default)
                    }
                    let next = ActivityContent(state: content, staleDate: staleAfter.map { Date().addingTimeInterval($0) })
                    await activity.update(next, alertConfiguration: alert)
                } else {
                    await activity.update(using: content)
                }
            }
        }
    }

    /// Returns once every card change asked for so far has been made.
    func flush() async {
        await work?.value
    }

    // Activity calls are asynchronous; one after another so an older one never lands last.
    private func enqueue(_ task: @escaping () async -> Void) {
        let previous = work
        work = Task {
            await previous?.value
            await task()
        }
    }

    @available(iOS 16.1, *)
    private func request(walkId: String, content: ForestWalkActivityAttributes.ContentState) throws -> Activity<ForestWalkActivityAttributes> {
        let attributes = ForestWalkActivityAttributes(walkId: walkId)
        if #available(iOS 16.2, *) {
            return try Activity.request(attributes: attributes, content: ActivityContent(state: content, staleDate: Date().addingTimeInterval(ForestGuide.staleSeconds(verified: content.verified))), pushType: nil)
        }
        return try Activity.request(attributes: attributes, contentState: content, pushType: nil)
    }

    /// `after` keeps the last words on the lock screen that long; nil removes the card at once.
    @available(iOS 16.1, *)
    private func end(_ activity: Activity<ForestWalkActivityAttributes>, after: TimeInterval?, content: ForestWalkActivityAttributes.ContentState? = nil) {
        let policy: ActivityUIDismissalPolicy = after.map { .after(Date().addingTimeInterval($0)) } ?? .immediate
        // Ending it here must not read as the person swiping it away.
        watcher?.cancel()
        watcher = nil
        enqueue {
            if #available(iOS 16.2, *) {
                await activity.end(content.map { ActivityContent(state: $0, staleDate: nil) }, dismissalPolicy: policy)
            } else {
                await activity.end(using: content, dismissalPolicy: policy)
            }
        }
    }

    // Swiping the card away stops the walk being followed, location included.
    @available(iOS 16.1, *)
    private func watch(_ activity: Activity<ForestWalkActivityAttributes>) {
        watcher?.cancel()
        watcher = Task { [weak self] in
            for await change in activity.activityStateUpdates where change == .dismissed {
                await MainActor.run { if !Task.isCancelled { self?.dismissed() } }
                return
            }
        }
    }

    private func dismissed() {
        guard state?.ended == false else { return }
        stopLocation()
        state?.ended = true
        save()
        ended(dismissed: true)
    }

    // The walk finished (the card stays 15 minutes) or ran past four hours (it goes now). Check-ins stay for the client.
    private func finishOrExpire(alerting: Bool = false) {
        stopLocation()
        if #available(iOS 16.1, *), let walk = state?.snapshot {
            let cards = walkActivities().filter { $0.attributes.walkId == walk.walkId }
            // A picked place stays on screen: the walk's card carries it on.
            let taken = cards.first { $0.isUp }
                .map { (companion as? ForestWalkCompanion)?.takeOver($0) ?? false } ?? false
            let finished = walk.completedAt != nil
            let content = finished || taken ? makeContent() : nil
            // The last check-in alerts too, before the card is ended: ending cannot.
            if alerting, let content = content {
                send(content, to: cards, alerting: true, staleAfter: taken ? ForestGuide.staleSeconds(verified: content.verified) : nil)
            }
            for activity in walkActivities() {
                end(activity, after: finished ? Self.lingerAfterFinish : nil, content: content)
            }
        }
        state?.ended = true
        save()
        ended(dismissed: false)
    }

    private func stopLocation() {
        ForestWalkLocation.shared.remove(self)
        running = false
        atTreeKey = nil
        fix = nil
        trend = ForestTrend()
        timer?.invalidate()
        timer = nil
        watcher?.cancel()
        watcher = nil
    }

    // Fixes can stop arriving: this is what turns an old distance into "Looking for your location" and ends at four hours.
    private func scheduleTimer() {
        timer?.invalidate()
        timer = Timer.scheduledTimer(withTimeInterval: 10, repeats: true) { [weak self] _ in
            guard let self = self else { return }
            if self.expired { self.finishOrExpire() } else { self.refresh() }
        }
    }

    private func save() {
        if let state = state, let data = try? JSONEncoder().encode(state) {
            UserDefaults.standard.set(data, forKey: Self.storageKey)
        }
    }

    // The app is being closed: location goes with it, so the card must not stay.
    @objc private func willTerminate() {
        guard #available(iOS 16.1, *) else { return }
        // Kept before the cards go, so their absence on the next launch is not taken for a swipe.
        state?.closedByApp = true
        save()
        (companion as? ForestWalkCompanion)?.closingCards()
        let done = DispatchSemaphore(value: 0)
        Task.detached {
            for activity in Activity<ForestWalkActivityAttributes>.activities where activity.isUp {
                await activity.end(using: nil, dismissalPolicy: .immediate)
            }
            done.signal()
        }
        _ = done.wait(timeout: .now() + 1)
    }
}
