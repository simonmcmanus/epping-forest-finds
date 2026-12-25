import ActivityKit
import CoreLocation
import UIKit

private struct ForestNearbyState: Codable {
    var session: Double
    var ended = false
    /// The app took the card away as it quit, so its absence is not a swipe.
    var closedByApp: Bool?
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
///
/// It also shows a place picked in the app (spec "A picked place on the lock screen"), which takes over its card or, while
/// a walk is followed, the walk's; and holds the list without a card for a followed walk's "Also near" row and the Watch.
final class ForestNearbyController: NSObject, ForestWalkLocationListener {
    static let shared = ForestNearbyController()

    private static let storageKey = "ffNearbyActivity"
    private static let recordsKey = "ffNearbyVerified"
    private static let takenKey = "ffNearbyTakenCard"
    private static let noticeSeconds = 60.0
    /// Stations and walks are shown this far off, past the walking radius.
    private static let farMetres = ForestWatchNearby.farMetres
    /// How far the iPhone moves before the Watch app's share of the list is chosen again.
    private static let watchShareMetres = 100.0
    private static let maxDuration = 3.0 * 60 * 60

    private var state: ForestNearbyState?
    private var list: ForestNearbyList?
    private lazy var towns = ForestNearbyCard.bundledTowns(in: Bundle.main.bundleURL)
    private var fix: CLLocation?
    /// Where the iPhone was when it last chose what to send the Watch app.
    private var sharedFrom: CLLocation?
    /// Warmer or colder towards the closest find, for the Watch card.
    private var trend = ForestTrend()
    /// The nearby card itself has location behind it (as opposed to only a picked place or a walk's list).
    private var cardRunning = false
    private var listening = false
    private var destination: ForestDestination?
    private var destinationArrived = false
    /// When a picked place whose card was swiped away was picked: it stays gone.
    private var dismissedSince: Double?
    /// The followed walk the list is held for.
    private var shareSince: Double?
    private var timer: Timer?
    private var shown: Any?
    private var shownAt = Date.distantPast
    private var work: Task<Void, Never>?
    /// Checks the Verify button has sent that the app has not read yet.
    private var records: [ForestVerifyRecord] = []
    private var notice: ForestVerifyNotice?
    private var sending = false
    private var watcher: Task<Void, Never>?
    /// A finished walk's card that a picked place took over. It keeps the walk's id, so it is known by its own.
    private var takenId: String?

    private override init() {
        super.init()
        takenId = UserDefaults.standard.string(forKey: Self.takenKey)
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
        if state?.ended != false {
            ForestWatchPlugin.setNearby(nil)
            // A picked place's card left from before a relaunch.
            if #available(iOS 16.1, *) { endCards() }
        }
        ForestWalkController.shared.companion = self
    }

    private var cardOn: Bool { state?.ended == false }
    private var walkHasCard: Bool { ForestWalkController.shared.following }
    private var needed: Bool { cardOn || destination != nil || (shareSince != nil && walkHasCard) }

    private var expired: Bool {
        guard let state = state else { return true }
        return Date().timeIntervalSince1970 * 1000 - state.session >= Self.maxDuration * 1000
    }

    var stateForClient: [String: Any] {
        guard let state = state else { return ["active": false, "running": false] }
        return ["active": !state.ended && !expired, "running": cardRunning, "session": state.session]
    }

    // MARK: From the client

    /// A card swiped away while the app was not running: nothing saw it go, and it is not to come back by itself.
    @available(iOS 16.1, *)
    func noteSwipedAway() {
        guard cardOn, !walkHasCard else { return }
        guard ForestGuide.swipedWhileAway(running: cardRunning, closedByApp: state?.closedByApp == true,
                                          hasCard: cards().contains { $0.isUp }) else { return }
        dismissed()
    }

    func closingCards() {
        state?.closedByApp = true
        save()
    }

