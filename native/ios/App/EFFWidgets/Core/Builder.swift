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
/// Among places in the person's filters, the ones named in the header first.
private let landmarkFilters: Set<String> = ["historic", "plaques", "monuments", "ww2", "churches", "legends", "literature", "film_tv", "art"]

/// Filters for live data the widget does not have: it can never say there are none of these.
private let liveFilters: Set<String> = ["cows", "events"]

private enum Icon {
    static let tree = "icons/tree.png"
    static let coin = "icons/coin.png"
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
    private var filters: Set<String> { Set(state?.filters ?? AroundYou.defaultFilters) }

    private var home: String { AroundYou.url("/nearby") }

    /// Which of `wanted` the item is listed under: the filter it is filed under first.
    private func matched(_ item: WidgetData.Item, _ wanted: Set<String>) -> [String] {
        ([item.filter] + (item.also ?? [])).filter(wanted.contains)
    }

    private var signInCard: Model.Card? {
        signedIn ? nil : Model.Card(title: "Walks and coins", text: "Sign in to the beta to see walks and earn coins.",
                                    button: Model.Button(title: "Sign in", url: AroundYou.url("/community")))
    }

    private func earnsCoin(_ item: WidgetData.Item) -> Bool {
        signedIn && item.kind == "tree" && !(state?.verifiedTrees ?? []).contains(item.key)
    }

    private func stamp(_ count: Int) -> Model.Stamp? {
        count > 0 ? Model.Stamp(count: "\(count)", label: count == 1 ? "VISIT" : "VISITS") : nil
    }

    /// `precise`: the fix is good enough to say "Here".
    private func row(_ near: Near, title: String? = nil, detail: String? = nil, walker: Bool = true, coin: Bool = false,
                     precise: Bool = false) -> Model.Row {
        let detail = detail ?? Format.travel(near.metres, here: precise)
        return Model.Row(icon: near.item.icon, title: title ?? Format.name(near.item), detail: detail,
                         walker: walker && detail != "Here", coin: coin, button: nil, url: AroundYou.url(near.item.path))
    }

    private func linkRow(_ icon: String, _ title: String, _ detail: String, _ path: String) -> Model.Row {
        Model.Row(icon: icon, title: title, detail: detail, walker: false, coin: false, button: nil, url: AroundYou.url(path))
    }

    private func header(_ icon: String, _ title: String, _ subtitle: String?, asOf: String? = nil, strong: Bool = false,
                        stamp: Model.Stamp? = nil, chevron: Bool = false, url: String? = nil) -> Model.Header {
        Model.Header(icon: icon, title: title, subtitle: subtitle, subtitleStrong: strong, asOf: asOf, stamp: stamp,
                     chevron: chevron, url: url ?? home)
    }

    private func model(_ kind: Model.Kind, large: Model.Large, medium: Model.Medium, small: Model.Small, lock: Model.LockScreen,
                       refreshAfter minutes: Double, notLaterThan: [Double] = [], url: String? = nil) -> Model {
        let next = notLaterThan.filter { $0 > now }.reduce(now + minutes * 60_000, min)
        let wallet = signedIn ? state?.wallet.map { Model.Wallet(coins: $0.coins, level: $0.level,
                                                                  levelIcon: $0.levelCoin.map { "icons/level-\($0).png" }) } : nil
        var small = small
        small.hero = Model.Small.Hero(icon: signedIn ? wallet?.levelIcon ?? Icon.coin : small.icon,
                                      title: small.title, caption: small.caption, detail: small.subtitle)
        return Model(kind: kind, signedIn: signedIn, url: url ?? home, large: large, medium: medium, small: small,
                     lockScreen: lock, nextRefresh: next, wallet: wallet)
    }

    // MARK: No location

