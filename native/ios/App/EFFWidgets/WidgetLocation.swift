import CoreLocation

/// One location reading for a timeline reload. It never asks for permission: the app does that, and
/// iOS asks whether the widget may share it (NSWidgetWantsLocation).
@MainActor
final class WidgetLocation: NSObject, CLLocationManagerDelegate {
    /// Made on the main thread, whose run loop delivers the delegate calls.
    private let manager = CLLocationManager()
    private var continuation: CheckedContinuation<CLLocation?, Never>?

    override init() {
        super.init()
        manager.delegate = self
        manager.desiredAccuracy = kCLLocationAccuracyNearestTenMeters
    }

    var authorisation: LocationAuthorisation {
        switch manager.authorizationStatus {
        case .notDetermined:
            return .notDetermined
        case .authorizedAlways, .authorizedWhenInUse:
            guard manager.isAuthorizedForWidgetUpdates else { return .denied }
            return manager.accuracyAuthorization == .reducedAccuracy ? .approximate : .allowed
        default:
            return .denied
        }
    }

    /// A new reading, or the system's cached one if none arrives in time.
    func read(timeout seconds: Double = 8) async -> CLLocation? {
        let fresh: CLLocation? = await withCheckedContinuation { continuation in
            self.continuation = continuation
            manager.requestLocation()
            Task { @MainActor in
                try? await Task.sleep(nanoseconds: UInt64(seconds * 1_000_000_000))
                self.finish(nil)
            }
        }
        return fresh ?? manager.location
    }

    private func finish(_ location: CLLocation?) {
        continuation?.resume(returning: location)
        continuation = nil
    }

    nonisolated func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        let latest = locations.last
        Task { @MainActor in self.finish(latest) }
    }

    nonisolated func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        Task { @MainActor in self.finish(nil) }
    }
}
