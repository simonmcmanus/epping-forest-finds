# Epping Forest Finds PWA Specification

Build a static, offline-capable PWA for exploring veteran trees, nearby places, transport links, and live cow positions around Epping Forest.

The app is lightweight, dependency-free on the client, and runnable directly from this folder via a local static/proxy server.

## Detailed Specs

This top-level spec provides the product overview. Implementation details are split into focused specs with a clearly defined data interface between them:

- **[spec-data-fetching.md](spec-data-fetching.md)** — Fetching, loading, normalizing, and caching all data sources. Defines the `AppData` output interface.
- **[spec-data-rendering.md](spec-data-rendering.md)** — Drawing, interaction, and UI. Consumes the `AppData` interface from the fetching layer.
- **[spec-native.md](spec-native.md)** — iOS/Android native wrapper: the Capacitor shell, the `js/native.js` capability layer, native heading and permissions, bundled data and delta updates, store submission requirements.

All specs live in the `spec/` folder at the project root.

The repository automation for Claude pull-request review and remediation is
described in [spec-claude-pr-review.md](spec-claude-pr-review.md).

All specs should be kept in sync with every change.

## Product Goal

Provide a fast, mobile-first field map that still works in poor signal conditions:

- Show offline veteran tree, boundary, and local POI data.
- Overlay live cows and pastures (anything more than 3.5 km from the forest outline is left off the map and out of search and Nearby).
- Guide users to selected targets with heading-aware arrows and route lines.
- Keep navigation fluid and user-controlled when the inspector is minimized.

## Data Sources

### Local offline files

- `data/trees/index.json` and `data/trees/chunk-*.json` (preferred chunked veteran tree register)
- `Veteran_Tree_Register.json` (full-file fallback)
- `Veteran_Tree_Register.enriched.with_named_trees.json` (legacy enriched fallback)
- `data/town-trees/index.json` and `data/town-trees/chunk-*.json` (beta: public-realm and protected trees in Chingford, Woodford, Wanstead, Leytonstone, Walthamstow and Leyton, from Open Government Licence sources; fetched by area, see spec-data-fetching.md "Town trees")
- `data/epping-forest-land.geojson`
- `data/epping-buffer-land.geojson`
- **Landmarks (split into category files for GitHub size limits):**
  - `data/local-landmarks-food.geojson` - food & drink (~500 features)
  - `data/local-landmarks-transport.geojson` - transport stops (~520 features)
  - `data/local-landmarks-gates.geojson` - gates & barriers (~1,600 features)
  - `data/local-landmarks-facilities.geojson` - parking, benches, toilets (~1,100 features)
  - `data/local-landmarks-historic.geojson` - historic sites (~60 features)
  - `data/local-landmarks-tourism.geojson` - tourism info (~90 features)
  - `data/local-landmarks-misc.geojson` - misc landmarks (~45 features)
- `data/local-paths.geojson`
- `data/local-roads.geojson`
- `data/local-environment.geojson`
- `data/epping_forest_folklore_locations.json` (enriched historical/cultural data)
- `data/events.json` (time-bound events at a fixed location — fairs, guided walks, markets — merged into the map's landmarks; see "Events" below)

### Local landmarks extraction (OpenStreetMap via Overpass)

Query file: `data/local-landmarks.overpassql`

Includes:

- **Food & Drink:**
  - pubs/bars
  - cafés/tea huts
  - restaurants (named)
  - shops: convenience stores, supermarkets, groceries, greengrocers, butchers, bakeries, delis, farm shops, pastry shops, confectioneries, kiosks
- **Transport:** train-related points, bus stations, bus stops, taxi points
- **Access infrastructure:** gates, entrances, parking, toilets, benches, cycle parking, drinking water
- **Tourism & Historic:** named tourism/historic places (including monuments, attractions, viewpoints, museums, picnic sites)
- **Heritage:** historic sites, archaeological sites, memorials, ruins, castles
- **Fountains:** `amenity=fountain` (splash pads are left out)

**Distance filtering:** Features are filtered to within an 8-minute walk (467m) of the Epping Forest boundary at walking speed of 3.5 km/h. Historic places inside a town border are kept however far they are from the forest, as are the reviewed places in the `included` list of `data/landmark-corrections.json` (rule under "Which places the importers keep" in `spec/spec-data-fetching.md`).

### Paths and bridleways extraction (OpenStreetMap via Overpass)

Query file: `data/local-paths.overpassql`

Includes:

- paths and footways
- bridleways
- byways and permissive paths
- waymarked trails where OSM tags are present
- cycleways and tracks
- named trails/paths where OSM has names/refs

### Roads extraction (OpenStreetMap via Overpass)

Query file: `data/local-roads.overpassql`

Includes:

- Major roads only (motorways, trunk, primary, secondary)
- Filtered for performance to prevent browser freezing
- Distance-filtered to within walking distance of forest

**Performance optimizations:**
- Roads data is filtered to major types only during load
- Processing happens in batches of 500 roads to prevent UI blocking
- Rendering limited to 2,000 roads per frame
- Roads are not drawn when zoomed out too far (< -0.5 zoom level)
- 8-second timeout on loading to prevent indefinite hangs

### Environment extraction (OpenStreetMap via Overpass)

Query file: `data/local-environment.overpassql`

Includes:

- hydrology lines and water/wetland areas; lakes that OpenStreetMap maps as multipolygon relations (query in `data/local-environment-relations.overpassql`) are areas with their islands as holes, so the flat map, the ponds list and search, and routing have them
- nature designations and protected areas

### Live data

- Nofence open data API (same-origin proxy): `/api/cows?center=<lon>,<lat>`
- Upstream source pattern: `https://account.nofence.no/api/open/data/?center=<lon>,<lat>`

Cow requests use a fixed center coordinate (not user location) and refresh every 5 minutes. Because every visitor asks the same question, the proxy's successful answers are shared at Netlify's edge for a minute (`Netlify-CDN-Cache-Control: s-maxage=60, stale-while-revalidate=30`, varied on `center`), so Nofence sees about one request a minute however many people have the app open; a position can therefore be up to about 90 seconds older than Nofence's own (a minute fresh, plus at most 30 seconds served while the edge refreshes). Errors are never cached, and the upstream call gives up after 6 seconds. The proxy accepts only the app's own centre (any other `center` is a 400), so nobody can miss the shared copy, and reach Nofence on every request, by varying it. Live bus and train departures (`/.netlify/functions/transport-departures`) are shared the same way per stop (`s-maxage=30, stale-while-revalidate=30`, so at most about a minute old), with a 4-second limit on each TfL call; set `TFL_APP_KEY` in Netlify, since without it every visitor shares TfL's small anonymous allowance (the function logs a warning once). The function accepts `lat` and `lon` only as plain decimals in range (latitude within ±90, longitude within ±180); anything else is a 400, so no query can change what TfL is asked.

Station departures (`netlify/functions/transport-departures.js`, `type=station&station=<name>`) answer in one go the arrivals of a station's own TfL train stops and of up to eight bus stops within about 200 m of it. Those ids are listed in `netlify/functions/lib/station-stops.json` (written by `scripts/build-station-stops.js`, run by hand when a station is added), so only a listed station is asked about. Arrivals that end at the station are left out. A stop that does not answer is left out and that answer is not cached; when none answers it is a 502. Successful answers are shared at the edge for 30 seconds. What TfL gives is what is shown: some outer stations have few or no TfL buses or trains. `type=train` and `type=bus` (by coordinates) are unchanged.

## Events

Events (fairs, guided walks, markets — anything at a fixed location with a start/end time) are
sourced from `data/events.json` (a generated copy of the located, upcoming dated entries in
`data/forest-events.json`, written by `scripts/generate-map-events.js` in the weekly ledger run;
the app's rules below are unchanged) and merged into `state.landmarks` exactly like folklore
locations, so they get clustering, search, filtering, routing and the inspector's place-detail
view for free rather than a parallel code path. **Events is a default-on filter category**, like
Trees and Cows, shown as its own top-level group (not a subfilter of something else) with the
calendar icon.

- **Past events are never loaded into the app.** `scripts/prune_past_events.js` drops expired
  events from the committed `data/events.json` itself, so a client never downloads bytes for
  something nobody can still attend; `normalizeEventLocations` (`js/normalize.js`) drops them a
  second time at load, in case a cached copy of the file is briefly stale. An event with no
  `endsAt` is assumed to run for 24 hours from its `startsAt`.
- **The map only shows an event once it's within a week of starting** (`isEventTooFarAhead`,
  `js/normalize.js`) — a one-directional display cap, not a data change: the source file can
  carry events further out (the weekly ledger report has its own longer-range view of upcoming
  events), they simply don't appear on the map yet. An event already under way is never held
  back by this, however long ago it started.
- **Calendar feed.** `/calendar.ics` is a subscribable iCalendar feed of upcoming dated forest events
  from `data/forest-events.json`, independent of the map's events: every entry dated today or later (UK
  date) appears, with no distance or look-ahead limit; undated and past entries do not (see
  `spec-data-fetching.md`, "Calendar feed"). Each entry has a title, start and end (all-day when it has
  no start time; one hour long otherwise), description with source links, and place.
- Live event pin and detail view: see "Map Layers and Markers" and "Details Content
  Requirements" below.
- **Nearby-event alert (in-app only — no OS push).** On every GPS fix, if a *live* event (its
  current time falls between `startsAt` and `endsAt`) is within the user's walking radius and
  the Events filter is active and the Nearby list is on screen, the event's own row in the list is
  pointed at (a light accent edge and one line, "On now, N min walk"; no overlay or banner). Off
  the Nearby screen nothing is shown and the event is kept for when the list is back. The row opens
  the event as usual and the cue goes after about 15 s or on any row tap. Each event alerts at most once per session — walking in and out of its radius, or
  lingering nearby, never re-shows it. Real OS-level push notifications are a native-app
  feature to revisit once there is a native wrapper (see `spec-native.md`); the static PWA has
  no push-subscription backend.

## Core UX

- First screen is the map.
- App title: `Forest Finds`.
- Inspector supports overview mode and selected-detail mode.
- The Install button (`#installButton`, in the Nearby tools row) is hidden until the browser fires `beforeinstallprompt`; the event is deferred, the button appears, and tapping it opens the browser's install prompt. It hides again once the prompt is used or the app is installed (`appinstalled`). Browsers that never fire the event (installed app, iOS Safari) never show it.
- The installed app is named "Forest Finds" on the home screen (manifest `name` and `short_name`; `apple-mobile-web-app-title` and `application-name`; the Android `app_name`; on iOS the name is "Epping Forest Finds" throughout, see spec-native.md; in-app copy and page titles keep "Epping Forest Finds"; iOS's Add to Home Screen otherwise defaults to the page title). Its icon is the homepage's oak leaf on a gold tile (see "Generated app icon assets" in `spec-icons.md`).
- Search is available from the inspector's main navigation (see "Search Screen").
- Mobile layout keeps controls compact and avoids overflow.
- On mobile, the modal navigation controls sit below the fixed-height inspector panel with a clear gap so the two cards remain visually distinct and easy to use.
- `/design-system/` is the living design system: every colour, type, spacing, radius, shadow and motion token and every shared component, drawn with the app's own stylesheets and render functions in light and dark. It is a developer reference, not a screen of the app: `noindex`, absent from the sitemap, not precached (like other app code it is cached at runtime once visited), and served without the alpha gate. New shared components get a section there in the same change that adds them. Sections are grouped (Foundations; Navigation and headers; Lists and tiles; Buttons and forms; Content; Status and messages; Overlays; Map; Gamification; Structures) and collapsible: each shows its first demo (the representative one) and, when it has more, a heading toggle (`aria-expanded`) and a "Show all N variants" button reveal the rest, with Expand all / Collapse all at the top; a `#section-id` deep link opens its section. The grouped contents is a sticky sidebar from 900px wide and, below that, a menu opened by a Contents button in the header (Escape closes it). Its search box filters the entries by section name, variant heading, class name or source file, shows which term matched, and Enter opens the first match; the entry for the section on screen is marked, and its name shows on the phone button. The Icons section (`#icons`, after Shields and badges) lists every icon (picture files, inline SVG and emoji used as icons) by group on a light and a dark panel with where each is used; it is built from `design-system/icon-inventory.json` (generated) and `design-system/icon-catalogue.js` (hand-written), and a new icon must be added there (see spec/spec-icons.md "Icon inventory (design system)"). This is built by `collapsible()` from the rendered demos, so a new component only needs a section, a contents link and its demos (first one first). Screens whose markup only the app can render (settings, report forms, search, banners, walk loading and error, the Community screen and check card) are drawn by the app's own render functions, with sample data, in a sandboxed stage (`design-system/stage.html`), or cloned from `app.html`. The Gamification group has the journey (signed out, first check, coin values, the rank ladder, every badge and plaque collection, patch cleared, walk progress and completion, the adventure reward), read from the app's constants, and every celebration with a Play button that runs the app's real code in that stage, inside a dialog with Replay and Close. The stage keeps all storage in memory, blocks cookies, IndexedDB, `/api` and every non-GET request, so playing a demo never writes real records or changes coins, and nothing inside it can leave it (the navigation tabs are inert and links, forms, new windows and, where the browser has the Navigation API, script navigation are cancelled); reduced motion applies as in the app. Shared builders that need no app state (banner and modal cards, confetti, the Nearby loading skeleton, the walk loading, error and empty states) live in loadable modules (`js/ui.js`, `js/walks.js`), so the guide and the stage call them directly; nothing is read from a script's source. The same base classes are used by the app and shown in the guide: `.section-heading` (the base of every panel section heading, `.detail-section-heading`, including departures, Getting to the start and Your walks), `.chip` (walk, coin and status chips), `.skel` (every loading shimmer, in one pair of tints) and `.empty` (every text-only empty line).
- **One look for the shared controls.** Buttons: `.button` (gold, the primary action), `.button-ghost` (outlined, quiet) and the `.button-small` size modifier; all have 12px corners, are at least 44px tall and use weight 800. Gold: a walk's primary buttons (Start, Continue, Start again, I'm here, Next, Finish, confirm), Send report, and "Restart now" once an app update has downloaded. Ghost: the other Settings actions, "I found it", walk notices' Retry, Choose another place, the walk share actions and a walk's secondary buttons. Text chips and count "pills" (walk and stat chips, coin chips, status and outcome chips, rail, filter and example chips, the town back chip, location chips) have the square `--stat-chip-radius` corner, not a rounded pill, as do the other text buttons: "Back to the walk", the browse banner's "Use my location", "Back to route", "Something missing from here?", the tree guide's Explore and Close, and the photo viewer's Close and other-photo buttons. Community's sign-in is a gold `.button` across the panel. Icon discs, round icon-only buttons and the nav's coin count stay round. Empty screens (walks, Community "No reports yet", search "No matches") use one centred layout (`uiEmptyStateHtml`, `js/ui.js`): the Epping Forest sign at 64px, a bold title, a muted hint and any action, with no box. The walk confetti uses the gold and green tones of the coin and badge confetti, with a white piece in both themes.

## Screen transitions

