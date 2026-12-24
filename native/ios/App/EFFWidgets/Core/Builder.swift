import Foundation

private typealias Model = AroundYouModel
private typealias Near = (item: WidgetData.Item, metres: Double)

private let nouns: [(key: String, one: String, many: String)] = [
    ("trees", "tree", "trees"), ("ponds_streams", "pond or stream", "ponds and streams"),
    ("pubs", "pub", "pubs"), ("restaurants", "restaurant", "restaurants"), ("cafes", "café", "cafés"), ("shops", "shop", "shops"),
    ("bus", "bus stop", "bus stops"), ("parking", "car park", "car parks"), ("historic", "historic site", "historic sites"),
    ("plaques", "plaque", "plaques"), ("monuments", "monument", "monuments"), ("ww2", "WWII site", "WWII sites"),
    ("churches", "church", "churches"), ("campsites", "campsite", "campsites"),
]
/// Places worth naming in the header even when they are not in the person's filters.
private let landmarkFilters: Set<String> = ["historic", "plaques", "monuments", "ww2", "churches", "legends", "literature", "film_tv", "art"]

/// Filters for live data the widget does not have: it can never say there are none of these.
private let liveFilters: Set<String> = ["cows", "events"]

private enum Icon {
    static let tree = "icons/tree.png"
    static let stories = "icons/stories.png"
    static let walkStart = "icons/walk-start.png"
    static let station = "icons/underground.png"
}

struct Builder {
    let data: WidgetData
    let state: AppState?
    let settings: WidgetSettings
    let now: Double
    let calendar: Calendar

    private var signedIn: Bool { state?.walksMember == true }
    private var visits: [String: AppState.Visit] { state?.visits ?? [:] }
    private var walksShown: Bool { signedIn && settings.showWalks }
    private var filters: Set<String> {
        Set(settings.useAppFilters ? (state?.filters ?? AroundYou.defaultFilters) : settings.filters)
    }

    private var home: String { AroundYou.url("/nearby") }

    private var signInCard: Model.Card? {
        signedIn ? nil : Model.Card(title: "Walks and coins", text: "Sign in to the beta to see walks and earn coins.",
                                    button: Model.Button(title: "Sign in", url: AroundYou.url("/community")))
    }

    private func coins(_ item: WidgetData.Item) -> Int? {
        guard signedIn, item.kind == "tree", !(state?.verifiedTrees ?? []).contains(item.key) else { return nil }
        return AroundYou.treeCoins
    }

    private func stamp(_ count: Int) -> Model.Stamp? {
        count > 0 ? Model.Stamp(count: "\(count)", label: count == 1 ? "VISIT" : "VISITS") : nil
    }

    private func row(_ near: Near, title: String? = nil, detail: String? = nil, walker: Bool = true, coins: Int? = nil,
                     icon: String? = nil) -> Model.Row {
        Model.Row(icon: icon ?? near.item.icon, title: title ?? Format.name(near.item), detail: detail ?? Format.travel(near.metres),
                  walker: walker, coins: coins, button: nil, url: AroundYou.url(near.item.path))
    }

    private func linkRow(_ icon: String, _ title: String, _ detail: String, _ path: String) -> Model.Row {
        Model.Row(icon: icon, title: title, detail: detail, walker: false, coins: nil, button: nil, url: AroundYou.url(path))
    }

    private func header(_ icon: String, _ title: String, _ subtitle: String?, asOf: String? = nil, strong: Bool = false,
                        stamp: Model.Stamp? = nil, chevron: Bool = false, url: String? = nil) -> Model.Header {
        Model.Header(icon: icon, title: title, subtitle: subtitle, subtitleStrong: strong, asOf: asOf, stamp: stamp,
                     chevron: chevron, url: url ?? home)
    }

    private func model(_ kind: Model.Kind, large: Model.Large, medium: Model.Medium, small: Model.Small, lock: Model.LockScreen,
                       refreshAfter minutes: Double, notLaterThan: [Double] = [], url: String? = nil) -> Model {
        let next = notLaterThan.filter { $0 > now }.reduce(now + minutes * 60_000, min)
        return Model(kind: kind, signedIn: signedIn, url: url ?? home, large: large, medium: medium, small: small,
                     lockScreen: lock, nextRefresh: next)
    }

