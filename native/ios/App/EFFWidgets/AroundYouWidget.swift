import SwiftUI
import WidgetKit

/// "Around you": home screen (small, medium, large) and lock screen (rectangular).
struct AroundYouWidget: Widget {
    static let kind = "AroundYou"

    var body: some WidgetConfiguration {
        AppIntentConfiguration(kind: Self.kind, intent: AroundYouIntent.self, provider: AroundYouProvider()) { entry in
            AroundYouView(entry: entry)
        }
        .configurationDisplayName("Around you")
        .description("Places, trees and walks near you in and around Epping Forest.")
        .supportedFamilies([.systemSmall, .systemMedium, .systemLarge, .accessoryRectangular])
        // The views pad themselves with the app's spacing tokens.
        .contentMarginsDisabled()
    }
}