    @available(iOS 16.1, *)
    func start(list next: ForestNearbyList, session: Double) throws {
        if state?.session != session {
            list = nil
            notice = nil
        }
        state = ForestNearbyState(session: session)
        apply(next)
        if expired { finish(); return }
        if !walkHasCard {
            do {
                try ensureCard()
            } catch {
                stop()
                throw error
            }
        }
        cardRunning = true
        state?.closedByApp = nil
        save()
        reconcile()
    }

    func update(list next: ForestNearbyList, session: Double) {
        guard state?.session == session, state?.ended == false else { return }
        apply(next)
        if expired { finish() } else { refresh() }
    }

    /// The nearby card is turned off. A picked place or a followed walk keeps the list.
    func stop() {
        endSession()
        reconcile()
    }

    private func endSession() {
        state = nil
        cardRunning = false
        shown = nil
        notice = nil
        UserDefaults.standard.removeObject(forKey: Self.storageKey)
    }

    /// A walk is about to take the lock screen: the nearby card's session ends, and the walk's start ends its card.
    func walkStarting() {
        endSession()
        // The walk's start ends these cards: that is not a swipe.
        watcher?.cancel()
        watcher = nil
        keepTaken(nil)
    }

    func walkStarted(session: Double) {
        shareSince = session
        reconcile()
    }

    /// The list for a followed walk, which has no nearby card.
    func share(list next: ForestNearbyList, session: Double) {
        shareSince = session
        apply(next)
        if needed { reconcile() }
    }

    @available(iOS 16.1, *)
    func setDestination(_ next: ForestDestination, list nextList: ForestNearbyList) throws {
        guard next.since != dismissedSince else { return }
        if next.since != destination?.since || next.path != destination?.path {
            destinationArrived = false
            notice = nil
        }
        destination = next
        apply(nextList)
        if !walkHasCard {
            do {
                try ensureCard()
            } catch {
                clearDestination()
                throw error
            }
        }
        reconcile()
    }

    func clearDestination() {
        guard destination != nil else { return }
        destination = nil
        destinationArrived = false
        notice = nil
        shown = nil
        reconcile()
    }

    /// One card: a followed walk's if there is one, else this one's for a picked place or the nearby list, else none. And
    /// location only while something uses it.
    private func reconcile() {
        if let picked = destination, Date().timeIntervalSince1970 * 1000 - picked.since >= ForestGuide.lifetimeMs {
            destination = nil
        }
        if needed {
            listen()
        } else {
            stopLocation()
            list = nil
        }
        if walkHasCard || !(cardOn || destination != nil) {
            if #available(iOS 16.1, *) { endCards() }
        }
        refresh()
        shareWithWatch()
    }

    private func listen() {
        guard !listening else { return }
        listening = true
        ForestWalkLocation.shared.add(self)
        scheduleTimer()
    }

    /// The one activity of this card, made if there is none. Only the app in the foreground can make one.
    @available(iOS 16.1, *)
    private func ensureCard() throws {
        let content = makeContent()
        var current: Activity<ForestWalkActivityAttributes>?
        // One card at a time: a walk's finished card goes too.
        for activity in Activity<ForestWalkActivityAttributes>.activities {
            if current == nil, isCard(activity), activity.isUp {
                current = activity
            } else {
                end(activity)
            }
        }
        if current == nil {
            current = try request(content)
            remember(content)
        }
        if let current = current { watch(current) }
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
        guard needed else {
            ForestWatchPlugin.setNearby(nil)
            return
        }
        guard let list = list, let since = cardOn ? state?.session : shareSince ?? destination?.since else { return }
        let here = fix
        sharedFrom = here
        let done = verifiedTargets(in: list)
        // A guess reaches the Watch as one coin, which it words "a coin".
        let trees = list.trees?.filter { !done.contains($0.target ?? "") }.map { ForestWatchNearby.Item(name: $0.name, lat: $0.lat, lon: $0.lon, key: $0.key, tag: $0.tag, coins: $0.unsure == true ? $0.coins.map { _ in 1 } : $0.coins) }
        let places = list.places.map(Self.current)?.map { ForestWatchNearby.Item(name: $0.name, lat: $0.lat, lon: $0.lon, station: $0.station, icon: $0.icon, ends: $0.ends) }
        // Nil while not known yet (as after a relaunch), which is not "off": the Watch keeps what it has.
        guard let shared = ForestWatchNearby(
            since: since, lifetimeMs: (walkHasCard ? ForestWalkController.maxDuration : Self.maxDuration) * 1000, earnsCoins: list.coins, withinMetres: list.withinMetres,
            trees: trees, places: places,
            metres: here.map { here in { lat, lon in here.distance(from: CLLocation(latitude: lat, longitude: lon)) } }) else { return }
        ForestWatchPlugin.setNearby(shared)
    }

