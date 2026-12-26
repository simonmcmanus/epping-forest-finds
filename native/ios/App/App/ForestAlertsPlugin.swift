import Capacitor
import CoreLocation
import UIKit
import UserNotifications

/// Locked-phone tree and plaque alerts (spec/spec-native.md "Tree alerts").
///
/// The page hands over the trees and plaques to watch while the app is open; this follows the phone with "When In Use"
/// location (the background location mode, with the blue indicator) until the session runs out, and posts
/// one local notification at a time. Positions are only compared with those targets: nothing is stored or sent.
@objc(ForestAlertsPlugin)
public class ForestAlertsPlugin: CAPPlugin, CAPBridgedPlugin, CLLocationManagerDelegate, NotificationHandlerProtocol {
    public let identifier = "ForestAlertsPlugin"
    public let jsName = "ForestAlerts"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "status", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "requestPermission", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "start", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stop", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "openSettings", returnType: CAPPluginReturnPromise),
    ]

    /// Every alert uses this identifier, so a newer one replaces the one on screen.
    private static let requestIdentifier = "forest.treeAlert"
    private static let besideCategory = "forest.treeAlert.beside"
    private static let verifyAction = "forest.treeAlert.verify"
    private static let historyKey = "forest.treeAlerts.history"
    private static let lastNewKey = "forest.treeAlerts.lastNewAt"
    private static let lastWalkKey = "forest.treeAlerts.lastWalkTree"
    private static let perTreeGap: TimeInterval = 24 * 60 * 60
    private static let newTreeGap: TimeInterval = 10 * 60
    /// How long after a walk alert its tree's beside alert may skip the gap between new trees.
    private static let announcedWindow: TimeInterval = 30 * 60
    private static let maximumAccuracy: CLLocationAccuracy = 30
    private static let maximumFixAge: TimeInterval = 15

    private struct Target {
        let id: String
        let isPlaque: Bool
        /// A tree as the cards and widget name it ("Beech, tag 9931"), or a plaque's name.
        let label: String
        /// What to tell on arriving; empty for a tree with nothing to say.
        let story: String
        let location: CLLocation
    }

    private struct Session {
        var targets: [Target]
        var expiresAt: Date
        /// False after an update sent without a good fix: leaving the app then keeps the deadline.
        let renews: Bool
        let duration: TimeInterval
        let walkMetresPerMinute: Double
        let walkMinutes: Double
        let walkMinMetres: Double
        let besideMetres: Double
    }

    private enum Stage: String {
        case walk
        case beside
    }

    private var manager: CLLocationManager?
    private var session: Session?
    private var expiryTimer: Timer?
    private weak var previousHandler: NotificationHandlerProtocol?

    override public func load() {
        // A relaunched app has no session (the targets live in memory); drop alert history past its use.
        pruneHistory()
        registerCategory()
        previousHandler = bridge?.notificationRouter.localNotificationHandler
        bridge?.notificationRouter.localNotificationHandler = self
        NotificationCenter.default.addObserver(self, selector: #selector(enteredBackground), name: UIApplication.didEnterBackgroundNotification, object: nil)
    }

    deinit {
        NotificationCenter.default.removeObserver(self)
    }

    // MARK: - Page methods

    @objc func status(_ call: CAPPluginCall) {
        resolveStatus(call)
    }

    @objc func requestPermission(_ call: CAPPluginCall) {
        UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound]) { _, _ in
            self.resolveStatus(call)
        }
    }

    @objc func start(_ call: CAPPluginCall) {
        let targets: [Target] = (call.getArray("targets", JSObject.self) ?? []).compactMap { item in
            let isPlaque = item["kind"] as? String == "plaque"
            guard let id = item["id"] as? String, let label = item[isPlaque ? "title" : "name"] as? String,
                  let lat = (item["lat"] as? NSNumber)?.doubleValue, let lon = (item["lon"] as? NSNumber)?.doubleValue else { return nil }
            return Target(id: id, isPlaque: isPlaque, label: label, story: item["story"] as? String ?? "",
                          location: CLLocation(latitude: lat, longitude: lon))
        }
        let duration = call.getDouble("sessionSeconds") ?? 0
        // Only updates a session that is still running: it now lasts the session's length from the last good fix
        // on screen, and locking the phone adds nothing.
        let keepDeadline = call.getBool("keepDeadline") ?? false
        let goodFixSecondsAgo = call.getDouble("goodFixSecondsAgo") ?? duration
        let walkMetresPerMinute = call.getDouble("walkMetresPerMinute") ?? 0
        let walkMinutes = call.getDouble("walkMinutes") ?? 0
        let walkMinMetres = call.getDouble("walkMinMetres") ?? 0
        let besideMetres = call.getDouble("besideMetres") ?? 0
        DispatchQueue.main.async {
            let manager = self.manager ?? CLLocationManager()
            self.manager = manager
            let authorised = manager.authorizationStatus == .authorizedWhenInUse || manager.authorizationStatus == .authorizedAlways
            let runningUntil = self.session.map(\.expiresAt).flatMap { $0 > Date() ? $0 : nil }
            guard authorised, manager.accuracyAuthorization == .fullAccuracy, !targets.isEmpty, duration > 0, walkMetresPerMinute > 0,
                  !keepDeadline || runningUntil != nil else {
                self.endSession()
                call.resolve(["started": false])
                return
            }
            let expiresAt = keepDeadline
                ? max(runningUntil!, Date().addingTimeInterval(duration - goodFixSecondsAgo))
                : Date().addingTimeInterval(duration)
            self.session = Session(targets: targets, expiresAt: expiresAt, renews: !keepDeadline, duration: duration,
                                   walkMetresPerMinute: walkMetresPerMinute, walkMinutes: walkMinutes,
                                   walkMinMetres: walkMinMetres, besideMetres: besideMetres)
            manager.delegate = self
            manager.desiredAccuracy = kCLLocationAccuracyBest
            manager.distanceFilter = 5
            manager.activityType = .fitness
            manager.pausesLocationUpdatesAutomatically = false
            // Needs UIBackgroundModes "location" in Info.plist.
            manager.allowsBackgroundLocationUpdates = true
            manager.showsBackgroundLocationIndicator = true
            manager.startUpdatingLocation()
            // The app is on screen, so whatever was on the lock screen has been seen.
            self.removeDeliveredAlert()
            self.scheduleExpiry(after: expiresAt.timeIntervalSinceNow)
            call.resolve(["started": true])
        }
    }

    @objc func stop(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.endSession()
            self.removeDeliveredAlert()
            call.resolve()
        }
    }

    @objc func openSettings(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            if let url = URL(string: UIApplication.openSettingsURLString) {
                UIApplication.shared.open(url)
            }
            call.resolve()
        }
    }

    private func resolveStatus(_ call: CAPPluginCall) {
        UNUserNotificationCenter.current().getNotificationSettings { settings in
            let notifications: String
            switch settings.authorizationStatus {
            case .authorized, .provisional, .ephemeral: notifications = "granted"
            case .denied: notifications = "denied"
            default: notifications = "prompt"
            }
            DispatchQueue.main.async {
                let manager = self.manager ?? CLLocationManager()
                self.manager = manager
                let location: String
                switch manager.authorizationStatus {
                case .authorizedWhenInUse, .authorizedAlways: location = "granted"
                case .denied, .restricted: location = "denied"
                default: location = "prompt"
                }
                call.resolve([
                    "notifications": notifications,
                    "location": location,
                    "precise": manager.accuracyAuthorization == .fullAccuracy,
                ])
            }
        }
    }

    // MARK: - Session

    /// The session runs from when the app was last on screen with a good fix.
    @objc private func enteredBackground() {
        guard let current = session, current.renews else { return }
        let duration = current.duration
        session?.expiresAt = Date().addingTimeInterval(duration)
        scheduleExpiry(after: duration)
    }

    private func scheduleExpiry(after interval: TimeInterval) {
        expiryTimer?.invalidate()
        expiryTimer = Timer.scheduledTimer(withTimeInterval: max(interval, 1), repeats: false) { [weak self] _ in
            self?.checkExpiry()
        }
    }

    private func checkExpiry() {
        guard let expiresAt = session?.expiresAt else { return }
        if UIApplication.shared.applicationState == .background && Date() >= expiresAt {
            endSession()
        } else {
            scheduleExpiry(after: max(expiresAt.timeIntervalSinceNow, 60))
        }
    }

    private func endSession() {
        session = nil
        expiryTimer?.invalidate()
        expiryTimer = nil
        manager?.allowsBackgroundLocationUpdates = false
        manager?.stopUpdatingLocation()
    }

    // MARK: - Location

    public func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard let session = session, let fix = locations.last else { return }
        // In the foreground the app's own nudge covers it.
        guard UIApplication.shared.applicationState == .background else { return }
        if Date() >= session.expiresAt {
            endSession()
            return
        }
        guard fix.horizontalAccuracy >= 0, fix.horizontalAccuracy <= Self.maximumAccuracy,
              abs(fix.timestamp.timeIntervalSinceNow) <= Self.maximumFixAge else { return }
        evaluate(fix, in: session)
    }

    public func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        if (error as? CLError)?.code == .denied { endSession() }
    }

    // MARK: - Alert rules

    /// Beside (within besideMetres) before walk (walkMinMetres to a walkMinutes walk; trees only). One new
    /// target per ten minutes, except the beside alert for the tree the walk alert just announced; each target
    /// once per stage per 24 hours.
    private func evaluate(_ fix: CLLocation, in session: Session) {
        let defaults = UserDefaults.standard
        let now = Date().timeIntervalSince1970
        var history = readHistory()
        let gapOpen = now - defaults.double(forKey: Self.lastNewKey) >= Self.newTreeGap
        // The walk alert set lastNewAt when it saved its tree, so that is also how old the announcement is.
        let announced = now - defaults.double(forKey: Self.lastNewKey) < Self.announcedWindow
            ? defaults.string(forKey: Self.lastWalkKey) : nil
        let alerted = { (id: String, stage: Stage) -> Bool in
            guard let at = history[id]?[stage.rawValue] else { return false }
            return now - at < Self.perTreeGap
        }
        let walkMetres = session.walkMetresPerMinute * session.walkMinutes
        // A few thousand targets and a fix every few metres: only those in a box round the fix are measured.
        let latitudeSpan = walkMetres / 111_000
        let longitudeSpan = latitudeSpan / max(cos(fix.coordinate.latitude * .pi / 180), 0.01)
        let near = session.targets
            .filter {
                abs($0.location.coordinate.latitude - fix.coordinate.latitude) <= latitudeSpan
                    && abs($0.location.coordinate.longitude - fix.coordinate.longitude) <= longitudeSpan
            }
            .map { (target: $0, metres: fix.distance(from: $0.location)) }
            .filter { $0.metres <= walkMetres }
            .sorted { $0.metres < $1.metres }

        if let found = near.first(where: { $0.metres <= session.besideMetres && !alerted($0.target.id, .beside) && ($0.target.id == announced || gapOpen) }) {
            history[found.target.id, default: [:]][Stage.beside.rawValue] = now
            if found.target.id != announced { defaults.set(now, forKey: Self.lastNewKey) }
            defaults.removeObject(forKey: Self.lastWalkKey)
            defaults.set(history, forKey: Self.historyKey)
            post(found.target, stage: .beside, minutes: 0)
            return
        }
        guard gapOpen else { return }
        if let found = near.first(where: { !$0.target.isPlaque && $0.metres >= session.walkMinMetres && !alerted($0.target.id, .walk) && !alerted($0.target.id, .beside) }) {
            history[found.target.id, default: [:]][Stage.walk.rawValue] = now
            defaults.set(now, forKey: Self.lastNewKey)
            defaults.set(found.target.id, forKey: Self.lastWalkKey)
            defaults.set(history, forKey: Self.historyKey)
            let minutes = min(Int(session.walkMinutes), max(1, Int((found.metres / session.walkMetresPerMinute).rounded(.up))))
            post(found.target, stage: .walk, minutes: minutes)
        }
    }

    private func readHistory() -> [String: [String: Double]] {
        UserDefaults.standard.dictionary(forKey: Self.historyKey) as? [String: [String: Double]] ?? [:]
    }

    private func pruneHistory() {
        let now = Date().timeIntervalSince1970
        let kept = readHistory().compactMapValues { stages -> [String: Double]? in
            let recent = stages.filter { now - $0.value < Self.perTreeGap }
            return recent.isEmpty ? nil : recent
        }
        UserDefaults.standard.set(kept, forKey: Self.historyKey)
    }

    // MARK: - Notifications

    private func registerCategory() {
        let verify = UNNotificationAction(identifier: Self.verifyAction, title: "Verify the tree to earn a coin", options: [.foreground],
                                          icon: UNNotificationActionIcon(systemImageName: "checkmark.seal.fill"))
        let beside = UNNotificationCategory(identifier: Self.besideCategory, actions: [verify], intentIdentifiers: [], options: [])
        let center = UNUserNotificationCenter.current()
        // Adds to the app's categories rather than replacing them.
        center.getNotificationCategories { existing in
            center.setNotificationCategories(existing.union([beside]))
        }
    }

    private func post(_ target: Target, stage: Stage, minutes: Int) {
        let content = UNMutableNotificationContent()
        switch stage {
        case .walk:
            content.title = "\(target.label) is a \(minutes) min walk away"
            content.body = "Verify the tree to earn a coin."
        case .beside:
            if target.isPlaque {
                content.title = target.label
                content.body = target.story
            } else {
                content.title = "Find \(target.label)"
                let detail = target.story.isEmpty ? "You’re beside it." : target.story
                let button = "Verify the tree to earn a coin"
                content.body = "\(detail) \(button)."
                content.categoryIdentifier = Self.besideCategory
                // The expanded view (EFFNotification) shows the two apart.
                content.userInfo = ["forestAlertDetail": detail, "forestAlertButton": button]
            }
        }
        content.sound = .default
        content.userInfo["forestTreeId"] = target.id
        if let image = target.isPlaque ? bundledImage("blue-plaques", in: "") : treeImage(for: stage),
           let attachment = attachment(of: image) {
            content.attachments = [attachment]
        }
        UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: Self.requestIdentifier, content: content, trigger: nil))
    }

    private func bundledImage(_ name: String, in folder: String) -> UIImage? {
        guard let path = Bundle.main.path(forResource: name, ofType: "png", inDirectory: "public/data/icons" + folder) else { return nil }
        return UIImage(contentsOfFile: path)
    }

    /// The coin beside the tree; the walker with a small coin from further off.
    private func treeImage(for stage: Stage) -> UIImage? {
        guard let coin = bundledImage("coin-front-128", in: "/coin") else { return nil }
        if stage == .beside { return coin }
        guard let walker = bundledImage("walking-large", in: "") else { return nil }
        let format = UIGraphicsImageRendererFormat()
        format.opaque = false
        format.scale = 1
        return UIGraphicsImageRenderer(size: CGSize(width: 256, height: 256), format: format).image { _ in
            walker.draw(in: CGRect(x: 0, y: 0, width: 224, height: 224))
            coin.draw(in: CGRect(x: 136, y: 136, width: 120, height: 120))
        }
    }

    /// Written to a fresh temporary file each time, because iOS moves an attachment's file away.
    private func attachment(of image: UIImage) -> UNNotificationAttachment? {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("tree-alert-\(UUID().uuidString).png")
        guard let data = image.pngData(), (try? data.write(to: url)) != nil else { return nil }
        return try? UNNotificationAttachment(identifier: "thumbnail", url: url, options: nil)
    }

    private func removeDeliveredAlert() {
        UNUserNotificationCenter.current().removeDeliveredNotifications(withIdentifiers: [Self.requestIdentifier])
    }

    // MARK: - Taps (Capacitor's notification router)

    public func willPresent(notification: UNNotification) -> UNNotificationPresentationOptions {
        if notification.request.identifier == Self.requestIdentifier { return [] }
        return previousHandler?.willPresent(notification: notification) ?? []
    }

    public func didReceive(response: UNNotificationResponse) {
        guard response.notification.request.identifier == Self.requestIdentifier else {
            previousHandler?.didReceive(response: response)
            return
        }
        guard response.actionIdentifier != UNNotificationDismissActionIdentifier,
              let id = response.notification.request.content.userInfo["forestTreeId"] as? String else { return }
        // Held until the page listens, so a tap that launches the app still opens the tree.
        notifyListeners("openTree", data: ["id": id], retainUntilConsumed: true)
    }
}
