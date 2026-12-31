import Foundation

// The inputs of the "Around you" widget. Foundation only, so this folder compiles and is tested on Linux.
// Times are milliseconds since 1970, as the app writes them.

/// widget-data.json, built by native/scripts/build-widget-data.js. Picture paths are relative to the folder it sits in.
public struct WidgetData: Codable {
    public struct Town: Codable {
        public var slug: String
        public var name: String
        /// The town's one line under its name, as the app shows it ("Where the Forest fight was won").
        public var tagline: String?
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
        /// A place's other filters, where it matches more than the one it is filed under.
        public var also: [String]?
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
        /// Optional: the coin-paying veteran trees on the route (one coin each).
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
        /// When the first stop was reached.
        public var startedAt: Double?
    }
    /// The place being navigated to in the app.
    public struct Destination: Codable {
        public var name: String
        public var lat: Double
        public var lon: Double
        /// The name of the app's picture for it: icons/<icon>.png.
        public var icon: String
        /// The website path that opens it.
        public var path: String
        /// When it was picked.
        public var at: Double
    }
    public var schema: Int
    public var updatedAt: Double?
    public var filters: [String]?
    public var walksMember: Bool?
    public var visits: [String: Visit]?
    public var activeWalk: ActiveWalk?
    /// Optional: trees this person has already verified (item keys). Those pay nothing, so they show no coins.
    public var verifiedTrees: [String]?
    public var destination: Destination?
    /// The reader's coins and rank (js/widget-state.js widgetWallet). Members only.
    public struct Wallet: Codable {
        public var coins: Int
        public var level: String
        /// The level's coin id: "woodward" (js/community.js COMMUNITY_RANKS).
        public var levelCoin: String?
    }
    public var wallet: Wallet?
}

public struct LocationFix: Codable {
    public var lat: Double
    public var lon: Double
    /// Metres.
    public var accuracy: Double
    public var timestamp: Double

    public init(lat: Double, lon: Double, accuracy: Double, timestamp: Double) {
        self.lat = lat
        self.lon = lon
        self.accuracy = accuracy
        self.timestamp = timestamp
    }
}

public enum LocationAuthorisation: String, Codable {
    /// Allowed, but with Precise Location off: a position only good to a few kilometres.
    case approximate
    case allowed, denied, notDetermined
}

/// The Edit Widget screen. The filters are the app's (`AppState.filters`).
public struct WidgetSettings: Codable {
    public var showWalks: Bool
    public var showGettingHome: Bool

    public init(showWalks: Bool = true, showGettingHome: Bool = true) {
        self.showWalks = showWalks
        self.showGettingHome = showGettingHome
    }
}
