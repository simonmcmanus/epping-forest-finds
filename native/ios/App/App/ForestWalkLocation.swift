import CoreLocation

/// Something that wants the walker's positions while a walk is under way.
protocol ForestWalkLocationListener: AnyObject {
    func walkLocation(didUpdate locations: [CLLocation])
    /// Permission or Precise Location changed: see `trouble`.
    func walkLocationAccessChanged()
}

extension ForestWalkLocationListener {
    func walkLocationAccessChanged() {}
}

/// The one location stream for walk features (spec/spec-native.md "Recording a walk for Apple Health").
///
/// Updates run only while at least one listener is registered, and carry on with the screen locked
/// (the `location` background mode, with the system's location indicator showing). It asks for
/// When In Use permission only, never Always.
///
/// Main thread only, which is also where the manager delivers its callbacks.
final class ForestWalkLocation: NSObject, CLLocationManagerDelegate {
    static let shared = ForestWalkLocation()

    private let listeners = NSHashTable<AnyObject>.weakObjects()
    private var authorizationWaiters: [(CLAuthorizationStatus) -> Void] = []
    private var updating = false

    private lazy var manager: CLLocationManager = {
        let manager = CLLocationManager()
        manager.delegate = self
        manager.desiredAccuracy = kCLLocationAccuracyBest
        manager.activityType = .fitness
        manager.pausesLocationUpdatesAutomatically = false
        return manager
    }()

    var authorizationStatus: CLAuthorizationStatus {
        manager.authorizationStatus
    }

    /// False when the person has turned "Precise Location" off: fixes are then kilometres wide.
    var hasPreciseAccuracy: Bool {
        manager.accuracyAuthorization == .fullAccuracy
    }

    /// What a card says when it can no longer follow the person; nil while it can, or before there is an answer.
    var trouble: String? {
        let status = manager.authorizationStatus
        guard status != .notDetermined else { return nil }
        return ForestGuide.locationTrouble(allowed: status == .authorizedWhenInUse || status == .authorizedAlways,
                                           precise: hasPreciseAccuracy)
    }

    /// Calls back with the permission status, first putting up the system prompt if it has never
    /// been answered.
    func requestAuthorization(_ completion: @escaping (CLAuthorizationStatus) -> Void) {
        let status = manager.authorizationStatus
        guard status == .notDetermined else {
            completion(status)
            return
        }
        authorizationWaiters.append(completion)
        manager.requestWhenInUseAuthorization()
    }

    func add(_ listener: ForestWalkLocationListener) {
        dispatchPrecondition(condition: .onQueue(.main))
        listeners.add(listener)
        if manager.authorizationStatus == .notDetermined {
            manager.requestWhenInUseAuthorization()
        }
        refresh()
    }

    func remove(_ listener: ForestWalkLocationListener) {
        dispatchPrecondition(condition: .onQueue(.main))
        listeners.remove(listener)
        refresh()
    }

    /// Starts or stops the manager to match who is listening and what is allowed.
    private func refresh() {
        let status = manager.authorizationStatus
        let allowed = status == .authorizedWhenInUse || status == .authorizedAlways
        let wanted = allowed && !listeners.allObjects.isEmpty
        guard wanted != updating else { return }
        updating = wanted
        if wanted {
            // Needs the `location` entry in UIBackgroundModes (Info.plist).
            manager.allowsBackgroundLocationUpdates = true
            manager.showsBackgroundLocationIndicator = true
            manager.startUpdatingLocation()
        } else {
            manager.stopUpdatingLocation()
            manager.allowsBackgroundLocationUpdates = false
        }
    }

    func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        let status = manager.authorizationStatus
        // Also called when the manager is created, before there is any answer.
        guard status != .notDetermined else { return }
        let waiters = authorizationWaiters
        authorizationWaiters = []
        waiters.forEach { $0(status) }
        refresh()
        for case let listener as ForestWalkLocationListener in listeners.allObjects {
            listener.walkLocationAccessChanged()
        }
    }

    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        for case let listener as ForestWalkLocationListener in listeners.allObjects {
            listener.walkLocation(didUpdate: locations)
        }
    }

    /// A lost signal is temporary and Core Location keeps trying; a withdrawn permission arrives
    /// through `locationManagerDidChangeAuthorization`.
    func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {}
}
