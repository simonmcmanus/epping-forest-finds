import Capacitor
import CoreSpotlight
import UIKit

extension CharacterSet {
    /// What goes into a link unencoded. ASCII only: .alphanumerics also lets "é" through, and URL(string:) on iOS 16
    /// returns nil for it.
    static let forestURLSafe = CharacterSet(charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789")
}

/// The one way native code asks the web app for a screen (spec/spec-native.md "Opening a screen from outside"):
/// eppingforestfinds://open/<website path with query and hash>, handed to Capacitor as any opened URL is, so js/native.js
/// receives it through appUrlOpen (app running) or App.getLaunchUrl() (cold start).
@MainActor
enum ForestOpenLink {
    static func open(_ path: String) {
        guard path.hasPrefix("/"), let url = URL(string: "eppingforestfinds://open" + path) else { return }
        _ = ApplicationDelegateProxy.shared.application(UIApplication.shared, open: url, options: [:])
    }

    /// The app's own search for `query`.
    static func search(_ query: String) {
        let words = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !words.isEmpty, let encoded = words.addingPercentEncoding(withAllowedCharacters: .forestURLSafe) else {
            return open("/nearby/search")
        }
        open("/nearby/search?q=" + encoded)
    }

    /// A tapped Spotlight result, whose identifier is the path it opens, or Spotlight's "Search in App" with the words
    /// typed there. False for any other activity.
    @discardableResult
    static func continueSpotlight(_ activity: NSUserActivity) -> Bool {
        if activity.activityType == CSQueryContinuationActionType {
            search(activity.userInfo?[CSSearchQueryString] as? String ?? "")
            return true
        }
        guard activity.activityType == CSSearchableItemActionType,
              let path = activity.userInfo?[CSSearchableItemActivityIdentifier] as? String else { return false }
        open(path)
        return true
    }
}
