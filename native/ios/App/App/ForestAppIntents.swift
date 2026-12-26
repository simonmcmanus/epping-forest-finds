import AppIntents

/// Siri, Shortcuts and Action button actions (spec/spec-native.md "Siri, Shortcuts and Spotlight"). Each opens the app on a
/// screen through ForestOpenLink; the web app does the rest.

@available(iOS 16.0, *)
struct WalkEntity: AppEntity {
    static var typeDisplayRepresentation: TypeDisplayRepresentation = "Walk"
    static var defaultQuery = WalkQuery()

    let id: String
    let name: String
    let detail: String
    let synonyms: [String]

    init(_ walk: ForestSavedWalk) {
        id = walk.id
        name = walk.title
        detail = walk.subtitle
        synonyms = walk.synonyms
    }

    var displayRepresentation: DisplayRepresentation {
        if #available(iOS 17.0, *) {
            return DisplayRepresentation(
                title: "\(name)",
                subtitle: "\(detail)",
                image: nil,
                synonyms: synonyms.map { LocalizedStringResource(stringLiteral: $0) }
            )
        }
        return DisplayRepresentation(title: "\(name)", subtitle: "\(detail)")
    }
}

@available(iOS 16.0, *)
struct WalkQuery: EntityStringQuery {
    func entities(for identifiers: [String]) async throws -> [WalkEntity] {
        ForestWalkStore.walks.filter { identifiers.contains($0.id) }.map(WalkEntity.init)
    }

    func entities(matching string: String) async throws -> [WalkEntity] {
        ForestWalkStore.walks.filter { walk in
            ([walk.title] + walk.synonyms).contains { name in
                name.localizedCaseInsensitiveContains(string) || string.localizedCaseInsensitiveContains(name)
            }
        }.map(WalkEntity.init)
    }

    func suggestedEntities() async throws -> [WalkEntity] {
        ForestWalkStore.walks.map(WalkEntity.init)
    }
}

/// "Open Epping Forest Finds": the app on Nearby, through the same open link as the others.
@available(iOS 16.0, *)
struct OpenForestIntent: AppIntent {
    static var title: LocalizedStringResource = "Open Epping Forest Finds"
    static var openAppWhenRun: Bool = true

    @MainActor
    func perform() async throws -> some IntentResult {
        ForestOpenLink.open("/nearby")
        return .result()
    }
}

@available(iOS 16.0, *)
struct CategoryEntity: AppEntity {
    static var typeDisplayRepresentation: TypeDisplayRepresentation = "Category"
    static var defaultQuery = CategoryQuery()

    /// The website path that shows it.
    let id: String
    let name: String
    let synonyms: [String]

    init(_ category: ForestSavedCategory) {
        id = category.id
        name = category.title
        synonyms = category.synonyms
    }

    var displayRepresentation: DisplayRepresentation {
        if #available(iOS 17.0, *) {
            return DisplayRepresentation(
                title: "\(name)",
                subtitle: nil,
                image: nil,
                synonyms: synonyms.map { LocalizedStringResource(stringLiteral: $0) }
            )
        }
        return DisplayRepresentation(title: "\(name)")
    }
}

@available(iOS 16.0, *)
struct CategoryQuery: EntityStringQuery {
    func entities(for identifiers: [String]) async throws -> [CategoryEntity] {
        ForestCategoryStore.categories.filter { identifiers.contains($0.id) }.map(CategoryEntity.init)
    }

    /// An exact name or synonym wins, so "oak trees" is not also every tree.
    func entities(matching string: String) async throws -> [CategoryEntity] {
        let all = ForestCategoryStore.categories
        let exact = all.filter { category in
            ([category.title] + category.synonyms).contains { $0.localizedCaseInsensitiveCompare(string) == .orderedSame }
        }
        if !exact.isEmpty { return exact.map(CategoryEntity.init) }
        return all.filter { category in
            ([category.title] + category.synonyms).contains { $0.localizedCaseInsensitiveContains(string) }
        }.map(CategoryEntity.init)
    }

    func suggestedEntities() async throws -> [CategoryEntity] {
        ForestCategoryStore.categories.map(CategoryEntity.init)
    }
}

@available(iOS 16.0, *)
struct ShowCategoryIntent: AppIntent {
    static var title: LocalizedStringResource = "Show a category"
    static var openAppWhenRun: Bool = true

    @Parameter(title: "Category", requestValueDialog: "What shall I show?")
    var category: CategoryEntity?

    static var parameterSummary: some ParameterSummary {
        Summary("Show \(\.$category)")
    }

    @MainActor
    func perform() async throws -> some IntentResult {
        // Nothing saved yet (the app has not finished a first load): just open the app's Nearby screen.
        if ForestCategoryStore.categories.isEmpty {
            ForestOpenLink.open("/nearby")
            return .result()
        }
        guard let category = category else { throw $category.needsValueError("What shall I show?") }
        ForestOpenLink.open(category.id)
        return .result()
    }
}

