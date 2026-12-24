import SwiftUI

@main
struct ForestWatchApp: App {
    @StateObject private var model = WalkModel()
    @Environment(\.scenePhase) private var scenePhase

    var body: some Scene {
        WindowGroup {
            WalkView(model: model)
                .onAppear { model.setActive(scenePhase == .active) }
                .onChange(of: scenePhase) { _, phase in model.setActive(phase == .active) }
        }
    }
}
