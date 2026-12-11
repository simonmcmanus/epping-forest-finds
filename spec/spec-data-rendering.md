# Data Rendering Specification

This spec covers **displaying, drawing, and presenting** the data on screen. It consumes the `AppData` interface produced by the data-fetching layer (see `spec-data-fetching.md`) and handles all visual output, interactions, and UI state.

## Responsibility Boundary

Data rendering is responsible for:

- Drawing all map layers to canvas
- Managing viewport/camera transforms (pan, zoom, fit)
- Marker rendering with styles, opacity, and animation
- Route lines and distance overlays
- Inspector panel content and state
- Filter panel UI and filter logic
- Nearest-item computation and display
- Compass/heading overlay
- Loading overlay display
- User location marker
- Selection highlighting
- Legend rendering

Data rendering is **not** responsible for:

- Fetching data from network or files
- Parsing or normalizing raw data formats
- Caching data to storage
- Periodic refresh scheduling

---

## Input: AppData Contract

The rendering layer consumes the `AppData` interface defined in `spec-data-fetching.md`. Key fields used:

```typescript
interface AppData {
  trees: Tree[];
  namedTreeStoriesByName: Map<string, NamedTreeStory>;
  landmarks: Landmark[];
  paths: PathFeature[];
  roads: RoadFeature[];
  environmentFeatures: GeoJSONFeature[];
  buildingFeatures: GeoJSONFeature[];
  layers: FeatureLayer[];    // forest + buffer
  cows: Cow[];
  cowPastures: Pasture[];
  cowLastUpdatedAt: number | null;
  bounds: Bounds | null;
}
```

---

## Runtime UI State

Beyond `AppData`, the renderer manages its own state:

```typescript
interface RenderState {
  viewport: { scale: number; tx: number; ty: number };
  fitScale: number;
  baseFitScale: number;
  selected: { type: string; item: any } | null;
  userLocation: { latitude: number; longitude: number; point: {x,y} } | null;
  nearbyAnchor: { latitude: number; longitude: number; point: {x,y} } | null; // Nearby-view browse override; see "Browsing another spot"
  userInMapArea: boolean;
  overviewFilters: string[];
  overviewExpandedGroups: string[];
  filterPanelCollapsed: boolean;
  nearestItemsCount: number;       // 3|5|10|15|20|25, default 10
  walkingDistanceMinutes: number;   // continuous, unsnapped; default 5; see walkingRadiusFloorMinutes
  walkingRadiusAtFloor: boolean;    // true only while the pinch gesture is actively pinned at the floor
  compassHeading: number | null;
  compassPermission: string;
  dragging: boolean;
  manualCameraOverrideFor: object | null; // the selection whose camera the user has panned/zoomed by hand
  showAllOutsideRadius: boolean;
  // Animation state
  emojiScaleAnimated: { value: number; target: number } | null;
  viewportAnimationFrame: number | null;
  viewportAnimationFrom: object | null;
  viewportAnimationTo: object | null;
  viewportAnimationStartTime: number | null;
  viewportAnimationDuration: number;
}
```

---

## Draw Loop

The main `draw()` function is called via `requestAnimationFrame`. `requestDraw()` coalesces
requests through `state.animationFrame`, and `draw()` **cancels whatever frame that handle still
holds** before clearing it. Clearing alone is not enough: `draw()` is also called directly (boot,
the location gate, the compass loop), which drops the flag while a queued frame is still pending,
so the next `requestDraw()` queues a second paint for the same frame. Since most draws end by
requesting the next one — `prepareCanvasForDraw()` does exactly that for as long as a
browse-origin slide is running (the pin fade has its own redraw request) — each duplicate re-queues itself and the
pile-up persists: measured at four full map paints per animation frame during a browse-origin
slide, around 100ms of redundant work per frame, which ran that animation at a fraction of the
frame rate and made the camera move in visible steps. Cancelling collapses any pile-up back to
one paint per frame; a draw that is already running repaints the current state, so whatever it
displaces would have drawn the same thing.

Draw order (back to front):

1. **Base** — gradient background + ornamental world-space grid
2. **Feature layers** — Forest boundary polygons, Buffer land polygons
3. **Cow pastures** — semi-transparent pasture polygons
4. **Environment** — hydrology lines/areas, nature designations, buildings
5. **Roads** — major road segments (performance-gated by zoom level)
6. **Paths** — footpaths, bridleways, trails
7. **Walking radius** (not drawn on the Community screen: `drawWalkingRadius` and the limit feedback return early while `communityScreenOpen()`, leaving the fade state alone, so the ring is back at its opacity on the next screen) — the area *inside* the walking radius around the Nearby view's
   effective centre (`nearbyOrigin()`: the browse anchor when one is set, otherwise the user
   — see "Browsing another spot" below; overview mode only) is left completely untouched
   ("clear"); everything *outside* it gets a darker, translucent wash (`rgba(18, 28, 23,
   0.4)`) so the walkable circle reads as the highlighted area, not the reverse. Flat and
   tilted maps share one implementation (`drawWalkingRadiusDimming`): fill the whole canvas
   rect minus the walking-radius shape (`evenodd` fill rule) with the dark wash. The cutout has
   a crisp edge in every browser: canvas blur produces visibly different feather widths in
   Chrome and Safari. Under tilt this uses the same ground-projected polygon path (`traceGroundCirclePath`)
   used elsewhere in this file, since a plain radial gradient can't represent that
   foreshortened ellipse; on a flat map it's a plain `ctx.arc()`. There is no separate boundary
   line — an earlier version drew a dashed ring on top, but it read as broken. Centre and radius are
   measured with `worldToScreenFlat()` — measuring them after projection would apply the
   perspective twice. A thin top-left-lit rim highlight (`drawWalkingRadiusRimHighlight`) is
   stroked just inside the clear circle's edge — a linear gradient across the circle's bounding
   box, pale near the light corner fading to a faint dark shadow at the opposite rim. The circle's
   interior stays fully clear (stroked,
   never filled), so the map underneath is still untouched. When a browse anchor is active, a
   small ring-and-dot marker
   (`drawNearbyAnchorMarker`, drawn on `#overlayCanvas` right after the "You" dot) marks it in
   amber (`#c9660c`) so it reads as distinct from the real GPS position, which never moves.

   **User cone.** While a browse anchor is set *and* the user is standing outside the ring,
   the same pass draws a wedge tying the "You" dot to the circle, so the two read as one
   picture rather than as unrelated markers. `nearbyUserCone()` builds it in screen space: the
   apex is the user, the two edges are the tangents from the user to the ring (half-angle
   `acos(r / d)`), and the far edge is sampled along the circle's near arc — so the wedge and
   the circle share an edge and never overlap. Points are sampled on the flat map and
   projected individually (`tiltProjectScreenPoint`), so the wedge lies on the ground plane
   with the ring. It is shaded as a third tier of the same wash: the circle is clear, the cone
   is `rgba(18, 28, 23, 0.13)`, everything else is the full `0.4` dim. Mechanically the cone
   is both a second cutout in the dimming's `evenodd` path and its own fill under the same
   blur, which is why its edges feather exactly like the circle's. Skipped entirely when the
   user is inside the ring or within 4% of its edge — the "You" dot is already in the circle
   there, and a near-180° wedge would flicker on and off as the user hovers on the boundary.
8. **Selected route line** — dashed line from user to selected target. This is the *only*
   route line drawn. An earlier version also drew ambient dashed lines from the user to every
   nearby match on the Nearby/Filters/Settings/Report screens; they were removed because a fan
   of dotted lines to a dozen pins crowded the map and implied a walk nobody had chosen. A
   drawn route now always means "this is the destination you selected".
9. **Trees** — rounded rectangular pins
10. **Landmarks** — rounded rectangular pins with category-specific artwork
11. **Cows** — rounded rectangular pins
12. **User location** — pulsing blue dot
13. **Selected overlay** — highlight ring on selected item
14. **Selected road/path overlay** — highlighted road/path segments

### Performance Rules

- **Canvas resolution while the camera moves.** When the camera pose changes between frames (scale, pan, 3D tilt or heading-up rotation, above small thresholds that ignore sensor jitter), the map canvases are drawn at a device pixel ratio of at most 1.5. Once the camera has been still for 350ms the full device pixel ratio is restored and a frame is scheduled to paint it. Raster cost scales with bitmap pixel count, so this trades sharpness during movement for frame time; a still map is always full resolution, so screenshots and settled views are unchanged. Implemented in `syncCanvasMotionResolution()` (`js/app.js`), called from `draw()`. The logical size stays the full-resolution stage, so the road, path and environment culls and every camera calculation are unchanged; only the bitmap written by `applyCanvasBitmapSize()` is smaller, and `draw()` and `drawOverlay()` scale their context to match.

- Roads are **not drawn** when zoomed out beyond scale threshold (< -0.5 zoom level)
- Roads rendering limited to **2,000 segments per frame**
- Only markers within canvas bounds (+ padding) are drawn (`isNearCanvas` check)
- Only markers in the active overview set are drawn on map (`shouldDrawMapIcon`)
- When a tree, landmark, cow, path, or water location is selected (navigation mode), `shouldDrawMapIcon` returns `false` for **all** Nearby items (it is unchanged, and no exception exists: the other members of a place picked from an expanded group are hidden like every other Nearby item; see Selection Camera) — the selected item is rendered exclusively by `drawSelectedOverlay`. This clears unrelated Nearby items from hit testing immediately and prevents the old 50% opacity state. During the camera handoff a render-only copy of the outgoing pins leaves in a short ordered fade, then the destination marker fades in; reduced-motion users get the final selected-only marker state without these transition frames.
- `drawSelectedOverlay` runs on `#overlayCanvas` (not `#mapCanvas`) and uses `worldToScreenForOverlay()` so the selected pin stays locked to its geographic location while heading-up uses CSS delta rotation between redraws.
- When `nearbyHeadingUpActive()` is true **or** `tiltActive()` is true, tree/landmark/cow pins are moved from `#mapCanvas` to `#overlayCanvas` (drawn in `drawOverlay()` before the user dot). In tilt mode the projected `worldToScreenForOverlayTilted` function is used so pins appear to lie flat on the tilted ground plane rather than being CSS-rotated as if they were flat objects leaning back. This makes 3D behaviour consistent across all screens — nearby overview, selected navigation (location detail), filter panel, and settings.
- While `tiltActive()` is true (full 3D), pins and road/path lines behind the user's current heading are not drawn at all — see "Full 3D — hiding what's behind" under Camera Behavior.
- Emoji scale animation uses `requestAnimationFrame` scheduling
- Forest/buffer polygons (`drawLayer`), the environment layer (`drawEnvironment`) and building footprints project their lon/lat vertices once per geometry (`projectedEnvironmentGeometry`, cached in a `WeakMap` as flat `Float64Array`s with a world-space bbox), never per frame. Each frame skips any geometry whose bbox misses the canvas's world bounds (the four canvas corners through `screenToWorld`, padded 5%; no culling when a corner is non-finite). Building footprints are outlined explicitly (`BUILDING_OUTLINE`) rather than inheriting whichever environment feature drew last. The environment and building loops read a per-array flat bbox index (`environmentFeaturesInView`) instead of scanning every feature (roads and paths likewise, via `itemsOverlappingView`), since only a couple of hundred of ~28k are on screen at default zoom.

---

## Reported-here markers (moved trees)
A tree whose overlay entry is `questioned` / `MOVED` with a reported spot is drawn twice on the ordinary map, never replaced: its register pin stays exactly where the register has it (never moved, hidden or recoloured), and `drawMovedReports` (`js/renderer.js`, on `#overlayCanvas` right after the Nearby anchor marker) adds a disc (gold ring-and-dot, the Community screen's `moved` mark kind) at the reported spot with a thin dashed line back to the register pin. Once zoomed in far enough to read it, the marker also carries the text "Reported here" (`MOVED_MAP_LABEL`; the font and dash are cached per devicePixelRatio, so nothing is allocated per frame). The marker is not yet a tap target on the main map; that hit-test is a follow-up. The list is the precomputed `communityMovedReports()` (rebuilt when the overlay is applied, a report is written or the register's trees change, not per frame); `drawMovedReports` returns early when the list is empty and memoises its gold-ring gate, so a frame only projects and culls. A tree this walker could verify there (`communityTreeKind` = `moved`: within 10 m of the reported spot, stars left) also wears the gold high-value ring on the reported marker, not on the register pin. Not drawn while the Community screen is open, where the same spot is one of that screen's grouped marks (`communityMapMarks`, labelled "Reported here", opening the tree on tap; `fitCommunityOwnMarks` frames only the walker's own marks). The canvas keeps its single text alternative; the tree's page carries the figure with its own accessible name and description. The Nearby list lists a moved tree where people say it is (`communityReportedHereEntries`, applied at the end of `scanOverviewItemsAround`; the list's cache key includes the offered set) with its distance and heads-up bearing taken from the reported spot. Within 10 m of that spot the row says "Reported here" with the gold "+10 stars" chip (while stars remain); further out it says "Reported spot, Nm away" with no chip or gold edge, and within 10 m once the stars are gone it says "At the reported spot". See `spec-community.md` "A tree people say has moved".

## Map Layers

### Forest & Buffer Polygons

| Layer | Fill | Stroke | Line Width |
|-------|------|--------|------------|
| Forest | `rgba(79, 139, 98, 0.29)` | `rgba(21, 96, 56, 0.9)` | 2.1px |
| Buffer | `rgba(85, 167, 160, 0.24)` | `rgba(20, 110, 105, 0.82)` | 1.8px |

### Environment

Rendered from `environmentFeatures`:

- **Hydrology lines** (rivers, streams) — blue-tinted strokes
- **Water/wetland polygons** — blue-tinted fills
- **Nature designation polygons** (`featureType: "nature_designation"` — nature reserves, SSSIs, LNRs, Ancient Woodland) — green-tinted fills. A named polygon also gets its name drawn centered on it, but only when the name fits inside the polygon's on-screen footprint — the label is measured against the polygon's screen-space bounding box each frame and skipped entirely rather than drawn oversized or spilling past the outline.
- **Open-land polygons** (`featureType: "open_land"` — parks, commons, grassland, heath, scrub, meadows, recreation grounds) — a lighter, more muted green-tinted fill than nature designations, since these aren't necessarily protected/designated land, just named open ground. Named ones get the same fits-the-footprint label treatment as nature designation polygons, drawn by the same `drawGreenSpaceLabels` (`js/renderer.js`).
- **Named locality points** (`featureType: "named_locality"` — OSM `place=locality`: a known, named spot with no mapped boundary of its own, e.g. an informal forest "plain" like Deershelter Plain) — no fill or outline, just the name, drawn once zoomed in past the same threshold `drawPaths` uses for path names (`drawNamedLocalityLabels`, `js/renderer.js`). There's no polygon footprint to gate against here, so the gate is zoom level rather than "does it fit". Named nature, open-land, locality and water labels register their visible canvas bounds as tap targets.
- **Railway lines** — dashed dark strokes with specific styling
- **Buildings** (lazy-loaded) — opaque light-gray fills in 2D footprints; in full 3D tilt, roofs keep that same opaque fill while walls use subtle opaque side shading (fixed light-from-upper-left look) so buildings read as solid blocks without transparency and still transition cleanly when flattening to 2D.

### Paths

Generic path names ("Main path", `GENERIC_PATH_NAMES` in `js/renderer.js`) repeat across the data and say nothing zoomed out, so their labels are drawn only from zoom 2.75 (`GENERIC_PATH_LABEL_ZOOM`); other path names keep the usual 1.15 / 1.45 (coarse pointer) threshold.

Styles by `pathType`:

| Type | Color | Dash Pattern |
|------|-------|-------------|
| trail | `rgba(139, 90, 43, 0.6)` | solid |
| bridleway | `rgba(90, 64, 35, 0.7)` | dashed |
| byway | `rgba(120, 85, 40, 0.65)` | long-dash |
| permissive | `rgba(100, 120, 60, 0.55)` | dotted |
| waymarked_trail | `rgba(109, 68, 140, 0.75)` | solid, wider |

### Roads

Filtered to major types only. Style varies by `roadType` (motorway thicker/darker, residential thinner).

---

## Marker Rendering

### Pin geometry (`drawMapPinShape`, `drawPngMapIcon`, `drawEmojiMapPin`)

`drawMapPinShape` draws the white rounded rectangular pin every marker sits in and returns
its head centre and radius; `drawPngMapIcon` then paints the artwork inside
it, and `drawEmojiMapPin` paints an emoji glyph there for a place with no
artwork of its own. **Nothing is drawn on the map without the pointer behind
it** — that is what makes the markers read as one family.

The rounded rectangular pin uses a compact layout with a large icon:
- Artwork radius `R = size × 0.32`; face width `R × 2.4`, height `R × 2`, corner radius `R × 0.65`; short tail height `R × 0.3`; icon fills `R × 1.85`. 
- Head centre is `R × 1.3` = `size × 0.416` above the tip point
- Individual-pin hit testing follows the rectangular face with a small touch margin, including its side edges.
- Border opacity: `rgba(0,0,0,0.25)`; border width `size × 0.04` (kept thin
  deliberately, to leave less chrome around a marker)
- Unselected scale: `MAP_ICON_SCALE_UNSELECTED = 2.2`; selected scale: `MAP_ICON_SCALE = 2` (fixed ×1.11; only the artwork animates).
- Individual pins use the shared unselected or selected scale, with no per-category size boost. Every group marker uses the compact face at its 1x size (artwork `R × 0.86` for one kind, two `R × 0.58` chips for two); group markers keep a stable size across zoom and scale with tilt only, with a 0.65 readability floor (see Clustering).
- Individual pins additionally scale with zoom via `mapEmojiScale()`/`zoomEmojiScaleTarget()`: `(viewport.scale / baseFitScale) ^ 0.35`, clamped to `[0.3, 1]`, so a pin is never drawn larger than its 1x size (which is also the size the clustering collision box assumes). The floor of `0.3` lets markers keep shrinking at extreme zoom-out; clustering (below) applies on top of this, independently.
- Individual hit detection (`findHit`) is derived from `MAP_ICON_SCALE_UNSELECTED`: `pinR = iconSize × 0.52` (×1.3 visual R), `pinYOffset = iconSize × 0.64` (exact circle centre), giving an accurately-centred tap target slightly larger than the visual pin
- Because the artwork is drawn at `R × 1.85` inside a head of radius `R`, an
  icon whose content reaches past `1/1.85` of its own half-width pokes out of
  the pointer. Every map icon is held to a 0.52 ceiling under that — well
  inside the `1/1.85 ≈ 0.541` spill point, so this ratio can be raised
  (currently up to `1/0.52 ≈ 1.92`) without regenerating any icon asset:
  `scripts/generate-map-icons.js` for new artwork, `npm run fit:icons` for the
  original PNGs, and `test/map-icons.test.js` in CI (see `spec-icons.md`).
  `drawEmojiMapPin`'s glyph fallback scales in proportion (`R × 1.2`).
- `drawEmojiMapPin` sizes the glyph at `R × 1.15`. The generic 📍
  fallback is itself a map pin, and a pin inside a pin reads as a mistake, so
  a place the data says nothing about (OSM `building=yes`, the last seven on
  the map) gets a plain `#76702f` dot in the head instead.
- Visible label bounds are hit-tested before the normal geometry hit test, so a named path, water feature, nature/open-land area or locality opens its corresponding detail view. Water pins are also selectable. `findHit` otherwise resolves, in order: highlighted locations (places, cows, trees, waymarked trails) then streets (roads, railways). Unnamed background polygons remain open ground and relocate the Nearby browse origin (see "Browsing Another Spot").
- **Only what is drawn is tappable.** Pin hit-testing asks the renderer's own `shouldDrawMapIcon(type, item, buildNearbyIconLookup())` rather than sweeping the raw datasets, so a pin that is not on screen cannot be selected at the position it would occupy. This covers all three cases the renderer already distinguishes: outside the nearby set, hidden by an expanded group, and hidden because a location is selected — in that last case only the selected pin itself is drawn, so it stays tappable and everything around it is open ground. With ~25,000 trees in the register against the ~60 the map draws (`MAX_MAP_TREES`), the old dataset-wide sweep meant a tap "away from the selection" routinely landed on an invisible tree and re-selected it instead of returning to Nearby. Waymarked trails are the exception and are deliberately *not* gated on this: a trail is hit-tested along its whole drawn line, and that line is terrain — drawn whatever the nearby set, group, or selection happens to be, exactly like a street. Only its pin comes and goes.
- **No taps just beside the panel.** The inspector sheet and nav bar float a few pixels in from the screen edges, leaving thin strips of map visible around them. A touch or pen tap within 16 CSS px of either panel's edge (`isTouchTapBesidePanel`, `js/nav.js`) is ignored, so a thumb that just misses the panel does not open whatever is drawn there. Drags and pinches starting in that margin still move the map, and mouse clicks are unaffected.

### Clustering

Every point-type overview item (trees, landmarks, cows, paths, water) goes through **one clustering pass across all categories**, `buildMapMarkers(lookup, toScreen)` (`js/renderer.js`). The flat renderer (`draw()`), the heading-up/tilted renderer (`drawOverlay()`) and tap testing (`findClusterHit`, `js/inspector.js`) all build their markers from it, so what is drawn is what is tappable. Membership is by location, so separate markers may draw on top of a neighbouring group's face (a deliberate trade for small groups; see the seed rule below and Merge animation for the join transient).

- **One uniform collision box** for every marker: the compact cluster face including its tail and the protruding count chip (worst case, a `99+` label), at scale 1 regardless of zoom or tilt, plus a 4 CSS-px gap (`MARKER_COLLISION_GAP_CSS_PX`).
- **Seed-anchored, single pass, not transitive.** Seeds are taken densest first (most other items inside their own box; in a very crowded neighbourhood the occupancy of the surrounding grid cells stands in for the exact count), ties broken by category (tree, landmark, cow, path, water) then original order, so a view always clusters the same way. A seed that has company (another item's box overlaps its own) claims every still-unclaimed item, of any category, whose own point lies inside the seed's group face footprint: no more than the box's left extent to the left, its right extent to the right, and its height above or below the anchor. Its marker is anchored at the seed item's own point rather than an average. An item whose box merely overlaps a face is not claimed: it becomes its own pin or the seed of its own group, and may be drawn over the neighbouring face. A group is therefore never wider than its face, chains (A near B near C) are never merged, and every item is in exactly one marker. How near the user a group sits makes no difference: two or more different things on one spot are one group.
- **Groups stay put while zooming (seed memory).** Each build remembers, per seed item, the items it held, in seed order (strong references, replaced wholesale by the next build in the same context, so nothing outlives the items). The next build takes still-present previous seeds first, in their previous order, and the remaining candidates densest first as above. A seed claims new items inside its face footprint and also keeps any item it held last time while that item is within the **split box** (`MARKER_SPLIT_BOX_FACTOR`, 1.25x the normal box on each axis, so a kept member can sit that far from its seed); an item only leaves its group once outside the split box. Remembered members are looked up directly, not through the grid. Building twice on the same input gives the same markers (so a tap never changes what is drawn) and a pure pan never regroups. Because of that, `buildActiveMapMarkers` (the pass `draw()`, `drawOverlay()` and hit-testing share) reuses the last flat-projection build during a pan and only translates each marker's screen position by the viewport's `tx`/`ty` change; the cache is keyed on everything else (`scale`, canvas size, pixel ratio, pin scale, lookup identity, memory context and a memory epoch bumped by `resetMarkerGroupMemory`), and the rotated (heading-up) and tilted projections always rebuild. While a zoom gesture is live nothing is built (see "Pinch-to-resize the radius"); the memory from the last build before the gesture is what the first build after it starts from, so group continuity holds across the hide.
- **When memory applies and when it is cleared.** Memory exists for continuous user gestures (pinch, wheel, drag), where it stops items hopping (during a zoom gesture nothing is built, so memory carries across the hidden period instead). It is per lookup context (`markerMemoryKey`: `main`, an `expanded` cluster, `search` results, a `held` selection transition), so a narrowed lookup never overwrites the main map's: expanding a cluster and collapsing it returns the groups it had at the same camera. When the item set changes (for example, data loads in or a radius changes), each remembered seed is checked independently: its memory is kept only when the seed and every member it held are still present; an affected seed starts fresh while unaffected seed memories remain. The lookup is cleared when empty; the Nearby filter set changes (`resetMarkerGroupMemory()` clears every context, from `beginOverviewFilterPinTransition`); or a programmatic camera move lands (`moveCamera`'s final frame in `js/app.js`: boot fit/reveal, cluster-tap zoom, radius change, selection return), including the synchronous snapped path. So the resting layout never depends on the path the camera took. A tween interrupted by a user gesture (`stopViewportAnimation`) and the end of a user gesture do not reset. The reset at a tween's end is silent: `stopViewportAnimation` settles pin animations in the same step, and the snapped path performs that settling after its reset, so no join animation or extra draw loop follows.
- **Cheap per frame.** Neighbours come from a spatial grid (numeric cell keys) with cells the size of the box, so the search checks only the 3x3 cells around a point instead of every other point; this runs on every animation frame of a pan or zoom, including a fully zoomed-out view with every item eligible.
- **The Community screen's marks use this same pass.** While `state.selected.type === "community"`, `activeIconLookup()` returns a lookup whose `community` set holds the user's marks (`communityMapMarks()`, `js/community.js`), so `buildActiveMapMarkers`/`groupMapMarkers` group them with the same box, seed memory, pan cache, zoom-gesture pause, join animation, footprints and paint order as any pin; there is no second grouping algorithm and the old per-mark drawing loop is gone. `community` is one more category of the pass (`MARKER_LOOKUP_TYPES`), deliberately not in `MARKER_TYPES`, which stays the categories a place can be selected as. Ordinary pins stay absent and untappable. Each mark has one stable item object (`communityIconLookup`, cached by key, position and kind), so memory keyed by item identity holds. `communityMapMarks()` makes new objects on every call, so the lookup asks for it only when one of its inputs changed, not every frame or hit test: `communityMarksVersion` (`js/community.js`), bumped by every in-tab writer of the local log and of the device scope (`communityWriteLocal`, `communityRefreshAccountOnce`, `communitySaveAccountDevice`, `communityRestore`) and by the `storage` event for another tab's write (the log's keys, the device, account and account-devices keys, or a cleared storage); the register's trees (the array and its length, since they arrive late; the tree-record map behind `communityRecordCoords` is keyed on the same two values, so a late tree load re-places marks that take their position from a tree); and the identity of `communityMapMarks` itself. A new writer of any of those inputs must call `communityMarksInvalidate()`. Unit tests change each input and check the marks drawn; `33-community-verification.spec.js` covers a write from a second tab. Memory has its own context (`community`), never touching `main`, and each visit to the screen starts it clean. A lone mark is today's disc (check = verified, cross = reported wrong, plus = added by you; `drawCommunityDisc`); a group is the standard face with its count and footprint, whose preview chips are the same discs (kinds are told apart by shape as well as colour; a third kind shows in the more-kinds stack).
- **Marker shape.** `buildMapMarkers` returns `{ items, itemsByType, itemType, screenPt, worldPt }[]`: `items` in category then original order, `itemsByType` the same items by category (`tree`, `landmark`, `cow`, `path`, `water`, and `community` for the Community screen's marks: items `{ key, kind, latitude, longitude, point }`, `kind` verified, questioned or added), `itemType` the one category or the synthetic `"_mega"` when a group mixes categories, `screenPt`/`worldPt` the seed item's screen and world position. A marker with one item is an ordinary individual pin; `clusterItemsByType(group)` reads a group's categories for every consumer (`state.clusterExpanded`).

**Paint order.** `drawMapMarkers(ctx, markers, toScreen, tilted)` draws every marker of every category in one pass in both renderers, ascending by screen Y, so a marker lower on screen paints over one further up. Faces can overlap where a pin stands over a neighbouring group's face, and this order decides which is on top. A tap resolves the same way: where a lone pin is drawn over a group's face (its anchor lower on screen, so painted after the face), the pin wins the tap; the badge wins on its own face away from any such pin, and a pin painted before the badge (higher on screen) is under it. Where two group faces overlap the one lower on screen, drawn on top, wins. A pin's tap target runs from its head down to its tip, so tapping exactly on its anchor point selects it. The user dot is painted before the pins so a location pointer owns its geographic point when the two positions coincide; its "You" label is painted afterward on the overlay canvas and avoids the recorded pin rectangles.

**"You" label placement.** Markers never move for the user (their anchor is a real item), so `drawUser` places the label instead (`placeUserLabel`), adjacent to the dot only. `drawMapMarkers` and `drawFilterTransitionPins` record what they painted (world point, count, drawn scale; empty when no pins were drawn), and `drawUser` turns each into the rectangles it actually paints (`markerPaintedRects`: face, the count chip of a group at its real label width, and the narrow pointer; not the padded collision box or the bounding box's empty corners) with a 1 CSS px margin, in its own screen coordinates, flat and tilted alike. The text box is the glyphs' measured extent. The label takes the first of right of the dot, left, below, above whose text box meets none of them, and keeps the side used last frame while it is still free so it does not flip during a pan or zoom. If all four are covered the label is not drawn that frame and the dot alone marks the user. The dot stays at the user's position and is painted beneath location pins.

**The marker face.** Every group uses the compact pin-sized face of an individual pin (white rounded head, fine translucent dark outline, short tail anchored at the seed's point) at its 1x size, with the exact member count in a dark-green, white-edged chip at the top right (18 CSS px high, 22 wide, or 28 for `99+`); counts are exact through 99, then `99+`. A group with one kind of thing draws that artwork in the head; a group of several kinds draws two small chips side by side in the same face (`clusterPreviewEntries`): one per category first, categories with the most items first (ties in category order), each showing its most common kind, so no category is hidden behind another's species; only a single-category group shows its second most common kind as the second chip. A group draws at the highest `markerOpacityFor` among its members, so a group of dimmed pins dims like its neighbours. A kind is what artwork tells apart: tree species sharing artwork share a slot (a species without artwork uses the generic tree icon), landmarks split by the pin they draw (pub, cafe, shop, station and so on), and cows, paths and water are one kind each; station groups keep their vector Underground and National Rail glyphs. `clusterBadgeGeometry` and `clusterMarkerRect` supply the face's geometry for drawing, hit-testing and the collision box. The face, tail and count chip are tappable with a small touch margin; where a tail or chip overlaps another marker, the one lower on screen is hit first. Group size is stable across map zoom; heading/tilt scaling has a 0.65 floor so grouped markers stay readable.

**Group footprints.** Every group (more than one item) draws a very faint patch of ground so its boundary is always visible, at every zoom and whatever its neighbours on screen; individual pins draw none. The shape is the convex hull of that group's own member positions in the flat ground plane, padded by `FOOTPRINT_PADDING_CSS_PX` (6) with rounded corners, then projected through the active tilt (omitted when it crosses the near-camera clip); coincident members give a small round shape and collinear ones a capsule. It is then widened, in screen space, to cover each member's pin head (`pinHeadExtent`: 2.4R wide and 2.3R tall above the member's point, R being 0.32 of the pin's drawn size as a lone pin at the current zoom and tilt scale), so no member's pin appears to sit on bare ground while the group shows its count on the seed pin. While the map eases into heading-up (`state.headingUpEntryAnim`) the hull is still built on the ground plane at the eased heading and tilted once, so it holds its 3D shape through the ease and does not flatten then snap back. It is filled at 11% and outlined 1 CSS px at 28% in the count chip's dark green (`MARKER_COUNT_CHIP_COLOR`, `#233d30`), so it stays quieter than the walking-radius ring and the pins. `drawMapMarkers` paints every footprint first, beneath all marker faces, in the flat and the heading-up/tilted renderer alike, at the opacity its group is drawn at (reveal, `markerOpacityFor`, filter and selection-exit transitions), and nothing while pins are hidden by a selection. It appears with the settled group (no animation of its own) and is stable across a flat pan. A footprint is not a tap target and changes neither the collision box, hit testing, the "You" label's avoided rectangles nor clustering. Hulls are built only for groups that will paint (`markerFootprints`).

**More-kinds cue.** When a group contains more visual kinds than its two preview chips can show, up to two larger category chips peek from a tight lower stack behind the preview chips, with a small black plus overlapping them in front. The plus has a small half-opaque white backing and a light edge so it remains legible over the artwork without becoming another prominent badge; it only clarifies that the stack can be opened. The overlap must also apply when there is only one hidden kind: it should read as one stacked affordance, not as two unrelated side-by-side badges. Limiting the peek to two icons keeps them recognisable on small screens, while the plus represents any further kinds without adding unreadable miniature artwork. The stack stays inside the white head and shares the group's one geographic pointer, so it reads as depth in one grouped marker rather than as extra nearby places. The hidden chips use the same artwork as their individual pins, scale with the face through the 0.65 heading/tilt floor, and do not change hit or collision geometry. Groups whose kinds all fit draw no stack or plus.

**Merge animation.** Because the markers are rebuilt from scratch each frame (above), the only thing with an identity to animate between frames is an item itself, not its cluster — `clusterJoinAnimationState(marker, now)` (`js/renderer.js`) tracks, per item, the cluster size it was last drawn in, and treats a jump from a lone pin (1) to a group (>1) as a genuine merge. `drawMapMarkers` (flat and heading-up/tilted alike) calls it once per marker: while any member is still joining, that item's own pin shrinks away to nothing (drawn at the lone-pin size `× scale`, at the item's *own* position, recomputed every frame — never a cached one) over `CLUSTER_JOIN_ANIMATION_MS` (260ms, ease-out-cubic), while the merged marker grows in at the same rate — but only when *every* member is joining from scratch (a cluster forming for the first time); a cluster that already existed and merely gains one more member stays at full size while just the newcomer shrinks into it. This is deliberately a size change rather than a slide to the centroid (tried first, then dropped): a slide has to interpolate a screen *position* across frames, and the ordinary way a merge is actually triggered is mid pan/zoom, where the camera transform changes every frame — a slide either fights that motion from a position frozen at join start or has to constantly re-derive it, and either way could read as nothing at all, or a glitch, exactly when the zoom that caused the merge is what's on screen. A size change has no such problem, since every pin — shrinking, growing, or neither — is always drawn at wherever *this* frame's camera already puts it; only how big it's drawn changes. Both scales are floored at `CLUSTER_JOIN_MIN_SCALE` (0.05) rather than reaching exactly 0, partly so a canvas `drawImage` at true zero size (an edge case in some engines) never comes up, and partly so the first/last frame is still a real, if tiny, draw rather than nothing. Once an item's join animation finishes, a `CLUSTER_JOIN_COOLDOWN_MS` (400ms) cooldown keeps it from immediately restarting if the item sits right on a marker's box boundary and a pan/zoom nudges it in and out of range. Each item's join state and cooldown are tracked module-level in `js/renderer.js`, keyed by item identity.

While a merge animates, a joining member's shrinking lone pin is drawn at its own position, inside its new group's box, for up to `CLUSTER_JOIN_ANIMATION_MS`. `settleClusterJoinAnimations()` clears both the in-flight animations and each item's remembered last cluster size, so the next draw starts no new join and is a settled frame.

`stopViewportAnimation()` (`js/app.js`) — already "abruptly snap the camera to now, no animation in flight" for any interrupted pan/zoom/fit — also calls `settleClusterJoinAnimations()` to resolve every in-flight item animation to its settled end state immediately. Without this, a merge still converging when the camera animation it rode in on gets interrupted kept shrinking/growing for up to `CLUSTER_JOIN_ANIMATION_MS` afterwards against a now-unmoving view — harmless in normal use, but it made the "stop the camera, draw once, screenshot" pattern several e2e specs use to force a deterministic frame flaky: the settled frame could still catch pins mid-shrink depending on exactly when the interruption landed relative to that window.

**Filter pin transitions.** A filter change animates the point pins affected by that change at item level (`beginOverviewFilterPinTransition`/`filterPinAnimationFor`, `js/renderer.js`), so the canvas artwork stays crisp and the camera/terrain are never scaled as a bitmap. Newly included pins fade in with a restrained 5% scale pop that peaks early and settles back to normal size by `FILTER_PIN_ENTER_POP_END` (58%) of the transition; removed pins remain on their own geographic anchor in the overlay, fading first and only shrinking during the final part of the exit from full size to `FILTER_PIN_EXIT_SCALE` (0.06), after `FILTER_PIN_EXIT_SHRINK_START` (64%) of the transition has elapsed. The transition lasts `FILTER_PIN_ANIMATION_MS` (340ms), uses the same ease-out curve as cluster motion for opacity and the final shrink, and does not scale a newly formed group badge. The active lookup used for hit-testing is never expanded with outgoing items, so a disappearing pin cannot be tapped after the filter has changed. `prefers-reduced-motion: reduce` clears the transition and applies the filter immediately.

`findClusterHit(screen)` builds the markers with the current projection (flat, heading-up or tilted overlay), keeps those with more than one item, and returns the one whose face, tail or count chip contains the tap (`clusterBadgeContains`, with tilt scaling and its 0.65 floor).

**Cluster tap on the Community screen:** `handleMapClick` checks for a group first; on the Community screen it calls `zoomToCommunityCluster` (`js/app.js`) instead of `focusNearbyOnClusterGroup`. The camera animates (`fitToPoints`, `deliberate`, so reduced motion snaps) to frame the group's members at no less than the scale where they stop forming one marker (`clusterSplitScale`) and never below the current scale (a test records the scale through the glide). The zoom ceiling is the free-pan one (`FREE_PAN_ZOOM_CEILING_FACTOR` times the usual 220x of base, times the pixel ratio, and never below the current scale), not Nearby's 220x, so marks a metre or two apart still separate; a test pins a group about a metre apart. Under tilt (`tiltActive()` with a location) the tap is solved through the tilted camera in one move (`zoomToCommunityClusterTilted`, `js/app.js`): `clusterSplitScale` takes a `probeAt` hook that projects the members through the tilted camera at each candidate scale, the target scale is 1.15 times the smallest at which they separate (searched up to 8 times the flat ceiling, since foreshortening needs more zoom), and the pan puts the group's drawn centroid on the centre of the visible map (`tiltedCommunityFraming`: the drawn offset is corrected, repeated up to 4 times because a free-panned map holds the tilt's pivot on the screen instead of on the camera). The target scale is never below the current scale. Both the free-pan and the normal case are covered by tests; probing calls `tiltPivotScreenPoint`, which advances a running free-pan release ease and requests a draw, which is accepted. There is no retry or second glide. A test pins a tilted group about a metre apart on desktop and mobile. Touching the map during the glide stops it like any other touch. The group tap itself leaves the screen, `state.selected`, Nearby anchor, walking radius, expanded group and URL as they were. A press that begins while the marks are hidden for a camera glide or zoom gesture (`tapStartedWhileMarkersPaused`, `js/nav.js`, read by `handleMapClick`) does nothing on the Community screen, so it cannot move the Nearby view or select what is under it; any other tap on open ground behaves as it always did on this screen (`focusNearbyOnMapPoint`, the sheet stays). The pointer shows a hand over such a group (`updateMapHoverState` via `findClusterHit`). A tap on a lone mark does nothing special.

**Cluster tap interaction:** tapping a multi-item cluster pin triggers `findClusterHit` — which rebuilds the markers for all categories at the current viewport and returns the group marker under the tap (its `itemType` is the group's one category, or the synthetic `"_mega"` when it mixes categories) — and, if hit, calls `focusNearbyOnClusterGroup(cluster)` (`js/nav.js`). This is checked *before* individual-item hit-testing and regardless of `state.selected`: a group marker can sit in front of an already-selected item's own pin, e.g. selecting one tree and then tapping a nearby cluster to browse the rest — `handleMapClick` used to gate the cluster check on nothing being selected, so that tap fell straight through to `findHit` and matched the selected item's pin sitting behind the badge instead of expanding it. A tapped group is treated much like a tap on open ground at that spot (`focusNearbyOnMapPoint`), just sized to the group instead of a point — there is no separate cluster-detail screen, and no distinction between a one-category group and a mixed group: one interaction covers both, which is deliberately the point (fewer states for the user to hold in mind). If something was selected, that selection is cleared (mirroring the open-ground tap's own deselect) before the move below runs. The one place a cluster tap deliberately *diverges* from an open-ground tap: it always surfaces the Nearby screen, closing Filter/Settings/Report (`state.filterScreenOpen`/`state.searchScreenOpen` cleared, a Settings/Report pseudo-`state.selected` cleared) if one of them was open when the tap landed on the map behind it. An open-ground tap leaves those screens open on purpose (`handleMapClick`'s own comment: "Neither ever dismisses the screen itself") because moving the ring is something that should stay possible from them without losing your place — but a cluster tap has one specific thing to show *right now*, the group it just expanded, and that only exists in the Nearby list. The tap's history entry records the group (see "Leaving an expanded group"), so Back from one of its places returns to the same expanded group rather than a plain ring.

1. Computes the group's centre as the midpoint of its members' screen-space bounding box (`unprojectPoint` back to lat/lon), and the farthest member's real-world distance from that centre — then, from that, the walking radius the ring *reports* (never shrinking below the group's own reach): the same proportional buffer `walkingRadiusFloorMinutes` uses (`WALKING_RADIUS_FLOOR_BUFFER`, ×1.15), rounded *up* to the walking-radius grid (`ceilWalkingMinutes`, not the nearest-grid-point `roundWalkingMinutes` — rounding to nearest can round down and leave the group's own farthest member just outside the ring it was supposed to cover) and clamped to `walkingRadiusFloorMinutes()..WALKING_RADIUS_MAX_MINUTES`. This radius sets `state.walkingDistanceMinutes` (what the ring draws and what Settings' slider shows) and, through that, the list's distance/walk-time chips — it plays no part in deciding which items are shown (point 3) or how far the camera zooms (point 2): the two used to be the same number, which is exactly what broke recursive drill-down (see point 2's note).
2. First closes any open secondary screen — `state.filterScreenOpen`/`state.searchScreenOpen` cleared, a Settings/Report pseudo-`state.selected` cleared — so the Nearby refresh two steps below actually has somewhere to draw (see the diversion from open-ground taps, above). Then applies the real state change immediately and unanimated — `state.nearbyAnchor`, `state.walkingDistanceMinutes` (stashing the radius it is replacing in `state.preClusterWalkingDistanceMinutes` first — see `exitClusterExpansion` below), `state.outOfRadiusRevealFilters`, and (unlike every other anchor move) setting `state.clusterExpanded` to the tapped group rather than clearing it — then moves the camera exactly the way any other browse-anchor move does: `startNearbyOriginTransition` slides the walking-radius ring from wherever it is currently drawn to the group's new centre (the same mechanism `setNearbyAnchor`/`restoreNearbyAnchorFromHistory` use), and `refreshNearbyRadiusView({ animate: true, stagePanThenZoom: true })` eases the camera there. An earlier version ran a three-phase scripted tour instead — zoom out far enough to show both the current and destination framing, pan across at that wide scale, then zoom in to the real final fit — meant to narrate a long jump (a group on the far side of the ring from an earlier browse anchor) as a legible move rather than an unexplained cut. In practice it read as the view yanking away before coming back, which was worse than the cut it was trying to avoid, and was replaced with one direct ease (position and scale eased together toward the final fit). That single ease in turn read as rushing straight into a tight zoom with no chance to see where the camera had landed, reported as "zooming in too fast" — `stagePanThenZoom` (`alignHeadingUpNavigationViewport`, `js/app.js`) now splits that one ease into two in sequence instead: first panning at the *current* scale to re-centre on the group (the group is already on screen, being what was just tapped, so this is a short, steady slide, not a lurch; the pan leg's time scales with its screen distance, the full 40% share of the slide only once the pan covers a quarter of the focus rect's shorter side, and a pan that would be shorter than the camera's 180 ms minimum leg is skipped, so the zoom starts on the tap and the small residual offset rides that one ease; for the cluster tap's 520 ms slide the two legs sum to the slide duration), then — only once that lands — zooming from today's scale to the group's own fit. Both legs share the same focus point and world pivot (`cameraOriginPoint`), so the formula is just the existing `tx = focus.x - pivot.x × scale` solved at the current scale instead of the target one; nothing about the group's own fit (point 2 above) or the final framing changes, only how the camera gets there. Two tweens chained through `moveCamera`'s own `onComplete`, not the three-phase tour's separate zoom-out step — there is no wider "establishing" shot, just today's zoom panned over and then the real zoom in.
   **Staging only engages when the group is actually close to on screen.** The whole premise is "it will already be in the viewport" — true for the common case (a group marker tapped on the visible map), false for a group reached while already tightly zoomed in somewhere else (the exact "mega badge across the ring from an earlier browse anchor" case the three-phase tour above was abandoned over). `alignHeadingUpNavigationViewport` measures the pan leg's own screen-pixel distance (the pan target's `tx`/`ty` against the viewport's current ones, at today's scale) and only stages when that distance is within one screen diagonal; a farther jump panning that same distance in a ~200ms leg would read as a fast, disorienting slide, worse than the single ease it would be replacing — so it falls back to that single ease instead, exactly as it did before `stagePanThenZoom` existed.
   **In 3D tilt, a group out of view or far away gets a wide shot first.** When the tilt is active and the new pivot is outside the tilted view (clipped past the camera's near plane, or projected outside the visible rect), or too far to pan to at today's scale (the farther-than-one-screen-diagonal case above), `alignHeadingUpNavigationViewport` runs a two-leg move instead of a single ease or a fixed pull-out: first (about 40% of the move) the camera pans and zooms out to the tightest framing that shows both the place it is leaving (the ring's current centre) and the new group inside the visible rect, centred between them (`wideFramingViewport`); then (the remaining 60%) it zooms in on the group's own fit. The camera origin eases from the old place to the group over that first leg, paced by the leg's own tween (`nearbyOriginSlideProgress`, `wideLegTween`; the slide is kept alive for it and dropped when the leg lands), so the user marker and the group never cut on the first frame (each moves no more than 40% of the focus rect's short side between the frame before the tap and the first frame after it); where the leg lands the origin is on the group, and the solve measures both places against an origin there, through the live tilt and the heading-up rotation, so both are on screen at the frame where the first leg lands at any compass heading (destination ahead, to the side or behind). The zoom-out is capped at `STAGED_WIDE_FRAMING_MIN_SCALE_RATIO` (0.35) of the scale the camera started at, so a far group never sends the view toward the horizon; when even that cap cannot hold both places the wide shot centres the group at the cap and the old place may be off the edge (the group stays on screen, which the 11 km case pins). The wide shot is solved against the camera the draw uses from its first frame (the final browse-state tilt perspective), not the live one. The zoom never goes above today's scale on the way out. A tap made while a move is in flight cancels it (`stopViewportAnimation`) and redirects from the current frame, so the camera settles on the last group tapped. The new slide starts from the origin and 3D pivot as last drawn (`nearbyRenderOriginPointNow`, `fromPivot`), read before the tween is stopped, so the user and the group do not cut on the retap frame. The wide shot is also taken when the group is in view but a plain pan at today's scale would leave the place being left behind the camera or off the rect (a user standing behind a group ahead of them). A group already inside the tilted view with both places still shown by a plain pan, and every flat (non-tilted) tap, keeps the staging described above (flat taps that are too far still take the single ease).
   **The camera itself fits the group's own member points, not the ring.** `nearbyCameraFitPoints` (`js/app.js`, read by `ensureOverviewTargetsVisible` for the flat path and by `maxNearbyHeadingUpScale` for tilt/heading-up — one shared source, so both camera paths get this for free) checks `state.clusterExpanded` first and, when set, returns `expandedClusterFitPoints(group)` — the group's own (`itemsByType`'s) world points — instead of `walkingRadiusCirclePoints()`. Before this, the camera fit the ring every time, and the ring's own floor (`WALKING_RADIUS_TIGHT_MIN_MINUTES`, ~21m) capped how far in it could ever zoom: a group tighter than that floor — two veteran trees a couple of metres apart, unremarkable in a dense patch of forest — never visually separated no matter how many times its badge was tapped, since each tap re-narrowed `state.clusterExpanded` correctly but kept framing the same floor-sized ring, so the same unsplit badge just redrew in the same spot (reported as "I get down to a cluster that does not expand"). Fitting the group's own points instead lets the camera zoom in as far as separating them needs, through the same `applyBoundsToViewport` path (and its 220×-of-base zoom ceiling) `fitToPoints` always used. **One tap splits the group.** A bounding-box fit alone only zooms about 3×, which leaves a dense group (a thousand trees across ~130 px) as one badge, so the next tap landed on another badge. The camera therefore also has a minimum scale, `expandedClusterMinScale` (`js/app.js`): the smallest scale between the base fit scale and the 220× ceiling at which `clusterSplitScale` (`js/renderer.js`) finds the group's own members no longer forming a single marker. It runs `buildMapMarkers` on the members alone at each candidate scale (a log-space bisection, at most 12 builds plus the two end checks, in a throwaway memory context so the live map's marker memory is untouched) and the answer is cached per tapped group. The flat path (`ensureOverviewTargetsVisible`) passes it into `minScale`; the heading-up/tilt path raises `maxScale` in `alignHeadingUpNavigationViewport` to it (compensating for the heading-up scale buffer), both pivoted on the group's centre so the group stays centred. If the members never split inside the ceiling (they stand on one spot) the ordinary fit is kept. The probe projects flat, so under tilt a group may still need a further zoom. Grouping geometry, pin drawing and the item set are unchanged. This is not a reversion to the discarded "fit the item cluster" design the comment on `nearbyCameraFitPoints` warns about: that one re-solved every frame against whichever matches happened to be nearest, which chased and re-zoomed as the set or the compass heading changed. This point set is a fixed snapshot taken at the moment of a deliberate tap, never recomputed until the next one, so there is nothing to chase.
3. **The Nearby list and the map pins both narrow to exactly the tapped group's own members** — not a fresh within-radius scan from the new anchor. `overviewItemsForActiveFilter` (`js/app.js`) checks `state.clusterExpanded` first and, when set, returns `expandedClusterOverviewEntries(group, latitude, longitude)` — one entry per item of the group (read through `clusterItemsByType`), each carrying its real distance from the new anchor, instead of running `nearbyTreesWithinDistance`/the other within-radius queries at all. `buildNearbyIconLookup` (`js/renderer.js`) does the same for the map's own pin set. A scan can't promise the count the badge just showed: the radius from point 1 routinely reaches past the group's own farthest member into whatever else is standing nearby in a dense patch of forest (its floor and grid-rounding alone can double a tight cluster's radius on their own), and a large candidate pool resamples differently after the anchor/radius change the tap just made (`MAX_MAP_TREES` sampling, `buildFullNearbyIconLookup`, `js/renderer.js`) — either of which can silently swap in trees that were never part of what was tapped. Reading the group's own items directly is the only way the list and the badge that opened it agree. The group can still re-cluster into smaller (or further mega) badges at the new zoom — `findClusterHit` keeps working against the narrowed lookup, so a still-dense expanded view offers one more level of drill-down rather than flattening straight to individual pins — but the *underlying* item count behind that narrower view never grows or shrinks on the way in. `state.nearestItemsCount` (10) still caps how many of the group's own members the list actually renders without scrolling, same cap every other Nearby view has; a cluster bigger than that is fully on the map (and in `overviewItemsForActiveFilter`'s return value) but not all individually listed. `selectOverview` (`js/inspector.js`) is what actually rebuilds the list's rendered markup from that data on every `refreshNearbyRadiusView` call (compass ticks, GPS fixes, a resized radius, a cluster tap) — it used to refuse to run at all while `state.clusterExpanded` was set (`if (state.clusterExpanded) return;`, a leftover from the removed cluster-detail screen, where that guard correctly stopped an ambient Nearby refresh from clobbering the separate screen showing over it). With no separate screen left to protect, that guard just stopped the Nearby list from ever re-rendering once a cluster expanded it — the data layer above was already correct, but the DOM stayed on whatever was shown before the tap. Removed; a cluster tap's own `selectOverview()` call (via `refreshNearbyRadiusView`) now actually replaces the markup, same as every other Nearby refresh.

Single-item clusters fall through to the normal `findHit` individual-item selection path.

**Leaving an expanded group.** `state.clusterExpanded` is cleared by every one of the existing ways to leave the Nearby view a tap landed on: tapping open ground (`focusNearbyOnMapPoint`), dragging or wheel-zooming the map, selecting an individual item, dismissing the anchor bar (`clearNearbyAnchor`), and `goToInitialView`'s own reset. The browser back/forward button leaves it through the router: `urlMatchesCurrentScreen` (`js/router.js`) returns false while a group is expanded unless the history entry the browser is now on was itself written for that exact group (`historyEntryDescribesExpandedCluster`) — the exact-membership view has no URL of its own (only the anchor's own `near=<lat>,<lon>`, and the address bar never carries the borrowed radius: `searchStringForPath` writes `state.preClusterWalkingDistanceMinutes` while expanded) — so landing on any other entry makes `applyRouteFromUrl` run `applyRouteToScreen`, which drops to a plain, unexpanded Nearby view at the restored anchor before looking at what the URL says. **Back/Forward restores a group.** Every history entry snapshots the group in effect when it was written, as plain data in `history.state` (`nearbyAnchorSnapshot` → `clusterHistorySnapshot`, `js/router.js`): the member keys per category (the same `SELECTION_ROUTES` keys a `#tree=`/`#place=` link uses, never live item objects), the radius in effect, and the pre-cluster radius. `restoreNearbyAnchorFromHistory` (`js/nav.js`) rebuilds the group from loaded data (`clusterFromHistorySnapshot`) when it lands on such an entry — after Back from a place picked from the group's list or from the map, after Forward, via the inspector's back arrow, and one level at a time through nested sub-clusters — re-expanding the same members at the same radius, with the list and map narrowed as before and the real radius still stashed for the later exit. The camera makes the single ease to the group's framing (no later refit follows, so the restore animates itself). If any member no longer exists in the loaded data the entry falls back to the plain anchor view. A stored entry is untrusted: on restore both radii are clamped into the range a radius can take (0.25 to 30 minutes, `clampedWalkingRadius`), so a stale or damaged entry can never put the ring out of range; a radius that is not a number (a string included) sends the entry to the plain anchor view, and a pre-cluster radius that is not a number is treated as absent (the app's current stash is left as it is). Clamping is also applied when an entry is compared with the live group (`clusterSnapshotsMatch`), so a clamped entry counts as describing the group already on screen and is not restored again on every route pass. A group of more than `CLUSTER_HISTORY_MAX_MEMBERS` (200) members in total is not snapshotted: its entry stores the plain anchor, so Back shows the plain view rather than the group, and no history entry carries an unbounded key list. Every history write that can carry the snapshot goes through `writeHistoryEntry` (`js/router.js`), which catches the browser's refusal (state size limit, rate limit): it retries once with the entry minus `cluster`, and if that also fails drops the write, so the tap or Back handler never throws (on that failure path one tap can leave two plain entries). A push dropped this way means the navigation does not happen: the URL and history stay as they were, `navigateInApp` re-reads that unchanged URL, and the tap does nothing, with no message to the reader. This is the same outcome as the browser refusing the write before this guard existed (where the tap threw and did nothing), not a new state; a retry or a visible error for it is a follow-up. Restoring over another screen clears it first, through the same helper `goToInitialView` uses (`clearSelectionForNearby`, `js/nav.js`): the camera pivot is captured before the basis flips, the selection handoff is abandoned (`selectionMapTransitionToken`, `selectionTransition` hold fields, manual camera override) so a pending `zoomToSelection` timer cannot start a second move, and Filters/Search (whose entries carry no group, because opening them leaves it) are closed. **Leaving a group on the same entry forgets it.** Dragging, wheel/pinch/slider resizing and a Nearby re-tap leave the group without a new history entry, so they rewrite that entry's snapshot without it (`exitClusterExpansion({ forgetInHistory: true })`, `refreshHistoryEntryAnchorSnapshot` in `js/router.js`): a later Back or Forward onto it shows the plain view the reader last saw, with their own radius. Callers that move to a new entry (picking a place, opening a screen) leave the old entry's group intact — that is what makes Back restore it. `clearNearbyAnchor` and the open-ground tap (`setNearbyAnchor`) each push a new history entry, so they leave the old entry's group intact and do not need to forget it. **Every distinct group gets its own entry.** If the entry for the current URL does not already describe the expanded group (a sub-group with the same centre as its parent, or a group centred exactly on a plain browse anchor), `pushNearbyAnchorHistory` forces a push rather than replacing the snapshot, so Back steps through each level and never overwrites a plain entry. A fresh load of a shared `near=` URL never restores a group: the expanded view is not in the URL, so it shows plain Nearby. While expanded, a `?radius=` read from the URL (`applyRadiusFromQuery`) updates the stashed real radius, not the borrowed one. Apart from Back/Forward, which go through the router, every one of the exits listed at the start of this paragraph clears it through one shared helper, `exitClusterExpansion()` (`js/nav.js`): a no-op when nothing is expanded, otherwise it also restores `state.walkingDistanceMinutes` from `state.preClusterWalkingDistanceMinutes` — the radius that was in effect just before `focusNearbyOnClusterGroup` grew it to cover the group, stashed there (only on the way *into* the expansion, not on a nested drill-down into a sub-cluster) so leaving the exact-membership view also leaves behind the radius it borrowed, rather than leaving the ring permanently the tapped group's size. `applyWalkingRadiusChange` (the Settings slider, the pinch gesture) is the one caller that drops the group without restoring the radius (`exitClusterExpansion({ restoreRadius: false, forgetInHistory: true })`): deliberately resizing the ring to something other than what the tap framed is the user choosing a radius of their own right now, which must win over the stashed one, not be overwritten by it.
  - **The browser back button used to zoom to the wrong size, then not correct itself.** `restoreNearbyAnchorFromHistory` (`js/nav.js`) runs *before* the router call above that drops the group and restores the radius, so its own `refreshNearbyRadiusView({ animate: true })` used to ease the camera toward a target still sized for the about-to-be-dropped group. By the time the router's own, correctly-sized refit tried to start a moment later, `alignHeadingUpNavigationViewport` found a viewport animation already in flight (`selectionCameraTransitionActive`) and refused to override it — so the wrong tween was the only one that ever ran, and the camera settled at the group's radius instead of the restored one. Reported as the back button "zooming in and out a bit" rather than one steady zoom out. Fixed by having `restoreNearbyAnchorFromHistory` decide who owns the one ease. Leaving a group (the entry has none): if one is still expanded when it runs, it snaps instead of easing (invisible, since nothing has painted yet) and leaves the one real ease to the router's own, correctly-sized refit. Landing on an entry that has a group: it restores the group itself, and since the entry's URL then matches the screen the router has no refit to run, so the restore's own `refreshNearbyRadiusView({ animate: true })` is the single ease.

### Trees

- Overview trees are clustered with every other category by `buildMapMarkers` (see "Clustering"). Singletons use the rounded rectangular PNG pin at `MAP_ICON_SCALE_UNSELECTED` size; groups use the compact group marker anchored at the seed tree's own point. All map pins share one base size, `MAP_PNG_ICON_SIZE` (30 CSS px before the unselected/selected scale multipliers). Clustering is by screen proximity, not species. `clusterPreviewEntries` chooses a group's preview chips (one per category first; see "Clustering") in both flat and tilted views; tree species sharing artwork occupy one slot and species without dedicated artwork use the generic tree icon.
- A group containing trees uses the compact group marker with the exact count through 99 (see Clustering).
- Only markers whose members are all in the active overview set are drawn; `pinsHiddenBySelection` applies at the function level (all pins hidden when a location is selected).
- **Out-of-radius clusters render exactly like in-radius ones — no dimming.** They used to be drawn at 0.4 opacity. The walking-radius wash (see "Walking radius" above) already darkens everything beyond the ring, so a pin out there reads as outside it without being faded as well; the dim was a second signal for a fact the map had already made, and it landed on the pin — the one thing the user is trying to read out there. `buildNearbyIconLookup()` still returns the `outOfRadius` set recording the distinction, but nothing in the draw path reads it. Per-marker opacity from `markerOpacityFor()` (a non-matching place, a stale cow, a selection dimming everything else) is unaffected and still applies.
- Selected tree: full-size rounded rectangular PNG pin rendered by `drawSelectedOverlay` (species leaf icon or generic tree icon).
- **High-value cue.** A lone tree pin whose `communityTreeHighValue(tree)` is set (never checked, or verified once and waiting for a second check; see `spec-community.md`) is drawn with a gold glow (a stamped halo sprite) and a gold ring *behind* its artwork: `drawItemPin` passes the flag to `drawPngMapIcon`, which hands it to `drawMapPinShape`, which stamps a pre-rendered radial halo sprite (`highValueGlowSprite`, reach about 2.1 pin-head radii, built once, no per-frame gradient) and strokes the pin's own outline in gold before the white fill covers its inner half. It inherits the pin's `globalAlpha` (so it fades and dims with it), scales with `size` (dpr, `mapScale`, tilt) and is static. A cluster badge carries the same cue when at least one tree inside it is high value (`clusterHasHighValueTree`, memo hits only; landmarks, cows and paths in a mixed group never count), drawn by `drawClusterMarker` through the same `drawMapPinShape` flag and dimmed with the group's alpha. The selected tree's own pin (open card, or being headed to) keeps the same ring and glow while the tree is still high value, and loses it as soon as the walker has reported on it; Community marks never carry it; it adds no hit target, collision box or marker rectangle. The answer comes from a memo keyed by tree object, so the draw loop does no storage read.
- **Confirmed cue.** The quiet opposite of the high-value cue: a lone tree pin whose `communityTreeConfirmed(tree)` is true (the community has confirmed it: overlay entry `s: "confirmed"`, two or more agreeing verifies; see `spec-community.md`) is drawn with a faint, thin, static, muted green rim: `drawItemPin` passes `"confirmed"` in place of the gold flag, and `drawMapPinShape` strokes the pin's own outline (round joins, line width `max(1.25, size * 0.05)`) at about 0.5 alpha in the `--verified-green` colour (the rgb of `--tile-accent-rgb`, read once by `confirmedRingStyle`, with a fallback) before the white fill covers its inner half. No halo or glow, no animation. It shows wherever the pin is visible (not limited by walking radius), inherits the pin's `globalAlpha` and scales with `size`. It never appears on a pin that carries the gold cue or on a moved or questioned tree (a confirmed entry is neither, so `s: "confirmed"` alone keeps them apart), on a cluster badge (only gold marks a group), on Community marks, or on the first-location adventure tree's unselected pin; the selected tree's pin may carry it (`communityTreeConfirmed(tree, true)`). Nothing shows before the overlay has loaded or with Community off. The answer is memoised by tree object with the high-value memo, so the draw loop allocates nothing and reads no storage; it adds no hit target, collision box or marker rectangle.

### Landmarks

Category-specific rendering:

| Category | Pin | Background |
|----------|-----|------------|
| Pubs & bars | `beer` | Pulsing radial purple gradient |
| Cafés | `cafe` | Pulsing radial brown gradient |
| Restaurants | `restaurant` | Standard |
| Shops | `shop` | Standard |
| Bus stops | `bus` | Pulsing radial orange gradient |
| Underground | SVG roundel | Standard pointer, vector glyph instead of a PNG |
| National Rail | SVG logo | Standard pointer, vector glyph instead of a PNG |
| Blue plaques | `blue-plaques` | Standard |
| Plaques | `plaques` | Standard |
| Memorials | `landmark-memorial` | Standard |
| Monuments | `landmark-monument` | Standard |
| WWII | `wwII` | Standard |
| Churches | `church` | Standard |
| Education | `education` | Standard |
| Medicine | `medicine` | Standard |
| Campsites | `landmark-campsite` | Standard |
| Legends | `legends` | Standard |
| Literature | `literature` | Standard |
| Film/TV | `film` | Standard |
| Art | `art` | Standard |
| Gates / entrances / barriers | `gate` | Standard |
| Benches | `landmark-bench` | Standard |
| Cycle parking | `landmark-bicycle-parking` | Standard |
| Parking | `landmark-parking` | Standard |
| Toilets | `landmark-toilets` | Standard |
| Drinking water | `landmark-drinking-water` | Standard |
| Information | `landmark-information` | Standard |
| Archaeological | `landmark-archaeological` | Standard |
| Museums / attractions / follies | `landmark-museum` | Standard |
| Picnic sites | `landmark-picnic` | Standard |
| Viewpoints | `landmark-viewpoint` | Standard |
| Telephones | `landmark-telephone` | Standard |
| Taxis | `landmark-taxi` | Standard |
| Dry cleaning | `landmark-dry-cleaning` | Standard |
| Historic (catch-all) | `historic` | Standard |
| Untyped (`building=yes`) | plain dot in the pointer | Standard |

The table is in resolution order, and `placeIconSlug` (js/categories.js) is
the single definition of it, shared by the renderer, `landmarkClusterKey`,
`scripts/icon-audit.js` and the tests. It sweeps `PLACE_FILTER_PRIORITY`,
then the tag rules in `landmarkIconSlug`, then
`PLACE_FILTER_FALLBACK_PRIORITY`. That last list holds the keys that are
buckets rather than kinds of place: `historic`, which matches anything with a
historic flavour and would otherwise hand an archaeological site or a museum
its generic castle, and `monuments`, which is labelled "monuments and
memorials" and would give all 50 war memorials the standing-stone monument.
Held back, each place keeps its own pin and the chips still cover everything.

**`kind` names a label, `placeIconSlug` names an icon.** An overview entry's
`kind` (`resolvePlaceKind`, js/app.js) is the filter chip it is listed under
and feeds only the type label; it used to restate the classification order
itself and answer `"landmark"` for anything the filter predicates did not
claim, which the list then turned into a bare pushpin glyph. It now delegates
to `placeLabelFilterKey`. That is `placePrimaryFilterKey` mapped onto a chip:
`blue_plaques` leads the icon priority so a blue plaque draws the roundel, but
the only chip is "Plaques", and without the mapping all 62 would be labelled
"Place".

`PLACE_FILTER_TOPIC_PRIORITY` sits between the tag rules and the buckets and
holds the keys that describe what a folklore place is *about* rather than what
it is — `royal`, `celebrity_association`, `science`, `politics`, `theatre`,
`social_history`, in that order, vaguest last. No filter chip offers any of
them, so before this nothing reached `crown`, `celebrities`, `science`,
`politics` or `social-history` and their places all drew the broad bucket's
castle. They cannot go ahead of the tag rules: a viewpoint tagged `science` is
still a viewpoint.

The Nearby list and search results take their icon from the
same `placeIconSlug` (via `landmarkEmoji` in js/app.js), so a place shows the
same pin wherever it appears. `placePrimaryFilterKey` stays on the chip
vocabulary because it feeds the *type label*, and `filterMeta()` has no label
for a topic key — a royal site would read "Place" instead of "Historic sites".

**Pulsing radial background:** 2-second cycle sine wave oscillating between 0.3–0.8 opacity.

### Cows

- Rendered as cow PNG icon at map scale

### Waymarked Trails (path pins)

- When a waymarked trail appears in the overview list, a `waymarked` PNG icon pin is drawn at `path.point` (the path's label anchor, computed by `pathLabelAnchor`).
- Only drawn when the path has a valid `.point` and is in the active overview set.
- Paths without a `.point` are excluded from route lines and icons.
- When any location is selected, all path pins are hidden (`shouldDrawMapIcon` returns `false`).

### Water Features (water pins)

- When a water feature (pond, stream) appears in the overview list, a `ponds` PNG icon pin is drawn at `water.point` (centroid of polygon or midpoint of line).
- Only drawn when the water feature is in the active overview set.
- When any location is selected, all water pins are hidden (`shouldDrawMapIcon` returns `false`).

### User Location

- Blue pulsing circle at user's projected position
- Heading indicator when compass data available

---

## Selection & Highlight

### Selection Ring

When an item is selected, it gets a pulsing highlight overlay:

- Scale oscillates between 1.05× and 1.17× over 1.2-second cycle
- Adjusted for zoom level (reduced pulse when zoomed out)
- Arriving at a selected tree or place from outside adds one 0.7 s gold settle ring on the pin, drawn on the overlay canvas and stopped when done; skipped under `prefers-reduced-motion` (see Tree Details, Arrival line).

### Route Lines

- **Selected mode:** Dashed line from user → selected target, following the walkable road/path network when possible rather than cutting straight through whatever lies between them (buildings, fences, the lakes and fenced grazing areas inside the forest). `selectedRoutePoints(target)` (js/renderer.js) asks `findRoutePoints` (js/routing.js) for a route across the lazily-built routing graph (see "Routing Graph (Lazy, Derived)" in spec-data-fetching.md) and draws the returned point sequence as a single multi-segment dashed line.
  - **Where the route starts and ends.** The walker's own position snaps with a preference for the way they are heading: of two nodes about as near, the one ahead toward the destination wins over the one behind. The directional preference is bounded by the 250m connector limit: if its chosen start node is too far away, routing retries the nearest node on the main connected network before giving up. An explicitly supplied connector limit is respected. This also allows endpoints up to 250m from a mapped vertex on sparsely mapped stretches. The destination snaps to its nearest node only; pulling it toward the start as well could collapse both ends onto one node between them, which refuses the route. `nearestRoutingNode` and `findRoutePoints` (`js/routing.js`) are covered by `test/forest-finds.test.js`.
  - **The straight 2-point line is a fallback, never a placeholder.** It is drawn only once the
    graph is built and the search has genuinely failed: either endpoint too far from any mapped
    road/path (`maxSnapMetres`, 250m default), the two points on different connected parts of the
    network, or the only route found a pathological detour (`maxDetourRatio`, 4x the straight-line
    distance by default). While the graph is still building, `drawSelectedRoute` draws **nothing
    at all** — a crow-flies line that flicks over to a winding route a second later reads as the
    app changing its mind, and points the walker the wrong way in the meantime.
    `selectedRouteIsFallback(target)` is the predicate; `ensureRoutingGraph`'s completion handler
    (js/loader.js) already calls `requestDraw()`, so the line appears as soon as there is one to
    draw. `selectedRoutePoints` itself still *returns* the straight line throughout, because the
    distance chip and the camera fit need a figure to work from before routing resolves.
  - **The line always starts where the walker is standing now.** Only the route's *tail* — the
    junctions between here and the destination — is memoized (`state.selectedRouteCache.tail`);
    the head is re-read from `state.userLocation.point` on every call. Caching the whole point
    list left the line starting at the spot the journey began and trailing further behind the
    walker with every step. The tail is recomputed after ~20m of movement
    (`SELECTED_ROUTE_RECOMPUTE_MIN_METRES`), not on every GPS fix or animation frame.
  - The route line lives on the **main** canvas, which is only repainted when the viewport moves.
    While navigating with the camera settled, the `watchPosition` handler's heading-up branch
    therefore requests a full redraw whenever there is a selected target, not just when the
    viewport changed — otherwise the freshly-live head is computed and never painted.
  - Color: `rgba(179, 79, 49, 0.9)` with white halo
  - Line width: 3px + 3px halo
  - Dash: 10px on, 8px off

- **Overview mode:** no route lines. The Nearby/Filters/Settings/Report screens used to draw an
  ambient dashed line from the user to every nearby match; a fan of dotted lines to a dozen pins
  crowded the map and implied a walk the user had never chosen. A drawn route line now always
  means "this is the destination you selected". Direction and distance to everything nearby are
  carried by the pins themselves, the per-item bearing arrows in the Nearby list, and (while
  browsing a spot) the user cone described under "Walking radius" above.

### No off-ring user direction pointer

While the Nearby view browses a spot away from the real GPS fix, the "You" dot is frequently off
screen. Earlier versions planted a black triangle on the walking-radius ring's edge pointing back
at the user, labelled `You · {distance}` and tappable to return to the real location
(`drawUserDirectionFromAnchor` / `hitUserDirectionPointer`). **It has been removed.** Three other
signals already say the same thing and say it more quietly: the amber browse-anchor marker
(`drawNearbyAnchorMarker`), the cone from the dot to the ring (`nearbyUserCone`, see "Walking
radius" below), and the persistent `#nearbyAnchorBar` with its "Use my location" button, which is
also the way back. A tap out past the ring is now plain open ground again — it re-anchors the
browse point like any other tap outside the nearest area, rather than being swallowed by an
invisible control.

### Walking Radius Circle

- Shown in overview mode and on all four secondary screens — search, filter, settings, and feedback/report (no selection, or a settings/report pseudo-selection)
- Dashed circle centered on user
- Radius = walking distance in minutes × walking speed
- Fill: `rgba(47, 114, 178, 0.07)`
- Stroke: `rgba(47, 114, 178, 0.45)`, dashed

---

## Inspector Panel

### Modes

1. **Overview mode** — nearest list + filter controls. Tapping a multi-item cluster stays in this same mode (no separate "cluster detail" screen or inspector title change) — it only moves the walking-radius ring and narrows the nearest list and the map to that tapped group's own members (`state.clusterExpanded`; see "Cluster tap interaction" below).
2. **Selected-detail mode** — details for selected tree/landmark/cow/path/road/railway
3. **Minimized mode** — collapsed header only, click to expand

- **The browser page title follows the live screen.** `updateDocumentTitle()` (`js/app.js`) keeps
  `document.title` aligned with the app's current content across SPA navigation. A category reads
  `Nearby <Category> in Epping Forest | Epping Forest Finds`; a selected place or other map item reads
  `<name> in Epping Forest | Epping Forest Finds`; the plain Nearby, Search, Filters, Feedback and Settings
  screens use their own titles. The category comes from `nearbyCategoryLabel()`: a category landing's own
  path, or on plain Nearby the saved filter set when it is exactly one subcategory. A whole group, several picks
  or mixed picks keep the plain Nearby title and list heading: the group name is dropped only from the title
  and the list heading, since the rail pills still show group labels on plain Nearby. A group's name shows in
  the title only on its landing page. The Nearby title (`#inspectorTitle`)
  and the list heading (`<Category> nearby`) use the same label. It runs for map selections, search results,
  deep links, back/forward navigation and server-rendered landings once the shared shell boots; generated SEO
  pages retain their route-specific static `<title>` before JavaScript runs (see spec-marketing.md § 6.6/6.7).

### Overview Content

- List of nearest items across active filter types
- `overviewItemsForActiveFilter()` (js/app.js) returns *every* match within the walking radius — except while `state.clusterExpanded` is set, when it instead returns exactly that tapped group's own members regardless of the radius (see "Cluster tap interaction" below) — memoized on origin/radius/active-filters/cow-refresh so it's only recomputed when one of those actually changes, not on every animation frame (buildNearbyIconLookup in js/renderer.js, which draws the map pins from this same list, is separately memoized the same way). Consumers cap it to what they can usefully show: this text list takes only the nearest `nearestItemsCount` entries; the map pins use the full list, bounded only by their own existing per-type render limits (e.g. `MAX_MAP_TREES`, 60). This split means growing the walking radius (via Settings or the pinch gesture below) reveals every newly-in-range item on the map, without the list turning into an unreadable wall of entries or the per-frame cost scaling with how much area is covered. Trees are dense enough that a plain nearest-60 cut always resolved to the same tight cluster around the user regardless of radius, defeating that "reveals more" promise — `buildNearbyIconLookup` (js/renderer.js) instead collects every in-radius tree candidate and takes an evenly-strided sample of 60 across that distance-sorted list (`sampleSpread`), so the fixed pin budget spreads from near to far instead of bunching at the near end. Every other type (landmarks, cows, paths, water) has no cap and genuinely renders the full in-radius set.
- **The origin this scan sorts/samples from is `stableNearbyOrigin()` (js/nav.js), not the raw GPS fix.** A real fix never holds perfectly still — even standing on one spot, especially under forest canopy, consecutive fixes wander by a few metres — and every wobble both changed `overviewItemsForActiveFilter`'s cache key and reshuffled the distance sort feeding `sampleSpread`'s capped tree sample, swapping which trees landed in "nearest 60" and reading as pins jumping while the phone sat still. `stableNearbyOrigin()` wraps `nearbyOrigin()` with a 15-metre hysteresis: it holds the last origin it returned until a new fix has moved more than that away, so GPS noise smaller than a real, deliberate step never reaches candidate selection. The walking-radius circle, the "You" dot, the compass, and real navigation-to-a-selection are unaffected and keep reading the live fix directly, same as `nearbyOrigin()` itself already keeps them separate from `state.nearbyAnchor`.
- If no active type has a result within the selected walking radius, show the closest available item for each active type and display a notice naming the selected walking-time radius.
- **The Nearby subtitle names the radius, not just the filter.** The scope text sits in `#inspectorType` directly beneath “Nearby”, in the same title-copy position as Search’s “Find anything on the map”, with no duplicate heading in the list. It updates when the radius or filters change and stays empty until location is available. Its layout reserves room for two lines, so the filter rail below does not move when a summary changes from one line to two; longer summaries are clamped to two lines with an ellipsis. With exactly one point filter active the heading also names the count within that radius, reading `{count} {Filter title} within {radius} walk` ("5 Pubs and bars within 5 min walk"). The count excludes out-of-radius fallback rows; when all matches are outside the radius it reads "0 Cows within 30 min walk", even though the nearest cows remain listed below the fallback notice. This answers the walker’s questions of how many and how far, which the count alone or the older filter-only "Trees within 5 min walk" left half-answered. This is the subtitle a `/nearby/<slug>` category page shows once a location fix lands, so it is also the most-read instance of this text. With several filters it is `Nearest selected filters within {radius} walk`, with none `Nearest within {radius} walk` — neither of those two carries a count, since there is no single category for a number to describe. When the radius toggle below is off (`state.showAllOutsideRadius`) there is no radius being applied, so the heading falls back to the `... around you` wording rather than naming a reach the list is not honouring. Filter titles are stored lower case because they read as a fragment everywhere else, so the heading capitalises the first letter. The subtitle uses the standard sentence-case screen description styling. While `state.userLocation.isDefault` (the High Beach stand-in, no real fix yet — see spec.md "No real location fix"), every one of these branches appends a trailing " of High Beach"/" around High Beach" instead of "you" — the one persistent explanation of what the list is actually measuring from, replacing what used to be a separate sentence at the top of the Nearby list body. **On a `/nearby/<slug>` landing page, the heading itself also names the category**: `landingPageCategoryLabel()` (`js/app.js`) resolves the current URL path to its subfilter or group label the same way `nearbyRailGroup()` does, and `selectOverview()` (`js/inspector.js`) uses it to set `#inspectorTitle` to "Nearby `<Category>`" (e.g. "Nearby Pubs & bars") instead of the plain "Nearby" every other arrival at this screen shows. `scripts/generate-find-pages.js`'s `inspectorHeadingHtml` sets the same heading, icon and type line statically off `page.label`/the same count-or-fallback phrasing, so a crawler or no-JS visitor sees the identical heading JS shows moments later — see spec-marketing.md § 6.6. The landing's server-rendered list is not rebuilt during boot (`selectOverview()` returns early while `_serverRenderedNearbyList` is set and there is no real fix, and the inspector no longer slides in on the first reveal), so the list never clears and repopulates. Bare `/nearby`'s generated index is kept the same way (`_staticNearbyIndex`, `serverRenderedNearbyListStillValid()`, `js/inspector.js`), but only while its filters are still the default set; any other filter set rebuilds the live list. A location request from that landing swaps the list to `showNearbyLocatingState()` until it resolves. So does any location request made while the Nearby list is empty (`locateUser`, `js/app.js`): the reader sees a "Requesting your location…" state in place of the blank list rather than nothing until the fix lands. A refusal restores the list.

**The Nearby header and rail are compact.** The Nearby title section has 12px above and 8px below, the subtitle sits 3px under the title and still reserves two lines (so the rail never moves when the summary changes length), the rail band is the one strip row (48px: seven round icons and the fold chevron, 44px-plus targets) between its two rules, and 6px sits between the band and the list. The loading skeleton (`nearbySkeletonHtml()`) draws the same one row (eight cells, or the slim bar's summary line and chevron when folded) at the same heights, so rows do not jump when the real rail replaces it. The generated `/nearby` and `/nearby/<slug>` pages put `nearby-overview` on `#inspector` in their markup, so the header and rail are the same height before the app boots as after.

**The Nearby category rail is a white band with a rule on each side.** On the mobile sheet the rail (`.filter-rail`, `css/inspector.css`) is white (`--panel`), set apart from the grey title and grip above it by its top rule. It carries a thin rule above and below its strip, card and meta row: the top rule is where the resize grip ends, the bottom rule separates the band from the list. The title's own bottom rule is hidden while the rail is present so the two do not double up. The rail is sticky at the top of the scroller, which sits directly beneath the grip, so when the list is scrolled the band pins to that edge and the grip-to-band separation stays put. The pinned band never covers the list's scrollbar: its thumb stays visible as it passes the band.
- The walking-time chip (`overviewCategoryContentHtml()`: it leads the list, directly under the rail, when there is no category label, and sits beside the category heading, not inside it, when there is one) doubles as a **radius filter toggle** (`data-action="toggle-radius"`). When active (green, `aria-pressed="true"`), only items within the walking radius are shown (`state.showAllOutsideRadius = false`). When inactive (grey, `aria-pressed="false"`), items across all distances are shown (up to 10 nearest per type) with no fallback notice. Clicking toggles `state.showAllOutsideRadius` and triggers a full `selectOverview()` re-render.
- **Out-of-radius rows sit under a label.** When a selected type has nothing inside the walking radius, its nearest match(es) are listed as out-of-radius (greyed, `.nearest-item.out-of-radius`). `renderNearestItemsWithBeyondLabel()` (`js/app.js`) lists every in-radius row first, then one `.nearest-beyond-label` reading "Outside the *N* min walk", then the out-of-radius rows. It splits by the `outOfRadius` flag, not by position, because heads-up ordering can interleave the two. The label appears whenever any out-of-radius row is listed, including mixed lists where other types are in range; the "Nothing found within…" notice still appears only when no type has an in-radius match. With the radius toggle off (`showAllOutsideRadius`) no row is flagged, so no label shows.
- **Rows you have reported on carry a clue.** When Community is on and the local store holds the user's own report for a tree or place row, `renderNearestItemsHtml()` (`js/app.js`) puts a small non-interactive `.nearest-community-slot` after the name: a shield with visually hidden "Verified by you" for a positive report (verified tree, confirmed place), or an alert with "Problem reported by you" for any other report. The user's own report wins the solid style. Other people's shared state also shows as a muted outlined shield or alert with a visible count and hidden "Verified by N people" / "Problem reported by N people" text (beside the solid clue when both exist). The slot is absent for other row kinds, with no report and no overlay entry, or with Community off. The slot is filled in place by `communityRefreshStatusSlots()`, so a new report or overlay updates visible rows without re-rendering the list.
- **Nearby row high-value cue.** A tree row that is high value (see `spec-community.md`) carries `is-high-value`: the map pin's gold ("worth checking") at a lighter weight, a 1px hairline at 0.45 alpha on a `::before` beneath the row's content with no glow or shadow, so it sits quietly under the category rail (issue #981), with no size change, static, and never together with `is-verified`, `is-reported`, `is-just-verified` or `is-just-reported`. Its clue slot holds visually hidden "Not checked yet" or "Needs a second check" (beside any "Verified by N people" clue), so the state is never colour only. `renderNearestItemsHtml()` renders it through `communityNearestRowStateClass`, and `communityRefreshStatusSlots()` keeps open rows in step (overlay arrives, report made, gate or account changes) without re-rendering the list. List order and heads-up ranking are unchanged; Search results and place pages do not carry it.
- **Nearby row check states.** A row whose item the user has verified (verified tree, confirmed place) carries `is-verified`: a quiet muted-forest-green border (`--verified-green`, the same green as the rows' hover border, drawn at 0.55 opacity; deliberately the calmer sage `rgb(47, 121, 83)`, not the map's brighter verified marker `#2f8a4f`, which the owner asked to move away from, while the amber does equal the map's "Reported wrong" marker) drawn on a pseudo-element beneath the row's content, with no background tint. A row whose item the user has reported as a problem (any other own status: no tree, moved, closed, renamed, wrong type, and so on) carries `is-reported` instead: the same 2px border at the same 0.55 in amber (`--reported-amber`, `214, 138, 12`, the map marker and legend colour; gold is the attention role, never red), so the two read as a pair. The two classes are exclusive because the own status is one value. Only the user's own report rings a row; other people's overlay state shows in the clue alone. The class is rendered with the row and kept in step by `communityRefreshStatusSlots()` (`communityNearestRowState()` decides which). A ring row's own 1px border is transparent at rest, hovered and pressed: the ring is drawn over it, so a coloured border underneath would tint it (the green hover border turned the amber ring olive). The `:is()` selectors in `css/inspector.css` out-rank the later `.nearest-item:hover`, `:active` and `.out-of-radius` rules by specificity, without `!important`; the row's fill, shadow and sink still change. Straight after a tree or place check the row for that item briefly carries `is-just-verified` (the border flashes in over ~240 ms, holds ~900 ms, settles over ~1.2 s to the resting border; the row scales to 1.015 and back over ~480 ms; the clue badge pulses to 1.3 with a small overshoot a beat later, with one expanding ring) or `is-just-reported` (the same pulses and the same single `nearest-wash` timing, with the border in amber; it ends on the resting amber ring the row already carries). The class is applied after the inspector's screen slide has finished, only while Nearby is on screen, and removed when the animation ends or is cancelled, or the list re-renders. Only opacity and transform animate. Under `prefers-reduced-motion` the row, badge and ring do not animate. The border is decorative: the shield or alert clue and its hidden text carry the state, so the border is never the only signal (resting contrast against white: amber about 1.7:1, green about 2.3:1). With reduced motion nothing animates: the border shows static at full strength for about 1.2 s, then rests.
- **Nearby row hover and pressed states.** A Nearby row, and the search results and related cards that reuse `.nearest-item`, take their states from the shared `--tile-*` tokens in `css/base.css`. Hover lifts the row 1px (no lift under `prefers-reduced-motion: reduce`; the fill and shadow still change, and a row without a ring also changes its border; a row with a ring (`is-verified` or `is-reported`, including beyond the radius) keeps its own border transparent so the ring stays untinted) onto the off-white `--surface-soft` fill with a 1px forest-green border at 0.32 alpha. Pressed (`:active`) reads as engaged, not dimmed: the row sinks (scale 0.985, a smaller shadow) into a light green-tinted fill (`--tile-press-bg`, `#e9f2ec`) with a deeper border (0.5 alpha), and its arrow circle takes a green tint so it still shows against the fill. A flat grey pressed fill reads as disabled, and the beyond-radius rows are grey, so a hovered `.out-of-radius` row's arrow circle takes a quiet green tint (`rgba(var(--tile-accent-rgb), 0.08)`, quieter than the inside row's hover disc; without it the later `.out-of-radius` arrow rule beat the hover rule and the arrow never changed), and a pressed `.out-of-radius` row has its own quieter feedback (a faint green fill, `--tile-press-bg-quiet` `#e8efea`, a 0.28-alpha border, and an arrow circle tinted at 0.1 alpha against the inside row's 0.16, which the grey `.out-of-radius .nearest-arrow` rule would otherwise keep a grey disc) and stays the quieter row. A verified or reported row is pressed (and hovered) the same way: its ring sits above the row's own fill and below its content. The name's ink and size and the transition are shared tokens too (`--tile-name-ink`, `--tile-name-size`, `--tile-transition`), used by the Your Finds tiles as well. Pressed and hover rules are plain `.nearest-item` rules loaded after `css/inspector.css`, so they also apply to a related card on a tree's or place's page, whose resting `box-shadow: none` they override. With reduced motion the pressed row does not scale, so the fill and border carry the feedback. Text on the pressed fill of a row inside the walking radius stays above 4.5:1. A beyond-radius (`.out-of-radius`) row is quieter without being dimmed as a whole: it has no row-level opacity (that dragged its text under 4.5:1), and says "quieter" with the neutral surface (`--surface-neutral`), a lighter border, an icon softened to 0.7 opacity (`.nearest-icon` only; images and glyphs are not text) and an arrow glyph in `--muted` against the inside row's darker `--tree`. Its name and muted `.nearest-meta` text stay at or above 4.5:1 against the row's actual fill at rest (about 5.1:1 for the meta text), hovered and pressed (about 4.9:1 on `--tile-press-bg-quiet`), and its arrow glyph is at least 3:1 against its disc at rest and pressed (about 5.1:1 and 4.4:1). A verified or reported ring on a beyond-radius row keeps its old rendered strength by drawing at 0.4675 (0.55 x the 0.85 the row used to apply) while resting. The Community screen's Your Finds tiles (`.community-log-item`) use the same `--tile-*` tokens and states, for the tiles that have a link (see `spec/spec-community.md`).
- **Heads-up ordering.** The list is ordered by a *heads-up score*, not by raw distance: `metres * (1 + HEADS_UP_BEHIND_PENALTY * (1 - cos(delta)) / 2)`, where `delta` is the angle between the compass heading the list is ordered by and the bearing from `nearbyOrigin()` to the item. Something dead ahead keeps its true distance, something dead behind counts as twice as far (`HEADS_UP_BEHIND_PENALTY` is 1), and the sides fall smoothly in between — so of two finds the same walk away, the one you are facing is listed first, while distance still dominates enough that a find at your back never drops below one more than twice as far ahead. `headsUpSortedEntries()` applies this to the *whole* in-radius set before the `nearestItemsCount` cap, so an item you are walking straight at can climb into the visible handful rather than being cut off by closer ones behind your shoulder; it returns a new array and never reorders the memoized `overviewItemsForActiveFilter()` result the map pins are drawn from. Items with no single coordinate (trails, water features) keep their plain distance rank. With no compass heading — desktop, or location without orientation — the list is plain nearest-first exactly as before.
- **The order follows you round, but does not churn.** The list is ordered by `state.nearbyListHeading`, a latched heading rather than the live smoothed one. `refreshNearbyListForHeading()` runs from the compass smoothing loop alongside `updateOverviewDirectionArrows()` (which spins the per-item arrows every frame regardless): it adopts the live heading, and re-renders via `selectOverview()`, only once the two differ by `HEADS_UP_REORDER_DEGREES` (12°). A deliberate turn crosses that in one movement; sensor noise and small sways never do, so the list does not shuffle under the user's thumb. The re-render reuses the existing FLIP reorder animation (`animateNearestItemReorder`, `js/inspector.js`), and `selectOverview()`'s own list-key check drops the re-render entirely when the new heading leaves the order unchanged. Losing the heading (sensor stall, or `goToInitialView` on a stale compass) clears the latch along with `state.compassHeading`.
- Each entry shows: icon, name, type label, and directional arrow. A place's
  icon comes from `placeIconSlug` via `landmarkEmoji`, the same resolver the
  map pin uses, so the two always agree; only the types with no per-place
  artwork (cows, trails, water) are drawn from the entry's `kind`.
- Each entry includes an always-visible combined distance + walk-time chip (`{distance} · {walk time}`) using the existing walking icon (`appIconHtml("walking", ...)`).
- Tree entries additionally show the physical **tag number** (`#<tagNumber>`) in the footer meta line. The footer meta line order is: **walk chip first** (`🚶 {distance} · {walk time}`), then the type label and tag number (`Tree · #15961`), so that all distance pills align to the left across all item types. The tag chip is omitted when the tree has no tag — including the register's `"0"` placeholder, which marks a record as untagged rather than tagged zero (see "Tree display name" in spec-data-fetching.md).
- `{distance}` is formatted by `formatDistance()`: whole metres below 1km (`850m`); above 1km, kilometres to 1 decimal place below 10km and to a whole number at 10km+, with a trailing `.0` trimmed (`1.5km`, `5km`, `12km`) — this keeps the unit and precision human-readable at both close and far range.
- Nearby bus-stop entries progressively append live stop-direction context to the stop name when available, so opposite-direction stops can be distinguished from the overview list before opening the detail view.
- The directional arrow element stores the item's fixed coordinates (`data-item-lat`, `data-item-lon`); bearing is computed live in `updateOverviewDirectionArrows()` from `state.userLocation` — never baked into the HTML template. This keeps the `listKey` stable across GPS updates, preventing unnecessary full re-renders and icon flash.
- Overview chrome uses generated PNG assets from `data/icons/` for the nearby title, walking-time chip and bus entries; these generated UI icons render at enlarged sizes after tight-cropping.
- All icon paths are declared in a single `ICON_PATHS` registry in `js/categories.js`. Adding an icon requires one line there; no other file needs editing. Tree species leaf icons use `treeSpeciesIconHtml(commonName, latinName)` for fuzzy name-to-icon matching.
- The main navigation is a full-width, four-column row in this order: Nearby, Search, Settings, Community (formerly Feedback; same `/feedback` route and `#reportToggle`), so the points pill on the card's top-right corner sits over the Community tab. Each button has a persistent text label and a simple 24px outline SVG (pin, magnifier, speech bubble, cog). Icons and labels are charcoal (`#263345`); the current screen uses a solid charcoal tile with white content and `aria-current="page"`. Hover uses a neutral grey surface; selected tiles have no drop shadow. Filters is not one of these four — see "Filter Panel" below for its own inline button and badge, next to the Nearby heading instead of this row.
- Navigation targets are at least 44px wide and 60px tall, sharing the available width even at 320px. Icon size and minimum height follow the existing icon scale. Labels are 0.625rem with -0.2px letter-spacing, sized to fit inside the narrowest (320px) column including the widest label ("Feedback"), so no label bleeds outside its own button. The row stays in normal layout flow; on phones it sits below the resize handle. Back retains its 30px glyph and 44px target on a separate row below navigation when needed. Back is enabled whenever the browser's back button would return to a screen of this app (`canGoBackInApp()`, `js/router.js`) or a browse anchor has been moved, on Nearby as on every other screen — so a Nearby-to-Nearby step, such as one `/nearby/<slug>/` landing to another, is undone by Back too. A fresh load reached by a same-site link (same-origin `document.referrer`, with history behind it) counts as that step; a link opened in a new tab or from elsewhere does not. A collapsed inspector hides that Back row and its content while retaining the entire labelled navigation.
- All `<img>` icons in the inspector panel use `loading="eager" decoding="sync"` so they render immediately on DOM insertion without a visible flash.
- Count controlled by `nearestItemsCount` dropdown (3/5/10/15/20/25)
- Filter panel toggle visible in overview mode

### Browsing Another Spot

Every screen that draws the walking-radius ring — the plain Nearby/overview screen *and*
Filter/Settings/Report — supports previewing what's near a different point on the map without
moving the real GPS fix:

- **Tap-to-relocate:** tapping open ground anywhere on the map sets `state.nearbyAnchor` to that
  point (`focusNearbyOnMapPoint`/`setNearbyAnchor` in `js/nav.js`), so the walking-radius ring
  and the nearby list move to the tapped spot. This works on Filter/Settings/Report too — they
  draw the same ring, and moving it must stay possible from them; neither this nor any other map
  tap ever dismisses the open screen itself. `state.userLocation` (the real GPS fix) is never
  modified. "Open ground" is any tap `findHit` does not resolve to a highlighted location (tree,
  place, cow, waymarked trail) or a street (road, railway) — background polygons (forest, nature
  designations, water bodies) are deliberately not hit-tested at all, so a tap inside the forest
  is a tap on open ground rather than a selectable "area" (the area detail view no longer
  exists). Distance from the current origin is not considered: a tap *inside* the current radius
  relocates the same way one far outside it does.
- **The browse anchor is carried in the URL hash as `near=<lat>,<lon>`**
  (`nearbyAnchorRouteValue` in `js/router-rules.js`, `currentScreenRoute` in `js/router.js`), so a browsed spot is shareable
  and survives a reload the same way a real selection's `#tree=<key>` does, instead of living
  only in `history.state` (which still separately covers undoing a move with the browser's own
  back button). Opening a `#near=` link — fresh, or via a hand-edited/`hashchange` fragment —
  resolves through `applyNearbyAnchorFromRoute` (`js/nav.js`), which calls the very
  `setNearbyAnchor` a tap does, so the result is identical to tapping that spot by hand.
- **Outside the nearest area, terrain relocates but location pins still open.** The walking-radius
  ring *is* the nearest area: the list and the highlighted locations live inside it. While the
  Nearby view is showing (`isOverviewScreenActive()`, which excludes Filter/Settings/Report — those
  deliberately frame the map wider than the ring to show where each selected kind lies, so "outside
  the ring" is most of what is on screen there and this rule would make almost any tap relocate), a
  tap beyond the ring on open ground, a street, or a trail, water or area hit relocates
  (`isOutsideNearestArea` in `js/nav.js`, measured from `nearbyOrigin()` so it follows the browse
  anchor once one is set). A *location pin* (tree, added tree, cow, landmark) is the exception: a
  pin that is drawn is always selectable, inside the ring or beyond it, so tapping a pin beyond the
  ring opens its detail and does not relocate the browse point to the tapped spot (selecting clears any browse anchor, as for in-ring pins). The relocation exists for streets and
  waymarked trails: their lines are terrain, drawn right across the map, so without it a tap into
  the out-of-radius corners of the Nearby screen opened a navigation view to whichever road ran
  through there instead of browsing that spot. In short, on Nearby: location pins (tree, added tree,
  cow, landmark) select wherever they are; path/trail, water and environment hits select inside
  the ring and move the browse point beyond it, except that far from the forest every location is
  selectable and a pan-reach pin (one the visitor has panned to, reached by free pan) is selectable
  too (`isFarFromForest()`, `isPanReachPin()`); streets and open ground never select and always move
  the browse point. Far from the forest (`isFarFromForest()`) the
  ring is centred on High Beach, so every location on screen opens instead (`handleMapClick`,
  `js/inspector.js`). Out-of-radius *pins* are only ever drawn when the radius filter is toggled off
  (`state.showAllOutsideRadius`) or as a fallback for a filter with nothing inside the ring; the
  nearby list is unaffected. The relocation rule does not apply once something is selected: from a
  selected-detail view, a tap on a street selects that street at any distance (there is no ring being
  shown to be outside of), and a tap on open ground returns to Nearby focused there, per the rule below.
- **Tap-to-relocate from a selection or an expanded group:** the same tap made while a location
  is selected, or while a group is expanded, also leaves that view — the anchor is set and
  `goToInitialView()` returns to Nearby framed on the tapped spot. The anchor is set *before*
  that call so its single re-fit already frames the new origin instead of fitting the old one
  and then animating a second time. A map tap never dismisses Filter/Settings/Report (see
  "Secondary Screens" below), but an open-ground tap does move their anchor, as above.
- **Selecting a real location resets the browse anchor.** Picking an actual tree, place, cow,
  road, path, railway or water feature — by map tap, from the Nearby list, from a search result,
  or via a deep link (`handleMapClick`/`focusOverviewItem` in `js/inspector.js`,
  `openSearchResult` in `js/map-search.js`, `showRoutedSelection` in `js/router.js`) — sets `state.nearbyAnchor` back to
  `null` before the selection is applied. Without this, a browsed spot survived invisibly behind
  the new selection (its map dot still drawn by `drawNearbyAnchorMarker`, since that function only
  checks `state.nearbyAnchor`, not `hasRealSelection()`) and Nearby silently reopened on the old
  browsed spot instead of the user's own location the next time it was shown. Tapping open ground
  from a selection is unaffected — that is the bullet above, a deliberate re-browse, not a
  selection.
- **Pinch-to-resize the radius:** a two-finger pinch on the map canvas while any screen that
  draws the ring is active (Nearby, or Filter/Report) scales `state.walkingDistanceMinutes` continuously (no fixed stops, and no rounding to a value grid — see "Walking-radius floor"
  above) — spreading fingers apart shrinks the radius (zoom in), pinching together grows it
  (zoom out), tracking the pinch distance ratio from where the gesture started. Each pointermove
  applies its raw value directly, so the ring tracks the gesture with no perceptible snap; only
  the displayed label rounds, to the nearest whole minute.
  **A zoom gesture hides the pins and calculates nothing item-related until it ends.**
  `zoomGestureLive()` (`js/nav.js`) is the one notion of "a zoom gesture is live": the set of
  inputs that called `beginZoomGesture(source)` and have not yet called `endZoomGesture(source)` —
  the radius pinch (`"pinch"`), the radius wheel glide (`"wheel"`, ended when the glide arrives, not
  when the 220ms settle timer fires; a further notch after arrival starts a new hide), Safari's
  gesture events (`"safari"`) and the map-scale wheel zoom glide (`"mapWheel"`, js/app.js), which runs
  whenever `zoomAt` runs, i.e. whenever `zoomInputResizesNearbyRadius()` is false (no location fix, a
  selection, search, other screens). `zoomAt` re-aiming its own glide keeps the gesture live (no
  reveal-then-hide per notch). Overlapping inputs keep it live until the last has ended.
  **Coalescing and the URL.** Pinch and Safari `gesturechange` only record the requested radius; it is
  applied once per animation frame and flushed synchronously (frame cancelled) when the gesture ends,
  so the final radius is exact. The `?radius=` URL is written once, at gesture end
  (`finishRadiusGesture`, errors from `history.replaceState` swallowed), never per tick.
  **Stuck-gesture safety net.** `endAllZoomGestures()` ends every live input when the page becomes
  hidden, blurs or pages out (dropping lost pointers), when the inspector enters another screen
  (`transitionInspectorBody`), and Safari's gesture has a 1500ms inactivity watchdog re-armed on each
  `gesturechange`; pins return and the list updates once. `pointercancel`/`lostpointercapture` end a
  pinch through the normal pointer path.
  `applyWalkingRadiusGesture` (`js/nav.js`) therefore does only canvas-cheap work on **every** tick:
  the ring's value and an instant (`animate:false`) camera re-fit (`ensureOverviewTargetsVisible`),
  so the base map, the ring, the user dot and the browse-anchor marker track the gesture at full
  pointer rate. While the gesture is live the in-radius item scan, the map-pin lookup rebuild, the
  marker grouping, the nearest-item rescan (`refreshNearestTreeForNearbyOrigin`) and the Nearby list
  re-render (`selectOverview`) do not run, and the list keeps its pre-gesture content untouched (it
  is not blanked, so the layout does not jump). The walking-radius floor is scanned once per gesture
  (`zoomGestureFloorMinutes`, on its first tick) and held for the duration of the
  gesture: a GPS fix or the walking glide moving the user mid-gesture never rescans it (that used to
  lift the floor above the radius being pinched to, zooming out against the fingers), while an
  active-filter change, new cow data, a newly chosen Nearby anchor or the visitor becoming (or
  ceasing to be) far from the forest, which swaps the origin for the High Beach stand-in, does (cheap key compare per
  tick). The floor is cleared when the gesture ends and the normal live floor resumes. The
  one list change is the "at floor" notice, patched in place (`patchFloorNoticeInPlace`, one element
  inserted, latched for the whole gesture so the live region is not re-announced when the floor is
  re-entered) and never a list re-render; patching invalidates the list's render key so the end
  render always removes it. The list is swapped once, at the end. The wheel's settle re-fit is
  instant (the glide already fitted the camera), so no camera move runs under the reveal. A settle
  or gesture end arriving after the user opened a selection does not refresh Nearby over it, and
  `endAllZoomGestures` also ends a pending wheel settle. The pinch's per-frame apply draws in that
  same frame. Exiting
  filter pins (`drawFilterTransitionPins`) follow the same shared fade; the outgoing selection set
  (`drawSelectionExitMarkers`) is not part of the radius hide and is never dimmed by it. Pan frames
  rewrite one reused translated marker array per build instead of allocating copies.
  **Marker grouping pause (programmatic transitions).** A zoom gesture is one reason for the pause
  below; a programmatic transition is the other, through the same state (`markerGroupingPaused()`,
  `js/nav.js`) and the same fade, frozen set and single reveal. Each reason is a named source
  (`"camera"`, `"originSlide"`, `"pan"`, plus the gesture sources), so overlapping ones give exactly one hide and
  one reveal and the pins return when the last ends. Rule, decided per transition from what changes:
  a `moveCamera` tween pauses when its scale changes by more than `MARKER_PAUSE_SCALE_RATIO` (1.1x,
  `js/app.js`) or it is a deliberate/cinematic arc (which dips the scale mid-flight); a programmatic
  pure pan never regroups and never hides (a user's free pan does pause, as its own `"pan"` source:
  see "Dragging the Nearby map pans it freely"). The threshold is its own constant, not the 0.5% same-target dedupe:
  grouping is hysteretic (a group splits only beyond `MARKER_SPLIT_BOX_FACTOR`, 1.25x, of the box that
  merged it), so a scale change well inside that (panel minimise/expand recentre, resize, GPS refit)
  does not split a remembered group and keeps its live pins; below the threshold the pins are rebuilt
  live with their grouping memory as usual. That is a bound, not a guarantee that nothing regroups:
  never-grouped pins near the merge boundary can still merge mid-move (with the usual join
  animation), and `resetMarkerGroupMemory()` on landing can re-form groups without a fade, including
  after a sub-threshold tween that did not pause. The landing reset is kept for every programmatic
  move because the resting layout must not depend on the path the camera took (see "When memory
  applies and when it is cleared"); that residual silent regroup is accepted. Every browse-origin
  slide (`startNearbyOriginTransition`) pauses, since it moves where the set is anchored and eases
  the scale. There is no gradual per-slide reveal and no separate "hold" mode: every transition,
  including a cluster tap, fades the old set out once and reveals the fresh set once. A compound
  transition (a cluster tap's slide with its staged pan then zoom, Back/forward mid-flight) holds the
  pause across every leg: the slide's pause ends only when the slide's own time has run out and no
  camera tween of its compound transition is still flying (`nearbyOriginSlideHoldsPause`, since
  `prepareCanvasForDraw` drops the slide object while a tween runs), so there is one hide at the start
  and one reveal after the last leg lands. A leg belongs to the transition when it started while the
  slide's time was running or chained from the landing of such a leg; an unrelated tween that starts
  after the slide has run out (a GPS or compass refit, a heading-up align) does not extend the hide.
  A place selected while the pins are hidden or leaving (grouping paused, or the fade heading below 1;
  `startCameraOriginTransition`) records no outgoing set, so `drawSelectionExitMarkers` does not repaint
  pins the user already watched leave. Pins caught fading back in still exit in order, starting from the
  opacity they were last seen at (`outgoingStartOpacity`) rather than jumping to full.
  The slide object lives only for the slide itself (`nearbyRevealInProgress`); the frame it
  lands on runs the last forced align, so the walking-radius circle does not twitch, and no later
  frames are spent. A snapped `moveCamera` hides nothing; a tween replaced by the next keeps one
  continuous pause and continues from the current opacity; one cancelled by the user
  (`stopViewportAnimation`) reveals. `reconcileMarkerPauses` (before the frame's fade is sampled in
  `draw`, again inside the frame, and inside `markerGroupingPaused`) drops a pause whose tween
  or slide has gone, so pins cannot stay hidden and the frame that ends a pause paints the new fade.
  While paused nothing is built or tappable and no allocation is added (the `_frozenPaintView`
  reuse). A tap that lands on a marker still visibly painted during a programmatic pause is swallowed
  (`tapLandsOnFrozenPaintedMarker`, `handleMapClick`): it is not open ground, so an impatient
  double-tap on a badge cannot move the Nearby anchor. Once the fade-out has finished nothing is
  painted and a tap there is an ordinary open-ground tap; a live zoom gesture is unchanged. The
  selection transition stays in charge of its own markers (`mapHeld`, `drawSelectionExitMarkers`):
  a selection sets `mapHeld` before its camera move starts, so no camera pause starts while a real
  selection is held.
  **Pin transition.** At gesture start every pin and cluster leaves together in one fade
  (`ZOOM_PIN_FADE_OUT_MS`, 120ms, linear) applied as one shared opacity (`mapPinFadeOpacity()`) over
  the already-built set, which is frozen — not rebuilt — and re-projected through the live camera each
  frame so it stays on its ground. At zero nothing is built or painted on the main canvas or the
  heading-up/tilt overlay path, and `buildActiveMapMarkers` returns no markers, so nothing is
  tappable. When the last input ends (`endNearbyRadiusPinch`/`endNearbyRadiusWheel`/
  `endNearbyRadiusGesture`) the full `refreshNearbyRadiusView` runs once with the default
  `animate:true` camera settle — items are calculated once, the list swapped once, and the new set
  arrives together in one ease-out reveal (`ZOOM_PIN_REVEAL_MS`, 220ms, `easeOutCubic`; no stagger, no
  scale). Cluster join animations are settled silently so they do not play on top of the reveal. A
  gesture that starts mid-reveal, or ends mid-fade, continues from the current opacity (the duration
  scales with the distance left), and a run of wheel notches is one hide and one reveal. Under
  `prefers-reduced-motion` there are no fades: hidden during, shown after. The end handler skips
  `selectOverview()` on a secondary screen so resizing from Settings doesn't throw that screen's own
  content away. Pinch is ignored over a real selection, which replaces the
  map view entirely, and cancels/ignores any in-progress single-finger drag.
  Releasing either finger of a **multi-touch** gesture never registers as a map tap
  (`state.multiTouchOccurred`, set as soon as a second pointer goes down and cleared only once
  every finger is off the glass) — that holds even where the radius pinch itself is ignored,
  which is what stops a two-finger gesture over a selected location from releasing as a tap on
  open ground and dropping the selection. When a multi-touch gesture drops back to **one**
  finger, the pan is handed to the finger still down (`beginMapDrag`, re-seeded from that
  pointer's current position so the map doesn't jump by however far the two-finger gesture
  travelled). The second pointer going down sets `state.dragging = false` and nothing used to
  set it back, so the map went completely dead under a finger that was still on the glass and
  the user had to lift off entirely and start again.
- **Walking-radius floor:** the radius cannot be pinched (or, on the Settings slider below,
  dragged) below `walkingRadiusFloorMinutes(origin)` (`js/nav.js`) — the distance to the
  nearest real item respecting active filters (`nearestFallbackEntriesForActiveFilter`, same
  priority the "nothing in radius" list fallback uses), plus a 15% buffer
  (`WALKING_RADIUS_FLOOR_BUFFER`) so that item settles clearly inside the ring rather than on
  its edge. Falls back to `WALKING_RADIUS_MIN_MINUTES` (1) with no origin or nothing to measure
  against — that fallback is *not* a limit on zooming in: a real nearest item takes the floor
  all the way down to `WALKING_RADIUS_TIGHT_MIN_MINUTES` (0.25 min, ~21 m), so a find a few
  seconds away can be closed right in on, ring and camera together. The camera follows because
  the Nearby fit frames the ring and nothing else (see "Heading-up nearby mode" below).
  The floor itself is rounded *up* onto a grid — `WALKING_RADIUS_STEP_MINUTES` (0.5) at a minute
  and above, `WALKING_RADIUS_FINE_STEP_MINUTES` (0.25) below it, where half-minute steps would be
  a third of what is left (`walkingMinutesStep`/`ceilWalkingMinutes`) — so it can never land just
  inside the nearest real item. The radius itself, though, is never snapped to that grid: a pinch
  or wheel gesture (see below) applies the continuous value it computes directly, so the ring
  tracks the gesture smoothly instead of jumping between stops. Only the Settings slider still
  steps along that grid, since it is a native `<input type="range">` with its own `step`
  attribute (`roundWalkingMinutes`). Sub-minute radii are shown in seconds ("15 sec"); everywhere
  else the continuous minutes value is rounded to the nearest whole minute for display —
  `formatWalkingRadius()` is what every user-facing radius label goes through.
  At either zoom limit, one consistent crimson garnet light sits exactly on the clear
  circle's boundary, independently of the inset decorative rim. Its hue is deliberately
  cooler (about 350 degrees) than the orange-leaning terracotta selected and error reds
  (about 10 degrees), so it reads as a lit boundary rather than a stock error state; it is
  also separate from the gold rim. A 2.5 CSS px core (#B42840) carries one 0.8 CSS px pale
  specular (#FFC8BA at 50% of the light) on its inner lip, deliberately translucent (56-60% opacity) so it reads as a soft light rather than a hard stroke, over
  a garnet halo that runs from #AA233C beside the core on the inner side to a deeper #961E36
  outside, so it holds over both light and dark terrain; the halo varies only slightly to
  avoid a flashing appearance.
  It feathers approximately 6 CSS px inward and 20 CSS px outward on the same eased
  (smoothstep) falloff flat and tilted (tilt composites its stacked strokes to that exact
  coverage), leaving the centre clear. A 120ms arrival makes brief wheel attempts visible. Held input
  breathes slowly over 1500ms (500ms gathering, 1000ms settling), with a narrow halo gain
  of 18–23% of core opacity. Reduced motion uses a steady 60% core and static halo.
  The radius stays fixed. Backing off or ending a pinch fades over 260ms with a smooth
  cosine release; re-entry preserves brightness and halo phase. Wheel feedback remains
  continuous across normal notches: the list still settles at 220ms, but the light has its
  own extra 380ms grace, giving 600ms of input quiet before release. A new attempt cancels
  that pending release without restarting the breath. Pointer interruption, blur, hiding
  the page or moving back into range cancels the grace and releases immediately.
  The limit light paints above the radar wash and below pins and labels, preserving its hue
  under tilt. The animation redraws only the overlay, coalesces with terrain/compass frames, and stops
  when hidden or faded out. The existing Nearby and Settings floor notes use muted guidance
  text rather than error red, and have no entry motion with reduced motion.
  Non-navigation list refreshes from data, GPS, heading or nearby controls wait until the
  active radius gesture ends, so the list and its existing floor note are not replaced
  mid-gesture. The final refresh uses the latest data.
  While a pinch is actively pinned at the floor, `state.walkingRadiusAtFloor` is true
  and `overviewNearestHtml()` shows a transient "nothing closer to show" notice
  (`.walk-radius-floor-notice`). The flag clears on backoff or release; the existing notice
  stays in place until the gesture's final refresh removes it, avoiding repeated announcements.
  The notice lives in the Nearby list, so its in-place patch is skipped on
  Filter/Settings/Report — there is nothing there to refresh. On the
  Settings slider, the same floor is enforced natively via the `<input type="range">`'s own
  `min` attribute (rounded up onto the value grid, since a range input steps from its own `min`)
  with a matching `step`, and a `#settingsWalkMinsFloorNote` appears when the *person* moves the slider
  to it (slider input, preset, or the pinch/wheel/Safari gesture ending at the floor; `syncSettingsWalkSlider({ userChange: true })`). It is always rendered hidden, so opening Settings with the radius already at the floor shows nothing, and automatic changes (grow-back, cluster expansion/restore, floor reconcile on open) may hide it but never reveal it. That form is built when the screen opens (its floor read from a cache that checks its own inputs), so a radius changed from *outside* it --
  the pinch gesture (which engages over Settings too) or the automatic grow-back below -- writes
  the new value, floor, step and label back into it via `syncSettingsWalkSlider()` (`js/nav.js`).
  It is deliberately not called from `refreshNearbyRadiusView`, which a live slider drag runs
  through on every `input`: writing the value back mid-drag would tug the thumb under the finger.
- **Community zooms the map, never the radius.** The Community screen draws no ring, so on it a two-finger
  pinch, Safari's trackpad gesture, a trackpad pinch and the wheel all zoom the map camera about the fingers or
  cursor and never change `state.walkingDistanceMinutes` (`zoomInputResizesNearbyRadius()` is false there).
  With the user at the forest the gesture is a free pan from the first touch (`communityTakesGestures`, the
  same path as a selected place) and the recentre button is the way back; a user far from the forest has no
  anchored camera, so `startFreePanPinch` does not begin a free pan and the pinch just zooms the map where it
  is. Every Community zoom input (wheel, trackpad pinch, Safari gesture, two fingers), in the forest or
  far from it, shares one clamp (`freePanScaleFloor`/`freePanScaleCeiling`; `zoomAtNow` uses it whenever a
  free pan or the Community screen is open), so zooming out then in is symmetric and either input recovers
  the other's extreme. `mapGestureZoomsCamera()` is the one gate for the pinch and Safari gesture: it ends a
  free pan that has just lost eligibility before the zoom starts in place. A free-pan pinch records the screen
  it began on and `reconcileFreePan` ends it when that screen is left, whether or not a free pan exists.
  Leaving Community after a zoom refits Nearby as usual, and going on to Settings or Search refits to that screen's ring framing (below). Settings,
  Search and Filters still draw the ring, so their pinch and wheel still resize it.
- **The camera follows the ring while it is resized, on every screen that draws it.** On Settings, Filters,
  Report and Search the opening fit also reaches past the ring for the nearest match of each selected filter
  (`nearestSelectedFilterPoints`) and, under Search, the camera is otherwise held. That reach does not move with the
  radius, so a pinch, wheel or Settings slider drag used to change `state.walkingDistanceMinutes` while the map stayed
  put. Every radius change from those inputs (`applyWalkingRadiusGesture`, `finishRadiusGesture`, the slider) now
  refits with `ringOnly` (`ensureOverviewTargetsVisible` -> `alignHeadingUpNavigationViewport`, `js/app.js`): the fit
  is the ring alone and Search's camera hold is lifted for that refit, so the map zooms with the ring as on Nearby.
  Opening a screen, a GPS fix and a filter change keep the survey fit, and Nearby's exact-membership framing is
  unchanged. Covered by `10-secondary-screen-camera.spec.js`.
- **Opening a ring screen from a moved camera refits.** When the screen changes under a free pan (Nearby panned or
  zoomed, or a Community zoom in the forest) to a screen that draws the ring (Settings, Filters, Search, Report),
  `reconcileFreePan` (`js/nav.js`) ends the pan with the fade (`endFreePan({ fade: true })`, so pan-reach pins and the
  ring come back once the camera has landed) and eases to the screen's own framing in one move: the ring's framing
  (`ringOnly`) for Settings, Filters, Search and Report alike: opening any of them from an un-panned Nearby leaves the
  camera where it is, and the survey reach would zoom out to the nearest match of every selected filter, so the ring's
  framing is the nearest a panned map can land to that. The user, the ring and no stale recentre
  button are on screen instead of blank zoomed-in ground. A camera that was never panned keeps its framing when Nearby
  opens Settings, as before. A radius gesture on Settings, Filters or Report frames the ring alone on every frame of the
  gesture, including the frames after it goes quiet (the entry blend), so the scale follows the radius.
- **Wheel and trackpad resize the ring (`updateNearbyRadiusWheel`, js/nav.js).** The canvas wheel
  handler routes to the radius gesture on exactly the screens the two-finger pinch engages on
  (`wheelResizesNearbyRadius()`: a user location plus `isOverviewScreenActive()` or
  `secondaryScreenActive()`); anywhere else it falls through to the old `zoomAt()` map zoom.
  `deltaY < 0` (zoom in) shrinks the radius, matching both the pinch's direction and what the
  wheel used to do to the map. Deltas are normalised to pixels first (`normalizeWheelPixels`
  handles Firefox's line mode and page mode), then applied as `Math.exp(pixels * rate)` —
  `WHEEL_RADIUS_RATE_PER_PIXEL` puts a ~100px wheel notch at the 1.22x step the map zoom took,
  and a trackpad pinch (reported as ctrl+wheel, in far smaller deltas) multiplies that rate by
  `TRACKPAD_PINCH_RATE_MULTIPLIER` so a whole pinch is worth a whole pinch. The running value
  accumulates unrounded in `state.wheelRadiusTargetMinutes` (the radius the wheel is heading
  for), and the applied radius glides to it every animation frame (`stepRadiusChase`; see "Wheel
  and trackpad zoom glides" under Zoom & Input), `state.wheelRadiusMinutes` being the applied
  value — the radius is never snapped to a value grid, so a run of small trackpad deltas moves
  the ring continuously. The target is clamped to the floor/maximum, unlike the pinch's own
  base, because a wheel only accumulates — an unclamped value would make the user scroll back
  through everything they overshot before the ring moved; a request below the floor sets
  `state.wheelRadiusOvershoot` so the glide still raises the floor notice on arrival.
  A wheel has no pointerup, so the gesture ends `WHEEL_RADIUS_SETTLE_MS` (220ms) after the glide
  has arrived (not merely after the last event) (`endNearbyRadiusWheel`), which is where the settling animation, the cleared floor notice
  and the Settings-slider sync happen — the same things `endNearbyRadiusPinch` does on lift-off.
  Both gestures share one body, `applyWalkingRadiusGesture(rawMinutes)`, which does the clamp,
  the at-floor flag, the grid snap and the apply, and returns the floor it used so the wheel can
  clamp its running value without a second nearest-item scan. Before actually applying a changed
  value it also calls `exitClusterExpansion({ restoreRadius: false, forgetInHistory: true })` — same reasoning as
  `applyWalkingRadiusChange` (the Settings slider): resizing the ring mid-gesture is the user
  choosing a radius of their own, which an expanded cluster's exact-membership view can no
  longer promise once that choice is made. Without this, pinching or wheeling over an expanded
  cluster changed `state.walkingDistanceMinutes` (and the ring's own drawn size) on every move
  while `nearbyCameraFitPoints`/`overviewItemsForActiveFilter` kept fitting and listing the
  tapped group's own members regardless — the camera and list silently stopped tracking the
  gesture.
- **Safari's trackpad pinch** does not arrive as a ctrl+wheel at all: it comes as
  `gesturestart`/`gesturechange`/`gestureend` carrying a cumulative `scale`, which is the same
  ratio the two-finger pinch already speaks in, so `startNearbyRadiusGesture`/
  `updateNearbyRadiusGesture`/`endNearbyRadiusGesture` (js/nav.js) map it straight onto
  `applyWalkingRadiusGesture` from a `state.gestureRadiusBaseMinutes` baseline — measured from
  where the gesture began, so returning the fingers returns the radius. Only Safari fires these
  events, so the handlers are inert everywhere else, and the Playwright projects (Chromium) can
  only cover this path in unit tests.
  A repeated `gesturestart` while a Safari-owned (`"gesture"`-kind) free-pan pinch is live re-bases it
  (`baseScale`, `baseDistance` and the anchored world point are taken from the current camera), because
  Safari's cumulative `scale` restarts at 1; the camera does not jump back toward the first base. A frame
  stall longer than `RADIUS_ENTRY_NEW_GESTURE_GAP_MS` (400ms) inside a live radius gesture continues the
  entry blend (`beginRadiusEntryView`) rather than restarting it; only a gap after that gesture ended starts
  a new entry.
  **On a phone, Safari also fires these for a two-finger pinch.** iOS sends `gesture*` events *and*
  pointer events for the same fingers. Whichever source starts the camera pinch first owns it
  (`state.freePanPinch.kind`: `"pointers"` or `"gesture"`); the other never steals, re-times or ends
  it. The 1.5s gesture idle watchdog guards only a `"gesture"` pinch (a `gestureend` that never
  comes), so a long pointer pinch keeps zooming for as long as the fingers stay down and ends only
  when they lift. `pointerup`/`pointercancel`/`lostpointercapture` end only a `"pointers"` pinch (a
  gesture pinch ends on `gestureend` or its watchdog). One exception: if Safari's `gesturestart` arrived while the pointer pinch was live (iOS: pointers, then gesture events, then `pointercancel` as the browser claims the touches), and Safari has not sent `gestureend` yet, the pinch is handed to the gesture events when the pointers end (a `gestureend` while the pointers are down, or a later `gesturestart`, re-bases or cancels the hand-over, so a clean lift always ends the pinch at once). While a gesture-owned pinch is live, a finger left on the glass after the other lifts does not pan (it waits for the gesture to end and then pans only after moving past the hand-over slop, from where the map then is, so there is no jump), and if `gestureend` arrives with two fingers still down the pointers take the pinch over at once (`gestureBaseScale`, the camera scale at `gesturestart`) and the watchdog guards it from then on. While a pointer pinch is live the `gesture*`
  events are still `preventDefault`ed so Safari does not page-zoom. Covered in `66-map-free-pan.spec.js`
  by synthetic pointer plus gesture events over more than 1.5s.
- **Automatic grow-back:** a radius closed down onto one find becomes an empty circle as soon as
  the user walks away from it, so every GPS fix runs `ensureWalkingRadiusCoversNearest()`
  (`js/nav.js`, called from the `watchPosition` handler in `ensureLocationWatch`, js/app.js).
  When the ring holds nothing — `nearbyRadiusIsEmpty()`, which reads the memoized in-radius scan
  and its `state.overviewOutsideRadiusFallback` flag rather than measuring again — the radius is
  lifted to the current floor, i.e. just past the nearest remaining highlighted location (never while the
  trees layer is still loading, `treesLoading()`: the nearest chunk may simply not have
  arrived, and the ring would stay wider for good once it did; places are not waited for, they land
  too late; the check is re-run once, with the
  same overview refresh as a fix, by `resumeWalkingRadiusGrowBackAfterTrees` once the loaded trees are
  in `state.trees` and only when a fix has been seen, so a stationary reader is not left waiting for the
  next fix and a reader with no fix is never grown), and the
  camera zooms out with it through the usual `refreshNearbyRadiusView` fit. It is **grow-only and
  floor-only**: a deliberately wide radius is never pulled back in, and a ring that still has
  something in it is never touched. It stands down entirely while a pinch is live
  (`state.pinchActive`) or any zoom gesture is live (`zoomGestureLive()`), while a browse-origin slide is animating
  (`nearbyOriginTransitionActive()`, whose whole point is that the ring holds still), and behind a
  real selection or an expanded cluster, which `refreshNearbyRadiusView` would otherwise replace
  with the Nearby list — each is re-checked on the next fix.
- **Relocating slides the map, not the circle.** A browse-anchor move is animated by
  interpolating the *origin* (`nearbyRenderOriginPoint`/`startNearbyOriginTransition`,
  js/app.js) over `NEARBY_ORIGIN_TRANSITION_MS` (520ms, moveCamera's cubic ease-in-out)
  while the camera keeps `cameraOriginPoint()` pinned at the focus — so the walking-radius circle
  sits still on screen and the map slides underneath it. The camera is re-derived from the
  interpolated origin every frame in `prepareCanvasForDraw`; `setNearbyAnchor`/`clearNearbyAnchor`
  therefore pass `animate: false` and must not also animate the viewport.
  - Animating the camera instead — the obvious way round — snaps the circle to the tapped point
    on the first frame (the origin changes at once) and then drags it back to the centre as the
    camera catches up. The circle is what the view is about; the map is what should move.
  - Only rendering follows the interpolated origin. `nearbyOrigin()` jumps straight to the new
    anchor, so the nearby list, the highlighted set and hit testing describe the destination
    immediately instead of being recomputed against a moving point every frame.
  - The interpolated value is **frozen per frame** (`_nearbyRenderOriginCache`, cleared wherever
    `_tiltProjectionCache` is, plus on `startNearbyOriginTransition`). Without that, the camera
    is solved from the origin as it was at the top of the frame while the circle is drawn from
    the origin a whole map-draw later — tens of milliseconds on a dense frame — so the circle
    lands slightly off the focus it is pinned to, which is a visible wobble on exactly the
    motion this exists to smooth.
  - **The old pins leave and the new set arrives once, through the shared pin fade.** The slide is a
    programmatic marker pause (see "Marker grouping pause"); the older gradual per-slide ramp
    (`nearbyRevealOpacity`) is gone. The transition object lives for the slide itself. On the frame the
    slide lands the camera is re-derived one last time: `nearbyRenderOriginPoint()` snaps from the
    interpolated origin to the final one the moment the slide ends, so that forced fit keeps the ring,
    the one thing the slide exists to hold still, from twitching on landing. The "You" dot is exempt: it is the user's real position, not
    part of the nearby set.
  - In 3D the pivot fraction also differs between the first-person and browsing cases (0.94 at
    max tilt vs 0.5, see below), so `tiltRampedAnchor` eases between them across the same slide
    rather than jerking the whole view up or down the screen on one frame. The transition
    records whether it started from a browsed spot (`fromBrowsing`), so hopping between two
    browsed spots keeps the centred pivot throughout instead of dipping toward the first-person
    anchor and back.
  - **The 3D zoom is eased across the same crossing.** The two pivots come with two different
    scale fits: first-person lets the behind half of the ring run off the bottom edge
    (`excludeBehindDuringTilt`) and then frames past its sides (`NEARBY_TILT_FIT_ZOOM`), browsing
    frames the whole ring. Which one applies flips the frame the anchor is set, a whole slide
    before the pivot has moved to where the browse rule makes sense — solved as-is, that put the
    behind half into a fit still anchored near the bottom edge, which is exactly the collapse
    the first-person rule exists to avoid, so the map
    zoomed out several-fold on one frame and crept back in over the slide. `maxNearbyHeadingUpScale`
    instead solves each end in its own consistent pivot-and-rule pair (`nearbyPivotFitScale`,
    `nearbyPivotAnchorFraction`) and blends the two scales on the slide's own easing, so the zoom
    starts at exactly what was on screen, lands on the browse fit, and passes through nothing
    neither end would have chosen. The same applies in reverse when the anchor is cleared.
    Mid-slide framing is therefore deliberately between the two: the whole-ring rule below
    describes the settled browse view.
  - **The blend above is for continuous, un-animated per-frame tracking only — a one-shot
    `animate:true` call must bypass it and solve straight for the slide's destination.**
    `focusNearbyOnClusterGroup`/`restoreNearbyAnchorFromHistory` both call
    `refreshNearbyRadiusView({animate:true})`, which reaches `alignHeadingUpNavigationViewport`
    exactly once and hands its result to `moveCamera` as a *fixed* tween target — but
    `maxNearbyHeadingUpScale`, `tiltRampedAnchor`/`nearbyNavigationFocusPoint`, `cameraOriginPoint`
    and `nearbyCameraFitPoints`/`walkingRadiusCirclePoints` (the ring's own origin) all read
    `nearbyOriginTransitionEasedProgress()`, which is still ~0 the instant the slide starts.
    Sampled once at that instant, the "fixed" tween target came out close to the slide's
    *starting* framing, not its destination — invisible without tilt (where first-person and
    browsing framings barely differ) but, with tilt engaged, dramatically different: the
    ahead-only first-person fit is far tighter than the full-ring browsing fit the slide actually
    lands on, and its camera-distance/perspective maths (`headingUpFitTiltCamera`/
    `tiltPerspectivePx`/`tiltAvailableAheadCssPx`) is driven by the same live anchor fraction. The
    next un-animated per-frame call (`prepareCanvasForDraw`'s own re-derive, unblocked the instant
    the tween's `state.viewportAnimationTo` cleared) then recomputed the real, un-blended
    destination and snapped straight to it — reported from the field as "clicking on a cluster
    ... it seems to zoom past the location and then snap back to it", and, on the reverse
    crossing, "when you click back the camera angle seems to go down and then snap". Fixed with a
    `useFinalBrowseState` flag threaded through every function above: an `animate:true` caller
    passes `true` (scoped to the nearby branch only — selected navigation's own basis-switch ease,
    `cameraOriginPoint`'s `state.cameraOriginTransition`, is a different, still-wanted slide), which
    skips straight to each function's `to`/settled branch, so the tween itself already eases toward
    where the slide is actually going and the later un-animated call has nothing left to correct.
    A plain, continuously-re-invoked un-animated call (the compass tick, `prepareCanvasForDraw`'s
    own re-derive) still gets the blended, progress-tracking value exactly as before.
- **Relocating reframes; it never zooms out.** The Nearby camera anchors `nearbyOrigin().point`
  at the focus point and sizes itself to the walking-radius ring, so moving the browse anchor
  slides the same view onto the new spot: same scale, ring the same size, origin at the same
  place on screen. Getting that right means the *scale fit* has to measure its points from the
  same origin the camera anchors — `maxScaleForHeadingUpPoints` takes an `originPoint` option
  (defaulting to the real GPS fix, which is what selected navigation always wants) and
  `maxNearbyHeadingUpScale` passes `nearbyOrigin().point`. Previously the fit stayed on the real
  fix while the camera centred the anchor, so an off-centre ring was measured as if it sat
  hundreds of metres to one side and the scale collapsed to squeeze that into the rect — and
  since each relocation re-ran the same calculation from further out, repeated browsing walked
  the Nearby view out to whole-forest scale a tap at a time.
- **`nearbyOrigin()`** (`js/nav.js`) is the single seam this feature relies on: it returns
  `state.nearbyAnchor` if set, else `state.userLocation`, and is read by the walking-radius
  circle, the nearby list/camera-fit pipeline (`overviewItemsForActiveFilter`,
  `nearbyCameraFitPoints`, `maxNearbyHeadingUpScale`, `alignHeadingUpNavigationViewport`'s
  nearby branch), and the anchor marker. Everything else — the "You" dot, compass heading, bearing arrows, and distance/
  navigation for an actually-selected item — always reads `state.userLocation` directly and is
  unaffected by browsing. Filter/Settings/Report read `nearbyOrigin()` like every other screen:
  they draw the same ring around the same anchor, so scanning their lists and pins from the raw
  GPS fix instead left the ring centred on the browsed spot while the matches inside it came
  from wherever the user was actually standing.
- **Returning to the real location:** while a browse anchor is set, `#nearbyAnchorBar` shows a
  "Showing places near where you tapped" notice (or "Showing places near <place name>" when the
  browse point came from a place's own inspector, carried as the anchor's `label`, which also rides
  along in a related link's `near=` route as `label=`) with a **Use my location**
  (`data-action="reset-nearby-anchor"`) button that clears `state.nearbyAnchor`
  (`clearNearbyAnchor`) and re-renders/re-fits back to the real GPS fix. Far from the forest the
  button is hidden, since the view is centred on High Beach whatever the real fix says. The bar is an inset
  card in the brand greens. When a browse anchor is set it animates in: the space above the
  sheet content opens first (~560ms, height and margins grow from nothing), then just before it
  finishes the card fades in with a slight scale pop, so the content below does not jump down in
  one step. When the anchor clears it plays the same animation in reverse: the card fades and
  shrinks away (~380ms), then the space collapses (~560ms, starting before the card finishes), and
  `hidden` is set only once that ends (`hideNearbyAnchorBar`, `js/nav.js`). No animation under
  `prefers-reduced-motion`; the bar hides at once. Its button is a pill-shaped primary button with a locate icon (38px
  tap target; the icon is dropped below 360px wide), and an amber badge before the text mirrors
  the browse-anchor marker on the map. On the mobile sheet it starts below the drag handle. The bar lives in the
  inspector *chrome* (between the header and the tools row), not in the Nearby list's HTML, so
  it survives the body swap that opening Filters, Settings or Report performs — all three keep
  drawing the ring around the browsed spot behind them, and while the notice was part of the
  list, opening any of them left the user browsing with nothing on screen offering to undo it.
  `updateNearbyAnchorBar()` (js/nav.js) is called from `setInspectorSelectionChrome` (every
  screen change routes through it), from `refreshNearbyRadiusView` (every anchor/radius change)
  and from `focusNearbyOnMapPoint`'s exit-a-selection branch; it hides the bar only for a real
  selection (`hasRealSelection`), which replaces the whole map view anyway. The plain Nearby
  screen also shows the inspector's own back arrow (`#inspectorBack`) whenever
  `state.nearbyAnchor` is set (`selectOverview`'s `showBack` argument) — the same chevron every
  other screen uses, wired to the same `navigateBack()`, so it retraces the anchor move
  (`pushNearbyAnchorHistory`) exactly like the browser's own back button does. It disappears
  again once the anchor clears, whether via **Use my location** or the arrow itself.
- **One camera origin (`cameraOriginPoint`, js/app.js).** The point the camera anchors at its
  focus, the point the scale fit measures its points from, the pivot the heading-up rotation
  turns about, and the pivot the 3D perspective projects around are all the same point:
  `state.userLocation.point` while navigating to a selected destination, `nearbyOrigin().point`
  otherwise. Everything that needs "where is the camera" reads this rather than
  `state.userLocation.point` directly — `alignHeadingUpNavigationViewport`,
  `maxNearbyHeadingUpScale`, `tiltProjection`, `tiltRotatedHeadingOffset`, `worldToScreenFlat`,
  `worldToScreenForOverlay`, `screenToWorld`, and `updateHeadingUpCanvasRotationTransform`.
  They used to disagree the moment a browse anchor was set: the camera centred the anchor while
  the fit, the rotation pivot and the tilt projection stayed on the GPS fix, so the ring was
  fitted as if it sat far off to one side, rotation swung it across the screen as the compass
  moved, and in 3D it was projected around a pivot that had itself gone off screen.
  - **The basis itself can flip between two calls** — a selection is made or cleared, switching
    `cameraOriginPoint()` outright from `nearbyOrigin().point` to `state.userLocation.point` or
    back — with no slide of its own the way a browse-anchor move already gets from
    `nearbyRenderOriginPoint()`. Left alone, the rotation pivot and tilt projection jump straight
    to the new basis on the very next frame, before the selection's own camera ease even starts
    (`zoomToSelection` can start its camera a moment later, after the outgoing pins have been revealed) — most visible
    selecting an item while browsing a nearby area that is not nearby, since that is exactly when
    the two bases sit furthest apart: reported as "very jumpy". `state.cameraOriginTransition`
    smooths this the same way, over the same `NEARBY_ORIGIN_TRANSITION_MS`: `cameraOriginPoint()`
    eases in from wherever the pivot was last actually drawn rather than returning the new basis
    outright, and `startCameraOriginTransition()` (js/app.js) captures that "last drawn" point and
    starts the slide. It is called, before `state.selected` changes, from `handleMapClick` and
    `focusOverviewItem` (js/inspector.js), `openSearchResult` (entering a selection) and
    `goToInitialView` (js/nav.js, leaving one back to Nearby) — the same place in each flow
    `startNearbyOriginTransition` is called before `state.nearbyAnchor` changes. Every other way of
    leaving a selection for the Nearby view goes through `clearSelectionForNearby` (js/nav.js),
    which makes that call first and also abandons a pending selection handoff: a tap on a group
    badge while a place is selected, the place's "Everything within 15 min walk" button, a `near=`
    link or Back onto one (`applyNearbyAnchorFromRoute`), opening Search, and a group tap that
    closes Settings, Feedback or Community. Those callers clear this way only when something is selected
    (`clearSelectionForNearbyIfSelected`, or the same test in `openSearchScreen`); with nothing selected they keep the plain clear, so
    opening Search or a `near=` link does not end a free pan, clear the manual override or drop an
    in-flight Nearby slide. When a real selection was cleared, the captured origin is handed to the
    caller's one Nearby origin slide (`clearSelectionForNearbyIfSelected` returns it and drops the
    camera-origin transition), so the move is eased once, not twice nested, and still carries the
    Nearby slide's zoom ease and pin-fade pause; a group tap slides from the origin as drawn before
    the clear. A `near=` link therefore looks the same as the
    equivalent tap. The selection
    handoff keeps this camera continuity independent from marker visibility: Nearby hit targets
    and the browse ring switch away immediately, the outgoing pins leave in a short staggered
    fade, and the selected destination marker is revealed after that handoff.
- **Browsing is not a first-person view.** Three tilt behaviours exist to model standing
  somewhere and facing forward, and all three are suspended while a browse anchor is set, via
  the shared `tiltHidesWhatIsBehind()` (`!state.nearbyAnchor`):
  - `maxNearbyHeadingUpScale` stops passing `excludeBehindDuringTilt`, so the *whole*
    walking-radius ring is framed inside the available map area rather than letting its behind
    half run off the bottom edge, and `nearbyFirstPersonFitZoom()` returns 1 rather than
    `NEARBY_TILT_FIT_ZOOM`, so the ring is framed rather than zoomed past — a browsed spot has no
    "ahead" to walk into, and its whole nearest area has to stay on screen.
  - `tiltRampedAnchor` stops ramping the pivot toward the bottom of the screen
    (`HEADING_UP_ANCHOR_NEARBY_TILT`, 0.94) and pins it at the untilted centre
    (`HEADING_UP_ANCHOR_NEARBY`, 0.5), so the ring gets equal room above and below the pivot and
    is framed at a useful size instead of squeezed into the sliver below a bottom anchor —
    measured on a 375×812 phone at 49° of tilt, that is the difference between the ring filling
    the map area and it being roughly a third of the width.
  - `isBehindTiltHeading` and `tiltPinScale` stop culling roads/paths and collapsing pins behind
    the pivot, so the newly-framed half of the ring is not drawn as empty ground.

  **`radarRadiusForMetres(point, metres, toScreen)`** takes the projection to measure through,
  and it must be the same space the caller builds its geometry in. The tilted radar
  (`drawUserRadarOverlayTilted`) builds its arcs in flat, pre-perspective space and projects each
  arc point itself, so it passes `worldToScreenFlat`; measuring its radius through the full
  projection while placing its arcs flat mixed the two and inflated the cone — 6× on a browsed
  spot 1km from the user (114 CSS px for what should be 19), since the user sits far enough
  off-pivot there for the perspective divide to magnify the projected distance. The flat-map
  radar (`drawUserRadarMainCanvas`) keeps the default, which is correct because with tilt
  inactive the two projections are the same thing.

  One consequence to keep in mind when touching the overlay: because the heading rotation now
  pivots on the camera origin, the user's *raw* screen position is no longer where the user is
  drawn whenever a browse anchor is set. Anything positioning something at the user must use
  `worldToScreenFlat(state.userLocation.point)` (or `worldToScreenForOverlayTilted`), never
  `rawWorldToScreen`. `drawUserRadarOverlayTilted` did the latter — correct only while rotation
  pivoted on the user, since rotating a point about itself leaves it fixed — which left the 3D
  radar cone floating detached from the "You" dot it belongs to.

  The first-person case is untouched: standing where the camera is, the ground behind you still
  runs off the bottom edge and content behind you is still revealed by turning around, which is
  what keeps 3D from zooming out to about a third of what the visible half needs.

### Selected Detail Content

All selected detail screens with a distance pill (trees, places, cows, and paths) show an always-visible combined distance + walk-time chip (`{distance} · {walk time}`) using the walking icon. This chip is not expandable/tap-to-reveal and follows the same readable unit formatting (`formatDistance()`: metres below 1km, kilometres above 1km with trimmed precision).

The figure itself is the real road/path-following distance (and the walk time derived from it), matching the routed line described under "Route Lines" above, whenever that route is available -- not the straight-line/crow-flies distance. `selectedRouteMetres(target)` (js/renderer.js) sums the segment lengths of whatever `selectedRoutePoints(target)` currently returns, so it shares that function's memoization and its same fallback conditions; `updateSelectedDetailFields()` (js/app.js) uses this routed figure when it's available and falls back to the plain straight-line distance otherwise (graph still building, no route found, etc.), so the chip is never blank and never regresses below the previous behaviour. The chip is refreshed both on every GPS fix and the moment the routing graph finishes its lazy background build, so a selection made before the graph is ready still self-corrects from the straight-line figure to the routed one shortly after, without waiting for the next GPS fix.

The inspector's top row offers **Open in Maps** and **Share link** as icon-only controls (`openInMapsHtml`, `shareLocationHtml`, js/inspector.js): a map-pin and a share glyph, inline SVG, in square 30px buttons with the same 5px corner radius as the walking-distance chip beside them, with `aria-label` and `title` carrying the accessible name, so no visible text is needed. They share the `.detail-map-link--icon` modifier (css/inspector.css).

Any selected feature with an anchor coordinate (tree, place, cow, path, road, railway, water or
named area) also shows a **"Nearest"** section. When at least one location is inside the reader's
walking radius it includes an **"Everything"** card whose line reads "N locations within M min walk
of <name>", M being the reader's own walking radius (rounded through `formatWalkingRadius()`) and N
the count across every category within it (`nearbyWithinWalkHtml`, js/inspector.js). With no location
fix the card's line asks the reader to use their location to list them, and tapping it keeps the saved set
rather than listing every category (`focusNearbyWithinWalkMinutes`, js/nav.js); the card is not in
`.detail-top-row` alongside Open in Maps/Share: it shares the Nearby list's own `.nearest-item`
card styling (a `<button>`, since it drives a live state change rather than a navigation) instead
of the unrelated `.detail-map-link` pill those use. Every selected point with coordinates -- a `/find/`
business, a veteran tree, a cow, or a landmark with no page of its own -- gets the same headed
**Nearest** section and, where its category has a subfilter, a headed **Related** section
(`nearbySectionsHtml`, js/inspector.js), with the walk-radius card as the last Nearest entry. A
tree's Related section links its own category, a cow's its own, a water feature's Ponds & streams
category, and a business or landmark the category its `placePrimaryFilterKey` names. Related links
carry the selected feature's `near=<lat>,<lon>` browse anchor, and the reader's current walking radius as
`?radius=<minutes>`, so the category page they open uses the radius the card's count describes rather than the 30-minute
`/nearby/<slug>` landing default (`applyRadiusFromQuery`, `js/router.js`). The same applies to the Nearest category cards. It reuses the existing Nearby-browsing mechanism rather than
inventing a new one: tapping it drops the selection, moves the Nearby browse anchor to that exact
point (`setNearbyAnchor`'s own mechanism -- the same one a tap on open ground or a shared
`near=<lat>,<lon>` link already use), keeps the reader's own walking radius, and shows every category
rather than the saved filter set (the same override `/nearby?filters=false` gives, below). All are
applied as one state update and one refresh/history push (`focusNearbyWithinWalkMinutes`, js/nav.js), the same way a cluster tap folds
an anchor move and a radius change together, rather than calling `setNearbyAnchor` and
`applyWalkingRadiusChange` in turn and refreshing twice. The real GPS fix (`state.userLocation`)
is never moved by this -- only the browse anchor, exactly as any other anchor move works.

#### Tree Details

- Arrival line: for a selected tree or place (not cows, streets, trails, water, events or map features) with directions on, a status line (`.arrival-line`, announced through `#arrivalAnnounce`, see Accessibility, gold reward accent, check icon) under the distance row says "You've arrived" once the real fix is within the arrival radius (a tree's 10 m, the same reach as verifying it; a place's 40 m place reach), or "You're here" when the walker was already inside it at selection. It leaves only beyond 1.5x the radius, so GPS wobble does not flicker it. Walking in from outside also plays once per selection a one-shot settle ring on the selected pin (overlay canvas, about 0.7 s, no standing animation loop) and an arrival haptic; neither plays for "You're here", and the ring and haptic are skipped under reduced motion (which still spends the one celebration) and while the fix reports an accuracy worse than 25 m (the line itself still follows the arrival radius, like Verify); a crossing on such a coarse fix keeps its celebration, so the first accurate fix while still in range plays it once. The rules are pure functions in `js/arrival.js`.
- History line: under the measurements, one quiet line "Probably already growing when <event>." names the earliest event in a small generic table (`TREE_HISTORY_EVENTS`, `js/inspector.js`) that falls at least 5 years after the tree's estimated first year; no line when there is no age estimate or no event qualifies.
- Haptics: `appHaptic(name)` (`js/haptics.js`) is the single helper (rail, select, arrive, reward); it feature-detects `navigator.vibrate` or uses the native shell's haptics, never throws, and arrive and reward stay quiet under reduced motion.

- The species appears once in the heading beside the same species artwork used on the map and Nearby list (with the generic tree icon as fallback). Tree form sits in the subtitle, for example “Veteran tree · Pollard form”, instead of a separate card. The heading is followed by a prominent straight-edged physical tag and inline recorded status. Missing/zero tags display “No tag recorded”. Tag/status labels remain available to screen readers without extra visible headings or boxes.
- Walking distance, Maps and Share form a compact row with equal-height controls and at least 44px touch targets. The walking text and icon remain easy to read.
- Estimated age and Girth share a compact grid. The start year follows the age on the same line when it fits, wrapping as a whole when necessary; age and “years” stay together. Comments use a matching card. Text aligns left and cards size to their content without unnecessary minimum heights. Missing fields are omitted.
- Age, girth and comment cards remain text-only. Recorded Alive/Dead status has a small, fully opaque illustrated living/dead tree icon to the right of its text; unknown statuses keep their recorded text. Every location detail heading retains its map/category artwork. Functional walking, Maps, Share and community controls retain their icons.
- Facts precede named-tree notes, the community check, Nearest/Related, issue reporting and collapsed Technical data.
- Register fields: IDs, taxonomy, status, girth, metadata, comments, grid refs
- Enriched named-tree data: match metadata, folklore/historical notes, source links. A tree named in `data/named-trees.json` (see "Named Tree Stories" in `spec-data-fetching.md`) shows this "Named tree & folklore" section with its story bullets and source link(s) opening in a new tab; with no source coordinate the "Distance to source" row is omitted. A tree with no story shows no section.
- Tree inspector title artwork matches its map and Nearby species icon
- Live distance + walking time
- **Latin name** and **National tag** stay inside the collapsed "Technical data" accordion at the very bottom, after named-tree notes, nearby finds and the issue-report control. National tag is often blank or `0` and is distinct from the physical tag number.
- Distance uses the shared rounded display: whole metres below 1 km, one decimal below 10 km, then whole kilometres.

#### Place Details

- Name, category, address, contact, source
- Inspector title icon matches the map pin: a place resolves through `placeIconSlug` (via `landmarkEmoji`), other types through `filterKindEmoji`, with a glyph only where no artwork exists
- OSM attribution (only for OSM-sourced places)
- Live distance + walking time
- Bus stop selections append live departures when online; the departures block also shows a bus-stop direction summary (`Buses towards …`) using TfL stop metadata when available, otherwise a deduplicated summary of upcoming destination names for that stop only.
- The direction is only ever a place a bus is heading for, or wording such as `northbound`/`via …` from the stop's own flag. A compass bearing is never used: TfL's `bearing`, `CompassPoint` and similar metadata (`225`, `NE`, `north-east`) are discarded rather than shown, because a bearing tells a rider nothing they can act on. A stop with no usable direction shows no direction line, and its Nearby entry keeps its plain name.
- A place's detail header shows only the working Open in Maps and Share actions. Crawlable
  `/find/<slug>/` pages remain available through the site's landing-page and marketing links;
  the inspector does not render a separate Full details action. A `/find/<slug>/` address whose
  place was merged into another record answers with a permanent (301) redirect to the surviving
  place's page; the redirects are listed in `netlify.toml`.
- Opening hours (when known) and a `tel:`-linked phone number — see `spec-marketing.md` § 6.7,
  "Opening hours and a tappable phone number are not static-page-only".
- A `findSlug` place also shows a headed **Nearest** section (one card per category the reader has
  chosen -- `nearbyCardFilterKeys()`, js/inspector.js -- falling back to trees and cows when none are
  set, capped at six). Each card's line is a plain count from this place within the reader's walking
  radius: "43 trees within 30 min walk of The Foresters." or, with none close enough,
  "No cows within 30 min walk of The Foresters." (`nearbyCountCopy`, `countNearbyEntries`,
  js/inspector.js). Counts include only locations inside the selected walking radius; zero-result
  category cards and out-of-radius results are omitted rather than shown as a zero or a "further
  away" total. Counts take thousands separators, and the line wraps inside the card rather than
  truncating. A cows card is held back until cow positions are loaded,
  rather than reporting a zero; an already-open tree or place updates only its nearby-card slot when they first arrive
  (`refreshSelectedDetailForNearbyData`, js/app.js) so the card appears without reopening it. The same refresh runs when the background tree register finishes loading, so an already-open place gains its nearest-tree card. This patch keeps the surrounding detail and forms intact, preserves scroll position and does not replay screen entry or emit another view event. A headed **Related** section (its own category/group, with the same
  counted line for each) follows, both rendered as the same
  `.nearest-item` card — see `spec-marketing.md` § 6.7, "Related-content links, both
  server-rendered and live, as two headed sections". A `/find/` business also gets a headed
  **Places close by** section, placed above **Nearest** (`nearbyPlacesSectionHtml`, js/inspector.js): up to six other
  places with their own `/find/<slug>/` page within 1 km straight-line, nearest first, each a
  `.nearest-item` link with its distance and the place's category icon (a blue plaque shows the Plaques roundel, via `placeLabelFilterKey`). A `/find/<slug>/` landing keeps its server-rendered
  panel on screen until its own place is selected: `selectOverview()` does not paint the Nearby
  list over it while the place is still loading (`findLandingAwaitingPlace`, js/router.js), and the
  loader applies the place's selection as soon as its landmark arrives. Its Filters toggle stays hidden through that wait. Neither section names a data source for its
  distances (computed entirely from this site's own data, not fetched from anywhere). The
  nearest-tree and nearest-cow links both carry this place's own position via `/nearby/trees/`'s
  and `/nearby/cows/`'s own `near=<lat>,<lon>` anchor route, and every in-app link rendered into
  the inspector — these included — is a real SPA transition rather than a full page reload — see
  `spec-marketing.md` § 6.7, "The trees and cows links both carry the selected place's own
  position" and "Every in-app link rendered into the inspector is a real SPA transition".

#### Cow Details

- Serial number, type, direction (values without field names, in the same white details block and panel rhythm as a place, `.place-detail`)
- Last update timestamp
- Source attribution
- Inspector title icon: `cow.png`
- Live distance + walking time

#### Street (Road) Details

Tapping a street on the map opens the same navigation view a highlighted location does, not a
bare records list:

- Road type, name, reference, highway tag
- Every panel on a place's detail screen (action row, details table, community check, description, ledger note, nearby lists, report link) is a direct child of `.place-detail`, a flex column with one `--place-panel-gap` (16px) between panels. Empty or closed status slots take no room.
- A place's detail table (address, website, phone, opening hours) sits directly under the top action row, above the community check card. It is a white block (`.place-detail > dl:has(> .row--value-only)`) and shows the values without field names on the left, since the values say what they are (`detailsHtml(rows, { labels: false })`, `.row--value-only`, js/inspector.js). Event details keep their labels. The static `/find/<slug>/` panel matches it.
- The top row's Open in Maps and Share buttons sit as one group at the right (`.detail-top-actions`, `margin-left: auto`), and the walking pill has its own slot on the left (`data-live-field="distance"`). It starts as a loading chip (`.walk-chip--pending`: a spinner beside the walker). Once its figure is worked out (at least 450 ms after the place opens) it expands to its full width and the values slide in from the left (`.walk-chip--ready.walk-chip--enter`, `css/inspector.css`). The delayed completion follows the selected place’s stable identity, so a source or metadata refresh during loading does not leave the pill pending. Later updates swap the numbers without replaying that, and reduced-motion users get no animation. The actions never move when the pill renders.
- Live distance + walking time chip (`.detail-top-row`, the same `data-live-field="distance"`
  element the other navigable selections use)
- A street has no single position of its own, so `selectedCompassTarget()` (js/app.js) resolves
  a **street navigation target** for it: `roadNavTarget(road)` projects the user's position onto
  each of the road's own segments in world space and returns the nearest point as a pseudo-item
  (`{point, latitude, longitude, name}`). Everything downstream — the inspector compass arrow,
  the routed dashed line, the camera fit, heading-up navigation — then treats a street exactly
  like any other destination. The target is resolved lazily and cached on `state.selected`, both
  because `selectedRoutePoints`' memoization keys on target object identity (it must be the same
  object every frame) and because a street selected before the first GPS fix has nothing to
  measure from yet, so the attempt has to be repeatable. It stays fixed at the point that was
  nearest when the street was selected, the way any other destination stays put.
- The selected street itself keeps its existing pulsing overlay (`drawSelectedRoadOverlay`).
- A selected street also shows the shared Nearest section, anchored at its nearest geometry point; roads have no category filter, so they do not get a Related section.

#### Path, Water, Railway and Area Details

- Named waymarked paths, water features, railway lines and named environment areas use the same inspector selection model as other map features.
- Water, paths, roads, railways, community-added trees and named environment areas show a shared Nearest section whenever an anchor coordinate can be derived. Water features also show Related links for Ponds & streams/Nature; line and uncategorised area features have no false category relationship.
- Water labels and pins select the named water record; named nature/open-land/locality labels select a lightweight area detail view with its source and nearby context.

### Secondary Screens (Search, Filter, Settings, Report)

- **Nav screens are ready before they are tapped.** A tap on Search or Settings shows the screen's real content in the same task as the tap; the costly work behind them is done while the app idles (`prepareNavScreensWhenIdle`, `js/app.js`): the Search index (`ensureSearchIndex`) and Settings' walking-radius slider floor, which is the nearest find to the reader (`settingsFloorMinutes`, `js/settings.js`). The warm-up starts from the `finally` of `boot()` and again from `setLoadStep` (`js/loader.js`) when every dataset is done or failed; one run is in flight at a time, and a call that arrives during a run asks for one more pass when it ends. Each is a cache that compares what it was worked out from on every read (the reader's position, the active filters, and the identity and length of each dataset for the floor; the source arrays for the index), so a screen opened after a move, a filter change or a data refresh gets the value a fresh build would give, never a remembered one. The markup of every screen, Community included, is still built at the tap, because it carries state that changes (location status, account, tester ID, search text, contributions) and costs well under a millisecond once those two are cached; the per-open bindings and the account/contribution refreshes run on every open as before. A test taps Search and Settings on a 4x slower CPU and asserts the content is present with no wait, and a regression guard does the same for Community.

Settings groups preferences into rounded cards with a tinted walking-radius card, tree-reminder switch, About & updates, Account, and Privacy. The walking radius is set by the slider alone (no preset buttons or tick marks). Controls support keyboard focus and touch targets of at least 44px; existing consent, cookie, account, copy-ID, offline and scoped-refresh actions remain available.

Search, Settings, and Report share identical navigation behaviour, gated by the shared `secondaryScreenActive()` helper (`state.searchScreenOpen || state.selected?.type === "settings" || state.selected?.type === "report"`). Map setup is a modal over Nearby and does not participate in this secondary-screen state. Where the points below say "all three", Search is the third and behaves the same — except for its highlighted set and its camera, which fits only its own matches (see "Search's camera and highlighting" below):

- **Map canvas tap on open ground does not dismiss the screen**, but it *does* move the browse anchor, exactly as on Nearby. Only the Nearby button, the header back arrow and the URL return to overview. The Nearby button's rule on Nearby is set out in the Nearby button bullets of `spec.md`, not repeated here. The beyond-the-ring relocation rule (terrain, streets and open ground) is Nearby-only: these screens deliberately frame the map wider than the ring, so most of what is on screen is outside it.
- **Everything that removes or adjusts the browse anchor works here too.** All three screens draw the same walking-radius ring around the same `nearbyOrigin()`, and it would be incoherent for the ring to be visible and un-editable: the `#nearbyAnchorBar` "Use my location" control is inspector chrome and stays on screen across all of them, pinch-to-resize the radius engages here, and `overviewItemsForActiveFilter()` reads `nearbyOrigin()` so the matches inside the ring come from the spot the ring is actually drawn around.
- **Map icon set: the ring's contents, exactly as on Nearby, plus the nearest match of each selected filter.** `buildFullNearbyIconLookup()` (`js/renderer.js`) reads `overviewItemsForActiveFilter()` on every screen, so the highlighted locations are the ones inside the walking radius, scanned from `nearbyOrigin()` — and resizing the ring from any of these screens (the Settings slider, the two-finger pinch, the wheel/trackpad gesture, all of which engage here) re-derives what is highlighted, rather than redrawing the same circle with the same pins inside it. These screens differ from Nearby in one respect only: they additionally highlight the single nearest match of each selected filter when it falls *outside* the ring — `addNearestSelectedFilterReach()`, reading the same `nearestSelectedFilterEntries()` their camera fit reaches for (see below). Those items are drawn at full strength like every other pin (see "Out-of-radius clusters" above), an item already inside the ring is left to the in-radius pass rather than being re-added, and with the radius toggle off (`state.showAllOutsideRadius`) the reach is skipped entirely, since the unlimited set already holds those matches and nothing is out-of-radius on a screen state that is ignoring the radius. Without this the fit framed a match the map drew nothing for, so the zoom-out looked like it had reached for empty ground.
- **Camera fit on the secondary screens.** All three use the same "survey mode" camera fit (see Survey mode under Camera Behavior below) — the walking-radius ring plus the nearest match for each selected filter, so the view zooms out past the ring far enough to show that each selected kind exists and which way it lies, even when every one of them is outside the walking radius. Opening Filters (`openFiltersScreen`) triggers this fit with a 420ms animation. Opening Settings, Feedback (`openSettings`, `openReportModal`) or Search does not move the camera by itself, so moving between those screens keeps the current zoom; Search then fits its matches once the user types (see the fit bullet below). Every secondary screen (Filters, Search, Settings, Feedback, Community) holds the camera the same way while it is open: a plain GPS fix or heading-up compass tick leaves the map exactly where it was, so switching between the screens, or opening one from a zoomed-in place, never changes the view. `alignHeadingUpNavigationViewport` returns immediately for a call with neither `force` nor `animate` while `secondaryScreenActive()` is true (Search holds against every call, including forced ones). A deliberate refit still runs: the Settings radius slider and pinch, a filter change, opening Filters, and a layout change all pass `force` or `animate`. A window resize while heading-up is live under a secondary screen (including the on-screen keyboard opening on the Report form) is not one of those: it leaves the camera where it was, and closing the keyboard leaves it there too. Before this, a tick on Settings, Feedback or Filters re-fitted to the survey target, so opening one of them from a zoomed-in place and then getting a GPS fix snapped the map out to the ring. Because `nearestSelectedFilterPoints()` ignores the walking radius, this fit reaches filtered items beyond the radius, not just items within it; it measures "nearest" from `nearbyOrigin()`, the same origin the ring is drawn around and the in-radius scan runs from, so browsing a spot moves the reach with it. The items it reaches for are highlighted on the map too — see "Map icon set" above.
  - **Opening any of the four screens (Search included) also exits an expanded cluster** (`exitClusterExpansion()`, called at the top of `openFiltersScreen`/`openSettings`/`openReportModal`/`openSearchScreen`). `nearbyCameraFitPoints()` checks `state.clusterExpanded` before anything else (see "Cluster tap interaction" above), unconditionally — a cluster left expanded behind one of these screens narrowed this fit, and the ring's own radius, to the tapped group's own members regardless of `secondaryScreenActive()`, contradicting "identical across all three screens" above and showing the group's borrowed radius on the Settings slider as if it were the user's own setting.
- **Search results are drawn from the whole dataset, not the ring.** The other three screens are views of what is around you; Search is not, so its list is built by `searchMapFeatures()` over a name index of every named feature (`ensureSearchIndex`), independently of the walking radius and of the active filters. See "Search Screen" in `spec.md`.
- **Search fits the camera to its highlighted matches, and its highlighting is its own.** Every recompute of the results (`searchResultsHtml`, run on open and on each debounced keystroke) calls `updateSearchHighlight()`, which keeps `state.searchHighlightResults` to the top `SEARCH_HIGHLIGHT_LIMIT` (10) matches, nearest first (`searchMapFeatures()`'s own rank-then-distance sort, with distance measured from `nearbyOrigin()`), and re-draws the highlighted pins. It then schedules one animated camera fit (`fitCameraToSearchHighlights`, `js/map-search.js`) `SEARCH_CAMERA_FIT_DEBOUNCE_MS` (250 ms) after the last recompute, so the map does not chase every keystroke: `fitToPoints` over the highlighted matches' points (`searchResultPoint`) plus `nearbyOrigin()`, with `focusVisibleArea` and `assumeInspectorOpen` so they sit in the area the open Search panel leaves clear, including matches that started off screen. A cleared, whitespace-only or too-short query has no matches, cancels any pending fit and leaves the camera alone (`setSearchQuery` cancels the timer on every query change, immediately and not on the next frame's re-render, and the render arms a fresh one only for a query with matches, so retyping inside the debounce still gives one fit, for the final query; a phone whose frame arrives later than the 250 ms debounce therefore never flies the camera to the matches of a query the user has already replaced; a fit that has already landed before the change stays where it is); the fit is dropped if Search has closed by the time it fires.
  - **Matches outside the visible map are still listed.** Each row whose point lies outside `visibleCanvasRect()` (`searchResultOffMap()`, `js/map-search.js`) begins its walk-chip line with "Off the map". The list is not limited to what is on screen, so a search can find a match the user has to pan or zoom to reach.
  - Opening Search, Settings or Feedback leaves the camera where it was; the Nearby ring is only framed by Nearby itself and by Filters, as described above.
- **Search has no highlight styling of its own — it draws the map's ordinary pins, just narrowed to the matches.** `activeIconLookup()` (`js/renderer.js`) is what every pin-drawing pass and hit-test (`findHit`/`findClusterHit`, `js/inspector.js`) now call instead of `buildNearbyIconLookup()` directly: while Search is open with matches to show, it returns `buildSearchIconLookup()` — `state.searchHighlightResults` regrouped into the same `{tree, landmark, cow, path, water}` shape the Nearby lookup has — so a tree renders with its species icon, a pub with the beer glyph, exactly as anywhere else on the map, but *only* the matches are drawn; everything else in those categories is left out entirely rather than dimmed or ringed. Roads and railways aren't in this lookup — they're line features (`drawRoads`/`drawPaths`) drawn unconditionally regardless of screen, so a road or railway match is already on the map without needing one. With no query yet (or too short a query), `activeIconLookup()` falls back to the ordinary Nearby/Filter set.
- **Search's matches ignore the active category filters, on the map and in the list alike.** `buildSearchIconLookup()` bypasses `overviewItemsForActiveFilter()` (and so the walking radius) entirely, and `markerOpacityFor()` (`js/inspector.js`) returns full opacity for every kind while `state.searchScreenOpen` is true — a landmark or cow match is never dimmed to 0.3 for falling outside `state.overviewFilters`, the way it would be on Nearby. Search offers no control of its own to clear those filters — the inline filter toggle next to the Nearby heading (see "Filter Panel" below) is reachable in one tap from there instead, so Search no longer carries its own duplicate "Clear all filters" row.
- **Example searches on the empty Search screen.** With no query, `searchResultsHtml()` places five `<button type="button" data-search-example>` chips from `SEARCH_EXAMPLES` inside the dashed prompt box, under the prompt text, (`js/map-search.js`): Oak, Pub, Café, Cow and Forest Road, each with a decorative `aria-hidden` icon and its label as the accessible name. Tapping one (delegated on `#inspectorBody` in `js/nav.js`) fills `#mapSearchInput`, runs `setSearchQuery` and shows Clear and the results. The chips disappear once there is a query and return when the field is cleared. The "Still loading trees" note still comes first while data loads.
- **Search results reuse the Nearby row markup** (`.nearest-item`, `searchResultsHtml`) but carry `data-search-type`/`data-search-key` rather than `data-overview-type`/`data-overview-key`, so they route through `openSearchResult()` and the shared `SELECTION_ROUTES` table instead of `focusOverviewItem()`. That is what lets a road or a railway line — neither of which the Nearby list can contain — be opened from a result, and what lets a result be opened with no location fix at all. Each row also carries the off-map marker described under "Search's camera" above.
- **Full 3D tilt is available on all three screens**, exactly as on the nearby overview (see "3D tilt available on every screen" under Camera Behavior below) — the "identical view" invariant above covers pan/zoom framing only; the live tilt angle tracks phone orientation the same way it does everywhere else and is not held fixed across screen switches.

### Filter Panel (Overview mode only)

- **Filters is reached from Nearby, not a nav peer.** Map setup only ever changes what the Nearby list and map
  show, so it is not a tab in `.inspector-actions`, and it has no button beside the heading (the old `#filterToggle`
  and its `#filterCount` badge are removed). The rail has no Map setup link either (owner feedback, "the expanded area
  feels too busy": the link and its row were removed). Map setup is reached from the **Settings "Map setup" row**
  (`openFiltersScreen()`, which tracks the `Map setup` GA screen view; closing it keeps Settings on screen) (the long-press shortcut from a group icon was removed). The "N top-level filters selected" count is replaced by the icon
  badges and, folded, the bar's summary. The first-visit "Choose what you see" banner (with its arrow and 20-second pulse) and the `html.map-setup-guided` pulse are retired, so nothing unfolds a rail the reader folded.
- **Map setup opens as a modal over Nearby.** `openFilterSetup()` opens the onboarding overlay with `{ mode: "filters" }` without replacing the inspector chrome, so the Nearby panel stays in place underneath it. The compatibility route keeps `state.filterScreenOpen` true while the modal is open for routing and screen-state compatibility, while `mapSetupModalActive()` prevents it being treated as a replacement inspector screen. It starts from the saved set (`loadStoredOverviewFilters()`), never from the set a landing or other view shows on screen. The first step asks **What would you like to see?**, places the map-setup icon beside the title, explains that the choices customise the Nearby list and map, reports how many categories are shown ("Showing X of Y. Tap a group to change it."), and presents the group summaries (such as Nature 2/3) as large, bordered, button tiles with a small corner radius (not pill-shaped) with 1rem labels and a pressed state, without a separate count heading or icon boxes. Clicking a summary opens that group's step. Each group then uses chips styled like the Nearby rail pills (same colours, 40px height, tick on the right). The dialog keeps edits in a local set; the intro uses natural content height and category steps use a compact fixed height, with a smooth resize and a directional step transition (the step slides and fades in from the right going forward and from the left going back, then tiles or chips settle in with a short stagger) that respects reduced-motion preferences. Group tiles on the intro put the icon and the shown/total count on one line with the label beneath, keeping tiles short without truncating labels. **Done** saves the staged set through `applyStagedFilterSet()`; a staged set with every chip off saves every category instead, as an empty set is never saved. The top-right close button, Escape, and clicking the translucent blurred backdrop apply the staged selection the same way, but save nothing when it matches the saved set, and leave a category landing's list and URL as they are. Only a saved change moves a landing to plain `/nearby`. Route changes away from `/nearby/filter` dismiss the modal before the destination renders. The old `/nearby/filter` URL remains a compatibility entry point, not a separate live panel.

Filter groups (defined by `FILTER_GROUPS` in `js/categories.js`, the single source of truth):

| Group | Subfilters |
|-------|-----------|
| 🌿 Nature | Trees, Cows, Ponds & streams |
| 🍽️ Food | Pubs & bars, Restaurants, Cafés, Shops |
| 🚌 Transport | Bus stops, Underground, National Rail, Car parks |
| 📜 History | Historic sites, Plaques, Monuments, WWII sites |
| 📍 Locations | Churches, Education, Medical sites, Campsites |
| ✨ Stories | Legends, Literature, Film & TV, Art |

Which places a subfilter matches is decided by `matchesPlaceFilter(place, filterKey)` and its
`is*Category` predicates, which live in `js/categories.js` alongside the group definitions
themselves. They are pure functions of a normalised place — no state, no DOM — so the weekly
report's map inventory (`scripts/report/map-inventory.js`, see `spec-weekly-report.md`) counts
places using the app's own rules rather than a second copy of them that could drift.

Every blue plaque belongs to the History > Plaques chip alone. `matchesPlaceFilter` returns
true for `plaques` (and the pin-priority key `blue_plaques`) and false for every topic chip
(Historic sites, Monuments, WWII, Churches, Education, Medical sites, Campsites, Legends,
Literature, Film & TV, Art and the chipless topic keys), whatever subject tags the plaque
also carries. A plaque tagged `medicine` is therefore not listed under, counted in, or
labelled "Medical sites"; it reads "Plaques" and keeps the blue roundel. Amenity, transport
and event keys are unaffected.

Behavior:
- Multi-select within and across groups
- Group header click enables/disables all subfilters in group
- Deselecting all filters shows all content
- Subfilter pills horizontally scroll with fade edges

### Nearest Count Control

- Dropdown below nearest list
- Options: 3, 5, 10, 15, 20, 25
- Default: 10
- Changing updates: list count, highlighted markers, camera fit

---

## Camera Behavior

### Fit to Bounds

- On load: fit all data in view

### Selection Camera

- **Expanded inspector + selected target:** camera fits user + target in the area not covered by the inspector. The inspector is always expanded after a map tap selection (on both mobile and desktop) so the detail panel opens immediately; the same holds for a selection made via a URL (`showRoutedSelection` in `js/router.js`), which explicitly forces the inspector open rather than merely skipping a minimize call, so arriving at a new linked location — by link, by `hashchange`, or by going back to one — while the inspector was already minimized doesn't stay collapsed. Selecting from the overview/nearby list (`focusOverviewItem`) or from a search result (`openSearchResult`) returns the panel to its expanded default too, through `springInspectorBack({ reframe: false })` (`js/nav.js`): it clears a minimised state and any height the reader dragged the sheet to, without the expand's own re-centre on the old selection. The camera frames the place against the panel's settled footprint in one zoom that starts with the panel's expansion.
- **Selected place with no location fix:** with no real location there is no origin to fit against, so `ensureUserAndSelectionVisible` opens about 1.2 km across the visible map and centres the place in that same visible area above the expanded inspector (`centerViewportOnPointsKeepScale` with `focusVisibleArea`), never at the whole canvas's centre, which sits under the panel on a phone.
- **Navigation mode GPS follow:** on each GPS update, the camera checks whether both the user and the selected destination are comfortably inside the visible area (14% edge margin). If both are visible, no animation is triggered. If either drifts toward the edge or off-screen, `fitToPoints` runs with an 800 ms animation — long enough that consecutive GPS ticks blend smoothly rather than producing visible jumps. The fit never zooms out beyond the initial forest-level scale (`baseFitScale` floor).
- **Camera moves around the compass, a resize and a GPS fix (3D).** Each state change is one camera move that lands where the same state reached another way lands. Selecting a place while heading-up is live (`animateToHeadingUpNavigationViewport`) lands on the same buffered scale as a forced `alignHeadingUpNavigationViewport`, so the compass follow that comes next finds nothing to correct; the first heading of a session eases in from the north-up map like every later one (see "Entering heading-up mode"), so the compass arriving never jumps the map. A viewport resize while heading-up is active refits outright (`force`, never animated), so the compass follow's hold band does not keep the old scale and the camera does not fall back to the whole-forest fit. A GPS fix that arrives while a camera move is in flight neither restarts nor snaps that move (`alignHeadingUpNavigationViewport` returns early and `keepOverviewCenteredOnUser` skips its off-screen check); when the move has landed, one 300 ms ease carries the camera onto the fix's framing (`gpsFollow`), which it does not need if the fix changed nothing. While the position glides to a fix in heading-up or 3D view, each glide frame and the landing frame re-fit the camera on the glided position (`refitHeadingUpOnGlide`, `js/location-smoothing.js`; per-frame refits are held off during a camera tween, but the landing frame always asks, so when it lands inside a tween the queued `gpsFollow` ease runs once the tween has landed), because the fix handler fits only once, at the position the glide started from, and a quiet compass fits nothing after it; the You marker therefore sits on its anchor when the glide ends (test: `test/e2e/13-gps-glide-follow-heading-up.spec.js`). With a place already selected when the first trusted compass heading arrives (nothing is drawn at a heading yet), `beginSelectedHeadingUpEntry` hands that moment to `animateToHeadingUpNavigationViewport` once, from whichever of `alignHeadingUpNavigationViewport` (the compass tick) and `prepareCanvasForDraw` (the next draw) sees the heading first (it sets `renderedNavigationHeading`, so it cannot repeat), so the turn from north-up and the camera move from the selection fit to the heading-up fit are one eased move, not a rotation snap plus a camera step. It is skipped for callers that already move the camera deliberately (`force` or `animate`). It is held off under Search or a secondary screen and in free pan, and while another camera move is in flight (a selection tween): then `prepareCanvasForDraw` eases the turn alone and sets `headingUpEntryFitPending`, so the first plain align after that move lands animates the fit once (never from the compass loop's settle call) instead of stepping the camera mid-turn. If the sensor goes quiet first, the loop's settle call neither fits nor clears the flag but requests a draw, and `consumePendingHeadingUpEntryFit` (the start of `prepareCanvasForDraw`, only once the loop has exited, and re-requesting a frame while a move is in flight) starts the one eased fit from that draw, so the loop never hands the viewport to an animator as it exits. The ease does not stretch its duration to an older tween when `moveCamera` ignores the request as already heading there.
- **Heading-up selected navigation:** when a selected navigation target is active, the user location exists, and compass heading is available, the map switches from north-up to heading-up regardless of whether the inspector is expanded or minimized. The user anchor ramps from a base of 62% (no tilt) to 88% (max tilt, full 3D) via `tiltAnchorFraction()`, then `headingUpAnchorFraction(true)` mirrors that ramped anchor around the screen's 50% centre based on `selectedNavigationTargetBearingOffsetRadians()` -- the destination's bearing relative to straight ahead, computed by rotating the vector from the user to the destination (averaged across `selectedNavigationTargetPoints()`, which includes any waypoints along the route, not just the final destination) into heading-up space the same way pin rotation does, then `Math.atan2`: a destination dead ahead (offset 0) keeps the plain ramped anchor unchanged, a destination dead behind (offset ±π) that is far enough away mirrors it to `1 - anchor` (user anchored high, most of the screen given to what's behind them since that's where the route actually is), and a destination directly to either side (offset ±π/2) settles exactly at the 50% centre -- interpolated by `cos(offset)` so the transition across all bearings is smooth, not a snap at some threshold. The bearing is weighted by distance: `w = clamp(d / HEADING_UP_MIRROR_FULL_DISTANCE_METRES, 0, 1)` (40 m, about four times phone GPS accuracy; `d` is the distance from the user to the averaged target point (the same vector the bearing is taken from; for a straight line to a destination that is half the distance to it), `selectedNavigationTargetDistanceMetres()`; 40 m of vector length) and the factor is `1 + (cos(offset) - 1) * w`, so a destination within a few metres keeps the plain ahead anchor whichever way its noisy bearing points (tapping through the nearest Nearby items no longer swings the user marker up toward the horizon), one at 40 m or more behaves as described above, and in between the mirroring blends smoothly. The mirrored anchor is also floored at `HEADING_UP_MIRRORED_ANCHOR_FLOOR` (`1 - 0.62`, the flat anchor mirrored), so under tilt a destination behind never lifts the user above what flat heading-up already gives; the floor changes nothing in flat view. The same floor applies, ramped in with the tilt rotation normalised by the largest tilt the build offers (zero at the tilt threshold, so there is no step as tilt begins; the full floor at the gentle-tilt maximum while full 3D is off), to the routed-line balanced position (`balancedNavigationAnchorY`, used by `navigationFocusPoint`), which otherwise put a user with a route lying behind them at the top of the map. The scale fit uses the same `headingUpAnchorFraction(true)` value. This only applies to selected navigation; nearby mode's anchor (`headingUpAnchorFraction(false)`) is unaffected and still just the plain `tiltAnchorFraction()` ramp, since nearby has no single destination bearing to mirror around. The map rotates around the user as `state.compassHeading` changes, so the direction the device is facing is always toward the top of the screen. The map and overlay canvases are exactly the visible stage in every mode and at every tilt angle: the bitmap is the stage size times the device pixel ratio, with no heading-up overscan, so `resizeCanvas()` runs on boot and on viewport resize and never on a heading change. Tilt is projected per point in `worldToScreen()` rather than applied to the finished bitmap, so there is no canvas edge for perspective to expose (see "3D tilt projection" below). The viewport fit, the pivot, the world-bounds culls and the pointer mapping therefore share one rect, and a fit solved in a frame is valid for the canvas the user sees. The cost of dropping the overscan is that the CSS delta rotation, which turns the finished bitmap between a compass reading and its redraw, leaves the stage corners uncovered for that frame: about 1% of the viewport at a 1° change and about 5% at 5°. On very large/high-DPR screens, `resizeCanvas()` caps the bitmap to a conservative budget (max dimension 3072 px, max area 9,437,184 px) and lowers effective DPR as needed. During normal heading updates, `updateHeadingUpCanvasRotationTransform()` applies a CSS rotation delta around the user point and avoids full redraw churn. That delta is measured from the heading the map was last drawn at (`renderedNavigationHeading`). If the last draw predates the first compass reading, there is no drawn heading yet, so it requests one redraw to set it rather than leaving the map north-up while the radar turns; on heading entry animation frames the rotation is still baked into redraws. While tilt is active that delta shortcut is skipped and a redraw is requested instead — rolling an already-projected 3D image around the pivot would visibly roll the horizon rather than re-project the ground at the new heading. The redraw is `requestAnimationFrame`-coalesced, and in 3D the main canvas carries terrain only (pins move to `#overlayCanvas`), so it stays one draw per frame for as long as the compass is actually moving. Heading-up fits in this mode keep the same scale stabilisation as nearby mode: a 4% fit buffer (extra off-screen render room), deferred non-essential zoom updates while compass sensor events are active, and a small strict-fit tolerance so tiny corrections do not trigger redraw churn. Unlike nearby mode (below), the scale fit for selected navigation no longer excludes points that fall behind the user's heading (`rotatedY > 0` after rotating into heading-up space) while tilt is active: `maxScaleForHeadingUpPoints` takes an `excludeBehindDuringTilt` option (default `true`, matching the old behaviour), and `maxHeadingUpNavigationScale` passes `false`, so the origin, route waypoints, and destination are all fit onto the available map space together even when the destination is currently behind the user during full 3D tilt -- previously such a destination was excluded from the fit entirely (only its rendering was affected by "Full 3D — hiding what's behind" below, but the *zoom* stayed anchored on wherever the last-visible-ahead fit had left it, wasting the screen space freed up by the destination no longer constraining anything). The points themselves are still culled from being drawn while behind the heading and tilt is active, per "Full 3D — hiding what's behind" below, except the selected navigation target and its route line, which are exempted from that cull for exactly this reason (see the exemption noted there) — so a destination behind the user during tilt now correctly pulls the fit in to include it, and stays visible, rather than sitting off-screen at a stale zoom. Because a destination behind the user can now occupy most of the screen below a mirrored-toward-top anchor, `setInspectorMinimized` (`js/nav.js`) re-runs the real heading-up scale fit (`alignHeadingUpNavigationViewport({ force: true })`) when the inspector expands during heading-up selected navigation, instead of the plain-mode `centerViewportOnPointsKeepScale` recentre (which keeps whatever scale was already in effect) -- otherwise a fit computed against the smaller minimized-inspector footprint would never get corrected once the inspector grows to its full size, letting the destination end up rendered behind the now-larger panel. North-up selected navigation (no compass heading) is unaffected and keeps the plain recentre. The selected destination must remain inside the visible map area while heading-up mode is active; if heading, resize, drag, or zoom would push the destination out of view, the viewport zoom is set to the fitted scale loosened by `HEADING_UP_SCALE_BUFFER_RATIO` (about 4%), so the destination sits slightly inside the edge margin rather than exactly at it — `Math.min` is not used here, so the viewport always zooms to the correct level even when coming from a wider zoom such as the walking-radius overview. When this mode is inactive, the map remains north-up. On entering heading-up mode (transition from north-up, including the first trusted compass heading of a session), `state.renderedNavigationHeading` is eased from 0° toward the live `state.compassHeading` using `state.headingUpEntryAnim` (from/to/delta/startTime/duration), over the duration given under "Entering heading-up mode" below, with the selected-navigation camera move lasting at least as long so the turn and the move are one continuous move. `prepareCanvasForDraw()` advances the interpolation each frame and calls `requestDraw()` while in progress, so every canvas draw already reflects the correct intermediate heading — pins always point downward throughout the transition.
- **Heading-up nearby mode:** when there is no real navigation target (`selectedCompassTarget()` returns null) but user location and compass heading are available, `nearbyHeadingUpActive()` returns true and the map switches to heading-up. This covers the overview/nearby screen, the filter panel, and pseudo-selection screens (settings, report) — all of which show the map in the background and rotate with the device heading, escalating into full 3D tilt exactly like the plain nearby screen (see "3D tilt available on every screen" below). **The Nearby camera frames one thing and one thing only: the walking-radius circle.** It is what the screen is about ("how far can I get in N minutes"), it is centred on `nearbyOrigin()`, and it is a circle -- so the fit is a fixed calculation that does not depend on the compass heading at all, and the camera holds still while you turn on the spot. Highlighted items do not enter the fit: every earlier design fitted the item cluster and tried to bound the result somehow, and each one had the camera chasing whichever matches happened to be nearest -- zooming in past the ring and clipping it when they were clustered close, zooming out past it when one sat near the edge, and re-solving on every compass frame. The fit points come from `nearbyCameraFitPoints()` (see "Camera fit target" below); the scale is one `maxScaleForHeadingUpPoints(..., { projectTilt: true })` call on them.
- **A place picked from an expanded group hides the group's other members.** When `state.clusterExpanded` is set at the moment a place is chosen (from the Nearby list or by tapping its pin) the camera move starts at once, and the group's other members are not drawn at all: no pin, no group footprint, no faint copy. Only the selected place is on the map, drawn by `drawSelectedOverlay`, as for every other Nearby item while a place is selected. Hidden members are not tappable either (`findHit` only accepts the selected place's own pin), so a tap where one stood is open ground; `markerOpacityFor` (`js/inspector.js`) returns 0 for a member of the picked group as a backstop. `state.selectionCluster` (not in history) still records the group for as long as that place stays selected; `selectionClusterGroup()` (`js/renderer.js`) returns it only while a real selection is itself a member, so the record is validated on every read and ignored once the selection ends or the selected place is not a member (nothing reads it unvalidated except the pick itself and `startCameraOriginTransition`, which reads the raw field because a group pick sets it just before `state.selected` changes). The record is cleared at every place the selection ends or is replaced, through `clearSelectionClusterRecord()` (`js/renderer.js`) or `clearSelectionForNearby`: a place outside the group chosen by link, Back/Forward or Search, leaving for Nearby (a map tap on open ground or on a group badge, the place's own walk-radius button, a shared Nearby-point link, Back onto a plain anchor entry), opening Search, Settings, Feedback or Community, a location fix that clears the selection, and Back restoring the group (Back rebuilds the group from the history entry's own snapshot, not from this record). Opening Map setup is the one exception: it leaves the selection in place. `selectionClusterGroup()` remembers its membership check per (record, selected place); this is implementation-only. Because the members vanish with the pick there is no outgoing set to fade, so `startCameraOriginTransition` leaves `outgoingIconLookup` empty, `selectionOutgoingRevealDurationMs()` is 0 and `zoomToSelection` starts the camera in the same task, with no `SELECTION_MARKER_EXIT` wait. A place chosen from outside a group is unchanged: the move waits for the exit fade and the Nearby pins give way. Decision: the members are hidden rather than dimmed because a faint pin reads as a selectable one but its neighbours are not what the reader chose.
- **History and filters.** Each pick from the group pushes one ordinary history entry for that place and none of them records the group context: Back from a second pick reopens the previous place as a plain selection, and Back again restores the expanded group from the group entry's own snapshot.
- **Back from a group pick.** Back rebuilds the group's Nearby list from scratch, as every Back to a Nearby view does: it opens at the top with nothing focused, and no scroll offset or focused row is recorded or restored (decision: a rebuilt list is the existing convention and nothing is left focused on a removed row). Two quick Back presses end on the entry they land on: its group, its radius and the radius it gives back. A group that has lost a member since (it can no longer be rebuilt from loaded data) falls back to the plain anchor entry. A restore after a deliberate heading-up arc is a camera move of its own and is not dropped as a repeat of the arc in flight. Hidden members are never rows in the Nearby list or in Search results.

  On the plain Nearby view (nothing selected, no tilt, no expanded cluster, no secondary screen) the ring is not centred: `bottomEdgeRadiusFrame` (`js/app.js`) sizes the walking-radius circle to the smaller of the width and height fit, with a 6px edge inset and a 44px strip above the ring for its label, and `alignHeadingUpNavigationViewport` uses that frame's centre as the focus and its scale as the fit. The circle therefore rests on the bottom edge of the visible map, and the framing is identical at every compass heading. With the inspector sheet open on a phone the visible map is short, so the height fit applies and the circle stays fully on screen without reaching the side edges. The boot reveal (`revealMapCenteredOnUser`) starts from 0.82 times the same frame before easing to the final framing. A selection, secondary screen or expanded cluster skips the frame and the anchor below applies. Tilt hands over to the anchor gradually rather than at the threshold: the frame's centre and scale are held at level and eased out over `TILT_FLAT_FRAME_BLEND_DEG` (14 degrees, so the hand-over spans the ease-in out of flat; the nearby fit's zoom-in follows the pitch through `tiltFitZoomFraction()` without that ease-in, so the zoom never falls as the phone rises) of pitch past `TILT_BETA_THRESHOLD` with a smoothstep (`flatNearbyFrameWeight()`, blended against the tilted fit in `alignHeadingUpNavigationViewport`). The level frame and the tilted fit solve the same circle differently (a 6px bottom inset against the heading-up margin and a centred anchor), so switching between them at 12 degrees used to step the zoom 3% to 9% and the "You" marker up to about 50 px in one frame, with the compass quiet or live (#684). Level framing, and framing 18 degrees and beyond, are unchanged; `test/e2e/13-tilt-threshold-continuity.spec.js` sweeps 11 to 14 degrees in 0.1 degree frames asserting the per-frame zoom and marker step. The user anchor ramps smoothly from 50% (dead centre, so the circle is centred in the available map space and the four corners fall outside it and show the out-of-radius wash) to 94% of the visible map height as tilt deepens (via `tiltAnchorFraction()`, the same 0-1 ramp used for `rotateX`), leaving only a narrow gap below the dot at max tilt rather than pinning it flush to the edge. A heads-up view is about what is in front of you, so every pixel spent on the ground behind you is a pixel not spent on where you are walking; the forward-shifted anchor also keeps more geographic content rendered in the ahead direction during deep tilt, reducing the chance of a bare-background horizon.

  **In 3D the camera frames past the ring, not around it** (`nearbyFirstPersonFitZoom()`). Fitting the ahead half of the ring exactly put its left and right extremes right on the screen edges, so 3D read as a small disc of forest being looked at from outside, with the search area's own boundary drawn around it -- the second half of the "too zoomed out in 3D" report. The first-person fit is therefore multiplied by `NEARBY_TILT_FIT_ZOOM` (1.6), ramped in on `tiltFitZoomFraction()` (the pitch ramp without the camera angle's ease-in out of flat, so the zoom keeps pace with the level-frame hand-over; the anchor itself follows the eased `tiltAnchorFraction()`): flat 2D -- the one view that is *about* seeing the whole ring -- stays at 1.0 and is untouched, raising the phone eases the zoom in rather than stepping it, and at full 3D the ring's sides run off the screen so you stand inside the radius looking down it. The ring is still drawn in full; it is simply no longer the thing being framed. Browsing a tapped spot keeps the plain fit (see "Browsing is not a first-person view" above), and the crossing between the two is blended on the slide's own easing like the pivot is.

  The behind-heading exclusion (`excludeBehindDuringTilt`, default `true`) applies to the ring like any other fit points: while tilt is active only the half of the circle ahead of the heading constrains the scale. That matches what 3D actually renders -- `isBehindTiltHeading` culls everything behind the user -- and is what keeps 3D usable: with the pivot anchored near the bottom of the screen at tilt, forcing the behind half of the ring into the few pixels below it collapsed the scale to roughly a third of what the visible half needs (the "far too zoomed out in 3D" report). The behind half is still *drawn* (`drawWalkingRadius` always draws the full 360-degree circle) -- it simply runs off the bottom edge, the way the ground immediately behind you does in any first-person view. Outside tilt nothing is excluded, so the whole circle is framed.

  `projectTilt: true` solves the fit against where the tilt camera actually projects each point instead of flat (untilted) geometry -- without it, the ahead-side margin is solved as if screen distance grew linearly with world distance, when tilt actually compresses ahead points toward the horizon, so the fit stops zooming in too early and leaves real unused space above the "You" dot at any active tilt angle. The same underlying bounding-box math (`maxScaleForHeadingUpPoints`) is shared with `maxHeadingUpNavigationScale` in selected navigation; the two differ only in which points they pass and whether behind points are excluded. `walkingRadiusCirclePoints()` samples the ring as a 64-gon rather than a 16-gon: sampling error is what would otherwise make a heading-independent fit wobble as the ring rotates (~1.9% at 16 samples, ~0.12% at 64), and it also stops the circle being clipped by up to 2%. `alignHeadingUpNavigationViewport()` bails out entirely until `state.dataLoaded` is true -- on devices where compass events arrive before map data finishes loading (observed on iOS), fitting before the world bounds exist could otherwise produce a nonsense initial scale.

  Because the fit is heading-invariant and depends only on the focus rect, the tilt angle, and the circle itself, `alignHeadingUpNavigationViewport()` returns "unchanged" on almost every compass frame -- the per-frame work stays a `drawOverlay()` rather than a full viewport change and redraw. The camera only moves when the circle does: the origin (GPS or browse anchor) shifts, the walking radius changes, the tilt angle changes, or the visible rect resizes.

  **The overlay-only frame must never paint a different camera to the one the map was drawn at.** Tilt is baked into main-canvas pixels by `worldToScreen()`, so the map keeps whatever `rotateX` the last `draw()` used, while the overlay re-projects pins, the radar and the "You" dot live. `prepareCanvasForDraw()` records the angle each draw bakes in `state.renderedTiltRotateXDeg`, and `tiltRenderStale()` (true once the live `tiltRotateXDeg()` differs by more than `TILT_RENDER_STALE_DEG`, 0.05°) is checked alongside the viewport-changed result everywhere that choice is made -- the compass smoothing tick (both the per-frame and the settle branch) and the GPS `watchPosition` handler -- so a stale map takes the full redraw instead. Without it, pitching the phone with no turn changed nothing the viewport fit cares about (this is the browse-anchor case above, where the fit is already settled), so the overlay was repainted alone at the new tilt over terrain still drawn at the old one: everything far from the pivot sits near the horizon, where a fraction of a degree of `rotateX` moves it tens of pixels, and the "You" dot slid up and down the screen while the map under it stood still.

  Selected navigation, by contrast, used to have no ceiling at all on how far it may zoom in, on the reasoning that getting tighter as you physically approach your destination is the intended behaviour, not a bug. In practice that let a heading-up selection demand an arbitrarily large scale -- reported from the field as the camera suddenly zooming in far past anything sensible, worsening on each subsequent selection, and making the walk back to the nearby overview look like it was zooming out far more than it needed to. `maxHeadingUpNavigationScale` now clamps to `minSelectionFitScale` (`js/app.js`), the same ceiling the flat selection fit (`ensureUserAndSelectionVisible`) uses (see "Selected-destination minimum view" below) -- so heading-up and flat selections agree on the tightest either will ever ask for. Getting tighter as you approach is still the intended behaviour up to that ceiling; it simply stops there instead of continuing unbounded. The nearby ring fit (`maxNearbyHeadingUpScale`) deliberately keeps no ceiling of its own: the walking-radius floor's "zoom in past the one-minute limit for a find that close" behaviour (see "Pinch to resize the walking radius" in spec.md) legitimately asks for more than this ceiling allows, and capping it here pinned the ring at the ceiling instead of following the find in.

  **Selected-destination minimum view (`minSelectionFitScale`, `js/app.js`).** Both the flat selection fit (`ensureUserAndSelectionVisible`) and the heading-up one (`maxHeadingUpNavigationScale`) used to be bounded only by `fitToPoints`' shared `baseFitScale * 220` ceiling (`applyBoundsToViewport`'s `baseFitScaleForCap`) -- the same cap a manual pinch-to-zoom gesture enforces, and the one that stops a near-coincident cluster's fit asking for literally infinite scale. That ceiling is proportional to `baseFitScale`, the whole-forest fit: on this dataset it only ever zooms in enough to show a little over a kilometre across the screen, however close the destination actually is. Reported from the field (desktop, no compass): "navigating to a location seems to be very zoomed out" -- a destination a handful of metres from the user (the "0 m"/"19 m" entries at the top of the Nearby list) landed at exactly that ceiling, rendering as two pins a dozen screen pixels apart in the middle of an otherwise empty, still forest-wide-looking view: the camera's hardest possible zoom-in, yet reading as zoomed out. `minSelectionFitScale(focusRect, latitudeDegrees, paddingPx)` gives these two fits their own ceiling instead, tied to a fixed real-world span (`MIN_SELECTION_VIEW_METRES`, 120 m) rather than to the whole-forest scale: the scale at which that many metres fill the shorter side of the focus rect. `applyBoundsToViewport` takes this as an `options.maxScale` override of its own default ceiling, so every other `fitToPoints` caller (clusters, the nearby ring, the Filter/Settings/Report survey fit) is unaffected. A genuinely long route (the far end of a selection whose fit already needs to show more than 120 m to include the whole line) is likewise unaffected -- the override only ever makes the *minimum* zoom-in tighter, never looser, so it cannot pull a wide route in past where it already needed to be.

- **Gentle tilt is the only tilt offered:** with a real location, lifting the phone past 12° gradually adds perspective, reaching a noticeable 70° camera tilt at a phone pitch of 66°, easing out of flat rather than jumping up at full rate. Lowering the phone flattens it again. Full 75° perspective (`state.map3dEnabled`, fixed off by `FULL_3D_ENABLED`) is not offered, and nothing in Settings switches it on. Gentle tilt keeps items behind the user visible and full-size, fits the whole nearby area, and moves the pivot only in proportion to its camera angle. Heading-up rotation is unaffected.
- **Full 3D on every screen, when its flag is on:** full 3D (`tiltActive()` with `state.map3dEnabled`) would be available on every screen — the plain nearby overview, active navigation to a selected item, and the filter panel, settings, and feedback screens all allow it. `tiltAllowedForCurrentScreen()` returns `true` unconditionally, with no exceptions. Returning to the nearby overview (`goToInitialView()`, from any prior screen — a selected-item navigation view, cluster-detail, or Filter/Settings/Feedback) does not force a flatten-to-2D transition first; the camera re-fit runs immediately, while `state.tiltBetaSmoothed` keeps tracking the live physical device tilt through the normal critically damped pitch spring (in `startCompassSmoothing`, see below) toward `state.tiltBetaTarget`, so the map stays at whatever angle the phone is currently at throughout the re-fit animation. Every downstream consumer of `tiltBetaSmoothed` (`tiltRotateXDeg`, `tiltAnchorFraction`, `tiltInfluence`, `tiltActive` itself, — see "3D tilt projection" below) reads this same single smoothed value.

  Pins/roads behind the user's heading cull the same way on every screen (see "Full 3D — hiding what's behind" below) — there is no screen-specific exception. On the filter/settings/feedback screens this means survey-mode zoom (below) frames the filtered items regardless of heading, but items currently behind the user still shrink/vanish from the canvas exactly as they do on the nearby overview and in navigation mode; turning to face them reveals them.
- **Full 3D — hiding what's behind:** once tilt is active (`tiltActive()` true, i.e. full 3D), `isBehindTiltHeading(worldPoint)` tests whether a world point falls behind the user's current heading (`rotatedY > 0` after rotating into heading-up space, the same test used for the scale-fit exclusions above). What is not culled (browsing a spot away from yourself, the selected target and its route, the radar, the footprints) is still projected by the same bounded rule described under "3D tilt projection": behind the camera it keeps its order down the screen and is magnified at most 3x sideways, so it is never piled onto one row or thrown to the screen sides. This is a rendering-level cull, separate from the camera-fit exclusion: even a point close enough that the fit-scale change alone wouldn't push it off-screen is fully excluded from lines while tilt is active. It is applied to road and path lines in `drawRoads`/`drawPaths` via the shared `traceAheadOnlyPath()` helper, which breaks a polyline into a fresh `moveTo` whenever it crosses back into the ahead half rather than drawing a stray connecting stroke across the hidden gap; path name labels are skipped the same way. Tree/landmark/cow/waymarked-trail/water pins use a continuous companion, `tiltPinScale(worldPoint)`, instead of the hard cull: it returns a 0–1 size multiplier that eases from full size (well ahead) down to `TILT_PIN_COLLAPSE_MIN_SCALE` (0.3, well behind) across a `TILT_PIN_COLLAPSE_BAND_PX` (130px, converted to world units via `state.viewport.scale`) band straddling the same boundary, using a smoothstep ease. Pins are never fully removed from the draw call in `drawMapMarkers` — each cluster's icon size (and, for the emoji-fallback landmark case, its badge padding/border) is multiplied by this scale — so turning the heading reads as pins continuously growing/shrinking from their own anchor point rather than popping in and out, while collapsed pins stay small enough not to crowd the pins ahead. Unlike `isBehindTiltHeading`, this is gated on `headingUpActive()` and blended by `tiltInfluence()` — `tiltEaseIntoLimit(clamp((state.tiltBetaSmoothed - TILT_BETA_THRESHOLD) / (TILT_BETA_MAX - TILT_BETA_THRESHOLD), 0, 1))`, the same eased pitch curve the camera angle follows — rather than switched on at the `tiltActive()` threshold itself: gating on `tiltActive()` directly would let a currently-collapsed pin jump straight to full size the instant tilt deactivates while leaving 3D. `tiltInfluence()` instead eases across the same active-tilt range as `tiltRotateXDeg()`/`tiltAnchorFraction()` — 0 at `TILT_BETA_THRESHOLD` (12°, where tilt itself first engages) to 1 at `TILT_BETA_MAX` (85°, max tilt) — so pins stay close to full size while the view is still almost level (the collapse eases in with the camera rather than starting linearly, so they do not shrink before the ground has visibly tilted) and only collapse toward minimum size near max tilt, rather than sitting at minimum size through nearly the entire active-tilt range and only growing back in the last few degrees before flattening to map mode. Because the ramp's lower bound coincides exactly with `tiltActive()`'s own threshold, a collapsed pin still eases continuously back to full size as beta drops through 12° and tilt deactivates, so leaving 3D never snaps. The selected navigation target (the one item you're actively walking to) and the route line to it are exempt — they must stay visible per the "selected destination must remain inside the visible map area" rule above, since hiding your actual destination when you walk past it would defeat navigation. The intent is that full 3D is a deliberate "look ahead" view: content behind is revealed by physically turning around (which updates `state.compassHeading` and rotates it into view) rather than by keeping a squashed/enlarged version visible at the bottom of the screen. Heading-up fits keep a 4% zoom buffer so highlighted points stay comfortably inside the visible area with extra draw room when the device rotates; while compass sensor events are still actively arriving, zoom changes are smoothed rather than applied directly, with a small strict-fit tolerance to ignore micro corrections. That smoothing (`resolveHeadingUpTargetScale`) is a hysteresis deadband in front of a two-directional ease. The *anchor* the camera frames you at is kept continuous separately, in `balancedNavigationAnchorY` -- see the Anchor continuity bullet below. The fit is re-solved on every compass frame against a live heading, a live GPS fix and a route whose head is the walker's current position, so the scale it asks for is never still -- every step and every degree of heading noise moves it. The camera therefore **holds** the scale on screen until the fit has drifted more than `HEADING_UP_SCALE_HOLD_RATIO` (13%) away from it, and only then eases; `state.headingUpScaleEasing` latches that glide so it runs all the way to the fit rather than stopping the moment it re-enters the band and sitting there re-triggering. Holding does not freeze the frame -- `alignHeadingUpNavigationViewport` still re-derives `tx`/`ty` every frame, so the map keeps tracking the walker, only the zoom holds. Both directions ease: zoom-in over about a second (`HEADING_UP_SCALE_EASE_RATE`, 4) and zoom-*out* over about half of that (`HEADING_UP_SCALE_EASE_OUT_RATE`, 9), the asymmetry being that zooming out is recovering room the target is running out of while zooming in only tightens a frame that is already correct. A one-frame snap is reserved for a genuine overshoot -- the previous scale more than `HEADING_UP_SCALE_SNAP_RATIO` (1.25x) past the raw target, i.e. the destination has actually left the framed area (a phone just tilted away from it) and waiting out an ease would leave it off-screen -- and `force: true` bypasses all of it. Previously **any** zoom-out, however slight, fell straight through to that snap while only zoom-in was eased; since walking produces a steady trickle of small zoom-out requests, the camera sawtoothed (snap out hard, ease back in over ~1s, snap out again), reported from the field as the zoom jumping in and out while walking a route. The 13% band is comfortably wider than the wander a walking pace produces and still inside the room the fit leaves itself: with the 4% buffer holding the camera tighter than the true fit, a full band of drift puts the framed target about 8% past where a perfect fit would place it, still inside `headingUpFitMarginPx` (10% of the rect plus 12dp). The ease integrates real elapsed time between calls (`state.headingUpScaleEaseAt`), clamped per step to `HEADING_UP_SCALE_EASE_MAX_DT` (50ms) so one call never advances further than an ordinary frame would -- but a gap past `HEADING_UP_SCALE_EASE_STALE_MS` (500ms) is treated as genuinely stale (a backgrounded tab, or a screen the ease did not run on) and discards the elapsed time outright rather than integrating it as one large step. Gaps in between -- an occasional slow frame well short of that, e.g. from the tilt-aware fit's own per-frame projection math running while the phone is actively being re-tilted -- still advance the clock by the clamped amount and carry the remainder over onto the next call (a fixed-step accumulator) rather than being discarded like a stale gap would be; discarding every such frame outright used to freeze the ease indefinitely at whatever scale the last *urgent* (off-screen) correction had snapped to, reading as "it zooms out partway through a tilt gesture and never comes back." While the phone's pitch is moving, the zoom that goes with it is not held inside the 2% settle tolerance and then stepped across it (which moved it 0%, 0%, then 2% to 4% in one degree of a lift): when the pitch changed since the last fit (`state.headingUpScaleFitBeta`, by more than `HEADING_UP_SCALE_TILT_MOVING_DEG`) and the fit wants to move the same way (in as the phone rises, out as it lowers), the tolerance drops to `HEADING_UP_SCALE_TILT_SETTLE_RATIO` (0.1%) so the zoom follows the spring-eased pitch continuously. A small move the other way still holds inside the 2% tolerance, so lifting the phone never zooms the map back out. The same applies with the compass live: while the pitch loop's own speed (`state.tiltBetaVelocity`, at least `HEADING_UP_SCALE_TILT_LIVE_SPEED_DEG` 1°/s) says the phone is being lifted or lowered and the fit wants to move the same way, the 13% hold stands aside and the zoom eases toward the fit in small steps (the usual in/out rates, no latch); a fit moving against the pitch, or heading noise with the pitch at rest, is still held. The recorded fit pitch (`headingUpScaleFitBeta` with its timestamp) is ignored once older than `HEADING_UP_SCALE_TILT_FIT_FRESH_MS` (1 s) and cleared when the first fix resets the pitch, so a new selection or journey never inherits a stale one. Measured on a 1.5 s live-compass lift from 10° to 40°, the zoom gain at 25° of pitch went from 1.000 (held) to 1.065 on desktop, and at 30° from 1.000 to 1.074 on a phone viewport. Explicit navigation events (e.g. `goToInitialView()` returning from the filter screen) pass `force: true` through `ensureOverviewTargetsVisible` → `alignHeadingUpNavigationViewport` → `resolveHeadingUpTargetScale` to bypass this deferral and update the zoom immediately. On activation (the first compass heading of a session included) an entry animation rotates from north-up to the live heading, driven by the same `headingUpEntryAnim` mechanism ("Entering heading-up mode" below). Drag, zoom, resize, compass changes, and nearby filter changes all re-fit the overview targets via `alignHeadingUpNavigationViewport()` / `ensureOverviewTargetsVisible()`. The `headingUpActive()` helper returns true for either selected-navigation or nearby heading-up and is the single check used in the compass smoothing tick and CSS delta rotation path. The user radar cone points toward the top of the screen in both heading-up modes. Tree, landmark, and cow pins are drawn on `#overlayCanvas` (not `#mapCanvas`) so they remain at their correct geographic positions on screen. While the map eases into heading-up (`headingUpEntryAnim` set) the cull and fade (`tiltRotatedHeadingOffset`) follow the drawn, eased heading rather than the live one, so pins do not pop against a map that has not turned yet; the fit and anchor maths keep solving for the live end state.
- **One navigation, one camera move.** Opening a route from the URL (Back, forward, a followed link) that carries a category or `?show=` filter applies the filter first, and the filter's own animated refit is held until the route is resolved (`applyRouteFromUrl`, `js/router.js`; `routeDefersFilterRefit` in `js/app.js`). It is run only when the route turns out to be the screen already showing (a filter-only change); otherwise the route's own camera work (selection zoom, `goToInitialView`, a browse-point move) is the single move. Before, the filter refit started a tween toward the old framing that the route's fit then fought, so a browse view reached by a link settled at a stale zoom in 3D and a later Back to the same view landed somewhere else. In 3D, a tap on a pin, a Nearby list row, a link and history forward all end on the same viewport for the same place, with the place inside the visible map area above the inspector, and the camera never leaves 3D mid-move. Covered by `test/e2e/51-transitions-3d.spec.js`.
- **Initial selection zoom:** waits for the inspector CSS transition to settle, then runs a single `animateToHeadingUpNavigationViewport` (600 ms, or the longer heading entry duration when it also turns the map in from north-up) (when compass is active) or `ensureUserAndSelectionVisible` (without compass) — never double-stepping. There is no secondary viewport snap after the animation.
- **Overview mode GPS follow (plain Nearby overview only; the secondary screens hold the camera still, see "Camera fit on the secondary screens"):** `ensureOverviewTargetsVisible` (via `keepOverviewCenteredOnUser`) is called whenever the user moves ≥ 24 px on screen or any target point goes off-screen. It on the plain Nearby view it keeps the bottom-edge framing described under "Heading-up nearby mode" above; otherwise it re-fits `nearbyCameraFitPoints()` so the walking-radius circle (plus any survey-mode filter points) fills the visible map area above the inspector, using a tighter `padding: 28` (CSS px) vs the default 54 to reduce wasted space at the screen edges. Every correction is animated — 620 ms for large movements (≥ 200 px on screen), 300 ms below that. Sub-threshold corrections used to be applied instantly on the grounds that animating them caused jitter, but a 24–200 px jump landing on each GPS fix *is* the jitter: the map visibly ticked sideways once a second while walking. Consecutive fixes no longer stack, because a re-request of an unchanged target leaves the running ease alone (see "Animations" below). The fit never zooms out beyond `baseFitScale` (initial forest-level scale). If there is no circle to frame (no origin, or a zero radius), the camera pans to keep the user centred without changing zoom. `ensureOverviewTargetsVisible`, `keepOverviewCenteredOnUser`, and `centerOverviewOnUserLocation` bail out for a real tree/landmark/cow/path/water selection. The Filter/Settings/Report/Community pseudo-selections are not bailed out of by those three, but they do not follow GPS or compass ticks either: `alignHeadingUpNavigationViewport` holds the camera for any un-forced, un-animated call while `secondaryScreenActive()` is true, so the camera stays where it showed when the screen opened.
- **Resize events in overview mode or any secondary screen:** when the viewport resizes (keyboard, orientation, inspector animation) and user location is available, `ensureOverviewTargetsVisible` is called with `animate: false` so the fit is recalculated for the new canvas size without snapping to `fitToBounds` (full-forest zoom). With heading-up live, a resize under a secondary screen holds the camera instead (see "Camera fit on the secondary screens"). Otherwise this covers the Report screen's on-screen keyboard opening — previously this fell through to a full-forest `fitToBounds` snap because the resize handler only checked `isOverviewScreenActive()`; it now also checks `secondaryScreenActive()`.
- **First location fix / loading reveal:** the map snaps onto the walking-radius circle (`maxScaleForRadiusVisible`, at 0.82x so the reveal eases outward-to-inward rather than starting on the final frame) while the overlay is still visible, then after the 320 ms pause runs the animated reveal. Snapping to the same thing the live Nearby view frames is what stops the reveal beginning on a tight fit of whichever items happened to be nearest and then pulling back out to the circle. If a URL hash selected an item, `applySelectionFromHash()` fires first and the animation uses `ensureUserAndSelectionVisible` (user + item fill screen). Otherwise the animation uses `ensureOverviewTargetsVisible` with fresh GPS points (not the pre-pause snapshot) so a mid-pause GPS update never causes a visible zoom-out during the reveal.
- **Camera fit target (`nearbyCameraFitPoints`):** the single source of what the overview camera frames, shared by `alignHeadingUpNavigationViewport`, `ensureOverviewTargetsVisible` and `keepOverviewCenteredOnUser`'s off-screen check (so the camera and the "has the view drifted" test can never disagree and re-fit each other in a loop). Two modes:
  - **Nearby (no secondary screen active):** the walking-radius circle (`walkingRadiusCirclePoints()`) plus the out-of-radius reach below. Highlighted items *inside* the ring never enter the fit — see "Heading-up nearby mode" above.
  - **Out-of-radius reveal (`outOfRadiusFitPoints()`, every screen):** the single nearest match for each filter the user has **just switched on** that turned out to have *nothing at all* inside the walking radius — exactly the entries `overviewItemsForActiveFilter()` marks `outOfRadius` (tagged with `outOfRadiusFilterKey`, since `entry.kind` is the item's kind and cannot be matched back to a filter key on its own), which are exactly what the Nearby list is already showing for those filters. Without it, adding a filter whose nearest match lies beyond the ring (Underground stations, from inside the forest) changed the list and changed nothing on the map, so the station the list had just named was nowhere to be seen. One point per filter, not the three the list offers: the camera only has to reach far enough to show the nearest one exists and which way it lies. It reads the memoized scan, so it costs a walk of an array the list has already built.
    - **It is a response to an action, not a standing property of the camera.** `refreshOutOfRadiusReveal(previousFilters)` runs inside `setOverviewFilters` and sets `state.outOfRadiusRevealFilters` to the keys just added that went unanswered; anything else (a filter switched off, a filter switched on that *is* in range, no additions at all) clears it, as do `applyWalkingRadiusChange`, `setNearbyAnchor` and `clearNearbyAnchor` — resizing the ring or moving the browse point is the user taking the camera back. Reaching for every unanswered filter all the time instead meant a *saved* filter set with one far-off kind in it left the Nearby view permanently zoomed out, with the walking radius a quarter of its proper size on every boot (caught by `13-tilt-3d.spec.js`'s flat-2D ring fill assertion).
    - **Never while browsing a tapped spot** (`state.nearbyAnchor` set): that view is "show me what is around *there*", and the ring around the tapped spot is the whole of it — the same reasoning as "Browsing is not a first-person view" above.
    - **Capped at `NEARBY_OUT_OF_RADIUS_FIT_MAX_RATIO` (12) times the walking radius:** some filters have no local example at all and their nearest match is hundreds of kilometres away; framing that would shrink the ring — the thing the screen is about — to a speck. Past the cap the list still names the match and still marks it out-of-radius; the map simply stays where the user can read it.
  - **Survey mode (Filter/Settings/Report):** the circle and the out-of-radius reach **plus the nearest single match for each selected filter**, ignoring the walking radius entirely (`nearestSelectedFilterPoints()`, built from `nearestOverviewEntryForFilter` per active point-filter key, measured from `nearbyOrigin()`). These are the screens where you choose what you are looking for, so the map must show that the nearest pub/pond/veteran tree exists at all and which way it lies — the view zooms out past the ring as far as it takes to reach them. One point per filter, not every match: the fit only has to reach the closest of each kind. With no filters selected there is nothing extra to reach for and the fit is the circle alone, identical to the Nearby screen.
  - Adding out-of-radius filter points can only widen the fit, never tighten it past the circle: the circle is always in the point set, so the ring stays fully framed on every screen.
- **GPS-triggered refit during animation:** `keepOverviewCenteredOnUser` skips the off-screen check (`anyOffscreen`) while a programmatic viewport animation is in progress (`state.viewportAnimationFrame != null`). This prevents GPS updates from interrupting smooth transitions (e.g. the loading reveal or back-to-overview zoom) by snapping mid-animation.
- **Minimized inspector:** auto-reposition paused — free pan/zoom
- **Expand from minimized:** recenter once to user + selected target, preserve zoom intent. Minimising never moves the camera by itself; expanding is one deliberate camera move (never a second step) that leaves the framed content clear of the open panel. The move is aimed at the panel's settled footprint from its first frame: the target (centre and scale) is computed with `assumeInspectorOpen`, which measures the expanded size from a transition-free copy of the sheet (`settledExpandedInspectorRect`, `js/app.js`) rather than the mid-transition box, and the panel and camera then animate together. Nothing re-fits when the panel's height transition ends. This covers a list pick, a search pick, a map tap, a deep link, and the Nearby, Search, Community and Settings opens. Under reduced motion every deliberate camera move (selecting a place, filter changes, links, map search, refits such as the return to the Nearby framing, and this inspector expand) lands on its target at once instead of easing. Search holds the camera for GPS and compass ticks, in 3D too; closing Search, Settings or Report back to Nearby is at most one move.
- **Selecting far from the user while held up (heading-up):** when a group is opened from a browse point well away from the user, the camera origin (`cameraOriginPoint`) is still sliding from that browse point back to the user when the place is chosen, and heading-up rotates the map about that origin. The selection move (`moveCamera`, `js/app.js`) therefore eases the user marker (the pivot) between where it is drawn now and where the target draws it, and re-solves the translation on every frame against the live origin and rotation. The selected place stays on screen for the whole move. The earlier raw screen-space ease, used whenever the pivot started off the canvas, assumed origin = pivot and no rotation, so the map swung during the origin slide and the place flew off the top of the screen and back. The origin slide and the move run on one clock: the slide is held at its starting point while the move waits (inspector height transition, outgoing pin fade, the tween's first frame) and starts when the camera does (`startCamera` in `zoomToSelection`, `cameraOriginPoint`), and while the tween is flying the slide is read at the tween's own tick time (`_viewportTweenClock`). A draw is queued ahead of the next tick, so on a starved page it otherwise painted the previous tick's viewport against a slide that had run on by whole frames, putting the place off the canvas for a frame. The e2e trace samples painted frames (it wraps `postDraw`), not a separate animation-frame loop, and does not count frames. The move is one continuous tween (no separate zoom-out, pan and zoom-in tweens). The origin enters the frame only as the zoom reaches the level that fits it, so from a very tight group view it appears in the second half of the move.
- **Manual camera override (`state.manualCameraOverrideFor`):** the auto-reposition follow is a correction, never a lock. The first drag or wheel-zoom made while a location is selected and the inspector is expanded records the *current selection object* in `state.manualCameraOverrideFor` (`markManualCameraOverride`) and then pans/zooms normally; while that record still matches `state.selected` (`manualCameraOverrideActive()`), `shouldAutoRepositionSelection()` returns false and unforced `ensureUserAndSelectionVisible` calls — which is what the `watchPosition` handler makes on every fix — return without touching the viewport. Keying on the selection rather than a flag means picking a different location hands the camera straight back with nothing to reset; it is additionally cleared (`clearManualCameraOverride`) by any `force: true` fit, by expanding the inspector from minimized (the one sanctioned re-frame, above), and by `goToInitialView()`. The anchored camera never sets it: a drag on the Nearby map, or on a selected place with anchored selected navigation (a fix, a compass target and a heading), is a free pan (see "Dragging the Nearby map pans it freely" under Zoom & Input) and stays where it was left. Without this the fit was re-run on every `pointermove` and every GPS fix, and since the fit was already satisfied the map could not be dragged or zoomed anywhere at all while a selection was open.

### Animations

- Selected tree, cow, water and landmark navigation targets opt into `IconMotion` from `drawSelectedOverlay`. Location details titles that display artwork opt into the same frame clock, including place, cow and waymarked trail titles, and restore their original image when motion stops. Tree details use their species artwork in the title and participate in the same motion/reduced-motion behaviour as other location titles. Ordinary pins, cluster chips, and list icons stay still. The selected pin's size and geographic tip stay fixed; motion is clipped inside its head. Reduced motion, hidden pages, cleared selections and page unload stop the animation; showing the page restarts a still-selected destination.
- Browser tests default to `reducedMotion: "reduce"`. Motion-specific scenarios opt back in explicitly and check activation, cleanup and artwork rendering on desktop and mobile.
- **Deliberate moves get the cinematic arc.** `moveCamera` (`js/app.js`) has one gate for the arc the first-location fly-to uses (the camera centre interpolates in world space while the scale is pulled back by a shallow arc of 10–24%, ending exactly on the target). A request qualifies only if its caller marks it `deliberate` and it is large: the zoom changes by at least 1.5x (`DELIBERATE_ARC_MIN_ZOOM_RATIO`), or the camera centre travels at least 35% of the shorter canvas side (`DELIBERATE_ARC_MIN_TRAVEL_SHARE`). Smaller moves stay a plain ease. Deliberate callers: selecting a place (`zoomToSelection`, including its heading-up path), following a link or deep link to a place (`showRoutedSelection`), opening a search result, returning to Nearby (`refitNearbyRingView`: Nearby tab, `goToInitialView`), and applying filters (`setOverviewFilters`). Never deliberate: GPS-follow and `watchPosition` refits, compass ticks, the browse-origin slide and the staged cluster pan-then-zoom, drag and the drag return, wheel/pinch/slider radius glides, window resize, inspector resize and routing refits. A deliberate arc lasts 650–1000 ms (the zoom-aware duration clamped to that range), keeps the same-target dedupe, and does not set the first-location reveal flags (`locationRevealAnimationActive`, `locationRevealFocusPoint`), so the walking-radius ring is projected normally throughout. The arc is off under `prefers-reduced-motion`. **Pivot-anchored arc (`options.pivotWorldPoint`).** A deliberate arc may name the world point its framings are built around; only `animateToHeadingUpNavigationViewport` does, passing the user's point, because heading-up selection frames the user at a fixed screen spot. With it, the scale follows the same geometric zoom and dip, but the pivot's screen position is eased (same cubic ease) straight from where it sits now to where the target puts it, and the translation is solved from that each frame, so the "You" marker travels directly instead of being flung up the screen mid-zoom (easing the camera centre under a 40x zoom made it overshoot the top of the visible map by 60-100 px on the first move from Nearby into a place). The eased screen position is the one the user sees: the heading-up rotation and the tilt projection, both about the camera origin (`cameraOriginPoint()`), which itself moves while a browse origin hands over to the selection. Easing the raw, un-rotated position instead let that moving origin bend the path, so the marker swung well below both ends on a first move from a browse anchor about a kilometre away (heading 135 and 270, tilt 60). The drawn-space ease is used only while both ends are on the canvas (`headingUpTranslationFor`, `headingUpScreenPointAt`, `onCanvasHeight`): from off screen, the tilt compresses the drawn position so much that easing it drags the origin, and the horizon with it, down the screen, so those moves keep the raw ease. The last frame is exactly the target viewport. Every other caller (cinematic fly-to, flat selection fit, staged pan-then-zoom, Nearby return, GPS follow, drag) passes no pivot and keeps the centre-eased arc; reduced motion has no arc and so no pivot path.
- GPS-triggered navigation follow uses 800 ms cubic ease-in-out so consecutive position updates blend without visible restarts.
- A GPS fix landing mid-move leaves the running move alone and queues one 300 ms follow-up ease for after it lands. A resize refits at once with no animation.
- Overview repositioning uses 360–620 ms depending on distance moved.
- The heading-up rotation and its pivot are worked out once per frame (`flatProjectionFrame`, `js/app.js`), not per vertex: `worldToScreenFlat` runs for every vertex of every road, path and polygon, and re-deriving them each time was a large share of a tilted frame (a tilted draw measured about 25-50ms before and about 17-22ms after). The cached values are reused only while the viewport, location, selection, headings, browse anchor and slides are unchanged and the frame has not moved on, so fits and hit tests outside a draw always see fresh values. Its state is declared at the top of `js/app.js` because `boot()` runs before the bottom of the file is reached.
- While Search is open the camera belongs to the search fit, not the Nearby ring, including against GPS fixes and compass ticks: `alignHeadingUpNavigationViewport` returns immediately while `state.searchScreenOpen` is set. The guard used to apply only once there were search results, so a tick between opening Search and typing, or after clearing a query, snapped the map from a place back out to the Nearby ring. Leaving Search refits through `goToInitialView` after the screen is closed.
- A big zoom is given more time (`zoomAwareDurationMs`, `moveCamera`, `js/app.js`): the ease puts most of a zoom into the middle of the move, so a 6x zoom out in 500ms zoomed visibly for only about half of it and read as a snap. Beyond a 3x scale ratio the duration grows by 60% of the requested duration per further doubling, capped at 1200ms; smaller zooms keep the requested duration. Not applied while a browse-origin slide is running (its callers choose a duration so the tween and slide land together), to cinematic moves, or when a caller passes `fixedDuration`.
- **Known limit: the tween follows real frame timestamps.** `moveCamera`'s tween advances on real frame timestamps, so one long frame on a starved page (a slow device, a backgrounded or CPU-starved tab) can carry the camera most of the way to its target in a single step. A global per-frame cap on tween progress was tried and reverted: it slowed every ease and broke specs `13-cluster-selection-siblings`, `33-community-verification` and `48-deliberate-camera-arc`. Only the pivot release and the zoom chase are capped per frame. If this is pursued again, drive every camera and selection motion from a shared motion clock rather than capping progress per tween, and run every camera and selection spec before and after the change (issue #795).
- A browse-origin slide carries any zoom change with it: `startNearbyOriginTransition` records the scale it starts from (`fromScale`) and each un-animated fit eases from it to the final scale on the slide's own curve (`zoomAlongTween`), so Back from a zoomed-in place to the browse view zooms out and pans as one move rather than snapping to the final zoom on the first frame. A real camera tween (`moveCamera`) clears `fromScale`, so a cluster-tap zoom is never eased back towards where it started.
- Every selection holds the map's selection state until its camera move has landed (`holdSelectionMapUntilCameraSettles`, `js/inspector.js`, called by `zoomToSelection` and by `showRoutedSelection`): while a place is selected and this flag is off the renderer hides the Nearby pins and the walking ring, so a selection path that skipped it blanked the map for the whole move (a deep link or in-app link did). It releases when the camera tween, any pending panel transition, the marker fade-out delay before the camera starts and the camera-origin slide have all finished (the fade-out delay counts as a pending camera start, so a short origin slide can never release the hold and drop the zoom) judged by the slide's own end time because `state.cameraOriginTransition` is only cleared when something next reads it. A newer selection that replaces the hold (for example a link followed inside the fade-out delay) abandons the older delayed camera start and clears its pending flag.
- A pick from an expanded group (see "A place picked from an expanded group hides the group's other members" under Selection Camera) skips the outgoing-pin fade wait and so starts its one deliberate move at once; the deliberate-arc rules and the one-continuous-move rule are unchanged (one move, no stacked tweens, no retarget).
- Following a link to a place (`showRoutedSelection`, `js/router.js`: in-app links, back/forward, deep links) frames it exactly as a tap does (`zoomToSelection`): with heading-up navigation on, the camera animates to the heading-up fit (`animateToHeadingUpNavigationViewport`, fitting against the open panel); otherwise to the flat user-and-place fit. A link used to take the flat fit even in heading-up, landing about twice as close as the heading-up follow keeps it, so the next compass or GPS update pulled the camera back out.
- Switching between places: tapping a place in a list returns the panel to its expanded default (`springInspectorBack`, `js/nav.js`: expanded, and back to the default 50% height if the reader had dragged it) and the map makes one zoom to the place, aimed at that settled footprint. The panel's own tap handler (`js/nav.js`) opens a minimised panel only for a tap that began on one (recorded in the capture phase). The same spring-back runs when any nav tab opens a screen, on Back/Forward between screens, and on a map or search selection; a re-tap of the already-open tab only shakes the sheet.
- View transitions animate with configurable duration; all state-change transitions produce exactly one smooth animation with no intermediate jumps. Zoom eases geometrically (`zoomAlongTween`, `js/app.js`): scale is interpolated in log space so each step changes the view by the same proportion, rather than a linear blend that snaps near the end of a large zoom out. The offsets follow the scale (`viewportAlongTween`): a zoom keeps the world point under the camera focus fixed on screen at every step and lands exactly on both ends, so the view does not drift sideways while it zooms; a tween with almost no zoom is a straight pan in which scale and offsets are all blended linearly on one curve, so a far-off world point (heading-up uses large mercator coordinates) never overshoots its start and end screen positions mid-move. An animated Nearby refit requested while another camera move is still in flight (e.g. tapping Nearby during a place's zoom) is queued and runs once that move lands, rather than being dropped (`deferAnimatedNearbyRefit`, `js/app.js`).
- **Pins pause during a scale-changing move.** A `moveCamera` tween that changes the scale (or arcs) (by more than `MARKER_PAUSE_SCALE_RATIO`, 1.1x) and every browse-origin slide pause marker regrouping; a programmatic pure pan and a snapped move do not (a free-panned drag pauses them as the `"pan"` source) (see "Marker grouping pause" under Pinch-to-resize the radius).
- **One ease per destination (`viewportAnimationAlreadyHeadedTo`):** `moveCamera` returns without doing anything when an animation is already in flight toward effectively the same viewport — within 0.5% on scale and 6 device px on `tx`/`ty`. The repeat callers (the GPS watch, the compass tick, the inspector resize drag) re-request their fit many times a second while the target itself barely moves; restarting the ease each time made the camera decelerate toward the end of every ease and then accelerate again from zero, so the motion arrived in visible steps rather than gliding. A genuinely different target still cancels and replaces the running animation as before.
- **Inspector resizing:** The expanded panel has one fixed responsive height across screens and selections; there is no resize handle or per-screen height override. The map is re-fitted only for the existing screen/camera transitions, not because panel content changes.
- **Inspector transitions:** selection and screen-open camera moves no longer wait for the panel's height transition; they measure the settled footprint up front (`assumeInspectorOpen`) and run alongside it. The expanded panel itself has no content-driven height transition.
- **Screen transition ghost (`setInspectorSelectionChrome`):** the outgoing screen is cloned for the slide-out, and every `id` attribute is stripped from the clone. `#inspectorTitle`, `#inspectorBody` and friends live inside `.inspector-screen`, so leaving them on the ghost put duplicate ids in the live DOM for the 310 ms of the animation, and any `getElementById`/`#id` lookup running during a transition could answer with the frozen outgoing copy. The ghost is `aria-hidden` and `pointer-events: none`; nothing addresses it.
- Entering heading-up mode: `renderedNavigationHeading` is eased from 0° (the north-up map that was on screen) toward the live `state.compassHeading`, for the first trusted heading of a session and every later (re-)activation alike; nothing in the drawn heading, rotation, camera or tilt steps in one frame. The ease is a cinematic pan: `headingUpEntryDurationMs` gives `HEADING_UP_ENTRY_MIN_ANIMATION_MS` (650 ms) for a tiny turn up to `HEADING_UP_ENTRY_ANIMATION_MS` (1100 ms) for a half-turn, shaped by a smootherstep (gentle start and landing, `headingUpEntryEase`). Each frame interpolates from the fixed start heading toward the *live* compass heading (keeping the turn's direction if it crosses the half-turn point), so a user still turning is followed and the last frame lands exactly on the live heading with no final step. Selected navigation's camera move (`animateToHeadingUpNavigationViewport`) is given the same duration (or longer, when `moveCamera` stretches a big zoom, in which case the turn is stretched to match). With reduced motion there is no ease: the heading is shown directly. The camera fit does not move at arrival (the north-up map is already fitted for the tilt and a circular ring fits at any heading). The ease forces a full redraw per frame (the CSS-delta shortcut is skipped while `headingUpEntryAnim` is set), bounded by its duration; `requestDraw` is `requestAnimationFrame`-coalesced, so it does not double-schedule with the compass loop. Recovering from a real reset (see below) eases in the same way.
- Leaving heading-up mode ("Leaving heading-up mode"): when the compass heading is lost while the map is on screen (the stale-compass reset above, a worse heading source replacing it, `goToInitialView`'s stale clear), `dropCompassHeading()` does not clear `renderedNavigationHeading`. It starts an ease with the entry's rule (`headingUpEntryDurationMs` of the turn, smootherstep) from the drawn heading to 0 (the short way), stored as `headingUpEntryAnim` with `exit: true`, and `prepareCanvasForDraw` advances it, one `requestDraw` per frame and nothing after it lands (it then clears `renderedNavigationHeading`, so the last frame is exactly north-up, no step). While it runs `headingUpActive()` is false but `headingUpEasingOut()` is true, and every path that projects through the heading follows the drawn one: `navigationMapRotationDegrees` (draw, hit tests), `worldToScreenForOverlay` and the footprints (they check `headingUpEntryAnim`), `tiltRotatedHeadingOffset` (the 3D cull) and `tiltInfluence` (pin collapse), so in 3D the cull, pins and tilt do not switch at the instant the heading goes. If a heading returns mid-ease, the next draw replaces it with an ordinary entry ease from the drawn heading to the live one (no step). The same exit ease (`beginHeadingUpExit`) runs when the visitor is far from the forest (`isFarFromForest()`) and `headingUpActive()` turns false with the compass still live and the map drawn at a heading, e.g. a place picked from a heading-up Nearby map (`prepareCanvasForDraw`'s fall-through branch); losing the location while near the forest keeps its one-frame snap, and `updateFarFromForest` with a place selected calls `startCameraOriginTransition()` before the flip and `zoomToSelection()` after it, so the camera origin basis eases and the place is recentred as one move. A free pan (`beginFreePan` clears `headingUpEntryAnim`), reduced motion, a hidden page and a heading that was not drawn at all snap instead. A selection made while it runs does not cancel it (the map is north-up either way). The camera does not move when the heading is lost: nothing refits the viewport (`navigationAnchorActive()` going false only stops the compass follow), so only the rotation eases. With a place selected, the one thing the lost heading fed that is drawn every frame is the tilt's perspective camera distance (`tiltAvailableAheadCssPx`, which uses the selected anchor while the heading is live and the plain Nearby anchor without it), so the two are blended by `selectedBasisWeight()`. That weight is state (`state.selectedBasisPhase`, advanced once per frame by `advanceSelectedBasis()` in `prepareCanvasForDraw`) that eases toward its target (1 while a place is selected and the heading is live, otherwise 0), always from where it currently is, as the smootherstep of a phase 0..1. The phase moves at constant speed so that it lands with the move it accompanies: it covers what is left of its distance in what is left of the heading turn (`headingUpEntryAnim`) or the camera tween, whichever ends last (`selectedBasisRemainingMs`), and at a fixed rate over `SELECTED_BASIS_EASE_MS` (1100 ms) only when neither is running. The frame a change begins from rest spends no time (the clock only runs while frames do, so an idle gap of seconds with the map still cannot be spent in one step), and a late frame spends at most `SELECTED_BASIS_MAX_FRAME_MS` (50 ms). The first heading arriving with a place selected and the phone already tilted (also after an idle gap), the heading returning mid-exit, and the selection being cleared or changed mid-ease are therefore each one continuous move, not a step (the entry used to switch the camera distance from the Nearby to the selected anchor in one frame, up to about 24%). It requests a redraw only until the phase reaches the target (no loop after it settles) and snaps under reduced motion, a hidden page, or while tilt is inactive (a flat map never draws the basis). `currentNavigationMapRotationDegrees()` returns the drawn rotation while the map eases out. Fits solve against the target (`headingUpFitTiltCamera` passes `targetBasis`), so where the camera lands never depends on how far the blend had got when the fit ran; only the drawn perspective uses the eased weight. The You marker, the ground pivot, the zoom and the destination therefore move in one continuous ease with no frame stepping, at every phone pitch and for a place ahead or behind (a frame-sampling spec in `test/e2e/53-headingup-resize-gps-3d.spec.js`). The camera origin does not switch basis when the heading alone is lost (selecting a place clears any browse anchor, and while far from the forest both bases pivot on the High Beach stand-in; only a flip across the 1,250 m line swaps the pivot between the stand-in and the real fix, which `startCameraOriginTransition()` eases) and the focus anchor is only read by a fit, which does not run. On a flat map the ease starts from the heading actually on screen: between redraws the canvas is the last drawn bitmap spun by CSS toward the live heading (`updateHeadingUpCanvasRotationTransform`), so during a fast turn it is ahead of `renderedNavigationHeading`, and `dropCompassHeading` starts from the live one in that case (in 3D the heading is baked into each redraw). The heading chrome follows the eased heading (`chromeFollowsDrawnHeading()`: an exit ease, or the entry ease that takes over from one, `anim.fromExit`). While it runs the selected-place compass arrow and the Nearby list arrows are referenced to `chromeHeading()`, the drawn `renderedNavigationHeading`, instead of the live (now missing) compass heading, so they turn with the map and land on their north-up bearings on the same frame the map does (`prepareCanvasForDraw` writes `updateCompassOverlay` and `updateOverviewDirectionArrows` once per frame after advancing the heading, and once more on the landing frame; the compass loop skips them meanwhile, so there is one write per frame and no new animation loop that outlives the ease). The flat radar cone fades out over the same smootherstep (`radarConeEase()`): it keeps the world bearing it was last painted at (`state.radarConeHeading`, remembered each draw) so it turns with the map, at the strength it had (`state.radarConeAlpha`) times one minus the ease, and is gone on the landing frame. A heading returning mid-exit keeps the arrows continuing from the drawn heading (no step), the cone's bearing eases to the live one and its strength back to full, landing on the ordinary pointing-up cone. Reduced motion, a hidden page, a free pan and a heading that was not drawn snap as before. The 3D (tilted) cone (`drawUserRadarOverlayTilted`) does the same: during the exit ease, and the entry ease that takes over from it, it is rotated by the remembered bearing minus the drawn heading before the perspective projection, with its fill and rings drawn at `radarConeEase()`'s strength, so it turns with the map and fades; normal heading-up drawing (pointing ahead, full strength) is unchanged. With no live heading and no ease running the tilted cone is not drawn at all. A heading returning within half a degree of the drawn one still starts a short entry ease (250 ms minimum) when the cone is part-faded, so its strength never steps. The Nearby list order still re-sorts by the settled `nearbyListHeading`, which is cleared when the heading is lost. The first-heading fit left pending by a camera move in flight (`headingUpEntryFitPending`) is cleared by `consumePendingHeadingUpEntryFit` as soon as nothing is selected (so a later selection does not inherit an extra animated fit), and while that move is still running the consumer's per-frame redraw request stops after `HEADING_UP_ENTRY_FIT_WAIT_MS` (4 s) so a wedged move cannot hold 60 fps redraws.
- `animateToHeadingUpNavigationViewport(durationMs)` is the single authoritative function for transitioning to heading-up view — it starts the viewport animation while heading interpolation is redrawn frame-by-frame on canvas.
- `setInspectorMinimized(true)` no longer makes any direct viewport change; the caller (`zoomToSelection`, `goToInitialView`, etc.) is responsible for the camera transition after the inspector settles.

### Camera writers inventory

Every write to `state.viewport` (scale, `tx`, `ty`), grouped by how it moves the camera. This is the baseline the camera consolidation (one owner for camera moves) works from; a row changes only when its call site migrates. Line numbers are approximate.

**Tween-driven (through `moveCamera`, `js/app.js`, the single owner of every camera tween; it returns `ignored`, `snapped` or `started`. `moveCamera` is a wrapper kept for existing callers):**

| Caller | Path | Notes |
|---|---|---|
| `applyBoundsToViewport` (`options.animate`) | `fitToPoints`, `fitToBounds`, and everything that fits through them | Optional `cinematic` flag and `deliberate` flag (arc when large, see Animations); caller passes `durationMs` |
| `alignHeadingUpNavigationViewport`, staged pan-then-zoom | two chained `moveCamera` calls | Used when a fit needs a pan before its zoom |
| `alignHeadingUpNavigationViewport`, animated branch | single `moveCamera` via `animateToHeadingUpNavigationViewport` | Heading-up selection and entry; passes `deliberate` through (Nearby return, filters) |
| `animateToHeadingUpNavigationViewport` | `moveCamera` | The authoritative heading-up transition; `deliberate` when a selection or link starts it |
| `centerOverviewOnUserLocation` (`options.animate`) | `moveCamera` | Overview GPS follow (never deliberate except via a deliberate Nearby return) |
| `centerViewportOnPointsKeepScale` (`options.animate`) | `moveCamera` | Keep-scale recentre |
| `refreshNearbyRadiusView` (`animate !== false`, default on) | `alignHeadingUpNavigationViewport` / `ensureOverviewTargetsVisible`; `stagePanThenZoom` runs a pan then a zoom | Nearby refit after a radius or cluster change |
| `ensureUserAndSelectionVisible` (`animate: true`) | the selection fit | `deliberate` for a tapped, linked or searched selection; window resize (`durationMs: 360`) and GPS follow are plain |
| `boot()` first location fix (`cinematic: true`) | `ensureUserAndSelectionVisible` / `ensureOverviewTargetsVisible` with `animate` | The High Beach -> GPS fly-to |

**Direct writes (no tween, applied in the same call):**

| Writer | Function | Notes |
|---|---|---|
| `applyBoundsToViewport` (no `animate`) | `fitToPoints`, `fitToBounds` | Stops any running tween first |
| `alignHeadingUpNavigationViewport`, un-animated branch | heading-up fit, plain nearby fit | Holds on secondary screens and during Search |
| `centerOverviewOnUserLocation` (no `animate`) | GPS follow | |
| `centerViewportOnPointsKeepScale` (no `animate`) | recentre | |
| `ensureUserAndSelectionVisible` (no fix) | 1.2 km framing around the place | Written directly, about line 8092 |
| `zoomAt` | wheel and pinch zoom | Keeps the point under the pointer fixed |
| `setupMapCanvasHandlers` (`js/nav.js`) | drag pan | Writes `tx`/`ty` from drag start |
| `revealMapCenteredOnUser` | boot reveal start frame | Writes the 0.82x frame before the reveal tween |
| `moveCamera` internals | tween tick and its settle at progress 1 | The tween's own writes, owned by the tween |
| `moveCamera` same-target shortcut | when `from` already equals the target | Writes the target and calls `onComplete` |

**Per-frame derivation (outside any tween):**

- `prepareCanvasForDraw` (`js/app.js`) re-derives the camera from the interpolated origin every frame while `state.nearbyOriginTransition` is alive (the browse-origin slide). It writes no `state.viewport` field itself; it calls the un-animated fit path, which reads `fromScale` for the zoom ease.

**Flags and state that decide between these paths:**

- `state.viewportAnimationFrame`, `viewportAnimationFrom`, `viewportAnimationTo`, `locationRevealAnimationActive`: tween bookkeeping.
- `state.nearbyOriginTransition` (browse-origin slide, owns `fromScale` and `nearbyRenderOriginPoint`).
- `state.cameraOriginTransition` (selection basis slide).
- `state.selectionTransition.mapHeld` (holds the Nearby map until a selection camera move lands, set in `js/inspector.js`).
- `state.selectionTransition.viewportPending`, and `selectionCameraTransitionActive()` in `js/app.js`.
- `deferAnimatedNearbyRefit` (queues an animated Nearby refit that arrives mid-tween) and `viewportAnimationAlreadyHeadedTo` (drops a repeat request for the same target).

**Entry points and the path each takes today:**

| Entry point | Path |
|---|---|
| `goToInitialView` | heading-up or flat fit; `force` clears the manual override |
| `zoomToSelection` (`js/inspector.js`) | heading-up tween or flat user-and-place fit, behind `holdSelectionMapUntilCameraSettles` |
| `showRoutedSelection` | same as `zoomToSelection`; forces the inspector open first |
| `setNearbyAnchor`, `restoreNearbyAnchorFromHistory`, `applyNearbyAnchorFromRoute` | browse-origin slide plus a fit; `setNearbyAnchor` clears the out-of-radius reveal |
| `focusNearbyOnClusterGroup` | `refreshNearbyRadiusView({ animate, durationMs: NEARBY_ORIGIN_TRANSITION_MS, stagePanThenZoom: true })` |
| `setOverviewFilters` | nearby refit; out-of-radius reveal for newly added filters |
| `refreshNearbyRadiusView` | nearby refit, animated unless `animate: false` |
| `keepOverviewCenteredOnUser` | GPS-driven overview follow; skips the off-screen check while a tween runs |
| GPS and compass ticks | `alignHeadingUpNavigationViewport` with no options (un-animated), held on secondary screens and during Search |
| window resize (`js/nav.js`) | heading-up: `alignHeadingUpNavigationViewport()`; selected place: `ensureUserAndSelectionVisible({ animate: true, durationMs: 360 })`; overview or secondary screen: `ensureOverviewTargetsVisible({ animate: false })`; otherwise `fitToBounds(false)` |
| `visualViewport` resize (`js/nav.js`) | `handleReportViewportChange` |

---

## Zoom & Input

- **Pointer lifecycle robustness (`js/nav.js`):** `setPointerCapture`/`releasePointerCapture` are always called through `capturePointerSafely`/`releasePointerSafely`, which swallow the `NotFoundError` the browser raises for a pointer it has already finished with. An uncaught throw there aborted the rest of the `pointerup` handler, leaving `state.dragging` true and the lifted finger still in `state.activePointers` — after which the map ignored every subsequent gesture until the page was reloaded. The canvas also handles `lostpointercapture`, tearing the gesture down the same way `pointercancel` does, because the browser can take a captured pointer away (a system edge gesture claiming the touch, the tab backgrounding mid-drag) without ever sending `pointerup` or `pointercancel`.
- Browser/page pinch zoom disabled
- Ctrl+wheel zoom disabled at document level
- Map zoom via: map interactions only (wheel/drag) — there is no on-screen zoom control in the main map UI
- **Wheel and trackpad zoom glides.** The wheel (and a ctrl+wheel trackpad pinch) sets a target and the camera chases it every animation frame with an exponential ease (about 70ms time constant, a slow frame counting as at most ~34ms), so the first event moves the view at once and a stream of events reads as one continuous zoom rather than a jump per event. Each step scales with the normalised delta (`normalizeWheelPixels`): a mouse notch is the familiar 1.22x step, a small trackpad delta a small step. On screens that draw the walking radius the wheel moves a target radius and the *radius itself* glides there (ring and camera fit move together each frame while the pins are hidden and the list is left alone until the glide settles — see "Pinch-to-resize the radius"; `walkingRadiusAtFloor` notice, clamps and `syncSettingsWalkSlider` unchanged), and the gesture's settle timer only starts once the glide has arrived. Elsewhere `zoomAt` glides the map scale with the point under the cursor held fixed (pins fade out for the glide and back in after it, like the radius zoom); successive events re-aim the same glide rather than restarting it, and any new pointer press or camera animation ends it.
- **Dragging the Nearby map pans it freely (free pan).** On the Nearby overview, on a selected place (the location screen with a fix and a compass target, with or without a compass heading, not behind a panel), or behind the Search, Settings or Community screen (`secondaryScreenActive`; the Map setup modal is not one of them: its full-screen backdrop sits over the map, so no drag reaches it, and `mapSetupModalActive()` keeps the compatibility Filter route from counting as a panel while the modal is open), with a GPS fix and no expanded group (`freePanEligible`, `js/nav.js`), a drag past the 4px threshold sets `state.freePan` and the map stays where the pointer leaves it, north-up and heading-up (3D) alike: it never eases back. On a selected place every map gesture takes the camera without a drag first: a wheel or ctrl+wheel step, Safari's trackpad gesture and a second finger each call `beginFreePan` (`selectedPlaceTakesGestures`) and then zoom as a panned map does, so the control appears and the zoom is never refitted back; Nearby off a free pan still resizes the walking radius with them and the panels are unchanged. While free pan is set: `alignHeadingUpNavigationViewport` returns without moving the camera for any caller that passes neither `force` nor `animate` (GPS fixes, compass ticks, plain refits, queued GPS follows); `keepOverviewCenteredOnUser`, the resize refit and the compass-calibration sync stand down; and the map keeps the heading it was explored at (`state.freePanHeading`; `currentNavigationMapRotationDegrees` and `prepareCanvasForDraw` use it) so the compass cannot swing the view round the origin. A deliberate move ends free pan (`endFreePan`): a refit with `force` or `animate` (radius resize by slider, filter change, opening a screen), a selection, `goToInitialView`, a tap that relocates the browse point (`setNearbyAnchor`, `focusNearbyOnMapPoint`), and any frame in which the screen is no longer the one the pan began on (`state.freePanScreen`, `freePanScreenKey`; `reconcileFreePan`, run from `prepareCanvasForDraw`), so opening or leaving a panel ends it. A selected place is keyed on the selection object itself (as `manualCameraOverrideFor` is), so choosing another place of the same type ends it too. Behind a panel free pan matches Nearby for the ring (it fades), the held 3D pivot and the recentre button, but the marks are the panel's own: no pan pause hides them and the pan-reach scan never adds or replaces any (`panReachActive` is false on a secondary screen), so they travel with the map. A selected place is the same, and draws no walking ring, so the ring's opacity is never touched by its pan (Back to Nearby from it is unchanged): its marks and route are the screen's own (no pan pause, and `panReachActive` is false while `selectedCompassTarget()` is set), so they travel with the map, and the routing-graph refit (`refitSelectionAfterRoutingGraphReady`) does nothing while the map is free-panned; expanding the inspector from minimized is a deliberate re-frame and ends it. A selected place pans with or without a heading (`freePanEligible` needs a fix and a compass target, as Nearby needs a fix; without a heading the drag takes the camera through `beginFreePan` directly, with `markManualCameraOverride` as for any unanchored pan), and a pan outlives a heading lost mid-pan as Nearby's does: the map stays where it was left, with the north-up rotation any heading loss gives, the unforced selection follow (`ensureUserAndSelectionVisible`) stands down while `state.freePan` is set, and a forced fit ends it. Activating Recentre from the keyboard behind a panel hands focus to the panel's heading (`#inspectorTitle`, `hideRecentreMapButton`) instead of the map canvas, so Tab carries on through the panel; on Nearby focus goes to the canvas as before. A tap never enters it. After a radius pinch, the leftover finger does not start a free pan (and so does not fade the ring) until it moves beyond a dead zone of `PINCH_HANDOVER_SLOP_PX` (40 CSS px, `state.pinchHandover`); past it the pan begins from the finger's current point, and lifting it without a real move is still not a tap. A second finger, the wheel and Safari's trackpad gesture do not end it (see "Zoom where you are looking" below); off a free pan they resize the radius as before. `startCameraOriginTransition` (the first call of every selection route: map tap, list row, search result, deep link, Back) ends it before anything is fitted, with the held heading snapped to the live one, so the fit is solved at the heading the map will show. Every exit eases the held heading to the live one through `headingUpEntryAnim` (`endFreePan`: `ANCHORED_DRAG_RETURN_MS` for the recentre button, `OVERVIEW_REFIT_ANIMATION_MS` for `goToInitialView`, `NEARBY_ORIGIN_TRANSITION_MS` for a selection) while the camera fit is solved against the live heading, so the landing is the final framing and the rotation never steps; with reduced motion the recentre is one un-animated refit and the heading snaps. While the heading ease runs the tilt projection stays on: `worldToScreenForOverlay` delegates to `worldToScreen`, which includes the tilt, and `worldToScreenForOverlayTilted` and the footprint projection skip a second tilt pass so nothing is projected twice. `startCameraOriginTransition` captures the outgoing pin set before it ends free pan, so the pan-reach pins the reader was looking at fade out in order. The recentre's pause also waits for a refit deferred behind an earlier move (`pendingNearbyRefitOptions`). Beginning free pan drops any refit queued behind an earlier move (`pendingNearbyRefitOptions`), so it cannot fire later and pull the map home.
  - **The 3D vanishing point stays put while panning.** (Ground labels behind the user fade over `TILT_CULL_EASE_MS` (250ms, `behindTiltAlpha`, `js/tilt.js`) as the first-person cull is lifted at drag start and restored at the recentre, rather than popping; a pivot release is dropped when 3D is off or when its ease was never drawn, and the per-frame tilt projection is rebuilt if the viewport moved since it was cached, so two wheel steps in one frame unproject from the current origin; pivot and cull steps count at most ~30fps of time. Reduced motion: movement is instant, but the cull is a pure opacity change, so it takes a shorter linear fade (`TILT_CULL_EASE_REDUCED_MS`, 150ms) instead of switching in one frame. The pivot release and the horizon step when a pan ends stay one frame, with no slide; see Accessibility, "Reduced motion in free pan".) A tilted free-panned map keeps its perspective pivot at the screen point it had when the drag began (`state.freePanPivot`, captured in `beginFreePan`, used by `tiltPivotScreenPoint` in `js/tilt.js`), instead of following the camera origin across the screen. The horizon row (`tiltHorizonCanvasY`) and the perspective scale therefore do not move while the ground slides beneath them; the main canvas, overlay, `projectCanvasPoint`, `screenToWorld` (hit testing) and the far clip all read the same pivot through `tiltProjection()`. `tiltHidesWhatIsBehind()` is false during free pan (the pivot is no longer the user), so the ground and pins behind the user stay drawn; the anchor fraction that sizes the camera distance still uses `tiltCullsBehindByAnchor()` so the horizon does not shift at drag start. When free pan ends the held pivot eases onto the camera origin's screen point over the exit's duration (`state.freePanPivotRelease`; instant under reduced motion), so the projection never steps. No new screen state, so no new snapshot.
  - **Recentre button.** `#recentreMapButton` (accessible name "Recentre map", a real `<button>`, 44px round, hidden by `hidden`) is shown while free pan is set and nowhere else (it is offered on Nearby, on a selected place, and behind the Search, Settings and Community panels). On a selected place whose route is drawn (`recentreShowsRoute`: `canGuideToPlaces()` and the walking graph ready, re-evaluated every frame of the pan) the same button becomes a labelled pill reading "Back to route" (visible text beside the icon, accessible name and `title` "Back to route", `.is-route`, `border-radius: 999px`, still 44px tall, same corner; `setRecentreMapButtonLabel`, restored when it hides) because the map has left the route to the place; with no route (far from the forest, graph not ready) it is the round icon like Nearby; on Nearby and behind the panels it stays the round icon "Recentre map". On a selected place it lands on the selected navigation framing, or, if the compass heading was lost mid-pan (anchored navigation off), on the plain selection fit (forced `ensureUserAndSelectionVisible`, un-animated under reduced motion). Top-right on the phone sheet layouts, bottom-left on desktop, so it clears the sheet, `#nearbyAnchorBar` and the banners. `recentreMap` ends free pan and runs the former release return (`returnAnchoredMapAfterDrag({ recentre: true })`, which also frames the ring behind a panel, where a plain drag release leaves the camera alone:  `alignHeadingUpNavigationViewport({ animate, force, releaseDrag })`, about 400ms, un-animated under reduced motion); it is ignored while a drag is still in progress. The pins fade away and the `"pan"` pause is held until the camera has landed (`settlePan` waits out the tween), whether or not a reach had been scanned, then the ring's own set returns; `goToInitialView` ends free pan the same way. The button has `title="Recentre map"` ("Back to route" in the pill state). When it hides while focused (`hideRecentreMapButton`) focus moves to `#mapCanvas` (`tabindex="-1"`, no ring for pointer users) rather than being lost to the page.
  - **The ring fades while panned.** `beginFreePan` fades the walking-radius ring and the wash outside it out over `RING_FADE_MS` (200ms, together with the pin fade-out) and `walkingRingOpacity()` (`js/renderer.js`) is the one shared opacity `drawWalkingRadius` multiplies in (`fadeWalkingRingTo`, the same shape as `fadeMapPinsTo`, no per-frame allocation; instant under reduced motion). Only the drawing fades: the You dot, the amber browse-anchor marker, the radius, the list and the URL are untouched. On exit it fades back in when the pins return: at once for a non-animated exit, and from `settlePan` for the recentre button / `goToInitialView`, as the camera lands.
  - **Zoom where you are looking.** While `state.freePan` is set, a two-finger pinch, a trackpad pinch (ctrl+wheel; Safari `gesture*` events) and the wheel zoom the map camera about the focal point (pinch midpoint or cursor), not the radius. The pinch (`startFreePanPinch` / `applyFreePanPinch` / `endFreePanPinch`, `state.freePanPinch`) keeps the ground under the fingers' midpoint under it, so the midpoint moving also pans; the wheel reuses `zoomAt` (its glide and its limits: `freePanScaleFloor` (at least `fitScale * 0.65`, and never so far out that the scan cannot cover the screen) to `fitScale * 220`, except that zooming in never shrinks a framing already past the ceiling). The held heading's projection is used (`viewportTranslationFor`), and so is the tilt's: the viewport moves the flat map and the tilt is applied after, so the ground is pinned at the flat position the tilt draws at the focal point (`tiltUnprojectCanvasPoint`, `js/app.js`, the part of `screenToWorld` before the heading rotation). Without it, on a tilted map the first wheel step or pinch frame slid the ground under the cursor or fingers by tens to hundreds of pixels, a jump at the start of the zoom (issue #792). A focal point with no ground (steep tilt) falls back to the view centre. `state.freePan`, the recentre button, the faded ring, `walkingDistanceMinutes`, the list and the URL are unchanged. On Nearby and behind the panels the pins are hidden for the gesture (`"pan"` pause plus the `"freePanPinch"` / `"mapWheel"` zoom sources) and one rescan runs after it settles (`panReachKey` covers the new visible area); on a selected place there is no `"pan"` pause and no rescan, so only the zoom-gesture sources hide the pins while the gesture runs and the place's marks and route travel with the map. On a selected place the same inputs start the pan themselves (no drag first). A blur or hidden page drops every held pointer even where no pause is open. Lifting one of two fingers resumes the pan from where the remaining finger is, with no jump; a blur / hidden page ends the gesture (`endAllZoomGestures`) without leaving the pins hidden, and a Safari gesture with no end is ended by an idle watchdog. Recentre afterwards refits the ring framing at the ring's own scale.
  - **A radius zoom starting off the ring's framing is continuous.** A wheel notch or pinch that resizes the walking radius fits the ring afresh each step; begun while the camera is elsewhere (a recentre still easing home), the first step used to jump the camera onto the ring's framing in one frame. `beginRadiusEntryView` / `blendRadiusEntryView` (`js/nav.js`) keep the starting view and ease it onto the fitted one over `RADIUS_ENTRY_BLEND_MS` (450ms, frame time capped at ~30fps per step; log-scale about the camera origin; skipped under reduced motion or when the jump is small). Free-pan wheel and pinch zoom from the zoom-out floor are continuous frame by frame, flat and tilted (scale, the drawn size of nearby ground, and the ground under the focal point never jump; `66-map-free-pan.spec.js`, "Free pan zoom starts from the camera, far out").
  - **Zooming in splits clusters.** Grouping is by screen-space collision, so zooming in on a panned map splits a badge into smaller groups and single pins once it settles (pins are hidden during the gesture and rebuilt once; the grouping memory is rebuilt with them, and a badge does not re-form after the zoom), and zooming back out regroups them. To let that go all the way, a free-panned map can zoom in to `FREE_PAN_ZOOM_CEILING_FACTOR` (48) times the usual 220x ceiling (`freePanScaleCeiling`, `js/app.js`, times the pixel ratio since a pin box is 44 CSS pixels; about 5cm a device pixel at 1x), so places a few metres apart separate; only places closer than one 44px pin box at that scale (about 2m) can still share a badge. The ring-based zoom and every other path keep the 220x ceiling. The post-zoom rescan covers the smaller visible area, and its trees are chosen by a fixed rank (`sampleStableTrees`, up to `MAX_PAN_REACH_TREES`, 150) instead of an even stride, so scanning a smaller area keeps every tree already drawn there and only adds more: a badge splits into the pins it was made of rather than being redrawn from a different sample. Tapping a cluster badge on a panned map keeps its normal behaviour (`focusNearbyOnClusterGroup`, an expanded group at its own radius) and, being a deliberate move of the browse point, ends free pan like any other tap that relocates it: the recentre button goes and the ring fades back in as the camera lands.
  - **Pins while panning.** The first drag of a free pan (and every later one) begins the `"pan"` marker pause (`beginMarkerPause`): the pins fade out together and nothing is built or tappable. The pause is held while the pointer is down and for `PAN_SETTLE_MS` (250ms) after release (`settlePan`, which also waits out a camera tween or wheel glide). Then `state.panReach` is set once, from `panReachFromViewport`: centred on the canvas centre, out to its farthest drawn ground (`panReachScanMetres`: the canvas corners, flat; tilted, the bottom corners and the row where the ground fades out towards the horizon, `panReachTopRow`), rounded up. Flat, it is capped at `PAN_REACH_MAX_METRES` (12000 m, about the whole forest); tilted, it is not capped and covers the full distance to the ground drawn towards the horizon; either way it falls back to `PAN_REACH_MAX_METRES` if a corner has no ground, so the scan never stops short of what is on screen. A free-panned map cannot be zoomed out past where the farthest corner of a flat canvas is beyond that cap (`freePanScaleFloor`, `js/app.js`, used by the wheel, the Safari gesture and the pinch; the wheel judges the floor at the ground under the cursor (the glide's anchor, reused while a glide holds the same point) rather than the mid-glide screen centre, so a run of notches lands on the same view however many frames each glide got, `66-map-free-pan.spec.js`, "a wheel zoom-out on a tilted, panned map lands on the same view however many frames each glide gets"; never below the forest-wide framing at 0.65x and never above the camera's current scale), so a settled flat view is scanned in full. The floor does not depend on the tilt: a tilted map zooms out exactly as far as a flat one (the tilt follows how the phone is held, so a tilt-dependent floor made the pinch out work only sometimes), and because the tilted scan is uncapped a view that settles tilted has no falsely empty region. The scan runs only when a pan settles, so a view that settles flat and is tilted afterwards keeps its flat scan until the next drag or zoom. The scan's cost is bounded by the dataset, not the radius: each `nearby*WithinDistance` helper walks its whole list whatever the radius, but rejects a point outside a lat/lon box that strictly contains the circle (`scanBoundingBox`, `js/app.js`) before measuring it, with identical results, and the pan-reach tree budget (`MAX_PAN_REACH_TREES`) still bounds the trees drawn; there is no new hint or screen state, so no new snapshot. Every drag after the first re-begins the pause and cancels the earlier settle, so a second drag rescans for its own area. `nearbyWaymarkedPathsWithinDistance` skips a path whose cached lon/lat box (`pathLonLatBounds`) is clearly beyond the radius (`pathBoundsClearlyBeyond`, a deliberately loose lower bound) before measuring its segments; results are identical to measuring every path. A nudge that reveals nothing new is still rescanned (there is no skip guard): tree sampling is distance-based, so a smaller or overlapping reach cannot be proved to give identical pins. The pause ends and the fresh set is revealed with the shared reveal fade. The scan itself runs in `settlePan` (a timer task, never inside a draw frame: about 80-130 ms on a desktop with every filter on, several times that on a throttled phone) through `panReachScanEntries` (`js/app.js`), which keeps the entries keyed by the reach, the active filters, `cowLastUpdatedAt` and the identity of the datasets; `buildFullNearbyIconLookup` only reads them, and scans on the spot, as before, if what is stored is not for the current reach, filters, cows or datasets (a filter change while panned, a reload), so the pins are never stale. The pins show no later than before: the reveal waits for the settle either way. `buildFullNearbyIconLookup` uses `scanOverviewItemsAround(latitude, longitude, maxMetres)`, the same scan the Nearby list runs (`overviewItemsForActiveFilter` calls it too), so pins past the walking ring are drawn; `panReachKey` is part of `nearbyIconLookupCacheKey`, items past the ring are in `outOfRadius`, and the tree budget (`MAX_MAP_TREES`, `sampleSpread`) still bounds the count. The reach feeds the map pins only: the walking ring, the Nearby list, the heading text and `?radius=` are unchanged, and it is ignored with the radius filter off, over an expanded group or on a secondary screen. A tap on such a pin selects it (`isPanReachPin`, `handleMapClick`) instead of moving the browse point. Ending free pan clears the reach and restores the ring set. The pause is self-healing like the others: `reconcileMarkerPausesNow` drops a `"pan"` pause with no drag and no settle timer, and `endAllZoomGestures` (blur, hidden, pagehide) settles a drag whose end never came; pointercancel and lostpointercapture end through the normal pointer-end path.
  - **Other anchored drags hold and ease back.** Over an expanded group (a selected place with anchored navigation is a free pan, above), a single-finger or mouse drag moves the map 1:1 with the pointer. `state.anchoredDragHold` is set from the moment the press crosses the 4px drag threshold until release (a press that stays under it holds nothing, so refits that arrive meanwhile still run; the pan travelled so far is carried over, so nothing jumps), and `alignHeadingUpNavigationViewport` returns immediately while it is set (GPS fixes, compass ticks and queued refits cannot pull the camera back under the finger). On the final release, only if the gesture moved, the camera eases back (about 400ms, `moveCamera`; in one un-animated step with reduced motion, as the recentre button does) to the framing the anchor fit computes; a tap is unchanged. Search and the secondary screens keep the camera where it was left. Wheel input is ignored while the hold is set. A second finger ends the hold and starts the radius pinch as before, and any press on the map ends a wheel radius glide still in flight at the radius it has reached. An un-animated anchored refit cancels a map-scale wheel glide so the glide cannot overwrite it.
- Touch double-tap zoom prevented by `touch-action: manipulation` on `html, body` (CSS only). No `touchend` handler cancels events, so a tap is never swallowed: two quick taps on different nav tabs each navigate. The map canvas and inspector keep `touch-action: none` for their own gestures.
- **Two-finger pinch on the map canvas is repurposed** (rather than left inert once native
  pinch-zoom is disabled): on any screen that draws the walking radius — Nearby, Filters,
  Settings, Report — it resizes that radius instead of the map scale directly, see "Browsing
  Another Spot" under Inspector Panel above. Over a real selection a second touch point is still
  just ignored, same as before this feature existed.

---

## Selected Direction Arrow

- Appears in the inspector title row when: user location exists AND selected navigation target exists
- Aligns to the far right edge of the inspector modal title row and is roughly three times larger than the default title-row arrow size, with title text padding reserved so the arrow and name do not collide
- Shows only the directional arrow; the previous top-of-screen compass card with title/distance text is not shown during selected-location navigation
- Shows directional arrow smoothed with device heading
- Updates continuously via `requestAnimationFrame`
- In heading-up selected navigation mode, the radar cone around the user is drawn on `#overlayCanvas` and points straight ahead on screen while the map rotates underneath it. Outside heading-up mode, the radar cone is drawn at the absolute compass heading on the north-up map. The radar cone outer edge represents roughly 60 metres in front of the user's current GPS position at the current map zoom, so it naturally grows when zooming in and shrinks when zooming out. When the heading is lost it does not vanish: it fades out as the map eases back to north-up, turning with the map (see "Leaving heading-up mode").
- **3D tilt projection:** While tilt is active the perspective is applied in JS, per point, inside `worldToScreen()` — there is no CSS `perspective()`/`rotateX()` on the canvas. `tiltProjectOffsets()` rotates the ground plane by `tiltRotateXDeg()` about a horizontal axis through the user (the pivot) and divides by the camera distance `tiltPerspectivePx()`. Ahead of the pivot the projected row converges on a finite horizon at `-P/tan(T)` (`tiltHorizonCanvasY()`), so ground is drawn all the way to it; behind the pivot `tiltDepthScale()` eases the camera depth onto a ceiling so the perspective magnification never exceeds `TILT_BEHIND_MAX_SCALE` (3x). It follows the true curve up to `TILT_BEHIND_KNEE_RATIO` (half) of the ceiling's depth and then joins it smoothly, so rows stay in order down the screen and the sideways spread stays bounded; nothing is clamped onto a shared row or flung to the screen edges. `screenToWorld()` inverts the same curve (`tiltUnprojectDy()`), so a tap behind the user resolves to the spot drawn there. Every caller (canvas, overlay pins, radar, destination pointer, viewport fit offsets) shares this one rule through `tiltProjectScreenPoint()`/`headingUpTiltedOffset()`; projected points are never marked clipped. `tiltProjection()` caches the camera (angle, distance, pivot, DPR) per frame, sharing `_overlapRectCache`'s invalidation points; without that cache every projected point would re-derive the camera distance through `bestVisibleCanvasRect()` and read DPR from a DOM attribute. `tiltFarClipCssPx()` bounds how much world the draw loop walks, at the distance where the perspective scale falls below `TILT_FAR_FADE_RATIO` (0.1) and the horizon haze has already erased the ground. `worldToScreenFlat()` is the untilted position (raw viewport transform plus heading rotation) and is what viewport fitting and on-screen visibility checks use — feeding them tilted coordinates would let horizon compression near the top of the screen read as "point near the edge" and retrigger a re-fit every frame.

  This replaced a CSS `perspective()`/`rotateX()` on the finished bitmap, which could not satisfy "nothing disappears at any tilt angle" for two independent reasons: a finite rotated bitmap runs out of pixels short of the horizon (leaving a blank band at the top of the screen that grows with tilt and that no amount of overscan closes), and the part of the plane below the pivot swings towards the viewer until it crosses the camera plane, at which point the browser clips the layer and the perspective divide flips negative. Oversizing the canvas for heading-up made the second failure strictly worse — more canvas below the pivot crossed the camera at a lower tilt angle — so the canvas is no longer oversized at all.
- **3D tilt distance fade:** When tilt is active, `drawTiltDistanceFade()` runs on `#mapCanvas` after all terrain/route/pin content. It uses `globalCompositeOperation = "destination-out"` so erased pixels become transparent and the `.map-stage` background shows through — a seamless match with no hardcoded colour. It is anchored to the horizon row rather than a fixed fraction of the canvas: everything above the horizon is erased outright (that region is sky), and the 28%-of-height band below it is hazed off with a gradient, so only genuinely distant ground is softened. The overlay canvas is unaffected since it is a separate DOM element layered above.
- **Entering tilt after the first real location fix is eased.** Orientation readings can already
  have settled while location is pending or the default location is shown. When a real fix
  replaces that flat view, pitch easing starts from flat toward the latest sensor target,
  instead of revealing the settled perspective in one frame. This applies to gentle tilt and
  full 3D, including beta-only orientation without a compass heading. Later GPS fixes retain
  the current tilt so location updates do not restart the transition.
- **3D tilt mode radar:** When tilt is active (`tiltActive()` true), the radar is moved from `#mapCanvas` to `#overlayCanvas` and each arc point is explicitly projected through `projectCanvasPoint` (the same perspective math used for overlay pins). The arc is drawn as a series of 24 line-segment steps rather than `ctx.arc()` so the foreshortening is geometrically correct. This makes the cone appear to lie flat on the tilted ground plane — a `ctx.arc()` circle drawn without that projection is visually ambiguous and reads as a vertical fin. In non-tilted heading-up mode the radar remains on `#mapCanvas` as before. Max tilt angle is 75° (`TILT_ROTATEX_MAX`); threshold to activate is 12° (`TILT_BETA_THRESHOLD`); the camera distance is derived per-frame by `tiltPerspectivePx()` (see "3D tilt mode" in `spec.md` for the device-independent horizon math), not a fixed pixel value.
- Selected destination artwork and its location details title are redrawn together at a throttled 15 Hz (`SELECTED_ICON_FRAME_MS`), without repainting terrain or rebuilding routes. The motion module reuses scratch canvases, caches at most eight prepared icons and renders at most 15 distinct artwork frames per second. Selected road/path line pulses retain their separate 50ms full-map timer (`SELECTED_PULSE_REDRAW_INTERVAL_MS`).

---

## Nearby loading hold

A plain Nearby boot used to repaint its list several times (High Beach stand-in, real fix, dataset and tree arrivals).
`boot()` now holds the list (`beginNearbySkeleton(mode)`, `js/inspector.js`) and the list renders once, at release. (A
reader's own input during the static hold is applied at once, see below, so that path can render twice.)

- **Where it applies.** Bare `/nearby` (the generated static index, the production entry URL) and an `app.html` launch.
  Not `/nearby/<slug>/` or `/find/<slug>/` landings, selection hashes, other screens, a non-default-filter static
  index, or a no-JS visitor.
- **Static index mode.** The server-rendered list stays on screen (it is the valid default list) with
  `aria-busy="true"` on `#inspectorBody`; `selectOverview()` rebuilds nothing until release. There is deliberately no
  visual treatment: JS adds it after first paint, so a dim would flash at boot (and flash for nothing when the rebuild is
  the same list). No skeleton replaces it, so there is no static, skeleton, list triple jump. If the reader leaves Nearby
  during the hold (a place, Settings) and returns, the static list is gone, so the mode becomes "skeleton": the skeleton
  slides in as the screen entry and the one real render still comes on release. `aria-busy` is dropped whenever another
  screen replaces the body.
- **Skeleton mode (`app.html`).** A skeleton (`.nearby-skeleton`: rail pills and six shimmering rows, `aria-hidden`, no
  focusable placeholders, shimmer off under `prefers-reduced-motion`) is painted at first paint with `#inspectorType`
  reading "Finding places near you…". Its rail, rows and heading match the real list's boxes so the swap does not shift
  layout (tested). A screen entry (back, Nearby tab) slides it in like any list.
- **Release (`releaseNearbySkeleton()`).** Once position has settled (a fix, a refusal or no request) and the trees and
  places have arrived or `NEARBY_SKELETON_TREE_WAIT_MS` (2 s) has passed, the hold ends and the list renders once. The hold
  lasts that whole span, not only until a fix and data are in, so tree arrival cannot reorder a list already drawn.
  If a gesture or an open Filters/Search screen makes `selectOverview()` return early, the next call draws the list.
- **Bound.** `NEARBY_SKELETON_MAX_MS` (8 s) from boot. If the first fix is still on its way the hold stays (boot's own
  location bound, `BOOT_LOCATION_TIMEOUT_MS`, ends it) and the skeleton becomes the "Requesting your location…" state, so no
  stand-in list paints only to repaint on the fix; a static list stops dimming but is still not rebuilt. Otherwise it releases.
- **Explicit changes apply at once, where there is a live list.** On the static index, while Nearby is the active screen,
  any rendered filter change (a rail tap, Map setup, or a popstate re-apply with `render:true`), a radius pinch or a wheel
  ends the hold (`endNearbyHoldForInput()`), so the list never ignores the reader's input while GPS is pending. The static
  list is also marked stale, so the render that follows the input rebuilds it at the new radius or filters. That path can
  paint once for the input and once more when the fix lands: accepted, since a list at a stale radius would be worse.
  A skeleton has no list to resize, so it keeps holding and the one real render uses the new filters or radius. Input while another
  screen (a place, Settings) is open does not touch the hold, so returning to Nearby still gets the one held render.
  A locate tap ends any hold.
- **One way out.** `endNearbyHold()` is shared by release, a reader's own locate tap (`locateUser`, not initial),
  `showNearbyLocatingState()` and boot's error path, and clears `aria-busy`.
- **No "still loading" copy, on purpose.** `loadMapData()` does not wait on the network (`state.dataLoaded` is true almost
  at once; datasets arrive incrementally), so the hold can never run out of time with the data unloaded. If it somehow does,
  the skeleton stays only until the next `selectOverview()` (every dataset arrival calls it) or boot's error path ends it.
- **Boot failure.** Boot's error path ends the hold and leaves nothing busy. It never replaces server-rendered
  content: on the bare `/nearby` static index, a `/nearby/<slug>/` landing or a `/find/<slug>/` page the generated list or
  place stays on screen as it was, and the "Could not fully load map data" message appears only in an otherwise empty
  panel (any other `app.html` route). That error stays until the reader navigates: later arrivals (walker data, a
  location fix) that ask Nearby to render do not replace it (`selectOverview()` skips while it is showing; the Nearby
  button, the back arrow, a map tap that refocuses Nearby or another screen clears it). Snapshot: "Nearby, map data failed" (static index, list retained).
- Snapshots (`test/e2e/67-nearby-skeleton.spec.js`): "Nearby, loading skeleton", "Nearby, still locating after the wait",
  "Nearby, static list held while settling" (needs the build's `nearby-index.html`, as the visual job runs it).

## Loading Overlay

- `#loadingOverlay` starts `hidden` in `app.html`, so a no-JS visitor or a crawler sees the
  server-rendered content already in `#inspectorBody` immediately, with nothing covering it
  (`spec-marketing.md` §6.6/6.7's whole point for a `/nearby/<slug>` or `/find/<slug>` page) —
  `boot()` (`js/app.js`) only ever un-hides it once JS actually runs.
- **Installed/native launches only** (`isInstalledAppContext()`: `display-mode: standalone`,
  iOS's older `navigator.standalone`, or a Capacitor `window.Capacitor.isNativePlatform()`) get
  the full-screen blocking card: step-by-step progress per data source, each step rendering an
  icon (spinner/checkmark/error), label and count, dismissing ~600ms after all steps complete.
  This is a deliberate app open, usually served from the service worker's own caches, where the
  branded wait reads as a splash screen rather than something hiding content the visitor already
  has.
- **Every ordinary browser tab** — including every `/nearby`, `/nearby/<slug>` and `/find/<slug>`
  page — never shows the blocking card. The same element is styled via the `.inline` class
  (`css/loading.css`) as a thin, non-blocking progress bar fixed to the very top edge of the
  viewport instead, with `pointer-events: none` so it never intercepts a tap; the brand line,
  intro copy and step checklist stay in the DOM (moved off-screen, not removed, so anything that
  reads them — e.g. the step-icon artwork check in `test/e2e/01-loading.spec.js` — is unaffected)
  but are not shown, since this variant has no room for them. The map and the page's own static
  content stay visible and interactive underneath for the whole load, which is the point: nothing
  here blocks the user from the content while data loads in the background.
- Both variants subscribe to the same `setLoadStep` callbacks from the data-fetching layer and
  dismiss the same way (`hideWithFade`) once loading finishes.
- **The map canvas itself joins the first reveal rather than sitting there already fully drawn.**
  A `.map-stage::after` pseudo-element veil (`css/base.css`, the same backdrop tone the stage
  already shows through a transparent canvas, at reduced opacity) sits over the canvas area —
  above both `#mapCanvas`/`#overlayCanvas`, below the inspector/nav/legend/banners — and fades
  away over 240ms the moment `.map-stage` gets `.map-revealed`, added by
  `revealMapCenteredOnUser()` in the same beat as the inspector's own entrance
  (`triggerInspectorEntry()`) and the camera's animated pan/zoom into place — one choreographed
  moment instead of three things finishing independently. In the non-blocking browser path
  (above) the veil doubles as a loading cue in its own right while content is already visible
  and interactive underneath. A separate overlay layer deliberately, not a `filter`/`opacity` on
  the canvas itself: either one, even eventually set back to "none"/`1`, was measured to leave
  Chromium's compositing of the canvas a few thousand pixels off from one that was never
  filtered — a sibling layer never touches the canvas's own rasterisation, so once its opacity
  reaches 0 the canvas is pixel-identical to before this existed. 240ms is deliberately short:
  it has to finish well inside the shortest post-reveal wait any committed visual-snapshot
  baseline uses (`02-overview.spec.js`'s 400ms) so a baseline is never captured mid-fade.
  Respects `prefers-reduced-motion` (snaps instead of fading).
- `revealNoRealLocation()`'s `applyDefaultLocation()` (the High Beach stand-in) is guarded by
  `hasRealLocation()`: because the non-blocking bar no longer holds up clicks on
  `showConsentBanner()`'s own "Enable location" button the way the old full-screen overlay
  incidentally did, a fast tap can land a real GPS fix before `boot()` reaches this fallback, and
  without the guard that real fix was overwritten back to the stand-in the moment it got there.

---

## GPS and Compass Resilience

The app must keep location, compass, and nearest-items always current. Several recovery mechanisms ensure this on iOS where sensors can silently stall:

- **`state.lastLocationUpdateAt`** — set to `performance.now()` on every successful `watchPosition` callback. Used to detect GPS silence.
- **Camera-facing GPS smoothing (`ingestLocationFix` / `advanceLocationGlide`).** `watchPosition` delivers roughly one fix a second and consecutive fixes wander several metres under tree cover, while `state.userLocation.point` is the camera anchor, the scale fit's origin and the 3D pivot at once (`cameraOriginPoint`) — so a raw fix moved the whole map at once. Measured walking toward a destination ~80 m away with the heading held still, the map lurched 15.8 px on average and 26.2 px at worst on each fix frame against 0.3 px on the frames between: a once-a-second twitch. `ingestLocationFix` therefore does not move the position at all; it records the new fix as a target, with a time constant taken from that fix's own reported `accuracy` over `LOCATION_SMOOTHING_ACCURACY_DIVISOR` (10), clamped to `LOCATION_SMOOTHING_MIN_TAU_S`–`LOCATION_SMOOTHING_MAX_TAU_S` (0.3–2.5 s), so a 5 m fix is followed almost as given and a 25 m one is leaned on hard. `advanceLocationGlide()` then eases `state.userLocation` toward that target one frame at a time. A move past the snap distance is not wander — a first fix after a gap, or coming out of a tunnel — and lands at once, as does the first fix of a session. Between consecutive fixes (within `LOCATION_WANDER_GAP_MS`, 3 s) the snap distance scales with the new fix's own reported accuracy: `LOCATION_SNAP_ACCURACY_MULTIPLE` (4) times the accuracy, floored at `LOCATION_SMOOTHING_SNAP_METRES` (30 m) and capped at `LOCATION_SNAP_MAX_METRES` (150 m). A fixed 30 m was inside the wander of a 20–30 m fix, which lands 30 m or more from where the walker stands on many fixes, so each one landed raw and the marker jumped tens of metres in a frame. After a longer gap the 30 m floor applies. **Travelling faster than walking pace is not wander either, so it is carried rather than eased:** at or above `LOCATION_FAST_TRAVEL_MPS` (5 m/s, 18 km/h) the target follows a straight line fitted through the fixes of the last `LOCATION_TRACK_WINDOW_MS` (15 s), by least squares on x and y against time (`fitTravelTrack()`, which needs at least three fixes spanning `LOCATION_TRACK_MIN_SPAN_MS`, 3 s). `glideTargetAt()` evaluates that line at the current time, carried at most `LOCATION_DRIFT_MAX_MS` (2 s) past the newest fix, so with no further fix (a tunnel) the position holds rather than running on. Averaging across the window is what keeps GPS wander out of the direction and speed of travel: an earlier version carried each fix on the chord between two fixes, and under 8 m fixes the marker wandered sideways by up to 16 m and stepped backwards on roughly one frame in ten. The line moves continuously, so a new fix shifts the target slightly rather than moving it. The ease uses the quickest time constant (`LOCATION_SMOOTHING_MIN_TAU_S`), so the marker trails the train by about speed × 0.3 s. Until a track exists (the first three seconds of a journey) a fix is eased at that same quick constant rather than landed raw. Landing each fix raw, as travel used to, stepped the marker up to 40 m per frame under that noise. While travelling, `panViewportWithUser()` moves the map by the marker's own movement each frame (north-up Nearby only, and not while a camera tween is in flight), so the map slides under the marker rather than re-easing once a second. A fix `LOCATION_FAST_SNAP_METRES` (150 m) or more from the previous one still lands at once (lost fixes, a tunnel), and the fixes before that gap are dropped from the track. Any fix that lands raw starts the fix history afresh. The app starts on a stand-in location, or a coarse first fix, that can be hundreds of metres from the walker; the real fix then lands, but the earlier fix stayed in the history for up to 15 s, where it read as the walker covering ~30 m/s and bent the fitted track. The marker then ran off along that track and snapped back once the stale fix aged out. So the speed baseline and the travel track only ever draw on fixes since the last raw landing, and that landing fix is their starting point.

Speed comes from the fix's own `coords.speed` when the device reports one, otherwise from the distance covered since a fix at least `LOCATION_SPEED_BASELINE_MIN_MS` (8 s) old, within the fix history (`recordFixAndDetectFastTravel`, keeping `LOCATION_SPEED_HISTORY_MS` of fixes). Consecutive fixes cannot be used for this: two fixes 12 m apart, a second apart, is ordinary wander under trees.

  **One continuous filter, not a per-fix low-pass feeding a fixed-length glide.** That two-stage form was tried first and is wrong: it only recomputed its target when a fix arrived, so a single fix followed by silence left the position permanently short of the last thing the device actually reported — fine while `watchPosition` keeps firing, wrong the moment it stops. Easing toward the newest raw fix on every frame smooths identically while fixes keep arriving (each new one moves the target before the last has been reached, so the wander averages out) and always converges on the truth when they stop.

  **Driven by its own animation frames (`ensureLocationGlideLoop`), not only by the draw loop.** `prepareCanvasForDraw` advances it too, so the position is current at paint time, but that cannot be the only driver: the map stops painting while a secondary screen is open, and the position would freeze part-way until something else requested a draw. Both of these failure modes were caught in CI by the settings spec, which sets a position once, opens Settings, and waits for `state.userLocation` to reach it. Glide progress is integrated against a clamped `dt` with the same staleness rule as the heading-up scale ease, and a gap past `HEADING_UP_SCALE_EASE_STALE_MS` lands on the target rather than integrating a jump; a duplicate call within one tick does nothing, so the two drivers cannot double-advance a frame.

  Because the ease writes `state.userLocation` itself, the camera, the fit, the route head and the "You" marker all move together and cannot disagree. Result on the same walk: 0.5 px average and 3.5 px worst on a fix frame, against 0.4 px between — motion spread evenly across frames instead of concentrated in one. Both functions sit in the two GPS ingestion paths (`applyLocationFix` and the `watchPosition` callback) rather than in a getter, so anything that assigns `state.userLocation` directly — the unit suite, and the e2e specs that place the walker somewhere — is unaffected. `state.rawUserLocation` keeps the unfiltered fix.
- **`visibilitychange` recovery + foreground heartbeat (`setupVisibilityRecovery`)** — fires when the tab returns to foreground AND via a 10-second `setInterval` that runs while the app is in the foreground:
  - If no orientation event has arrived in >15 s **and the walker has actually moved since the tab was backgrounded** (`hasMovedSinceBackgrounding()`, below), `dropCompassHeading()` clears `state.compassHeading` (and `compassHeadingTarget`, `nearbyListHeading`) so the map goes north-up rather than showing a frozen direction (eased back, not snapped: see "Leaving heading-up mode"), and `resetCompassCalibration()` is called so the next readings go back through the calibration gate below rather than being trusted immediately. New events restart heading-up automatically. (Compass stale detection is only done on visibility return, not on the periodic tick.)
    - **`hasMovedSinceBackgrounding()`** — `pauseBackgroundedTracking()` snapshots `state.userLocation` into `state.backgroundedUserLocation` the moment the tab goes hidden. On resume, `recoverStalledCompass()` compares that snapshot against the current `state.userLocation` with `distanceMetres` and the 30 m floor (`LOCATION_SMOOTHING_SNAP_METRES`) that `ingestLocationFix` uses for a gap or teleport. `ingestLocationFix` applies that 30 m floor to a fix after a gap of more than 3 s, or when the fix's accuracy is unusable; a consecutive-fix jump is judged at 4× the fix's accuracy, floored at 30 m and capped at 150 m. This check stays a fixed 30 m floor. A phone that was simply put down for a while has a stalled sensor but an unchanged position — the last heading is still a good guess, and clearing it anyway was what made returning to the app spin the map back to north and then re-rotate to essentially the same heading it already had, with no movement to justify it (reported as "it does a rotation when I get back to the app, even when I've not moved"). Left alone, later orientation events still ease the heading toward the truth through the ordinary smoothing tick (`startCompassSmoothing`), just without the reset in between. No baseline (nothing was recorded) or no current fix is treated as "can't tell" and falls back to clearing, same as before this existed.
  - Orientation listeners are removed and re-added to coax iOS back into firing `deviceorientation` events. (Only on visibility return.)
  - `restartStaleGpsWatch()` — if the GPS watch has not delivered a position in >20 s, the watch is cleared and `ensureLocationWatch()` is called to start a fresh one. Called on both visibility return and every 10-second tick so iOS GPS stalls are caught even when the tab stays in the foreground.
- **Stranded animation frames (`releaseStrandedAnimationFrames`, called first on every foreground resume)** — every animation loop in the app re-arms itself from inside its own `requestAnimationFrame` callback and parks the pending handle on `state` (`animationFrame`, `overlayAnimationFrame`, `compassAnimationFrame`, `viewportAnimationFrame`), so a second request cannot stack a duplicate loop. Backgrounding breaks that contract: rAF callbacks do not run while hidden, and a frame requested just before the app went away is frequently dropped outright rather than delivered on return (iOS does this routinely on an app switch). The handle is then set for ever and the duplicate-loop guard silently becomes a *no loop at all* guard — `requestDraw()` never paints again, `startCompassSmoothing()` never eases the heading or the tilt again, and a stranded `state.viewportAnimationTo` keeps `selectionCameraTransitionActive()` true, which makes `alignHeadingUpNavigationViewport()` bail on every call. Between them that is the "the compass and the 3D tilt stop updating after I come back from another app, and only a reload fixes it" report. `handleForegroundResume()` therefore cancels and nulls all four handles (via `stopViewportAnimation()` for the viewport one, so `viewportAnimationTo` is cleared too), resets `state.compassAnimationTime` so the first frame back does not compute a dt measured in minutes, and then restarts the loops with `startCompassSmoothing()` and `requestDraw()` — the sensors that would normally kick them can take seconds to resume, or may already be delivering into a loop that is no longer running. `releaseStrandedAnimationFrames()` itself runs only on resume, never on the 10-second heartbeat, since cancelling unconditionally would kill legitimately in-flight animations — the heartbeat reaches it only through the wedge check below, which first proves a frame is overdue.

- **Wedged animation loops (`recoverWedgedAnimationFrames`, on the foreground watchdog heartbeat)** — the resume hook above only fires on `visibilitychange`/`pageshow`, and iOS routinely suspends and resumes a page without firing either; a callback that throws before it re-arms strands a handle the same way, and every one of these loops calls deep into fitting, overlay and draw code. Either way the parked handle — which *is* the duplicate-loop guard — silently becomes a "no loop at all" lock, and the symptoms are the ones above: the map stops repainting, heading and 3D tilt stop easing, and a stranded `viewportAnimationTo` keeps `alignHeadingUpNavigationViewport()` bailing on every call. Reported from the field as the map simply freezing, recoverable only by reloading. Each loop therefore stamps `state.<loop>AnimationFrameRequestedAt` when it asks for a frame and clears it when that frame actually runs (`requestDraw`/`draw`, `requestOverlayDraw`); the compass and camera ticks retain their stamps through rendering as described below, and a request still pending `ANIMATION_FRAME_WEDGED_MS` (2 s) later is a wedge by definition — a frame runs within ~16 ms, so two seconds is far past any plausible scheduling delay on a loaded phone. The watchdog then calls `releaseStrandedAnimationFrames()` and restarts the loops with `startCompassSmoothing()` + `requestDraw()`. Unlike the resume hook this is safe on the 10-second heartbeat precisely because it acts only on a provably overdue request: a loop whose frames are running is never touched, and an in-flight camera animation is never cancelled. It also returns early while the page is hidden, where no rAF callback is expected to run at all.
  The compass smoothing and camera animation loops retain their watchdog timestamps throughout rendering and clear them only on a normal stop (or replace them when scheduling the next frame). A transient rendering exception therefore remains detectable even while fresh direction readings continue arriving; the foreground heartbeat restarts the loops and clears any stranded camera transition that would block compass following, without a reload.
- **Background battery saving (`pauseBackgroundedTracking`)** — when the tab/screen goes hidden (`visibilitychange` → `document.visibilityState !== "visible"`), the GPS watch (`navigator.geolocation.clearWatch`) and the 60-second location-tracking beacon interval (`stopLocationTracking()` in `js/tracker.js`) are both stopped, since `enableHighAccuracy: true` GPS polling and periodic network beacons are the largest background battery drains. It also snapshots `state.userLocation` into `state.backgroundedUserLocation` for `hasMovedSinceBackgrounding()` above. On return to visibility, `ensureLocationWatch()` restarts both (it starts the GPS watch and calls `startLocationTracking()` internally). The 10-second `restartStaleGpsWatch` heartbeat keeps running while hidden but is a no-op since it only acts when a watch is active.
- **Return-to-overview compass stale check** — `goToInitialView()` checks if no orientation event has arrived in >5 s. If so, `compassHeading` is cleared (and `resetCompassCalibration()` called) before rebuilding the overview, preventing the map from snapping to a stale heading-up direction.
- **Anchor continuity (`balancedNavigationAnchorY`).** Where on screen the camera puts you during selected navigation is `headingUpAnchorFraction` (the bearing-mirrored anchor) for a two-point crow-flies line, and the ahead/behind split of the routed line for anything longer. That split divides the focus rect by how far the fitted route reaches ahead of the pivot versus behind it, so with nothing ahead it returns the top of the rect (you at the top, the whole route below) and with nothing behind the bottom, always inset by `headingUpFitMarginPx` at both ends so `maxScaleForHeadingUpPoints` still has room to divide by. It runs across that whole range with no "is there anything on both sides?" guard, deliberately: there used to be one (`ahead <= 0 || behind <= 0` fell back to the plain anchor) and it was a cliff, because the two formulas are far apart at the boundary while a single vertex decides between them. Walking a route that runs behind you, the last junction you have not yet reached is exactly such a vertex, and walking past it -- or a `SELECTED_ROUTE_RECOMPUTE_MIN_METRES` (20 m) route re-solve dropping it -- stepped the anchor 138 px in one frame, reframing the map by 97 px and snapping the zoom 23% (measured in the browser with the heading held still so nothing else could move the camera). Letting the split run to its own limits removes the step with no threshold to tune, and the limits are also the better framing: on the route fixture at beta 20 the route fills 0.75+ of the binding axis anchored at the top against 0.61 falling back to the plain anchor. The two-point fallback keeps the plain anchor because one of those two points *is* the pivot, so there is no shape to split.

  **The split is dampened toward centre when the route's own left/right extent, not its ahead/behind reach, is what ends up binding the zoom.** The ratio above is purely a function of ahead/behind *distance*, with no regard for how far the route strays side to side -- so a route that winds through real streets (not uncommon even to a destination a few hundred metres away) routinely has its eventual scale capped by that side extent instead, well short of what the ahead/behind split assumed it was reserving room for. The anchor still sat at the ratio's own extreme regardless, so the route rendered as a small, zoomed-out cluster stranded near one edge of the reserved band with the rest of it empty -- reported from the field as a selected destination landing "too high up on the screen," far from the inspector sheet below it. Measured on a real 335 m routed destination (27 points, winding through real streets): as little as 11% of the reserved ahead/behind room actually used, across roughly half of all possible compass headings. `balancedNavigationAnchorY` now also tracks each point's side (left/right) offset from the pivot and computes `fillRatio` -- the fraction of the reserved vertical band the route would actually fill at the scale its own side extent alone permits, clamped to `[0, 1]` -- then blends the split that fraction of the way from centre (0.5) to its full ratio, rather than always taking the full ratio outright. A route whose side extent is not the binding constraint (side is small, or the route is long/wide enough that ahead/behind would always be the tighter fit regardless) has `fillRatio` clamp to 1, exactly reproducing the original, already-measured behaviour above; only a route whose side extent is doing the binding gets pulled back toward the centre, in proportion to how little of the reserved room it would actually use.

  **The anchor's own screen placement is damped separately from the scale fit (`resolveHeadingUpAnchorFraction`/`dampedHeadingUpFocusY`).** Both `headingUpAnchorFraction`'s bearing mirror and `balancedNavigationAnchorY`'s ahead/behind split are functions of the *live, rotating* heading, so simply turning on the spot -- neither the walker nor the destination moving an inch -- continuously slides the anchor, and with it the user's own marker, up and down the screen: reported from the field as "it seems to move the user's position up and down a lot when rotating round, even when it's not helping at all with navigation." Unlike the scale fit above, this had no hysteresis at all before, so it tracked every degree of heading noise. `resolveHeadingUpAnchorFraction` holds/eases it exactly the way `resolveHeadingUpTargetScale` holds/eases the scale -- a `HEADING_UP_ANCHOR_HOLD_RATIO` (12%) deadband of the focus rect's height, then an ease at the same rate as the scale's zoom-in ease -- as a *fraction* of the focus rect's own height, not an absolute canvas y: the rect itself can shift position between calls for reasons that have nothing to do with the compass (a resize, the inspector opening, the canvas's own heading-up overscan sizing in for the first time), and holding a stale absolute position across such a shift places it nonsensically inside the new rect. It is keyed on `selectedCompassTarget()` identity, so a fresh selection never eases in from wherever a *different* target's anchor last settled -- it snaps immediately, the same way `manualCameraOverrideFor` is keyed on selection identity elsewhere. Deliberately **not** folded into `navigationFocusPoint()` itself: `maxHeadingUpNavigationScale` still fits against the instantaneous (undamped) anchor on every call, exactly as before -- smoothing that input too made the scale fit chase a *lagging* anchor instead of the live one, which swung further and more often triggered the urgent one-frame snap while walking a route with a swaying heading. Only where the anchor is used to place the camera (`alignHeadingUpNavigationViewport`'s `ty`, and `animateToHeadingUpNavigationViewport`'s initial one, forced) is it damped; the destination's on-screen position, solved by the undamped fit, is unaffected.
- **Heading smoothing is angle-adaptive.** The tick in `startCompassSmoothing` eases `state.compassHeading` toward `compassHeadingTarget` with an exponential filter whose rate scales with the remaining angle, from `COMPASS_SMOOTHING_MIN_RATE` (2.5/s) for sensor jitter up to `COMPASS_SMOOTHING_MAX_RATE` (14/s) at `COMPASS_SMOOTHING_FAST_DEG` (40°) and beyond. A fixed 14/s rate made the map twitch with every sensor sample; a deliberate turn still catches up quickly. In front of the filter, `onDeviceOrientation` ignores readings within `COMPASS_TARGET_DEADBAND_DEG` (1.5°) of the current `compassHeadingTarget`, so sub-degree wobble never moves the target at all (a reading held inside the deadband for `COMPASS_DEADBAND_RELAX_MS`, 1.5 s, is accepted, so a phone held still settles on the true heading rather than sitting up to the deadband off it); while pitch is still easing (`tiltBetaTarget` more than `COMPASS_PITCHING_THRESHOLD_DEG`, 1°, from `tiltBetaSmoothed`) that deadband widens to `COMPASS_PITCHING_DEADBAND_DEG` (3°), because heading cross-talks with tilt. The deadband also grows by up to `COMPASS_UPRIGHT_EXTRA_DEADBAND_DEG` (3°) scaled by `(tiltBetaSmoothed / 90)²`, because the heading from a near-vertical phone is noisy even when held still. Pitch readings are likewise ignored within `BETA_TARGET_DEADBAND_DEG` (1°) of `tiltBetaTarget`.
- **Compass calibration gate (`registerCompassCalibrationSample`)** — whenever `state.compassHeading` is `null` (cold start, or just after either staleness clear above), `onDeviceOrientation` does not trust the very first raw reading. Phones commonly need a moment of physical movement for a magnetometer/fused-orientation sensor to settle, and rotating the map to whatever the first reading says is the "dodgy" initial-load state this guards against. Instead, raw readings are buffered in `state.compassCalibrationSamples` (trimmed to a trailing `COMPASS_CALIBRATION_WINDOW_MS` = 900 ms window) and `state.compassHeading` is only set once at least `COMPASS_CALIBRATION_MIN_SAMPLES` (4) of them agree within `COMPASS_CALIBRATION_STABLE_SPREAD_DEG` (6°) of each other (`isCompassCalibrationStable`/`compassCalibrationSpreadDegrees`, using the same circular `shortestCompassDelta` used for smoothing). If it's still unstable after `COMPASS_CALIBRATION_PROMPT_DELAY_MS` (1500 ms), a non-blocking "move your phone in a figure-8" banner (`#compassCalibrationBanner`, `showCompassCalibrationPrompt`/`hideCompassCalibrationPrompt` in `js/app.js`, styled in `css/map-ui.css`) is shown — the map stays fully interactive and north-up-anchored on the user underneath it. The user can dismiss it (`dismissCompassCalibrationPrompt`, wired in `js/nav.js`'s `setupInspectorHandlers`) for the rest of that calibration cycle; `resetCompassCalibration()` clears the dismissal along with the sample buffer so a later re-acquisition can prompt again. `COMPASS_CALIBRATION_MAX_WAIT_MS` (6000 ms) is a safety valve: calibration force-completes with the latest reading once exceeded, so a device whose readings never settle still gets heading-up navigation rather than being blocked indefinitely. Once a heading is trusted, subsequent `onDeviceOrientation` events bypass the gate entirely and update `compassHeadingTarget` directly as before. Rotation is deliberately held back during calibration, but the anchored *zoom* fit is not gated on a heading at all (`nearbyNavigationAnchorActive()` only needs `state.userLocation`) — so `registerCompassCalibrationSample` also drives `startCalibrationViewportSync()`, a `requestAnimationFrame` loop that calls `alignHeadingUpNavigationViewport({ force: true })` every frame (rotation comes out as 0° since `headingUpActive()` is still false) until a heading is trusted. The `force: true` is required, not cosmetic: `resolveHeadingUpTargetScale` holds and then eases zoom changes (rather than applying them) whenever `headingUpCompassSensorActive()` is true (compass events arrived in the last `HEADING_UP_SENSOR_ACTIVE_MS` = 350 ms) so zoom doesn't fight an in-progress rotation — but `onDeviceOrientation` sets `compassLastEventAt` on every raw reading regardless of calibration state, so that "sensor active" condition is true throughout the entire calibration window even though there is no rotation for the zoom to fight (`headingUpActive()` stays false). Without forcing, the initial fit would have to cross the hysteresis band and then ease in, arriving over the following second rather than being established before the map is first shown — and while calibration is still running there is no rotation for it to fight, so there is nothing to smooth over. Forcing keeps the boot fit exact, rather than the "zoom only corrects after it rotates" bug this exists to fix. This mirrors what `startCompassSmoothing`'s own tick already does once heading exists, and exists because that tick previously provided incidental "self-heal on the next frame" zoom correction for races like the `state.dataLoaded` one above — since calibration no longer calls `startCompassSmoothing()` until trusted, without this separate loop the initial zoom could get stuck wrong (e.g. that dataLoaded race, or any other timing gap) until the next GPS fix, which in practice often meant "until the user physically moved". `startCalibrationViewportSync()` stops itself once `compassHeading` becomes finite (handing off to `startCompassSmoothing`'s tick) and carries its own copy of the `COMPASS_CALIBRATION_MAX_WAIT_MS` safety valve so a stalled sensor (no further orientation events to deliver the check inside `registerCompassCalibrationSample`) still force-completes rather than looping forever.
- **Return-to-overview no longer flattens tilt** — `goToInitialView()` re-fits the camera to the nearby overview (`ensureOverviewTargetsVisible`/`fitToBounds`, 500ms animation) immediately and unconditionally, regardless of the current tilt state or prior screen (a selected-item navigation view, cluster-detail, or Filter/Settings/Feedback). There is no flatten-to-2D step: if the phone is tilted when Nearby is opened, the map keeps its current 3D perspective throughout the re-fit animation rather than leveling out first, matching how tilt already behaves during every other screen transition (see "3D tilt available on every screen").
- **`watchPosition` error handler** — on `PERMISSION_DENIED` (code 1, mid-session permission revoke), the watch is cleared; no gate or other blocking UI is shown, since the app must stay usable without location. The map keeps whatever fix it last had (the locate button re-requests on tap if the reader wants to). Transient `TIMEOUT` and `POSITION_UNAVAILABLE` errors are tolerated; `watchPosition` continues trying automatically.

---

## Location Gate & Tracking Consent (offline-safe)

The location gate (`#locationGate`) must work fully offline:

- **`css/tracking.css` is in `APP_SHELL`** — it styles `.privacy-note`, the one-line disclosure shown next to every "Enable location" button (the location gate and the onboarding location step). Losing it offline leaves the note unstyled but does not block the button.
- **Location gate button gives immediate visual feedback** — the button is disabled as soon as it is tapped (preventing confusion from the geolocation or compass-permission async wait). `setLocationGateVisible(true, ...)` always re-enables the button so it is interactive again whenever the gate re-appears with a new message (error, compass prompt, etc.).
- **Compass permission (iOS)** — `DeviceOrientationEvent.requestPermission()` is a device API that does not require internet. On failure or denial nothing is shown: there is no full-screen compass gate, and the map and list stay usable without compass. On iOS the permission is requested from the locate or navigate tap itself (`locateUser`, `requestCompassPermissionIfNeeded({ fromGesture: true })`, `js/app.js`), since the geolocation callback is not a user gesture. Compass navigation is not requested while the map is using the default High Beach stand-in: visitors without a real location fix can browse the map and see the existing no-location notice without a blocking compass prompt. Navigation controls become active after a real location is shared.
- **Geolocation** — GPS works without internet. The `locateUser` callback (success or error) triggers `setLocationGateVisible` which re-enables the gate button.

---

## Accessibility

The arrival line (`.arrival-line`) is plain visible text, always rendered and collapsed to nothing while empty (never `display:none`). What a screen reader hears is a separate visually hidden polite announcer (`#arrivalAnnounce`, `role="status"`, created empty once at startup (boot), so it is in the accessibility tree before any arrival). It is written once, only when the walker crosses in ("You've arrived"; "You're here" on selecting while already in range is visible text only, never announced), and cleared when the line goes or the selection changes, so a re-render of the same selection or a later fix never re-announces. The settle ring and haptics honour reduced motion.

Keyboard and screen-reader support for the app shell, on top of the arrow-key/Enter navigation
already documented for Nearby/Search result rows under Overview Content and Secondary Screens.

- **Modal dialogs.** The two full-screen overlays — `#locationGate`, `#onboardingOverlay` — carry `role="dialog"` and `aria-modal="true"`,
  each labelled via `aria-labelledby` (or `aria-label` for onboarding, whose heading text changes
  per step). Opening one calls `activateModalFocus(container, { onEscape })` (`js/nav.js`), which:
  moves focus to the dialog's first focusable control; traps Tab/Shift+Tab so focus cycles within
  the dialog instead of escaping to the map behind it; closes the dialog on Escape where an
  `onEscape` handler is supplied (the location gate and
  onboarding have no dismiss action and ignore Escape); and restores
  focus to whatever triggered the dialog once the returned `deactivate()` runs. The onboarding
  overlay additionally moves focus to each step's `<h2>` (given `tabindex="-1"`) as the step's
  content is re-rendered, since replacing `innerHTML` would otherwise drop focus to `<body>`.
- **Screen-change status.** The inspector is rewritten wholesale on every screen change and keystroke, so it is not a live region. `#inspectorStatus` (`role="status"`, visually hidden, `js/nav.js` `announceInspectorStatus`/`watchInspectorHeadingForStatus`) announces the new screen's title when the heading changes and, once typing pauses, the search result summary. Updates are debounced so a burst is announced once, and text equal to what is already there is not rewritten, so re-rendering a screen with the same title stays silent.
- **Loading overlay.** `#loadingOverlay` is a named group ("Loading map data") and not a live region. Its progress bar is a `role="progressbar"` with `aria-valuemin`/`aria-valuemax`/`aria-valuenow` (0-100), and each step carries visually hidden "done"/"failed" text for screen readers reading through it.
- **Drag handle grab area.** The 20px drag strip has a 44px grab area (`.inspector-drag-handle::after`): it runs `--grab-overhang` (24px) below the strip, into the heading, and stops short of the heading's top-right corner so Sign out and the compass arrow take taps over their whole box. Nearby's sticky category rail (`.filter-rail`) is pinned `--grab-overhang` below the scroller's top rather than at it, so once the list is scrolled the stuck rail starts where the grab area ends and the top edge of every rail icon selects its category (card open or not) instead of starting a sheet drag. The gap above the stuck rail is painted in the title's colour (a box-shadow behind the title, which is stacked above it) so list rows do not show through.
- **Focus-visible styling.** `css/base.css` gives buttons, links, inputs, selects, textareas and
  `[tabindex]` elements a visible focus ring (`:focus-visible`), solid `var(--nav)` rather than a
  translucent tint — the original `rgba(60, 99, 130, 0.35)` (and the slider thumb's `0.6`, in
  `css/inspector.css`) blended down to under the 3:1 contrast WCAG 2.4.11 requires against the
  app's light backgrounds, so a keyboard user's focus was moving correctly but nothing on screen
  showed it. The walking-radius range input (`css/inspector.css` `.walk-radius-range`) styles its
  `::-webkit-slider-thumb` / `::-moz-range-thumb` on `:focus-visible` specifically, since the
  browser's default outline lands on the track rather than the draggable thumb.
  The Nearby search field (`.search-field`) keeps its input ring-less and draws the same solid
  3px `var(--nav)` ring on the field wrapper while the input has keyboard focus.
- **Focus lands on the page without a click.** `boot()` (`js/app.js`) focuses the skip link as
  soon as the page is interactive, before the location/onboarding checks that may open a modal.
  A full page load doesn't reliably hand keyboard focus to the document — it can sit in the
  browser's own chrome instead — so without this, a keyboard-only visitor's first Tab could go
  nowhere obvious. If a modal opens next (the location gate or onboarding), `activateModalFocus`
  moves focus into it immediately after, taking precedence; this only matters on the path where
  none does. It also means a mouse/touch interaction with the map — panning, tapping a tree —
  which leaves nothing focused (the canvas is never itself a focus target) doesn't cost a
  keyboard user an extra Tab afterward either: browsers resume sequential focus navigation from
  wherever it last was, which is the skip link's position from this same boot-time call, so the
  very next Tab reaches the nav row directly rather than restarting the whole document from the
  top.
- **The nav row works without JS.** The four tabs are `<a href>` links (`/nearby`, `/nearby/search`, `/feedback`, `/settings`) rather than buttons; `js/nav.js` calls `preventDefault()` on click and switches screens in place, so with JS off or not yet booted a tap navigates to the matching route.
- **The nav row is always reachable.** `#nearbyToggle`/`#searchToggle`/`#reportToggle`/
  `#settingsToggle` live in their own `<nav class="inspector-actions">`, a sibling
  of `#inspector` in `app.html` rather than nested inside it, placed immediately before the aside
  in markup so Tab still reaches it right after the skip link. Being a separate element also means
  the bar is unaffected by whatever `#inspector` itself is doing — open, minimized, or pushed
  around by the on-screen keyboard (see "Keyboard avoidance" below) — so it is always reachable
  and visible regardless of which screen (Nearby, a selection, Search/Filter/Settings/Report) is
  currently shown below it. Map setup is not part of this row — see "Filters is reached from
  Nearby, not a nav peer" below.
- **Keeping keyboard focus in view.** The Nearby/Search results list (`.nearest-list`) scrolls
  inside `#inspectorBody`, so moving focus through it — with the arrow-key handler
  (`handleNearestListArrowKey`, `js/nav.js`) or with plain Tab, which uses the browser's own
  default order and runs no handler of ours — could previously land the focused `.nearest-item`
  row outside the visible scroll area with nothing on screen to show focus had moved.
  `handleNearestListArrowKey` now calls `scrollIntoView({ block: "nearest" })` on the row it
  focuses, and a delegated `focusin` listener on `#inspectorBody` does the same for any
  `.nearest-item` focused by another means (Tab included), so a keyboard user's focus is always
  scrolled into view.
- **Reduced motion in free pan.** With `prefers-reduced-motion: reduce`, anything spatial stays instant: when a free pan ends
  the held 3D pivot lets go in one frame (`tiltPivotScreenPoint`, `js/tilt.js`; no `freePanPivotRelease`), so the tilt horizon
  steps once to its final row and does not slide, and the held heading snaps. A pure opacity change with no movement is
  acceptable if it is short, so the labels behind the user (`behindTiltAlpha`) fade linearly over
  `TILT_CULL_EASE_REDUCED_MS` (150ms, against 250ms with motion) as a pan begins and as the recentre lands, rather than
  popping. `behindTiltAlpha` scales opacity only and moves nothing, which is why it is the one exception.

---

## Legend / Key

Always visible, shows active marker semantics:

- 🌳 Trees
- 🐄 Cows
- 🍺 Pubs & bars
- 🍽️ Restaurants
- ☕ Cafés & tea huts
- 🛒 Shops
- 🚆/🔴 Underground stations
- 🚌 Bus stops
- ⇄ National Rail
- 📜 Historic sites & landmarks
- 🪧 Plaques & memorials
- 📍 Generic locations

---

## URL Hash / Deep Linking

The full routing model — the URL for each screen, history entries, back/forward — is in
[spec.md](spec.md) § "URL hash / navigation state". What matters for rendering:

- Every screen is reflected in the URL, for restore, for sharing, and so back retraces the trail
- `/nearby/filter`, `/settings` and `/feedback` open those screens (spec.md "Routing"); `#report=<text>` pre-fills the report textarea with `<text>: ` when the field is empty (a saved draft is never overwritten). All are handled in `applyRoute()` before the selection lookups
- `applySelectionFromHash()` is called after the 320 ms loading-overlay pause (after the overview snap, before the animated reveal) so the selection zoom overrides the overview snap rather than being overridden by it
- URL writes are suppressed while a route is being applied and throughout boot (`routeApplyDepth`, `routerBooting`), so the URL never overwrites the entry it is being read from
- A `/nearby/<slug>` category page (`spec-marketing.md` § "Category pages") IS the app — the generator templates it directly off `app.html` — so the URL path itself names the category (a subfilter's own, or a whole group's) to pre-filter Nearby to. `applyShowFilterFromQuery()`, called once right after data finishes loading in `boot()`, first tries `filterKeysFromFindPath(location.pathname)` (reversing the slug's hyphen back to the filter key's underscore; every member key at once for a group slug) and falls back to the `?show=<filterKey>,<filterKey>` query param only if the path didn't match — a leftover entry point from before category pages became real app instances, kept for any older link still using it. `<slug>` of `filter` or `search` never matches a category (those two are the Filters/Search screens' own paths), so this is a no-op there. Either way it calls the existing `setOverviewFilters(keys, { persist: false, render })` for every key recognised in `ALL_OVERVIEW_FILTER_KEYS`. An unrecognised or absent value changes nothing — this is not a hash route and carries no history entry of its own.
- **`boot()`'s own call passes `render: false`.** `setOverviewFilters()` normally re-renders the Nearby list immediately (`selectOverview()`), which is correct for a live navigation (`applyRouteFromUrl()`, the back/forward/hand-edited-hash entry point, keeps the default `render: true`) but wrong at boot: `state.userLocation` doesn't exist yet at this point in `boot()` — the location/`applyDefaultLocation()` branch runs afterward — so an immediate render there showed `activeFiltersShowFullListWithoutLocation()`'s dataset-order, unsorted full list (not the nearest-first, radius-filtered one spec-marketing.md § "Category pages" describes), which `revealMapCenteredOnUser()`/`revealNoRealLocation()` then immediately overwrote with the real one moments later — a visible double-render on every `/nearby/<slug>` landing (reported as "the side nav loads, shows, hides, shows again"). `render: false` skips straight to `requestDraw()` and leaves the one render that follows (inside `revealMapCenteredOnUser()`/`revealNoRealLocation()`, once a real or `DEFAULT_LOCATION` origin actually exists) as the only one.
- **Links that open a nearby view are styled as such.** Every related card in a place's Nearest and
  Related sections (`relatedCategoryLinksHtml`, js/inspector.js) carries the `nearby-link`
  modifier: a forest-green border and label (css/inspector.css), so they read as a move into the
  map rather than a neutral pill.
- **Nearby filter rail.** The top of every Nearby view (plain `/nearby`, a `/nearby/<slug>/`
  landing, a shared `?show=` link) is `filterRailHtml()` (js/app.js), prepended by
  `overviewNearestHtml()` to every return path, empty states included. It replaces the old
  `/nearby/<slug>/` breadcrumb chips.
  After a category change `announceNearbyResultStatus()` (js/nav.js) says the Nearby result count (or the
  empty-state text) through the screen-reader status `#inspectorStatus` once the list settles; GPS
  refreshes of an unchanged list are silent. A boot load error in the inspector body is announced too.
  The Nearby cue row (`is-cue`) keeps a 1px gold edge.
  `nav.filter-rail` labelled "Filter nearby places" holding the strip row (`.rail-strip`: the seven group icons in
  `.rail-icons#railFold`, then the fold chevron) and the peek card. **Owner feedback: the expanded area felt too busy.**
  The rail at rest is therefore just the strip row: there is no meta row, no "Tap a group for categories" caption, no
  Everything link, no Map setup link and no whole-group switch. The whole icon row can be folded away (see "Fold").
  - **The strip.** Seven round group icons (`button.rail-ico`, one per `FILTER_GROUPS` entry: Nature, Food,
    Transport, History, Locations, Stories, Events), every one visible at once, and the fold chevron
    (`button.rail-fold`) as the eighth item of the same row. Every cell is at least 48px tall. **Geometry
    (owner design review):** the band has no side padding, so it is the full sheet width; the icon row is inset 8px each side (the fold is 36px with a 44px hit area). The fold is a fixed
    `--rail-fold-w: 36px` (the same in `.rail-strip`, `.rail-ghost` and `.nearby-skel-strip`) and the seven group
    cells (`flex: 1 1 0`, `min-width: 38px`) share the rest. **Deviation from the 44px-wide target:** at a 340px sheet
    each cell is about 41.1px wide ((sheet - 52) / 7, from the 8px insets and the 36px fold; never below 40px); cells reach 44px at about a 360px sheet. Narrower than
    7 x 38 + 36 = 302px, at 200% zoom or with large text the row wraps (`flex-wrap`) rather than clipping or scrolling
    sideways, the fold staying last in the DOM. **Group icons:** no ring; the glyph is the hero (80% of the disc, the same size on and off,
    `.rail-ico-disc` = `clamp(36px, 100% - 4px, 48px)`, so about 37px at a 340px sheet, 41px at 390 and 48px at 430, at least 4px apart at 390 and 2px at 340).
    Off: the full-colour glyph (no grayscale, full opacity) on a transparent disc, so it reads as available. On: the
    same glyph on a `--tile-press-bg` tint with a 1.5px `--verified-green` inset ring, and the count badge is the second non-colour cue. Open: the open icon's disc
    takes the soft fill and the 16px `.rail-ind` bar sits under it. Hover (hover devices) draws the same 1.5px green inset ring. An icon is on when any of its
    subcategories is shown and the reader has narrowed (see Everything); a selected disc has a `--tile-press-bg` tint,
    a 1.5px `--verified-green` inset ring and the count badge, and an unselected disc is a full-colour glyph with no fill or ring. A count badge (`.rail-ico-n`, at least 16px, ringed in the band's colour; it grows with the text size, so the digit never clips at 200% text, and the digit clips its own line so a font with tall metrics adds no overflow)
    shows how many of the group's subcategories are shown, only when the icon is on. Accessible name: "Nature: 2 of 3
    categories shown", or "Nature: showing everything". Icons carry no `aria-pressed` (a tap opens the card, it does
    not toggle); the name keeps the state, and `aria-expanded` and `aria-controls="railPeek"` point at the card. Sizes
    are `calc(Npx * var(--icon-scale))` (the 44px targets stay minimums; the icon cell's minimum width scales too, so a larger scale wraps the row rather than overlapping discs). The count badge text is 0.6875rem. One 16px indicator bar (`.rail-ind`) sits under the open icon.
  - **Chip width is state-independent.** An off chip reserves its tick's space (`visibility: hidden`, not `display: none`) and on chips keep the off weight, so a chip is the same width on or off and toggling never reflows the rows or changes the card height.
  - **Scroll anchoring.** `.inspector-scroll` opts out of scroll anchoring only while a rail move runs (`.is-rail-moving`,
    set and released by `suspendScrollAnchoring()` in js/inspector.js), so the move's translate is not counted twice;
    every other screen anchors as normal.
  - **Tap model and why.** Tapping a group icon opens that group's card (or switches the open card to it); tapping
    the open group's icon closes it. Chips toggle sub-categories. There is no whole-group switch: chips are the one
    way to change sub-categories from the rail. Opening a card never changes the filter set (exploring "what is inside
    History?" must not silently change results). A press held for any length is an ordinary tap that acts on release
    (there is no long-press shortcut to Map setup). `setupRailPressGuards()` in `js/nav.js` is the only press handling
    left: a press selects no text (`user-select: none`, `selectstart` and `contextmenu` cancelled on every rail control),
    so a long press shows neither a selection nor the phone's own menu.
  - **The card.** One shell (`.rail-peek-wrap#railPeek` > `.rail-peek`, `role="group"` labelled by its heading,
    `data-rail-peek="<group key>"`) is always in the markup and `hidden` while no group is open, so its live text is
    a persistent node. Head: one compact row, the group's icon and name (taking the free space) and the close button
    at its end. **The count is not shown (owner feedback O9):** `.rail-peek-count` (`aria-live="polite"`; the only live
    region in the rail) stays in the markup as a persistent, visually hidden node (1px, clipped) that is a direct child of the
    `nav` (after the card, not inside it: a live region inside the `hidden` card is out of the accessibility tree while no
    card is open and can miss its first text, so it lives outside and `patchRail` edits it in place) whose text, "N of M
    shown" or "Everything shown · tap one to narrow" under Everything, is still updated in place so a screen reader
    hears the change after a toggle; the icon badges and their accessible names ("Nature: 2 of 3 categories shown")
    are unchanged. The static page renders the same hidden node. The group icons carry no `title` (a `title` becomes the accessible description, and so no hint is read to a keyboard or screen-reader user). Holding an icon does nothing beyond a tap; there is no long-press shortcut, and a press on a rail control starts no text selection or phone menu. The head's 36px row holds the title (`--tile-name-size`, name at weight 600, 20px icon) and close
    only, and the close button ("Close Nature categories"): a `--accent-soft` circle (`max(28px, 1.75rem)`, so it grows with the text) with a 44px hit area (an
    `::after` anchored to the head's top-right, so it starts at the head's top edge and stays inside the card: it never reaches the strip above, so the fold and the seventh icon keep their full bottom edge), tucked 4px into the card's padding so it sits about evenly (4px) from the card's top and right edges. **Overlap rule:** where a chip sits directly under the close button their hit areas overlap by a few pixels, and the close button wins (`z-index: 1`), so it keeps its full 44px; a chip directly beneath the close button gives up roughly its top 8px to the close button. The card is quiet: `--surface-soft` with a 1px `--border-soft` border,
    `--tile-radius` corners and no shadow or gold edge (`--rail-card-edge` is gone), sitting flush under the strip with 8px
    side margins (the card's padding is 7px plus its 1px border, so its title and chips start exactly where the list cards do) and 6px below. The rail's colours are existing tokens (`--ink`, `--muted`, `--accent-soft`,
    `--forest`, `--tree`); chip outlines (`#8a8e94` on `--panel`) are above 3:1. Below it one chip (`button.rail-chip`, `aria-pressed`, `data-rail-sub`) per subcategory, each with
    its `appIconHtml(subfilter.icon)` and label, and a checkbox-like circle after them at the chip's end (`.rail-chip-check`, defined once as
    `RAIL_CHIP_CHECK` in `js/categories.js`, shared with the generator; `aria-hidden`, `aria-pressed` carries the state), so on and off differ by more than colour. Chips
    are about 36px tall and the close button 28px, each with a 44px-tall hit area (a `::before` or `::after`). Chips keep the card open.
  - **Groups read larger than sub-categories (owner feedback O8).** A group's glyph is about 30 to 36px in a 40 to 48px
    disc; a chip's icon is 16px (times `--icon-scale`), so a group disc is always visibly bigger than a chip icon
    (`71-nearby-category-strip.spec.js` compares their rendered boxes). **Chips are tick-only (owner feedback).** Every
    chip looks the same on or off: `--panel` fill, a 1px `#8a8e94` outline (3:1 against white as a UI boundary), `--ink` text at
    0.9375rem (15px, never bold) and a full-colour icon. The state is a 16px checkbox-like circle at the chip's end (inline-end, so it follows RTL), always
    drawn so a chip is exactly as wide on as off: unselected is a hollow circle with a 1.5px `--muted` stroke; selected is
    a filled `--verified-green` (#2f7953) circle with a white tick (about 5.3:1), and the outline of a selected chip is
    `--verified-green` too (no fill change). Hover darkens the outline (`#5d6167`; `#245d3e` when on). Chips are about
    36px tall with `10px` inline-start and `9px` inline-end padding, a 6px gap and a 4px margin before the circle (order: icon, label, circle), and keep a 44px-tall hit area; the row gap is 12px (so
    neighbouring rows' hit areas meet, overlapping by a pixel so the exact midpoint is never a dead spot) and 6px between chips. Chips wrap
    onto a second row when a group's chips do not fit one (Nature's three at 390); readable text wins over a single row.
    All sizes go through `--icon-scale` and the text uses rem, so 200% zoom stays usable (the row wraps).
  - **Group icon strip padding.** Each group cell pads its disc 8px above and below (the loading skeleton's and the
    static rail's cells match), so the strip at rest is airy; the padding does not change when a card opens, so opening
    never shifts the strip.
  - **Saving.** A chip toggles that one subcategory (`railNextFilters()`). It saves through
    `saveFilterSet(next, { railTap: true })`, so a reload keeps the set, with an 8ms vibration where
    `navigator.vibrate` exists. A result with no category selects Everything, never an empty set.
  - **Everything.** Everything is a state, with no control of its own. When `railSelection()` is empty (every category
    shown, whether by switching the last chip off or by every chip being on) icons render unpressed with no badge,
    chips unpressed and the card count reads "Everything shown · tap one to narrow". From there a chip narrows to just
    that subcategory. **Owner decision (kept simple, at the owner's request):** there is no visible Everything control
    or count; getting back to everything means switching off the last chip. Only the no-JS static pages treat plain
    `/nearby` as the Everything target (reached from the logo and the Nearby nav). In the live app the Nearby tab
    resets the open card and the fold, and the saved selection stays.
  - **Narrow and large text.** At 320px wide, or 390px with 200% text, the strip wraps and an open card still fits: the fold
    chevron stays inside the sheet and reachable, and the list below scrolls (`71-nearby-category-strip.spec.js`). The
    keyboard focus ring of an icon or the chevron is drawn inside the control (`outline-offset: -3px`, in the 48px box around
    the 40px disc), because the band is stuck at the scroller's top edge and runs the full sheet width, and a ring
    drawn outside would be clipped there.
  - **Map setup.** Reached from the Settings "Map setup" row (its description reads "Choose which categories show in Nearby and on the map.") (see "Filters is reached from
    Nearby, not a nav peer"). It opens exactly as the old toolbar button did (a modal over Nearby, starting from the
    saved set; closing with no change saves nothing).
  - **Fold.** The reader can fold the icon row into a slim bar and open it again. The fold button
    (`button.rail-fold`, `data-rail-act="fold"`, `aria-expanded`, `aria-controls="railFold"`) is one node in both states,
    so focus stays on it through every move (and it is focused explicitly after a fold, since Safari does not focus a
    tapped button). Unfolded it is the chevron ending the strip row, named for its action, "Hide categories" (the folded name, "Show categories: ...", is the matching action). Folded,
    `.filter-rail.is-collapsed` hides the icons and the card and the button becomes the whole slim bar in that same single
    row (the summary and the chevron), so a tap anywhere on it unfolds. **Icons then names (owner design review):** the
    summary (`railSummary()`) shows one decorative 20px icon per chosen group (up to all seven, 4px apart, 8px before
    the text, vertically centred; `.rail-summary-icons`, `aria-hidden`, `alt=""`) and then names with no counts: the first
    two groups in play, then `+N` for the rest ("Nature", "Nature, Food", "Nature, Food +2"). "Everything" (every
    category shown) has no icons. The text wraps rather than
    truncating and follows saves (`patchRail`). The bar is 36px tall (0.875rem, weight 600, padding `0 16px`,
    the 20px `--tree` chevron 16px in from the right edge, pointing down, at the same x as the expanded chevron in the 36px cell) with a 44px hit area, so it is clearly
    slimmer than the expanded strip (about 38px against 54px at 390). Expanded, the 20px chevron points up in the fold's
    44px cell, centred on the disc row. The folded name is "Show categories: " plus that visible text (a verb, and it contains the visible
    text, WCAG 2.5.3); its accessible description (`#railFoldHint`, a visually hidden node) says what the fractions
    count, so the fractions remain for screen readers only: "Nature: 1 of 3 categories shown, Food: 1 of 4 categories shown,
    2 more groups". Folding while a card is open
    closes the card in the same move (`state.nearbyRailGroupKey = null`); unfolding comes back with no card. Folding
    with no card open shortens the rail by about 16px (the list moves up or down in one step). Tab order: seven icons, then the fold button;
    Enter or Space folds and unfolds. GPS refreshes, filter saves and Map setup closing keep the folded state and the
    focus on the fold button (the rail node is patched, never rebuilt).
  - **Remembered on the device.** The choice is written to `localStorage` key `forest-finds-rail-collapsed-v1`
    (`"1"` folded, `"0"` open; `loadRailCollapsed()`/`saveRailCollapsed()` in `js/app.js`, every access in
    try/catch so blocked storage just means the choice is not remembered) and read into `state.railCollapsed` at
    boot. First paint matches it: `nearbySkeletonHtml()` draws the slim-bar skeleton (`.nearby-skel-rail.is-collapsed`,
    the same one-row height as the real bar) when folded is remembered, so the real rail replaces it
    without the list jumping.
  - **Landings and opening a card from folded.** A `/nearby/<group>/` or `/nearby/<subcategory>/` arrival opens that
    group's card, and a card needs the strip, so for that visit the card wins: `railIsCollapsed()` (a pure getter) yields to the landing's card, and
    `state.railVisitUnfold` keeps the rail unfolded for the visit once that card is closed (set by `setRailGroupKey()`,
    cleared by `resetRailVisit()` on every fresh arrival). Nothing is written to the remembered choice, so the fold
    returns on the in-app return to plain `/nearby` (the Nearby tab, which closes the landing's card outright, or Back)
    as well as on a reload. The first-visit invite does not unfold it. A card
    can only be opened from an unfolded rail in the UI; if `toggleRailPeek()` is asked to open one while folded it
    unfolds (and remembers it) first. The reader's own fold on a landing pins "no card" and is respected until
    the next arrival re-derives from the path. The static `/nearby/<slug>/` pages render unfolded; when the
    booted app hydrates one (`swapStaticChipsForRail()`) a remembered fold is applied in that single swap, with
    no animation (the list below the rail moves up once, instantly). That one-time jump on the plain `/nearby` static page is
    accepted: there is no inline script to read the stored choice before first paint.
  - **Static page placeholders.** The static rail reserves the space of the JavaScript-only controls with inert,
    `aria-hidden`, invisible placeholders (`.rail-ph`: the fold chevron ending the strip row and the card head's
    close), and uses the identical count string, so the strip row, the card's edges and its count do not move at boot
    (`40-nearby-filter-rail.spec.js` compares the card, count, close, chevron and rail geometry, height and chip ticks at
    360px and 390px, and with JavaScript off asserts every placeholder is `aria-hidden`, `inert` and not tabbable). The
    no-JS page has no Everything link (accepted: on the static pages, and only there, plain `/nearby` is the Everything target, reached from the logo and the
    Nearby nav; in the live app the Nearby tab resets the card and fold and keeps the saved selection). Its chips carry the circle glyph, and an on chip also carries a visually hidden "(shown)" (`.rail-chip-state`) so a screen reader hears its state without `aria-pressed`.
  - **Focus after setup.** When Map setup closes (Escape, Done, close, backdrop), focus
    returns to what opened it if it still exists, otherwise to the fold button.
  - **Motion robustness.** A save or a GPS refresh while a card or fold move runs replaces the nodes after the rail;
    `followRailMove()` gives the new nodes the same translation sharing the rail's own animation start time (the one clock a
    refresh never replaces, so they are in step in the very next frame; if the refresh lands before the rail's own first frame, the new nodes are held at the start and take its start time the moment it has one, so they never trail it by a frame), so the list never steps. Interrupting a move
    carries on from where the reader sees it: a group tapped while another group's card is still opening starts the
    indicator's slide from where it was seen (read before the interrupted move is finished, since finishing puts it on the
    new icon), and a card opened while a wrapped strip is still unfolding carries the unfold's hidden extent into the card move.
    A refresh whose rail markup is unchanged skips `patchRail` and the indicator measurement, and a card or fold change
    re-keys the list by swapping the rail markup in the key rather than rebuilding the list.
  - **Landings.** `/nearby/<group>/` and `/nearby/<subcategory>/` show the same seven-group strip, with that
    landing's group card already open at first render, with no animation (it is read from the path). Its chips
    show the landing's own set. Using a chip is a save: the address moves to plain `/nearby` and the
    card stays open. `state.nearbyRailGroupKey` is the open card: `undefined` derives it from the path,
    `null` is none, a key is that group.
  - **Reset.** Card state never outlives a fresh arrival: returning to Nearby from a place, the Nearby tab (whose handler passes `closeCard` explicitly, closing a landing's card outright; its retap), deep links, `/nearby/<slug>` and route applies reset it to `undefined`. A GPS, heading or location
    refresh does not (see In place).
  - **Keyboard.** Enter or Space on an icon opens its card and moves focus to the first chip (a pointer tap does
    not move focus into the card). Escape from anywhere in the rail, or the close button, closes the card and
    returns focus to the group's icon. Closing for any reason while focus is inside the card moves it to the icon,
    never to the page.
  - **Scroll closes the card.** Scrolling the list down on purpose (a run of more than 12px, past 40px from the
    top) closes the open card. Only the reader's own scrolling counts: a scroll event is read as theirs when reader
    input happened within the last 600ms (js/nav.js `setupRailScrollClose`). Reader input is a wheel, a touch, a
    press on the scrollbar (a pointerdown on the scroller itself) or a scroll key (PageDown, PageUp, Space, ArrowDown,
    ArrowUp, End, Home). A touch or scrollbar press holds intent for the whole press, then the 600ms tail; a hold
    never outlasts 3 seconds without a fresh touchmove, so an end event lost to a redraw cannot leave it stuck, and
    focus moving inside the rail also clears it. Touch state is read from the event's `touches`, on the document.
    Scroll keys with focus inside the rail, the card or a field never count. The browser scrolling a focused chip
    into view (a keyboard user tabbing to a chip below the sheet's fold), scroll anchoring and late layout shifts
    carry no such input and never close the card; focus moving inside the rail also ignores scrolls for 400ms.
    Accepted limitations: a very long fling that runs past the 600ms tail stops counting, keyboard scrolling with
    focus inside the rail does not close the card, and assistive-technology scroll actions keep the card open, by
    design. Hysteresis: scroll events within a short window after the card moved or after the
    body was patched are the layout settling, not the reader, and are ignored (`railScrollFreezeUntil`). The reader's scroll is the only thing that closes it: a location refresh keeps the card open and the list's scroll position, and a list scrolled past the threshold has already closed the card (the shorter sheet may clamp the scroll), which a refresh does not reopen.
  - **In place.** A filter save sets `railPatchPending`; `selectOverview()` then calls `patchOverviewBody()`
    (js/inspector.js) instead of `transitionInspectorBody()`, so the panel does not slide. The rail node is
    kept and patched (`patchRail()`): icon states, badges, chips, count and the fold button are edited in place, never
    rebuilt, so an open card and the focus on a chip, switch or icon survive a save and every GPS, heading or
    location refresh (`transitionInspectorBody`'s preserve-scroll path patches the rail too, with reduced motion
    as well). Rows are merged by place (`mergeNearestList`): kept rows slide to their new position, new rows step
    in one after another, leaving rows fade out. A kept row's node is reused and morphed to its new markup
    (`morphNode`), so its icon `<img>` is never re-created and cannot repaint blank; this holds with reduced motion too
    (rows swap without animating but kept ones keep their nodes). The heading icon (`#inspectorTitleEmoji`) is
    likewise morphed, not re-set, when a filter change re-renders Nearby. The body is only rebuilt when it has no live rail (first render
    over the skeleton).
  - **Motion.** Opening a card slides it in from 8px above (opacity and translate only; a card is never scaled, so its text never squashes) with the chips
    staggered in about 25ms each; closing reverses. Switching groups while open slides the chips (and title)
    sideways in the direction of the new icon while the card's height morphs by the difference. The indicator
    slides between icons and the count digits tick (old out, new in). The list below moves with the card as one
    continuous move, in the same duration and easing (the card and the list share one curve per move). Opening is a
    gentle spring (360ms, `cubic-bezier(0.34, 1.25, 0.64, 1)`, `RAIL_OPEN_EASE`): the list overshoots its rest by
    a few percent (never more than a tenth of the move) and settles, leaving at most a brief gap below the card and
    never an overlap at rest. Closing is 300ms (`RAIL_CLOSE_MS`) on one soft deceleration (`cubic-bezier(0.4, 0.3, 0.2, 1)`,
    `RAIL_CLOSE_EASE`: it covers about 83% by half time and peaks at about 2.5 times the average speed; the sharper
    `(0.32, 0.72, 0, 1)` was measured at 95% by half time and 4.2 times, a snap, so it was not used). The card only slides
    up 8px and is cut away by the rail's clip (no scale); its contents fade linearly over the first 55% of the move
    (`RAIL_CLOSE_FADE`, never 0 before 40%), on the same duration as the clip, the followers and the rule (one shared
    timing, zero gap between the clip edge and the list top on every frame). Measured at 136px: the earlier close ran
    240ms with the card scaling to 0.94 and opacity under 0.05 at 76% of the time. It ends exactly on the resting layout (the card's `finish()` hides it after the clip has already reached the
    end). Switching groups keeps `RAIL_EASE`. Layout is claimed at once and the rail is clipped back to
    the card's visible extent (`clip-path`) while everything after the rail rides a `translateY`
    by the height difference, so only transform, opacity and clip-path run per frame. A move interrupted by
    another tap (rapid taps, open then switch, open then close) starts from the current visual extent and
    settles on the last state; a filter save during a move leaves it running. With `prefers-reduced-motion` the
    card appears and disappears at once (a short opacity fade only), the list does not move and the indicator
    only fades.
  - **Fold motion.** Folding and unfolding (`syncRailFold()`, js/inspector.js) use the card's technique and
    easing (320ms, the closing curve `RAIL_CLOSE_EASE`; a folding card fades like a closing one, translate only): layout is final at once; the rail's `clip-path` is animated back to the visible extent while
    everything after the rail rides a `translateY` by the same amount. The icon row and the bar are one row, so only an
    open card (and any wrapped second row) joins or leaves the layout: a folding move keeps the card laid out
    (`display: block`) until it ends and fades it; the icons leave as a copy (`.rail-ghost`) laid over the bar and
    fade out, and arrive by fading in when unfolding; the bar's summary fades in once the space has mostly moved. Nothing animates `height`, so
    the sticky rail never jumps in height. A fold interrupted by another tap starts from the visible extent and settles
    on the last state (a card move in flight is finished first). A card move's `finish()` re-places the open-icon
    indicator (as the fold's does), so a resize or rotation mid-move leaves no stale indicator. With
    `prefers-reduced-motion` the swap is instant (unfolding fades the icons in briefly), no clip or slide runs.
  - **URL.** `syncRailUrl()` replaces (never pushes) the current entry with plain `/nearby` after a save. A save
    never writes `?show=` or a category landing path. An old `?show=` link is still read as a view and is not saved.
  - **Static landings.** The server-rendered `/nearby/<slug>/` page keeps its anchor chips for crawlers and
    no-JavaScript visitors (`spec-marketing.md` § "Category pages"); while that list stays on screen,
    `swapStaticChipsForRail()` replaces just the chips with the rail.
  - **SEO.** A save never creates a new indexable URL: it saves the set and writes plain `/nearby`.
    Single-category `/nearby/<slug>/` pages stay crawlable as their own server-rendered pages.

---

## Attribution

- OpenStreetMap attribution shown **only** when viewing details for OSM-sourced places
- No global attribution overlay
- Link target: `https://www.openstreetmap.org/copyright`

---

## Responsive Layout

- Mobile-first: controls compact, avoid overflow
- **Inspector height is fixed by default while expanded.** On mobile the panel starts at 50% of the stage height, capped where necessary to leave the navigation card and safe area visible; on desktop it fills the available height beneath the navigation card. This applies to Nearby, Filters, Search, Settings, Community, Feedback, and every selected location. Content scrolls inside the panel, so switching screens, entering navigation mode, arriving at a destination, or opening the keyboard does not resize the panel or change the map's available area. The panel can still be deliberately minimized by the existing selection/navigation controls, or dragged smaller by its handle; that is an open/closed state, not a screen-specific height, and a screen change or selection springs it back to this default.
- **The mobile inspector can be manually resized.** The visible drag handle at the top of the bottom sheet (which reserves its own 20px strip above every screen, tinted like the heading box so it blends into it; the desktop side panel has no handle and no strip) is a horizontal splitter (`#inspectorDragHandle`, `role="separator"`) with a 20–85% height range. Dragging it changes the panel height continuously while the map stays still behind it; on release the selected destination or Nearby view recentres against the newly visible map area in one animated move, so the map never jumps while the panel is still moving. Keyboard users can focus the handle and use Arrow Up/Down in 5-point steps, Home for 20% and End for 85%; `aria-valuenow` tracks the current height, measured from the rendered sheet so it is true on first render too (a very short screen caps the sheet below 50%). The strip stays 20px tall, but its grab area reaches 44px by running below it into the heading box (the sheet clips anything above its top edge); its focus ring is drawn on the strip itself, not the 4px bar. The chosen height remains while moving between screens and selected locations in the bottom-sheet layout, but is cleared when switching to the desktop side-panel layout. A location loaded before a real fix exists uses the open panel's visible map area for its first camera fit, so its pin does not start underneath the sheet.
- **The sheet's content does not bounce past its edges, and the heading colour fills in above it.** The scroller (`.inspector-scroll`) sets `overscroll-behavior-y: none`, so a pull-down past the top of the panel stops at the edge instead of rubber-banding. Where a browser still bounces, the area it uncovers above the heading is a band that inherits the title's background, so it matches the grip strip and the heading rather than the white panel behind. Location screens (a tree or place) keep a transparent heading, so their band stays the panel's white.
- **Nav bar is a fixed bottom tab bar, separate from the inspector sheet.** `<nav class="inspector-actions">` (`app.html`) is a sibling of `#inspector`, not nested inside it — the common pattern in apps like Monzo. On the mobile bottom-sheet layouts (`max-width: 760px` and the landscape `pointer: coarse`/`max-height: 500px` override, `css/map-ui.css`) it is `position: fixed` to the bottom of the screen, its own rounded card with a shadow, 20px corners and a bottom gap of 10px plus `env(safe-area-inset-bottom, 0px)` to clear rounded screens and the home indicator. The inspector sheet reserves the same additional inset in its bottom offset and height budget, retaining its 10px gap above the nav; on desktop it sits in the same spot as a card above the (top-right) inspector panel instead. Either way `#inspector`'s own `top`/`bottom` offset leaves a 10px gap above/below the bar (via the shared `--nav-bar-h` custom property, `css/base.css`) so the two read as distinct panels rather than one tall one. `bestVisibleCanvasRect()`/`inspectorCanvasOverlapRect()` (`js/app.js`) treat the nav bar's footprint as obstructing the map the same as the inspector sheet's — the union of both elements' rects, since the bar is always present regardless of the sheet's own open/minimized state.
- The active tab (`.screen-active`) is highlighted with a neutral flat tint (`--nav-active-fill` with a hairline `--nav-active-ring` edge, both derived from the `--nav-active-*` tokens, and no drop shadow; `--nav-active-ink` icon/label; `css/inspector.css`, not the current/reward role), not a solid dark block. The bar's radii nest (18px bar, 7px padding, 1px border, so 10px tabs and shared highlight; 12px on phones where the bar is 20px, via `--nav-tab-radius`). Tabs sit 4px apart with a 4px icon-to-label gap and -0.1px label letter-spacing, and hover with a gentle `--hover-surface` tint (Back too) and no lift. `--nav-bar-h` is unchanged at the default text size (1px shorter only at large text). `#nearbyToggle` carries `.screen-active`/`aria-current="page"` already in `app.html`'s own markup (the other three carry no `aria-current` at all; it is removed, never set to `"false"`, and the tabs have no `aria-label` since their visible label is their name), rather than only gaining it once `setNavScreenActive(els.nearbyToggle)` (`js/inspector.js`'s `selectOverview()`) runs — Nearby is always the screen a fresh load lands on, so a no-JS visitor or the instant before boot() runs saw a flat, unhighlighted nav row that then visibly changed the moment JS took over. The static page now already looks like the screen it's showing.
- **The Community tab can wear the signed-in face, and the nav carries the points total.** With Community on, a signed-in person with a usable picture sees it, round (26px, against the 24px line icons, with a -1px margin so the tab keeps its height), in place of the Community tab's people icon (`.nav-avatar` beside the icon, `.has-avatar` on `#reportToggle`; the press and active highlight work as for any icon). Signed out, no picture, a picture that fails to load, the native app or Community off: the standard icon. While a remembered signed-in account has not been confirmed by `/api/auth/me` (online), neither face nor total shows. `#navPoints`, a pill with a small star before the number (a child of the nav card, centred above the Community tab and straddling the card's top edge, 20px high with 0.77rem weight-900 digits, a 1px ring; absolutely positioned, so the tab, the icon and the bar keep their size), shows the person's stars from every screen (the name and icon come from `js/points-currency.js`). It never covers the face, the tab or the label, and it takes no taps (a tap goes to what is underneath). The Settings update dot sits at the top-left of its tab, out of the way of a long total growing leftwards. It is not shown while the total is 0, and gold from the first star. It is `hidden` in the static markup, so a no-JS visitor sees the nav unchanged. Behaviour, the earn celebration, the identity rule and the announcement are in `spec-community.md` ("Nav avatar and points total"); `js/points-hud.js` owns them and `js/app.js` only calls its init (guarded) and sync at boot and in `applyFeatureGates()`.
- **Selection camera timing follows the panel's actual motion.** `zoomToSelection()` and the return-to-Nearby refit (`js/inspector.js`/`js/nav.js`) wait for the inspector's computed `height`/`max-height` transition only when the current CSS has one, matching the inspector event and property rather than accepting a descendant's `transitionend`. Desktop and fixed-height states refit on the next layout frame; the manually resized mobile sheet waits for its height transition, with a timeout guard for interrupted or reduced-motion cases.
- **Live Nearby updates preserve vertical scroll.** GPS and compass updates refresh the current Nearby list (including category landing lists) without returning the panel to the top. Preservation applies only when Nearby was already displayed; entering from another screen still starts at the top, including non-animated entries and reduced motion.
- **Inspector screen transitions do not cancel their children.** The outgoing screen slide owns the parent animation and may be cancelled when another screen replaces it, but cleanup must not call `getAnimations()` on the incoming screen: that also finds descendant animations such as the walking-distance chip and cuts their entry reveal short. Nearby reorder transitions are temporary and restore the stylesheet's normal item transition after they finish.
- **Nav press previews are released safely.** A pointerdown on another tab previews its highlight and a normal pointerup on that tab leaves the preview in place until the click commits the route, including asynchronous route handling. Releasing outside the tab or receiving pointercancel clears the preview and restores the active tab's highlight, so an interrupted touch cannot leave a stale `.nav-pressing` state behind.
- **The Nearby button always shows the real list.** `goToInitialView()` (`js/nav.js`) clears the
  landing's server-rendered list before it repaints, so a /nearby/search or /nearby/<slug> landing
  never keeps its own list when the reader taps Nearby.
- **Back is the first cell of the main nav bar, always present.** `#inspectorBack` (`app.html`) is the first child of `.inspector-actions`, a thin column ahead of the four tabs, so it never shifts the title or the tabs when it becomes available. It is disabled (invisible and inert, but still holding its cell so nothing shifts) whenever there is no earlier screen to return to (`setInspectorSelectionChrome`, `js/inspector.js`). Filters uses “Choose what appears on the map” in the same subtitle position. Screen title icons are 44px square (scaled by `--icon-scale`). The back cell stays visible while the sheet is minimized.
- Filter panel adapts to screen width with auto-fit grid
- Subfilter rows scroll horizontally with scroll indicator
- Map controls repositioned based on viewport
- **Portrait lock on mobile:** the inspector is always a bottom sheet on touch devices. Rotating a phone to landscape does not move the inspector to the side. This is enforced by: (1) `"orientation": "portrait"` in the web app manifest (locks installed PWA), and (2) a CSS override — `@media (orientation: landscape) and (pointer: coarse) and (max-height: 500px)` — that re-applies the mobile bottom-sheet layout for any touch device whose height is ≤ 500 px (phone portrait: ~360–430 px; tablets: 768 px+, unaffected). The threshold distinguishes phones in landscape from tablets in landscape.
- **Keyboard avoidance (Report and Search screens):** when the on-screen keyboard opens, `window.visualViewport`'s `resize`/`scroll` events (`setupReportKeyboardAvoidance` / `handleReportViewportChange` in `js/nav.js`) reposition the fixed-height inspector sheet so the focused text input stays above the keyboard and visible. iOS Safari's layout viewport does not shrink when the keyboard opens, so the `bottom`-anchored sheet would otherwise stay pinned behind it; the handler computes the obscured height (`window.innerHeight - (visualViewport.height + visualViewport.offsetTop)`) and, once it exceeds a small jitter threshold, sets it as a `--keyboard-inset` custom property and adds a `.keyboard-avoiding` class to `#inspector`. Scoped to Report and Search, the only screens with a text input that can summon a keyboard. The sheet keeps the same height and the nav bar remains in place; only the sheet's bottom offset changes.
  - **The fixed panel only shifts:** `.keyboard-avoiding` adds the keyboard inset to `bottom` (see `css/map-ui.css`), while the sheet keeps its fixed height and the nav bar remains in place.
  - **Closing the keyboard restores the layout:** iOS Safari may close the keyboard without a final `visualViewport` event, or fire it before layout settles. While `.keyboard-avoiding` is set, a `focusout` from `#mapSearchInput` or `#reportDetails` re-reads the viewport after a frame and again after 350 ms (`handleReportViewportChange`). Whenever the class clears, `clearReportKeyboardInset` runs `resizeCanvas()` and `requestDraw()` on the next frame (not `refreshStageLayout()`, which refits the camera and is kept for the window `resize` handler), so a place just opened from the search results keeps its framing while the map stage fills the screen again and the sheet returns to its normal bottom position. Nothing changes when no keyboard was shown. Unverified on a real iPhone.
  - **Report uses the same fixed panel:** it no longer expands or hides the nav bar while typing. `reportDetails` still re-asserts `scrollIntoView({ block: "nearest", inline: "nearest" })` on every `focus` so a short viewport can bring the field into view.

---

## Color Tokens

```css
--ink: #17221e
--muted: #5d6a62
--line: #d7ded8
--paper: #eef2ea
--panel: rgba(255, 255, 255, 0.94)
--forest: #4f8b62
--buffer: #55a7a0
--tree: #2f6f4e
--selected: #b34f31
--place: #7f4f9f
--landmark: #76702f
--current-ink: #806100
--current-soft: #fff8e7
--status-error: #b34733
```

The panel surfaces use the same semantic roles in `css/base.css`: white `--surface` is the ordinary
reading surface; green `--surface-tint`, `--accent`, and `--accent-soft` are for guidance and
actions; `--surface-soft` is a quiet section surface; `--surface-selected` marks a selected state;
gold `--surface-warning`, `--current-soft`, and `--current-ink` mark current/reward/attention
states; `--surface-neutral` is informational neutral space; `--border-soft` separates content
gently; and `--border-accent` separates the inspector and navigation panels from the map. Red
`--status-error` is reserved for errors. Selected trees use the specialised `.tree-detail` layout;
other selected places share `.place-detail` for the same title rhythm, action controls, field cards,
and related-content treatment.

The nav bar's border is `--border-accent`, its shadow `--inspector-shadow`, and `--hover-surface` is the
hover tint for tabs and Back. The nav's active tab uses `--nav-active-fill` and `--nav-active-ring` (derived from `--nav-active-lo` and `--nav-active-edge`) and `--nav-active-ink`, which replace the text colour `--current-ink` on that
tab. The primary button gradient runs from `--cta-hi` to `--cta`, and no longer uses `--tree`.
`--action-solid` is the solid action colour. The forest and accent tints are `rgba(var(--forest-rgb), α)`
and `rgba(var(--accent-rgb), α)`, so a palette can retune a whole family from its R, G, B channels. Every
panel surface is retuned from `:root`. The map is drawn in JavaScript and does not read these tokens,
so a palette change never recolours the map. The default palette is Graphite and sand. Primary buttons
are a solid `--cta` fill with `--cta-ink` text and no gradient. The location and cookie notice takes
`--panel` and `--border-accent`, so it matches the panels rather than standing out. `dev/palette-lab.html` is a developer
tool that loads the real app in a phone-sized frame and writes a palette onto the frame's `:root`. It
offers presets and per-token editing, and generates the `:root` block to paste into `css/base.css`.

---

## Performance Constraints

- No client build step — all rendering in vanilla JS/Canvas
- Mobile performance priority
- Only draw visible markers (canvas bounds check)
- Only draw overview-active markers
- Batch emoji draws
- Roads gated by zoom threshold
- Animation uses `requestAnimationFrame` scheduling (not timers)


## Feedback while offline

The Community screen's feedback form and the per-location "Noticed a problem" form no longer require a connection: submitting offline (or when the request cannot reach the server) saves the report to the outbox (`js/outbox.js`, see `spec-community.md`) and sends it automatically later. The Feedback screen shows how many are waiting.

On the Community screen the map draws only what the user has marked, grouped by the one marker pass (see Clustering): `activeIconLookup()` (`js/renderer.js`) returns a lookup holding only the user's marks while `state.selected.type === "community"`, so no ordinary tree, place, cow, path or water pins are drawn or tappable underneath, and they return on Nearby. The Community screen (formerly Feedback) opens with "Your contributions" (rank, points, log of the user's community reports) and "Add a missing tree" above the feedback form; see `spec-community.md`.