    /// `.allowed` here means allowed, with no position yet.
    func noLocation(_ authorisation: LocationAuthorisation) -> AroundYouModel {
        let subtitle: String
        let small: String
        let lock: (headline: String, detail: String?)
        var card: Model.Card?
        let around = signedIn ? "places, coins and walks" : "places"
        switch authorisation {
        // Precise Location off never comes here: it has a model of its own (approximateLocation).
        case .allowed, .approximate:
            subtitle = "Waiting for your location"
            small = subtitle
            lock = ("Waiting for location", nil)
        case .notDetermined:
            subtitle = "Location is off for this widget"
            small = "Open the app to turn on location"
            lock = ("Location is off", "Open the app")
            card = Model.Card(title: "See what's near you", text: "Open the app and allow location to get \(around) around you.",
                              button: Model.Button(title: "Open the app", url: home))
        case .denied:
            subtitle = "Location is off for this widget"
            small = "Turn on in iPhone Settings"
            lock = ("Location is off", "See iPhone Settings")
            card = Model.Card(title: "See what's near you",
                              text: "In iPhone Settings, open Epping Forest Finds, then Location, and choose While Using the App or Widgets.",
                              button: nil)
        }
        let waiting = authorisation == .allowed
        let head = header(Icon.tree, "Nearby", subtitle)
        var rows: [Model.Row] = []
        if walksShown { rows.append(linkRow(Icon.walkStart, "Walks", "Browse all walks", "/walks")) }
        rows.append(linkRow(Icon.stories, "Stories", "Browse the Forest's stories", "/nearby"))
        return model(waiting ? .noFix : .locationOff,
                     large: Model.Large(header: head, rows: rows, card: card, cardFirst: true, walk: nil, badges: nil),
                     medium: Model.Medium(header: head, row: rows.first),
                     small: Model.Small(icon: Icon.tree, stamp: nil, coin: false, title: "Nearby", subtitle: small, walker: false),
                     lock: Model.LockScreen(caption: "Nearby", headline: lock.headline, detail: lock.detail),
                     refreshAfter: waiting ? 15 : 360)
    }

    /// Precise Location off: nothing can be said to be near or far from a position kilometres wide.
    func approximateLocation() -> AroundYouModel {
        let subtitle = "Precise Location is off"
        let head = header(Icon.tree, "Nearby", subtitle)
        var rows: [Model.Row] = []
        if walksShown { rows.append(linkRow(Icon.walkStart, "Walks", "Browse all walks", "/walks")) }
        rows.append(linkRow(Icon.stories, "Stories", "Browse the Forest's stories", "/nearby"))
        let card = Model.Card(title: "See what's near you",
                              text: "Turn on Precise Location for Epping Forest Finds in iPhone Settings.", button: nil)
        return model(.approximateLocation,
                     large: Model.Large(header: head, rows: rows, card: card, cardFirst: true, walk: nil, badges: nil),
                     medium: Model.Medium(header: head, row: rows.first),
                     small: Model.Small(icon: Icon.tree, stamp: nil, coin: false, title: "Nearby", subtitle: subtitle, walker: false),
                     lock: Model.LockScreen(caption: "Nearby", headline: subtitle, detail: "Turn on in Settings"),
                     refreshAfter: 15)
    }

    // MARK: With a fix

    func located(_ fix: LocationFix) -> AroundYouModel {
        let town = data.towns.first { Geo.contains(rings: $0.polygons, lat: fix.lat, lon: fix.lon) }
        let toForest = Geo.metresTo(rings: data.forest.polygons, lat: fix.lat, lon: fix.lon)
        let near = data.items
            .map { (item: $0, metres: Geo.metres(fix.lat, fix.lon, $0.lat, $0.lon)) }
            .sorted { ($0.metres, $0.item.key) < ($1.metres, $1.item.key) }
        let away = town == nil && toForest > AroundYou.nearForest

        // A place picked in the app still controls the larger widgets and the small widget's tap.
        // The small widget's headline is always the reader's actual location, not that destination.
        var result: Model
        if let place = state?.destination, now - place.at < AroundYou.destinationLifetime,
           now - fix.timestamp < AroundYou.destinationLifetime { result = heading(fix, to: place, near: near) }
        else if now - fix.timestamp > AroundYou.oldFixAge { result = old(fix, town: town, toForest: toForest, near: near) }
        else if away { result = toForest > AroundYou.farAway ? far(fix, near: near) : awayFromForest(fix, metres: toForest, near: near) }
        else if let walking = walkInProgress(fix) { result = onWalk(fix, walking, town: town, near: near) }
        else { result = around(fix, town: town, toForest: toForest, near: near) }
        locateSmall(&result, fix: fix, town: town, toForest: toForest, near: near, away: away)
        return result
    }

