import AppIntents

/// The lock screen card's Verify button (spec/spec-native.md "Verify on the card"). Compiled into the app and the widget
/// extension: the extension only draws the button, and iOS runs a LiveActivityIntent in the app's process.
@available(iOS 17.0, *)
struct ForestVerifyTreeIntent: LiveActivityIntent {
    static var title: LocalizedStringResource = "Verify the tree"
    /// Only the card's button: it is nothing to offer in Shortcuts.
    static var isDiscoverable: Bool = false

    /// Set by the app at launch.
    @MainActor static var run: ((String) async -> Void)?

    /// The tree's `#tree=` key.
    @Parameter(title: "Tree") var tree: String

    init() {}

    init(tree: String) {
        self.tree = tree
    }

    @MainActor
    func perform() async throws -> some IntentResult {
        await Self.run?(tree)
        return .result()
    }
}