    // MARK: No location

    func noLocation(off: Bool) -> AroundYouModel {
        let subtitle = off ? "Location is off for this widget" : "Waiting for your location"
        let head = header(Icon.tree, "Around you", subtitle)
        var rows: [Model.Row] = []
        if walksShown { rows.append(linkRow(Icon.walkStart, "Walks", "Browse all walks", "/walks")) }
        rows.append(linkRow(Icon.stories, "Stories", "Browse the Forest's stories", "/nearby"))
        let around = signedIn ? "places, coins and walks" : "places"
        let card = off ? Model.Card(title: "See what's near you", text: "Allow location to get \(around) around you.",
                                    button: Model.Button(title: "Turn on", url: home)) : nil
        return model(off ? .locationOff : .noFix,
                     large: Model.Large(header: head, rows: rows, card: card, cardFirst: true, walk: nil, badges: nil),
                     medium: Model.Medium(header: head, row: rows.first),
                     small: Model.Small(icon: Icon.tree, stamp: nil, coins: nil, title: "Around you",
                                        subtitle: off ? "Tap to turn on location" : subtitle, walker: false),
                     lock: Model.LockScreen(caption: "Around you", headline: off ? "Location is off" : "Waiting for location",
                                            detail: off ? "Tap to turn on" : nil),
                     refreshAfter: off ? 360 : 15)
    }

    // MARK: With a fix

    func located(_ fix: LocationFix) -> AroundYouModel {
        let town = data.towns.first { Geo.contains(rings: $0.polygons, lat: fix.lat, lon: fix.lon) }
        let toForest = Geo.metresTo(rings: data.forest.polygons, lat: fix.lat, lon: fix.lon)
        let near = data.items
            .map { (item: $0, metres: Geo.metres(fix.lat, fix.lon, $0.lat, $0.lon)) }
            .sorted { ($0.metres, $0.item.key) < ($1.metres, $1.item.key) }
        let away = town == nil && toForest > AroundYou.nearForest

        if now - fix.timestamp > AroundYou.oldFixAge { return old(fix, town: town, toForest: toForest, near: near) }
        if away { return toForest > AroundYou.farAway ? far(fix, near: near) : awayFromForest(fix, metres: toForest, near: near) }
        if let walking = walkInProgress(fix) { return onWalk(fix, walking, town: town, near: near) }
        return around(fix, town: town, toForest: toForest, near: near)
    }

    /// The recorded check-in the person is still at: a place before a tree, then the nearest.
    private func checkedIn(_ fix: LocationFix, _ near: [Near]) -> Near? {
        guard fix.accuracy >= 0, fix.accuracy <= AroundYou.maxAccuracy else { return nil }
        let here = near.prefix { $0.metres <= AroundYou.leaveRadius }.filter { entry in
            guard entry.item.station != true, let visit = visits[entry.item.key], visit.count > 0, let last = visit.lastAt else { return false }
            return now - last <= AroundYou.checkInLifetime
        }
        return here.first { $0.item.kind != "tree" } ?? here.first
    }

    private func placeTitle(town: WidgetData.Town?, toForest: Double, checked: Bool) -> String {
        if town?.slug == "high-beach" { return "You're at High Beach" }
        if let town = town, checked || toForest > 0 { return "You're in \(town.name)" }
        return toForest == 0 ? "You're in the Forest" : "You're near the Forest"
    }

    /// The town's badge, except in the Forest outside a check-in.
    private func headerIcon(town: WidgetData.Town?, toForest: Double, checked: Bool) -> String {
        guard let town = town, checked || (toForest > 0 && town.slug != "high-beach") else { return Icon.tree }
        return town.badge
    }

    private func stationRow(_ near: [Near]) -> Model.Row? {
        guard settings.showGettingHome, let station = near.first(where: { $0.item.station == true }) else { return nil }
        return row(station)
    }

