# Data Fetching Specification

This spec covers **fetching, loading, and normalizing** all data sources into the application state. The output of this step is a fully populated `AppData` object (defined in the Interface section below) that the rendering layer consumes.

## Responsibility Boundary

Data fetching is responsible for:

- Fetching raw data from local files and remote APIs
- Parsing JSON/GeoJSON responses
- Filtering invalid/incomplete records
- Normalizing heterogeneous sources into uniform structures
- Projecting geographic coordinates to map-space points
- Batched processing of large datasets to avoid UI blocking
- Error handling and fallback strategies
- Caching and periodic refresh of live data
- Reporting loading progress via step callbacks

Data fetching is **not** responsible for:

- Drawing anything to screen
- Managing viewport/camera state
- Handling user interactions
- Computing nearest items, walking-radius fallback results, or distances (runtime concern)

---

## Data Sources

### Offline Static Files

| Dataset | URL(s) | Format |
|---------|--------|--------|
| Trees (chunk index) | `data/trees/index.json` | Custom JSON |
| Trees (chunks) | `data/trees/chunk-*.json` | Custom JSON |
| Trees (full fallback) | `Veteran_Tree_Register.json` | Custom JSON |
| Trees (legacy enriched fallback) | `Veteran_Tree_Register.enriched.with_named_trees.json` | Custom JSON |
| Landmarks – food | `data/local-landmarks-food.geojson` | GeoJSON |
| Landmarks – transport | `data/local-landmarks-transport.geojson` | GeoJSON |
| Landmarks – gates | `data/local-landmarks-gates.geojson` | GeoJSON |
| Landmarks – facilities | `data/local-landmarks-facilities.geojson` | GeoJSON |
| Landmarks – historic | `data/local-landmarks-historic.geojson` | GeoJSON |
| Landmarks – tourism | `data/local-landmarks-tourism.geojson` | GeoJSON |
| Landmarks – misc | `data/local-landmarks-misc.geojson` | GeoJSON |
| Folklore | `data/epping_forest_folklore_locations.json` | Custom JSON |
| Events | `data/events.json` | Custom JSON |
| Paths | `data/local-paths.geojson` | GeoJSON |
| Roads | `data/local-roads.geojson` | GeoJSON |
| Environment (no buildings) | `data/local-environment.geojson` | GeoJSON |
| Buildings | `data/local-environment-buildings.geojson` | GeoJSON (lazy) |
| Forest boundary | `data/epping-forest-land.geojson` | GeoJSON |
| Buffer land | `data/epping-buffer-land.geojson` | GeoJSON |
| Forest outline (places overview) | `data/forest-outline.json` | JSON, simplified outer rings (`scripts/generate-forest-outline.js`; rebuild whenever `epping-forest-land.geojson` changes), precached |

Landmark feature properties can include an optional `ledgerUrl`: a same-site,
dated Ledger-edition path carried through normalisation to identify the edition
that featured a map addition.

### Live Remote Data

| Dataset | Endpoint | Refresh |
|---------|----------|---------|
| Cows & pastures | `/api/cows?center=<lon>,<lat>` (proxy) | Every 5 minutes |
| Cows (upstream) | `https://account.nofence.no/api/open/data/?center=<lon>,<lat>` | — |

Inside the native app (`spec-native.md`) the offline files load from the app bundle under the same relative paths, while every root-relative `/api/…` and `/.netlify/functions/…` request goes to the website's origin (`js/native.js` wraps `fetch`); no call site differs between the two. Every deploy also publishes `data/manifest.json` (the SHA-256 of each dataset, `scripts/generate-data-manifest.js`), which the native app compares with its bundled copy to download only changed datasets for its next launch (`spec-native.md` § Delta updates).

### Towns (build-time)

`data/towns.json` lists the towns the public town pages are built for (`{"version": 1, "towns": [...]}`). It is hand-curated and read at build time by `scripts/lib/towns.js`; the app also fetches it at **every boot, on every route** (`TOWNS_URL`, js/loader.js; the next stage reads towns everywhere) and keeps it in `townsRegistry` (js/towns.js `setLoadedTowns`) so a town category path (`/places/<town>/<category>/`) can scope its list to the town. It is a small optional file like `named-trees.json` and is **not part of `placesPromise`**: a stalled `towns.json` never delays a `/find/<slug>/` landing or a `#place` reveal, nor the Places load step. The first attempt has a 4 s bound. If it fails (offline and not cached, an error, the bound) the registry is marked `failed` at once, and a town category path then shows the ordinary Nearby list for its category (no breadcrumb, chips or town heading, which all need the town); the loader then makes one slower retry (60 s bound) straight away, and again when the browser fires `online`. A document that arrives late is applied the moment it lands (`setLoadedTowns` clears `failed`, then the interactive refresh re-renders), so the list becomes the town's. While the first attempt is still pending the town category shows a loading line instead of a list. **Towns preload:** `app.html` has `<link rel="preload" href="data/towns.json" as="fetch" crossorigin>` so the download starts with the page and the loader's own fetch (same URL, default same-origin credentials, which is what `crossorigin` selects) reuses that one request instead of making a second. `data/walks.json` and `data/walks-trails.json` are deliberately not preloaded: they are fetched only when the Walks beta is on, so a preload would be wasted for everyone else. (`test/e2e/82-place-data-preload.spec.js`)  `data/towns.json` is in the service worker's `DATA_SHELL`, so it works offline; `js/towns.js` is in `APP_SHELL`. The point-in-border rules, the category definitions and the wording are `js/towns.js`, one file used by the browser and, through `require`, by `scripts/lib/towns.js`, `scripts/lib/town-categories.js` and the generators, so the app and the static pages cannot place a point in different towns. The order of `towns` is precedence: a point inside more than one border belongs to the first town listed, so the real polygons come before the ward unions that overlap them, and High Beach comes last. Each town has:

