import CoreLocation

/// The one source of location fixes for features that keep running with the phone locked
/// (spec/spec-native.md "Walk on the lock screen"). Updates run while any listener is registered and stop with the last one.
/// "When In Use" permission only: they must be started while the app is in the foreground, and iOS shows its location indicator.
protocol ForestWalkLocationListener: AnyObject {
    func walkLocation(didUpdate locations: [CLLocation])
}

/// Call on the main thread.
final class ForestWalkLocation: NSObject, CLLocationManagerDelegate {
    static let shared = ForestWalkLocation()

    private var manager: CLLocationManager?
    private var listeners: [ForestWalkLocationListener] = []
    private var waiting: [(CLAuthorizationStatus) -> Void] = []

    /// Calls back with the permission, asking first and waiting for the answer if it has never been given.
    func authorize(_ done: @escaping (CLAuthorizationStatus) -> Void) {
        let manager = self.manager ?? makeManager()
        if manager.authorizationStatus != .notDetermined { done(manager.authorizationStatus); return }
        waiting.append(done)
        manager.requestWhenInUseAuthorization()
    }

    func add(_ listener: ForestWalkLocationListener) {
        if !listeners.contains(where: { $0 === listener }) { listeners.append(listener) }
        start()
    }

    func remove(_ listener: ForestWalkLocationListener) {
        listeners.removeAll { $0 === listener }
        if listeners.isEmpty { manager?.stopUpdatingLocation() }
    }

    private func start() {
        let manager = self.manager ?? makeManager()
        switch manager.authorizationStatus {
        case .notDetermined:
            manager.requestWhenInUseAuthorization()
        case .authorizedWhenInUse, .authorizedAlways:
            // Needs "location" in UIBackgroundModes (Info.plist).
            manager.allowsBackgroundLocationUpdates = true
            manager.showsBackgroundLocationIndicator = true
            manager.startUpdatingLocation()
        default:
            break
        }
    }

    private func makeManager() -> CLLocationManager {
        let manager = CLLocationManager()
        manager.delegate = self
        manager.desiredAccuracy = kCLLocationAccuracyBest
        manager.distanceFilter = kCLDistanceFilterNone
        manager.pausesLocationUpdatesAutomatically = false
        manager.activityType = .fitness
        self.manager = manager
        return manager
    }

    func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        let status = manager.authorizationStatus
        if status == .notDetermined { return }
        if !listeners.isEmpty { start() }
        let answered = waiting
        waiting = []
        answered.forEach { $0(status) }
    }

    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        listeners.forEach { $0.walkLocation(didUpdate: locations) }
    }

    // A fix that cannot be had is not an error to act on: listeners judge how old their last fix is.
    func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {}
}