    /// The nearest tree and then the nearest of each other filter the person has, nearest first. A tree keeps its place
    /// in the list however many shops are nearer. Stations are looked for further than anything else.
    private func listed(_ near: [Near], excluding: Set<String>, limit: Int) -> [Near] {
        guard settings.showNearby else { return [] }
        let wanted = filters
        var seen = Set<String>()
        var picks: [Near] = []
        var tree: Near?
        for entry in near {
            if entry.metres > AroundYou.stationRadius || (tree != nil && picks.count >= limit) { break }
            guard entry.item.station == true || entry.metres <= AroundYou.listRadius,
                  wanted.contains(entry.item.filter), !excluding.contains(entry.item.key),
                  seen.insert(entry.item.filter).inserted else { continue }
            if entry.item.kind == "tree" { tree = entry } else { picks.append(entry) }
            if !wanted.contains("trees") && picks.count >= limit { break }
        }
        let others = picks.prefix(limit - (tree == nil ? 0 : 1))
        return (Array(others) + (tree.map { [$0] } ?? [])).sorted { ($0.metres, $0.item.key) < ($1.metres, $1.item.key) }
    }

    private func walkCard(_ walk: WidgetData.Walk, button: String) -> Model.WalkCard {
        let count = walk.stops.count
        let shown = count <= 3 ? Array(0..<count) : [0, 1, count - 1]
        // A tree this reader has verified pays nothing more.
        let verified = Set(state?.verifiedTrees ?? [])
        let earnable = walk.coins - (walk.checkpoints ?? []).filter { $0.key.map(verified.contains) == true }.count
        return Model.WalkCard(
            badge: walk.badge, title: Format.walkTitle(walk.title),
            detail: "\(Format.distance(walk.km * 1000)) · \(Format.duration(minutes: Double(walk.minutes)))", walker: true,
            coins: signedIn && earnable > 0 ? earnable : nil,
            button: Model.Button(title: button, url: AroundYou.url(walk.path)),
            stops: shown.map { Model.Stop(mark: "\($0 + 1)", name: Format.stopName(walk.stops[$0].name), reached: false) },
            url: AroundYou.url(walk.path))
    }

    /// Walks that can be offered: a start-only trail has no stops to draw.
    private var offerable: [WidgetData.Walk] { data.walks.filter { $0.stops.count > 1 } }

    private func nearestWalk(_ lat: Double, _ lon: Double) -> WidgetData.Walk? {
        offerable.compactMap { walk -> (walk: WidgetData.Walk, metres: Double)? in
            guard let start = walk.stops.first else { return nil }
            return (walk, Geo.metres(lat, lon, start.lat, start.lon))
        }
        .filter { $0.metres <= AroundYou.walkOfferRadius }
        .min { ($0.metres, $0.walk.id) < ($1.metres, $1.walk.id) }?.walk
    }

    /// The medium widget's second line: the nearest walk, whatever the filters.
    private func walkRow(_ lat: Double, _ lon: Double) -> Model.Row? {
        guard walksShown, let walk = nearestWalk(lat, lon), let start = walk.stops.first else { return nil }
        let metres = Geo.metres(lat, lon, start.lat, start.lon)
        return Model.Row(icon: Icon.walkStart, title: Format.walkTitle(walk.title),
                         detail: metres <= AroundYou.visitRadius ? "Here" : Format.walkingTime(metres),
                         walker: true, coins: nil, button: nil, url: AroundYou.url(walk.path))
    }

    // MARK: In a town or the Forest