| Field | Meaning |
|-------|---------|
| `slug` | URL segment (`/places/<slug>/`); one of the known slugs, unique |
| `name` | Display name |
| `centre` | `{lat, lon}` of the town centre (not the polygon centroid); distances on the page are measured from it |
| `bounds` | `[west, south, east, north]`; contains the centre and every border vertex |
| `cameraBounds` | optional `[west, south, east, north]` containing the centre; the map camera frames the all-towns view and a single town with this instead of `bounds`, so a tighter ward-union area does not shift the Community map zoom baseline. Chingford, Woodford and Wanstead keep their pre-ward-union frame; Leytonstone's is the union of its old frame and its bounds, so its town page shows the whole town. Waltham Abbey's is cropped to the built-up south of its wards, leaving the farmland to the north out of the frame |
| `border` | Closed ring of `[lon, lat]`, at least 8 vertices |
| `borderQuality` | `osm_polygon` (a real OpenStreetMap administrative boundary, ODbL), `ons_ward_union` (the union of ONS ward boundaries, Open Government Licence, one outer ring; Leytonstone is the Leytonstone, Cann Hall, Cathall and Forest wards, less the Forest ward's western tip, and Leyton the Leyton, Lea Bridge and Grove Green wards with that tip, and a hand-placed step at each Leyton station; drawn solid like a real polygon, `parish` is false so wording says "in the area") or `approximate` (a hand-built shape with no source attribution; no town uses it now, High Beach uses its ONS ward) |
| `borderSource` | Where the border came from, for attribution; must name `ODbL` for an `osm_polygon`, must name `ONS` and `Open Government Licence` for an `ons_ward_union`, and an approximate shape claims no source it does not have |
| `parish` | `false` for a place that is not a parish (the ward unions, High Beach included) |
| `icon`, `signpost` | Icon registry names (`js/categories.js` `ICON_PATHS`) or `null`; the generator falls back to a generic icon for `null` |
| `story` | `null`, or `{text, sources: [{label, url}]}`: only text that cites a source |

Walthamstow (`walthamstow`) is the union of the Chapel End, Higham Hill, High Street, Hoe Street, Markhouse, St James, Upper Walthamstow, William Morris and Wood Street wards; its `cameraBounds` stop at the western edge of the map data. Leyton (`leyton`) is the union of the Leyton, Lea Bridge and Grove Green wards and the western tip of the Forest ward, west of Leyton Green, and Leytonstone (`leytonstone`) the union of the Leytonstone, Cann Hall, Cathall and Forest wards less that tip, the Forest ward being the ground around Whipps Cross (the hospital, Hollow Pond and Leyton Flats). The two borders share their line vertex for vertex. It is the ward line but for a hand-placed straight edge past Leyton Green, which also drops a small spike beside the Midland Road step, and two hand-placed steps that put both Leyton stations in Leyton: two vertices beside each station, the same in both rings. The Midland Road step is also wide enough that the 3D map's smoothed outlines (`places-map/src/borders.js`) keep that station in Leyton; the Underground one is not.

`loadTowns()` throws on an unknown or duplicate slug, a ring that is not closed or has too few vertices, a centre outside the bounds or border, a vertex outside the bounds, a bad `borderQuality`, an `osm_polygon` whose `borderSource` does not name ODbL, an `ons_ward_union` whose `borderSource` does not name ONS and the Open Government Licence, an `icon` with no registry entry or file, and a story without sources. Counts are never stored: `placesByTown()` places each place by its coordinates and classifies it with `placeLabelFilterKey`, the same rule the map inventory (`scripts/report/map-inventory.js`) uses, so a town's categories are exactly the filter chips it has places for, with the same numbers. Trees, ponds and cows are separate datasets and are not part of a town's place counts. Towns planned for later (Abridge) are not in the file until they launch.

### Walks (data)

`data/walks-trails.json` (same document shape, `walks` array) holds the walks that are not stop-by-stop quests: the ten official City of London Corporation trails with their real route line (the public COMPASS_Epping GIS layer, simplified to about 6 m and rounded to 5 decimals) and the start-marker-only walks (Countrycare, Big Walk, London LOOP and similar). Each has one stop (its start), no coins, `routeKind` (`official` or `start-only`), `geometryStatus` (`Route approximate / see source` for start-only walks, which never carry a route line), `difficulty`, `terrain`, `km` where the source states a distance, and an `attribution` (credit text plus `sourceLinks`) shown in the walk detail. Official routes credit the City of London Corporation and OpenStreetMap contributors. `town` and `towns` are assigned by proximity (a route's towns by the borders it crosses, a start-only walk's by the nearest town centre). Four walks carry a real route line from OpenStreetMap relations (`routeKind` `osm`, `geometryStatus` "Route from OpenStreetMap (ODbL), simplified"): the Epping Forest Big Walk overall, London LOOP sections 19 and 20, and the Essex Way from Epping. They come from `scripts/import-osm-walk-routes.js` (relation members joined end to end, simplified to about 6 m, 5 decimals; the file stays under 80 KB). Their `attribution.text` credits OpenStreetMap contributors under the ODbL and names the relation, the walk detail shows it, and the relation page is one of the `sourceLinks`. The Essex Way relation runs 130 km to Stratford St Mary, so only its first 12 km from Epping is drawn (`distanceText` and `routeNote` say so) to keep the town map framing; the Big Walk sections stay start markers. A walk with publisher material has `sourceAssets` (`label`, `url`, `kind`, `reuseStatus` `link-only`) from the walk package's source-assets file: the walk detail shows each as a plain external link ("Publisher leaflet (PDF)", "Publisher guide (PDF)", "GPX download page") with "Link only; owned by the publisher". Publisher leaflets, maps, written directions and GPX are never copied. Only the beta walks feature loads it (see spec.md "Walks beta"). `test/walks-trails.test.js` validates the trails file (it does not fit the two-stop `validateWalks`): finite coordinates, a stop equal to the start, an official route beginning at its start, https links with no junk after a product id, and points inside the forest's `SANITY_BOUNDS` except the five distant Countrycare starts (Roydon, Sheering, Moreton-Magdalen Laver, Ongar to Moreton, Greensted) and the long Essex Way and London LOOP 20 route lines. `scripts/import-osm-walk-routes.js` only runs when executed directly, and takes a LineString relation as well as a MultiLineString. Further walks are added to either file and need no code change. A curated walk in `data/walks.json` may also carry an `attribution` (`text` plus `sourceLinks`); the walk page shows it as the same quiet source note as a trail walk's.

`data/walks.json` is the one editable list of walks (`{"version": 1, "walks": [...]}`); the town pages read it at build time, and the app fetches it at every boot (`WALKS_URL`, js/loader.js) into `walksRegistry` (js/walks.js `setLoadedWalks`): one bounded 4 s attempt, not part of `placesPromise`, one slower background retry (60 s bound, started as soon as the first attempt fails, like the towns) and another when the browser comes back `online`, each applied the moment the file lands. A `/walks/<id>` address still waiting for the file opens its walk when the walks land (`applyWalks`, js/loader.js), unless the reader has opened Search meanwhile; then Search stays open and the walk does not replace it. A reader who goes back to Nearby while the file is still awaited, on the first download or a Retry, stays there: the address becomes `/nearby` and the walk does not open. This holds for a tap on Explore that only re-taps Nearby (the sheet open or minimised, `nearbyRetap`, js/nav.js, which writes the address even when the list is unchanged) as much as for one that returns from the Walks page standing in under the link. Walks are a beta feature (`walksEnabled()`, js/walks.js, the Community feature answer): nothing is fetched for a device without it, and neither this file nor `data/walks-trails.json` is in the service worker's `APP_SHELL`, `DATA_SHELL` or opportunistic lists (test/service-worker.test.js, "holds no walks file"); once the page has fetched them the data cache keeps them and the data sync refreshes them. `setLoadedWalks` drops any malformed walk (no usable start, fewer than two well-formed stops, or a `route` that is not an array of at least two `[lon, lat]` pairs) rather than letting the list throw. Without the file the Walks chip says walks could not be loaded and offers Retry (`retryWalksNow`). A walk is also a quest in the app, so it carries its rewards. Each walk has:

| Field | Meaning |
|-------|---------|
| `id` | Unique, lowercase words joined by hyphens |
| `title` | Display name |
| `town` | A slug from `data/towns.json`: the town the walk starts in (`townForPoint` on `start`), or, when the start is outside every border, the town whose centre is nearest |
| `towns` | Every town the walk passes through, its own `town` first, then the towns its stops and route enter in order. Written by `scripts/compute-walk-routes.js`; a walk is listed under each of them (`walksForTown`) |
| `loop` | Optional `true` (curated walks only, not trail walks): the route runs on from the last stop back to the first, and `km` includes that leg. The first stop is listed and checked in once; finishing still means reaching every listed stop |
| `routePreference` | Optional `forest-paths`: `compute-walk-routes.js` routes each leg over the forest paths and tracks alone (joining them from up to 600 m away) and only falls back to the road network for a leg no path joins; `routeNote` records what happened |
| `tag` | `history`, `legend`, `wartime`, `pubs`, `archaeology`, `trees`, `nature` or `cafes` |
| `icon` | Icon registry name (`ICON_PATHS`) with a file behind it |
| `note` | Optional line shown with the walk (for example that a link is a legend) |
| `start` | `{name, lat, lon}`; the first stop |
| `stops` | At least two, in walking order: `{name, kind, lat, lon, ...}` |
| `coins` | `{perStop, completion}`, kept for the app and never shown on a public page |
| `km`, `route`, `routeGaps` | Written by `scripts/compute-walk-routes.js`: the length and the `[lon, lat]` line along the roads and paths. The connector from a stop to the nearest road or path is never drawn through a building (`data/local-environment-buildings.geojson`, the same rule as the live navigation line, `routeConnectorBlocked` in js/renderer.js; a stop inside its own building leaves it), so a blocked connector tries the next candidate, and a forest-paths leg whose connector is blocked falls back to the road network. A leg with no walkable route is never drawn as a straight line: `route` jumps from one stop to the next and `routeGaps` lists the route indexes that start a new drawn piece (`routePieces`, scripts/lib/walks.js; `walkRoutePieces`, js/walks.js); `km` counts the drawn pieces only. A walk with no walkable leg at all has no `route`, `routeGaps` or `km`: its card, thumbnail and map show the stops and start only, and the summary reads "N stops" with no length. A walk with a gap needs a data fix (a stop nearer a path, or a mapped path) before the gap closes |

A stop is a `place` or a `tradition`. Every stop names the data record it comes from (`ref`, an OpenStreetMap landmark id, `folkloreId`, a record in the folklore file, or `tree`, a veteran tree register record number) and sits within a few metres of that record's coordinates; `dataName` is set when the stop's display name differs from the record's. A `fact` is the record's own wording, so a legend is never reworded as history. A tradition stop (a story tied to a spot nobody can fix exactly) always carries `locationNote` "tradition, location approximate"; a place stop whose coordinates the data calls approximate carries a note saying so. A stop that cannot be found in `data/**` is left out of the walk, never invented. A **tree stop** (`tree`) is a tagged, living register tree at its recorded position, its tag number at the end of its name ("…, tag N"); the register has no prose, so its `fact` states only recorded values (girth, form, comments; never an age, which the app adds from the tree page's estimate) and comparisons with other living tagged trees of the same species that `test/walks.test.js` recomputes. A tree is a stop only once per walk, and trail walks have no tree stops. A loop either repeats its start as its last stop, or sets `loop: true` (below), so the car park is not a second stop that would check in at the start.

`loadWalks()` throws on an unknown town, a start outside its town, an unknown icon, fewer than two stops, a non-finite or out-of-area coordinate, a tradition stop without its label, a start that is not the first stop, bad coins, route or route gaps, and a duplicate id. Time is derived, never stored: `walkMinutes(km)` uses the app's own walking pace (the walking-distance slider's `walkingDistanceToMetres`, 5 km an hour), and `formatWalkSummary(km)` gives the "3.5 km · 42 min" line. `walksForTown()` lists the walks that start in a town, and `publicWalk()` is the only accessor a public page may use: it removes coins. `scripts/compute-walk-routes.js` rebuilds each route with the app's own router (`js/routing.js`) on `data/local-roads.geojson` and `data/local-paths.geojson`, leg by leg between stops, and writes the file in one stable format (fixed key order, 5-decimal coordinates), so running it on an unchanged file changes nothing.

---

## Loading Strategy

### Parallel Fetch

All static datasets are fetched in parallel at boot time. The non-tree layers form the interactive bootstrap; the tree register continues loading after that bootstrap so place-focused navigation is not blocked by tree chunks. A `#tree=` deep link waits for the tree register before resolving. Loading progress is reported per-step:

Steps: `trees`, `places`, `paths`, `roads`, `environment`, `forest`, `cows`

Each step transitions through states: `pending` → `loading` → `done` | `error`

#### First-screen data preload

`app.html` preloads (`<link rel="preload" as="fetch" crossorigin>`) the first screen's files: `boot-places.json` (below), the events file, `forest-outline.json`, `trees/index.json` and `named-trees.json`. They start downloading with the page rather than once the scripts have run, and `loadMapData` reuses each request (same URL string as `BOOT_PLACES_URL` in `js/loader.js` and the other `*_URL` constants in `js/app.js`, which must stay in step). Paths, roads, environment, buildings, forest land and tree chunks are not preloaded.

#### First-screen places file

The places list does not wait for the seven landmark files (5.4 MB), `business-slugs.json` and the folklore file, nor categorise and reconcile them on the main thread each visit. `data/boot-places.json` (about 1.8 MB, 0.24 MB compressed) holds the result: every place as the loader would have built it (category tags, plaque category, business slug (`findSlug`) or plaque slug (`plaqueSlug`, from `data/plaque-slugs.json`, which is one of the files the boot file's hashes cover and which the source path fetches next to `business-slugs.json`), verified date and address, the folklore-to-OSM merge), one compact record per line. `scripts/generate-boot-places.js` writes it (`npm run regen:boot-places`; `regen:business-slugs`, `regen:landmarks` and `regen:landmarks:js` chain it, the weekly ledger run regenerates and commits it with the other generated place data, and the data-curator runs it after any place data change), running the app's own `js/categories.js`, `js/normalize.js` and the place builders in `js/loader.js` in a vm so the rules have one source. Null properties and OSM bookkeeping nothing reads (`osmType`, the two distance-to-boundary values) are dropped, and coordinates are rounded to 6 decimal places (about 0.1 m). Events depend on today's date, so they stay a runtime fetch, appended to the places. The file records the SHA-256 of every source file it was built from (`sources`, of the exact bytes), the SHA-256 of each file's canonical text (`canonicalSources`: parsed, GeoJSON `coordinates` rounded to 6 places, re-serialised without whitespace) and a `version` of the record shape.

`loadMapData` (`js/loader.js`) fetches the boot file first, projects each place once and sets `state.landmarks`; the Places step is done when events are in. It then waits for the browser to be idle and downloads the full source files (they are what the offline cache holds, and `DATA_SHELL` still lists them) and compares each file with the boot file's record of it (`bootPlacesAreCurrent`): the cheap byte hash first, then, only when that differs, the canonical text hash. The native app's bundled data is re-serialised (`native/scripts/sync-www.js` strips whitespace and rounds coordinates), so its bytes never match but its canonical text does, and a native launch does not rebuild the places. This idle check is part of `initialMapDownloads`, so the background data sync does not start before the page has downloaded the landmark files and handed them to the data cache (each is requested once on a first visit, `test/e2e/83-boot-places.spec.js`). A match changes nothing the reader sees. A mismatch (a stale file, for example a dev server before regeneration) rebuilds the places from the source files off to the side and swaps them in once when every source has landed, so the list never shrinks meanwhile. If any landmark source file failed or came back empty the rebuild is partial, so the boot places stay as they are and nothing is swapped in. The rebuilt list is always assembled in source order (landmark files in `LANDMARK_URLS` order, then folklore, then events), never in the order the downloads finish: the same id can sit in two landmark files, and which copy reconciliation keeps must not depend on the network. Events join the boot places by concatenation (reconciliation only changes anything when a curated place links to an event id, and then runs in full). A boot file that is missing, fails to load, has another `version` or an inconsistent `count` is never used: the places load from the source files and `placeDataIncomplete` behaves as before. The file is in `DATA_SHELL` (`sw.js`) and so offline. `test/boot-places.test.js` fails when the committed file differs from a fresh rebuild or when a regen command or the weekly ledger run would leave it stale; `test/boot-places-equivalence.test.js` compares every full record with what the source path builds (apart from the listed dropped keys) and checks a native-style re-serialised copy still verifies; `test/e2e/83-boot-places.spec.js` loads the app both ways and compares ids, names, categories, filter membership, business data and coordinates.

#### Load order after first paint

1. Places and the tree index and near chunks start immediately.
2. Paths and roads start once the places are in (or after 8 s, whichever is first) and the browser is idle.
3. Environment, forest land layers and buildings follow when paths and roads are in (or after 20 s) and the browser is idle (`requestIdleCallback` with a timeout, `setTimeout` where it is missing). Far tree chunks keep their existing order.

**`/places/` in 3D holds the flat map's big files.** The 3D engine reads none of paths, roads, environment or buildings, so a launch of `/places/` with no hash, where the 3D map is what the device shows and not in the native app, does not download or parse them. They are released (`releaseFlatLayers`, `js/loader.js`; then in the order above, without the wait for the places) as soon as anything but the 3D forest of Places is wanted (`placesMapWantsLayers`, `js/places-map.js`): the flat map (3D view off, or the 3D map failed or did not arrive), a town, a place or a walk, Walks, Search, Settings, Filters or any other screen over Places. The forest land layers are not held (the far-from-the-forest check and the map's reach use them): they follow the places once the forest has begun to come up. The loading strip and the background data sync do not wait for held files, so the service worker's sync still saves them for offline use, after the forest is up; a cached copy is used when they are asked for. (`test/e2e/150-places-3d-flat-layers.spec.js`)

A launch URL that names one of these datasets (`#path=`, `#road=`, `#water=`, `#area=`, `#railway=`) or a category landing (`/nearby/...`, `/places/...`) does not wait. Apart from what `/places/` holds, everything is still fetched on every visit so the offline cache is complete. Search and routing notes stay honest: `ensureRoutingGraph` waits until paths and roads have settled, so a route asked for early keeps its straight-line fallback and is rebuilt once they land.

#### Coalesced data arrivals

Datasets landing in the same animation frame share one pass (`scheduleInteractiveDataChange` in `js/loader.js`): one bounds calculation, one overview or detail refresh (and open Search/list refresh) and one redraw. `calculateBounds` caches each dataset's own extent by array/layer identity. The camera, deep-link application and open-list refresh behave as before.

Loading steps show a transparent emerald-and-gold illustrated ring rotating
once every 1.1 seconds. Completed steps show a full-size green tick without a
surrounding filled disc. With reduced motion enabled, the loading ring stays
still; labels, counts and the progress bar continue to communicate progress.

### Fallback Strategy

- **Trees:** Try `data/trees/index.json` first, then load all listed chunk files with a concurrency limit of 6 and one retry per failed chunk. If some chunks still fail, the trees that arrived are shown at once and the tree data counts as partly missing (below). If the index or every chunk fails, fall back to the full register. On mobile/touch devices and constrained connections, full-file fallback tries the smaller base URL before the legacy enriched URL; other devices try the legacy enriched URL after the base retry.
- **A failed tree or place download is said, never shown as "nothing nearby".** `mapDataMissing` (`js/loader.js`) records missing tree chunks, a tree load with nothing at all, or a landmark or folklore source file that failed on the source-files path (the boot places file alone failing is not a failure, and nor is a failed rebuild of a stale boot file, which keeps the boot places). While it is set, the top of the Nearby list (and of Search's results, which then claim no miss) carries a notice (the town notice's surface and Retry button, `mapDataNoticeHtml`): "Couldn't load <places / some places / veteran trees / some veteran trees>. Check your connection." with **Retry**, and an empty list for the affected filters shows no "No nearby … found" line. A remembered place kept because of the failure has its own sentence, "Couldn't load all place data. Showing Nearby." (`#placeDataNote`), in the same notice. **Retry** (and the browser coming back online) loads again; the button reads "Retrying…" meanwhile. A tree retry tries the chunks, then the full register, and never trades the trees on screen for fewer; a place retry rebuilds from the source files.
- **Static files:** Each JSON/GeoJSON read checks the HTTP status and has an abort timeout, so a stalled connection cannot leave boot or lazy buildings waiting indefinitely. Failed optional files return their existing empty-data fallback.
- **Paths and roads:** Each download is tried twice (two seconds apart, 90 s then 120 s). A layer that still fails is asked for again after 30 s, doubling to 240 s, and at once on `online`, one attempt at a time (`retryWalkLayers`, `js/loader.js`). When it arrives the routing graph is built again, the old one serving meanwhile; a layer arriving during a build is followed by another build. A remembered route or no-route answer holds only for the graph it was searched on. Until the graph has both layers the walk chip says "Working out the walking route…" where no route is found, never "No walking route"; a route that is found is shown. When either fails, the load step goes to `error` and Search and the walking-route chip are refreshed at once, so "Still loading paths and roads" and (before the graph is built) "Working out the walking route…" do not stay on screen (`test/e2e/99-loading-states.spec.js`, `test/e2e/83-boot-places.spec.js`).
- **Landmarks:** The boot file is tried first (above). On the source-files path each category file fetches independently; failed files return empty features.
- **Cows:** On localhost, use cached localStorage data; otherwise fetch with 7-second timeout.

### Service Worker Caching

- **Loopback development skips the worker.** On `localhost`, `127.0.0.1` and IPv6 loopback, `setupPwa()` does not register `sw.js` and unregisters any older local registration, so a refresh reads the current files directly from the dev server. Tunnelled development and browser tests can explicitly opt back into the worker; the dev server then injects `__DEV__` and uses the network-first strategy described below.
- A file that is not held yet is downloaded once between a page and the data sync: a page that asks for it while the
  sync downloads it is given that download as it arrives, and the sync waits for a page's own download of it. This
  is what a first visit to `/places/` needs, where paths, roads, water and nature and buildings are held back and may
  be asked for after the sync has begun.
- Water and areas (`local-environment.geojson`) that fail to come are asked for again, after a growing wait and as
  soon as the phone is back online, as paths, roads and buildings are.
- The service worker pre-caches the app shell during install. It pre-caches the data shell (smaller static datasets and `data/trees/index.json`) only when an older worker is already active in its registration — an app release, a data-version migration or a repair — never on a visitor's very first install. Nor for someone who has only been to the homepage (no data shell file held, and the homepage's `__home-visited` mark): the homepage registers the same worker (`spec/spec-marketing.md` §5, "The homepage with no signal"). The app shell's install asks for `app.html` first, so where the alpha gate redirects it nothing else is downloaded. The flat map's big files (paths, roads, environment, buildings) are not in the data shell: the page's own downloads cache them, and an update's install asks for any that are missing without waiting for them, so a slow or failed one neither delays nor fails the update; the data sync fills in what is still missing. A cached copy is never downloaded again by install and is carried into a new data cache, so what was saved stays available offline. Whether the data cache is empty is no test of this: the page's first hand-overs (below) can land before install reaches that point.
- Town badge derivatives at 96px, 192px and 384px (`RESPONSIVE_BADGE_URLS` in `sw.js`, filtered to the sizes this device renders) and the achievement badges at 96px and 192px are optional assets saved ahead of use; install never waits for them. They are cached opportunistically and `syncData` fetches the town badges first among images, so one slow or missing badge cannot fail or stall install. **Not saved ahead of use** (about 20 MB that made a first visit heavier): every walk badge (beta) and every 384px achievement badge. Each is cached the first time it is shown; offline a never-seen one is answered with a saved size of the same badge, and a walk badge with none saved gets the plain walk picture (`data/icons/walks-walking.png`).
- **One badge size per device, and a "Saved for offline" state.** A phone shows each town badge at one of three generated sizes, so the page tells the worker which size it renders (`deviceBadgeSizes()` in `js/nav.js`: every size the srcset can select at this `devicePixelRatio`, taking each badge display width in use, 28 to 88 CSS px, read from `badgeImageAttributes` in `js/categories.js`, and the smallest of 96/192/384 covering width x density, so 96 at DPR 1, 96 and 192 at DPR 2, and all three at DPR 2.625 or 3 because the 88 px walk card badge needs 384) in `SYNC_DATA` (`badgeSizes`). The worker remembers it in the data sync state (carried across data cache versions) and install, the sync and the progress count only use those sizes (`neededDataUrls`). A device that never said falls back to every size, except that install fetches only 96px and 192px for it. A size nobody precached is cached the first time it is used (cache-first on use) and, offline, a never-saved size is answered with the nearest saved size instead of a broken image. So a DPR 1 phone saves the 96px town badges, a DPR 2 phone the 96px and 192px ones, and a DPR 2.625 or 3 phone all three. The page asks `{ type: "SAVE_STATUS" }` (and the worker answers a finished `SYNC_DATA` with one): `{ cached, total, complete }`, counted from this worker's own caches (`APP_SHELL` in the app cache plus the needed data URLs in the data cache), never from what the page loaded. The worker's post-sync answer carries `syncFinished: true`. While incomplete the page asks every 2.5 s, but only while the Settings row is on screen, the page is visible and online; it stops when a finished sync is still incomplete (the last percentage stays, and the next sync restarts it) and resumes when Settings opens or the connection returns. The worker memoises absolute URLs for the count. The count covers the map only: the beta walks files are not in it (walks already say "Walks aren't available offline"). Settings shows it on `#offlineSaveStatus` ("Saving for offline… NN%", never 100% until complete; "Saved for offline"; offline and incomplete: "Not saved for offline yet: connect to finish"; hidden until the worker has answered, and in the native shell, which ships the data). The first completion on a device also shows a small tick in the top-left corner (`#offlineSavedBanner`, `.corner-tick`; below the tap targets on a phone): a check mark in a disc, with "Saved for offline" for screen readers only (a polite status). There is nothing to press and taps go through it; it fades in, fades out by itself after about 2.5 s without taking focus, and is never shown again once shown (`localStorage["ff-offline-saved-toast-v1"]`). Tests: `test/service-worker.test.js`, `test/e2e/05-offline-save-status.spec.js`.
- **A first visit downloads the map once.** On a visitor's very first install the data cache is empty, and the page that registered the worker is already downloading the same files, not yet controlled by the worker. Install used to `addAll` the data shell anyway, so the first visit fetched every map file twice (~90 MB of JSON, sharing one connection). Now install leaves the data to the page: while no worker controls it but one is registered, `fetchMapData()` (`js/loader.js`) hands each `data/` response it receives to the current `forest-finds-data-<DATA_CACHE_VERSION>` cache (`shareWithDataCache`). Once a worker controls the page, its fetch handler caches what passes through and the hand-over does nothing. Anything the page did not fetch (lazy buildings, files that failed) is filled in by the next background data sync, whose pass includes every missing offline asset. That sync waits for the page: the worker takes control part-way through a first visit, and its `controllerchange` asks for a sync, so `requestBackgroundDataSync()` (`js/nav.js`) first awaits `mapDataHandOverSettled()` (`js/loader.js`) — the initial map downloads finished and every hand-over written — and only then posts `SYNC_DATA`; otherwise the sync would find those files missing and download them again. A file can arrive before the browser has finished registering the worker (it knows of no registration until then), so the hand-over first waits for the pending registration (`serviceWorkerRegistering`, `js/nav.js`); otherwise that file never reached the cache and the first sync downloaded it again. The first sync does not ask the server again about a copy the cache took in the last five minutes (its `Date` header, `cachedCopyIsFresh` in `sw.js`; a forced sync, the Refresh buttons, still revalidates everything, and so does any pass while the sync state carries `staleSince`, so bodies adopted from the previous data cache after a data version bump are always checked whatever their original `Date`; test/service-worker.test.js): the file was fetched a moment ago, so a conditional request would be a second request for nothing. Locally, `server.js` behaves the same way: static files carry an `ETag` and a matching `If-None-Match` gets a 304, and the data version marker (`js/data-cache-version.js`) is served to the page with the same `__DEV__` flag the worker gets, so page and worker name the data cache identically (`forest-finds-data-dev-vN`). The app marker, which the page only displays, is served unchanged. A first visit therefore becomes offline-capable as its own downloads finish, rather than only once install had downloaded everything a second time.
- **Persistent storage.** After registering the worker, `requestPersistentStorage()` (`js/nav.js`) asks `navigator.storage.persist()` once, unless the origin is already persisted. Safari otherwise clears a website's storage after seven days without a visit (unless it was added to the Home Screen), losing the offline map and the device id that holds a person's community points. Chrome and Safari decide without asking; Firefox shows a permission prompt, so it is skipped there.
- **Large datasets are written one feature per line.** `local-environment`, `local-roads`, `local-paths`, `local-environment-buildings` and the two land boundary files are stored with every top-level member on the first line and one compact feature per line (`scripts/geojson_format.py`, `scripts/geojson-format.js`; `node scripts/geojson-format.js <file>…` rewrites a file in place). Pretty-printing more than doubled them — roughly half of the original environment file was whitespace — which every first visit downloads, parses and stores in the offline cache. One feature per line is nearly as small as minified JSON and keeps a regeneration's git diff per feature. The smaller hand-curated datasets (landmarks, events, folklore, business slugs) stay pretty-printed so weekly ledger PRs read line by line; they are small once compressed.
- **Every script and stylesheet `app.html` loads is requested at exactly its `APP_SHELL` URL**, with no `?v=` query: the cache lookup is query-sensitive, so a queried URL misses the precached shell and needs the network on the first load after every release. Release versioning is the worker's `APP_CACHE_NAME`, not a query string. Each worker answers app code and data from its own `APP_CACHE_NAME`/`DATA_CACHE_NAME`; the one exception is a `?v=` URL of another release, answered from that release's saved shell (see below).
- **All CSS files referenced by `app.html` must be in `APP_SHELL`**, including `css/tracking.css`. It styles `.privacy-note`, the one-line disclosure next to every "Enable location" button; without it offline the note is just unstyled text.
- Tree chunks are listed as opportunistic offline assets and are also fetched by a forced data refresh when any are missing. This keeps a partially populated cache repairable without deleting the chunks that already work offline. Large legacy veteran tree JSON files remain fallback-only and are not required when the chunk index is available.
- API routes (`/api/`, `/.netlify/functions/`) are never cached; they are forwarded directly to the network. Callers handle offline failures gracefully (e.g. cow fetch returns `false`, report submit checks `navigator.onLine`).

### Return Visits: Instant Load, Background Refresh

A return visit must paint from cache and never wait on the network; new data arrives afterwards, out of band.

- **Navigation is cache-first.** An app route is answered from the cached `./app.html` immediately. In production a navigation never writes the network copy back: `app.html` is in `APP_SHELL`, so each release's install caches the page that matches its own scripts, and a newer deploy's page can never be paired with an older release's scripts (which made the classic scripts redeclare each other's globals and left the app unable to boot, or to offer the waiting update). Staleness is bounded by the browser's own `sw.js` update check on each navigation: a release bumps `APP_CACHE_NAME`, the new worker installs fully and waits, and `setupPwa` surfaces the update. The page activates it only after the person asks. Loopback development has no worker, so refreshes are served directly by the dev server; tunnelled development and explicit browser-test opt-ins use the local dev flag's network-first behavior. **Netlify deploy previews** (hostname `deploy-preview-<n>--<site>.netlify.app`) take the same network-first path (`IS_DEPLOY_PREVIEW` in `sw.js`, OR-ed into `IS_DEV`) while still caching responses for offline: a preview is rebuilt on every push but the cache version only bumps on main, so cache-first would keep serving the previous push's CSS and JS. Production hosts are unchanged.
- **Trail sign addresses redirect in the worker.** A navigation to `/sign/<id>` is answered with the 302 to `/walks/<id>?from=sign` that the server sends (`netlify.toml`), without asking the network, so a sign scanned without signal still opens the walk from the cached shell.
- **Generated pages are network-first with a 3 second wait.** `/nearby/<slug>/`, `/find/<slug>/`, `/plaques/<slug>/`, `/places/**` and `/walks` and `/walks/<id>` each have their own HTML, so they are never written into the shared shell slot. The app's generated page navigations are network-first so an online visitor gets that page's own HTML, but the request is raced against `GENERATED_PAGE_TIMEOUT_MS` (3 s, `generatedPageResponse` in `sw.js`). A network that neither answers nor fails (a captive portal, one bar of signal) therefore shows, after 3 s, the stored copy of that page if the visitor opened it before (see below), else this release's cached shell, and the app opens the right screen from the address. A 5xx answer and a failed fetch take the same two steps. With no cached shell (a first visit) there is nothing to show instead, so the network is still waited for, and if that fails the worker answers with a plain 503 offline message, never nothing. Covered by `test/service-worker.test.js`.
- **Recently opened generated pages are kept for offline revisits.** Each generated page the network answers is copied into its own runtime cache, `PAGES_CACHE_NAME` (`forest-finds-pages-<APP_CACHE_VERSION>`), never the shared `./app.html` slot. Only a 200, same-origin, non-redirected `text/html` response that carries the app's own scripts (`js/app-cache-version.js`) is stored, so errors, redirects, JSON and a captive portal's sign-in page are not. A page is keyed by its path (query and trailing slash ignored). The cache holds `PAGES_CACHE_MAX_ENTRIES` (30, about 1 MB) pages; recency is the cache's own write order, so opening a page (online or offline) rewrites its entry and the oldest-opened page is evicted past the cap, with no extra network request. The recency refresh runs inside the same write queue and re-reads the entry there, so a fresher copy stored meanwhile is kept and an entry evicted meanwhile is not re-added (the cap is re-applied). A page that answers after the 3 s wait is still stored. A page fetched while a newer worker is installing or waiting (`self.registration.installing` / `.waiting`, checked again inside the queued write) is not stored, because it references that release's scripts and this cache belongs to the old release. Because a stored page carries one release's scripts, the cache is named from the app version: a release starts it empty and the activate cleanup deletes the previous release's. API routes are never stored. Covered by `test/service-worker.test.js` ("recently opened generated pages offline").
- **A newer release takes over only once it is wholly here.** A network page (a navigation while a release is waiting, or a generated page) is shown only after its whole body has arrived within the wait, and, when its `?v=` URLs name another release, only if every one of those scripts and stylesheets is already cached (`canOpenPage`); otherwise the release in use opens instead, nothing is told to take over, and the page is not stored. Until the new worker controls the page, the old worker answers those `?v=` URLs from the waiting release's saved shell (`otherReleaseMatch`: the URL names its release, so releases are never mixed), so an update on a weak signal cannot load half an app. Install never saves an `app.html` that arrived as a redirect (the alpha gate answering with the homepage): the install fails and the release in use stays. `cookie-consent.js` is part of the shell.
- **Only a successful answer is stored.** Every write into an app or data cache (the production cache-on-miss path and the dev network-first copy) happens only when `response.ok`. A 404 or 5xx still reaches the page as it is, but it never becomes the cached body of that file, so one transient failure cannot be served offline until the next release. Covered by `test/service-worker.test.js`.
- **Install never re-fetches what is already cached.** `APP_SHELL`, `DATA_SHELL` and the opportunistic list are each filtered through `missingFromCache()` first. Every release bumps `APP_CACHE_NAME` and therefore re-runs install; a blanket `addAll` re-downloaded the whole ~67 MB dataset each time, which is what made a returning user's reload look like a fresh install.
- **A data cache version bump migrates rather than re-downloads.** `adoptPreviousDataCache()` copies the previous `forest-finds-(dev-)data-*` cache's bodies into the new one during install, so the user keeps a working offline map throughout the upgrade and pays no download for it. The adopted cache is stamped `staleSince`, which forces the next background sync to run regardless of its throttle.
- **Background data sync (`syncData` in `sw.js`).** The client posts `{ type: "SYNC_DATA" }` to the controlling worker via `requestBackgroundDataSync()` (`js/nav.js`) after the map is interactive, then repeats inexpensive checks while the page is visible, when it becomes visible again, and when connectivity returns. The freshness pass never competes with the first render. The worker revalidates every cached data entry with conditional requests at a concurrency of 6, and includes any missing offline asset in a forced pass. An unchanged file costs a 304 and no bytes; only entries whose `ETag`/`Last-Modified`/`Content-Length` moved are written back. Throttled to once per 6 hours via a `lastSyncAt` stamp held in the synthetic `./__data-sync-state` cache entry (skipped by the sync itself and excluded from migration); `force: true` and a `staleSince` stamp both bypass the throttle. Concurrent requests share one in-flight pass. Partial failures keep `staleSince` set so a later connection can retry rather than treating an interrupted walk as fresh. A saved file the server answers with 404 or 410 and that this release no longer lists (a removed data file) is deleted from the cache rather than counted as a failure, so it cannot keep the sync incomplete; a listed file is kept and retried.
- **Update signalling.** If the sync replaced at least one previously cached entry the worker posts `{ type: "DATA_UPDATED", changed }` to all clients. `changed` counts replacements only: a file filled in for the first time was never on the person's map, so it is stored silently and never raises the banner. On receiving it, `js/nav.js` sets `state.dataUpdateAvailable`, marks the settings icon, and shows the reload note in Settings. The newer data is applied on the next load — the running session is never disturbed mid-walk. The community overlay has a separate stale-while-revalidate cache; when its network response changes, the worker posts `{ type: "COMMUNITY_UPDATED", data }` and `js/community.js` applies it to the open map immediately, including while the user remains on the same page.
- **One update, one restart.** Map data and community findings never require an app update: data lives in its own cache refreshed by `syncData`, and the community overlay is applied live. Only an app-shell release needs a new worker. `setupPwa` registers with `updateViaCache: "none"`, and `requestAppUpdateCheck()` calls `registration.update()` whenever the app is visible or comes back online (throttled to once per 10 minutes; `netlify.toml` serves `sw.js` and the two version files `no-cache`). When a replacement worker has fully installed, the page first asks that waiting worker to run its own `SYNC_DATA`, then shows the single `#updateBanner` (a card with a Restart button, titled "Update ready" for a new app version or "New map data" when only data changed; top of the screen on phones, bottom-centre on wider screens). The banner enters with a short fade/slide and leaves with the matching dismissal transition when Restart is tapped; reduced-motion preferences suppress those transitions. The banner also appears when `DATA_UPDATED` arrives. Tapping it activates the waiting worker (reloading on `controllerchange`) or, for data only, reloads. A release that already controls the page (activated in another tab) restarts with a plain reload. Nothing is announced before the download is complete. Settings shows each step on its update status line (checking, latest, downloading, ready, failed, offline). See "Settings Screen" in `spec/spec.md`.
- **Scoped manual refresh.** The Settings refresh buttons (`refreshCachedState` in `js/nav.js`) reload the page; Refresh app/both clear the cached app first — see "Settings Screen" in `spec/spec.md`. A failed data download never clears anything.

