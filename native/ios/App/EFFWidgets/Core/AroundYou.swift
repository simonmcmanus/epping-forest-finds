import Foundation

/// Builds the widget's content. `AroundYou.model(...)` is the whole public entry point.
public enum AroundYou {
    // Matching the app.
    /// The widget checks in within 10 m, for places and trees alike; also how near a tree must be to verify it. This is the
    /// app's tree visit rule (js/visit-log.js VISIT_RADIUS_METRES). The app's history is looser for places; the widget is not.
    static let visitRadius = 10.0
    /// A check-in still holds until this far away (the app's tree value, VISIT_LEAVE_METRES).
    static let leaveRadius = 30.0
    /// A fix less accurate than this checks nothing in (the app's tree value, VISIT_MAX_ACCURACY_METRES).
    static let maxAccuracy = 25.0
    /// A verify pays up to 2 (docs/community-points.md: verify plus first check or confirmation).
    static let treeCoins = 2

    // The widget's own.
    /// A recorded visit reads as "checked in" this long (the app's long-stay gap, VISIT_LONG_STAY_MS).
    static let checkInLifetime = 6.0 * 3_600_000
    /// "Verify" is offered only on a fix this fresh: the person may have walked on.
    static let verifyFixAge = 5.0 * 60_000
    /// Older than this the header says "Last seen".
    static let oldFixAge = 30.0 * 60_000
    /// A walk left unfinished longer than this is no longer under way.
    static let walkLifetime = 24.0 * 3_600_000
    /// A destination picked this long ago is forgotten, as on the Watch.
    static let destinationLifetime = 3.0 * 3_600_000
    /// Outside every town and this far from the Forest is "away".
    static let nearForest = 500.0
    static let farAway = 50_000.0
    /// Nothing matching within this: "No pubs or cafés within 500 m".
    static let nothingRadius = 500.0
    /// Rows never list things further than this (stations excepted).
    static let listRadius = 3_000.0
    /// A station in the reader's filters is listed, and counts as something nearby, this far off.
    static let stationRadius = 5_000.0
    /// A place named in the header ("Lopping Hall is 90 m away").
    static let headlineRadius = 500.0
    /// A walk is offered when it starts this close.
    static let walkOfferRadius = 3_000.0
    /// A walk in progress takes over the widget while this close to one of its stops.
    static let onWalkRadius = 2_000.0
    /// Away: a station "with a walk" has one starting within 15 minutes.
    static let stationWalkRadius = 1_250.0
    /// "Direct on the Central line" only with a Central line station this close to the person.
    static let directLineRadius = 1_500.0
    /// The app's default filters (js/filter-state.js), used before it has written any.
    static let defaultFilters = ["trees", "cows", "events", "pubs", "churches", "campsites", "plaques", "parking"]

    public static func model(data: WidgetData, state: AppState?, fix: LocationFix?, authorisation: LocationAuthorisation,
                             settings: WidgetSettings, now: Date, timeZone: TimeZone = .current) -> AroundYouModel {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        let builder = Builder(data: data, state: state, settings: settings, now: (now.timeIntervalSince1970 * 1000).rounded(), calendar: calendar)
        if authorisation == .approximate { return builder.approximateLocation() }
        guard authorisation == .allowed else { return builder.noLocation(off: true) }
        guard let fix = fix else { return builder.noLocation(off: false) }
        return builder.located(fix)
    }

    public static func url(_ path: String) -> String { "eppingforestfinds://open\(path)" }
    /// The app's filters screen.
    public static var filtersURL: String { url("/nearby/filter") }
}