    private func around(_ fix: LocationFix, town: WidgetData.Town?, toForest: Double, near: [Near]) -> AroundYouModel {
        let checked = checkedIn(fix, near)
        let precise = fix.accuracy >= 0 && fix.accuracy <= AroundYou.maxAccuracy
        let canVerify = precise && now - fix.timestamp <= AroundYou.verifyFixAge

        var excluded = Set<String>()
        if let checked = checked { excluded.insert(checked.item.key) }
        // "Getting home" takes one of the three rows, unless the filters already list its station.
        let home = stationRow(near)
        var picks = listed(near, excluding: excluded, limit: 3)
        if settings.showGettingHome, !picks.contains(where: { AroundYou.url($0.item.path) == home?.url }) {
            picks = listed(near, excluding: excluded, limit: 2)
        }

        // The header's place: a landmark, or failing that any place, that the list does not already show.
        let listedKeys = Set(picks.map { $0.item.key })
        let candidates = near.prefix { $0.metres <= AroundYou.headlineRadius }
            .filter { $0.item.kind != "tree" && $0.item.station != true && !listedKeys.contains($0.item.key) }
        let headline = checked ?? candidates.first { landmarkFilters.contains($0.item.filter) || $0.item.story != nil } ?? candidates.first

        // With only live filters on there is nothing the widget could truthfully call missing.
        let known = filters.subtracting(liveFilters)
        let noneClose = settings.showNearby && (filters.isEmpty || !known.isEmpty) && !near.prefix { $0.metres <= AroundYou.stationRadius }
            .contains { filters.contains($0.item.filter) && !excluded.contains($0.item.key)
                && ($0.item.station == true || $0.metres <= AroundYou.nothingRadius) }
        let nothing = checked == nil && noneClose

        let title = placeTitle(town: town, toForest: toForest, checked: checked != nil)
        let icon = headerIcon(town: town, toForest: toForest, checked: checked != nil)
        let asOf = "as of \(Format.clock(fix.timestamp, calendar))"
        let count = checked.map { visits[$0.item.key]?.count ?? 0 } ?? 0

        var rows: [Model.Row] = []
        var card = signInCard
        var head: Model.Header
        var atTree: Near?
        // Kept apart from `rows`, where a story can sit above it.
        var nearestRow: Model.Row?
        // The first of the listed matches, for the medium size.
        var matchRow: Model.Row?

        if nothing {
            let wanted = nouns.filter { known.contains($0.key) }
            let short = !wanted.isEmpty && wanted.count == known.count && wanted.count <= 3
            let subtitle = filters.isEmpty ? "No filters are on"
                : short ? "No \(Format.joined(wanted.map { $0.many }, "or")) within 500 m"
                : known.count < filters.count ? "No places in your filters within 500 m" : "Nothing in your filters within 500 m"
            head = header(icon, title, subtitle, asOf: "\(asOf) · showing your filters")
            let nearest = near.first { filters.contains($0.item.filter) && $0.metres <= AroundYou.farAway }
            if let nearest = nearest {
                let noun = nearest.item.station == true ? "station" : nouns.first { $0.key == nearest.item.filter }?.one ?? "match"
                let line = row(nearest, title: "Nearest \(noun): \(Format.name(nearest.item))")
                nearestRow = line
                rows.append(line)
            }
            let listing = short ? "Listing \(Format.joined(wanted.map { $0.many }, "and"))." : "Listing your chosen filters."
            card = Model.Card(title: nearest == nil ? "Nothing matches" : "Nothing else matches",
                              text: filters.isEmpty ? "Choose what this widget lists." : listing,
                              button: Model.Button(title: "Change filters", url: AroundYou.url("/nearby/filter")))
        } else {
            let url = headline.map { AroundYou.url($0.item.path) }
            if let checked = checked {
                head = header(icon, title, "✓ Checked in at \(Format.name(checked.item))", asOf: asOf, strong: true,
                              stamp: stamp(count), url: url)
            } else {
                let subtitle = headline.map { entry in
                    entry.metres <= AroundYou.visitRadius ? "\(Format.name(entry.item)) is here"
                        : "\(Format.name(entry.item)) is \(Format.distance(entry.metres)) away"
                }
                head = header(icon, title, subtitle, asOf: asOf, chevron: true, url: url)
            }
            for pick in picks {
                var line = row(pick, coins: coins(pick.item))
                if pick.item.kind == "tree", pick.metres <= AroundYou.visitRadius {
                    if canVerify, line.coins != nil {
                        line.button = Model.Button(title: "Verify", url: line.url)
                        if atTree == nil { atTree = pick }
                    }
                }
                // An imprecise or stale fix cannot say "Here".
                if pick.metres <= AroundYou.visitRadius, !canVerify { line.detail = "< 1 min" }
                rows.append(line)
                if matchRow == nil { matchRow = line }
            }
            if let station = home, !rows.contains(where: { $0.url == station.url }) { rows.append(station) }
        }

        if settings.showStories, let story = near.prefix(while: { $0.metres <= AroundYou.storyRadius }).first(where: { $0.item.story != nil }) {
            let line = row(story, detail: story.item.story, walker: false, icon: Icon.stories)
            // A plaque already listed gets the story in place of its plain row.
            rows.removeAll { $0.url == line.url }
            rows.insert(line, at: 0)
        }

        let walk = walksShown ? nearestWalk(fix.lat, fix.lon).map { walkCard($0, button: "Start") } : nil

        let kind: Model.Kind
        if nothing { kind = .nothingMatches }
        else if atTree != nil && toForest == 0 { kind = .forestAtTree }
        else if checked != nil { kind = .inTownCheckedIn }
        else if toForest == 0 { kind = .forestBetween }
        else { kind = .inTown }

        let areaName = toForest == 0 && (checked == nil || town == nil) ? "Epping Forest" : town?.name ?? "Epping Forest"
        var mediumRow = rows.first { $0.button != nil } ?? rows.first { $0.coins != nil } ?? rows.first
        var small = Model.Small(icon: icon, stamp: stamp(count), coins: nil, title: title,
                                subtitle: checked != nil ? "✓ Checked in" : head.subtitle, walker: false)
        var lock = Model.LockScreen(caption: areaName, headline: head.subtitle ?? title, detail: nil)
        if let checked = checked {
            lock.headline = "Checked in at \(Format.name(checked.item))"
            lock.detail = count > 0 ? "\(count) \(count == 1 ? "visit" : "visits")" : nil
        } else if nothing {
            small.subtitle = nearestRow.map { "\($0.title.components(separatedBy: ":")[0]) \($0.detail.components(separatedBy: " · ")[0])" } ?? head.subtitle
            lock.headline = nearestRow?.title ?? "Nothing matches"
            lock.detail = nearestRow?.detail
        } else if let headline = headline {
            lock.headline = Format.name(headline.item)
            lock.detail = headline.metres <= AroundYou.visitRadius ? "Here" : "\(Format.distance(headline.metres)) away"
        }
        if let tree = atTree {
            let verify = "Verify this \(Format.species(tree.item))"
            mediumRow = rows.first { $0.button != nil }
            small = Model.Small(icon: tree.item.icon, stamp: nil, coins: coins(tree.item), title: verify, subtitle: "Here", walker: true)
            lock = Model.LockScreen(caption: "You're at a tree", headline: verify, detail: "+\(AroundYou.treeCoins) coins")
        }

        var medium = Model.Medium(header: head, row: mediumRow)
        if let walking = walkRow(fix.lat, fix.lon) {
            // A tree to verify or earn from first, as without a walk row, then the nearest of what the filters list.
            var match = rows.first { $0.button != nil } ?? rows.first { $0.coins != nil } ?? matchRow ?? nearestRow ?? home
            if let time = match?.detail.components(separatedBy: " · ").last { match?.detail = time }
            medium.header.title = town?.name ?? "Epping Forest"
            medium.row = match
            medium.walkRow = walking
            medium.label = checked != nil ? "✓ Checked in" : "Around you"
        }

        let expiries = [fix.timestamp + AroundYou.oldFixAge] + (atTree != nil ? [fix.timestamp + AroundYou.verifyFixAge] : [])
        return model(kind, large: Model.Large(header: head, rows: rows, card: card, cardFirst: false, walk: walk, badges: nil),
                     medium: medium, small: small, lock: lock,
                     refreshAfter: 15, notLaterThan: expiries)
    }