    private static func current(_ places: [ForestNearbyList.Place]) -> [ForestNearbyList.Place] {
        ForestNearbyCard.current(places, nowMs: Date().timeIntervalSince1970 * 1000)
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
        if cardOn && expired { finish() }
        // A picked tree need not be in the list (filtered off, or past its nearest).
        let picked = destination?.tree.flatMap { $0.key == key ? $0 : nil }
        guard cardOn || destination != nil, let list = list, list.coins, let context = list.verify,
              let url = URL(string: context.url), url.scheme == "https",
              let tree = picked ?? (list.trees ?? []).first(where: { $0.key == key }), let target = tree.target,
              let coins = tree.coins, coins > 0 else {
            // The app was closed since the card was drawn, or what it knew has changed.
            show(key, "Not verified", "Open the app to verify it.")
            await settle()
            return
        }
        prune()
        let earlier = ForestVerify.record(for: target, deviceId: context.deviceId, in: records)
        if earlier?.confirmed == true {
            show(key, "Tree verified", ForestVerify.earned(tree.unsure == true ? nil : coins), verified: true)
            await settle()
            return
        }
        let metres = fix.map { $0.distance(from: CLLocation(latitude: tree.lat, longitude: tree.lon)) }
        if let problem = ForestVerify.problem(metres: metres, accuracy: fix?.horizontalAccuracy, age: fix?.timestamp.timeIntervalSinceNow) {
            show(key, "Not verified", problem)
            await settle()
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
            show(key, "Tree verified", ForestVerify.earned(tree.unsure == true ? nil : coins), verified: true)
        default:
            // Only a report that may have arrived keeps its id.
            if answer != .unknown && earlier == nil {
                records.removeAll { $0.id == record.id }
                saveRecords()
            }
            show(key, "Not verified", ForestVerify.message(answer))
        }
        await settle()
    }

    private func settle() async {
        await work?.value
        await ForestWalkController.shared.flush()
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
        guard needed else { return }
        if cardOn && expired { finish(); return }
        guard let location = locations.last,
              location.horizontalAccuracy >= 0, location.horizontalAccuracy <= ForestVerify.worstAccuracy,
              abs(location.timestamp.timeIntervalSinceNow) <= ForestVerify.fixLifetime else { return }
        fix = location
        if sharedFrom.map({ location.distance(from: $0) >= Self.watchShareMetres }) ?? true { shareWithWatch() }
        refresh()
    }

