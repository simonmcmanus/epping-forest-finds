import Foundation

// The inputs of the "Around you" widget. Foundation only, so this folder compiles and is tested on Linux.
// Times are milliseconds since 1970, as the app writes them.

/// widget-data.json, built by native/scripts/build-widget-data.js. Picture paths are relative to the folder it sits in.
public struct WidgetData: Codable {
    public struct Town: Codable {
        public var slug: String
        public var name: String
        /// Rings of [lon, lat].
        public var polygons: [[[Double]]]
        public var badge: String
    }
    public struct Area: Codable {
        public var polygons: [[[Double]]]
    }
    public struct Item: Codable {
        /// The visit-history key: "id:…", "ll:…" or "tree:…".
        public var key: String
        /// "tree" or "place".
        public var kind: String
        public var name: String
        public var lat: Double
        public var lon: Double
        public var filter: String
        public var icon: String
        public var path: String
        public var story: String?
        /// A veteran tree's tag number.
        public var tag: Int?
        public var station: Bool?
        /// A station's line names. Without it the widget never claims a line.
        public var line: String?
    }
    public struct Point: Codable {
        public var name: String
        public var lat: Double
        public var lon: Double
        /// On a checkpoint: its tree's item key.
        public var key: String?
    }
    public struct Walk: Codable {
        public var id: String
        public var title: String
        public var town: String?
        public var km: Double
        public var minutes: Int
        public var coins: Int
        public var badge: String
        public var path: String
        public var stops: [Point]
        /// Optional: the coin-paying veteran trees on the route (one coin each). Without it no "on your route" row is drawn.
        public var checkpoints: [Point]?
    }
    public var schema: Int
    public var towns: [Town]
    public var forest: Area
    /// Places only as the file has them; `AroundYou.loadData` adds the trees near the person.
    public var items: [Item]
    public var walks: [Walk]
    /// The tree tiles that exist, as "<latIdx>_<lonIdx>".
    public var treeCells: [String]?
    /// Town slug to the record numbers of its trees, to count visited towns without reading every tree.
    public var treeTowns: [String: [Int]]?
}

/// What the app last wrote for the widget. Absent until the app has run.
public struct AppState: Codable {
    public struct Visit: Codable {
        public var count: Int
        public var lastAt: Double?
    }
    public struct ActiveWalk: Codable {
        public var id: String
        /// Zero-based stop indexes.
        public var reached: [Int]
    }
    public var schema: Int
    public var updatedAt: Double?
    public var filters: [String]?
    public var walksMember: Bool?
    public var visits: [String: Visit]?
    public var activeWalk: ActiveWalk?
    /// Optional: trees this person has already verified (item keys). Those pay nothing, so they show no coins.
    public var verifiedTrees: [String]?
}

public struct LocationFix: Codable {
    public var lat: Double
    public var lon: Double
    /// Metres.
    public var accuracy: Double
    public var timestamp: Double
    /// Optional: the reverse-geocoded area ("City of London"), shown when away from the Forest.
    public var areaName: String?

    public init(lat: Double, lon: Double, accuracy: Double, timestamp: Double, areaName: String? = nil) {
        self.lat = lat
        self.lon = lon
        self.accuracy = accuracy
        self.timestamp = timestamp
        self.areaName = areaName
    }
}

public enum LocationAuthorisation: String, Codable {
    case allowed, denied, notDetermined
}

/// The Edit Widget screen.
public struct WidgetSettings: Codable {
    public var showNearby: Bool
    /// "Right here (stories)".
    public var showStories: Bool
    public var showWalks: Bool
    public var showGettingHome: Bool
    /// "Same filters as the app". When false, `filters` is used.
    public var useAppFilters: Bool
    public var filters: [String]

    public init(showNearby: Bool = true, showStories: Bool = false, showWalks: Bool = true, showGettingHome: Bool = true,
                useAppFilters: Bool = true, filters: [String] = []) {
        self.showNearby = showNearby
        self.showStories = showStories
        self.showWalks = showWalks
        self.showGettingHome = showGettingHome
        self.useAppFilters = useAppFilters
        self.filters = filters
    }
}