    // MARK: On a walk

    /// When a walk under way stops counting as one: a day after it started.
    private func walkExpiry(_ walk: AppState.ActiveWalk) -> Double? { walk.startedAt.map { $0 + AroundYou.walkLifetime } }

    private func walkInProgress(_ fix: LocationFix) -> (walk: WidgetData.Walk, reached: Set<Int>, next: Int)? {
        guard signedIn, settings.showWalks, let active = state?.activeWalk, walkExpiry(active).map({ now <= $0 }) != false,
              let walk = data.walks.first(where: { $0.id == active.id }),
              let next = walk.stops.indices.first(where: { !active.reached.contains($0) }),
              walk.stops.contains(where: { Geo.metres(fix.lat, fix.lon, $0.lat, $0.lon) <= AroundYou.onWalkRadius }) else { return nil }
        return (walk, Set(active.reached.filter { walk.stops.indices.contains($0) }), next)
    }

    private func onWalk(_ fix: LocationFix, _ walking: (walk: WidgetData.Walk, reached: Set<Int>, next: Int), town: WidgetData.Town?,
                        near: [Near]) -> AroundYouModel {
        let (walk, reached, next) = walking
        let stop = walk.stops[next]
        let toStop = Geo.metres(fix.lat, fix.lon, stop.lat, stop.lon)
        let url = AroundYou.url(walk.path)
        let name = Format.stopName(stop.name)
        let head = header(town?.badge ?? Icon.tree, "You're on a walk", "\(walk.title) · stop \(next + 1) of \(walk.stops.count)",
                          asOf: "as of \(Format.clock(fix.timestamp, calendar))", strong: true, chevron: true, url: url)

        let nextRow = Model.Row(icon: Icon.stories, title: "Next: \(name)", detail: Format.travel(toStop), walker: true,
                                coins: nil, button: nil, url: url)
        var rows = [nextRow]
        let tree = (walk.checkpoints ?? [])
            .map { (point: $0, metres: Geo.metres(fix.lat, fix.lon, $0.lat, $0.lon)) }
            .min { $0.metres < $1.metres }
        if let tree = tree, tree.metres <= AroundYou.listRadius {
            // The checkpoint's own tree item supplies the picture; a checkpoint pays one coin.
            let item = near.first { $0.item.key == tree.point.key }?.item
            let done = tree.point.key.map { (state?.verifiedTrees ?? []).contains($0) } ?? false
            rows.append(Model.Row(icon: item?.icon ?? Icon.tree, title: "\(tree.point.name) on your route", detail: Format.travel(tree.metres),
                                  walker: true, coins: done ? nil : 1, button: nil, url: url))
        }
        for pick in listed(near, excluding: [], limit: 6) where pick.item.kind != "tree" && rows.count < 3 {
            rows.append(row(pick))
        }

        let count = walk.stops.count
        let first = max(0, min(next - 1, count - 3))
        let card = Model.WalkCard(
            badge: nil, title: Format.walkTitle(walk.title), detail: "\(reached.count) of \(count) stops reached", walker: false,
            coins: nil, button: Model.Button(title: "Resume", url: url),
            stops: (first..<min(count, first + 3)).map {
                Model.Stop(mark: reached.contains($0) ? "✓" : "\($0 + 1)", name: Format.stopName(walk.stops[$0].name), reached: reached.contains($0))
            },
            url: url)

        return model(.onWalk, large: Model.Large(header: head, rows: rows, card: nil, cardFirst: false, walk: card, badges: nil),
                     medium: Model.Medium(header: head, row: nextRow),
                     small: Model.Small(icon: head.icon, stamp: nil, coins: nil, title: "You're on a walk", subtitle: "Next: \(name)", walker: false),
                     lock: Model.LockScreen(caption: walk.title, headline: "Next: \(name)", detail: Format.travel(toStop)),
                     refreshAfter: 5,
                     notLaterThan: [fix.timestamp + AroundYou.oldFixAge] + [state?.activeWalk.flatMap(walkExpiry)].compactMap { $0 }, url: url)
    }

