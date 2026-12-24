import Capacitor
import CoreSpotlight
import UIKit

/// The one way native code asks the web app for a screen (spec/spec-native.md "Opening a screen from outside"):
/// eppingforestfinds://open/<website path with query and hash>, handed to Capacitor as any opened URL is, so js/native.js
/// receives it through appUrlOpen (app running) or App.getLaunchUrl() (cold start).
@MainActor
enum ForestOpenLink {
    static func open(_ path: String) {
        guard path.hasPrefix("/"), let url = URL(string: "eppingforestfinds://open" + path) else { return }
        _ = ApplicationDelegateProxy.shared.application(UIApplication.shared, open: url, options: [:])
    }

    /// A tapped Spotlight result, whose identifier is the path it opens. False for any other activity.
    @discardableResult
    static func continueSpotlight(_ activity: NSUserActivity) -> Bool {
        guard activity.activityType == CSSearchableItemActionType,
              let path = activity.userInfo?[CSSearchableItemActivityIdentifier] as? String else { return false }
        open(path)
        return true
    }
}
