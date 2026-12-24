# Native App Wrapper Specification (iOS / Android)

Ship Epping Forest Finds as a native app on the App Store and Google Play by wrapping the existing static client in a thin native shell, without rewriting the app or introducing a client build step for the web version.

The wrapper exists to buy things the mobile web cannot give a field navigation app: a location permission that is asked once and stays answered, a true-north heading that does not silently stall, a screen that stays awake while walking, and fully offline data from first launch. It is not a distribution trick — see [Store Submission Requirements](#store-submission-requirements).

## Detailed Specs

This spec owns everything inside `native/`, the `js/native.js` capability layer, the `native-cors` edge function, and the native branches of permission, heading, and data-resolution behaviour. Behaviour that is identical on web and native stays specified in its existing home:

- Every permission and consent ask, and the rules they share — [spec.md](spec.md) § Permissions and Consent
- Heading consumption, calibration gating, and staleness recovery — [spec.md](spec.md) § Compass and Direction Guidance
- Data loading and the `AppData` interface — [spec-data-fetching.md](spec-data-fetching.md)
- Drawing and interaction — [spec-data-rendering.md](spec-data-rendering.md)
- The closed alpha gate — [spec-alpha-access.md](spec-alpha-access.md)

## Status

| Phase | State |
| --- | --- |
| 1. Shell: `native/`, sync, `js/native.js`, service worker skip, API origin, CORS | **Built** |
| 2. Offline data bundled in the binary | **Built** |
| 3. `forest-heading` true-heading plugin | **Built** (Swift and Java, in the app projects) |
| 4. Permissions and polish | **Built**: permissions, portrait lock, icons, launch screen, keep-awake, haptics, native share, website-only links, safe areas. iOS universal links declared (see [Universal links](#universal-links-ios)); Android app links not done |
| 5. Data delta updates | **Built** |
| 6. Submission | Privacy manifest, permission strings, versioning **built**; TestFlight signing workflow **built** (manual); store listings, screenshots, data-safety form and review notes are follow-on work |

`.github/workflows/native-build.yml` builds the apps only when run by hand from the Actions tab (Run workflow, with a platform choice of both, Android or iOS), never on pull requests or merges, and keeps the results as downloadable artifacts for testing: `android-debug-apk` (installs on any Android phone with "install unknown apps" allowed) and `ios-simulator-app` (unzip, then `xcrun simctl install booted App.app`, or drag it onto a running Simulator). Those builds are unsigned; a signed iOS build is made only by running `.github/workflows/testflight.yml` by hand, which uploads it to TestFlight (no App Store review submission), and that is how it gets onto a physical iPhone.

**TestFlight signing.** The upload uses Xcode automatic signing, so each fresh runner makes a new "Apple Development" certificate whose private key is lost with the runner; left standing, it can stop a later run archiving ("Revoke certificate"). Before removing the API key, and even after a failed run, `native/scripts/revoke-run-certificate.js` revokes through the App Store Connect API only the development certificates whose private key is in that runner's keychain. It never touches a distribution certificate, does nothing outside a GitHub-hosted runner, and only warns if it cannot revoke (the upload still counts). A certificate left over from before, or by a runner that was lost, has to be revoked by hand in the Apple Developer portal.

## Chosen Approach: Capacitor

The client is vanilla HTML/CSS/JS with root-relative asset paths (`<base href="/">`), a 2D canvas renderer, and no bundler. Capacitor (8.x) loads exactly those files as local app assets in a native WebView (`WKWebView` on iOS, Android System WebView) and exposes native code through a plugin bridge; with no bundler, plugins are reached at `window.Capacitor.Plugins`. Nothing about the existing client has to change in order to render. Unknown paths fall back to `index.html` in both shells, so the app's own screen URLs (`/nearby/search`, `/settings`, …) survive a reload exactly as Netlify's rewrites make them do on the web.

Alternatives considered and rejected:

- **PWA install only.** Zero effort, but it cannot deliver the reasons this project exists: a `DeviceOrientationEvent.requestPermission()` grant that is re-prompted and lost across relaunches, and no store presence.
- **React Native / Flutter.** A full rewrite of a working, tuned canvas renderer. The rendering work in `js/renderer.js` and the tilt projection in particular are the product.
- **Tauri mobile.** Same shape as Capacitor but a far smaller mobile plugin ecosystem; no advantage here given the app ships no Rust.

Capacitor is reversible: the web deploy on Netlify stays the canonical build, and the native projects consume it. Deleting `native/` leaves the PWA untouched.

## Project Layout

```
native/
  package.json             # Capacitor CLI + plugins (native-only; never the web app's deps)
  capacitor.config.json    # appId uk.eppingforestfinds.app, webDir www
  www/                     # generated by scripts/sync-www.js (gitignored)
  ios/                     # Xcode project (Swift Package Manager, no CocoaPods), committed; ios/App/ForestWatch/ is the Apple Watch app
  android/                 # Gradle project, committed
  resources/               # the oak-on-gold icon and splash PNG sources scripts/generate-app-icon.py writes
  scripts/
    sync-www.js            # builds www/ from the repository by allowlist
    build-widget-data.js   # builds the iPhone widget's data file ("iPhone widgets")
js/native.js               # the only client file that knows about Capacitor
netlify/edge-functions/native-cors.js
```

`native/` holds its own `package.json` so the root project keeps its "no client build step, no external JS dependencies" constraint — Capacitor's dependencies are a native build-time concern and never a requirement for running the web app.

Everyday commands, from `native/`: `npm run sync` (rebuild `www/` and copy it into both projects), `npm run open:ios` / `npm run open:android`, and `npm run assets` after changing the artwork in `resources/`.

`scripts/sync-www.js` selects by **explicit allowlist** over the files git knows about (tracked, plus new files not ignored), never by copying the repository: `app.html` (written as `www/index.html`, the shell's entry), `terms.html`, `cookie-consent.js`, `manifest.webmanifest`, `tree-icon.svg`, `js/*.js` and `css/*.css` except the admin dashboard's, the app-shell images in `css/img/`, and `data/**` except source artwork (`data/icons/src/`), tracking logs and backups. A second list of paths that must never ship (`admin.html`, `js/admin.js`, `netlify/`, `server.js`, `scripts/`, `spec/`, `test/`, the marketing `index.html` and the root `app-links.json`) is checked after selection, so a widened pattern fails the sync loudly. The allowlist is a security boundary, not a size optimisation.

The generated `ios/` and `android/` projects are committed because they carry hand-edited native configuration (permission strings, the privacy manifest, `AndroidManifest.xml`, orientation lock, icons) that `npx cap add` cannot regenerate. The web assets copied into them (`ios/App/App/public`, `android/app/src/main/assets/public`) are gitignored.

## Runtime Capability Layer (`js/native.js`)

Loaded first in `app.html`'s script order, before any request goes out. It exposes one global, `Native`, and nothing else in the client tests for Capacitor directly.

```
Native.isNative                  // true inside the shell (or under the test shim)
Native.platform                  // "ios" | "android" | "web"
Native.apiBase                   // "" on web; the site's origin inside the shell
Native.remoteUrl(url)            // what fetch() does to an API URL (identity on web)
Native.geolocation               // navigator.geolocation on web; the native plugin, same callback API, in the shell
Native.locationPermissionState() // "granted" | "denied" | "prompt" | "unknown", from the Permissions API or the plugin
Native.compassNeedsPrompt        // false in the shell: there is no compass ask to make there
Native.unlockMotionOnFirstGesture(onGranted)
Native.heading                   // null on web; { start(onReading), stop(), setLocation(lat, lon) } in the shell
Native.keepAwake.set(wanted)     // repeat requests dropped; no-op on web (the website uses the Screen Wake Lock API)
Native.keepAwake.supported       // the shell has the KeepAwake plugin
Native.haptics.rail() / .select() / .arrive() / .reward() / .tap() / .celebrate()  // no-op on web
Native.homeShortcuts.set({ walks })  // iOS app-icon quick actions; no-op elsewhere
Native.watch                     // the Apple Watch link in the iOS shell, else null: { send(snapshot), opened(), walkId, onCheckIn(fn), ack(checkIn) }
Native.walkRecorder              // null except in an iOS build with the recorder; see "Recording a walk for Apple Health"
Native.share({ title, url })     // native sheet, else Web Share, else clipboard: "shared" | "copied" | "failed"
Native.websiteUrl(path?)         // the website address of a path (the page's own on the web)
Native.productionOrigin          // the public site's origin on every build (what a share points at, never a preview address)
Native.appInfo()                 // { version, build } in the shell, null on web
Native.treeAlerts                // iPhone app only, null elsewhere; { status(), requestPermission(), start(session), stop(), openSettings(), onOpenTree(fn) } (see Tree alerts)
Native.data                      // null on web; { activeVersion, lastChecked(), resolve(url), checkForUpdates({ force }) }
Native.openLinks                 // iPhone app only, else null; { subscribe(fn) } (see Opening a screen from outside)
Native.siri                      // iPhone app only, else null; { available(), setWalks(walks), setCategories(categories), setSpotlight(items), setTrees(trees), removeWalks(), openShortcuts() }
Native.walkActivity              // null except iOS with its plugin; { isSupported(), start, update, stop, getState, onCheckIn(fn), onOpen(fn), startNearby, updateNearby, stopNearby, getNearbyState }
```

Every accessor is safe on the web and returns the web behaviour unchanged. `Native.isNative` is true when `window.Capacitor.isNativePlatform()` is, or when `window.__FORCE_NATIVE_SHIM__` is set (see [Testing](#testing)). Plugins are reached at `window.Capacitor.Plugins`: `@capacitor/geolocation`, `@capacitor-community/keep-awake`, `@capacitor/haptics`, `@capacitor/share`, `@capacitor/app`, `@capacitor/filesystem`, and the app's own `ForestHeading` and (iOS only) `ForestAuthSession`, `ForestIntents`, `ForestShortcuts`, `ForestWatch`, `ForestAlerts` and `ForestWalkRecorder`, `ForestWalkActivity`.

## Opening a screen from outside

iPhone app only. Two kinds of link open a screen: a universal link, `https://www.eppingforestfinds.uk/<path>` (only that exact host, no port or username), and `eppingforestfinds://open/<website path with query and hash>` (the same scheme as sign-in, host `open`; `auth` links are unchanged). Siri, Shortcuts, the Action button and Spotlight use the second, and later sources should use these too.

- **Delivery.** `js/native.js` adds one `appUrlOpen` listener for every kind of link (Capacitor gives a retained cold-launch event to the first listener only) and also asks `App.getLaunchUrl()`. The launch link arriving both ways is acted on once, and a page reload does not replay it. The latest path is held until the app has booted.
- **`handleOpenPath(path)`** (`js/router.js`). Any other app can open the scheme, so only the app's own screens are accepted (`/nearby`, `/nearby/<slug or search or filter>`, `/walks`, `/walks/<id>`, `/places/…`, `/find/<slug>/`, `/plaques/<slug>/`, `/settings`, `/feedback`, `/community`), with only the `filters`, `from`, `q`, `radius`, `show` and `species` query keys and the hash, except a `report` key (a link never pre-fills the Feedback form). Anything else opens Nearby. A link naming a place, tree or other map item waits for that data, which can arrive after the app has booted (20 seconds at most, and a tap ends the wait). Nothing is done beyond navigating, apart from two one-shot flags.
- **Trail signs.** `/sign/<walk id>`, as a universal link or an `open` link, opens `/walks/<id>?from=sign`, keeping other query keys and the hash (the website redirects `/sign/` to the same address).
- **`/walks/<id>?start=1`** opens the walk and presses its "Start the walk" / "Continue the walk" button (a finished walk just opens). The link is not consent to use location: unless there is already a real location, or location is allowed (the permission is granted and was not declined in the app, or the person said yes in the app before), the stop that button would go to opens without the permission being asked or the stored choice changed, and the stop's own "Use my location to check in" is the ask. Without the walks beta the usual walks-off behaviour applies and nothing is started.
- **`?nearest=1`** selects the nearest of what the link lists, once there is a real location and the data is in. With location refused, or not allowed yet, the app's own location message or ask shows and nothing is selected.
  - `/nearby?nearest=1`: the first Nearby row, as tapping it does (current filters apply).
  - `/nearby/<slug>/?nearest=1` (a category or group) and `/nearby/search?species=<key>&nearest=1`: the one nearest by distance, at any distance (the walking radius never hides it; which way the phone faces does not count). Distances are measured as the app's lists measure them, so far from the Forest they are from High Beach.
  - `/walks?nearest=1`: the walk whose start is nearest.
  - `/nearby/search?q=<words>`: words starting "nearest" or "closest" ("the nearest" too) are a nearest link. When the rest names a category, tree species or walks ("oak tree", "pubs"), it goes as above; otherwise the first result of the app's search for the rest is selected, and with no result the search screen says so.
  - Data still missing after 20 seconds: the nearest of what did arrive.
- A flag is dropped by a newer link, by any tap, key, scroll-wheel or Back, by leaving the screen, or after 20 seconds, so it never fires later.

## Siri, Shortcuts and Spotlight

iPhone app only; website and Android users see no change. No entitlement or signing change.

- **App Shortcuts (iOS 16+, `ForestAppIntents.swift`)**, each opening the app: **Open** (`/nearby`; "Open Epping Forest Finds"), **Nearest find** (`/nearby?nearest=1`), **Start a walk** (`/walks/<id>?start=1`; asks "Which walk?" when none is named), **Search the forest** (asks "What should I search for?", then `/nearby/search?q=<words>`), **Find the nearest** (a category or species with `?nearest=1`; asks "The nearest what?" when none is named) and **Show a category** (asks "What shall I show?" when none is named; with nothing saved yet it opens Nearby). Phrases end with the app's display name, "Epping Forest Finds". With a category or species as X: "Show X in …", "Show me X in …", "Find X in …", "Nearest X in …", "Show me the nearest X in …", "Show nearest X in …", "Find the nearest X in …" and "Where's the nearest X in …". Naming none: "Show a category in …" and "Find the nearest in …" (which ask), "Nearest find in …" and "Show me the nearest find in …". So "Show me the nearest oak tree in Epping Forest Finds" works, as do "Nearest pub in Epping Forest Finds" and "Start the Golden Hill walk in Epping Forest Finds". Siri allows about 1000 phrases, counting a phrase once per name of each walk, category or species, so each category has one synonym (usually its singular, "cafe"), a category with "&" in its title two, the singular and plural ("pub" and "pubs", so "Show pubs" works; "pond" and "ponds"), and each tree species two ("oak tree", "oak"). The app registers the names with Siri at every launch, so an update's phrases work without the saved lists changing. Siri says "Starting the <walk>." and, when there are no walks, "Walks aren't turned on for you yet." Nearest find and Find the nearest say nothing; with location refused the app shows its own location-off message.
- **Walk list.** The web app saves the walks Siri may offer through `setWalks`, nearest first when it has a real location, with a short spoken form where only one walk has it (iOS 17+ synonyms; also matched by name on 16). The list is empty when walks are off.
- **Categories and tree species** (`js/native-index.js`), listed the same for Siri (`setCategories`) and Spotlight: every category and group the app lets the reader browse that has something in it (Trees, Cows and Ponds & streams always), and Walks only while they are on for the person, each under its in-app name; and each tree-guide species that has trees, as "Oak trees", "Beech trees" and so on. A category opens its own `/nearby/<slug>/` page (Walks opens `/walks`), a species opens `/nearby/search?species=<key>`. Each carries singular, plural and everyday words ("pub", "coffee", "tube", "oak tree"). Siri gets one of them beside a category's title (two beside an "&" title) and two beside a species'. Sent once every place (the places load progressively, so a partly loaded list is not sent) and the trees are in. Walks are not held back for them. When walks are turned off, `removeWalks` takes the walks, the Walks category and "Nearest walk" out of Siri and Spotlight at once, without waiting for any map data.
- **Nearest results.** Spotlight also lists "Nearest <one of it>" for each of those categories, species and Walks ("Nearest oak tree", "Nearest pub or bar"), opening its `?nearest=1` link.
- **Search in the app.** Spotlight's "Search in App" (`CoreSpotlightContinuation`) opens `/nearby/search?q=<the words typed>`, with the app running or closed. Siri cannot take free words inside a phrase and Spotlight lists only what was indexed, so roads, trails and anything else unindexed are reached through these two ways into the app's own search.
- **Spotlight** (`setSpotlight`, `js/native-index.js`): walks (only while they are on for the person), the categories and species above, named places and named ponds, lakes and streams; bus stops, events and unnamed items are left out. A walk reads "Walk · <town> · <km> km", a place "<category> · <town>", with its bundled badge or icon, and each place also answers to its categories' words ("pub", "pond"). Sent once the map's water has loaded too. Tapping a result opens its path, with the app running or closed. The index is rewritten only when its content changes.
- **Tree tags** (`setTrees`): every tagged tree as "Tree tag <number>", with its species beneath and only the number as keyword, so species words find the species entry instead. A number on one tree opens that tree; a number several trees share opens Search for it. Untagged trees are left out. They are sent apart from the rest as compact rows, indexed by the shell in batches, and re-sent only when the trees' tags change.
- **Settings** has a "Siri and Action button" section above Appearance, only where the plugin is present and the iOS has App Shortcuts, with **Open in Shortcuts**. Its "Start the Golden Hill walk" phrase is shown only to someone with walks (also if that changes while Settings is open); "Nearest find" always is.

## iPhone widgets

The "Around you" home and lock screen widget (iPhone only). The widget has two inputs, both on the device: a data file built into the app, and the reader's state, which the app hands over. The widget extension draws it.

### Widget data (built)

`npm run sync:www` in `native/` also runs `scripts/build-widget-data.js`, which writes `ios/App/EFFWidgets/Generated/widget-data.json`, the tree tiles into `Generated/trees/` and the pictures they name into `Generated/icons/` (all gitignored). The same input gives the same bytes. Names, filter keys, icons and keys come from the app's own code, run at build time.

```
{ "schema": 1,
  "towns": [{ "slug", "name", "polygons": [[[lon,lat],...]], "badge" }],
  "forest": { "polygons": [[[lon,lat],...]] },
  "items": [{ "key", "kind": "tree"|"place", "name", "lat", "lon", "filter", "icon", "path",
              "story"?, "tag"?, "station"?, "line"? }],
  "treeCells": ["<latIdx>_<lonIdx>"],
  "treeTowns": { "<town slug>": [veteran tree record number] },
  "walks": [{ "id", "title", "town", "km", "minutes", "coins", "badge", "path", "stops": [{ "name", "lat", "lon" }],
              "checkpoints": [{ "name", "lat", "lon", "key" }] }] }
```

- `towns` are in `data/towns.json` order, which is precedence where borders overlap; borders are simplified to about 15 m. `forest` is `data/forest-outline.json`.
- A widget extension has about 30 MB of memory, so veteran trees are not in the core file. Each `trees/<latIdx>_<lonIdx>.json` is `{ "items": [...] }` (the same item shape) for one 0.01-degree cell, `latIdx = floor(lat * 100)` and `lonIdx = floor(lon * 100)`; `treeCells` lists the cells that exist, sorted. `treeTowns` gives each town's tree record numbers (the `NNN` of `tree:rNNN`, by the app's border rule), so visited trees are counted by town without reading a tile.
- `items` are the places (as `data/boot-places.json` builds them) and ponds and streams within the map's reach; tiles hold the veteran trees within it. `key` is the visit-history key (`placeHashKey`; `tree:` plus `treeHashKey`), and for a pond or stream, which the history does not record, its `waterHashKey`. `filter` is the one chip the app names the thing under, so a place matching two filters is listed under one. Places with no filter (gates, benches, toilets) are left out. `path` is `/nearby#place=`, `#tree=` or `#water=`.
- `story` is the plaque inscription or folklore summary, whole, and only when at most 220 characters. `tag` is a numeric tree tag. `station` marks Underground and National Rail. `line` is given only for the stations listed in `data/station-lines.json`.
- **Events and cows are not in the file:** both are live data.
- `walks` are those the app states a length for (a trail with none is left out). `km` and `minutes` use the app's distance and 5 km/h walking pace, including trails whose screen quotes the source's own duration. `checkpoints` are the walk's veteran-tree checkpoints that pay a coin (the app's `checkpointsFor` and `checkpointEarnsCoin`): `lat`/`lon` is the point on the route, `key` the tree's item key. `coins` counts them. The pictures also include the stories and walk-start icons.

### Widget state (shared by the app)

`js/widget-state.js` calls `Native.widget.setState` (`js/native.js`: null except in the iPhone app with the `ForestWidget` plugin; the state crosses as a JSON string, and a failure is swallowed):

```
{ "schema": 1, "updatedAt": ms, "filters": [filter keys], "walksMember": bool,
  "visits": { "<key>": { "count", "lastAt" } }, "activeWalk": { "id", "reached": [stop index], "startedAt": ms } | null,
  "verifiedTrees": ["tree:rNNN"] }
```

It sends when the app starts, when filters are saved, a visit is recorded, history is cleared or switched, walk progress changes, a report is logged, the beta answer arrives or the app's sign-in changes, and when the app is backgrounded; an unchanged state is not sent twice. `visits` is empty while visit history is off, and clearing the history empties it in the widget. `activeWalk` is the most recently started unfinished walk, and null without the walks beta; the widget treats one started more than 24 hours ago as not under way. Signed out in the app (no token), `walksMember` is false and `activeWalk` and `verifiedTrees` are empty, even while the device still holds an earlier beta answer (offline, say). `verifiedTrees` are the trees whose check card already shows this reader's own answer (any entry in the device's reports log), so no coin is on offer; it is empty without the beta. Nothing leaves the device.

### Widget extension (`ios/App/EFFWidgets`)

A WidgetKit extension (`uk.eppingforestfinds.app.widgets`, iOS 17; the app stays on iOS 15) embedded in the app. It offers small, medium, large and lock screen rectangular sizes, and Edit Widget has switches for Nearby, Right here (stories), Walks, Getting home and "Same filters as the app", with its own filter switches for when that is off. `Core/` is Foundation-only and decides every string and row (`test/widget-core.test.js` runs it on Linux); the views only draw it. The bundled `Generated/` folder is the data above, so `sync:www` must run before an Xcode build.

- The app and the extension share the App Group `group.uk.eppingforestfinds.app`. The app's own `ForestWidget` plugin (`App/ForestWidgetPlugin.swift`, one method, `setState`) stores the state there as `aroundYouState` and asks WidgetKit to reload.
- Location: the widget never asks for permission; it reads a position only where iOS allows the app's widgets to (`NSWidgetWantsLocation`). It keeps its last fix in the App Group as `aroundYouLastFix`, so an old position can be shown as "Last seen", and deletes it when location is no longer allowed. The position is used on the device only: it is not sent to Apple's geocoder or anywhere else, so the away header names no area.
- Privacy manifests: the app's and the extension's both declare `UserDefaults` with reason `1C8F.1` (shared through the App Group). The extension declares no collected data.

What the widget says, where the app can differ:

- A tree shows a flat "+2" (verify plus first check or confirmation, [docs/community-points.md](../docs/community-points.md)). This can overstate: the app may pay only 1 (for example a tree whose first checker changed their mind and nobody else has checked). A walk card counts its coin trees less those in `verifiedTrees`.
- Cows and events are live data the widget does not have, so with only those filters on it never says nothing is nearby, and beside other filters its "within 500 m" line speaks of places only. A selected station within 500 m counts as something nearby.

Widget links are `eppingforestfinds://open/<path>`. `js/native.js` opens them.

## Changes to the Existing Client

The full set of native-specific edits to shipped client code. Anything beyond this list is a sign the wrapper is leaking into the app and should be pushed back into `js/native.js`.

1. **`app.html`** — `<script src="js/native.js">` as the first script.
2. **Every location request** (`js/app.js`) goes through `Native.geolocation`, with the same callbacks and the same `error.code === 1` for a refusal.
3. **API calls** — `js/native.js` wraps `fetch` inside the shell so a root-relative `/api/…` or `/.netlify/functions/…` URL goes to `Native.apiBase`. No call site changes; bundled files (`data/…`, `js/…`) still load locally. `NATIVE_API_BASE` at sync time points a build at another deployment (a deploy preview, a tunnel).
4. **Service worker** — never registered inside the shell (`setupPwa`, `js/nav.js`): a cache-first worker in front of bundled files would be a second, stale copy whose update prompt has nothing to wait on. Settings hides the web update line and the refresh buttons for the same reason.
5. **Compass** — `compassPermissionCanBeRequested()` is false in the shell, so the non-blocking location card does not mention compass, the calibration hint never offers a permission action, and the stored grant is never downgraded on launch.
6. **Sign-in** — Settings and Community sign in through the system browser (iOS: the system web authentication sheet, which reuses the person's Safari session) and a bearer token (`Native.auth`, see [Native sign-in (client)](#native-sign-in-client)); where the shell lacks the Browser, App or SecureStorage plugin the app keeps the old signed-out-only behaviour. Settings has no "Merge another sign-in" in the shell.
7. **Heading** — `startNativeHeading()`/`onNativeHeading()` (`js/app.js`) feed the plugin into the compass as `HEADING_SOURCE_NATIVE`, ranked above WebKit's; stopped on pause, restarted on resume.
8. **Walking aids** — `syncNativeWalkingAids()` (`js/app.js`, called from `updateCompassOverlay()` on every fix and selection change) keeps the screen awake (`syncScreenAwake()`, `js/settings.js`, the one owner of `Native.keepAwake`; see Keep-awake under Native UX) and the arrival haptic now comes from the shared arrival moment (`js/arrival.js`, `syncArrival`: 10 m for a tree, the place reach for a place, once per selection) via `appHaptic`, so the tick still plays under reduced motion (only the settle ring is skipped) but not on a fix with accuracy worse than 25 m, and is not played when the walker is already at the find when it is selected ("You're here"; see the arrival line under Details Content Requirements in `spec/spec.md`); a tap on a Nearby list row plays the selection haptic (`js/nav.js`).
9. **Share** — `shareCurrentLocation()` (`js/inspector.js`) goes through `Native.share` with the website address.
10. **Website-only links** — `js/native.js` opens `/`, `/reports/`, `/contribute` and `/terms.html`, and any new-window link, on the website in the system browser: in iOS's WebView a new-window link to a bundle path is handed to the system as a `capacitor://` address that cannot open.
11. **Data** — the `fetch` wrapper also answers `data/…` requests from downloaded copies (`Native.data.resolve`); boot calls `Native.data.checkForUpdates()` once the map is interactive; Settings shows a "Map data" row with "Check for map updates".
12. **Version** — Settings → About and bug reports show `1.0.0 (build) · data vNN` from `Native.appInfo()` and `Native.data.activeVersion` (`setupPwa`, `js/nav.js`).
13. **Safe areas** — the compass and nearby-event banners pinned to the top of the map clear `env(safe-area-inset-top)`.
14. **Opening from outside, Siri and Spotlight** — `handleOpenPath` (`js/router.js`), subscribed at the end of boot; the index builder `js/native-index.js`; Settings' "Siri and Action button" section.
15. **Apple Watch** — `js/walk-screen.js` sends the open walk to `Native.watch` and applies the Watch's check-ins; `walkSnapshotOf` (`js/walks.js`) builds the snapshot (see [Apple Watch](#apple-watch)).
16. **Tree alerts** (iPhone only, `js/tree-alerts.js`) — the one reminder switch in Settings also offers locked-phone alerts; see [Tree alerts](#tree-alerts-iphone-only).
17. **Widget state** — `js/widget-state.js` (loaded before `js/app.js`, cached by `sw.js`) does nothing without `Native.widget`. The stores call `widgetStateChanged()` behind a `typeof` guard: `saveFilterState` (`js/filter-state.js`), the visit log's writes (`js/visit-log.js`), `writeWalkProgress` (`js/walk-progress.js`), and the features answer and reports log (`js/community.js`). See [iPhone widgets](#iphone-widgets).
18. **Shared keys** — `placeHashKey` and `treeVisitKey` live in `js/normalize.js` (moved from `js/app.js`) so the widget's data build writes the keys the app records.
19. **Walk on the lock screen** — `js/walk-snapshot.js` and `js/walk-lockscreen.js` (with a row, a Start/Continue hook and a shared `walkRecordStop` in `js/walk-screen.js`); both do nothing without `Native.walkActivity` (see [Walk on the lock screen](#walk-on-the-lock-screen)), and `js/nearby-lockscreen.js` (its row in `overviewPlacesListHtml`, `js/app.js`; see [Nearby trees](#nearby-trees-on-the-lock-screen)).
20. **No position sent while hidden** — inside the shell `js/tracker.js` sends no location or navigation position while the page is hidden (a locked phone included).

## Permissions Model

The point of the wrapper. The rules are the app's own and identical on every platform ([spec.md](spec.md) § Permissions and Consent): the app asks in its own words before any system dialog, an answer is remembered, the first-run location and usage-analytics choice is one combined action (with separate Settings controls later), and a blocked permission is explained rather than re-asked. What is native-specific:

- **Location: one system dialog, never two.** `navigator.geolocation` inside `WKWebView` shows the app's own location prompt and then WebKit's per-origin "localhost would like to use your current location" prompt on top, every launch. Location therefore always goes through `@capacitor/geolocation` (via `Native.geolocation`), which asks once, through the OS, and is remembered by the OS.
- **Compass: no ask.** Capacitor's `WKWebView` delegate grants device-orientation access without a dialog; WebKit still only accepts `requestPermission()` from a tap, so `Native.unlockMotionOnFirstGesture` collects the grant silently on the first tap of a session and re-attaches the listeners. Android needs no permission for orientation.
- **Foreground only, with one opt-in.** Android and the website use location only on screen. The iPhone app follows the phone in the background only for [Tree alerts](#tree-alerts-iphone-only), which the person turns on; it asks for notification permission only then. There is no foreground service. Another background use is a user-started walk recording (see [Recording a walk for Apple Health](#recording-a-walk-for-apple-health)) which keeps location updates running with the screen locked, under When In Use permission. Android records no walks, so it has no background location and no foreground service. Background location is never used for analytics (see below). Lock-screen cards use it too: iOS alone, and only while the person has a walk or the nearby trees on their lock screen ([Walk on the lock screen](#walk-on-the-lock-screen), [Nearby trees](#nearby-trees-on-the-lock-screen)): "When In Use" permission, started in the foreground, with iOS's location indicator. The cards record no walk or route. No "Always" permission, no Android foreground service; the cards ask for no notification permission.

### iOS (`ios/App/App/Info.plist`)

- `NSLocationWhenInUseUsageDescription` — "Shows where you are on the forest map, points you toward trees and places nearby, records or follows a walk when you ask it to and, if you turn on tree alerts, tells you when you are near a tree."
- `NSCameraUsageDescription` — "Lets you add a photo of a tree tag, sign or place to your report. The photo is only sent if you send the report."
- Portrait only. `ITSAppUsesNonExemptEncryption` false (HTTPS only).
- `NSLocationAlwaysAndWhenInUseUsageDescription` — "Epping Forest Finds uses your location to show you on the forest map and point you toward trees and places nearby. It follows you with your phone locked only while you record a walk, have a walk or nearby trees on your lock screen, or have tree alerts on." App Store Connect asks for it (ITMS-90683); the app never asks for Always.
- `NSHealthUpdateUsageDescription` — "Saves walks you record to Apple Health, with their distance, time and route. Epping Forest Finds does not read your Health data."
- `UIBackgroundModes` `location` (tree alerts, walk recording and the lock-screen cards). Permission stays "While Using".
- `App/App.entitlements`: `com.apple.developer.healthkit` (walk recording), the website's associated domains (universal links and the App Clip), the App Clip identifier and the App Group shared with the widgets.
- `NSHealthShareUsageDescription` is present only because App Store processing asks for it of any app with HealthKit; Health is never read. No `NSMotionUsageDescription` (WebKit's orientation events are not Core Motion activity data).
- `NSSupportsLiveActivities` true (lock-screen walk and nearby trees).

### Android (`android/app/src/main/AndroidManifest.xml`)

- `ACCESS_FINE_LOCATION`, `ACCESS_COARSE_LOCATION`, `INTERNET`; `android.hardware.location.gps` declared not required.
- Portrait only.
- `allowBackup="false"`: nothing is restored from an Android backup onto a new install, so a fresh install always starts from its bundled data (see Delta updates) and never from stale downloaded data or stored settings carried over from another device.

### Hard constraint: background location is for the user, not for analytics

Both stores reject background location whose only beneficiary is the developer, and Play requires a written and video justification describing a user-facing feature. Background location may only ever serve a feature the person turned on and can see working (tree alerts, a walk recording, and the lock screen's walk and nearby trees); usage analytics stays a separate, independently revocable, foreground-only consent.

**Nothing from background location leaves the phone.** The background mode can keep the page running while it is hidden, so inside the app, while `document.visibilityState` is `hidden`: no Capacitor location watch is started, no visit is recorded (`js/app.js`), and the usage tracker reads no position (`trackedLocation()`, `js/tracker.js`). Events queued while the app was on screen may still be sent. `ForestAlerts` itself stores and sends no positions.

## Tree alerts (iPhone only)

A locked iPhone can say when a tagged tree is near. It exists only where `Native.treeAlerts` does (iOS shell with the plugin) and Community is on; the website and Android are unchanged.

**One switch.** Settings → Reminders → **Tree check reminders** (`#communityNudgeToggle`) covers the in-app nudge and these alerts. Its line reads "A nudge to verify trees near you, and earn a coin [coin]." and, while locked-phone alerts are on and nothing blocks them, goes on "Alerts your locked phone when one is a 5 min walk [walk icon] away, and again beside it."

**Opting in.** With the switch on and no opt-in, or while iOS has not yet been asked for notifications or location, a ghost button **Also alert me when my phone is locked** opens the floating ask card (the location invite's card, `showLocationInviteBanner`; **Not now** records no location answer, while accepting records one only when it goes on to ask for location): title "Tree check reminders", "For up to 3 hours after you open the app in the forest, your iPhone follows where you are, even when locked, to spot trees a 5 min walk [walk icon] away. Verify the tree to earn a coin [coin]. This uses more battery. It stays on your iPhone.", **Turn on alerts** / **Not now**. iOS's notification dialog follows only **Turn on alerts**, and so does its location dialog if location has not been asked for yet (the location invite's own request). Until both are allowed the switch's line does not claim locked-phone alerts. The opt-in is `ff-tree-alerts-v1`. Turning the switch off stops the session and clears it.

**Blocked.** Under the switch, a note and **Open iPhone Settings**: "Notifications are off for Epping Forest Finds. Turn them on in iPhone Settings." or, for location denied or not precise, "Alerts need Precise Location. Turn it on in iPhone Settings." Permissions are read again when the app returns to the foreground.

**Session.** The page sends the trees while the app is on screen, measured from a real fix (accuracy within 30 m, under 2 minutes old), on opening or returning, when the filters change, after a report, and after a move of 250 m. Targets are veteran trees with a usable tag that the current filters show (no Trees filter, no alerts, whatever the fix; a temporary view such as `/walks` or a category page counts as the person's own saved filters) and this device has not reported, within 2 km, nearest first. Dense forest holds thousands of them within a few hundred metres, so they are then thinned to at most 2 in each 75 m square of a fixed grid, and at most 3,000 in all, which still covers well over 1 km of a locked walk in the densest parts (a tree that is not sent raises no alert). Every tree chunk is loaded, so the data does not limit this; only trees beyond the map reach (3.5 km from the forest, spec-data-rendering) are left out. Nothing starts, and a running session stops, when none is within 2 km. With a worse or older fix nothing starts and no session is extended: a session still running is only trimmed (measured from where the trees were last measured) or stopped. As soon as fixes on screen turn poor, or none has arrived for 2 minutes, the page says so, and locking the phone then adds no time; the next good fix renews the session. The session ends 3 hours after the app was last on screen with a good fix. A relaunched app has no session until the page sends one. The privacy page (`terms.html` § 1) tells people about this background use of location.

**Alerts** (`ForestAlertsPlugin.swift`; only while the app is in the background, ignoring fixes worse than 30 m or older than 15 s):

| Stage | When | Title / body | Picture and button |
| --- | --- | --- | --- |
| Walk | 60 m to a 5 minute walk (the app's walking speed, straight line) | "Tree {tag} is a {n} min walk away" / "Verify the tree to earn a coin." | The walker with a small coin; no button |
| Beside | within 15 m | "Find tree tag {tag}" / "You’re beside it. Verify the tree to earn a coin." | The coin; **Verify tree** (seal icon, opens the app) |

One alert is on screen at a time (one request identifier). At most one new tree per 10 minutes, except the beside alert for the tree the walk alert announced in the last 30 minutes. Each tree alerts once per stage per 24 hours (kept in `UserDefaults`, which `PrivacyInfo.xcprivacy` declares). Tapping either alert or the button opens that tree's screen, where the person verifies it; nothing is verified for them. A tap that launches the app is held until the page listens and the trees have loaded.

## Recording a walk for Apple Health

iOS only. `ForestWalkRecorderPlugin.swift` (jsName `ForestWalkRecorder`), registered in `MainViewController`, reached through `Native.walkRecorder`. That is `null` on the web, on Android and in an iOS build without the plugin. None of its promises reject.

What the person sees is in [spec-data-rendering.md](spec-data-rendering.md) "Recording a walk for Apple Health" (`js/walk-recording.js`).

- **Only when the person starts it.** `start({ walkId, title })` → `{ started }`, with `reason: "location"` when location is denied, restricted or has Precise Location off. It may show the system location dialog, and never a Health one. Starting the walk already being recorded answers `started: true`; a different walk never replaces one being recorded, but does replace a finished or saved one.
- **Location** — When In Use only, never Always. `ForestWalkLocation.shared` owns one `CLLocationManager` (best accuracy, fitness activity, no automatic pausing) that updates only while a listener is registered, continues with the screen locked and shows the system's location indicator. It is shared by walk features.
- **Filtering** — only fixes 0–50 m accurate and newer than the start are used. Distance grows when a fix is at least 5 m and at least its own accuracy from the last counted point, the reported speed is not standing still (under 0.3 m/s) and the step is not a jump (over 12 m/s). The route is the counted points.
- `status()` and `finish()` → `{ state: "idle" | "recording" | "finished" | "saved", walkId, title, distanceMetres, durationSeconds }`; `finish()` stops listening. A failed call answers `{ state: "idle" }` only.
- `save()` → `{ saved: true, route }` or `{ saved: false, reason: "denied" | "unavailable" | "failed" }`, for a finished walk. Only here does iOS ask to write workouts, routes and walking distance. It saves an outdoor walking workout with its distance and route; `title` is not written to Health. Refusing workouts is `denied`; refusing route or distance saves without it. A failed save keeps the walk for another try; repeat calls never save twice.
- `discard()` drops the walk. `available()` → `{ available }`, whether the device has Apple Health.
- **Write only, on the device.** Nothing is read from Health. The walk is held in memory, written to no file and sent nowhere; its points are cleared once saved.
- **Limitation** — if iOS ends the app, an unsaved walk is lost.


## Walk on the lock screen

iPhone app only (iOS 17 or later; the app still runs on 15.0). The website and Android show none of it. A curated walk can be followed as a Live Activity on the lock screen and in the Dynamic Island; a trail walk (one start marker) is not offered.

**Asking.** The first tap on **Start the walk** / **Continue the walk** opens a sheet: "Follow this walk on your lock screen?", "See your next stop, how far it is and your coins while your phone is locked.", "Your location is used only on your phone, only while a walk is running. It isn't saved or sent.", **Show on lock screen** and **Not now** (closing it is Not now). It is asked once and the answer remembered; either answer carries on into the walk. Yes follows the walk on that and later Start/Continue taps. A row on the walk screen (until the walk is complete), "On your lock screen" / "Location stays on while locked", offers **Turn off** or **Turn on** (which shows the sheet first if it was never answered). Keyboard and VoiceOver focus stays on that button when the row is redrawn, and returns to it when the sheet it opened is answered or closed. If location is refused (the app waits for the answer when it has to ask), or the activity cannot start, the row says so and stays off; any walk followed before stops too, location included, keeping its check-ins.

**Check-ins.** While following, stops and tree checkpoints check in by themselves within 10 m, locked or not; fixes with horizontal accuracy worse than 20 m are ignored. "I'm here" (75 m) stays as before. The native side keeps the check-ins (which item and when, never a position) until the client merges them: when the app returns to the foreground, at launch and on the plugin's `checkIn` event. Merging writes the same stores and sends the same walk events as a tap, changes nothing the second time, and takes only check-ins of the current attempt: **Start again** ends the activity and discards them. Coins still come only from verifying a tree.

**The card.** (On the iPhone; the Watch has [its own layout](#the-card-on-apple-watch).) Walk title; coins "N of M" with the app's coin (hidden when the walk has no coin tree); the next item's name; "distance · walking time · Stop i of n" over the merged stops-and-trees list; a segment per item. In the header row, right of the coins, an outlined **End walk** capsule (none on "Walk complete"; not on the Dynamic Island, the Watch or the nearby-trees card), adding no height. For a minute after a check-in: "Next: <name>" and "Checked in at <name>". Within 10 m of a coin tree just checked in: "You're at a veteran tree", "Checked in · Stop i of n" and a **Verify this tree for 1 coin** link to that checkpoint in the app; once verified, "Tree verified. 1 coin earned". With no good fix in the last 20 s: "Looking for your location", never an old distance (iOS 16.2 also does this if the app stops updating the card). Finished (every stop reached): "Walk complete" / "All stops reached", removed after 15 minutes. Tapping the card opens the app at the item shown. Dynamic Island: compact is a walking icon and the distance, minimal the icon, expanded the distance, coins, next name, "<walk> · Stop i of n" and the segments. Light and dark follow the system on the lock screen, in the app's colours.

**One card.** Following a walk ends the [nearby-trees card](#nearby-trees-on-the-lock-screen).

**End walk.** The card's button opens the app (iOS only lets a new Live Activity start in the foreground). The app merges the check-ins made while locked, stops following the walk (location off, card gone), shows Nearby and, if the answer to the [nearby-trees](#nearby-trees-on-the-lock-screen) question is on, starts that card again; never answered or declined, it stays off. Walk progress and any health recording are kept, and the walk answer is unchanged, so **Continue the walk** follows it again. A tap on an old card for a walk no longer followed only shows Nearby, and the replayed launch link does nothing. The link is accepted only as `eppingforestfinds://end-walk/<id>`.

**Ending.** Location stops and the activity ends on **End walk**, **Turn off**, **Start again**, walk completion, the card being swiped away, the app being closed, or after four hours. Reopening the app within four hours of the start resumes a walk that closing it stopped. After the card is swiped away, Start or Continue puts it back.

**Contract.** `js/walk-snapshot.js` is the one place the client describes a walk in progress (other surfaces reuse it): `{ v: 1, walkId, title, coins: { earned, total }, items: [{ kind: "stop" | "checkpoint", name, lat, lon, reached, stopIndex? | order?, coin?, verified? }], completedAt, updatedAt }`, items in journey order, `coin`/`verified` on checkpoints. The client calls `start({ snapshot, session, metresPerMinute })`, `update({ snapshot, session })`, `stop()` and `getState()` → `{ active, running, session, walkId, checkIns: [{ kind, index, at }] }`; `session` is the attempt's start time. The card opens `eppingforestfinds://walk/<id>?stop=N` or `?checkpoint=N`; its **End walk** button opens `eppingforestfinds://end-walk/<id>`.

**Native.** `App/ForestWalkLocation.swift` is the shared location source (`ForestWalkLocationListener`, `ForestWalkLocation.shared.add/remove`; updates run while any listener is registered). `ForestWalkController.swift` follows the walk and writes the card's words; `ForestWalkActivityPlugin.swift` is its bridge. `EFFWidgets/` is the widget extension (`uk.eppingforestfinds.app.widgets`, iOS 17, one `WidgetBundle`) that lays them out; `ForestWalkActivityAttributes.swift` is compiled into both.

### The card on Apple Watch

With an iPhone on iOS 18 or later and a paired Watch on watchOS 11 or later, the walk card and the [nearby-trees card](#nearby-trees-on-the-lock-screen) appear in the Watch's Smart Stack, in their own small layout (the `small` activity family). On iOS 17 nothing appears on the Watch. This is the iPhone's Live Activity, not the [Watch app](#apple-watch): it updates only when the iPhone sends a new position, and does not turn with the wrist.

A round dial, the distance (unit smaller) and the place's name; below, a segment per item and the coin "N of M". Always the dark tokens. Each text takes one line, shrinking to fit, except the card's own words when there is no distance, which may take two.

| State (chosen by the iPhone) | Shows |
| --- | --- |
| Walking | Arrow on a forest-green disc, up being the direction of travel |
| Standing still, or no usable course | Arrow on an outlined dial marked **N**, up being north |
| At a coin tree just checked in, not yet verified | The coin on a gold card, distance, tree name, "Verify the tree to earn a coin" |
| Checked in within the last minute, or that tree just verified | Tick, "Checked in", "Next: <distance>" |
| Walk finished | Walker, "Walk complete", "All stops reached" |
| Nearby trees | Same layout for the closest tree; "Verify to earn a coin" ("earn N coins" above one) only where a verify of that tree pays, by the same rule as [its lock screen card](#nearby-trees-on-the-lock-screen): none for a tree this device has reported on, or without the community beta. Within 10 m of a tree that pays: as the coin tree, "Verify the tree to earn a coin" (or "N coins") |
| No fix, stale, or no trees close by | Walker (leaf for nearby trees) and the card's own words; no distance or arrow |

**The arrow** points straight at the place (bearing, not a route), from the iPhone's GPS; the compass is never used. Travel-up needs a speed of 0.5 m/s or more and a course accurate to 45° or better. It moves in 15° steps, so small GPS jitter seldom sends a new card; a bearing near a step boundary, or a speed or accuracy near those limits, can still flip it. It needs the same fix as the distance (20 m or better, at most 20 s old). VoiceOver reads it as "north-west" (north-up) or "ahead", "to the right" and so on (travel-up).

The app decides all of this and sends it as the content's optional `glance` (`App/ForestGlance.swift`, compiled into both; `test/forest-glance.test.js` runs its arrow and coin-line rules). The lock screen and Dynamic Island ignore it.

## Nearby trees on the lock screen

iPhone app only (iOS 17 or later), for when no walk is on the lock screen. The website and Android show none of it. It uses the walk's Live Activity and location source.

**Asking.** Once, the first time plain Nearby shows with a real position, trees in the reader's filters, no walk followed and no other dialog open (a new badge or rank card included): "Show nearby trees on your lock screen?", "See the closest trees that match your filters, and get asked to verify one when you are within 10 m.", "Location stays on for up to 3 hours and is used only on your phone.", **Show on lock screen** and **Not now** (closing it is Not now). The answer is remembered. After it, Nearby has a row under the filter rail, "Trees on your lock screen" / "Location stays on for up to 3 hours", with **Turn off** or **Turn on** (which does not ask again). Keyboard and VoiceOver focus stays on that button when the row is redrawn. It is not on town or category pages, or while a walk is followed. Refused location, or an activity that cannot start, is said in the row in the walk's words, and it stays off.

**The card.** (On the iPhone; the Watch has [its own layout](#the-card-on-apple-watch).) "Trees near you" and "Stops at HH:MM". The closest tree (the app's tree icon, "<species>, tag N" in the Roboto Slab heading face, "40 m · < 1 min" bold in forest green with the walking figure, and its "+N" coin chip), then the next two as ruled rows with their walking time, the figure and their chips, of those within the reader's walking radius. Within 10 m: the tree icon, "You're at an <species>", "Look for tag N", the chip and a full-width capsule link "Verify the tree to earn a coin" ("earn N coins" when the tree pays more than one). "+N" is what a verify of that tree pays now, by the check card's rule; for a tree this device has already reported on, the card offers no coins (no chip or link), matching the Nearby list. Without the community beta there are no chips, no link and no coin wording. Nothing within the radius, or trees filtered off: a greyed tree icon, "No trees close by" / "We'll show one when you get near". No fix from the last 20 s with accuracy of 20 m or better (or no list yet): the greyed icon, "Looking for your location" / "Trees show once your phone knows where you are", also once the card has gone stale. The card uses the design's light and dark panel colours and keeps within iOS's 160 pt: one line per tree and heading, and Dynamic Type stops at Large with rows of further trees, xLarge without. Its tree, walking figure and coin are small copies in the widget extension's asset catalog (132, 48 and 64 px at 3x), because iOS can refuse to start a Live Activity whose images are larger than the space it is shown in. The link, and tapping the card, open the app at that tree (`eppingforestfinds://tree/<key>`, the `#tree=` key). Dynamic Island: a leaf, the closest distance, and expanded the tree ("<species> · tag N"), its distance, and within 10 m "You're at an <species>" with a "Verify this tree for coins" link.

**Which trees.** Register trees with a tag, follow the saved Nearby filters, without those this person has verified on this device. The app hands the native side the nearest 300 within 5 km with what each pays, and a new list whenever the position (about 100 m), filters, walking radius, reports, the community's checks, the first adventure or beta access change while the app is visible. While locked the phone chooses from the last list.

**Ending.** **Turn off**, three hours, the card being swiped away or the app being closed (reopening within the three hours resumes it). Following a walk on the lock screen replaces it (one card at a time); it comes back, if it was on, when the walk is ended with the walk card's **End walk**, not when the walk ends any other way. No position is saved or sent.

**Contract.** `js/nearby-lockscreen.js` (`nearbyLockStart()` and `nearbyLockStop()` are the one place it starts and stops) calls `startNearby({ list, session })`, `updateNearby({ list, session })`, `stopNearby()` and `getNearbyState()` → `{ active, running, session }`; `list` is `{ v: 1, coins, withinMetres, trees: [{ key, name, tag, lat, lon, coins? }] | null }`, null meaning not known yet. A tree's `coins` is what a verify of it pays now; it is left out when that is nothing (no community beta, or a tree this device has already reported on). `App/ForestNearbyController.swift` chooses and writes the card's words.

## Native Heading Plugin (`forest-heading`)

Lives in the app projects, not an npm package: `native/ios/App/App/ForestHeadingPlugin.swift` (registered by `MainViewController`, the root view `SceneDelegate` installs) and `native/android/app/src/main/java/uk/eppingforestfinds/app/ForestHeadingPlugin.java` (registered in `MainActivity`). The iOS `ForestAuthSessionPlugin.swift` (sign-in, see [Native sign-in (client)](#native-sign-in-client)) follows the same pattern: an in-app `CAPBridgedPlugin` registered next to it in `MainViewController` and listed explicitly in the Xcode project's `project.pbxproj`. The heading plugin exists because `webkitCompassHeading` is magnetic-north only, unsmoothed, and — as documented in [spec.md](spec.md) § Compass and Direction Guidance — stops firing on iOS and does not reliably resume.

- `available()` → `{ available }`; false without a magnetometer, so the client keeps WebKit's `deviceorientation` rather than nothing.
- `start()` → `{ started }` / `stop()`; Android also stops itself on pause.
- `setLocation({ latitude, longitude })` → the declination Android needs for true north (iOS corrects itself and ignores it). The client re-sends it only after a move of 0.1° or more.
- `heading` event `{ trueHeading, magneticHeading, accuracy, timestamp }`; `trueHeading` is negative until there is a position to correct from, and the client uses `magneticHeading` until then; `accuracy` is degrees, negative when unreliable.
- **iOS** — `CLLocationManager.startUpdatingHeading()` with a 1° filter, portrait reference, and `locationManagerShouldDisplayHeadingCalibration` returning `true` so the OS runs the figure-8 calibration.
- **Android** — `TYPE_ROTATION_VECTOR` at `SENSOR_DELAY_GAME`, corrected with `GeomagneticField`, sent at most every 50 ms and only on a change of 0.5° or more; accuracy from the rotation vector's own estimate, else the sensor status. Held upright (screen more than 60° off flat) the azimuth is taken from the direction the back of the phone faces (`remapCoordinateSystem(AXIS_X, AXIS_Z)`), because the top edge points at the sky there and its azimuth is unstable.

The plugin replaces the heading *source*, not the pipeline: the existing smoothing, heading-up rotation, radar cone and tilt projection consume the same value. A reading at or under `NATIVE_HEADING_TRUSTED_ACCURACY_DEG` (25°) skips the calibration gate (`applyCompassReading(…, { trusted })`); an imprecise but valid one goes through it as WebKit's do. Negative or missing/non-numeric accuracy marks a reading unusable: it is ignored before source promotion, calibration, or freshness updates. Heading fields must also be finite numbers; an unavailable true heading falls back to a valid magnetic heading. The staleness watchdog (`recoverStalledCompass`) returns early for a native source. WebKit's orientation events still supply beta for the 3D tilt.

## Native UX

- **Orientation** — portrait only, matching `manifest.webmanifest`.
- **Name** — on iPhone the name is "Epping Forest Finds" (capacitor `appName` and `CFBundleDisplayName` of the app, widgets, Watch app and App Clip, and the purpose strings, screen text and messages that send the person to iPhone or Watch Settings). Android (`app_name`, `title_activity_main`) and the PWA stay "Forest Finds". The Home Screen has room for about 12 characters, so iOS is expected to truncate the label.
- **Icon and launch screen** — the installed icon is the PWA's: the oak leaf on the gold gradient tile, generated by `scripts/generate-app-icon.py` (`spec-icons.md`, "Generated app icon assets") straight into `native/resources/` and the iOS and Android projects, never a separate drawing. iOS is full bleed and opaque; Android is an adaptive icon (gold background layer, transparent oak foreground inside the safe zone, no insets) plus round and legacy icons. The launch screen is the same icon tile (the oak on the rounded gold tile, about 30% of the screen's short side) centred on the app's `#24382f`, which still matches the WebView background, so there is no white flash before first paint. On Android only (iOS is unchanged: its storyboard splash is not held), the launch screen is held (`SplashScreen.setKeepOnScreenCondition` in `MainActivity`) until the WebView's first page has loaded or 3 s have passed, whichever comes first, so a failed load never hangs it. The theme `AppTheme.NoActionBarLaunch` sets `windowSplashScreenBackground` (the `splash_background` colour in `res/values/colors.xml`, the same `#24382f` as the capacitor `backgroundColor`) and `postSplashScreenTheme` (the normal app theme the activity switches to when the splash is released). On Android 12+ the system draws the launcher icon on that green background. Below Android 12 the launch theme's `android:background` drawable (`splash.png`) is the window background behind the splash colour; the API 30-or-lower cold-start check below is what confirms what shows. A load slower than 3 s can still show the green WebView before the web app's loading overlay (`spec.md` § Loading Experience). This is native-only, so no Playwright `snapshot:` test can reach it (a documented native-only exception to screen-state snapshot coverage, `docs/agents/testing.md`; the stand-in is the manual device checklist below). The generator writes `resources/splash.png` and `splash-dark.png` (2732) and overwrites every iOS `Splash.imageset` and Android `drawable*/splash.png` at its existing size (non-square screens centre the tile on the green canvas, sized by the short side). `npm run assets` just runs the generator; there is no SVG source or sharp/`@capacitor/assets` step.
- **Keep-awake** — the screen is held awake the whole time the app is open and in front, on every screen (Nearby included), not only on a walk. **Settings → Appearance → Keep screen on** (`.settings-switch`: "Stays awake while the app is open. Uses more battery.") is on by default and switches it off; the choice is kept on the device (`ff-keep-screen-on-v1`, `"0"` = off; held for the session when storage refuses). It is released in the background and held again on return (`wireKeepScreenOn()`). The website and `app.html` in a browser do the same through the Screen Wake Lock API; where neither exists there is no switch. A refused request is asked again on the next return to the app, not on every location fix. There is no switch on the walk page.
- **Haptics** — `appHaptic` (`js/haptics.js`) plays each tick natively. In the iPhone app (and the Android shell) every tap on a control (button, link, switch, choice, summary) is felt as a light impact, from one delegated listener (`wireTapHaptics()`); a control with a tick of its own plays only that one, and taps on text or the map background are not ticked. Picking a pin or Nearby row, a filter chip (not on a walk page, where the chip's tap is the ordinary one) and a visit stamp landing are light impacts too; coins landing and a badge, rank or patch card opening are a medium impact; arriving at the find is a success notification (once per find). Verifying a tree (at the tap), reaching a walk stop (including the one that finishes it) and walking ticking off a walk checkpoint (once per tick, however many it covers) play the **celebration**: four heavy impacts 80 ms apart and then a success notification, about 0.4 s. Other ticks asked for while it plays are dropped, as is the coin tick as that check's coins reach the total (2.5 s). It is built from impacts, not the plugin's `vibrate(duration)`, which releases its haptic engine as soon as it returns. The website has no vibration for verify, checkpoint or plain taps.
- **Share** — the native share sheet, always with the website address so a link shared from the app opens for anyone. The share button shows whenever the plugin is there (`Native.canShare()`), even in a WebView that exposes neither `navigator.share` nor the clipboard.
- **Home Screen quick actions** (iOS only; web and Android are unchanged) — long-pressing the app icon offers, titles only and in this order, **Nearby** (`/nearby`), **Walks** (`/walks`) and **Search** (`/nearby/search`). Walks is there only while the walks beta is on for the person (`walksEnabled()`), and leaves again when it goes off; before the feature answer is known the last known one stands (kept in `ff-native-shortcut-walks-v1`), and a first launch offers Nearby and Search. All are set at run time (no `Info.plist` items), so they appear once the app has been opened. `js/native.js` names the titles, paths and icons; `js/app.js` `applyFeatureGates` asks for them; `ForestShortcutsPlugin.swift` sets `shortcutItems`. A tap, on a cold launch or while running, is turned by `SceneDelegate` into the deep link `eppingforestfinds://open<path>`, delivered as the App plugin's retained `appUrlOpen`. Icons are monochrome vector template imagesets (`Shortcut*.imageset`, 35x35) in the asset catalog: the nav's pin and magnifier, and a route line for Walks.
- **Android system bars and cost** — the app targets an edge-to-edge window, so insets come from `--safe-top` / `--safe-bottom`, the larger of `env(safe-area-inset-*)` and the `--safe-area-inset-*` variables Capacitor injects for WebViews older than 140 (which report `env()` as 0). On Android the shell adds `html.native-android`: `backdrop-filter` blur is off, the canvas device pixel ratio is capped at 2 and its bitmap budget at 4 MP (9 MP elsewhere).
- **Android back button** — the WebView handles it, and the web router already gives it the right behaviour ([spec.md](spec.md) § URL / navigation state).
- **Follow-on (with signing):** Android app links on the production domain (`assetlinks.json`), which need the Play signing certificate, are not done. iOS universal links are below.

### Universal links (iOS)

A shared website link opens the installed iPhone app; without the app it opens the website as before.

- `/.well-known/apple-app-site-association` (repository root, served as `application/json` by `netlify.toml`) lists `applinks` for `CD4APQ3QUT.uk.eppingforestfinds.app`. It is an allow list of `components`: `/nearby` (or `/nearby/`) with a fragment naming a selected thing (every `SELECTION_ROUTES` parameter, and the old `walk=` form), a place's own `/find/<slug>/` or `/plaques/<slug>/` page, a walk's `/walks/<id>`, and a trail sign's `/sign/<id>`. An old `/find/<slug>/` address that `netlify.toml` redirects is excluded, so the website opens and redirects it. Everything else stays in the browser, including bare `/nearby`, the walks list, the `/find/` and `/plaques/` indexes, `/find/events/`, `/beta*` and `/api/*`. A new selection parameter or shareable page needs a component here (`test/universal-links.test.js`).
- The app claims `applinks:www.eppingforestfinds.uk` (`ios/App/App/App.entitlements`). Only `www`: the apex redirects and Apple does not follow redirects for this file.
- The app receives the link (`SceneDelegate` passes it to Capacitor) and opens the linked tree, place or walk, whether it was running or not ([Opening a screen from outside](#opening-a-screen-from-outside)).

## App Clip

A trail sign's QR code (spec.md "Arriving from a trail sign") can open a small iOS app, without installing anything, that shows the same walk. It is the `Clip` target (`native/ios/App/Clip/`, bundle id `uk.eppingforestfinds.app.Clip`, iOS 16, SwiftUI, no Capacitor and no third-party packages), embedded in the `App` target and built with it (including by `native-build.yml`). Apple's limits apply: 15 MB uncompressed for a physical code on iOS 16, no custom URL scheme registration, no CoreMotion (so no compass or 3D view; the web view refuses motion access), when-in-use location only.

- **Invocation.** The address arrives as a browsing-web `NSUserActivity`. Only `https` on `www.eppingforestfinds.uk` or `eppingforestfinds.uk`, path `/sign/<id>`, id `a-z 0-9 -` is accepted (`WalkInvocation`); a shared `/walks/<id>` link is not. The page loaded is `/walks/<id>?from=sign`, where the site's own `/sign/` redirect leads, built from the id alone. Opened with no address (from the home screen) it says to scan a trail sign.
- **Walks are not advertised.** Until the server has said "member", and for everyone who is not one, no screen mentions a walk or a private beta. With no stored token it shows "Sign in to Epping Forest Finds" with "Sign in" and "Not now". "Sign in" runs the [native sign-in](#native-sign-in-server) in `ASWebAuthenticationSession` (PKCE verifier and state checked as in `js/native.js`) and keeps the bearer token in the Keychain, this device only, until it expires; cancelling returns to that screen. "Not now" shows the website.
- **Membership.** Every opening with a token asks `GET /api/features`. `community: true` opens the walk. A sure "no" is confirmed with `/api/auth/me`: a token the server no longer knows returns to "Sign in", otherwise the website is shown, with no refusal message. Offline, an error or `unsure` shows "Couldn't check your account" with "Try again" and "Not now", never a refusal. These calls send no `Origin`, so CORS does not apply to them.
- **The web view.** For a member only, `beta-gate.js` runs before the page: it sets the page's own feature cache (`ff-features-v1`) and answers the page's `/api/features` request itself, so the walk is not closed by the page having no session. A redirect to `/` (where the [alpha gate](spec-alpha-access.md) sends a full load of a gated screen) reloads the walk. Everyone else gets the website with nothing injected and a non-persistent data store (nothing a member's view cached can reach it), so it behaves as on the web: the walk address lands on Nearby. The token never reaches the page, so the page is signed out either way (no account or coins there). The web view stays on the site: other links open in Safari. The page's sign-in link (`/api/auth/login`, for example Settings) runs the native sign-in instead, asking who is signing in when a token is already held (switching account). Other `/api/auth/*` addresses are refused. The Clip has no sign-out: the token stays until it expires, another account signs in, the server stops accepting it or iOS removes the Clip. A page that fails to load shows "Couldn't load the walk" (a member) or "Couldn't load the page", with "Try again". `/walks/<id>` itself is not gated.
- **Stored data.** The token in the Keychain; the page's own local storage (walk progress) in the web view. Neither moves to the full app. The Clip ships the app's `PrivacyInfo.xcprivacy`.
- **Domain.** `.well-known/apple-app-site-association` lists the Clip under `appclips`, as `CD4APQ3QUT.uk.eppingforestfinds.app.Clip` (served as JSON, `netlify.toml`). The `applinks` beside it (see [Universal links](#universal-links-ios)) claim `/sign/?*` too, so an installed app opens a sign itself.
- **Still needed before a scan works:** the App Clip experience in App Store Connect for the URL prefix `https://www.eppingforestfinds.uk/sign/`, and a released (or TestFlight) build. 
- **Installed full app.** iOS launches an installed full app instead of the Clip for the same invocation; the app opens `/sign/<id>` as `/walks/<id>?from=sign` (see [Opening a screen from outside](#opening-a-screen-from-outside)).

## Data Bundling

Every dataset ships inside the binary, so the app is fully offline on first launch with nothing to download except live cows.

- The sync strips whitespace from every JSON/GeoJSON file and rounds GeoJSON geometry to 6 decimal places (≈11cm); properties are never touched.
- The first-screen places file (`data/boot-places.json`) is bundled as it is. Its record of each source file includes a hash of the file's canonical text (parsed, coordinates rounded to 6 places, re-serialised), which the re-serialised bundled copies share with the website's, so the page's idle check against the boot file passes and a native launch does not rebuild every place from the sources (spec-data-fetching.md "First-screen places file"; `test/boot-places-equivalence.test.js`). A downloaded data update that changes a landmark, folklore or business file still fails the check, and the places are rebuilt from the sources.
- `local-roads.geojson` and `local-environment-buildings.geojson`, opportunistic in the service worker, are bundled too.
- **Size (measured 27 Oct 2026):** 187 files, 58.1 MB on disk, about 9.5 MB compressed — well inside Apple's cellular download limit, so the fallback of leaving tree chunks out of the binary is not needed. Re-measure when a large dataset is added; the sync prints the total.

### Delta Updates

The weekly data refresh reaches the app without a store release.

- `scripts/generate-data-manifest.js` (part of `npm run build`, so every deploy) writes `data/manifest.json`: `{ dataVersion, generatedAt, files: { "<path>": { bytes, sha256 } } }` over every `data/**/*.json|geojson` except tracking logs and backups. `scripts/lib/data-manifest.js` is the one implementation; `sync-www.js` uses it to bundle the same manifest, for the source files, at `www/data/manifest.json`, and writes `window.__FOREST_FINDS_BUNDLE__ = { dataVersion, generatedAt }` into the entry page ahead of every script.
- `netlify.toml` serves `/data/*` with `Access-Control-Allow-Origin: *` (the data is public) and `/data/manifest.json` with `no-cache`.
- Once the map is interactive, at most once a day (and not under Data Saver) unless asked from Settings, `Native.data.checkForUpdates()` compares the website's manifest with the bundled one plus earlier downloads, downloads only the changed files, rejects any whose SHA-256 differs from the manifest, writes each to app storage (`Directory.Data`, `data-updates/<sha256>.<ext>`) and records it in `localStorage["ff-native-data-v1"]` one file at a time, so an interrupted update leaves a consistent mix of whole, verified files. The data release is only recorded as current once every changed file has been adopted.
- From the next launch, the `fetch` wrapper answers those paths from the downloaded copies (`Capacitor.convertFileSrc`); a running session never changes data underneath the loaded map. Downloads that an app update's bundle has caught up with, or that the website no longer lists, are dropped; and every download is ignored once the binary's `generatedAt` differs from the one they were made against.

## Networking

- `Native.apiBase` is `https://www.eppingforestfinds.uk` unless the sync was given `NATIVE_API_BASE`.
- Requests from the shell are cross-origin (`capacitor://localhost` on iOS, `https://localhost` on Android). `netlify/edge-functions/native-cors.js` answers their preflight (methods `GET`, `POST`; request header `Content-Type` only, whatever the preflight asks for) and adds `Access-Control-Allow-Origin` for those two origins only, on `/api/*` and `/.netlify/functions/report-missing-data`. Every other origin passes through untouched; credentials are never allowed; `/api/admin/*`, `/api/auth/*` (except the four native sign-in paths below) and the community rebuild/validate endpoints are excluded in `netlify.toml`.
- Everything reached over the network already degrades offline (tracker queue, cached cows), and offline is the normal case in the shell.

### Native sign-in (server)

A PKCE-style code handoff over the custom scheme `eppingforestfinds://auth`; the provider's callback stays the existing https `/api/auth/callback`, so no new Allowed Callback URL is needed.

1. The app opens `GET /api/auth/login?native=1&challenge=<base64url SHA-256 of its verifier, 43 chars>&nstate=<opaque, 16-64 chars [A-Za-z0-9_-]>` in the system browser. Anything malformed, or combined with `admin`/`merge`, is a `400` text response. Both values are sealed in the signed state cookie; no user-supplied address is ever a redirect target.
2. After the provider exchange, the callback sets no session cookie and answers `302 Location: eppingforestfinds://auth?code=<code>&state=<nstate>`, or `?error=failed&state=<nstate>` on a provider failure or cancellation. A callback with a missing or mismatched state falls back to the ordinary web failure.
3. `POST /api/auth/native-token {code, verifier}` (verifier 43-128 chars of `[A-Za-z0-9._~-]`) returns `{token, name, picture?, account, expiresAt}`. The code is a signed, stateless payload (`kind: "native-code"`, 2 minutes) whose single use is enforced by recording its `jti` in the community store; if the store is unavailable the exchange fails closed. Every failure is the same `400 {"error":"invalid_request"}`.
4. The token is a signed bearer (`kind: "native"`, 30 days) sent as `Authorization: Bearer <token>`. `auth.sessionFrom` accepts it alongside the `ff_session` cookie (cookie wins); the cookie path accepts only payloads with no `kind`, the bearer path only `kind: "native"`, so codes, state cookies and admin cookies are never sessions.
5. `POST /api/auth/native-logout` revokes the token's `jti` in the store and returns `{ok:true}`. Endpoints that read a session (`auth/me`, `auth/link`, the community overlay, features, beta redeem, the tracker's beta tag) go through `auth.sessionFromStore`, which treats a revoked token, or a store that cannot be read, as signed out (fail closed). The provider-side logout stays web only.
6. CORS: of `/api/auth/*` only `/api/auth/native-token`, `/api/auth/native-logout`, `/api/auth/me` and `/api/auth/link` are opened to the two native origins. `Authorization` is an allowed request header (named, not echoed) on those and on the endpoints that read the session: `/api/community/overlay`, `/api/features`, `/api/beta/redeem` and `/api/track` (already open under `/api/*`); nowhere else. `/api/auth/me` answers `503 {error}` for a bearer token whose revocation cannot be checked (store unreadable), so the app can tell "cannot tell" from signed out; `/api/auth/link` and the other readers still fail closed to signed out. Login, callback and logout are browser-navigated and never CORS-enabled; still no credentials.

7. **Rate limit**: `native-token` allows 30 exchanges per client IP (Netlify's `x-nf-client-connection-ip`) per hour, counted before any verification so wrong guesses count too, kept in the community store document `native-token-rate` (`lib/report-rate-limit.js`, the report limiter's storage and keying). A real sign-in is one exchange, so 30 leaves room for retries and for a group sharing one address. Over the limit it answers `429 {"error":"rate_limited"}` with `Retry-After` (seconds to the next hour); there is no per-device or site-wide cap, which would let one caller lock out everyone. If the limit store cannot be read the check is skipped (the single-use record already fails closed on the same store).
8. **Pruning**: `auth-native-prune-scheduled` (daily, `netlify.toml`) deletes `native-code-used/<jti>` and `native-revoked/<jti>` records whose `exp` has passed, at most 2000 deleted per run. Keys of both prefixes are listed page by page (never fully listed first), interleaved, so unexpired records never hide expired ones behind them; one run looks at no more than 20000 keys and stops listing there. Unexpired records, and any record without a numeric `exp`, are kept; failures are skipped and retried next run. Keys and contents are never logged.

### Native sign-in (client)

`js/native.js` (`Native.auth`, null on the web and without the `Browser`, `App` and `SecureStorage` plugins) is the only code that touches the plugins; `js/community.js` and `js/settings.js` draw the states.

- **Start**: offline it fails at once ("You're offline. Sign in when you're back online.") and opens nothing. The note goes, with its Try again, when the network returns (the `online` event), and nothing is started on the person's behalf: the normal Sign in button is back. Otherwise it makes a PKCE verifier (32 random bytes, base64url) and an `nstate` (24 random bytes) with `crypto.getRandomValues`, and opens `/api/auth/login?native=1&challenge=…&nstate=…` with the system browser, never the app's WebView. A new attempt discards the previous one.
  - **iOS** uses the app's own `ForestAuthSession` plugin (`ForestAuthSessionPlugin.swift`): `open({url, callbackScheme})` runs an `ASWebAuthenticationSession` (`callbackURLScheme` `eppingforestfinds`, `prefersEphemeralWebBrowserSession = false`) and resolves `{url}` with the callback link; `cancel()` dismisses a live sheet. `@capacitor/browser` is not used because SFSafariViewController no longer shares Safari's cookies, so a person already signed in to Auth0 in Safari would retype their password; the web authentication sheet shares that session, so they only confirm the system "Sign In" prompt. The plugin refuses any address that is not `https`. The callback link goes through the same Return checks below. A rejection with code `cancelled` (the person dismissed the sheet) is a cancel, not an error; any other rejection is the failed state. The client uses the plugin whenever it is present and Browser, App and SecureStorage still are required.
    - **Bounded sheet**: an open sheet is limited to 5 minutes per attempt (`AUTH_SHEET_TIMEOUT_MS`). If the same attempt is still pending then (for example the app was backgrounded mid-sheet), the sheet is dismissed and the attempt is the failed state with Try again. The timer is cleared when the sheet finishes, cancels or is replaced; the Browser/`appUrlOpen` path has no such bound.
    - **Which account**: the sheet shares Safari's cookie jar, so it signs in as whichever Auth0 account Safari already holds. The system prompt names the app and the site's host but not the account. Android Custom Tabs already behave this way with Chrome's session. Adding `prompt=select_account` to the native login is a possible follow-up if testers hit the wrong account.
  - **Android** (and any build without the plugin) uses `@capacitor/browser` (Chrome Custom Tabs, which already share Chrome's cookies) and the `appUrlOpen` link, unchanged.
- **Return**: `appUrlOpen` links (and, on iOS, the sheet's callback URL) are acted on only if they are exactly `eppingforestfinds://auth` (no path, port or credentials), an attempt is pending and `state` equals its `nstate`; anything else is ignored silently and leaves the pending attempt alone. A matching link consumes the attempt (single use), closes the browser sheet, then `POST /api/auth/native-token {code, verifier}`. `error=` or a refused or unreachable exchange is the failed state ("Sign-in didn’t work. Please try again." and a "Try again" button). The browser reporting it closed without a link is a cancel, not an error, after an 800 ms grace (Android reports the tab closing before it delivers the intent). Cancel in the app does the same. On iOS the sheet has already closed when `ForestAuthSession.open` resolves, so a callback URL that does not match the pending attempt (wrong state, address or path) is the failed state with Try again, not left pending; the Android/Browser path still ignores such a link.
- **Verifier and state live in memory only.** If the OS kills the app mid-sign-in the return link is ignored and the person taps Sign in again; persisting the verifier would put a secret on disk for a rare case. For the same reason `getLaunchUrl` is not consulted (a cold-start link can never have a pending attempt).
- **Token storage**: `@aparajita/capacitor-secure-storage` 8.0.1 (Capacitor 8 plugin; Keychain on iOS, Android Keystore-encrypted storage; no iCloud sync unless asked, which it is not), used through its raw `internalGetItem/SetItem/RemoveItem` bridge methods because the page has no bundler. Record under key `ff-native-session-v1`: `{token, name, picture?, account, expiresAt}`. No localStorage fallback: without the plugin sign-in is not offered. Its Swift source uses no required-reason APIs (Keychain only), so `PrivacyInfo.xcprivacy` is unchanged.
- **Bearer**: the `fetch` wrapper adds `Authorization: Bearer` only to `Native.apiBase` requests for `/api/auth/me`, `/api/auth/link`, `/api/auth/native-logout`, `/api/community/overlay`, `/api/features`, `/api/beta/redeem` and `/api/track` (the paths the server's CORS grant allows it on, Native sign-in (server) 6), so the app sees the same account-level data as the web. Never to another origin or any other path.
- **Discard**: a 401 on those paths, `/api/auth/me` answering `signedIn:false`, or an `expiresAt` in the past at launch drops the token (storage and memory); points stay on the device, and Community says "Your sign-in ended. Sign in again to keep your coins with you." until the next sign-in attempt (or the next launch). A 5xx or network failure does not: the token is kept and the account it names is shown signed in (also offline).
- **Startup**: reading the stored token is bounded to 4 s; a keystore that does not answer only costs that launch its sign-in (nothing stored is discarded, and a late answer is still adopted). A stored record that turns out stale (invalid or expired) is dropped only when no session exists by the time the read answers: a late answer never deletes the record of a sign-in completed meanwhile. Sign out forgets the token at once, records it in a revoke queue, then asks `/api/auth/native-logout` (8 s) for that token only, from memory even if the queue could not be written, unless the device knows it is offline; it does not wait for other queued tokens, not even for a launch or `online` flush that is still sending them: the queue is locked only for short read-modify-write steps, never across a request, so the signing-out token is stored at once, and a flush removes only the tokens it resolved, never overwriting entries added meanwhile; a token being sent is never sent a second time at once; every keystore call on the queue (read, write or remove) is bounded by the same 4 s, so a call that never answers counts as failed and the chain moves on; a queue the keystore cannot read (an error, or no answer within the bound) is never overwritten, while a stored value that is not a list (corrupt) counts as empty and is replaced by the next write, and the signing-out token is still sent from memory; an unreachable server does not keep the person signed in. The queue (`ff-native-revoke-v1` in the same secure store, `[{token, expiresAt}]`, at most 5, expired entries dropped) holds only what the revoke needs and is retried on the `online` event and once at launch after the stored session is read, one request per token, and the same token is never sent twice at once (two different tokens may be in flight together); repeated `online` events share the flush already running, and one made while it runs asks for a single further pass afterwards, so a token queued after the running pass read its list is still sent. An entry leaves the queue on a 2xx or a 4xx other than 404/408/429 (already revoked, invalid or expired); a network failure, 5xx, 404 (more likely a bad deploy or routing than a refused token), 408 or 429 keeps it for the next retry.
- **Screens**: Community's account line and Settings → Your account (the first section, where Sign in, "Try again" and "Signing in…" are the filled primary button) show Sign in (reusing the web copy), "Signing in…" (disabled) with Cancel (Cancel goes once the link is back and the code is being traded), Try again plus the failure note, and the signed-in card with Sign out (Community's title-panel link, Settings' button); signed in is the same as on the web. A token gained or lost re-asks `/api/auth/me` and redraws. After a sign-in, an open Settings screen also asks `/api/features` again with the new token, and says when that account is not in the beta (spec.md, Settings).
- **Native config**: iOS `CFBundleURLTypes` scheme `eppingforestfinds`; Android `MainActivity` (already `singleTask`) has a VIEW/DEFAULT/BROWSABLE intent filter for scheme `eppingforestfinds`, host `auth`. A custom scheme needs no Associated Domains or `assetlinks.json` and no store configuration; the provider's Allowed Callback URLs are unchanged.

## First-launch sign-in card

A one-time invitation inside the native app for someone who is already in the beta (`js/beta-notices.js`, `nativeSigninCardOffer()` / `showNativeSigninCard()`). It is a sign-in invitation, not a system-permission ask, and follows the ask rules in `spec.md` "Permissions and Consent": the app's own words first, a plain **Not now**, and nothing repeated.

- **When.** Only inside the shell with sign-in support (`Native.auth` non-null), only while `Native.auth.status` is `signedOut` once the stored session has been restored (`Native.auth.ready`), and only until it has been answered once per install (`localStorage` `ff-native-signin-card-v1`, written when **Sign in** or **Not now** is tapped, or Escape pressed, or sign-in completes elsewhere; storage that cannot be written falls back to once per page). Never on the web.
- **Never stacked.** It takes the floating `#consentBanner` slot, the same one the first-run card, the OK notices and the 3D offer use, so it cannot sit on another card. It waits until first-run map setup (and its location and cookies card and any OK notice it leaves) has ended, the "You're in the beta" welcome has closed, and no location invite is up. It is offered, with first call on the slot ahead of the 3D offer, at the end of boot, when first-run setup ends, when the beta welcome closes and whenever another card leaves the slot (`hideNoticeCard`). Placement is one call: `nativeSigninCardOffer()`.
- **Copy** (one constants block, `NATIVE_SIGNIN_CARD_COPY`): title "Already in the beta?", body "Sign in to continue as you.", **Sign in** / **Not now**. The app cannot know whether the person signed in on the website, so the copy asks and never claims they did.
- **States.** **Sign in** calls `Native.auth.start()`. While the browser or sign-in sheet is open the primary reads "Signing in…" (disabled) and the secondary becomes **Cancel** (gone once the code is being traded), and Cancel returns to the invitation. A failure shows the same sentences as Community ("Sign-in didn't work. Please try again." or "You're offline. Sign in when you're back online.") with **Try again** and **Not now**. Signed in closes the card with no extra toast. **Not now** records the key and closes; Settings and Community still offer Sign in as before.
- **Accessibility.** The card is a labelled group (`aria-label` "Already in the beta?"); focus moves to the primary on show and returns to where it was (or the current nav tab) on close; Escape is **Not now**; targets, motion and dark mode come from the shared card styles (44px actions, reduced motion respected, theme variables).
- **Screen readers.** The banner is shared with other cards and is not a live region, so while the card is shown its two buttons carry `aria-describedby="consentBannerText"`: whichever button holds focus reads the body, or the failure or offline sentence, with its name. The link is removed when the card closes or is replaced.
- **Focus during sign-in.** Focus never falls to the page: while the browser is open it moves from the disabled **Signing in…** to **Cancel**; once the code is being traded (no Cancel) it goes to the card itself (`tabindex="-1"`); a failure returns it to **Try again**. During the code exchange the primary (reading "Signing in…") and the card keep their `aria-describedby` link to the original body text, and nothing new is announced.
- **Offline.** The card is offered even offline (the person may be on a train). Offline shows nothing until **Sign in** is tapped; then the offline line and **Try again** appear and nothing opens.
- **One chance.** The key is written at the **Sign in** tap, so a failed or abandoned first attempt never brings the card back; Settings and Community still offer sign-in.
- **Tests.** `test/e2e/42-native-signin-card.spec.js` (behaviour, plus `"snapshot: native sign-in card ..."` for invitation, signing in, exchanging, failed, offline and dark invitation on desktop and mobile). The `skipOnboarding` helper pre-answers the card so other native specs are unaffected; this spec opts back in with `window.__ffSigninCardOn`.

## Apple Watch

A first version of a Watch app (`native/ios/App/ForestWatch/`, SwiftUI, watchOS 10 or later, bundle id `uk.eppingforestfinds.app.watchkitapp`, embedded in the iPhone app) that follows the walk open on the iPhone. It uses the Watch's own GPS and compass; the phone needs no background location.

### Screens

Dark tokens on black, stop names in the system serif. A walk's title and one progress bar per stop (green reached, gold next, grey to come) top every screen but "No walk yet".

| State | Shows |
| --- | --- |
| Following | An arrow turning with the wearer's heading (direction of travel on a Watch with no compass, none when standing still there), the distance in the app's format (`240m`, `1.2km`), the stop name |
| Wrist down | The same, dimmed, the arrow grey |
| Arrived | Numbered badge, stop name, "You’ve arrived", **I’m here**; one wrist tap per stop |
| Checked in | Tick, "Stop N of M reached", "Next", the next stop's name, **Next stop** |
| Walk finished | Tick, "Walk finished", the walk's title and "All M stops reached" |
| Weak signal | Spinner, stop name, "Waiting for a clearer location fix" |
| No walk yet | Walking figure, "Open a walk on your iPhone". Also after **End walk** |
| Location refused / Precise Location off | What to turn on in the Watch's Settings |
| Health refused | Once per launch, that the arrow stops when the wrist is down and how to change it; **Continue** carries on, and everything works while on screen |

### Rules

- **End walk.** Following, Arrived and Weak signal have a quiet **End walk** button below the screen, reached by scrolling. It ends the workout session and location updates and shows No walk yet. The walk stays ended, across relaunches and through progress updates, until the iPhone sends a snapshot with a newer `openedAt` (the walk screen opened anew, or **Start again**) or a different walk. Progress already made is kept.
- **Arrival** matches the phone's check-in rule (`js/walks.js`): within 75 m, lost again beyond 90 m, on a fix accurate to 75 m and no older than 2 minutes. Anything else is Weak signal, and neither gains nor loses the stop.
- **Automatic check-in.** A fix within 10 m of the next stop, accurate to 20 m or better and no more than 15 seconds old, checks the walker in: one haptic tap, the stop is marked reached and sent to the iPhone as **I'm here** does, and the "checked in" screen (or Walk finished) shows. **I'm here** within 75 m stays for a weaker fix.
  - A stop checks in once. While the "checked in" screen is up nothing else checks in, so a following stop also within 10 m waits for **Next stop** (kept across a relaunch).
  - **Next stop** need not be tapped: a fix good enough to check in by itself that puts the walker more than 15 m further from the checked-in stop than they were at the check-in clears the screen too, so **I'm here** from 40 m away keeps the screen until more than 55 m away (the distance is kept across a relaunch; after a check-in on a weaker fix, it is taken from the first good one). If the next stop is already within 10 m at that moment, it does not check in by itself until the walker has been more than 15 m from it.
  - After "Start again" on the iPhone, a stop does not check in by itself until the walker has been more than 15 m from it. The same applies to the next stop when the one before it was reached on the iPhone.
- **Next stop** matches `walkNextStopIndex`: the first stop not reached after the last one reached, wrapping.
- **Stops only.** Tree checkpoints are in the snapshot but not shown, so N and M count stops alone and can differ from the phone's numbering on a walk with checkpoints. Coins show only as the coin-earned moment below.
- **Coin earned** (`CoinMoment.swift`, `CoinMomentView.swift`). When a snapshot for the same walk has a higher `coins.earned` than the one held, a short overlay (about 2.4 seconds) plays over the walk screen: the app's coin springs up and spins once, throws green and gold leaves and a gold ring, shows "+N" (the difference) and drops away. One success haptic on receipt, left out if a check-in or arrival tapped in the last 2 seconds. Never on the first sight of a walk's coins, a walk change, a decrease or an ended walk. A snapshot with `coins.total` 0 is ignored (the iPhone sends that until the coin trees have loaded), and so is a rise in one sent more than 2 minutes earlier. With the screen not active, the moment plays when it next is, if within 2 minutes, otherwise it is dropped; several waiting are added together. **Reduce Motion**: the coin and "+N" only fade in and out. VoiceOver announces "1 coin earned" or "N coins earned". A tap dismisses it.
- **Background.** While a walk is being followed the app runs an outdoor-walking `HKWorkoutSession`, started only while the app is on screen and ended when the walk is finished, cleared or stale. No workout is saved to Health (no workout builder). **End walk** ends it too. Only one workout session can run on a Watch, so starting this one ends another app's.
- **Stale walk.** A walk with no snapshot or Watch check-in for 12 hours is no longer followed (No walk yet) until it is opened on the iPhone again.

### Phone and Watch

- **Phone to Watch**: when a walk screen opens and on every change of its progress (including "Start again"), the client sends `{ v: 1, walkId, title, coins: { earned, total }, items: [{ kind: "stop" | "checkpoint", stopIndex (stops only), name, lat, lon, reached }], completedAt: ms | null, updatedAt: ms, openedAt: ms }` (`openedAt`: when the walk screen was last opened or started again, 0 if not since the app launched; added by `Native.watch`) as JSON in `WCSession.updateApplicationContext` (only the newest is kept). `walkSnapshotOf` (`js/walks.js`) is the one builder. A tree verified with the walk screen closed sends it too, when that tree pays a coin on the walk the Watch follows.
- **Watch to phone**: a check-in is `{ walkId, stopIndex, checkedAt }` through `transferUserInfo`, which is queued until the iPhone app runs; `ForestWatchPlugin` (`App/ForestWatchPlugin.swift`, registered by `MainViewController`) keeps it in `UserDefaults` until the client acknowledges it, and hands over those still kept each time the client listens. The client ignores one made before that walk was last started again (`ff-watch-resets-v1`; **Start again** also drops any still waiting), and otherwise stores it (`ff-watch-checkins-v1`) until the walks have loaded, then records it exactly as "I'm here" does (stop, walk completion, walk events, redraw), with the walk screen open or not; a stop already reached is ignored. No distance check is repeated on the phone.
- **Merging**: the Watch marks its own check-ins reached at once, so it works with the phone away, and keeps them until a snapshot shows them reached. A snapshot that un-reaches a stop, or one with nothing reached sent after a check-in was delivered, is "Start again" and clears them.

### Permissions and privacy

The Watch asks for location while in use, and Health permission to run a workout (no Health data is read or written). Both asks happen only once a walk is being followed, and Health is asked at most once per launch. Location stays on the Watch. `ForestWatch/` has its own `Info.plist` (`WKBackgroundModes` `workout-processing`, `UIBackgroundModes` `location`), HealthKit entitlement and privacy manifest; the iPhone app gains neither.

### What can only be tested on a real Watch

The Watch app's screens have no automated tests, and the Linux dev environment cannot compile them: `native-build.yml` is the first compile. The walk state's coin rules are covered by `test/watch-coins.test.js` (compiled with swiftc through `native/test-watch`). The phone side is covered by `test/native.test.js` and `test/e2e/121-apple-watch.spec.js` with a fake plugin. Check on a paired iPhone and Watch:

- The app installs with the iPhone app and shows its icon; opening a walk on the iPhone brings it to the Watch.
- The arrow points at the stop as the wrist turns, and the distance falls while walking.
- Walking onto a stop checks in without a touch, wrist up and wrist down, with one tap (also when it had already tapped on reaching 75 m), and the iPhone shows it. Note how often the fix is good enough (within 10 m, accurate to 20 m), in the open and under trees; where it is not, **I'm here** works.
- Two stops close together: the second waits for **Next stop**. "Start again" on the iPhone while standing on a stop does not check it in again until you have walked away and come back.
- The last stop checks in by itself, shows Walk finished, and the tap is still felt with the wrist down.
- With the wrist down for several minutes the screen stays on the walk, dimmed, and arriving still taps the wrist.
- A check-in with the iPhone away (or its app closed) appears on the iPhone when it is next opened, once.
- "Start again" on the iPhone clears the Watch, including when a Watch check-in made before it arrives afterwards.
- Check in a stop, leave **Next stop** alone and walk on: the screen clears by itself and the following stop checks in.
- Tap **I'm here** well short of a stop (about 40 m): the "checked in" screen shows and stays while you stand still, and clears by itself only after walking more than 15 m further away.
- **End walk** (scroll down) shows No walk yet, the arrow and workout stop, walking onto a stop does nothing, and opening the walk on the iPhone again brings it back.
- Refuse location, and separately Health: the stated screens show, and without Health the arrow still works on screen.
- The workout session ends when the walk finishes, nothing appears in Health or Fitness, and battery use over a one-hour walk is acceptable.
- Smallest and largest Watch sizes: no clipped names or buttons.
- Verify a coin tree on the iPhone (from the walk, and from the tree's card with the walk screen closed): the Watch taps once and plays the coin moment with the right "+N"; nothing covers **I'm here** afterwards, and a tap dismisses it early.
- With the wrist down when the coin is earned, the tap is felt at once and the moment plays on raising the wrist within 2 minutes, and not after.
- The leaves, ring and "+N" fit on the smallest Watch; with Reduce Motion only fades; VoiceOver says "1 coin earned".

For the [Smart Stack card](#the-card-on-apple-watch) (iPhone on iOS 18 or later):

- The custom layout appears, not the compact one, with nothing clipped at 41 mm; the lock screen and Dynamic Island are unaffected.
- Nearby trees: the coin line matches the iPhone card's "+N", and there is none for a tree already reported on.
- Walking, the arrow points the right way relative to travel; standing still it shows **N** and points correctly.
- The coin picture, the Roboto Slab distance and the gold background render on the Watch.
- VoiceOver reads the arrow's direction; with the iPhone app stopped, the card drops its distance and arrow.

## Not in the first release

- **Opening website links in the Android app.** On Android a shared website link opens the website; on iOS see [Universal links](#universal-links-ios). Website-only pages open in the system browser on both.

## Versioning and the Update Story

The web build's cache markers and their bump workflow ([agents.md](agents.md) § Technical Constraints) are unaffected. Inside the shell there is no service worker, so the app code version is the store version, changed only by shipping a build, and the data release moves on its own through delta updates. `native/package.json`'s `version` is the one source of the store version: Android's `versionName` reads it at build time, and CI passes it to Xcode as `MARKETING_VERSION` (the Xcode project's own value is kept equal, checked by `test/native.test.js`). The build number is the CI run number (`NATIVE_BUILD_NUMBER` / `CURRENT_PROJECT_VERSION`), 1 on a local build. Settings → About and bug reports show `1.0.0 (build) · data vNN`.

## Closed alpha

The alpha gate ([spec-alpha-access.md](spec-alpha-access.md)) guards the website's HTML. The app binary carries the app itself, so while the alpha is closed the binaries are distributed only through TestFlight and Play internal testing, never a public store listing.

## Testing

- **Unit** — `test/native.test.js` (in `npm test`): `js/native.js` executed against a fake Capacitor (web identity; API URLs sent to the site and bundled files kept local; the plugin behind the browser's callback API, including refusal vs time-out codes and clearing a watch; permission states; the silent first-tap motion grant); the sync's output (entry page is the app, nothing forbidden ships, every file `app.html` links and every dataset the service worker caches is present, geometry-only rounding); and the CORS edge function (both native origins, preflight never reaching the function, only `Content-Type` granted as a request header, no grant for any other origin, no credentials).
  It also covers the heading adapter (one listener however often started, location re-sent only after a real move), keep-awake (each change sent once), share (the website address), app info, the walk recorder wrapper (`null` outside an iOS build with the plugin; failures answer plainly); the walk screen's recording states run against a fake plugin in `test/e2e/121-walk-recording.spec.js`, and data updates (only changed files downloaded, a checksum mismatch never adopted, files used from the next launch only, at most one check a day, downloads dropped after an app update).
- **BDD** — `test/e2e/40-native-shell.spec.js` runs the client's native branches under `__FORCE_NATIVE_SHIM__` with fake plugins: location only through the plugin, no service worker, no compass card, live data from the site's origin, no web update controls, the native heading turning the map and outranking WebKit's, keep-awake, the arrival haptic, one tick per tap and the celebration for verifying, checking in and checkpoints, share with the website address, website-only links opening in the browser, and Settings' version and map-data rows. `test/e2e/41-native-signin.spec.js` covers native sign-in with fake Browser, App and SecureStorage plugins (and, for the iOS path, a fake `ForestAuthSession` whose sheet the test ends with a callback, `cancelled` or another error) and route-mocked `/api/auth/*`: sign in, wrong state ignored, cancel, failure and retry, offline, restore, sign out (server reachable or not), a rejected token, Settings, the bearer going only to the session-reading endpoints, no Cancel mid-exchange, a remembered sign-in surviving an unreachable or 503 `/me`, and the "sign-in ended" line; plus `"snapshot: ..."` tests for signed out, signing in, failed, offline, ended and signed in (Community, signed in also in dark) and signed out, signing in, failed, offline and signed in (Settings, signed in also in dark); the controls reuse the web's classes and theme variables, so dark needs no CSS of its own. The unit suite also covers the PKCE challenge against the RFC 7636 vector, replay and state checks, and token scoping. The no-plugin fallback copy is covered by the two `40-native-shell` specs, whose shim has no sign-in plugins. The ask rules themselves are covered on the web in `test/e2e/39-permission-asks.spec.js`.
- **Opening from outside** — `test/native.test.js` covers link delivery, the cold-launch de-duplication and the single listener; `test/e2e/130-open-from-siri.spec.js` covers the flags, the refused paths, what is sent for Spotlight and Siri (categories, species, tree tags, ponds, walk gating) and that it opens, and the Settings section (with `"snapshot: settings Siri and Action button"`). `test/e2e/131-open-from-link.spec.js` covers shared tree and place links and a trail sign's link. The Swift half is covered only by the manual checklist.
- **Tree alerts** — `test/e2e/121-tree-alerts.spec.js` runs the page's half with a fake `ForestAlerts` (ask order, switch off, blocked states, which trees are sent, tap to tree, no position recorded while hidden, web and Android unchanged, and `"snapshot: tree alerts ..."` for the offer, ask card, on and both blocked states); `test/tree-alerts.test.js` the target rules. The alert rules are Swift only and have no automated test: use the checklist below.
- **Lock-screen walk** — `test/walk-lockscreen.test.js` (snapshot, iOS-only gating, the card's link), `test/tracker.test.js` (no position while hidden) and `test/e2e/121-walk-lock-screen.spec.js` with a fake `ForestWalkActivity` (sheet, row, merge, restart, relaunch, link, nothing on web or Android; `"snapshot: walk lock screen ..."` for the sheet and both rows).
- **Lock-screen nearby trees** — `test/e2e/122-nearby-lock-screen.spec.js` (sheet, row, list, filters, verified, walk replaces it, relaunch, expiry, link, nothing on web or Android; `"snapshot: nearby lock screen ..."`).
- **Build** — `.github/workflows/native-build.yml` compiles both apps and keeps installable artifacts.

**Manual device checklist** — before each store submission, since nothing automated covers the native half:

- Fresh install in airplane mode: full map and tree data available.
- Exactly one system location dialog, and only after tapping the app's own "Enable location"; refusing leaves a usable map and is not asked again unprompted; Settings → Privacy → Use my location brings the dialog back while the OS still allows it, and explains where to turn it on once it does not.
- No compass dialog on iOS; the map turns with true north (check against a known bearing); heading survives screen off/on and backgrounding; the OS calibration prompt appears when the magnetometer needs it.
- The screen stays on with the app open on any screen and locks normally with **Keep screen on** off; backgrounding releases it.
- "Hey Siri, open Epping Forest Finds" opens the app on Nearby.
- Haptics on a real iPhone (the simulator has none), with System Haptics on: every button, tab, switch and row taps lightly, once; coins landing and a badge card feel firmer; arriving gives the success pattern once; Verify, "I'm here" and walking onto a walk checkpoint give the longer celebration.
- Tree alerts (real iPhone, outdoors): **Turn on alerts** shows one iOS notification dialog and no location dialog; with the phone locked, the blue location indicator shows, a walk alert arrives for a tree within a 5 minute walk and the beside alert replaces it at the tree, each with its picture; **Verify tree** and a tap on either alert open that tree, also after the app was swiped away from memory but the alert was left on screen; no alert while the app is on screen; no second new tree within 10 minutes; nothing after 3 hours or after the switch goes off, and the indicator goes; notifications off and Precise Location off show their notes; Settings → Battery is reasonable for an hour's walk.
- Share from a find opens the native sheet with a `https://www.eppingforestfinds.uk/…` link; the Privacy Policy link opens in the browser.
- Universal links (iOS, signed build, after the site is deployed): tapping a shared tree, place, plaque or walk link in Messages or Notes opens the app; a `/beta` link and the bare `/nearby` link open in the browser; with the app deleted the same links open the website.
- Settings → About shows `1.0.0 (build) · data vNN`; after a data release on the website, "Check for map updates" downloads it and the next launch shows the new data version.
- Home Screen quick actions (iOS device or Simulator; the Swift cannot be compiled in the Linux dev environment): open the app once, long-press its icon and check Nearby, Walks (beta only) and Search with their icons; tap each from a cold start (app swiped away) and while it is running in the background.
- Sign in with an existing session (real devices): on iOS with the person already signed in to the site's Auth0 login in Safari, tapping Sign in shows one system "Sign In" confirmation and finishes signed in with no password; on Android with a Chrome session, the Custom Tab likewise finishes with no password. Cancelling the iOS system sheet (or closing the Custom Tab) returns signed out with no error line. The iOS plugin cannot be compiled or run in the Linux dev environment: run `native-build.yml` manually and check this on a device before relying on it.
- Sign in on iOS and Android (real devices): the system browser (iOS: web authentication sheet) opens, finishing the provider login returns to the app signed in (including the redirect to the custom scheme, and Chrome Custom Tabs on a cold and a warm app); closing the browser leaves no error; airplane mode shows the offline line; sign out then sign in again; kill the app mid-sign-in and the return link does nothing; the token survives a relaunch and is gone after sign out.
- Walk recording (real iPhone, iOS): start a walk, lock the screen and walk; the location indicator shows and distance grows; standing still adds none. Finish and save: the Health sheet appears only now, and Fitness shows the walk with its route. Refusing route or distance still saves the walk; refusing workouts reports denied.
- Usage analytics asked once alongside the first-run location choice; "Not now" sends nothing (verify no `/api/track` requests).
- Siri, Shortcuts and Spotlight (iOS 16+ device): the six shortcuts appear in the Shortcuts app; each Siri phrase works with the app running and closed; "Start a walk" asks which walk; "Show me the nearest oak tree", "Nearest pub", "Show cows" and "Find oak trees" work (also straight after an app update); Spotlight finds a category, a species, a tree tag, a pond and a pub; the Action button runs Nearest find; a Spotlight walk and place result open their screen from cold and warm; walks leave Spotlight when turned off; the sign-in return link still works.
- Android back button walks the screen history and exits at the end.
- Android cold start on an API 31+ device and an API 30-or-lower device: no blank or white frame between tap and first paint; the launch screen releases once the first page has loaded; with the first page load blocked or delayed (a debug build that blocks or delays the first page, or a remote `server.url` pointing at an unreachable host; airplane mode alone does not stall it because Capacitor serves the bundle locally) it still releases after about 3 s rather than hanging.
- Walk on the lock screen (real iPhone, not compiled or run in the Linux dev environment): accept the sheet, lock the phone and walk. Check the card in light and dark, the Dynamic Island's three forms, a stop and a tree checking in within 10 m, "Looking for your location" under poor signal, the verify link and card tap (app running and closed), Turn off, End walk (app running and closed, then the nearby card returning; header height on a small phone), Start again, completion leaving after 15 minutes, swiping the card away, closing the app, refused location and Live Activities switched off; the blue location indicator shows only while following; on iOS 15 nothing is offered.
- Nearby trees on the lock screen (real iPhone, not compiled or run in the Linux dev environment): accept the sheet, lock and walk. Check the card and Dynamic Island in light and dark, the three trees, "You're at …" within 10 m with and without the beta, "No trees close by", "Looking for your location", the verify link (app running and closed), Turn off, the three-hour stop, swiping away, closing the app, and a walk replacing it.
- Oldest supported OS on both platforms; one small and one tall screen (the tilt horizon is screen-height dependent).
- App Clip (real iOS device; its native screens have no automated test): see each state, and check that none mentions a walk before the server has said "member": no sign scanned (opened from the home screen), sign in, sign-in failed, signing in, checking account, couldn't check, couldn't load the walk, couldn't load the page. Also scan a second sign while the sign-in sheet is up, then finish signing in: the second sign's walk opens.

## Store Submission Requirements

### Apple guideline 4.2 (minimum functionality)

A WebView wrapper with no native value is rejected under 4.2. The review notes must say concretely what the app does natively: fully offline datasets updated in the background without a network requirement, OS-remembered while-in-use location, a walk or the nearby trees shown as a Live Activity with its location background mode, `CLLocationManager` true heading driving a live heading-up map, wake lock during navigation, haptics and native share.

Built: `ios/App/App/PrivacyInfo.xcprivacy` declares precise location, product interaction, a device id and error diagnostics (analytics, only after the in-app usage-analytics consent; the device id also goes with reports and community requests as app functionality) and name, user id, photos, other user content and report location (app functionality: signing in and sending a report). All are linked to the person or device and none is used for tracking. The App Store Connect privacy answers must match. Outstanding: App Store screenshots at every required size, age rating, and the privacy policy URL (`/terms.html`).

### Google Play

Data-safety form matching the same three data types. Play's prominent-disclosure rule is met by the app's own location step and invite, which always precede the system dialog. Target API level must meet the current Play requirement at submission.

### Both

- The admin dashboard is never in the binary (sync allowlist + forbidden list, asserted by `test/native.test.js`).
- A data-deletion path for the tracker's device id: today by email request ([terms.html](../terms.html) § 7); an in-app deletion action is needed before a public listing.

## Non-Goals

- No change to the web build's behaviour, dependencies, or "no client build step" constraint.
- No framework, bundler or TypeScript in the client.
- No native UI on the phone: every pixel stays in the canvas renderer and the existing DOM. The exceptions are the Watch app and the [App Clip](#app-clip)'s few screens.
- No push notifications (tree alerts are local ones), no native map SDK, no raster tile downloads.
- No iPad or tablet layout work beyond not being broken.
