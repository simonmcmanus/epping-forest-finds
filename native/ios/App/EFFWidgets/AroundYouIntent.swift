import AppIntents
import WidgetKit

/// The Edit Widget screen. What is listed follows the app's filters, set in the app (the filters link on the
/// medium and large sizes opens them).
struct AroundYouIntent: WidgetConfigurationIntent {
    static var title: LocalizedStringResource = "Around you"
    static var description = IntentDescription("Lists what your filters in the app show.")

    @Parameter(title: "Walks", default: true) var showWalks: Bool
    @Parameter(title: "Getting home", default: true) var showGettingHome: Bool

    var settings: WidgetSettings {
        WidgetSettings(showWalks: showWalks, showGettingHome: showGettingHome)
    }
}
