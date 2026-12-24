import Capacitor
import CoreSpotlight
import UIKit
import UniformTypeIdentifiers

/// A walk as the web app last saved it, in the order Siri should offer it (nearest first when the app knew where it was).
struct ForestSavedWalk: Codable, Equatable {
    let id: String
    let title: String
    let subtitle: String
    let synonyms: [String]
}

enum ForestWalkStore {
    private static let key = "forestWalks"

    static var walks: [ForestSavedWalk] {
        guard let data = UserDefaults.standard.data(forKey: key) else { return [] }
        return (try? JSONDecoder().decode([ForestSavedWalk].self, from: data)) ?? []
    }

    static func save(_ walks: [ForestSavedWalk]) {
        UserDefaults.standard.set(try? JSONEncoder().encode(walks), forKey: key)
    }
}

/// What the web app hands to Siri, Shortcuts and Spotlight (spec/spec-native.md "Siri, Shortcuts and Spotlight",
/// js/native-index.js).
@objc(ForestIntentsPlugin)
public class ForestIntentsPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "ForestIntentsPlugin"
    public let jsName = "ForestIntents"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "available", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setWalks", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setSpotlight", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "openShortcuts", returnType: CAPPluginReturnPromise),
    ]

    private static let spotlightDomains = ["walks", "places"]

    /// App Shortcuts need iOS 16.
    @objc func available(_ call: CAPPluginCall) {
        if #available(iOS 16.0, *) {
            call.resolve(["available": true])
        } else {
            call.resolve(["available": false])
        }
    }

    @objc func setWalks(_ call: CAPPluginCall) {
        let walks: [ForestSavedWalk] = (call.getArray("walks") ?? []).compactMap { value in
            guard let walk = value as? JSObject,
                  let id = walk["id"] as? String,
                  let title = walk["title"] as? String else { return nil }
            return ForestSavedWalk(
                id: id,
                title: title,
                subtitle: walk["subtitle"] as? String ?? "",
                synonyms: walk["synonyms"] as? [String] ?? []
            )
        }
        if walks != ForestWalkStore.walks {
            ForestWalkStore.save(walks)
            if #available(iOS 16.0, *) {
                ForestShortcuts.updateAppShortcutParameters()
            }
        }
        call.resolve()
    }

    /// Replaces everything this app has in Spotlight, so walks leave it when they are turned off.
    @objc func setSpotlight(_ call: CAPPluginCall) {
        let items: [CSSearchableItem] = (call.getArray("items") ?? []).compactMap { value in
            guard let entry = value as? JSObject,
                  let path = entry["path"] as? String,
                  let title = entry["title"] as? String else { return nil }
            let attributes = CSSearchableItemAttributeSet(contentType: UTType.content)
            attributes.title = title
            attributes.displayName = title
            attributes.contentDescription = entry["subtitle"] as? String
            attributes.thumbnailURL = Self.bundledImage(entry["icon"] as? String)
            let domain = entry["kind"] as? String == "walk" ? "walks" : "places"
            let item = CSSearchableItem(uniqueIdentifier: path, domainIdentifier: domain, attributeSet: attributes)
            // The default is a month, and the index is only rewritten when its content changes.
            item.expirationDate = .distantFuture
            return item
        }
        let index = CSSearchableIndex.default()
        index.deleteSearchableItems(withDomainIdentifiers: Self.spotlightDomains) { error in
            if let error = error {
                call.reject(error.localizedDescription)
                return
            }
            index.indexSearchableItems(items) { error in
                if let error = error {
                    call.reject(error.localizedDescription)
                } else {
                    call.resolve()
                }
            }
        }
    }

    @objc func openShortcuts(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard let url = URL(string: "shortcuts://") else { return call.resolve() }
            UIApplication.shared.open(url, options: [:]) { _ in call.resolve() }
        }
    }

    /// An icon from the web files bundled in the app (public/).
    private static func bundledImage(_ path: String?) -> URL? {
        guard let path = path, !path.isEmpty, !path.contains("..") else { return nil }
        let url = Bundle.main.bundleURL.appendingPathComponent("public").appendingPathComponent(path)
        return FileManager.default.fileExists(atPath: url.path) ? url : nil
    }
}