    /// Keep the small widget's location separate from an active walk's next stop or a selected destination.
    /// The same accuracy, age, radius and filters as the rest of the widget govern a named arrival.
    private func locateSmall(_ model: inout Model, fix: LocationFix, town: WidgetData.Town?, toForest: Double, near: [Near], away: Bool) {
        let icon = signedIn ? model.wallet?.levelIcon ?? Icon.coin : town?.badge ?? Icon.tree
        var title: String
        var caption: String? = nil
        var detail: String? = nil
        if now - fix.timestamp > AroundYou.oldFixAge {
            let previous = model.kind == .locationOld ? model.small : old(fix, town: town, toForest: toForest, near: near).small
            title = previous.title
            detail = previous.subtitle
        } else if away {
            title = toForest > AroundYou.farAway ? "Epping Forest" : "Forest \(Format.roughDistance(toForest))"
            detail = toForest > AroundYou.farAway ? "Over 50 km away" : "Away"
        } else {
            let checked = checkedIn(fix, near)
            if canVerify(fix), model.kind == .headingTo, let destination = state?.destination,
               Geo.metres(fix.lat, fix.lon, destination.lat, destination.lon) <= AroundYou.visitRadius {
                title = destination.name
                caption = "You're at"
            } else if let arrival = arrivedPlace(fix, near, checked: checked) {
                title = Format.name(arrival.item)
                caption = "You're at"
            } else if let checked = checked {
                title = Format.name(checked.item)
                caption = "Checked in"
            } else if canVerify(fix), let tree = near.prefix(while: { $0.metres <= AroundYou.visitRadius }).first(where: {
                $0.item.kind == "tree" && !matched($0.item, filters).isEmpty
            }) {
                title = Format.name(tree.item)
                caption = "You're at"
            } else {
                title = town?.name ?? placeTitle(town: town, toForest: toForest, checked: false)
            }
        }
        model.small.hero = Model.Small.Hero(icon: icon, title: title, caption: caption, detail: detail)
        // A currently fresh arrival or fix must not keep saying "You're at" after it becomes stale,
        // even when the active journey has a longer lifetime than the location itself.
        for expiry in [fix.timestamp + AroundYou.oldFixAge] + (caption == "You're at" ? [fix.timestamp + AroundYou.verifyFixAge] : []) where expiry > now {
            model.nextRefresh = min(model.nextRefresh, expiry)
        }
    }

    /// The recorded check-in the person is still at: a place before a tree, then the nearest.
    private func checkedIn(_ fix: LocationFix, _ near: [Near]) -> Near? {
        guard fix.accuracy >= 0, fix.accuracy <= AroundYou.maxAccuracy else { return nil }
        let here = near.prefix { $0.metres <= AroundYou.leaveRadius }.filter { entry in
            // The app's filters apply here too.
            guard entry.item.station != true, !matched(entry.item, filters).isEmpty, let visit = visits[entry.item.key], visit.count > 0, let last = visit.lastAt else { return false }
            return now - last <= AroundYou.checkInLifetime
        }
        return here.first { $0.item.kind != "tree" } ?? here.first
    }

    /// The header reads the town's name (High Beach included), or "Epping Forest" in the Forest, and "You're near the Forest" outside it.
    private func inTownHeader(_ town: WidgetData.Town?, toForest: Double) -> Bool {
        guard let town = town else { return false }
        return toForest > 0 || town.slug == "high-beach"
    }