    func walkLocationAccessChanged() {
        if ForestWalkLocation.shared.trouble != nil { fix = nil }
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
            let item = ForestWalkActivityAttributes.NearbyItem(name: tree.name, tag: tree.tag, metres: Int(metres.rounded()),
                                                               coins: list.coins ? tree.coins : nil,
                                                               here: metres <= ForestVerify.atTreeMetres, unsure: tree.unsure)
            return Find(item: item, kind: "trees", metres: metres, lat: tree.lat, lon: tree.lon, url: Self.treeURL(tree.key), tree: tree.key, story: tree.story)
        }.filter { $0.metres <= list.withinMetres }
        let places = Self.current(list.places ?? []).compactMap { place -> Find? in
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

    /// The picked place's card, or nil with none picked.
    @available(iOS 16.1, *)
    func destinationContent() -> ForestWalkActivityAttributes.ContentState? {
        guard let picked = destination else { return nil }
        let tree = picked.tree
        let done = list.map { verifiedTargets(in: $0).contains(tree?.target ?? "") } ?? false
        let pays = list?.coins == true && !done ? tree?.coins : nil
        var content = ForestWalkActivityAttributes.ContentState(
            title: "Heading to", headline: ForestGuide.words(name: picked.name, tag: tree?.tag, pays: pays, arrived: false).headline,
            detail: "Looking for your location", caption: nil, coins: nil, distance: nil, position: "", bars: [], current: nil,
            linkTitle: nil, linkURL: nil, url: URL(string: "eppingforestfinds://open" + picked.path))
        content.others = []
        content.symbol = "figure.walk"
        content.pill = "Stop"
        var item = ForestWalkActivityAttributes.NearbyItem(name: picked.name, tag: tree?.tag, metres: 0, coins: pays, icon: picked.icon, unsure: tree?.unsure)
        content.near = [item]
        content.glance = ForestGlance(face: .message, heading: "Heading to")
        let location = fix.flatMap { abs($0.timestamp.timeIntervalSinceNow) <= ForestVerify.fixLifetime ? $0 : nil }
        if let here = location {
            let metres = here.distance(from: CLLocation(latitude: picked.lat, longitude: picked.lon))
            destinationArrived = ForestGuide.arrived(metres: metres, was: destinationArrived)
            let words = ForestGuide.words(name: picked.name, tag: tree?.tag, pays: pays, arrived: destinationArrived)
            item.metres = Int(metres.rounded())
            item.here = destinationArrived
            content.near = [item]
            content.headline = words.headline
            content.detail = words.detail
            content.pill = words.pill
            content.distance = ForestWalkController.distanceText(metres)
            var glance = ForestWalkController.wayGlance(from: here, lat: picked.lat, lon: picked.lon, name: picked.name,
                                                        key: picked.path, trend: &trend)
            if !destinationArrived {
                content.detail = "\(content.distance ?? "") · \(ForestGuide.walkingTime(metres: metres))"
            } else if words.verify {
                content.linkTitle = "Verify the tree to earn a coin"
                content.linkURL = tree.flatMap { Self.treeURL($0.key) }
                if list?.verify != nil { content.verifyKey = tree?.key }
                glance = ForestGlance(face: .coinTree, distance: content.distance, name: picked.name,
                                      note: ForestGlance.earnNote(pays: item.wordedCoins, atTree: true))
            } else {
                glance = ForestGlance(face: .arrived, name: picked.name)
            }
            glance.heading = "Heading to"
            glance.icon = picked.icon
            content.glance = glance
            content.also = closest(from: here, lat: picked.lat, lon: picked.lon, reach: 3, tree: tree?.key, url: content.url)
        } else {
            trend = ForestTrend()
            if let trouble = ForestWalkLocation.shared.trouble { content.detail = trouble }
        }
        if let notice = notice, notice.until > Date(), notice.key == tree?.key {
            content.headline = notice.headline
            content.detail = notice.detail
            content.verified = notice.verified
            content.pill = "Done"
            content.linkTitle = nil
            content.verifyKey = nil
            if !notice.verified && !notice.pending {
                content.linkTitle = "Open the app to verify"
                content.linkURL = Self.treeURL(notice.key)
            }
            // No walk line under what the check said.
            content.distance = nil
        }
        return content
    }

    /// The walk card's "Also near": the stop itself, within a few steps of it, is not news.
    @available(iOS 16.1, *)
    func alsoNear(from here: CLLocation, lat: Double, lon: Double) -> ForestWalkActivityAttributes.NearbyItem? {
        closest(from: here, lat: lat, lon: lon, reach: 15, tree: nil, url: nil)
    }

    @available(iOS 16.1, *)
    private func closest(from here: CLLocation, lat: Double, lon: Double, reach: Double, tree: String?,
                         url: URL?) -> ForestWalkActivityAttributes.NearbyItem? {
        guard let list = list else { return nil }
        return ForestGuide.alsoNear(finds(from: here, in: list), lat: lat, lon: lon, reach: reach,
                                    skip: { (tree != nil && $0.tree == tree) || (url != nil && $0.url == url) },
                                    position: { (lat: $0.lat, lon: $0.lon) })?.item
    }

    func walkEnded(dismissed: Bool) {
        shareSince = nil
        if dismissed, let picked = destination {
            dismissedSince = picked.since
            destination = nil
        } else if destination != nil, !walkHasCard, #available(iOS 16.1, *),
                  !cards().contains(where: { $0.isUp }) {
            // The walk's card went with the picked place on it. Another can be made only while the app is open; else the
            // place is dropped, so location never runs without a card. The app hands it over again when next opened.
            do {
                try ensureCard()
            } catch {
                destination = nil
                destinationArrived = false
                notice = nil
            }
        }
        reconcile()
    }

    @available(iOS 16.1, *)
    func takeOver(_ card: Activity<ForestWalkActivityAttributes>) -> Bool {
        guard let picked = destination, Date().timeIntervalSince1970 * 1000 - picked.since < ForestGuide.lifetimeMs else { return false }
        keepTaken(card.id)
        shown = nil
        watch(card)
        return true
    }

    @available(iOS 16.1, *)
    func holds(_ card: Activity<ForestWalkActivityAttributes>) -> Bool { card.id == takenId }

    private func keepTaken(_ id: String?) {
        takenId = id
        UserDefaults.standard.set(id, forKey: Self.takenKey)
    }

    @available(iOS 16.1, *)
    private func isCard(_ activity: Activity<ForestWalkActivityAttributes>) -> Bool {
        activity.attributes.walkId == ForestWalkActivityAttributes.nearbyId || holds(activity)
    }

    private static func treeURL(_ key: String) -> URL? {
        var link = URLComponents()
        link.scheme = "eppingforestfinds"
        link.host = "tree"
        link.path = "/" + key
        return link.url
    }

    @available(iOS 16.1, *)
    private func makeContent() -> ForestWalkActivityAttributes.ContentState {
        if let picked = destinationContent() { return picked }
        let ends = Date(timeIntervalSince1970: (state?.session ?? 0) / 1000 + Self.maxDuration)
        let clock = DateFormatter()
        clock.dateFormat = "HH:mm"
        var content = ForestWalkActivityAttributes.ContentState(
            title: "Nearby", headline: "Looking for your location", detail: "", caption: nil, coins: nil,
            distance: nil, position: "", bars: [], current: nil, linkTitle: nil, linkURL: nil, url: nil)
        content.trailing = "Stops at \(clock.string(from: ends))"
        content.symbol = "leaf.fill"
        content.others = []
        content.glance = ForestGlance(face: .message)
        let location = fix.flatMap { abs($0.timestamp.timeIntervalSinceNow) <= ForestVerify.fixLifetime ? $0 : nil }
        if let here = location {
            let heading = ForestNearbyCard.heading(lat: here.coordinate.latitude, lon: here.coordinate.longitude, towns: towns)
            content.title = heading.title
            content.townIcon = heading.icon
        }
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
        guard let here = location, let list = list else {
            trend = ForestTrend()
            if let trouble = ForestWalkLocation.shared.trouble {
                content.headline = trouble
                content.detail = ForestGuide.locationRemedy
            }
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
            if let empty = list.empty {
                content.headline = empty.text
                content.empty = empty.icons
            } else {
                content.headline = "Nothing close by"
                content.detail = "We'll show something when you get near"
            }
            return content
        }
        content.url = first.url
        content.distance = ForestWalkController.distanceText(first.metres)
        content.symbol = Self.symbol(for: first.kind)
        let atTree = first.item.here
        // What the lock screen card draws; the strings below are the Dynamic Island's.
        content.near = ForestNearbyCard.finds([first] + all.filter { $0.url != first.url }, atTree: atTree,
                                              walk: content.walk != nil) { $0.kind }.map { $0.item }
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
                content.linkTitle = "Verify the tree to earn a coin"
                content.linkURL = first.url
                if list.verify != nil { content.verifyKey = first.tree }
                glance = ForestGlance(face: .coinTree, distance: content.distance, name: first.item.name,
                                      note: ForestGlance.earnNote(pays: first.item.wordedCoins, atTree: true))
            }
            content.glance = glance
            return content
        }
        if first.kind == "trees" { glance.note = ForestGlance.earnNote(pays: first.item.wordedCoins, atTree: false) }
        // On the Watch a place within reach of a hand says only that you are there.
        if first.kind != "trees", first.metres <= ForestVerify.atTreeMetres {
            glance = ForestGlance(face: .arrived, name: first.item.name, icon: first.item.icon)
        }
        content.glance = glance
        content.headline = first.item.tag.map { "\(first.item.name) · tag \($0)" } ?? first.item.name
        content.detail = ForestGuide.distance(metres: first.metres)
        return content
    }

