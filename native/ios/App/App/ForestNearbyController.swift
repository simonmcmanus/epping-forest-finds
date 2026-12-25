import ActivityKit
import CoreLocation
import UIKit

/// The trees, places and walks js/nearby-lockscreen.js hands over to choose from, never the person's position.
struct ForestNearbyList: Codable {
    struct Tree: Codable {
        var key: String
        var name: String
        var tag: String
        var lat: Double
        var lon: Double
        /// What a verify of it pays; nil for nothing.
        var coins: Int?
        /// The name its reports are filed under ("tree:<record>").
        var target: String?
        /// The tree that pays the first-adventure reward.
        var adventure: Bool?
        /// What the card says when standing at it (js/arrival-story.js).
        var story: String?
    }

    struct Place: Codable {
        /// The filter it is listed under.
        var kind: String
        var name: String
        var lat: Double
        var lon: Double
        var icon: String
        /// The website path the app opens for it.
        var path: String
        var station: Bool?
    }

    struct Walk: Codable {
        var name: String
        var lat: Double
        var lon: Double
        var path: String
    }

    var v: Int
    /// Whether this person can earn coins: without it the card says nothing about them.
    var coins: Bool
    /// How close a tree or place has to be to count as nearby: the app's walking radius. Stations and walks go further.
    var withinMetres: Double
    /// Nil while the client does not know yet; empty when there is nothing to show.
    var trees: [Tree]?
    /// Nil and empty as for `trees`.
    var places: [Place]?
    /// Empty for someone who does not see walks.
    var walks: [Walk]?
    /// The filters that are on have nothing this card can list.
    var nothing: Bool?
    /// Where the Verify button sends a check; nil for no button.
    var verify: ForestVerifyContext?
}

private struct ForestNearbyState: Codable {
    var session: Double
    var ended = false
}

/// What the card says instead of the finds for a minute around a check.
private struct ForestVerifyNotice {
    var key: String
    var headline: String
    var detail: String
    var verified: Bool
    /// Still waiting for the server.
    var pending: Bool
    var until: Date
}

/// The nearby card (spec/spec-native.md "Nearby on the lock screen"): shows the closest of the client's trees and places
/// and the closest walk, asks for a verification within 10 m and stops after three hours. The person's position is never
/// stored, and is sent only in the report when they press Verify. Use on the main thread.
final class ForestNearbyController: NSObject, ForestWalkLocationListener {
    static let shared = ForestNearbyController()

    private static let storageKey = "ffNearbyActivity"
    private static let recordsKey = "ffNearbyVerified"
    private static let noticeSeconds = 60.0
    /// Stations and walks are shown this far off, past the walking radius.
    private static let farMetres = ForestWatchNearby.farMetres
    /// How far the iPhone moves before the Watch app's share of the list is chosen again.
    private static let watchShareMetres = 100.0
    private static let maxDuration = 3.0 * 60 * 60

    private var state: ForestNearbyState?
    private var list: ForestNearbyList?
    private var fix: CLLocation?
    /// Where the iPhone was when it last chose what to send the Watch app.
    private var sharedFrom: CLLocation?
    /// Warmer or colder towards the closest find, for the Watch card.
    private var trend = ForestTrend()
    private(set) var running = false
    private var timer: Timer?
    private var shown: Any?
    private var shownAt = Date.distantPast
    private var work: Task<Void, Never>?
    /// Checks the Verify button has sent that the app has not read yet.
    private var records: [ForestVerifyRecord] = []
    private var notice: ForestVerifyNotice?
    private var sending = false
    private var watcher: Task<Void, Never>?

