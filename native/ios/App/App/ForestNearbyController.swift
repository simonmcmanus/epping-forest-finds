import ActivityKit
import CoreLocation
import UIKit

/// The trees js/nearby-lockscreen.js hands over to choose from: tree data only, never the person's position.
struct ForestNearbyList: Codable {
    struct Tree: Codable {
        var key: String
        var name: String
        var tag: String
        var lat: Double
        var lon: Double
        /// What a verify of it pays; nil for nothing.
        var coins: Int?
    }

    var v: Int
    /// Whether this person can earn coins: without it the card says nothing about them.
    var coins: Bool
    /// How close a tree has to be to count as nearby: the app's walking radius.
    var withinMetres: Double
    /// Nil while the client does not know yet; empty when there is nothing to show.
    var trees: [Tree]?
}

private struct ForestNearbyState: Codable {
    var session: Double
    var ended = false
}

/// The nearby-trees card (spec/spec-native.md "Nearby trees on the lock screen"): shows the closest trees from the client's
/// list, asks for a verification within 10 m and stops after three hours. Nothing about the person's position is stored or
/// sent. Use on the main thread.
final class ForestNearbyController: NSObject, ForestWalkLocationListener {
    static let shared = ForestNearbyController()

    private static let storageKey = "ffNearbyActivity"
    private static let atTreeMetres = 10.0
    private static let worstAccuracy = 20.0
    private static let fixLifetime = 20.0
    private static let maxDuration = 3.0 * 60 * 60

    private var state: ForestNearbyState?
    private var list: ForestNearbyList?
    private var fix: CLLocation?
    private(set) var running = false
    private var timer: Timer?
    private var shown: Any?
    private var shownAt = Date.distantPast
    private var work: Task<Void, Never>?
    private var watcher: Task<Void, Never>?

    private override init() {
        super.init()
        if let data = UserDefaults.standard.data(forKey: Self.storageKey) {
            state = try? JSONDecoder().decode(ForestNearbyState.self, from: data)
        }
        // A card left from before a relaunch has no location behind it.
        if state?.ended == false, expired { finish() } else { refresh() }
    }

    private var expired: Bool {
        guard let state = state else { return true }
        return Date().timeIntervalSince1970 * 1000 - state.session >= Self.maxDuration * 1000
    }

    var stateForClient: [String: Any] {
        guard let state = state else { return ["active": false, "running": false] }
        return ["active": !state.ended && !expired, "running": running, "session": state.session]
    }

    // MARK: From the client

    @available(iOS 16.1, *)
    func start(list next: ForestNearbyList, session: Double) throws {
        if state?.session != session { list = nil }
        state = ForestNearbyState(session: session)
        apply(next)
        if expired { finish(); return }

        let content = makeContent()
        var current: Activity<ForestWalkActivityAttributes>?
        // One card at a time: a walk's finished card goes too.
        for activity in Activity<ForestWalkActivityAttributes>.activities {
            if current == nil, activity.attributes.walkId == ForestWalkActivityAttributes.nearbyId, activity.activityState == .active {
                current = activity
            } else {
                end(activity)
            }
        }
        if current == nil {
            do {
                current = try request(content)
            } catch {
                stop()
                throw error
            }
            remember(content)
        }
        if let current = current { watch(current) }
        running = true
        ForestWalkLocation.shared.add(self)
        scheduleTimer()
        save()
        refresh()
    }

    func update(list next: ForestNearbyList, session: Double) {
        guard state?.session == session, state?.ended == false else { return }
        apply(next)
        if expired { finish() } else { refresh() }
    }

    func stop() {
        stopLocation()
        endCards()
        state = nil
        list = nil
        shown = nil
        UserDefaults.standard.removeObject(forKey: Self.storageKey)
    }

    private func apply(_ next: ForestNearbyList) {
        var merged = next
        if merged.trees == nil { merged.trees = list?.trees }
        list = merged
    }

    // MARK: Location

    func walkLocation(didUpdate locations: [CLLocation]) {
        guard state?.ended == false else { return }
        if expired { finish(); return }
        guard let location = locations.last,
              location.horizontalAccuracy >= 0, location.horizontalAccuracy <= Self.worstAccuracy,
              abs(location.timestamp.timeIntervalSinceNow) <= Self.fixLifetime else { return }
        fix = location
        refresh()
    }

    // MARK: The card