### Batched Processing

- Roads are processed in batches of **500 features** with browser yield (`setTimeout(0)`) between batches to prevent UI freezing.

### Lazy Loading

- **Buildings** are fetched as soon as the environment file has loaded (not on the critical path of the first paint), with the renderer's first environment draw as a guard. A failed or non-ok fetch is retried after a back-off (30 s, doubling to 4 min) or at once when the browser fires `online`.

---

## Normalization Rules

### Trees

Primary source: `data/trees/index.json` with `chunks: [{ url, count, bounds }]`, then each chunk file as `{ trees: [...] }`.

Fallback source: `{ trees: [...], historicalNamedTreeEnrichment: {...} }`

Each tree record is kept as-is from source, with added computed fields:

```
tree.latitude  = Number(tree.location.wgs84.latitude)
tree.longitude = Number(tree.location.wgs84.longitude)
tree.point     = projectLonLat(longitude, latitude)
```

Filter: Discard any tree missing `tree.location.wgs84`, **and any tree whose coordinates do not
survive that conversion** — non-finite, or the `(0, 0)` that `Number(null)` produces. A handful of
Veteran Tree Register records carry no survey position at all (`latitude` and `longitude` both
`null`, gathered into `data/trees/chunk-lat0_lon0.json`); mapping them straight through put those
trees on Null Island as real entries in `state.trees` that every nearest/within-radius scan then
had to measure against. A tree with no coordinate cannot be shown on the map or walked to, so it
has nothing to contribute.

