import ActivityKit
import Foundation

/// What the lock screen, Dynamic Island and Apple Watch show (compiled into both the app and the EFFWidgets extension).
/// The app writes the words; the widget only lays them out, so another card can reuse the activity with its own.
@available(iOS 16.1, *)
struct ForestWalkActivityAttributes: ActivityAttributes {
    /// One line of the nearby card: a tree, a place or a walk.
    struct NearbyItem: Codable, Hashable {
        var name: String
        /// A tree's tag number.
        var tag: String? = nil
        var metres: Int
        /// What a verify of a tree pays; nil shows no coin.
        var coins: Int? = nil
        /// The person is within 10 m of a tree.
        var here = false
        /// The picture's name in the widget's data (icons/<icon>.png); nil for a tree.
        var icon: String? = nil
        /// What `coins` says is a guess: draw the coin with no number.
        var unsure: Bool? = nil

        /// The number to draw beside the coin, when it is known.
        var shownCoins: Int? { unsure == true ? nil : coins }
        /// The same for words, which say "a coin" for a guess.
        var wordedCoins: Int? { unsure == true ? coins.map { _ in 1 } : coins }
    }

    struct ContentState: Codable, Hashable {
        /// The walk's title; on the nearby card, the town the person is in, or "Nearby".
        var title: String
        /// The large line: the next stop, or what just happened.
        var headline: String
        /// The line under it: distance, time and position.
        var detail: String
        /// "Checked in at <name>", when there is one.
        var caption: String?
        /// "1 of 3"; nil hides the coin.
        var coins: String?
        /// Distance alone, for the Dynamic Island; nil while there is no good fix.
        var distance: String?
        /// "Stop i of n".
        var position: String
        /// One segment per item in journey order: reached or not.
        var bars: [Bool]
        /// The segment being walked to.
        var current: Int?
        var linkTitle: String?
        var linkURL: URL?
        /// Where tapping the card opens the app.
        var url: URL?
        /// Shown opposite the title: when the card stops.
        var trailing: String? = nil
        /// Set (even empty) on the nearby card, which is how that card is told from a walk's.
        var others: [String]? = nil
        /// The nearby card's finds: the closest, then at most one more; optional so a card from an older build still decodes.
        var near: [NearbyItem]? = nil
        /// The nearby card's walk row: the walk that starts closest.
        var walk: NearbyItem? = nil
        /// The Dynamic Island's symbol; a walker when nil.
        var symbol: String? = nil
        /// The Apple Watch card.
        var glance: ForestGlance? = nil
        /// The nearby card's Verify button: the tree's `#tree=` key. Nil for the plain link.
        var verifyKey: String? = nil
        /// The nearby card is saying a tree has just been verified.
        var verified: Bool? = nil
        /// The nearby card's town badge, by its name in the widget data; nil outside every town.
        var townIcon: String? = nil
        /// Set when nothing matching the filters is within reach: their pictures, over `headline`.
        var empty: [String]? = nil
        /// What is told about the place just checked in at, or the tree being stood at; optional so older content still decodes.
        var story: String? = nil
        /// Set on a picked place's card, which is how that card is told from the others: its button, "Stop" or "Done".
        var pill: String? = nil
        /// The closest find that is not where the walk or picked place already points.
        var also: NearbyItem? = nil
    }

    /// The nearby card's `walkId`; no walk has it.
    static let nearbyId = "nearby-trees"

    var walkId: String
}