    // MARK: Away

    private func visitedItems() -> [(item: WidgetData.Item, lastAt: Double)] {
        data.items.compactMap { item in
            guard let visit = visits[item.key], visit.count > 0 else { return nil }
            return (item, visit.lastAt ?? 0)
        }
        .sorted { $0.lastAt != $1.lastAt ? $0.lastAt > $1.lastAt : $0.item.key < $1.item.key }
    }

    private func badges() -> Model.Badges {
        let visited = visitedItems()
        // Most visited trees are not loaded, so their towns come from the record numbers in "tree:r123".
        let records = Set(visits.compactMap { key, visit in
            visit.count > 0 && key.hasPrefix("tree:r") ? Int(key.dropFirst("tree:r".count)) : nil
        })
        let towns = data.towns.map { town in
            let byTree = data.treeTowns?[town.slug]?.contains(where: records.contains) == true
            return Model.TownBadge(icon: town.badge, name: town.name, visited: byTree || visited.contains {
                Geo.contains(rings: town.polygons, lat: $0.item.lat, lon: $0.item.lon)
            })
        }
        let done = towns.filter { $0.visited }
        return Model.Badges(towns: Array((done + towns.filter { !$0.visited }).prefix(6)),
                            count: "\(done.count) of \(towns.count)", caption: "towns")
    }