    private func placeTitle(town: WidgetData.Town?, toForest: Double, checked: Bool) -> String {
        if town?.slug == "high-beach" { return "High Beach" }
        // In a town the header is the town's name alone; a tap opens its page.
        if let town = town, checked || toForest > 0 { return town.name }
        return toForest == 0 ? "Epping Forest" : "You're near the Forest"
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
        let wanted = filters
        var seen = Set<String>()
        var picks: [Near] = []
        var tree: Near?
        for entry in near {
            if entry.metres > AroundYou.stationRadius || (tree != nil && picks.count >= limit) { break }
            let keys = matched(entry.item, wanted)
            guard entry.item.station == true || entry.metres <= AroundYou.listRadius,
                  !excluding.contains(entry.item.key), !keys.allSatisfy(seen.contains) else { continue }
            seen.formUnion(keys)
            if entry.item.kind == "tree" { tree = entry } else { picks.append(entry) }
            if !wanted.contains("trees") && picks.count >= limit { break }
        }
        let others = picks.prefix(limit - (tree == nil ? 0 : 1))
        return (Array(others) + (tree.map { [$0] } ?? [])).sorted { ($0.metres, $0.item.key) < ($1.metres, $1.item.key) }
    }

    private func walkCard(_ walk: WidgetData.Walk, button: String, stops: Bool = true) -> Model.WalkCard {
        let count = walk.stops.count
        let shown = !stops ? [] : count <= 3 ? Array(0..<count) : [0, 1, count - 1]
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

    // MARK: Lists

    /// The rows for `near`: what the filters list, with "Getting home" taking the last row unless they already list its station.
    private func nearbyList(_ near: [Near], excluding: Set<String>, limit: Int) -> [Near] {
        let picks = listed(near, excluding: excluding, limit: limit)
        guard settings.showGettingHome,
              let station = near.first(where: { $0.item.station == true && !excluding.contains($0.item.key) }),
              !picks.contains(where: { $0.item.path == station.item.path }) else { return picks }
        return listed(near, excluding: excluding, limit: limit - 1) + [station]
    }

    /// One line: the name, a coin chip, the distance. A tree at the person's feet offers Verify.
    private func line(_ pick: Near, canVerify: Bool) -> Model.Row {
        let here = canVerify && pick.metres <= AroundYou.visitRadius
        // "43 m · 9 min" with the walking figure, as the rest of the app writes a walk's distance and time.
        var line = row(pick, detail: Format.travel(pick.metres, here: here), walker: true, coin: earnsCoin(pick.item))
        if here, line.coin { line.button = Model.Button(title: "Verify", url: line.url) }
        return line
    }

    private func canVerify(_ fix: LocationFix) -> Bool {
        fix.accuracy >= 0 && fix.accuracy <= AroundYou.maxAccuracy && now - fix.timestamp <= AroundYou.verifyFixAge
    }

    /// Only a fresh, precise fix can say the reader is at a named place. Honour a recorded
    /// check-in's existing leave radius; otherwise require the same 10 m used for "Here".
    /// A tree to verify keeps its dedicated action, and app filters still decide what may be named.
    private func arrivedPlace(_ fix: LocationFix, _ near: [Near], checked: Near?) -> Near? {
        canVerify(fix) ? (checked ?? near.prefix { $0.metres <= AroundYou.visitRadius }.first {
            $0.item.kind != "tree" && !matched($0.item, filters).isEmpty
        }) : nil
    }

    /// The medium size's single "also near" line.
    private func alsoNear(_ rows: [Model.Row]) -> Model.Row? {
        guard var first = rows.first(where: { $0.button != nil }) ?? rows.first else { return nil }
        first.title = "Also near: \(first.title.replacingOccurrences(of: ", tag ", with: " "))"
        return first
    }

    // MARK: In a town or the Forest

    private func around(_ fix: LocationFix, town: WidgetData.Town?, toForest: Double, near: [Near]) -> AroundYouModel {
        let checked = checkedIn(fix, near)
        let canVerify = self.canVerify(fix)
        let arrival = arrivedPlace(fix, near, checked: checked)

        var excluded = Set<String>()
        if let checked = checked { excluded.insert(checked.item.key) }
        if let arrival = arrival { excluded.insert(arrival.item.key) }
        // Six rows on the large size, three on the medium, each chosen the same way.
        // Up to eight rows: the large widget shows as many as its height takes (AroundYouView), seven at least.
        let picks = nearbyList(near, excluding: excluded, limit: 8)
        let few = nearbyList(near, excluding: excluded, limit: 3)

        // The place named: a landmark, or failing that any place, in the filters. The header names one the list does not
        // already show; the small and lock screen sizes have no list, so failing that they name a listed one.
        let listedKeys = Set(picks.map { $0.item.key })
        let candidates = near.prefix { $0.metres <= AroundYou.headlineRadius }
            .filter { $0.item.kind != "tree" && $0.item.station != true && !matched($0.item, filters).isEmpty && !listedKeys.contains($0.item.key) }
        let headline = arrival ?? checked ?? candidates.first { landmarkFilters.contains($0.item.filter) || $0.item.story != nil } ?? candidates.first
        // "Here" only from a fix good enough to verify from.
        func away(_ entry: Near) -> String {
            canVerify && entry.metres <= AroundYou.visitRadius ? "\(Format.name(entry.item)) is here"
                : "\(Format.name(entry.item)) is \(Format.distance(entry.metres)) away"
        }

        // With only live filters on there is nothing the widget could truthfully call missing.
        let known = filters.subtracting(liveFilters)
        let noneClose = (filters.isEmpty || !known.isEmpty) && !near.prefix { $0.metres <= AroundYou.stationRadius }
            .contains { !matched($0.item, filters).isEmpty && !excluded.contains($0.item.key)
                && ($0.item.station == true || $0.metres <= AroundYou.nothingRadius) }
        let nothing = arrival == nil && checked == nil && noneClose

        // A still-valid recorded check-in can name the place even when the fix has aged; only
        // a fresh arrival can say "You're here" or "You're at".
        let currentPlace = arrival ?? checked
        let title = currentPlace.map { Format.name($0.item) } ?? placeTitle(town: town, toForest: toForest, checked: checked != nil)
        let icon = currentPlace?.item.icon ?? headerIcon(town: town, toForest: toForest, checked: checked != nil)
        let asOf = "Last updated \(Format.clock(fix.timestamp, calendar))"
        let count = checked.map { visits[$0.item.key]?.count ?? 0 } ?? 0
        // The small and lock screen sizes have no list: with no place to name they say the closest thing in the filters.
        let named = headline ?? picks.first { !matched($0.item, filters).isEmpty }
        let namedText = named.map(away)

        var rows: [Model.Row] = []
        var card = signInCard
        var head: Model.Header
        var atTree: Near?
        // The nearest match beyond reach, when nothing is close.
        var nearestRow: Model.Row?

        if nothing {
            let wanted = nouns.filter { known.contains($0.key) }
            let short = !wanted.isEmpty && wanted.count == known.count && wanted.count <= 3
            let subtitle = filters.isEmpty ? "No filters are on"
                : short ? "No \(Format.joined(wanted.map { $0.many }, "or")) within 500 m"
                : known.count < filters.count ? "No places in your filters within 500 m" : "Nothing in your filters within 500 m"
            head = header(icon, title, subtitle, asOf: "\(asOf) · showing your filters")
            let nearest = near.first { !matched($0.item, filters).isEmpty && $0.metres <= AroundYou.farAway }
            if let nearest = nearest {
                let noun = nearest.item.station == true ? "station" : nouns.first { $0.key == matched(nearest.item, filters).first }?.one ?? "match"
                let line = row(nearest, title: "Nearest \(noun): \(Format.name(nearest.item))")
                nearestRow = line
                rows.append(line)
            }
            let listing = short ? "Listing \(Format.joined(wanted.map { $0.many }, "and"))." : "Listing your chosen filters."
            card = Model.Card(title: nearest == nil ? "Nothing matches" : "Nothing else matches",
                              text: filters.isEmpty ? "Choose your filters in the app." : listing,
                              button: Model.Button(title: "Change filters", url: AroundYou.filtersURL))
        } else {
            let url = headline.map { AroundYou.url($0.item.path) }
            // When the header names the town, its page is what a tap opens.
            let townPage = town.flatMap { t -> String? in
                (t.slug == "high-beach" || (checked == nil && toForest == 0)) ? nil : AroundYou.url("/places/\(t.slug)/")
            }
            if let arrival = arrival {
                head = header(icon, title, checked != nil ? "✓ Checked in" : "You're here", asOf: asOf,
                              strong: true, stamp: stamp(count), chevron: checked == nil, url: AroundYou.url(arrival.item.path))
            } else if let checked = checked {
                head = header(icon, title, "✓ Checked in", asOf: asOf, strong: true,
                              stamp: stamp(count), url: AroundYou.url(checked.item.path))
            } else {
                // Under "You're in <town>" the header names the town's one line; the nearest things are in the list below it.
                // Elsewhere (the Forest between places) it names the nearest place, as before.
                let subtitle = inTownHeader(town, toForest: toForest) ? town?.tagline.flatMap { $0.isEmpty ? nil : $0 } : headline.map(away)
                head = header(icon, title, subtitle, asOf: asOf, chevron: true, url: townPage ?? url)
            }
            for pick in picks {
                let line = self.line(pick, canVerify: canVerify)
                if line.button != nil, atTree == nil { atTree = pick }
                rows.append(line)
            }
        }

        let walk = walksShown ? nearestWalk(fix.lat, fix.lon).map { walkCard($0, button: "Start", stops: false) } : nil

        let kind: Model.Kind
        if nothing { kind = .nothingMatches }
        else if atTree != nil && toForest == 0 { kind = .forestAtTree }
        else if checked != nil { kind = .inTownCheckedIn }
        else if toForest == 0 { kind = .forestBetween }
        else { kind = .inTown }

        let areaName = toForest == 0 && (checked == nil || town == nil) ? "Epping Forest" : town?.name ?? "Epping Forest"
        var small = Model.Small(icon: icon, stamp: stamp(count), coin: false, title: title,
                                subtitle: checked != nil ? "✓ Checked in" : head.subtitle ?? namedText, walker: false)
        var lock = Model.LockScreen(caption: areaName, headline: head.subtitle ?? namedText ?? title, detail: nil)
        if let arrival = arrival {
            small.caption = "You're at"
            small.subtitle = checked != nil ? "✓ Checked in" : "Here"
            lock = Model.LockScreen(caption: "You're at", headline: Format.name(arrival.item),
                                    detail: count > 0 ? "\(count) \(count == 1 ? "visit" : "visits")" : "Here", icon: arrival.item.icon)
        } else if let checked = checked {
            lock.caption = "Checked in"
            lock.headline = Format.name(checked.item)
            lock.icon = checked.item.icon
            lock.detail = count > 0 ? "\(count) \(count == 1 ? "visit" : "visits")" : nil
        } else if nothing {
            small.subtitle = nearestRow.map { "\($0.title.components(separatedBy: ":")[0]) \($0.detail.components(separatedBy: " · ")[0])" } ?? head.subtitle
            lock.headline = nearestRow?.title ?? "Nothing matches"
            lock.detail = nearestRow?.detail
        } else if let named = named {
            lock.headline = Format.name(named.item)
            lock.detail = canVerify && named.metres <= AroundYou.visitRadius ? "Here" : "\(Format.distance(named.metres)) away"
        }
        if let tree = atTree {
            let verify = "Verify this \(Format.species(tree.item))"
            small = Model.Small(icon: tree.item.icon, stamp: nil, coin: earnsCoin(tree.item), title: verify, subtitle: "Here", walker: false)
            lock = Model.LockScreen(caption: "You're at a tree", headline: verify, detail: "Earn a coin")
        }

        var medium = Model.Medium(header: head, row: rows.first)
        if !nothing && !few.isEmpty {
            if currentPlace == nil { medium.header.title = town?.name ?? "Epping Forest" }
            medium.row = nil
            medium.rows = few.map { line($0, canVerify: canVerify) }
            medium.time = Format.clock(fix.timestamp, calendar)
            medium.label = checked != nil ? "✓ Checked in" : arrival != nil ? "You're here" : nil
        }

        let expiries = [fix.timestamp + AroundYou.oldFixAge] + (atTree != nil || arrival != nil ? [fix.timestamp + AroundYou.verifyFixAge] : [])
        return model(kind, large: Model.Large(header: head, rows: rows, card: card, cardFirst: false, walk: walk, badges: nil,
                                              compact: !nothing, listHeading: nothing ? nil : "Nearby"),
                     medium: medium, small: small, lock: lock,
                     refreshAfter: 30, notLaterThan: expiries,
                     // The small and lock screen widgets have one link: to what they are showing.
                     url: (atTree ?? arrival ?? checked).map { AroundYou.url($0.item.path) })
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
        let count = walk.stops.count
        let time = Format.clock(fix.timestamp, calendar)
        let travel = Format.travel(toStop, here: canVerify(fix))
        // The place at the stop gives its picture, and is not listed again under it.
        let there = near.filter {
            $0.item.kind != "tree" && Geo.metres(stop.lat, stop.lon, $0.item.lat, $0.item.lon) <= AroundYou.leaveRadius
        }
        let place = there.first { Format.name($0.item) == name }
            ?? there.min { Geo.metres(stop.lat, stop.lon, $0.item.lat, $0.item.lon) < Geo.metres(stop.lat, stop.lon, $1.item.lat, $1.item.lon) }
        let rows = nearbyList(near, excluding: Set(place.map { [$0.item.key] } ?? []), limit: 3).map { line($0, canVerify: canVerify(fix)) }

        let guide = Model.Guide(
            caption: Format.walkTitle(walk.title), suffix: "as of \(time)", icon: place?.item.icon ?? Icon.stories, name: name,
            detail: "\(travel) · Stop \(next + 1) of \(count)", walker: travel != "Here",
            progress: walk.stops.indices.map { reached.contains($0) ? .done : $0 == next ? .next : .todo },
            button: Model.Button(title: "Continue the walk", url: url), solid: true, url: url)
        var short = guide
        short.suffix = "stop \(next + 1) of \(count) · \(time)"
        short.footerSuffix = "stop \(next + 1) of \(count)"
        short.detail = travel
        short.button = nil
        let head = header(town?.badge ?? Icon.tree, name, guide.caption, asOf: "Last updated \(time)", url: url)

        return model(.onWalk,
                     large: Model.Large(header: head, rows: rows, card: nil, cardFirst: false, walk: nil, badges: nil, compact: true,
                                        guide: guide),
                     medium: Model.Medium(header: head, row: alsoNear(rows), guide: short),
                     small: Model.Small(icon: head.icon, stamp: nil, coin: false, title: "You're on a walk", subtitle: "Next: \(name)", walker: false),
                     lock: Model.LockScreen(caption: walk.title, headline: "Next: \(name)", detail: "\(travel) · as of \(time)"),
                     refreshAfter: 15,
                     notLaterThan: [fix.timestamp + AroundYou.oldFixAge] + [state?.activeWalk.flatMap(walkExpiry)].compactMap { $0 }, url: url)
    }

    // MARK: Heading to a picked place

    private func heading(_ fix: LocationFix, to place: AppState.Destination, near: [Near]) -> AroundYouModel {
        let url = AroundYou.url(place.path)
        let icon = "icons/\(place.icon).png"
        let time = Format.clock(fix.timestamp, calendar)
        let travel = Format.travel(Geo.metres(fix.lat, fix.lon, place.lat, place.lon), here: canVerify(fix))
        // The place itself is not listed under it (the two round their position alike).
        let itself = near.filter { $0.item.path == place.path || Geo.metres(place.lat, place.lon, $0.item.lat, $0.item.lon) < 2 }
        let rows = nearbyList(near, excluding: Set(itself.map { $0.item.key }), limit: 4).map { line($0, canVerify: canVerify(fix)) }

        let guide = Model.Guide(caption: "Heading to", suffix: "as of \(time)", icon: icon, name: place.name, detail: travel,
                                walker: travel != "Here", progress: nil, button: Model.Button(title: "Open the map", url: url), solid: false, url: url)
        var short = guide
        short.suffix = time
        short.button = nil
        let head = header(icon, place.name, guide.caption, asOf: "Last updated \(time)", url: url)

        return model(.headingTo,
                     large: Model.Large(header: head, rows: rows, card: nil, cardFirst: false, walk: nil, badges: nil, compact: true,
                                        guide: guide),
                     medium: Model.Medium(header: head, row: alsoNear(rows), guide: short),
                     small: Model.Small(icon: icon, stamp: nil, coin: false, title: place.name, subtitle: travel, walker: travel != "Here",
                                        caption: "Heading to · \(time)"),
                     lock: Model.LockScreen(caption: "Heading to · as of \(time)", headline: place.name, detail: travel),
                     refreshAfter: 15,
                     notLaterThan: [place.at + AroundYou.destinationLifetime, fix.timestamp + AroundYou.destinationLifetime], url: url)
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
        let time = "Last updated \(Format.clock(fix.timestamp, calendar))"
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
                     small: Model.Small(icon: Icon.tree, stamp: nil, coin: false, title: "Forest \(distance)",
                                        subtitle: direct ?? target.map { Format.name($0.station.item) }, walker: false),
                     lock: Model.LockScreen(caption: "Epping Forest", headline: "\(distance) away", detail: central ? "Central line" : nil),
                     refreshAfter: 60, notLaterThan: [fix.timestamp + AroundYou.oldFixAge])
    }