@available(iOS 16.0, *)
struct NearestCategoryIntent: AppIntent {
    static var title: LocalizedStringResource = "Find the nearest"
    static var openAppWhenRun: Bool = true

    @Parameter(title: "Category", requestValueDialog: "The nearest what?")
    var category: CategoryEntity?

    static var parameterSummary: some ParameterSummary {
        Summary("Find the nearest \(\.$category)")
    }

    @MainActor
    func perform() async throws -> some IntentResult {
        // Nothing saved yet: the nearest of anything.
        var path = "/nearby?nearest=1"
        if !ForestCategoryStore.categories.isEmpty {
            guard let category = category else { throw $category.needsValueError("The nearest what?") }
            path = category.id + (category.id.contains("?") ? "&" : "?") + "nearest=1"
        }
        ForestOpenLink.open(path)
        return .result()
    }
}

@available(iOS 16.0, *)
struct NearestFindIntent: AppIntent {
    static var title: LocalizedStringResource = "Nearest find"
    static var openAppWhenRun: Bool = true

    @MainActor
    func perform() async throws -> some IntentResult {
        ForestOpenLink.open("/nearby?nearest=1")
        return .result()
    }
}

@available(iOS 16.0, *)
struct StartWalkIntent: AppIntent {
    static var title: LocalizedStringResource = "Start a walk"
    static var openAppWhenRun: Bool = true

    /// Optional so that with no walks saved the answer is why, not a question with nothing to choose from.
    @Parameter(title: "Walk", requestValueDialog: "Which walk?")
    var walk: WalkEntity?

    static var parameterSummary: some ParameterSummary {
        Summary("Start \(\.$walk)")
    }

    @MainActor
    func perform() async throws -> some IntentResult & ProvidesDialog {
        if ForestWalkStore.walks.isEmpty {
            return .result(dialog: "Walks aren't turned on for you yet.")
        }
        guard let walk = walk else { throw $walk.needsValueError("Which walk?") }
        let path = walk.id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? walk.id
        ForestOpenLink.open("/walks/\(path)?start=1")
        let name = walk.name.hasPrefix("The ") ? String(walk.name.dropFirst(4)) : walk.name
        return .result(dialog: "Starting the \(name).")
    }
}

@available(iOS 16.0, *)
struct SearchForestIntent: AppIntent {
    static var title: LocalizedStringResource = "Search the forest"
    static var openAppWhenRun: Bool = true

    /// Siri cannot take free words inside a phrase, so it asks for them.
    @Parameter(title: "Search for", requestValueDialog: "What should I search for?")
    var query: String?

    static var parameterSummary: some ParameterSummary {
        Summary("Search for \(\.$query)")
    }

    @MainActor
    func perform() async throws -> some IntentResult {
        guard let query = query else { throw $query.needsValueError("What should I search for?") }
        ForestOpenLink.search(query)
        return .result()
    }
}

@available(iOS 16.0, *)
struct PlaceEntity: AppEntity {
    static var typeDisplayRepresentation: TypeDisplayRepresentation = "Place"
    static var defaultQuery = PlaceQuery()

    /// The website path that shows it.
    let id: String
    let name: String
    let detail: String

    init(_ place: ForestSavedPlace) {
        id = place.id
        name = place.title
        detail = place.subtitle
    }

    var displayRepresentation: DisplayRepresentation {
        DisplayRepresentation(title: "\(name)", subtitle: "\(detail)")
    }
}

@available(iOS 16.0, *)
struct PlaceQuery: EntityStringQuery {
    func entities(for identifiers: [String]) async throws -> [PlaceEntity] {
        let wanted = Set(identifiers)
        return ForestPlaceStore.saved.places.filter { wanted.contains($0.id) }.map(PlaceEntity.init)
    }

    /// Any named place or pond. An exact name wins; then names holding the words said; then names said within them.
    func entities(matching string: String) async throws -> [PlaceEntity] {
        let said = Self.spoken(string)
        if said.isEmpty { return [] }
        let all = ForestPlaceStore.saved.places.map { (place: $0, name: Self.spoken($0.title)) }.filter { !$0.name.isEmpty }
        var found = all.filter { $0.name == said }
        if found.isEmpty { found = all.filter { $0.name.contains(said) } }
        if found.isEmpty { found = all.filter { " \(said) ".contains(" \($0.name) ") } }
        return found.prefix(25).map { PlaceEntity($0.place) }
    }

