import Capacitor
import WatchConnectivity

/// The link to the Apple Watch app (ForestWatch/, spec/spec-native.md "Apple Watch"). The client builds the walk snapshot
/// and applies check-ins; this only carries them. Each check-in is kept in UserDefaults until the client acknowledges it, and
/// the client asks for those still kept (`pending`) each time it starts listening.
@objc(ForestWatchPlugin)
public class ForestWatchPlugin: CAPPlugin, CAPBridgedPlugin, WCSessionDelegate {
    public let identifier = "ForestWatchPlugin"
    public let jsName = "ForestWatch"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "send", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "destination", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "pending", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "ack", returnType: CAPPluginReturnPromise),
    ]

    private static let checkInsKey = "ff-watch-checkins-v1"
    private static let checkInsMax = 50
    /// Guards the stored check-ins: they arrive on WatchConnectivity's queue.
    private let checkInsQueue = DispatchQueue(label: "uk.eppingforestfinds.watch-checkins")

    /// The newest snapshot, kept until the session is ready and a Watch app is installed. Main queue only.
    private var snapshot: String?

    /// The place being navigated to, "" for none; nil until the client has said, which leaves what the Watch has. Main queue only.
    private var destination: String?

    /// The nearby list the Watch app should hold. Unsaid since launch leaves whatever it was last sent. Main queue only.
    private enum Nearby {
        case unsaid, off
        case list(String)
    }
    private static var nearby = Nearby.unsaid
    private static weak var loaded: ForestWatchPlugin?

    /// ForestNearbyController's list; nil when the nearby card is off. Main queue only.
    static func setNearby(_ list: ForestWatchNearby?) {
        nearby = list.flatMap { try? JSONEncoder().encode($0) }.map { .list(String(decoding: $0, as: UTF8.self)) } ?? .off
        loaded?.deliver()
    }

    override public func load() {
        // False on iPad.
        guard WCSession.isSupported() else { return }
        WCSession.default.delegate = self
        WCSession.default.activate()
        DispatchQueue.main.async { ForestWatchPlugin.loaded = self }
    }

    @objc func send(_ call: CAPPluginCall) {
        guard let json = call.getString("snapshot") else {
            call.reject("No snapshot")
            return
        }
        DispatchQueue.main.async {
            self.snapshot = json
            self.deliver()
            call.resolve()
        }
    }

    @objc func destination(_ call: CAPPluginCall) {
        guard let json = call.getString("destination") else {
            call.reject("No destination")
            return
        }
        DispatchQueue.main.async {
            self.destination = json
            self.deliver()
            call.resolve()
        }
    }

    @objc func pending(_ call: CAPPluginCall) {
        let held = checkInsQueue.sync { storedCheckIns() }
        call.resolve(["checkIns": held])
    }

    @objc func ack(_ call: CAPPluginCall) {
        guard let walkId = call.getString("walkId"), let stopIndex = call.getInt("stopIndex") else {
            call.reject("No check-in")
            return
        }
        let checkedAt = call.getDouble("checkedAt")
        checkInsQueue.sync {
            store(storedCheckIns().filter { !matches($0, walkId: walkId, stopIndex: stopIndex, checkedAt: checkedAt) })
        }
        call.resolve()
    }

    private func storedCheckIns() -> [[String: Any]] {
        UserDefaults.standard.array(forKey: ForestWatchPlugin.checkInsKey) as? [[String: Any]] ?? []
    }

    private func store(_ checkIns: [[String: Any]]) {
        UserDefaults.standard.set(Array(checkIns.suffix(ForestWatchPlugin.checkInsMax)), forKey: ForestWatchPlugin.checkInsKey)
    }

    private func matches(_ entry: [String: Any], walkId: String, stopIndex: Int, checkedAt: Double?) -> Bool {
        entry["walkId"] as? String == walkId && entry["stopIndex"] as? Int == stopIndex
            && entry["checkedAt"] as? Double == checkedAt
    }

    // The application context is replaced whole, so each send starts from the last one: the walk, the nearby list and the
    // destination change separately and none may drop another.
    private func deliver() {
        guard WCSession.isSupported() else { return }
        // Nothing to say since launch: leave what the Watch has.
        if case .unsaid = ForestWatchPlugin.nearby, snapshot == nil, destination == nil { return }
        let session = WCSession.default
        guard session.activationState == .activated, session.isPaired, session.isWatchAppInstalled else { return }
        var context = session.applicationContext
        if let json = snapshot { context["snapshot"] = json }
        if let json = destination { context["destination"] = json }
        switch ForestWatchPlugin.nearby {
        case .unsaid: break
        // Said, not left out: an empty context may not be delivered.
        case .off: context["nearby"] = ""
        case .list(let json): context["nearby"] = json
        }
        // A failure leaves it for the next change of session, walk, list or destination.
        try? session.updateApplicationContext(context)
    }

    public func session(_ session: WCSession, activationDidCompleteWith activationState: WCSessionActivationState, error: Error?) {
        DispatchQueue.main.async { self.deliver() }
    }

    public func sessionWatchStateDidChange(_ session: WCSession) {
        DispatchQueue.main.async { self.deliver() }
    }

    public func sessionDidBecomeInactive(_ session: WCSession) {}

    public func sessionDidDeactivate(_ session: WCSession) {
        // The person switched Watches.
        session.activate()
    }

    public func session(_ session: WCSession, didReceiveUserInfo userInfo: [String: Any] = [:]) {
        guard let walkId = userInfo["walkId"] as? String, let stopIndex = userInfo["stopIndex"] as? Int else { return }
        var checkIn: [String: Any] = ["walkId": walkId, "stopIndex": stopIndex]
        let checkedAt = userInfo["checkedAt"] as? Double
        if let checkedAt = checkedAt { checkIn["checkedAt"] = checkedAt }
        // Stored before returning: the system counts the transfer as delivered once this does.
        checkInsQueue.sync {
            let others = storedCheckIns().filter { !matches($0, walkId: walkId, stopIndex: stopIndex, checkedAt: checkedAt) }
            store(others + [checkIn])
        }
        notifyListeners("checkIn", data: checkIn)
    }
}