This also fixes `state.bounds`. `calculateBounds()` (js/app.js) spans every tree point, and
Epping Forest sits at Mercator y ≈ −60.36 … −60.65 while lat 0 projects to y = 0 — so ten junk
records stretched the world bounds to a vertical span of 60.65 instead of 0.29, **209× taller
than the forest**. Everything derived from those bounds was off with it: `fitToBounds()` and the
`state.fitScale`/`baseFitScale` it sets (used as the `minScale` floor in `fitToPoints`),
`pointInsideBounds()` behind `state.userInMapArea` (true for anyone between the equator and the
forest), and the background grid in `drawBase`. The mobile snapshot baselines for every screen
that draws the map moved as a result, and were regenerated on CI.

**Tree identity (`treeHashKey`, js/app.js).** Derived from `recordNumber` and nothing else — the
one field the register guarantees unique (verified: 24,906 records, 24,906 distinct
`recordNumber`s). It is what the `#tree=` deep link carries, what the Nearby list de-duplicates on
(`overviewDedupeKey` → `uniqueSortedOverviewEntries`) and what resolves a tapped list row back to a
tree (`findTreeByHashKey`). It previously preferred `tree.id`, which is the string `"0"` on all
6,504 untagged records, so every one of them hashed to the same key: the list collapsed them to a
single row (hiding every untagged tree closer than the one that survived the de-dupe) and tapping
that row opened whichever `"0"` tree happened to sit first in the dataset — a tree nowhere near the
user. Reported as "Tree 0 is listed as the closest tree when it's nowhere nearby". The key is **prefixed** (`r20306`) so it cannot be confused with the old one: record numbers and
tag numbers are separate numbering spaces that overlap (11383 is both a real tag and a real,
different, record), so an unprefixed key would leave every link ambiguous about which scheme it
was written in. `findTreeByHashKey` still accepts the old unprefixed id/tag-based keys for links
shared before the change, but only once no record-number key has matched, and never for a key that
was ambiguous under the old scheme (`"0"` matched 6,504 trees) — those resolve to nothing rather
than to an arbitrary one of them. A tree with no `recordNumber` at all (never true of the real
register, but possible for a future source) falls back to a positional key derived from its
coordinates.

