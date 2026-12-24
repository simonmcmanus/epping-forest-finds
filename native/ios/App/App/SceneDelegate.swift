import UIKit
import Capacitor

class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }

        window = UIWindow(windowScene: windowScene)
        window?.rootViewController = MainViewController()
        window?.makeKeyAndVisible()

        SceneDelegateProxy.shared.scene(scene, willConnectTo: session, options: connectionOptions)
        // A Spotlight result tapped with the app closed.
        connectionOptions.userActivities.forEach { ForestOpenLink.continueSpotlight($0) }

        // Cold launch from a Home Screen quick action.
        if let shortcutItem = connectionOptions.shortcutItem {
            openShortcut(shortcutItem)
        }
    }

    func windowScene(_ windowScene: UIWindowScene, performActionFor shortcutItem: UIApplicationShortcutItem, completionHandler: @escaping (Bool) -> Void) {
        completionHandler(openShortcut(shortcutItem))
    }

    /// A quick action's type is the app path it opens (ForestShortcutsPlugin). It reaches the page as a
    /// deep link: Capacitor's App plugin keeps the appUrlOpen event until the page listens.
    @discardableResult
    private func openShortcut(_ shortcutItem: UIApplicationShortcutItem) -> Bool {
        guard shortcutItem.type.hasPrefix("/"),
              let url = URL(string: "eppingforestfinds://open" + shortcutItem.type) else { return false }
        return ApplicationDelegateProxy.shared.application(UIApplication.shared, open: url, options: [:])
    }

    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        SceneDelegateProxy.shared.scene(scene, openURLContexts: URLContexts)
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        if ForestOpenLink.continueSpotlight(userActivity) { return }
        SceneDelegateProxy.shared.scene(scene, continue: userActivity)
    }
}
