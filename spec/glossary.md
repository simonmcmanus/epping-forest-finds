## UI Structure

**Modal / Inspector**
The panel that sits above the map. Called "modal" in user-facing language and "inspector" in code. Contains the nearby list, filter controls, and selected-item detail views.

**Map view**
The map canvas in the background, visible in the area not covered by the inspector.

**Navigation buttons**
The icon buttons in the nav bar, a fixed bottom tab bar separate from the Modal/Inspector (above it as its own card on desktop, pinned to the bottom of the screen on mobile) — in left-to-right order: Explore, Search, Settings, Community (Feedback while Community is off). The active button is highlighted gold. With Community on, the Community button shows the signed-in person's picture in place of its icon, and a gold **points total** pill with a coin floats above that button, centred over it (see "Nav avatar and points total" in `spec-community.md`). Map setup is not part of this row — it is reached from **Settings → Map setup** (see "Map Setup" in `spec-data-rendering.md`).

**Filter rail**
The strip of seven round group icons at the top of every Nearby view, with a scrolling row of subcategory chips for the open group. Tapping an icon opens its row (tap again to close); the chips save the filter set; it is one icon row ending in the fold chevron, with no meta row, group switch or Everything link (owner feedback: the expanded area felt too busy) (see "Nearby filter rail" in `spec-data-rendering.md`).

---

## Inspector Modes

**Nearby mode / Overview mode**
The default inspector state: shows the nearest items list and filter controls. "Nearby mode" is the user-facing term; "overview mode" is the code term (`isOverviewScreenActive()`).

**Selected-detail mode**
Inspector state when a specific tree, landmark, cow, path, street, or railway is selected. Shows full item detail; the Nearby rail is not shown.

**Search screen**
Inspector state when the search magnifier is open (`state.searchScreenOpen = true`). A query field over the whole dataset — trees by species or tag, places, roads, trails, water, railway lines and cows, plus towns and (with the walks beta) walks by name, each walk shown as the standard walk card the walks list uses (`walkCardTileHtml()`, map preview, title, summary and chips, sized to the results box with no horizontal overflow), and opening that walk — listing matches as Nearby-style rows that open the location when chosen (`openSearchScreen()`, `searchMapFeatures()`, `openSearchResult()`). One of the four secondary screens; shares `secondaryScreenActive()` navigation behaviour with Filter, Settings and Feedback.

**Map setup**
The dialog opened by the **Map setup** row in Settings, or by the route `/nearby/filter`: one row per place category group with a switch, the group's types behind an expander, and **Done**. It is a modal over Nearby or Settings (whichever it was opened from), not a secondary inspector screen. It starts from the saved filters, stages chip changes locally, and applies them on Done (disabled while nothing is selected); the top-right close button, backdrop, Escape and browser Back close it while preserving staged edits, except that an empty selection is discarded and the saved set kept. GPS updates and cow refreshes do not close it.

**Minimized mode**
Inspector collapsed to a header strip only. Auto-reposition is paused; user can pan and zoom freely. Tapping the header restores the previous mode.

**Navigation mode**
When a user has selected a location and is being shown directions to it. A route line is drawn and the compass arrow appears in the inspector title row.

**Expanded cluster**
Nearby mode after tapping a multi-item cluster pin (`state.clusterExpanded` set to the tapped group). Not a separate screen — the inspector still reads "Nearby" — but the walking-radius ring moves to cover the group and both the map and the Nearby list narrow to exactly that group's own members, not a fresh within-radius scan (see "Cluster tap interaction", spec-data-rendering.md). Tapping a member opens full selected-detail, and Back from it returns to the same expanded group; tapping open map ground, dragging/zooming the map, or going back past the tap clears `state.clusterExpanded` and returns to plain nearby mode.

**Hidden cluster member**
Another member of the expanded group a selected place was picked from. It is not drawn or tappable while that place is selected (`state.selectionCluster` only records the group so Back and the camera work); the group returns with Back.

**Feedback / Report screen**
One of the four secondary screens (alongside Search, Filter and Settings). "Feedback" is the user-facing nav button label; "report" is the code term (`state.selected?.type === "report"`, `openReportModal()`, the Report form). Shares `secondaryScreenActive()` navigation behaviour with Search, Filter and Settings.

