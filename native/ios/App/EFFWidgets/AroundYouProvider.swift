import CoreLocation
import WidgetKit

struct AroundYouEntry: TimelineEntry {
    let date: Date
    /// Nil only if the bundled data could not be read.
    let model: AroundYouModel?
}

struct AroundYouProvider: AppIntentTimelineProvider {
    /// The widget-data.json folder, bundled as a folder reference.
    static var dataFolder: URL {
        (Bundle.main.resourceURL ?? Bundle.main.bundleURL).appendingPathComponent("Generated", isDirectory: true)
    }

    func placeholder(in context: Context) -> AroundYouEntry {
        sample(settings: WidgetSettings())
    }

    func snapshot(for configuration: AroundYouIntent, in context: Context) async -> AroundYouEntry {
        // The widget gallery shows a place in Loughton, not wherever the person happens to be.
        if context.isPreview { return sample(settings: configuration.settings) }
        return await entries(configuration).first ?? sample(settings: configuration.settings)
    }

    func timeline(for configuration: AroundYouIntent, in context: Context) async -> Timeline<AroundYouEntry> {
        let entries = await entries(configuration)
        let next = entries.first?.model.map { Date(timeIntervalSince1970: $0.nextRefresh / 1000) }
        return Timeline(entries: entries, policy: .after(next ?? Date().addingTimeInterval(15 * 60)))
    }

    private func sample(settings: WidgetSettings) -> AroundYouEntry {
        let now = Date()
        let fix = LocationFix(lat: 51.645594, lon: 0.053484, accuracy: 10, timestamp: now.timeIntervalSince1970 * 1000)
        let data = try? AroundYou.loadData(folder: Self.dataFolder, near: fix)
        let model = data.map {
            AroundYou.model(data: $0, state: nil, fix: fix, authorisation: .allowed, settings: settings, now: now)
        }
        return AroundYouEntry(date: now, model: model)
    }

    /// Now, and the moments the same reading gets too old to verify with and then to call current, in case
    /// iOS is late with the next reload.
    private func entries(_ configuration: AroundYouIntent) async -> [AroundYouEntry] {
        let (authorisation, fix) = await locate()
        let now = Date()
        guard let data = try? AroundYou.loadData(folder: Self.dataFolder, near: fix) else {
            return [AroundYouEntry(date: now, model: nil)]
        }
        let state = SharedStore.state()
        var dates = [now]
        if let fix = fix {
            dates += [AroundYou.verifyFixAge, AroundYou.oldFixAge]
                .map { Date(timeIntervalSince1970: (fix.timestamp + $0 + 1000) / 1000) }
                .filter { $0 > now }
        }
        return dates.map { date in
            AroundYouEntry(date: date, model: AroundYou.model(
                data: data, state: state, fix: fix, authorisation: authorisation,
                settings: configuration.settings, now: date))
        }
    }

    private func locate() async -> (LocationAuthorisation, LocationFix?) {
        let location = await WidgetLocation()
        let authorisation = await location.authorisation
        guard authorisation == .allowed else {
            SharedStore.saveLastFix(nil)
            return (authorisation, nil)
        }
        guard let reading = await location.read(), reading.horizontalAccuracy >= 0 else {
            return (authorisation, SharedStore.lastFix())
        }
        var fix = LocationFix(lat: reading.coordinate.latitude, lon: reading.coordinate.longitude,
                              accuracy: reading.horizontalAccuracy,
                              timestamp: reading.timestamp.timeIntervalSince1970 * 1000)
        // The area is only named when away from the Forest (not so far that only the distance matters).
        if let data = try? AroundYou.loadData(folder: Self.dataFolder, near: nil) {
            let toForest = Geo.metresTo(rings: data.forest.polygons, lat: fix.lat, lon: fix.lon)
            if toForest > AroundYou.nearForest && toForest <= AroundYou.farAway {
                fix.areaName = await WidgetLocation.areaName(reading)
            }
        }
        SharedStore.saveLastFix(fix)
        return (authorisation, fix)
    }
}