    /// Whether a tree that is not loaded, so cannot be named, was visited after `time`.
    private func unnamedTreeVisit(after time: Double) -> Bool {
        let loaded = Set(data.items.map { $0.key })
        return visits.contains { key, visit in
            key.hasPrefix("tree:") && visit.count > 0 && (visit.lastAt ?? 0) > time && !loaded.contains(key)
        }
    }

    /// The station to arrive at: the nearest Central line one with a walk starting close by, else the nearest with one,
    /// else the nearest by the Forest.
    private func arrival(_ near: [Near]) -> (station: Near, walk: WidgetData.Walk?, metres: Double)? {
        let stations = near.filter { $0.item.station == true }
        if walksShown {
            let central = stations.filter { $0.item.line?.contains("Central") == true }
            for station in central + stations {
                let start = offerable.compactMap { walk -> (walk: WidgetData.Walk, metres: Double)? in
                    guard let first = walk.stops.first else { return nil }
                    return (walk, Geo.metres(station.item.lat, station.item.lon, first.lat, first.lon))
                }.min { ($0.metres, $0.walk.id) < ($1.metres, $1.walk.id) }
                if let start = start, start.metres <= AroundYou.stationWalkRadius { return (station, start.walk, start.metres) }
            }
        }
        let byForest = stations.first { Geo.metresTo(rings: data.forest.polygons, lat: $0.item.lat, lon: $0.item.lon) <= 1_000 }
        return (byForest ?? stations.first).map { ($0, nil, 0) }
    }

    private func awayFromForest(_ fix: LocationFix, metres: Double, near: [Near]) -> AroundYouModel {
        let distance = Format.roughDistance(metres)
        let central = near.prefix { $0.metres <= AroundYou.directLineRadius }
            .contains { $0.item.station == true && $0.item.line?.contains("Central") == true }
        let direct = central ? "Direct on the Central line" : nil
        let time = "as of \(Format.clock(fix.timestamp, calendar))"
        let head = header(Icon.tree, "Epping Forest is \(distance) away", direct, asOf: time)

        var rows: [Model.Row] = []
        let target = settings.showGettingHome ? arrival(near) : nil
        if let target = target {
            let detail = target.walk != nil ? "A walk starts \(Format.walkingTime(target.metres)) from here"
                : "\(Format.distance(target.station.metres)) away"
            rows.append(row(target.station, detail: detail, walker: false))
        }
        // Never call an older place the last visit when a tree was visited since.
        if let last = visitedItems().first(where: { $0.item.station != true }), !unnamedTreeVisit(after: last.lastAt) {
            rows.append(linkRow(Icon.stories, Format.name(last.item),
                                "Your last visit · \(Format.day(last.lastAt, now: now, calendar))", last.item.path))
        }
        var walk: Model.WalkCard?
        if walksShown, let offered = target?.walk ?? offerable.first { walk = walkCard(offered, button: "View") }

        return model(.away, large: Model.Large(header: head, rows: rows, card: signInCard, cardFirst: false, walk: walk, badges: badges()),
                     medium: Model.Medium(header: header(Icon.tree, "Forest is \(distance) away", direct, asOf: time), row: rows.first),
                     small: Model.Small(icon: Icon.tree, stamp: nil, coins: nil, title: "Forest \(distance)",
                                        subtitle: direct ?? target.map { Format.name($0.station.item) }, walker: false),
                     lock: Model.LockScreen(caption: "Epping Forest", headline: "\(distance) away", detail: central ? "Central line" : nil),
                     refreshAfter: 60, notLaterThan: [fix.timestamp + AroundYou.oldFixAge])
    }

