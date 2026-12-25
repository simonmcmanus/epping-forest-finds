import Accessibility
import CoreLocation
import SwiftUI
import WatchConnectivity
import WatchKit

/// What is on screen.
enum WalkScreen: Equatable {
    case noWalk
    case locationOff
    case preciseLocationOff
    case healthOff
    case finished(title: String, stops: Int, story: String?)
    case checkedIn(number: Int, total: Int, next: String, story: String?)
    case weakSignal(name: String)
    case arrived(number: Int, name: String)
    /// `arrow` is degrees from straight ahead, nil when there is no heading to point from.
    case following(metres: Double, arrow: Double?, name: String)
    /// Off a walk, with the iPhone's nearby trees and places.
    case nearby(NearbyScreen)
    /// The place picked on the iPhone.
    case destination(WatchDestination, DestinationScreen)
}

enum DestinationScreen: Equatable {
    case locating
    case locationOff
    case preciseLocationOff
    case away(metres: Double, arrow: Double?)
    case arrived
}

enum NearbyScreen: Equatable {
    case nothing
    case locating
    case locationOff
    case preciseLocationOff
    case find(ForestWatchNearby.Item, metres: Double, arrow: Double?)
    case arrived(ForestWatchNearby.Item)
}

/// Joins the walk (WalkLogic.swift) to the Watch's location, compass, workout session and the iPhone. Main queue only.
final class WalkModel: NSObject, ObservableObject, CLLocationManagerDelegate, WCSessionDelegate {
    private static let storageKey = "ff-watch-walk-v1"

    @Published private(set) var screen: WalkScreen = .noWalk
    @Published private(set) var walk = WalkState()
    /// The finds listed under the screen: "then" under a nearby find, "also near" under a destination or walk stop.
    @Published private(set) var others: [NearbyOther] = []
    /// The coin moment on screen (CoinMomentView).
    @Published private(set) var reward: CoinReward?

    /// Walking away from the next stop (the "colder" tap).
    @Published private(set) var further = false

    private let location = CLLocationManager()
    private let workout = WorkoutKeeper()
    private var fix: Fix?
    private var course: Double?
    private var heading: Double?
    private var arrowAngle = 0.0
    private var isActive = false
    private var isUpdating = false
    private var inRange = false
    private var target: String?
    private var news: ScreenNews?
    private var buzzed: Set<String> = []
    /// Earned while the app was not on screen.
    private var waitingReward: CoinReward?
    private var lastTapMs = 0.0
    private var healthNoticeSeen = false
    private var timer: Timer?
    /// The iPhone's nearby trees and places. Not stored here: the system keeps the last application context.
    private var nearby: ForestWatchNearby?
    private var guide = NearbyGuide()
    /// The place picked on the iPhone, from the same context; it may have expired.
    private var destination: WatchDestination?
    private var journey = DestinationGuide()
    private var taps = ApproachTaps()
    private var tapTimer: Timer?
    private var speed: Double?

    override init() {
        super.init()
        if let data = UserDefaults.standard.data(forKey: WalkModel.storageKey),
           let saved = try? JSONDecoder().decode(WalkState.self, from: data) {
            walk = saved
        }
        location.delegate = self
        location.desiredAccuracy = kCLLocationAccuracyBest
        location.activityType = .fitness
        location.headingFilter = 3
        workout.onChange = { [weak self] in self?.refresh() }
        if WCSession.isSupported() {
            WCSession.default.delegate = self
            WCSession.default.activate()
        }
        // A fix goes stale with no new one arriving.
        timer = Timer.scheduledTimer(withTimeInterval: 10, repeats: true) { [weak self] _ in self?.refresh() }
        refresh()
    }

    func setActive(_ active: Bool) {
        isActive = active
        refresh()
        showWaitingReward()
    }

    // MARK: Actions

    func checkIn() {
        guard case .arrived = screen, let position = walk.nextStop else { return }
        guard walk.checkIn(position, fix: fix, nowMs: nowMs) else { return }
        didCheckIn()
        refresh()
    }

    func showNextStop() {
        walk.justCheckedIn = nil
        save()
        refresh()
    }

    /// "End walk": the sensors and the workout stop, until the iPhone opens or restarts a walk.
    func endWalk() {
        walk.end()
        reward = nil
        waitingReward = nil
        taps.reset()
        save()
        refresh()
    }

    /// The moment has run, or was tapped. A newer one that replaced it stays.
    func dismissReward(_ shown: CoinReward) {
        if reward == shown { reward = nil }
    }