    private func far(_ fix: LocationFix, near: [Near]) -> AroundYouModel {
        let head = header(Icon.tree, "Epping Forest", "Over 50 km away", asOf: "Last updated \(Format.clock(fix.timestamp, calendar))")
        var rows: [Model.Row] = []
        let stories = data.items.filter { $0.story?.isEmpty == false && !matched($0, filters).isEmpty }.sorted { $0.key < $1.key }
        if !stories.isEmpty {
            // A different story each day.
            let story = stories[Int(now / 86_400_000) % stories.count]
            var told = linkRow(Icon.stories, "A story from the Forest", story.story ?? "", story.path)
            told.whole = true
            rows.append(told)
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
                     // The medium size has two lines for it: a longer story gives way to the plan.
                     medium: Model.Medium(header: head, row: rows.first { !$0.whole || $0.detail.count <= AroundYou.shortStory }),
                     small: Model.Small(icon: Icon.tree, stamp: nil, coin: false, title: "Epping Forest", subtitle: "Over 50 km away", walker: false),
                     lock: Model.LockScreen(caption: "Epping Forest", headline: "Over 50 km away", detail: nil),
                     refreshAfter: 360, notLaterThan: [fix.timestamp + AroundYou.oldFixAge])
    }

    // MARK: Old fix

