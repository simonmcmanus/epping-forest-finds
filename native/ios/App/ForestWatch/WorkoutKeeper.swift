import HealthKit

/// An outdoor-walking workout session, only so the Watch keeps the walk running with the wrist down. Nothing is saved to
/// Health: there is no workout builder.
final class WorkoutKeeper: NSObject, HKWorkoutSessionDelegate {
    private let store = HKHealthStore()
    private var session: HKWorkoutSession?
    /// Health access is asked for at most once per launch, however the question is left.
    private var asked = false

    /// Called on the main queue when running or the refusal changes.
    var onChange: (() -> Void)?
    private(set) var isRunning = false

    var isRefused: Bool {
        !HKHealthStore.isHealthDataAvailable() || store.authorizationStatus(for: HKObjectType.workoutType()) == .sharingDenied
    }

    /// Starts the session, asking for Health access the first time. Call only while the app is on screen.
    func start() {
        guard session == nil, !isRefused else { return }
        if store.authorizationStatus(for: HKObjectType.workoutType()) == .notDetermined {
            guard !asked else { return }
            asked = true
            store.requestAuthorization(toShare: [HKObjectType.workoutType()], read: []) { [weak self] _, _ in
                DispatchQueue.main.async {
                    self?.onChange?()
                }
            }
            return
        }
        let configuration = HKWorkoutConfiguration()
        configuration.activityType = .walking
        configuration.locationType = .outdoor
        guard let next = try? HKWorkoutSession(healthStore: store, configuration: configuration) else { return }
        next.delegate = self
        session = next
        next.startActivity(with: Date())
        isRunning = true
        onChange?()
    }

    func stop() {
        guard let current = session else { return }
        session = nil
        isRunning = false
        current.end()
        onChange?()
    }

    func workoutSession(_ workoutSession: HKWorkoutSession, didChangeTo toState: HKWorkoutSessionState,
                        from fromState: HKWorkoutSessionState, date: Date) {
        // Ended by the system, for example because another workout app started.
        if toState == .ended || toState == .stopped { drop(workoutSession) }
    }

    func workoutSession(_ workoutSession: HKWorkoutSession, didFailWithError error: Error) {
        drop(workoutSession)
    }

    private func drop(_ ended: HKWorkoutSession) {
        DispatchQueue.main.async {
            guard self.session === ended else { return }
            self.session = nil
            self.isRunning = false
            self.onChange?()
        }
    }
}
