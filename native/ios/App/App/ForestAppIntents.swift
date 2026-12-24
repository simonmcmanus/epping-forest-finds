import AppIntents
import CoreLocation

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
struct NearestFindIntent: AppIntent {
    static var title: LocalizedStringResource = "Nearest find"
    static var openAppWhenRun: Bool = true

    @MainActor
    func perform() async throws -> some IntentResult & ProvidesDialog {
        ForestOpenLink.open("/nearby?nearest=1")
        let status = CLLocationManager().authorizationStatus
        if status == .denied || status == .restricted {
            return .result(dialog: "Turn on location so I can find what's nearest.")
        }
        return .result(dialog: "Finding what's nearest.")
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

    @MainActor
    func perform() async throws -> some IntentResult {
        ForestOpenLink.open("/nearby/search")
        return .result()
    }
}

/// The four shortcuts that exist without the person setting anything up. \(.applicationName) is the display name ("Epping
/// Forest Finds") and also matches the shorter alternative name in Info.plist ("Forest Finds").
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
    }
}
