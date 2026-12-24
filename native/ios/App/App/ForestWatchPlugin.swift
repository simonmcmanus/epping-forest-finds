import Capacitor
import WatchConnectivity

/// The link to the Apple Watch app (ForestWatch/, spec/spec-native.md "Apple Watch"). The client builds the walk snapshot
/// and applies check-ins; this only carries them. Check-ins are held until the client listens.
@objc(ForestWatchPlugin)
public class ForestWatchPlugin: CAPPlugin, CAPBridgedPlugin, WCSessionDelegate {
    public let identifier = "ForestWatchPlugin"
    public let jsName = "ForestWatch"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "send", returnType: CAPPluginReturnPromise),
    ]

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
        notifyListeners("checkIn", data: ["walkId": walkId, "stopIndex": stopIndex], retainUntilConsumed: true)
    }
}