- Opening a page from a list slides it in from the side with a small rise (the `--space-2` step) while it fades in, over `--motion-slow`: a town from the Places list, a place from Nearby, a town's category page from the town. The same move applies whether the page was opened by a tap, a followed link or `navigateInApp` (`routeNavDirection` is `"forward"`).
- **Back** (the header arrow, the browser button or the device gesture) slides the list the reader came from in again, from the opposite side. Every screen, a place included, slides the way the reader is moving (`routeScreenDirection`). The browser's Forward button slides forward, told from Back by the history depth (`popstateDirection`). A place or town the reader is going back to is never re-pushed as a second history entry, so one Back always leaves it. Back from a town returns to where the town was opened from: opening a town from the Places page (its list or its map) adds one history entry above `/places/` (it never rewrites it to `/nearby`), so the header arrow and the browser Back both land on `/places/` with the Places list open and the Places tab current. A town opened by a deep link or a fresh load has nothing of the app behind it, so its header arrow (labelled "Back to Epping Forest"; "Back" when the app has an earlier screen) falls back to `/places/`; it still slides in from the left.
- Changing tab (Nearby, Places, Walks; a town's About, Nearby, Walks: Nearby is first on the forest strip, second after About on a town) moves the content under the tab strip and the selected bar only. The header and strip stay still and there is no screen slide or rise (`isSectionTabSwitch`). Two screens are one place's tabs when their strips link to the same addresses in the same order and either the strip is the forest-wide one (`data-tab-scope="forest"`: Places, Nearby and Walks all read "Epping Forest Finds" (`FOREST_TOP_LEVEL_TITLE`, `js/towns.js`), and it is one place) or the header titles match. A town's strip differs from the forest's, so town to forest slides the whole screen, and a town's About page and its category pages ("Pubs in Loughton") share a strip but have different titles, so opening a category (and Back) slides the whole screen. Titles are compared when a strip has no links to compare.
- Leaving a walk for the Walks list (the forest's `/walks` or a town's Walks tab) by Back slides the list in like any other Back: a list drawn again after another screen replaced it counts as a screen change (only a non-Nearby screen taking the panel marks it left; the list's own render does not, so a later re-apply of the same route does not slide). Back from a walk renders the list once, as one continuous slide. While the whole-screen slide runs (`screenSlideRunning`) the map keeps its detail when it is zoomed in (it only drops to the silhouette if the slide's camera move leaves the detailed range), and a redraw is requested when the slide ends or is cancelled.
- Boot, a `/find/` landing's first place (reopening it later slides like any place), a redraw of the place already shown (any other screen drawn since makes it a fresh open) and a refresh in place (GPS, data arriving) do not animate.
- Under reduced motion nothing slides, rises or fades: the new screen is simply there.
- A tap that interrupts a slide in flight cancels it and settles straight away: the screen being left is captured as it stands, and the newest screen always ends in its resting place, never part-way.

## Search Visibility

The weekly reports are the main way someone who has never heard of the app
finds it — they are real, dated, local news about Epping Forest. So the site
has to be indexable, without a word of filler added to a product whose whole
job is to be a map:

- `index.html`, the report index and every weekly report carry a title, a
  meta description, a canonical address on `https://www.eppingforestfinds.uk`
  and Open Graph / Twitter link-preview tags. Each report also carries
  `NewsArticle` structured data and a description built from that week's own
  findings, so no two reports look like boilerplate to a crawler.
- `sitemap.xml` and `robots.txt` are generated at build time by
  `scripts/generate-sitemap.js` (see `spec-weekly-report.md`). Both are
  generated, never hand-edited, and are gitignored for that reason.
- `robots.txt` keeps crawlers out of `/admin.html`, `/api/` and
  `/.netlify/`, and points them at the sitemap.
- `admin.html`, `nuke.html` and `dev/palette-lab.html` carry a robots
  `noindex` meta tag. `terms.html` carries the same Open Graph and Twitter
  link-preview tags as `/contribute`.
- `netlify.toml` sends `X-Content-Type-Options: nosniff`,
  `X-Frame-Options: SAMEORIGIN` and
  `Referrer-Policy: strict-origin-when-cross-origin` on every path: only the
  site itself may frame its pages.
- Only finished web pages are ever published under `reports/` — working
  notes and Markdown drafts are neither committed there nor listed.

## Loading Experience

- A non-blocking top progress bar is shown at startup; it never covers the map or navigation.
- Overlay displays step-by-step load states (`pending`/`loading`/`done`/`error`) for:
  - tree records
  - local places
  - roads & streets
  - forest/buffer boundaries
  - live cows
- The progress bar tracks the non-tree map and place layers; the map is already visible and interactive, and the bar fades out (280ms opacity transition, `--motion-slow`) when they are in. Veteran-tree chunks continue in the background, allowing place-focused screens such as Filters and its pubs option to open without waiting for the full tree register; tree deep links still wait for the register so they resolve correctly.
- The cache version is not shown on the loading progress bar. It appears in Settings as the "App version" line instead, populated via `caches.keys()` once the service worker is active.
- A ~500ms pause after all steps complete lets the user see the finished state before the fade begins.
- The location gate (shown when geolocation permission is not pre-granted) also fades out on dismissal.
- **The reveal is never blocked indefinitely on the location request.** Boot starts the location request in parallel with the data load and waits for it before revealing the map, but that wait is bounded (`BOOT_LOCATION_TIMEOUT_MS`, `BOOT_GEOLOCATION_TIMEOUT_MS` + 2s). The Geolocation API's own `timeout` option does not start counting until the permission decision has been made, so a permission prompt left unanswered — or a stalled OS location service — means `getCurrentPosition` never calls back at all, neither success nor error. Without the bound the progress bar would stay up for ever. On timeout the boot takes the same path a genuine location failure takes: the map opens uncentred and the location gate offers a retry. The request itself asks for `BOOT_GEOLOCATION_TIMEOUT_MS` (20s) — enough room for a cold, high-accuracy outdoor fix, which tree canopy slows further still — so a too-short bound here previously meant someone whose location *was* available, just not yet fixed, saw the same "Get a more custom experience" invite a denial would, on every visit; the outer bound sits just above it and only bites when the browser is not honouring that timeout at all. When that request times out or finds no position (anything but a refusal), boot still starts the live location watch, which keeps retrying on its own, so a slow first fix moves the You marker and the Nearby list as soon as it lands, with no tap needed; a refusal (permission denied) never starts it. The first real fix that watch delivers also runs the first-fix setup boot would have, once per page load: it closes the retry invite and raises the 3D card (and the quiet compass request where no tap is needed).
- **Far from the forest.** A real GPS fix more than a 15-minute walk (1,250 m) from the forest boundary and outside every forest town's border (`data/towns.json`) is "far from the forest": the town borders hold places and grazing cattle that lie further out than the walk, so a visitor inside one is never far. No notice or card is raised and the visitor is not moved anywhere. The check runs when the fix arrives, when the boundary finishes loading and when the towns arrive or fail to load; while the towns are still loading, a fix that could be in one (within the forest's reach from High Beach) is not yet judged. Until the boundary has loaded, a fix beyond the forest's reach from High Beach (`FOREST_OUTLINE_REACH_FROM_HIGH_BEACH_METRES`) plus 1,250 m is already far, so the camera never frames the raw fix on the way to High Beach (`isFarFromForestFix()`, `js/app.js`).
- **Far from the forest, Nearby says so.** While the fix is far (`nearbyTooFar()`, `js/nav.js`) plain Nearby lists nothing, draws no pins and no walking ring, and shows the empty state "You're a bit far from the forest" / "Nearby shows what's within a walk of you. Come back when you're closer, or look round the towns and forest now." with an **Explore the forest** button to `/places/`; the map behind frames the whole forest (every town), not High Beach, and is not turned by the compass. The missing-place button, sunset line and "Find my nearest tree" wish are dropped. A spot chosen on the map, a town's screens, `/places/`, the walks pages and the `/nearby/<category>/` landing pages (public, reached from search engines: they keep listing their places, with no distances) are unaffected. Coming within reach brings the list, pins and walking figures back on the next fix, with no reload.
- **Too far to walk: no walking figures.** For a real fix that is far from the forest or off the map (`tooFarToWalk()`) no walking time or distance is shown anywhere. Where a walking chip would be (place pages, walk stops, Community cards) there is a chip reading "Too far to walk" with the walking symbol crossed out (`data/icons/walking-far.png`), accessible name "Too far away to walk". List rows (town lists, search, species, places close by) carry no figure, and one line over the list says "Too far away to walk". Community distance lines, the direction arrow's accessible name, the filtered-out nudge, the outside-search-area sentence, walk start lines and the status message give no distance. Lists that would be ordered by nearness to High Beach use another order: search and species matches by rank then name (headed "First N", not "Closest N"), and walks by title; a town's lists stay ordered from the town centre. A visitor with no location, or a near one, sees figures as before.
- **Far from the forest, the map's origin is High Beach; directions follow the map, not the distance.** Two separate rules. (1) While the real fix is far from the forest (beyond 1,250 m and outside every forest town; `state.farFromForest`, kept current on every fix and when the boundary loads; `isFarFromForest()`. The whole outline is re-measured only when the last measurement plus the ground moved since could cross the limit, or the outline data changes: `isBeyondForestDistance`. A boundary that fails to download counts as not loaded, so only a fix plainly beyond its reach from High Beach is far and a visitor in the forest is never judged far from it), anything that needs an origin uses the High Beach stand-in (`nearbyOrigin()`), list arrows are hidden and the **Use my location** button is hidden, because it would only return to the same view. (2) Directions follow the map: when the visitor is not on the map, picking a place only focuses it (no route, no compass turn, no High Beach framing); when the visitor is on the map, plotting a route is fine and expected. "On the map" means the latest real fix lies inside the map bounds (`state.bounds`, as `pointInsideBounds` judges it, `visitorOnMap()`, mirrored in `state.userInMapArea`, which `updateFarFromForest` refreshes on every fix and when the bounds land). It is judged from the fix the device delivered, never from the smoothed marker easing towards it, so directions do not change mid-glide. A visitor who was on the map stays on it until the fix is 60 m past the edge (`ON_MAP_LEAVE_MARGIN_METRES`), so a stationary fix wandering across the edge does not flip directions; coming back needs only to be inside it (`pointOnMap`). `canGuideToPlaces()` is exactly a real fix that is on the map, so the route line, compass arrow, walk-time chip, keep-awake and walking radius follow it; off the map none of them appear. A selected place is shown with its details. Picking a place off the map centres the camera on the place (the no-guidance branch of `ensureUserAndSelectionVisible`), the map stays north-up and does not turn with the compass, and High Beach is not framed with it (`selectedNavigationHeadingUpActive()` is false and `selectedNavigationTargetPoints()` is the place alone). Picking a place from a Nearby map that was turned with the compass eases the map back to north while the camera moves to the place (the lost-heading exit ease, not a one-frame turn). Crossing the map edge, or the 1,250 m line, with a place selected recentres on the place as one camera move through the same camera path as a pick (the fix's own follow and fit skip that tick; `updateFarFromForest` reports that it recentred). A crossing's camera pivot basis is eased by `startCameraOriginTransition()` taken before the flags flip (walking off the map, it slides from the fix the map was drawn on, `previousPoint`). The first real fix is the starting point, not a crossing: it frames the camera once through its usual fit. The place's zoom travels with the camera move rather than snapping first (`centerViewportOnPointsKeepScale`'s `scale` option). The ease back to north-up (`beginHeadingUpExit`) only runs while the visitor is off the map; losing the location keeps its one-frame snap. The map's bounds reach several km beyond the forest on every side, so in practice a visitor off the map is also beyond 1,250 m, while a visitor on the map but beyond 1,250 m (up to several km out) still gets directions. Walking back on to the map restores directions on the next fix.
- **Returning to the app never asks for location.** A location watch that was running when the app went to the background restarts on return. Otherwise one is started only when the permission is already granted, so nothing is asked before the first-run question is answered or after **Not now**.
- **A half-loaded app offers Reload.** If any app script fails to download, or arrives cut short (the 3D map's `places-map-3d.js` is not one of them: the 2D map is there without it), a card (`#bootFailed`, shown by `js/theme.js`) reads "The app didn't load properly" / "Part of it is missing, often because the signal dropped. Reload to try again." with a **Reload** button. A failure to load the map data says "Couldn't load the map. Check your connection and reload the page."
- **Closing Map setup leaves no extra history entry**, so the next Back goes to the previous screen. Back from a place to a browsed spot slides like other Back steps.
- **A still phone stops repainting.** Compass readings that turn the map by less than 0.05 degrees are not redrawn.
- **Page zoom.** Browser pinch and ctrl-wheel zoom are cancelled only over the map (Safari's gesture events are still blocked everywhere).
- A `hideWithFade(el, onDone?)` utility handles all fade-out transitions: adds `.fading-out` class, waits for `transitionend` (420ms fallback), then sets `hidden = true`.

**Performance optimizations:**
- Roads data is filtered and processed in batches to prevent browser freezing
- Loading has timeout protection (8 seconds for roads)
- Tree records load from small geographic chunks first, with full-file register fallback; chunks and legacy tree JSON are cached at runtime after successful page fetches
- Large datasets are processed incrementally with browser yield points

## Map Layers and Markers

Rendered layers/features:

- Epping Forest polygons
- Buffer land polygons
- Veteran trees
- Local places/landmarks
- **Base layers (always visible):**
  - Paths, trails, and bridleways
  - Hydrology and nature designations
  - Buildings
- Cows and pasture polygons
- User location marker

Marker rules:

- Trees are solid circles (no white ring in base state).
- Tree opacity behavior:
  - default: ~50%
  - selected tree: 100%
  - when a non-tree location is selected: trees fade to ~10%
- Pub/café/transport/cow markers use emoji with pulsing radial backgrounds.
- Local places should use a specific emoji for their location type where possible; ambiguous places use the location pointer emoji (`📍`) on both the map and nearest list.
- Transport filter is generic, but map icons differ by type:
  - train-like: 🚆
  - bus-like/stops: 🚌
- Events draw with the calendar icon (`data/icons/event.png`), through the same place-marker pipeline as every other landmark.
- Selected marker gets a clear highlight ring.
- Background ornamental grid scales in world space with zoom.

## Selection, Inspector, and Camera Behavior

### Selection

- Click tree/cow/place to open details.
- Details include live distance + walking time (when user location is available).
- Selection is reflected in URL hash for restore/share behavior.

### Inspector modes

- Overview mode: nearest list. Map setup is reached from Settings → Map setup, not from a control on Nearby.
- Map setup dialog: a modal over the existing Nearby overview (or Settings, when opened there), not a replacement inspector screen. One screen has a row for each group of place categories (Nature, Food, Transport, History, Locations, Stories, Events; Walks is a list, not a category), starting with the saved filters selected. Each row shows the group's icon and name, how many of its types are on ("2 of 3", or "Off") and a switch for the whole group. Tapping the name opens the group's types underneath, as the rail's chips with their pressed state; groups start closed and Events, with one type, does not open. Switching a group off and on again brings back what was chosen before while the dialog is open, otherwise the group's usual types (all of them for Stories). It asks **What would you like to see?** with its map-setup icon beside the title, and has no steps or progress dots. All seven rows fit a 390x780 phone; the list scrolls when it is taller than the screen; the heading and **Done** stay put. On a short screen (a phone on its side) or with large text, the heading scrolls away with the list and only **Done** and the close button stay put. While the dialog is open the floating notice card (such as **Location is off**) is hidden so it never shows through the backdrop. The top-right **Close map setup** button, clicking the translucent backdrop, pressing Escape or browser Back closes the dialog and applies any staged edits. The dialog starts from the saved set, never from a landing's or other view's set on screen. With nothing selected, **Done** is disabled and **Pick at least one** shows by it (read out by screen readers) until something is selected; leaving the dialog then by close, Escape, backdrop or Back keeps the previously saved set, since an empty set is never saved. **Done** saves the new set and returns to where the dialog was opened from; closing the dialog saves nothing when the set is unchanged, and leaves a landing's list and URL as they are. Only a saved change moves a landing to plain `/nearby`. GPS updates, cow refreshes, locate-button taps, and empty canvas taps must not close it.
- Search screen mode: `state.searchScreenOpen = true`; it is a screen, not a selection, and nothing but an explicit navigation closes it.
- Selected-detail mode: Map setup dialog closed (not relevant when viewing a specific location).
- While a screen slides out, the outgoing screen stays as an inert ghost (`.inspector-screen-ghost`) inside the scroller for about 310 ms. Header styling that depends on which content is on screen (tree record, place record, filter rail) is scoped to `.inspector-screen:has(...)`, never `.inspector:has(...)`, so the ghost cannot restyle the incoming screen's live header.
- Minimized mode: collapsed header only.
- The inspector is always expanded after a map-tap selection, on both desktop and mobile, so the detail panel opens immediately. This also applies to a selection made via a hash/deep link (`applySelectionFromHash`) — including a `hashchange` to a new linked location while the inspector was already minimized, which forces it back open. Selecting from the overview/nearby list or a search result does the same, and so does opening any screen from the nav bar (Nearby, Search, Community, Settings, the map setup, going Back): the sheet always returns to its expanded default, not minimised and not left at a height the reader dragged it to. The camera makes one move, aimed at the sheet's settled footprint, together with the sheet's own expansion.
- A place stays open across a restart or reload: `/find/<slug>/`, `/plaques/<slug>/` (a plaque) and `/nearby#place=<key>` all reopen the same place (an old `#place=` link to a plaque is replaced in place with its `/plaques/<slug>/` address). The first location fix normally returns an open detail to Nearby, so boot waits for the place data a `/find/<slug>/` or `#place=` launch names, keeps a place the data has already opened, and hands the launch back to its place if the fix cleared it first. A reader who leaves the launch screen before boot ends (the Explore button, the back arrow, a map tap that moves the browse point, or another place, tree or cow picked, including an Explore tap before the launch place's data has loaded) is not sent back to it when the fix or later data arrives, and a place, tree or cow the reader picked meanwhile stays open when the first fix arrives, for every kind of launch. The fix frames You, that place and the route between them in one move; a map the reader has dragged or zoomed while waiting stays where it is, with the route drawn on it. Only a reader's own action counts: boot opening the launch screen itself (the Feedback page for `/community` with the Community gate off, `/feedback#report=<text>`) never counts as leaving it. When boot ends the address and the remembered place follow the screen the reader is on: another place becomes the remembered one, and Nearby (or a tree or cow) stops the address naming the place.
- A cold relaunch reopens the last place. The installed app always launches on `/nearby`; the open place's route key (a place's `findSlug` page or `#place=` key, nothing else) is kept in `localStorage` (`ff-last-place-v1`), and a launch on bare `/nearby` (no hash, query, filters, search or browse anchor) reopens it at its own URL, as an opened link does, but only once first-run setup is done (a first visit that arrived on a shared place link still gets its setup, not the place). It is replaced by the next place opened and forgotten when the reader goes to Nearby (the Explore button, the back arrow or Back arriving at Nearby, a map tap that moves the browse point) or when the data no longer knows it, which then shows Nearby. The one exception is a place missing only because a place data file (landmarks, folklore, events) failed to load: Nearby does not forget it either, the key is kept until another place is opened, and the place reopens once the data is back: at the next launch, or straight away when Retry (or coming back online) brings the place files back while that Nearby is still the screen. After a successful retry the note goes either way. That Nearby carries a short visible note, "Couldn't load all place data. Showing Nearby." (`#placeDataNote`), with a Retry button when a place file is what failed. Opening Filters, Search, Settings or another kind of selection leaves it as it was, and so does a Nearby that merely re-renders (a tab left on Nearby does not forget the place another tab opened: only a move to Nearby does); only places are remembered (trees, cows, bus stops and the rest are not).
- Tapping the Explore button (`#nearbyToggle`) calls `goToInitialView()` (clears selection, refits camera) rather than `selectOverview()` alone, unless Nearby is already the screen and the URL is not a category landing page. On Nearby, a tap is the re-tap below, except that a tree or cow open from a `#tree=` / `#cow=` launch link is not Nearby itself: the tap leaves it for Nearby (`goToInitialView()`) instead of refitting (#644). A press from another screen, or on a `/nearby/<category>` landing, uses `goToInitialView()`, which restores the reader's saved filters and clears the view state. It is the one-tap way home; the header's back arrow steps back through the trail instead (see "URL hash / navigation state").
- Re-tapping an already-active nav button (one with `screen-active` while the inspector is not minimized) shakes the sheet sideways in place (`.sheet-shake`) instead of re-entering the screen. This applies to every tab (Explore, Search, Filters, Community/Feedback, Settings). On Nearby with no category landing in the URL, the re-tap keeps the view the reader set up: the saved picks, the browse anchor, the walking radius and the compass heading all stay. The heading is kept even after a quiet spell, deliberately, so the map does not go north-up. The re-tap refits the ring (`refitNearbyRingView()`, with no screen-entry slide) and refreshes the list. It collapses the rail to its top level, in place, and it leaves an expanded cluster, so the walking radius reverts to its value from before the cluster. On a phone the Explore tap folds the sheet, or leaves it folded, and refits in the room that leaves (spec-data-rendering.md, "Explore folds a phone's panel"); a tap on a folded sheet takes the same rules as on the open one. A category landing's re-tap, and a press from another screen, take the full `goToInitialView()` reset, which returns to the saved set. With no location at all, not even the default stand-in, the refit fits the whole data bounds. The compass watchdog is separate and a tap does not stop it: a heading is cleared only after about 15 s with no orientation events, and only once the walker has moved since the tab was last backgrounded.
- The main navigation's order is Back, Explore, Search, Settings, Community (Feedback while Community is off). The first tab is labelled Explore rather than Nearby: it opens the Nearby screen but stays highlighted on the Places and Walks tabs of the section strip, which has its own "Nearby". Community is the last tab on purpose: the points total sits at the nav's top-right corner, so it is above the signed-in person's face (see `spec-community.md`, "Nav avatar and points total").

### URL / navigation state

The URL is the app's navigation state: every screen has one, and the URL is what puts the app
on that screen. Nearby, Search, Map setup, Settings and Report are each a real path of their own
(GA4 fires a pageview on a path change, not on a hash-only one, so each screen and each
`/nearby/<slug>` category is distinguishable in analytics); a selected thing — a tree, a place, a
cow, a street — stays a URL fragment on top of whichever path it was selected from, since none of
those are a "screen" of their own. Map setup and Search nest under `/nearby/` — both only ever
change what the Nearby view itself is showing (a filtered set, a typed query), never a
destination of their own — while Settings and Report stay top-level, general app screens with
nothing to do with the Nearby view underneath them. Implemented by the router in `js/router.js`
(see the `--- Router ---` block there).

| URL | Screen |
| --- | --- |
| `/nearby` | Nearby — the app's home screen and entry point; served from a generated static index with the real tree list, so crawlers and no-JS visitors get content (see spec-marketing.md § 6.6) |
| `/nearby/search` | Search — carries the typed text as a live `?q=<text>` query string, or the species lens as `?species=<guide key>` (see below) |
| `/nearby/filter` | Map setup — opens the category list with the saved set as its starting selection |
| `/settings` | Settings |
| `/feedback` | Feedback form (a sub-page of Community) |
| `/community` | Community (contributions) |
| `/nearby#tree=<key>` | a selected tree; likewise `cow`, `path`, `water`, `road`, `railway`, on top of whichever screen's path it was selected from. A selected `place` (landmark) does this too, *unless* it has its own `/find/<slug>/` page (below), in which case selecting it navigates there instead — see that row |
| `/nearby#near=<lat>,<lon>` | the Nearby view's browse anchor (a long-pressed spot, or an expanded cluster's centre) — shareable and restored on a fresh load, same as a selection |
| `/nearby/<slug>` | The same app, served at its own URL and pre-filtered to one category (a subfilter's own slug, e.g. `pubs`, or a whole top-level group's, e.g. `food`) — a `/nearby/<slug>` category page (`spec-marketing.md` § "Category pages") is itself an instance of this app, not a separate page linking to it. `<slug>` is never `filter` or `search`: those two are the screens below, not categories |
| `/nearby/filter?show=<filterKey>` | Map setup, starting with one or more categories selected — also accepted as a fallback entry point on any path for a link still using the query-param form, superseded by `/nearby/<slug>` above for the single-category case |
| `/nearby/search?q=<text>` | Search, with the box already filled in and showing that text's results, so a search is shareable the same way a filter set is |
| `/nearby/search?species=<guide key>` | Search showing every tree of one species (the species lens), opened from the tree guide's "Find other {species} trees" link (spec-data-rendering.md, Tree Details). Replaces `?q=` while the lens is active, and typing or "Search everything" drops it. A reload or direct load restores the lens, an unknown key falls back to plain search, and Back from it returns to the tree |
| `/nearby?radius=<minutes>` | Nearby (or its `/filter`/`/search` sub-paths) with the walking radius already set to that many minutes, instead of the 5-minute default |
| `/nearby/<slug>?radius=<minutes>` | A category or group page, with the radius set to that many minutes instead of its own 30-minute default (see below) |
| `/find/<slug>` | The same app, served at its own URL for one individual business/location (`spec-marketing.md` § 6.7) — e.g. `/find/the-forresters`. Not a filtered Nearby view like `/nearby/<slug>`: the page describes one specific place, with its own title, JSON-LD and nearby-places list, server-rendered with no JS required. **Also the address-bar URL a selection navigates to in-app**: selecting a place with a `findSlug` (`urlPartsForRouteValue`, `js/router.js`) pushes `/find/<slug>/` as a real history entry — the same URL a search engine would show for it — rather than `#place=<key>` on whichever screen it was selected from; `routeValueFromLocation` resolves the reverse direction (`findPlaceByPageSlug`, with `findPlaceByFindSlug` as its `/find/` shorthand) so back/forward re-selects the same place through the ordinary landmark selection route — and the same resolution runs at boot too (`applySelectionFromHash`), so loading `/find/<slug>/` directly (a reload, a shared link, a crawler) selects and shows that exact business immediately, the same way loading `/nearby#tree=<key>` already opens that tree. This is a client-side `history.pushState` on in-app selection, not a page reload: once the app shell boots, `document.title` follows the selected place as `<name> – <category> | Epping Forest Finds`; category landings use `<category> near Epping Forest | Epping Forest Finds` (both shortened to fit 60 characters, `pageTitle`), and returning to Nearby restores its own title. A place with no `findSlug` (a tree, a bus stop, anything outside the Food/Locations groups) is unaffected in its URL and uses the same dynamic selected-location title |
| `/find/events` | An index of upcoming/recent events near the forest — the one `/find/` path that lists several things rather than describing one place |
| `/app` | Bare redirect (301) to `/nearby`, kept working for old links and bookmarks |

- **`/nearby`, `/nearby/filter` and `/nearby/search` each track their query string.**
  Search text and walking radius remain live URL state. Map setup accepts `?show=` as an initial
  selection for compatibility, but its category edits are staged inside the dialog and the current
  staged set is applied whenever the dialog exits. Done is the explicit final-step action; Close,
  Escape, or a backdrop click returns to Nearby after applying the current staged selection. This
  keeps each intentional setup change out of the address bar until the dialog is finished and
  avoids a half-configured intermediate route.
  `?radius=` travels on all three paths, since the radius describes the Nearby view underneath
  each of them; `?show=` is the compatibility view link for `/nearby/filter` and `?q=` is
  `/nearby/search`'s own (`?species=` takes its place while the species lens is active). The radius param is omitted at the 5-minute default, same as `?show=`
  and `?q=` are omitted with nothing to carry — a plain `/nearby` link stays plain for the common
  case. While an expanded cluster badge has borrowed the radius to cover the tapped group
  (`focusNearbyOnClusterGroup`, "Cluster tap interaction" in `spec-data-rendering.md`), that
  borrowed value is excluded from `?radius=` in favour of the reader's own radius
  (`state.preClusterWalkingDistanceMinutes`) — the same reasoning that radius is restored to on
  leaving the group — so a history entry written mid-expansion never bakes the group's borrowed
  ring into the address bar as if the reader had chosen it.
- **A `/nearby/<slug>` landing page defaults the radius to 30 minutes, not the ordinary
  5-minute default.** `applyRadiusFromQuery()` applies this (`LANDING_PAGE_WALKING_DISTANCE_MINUTES`,
  `js/app.js`) whenever the path itself names a category or group and the URL carries no explicit
  `?radius=` of its own — a single category is otherwise too easy to come up empty within the
  ordinary 5-minute default, which would undersell a landing page meant to answer "is there
  enough near here to be worth a visit". An explicit `?radius=` always wins, the same as it does
  everywhere else. Applied the same way on every arrival at the path, boot or popstate alike,
  matching the filters' own "arrival sets the view" treatment just below.
- **Every `/nearby/<slug>/` category landing (a subfilter's page such as plaques, pubs or monuments, or
  a whole group's) is a survey of the whole category, whether or not the reader has shared a real location.**
  `categoryLandingSurvey()` (`js/app.js`) is true on those pages for as long as no group is expanded and the active filters
  are still the page's own ephemeral lens (`state.overviewFiltersEphemeral`, same keys as the path). An explicit `?radius=` in the URL is the reader's own choice of radius and wins: such a landing
  is never a survey and keeps the ordinary radius view and ring.
  Then no walking radius applies (`walkingRadiusOff()`): the camera frames the bounding box of every
  located place of the active filters (`categorySurveyFramePoints`, `js/app.js`) with the default fit padding and no scale
  floor, instead of the 30-minute ring. **Every located point is framed: none is clamped out**, so a shop or station well
  beyond the forest is still in view (there is no outlier rule: points are bounded only by the map-reach prune, 3.5 km from the forest outline, and the camera is as tight as that allows). The fit targets the
  visible map area (the canvas less the inspector panel on desktop or the bottom sheet on a phone, `bestVisibleCanvasRect`
  with the inspector assumed open) with extra room above the points (`SURVEY_PIN_HEADROOM_PX`), because a pin is drawn above
  its point and would otherwise be cut off at the top edge; it is never
  narrower than about 1.5 km, so a few clustered monuments still show the ground round them. A category such as food, pubs or
  trees therefore fills the visible map area, rather than a third of it. No ring is drawn, and the Nearby list is the "All" list (nearest first from the real fix when shared, else from High Beach, with the usual list cap, so
  `/nearby/trees` with ~25k points stays cheap; the fit points are cached per filter set). Datasets that
  arrive after the first reveal (trees, water, places) refit the camera once when they add points,
  unless the reader has already panned or zoomed it (or a free pan or manual override holds it); the
  late data never moves a camera the reader has taken. A wheel or pinch on the
  survey zooms the map (it never changes the saved walking radius). That "reader has moved it" note
  belongs to one survey: it is cleared when the survey ends or another landing replaces it, so
  returning to the same landing frames afresh. A town map the reader has panned or zoomed likewise stays
  where they left it when a new fix arrives: the You marker moves but the map is not slid under it
  (`alignHeadingUpNavigationViewport` with `gpsFollow` leaves a town's frame alone). A
  category with nothing located falls back to the ring. The static heading the generator writes for
  these pages is therefore the radius-free "Nearest <Title> around High Beach" (a group page: "Nearest
  selected filters around High Beach"), never a within-radius count. Sharing a real location does not end the survey; changing the filters (or leaving the landing) returns the ordinary radius view and ring; the plain Nearby
  screen, `/find/` pages and the Filter and Settings screens keep their 30-minute (or 5-minute) radius.
- **"Radius off" is one behaviour.** `radiusOffSurvey()` (`js/app.js`) is `categoryLandingSurvey()` or `walksPageSurvey()`. Either way the camera
  frames every located point of the active filters (same cached fit box, nothing clamped out), draws no ring, and
  never recentres or follows on a GPS fix (the blue dot just moves); a late-data refit respects a camera the reader has
  panned or zoomed. A compass heading never turns or tilts it: the survey stays north-up and flat. That holds through the first reveal with a real fix and a raised phone, and after opening a place and coming Back to the survey. On plain Nearby the radius is always on (see "No in-list radius toggle" in spec-data-rendering.md), so the ring framing is the normal view there and the refit to it is animated as usual.
- **A category landing URL remains the URL while Nearby refreshes.** Location, radius and
  other live updates may re-render the filtered list, but must not replace `/nearby/<slug>/`
  with the generic `/nearby?radius=30` URL unless the reader explicitly navigates to ordinary
  Nearby; the category path and the list it names stay in sync.
- **A `/nearby/<slug>` page's single category never becomes the reader's own default.**
  `setOverviewFilters` takes a `persist: false` option, used only when the filter set comes from
  the URL itself (a `/nearby/<slug>` path or a `?show=` link) rather than a pick the reader made
  — so arriving at a category page is never saved as the reader's new default for a later, plain
  visit to `/nearby`. The Explore button goes further for the current visit too: landing on
  one of these pages marks the filters `state.overviewFiltersEphemeral`, and tapping "Explore"
  while that is set restores whatever the reader's own saved filters were
  (`loadStoredOverviewFilters`) rather than carrying the page's one category over to the plain
  Nearby screen. Putting them back, by that button or any other route to plain `/nearby`, saves
  nothing: a saved choice stays exactly as written, and a reader who never chose has nothing
  stored, so they keep following the default filters. A filter the reader actually chose — on that same page's own Filters screen
  included — always persists and is never treated as ephemeral. `/nearby/filter`'s own live
  `?show=` (the line above) round-trips through the same `?show=` fallback on every popstate,
  including a plain back/forward retracing a history entry the reader's own Map setup click
  already created — `applyShowFilterFromQuery()` skips that fallback entirely while on
  `/nearby/filter` itself during a route application (`routeApplyDepth > 0`), so retracing the
  trail back to Filters is never mistaken for a fresh `/nearby/<slug>` arrival. Without this, the
  ordinary 1-3 filter default state got the no-location full-list/fit treatment above on every
  single back-navigation to Filters with no location granted.
- **"All nearby" ignores the saved filters.** `/nearby?filters=false` (read by
  `showsEverythingFromQuery()`, js/router.js) applies every category ephemerally (`persist:false`), so
  the reader's own saved filters are untouched and return on the next plain visit. The same
  override is applied by the walk-radius card's own button (`focusNearbyWithinWalkMinutes`, js/nav.js), once
  there is a location fix; with none, that button keeps the saved set and asks for a location.
- **Nearby filter rail.** Every Nearby view carries a strip of seven round group icons (`filterRailHtml()`,
  js/app.js; detail in `spec-data-rendering.md` "Nearby filter rail"). Tapping an icon opens that group's peek
  card, which is one scrolling row with one icon chip per subcategory (the count "N of M shown" is a visually hidden live region);
  tapping never changes what is shown, the card's chips do (there is no whole-group switch, meta row, Everything link
  or rail Map setup link: owner feedback, the expanded area felt too busy). There is one saved filter set, so those are a
  quick way to configure it: from Everything a chip narrows to that subcategory, otherwise it toggles within
  the set, and switching the last one off selects Everything rather than an empty set. A `/nearby/<category>`
  landing opens its group's card; on a landing or any other view a save moves the URL to plain `/nearby`.
  Settings has a **Map setup** row that opens the category group switches and keeps Settings on screen when it closes. A fold chevron ends the strip's row and collapses the icons to a slim summary bar in that same row ("Nature 1/3, Food · 5 more" or "Everything"; a partly shown group carries its count) and opens it again, starting folded on a first visit, with an unfold remembered on the device (`forest-finds-rail-collapsed-v2`); a `/nearby/<category>` landing unfolds it for that visit so its card shows. On a plain Nearby the rail never writes a `?show=` URL or a category landing
  path, and the saved set lives in storage, so a reload keeps it. **On a `/nearby/<category>` landing the rail is the page's own lens**
  (`toggleRailSubfilter`, `pushRailLensUrl`, `nearbyLandingPathForFilters`): a chip pick is saved like any rail pick but stays the page's view (ephemeral: survey and URL semantics), and one pick updates the
  chip's pressed state with the rail badge and summary, the address bar and the map/list together. The URL names the active set: exactly one
  subfilter is `/nearby/<slug>/`, exactly a whole group's subfilters is `/nearby/<group>/`, and any other set is `/nearby?show=a,b` (plus `radius`
  as for any Nearby view). Each pick pushes one history entry, so Back steps through the sets back to the landing and its card. The category
  survey (no radius ring, whole category framed) applies only while the set equals the URL's own page keys; a mixed set uses the ordinary radius
  view. Un-pressing the last chip selects Everything, which is the reader's own saved set again and goes to plain `/nearby`. Which card is open lives in memory only and
  starts closed on every fresh arrival. An old `?show=` link stays a view and is not saved. The place card's
  "Everything within" control is a view of every category and leaves the saved set alone. With no location fix
  it does not switch to that view: it moves the browse point and walking radius, keeps the saved set, and the
  list asks for a location (its own copy says so). A saved single category with no location asks for a location
  rather than listing every place in it.
- **Navigating in-app straight from one `/nearby/<slug>` arrival to another never loses the new
  page's own category.** A link out of a selected place's inspector (a business page's own
  "Related" section, `js/inspector.js`) or a bare `near="" ` link like "All nearby"
  (the static `/nearby/<slug>/` page's "All nearby" chip, which links `/nearby?filters=false`) routes through `navigateInApp()` →
  `applyRouteFromUrl()` → `applyRoute()`, the same path a popstate takes. Both a `/nearby/<slug>`
  arrival (its own route value is `""`, same as the plain Nearby screen's) and a tap on the Explore
  button (other than an Explore tap while Nearby is the screen, see the Explore button bullet) land in `goToInitialView()`, whose own ephemeral-filter restore (above) would
  otherwise fire for the *new* page's just-applied category too — `applyShowFilterFromQuery()` and
  `goToInitialView()`'s restore run back to back in the very same pass when leaving a selection for
  a new landing page, both seeing the same `""` route value with no way to tell "just arrived here"
  from "actually leaving". `goToInitialView()` tells them apart by checking whether it is being run
  *from inside* `applyRoute()`/`applyRouteFromUrl()` (`routeApplyDepth > 0`, held open across the
  call) and the current path itself still names a category (`filterKeysFromFindPath`) — true only
  for a fresh landing-page arrival, never for a direct call (the Explore button, the Report
  form's Cancel, the inspector back arrow with no history to retrace), which always runs outside
  that depth. Landing on the bare `/nearby` path itself (no slug — "All nearby"'s own
  target) is handled the other way round, in `applyShowFilterFromQuery()`: since its own route
  value also never changes from the page being left, `goToInitialView()`'s restore never runs on
  its own, so `applyShowFilterFromQuery()` restores the reader's stored filters itself whenever the
  path is bare `/nearby` with no selection and the current filters are still marked ephemeral.

- **A screen change pushes a history entry** (`setHashFromSelection` → `history.pushState`), so
  browser back, the phone's back gesture and the inspector's own back arrow all retrace the same
  trail: Nearby → Filters → a tree comes back out one screen at a time. Until this existed the
  app only ever used `replaceState`, so back left the site from wherever the user had got to.
- **The inspector back arrow (`#inspectorBack`) goes back one step, not straight to Nearby**
  (`navigateBack`), so it and the device back button agree. The Explore button remains the
  one-tap way home. With nothing of this app's own behind the current screen — a link opened in
  a fresh tab, where `history.state` carries depth 0 — it returns to Nearby rather than leaving
  the site.
- **Browsing a different spot carries the anchor in the hash, so it can be shared like a
  selection.** Moving the Nearby view's browse anchor (a long press, or expanding a cluster)
  writes `#near=<lat>,<lon>` (`nearbyAnchorRouteValue` in `js/router-rules.js`, `currentScreenRoute` in `js/router.js`) and
  pushes a history entry, exactly as selecting a real location does — `selectOverview()` also
  shows `#inspectorBack` whenever `state.nearbyAnchor` is set, giving that moved view the same
  back arrow as every other screen (see "Browsing Another Spot" above). Opening a `#near=` link
  fresh restores the anchor the same way a `#tree=` link restores a selection
  (`applyNearbyAnchorFromRoute`, `js/nav.js`), reusing the long press's machinery
  (`setNearbyAnchor`) so the view it produces is identical to long-pressing that spot by hand.
- **`popstate` and `hashchange` both apply whatever the URL now says** (`applyRouteFromUrl`).
  A history traversal fires `popstate` (and `hashchange` too when only the fragment differs),
  while a fragment edited by hand fires `hashchange` alone; applying a route the app is already
  on is a no-op, so being called twice for one change costs nothing. Clearing a selection's hash
  therefore returns to whichever screen's path is current — Nearby included — the URL is what
  says which screen is open and what, if anything, is selected on top of it.
- **Screen changes made by the URL do not write history entries.** `applyRoute` and the boot
  sequence both suppress URL writes (`routeApplyDepth`, `routerBooting`), so replaying a route
  never buries the entry behind it, and the launch URL survives the Nearby screen being built
  while the loading progress bar shows.
- **Every selectable thing has a URL**, listed in `SELECTION_ROUTES`. Trees and places were the
  only two before the router, so selecting a cow, a street or a trail used to rewrite the address
  bar to the Nearby screen's URL while that thing was on screen.
- **Moving the Nearby browse anchor — a cluster tap or a long press on open ground — has no URL of its
  own beyond `near=`**, but still retraces on back/forward like a selection does. `pushNearbyAnchorHistory`
  (`js/router.js`) pushes a history entry alongside every anchor move (`setNearbyAnchor`,
  `focusNearbyOnClusterGroup`, `clearNearbyAnchor`), carrying a snapshot of
  `state.nearbyAnchor` in `history.state`. `popstate`'s
  `restoreNearbyAnchorFromHistory` (`js/nav.js`) applies that snapshot before the URL's own route
  is re-applied, so tapping a cluster, then another, then pressing back walks the anchor back one
  hop at a time — and forward replays it — the same way selecting a tree and going back returns
  to what was selected before. While a cluster is expanded the snapshot also holds the group as
  plain data (member keys per category, the radius in effect and the pre-cluster radius — never
  live objects), so Back from a place opened out of the group rebuilds that same expanded group
  with the same framing; if a member is missing from the loaded data it falls back to the plain
  anchor. Stored radii are clamped on restore, a group of more than 200 members is stored as the plain anchor, and a history write the browser refuses is retried without the group, then dropped, never thrown. Leaving a group while staying on the same entry (drag, resize, re-tap) removes it from that entry's snapshot, and each distinct group gets its own entry. The group is never written to the URL, so a fresh load of a `near=` link is plain Nearby
  (see "Leaving an expanded group" in `spec-data-rendering.md`).
- **A URL naming something the dataset does not have** (a stale share link) falls back to Nearby
  and corrects the entry in place with `replaceState`, rather than leaving the app on a screen
  its URL does not describe.
- `/feedback` opens the Feedback form page directly (`/community` is the Community screen it hangs off) (the old `/report` path 301-redirects to it, keeping the hash, so published ledger links still work). `/feedback#report=<text>` also pre-fills the form with that text followed by `": "`, so a link can say what the reader was looking at when they found the problem — this is how the weekly reports link back for corrections. A saved draft of the reader's own always wins: the pre-fill only applies to an empty field.

### Camera behavior

- With selected target + expanded inspector: camera fits user + target in the visible area above the inspector (not behind the modal). Zoom adjusts so both fill the available viewport.
- **Following a route to a selected place, the whole walk stays in view and fills the map.** You, the route and the destination's pin are clear of the panel, nav bar, buttons and status bar, as large as their shape allows (never closer than the minimum view), and are framed again as you walk. With a live compass the dot sits wherever puts the whole walk in the middle, so a walk off to one side is not squeezed into half the screen.
- Navigation mode GPS follow (north-up): a smooth animation when the walker, route or destination drifts near the edge of the visible area (14% margin), or when the walk has come to fill less than 60% of it, so the map comes in as you near the place. Sub-threshold GPS noise is ignored so the camera glides rather than jumps.
- In overview mode, GPS updates keep the user location and nearest items within the visible map area.
  - the first successful location fix triggers a 700ms cinematic zoom to the user's 5-minute walking radius
  - if location is obtained before map data finishes loading (user clicks the gate early), the zoom is re-triggered once data and `fitToBounds()` are ready — ensuring the animation is never permanently cancelled by the data-load sequence
  - the zoom frames the walking-radius area and only that, centred on you; no circle is drawn. The camera holds still as you turn, and only moves when that area does (you move, the radius changes, the tilt angle changes, or the map area resizes)
  - fast movement (walking, train) never causes the user or their nearest items to disappear from the map
- **Nearby in the forest with a live compass and the phone held up shows what is just ahead (the ahead view).** Held flat, it is the ordinary Nearby map: the dot in the middle, still turning with the compass. Raising the phone (past 25 degrees from flat) eases into the ahead view and lowering it (below 15) eases back, so a phone held in between does not flip; this works with the 3D view switched off too. A device with no pitch reading stays on the ordinary map. Held up, the map comes in as close as it can while showing up to five of the nearest finds that match the filters, in front of where the phone points, with the blue dot low on the visible map so nearly all of it is what is ahead. Two or three close finds beat five with one far off. It zooms out when it has to: with nothing ahead inside the walking radius it goes out until it reaches something. The choice and the zoom hold still while the compass wavers, and every change eases. A turn, or the map tilting up, while the map is still closing in carries on smoothly from what is on screen. If the compass drops out the map turns to north and keeps its zoom for about four seconds; if no reading returns by then it eases out to the walking-radius framing. A pinch, twist, wheel or drag looks around freely; "Recentre map" comes back. Without a compass, with the phone flat, or around a browsed spot, the map shows the walking-radius framing as before.
- **Something really close that you cannot see is mentioned.** While something within 20 m is out of view (behind or beside you), a small pill over the map says so for as long as it is true: "Common Beech 15m behind you", "to your left", "to your right" (a long name gives way to the kind of place: "Pub 15m behind you"; a narrow map shortens the words to "15m behind" and "15m to left"). Anything farther off is left to the list, even with nothing ahead. A find in front that five closer ones crowded off the map can be named too, as "ahead" when it is nearly straight on. With large text the pill grows and moves to the top of the map rather than cut its words. Its arrow turns with the phone. Tapping it opens the place, as its row in the list does. It never covers the dot, moves to a clear corner rather than sit on a pin, and is away while the map is panned or another screen is open.
- Nearby ↔ selected-location transitions use a single eased ~500 ms camera move; both directions measure the inspector's settled footprint up front (not mid-transition), so the camera starts together with the panel's own expansion, and heading-up rotation/pan/zoom start together so the map never snaps through an intermediate framing.
- With minimized inspector the map still follows the walk. A map the reader has panned or zoomed is left alone:
  - user can pan/zoom freely
  - GPS updates/drag/zoom/resize must not force recenter (the same holds on the Nearby map and on a selected place while it is free-panned)
  - nothing brings a moved map back by itself, however far the reader walks: only "Recentre map" (the pointer button) does. A map that is following a walk and has not been touched keeps following
- On expand from minimized: recenter once to user + selected target while preserving current zoom intent. The target is computed against the panel's settled (expanded) footprint before either animation starts, and the panel and camera then animate together; nothing re-fits when the panel's height transition ends.
- View transitions should animate.

## Zoom and Input Constraints

- The viewport does not disable zoom (no `maximum-scale` or `user-scalable=no` on `app.html`), so on Android a reader can pinch-zoom the page wherever the map is not under their finger. The map canvas declares `touch-action: none`, so a touch that starts on the map is always the map's own gesture. Safari's page gestures stay blocked by `setupUiZoomLock` (`js/nav.js`), and ctrl+wheel zoom stays disabled.
- Map zoom is controlled only by map interactions (wheel/drag) — there is no on-screen zoom button in the main map UI.
- **The Nearby map, and a selected place's map, can be dragged anywhere and stay there.** Dragging the map on the Nearby screen, on a selected place (the location screen, while you are being guided to it), or behind the Search, Settings and Community panels, pans it freely, like any map app, following the finger one-to-one on every screen density (a phone with a device pixel ratio above 1 moves the map by the same CSS distance the finger travelled); it does not spring back, and the ring fade, 3D perspective and recentre button behave the same on all of them. GPS fixes, compass turns and refits leave the view alone while it is moved away (the map also keeps its heading), and a round "Recentre map" button appears over the map (on a selected place with a route shown it is a labelled "Back to route" button instead, since the map has left the route to the place; with no route, for instance far from the forest or on the bank of a pond you have reached, it stays the round icon). Using it eases the map back to where Nearby frames you, or to the selected place's framing. A selected place takes every map gesture the same way (drag, pinch, trackpad pinch, wheel) with or without a compass, none of them needing a drag first, and the pan stays put even if the heading drops out. On a selected place the place's marks and route simply move with the map, and choosing another place ends the free pan. Pinching or scrolling zooms the map about the point you are looking at. Picking a place, changing filters, opening a screen or a long press on the map to browse from that point all end the free pan as before. While the map is moving its pins stay on screen, moving with it; once it stops the set is replaced by the pins for everything on screen, including places beyond the walking radius, and tapping one opens it. The Nearby list and the radius in the address are not affected by panning or zooming it. Recentring after a zoom returns to the walking-radius framing. Zooming in far enough splits grouped badges into individual pins (a panned map can zoom in much closer than the walking-radius framing), and zooming out groups them again; tapping a group badge expands it as usual and ends the free pan. The button has a "Recentre map" (or "Back to route") tooltip, hands keyboard focus to the map when it disappears, and with reduced motion the map returns in one step.
- **Pinch, wheel and trackpad zoom the map on every screen**, Nearby included, about the point under the fingers or cursor. No gesture changes the walking radius; the Settings slider sets it. A zoom is a free pan where a drag would be one. A double tap zooms in one step about the point, a two-finger tap zooms out one step, and a second tap held and dragged zooms continuously (down zooms in); these take the camera as a pinch does, and a single tap still acts at once. Two fingers slid up or down together do nothing until they spread or twist. No walking-radius circle or shading is drawn on the map: the radius only filters the Nearby list and pins and frames the first view.
- **Two fingers twisted rotate the map**, on every screen that draws it (a selected place, walk and town screens included), with or without a compass or a fix, flat or in 3D; labels and pins stay upright. A twist has to pass 12 degrees first, so a plain pinch never rotates. Safari's trackpad rotation does the same, and on a desktop so does a ctrl-drag or right-drag (sideways movement turns it). Turning the map by hand switches compass heading off: the compass no longer turns it and compass prompts stay quiet, until the pointer button, which returns to your position and compass heading in one move. A walk, a town page and a place with no location offer their own way back instead ("Back to the walk", "Back to the town", "Back to the place"), shown whenever the map is turned or moved there; it frames the screen again and turns compass heading back on. Opening another screen frames it north-up, with compass heading still off.
- **A round "Face north" button** sits with the pointer button whenever the map is not north-up, its arrow pointing north, except while the map is following a route to a place with the compass (nothing floats over the route; it appears once you pan or turn the map). Tapping it eases to north-up where the map is and leaves compass heading off; the map still follows your position until you move it.

## Nearest and Filter Behavior

- Overview lists nearest items across active types.
- **The list is a heads-up view, not a distance table.** Items are ranked by how near they are *and* by whether you are facing them: of two finds the same walk away, the one in front of you is listed above the one behind you. Distance still leads — something at your back only drops below something more than twice as far ahead — and the ranking is applied before the list is capped, so a find you are walking straight at can reach the list instead of being crowded out by closer ones over your shoulder. Turning on the spot re-orders the list (with the same animated reorder GPS movement uses), but only once you have genuinely turned, so it never shuffles under your thumb as the compass drifts. Without a compass the list is plain nearest-first.
- **If your filters hide something a lot closer, the list says so near the top.** With a live compass in the forest and the phone held up, when the nearest thing the filters leave out is under half as far as the nearest thing they list and at least 30 m nearer, or they list nothing inside the walking radius, a row under the first two results (or the last, where there are fewer) reads "Your filters are hiding something 20m away." with a **Show everything** button. The distance is from where you stand now. The count at the foot of the list is not repeated while it shows.
- If nothing is found within the selected walking-radius range, the nearest list shows the closest available item for each active type and a notice says how many are outside the search area ("No cows found nearby. 3 cows are outside your search area."), with a button that widens the radius to bring those in. If the closest is beyond the widest radius, the notice gives its distance instead; it also gives the distance, and keeps the button, when that wider radius holds public or protected trees that have not loaded. While any trees that could be nearer have not loaded it says "One is {distance} away" rather than "The closest is {distance} away". While the trees of the walking radius itself are loading or have failed there is no such notice, only the note that says so.
- **The radius widens itself back out as you walk.** A radius closed right down onto one find is empty once you have walked away from it, so any position fix that leaves nothing inside the radius grows it back to just past whatever is nearest now, and the map zooms out to match. Only ever outwards, and only as far as it has to: a wide radius you chose is never pulled in, and a radius that still has something in it is left exactly as you set it.
- A first-visit link that already selects a location via a recognized URL hash (for example, `/nearby#tree=<key>`) skips the onboarding overlay, so the linked location opens directly. This does not mark onboarding as complete; it remains available when the reader later visits plain Nearby.
- **Onboarding (first visit):** On first visit (`forest-finds-onboarding-v1` not in localStorage) to the plain Nearby screen, the map opens immediately and a non-blocking card floating over the map, outside the Nearby panel, asks for location and cookies while map data continues loading. A landing-page arrival — a `/nearby/<slug>` page's own path, a `/find/<slug>/` business page's own path (not `/find/events/`, which has no single business of its own to land on), or a first-touch `?show=` link (`isLandingPageArrival()`, `js/router.js`) — uses the same non-blocking card even on a first-ever visit: that reader already arrived with their own category, or their own exact business, picked for them. The first-run card's **Enable location & cookies** action records location and usage-analytics choices together; **Not now** records both as declined and says the map is set to High Beach (see "Permissions and Consent"), with Map setup not offered after it. After that action the card simply closes: there is no further banner or hint, and the Nearby rail (with the Settings **Map setup** row) is what the reader uses to choose what to see. The first visit is marked seen once the card has been answered, so setup is not offered again. A beta tester’s one-time welcome shows first and the card follows when it closes (spec-community.md "Beta hand-off notices"). A find open when a requested fix arrives stays open, including one opened while the request was out. First visit opens no category setup: the default set (Trees, Cows, Events, Pubs & bars, Churches, Campsites, Plaques and Car parks) applies until the reader changes it from the rail or Settings **Map setup**. `js/onboarding.js` + `css/onboarding.css` hold the Map setup dialog. **Icon performance:** All `data/icons/` PNGs (excluding PWA manifest icons) are capped at 256×256px — sufficient for the largest canvas draw size at retina zoom — reducing per-icon sizes from 400KB–1.4MB to under 100KB. `pin.png` and `trees/logo.png` are preloaded via `<link rel="preload">` in `app.html`.
- **Map setup from Nearby:** Map setup (labelled **Map setup** rather than Filters) is reached from the Settings **Map setup** row; the rail's group icons open their cards, not Map setup, and the rail has no Map setup link and there is no separate button beside the Nearby heading; see "Nearby filter rail" in `spec-data-rendering.md`. It opens a translucent, blurred dialog over the unchanged screen: a switch for each category group with **Done** (see "Map setup dialog" above). Each opening starts at the question, even where a short screen scrolls the heading away and it was closed scrolled down. The route `/nearby/filter` opens the same list, so older links continue to work without reviving the removed live filter panel.
- **Location on a returning visit:** boot requests a position in parallel with map data loading — so the map usually opens centred on the user — and asks for a live fix, never one the browser cached before the page opened (such a fix can be tens of metres behind the device, and the You dot would jump there and then back when the first live fix arrived), but only when that request cannot put an unexplained system prompt on screen: the permission is already granted, or this person turned location on in the app before (`bootMayRequestLocation()`, `js/permission-asks.js`). Otherwise the map opens on `DEFAULT_LOCATION` and the app asks in its own words first ("Permissions and Consent" below). Immediately after a successful fix, compass permission follows: non-iOS browsers auto-grant; iOS Safari only allows `DeviceOrientationEvent.requestPermission` from a real tap, so it is asked from the same tap that asked for location, and otherwise offered by the "Enable compass" card. **Generated `/nearby/<slug>/` pages and bare `/nearby`'s static index render `#consentBanner` un-hidden** (`scripts/generate-find-pages.js`), so the location ask is on screen before JS runs. Until `boot()` runs `floatConsentPrompts()` the card sits in the Nearby panel, as it does for a no-JS visitor; boot then moves it to `<body>`, where it is `position: fixed` over the map and takes no layout space. That move is one visible change, from the panel to the map, when JS runs. It has not been measured for layout shift on the static pages. `boot()` hides it synchronously when every question is already answered and no first-run card applies, and otherwise as soon as the permission state has answered, so a returning visitor never sees it flash on and off. Any question still unanswered is asked in this card at boot (see "Permissions and Consent").
- **No real location fix:** denied, timed out, unsupported, or skipped in the first-run card — the map still opens usable rather than bare. `applyDefaultLocation()` (`js/app.js`) stands in with `DEFAULT_LOCATION`, a well-known central forest spot (High Beach), run through the same pipeline a real fix uses (nearest-tree/cow/pub/etc, the Nearby list, the walking radius), so everything works immediately; the walking radius starts at the ordinary 5-minute default (`DEFAULT_LOCATION_WALKING_DISTANCE_MINUTES`); an explicit `?radius=` or a `/nearby/<slug>` landing page's own 30-minute default still wins (see "URL / navigation state" below). The stand-in is flagged (`state.userLocation.isDefault`) so `hasRealLocation()` (`js/nav.js`) can tell it apart from an actual fix: the "You" dot and the facing-direction radar cone never draw for it (they would misrepresent where the reader actually is), and the locate button keep treating "no real fix" as the reason to ask for one, rather than being satisfied by the stand-in. **The invite shown alongside it (`offerLocationInvite()`/`showLocationInviteBanner()`, `js/permission-asks.js`) is a dismissible, non-blocking card — `#locationInviteBanner`, the same floating treatment `showConsentBanner()`'s own card uses — never a full-screen modal**: the map and Nearby list behind it are already usable, so there is no reason to cover the whole screen. When it is shown, and when it is not, is in "Permissions and Consent" below. A `/nearby/<slug>` landing page takes the same stand-in too, rather than listing its whole category unsorted: it already defaults its own walking radius to 30 minutes regardless of location (see "URL / navigation state" below), so this just gives that radius a real centre to measure distance from. **Unlike the dismissible invite banner, which the reader can tap away and never see again, the Nearby heading's own type line carries a persistent explanation** (`overviewHeadingText()`, `js/app.js`) — "around High Beach" in place of "around you" in whichever count phrasing is already showing (the walking radius itself is not named in the subtitle) — for as long as the stand-in is what the list is actually measuring from, so dismissing the banner never leaves the list's own High Beach centring unexplained. This used to be a separate, persistent sentence at the top of the Nearby list body (`overviewNearestHtml()`) — folded into the heading's own type line instead, since the two were saying the same thing one above the other. **On a `/nearby/<slug>/` landing the server-rendered list is kept on screen throughout boot** — no rebuild, and no inspector slide-in — until a real fix arrives (`_serverRenderedNearbyList`, `js/inspector.js`). When a reader taps a location button on that landing, the High Beach list stays on screen with a "Finding your location…" line above it; a granted fix re-sorts it around them, and a refusal or error removes the line and keeps the High Beach default list.
- **Compass permission — iOS sessions:** iOS Safari allows `DeviceOrientationEvent.requestPermission()` only from a user gesture and may forget access between visits. A stored `forest-finds-compass-permission-v1` value of `"granted"` is therefore treated as `"unknown"` at boot on iOS-like browsers (those where `DeviceOrientationEvent.requestPermission` is a function). A usable heading confirms that access still holds; otherwise the shared location action or a navigation tap can request it. No separate compass permission card or gate appears. On non-iOS browsers no user gesture is required and the stored value is used as-is.
- **Default filters:** On first visit, **Trees**, **Cows**, **Events**, **Pubs & bars**, **Churches**, **Campsites**, **Plaques** and **Car parks** are selected. All other subfilters start deselected. A saved filter set is never topped up: a reader who saved a set without car parks keeps it.
- **Filter persistence:** Active filters and expanded groups are saved to `localStorage` under `forest-finds-filter-state-v1` and restored on next visit.
- Supported overview filter groups and subfilters:
  - **Nature:** trees, cows, waymarked trails, ponds & streams
  - **Food:** pubs & bars, restaurants, cafés, shops
  - **Transport:** bus stops, underground stations, national rail stations, car parks
  - **History:** historic places, royal history, WWII sites, social history, plaques, blue plaques
  - **Locations:** celebrity associations, science, education, medicine, literature, theatre, politics, art, churches
  - **Stories:** legends, film/TV locations
- **Events:** events (a single subfilter — fairs, guided walks, markets; see "Events" above)
- **Note:** Paths, hydrology, nature designations, and buildings are always visible as base layers and not included in filters.
- Filters are multi-select within and across groups.
- Selecting a top-level group enables all subfilters within that group.
- Deselecting all filters shows all content.
- Nearest list entries show icon/type, distance, and directional cue; the nearby header uses generated nearby/walking PNG icons from `data/icons/`, and bus entries use the generated bus icon.
- **Keyboard navigation:** with focus on a list row (or, on the Search screen, the search field), <kbd>↓</kbd>/<kbd>↑</kbd> move focus to the next/previous row in whichever list — Nearby or Search results — is currently shown; <kbd>↑</kbd> from the first row returns focus to the search field on Search, and is a no-op on Nearby (which has no field above its list). <kbd>Enter</kbd> on a focused row opens it, the same as a click or tap — no extra handling is needed for that, since a focused `<button>` already activates on Enter. Arrow keys elsewhere in the inspector (the Filter/Settings/Report screens, for instance) are untouched.
- **Browsing another spot:** a long press (touch or mouse held still) on empty ground on the Nearby screen moves the Nearby view to that spot: the list and pins are filtered by the walking radius from there, and **Use my location** returns. A single tap on empty map (ground, roads, railways) does nothing on any screen: it never moves the camera or the browse spot, deselects, or leaves the screen (the exception: while a group that cannot be parted is spread into its pins, the tap folds them and leaves that group; the camera and the browse spot stay where they are). Tapping a pin, waymarked trail or label opens it, however far away it is.
- **What a long press does not move the browse spot to:** a press that lands on something with a place of its own (tree, place, cow, pin, group, label of one, or a waymarked walk) does not move it; a tap opens those. A long press on a road or a street with no pin does move it. Background polygons (forest, nature designations, water bodies) are not selectable at all — tapping inside the forest is a tap on open ground.
- **Relocating stays in the nearby view, and the map slides to the spot.** Moving the browse anchor animates by sliding the *map* behind a stationary centre point over about half a second, rather than jumping there. The view keeps the same zoom, the same framing, so repeated browsing steps from place to place rather than progressively zooming out. Another long press moves it again; **Use my location** or the pointer button returns to you.
- **In 3D, the whole walking distance stays framed when browsing.** Full 3D normally lets the ground behind you run off the bottom edge, because you are standing at the pivot facing forward. A browsed spot is not somewhere you are standing, so that stops applying: the pivot sits at the centre of the map area instead of near its bottom, the entire walking-radius area is framed inside the available map area, and the content inside it (roads, paths, full-size pins) is no longer hidden behind you. Standing in your own surroundings is unchanged.
- **The new surroundings arrive after the move, not during it.** While the map is zooming or sliding, the pointers already on screen stay visible and move with the ground; they are regrouped, and the new set replaces them, once it settles. Your own "You" dot is never hidden.
- **Your live position stays legible.** The real GPS fix is shown as a layered blue location puck with a soft halo and crisp white edge; in 3D tilt the puck is projected as a small ground-plane mark, so it flattens with the map instead of floating upright. The `You` pill is hidden by default and appears only after tapping the puck, then disappears on another map tap. The puck is never replaced by the browse anchor. When browsing a different spot, the amber anchor marker, the lightly shaded user cone and the persistent "Use my location" control explain the relationship between the two positions.
- **A tap never moves the browse spot.** A tap on a pin, waymarked trail or label opens it, however far away it is; a tap on ground does nothing (on the 2D map it folds a group spread into its pins, and leaves that group, with the map staying where it is). Only a long press (or a tap on a group, which expands it) moves the browse point.

### Nearest count control

- A nearest-items dropdown select is shown below the nearest list.
- Options: 3, 5, 10, 15, 20, 25 items.
- Default: 10.
- Changing the selection updates all of the following in sync:
  - number of nearest items listed
  - number of highlighted targets on map
  - camera fit to keep all overview targets visible

### Nearby list footer

- The nearby list shows only the nearest items and the walking-radius summary header.
- The walking distance selector and app version are **not** shown in the nearby list.
- Every Nearby view ends with a quiet **Something missing from here?** control (the no-location view too,
  since the walker may be standing where the list is wrong). It never changes row order or counts and
  survives the in-place list patch. The control is at least 48px tall, centred with extra space above, and carries a small map-pin-with-plus icon beside the label (decorative, hidden from assistive tech) while staying visually quiet. It is not part of the list's
  change check.
- Tapping it opens the report as a **full-screen modal** (fixed, covering the whole viewport on a solid
  surface, scrollable when tall, respecting the phone safe-area insets), still launched from that footer
  control. Nothing of the Nearby list or the map shows behind it. It sits outside the list, so the list's
  GPS-driven rebuilds and reorders (rail tap, location or radius change) cannot move it and typed text,
  the chosen kind and focus survive them. Page scroll behind it is locked while it is open and restored on
  close. Its header shows the short title **Report missing** (the dialog's accessible name) and an icon-only
  **X** close button (at least 44px square, accessible name **Close**, visible focus ring). Escape, Close or Cancel closes it and returns focus to the control that opened it (the footer control from Nearby or Search), where it stays however
  long after the close the list is rebuilt, unless the reader has moved it; focus starts on
  the chosen kind and Tab stays inside while it is open, wrapping between the first and last control
  that can take focus (disabled and hidden controls are skipped). Like the other secondary screens it adds no
  history entry, so browser Back does not close it. It is styled like the other secondary screens: a soft page
  surface, a white header with the forest-green rule and a bold title, and the form as one white card with a
  16px side gutter, 48px fields and buttons, a green focus ring and green radio controls; the Tree rule sits in
  a tinted callout and the location line in a soft green strip. It fits 320 to 414px wide phones and desktop
  (the form is capped at 560px) with no sideways scroll. **Motion:** it rises 28px and fades in over 280ms
  (`cubic-bezier(0.22, 0.8, 0.24, 1)`, the Community card curve) and sinks and fades out over 200ms on Close,
  Cancel or Escape, using transform and opacity only. While it leaves it ignores pointer input, page scroll is
  already restored, and it is removed from the page (and focus returned to the footer control) when the exit
  finishes. With reduced motion it only fades (120ms), with no transform. The body holds **What's missing?** (Tree, Place,
  Something else), a details box (required for Something else and for a Place the walker is not at), an **optional photo** field for every kind (the same size and
  type limits and error messages as the other report forms), a location line, **Send report** and Cancel.
  Place also has a required **Name** and a required **Type of place** (pub, café, restaurant, shop, toilets, car park,
  visitor attraction, other) that starts on **Choose a type**, so no type is filed by default, and a checkbox
  **I'm at this place now**, ticked when the form is opened from Nearby (or I found it) and unticked from Search or
  Feedback. Place and Something else show the public GitHub page notice; a Tree report is not published, so it does not.
- **One form for anything missing.** The same panel opens from the foot of every Nearby view, from Search, from the
  Feedback screen's **Something missing from the map?** button and from **I found it** on a walker-added tree (on Tree,
  with the tag filled in). Close returns focus to whichever control opened it. From Feedback and I found it it behaves
  as from Nearby.
- **Tree** (the default choice) shows a short rule and a required **Tag number** field. The rule says we
  only want trees that have a tag, that the walker must stand next to the tree before sending, and that
  their location is recorded with the report; it does not promise the map will change. The location line
  says the report is taken from where the walker is standing. Send does not file without a tag number
  (the field is focused and marked invalid, with a message that a tag number is needed), and a tag the
  new tree cannot have (an unusable tag such as 0, or a tag already on the map) is refused the same way,
  with a message saying why. Place and Something else show no tag field or rule.
- **What needs the walker at the spot:** a Tree always; a Place with **I'm at this place now** ticked; Something else
  from Nearby. Without an accurate fix these say what to do (turn on location, wait for GPS, step into the open; a
  Place adds *Not there? Untick “I'm at this place now”.*) and do not send. Something else from Search or Feedback, and
  a Place with the box unticked, need no GPS. The location line (`.community-location`) follows the fix while the form
  is open, for beta members and everyone else, and is hidden for a Place with the box unticked. Screen readers hear it
  only when it turns between good and waiting (`.nearby-missing-announce`), not as the accuracy figure changes, and
  never while the line is hidden; ticking or unticking the box announces the line that replaces the other, once. The
  public notice says *a map position* only when the report will carry one (not for a Place with the box unticked, nor
  Something else from Search or Feedback without a good fix). The
  location message at the foot of the form goes once the fix is good.
- **A Place the walker is not at** (box unticked) is sent for review with **no position**, earns no place coins (it
  can still earn the +1 feedback coin once fixed), and needs Details (hint *(needed)*). A line above Details reads
  *Tell us where it is in the details. We won't send your position.* A missing report sent without a position also sends the page address without its query or hash.
- **Field messages** (tag, name, type, details) appear directly under the field, which gets an error-colour border and
  `aria-invalid`, is tied to the message with `aria-describedby`, takes focus and is scrolled into view with the message.
  A message goes when its field is edited, or when the kind or the checkbox changes. Location and send failures stay in
  the status line at the foot.
- **Opened from Search** (the control in "Search Screen") **the default choice is Place** (elsewhere Tree). The search
  text, taken once when it opens (typing in Search behind it changes nothing), pre-fills the Name for Place and the
  Details otherwise. A line says *We'll send what you searched for with the report.* whenever the query goes with it,
  with `locationContext` `{ type: "search", name: query }` and details *… missing, searched for “query”.* **The query is
  not a note:** Details equal to the query (or cleared) add nothing and, for a Tree, send no `note`. **Something else is
  never refused for empty Details** from Search.
- **Opened from Search or Feedback**, Something else with a good fix includes the position (*We'll include where you are
  now, accurate to about Nm.*) and without one reads *You don't need to be there. Say where it is in the details.* A Tree
  with location off says *Trees need you to be standing at the tree. Choose Place if you're not there.*, while a fix
  that is still arriving or too poor keeps the live guidance.
- While a report is on its way, **Send** looks disabled (`aria-disabled`) but keeps the focus, so Escape and the Tab
  trap still work; a second tap sends nothing.
- After a successful send (sent or queued) the form gives way to what happened and one **Done** button, which takes the
  focus, is described by that message and closes the panel like Close. A second tap cannot file the same report again;
  opening the panel again starts a new report.
- A photo, when chosen, is sent with the report: Place and Something else reports carry it to `report-missing-data`,
  and a Tree report carries it on the community new-tree request (kept privately for the review and not
  published). Offline, a report with a photo is queued like any other. Without a photo nothing changes.
- **A Place with the box ticked and an accurate fix is a new place**, recorded the same way from every entry point
  (`communityFileNewPlace`): a `place-check` `NEW_PLACE` report with the name, type, note and photo at the walker's
  position, the community ledger report, and a **Your Finds** entry. It is queued in the outbox, so it works offline.
- **Something else** (and a Place the walker is not at) files a `missing-from-nearby` report via
  `report-missing-data` (a reviewed GitHub issue labelled `missing-data`), with the walker's position when there is one (never for a Place)
  and, as context, the active filter titles from Nearby, the query from Search or the Feedback screen. A **Tree** report
  instead goes through the community new-tree path (`NEW_TREE`: tag number, the walker's fix and its accuracy, and the
  details as the note), where a second finder confirms it.

## Search Screen

One search box over everything the map draws, reached from the magnifier in the inspector's
main navigation (`#searchToggle`) or directly at `/app#search`. It replaced the tree-number-only
search that used to float over the map on mobile: a tree tag is one of the things it finds, not
the only one.

The field's outline (a 2px border on the field wrapper, `--border-accent`) keeps at least 3:1 contrast against both the panel behind it and the field fill; the input inside draws no border of its own.

- **What it searches:** veteran trees (common or Latin species name, generic “tree”/“trees”
  type, and tag number, with or without the leading zeros printed on the tag), places
  (name, category group and subcategory, and useful source metadata such as address and OSM
  classification), roads, waymarked trails, water features, railway lines, and the live cows by
  serial number. This means searches such as “Food”, “Cafés”, or a venue's street can discover
  a location even when its name is unknown. Roads and railway lines are only in reach this way —
  the Nearby list does not carry them.
- **Results use the Nearby list's exact row layout** (`.nearest-item`): its icon column and
  name/meta content column, passive `.nearest-walk` metadata, type label and direction arrow. A find therefore looks
  the same whether it was searched for or walked past. Choosing one opens exactly the screen a
  map tap or a deep link would, through the same `SELECTION_ROUTES` table, and the map animates
  to it.
- **Matching ignores case, accents and punctuation**, so "st marys" finds "St Mary's" and
  "cafe" finds "Café". Each field is ranked on its own — exact, then prefix, then whole-word,
  then substring — so a tree's tag can match exactly without its species name diluting it. A bare
  species word ("oak", "holly", "hornbeam") whole-word-matches every tree whose common name
  contains it ("English Oak", "Holm Oak", …), so searching a type of tree returns every nearby
  tree of that kind, not only one searched by its exact full name. A multi-word query that no
  single field answers still matches when every word appears somewhere in the entry. Equal
  matches are ordered by distance from the Nearby origin, except that a tree with exactly the typed
  number on its tag comes before any tree that only has it as another number (its record in the
  register or its national tag), however near that one is.
- **A name the map repeats is not allowed to fill the list.** A street arrives from
  OpenStreetMap as many separate ways, so a line feature (road, trail, water, railway) is listed
  once — the nearest piece of it. Points are capped rather than collapsed: the eight bus stops
  called "Forest Road" are three rows, leaving room for the street itself. At most 30 results.
- **Search ends with the same quiet "Something missing from here?" control as every Nearby view** (see "Nearby
  list footer"), whenever the query is long enough to search: after the matches, after the "Nothing on the map
  matches" line, and while trees or places are still loading with no match yet. Not on the empty prompt or the
  "Keep typing" prompt. It lives in its own container (`#mapSearchMissing`) after `#mapSearchResults` inside
  `.search-screen`, outside the screen-reader status (`#inspectorStatus`, which announces only the result summary), so it is not re-announced as results change. It is rebuilt only
  when it appears or disappears, so the same button persists across keystrokes and keeps focus. The panel it opens
  starts on Place, is pre-filled with the query and needs no GPS for Place or Something else (see "Nearby list
  footer").
  **Towns in Search:** a query that is part of a town's name (data/towns.json, once loaded; the results re-run when it arrives) lists that town first, as a link (`.search-town`) with its sign-post icon and a "Place" label, to `/places/<slug>/`. It is a full navigation, so Back returns to Search at `/nearby/search`. A query matching only a town shows just the town.
- **It works with no location fix**: matches are still listed, without distances or walk times.
- **Nothing found:** the shared empty screen titled "No matches" with the hint "Nothing on the map matches “…”." is followed by one "Browse by town" link to `/places/` (handled in-app like "Explore other places"); no town names are listed.
- **Trees or places failed to download:** the results start with the Nearby list's download notice and its **Retry** (`spec-data-fetching.md`, "Fallback Strategy"), and neither "No matches" nor the species lens's "No … trees found." is shown (the species lens shows the notice for missing trees only).
- **Results while data is still arriving:** while the tree or place layer is still loading, the screen shows "Still loading trees, results may be incomplete" in place of "Nothing on the map matches", and the results re-run when that data lands while the screen is open. The places step finishes when the places (with their folklore and events) have landed, not when the larger roads, paths and environment files do, so the note goes as soon as trees and places are in.
- Typing only re-renders the results list, never the field, so focus and the caret survive; the
  results are re-rendered at most once per animation frame.
- **Keyboard: <kbd>Enter</kbd> in the field opens the top result** (the one the list is already
  sorted to put under the user's thumb) without needing to arrow down to it first, dismissing the
  on-screen keyboard on a phone. <kbd>↓</kbd> from the field moves focus into the list instead,
  for stepping to a result other than the first — see "Keyboard navigation" above, which this
  shares with the Nearby list.
- **Keyboard: <kbd>Escape</kbd> in the field clears the query** and leaves Search open. Search opened from
  `/places/` has its own `/nearby/search` entry. Clearing the field removes its live `?q=` by replacing that entry;
  repeated Escape leaves the empty Search entry unchanged. Back still returns to the originating Places map.
- **Two tabs, "Places and trees" and "Walks".** Walks match by title and have their own tab, so that their cards do not push
  the places and trees down; "Walks" shows how many match beside its name. Search starts on "Places and trees". Back to Search (from
  a walk opened from the Walks tab, say) returns to the tab that was showing; opening Search afresh starts on the first again.
  Where no place or tree matches and a walk does, the first tab says "No places or trees match “<query>”. Walks do." On the Walks
  tab with no walk matching it says "No walks match “<query>”.".
- **The map highlights the results, not just the list.** The top 10 matches (nearest first) are drawn with their ordinary map pins — no separate ring or highlight styling, and not dimmed or hidden by whatever category filters are active — while everything else in those categories is left off the map. Search offers no control of its own to clear those filters; the Filters icon next to the Nearby heading is one tap away instead. The camera fits itself to those matches plus the user's own position, after a short typing pause as the query changes, rather than showing the same fixed view as the Filter, Settings and Feedback screens. See "Search's camera and highlighting" in `spec/spec-data-rendering.md` for the mechanics.

## Walks beta

Walks are a beta feature, shown only where Community is on for the person (`walksEnabled()` in `js/walks.js`, the same feature answer as Community: `communityEnabled()`). Without it there is no Walks chip (`setWalksFilterAvailable(false)` in `js/categories.js` takes it, and the group's "& walks" label, out of every list), no walk lines on the map, no Walks tab on a town page, no "On the <walk>" rows and no walk screen: `loadedWalks()` is null, and `data/walks.json` and `data/walks-trails.json` are not even fetched (they load the moment the feature answer turns it on). `/places/<town>/walks/` shows the town page (About tab) and its address is replaced with `/places/<town>/`. No public page lists walks: the build writes no `/places/<town>/walks/` page, the town hub page names none and its title reads "places and history". The About tab (live and generated) links to each category page as visible text ("Pubs in Epping (10)"), has a visually hidden heading with the town name, and its sections sit one level under the sheet heading (h3 live, h2 on the generated page whose h1 is the sheet title). A capped generated Nearby page (60 rows) says "Showing the nearest N of M places" and its ItemList counts the rows it lists. Without the beta the live town sheet takes over the generated page as soon as the places are in (no wait for walks). A walk is listed under every town in its `towns` array, not only the one it starts in (`walksForTown`). **The walk's title stays put between stops:** stepping from stop to stop (arrows, bars, Next) never rebuilds the sheet header, and a stop or checkpoint keeps the compass corner's room reserved (`.inspector.is-walk-stop .panel-header`) whether or not the arrow is showing (it is gone at a reached stop and back at the next), so the title keeps one width and never re-wraps or moves the heading. **The stage slider persists too** (`keepWalkSegments`, `js/walk-screen.js`): the whole progress row (step arrows and bar strip, with the back control where it sits in the row) is the same DOM node on every stage, for stops and for checkpoints, trail walks' included (the arrows only update their disabled state, and the outgoing copy of the row is hidden during the slide); it is updated in place and only its yellow marker slides to the next bar with a `transform` (`--motion-slow`, `--ease-in-out`; none under reduced motion), while only the content below it changes.

A stop count and its unit ("N stops", "Stop N of M", "N of M stops", "N stops to go") are one non-wrapping element (`.walk-card-count`, `walkCountMarkup`) wherever they show, so a count of 1, 10 or 100 never breaks between the number and the word.

Trail walks (`data/walks-trails.json`, 38 walks: 10 official routes, 4 OpenStreetMap routes and 24 start markers) open the same walk screen. The file is validated like `data/walks.json` (`validateWalks(doc, { trails: true })`, `loadTrails`, `scripts/lib/walks.js`): the `trail` tag, one stop, no coins, a known `routeKind`, https credit links, and no two trails linking the same Visit Epping Forest page. `scripts/import-osm-walk-routes.js` can be required without running and accepts a LineString or a MultiLineString. A trail walk has no numbered stops list: the screen shows where it starts, its difficulty and terrain, the route status (a start-marker walk's credit reads "Start marker only; check the linked source for the route"), the source's attribution and its source links (and, where the walk has publisher material, plain external links to it marked "Link only; owned by the publisher"), and "Start the walk". Its length and time come from the source (`km`, `distanceText`, `durationText`; `walkLengthTimeText`), never a "0.0 km" measured from one point, and walking it earns no coins of its own; its coins badge and tile chip show only the veteran-tree checkpoints that pay a coin, and only when it has some. A `/places/<town>/walks/` first visit whose feature answer is not yet known keeps the Walks tab while the answer is awaited (the walks list reads "Finding walks..."); a "not in the beta" answer then replaces the address with the town page, and a "beta" answer shows the walks. Neither data file is in the service worker's install or sync lists, so a device without the beta never downloads them; once the page has fetched them they are kept in the data cache and refreshed by the data sync.

**The /walks page** (beta only; `netlify.toml` and `server.js` serve the app for it, and the service worker treats it as a generated-page navigation): the Nearby list with the Walks chip alone, headed "All walks", every loaded walk grouped under each town it passes through (`walksGroupedByTown`, a walk through three towns appears in three groups, each group a labelled `section` with the town's signpost, its name as a link to the town and an "N walks" pill; the heading carries the total in a pill). It sits under the "Walk progress" summary once any walk is started. A town's Walks tab ("Walks in <Town>" lists every walk passing through it) and the Walks chip list link to it with "All walks". Without the beta, once the feature answer is known, `/walks` is replaced by `/nearby`.

**Walks pages stay 2D and still.** `/walks` and a town's Walks tab hold the map flat whatever the phone's pitch (`tiltFlatScreenActive` includes `walksPageShowing()`), and the 3D view returns on leaving. A new location fix never rebuilds the list: the walk cards (and their badge pictures) are kept as the same nodes unless the list itself changes, as on the other town tabs (`selectOverview`'s same-markup check also covers `.nearby-walks`). A card's badge is its own stacking context (`.walk-card`); the filter bar scrolls away with the list.

**Town pages stay 2D.** A town's page (`/places/<town>/`) holds the map flat on every tab (About, Nearby and Walks), whatever the phone's pitch (`tiltFlatScreenActive` includes `townFrameScope()`), like the forest-wide places map (`/places/`) and the walks pages; opened from a map that was turned to the compass or tilted, it eases to north-up and flat with the camera move (at once with reduced motion); a place opened inside the town (a pub, a tree or any other place; not a walk, which stays flat) follows the phone's pitch like any other location, and the 3D view returns on leaving the town.

**Explore opens folded on a phone.** On a phone's `/places/`, with the 3D or the flat map, the panel is folded to its handle, its title, "Epping Forest Finds" (with the Christmas robin on it in his days), and the section tabs, so the map has the room. It is folded from the first paint of a direct load. A tap on it, the handle from the keyboard, or a pull opens the list; it then stays as the reader has it, also under Settings or Search opened over Explore. Coming back to `/places/` from another screen folds it again. Nearby, a town, a place or Search open the panel as usual. While folded the list cannot be seen or reached by keyboard or screen reader, and the handle says it is collapsed. The location question stands above the folded panel, so the tabs stay in reach. Without JavaScript the served list is open.

**Beside the map the panel never shrinks.** On a computer or tablet the side panel is always at its full height, on Explore and every other screen, with nothing to fold it with; the 3D forest is framed in the clear part next to it. A window widened from a phone's width shows the full panel; narrowed again it behaves as a phone's.

**3D Places map.** On a phone or computer that can draw it, `/places/` shows the whole forest as a 3D picture of the towns, in place of the usual towns map; the Places list is unchanged and remains the accessible way in. A still picture of the forest is there at once, however Places is reached, until the 3D one is ready; a tap on it opens the town, and the towns map never shows on such a device. The first time on a page load the 3D forest then opens: from close to, among the buildings, trees and a passing train of one town (the reader's own if they are in the forest), past two or three landmarks and out to all of it, in about five seconds. Any touch takes over from there. After a town's page has been open, or if the reader has begun to use the page, it is simply there. It stays behind Settings, Feedback and Search opened over it, results and all. The panel is folded there (see "Explore opens folded"). On phones and tablets all nine names are always there beside the forest, and open their town; with a mouse a name shows when its town is pointed at. The Community screen shows this same forest with the reader's own pins (places and veteran trees visited or checked), framed by the camera and with no town names; see spec-community.md "The Community screen". One tap anywhere on a town, or on its list row or name, opens that town's page: the town springs up, the camera goes in on it and the others drop away, so it stands by itself in 3D above or beside the panel, with its woods, houses, trains, cows and large landmarks. The forest and a town can be zoomed right in on to see the buildings, trees, houses, cows and trains, and moved, turned and tilted, with fingers or a mouse; zooming never opens anything, and a "Whole forest" (or "Back to" the town) button leads out again. With the forest seen from close to, tapping a landmark or a cow with a collar opens that; anywhere else on a town, the town. In a town, tapping a landmark opens that place, a cow with a collar that cow, and the trees the town's trees. A place, tree or cow chosen anywhere (Search, a list, a pin, its building or a link) opens its page with the camera gliding down to a close view of it in its town, with no route; its walking time is a button, and tapping that starts the walk on the ordinary 2D map with the route (Back returns to the close view). A town's About and Nearby tabs, and the Explore button, bring a map that was zoomed by hand back to the whole view. Choosing a kind of place (a count tile such as Pubs, or some of the filters on the Nearby tab) leaves the 3D town where it is and drops the app's own pins on it: they stay on their places while the town is moved, turned and zoomed, a tap on one opens that place, and a tap on a group of them goes nearer until it parts. Whatever else shows the town's map (the Nearby tab with everything showing, setting off for a place, the walks, and the trees, of which there are too many to stand on it) turns into the ordinary 2D map: the houses and trees sink into the ground, the painted streets, woods and water melt into those of the map everywhere at once, and the pins come last. Back brings the town up again, with its pins if it had some. The Nearby tab with everything showing keeps the town's small landmarks, trees and cows over the map. A town page opened directly shows its 2D map first and the 3D town then comes up out of it, unless the reader has already used the map or the panel. Back, Escape, "‹ Epping Forest" and the Places tab move straight back out to the forest, with its towns springing up out of the map, and any other screen fades the 3D away. In the dark theme it is night: the buildings are floodlit and the windows of the buildings and trains are lit. With reduced motion the same screens show with no movement. The ordinary 2D map, with the panel folded the same way, is used, with no message, when Settings "3D view" is off, the browser has no WebGL2 or draws in software, or data saving is on; it is also what shows when the 3D files do not download (including offline before they were ever saved) or the device keeps losing the graphics context. A phone that takes the 3D picture away while the app is in the background has the forest back as a still picture at once, and in 3D shortly after.

**Arriving from a trail sign.** A trail sign's QR code is `https://www.eppingforestfinds.uk/sign/<walk id>`, which redirects (302, with or without a trailing slash) to `/walks/<id>?from=sign` (`netlify.toml`; `server.js` locally; `sw.js` on a device with the app installed, so a scan works without signal), and it is that address the app reads (`signArrivalWalkId` in `js/router-rules.js`). The signs have their own prefix so that the App Clip, registered for `/sign/`, never opens from a shared walk link. With walks on, once the walk opens it wears a welcome card (the banner card, `signWelcomeBannerEl`, with a map-pin and a close button): "You're at the start" and "<start name>. Follow the line to the first stop." Nothing else on the walk screen changes. It shows once: the app drops `from=sign` from the address, so a reload or a copy of it is the plain walk. It goes for good when it is closed, when the reader opens a stop (Start the walk included), or leaves the walk. It never stacks on another card: it waits while the location, analytics or notice card, a dialog, or the "Update ready" or "Saved for offline" banner is up. A restart from that banner before the card has shown does not lose it (kept in `sessionStorage` until it shows or goes). The 3D view is not offered for the rest of that visit (until the app is next loaded). Walks stay beta only here too: anyone else gets exactly what a plain walk address gives them (Nearby), with no card. On iPhone the same code can open the [App Clip](spec-native.md#app-clip). The card is announced to screen readers, its close button is a full 44px target, and closing it from the keyboard moves the focus to Start the walk.

**A walk's own address.** `/walks/<id>` is a real address but no generated page: walks are a beta feature, so the server sends the app shell, the beta guard shows a non-beta visitor Nearby, and robots.txt, `X-Robots-Tag: noindex` and the sitemap keep every walk out of search; see spec-marketing.md "Walk pages". Inside a walk the fragment names the view: `#stop-<n>`, `#checkpoint-<order>` (a tree checkpoint) or `#complete`, each its own history entry (see spec-data-rendering.md, Walks).

**A walk's header and places.** A walk's header carries a "‹ Walks" pill (the town page's back pill, `walksCrumbMarkup`) that opens the Walks list. It always sits at the far right of the panel on its own row above the title, with the navigation arrow underneath it (never beside it, so it cannot overlap the title) and is drawn in the muted ink on a faint line, not an accent colour. The walk page lists its places once, as the standard place tiles; there is no separate plain-text list of place names.

**3D navigation.** On for everyone unless switched off in Settings (only where the 3D map can be shown, else the flat map is used): the map's pointer button offers to show the way to a place or a walk stop on the 3D town, and starting a walk does so by itself; otherwise walking is on the flat map, and a place's own page is only looked at in 3D (spec-data-rendering.md "3D navigation"). It works with no signal once the whole 3D map (about 14 MB) is saved, which happens in the background for those who switch it on by hand or press Save now; and a line under the switch says how far that has got, with Save now or Try again where it needs the reader (spec-data-rendering.md "The 3D map saved for offline").

**A walk's camera.** While a walk is on screen (any stop panel, the list of stops, the finish card, unless it is being navigated in 3D) the map is north-up and leans back with the phone exactly as Nearby does (same threshold, curve and 3D view switch; a flat phone looks straight down), and frames the whole route and every stop in the map the sheet and the top chrome leave (`frameWalk`, `focusVisibleArea`). The fit is solved for the lean the phone is held at and again as the phone tips, so the route is not cut off (not once the reader has moved the map). With reduced motion the walk is flat (the exception is an unreached stop while the reader has a location, which is being navigated to like any other place). A resize or a sheet-height change refits it, and a GPS fix never re-frames it on the reader (only "Navigate to <stop>" does). **Once the reader drags or zooms the map it stays where they put it** (`walkMapExplored`, `markWalkMapExplored`): no resize, sheet-height change or GPS fix re-frames it, neither on them nor on the whole route. A gold button, "Back to the walk" (`#walkBackButton`, styled like the browse banner's "Use my location", at the recentre button's corner, 44px tall), appears and frames the whole route again (`walkBackToRoute`, which calls `frameWalk`); opening a stop or the stop list also frames the walk and takes it away, and it goes with the walk screen. While being navigated to a stop the selected place's own free pan and "Back to route" apply instead. "Start the walk" / "Continue the walk" opens the first stop not yet reached; until that stop is reached its panel carries a "Navigate to <stop>" button (`data-walk-navigate`, `walkNavigateToStop`): it draws the in-app walking route from the reader's real position to the stop (the same route a selected place gets, through `selectedCompassTarget` returning the selection's `navTarget`) and frames the reader and the stop together; with no real location it asks for it as "Use my location to check in" does, and an out-of-range stop ("You're 835 m away. Get within 75 m...") offers the same button. The first point of a trail walk is its start marker. "Open in Maps" (`walkDirectionsUrl`: Apple Maps on Apple devices, Google Maps otherwise, from the device's own position) stays only as a small secondary link. The navigation belongs to the view it was asked on: moving inside the walk (the next stop, All stops, a check-in, the complete card) lets it go (`setWalkView`), so the walk is framed again, GPS fixes no longer re-frame it and "Back to the walk" returns once the map is moved. **Check-in range:** "I'm here" appears within 75 m of the stop and stays until the reader is more than 90 m away (`WALK_STOP_LEAVE_METRES`), so fixes wandering about the 75 m line neither flip the control nor announce again; the distance, the 10-second recheck and the tap all read the fix the device delivered (`state.rawUserLocation`), and a tap only checks in on a fix that is accurate and recent.

## Settings Screen

- Accessible via the generated settings icon button in the inspector header.
- Sections, top to bottom: **Your account**, **Walking radius**, **Map setup**, **Appearance**, **Reminders**, **Privacy**, **About**. The iPhone app adds **Siri and Action button** above Appearance ([spec-native.md](spec-native.md) "Siri, Shortcuts and Spotlight").
- A **3D navigation** switch under 3D view, on by default, only where the device can draw the 3D map, whatever its connection is now (spec-data-rendering.md "3D navigation").
- Contains a **Keep screen on** switch under 3D view (`#settingsKeepScreenOnToggle`, on by default, only where the screen can be held; spec-native.md "Walking aids").
- On the iPhone and Android apps, a **Nearby on your lock screen** switch sits above 3D view ([spec-native.md](spec-native.md) "Nearby on the lock screen").
- Contains a **3D view** segmented radio group (`name="settingsMap3d"`, under Colour theme in Appearance): Auto (default), Always, Off. The existing `localStorage` key `ff-3d-off-v1` stores `"0"` for Always and `"1"` for Off; absent is Auto. Auto shows the full textured 3D map on the forest and Places-town overviews and starts ordinary 2D location directions. Auto and Always retain the gentle phone-driven tilt on the 2D map; Always also uses the textured map where available, including automatic 3D navigation when the independent navigation switch permits it. Off keeps the map flat and hides the navigation and iPhone Motion access controls. Auto and Always allow the optional offline 3D map save (spec-data-rendering.md "The 3D map saved for offline"). Heading-up rotation and the flat ahead view still follow the compass and pitch in all modes.
- Contains a **Map setup** section (after Walking radius): a short description and a **Map setup** button (`#settingsMapSetupButton`) that opens the category list (`openFiltersScreen()`, GA screen view "Map setup"). Settings stays on screen underneath, and its address is restored when the dialog closes, even after a save.
- In the iPhone app only, a **Widget** section follows Map setup: **Add the widget** opens the steps for the Home Screen and Lock Screen ([spec-native.md](spec-native.md) "iPhone widgets").
- Contains a **Walking radius** control: a slider (its floor to 60 min, half-minute steps — quarter-minute when its floor is under a minute) choosing how far to walk when listing nearby places. Its lower bound tracks the distance to the nearest real item so it can't be dragged down to a radius with nothing in it; where that is closer than a minute's walk the slider opens up the sub-minute end and shows the value in seconds. Sitting at that floor shows a "nothing closer to show nearby" note. The note appears only after the person themselves moves the radius to the floor (slider or preset); opening Settings, or the radius being changed automatically, never shows it.
- Contains a **Your account** section (`#settingsAccount`, first, above Walking radius, so someone on a new phone sees Sign in without scrolling; on a screen 700px tall or less the welcome line above it is hidden to keep it in view) that states where the person stands and offers the actions that fit (`settingsAccountHtml`, drawn by `fillSettingsAccount` as soon as `/api/auth/me` answers, without waiting for the device link (`POST /api/auth/link`), then re-rendered when the link and `/api/features` finish):
  - **not invited** (web, Community off, not signed in): "Already in the beta? Sign in with the same account you used to join." with a filled **Sign in** button (`#settingsSignIn`), then "Not in the beta yet? The sign-up below also lets you choose the weekly Ledger by email." with the quiet **Join the beta** button (`#settingsSignup`, `/#signup`, new tab);
  - **beta member** (Community on, not signed in): "You have early access to Community. Sign in to keep your coins on any device." with **Sign in**; no email updates prompt;
  - **every signed-out state** (web and native, including "Try again" and "Signing in…") draws Sign in as the filled primary button, at least 44px tall;
  - **signed in**: "Signed in as <name>", plus "You have early access to Community." when Community is on, with **Sign out** and **Merge another sign-in** (web); no sign-up link. Below them, **Delete account** (web and native, beta member or not), which asks first and then deletes the account and its data at once (`spec-community.md`, "Data deletion"). When the feature answer says Community is off, a further line reads "This account is not in the beta. If you joined with a different one, sign out and sign in with that one." (web and native). It appears only once the screen's own `/api/features` request has answered, never from a stored answer, offline, after a failed request, from an answer the server marked `unsure` (it could not check membership) or while the account check failed; after a native sign-in on this screen the request is made again with the new token;
  - **native app**: unchanged text that signing in is not available; no sign-up link.
  - **feature answer unknown** (no cached answer yet, or the features request failed): only the neutral line "Sign in to keep your Community coins on any device. You can still use the app without signing in." with **Sign in**; no sign-up link. The email updates prompt is shown only when the answer is that Community is off.
  - **offline** (web): tapping **Sign in** or **Merge another sign-in** stays in the app and shows "You're offline. Signing in needs an internet connection." (**Sign out**: "You're offline. Signing out needs an internet connection.") in the card (`#settingsAccountOfflineNote`, `role="status"`), directly under those controls and above **Delete account**, scrolled wholly into view with a little room to spare (no smooth scroll) when it would sit below the visible part of the panel, and cleared when the device is back online or the block is redrawn with different content.
- Contains an **About** section displaying the current app version (e.g. `v80`; `dev-v80` when served by the local dev server — see "Local dev flag" in `spec/glossary.md`), the update status and data-update note, a map data credit ("Map data © OpenStreetMap contributors", linking to https://www.openstreetmap.org/copyright, on the web and in the native app), a link beside Simon's credit reading "How Epping Forest Finds was built" (opening the [personal blog post](https://simonmcmanus.com/posts/building-epping-forest-finds/) externally), and a closed-by-default **Troubleshooting** disclosure (`#settingsTroubleshooting`) holding the three refresh buttons: **Refresh data**, **Refresh app**, and **Refresh both** (hidden in the native shell). It is the last section, after Privacy.
- Above it, a **Saved for offline** line (`#offlineSaveStatus`): "Saving for offline… NN%" while the worker is still saving, "Saved for offline" when complete, "Not saved for offline yet: connect to finish" when offline and incomplete; hidden until the worker reports, and in the native shell. See "Service Worker Caching" in `spec/spec-data-fetching.md`.
- Under the version, an **update status** line (`#appUpdateStatus`, rendered by `js/nav.js`) says where the app stands, with one action button:
  - before any check this session: "Updates are checked automatically while the app is open." — **Check for updates**
  - checking: "Checking for updates…" — button disabled
  - nothing newer: "You have the latest version. Checked at HH:MM." — **Check for updates**
  - a newer release installing, or its waiting worker fetching its map data: "Downloading update vN… You can keep using the app while it finishes." — button disabled. The incoming version is read from the new `forest-finds-app-vN` cache, which install opens first.
  - fully downloaded: "Update vN has downloaded. Restart to start using it." — **Restart now** (filled)
  - check or download failed: "Couldn't finish checking for updates. Your current app still works offline." — **Try again**
  - offline (instead of the idle/latest/failed/checking states): "You're offline. Updates are checked when you're back online." — button disabled

  **Check for updates** skips the 10-minute throttle on `requestAppUpdateCheck`. The line is not shown without a service worker.
- **Refresh buttons**: all three are transactional. The current offline cache is never deleted or unregistered before a replacement is known to be available:
  - **Refresh data** — force-downloads and validates the complete offline data list into the existing data cache, then reloads. A failed or partial download leaves the current data in place.
  - **Refresh app** — unregisters the service worker, deletes the cached app, then reloads the page so it restarts on a fresh copy from the network. The update status's **Restart now** keeps its download-first guard.
  - **Refresh both** — completes a data download, then clears the app and data caches and reloads. Needs a connection.
  - **`?nuke=true` and `?nuke=all` URL parameters** — troubleshooting links. The default `?nuke=true` is a quick app-code refresh: it unregisters the service worker and deletes only the app-shell caches (`forest-finds-app-*` and the generated-page cache `forest-finds-pages-*`), keeps the downloaded data and community caches, local and session storage, cookies and IndexedDB, and runs no data download, so it finishes in moments and can not fail on a slow connection (no "not updated" notice). `?nuke=all` is the full reset and is the old `?nuke=true` behaviour: a troubleshooting alias for **Refresh both**, where the app cache and service worker are removed only after a complete data download. It also wipes local storage, session storage, cookies and IndexedDB so the next visit is a brand-new user (onboarding and consent included). It removes the parameter and returns to the same page that was opened (for example `/settings` or `/find/<slug>/`, falling back to `/nearby` for a missing, off-site or `/nuke.html` path; the page is handed over in the reserved `nukeReturnPath` parameter, which the app always sets itself and the recovery page removes), (the rest of this sentence describes `?nuke=all`) preserves all caches and the worker when the download fails or times out (after the redirect, a one-off notice on the Nearby status-line surface, `#refreshNotice`, says "We couldn't update the app just now, so you're still on the version you had. Try again when you have a better connection."; it has no button, goes after about six seconds, on a tap or on Escape, is passed through the `nuke-refresh-failed` session value which is read once and cleared, and never appears when the refresh succeeded), and keeps other query parameters and the hash.
  - Caches belonging to other apps are never touched. All three are disabled, with one shared inline note, while offline; a false online signal is also handled safely because refresh failure never clears the working cache.
- When the background data sync (see `spec/spec-data-fetching.md`) has cached newer map data, the About section shows a "New map data has been downloaded. Reload now to see it." note with an inline **Reload now** action (`#dataUpdateReloadButton`, a plain `location.reload()` — lighter than routing the user through one of the Refresh buttons, which also clear caches that don't need clearing here) and the settings icon carries the same update marker used for a pending app update.
- Contains a **Privacy** section with one row per question (see "Permissions and Consent"): **Location** — on/off ("finding you…" while a request is waiting for its first fix, from the moment it starts until it answers, with no button then; the row is a polite live region and focus moves to it when the button it was on goes away), with **Use my location** (`#settingsLocateButton`) as the way back for anyone who said not now, replaced by an explanation (`#locationBlockedNote`) when the permission is blocked in browser or phone settings, where a button could not work; answering there updates the row in place rather than leaving Settings. **Usage analytics** — on/off, and one toggle (`#analyticsToggle`) that sets usage data and analytics cookies together (`js/settings.js` `settingsFormHtml`/`setupSettingsLocationRow`). There is no separate cookie control in the app.
- Changing the walking radius stays on the settings screen, immediately animates the map to fit the new radius, updates the nearby list and nearest tree selection, without drawing any circle on the map.
- Opening Settings shows the same map view as the Filter and Feedback screens (see below).

## Feedback Screen

- Accessible via the generated feedback icon button in the inspector header, and by a direct link to `#report` (see "URL hash / navigation state" above).
- Takes comments and bug reports only (*We welcome comments and bug reports. It helps us improve the app for everyone.*); submissions are tracked as GitHub issues, titled "Feedback: …" and labelled `feedback` and `user-report`. Above the form, one **Something missing from the map?** button opens the missing form (see "Nearby list footer"); there is no report-type picker.
- The current app version is displayed in the form so the user can see which version will be reported.
- The app version, user agent and page URL are included in every submission payload. General feedback never carries a position: no `location` is sent and the page URL has its query and hash removed (either can hold coordinates); `report-missing-data` drops both again for payloads from older cached apps and the outbox. Location issues, place checks and missing-from-nearby reports keep their own positions, where they have one.
- Reports may include one optional photo. On phones the photo control offers the camera or the photo library, so a tree tag can be photographed in place or an earlier picture chosen; elsewhere it opens the usual file picker. The app reduces large camera images before submission, stores the attachment in the report-photo Blob store, and adds its link to the filed GitHub issue.
- **Refused and failed sends:** a send that fails or times out is saved to the outbox and, while the device is online, sent again straight away. Feedback that the server refuses outright (a 4xx) is removed from Your Finds; the form shows the reason and keeps the text. Saved (queued) feedback keeps its entry. A photo attached to a report is served with a one-day cache.
- **Duplicate-submission prevention:** the Submit button is disabled and re-entrant submits are ignored for the duration of a request, so a double-tap cannot fire two GitHub issue creations. Each report also carries a `requestId` generated once and persisted (`localStorage`) until the report succeeds, so a retry after a dropped/failed response (e.g. flaky connection) reuses the same ID instead of minting a new one. The `report-missing-data` Netlify function searches existing GitHub issues for that ID before creating a new one and returns the existing issue if found, rather than filing a duplicate.
- **Length and outages:** a message over 5,000 characters is refused with a plain 400 before anything is sent to GitHub. If the report cannot be filed (GitHub is down or refuses it, the connection fails, or the server has no GitHub token), the function answers 502 (503 when the server has no GitHub token) with the sentence "We could not send your report just now. Your text is still here." The developer detail stays in the server log. A 502 is retried by the outbox, so the report is sent again once the server recovers.
- **A failed send is saved, not shown as a raw error.** A network failure, a server that is down (a 5xx) or a 408 is saved to the outbox exactly as when there is no signal: the form says "Saved. It will be sent automatically when you're back online." (or its variant for a browser that cannot keep the report on disk), and the typed text is cleared because the report is now held. Only a 4xx answer, which the server gives on purpose, is shown as an error.
- On iOS Safari, the on-screen keyboard opening over the report textarea does not obscure it — the inspector sheet repositions using the `VisualViewport` API to keep the focused field visible above the keyboard, in both portrait and landscape (see "Keyboard avoidance" under Inspector Panel in `spec-data-rendering.md`).
- Opening Feedback shows the same map view as the Filter and Settings screens (see below).

### Reporting a problem with a specific location

- **One control per page.** Where the community check card is shown (a beta member, on a tree or place that has one; see `spec-community.md`), it is the way to report a wrong item and the link below is hidden. Everyone else, and any page without a card (events, town trees), has the link. The swap follows the beta status on an open page, without a reload; a problem form already open stays. A member describes what the tree choices do not cover with **Something else wrong? Describe it**, inside "Something not right?" (and under the "You reported" line once answered), which opens the same form (Cancel returns focus to it). Place choices take a note of their own.
- The link reads "Noticed a problem with this location?" (below the item's details) and lets a user flag that item's own data as wrong — a mis-plotted landmark, a tree in the wrong spot — without leaving the detail screen or losing their place.
- Tapping it expands an inline form in place: a textarea, optional camera/photo control, and Submit/Cancel buttons, styled and behaving like the full Feedback form but never navigating away from the selected item. It carries the public GitHub page notice, including the map position. Cancel collapses it back to the link.
- Submission goes to the same `report-missing-data` Netlify function as the Feedback form, as `reportType: "location-issue"`: the `location` sent is the flagged item's own coordinates, not the reporter's GPS fix, and the payload also carries a `locationContext` (the item's type and name) so the filed GitHub issue names exactly what was flagged. A failed send is saved to the outbox the same way (see the Feedback form). Double-tap/retry protection matches the Feedback form's mechanism (disabled Submit button, in-flight guard, stable `requestId` reused on retry) but the ID is not persisted to `localStorage` — this form is opened, filled and submitted (or abandoned) in one sitting, unlike the Feedback form's saved draft.
- Only offered for point-feature, curated-data items with a fixed position to be wrong about — veteran trees and landmarks. Not offered for cows (a live GPS position, not curated data) or line/area features without a single point (paths, roads, railways, water).

## Secondary Screen Map Consistency

The Search, Filter, Settings, and Feedback screens keep the map in the background, and switching between them from inside the app never moves it:

- Whenever Settings or Feedback frames the map itself (loading or reloading its page, resizing the window, changing the radius), the walking-radius area alone is framed, centred in the visible map.
- The Filter screen's camera zooms out past the walking radius far enough to reach the nearest match of every selected filter — even when each one is a long walk outside the radius — so the screen where you pick what to look for actually shows that it exists and which way it lies (survey mode — see `spec-data-rendering.md`). With no filters selected there is nothing extra to reach for and the view is the plain walking-radius framing.
- No walking-radius ring is drawn on any screen; the Settings slider changes the radius. Everything that removes or
  changes the browse anchor or radius works from these screens: the "Use my location" control that clears a browse anchor stays on
  screen (without a real fix it reads "Back to High Beach", since it returns to the stand-in and cannot ask for location), a tap on open ground does nothing. The nearby list and map pins read from the same browse
  anchor the radius is measured from.
- The view keeps updating live with GPS movement and heading-up compass rotation — including full 3D tilt — while any of the four screens is open, exactly as on the nearby overview screen. "Identical view across the four screens" refers to pan/zoom framing only; the live tilt angle (driven by phone orientation) is not part of that invariant and can differ moment-to-moment like it does everywhere else tilt is active.
- Any change to the view (opening a screen, GPS movement, resize) animates smoothly rather than snapping.

## Compass and Direction Guidance

- Use device orientation when available.
- **Heading source ranking (`orientationHeadingSource`):** not every orientation event carries a heading that means anything. Chrome on Android fires *two* streams at once — `deviceorientationabsolute`, whose `alpha` is referenced to magnetic north, and `deviceorientation`, whose `alpha` starts from an arbitrary zero chosen when the sensor started and drifts from there — and both land in the same `onDeviceOrientation` handler. iOS ships neither flag and exposes the real bearing as `webkitCompassHeading` instead, leaving its own `alpha` relative. Treating all of them as the same number made `compassHeadingTarget` flip between a true bearing and an arbitrary one many times a second: the smoothed heading then sat somewhere between the two, which reads as "a bit off" while the streams happen to agree and "completely wrong" once they have drifted apart. It also meant the calibration gate below never saw four readings agree within 6°, so a cold start always fell through its 6 s safety valve and trusted whatever mix it was holding. Sources are therefore ranked — `HEADING_SOURCE_ABSOLUTE` (a finite `webkitCompassHeading`, or `alpha` with `event.absolute === true` / on a `deviceorientationabsolute` event) above `HEADING_SOURCE_RELATIVE` (any other finite `alpha`) above `HEADING_SOURCE_NONE` — and `state.compassHeadingSource` remembers the best one seen. A reading from a worse source is dropped outright: it does not move the heading target and, deliberately, does not touch `state.compassLastEventAt` either, so staleness is judged on the stream actually in use and a live relative stream cannot mask a dead absolute one. Ranked rather than simply requiring absolute so a browser that only ever fires the relative event still gets a compass — a drifting heading is worse than a true one but much better than none. When a better source first arrives, everything the worse one produced is thrown away rather than averaged with it (`discardCompassHeadingFromWorseSource`): the two measure from different zeroes, so the buffered calibration samples are cleared, any already-trusted heading is dropped, and the map falls back to north-up and re-gates rather than holding a bearing it now knows is arbitrary. In practice the two Android streams start within a frame or two of each other, so this usually only discards a couple of samples. The ranking is never lowered again — if the north-referenced stream dies, `recoverStalledCompass` below handles it as the staleness it is.
- **iOS heading validity (`iosCompassHeadingIsValid`):** Safari reports the magnetometer's confidence in `event.webkitCompassAccuracy` alongside every heading, and Apple documents a **negative** value as meaning the heading is not valid at all — not merely imprecise; the number sitting in `webkitCompassHeading` next to it is arbitrary. Nothing read this, so an iPhone whose magnetometer had not settled (near a car dashboard, in a magnetic case, in the first moments after the screen woke) handed a confident-looking but meaningless bearing straight to the heading and the map rotated to it. That is the same "completely wrong" the Android stream mixing above causes, reached by a different route, and it is why the fault was reported on iPhones as well. Such an event now scores `HEADING_SOURCE_NONE`. Returning `NONE` rather than falling through to `event.alpha` is deliberate: iOS's `alpha` is measured from wherever the device happened to be when the sensor started rather than from north — that is the whole reason `webkitCompassHeading` exists — so it is no better. The event still records `state.orientationLastEventAt`, which is exactly what makes `recoverStalledCompass` surface the figure-8 calibration banner instead of thrashing listeners: the sensor is alive, its magnetometer wants calibrating, and physical movement is the only thing that fixes it. A missing or non-finite accuracy (every non-iOS browser, and older iOS) is not evidence of a bad heading and is trusted as before. **Valid but poor accuracy is deliberately not filtered:** a heading a few degrees out is still a heading, typical good values vary by handset, and no threshold separating "fine" from "poor" could be validated without real hardware — so it remains an unquantified contributor to the "sometimes it's just a bit off" reports, alongside the screen-orientation correction below.
- **Screen orientation is compensated for.** `alpha` and `webkitCompassHeading` are measured from the handset's top edge, so the heading is corrected by `screen.orientation.angle` (see spec-data-rendering.md, Heading is corrected for screen orientation). Verified only with a stubbed angle; real hardware in both landscape directions is not tested here.
- **Compass calibration gate:** The first raw headings after load (or after a heading is cleared by the staleness recovery below) are buffered rather than trusted — a magnetometer that has not settled reports headings that snap the map to a wrong rotation. Readings are trusted, and rotation begins, once at least `COMPASS_CALIBRATION_MIN_SAMPLES` (4) readings within a 900 ms trailing window agree to within `COMPASS_CALIBRATION_STABLE_SPREAD_DEG` (6°). A "move your phone" prompt appears after 1.5 s of instability, and `COMPASS_CALIBRATION_MAX_WAIT_MS` (6 s) is a safety valve so a device that never settles is not blocked from heading-up forever. While calibration runs, the zoom/anchor fit still tracks the user (`startCalibrationViewportSync`); only rotation waits.
- **Compass staleness recovery:** iOS stops delivering `deviceorientation` while the screen is off or the tab is backgrounded and does not reliably resume when it comes back, so a compass that has gone quiet is treated as a recoverable fault rather than a permanent state. Recovery is a single shared routine (`recoverStalledCompass`) driven from three places: `visibilitychange` → visible, `pageshow` **with `event.persisted`** (a bfcache restore never fires `visibilitychange`; the unguarded event also fires on every ordinary load, which would start a GPS watch before boot's own flow asked for one), and a foreground watchdog interval (`SENSOR_WATCHDOG_INTERVAL_MS`, 10 s) that also re-runs the GPS watch check. It must be repeatable, not one-shot: driving it only from `visibilitychange` gave the sensor exactly one chance to come back per return to the foreground, and a sensor that came back later (or not at all) left the map frozen on a stale heading — or stuck north-up with no tilt, since `tiltActive()` is gated on `headingUpActive()` — until the page was reloaded. When no heading-bearing event has arrived for `COMPASS_STALE_MS` (15 s), the trusted heading is dropped (so the map falls back to north-up rather than rendering a frozen rotation as if it were live), calibration is reset so new readings are re-gated, and the orientation listeners are removed and re-added — the remove-then-add is what nudges the iOS sensor back into firing; a bare `addEventListener` would be a no-op for an already-registered handler. `state.orientationLastEventAt` (set for *every* orientation event, and written by nothing but `onDeviceOrientation`) is tracked separately from `state.compassLastEventAt` (heading-bearing events only) so the two failure modes are distinguished: if orientation events are still arriving but carry no heading, the sensor is alive and its magnetometer needs physical movement, so the calibration prompt is shown and the listeners are left alone rather than thrashed. Recovery never runs while the page is hidden, never runs on a device whose compass has never fired (desktop, permission not granted), and never runs when heading state was set directly without any event firing — which also keeps the watchdog from waking mid-assertion in the e2e specs that diff two consecutive canvas draws. Window `focus` was tried as a fourth trigger and removed: it fires on every tab focus, so the resume work ran constantly instead of on an actual resume.
- Smooth heading updates for:
  - selected-location title-row compass arrow
  - nearest-list directional arrows
- In selected-location navigation, the map becomes heading-up whenever compass heading is available, regardless of whether the inspector is expanded or minimized: the device-facing direction is always toward the top of the screen, and the map rotates as the user turns. The user's vertical anchor is no longer fixed at 62% down the visible area (88% at max tilt) -- `headingUpAnchorFraction(true)` (selected-navigation only; nearby's anchor is unaffected) mirrors that base anchor around the screen's vertical centre based on `selectedNavigationTargetBearingOffsetRadians()`, the destination's bearing relative to straight ahead: dead-ahead keeps the plain anchor (user low, most of the screen shows the room ahead of them), dead-behind mirrors it to `1 - anchor` (user high, most of the screen now shows the room behind them, where the destination actually is), and a destination directly to a side settles at the screen's vertical centre -- so the fixed anchor no longer wastes most of the screen on empty space ahead when the route is actually behind the user. Separately, the zoom fit itself (`maxHeadingUpNavigationScale` / `maxScaleForHeadingUpPoints`) no longer excludes the selected destination from its fit calculation just because it's currently behind the user during 3D tilt (nearby mode's fit is unaffected and still excludes behind-the-user points) -- `maxScaleForHeadingUpPoints` takes an `excludeBehindDuringTilt` option, and selected-navigation now passes `false`, so the origin, route, and destination are all fit onto the available map space together rather than the destination being invisible off the bottom edge. The selected location must stay inside the visible map area; heading-up navigation reduces zoom when needed to keep it visible. Expanding the inspector panel while heading-up navigation is active re-runs this real scale fit (`alignHeadingUpNavigationViewport`) against the inspector's newly-expanded footprint, rather than just recentring at whatever scale was already in effect (`setInspectorMinimized`, `js/nav.js`) -- without this, a fit computed while the inspector was minimized (a bigger available area) was never corrected once the inspector grew back to its full size, so a destination positioned low on screen (especially likely now that a behind-the-user destination can occupy most of the screen below the anchor) could end up rendered behind the now-larger panel. North-up selected navigation (no compass heading yet) is unaffected and keeps the plain recentre-at-current-scale behaviour.
- In nearby (overview) mode, the map also becomes heading-up whenever user location and compass heading are available: the device-facing direction is always toward the top of the screen, the user stays anchored at the vertical center (50%), and the map rotates in real-time as the user turns. Map icons always point from top to bottom of screen. The Explore button is in the active state during this mode.
- While heading-up mode is active (either nearby or selected-navigation), compass-only rotation updates should rotate the existing map canvas around the user point and redraw only the lightweight user/radar overlay rather than redrawing all map layers every animation frame.
- The CSS rotation transform must always be re-applied after `alignHeadingUpNavigationViewport()` (which clears it for clean layout measurement) and after every full canvas redraw via a `postDraw()` hook — preventing the one-frame flash where the map appears un-rotated.
- The tilt-threshold `resizeCanvas()` call happens inside `prepareCanvasForDraw()` (not the compass tick), so the canvas resize and redraw are atomic within the same rAF callback and no blank-canvas frame is ever composited.
- **3D tilt mode:** Gentle phone-driven tilt is available in Auto and Always, reaching a maximum camera angle of 70° at a phone pitch of 66°, easing out of flat and into that cap as one continuous S-curve and keeping surrounding pins visible at full size. Full 3D (a 75° maximum camera angle with the look-ahead view and pin collapse) is not offered to users: `state.map3dEnabled` is fixed to `false` in `js/app.js`, and no Settings switch or stored choice changes it. The phone's pitch therefore gives only the gentle tilt, capped at 70°, and lowering the phone below 12° flattens it. The full-3D rules that follow describe the code path kept behind that flag: when it is on, tilt is allowed on every screen (see `tiltAllowedForCurrentScreen()` in `spec-data-rendering.md`). When a real location is available and `DeviceOrientationEvent.beta` exceeds 12° (phone tilted from flat), the ground plane is projected in perspective around the user's on-screen position, so the area ahead recedes into the distance. The projection is applied in JS, per point, as the map is drawn (`worldToScreen()` -> `tiltProjectOffsets()`), not as a CSS transform on the finished bitmap — see "3D tilt projection" in `spec-data-rendering.md` for why that distinction is what makes the 3D view hold together at every angle. The tilt angle follows beta along one S-curve (`tiltEaseIntoLimit()`): 12° = 0° rotateX, 85° = 75° rotateX (`TILT_ROTATEX_MAX`) in full 3D, 66° = 70° in the gentle tilt. It eases in from flat rather than leaving it at full rate (a quadratic with zero slope at the threshold, over the first `TILT_EASE_IN_END` = 25% of the pitch range), runs steadily, and eases into the cap rather than clamping flat at it: from `TILT_LIMIT_EASE_START` (60% of the pitch range) a cubic that meets the linear part with the same slope and reaches the cap with zero slope (`tiltEaseIntoLimit()`), so the plane decelerates into its limit. When the smoothed pitch first crosses the cap from below, a short damped bounce (`tiltLimitBounceDeg()`, peaking about 1.5° past the cap, dipping slightly back, and settling within 0.9 s) runs on the same smoothing loop, after which the plane rests on the cap; lowering the phone mid-bounce does not cut it short. The perspective (camera) distance is no longer a fixed constant — `tiltPerspectivePx()` derives it from the screen space actually available above the tilt pivot (`tiltAvailableAheadCssPx()`), so the ground-plane horizon reaches a consistent fraction of the visible map (`TILT_HORIZON_GROUND_RATIO`, 62%) regardless of device height, once at max tilt — instead of leaving a fixed-size CSS-px gap that read as proportionally more empty sky on taller screens. Critically, this is calibrated against the fixed `TILT_ROTATEX_MAX` reference angle (`TILT_HORIZON_REFERENCE_TAN`), not the live, ever-changing `tiltRotateXDeg()`: calibrating against the live angle instead shrinks the camera distance sharply at low/mid tilt (an early version of this fix did exactly that), which pulls in the perspective-divide singularity behind the user — pins, the radar, and road/path lines that far behind the pivot get a blown-up projected `scale`. The divide can no longer go negative or infinite in any case — `tiltProjectOffsets()` clips just short of the camera plane (`TILT_NEAR_PLANE_RATIO`) — but keeping the camera distance generous is still what stops content ballooning before that clip. Calibrating against the fixed reference angle keeps that safety margin at least as generous as the old fixed-900px system had, at every active tilt angle, while the ground-fraction target itself only applies exactly at max tilt (at lower tilt angles the ground fraction is naturally larger — more of the screen is ground, less is sky — matching how the geometry already behaved before this whole fix). The result is clamped to a sane range (`TILT_PERSPECTIVE_MIN_PX`–`TILT_PERSPECTIVE_MAX_PX`) for extreme viewport sizes. `tiltAvailableAheadCssPx()` uses `max(anchor, 1 - anchor)`, not the raw anchor fraction: for selected navigation, the anchor can itself be mirrored toward the top of the screen when the destination is behind the user (see the anchor-mirroring note above), and feeding that now-small mirrored anchor straight in would shrink the camera distance right along with it -- reintroducing the exact singularity-margin regression described above, via bearing this time instead of tilt angle. Using whichever side of the pivot is actually larger keeps the camera distance sized for the bigger reach regardless of which side of the pivot it's on, so mirroring the on-screen anchor position never on its own shrinks the safety margin. That alone still dips as low as 0.5 exactly when the destination is directly to a side (the mirrored anchor passes through the screen's 50% centre there), which is lower than the historically-safe `tiltRampedAnchor()` floor (the plain, pre-mirror ramped anchor, always >= 0.5) this calculation always used before bearing-based mirroring existed -- an ordinary, frequent case in real walking navigation, not just the dead-behind extreme. `tiltAvailableAheadCssPx()` therefore takes the max of the mirrored anchor, its complement, and `tiltRampedAnchor()`, restoring that safety margin across the whole bearing range. Beta is smoothed by a critically damped spring (`tiltBetaSpringStep()`, natural frequency `TILT_BETA_SMOOTHING_RATE` 3.2 × `TILT_BETA_SPRING_OMEGA_PER_RATE` 1.5 rad/s, so about 0.35 s to cover half a lift and about 1 s to settle, slower than the compass heading filter) in the same animation loop as compass heading. It keeps the speed the tilt is moving at (`state.tiltBetaVelocity`, reset to 0 wherever `tiltBetaSmoothed` is reset and whenever the loop rests), so the tilt eases its speed in from rest and out into the target, not just its angle. It uses the exact closed-form step, so it gives the same tilt at 30 and 60 fps, never passes its target and stays within 0 to 90°; the limit bounce is the only overshoot. When the target is retargeted to just ahead of a moving pitch the spring is stiffened for that step (rate speed ÷ gap), so the speed it had decays continuously instead of being cut to zero, and the position still runs up to the target without crossing it. One pair of bounds (`TILT_BETA_REST_GAP_DEG` 0.1°, `TILT_BETA_REST_SPEED_DEG` 0.5°/s) starts, continues and rests the loop, including `draw()` waking it: when the pitch is within the gap and under the speed the loop rests, closing the sub-0.1° residual (under 0.2° of camera angle) and zeroing the speed, so nothing finds work left to restart it. Cancelling the frame also zeroes the speed. The pin/pointer collapse this drives (see `tiltInfluence()` below) therefore eases in over time rather than snapping as the phone lifts through the flat dead-zone. **Developer tuning switch:** a hidden `?tilt=` query parameter (for example `/nearby?tilt=ease:0.25,rate:3.2,cap:70,beta:66,blend:14`) overrides the tilt feel for trying values on a real phone. It is read once at boot (`tiltTuningFromSearch(window.location.search)` into `state.tiltTuning`), has no UI, is never stored and is off by default, so with no parameter the shipped constants apply unchanged. Keys: `ease` (`TILT_EASE_IN_END`, share of the pitch range the tilt eases in over, 0 to 0.6), `rate` (`TILT_BETA_SMOOTHING_RATE`, 1 to 10), `cap` (`TILT_GENTLE_ROTATEX_MAX`, the camera angle at the limit, 10 up to `TILT_ROTATEX_MAX`), `beta` (`TILT_GENTLE_BETA_MAX`, the phone pitch that reaches it, 22 to 90) and `blend` (`TILT_FLAT_FRAME_BLEND_DEG`, 2 to 40). Each number is clamped to its range (`TILT_TUNING_LIMITS`); an unknown key or a value that is not a plain number is ignored and that setting keeps its default. `beta` retunes the gentle tilt's camera curve only: the full-3D pin collapse (`tiltInfluence()`, which is inert in the shipped gentle tilt) stays normalised by `TILT_BETA_MAX`, and full 3D's own constants are not tunable. The service worker answers app navigations by path from its one cached shell, so the query string does not affect the offline match. Tilt never resizes the canvas: with the projection applied per point rather than to the bitmap, there is no canvas edge for perspective to expose, and the ground is drawn all the way to the horizon. The overlay canvas is kept flat (no CSS tilt); pin positions are projected mathematically via `worldToScreenForOverlayTilted` so pins appear upright (billboard) at the correct perspective depth. The user radar cone is also perspective-projected using `projectCanvasPoint` so its rings and direction line appear in the same 3D space as the terrain. When tilt is inactive, no projection is applied and plain 2D rotation resumes.
- Show route lines in selected mode only: user → selected target. Overview mode (Nearby,
  Filters, Settings, Feedback) draws none — the ambient dashed lines from the user to every
  nearby match were removed because a fan of dotted lines to a dozen pins crowded the map and
  implied a walk the user had never chosen. A drawn route line always means "this is the
  destination you selected".
- The walking-route network is built in the background once the map data is in and the browser is idle, not when a place is picked, so on a tilted map the route is already available the moment a place is chosen. Picking a place before it finishes still waits for it and then shows the route.
- The selected-location compass arrow appears only when user location and a selected navigation target exist. It lives in the inspector title row, aligned to the far right edge of the modal and roughly three times the normal title-row arrow size; no separate top-of-screen title/distance box is shown.
- The inspector panel title (`#inspectorTitle`) is an `<h1>` (the page's one h1, in `app.html` and every generated page) and one size, the shared panel heading size 1.45rem, on every screen and every viewport, with one line-height and letter-spacing. Opening a place or tree record never resizes it, so the title does not jump when a screen swaps in. Covered by `test/e2e/67-inspector-title-size.spec.js`.
- The user radar cone is drawn on the **overlay canvas** in all modes, keeping it aligned with the live user marker and other overlay artwork. The cone's centre line always points in the direction the user is facing — straight up on screen in heading-up mode (any target selected or not), or at the absolute compass heading in flat/north-up mode; it never swings to point at the selected destination (that bearing is shown by the dotted route line instead). It uses a soft blue fade, three progressively stronger curved range bands and a quiet centreline, keeping the direction readable without competing with pins. **In 3D tilt mode** (`tiltActive()` true), each arc point is explicitly projected through `projectCanvasPoint` (the same shared projection as overlay pins and the terrain), drawing the cone as 28 line-segment steps so it appears to lie flat on the tilted ground plane instead of as a vertical fin.
- The user radar cone outer edge represents roughly 80 metres in front of the user's current GPS position at the current map zoom.
- In heading-up mode (nearby or selected), all overlay pins are drawn using a **depth-sorted painter's algorithm**: clusters from all types (trees, landmarks, cows, paths, water) are collected into a single list, sorted ascending by screen Y (distant items at the top of the screen first), then drawn in that order so nearer items always paint over farther ones. The selected item is drawn last via `drawSelectedOverlay` and is always on top.

## Details Content Requirements

### Tree details

Walking up to a selected tree (within 10 m) or place (within 15 m, `VISIT_PLACE_NEAR_METRES`, where a visit counts; the place check card's near zone stays 40 m) makes the distance pill read "Here" (a screen reader is told "You've arrived" once on crossing in; no separate banner repeats it), with the pin hopping in a ripple and a short burst of leaves (skipped under reduced motion; the visit stamp lands after it) and a haptic tick on arrival (which still plays under reduced motion); a tree with an age estimate adds one sentence under its measurements saying whose reign it probably took root in and, where one qualifies, the event it was already growing for. See Selected Detail Content, Tree Details. A pond or a lake is arrived at like a place, measured to its bank (see "Distance to a pond or lake" under Visit history). Streams have no arrival.

Show register fields where present (IDs, taxonomy, status, girth, metadata, comments, grid refs).

If enriched named-tree data exists, include:

- match metadata
- folklore/historical notes
- source links

For the common species a bundled "How to identify" card (bark, leaf, buds and fruit cues, with outbound links) is shown under the "Help verify this tree" community check box; no card when the species is unrecognised (see spec-data-rendering.md, Tree Details). While the device is offline (`navigator.onLine` false, updated on the online/offline events) a hint beside the outside links says "Offline: these links open when you're back online."; it is hidden when online.

### Tree photos

A veteran tree's page has a **Your photos** section after the visit stamp and before "How to identify" (`js/tree-photos.js`, `css/tree-photos.css`; town trees and walk checkpoint panels have none). Photos are for matching the same tree across seasons. They stay on the phone: no upload, no network request, no analytics about the picture, no coins.

- **None yet:** "Line the trunk up with an outline, then come back another season and match it.", **Take a photo of this tree**, "Photos stay on this phone." In the Android app, which has no live view, the first line is "Take a photo of this tree and keep it here." instead: no outline or faded photo is promised.
- **Being read:** until the phone's store has answered, the line is held open but blank, so nothing claims there are no photos; the button works.
- **With photos:** thumbnails with their date, oldest first, two to a row; **Take another**; "Tap a photo to share or delete it."
- **Unreadable store:** "Your photos could not be read from this phone."; the button stays.
- **Camera:** a full-screen dialog, dark in both themes: **Cancel**, the tree's name, the live rear camera, a dashed trunk outline, a round shutter. First photo: "Stand back until the trunk fits between the lines". Later: the newest kept photo is faded over the live view, "Match your photo from 12 October" (with the year when it is not this year) and **Hide old** / **Show old**. While the camera has not answered: "Starting the camera..." (announced) and the shutter is off. The outline's white dashes have a dark casing so they show against a bright sky. **Hide old** sits beside the shutter without covering it, including at 320px with large text; hiding or showing does not re-announce the hint.
- **Keep or retake:** the still, **Retake**, **Keep photo**. The saved picture is the part of the camera picture that was on screen. Once a photo is kept, **Photo saved** is announced after the dialog has closed.
- **Camera refused, missing or failing:** says which, how to allow it where that can help (not in the Android app, which cannot be given the camera), **Use your phone's camera** (the phone's own camera or picker, with no outline) and **Try again**. The Android app opens straight on this screen, without **Try again**, since its live view cannot work. That picture goes to the same keep or retake step; one that cannot be read says so.
- **Save failure** (storage full or blocked): the taken photo stays on screen with "The photo could not be saved", **Save a copy** (share or download, when either works), **Retake** and **Try again**, which has the focus. While a save is under way **Retake** is off. A camera the phone takes away meanwhile is asked for again on **Retake**.
- **One photo:** its date, **Close**, the whole photo, **Delete** (a second tap, "Tap again to delete"; a double tap or a tap within 400ms does not confirm; a failure is said and the photo stays), and **Share** (the image file through the share sheet, "The shared copy carries no location."), or **Download** where the browser cannot share a file, or, in an app that can do neither, "This app cannot share photos yet." and no button. The app shares through the phone's own share sheet. A cancelled share says nothing; a failed one says "Could not share that photo.", and where a browser then offers **Download** the line about the copy is about the downloaded one. A photo that cannot be read back says "This photo could not be opened". A deletion is announced as **Photo deleted** once the dialog has closed.
- **Privacy:** every stored picture is redrawn through a canvas into a JPEG with a long edge of at most 1600px, so no EXIF or GPS position is stored or shared.
- **Storage:** IndexedDB database `ff-tree-photos` (store `photos`, keyed per photo, indexed by the tree's `treeVisitKey`), each record holding the JPEG, a small thumbnail, size and date. `?nuke=true` keeps it; `?nuke=all` deletes it with everything else. Clearing the browser's site data or removing the app removes the photos.
- **Back:** the camera, keep-or-retake and photo screens each sit on a history entry of their own at the same address, so Back (the browser's, Android's or an iOS swipe) closes only the screen and stays on the tree page. Closing it any other way steps back off that entry. Any other route change closes it too, and a later Back passes over the closed screen's entry, so no press of Back does nothing.
- **Camera off:** every camera track stops on Cancel, Escape, keeping, leaving the page (including Back) and when the app is hidden (it restarts on return); a camera that answers late is stopped. A repaint of the same tree page keeps the section and any open dialog.

### Place details

Show place name/category/address/contact/source and appropriate emoji by type.

External links share one style (`externalLinkHtml` in `js/shared.js`, `.ext-link`): the place's website and the community "View reports" and "Privacy & Terms" links. Each is underlined text in the place ink colour with a small decorative arrow, opens in a new tab and says so to screen readers. The icon-only Open in Maps button keeps its own markup and tokens. The links stay inline so they wrap inside a sentence; the community links (View reports, the moved-place Open in Maps) keep the community link colour. The moved-place Open in Maps link is one of these links too. Phone numbers stay `tel:` links.

**Sources block.** One component (`sourcesSectionHtml` in `js/shared.js`, shown in `/design-system/#sources`) draws every Sources list: a place's Sources and External links, a named tree's sources, a trail walk's route source and publisher links (rows titled "Route source", "More about the route" or the asset's label, with the attribution text and "Link only; owned by the publisher" as small muted `.source-note` text) and a town's About sources (the static town pages use the same function). A text-only section heading (the shared `.detail-section-heading`, with no image slot) sits over a card of rows. Each row is at least 44px tall: the title, the muted host under it when the title is not the host, and an arrow out. Links open in a new tab and say so to screen readers; a source with no URL is a plain row. Colours, radius and spacing come from tokens, so it follows light and dark.

### Cow details

Show the stable human-friendly cow name as the title, with the collar ID, type, coordinates/nearby
context, last update and source in the details. The collar ID remains the technical identity used
for selection and tracking.

### Event details

Show the event name, a "Happening now"/"Upcoming" status in place of a category label, the
formatted date/time range ("When"), a "More info" link to `sourceUrl` when present, and the
description. Shares the place detail layout (`showLandmarkDetails`) rather than a separate view.

### Folklore place details

The type line reads "Folklore" for a legend, "History" for a history record and "Plaque" (or "Blue plaque")
for a plaque; there is no "Folklore ·" prefix. The dataset `area` is a "Location" row with the pin icon
(value only, like Address). A "Confidence: High" row shows only for a legend, where how sure the story is
matters, and only when the value is a plain level (low, medium, high or a pair like "Medium-high"); a
qualified value such as "high for X, low for Y" shows nothing rather than mislead; history, film/TV, plain
place entries and plaques show none. A low, low-medium or medium-low legend reads "Low confidence" and a note
under the details explains it in plain words (the story is told about the area, but we are not sure it belongs
to this exact spot, so the location is approximate); it never calls the story false.
A History record that is a contested claim or a told tradition shows a single word in that same slot so it does
not read as settled fact: "Disputed" when its type calls it a contested/disputed claim (the Loughton Camp /
Julius Caesar marching camp claim), "Tradition" when its name calls it a tradition (the Fairmead Oak Tradition,
the Harry Roberts manhunt hideout tradition). The dataset has no explicit field, so the rule reads the record
(`historyClaimLabel`, `js/inspector.js`); any other History record shows none. Searching "folklore" also finds
History records (the search index adds that word for them, `searchLandmarkFields`, `js/map-search.js`).

## Legend / Key

Legend reflects active marker semantics:

- Trees
- Cows
- Pubs & bars
- Restaurants
- Cafés & tea huts
- Shops (convenience, supermarkets, bakeries, etc.)
- Train stations (Underground & National Rail)
- Bus stops
- Historic sites & landmarks
- Plaques & memorials
- Generic locations
- Events

## Attribution Rules

- OpenStreetMap attribution note is shown only when viewing details for OSM-sourced places.
- No global attribution note in overview or non-OSM contexts.
- Attribution target: `https://www.openstreetmap.org/copyright`

## Offline, Caching, and Refresh

- Service worker caches app shell and offline datasets in two separate caches as of 2026-09-04: `forest-finds-app-vN` (app code) and `forest-finds-data-vN` (data). This allows weekly data updates without re-downloading app code.
- Cache versions live in `js/app-cache-version.js` and `js/data-cache-version.js`. `.github/workflows/cache-version-bump.yml` runs after a merge to `main`, mints a short-lived token from the dedicated cache-version GitHub App, increments the applicable marker(s), and commits only those files; app changes and data changes therefore never create version-line conflicts in `sw.js`. The marker commit itself is excluded from the bump job, so it cannot trigger a second bump. Netlify skips the intermediate Git-triggered production build for those changes, then the workflow calls its dedicated build hook after the marker commit reaches `main`, so the only production deploy contains both changes together.
- Cow proxy endpoint bypasses service-worker caching.
- Cow data is cached in browser storage and refreshed on interval (every 5 minutes).

### Service Worker Update Flow

1. When a new SW version is detected (`updatefound` → `statechange: installed`), the new SW waits — it does **not** auto-activate via `skipWaiting()` in the install handler. A manual refresh check also leaves the current worker in place if downloading the replacement fails.
2. A red dot badge appears on the settings toggle button (always visible, not just inside the settings panel), for a waiting app update and for newly synced map data alike. The dot is also described to screen readers: the tab keeps its name "Settings" and gains the description "Update available" (`aria-describedby` pointing at a hidden text element) for as long as the dot shows.
3. Inside the settings panel, the update status line shows the download, then "has downloaded" with **Restart now** (see "Settings Screen").
4. Restarting from the banner or from Settings first confirms that a fully installed waiting worker is available (downloading it if necessary). Only then does it trigger `SKIP_WAITING` (posted to the waiting SW), the SW activates, and the page reloads automatically on `controllerchange`.
5. If the new release already controls the page (`controllerchange` with no restart pending: another tab restarted into it, or the browser activated it once every tab closed), the update shows as ready. **Restart now** first asks the registration for a waiting worker, whether or not this page was told about one; if it finds one, it activates that worker exactly as in item 4 (`SKIP_WAITING`, then reload on `controllerchange`). Only when nothing is waiting is it a plain reload. A reload that found a replacement still waiting and had no way to activate it showed the same banner again on the same version: the restart loop this rule prevents. The banner's detail line also carries the running and incoming release names (`vOLD → vNEW`) in small text; it is omitted when they are the same.
6. `skipWaiting()` in the SW is triggered only via the `message` event (`event.data.type === "SKIP_WAITING"`), never automatically on install.
7. A waiting worker of the release already running is not an update. Browsers compare only `sw.js` bytes, so a worker carrying the same `APP_CACHE_VERSION` can be installed and wait. Before announcing any waiting worker the page sends it `{type: "VERSION"}` (the worker replies with its `APP_CACHE_VERSION`, on the message port if given, otherwise to the sender) and waits about 3 seconds. If the reply equals the running release the worker is activated silently (`SKIP_WAITING`): no banner, no red dot, no "Update ready" status, and the resulting `controllerchange` neither shows the banner nor reloads. A `controllerchange` with no restart pending also asks the new controller its release and stays quiet when it matches. A different release, no reply, or an older worker that ignores the question keeps the behaviour in items 1-5.

## Data Statistics (as of May 2026)

Approximate feature counts in offline datasets:

- **Trees:** ~400 veteran trees
- **Landmarks:** ~3,900+ features including:
  - ~210 shops (convenience stores, supermarkets, bakeries, etc.)
  - ~100+ pubs & bars
  - ~150+ cafés & restaurants
  - ~200+ transport stops/stations
  - ~500+ historic sites
  - ~1,000+ access points (gates, entrances, etc.)
- **Roads:** ~3,000-5,000 major road segments (filtered for performance)
- **Paths:** ~1,000+ footpaths, bridleways, and trails
- **Environment:** ~500+ water features and nature designations

## Local Regeneration Workflow

### Landmarks regeneration

Preferred regeneration script: `scripts/regenerate_local_landmarks.py`

- Fetches Overpass payload (with endpoint fallback)
- Writes `data/local-landmarks.overpass.json`
- Filters features to within 8-minute walk (467m) of forest boundary, keeping historic places inside a town border
- Rebuilds `data/local-landmarks.geojson`
- Prints category counts

**After regeneration, split the large file:**

```bash
python3 scripts/split_landmarks.py
python3 scripts/split_access.py
```

This splits the landmarks into smaller category-based files to avoid GitHub's file size limits:
- Food & drink
- Transport
- Gates & barriers
- Facilities (parking, benches, toilets)
- Historic sites
- Tourism info
- Miscellaneous

Alternative: `scripts/regenerate-local-landmarks.js` (Node.js version)

### Paths regeneration

- `scripts/regenerate_local_paths.py`  
- `scripts/regenerate-local-paths.js`

### Roads regeneration

- `scripts/regenerate_local_roads.py`

### Environment regeneration

- `scripts/regenerate_local_environment.py`

### Quick updates

- `scripts/add_missing_shops.py` - adds new shops from existing Overpass data
- `scripts/quick_add_shops.py` - patches shop properties in existing data
- `scripts/split_landmarks.py` - splits landmarks into category files
- `scripts/split_access.py` - further splits access/facilities file

## Permissions and Consent

Every point at which the app asks for a permission or a consent follows the same four rules, on the web and inside the native app (`spec-native.md`):

1. **The app asks in its own words first.** A system dialog only ever follows a tap on one of the app's own asks. Nothing the app does on its own — booting, opening a screen, a background refresh — may put a system prompt on screen.
2. **An answer is remembered.** "Skip for now", "Not now", "No thanks" and a refused system dialog all stop every automatic ask of the same question. **Settings → Privacy** is the way back.
3. **Consent is explicit and reversible.** The first-run card clearly names that its single action covers location and cookies, and the equally prominent **Not now** path declines both (a **Not now** decline is remembered, and the card says "You can change this in Settings."; only the usage-analytics-only card says **No thanks**). The map remains usable either way. Settings → Privacy provides separate controls to withdraw or re-enable location and usage analytics later.
4. **Nothing is offered that cannot work.** A permission blocked at the browser or OS level is explained, with where to change it, rather than offered as a button that would fail silently.

### Location

Stored answer: `ff-location-v1` — `granted` (asked for location in the app), `declined` (said not now, or refused the system dialog), absent (never asked). A legacy `ff-track-v1 = 1` (the old bundled "Enable location" tap) reads as `granted`. The permission state comes from the Permissions API on the web and the Geolocation plugin inside the native app (`Native.locationPermissionState()`, `js/native.js`); one that cannot be read counts as a prompt.

| Where | When | What it does |
| --- | --- | --- |
| First-run consent card | Any Nearby visit with a question still unanswered (first visit, landing arrival, or a returning visitor) | One non-blocking card floating over the map, outside the Nearby panel, in the amber notice style. On a town's page in 3D it comes once the town has stood for a moment, and on a phone lies over the panel instead (spec-data-rendering.md, "The app's cards on a town's page"). The card's body (about 40 words before the buttons) says first that, until the visitor answers, the map and distances are measured from High Beach, not from them, then what enabling does (centres the map on them and shares anonymous usage data, cookies) and, on iPhone, that motion access (compass) is asked next (shown only while that prompt can still be asked). The card then says "You can change this in Settings." (location-only card too, before the Privacy Policy link, which stays last); Settings → Privacy has the location row and the usage analytics toggle. The phone Nearby sheet keeps the same resting height (about half the screen, the grip still resizes it) with or without this card, so the map stays visible between the card and the sheet and closing the card (an answer or the OK notice dismissed) does not resize the sheet or move the camera on that account (spec-data-rendering.md "Town sheet and Walks"). When a position request is out at the tap, the card closes at once with no fade and no refit at hide, and the map is framed once for the grown sheet. A request the tap started is covered by `locateUser` on a fix, or by `explainRefusedLocationRequest` and the OK notice (whose dismissal refits) on a failure. Boot's own request, for a returning visitor with location already allowed, is covered by boot's reveal on a fix, or, if it ends in an error or a timeout, by a refit boot makes then (`refitNearbyOwedAfterLocationRequest()`). When location is already blocked at the browser or OS level the card asks only the analytics question, and its text first says (`locationBlockedMessage()`) that location is blocked, where to allow it, and that the map is on High Beach until then. **Enable location & cookies** records location `granted`, grants usage analytics and requests a position from the tap (plus the compass on iOS Safari, from the same tap). **Not now** records both choices as declined and says the map is set to High Beach; that notice clears itself after 60 seconds, and no further card follows it. Its actions are at least 44px tall and shrink to the card, so on the narrowest phones (320px) a long label such as **Enable location & cookies** wraps onto two lines instead of running past the screen edge. The card, and the location invite card, are never taller than the viewport (less a 12px margin and the top safe area) and scroll inside themselves, so on a short screen or at large text (300% on a 320x568 phone) every button stays reachable; the **×** sits fully inside the card's corner. A refused system dialog records location `declined`. A refused system dialog replaces the card with the OK notice (below). The map remains usable either way. |
| `#consentBanner`, location stage | Location never asked, with usage analytics already answered, and the permission not yet granted or blocked | The same floating card, asking only about location: **Enable location** / **Not now**, with the same effects. The server-rendered, page-specific sentence is the copy on landing pages. |
| Boot, no card | Returning visit | Requests a position silently when the permission is granted, or when the answer is `granted` (a browser that re-asks each session is answering this person's own request). Otherwise makes no request. A refusal at that point records `declined` and is not followed by an in-app card. |
| `#locationInviteBanner` | After boot opened on the High Beach stand-in with nothing requested, and the answer is not `declined` | **Enable location** / **Not now** (records `declined`), titled "Get a more custom experience". If the permission is blocked, it is titled "Location is off" and explains where to allow it, with **OK** and no request button; in a browser with no location support it is titled "Location isn't available", with **OK**. (`LOCATION_BLOCKED_TITLE`, `LOCATION_UNSUPPORTED_TITLE`, `js/permission-asks.js`.) A request that timed out offers it as a retry; the offer to retry waits for a consent card that is up or held behind the beta welcome, while the card that can only explain is dropped there (the consent card says why). |
| Homepage, the opening of its 3D forest | Never asked, and the permission not blocked | Its own small card, **Show me** / **Not now**, which reads and writes this same answer (spec-marketing.md §5, “Where the reader is”). |
| Settings → Privacy | Any time | **Use my location** — the way back after `declined`. Blocked: an explanation instead. |
| Settings → Privacy, 3D view | iPhone browsers only, while motion access is not granted | "3D view: Tilt your phone up to see the forest in 3D." with **Turn on 3D view**: clears the stored `ff-motion-v1` decline and requests motion access straight from that tap; the row disappears once granted. The button is inert while the system prompt is open (a second tap asks nothing more). The row is updated in place so focus stays in it: a `role="status"` line, which takes focus, says "3D view is on. Tilt your phone up to see it." once granted, and the button goes. If the browser already refused (`forest-finds-compass-permission-v1 = denied`), or the prompt is turned down, the row says "Motion access was turned down. Close and reopen your browser, then tap Turn on 3D view to be asked again." and keeps the button: Safari remembers a refusal until it is closed and offers no per-site toggle, and tapping the button clears the stored denial and asks again. Not shown elsewhere. |
| Refused explicit request | **Enable location** or **Use my location** does not get a fix | Denied: the floating card says location is off (with the browser or phone settings reason) and that the map stays on High Beach, with **OK** only; in Settings the row shows the same explanation and **Use my location** is hidden while the permission reads as denied. Any other failure (timeout, no signal) says the location could not be found just now, and keeps the request button for a retry. Neither is silent. |
| Feedback form | Opening it | Never asks, and never attaches a position. |

### Tree alerts (iPhone app only)

Locked-phone tree alerts, which also tell the story of a tree or plaque on arriving at it, are a further opt-in under **Settings → Reminders → Tree check reminders**. The app's own card explains the background location, the battery cost and that it stays on the phone, and iOS's notification dialog follows only **Turn on alerts**. Once on, **Turn off locked-phone alerts** under that switch turns them off and keeps the in-app reminders. Location permission stays "While Using"; nothing seen in the background is sent or stored. Behaviour, limits and blocked states: [spec-native.md](spec-native.md) "Tree alerts".

### Compass and motion access (browsers that ask: iOS Safari)

The ask applies only to a browser that exposes `DeviceOrientationEvent.requestPermission` outside the native app (iOS Safari today; the gate is `compassPermissionCanBeRequested`). Other browsers, and the native app, need no ask: the native shell grants motion access itself and the client collects it silently on the first tap of the session (`Native.unlockMotionOnFirstGesture`). Such a browser (iOS Safari) only allows `DeviceOrientationEvent.requestPermission()` from a tap, and forgets a grant on its own schedule, so a stored grant reads as unknown each launch. A usable heading confirms access immediately, including before calibration settles, so later location or navigation taps do not re-request an active grant. Missing or slow readings never trigger a separate permission card: compass access is requested only from the shared location action or a tap that starts navigation to a find. Anyone who has not met that tap (a returning visitor whose location is already allowed, or a first visit that declined, never answered or is still waiting on location) is offered the same floating card, **Turn on 3D view** / **Not now**, once the map is up, without needing a real fix or a selected place: it waits while another card (the first-run card, the location invite or an OK notice) holds the slot and appears when that card leaves. Its tap requests motion for the compass and 3D map; gentle tilt is available in Auto and Always. In the native app the one-time sign-in card (`spec-native.md` "First-launch sign-in card") takes the same slot with first call, ahead of this offer, and the offer then follows it. A refusal is stored as `ff-motion-v1 = declined` and never raised again on a later visit (it stays reachable through the same tap on a locate or navigate action, and through **Turn on 3D view** in Settings → Privacy). The card is also not offered while the Settings **3D view** switch is off (`map3dPreferenceOn()`). A motion denial already stored by the browser (`forest-finds-compass-permission-v1 = denied`) means the card is not offered at all on later visits, since the browser would only answer "denied" without a dialog. The top-left `#compassCalibrationBanner` is reserved for the dismissible figure-8 calibration hint. A refused compass never blocks the map.

### Usage analytics

One consent covering both the app's own usage events (`js/tracker.js`: positions while the app is open, navigation start, arrival and end (see "Navigation events" under User Tracking & Analytics), taps, sent with a random device id) and Google Analytics cookies. Stored in `ff-track-v1` (`1` / `0` / absent) and mirrored to `ff-cookie-consent`; a legacy `ff-cookie-consent = denied` counts as refused. On first run it is asked with location as one combined decision, with refusing exactly as easy as agreeing (**Not now** / **Enable location & cookies**):

- **First-run consent card** — the explicit **Enable location & cookies** action grants analytics alongside location and **Not now** declines both. Settings → Privacy can change either control later.
- **`#consentBanner`, landing-page arrival** — when both location and usage analytics are unanswered, the inspector card offers one combined action. If location is already answered, only the outstanding usage-analytics question is shown.
- **Returning visitor** — someone who never answered usage analytics is asked in the same floating card at boot, alongside any unanswered location question. Nothing is raised later, once the map is up, so no question follows a click through the app.
- **Settings → Privacy** — one on/off toggle.

The shared cookie banner (`cookie-consent.js`) never appears on the app shell; it remains the cookie ask for the public pages.

### Visit history

A passive, local-only log of the places this phone has been within about 15 metres of, and veteran trees within about 10 metres (`js/visit-log.js`). It is never a verification and never an earning: **a visit awards no points, coins, badges, collection progress or walk progress, adds nothing to Community state or the leaderboards, and none of those modules reads the log** (the Community screen's map alone draws it, as pins). The module depends on nothing else in the app (it only tells the iPhone widget, when there is one, that the log changed; see `spec-native.md` "iPhone widgets"). Nothing is sent: no network call, no analytics event, nothing in the community outbox. It asks for no permission and never starts a position request; it only reads the fixes `ensureLocationWatch` already receives, while the app is open and location is already allowed.

- **Stored:** `ff-visit-log-v1` = `{ "<key>": { count, firstAt, lastAt } }` (a place's `placeHashKey`; a veteran tree's `tree:` plus its `treeHashKey`, e.g. `tree:r23941`, so the two can never clash), and the switch `ff-visit-log-enabled-v1` (`"0"` off; absent or anything else on). **Tracking is on by default, deliberately:** the log is local-only (nothing leaves the phone), earns nothing, and is controllable in Settings → Privacy (off, or clear). Places (landmarks, businesses, folklore) and veteran trees; not events, cows or paths. A tree visit is separate from a tree check-in for coins: the log never reads or feeds it. Unreadable or hand-edited storage reads as no visits and never throws.
- **Which fixes count:** only a real location (not the High Beach stand-in) with `accuracy` of at most `VISIT_PLACE_MAX_ACCURACY_METRES` = 40 m for places and `VISIT_MAX_ACCURACY_METRES` = 25 m for veteran trees. A poorer fix, or one with no accuracy, is ignored.
- **A visit:** a fix within `VISIT_RADIUS_METRES` = 10 metres of a place or tree. For places only, because indoor GPS is often further out than that: when no place is within 10 m, the single nearest place within `VISIT_PLACE_NEAR_METRES` = 15 m counts (events are never candidates), and not while another place the phone has yet to leave is still within 15 m of the current fix. An open place's "Here" and arrival share this 15 m reach (`js/arrival.js`), so they turn on with the fix that stamps it, but do not depend on the stamp: "Here" also shows where no visit is recorded (history off, a repeat inside the gap, or a nearer place taking the 10–15 m stamp). Jitter between neighbours cannot stamp a second one only while the fix stays within 15 m of that counted place: once the fix is further than 15 m from it (even though it is not left until 50 m), the 10–15 m band counts a place again, even if jitter caused the wander. Fixes look only at the places (and, in a second grid, the trees) in the grid cells round them (about 110 m cells), never the whole list.
- **Distance to a pond or lake:** wherever a reader is told how far a pond or lake is (lists, its page, search, the search radius), and for arrival, visits and the `navigation_arrive` event, it is measured to the nearest point of its water's outline, its islands' shores included, and is 0 in the water (`placeDistanceMetres`, `js/normalize.js`). So on the bank one is there. A pond or lake counts as visited by the places rule below, with its own passport stamp on its page; it and another place nearby do not hold each other back. Its pin, direction arrow and route still use the pin. Once its page says "Here", no route line is drawn. Every other place is measured to its point. The iPhone widget, lock screen and Watch still measure to the pin for now.
- **One lake or several:** water of one name is one item, so a river mapped in many pieces is one. Lakes of one name that lie more than 100 m apart are items of their own (three are "The Lake"). Outlines of one relation, or within 100 m, are one lake, measured to the nearest shore of any of them (`extractWaterFeatures`).
- **One stay is one visit.** A place or tree not yet logged counts at once. A logged one counts again only after the phone has been further than its leave distance from it (`VISIT_PLACE_LEAVE_METRES` = 50 m for a place, `VISIT_LEAVE_METRES` = 30 m for a tree; leave and return) **and** `VISIT_MIN_GAP_MS` = 30 minutes have passed since its last recorded visit, **or** `VISIT_LONG_STAY_MS` = 6 hours have passed since its last recorded visit, whether or not the phone left. A stationary phone is held "inside" in memory, so it is not recorded again. A place not seen this session (the app was closed) counts as left, so only the 30 minute gap applies. Leaving is noticed even while tracking is off, so off, leave, on, return after 30 minutes counts. Clearing the history while standing at a place holds that place: it is not recorded again until the phone has left it.
- **On the place screen and the veteran tree screen: the passport stamp** (the "Visit stamp" in `/design-system/`, `visitStampHtml` in `js/visit-log.js`, under the description; on a tree, below the Community check so it never pushes the Verify card down on arrival, above the tree guide and Nearby). A round faint ink stamp (56px, a single ring inset 4px, about 2px thick, with no inner ring, drawn as an ink impression with fixed imperfections: a slightly uneven stroke weight, a slightly out-of-round shape, a rough edge and a few tiny ink dropouts, all from one fixed noise mask on a static pseudo-element of the ring so they are identical on every render and the arrival animation only transforms the ring; under forced colours the mask is dropped and the ring is a plain `CanvasText` ring; the whole stamp is decorative and hidden from assistive tech; the imperfections vary coverage only, never colour, and the label and count stay clean; a tiny uppercase "Visits" label, 8px, 12px from the top of the ring (so its top corners sit clear of the curve, with an even gap to the stroke on both ends) and centred on the same axis as the count (the label's `0.04em` letter-spacing leaves one trailing space, balanced by an equal left padding so the glyphs are centred, not the glyphs plus the gap); and the count in `--panel-heading-font` in a 36px-wide, 20px-tall odometer; rotated -8deg; the ring, label, count and ripple all share one ink, `--visit-stamp-ink` on the stamp slot (`--accent` at 70%, measured on the stamp's real host surface, `--surface-panel-body`: 4.62:1 in light and 4.79:1 in dark, both above 4.5:1 but with a thin margin, so do not lower the mix), so the text always matches the ring; the count is 17px and shrinks to 14px at 100, 11px at 1,000, 9px at 10,000 and 100,000, and 7px at 1,000,000 so it always fits inside the ring) beside a bold line saying when the first visit was, from `firstAt` in local time (en-GB): "First visit today at 12:14" when it was today, otherwise "First visited 26 Dec 2026" ("First visit" for one visit with no stored time). Nothing is shown at 0 or with tracking off. **Coin line:** on a veteran tree only, a muted "Verify this to earn [coin] +N" (the shared coins-to-earn format, `pointsCurrencyEarnHtml`; its accessible name is "N coins"), where N is what a verify pays for that tree right now, the figure its check card states (`communityVerifyEarnPoints`: 2 for a tree nobody has checked or one other person has verified, 1 when only the verify point is paid, and the adventure reward on the first-location adventure tree), sits under the bold line while Community is on and this device has no report on that tree (`communityVisitEarnHtml`, `js/community.js`; the check card promises points on the same terms), and goes as soon as there is one. Verifying a place earns nothing, so a place screen never shows it. Light and dark both use only tokens; nothing looks like a coin, gold or confetti.
- **Accessibility:** the stamp is decorative (`aria-hidden`). The copy beside it carries a text equivalent: "Visited 20 times, first visited 26 Dec 2026." ("first visited today at 12:14" when it was today; "Visited once. First visited 26 Dec 2026." for one). The coin line is ordinary visible text, read where it sits, and is not repeated in that sentence. The only live region is one persistent visually hidden `role="status"` element, which speaks only the arrival welcome (the visible welcome line is `aria-hidden`).
- **Arrival:** only a visit recorded while the place is open (the live path from `recordVisitsForFix`) plays it, never merely opening a place. When the same fix is also the arrival, it starts at once, with the "Here" pill and alongside the map pin's celebration (see `spec-data-rendering.md`, "Arrival celebration"). About 1.3 s: the stamp lifts in large and blurry, lands with an ink ripple, the stamp's row thuds 2px (no ancestor is transformed), the count rolls up like an odometer (the old number slides out, the new slides in), then a quiet "Welcome back. That is visit N." ("Welcome. That is your first visit." for the first) fades in below them and stays while the place stays open. One light haptic (`appHaptic("select")`) fires as the stamp lands (timed from the stamp's computed animation duration, 58% in); Under reduced motion nothing moves: the final state, welcome line included, shows at once, and the haptic plays at once (a tick is not motion, as for the arrival haptic). Screen readers hear the welcome once: the visible line is `aria-hidden`, and one persistent visually hidden `role="status"` region in the place markup (never replaced) has its text set a frame after a visit arrives, and emptied when the stamp is next refreshed.
- **A visit recorded while the screen is not open** (the Nearby list, the map, another screen) gives the same one light haptic at once. One fix that records several visits ticks once. A browser with no vibration support (iPhone Safari) stays silent.
- **On the Community screen:** each place and tree visited has a "Visited" pin on its map (spec-community.md "Visited"). The pins only show the log; this module still depends on nothing else in the app.
- **In lists:** a Nearby row and a "Places close by" row for a place or veteran tree with visits add "First visit" (one) or "Visited 3 times" to their meta line; no visits, or tracking off, adds nothing.
- **Settings → Privacy:** "Places you've visited: On/Off", **Turn off visit history** / **Turn on visit history**, and **Clear visit history** (an inline two-step confirm, announced as an alert dialog: "Clear your visit history? This deletes the record of places and veteran trees you've been near from this device. It can't be undone.", **Keep it** / **Yes, clear it**, Escape cancels). Off stops recording and keeps the history; clearing deletes it and leaves the switch as it is. Clearing an empty history says "Nothing to clear."; if the browser refuses the write (switch or clear) the note says "Couldn't save that on this device." instead of success.

### Legal basis

The asks are built to meet UK GDPR, PECR and the stores' rules, and changes to them must keep these properties:

- **Location** is a feature permission used on the device to draw the map; it is never collected on its own, so it needs no consent beyond the system permission, and the app's own explanation precedes every system dialog (Google Play's prominent-disclosure rule).
- **Usage analytics** (positions while the app is open, interactions, a random device id, and Google Analytics) is non-essential, so it runs only on prior, opt-in consent: its first-run action may bundle it with the location request, refusing is as easy as agreeing, the named third party is Google Analytics, and it is withdrawable at any time from Settings as easily as it was given.
- **Before consent nothing is stored or sent for it**: no device id written, no event queued, and no Google script loaded (so no cookieless pings either); every Consent Mode signal is denied and Google Signals and ad personalisation are off, which is also what lets the iOS privacy manifest declare no tracking.
- **Withdrawal removes**: the queued events, the device id and the `_ga` cookies.
- What is stored without consent is only what the person asked for or the app needs to work: their own answers (`ff-location-v1`, `ff-track-v1 = 0`, `ff-cookie-consent`, the compass dismissal), filters and onboarding state.

## User Tracking & Analytics

### Google tag (gtag.js) and the cookie-consent banner
Every page on the site (`index.html`, `app.html`, `admin.html`, `terms.html`, the weekly ledger reports under `reports/`, and the generated `reports/index.html`) defines the Google tag queue (`gtag()`, measurement ID `G-M9NL06G2JB`) as the first thing in `<head>`, with every Consent Mode v2 signal denied (`analytics_storage`, `ad_storage`, `ad_user_data`, `ad_personalization`) and Google Signals and ad personalisation turned off in `config` — but does **not** load Google's script: `cookie-consent.js` loads `gtag.js` only once analytics has been agreed to (stored, or on Accept), because a loaded tag in Google's "advanced" consent mode still sends cookieless pings (IP address, page, browser) to Google before anyone has answered. The weekly report generator (`scripts/report/render_report.py` `render_head`) and the reports-index generator (`scripts/generate-reports-index.js` `buildIndexHtml`) both emit the same snippet, so every future report and index rebuild carries it automatically. This is separate from, and gated independently of, the first-party tracker described below under Consent.

GA's own cookies (`_ga`, `_ga_*`) are not "strictly necessary", so UK PECR/GDPR requires consent before they're set — on every page, the homepage included, not just the app. Each page's `<head>` sets Google Consent Mode v2's default to `analytics_storage: 'denied'` inline (before `gtag.js` loads), then loads the shared `/cookie-consent.js` (repo root, used by every page regardless of marketing/app ownership). That script shows a small, dismissible banner (a labelled `region` named "Cookie consent", not a dialog: non-modal, never takes focus when it shows on page load) fixed to the bottom of the viewport the first time a visitor reaches any page with no stored choice; **Accept** or **Decline** stores the decision once (`localStorage` key `ff-cookie-consent`) and calls `gtag('consent','update',...)`; Accept also loads `gtag.js`, and Decline (or a later withdrawal, anywhere) deletes any `_ga` cookies already set — the banner never reappears on its own afterward. The banner is inserted at the start of `<body>`, after a leading `.skip-link` when the page has one, so "Skip to content" stays the first tab stop and the banner is reached next. While it shows it reserves its height plus its bottom offset as both `scroll-padding-bottom` and `padding-bottom` on the root element, so a focused control (including one at the very end of the page) scrolls clear of it; dismissing it restores the root's previous inline values of both, and recording a choice while no banner is showing (the app's analytics answer, via `ForestFindsCookieConsent.set`) leaves the root's own padding untouched. The banner is never taller than 60% of the viewport (`max-height` in `dvh`, with a `vh` fallback) and scrolls inside itself, so on a short screen or at high browser zoom it still leaves the page above it and its **Accept** and **Decline** stay reachable. It can be reopened deliberately via `window.ForestFindsCookieConsent.showBanner()`, exposed by the "Manage cookie preferences" control on `/terms.html`; a banner opened that way moves focus to the region (`tabindex=-1`), and dismissing it returns focus to the control that opened it. If "Manage cookie preferences" is pressed while the page-load banner is still showing, that control becomes the opener. Dismissing the page-load banner (no opener) moves focus to the page's `main` element, or on a page without one (admin) its first visible `h1`, made focusable with `tabindex=-1` when it is not already (and then marked `data-cookie-focus-return`, whose programmatic focus draws no outline), instead of letting it drop to the top of the page; `/terms.html` wraps its content in `<main>`; the choice is shared across the whole origin, so accepting or declining on one page covers every other page too.

**The app shell never shows this banner.** Inside the app, analytics cookies are one half of a single usage-analytics question (see "Permissions and Consent"), so `cookie-consent.js` skips its banner on any page with a `#consentBanner` (app.html and every page generated from it) rather than ask the same person twice. The app's answer writes `ff-cookie-consent` too (`setAnalyticsConsent()`, `js/tracker.js`), so a choice made either way carries over across the whole origin. A cookie decision made on a public page answers only the cookie half: it does not cover the app's own usage data, which includes positions — except that a refusal is honoured as a refusal of both.

**Logo on notices:** the cookie banner, the app's location and usage-analytics card (`#consentBanner`) each lead with the oak-leaf logo, the same file as the homepage's top-left brand mark. On the homepage `cookie-consent.js` uses the homepage's own copy (`assets/home/map-icons/oak.png`), since marketing never loads app assets; everywhere else it uses `/data/icons/trees/logo.png`.



#### App usage events sent to GA
Besides automatic pageviews, `js/tracker.js` fires custom GA events via `gtag('event', ...)`, gated by the same cookie-consent state as everything else GA does — the analytics-cookie half of the usage-analytics answer:
- `screen_view` with `screen_name`, sent once each time the screen is opened (not on re-render). The full list of names: `Map setup` (`openFilterSetup`), `Community` (`openCommunity`), `Walk` (`openWalk`), `Walks` (`openWalksPage`, the list), `Walk share` (`openWalkShare`), `Places` (`openTownPicker`, the towns map), `Town` (`chooseTown`, when the visitor opens a town other than the one already open; not for the automatic open of the nearest town when far from the forest, and not for choosing the same town again; the town's name is never sent), `Nearby` (the Explore button, not its re-tap refit), `Settings` (`js/settings.js` `openSettings`), `Report` (`js/report.js` `openReportModal`) and `Search` (`js/map-search.js` `openSearchScreen`). Names are screen kinds, never a walk, town or place name.
- Generated pages (`/nearby/`, `/places/`, `/find/`, business and plaque pages) are templated off `app.html`, so they carry the same consent-default and `gtag('config', ...)` tag and load `cookie-consent.js`; `test/generated-pages-ga.test.js` guards this.
- `select_map_item` with `item_type`, `item_category`, `item_id`, `item_name` and `source` when a map item is selected (`js/inspector.js` `trackSelectionClick`, the same chokepoint the first-party `trackClick` uses). `item_type` is the broad kind (`tree`/`landmark`/`path`/`water`/`cow`/`road`/`railway`); for a `landmark` that's too coarse to tell a cafe from a viewpoint apart, so `item_category` carries the specific filter chip kind instead (`resolvePlaceKind`, `js/app.js`) — for every other type it just repeats `item_type`. This is the dimension that shows which kind of venue, and which named one, gets the most traffic.

Neither event ever includes the user's coordinates (their own position or the selected item's) — only which kind of place or screen was involved. GPS data stays entirely inside the first-party pipeline below, which never leaves this origin.

### Navigation events
Besides positions and taps, `js/tracker.js` queues three first-party navigation events (through `trackerSendEvent`, so nothing is stored or sent without usage-analytics consent). A journey is the time the selected place (`state.selected`, read by `_getNavTarget`) stays the same place with coordinates; a check every five seconds while location tracking runs does nothing when no place is selected and no journey is open. Without consent the check changes no state at all, so consent given mid-walk starts a clean journey with its own start event rather than an arrive or end with none. Pausing location tracking (for example the app moving to the background) does not end a journey: it stays open, and the next check after tracking resumes continues it if the same place is still selected, so arrival is sent once and a walker who pockets the phone at the place is not counted as a second journey. The walked distance ignores the silent gap. Known limits: a journey whose place stays selected for days sends no end event until the place is cleared or replaced; a page closed while a journey is open sends no end event.

- `navigation_start`: once when a place is selected (or replaced by another). Carries the place's id, name and type, its coordinates, the walker's latest fix (null if none is fresh), and `routeM`, the routed walking distance in metres, computed once at this moment from the routing graph when it is ready, else null (also null on any routing failure).
- `navigation_arrive`: once per journey, on the first fresh fix (the same two-minute freshness as location pings) within 30 m of the place. Carries the distance walked so far. Arriving does not end the journey. The walked distance stops growing at arrival: jitter while standing at the place adds nothing, so the later end event reports the same `walkedM`.
- `navigation_end`: when the place is cleared or replaced. `reason` is `arrived` (arrival had happened), `cleared` (cleared before arrival) or `changed` (replaced by another place before arrival; a new `navigation_start` follows). `stopped` is no longer emitted. Carries the last fix, `remainingM` (straight-line metres from it to the place, null with no fix) and `walkedM`.

Every event of one journey carries the same non-null `navId`: the place's id, or, if it has none, its coordinates to five decimal places. `walkedM` sums the straight-line steps between consecutive fresh fixes and ignores any step where the fixes are more than three minutes apart. There is no "Found it?" prompt: arrival is inferred from position only.

### App error events
With usage-analytics consent only, `js/tracker.js` also sends an `app_error` event for an uncaught script error or an unhandled rejection: a scrubbed message, the script's file name, line and column, a coarse screen name and device family, and the app version. Never a position, full URL, user agent or stack; see spec-admin.md "Errors page" for the exact rules.

### Walk events
Opening a walk's screen also queues `walk_open`, and the app records searches and feature use the same way (spec-admin.md "Data API").

`js/tracker.js` `trackWalkEvent(kind, walkId, stageIndex, stageCount)` queues three first-party walk events through `trackerSendEvent`, so nothing is stored or sent without usage-analytics consent and they share the existing queue and batching. They are emitted by `walkReachCurrentStop` (`js/walk-screen.js`) when a stop is checked in:

- `walk_start`: once per attempt, when the first stop of a walk is reached (the walk had no reached stops, so it matches walk-progress `startedAt`). It is sent with the first `walk_stage`.
- `walk_stage`: each time a stop is newly reached (`stageIndex`, zero-based; `stageCount`, the walk's stop count). Reaching a stop already reached sends nothing.
- `walk_complete`: once, when the last stop is reached and `markWalkComplete` stamps the walk (`stageIndex` is the last stop, `stageCount` the stop count). Reopening a completed walk, or reaching its stops again, sends nothing more.

**Start again** (`resetWalk`) clears the progress, so the next first stop is a new attempt and sends `walk_start` again. A stop whose progress could not be saved on the device sends no event.

The payload is only `walkId` (the walk's id in `data/walks.json`), `stageIndex` and `stageCount`, with the usual `type`, `ts` and `uid`. Never a coordinate or the device position. The existing navigation and journey events are unchanged. The server keeps them in their own `walk` type (see `spec-admin.md` `POST /api/track`) and the admin Walks page counts them.

### Consent
Usage analytics is its own question, never folded into the location ask (see "Permissions and Consent"). Agreeing sets `ff-track-v1` to `1` and analytics cookies to granted; refusing sets `0` and denied (`analyticsChoice()`/`setAnalyticsConsent()`, `js/tracker.js`), so a refusal is remembered rather than read as never asked. Nothing is stored on the device for usage analytics without `1` — the anonymous device id (`ff-uid`) is created only when the first consented event is queued (`trackerSendEvent`), never while an event is built — and nothing is sent without it. Withdrawing in **Settings → Privacy** discards any queued, unsent events, deletes the device id and the `_ga` cookies. While analytics is on, Settings → Privacy shows the device id, which an access or erasure request quotes (terms.html § 7).

Full terms are at `/terms.html`. The modal links to this page. Its "The iPhone app" section (`#iphone-app`) says what Apple Health walk recording, location with the phone locked, tree alert notifications, widgets and the Apple Watch keep on the device; a change to any of them updates it.

### Data collected (with consent)
- **Location pings** — lat/lng, heading, current nav target — recorded every 60 seconds while location is active, and only from a fix that arrived within the last two minutes, so a walker whose GPS has stopped is not recorded as standing still. Paused while the tab/screen is hidden (`document.visibilitychange`) along with the GPS watch, and resumed on return to foreground, to avoid draining battery in the background.
- **Click events** — item type, item ID, item name, user position — recorded on every map-item selection
- Events are queued on the device and sent in batches (once 20 are waiting, every 5 minutes, and when the page is hidden or closed), not one request each. A failed upload is retried after a wait that doubles up to ten minutes, with events kept queued meanwhile — see "Client batching" in `spec-admin.md`.
- Each event is tagged with a random anonymous user ID (`ff-uid` in `localStorage`) and ISO timestamp

### Event types
All events POST to `POST /api/track` as `{ events: [...] }`.

**Location event:**
```json
{ "type": "location", "uid": "...", "ts": "ISO", "lat": 51.65, "lng": 0.04, "heading": 180, "navTarget": { "id": "...", "name": "...", "type": "tree" } }
```

**Click event:**
```json
{ "type": "click", "uid": "...", "ts": "ISO", "userLat": 51.65, "userLng": 0.04, "itemType": "tree", "itemId": "T123", "itemName": "Ancient Oak" }
```

### Offline queue
Events are stored in `localStorage` (`ff-track-queue`) when offline and flushed as a batch when connectivity is restored (via `window online` event).

### Storage
- **Local server:** appended to `data/tracking/location.ndjson` and `data/tracking/click.ndjson`
- **Netlify:** stored as blobs in the `tracking` store via `@netlify/blobs`

### Admin interface
- URL: `/admin` — Auth0 sign-in restricted to the subject ids in env var `ADMIN_SUBJECTS` (see `spec-admin.md`); scripts may still use `ADMIN_PASSWORD` as a Bearer value
- Canvas map of Epping Forest showing user positions and tracks
- Sidebar with user list; click to isolate an individual user's route
- Toggle between **Tracks view** (coloured route lines + direction arrows) and **Heatmap view** (density grid)
- Yellow dots show click/tap events; coloured dots show last known user position
- Auto-refreshes every 5 minutes; manual refresh button available
- Data served from `GET /api/admin/tracks` (Bearer header)

## GitHub Issue Clarification Workflow

See `spec/spec-issue-workflow.md`.

## Technical Constraints

- No client build step.
- Keep implementation in static HTML/CSS/JS and minimal local Node server for static/proxy hosting.
- Favor robust/simple logic over framework complexity.
- Preserve performance on mobile devices.