**Tree display name (`treeDisplayName`/`treeTagLabel`, js/app.js).** `commonName`, else the tag
number, else "Veteran tree". A tag of `"0"` (or `0`, or empty) is the register's placeholder for
*untagged*, not a tag: it is treated as absent everywhere a tag is shown, so an untagged tree with
no recorded species is not called "0" and carries no `· #0` chip in the Nearby list, the cluster
detail rows or the tree detail table.

### Town trees (beta): public-realm and protected

`js/town-trees.js` shows the trees of Chingford, Woodford, Wanstead, Leytonstone, Walthamstow and Leyton that are not on the veteran register: **public-realm** trees (`kind: "ordinary"`) and **protected** trees (`kind: "protected"`, a tree preservation order record). They are held in `state.townTrees`, never in `state.trees`, so verification, coins, the veteran counts, walk checkpoints and search do not see them.

- **Data.** `data/town-trees/index.json` (`sources[]` with id, name, licence, attribution and url, plus `orderUrl` on the TPO source when every order record documents the same council page; `towns.<slug>.{ordinary, protected}`; `chunks[]` of `{key, count, file}`) and one `chunk-<key>.json` per cell (`trees[]` with `id`, `kind`, `lat`, `lon`, `attributes`, plus `species` on public-realm trees, `tpo` on protected ones and `sourceIds` only when more than one record was combined; otherwise the `id` is the source id). A protected tree never carries a species. Cell keys are `lat{floor(lat*100)}_lon{floor(lon*100)}`, as for the veteran chunks.
- **What is fetched.** Nothing at startup beyond what a screen needs. The veteran chunks are all loaded on boot; these are not. The Nearby scan (list and pins, only when the Trees chip or everything is shown) fetches every cell the walking radius plus 100 m touches, nearest first, and only when that ring reaches the box round those towns (their cells bound it, so no tree inside the ring is left out). Panning or zooming the map out fetches no further cell: the wider pin scan shows only the town trees already held. Totals (the excluded line, the Nearest and Related cards) are taken without these trees, so they never start a fetch. While the index is not yet held, only the latest ring and the latest town request wait for it. A town's Trees list fetches the cells overlapping the town's bounds (at most 60). The town About tab fetches the index alone for its counts. A `#towntree=<cell>~<id>` link fetches its cell before the route is applied; boot waits at most 1.5 s for it and then reveals the map. The link stays in the address while the cell is on its way or has failed, and the tree opens when the cell arrives if the reader has not gone elsewhere (opening something else, another screen, or the Nearby or Back button ends the wait). A cell that loads without the tree (or an index without the cell) is a stale link and is cleared. While the index is loading, a list with a request waiting on it says the trees are loading (with the Trees chip on, or in Everything). At most 4 files are in flight.
- **Species pictures.** The pictures only town trees use are not precached: each is saved in the data cache the first time it is shown, and offline a species picture never saved is answered with the plain tree picture (`data/icons/tree.png`). The veteran trees' pictures (including Field Maple) are precached.
- **Offline.** Only the town the reader is standing in is prefetched. Once, after the app has loaded (a 3 s delay after the load event) and as soon as a location fix puts the reader in one of those towns (however late the fix or the towns file arrives), the index and then that town's cells are fetched one at a time in the background. A visitor elsewhere downloads none. It is skipped when the browser reports data saver or a 2g or 3g connection; iPhones report no connection type, so they fetch. The fetch only stores the response (including on a first visit the service worker does not control yet); it never parses it into the map, and it never blocks startup. Every cell served is kept in the data cache and revalidated in the background sync, so areas already viewed work offline; an area never viewed shows no town trees.
- **Batching.** The first cell's trees join the list at once; while more are pending, later ones join at most about once a second (`TOWN_TREE_PUBLISH_MS`), and at once when the queue drains or a list's last wanted cell settles. A `#towntree=` link's tree does not wait. A town's Trees list tests each tree against the border once per town.
- **Failure.** A missing index (404) means no town trees. Any other failure is kept until the reader presses Retry or the browser comes back online, which retries every failed cell, so redraws do not ask again. A `#towntree=` link still on its way, or failed (its index or its cell), is said above the Nearby list whatever the filters and position: "Loading the tree from your link…", or "Couldn't load the tree from your link." with Retry.
- **Credit.** A record's sources are the index sources whose id contains the prefix of one of its `sourceIds` (`gla:`, `tpo:`).

