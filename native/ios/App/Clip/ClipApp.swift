import SwiftUI

/// The App Clip a trail sign's QR code opens (spec/spec-native.md "App Clip"). No Capacitor and no
/// third-party packages: a few native screens in front of the website's own walk page.
@main
struct ClipApp: App {
    @StateObject private var model = ClipModel()

    var body: some Scene {
        WindowGroup {
            ClipRootView(model: model)
                .task {
                    await model.finishPendingWipe()
                    model.endExpiredSession()
                }
                // The invocation URL, both on a cold launch and when a second sign is scanned.
                .onContinueUserActivity(NSUserActivityTypeBrowsingWeb) { activity in
                    model.open(activity.webpageURL)
                }
        }
    }
}
