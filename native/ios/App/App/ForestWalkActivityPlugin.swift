import ActivityKit
import Capacitor
import CoreLocation
import UIKit

/// The client's handle on the lock-screen walk (js/native.js `walkActivity`, spec/spec-native.md "Walk on the lock screen").
@objc(ForestWalkActivityPlugin)
public class ForestWalkActivityPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "ForestWalkActivityPlugin"
    public let jsName = "ForestWalkActivity"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "isSupported", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "start", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "update", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stop", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getState", returnType: CAPPluginReturnPromise),
    ]

    // Counts stops, so a start still waiting for the location answer does not outlive one. Main thread only.
    private var stops = 0

    override public func load() {
        DispatchQueue.main.async {
            ForestWalkController.shared.onCheckIn = { [weak self] in self?.notifyListeners("checkIn", data: [:]) }
        }
    }

    // True where Live Activities exist. One the person has switched off in Settings is reported when start fails.
    @objc func isSupported(_ call: CAPPluginCall) {
        if #available(iOS 16.1, *) {
            call.resolve(["supported": UIDevice.current.userInterfaceIdiom == .phone])
        } else {
            call.resolve(["supported": false])
        }
    }

    @objc func start(_ call: CAPPluginCall) {
        guard #available(iOS 16.1, *), ActivityAuthorizationInfo().areActivitiesEnabled else {
            call.reject("Live Activities are off", "disabled")
            return
        }
        guard let snapshot = decodeSnapshot(call), let session = call.getDouble("session"), let pace = call.getDouble("metresPerMinute") else {
            call.reject("Invalid walk", "invalid")
            return
        }
        DispatchQueue.main.async {
            let asked = self.stops
            ForestWalkLocation.shared.authorize { status in
                if status == .denied || status == .restricted {
                    call.reject("Location is off", "denied")
                    return
                }
                if asked != self.stops {
                    call.resolve(["started": false])
                    return
                }
                do {
                    try ForestWalkController.shared.start(snapshot: snapshot, session: session, metresPerMinute: pace)
                    call.resolve(["started": true])
                } catch {
                    call.reject("The walk could not be shown", "failed")
                }
            }
        }
    }

    @objc func update(_ call: CAPPluginCall) {
        guard let snapshot = decodeSnapshot(call), let session = call.getDouble("session") else {
            call.reject("Invalid walk", "invalid")
            return
        }
        DispatchQueue.main.async {
            ForestWalkController.shared.update(snapshot: snapshot, session: session)
            call.resolve()
        }
    }

    @objc func stop(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.stops += 1
            ForestWalkController.shared.stop()
            call.resolve()
        }
    }

    @objc func getState(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            call.resolve(ForestWalkController.shared.stateForClient)
        }
    }

    private func decodeSnapshot(_ call: CAPPluginCall) -> ForestWalkSnapshot? {
        guard let object = call.getObject("snapshot"), JSONSerialization.isValidJSONObject(object),
              let data = try? JSONSerialization.data(withJSONObject: object) else { return nil }
        return try? JSONDecoder().decode(ForestWalkSnapshot.self, from: data)
    }
}
