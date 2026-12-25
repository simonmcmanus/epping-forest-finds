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
        CAPPluginMethod(name: "startNearby", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "updateNearby", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stopNearby", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getNearbyState", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getNearbyVerified", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "ackNearbyVerified", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "shareNearby", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setDestination", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "clearDestination", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "openSettings", returnType: CAPPluginReturnPromise),
    ]

    // Counts stops, so a start still waiting for the location answer does not outlive one. Main thread only.
    private var stops = 0
    private var nearbyStops = 0
    private var destinationStops = 0

    override public func load() {
        DispatchQueue.main.async {
            ForestWalkController.shared.onCheckIn = { [weak self] in self?.notifyListeners("checkIn", data: [:]) }
            // Takes away a nearby-trees card whose three hours ran out while the app was closed.
            _ = ForestNearbyController.shared
        }
    }

    // True where Live Activities exist. One the person has switched off in Settings is reported when start fails.
    @objc func isSupported(_ call: CAPPluginCall) {
        // The widget extension that draws the card needs iOS 17.
        if #available(iOS 17.0, *) {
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
            ForestWalkLocation.shared.requestAuthorization { status in
                if status == .denied || status == .restricted {
                    call.reject("Location is off", "denied")
                    return
                }
                // Kilometres wide: nothing on a card could be measured from it.
                if !ForestWalkLocation.shared.hasPreciseAccuracy {
                    call.reject("Precise Location is off", "precise")
                    return
                }
                if asked != self.stops {
                    call.resolve(["started": false])
                    return
                }
                // One card at a time: the walk replaces the nearby card.
                self.nearbyStops += 1
                ForestNearbyController.shared.walkStarting()
                do {
                    try ForestWalkController.shared.start(snapshot: snapshot, session: session, metresPerMinute: pace)
                    ForestNearbyController.shared.walkStarted(session: session)
                    call.resolve(["started": true])
                } catch {
                    ForestNearbyController.shared.walkEnded(dismissed: false)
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
            if #available(iOS 16.1, *) { ForestWalkController.shared.noteSwipedAway() }
            call.resolve(ForestWalkController.shared.stateForClient)
        }
    }

    @objc func startNearby(_ call: CAPPluginCall) {
        guard #available(iOS 16.1, *), ActivityAuthorizationInfo().areActivitiesEnabled else {
            call.reject("Live Activities are off", "disabled")
            return
        }
        guard let list = decode(ForestNearbyList.self, "list", call), let session = call.getDouble("session") else {
            call.reject("Invalid list", "invalid")
            return
        }
        DispatchQueue.main.async {
            let asked = self.nearbyStops
            ForestWalkLocation.shared.requestAuthorization { status in
                if status == .denied || status == .restricted {
                    call.reject("Location is off", "denied")
                    return
                }
                // Kilometres wide: nothing on a card could be measured from it.
                if !ForestWalkLocation.shared.hasPreciseAccuracy {
                    call.reject("Precise Location is off", "precise")
                    return
                }
                if asked != self.nearbyStops {
                    call.resolve(["started": false])
                    return
                }
                do {
                    try ForestNearbyController.shared.start(list: list, session: session)
                    call.resolve(["started": true])
                } catch {
                    call.reject("The trees could not be shown", "failed")
                }
            }
        }
    }

    @objc func updateNearby(_ call: CAPPluginCall) {
        guard let list = decode(ForestNearbyList.self, "list", call), let session = call.getDouble("session") else {
            call.reject("Invalid list", "invalid")
            return
        }
        DispatchQueue.main.async {
            ForestNearbyController.shared.update(list: list, session: session)
            call.resolve()
        }
    }

    @objc func stopNearby(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.nearbyStops += 1
            ForestNearbyController.shared.stop()
            call.resolve()
        }
    }

    @objc func shareNearby(_ call: CAPPluginCall) {
        guard let list = decode(ForestNearbyList.self, "list", call), let session = call.getDouble("session") else {
            call.reject("Invalid list", "invalid")
            return
        }
        DispatchQueue.main.async {
            ForestNearbyController.shared.share(list: list, session: session)
            call.resolve()
        }
    }

    @objc func setDestination(_ call: CAPPluginCall) {
        guard #available(iOS 16.1, *), ActivityAuthorizationInfo().areActivitiesEnabled else {
            call.reject("Live Activities are off", "disabled")
            return
        }
        guard let destination = decode(ForestDestination.self, "destination", call), let list = decode(ForestNearbyList.self, "list", call) else {
            call.reject("Invalid place", "invalid")
            return
        }
        DispatchQueue.main.async {
            let asked = self.destinationStops
            ForestWalkLocation.shared.requestAuthorization { status in
                if status == .denied || status == .restricted {
                    call.reject("Location is off", "denied")
                    return
                }
                // Kilometres wide: nothing on a card could be measured from it.
                if !ForestWalkLocation.shared.hasPreciseAccuracy {
                    call.reject("Precise Location is off", "precise")
                    return
                }
                if asked != self.destinationStops {
                    call.resolve(["started": false])
                    return
                }
                do {
                    try ForestNearbyController.shared.setDestination(destination, list: list)
                    call.resolve(["started": true])
                } catch {
                    call.reject("The place could not be shown", "failed")
                }
            }
        }
    }

    @objc func clearDestination(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.destinationStops += 1
            ForestNearbyController.shared.clearDestination()
            call.resolve()
        }
    }

    @objc func getNearbyVerified(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            call.resolve(["records": ForestNearbyController.shared.verifiedForClient])
        }
    }

    @objc func ackNearbyVerified(_ call: CAPPluginCall) {
        let ids = (call.getArray("ids") ?? []).compactMap { $0 as? String }
        DispatchQueue.main.async {
            ForestNearbyController.shared.acknowledge(ids: ids)
            call.resolve()
        }
    }

    @objc func getNearbyState(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            if #available(iOS 16.1, *) { ForestNearbyController.shared.noteSwipedAway() }
            call.resolve(ForestNearbyController.shared.stateForClient)
        }
    }

    /// The app's page in iPhone Settings, where a refused or imprecise location is put right.
    @objc func openSettings(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            if let url = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(url) }
            call.resolve()
        }
    }

    private func decodeSnapshot(_ call: CAPPluginCall) -> ForestWalkSnapshot? {
        decode(ForestWalkSnapshot.self, "snapshot", call)
    }

    private func decode<T: Decodable>(_ type: T.Type, _ name: String, _ call: CAPPluginCall) -> T? {
        guard let object = call.getObject(name), JSONSerialization.isValidJSONObject(object),
              let data = try? JSONSerialization.data(withJSONObject: object) else { return nil }
        return try? JSONDecoder().decode(type, from: data)
    }
}
