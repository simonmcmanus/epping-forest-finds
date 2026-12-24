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
        CAPPluginMethod(name: "pending", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "ack", returnType: CAPPluginReturnPromise),
    ]

    private static let checkInsKey = "ff-watch-checkins-v1"
    private static let checkInsMax = 50
    /// Guards the stored check-ins: they arrive on WatchConnectivity's queue.
    private let checkInsQueue = DispatchQueue(label: "uk.eppingforestfinds.watch-checkins")

    /// The newest snapshot, kept until the session is ready and a Watch app is installed. Main queue only.
    private var snapshot: String?

    override public func load() {
        // False on iPad.
        guard WCSession.isSupported() else { return }
        WCSession.default.delegate = self
        WCSession.default.activate()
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

    private func deliver() {
        guard WCSession.isSupported(), let json = snapshot else { return }
        let session = WCSession.default
        guard session.activationState == .activated, session.isPaired, session.isWatchAppInstalled else { return }
        // A failure leaves it for the next change of session or walk.
        try? session.updateApplicationContext(["snapshot": json])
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
