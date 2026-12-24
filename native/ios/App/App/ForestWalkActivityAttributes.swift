import ActivityKit
import Foundation

/// What the lock screen, Dynamic Island and Apple Watch show (compiled into both the app and the EFFWidgets extension).
/// The app writes the words; the widget only lays them out, so another card can reuse the activity with its own.
@available(iOS 16.1, *)
struct ForestWalkActivityAttributes: ActivityAttributes {
    /// One tree on the nearby-trees card.
    struct NearbyTree: Codable, Hashable {
        var name: String
        var tag: String
        var metres: Int
        /// What a verify of it pays; nil shows no coin.
        var coins: Int?
        /// The person is within 10 m of it.
        var here: Bool
    }

    struct ContentState: Codable, Hashable {
        /// The walk's title.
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
        /// Set (even empty) on the nearby-trees card, which is how that card is told from a walk's.
        var others: [String]? = nil
        /// The nearby-trees card's trees, closest first; optional so a card from an older build still decodes.
        var near: [NearbyTree]? = nil
        /// The Dynamic Island's symbol; a walker when nil.
        var symbol: String? = nil
        /// The Apple Watch card.
        var glance: ForestGlance? = nil
    }

    /// The nearby-trees card's `walkId`; no walk has it.
    static let nearbyId = "nearby-trees"

    var walkId: String
}