    @available(iOS 16.1, *)
    private func remember(_ content: ForestWalkActivityAttributes.ContentState) {
        shown = content
        shownAt = Date()
    }

    @available(iOS 16.1, *)
    private func cards() -> [Activity<ForestWalkActivityAttributes>] {
        Activity<ForestWalkActivityAttributes>.activities.filter { isCard($0) }
    }

    private func refresh() {
        guard #available(iOS 16.1, *) else { return }
        if walkHasCard {
            // Its card may be showing a picked place or "Also near".
            ForestWalkController.shared.refresh()
            return
        }
        guard cardOn || destination != nil else { return }
        let content = makeContent()
        // Unchanged words are only re-sent once a minute, to push back the date the system calls them stale.
        if let previous = shown as? ForestWalkActivityAttributes.ContentState, previous == content, Date().timeIntervalSince(shownAt) < 60 { return }
        let activities = cards()
        guard !activities.isEmpty else { return }
        remember(content)
        enqueue {
            for activity in activities {
                if #available(iOS 16.2, *) {
                    await activity.update(ActivityContent(state: content, staleDate: Date().addingTimeInterval(ForestGuide.staleSeconds(verified: content.verified))))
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
            return try Activity.request(attributes: attributes, content: ActivityContent(state: content, staleDate: Date().addingTimeInterval(ForestGuide.staleSeconds(verified: content.verified))), pushType: nil)
        }
        return try Activity.request(attributes: attributes, contentState: content, pushType: nil)
    }

    @available(iOS 16.1, *)
    private func end(_ activity: Activity<ForestWalkActivityAttributes>) {
        // Ending it here must not read as the person swiping it away.
        watcher?.cancel()
        watcher = nil
        if activity.id == takenId { keepTaken(nil) }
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
                await MainActor.run { if !Task.isCancelled { self?.dismissed() } }
                return
            }
        }
    }

    private func dismissed() {
        guard cardOn || destination != nil else { return }
        if let picked = destination {
            dismissedSince = picked.since
            destination = nil
        }
        state?.ended = true
        cardRunning = false
        save()
        reconcile()
    }

    // Three hours are up.
    private func finish() {
        state?.ended = true
        cardRunning = false
        save()
        reconcile()
    }

    private func stopLocation() {
        ForestWalkLocation.shared.remove(self)
        listening = false
        cardRunning = false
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
            if self.cardOn && self.expired {
                self.finish()
            } else if let picked = self.destination, Date().timeIntervalSince1970 * 1000 - picked.since >= ForestGuide.lifetimeMs {
                self.reconcile()
            } else {
                self.refresh()
            }
        }
    }

    private func save() {
        if let state = state, let data = try? JSONEncoder().encode(state) {
            UserDefaults.standard.set(data, forKey: Self.storageKey)
        }
    }
}

@available(iOS 16.1, *)
extension ForestNearbyController: ForestWalkCompanion {}