    /// The places heard by name, nearest first (js/native-index.js chooses them).
    func suggestedEntities() async throws -> [PlaceEntity] {
        let saved = ForestPlaceStore.saved
        let byId = Dictionary(saved.places.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        return saved.featured.prefix(75).compactMap { byId[$0] }.map(PlaceEntity.init)
    }

    /// A name as it is said: no case, accents, apostrophes, punctuation or leading "The".
    private static func spoken(_ name: String) -> String {
        let plain = name.folding(options: [.caseInsensitive, .diacriticInsensitive], locale: nil)
            .replacingOccurrences(of: "'", with: "")
            .replacingOccurrences(of: "\u{2019}", with: "")
            .replacingOccurrences(of: "&", with: " and ")
        var words = plain.split { !$0.isLetter && !$0.isNumber }
        if words.count > 1 && words.first == "the" { words.removeFirst() }
        return words.joined(separator: " ")
    }
}

@available(iOS 16.0, *)
struct HeadToPlaceIntent: AppIntent {
    static var title: LocalizedStringResource = "Head to a place"
    static var openAppWhenRun: Bool = true

    @Parameter(title: "Place", requestValueDialog: "Where to?")
    var place: PlaceEntity?

    static var parameterSummary: some ParameterSummary {
        Summary("Head to \(\.$place)")
    }

    @MainActor
    func perform() async throws -> some IntentResult {
        // Nothing saved yet (the app has not finished a first load): just open the app's Nearby screen.
        if ForestPlaceStore.saved.places.isEmpty {
            ForestOpenLink.open("/nearby")
            return .result()
        }
        // A saved shortcut whose place has gone resolves to none, and is asked again.
        guard let place = place else { throw $place.needsValueError("Where to?") }
        ForestOpenLink.open(place.id)
        return .result()
    }
}

/// The seven shortcuts that exist without the person setting anything up. \(.applicationName) is the display name,
/// "Epping Forest Finds".
///
/// Siri allows about 1000 phrases, counting each parameterised phrase once per app name and per name (title and synonyms)
/// of each value, so there is one app name, and js/native-index.js gives a category one synonym (two for the three "&" titles)
/// and a tree species two. Places are heard under one name each, at most 75 (NATIVE_FEATURED_PLACES), and only as many as
/// fit under 980 (nativeFeaturedRoom) after 8 phrases for each category and species name (3 Show, 5 nearest), 2 for each walk
/// name and 11 with no value, so more walks mean fewer places. A phrase added here changes those counts there too.
@available(iOS 16.0, *)
struct ForestShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(
            intent: OpenForestIntent(),
            phrases: [
                "Open \(.applicationName)",
            ],
            shortTitle: "Open",
            systemImageName: "tree"
        )
        AppShortcut(
            intent: NearestFindIntent(),
            phrases: [
                "Nearest find in \(.applicationName)",
                "Show me the nearest find in \(.applicationName)",
                "Take me to the nearest find in \(.applicationName)",
            ],
            shortTitle: "Nearest find",
            systemImageName: "location"
        )
        AppShortcut(
            intent: StartWalkIntent(),
            phrases: [
                "Start the \(\.$walk) walk in \(.applicationName)",
                "Start the \(\.$walk) in \(.applicationName)",
                "Start a walk in \(.applicationName)",
            ],
            shortTitle: "Start a walk",
            systemImageName: "figure.walk"
        )
        AppShortcut(
            intent: SearchForestIntent(),
            phrases: [
                "Search \(.applicationName)",
                "Search the forest in \(.applicationName)",
            ],
            shortTitle: "Search the forest",
            systemImageName: "magnifyingglass"
        )
        AppShortcut(
            intent: ShowCategoryIntent(),
            phrases: [
                "Show \(\.$category) in \(.applicationName)",
                "Show me \(\.$category) in \(.applicationName)",
                "Find \(\.$category) in \(.applicationName)",
                "Show a category in \(.applicationName)",
            ],
            shortTitle: "Show a category",
            systemImageName: "square.grid.2x2"
        )
        AppShortcut(
            intent: NearestCategoryIntent(),
            phrases: [
                "Nearest \(\.$category) in \(.applicationName)",
                "Show me the nearest \(\.$category) in \(.applicationName)",
                "Take me to the nearest \(\.$category) in \(.applicationName)",
                "Find the nearest \(\.$category) in \(.applicationName)",
                "Where's the nearest \(\.$category) in \(.applicationName)",
                "Find the nearest in \(.applicationName)",
            ],
            shortTitle: "Find the nearest",
            systemImageName: "location.magnifyingglass"
        )
        AppShortcut(
            intent: HeadToPlaceIntent(),
            phrases: [
                "Take me to \(\.$place) in \(.applicationName)",
                "Take me somewhere in \(.applicationName)",
                "Head to a place in \(.applicationName)",
            ],
            shortTitle: "Head to a place",
            systemImageName: "mappin.and.ellipse"
        )
    }
}