### Named Tree Stories

Indexed by normalized name (lowercase, non-alphanumeric removed). Two sources feed the index:

1. The fallback tree file's `historicalNamedTreeEnrichment.namedTreeStories` array.
2. `data/named-trees.json` (`{ namedTrees: [...] }`), a small hand-curated file fetched alongside the trees. Each entry is keyed by the register `recordNumber` and carries the story (`name`, `alternateNames`, `historicalSignificance[]`, `sources[{title,url}]`, `verificationStatus`) plus the match fields (`matchStatus`, `matchedBy`, `confidence`). `applyNamedTreeRegistry` (js/inspector.js) sets `namedTreeMatches` on each loaded tree whose `recordNumber` matches, keeps any existing match of the same name, and returns the merged story index. A match from this file has no source coordinate, so the panel shows no "Distance to source" row.

The file is optional: a failed, offline, non-OK or malformed response yields no registry, trees load and open exactly as before, and no tree shows a story. The tree load waits for this fetch (2.5 s cap) so a `#tree=` deep link opens with its story. The file is in the service worker's `DATA_SHELL`, so stories work offline.

### OSM Landmarks

**Which places the importers keep.** Both `scripts/regenerate_local_landmarks.py` and `scripts/regenerate-local-landmarks.js` (and `scripts/filter_landmarks_by_forest_boundary.py`) keep a place within walking distance of the forest land. A historic place is also kept, at any distance, when it is inside a town border in `data/towns.json`. Historic means category `historic`, `memorial`, `monument`, `archaeological_site`, `ruins`, `castle`, `boundary_stone`, `roman_road`, `plaque`, `milestone` or `tomb`, or an attraction, museum or viewpoint whose `historic` value is one of those (it keeps its tourism category), or a structure with a `heritage` tag whose category comes from its `historic` tag. The Overpass query asks for historic, heritage and fountain objects across a box wide enough to cover every town. An unlisted `historic=yes` building, and a business or facility that is also historic (a pub, say), keep the distance rule. An id under `included` in `data/landmark-corrections.json` (reviewed, with source, date and reason) is also kept at any distance by all three scripts, provided the query returns it; `excluded` and `mergedDuplicates` take precedence. The historic-place rule is `scripts/historic_places.py`, mirrored in `scripts/historic-places.js`.

A fountain (`amenity=fountain` or `historic=fountain`) takes its `historic` value as category if that is a historic one, else `drinking_water` if it gives drinking water and has no `historic` tag, else `historic` labelled "Fountain"; splash pads are left out. A `shop` tag sets the category ahead of the others. A `tourism=artwork` with a historic category (a monument, say) takes the historic category. Both regeneration commands also: keep transport places within a 20-minute walk (other places 8), store the distance to the nearest forest edge, carry each place's researched `era` over from the split files (a correction's `era` wins), keep hand-added `manual/` places, and leave out every id in `data/landmark-corrections.json` under `mergedDuplicates` or `excluded` (reviewed and left out, with source, date and reason). The weekly change check (`scripts/osm_business_diff.py`) watches no historic places, so the town rule does not apply to it.


Source: GeoJSON FeatureCollections (7 category files merged).

Filter: Only `Point` geometry features.

Each feature is normalized to:

```
{
  ...feature.properties,
  categoryTags: buildOsmCategoryTags(feature.properties),
  latitude: Number(feature.geometry.coordinates[1]),
  longitude: Number(feature.geometry.coordinates[0]),
  point: projectLonLat(longitude, latitude)
}
```

`buildOsmCategoryTags` extracts tags from: `category`, `categoryLabel`, `amenity`, `shop`, `tourism`, `historic`, `railway`, `memorial`, `memorial:type` properties.

### Folklore Landmarks

Source: `{ locations: [...] }` from folklore JSON.

Filter: Discard generic/imprecise locations.

#### Blue Plaque coordinate quality

Coordinate accuracy is recorded per entry, not assumed from the presence of an address. Approximate street/town or postcode coordinates remain explicitly uncertain until checked against a location source. A matched OSM point is a mapped location, not a GPS survey. `npm run audit:plaques` reports uncertain coordinates and possible cross-source classification conflicts without changing identities.

A point must also agree with the street its address names. `scripts/lib/place-geo.js` parses the street from `address` (dropping house numbers, building names, postcodes and "formerly ..." alternatives), finds every segment of that name in `data/local-roads.geojson` and measures the distance in metres to the nearest. A comma part counts as a street when it ends in a street word (road, street, lane, end, approach and the like; the list is `STREET_SUFFIX`), or when a house number leads it, so a street with no street word ("28 Bushwood") is still read. The roads data names some streets with their district, so each candidate is first tried with every district word in the address after it ("High Road, Leytonstone E11" looks for "High Road Leytonstone", ignoring postcodes and district codes) and only then on its own, which stops a same-named street elsewhere being measured instead. `test/place-address-coordinates.test.js` (offline, in `npm test`) requires every addressed place to be within 50 m, or to be on `STREET_ALLOW_LIST` with a reason. An allow-listed place may not carry a precise label: `location_precision` of `mapped_plaque_point`, `gps_precise` or `geocoded_address`, or a `confidence` starting "high" that does not say the coordinate is approximate. Addresses whose street is not in the roads data are skipped, and the number skipped is capped so it cannot grow unnoticed. Two places with an address or a precise label within 3 m of each other (identical coordinates are the usual sign of a shared placeholder or postcode centroid) fail unless they share an address (two plaques on one building) or the pair is on `STACK_ALLOW_LIST` with a reason. Allow-list entries marked as waiting on another change are removed when that change lands.

