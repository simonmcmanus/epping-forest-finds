import AppIntents
import WidgetKit

/// The Edit Widget screen. iOS lists the switches in this order. The filter names are the app's own
/// (js/categories.js; test/widget-project.test.js keeps them in step). Cows and events are live data the
/// widget does not have, and stations are under "Getting home", so those have no switch.
struct AroundYouIntent: WidgetConfigurationIntent {
    static var title: LocalizedStringResource = "Around you"
    static var description = IntentDescription("Choose what this widget lists.")

    @Parameter(title: "Nearby", default: true) var showNearby: Bool
    @Parameter(title: "Right here (stories)", default: false) var showStories: Bool
    @Parameter(title: "Walks", default: true) var showWalks: Bool
    @Parameter(title: "Getting home", default: true) var showGettingHome: Bool

    @Parameter(title: "Same filters as the app", default: true) var useAppFilters: Bool

    // Used when "Same filters as the app" is off. The defaults are the app's (js/filter-state.js).
    @Parameter(title: "Trees", default: true) var trees: Bool
    @Parameter(title: "Ponds & streams", default: false) var pondsStreams: Bool
    @Parameter(title: "Pubs & bars", default: true) var pubs: Bool
    @Parameter(title: "Restaurants", default: false) var restaurants: Bool
    @Parameter(title: "Cafés", default: false) var cafes: Bool
    @Parameter(title: "Shops", default: false) var shops: Bool
    @Parameter(title: "Bus stops", default: false) var bus: Bool
    @Parameter(title: "Car parks", default: true) var parking: Bool
    @Parameter(title: "Historic sites", default: false) var historic: Bool
    @Parameter(title: "Plaques", default: true) var plaques: Bool
    @Parameter(title: "Monuments", default: false) var monuments: Bool
    @Parameter(title: "WWII sites", default: false) var ww2: Bool
    @Parameter(title: "Churches", default: true) var churches: Bool
    @Parameter(title: "Education", default: false) var education: Bool
    @Parameter(title: "Medical sites", default: false) var medicine: Bool
    @Parameter(title: "Campsites", default: true) var campsites: Bool
    @Parameter(title: "Courts", default: false) var courts: Bool
    @Parameter(title: "Gyms", default: false) var gyms: Bool
    @Parameter(title: "Leisure", default: false) var leisure: Bool
    @Parameter(title: "Legends", default: false) var legends: Bool
    @Parameter(title: "Literature", default: false) var literature: Bool
    @Parameter(title: "Film & TV", default: false) var filmTV: Bool
    @Parameter(title: "Art", default: false) var art: Bool

    var settings: WidgetSettings {
        let choices: [(String, Bool)] = [
            ("trees", trees), ("ponds_streams", pondsStreams), ("pubs", pubs), ("restaurants", restaurants),
            ("cafes", cafes), ("shops", shops), ("bus", bus), ("parking", parking), ("historic", historic),
            ("plaques", plaques), ("monuments", monuments), ("ww2", ww2), ("churches", churches),
            ("education", education), ("medicine", medicine), ("campsites", campsites), ("courts", courts),
            ("gyms", gyms), ("leisure", leisure), ("legends", legends), ("literature", literature),
            ("film_tv", filmTV), ("art", art),
        ]
        return WidgetSettings(showNearby: showNearby, showStories: showStories, showWalks: showWalks,
                              showGettingHome: showGettingHome, useAppFilters: useAppFilters,
                              filters: choices.filter { $0.1 }.map { $0.0 })
    }
}
