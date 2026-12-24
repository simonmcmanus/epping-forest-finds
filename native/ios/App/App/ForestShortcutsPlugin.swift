import Capacitor
import UIKit

/// The app icon's Home Screen quick actions (spec/spec-native.md "Home Screen quick actions").
///
/// All of them are set at run time, so they keep one order and can follow what the person has access
/// to. The client names them (js/native.js): `set({items: [{title, path, icon}]})` replaces the list.
/// The path travels as the item's type; SceneDelegate opens it when the action is tapped.
@objc(ForestShortcutsPlugin)
public class ForestShortcutsPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "ForestShortcutsPlugin"
    public let jsName = "ForestShortcuts"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "set", returnType: CAPPluginReturnPromise),
    ]

    @objc func set(_ call: CAPPluginCall) {
        guard let items = call.getArray("items") else {
            call.reject("No quick actions given", "invalid_items")
            return
        }
        let shortcuts: [UIApplicationShortcutItem] = items.compactMap { value in
            guard let item = value as? JSObject,
                  let title = item["title"] as? String,
                  let path = item["path"] as? String,
                  let icon = item["icon"] as? String else { return nil }
            return UIApplicationShortcutItem(type: path,
                                             localizedTitle: title,
                                             localizedSubtitle: nil,
                                             icon: UIApplicationShortcutIcon(templateImageName: icon),
                                             userInfo: nil)
        }
        DispatchQueue.main.async {
            UIApplication.shared.shortcutItems = shortcuts
            call.resolve()
        }
    }
}