The geocoding scripts (`scripts/geocode_plaques.js`, `scripts/geocode_plaques_pass2.js`) gather every candidate and pass them to `decideGeocodeCandidate` in the same module (covered by `test/geocode-candidate-decision.test.js`). A candidate is accepted only when it is within 50 m of the named street and within 25 m of a building footprint (`data/local-environment-buildings.geojson`), and accepted candidates must agree with each other. Otherwise the place keeps its existing coordinates and a record (candidates, distances, reasons) is written to the gitignored `out/geocode-review.json` for a person to settle. Neighbouring house numbers are not checked, because no offline source of them is committed. When the address street is not found in the roads data, an OpenPlaques or Nominatim point is not applied: it goes to the review list instead. The data test (`test/place-address-coordinates.test.js`) skips such entries but caps how many it skips.

#### Plaque classification and source reconciliation

Both landmark regeneration scripts retain `memorial`, `memorial:type`, and `colour`. A plaque subtype takes precedence over `historic=memorial`; `memorial=blue_plaque` and a plaque explicitly coloured blue use the blue-plaque icon. Colour alone does not turn a statue or other memorial into a plaque. The loader applies the same rules to older cached data that already contains these tags.

Reviewed local corrections live in `data/landmark-corrections.json`, keyed by OSM object ID, with corrected properties, an optional `coordinates` `[longitude, latitude]` override (with `coordinatesReason`) for points OSM places on the wrong building, source URL, verification date and reason. Both regeneration paths reapply them before writing output; corrections do not recreate features absent from the fetched source. A coordinates override must be a finite in-range `[longitude, latitude]` within 2 km of the OSM point it replaces; otherwise both paths keep the OSM point. Regeneration filters on the OSM position (an override never adds or drops a feature) but stores `distanceToForestBoundaryMetres` for the final overridden point, in metres to one decimal. The plaque audit (`node scripts/audit-plaques.js --check`) fails CI for missing linked/corrected objects, overwritten corrections, coordinate overrides the landmark data does not hold (to 1e-7 degrees) or contradictory linked classifications/coordinates.

Only reviewed explicit `osm_id` links combine curated plaques with OSM points. Linked curated records have stable `id` values. The combined place keeps the OSM ID/location and curated history, plaque classification and source links, independently of response order. An OSM point with no name takes the curated record's name. With either source unavailable, the available record remains usable. Curated IDs remain aliases for previously shared place links, including when the curated source is unavailable: reviewed corrections also persist the aliases in the OSM data. Business slug metadata can be resolved through these aliases. Co-located plaques, buildings and namesakes remain separate unless explicitly linked. A curated record that sets `keeps_category: true` adds its history to the OSM place without renaming it: the combined place keeps the OSM `category` and `categoryLabel` (All Saints' Woodford Wells stays a place of worship, the Churchill statue a memorial). No new runtime request is needed; links travel with the existing cached datasets.

Each item is normalized to:

```
{
  id: item.id || "folklore-{index}",
  name: item.name || "Folklore location",
  category: classifyFolkloreCategory(item),
  categoryTags: buildFolkloreCategoryTags(item),
  linkedOsmId: item.osm_id || null,
  folkloreCategory,
  folkloreTopics: classifyFolkloreTopics(item),
  categoryLabel: "Folklore" | "History" | "Plaque",   // legend / history / plaque; no "Folklore ·" prefix on history
  type, area, confidence, address,
  latitude, longitude,
  point: projectLonLat(longitude, latitude),
  folkloreSummary,
  sourceLinks: [{ url, title }],   // title = link_titles[url] or null
  externalLinks: [{ url, title }], // same shape; never repeats a sourceLinks URL
  source: "Folklore dataset",
  dataSource: "folklore"
}
```

#### Folklore link titles

Each link on a folklore place is shown as the linked page's title, not its address. The dataset carries a top-level `link_titles` object (URL to page title), filled at data time by `node scripts/fetch-link-titles.js`: English Wikipedia article URLs get "Article name - Wikipedia" from the URL, other pages have their `<title>` (or `og:title`) fetched, and `--import <file.json>` merges a reviewed URL-to-title map (`--no-fetch` skips the network). Titles are cleaned (entities decoded, whitespace collapsed, and, in an all-caps title, words of 4+ letters become Title case, 1-3 letter words stay upper case except a/an/and/at/by/for/in/of/on/or/the/to which are lowercased, the first word and the first word after a colon or dash are capitalised, words with digits are untouched, and apostrophes stay inside a word); empty titles and bot or error pages are left out, and entries for URLs no longer referenced are dropped. The loader builds `sourceLinks` (from `source_links` or `sources`) and `externalLinks` (from `external_links[].url`) as `{ url, title }`, ignoring the old machine-made `title`, removing repeats, and dropping from `externalLinks` any URL already in `sourceLinks`, so a page is listed once per place. No runtime fetch happens.

Folklore topic classification detects: `blue_plaque`, `film_tv`, `ww2`, `royal`, `social_history` from text content.

### Events

Source: `{ events: [{ id, name, description, lat, lon, startsAt, endsAt, sourceUrl }] }`.

The file is generated, not hand-edited: `scripts/generate-map-events.js` copies each dated entry of
`data/forest-events.json` that has real coordinates, is not marked unlocated and is dated today (UK
date) or later. An entry may carry an optional `endDate` (YYYY-MM-DD, the inclusive last day of a
multi-day event); it is kept while `endDate` (or `date` when there is none) is today or later, so a
multi-day event stays on the map after its first day. An `endDate` that is malformed or earlier than
`date` is ignored (single-day). `startsAt` is the entry's date and `startTime` in London time, or London
midnight when there is no time; `endsAt` is one hour later for a single-day timed entry, otherwise the
London midnight after the last day (`endDate`, or `date` for an all-day entry). Both are ISO strings in UTC, and `sourceUrl` is the entry's first source. A malformed or impossible
`endDate` (for example `soon` or `2026-13-45`) is ignored everywhere (map generation, geocoding, the
calendar feed and the weekly report) and the entry is single-day. The weekly report treats an
in-progress multi-day event as this week. Unlocated entries stay off the map and appear in the list and
calendar feed only. The app's own normalising and 7-day window below still apply at runtime.

Each item is normalized via `normalizeEventLocations(data, nowMs)` (`js/normalize.js`) to:

```
{
  id: item.id || "event-{index}",
  name: item.name || "Forest event",
  description, startsAt, endsAt, sourceUrl,
  category: "event",
  categoryTags: ["event"],
  categoryLabel: "Event",
  latitude, longitude,
  point: projectLonLat(longitude, latitude),
  dataSource: "event",
}
```

Filter: Discard any item with no finite coordinates, and any event that is already over.
`eventTimeWindow(event)` treats a missing `endsAt` as `startsAt + 24h`; `isEventPast` drops
anything whose window has already closed (including one with no parseable `startsAt` at all).
This is the app's second line of defence against shipping stale events to a client — the first
is `scripts/prune_past_events.js`, which prunes the same expired rows out of the committed
`data/events.json` itself before it is ever served, so the file a client downloads stays small.

`isEventTooFarAhead` additionally drops anything not yet within `EVENT_SHOW_AHEAD_MS` (7 days) of
its `startsAt` — a display-only cap on the map, independent of the two filters above and never
applied to the source file itself (an event already live is exempt, however long ago it started).

#### Calendar feed

`/calendar.ics` serves upcoming forest events as an iCalendar feed that a calendar app can subscribe
to (for example Google Calendar, "From URL"). It is built by `netlify/functions/calendar.js` from
`data/forest-events.json` (`entries`) using `netlify/functions/lib/calendar-feed.js`. It is separate
from the map's events (`data/events.json`) and does not use the map's visibility rules.

- **Which entries:** only those with a `date` (YYYY-MM-DD) that is today or later by the UK calendar
  date (Europe/London), or whose optional `endDate` (inclusive last day, ignored when malformed or
  before `date`) is today or later. Entries with no date (such as recurring ones) and past-dated entries are left
  out. There is no coordinate requirement and no look-ahead window.
- **Times:** `startTime` (HH:MM) is UK local time, converted to UTC for both GMT and BST, and emitted as
  `DTSTART`/`DTEND` with `Z`. Entries have no end time, so a timed event lasts one hour. An entry with
  no `startTime` is all-day: `DTSTART;VALUE=DATE` that day and `DTEND;VALUE=DATE` the day after its last
  day. A multi-day timed entry ends at London midnight after its `endDate`.
