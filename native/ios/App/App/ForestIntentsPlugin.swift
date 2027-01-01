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

/// A category or tree species Siri can show. `id` is the website path it opens.
struct ForestSavedCategory: Codable, Equatable {
    let id: String
    let title: String
    let synonyms: [String]
}

enum ForestCategoryStore {
    private static let key = "forestCategories"

    static var categories: [ForestSavedCategory] {
        guard let data = UserDefaults.standard.data(forKey: key) else { return [] }
        return (try? JSONDecoder().decode([ForestSavedCategory].self, from: data)) ?? []
    }

    static func save(_ categories: [ForestSavedCategory]) {
        UserDefaults.standard.set(try? JSONEncoder().encode(categories), forKey: key)
    }
}

/// A named place or pond "Take me to" can head to. `id` is the website path it opens, as its Spotlight result uses.
struct ForestSavedPlace: Codable, Equatable {
    let id: String
    let title: String
    let subtitle: String
}

/// Every place Siri can head to, and the ids of the few it hears by name in one breath, nearest first.
struct ForestSavedPlaces: Codable, Equatable {
    var places: [ForestSavedPlace] = []
    var featured: [String] = []
}

enum ForestPlaceStore {
    private static let key = "forestPlaces"

    static var saved: ForestSavedPlaces {
        guard let data = UserDefaults.standard.data(forKey: key) else { return ForestSavedPlaces() }
        return (try? JSONDecoder().decode(ForestSavedPlaces.self, from: data)) ?? ForestSavedPlaces()
    }

    static func save(_ places: ForestSavedPlaces) {
        UserDefaults.standard.set(try? JSONEncoder().encode(places), forKey: key)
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
        CAPPluginMethod(name: "setCategories", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setPlaces", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setSpotlight", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setTrees", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "removeWalks", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "openShortcuts", returnType: CAPPluginReturnPromise),
    ]

    private static let spotlightDomains = ["walks", "places", "categories"]
    private static let treeDomain = "trees"
    private static let treeBatchSize = 1000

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

    @objc func setCategories(_ call: CAPPluginCall) {
        let categories: [ForestSavedCategory] = (call.getArray("categories") ?? []).compactMap { value in
            guard let category = value as? JSObject,
                  let id = category["id"] as? String,
                  let title = category["title"] as? String else { return nil }
            return ForestSavedCategory(id: id, title: title, synonyms: category["synonyms"] as? [String] ?? [])
        }
        if categories != ForestCategoryStore.categories {
            ForestCategoryStore.save(categories)
            if #available(iOS 16.0, *) {
                ForestShortcuts.updateAppShortcutParameters()
            }
        }
        call.resolve()
    }

    @objc func setPlaces(_ call: CAPPluginCall) {
        let places: [ForestSavedPlace] = (call.getArray("places") ?? []).compactMap { value in
            guard let place = value as? JSObject,
                  let id = place["id"] as? String,
                  let title = place["title"] as? String else { return nil }
            return ForestSavedPlace(id: id, title: title, subtitle: place["subtitle"] as? String ?? "")
        }
        let saved = ForestSavedPlaces(places: places, featured: call.getArray("featured") as? [String] ?? [])
        if saved != ForestPlaceStore.saved {
            ForestPlaceStore.save(saved)
            if #available(iOS 16.0, *) {
                ForestShortcuts.updateAppShortcutParameters()
            }
        }
        call.resolve()
    }

    /// Replaces everything this app has in Spotlight apart from the trees, so walks leave it when they are turned off.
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
            attributes.keywords = entry["keywords"] as? [String]
            let domain: String
            switch entry["kind"] as? String {
            case "walk": domain = "walks"
            case "category", "species", "nearest": domain = "categories"
            default: domain = "places"
            }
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

    /// Replaces the tagged trees in Spotlight. There are thousands, so they come as compact rows
    /// ([tag, species index, tree key]) and are built and indexed a batch at a time. A row with no key is a tag several
    /// trees share, and opens Search for the number.
    @objc func setTrees(_ call: CAPPluginCall) {
        guard let treePath = call.getString("treePath"),
              let searchPath = call.getString("searchPath"),
              let rows = call.getArray("rows") else {
            call.reject("Missing trees")
            return
        }
        let species = call.getArray("species") as? [String] ?? []
        let icon = Self.bundledImage(call.getString("icon"))
        let index = CSSearchableIndex.default()

        func indexBatch(from start: Int) {
            guard start < rows.count else { return call.resolve() }
            let end = min(start + Self.treeBatchSize, rows.count)
            let items: [CSSearchableItem] = rows[start..<end].compactMap { value in
                guard let row = value as? JSArray, row.count >= 2, let tag = row[0] as? String else { return nil }
                let key = row.count > 2 ? row[2] as? String : nil
                guard let encoded = (key ?? tag).addingPercentEncoding(withAllowedCharacters: .forestURLSafe) else { return nil }
                let attributes = CSSearchableItemAttributeSet(contentType: UTType.content)
                attributes.title = "Tree tag \(tag)"
                attributes.displayName = "Tree tag \(tag)"
                if let number = row[1] as? Int, species.indices.contains(number) {
                    attributes.contentDescription = species[number]
                }
                attributes.keywords = [tag]
                attributes.thumbnailURL = icon
                let item = CSSearchableItem(
                    uniqueIdentifier: (key == nil ? searchPath : treePath) + encoded,
                    domainIdentifier: Self.treeDomain,
                    attributeSet: attributes
                )
                item.expirationDate = .distantFuture
                return item
            }
            index.indexSearchableItems(items) { error in
                if let error = error {
                    call.reject(error.localizedDescription)
                } else {
                    indexBatch(from: end)
                }
            }
        }

        index.deleteSearchableItems(withDomainIdentifiers: [Self.treeDomain]) { error in
            if let error = error {
                call.reject(error.localizedDescription)
            } else {
                indexBatch(from: 0)
            }
        }
    }

    /// Takes the walks, the Walks category and "Nearest walk" out of Siri and Spotlight at once, without the rest of the
    /// index, which waits for the map data.
    @objc func removeWalks(_ call: CAPPluginCall) {
        ForestWalkStore.save([])
        ForestCategoryStore.save(ForestCategoryStore.categories.filter { !$0.id.hasPrefix("/walks") })
        if #available(iOS 16.0, *) {
            ForestShortcuts.updateAppShortcutParameters()
        }
        let index = CSSearchableIndex.default()
        index.deleteSearchableItems(withDomainIdentifiers: ["walks"]) { error in
            if let error = error {
                call.reject(error.localizedDescription)
                return
            }
            index.deleteSearchableItems(withIdentifiers: ["/walks", "/walks?nearest=1"]) { error in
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