    func dismissHealthNotice() {
        healthNoticeSeen = true
        refresh()
    }

    // MARK: State

    private var nowMs: Double { Date().timeIntervalSince1970 * 1000 }

    private var locationAllowed: Bool {
        location.authorizationStatus == .authorizedWhenInUse || location.authorizationStatus == .authorizedAlways
    }

    /// One tap of the wrist, and the check-in goes to the iPhone.
    private func didCheckIn() {
        alert(.success)
        sendPending()
        save()
    }

    /// The arrival, check-in and coin haptics, held clear of any approach tap.
    private func alert(_ type: WKHapticType) {
        let wait = taps.alert(at: Date())
        lastTapMs = nowMs + wait * 1000
        guard wait > 0 else {
            WKInterfaceDevice.current().play(type)
            return
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + wait) { WKInterfaceDevice.current().play(type) }
    }

    /// One tap as the coins arrive (none if a check-in or arrival has just tapped), and the moment on screen now or when
    /// the app is next on screen.
    private func earned(_ coins: Int, walkId: String) {
        if CoinMoment.shouldTap(lastTapMs: lastTapMs, nowMs: nowMs) { alert(.success) }
        waitingReward = CoinMoment.reward(coins, walkId: walkId, adding: waitingReward ?? reward, nowMs: nowMs)
        showWaitingReward()
    }

    private func showWaitingReward() {
        guard isActive, let waiting = waitingReward else { return }
        waitingReward = nil
        if CoinMoment.canShow(waiting, walkId: walk.snapshot?.walkId, nowMs: nowMs) { reward = waiting }
    }