- **Each `VEVENT`:** `UID` (`<id>@eppingforestfinds.uk`), `DTSTAMP` (now, UTC), `SUMMARY` (title),
  `DESCRIPTION` (body, then each source's label and URL, one per line), `URL` (first source),
  `LOCATION` (place) and `GEO` (`lat;lon`) only when the entry has both.
- **Format:** CRLF line endings, TEXT escaping, lines folded at 75 octets without splitting a
  multibyte character. The response is cached for an hour.
- The feed is outside the alpha gate: it carries only what is in the committed data file.

### Combined Landmarks

`state.landmarks = [...osmLandmarks, ...folkloreLandmarks, ...eventLandmarks]`

All three share the same interface fields: `name`, `latitude`, `longitude`, `point`, `categoryTags`.

### Paths

Source: GeoJSON FeatureCollection.

Each feature is normalized via `toPathFeature()`:

```
{
  name: tags.name || tags.ref || null,
  ref: tags.ref || null,
  key: computed hash,
  pathType: "bridleway" | "byway" | "permissive" | "waymarked_trail" | "trail",
  highway, foot, horse, access,
  segments: Array<Array<{x, y}>>,  // projected line segments
  bbox: { minX, minY, maxX, maxY },
  totalLength: number,
  point: anchor point (projected),
  latitude, longitude
}
```

Filter: Discard features with no valid geometry or no segments with ≥2 points.

Path type classification priority:
1. `bridleway` — highway=bridleway, designation includes "bridleway", or horse=designated
2. `byway` — designation includes "byway" or highway=byway
3. `permissive` — access/foot/horse = permissive
4. `waymarked_trail` — has osmcSymbol or trailVisibility tags
5. `trail` — default

### Roads

Source: GeoJSON FeatureCollection.

Each feature is normalized via `toRoadFeature()` (same segment/bbox pattern as paths).

The file is shipped trimmed to keep the first-load download and parse small: null-valued properties are omitted (the normalizers read every property with an `|| null` fallback, so absent and null behave the same) and coordinates are rounded to 6 dp (about 11 cm). Feature order, ids and every non-null property are unchanged, so draw order and routing are unchanged. The trim lives in `line_feature` (`scripts/environment_data.py`, applied by `regenerate_local_roads.py` and `regenerate_local_paths.py`) and `trimLineFeature` (`scripts/geojson-format.js`, applied by `regenerate-local-paths.js`), so a regeneration keeps it; `python3 scripts/environment_data.py --lines <file>…` trims an existing file in place. `data/local-paths.geojson` has the same shape.

Processing: Batched in groups of 500 with browser yield between batches.

### Environment

Source: GeoJSON FeatureCollection.

Filter: Features must have both `geometry` and `properties` present.

Stored as raw GeoJSON features (no further normalization at fetch time).

### Feature Layers (Forest/Buffer boundaries)

```
[
  { key: "forest", label: "Epping Forest land", url: "data/epping-forest-land.geojson", data: <GeoJSON> },
  { key: "buffer", label: "Buffer land", url: "data/epping-buffer-land.geojson", data: <GeoJSON> }
]
```

### Cows & Pastures

Source: Nofence API response (via same-origin proxy).

Normalized via `normalizeCowApiData(payload)` into:
- `cows`: Array of cow objects with `latitude`, `longitude`, `point`, `type` and `serialNo` (often absent from the live feed, so nothing may depend on it: see "Cow Details" in `spec-data-rendering.md`), etc.
- `pastures`: Array of pasture polygon definitions.

Cow names are deterministic per collar ID (`js/cow-names.js`): the same `serialNo` always resolves
to the same human-friendly name on every device and after every refresh. The display name is a
presentation field; `serialNo` remains the technical identity and is retained in the cached data.

Caching:
- Persisted to `localStorage` under key `forest-finds-cow-data-v1`
- On boot (localhost mode): attempt to restore from cache before live fetch
- Live refresh every 5 minutes via `scheduleCowRefresh()`

### Buildings (Lazy)

Source: `data/local-environment-buildings.geojson`

Fetched right after the environment file finishes loading (`loadBuildingsIfNeeded()` in `js/loader.js`, also called by `drawEnvironment`), so buildings arrive just after the environment layer. A network error or non-ok HTTP status leaves `buildingsLoaded` false and sets `state.buildingsRetryAt` (30 s, doubling per consecutive failure up to 4 minutes); calls before then return early, so an offline session never refetches per frame, and the window `online` event retries immediately. Stored as raw GeoJSON features. This is the only place buildings are stored: `data/local-environment.geojson` carries no building features, so the first-load download and parse stay small. The buildings file is in the service worker's `DATA_SHELL`, so buildings are available offline as soon as the data is cached.

The environment file (`scripts/regenerate_local_environment.py`, shape in `scripts/environment_data.py`) omits null-valued properties and rounds coordinates to 6 dp (about 11 cm); buildings keep 5 dp and only `height` and `building:levels`.

### Routing Graph (Lazy, Derived)

Not fetched -- built in-memory from `state.roads`/`state.paths` (already loaded and normalized) by `ensureRoutingGraph()`, the same lazy-guarded shape as the buildings loader above (`state.routingGraphReady`/`state.routingGraphBuilding` mirror `buildingsLoaded`/`buildingsLoading`). Triggered from the rendering layer (`drawSelectedRoute` in `js/renderer.js`) the first time a real selection needs it, so a session that never selects a specific tree/landmark never builds it. Built via `buildRoutingGraphAsync` (`js/routing.js`), which processes roads+paths in 500-feature batches yielding to the main thread between them (matching `loadMapData`'s own road-processing batch size), so the ~120k-node regional graph never blocks a frame. What is worked out from the whole of it once every way is in (which parts are joined up, and the squares its edges begin in) goes in pieces of 6,000 points in the same way: all at once it would hold a phone up for 150 ms, just when a place has been opened. Used only for the selected/highlighted target's route line, and the routed distance/walk-time figure derived from it -- see "Route Lines" and "Selected Detail Content" in spec-data-rendering.md. Once the graph finishes building, `ensureRoutingGraph()` also calls `updateSelectedDetailFields()` directly (not just `requestDraw()`), so a distance/walk-time chip already on screen corrects itself immediately rather than waiting for the next GPS fix. The build yields to the main thread only when it has held it for 24 ms (`ROUTING_SLICE_MS`, `js/routing.js`): a yield waits behind the frame being drawn, so one for every piece left the walking route seconds late over the 3D map.

---

## Loading Progress Callback

The data-fetching layer reports progress via:

```
setLoadStep(key: string, status: "pending"|"loading"|"done"|"error", count?: number)
```

Steps and their count meanings:
- `trees` — number of valid tree records
- `places` — final combined landmark count (OSM + folklore + events)
- `paths` — number of path features
- `roads` — number of road features
- `environment` — number of environment features
- `forest` — total features across boundary layers
- `cows` — number of cow locations

---

## Output: AppData Interface

The data-fetching step produces the following populated state, which is the **contract** consumed by the rendering layer:

```typescript
interface AppData {
  trees: Tree[];
  namedTreeStoriesByName: Map<string, NamedTreeStory>;
  landmarks: Landmark[];           // OSM + folklore + events combined
  paths: PathFeature[];
  roads: RoadFeature[];
  environmentFeatures: GeoJSONFeature[];
  buildingFeatures: GeoJSONFeature[];  // lazy-loaded
  layers: FeatureLayer[];              // forest + buffer boundaries
  cows: Cow[];
  cowPastures: Pasture[];
  cowLastUpdatedAt: number | null;
  bounds: Bounds | null;               // calculated from all data
}

interface Tree {
  // All original register fields preserved
  latitude: number;
  longitude: number;
  point: { x: number; y: number };
  location: { wgs84: { latitude: string; longitude: string } };
  // IDs, taxonomy, status, girth, metadata, comments, grid refs...
}

interface NamedTreeStory {
  name: string;
  // folklore/historical notes, match metadata, source links
}

interface Landmark {
  name: string;
  category?: string;
  categoryTags: string[];
  categoryLabel?: string;
  latitude: number;
  longitude: number;
  point: { x: number; y: number };
  // OSM-sourced fields: amenity, shop, tourism, historic, railway, address, etc.
  // Folklore-sourced fields: folkloreCategory, folkloreTopics, folkloreSummary, sourceLinks, externalLinks, dataSource
}

interface PathFeature {
  name: string | null;
  ref: string | null;
  key: string;
  pathType: "bridleway" | "byway" | "permissive" | "waymarked_trail" | "trail";
  highway: string | null;
  foot: string | null;
  horse: string | null;
  access: string | null;
  segments: Array<Array<{ x: number; y: number }>>;
  bbox: { minX: number; minY: number; maxX: number; maxY: number };
  totalLength: number;
  point?: { x: number; y: number };
  latitude?: number;
  longitude?: number;
}

interface RoadFeature {
  name: string | null;
  ref: string | null;
  key: string;
  highway: string;
  segments: Array<Array<{ x: number; y: number }>>;
  bbox: { minX: number; minY: number; maxX: number; maxY: number };
  totalLength: number;
}

interface FeatureLayer {
  key: string;        // "forest" | "buffer"
  label: string;
  url: string;
  data: GeoJSON.FeatureCollection;
}

interface Cow {
  serialNo: string;
  displayName: string;
  type: string;
  latitude: number;
  longitude: number;
  point: { x: number; y: number };
  lastUpdated?: string;
}

interface Pasture {
  // Polygon coordinates for pasture boundaries
  coordinates: number[][][];
}

interface Bounds {
  minLat: number;
  maxLat: number;
  minLon: number;
  maxLon: number;
}
```

---

## Error Handling

- Each dataset loads independently; one failure does not block others.
- Failed datasets populate with empty arrays/collections.
- Invalid JSON shapes are treated as empty optional layers rather than being allowed to throw during
  normalisation or rendering.
- The overall boot only throws if a catastrophic error occurs outside individual fetches.
- Static reads and lazy buildings have abort timeouts to prevent an unresponsive connection from
  holding the app indefinitely; roads retain their longer 90s/120s retry timeouts because they are
  the largest boot-time file.
- Cow fetch has a timeout (7s) with graceful degradation to cached data.

---

## Constants

```javascript
const COW_REFRESH_MS = 5 * 60 * 1000;           // 5 minutes
const COW_DATA_CACHE_KEY = "forest-finds-cow-data-v1";
const DEFAULT_COW_CENTER = { longitude: 0.06371428, latitude: 51.65602252 };
const ROAD_BATCH_SIZE = 500;
const ROAD_TIMEOUT_MS = 8000;
const COW_TIMEOUT_MS = 7000;
```
