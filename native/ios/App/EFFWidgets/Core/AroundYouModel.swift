import Foundation

// Everything the views draw. Strings are final; views add no logic beyond "draw it if it is there".
// Pictures are paths relative to the widget-data.json folder. Links are eppingforestfinds://open<path>.

public struct AroundYouModel: Codable, Equatable {
    public enum Kind: String, Codable {
        case inTownCheckedIn, inTown, forestAtTree, forestBetween, onWalk, nothingMatches
        case away, farAway, locationOff, noFix, locationOld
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
        /// The "+N" coin chip.
        public var coins: Int?
        /// "Verify"; replaces the chevron.
        public var button: Button?
        public var url: String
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
    /// Top to bottom: header, card (when `cardFirst`), rows, card, walk, badges.
    public struct Large: Codable, Equatable {
        public var header: Header
        public var rows: [Row]
        public var card: Card?
        public var cardFirst: Bool
        public var walk: WalkCard?
        public var badges: Badges?
    }
    public struct Medium: Codable, Equatable {
        public var header: Header
        /// The nearest match. With `walkRow` it is drawn on one line, its `detail` being the walking time alone.
        public var row: Row?
        /// The nearest walk. With one, the header is its title and `label` only.
        public var walkRow: Row? = nil
        /// Set with `walkRow`: opposite the title.
        public var label: String? = nil
    }
    public struct Small: Codable, Equatable {
        public var icon: String
        public var stamp: Stamp?
        public var coins: Int?
        public var title: String
        public var subtitle: String?
        public var walker: Bool
    }
    /// The lock screen rectangle: a caption, a bold line, a last line.
    public struct LockScreen: Codable, Equatable {
        public var caption: String
        public var headline: String
        public var detail: String?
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
}