    /// The once-a-second timer behind the warmer and colder taps, only while the workout keeps the walk going.
    private func setTapping(_ wanted: Bool) {
        if !wanted {
            tapTimer?.invalidate()
            tapTimer = nil
        } else if tapTimer == nil {
            tapTimer = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in self?.tapOnApproach() }
        }
    }

    private func tapOnApproach() {
        switch screen {
        case .following, .arrived: break
        default: return
        }
        guard workout.isRunning, let snapshot = walk.snapshot, let fix = fix, let position = walk.nextStop else { return }
        let stop = walk.stops[position]
        let metres = Geo.distanceMetres(fix.latitude, fix.longitude, stop.lat, stop.lon)
        switch taps.tap(target: "\(snapshot.walkId)#\(stop.stopIndex!)", metres: metres, fix: fix, speed: speed, now: Date()) {
        case .closer?: WKInterfaceDevice.current().play(.click)
        case .colder?:
            WKInterfaceDevice.current().play(.directionDown)
            announce("Further away")
        case nil: break
        }
        setFurther(taps.isAway(from: "\(snapshot.walkId)#\(stop.stopIndex!)"))
    }

    private func setFurther(_ value: Bool) {
        if value != further { further = value }
    }

    private func announce(_ text: String) {
        AccessibilityNotification.Announcement(text).post()
    }

    /// Says so when the screen changes to another kind, never as a distance changes.
    private func announceChange(to next: WalkScreen) {
        let heard = WalkModel.newsOf(next)
        if let text = ScreenNews.say(heard, after: news), isActive { announce(text) }
        news = heard
    }

    private static func newsOf(_ screen: WalkScreen) -> ScreenNews {
        switch screen {
        case .noWalk: return ScreenNews(kind: "noWalk", text: "No walk yet")
        case .locationOff, .nearby(.locationOff), .destination(_, .locationOff):
            return ScreenNews(kind: "locationOff", text: "Location is off")
        case .preciseLocationOff, .nearby(.preciseLocationOff), .destination(_, .preciseLocationOff):
            return ScreenNews(kind: "preciseLocationOff", text: "Precise location is off")
        case .healthOff: return ScreenNews(kind: "healthOff", text: "Health access is off")
        case .finished: return ScreenNews(kind: "finished", text: "Walk finished")
        case let .checkedIn(number, total, next, _):
            return ScreenNews(kind: "checkedIn", text: "Stop \(number) of \(total) reached. Next: \(next)")
        case let .weakSignal(name): return ScreenNews(kind: "weakSignal", text: "\(name). Waiting for a clearer location fix")
        case let .arrived(_, name): return ScreenNews(kind: "arrived", text: "You’ve arrived at \(name)")
        case let .following(_, _, name): return ScreenNews(kind: "following", text: "Walking to \(name)")
        case .nearby(.nothing): return ScreenNews(kind: "nothing", text: "Nothing close by")
        case .nearby(.locating): return ScreenNews(kind: "nearbyLocating", text: "Looking for your location")
        case let .nearby(.find(item, _, _)): return ScreenNews(kind: "find", text: "Near you: \(item.name)")
        case let .nearby(.arrived(item)): return ScreenNews(kind: "atFind", text: "You’ve arrived at \(item.name)")
        case let .destination(place, .locating):
            return ScreenNews(kind: "destinationLocating", text: "\(place.name). Looking for your location")
        case let .destination(place, .away): return ScreenNews(kind: "destination", text: "Heading to \(place.name)")
        case let .destination(place, .arrived):
            return ScreenNews(kind: "atDestination", text: "You’ve arrived at \(place.name)")
        }
    }

    /// Checks in by itself on reaching a stop, unless a screen about a missing permission is in the way. A destination has
    /// the screen instead of the Health notice, so the notice then holds nothing up.
    private func autoCheckIn() {
        guard walk.snapshot != nil, !walk.isStale(nowMs: nowMs), !walk.isFinished,
              locationAllowed, location.accuracyAuthorization != .reducedAccuracy,
              !(workout.isRefused && !healthNoticeSeen && destination?.isCurrent(nowMs: nowMs) != true) else { return }
        // On a copy, so the view is only told when something changed.
        var next = walk
        let checked = next.autoCheckIn(fix, now: Date())
        guard next != walk else { return }
        walk = next
        if checked { didCheckIn() } else { save() }
    }

    private func save() {
        if let data = try? JSONEncoder().encode(walk) {
            UserDefaults.standard.set(data, forKey: WalkModel.storageKey)
        }
    }

    /// Starts and stops the sensors and the workout session to suit the walk, then works out the screen.
    private func refresh() {
        // First, so that finishing the walk here also ends the sensors and the workout below.
        autoCheckIn()
        let following = walk.snapshot != nil && !walk.stops.isEmpty && !walk.isEnded && !walk.isStale(nowMs: nowMs)
            && !walk.isFinished

        if following && isActive && location.authorizationStatus == .notDetermined {
            location.requestWhenInUseAuthorization()
        }
        if following && locationAllowed {
            // Only a session already running, or one started on screen, keeps the walk going with the wrist down.
            if isActive { workout.start() }
        } else {
            workout.stop()
        }
        // Off a walk the nearby finds may have the screen. Their sensors run only on screen: no workout, so nothing in the
        // background.
        let held = walk.snapshot != nil && !walk.stops.isEmpty && !walk.isEnded && !walk.isStale(nowMs: nowMs)
        let finds = NearbyGuide.shows(nearby, noWalk: !held, finishedAt: held && walk.isFinished ? walk.snapshot?.completedAt : nil,
                                      nowMs: nowMs) ? nearby : nil
        // A destination picked on the iPhone comes before both. Like the nearby finds, its sensors run only on screen.
        let owner = ScreenOwner.pick(destination: destination, showsNearby: finds != nil, nowMs: nowMs)
        let wantsPlace: Bool
        switch owner {
        case .destination: wantsPlace = true
        case .nearby: wantsPlace = finds?.current(now: Date(timeIntervalSince1970: nowMs / 1000)).isEmpty == false
        case .walk: wantsPlace = false
        }
        if wantsPlace && isActive && location.authorizationStatus == .notDetermined {
            location.requestWhenInUseAuthorization()
        }
        setUpdating(locationAllowed && (following ? isActive || workout.isRunning : wantsPlace && isActive),
                    keepingFix: wantsPlace)
        setTapping(following && workout.isRunning)

        let next: WalkScreen
        switch owner {
        case let .destination(place): next = .destination(place, destinationScreen(place))
        case .nearby: next = finds.map { WalkScreen.nearby(nearbyScreen($0)) } ?? makeScreen(following: following)
        case .walk: next = makeScreen(following: following)
        }
        if next != screen { screen = next }
        announceChange(to: next)
        var away = false
        if workout.isRunning, let snapshot = walk.snapshot, let position = walk.nextStop {
            away = taps.isAway(from: "\(snapshot.walkId)#\(walk.stops[position].stopIndex!)")
        }
        setFurther(away)
        let listed = findOthers(next)
        if listed != others { others = listed }
    }

    /// What else the iPhone's list has near, where the screen is pointing at something.
    private func findOthers(_ screen: WalkScreen) -> [NearbyOther] {
        let now = Date()
        switch screen {
        case let .nearby(.find(item, _, _)), let .nearby(.arrived(item)):
            return NearbyGuide.then(nearby, after: item, fix: fix, now: now)
        case let .destination(place, .away), let .destination(place, .arrived):
            return NearbyGuide.alsoNear(nearby, name: place.name, lat: place.latitude, lon: place.longitude, fix: fix, now: now)
        case .following, .arrived:
            guard let position = walk.nextStop else { return [] }
            let stop = walk.stops[position]
            return NearbyGuide.alsoNear(nearby, name: stop.name, lat: stop.lat, lon: stop.lon, fix: fix, now: now)
        default:
            return []
        }
    }

    private func nearbyScreen(_ list: ForestWatchNearby) -> NearbyScreen {
        if !list.current(now: Date(timeIntervalSince1970: nowMs / 1000)).isEmpty {
            if location.authorizationStatus == .denied || location.authorizationStatus == .restricted { return .locationOff }
            if locationAllowed && location.accuracyAuthorization == .reducedAccuracy { return .preciseLocationOff }
        }
        let (sight, shouldTap) = guide.look(list, fix: fix, now: Date())
        if shouldTap && isActive { alert(.notification) }
        switch sight {
        case .nothing: return .nothing
        case .locating: return .locating
        case let .at(item): return .arrived(item)
        case let .away(item, metres):
            return .find(item, metres: metres, arrow: fix.flatMap { arrow(from: $0, toLat: item.lat, lon: item.lon) })
        }
    }

    private func destinationScreen(_ place: WatchDestination) -> DestinationScreen {
        if location.authorizationStatus == .denied || location.authorizationStatus == .restricted { return .locationOff }
        if locationAllowed && location.accuracyAuthorization == .reducedAccuracy { return .preciseLocationOff }
        let (sight, shouldTap) = journey.look(place, fix: fix, now: Date())
        if shouldTap { alert(.notification) }
        switch sight {
        case .locating: return .locating
        case .arrived: return .arrived
        case let .away(metres):
            return .away(metres: metres, arrow: fix.flatMap { arrow(from: $0, toLat: place.latitude, lon: place.longitude) })
        }
    }

    /// The compass; on a Watch without one, the direction of travel while moving. Nil with neither.
    private func arrow(from fix: Fix, toLat: Double, lon: Double) -> Double? {
        guard let facing = heading ?? course else { return nil }
        let bearing = Geo.bearing(fix.latitude, fix.longitude, toLat, lon)
        arrowAngle = Geo.unwrapped(bearing - facing, near: arrowAngle)
        return arrowAngle
    }

    /// `keepingFix` holds the last position while the sensors are off, so that a dimmed screen keeps its distance.
    private func setUpdating(_ wanted: Bool, keepingFix: Bool) {
        location.allowsBackgroundLocationUpdates = wanted && workout.isRunning
        if !wanted && !keepingFix { fix = nil }
        guard wanted != isUpdating else { return }
        isUpdating = wanted
        if wanted {
            location.startUpdatingLocation()
            if CLLocationManager.headingAvailable() { location.startUpdatingHeading() }
        } else {
            location.stopUpdatingLocation()
            location.stopUpdatingHeading()
            heading = nil
            course = nil
            speed = nil
        }
    }

    private func makeScreen(following: Bool) -> WalkScreen {
        guard let snapshot = walk.snapshot, !walk.stops.isEmpty, !walk.isEnded, !walk.isStale(nowMs: nowMs) else { return .noWalk }
        let total = walk.stops.count
        if walk.isFinished {
            // The last stop has no "checked in" screen, so its story is told here.
            let story = walk.justCheckedIn.flatMap { walk.stops.indices.contains($0) ? walk.stops[$0].story : nil }
            return .finished(title: snapshot.title, stops: total, story: story)
        }
        if let done = walk.justCheckedIn, walk.stops.indices.contains(done), let next = walk.nextStop {
            return .checkedIn(number: done + 1, total: total, next: walk.stops[next].name, story: walk.stops[done].story)
        }
        guard following, let position = walk.nextStop else { return .noWalk }
        if location.authorizationStatus == .denied || location.authorizationStatus == .restricted { return .locationOff }
        if locationAllowed && location.accuracyAuthorization == .reducedAccuracy { return .preciseLocationOff }
        if workout.isRefused && !healthNoticeSeen { return .healthOff }

        let stop = walk.stops[position]
        let key = "\(snapshot.walkId)#\(stop.stopIndex!)"
        if key != target {
            target = key
            inRange = false
        }
        guard let fix = fix else { return .weakSignal(name: stop.name) }
        let metres = Geo.distanceMetres(fix.latitude, fix.longitude, stop.lat, stop.lon)
        // A poor fix neither gains nor loses the stop.
        guard Reach.isTrusted(fix, now: Date()) else { return .weakSignal(name: stop.name) }
        inRange = Reach.inRange(metres: metres, wasInRange: inRange)
        if inRange {
            if !buzzed.contains(key) {
                buzzed.insert(key)
                alert(.notification)
            }
            return .arrived(number: position + 1, name: stop.name)
        }
        return .following(metres: metres, arrow: arrow(from: fix, toLat: stop.lat, lon: stop.lon), name: stop.name)
    }

    private func receive(context: [String: Any]) {
        // The context is the whole truth about the nearby list: no list in it means they are off.
        let list = ForestWatchNearby.read(context)
        // The same for the destination.
        let destination = WatchDestination.read(context)
        DispatchQueue.main.async {
            guard list != self.nearby || destination != self.destination else { return }
            self.nearby = list
            self.destination = destination
            self.refresh()
        }
        guard let json = context["snapshot"] as? String,
              let snapshot = try? JSONDecoder().decode(WalkSnapshot.self, from: Data(json.utf8)) else { return }
        DispatchQueue.main.async {
            if self.walk.snapshot?.walkId != snapshot.walkId { self.taps.reset() }
            if self.walk.receive(snapshot) {
                self.taps.reset()
                self.buzzed = self.buzzed.filter { !$0.hasPrefix("\(snapshot.walkId)#") }
                self.target = nil
            }
            let coins = self.walk.takeCoins(snapshot, nowMs: self.nowMs)
            if let shown = self.reward, shown.walkId != self.walk.snapshot?.walkId { self.reward = nil }
            self.save()
            // Before the coin tap, so that a check-in or arrival it brings on is the one tap.
            self.refresh()
            if coins > 0 { self.earned(coins, walkId: snapshot.walkId) }
        }
    }

    /// Queued by the system, so it arrives even if the iPhone app is not running.
    private func sendPending() {
        guard WCSession.isSupported(), WCSession.default.activationState == .activated else { return }
        for index in walk.pending.indices where !walk.pending[index].sent {
            let entry = walk.pending[index]
            WCSession.default.transferUserInfo(["walkId": entry.walkId, "stopIndex": entry.stopIndex, "checkedAt": entry.checkedAt.rounded()])
            walk.pending[index].sent = true
        }
    }

    // MARK: CLLocationManagerDelegate

    func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        refresh()
    }

    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard let latest = locations.last else { return }
        fix = Fix(latitude: latest.coordinate.latitude, longitude: latest.coordinate.longitude,
                  accuracy: latest.horizontalAccuracy, time: latest.timestamp)
        course = latest.speed > 0.5 && latest.course >= 0 ? latest.course : nil
        speed = latest.speed >= 0 ? latest.speed : nil
        refresh()
    }

    func locationManager(_ manager: CLLocationManager, didUpdateHeading newHeading: CLHeading) {
        if newHeading.headingAccuracy < 0 {
            heading = nil
        } else {
            heading = newHeading.trueHeading >= 0 ? newHeading.trueHeading : newHeading.magneticHeading
        }
        refresh()
    }

    func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        refresh()
    }

    // MARK: WCSessionDelegate

    func session(_ session: WCSession, activationDidCompleteWith activationState: WCSessionActivationState, error: Error?) {
        guard activationState == .activated else { return }
        receive(context: session.receivedApplicationContext)
        DispatchQueue.main.async {
            self.sendPending()
            self.save()
        }
    }

    func session(_ session: WCSession, didReceiveApplicationContext applicationContext: [String: Any]) {
        receive(context: applicationContext)
    }

    func session(_ session: WCSession, didFinish userInfoTransfer: WCSessionUserInfoTransfer, error: Error?) {
        let info = userInfoTransfer.userInfo
        guard let walkId = info["walkId"] as? String, let stopIndex = info["stopIndex"] as? Int else { return }
        DispatchQueue.main.async {
            for index in self.walk.pending.indices
            where self.walk.pending[index].walkId == walkId && self.walk.pending[index].stopIndex == stopIndex {
                if error == nil {
                    self.walk.pending[index].deliveredAt = self.nowMs
                } else {
                    // Try again at the next activation.
                    self.walk.pending[index].sent = false
                }
            }
            self.save()
        }
    }
}