    private override init() {
        super.init()
        if let data = UserDefaults.standard.data(forKey: Self.storageKey) {
            state = try? JSONDecoder().decode(ForestNearbyState.self, from: data)
        }
        if let data = UserDefaults.standard.data(forKey: Self.recordsKey) {
            records = (try? JSONDecoder().decode([ForestVerifyRecord].self, from: data)) ?? []
            prune()
        }
        // A card left from before a relaunch has no location behind it.
        if state?.ended == false, expired { finish() } else { refresh() }
        // The Watch app drops a list left from a card that is no longer up.
        if state?.ended != false { ForestWatchPlugin.setNearby(nil) }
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
        if state?.session != session {
            list = nil
            notice = nil
        }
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
        notice = nil
        UserDefaults.standard.removeObject(forKey: Self.storageKey)
        ForestWatchPlugin.setNearby(nil)
    }

    private func apply(_ next: ForestNearbyList) {
        var merged = next
        if merged.trees == nil { merged.trees = list?.trees }
        if merged.places == nil { merged.places = list?.places }
        if merged.walks == nil { merged.walks = list?.walks }
        list = merged
        shareWithWatch()
    }

    // The Watch app's "Near you" screen chooses from the same trees and places. Never the person's position.
    private func shareWithWatch() {
        guard let state = state, !state.ended, let list = list else { return }
        let here = fix
        sharedFrom = here
        let done = verifiedTargets(in: list)
        let trees = list.trees?.filter { !done.contains($0.target ?? "") }.map { ForestWatchNearby.Item(name: $0.name, lat: $0.lat, lon: $0.lon, key: $0.key, tag: $0.tag, coins: $0.coins) }
        let places = list.places?.map { ForestWatchNearby.Item(name: $0.name, lat: $0.lat, lon: $0.lon, station: $0.station, icon: $0.icon) }
        // Nil while not known yet (as after a relaunch), which is not "off": the Watch keeps what it has.
        guard let shared = ForestWatchNearby(
            since: state.session, lifetimeMs: Self.maxDuration * 1000, earnsCoins: list.coins, withinMetres: list.withinMetres,
            trees: trees, places: places,
            metres: here.map { here in { lat, lon in here.distance(from: CLLocation(latitude: lat, longitude: lon)) } }) else { return }
        ForestWatchPlugin.setNearby(shared)
    }

    // MARK: Verify

    /// Trees the card's button has verified that the app's own list may still hold.
    private func verifiedTargets(in list: ForestNearbyList) -> Set<String> {
        Set(records.filter { $0.confirmed && $0.deviceId == list.verify?.deviceId }.map { $0.target })
    }

    var verifiedForClient: [[String: Any]] {
        prune()
        return records.map { record in
            var out: [String: Any] = ["id": record.id, "key": record.key, "target": record.target, "deviceId": record.deviceId,
                                      "lat": record.lat, "lon": record.lon, "adventure": record.adventure, "ts": record.ts, "confirmed": record.confirmed]
            if let serverTs = record.serverTs { out["serverTs"] = serverTs }
            if record.unlisted == true { out["unlisted"] = true }
            return out
        }
    }

    /// The app has these on record. Their trees leave the list now, before its next one arrives.
    func acknowledge(ids: [String]) {
        let done = Set(records.filter { ids.contains($0.id) && $0.confirmed }.map { $0.target })
        list?.trees?.removeAll { done.contains($0.target ?? "") }
        records.removeAll { ids.contains($0.id) }
        saveRecords()
        refresh()
    }