    private func far(_ fix: LocationFix, near: [Near]) -> AroundYouModel {
        let head = header(Icon.tree, "Epping Forest", "Over 50 km away", asOf: "as of \(Format.clock(fix.timestamp, calendar))")
        var rows: [Model.Row] = []
        let stories = data.items.filter { $0.story?.isEmpty == false }.sorted { $0.key < $1.key }
        if !stories.isEmpty {
            // A different story each day.
            let story = stories[Int(now / 86_400_000) % stories.count]
            rows.append(linkRow(Icon.stories, "A story from the Forest", story.story ?? "", story.path))
        }
        rows.append(walksShown ? linkRow(Icon.walkStart, "Plan a visit", "Walks from Forest stations", "/walks")
                               : linkRow(Icon.walkStart, "Plan a visit", "Forest stations", "/nearby"))

        var seen = Set<String>()
        let visited = visitedItems().filter { $0.item.station != true }
        // Places before trees: a tree's name says little on its own.
        let names = (visited.filter { $0.item.kind != "tree" } + visited.filter { $0.item.kind == "tree" })
            .map { Format.name($0.item) }.filter { seen.insert($0).inserted }
        var card = signInCard
        if !names.isEmpty {
            let others = names.count - 2
            let text = others > 0 ? "\(names[0]), \(names[1]) and \(others) other \(others == 1 ? "place" : "places")."
                : "\(Format.joined(names, "and"))."
            card = Model.Card(title: "Your Forest so far", text: text, button: nil)
        }
        return model(.farAway, large: Model.Large(header: head, rows: rows, card: card, cardFirst: false, walk: nil, badges: badges()),
                     medium: Model.Medium(header: head, row: rows.first),
                     small: Model.Small(icon: Icon.tree, stamp: nil, coins: nil, title: "Epping Forest", subtitle: "Over 50 km away", walker: false),
                     lock: Model.LockScreen(caption: "Epping Forest", headline: "Over 50 km away", detail: nil),
                     refreshAfter: 360, notLaterThan: [fix.timestamp + AroundYou.oldFixAge])
    }

    // MARK: Old fix

    private func old(_ fix: LocationFix, town: WidgetData.Town?, toForest: Double, near: [Near]) -> AroundYouModel {
        let place = near.prefix { $0.metres <= 100 }.first { $0.item.kind != "tree" && $0.item.station != true && visits[$0.item.key] != nil }
            ?? near.prefix { $0.metres <= 100 }.first { $0.item.kind != "tree" && $0.item.station != true }
        let title: String
        if let town = town { title = "Last seen in \(town.name)" }
        else if toForest == 0 { title = "Last seen in the Forest" }
        else if toForest <= AroundYou.nearForest { title = "Last seen near the Forest" }
        else { title = "Last seen away from the Forest" }
        let ago = Format.ago(now - fix.timestamp)
        let count = place.map { visits[$0.item.key]?.count ?? 0 } ?? 0
        let icon = town?.badge ?? Icon.tree
        let head = header(icon, title, place.map { Format.name($0.item) }, asOf: "\(ago) · opening this refreshes it", stamp: stamp(count))

        var rows: [Model.Row] = []
        if toForest <= AroundYou.nearForest || town != nil {
            var excluded = Set<String>()
            if let place = place { excluded.insert(place.item.key) }
            rows = listed(near, excluding: excluded, limit: settings.showGettingHome ? 2 : 3).map { pick in
                var line = row(pick, coins: coins(pick.item))
                if pick.metres <= AroundYou.visitRadius { line.detail = "< 1 min" }
                return line
            }
        }
        if let station = stationRow(near) { rows.append(station) }
        let card = Model.Card(title: "Distances may be out", text: "Tap anywhere to update.", button: nil)
        return model(.locationOld, large: Model.Large(header: head, rows: rows, card: card, cardFirst: false, walk: nil, badges: nil),
                     medium: Model.Medium(header: head, row: rows.first { $0.coins != nil } ?? rows.first),
                     small: Model.Small(icon: icon, stamp: stamp(count), coins: nil, title: title, subtitle: ago, walker: false),
                     lock: Model.LockScreen(caption: title, headline: place.map { Format.name($0.item) } ?? "Distances may be out", detail: ago),
                     refreshAfter: 15)
    }
}
