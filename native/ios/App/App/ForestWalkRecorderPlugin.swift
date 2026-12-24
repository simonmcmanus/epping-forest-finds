import Capacitor
import CoreLocation
import HealthKit

/// Records a walk the person starts and, when they ask, saves it to Apple Health
/// (spec/spec-native.md "Recording a walk for Apple Health").
///
/// The walk is held in memory only: nothing is written to a file or sent anywhere, so it is lost
/// if iOS ends the app. Health is written to, never read. All state is touched on the main thread.
@objc(ForestWalkRecorderPlugin)
public class ForestWalkRecorderPlugin: CAPPlugin, CAPBridgedPlugin, ForestWalkLocationListener {
    public let identifier = "ForestWalkRecorderPlugin"
    public let jsName = "ForestWalkRecorder"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "available", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "start", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "status", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "finish", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "save", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "discard", returnType: CAPPluginReturnPromise),
    ]

    private enum State: String {
        case idle, recording, finished, saved
    }

    private enum SaveResult {
        case saved(route: Bool)
        case failed(reason: String)

        var data: JSObject {
            switch self {
            case .saved(let route): return ["saved": true, "route": route]
            case .failed(let reason): return ["saved": false, "reason": reason]
            }
        }
    }

    // A fix wider than this (metres) is not used.
    private static let worstAccuracy: CLLocationAccuracy = 50
    // Movement is counted once it is further than the fix's own uncertainty, and at least this far.
    private static let minimumStep: CLLocationDistance = 5
    // Below this reported speed (m/s) the walker is standing still and the fix is only drifting.
    private static let stillSpeed: CLLocationSpeed = 0.3
    // A step faster than this (m/s) is a GPS jump, not walking.
    private static let fastestStep: CLLocationSpeed = 12

    private var state = State.idle
    private var walkId = ""
    private var walkTitle = ""
    private var startDate: Date?
    private var endDate: Date?
    private var distance: CLLocationDistance = 0
    private var points: [CLLocation] = []
    private var savedRoute = false
    // Waiting for the location prompt to be answered.
    private var starting = false
    // Changes whenever the walk held here is replaced or dropped, so a late callback can tell.
    private var generation = 0
    // Calls waiting for the save in progress; empty when none is.
    private var saveCalls: [CAPPluginCall] = []

    private lazy var healthStore = HKHealthStore()

    @objc func available(_ call: CAPPluginCall) {
        call.resolve(["available": HKHealthStore.isHealthDataAvailable()])
    }

    @objc func start(_ call: CAPPluginCall) {
        guard let id = call.getString("walkId"), !id.isEmpty else {
            call.resolve(["started": false])
            return
        }
        let title = call.getString("title") ?? ""
        DispatchQueue.main.async {
            if self.state == .recording {
                // Asking again for the walk under way is fine; another walk never replaces it.
                call.resolve(["started": self.walkId == id])
                return
            }
            guard !self.starting, self.saveCalls.isEmpty else {
                call.resolve(["started": false])
                return
            }
            self.starting = true
            let mine = self.generation
            ForestWalkLocation.shared.requestAuthorization { status in
                self.starting = false
                guard mine == self.generation else {
                    call.resolve(["started": false])
                    return
                }
                let allowed = status == .authorizedWhenInUse || status == .authorizedAlways
                // With "Precise Location" off no fix would ever be usable.
                guard allowed, ForestWalkLocation.shared.hasPreciseAccuracy else {
                    call.resolve(["started": false, "reason": "location"])
                    return
                }
                self.reset()
                self.walkId = id
                self.walkTitle = title
                self.startDate = Date()
                self.state = .recording
                ForestWalkLocation.shared.add(self)
                call.resolve(["started": true])
            }
        }
    }

    @objc func status(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            call.resolve(self.snapshot())
        }
    }

    @objc func finish(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            if self.state == .recording {
                ForestWalkLocation.shared.remove(self)
                self.endDate = Date()
                self.state = .finished
            } else if self.starting {
                // Finished before the location prompt was answered: do not start after all.
                self.generation += 1
            }
            call.resolve(self.snapshot())
        }
    }

    @objc func discard(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.reset()
            call.resolve(self.snapshot())
        }
    }

    @objc func save(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            if self.state == .saved {
                call.resolve(SaveResult.saved(route: self.savedRoute).data)
                return
            }
            // A second call while saving shares the first one's answer.
            if !self.saveCalls.isEmpty {
                self.saveCalls.append(call)
                return
            }
            guard self.state == .finished, let start = self.startDate, let end = self.endDate else {
                call.resolve(SaveResult.failed(reason: "failed").data)
                return
            }
            guard HKHealthStore.isHealthDataAvailable() else {
                call.resolve(SaveResult.failed(reason: "unavailable").data)
                return
            }
            self.saveCalls = [call]
            let mine = self.generation
            self.writeWorkout(start: start, end: end, distance: self.distance, points: self.points) { result in
                DispatchQueue.main.async {
                    // A walk discarded meanwhile is not brought back.
                    if case .saved(let route) = result, mine == self.generation {
                        self.state = .saved
                        self.savedRoute = route
                        self.points = []
                    }
                    let calls = self.saveCalls
                    self.saveCalls = []
                    calls.forEach { $0.resolve(result.data) }
                }
            }
        }
    }

    // MARK: - Recording

    func walkLocation(didUpdate locations: [CLLocation]) {
        guard state == .recording, let start = startDate else { return }
        for location in locations {
            let accuracy = location.horizontalAccuracy
            // Negative is invalid; a timestamp before the start is a cached, stale fix.
            guard accuracy >= 0, accuracy <= Self.worstAccuracy, location.timestamp >= start else { continue }
            guard let last = points.last else {
                points.append(location)
                continue
            }
            let elapsed = location.timestamp.timeIntervalSince(last.timestamp)
            // speed is negative when Core Location does not know it.
            let still = location.speed >= 0 && location.speed < Self.stillSpeed
            let step = location.distance(from: last)
            guard elapsed > 0, !still,
                  step >= max(Self.minimumStep, accuracy),
                  step / elapsed <= Self.fastestStep else { continue }
            distance += step
            points.append(location)
        }
    }

    private func reset() {
        ForestWalkLocation.shared.remove(self)
        generation += 1
        state = .idle
        walkId = ""
        walkTitle = ""
        startDate = nil
        endDate = nil
        distance = 0
        points = []
        savedRoute = false
    }

    private func snapshot() -> JSObject {
        var duration: TimeInterval = 0
        if let start = startDate {
            duration = max(0, (endDate ?? Date()).timeIntervalSince(start))
        }
        return [
            "state": state.rawValue,
            "walkId": walkId,
            "title": walkTitle,
            "distanceMetres": distance,
            "durationSeconds": duration,
        ]
    }

    // MARK: - Apple Health

    /// Asks to write (and only write), then saves an outdoor walking workout. `completion` may
    /// run on any thread.
    private func writeWorkout(start: Date, end: Date, distance: CLLocationDistance, points: [CLLocation],
                              completion: @escaping (SaveResult) -> Void) {
        guard let distanceType = HKObjectType.quantityType(forIdentifier: .distanceWalkingRunning) else {
            completion(.failed(reason: "unavailable"))
            return
        }
        let store = healthStore
        let workoutType = HKObjectType.workoutType()
        let routeType = HKSeriesType.workoutRoute()
        let share: Set<HKSampleType> = [workoutType, routeType, distanceType]
        store.requestAuthorization(toShare: share, read: nil) { success, _ in
            guard success else {
                completion(.failed(reason: "failed"))
                return
            }
            switch store.authorizationStatus(for: workoutType) {
            case .sharingAuthorized:
                break
            case .sharingDenied:
                completion(.failed(reason: "denied"))
                return
            default:
                // The sheet was closed without an answer: trying again asks again.
                completion(.failed(reason: "failed"))
                return
            }
            // Distance and route can be refused on their own; the workout is saved without them.
            let writeDistance = distance > 0 && store.authorizationStatus(for: distanceType) == .sharingAuthorized
            let writeRoute = points.count > 1 && store.authorizationStatus(for: routeType) == .sharingAuthorized

            let configuration = HKWorkoutConfiguration()
            configuration.activityType = .walking
            configuration.locationType = .outdoor
            let builder = HKWorkoutBuilder(healthStore: store, configuration: configuration, device: .local())
            let fail = {
                builder.discardWorkout()
                completion(.failed(reason: "failed"))
            }
            let finish = {
                builder.endCollection(withEnd: end) { ended, _ in
                    guard ended else { return fail() }
                    builder.finishWorkout { workout, _ in
                        guard let workout = workout else { return fail() }
                        guard writeRoute else {
                            completion(.saved(route: false))
                            return
                        }
                        // The workout is in Health now: a route failure must not invite a retry
                        // that would save the walk twice.
                        let routeBuilder = HKWorkoutRouteBuilder(healthStore: store, device: .local())
                        routeBuilder.insertRouteData(points) { inserted, _ in
                            guard inserted else {
                                completion(.saved(route: false))
                                return
                            }
                            routeBuilder.finishRoute(with: workout, metadata: nil) { route, _ in
                                completion(.saved(route: route != nil))
                            }
                        }
                    }
                }
            }
            builder.beginCollection(withStart: start) { began, _ in
                guard began else { return fail() }
                guard writeDistance else { return finish() }
                let sample = HKQuantitySample(type: distanceType,
                                              quantity: HKQuantity(unit: .meter(), doubleValue: distance),
                                              start: start, end: end)
                builder.add([sample]) { added, _ in
                    guard added else { return fail() }
                    finish()
                }
            }
        }
    }
}