    private func old(_ fix: LocationFix, town: WidgetData.Town?, toForest: Double, near: [Near]) -> AroundYouModel {
        let close = near.prefix { $0.metres <= 100 }
            .filter { $0.item.kind != "tree" && $0.item.station != true && !matched($0.item, filters).isEmpty }
        let place = close.first { visits[$0.item.key] != nil } ?? close.first
        let title: String
        if let town = town { title = "Last seen in \(town.name)" }
        else if toForest == 0 { title = "Last seen in the Forest" }
        else if toForest <= AroundYou.nearForest { title = "Last seen near the Forest" }
        else { title = "Last seen away from the Forest" }
        let seen = Format.seen(fix.timestamp, now: now, calendar)
        let count = place.map { visits[$0.item.key]?.count ?? 0 } ?? 0
        let icon = town?.badge ?? Icon.tree
        let head = header(icon, title, place.map { Format.name($0.item) }, asOf: "Last updated \(seen.replacingOccurrences(of: "as of ", with: "")) · opening the app refreshes it", stamp: stamp(count))

        var rows: [Model.Row] = []
        if toForest <= AroundYou.nearForest || town != nil {
            var excluded = Set<String>()
            if let place = place { excluded.insert(place.item.key) }
            rows = listed(near, excluding: excluded, limit: settings.showGettingHome ? 2 : 3).map { pick in
                var line = row(pick, coin: earnsCoin(pick.item))
                if pick.metres <= AroundYou.visitRadius { line.detail = "< 1 min" }
                return line
            }
        }
        if let station = stationRow(near) { rows.append(station) }
        let card = Model.Card(title: "Distances may be out", text: "Tap anywhere to update.", button: nil)
        return model(.locationOld, large: Model.Large(header: head, rows: rows, card: card, cardFirst: false, walk: nil, badges: nil),
                     medium: Model.Medium(header: head, row: rows.first { $0.coin } ?? rows.first),
                     small: Model.Small(icon: icon, stamp: stamp(count), coin: false, title: title, subtitle: seen, walker: false),
                     lock: Model.LockScreen(caption: title, headline: place.map { Format.name($0.item) } ?? "Distances may be out", detail: seen),
                     refreshAfter: 60)
    }
}
