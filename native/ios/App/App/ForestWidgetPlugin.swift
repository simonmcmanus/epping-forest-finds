import Capacitor
import WidgetKit

/// Hands the reader's state to the home screen widget (spec/spec-native.md "iPhone widgets"): js/native.js
/// sends it as a JSON string, which the widget extension reads from the App Group.
@objc(ForestWidgetPlugin)
public class ForestWidgetPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "ForestWidgetPlugin"
    public let jsName = "ForestWidget"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "setState", returnType: CAPPluginReturnPromise),
    ]

    @objc func setState(_ call: CAPPluginCall) {
        guard let json = call.getString("json"),
              let shared = UserDefaults(suiteName: "group.uk.eppingforestfinds.app") else {
            call.reject("The widget state was not saved")
            return
        }
        shared.set(json, forKey: "aroundYouState")
        if #available(iOS 14.0, *) {
            WidgetCenter.shared.reloadAllTimelines()
        }
        call.resolve()
    }
}