    /// The card's Verify button. Sends what an in-app verify of the tree would, and says it is verified only once the
    /// server has answered that it holds the report.
    @available(iOS 16.1, *)
    @MainActor
    func verify(key: String) async {
        guard !sending else { return }
        if expired { finish(); return }
        guard state?.ended == false, let list = list, list.coins, let context = list.verify,
              let url = URL(string: context.url), url.scheme == "https",
              let tree = (list.trees ?? []).first(where: { $0.key == key }), let target = tree.target,
              let coins = tree.coins, coins > 0 else {
            // The app was closed since the card was drawn, or what it knew has changed.
            show(key, "Not verified", "Open the app to verify it.")
            await work?.value
            return
        }
        prune()
        let earlier = ForestVerify.record(for: target, deviceId: context.deviceId, in: records)
        if earlier?.confirmed == true {
            show(key, "Tree verified", ForestVerify.earned(coins), verified: true)
            await work?.value
            return
        }
        let metres = fix.map { $0.distance(from: CLLocation(latitude: tree.lat, longitude: tree.lon)) }
        if let problem = ForestVerify.problem(metres: metres, accuracy: fix?.horizontalAccuracy, age: fix?.timestamp.timeIntervalSinceNow) {
            show(key, "Not verified", problem)
            await work?.value
            return
        }
        guard let here = fix?.coordinate else { return }
        let now = Date().timeIntervalSince1970 * 1000
        var record = earlier ?? ForestVerifyRecord(id: ForestVerify.newId(), key: key, target: target, deviceId: context.deviceId,
                                                   lat: tree.lat, lon: tree.lon, adventure: tree.adventure == true, ts: now,
                                                   confirmed: false, serverTs: nil)
        guard let body = try? ForestVerify.body(record, lat: here.latitude, lon: here.longitude) else { return }
        sending = true
        defer { sending = false }
        // Kept before it is sent: if the app is stopped mid-way, a later try is still the same report.
        keep(record)
        show(key, "Verifying the tree", "Sending your check…", pending: true)
        var answer = await Self.post(body, to: url)
        // Saved but not yet listed: the same report again lists it, and it is saved either way. If that does not, the app
        // sends it once more.
        if case .saved(let stamp) = answer {
            let again = await Self.post(body, to: url)
            record.unlisted = ForestVerify.unlisted(after: again) ? true : nil
            answer = .confirmed(serverTs: stamp)
        }
        switch answer {
        case .confirmed(let stamp):
            record.confirmed = true
            record.serverTs = stamp
            keep(record)
            shareWithWatch()
            show(key, "Tree verified", ForestVerify.earned(coins), verified: true)
        default:
            // Only a report that may have arrived keeps its id.
            if answer != .unknown && earlier == nil {
                records.removeAll { $0.id == record.id }
                saveRecords()
            }
            show(key, "Not verified", ForestVerify.message(answer))
        }
        await work?.value
    }