    @available(iOS 16.1, *)
    private func makeContent() -> ForestWalkActivityAttributes.ContentState {
        let ends = Date(timeIntervalSince1970: (state?.session ?? 0) / 1000 + Self.maxDuration)
        let clock = DateFormatter()
        clock.dateFormat = "HH:mm"
        var content = ForestWalkActivityAttributes.ContentState(
            title: "Trees near you", headline: "Looking for your location", detail: "", caption: nil, coins: nil,
            distance: nil, position: "", bars: [], current: nil, linkTitle: nil, linkURL: nil, url: nil)
        content.trailing = "Stops at \(clock.string(from: ends))"
        content.symbol = "leaf.fill"
        content.others = []
        content.glance = ForestGlance(face: .message)
        let location = fix.flatMap { abs($0.timestamp.timeIntervalSinceNow) <= Self.fixLifetime ? $0 : nil }
        guard let here = location, let list = list, let trees = list.trees else { return content }

        let closest = trees
            .map { (tree: $0, metres: here.distance(from: CLLocation(latitude: $0.lat, longitude: $0.lon))) }
            .filter { $0.metres <= list.withinMetres }
            .sorted { $0.metres < $1.metres }
            .prefix(3)
        guard let first = closest.first else {
            content.headline = "No trees close by"
            content.detail = "We'll show one when you get near"
            return content
        }
        var link = URLComponents()
        link.scheme = "eppingforestfinds"
        link.host = "tree"
        link.path = "/" + first.tree.key
        content.url = link.url
        content.distance = ForestWalkController.distanceText(first.metres)
        let atTree = first.metres <= Self.atTreeMetres
        // What the lock screen card draws; the strings below are the Dynamic Island's.
        content.near = closest.prefix(atTree ? 1 : 3).map {
            ForestWalkActivityAttributes.NearbyTree(name: $0.tree.name, tag: $0.tree.tag, metres: Int($0.metres.rounded()),
                                                   coins: list.coins ? $0.tree.coins : nil, here: atTree)
        }
        var glance = ForestWalkController.wayGlance(from: here, lat: first.tree.lat, lon: first.tree.lon, name: first.tree.name)
        if atTree {
            let name = first.tree.name == "Veteran tree" ? "veteran tree" : first.tree.name
            let article = "aeiouAEIOU".contains(name.first ?? "x") ? "an" : "a"
            content.headline = "You're at \(article) \(name)"
            content.detail = "Look for tag \(first.tree.tag)"
            if list.coins, (first.tree.coins ?? 0) > 0 {
                content.linkTitle = "Verify this tree for coins"
                content.linkURL = link.url
                glance = ForestGlance(face: .coinTree, distance: content.distance, name: first.tree.name,
                                      note: ForestGlance.earnNote(pays: first.tree.coins, atTree: true))
            }
            content.glance = glance
            return content
        }
        glance.note = ForestGlance.earnNote(pays: list.coins ? first.tree.coins : nil, atTree: false)
        content.glance = glance
        content.headline = "\(first.tree.name) · tag \(first.tree.tag)"
        content.detail = ForestWalkController.distanceText(first.metres)
        return content
    }

    @available(iOS 16.1, *)
    private func remember(_ content: ForestWalkActivityAttributes.ContentState) {
        shown = content
        shownAt = Date()
    }

    @available(iOS 16.1, *)
    private func cards() -> [Activity<ForestWalkActivityAttributes>] {
        Activity<ForestWalkActivityAttributes>.activities.filter { $0.attributes.walkId == ForestWalkActivityAttributes.nearbyId }
    }

    private func refresh() {
        guard #available(iOS 16.1, *), state?.ended == false else { return }
        let content = makeContent()
        // Unchanged words are only re-sent once a minute, to push back the date the system calls them stale.
        if let previous = shown as? ForestWalkActivityAttributes.ContentState, previous == content, Date().timeIntervalSince(shownAt) < 60 { return }
        let activities = cards()
        guard !activities.isEmpty else { return }
        remember(content)
        enqueue {
            for activity in activities {
                if #available(iOS 16.2, *) {
                    await activity.update(ActivityContent(state: content, staleDate: Date().addingTimeInterval(120)))
                } else {
                    await activity.update(using: content)
                }
            }
        }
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
    private func request(_ content: ForestWalkActivityAttributes.ContentState) throws -> Activity<ForestWalkActivityAttributes> {
        let attributes = ForestWalkActivityAttributes(walkId: ForestWalkActivityAttributes.nearbyId)
        if #available(iOS 16.2, *) {
            return try Activity.request(attributes: attributes, content: ActivityContent(state: content, staleDate: Date().addingTimeInterval(120)), pushType: nil)
        }
        return try Activity.request(attributes: attributes, contentState: content, pushType: nil)
    }

    @available(iOS 16.1, *)
    private func end(_ activity: Activity<ForestWalkActivityAttributes>) {
        enqueue {
            if #available(iOS 16.2, *) {
                await activity.end(nil, dismissalPolicy: .immediate)
            } else {
                await activity.end(using: nil, dismissalPolicy: .immediate)
            }
        }
    }

    private func endCards() {
        guard #available(iOS 16.1, *) else { return }
        cards().forEach { end($0) }
    }

    // Swiping the card away stops it, location included.
    @available(iOS 16.1, *)
    private func watch(_ activity: Activity<ForestWalkActivityAttributes>) {
        watcher?.cancel()
        watcher = Task { [weak self] in
            for await change in activity.activityStateUpdates where change == .dismissed {
                await MainActor.run { self?.dismissed() }
                return
            }
        }
    }

    private func dismissed() {
        guard state?.ended == false else { return }
        stopLocation()
        state?.ended = true
        save()
    }

    // Three hours are up.
    private func finish() {
        stopLocation()
        endCards()
        state?.ended = true
        save()
    }

    private func stopLocation() {
        ForestWalkLocation.shared.remove(self)
        running = false
        fix = nil
        timer?.invalidate()
        timer = nil
        watcher?.cancel()
        watcher = nil
    }

    // Fixes can stop arriving: this is what turns an old distance into "Looking for your location" and ends at three hours.
    private func scheduleTimer() {
        timer?.invalidate()
        timer = Timer.scheduledTimer(withTimeInterval: 10, repeats: true) { [weak self] _ in
            guard let self = self else { return }
            if self.expired { self.finish() } else { self.refresh() }
        }
    }

    private func save() {
        if let state = state, let data = try? JSONEncoder().encode(state) {
            UserDefaults.standard.set(data, forKey: Self.storageKey)
        }
    }
}
