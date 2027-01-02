import Foundation

// Everything the views draw. Strings are final; views add no logic beyond "draw it if it is there".
// Pictures are paths relative to the widget-data.json folder. Links are eppingforestfinds://open<path>.

public struct AroundYouModel: Codable, Equatable {
    public enum Kind: String, Codable {
        case inTownCheckedIn, inTown, forestAtTree, forestBetween, onWalk, nothingMatches
        case away, farAway, locationOff, noFix, locationOld, headingTo, approximateLocation
    }
    /// The visit stamp: "3" over "VISITS".
    public struct Stamp: Codable, Equatable {
        public var count: String
        public var label: String
    }
    public struct Header: Codable, Equatable {
        public var icon: String
        public var title: String
        public var subtitle: String?
        /// Bold green (a check-in or the walk's progress). The tick is part of the string.
        public var subtitleStrong: Bool
        public var asOf: String?
        public var stamp: Stamp?
        public var chevron: Bool
        public var url: String
    }
    public struct Button: Codable, Equatable {
        public var title: String
        public var url: String
    }
    public struct Row: Codable, Equatable {
        public var icon: String
        public var title: String
        public var detail: String
        /// Draw the walking figure after `detail`.
        public var walker: Bool
        /// A verify here earns a coin. No number: how many depends on who else has checked, which the widget cannot know.
        public var coin: Bool
        /// "Verify"; replaces the chevron.
        public var button: Button?
        public var url: String
        /// `detail` is a story, shown whole: cutting it could drop the words that say it is only a legend.
        public var whole: Bool = false
    }
    /// The dashed card.
    public struct Card: Codable, Equatable {
        public var title: String
        public var text: String
        public var button: Button?
    }
    public struct Stop: Codable, Equatable {
        /// "1", "2"… or "✓" once reached.
        public var mark: String
        public var name: String
        public var reached: Bool
    }
    public struct WalkCard: Codable, Equatable {
        /// Nil on the walk in progress.
        public var badge: String?
        public var title: String
        public var detail: String
        public var walker: Bool
        public var coins: Int?
        public var button: Button
        /// At most three.
        public var stops: [Stop]
        public var url: String
    }
    public struct TownBadge: Codable, Equatable {
        public var icon: String
        public var name: String
        public var visited: Bool
    }
    public struct Badges: Codable, Equatable {
        /// At most six, visited first.
        public var towns: [TownBadge]
        /// "2 of 9" and "towns", on two lines.
        public var count: String
        public var caption: String
    }
    /// One segment of a walk's progress bar.
    public enum Progress: String, Codable {
        case done, next, todo
    }
    /// Where to go: a place picked in the app, or the next stop of the walk under way. It replaces the header; the
    /// size's own rows follow it as "also near".
    public struct Guide: Codable, Equatable {
        /// "Heading to", or the walk's title. Cut short if it must be; `suffix` (the time) never is.
        public var caption: String
        public var suffix: String
        /// Progress text without the update time, when the widget puts that time in its footer.
        public var footerSuffix: String? = nil
        public var icon: String
        public var name: String
        /// Distance and walking time, drawn with the walking figure.
        public var detail: String
        /// Draw the walking figure after `detail`: not once there.
        public var walker: Bool = true
        /// On a walk: a segment for each stop.
        public var progress: [Progress]?
        public var button: Button?
        /// Draw the button filled.
        public var solid: Bool
        public var url: String
    }
    /// Top to bottom: header, card (when `cardFirst`), rows, card, walk, badges. With `guide`: the guide, then rows.
    public struct Large: Codable, Equatable {
        public var header: Header
        public var rows: [Row]
        public var card: Card?
        public var cardFirst: Bool
        public var walk: WalkCard?
        public var badges: Badges?
        /// Draw each row on one line.
        public var compact: Bool = false
        public var guide: Guide? = nil
        /// The title of the rows as a list of nearby places, with the filters icon on its line. Nil where the rows are
        /// something else (away, far away, no location): the icon then stays at the end of the header row.
        public var listHeading: String? = nil
    }
    public struct Medium: Codable, Equatable {
        public var header: Header
        /// The one row under the header, or under `guide`.
        public var row: Row?
        /// The nearby list, one line each, at most three. With it the header is its title and `time` on one line.
        public var rows: [Row] = []
        public var time: String? = nil
        /// Opposite the title of the list: a check-in.
        public var label: String? = nil
        public var guide: Guide? = nil
    }
    public struct Small: Codable, Equatable {
        public var icon: String
        public var stamp: Stamp?
        public var coin: Bool
        public var title: String
        public var subtitle: String?
        public var walker: Bool
        /// Above the title: what the widget is doing, and the time of the distance.
        public var caption: String? = nil
        /// The simplified, location-first home-screen presentation. Old serialized entries can omit it.
        public var hero: Hero? = nil

        public struct Hero: Codable, Equatable {
            /// The member's level coin (or generic coin), otherwise the current town's badge.
            public var icon: String
            public var title: String
            public var caption: String?
            public var detail: String?
        }
    }
    /// The lock screen rectangle: a caption, a bold line, a last line and an optional arrival picture.
    public struct LockScreen: Codable, Equatable {
        public var caption: String
        public var headline: String
        public var detail: String?
        public var icon: String? = nil
    }

    public var kind: Kind
    public var signedIn: Bool
    /// Where a tap outside any link goes (and the whole of the small and lock screen widgets).
    public var url: String
    public var large: Large
    public var medium: Medium
    public var small: Small
    public var lockScreen: LockScreen
    /// When the timeline should ask again, in ms.
    public var nextRefresh: Double
    /// The reader's coins and level, at the top of the widget in every state. Nil when signed out.
    public var wallet: Wallet? = nil

    public struct Wallet: Codable, Equatable {
        public var coins: Int
        /// The rank's name: "Woodward".
        public var level: String
        /// The rank's coin picture: icons/level-<id>.png.
        public var levelIcon: String?
    }
}