---

## Map Modes

**North-up mode**
Default map orientation: north is always toward the top of the screen.

**Heading-up mode**
Compass-driven map orientation: the direction the device is facing is always toward the top of the screen. The map rotates in real-time as the user turns. Active in both navigation mode (selected target) and nearby mode (when location and compass are available).

**Foraging mode**
Zoom behaviour when Map setup is closed: the viewport anchors to the nearest 3–5 active trees, giving a tight in-forest view where individual tree positions are distinguishable. Falls back to nearest items of any active type if trees are filtered off.

**Survey mode**
Zoom behaviour of the Filters screen fit (and Search's recentre and Community; Settings and Feedback frame the ring alone): the camera frames the walking-radius ring *plus* the nearest single match of each active filter, however far outside the ring that is (`nearestSelectedFilterPoints()`), and the map highlights those same out-of-ring matches alongside the ring's own contents. Allows the user to see how far away transport, food, or other points of interest are without leaving the screen. Everything else highlighted is the in-radius set the Nearby screen shows, so resizing the radius from these screens changes what is on the map. Snaps back to foraging zoom on close.

**Tilt mode / Full 3D**
Map orientation where the ground is projected in perspective per point as it is drawn. `tiltActive()` covers the gentle tilt (up to 70°, reached at a phone pitch of 66°, easing in from flat and into the cap as one S-curve), with a real location and device pitch beyond `TILT_BETA_THRESHOLD` (12°). Full 3D (up to 75°) is not offered to users: `FULL_3D_ENABLED` keeps it off. Gentle tilt keeps surrounding pins visible at full size. In full 3D, pins and route/road lines behind the user’s heading shrink or are culled entirely — see "Full 3D — hiding what’s behind" in spec-data-rendering.md. A hidden developer `?tilt=` parameter (`state.tiltTuning`, clamped, off by default; see "3D tilt mode" in spec.md) overrides the tilt feel constants for tuning. `tiltBetaSmoothed` tracks phone pitch through a critically damped spring (`tiltBetaVelocity` is its speed), so the tilt eases its speed in and out; the nearby zoom follows that pitch in small steps rather than holding and stepping; `tiltInfluence()` controls full-3D pin collapse and follows the same eased pitch curve as the camera angle, so pins hold near full size while the view is still almost level.

---

## Data & Features

**Veteran tree**
A tree in the Epping Forest Veteran Tree Register. Displayed as a teardrop pin with a species leaf icon on the map.

**Notable trees**
A town's veteran, public-realm and protected trees counted together on its About tab. Each tree keeps its own kind on the map and on its page.

**Public-realm tree**
A tree from a published public-realm tree list, not on the veteran register. It says nothing about ownership or access.

**Protected tree (TPO)**
A tree with a tree preservation order record in the source data. The source is not a definitive register.

**Landmark**
A point of interest from OpenStreetMap or the folklore dataset. Includes pubs, cafés, bus stops, historic sites, blue plaques, etc.

**Cow**
A live animal position from the Nofence open data API. Refreshed every 5 minutes.

**Town**
One of the v1 places in `data/towns.json` (a border, a centre, an icon). The app's town context is the path `/places/<slug>/walks/`; a place belongs to the first town whose border holds it. See "Town sheet and Walks" in spec-data-rendering.md.

**Walk**
A hand-edited route of stops in `data/walks.json`, starting in one town. A walk and a quest are one thing: it earns coins and a badge when completed. Listed behind the Walks chip of the "Events & walks" rail group. A **tree stop** is a stop that is one veteran register tree, seen by its tag number; verifying it pays one coin.

**Trail sign**
A physical sign at a walk's start carrying a QR code for `/sign/<walk id>`, which redirects to `/walks/<id>?from=sign`. See "Arriving from a trail sign" in spec.md.

**App Clip**
The small iOS app a trail sign's code can open without installing the full app (`native/ios/App/Clip/`). See "App Clip" in spec-native.md.

**Walk progress**
Which stops of a walk this device has reached, kept only on the device (`ff-walk-progress-v1`); shown on a walk card as "Not started", a ring such as 1/4, or Done.

**Walking radius**
The configurable distance (in minutes of walking time) used to filter nearby items in the overview list. Shown as a dashed circle on the map, except in the ahead view, where it still sets how far the list and the map's choice look. Configurable via a continuous Settings slider (its floor–60 min; half-minute steps, quarter-minute below a minute; default 5 min). On the Nearby screen's ring view it can also be pinch-resized continuously and directly on the map, and on a laptop by the scroll wheel or a trackpad pinch (see "Wheel and trackpad resize the ring" in spec-data-rendering.md). Neither control lets the radius shrink below the distance to the nearest real item — but that floor follows finds closer than a minute's walk down to 15 seconds (~21 m), so a find underfoot can be zoomed right in on. Sub-minute radii are shown in seconds ("15 sec"). See "Walking-radius floor" and "Automatic grow-back" in spec-data-rendering.md.

**Ahead view**
What the plain Nearby map shows in the forest while the compass is live and the phone is held up (entered above 25 degrees of pitch, left below 15): up to five of the nearest finds in front of where the phone points, as close in as they allow, with the blue dot low on the visible map (`aheadViewActive()`, `js/nearby-ahead.js`). No ring and no big clusters; a pinch, wheel or drag is a free pan and leaves the walking radius alone. The ring view remains without a compass, around a browsed spot and on the secondary screens.

**Behind hint**
The small pill over the ahead view (the Nearby map while the phone is held up with a live compass) that says something within 20 m is not on the map: "Common Beech 15m behind you", "to your left" or "to your right", with an arrow that turns to it (`#aheadHint`, `js/ahead-hint.js`). Tapping it opens that place.

**Filter nudge**
The row below the first two results of the Nearby list when the filters hide something a lot closer than anything they list: "Your filters are hiding something 20m away." with Show everything (`filterNudgeRowHtml`, `js/ahead-hint.js`). It stands in for the excluded line at the foot.

**Out of radius / radius fallback**
When no items of a given type exist within the walking radius, the nearest item of that type is shown in the list with an out-of-radius style, under a label that names the walking radius ("Outside the 10 min walk") so the greyed rows read as deliberate. When every row is a fallback, a notice also explains no results were found within the selected walking time.

**Free pan / pan reach**
The state of the Nearby map, a selected place's map, or the map behind the Search, Settings and Community panels, after the user has dragged it (`state.freePan`): it stays where it was left, passive camera follow stands down and the "Recentre map" button is shown ("Back to route" on a selected place). Once it settles, its pins are scanned around what is on screen (`state.panReach`, up to `PAN_REACH_MAX_METRES`) rather than only inside the walking radius; the ring and the list are unchanged (a selected place keeps its own marks and route, which travel with the map, and nothing is scanned). On a tilted view the scan covers the farthest drawn ground on screen (towards the horizon) with no cap; the zoom-out floor does not depend on the tilt, so a tilted map zooms out as far as a flat one. Changing the tilt after a pan has settled rescans the reach once the tilt has stopped moving, and a corner with no ground (looking at the sky) is skipped rather than dropping the scan to the fallback.

**Browse anchor / nearby anchor**
A map point (`state.nearbyAnchor`) the user has tapped on open map ground, previewing that spot's nearby items and radius without moving the real GPS "You" dot. Any open-ground tap sets it, at any distance, from any screen that draws the walking-radius ring — Nearby, Map setup, Settings and Report alike. Cleared via the "Use my location" control in `#nearbyAnchorBar`, which is inspector chrome and so stays reachable from all four. Code term: `nearbyOrigin()` resolves to this when set, otherwise the real location.

**Coins**
What a person earns for checking trees and places, themed as Dick Turpin's hidden loot and other stashes in the forest (internally still `points`). The name and the one coin image (gold, oak leaf and acorn, PNGs in `data/icons/coin/`) are defined only in `js/points-currency.js`; see `spec-community.md`.

**Badge moment**
The one-time card that celebrates a newly earned community badge or a newly reached rank, with a confetti burst and a Keep exploring button (no Share). Shown once per badge or rank on the device that earned it; see "New badge and rank-up moments" in `spec-community.md`.

---

## Map Elements

**Route line**
A dashed line from the user's position to a navigation target. Orange in selected-detail mode; category-coloured in nearby mode. In selected-detail mode the line follows the mapped road/path network when a walkable route can be found (see "Route Lines" in spec-data-rendering.md), falling back to a straight line when it can't; nearby-mode lines are always straight.

**Walking radius ring**
The dashed circle drawn on the map centred on the user, showing the walking radius boundary. Not drawn in the ahead view.

**Radar cone**
The directional indicator around the user location puck. Points in the direction the device is facing, using a soft blue fade, three curved range bands and a quiet centreline. The outer edge represents roughly 80 metres in front of the user at the current zoom level.

**Kind (cluster kind)**
One of eight coarse groups of places (tree, food, shop, transport, history, nature, community, other) a cluster is made of: each cell has one cluster per kind, and a cluster reads as a kind when at least 90% of it is that kind (its tap opens all of its members, up to 10% of other kinds), otherwise it is "mixed" (see "Clustering", spec-data-rendering.md).

**Footprint layer**
The single offscreen layer all cluster footprints are painted on at one capped alpha, so overlapping kinds are never darker than one footprint; each footprint is a very faint kind-tinted fill with no outline; the opened cluster alone has a stronger fill and a hairline outline on its own hull only (never along a cut edge).

**Cluster**
Nearby pins of any category whose painted pointers overlap (by more than 2 CSS px, transitively), grouped into one compact pin anchored at a member's own point (a seed the group already had, else a member on the visible map, else the densest), with a footprint beneath it covering every member. A pointer is never hidden: it is its own pin or inside a cluster. Shows a count chip when more than one item. A dense patch is shown as a grid of clusters each about one pin wide, sized by the zoom (zoomed out few and large, zooming in subdivides them down to lone pins); no cluster face or lone pin is ever under another, and there is no member-count limit. A cluster wholly outside the walking ring is drawn at full strength, like one straddling it. Tapping expands to exactly that group's members.

**Plaque collection**
A set of plaques (Loughton, Epping, or the whole Forest) the walker completes by Community-verifying each one; completing one earns a badge card. See "Plaque collections and cleared patches" in `spec-community.md`.

**Patch cleared**
The smaller card shown when a tree verified from nearby completes every tree within 200 m (at least five). Not a badge.

**Cluster badge**
The small count label (e.g. "4", "999" or "12k+": exact to 999, then thousands) drawn in the top-right of a cluster pin.

**Nearest area**
The walking-radius ring on the Nearby screen, and everything inside it — the nearby list and the highlighted locations. On the Nearby screen a tap beyond it on open ground, a street, or a trail, water or environment hit moves the nearest area to the tapped spot (`isOutsideNearestArea`), but a tap on a location pin beyond it selects that pin and opens its detail without moving the area to the tapped spot (selecting clears any browse anchor, as for in-ring pins); path, water and environment hits beyond it also select when far from the forest (every location is selectable there) or when the hit is a pan-reach pin the visitor has panned to.

**Open ground**
Any map tap that resolves to neither a highlighted location nor a street. Background polygons (forest, nature designations, water bodies) are not hit-tested, so a tap inside the forest counts as open ground. An open-ground tap moves the browse anchor rather than selecting anything.

**Off-ring user pointer (retired)**
A former ground-plane triangle and `You · {distance}` label drawn on the walking-radius ring's edge while browsing had taken the "You" dot off screen. It was removed along with `drawUserDirectionFromAnchor` and `hitUserDirectionPointer`; the current design uses the real location puck, the user cone and the persistent "Use my location" control instead.

**User cone**
The wedge drawn from the "You" dot out to the walking-radius ring while browsing a spot the user is standing outside of (`nearbyUserCone`). Its edges are the tangents from the user to the ring, so it lands exactly on the circle. Shaded as a third tier of the walking-radius wash — the circle clear, the cone lightly dimmed, everything else fully dimmed — so where you are and what the circle is around read as one shape. Not the same thing as the **Radar cone** above, which is the small facing-direction indicator on the dot itself.

**Browse-origin slide**
The animation between two Nearby origins (`state.nearbyOriginTransition`): the origin is interpolated over ~520ms while the camera keeps it pinned at the focus, so the walking-radius circle holds still on screen and the map moves behind it. Rendering follows the interpolated origin; the nearby list and hit testing use the destination immediately.

**Camera origin** (`cameraOriginPoint()`)
The single world point the camera anchors at its focus — and therefore the point the scale fit measures from, the heading-up rotation pivots about, and the 3D perspective projects around. The real GPS fix while navigating to a selected destination; `nearbyOrigin()` otherwise, so a browse anchor moves framing, fit and perspective together.

**Street navigation target**
The pseudo-item (`roadNavTarget`) a selected street navigates to: the point on that street's own geometry nearest the user when it was selected. A street has no single position of its own, so this is what the compass arrow, route line, and camera fit aim at.

---

## Technical

**AppData**
The data interface produced by the fetching layer and consumed by the renderer. Contains trees, landmarks, paths, roads, environment features, forest boundaries, cows, and pastures.

**Service worker**
The background script (`sw.js`) that pre-caches the app shell and offline datasets so the app works without a network connection. Uses two separate caches as of 2026-09-04: `forest-finds-app-vN` for app code (HTML, CSS, JS) and `forest-finds-data-vN` for data (GeoJSON, tree chunks, icons). The version numbers live in their own `js/app-cache-version.js` and `js/data-cache-version.js` markers. After a merge to `main`, `cache-version-bump.yml` increments just the marker(s) affected by the merged paths, so app and data work never conflict in `sw.js`. This split means weekly data updates dont force re-downloads of the entire app. Loopback development does not register the worker; tunnelled development and explicit browser-test opt-ins can use `self.__DEV__`, injected into the served `sw.js` response by the local dev server, to switch both fetch handlers to network-first — see the **Local dev flag** entry below.

**Local dev flag** (`self.__DEV__`)
A flag `server.js` inserts into the `sw.js` response it serves (via `injectDevFlag()`), never present in the file on disk or in the production build Netlify serves untouched. It is used by tunnelled development and explicit browser-test opt-ins; ordinary loopback development does not register a worker. `sw.js` reads it into `IS_DEV` (also true on a Netlify `deploy-preview-*` host) and, when true, fetches everything from the network first (cache as an offline-only fallback) instead of the production cache-first strategy. The imported cache-version markers also read the flag and prefix both cache names with `dev-` (e.g. `forest-finds-app-dev-v1`), so the About screen's app-version display and any bug report's `appVersion` read as local rather than a stuck release number.

**Hash / deep link**
The URL fragment (`#...`) that names the screen the app is on — a selection, or Map setup / Settings / Report. It is navigation state, not a label: the router (`js/router.js`) pushes a history entry per screen change and applies whatever the URL says on `popstate` / `hashchange`, so back and forward retrace the trail and a shared link opens the screen it names. See spec.md § "URL hash / navigation state".

**Route**
The canonical hash payload for a screen, without the leading `#`: `""` (Nearby), `"filters"`, `"settings"`, `"report"`, or `"<kind>=<key>"` for a selection. `currentScreenRoute()` writes one from state and `applyRoute()` reads one back into state.

---

## Admin & Tracking

**Blob store / tracking store**
The Netlify Blobs store holding tracking events for one deploy context, named `tracking` (production) or `tracking-<branch>` (deploy preview / branch deploy). Falls back to local NDJSON files (`data/tracking/`) when no Netlify Blobs context is available (e.g. plain `node server.js`).

**Environment isolation**
The rule that the tracking store name is derived entirely from the deploy (the production build stamp, `isProductionDeploy()`, else the `BRANCH` env var), never from a client- or user-controlled value, so preview/branch traffic can never read or write the production store (and vice versa).

**Explicit click / derived navigation-click**
The two sources of click-detail records in admin. An explicit click is a `click` event sent directly by the client. A derived navigation-click is synthesised by admin from a `location` event's `navTarget` field. Admin suppresses a derived event when a matching explicit click exists for the same user/target near the same time.

**Target key**
The aggregation key for click-detail records in admin: `<itemType>:<itemId or itemName>`.