    private static func post(_ body: Data, to url: URL) async -> ForestVerifyAnswer {
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 10)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = body
        let configuration = URLSessionConfiguration.ephemeral
        // iOS gives the button's action about 30 s, and a saved report is sent twice.
        configuration.timeoutIntervalForResource = 10
        let session = URLSession(configuration: configuration)
        defer { session.finishTasksAndInvalidate() }
        do {
            let (data, response) = try await session.data(for: request)
            guard let http = response as? HTTPURLResponse else { return .unknown }
            return ForestVerify.answer(status: http.statusCode, body: data)
        } catch {
            return (error as? URLError)?.code == .notConnectedToInternet ? .offline : .unknown
        }
    }

    private func show(_ key: String, _ headline: String, _ detail: String, verified: Bool = false, pending: Bool = false) {
        notice = ForestVerifyNotice(key: key, headline: headline, detail: detail, verified: verified, pending: pending,
                                    until: Date().addingTimeInterval(Self.noticeSeconds))
        refresh()
    }

    private func keep(_ record: ForestVerifyRecord) {
        records = ForestVerify.keeping(record, in: records, now: Date().timeIntervalSince1970 * 1000)
        saveRecords()
    }

    /// Unanswered checks are kept for a day.
    private func prune() {
        let kept = ForestVerify.current(records, now: Date().timeIntervalSince1970 * 1000)
        if kept != records {
            records = kept
            saveRecords()
        }
    }

    private func saveRecords() {
        if let data = try? JSONEncoder().encode(records) {
            UserDefaults.standard.set(data, forKey: Self.recordsKey)
        }
    }

    // MARK: Location

    func walkLocation(didUpdate locations: [CLLocation]) {
        guard state?.ended == false else { return }
        if expired { finish(); return }
        guard let location = locations.last,
              location.horizontalAccuracy >= 0, location.horizontalAccuracy <= ForestVerify.worstAccuracy,
              abs(location.timestamp.timeIntervalSinceNow) <= ForestVerify.fixLifetime else { return }
        fix = location
        if sharedFrom.map({ location.distance(from: $0) >= Self.watchShareMetres }) ?? true { shareWithWatch() }
        refresh()
    }

    // MARK: The card

    /// A tree or place that could be shown.
    @available(iOS 16.1, *)
    private struct Find {
        var item: ForestWalkActivityAttributes.NearbyItem
        var kind: String
        var metres: Double
        var lat: Double
        var lon: Double
        var url: URL?
        /// A tree's `#tree=` key.
        var tree: String? = nil
        /// A tree's arrival story.
        var story: String? = nil
    }

    @available(iOS 16.1, *)
    private func finds(from here: CLLocation, in list: ForestNearbyList) -> [Find] {
        let done = verifiedTargets(in: list)
        let trees = (list.trees ?? []).filter { !done.contains($0.target ?? "") }.map { tree -> Find in
            let metres = here.distance(from: CLLocation(latitude: tree.lat, longitude: tree.lon))
            var link = URLComponents()
            link.scheme = "eppingforestfinds"
            link.host = "tree"
            link.path = "/" + tree.key
            let item = ForestWalkActivityAttributes.NearbyItem(name: tree.name, tag: tree.tag, metres: Int(metres.rounded()),
                                                               coins: list.coins ? tree.coins : nil,
                                                               here: metres <= ForestVerify.atTreeMetres)
            return Find(item: item, kind: "trees", metres: metres, lat: tree.lat, lon: tree.lon, url: link.url, tree: tree.key, story: tree.story)
        }.filter { $0.metres <= list.withinMetres }
        let places = (list.places ?? []).compactMap { place -> Find? in
            let metres = here.distance(from: CLLocation(latitude: place.lat, longitude: place.lon))
            guard metres <= ForestWatchNearby.reach(station: place.station, within: list.withinMetres) else { return nil }
            let item = ForestWalkActivityAttributes.NearbyItem(name: place.name, metres: Int(metres.rounded()), icon: place.icon)
            return Find(item: item, kind: place.kind, metres: metres, lat: place.lat, lon: place.lon,
                        url: URL(string: "eppingforestfinds://open" + place.path))
        }
        return (trees + places).sorted { $0.metres < $1.metres }
    }

    @available(iOS 16.1, *)
    private func nearestWalk(from here: CLLocation, in list: ForestNearbyList) -> ForestWalkActivityAttributes.NearbyItem? {
        (list.walks ?? [])
            .map { (walk: $0, metres: here.distance(from: CLLocation(latitude: $0.lat, longitude: $0.lon))) }
            .filter { $0.metres <= Self.farMetres }
            .min { $0.metres < $1.metres }
            .map { ForestWalkActivityAttributes.NearbyItem(name: $0.walk.name, metres: Int($0.metres.rounded()), icon: "walk-start") }
    }

    private static func symbol(for kind: String) -> String {
        switch kind {
        case "trees": return "leaf.fill"
        case "underground", "national_rail": return "tram.fill"
        default: return "mappin"
        }
    }

    @available(iOS 16.1, *)
    private func makeContent() -> ForestWalkActivityAttributes.ContentState {
        let ends = Date(timeIntervalSince1970: (state?.session ?? 0) / 1000 + Self.maxDuration)
        let clock = DateFormatter()
        clock.dateFormat = "HH:mm"
        var content = ForestWalkActivityAttributes.ContentState(
            title: "Near you", headline: "Looking for your location", detail: "", caption: nil, coins: nil,
            distance: nil, position: "", bars: [], current: nil, linkTitle: nil, linkURL: nil, url: nil)
        content.trailing = "Stops at \(clock.string(from: ends))"
        content.symbol = "leaf.fill"
        content.others = []
        content.glance = ForestGlance(face: .message)
        if let notice = notice, notice.until > Date() {
            var link = URLComponents()
            link.scheme = "eppingforestfinds"
            link.host = "tree"
            link.path = "/" + notice.key
            content.headline = notice.headline
            content.detail = notice.detail
            content.verified = notice.verified
            content.url = link.url
            // Not verified: the way in the card had before the button, the app at that tree.
            if !notice.verified && !notice.pending {
                content.linkTitle = "Open the app to verify"
                content.linkURL = link.url
            }
            return content
        }
        let location = fix.flatMap { abs($0.timestamp.timeIntervalSinceNow) <= ForestVerify.fixLifetime ? $0 : nil }
        guard let here = location, let list = list else {
            trend = ForestTrend()
            return content
        }
        // One half not loaded and nothing in the other: not known yet, rather than nothing there.
        if (list.trees == nil && (list.places ?? []).isEmpty) || (list.places == nil && (list.trees ?? []).isEmpty) {
            trend = ForestTrend()
            return content
        }

        content.walk = nearestWalk(from: here, in: list)
        let all = finds(from: here, in: list)
        // A tree to verify comes before anything that happens to be a step closer.
        guard let first = all.first(where: { $0.item.here }) ?? all.first else {
            trend = ForestTrend()
            let never = list.nothing == true
            content.headline = never ? "Nothing to show" : "Nothing close by"
            content.detail = never ? "Your filters have nothing this card can list" : "We'll show something when you get near"
            return content
        }
        content.url = first.url
        content.distance = ForestWalkController.distanceText(first.metres)
        content.symbol = Self.symbol(for: first.kind)
        let atTree = first.item.here
        // What the lock screen card draws; the strings below are the Dynamic Island's. One more find, of another kind
        // where there is one.
        let others = all.filter { $0.url != first.url }
        let second = others.first { $0.kind != first.kind } ?? others.first
        content.near = [first.item] + (atTree ? [] : second.map { [$0.item] } ?? [])
        var glance = ForestWalkController.wayGlance(from: here, lat: first.lat, lon: first.lon, name: first.item.name,
                                                    key: first.url?.absoluteString ?? first.item.name, trend: &trend)
        // A place has its own picture on the Watch card; a tree has the app's.
        glance.icon = first.item.icon
        if atTree {
            let name = first.item.name == "Veteran tree" ? "veteran tree" : first.item.name
            let article = "aeiouAEIOU".contains(name.first ?? "x") ? "an" : "a"
            content.headline = "You're at \(article) \(name)"
            content.detail = "Look for tag \(first.item.tag ?? "")"
            content.story = first.story
            if list.coins, (first.item.coins ?? 0) > 0 {
                content.linkTitle = "Verify this tree for coins"
                content.linkURL = first.url
                if list.verify != nil { content.verifyKey = first.tree }
                glance = ForestGlance(face: .coinTree, distance: content.distance, name: first.item.name,
                                      note: ForestGlance.earnNote(pays: first.item.coins, atTree: true))
            }
            content.glance = glance
            return content
        }
        if first.kind == "trees" { glance.note = ForestGlance.earnNote(pays: first.item.coins, atTree: false) }
        // On the Watch a place within reach of a hand says only that you are there.
        if first.kind != "trees", first.metres <= ForestVerify.atTreeMetres {
            glance = ForestGlance(face: .arrived, name: first.item.name, icon: first.item.icon)
        }
        content.glance = glance
        content.headline = first.item.tag.map { "\(first.item.name) · tag \($0)" } ?? first.item.name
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
        ForestWatchPlugin.setNearby(nil)
    }

    // Three hours are up.
    private func finish() {
        stopLocation()
        endCards()
        state?.ended = true
        save()
        ForestWatchPlugin.setNearby(nil)
    }

    private func stopLocation() {
        ForestWalkLocation.shared.remove(self)
        running = false
        fix = nil
        sharedFrom = nil
        trend = ForestTrend()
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
