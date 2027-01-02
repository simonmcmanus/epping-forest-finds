// Epping Forest Finds — application boot and wiring.
//
// Extracted from the inline <script> in index.html so the page stays markup-only,
// per spec/agents.md "Project Structure". Loads last, after every js/*.js module.
const TREE_URL = "Veteran_Tree_Register.json";
const TREE_ENRICHED_URL = "Veteran_Tree_Register.enriched.with_named_trees.json";
const TREE_CHUNK_INDEX_URL = "data/trees/index.json";
const LANDMARK_URLS = [
  "data/local-landmarks-food.geojson",
  "data/local-landmarks-transport.geojson",
  "data/local-landmarks-gates.geojson",
  "data/local-landmarks-facilities.geojson",
  "data/local-landmarks-historic.geojson",
  "data/local-landmarks-tourism.geojson",
  "data/local-landmarks-misc.geojson"
];
const FOLKLORE_URL = "data/epping_forest_folklore_locations.json";
const BUSINESS_SLUGS_URL = "data/business-slugs.json";
const PLAQUE_SLUGS_URL = "data/plaque-slugs.json";
const NAMED_TREES_URL = "data/named-trees.json";
const TOWNS_URL = "data/towns.json";
const WALKS_URL = "data/walks.json";
const WALK_TRAILS_URL = "data/walks-trails.json";
const WALK_CHECKPOINTS_URL = "data/walk-checkpoints.json";
const WALKS_FILTER_KEY = "walks";
const EVENTS_URL = "data/events.json";
const PATHS_URL = "data/local-paths.geojson";
const ROADS_URL = "data/local-roads.geojson";
const FOREST_OUTLINE_URL = "data/forest-outline.json";
const ENVIRONMENT_URL = "data/local-environment.geojson";
const BUILDINGS_URL = "data/local-environment-buildings.geojson";
const COW_PROXY_URL_BASE = "/api/cows?center=";
const COW_SOURCE_URL_BASE = "https://account.nofence.no/api/open/data/?center=";
const COW_DATA_CACHE_KEY = "forest-finds-cow-data-v1";
const REPORT_DRAFT_KEY = "forest-finds-report-draft-v1";
const REPORT_REQUEST_ID_KEY = "forest-finds-report-request-id-v1";
const FILTER_STATE_KEY = "forest-finds-filter-state-v1";
// The Nearby category rail starts folded into its slim bar. "0" means the reader unfolded it and it stays open;
// "1" or nothing stored means folded. v2 so a "0" the old default wrote under v1 does not read as a choice.
const RAIL_COLLAPSED_KEY = "forest-finds-rail-collapsed-v2";
function loadRailCollapsed() {
  try { return localStorage.getItem(RAIL_COLLAPSED_KEY) !== "0"; } catch { return true; }
}
function saveRailCollapsed(collapsed) {
  try { localStorage.setItem(RAIL_COLLAPSED_KEY, collapsed ? "1" : "0"); } catch {}
}
// Matches the onboarding dialog and filter-state.js. Keep the initial map interesting
// without turning it into a dense wall of pins.
const DEFAULT_FILTERS = DEFAULT_OVERVIEW_FILTER_KEYS.slice();
const COW_REFRESH_MS = 5 * 60 * 1000;
const IS_LOCAL_COW_CACHE_MODE = ["127.0.0.1", "localhost"].includes(window.location.hostname);
const DEFAULT_COW_CENTER = { longitude: 0.06371428038973509, latitude: 51.656022523996725 };
const FEATURE_LAYERS = [
  { key: "forest", label: "Epping Forest land", url: "data/epping-forest-land.geojson" },
  { key: "buffer", label: "Buffer land", url: "data/epping-buffer-land.geojson" },
];
// Named camera-animation durations. Each replaces an exact pre-existing literal that
// was independently repeated across multiple call sites for the same transition, so
// this changes nothing about how any of them feel -- it just gives the recurring
// values one name instead of several copies. One-off durations tuned for a single
// specific transition are left as plain literals rather than forced into single-use
// names.
const NEARBY_ORIGIN_TRANSITION_MS = 520; // slide between two browse origins -- see nearbyRenderOriginPoint()
const SELECTION_MARKER_EXIT_MS = 120; // fade the outgoing marker set before the destination arrives
const SELECTION_MARKER_EXIT_STAGGER_MS = 5; // small per-marker offset so the old set leaves in a wave
const SELECTION_MARKER_EXIT_MAX_STAGGER_MS = 60; // keep a dense view's exit short and readable
const SELECTION_MARKER_REVEAL_DELAY_MS = 180; // let the old Nearby pins leave before the destination arrives
const SELECTION_MARKER_REVEAL_MS = 220; // selected destination fade-in after that handoff gap
const OVERVIEW_REFIT_ANIMATION_MS = 420; // recompute the overview/secondary-screen camera fit after a UI state change (filter change, opening Filter/Settings/Report, radius toggle, a late location fix)
// The first /places/ open of a page load: the towns frame eases in from a slightly zoomed-out copy of itself (a
// cinematic push, not a jump), while the map fades up. Nothing like a fly-in: the start is only this much wider.
const TOWNS_LOAD_REVEAL_START_SCALE = 0.92;
const TOWNS_LOAD_REVEAL_MS = 900;
const OVERVIEW_TARGETS_DEFAULT_ANIMATION_MS = 520; // ensureOverviewTargetsVisible's (and centerOverviewOnUserLocation's) own default when a caller doesn't specify one
const HEADING_UP_NAV_ANIMATION_MS = 500; // standard duration for heading-up alignment and selection-commit transitions (goToInitialView, zoomToSelection)
const MIN_HEADING_UP_ANIMATION_MS = 200; // floor for animateToHeadingUpNavigationViewport's duration
// The map turning from north-up (or a held free-pan heading) to the live compass heading: a slow, cinematic
// pan. A half-turn takes the full duration; a small turn takes a share of it, never less than the floor.
const HEADING_UP_ENTRY_ANIMATION_MS = 1100;
const HEADING_UP_ENTRY_MIN_ANIMATION_MS = 650;
const DEFAULT_VIEWPORT_ANIMATION_MS = 480; // generic fallback duration for the low-level viewport animators when nothing else is specified
const MIN_VIEWPORT_ANIMATION_MS = 180; // floor for moveCamera's duration
// Widest a staged cluster tap in 3D tilt may pull the camera out, as a share of the scale it started
// at (0.35 = about 1.5 doublings). The wide framing shows the old and new places together, but the
// tilt compresses distance toward the horizon, so an unbounded zoom-out for a far group would climb
// toward the sky and leave the user's position a speck. Past this the camera frames the group and
// accepts that the old place is off the edge. See alignHeadingUpNavigationViewport().
const STAGED_WIDE_FRAMING_MIN_SCALE_RATIO = 0.35;
// The ahead view (js/nearby-ahead.js) starts closer than the ring did, so holding both places can take a longer pull-out.
const STAGED_WIDE_FRAMING_FROM_AHEAD_MIN_SCALE_RATIO = 0.2;
const STAGED_WIDE_FRAMING_LEG_SHARE = 0.4; // share of the move given to the pan out to the wide framing; the rest is the zoom in
const STAGED_WIDE_FRAMING_STEP = 0.93; // geometric step while searching for the tightest framing that shows both places
const STAGED_WIDE_FRAMING_EDGE_SHARE = 0.08; // margin kept clear of the visible rect's edge, as a share of its shorter side
const STAGED_PAN_FULL_LEG_SHARE = 0.4; // share of a staged cluster-tap move given to its pan leg when the pan covers the reference distance -- see alignHeadingUpNavigationViewport()
const STAGED_PAN_REFERENCE_SHORT_SIDE_SHARE = 0.25; // pan distance, as a share of the focus rect's shorter side, that earns the full pan-leg share
const FIRST_LOAD_REVEAL_ANIMATION_MS = 700; // the first-time "reveal the map" animation, in all its variants (fit to user+items, centered-on-user)
const FIRST_LOCATION_FLY_TO_ANIMATION_MS = 1250; // the High Beach stand-in -> real GPS handoff, with a cinematic fly-to arc
const DEFAULT_FIT_PADDING_PX = 54; // default screen-space padding for fitToPoints (around content bounds)
const OVERVIEW_FIT_PADDING_PX = 28; // tighter padding for overview targets fit
const TILT_BETA_THRESHOLD = 12;    // deg above flat before perspective kicks in
const TILT_BETA_MAX = 85;          // deg where max perspective angle is reached
const TILT_HORIZON_GROUND_RATIO = 0.62; // fraction of the space above the pivot that shows ground (vs. sky) at TILT_ROTATEX_MAX -- see tiltPerspectivePx()
const TILT_PERSPECTIVE_MIN_PX = 260;    // floor so very short/cramped viewports don't collapse the camera distance towards an unstable near-0 value
const TILT_PERSPECTIVE_MAX_PX = 2600;   // ceiling so very tall viewports (tablets) don't stretch the camera distance into an implausibly flat, barely-tilted look
const TILT_ROTATEX_MAX = 75;       // max rotateX deg — the angle the horizon and tilt fit are calibrated to (see tiltPerspectivePx)
const TILT_GENTLE_ROTATEX_MAX = 70; // visible depth while keeping the surrounding map in view
// Safe [min, max] for each value of the developer `?tilt=` switch (see tiltTuningFromSearch). cap never exceeds
// TILT_ROTATEX_MAX, the angle the horizon is calibrated to. `beta` retunes the gentle camera curve only: the full-3D
// pin collapse (tiltInfluence) stays normalised by TILT_BETA_MAX.
const TILT_TUNING_LIMITS = {
  ease: [0, 0.6],    // TILT_EASE_IN_END
  rate: [1, 10],     // TILT_BETA_SMOOTHING_RATE
  cap: [10, TILT_ROTATEX_MAX], // TILT_GENTLE_ROTATEX_MAX
  beta: [TILT_BETA_THRESHOLD + 10, 90], // TILT_GENTLE_BETA_MAX
  blend: [2, 40],    // TILT_FLAT_FRAME_BLEND_DEG
};
const TILT_GENTLE_BETA_MAX = 66;    // reach the default tilt at a normal viewing angle
const TILT_EASE_IN_END = 0.25;     // share of the pitch range over which the tilt eases in from flat -- see tiltEaseIntoLimit()
const TILT_LIMIT_EASE_START = 0.6;  // share of the pitch range where the tilt starts easing into its cap -- see tiltEaseIntoLimit()
const TILT_BETA_SMOOTHING_RATE = 3.2; // 1/s; pitch filter rate -- gentle enough to read as fluid, still tracks a lifted phone
const TILT_BETA_REST_GAP_DEG = 0.1;   // the pitch loop rests (snapping the residual) once within this of the target...
const TILT_BETA_REST_SPEED_DEG = 0.5; // ...and moving slower than this (deg/s); the same pair also starts and continues it
const TILT_BETA_SPRING_OMEGA_PER_RATE = 1.5; // the critically damped pitch spring's natural frequency (rad/s) per unit of that rate: about 0.35 s to cover half a lift, about 1 s to settle -- see tiltBetaSpringStep()
const TILT_LIMIT_BOUNCE_DEG = 4;    // peak amplitude of the bounce past the cap; it peaks at roughly 1.5 degrees -- see tiltLimitBounceDeg()
const TILT_LIMIT_BOUNCE_RATE = 7;   // decay of that bounce (1/s)
const TILT_LIMIT_BOUNCE_OMEGA = 2 * Math.PI * 1.4; // bounce frequency (rad/s)
const TILT_LIMIT_BOUNCE_SECONDS = 0.9; // the bounce is over (and the plane rests on the cap) after this long
// Precomputed once: calibrating tiltPerspectivePx() against this fixed reference
// angle (rather than the live, ever-changing tiltRotateXDeg()) keeps the camera
// distance from collapsing at low/mid tilt angles -- see tiltPerspectivePx().
const TILT_HORIZON_REFERENCE_TAN = Math.tan(TILT_ROTATEX_MAX * Math.PI / 180);
// Tilt is projected in JS (see tiltProjectOffsets), not by CSS-rotating the finished
// bitmap, so the canvas never needs to be oversized for tilt. Heading-up does not oversize
// it either: the bitmap is exactly the visible stage (see resizeCanvas), so the pivot, the
// fit and the culls all share one rect. Extra canvas below the pivot used to push the
// rotated plane through the camera at low tilt angles, which is why tilt never grew it.

// Smallest rotateX difference between the drawn main canvas and the live camera worth a
// redraw for (see tiltRenderStale). Small enough that no drift is visible, large enough that
// sensor noise on a phone held still doesn't repaint the map every frame.
const TILT_RENDER_STALE_DEG = 0.05;
const TILT_BEHIND_MAX_SCALE = 3;   // ceiling on the perspective magnification of anything behind the camera -- see tiltDepthScale
const TILT_BEHIND_KNEE_RATIO = 0.5; // share of that ceiling's depth where the true curve starts easing onto it
// Perspective scale below which ground is deep enough into the horizon haze to be
// invisible, and so not worth drawing. Bounds how much world the draw loop walks in 3D
// ("to the horizon" must not mean "every road in the dataset"). The clip lands this
// fraction of the pivot-to-horizon distance below the horizon, i.e. well inside the
// fully-erased end of drawTiltDistanceFade's gradient — keep it small enough that the
// clip stays hidden there, or the ground visibly stops short of the horizon again.
const TILT_FAR_FADE_RATIO = 0.1;
// Ahead of the pivot the tilt projection compresses distance into the horizon
// asymptotically: a point deep enough ahead stays technically inside the focus rect at
// ANY scale while rendering as a speck in the horizon haze. So the tilt-aware fit
// (maxScaleForHeadingUpPoints with projectTilt) caps how deep the farthest fitted point
// may sit, expressed as the perspective scale it renders at -- the same language as
// TILT_FAR_FADE_RATIO above, and comfortably above it (0.1 is where the distance fade
// has erased the ground completely). Chosen by measurement: see
// claude/heading-up-tilt-aware-fit.md.
const TILT_FIT_MIN_PERSPECTIVE_SCALE = 0.45;
const TILT_PIN_COLLAPSE_BAND_PX = 130; // screen-px width of the ahead/behind transition band pins shrink across
const TILT_PIN_COLLAPSE_MIN_SCALE = 0.3; // size pins settle at once fully behind, rather than vanishing
const MAX_CANVAS_DIMENSION = 3072;
// Android phones report a device pixel ratio of 2.6-3.5 and their WebView rasterises a 2D canvas
// on the CPU path for much of the range, so the app shell draws them at a lower budget.
const MAX_CANVAS_PIXEL_COUNT = Native.platform === "android" ? 4194304 : 9437184;
const MAX_DEVICE_PIXEL_RATIO = Native.platform === "android" ? 2 : Infinity;
// While the camera is moving the canvas is drawn at this device pixel ratio at most, and returns to
// full resolution after MOTION_STILL_MS without movement. Raster work scales with the bitmap pixel
// count, so a moving frame is the one that has to be cheap. See syncCanvasMotionResolution().
const MOTION_CANVAS_PIXEL_RATIO = 1.5;
const MOTION_STILL_MS = 350;
function cappedDevicePixelRatio() {
  return Math.min(window.devicePixelRatio || 1, MAX_DEVICE_PIXEL_RATIO);
}
const APP_VERSION = APP_CACHE_VERSION; // Fallback shown before state.swVersion loads from caches.keys() (see setupPwa in nav.js).
// The town badge is updated by the first boot draw, before the function declaration below is reached.
const COMPASS_PERMISSION_KEY = "forest-finds-compass-permission-v1";
// "declined" once the motion ask (showMotionPrompt) was refused, so it is not raised again on a later visit.
const MOTION_CHOICE_KEY = "ff-motion-v1";
// The person's own answer to the in-app location ask (storedLocationChoice). Up here because boot()
// reads it, and boot() runs before the rest of this file's declarations have.
const LOCATION_CHOICE_KEY = "ff-location-v1";
// The hash key (placeHashKey) of the place the reader last had open, so a cold relaunch of the
// installed app (start_url /nearby) can reopen it. Read by boot(); see rememberLastPlace (js/router.js).
const LAST_PLACE_KEY = "ff-last-place-v1";
// Declared up here with the other boot-time constants, not next to the compass
// functions below that use them: setupVisibilityRecovery() runs inside boot(), which
// is called long before that point in the file, and a const is in its temporal dead
// zone until its declaration executes -- reading one from boot() throws and takes the
// whole app down.
// How long without a heading-bearing orientation event before the compass counts as
// stalled. iOS stops delivering deviceorientation while the screen is off or the tab is
// backgrounded, and does not reliably resume on its own when it comes back.
const COMPASS_STALE_MS = 15000;
// How often the foreground watchdog re-checks the sensors. Everything it calls is a
// no-op unless something has actually gone quiet. Deliberately the same cadence the
// GPS-only check used before the compass joined it: restartStaleGpsWatch() can tear down
// and re-create the watch, which lands a fresh fix and a repaint, and running that twice
// as often measurably destabilised the e2e specs that diff two consecutive canvas draws.
const SENSOR_WATCHDOG_INTERVAL_MS = 10000;
// Orientation events arriving with no usable heading (no alpha / webkitCompassHeading)
// mean the sensor is alive but the magnetometer wants re-calibrating -- common after the
// phone has been asleep. Re-registering listeners cannot fix that; physically moving the
// phone can, so past this long we surface the existing "move your phone" prompt instead.
const COMPASS_HEADINGLESS_PROMPT_MS = 2500;
// When the native source's current run of unreliable (negative accuracy) readings began.
let nativeHeadingUnreliableSince = null;
// Set while the figure-8 prompt on screen is one an unreliable run raised, so it can be taken down again.
let nativeHeadingRaisedPrompt = false;
// Heading sources, worst to best. Chrome on Android fires BOTH `deviceorientationabsolute`
// (alpha referenced to magnetic north) and `deviceorientation` (alpha referenced to an
// arbitrary zero picked when the sensor started, and free to drift), and both land in
// onDeviceOrientation. Feeding the two into one heading as if they meant the same thing made
// compassHeadingTarget flip between a true bearing and an arbitrary one many times a second:
// "sometimes a bit off, sometimes completely wrong". It also meant the calibration gate never
// saw four readings agree within 6deg, so a cold start always fell through its 6s safety valve
// and trusted whatever mix of the two streams it happened to be holding. Ranking the sources
// and never letting a worse one overwrite a better one is what keeps the two apart. Ranked
// rather than simply requiring absolute so that a browser which only ever fires the relative
// event still gets a compass -- a drifting heading is worse than a true one but much better
// than none, and it is dropped the moment a north-referenced reading arrives.
// Declared up here with the other boot-time constants because `state` below reads
// HEADING_SOURCE_NONE at module-eval time, and a const is in its temporal dead zone until
// its own declaration has run.
const HEADING_SOURCE_NONE = 0;
const HEADING_SOURCE_RELATIVE = 1; // alpha with no north reference -- drifts, arbitrary zero
const HEADING_SOURCE_ABSOLUTE = 2; // webkitCompassHeading, or alpha flagged absolute
const HEADING_SOURCE_NATIVE = 3; // the app shell's true-north heading plugin (js/native.js)
// A native reading at or under this many degrees of reported uncertainty is trusted on arrival.
const NATIVE_HEADING_TRUSTED_ACCURACY_DEG = 25;
// How long a requested animation frame may stay pending before the foreground watchdog
// treats the loop that asked for it as wedged. A frame runs within ~16ms; two seconds is
// far past any plausible scheduling delay on a loaded phone.
const ANIMATION_FRAME_WEDGED_MS = 2000;
const STORED_COMPASS_PERMISSION = (() => {
  try {
    const stored = localStorage.getItem(COMPASS_PERMISSION_KEY) || "unknown";
    // iOS requires DeviceOrientationEvent.requestPermission() from a user gesture
    // each session before orientation events fire — even if previously granted.
    // Restoring "granted" would skip that per-session call, so treat it as "unknown"
    // so the next location/navigation tap can request access if no heading has arrived.
    if (stored === "granted"
        && Native.compassNeedsPrompt
        && typeof DeviceOrientationEvent !== "undefined"
        && typeof DeviceOrientationEvent.requestPermission === "function") {
      return "unknown";
    }
    return stored;
  } catch {
    return "unknown";
  }
})();
// Filter groups, tag functions, and display mappings live in js/categories.js

// True from the moment a location request starts until it answers (setLocationRequestPending). Declared
// with the other state so boot can read it before the spin/arrow code below has run.
let locationRequestPending = false;

const state = {
  arrival: null, // the selected tree or place's arrival step (js/arrival.js, kept by syncArrival)
  trees: [],
  townTrees: [],
  landmarks: [],
  paths: [],
  roads: [],
  environmentFeatures: [],
  waterFeatures: [],
  layers: [],
  bounds: null,
  namedTreeStoriesByName: new Map(),
  fitScale: 1,
  baseFitScale: 1,
  viewport: { scale: 1, tx: 0, ty: 0 },
  selected: null,
  userLocation: null,
  userLabelVisible: false,
  // Browse override for the Nearby view: set by tapping open map ground -- anywhere, at
  // any distance (see focusNearbyOnMapPoint in js/nav.js). Never touches the real
  // GPS fix (userLocation) -- the "You" dot, compass bearings, and real navigation-to-a-
  // selection all stay keyed to userLocation; only the radius circle, the nearby list,
  // and the overview camera fit read through nearbyOrigin() (js/nav.js), which prefers
  // this over userLocation when set.
  nearbyAnchor: null,
  // In-flight slide between two browse origins -- see nearbyRenderOriginPoint().
  nearbyOriginTransition: null,
  // In-flight slide of cameraOriginPoint()'s own pivot across the moment it switches *basis* --
  // nearby browsing to selected navigation, or back -- see cameraOriginPoint().
  cameraOriginTransition: null,
  activePointers: new Map(),
  pinchHandover: null,
  multiTouchOccurred: false,
  // The selection (by object identity) whose camera the user has taken over by panning or
  // zooming by hand. While it matches state.selected, the GPS-driven "keep user + target
  // framed" follow stands down -- see shouldAutoRepositionSelection(). Without it the
  // follow re-fitted the camera on every pointermove and every GPS fix, so a selected
  // location's map could not be dragged anywhere at all. Keyed on the selection rather
  // than held as a flag so picking a different location hands the camera straight back,
  // with nothing to remember to reset.
  manualCameraOverrideFor: null,
  surveyCameraMovedFor: null,
  // The slug of the town whose frame the reader has panned or zoomed by hand: a refit leaves it alone until another town or screen.
  townCameraMovedFor: null,
  // The reader has moved the /places/ towns map by hand; cleared when it is left or framed again deliberately.
  townsCameraMoved: false,
  // The selection (Community, or a place with no fix) whose map the reader has moved off its home framing; see markMapMovedAway.
  homeMovedFor: null,
  userInMapArea: false,
  // Whether directions were on at the last updateFarFromForest, so a change either way recentres once. Null until the
  // first real fix has been judged: that fix is the starting point, not a change, and frames the camera itself.
  guidingSeen: null,
  nearestTree: null,
  nearestCow: null,
  nearestPub: null,
  nearestRestaurant: null,
  nearestLandmark: null,
  nearestPlace: null,
  cows: [],
  cowPastures: [],
  cowLastUpdatedAt: null,
  cowRefreshTimerId: null,
  cowDetailTimerId: null,
  cowFetchInFlight: false,
  // Live events already alerted on this session -- never re-shown even if the user lingers
  // in range or walks in and out of the radius (see checkEventProximityAlert, js/event-alert.js).
  eventNearbyAlertedIds: new Set(),
  // Filter keys just switched on that have nothing inside the walking radius. Secondary screens
  // may reach their nearest match once; the Nearby screen itself remains anchored to the radius.
  // See refreshOutOfRadiusReveal/outOfRadiusFitPoints.
  outOfRadiusRevealFilters: [],
  // A filter change must not make the automatic empty-ring recovery widen the user's radius to a
  // distant fallback. It is cleared once the reader has actually moved away from this origin.
  nearbyFilterChangeOrigin: null,
  overviewFilters: loadStoredOverviewFilters(),
  // Set by setOverviewFilters(persist:false) -- see its comment -- never true on first load.
  overviewFiltersEphemeral: false,
  // The town the reader is looking at from /places/<slug>/walks/ (the town sheet), or null. The slug is validated against the loaded
  // towns only when they arrive (settleTownArrival); townArrivalPending says that has not happened yet for this arrival.
  townSlug: null,
  // Which tab of the town page is open: "about" (the town's own address), "nearby" or "walks".
  // On the /walks page: every walk, listed under each town it passes through (a beta feature, like every walks surface).
  walksPage: false,
  // True once a long press on the map has acted (a walk's line faded the others, or the browse spot moved); its release is not a tap.
  longPressed: false,
  // Tap zooms (js/nav.js): the last tap on empty map, the second tap being held, and a two-finger tap in progress.
  lastGroundTap: null,
  tapZoom: null,
  twoFingerTap: null,
  townTab: "about",
  townArrivalPending: false,
  // The rail level is normally derived from the current /nearby/<slug> path. A rail tap keeps
  // the level it was displayed at, in memory only: a reload starts the rail at its top level.
  nearbyRailGroupKey: undefined,
  // The rail folded to its slim bar. Remembered on the device (RAIL_COLLAPSED_KEY); a category landing's own
  // card yields it for that visit (railIsCollapsed) without rewriting the remembered choice.
  railCollapsed: loadRailCollapsed(),
  // In memory only: the rail stays unfolded for this visit after a category landing's card overrode the fold,
  // even once that card is closed (railIsCollapsed). Cleared with every fresh arrival (resetRailVisit).
  railVisitUnfold: false,
  // Set by the phone's Back arrow so the next route arrival closes the category card rather than deriving it from the landing path.
  railCloseCardOnArrival: false,
  overviewExpandedGroups: (() => {
    try {
      const d = JSON.parse(localStorage.getItem(FILTER_STATE_KEY) || "null");
      if (d && Array.isArray(d.expandedGroups)) return sanitizeExpandedGroups(d.expandedGroups);
    } catch {}
    return [];
  })(),
  // Kept as a compatibility state for callers that still model the old /nearby/filter route.
  // The current Map setup modal deliberately does not set it: Nearby stays active underneath.
  filterScreenOpen: false,
  // The Search screen and the text currently in its field. The query is held here rather than
  // read back off the input so re-entering Search from a result restores what was typed.
  searchScreenOpen: false,
  searchQuery: "",
  // A guide key (js/tree-guide.js) when the Search screen is showing one tree species ("Find other beech trees"), else "".
  searchSpecies: "",
  // The listed results for the current query/tab, kept so the renderer can mark
  // their real locations and the camera can fit them (updateSearchHighlight). Reset
  // to [] wherever Search stands down (setInspectorSelectionChrome, js/inspector.js).
  searchHighlightResults: [],
  // A real fix more than FAR_FROM_FOREST_METRES from the forest boundary (updateFarFromForest):
  // no walking figure is shown and Nearby says they are too far (nearbyTooFar, js/nav.js).
  farFromForest: false,
  nearestItemsCount: 10,
  walkingDistanceMinutes: DEFAULT_WALKING_DISTANCE_MINUTES,
  // True while a single pointer is down on the map in an anchored state (navigationAnchorActive):
  // the drag owns the camera until release, so GPS fixes, compass ticks and refits must not
  // re-anchor it underneath the finger. See alignHeadingUpNavigationViewport.
  anchoredDragHold: false,
  // Free pan: the Nearby map has been dragged and stays where the finger left it (js/nav.js,
  // beginFreePan). Passive camera follow stands down until it ends. freePanHeading is the map
  // heading it is held at, panReach the scan area ({latitude, longitude, metres}) the pins use
  // once the map has settled.
  freePan: false,
  freePanHeading: null,
  // The bearing at the top of the map once the reader has turned it by hand or faced north; null while automatic.
  userHeading: null,
  userHeadingScreen: null,
  userHeadingPivot: null,
  freePanScreen: null,
  // The perspective pivot's screen point ({x, y}, canvas px) held while a free-panned map is tilted, and the
  // ease back to the camera origin once free pan ends (js/tilt.js, tiltPivotScreenPoint).
  freePanPivot: null,
  freePanPivotRelease: null,
  // The live two-finger (or Safari gesture) zoom of a free-panned map: {kind, baseScale, baseDistance, world, offset}.
  freePanPinch: null,
  panReach: null,
  // The visible map (panVisibleRect) the pan-reach scan was made for: a different one re-settles it.
  panReachRectKey: null,
  // The view as the pan limit last left it, so a visible map that changes mid-gesture is judged against where the view was.
  panLimitPrevious: null,
  // The pan ({dx, dy}) the current press has applied to the viewport so far (js/nav.js).
  dragApplied: null,
  panOutsideAllowance: null,
  // The map-scale wheel zoom in flight (zoomAt): { target, screenPoint, world, frame, last }.
  zoomChase: null,
  townChoosing: false,
  forestOutline: null,
  townHover: null,
  townNotFound: false,
  compassHeading: null,
  compassHeadingTarget: null,
  compassTargetMovedAt: 0,
  nearbyListHeading: null, // heading the Nearby list is ordered by -- see headsUpSortedEntries
  compassPermission: STORED_COMPASS_PERMISSION,
  compassCalibrationSamples: [],
  compassCalibrationStartedAt: null,
  compassCalibrationPromptVisible: false,
  compassCalibrationPromptDismissed: false,
  calibrationViewportSyncFrame: null,
  calibrationViewportSyncFrameRequestedAt: null,
  locationWatchId: null,
  locationWatchPaused: false,
  dragging: false,
  moved: false,
  dragStart: null,
  installPrompt: null,
  swUpdateAvailable: false,
  dataUpdateAvailable: false,
  swVersion: "",
  swWaiting: null,
  swPendingReload: false,
  swActivatedElsewhere: false,
  appUpdateStatus: "idle",
  appUpdateVersion: "",
  appUpdateCheckedAt: 0,
  animationFrame: null,
  overlayAnimationFrame: null,
  compassAnimationFrame: null,
  // When each parked handle above was requested, cleared when its callback actually runs --
  // see recoverWedgedAnimationFrames().
  animationFrameRequestedAt: null,
  overlayAnimationFrameRequestedAt: null,
  compassAnimationFrameRequestedAt: null,
  viewportAnimationFrameRequestedAt: null,
  compassAnimationTime: null,
  // The heading/tilt loop can run at sensor frame rate, but the camera fit is much more
  // expensive than updating the compass overlay. Keep its last solve so a fast sensor stream
  // cannot make the viewport chase every tiny heading sample.
  compassViewportAlignmentAt: null,
  compassArrowAngle: null,
  compassLastEventAt: null,
  orientationLastEventAt: null,
  orientationReadingAt: 0, // when the sensor last gave a real pitch (a null-valued event does not count); motionDataArrives waits on it
  // Canvas resolution while the camera moves -- see syncCanvasMotionResolution().
  canvasMotion: { sig: null, lastMotionAt: -Infinity, capped: false, scale: 1, stillTimer: null },
  canvasLogicalWidth: 0,
  canvasLogicalHeight: 0,
  // Best heading source seen so far this session -- see orientationHeadingSource().
  compassHeadingSource: HEADING_SOURCE_NONE,
  headingUpScaleEaseAt: null, // timestamp the heading-up scale ease last integrated (see resolveHeadingUpTargetScale)
  headingUpScaleFitBeta: null, // tiltBetaSmoothed when the heading-up scale was last resolved: tells a tilt-driven zoom change from a settled one
  headingUpScaleFitBetaAt: null, // performance.now() of that record; an old one is ignored, so a selection or journey change never inherits a stale pitch
  headingUpScaleEasing: false, // latch: the heading-up scale ease is mid-glide (see resolveHeadingUpTargetScale)
  headingUpFitFrameKey: null, // map area and 3D state of the last heading-up fit: with reduced motion a change of it is fitted at once
  headingUpScaleVelocity: 0, // log-scale units per second of that glide's spring
  headingUpScaleResolved: null, // the scale its last step returned, so a scale written by anyone else restarts it from rest
  aheadView: false, // the ahead view is what the Nearby map shows (js/nearby-ahead.js)
  aheadHeldUp: false, // the phone is held up rather than flat (noteAheadPitch)
  aheadTransition: null, // the ease into or out of it
  renderedFreePan: false, // the last draw was of a free-panned map
  aheadRefitDue: false, // the view changed and no fit has been made for it yet
  aheadAlignedId: null, // the choice of finds the camera was last fitted for
  aheadGrace: null, // { heading, until }: the heading was just lost and the view waits for it (beginAheadGrace)
  headingUpAnchorFractionSmoothed: null, // the heading-up navigation anchor actually on screen, as a fraction of the focus rect's height -- see resolveHeadingUpAnchorFraction
  headingUpAnchorEaseAt: null, // timestamp the heading-up anchor ease last integrated (see resolveHeadingUpAnchorFraction)
  headingUpAnchorEasing: false, // latch: the heading-up anchor ease is mid-glide (see resolveHeadingUpAnchorFraction)
  headingUpAnchorTargetFor: null, // the selectedCompassTarget() headingUpAnchorFractionSmoothed was last resolved for
  headingUpAcrossFractionSmoothed: null, // the same held anchor across the map, as a fraction of the focus rect's width
  headingUpAcrossEaseAt: null,
  headingUpAcrossEasing: false,
  headingUpAcrossTargetFor: null,
  headingUpAcrossRouted: false, // whether that place was last worked out against the routed walk, not the straight line
  lastLocationUpdateAt: null,
  rawUserLocation: null, // the unfiltered GPS fix; state.userLocation is the smoothed one (see ingestLocationFix)
  locationFixHistory: [], // recent raw fixes, for telling travel from wander (recordFixAndDetectFastTravel)
  locationEcho: null, // the last jump and the echo position being ignored, if any (isEchoFix)
  locationGlide: null, // in-flight glide of the smoothed position toward the latest fix
  locationGlideFrame: null, // rAF handle for the loop that advances it (see ensureLocationGlideLoop)
  locationGlideFrameRequestedAt: null,
  locationSmoothedAt: null, // timestamp the location low-pass last ran
  navigationHeadingUp: false,
  renderedNavigationHeading: null,
  radarConeHeading: null, // world bearing the flat radar cone was last painted at (it fades out from there when the heading is lost)
  chromeDrivenLastFrame: false, // the last drawn frame wrote the arrows from the drawn heading (prepareCanvasForDraw)
  radarConeAlpha: 1, // strength it was last painted at (1 live; fading while the map eases to north-up)
  headingUpEntryAnim: null,
  landingTiltFit: null, // the pitch the camera is fitted for while the drawn one is still on its way (advanceLandingTiltFit)
  headingUpEntryFitPending: false, // the first heading arrived mid camera move: the first fit after it lands animates once
  selectedBasisPhase: null, // 0..1 progress of the selected camera basis toward its target (selectedBasisWeight)
  selectedBasisAt: null,
  selectedBasisMoving: false, // the previous frame spent part of an ease (so the clock between frames is trustworthy)
  headingUpEntryFitWaitSince: null, // when the pending fit first found a camera move in flight (bounds its per-frame redraws)
  // GPS fix recorded the moment the tab was last hidden, so recoverStalledCompass can tell
  // a phone that was actually carried somewhere from one that was simply put down --
  // see hasMovedSinceBackgrounding().
  backgroundedUserLocation: null,
  tiltBetaSensor: 0, // the phone's own pitch (deadbanded); tiltBetaTarget follows it in Auto and Always; Off holds it at zero
  tiltBetaTarget: 0,
  tiltBetaSmoothed: 0,
  tiltTuning: {}, // developer `?tilt=` overrides of the tilt constants, read once at boot; empty (shipped values) otherwise
  tiltBetaVelocity: 0, // deg/s the smoothed pitch is moving at (the pitch spring's speed); 0 whenever tiltBetaSmoothed is reset
  tiltLimitBounceSeconds: null, // seconds since the tilt last reached its cap; null when no bounce is running
  // The legacy full-perspective path is not offered in the UI; gentle tilt is always used.
  map3dEnabled: false,
  // rotateX angle baked into the main canvas by the last draw() -- see tiltRenderStale().
  renderedTiltRotateXDeg: 0,
  tiltWasActive: false,
  // One owner for the selection-driven camera hold: the viewport move a selection has queued but not
  // yet started (viewportPending), and whether the Nearby map is held hidden until that move lands (mapHeld).
  selectionTransition: {
    viewportPending: false,
    mapHeld: false,
    startedAt: null,
    outgoingIconLookup: null,
    outgoingHeldPins: null,
    outgoingStartOpacity: 1,
  },
  selectionMapTransitionToken: null,
  // The walks list's "More walks to explore" (start-point-only walks) is open: only then do their pins draw on the map.
  viewportAnimationFrame: null,
  viewportAnimationFrom: null,
  viewportAnimationTo: null,
  locationRevealAnimationActive: false,
  // Canvas-pixel focus used to hold the walking-radius ring in place while the cinematic
  // High Beach -> real-location handoff is still moving the camera. The live GPS point is
  // already the destination during that tween, so projecting it against the in-flight camera
  // would make the ring jump away from the map's focus until the animation landed.
  locationRevealFocusPoint: null,
  inspectorDragging: false,
  // The reader folded the panel (the Explore tab or the fold button): a refit leaves it folded. Cleared when it opens.
  panelFolded: false,
  inspectorDragStart: null,
  inspectorHeightPercent: null,
  viewportAnimationStartTime: null,
  viewportAnimationDuration: 0,
  emojiScaleAnimated: null,
  reportSubmitting: false,
  buildingFeatures: [],
  buildingsLoaded: false,
  buildingsLoading: false,
  buildingsRetryAt: 0,
  buildingsFailures: 0,
  buildingsRevealStartTime: null,
  routingGraph: null,
  routingGraphReady: false,
  routingGraphBuilding: false,
  routingGraphStale: false,
  selectedRouteCache: null,
  overviewOutsideRadiusFallback: false,
  clusterZoomed: false,
  clusterExpanded: null,
  clusterTown: null,
  clusterInner: false,
  // The expanded group a place was just picked from (map tap or list), kept only while that place stays
  // selected so the camera move starts at once and the group's other members stay hidden (shouldDrawMapIcon is false for every Nearby item while a place is selected).
  // Never written to history: Back restores the group from the entry's own snapshot. Cleared wherever the
  // selection is replaced from outside the group or ends.
  selectionCluster: null,
  // The radius in effect just before a cluster tap grew it to cover the group's own members
  // (focusNearbyOnClusterGroup) -- restored by exitClusterExpansion (js/nav.js) wherever
  // clusterExpanded is cleared, so leaving that exact-membership view leaves its radius behind
  // too, rather than permanently shrinking (or growing) the ring to whatever the last tapped
  // group needed.
  preClusterWalkingDistanceMinutes: null,
  transportLookupCache: new Map(),
  transportLookupRequests: new Map(),
  dataLoaded: false,
  // Always 0 now that the bitmap is exactly the visible stage (see resizeCanvas). Kept because the
  // e2e helpers convert canvas to client coordinates through them.
  canvasInsetX: 0,
  canvasInsetY: 0,
  canvasVisibleWidth: 0,
  canvasVisibleHeight: 0,
};

// Per-frame cache for the non-assume-open overlap rect. undefined = uncached;
// null = cached "no overlap". Cleared at start of each draw() and compass tick.
let _overlapRectCache = undefined;
let _panVisibleRectMemo = null;
// The sheet's settled footprint, held while a zoom gesture is live (inspectorCanvasOverlapRect); beginZoomGesture, endZoomGesture
// and resizeCanvas drop it.
let _gestureSettledOverlapRect = undefined;
// Per-frame snapshot of the tilt camera (see tiltProjection). Shares its invalidation
// points with _overlapRectCache — the camera distance is derived from the same visible
// rect, so anything that invalidates one invalidates the other.
let _tiltProjectionCache = undefined;
// See flatProjectionFrame. Declared up here, not beside it: boot() runs before the script reaches the
// bottom of this file, and a `let` that late would still be in its temporal dead zone.
let _flatProjectionFrame = null;
let _flatProjectionEpoch = 0;
// Per-frame freeze of the interpolated browse origin -- see computeNearbyRenderOriginPoint().
// Keyed on the anchor object it was computed for, so any reassignment of state.nearbyAnchor
// invalidates it without the assigning code having to remember to (focusNearbyOnMapPoint's
// exit-a-selection path sets the anchor directly, and a frame-old cached origin there framed
// the camera on the spot the user had just left).
let _nearbyRenderOriginCache = undefined;
let _nearbyRenderOriginCacheAnchor = null;

// "near=<lat>,<lon>" -- state.nearbyAnchor's own hash route, so a tapped browse point
// (focusNearbyOnMapPoint, js/nav.js) is shareable like any real selection instead of living only
// in history.state (nearbyAnchorSnapshot above, which back/forward within one session already
// covered on its own). Kept out of SELECTION_ROUTES below: every entry there resolves to a real
// state.selected item, where this never does -- "browse around here", not "look at this one
// thing" -- so it gets its own narrower value/parse pair rather than a find/show pair.
// Every selectable thing, with the URL parameter that names it, the key it is written as and
// how it is resolved and shown again. Trees and places were the only two with a URL before
// the router; the rest are here so that a screen change can never leave the URL describing a
// screen the user is no longer on.
const SELECTION_ROUTES = [
  {
    type: "tree",
    param: "tree",
    toKey: (item) => treeHashKey(item),
    find: (key) => findTreeByHashKey(key),
    show: (item) => showTreeDetails(item, distanceFromUser(item), "Tree link"),
  },
  {
    type: "town-tree",
    param: "towntree",
    toKey: (item) => townTreeHashKey(item),
    find: (key) => findTownTree(key),
    show: (item) => showTownTreeDetails(item, distanceFromUser(item)),
  },
  {
    type: "landmark",
    param: "place",
    toKey: (item) => placeHashKey(item),
    find: (key) => findPlaceByHashKey(key),
    show: (item) => showLandmarkDetails(item, distanceFromUser(item)),
  },
  {
    type: "addedtree",
    param: "addedtree",
    toKey: (item) => item.tag,
    find: (key) => communityFindAddedTree(key),
    show: (item) => showAddedTreeDetails(item),
  },
  {
    type: "cow",
    param: "cow",
    toKey: (item) => cowKey(item),
    find: (key) => findCowByKey(key),
    show: (item) => showCowDetails(item, distanceFromUser(item)),
  },
  {
    type: "path",
    param: "path",
    toKey: (item) => pathHashKey(item),
    find: (key) => findPathByHashKey(key),
    show: (item) => showPathDetails(item, distanceFromUserToPath(item)),
  },
  {
    type: "water",
    param: "water",
    toKey: (item) => waterHashKey(item),
    find: (key) => findWaterByHashKey(key),
    show: (item) => showWaterDetails(item, distanceFromUser(item)),
  },
  {
    type: "environment",
    param: "area",
    toKey: (item) => environmentHashKey(item),
    find: (key) => findEnvironmentByHashKey(key),
    show: (item) => showEnvironmentDetails(item),
  },
  {
    type: "road",
    param: "road",
    toKey: (item) => roadHashKey(item),
    find: (key) => findRoadByHashKey(key),
    show: (item) => showRoadDetails(item, distanceFromUserToRoad(item)),
  },
  {
    type: "railway",
    param: "railway",
    toKey: (item) => railwayHashKey(item),
    find: (key) => findRailwayByHashKey(key),
    show: (item) => showRailwayDetails(item),
  },
];

// Screen changes made while one of these is set are the URL's own doing, not the user's, so
// they must not write a history entry: routeApplyDepth covers applyRoute(), routerBooting
// covers the boot sequence, which puts the app on the screen the launch URL asked for.
let routeApplyDepth = 0;
// applyRouteFromUrl applies ?show= / category paths before it resolves the route itself. While it does,
// the filter change's own camera refit is held (routeDefersFilterRefit) and only run afterwards if the
// route turned out to be the screen already showing (filterRefitDeferred), so one navigation is one move.
let routeDefersFilterRefit = false;
let filterRefitDeferred = false;
let routerBooting = true;
// /find/<slug>/ landings start with a server-rendered place panel, but unlike /nearby/<slug>/
// landings they do not use _serverRenderedNearbyList. Keep their initial selection pending so
// incremental data arrivals cannot paint Nearby over the requested place before it is resolved.
let findLandingSelectionPending = false;
// Set when the reader deliberately leaves the screen the launch URL named while boot is still running
// (the Nearby button, another place, a browse-anchor move). Boot does not write the URL, so it still names
// the launch screen; every boot-time and loader-time re-apply of it stops once this is set, for every
// launch kind (/find/<slug>/, #place=<key>, a restored cold relaunch).
let readerLeftLaunchScreen = false;
// Set when a place data file (landmarks, folklore or events) failed to load. A place the data does not
// show is then missing, not gone: the remembered place must not be forgotten for it.
let placeDataIncomplete = false;
// Set when the stored place could not be opened only because of that gap: until some place is opened
// again, nothing forgets it (a later Nearby render would otherwise).
let keepLastPlaceKey = false;

// A first, "cold" enableHighAccuracy fix routinely takes longer than a few seconds,
// and tree canopy -- this app's whole subject -- slows GPS lock further still. A
// short request timeout here does not fail safe: getCurrentPosition's error
// callback looks identical whether the user denied permission or simply hadn't
// gotten a fix yet by the deadline, so a too-short bound reliably shows someone
// whose location *is* available the same High Beach stand-in and "Get a more
// custom experience" invite (revealNoRealLocation) a denial would -- on every
// visit, not a one-off flake. 20s gives a cold outdoor fix room to land before
// treating it as a failure. Declared above boot() -- not just above its first use
// below -- since boot() is called synchronously a few lines down, and a const
// declared later in the script is still in its temporal dead zone at that point.
const BOOT_GEOLOCATION_TIMEOUT_MS = 20000;

// The Geolocation API's own `timeout` option does not start counting until the
// permission decision has been made. A prompt left unanswered on the screen, or an
// OS location service that stalls, therefore means getCurrentPosition never calls
// back at all -- neither the success nor the error handler. Boot awaits that
// request before revealing the map, so without a bound of our own the map sits
// behind the loading screen for ever.
//
// Falling back to { ok: false } takes the same path a genuine failure takes: the
// map opens uncentred and the location gate offers a retry. The bound sits just
// above BOOT_GEOLOCATION_TIMEOUT_MS, so it only ever bites when the browser is not
// honouring that timeout -- someone who has already granted location is answered
// long before this fires.
const BOOT_LOCATION_TIMEOUT_MS = BOOT_GEOLOCATION_TIMEOUT_MS + 2000;
// How long the Nearby skeleton waits for the tree chunks once position has settled (see boot).
const NEARBY_SKELETON_TREE_WAIT_MS = 2000;
// How long boot waits for a #towntree= link's cell before revealing the map without it.
const TOWN_TREE_LINK_BOOT_WAIT_MS = 1500;

// The live watch can deliver the page's first real fix when the one-shot request failed or timed out
// (boot's success branch never ran). Set once that first fix has had its motion setup.
// Declared above the top-level boot() call: boot draws synchronously and reads this.
let watchFirstFixMotionSetupDone = false;
// { town, def, filterKeys } for the current path, or null: not a town category path, an unknown town, or the
// towns file has not arrived (townCategoryPending says that last case). Asked for on every draw, so the answer is kept
// until the path or the loaded towns change.
let _townContext = null;
// While a draw frame paints, the town context is answered once and reused (beginTownFrame/endTownFrame, called by draw()).
let _townContextFrame;
// True while the system motion prompt (iOS) is open, so no card is raised over it.
let compassRequestInFlight = false;

// Declared above boot(), which arms the monarch on a generated town page (see armTownRoyal).
const townRoyalPlays = new Map(); // town slug -> when the play the reader saw began, on the document timeline
let townRoyalObserver = null;
let townRoyalFrame = 0; // the frame that will start the observer
// The towns whose page has made its entrance (townEntranceAttrs), up here for the same reason: a generated page needs none.
const townEntered = { sign: new Set(), tabs: new Set(), about: new Set(), pulse: new Set() };
boot();

// Snaps the camera onto the walking-radius circle around state.userLocation, pauses on it, then
// animates to the final framing -- shared by boot's real-fix success path and, via
// applyDefaultLocation(), its no-real-fix one (revealNoRealLocation below), so both get the same
// polished reveal rather than one of them settling for a plain zoom pulse.
async function revealMapCenteredOnUser() {
  // A /find/ landing's place is selected by applySelectionFromHash below, so the Nearby list is not
  // painted over the server-rendered panel first.
  if (!findLandingSlug() && !communityScreenOpen()) selectOverview();
  draw();

  // Snap the camera onto the walking-radius circle before the reveal animation -- the same
  // thing the Nearby view frames once it is live (see nearbyCameraFitPoints), so the reveal
  // eases from a slightly wider version of the final view rather than starting on a tight fit
  // of whichever items happened to be nearest and then pulling back out to the circle.
  // The forest-wide places map (/places/) never starts on the reader: its first frame is every town, which the
  // final fit below (or the loader, once the towns arrive) makes, so there is no snap here and no zoom-out after it.
  if (!state.townChoosing && !onTownsPage()) {
    const focusRect = bestVisibleCanvasRect({ assumeInspectorOpen: true });
    const startFrame = bottomEdgeRadiusFrame(focusRect, 0.82);
    const origin = nearbyOrigin();
    if (startFrame && origin) {
      stopViewportAnimation();
      state.viewport.scale = startFrame.scale;
      state.viewport.tx = startFrame.centreX - origin.point.x * startFrame.scale;
      state.viewport.ty = startFrame.centreY - origin.point.y * startFrame.scale;
    } else {
      const targetScale = maxScaleForRadiusVisible(focusRect);
      centerOverviewOnUserLocation({ scale: targetScale * 0.82, focusVisibleArea: true });
    }
  }
  cueEntranceMap();
  draw();

  // Brief pause so the user sees the completed step list. Under reduced motion there is no pause and the
  // camera lands at once; the await stays (a microtask) so callers resume in the same order.
  const reduced = prefersReducedMotion();
  await (reduced ? null : new Promise((resolve) => setTimeout(resolve, 320)));

  // Apply the launch URL's own screen after the wait so it overrides the overview snap. A /find/
  // landing the loader has already selected keeps its panel rather than re-rendering the same one.
  if ((!findLandingSlug() || !state.selected) && !communityScreenOpen() && !readerLeftLaunchScreen) applySelectionFromHash();

  // Fade overlay and animate camera to final position simultaneously.
  // Use fresh points (not stale pre-wait revealPoints) to avoid animating back
  // to a wider viewport if a GPS update arrived during the 320 ms wait.
  // Settings and Feedback are pseudo-selections with nothing to frame but the ring.
  if (state.selected && !ringAloneScreenOpen()) {
    ensureUserAndSelectionVisible({ animate: true, deliberate: reduced, force: true, durationMs: FIRST_LOAD_REVEAL_ANIMATION_MS });
  } else {
    // force on Settings and Feedback: the hold band would otherwise keep part of the opening snapshot's zoom.
    ensureOverviewTargetsVisible({ animate: true, deliberate: reduced, force: ringAloneScreenOpen(), durationMs: FIRST_LOAD_REVEAL_ANIMATION_MS });
  }
  // Fades away the pre-reveal veil over the canvas (css/base.css, .map-stage::after) in the
  // same beat as the inspector's own entrance and the camera's animated pan/zoom above, so the
  // whole first reveal reads as one choreographed moment rather than three separate things
  // happening to independently finish loading.
  els.mapStage?.classList.add("map-revealed");
  // The reveal is over, so from here on the list is ordinary live content again -- except bare
  // /nearby's static list, which stays as drawn until a real fix (serverRenderedNearbyListStillValid).
  // The loading strip stays visible while the remaining datasets arrive; boot hides it once the
  // background promise has settled, so the user can see that locations and map layers are still
  // being added without blocking the map they are already using.
  _serverRenderedNearbyList = (landingListIsServerRendered() || _staticNearbyIndex || _serverRenderedTownsIndex)
    && serverRenderedNearbyListStillValid();
}


// Before the map's first framed paint: the entrance spreads it out from the reader (js/entrance.js). While it is
// waiting for the reader's fix this only notes where from.
function cueEntranceMap() {
  if (typeof entranceMapCue !== "function") return;
  const origin = nearbyRenderOriginPoint();
  entranceMapCue([els.canvas, els.overlayCanvas], origin ? worldToScreenFlat(origin) : undefined, state.canvasLogicalWidth, state.canvasLogicalHeight,
    bestVisibleCanvasRect({ assumeInspectorOpen: true }));
}

// ?nuke=all clears exactly what Settings' "Refresh both" clears (plus storage); ?nuke=true only
// refreshes the app code and keeps data and storage. Both then return to the same URL
// without the flag. The flag is stripped before refreshCachedState reloads the page: otherwise the
// reload would land back on ?nuke=true and wipe everything again, forever. Online, boot must pause
// while the clear is in flight or the normal route setup can rewrite the URL before reload. Offline
// there is nothing to clear, so the flag is simply dropped and boot carries on as normal.
function nukeIfRequested() {
  const url = new URL(window.location.href);
  // "true" refreshes app code only; "all" is the full reset (nuke.html decides which from the URL).
  const nuke = url.searchParams.get("nuke");
  if (nuke !== "true" && nuke !== "all") return false;

  // A stale service worker can serve this app shell before the current app code is available.
  // Hand the request to the uncached recovery page so it can unregister that worker and delete
  // its caches before returning to the requested route.
  const recovery = new URL("/nuke.html", window.location.origin);
  // The recovery page lives at its own path, so the opened path travels in a dedicated parameter
  // (stripped by nuke.html) and the reader's own query parameters stay untouched.
  const params = new URLSearchParams(url.search);
  params.set("nukeReturnPath", url.pathname);
  recovery.search = params.toString();
  recovery.hash = url.hash;
  window.location.replace(recovery.href);
  return true;
}

async function boot() {
  if (nukeIfRequested()) return;
  // app.html ships its placeholder hidden: without this script nothing on the map is shown, so it must not say so.
  const shellPlaceholder = document.querySelector("#inspectorBody > p.empty[hidden]");
  if (shellPlaceholder) shellPlaceholder.hidden = false;
  state.tiltTuning = tiltTuningFromSearch(window.location.search);
  floatConsentPrompts();

  // A /nearby/<slug>/ landing already shows its server-rendered list (see
  // _serverRenderedNearbyList, js/inspector.js); keep it there until a real fix or the reveal.
  _staticNearbyIndex = Boolean(document.querySelector("[data-server-rendered-nearby]"));
  // A generated town hub or walks page: its content stays until the town sheet can render (townSheetReadyToRender), and the
  // walk cards it carries stand in for the walks panel until walks.json arrives (walksSectionHtml).
  const serverTown = document.querySelector("[data-server-rendered-town]");
  _serverRenderedTownPage = serverTown ? serverTown.dataset.serverRenderedTown : null;
  _serverWalkCardsHtml = _serverRenderedTownPage ? (serverTown.querySelector(".walk-list") || { outerHTML: "" }).outerHTML : "";
  _serverTownAbout = serverTown && serverTown.querySelector(".town-about");
  if (_serverRenderedTownPage) armTownRoyal(_serverRenderedTownPage);
  // What a generated page has of its town has been there since the first paint: it makes no entrance when the app takes over, and its counts stay.
  const townRoute = townWalksRoute(window.location.pathname) || townCategoryRoute(window.location.pathname);
  for (const [part, onPage] of [["sign", "#inspectorTitleEmoji .town-sheet-icon"], ["tabs", "#inspectorBody .town-tabs"], ["about", "#inspectorBody .town-about"]]) {
    if (townRoute && document.querySelector(onPage)) townEntered[part].add(townRoute.townSlug);
  }
  // /places/'s generated towns list: kept as drawn (no skeleton) until the towns map opens the live places panel.
  _serverRenderedTownsIndex = onTownsPage() && Boolean(document.querySelector("#inspectorBody .towns-index"));
  // Where /places/ will be a phone's whole screen its sheet goes down now, not when the towns or the 3D map have come.
  // Where js/places-map.js did not come, only the 3D map is lost: a town's picture that it has not taken over would lie over the flat one.
  const upStill = typeof placesTownStillTake === "function" && placesTownStillTake();
  if (upStill) {
    upStill.el.remove();
    document.getElementById("placesMapStage").dataset.mode = "hidden";
  }
  if (typeof placesMapStill === "function") {
    if (onTownsPage()) { placesMapOpenSheet(); placesMapStillUp(); }
    else placesMapStill("none");
  }
  _serverRenderedNearbyList = landingListIsServerRendered() || (_staticNearbyIndex && staticNearbyIndexFiltersAreDefault()) || _serverRenderedTownsIndex;
  // A landing whose generated page has no list rows (only the blurb) holds a skeleton until the live survey list is ready.
  _landingStaticListEmpty = isNearbyCategoryLandingPath() && !findLandingSlug()
    && !document.querySelector("#inspectorBody .nearest-list li");
  findLandingSelectionPending = Boolean(findLandingSlug());
  initSelectedIconMotion();
  syncChristmasRobin(els.inspector);
  arrivalAnnouncer(); // in the accessibility tree, empty, long before the first arrival writes to it
  watchInspectorHeadingForStatus();
  showRefreshNotice();
  // Before initRouter(), so the landing history entry already carries the place's URL.
  const restoredLastPlace = restoreLastPlaceUrl();
  // Reopening the last place is a link to that place: no entrance.
  if (restoredLastPlace && typeof entranceFinish === "function") entranceFinish();
  initRouter();
  // A plain Nearby launch holds its list until position and data settle (see beginNearbySkeleton): a skeleton
  // over app.html's placeholder, or bare /nearby's own static list kept as drawn. Launches whose own content is
  // real and specific (landings, places, other screens) skip it.
  if (_landingStaticListEmpty) beginNearbySkeleton("skeleton");
  else if (!findLandingSlug() && !isLandingPageArrival() && routeValueFromLocation() === "" && !isNearbyCategoryLandingPath() && !_serverRenderedTownPage && !_serverRenderedTownsIndex) {
    if (_staticNearbyIndex) { if (_serverRenderedNearbyList) beginNearbySkeleton("static"); }
    else beginNearbySkeleton("skeleton");
  }
  // Keep the launch route available while the first GPS fix is arriving. applyLocationFix()
  // normally clears a live selection because locating from an already-open detail view returns
  // to Nearby, but a deep link must keep naming the screen the reader opened.
  const bootRoute = routeValueFromLocation();
  // A /find/<slug>/ launch has no route yet (bootRoute is "" until the data that names the place has
  // loaded), so the slug itself is what the first fix must hand back to the place.
  const bootFindSlug = findLandingSlug();
  initTracker();
  setupPwa();
  setupBackgroundDataSync();
  setupUiZoomLock();
  setupInteractions();
  resizeCanvas();
  draw();
  // The first draw may only contain the fallback/loading canvas, but it is still useful map
  // surface and must not sit behind the pre-reveal veil while network requests are in flight.
  // Actual layers and the final camera fit are added incrementally below.
  els.mapStage?.classList.add("map-revealed");

  // Keep loading non-blocking in every context, including installed/native launches. The map
  // shell and its fallback viewport must be visible while the first network responses arrive;
  // a full-screen splash here made a cold launch appear stuck until a refresh populated caches.
  if (els.loadingOverlay) {
    els.loadingOverlay.classList.add("inline");
    els.loadingOverlay.hidden = false;
  }

  // The banner starts hidden in app.html and in every generated page (bare /nearby included, #993),
  // because the ask needs JS to answer: a no-JS visitor never sees it. Only this boot decides whether
  // it appears: it stays hidden at once when the answer is known now, otherwise it is revealed once the
  // permission state has answered (a millisecond or two), so a returning visitor never sees it flash.
  // Bare /nearby's static index takes the landing-page path here too. First visits use the same card, and answering it marks the visit as seen.
  // Category/business landings, selected locations, and secondary screens may still show their own
  // permission card.
  const locationChoice = storedLocationChoice();
  // Only while a first-visit question (location or cookies) is still unanswered: a returning visitor who answered both
  // but never saw the card (the flag is written when it renders) must not get it at a random moment.
  const onboardsFirst = !hasCompletedOnboarding()
    && routeValueFromLocation() === ""
    && !isLandingPageArrival()
    && (locationChoice === null || analyticsChoice() === "undecided");
  const asksFromBanner = onboardsFirst || isLandingPageArrival() || _staticNearbyIndex;
  const permissionPromise = Native.geolocation ? Native.locationPermissionState() : Promise.resolve("unsupported");
  if (els.consentBanner && (!asksFromBanner || (!onboardsFirst && locationChoice !== null && analyticsChoice() !== "undecided"))) {
    els.consentBanner.hidden = true;
  }

  // A cold load of /community paints the Community screen straight away: it needs no map data,
  // and the Nearby list would otherwise show first and be swapped out once data and location land.
  if (routeValueFromLocation() === ROUTE_COMMUNITY) {
    // boot() is called mid-script: wait one microtask so the declarations below it (the document
    // title constants openCommunity() uses) have initialised before the screen is built.
    await Promise.resolve();
    // Not yet told whether Community is on for this person: ask, briefly, rather than flash the wrong screen.
    if (!communityFeaturesKnown()) await Promise.race([communityRefreshFeatures(), new Promise((resolve) => setTimeout(resolve, 2500))]);
    // Without Community this opens Feedback, so the entry the person arrived on becomes /feedback (replaced, not
    // pushed: Back leaves as it did, and closing the form never lands on /community).
    if (!communityEnabled()) replaceHashInPlace(ROUTE_REPORT);
    try { openCommunityOrFeedback(); } catch (error) { console.error(error); }
  }
  // The nav's points total and Community face paint from what is stored (below, with the gates), then follow it.
  try { if (typeof pointsHudInit === "function") pointsHudInit(); } catch (error) { console.error(error); }
  try { if (typeof badgeMomentInit === "function") badgeMomentInit(); } catch (error) { console.error(error); }
  applyFeatureGates();
  communityEnsureFeatures();

  // Start data loading immediately so it runs in parallel with location and onboarding
  const hasCachedCowData = applyCachedCowData();
  setLoadStep("cows", "loading");
  const cowPromise = IS_LOCAL_COW_CACHE_MODE && hasCachedCowData
    ? Promise.resolve(true)
    : refreshCowData({ force: true, timeoutMs: 7000 });
  const mapPromise = loadMapData();
  if (typeof betaNoticesBoot === "function") betaNoticesBoot(mapPromise, { onboardingPending: onboardsFirst });

  // Runs in parallel with data loading so the map can open centred on the user -- but only ever
  // without a cold system prompt (bootMayRequestLocation): otherwise the app asks in its own words.
  let locationPromise = null;
  // Set once an interactive prompt -- showConsentBanner()'s location stage, or a previous choice --
  // asked this boot, win or lose, so
  // revealNoRealLocation() below knows not to draw a second prompt for the same question.
  let locationAlreadyAsked = false;
  // The permission is refused below the app (browser site settings, or the OS): the invite then
  // explains where to change it instead of offering a button that could not work.
  let locationBlocked = false;

  const permission = await permissionPromise;
  const locationUnasked = Boolean(Native.geolocation) && locationChoice === null
    && permission !== "granted" && permission !== "denied";
  const analyticsUnasked = analyticsChoice() === "undecided";
  if (locationUnasked || analyticsUnasked || onboardsFirst) {
    // Every unanswered question is asked in the one non-blocking card, which floats over the map so the map is
    // usable immediately. A first visit answers the permission card and nothing follows it.
    showConsentBanner({
      askLocation: locationUnasked,
      askAnalytics: analyticsUnasked,
      offerOnboarding: onboardsFirst,
      locationBlocked: permission === "denied",
    });
  } else if (els.consentBanner) {
    els.consentBanner.hidden = true;
  }
  if (locationUnasked) {
    locationAlreadyAsked = true;
  } else if (Native.geolocation && bootMayRequestLocation(permission, locationChoice)) {
    setLoadStep("location", "loading");
    setLocationRequestPending(true);
    // A position is on its way: the first-load entrance keeps the map back for it, briefly.
    if (typeof entranceMapHold === "function") entranceMapHold([els.canvas, els.overlayCanvas]);
    locationPromise = new Promise((resolve) => {
      Native.geolocation.getCurrentPosition(
        (pos) => {
          setLocationRequestPending(false);
          // Past the hold's bound the "still looking" line is on screen above the default list: the answer takes it away.
          settleNearbyLocatingLine();
          resolve({ ok: true, position: pos });
        },
        (error) => {
          setLocationRequestPending(false);
          settleNearbyLocatingLine();
          resolve({ ok: false, code: error && error.code });
        },
        // maximumAge 0: a position the browser cached before this page opened can be tens of metres
        // behind the device. Boot would land it raw (it is far from the High Beach stand-in) and the
        // first live fix would then snap the You marker back, so boot asks for a live fix instead.
        { enableHighAccuracy: true, timeout: BOOT_GEOLOCATION_TIMEOUT_MS, maximumAge: 0 }
      );
    });
  } else if (locationChoice === "declined") {
    locationAlreadyAsked = true;
  } else if (permission === "denied") {
    locationBlocked = true;
  }
  // No request started: nothing to await, so this falls straight through to
  // revealNoRealLocation() below (locationPromise stays null), which offers the invite if one is due.

  try {
    const mapData = await mapPromise;
    // A tree deep link cannot be resolved until its register has arrived. Other screens,
    // including places and Filters, intentionally become usable while tree chunks continue
    // downloading in the background.
    if (new URLSearchParams(window.location.hash.replace(/^#/, "")).has("tree")) {
      await mapData.treePromise;
    }
    const townTreeLink = new URLSearchParams(window.location.hash.replace(/^#/, "")).get("towntree");
    // Bounded: a cell on a hanging connection must not hold the map back. The link stays pending and opens when the cell arrives.
    if (townTreeLink) {
      await Promise.race([loadTownTreeForKey(townTreeLink), new Promise((resolve) => setTimeout(resolve, TOWN_TREE_LINK_BOOT_WAIT_MS))]);
    }
    // Water features arrive with the environment layer. A water deep link is the one filtered
    // landing that cannot be applied against the initial interactive map state, so wait for just
    // that dataset while leaving ordinary category pages map-first and non-blocking.
    if (new URLSearchParams(window.location.hash.replace(/^#/, "")).has("water")) {
      await mapData.environmentPromise;
    }
    // Named places and railway features arrive with the same environment dataset. Wait for it
    // before the first reveal as well, otherwise the initial route lookup treats a valid #area
    // link as stale and clears it before the layer has arrived.
    if (new URLSearchParams(window.location.hash.replace(/^#/, "")).has("area")
      || new URLSearchParams(window.location.hash.replace(/^#/, "")).has("railway")) {
      await mapData.environmentPromise;
    }
    // Paths and roads have their own asynchronous layers, so preserve their deep links until the
    // corresponding feature register is available rather than letting the early route pass fall
    // back to Nearby and erase a valid link.
    if (new URLSearchParams(window.location.hash.replace(/^#/, "")).has("path")) {
      await mapData.pathsPromise;
    }
    if (new URLSearchParams(window.location.hash.replace(/^#/, "")).has("road")) {
      await mapData.roadsPromise;
    }
    // A place deep link is resolved from the landmarks plus business metadata. Wait for just
    // those sources before the first interactive reveal, otherwise their incremental updates
    // briefly call selectOverview() and replace the requested detail panel.
    // A /find/<slug>/ landing names its place the same way, so it waits for them too.
    if (bootFindSlug || new URLSearchParams(window.location.hash.replace(/^#/, "")).has("place")) {
      await mapData.placesPromise;
    }
    // Likewise a walker-added tree link needs the community overlay it is looked up in.
    if (new URLSearchParams(window.location.hash.replace(/^#/, "")).has("addedtree") && typeof communityEnsureOverlay === "function") {
      await communityEnsureOverlay();
    }

    state.bounds = calculateBounds();
    refreshPanLimitAfterBoundsChange();
    // A fix that landed before the bounds existed was judged off the map; judge it again now.
    if (hasRealLocation()) updateFarFromForest(state.userLocation.latitude, state.userLocation.longitude);
    fitToBounds();
    state.dataLoaded = true;
    // A direct /places/ load opened the forest-wide map before data existed; frame the towns now.
    if (state.townChoosing) {
      try { ensureOverviewTargetsVisible({ animate: false }); } catch { /* later top-level consts not ready */ }
    }
    // The map must not wait for a first-run location prompt or a GPS timeout. Those are useful
    // for centring the later reveal, but the forest outline is already drawable now and should
    // be visible immediately on a cold load as well as on a refresh.
    els.mapStage?.classList.add("map-revealed");
    requestDraw();
    // Once the first useful map data is available, turn even the installed-app splash into the
    // same non-blocking progress strip used by browser tabs. The map and the requested category
    // can now be used while roads, water, trees and the other locations continue in the background.
    if (els.loadingOverlay) {
      els.loadingOverlay.classList.add("inline");
      els.loadingOverlay.classList.remove("fading-out");
      els.loadingOverlay.hidden = false;
    }

    const cowBootstrapPromise = Promise.resolve(cowPromise)
      .then((cowBootstrapOk) => {
        setLoadStep("cows", cowBootstrapOk || state.cows.length > 0 ? "done" : "error", state.cows.length);
        scheduleCowRefresh();
        requestDraw();
        return cowBootstrapOk;
      })
      .catch(() => {
        setLoadStep("cows", state.cows.length > 0 ? "done" : "error", state.cows.length);
        scheduleCowRefresh();
        requestDraw();
        return false;
      });
    // This is independent of the GPS request below: the map's progress strip should disappear
    // when map datasets and cattle are ready, even if a permission prompt or cold GPS fix is
    // still pending while the camera is sitting at the High Beach fallback.
    Promise.all([mapData.backgroundPromise, cowBootstrapPromise])
      .then(() => hideWithFade(els.loadingOverlay))
      .catch(() => hideWithFade(els.loadingOverlay));
    // render:false -- state.userLocation isn't set yet (the location/default-location branch
    // below hasn't run), so selectOverview() would render the no-location dataset-order list and
    // get thrown away the instant revealMapCenteredOnUser()/revealNoRealLocation() render the
    // real one moments later. See setOverviewFilters' own comment.
    applyShowFilterFromQuery({ render: false });
    applySearchQueryFromQuery();
    applyRadiusFromQuery();

    if (locationPromise) {
      // Give the map a useful origin immediately while the browser is still asking for GPS. The
      // first reveal deliberately uses High Beach (the same fallback as a denied request), then
      // the real fix animates the already-visible camera across to the user below. Starting this
      // before awaiting the location promise is what keeps an unanswered permission prompt from
      // turning the whole first render into a loading screen.
      const fallbackRevealPromise = revealNoRealLocation({
        locationAlreadyAsked,
        deferLocationInvite: true,
      });
      // Await the location request that was started in parallel with data loading, but never
      // unconditionally -- see withBootLocationTimeout. The fallback reveal is allowed to finish
      // first so a quick fix still transitions from the same stable High Beach starting view.
      const locResult = await withBootLocationTimeout(locationPromise);
      await fallbackRevealPromise;
      // The survey list needs no fix: it lists the whole category from High Beach and re-sorts when the fix lands.
      if (_landingStaticListEmpty) releaseNearbySkeleton();

      if (locResult.ok) {
        // Read before applyLocationFix(), which ends the landing's pending state itself.
        const landingStillPending = findLandingSelectionPending;
        // A screen the launch URL named and the data has already opened stays open: a reader who had
        // left it would have cleared state.selected, and the URL (unwritten while booting) still names it.
        const launchScreenOpen = Boolean(state.selected?.item) && sameRouteValue(currentScreenRoute(), routeValueFromLocation());
        // ...and so does a place, tree or cow the reader picked since: their choice, not the fix's, decides.
        const preserve = launchScreenOpen || (readerLeftLaunchScreen && Boolean(state.selected?.item));
        const { latitude, longitude } = applyLocationFix(locResult.position, { preserveSelection: preserve });
        if (readerLeftLaunchScreen) {
          // The reader moved off the launch screen while the fix was on its way: that choice stands.
        } else if (bootRoute && routeValueFromLocation() === bootRoute && !state.selected) {
          applyRoute(bootRoute, false);
        } else if (bootFindSlug && landingStillPending && findLandingSlug() === bootFindSlug
          && !state.selected && routeValueFromLocation()) {
          // The fix just cleared the place the launch URL named; put it back now the data can resolve it.
          // (If the data is still loading, its loader selects the place once it arrives.)
          applySelectionFromHash(false);
        }
        setLoadStep("location", "done");
        // The fix just framed the map for the sheet as it now stands, so no refit is owed.
        nearbyRefitOwedFromHeight = null;
        updateFarFromForest(latitude, longitude);
        ensureLocationWatch();

        // Request compass only if not already handled (e.g. by onboarding).
        if (state.compassPermission === "unknown" && !compassPermissionCanBeRequested()) {
          requestCompassPermissionIfNeeded({ fromGesture: false });
        }
        // iOS only allows the motion prompt from a tap. A returning visitor whose location was already
        // allowed never sees the first card's tap, so the same card offers the one tap that enables 3D.
        if (compassPermissionCanBeRequested() && state.compassPermission !== "granted") showMotionPrompt();
        // Boot runs the first-fix motion setup itself, so the watch's first callback must skip it.
        watchFirstFixMotionSetupDone = true;

        // The map is already visible at High Beach. Fly to the real origin on a longer, gently
        // zoomed-out arc so the camera has time to establish the journey instead of jolting
        // through a one-pass fit from the stand-in to the GPS position.
        // The fallback reveal may still have its short camera ease in flight: revealMapCenteredOnUser
        // deliberately starts it without awaiting the animation so the progress strip and the
        // map can appear together. Retargeting an existing tween is blocked by the navigation-fit
        // guard, which otherwise leaves the camera at the High Beach framing even though the GPS
        // fix and the location dot have moved. The fallback view is already painted, so it is safe
        // to hand the camera to the real-location fly-to now. A walk holds its own frame and has no
        // fly-to, so its move to the route is left to finish.
        if (!cameraHeldOffReader()) stopViewportAnimation();
        // A map the entrance is still holding back has not been seen: it goes straight to the reader, no fly-to.
        const unseen = typeof entranceMapHolding === "function" && entranceMapHolding();
        // The drawn origin is frozen until the next frame and still High Beach: fitted against it, the camera would stay there.
        if (unseen) nearbyRenderOriginPointNow();
        // The Community screen has no map target for the selection fit, so it takes the overview fit,
        // which frames the user's own marks when they are away from the forest.
        if (state.selected && !communityScreenOpen() && !ringAloneScreenOpen()) {
          ensureUserAndSelectionVisible({
            animate: !unseen,
            cinematic: !unseen,
            // A map the reader has moved while waiting is theirs: the route is drawn on it where it is.
            force: !manualCameraOverrideActive() && !state.freePan,
            durationMs: FIRST_LOCATION_FLY_TO_ANIMATION_MS,
          });
        } else {
          ensureOverviewTargetsVisible({
            animate: !unseen,
            cinematic: !unseen,
            force: true,
            // A new origin takes its own fit: a stand-in drawn a moment ago is within the zoom's settle band.
            exact: true,
            durationMs: FIRST_LOCATION_FLY_TO_ANIMATION_MS,
          });
        }
        if (unseen) {
          cueEntranceMap();
          entranceMapRelease();
          draw();
        }
        requestDraw();
      } else if (locResult.code === 1) {
        // The system dialog was just refused: that is this person's answer, so it is remembered
        // and not followed by an in-app card asking the same thing again.
        setLoadStep("location", "error");
        rememberLocationChoice("declined");
        refitNearbyOwedAfterLocationRequest();
      } else {
        // Timed out or no fix. The fallback reveal already happened, so only mark the step and
        // offer the non-blocking invite as a retry.
        setLoadStep("location", "error");
        // Permission was not refused, so a slow cold fix (canopy, first GPS lock) must not leave the
        // reader waiting for a tap: the live watch keeps retrying on its own and applies the first fix.
        ensureLocationWatch();
        refitNearbyOwedAfterLocationRequest();
        if (!locationAlreadyAsked) offerLocationInvite();
      }
    } else {
      // No geolocation support, nothing to request without a cold prompt, a first-time user
      // skipped the card, or the landing-page card is asking (locationAlreadyAsked).
      setStatus("Offline map data loaded.");
      // The strip's location step settles the same way a refused request settles it, unless a
      // tap on the landing card has already started a request of its own.
      if (!locationRequestPending && !hasRealLocation()) setLoadStep("location", "error");
      await revealNoRealLocation({ locationAlreadyAsked, locationBlocked });
      if (_landingStaticListEmpty) releaseNearbySkeleton();
    }
    // No fix to wait for any more (refused, failed or never asked): the entrance's map part plays where the map is.
    if (typeof entranceMapRelease === "function") entranceMapRelease();
    // Position is settled (a fix, a refusal or no request). The places decide which rows exist, so the hold waits for
    // them; the nearest trees arrive in chunks that reorder the list, so they get a short bound after that.
    // The 8 s hold bound (NEARBY_SKELETON_MAX_MS) is the backstop.
    Promise.resolve(mapData.placesPromise).catch(() => {})
      .then(() => Promise.race([
        Promise.resolve(mapData.treePromise).catch(() => {}),
        new Promise((resolve) => setTimeout(resolve, NEARBY_SKELETON_TREE_WAIT_MS)),
      ]))
      .then(() => releaseNearbySkeleton());
    // The map is up. With no real fix (declined, pending, unanswered) the fix branch above never offered
    // 3D; do it now unless a first-run or invite card holds the slot (it offers 3D when it leaves).
    // The native app's one-time sign-in card has first call on a free slot, then the 3D offer.
    const offerMotion = () => { if (compassPermissionCanBeRequested() && state.compassPermission !== "granted") showMotionPrompt(); };
    if (typeof nativeSigninCardOffer === "function") nativeSigninCardOffer(offerMotion); else offerMotion();

    // Everything above was served from the service worker's caches on a return visit, which
    // is what makes the reload instant — but also means nothing here ever noticed newer data
    // upstream. Now that the map is interactive, ask the worker to revalidate its cached
    // datasets in the background (syncData in sw.js); anything that actually changed is
    // picked up on the next load, and Settings says so.
    requestBackgroundDataSync();
    // The native app's counterpart: changed datasets are fetched from the website for the next launch.
    if (Native.data) Native.data.checkForUpdates();
  } catch (error) {
    console.error(error);
    hideWithFade(els.loadingOverlay);
    endNearbyHold();
    restoreLandingBlurb();
    // A landing page already carries real, working server-rendered content: a failed boot must not
    // replace it with an error (progressive enhancement). Only an otherwise empty panel gets the message.
    const hasServerRenderedContent = _serverRenderedNearbyList || _staticNearbyIndex || Boolean(findLandingSlug());
    if (els.inspectorBody && !hasServerRenderedContent) {
      markBootFailureShown();
      // The Home Screen and native apps have no browser reload, so the message carries its own.
      els.inspectorBody.innerHTML = `<div class="town-notice" role="alert" data-boot-failed><p>Couldn't load the map. Check your connection and reload the page.</p><button class="button button-small" type="button" data-boot-reload>Reload</button></div>`;
      els.inspectorBody.querySelector("[data-boot-reload]").addEventListener("click", () => window.location.reload());
    }
    setStatus("Couldn't load the map. Check your connection and reload the page.");
  } finally {
    // Boot is over: from here a screen change is the user navigating, and writes a history
    // entry. Until now every one of them was the launch URL being honoured (see
    // routerBooting), which must not bury the entry the user arrived on.
    settleLaunchUrlAfterBoot(restoredLastPlace);
    routerBootFinished();
    // Links from outside (Siri, Shortcuts, Spotlight) wait until here: the screen they ask for replaces the launch one.
    if (Native.openLinks) Native.openLinks.subscribe((path) => {
      // A cold launch starts on bare Nearby, so its first-load entrance must not play over the linked screen.
      if (typeof entranceFinish === "function") entranceFinish();
      handleOpenPath(path);
    });
    scheduleNativeIndex();
    prepareNavScreensWhenIdle();
  }
}

// Gets the costly, state-independent-until-it-changes work behind the bottom nav's screens done while the app is
// idle, so a tap on Search or Settings only shows the screen. Each step is a cache that checks its own inputs when
// read (ensureSearchIndex, settingsFloorMinutes), so a screen opened later still shows current values.
// One run at a time. A call that arrives mid-run (a dataset finished after the first pass began) asks for one more
// pass when the queue drains; the passes are cheap when nothing changed, since each step only re-reads its cache.
// Builds the Walks page's cards ahead of the tap (the card markup is memoised per walk, and the map backdrops behind each are
// projected once) and warms the shared small icons. A walk's own badge is loaded only when a real card shows it, never while
// preparing off-screen markup (the service worker caches it on first use). The warmed shared images are held until the next pass.
let _warmedWalkImages = [];
// The cards are built a few at a time, each slice its own idle step (a step may return the next one to run), so the warm-up
// never holds the main thread for the whole page's worth of map backdrops while the reader is part-way through a move.
const WARM_WALKS_SLICE_MS = 8;
function warmWalksPage() {
  if (typeof walksEnabled !== "function" || !walksEnabled() || typeof loadedWalks !== "function") return;
  const walks = loadedWalks();
  if (!walks || !walks.length || typeof document === "undefined") return;
  const pending = walks.filter((walk) => !isStartOnlyWalk(walk));
  const warmSlice = () => {
    const started = performance.now();
    while (pending.length) {
      walkCardTileHtml(pending.shift());
      if (performance.now() - started >= WARM_WALKS_SLICE_MS) break;
    }
    return pending.length ? warmSlice : warmWalkImages;
  };
  return warmSlice;
}
function warmWalkImages() {
  const walks = loadedWalks();
  if (!walks || !walks.length) return;
  const template = document.createElement("template");
  template.innerHTML = walksPageGroupsHtml(walks);
  const images = [];
  template.content.querySelectorAll("img").forEach((img) => {
    const src = img.getAttribute("src");
    if (!src || src.includes("/walk-badges/")) return;
    const warm = new Image();
    if (img.getAttribute("sizes")) warm.sizes = img.getAttribute("sizes");
    if (img.getAttribute("srcset")) warm.srcset = img.getAttribute("srcset");
    warm.src = src;
    if (typeof warm.decode === "function") warm.decode().catch(() => {});
    images.push(warm);
  });
  _warmedWalkImages = images;
}

let _navScreensPrepareQueued = false;
let _navScreensPrepareRerun = false;
function prepareNavScreensWhenIdle() {
  if (_navScreensPrepareQueued) { _navScreensPrepareRerun = true; return; }
  _navScreensPrepareQueued = true;
  const idle = typeof requestIdleCallback === "function" ? (fn) => requestIdleCallback(fn, { timeout: 2000 }) : (fn) => setTimeout(fn, 200);
  const steps = [
    () => { if (state.dataLoaded) { ensureSearchIndex(); document.documentElement.dataset.searchIndexReady = "true"; } },
    () => { if (state.dataLoaded) settingsFloorMinutes(); },
    () => (state.dataLoaded ? warmWalksPage() : undefined),
  ];
  let deferrals = 0;
  const next = () => {
    const step = steps.shift();
    if (!step) {
      _navScreensPrepareQueued = false;
      if (_navScreensPrepareRerun) { _navScreensPrepareRerun = false; prepareNavScreensWhenIdle(); }
      return;
    }
    // Not while something is moving: the step waits for the move to end rather than costing it a frame.
    // After a few deferrals it runs anyway, so a long finite animation cannot hold warm-up back for good.
    if (deferrals < 5 && typeof document !== "undefined" && typeof document.getAnimations === "function"
      && document.getAnimations().some((a) => a.playState === "running" && a.effect && a.effect.getComputedTiming().iterations !== Infinity)) {
      deferrals += 1;
      steps.unshift(step);
      idle(next);
      return;
    }
    deferrals = 0;
    try { const more = step(); if (typeof more === "function") steps.unshift(more); } catch (error) { console.error(error); }
    idle(next);
  };
  idle(next);
}

// --- Camera-facing GPS smoothing -------------------------------------------------------
//
// watchPosition delivers a fix about once a second, and under tree cover consecutive fixes
// wander several metres either side of where you actually are. state.userLocation.point is
// the camera's anchor, the scale fit's origin and the 3D pivot all at once (see
// cameraOriginPoint), so every one of those fixes used to move the whole map at once:
// measured walking toward a destination ~80m away, the map lurched 15.8px on average and
// 26.2px at worst on each fix, then sat perfectly still for the fifteen frames until the
// next one. That once-a-second twitch is the rest of the "lots of reframing" report.
//
// Two things are wrong with a raw fix and they need different treatment:
//
//   - the wander itself, which is noise around the truth -> a low-pass filter, below,
//     weighted by the accuracy the fix reports so a good fix is trusted more than a bad one;
//   - the once-a-second delivery, which would make even a perfectly filtered position
//     arrive as a step.
//
// One mechanism answers both: advanceLocationGlide() eases the position toward the newest
// raw fix every frame, with a time constant taken from that fix's reported accuracy. While
// fixes keep arriving each new one moves the target before the last has been reached, so
// the wander averages out; when they stop, it converges on the fix rather than resting
// short of it. Filtering per fix instead would only have made the steps smaller, and would
// have left the position permanently behind the last thing the device told us.
//
// This lives in the two GPS ingestion paths deliberately, not in a getter: everything that
// assigns state.userLocation directly -- the whole unit suite, and the e2e specs that place
// the walker somewhere -- keeps working exactly as before, because no glide is ever created
// for a position the browser did not deliver.
const LOCATION_SMOOTHING_MIN_TAU_S = 0.3;
const LOCATION_SMOOTHING_MAX_TAU_S = 2.5;
// Reported accuracy in metres divided by this gives the filter's time constant, so a 5m fix
// is followed almost as given (0.5s) while a 25m one is leaned on much harder (2.5s).
const LOCATION_SMOOTHING_ACCURACY_DIVISOR = 10;
// Past this, the fix is not wander. A first fix after a gap, coming out of a tunnel, or a
// genuine teleport should land at once rather than crawl there over seconds. This is the floor
// for a good fix; a fix is only as sure as its reported accuracy, so walkingSnapMetres() scales
// the threshold up for a poor one (see there).
const LOCATION_SMOOTHING_SNAP_METRES = 30;
// A fix can be out by roughly its reported accuracy, and the wander across a few fixes is of
// that order: a 20-30m fix routinely lands 30m or more from where the walker stands. A step is
// only a real move once it is this many times the fix's accuracy, and never beyond the cap.
const LOCATION_SNAP_ACCURACY_MULTIPLE = 4;
const LOCATION_SNAP_MAX_METRES = 150;
// The accuracy scaling is for wander between consecutive fixes. A fix that comes after a longer gap
// (a tunnel, a dead signal) is the first fix back and keeps the plain LOCATION_SMOOTHING_SNAP_METRES.
const LOCATION_WANDER_GAP_MS = 3000;
// Smoothing is for walking-pace wander. Travelling faster than this -- a bike, a bus, a train --
// the wander is nothing against the motion, and easing toward each fix trails the real position
// by speed x time constant. So above it the position is carried between fixes along the track
// the recent fixes describe instead (see ingestLocationFix), which keeps it moving every frame
// rather than stepping once a second.
const LOCATION_FAST_TRAVEL_MPS = 5;
// Consecutive fixes cannot tell travel from wander (two fixes 12m apart a second apart is
// ordinary wander under trees), so without the device's own speed reading the speed is judged
// over at least this long, where the wander averages out and real travel does not.
const LOCATION_SPEED_BASELINE_MIN_MS = 8000;
const LOCATION_SPEED_HISTORY_MS = 15000;
// Travel is carried between fixes, not stepped to (see ingestLocationFix). The track is a
// straight line fitted through the fixes of the last LOCATION_TRACK_WINDOW_MS: GPS wander is
// independent from fix to fix, so across a window it averages out, where any two fixes (a
// chord) carry their own noise into the direction and speed of travel.
const LOCATION_TRACK_WINDOW_MS = 15000;
const LOCATION_TRACK_MIN_SPAN_MS = 3000;
// How far past its last fix the travelling position is carried along the track. With no new
// fix after this (a tunnel, a dead signal) it stops, rather than running on down the track.
const LOCATION_DRIFT_MAX_MS = 2000;
// Walking-pace snapping is tuned for wander, and a train covers 15-30m between one fix and the
// next. A travelling gap this long means fixes were lost, so the position lands on the new fix.
const LOCATION_FAST_SNAP_METRES = 150;
// A phone sitting still can flip between two fixed positions (see isEchoFix, js/location-smoothing.js).
// A jump of at least this far that is undone within the window marks the far position as an echo;
// "near" a position is within LOCATION_ECHO_NEAR_METRES, and an echo that holds this long is a real move.
const LOCATION_ECHO_JUMP_METRES = 15;
const LOCATION_ECHO_NEAR_METRES = 10;
const LOCATION_ECHO_WINDOW_MS = 5000;
const LOCATION_ECHO_CONFIRM_MS = 1500;
// How close counts as arrived, in projected units -- comfortably sub-metre, so the ease
// lands on the fix rather than crawling at it forever.
const LOCATION_GLIDE_EPSILON = 1e-7;
const REFIT_UNCHANGED_CENTRE_EPSILON_PX = 1; // css px: a refit whose centre lands within this of where it is does not glide.
// Close enough to the fix for the Nearby list's distances and arrows to be drawn for it: about two metres, reached
// in a few seconds instead of the eight or so the ease needs to land to a centimetre. The list is refreshed once then.
const LOCATION_GLIDE_LIST_SETTLE = 2e-5;

function applyLocationFix(position, { preserveSelection = false } = {}) {
  const { latitude, longitude, accuracy, speed } = position.coords;
  const enteringTilt = !hasRealLocation();
  const previousPoint = state.userLocation && state.userLocation.point;
  const lastAccepted = state.rawUserLocation;
  state.userLocation = ingestLocationFix(latitude, longitude, accuracy, performance.now(), speed, position.standIn);
  // An echo fix (ignored) drives nothing: the reader is still where the last accepted fix put them.
  if (lastAccepted && state.rawUserLocation === lastAccepted) {
    return { latitude: lastAccepted.latitude, longitude: lastAccepted.longitude, previousPoint, ignored: true };
  }
  tickOpenWalkCheckpoints(latitude, longitude);
  if (enteringTilt) {
    // The walks Siri offers are nearest first once there is a fix.
    if (typeof scheduleNativeIndex === "function") scheduleNativeIndex();
    // Orientation can settle while location permission/the first fix is pending. The
    // visible map was flat then: ease from that view, retaining the latest sensor target.
    state.tiltBetaSmoothed = 0;
    state.tiltBetaVelocity = 0;
    state.headingUpScaleFitBeta = null;
    startCompassSmoothing();
  }
  // The places Siri hears by name follow the reader.
  if (typeof nativeIndexMoved === "function") nativeIndexMoved(latitude, longitude);
  refreshWalkReachZone();
  const point = state.userLocation.point;
  state.userInMapArea = pointOnMap(point);
  const nearestTrees = nearestTreesTo(latitude, longitude, state.nearestItemsCount);
  state.nearestTree = nearestTrees.length > 0 ? nearestTrees[0] : null;
  state.nearestCow = nearestCowTo(latitude, longitude);
  state.nearestPub = nearestPlaceByFilter(latitude, longitude, (place) => isPubCategory(place));
  state.nearestRestaurant = nearestPlaceByFilter(latitude, longitude, (place) => isRestaurantCategory(place));
  state.nearestLandmark = nearestPlaceByFilter(latitude, longitude, (place) => !isPubCategory(place) && !isRestaurantCategory(place) && !isCafeCategory(place) && !isShopCategory(place) && !isTransportCategory(place));
  state.nearestPlace = nearestPlacesTo(latitude, longitude, 1)[0] || null;
  if (typeof adventureMaybeShow === "function") window.setTimeout(adventureMaybeShow, 250);
  // A cold load of /community has already opened its screen (boot); a fix must not wipe it. Nor
  // must Settings or Feedback: their own location actions answer in place, on the screen that
  // asked. An open walk stays too: a fix at a stop is how I'm here appears.
  // A selected destination can also opt in to staying open while a real fix replaces the
  // High Beach stand-in, so the route can be drawn from the newly shared position.
  if (!preserveSelection && !communityScreenOpen()
      && !["settings", "report", "walk"].includes(state.selected?.type)) {
    state.selected = null;
    clearSelectionClusterRecord();
  }
  if (typeof communityNudgeCheck === "function") setTimeout(communityNudgeCheck, 0);
  if (typeof maybePrefetchTownTrees === "function") setTimeout(maybePrefetchTownTrees, 0);
  if (typeof refreshExactTagSearchOnFix === "function") refreshExactTagSearchOnFix();
  return { latitude, longitude, previousPoint };
}

// Stands in for a real fix (see revealNoRealLocation) by running DEFAULT_LOCATION through the
// exact same pipeline applyLocationFix uses -- nearest-tree/cow/pub/etc, state.userInMapArea --
// so the Nearby list, distances and walking-radius ring all work immediately. isDefault is the
// one thing that pipeline never sets on its own, and is what hasRealLocation() (js/nav.js) reads
// to tell this apart from an actual GPS fix.
function applyDefaultLocation() {
  applyLocationFix({ coords: { latitude: DEFAULT_LOCATION.latitude, longitude: DEFAULT_LOCATION.longitude, accuracy: null }, standIn: true });
  state.userLocation.isDefault = true;
  if (state.walkingDistanceMinutes === DEFAULT_WALKING_DISTANCE_MINUTES) {
    state.walkingDistanceMinutes = DEFAULT_LOCATION_WALKING_DISTANCE_MINUTES;
  }
}


// Companion to allEntriesForActiveFilters' no-location list in overviewNearestHtml: without an
// origin, boot's default framing (fitToBounds, called earlier) is the whole forest boundary --
// correct in general, but not "zoomed out to this category" for a /nearby/<slug> page or a
// deliberate single-filter choice. Fits the camera to every matching pin instead, so the map
// actually shows the category (or categories) rather than an origin-less default. Returns
// false (doing nothing) when activeFiltersShowFullListWithoutLocation() says this isn't one of
// those cases, nothing matches, or a specific item is already selected (e.g. from a deep-link
// hash) whose own framing should not be overridden.
function fitMapToSingleFilterIfNoLocation(options = {}) {
  if (state.userLocation || state.selected || !activeFiltersShowFullListWithoutLocation()) return false;
  const points = allEntriesForActiveFilters()
    .filter((entry) => Number.isFinite(entry.item.latitude) && Number.isFinite(entry.item.longitude))
    .map((entry) => projectLonLat(entry.item.longitude, entry.item.latitude));
  if (!points.length) return false;
  fitToPoints(points, false, options);
  return true;
}

function withBootLocationTimeout(locationPromise) {
  return Promise.race([
    locationPromise,
    new Promise((resolve) => setTimeout(() => resolve({ ok: false }), BOOT_LOCATION_TIMEOUT_MS)),
  ]);
}

// The browser's own 15 s request timeout plus slack. Past it an unanswered request is given up on.
const LOCATION_REQUEST_ABANDON_MS = 20000;
// Gives up the location request in flight, if any (see locateUser).
let abandonPendingLocationRequest = null;

function locateUser({ initial, preserveSelection = false, onFix = null }) {
  if (!Native.geolocation) {
    setStatus("This browser does not support location access.");
    return;
  }

  // Nearby never stops showing content while a request runs. Without a real fix the list shows the High Beach default
  // (the same one a refusal leaves), and one line above it says the request is pending (js/inspector.js
  // nearbyLocatingLineHtml). The fix re-sorts the list in place; a refusal or giving up removes the line.
  // The reader's own request ends any boot hold: the fix that answers it must draw the list at once.
  if (!initial) endNearbyHold();
  const showsLocatingLine = !initial && isOverviewScreenActive() && !hasRealLocation();
  if (showsLocatingLine) {
    if (!state.userLocation) applyDefaultLocation();
    showNearbyLocatingState();
  }
  setStatus(initial ? "Finding your location..." : "Getting your location...");
  // iOS only runs the compass prompt from a real tap, and the geolocation callback is not one, so ask
  // from this tap before the fix arrives. Non-iOS needs no gesture and is handled in the callback.
  if (!initial && compassPermissionCanBeRequested()) requestCompassPermissionIfNeeded({ fromGesture: true });
  setLocationRequestPending(true);
  if (showsLocatingLine) selectOverview();
  // A request nothing answers (an undecided permission starts the browser's own timeout only once decided, and a page
  // restored from the back/forward cache has lost it) must not leave the "requesting" state on screen for ever.
  // It settles through the refusal path below, without the refusal's memory or message. A late answer still applies.
  let settled = false;
  let abandonTimer = null;
  const abandon = () => {
    // A newer request has replaced this one: its placeholder, pending flag and status are not ours to clear.
    if (settled || abandonPendingLocationRequest !== abandon) return;
    settled = true;
    clearTimeout(abandonTimer);
    if (abandonPendingLocationRequest === abandon) abandonPendingLocationRequest = null;
    setLocationRequestPending(false);
    settleNearbyLocatingLine();
    syncSettingsLocationRow();
    setStatus(initial ? "Location was not available yet." : "Location access was not available.");
  };
  if (abandonPendingLocationRequest) abandonPendingLocationRequest.cancelTimer();
  abandon.cancelTimer = () => clearTimeout(abandonTimer);
  abandonPendingLocationRequest = abandon;
  // Replaced by a newer request (not merely given up on: a late fix after giving up still applies).
  const superseded = () => !settled && abandonPendingLocationRequest !== abandon;
  abandonTimer = setTimeout(abandon, LOCATION_REQUEST_ABANDON_MS);
  Native.geolocation.getCurrentPosition(
    (position) => {
      // A newer request has replaced this one and will answer for itself.
      if (superseded()) return;
      settled = true;
      clearTimeout(abandonTimer);
      if (abandonPendingLocationRequest === abandon) abandonPendingLocationRequest = null;
      setLocationRequestPending(false);
      clearNearbyLocatingLine();
      // Whatever is open now stays open, including a find picked while the request was out.
      const shouldPreserveSelection = preserveSelection && Boolean(state.selected && state.selected.item);
      const { latitude, longitude, previousPoint } = applyLocationFix(position, {
        preserveSelection: Boolean(shouldPreserveSelection),
      });
      ensureLocationWatch();
      setLoadStep("location", "done");
      syncSettingsLocationRow();
      if (!compassPermissionCanBeRequested()) {
        // Non-iOS: no user gesture required; auto-grant if not already set.
        requestCompassPermissionIfNeeded({ fromGesture: false });
      }

      const recentred = updateFarFromForest(latitude, longitude, previousPoint);
      onFix?.();

      if (isOverviewScreenActive()) selectOverview();
      else if (shouldPreserveSelection) updateSelectedDetailFields();
      // While a town is being chosen the sheet and the forest stay as they are; only the towns' own frame is refitted.
      if (state.townChoosing) {
        ensureOverviewTargetsVisible({ animate: true, durationMs: OVERVIEW_REFIT_ANIMATION_MS });
      } else if (recentred) {
        // The flip has just recentred the camera on the place: a second fit would fight that move.
        if (!previousPoint && !state.panelFolded) setInspectorMinimized(false);
      } else if (!previousPoint) {
        if (!state.panelFolded) setInspectorMinimized(false);
        if (shouldPreserveSelection) {
          ensureUserAndSelectionVisible({ animate: true, force: true, assumeInspectorOpen: true, durationMs: 1000 });
        } else {
          ensureOverviewTargetsVisible({ animate: true, durationMs: 1000 });
        }
      } else {
        if (shouldPreserveSelection) {
          ensureUserAndSelectionVisible({ animate: true, force: true, assumeInspectorOpen: true, durationMs: OVERVIEW_REFIT_ANIMATION_MS });
        } else {
          ensureOverviewTargetsVisible({ animate: true, durationMs: OVERVIEW_REFIT_ANIMATION_MS });
        }
      }
      refitFramesIfOff();
      if (!initial) {
        const nearestTreeText = state.nearestTree
          ? formatDistance(state.nearestTree.metres)
          : "Not recorded";
        const nearestPlaceText = state.nearestPlace
          ? ` Nearest place: ${placeTitle(state.nearestPlace.place)} (${formatDistance(state.nearestPlace.metres)}).`
          : "";
        setStatus(tooFarToWalk() ? "" : `Nearest tree: ${nearestTreeText} away.${nearestPlaceText}`);
      } else {
        setStatus("");
      }
      updateCompassOverlay();
      requestDraw();
    },
    (error) => {
      if (settled || superseded()) {
        // Given up on or replaced already, but a real refusal arriving late is still the reader's answer: remember it, say nothing.
        if (error && error.code === 1) rememberLocationChoice("declined");
        return;
      }
      settled = true;
      clearTimeout(abandonTimer);
      if (abandonPendingLocationRequest === abandon) abandonPendingLocationRequest = null;
      setLocationRequestPending(false);
      // The default list is already on screen: only the "finding your location" line goes.
      settleNearbyLocatingLine();
      const denied = error && error.code === 1;
      // Refused at the system dialog: remembered, so nothing asks again unprompted.
      if (denied) rememberLocationChoice("declined");
      syncSettingsLocationRow();
      setStatus(initial
        ? (denied
          ? "Location access was denied. You can allow it in your browser settings."
          : "Location was not available yet.")
        : error.message || "Location access was not available.");
      if (!initial) explainRefusedLocationRequest({ denied });
    },
    { enableHighAccuracy: true, timeout: 15000, maximumAge: 30000 }
  );
}

// Removes the inline locating line once its request has ended without a fix, and redraws the list without it.
function settleNearbyLocatingLine() {
  const wasOn = _nearbyLocatingLineOn;
  clearNearbyLocatingLine();
  if (wasOn && !hasRealLocation() && isOverviewScreenActive()) selectOverview();
}

// The two ways out of the Nearby list's "still looking" line (nearbyLocatingLineHtml, js/inspector.js).
// "Try again" replaces the request in flight with a new one (locateUser supersedes it), so the line restarts at
// "Finding your location..." above the same list.
function retryNearbyLocation() {
  endNearbyHold();
  if (typeof betaTreeWishRestart === "function") betaTreeWishRestart();
  locateUser({ initial: false, preserveSelection: true });
  focusNearbyBodyAfterAction();
}

// The button that was pressed is gone once the state is redrawn, which would drop focus to the page. Put it on the first
// place link, or on the locating line when there is no list yet. preventScroll keeps the map and the sheet where they are.
function focusNearbyBodyAfterAction() {
  const body = els.inspectorBody;
  if (!body) return;
  const target = body.querySelector(".nearby-locating-inline") || body.querySelector(".nearest-item");
  if (target) target.focus({ preventScroll: true });
}

// "Continue without location" gives up now and shows the High Beach list. A late fix still applies.
function continueWithoutLocation() {
  if (typeof betaTreeWishDrop === "function") betaTreeWishDrop();
  const wasHolding = nearbySkeletonHolding();
  endNearbyHold();
  if (abandonPendingLocationRequest) abandonPendingLocationRequest();
  else setLocationRequestPending(false);
  if (wasHolding && !state.userLocation) applyDefaultLocation();
  settleNearbyLocatingLine();
  focusNearbyBodyAfterAction();
  // Through the loading-status path, so it lands after the heading announcement that the screen change triggers.
  announceLoadingStatus("Showing places near High Beach.", "*");
}

// Metres from the forest boundary, or null while the outline has not loaded.
function distanceToForestMetres(latitude, longitude) {
  const features = forestOutlineFeatures();
  return features ? getMinDistanceToForest(latitude, longitude, { data: { features } }) : null;
}

// The last full measurement against the outline: where it was taken, how far it came out, and the data measured.
let forestMeasurement = null;
// The measure (distanceToLineSegment picks its nearest point in degrees) can change up to 1.12 times as fast as the
// ground distance moved, so a reused measurement is given this much room.
const FOREST_MEASUREMENT_DRIFT = 1.25;

// A failed download lands as an empty layer (js/loader.js): that is no outline, not one that is infinitely far away.
function forestOutlineFeatures() {
  const forestLayer = state.layers.find(layer => layer.key === "forest");
  const features = forestLayer?.data?.features;
  return features?.length ? features : null;
}

// Whether a point is more than `metres` from the forest boundary, or null while the outline has not loaded. Measuring
// every segment on every GPS fix costs tens of milliseconds on a phone, and a point m metres from the last one measured
// (at d) is within [d - m, d + m]: the outline is measured again only when that range straddles the limit.
function isBeyondForestDistance(latitude, longitude, metres) {
  const features = forestOutlineFeatures();
  if (!features) return null;
  if (forestMeasurement && forestMeasurement.features === features) {
    const moved = distanceMetres(forestMeasurement.latitude, forestMeasurement.longitude, latitude, longitude)
      * FOREST_MEASUREMENT_DRIFT;
    if (forestMeasurement.metres - moved > metres) return true;
    if (forestMeasurement.metres + moved <= metres) return false;
  }
  const measured = distanceToForestMetres(latitude, longitude);
  forestMeasurement = { features, latitude, longitude, metres: measured };
  return measured > metres;
}

// Keeps state.farFromForest in step with a real fix (and re-run when the outline lands). When it
// flips, the Nearby screen swaps between its list and the too-far state, the camera is framed again
// and the compass/route aids switch on/off.
// Returns true when it recentred the camera on the selected place, so the caller makes no camera move of its own.
function updateFarFromForest(latitude, longitude, previousPoint = null) {
  const far = isFarFromForestFix(latitude, longitude);
  // The on-map flag decides directions and the compass turn, so it is refreshed here too (the outline and the
  // map bounds can land after the fix). The camera recentres when either flag flips.
  state.userInMapArea = visitorOnMap();
  const guiding = canGuideToPlaces();
  // The first real fix is the starting point, not a flip: its caller frames the camera once itself.
  const guidingSeenBefore = state.guidingSeen !== null && state.guidingSeen !== undefined;
  const guidingChanged = guidingSeenBefore && guiding !== Boolean(state.guidingSeen);
  if (guidingSeenBefore || hasRealLocation()) state.guidingSeen = guiding;
  if (far === state.farFromForest && !guidingChanged) return false;
  // A place is picked: the flip changes what the camera pivots on (High Beach stand-in or the real fix) and how
  // the place is framed (centred north-up or walk-fit heading-up). Capture the drawn pivot before the flag changes so
  // the basis eases, then recentre on the place with the camera move a pick makes (zoomToSelection), as one move.
  const recentre = Boolean(state.selected && selectedCompassTarget());
  if (recentre) {
    startCameraOriginTransition();
    // Leaving the map: the fix has already replaced state.userLocation, so the pivot just captured is the new
    // fix, not the one the map was drawn on. Slide from where it was (a teleport lands raw, thousands of pixels away).
    if (((guidingChanged && !guiding) || (far && !state.farFromForest)) && previousPoint && state.cameraOriginTransition) {
      state.cameraOriginTransition.fromX = previousPoint.x;
      state.cameraOriginTransition.fromY = previousPoint.y;
    }
  }
  const farChanged = far !== state.farFromForest;
  state.farFromForest = far;
  if (recentre) zoomToSelection();
  if (isOverviewScreenActive()) {
    selectOverview();
    // The too-far state and the list frame different ground, so a change of side frames the map again.
    if (farChanged && !recentre && guidingSeenBefore) ensureOverviewTargetsVisible({ animate: !prefersReducedMotion(), force: true });
  }
  updateCompassOverlay();
  requestDraw();
  return recentre;
}

// The forest towns are part of the app's ground: their pages list its places and cattle graze inside them, some
// further than the walking limit from any forest land, so a visitor inside a town's border is never far.
function pointInForestTown(latitude, longitude) {
  return Boolean(townForPoint(loadedTowns() || [], longitude, latitude));
}

// True while the towns are still on their way and this fix could yet turn out to be inside one.
function farVerdictAwaitsTowns() {
  if (loadedTowns() || townsLoadFailed() || !hasRealLocation()) return false;
  const { latitude, longitude } = state.userLocation;
  return distanceMetres(DEFAULT_LOCATION.latitude, DEFAULT_LOCATION.longitude, latitude, longitude)
    <= FOREST_OUTLINE_REACH_FROM_HIGH_BEACH_METRES + FAR_FROM_FOREST_METRES;
}

// The towns have arrived, or are not coming: judge the fix again, and frame the forest if the reader is far from it.
function settleFarFromForestForTowns() {
  if (!hasRealLocation()) return;
  updateFarFromForest(state.userLocation.latitude, state.userLocation.longitude);
  if (nearbyTooFar() && isOverviewScreenActive()) ensureOverviewTargetsVisible({ force: true });
}

// Whether a real fix is far from the forest. Exact once the outline has loaded. Before that, a fix
// beyond the outline's furthest reach plus the walking limit is already far: otherwise the camera
// framed the raw fix (central London, say) until the outline arrived and then flew across to High
// Beach, and the map was blank for that whole stretch.
function isFarFromForestFix(latitude, longitude) {
  if (!hasRealLocation()) return false;
  const beyond = isBeyondForestDistance(latitude, longitude, FAR_FROM_FOREST_METRES);
  if (beyond != null) return beyond && !pointInForestTown(latitude, longitude);
  return distanceMetres(DEFAULT_LOCATION.latitude, DEFAULT_LOCATION.longitude, latitude, longitude)
    > FOREST_OUTLINE_REACH_FROM_HIGH_BEACH_METRES + FAR_FROM_FOREST_METRES;
}

function getMinDistanceToForest(userLat, userLon, forestLayer) {
  let minDistance = Infinity;
  const so = { metres: Infinity, flat: Infinity };
  
  for (const feature of forestLayer.data.features) {
    const geometry = feature.geometry;
    if (!geometry) continue;
    
    const polygons = geometry.type === "Polygon" 
      ? [geometry.coordinates] 
      : geometry.coordinates;
    
    for (const polygon of polygons) {
      // Check exterior ring
      if (polygon.length > 0) {
        const ring = polygon[0];
        minDistance = getMinDistanceToRing(userLat, userLon, ring, so);
      }
    }
  }
  
  return minDistance;
}

// On a sheet as flat as the ground near the reader, a distance comes out within a few per cent of the real one: only the parts of the outline that
// come this much nearer to being the nearest are measured in full. Every other one of its thousands costs next to nothing.
const RING_SURELY_FURTHER = 1.1;
// `so`: the nearest of the rings before this one, in metres and squared on that sheet.
function getMinDistanceToRing(userLat, userLon, ring, so = { metres: Infinity, flat: Infinity }) {
  const squash = Math.cos(userLat * Math.PI / 180);
  const far = RING_SURELY_FURTHER * RING_SURELY_FURTHER;
  const last = ring.length - 1;
  // From the last point to the first, too, which closes the ring.
  for (let i = 0; i <= last; i += 1) {
    const from = ring[i], to = ring[i === last ? 0 : i + 1];
    const lon1 = from[0], lat1 = from[1];
    const dx = to[0] - lon1, dy = to[1] - lat1;
    const long = dx * dx + dy * dy;
    // The point that distanceToLineSegment takes.
    const t = long ? Math.max(0, Math.min(1, ((userLon - lon1) * dx + (userLat - lat1) * dy) / long)) : 0;
    const wide = (lon1 + t * dx - userLon) * squash;
    const high = lat1 + t * dy - userLat;
    const flat = wide * wide + high * high;
    if (flat > so.flat * far) continue;
    so.flat = Math.min(so.flat, flat);
    so.metres = Math.min(so.metres, distanceToLineSegment(userLat, userLon, lat1, lon1, to[1], to[0]));
  }
  return so.metres;
}

function visibleCanvasRect() {
  if (state.canvasVisibleWidth > 0) {
    return { x: 0, y: 0, width: state.canvasVisibleWidth, height: state.canvasVisibleHeight };
  }
  // Fallback before first resizeCanvas() (early-boot only): read CSS layout dimensions.
  // The bitmap is only sized by resizeCanvas(), so this is the one place that can read the stage.
  const stageEl = els.mapStage || els.canvas;
  const dpr = cappedDevicePixelRatio();
  const r = stageEl.getBoundingClientRect();
  return { x: 0, y: 0, width: Math.max(1, Math.round(r.width * dpr)), height: Math.max(1, Math.round(r.height * dpr)) };
}

// Decides this frame's canvas resolution from whether the camera moved since the last frame. Called
// from draw() after prepareCanvasForDraw(), so the pose it reads is the one being painted. Movement
// is a change in scale, pan, 3D tilt or rotation above a small threshold, so sensor jitter on a
// phone held still does not count. A change of resolution resizes the canvas, which the frame
// about to be painted then uses. A timer schedules the restoring frame, since nothing else draws
// once the camera is still.
function syncCanvasMotionResolution() {
  const m = state.canvasMotion;
  const now = performance.now();
  const pose = { scale: state.viewport.scale, tx: state.viewport.tx, ty: state.viewport.ty,
    tilt: tiltRotateXDeg(), rotation: navigationMapRotationDegrees() };
  const prev = m.sig;
  m.sig = pose;
  if (prev && cameraPoseMoved(prev, pose)) {
    m.lastMotionAt = now;
    clearTimeout(m.stillTimer);
    m.stillTimer = setTimeout(() => { m.stillTimer = null; requestDraw(); }, MOTION_STILL_MS);
  }
  // The first-load entrance repaints the whole map every frame, so it gets the moving resolution too.
  const moving = now - m.lastMotionAt < MOTION_STILL_MS
    || (typeof entranceMapRunning === "function" && entranceMapRunning());
  if (moving !== m.capped) {
    m.capped = moving;
    m.scale = moving ? Math.min(1, MOTION_CANVAS_PIXEL_RATIO / Number(els.canvas.dataset.dpr || 1)) : 1;
    applyCanvasBitmapSize();
  }
}

function cameraPoseMoved(a, b) {
  return Math.abs(a.tx - b.tx) > 0.5 || Math.abs(a.ty - b.ty) > 0.5
    || Math.abs(a.scale - b.scale) > a.scale * 1e-4
    || Math.abs(a.tilt - b.tilt) > 0.1 || Math.abs(a.rotation - b.rotation) > 0.1;
}

// The per-frame start of the inspector footprint cache. A live zoom or radius gesture (zoomGestureLive, js/nav.js) keeps it
// across frames: the sheet and the nav bar cannot move under the reader's fingers, and re-reading their boxes each frame
// came straight after the frame's own style writes, so every pinch frame paid a forced layout (about two per frame).
// beginZoomGesture drops it once, as the gesture starts, so the held footprint is one read at that moment.
function dropFrameOverlapRect() {
  if (typeof zoomGestureLive === "function" && zoomGestureLive()) return;
  _overlapRectCache = undefined;
}

function resizeCanvas() {
  _overlapRectCache = undefined;
  _gestureSettledOverlapRect = undefined;
  forgetAheadSafeTop();
  _noticeCardBottom = undefined;
  _panVisibleRectMemo = null;
  _tiltProjectionCache = undefined;
  _nearbyRenderOriginCache = undefined;
  const rect = (els.mapStage || els.canvas).getBoundingClientRect();
  const requestedDpr = cappedDevicePixelRatio();
  const rawWidth = Math.max(1, rect.width);
  const rawHeight = Math.max(1, rect.height);
  // The bitmap is exactly the visible stage: no heading-up overscan. Tilt never needed one (it
  // is projected per point, see tiltProjectOffsets). Overscan used to make the visible rect a
  // sub-rect of the bitmap, which left the viewport fit solved against the pre-resize origin
  // (alignHeadingUpNavigationViewport runs before this in the same frame) until the next fit, and
  // spent the label and path culls on the hidden margin.
  // Both caps (longest side and pixel count) lower the one effective DPR, which scales both axes together. Capping an
  // axis on its own would leave the other axis' CSS size larger than the stage, with everything framed in the overhang
  // cut off by the window. The effective DPR may drop below 1 on a very large viewport.
  const dpr = Math.min(requestedDpr, MAX_CANVAS_DIMENSION / rawWidth, MAX_CANVAS_DIMENSION / rawHeight,
    Math.sqrt(MAX_CANVAS_PIXEL_COUNT / (rawWidth * rawHeight)));
  // Capped sizes round down so the bitmap cannot exceed a budget by a rounded-up row or column.
  const toBitmap = dpr < requestedDpr ? Math.floor : Math.round;
  const bitmapWidth = Math.max(1, toBitmap(rawWidth * dpr));
  const bitmapHeight = Math.max(1, toBitmap(rawHeight * dpr));

  state.canvasInsetX = 0;
  state.canvasInsetY = 0;
  state.canvasVisibleWidth = bitmapWidth;
  state.canvasVisibleHeight = bitmapHeight;
  // The logical size (what every camera, cull and hit test works in) is the full-resolution stage.
  // Only the bitmap written by applyCanvasBitmapSize() may be smaller, while the camera moves.
  state.canvasLogicalWidth = bitmapWidth;
  state.canvasLogicalHeight = bitmapHeight;
  els.canvas.dataset.dpr = String(dpr);
  els.canvas.style.position = "absolute";
  els.canvas.style.left = "0px";
  els.canvas.style.top = "0px";
  els.canvas.style.width = `${bitmapWidth / dpr}px`;
  els.canvas.style.height = `${bitmapHeight / dpr}px`;
  if (els.overlayCanvas) {
    els.overlayCanvas.dataset.dpr = String(dpr);
    els.overlayCanvas.style.position = "absolute";
    els.overlayCanvas.style.left = "0px";
    els.overlayCanvas.style.top = "0px";
    els.overlayCanvas.style.width = `${bitmapWidth / dpr}px`;
    els.overlayCanvas.style.height = `${bitmapHeight / dpr}px`;
  }
  applyCanvasBitmapSize();
  // A window resize or rotation changes the visible map too: a settled free pan's scan is taken again for it.
  if (typeof rescanPanReachForVisibleRect === "function") rescanPanReachForVisibleRect();
}

// Writes the bitmap of both map canvases: the logical size scaled by the moving-camera factor. Every
// frame starts with that factor applied to its context (draw(), drawOverlay()), so drawing still happens
// in logical coordinates and only the pixel count changes. The browser stretches the bitmap over the
// unchanged CSS size.
function applyCanvasBitmapSize() {
  if (!state.canvasLogicalWidth) return;
  const k = state.canvasMotion.scale;
  const w = Math.max(1, Math.round(state.canvasLogicalWidth * k));
  const h = Math.max(1, Math.round(state.canvasLogicalHeight * k));
  els.canvas.width = w;
  els.canvas.height = h;
  if (els.overlayCanvas) {
    els.overlayCanvas.width = w;
    els.overlayCanvas.height = h;
  }
}

// Each dataset's own extent, worked out once. A dataset is replaced as a whole when it changes (state.trees and
// state.landmarks are new arrays on every change, a layer is a new object), never edited in place, so its identity is
// the cache key. Every dataset landing used to re-project every coordinate of every layer again.
// (var, created on first use: boot() calls calculateBounds before this line has run, which a let or const would reject.)
var datasetBoundsCache;
function emptyBounds() {
  return { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
}
function growBoundsToPoint(bounds, point) {
  if (point.x < bounds.minX) bounds.minX = point.x;
  if (point.y < bounds.minY) bounds.minY = point.y;
  if (point.x > bounds.maxX) bounds.maxX = point.x;
  if (point.y > bounds.maxY) bounds.maxY = point.y;
}
// `size` (an array's length) also has to match, so a point added to the same array still counts.
function cachedDatasetBounds(key, compute, size = 0) {
  if (!datasetBoundsCache) datasetBoundsCache = new WeakMap();
  let bounds = datasetBoundsCache.get(key);
  if (!bounds || bounds.size !== size) {
    bounds = emptyBounds();
    compute(bounds);
    bounds.size = size;
    datasetBoundsCache.set(key, bounds);
  }
  return bounds;
}

function calculateBounds() {
  const total = emptyBounds();
  const include = (bounds) => {
    if (bounds.minX < total.minX) total.minX = bounds.minX;
    if (bounds.minY < total.minY) total.minY = bounds.minY;
    if (bounds.maxX > total.maxX) total.maxX = bounds.maxX;
    if (bounds.maxY > total.maxY) total.maxY = bounds.maxY;
  };
  include(cachedDatasetBounds(state.trees, (bounds) => { for (const tree of state.trees) growBoundsToPoint(bounds, tree.point); }, state.trees.length));
  include(cachedDatasetBounds(state.landmarks, (bounds) => { for (const place of state.landmarks) growBoundsToPoint(bounds, place.point); }, state.landmarks.length));
  for (const layer of state.layers) {
    include(cachedDatasetBounds(layer, (bounds) => {
      forEachGeojsonCoordinate(layer.data, ([longitude, latitude]) => growBoundsToPoint(bounds, projectLonLat(longitude, latitude)));
    }));
  }
  if (total.minX === Infinity) {
    growBoundsToPoint(total, projectLonLat(-0.03, 51.55));
    growBoundsToPoint(total, projectLonLat(0.13, 51.73));
  }
  return total;
}

function fitToBounds(announce = true, options = {}) {
  if (!state.bounds) return;
  applyBoundsToViewport(state.bounds, options);
  state.baseFitScale = state.fitScale;
  requestDraw();
}

// The pitch eases to flat on the walks pages and the towns map (tiltFlatScreenActive) rather than snapping, so the map is still drawn
// tilted for a few frames; a fit made on such a screen is solved for the flat map it will settle on (tiltFlatFitting).
function fitToPoints(points, announce = true, options = {}) {
  if (!tiltFlatScreenActive()) return fitToPointsNow(points, announce, options);
  tiltFlatFitting = true;
  try { return fitToPointsNow(points, announce, options); } finally { tiltFlatFitting = false; }
}

function fitToPointsNow(points, announce = true, options = {}) {
  if (!points.length) return fitToBounds(announce);
  const bounds = points.reduce((next, point) => expandBounds(next, point), {
    minX: Infinity,
    minY: Infinity,
    maxX: -Infinity,
    maxY: -Infinity,
  });
  applyBoundsToViewport(bounds, options.lean ? { ...options, leanPoints: points } : options);
  if (announce) setStatus("Showing nearby trees and boundaries.");
  requestDraw();
}

function applyBoundsToViewport(bounds, options = {}) {
  let padding = (options.padding != null ? options.padding : DEFAULT_FIT_PADDING_PX) * pixelRatio();
  // Grow the bounds about their own centre before fitting. Used when the caller knows the
  // points it passed are an under-estimate of what will eventually be drawn -- see
  // ROUTE_UNKNOWN_FIT_SLACK -- so the fit leaves room rather than having to be corrected.
  if (options.boundsSlack > 1) {
    const centreX = (bounds.minX + bounds.maxX) / 2;
    const centreY = (bounds.minY + bounds.maxY) / 2;
    const halfWidth = ((bounds.maxX - bounds.minX) / 2) * options.boundsSlack;
    const halfHeight = ((bounds.maxY - bounds.minY) / 2) * options.boundsSlack;
    bounds = {
      minX: centreX - halfWidth,
      maxX: centreX + halfWidth,
      minY: centreY - halfHeight,
      maxY: centreY + halfHeight,
    };
  }
  const defaultRect = visibleCanvasRect();
  const focusRect = options.customFocusRect
    || (options.focusVisibleArea
      ? bestVisibleCanvasRect({ assumeInspectorOpen: Boolean(options.assumeInspectorOpen) })
      : defaultRect);
  const viewportWidth = Math.max(1, focusRect.width);
  const viewportHeight = Math.max(1, focusRect.height);
  // A strip of map (a tall sheet) has no room for the full padding, which would leave nothing to fit into and turn the
  // scale negative. Most of what is left goes above, where a pin stands over its point, clear of the status bar.
  padding = Math.min(padding, viewportWidth * 0.2);
  let padTop = padding;
  let padBottom = padding;
  if (padding * 2 > viewportHeight * 0.6) {
    const statusBar = Math.max(0, aheadSafeTopPx() * pixelRatio() - focusRect.y);
    const room = Math.max(0, viewportHeight - statusBar);
    padTop = statusBar + Math.min(padding, room * 0.55);
    padBottom = Math.min(padding, room * 0.15);
  } else if (options.topRoomPx > padTop) {
    padTop = options.topRoomPx;
  }
  // A bounding box for points that are all genuinely near-coincident in world space -- a mega
  // cluster's members, say, tight enough together that they read as one pile on screen -- has a
  // near-zero range on one or both axes. The 0.0001 floor below stops that from being a literal
  // division by zero, but a floor that small still asks for a scale in the tens of thousands:
  // effectively "zoom in until this one spot fills the screen", which pins/text/everything else
  // render at nonsensical size under, or off-screen entirely. Captured before this function
  // overwrites state.fitScale itself, so the cap is relative to the real, whole-dataset fit.
  const baseFitScaleForCap = state.baseFitScale > 0 ? state.baseFitScale : state.fitScale;
  const rangeX = Math.max(0.0001, bounds.maxX - bounds.minX);
  const rangeY = Math.max(0.0001, bounds.maxY - bounds.minY);
  state.fitScale = Math.min((viewportWidth - padding * 2) / rangeX, Math.max(1, viewportHeight - padTop - padBottom) / rangeY);
  if (options.minScale > 0) {
    state.fitScale = Math.max(state.fitScale, options.minScale);
  }
  // The forest-wide screens (the places map, the walks page) never zoom out past the point where the drawn
  // extent fills the visible map: the same floor a pinch or wheel zoom-out stops at (panExtentFitScale).
  if (options.fillScreen) {
    state.fitScale = Math.max(state.fitScale, extentFillScale(focusRect), panExtentFitScale());
  }
  // Same ceiling the manual pinch-to-zoom gesture already enforces (state.fitScale * 220 there),
  // so a fit never asks for more zoom than a user could reach by hand -- unless the caller
  // passes its own `maxScale` (see MIN_SELECTION_VIEW_METRES), which says explicitly what the
  // tightest reasonable view for *this* fit is, rather than inheriting a ceiling calibrated
  // for how far a pinch gesture or a degenerate near-coincident cluster should be allowed to
  // reach.
  if (options.maxScale > 0) {
    state.fitScale = Math.min(state.fitScale, options.maxScale);
  } else if (baseFitScaleForCap > 0) {
    state.fitScale = Math.min(state.fitScale, baseFitScaleForCap * 220);
  }

  let targetScale = state.fitScale;
  let targetTx = focusRect.x + (viewportWidth - rangeX * targetScale) / 2 - bounds.minX * targetScale;
  let targetTy = focusRect.y + padTop + (viewportHeight - padTop - padBottom - rangeY * targetScale) / 2 - bounds.minY * targetScale;

  // A leaned map (a walk's): the same room, filled as the lean draws the points rather than as they lie flat.
  if (options.leanPoints && tiltActive()) {
    const room = { x: focusRect.x + padding, y: focusRect.y + padTop, width: viewportWidth - padding * 2, height: Math.max(1, viewportHeight - padTop - padBottom) };
    const view = tiltFitFlatPoints(options.leanPoints, room, tiltFixedLean(focusRect));
    state.fitScale = targetScale = view.scale;
    targetTx = view.tx;
    targetTy = view.ty;
  }

  // A refit of a view that is already framed (the routing graph finishing) has nothing to move: leave the
  // camera alone rather than glide a few pixels at the same scale. A real centre move still glides.
  if (options.animate && options.skipIfScaleUnchanged
    && state.viewport.scale > 0 && Math.abs(Math.log(targetScale / state.viewport.scale)) < 0.001
    && Math.abs(targetTx - state.viewport.tx) < REFIT_UNCHANGED_CENTRE_EPSILON_PX * pixelRatio()
    && Math.abs(targetTy - state.viewport.ty) < REFIT_UNCHANGED_CENTRE_EPSILON_PX * pixelRatio()) return;

  // A follow with everything comfortably on screen only moves to come materially closer.
  if (options.minZoomGain > 0 && targetScale < state.viewport.scale * options.minZoomGain) return;

  if (options.animate) {
    moveCamera(
      { scale: targetScale, tx: targetTx, ty: targetTy },
      options.durationMs || DEFAULT_VIEWPORT_ANIMATION_MS,
      undefined,
      { cinematic: Boolean(options.cinematic), deliberate: Boolean(options.deliberate), fixedDuration: Boolean(options.fixedDuration), focusPoint: { x: focusRect.x + viewportWidth / 2, y: focusRect.y + viewportHeight / 2 } },
    );
    return;
  }

  stopViewportAnimation();
  state.viewport.scale = targetScale;
  state.viewport.tx = targetTx;
  state.viewport.ty = targetTy;
}

// `keepMarkerPause` is for moveCamera replacing one tween with the next: the marker pause is decided
// again for the new tween instead of revealing and hiding the pins in between.
function stopViewportAnimation({ keepMarkerPause = false } = {}) {
  cancelZoomChase();
  if (!keepMarkerPause && typeof endMarkerPause === "function") endMarkerPause("camera");
  if (state.viewportAnimationFrame != null) {
    cancelAnimationFrame(state.viewportAnimationFrame);
  }
  state.viewportAnimationFrame = null;
  state.viewportAnimationFrameRequestedAt = null;
  state.viewportAnimationFrom = null;
  state.viewportAnimationTo = null;
  state.locationRevealAnimationActive = false;
  state.locationRevealFocusPoint = null;
  state.viewportAnimationStartTime = null;
  state.viewportAnimationDuration = 0;
  _viewportTweenClock = null;
  _tweenOwnedBySlide = false;
  // The camera has just been told "stop, you're done" -- a pin-level cluster-join animation
  // still running against a now-unmoving view is the same kind of stale motion, so it settles
  // too. See settleClusterJoinAnimations (js/renderer.js).
  if (typeof settleClusterJoinAnimations === "function") settleClusterJoinAnimations();
}

// How close a newly-requested animation target has to be to the one already in flight to be
// treated as the same destination. Scale is compared as a ratio (0.5%), position in device
// pixels -- both well below what reads as a different framing on screen.
const VIEWPORT_ANIMATION_SAME_TARGET_SCALE_RATIO = 0.005;
// How far a camera tween must change the scale before marker grouping pauses for it (see
// markerGroupingPaused, js/nav.js). Grouping is hysteretic: a group only splits once its members
// spread more than MARKER_SPLIT_MARGIN_CSS_PX (6 CSS px) apart, so a remembered group
// is not split by a small scale change. 1.1x (a tenth, about 5 CSS px on a pin's width)
// stays inside that margin: panel minimise/expand recentres, resizes and GPS refits stay under it and keep
// their live pins, while a deliberate zoom (a refit to a new radius, a cluster zoom, an arc) is far over.
// Below the threshold the pins are rebuilt live as usual. That is not a guarantee nothing regroups:
// never-grouped pins near the merge boundary can still merge mid-move (with the join animation), and
// resetMarkerGroupMemory() on landing can re-form groups without a fade (kept: the resting layout must
// not depend on the path the camera took).
const MARKER_PAUSE_SCALE_RATIO = 1.1;
const VIEWPORT_ANIMATION_SAME_TARGET_PX = 6;

// True when an animation is already running toward effectively this same viewport.
// The repeat callers here -- the GPS watch, the compass tick, the inspector resize drag --
// all re-request their fit many times a second while the target itself barely moves. Each
// request used to cancel the running ease and start a fresh one from the current position,
// so the camera decelerated toward the end of every ease and then accelerated again from
// zero: the motion arrived in visible steps instead of gliding. Cancelling here collapses
// any pile-up back to the single smooth animation the spec asks for ("all state-change
// transitions produce exactly one smooth animation with no intermediate jumps").
function viewportAnimationAlreadyHeadedTo(targetViewport) {
  const inFlight = state.viewportAnimationTo;
  if (!inFlight || state.viewportAnimationFrame == null) return false;
  const scaleRatio = Math.abs(inFlight.scale - targetViewport.scale) / Math.max(inFlight.scale, 0.000001);
  return scaleRatio < VIEWPORT_ANIMATION_SAME_TARGET_SCALE_RATIO
    && Math.abs(inFlight.tx - targetViewport.tx) < VIEWPORT_ANIMATION_SAME_TARGET_PX
    && Math.abs(inFlight.ty - targetViewport.ty) < VIEWPORT_ANIMATION_SAME_TARGET_PX;
}

// Scale is a ratio on screen, so a zoom reads as even only when it is interpolated geometrically.
// A linear blend between a 125k and a 22k scale spends most of its change in the middle of the
// ease, which looks like the view snapping out; a geometric ramp changes by the same proportion on
// every frame. Falls back to a linear blend for a non-positive scale, which a ratio cannot express.
function zoomAlongTween(fromScale, toScale, eased) {
  if (!(fromScale > 0) || !(toScale > 0)) return fromScale + (toScale - fromScale) * eased;
  return fromScale * Math.pow(toScale / fromScale, eased);
}

// The viewport part-way through a tween. Scale is interpolated geometrically (zoomAlongTween), and
// the offsets must follow it: a screen point is `world * scale + offset`, so interpolating the
// offsets linearly while the scale is geometric lets the point under the camera focus drift
// sideways during every zoom, which reads as jitter. When the two views differ in scale, they
// agree on one world point (the zoom's invariant point); the offsets are then
// `offset0 + world0 * (scale0 - scale)`, which keeps that point still while everything zooms about
// it and lands exactly on both ends. A near-equal scale is a pure pan, so scale and offsets are all
// blended linearly on the same curve: a geometric scale beside linear offsets would shift a world
// point by `world * (geometric - linear scale)`, which is tiny for a point near the origin but
// thousands of pixels for the far-off mercator coordinates heading-up uses, flinging the user
// marker off-screen mid-move. Linear and geometric differ by under 0.03% at the 5% threshold.
function viewportAlongTween(from, to, eased) {
  const ratio = from.scale > 0 && to.scale > 0 ? to.scale / from.scale : 1;
  if (!(Math.abs(Math.log(ratio)) >= VIEWPORT_TWEEN_ZOOM_ABOUT_POINT_MIN_LOG_RATIO)) {
    const linearScale = from.scale + (to.scale - from.scale) * eased;
    return { scale: linearScale, tx: from.tx + (to.tx - from.tx) * eased, ty: from.ty + (to.ty - from.ty) * eased };
  }
  const scale = zoomAlongTween(from.scale, to.scale, eased);
  const worldX = (to.tx - from.tx) / (from.scale - to.scale);
  const worldY = (to.ty - from.ty) / (from.scale - to.scale);
  return {
    scale,
    tx: from.tx + worldX * (from.scale - scale),
    ty: from.ty + worldY * (from.scale - scale),
  };
}

// Below this |ln(scale ratio)| (about a 5% zoom) a tween is treated as a pan: the zoom-about-a-point
// form divides by the scale difference, which is ill-conditioned for tiny zooms.
const VIEWPORT_TWEEN_ZOOM_ABOUT_POINT_MIN_LOG_RATIO = 0.05;

// A big zoom needs longer than a small one. The ease puts most of a zoom into the middle of the move,
// so a 6x zoom out in 500ms is visibly zooming for only about 250ms and reads as a snap. Beyond
// ZOOM_DURATION_MIN_RATIO (3x) the duration grows with the number of doublings, up to a cap; below
// it, and for any tween the caller marks `fixedDuration`, the requested duration stands.
const ZOOM_DURATION_MIN_RATIO = 3;
const ZOOM_DURATION_PER_DOUBLING = 0.6; // extra share of the requested duration per doubling beyond the minimum
const ZOOM_DURATION_MAX_MS = 1200;

// A deliberate, user-triggered move (selecting a place, returning to Nearby, applying filters, a
// followed link) gets the cinematic arc -- the same shallow zoom-out the first-location fly-to
// uses -- but only when it is big enough to read as a journey: the zoom changes by at least
// DELIBERATE_ARC_MIN_ZOOM_RATIO, or the camera centre travels at least this share of the shorter
// canvas side. Anything smaller stays a plain ease, and continuous camera work (GPS follow, compass,
// drag return, wheel/pinch glides, resizes) never asks for the arc. Arc moves last between
// DELIBERATE_ARC_MIN_MS and DELIBERATE_ARC_MAX_MS, so an ordinary selection does not slow down.
const DELIBERATE_ARC_MIN_ZOOM_RATIO = 1.5;
const DELIBERATE_ARC_MIN_TRAVEL_SHARE = 0.35;
const DELIBERATE_ARC_MIN_MS = 650;
const DELIBERATE_ARC_MAX_MS = 1000;

function deliberateMoveIsLarge(from, target, focusPoint) {
  if (!(from.scale > 0) || !(target.scale > 0)) return false;
  const zoomRatio = Math.max(from.scale / target.scale, target.scale / from.scale);
  if (zoomRatio >= DELIBERATE_ARC_MIN_ZOOM_RATIO) return true;
  const fromCentre = { x: (focusPoint.x - from.tx) / from.scale, y: (focusPoint.y - from.ty) / from.scale };
  const toCentre = { x: (focusPoint.x - target.tx) / target.scale, y: (focusPoint.y - target.ty) / target.scale };
  const smaller = Math.min(from.scale, target.scale);
  const travelPx = Math.hypot((toCentre.x - fromCentre.x) * smaller, (toCentre.y - fromCentre.y) * smaller);
  const shorterSide = Math.min(els.canvas ? els.canvas.width : 0, els.canvas ? els.canvas.height : 0);
  return shorterSide > 0 && travelPx >= shorterSide * DELIBERATE_ARC_MIN_TRAVEL_SHARE;
}

// A move across a large zoom range (forest-wide to a street, a survey into a place) is a journey and has to
// read as one: past ZOOM_DURATION_MIN_RATIO its length grows with the log of the zoom ratio, from
// ZOOM_JOURNEY_MIN_MS up to ZOOM_JOURNEY_MAX_MS at ZOOM_JOURNEY_FULL_RATIO (and beyond). Smaller zooms are untouched.
const ZOOM_JOURNEY_MIN_MS = 550;
const ZOOM_JOURNEY_MAX_MS = 1900;
const ZOOM_JOURNEY_FULL_RATIO = 80;
function zoomJourneyDurationMs(zoomRatio) {
  if (!(zoomRatio > ZOOM_DURATION_MIN_RATIO)) return 0;
  const share = clamp(Math.log(zoomRatio / ZOOM_DURATION_MIN_RATIO) / Math.log(ZOOM_JOURNEY_FULL_RATIO / ZOOM_DURATION_MIN_RATIO), 0, 1);
  return Math.round(ZOOM_JOURNEY_MIN_MS + (ZOOM_JOURNEY_MAX_MS - ZOOM_JOURNEY_MIN_MS) * share);
}

function zoomAwareDurationMs(baseMs, zoomRatio) {
  if (!(zoomRatio > ZOOM_DURATION_MIN_RATIO)) return baseMs;
  const extraDoublings = Math.log2(zoomRatio) - Math.log2(ZOOM_DURATION_MIN_RATIO);
  return Math.min(Math.max(baseMs, ZOOM_DURATION_MAX_MS), baseMs * (1 + ZOOM_DURATION_PER_DOUBLING * extraDoublings));
}

// The heading-up rotation as worldToScreenFlat applies it, for a move that pivots on `point`. Not
// rotating (no heading, or no user) is the identity, so the helpers below reduce to raw screen space.
function headingUpRotationFor(point) {
  const rotation = navigationMapRotationDegrees();
  const rotating = Boolean(rotation) && Boolean(state.userLocation) && Boolean(point);
  const radians = rotating ? toRadians(rotation) : 0;
  return { rotating, cos: Math.cos(radians), sin: Math.sin(radians) };
}

function rotateHeadingUp(x, y, rotation) {
  return { x: x * rotation.cos - y * rotation.sin, y: x * rotation.sin + y * rotation.cos };
}

// Where the tilt draws a heading-up offset `w` (canvas px, from the camera origin): the same arithmetic as
// tiltProjectScreenPoint, applied to the offset alone. Its result depends only on `w`, never on where the
// origin sits, which is what lets the solve below run in closed form.
function headingUpTiltedOffset(w) {
  const cam = tiltProjection();
  if (!cam) return w;
  const dxCss = w.x / cam.dpr;
  const dyCss = w.y / cam.dpr;
  const scale = tiltDepthScale(dyCss, cam.sin, cam.perspectivePx);
  return { x: dxCss * scale * cam.dpr, y: dyCss * cam.cos * scale * cam.dpr };
}

// The offset, in canvas px, from the camera origin to a world point under `viewport`, after the heading-up
// rotation about the origin's own offset (the rotation pivots on the origin, so only the difference matters).
function headingUpOffsetFor(viewport, point, rotation, origin) {
  const o = origin || point;
  return rotateHeadingUp((point.x - o.x) * viewport.scale, (point.y - o.y) * viewport.scale, rotation);
}

// Where a world point is drawn on screen (heading-up and tilted) under `viewport`, for a camera origin at
// `origin`: the origin's raw screen point plus the tilted rotated offset. Mirrors worldToScreen.
function headingUpScreenPointAt(viewport, point, rotation, origin) {
  const o = origin || point;
  const originScreen = { x: o.x * viewport.scale + viewport.tx, y: o.y * viewport.scale + viewport.ty };
  const drawn = headingUpTiltedOffset(headingUpOffsetFor(viewport, point, rotation, o));
  return { x: originScreen.x + drawn.x, y: originScreen.y + drawn.y };
}

// The translation that draws `point` at `screen` (on screen, heading-up and tilted) at `scale`, with the
// camera origin at `origin`. The drawn position is origin-screen + tiltedOffset(offset), and the offset
// does not depend on the translation, so the origin's screen point is `screen - tiltedOffset(offset)`
// and the translation follows from it. Closed-form, no iteration.
function headingUpTranslationFor(point, rotation, scale, origin, screen) {
  const o = origin || point;
  const drawn = headingUpTiltedOffset(headingUpOffsetFor({ scale }, point, rotation, o));
  const originScreen = { x: screen.x - drawn.x, y: screen.y - drawn.y };
  return { x: originScreen.x - o.x * scale, y: originScreen.y - o.y * scale };
}

// The single owner of an in-flight camera move. Every tween goes through here: it decides whether the
// request is a repeat of the move already running (ignored), and otherwise replaces that move.
// The queueing of animated Nearby refits that arrive mid-move stays with the refit path
// (alignHeadingUpNavigationViewport -> deferAnimatedNearbyRefit) until its callers migrate.
// `options.reason` is a diagnostic label only; it changes nothing about the move.
// Eased progress of the camera tween in flight, written by its tick before each draw. A wide-shot first
// leg drives the browse-origin slide with it (nearbyOriginSlideProgress), so the origin and the camera
// move as one.
let _viewportTweenEased = 0;
// The timestamp of the camera tween's latest tick. The tween only moves on its own frames, while a draw
// can run between two of them; anything that eases against the wall clock and is drawn with the
// tween's viewport (the camera origin slide) reads this instead, so the two always describe one instant.
let _viewportTweenClock = null;

function moveCamera(targetViewport, durationMs, onComplete, options = {}) {
  let safeDuration = Math.max(MIN_VIEWPORT_ANIMATION_MS, Number(durationMs) || DEFAULT_VIEWPORT_ANIMATION_MS);
  const cinematic = Boolean(options.cinematic);
  if (!cinematic && viewportAnimationAlreadyHeadedTo(targetViewport)) return "ignored";
  // Under the 3D forest a move into a town lands at once: the 3D map makes the move (js/places-map.js).
  if (typeof placesMapSnap === "function" && placesMapSnap()) {
    stopViewportAnimation();
    state.viewport.scale = targetViewport.scale;
    state.viewport.tx = targetViewport.tx;
    state.viewport.ty = targetViewport.ty;
    requestDraw();
    if (typeof onComplete === "function") onComplete();
    return "snapped";
  }
  // options.deliberate marks a user-triggered move; whether it is big enough for the arc is
  // decided here, once, for every caller. The arc maths below is shared with `cinematic`, but a
  // deliberate arc does not take over the walking-radius ring's screen position (the reveal flags
  // stay cinematic-only) and keeps the same-target dedupe above.
  stopViewportAnimation({ keepMarkerPause: true });
  // Does this tween belong to the pausing browse-origin slide's compound transition: started while
  // the slide's time was running, or chained from the landing of such a tween (the staged pan then
  // zoom)? Only those extend the slide's hide (nearbyOriginSlideHoldsPause); an unrelated later tween
  // (a GPS or compass refit) pauses on its own merits or not at all.
  const ownedBySlide = Boolean(_pausingNearbySlide)
    && (_slideLegLanding || performance.now() <= _pausingNearbySlide.startedAt + _pausingNearbySlide.durationMs);
  // A real camera tween owns the zoom from here, so a browse-origin slide must not keep easing back
  // towards the zoom it started from once this tween has landed.
  if (state.nearbyOriginTransition) state.nearbyOriginTransition.fromScale = null;

  const from = {
    scale: state.viewport.scale,
    tx: state.viewport.tx,
    ty: state.viewport.ty,
  };
  const focusPoint = options.focusPoint || (els.canvas ? { x: els.canvas.width / 2, y: els.canvas.height / 2 } : { x: 0, y: 0 });
  const deliberateArc = !cinematic && Boolean(options.deliberate) && !state.nearbyOriginTransition
    && !prefersReducedMotion()
    && deliberateMoveIsLarge(from, targetViewport, focusPoint);
  const arc = cinematic || deliberateArc;
  let journeyMs = 0;
  // Not while a browse-origin slide is running: its callers pass a duration chosen so the tween and the
  // slide land on the same frame (see nearbyRevealInProgress), and stretching one would pull them apart.
  if (!cinematic && !options.fixedDuration && !state.nearbyOriginTransition
    && from.scale > 0 && targetViewport.scale > 0) {
    const zoomRatio = Math.max(from.scale / targetViewport.scale, targetViewport.scale / from.scale);
    safeDuration = zoomAwareDurationMs(safeDuration, zoomRatio);
    journeyMs = zoomJourneyDurationMs(zoomRatio);
    safeDuration = Math.max(safeDuration, journeyMs);
  }
  if (deliberateArc) safeDuration = clamp(safeDuration, DELIBERATE_ARC_MIN_MS, Math.max(DELIBERATE_ARC_MAX_MS, journeyMs));

  // A normal viewport tween interpolates the transform components directly. That is right for
  // small refits, but it makes a High Beach -> GPS handoff feel like a hard yank when both the
  // camera position and scale change at once. The cinematic path interpolates the camera's world
  // centre and adds a shallow zoom-out arc, like a restrained map fly-to: the route becomes clear
  // in the middle of the move, then the camera settles into the final walking-radius fit.
  const fromCenter = arc && from.scale > 0
    ? { x: (focusPoint.x - from.tx) / from.scale, y: (focusPoint.y - from.ty) / from.scale }
    : null;
  const targetCenter = arc && targetViewport.scale > 0
    ? { x: (focusPoint.x - targetViewport.tx) / targetViewport.scale, y: (focusPoint.y - targetViewport.ty) / targetViewport.scale }
    : null;
  const centreDistancePx = fromCenter && targetCenter
    ? Math.hypot(
      (targetCenter.x - fromCenter.x) * Math.min(from.scale, targetViewport.scale),
      (targetCenter.y - fromCenter.y) * Math.min(from.scale, targetViewport.scale),
    )
    : 0;
  const zoomOutRatio = arc
    ? clamp(0.10 + (centreDistancePx / 900) * 0.045, 0.10, 0.24)
    : 0;
  // options.pivotWorldPoint (a deliberate arc only): the world point the framings are built around
  // (the user, in heading-up). Its screen position is eased directly between where it sits now and
  // where the target puts it, so the pivot travels straight and never overshoots; the camera centre
  // is derived from it. Without it the centre is eased, which flings a user-pivoted marker.
  const pivot = deliberateArc && options.pivotWorldPoint && !tiltPivotOffReader()
    && Number.isFinite(options.pivotWorldPoint.x) && Number.isFinite(options.pivotWorldPoint.y)
    ? options.pivotWorldPoint : null;
  // The pivot is eased where the user actually sees it (heading-up and tilted), in drawn screen space,
  // never in raw un-rotated screen space. The camera origin itself slides during a browse -> selection
  // move (cameraOriginPoint eases from the browse point to the user), and the heading-up rotation pivots
  // on that origin, so where a point is drawn depends on the origin of the frame. Both ends are therefore
  // read as drawn: start is where the pivot is drawn now, end is where the target draws it once the
  // origin has landed. Each frame then solves the translation against the live origin, so the pivot
  // follows its eased path while the origin slides under it. Easing a pivot that starts off the canvas
  // in raw space (assuming origin = pivot and no rotation) swung the whole map during that slide: the
  // selected place flew off the top of the screen and back.
  // options.keepOnScreenPrimary (the selected place) with keepOnScreenRect (canvas px, the visible area
  // the fit used): the world point that must stay visible for the whole of a pivoted move. A path has no
  // single place, so the centre of keepOnScreenPoints stands in for it. See the tick below.
  const finitePoint = (point) => point && Number.isFinite(point.x) && Number.isFinite(point.y);
  const keepPoints = Array.isArray(options.keepOnScreenPoints) ? options.keepOnScreenPoints.filter(finitePoint) : [];
  // Not while the map is also turning to a heading: the place swings round the user with the turn, so its straight path
  // is not where the map draws it, and pulling toward it would throw the user's marker across the screen.
  const keepAnchor = pivot && options.keepOnScreenRect && state.headingUpEntryAnim == null
    ? (finitePoint(options.keepOnScreenPrimary) ? options.keepOnScreenPrimary
      : keepPoints.length ? { x: keepPoints.reduce((n, p) => n + p.x, 0) / keepPoints.length,
        y: keepPoints.reduce((n, p) => n + p.y, 0) / keepPoints.length } : null)
    : null;
  const keepRect = keepAnchor ? options.keepOnScreenRect : null;
  let keepGuide = 0;
  const pivotRotation = pivot ? headingUpRotationFor(pivot) : null;
  const pivotFromScreen = pivot ? worldToScreen(pivot) : null;
  const pivotToScreen = pivot
    ? headingUpScreenPointAt(targetViewport, pivot, pivotRotation, cameraOriginPoint(true)) : null;
  const keepFrom = keepAnchor ? worldToScreen(keepAnchor) : null;
  const cinematicScaleFloor = cinematic && state.baseFitScale > 0
    ? state.baseFitScale * 0.92
    : deliberateArc ? Math.min(from.scale, targetViewport.scale) * 0.8 : 0;

  // Reduced motion: a deliberate (user-triggered) move lands on the target at once, as one move,
  // with no tween to wait for.
  if (
    (options.deliberate && !cinematic && prefersReducedMotion())
    || (Math.abs(from.scale - targetViewport.scale) < 0.000001
    && Math.abs(from.tx - targetViewport.tx) < 0.5
    && Math.abs(from.ty - targetViewport.ty) < 0.5)
  ) {
    state.viewport.scale = targetViewport.scale;
    state.viewport.tx = targetViewport.tx;
    state.viewport.ty = targetViewport.ty;
    // A programmatic camera move resets grouping even when it has no animation frames to land
    // on. Without this, the synchronous path can retain a layout from a previous item set. The
    // reset comes after the first stop above, so stop once more to settle any join animation that
    // the fresh regroup would otherwise start on the next draw.
    if (typeof resetMarkerGroupMemory === "function") resetMarkerGroupMemory();
    stopViewportAnimation();
    requestDraw();
    if (typeof onComplete === "function") onComplete();
    return "snapped";
  }

  // Marker grouping pauses for a tween that regroups: the scale changes (or the arc dips it). A pure
  // pan never regroups, so it keeps the pins. The selection transition holds the markers itself.
  const scaleChanges = from.scale > 0 && targetViewport.scale > 0
    && Math.abs(Math.log(targetViewport.scale / from.scale)) > Math.log(MARKER_PAUSE_SCALE_RATIO);
  const selectionOwnsMarkers = state.selectionTransition.mapHeld || hasRealSelection();
  if ((scaleChanges || arc) && !selectionOwnsMarkers && typeof beginMarkerPause === "function") {
    beginMarkerPause("camera");
  } else if (typeof endMarkerPause === "function") {
    endMarkerPause("camera");
  }

  state.viewportAnimationFrom = from;
  state.viewportAnimationTo = targetViewport;
  state.locationRevealAnimationActive = cinematic;
  state.locationRevealFocusPoint = cinematic ? { x: focusPoint.x, y: focusPoint.y } : null;
  state.viewportAnimationDuration = safeDuration;
  _tweenOwnedBySlide = ownedBySlide;
  _viewportTweenEased = 0;

  const tick = (timestamp) => {
    // Keep the timestamp through rendering so a thrown frame cannot hide a stranded camera.
    // stopViewportAnimation clears it on completion; scheduling the next frame replaces it.
    if (!state.viewportAnimationFrom || !state.viewportAnimationTo) {
      stopViewportAnimation();
      return;
    }

    if (state.viewportAnimationStartTime == null) {
      state.viewportAnimationStartTime = timestamp;
    }

    _viewportTweenClock = timestamp;
    const elapsed = timestamp - state.viewportAnimationStartTime;
    const progress = clamp(elapsed / state.viewportAnimationDuration, 0, 1);
    // Cubic ease-in-out: smooth acceleration then gentle deceleration
    const eased = progress < 0.5
      ? 4 * progress * progress * progress
      : 1 - Math.pow(-2 * progress + 2, 3) / 2;

    if (arc && fromCenter && targetCenter) {
      const baseScale = zoomAlongTween(from.scale, targetViewport.scale, eased);
      const zoomArc = Math.sin(Math.PI * eased) * zoomOutRatio;
      state.viewport.scale = Math.max(cinematicScaleFloor, baseScale * (1 - zoomArc));
      if (pivot) {
        const screenX = pivotFromScreen.x + (pivotToScreen.x - pivotFromScreen.x) * eased;
        const screenY = pivotFromScreen.y + (pivotToScreen.y - pivotFromScreen.y) * eased;
        const translation = headingUpTranslationFor(
          pivot, pivotRotation, state.viewport.scale, cameraOriginPoint(),
          { x: screenX, y: screenY },
        );
        state.viewport.tx = translation.x;
        state.viewport.ty = translation.y;
        // The pivot's eased path is straight, but a far place drawn relative to it scales with the
        // zoom, so a deep zoom-out carries the place itself far off the visible area and then flings
        // it back in over the last few frames. Guide it instead: once the place has strayed outside the
        // visible rect, the frame is shifted toward the place's own straight, eased path from where it
        // was to where the target draws it. The pull only ever grows through the move (keepGuide), is
        // zero while the place stays inside, and both ends of that path are the unshifted path's own
        // ends, so the first frame and the last are exactly the unshifted ones.
        if (keepAnchor && keepRect && keepRect.width > 32 * pixelRatio() && keepRect.height > 32 * pixelRatio()) {
          const margin = 16 * pixelRatio();
          const drawn = headingUpScreenPointAt(state.viewport, keepAnchor, pivotRotation, cameraOriginPoint());
          const outX = Math.max(keepRect.x + margin - drawn.x, 0, drawn.x - (keepRect.x + keepRect.width - margin));
          const outY = Math.max(keepRect.y + margin - drawn.y, 0, drawn.y - (keepRect.y + keepRect.height - margin));
          const strayed = clamp(Math.hypot(outX, outY) / (80 * pixelRatio()), 0, 1);
          keepGuide = Math.max(keepGuide, strayed * strayed * (3 - 2 * strayed));
          if (keepGuide > 0) {
            // The landing spot is read at the pitch drawn now: the map may still be tilting up, and a spot read before
            // it did would leave the pull part-applied on the last frame.
            const keepTo = headingUpScreenPointAt(targetViewport, keepAnchor, pivotRotation, cameraOriginPoint(true));
            state.viewport.tx += (keepFrom.x + (keepTo.x - keepFrom.x) * eased - drawn.x) * keepGuide;
            state.viewport.ty += (keepFrom.y + (keepTo.y - keepFrom.y) * eased - drawn.y) * keepGuide;
          }
        }
      } else {
        const centreX = fromCenter.x + (targetCenter.x - fromCenter.x) * eased;
        const centreY = fromCenter.y + (targetCenter.y - fromCenter.y) * eased;
        state.viewport.tx = focusPoint.x - centreX * state.viewport.scale;
        state.viewport.ty = focusPoint.y - centreY * state.viewport.scale;
      }
    } else {
      const frame = viewportAlongTween(state.viewportAnimationFrom, state.viewportAnimationTo, eased);
      state.viewport.scale = frame.scale;
      state.viewport.tx = frame.tx;
      state.viewport.ty = frame.ty;
    }
    _viewportTweenEased = eased;
    requestDraw();

    if (progress >= 1) {
      state.viewport.scale = state.viewportAnimationTo.scale;
      state.viewport.tx = state.viewportAnimationTo.tx;
      state.viewport.ty = state.viewportAnimationTo.ty;
      // A programmatic camera move has landed: the resting layout must not depend on the path the
      // camera took, so marker grouping starts fresh (user gestures and interrupted tweens keep
      // their memory). stopViewportAnimation settles any pin animation, so this regroup is silent.
      if (typeof resetMarkerGroupMemory === "function") resetMarkerGroupMemory();
      stopViewportAnimation();
      requestDraw();
      _slideLegLanding = ownedBySlide;
      try {
        if (typeof onComplete === "function") onComplete();
      } finally {
        _slideLegLanding = false;
      }
      return;
    }

    state.viewportAnimationFrame = requestAnimationFrame(tick);
    state.viewportAnimationFrameRequestedAt = timestamp;
  };

  state.viewportAnimationFrame = requestAnimationFrame(tick);
  state.viewportAnimationFrameRequestedAt = performance.now();
  return "started";
}

function bestVisibleCanvasRect({ assumeInspectorOpen = false } = {}) {
  const full = visibleCanvasRect();
  // Search editing is the one mode where the layout viewport extends behind the keyboard.
  // Fit only in the actual visible strip above the compact sheet, never behind its keyboard.
  if (state.searchScreenOpen && els.inspector?.classList.contains("search-keyboard-editing")) {
    const visual = window.visualViewport;
    const stageTop = (els.mapStage || els.canvas).getBoundingClientRect().top;
    const sheet = assumeInspectorOpen ? settledInspectorRect() : inspectorRectAtRest();
    const dpr = pixelRatio();
    const top = clamp((visual.offsetTop - stageTop) * dpr, full.y, full.y + full.height);
    const bottom = clamp((Math.min(sheet.top, visual.offsetTop + visual.height) - stageTop) * dpr, top, full.y + full.height);
    return { x: full.x, y: top, width: full.width, height: Math.max(1, bottom - top) };
  }
  const overlapRaw = inspectorCanvasOverlapRect({ assumeInspectorOpen });
  if (!overlapRaw) return full;
  const clampedOverlapX = clamp(overlapRaw.x, full.x, full.x + full.width);
  const clampedOverlapY = clamp(overlapRaw.y, full.y, full.y + full.height);
  const overlap = {
    x: clampedOverlapX,
    y: clampedOverlapY,
    width: clamp(overlapRaw.width, 0, full.x + full.width - clampedOverlapX),
    height: clamp(overlapRaw.height, 0, full.y + full.height - clampedOverlapY),
  };

  const allRegions = [
    { x: full.x, y: full.y, width: full.width, height: overlap.y - full.y },
    { x: full.x, y: full.y, width: overlap.x - full.x, height: full.height },
    { x: overlap.x + overlap.width, y: full.y, width: (full.x + full.width) - (overlap.x + overlap.width), height: full.height },
    { x: full.x, y: overlap.y + overlap.height, width: full.width, height: (full.y + full.height) - (overlap.y + overlap.height) },
  ]
    .map((rect) => ({
      x: Math.max(full.x, rect.x),
      y: Math.max(full.y, rect.y),
      width: Math.max(0, rect.width),
      height: Math.max(0, rect.height),
    }));

  // Prefer candidates >= 80x80; if none exist, use the largest available region
  const candidates = allRegions.filter((rect) => rect.width >= 80 && rect.height >= 80);
  const selected = candidates.length > 0 ? candidates : allRegions;
  return belowNoticeCard(selected.sort((a, b) => (b.width * b.height) - (a.width * a.height))[0] || full);
}

// A phone's notice card (#consentBanner, #locationInviteBanner) floats over the top of the map. While a place with
// directions is open, what the map frames starts below it (spec-data-rendering.md "A card over the map").
// (var: boot frames the map before this line has run, which a let or const would reject.)
var NOTICE_CARD_MIN_STRIP_PX = 60;
var MOTION_OFFER_MIN_ROOM_PX = 160;
var _noticeCardBottom; // canvas px; undefined until measured

function noticeCardElements() {
  return [els.consentBanner, els.locationInviteBanner].filter(Boolean);
}

function placeDirectionsOpen() {
  return hasRealSelection() && Boolean(selectedCompassTarget()) && Boolean(window.matchMedia?.("(max-width: 760px)").matches);
}

function noticeCardBottom() {
  if (_noticeCardBottom === undefined) {
    const up = noticeCardElements().filter((el) => !el.hidden && !el.classList.contains("fading-out"));
    const stageTop = up.length ? (els.mapStage || els.canvas).getBoundingClientRect().top : 0;
    _noticeCardBottom = Math.max(0, ...up.map((el) => {
      const box = el.getBoundingClientRect();
      return box.height ? (box.bottom - stageTop) * pixelRatio() : 0;
    }));
  }
  return _noticeCardBottom;
}

function belowNoticeCard(rect) {
  if (!placeDirectionsOpen()) return rect;
  const cut = noticeCardBottom() - rect.y;
  if (cut <= 0 || rect.height - cut < NOTICE_CARD_MIN_STRIP_PX * pixelRatio()) return rect;
  return { x: rect.x, y: rect.y + cut, width: rect.width, height: rect.height - cut };
}

// The 3D view offer is optional: where it would leave a route less than MOTION_OFFER_MIN_ROOM_PX above the panel it
// waits until the place is closed. Then the place is framed in the room there is now, unless the reader moved the map.
var _noticeCardRoomKey;
var _noticeCardObserver;
function syncNoticeCardRoom() {
  const banner = els.consentBanner;
  if (!banner) return;
  if (!_noticeCardObserver && typeof MutationObserver === "function") {
    _noticeCardObserver = new MutationObserver(() => {
      _noticeCardRoomKey = "";
      syncNoticeCardRoom();
    });
    for (const el of noticeCardElements()) _noticeCardObserver.observe(el, { attributes: true, attributeFilter: ["hidden", "class", "aria-label"], childList: true, subtree: true });
  }
  const open = placeDirectionsOpen();
  const key = open ? `${state.selected.type}:${selectedCompassTarget().latitude},${selectedCompassTarget().longitude}` : "";
  // With no place open the offer never waits, whatever key the observer left behind.
  if (!open && banner.classList.contains("is-waiting")) banner.classList.remove("is-waiting");
  if (key === (_noticeCardRoomKey || "")) return;
  _noticeCardRoomKey = key;
  let waits = false;
  if (open && !banner.hidden && banner.getAttribute("aria-label") === "Turn on 3D view" && !els.inspector.classList.contains("minimized")) {
    banner.classList.remove("is-waiting");
    waits = settledExpandedInspectorRect().top - banner.getBoundingClientRect().bottom < MOTION_OFFER_MIN_ROOM_PX;
  }
  banner.classList.toggle("is-waiting", waits);
  _noticeCardObserver?.takeRecords(); // that class is this function's own change, not a card coming or going
  const before = _noticeCardBottom;
  _noticeCardBottom = undefined;
  const after = noticeCardBottom();
  // Only a card that came, went or changed its size under an open place moves the map: a pick frames itself.
  if (open && before !== undefined && Math.abs(after - before) >= 1) {
    _panVisibleRectMemo = null;
    _tiltProjectionCache = undefined;
    reframeForSheet(null, { animate: !prefersReducedMotion(), durationMs: OVERVIEW_REFIT_ANIMATION_MS });
  }
}

// The panel's box where it rests: without the slide that brings it in on an arrival (css/map-ui.css).
function inspectorRectAtRest() {
  const rect = els.inspector.getBoundingClientRect();
  if (!document.documentElement.dataset?.arrival) return rect;
  const [x = 0, y = 0] = getComputedStyle(els.inspector).translate.split(" ").map((v) => parseFloat(v) || 0);
  return { left: rect.left - x, right: rect.right - x, top: rect.top - y, bottom: rect.bottom - y, x: rect.x - x, y: rect.y - y, width: rect.width, height: rect.height };
}

function settledExpandedInspectorRect() {
  return settledInspectorRect();
}

// A folded sheet with section tabs is as tall as --folded-h (css/map-ui.css), whatever it holds, and gets there over a
// height transition. Explore has an explicit title-only height without Walks; other panels with no tabs are
// as tall as their titles, so only their live boxes say how tall.
function inspectorFoldedToSetHeight() {
  return Boolean(els.inspector.classList?.contains("minimized") && (els.inspector.classList.contains("places-sheet") || els.inspector.querySelector?.(".town-tabs"))
    // Only while it is still moving: at rest its live box is the settled one.
    && els.inspector.getAnimations?.().length);
}

// The box the sheet settles at once it is open (or, with `folded`, folded) and its height transition has finished, read
// from a hidden, transition-free shallow copy so the live sheet (and any animation running on it) is not touched.
// The height is explicit (the default, the reader's dragged height or the folded one), so the copy needs no content.
function settledInspectorRect({ folded = false } = {}) {
  const live = els.inspector;
  if (!live.parentNode || typeof live.cloneNode !== "function") {
    // No copy to measure: read the live box with the minimised class lifted, as it would be once open.
    const wasMinimized = live.classList.contains("minimized");
    if (wasMinimized) live.classList.remove("minimized");
    const rect = live.getBoundingClientRect();
    if (wasMinimized) live.classList.add("minimized");
    return rect;
  }
  const probe = live.cloneNode(false);
  probe.removeAttribute("id");
  probe.classList.remove("sheet-shake", "is-dragging");
  // Places' own sheet rests at its peek until its reader opens it: that is where it settles (js/places-map.js).
  if (!folded && !live.classList.contains("places-sheet")) probe.classList.remove("minimized");
  // Without Walks the forest has only a title. The shallow copy has no body to match
  // the title-only CSS rule, so ask for that same explicit footprint directly.
  if (probe.classList.contains("places-sheet") && probe.classList.contains("minimized") && !walksEnabled() && !walksAnswerPending()) {
    probe.style.height = "var(--folded-title-h)";
  }
  probe.style.transition = "none";
  probe.style.animation = "none";
  probe.style.visibility = "hidden";
  probe.style.pointerEvents = "none";
  live.parentNode.insertBefore(probe, live);
  const rect = probe.getBoundingClientRect();
  probe.remove();
  return rect;
}

function inspectorCanvasOverlapRect({ assumeInspectorOpen = false } = {}) {
  const inspectorVisible = Boolean(els.inspector) && !els.inspector.hidden;
  const navVisible = Boolean(els.inspectorActions) && !els.inspectorActions.hidden;
  if (!inspectorVisible && !navVisible) return null;
  if (!assumeInspectorOpen && _overlapRectCache !== undefined) return _overlapRectCache;
  // The settled footprint is a clone-insert-measure-remove (settledExpandedInspectorRect): a full layout flush. A zoom
  // gesture refits the camera every frame, so it reads that footprint once and holds it until the gesture ends.
  // The held rect cannot go stale mid-gesture: the sheet's height is explicit (default or the reader's dragged height,
  // see settledExpandedInspectorRect), never content-driven, so a Nearby list change during a zoom gesture leaves
  // its settled footprint as it was. A resize clears it (resizeCanvas).
  const holdingForGesture = assumeInspectorOpen && typeof zoomGestureLive === "function" && zoomGestureLive();
  if (holdingForGesture && _gestureSettledOverlapRect !== undefined) return _gestureSettledOverlapRect;

  // assumeInspectorOpen asks for the footprint the sheet is about to settle at, not the one it has
  // right now: a sheet that is expanding (or springing back from a dragged height) is mid-transition
  // and its live box is neither the start nor the end. settledExpandedInspectorRect reads the end state
  // without disturbing the running transition, so a camera move can be aimed at it from the first frame.
  // A folded sheet is likewise measured where it comes to rest: a refit made as it folds, or queued behind another
  // camera move, would otherwise frame the map round whatever height the transition had reached.
  const folded = !assumeInspectorOpen && inspectorVisible && inspectorFoldedToSetHeight();
  const settledInspector = inspectorVisible && (assumeInspectorOpen || folded) ? settledInspectorRect({ folded }) : null;

  // The canvas sits at its stage's origin, so a stage-relative offset is already a bitmap offset.
  const canvasRect = (els.mapStage || els.canvas).getBoundingClientRect();
  // The nav bar (js/app.html's <nav class="inspector-actions">) is its own fixed bar, separate
  // from #inspector, and stays visible whatever the sheet is doing -- so the obstructed area is
  // the union of both footprints, not just the sheet's. They don't overlap in normal layout, so
  // this is just the bounding box of whichever of the two is present.
  const rects = [
    inspectorVisible ? (settledInspector || inspectorRectAtRest()) : null,
    navVisible ? els.inspectorActions.getBoundingClientRect() : null,
  ].filter(Boolean);

  const unionRect = {
    left: Math.min(...rects.map((r) => r.left)),
    top: Math.min(...rects.map((r) => r.top)),
    right: Math.max(...rects.map((r) => r.right)),
    bottom: Math.max(...rects.map((r) => r.bottom)),
  };

  const overlapLeft = Math.max(canvasRect.left, unionRect.left);
  const overlapTop = Math.max(canvasRect.top, unionRect.top);
  const overlapRight = Math.min(canvasRect.right, unionRect.right);
  const overlapBottom = Math.min(canvasRect.bottom, unionRect.bottom);

  if (overlapRight <= overlapLeft || overlapBottom <= overlapTop) {
    if (!assumeInspectorOpen) _overlapRectCache = null;
    if (holdingForGesture) _gestureSettledOverlapRect = null;
    return null;
  }

  const dpr = pixelRatio();
  const result = {
    x: (overlapLeft - canvasRect.left) * dpr,
    y: (overlapTop - canvasRect.top) * dpr,
    width: (overlapRight - overlapLeft) * dpr,
    height: (overlapBottom - overlapTop) * dpr,
  };
  if (!assumeInspectorOpen) _overlapRectCache = result;
  if (holdingForGesture) _gestureSettledOverlapRect = result;
  return result;
}

// A re-aim of the glide this call itself cancels (stopViewportAnimation ends the "mapWheel" source)
// must not read as the end of the gesture: the pins would reveal and hide again on every notch.
// Holding the gesture under its own source across the call keeps it live throughout.
function zoomAt(factor, screenPoint) {
  const holding = Boolean(state.zoomChase);
  if (holding) beginZoomGesture("mapWheelAim");
  try {
    zoomAtNow(factor, screenPoint);
  } finally {
    if (holding) endZoomGesture("mapWheelAim");
  }
}

function zoomAtNow(factor, screenPoint) {
  if (!state.bounds) return;
  markSurveyCameraMoved();
  // Read before stopViewportAnimation, which ends any wheel glide already in flight.
  const priorChase = state.zoomChase;
  if (!priorChase) beginPanLimitGesture();
  stopViewportAnimation();
  // Heading-up mode (nearby or selected-navigation) locks pan/zoom to the fitted
  // target -- see alignHeadingUpNavigationViewport() and the pointermove handler in
  // js/nav.js, which treats drag the same way. Applying the raw pointer-anchored
  // zoom below first (as this used to) fought that fit on every wheel tick: pan
  // always snapped back to the user anchor while the scale was only sometimes
  // overridden, so scrolling didn't reliably zoom toward the cursor or settle
  // anywhere predictable. Route wheel input through the same re-fit as everything
  // else instead, with force:true since this is an explicit user gesture.
  if (navigationAnchorActive() && !state.freePan) {
    alignHeadingUpNavigationViewport({ force: true });
    requestDraw();
    return;
  }
  // A selection's auto-reposition is not a lock (unlike heading-up above): wheel/trackpad
  // zoom is an explicit request, so take the camera over and apply it. Re-running the fit
  // here instead -- as this used to -- meant the wheel did nothing at all whenever a
  // location was selected with the inspector open, since the fit is already satisfied.
  if (shouldAutoRepositionSelection()) markManualCameraOverride();
  // The wheel asks for a target scale and the camera glides to it frame by frame, so a stream of
  // small trackpad deltas reads as one continuous zoom instead of a jump per event. Successive
  // events re-aim the same glide (it is not restarted), and the point under the cursor stays fixed.
  const heading = priorChase && Number.isFinite(priorChase.target) ? priorChase.target : state.viewport.scale;
  // The nearby framing can already sit past the usual ceiling: zooming in on a panned map never shrinks it.
  // Community far from the forest has no free pan but zooms the same way as the pinch, so wheel and pinch share limits.
  const freeZoom = state.freePan || communityScreenOpen();
  const ceiling = freeZoom ? freePanScaleCeiling(heading) : state.fitScale * 220;
  // The ground under the cursor. On a free-panned map, while a glide holds that same point, its anchor is reused:
  // reading the screen back mid-glide only adds drift that depends on how many frames the glide has run.
  const sameAnchor = freeZoom && priorChase && priorChase.world && priorChase.screenPoint
    && priorChase.screenPoint.x === screenPoint.x && priorChase.screenPoint.y === screenPoint.y;
  const world = sameAnchor ? priorChase.world : screenToWorld(screenPoint.x, screenPoint.y);
  // The free-pan floor is judged at that ground, not at the screen centre, which is mid-glide while a previous
  // notch is still moving and so made the resting view depend on the frame rate.
  let anchorLatitude = NaN;
  if (freeZoom && world && Number.isFinite(world.x) && Number.isFinite(world.y)) anchorLatitude = unprojectPoint(world).latitude;
  const target = clamp(heading * factor, freeZoom ? freePanScaleFloor(heading, anchorLatitude) : Math.min(Math.max(state.fitScale * 0.65, panExtentFitScale()), heading), ceiling);
  const last = priorChase ? priorChase.last : null;
  const now = performance.now();
  stopViewportAnimation();
  state.zoomChase = { target, screenPoint: { x: screenPoint.x, y: screenPoint.y }, world, frame: null, last: now };
  beginZoomGesture("mapWheel");
  stepZoomChase(last == null ? ZOOM_CHASE_FIRST_STEP_MS : now - last);
}

// How quickly the camera closes on a wheel zoom's target: the time constant of an exponential
// chase, so the first frame already moves visibly and the last frames settle without a hard stop.
const ZOOM_CHASE_TAU_MS = 70;
const ZOOM_CHASE_FIRST_STEP_MS = 16;
const ZOOM_CHASE_DONE_LOG_RATIO = 0.002;

function zoomChaseFraction(dtMs) {
  return 1 - Math.exp(-clamp(Number(dtMs) || ZOOM_CHASE_FIRST_STEP_MS, 1, 34) / ZOOM_CHASE_TAU_MS);
}

// How far a free-panned map can be zoomed in: well past the usual 220x (to about 5cm a pixel) so that places
// a few metres apart (whose pins and badges are at least a tappable 44px each) can fully separate, and never
// below where the camera already is, so zooming in cannot shrink a framing that is past the ceiling.
const FREE_PAN_ZOOM_CEILING_FACTOR = 48;
function freePanScaleCeiling(current) {
  // Scales are in device pixels and a pin is about 50 CSS pixels wide, so the ceiling follows the pixel ratio.
  // From the forest-wide fit, not the last camera fit: a town or place frame is tighter, and would put the ceiling out of reach.
  const base = state.baseFitScale > 0 ? state.baseFitScale : state.fitScale;
  return Math.max(base * 220 * FREE_PAN_ZOOM_CEILING_FACTOR * Math.max(1, pixelRatio()), current);
}

// How far a free-panned map can be zoomed out: the forest-wide framing at 0.65x, but never so far that the
// farthest corner of the visible map (bestVisibleCanvasRect) of a flat map is beyond PAN_REACH_MAX_METRES (js/nav.js), so
// the pan-reach scan of a settled flat view covers the whole visible map. The floor does not depend on the tilt: a tilted map zooms out as
// far as a flat one (the tilt follows how the phone is held, so a tilt-dependent floor made the pinch out work
// only sometimes). The ground a tilted view draws towards the horizon is further away, and the scan follows it
// there instead (panReachFromViewport). Never above where the camera already is, so zooming out cannot snap
// the view in.
// `latitude` (optional) judges the floor at that latitude instead of the screen centre's.
function freePanScaleFloor(current, latitude) {
  // Never so far out that the drawn extent (with its pan margin) stops filling the visible map: that only shows blank canvas.
  const base = Math.max(state.fitScale * 0.65, panExtentFitScale());
  const width = state.canvasLogicalWidth;
  const height = state.canvasLogicalHeight;
  if (!(width > 0 && height > 0)) return Math.min(base, current);
  // The visible map (the canvas less the sheet and nav bar, or the panel), not the whole canvas: the scan covers what is
  // visible, and what the sheet hides need not be within reach.
  const rect = panVisibleRect();
  let lat = state.userLocation ? state.userLocation.latitude : 51.66;
  if (Number.isFinite(latitude)) {
    lat = latitude;
  } else {
    const centre = screenToWorld(rect.x + rect.width / 2, rect.y + rect.height / 2);
    if (centre && Number.isFinite(centre.x) && Number.isFinite(centre.y)) {
      const at = unprojectPoint(centre);
      if (Number.isFinite(at.latitude)) lat = at.latitude;
    }
  }
  const covered = (Math.hypot(rect.width, rect.height) / 2) * metresPerWorldUnit(lat) / PAN_REACH_MAX_METRES;
  return Math.min(Math.max(base, covered), current);
}

// The pan limit keeps the visible map from running off the edge of what is drawn (state.bounds: the trees, places and
// layers left after the reach prune). Per side the visible map may extend past that extent by a margin of this share
// of its own size, so the same share of the screen is always left at any zoom. See clampViewportToPanBounds().
const PAN_MARGIN_FRACTION = 0.08;
// Only so a zero-sized view never divides by zero; far below anything a screen shows (world units are degrees).
const PAN_MARGIN_FLOOR = 1e-9;

// One axis of the limit, in world units. `view0..view1` is the visible range, and `ext0..ext1` the drawn extent. Returns the margin, the allowed range (lo..hi), whether the extent plus margin fits
// inside the view (then it is centred, with no free pan on this axis) and the view's offset from that centre.
// Pure, so the shape of the limit can be checked without a map.
function panAxisLimits(view0, view1, ext0, ext1) {
  const size = Math.max(view1 - view0, PAN_MARGIN_FLOOR);
  const margin = PAN_MARGIN_FRACTION * size;
  const lo = ext0 - margin;
  const hi = ext1 + margin;
  return { margin, lo, hi, fits: hi - lo <= size, offset: (view0 + view1) / 2 - (lo + hi) / 2 };
}

// How far a gesture that begins already past the limit may stay past it: per side, how far the view's edge is beyond
// the margin line, as a share of the view's size (so zooming out, which widens the view, does not pull it back). It is
// never moved back, only stopped from going further out. The same two numbers are kept whether or not the extent plus
// margin fits inside the view, so the limit stays continuous as a zoom carries the view across that threshold.
function panAxisAllowance(view0, view1, ext0, ext1) {
  const limits = panAxisLimits(view0, view1, ext0, ext1);
  const size = Math.max(view1 - view0, PAN_MARGIN_FLOOR);
  return { lo: Math.max(0, limits.lo - view0) / size, hi: Math.max(0, view1 - limits.hi) / size };
}

// The shift (world units, added to the visible range) that satisfies the limit on one axis: 0 when it already does.
// The start of the view may lie between `limits.lo - allowance.lo` and `limits.hi - size + allowance.hi`; when the
// extent plus margin fits in the view (no free pan) that range is empty or tiny and the view goes to its middle, which
// is the extent centred when there is no allowance. The centre is always reachable, so a view past the limit can
// come back to it. Every part is continuous in the view's size, so a zoom across the fit threshold moves the allowed
// range gradually.
function panAxisShift(view0, view1, ext0, ext1, allowance) {
  const allow = allowance || { lo: 0, hi: 0 };
  const limits = panAxisLimits(view0, view1, ext0, ext1);
  const size = Math.max(view1 - view0, PAN_MARGIN_FLOOR);
  const low = limits.lo - Math.max(0, Number(allow.lo) || 0) * size;
  const high = limits.hi - size + Math.max(0, Number(allow.hi) || 0) * size;
  const centre = (limits.lo + limits.hi) / 2 - size / 2;
  let from = low;
  let to = high;
  if (low > high) from = to = (low + high) / 2;
  from = Math.min(from, centre);
  to = Math.max(to, centre);
  // The forest-wide screens (the places map, the all-walks page) fit the forest in the view, so the limit above would pin the
  // narrow axis to its middle and the map would feel stuck. Here the reader may slide the forest until a share of it is still in view.
  if (panLooseFitActive() && limits.hi - limits.lo <= size) {
    from = Math.min(from, ext0 - size * (1 - PAN_LOOSE_KEEP_FRACTION));
    to = Math.max(to, ext1 - size * PAN_LOOSE_KEEP_FRACTION);
  }
  if (view0 < from) return from - view0;
  if (view0 > to) return to - view0;
  return 0;
}

// How much of the view the forest keeps when it is slid across it on the forest-wide screens (see panAxisShift).
const PAN_LOOSE_KEEP_FRACTION = 0.4;
function panLooseFitActive() {
  return Boolean(state.townChoosing || walksPageSurvey());
}

// A { minX, minY, maxX, maxY } box grown by `by` world units on every side.
function growWorldBox(box, by) {
  return { minX: box.minX - by, minY: box.minY - by, maxX: box.maxX + by, maxY: box.maxY + by };
}

// Nothing farther than this from the forest outline itself is part of the map: not drawn, not selectable, not found by
// Search and not counted in Nearby. It keeps stray far-off data (a grazing paddock or a collar well away from the
// forest, a mis-geocoded place, a road running on for miles) from stretching the map or turning up in results.
// Separate from the pan margin above. The shape is the outline (every vertex and edge) grown by this distance, not its
// bounding box, so the corners of the box, far from any forest, are not on the map. 3.5 km keeps everything shipped that
// lies near the forest (the farthest of it, a folklore site, is about 3.1 km from the outline) and drops everything
// 5.7 km or more away.
const MAP_REACH_MARGIN_METRES = 3500;
// The shape is held as a grid of cells this wide (the margin is a whole number of them): a cell is in reach when it lies
// within the margin of a cell the outline passes through, so the edge of the reach is exact to about one cell.
const MAP_REACH_CELL_METRES = 250;

// The reach shape, from the forest outline layer alone (state.bounds also takes in every place, so it would always
// contain them): { box, originX, originY, cell, width, height, mask }. null until that layer has loaded, when
// nothing is judged. Built once per outline.
let _mapReachCache = { data: null, shape: null };
function mapReachShape() {
  const layer = (state.layers || []).find((entry) => entry.key === "forest");
  const data = layer && layer.data;
  if (!data) return null;
  if (_mapReachCache.data === data) return _mapReachCache.shape;
  _mapReachCache = { data, shape: buildMapReachShape(data) };
  return _mapReachCache.shape;
}

function buildMapReachShape(data) {
  const box = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  const lines = [];
  const collect = (coordinates) => {
    if (!Array.isArray(coordinates)) return;
    if (typeof coordinates[0] === "number") return;
    if (Array.isArray(coordinates[0]) && typeof coordinates[0][0] === "number") {
      const line = [];
      for (const [longitude, latitude] of coordinates) {
        const point = projectLonLat(longitude, latitude);
        if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) continue;
        line.push(point);
        box.minX = Math.min(box.minX, point.x);
        box.maxX = Math.max(box.maxX, point.x);
        box.minY = Math.min(box.minY, point.y);
        box.maxY = Math.max(box.maxY, point.y);
      }
      lines.push(line);
      return;
    }
    for (const part of coordinates) collect(part);
  };
  for (const feature of data.features || []) collect(feature.geometry && feature.geometry.coordinates);
  if (!Number.isFinite(box.minX)) return null;
  const middle = unprojectPoint({ x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 });
  const cell = metresToWorldUnits(MAP_REACH_CELL_METRES, middle.latitude);
  const radius = Math.round(MAP_REACH_MARGIN_METRES / MAP_REACH_CELL_METRES);
  const originX = box.minX - (radius + 1) * cell;
  const originY = box.minY - (radius + 1) * cell;
  const width = Math.ceil((box.maxX - box.minX) / cell) + 2 * radius + 3;
  const height = Math.ceil((box.maxY - box.minY) / cell) + 2 * radius + 3;
  // The cells the outline passes through: each edge is sampled every half cell.
  const marked = new Uint8Array(width * height);
  const mark = (x, y) => { marked[Math.floor((y - originY) / cell) * width + Math.floor((x - originX) / cell)] = 1; };
  for (const line of lines) {
    if (line.length === 1) mark(line[0].x, line[0].y);
    for (let i = 1; i < line.length; i += 1) {
      const from = line[i - 1];
      const to = line[i];
      const steps = Math.max(1, Math.ceil(Math.max(Math.abs(to.x - from.x), Math.abs(to.y - from.y)) / (cell / 2)));
      for (let step = 0; step <= steps; step += 1) mark(from.x + ((to.x - from.x) * step) / steps, from.y + ((to.y - from.y) * step) / steps);
    }
  }
  // Grow them by the margin: each marked cell turns on a disc of cells, kept as one run per row (a difference array).
  const half = [];
  for (let dy = -radius; dy <= radius; dy += 1) half.push(Math.floor(Math.sqrt(radius * radius - dy * dy)));
  const stride = width + 1;
  const diff = new Int32Array(stride * height);
  for (let cy = 0; cy < height; cy += 1) {
    for (let cx = 0; cx < width; cx += 1) {
      if (!marked[cy * width + cx]) continue;
      for (let dy = -radius; dy <= radius; dy += 1) {
        const row = cy + dy;
        if (row < 0 || row >= height) continue;
        diff[row * stride + Math.max(0, cx - half[dy + radius])] += 1;
        diff[row * stride + Math.min(width, cx + half[dy + radius] + 1)] -= 1;
      }
    }
  }
  const mask = new Uint8Array(width * height);
  for (let row = 0; row < height; row += 1) {
    let open = 0;
    for (let cx = 0; cx < width; cx += 1) {
      open += diff[row * stride + cx];
      if (open > 0) mask[row * width + cx] = 1;
    }
  }
  return { box: growWorldBox(box, radius * cell), originX, originY, cell, width, height, mask };
}

// The outer bounds of the reach shape (the outline's box grown by the margin), or null before the outline has loaded.
// Everything in reach lies inside it; the shape itself is much smaller at the corners.
function mapReachBox() {
  const shape = mapReachShape();
  return shape ? shape.box : null;
}

// Whether a world point lies within the reach `shape` (true for no shape, or no point). The shape is resolved once by a
// caller that judges many points (mapReachShape()), not looked up per point.
function pointWithinReachShape(shape, point) {
  if (!shape || !point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return true;
  const column = Math.floor((point.x - shape.originX) / shape.cell);
  const row = Math.floor((point.y - shape.originY) / shape.cell);
  if (column < 0 || row < 0 || column >= shape.width || row >= shape.height) return false;
  return shape.mask[row * shape.width + column] === 1;
}

// Whether a world point lies within the reach (true while the forest outline has not loaded, or for no point).
function withinMapReach(point) {
  return pointWithinReachShape(mapReachShape(), point);
}

// Whether any vertex of a GeoJSON geometry (a grazing paddock, a building, a river) lies within the reach: only one
// lying wholly beyond it is dropped, so a long one that runs out of the reach is kept whole. Stops at the first vertex
// in reach, and does not project vertices outside the shape's outer box.
function geometryWithinMapReach(geometry, shape = mapReachShape()) {
  if (!shape || !geometry || !geometry.coordinates) return true;
  let seen = false;
  const found = (value) => {
    if (!Array.isArray(value)) return false;
    if (typeof value[0] === "number" && typeof value[1] === "number") {
      seen = true;
      const point = projectLonLat(value[0], value[1]);
      if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return false;
      if (point.x < shape.box.minX || point.x > shape.box.maxX || point.y < shape.box.minY || point.y > shape.box.maxY) return false;
      return pointWithinReachShape(shape, point);
    }
    for (const part of value) if (found(part)) return true;
    return false;
  };
  return found(geometry.coordinates) || !seen;
}

// A road or path (js/normalize.js: .segments of projected points, .bbox, and for paths .totalLength and a label anchor)
// cut at the reach: only the runs of its points within it stay. The item itself when none is cut, null when nothing is
// left. A road's address key is made from its bounds, so the cut copy keeps the one it had before (an old #road link
// and a selected road still find it). Cheap enough to run on every road as it loads (one grid lookup per point).
function clipLineItemToMapReach(item, shape = mapReachShape()) {
  if (!item || !Array.isArray(item.segments) || !shape) return item;
  const runs = [];
  let cut = false;
  for (const segment of item.segments) {
    let run = [];
    for (const point of segment) {
      if (pointWithinReachShape(shape, point)) {
        run.push(point);
      } else {
        cut = true;
        if (run.length >= 2) runs.push(run);
        run = [];
      }
    }
    if (run.length >= 2) runs.push(run);
    else if (run.length) cut = true;
  }
  if (!cut) return item;
  if (!runs.length) return null;
  const bbox = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  let totalLength = 0;
  for (const run of runs) {
    for (let i = 0; i < run.length; i += 1) {
      bbox.minX = Math.min(bbox.minX, run[i].x);
      bbox.maxX = Math.max(bbox.maxX, run[i].x);
      bbox.minY = Math.min(bbox.minY, run[i].y);
      bbox.maxY = Math.max(bbox.maxY, run[i].y);
      if (i > 0) totalLength += Math.hypot(run[i].x - run[i - 1].x, run[i].y - run[i - 1].y);
    }
  }
  const next = { ...item, segments: runs, bbox };
  if (!next.key && typeof roadHashKey === "function") next.key = roadHashKey(item);
  if ("totalLength" in item) {
    next.totalLength = totalLength;
    const anchor = typeof pathLabelAnchor === "function" ? pathLabelAnchor(next) : null;
    if (anchor) {
      const lonLat = unprojectPoint(anchor);
      next.point = anchor;
      next.latitude = lonLat.latitude;
      next.longitude = lonLat.longitude;
    }
  }
  return next;
}

// A list of roads or paths cut at the reach; the same array when nothing is cut.
function clipLineItemsToMapReach(list) {
  const shape = mapReachShape();
  if (!Array.isArray(list) || !shape) return list;
  let changed = false;
  const next = [];
  for (const item of list) {
    const clipped = clipLineItemToMapReach(item, shape);
    if (clipped !== item) changed = true;
    if (clipped) next.push(clipped);
  }
  return changed ? next : list;
}

// A list of raw GeoJSON features (environment, buildings) without those lying wholly beyond the reach (one with any
// vertex inside stays whole, so a long river can still draw past it); the same array when none goes.
function clipFeaturesToMapReach(list) {
  const shape = mapReachShape();
  if (!Array.isArray(list) || !shape) return list;
  const next = list.filter((feature) => geometryWithinMapReach(feature && feature.geometry, shape));
  return next.length === list.length ? list : next;
}

// Drops what lies beyond the reach from the live data, keeping each array as it was when nothing goes (so caches
// keyed on it stay valid). Run as each source lands and once the forest outline arrives.
function pruneBeyondMapReach({ trees = true, landmarks = true, cows = true, lines = false } = {}) {
  const shape = mapReachShape();
  if (!shape) return false;
  // Search indexes these arrays; replacing one makes the built index stale until it is rebuilt off the tap.
  const searchSourcesBefore = [state.trees, state.landmarks, state.paths, state.roads, state.waterFeatures, state.environmentFeatures];
  let changed = false;
  const keep = (list, keepOne) => {
    if (!Array.isArray(list)) return list;
    const next = list.filter(keepOne);
    if (next.length === list.length) return list;
    changed = true;
    return next;
  };
  if (trees) state.trees = keep(state.trees, (tree) => pointWithinReachShape(shape, tree.point));
  if (landmarks) state.landmarks = keep(state.landmarks, (place) => pointWithinReachShape(shape, place.point));
  if (cows) {
    state.cows = keep(state.cows, (cow) => pointWithinReachShape(shape, cow.point));
    state.cowPastures = keep(state.cowPastures, (pasture) => geometryWithinMapReach(pasture.geometry, shape));
    if (changed && state.userLocation) state.nearestCow = nearestCowTo(state.userLocation.latitude, state.userLocation.longitude);
  }
  if (lines) {
    // Roads, paths and the rest of the drawn ground are cut at the reach too, so little is drawn beyond what the pan
    // limit lets the view reach (a river or building with any vertex in reach stays whole). They are not counted in
    // `changed`: a road is only ever selected by a tap. Water features are, since one can be the open selection (it
    // has a point, like a place; leaveSelectionBeyondMapReach handles it) and then Nearby is shown instead. The caller redraws (notifyInteractiveDataChange).
    state.roads = clipLineItemsToMapReach(state.roads);
    state.paths = clipLineItemsToMapReach(state.paths);
    state.waterFeatures = keep(state.waterFeatures, (water) => pointWithinReachShape(shape, water.point));
    state.environmentFeatures = clipFeaturesToMapReach(state.environmentFeatures);
    state.buildingFeatures = clipFeaturesToMapReach(state.buildingFeatures);
  }
  if (changed) leaveSelectionBeyondMapReach();
  const searchSourcesAfter = [state.trees, state.landmarks, state.paths, state.roads, state.waterFeatures, state.environmentFeatures];
  if (searchSourcesAfter.some((array, index) => array !== searchSourcesBefore[index])) {
    delete document.documentElement.dataset.searchIndexReady;
    prepareNavScreensWhenIdle();
  }
  return changed;
}

// A selection (and its panel and route) whose place was just dropped has nothing left to show: go back to Nearby,
// as a link to a place that is not in the data does, rather than leave a panel for something that is off the map.
function leaveSelectionBeyondMapReach() {
  const selected = state.selected;
  if (!selected || !selected.item || !selected.item.point) return;
  if (selected.type !== "landmark" && selected.type !== "tree" && selected.type !== "town-tree" && selected.type !== "cow" && selected.type !== "water") return;
  if (withinMapReach(selected.item.point)) return;
  if (typeof applyRoute !== "function") return;
  if (mapSetupModalActive()) {
    // First-run setup is open over the map: applyRoute would dismiss it, which a place going missing must not do.
    // Clear the selection and show Nearby behind the dialog, writing no history.
    // The dialog is the filters screen: its address (/nearby/filter) stays, so the flag is kept through the Nearby redraw.
    const setupIsFiltersScreen = Boolean(state.filterScreenOpen);
    routeApplyDepth += 1;
    try {
      clearSelectionForNearby();
      state.clusterZoomed = false;
      exitClusterExpansion();
      selectOverview(false);
      state.filterScreenOpen = setupIsFiltersScreen;
    } finally {
      routeApplyDepth -= 1;
    }
  } else {
    // Leave as a link to Nearby does (applyRoute writes no history).
    applyRoute("");
  }
  // Then rewrite the address bar in place, also while booting when the router writes nothing, so Back never returns
  // to the place that is no longer on the map.
  if (typeof replaceUrlWithCurrentScreenRoute === "function") replaceUrlWithCurrentScreenRoute();
}

// The visible map the limit is judged on, for all four sides: the canvas less what the inspector covers (the right of a
// desktop screen, the foot of a phone's), the same rect the app fits to, so an edge is judged where the reader sees it
// and not behind the panel.
function panVisibleRect() {
  // Read from the page's layout, not from the per-frame cache: the sheet can have been raised, lowered or
  // minimised since the last frame (and no frame is drawn while the limit holds the map still), and a stale rect
  // would judge the limit against the wrong part of the screen. The read (a forced layout) is shared by the limit, the
  // floor and the fit scale of one gesture step: it is kept until the end of the current task, or until
  // forgetPanVisibleRect() when the sheet or the canvas has just been changed (the code that changes them calls it). When it differs from what the
  // frame cache holds, the cache and the tilt projection derived from it are dropped together (js/tilt.js).
  if (_panVisibleRectMemo) return _panVisibleRectMemo;
  const before = _overlapRectCache;
  _overlapRectCache = undefined;
  const rect = bestVisibleCanvasRect();
  if (before !== undefined && !sameCanvasRect(before, _overlapRectCache === undefined ? null : _overlapRectCache)) {
    _tiltProjectionCache = undefined;
  }
  _panVisibleRectMemo = rect;
  Promise.resolve().then(() => { _panVisibleRectMemo = null; });
  return rect;
}

// The sheet height, the minimised state or the canvas has just changed: the next judgement reads the layout afresh.
function forgetPanVisibleRect() {
  _panVisibleRectMemo = null;
}

function sameCanvasRect(a, b) {
  if (!a || !b) return !a && !b;
  return Math.abs(a.x - b.x) < 0.5 && Math.abs(a.y - b.y) < 0.5
    && Math.abs(a.width - b.width) < 0.5 && Math.abs(a.height - b.height) < 0.5;
}

function panVisibleRectKey() {
  const rect = panVisibleRect();
  return [rect.x, rect.y, rect.width, rect.height].map(Math.round).join(",");
}

// The visible map's range on each axis in world units, with the drawn extent (flat map, no
// rotation); null when it cannot be judged.
function panLimitGeometry() {
  const extent = state.bounds;
  if (!extent || !Number.isFinite(extent.minX) || !Number.isFinite(extent.maxX)) return null;
  if (!(state.canvasLogicalWidth > 0 && state.canvasLogicalHeight > 0) || !(state.viewport.scale > 0)) return null;
  const rect = panVisibleRect();
  const topLeft = rawScreenToWorld(rect.x, rect.y);
  const bottomRight = rawScreenToWorld(rect.x + rect.width, rect.y + rect.height);
  if (![topLeft.x, topLeft.y, bottomRight.x, bottomRight.y].every(Number.isFinite)) return null;
  return { extent, x: [topLeft.x, bottomRight.x], y: [topLeft.y, bottomRight.y], rectKey: [rect.x, rect.y, rect.width, rect.height].map(Math.round).join(",") };
}

// Called as a user gesture (drag, pinch, wheel zoom) begins: a view that is already past the limit (a fly-to, a map
// fitted to something near the edge) may stay that far out, and the limit only stops it going further.
function beginPanLimitGesture() {
  state.panLimitPrevious = null;
  const g = panLimitGeometry();
  state.panOutsideAllowance = g
    ? {
      x: panAxisAllowance(g.x[0], g.x[1], g.extent.minX, g.extent.maxX),
      y: panAxisAllowance(g.y[0], g.y[1], g.extent.minY, g.extent.maxY),
      rectKey: g.rectKey,
    }
    : null;
}

// The drawn extent (state.bounds) is recomputed as sources land; a gesture in progress judged the old one, so it judges
// the new one from where the view is now (a view the new extent leaves past the limit is not moved, only held).
function refreshPanLimitAfterBoundsChange() {
  if (state.dragging || state.freePanPinch || state.zoomChase) beginPanLimitGesture();
  // The extent the fill floor is measured against has changed: a forest-wide screen already framed may now sit below it.
  refitFramesIfOff();
}

// The scale below which the whole drawn extent, with its margin, fits in the visible map on its tighter axis: zooming
// out further only shrinks it into blank canvas on both axes. (The other axis may show blank beyond the margin by then:
// the extent and the screen differ in shape, and a floor that filled both would hide part of the forest.) 0 when it
// cannot be judged.
function panExtentFitScale() {
  return extentFillScale(panVisibleRect());
}

// The sheet settled at a different height than the one the forest-wide fit assumed (or the window was resized): if the places map
// or the walks page now sits zoomed out past the fill scale, fit it again. Never acts at or above the floor, so a reader's own zoom
// and pan are left alone, and it settles in one step (the refit lands on the floor).
function refitFillScreenIfBelowFloor() {
  if (!state.dataLoaded || !(state.townChoosing || walksPageSurvey())) return;
  if (state.dragging || state.freePanPinch || state.zoomChase) return;
  // A map the reader has moved by hand stays where they left it.
  if (state.townChoosing ? state.townsCameraMoved : surveyCameraMovedByReader()) return;
  // A camera move in flight is on its way somewhere else; it is not cut short, and its end is judged on the next change.
  if (state.viewportAnimationFrame != null || state.viewportAnimationTo) return;
  const floor = panExtentFitScale();
  if (!(floor > 0) || state.viewport.scale >= floor * 0.999) return;
  // Fit directly (not through ensureOverviewTargetsVisible, which also opens a minimised sheet and needs a location).
  const choosing = state.townChoosing;
  fitToPoints(choosing ? allTownsFitPoints() : walksPageFitPoints(), false, {
    focusVisibleArea: true,
    assumeInspectorOpen: true,
    animate: !prefersReducedMotion(),
    customFocusRect: choosing ? undefined : walksPageFocusRect(),
    padding: choosing ? OVERVIEW_FIT_PADDING_PX : WALKS_PAGE_FIT_PADDING_PX,
    fillScreen: true,
  });
}

// A town's frame is the whole town in the map the sheet leaves. A late fix, heading, sheet height or toolbar change must never leave it
// cut off or off-centre: when the town's box is not inside the visible map, fit it again (never while the reader is moving the map
// or after they have, and never cutting a camera move short).
function townFrameOffScreen() {
  const scope = townFrameScope();
  if (!scope || state.townChoosing || state.selected || walkScreen()) return false;
  // Judged against the map as it is now (the settled sheet, measured, not predicted).
  forgetPanVisibleRect();
  townFocusLive = true;
  let rect;
  try { rect = townFocusRect(); } finally { townFocusLive = false; }
  if (!rect || !(rect.width > 0 && rect.height > 0)) return false;
  const points = (townChosenPoints(scope) || townFitPoints(scope)).map((point) => worldToScreen(point));
  const minX = Math.min(...points.map((p) => p.x)), maxX = Math.max(...points.map((p) => p.x));
  const minY = Math.min(...points.map((p) => p.y)), maxY = Math.max(...points.map((p) => p.y));
  const slack = Math.min(rect.width, rect.height) * 0.04;
  // A frame left much looser than the places it should hold (they arrived after the first fit): fit it again.
  if (maxX - minX < rect.width * 0.5 && maxY - minY < rect.height * 0.5) return true;
  if (minX < rect.x - slack || maxX > rect.x + rect.width + slack || minY < rect.y - slack || maxY > rect.y + rect.height + slack) return true;
  // Centred on the available map: the town's middle sits on the middle of that area.
  return Math.hypot((minX + maxX) / 2 - (rect.x + rect.width / 2), (minY + maxY) / 2 - (rect.y + rect.height / 2)) > slack;
}
function refitTownFrameIfOff() {
  if (!state.dataLoaded || !isOverviewScreenActive()) return;
  if (state.dragging || state.freePanPinch || state.zoomChase || state.freePan || manualCameraOverrideActive()) return;
  // A camera move still running (the first fit, easing in): look again once it has landed, not never.
  if (state.viewportAnimationFrame != null || state.viewportAnimationTo) { if (townFrameScope()) scheduleTownFrameCheck(); return; }
  // A sheet the reader has collapsed to see the map is left collapsed (the fit below would open it).
  if (els.inspector && els.inspector.classList.contains("minimized")) return;
  const scope = townFrameScope();
  // The reader has moved this town's map by hand: it stays where they left it.
  if (scope && scope.town && state.townCameraMovedFor === scope.town.slug) return;
  if (!townFrameOffScreen()) return;
  townFocusLive = true;
  try { ensureOverviewTargetsVisible({ animate: !prefersReducedMotion() }); } finally { townFocusLive = false; }
}
// A town frame is checked once its camera move and the sheet have settled (and after each fix, resize and sheet change), because the
// sheet's height is only known for certain then.
let townFrameCheckTimer = 0;
function scheduleTownFrameCheck() {
  if (townFrameCheckTimer) clearTimeout(townFrameCheckTimer);
  townFrameCheckTimer = setTimeout(() => { townFrameCheckTimer = 0; refitTownFrameIfOff(); }, 700);
}
function refitFramesIfOff() {
  refitFillScreenIfBelowFloor();
  refitTownFrameIfOff();
}

// The scale at which the drawn extent (state.bounds, less the pan margin) just fills `rect` on its shorter axis:
// zooming out past it only shows blank canvas. 0 when it cannot be judged.
function extentFillScale(rect) {
  const extent = state.bounds;
  if (!extent || !Number.isFinite(extent.minX) || !rect) return 0;
  const width = extent.maxX - extent.minX;
  const height = extent.maxY - extent.minY;
  if (!(width > 0 && height > 0 && rect.width > 0 && rect.height > 0)) return 0;
  const share = 1 - 2 * PAN_MARGIN_FRACTION;
  return Math.min((rect.width * share) / width, (rect.height * share) / height);
}

// Holds the visible map inside the drawn extent plus its margin, per axis (panAxisShift): the one limit that a drag, a
// pinch and a wheel zoom all end with (after the scale is set, because a zoom moves the edges too). Called from the
// user's own gestures only, never from a camera animation, so a fly-to or recentre is not fought. It moves the
// translation just far enough, so a drag past it simply stops and comes back as soon as the finger does. A heading-up
// rotation turns the map about the camera, so a translation is no longer a plain shift of the ground: that view is
// anchored to the walker and is left to its own reach.
function clampViewportToPanBounds() {
  if (navigationMapRotationDegrees() && mapRotationPivot()) return;
  const g = panLimitGeometry();
  if (!g) return;
  // The visible map changed since the gesture began (the sheet was raised or lowered): the view is judged against
  // the new rect, and what it is already past of that is allowed, as at the start of a gesture.
  if (!state.panOutsideAllowance || state.panOutsideAllowance.rectKey !== g.rectKey) {
    // What the view was past of the new rect is what it stood at before this step's movement: taking it from the moved
    // view would make the step's own overshoot the allowance (as a sheet changes height every frame, a drag could walk
    // off the data). With no earlier step the view as it is stands in.
    const moved = { tx: state.viewport.tx, ty: state.viewport.ty, scale: state.viewport.scale };
    if (state.panLimitPrevious) Object.assign(state.viewport, state.panLimitPrevious);
    beginPanLimitGesture();
    Object.assign(state.viewport, moved);
  }
  const allowance = state.panOutsideAllowance || {};
  const dx = panAxisShift(g.x[0], g.x[1], g.extent.minX, g.extent.maxX, allowance.x);
  const dy = panAxisShift(g.y[0], g.y[1], g.extent.minY, g.extent.maxY, allowance.y);
  state.viewport.tx -= dx * state.viewport.scale;
  state.viewport.ty -= dy * state.viewport.scale;
  state.panLimitPrevious = { tx: state.viewport.tx, ty: state.viewport.ty, scale: state.viewport.scale };
}

// The pan that keeps `world` under `screenPoint` at `scale`. A held heading-up rotation turns the map
// about the camera origin, which is itself moved by the pan, so that has to be solved for too.
function viewportTranslationFor(world, drawnPoint, scale) {
  // The viewport moves the flat map, which the tilt then projects, so the ground is pinned at the flat position
  // that the tilt draws at the requested point (the point itself when 3D is off).
  const screenPoint = tiltUnprojectCanvasPoint(drawnPoint.x, drawnPoint.y);
  const rotation = state.freePan || state.userHeading != null ? navigationMapRotationDegrees() : 0;
  const origin = rotation ? mapRotationPivot() : null;
  if (!rotation || !origin) {
    return { tx: screenPoint.x - world.x * scale, ty: screenPoint.y - world.y * scale };
  }
  const offset = rotateScreenPoint({ x: (world.x - origin.x) * scale, y: (world.y - origin.y) * scale }, { x: 0, y: 0 }, rotation);
  return { tx: screenPoint.x - origin.x * scale - offset.x, ty: screenPoint.y - origin.y * scale - offset.y };
}

function cancelZoomChase() {
  const chase = state.zoomChase;
  if (!chase) return;
  if (chase.frame != null) cancelAnimationFrame(chase.frame);
  state.zoomChase = null;
  endZoomGesture("mapWheel");
}

function stepZoomChase(dtMs) {
  const chase = state.zoomChase;
  if (!chase) return;
  const scale = state.viewport.scale;
  const gap = Math.log(chase.target / scale);
  const done = !Number.isFinite(gap) || Math.abs(gap) < ZOOM_CHASE_DONE_LOG_RATIO;
  const next = done ? chase.target : scale * Math.exp(gap * zoomChaseFraction(dtMs));
  state.viewport.scale = next;
  const to = viewportTranslationFor(chase.world, chase.screenPoint, next);
  state.viewport.tx = to.tx;
  state.viewport.ty = to.ty;
  clampViewportToPanBounds();
  requestDraw();
  if (done) {
    state.zoomChase = null;
    endZoomGesture("mapWheel");
    return;
  }
  chase.frame = requestAnimationFrame((timestamp) => {
    chase.frame = null;
    if (state.zoomChase !== chase) return;
    const dt = timestamp - chase.last;
    chase.last = timestamp;
    stepZoomChase(dt);
  });
}

function prefersReducedMotion() {
  return Boolean(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
}

// pinTransition:false is for a screen or tab switch (the camera moves to a new frame anyway): the pins just settle, with no
// 340 ms repaint burst and no two full pin lookups. A reader's own filter change keeps the animation.
// view: a set the address chose (a category page or link). Putting the reader's own set back is { persist: false,
// view: false }: saving it would write the current default as a choice for a reader who never made one.
function setOverviewFilters(nextFilters, { persist = true, view = !persist, render = true, railTap = false, pinTransition = true } = {}) {
  const previousFilters = state.overviewFilters;
  const sanitizedFilters = sanitizeOverviewFilters(nextFilters);
  const filtersChanged = previousFilters.length !== sanitizedFilters.length
    || previousFilters.some((filterKey, index) => filterKey !== sanitizedFilters[index]);
  // A change the reader makes to the live static list applies at once (see endNearbyHoldForInput); boot's own
  // quiet calls pass render:false and do not.
  if (render && filtersChanged) endNearbyHoldForInput();
  // Capture the currently visible pin set before changing state so the canvas renderer can
  // animate additions and removals by item identity. Initial boot calls this with render:false;
  // that path should remain a quiet data/setup render rather than replaying a filter animation.
  const previousPinLookup = render && pinTransition && filtersChanged && typeof buildNearbyIconLookup === "function"
    ? buildNearbyIconLookup()
    : null;
  state.overviewFilters = sanitizedFilters;
  if (filtersChanged) {
    const origin = state.nearbyAnchor || state.userLocation;
    state.nearbyFilterChangeOrigin = origin
      ? { latitude: origin.latitude, longitude: origin.longitude }
      : null;
  }
  // Marks the current filters as a view (a category landing or an old ?show= link) rather than the saved
  // set, so goToInitialView (the Nearby nav button) knows to put the saved filters back rather than carrying
  // a view over to the plain Nearby screen. A save (persist) or a restore clears it: a rail pick is a save.
  state.overviewFiltersEphemeral = view;
  if (!view) railLensActive = false;
  // Before the camera work below: secondary screens may reach a newly selected filter's nearest
  // match when it lies outside the walking radius (outOfRadiusFitPoints). Nearby stays framed on
  // the radius itself, even when its list is using an out-of-radius fallback entry.
  refreshOutOfRadiusReveal(previousFilters);
  if (previousPinLookup && typeof beginOverviewFilterPinTransition === "function") {
    beginOverviewFilterPinTransition(previousPinLookup);
  }
  if (persist) saveFilterState();
  syncLiveQueryStringForScreen();
  if (railTap) {
    syncRailUrl();
    railPatchPending = true;
  }
  // render:false -- boot()'s own call, before state.userLocation exists -- skips the render
  // this would otherwise force here: without it, selectOverview() ran once against no location
  // (activeFiltersShowFullListWithoutLocation()'s dataset-order full list) and then again
  // moments later once applyDefaultLocation()/applyLocationFix() actually resolved, replacing the
  // static server-rendered list with that unsorted one and then immediately replacing it again --
  // a visible double-flicker on every /nearby/<slug> landing. boot() always calls selectOverview()
  // itself right after, with the real state already in place, so the render here would just be
  // thrown away.
  if (!render) {
    requestDraw();
    return;
  }
  if (isOverviewScreenActive() && (!state.filterScreenOpen || mapSetupModalActive())) {
    selectOverview();
    if (filtersChanged && typeof announceNearbyResultStatus === "function") announceNearbyResultStatus();
    if (routeDefersFilterRefit) {
      // The route being applied (applyRouteFromUrl) frames its own destination under these filters;
      // fitting the old screen here first left a tween running that the route's fit then fought.
      filterRefitDeferred = true;
    } else {
      ensureOverviewTargetsVisible({ animate: true, durationMs: OVERVIEW_REFIT_ANIMATION_MS, deliberate: true });
    }
  }
  requestDraw();
}

function mapSetupModalActive() {
  const overlay = typeof document !== "undefined" ? document.getElementById("onboardingOverlay") : null;
  return Boolean(overlay && !overlay.hidden && overlay._onboardingActive);
}

function filterMeta(filterKey) {
  return FILTER_SUBFILTERS_BY_KEY.get(filterKey) || null;
}

// A brief squash as the highlight travels to another tab (css/inspector.css .nav-squash).
function squashNavHighlight(highlight) {
  highlight.classList.remove("nav-squash");
  void highlight.offsetWidth;
  highlight.classList.add("nav-squash");
  if (!highlight._navSquashEnd) {
    highlight._navSquashEnd = () => highlight.classList.remove("nav-squash");
    highlight.addEventListener("animationend", highlight._navSquashEnd);
  }
}

function navHighlightPosition(current) {
  const nav = current?.closest(".inspector-actions");
  const highlight = nav?.querySelector(".nav-highlight");
  if (!nav || !highlight || !current || current.hidden) return;

  const navRect = nav.getBoundingClientRect();
  const currentRect = current.getBoundingClientRect();
  const nextPosition = {
    // The highlight is absolutely positioned inside the nav's padding box, so the border is not part of its origin.
    x: currentRect.left - navRect.left - nav.clientLeft,
    y: currentRect.top - navRect.top - nav.clientTop,
    width: currentRect.width,
    height: currentRect.height,
  };
  const previousPosition = nav._navHighlightPosition;
  const movedToAnotherTab = Boolean(nav._navHighlightTarget && nav._navHighlightTarget !== current);
  if (movedToAnotherTab) squashNavHighlight(highlight);
  const positionIsUnchanged = previousPosition
    && Object.keys(nextPosition).every((key) => Math.abs(nextPosition[key] - previousPosition[key]) < 0.25);
  if (!positionIsUnchanged) {
    nav.style.setProperty("--nav-highlight-x", `${nextPosition.x}px`);
    nav.style.setProperty("--nav-highlight-y", `${nextPosition.y}px`);
    nav.style.setProperty("--nav-highlight-width", `${nextPosition.width}px`);
    nav.style.setProperty("--nav-highlight-height", `${nextPosition.height}px`);
    nav._navHighlightPosition = nextPosition;
  }
  nav._navHighlightTarget = current;
  // The first time it takes over from the tab's own box, which the page has from its first paint: it is simply there, in the same place.
  const still = previousPosition ? [] : [highlight, current].filter((el) => el.style);
  still.forEach((el) => { el.style.transition = "none"; });
  nav.classList.add("nav-has-highlight");
  if (still.length) void highlight.offsetWidth;
  still.forEach((el) => { el.style.transition = ""; });
}

// setNavScreenActive runs many times while the app boots, usually re-asserting the tab that is
// already highlighted. Measuring forces a layout each time, so a repeat for the tab the highlight
// already sits on is coalesced into one measurement on the next frame (a different tab, or the
// first highlight, still measures immediately).
function navHighlightPositionCoalesced(current) {
  const nav = current?.closest(".inspector-actions");
  if (!nav) return;
  if (nav._navHighlightTarget !== current || !nav.classList.contains("nav-has-highlight")
    || typeof requestAnimationFrame !== "function") {
    navHighlightPosition(current);
    return;
  }
  if (nav._navHighlightFrame) return;
  nav._navHighlightFrame = requestAnimationFrame(() => {
    nav._navHighlightFrame = 0;
    const active = nav.querySelector(":scope > .screen-active");
    if (active) navHighlightPosition(active);
  });
}

function previewNavScreenActive(current) {
  const nav = current?.closest(".inspector-actions");
  if (!nav || !current || current.hidden) return;
  nav.querySelectorAll(":scope > .nav-pressing").forEach((el) => el.classList.remove("nav-pressing"));
  current.classList.add("nav-pressing");
  nav._navHighlightPreviewTarget = current;
  navHighlightPosition(current);
}

function setNavScreenActive(current = null, { preserveHighlight = false } = {}) {
  // A route left while the keyboard was still animating must not inherit Search's compact sheet.
  if (current !== els.searchToggle && els.inspector?.classList.contains("search-keyboard-editing")) {
    document.getElementById("mapSearchInput")?.blur();
    clearReportKeyboardInset();
  }
  const nav = document.querySelector(".inspector-actions");
  const previewTarget = nav?._navHighlightPreviewTarget;
  const keepPressingTarget = previewTarget && (previewTarget === current || (preserveHighlight && !current))
    ? previewTarget
    : null;
  [els.nearbyToggle, els.exploreToggle, els.searchToggle, els.settingsToggle, els.reportToggle].forEach((el) => {
    if (!el) return;
    el.classList.toggle("screen-active", el === current);
    if (el !== keepPressingTarget) el.classList.remove("nav-pressing");
    el.classList.remove("active");
    if (el === current) el.setAttribute("aria-current", "page");
    else el.removeAttribute("aria-current");
  });
  if (current?.closest(".inspector-actions")) {
    nav._navHighlightPreviewTarget = null;
    if (previewTarget !== current) {
      navHighlightPositionCoalesced(current);
    } else if (!current.classList.contains("nav-pressing")) {
      current.classList.add("nav-pressing");
    }
  } else if (!preserveHighlight) {
    if (nav?._navHighlightPreviewTarget) nav._navHighlightPreviewTarget.classList.remove("nav-pressing");
    if (nav) {
      nav._navHighlightPreviewTarget = null;
      nav.classList.remove("nav-has-highlight");
    }
  }
}

// Map setup is a dialog over the screen it was opened from (Nearby or Settings), not a screen of its own:
// edits stay local to it until it closes, and every way of closing applies the staged set, so backing out
// never leaves a half-configured map behind. The exception is an empty set, which is discarded and the saved
// set kept. The /nearby/filter path still enters here.
// After a setup dialog closes, focus goes back to what opened it (the group icon that was tapped) when it is still there, otherwise to the rail's fold button; never to the page.
function restoreFocusAfterSetup(opener) {
  const nav = railNavElement();
  const key = opener && opener.dataset ? opener.dataset.railKey : null;
  const live = opener && opener.isConnected && opener.offsetParent !== null ? opener
    : nav && key ? nav.querySelector(`.rail-ico[data-rail-key="${key}"]`) : null;
  const target = live && live.offsetParent !== null ? live : nav && nav.querySelector(".rail-fold");
  if (target) target.focus({ preventScroll: true });
}

function openFilterSetup() {
  if (typeof showOnboarding !== "function") return;
  const overlay = document.getElementById("onboardingOverlay");
  if (!overlay || typeof overlay.querySelector !== "function" || !overlay.querySelector(".onboarding-content")) return;
  if (overlay._onboardingActive) return;

  if (typeof trackGaScreenView === "function") trackGaScreenView("Map setup");
  // Keep the route for bookmarks/history, but leave the Nearby inspector and its list rendered
  // underneath the modal. This is deliberately not a replacement screen.
  exitClusterExpansion();
  // The screen the dialog opens over (a landing, or plain Nearby). Opening the dialog pushes its own route,
  // so a close that saves nothing puts this URL back. The legacy /nearby/filter route has no screen of its
  // own to return to, so it closes to plain Nearby as it always has.
  const openedOverUrl = window.location.pathname === ROUTE_PATHS[ROUTE_FILTERS]
    ? null
    : `${window.location.pathname}${window.location.search}${window.location.hash}`;
  state.filterScreenOpen = true;
  const depthBefore = navDepth();
  setHashFromSelection(ROUTE_FILTERS);
  const setupDepth = navDepth() > depthBefore ? navDepth() : null;
  const opener = document.activeElement;

  showOnboarding().then((result) => {
    state.filterScreenOpen = false;
    // A save that arrives with the dialog opened over another screen (Settings) must not leave that screen
    // on the Nearby address (saveFilterSet rewrites it).
    const overNearby = isOverviewScreenActive();
    const saved = Array.isArray(result.filters) && applyStagedFilterSet(result.filters);
    if ((!saved || !overNearby) && openedOverUrl) writeHistoryEntry("replaceState", history.state, openedOverUrl);
    if (window.location.pathname === ROUTE_PATHS[ROUTE_FILTERS]) {
      replaceHashInPlace("");
    }
    // Opening the dialog added a history entry. Closed on it, step back off it, or the entry underneath would be
    // the same screen and the first Back would do nothing. (Closed by Back itself, the depth is already lower.)
    if (setupDepth !== null && navDepth() === setupDepth) dropSetupHistoryEntry();
    restoreFocusAfterSetup(opener);
  });
}

// The address Map setup left behind, waiting for the step back off its history entry to land.
let setupReturnUrl = null;

function dropSetupHistoryEntry() {
  setupReturnUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  history.back();
}

// Called first on every popstate (js/nav.js). True when this is that step back: the screen already shows what it
// should, so the entry landed on is only given that address and no route is applied.
function settleSetupHistoryReturn() {
  if (setupReturnUrl === null) return false;
  popstateDirection();
  writeHistoryEntry("replaceState", history.state, setupReturnUrl);
  setupReturnUrl = null;
  return true;
}

function openFiltersScreen() {
  openFilterSetup();
}

const NATIVE_DATA_STATUS_TEXT = {
  updated: "New map data downloaded. Close and reopen the app to see it.",
  current: "Map data is up to date.",
  failed: "Could not check for map updates. Try again when you have a connection.",
  unavailable: "Map updates are not available on this device.",
  skipped: "Map data is up to date.",
};

const SETTINGS_MERGE_MESSAGES = {
  merged: "Done: the other sign-in's coins and devices are now in this account.",
  same: "That sign-in is already part of this account, so there was nothing to merge.",
  failed: "Couldn't merge those sign-ins. Make sure you are still signed in here, then try again.",
};

// The outcome of a merge arrives in a short-lived cookie set by the sign-in callback. It is read and cleared
// once, then kept in memory for this page load: Settings can be drawn more than once while the app starts,
// and every draw must show it. A reload no longer has it.
let settingsMergeOutcome = "";
// The Community tab's own screen: what community checks are, your contributions, and a link on to
// the feedback form (openReportModal, a page of its own).
function communityScreenOpen() {
  return Boolean(state.selected && state.selected.type === "community");
}

// Community is gated (see communityEnabled): people without it get the Feedback page in its place, and the
// nav tab becomes the Feedback tab.
function openCommunityOrFeedback() {
  if (typeof dismissOnboarding === "function") dismissOnboarding();
  if (communityEnabled()) openCommunity(); else openReportModal();
}

function applyFeatureGates() {
  const tab = els.reportToggle;
  if (!tab) return;
  const on = communityEnabled();
  // The app icon's Walks quick action follows the same beta; until there is an answer the last one stands.
  Native.homeShortcuts.set({ walks: communityFeaturesKnown() ? walksEnabled() : null });
  // Tree alerts are part of the same beta.
  if (typeof treeAlertsRefresh === "function") {
    treeAlertsRefresh();
    treeAlertsRenderSettings();
  }
  // The Walks chip, tab, start pins and page belong to the same beta: shown with it, gone without it.
  const walksChanged = typeof setWalksFilterAvailable === "function" && setWalksFilterAvailable(on);
  if (!on && state.overviewFilters.includes(WALKS_FILTER_KEY)) setOverviewFilters(state.overviewFilters.filter((key) => key !== WALKS_FILTER_KEY), { persist: false, render: false });
  const walkScreenClosed = !on && Boolean(walkScreen());
  if (walksChanged && typeof walksFeatureChanged === "function") walksFeatureChanged();
  // A generated town page's list stays on screen until a real fix (its tab strip drawn for the beta being off): the Walks tab joins or leaves it in place.
  syncTownTabsStrip();
  // The walk screen is gone with the beta: back to Nearby, with the address saying so.
  if (walkScreenClosed) {
    goToInitialView(false);
    replaceHashInPlace("");
  } else if (!on && (communityFeaturesKnown() || communityFeaturesExhausted) && state.dataLoaded && !state.selected && launchRouteStillToApply()) {
    // (Before the data is in, boot runs this synchronously on a cached answer, ahead of the rest of this file, and the loader applies the launch link itself once the data lands.)
    // A /walks/<id> launch link waited for this answer: without the beta (or with no answer coming) it is not found.
    applySelectionFromHash(false);
  }
  // A /places/<town>/walks/ arrival waited for this answer: without the beta it is the town page.
  if (!on && communityFeaturesKnown() && (state.townTab === "walks" || state.walksPage)) applyShowFilterFromQuery();
  // ...and with it, the Walks tab it was waiting for shows the walks (the chip did not exist when the arrival chose its view).
  if (on && walksChanged && (state.townTab === "walks" || state.walksPage) && !state.overviewFilters.includes(WALKS_FILTER_KEY)) setOverviewFilters([WALKS_FILTER_KEY], { persist: false, render: true, pinTransition: false });
  drawCommunityTab(tab, on); // js/theme.js
  // The walks Siri and Spotlight offer come and go with the beta too.
  if (typeof scheduleNativeIndex === "function") scheduleNativeIndex();
  if (typeof syncSettingsSiriPhrases === "function") syncSettingsSiriPhrases();
  if (typeof communityNameSync === "function") communityNameSync();
  // The points total and the signed-in face belong to Community: shown with it, gone without it.
  if (typeof pointsHudSync === "function") pointsHudSync();
  // The Community screen is open for someone who no longer has it (the list changed): show Feedback instead.
  if (!on && communityScreenOpen()) {
    replaceHashInPlace(ROUTE_REPORT);
    openReportModal();
  }
}

function openCommunity() {
  if (typeof trackGaScreenView === "function") trackGaScreenView("Community");
  exitClusterExpansion();
  clearSelectionClusterRecord();
  state.selected = { type: "community", item: null };
  setInspectorSelectionChrome({ emoji: headerUiIconHtml("community"), showBack: true, preserveNavHighlight: true });
  setNavScreenActive(els.reportToggle);
  els.inspectorTools.hidden = true;
  els.inspectorTitle.textContent = "Community";
  els.inspectorType.textContent = COMMUNITY_HEADER_SUBTITLE;
  communityNoteVisit();
  transitionInspectorBody(communityScreenHtml(), routeScreenDirection());
  communityOpenContributions();
  springInspectorBack();
  updateCompassOverlay();
  syncHashFromSelection();
  requestDraw();
}

// Frames every mark the user has made (or the whole forest when there are none), not where they stand.
function fitCommunityOwnMarks(options = {}) {
  const points = communityMapMarks({ ownOnly: true }).map((mark) => projectLonLat(mark.lon, mark.lat));
  const fit = {
    focusVisibleArea: true,
    assumeInspectorOpen: true,
    animate: Boolean(options.animate),
    deliberate: Boolean(options.deliberate),
    durationMs: options.durationMs || OVERVIEW_TARGETS_DEFAULT_ANIMATION_MS,
    minScale: state.baseFitScale > 0 ? state.baseFitScale : undefined,
    padding: OVERVIEW_FIT_PADDING_PX,
  };
  // No marks of the reader's own: the forest as a whole is the home, framed in what the sheet leaves free of the map
  // (the whole-canvas fit put High Beach behind the Community sheet on a phone).
  if (!points.length) { fitToBounds(false, { ...fit, minScale: undefined }); return; }
  fitToPoints(points, false, fit);
}

// A tap on a group of marks on the Community screen zooms the camera in on it, to at least the scale where
// its members separate (clusterSplitScale, js/renderer.js), and stays on the screen: no selection, Nearby
// anchor, walking radius, expanded group or URL change, unlike a Nearby group tap (focusNearbyOnClusterGroup).
// `deliberate` snaps under reduced motion like every user-triggered move.
function zoomToCommunityCluster(cluster) {
  const points = expandedClusterFitPoints(cluster);
  if (!points.length) return;
  const base = state.baseFitScale > 0 ? state.baseFitScale : state.viewport.scale;
  // Past the usual 220x like a free-panned map (FREE_PAN_ZOOM_CEILING_FACTOR), so marks a metre or two apart
  // still separate; never below where the camera already is, so a tap cannot zoom out.
  const ceiling = Math.max(clusterTapScaleCeiling(), state.viewport.scale);
  if (tiltActive() && state.userLocation) {
    zoomToCommunityClusterTilted(cluster, points, base, ceiling * COMMUNITY_CLUSTER_TILT_CEILING_FACTOR);
    return;
  }
  // Frame every member of the group on the visible map (fitToPoints), at no less than the scale where its members stop forming
  // one marker (clusterSplitScale) and never below the current scale. Framing keeps every mark on screen; it does not promise a
  // full split, which a small group of marks near each other may need more zoom than framing gives.
  const split = clusterSplitScale(cluster, base, ceiling);
  fitToPoints(points, false, {
    focusVisibleArea: true,
    animate: true,
    deliberate: true,
    durationMs: OVERVIEW_TARGETS_DEFAULT_ANIMATION_MS,
    minScale: Math.max(state.viewport.scale, split || 0),
    maxScale: ceiling,
    padding: OVERVIEW_FIT_PADDING_PX,
  });
}

// Under tilt the ground is foreshortened and the perspective pivots on the user, so the flat split probe and
// flat fit neither separate the group nor keep it on screen. This is the same tap solved through the tilted
// camera in one move: the scale is the smallest at which the group separates as drawn tilted
// (clusterSplitScale with a tilted probe), and the pan puts the group's drawn centroid on the visible map's
// centre. The drawn offset is corrected and, because a free-panned map holds the tilt's pivot on the screen
// rather than on the camera, the correction is repeated a bounded number of times.
function tiltedCommunityFraming(points, scale, focus) {
  const centroid = {
    x: points.reduce((sum, p) => sum + p.x, 0) / points.length,
    y: points.reduce((sum, p) => sum + p.y, 0) / points.length,
  };
  const view = state.viewport;
  const saved = { scale: view.scale, tx: view.tx, ty: view.ty };
  try {
    view.scale = scale;
    view.tx = focus.x - centroid.x * scale;
    view.ty = focus.y - centroid.y * scale;
    // The tilt follows a pan rigidly while its pivot rides with the camera, so one correction lands it. In a free
    // pan the pivot is held on the screen instead, so the correction is repeated (bounded) until it settles.
    // The first tiltPivotScreenPoint call here also advances a running free-pan release ease and requests a
    // draw; that side effect is accepted.
    for (let step = 0; step < COMMUNITY_CLUSTER_TILT_SOLVE_STEPS; step += 1) {
      const drawn = worldToScreenForOverlayTilted(centroid);
      const errX = focus.x - drawn.x, errY = focus.y - drawn.y;
      if (Math.abs(errX) < 0.5 && Math.abs(errY) < 0.5) break;
      view.tx += errX;
      view.ty += errY;
    }
    return { scale, tx: view.tx, ty: view.ty };
  } finally {
    Object.assign(view, saved);
  }
}

function zoomToCommunityClusterTilted(cluster, points, base, ceiling) {
  const rect = bestVisibleCanvasRect();
  const focus = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
  const probeAt = (scale, run) => {
    const framing = tiltedCommunityFraming(points, scale, focus);
    const view = state.viewport;
    const saved = { scale: view.scale, tx: view.tx, ty: view.ty };
    try {
      Object.assign(view, framing);
      return run(worldToScreenForOverlayTilted, true);
    } finally {
      Object.assign(view, saved);
    }
  };
  const split = clusterSplitScale(cluster, base, ceiling, probeAt);
  // A little past the threshold so the regrouped layout does not sit on the edge of merging again.
  const scale = Math.min(ceiling, Math.max(state.viewport.scale, (split || 0) * COMMUNITY_CLUSTER_TILT_MARGIN));
  moveCamera(tiltedCommunityFraming(points, scale, focus), OVERVIEW_TARGETS_DEFAULT_ANIMATION_MS, undefined, {
    deliberate: true,
    focusPoint: focus,
  });
}
const COMMUNITY_CLUSTER_TILT_MARGIN = 1.15;
const COMMUNITY_CLUSTER_TILT_SOLVE_STEPS = 4;
// Foreshortening asks for more zoom than the flat ceiling allows.
const COMMUNITY_CLUSTER_TILT_CEILING_FACTOR = 8;

function communityScreenHtml() {
  return `${communityAccountHtml()}
    ${communityContributionsHtml()}
    ${communityActionsHtml()}
    ${communityLogSectionHtml()}
    ${communityLeaderboardHtml()}
    <a class="community-feedback-link" href="/feedback">
      <span class="community-feedback-icon">${communityIcon("help")}</span>
      <span class="community-feedback-text"><strong>Feedback</strong><span>Report a bug, send a comment or tell us what's missing</span></span>
      ${communityIcon("chevron")}
    </a>`;
}

const REPORT_PHOTO_MAX_BYTES = 3 * 1024 * 1024;

// Sends a feedback/report payload; if the device is offline, the request cannot reach the server, or
// the server is down for now (a 5xx or 408), it is parked in the outbox (js/outbox.js) and re-sent
// automatically, so the user is never asked to come back later. Only an answer the server gave on
// purpose (a 4xx with its own message) is shown as an error. Resolves {queued:true} or {response, data}.
// A send that has not answered within REPORT_SEND_TIMEOUT_MS is queued rather than awaited: on a weak
// signal the browser can hold a request for a long time, and the user should not wait on it. The
// server de-duplicates on requestId, so a request that does land late cannot file the report twice.
const REPORT_SEND_TIMEOUT_MS = 8000;

const REPORT_QUEUED_MESSAGE = "Saved. It will be sent automatically when you're back online.";
// This browser could not keep the report on disk (private window, storage blocked), so it only survives
// while the app stays open.
const REPORT_QUEUED_VOLATILE_MESSAGE = "Not sent yet. This browser can't save it, so keep the app open and it will send when you're back online.";
// The filter chip an overview entry is listed under. It names the entry's
// *type label*; the icon beside it comes from placeIconSlug, never from here.
//
// This used to restate the whole classification order itself, with a fourth
// vocabulary of its own, and returned "landmark" for anything the filter
// predicates did not claim. filterKindEmoji("landmark") is a bare pushpin
// glyph, which then won over landmarkEmoji() in the list -- so every gate,
// bench, toilet, bicycle stand, viewpoint, information board and picnic site
// was listed as a plain pin while the map drew its artwork beside it, and a
// memorial, museum or dig was listed under the generic castle.
function resolvePlaceKind(place) {
  return placeLabelFilterKey(place) || "landmark";
}

// Identifies an entry across every type, for de-duplication. The row's own key (overviewEntryKey) is only unique within its type.
function overviewDedupeKey(entry) {
  if (!entry || !entry.item) return "";
  if (entry.type === "tree") return `tree:${treeHashKey(entry.item)}`;
  if (entry.type === "town-tree") return `towntree:${entry.item.id}`;
  if (entry.type === "cow") return `cow:${cowKey(entry.item)}`;
  if (entry.type === "path") return `path:${pathHashKey(entry.item)}`;
  if (entry.type === "water") return `water:${waterHashKey(entry.item)}`;
  return `place:${placeHashKey(entry.item)}`;
}

function uniqueSortedOverviewEntries(entries) {
  const unique = new Map();
  for (const entry of entries) {
    const key = overviewDedupeKey(entry);
    if (!key) continue;
    const existing = unique.get(key);
    if (!existing || entry.metres < existing.metres) unique.set(key, entry);
  }
  return Array.from(unique.values()).sort((a, b) => a.metres - b.metres);
}

// `townTrees: false` leaves out the beta public and protected trees: every total is taken that way, so a "trees" count stays the
// veteran one and never depends on which of their cells happen to be loaded.
function nearestOverviewEntriesForFilter(filterKey, latitude, longitude, limit, { townTrees = true } = {}) {
  if (filterKey === "trees") {
    const veteran = nearestTreesTo(latitude, longitude, limit).map(({ tree, metres }) => ({ kind: "tree", type: "tree", item: tree, metres }));
    if (!townTrees || !state.townTrees.length) return veteran;
    return veteran.concat(townTreeEntriesWithin(latitude, longitude, Infinity)).sort((a, b) => a.metres - b.metres).slice(0, limit);
  }
  if (filterKey === "cows") {
    return nearestCowsTo(latitude, longitude, limit).map(({ cow, metres }) => ({ kind: "cow", type: "cow", item: cow, metres }));
  }
  if (filterKey === "waymarked_trails") {
    return nearestWaymarkedPathsToUser(limit, latitude, longitude).map(({ path, metres }) => ({ kind: "waymarked_trails", type: "path", item: path, metres }));
  }
  if (filterKey === "ponds_streams") {
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return [];
    return nearestWaterFeaturesTo(latitude, longitude, limit).map(({ water, metres }) => ({ kind: "ponds_streams", type: "water", item: water, metres }));
  }
  return nearestPlacesByFilter(latitude, longitude, (place) => matchesPlaceFilter(place, filterKey), limit)
    .map(({ place, metres }) => ({ kind: filterKey, type: "landmark", item: place, metres }));
}

function nearestOverviewEntryForFilter(filterKey, latitude, longitude) {
  if (filterKey === "trees") {
    const nearest = nearestTreeTo(latitude, longitude);
    return nearest ? { kind: "tree", type: "tree", item: nearest.tree, metres: nearest.metres } : null;
  }
  if (filterKey === "cows") {
    const nearest = nearestCowTo(latitude, longitude);
    return nearest ? { kind: "cow", type: "cow", item: nearest.cow, metres: nearest.metres } : null;
  }
  if (filterKey === "waymarked_trails") {
    const nearest = nearestWaymarkedPathToUser(latitude, longitude);
    return nearest ? { kind: "waymarked_trails", type: "path", item: nearest.path, metres: nearest.metres } : null;
  }
  if (filterKey === "ponds_streams") {
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
    const nearest = nearestWaterFeatureTo(latitude, longitude);
    return nearest ? { kind: "ponds_streams", type: "water", item: nearest.water, metres: nearest.metres } : null;
  }
  const nearest = nearestPlaceByFilter(latitude, longitude, (place) => matchesPlaceFilter(place, filterKey));
  return nearest ? { kind: filterKey, type: "landmark", item: nearest.place, metres: nearest.metres } : null;
}

function nearestFallbackEntriesForActiveFilter(latitude, longitude) {
  const entries = [];
  for (const filterKey of pointFilterKeysForNearestFallback()) {
    const entry = nearestOverviewEntryForFilter(filterKey, latitude, longitude);
    if (entry) entries.push(entry);
  }
  return uniqueSortedOverviewEntries(entries);
}

function overviewItemsUnlimited(latitude, longitude, limit = state.nearestItemsCount) {
  const hasFilters = state.overviewFilters.length > 0;
  if (hasFilters) {
    const activePointFilters = getActivePointFilterKeys();
    if (!activePointFilters.length) return [];
    const entries = [];
    for (const filterKey of activePointFilters) {
      entries.push(...nearestOverviewEntriesForFilter(filterKey, latitude, longitude, limit));
    }
    return uniqueSortedOverviewEntries(entries);
  }
  const entries = [];
  entries.push(...nearestTreesTo(latitude, longitude, limit).map(({ tree, metres }) => ({ kind: "tree", type: "tree", item: tree, metres })));
  entries.push(...nearestCowsTo(latitude, longitude, limit).map(({ cow, metres }) => ({ kind: "cow", type: "cow", item: cow, metres })));
  entries.push(...nearestWaymarkedPathsToUser(limit, latitude, longitude).map(({ path, metres }) => ({ kind: "waymarked_trails", type: "path", item: path, metres })));
  entries.push(...nearestWaterFeaturesTo(latitude, longitude, limit).map(({ water, metres }) => ({ kind: "ponds_streams", type: "water", item: water, metres })));
  entries.push(...nearestPlacesByFilter(latitude, longitude, () => true, limit).map(({ place, metres }) => ({ kind: resolvePlaceKind(place), type: "landmark", item: place, metres })));
  return entries.sort((a, b) => a.metres - b.metres);
}

// overviewItemsForActiveFilter is the shared source of "what's within the walking radius"
// for the nearby list, the map pin lookup (buildNearbyIconLookup in js/renderer.js, called
// twice per animation frame), the overview route lines, and the camera fit -- all of which
// want the *complete* set of matches (so growing the radius via pinch or Settings actually
// reveals everything now inside it), not a truncated one. Recomputing that full distance
// scan from scratch on every draw() call was the actual freeze at a large radius (tens of
// thousands of trees within range), not the size of the result itself -- filtering the raw
// dataset is a few milliseconds even for the full ~25k trees (measured), it just shouldn't
// happen 60+ times a second when nothing that affects the result has changed. Memoize it
// instead, and let each *consumer* decide how much of the full list it actually needs to
// render (see the .slice() calls in overviewNearestHtml and overviewRouteTargets).
let _overviewItemsCache = null;

// The cache key above covers everything that changes the *filter* (origin, radius, active
// filters, cow refresh) but not the underlying datasets themselves -- those only ever
// change once, at load, in the real app. The unit test harness reassigns state.trees/etc.
// to fresh arrays between test cases while reusing the same running module (so module-level
// caches like this one persist across tests), which a key built only from primitives can't
// see; comparing array references catches that too, at effectively no cost.
function overviewItemsDatasetsUnchanged(cache) {
  return cache.trees === state.trees
    && cache.townTrees === state.townTrees
    && cache.cows === state.cows
    && cache.landmarks === state.landmarks
    && cache.paths === state.paths
    && cache.waterFeatures === state.waterFeatures;
}

function storeOverviewItemsCache(cacheKey, result) {
  _overviewItemsCache = {
    key: cacheKey,
    result,
    outsideRadiusFallback: state.overviewOutsideRadiusFallback,
    trees: state.trees,
    townTrees: state.townTrees,
    cows: state.cows,
    landmarks: state.landmarks,
    paths: state.paths,
    waterFeatures: state.waterFeatures,
  };
  return result;
}

// While a cluster is expanded (state.clusterExpanded, set by focusNearbyOnClusterGroup on a map
// tap), the Nearby list reads straight from the tapped group's own items rather than running
// the ordinary within-radius scan below -- see that function's own comment for why a scan can't
// promise the list agrees with the badge's count. Builds the same {kind, type, item, metres}
// shape every other branch of overviewItemsForActiveFilter produces, so every downstream
// consumer (heads-up sort, the nearest-item cap, route targets) handles it exactly the same way.
function expandedClusterOverviewEntries(group, latitude, longitude) {
  const entries = [];
  const pushEntry = (itemType, item) => {
    if (itemType === "path") {
      entries.push({ kind: "waymarked_trails", type: "path", item, metres: distanceFromPointToPath(latitude, longitude, item) });
      return;
    }
    const metres = placeDistanceMetres(latitude, longitude, item);
    if (itemType === "tree") entries.push({ kind: "tree", type: "tree", item, metres });
    else if (itemType === "town-tree") entries.push({ kind: "tree", type: "town-tree", item, metres });
    else if (itemType === "cow") entries.push({ kind: "cow", type: "cow", item, metres });
    else if (itemType === "water") entries.push({ kind: "ponds_streams", type: "water", item, metres });
    else entries.push({ kind: resolvePlaceKind(item), type: "landmark", item, metres });
  };
  for (const [itemType, items] of Object.entries(clusterItemsByType(group))) {
    for (const item of items) pushEntry(itemType, item);
  }
  return entries.filter(entry => Number.isFinite(entry.metres)).sort((a, b) => a.metres - b.metres);
}

function overviewItemsForActiveFilter() {
  // nearbyOrigin() everywhere, Filter/Settings/Report included: those screens keep the browse anchor the
  // Nearby screen has, and it can be moved or reset from them (updateNearbyAnchorBar, js/nav.js). Reading
  // the raw GPS fix here instead would scan from wherever the user actually stands, not the browsed spot.
  // With no anchor set -- the usual case -- this is the GPS fix.
  // stableNearbyOrigin() (not the raw fix) because this candidate scan feeds the map's grouping -- a
  // few-metre GPS wobble re-scanning it was visible as pins jumping while the phone sat still
  // (see its own comment, js/nav.js).
  const origin = stableNearbyOrigin();
  if (!origin) return [];
  const { latitude, longitude } = origin;

  if (nearbyTooFar()) {
    state.overviewOutsideRadiusFallback = false;
    return [];
  }

  if (state.clusterExpanded) {
    state.overviewOutsideRadiusFallback = false;
    return expandedClusterOverviewEntries(state.clusterExpanded, latitude, longitude);
  }

  if (townCategoryPending()) {
    state.overviewOutsideRadiusFallback = false;
    return [];
  }

  if (walkingRadiusOff()) {
    state.overviewOutsideRadiusFallback = false;
    const townScope = townCategoryScope();
    // "All" is every match of the active filters, nearest first -- not a per-type top-N, which showed
    // fewer places than the radius did. A full-dataset sort per call would cost a frame (the renderer
    // asks twice per draw), so it is memoized like the in-radius scan below.
    const allOffers = typeof communityMovedOfferStamp === "function" ? communityMovedOfferStamp() : "";
    const allKey = `all|${townScope ? townScope.town.slug : ""}|${latitude}|${longitude}|${state.overviewFilters.join(",")}|${state.cowLastUpdatedAt}|${allOffers}`;
    if (_overviewItemsCache && _overviewItemsCache.key === allKey && overviewItemsDatasetsUnchanged(_overviewItemsCache)) {
      return _overviewItemsCache.result;
    }
    return storeOverviewItemsCache(allKey, townScope ? townScopeEntries(townScope, latitude, longitude) : overviewItemsUnlimited(latitude, longitude, Infinity));
  }

  // The trees on offer at a reported spot are part of what the list holds (communityReportedHereEntries).
  const movedOffers = typeof communityMovedOfferStamp === "function" ? communityMovedOfferStamp() : "";
  const cacheKey = `${latitude}|${longitude}|${state.walkingDistanceMinutes}|${state.overviewFilters.join(",")}|${state.cowLastUpdatedAt}|${movedOffers}`;
  if (_overviewItemsCache && _overviewItemsCache.key === cacheKey && overviewItemsDatasetsUnchanged(_overviewItemsCache)) {
    state.overviewOutsideRadiusFallback = _overviewItemsCache.outsideRadiusFallback;
    return _overviewItemsCache.result;
  }

  const maxMetres = walkingDistanceToMetres(state.walkingDistanceMinutes);
  const scanned = scanOverviewItemsAround(latitude, longitude, maxMetres);
  state.overviewOutsideRadiusFallback = scanned.outsideRadiusFallback;
  return storeOverviewItemsCache(cacheKey, scanned.entries);
}

// Items the list could hold with every category on, counted by the list's own machinery (per-filter scan, the same dedupe, reported-here
// trees) so "Show everything" reveals exactly the number the excluded line states.
function everythingInRadiusCount(latitude, longitude, maxMetres, filterKeys = everythingFilterKeys()) {
  const keys = getActivePointFilterKeys(new Set(filterKeys));
  const entries = [];
  for (const filterKey of keys) entries.push(...inRadiusEntriesForFilterKey(filterKey, latitude, longitude, maxMetres, { townTrees: false }));
  const unique = uniqueSortedOverviewEntries(entries);
  return (keys.includes("trees") ? withReportedHereEntries(unique, latitude, longitude, maxMetres) : unique).length;
}

// How many in-radius items the active category filters leave out of the Nearby list: everything inside the walking radius
// minus the active matches (fallback rows from outside the radius never count). Memoised on what the list's own scan is keyed on.
let _hiddenByFiltersCache = null;
function overviewHiddenByFiltersCount() {
  const origin = stableNearbyOrigin();
  if (!origin) return 0;
  const maxMetres = walkingDistanceToMetres(state.walkingDistanceMinutes);
  // A category landing lists the whole category at any distance, so its rows are not flagged out of radius: count the active
  // matches inside the walk by the same scan, so what "Show everything" adds is still measured against the same ring.
  const survey = categoryLandingSurvey();
  // The survey's shown count is a full in-radius scan, so it is taken only on a memo miss (it is a function of the key's inputs);
  // the non-survey count reads the list's own cached entries, which is cheap, and stays in the key.
  const listShown = survey ? null : overviewItemsForActiveFilter().filter((entry) => !entry.outOfRadius && entry.type !== "town-tree").length;
  const movedOffers = typeof communityMovedOfferStamp === "function" ? communityMovedOfferStamp() : "";
  const key = `${origin.latitude}|${origin.longitude}|${state.walkingDistanceMinutes}|${state.overviewFilters.join(",")}|${state.cowLastUpdatedAt}|${movedOffers}|${listShown}|${survey}`;
  if (_hiddenByFiltersCache && _hiddenByFiltersCache.key === key && overviewItemsDatasetsUnchanged(_hiddenByFiltersCache)) return _hiddenByFiltersCache.count;
  const shown = survey ? everythingInRadiusCount(origin.latitude, origin.longitude, maxMetres, state.overviewFilters) : listShown;
  const total = everythingInRadiusCount(origin.latitude, origin.longitude, maxMetres);
  _hiddenByFiltersCache = {
    key,
    count: Math.max(0, total - shown),
    trees: state.trees,
    townTrees: state.townTrees,
    cows: state.cows,
    landmarks: state.landmarks,
    paths: state.paths,
    waterFeatures: state.waterFeatures,
  };
  return _hiddenByFiltersCache.count;
}

// The scan behind a free-panned map's pins (state.panReach). settlePan (js/nav.js) runs it once the map
// has stopped, as a timer task, so the first draw after a settle only reads it; buildFullNearbyIconLookup
// (js/renderer.js) asks for it through panReachScanEntries, which scans again (as it always did) when what
// is stored is not for this reach, these filters, these cows and these datasets.
let _panReachScanCache = null;

function panReachScanKey(reach) {
  // The trees on offer at a reported spot are part of the scan (communityReportedHereEntries), as in the list's key.
  const movedOffers = typeof communityMovedOfferStamp === "function" ? communityMovedOfferStamp() : "";
  return `${reach.latitude}|${reach.longitude}|${reach.metres}|${state.overviewFilters.join(",")}|${state.cowLastUpdatedAt}|${movedOffers}`;
}

function panReachScanEntries(reach) {
  const key = panReachScanKey(reach);
  const cache = _panReachScanCache;
  if (cache && cache.key === key && overviewItemsDatasetsUnchanged(cache)) return cache.entries;
  // The map's reach is not the walking radius: it pins the town trees already held and fetches none.
  const entries = scanOverviewItemsAround(reach.latitude, reach.longitude, reach.metres, { loadTownTrees: false }).entries;
  _panReachScanCache = {
    key,
    entries,
    trees: state.trees,
    townTrees: state.townTrees,
    cows: state.cows,
    landmarks: state.landmarks,
    paths: state.paths,
    waterFeatures: state.waterFeatures,
  };
  return entries;
}

// Every item inside the walking radius, whatever the filters, nearest first (the filterless list, and the total the "excluded" line counts against).
function everythingEntriesAround(latitude, longitude, maxMetres, { loadTownTrees = true } = {}) {
  const entries = [];
  entries.push(
    ...townTreeEntriesWithin(latitude, longitude, maxMetres, { load: loadTownTrees }),
    ...nearbyTreesWithinDistance(latitude, longitude, maxMetres).map(({ tree, metres }) => ({
      kind: "tree",
      type: "tree",
      item: tree,
      metres,
    }))
  );
  entries.push(
    ...nearbyCowsWithinDistance(latitude, longitude, maxMetres).map(({ cow, metres }) => ({
      kind: "cow",
      type: "cow",
      item: cow,
      metres,
    }))
  );
  entries.push(
    ...nearbyWaymarkedPathsWithinDistance(latitude, longitude, maxMetres).map(({ path, metres }) => ({
      kind: "waymarked_trails",
      type: "path",
      item: path,
      metres,
    }))
  );
  entries.push(
    ...nearbyWaterFeaturesWithinDistance(latitude, longitude, maxMetres).map(({ water, metres }) => ({
      kind: "ponds_streams",
      type: "water",
      item: water,
      metres,
    }))
  );
  entries.push(
    ...nearbyPlacesByFilterWithinDistance(latitude, longitude, () => true, maxMetres).map(({ place, metres }) => ({
      kind: resolvePlaceKind(place),
      type: "landmark",
      item: place,
      metres,
    }))
  );
  return withReportedHereEntries(entries.sort((a, b) => a.metres - b.metres), latitude, longitude, maxMetres);
}

// The in-radius matches of one point filter, nearest first. The one place a filter key turns into a scan, shared by the list's
// own scan and the excluded line's total.
function inRadiusEntriesForFilterKey(filterKey, latitude, longitude, maxMetres, { townTrees = true, loadTownTrees = true } = {}) {
  if (filterKey === "trees") {
    return nearbyTreesWithinDistance(latitude, longitude, maxMetres).map(({ tree, metres }) => ({
      kind: "tree",
      type: "tree",
      item: tree,
      metres,
    })).concat(townTrees ? townTreeEntriesWithin(latitude, longitude, maxMetres, { load: loadTownTrees }) : []).sort((a, b) => a.metres - b.metres);
  } else if (filterKey === "cows") {
    return nearbyCowsWithinDistance(latitude, longitude, maxMetres).map(({ cow, metres }) => ({
      kind: "cow",
      type: "cow",
      item: cow,
      metres,
    }));
  } else if (filterKey === "waymarked_trails") {
    return nearbyWaymarkedPathsWithinDistance(latitude, longitude, maxMetres).map(({ path, metres }) => ({
      kind: "waymarked_trails",
      type: "path",
      item: path,
      metres,
    }));
  } else if (filterKey === "ponds_streams") {
    return nearbyWaterFeaturesWithinDistance(latitude, longitude, maxMetres).map(({ water, metres }) => ({
      kind: "ponds_streams",
      type: "water",
      item: water,
      metres,
    }));
  } else {
    return nearbyPlacesByFilterWithinDistance(latitude, longitude, (place) => matchesPlaceFilter(place, filterKey), maxMetres).map(({ place, metres }) => ({
      kind: filterKey,
      type: "landmark",
      item: place,
      metres,
    }));
  }
}

// The scan behind the Nearby list and the map pins: every match of the active filters within maxMetres
// of a point, nearest first, with the nearest few of any filter that has none marked outOfRadius.
// The list scans around the browse origin at the walking radius; the pins of a free-panned map
// scan around what is on screen (panReachEntries). Pure: no cache, no state written.
function scanOverviewItemsAround(latitude, longitude, maxMetres, { loadTownTrees = true } = {}) {
  const hasFilters = state.overviewFilters.length > 0;
  if (hasFilters) {
    const activePointFilters = getActivePointFilterKeys();
    if (!activePointFilters.length) {
      return { entries: [], outsideRadiusFallback: false };
    }
    const selectedEntries = [];
    const filterTypesWithResults = new Set();

    for (const filterKey of activePointFilters) {
      const entriesForFilter = inRadiusEntriesForFilterKey(filterKey, latitude, longitude, maxMetres, { loadTownTrees });

      if (entriesForFilter.length > 0) {
        selectedEntries.push(...entriesForFilter);
        filterTypesWithResults.add(filterKey);
      } else {
        // No items within radius for this filter - add nearest 3 as fallback.
        // outOfRadiusFilterKey records *which* filter went unanswered: entry.kind is the item's
        // own kind ("tree" for the "trees" filter), so it cannot be matched back to a filter key
        // on its own, and the camera reveal below needs exactly that mapping.
        const fallbackEntries = nearestOverviewEntriesForFilter(filterKey, latitude, longitude, 3);
        for (const entry of fallbackEntries) {
          entry.outOfRadius = true;
          entry.outOfRadiusFilterKey = filterKey;
          selectedEntries.push(entry);
        }
      }
    }

    const uniqueEntries = uniqueSortedOverviewEntries(selectedEntries);
    const sortedEntries = activePointFilters.includes("trees") ? withReportedHereEntries(uniqueEntries, latitude, longitude, maxMetres) : uniqueEntries;
    const hasAnyFallback = sortedEntries.some(entry => entry.outOfRadius);
    return { entries: sortedEntries, outsideRadiusFallback: hasAnyFallback && filterTypesWithResults.size === 0 };
  }

  const sortedEntries = everythingEntriesAround(latitude, longitude, maxMetres, { loadTownTrees });
  if (!sortedEntries.length) {
    const fallbackEntries = nearestFallbackEntriesForActiveFilter(latitude, longitude);
    return { entries: fallbackEntries, outsideRadiusFallback: fallbackEntries.length > 0 };
  }
  return { entries: sortedEntries, outsideRadiusFallback: false };
}

// A tree people report at another spot than the register's is listed where they say it is when the walker is
// nearer to that spot (js/community.js); without Community the list is exactly what it was.
function withReportedHereEntries(entries, latitude, longitude, maxMetres) {
  return typeof communityReportedHereEntries === "function" ? communityReportedHereEntries(entries, latitude, longitude, maxMetres) : entries;
}

// --- Heads-up ordering ---------------------------------------------------------------
//
// The Nearby list is a heads-up view, not a distance table: of two things the same walk
// away, the one you are facing is the one you are about to walk into, so it belongs above
// the one at your back. Each entry is scored as an *effective* distance --
//
//   metres * (1 + HEADS_UP_BEHIND_PENALTY * (1 - cos(delta)) / 2)
//
// -- where delta is the angle between your heading and the bearing to the item. Dead ahead
// keeps its true distance, dead behind counts as (1 + penalty) times as far, and the sides
// fall smoothly in between. Distance still dominates: at penalty 1 something behind you only
// loses to something ahead that is less than twice as far, so the list never promotes a
// far-off thing over one you could reach in seconds.
const HEADS_UP_BEHIND_PENALTY = 1;

// How far you have to turn before the list re-sorts. The compass is smoothed but never
// still, and re-ranking on every frame would have the list shuffling under your thumb; a
// deliberate turn crosses this in one movement, and the reorder animates (see
// animateNearestItemReorder, js/inspector.js) so the change is legible rather than abrupt.
const HEADS_UP_REORDER_DEGREES = 12;
// Heading-driven re-sorts run at most this often; the first after a quiet spell is immediate.
const HEADING_RESORT_INTERVAL_MS = 400;
let headingResortAt = -Infinity;
let headingResortTimer = null;

// The heading the list is currently ordered by -- deliberately *not* the live compass value,
// for the reason above. Latched to the live heading the first time one is available, and
// afterwards only by syncNearbyListHeading().
function nearbyListHeading() {
  if (!Number.isFinite(state.compassHeading)) return null;
  if (!Number.isFinite(state.nearbyListHeading)) {
    state.nearbyListHeading = normalizeDegrees(state.compassHeading);
  }
  return state.nearbyListHeading;
}

// Called from the compass smoothing loop. Adopts the live heading once it has moved a real
// turn away from the one the list is ordered by, and reports whether it did, so the caller
// can re-render.
function nearbyListHeadingTurned() {
  if (!Number.isFinite(state.compassHeading)) return false;
  const settled = state.nearbyListHeading;
  return !Number.isFinite(settled)
    || Math.abs(shortestCompassDelta(settled, normalizeDegrees(state.compassHeading))) >= HEADS_UP_REORDER_DEGREES;
}

function syncNearbyListHeading() {
  if (!nearbyListHeadingTurned()) return false;
  state.nearbyListHeading = normalizeDegrees(state.compassHeading);
  return true;
}

function overviewHeadingText() {
  // A town category's line is its count; while the towns or places are still arriving it has none to give yet (the
  // generated page's own line stays until the real one is known).
  if (townCategoryLoadingText()) return townLoadingKeep(els.inspectorType.textContent, /\bin the (parish|area)$/, "Finding places…");
  const townScope = townCategoryScope();
  if (townScope) return townCategoryCountText(townScope);
  if (!state.userLocation) return "";
  // The /walks page lists walks by place, not by distance from the reader: no "nearest ... around you" line.
  if (state.walksPage) return "";
  const origin = nearbyOrigin();
  const activePointFilters = getActivePointFilterKeys();
  // The line says what is listed and where from, not the radius (the ring on the map shows it).
  // Filter titles are stored lower case ("trees", "pubs and bars") because they read as a
  // fragment everywhere else they are used; at the head of a sentence they need a capital.
  const rawTitle = activePointFilters.length === 1
    ? (filterMeta(activePointFilters[0])?.title || "items")
    : null;
  const singleFilterTitle = rawTitle ? rawTitle.charAt(0).toUpperCase() + rawTitle.slice(1) : null;
  // The High Beach stand-in must not be named as the reader's own position, and a browse anchor
  // (a spot the reader moved the ring to) is not "you" either. This also folds in the "measuring
  // from High Beach, not you" fact the list used to carry as its own paragraph.
  const aroundOrigin = origin.isDefault ? "around High Beach" : (state.nearbyAnchor ? "around this spot" : "around you");
  if (railSelection().length === 0) return `Showing everything ${aroundOrigin}`;
  // A single category (the common case on a /nearby/<slug> page) gets its count named too, which
  // says at a glance how many the radius holds. With the radius off there is no radius to count in.
  if (singleFilterTitle) {
    if (walkingRadiusOff()) return `Nearest ${singleFilterTitle} ${aroundOrigin}`;
    const listed = overviewItemsForActiveFilter();
    const kinds = activePointFilters[0] === "trees" ? townTreeCountsText(listed, origin) : null;
    if (kinds) return `${kinds.text} ${aroundOrigin}${kinds.note ? `. ${kinds.note}` : ""}`;
    const count = listed.filter(entry => !entry.outOfRadius).length;
    if (count === 0) return `No ${filterMeta(activePointFilters[0])?.title || "items"} ${aroundOrigin}`;
    // One takes the singular noun ("1 Pub or bar").
    const one = count === 1 ? filterMeta(activePointFilters[0])?.nouns[0] : null;
    return `${count} ${one ? one.charAt(0).toUpperCase() + one.slice(1) : singleFilterTitle} ${aroundOrigin}`;
  }
  return state.overviewFilters.length > 0
    ? `Nearest selected filters ${aroundOrigin}`
    : `Nearest ${aroundOrigin}`;
}

// The category label a /nearby/<slug>/ landing page's own heading names ("Nature",
// "Pubs & bars") in place of the generic "Nearby" the plain screen, or a reader's own
// filter choice, keeps -- the same URL-path match used by nearbyRailGroup(), so the live rail and
// the heading can never name different categories.
// The category a plain Nearby view is about, as its label: exactly one subcategory picked. A whole group,
// several picks or mixed picks have no single subcategory and return null (the path carries a group only
// on its landing page, so the rail selection cannot name one that survives a reload).
function railSelectionCategoryLabel() {
  const chosen = railSelection();
  return chosen.length === 1 ? FILTER_SUBFILTERS_BY_KEY.get(chosen[0])?.label || null : null;
}

// The label for the Nearby title, the document title and the list heading: a landing page's own
// category (its path), otherwise the rail selection's category (see railSelectionCategoryLabel).
function nearbyCategoryLabel() {
  return isNearbyCategoryLandingPath() ? landingPageCategoryLabel() : railSelectionCategoryLabel();
}

function landingPageCategoryLabel() {
  const match = /^\/nearby\/([a-z0-9-]+)\/?$/.exec(window.location.pathname);
  if (!match) return null;
  const key = match[1].replace(/-/g, "_");
  const subfilter = FILTER_SUBFILTERS_BY_KEY.get(key);
  if (subfilter) return subfilter.label;
  const group = FILTER_GROUPS_BY_KEY.get(key);
  return group ? group.label : null;
}

// The title app.html itself carries. Any other title at load belongs to a generated page, which names that page's screen
// better than the app can (namesakes are told apart at build time).
const APP_SHELL_TITLE = "Nearby | Epping Forest Finds";
const SERVED_PAGE = { path: window.location.pathname, title: typeof document !== "undefined" ? document.title : "" };

// A path without its trailing slash: a host may serve a generated page at either form.
const bareServedPath = (value) => String(value || "").replace(/\/$/, "");

// The served title, while the screen is still the one the page was served for: the place whose own page this is, or a
// landing page with nothing opened over it. Null otherwise.
function servedPageTitle() {
  const { path, title } = SERVED_PAGE;
  if (!title || title === APP_SHELL_TITLE || bareServedPath(window.location.pathname) !== bareServedPath(path)) return null;
  const selected = state.selected;
  if (selected) return selected.type === "landmark" && bareServedPath(placePagePath(selected.item)) === bareServedPath(path) ? title : null;
  return state.searchScreenOpen || state.filterScreenOpen ? null : title;
}

// A place or map item opened inside the app, by the generators' title rule (pageTitle, js/shared.js).
function selectedPlaceTitle(type, item, name) {
  if (type === "landmark" && item.plaqueSlug) {
    const subject = String(name).replace(/^blue plaque:\s*/i, "");
    return pageTitle(`${subject} ${subject === name ? "plaque" : "blue plaque"}`, subject);
  }
  const singular = type === "landmark" && item.findSlug ? PLACE_SINGULAR_LABELS[placeLabelFilterKey(item)] : null;
  return singular ? pageTitle(`${name} – ${singular}`, name) : pageTitle(name);
}

// The static SEO pages have their own richer titles in the generated HTML, kept while their screen is shown. Otherwise
// the browser title follows the screen the reader is actually looking at, including SPA transitions where no document
// navigation occurs. Keep this in app.js rather than deriving it from the visible heading: the heading is deliberately
// shorter for selected locations and category landings have a meaningful URL label.
function updateDocumentTitle() {
  let title;
  const selected = state.selected;
  const served = servedPageTitle();

  if (served) {
    title = served;
  } else if (selected) {
    const item = selected.item || {};
    if (selected.type === "settings") {
      title = pageTitle("Settings");
    } else if (selected.type === "community") {
      title = pageTitle("Community");
    } else if (selected.type === "report") {
      title = pageTitle("Feedback");
    } else if (selected.type === "walk") {
      const walk = loadedWalkById(selected.walkId);
      title = pageTitle(walk ? `${walk.title} walk` : "Walk");
    } else {
      const name = selected.type === "town-tree"
        ? townTreeName(item)
        : selected.type === "tree"
        ? treeDisplayName(item)
        : selected.type === "cow"
          ? cowName(item)
          : selected.type === "railway"
            ? (item.properties?.name || item.properties?.ref || "Unnamed railway line")
            : selected.type === "environment"
              ? (item.properties?.name || "Map feature")
            : (item.name || item.ref || item.commonName || "Map location");
      title = selectedPlaceTitle(selected.type, item, name);
    }
  } else if (state.filterScreenOpen && !mapSetupModalActive()) {
    title = pageTitle("Filters for Epping Forest Finds");
  } else if (state.searchScreenOpen) {
    title = pageTitle("Search Epping Forest Finds");
  } else if (townCategoryPending()) {
    // The town is not known yet: keep the title the page was served with rather than flash "Nearby Pubs in ...".
    return document.title;
  } else {
    const townScope = townCategoryScope();
    const categoryLabel = nearbyCategoryLabel();
    title = pageTitle(townScope ? townCategoryTitleText(townScope) : categoryLabel ? `${categoryLabel} near Epping Forest` : "Nearby");
  }

  if (typeof document !== "undefined" && document.title !== title) document.title = title;
  return title;
}

// True when the active filter set should be listed in full even without a location fix. Only a view
// qualifies (state.overviewFiltersEphemeral: a category landing, or an old ?show= link), since a view
// is what the reader is looking at right now. The reader's saved set never does, not even one
// category: listing every place in a category, with no origin to measure from, is a lot to load
// before a location is known, so the list asks for a location instead.
function activeFiltersShowFullListWithoutLocation() {
  return state.overviewFiltersEphemeral;
}


// --- Town category context (/places/<town>/<category>/) -------------------------------------------------------
// The generated town category pages (scripts/generate-find-pages.js) are this app page with a real list; booted,
// the path itself names a town and a category. The town context is read from the URL in one place
// (townCategoryContext) so every part of the app asks the same question. Pure rules live in js/towns.js; the
// towns themselves arrive from data/towns.json (js/loader.js). A /places/<slug>/walks/ arrival (the town sheet) resolves to the
// same { town, def, filterKeys } shape with def null.
//
// While the context is in force the list is every place of the category inside the town's border (the rule the
// static list uses: townCategoryPlaces), measured from the town centre until the reader shares a real location,
// with no walking radius, and the camera frames the town.

// The loaded town named by `slug` when the sheet's frame applies right now: the Nearby overview is showing, or a place
// open inside that town is. Anything else (Search, Settings, map setup, a place elsewhere) is outside it.
function townSheetFrameTown(slug) {
  const named = loadedTownBySlug(slug);
  if (!named) return null;
  if (isOverviewScreenActive()) return named;
  const item = state.selected && state.selected.item;
  const lon = item && Number(item.longitude);
  const lat = item && Number(item.latitude);
  return Number.isFinite(lon) && Number.isFinite(lat) && pointInTown(named, lon, lat) ? named : null;
}
function beginTownFrame() {
  _townContextFrame = undefined;
  _townContextFrame = townCategoryContext();
}

function endTownFrame() {
  _townContextFrame = undefined;
}

function townCategoryContext() {
  if (_townContextFrame !== undefined) return _townContextFrame;
  const pathname = window.location.pathname;
  const towns = loadedTowns();
  const slug = state.townSlug;
  // The town sheet's town is in force on Nearby and while a place inside that town is open; Search, Settings and the
  // map-setup screens leave it, so the border and the town-centre origin do not follow the reader there.
  const sheetTown = slug ? townSheetFrameTown(slug) : null;
  if (_townContext && _townContext.pathname === pathname && _townContext.towns === towns && _townContext.slug === slug && _townContext.sheetTown === sheetTown) return _townContext.context;
  const route = townCategoryRoute(pathname);
  const town = route ? loadedTownBySlug(route.townSlug) : null;
  let context = town ? { town, def: route.def, filterKeys: townCategoryFilterKeys(route.def, FILTER_GROUPS) } : null;
  // The town sheet: /places/<slug>/walks/ names a town with no category (def null, no category filter keys). An unknown slug is no context.
  if (!context && !route && sheetTown) context = { town: sheetTown, def: null, filterKeys: [] };
  _townContext = { pathname, towns, slug, sheetTown, context };
  return context;
}

// What frames the map: the town of a town category while its chips are on, and the town of the town sheet. Both measure
// from the town centre until a real location is shared, draw the town's border and frame its bounds.
function townFrameScope() {
  // The frame follows the town, not the chips: changing the rail never leaves it.
  return townCategoryContext();
}

// Whether the map on screen is a town's: its frame, with no place open and no town chooser. Here the camera frames the town
// and a wheel or pinch zooms it, the reader's radar cone is drawn larger, and the way back to the town is offered.
function townMapShowing() {
  return Boolean(townFrameScope() && !state.townChoosing && !state.selected);
}

// A reader's town choice: /places/<slug>/ or /walks/ on a fresh arrival, or the map choice. Validated against the towns when they have
// arrived; the Walks chip is the default view of a town (an ephemeral view, like a category landing), and an unknown
// slug is dropped, leaving the ordinary Nearby.
function settleTownArrival() {
  if (!state.townArrivalPending || !loadedTowns()) return;
  state.townArrivalPending = false;
  if (!loadedTownBySlug(state.townSlug)) {
    state.townSlug = null;
  state.townCameraMovedFor = null;
    state.townNotFound = true;
    return;
  }
  // /places/<slug>/walks/ opens the walks view; the town's own address opens its places (everything), the walks below them.
  const walksView = state.townTab === "walks";
  setOverviewFilters(walksView ? [WALKS_FILTER_KEY] : everythingFilterKeys(), { persist: false, render: false });
}

// Whether this landing's own server-rendered list is on the page to keep. Every /nearby/<slug>/ landing has one; a
// town category with nothing in it has no generated page (the app is served instead), so there is nothing to keep
// and the live list, with its empty state, is drawn straight away.
function landingListIsServerRendered() {
  if (_serverRenderedTownPage) return true;
  if (!isNearbyCategoryLandingPath()) return false;
  return !townCategoryRoute(window.location.pathname) || Boolean(document.querySelector(".inspector-title-section .town-crumb"));
}

// Whether the rail still shows exactly the chips of this route's category. Any other rail choice is the reader leaving
// the category: the ordinary Nearby list takes over, and the breadcrumb and chips go with it.
function townRouteChipsActive(route) {
  const keys = townCategoryFilterKeys(route.def, FILTER_GROUPS);
  const active = state.overviewFilters;
  return active.length === keys.length && keys.every((key) => active.includes(key));
}

// A town category path whose towns file is still on its way (not arrived, not failed): the town is not known yet, so
// the list shows a loading line rather than the unscoped category (or "No nearby pubs found.").
function townCategoryPending() {
  const route = townCategoryRoute(window.location.pathname);
  return Boolean(route) && !loadedTowns() && !townsRegistry.failed && townRouteChipsActive(route);
}

// The towns have arrived but the place files have not all landed: a town's list is not its whole self yet, so it
// shows a loading line too (never "No pubs found in <Town>." or "0 pubs").
function townPlacesPending() {
  return typeof loadStepStatus !== "undefined" && loadStepStatus.get("places") === "loading";
}

// The loading line a town category shows in its list area while the towns or the places are on their way, or null.
function townCategoryLoadingText() {
  const route = townCategoryRoute(window.location.pathname);
  if (!route) return null;
  if (townCategoryPending()) return `Finding ${route.def.noun}…`;
  const scope = townCategoryScope();
  if (scope && townPlacesPending()) return `Finding ${route.def.noun} in ${scope.town.name}…`;
  return null;
}

// The context while the rail still shows exactly its category.
// The town stays the scope whatever the rail says: the list is the places in the town under the active place filters
// (the Walks chip is not one), nearest the centre first. A category path whose chips are still exactly its category is
// that category; any other choice is the same town under a plain "Places" heading (`synthetic`), never the whole forest.
// With only the Walks chip on there is no place list, so no scope.
const TOWN_PLACES_DEF = { key: "places", label: "Places", noun: "places", singular: "place", synthetic: true };
let _townScope = null;
function townCategoryScope() {
  const context = townCategoryContext();
  if (!context) return null;
  const active = state.overviewFilters.filter((key) => !WALK_FILTER_KEYS.has(key));
  if (!active.length) return null;
  if (context.def && active.length === context.filterKeys.length && context.filterKeys.every((key) => active.includes(key))) return context;
  const key = `${context.town.slug}|${active.join(",")}`;
  if (!_townScope || _townScope.key !== key || _townScope.town !== context.town) _townScope = { key, town: context.town, context: { town: context.town, def: TOWN_PLACES_DEF, filterKeys: active.slice() } };
  return _townScope.context;
}

// Every place a town category could list, grouped by the town it is in: one border test per place, however many
// categories ask (the chips of the sub-filter row each need their count), kept until the places or the towns change.
// `scopes` holds each category's own list, so asking for the chip counts never evicts the active category's.
let _townPlaceIndex = null;
function townPlacesIndex() {
  const towns = loadedTowns();
  if (_townPlaceIndex && _townPlaceIndex.landmarks === state.landmarks && _townPlaceIndex.towns === towns) return _townPlaceIndex;
  const keys = Array.from(ALL_OVERVIEW_FILTER_KEYS).filter((key) => !WALK_FILTER_KEYS.has(key));
  _townPlaceIndex = { landmarks: state.landmarks, towns, byTown: townPlaceIndex(state.landmarks, towns, placeLabelFilterKey, keys), scopes: new Map() };
  return _townPlaceIndex;
}

// The places of one town category, in the order the data lists them (none while the place files are still arriving).
function townScopePlaces(context) {
  if (townPlacesPending()) return [];
  const index = townPlacesIndex();
  const key = `${context.town.slug}|${context.filterKeys.join(",")}`;
  let places = index.scopes.get(key);
  if (!places) {
    places = townIndexPlaces(index.byTown, context.town.slug, context.filterKeys);
    index.scopes.set(key, places);
  }
  return places;
}

// The list entries for a town category from a point: every place, nearest first (ties by name), each kind the chip
// the place is listed under, so the type label is the one the static list shows.
function townScopeEntries(context, latitude, longitude) {
  const places = townScopePlaces(context)
    .map((place) => ({ kind: placeLabelFilterKey(place), type: "landmark", item: place, metres: distanceMetres(latitude, longitude, place.latitude, place.longitude) }))
    .filter((entry) => Number.isFinite(entry.metres));
  // The chips with no place behind them (Trees, Cows, Ponds & streams, Trails) match with the app's ordinary filter, kept to the town's area.
  // "Everything" (every chip on, the default) stays the places list: thousands of trees are not a town overview.
  const everything = context.filterKeys.length >= everythingFilterKeys().length;
  const others = context.def === TOWN_PLACES_DEF && !everything && !townPlacesPending()
    ? context.filterKeys.filter((key) => key === "trees" || key === "cows" || key === "waymarked_trails" || key === "ponds_streams")
      .flatMap((key) => (key === "trees" ? townScopeTrees(context.town, latitude, longitude)
        : nearestOverviewEntriesForFilter(key, latitude, longitude, Infinity).filter((entry) => entryInTown(entry, context.town))))
    : [];
  // The town's public and protected trees come with its Trees chip, fetched for the whole town.
  if (others.some((entry) => entry.type === "tree") || (context.def === TOWN_PLACES_DEF && !everything && context.filterKeys.includes("trees"))) requestTownTreesForTown(context.town);
  const title = (entry) => (entry.type === "town-tree" ? townTreeName(entry.item) : placeTitle(entry.item));
  return places.concat(others).sort((a, b) => a.metres - b.metres || title(a).localeCompare(title(b)));
}

// The veteran trees of a town, looked for once among the thousands of the forest: in pieces ahead of its Trees chip (placesMapReady,
// js/places-map.js), or at once when the chip comes first.
let _townVeterans = { trees: null, byTown: new Map() };
function* townVeteranWork(town) {
  if (_townVeterans.trees !== state.trees) _townVeterans = { trees: state.trees, byTown: new Map() };
  const { trees, byTown } = _townVeterans;
  if (byTown.has(town)) return;
  const inside = [];
  for (let i = 0; i < trees.length; i += 1) {
    if (pointInTown(town, Number(trees[i].longitude), Number(trees[i].latitude))) inside.push(trees[i]);
    if (i % 200 === 199) yield;
  }
  byTown.set(town, inside);
}
function townVeterans(town) {
  for (const _ of townVeteranWork(town));
  return _townVeterans.byTown.get(town);
}
// The trees of a town's Trees chip.
function townScopeTrees(town, latitude, longitude) {
  const veteran = townVeterans(town).map((tree) => ({ kind: "tree", type: "tree", item: tree, metres: distanceMetres(latitude, longitude, tree.latitude, tree.longitude) }));
  if (!state.townTrees.length) return veteran;
  return veteran.concat(townTreeEntriesWithin(latitude, longitude, Infinity).filter((entry) => entryInTown(entry, town)));
}

const _townTreeMembership = new WeakMap();

// Whether a list entry of any kind lies inside a town's border (a trail counts when any vertex does).
function entryInTown(entry, town) {
  const item = entry.item || {};
  if (entry.type === "path") {
    return (item.segments || []).some((segment) => segment.some((point) => { const ll = unprojectPoint(point); return pointInTown(town, ll.longitude, ll.latitude); }));
  }
  if (entry.type !== "town-tree") return pointInTown(town, Number(item.longitude), Number(item.latitude));
  // A town tree never moves, and the list asks again on every batch of cells: each tree is tested once per town.
  let towns = _townTreeMembership.get(item);
  if (!towns) _townTreeMembership.set(item, (towns = new Map()));
  let inside = towns.get(town);
  if (inside === undefined) towns.set(town, (inside = pointInTown(town, Number(item.longitude), Number(item.latitude))));
  return inside;
}

// Per-category counts for the sub-filter chips: the places of each category in this town, the same rule again.
function townCategoryChipEntries(context) {
  return TOWN_CATEGORY_DEFS.map((def) => ({
    def,
    count: townScopePlaces({ town: context.town, filterKeys: townCategoryFilterKeys(def, FILTER_GROUPS) }).length,
    iconHtml: appIconHtml((FILTER_SUBFILTERS_BY_KEY.get(def.key) || FILTER_GROUPS_BY_KEY.get(def.key) || {}).icon),
  }));
}

// The breadcrumb, then (after the rail) the sub-filter chips: the two pieces of town chrome around the rail.
function townCrumbHtml(context) {
  return townCrumbMarkup(context.town, escapeHtml);
}

// The town page's open tab ("about", "nearby" or "walks"), or null when no town page is open. A category page (/places/<town>/pubs/)
// is the Nearby tab with one category chosen.
function townPageTab() {
  const context = townCategoryContext();
  if (!context) return null;
  return context.def ? "nearby" : state.townTab;
}

// The tab strip along the top of a place, town or walk page: Places | Walks under Explore, About | Nearby | Walks on a town, each its own address (js/towns.js sectionTabsMarkup).
// On a town page Places is the town's own page; on the forest-wide /places/ and /walks pages it is the forest's.
function townTabsHtml() {
  const context = townCategoryContext();
  if (!context) return forestSectionTabsHtml(state.townChoosing || onTownsPage() ? "places" : walksPageShowing() ? "walks" : "nearby");
  const html = townTabsMarkup(context.town, townPageTab(), escapeHtml, { walks: walksEnabled() || walksAnswerPending() });
  const enter = townEntranceAttrs("tabs", context.town.slug);
  return enter.cls ? html.replace('<nav class="town-tabs"', `<nav class="town-tabs ${enter.cls}"${enter.attr}`) : html;
}

// The town page's entrance animation (css "town-enter") plays until it has actually finished once for a town (an
// animationend on the painted element), then never again for it: a GPS fix, a refresh or a tab change redraws the part without the
// class, so it just appears settled. A render replaced mid-animation restarts it rather than cutting it off.
// `pulse` is the Walks page's badge pulse: it plays once per page open (openWalksPage clears it), until its last badge has finished.
function townEntranceAttrs(part, slug, extraClass = "") {
  if (townEntered[part].has(slug)) return { cls: extraClass, attr: "" };
  return { cls: `${extraClass} town-enter`.trim(), attr: ` data-enter="${part}:${escapeHtml(slug)}"` };
}
document.addEventListener("animationend", (event) => {
  if (event.animationName === "walk-icon-pulse") {
    const badges = document.querySelectorAll(".walk-card-icon");
    if (badges.length && event.target === badges[badges.length - 1]) townEntered.pulse.add("walks");
    return;
  }
  const el = event.target && event.target.closest ? event.target.closest("[data-enter]") : null;
  const mark = el && el.getAttribute("data-enter");
  if (!mark) return;
  const at = mark.indexOf(":");
  // The About section's children animate in sequence: only the section's own timer animation (it ends last) counts, so a render
  // replaced mid-sequence replays in full.
  if (mark.startsWith("about:") && event.target !== el) return;
  if (townEntered[mark.slice(0, at)]) townEntered[mark.slice(0, at)].add(mark.slice(at + 1));
}, true);

// The monarch's portrait (.tree-history-badge) plays its load animation once per town where the reader can see it, whole. What counts is the
// badge itself: if any of it shows while that animation is waiting or running, or once it has finished, that was the play and it is never
// started again. If it finished with none of it on screen, it goes back to its hidden start (css ".town-royal--waiting": no animation, the badge
// transparent) and plays when TOWN_ROYAL_SHOWN of it has scrolled into view, so nothing the reader can see is ever taken away.
// A later drawing of the card (the app taking over from the generated page, a tab change, new counts) carries on from where that play has got
// to (resumeTownRoyal), or rests finished (css ".town-royal--played"). Both classes go on the painted node after render, so the markup (and the
// keep-the-nodes comparison of it) never changes. Only the observer that will show the badge ever hides it: without an IntersectionObserver the
// card just plays its load animation, and under reduced motion the classes do nothing.
// One observer at a time: arming again (every About render) or the card leaving the screen drops the previous one, so renders while the badge
// is unseen never accumulate observers. A town can be drawn over by another in the same task, so a card is only ever taken by its own town
// (townRoyalCard).
const TOWN_ROYAL_SHOWN = 0.6;
function townRoyalCard(slug) {
  const card = els.inspectorBody ? els.inspectorBody.querySelector(".town-about .town-royal:not([data-tab-slide-layer] *)") : null;
  return card && card.dataset.townRoyal === slug ? card : null;
}
// The badge's animations that are waiting or running (a finished one is not listed).
function townRoyalAnimations(card) {
  return card.getAnimations({ subtree: true }).filter((a) => /^tree-history-/.test(a.animationName || ""));
}
function noteTownRoyalPlay(slug, animations) {
  const now = document.timeline.currentTime;
  townRoyalPlays.set(slug, Math.min(...animations.map((a) => a.startTime ?? now - (a.currentTime || 0))));
}
function resumeTownRoyal(slug) {
  const card = townRoyalCard(slug);
  if (!card || !townRoyalPlays.has(slug)) return;
  card.classList.remove("town-royal--waiting"); // a card that has had its play has nothing to wait for
  const startedAt = townRoyalPlays.get(slug);
  const played = document.timeline.currentTime - startedAt;
  const animations = townRoyalAnimations(card);
  if (animations.every((a) => a.effect.getComputedTiming().endTime <= played)) card.classList.add("town-royal--played");
  else for (const a of animations) if (a.startTime !== startedAt) a.startTime = startedAt;
}
function armTownRoyal(slug) {
  const drop = () => { if (townRoyalObserver) townRoyalObserver.disconnect(); townRoyalObserver = null; };
  drop();
  cancelAnimationFrame(townRoyalFrame);
  if (!slug) return;
  // The card is inserted later in this same task: a microtask runs after that and before the new badge is painted.
  if (townRoyalPlays.has(slug)) { queueMicrotask(() => resumeTownRoyal(slug)); return; }
  if (typeof IntersectionObserver !== "function") return;
  townRoyalFrame = requestAnimationFrame(() => {
    drop();
    const card = townRoyalCard(slug);
    const badge = card && card.querySelector(".tree-history-badge");
    if (!badge || townRoyalPlays.has(slug)) return;
    let onScreen = null; // not known until the observer's first answer
    let finished = false;
    const waitIfUnseen = () => {
      if (finished && onScreen === false && townRoyalObserver === observer && townRoyalCard(slug) === card) card.classList.add("town-royal--waiting");
    };
    const observer = new IntersectionObserver((entries) => {
      if (townRoyalObserver !== observer) return;
      if (townRoyalCard(slug) !== card) { drop(); return; } // replaced, or sliding away in the outgoing copy
      const entry = entries[entries.length - 1];
      onScreen = entry.isIntersecting && entry.intersectionRatio > 0;
      if (!onScreen) { waitIfUnseen(); return; }
      if (card.classList.contains("town-royal--waiting")) {
        if (entry.intersectionRatio < TOWN_ROYAL_SHOWN) return;
        card.classList.remove("town-royal--waiting"); // the animations start again from here
      }
      drop();
      const animations = townRoyalAnimations(card);
      if (animations.length) noteTownRoyalPlay(slug, animations);
      else townRoyalPlays.set(slug, -Infinity);
    }, { threshold: [0, 0.01, TOWN_ROYAL_SHOWN] });
    townRoyalObserver = observer;
    observer.observe(badge);
    // Rejected when the card is replaced part-way: the new card has its own observer.
    Promise.all(townRoyalAnimations(card).map((a) => a.finished)).then(() => { finished = true; waitIfUnseen(); }, () => {});
  });
}

// Redraws the town tab strip in place (the Walks tab when the beta answer changes), without touching the list under it.
function syncTownTabsStrip() {
  // Search owns its result tabs, which also use the shared town-tabs styling.
  // A late feature answer must neither replace nor insert section tabs there.
  if (state.searchScreenOpen) return;
  const strip = els.inspectorBody && els.inspectorBody.querySelector(".town-tabs");
  if (!strip && !isOverviewScreenActive()) return;
  // At a town's address the generated page has the town's own strip, which the app cannot draw before the towns have come.
  if (!loadedTowns() && (townWalksRoute(window.location.pathname) || townCategoryRoute(window.location.pathname))) return;
  let html = "";
  // The towns can arrive before the script has finished declaring its town state: nothing to redraw yet, the first render draws the strip.
  try { html = townTabsHtml(); } catch { return; }
  // The forest's two-tab strip may arrive with the beta answer or disappear when Walks is off.
  if (!strip) {
    if (html && els.inspectorBody) els.inspectorBody.insertAdjacentHTML("afterbegin", html);
    return;
  }
  // Replacing (or removing) the strip must not drop the reader's place.
  const focused = document.activeElement && strip.contains(document.activeElement) ? document.activeElement.getAttribute("data-town-tab") : null;
  if (!html) {
    strip.remove();
    if (focused) els.exploreToggle?.focus({ preventScroll: true });
    return;
  }
  strip.outerHTML = html;
  if (focused) {
    const again = els.inspectorBody.querySelector(`.town-tabs [data-town-tab="${focused}"]`);
    // The Walks tab can go with the beta answer: focus moves to the current tab rather than falling to the page.
    const target = again || els.inspectorBody.querySelector(".town-tabs [aria-current]") || els.inspectorBody.querySelector(".town-tabs [data-town-tab]");
    if (target) target.focus({ preventScroll: true });
  }
}

// What a town is, from what the app already knows: the sourced story when the town has one, and otherwise only counts and facts drawn
// from the map data and walks (never history we have not sourced).
function townAboutHtml() {
  const context = townCategoryContext();
  if (!context) return "";
  const town = context.town;
  const name = escapeHtml(town.name);
  if (townPlacesPending()) return `<section class="town-about" aria-label="About ${name}">${nearbyLoadingHtml(`Finding places in ${town.name}…`)}</section>`;
  const parts = townCategoryChipEntries(context).filter((entry) => entry.count > 0)
    .map((entry) => `${entry.count} ${entry.count === 1 ? entry.def.singular : entry.def.noun}`);
  const walks = loadedWalks() ? walksStartingInTown(loadedWalks(), town.slug).length : 0;
  const neighbours = townNeighbours(town, loadedTowns()).map((other) => ({ slug: other.slug, name: other.name, signpost: townButtonIconName(other.signpost), tagline: townTagline(other) }));
  const stats = townStatEntries(town, townCategoryChipEntries(context));
  // The town's public and protected tree counts come from the small index, not from any tree file.
  if (TOWN_TREE_SLUGS.includes(town.slug) && !townTreeIndex()) ensureTownTreeIndex();
  const townTrees = (townTreeIndex() && townTreeIndex().towns && townTreeIndex().towns[town.slug]) || null;
  const countsStatus = TOWN_TREE_SLUGS.includes(town.slug) ? townTreeIndexStatus() : "";
  let html = townAboutMarkup(town, parts, walks, escapeHtml, (name, className) => appIconHtml(name, className), { neighbours, stats, townTrees, treeCountsMissing: Boolean(countsStatus), treeCountsNote: townTreesNoteHtml(countsStatus, "counts") });
  const enter = townEntranceAttrs("about", town.slug);
  armTownRoyal(town.slug);
  // The town's next trains, after its story and before its neighbours (js/town-trains.js).
  const trains = window.TownTrains?.markup(town.slug) || "";
  if (trains) html = html.replace(/(?=<nav class="town-neighbours|<p class="list-cta")/, () => trains);
  if (enter.cls && typeof startTownCountUp === "function") startTownCountUp(town.slug);
  return enter.cls ? html.replace('<section class="town-about"', `<section class="town-about ${enter.cls}"${enter.attr}`) : html;
}

// The panel heading and its one line for a town category: "Pubs in Loughton" and "10 pubs in the parish".
function townCategoryTitleText(context) {
  return townCategoryHeading(context.def, context.town);
}
function townCategoryCountText(context) {
  return townCategoryCountLine(context.def, townScopePlaces(context).length, context.town);
}

// The heading of a town category whose town is not known yet (towns still arriving): the generated page's own
// "Pubs in Loughton" stays while it is on screen, otherwise the category's name alone (the town's name is data we do
// not have yet, and is never guessed from the URL).
function townCategoryLoadingTitle() {
  const route = townCategoryRoute(window.location.pathname);
  return townLoadingKeep(els.inspectorTitle.textContent, new RegExp(`^${route.def.label} in `), route.def.label);
}

// `current` when it is the text the generated page drew for this state (matches `pattern`), else `fallback`.
function townLoadingKeep(current, pattern, fallback) {
  return pattern.test(String(current || "").trim()) ? String(current).trim() : fallback;
}

// --- Walks list (the Walks chip) -------------------------------------------------------------------------------------
// Walk cards for the walks starting in the town on the sheet, or, with no town, every walk nearest start first. Distances
// are measured from the same origin as the rest of Nearby (nearbyOrigin): the reader's real position only when location is
// on, otherwise the town centre (or the forest default). Progress comes from js/walk-progress.js.

// Whether the Walks chip is one of the reader's chosen chips ("Everything" is not a choice of it).
function walksListActive() {
  // The /walks page lists walks whatever the filters read for a moment (Back from a walk can draw it before the Walks chip is back on).
  return Boolean(state.walksPage) || railSelection().includes(WALKS_FILTER_KEY) || walksAnswerPending();
}

// A Walks address (a town's Walks tab or /walks) opened before the feature answer (/api/features) is in: the chip does not exist yet,
// so the screen holds the Walks tab with a loading line rather than look like plain Nearby, and settles when the answer lands
// (applyFeatureGates: the list with the beta, the town page / Nearby without it).
function walksAnswerPending() {
  return typeof communityFeaturesKnown === "function" && !communityFeaturesKnown() && Boolean(state.walksPage || (state.townSlug && state.townTab === "walks"));
}

// The walks pages (a town's Walks tab, /walks) are about places, not the reader: no location marker, no distances from them.
function townWalksTabShowing() {
  return Boolean(state.townSlug && state.townTab === "walks" && typeof townPageTab === "function" && townPageTab() === "walks");
}
function walksPageShowing() {
  return Boolean(state.walksPage) || townWalksTabShowing();
}

function walksOrigin() {
  // A town's Walks tab orders from the town centre: it does not use the reader's location.
  const sheet = townCategoryContext();
  if (sheet && sheet.town && sheet.town.centre && townWalksTabShowing()) return townStandIn(sheet.town);
  // Too far to walk, there is no "nearest": no origin orders them by title.
  return tooFarToWalk() ? null : nearbyOrigin() || highBeachStandIn();
}

// The map data behind a walk card's preview: the forest, water, roads and paths around the route, as [x, y] world points
// (the same projection the map draws with), picked from what is loaded. Rebuilt when more of the map data has arrived.
const _walkBackdropCache = new Map();
// What the backdrop was built from: it changes only when more of that map data arrives.
function walkBackdropKey() {
  const forestLayer = state.layers.find((layer) => layer.key === "forest");
  return `${(state.roads || []).length}|${(state.paths || []).length}|${(state.environmentFeatures || []).length}|${forestLayer ? ((forestLayer.data && forestLayer.data.features) || []).length + 1 : 0}`;
}
let _walkBackdropWorld = null;
function walkBackdropWorld(forestLayer) {
  const key = walkBackdropKey();
  if (_walkBackdropWorld && _walkBackdropWorld.key === key) return _walkBackdropWorld;
  const ringsOf = (geometry) => {
    if (!geometry) return [];
    if (geometry.type === "Polygon") return [geometry.coordinates[0]];
    if (geometry.type === "MultiPolygon") return geometry.coordinates.map((poly) => poly[0]);
    return [];
  };
  const measured = (coords) => {
    const points = coords.map(([lon, lat]) => { const p = projectLonLat(lon, lat); return [p.x, p.y]; });
    let minX = Infinity; let maxX = -Infinity; let minY = Infinity; let maxY = -Infinity;
    for (const p of points) { if (p[0] < minX) minX = p[0]; if (p[0] > maxX) maxX = p[0]; if (p[1] < minY) minY = p[1]; if (p[1] > maxY) maxY = p[1]; }
    // The card preview's own overlap test (walkMapPreviewSvg) reads this instead of scanning every point again for every walk.
    points.bbox = { minX, maxX, minY, maxY };
    return { points, minX, maxX, minY, maxY };
  };
  const world = { key, forest: [], water: [], waterLines: [] };
  for (const feature of (forestLayer && forestLayer.data && forestLayer.data.features) || []) {
    for (const ring of ringsOf(feature.geometry)) world.forest.push(measured(ring));
  }
  for (const feature of state.environmentFeatures || []) {
    const type = feature.properties.featureType;
    if (type === "hydrology_area") {
      // One is mapped as a line (no inside to fill), so only areas are drawn.
      const { geometry } = feature;
      for (const [outline, ...islands] of geometry.type === "Polygon" ? [geometry.coordinates] : geometry.type === "MultiPolygon" ? geometry.coordinates : []) {
        const water = measured(outline);
        if (islands.length) water.points.holes = islands.map((ring) => measured(ring).points);
        world.water.push(water);
      }
    }
    else if (type === "hydrology_line" && feature.geometry.type === "LineString") world.waterLines.push(measured(feature.geometry.coordinates));
  }
  _walkBackdropWorld = world;
  return world;
}
function walkBackdropFor(walk) {
  const forestLayer = state.layers.find((layer) => layer.key === "forest");
  const key = walkBackdropKey();
  const cached = _walkBackdropCache.get(walk.id);
  if (cached && cached.key === key) return cached.backdrop;
  const pts = walkRoutePoints(walk).map(([lon, lat]) => projectLonLat(lon, lat));
  const spanX = Math.max(...pts.map((p) => p.x)) - Math.min(...pts.map((p) => p.x));
  const spanY = Math.max(...pts.map((p) => p.y)) - Math.min(...pts.map((p) => p.y));
  const pad = Math.max(spanX, spanY, 200) * 0.9;
  const box = { minX: Math.min(...pts.map((p) => p.x)) - pad, maxX: Math.max(...pts.map((p) => p.x)) + pad, minY: Math.min(...pts.map((p) => p.y)) - pad, maxY: Math.max(...pts.map((p) => p.y)) + pad };
  const near = (item) => item.maxX >= box.minX && item.minX <= box.maxX && item.maxY >= box.minY && item.minY <= box.maxY;
  const backdrop = { forest: [], water: [], waterLines: [], roads: [], paths: [] };
  // The projected forest and water outlines are the same for every walk: projected and measured once per data load, then each walk only compares boxes.
  const world = walkBackdropWorld(forestLayer);
  for (const item of world.forest) if (near(item)) backdrop.forest.push(item.points);
  for (const item of world.water) if (near(item)) backdrop.water.push(item.points);
  for (const item of world.waterLines) if (near(item)) backdrop.waterLines.push(item.points);
  const inBox = (item) => item.bbox ? item.bbox.maxX >= box.minX && item.bbox.minX <= box.maxX && item.bbox.maxY >= box.minY && item.bbox.minY <= box.maxY : true;
  for (const road of state.roads || []) {
    if (!inBox(road)) continue;
    for (const segment of road.segments) backdrop.roads.push({ type: road.roadType, line: segment.map((p) => [p.x, p.y]) });
  }
  for (const path of state.paths || []) {
    if (!inBox(path)) continue;
    for (const segment of path.segments || []) backdrop.paths.push(segment.map((p) => [p.x, p.y]));
  }
  _walkBackdropCache.set(walk.id, { key, backdrop });
  return backdrop;
}

// One walk's standard tile (walkCardMarkupMemoised, js/walks.js) with the inputs the walks list gives it: the same tile
// wherever a walk is listed (a town's Walks tab, /walks, Search).
function walkCardTileHtml(walk) {
  return walkCardMarkupMemoised(
    walk,
    walkJourneyProgress(walk, progressFor(walk.id, walk.stops.length)),
    walkSummaryText(walk, distanceMetres, walkingDistanceToMetres(1), walkJourneyCount(walk)),
    escapeHtml,
    {
      iconHtml: appIconHtml(walk.icon, "app-icon walk-card-app-icon"),
      colour: walkColourFor(walk),
      coinTotal: walkCheckpointCoinTotalFor(walk),
      coinsEarned: walkCheckpointCoinsNow(walk),
      coinIconHtml: walkCoinIconHtml(),
      backdropKey: walkBackdropKey(),
      backdrop: () => walkBackdropFor(walk),
      project: ([lon, lat]) => { const p = projectLonLat(lon, lat); return [p.x, p.y]; },
    },
  );
}

// A walk card's entrance ("unfold the map": css .walk-list > li.is-waiting / .is-entering) plays once per card per list, when the
// card is first scrolled into view; a town heading on /walks slides in the same way. Cards are drawn complete; only this script
// holds one back, so without it (or under reduced motion) every card is simply readable. A re-render mid-entrance carries on from
// where it was rather than starting again.
const walkEntrances = new Map(); // "list/walk id" -> { at: performance.now() it started, listing: which of its cards is playing, order }, or "done"
const WALK_ENTRANCE_MS = 4000; // longer than the whole entrance, the last of the staggered cards included
let walkEntranceMutations = null;
let walkEntranceObserver = null;

function settleWalkCard(card) {
  walkEntrances.set(card.dataset.walkEnter, "done");
  unholdWalkCard(card);
}

function settleWalkHeading(heading) {
  heading.classList.remove("walk-heading-waiting", "walk-heading-entering");
}

// Calls `done` once every entrance animation on `el` has finished (or been cancelled).
function afterWalkEntrance(el, done) {
  const playing = (el.getAnimations?.({ subtree: true }) || []).filter((a) => a.animationName?.startsWith("walk-") && a.animationName !== "walk-coin-pulse");
  Promise.allSettled(playing.map((a) => a.finished)).then(done);
}

// Completes every card that has started. Called before the panel's content is moved (tab slide), cloned (screen slide) or hidden
// (minimise): each of those restarts CSS animations, which would blank the card and play it again. Waiting cards keep waiting.
function settleWalkEntrances(root = els.inspectorBody) {
  root?.querySelectorAll("li.is-entering").forEach(settleWalkCard);
  root?.querySelectorAll(".walk-heading-entering").forEach(settleWalkHeading);
}

// /walks lists a walk under each town it passes through, so one key can have several cards.
function walkListings(key) {
  return [...els.inspectorBody.querySelectorAll(`li[data-walk-enter="${CSS.escape(key)}"]`)];
}

function playWalkCard(card, order, elapsed) {
  card.style.setProperty("--walk-order", order);
  card.style.setProperty("--walk-elapsed", `${Math.round(elapsed)}ms`);
  card.style.setProperty("--walk-hinge", `-${card.querySelector(".walk-card-map")?.offsetHeight || 0}px`);
  card.classList.remove("is-waiting");
  card.classList.add("is-entering");
  afterWalkEntrance(card, () => { if (card.isConnected && card.classList.contains("is-entering")) settleWalkCard(card); });
}

function playWalkHeading(heading) {
  walkEntrances.set(heading.dataset.walkHeading, "done");
  heading.classList.replace("walk-heading-waiting", "walk-heading-entering");
  afterWalkEntrance(heading, () => settleWalkHeading(heading));
}

function armWalkEntrances() {
  const body = els.inspectorBody;
  const fresh = [...body.querySelectorAll("li[data-walk-enter]:not([data-walk-armed])")];
  if (!fresh.length && body.querySelector("li.is-waiting, .walk-heading-waiting")) return;
  walkEntranceObserver?.disconnect();
  walkEntranceObserver = null;
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  for (const card of fresh) {
    card.setAttribute("data-walk-armed", "");
    const key = card.dataset.walkEnter;
    const started = walkEntrances.get(key);
    if (still || started === "done") continue;
    // A redraw mid-entrance carries on the one listing that was playing (the last, if there are now fewer); the rest are complete.
    if (started && (performance.now() - started.at > WALK_ENTRANCE_MS
      || walkListings(key).indexOf(card) !== Math.min(started.listing, walkListings(key).length - 1))) continue;
    prepareWalkRoute(card);
    if (!started) card.classList.add("is-waiting");
    else playWalkCard(card, started.order, performance.now() - started.at);
  }
  // A town's heading waits with its first card, and slides in once, when the heading itself is first in view.
  for (const card of fresh) {
    const group = !card.previousElementSibling && card.classList.contains("is-waiting") && card.closest(".walks-town-group");
    const heading = group && group.querySelector(":scope > h3");
    if (!heading || walkEntrances.get(`heading/${group.dataset.walksTown}`)) continue;
    heading.dataset.walkHeading = `heading/${group.dataset.walksTown}`;
    heading.classList.add("walk-heading-waiting");
  }
  const waiting = body.querySelectorAll("li.is-waiting");
  const headings = body.querySelectorAll(".walk-heading-waiting");
  if (!waiting.length && !headings.length) return;
  // A quarter of the map in view, or of the panel where that is less (a short or narrow panel), so a card is never left blank in view.
  // A foot in view under a map that is scrolled off the top (less than that left) completes the card: there is no map to draw, and the
  // walk's name must show.
  const panel = body.closest(".inspector-scroll") || body;
  walkEntranceObserver = new IntersectionObserver((entries) => {
    let order = 0;
    for (const entry of entries) {
      if (entry.target.classList.contains("walk-heading-waiting")) {
        if (entry.isIntersecting) playWalkHeading(entry.target);
        continue;
      }
      const card = entry.target.closest("li");
      if (!card || !entry.isIntersecting || !card.classList.contains("is-waiting")) continue;
      const map = card.querySelector(".walk-card-map").getBoundingClientRect();
      const enough = 0.25 * Math.min(map.height, panel.clientHeight);
      if (entry.target.classList.contains("walk-card-foot")) {
        const top = panel.getBoundingClientRect().top;
        if (map.top >= top || map.bottom - top >= enough) continue;
        settleWalkCard(card);
        walkListings(card.dataset.walkEnter).forEach(unholdWalkCard);
        continue;
      }
      if (entry.intersectionRect.height < enough) continue;
      walkEntranceObserver.unobserve(entry.target);
      const listings = walkListings(card.dataset.walkEnter);
      walkEntrances.set(card.dataset.walkEnter, { at: performance.now(), listing: listings.indexOf(card), order });
      playWalkCard(card, order++, 0);
      // It plays once: its other listings are simply complete.
      listings.filter((other) => other !== card).forEach(unholdWalkCard);
    }
  }, { threshold: [0, 0.05, 0.1, 0.15, 0.2, 0.25] });
  headings.forEach((heading) => walkEntranceObserver.observe(heading));
  waiting.forEach((card) => card.querySelectorAll(".walk-card-map, .walk-card-foot").forEach((part) => walkEntranceObserver.observe(part)));
}

// Watches the panel, so every path that puts walk cards in it (full render, patch, slide) arms them before they are painted.
function watchWalkEntrances() {
  if (walkEntranceMutations || typeof IntersectionObserver !== "function" || typeof MutationObserver !== "function" || !els.inspectorBody) return;
  walkEntranceMutations = new MutationObserver(armWalkEntrances);
  walkEntranceMutations.observe(els.inspectorBody, { childList: true, subtree: true });
  new MutationObserver(() => { if (els.inspector.classList.contains("minimized")) settleWalkEntrances(); })
    .observe(els.inspector, { attributes: true, attributeFilter: ["class"] });
}

// `pulseFrom` is how many badges the groups above this list already hold: on the Walks page each badge pulses in its turn down the whole page.
function walkCardsHtml(entries, pulseFrom = 0) {
  const real = entries.filter(({ walk }) => !isStartOnlyWalk(walk));
  // Off a town page the key is the walk alone, so a list regrouping under town headings (a retried towns.json landing after a
  // failed first read) replays nothing, and a walk listed under several towns draws once.
  const listKey = state.townSlug || "walks";
  const pulse = state.walksPage && !townEntered.pulse.has("walks");
  watchWalkEntrances();
  const cards = real.length ? `<ul class="walk-list${pulse ? " walk-list--pulse" : ""}">${real.map(({ walk }, index) => walkCardTileHtml(walk).replace(/^<li>/, `<li data-walk-enter="${escapeHtml(`${listKey}/${walk.id}`)}"${pulse ? ` style="--walk-pulse:${Math.min(pulseFrom + index, 8)}"` : ""}>`)).join("")}</ul>` : "";
  return cards;
}

// A town address whose town cannot be shown says so, instead of silently showing plain Nearby: the towns file could not be
// read (with Retry) or the address names no town we have.
function townNoticeHtml() {
  // The address named a town we do not have (the path has already been rewritten to plain Nearby by now).
  if (state.townNotFound) return `<div class="town-notice" role="status"><p>We don't have a place called that. Showing the whole forest.</p></div>`;
  const pathname = window.location.pathname;
  const route = townWalksRoute(pathname) || townCategoryRoute(pathname);
  const slug = route && route.townSlug;
  if (!slug) return "";
  if (!loadedTowns()) {
    if (!townsRegistry.failed) return "";
    return `<div class="town-notice" role="status"><p>Couldn't load place details. Showing the whole forest.</p><button class="button button-ghost button-small walks-retry" type="button" data-towns-retry>Retry</button></div>`;
  }
  if (loadedTownBySlug(slug)) return "";
  return `<div class="town-notice" role="status"><p>We don't have a place called that. Showing the whole forest.</p></div>`;
}

function walksSectionHtml() {
  const sheet = townCategoryContext();
  const walks = loadedWalks();
  const heading = state.walksPage ? "Walks in Epping Forest" : sheet ? `Walks in ${sheet.town.name}` : "Walks";
  // The heading is for screen readers on both walks pages: a town's Walks tab and /walks show the walks themselves, with no title or total.
  const wrap = (inner) => `<section class="nearby-walks" aria-labelledby="nearbyWalksHeading"><div class="nearby-walks-head"><h3 id="nearbyWalksHeading" class="sr-only">${escapeHtml(heading)}</h3></div>${inner}</section>`;
  // /walks is grouped by town, so it also waits for the towns read to settle (read, or failed): drawing a flat list first
  // would move the first map up, then down again under its town heading.
  const awaitingTowns = state.walksPage && !loadedTowns() && !townsRegistry.failed;
  if (!walks || awaitingTowns) {
    const status = !walks && walksRegistry.settled ? walksUnavailableHtml() : walksSkeletonHtml({ heading: state.walksPage });
    // The generated page's own walk cards stay readable until walks.json arrives, and after it fails, with the notice under them.
    const kept = sheet && _serverRenderedTownPage === sheet.town.slug ? _serverWalkCardsHtml : "";
    return wrap(`${kept}${status}`);
  }
  if (state.walksPage) return wrap(`${walksScoreMarkup(walks, walkProgressOf, escapeHtml, walkCheckpointCoinsNow)}${walksPageGroupsHtml(walks)}${listCtaMarkup({ href: "/places/", label: "Explore other places", attrs: "data-explore-forest" })}`);
  const entries = walksByStartDistance(walks, walksOrigin(), distanceMetres, sheet ? sheet.town.slug : null);
  if (!entries.length) {
    const hooks = { className: "walks-empty", titleClass: "empty", hintClass: "walks-empty-hint", actionsClass: "walks-empty-links" };
    if (!sheet) return wrap(uiEmptyStateHtml({ ...hooks, title: "No walks to show yet.", hintHtml: "Walks will appear here as soon as they are ready." }));
    const name = escapeHtml(sheet.town.name);
    return wrap(uiEmptyStateHtml({ ...hooks, title: `No walks pass through ${name} yet.`, hintHtml: "Try another place, or see every walk in the forest.", actionsHtml: '<button class="button button-ghost button-small walks-empty-pick" type="button" data-town-picker-open>Choose another place</button>' }));
  }
  return wrap(`${walksScoreMarkup(walks, walkProgressOf, escapeHtml, walkCheckpointCoinsNow)}${walkCardsHtml(entries)}${sheet ? listCtaMarkup({ href: "/walks", label: "See all walks", iconHtml: appIconHtml("walks-waymarked", "app-icon"), attrs: "data-all-walks" }) : ""}`);
}

function walksCountText(count) {
  return `${count} ${count === 1 ? "walk" : "walks"}`;
}

// The /walks page: every walk, under each town it passes through (so a walk through three towns is listed three times).
function walksPageGroupsHtml(walks) {
  const towns = loadedTowns();
  const groups = towns ? walksGroupedByTown(walks, towns) : [];
  const realGroups = groups.map(({ town, walks: inTown }) => ({ town, walks: inTown.filter((walk) => !isStartOnlyWalk(walk)) })).filter((group) => group.walks.length);
  if (!realGroups.length) return walkCardsHtml(walks.filter((walk) => !isStartOnlyWalk(walk)).map((walk) => ({ walk })));
  let before = 0;
  return realGroups.map(({ town, walks: inTown }) => {
    const html = `<section class="walks-town-group" data-walks-town="${escapeHtml(town.slug)}" aria-label="${escapeHtml(`Walks in ${town.name}`)}"><h3 class="detail-section-heading">${escapeHtml(town.name)}</h3>` +
      `${walkCardsHtml(inTown.map((walk) => ({ walk })), before)}</section>`;
    before += inTown.length;
    return html;
  }).join("");
}

// The "All walks" link (town Walks tab, Walks chip list): the /walks page, in the app.
function openWalksPage({ keepUrl = false } = {}) {
  if (!walksEnabled()) return;
  if (typeof trackGaScreenView === "function") trackGaScreenView("Walks");
  // Clicked from the /places/ page's own tab strip, the towns map is still choosing: that choice is over, so the Walks page takes the panel and the map.
  const fromTownsPage = onTownsPage();
  if (townPickerState.overlay) dismissTownPicker({ refit: false, render: false, keepUrl: true });
  state.walksPage = true;
  townEntered.pulse.clear(); // every open of the page pulses the badges again
  state.townSlug = null;
  state.townCameraMovedFor = null;
  state.townTab = "about";
  state.townNotFound = false;
  state.townArrivalPending = false;
  setOverviewFilters([WALKS_FILTER_KEY], { persist: false, render: false });
  const lengthBefore = history.length;
  const leftAnotherScreen = !isOverviewScreenActive();
  if (leftAnotherScreen) {
    // The one render of the list is the selectOverview below (a second would cancel the slide this one starts).
    goToInitialView(false, { render: false });
    // Going to Nearby leaves the walks page and restores the saved filters: this is the walks page, so put both back.
    state.walksPage = true;
    setOverviewFilters([WALKS_FILTER_KEY], { persist: false, render: false });
    // The Nearby entry Nearby just wrote becomes /walks before the panel is drawn, so drawing it adds no entry of its own.
    if (!keepUrl && history.length > lengthBefore) writeHistoryEntry("replaceState", { ...(history.state || {}) }, WALKS_PAGE_PATH);
  }
  selectOverview(leftAnotherScreen);
  // Leaving a walk screen already pushed the Nearby entry for the render: that entry becomes /walks (one entry for the page,
  // never /nearby and /walks stacked, nor a second /walks beside an existing one).
  if (!keepUrl) writeHistoryEntry(fromTownsPage || history.length > lengthBefore || window.location.pathname === WALKS_PAGE_PATH ? "replaceState" : "pushState", { ...(history.state || {}) }, WALKS_PAGE_PATH);
  ensureOverviewTargetsVisible({ animate: true, durationMs: OVERVIEW_REFIT_ANIMATION_MS, deliberate: true });
}

// The forest-wide places view's panel (/places/, while state.townChoosing): the Places | Walks tabs and the plain list of places, each a
// full-width button with its signpost (a tap goes to that place). The Walks tab is /walks. No walk cards here, no place list.
function forestSectionTabsHtml(current) {
  return sectionTabsMarkup({
    current,
    hrefs: { places: "/places/", nearby: "/nearby", walks: WALKS_PAGE_PATH },
    label: "Epping Forest sections",
    scope: "forest",
    walks: walksEnabled() || walksAnswerPending(),
    walksAttrs: "data-all-walks",
    // The forest Places tab opens the places view (the towns map and list) like the Explore button; a plain link would only change the address.
    placesAttrs: "data-explore-forest",
    escape: escapeHtml,
  });
}
function forestTabsHtml() {
  return forestSectionTabsHtml("places");
}
// The fix the Places list is sorted for (js/towns.js nextTownAnchor): rows re-sort and re-measure only when the reader has moved on.
let forestOrderAnchor = null;
function forestPanelHtml() {
  const towns = loadedTowns() || [];
  const fix = hasRealLocation() ? { latitude: state.userLocation.latitude, longitude: state.userLocation.longitude } : null;
  forestOrderAnchor = nextTownAnchor(forestOrderAnchor, fix, distanceMetres);
  const items = townsNearestFirst(towns, forestOrderAnchor, distanceMetres).map(({ town }) => `<li>${townRowMarkup({ slug: town.slug, name: town.name, tagline: townTagline(town), iconHtml: appIconHtml(townButtonIconName(town.signpost) || town.icon || "nearby", "app-icon") }, escapeHtml)}</li>`).join("");
  return `${forestTabsHtml()}<section class="town-about forest-about" data-forest-panel aria-label="Places in Epping Forest"><ul class="nearest-list related-cards">${items}</ul></section>`;
}

// "Located in" (the town row) on a place that lies inside a town (the first town in file order whose border holds it).
function placePartOfHtml(place) {
  const towns = loadedTowns();
  if (!towns || !place) return "";
  const town = townForPoint(towns, Number(place.longitude), Number(place.latitude));
  return town ? townLocatedInMarkup(town, appIconHtml(townButtonIconName(town.signpost) || town.icon || "nearby"), escapeHtml) : "";
}

// "On the <walk>" rows for a place that is a stop of one or more walks.
function placeWalkRowsHtml(place) {
  const walks = loadedWalks();
  if (!walks || !place) return "";
  const pace = walkingDistanceToMetres(1);
  return walksForPlace(walks, place, placeTitle(place), distanceMetres)
    .map(({ walk, stopIndex }) => {
      return walkStopRowMarkup(walk, stopIndex, walkLengthTimeText(walk, distanceMetres, pace), appIconHtml(walk.icon), escapeHtml, walkJourneyFor(walk, { fetch: false }));
    }).join("");
}

// Listeners for the walk and town modules, registered here so they keep their place in the boot order.
wireWalkCheckpointRetry();
wireWatchCheckIns();
wireWalkRecording();
wireWalkLockScreen();
wireNearbyLockScreen();

// The map the reader has moved away from its home framing where there is no free pan to carry the Recentre button:
// Community far from the forest and a selected place with no fix (state.homeMovedFor holds that screen's selection, so
// another screen starts fresh). Called by every gesture that moves the map (markMapMovedAway).
function markMapMovedAway() {
  markWalkMapExplored();
  markSurveyCameraMoved();
  const policy = mapGesturePolicyNow();
  if ((policy.screen === "community" || policy.screen === "place") && !freePanEligible()) state.homeMovedFor = state.selected;
  // The walk and town marks are made above, before homeMovedFor: show the pill for whichever applies now, not on the next frame.
  syncWalkBackButton();
}

// Where the single "back" pill (#walkBackButton) leads for the screen on show, or null while the map is at home:
// the 3D Places map, a walk, a town, Community far from the forest and a selected place with no fix. The anchored screens (Nearby, a
// selected place with a fix, Community near the forest) have the round Recentre control (#recentreMapButton) instead.
function mapHomePill() {
  const places = typeof placesMapHomePill === "function" ? placesMapHomePill() : null;
  if (places) return places;
  if (state.freePan && recentreShowsRoute() && !secondaryScreenActive()) return { name: "Back to route", go: recentreMap };
  const town = townMapShowing() ? townFrameScope() : null;
  // A map still turned by hand is off home too, however it got to this screen.
  if (town && (state.townCameraMovedFor === town.town.slug || state.userHeading != null)) return { name: `Back to ${town.town.name}`, go: backToTown };
  if (walkMapExplored() || (state.userHeading != null && walkScreen() && !walkScreen().navTarget)) return { name: "Back to the walk", go: walkBackToRoute };
  // Not under the 3D map, which has its own way back.
  if (state.homeMovedFor && state.homeMovedFor === state.selected && !state.freePan && !(typeof placesMapCovering === "function" && placesMapCovering())) {
    return communityScreenOpen()
      ? { name: "Back to High Beach", go: recentreCommunityHome }
      : { name: "Back to the place", go: recentreSelectedPlaceHome };
  }
  return null;
}

// Called as the map is explored, as the walk is framed and every frame (reconcileFreePan), so it also goes when the walk is left.
function syncWalkBackButton() {
  const button = els.walkBackButton;
  if (!button) return;
  const pill = mapHomePill();
  const name = pill ? pill.name : button.title;
  if (button.title !== name) {
    button.title = name;
    button.setAttribute("aria-label", name);
    const label = button.querySelector(".walk-back-label");
    if (label) label.textContent = name;
  }
  const show = Boolean(pill);
  if (button.hidden === !show) return;
  const hadFocus = !show && document.activeElement === button;
  button.hidden = !show;
  if (!hadFocus || !els.canvas) return;
  // Under the 3D picture the map cannot be seen: the focus goes to the panel, by its handle on a phone and by its title beside the map.
  let to = els.recentreMapButton && !els.recentreMapButton.hidden ? els.recentreMapButton : els.canvas;
  if (typeof placesMapCovering === "function" && placesMapCovering()) {
    to = document.getElementById(isBottomSheetLayout() ? "inspectorDragHandle" : "inspectorTitle");
    if (!to.matches("button, [tabindex]")) to.tabIndex = -1;
  }
  to.focus({ preventScroll: true });
}

// The map the reader has moved goes back to the whole town, as it was framed on arrival.
function backToTown() {
  dropUserHeading();
  state.townCameraMovedFor = null;
  _townWholeKey = townChosenKey();
  stopViewportAnimation();
  townFocusLive = true;
  try { ensureOverviewTargetsVisible({ animate: !prefersReducedMotion(), force: true }); } finally { townFocusLive = false; }
  syncWalkBackButton();
}

function recentreCommunityHome() {
  dropUserHeading();
  state.homeMovedFor = null;
  stopViewportAnimation();
  ensureOverviewTargetsVisible({ animate: !prefersReducedMotion(), force: true, deliberate: true });
  syncWalkBackButton();
}

function recentreSelectedPlaceHome() {
  dropUserHeading();
  state.homeMovedFor = null;
  stopViewportAnimation();
  ensureUserAndSelectionVisible({ animate: !prefersReducedMotion(), force: true, deliberate: true });
  syncWalkBackButton();
}

function walkBackToRoute() {
  const pill = mapHomePill();
  if (pill && pill.go !== walkBackToRoute) return pill.go();
  const screen = walkScreen();
  const walk = screen && loadedWalkById(screen.walkId);
  if (!walk) return;
  dropUserHeading();
  frameWalk(walk, Number.isInteger(screen.stopIndex) ? screen.stopIndex : null, { animate: !prefersReducedMotion() });
}

// Screens whose map is always flat: the walks pages (/walks and a town's Walks tab), the forest-wide towns map and a town's own
// page on any tab (and a place opened inside that town), and with reduced motion a walk. The pitch eases to 0 there (the phone's own tilt is ignored) and the 3D view returns on leaving.
function walkStopNavigable(screen) {
  if (!Number.isInteger(screen.stopIndex) || screen.complete || !hasRealLocation()) return false;
  const walk = loadedWalkById(screen.walkId);
  return Boolean(walk && walk.stops[screen.stopIndex]) && !walkProgressOf(walk).reached.includes(screen.stopIndex);
}

function tiltFlatScreenActive() {
  // A place the reader has opened (inside a town too) is a location like any other: it follows the phone's pitch, as
  // tiltActive() does. Only the screens that frame many places (a town's own page, its lists) stay flat.
  if (state.searchScreenOpen || state.townChoosing || walksPageShowing() || radiusOffSurvey()) return true;
  // A walk leans back with the phone as Nearby does (its camera is still held on the walk: js/tilt.js tiltFitFlatPoints). With
  // reduced motion it is flat, except an unreached stop with a location, which the reader is being navigated to like any place.
  // Mirrors selectedCompassTarget's navTarget condition without creating it.
  const walkOpen = walkScreen();
  if (walkOpen) return prefersReducedMotion() && !walkStopNavigable(walkOpen);
  // Read the selection's type, not selectedCompassTarget(), which can create a walk stop's navTarget as a side effect.
  const placeOpen = Boolean(state.selected) && state.selected.type !== "walk";
  return Boolean(townFrameScope()) && !placeOpen;
}

wireWalkConfettiPoint();
wireKeepScreenOn();
wireTapHaptics();

wireTownPickerEvents();
if (typeof wirePlacesMap3d === "function") wirePlacesMap3d();
if (typeof wirePlacesMapOffline === "function") wirePlacesMapOffline();
if (window.TownTrains && typeof placesMapLive === "function") window.TownTrains.wire(els.inspectorBody, placesMapLive);

// Choosing a town is a map view: every town's area is drawn (js/renderer.js drawTownChoiceAreas) and a tap inside one
// chooses it. The camera shows all of them.
function allTownsFitPoints() {
  const points = [];
  for (const town of loadedTowns() || []) {
    // cameraBounds keeps the all-towns frame (and so the zoom baseline) steady when a town's drawn area is tighter than its frame.
    const [west, south, east, north] = town.cameraBounds || town.bounds;
    for (const [lon, lat] of [[west, south], [east, south], [east, north], [west, north]]) points.push(projectLonLat(lon, lat));
  }
  return points;
}

// The town under a tap while choosing one, or null.
function townAtScreenPoint(screen) {
  // A town's drawn label (name pill and badge, at least 44 css px to tap) is a target before its area, so a label that
  // hangs outside its own town, or over a neighbour, still opens the town it names.
  if (state.townChoosing && townLabelHitRects) {
    const label = townLabelAt(townLabelHitRects, screen.x, screen.y, 44 * pixelRatio());
    if (label) return (loadedTowns() || []).find((town) => town.slug === label.slug) || null;
  }
  const world = screenToWorld(screen.x, screen.y);
  const at = unprojectPoint(world);
  return townForPoint(loadedTowns() || [], at.longitude, at.latitude);
}

// Hover on the places map (mouse-like pointers only): the town under the pointer, or whose list row is under it, is drawn highlighted
// and its row takes the row's hover look (.is-map-hover). Redraws only when the town changes.
function townHoverEnabled() {
  return typeof window.matchMedia === "function" && window.matchMedia("(hover: hover) and (pointer: fine)").matches;
}
let townHoverDrawTimer = 0;
function setTownHover(slug, { deferDraw = false } = {}) {
  const next = slug && state.townChoosing && townHoverEnabled() ? slug : null;
  if (state.townHover === next) return;
  state.townHover = next;
  syncTownHoverRows();
  if (typeof placesMapPoint === "function") placesMapPoint(next);
  clearTimeout(townHoverDrawTimer);
  townHoverDrawTimer = 0;
  if (!deferDraw) { requestDraw(); return; }
  // Row hover: the map redraw is heavy and can starve the badge's CSS ease of frames, which reads as a snap. Wait until the ease
  // has finished (restarting if the pointer moves to another row) and draw whatever town is highlighted then.
  townHoverDrawTimer = setTimeout(() => { townHoverDrawTimer = 0; requestDraw(); }, 320);
}
// The row of the hovered town wears .is-map-hover. Also run after the forest panel renders, which replaces the rows.
function syncTownHoverRows() {
  for (const row of document.querySelectorAll("[data-forest-town].town-row")) row.classList.toggle("is-map-hover", Boolean(state.townHover) && row.dataset.forestTown === state.townHover);
}
function setupTownHoverRows() {
  const rowOf = (event) => (event.target.closest ? event.target.closest(".forest-about [data-forest-town]") : null);
  document.addEventListener("pointerover", (event) => {
    if (event.pointerType !== "mouse" || !state.townChoosing) return;
    const row = rowOf(event);
    if (row) setTownHover(row.dataset.forestTown, { deferDraw: true });
  });
  document.addEventListener("pointerout", (event) => {
    if (event.pointerType !== "mouse" || !state.townChoosing) return;
    const row = rowOf(event);
    if (row && !row.contains(event.relatedTarget)) setTownHover(null, { deferDraw: true });
  });
  // The keyboard's focus on a row does the same.
  document.addEventListener("focusin", (event) => {
    const row = state.townChoosing && rowOf(event);
    if (row && row.matches(":focus-visible")) setTownHover(row.dataset.forestTown, { deferDraw: true });
  });
  document.addEventListener("focusout", (event) => {
    const row = state.townChoosing && rowOf(event);
    if (row && row.dataset.forestTown === state.townHover) setTownHover(null, { deferDraw: true });
  });
}

// The points that frame a town: its drawn bounds, so the camera shows the whole town, centred, whoever is where.
// A town category page ("Pubs in Loughton") frames the places it lists, not the whole town: a handful of pubs in the middle of the parish
// would otherwise be a patch too small on screen to show anything but one cluster. The frame is those places' box with a margin, never
// smaller than TOWN_CATEGORY_FRAME_MIN_SHARE of the town in either direction and never outside the town.
const TOWN_CATEGORY_FRAME_MARGIN = 0.18;
const TOWN_CATEGORY_FRAME_MIN_SHARE = 0.3;
function townCategoryFrameBounds(context) {
  const [west, south, east, north] = context.town.bounds;
  // The places the list shows now (the route's category while the rail still shows exactly it, else the town under a plain
  // "Places" heading, which frames the whole town): changing the rail never leaves places off screen.
  const scope = townCategoryScope();
  if (!scope || scope.def === TOWN_PLACES_DEF || townPlacesPending()) return [west, south, east, north];
  const places = townScopePlaces(scope).filter((place) => Number.isFinite(place.longitude) && Number.isFinite(place.latitude));
  if (places.length < 2) return [west, south, east, north];
  const lons = places.map((place) => place.longitude), lats = places.map((place) => place.latitude);
  const grow = (low, high, townLow, townHigh) => {
    const span = Math.max(high - low, (townHigh - townLow) * TOWN_CATEGORY_FRAME_MIN_SHARE) * (1 + 2 * TOWN_CATEGORY_FRAME_MARGIN);
    let from = (low + high) / 2 - span / 2, to = (low + high) / 2 + span / 2;
    if (from < townLow) { to += townLow - from; from = townLow; }
    if (to > townHigh) { from -= to - townHigh; to = townHigh; }
    return [Math.max(from, townLow), Math.min(to, townHigh)];
  };
  const [lonFrom, lonTo] = grow(Math.min(...lons), Math.max(...lons), west, east);
  const [latFrom, latTo] = grow(Math.min(...lats), Math.max(...lats), south, north);
  return [lonFrom, latFrom, lonTo, latTo];
}
function townFitPoints(context) {
  const [west, south, east, north] = townCategoryFrameBounds(context);
  return [[west, south], [east, south], [east, north], [west, north]].map(([lon, lat]) => projectLonLat(lon, lat));
}

// The flat map's side of the 3D map's `placesMapChosenFrom`: with a kind chosen on a town, where the whole town would show its places as
// fewer than three groups or pins, the box of as many of them as can be seen as three (the farthest left out first). Else null.
let _townChosen = { key: null, points: null };
let _townWholeKey = null;
const townChosenKey = () => `${window.location.pathname}|${state.overviewFilters.join()}`;
function townChosenPoints(context) {
  const rect = townFocusRect();
  if (townChosenKey() === _townWholeKey || !rect || state.overviewFilters.length >= everythingFilterKeys().length) return null;
  const lookup = activeIconLookup();
  const key = `${townChosenKey()}|${Math.round(rect.width)}x${Math.round(rect.height)}|${Object.values(lookup).reduce((n, items) => n + (items.size ?? items.length ?? 0), 0)}`;
  if (_townChosen.key === key) return _townChosen.points;
  _townChosen = { key, points: null };
  let kept = Object.entries(lookup).flatMap(([type, items]) => (type === "path" ? [] : Array.from(items)).filter((item) => item.point && pointInTown(context.town, item.longitude, item.latitude)).map((item) => ({ type, item })));
  if (kept.length < 3 || kept.length > 300) return null;
  const pad = Math.min((radiusOffSurvey() ? DEFAULT_FIT_PADDING_PX : OVERVIEW_FIT_PADDING_PX) * pixelRatio(), rect.width * 0.2);
  const middle = (axis) => kept.map(({ item }) => item.point[axis]).sort((a, b) => a - b)[kept.length >> 1];
  const [midX, midY] = [middle("x"), middle("y")];
  const boxOf = (points) => points.reduce(expandBounds, { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity });
  // The groups and pins that would be in sight with `box` fitted to the map, drawn `near` times nearer than that.
  const parts = (box, near = 1) => {
    const scale = Math.min(near * Math.min((rect.width - pad * 2) / Math.max(1e-4, box.maxX - box.minX), Math.max(1, rect.height - pad * 2) / Math.max(1e-4, box.maxY - box.minY)), clusterTapScaleCeiling());
    const members = {};
    for (const { type, item } of kept) (members[type] || (members[type] = [])).push(item);
    _markerMemory.delete("town-chosen");
    const [tx, ty] = [rect.x + rect.width / 2 - ((box.minX + box.maxX) / 2) * scale, rect.y + rect.height / 2 - ((box.minY + box.maxY) / 2) * scale];
    const count = groupMapMarkers(members, (p) => ({ x: p.x * scale + tx, y: p.y * scale + ty }), "town-chosen", false, false, rect)
      .filter(({ screenPt: at }) => at.x >= rect.x && at.x <= rect.x + rect.width && at.y >= rect.y && at.y <= rect.y + rect.height).length;
    _markerMemory.delete("town-chosen");
    return count;
  };
  let points = null;
  if (parts(boxOf(townFitPoints(context))) < 3) {
    kept.sort((a, b) => Math.hypot(a.item.point.x - midX, a.item.point.y - midY) - Math.hypot(b.item.point.x - midX, b.item.point.y - midY));
    for (; kept.length >= 3 && !points; kept.pop()) {
      const box = boxOf(kept.map(({ item }) => item.point));
      // Those as they fit, or a little nearer about their middle.
      const near = [1, 1.3, 1.7].find((n) => parts(box, n) >= 3);
      if (!near) continue;
      const [x, y, w, h] = [(box.minX + box.maxX) / 2, (box.minY + box.maxY) / 2, (box.maxX - box.minX) / 2 / near, (box.maxY - box.minY) / 2 / near];
      points = [{ x: x - w, y: y - h }, { x: x + w, y: y + h }];
    }
  }
  _townChosen.points = points;
  return points;
}

// The map a town is framed in: the sheet and nav left out, measured once the sheet has settled when townFocusLive is set.
let townFocusLive = false;
function townFocusRect() {
  return bestVisibleCanvasRect({ assumeInspectorOpen: !townFocusLive });
}

// On a town the camera frames the town alone. A reader whose marker is off the map as it is now (outside the town, or the
// map moved away from them) gets an arrow on the edge of the free map area, pointing from the middle of what is on screen
// to where they are, so it turns as the map is panned and zoomed; with the marker in view, or no real fix, there is none.
function updateTownUserArrow() {
  const arrow = document.getElementById("townUserArrow");
  if (!arrow) return;
  const hide = () => { if (!arrow.hidden) arrow.hidden = true; };
  if (!state.dataLoaded) return hide();
  const scope = townFrameScope();
  const fix = state.userLocation;
  // Once a place is open the map shows the reader as well as the place, so there is nothing to point towards.
  if (!scope || state.townChoosing || state.selected || !fix || !hasRealLocation() || !(state.canvasVisibleWidth > 0)) return hide();
  // A raised 3D town is turned and leans, so it says where they are on it. The 2D map is flat and north-up.
  const on3d = typeof placesMapReader === "function" ? placesMapReader(fix) : null;
  const [west, south, east, north] = scope.town.bounds;
  let user = on3d ? on3d.at : worldToScreen(projectLonLat(fix.longitude, fix.latitude));
  const rect = bestVisibleCanvasRect();
  if (!rect) return hide();
  if (!user) {
    // Behind the camera: the way over the ground from the town's middle, turned as the town is.
    const way = ((bearingDegrees((south + north) / 2, (west + east) / 2, fix.latitude, fix.longitude) + on3d.turn) * Math.PI) / 180;
    user = { x: rect.x + rect.width / 2 + Math.sin(way) * 1e6, y: rect.y + rect.height / 2 - Math.cos(way) * 1e6 };
  }
  if (!Number.isFinite(user.x) || !Number.isFinite(user.y)) return hide();
  if (user.x >= rect.x && user.x <= rect.x + rect.width && user.y >= rect.y && user.y <= rect.y + rect.height) return hide();
  const cx = rect.x + rect.width / 2;
  const cy = rect.y + rect.height / 2;
  let dx = user.x - cx;
  let dy = user.y - cy;
  if (!Number.isFinite(dx) || !Number.isFinite(dy) || (dx === 0 && dy === 0)) return hide();
  const length = Math.hypot(dx, dy);
  dx /= length;
  dy /= length;
  const margin = 28 * pixelRatio();
  const reachX = Math.max(1, rect.width / 2 - margin);
  const reachY = Math.max(1, rect.height / 2 - margin);
  const t = Math.min(dx ? reachX / Math.abs(dx) : Infinity, dy ? reachY / Math.abs(dy) : Infinity);
  const stage = (els.mapStage || els.canvas).getBoundingClientRect();
  const toCss = stage.width / (state.canvasVisibleWidth || stage.width);
  const x = (cx + dx * t) * toCss;
  let y = (cy + dy * t) * toCss;
  // Clear of the way-back pill and of any card over the map: below one at the top, above one at the foot.
  const clear = 22; // half the arrow, turned, and a little air
  for (const el of [els.walkBackButton, ...noticeCardElements()]) {
    if (!el || el.hidden || el.classList.contains("fading-out")) continue;
    const box = el.getBoundingClientRect();
    if (!box.height) continue;
    const top = box.top - stage.top - clear, bottom = box.bottom - stage.top + clear;
    if (x <= box.left - stage.left - clear || x >= box.right - stage.left + clear || y <= top || y >= bottom) continue;
    y = top + bottom < (cy * 2) * toCss ? bottom : top;
  }
  arrow.style.transform = `translate(${x}px, ${y}px) rotate(${Math.atan2(dx, -dy) * 180 / Math.PI}deg)`;
  // The compass bearing is the direction on the screen less the town's turn.
  const bearing = normalizeDegrees(Math.atan2(dx, -dy) * 180 / Math.PI - (on3d ? on3d.turn : 0));
  const inTown = fix.longitude >= west && fix.longitude <= east && fix.latitude >= south && fix.latitude <= north;
  arrow.setAttribute("aria-label", inTown ? `You are off the map to the ${bearingCardinal(bearing)}` : `You are ${bearingCardinal(bearing)} of ${scope.town.name}`);
  arrow.dataset.bearing = String(Math.round(bearing));
  arrow.hidden = false;
}

// Every place/tree/water matching one filter key, dataset order, no distance -- there is no
// origin to measure from. Used only for the no-location /nearby/<slug> fallback below; the normal
// Nearby list always has an origin and goes through overviewItemsForActiveFilter() instead.
function allEntriesForFilterKey(filterKey) {
  if (filterKey === "trees") {
    return state.trees.map((tree) => ({ kind: "tree", type: "tree", item: tree }))
      .concat(state.townTrees.map((tree) => ({ kind: "tree", type: "town-tree", item: tree })));
  }
  if (filterKey === "ponds_streams") {
    return state.waterFeatures.map((water) => ({ kind: "ponds_streams", type: "water", item: water }));
  }
  return state.landmarks
    .filter((place) => matchesPlaceFilter(place, filterKey))
    .map((place) => ({ kind: filterKey, type: "landmark", item: place }));
}

// allEntriesForFilterKey, unioned across every active filter -- a /nearby/<slug> group page
// (e.g. /nearby/food) arrives with several filters active at once, not the one a subfilter page
// sets, and the no-location fallbacks below need every one of them listed, not just the first.
// A place matching two active filters at once is listed under each, same as the normal
// with-location path (overviewItemsForActiveFilter) already does -- not deduplicated here either.
// A /nearby/<slug>/ category landing (one subfilter's page or a whole group's) is a survey of every place in
// that category round the forest, with or without a real fix: it frames them all and applies no radius (no
// ring, no pill, the Nearby list is the "All" nearest-first list), and a real GPS fix does not end it (it only
// re-sorts the list from the fix). It holds only while the filters are still the page's own ephemeral lens, with
// no cluster expanded and no explicit ?radius=; a filter the reader changed or any other screen gets the ordinary
// radius view. A category with nothing located to frame falls back to the ring (see nearbyCameraFitPoints).
let _surveyMemo = null;
// The page address, read once and kept: reading window.location is slow and a heading-up redraw asks for it thousands of times.
// The address changes only through history.pushState/replaceState or Back/forward, which drop the copy; a caller that changes
// it any other way (a test writing window.location) calls refreshAddress().
let _addressCopy = null;
let _addressEpoch = 0;
function refreshAddress() {
  _addressCopy = null;
  _addressEpoch += 1;
}
function currentAddress() {
  if (!_addressCopy) _addressCopy = { pathname: window.location.pathname, search: window.location.search, epoch: _addressEpoch };
  return _addressCopy;
}
if (typeof history !== "undefined" && typeof window !== "undefined" && typeof window.addEventListener === "function") {
  for (const method of ["pushState", "replaceState"]) {
    const original = history[method];
    if (typeof original === "function") {
      history[method] = function (...args) {
        const result = original.apply(this, args);
        refreshAddress();
        return result;
      };
    }
  }
  // Capture, so the address copy is fresh before the app's own popstate handler redraws the list from it (a Back that
  // redrew first read the address of the place just left and drew the list as the ring list, not the category survey).
  window.addEventListener("popstate", refreshAddress, true);
  window.addEventListener("hashchange", refreshAddress, true);
}
function categoryLandingSurvey() {
  // Asked several times a frame, so the path and query are only re-read when what they depend on changes.
  const filters = state.overviewFilters;
  // The cases computeCategoryLandingSurvey answers "no" to before it reads the address.
  if (state.clusterExpanded || !state.overviewFiltersEphemeral || !filters.length) return false;
  const address = currentAddress();
  const memo = _surveyMemo;
  if (memo && memo.filters === filters && memo.length === filters.length
    && memo.ephemeral === state.overviewFiltersEphemeral && memo.expanded === state.clusterExpanded
    && memo.anchored === Boolean(state.nearbyAnchor)
    && memo.address === address) return memo.result;
  const result = computeCategoryLandingSurvey();
  _surveyMemo = {
    filters, length: filters.length, ephemeral: state.overviewFiltersEphemeral,
    expanded: state.clusterExpanded, anchored: Boolean(state.nearbyAnchor), address, result,
  };
  return result;
}

function computeCategoryLandingSurvey() {
  if (state.clusterExpanded || !state.overviewFiltersEphemeral || !state.overviewFilters.length) return false;
  // A landing browsing a tapped spot (#near=) is "places around there": the ring around that spot, not the survey.
  if (state.nearbyAnchor) return false;
  // An explicit ?radius= is the reader's own choice of radius: it wins, so no survey.
  const address = currentAddress();
  if (new URLSearchParams(address.search).has("radius")) return false;
  const landing = filterKeysFromFindPath(address.pathname);
  return landing.length > 0
    && landing.length === state.overviewFilters.length
    && landing.every((key) => state.overviewFilters.includes(key));
}

// The projected position of every located place matching the active filters, for the survey's camera
// fit. Memoized per filter set and the datasets those filters read (trees, water, places): /nearby/trees
// (and groups holding trees) is ~25k points, and the fit is asked for more than once per frame while the
// camera settles. Tree points are projected straight from state.trees, with no per-tree entry wrappers.
let _surveyFitCache = null;
// The top-level Walks page (/walks, no town, no single walk) surveys every walk: the camera shows all their routes and stops with no walking ring.
function walksPageSurvey() {
  return Boolean(state.walksPage && state.overviewFilters.length === 1 && state.overviewFilters[0] === WALKS_FILTER_KEY && !state.townSlug && !state.clusterExpanded && !walkScreen() && !state.selected && isOverviewScreenActive());
}
// The all-walks page frames the forest itself (the towns' bounds, as the Places map does), not the union of every route: a few
// walks run well beyond the forest, and fitting them left the forest a small island. Those routes simply run off the edge of the map.
function walksPageFitPoints() {
  return allTownsFitPoints();
}
function categorySurveyFitPoints() {
  if (walksPageSurvey()) return walksPageFitPoints();
  const filters = state.overviewFilters;
  const key = filters.join(",");
  const wantsTrees = filters.includes("trees");
  const wantsWater = filters.includes("ponds_streams");
  const wantsPlaces = filters.some((filterKey) => filterKey !== "trees" && filterKey !== "ponds_streams");
  const trees = wantsTrees ? state.trees : null;
  const water = wantsWater ? state.waterFeatures : null;
  const places = wantsPlaces ? state.landmarks : null;
  const cache = _surveyFitCache;
  if (cache && cache.key === key && cache.trees === trees && cache.landmarks === places
    && cache.waterFeatures === water) return cache.points;
  const points = [];
  const add = (item) => {
    const { latitude, longitude } = item;
    if (Number.isFinite(latitude) && Number.isFinite(longitude)) points.push(projectLonLat(longitude, latitude));
  };
  for (const filterKey of filters) {
    if (filterKey === "trees") state.trees.forEach(add);
    else if (filterKey === "ponds_streams") state.waterFeatures.forEach(add);
    else for (const place of state.landmarks) if (matchesPlaceFilter(place, filterKey)) add(place);
  }
  _surveyFitCache = { key, points, trees, landmarks: places, waterFeatures: water };
  return points;
}

// A survey frames EVERY located point of the active filters (a shop or station well beyond the forest is
// still in view; nothing is clamped out), and never zooms in past this many metres across.
const SURVEY_MIN_SPAN_METRES = 1500;
// A pin is drawn above the point it marks, so a point at the fit's top edge would have its pin cut off by the
// canvas edge. The survey fit leaves this much extra room above the points (CSS px, on top of the fit padding).
const SURVEY_PIN_HEADROOM_PX = 44;

// The box the survey camera frames: the bounding box of every one of the category's own points, never narrower than
// SURVEY_MIN_SPAN_METRES (a few clustered monuments still show the ground round them). Returned as its four
// corners, cached with the points so the ~25k-point scan is not rerun on every fit request.
let _surveyFrameCache = null;
function categorySurveyFramePoints() {
  const points = categorySurveyFitPoints();
  const cache = _surveyFrameCache;
  if (cache && cache.points === points) return cache.corners;
  let box = null;
  for (const point of points) {
    box = box
      ? { minX: Math.min(box.minX, point.x), maxX: Math.max(box.maxX, point.x), minY: Math.min(box.minY, point.y), maxY: Math.max(box.maxY, point.y) }
      : { minX: point.x, maxX: point.x, minY: point.y, maxY: point.y };
  }
  if (!box) return [];
  const centre = { x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 };
  const minSpan = metresToWorldUnits(SURVEY_MIN_SPAN_METRES, unprojectPoint(centre).latitude);
  const halfX = Math.max((box.maxX - box.minX) / 2, minSpan / 2);
  const halfY = Math.max((box.maxY - box.minY) / 2, minSpan / 2);
  const corners = [
    { x: centre.x - halfX, y: centre.y - halfY }, { x: centre.x + halfX, y: centre.y - halfY },
    { x: centre.x - halfX, y: centre.y + halfY }, { x: centre.x + halfX, y: centre.y + halfY },
  ];
  _surveyFrameCache = { points, corners };
  return corners;
}

// The reader has panned or zoomed this survey by hand (a plain pan on a map with no location sets no
// free-pan state): late data must not pull the camera back. Keyed on the filter set, like
// manualCameraOverrideFor is on the selection, so another landing hands the camera back.
function markSurveyCameraMoved() {
  if (state.searchScreenOpen) searchMapTakenByReader();
  if (radiusOffSurvey()) state.surveyCameraMovedFor = state.overviewFilters.join(",");
  const town = townFrameScope();
  if (town && town.town) state.townCameraMovedFor = town.town.slug;
  if (state.townChoosing) state.townsCameraMoved = true;
}

function surveyCameraMovedByReader() {
  return state.surveyCameraMovedFor != null && state.surveyCameraMovedFor === state.overviewFilters.join(",");
}

// Trees, water and places arrive after the first reveal and join the map without moving the camera, so
// a survey framed before they landed (/nearby/trees opens with no trees yet) would stay framed on
// whatever was there. When more points are in play than the camera last framed, refit once, unless the
// reader has taken the camera (free pan, a hand pan or zoom of this survey, a selection's manual override).
let _surveyFramedCount = -1;
function refitCategorySurveyAfterData() {
  if (!radiusOffSurvey()) { _surveyFramedCount = -1; state.surveyCameraMovedFor = null; return; }
  const count = categorySurveyFitPoints().length;
  if (count === _surveyFramedCount) return;
  _surveyFramedCount = count;
  if (state.freePan || manualCameraOverrideActive() || surveyCameraMovedByReader()) return;
  if (count > 0 && !state.selected && typeof ensureOverviewTargetsVisible === "function") {
    ensureOverviewTargetsVisible({ animate: true, durationMs: OVERVIEW_REFIT_ANIMATION_MS, force: true });
  }
}

// The one "radius off" camera behaviour: a category landing or the all-walks page. Both frame
// every point of the active filters (see categorySurveyFramePoints), draw no ring and never follow a GPS fix.
function radiusOffSurvey() {
  const filters = state.overviewFilters;
  const on = categoryLandingSurvey() || walksPageSurvey();
  // The hand-moved flag belongs to one survey: once it ends, or another filter set replaces it, the next one starts fresh.
  if (state.surveyCameraMovedFor != null && (!on || state.surveyCameraMovedFor !== filters.join(","))) state.surveyCameraMovedFor = null;
  return on;
}

// No walking radius applies: a category survey, a town category or the all-walks page.
function walkingRadiusOff() {
  // A town category also lists the whole town, whatever the radius; so does the all-walks page, which frames every route.
  return categoryLandingSurvey() || Boolean(townCategoryScope()) || walksPageSurvey();
}

function allEntriesForActiveFilters() {
  return state.overviewFilters.flatMap(allEntriesForFilterKey);
}

// One <li> per nearest-list entry -- shared by the normal (has an origin, sorted, passive
// walking metadata) and the no-location /nearby/<slug> fallback (no origin, dataset order,
// no walking metadata) paths below.
function renderNearestItemsHtml(entries) {
  // On a single town category page ("Pubs in Loughton") the heading already names the category, so rows do not repeat it.
  const scope = townCategoryScope();
  const hideTypeLabel = Boolean(scope && !scope.def.synthetic);
  return entries.map((entry, index) => `<li>${nearestEntryTileHtml(entry, { index, hideTypeLabel })}</li>`).join("");
}

// What a Nearby entry is called, and the key its row opens it by (focusOverviewItem). Shared with the pill beside the dot
// (js/ahead-hint.js), so both say and open the same thing.
function nearestEntryName({ type, item }) {
  if (type === SEARCH_MARKER_TYPE) return searchResultName(item.result.type, item.result.item);
  if (type === "town-tree") return townTreeName(item);
  if (type === "tree") return treeDisplayName(item);
  if (type === "cow") return cowName(item);
  if (type === "path") return displayValue(item.name || item.ref || "Waymarked trail");
  return type === "water" ? item.name : placeTitle(item);
}

function nearestEntryKey({ type, item }) {
  if (type === SEARCH_MARKER_TYPE) return `${item.result.type}:${item.result.key}`;
  if (type === "tree") return treeHashKey(item);
  if (type === "cow") return cowKey(item);
  if (type === "path") return pathHashKey(item);
  if (type === "water") return waterHashKey(item);
  return type === "town-tree" ? townTreeHashKey(item) : placeHashKey(item);
}

// One entry ({ type, kind, item, metres, ... }) as the shared place tile (nearestTileHtml, js/shared.js). The Nearby rows and a
// place's "Places close by" both draw through here, so a place reads the same wherever it is listed. `href` makes it a link (the
// place panel's neighbours open in place with no location needed); `cues: false` leaves out the Nearby-only first-row cue.
function nearestEntryTileHtml(entry, { index = 0, hideTypeLabel = false, href = "", cues = true } = {}) {
  const townTree = entry.type === "town-tree" ? entry.item : null;
  const name = nearestEntryName(entry);
  // Nearby rows (including Places close by) use the map pointer’s category.
  // The individual painting stays on the selected place header.
  const emoji = townTree
    ? appIconHtml(townTreeIconSlug(townTree.commonName, townTree.latinName), "app-icon tree-species-icon")
    : entry.type === "tree"
    ? (treeSpeciesIconHtml(entry.item.commonName, entry.item.latinName) || filterKindEmoji(entry.kind))
    : entry.type === "landmark"
      ? (appIconHtml(placePointerIconSlug(entry.item)) || landmarkTypeEmoji(entry.item) || appIconHtml("pin"))
      : (filterKindEmoji(entry.kind) || landmarkEmoji(entry.item));
  const key = nearestEntryKey(entry);
  const walkInfo = nearestWalkInfoHtml(entry.metres);
  const typeLabel = filterMeta(entry.kind)?.label || (entry.type === "tree" ? "Tree" : entry.type === "cow" ? "Cow" : entry.type === "path" ? "Trail" : entry.type === "water" ? "Water" : "Place");
  const treeTag = entry.type === "tree" ? treeTagLabel(entry.item) : null;
  const treeTagChip = treeTag ? ` · #${escapeHtml(treeTag)}` : "";
  const outOfRadiusClass = entry.outOfRadius ? " out-of-radius" : "";
  const cue = cues && !entry.outOfRadius && typeof nearbyCueForRow === "function" ? nearbyCueForRow(entry.type, key, index === 0) : null;
  const rowState = typeof communityNearestRowStateClass === "function" ? communityNearestRowStateClass(entry.type, entry.item, Boolean(entry.reportedHere)) : "";
  const located = entry.reportedHere || entry.item;
  const visitKey = !visitLogEnabled() ? "" : entry.type === "tree" ? treeVisitKey(entry.item) : entry.type === "landmark" && !isEventCategory(entry.item) ? key : entry.type === "water" && entry.item.waterRings ? waterHashKey(entry.item) : "";
  const visited = visitKey ? visitRowText(visitCountFor(visitKey)) : "";
  return nearestTileHtml({
    tag: href ? "a" : "button",
    href,
    classes: `${outOfRadiusClass}${cue ? cue.cls : ""}${rowState}`,
    attrs: `data-overview-type="${entry.type}" data-overview-key="${escapeHtml(key)}"`,
    iconHtml: emoji,
    name,
    nameExtraHtml: typeof communityNearestClueSlotHtml === "function" ? communityNearestClueSlotHtml(entry.type, entry.item, Boolean(entry.reportedHere)) : "",
    metaParts: [walkInfo, entry.reportedHere ? `<strong class="nearest-reported-here">${escapeHtml(communityReportedLabel(entry))}</strong>` : "", townTree ? `${townTreeKindMarkHtml(townTree.kind)}${escapeHtml(townTreeKindLabel(townTree.kind))}` : hideTypeLabel ? "" : `${escapeHtml(typeLabel)}${treeTagChip}`, visited],
    arrow: { lat: located.latitude, lon: located.longitude, hidden: isFarFromForest() },
    tailHtml: cue ? cue.html : "",
  });
}

// The Nearby list's rows, with the out-of-radius fallbacks (the nearest match for a selected type that
// has nothing inside the walking radius) grouped after the in-radius rows under one label naming the
// radius. Heads-up ordering can interleave the two -- a close item behind you can outscore a far one
// ahead -- so the split is by the outOfRadius flag, never by position. Without the label the greyed
// rows look disabled rather than "further than you asked for".
function renderNearestItemsWithBeyondLabel(entries) {
  const beyond = entries.filter((entry) => entry.outOfRadius);
  if (!beyond.length) return renderNearestItemsHtml(entries);
  const inRadius = entries.filter((entry) => !entry.outOfRadius);
  const label = `<li class="nearest-beyond-label">Outside the ${formatWalkingRadius(state.walkingDistanceMinutes)} walk</li>`;
  return `${renderNearestItemsHtml(inRadius)}${label}${renderNearestItemsHtml(beyond)}`;
}

// `html` (another <li>) after the first `count` result rows, or after the last where there are fewer.
function insertAfterResults(rowsHtml, html, count = 2) {
  if (!html) return rowsHtml;
  const rows = rowsHtml.split(/(?<=<\/li>)/);
  let at = 0;
  for (let seen = 0; at < rows.length && seen < count; at += 1) {
    if (!rows[at].startsWith('<li class="nearest-beyond-label"')) seen += 1;
  }
  rows.splice(at, 0, html);
  return rows.join("");
}

// The category rail at the top of every Nearby view (spec-data-rendering.md "Nearby filter rail"): a strip of
// one round icon per group and, under it, a peek card for the open group. Tapping an icon opens (or closes)
// that group's card and never changes the filter set; the card holds a switch for the whole group and one
// chip per subcategory, and those save the set in place -- no screen slide -- so the reader can keep
// tapping round. generate-find-pages.js still server-renders anchor chips for crawlers and no-JS
// visitors, and the first render after boot swaps them for this (swapStaticChipsForRail).
// Set by a filter save so the next selectOverview() patches the rail and list in place rather than
// rebuilding the body, which is what lets rows animate individually and keeps the rail node (and focus).
let railPatchPending = false;
// True once a rail pick on a category landing made the set the page's own lens (see toggleRailSubfilter).
let railLensActive = false;

// The group whose card is open. state.nearbyRailGroupKey is undefined until the reader acts, which
// reads the landing page's own group from the path (a /nearby/<group>/ or /nearby/<subcategory>/ arrival
// opens that group's card); null is "no card"; a key is that group's card.
function nearbyRailGroup() {
  if (state.nearbyRailGroupKey !== undefined) {
    return state.nearbyRailGroupKey ? FILTER_GROUPS_BY_KEY.get(state.nearbyRailGroupKey) || null : null;
  }
  // A town category opens no card: the sub-filter chips sit right under the rail, where the card would cover them.
  if (townCategoryRoute(window.location.pathname)) return null;
  const match = /^\/nearby\/([a-z0-9-]+)\/?$/.exec(window.location.pathname);
  if (!match) return null;
  const key = match[1].replace(/-/g, "_");
  const group = FILTER_GROUPS_BY_KEY.get(key);
  if (group) return group;
  const subfilter = FILTER_SUBFILTERS_BY_KEY.get(key);
  return subfilter ? FILTER_GROUPS_BY_KEY.get(subfilter.groupKey) : null;
}

// Every explicit change of the open card goes through here. A card derived from a landing path is what
// unfolded a remembered fold, so taking over from it keeps the rail unfolded for the visit.
function setRailGroupKey(key) {
  if (state.nearbyRailGroupKey === undefined && state.railCollapsed && nearbyRailGroup()) state.railVisitUnfold = true;
  state.nearbyRailGroupKey = key;
}

// A fresh arrival at Nearby (the tab, a route apply, a deep link) derives the card and the fold again.
// `closeCard` is for a direct tap on the Nearby tab: the address still names the landing the render is about
// to leave, so the card is closed outright rather than derived from that path.
function resetRailVisit({ closeCard = false } = {}) {
  // The phone's Back arrow asks for the card to be closed on the arrival it starts (see applyRouteFromUrlNow, which clears the ask).
  state.nearbyRailGroupKey = closeCard || state.railCloseCardOnArrival ? null : undefined;
  state.railVisitUnfold = false;
}

// Leaving Nearby for any other panel (a place, Search, Settings, Community) folds the rail and closes its card, so
// coming back gives the list the most room. Only this session's view changes: the remembered choice on the device
// (RAIL_COLLAPSED_KEY) is left alone, so it still sets how the rail opens on the next launch.
function foldRailOnLeavingNearby() {
  state.railCollapsed = true;
  state.railVisitUnfold = false;
  state.nearbyRailGroupKey = null;
}

// Pins the card shown now, so a save that moves a landing to plain /nearby does not close it.
function pinRailGroup() {
  const group = nearbyRailGroup();
  setRailGroupKey(group ? group.key : null);
}

function railItems() {
  return FILTER_GROUPS.map((groupDefinition) => ({
    key: groupDefinition.key,
    label: groupDefinition.label,
    icon: groupDefinition.icon,
    filterKeys: groupDefinition.subfilters.map((subfilter) => subfilter.key),
  }));
}

// The categories the rail treats as chosen. A set covering every category is the URL-driven
// "show all" state (?filters=false), which reads as nothing chosen so the first tap narrows to
// that one. An empty set is also an explicit show-everything state; keeping it empty matters
// because it lets Everything read as the one pressed control.
function railSelection() {
  // On a walk's page the rail shows the walk's own pick (all off to start), not the overview filters.
  if (state.selected && state.selected.type === "walk") return walkPageFilterKeys.slice();
  const chosen = state.overviewFilters.filter((key) => FILTER_SUBFILTERS_BY_KEY.has(key));
  // Walks never count towards "every category": Everything is every point category, whether or not the Walks chip is also on.
  const points = chosen.filter((key) => !WALK_FILTER_KEYS.has(key));
  if (points.length >= everythingFilterKeys().length) return [];
  return chosen;
}

// The set a chip saves. `chosen` is railSelection() (empty is Everything), `keys` the
// subcategories the control stands for. From Everything a
// press narrows to just those; otherwise it toggles them literally within the current set -- off when they
// are all in it, on otherwise. Switching the last category off selects Everything, never an empty set.
function railNextFilters(chosen, keys) {
  const current = new Set(chosen);
  let next;
  if (current.size === 0) {
    next = keys.slice();
  } else {
    const turnOff = keys.every((key) => current.has(key));
    keys.forEach((key) => (turnOff ? current.delete(key) : current.add(key)));
    next = Array.from(current);
  }
  return next.length > 0 ? next : everythingFilterKeys();
}

// Whether the rail shows as its slim bar. A /nearby/<group> arrival opens that group's card, which has to
// be seen, so the card wins over a remembered fold for that visit (and stays unfolded once the reader closes
// it: railVisitUnfold). Nothing is written here: the remembered choice is left alone and applies again on the
// next plain visit. A card the reader opens is only possible on an unfolded rail, so this only yields to a landing.
function railIsCollapsed() {
  return state.railCollapsed && !state.railVisitUnfold && !nearbyRailGroup();
}

// What the slim bar says about the selection: names only, the first two groups in play and a count of the rest
// ("Nature, Food +2"), or "Everything" (no icons). One decorative icon per chosen group goes before the names. The fractions live in railSummaryDescription, for screen readers.
const RAIL_EMPTY_SUMMARY = "Click to show locations";
function railSummary(chosen) {
  if (chosen.size === 0) return { text: "Everything", icons: [] };
  const groups = FILTER_GROUPS.filter((group) => group.subfilters.some((subfilter) => chosen.has(subfilter.key)));
  // A selection that names no group (the Walks tab's own Walks chip) would leave the slim bar blank: say what a tap does.
  if (groups.length === 0) return { text: RAIL_EMPTY_SUMMARY, icons: [] };
  const names = groups.slice(0, 2).map((group) => group.label).join(", ");
  const rest = groups.length - 2;
  return { text: rest > 0 ? `${names} +${rest}` : names, icons: groups.map((group) => group.icon) };
}

// What the slim bar's fractions count, in words, for the fold button's description ("Nature 1/3" is "Nature: 1 of 3
// categories shown"). Empty under Everything, whose name says it all.
function railSummaryDescription(chosen) {
  if (chosen.size === 0) return "";
  const groups = FILTER_GROUPS.filter((group) => group.subfilters.some((subfilter) => chosen.has(subfilter.key)));
  const parts = groups.slice(0, 2).map((group) => {
    const shown = group.subfilters.filter((subfilter) => chosen.has(subfilter.key)).length;
    return `${group.label}: ${shown} of ${group.subfilters.length} categories shown`;
  });
  const rest = groups.length - 2;
  if (rest > 0) parts.push(`${rest} more ${rest === 1 ? "group" : "groups"}`);
  return parts.join(", ");
}

const RAIL_CHEVRON = `<svg class="rail-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>`;

function railSummaryHtml(collapsed, chosen) {
  if (!collapsed) return "";
  const { text, icons } = railSummary(chosen);
  const marks = icons.length ? `<span class="rail-summary-icons" aria-hidden="true">${icons.map((icon) => appIconHtml(icon)).join("")}</span>` : "";
  return `${marks}<span class="rail-summary-text">${escapeHtml(text)}</span>`;
}

// A chip is a pill: icon, label and the tick circle (RAIL_CHIP_CHECK, js/categories.js), hollow off and ticked on, so its width never changes.
function railChipHtml(subfilter, on) {
  return `<button class="rail-chip${on ? " is-on" : ""}" type="button" data-rail-sub="${subfilter.key}" aria-pressed="${on}">${appIconHtml(subfilter.icon)}<span>${escapeHtml(subfilter.label)}</span>${RAIL_CHIP_CHECK}</button>`;
}

// Under Everything nothing is pressed yet, so the count says so in words rather than leave unpressed chips
// reading as "nothing shown".
function railPeekCountText(group, shown, everything) {
  return everything ? "Everything shown · tap one to narrow" : `${shown} of ${group.subfilters.length} shown`;
}

// The strip (seven group icons and the fold chevron, one row) and the card shell (always present, hidden while
// no group is open, so its live count is one persistent node). Every state is a different rendering of this one
// structure, so the rail can be patched in place (patchRail, js/inspector.js) instead of rebuilt.
function filterRailHtml() {
  const chosenKeys = railSelection();
  const chosen = new Set(chosenKeys);
  const everything = chosenKeys.length === 0;
  const open = nearbyRailGroup();
  const icons = railItems().map((item) => {
    const shown = item.filterKeys.filter((key) => chosen.has(key)).length;
    const on = !everything && shown > 0;
    const isOpen = Boolean(open) && open.key === item.key;
    const label = escapeHtml(item.label);
    const name = everything ? `${label}: showing everything` : `${label}: ${shown} of ${item.filterKeys.length} categories shown`;
    // Tapping opens the card; it does not toggle, so there is no pressed state, only the name's count.
    const badge = on ? `<span class="rail-ico-n" aria-hidden="true"><span class="rail-n-val">${shown}</span></span>` : "";
    return `<button class="rail-ico${on ? " is-on" : ""}${isOpen ? " is-open" : ""}" type="button" data-rail-key="${item.key}" aria-expanded="${isOpen}" aria-controls="railPeek" aria-label="${name}"><span class="rail-ico-disc">${appIconHtml(item.icon)}${badge}</span></button>`;
  }).join("");
  const shownInOpen = open ? open.subfilters.filter((subfilter) => chosen.has(subfilter.key)).length : 0;
  const openLabel = open ? escapeHtml(open.label) : "";
  const peek = `<div class="rail-peek-wrap" id="railPeek"><div class="rail-peek" role="group" aria-labelledby="railPeekTitle" data-rail-peek="${open ? open.key : ""}"${open ? "" : " hidden"}>` +
    `<span class="rail-peek-title" id="railPeekTitle">${open ? `${appIconHtml(open.icon)}<b>${openLabel}</b>` : ""}</span>` +
    `<div class="rail-peek-chips">${open ? railPeekSubfilters(open.subfilters, chosen, everything).map((subfilter) => railChipHtml(subfilter, !everything && chosen.has(subfilter.key))).join("") : ""}</div></div></div>`;
  // The live count sits outside the hidden card, so the node is always in the accessibility tree and its first
  // text on open is announced (a live region inside a hidden subtree can miss that first change).
  const count = `<span class="rail-peek-count" aria-live="polite">${open ? railPeekCountText(open, shownInOpen, everything) : ""}</span>`;
  const collapsed = railIsCollapsed();
  const summary = railSummary(chosen);
  // The fold button ends the strip row, in both states: a chevron, and, collapsed, the whole slim bar (summary
  // and chevron), so one node keeps focus across a fold and a tap anywhere on the bar unfolds. The name never
  // contradicts aria-expanded and always contains what is visible (WCAG 2.5.3): unfolded the button is a chevron
  // named for what it folds; folded its name is "Show categories: " and the visible summary, with what a
  // fraction counts ("Nature 1/3") spelled out in its description.
  const foldName = collapsed ? `Show categories: ${summary.text}` : "Hide categories";
  const foldHint = collapsed ? railSummaryDescription(chosen) : "";
  const fold = `<button class="rail-fold" type="button" data-rail-act="fold" aria-expanded="${!collapsed}" aria-controls="railFold" aria-label="${escapeHtml(foldName)}" aria-describedby="railFoldHint" title="${collapsed ? "Show categories" : "Hide categories"}"><span class="rail-summary">${railSummaryHtml(collapsed, chosen)}</span>${RAIL_CHEVRON}<span class="rail-fold-hint" id="railFoldHint">${escapeHtml(foldHint)}</span></button>`;
  return `<nav class="filter-rail${collapsed ? " is-collapsed" : ""}" aria-label="Filter nearby places"><div class="rail-strip"><div class="rail-icons" id="railFold">${icons}<span class="rail-ind" aria-hidden="true"></span></div>${fold}</div>${peek}${count}</nav>`;
}

// On a town category page the chosen category leads its group's chips (a stable sort: the rest keep the rail's order).
function railPeekSubfilters(subfilters, chosen, everything) {
  const context = everything ? null : townCategoryContext();
  if (!context || !context.def) return subfilters;
  return subfilters.slice().sort((a, b) => Number(chosen.has(b.key)) - Number(chosen.has(a.key)));
}

// Where the address bar points after a rail pick: plain /nearby. A pick saves the filter set, so there is
// no ?show= to write (searchStringForPath only writes one for a view, such as an old ?show= link), and a
// rail pick never writes a category landing path (/nearby/<slug>), which stays a real arrival. Replaces
// the current history entry (a tap is a refinement, not a new place to go back to).
function syncRailUrl() {
  if (routeApplyDepth > 0 || routerBooting) return;
  // A town category path whose chips the reader changes becomes the town's own address: the rail never leaves the town.
  const categoryRoute = townCategoryRoute(window.location.pathname);
  if (categoryRoute && loadedTownBySlug(categoryRoute.townSlug) && !townRouteChipsActive(categoryRoute)) {
    state.townSlug = categoryRoute.townSlug;
    state.townTab = "nearby";
    state.townArrivalPending = false;
    writeHistoryEntry("replaceState", history.state, `${townTabPathFor(categoryRoute.townSlug, "nearby")}${window.location.hash}`);
    // The header was drawn for the category path (the page's own kept list): draw it again as the town's.
    _serverRenderedNearbyList = false;
    selectOverview();
    return;
  }
  const overviewPath = townWalksRoute(window.location.pathname) ? window.location.pathname : NEARBY_PATH;
  const url = `${overviewPath}${searchStringForPath(overviewPath)}${window.location.hash}`;
  if (`${window.location.pathname}${window.location.search}${window.location.hash}` === url) return;
  writeHistoryEntry("replaceState", history.state, url);
}

// Saves a filter set: the reader's own choice, which persists and moves a view (a landing or an old ?show=
// link) to plain /nearby.
function saveFilterSet(nextFilters, { railTap = false } = {}) {
  state.townNotFound = false;
  setOverviewFilters(nextFilters, { persist: true, railTap });
  syncRailUrl();
}

function filterKeysEqual(first, second) {
  const left = Array.from(new Set(first)).sort();
  const right = Array.from(new Set(second)).sort();
  return left.length === right.length && left.every((key, index) => key === right[index]);
}

// Applies the set Map setup ends with. The dialog starts from the saved set, so
// a set that matches it changed nothing: nothing is saved, and the screen (a landing's list, or any
// other view) and the URL stay as they are. Only a real change saves, and a save moves a view to plain
// /nearby.
// Returns whether it saved, so a caller can tell a no-change close (the screen stays as it was) from a save.
// Switching every chip off is not a set the reader can keep: an empty set is discarded and the saved set
// stays (unlike un-pressing the last rail pill, which selects Everything).
function applyStagedFilterSet(stagedFilters) {
  if (!stagedFilters.length || filterKeysEqual(stagedFilters, loadStoredOverviewFilters())) return false;
  saveFilterSet(stagedFilters);
  if (typeof trackFeature === "function") trackFeature("filter", "setup");
  return true;
}

// A chip in the open card flips one subcategory. It saves through the same path as any rail change and keeps the
// card open. Switching the last chip off selects Everything (railNextFilters); there is no control for it.
function toggleRailSubfilter(subKey) {
  if (!FILTER_SUBFILTERS_BY_KEY.has(subKey)) return;
  if (typeof trackFeature === "function") trackFeature("filter", subKey);
  if (state.selected && state.selected.type === "walk") { toggleWalkPageFilter(subKey); return; }
  appHaptic("rail");
  pinRailGroup();
  const next = railNextFilters(railSelection(), [subKey]);
  // On a category landing (or a lens already picked from one) the rail is the page's own lens: the set stays a
  // view, and the URL, chips and map follow it together. Everything is the reader's own set again: saved.
  // A town category is the exception: the town stays the scope, so the rail saves and syncRailUrl moves it to the town's own address.
  if (state.overviewFiltersEphemeral && !townCategoryRoute(window.location.pathname) && (isNearbyCategoryLandingPath() || railLensActive) && next.filter((key) => !WALK_FILTER_KEYS.has(key)).length < everythingFilterKeys().length) {
    railLensActive = true;
    pushRailLensUrl(next);
    railPatchPending = true;
    setOverviewFilters(next, { persist: false });
    // The reader's pick is still saved, as any rail pick is; only the page-lens semantics (survey, URL) stay.
    saveFilterState();
    return;
  }
  saveFilterSet(next, { railTap: true });
}

function railNavElement() {
  return els.inspectorBody ? els.inspectorBody.querySelector(".filter-rail:not(.nearby-category-nav)") : null;
}

// Patches the live rail to the current state without touching the filter set (opening, closing or
// switching a card), then re-keys the list so the next refresh does not mistake the card for a change.
function repaintRail({ animate = true } = {}) {
  const nav = railNavElement();
  if (!nav) return;
  const tpl = document.createElement("template");
  const html = filterRailHtml();
  tpl.innerHTML = html;
  const fresh = tpl.content.querySelector(".filter-rail");
  if (fresh) patchRail(nav, fresh, { animate });
  // Only the rail changed, so re-key by swapping its markup in the key rather than rebuilding the list.
  if (!_serverRenderedNearbyList && _overviewListKey !== undefined && _overviewKeyRailHtml) {
    _overviewListKey = _overviewListKey.replace(_overviewKeyRailHtml, () => html);
    _overviewKeyRailHtml = html;
  }
}

function railIconFor(groupKey) {
  const nav = railNavElement();
  return nav ? nav.querySelector(`.rail-ico[data-rail-key="${groupKey}"]`) : null;
}

// A tap on a group icon opens that group's card, switches the open card to it, or closes it when it is the
// open one. It is a change of what the rail shows, not of what the list shows. Keyboard activation also
// moves focus to the card's first chip, so the keyboard reader lands where the choices are.
function toggleRailPeek(groupKey, { viaKeyboard = false } = {}) {
  if (!FILTER_GROUPS_BY_KEY.has(groupKey)) return;
  // A card needs the strip: from the slim bar, unfold first (and keep it unfolded).
  if (railIsCollapsed()) {
    state.railCollapsed = false;
    saveRailCollapsed(false);
  }
  const open = nearbyRailGroup();
  setRailGroupKey(open && open.key === groupKey ? null : groupKey);
  repaintRail({ animate: true });
  if (viaKeyboard && state.nearbyRailGroupKey) {
    const chip = els.inspectorBody.querySelector(".rail-peek .rail-chip");
    if (chip) chip.focus({ preventScroll: true });
  }
}

// Folds the rail to its slim bar, or unfolds it. Folding closes the open card with it (one move); the choice
// is remembered on the device. Focus goes to the fold button, which is the same node either way, so a
// keyboard reader (and Safari, which does not focus a tapped button) never lands on the page.
function toggleRailCollapsed() {
  const collapse = !railIsCollapsed();
  state.railFoldedByScroll = false;
  state.railCollapsed = collapse;
  state.railVisitUnfold = false;
  if (collapse) state.nearbyRailGroupKey = null;
  // Unfolding the strip opens a group's chip row with it, so the reader lands on chips to pick: the first group with something
  // chosen, else the first group.
  else openDefaultRailGroup();
  saveRailCollapsed(collapse);
  repaintRail({ animate: true });
  const nav = railNavElement();
  const button = nav && nav.querySelector(".rail-fold");
  if (button) button.focus({ preventScroll: true });
}

// The group an unfold opens: the first with something chosen, else the first.
function openDefaultRailGroup() {
  if (nearbyRailGroup()) return;
  const chosen = new Set(railSelection());
  const first = railItems().find((item) => item.filterKeys.some((key) => chosen.has(key))) || railItems()[0];
  if (first) state.nearbyRailGroupKey = first.key;
}

// Pulling down at the top of the list after a scroll fold unfolds the rail again with a group's chip row, in one move. Like the
// fold it is not saved to the device.
function unfoldRailOnScroll() {
  if (!railIsCollapsed()) return;
  state.railCollapsed = false;
  state.railFoldedByScroll = false;
  state.railVisitUnfold = false;
  openDefaultRailGroup();
  repaintRail({ animate: true });
}

// Scrolling the list down folds the whole rail (the icon strip and any open chip row) to its slim bar, in one move, to give the list
// the room. Unlike the fold button this is not remembered on the device: the next visit starts as the reader left it. Focus that was
// inside the rail goes to the fold button, which is the same node folded or not.
function foldRailOnScroll() {
  if (railIsCollapsed()) return;
  const nav = railNavElement();
  const hadFocus = Boolean(nav && nav.contains(document.activeElement));
  state.railCollapsed = true;
  state.railFoldedByScroll = true;
  state.railVisitUnfold = false;
  state.nearbyRailGroupKey = null;
  repaintRail({ animate: true });
  const button = railNavElement()?.querySelector(".rail-fold");
  if (hadFocus && button) button.focus({ preventScroll: true });
}

// Closes the open card. Focus that was inside it goes to the group's icon first (closing hides what held it,
// which would otherwise drop focus to the page); `always` also takes focus there when it was elsewhere.
function closeRailPeek({ always = true } = {}) {
  const open = nearbyRailGroup();
  if (!open) return;
  const nav = railNavElement();
  const card = nav && nav.querySelector(".rail-peek");
  const inside = Boolean(card && card.contains(document.activeElement));
  if (always || inside) {
    const icon = railIconFor(open.key);
    if (icon) icon.focus({ preventScroll: true });
  }
  setRailGroupKey(null);
  repaintRail({ animate: true });
}

function overviewCategoryContentHtml(content) {
  // A town category's heading names its category whether or not its town is known yet.
  const townRoute = townCategoryRoute(window.location.pathname);
  const townScope = townCategoryScope();
  if (townScope || (townRoute && townCategoryPending())) {
    const def = townScope ? townScope.def : townRoute.def;
    // No visible heading (the page title already says where): the list keeps its name for assistive technology.
    return `<section class="nearby-category-results" aria-label="${escapeHtml(townCategoryResultsHeading(def, !townScope || townCentreStandInInForce()))}">${content}</section>`;
  }
  const categoryLabel = nearbyCategoryLabel();
  if (!categoryLabel) return content;
  const headingHtml = `<h3 id="nearbyResultsHeading">${escapeHtml(`${categoryLabel} nearby`)}</h3>`;
  return `<section class="nearby-category-results" aria-labelledby="nearbyResultsHeading">${headingHtml}${content}</section>`;
}

// Shown only while a remembered place is being kept because a place data file failed to load: Nearby is
// what the reader gets instead of the place they left open, and the note says why.
function placeDataNoteHtml() {
  const notice = mapDataNoticeHtml(keepLastPlaceKey);
  if (notice || !keepLastPlaceKey) return notice;
  return `<p class="empty" id="placeDataNote" role="status">Couldn't load all place data. Showing Nearby.</p>`;
}

// The Nearby list always ends with a quiet "Something missing from here?" control (report.js), on
// every view including the no-location one, since the walker may be where the list is wrong.
function overviewNearestHtml() {
  return `${overviewNearestListHtml()}${nearbyMissingToggleHtml()}`;
}

// The rail markup of the list built last (see _overviewKeyRailHtml in js/inspector.js).
let lastOverviewRailHtml = "";
// The town's walks are their own panel under the places list, never above it; the Walks chip alone is the walks view.
function nearbyTownTreesStatus() {
  // Town trees are listed with the Trees chip on, and in Everything (no filters).
  if (activeOverviewFilterSet().size && !getActivePointFilterKeys().includes("trees")) return "";
  const scope = townCategoryScope();
  const origin = stableNearbyOrigin();
  return townTreesStatus(scope ? { town: scope.town } : { latitude: origin?.latitude, longitude: origin?.longitude });
}
function overviewNearestListHtml() {
  const places = overviewPlacesListHtml();
  // The About tab lists nothing: its own note is about the counts (townAboutHtml). A #towntree= link still on its way, or
  // failed, is said whatever the filters, and first: it is what the reader came for, not a footnote to a long list.
  const about = townPageTab() === "about";
  const link = about ? "" : townTreeLinkStatus();
  const linkNote = link ? townTreesNoteHtml(link, "link") : "";
  const listNote = about || link ? "" : townTreesNoteHtml(nearbyTownTreesStatus());
  const html = linkNote + places + listNote;
  // Walks only show on the Walks pages (a town's Walks tab, /walks), never under the Nearby places list.
  return walksListActive() && (walksPageShowing() || walksAnswerPending()) ? html + walksSectionHtml() : html;
}

// How many rows of a town's list are painted at a time, and how many the reader has reached for this scope and filter set.
const TOWN_LIST_CHUNK = 60;
let townListShown = TOWN_LIST_CHUNK;
let townListSig = "";
let townListMoreObserver = null;

// Adds the next stretch of the town list, patched in place so the rows already there keep their nodes.
function loadMoreTownListRows() {
  const rows = () => els.inspectorBody.querySelectorAll(".nearest-list > li:not(.nearest-more):not([aria-hidden])");
  const before = rows().length;
  const hadFocus = Boolean(document.activeElement && document.activeElement.closest && document.activeElement.closest("[data-nearby-more]"));
  townListShown += TOWN_LIST_CHUNK;
  railPatchPending = true;
  // Focus on the button means the reader asked for it (keyboard); bring the rows in now even if focusing scrolled the list a moment ago.
  overviewRefreshNow = hadFocus;
  try { selectOverview(); } finally { overviewRefreshNow = false; }
  railPatchPending = false; // a render that bailed out must not leave the next, unrelated one patching
  // The button was replaced by the new stretch's own: keep the keyboard reader's place at the first new row.
  const first = hadFocus ? rows()[before] : null;
  const target = first && first.querySelector("button, a");
  // After the key's own events: focus moved during Enter's keydown would let its keypress activate the row.
  if (target) setTimeout(() => target.focus(), 0);
}

// The "Show more" row loads itself as it nears the screen; the button stays for keyboard and screen reader use.
function armTownListMore() {
  if (townListMoreObserver) { townListMoreObserver.disconnect(); townListMoreObserver = null; }
  const button = els.inspectorBody && els.inspectorBody.querySelector("[data-nearby-more]");
  if (!button || typeof IntersectionObserver !== "function") return;
  const root = els.inspector && els.inspector.querySelector(".inspector-scroll");
  townListMoreObserver = new IntersectionObserver((records) => {
    if (records.some((record) => record.isIntersecting)) loadMoreTownListRows();
  }, { root: root || null, rootMargin: "0px 0px 600px 0px" });
  townListMoreObserver.observe(button);
}

// The forest-wide Nearby tab keeps its header fixed (title "Epping Forest Finds", nothing under it), so what its header line used to say
// ("Nearest pubs around you") is the first line of the content instead. Town and category pages keep it in their header.
// True on the forest-wide Places, Nearby and Walks tabs. A category the reader chose on Nearby still heads the panel with its name
// (the Walks tab never does), as does a town or a /nearby/<slug>/ page.
function forestTopLevelHeader() {
  if (state.townChoosing) return true;
  if (townCategoryContext() || townCategoryScope() || townCategoryPending() || isNearbyCategoryLandingPath()) return false;
  if (typeof townSheetContext === "function" && townSheetContext()) return false;
  return walksPageShowing() || !railSelectionCategoryLabel();
}
// The veteran trees land seconds after the places, and the nearest list reorders when they do. Until then the summary line above the
// list says so (replaced in place, so no row moves), so a pub first and a tree later reads as the list finishing, not changing its mind.
const TREES_LOADING_TEXT = "Loading veteran trees\u2026";
function nearbyTreesStillLoading() {
  return Boolean(state.dataLoaded && treesLoading() && getActivePointFilterKeys().includes("trees"));
}
// With no row to show yet the wait is the body message itself ("No nearby ... found" would be untrue).
function nearbyTreesLoadingHtml() {
  if (!nearbyTreesStillLoading()) {
    // Once the trees have landed the spoken line is cleared, so a later wait is announced afresh.
    clearLoadingStatus(TREES_LOADING_TEXT);
    return "";
  }
  announceLoadingStatus(TREES_LOADING_TEXT, ".nearby-loading-note");
  return `<p class="source-note nearby-loading-note">${TREES_LOADING_TEXT}</p>`;
}
// "Nearest selected filters around you" says only what the filter bar above it already shows. The other wordings stay:
// a count, a category landing, and an origin that is not the reader (a spot on the map, the High Beach stand-in).
function summaryRestatesFilterBar() {
  return !townCategoryContext() && !townCategoryScope() && !isNearbyCategoryLandingPath()
    && railSelection().length > 0 && getActivePointFilterKeys().length !== 1
    && !state.nearbyAnchor && !nearbyOrigin().isDefault;
}
// A line the reader is waiting on or reading as a stand-in (the trees wait, the High Beach sentence, the generated /nearby
// page's own) may be replaced by one that is left out: its space is then kept, empty, so that no row moves.
function summarySpaceTaken() {
  const body = els.inspectorBody;
  if (!body || typeof body.querySelector !== "function") return false;
  if (body.querySelector(".nearby-summary-loading") || body.querySelector(".nearby-summary-held")) return true;
  const line = body.querySelector(".nearby-summary");
  return Boolean(line) && /around High Beach$/.test(String(line.textContent).trim());
}
function overviewSummaryHtml(withTreesLoading = true) {
  if (!forestTopLevelHeader()) return "";
  const text = overviewHeadingText();
  if (!text) return "";
  if (withTreesLoading && nearbyTreesStillLoading()) {
    announceLoadingStatus(TREES_LOADING_TEXT, ".nearby-summary-loading");
    // The wait's wording stands in for the sentence (one line either way), so the first row below does not move when it goes.
    return `<p class="source-note nearby-summary"><span class="nearby-summary-loading">${TREES_LOADING_TEXT}</span></p>`;
  }
  if (withTreesLoading) clearLoadingStatus(TREES_LOADING_TEXT);
  if (summaryRestatesFilterBar()) return summarySpaceTaken() ? '<p class="source-note nearby-summary-held" aria-hidden="true">&nbsp;</p>' : "";
  return `<p class="source-note nearby-summary">${escapeHtml(text)}</p>`;
}
// How many places of a town the category filters leave out of its list: everything the Everything set lists in that town
// (the same town scan, so Show everything reveals exactly this many) minus the places the active filters list. `shown` counts
// places only, as the Everything set does: listed trees (veteran or town), cows, water and trails are not part of it.
// Memoised on the town, the filters and the place data.
let _townHiddenCache = null;
function townHiddenByFiltersCount(townScope, shown) {
  const key = `${townScope.town.slug}|${state.overviewFilters.join(",")}|${shown}`;
  if (_townHiddenCache && _townHiddenCache.key === key && _townHiddenCache.landmarks === state.landmarks && _townHiddenCache.trees === state.trees
    && _townHiddenCache.cows === state.cows && _townHiddenCache.paths === state.paths && _townHiddenCache.waterFeatures === state.waterFeatures) return _townHiddenCache.count;
  const everything = { town: townScope.town, def: TOWN_PLACES_DEF, filterKeys: everythingFilterKeys().filter((filterKey) => !WALK_FILTER_KEYS.has(filterKey)) };
  const total = townScopeEntries(everything, townScope.town.centre.lat, townScope.town.centre.lon).length;
  _townHiddenCache = { key, count: Math.max(0, total - shown), landmarks: state.landmarks, trees: state.trees, cows: state.cows, paths: state.paths, waterFeatures: state.waterFeatures };
  return _townHiddenCache.count;
}

// The last row of the Nearby walking-radius list when the category filters leave things out: how many, and a button that
// clears the filters (showEverythingFromNearbyList). Also the foot of a town category list (counted over the whole town). Nothing for a clicked cluster, no filters, or a full set.
function nearbyExcludedRowHtml(townScope, townShown = 0) {
  // A category landing (the survey) counts: it is the first list a reader opens a category into.
  if (state.clusterExpanded || walksPageSurvey() || !state.overviewFilters.length) return "";
  if (everythingFilterKeys().every((key) => state.overviewFilters.includes(key))) return "";
  const hidden = townScope ? townHiddenByFiltersCount(townScope, townShown) : overviewHiddenByFiltersCount();
  if (hidden < 1) return "";
  const count = formatCount(hidden);
  const noun = hidden === 1 ? "result" : "results";
  return `<li class="nearest-more nearest-excluded"><p class="source-note">Excluded ${count} ${noun} that didn't match your filters.</p>${showEverythingButtonHtml(`Show everything, including ${count} excluded ${noun}`)}</li>`;
}

function showEverythingButtonHtml(label = "") {
  return `<button type="button" class="nearest-more-btn" data-nearby-show-everything${label ? ` aria-label="${label}"` : ""}><svg class="nearest-more-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="m3.5 7 8.5-3.5L20.5 7 12 10.5 3.5 7Z"/><path d="m3.5 12 8.5 3.5 8.5-3.5"/><path d="m3.5 17 8.5 3.5 8.5-3.5"/></svg>Show everything</button>`;
}

// "Show everything": every category back on (the saved set, as the rail's own picks are) and the list back at its top.
function showEverythingFromNearbyList() {
  const hadFocus = Boolean(document.activeElement && document.activeElement.closest && document.activeElement.closest("[data-nearby-show-everything]"));
  // A deliberate tap: the redraw lands now, even straight after a scroll, so the reset below acts on the new list.
  overviewRefreshNow = true;
  try { setOverviewFilters(everythingFilterKeys(), { persist: true }); } finally { overviewRefreshNow = false; }
  const scroller = els.inspector && els.inspector.querySelector(".inspector-scroll");
  if (scroller) scroller.scrollTop = 0;
  // The button went with the old list: a keyboard reader lands on the first row of the restored one (else the rail), still at the top.
  if (!hadFocus || !els.inspectorBody) return;
  const row = els.inspectorBody.querySelector(".nearest-list > li:not(.nearest-more):not([aria-hidden]) :is(button, a)");
  const target = row || els.inspectorBody.querySelector(".filter-rail button");
  // After the key's own events: focus moved during Enter's keydown would let its keypress activate the row.
  if (target) setTimeout(() => { if (target.isConnected) target.focus({ preventScroll: true }); if (scroller) scroller.scrollTop = 0; }, 0);
}

function nearbyTooFarHtml() {
  return uiEmptyStateHtml({
    className: "nearby-too-far",
    title: "You're a bit far from the forest",
    hintHtml: "Nearby shows what's within a walk of you. Come back when you're closer, or look round the towns and forest now.",
    actionsHtml: '<a class="button button-small" href="/places/" data-explore-forest>Explore the forest</a>',
  });
}

function overviewPlacesListHtml() {
  // The forest-wide Walks tab (/walks) starts right under the tabs: no category rail. A town's Walks tab keeps its own.
  lastOverviewRailHtml = state.walksPage && walksListActive() ? "" : filterRailHtml();
  const townScope = townCategoryScope();
  // A new town or filter set starts again at the first stretch, whatever the render goes on to show (an empty result included).
  const listSig = townScope ? `${townScope.town.slug}|${state.overviewFilters.join(",")}` : "";
  if (listSig !== townListSig) { townListSig = listSig; townListShown = TOWN_LIST_CHUNK; }
  // The breadcrumb is part of the panel header (syncTownCrumb, js/inspector.js); the chips sit right under the rail.
  const tabsHtml = townTabsHtml();
  // About is the town's own text: no rail, no list.
  if (townPageTab() === "about") { lastOverviewRailHtml = ""; return `${placeDataNoteHtml()}${townNoticeHtml()}${tabsHtml}${townAboutHtml()}`; }
  if (nearbyTooFar() && !state.townSlug) {
    lastOverviewRailHtml = "";
    return `${placeDataNoteHtml()}${tabsHtml}${nearbyTooFarHtml()}`;
  }
  const navigationBase = `${placeDataNoteHtml()}${townNoticeHtml()}${tabsHtml}${lastOverviewRailHtml}`;
  const navigationHtml = `${navigationBase}${overviewSummaryHtml()}`;
  // The Walks chip on its own lists walks and nothing else: no places, no location prompt (the caller adds the walks).
  // On a walks page (a town's Walks tab, /walks) the category chips only draw on the map: the panel stays walks alone.
  if (walksListActive() && (walksPageShowing() || !getActivePointFilterKeys().length)) return navigationHtml;
  // A town category whose towns or places are still arriving has no list to show yet: say so, rather than the
  // empty states ("No nearby pubs found.", "No pubs found in <Town>.") that mean the answer is none.
  const loadingText = townCategoryLoadingText();
  if (loadingText) return `${navigationHtml}${overviewCategoryContentHtml(nearbyLoadingHtml(loadingText))}`;
  // A browse anchor is an origin of its own (nearbyOrigin, js/nav.js): a link from a place (near=) lists what is within the
  // walking radius of that place, sorted and capped like any other list, never every place of the category.
  if (!state.userLocation && !townScope && !state.nearbyAnchor) {
    // A /nearby/<slug> category page -- a subfilter's own, or a whole group's -- lands here with
    // no location yet (no prompt answered, or declined), as does a reader who has deliberately
    // narrowed to one filter of their own -- list what it actually contains rather than the
    // generic "use your location" prompt, which would otherwise hide real, specific content
    // (the whole point of a /nearby/<slug> page) behind a request nobody has answered. See
    // activeFiltersShowFullListWithoutLocation's comment for exactly which filter sets this
    // covers, and why the default boot state must not also take this branch.
    if (activeFiltersShowFullListWithoutLocation()) {
      const entries = allEntriesForActiveFilters();
      if (entries.length) {
        return `${navigationHtml}${overviewCategoryContentHtml(`<p class="source-note">Enable location to sort these by distance and get walking directions.</p><ul class="nearest-list overview-list">${renderNearestItemsHtml(entries)}</ul>`)}`;
      }
    }
    return `${navigationHtml}${overviewCategoryContentHtml(`<p class="empty">Use your location to list the nearest trees, cows, cafés, transport links, pubs, and landmarks.</p>`)}`;
  }

  // The "showing places near where you tapped / use my location" notice is no longer part of
  // this list -- it is the persistent #nearbyAnchorBar in the inspector chrome, so it stays
  // reachable from Filters/Settings/Report too (updateNearbyAnchorBar, js/nav.js).

  // applyDefaultLocation()'s High Beach stand-in used to get its own "why is this centred on
  // High Beach?" notice here, separate from the heading. It's folded into overviewHeadingText()'s
  // own "within 30 min walk of High Beach" instead now -- the type line under the Nearby heading
  // already answers that, for as long as the stand-in is what the list is actually measuring
  // from, without a second sentence saying the same thing underneath it.

  // overviewItemsForActiveFilter() now returns every match within the radius (see its
  // comment) so the map can show all of them -- this scrollable text list still only
  // wants to display the nearest handful, so cap it here instead.
  // Heads-up ordering is applied to the *whole* in-radius set before the display cap, so a
  // find you are walking straight at can climb into the visible handful rather than being
  // cut off by a closer one behind your shoulder.
  const allEntries = headsUpSortedEntries(overviewItemsForActiveFilter());
  // A town category lists every place in the town, as its generated page does; the usual list stops at a handful.
  const entries = townScope ? allEntries : allEntries.slice(0, state.nearestItemsCount);
  const activePointFilters = getActivePointFilterKeys();
  // A failed download is not "none found": the notice above says what happened (mapDataNoticeHtml, js/loader.js).
  if (!allEntries.length && mapDataMissingFor(activePointFilters)) return `${navigationHtml}${overviewCategoryContentHtml("")}`;
  if (!allEntries.length && townScope) {
    // A plain "Places" scope with exactly one chip on (Trees, say) names what that chip lists, not "places".
    const scopeKeys = state.overviewFilters.filter((key) => !WALK_FILTER_KEYS.has(key));
    const scopeMeta = townScope.def.synthetic && scopeKeys.length === 1 ? filterMeta(scopeKeys[0]) : null;
    const emptyNoun = scopeMeta && scopeMeta.title ? scopeMeta.title : townScope.def.noun;
    // "None found" would be untrue while the town's trees are still on their way: the note under the list says so.
    if (nearbyTownTreesStatus()) return `${navigationHtml}${overviewCategoryContentHtml("")}`;
    return `${navigationHtml}${overviewCategoryContentHtml(`<p class="empty">No ${escapeHtml(emptyNoun)} found in ${escapeHtml(townScope.town.name)}.</p>`)}`;
  }
  // Something hidden by the filters is a lot closer than anything listed: said near the top, in place of the count at the foot.
  const nudgeHtml = filterNudgeRowHtml();
  if (!allEntries.length) {
    const nudgeListHtml = nudgeHtml ? `<ul class="nearest-list overview-list">${nudgeHtml}</ul>` : "";
    // "None found" would be untrue while the trees are still on their way.
    const treesNote = nearbyTreesLoadingHtml();
    if (treesNote) return `${placeDataNoteHtml()}${townNoticeHtml()}${tabsHtml}${lastOverviewRailHtml}${overviewSummaryHtml(false)}${overviewCategoryContentHtml(treesNote)}`;
    if (nearbyTownTreesStatus()) return `${navigationHtml}${overviewCategoryContentHtml("")}`;
    if (activePointFilters.length === 1) {
      const meta = filterMeta(activePointFilters[0]);
      return `${navigationHtml}${overviewCategoryContentHtml(`${nudgeListHtml}<p class="empty">No nearby ${escapeHtml(meta ? meta.title : "items")} found.</p>`)}`;
    }
    return `${navigationHtml}${overviewCategoryContentHtml(`${nudgeListHtml}<p class="empty">No nearby places found.</p>`)}`;
  }


  // A town can hold thousands of rows (Trees in Loughton is over 12,000): painting them all at once froze the tap. The list
  // shows a first stretch and adds the next one as the reader reaches the foot (loadMoreTownListRows).
  const shownEntries = townScope ? entries.slice(0, townListShown) : entries;
  const moreLeft = entries.length - shownEntries.length;
  const moreHtml = moreLeft > 0
    ? `<li class="nearest-more"><button type="button" class="nearest-more-btn" data-nearby-more>Show ${Math.min(moreLeft, TOWN_LIST_CHUNK)} more (${moreLeft} to go)</button></li>`
    : "";
  const itemsHtml = insertAfterResults(renderNearestItemsWithBeyondLabel(shownEntries), nudgeHtml) + moreHtml
    + (nudgeHtml ? "" : nearbyExcludedRowHtml(townScope, allEntries.filter((entry) => entry.type === "landmark").length));

  const fallbackNotice = state.overviewOutsideRadiusFallback ? outsideSearchAreaHtml(allEntries) : "";
  return `${navigationHtml}${overviewCategoryContentHtml(`${walkFarNoteHtml()}${fallbackNotice}<ul class="nearest-list overview-list">${itemsHtml}</ul>`)}`;
}

// How many matches of the active filters a radius of `minutes` holds, by the scan the list itself runs. Kept for as long as
// that scan's inputs hold: the list is rebuilt far more often than they change.
let _widerRadiusCountCache = null;
function matchesWithinWiderRadius(minutes) {
  const origin = stableNearbyOrigin();
  if (!origin) return 0;
  const movedOffers = typeof communityMovedOfferStamp === "function" ? communityMovedOfferStamp() : "";
  const key = `${origin.latitude}|${origin.longitude}|${minutes}|${state.overviewFilters.join(",")}|${state.cowLastUpdatedAt}|${movedOffers}`;
  const cache = _widerRadiusCountCache;
  if (cache && cache.key === key && overviewItemsDatasetsUnchanged(cache)) return cache.count;
  // Counting fetches no town trees; the wider radius itself does once it is taken.
  const { entries } = scanOverviewItemsAround(origin.latitude, origin.longitude, walkingDistanceToMetres(minutes), { loadTownTrees: false });
  const count = entries.filter((entry) => !entry.outOfRadius).length;
  const { trees, townTrees, cows, landmarks, paths, waterFeatures } = state;
  _widerRadiusCountCache = { key, count, trees, townTrees, cows, landmarks, paths, waterFeatures };
  return count;
}

// Whether a radius of `minutes` takes in town trees that are not on the map: their file is still on its way, failed or has
// never been asked for, so nothing can be said of how many trees that radius holds. Always false with Trees filtered out.
function townTreesUnknownWithinRadius(minutes) {
  if (activeOverviewFilterSet().size && !getActivePointFilterKeys().includes("trees")) return false;
  const origin = stableNearbyOrigin();
  if (!origin || townTreeLoad.indexState === "missing") return false;
  const metres = walkingDistanceToMetres(minutes);
  if (!townTreeRingReachesRegion(origin.latitude, origin.longitude, metres)) return false;
  if (!townTreeIndex() || townTreeLoad.pending.length) return true;
  return townTreeChunksAround(townTreeIndex(), origin.latitude, origin.longitude, metres)
    .some((chunk) => townTreeLoad.chunks.get(chunk.key)?.state !== "done");
}

// What the Nearby list says when its type has no match inside the walking radius but has some outside it (the rows below
// are those out-of-radius matches): it counts those the smallest radius that reaches the closest would bring in, and
// offers that radius. When even the widest radius reaches none there is nothing to count or offer: it says how far the
// closest is, with no button. A radius holding trees not on the map yet is offered with that distance and no count, and
// the match is then "One", not "The closest", since a nearer tree may be among those missing.
// While the walking radius itself is waiting for its trees nothing is said: the note under the list says so.
function outsideSearchAreaHtml(entries) {
  const nearest = entries.reduce((best, entry) => (best == null || entry.metres < best.metres ? entry : best), null);
  if (!nearest || nearbyTownTreesStatus()) return "";
  const keys = getActivePointFilterKeys();
  const meta = keys.length === 1 ? filterMeta(keys[0]) : null;
  const noun = meta ? meta.title : "matches"; // titles are already cased ("WWII sites")
  const reach = Math.min(WALKING_RADIUS_MAX_MINUTES, ceilWalkingMinutes(metresToWalkingMinutes(nearest.metres * WALKING_RADIUS_FLOOR_BUFFER)));
  const count = reach > state.walkingDistanceMinutes ? matchesWithinWiderRadius(reach) : 0;
  const [one, many] = meta ? meta.nouns : ["match", "matches"];
  const unknown = townTreesUnknownWithinRadius(Math.max(reach, metresToWalkingMinutes(nearest.metres)));
  const where = count > 0 && !unknown
    ? `${formatCount(count)} ${count === 1 ? `${one} is` : `${many.replace(" & ", " and ")} are`} outside your search area.`
    : tooFarToWalk() ? "" : `${unknown ? "One" : "The closest"} is ${formatDistance(nearest.metres)} away, outside your search area.`;
  const button = count > 0
    ? `<button type="button" class="nearest-more-btn" data-nearby-widen-radius="${reach}">Search ${formatWalkingRadius(reach)}</button>`
    : "";
  return `<div class="nearby-outside-area"><p class="empty">No ${escapeHtml(noun)} found nearby. ${escapeHtml(where)}</p>${button}</div>`;
}

// The icon used in Search and the selected place's heading (not Nearby rows). Its own painting
// wins here, while the map pointer consistently uses its category (the same placeIconSlug
// resolver used for the fallback, including the specific archaeological/site glyphs).
function landmarkEmoji(place) {
  const slug = placeIconSlug(place);
  if (slug) return placePaintingHtml(place, iconPath(slug)) || appIconHtml(slug);
  return landmarkTypeEmoji(place) || "📍";
}

function landmarkTypeEmoji(place) {
  if (!place) return null;
  if (hasAnyPlaceTag(place, ["parking"])) return "🅿️";
  if (hasAnyPlaceTag(place, ["bicycle_parking", "cycle_parking"])) return "🚲";
  if (hasAnyPlaceTag(place, ["bench"])) return "🪑";
  if (hasAnyPlaceTag(place, ["toilets"])) return "🚻";
  if (hasAnyPlaceTag(place, ["drinking_water", "water_well"])) return "🚰";
  if (hasAnyPlaceTag(place, ["information"])) return "ℹ️";
  if (hasAnyPlaceTag(place, ["memorial"])) return "🕯️";
  if (hasAnyPlaceTag(place, ["monument", "boundary_stone"])) return "🗿";
  if (hasAnyPlaceTag(place, ["archaeological_site", "roman_road", "ruins"])) return "🏺";
  if (hasAnyPlaceTag(place, ["museum", "attraction", "building", "folly", "tomb", "gate_pier"])) return "🏛️";
  if (hasAnyPlaceTag(place, ["camp_site", "caravan_site"])) return "⛺";
  if (hasAnyPlaceTag(place, ["picnic_site"])) return "🧺";
  if (hasAnyPlaceTag(place, ["viewpoint"])) return "🔭";
  if (hasAnyPlaceTag(place, ["taxi"])) return "🚕";
  if (hasAnyPlaceTag(place, ["telephone"])) return "☎️";
  if (hasAnyPlaceTag(place, ["events_venue"])) return "🎟️";
  if (hasAnyPlaceTag(place, ["alcohol"])) return "🍷";
  if (hasAnyPlaceTag(place, ["chemist"])) return "⚕️";
  if (hasAnyPlaceTag(place, ["dry_cleaning"])) return "👔";
  if (hasAnyPlaceTag(place, ["cafe", "tea"])) return "☕";
  if (hasAnyPlaceTag(place, ["gate", "entrance", "stile", "kissing_gate", "cycle_barrier", "lift_gate", "swing_gate", "cattle_grid", "fence"])) return appIconHtml("gate");
  return "📍";
}

function hasAnyPlaceTag(place, tags) {
  return tags.some((tag) => hasPlaceTag(place, tag));
}

function directionTextFor(item) {
  if (!state.userLocation || !item || !Number.isFinite(item.latitude) || !Number.isFinite(item.longitude)) return null;
  const bearing = bearingDegrees(state.userLocation.latitude, state.userLocation.longitude, item.latitude, item.longitude);
  return `${bearingCardinal(bearing)} (${Math.round(bearing)}°)`;
}

async function startCompassNavigation({ fromGesture = Boolean(navigator.userActivation?.isActive) } = {}) {
  // A default location is only a map-centering stand-in. Do not ask for compass access, or
  // show its blocking permission gate, until the visitor has shared a real position. The
  // no-location view already explains this in its source note and remains fully browseable.
  if (!canGuideToPlaces()) {
    updateCompassOverlay();
    return;
  }
  if (!selectedCompassTarget()) {
    updateCompassOverlay();
    return;
  }

  ensureLocationWatch();

  await requestCompassPermissionIfNeeded({ fromGesture });

  updateCompassOverlay();
}

// False inside the native shell, where motion access is the shell's to grant (Native.unlockMotionOnFirstGesture)
// and there is nothing to ask the user.
function compassPermissionCanBeRequested() {
  return Native.compassNeedsPrompt
    && motionSensorsPlausible()
    && typeof DeviceOrientationEvent !== "undefined"
    && typeof DeviceOrientationEvent.requestPermission === "function";
}

// A device that can tilt has a touch screen. A desktop browser that exposes the iPhone-style motion ask
// (requestPermission) has no sensor behind it, so 3D is never offered there: the tap could not do anything.
function motionSensorsPlausible() {
  return (navigator.maxTouchPoints || 0) > 0;
}

// Resolves true once the sensor delivers a pitch reading after `since`, false if none arrives in timeoutMs.
// Permission "granted" alone does not prove 3D works: some browsers allow the ask yet never send data.
function motionDataArrives(since, timeoutMs = 3000) {
  return new Promise((resolve) => {
    const started = performance.now();
    const timer = setInterval(() => {
      if (state.orientationReadingAt > since) { clearInterval(timer); resolve(true); }
      else if (performance.now() - started >= timeoutMs) { clearInterval(timer); resolve(false); }
    }, 100);
  });
}

async function requestCompassPermissionIfNeeded({ fromGesture = false } = {}) {
  if (typeof DeviceOrientationEvent === "undefined") {
    if (fromGesture && state.userLocation) {
      const message = "Compass is not available on this device or browser. You can still use the map and tap any tree to see its distance.";
      setStatus(message);
    }
    return;
  }
  if (typeof DeviceOrientationEvent.requestPermission !== "function" || !Native.compassNeedsPrompt) {
    if (state.compassPermission === "unknown") state.compassPermission = "granted";
    try {
      localStorage.setItem(COMPASS_PERMISSION_KEY, "granted");
    } catch {}
    return;
  }
  if (state.compassPermission === "granted") return;
  if (!fromGesture) return;

  try {
    compassRequestInFlight = true;
    let permission;
    try {
      permission = await DeviceOrientationEvent.requestPermission();
    } finally {
      compassRequestInFlight = false;
    }
    state.compassPermission = permission === "granted" ? "granted" : "denied";
    try {
      localStorage.setItem(COMPASS_PERMISSION_KEY, state.compassPermission);
    } catch {}
    if (state.compassPermission === "granted") {
      reattachCompassListeners();
    }
  } catch {
    state.compassPermission = "denied";
    try {
      localStorage.setItem(COMPASS_PERMISSION_KEY, "denied");
    } catch {}
  }
}

function compassPermissionRequiresRequest() {
  return state.compassPermission !== "granted";
}

function setupCompassListeners() {
  reattachCompassListeners();
  Native.unlockMotionOnFirstGesture(reattachCompassListeners);
  startNativeHeading();
}

// Inside the app shell the heading comes from the native true-north plugin (Native.heading), the
// best source there is: once it delivers, WebKit's own orientation events still feed beta for the
// tilt but never the heading (onDeviceOrientation drops a worse source). Idempotent, so foreground
// resume can call it again after the plugin was stopped for the background.
function startNativeHeading() {
  if (!Native.heading) return;
  nativeHeadingUnreliableSince = null; // time spent stopped is not time spent unreliable
  if (nativeHeadingRaisedPrompt) hideCompassCalibrationPrompt();
  Native.heading.start(onNativeHeading);
}

function onNativeHeading(reading) {
  if (!reading) return;
  // Negative accuracy means invalid, not merely imprecise. Agreement between invalid
  // samples cannot calibrate them, and they must not refresh the last valid heading.
  const accuracy = reading.accuracy;
  if (!Number.isFinite(accuracy)) return;
  if (accuracy < 0) {
    nativeHeadingUnreliableSince ??= performance.now();
    if (performance.now() - nativeHeadingUnreliableSince > COMPASS_HEADINGLESS_PROMPT_MS
      && !state.compassCalibrationPromptVisible) {
      showCompassCalibrationPrompt();
      nativeHeadingRaisedPrompt = state.compassCalibrationPromptVisible;
    }
    return;
  }
  const heading = Number.isFinite(reading.trueHeading) && reading.trueHeading >= 0
    ? reading.trueHeading
    : reading.magneticHeading;
  if (!Number.isFinite(heading) || heading < 0) return;
  // Only a prompt an unreliable run raised is taken down here; the calibration gate looks after its own.
  if (nativeHeadingRaisedPrompt) hideCompassCalibrationPrompt();
  nativeHeadingUnreliableSince = null;
  if (state.compassHeadingSource < HEADING_SOURCE_NATIVE) {
    state.compassHeadingSource = HEADING_SOURCE_NATIVE;
    discardCompassHeadingFromWorseSource();
  }
  // The plugins report the device's top edge (portrait-referenced), so they need the same screen correction.
  applyCompassReading(screenRelativeHeading(heading), { trusted: accuracy <= NATIVE_HEADING_TRUSTED_ACCURACY_DEG });
}

// remove-then-add is deliberate: on iOS re-registering is what nudges the orientation
// sensor back into firing after it has been suspended. A bare addEventListener would be
// a no-op for an already-registered handler and so would nudge nothing.
function reattachCompassListeners() {
  window.removeEventListener("deviceorientationabsolute", onDeviceOrientation, true);
  window.removeEventListener("deviceorientation", onDeviceOrientation, true);
  window.addEventListener("deviceorientationabsolute", onDeviceOrientation, true);
  window.addEventListener("deviceorientation", onDeviceOrientation, true);
}

function compassEventAgeMs(now = performance.now()) {
  return state.compassLastEventAt == null ? Infinity : (now - state.compassLastEventAt);
}

function orientationEventAgeMs(now = performance.now()) {
  return state.orientationLastEventAt == null ? Infinity : (now - state.orientationLastEventAt);
}

// True only once the sensor HAS delivered to this handler at some point and has since
// gone quiet. Both null checks matter. Without them this is permanently true on a device
// with no compass at all (desktop, permission never granted) and the watchdog thrashes
// listeners forever. orientationLastEventAt is additionally the only one of the two that
// no one but onDeviceOrientation ever writes, so requiring it keeps the watchdog inert
// for code that drives heading state directly without any event ever firing -- the e2e
// tilt specs do exactly that, and a watchdog waking mid-assertion to clear the heading
// and repaint is a state change they have no way to see coming.
function compassSensorStalled(now = performance.now()) {
  if (state.compassLastEventAt == null || state.orientationLastEventAt == null) return false;
  return compassEventAgeMs(now) > COMPASS_STALE_MS;
}

// Whether the walker has actually gone anywhere since the tab was last backgrounded
// (pauseBackgroundedTracking snapshots the fix at that moment). Compared against the
// 30m floor (LOCATION_SMOOTHING_SNAP_METRES) that ingestLocationFix applies to a fix after a gap,
// to tell a genuine relocation from wander. It is not the accuracy-scaled threshold used between
// consecutive fixes. No baseline or no current fix -- e.g. location was never granted -- is
// treated as "can't tell", which
// falls back to the old, safer assumption that the heading may no longer be trustworthy.
function hasMovedSinceBackgrounding() {
  const before = state.backgroundedUserLocation;
  const current = state.userLocation;
  if (!before || !current) return true;
  const movedMetres = distanceMetres(before.latitude, before.longitude, current.latitude, current.longitude);
  return !Number.isFinite(movedMetres) || movedMetres >= LOCATION_SMOOTHING_SNAP_METRES;
}

// Single recovery path, shared by the foreground-resume hooks and the watchdog below.
// This logic used to live inline in the visibilitychange handler, which gave it exactly
// one chance per return to the foreground -- so if the sensor came back later than that
// one check (iOS routinely takes a moment, and sometimes never resumes without a nudge)
// the map was left frozen on a stale heading, or stuck north-up with no tilt, until the
// page was reloaded. That is the "put the phone down, come back, only a refresh fixes
// it" report. Running it repeatedly is what lets the app heal itself instead.
function recoverStalledCompass(now = performance.now()) {
  if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
  // The native heading does not stall the way WebKit's events do, and it is restarted on every
  // return to the foreground (startNativeHeading): nothing here would help it.
  if (state.compassHeadingSource === HEADING_SOURCE_NATIVE) return;
  if (!compassSensorStalled(now)) return;

  // Drop a heading we can no longer trust so the map falls back to north-up rather than
  // rendering a frozen rotation as if it were live. New readings go back through the
  // calibration gate before rotation (and with it tilt, which headingUpActive() gates)
  // resumes.
  //
  // Only when the walker has actually moved, though (hasMovedSinceBackgrounding): a phone
  // that was simply put down for a while has a stalled sensor but an unchanged position, and
  // the last heading is still a perfectly good guess -- clearing it anyway was what made
  // returning to the app spin the map back to north and re-rotate to the same heading it
  // already had, with no movement to justify it. Left alone, later orientation events still
  // ease the heading toward the truth via the ordinary smoothing tick (startCompassSmoothing),
  // just without the jarring reset in between.
  if (Number.isFinite(state.compassHeading) && hasMovedSinceBackgrounding()) {
    dropCompassHeading();
    resetCompassCalibration();
    if (typeof updateCompassOverlay === "function") updateCompassOverlay();
    requestDraw();
  }

  // Orientation events are still arriving, just without a heading: the sensor is alive,
  // so re-registering achieves nothing and would only thrash. Ask for the movement that
  // actually re-calibrates the magnetometer instead.
  if (orientationEventAgeMs(now) <= COMPASS_HEADINGLESS_PROMPT_MS) {
    showCompassCalibrationPrompt();
    return;
  }

  reattachCompassListeners();
}

// Every animation loop here re-arms itself from inside its own requestAnimationFrame callback
// and parks the pending handle on `state`, so a second request cannot stack a duplicate loop.
// Backgrounding the page breaks that contract: rAF callbacks do not run while hidden, and a
// frame requested just before the app went away is frequently dropped outright rather than
// delivered on return (iOS does this routinely when you switch to another app). The handle is
// then set for ever, and the guard that exists to stop duplicate loops silently stops the loop
// restarting at all -- requestDraw() never paints again, startCompassSmoothing() never eases
// the heading or the tilt again, and a stranded state.viewportAnimationTo keeps
// selectionCameraTransitionActive() true, which makes alignHeadingUpNavigationViewport bail on
// every single call. Between them that is the whole "the compass and the 3D tilt stop updating
// after I come back from another app, and only a reload fixes it" report. Releasing the handles
// on the way back in lets each loop be started again from scratch. A foreground resume releases every
// loop; a recovery passes the time (`wedgedAt`) and releases only the overdue ones.
function releaseStrandedAnimationFrames(wedgedAt = null) {
  const stranded = (handle, requestedAt) => wedgedAt == null || animationFrameWedged(handle, requestedAt, wedgedAt);
  if (stranded(state.animationFrame, state.animationFrameRequestedAt)) {
    if (state.animationFrame != null) cancelAnimationFrame(state.animationFrame);
    state.animationFrame = null;
    state.animationFrameRequestedAt = null;
  }
  if (stranded(state.overlayAnimationFrame, state.overlayAnimationFrameRequestedAt)) {
    if (state.overlayAnimationFrame != null) cancelAnimationFrame(state.overlayAnimationFrame);
    state.overlayAnimationFrame = null;
    state.overlayAnimationFrameRequestedAt = null;
  }
  if (stranded(state.compassAnimationFrame, state.compassAnimationFrameRequestedAt)) {
    if (state.compassAnimationFrame != null) cancelAnimationFrame(state.compassAnimationFrame);
    state.compassAnimationFrame = null;
    state.compassAnimationFrameRequestedAt = null;
    state.tiltBetaVelocity = 0; // a loop that is cancelled mid-move does not wake up carrying speed
    // A timestamp from before the break would give the first frame back a dt measured in
    // minutes; the loop clamps it, but starting from null is the honest reset.
    state.compassAnimationTime = null;
    state.compassViewportAlignmentAt = null;
  }
  // Clears state.viewportAnimationTo as well as the frame handle, so a camera ease that was
  // interrupted by the app going away cannot keep the heading-up fit switched off.
  if (stranded(state.viewportAnimationFrame, state.viewportAnimationFrameRequestedAt)
      || (state.viewportAnimationTo && state.viewportAnimationFrame == null)) stopViewportAnimation();
  // Nothing else asks for these again while their handle is parked, so each is released and asked for afresh.
  if (state.locationGlideFrame != null && stranded(state.locationGlideFrame, state.locationGlideFrameRequestedAt)) {
    cancelAnimationFrame(state.locationGlideFrame);
    state.locationGlideFrame = null;
    ensureLocationGlideLoop();
  }
  if (state.calibrationViewportSyncFrame != null
      && stranded(state.calibrationViewportSyncFrame, state.calibrationViewportSyncFrameRequestedAt)) {
    stopCalibrationViewportSync();
    startCalibrationViewportSync();
  }
  // A dropped one would hold its refit, and the compass follow that waits for it, for ever.
  if (pendingNearbyRefitFrame != null && stranded(pendingNearbyRefitFrame, pendingNearbyRefitFrameRequestedAt)) {
    cancelAnimationFrame(pendingNearbyRefitFrame);
    pendingNearbyRefitFrame = null;
    if (pendingNearbyRefitOptions) deferAnimatedNearbyRefit(pendingNearbyRefitOptions);
  }
}

// A parked rAF handle IS the duplicate-loop guard: while it is set, the loop refuses to start
// again. That is correct only while the frame it names is really going to run. Two things break
// that. Backgrounding, which releaseStrandedAnimationFrames above already handles -- but only on
// visibilitychange/pageshow, and iOS routinely suspends and resumes a page without firing
// either, which is why the sensor watchdog exists at all. And a callback that throws before it
// re-arms: every one of these loops calls deep into fitting, overlay and draw code, and one
// exception leaves the handle set for ever. Either way the guard silently becomes a "no loop at
// all" lock -- requestDraw() never paints again, startCompassSmoothing() never eases heading or
// tilt again, and a stranded viewportAnimationTo keeps selectionCameraTransitionActive() true so
// alignHeadingUpNavigationViewport() bails on every call. That is the "the map just stops
// moving, and the 3D tilt with it" report, and nothing short of a reload recovered from it.
// Each loop stamps when it requests a frame. Loops that retain their handle while rendering
// also retain the stamp until they finish, so an exception remains detectable by the watchdog.
// A request still pending ANIMATION_FRAME_WEDGED_MS later is a wedge by definition.
function animationFrameWedged(handle, requestedAt, now) {
  return handle != null && requestedAt != null && (now - requestedAt) > ANIMATION_FRAME_WEDGED_MS;
}

function animationLoopsWedged(now = performance.now()) {
  return animationFrameWedged(state.animationFrame, state.animationFrameRequestedAt, now)
    || animationFrameWedged(state.overlayAnimationFrame, state.overlayAnimationFrameRequestedAt, now)
    || animationFrameWedged(state.compassAnimationFrame, state.compassAnimationFrameRequestedAt, now)
    || animationFrameWedged(state.viewportAnimationFrame, state.viewportAnimationFrameRequestedAt, now)
    || animationFrameWedged(state.locationGlideFrame, state.locationGlideFrameRequestedAt, now)
    || animationFrameWedged(state.calibrationViewportSyncFrame, state.calibrationViewportSyncFrameRequestedAt, now)
    || animationFrameWedged(pendingNearbyRefitFrame, pendingNearbyRefitFrameRequestedAt, now);
}

// Unlike handleForegroundResume, this is safe to run on the 10-second heartbeat: it only acts
// once a frame request is provably overdue by two seconds, and releases only the overdue loops, so
// a loop whose frames are running is never touched and an in-flight camera animation is never cancelled.
function recoverWedgedAnimationFrames(now = performance.now()) {
  if (typeof document !== "undefined" && document.visibilityState === "hidden") return false;
  if (!animationLoopsWedged(now)) return false;
  releaseStrandedAnimationFrames(now);
  startCompassSmoothing();
  requestDraw();
  return true;
}

// Compass readings and presses on the map keep arriving while a loop is stuck, so they look too, rather than leaving
// the map still until the next heartbeat. A frame can also be overdue only because the page was busy, so the verdict
// waits for a new frame: one still pending runs before it.
let wedgeCheckAskedAt = null;
function checkForWedgedAnimationFrames(now = performance.now()) {
  if (!animationLoopsWedged(now)) return;
  if (wedgeCheckAskedAt != null && now - wedgeCheckAskedAt <= ANIMATION_FRAME_WEDGED_MS) return;
  wedgeCheckAskedAt = now;
  requestAnimationFrame(() => {
    wedgeCheckAskedAt = null;
    recoverWedgedAnimationFrames();
  });
}

// Everything that needs doing when the page returns to the foreground. Hooked to
// visibilitychange and pageshow (a bfcache restore never fires visibilitychange); both
// are idempotent and cheap enough to run on each.
function handleForegroundResume() {
  if (typeof document !== "undefined" && document.visibilityState === "hidden") return;

  releaseStrandedAnimationFrames();

  // Resume GPS watch + location-tracking interval paused on backgrounding.
  resumeLocationWatch();
  startNativeHeading();
  syncNativeWalkingAids();
  // Siri's lists are checked again; only what differs from what it last took is sent.
  if (typeof scheduleNativeIndex === "function") scheduleNativeIndex();

  recoverStalledCompass();

  // Nudge the orientation sensor even when it is not stale yet: it may have been
  // suspended for less than COMPASS_STALE_MS, in which case there is no stale heading to
  // clear but the sensor still needs waking.
  reattachCompassListeners();

  // Restart GPS watch if it has gone silent for >20 s.
  restartStaleGpsWatch();

  // Loops released above have to be started again -- nothing else will, since the sensors that
  // normally kick them may take several seconds to resume (or may already be delivering into a
  // smoothing loop that is no longer running).
  startCompassSmoothing();
  requestDraw();
}

// Coming back must never raise a system location prompt nobody asked for. A watch that was running when the app
// went away was already allowed, so it restarts; otherwise one is only started when the permission is already
// granted (it answers silently), which covers turning location on in the phone's settings while away.
function resumeLocationWatch() {
  if (!Native.geolocation || state.locationWatchId != null) return;
  if (state.locationWatchPaused) {
    state.locationWatchPaused = false;
    ensureLocationWatch();
    return;
  }
  Native.locationPermissionState().then((permission) => {
    if (permission === "granted" && document.visibilityState !== "hidden") ensureLocationWatch();
  });
}

// Brings the sunset line on a Nearby list that is on screen up to the clock: it appears, counts down or goes. Only that
// paragraph is touched (no list redraw), so an open filter card, the scroll position and the skeleton hold are untouched.
function syncNearbySunsetLine() {
  if (document.visibilityState === "hidden" || nearbySkeletonHolding()
    || !els.inspector.classList.contains("nearby-overview") || !isOverviewScreenActive()) return;
  const footer = els.inspectorBody.querySelector(".nearby-missing-footer");
  if (!footer) return;
  const shown = els.inspectorBody.querySelector(".nearby-sunset");
  const text = sunsetLineText(new Date());
  if (!text) { if (shown) shown.remove(); return; }
  if (shown) { if (shown.textContent !== text) shown.textContent = text; return; }
  footer.insertAdjacentHTML("beforebegin", nearbySunsetLineHtml());
}

// A page restored from the back-forward cache (Safari) or a history step landing on /walks comes back with the list as it was
// left, or stale. Draw the list again from current state, the same render a fresh /walks load uses, so it never shows the
// empty Nearby state.
function redrawRestoredWalksList() {
  if (!walksPageShowing() || !isOverviewScreenActive()) return;
  // The route pass has just slid the list in (Back from a walk): drawing it again would cancel that slide, and it is already fresh.
  if (typeof screenSlideRunning === "function" && screenSlideRunning()) return;
  overviewRefreshNow = true;
  try { selectOverview(); } finally { overviewRefreshNow = false; }
}

function setupVisibilityRecovery() {
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible") {
      pauseBackgroundedTracking();
      return;
    }
    syncNearbySunsetLine();
    syncChristmasRobin(els.inspector);
    handleForegroundResume();
    if (typeof treeAlertsResume === "function") treeAlertsResume();
  });

  // Two guards learned the hard way, both caught by the e2e suite. event.persisted:
  // pageshow also fires on every ordinary page load, and running the resume work there
  // started a GPS watch before boot's own flow had asked for one -- an extra stream of
  // position fixes, each repainting at an arbitrary moment. And window "focus" was hooked
  // here too and removed: it fires on every tab/window focus, so the resume work ran
  // constantly rather than on an actual resume. The watchdog below is the real safety net.
  window.addEventListener("pageshow", (event) => {
    if (event && event.persisted) {
      // A restored page's earlier location request will never answer.
      if (abandonPendingLocationRequest) abandonPendingLocationRequest();
      handleForegroundResume();
      redrawRestoredWalksList();
    }
  });

  // Foreground watchdog -- iOS can silently stall watchPosition AND deviceorientation
  // with no error and no visibilitychange at all, and a sensor that has not come back by
  // the first post-resume check would otherwise never get a second one.
  // The Nearby sunset line (js/sunset.js) follows the clock: once a minute, and at once on returning to the app.
  window.setInterval(syncNearbySunsetLine, 60 * 1000);

  window.setInterval(() => {
    if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
    restartStaleGpsWatch();
    recoverStalledCompass();
    recoverWedgedAnimationFrames();
  }, SENSOR_WATCHDOG_INTERVAL_MS);
}

// Stop high-accuracy GPS polling and the periodic location-tracking beacon while
// the tab/screen is not visible, so the app doesn't keep draining battery in the
// background. Both are restarted from setupVisibilityRecovery on return to visible.
function pauseBackgroundedTracking() {
  // Nothing native is held while the app is in the background: no sensor, no awake screen.
  if (Native.heading) Native.heading.stop();
  releaseScreenAwake();
  // Snapshot where we were right before going away, so recoverStalledCompass can tell a
  // phone that was actually carried somewhere from one that was simply put down -- see
  // hasMovedSinceBackgrounding().
  state.backgroundedUserLocation = state.userLocation
    ? { latitude: state.userLocation.latitude, longitude: state.userLocation.longitude }
    : null;
  if (Native.geolocation && state.locationWatchId != null) {
    Native.geolocation.clearWatch(state.locationWatchId);
    state.locationWatchId = null;
    state.locationWatchPaused = true;
  }
  if (typeof stopLocationTracking === "function") stopLocationTracking();
}

function restartStaleGpsWatch() {
  if (!Native.geolocation || state.locationWatchId == null) return;
  const gpsAge = state.lastLocationUpdateAt == null
    ? Infinity
    : (performance.now() - state.lastLocationUpdateAt);
  if (gpsAge > 20000) {
    Native.geolocation.clearWatch(state.locationWatchId);
    state.locationWatchId = null;
    ensureLocationWatch();
  }
}

// Constants controlling the "settle before trusting" compass calibration gate below.
const COMPASS_TARGET_DEADBAND_DEG = 1.5; // raw readings closer than this to the current target are ignored
const COMPASS_PITCHING_DEADBAND_DEG = 3; // wider heading deadband while beta is still moving
const COMPASS_UPRIGHT_EXTRA_DEADBAND_DEG = 3; // extra heading deadband at a fully upright phone (pitch 90deg), scaled by (pitch/90)^2
const COMPASS_PITCHING_THRESHOLD_DEG = 1; // pitch still easing by more than this counts as the phone being pitched
const COMPASS_DEADBAND_RELAX_MS = 1500; // a reading held inside the deadband this long is accepted, so a still phone settles on the true heading
const BETA_TARGET_DEADBAND_DEG = 1; // raw pitch readings closer than this to the target are ignored
const COMPASS_SMOOTHING_MIN_RATE = 2.5; // 1/s filter rate for tiny remaining angles (sensor jitter)
const COMPASS_SMOOTHING_MAX_RATE = 14; // 1/s filter rate for a deliberate turn
const COMPASS_SMOOTHING_FAST_DEG = 40; // remaining angle at which the full rate applies
const COMPASS_CALIBRATION_WINDOW_MS = 900; // trailing window of raw readings used to judge stability
const COMPASS_CALIBRATION_STABLE_SPREAD_DEG = 6; // max spread within the window before we trust it
const COMPASS_CALIBRATION_MIN_SAMPLES = 4; // minimum readings required within the window
const COMPASS_CALIBRATION_PROMPT_DELAY_MS = 1500; // how long to stay unstable before nudging the user
const COMPASS_CALIBRATION_MAX_WAIT_MS = 6000; // safety valve -- never block heading-up forever

// How far a raw heading must move from the current target before it counts as a turn. While the
// phone is being pitched, heading readings cross-talk with the tilt, so it widens; a raised phone
// approaches gimbal lock, where the heading is noisy even when held still, so it also grows with
// pitch. Capped at COMPASS_PITCHING_DEADBAND_DEG + COMPASS_UPRIGHT_EXTRA_DEADBAND_DEG.
function compassTargetDeadbandDeg() {
  const pitching = Math.abs(state.tiltBetaTarget - state.tiltBetaSmoothed) > COMPASS_PITCHING_THRESHOLD_DEG;
  const upright = Math.pow(clamp(state.tiltBetaSmoothed / 90, 0, 1), 2);
  return (pitching ? COMPASS_PITCHING_DEADBAND_DEG : COMPASS_TARGET_DEADBAND_DEG)
    + upright * COMPASS_UPRIGHT_EXTRA_DEADBAND_DEG;
}

// Filter rate (1/s) for easing compassHeading toward its target: low for a small remaining angle
// (sensor jitter), rising to the full rate at COMPASS_SMOOTHING_FAST_DEG and beyond (a real turn).
function compassSmoothingRate(remainingDeg) {
  const turn = Math.min(Math.abs(remainingDeg), COMPASS_SMOOTHING_FAST_DEG) / COMPASS_SMOOTHING_FAST_DEG;
  return COMPASS_SMOOTHING_MIN_RATE + (COMPASS_SMOOTHING_MAX_RATE - COMPASS_SMOOTHING_MIN_RATE) * turn;
}

function onDeviceOrientation(event) {
  // Tracked separately from compassLastEventAt (set below, and only for events carrying
  // a usable heading) so recoverStalledCompass can tell a suspended sensor -- which
  // re-registering the listeners can wake -- from a live sensor whose magnetometer has
  // lost its heading, which it cannot.
  state.orientationLastEventAt = performance.now();
  const rawBeta = event.beta;
  if (Number.isFinite(rawBeta)) {
    state.orientationReadingAt = performance.now();
    const nextBeta = clamp(Math.abs(rawBeta), 0, 90);
    // Deadband: sub-degree pitch wobble would otherwise re-project the tilted map every frame.
    if (Math.abs(nextBeta - state.tiltBetaSensor) >= BETA_TARGET_DEADBAND_DEG) state.tiltBetaSensor = nextBeta;
    state.tiltBetaTarget = map3dPreferenceOn() ? state.tiltBetaSensor : 0;
    noteAheadPitch(state.tiltBetaSensor);
    // Beta drives the 3D tilt by itself, but only startCompassSmoothing's loop eases
    // tiltBetaSmoothed toward it. Pitch is useful even while the magnetometer is still
    // calibrating (or when a browser exposes beta but not a north-referenced heading), so the
    // smoothing loop is intentionally started from beta alone. The loop keeps the map north-up
    // until a heading becomes trustworthy, but the Z axis and 3D camera remain responsive.
    startCompassSmoothing();
  }
  const source = orientationHeadingSource(event);
  if (source === HEADING_SOURCE_NONE) return;
  // A worse source than the one already feeding the compass: on Android that is the drifting
  // relative stream still firing alongside the north-referenced one. Its beta was useful above;
  // its heading is not. Note this deliberately leaves compassLastEventAt alone, so staleness is
  // judged on the stream actually being used -- a relative stream still firing after the
  // absolute one has died must not mask the death.
  if (source < state.compassHeadingSource) return;
  if (source > state.compassHeadingSource) {
    // Upgraded to a better source. Everything the worse one produced was measured from a
    // different zero, so averaging the two would be meaningless: throw it away and re-gate.
    state.compassHeadingSource = source;
    discardCompassHeadingFromWorseSource();
  }

  const heading = extractCompassHeading(event);
  if (!Number.isFinite(heading)) return;
  applyCompassReading(heading);
}

// A heading reading from whichever source is currently feeding the compass. Until one is trusted,
// readings go through the calibration gate; `trusted` skips it for a reading whose own reported
// accuracy already says it is good (the native heading plugin's), which is what lets a native
// heading rotate the map at once instead of waiting for several readings to agree.
function applyCompassReading(heading, { trusted = false } = {}) {
  // A usable heading proves access, even when Safari's stored grant was reset on launch.
  // Sensor startup/calibration can be slow; neither should cause another permission request.
  if (state.compassPermission !== "granted") {
    state.compassPermission = "granted";
    try { localStorage.setItem(COMPASS_PERMISSION_KEY, "granted"); } catch {}
  }
  state.compassLastEventAt = performance.now();
  checkForWedgedAnimationFrames(state.compassLastEventAt);

  if (!Number.isFinite(state.compassHeading) && trusted) {
    completeCompassCalibration(heading);
    return;
  }

  if (Number.isFinite(state.compassHeading)) {
    // Already trust a heading -- keep tracking the live target as before.
    // Deadband: sub-degree sensor wobble is not a turn, so it never moves the target.
    const deadband = compassTargetDeadbandDeg();
    // A reading inside the deadband is wobble -- unless nothing has moved the target for a while,
    // in which case the phone is simply being held still and the target should settle on it.
    const quietFor = performance.now() - (state.compassTargetMovedAt || 0);
    if (!Number.isFinite(state.compassHeadingTarget)
        || Math.abs(shortestCompassDelta(state.compassHeadingTarget, heading)) >= deadband
        || quietFor >= COMPASS_DEADBAND_RELAX_MS) {
      if (heading !== state.compassHeadingTarget) state.compassTargetMovedAt = performance.now();
      state.compassHeadingTarget = heading;
    }
    startCompassSmoothing();
    return;
  }

  // No trusted heading yet. The very first orientation readings after load (or after
  // the compass goes stale and re-acquires) are frequently wrong on phones whose
  // magnetometer needs a moment of physical movement to settle -- snapping the map to
  // rotate on that first raw reading is the "dodgy state" on initial load. Instead,
  // buffer raw readings and only start trusting/rotating once they agree with each
  // other, nudging the user to help it along if that's taking a while.
  registerCompassCalibrationSample(heading, state.compassLastEventAt);
}

// Buffers a raw (not-yet-trusted) heading reading and decides whether the compass has
// settled enough to trust, is still unstable long enough to warrant the "move your
// phone" prompt, or has been unstable so long we should just give up waiting (rather
// than block heading-up navigation indefinitely on a device that never settles).
function registerCompassCalibrationSample(heading, now) {
  if (state.compassCalibrationStartedAt == null) state.compassCalibrationStartedAt = now;
  state.compassCalibrationSamples.push({ heading, time: now });
  const cutoff = now - COMPASS_CALIBRATION_WINDOW_MS;
  while (state.compassCalibrationSamples.length && state.compassCalibrationSamples[0].time < cutoff) {
    state.compassCalibrationSamples.shift();
  }

  const elapsed = now - state.compassCalibrationStartedAt;
  if (isCompassCalibrationStable() || elapsed >= COMPASS_CALIBRATION_MAX_WAIT_MS) {
    completeCompassCalibration(heading);
    return;
  }

  if (elapsed >= COMPASS_CALIBRATION_PROMPT_DELAY_MS) {
    showCompassCalibrationPrompt();
  }

  // Rotation waits for a trusted heading, but the zoom/anchor fit does not need one --
  // nearbyNavigationAnchorActive() only needs state.userLocation. Without this, the
  // very first GPS fix can race state.dataLoaded (alignHeadingUpNavigationViewport
  // bails until data is ready) and, previously, only got a second chance to correct
  // itself because compassHeading was trusted immediately and startCompassSmoothing's
  // per-frame tick kept re-running alignHeadingUpNavigationViewport regardless. Now that
  // rotation is deliberately held back during calibration, this keeps that same
  // "self-heal on the next frame" zoom correction going during the calibration window,
  // so the initial zoom is never stuck wrong until the user happens to move.
  startCalibrationViewportSync();
}

// Runs alongside calibration (see registerCompassCalibrationSample above): keeps
// re-fitting the north-up anchored zoom every frame while a heading is not yet trusted,
// exactly like startCompassSmoothing's tick does once one is -- just without the
// rotation. Stops itself once a heading is trusted (startCompassSmoothing's own tick
// takes over alignHeadingUpNavigationViewport from there) or once calibration is reset.
function startCalibrationViewportSync() {
  if (state.calibrationViewportSyncFrame != null) return;

  const tick = () => {
    if (Number.isFinite(state.compassHeading)) {
      state.calibrationViewportSyncFrame = null;
      return;
    }

    // Safety valve mirrors registerCompassCalibrationSample's MAX_WAIT check, in case
    // no further orientation events arrive to deliver it (sensor pause, permission
    // change mid-calibration) -- without this, a stalled sensor would leave this loop
    // running forever instead of the calibration ever completing.
    if (
      state.compassCalibrationStartedAt != null
      && performance.now() - state.compassCalibrationStartedAt >= COMPASS_CALIBRATION_MAX_WAIT_MS
    ) {
      const samples = state.compassCalibrationSamples;
      const fallbackHeading = samples.length ? samples[samples.length - 1].heading : null;
      state.calibrationViewportSyncFrame = null;
      if (Number.isFinite(fallbackHeading)) completeCompassCalibration(fallbackHeading);
      return;
    }

    if (navigationAnchorActive() && !state.freePan) {
      // force: true bypasses resolveHeadingUpTargetScale's "compass sensor is actively
      // firing, defer non-urgent zoom changes" deferral. That deferral exists to stop
      // zoom fighting an in-progress rotation -- but calibration holds rotation at 0
      // the entire time (headingUpActive() is false until a heading is trusted), so
      // there's no rotation for the zoom to fight, and no reason to wait. Without force
      // here, calibration's continuous stream of raw orientation events keeps
      // headingUpCompassSensorActive() true throughout, and the deferred zoom fit only
      // ever got applied once the sensor briefly went quiet -- in practice, once
      // rotation itself kicked in and settled -- which is exactly the "zoom only
      // corrects after it rotates" symptom this fixes.
      const viewportChanged = alignHeadingUpNavigationViewport({ force: true });
      if (viewportChanged) requestDraw();
    }

    requestTick();
  };
  const requestTick = () => {
    state.calibrationViewportSyncFrameRequestedAt = performance.now();
    state.calibrationViewportSyncFrame = requestAnimationFrame(tick);
  };

  requestTick();
}

function stopCalibrationViewportSync() {
  if (state.calibrationViewportSyncFrame == null) return;
  cancelAnimationFrame(state.calibrationViewportSyncFrame);
  state.calibrationViewportSyncFrame = null;
}

// Circular spread (max - min, degrees) of the buffered calibration samples relative to
// the oldest sample still in the trailing window.
function compassCalibrationSpreadDegrees() {
  const samples = state.compassCalibrationSamples;
  if (!samples.length) return Infinity;
  const anchor = samples[0].heading;
  let min = 0;
  let max = 0;
  for (let i = 1; i < samples.length; i++) {
    const delta = shortestCompassDelta(anchor, samples[i].heading);
    if (delta < min) min = delta;
    if (delta > max) max = delta;
  }
  return max - min;
}

function isCompassCalibrationStable() {
  return state.compassCalibrationSamples.length >= COMPASS_CALIBRATION_MIN_SAMPLES
    && compassCalibrationSpreadDegrees() <= COMPASS_CALIBRATION_STABLE_SPREAD_DEG;
}

// Readings have settled (or we've waited as long as we're going to) -- start trusting
// and rotating to the compass heading. headingUpActive() picks this up on the next
// frame and the existing renderedNavigationHeading entry animation eases the map into
// its new rotation, so this doesn't itself need to animate anything.
function completeCompassCalibration(heading) {
  state.compassHeading = heading;
  state.compassHeadingTarget = heading;
  state.compassTargetMovedAt = performance.now();
  state.compassCalibrationSamples = [];
  state.compassCalibrationStartedAt = null;
  stopCalibrationViewportSync();
  hideCompassCalibrationPrompt();
  startCompassSmoothing();
}

// Called whenever a stale compass heading is cleared elsewhere (backgrounding,
// returning to the overview after the sensor's gone quiet) so the next readings go
// through the calibration gate again instead of being trusted immediately, and the
// "move your phone" prompt is free to reappear if the new fix takes a while too.
function resetCompassCalibration() {
  state.compassCalibrationSamples = [];
  state.compassCalibrationStartedAt = null;
  state.compassCalibrationPromptDismissed = false;
  stopCalibrationViewportSync();
  hideCompassCalibrationPrompt();
}

function showCompassCalibrationPrompt() {
  if (state.compassCalibrationPromptDismissed || state.userHeading != null) return;
  if (state.compassCalibrationPromptVisible) return;
  if (!els.compassCalibrationBanner) return;
  state.compassCalibrationPromptVisible = true;
  if (els.compassCalibrationBannerText) {
    els.compassCalibrationBannerText.hidden = false;
    els.compassCalibrationBannerText.textContent = "Move your phone in a figure-8 to help it find your direction";
  }
  els.compassCalibrationBanner.classList.remove("fading-out");
  els.compassCalibrationBanner.hidden = false;
}

function hideCompassCalibrationPrompt() {
  state.compassCalibrationPromptVisible = false;
  nativeHeadingRaisedPrompt = false;
  if (!els.compassCalibrationBanner) return;
  hideWithFade(els.compassCalibrationBanner);
}

// --- Nearby-event alert ---
// In-app only (no OS push): a banner, not a modal, so it never interrupts whatever screen is
// open. Checked on every GPS fix (ensureLocationWatch) rather than against a timer, so it fires
// the moment a walk actually brings someone into range of something happening right now.

// Bound to the banner's dismiss button -- lets the user hide the "move your phone"
// nudge without waiting for calibration to actually finish. Suppressed only for the
// current calibration cycle: resetCompassCalibration() (staleness recovery) clears
// the flag again so a later re-acquisition can still prompt.
function dismissCompassCalibrationPrompt() {
  state.compassCalibrationPromptDismissed = true;
  hideCompassCalibrationPrompt();
}

// The compass loop's own repaint of the overlay. In 3D a heading change asks for a full draw, which paints the overlay
// itself, so painting it here too would do it twice a frame. A flat map is spun by CSS at once, so its overlay keeps step
// now; so does one whose pending draw is stranded and will never run.
function drawOverlayForCompass() {
  if (typeof drawOverlay !== "function") return;
  if (tiltRotateXDeg() > 0 && state.animationFrame != null
    && !animationFrameWedged(state.animationFrame, state.animationFrameRequestedAt, performance.now())) return;
  drawOverlay();
}

function startCompassSmoothing() {
  if (state.compassAnimationFrame != null) return;
  let paintedHeading = null;

  const tick = (timestamp) => {
    // Keep the watchdog timestamp until this frame completes or queues its successor.
    // A render error must leave evidence of the stranded handle so recovery can restart it.
    dropFrameOverlapRect();
    _tiltProjectionCache = undefined;
    _nearbyRenderOriginCache = undefined;
    const hasHeading = Number.isFinite(state.compassHeadingTarget) && Number.isFinite(state.compassHeading);
    const hasBetaWork = tiltBetaInMotion() || state.tiltLimitBounceSeconds != null;
    if (!hasHeading && !hasBetaWork) {
      state.tiltBetaVelocity = 0;
      state.compassAnimationFrame = null;
      state.compassAnimationFrameRequestedAt = null;
      state.compassAnimationTime = null;
      return;
    }

    const previousTime = state.compassAnimationTime == null ? timestamp : state.compassAnimationTime;
    const dt = Math.min(0.05, Math.max(0.001, (timestamp - previousTime) / 1000));
    state.compassAnimationTime = timestamp;
    const previousHeading = state.compassHeading;

    if (hasHeading) {
      const delta = shortestCompassDelta(state.compassHeading, state.compassHeadingTarget);
      // Fixed rate 14 (70ms time constant) passed raw sensor noise straight to the screen.
      // Ease the rate with the remaining angle: small wobble is heavily damped, a real turn
      // still catches up quickly.
      const rate = compassSmoothingRate(delta);
      const smoothing = 1 - Math.exp(-rate * dt);
      const nextHeading = state.compassHeading + (delta * smoothing);
      state.compassHeading = nextHeading;
    }

    // Slower than the compass heading filter above (rate 14): beta gates pin/pointer
    // collapse (tiltInfluence) as well as the rotateX camera tilt, and a phone lifts
    // through the whole 0-12deg dead zone quickly, so a fast filter here reads as the
    // collapsing map pins snapping to size rather than easing in.
    const previousBeta = tiltAdvanceBeta(dt);
    rescanPanReachForTilt(previousBeta);

    const tiltNeedsFullRedraw = tiltRenderStale();
    // Beta-only tilt is supported before the compass has a usable heading. The map overlay
    // still moves through the 3D projection in that state, so refresh its directional arrows
    // too; otherwise they would keep their last flat bearing until heading calibration finishes.
    // A phone lying still keeps sending the same reading: redrawing for it only drains the battery. Measured
    // against what was last painted, so a slow drift still adds up to a repaint.
    const headingMoved = hasHeading && (paintedHeading == null
      || Math.abs(shortestCompassDelta(paintedHeading, state.compassHeading)) >= COMPASS_REPAINT_DEG);
    const moved = headingMoved || (hasBetaWork && (previousBeta !== state.tiltBetaSmoothed || state.tiltLimitBounceSeconds != null));
    if (moved) {
      paintedHeading = state.compassHeading;
      // (While the map eases out of heading-up, prepareCanvasForDraw drives the arrows once per frame.)
      if (!chromeFollowsDrawnHeading()) {
        // On a raised 3D town they turn with its camera, which is what they go by there.
        if (!(typeof placesMapTurnsArrows === "function" && placesMapTurnsArrows())) {
          updateOverviewDirectionArrows();
          updateCompassOverlay();
        }
        syncAheadHint();
      }
      if (hasHeading) refreshNearbyListForHeading();
    }
    const alignmentDue = state.compassViewportAlignmentAt == null
      || timestamp - state.compassViewportAlignmentAt >= 33;
    // A heading changes the rotation every frame, but the fit only needs solving often enough
    // to follow meaningful movement. Beta-only tilt needs a solve when the baked perspective
    // has moved enough to warrant repainting. This keeps the expensive fit math out of the
    // tight sensor loop without delaying a real camera correction.
    // Under the 3D Places map none of the 2D one shows: that map asks for the heading itself, once a frame (placesMapGuide, js/places-map.js).
    const covered = typeof placesMapCovering === "function" && placesMapCovering();
    const shouldAlignViewport = !covered && navigationAnchorActive()
      && ((hasHeading && (alignmentDue || (previousHeading != null
        && Math.abs(shortestCompassDelta(previousHeading, state.compassHeading)) > 1)))
        || (!hasHeading && tiltNeedsFullRedraw));
    let viewportChanged = false;
    if (shouldAlignViewport) {
      viewportChanged = alignHeadingUpNavigationViewport({ follow: true });
      state.compassViewportAlignmentAt = timestamp;
    }
    if (!covered && headingUpActive()) {
      updateHeadingUpCanvasRotationTransform();
    }
    // In flat heading-up mode the map canvas is already rotated with CSS and the moving
    // pins/compass live on the overlay. In beta-only tilt mode the same overlay path applies
    // until the baked terrain projection has moved enough to need a repaint. Repainting the
    // entire terrain for every heading sample was the main source of the visible step/jitter.
    if (covered) {
      state.compassCovered = true;
      // With reduced motion that map is at rest until the reader turns.
      if (moved) placesMapFresh();
    }
    // The 2D map is there again: it has not been painted at this heading.
    else if (state.compassCovered || viewportChanged || tiltNeedsFullRedraw) { state.compassCovered = false; requestDraw(); }
    // During the heading-up entry ease prepareCanvasForDraw forces a full draw each frame that ends in
    // drawOverlay, so painting it here too would double the per-frame overlay work.
    else if (moved && state.headingUpEntryAnim == null) drawOverlayForCompass();

    const remaining = hasHeading
      ? Math.abs(shortestCompassDelta(state.compassHeading, state.compassHeadingTarget))
      : 0;
    const lastEventAge = state.compassLastEventAt == null ? Infinity : (timestamp - state.compassLastEventAt);
    const sensorIsActive = lastEventAge < HEADING_UP_SENSOR_ACTIVE_MS;
    const betaSettled = !tiltBetaInMotion() && state.tiltLimitBounceSeconds == null;
    // Resting: close the sub-0.1 degree residual and zero the speed (the next lift starts from rest), so that
    // neither this loop nor draw() finds work left. Redrawn if that nudged a tilted view.
    // (Active before or after: a snap from just above the threshold to just below it still needs the final level draw.)
    const wasTilted = betaSettled && tiltActive();
    if (betaSettled && tiltBetaRest() && (wasTilted || tiltActive())) requestDraw();
    if (!hasHeading && betaSettled) {
      if (tiltActive()) requestDraw();
      state.compassAnimationFrame = null;
      state.compassAnimationFrameRequestedAt = null;
      state.compassAnimationTime = null;
      return;
    }
    if (hasHeading && remaining < 0.05 && !sensorIsActive && betaSettled) {
      state.compassHeading = unwrapAngle(state.compassHeading, state.compassHeadingTarget);
      updateOverviewDirectionArrows();
      refreshNearbyListForHeading();
      updateCompassOverlay();
      syncAheadHint();
      // REVERTED (was: animate this settle call to ease in the zoom that
      // resolveHeadingUpTargetScale deferred while the sensor was live). Animating here puts
      // a viewport animation in flight just as the smoothing loop exits, and every later
      // alignHeadingUpNavigationViewport call early-returns while
      // selectionCameraTransitionActive() is true -- which suppresses the map redraws that
      // bake heading AND tilt into the canvas (see prepareCanvasForDraw). Reported in the
      // field as the map no longer rotating and no longer entering 3D. Snapping here is the
      // long-standing behaviour; the occasional zoom jump it causes is the lesser evil, and
      // wants fixing inside the loop (easing state.viewport.scale per frame) rather than by
      // handing the viewport to an animator at the moment the loop stops running.
      // (The one fit that must animate, a first heading deferred by a camera move, is left pending here and
      // started by the draw this call requests: see consumePendingHeadingUpEntryFit.)
      const finalViewportChanged = alignHeadingUpNavigationViewport({ settle: true, follow: true });
      if (headingUpActive()) {
        updateHeadingUpCanvasRotationTransform();
        if (finalViewportChanged || tiltRenderStale() || (state.headingUpEntryFitPending && selectedNavigationHeadingUpActive())) requestDraw();
        else drawOverlayForCompass();
      } else {
        requestDraw();
      }
      state.compassAnimationFrame = null;
      state.compassAnimationFrameRequestedAt = null;
      state.compassAnimationTime = null;
      return;
    }

    state.compassAnimationFrame = requestAnimationFrame(tick);
    state.compassAnimationFrameRequestedAt = timestamp;
  };

  state.compassAnimationFrame = requestAnimationFrame(tick);
  state.compassAnimationFrameRequestedAt = performance.now();
}

function shortestCompassDelta(fromHeading, toHeading) {
  const raw = normalizeDegrees(toHeading) - normalizeDegrees(fromHeading);
  if (raw > 180) return raw - 360;
  if (raw < -180) return raw + 360;
  return raw;
}

// How far the screen is turned from the phone's natural (portrait) frame, in degrees. Sensors report
// where the device's top edge points; when the phone is turned sideways the top of the SCREEN is a
// different edge. 90 = turned counter-clockwise (device top edge now points left of the screen's
// top), 270 = clockwise. screen.orientation.angle where available, window.orientation (iOS Safari
// before it shipped the Screen Orientation API; -90 means 270) otherwise.
function screenOrientationAngle() {
  let angle = null;
  try {
    if (typeof screen !== "undefined" && screen.orientation && Number.isFinite(screen.orientation.angle)) {
      angle = screen.orientation.angle;
    } else if (typeof window !== "undefined" && Number.isFinite(window.orientation)) {
      angle = window.orientation;
    }
  } catch {}
  return Number.isFinite(angle) ? normalizeDegrees(angle) : 0;
}

// Turns a heading of the device's top edge into the heading of the screen's top. With the top of
// the screen toward the user's facing direction, the device top edge sits `angle` degrees
// anticlockwise of it, so screen heading = device heading + angle. Applied once per heading source.
function screenRelativeHeading(deviceHeading) {
  return normalizeDegrees(deviceHeading + screenOrientationAngle());
}

function extractCompassHeading(event) {
  if (!event) return null;
  if (Number.isFinite(event.webkitCompassHeading)) return screenRelativeHeading(event.webkitCompassHeading);
  if (Number.isFinite(event.alpha)) return screenRelativeHeading(360 - event.alpha);
  return null;
}

// How trustworthy the heading this event carries is -- see the HEADING_SOURCE_* constants.
// `absolute` is the standard flag saying alpha is referenced to the Earth, and
// `deviceorientationabsolute` carries a north-referenced alpha by definition; iOS ships neither
// and exposes the heading directly as webkitCompassHeading instead.
function orientationHeadingSource(event) {
  if (!event) return HEADING_SOURCE_NONE;
  if (Number.isFinite(event.webkitCompassHeading)) {
    return iosCompassHeadingIsValid(event) ? HEADING_SOURCE_ABSOLUTE : HEADING_SOURCE_NONE;
  }
  if (!Number.isFinite(event.alpha)) return HEADING_SOURCE_NONE;
  return (event.absolute === true || event.type === "deviceorientationabsolute")
    ? HEADING_SOURCE_ABSOLUTE
    : HEADING_SOURCE_RELATIVE;
}

// iOS reports the magnetometer's confidence in webkitCompassAccuracy alongside every
// heading, and Apple documents a NEGATIVE value as meaning the heading is not valid at all.
// It is not "imprecise": the number sitting in webkitCompassHeading next to it is arbitrary.
// Nothing read this, so an iPhone whose magnetometer had not settled -- near a car
// dashboard, in a magnetic case, or in the first moments after the screen woke -- handed a
// confident-looking but meaningless bearing straight to the heading, and the map rotated to
// it. That is the same "completely wrong" the Android stream mixing caused, reached by a
// different route, and it is why this shows up on iPhones too.
//
// Returning NONE rather than falling through to event.alpha is deliberate: iOS's alpha is
// measured from wherever the device happened to be when the sensor started, not from north
// -- that is the whole reason webkitCompassHeading exists -- so it is no better. With no
// usable heading the event still records orientationLastEventAt, which is exactly what makes
// recoverStalledCompass surface the "move your phone in a figure-8" banner: the sensor is
// alive, its magnetometer wants calibrating, and physical movement is the only thing that
// fixes it.
//
// A missing/undefined accuracy (any non-iOS browser, and older iOS) is not evidence of a bad
// heading, so it is trusted as before.
function iosCompassHeadingIsValid(event) {
  const accuracy = event.webkitCompassAccuracy;
  if (!Number.isFinite(accuracy)) return true;
  return accuracy >= 0;
}

// Drops every heading derived from a source we have just improved on. In practice the two
// Android streams start within a frame or two of each other, so this usually only clears a
// couple of buffered calibration samples -- but if a relative reading did get as far as being
// trusted, keeping it would leave the map rotated to an arbitrary zero until the next stale
// check 15s later. Sending it back through the calibration gate costs a moment north-up.
function discardCompassHeadingFromWorseSource() {
  const hadHeading = Number.isFinite(state.compassHeading);
  dropCompassHeading();
  resetCompassCalibration();
  if (!hadHeading) return;
  if (typeof updateCompassOverlay === "function") updateCompassOverlay();
  requestDraw();
}

// Visit history (js/visit-log.js, spec/spec.md "Visit history"): a passive, local-only count of the places and veteran trees
// this phone has been at or close to. Fed only by fixes the watch already delivers: a real fix with a good enough accuracy. It reads no
// permission, sends nothing, and touches no points, coins, badges, walks or community state. Events are not places to revisit.
const visitTracker = createVisitTracker();
// The visit-log key of what is open: a place or a veteran tree; "" for anything else.
function visitKeyForSelected(selected) {
  if (!selected || !selected.item) return "";
  if (selected.type === "landmark") return placeHashKey(selected.item);
  if (selected.type === "tree") return treeVisitKey(selected.item);
  if (selected.type === "water" && selected.item.waterRings) return waterHashKey(selected.item);
  return "";
}
function recordVisitsForFix(coords) {
  if (!hasRealLocation() || !coords || nativeAppHidden()) return;
  const recorded = [];
  if (Array.isArray(state.landmarks)) recorded.push(...visitTracker.onFix(coords, state.landmarks, { key: (place) => (isEventCategory(place) ? "" : placeHashKey(place)), kind: "place" }));
  if (Array.isArray(state.trees)) recorded.push(...visitTracker.onFix(coords, state.trees, { key: treeVisitKey }));
  // A pond or lake is visited from its bank, so only those with a shore near the fix are handed over, measured to it.
  // Their key is the one the widget's data has for them ("relation/…"), which no place or tree key can be.
  if (Array.isArray(state.waterFeatures)) {
    const box = scanBoundingBox(coords.latitude, coords.longitude, VISIT_PLACE_LEAVE_METRES);
    const ponds = state.waterFeatures.filter((water) => water.waterRings && waterInScanBox(box, water));
    recorded.push(...visitTracker.onFix(coords, ponds, { key: waterHashKey, kind: "place", distance: waterDistanceMetres }));
  }
  // The Community screen shows what has been visited: its pins, its legend and its camera.
  if (recorded.length && communityScreenOpen()) {
    communityMarksInvalidate();
    communityMarksChanged();
    communityRenderContributions();
  }
  // Every recorded visit is felt once, whatever is on screen; an open place's stamp times the tick to its landing.
  if (recorded.length && !refreshVisitLogLine()) appHaptic("select");
}

// In the app, tree alerts keep the page running behind a locked screen. Nothing may watch, record or send where
// the phone is then (terms.html: no location while the app is not open); resuming the app starts it all again.
function nativeAppHidden() {
  return Native.isNative && typeof document !== "undefined" && document.visibilityState === "hidden";
}

function ensureLocationWatch() {
  if (!Native.geolocation || state.locationWatchId != null || nativeAppHidden()) return;
  startLocationTracking();
  state.locationWatchId = Native.geolocation.watchPosition(
    (position) => {
      state.lastLocationUpdateAt = performance.now();
      const { latitude, longitude } = position.coords;
      const { previousPoint, ignored } = applyLocationFix(position, {
        // Once a destination is selected, a live GPS update only changes the route origin.
        // Clearing the destination here makes the route disappear immediately after the
        // one-shot location request hands over to watchPosition.
        preserveSelection: Boolean(state.selected?.item),
      });
      if (ignored) return;
      if (Native.heading) Native.heading.setLocation(latitude, longitude);
      if (!watchFirstFixMotionSetupDone) {
        // A late first fix (one-shot request timed out) reaches us only here, so boot's motion setup
        // never ran: do it once now, or the 3D prompt would never be offered. showMotionPrompt guards
        // its own preconditions (visible banner, stored decline, compass state, real location).
        watchFirstFixMotionSetupDone = true;
        dismissLocationInviteForRealFix();
        if (state.compassPermission === "unknown" && !compassPermissionCanBeRequested()) {
          requestCompassPermissionIfNeeded({ fromGesture: false });
        }
        if (compassPermissionCanBeRequested() && state.compassPermission !== "granted" && !compassRequestInFlight) showMotionPrompt();
      }
      const recentred = updateFarFromForest(latitude, longitude, previousPoint);
      checkEventProximityAlert(latitude, longitude);
      recordVisitsForFix(position.coords);
      if (typeof communityNudgeCheck === "function") communityNudgeCheck();
      if (typeof treeAlertsOnFix === "function") treeAlertsOnFix();
      // Walked out of a radius that was framing one nearby find? Grow it back to whatever is
      // still in reach before the list and camera are re-derived below (js/nav.js).
      ensureWalkingRadiusCoversNearest();
      if (isOverviewScreenActive()) {
        selectOverview();
      }
      updateOverviewDirectionArrows();
      updateSelectedDetailFields();
      refitFramesIfOff();
      if (recentred) {
        // The flip has just started the one camera move onto the place; the follow below would start a second.
        updateCompassOverlay();
        requestDraw();
      } else if (navigationAnchorActive()) {
        const vpChanged = alignHeadingUpNavigationViewport({ gpsFollow: true });
        updateCompassOverlay();
        updateHeadingUpCanvasRotationTransform();
        // The route line lives on the main canvas, and the main canvas is only repainted when
        // the viewport itself moves -- so while navigating with the camera already settled,
        // every fix took the overlay-only path and the line stayed painted where the walker
        // used to be. It starts at the live position now (selectedRoutePoints, js/renderer.js),
        // which is only visible if the frame that draws it is actually requested.
        if (vpChanged || tiltRenderStale() || selectedCompassTarget()) requestDraw();
        else if (typeof drawOverlay === "function") drawOverlay();
      } else {
        // Do not let the first watch callback replace the cinematic High Beach -> GPS fly-to
        // with its ordinary short GPS-follow refit. The fly-to already targets this fix; later
        // callbacks resume the normal follow once it has landed.
        if (!state.locationRevealAnimationActive) {
          ensureUserAndSelectionVisible({ animate: true, durationMs: 200 });
        }
        updateCompassOverlay();
        requestDraw();
      }
    },
    (error) => {
      if (error && error.code === 1) {
        // Permission revoked mid-session — clear the watch. No blocking gate: the app stays
        // usable on the last fix it had (or the High Beach stand-in) rather than forcing a
        // retry wall for a permission that was never required in the first place.
        Native.geolocation.clearWatch(state.locationWatchId);
        state.locationWatchId = null;
      }
      // Timeout / position-unavailable: watchPosition continues automatically.
    },
    { enableHighAccuracy: true, timeout: 15000, maximumAge: 1500 }
  );
}

function selectedCompassTarget() {
  if (!state.selected) return null;
  if (state.selected.type === "tree" || state.selected.type === "town-tree" || state.selected.type === "addedtree" || state.selected.type === "landmark" || state.selected.type === "cow" || state.selected.type === "path" || state.selected.type === "water" || state.selected.type === "environment") return state.selected.item;
  // A walk stop the reader chose to be navigated to (opened on a stop): the in-app walking route from
  // their position to it, drawn and framed like a place's. Cached on the selection, so the route memo keys on one object.
  if (state.selected.type === "walk") {
    // A location that arrives while a stop is open starts the navigation then (setWalkView does it when one is already there).
    const screen = state.selected;
    if (!screen.navTarget && Number.isInteger(screen.stopIndex) && !screen.complete && hasRealLocation()) {
      const walk = loadedWalkById(screen.walkId);
      const stop = walk && walk.stops[screen.stopIndex];
      if (stop && !walkProgressOf(walk).reached.includes(screen.stopIndex)) screen.navTarget = walkStopNavTarget(stop);
    }
    return screen.navTarget || null;
  }
  if (state.selected.type === "road") {
    // Resolved lazily and then cached on the selection itself: the route-line memoization
    // (selectedRoutePoints, js/renderer.js) keys on target object identity, so this must
    // return the same object every frame -- and a street selected before the first GPS fix
    // has nothing to measure from yet, so the attempt has to be repeatable.
    if (!state.selected.navTarget) state.selected.navTarget = roadNavTarget(state.selected.item);
    return state.selected.navTarget;
  }
  return null;
}

// A flat bearing is enough for the compass and list arrows while the map is flat, but it is
// not the direction a person sees once the ground has been projected into 3D: points at different
// distances are pulled toward the horizon by different amounts. Use the same projected screen
// positions as the map overlays so every directional arrow agrees with the terrain beneath it.
function directionArrowAngleForWorldPoint(targetPoint, fallbackAngle, previousAngle = null) {
  if (!(typeof tiltActive === "function" && tiltActive()) || !state.userLocation?.point || !targetPoint) {
    return fallbackAngle;
  }
  if (typeof worldToScreenForOverlayTilted !== "function") return fallbackAngle;

  const origin = worldToScreenForOverlayTilted(state.userLocation.point);
  const target = worldToScreenForOverlayTilted(targetPoint);
  const dx = target.x - origin.x;
  const dy = target.y - origin.y;
  if (!Number.isFinite(dx) || !Number.isFinite(dy) || Math.hypot(dx, dy) < 0.001) return fallbackAngle;
  return normalizeDegrees(Math.atan2(dx, -dy) * 180 / Math.PI);
}

// The directional arrows are DOM glyphs rather than canvas pins, so give them the same visible
// ground-plane treatment as the map while tilt is active. The angle above is the projected ray;
// this transform also foreshortens the glyph itself instead of leaving a flat 2D arrow floating
// over a perspective map.
function directionArrowTransform(angle) {
  if (!(typeof tiltActive === "function" && tiltActive())) return `rotate(${angle}deg)`;
  const rotateX = typeof tiltRotateXDeg === "function" ? tiltRotateXDeg() : 0;
  // worldToScreenForOverlayTilted() has already populated the per-frame projection
  // snapshot before callers get here. Reuse its camera distance instead of asking
  // tiltPerspectivePx() to repeat the layout-heavy visible-rect calculation once for
  // every arrow in the same compass frame.
  const projection = typeof tiltProjection === "function" ? tiltProjection() : null;
  const perspective = projection?.perspectivePx
    ?? (typeof tiltPerspectivePx === "function" ? tiltPerspectivePx() : 1000);
  // The ray angle already includes the map's perspective projection. Compensate the arrow's
  // local rotation for the following rotateX so foreshortening changes the glyph shape without
  // tilting its final screen direction a second time.
  const radians = angle * Math.PI / 180;
  const compensatedAngle = Math.atan2(
    Math.sin(radians) * Math.cos(rotateX * Math.PI / 180),
    Math.cos(radians),
  ) * 180 / Math.PI;
  return `perspective(${perspective}px) rotateX(${rotateX}deg) rotate(${compensatedAngle}deg)`;
}

// The projected ray can move by several screen degrees when a target is close to the
// perspective horizon. Ease the DOM glyph toward that ray as well as easing the sensor
// values, so a tiny beta/heading fluctuation cannot make a 3D arrow twitch.
function smoothDirectionArrowAngle(previousAngle, targetAngle) {
  if (!Number.isFinite(targetAngle) || !Number.isFinite(previousAngle)) return targetAngle;
  return previousAngle + shortestCompassDelta(previousAngle, targetAngle) * 0.2;
}

// A street has no single position of its own, so navigating to one aims at the point on its
// geometry nearest the user at the moment it was selected -- a fixed destination like any
// other, exposed as a pseudo-item the compass arrow, route line, and camera fit can all read
// (point/latitude/longitude/name). Projection is done in world (Mercator) space, which is
// flat enough over forest distances for "nearest point on this street".
function roadNavTarget(road) {
  if (!state.userLocation || !road || !Array.isArray(road.segments)) return null;
  const from = state.userLocation.point;
  let best = null;
  for (const segment of road.segments) {
    for (let i = 1; i < segment.length; i += 1) {
      const a = segment[i - 1];
      const b = segment[i];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const lengthSquared = dx * dx + dy * dy;
      const t = lengthSquared === 0
        ? 0
        : clamp(((from.x - a.x) * dx + (from.y - a.y) * dy) / lengthSquared, 0, 1);
      const point = { x: a.x + t * dx, y: a.y + t * dy };
      const distance = Math.hypot(point.x - from.x, point.y - from.y);
      if (!best || distance < best.distance) best = { point, distance };
    }
  }
  if (!best) return null;
  const lonLat = unprojectPoint(best.point);
  return {
    point: best.point,
    latitude: lonLat.latitude,
    longitude: lonLat.longitude,
    name: road.name || road.ref || "Unnamed road",
  };
}

const HEADING_UP_ANCHOR_SELECTED = 0.62; // user anchored below center so destination shows above
const HEADING_UP_ANCHOR_NEARBY = 0.5; // flat/2D nearby: dead centre, so the walking-radius circle -- the only thing this view's camera frames -- is centred in the available map space
const HEADING_UP_ANCHOR_SELECTED_TILT = 0.88; // at max tilt (full 3D), user sits near the bottom edge with a small gap so the view isn't obscured by anything behind
// Vector length (metres, user to the averaged target point; see selectedNavigationTargetDistanceMetres) at
// which a selected destination's bearing is trusted fully by headingUpAnchorFraction's
// behind-the-user mirroring. About four times typical phone GPS accuracy (~10 m): closer than that the
// bearing is mostly noise, so the mirroring fades out linearly towards zero metres instead of flipping the
// anchor between top and bottom from one nearby tap to the next.
const HEADING_UP_MIRROR_FULL_DISTANCE_METRES = 40;
// Highest the mirroring may lift the user on screen: the flat heading-up anchor mirrored. Flat view
// already mirrors to exactly this, so the floor changes nothing there; under tilt the mirror used to
// push the user toward the horizon (anchor as low as 0.12), which only made the framing flip between
// destinations. Far destinations behind still get the room below the user that the mirror exists for.
const HEADING_UP_MIRRORED_ANCHOR_FLOOR = 1 - HEADING_UP_ANCHOR_SELECTED;
const HEADING_UP_ANCHOR_NEARBY_TILT = 0.94;   // at max tilt (full 3D), you sit right down at the bottom edge: a heads-up view is about what is in front of you, and every pixel spent on the ground behind you is a pixel not spent on where you are walking
const HEADING_UP_SCALE_EPSILON = 0.000001; // Ignore sub-pixel scale noise between successive fits.
const HEADING_UP_POSITION_PX_THRESHOLD = 0.5; // Ignore half-pixel translation jitter between frames.
const HEADING_UP_SCALE_BUFFER_RATIO = 0.04; // keep extra off-screen room so quick heading changes do not expose unrendered edges
const HEADING_UP_SCALE_SETTLE_RATIO = 0.02; // absorb tiny settled scale corrections as visual noise
const HEADING_UP_SCALE_SETTLE_MIN = 1; // absolute settle tolerance for low zoom values
// While the phone's pitch is moving, the zoom that goes with it follows the (spring-eased) pitch continuously instead of
// holding inside the 2% settle tolerance above and then stepping across it, which read as the zoom jumping 2% to 4% every
// couple of degrees of a lift. Still a small tolerance, so a frame that fits the same as the last one does not re-zoom.
const HEADING_UP_SCALE_TILT_SETTLE_RATIO = 0.001;
const HEADING_UP_SCALE_TILT_FIT_FRESH_MS = 1000; // a recorded fit pitch older than this no longer says the phone is moving
const HEADING_UP_SCALE_TILT_LIVE_SPEED_DEG = 1; // deg/s of pitch speed that counts as the phone actively being lifted or lowered
const HEADING_UP_SCALE_TILT_MOVING_DEG = 0.01; // pitch change between two fits that counts as the phone still moving
const HEADING_UP_SENSOR_ACTIVE_MS = 350;
// The smallest turn worth repainting for: under half a pixel at the edge of a phone's map.
const COMPASS_REPAINT_DEG = 0.05;
// Rate (per second) the scale eases toward a non-urgent fit change while compass events
// are still arriving -- deliberately the same rate startCompassSmoothing() eases
// state.tiltBetaSmoothed at, so the zoom and the tilt change it is responding to arrive
// together instead of the zoom trailing or leading the perspective it is fitting.
const HEADING_UP_SCALE_EASE_RATE = 8;
// Ceiling a single ease step may integrate, matching the compass smoothing loop's own dt
// clamp: an ordinary frame (even a slow one -- see HEADING_UP_SCALE_EASE_STALE_MS below)
// still advances the ease, just by no more than this much, rather than lurching forward
// by however long that one frame actually took.
const HEADING_UP_SCALE_EASE_MAX_DT = 0.05;
// Gap between ease frames past which the elapsed time is discarded outright (the clock
// restarts with no progress) instead of clamped and integrated. This has to sit well above
// any ordinary frame hitch -- heavy 3D redraws (a dense forest of pins/routes projected
// under tilt every frame) can occasionally run a few frames at well under 60fps, and
// clamping those to HEADING_UP_SCALE_EASE_MAX_DT is exactly the intended behaviour, not a
// bug. Below this threshold used to mean "reject the frame entirely", which is fine for one
// isolated slow frame but starves the ease completely -- permanently frozen at whatever
// scale the last *urgent* (off-screen) correction snapped to -- when frames stay in the
// 50ms-500ms range for a sustained stretch, e.g. while continuously re-tilting the phone
// (this file's own maxNearbyHeadingUpScale/maxScaleForHeadingUpPoints projectTilt math adds
// real per-frame work directly proportional to how fast tilt is changing). That read as "it
// dips zoomed-out mid-tilt and then just never comes back" -- correct immediate reaction to
// the dip, no way to recover from it. Only a gap this large -- a backgrounded tab, or a
// screen the ease genuinely did not run on for a while -- should be treated as stale and
// restart the clock instead of integrating a jump.
const HEADING_UP_SCALE_EASE_STALE_MS = 500;

// How far the fit the camera *wants* may drift from the scale actually on screen before
// the camera responds at all -- a hysteresis deadband, sized as a fraction of the current
// scale.
//
// The fit is re-solved on every compass frame against a live heading, a live GPS fix and a
// route whose head is the walker's current position, so the scale it asks for is never
// still: every step and every degree of heading noise moves it a little. Chasing that
// continuously is what made walking navigation read as the map breathing in and out. A
// 2% settle tolerance (HEADING_UP_SCALE_SETTLE_RATIO, which exists for a different job --
// absorbing sub-pixel noise between two otherwise identical fits) is nowhere near enough
// to cover it.
//
// 13% is comfortably wider than the wander a normal walking pace produces, and still well
// inside the room the fit leaves itself: with HEADING_UP_SCALE_BUFFER_RATIO holding the
// camera 4% tighter than the true fit, the worst a full band of drift can do is put the
// framed target about 8% past where a perfect fit would place it -- still inside
// headingUpFitMarginPx, which is 10% of the rect plus 12dp. Anything genuinely off-screen
// is eased back more stiffly (HEADING_UP_SCALE_SNAP_RATIO below) once past this band.
//
// Once the band is broken the ease runs to completion rather than stopping the moment it
// is back inside it -- otherwise the camera would glide a token amount, halt 13% short of
// the fit, and sit there re-triggering. state.headingUpScaleEasing is that latch; it
// clears when the ease converges, and wherever the fit is taken outright.
const HEADING_UP_SCALE_HOLD_RATIO = 0.13;

// Overshoot past which a zoom-out is eased urgently. Below it the target is merely encroaching
// on the fit margin; at or above it the target has genuinely left the framed area, so the spring
// is stiffened (HEADING_UP_SCALE_EASE_URGENT_RATE) rather than leaving it off-screen for long.
const HEADING_UP_SCALE_SNAP_RATIO = 1.25;
// Rate (per second) a zoom-*out* ease integrates at. Faster than HEADING_UP_SCALE_EASE_RATE
// because the two directions are not equally urgent: zooming out is recovering room the
// target is running out of, zooming in is only tightening a frame that is already correct.
// ~0.45s to converge against the zoom-in's ~1s.
const HEADING_UP_SCALE_EASE_OUT_RATE = 10;
// Stiffer still for a target that has left the framed area (HEADING_UP_SCALE_SNAP_RATIO): it is back in frame in under half a
// second, without a jump.
const HEADING_UP_SCALE_EASE_URGENT_RATE = 14;

// Same hysteresis as the scale fit above, applied to the balanced navigation anchor
// (balancedNavigationAnchorY/headingUpAnchorFraction) instead of the scale -- see
// resolveHeadingUpAnchorFraction. Both mirror the vertical anchor toward whichever side of the
// screen the destination/route actually needs, using the bearing (or ahead/behind split)
// relative to the *live, rotating* heading -- so simply turning on the spot, with neither
// the walker nor the destination moving an inch, swaps points between "ahead" and "behind"
// and slides the anchor -- and with it the user's own marker -- up and down the screen.
// Reported as the user's position bobbing while rotating, "even when it's not helping at
// all with navigation".
//
// Safe to hold inside a deadband exactly like the scale is: maxHeadingUpNavigationScale
// always re-solves the scale against whatever anchor is actually in use (it takes `focus`
// as an argument rather than recomputing it), so the destination never runs off-screen
// while the anchor itself sits still -- there is no separate "urgent" snap to add here, the
// existing scale fit already is one.
const HEADING_UP_ANCHOR_HOLD_RATIO = 0.12; // deadband, as a fraction of the focus rect's height
const HEADING_UP_ANCHOR_EASE_RATE = 4;
// The state each of the anchor's two held fractions lives in: down the map, and (selected navigation) across it.
const HEADING_UP_ANCHOR_DOWN = { value: "headingUpAnchorFractionSmoothed", targetFor: "headingUpAnchorTargetFor", easeAt: "headingUpAnchorEaseAt", easing: "headingUpAnchorEasing" };
const HEADING_UP_ANCHOR_ACROSS = { value: "headingUpAcrossFractionSmoothed", targetFor: "headingUpAcrossTargetFor", easeAt: "headingUpAcrossEaseAt", easing: "headingUpAcrossEasing" };

// Off the map a selected place is only focused (centred, north-up): no directions are
// offered there (canGuideToPlaces) and the map does not turn with the compass.
function selectedNavigationHeadingUpAvailable() {
  return Boolean(
    state.userLocation
    && !visitorOffMap()
    && selectedCompassTarget()
    && Number.isFinite(state.compassHeading)
  );
}

function selectedNavigationHeadingUpActive() {
  return state.userHeading == null && selectedNavigationHeadingUpAvailable();
}

// The point heading-up navigation pivots on and measures bearings from: the real fix, or the High
// Beach stand-in while the visitor is off the map, so the view is framed as if the visitor were there.
function navigationOriginPoint() {
  return visitorOffMap() ? highBeachStandIn().point : state.userLocation.point;
}

function nearbyHeadingUpAvailable() {
  return Boolean(
    state.userLocation
    && !nearbyTooFar()
    && !cameraHeldOffReader()
    && !selectedCompassTarget()
    && !radiusOffSurvey()
    // The forest-wide places map is north-up and flat whatever the phone does: it shows every town, not the reader's heading.
    && !state.townChoosing
    // A town frames the town alone, north-up: the reader's heading does not turn it (townFrameScope, as for the anchor below).
    && !townFrameScope()
    && Number.isFinite(state.compassHeading)
  );
}

function nearbyHeadingUpActive() {
  return state.userHeading == null && nearbyHeadingUpAvailable();
}

// Could this view actually follow phone heading when the reader gives up the manual north lock?
// A panned map intentionally keeps its own heading until recentered, and town/forest/survey views are framed north-up.
function headingUpAvailable() {
  return !state.freePan && !visitorOffMap() && (selectedNavigationHeadingUpAvailable() || nearbyHeadingUpAvailable());
}

function headingUpActive() {
  return selectedNavigationHeadingUpActive() || nearbyHeadingUpActive();
}

// Heading-agnostic counterpart to nearbyHeadingUpActive above: true as soon as we have a
// GPS fix and nothing is selected, even before any compass heading has arrived. Used to
// decide whether the map should be *anchored/fitted* on the user (scale + pan) in the
// nearby-overview case -- rotation to heading is a separate concern, still gated on an
// actual compass reading via headingUpActive() itself, and eases in on its own once one
// arrives (see the renderedNavigationHeading entry animation in prepareCanvasForDraw()).
// Letting the anchored fit establish its final scale/position as soon as location is
// known -- north-up, since currentNavigationMapRotationDegrees() stays 0 without a
// heading -- means there is nothing left to snap when the compass heading shows up
// moments (or, on a stationary phone that never gets a heading, indefinitely) later.
//
// Deliberately scoped to the nearby case only: the selected-navigation case keeps
// requiring selectedNavigationHeadingUpActive() (a real heading), because it already has
// its own consistent heading-gated fit used both at boot (ensureUserAndSelectionVisible)
// and on later GPS updates -- unlike nearby overview, which used to switch fit algorithms
// between the two. Widening this to the selected case would introduce that same
// inconsistency in reverse: boot would use one fit and a later GPS update would use
// another, before a heading ever arrived.
function cameraHeldOffReader() {
  return Boolean((walkScreen() && !state.selected.navTarget));
}

function nearbyNavigationAnchorActive() {
  // A walk (not navigated to a stop) holds the camera on itself: no fix, compass tick or drag release
  // eases it back to the walking-radius framing, so the map stays flat and north-up where the reader left it.
  if (cameraHeldOffReader()) return false;
  // A town frames the town alone: the reader is not the pivot or part of the fit, however far away they are.
  if (townFrameScope() || townsMapStillComing()) return false;
  return Boolean(state.userLocation && !selectedCompassTarget() && !communityFramesOwnMarksOnly() && !radiusOffSurvey() && !state.townChoosing && !nearbyTooFar());
}

// The Community screen is about what the user has marked, so for someone who is not at the forest the
// camera ignores where they are (it is nowhere near the map) and frames their own marks instead.
function communityFramesOwnMarksOnly() {
  return Boolean(state.selected && state.selected.type === "community" && hasRealLocation() && !state.userInMapArea);
}

function navigationAnchorActive() {
  return selectedNavigationHeadingUpActive() || nearbyNavigationAnchorActive();
}

// The world point the camera anchors at its focus point -- and therefore the point the
// scale fit measures from and the 3D tilt projection pivots on. Selected-destination
// navigation always anchors the real GPS fix (you have to walk there from where you
// actually are); the plain Nearby view anchors nearbyOrigin(), so a browse anchor moves the
// whole camera at once: framing, fit and perspective together.
//
// These three used to disagree the moment an anchor was set. The camera centred the anchor
// while the fit and the tilt pivot stayed on the GPS fix, so the walking-radius ring was
// measured as if it sat far off to one side (collapsing the zoom another step with every
// relocation) and, in 3D, was projected around a pivot that had itself moved off screen --
// the ring ended up drawn through a perspective solved for somewhere the camera was not
// looking. Any new consumer of "where is the camera" belongs here too rather than reaching
// for state.userLocation.point directly.
//
// The *basis* above (selected-navigation vs nearby) can itself flip between two calls -- a
// selection is made or cleared -- which switches this function from one of those sources to
// the other outright, with no slide of its own the way nearbyRenderOriginPoint() already gives
// a browse-anchor move. Left alone, the heading-up rotation and 3D tilt -- everything
// worldToScreen() projects around -- jump straight to the new basis on the very next frame,
// well before the selection's own camera ease even starts (it is still waiting on the inspector
// to settle): reported as "very jumpy" selecting an item while browsing a nearby area that is
// not nearby, since that is exactly when the two bases (the browsed anchor and the real GPS fix)
// sit furthest apart. state.cameraOriginTransition, started by startCameraOriginTransition()
// just before a caller flips the basis, smooths this the same way: this function eases the
// logical point in from wherever it was last actually drawn rather than returning it outright.
// useFinalBrowseState: see tiltRampedAnchor's comment -- skips both this function's own
// basis-switch ease (state.cameraOriginTransition) and nearbyRenderOriginPoint's browse-origin
// slide, returning the real destination point outright. Without it, the camera origin fed
// into an animate:true fit (nearbyPivotFitScale's originPoint, and this function's own
// userPoint in alignHeadingUpNavigationViewport) was wherever the slide happened to be at the
// instant the fit was solved -- not where it was headed -- which bent the fit (and the
// tx/ty built from it) around a point the camera was about to move away from.
function cameraOriginPoint(useFinalBrowseState = false) {
  const logical = selectedNavigationHeadingUpActive()
    ? navigationOriginPoint()
    : (useFinalBrowseState
      ? ((nearbyOrigin() && nearbyOrigin().point) || (state.userLocation ? state.userLocation.point : null))
      : (nearbyRenderOriginPoint() || (state.userLocation ? state.userLocation.point : null)));
  if (!logical) return logical;
  if (useFinalBrowseState) return logical;
  const transition = state.cameraOriginTransition;
  if (!transition) return logical;
  // The slide belongs to the camera move of the selection that started it, and the two must run on one
  // clock. While that move is still to start (waiting on the inspector or the outgoing pin fade, or
  // tweening but not yet on its first frame) the origin stays where it was drawn, so a starved page
  // cannot paint the selected place swung off the canvas by a slide the camera has not joined yet.
  // The first camera frame then starts the slide on the tween's own clock.
  const cameraYetToStart = state.selectionTransition.viewportPending
    || (state.viewportAnimationTo != null && state.viewportAnimationStartTime == null);
  if (cameraYetToStart && state.selected) {
    transition.startedAt = performance.now();
    transition.held = true;
  } else if (transition.held) {
    transition.held = false;
    transition.startedAt = state.viewportAnimationStartTime != null ? state.viewportAnimationStartTime : performance.now();
  }
  // A draw can land between two tween ticks (the next tick is queued behind it), and on a starved page
  // those are far apart: read the slide at the tick's own instant so the origin and the viewport drawn
  // with it agree.
  const slideNow = state.viewportAnimationStartTime != null && _viewportTweenClock != null
    ? _viewportTweenClock : performance.now();
  const progress = clamp((slideNow - transition.startedAt) / transition.durationMs, 0, 1);
  if (progress >= 1) {
    state.cameraOriginTransition = null;
    return logical;
  }
  // Same cubic ease-in-out moveCamera and nearbyRenderOriginPoint use, so this reads as
  // the same family of motion as every other camera move in the app.
  const eased = progress < 0.5
    ? 4 * progress * progress * progress
    : 1 - Math.pow(-2 * progress + 2, 3) / 2;
  return {
    x: transition.fromX + (logical.x - transition.fromX) * eased,
    y: transition.fromY + (logical.y - transition.fromY) * eased,
  };
}

// Captures cameraOriginPoint()'s current pivot and schedules a slide from it, for a caller
// that is about to flip the basis above -- making a selection, or clearing one -- partway
// through its own body. Call this before state.selected changes (and before any other state
// that feeds selectedNavigationHeadingUpActive()/nearbyOrigin() does), mirroring how
// startNearbyOriginTransition is called before state.nearbyAnchor changes.
// `picked`: what is about to be selected, where that is known already.
function startCameraOriginTransition(picked = null) {
  if (state.searchScreenOpen && typeof rememberSearchResultsView === "function") rememberSearchResultsView();
  // Keep a render-only snapshot of the set that is leaving. Hit testing still switches to the
  // destination lookup immediately, but the old pins can now fade out in order instead of
  // disappearing as one opaque slab and leaving a blank map under the camera move.
  // Not when no pins are on screen (a pause with nothing held, or a fade at 0): the exit paint
  // would bring a set the user could not see into view for a moment. Pins held through a pause, or
  // fading in, exit in order, starting from their current opacity.
  const currentOpacity = typeof mapPinFadeOpacity === "function" ? mapPinFadeOpacity() : 1;
  const pinsHidden = (typeof markerGroupingPaused === "function" && markerGroupingPaused() && !mapPinsHeld())
    || currentOpacity < PIN_ALPHA_VISIBLE_MIN;
  // A pick from an expanded group leaves outgoingIconLookup null (the !state.selectionCluster guard below), so
  // there is no outgoing set to fade and nothing for the camera move to wait for. Read raw, not through selectionClusterGroup(): the
  // pick sets the record just before state.selected changes, so the validated reader cannot see it yet.
  // Nor do the pins of the raised 3D town leave on the 2D map: they go with it (js/places-map.js). Nor does anything
  // leave a 2D map that the 3D one is over before and after: a place on a raised town, or Back from the town to the forest.
  state.selectionTransition.outgoingIconLookup = !hasRealSelection() && !pinsHidden
    && !state.selectionCluster && !(typeof placesMapPinned === "function" && (placesMapPinned() || placesMapStays(picked)))
    && typeof activeIconLookup === "function"
    ? activeIconLookup()
    : null;
  state.selectionTransition.outgoingHeldPins = typeof markerGroupingPaused === "function" && markerGroupingPaused()
    ? heldPinsSnapshot()
    : null;
  state.selectionTransition.outgoingStartOpacity = currentOpacity;
  // Every way into a selection passes here before anything is fitted. A free-panned map is released
  // only now, after the pins it was showing were captured as the outgoing set (so they fade out in
  // order); the fit that follows is solved at the live heading and the held heading eases to it.
  endFreePan({ durationMs: NEARBY_ORIGIN_TRANSITION_MS });
  const fromPoint = cameraOriginPoint();
  // A selection owns the camera from this frame onward. If a Nearby anchor move is still in
  // flight, leaving its transition alive lets prepareCanvasForDraw run an old Nearby refit over
  // the new selection animation, which is an intermittent blank/snap depending on tap timing.
  state.nearbyOriginTransition = null;
  _pausingNearbySlide = null;
  _nearbyRenderOriginCache = undefined;
  if (!fromPoint) {
    state.cameraOriginTransition = null;
    return;
  }
  state.cameraOriginTransition = {
    fromX: fromPoint.x,
    fromY: fromPoint.y,
    startedAt: performance.now(),
    durationMs: NEARBY_ORIGIN_TRANSITION_MS,
  };
}

// Where the Nearby view's origin is *drawn* this frame, which is not always where it
// logically is. Moving the browse anchor slides this from the old origin to the new one over
// NEARBY_ORIGIN_TRANSITION_MS while the camera keeps it pinned at the focus point, so the
// walking-radius circle sits still on screen and the map slides underneath it.
//
// Animating the camera instead -- the obvious way round -- looks wrong: the origin changes
// on the first frame, so the circle snaps to wherever the user tapped and is then dragged
// back to the centre as the camera catches up. The circle is the thing the view is about; it
// is the map that should move.
//
// Only rendering follows this. nearbyOrigin() itself jumps straight to the new anchor, so
// the nearby list, the highlighted set and hit testing all describe the destination
// immediately rather than being recomputed against an interpolated point every frame.
function nearbyRenderOriginPoint() {
  if (_nearbyRenderOriginCache !== undefined && _nearbyRenderOriginCacheAnchor === state.nearbyAnchor) {
    return _nearbyRenderOriginCache;
  }
  _nearbyRenderOriginCacheAnchor = state.nearbyAnchor;
  _nearbyRenderOriginCache = computeNearbyRenderOriginPoint();
  return _nearbyRenderOriginCache;
}

// The origin as it stands against the camera right now, bypassing the per-frame freeze. A camera tick
// moves the viewport (and the wide-shot tween's progress) before the next draw clears the freeze, so for
// a caller that re-targets between the two the frozen value is a tick behind the viewport it would be
// paired with.
function nearbyRenderOriginPointNow() {
  _nearbyRenderOriginCache = undefined;
  return nearbyRenderOriginPoint();
}

// Frozen for the duration of a frame (cleared wherever _tiltProjectionCache is). Without
// that, everything reading it during one draw reads a *different* interpolated point: the
// camera is solved from the origin as it was at the top of the frame, and by the time the
// circle itself is drawn -- a whole map draw later, which on a dense frame is tens of
// milliseconds -- the origin has moved on, so the circle lands slightly off the focus it was
// supposed to be pinned to. That is a visible wobble on exactly the motion this exists to
// make smooth.
function computeNearbyRenderOriginPoint() {
  const origin = typeof nearbyOrigin === "function" ? nearbyOrigin() : null;
  if (!origin || !origin.point) return null;
  const transition = state.nearbyOriginTransition;
  if (!transition) return origin.point;
  // Same cubic ease-in-out moveCamera uses, so a slide feels like every other camera
  // move in the app rather than like a second, differently-tuned animation system.
  const eased = nearbyOriginSlideProgress(transition);
  if (eased == null || eased >= 1) return origin.point;
  return {
    x: transition.fromX + (origin.point.x - transition.fromX) * eased,
    y: transition.fromY + (origin.point.y - transition.fromY) * eased,
  };
}

// Starts the slide from wherever the origin is currently *drawn* -- not from the old logical
// origin -- so relocating again mid-slide continues from what is on screen instead of
// jumping back to where the last slide began.
function startNearbyOriginTransition(fromPoint, fromPivot) {
  // The frame freeze above would otherwise hand the camera the pre-move origin for the rest
  // of this frame -- including the align refreshNearbyRadiusView runs immediately after.
  _nearbyRenderOriginCache = undefined;
  if (!fromPoint) return;
  state.nearbyOriginTransition = {
    fromX: fromPoint.x,
    fromY: fromPoint.y,
    // Whether the view was *already* browsing when this slide started, so tiltRampedAnchor
    // can tell entering/leaving a browsed spot (where the 3D pivot moves) from hopping
    // between two browsed spots (where it does not).
    fromBrowsing: Boolean(state.nearbyAnchor),
    // The 3D pivot anchor fraction as last drawn, when a caller re-targets mid-move (tiltRampedAnchor
    // then continues from it rather than from the settled value for fromBrowsing).
    fromPivot: Number.isFinite(fromPivot) ? fromPivot : null,
    // The zoom the slide starts from. The slide moves the map under a still ring, so a move that also
    // needs a different zoom (Back from a zoomed-in place to the browse view) would otherwise get its
    // new scale in one step on the first frame. alignHeadingUpNavigationViewport eases from this to the
    // final scale across the slide. Cleared if a real camera tween takes over (moveCamera).
    fromScale: state.viewport.scale,
    startedAt: performance.now(),
    durationMs: NEARBY_ORIGIN_TRANSITION_MS,
    // Whether this slide pauses marker grouping (see markerGroupingPaused, js/nav.js). The selection
    // transition holds the markers itself while it holds the map.
    groupingPaused: false,
  };
  if (!state.selectionTransition.mapHeld && typeof beginMarkerPause === "function") {
    state.nearbyOriginTransition.groupingPaused = true;
    _pausingNearbySlide = state.nearbyOriginTransition;
    beginMarkerPause("originSlide");
  }
}

// The slide's pause is judged by the slide itself while its object is alive and running, and after
// that by any camera tween still flying: prepareCanvasForDraw drops state.nearbyOriginTransition once a
// tween runs, except while the wide shot's first leg is flying (wideLegSlideFlying), which keeps it so
// the origin travels with the camera. Any other tween overlapping a slide would otherwise end its pause
// on about the second frame, and a pure-pan tween would then swap the fresh set in mid-flight. The pause
// ends when the last leg lands. A slide replaced or cleared by anything else (a selection) no longer holds it.
//
// Intentionally not cleared when a pause ends: it only identifies which slide the pause belongs to, and
// every check is guarded by the pause source being live. A stale value is harmless and is replaced by
// the next slide.
//
// After the slide's own time has run out only a tween that belongs to its compound transition keeps the
// hold (_tweenOwnedBySlide, set in moveCamera); an unrelated tween that starts later does not.
let _pausingNearbySlide = null;
let _tweenOwnedBySlide = false;
let _slideLegLanding = false;
function nearbyOriginSlideHoldsPause() {
  if (!_pausingNearbySlide) return false;
  if (state.nearbyOriginTransition === _pausingNearbySlide && nearbyOriginTransitionActive()) return true;
  if (state.nearbyOriginTransition && state.nearbyOriginTransition !== _pausingNearbySlide) return false;
  return state.viewportAnimationTo != null && _tweenOwnedBySlide;
}

// Eased 0-1 progress of the in-flight browse-origin slide, or null when none is running.
// Shares moveCamera's cubic ease-in-out, so anything blended across a slide moves in
// step with the slide itself.
function nearbyOriginTransitionEasedProgress() {
  const transition = state.nearbyOriginTransition;
  if (!transition) return null;
  return nearbyOriginSlideProgress(transition);
}

// A slide whose wide-shot first leg is flying (transition.wideLegTween) is paced by that tween, so the
// camera origin crosses from the old place to the group exactly as the camera pulls out; otherwise by
// its own clock. Null once it has run out.
function wideLegSlideFlying(transition) {
  return Boolean(transition.wideLegTween) && state.viewportAnimationTo === transition.wideLegTween;
}

function nearbyOriginSlideProgress(transition) {
  if (transition.wideLegTween) return wideLegSlideFlying(transition) ? _viewportTweenEased : null;
  const progress = clamp((performance.now() - transition.startedAt) / transition.durationMs, 0, 1);
  if (progress >= 1) return null;
  return progress < 0.5
    ? 4 * progress * progress * progress
    : 1 - Math.pow(-2 * progress + 2, 3) / 2;
}

// True while the browse-origin slide still has frames to drive. The transition object only lives for
// the slide itself: the old pins leave and the fresh set arrives through the shared pin fade
// (markerGroupingPaused, js/nav.js), so nothing is left to fade once the slide has landed and the
// last frame's align (prepareCanvasForDraw) already snaps the camera onto the final origin.
// Not while a camera tween is also flying: it owns the camera then.
function nearbyRevealInProgress() {
  const transition = state.nearbyOriginTransition;
  if (!transition) return false;
  if (state.selectionTransition.mapHeld) return false;
  if (state.viewportAnimationTo != null) return false;
  return nearbyOriginTransitionActive();
}

// A selection is a deliberate handoff: remove the Nearby set from drawing and hit testing, let a
// render-only copy leave in a short ordered fade, then reveal only the destination. Keeping the
// old Nearby lookup during the camera move made every other landmark/cow appear at markerOpacityFor()'s
// filter dim (0.5), while trees, paths and water stayed fully opaque.
function selectionDestinationOpacity(now = performance.now()) {
  const transition = state.selectionTransition;
  if (!hasRealSelection() || !transition.mapHeld || transition.startedAt == null || prefersReducedMotion()) return 1;
  const progress = clamp(
    (now - transition.startedAt - SELECTION_MARKER_REVEAL_DELAY_MS) / SELECTION_MARKER_REVEAL_MS,
    0,
    1,
  );
  return progress * progress * (3 - 2 * progress);
}

function selectionDestinationRevealInProgress(now = performance.now()) {
  const transition = state.selectionTransition;
  if (!hasRealSelection() || !transition.mapHeld || transition.startedAt == null || prefersReducedMotion()) return false;
  return now - transition.startedAt < SELECTION_MARKER_REVEAL_DELAY_MS + SELECTION_MARKER_REVEAL_MS;
}

function selectionOutgoingMarkerOpacity(index = 0, now = performance.now()) {
  const transition = state.selectionTransition;
  if (!hasRealSelection() || !transition.mapHeld || transition.startedAt == null || prefersReducedMotion()) return 0;
  const delay = Math.min(index * SELECTION_MARKER_EXIT_STAGGER_MS, SELECTION_MARKER_EXIT_MAX_STAGGER_MS);
  const progress = clamp((now - transition.startedAt - delay) / SELECTION_MARKER_EXIT_MS, 0, 1);
  const eased = progress * progress * (3 - 2 * progress);
  return 1 - eased;
}

function selectionOutgoingRevealInProgress(now = performance.now()) {
  const transition = state.selectionTransition;
  if (!hasRealSelection() || !transition.mapHeld || transition.startedAt == null || prefersReducedMotion()) return false;
  return now - transition.startedAt < SELECTION_MARKER_EXIT_MS + SELECTION_MARKER_EXIT_MAX_STAGGER_MS;
}

function selectionOutgoingRevealDurationMs() {
  const transition = state.selectionTransition;
  if (!transition.outgoingIconLookup || prefersReducedMotion()) return 0;
  return SELECTION_MARKER_EXIT_MS + SELECTION_MARKER_EXIT_MAX_STAGGER_MS;
}

function nearbyOriginTransitionActive() {
  const transition = state.nearbyOriginTransition;
  if (!transition) return false;
  return performance.now() - transition.startedAt < transition.durationMs;
}

// The nearby pivot's vertical anchor fraction for one *end* of a browse-origin slide, rather
// than for the blend currently on screen: the centred browse pivot when that end is browsing
// a spot, the tilt-ramped forward pivot when it is you. Named separately from
// tiltRampedAnchor because maxNearbyHeadingUpScale needs each end's own value to solve that
// end's fit -- see the pivot-crossing blend there.
function nearbyPivotAnchorFraction(browsing) {
  if (browsing) return HEADING_UP_ANCHOR_NEARBY;
  const t = tiltAnchorFraction();
  return HEADING_UP_ANCHOR_NEARBY + (HEADING_UP_ANCHOR_NEARBY_TILT - HEADING_UP_ANCHOR_NEARBY) * t;
}

function headingUpAnchorFraction(isSelected, useFinalBrowseState = false) {
  const aheadAnchor = tiltRampedAnchor(isSelected, useFinalBrowseState);
  if (!isSelected) return aheadAnchor;
  const offset = selectedNavigationTargetBearingOffsetRadians();
  if (offset == null) return aheadAnchor;
  const weight = clamp(selectedNavigationTargetDistanceMetres() / HEADING_UP_MIRROR_FULL_DISTANCE_METRES, 0, 1);
  const factor = 1 + (Math.cos(offset) - 1) * weight;
  return Math.max(HEADING_UP_MIRRORED_ANCHOR_FLOOR, 0.5 + (aheadAnchor - 0.5) * factor);
}

// Metres from the navigation origin to the averaged selected-target point: the same vector
// selectedNavigationTargetBearingOffsetRadians resolves the bearing of, so the mirroring weight
// and the bearing it weights always describe the same vector (a short vector means an unreliable
// bearing). For a straight line to a destination the user is one of the averaged points, so this is
// half the distance to the destination.
function selectedNavigationTargetDistanceMetres() {
  if (!state.userLocation) return 0;
  const points = selectedNavigationTargetPoints();
  if (!points.length) return 0;
  let sumX = 0;
  let sumY = 0;
  for (const point of points) {
    sumX += point.x;
    sumY += point.y;
  }
  const target = unprojectPoint({ x: sumX / points.length, y: sumY / points.length });
  const origin = unprojectPoint(navigationOriginPoint());
  return distanceMetres(origin.latitude, origin.longitude, target.latitude, target.longitude);
}

// Signed-magnitude offset (radians) of the selected navigation target's bearing from
// "straight ahead" in the current heading-up rotated frame: 0 = dead ahead, ±π/2 =
// directly to a side, π = dead behind. Reuses the exact rotation
// (currentNavigationMapRotationDegrees()) and rotated-axis convention already used by
// maxScaleForHeadingUpPoints/tiltRotatedHeadingOffset, just resolved to a full angle
// instead of a single signed ahead/behind axis distance, since headingUpAnchorFraction
// needs the whole ahead/behind/side picture. Averages every target point (so a route
// with points on both sides of "ahead" still resolves to one sensible bearing) and
// returns null when there's nothing to adapt toward, so callers fall back cleanly to
// the fixed ahead-favouring anchor.
function selectedNavigationTargetBearingOffsetRadians() {
  if (!state.userLocation) return null;
  const points = selectedNavigationTargetPoints();
  if (!points.length) return null;
  let sumX = 0;
  let sumY = 0;
  for (const point of points) {
    sumX += point.x;
    sumY += point.y;
  }
  const origin = navigationOriginPoint();
  const dx = sumX / points.length - origin.x;
  const dy = sumY / points.length - origin.y;
  if (dx === 0 && dy === 0) return null;
  const radians = toRadians(currentNavigationMapRotationDegrees());
  const rotatedX = dx * Math.cos(radians) - dy * Math.sin(radians);
  const rotatedY = dx * Math.sin(radians) + dy * Math.cos(radians); // same sign convention as tiltRotatedHeadingOffset
  return Math.atan2(rotatedX, -rotatedY);
}

function navigationMapRotationDegrees() {
  if (state.userHeading != null) return -state.userHeading;
  // Easing back to north-up after the heading was lost: the map is still drawn at the heading it had.
  if (headingUpEasingOut()) return -normalizeDegrees(state.renderedNavigationHeading);
  if (!headingUpActive()) return 0;
  const heading = Number.isFinite(state.renderedNavigationHeading)
    ? state.renderedNavigationHeading
    : state.compassHeading;
  return -normalizeDegrees(heading);
}

function currentNavigationMapRotationDegrees() {
  if (state.userHeading != null) return -state.userHeading;
  // Easing back to north-up after the heading was lost: the rotation is the drawn one, not the (gone) live one.
  if (headingUpEasingOut() && !state.freePan) return navigationMapRotationDegrees();
  if (!headingUpActive()) return 0;
  // A free-panned map keeps the heading it was explored at, so the compass cannot swing it round the origin.
  if (state.freePan && Number.isFinite(state.freePanHeading)) return -state.freePanHeading;
  return -normalizeDegrees(state.compassHeading);
}

function selectionCameraTransitionActive() {
  const selectedNavigationBasisTransition = Boolean(
    state.cameraOriginTransition
    && state.selected?.item
    && typeof selectedCompassTarget === "function"
    && selectedCompassTarget(),
  );
  return state.selectionTransition.viewportPending
    || state.viewportAnimationTo != null
    || selectedNavigationBasisTransition;
}

// Takes the rect the caller already measured. Previously this measured its own, which meant
// the anchor position and the scale fit in alignHeadingUpNavigationViewport came from two
// independent bestVisibleCanvasRect() calls -- fine while they always agreed, but they stop
// agreeing the moment a caller measures with assumeInspectorOpen, leaving the map scaled for
// the open inspector but anchored for the closed one.
// The inset maxScaleForHeadingUpPoints fits inside. Shared with navigationFocusPoint so the
// anchor and the fit agree on where the usable band actually is -- an anchor placed outside
// it leaves one side no room at all and collapses the fit (see balancedNavigationAnchorY).
function headingUpFitMarginPx(focusRect) {
  // Keep a useful edge cushion without making the ordinary Nearby radius occupy only a
  // little over half of the usable width on a portrait phone. The ring is circular and its
  // camera is centred, so the larger 10% margin used by the old heading-up fit was needlessly
  // conservative here; the 12dp floor still protects rotated content from touching the edge.
  return Math.min(focusRect.width, focusRect.height) * 0.06 + 12 * pixelRatio();
}

// The selected destination's pin stands this far above its point (its artwork at full size, drawMapPinShape in
// js/renderer.js), plus a little air.
const SELECTED_PIN_TOP_ROOM_CSS_PX = 58;
const SELECTED_PIN_HEIGHT_CSS_PX = 50;
// Keep at least the six CSS pixels of clearance required for the settled selected pin.
const SELECTED_PIN_MIN_CLEARANCE_CSS_PX = 6;
// And the room beside its point: half the head's width (26px at full size) and the same little air. The plain margin
// comes from the map's short side and is barely half a pin above the open sheet.
const SELECTED_PIN_SIDE_ROOM_CSS_PX = 34;

// The room a selected place's fit leaves at each side of its points.
function selectedFitSideRoomPx(focusRect) {
  return Math.max(headingUpFitMarginPx(focusRect), SELECTED_PIN_SIDE_ROOM_CSS_PX * pixelRatio());
}

// The room a selected place's fit leaves above its points: the pin's height, below whatever of the status bar and notch
// reaches into the map (aheadSafeTopPx, js/nearby-ahead.js). A short strip of map gives up no more than a quarter.
function selectedFitTopRoomPx(focusRect) {
  const dpr = pixelRatio();
  const safeTop = typeof aheadSafeTopPx === "function" ? aheadSafeTopPx() : 0;
  const covered = Math.max(0, safeTop * dpr - focusRect.y);
  const pin = Math.min(SELECTED_PIN_TOP_ROOM_CSS_PX * dpr, Math.max(0, focusRect.height - covered) / 4);
  return covered + Math.max(headingUpFitMarginPx(focusRect), pin);
}

// The points a selected place's view is framed around: the one list the walker's place beside the walk, its cut-off check
// and the scale fit all read, so none of them reserves room the others do not. The routing graph is lazy: until it is
// ready the walk is the straight line, while the eventual route can detour well outside it, so the corners of that line's
// box, grown by the flat fit's own slack (ensureUserAndSelectionVisible), stand in for it.
function selectedFitPoints() {
  const points = selectedNavigationTargetPoints();
  if (state.routingGraphReady || points.length < 2) return points;
  const bounds = points.reduce((next, point) => expandBounds(next, point),
    { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity });
  const centreX = (bounds.minX + bounds.maxX) / 2;
  const centreY = (bounds.minY + bounds.maxY) / 2;
  const halfWidth = ((bounds.maxX - bounds.minX) / 2) * ROUTE_UNKNOWN_FIT_SLACK;
  const halfHeight = ((bounds.maxY - bounds.minY) / 2) * ROUTE_UNKNOWN_FIT_SLACK;
  return [-1, 1].flatMap((x) => [-1, 1].map((y) => ({ x: centreX + x * halfWidth, y: centreY + y * halfHeight })));
}

// The walker and the walk to the selected place as offsets from the walker, turned as the map is (world units; negative
// y is ahead).
function selectedWalkOffsets() {
  const origin = navigationOriginPoint();
  const radians = toRadians(currentNavigationMapRotationDegrees());
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const offsets = [{ x: 0, y: 0 }];
  for (const point of selectedFitPoints()) {
    if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) continue;
    const dx = point.x - origin.x;
    const dy = point.y - origin.y;
    offsets.push({ x: dx * cos - dy * sin, y: dx * sin + dy * cos });
  }
  return offsets;
}

// How far the walk reaches left, right, up and down of the walker on screen at `scale`, tilt included.
function projectedWalkExtent(offsets, scale, tilt) {
  const extent = { minX: 0, maxX: 0, minY: 0, maxY: 0 };
  for (const offset of offsets) {
    // The same arithmetic as headingUpFitTiltCamera describes; floored for a point at or behind the camera.
    const depth = tilt ? 1 / Math.max(0.05, 1 - offset.y * scale * tilt.k) : 1;
    const x = offset.x * scale * depth;
    const y = offset.y * scale * depth * (tilt ? tilt.tiltCos : 1);
    extent.minX = Math.min(extent.minX, x);
    extent.maxX = Math.max(extent.maxX, x);
    extent.minY = Math.min(extent.minY, y);
    extent.maxY = Math.max(extent.maxY, y);
  }
  return extent;
}

// Where across the map the walker goes while following a walk to a selected place: wherever puts the walker and the whole
// walk, taken together, in the middle, at the largest scale the walk fits. Pinned to the middle themselves, a walk going
// mostly to one side used half the width. It follows the heading continuously, so turning never flips it.
function balancedNavigationAnchorX(focusRect, anchorY) {
  const centre = focusRect.x + focusRect.width / 2;
  if (!state.userLocation) return centre;
  const offsets = selectedWalkOffsets();
  const frame = headingUpFitFrame({ x: centre, y: anchorY }, focusRect, {
    projectTilt: true, excludeBehindDuringTilt: false, topRoomPx: selectedFitTopRoomPx(focusRect),
    sideRoomPx: selectedFitSideRoomPx(focusRect),
  });
  const room = frame.right - frame.left;
  // The largest scale the walk's height allows, then no wider than the room.
  let scale = minSelectionFitScale(focusRect, state.userLocation.latitude);
  for (const offset of offsets) scale = Math.min(scale, headingUpOffsetMaxScale(frame, 0, offset.y));
  if (!(room > 0) || !(scale > 0) || !Number.isFinite(scale)) return centre;
  const tilt = headingUpFitTiltCamera();
  const width = (s) => { const e = projectedWalkExtent(offsets, s, tilt); return e.maxX - e.minX; };
  if (width(scale) > room) {
    let lo = 0;
    for (let i = 0; i < 24; i += 1) {
      const mid = (lo + scale) / 2;
      if (width(mid) > room) scale = mid; else lo = mid;
    }
    scale = lo;
  }
  const extent = projectedWalkExtent(offsets, scale, tilt);
  return (frame.left + frame.right) / 2 - (extent.minX + extent.maxX) / 2;
}

// Whether the walk drawn at `scale`, with the walker held at `x` or `y` (give one), would be cut off: at the edges the pin
// would cross, a little inside the fit's own margin.
function selectedWalkCutOffAt({ x, y }, scale, focusRect) {
  if (!state.userLocation || !(scale > 0)) return false;
  const margin = headingUpFitMarginPx(focusRect);
  const extent = projectedWalkExtent(selectedWalkOffsets(), scale, headingUpFitTiltCamera());
  if (x != null) {
    const side = selectedFitSideRoomPx(focusRect) * 0.95;
    return x + extent.minX < focusRect.x + side || x + extent.maxX > focusRect.x + focusRect.width - side;
  }
  // Release a held vertical anchor before it uses up the safety clearance above the pin.
  // The fitted anchor has 8px of air; spending all 8 on the hold left a settled pin 5px below the notch.
  const head = selectedFitTopRoomPx(focusRect)
    - (SELECTED_PIN_TOP_ROOM_CSS_PX - SELECTED_PIN_HEIGHT_CSS_PX - SELECTED_PIN_MIN_CLEARANCE_CSS_PX) * pixelRatio();
  return y + extent.minY < focusRect.y + head || y + extent.maxY > focusRect.y + focusRect.height - margin / 2;
}

// Where to put the user when the points being fitted lie on BOTH sides of "ahead".
//
// headingUpAnchorFraction picks the anchor from the target's average bearing alone, which is
// right when everything is on one side: a destination behind you mirrors the anchor toward
// the top so there is room behind. But once the fit includes the whole route
// (selectedNavigationTargetPoints) a walk routinely has points ahead AND behind, and an
// anchor mirrored hard to one edge leaves the other side less than the fit's own margin --
// so maxScaleForHeadingUpPoints divides by a near-zero (or negative) gap and the scale
// collapses. Measured at full tilt with a behind destination and a route looping ahead: the
// anchor landed at 0.146 while the margin alone is ~0.13 of the rect, and the fit came out
// ~25x more zoomed out than the destination needed.
//
// With extents on both sides, the scale-maximising anchor is the one that splits the usable
// band in proportion to them: room above / room below = ahead extent / behind extent. That
// is returned here; single-sided fits keep the bearing anchor untouched.
function balancedNavigationAnchorY(focusRect, anchorFraction) {
  const anchoredY = focusRect.y + focusRect.height * anchorFraction;
  if (!state.userLocation) return anchoredY;
  const points = selectedNavigationTargetPoints();
  // Exactly two points is selectedRoutePoints' crow-flies fallback -- the walker and the
  // destination, nothing in between (no routing graph yet, or no walkable route found).
  // One of those two IS the pivot this measures from, so there is no shape to balance and
  // headingUpAnchorFraction's bearing-mirrored anchor is the whole answer. Only a real
  // routed line, with junctions of its own, has an ahead/behind split worth taking.
  if (points.length < 3) return anchoredY;

  const origin = navigationOriginPoint();
  const radians = toRadians(currentNavigationMapRotationDegrees());
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  let ahead = 0;
  let behind = 0;
  let left = 0;
  let right = 0;
  for (const point of points) {
    if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) continue;
    const dx = point.x - origin.x;
    const dy = point.y - origin.y;
    const rotatedX = dx * cos - dy * sin;
    const rotatedY = dx * sin + dy * cos;
    if (rotatedY < 0) ahead = Math.max(ahead, -rotatedY);
    else behind = Math.max(behind, rotatedY);
    left = Math.max(left, -rotatedX);
    right = Math.max(right, rotatedX);
  }
  const across = left + right;
  // No "is there anything on both sides?" guard. There used to be one -- `ahead <= 0 ||
  // behind <= 0` fell back to `anchoredY` -- and it was a cliff, because the two formulas
  // are nowhere near each other at the boundary while the thing deciding between them is a
  // single vertex.
  //
  // Walking a route that runs behind you, the last junction you have not yet reached sits a
  // few metres ahead and is the only thing on that side. It contributes essentially nothing
  // to the split, so the balanced branch returns almost exactly `top`. Walk past it -- or
  // let a 20m route re-solve (SELECTED_ROUTE_RECOMPUTE_MIN_METRES) drop it -- and the guard
  // fired instead and the anchor stepped straight to `anchoredY`. Measured in the browser
  // with the heading held still so nothing else could move the camera: 138px of anchor in
  // one frame, reframing the map by 97px and snapping the zoom 23%. That is the "lots of
  // reframing" half of the jarring-zoom report.
  //
  // Letting the split run all the way to the ends of its own range removes the step without
  // a threshold to tune, because the limits ARE the right answers: with nothing ahead it
  // gives `top`, the walker at the top of the rect with the whole route below -- which is
  // both continuous with the almost-nothing-ahead case and a tighter fit than `anchoredY`
  // was (measured on the route fixture at beta 20, the route fills 0.75+ of the binding axis
  // this way against 0.61 falling back). With nothing behind it gives the bottom of the
  // rect, everything above, which is the same statement mirrored.
  //
  // The collapse the doc comment above describes is still avoided: every value this can
  // return lies inside [top, top + usable], which is the rect inset by the fit's own margin
  // on both sides, so maxScaleForHeadingUpPoints always has real room to divide by.
  const span = ahead + behind;
  if (!(span > 0)) return anchoredY;

  const margin = headingUpFitMarginPx(focusRect);
  const topRoom = selectedFitTopRoomPx(focusRect);
  const top = focusRect.y + topRoom;
  const usable = focusRect.height - topRoom - margin;
  if (!(usable > 0)) return anchoredY;

  // Reaching all the way to the ends of [top, top + usable] is only the right answer when
  // ahead/behind is actually what ends up constraining the eventual zoom. For a route that is
  // short and narrow side-to-side (a nearby shop or cafe a few streets over, say), the left/
  // right extent is routinely the tighter constraint instead -- maxScaleForHeadingUpPoints
  // zooms no further than that already allows, so the ahead/behind span never uses anywhere
  // near the full room this split just reserved for it. The anchor still sat at the extreme,
  // so the (small, now-zoomed-out) route rendered in a compressed cluster stranded near one
  // edge with the rest of the available area empty -- reported from the field as a selected
  // destination landing "too high up on the screen" with the walker and the destination both
  // far from the inspector sheet below them. Measured on a real 335 m routed destination: as
  // little as 11% of the reserved ahead/behind room actually used, across roughly half of all
  // possible compass headings.
  //
  // usableWidth mirrors `usable` for the horizontal axis, and the walk's whole width has it (balancedNavigationAnchorX
  // puts the walker wherever that needs). The width's own scale candidate is therefore usableWidth / across; at that
  // scale, span would occupy `span * usableWidth / across` px of the `usable` vertical
  // band. fillRatio is that fraction, clamped to the [0, 1] a long/wide route (across big
  // relative to span, or span itself the binding axis) already satisfies -- for that case
  // this is a no-op and the split reaches the full extreme exactly as before (the behaviour
  // the doc comment above was measured against). Below 1, blend the split toward the centre
  // by the same fraction: proportionally less reason to favour either end the less of the
  // reserved room the route actually needs.
  const usableWidth = focusRect.width - margin * 2;
  const fillRatio = across > 0 && usableWidth > 0
    ? clamp((span * usableWidth) / (across * usable), 0, 1)
    : 1;
  const aheadRatio = 0.5 + (ahead / span - 0.5) * fillRatio;
  const balancedY = top + usable * aheadRatio;

  // The split above is proportional in flat distance, which is only right while the view is
  // flat. Under tilt the camera compresses what is ahead and magnifies what is behind, so a
  // route that runs a long way ahead but doubles back a few metres behind the walker (the
  // spur a start snapped onto the nearest path node leaves) is handed a sliver of room
  // below the user, and that sliver caps the whole fit: measured on the route fixture at
  // beta 45 it is under 2px, and the route filled 0.73 of its binding axis instead of 0.95.
  // Reserve what the behind extent will actually project to at the largest scale the other
  // axes allow, so it is never the axis that binds. Capped at half the band, so a route that
  // really does run far behind still keeps the split above.
  const tilt = headingUpFitTiltCamera();
  if (tilt && behind > 0) {
    const widthScale = across > 0 && usableWidth > 0 ? usableWidth / across : Infinity;
    // Room below the walker (r) and above (usable - r) each cap the scale: behind projects to
    // r = s*behind*cos/(1 - s*behind*k), ahead to usable - r = s*ahead*(cos - (usable - r)*k).
    // Solve for the r at which both allow the same scale (bisection: more room behind raises the
    // behind cap and lowers the ahead cap), so neither axis binds before the other.
    const behindCap = (r) => r / (behind * (tilt.tiltCos + r * tilt.k));
    const aheadCap = (r) => {
      const up = usable - r;
      const denom = ahead * (tilt.tiltCos - up * tilt.k);
      return ahead > 0 && denom > 0 ? up / denom : Infinity;
    };
    let lo = 0;
    let hi = usable / 2;
    for (let i = 0; i < 24; i += 1) {
      const mid = (lo + hi) / 2;
      if (behindCap(mid) < aheadCap(mid)) lo = mid; else hi = mid;
    }
    const jointScale = Math.min(behindCap(hi), aheadCap(hi));
    const scale = Math.min(widthScale, jointScale);
    if (Number.isFinite(scale)) {
      const behindDenom = 1 - scale * behind * tilt.k;
      const needed = behindDenom > 0
        ? (scale * behind * tilt.tiltCos) / behindDenom
        : usable / 2;
      return Math.min(balancedY, top + usable - Math.min(needed, usable / 2));
    }
  }
  return balancedY;
}

// A routed line (three or more points) is balanced by its ahead/behind extents, which for a route lying
// behind the user puts them at the very top of the rect -- the same horizon-pinning the mirrored anchor
// is floored against. Under tilt the same floor (HEADING_UP_MIRRORED_ANCHOR_FLOOR) therefore applies to
// the balanced position, ramped in with the tilt (rotateX is exactly 0 at the tilt threshold
// and continuous, and the ramp is normalised so the largest offered tilt gets the whole floor), so crossing the threshold never steps the user across the map; flat view keeps the
// balanced position untouched.
function floorTiltedFocusY(y, focusRect) {
  // Normalised by the largest rotateX this build offers (the gentle 70 of the 75 full-3D degrees while
  // full 3D is off), so the app's real maximum tilt reaches the whole floor rather than 70/75 of it.
  const offeredMax = state.map3dEnabled ? TILT_ROTATEX_MAX : tiltGentleRotateXMax();
  const ramp = Math.min(1, tiltRotateXDeg() / offeredMax);
  return Math.max(y, focusRect.y + focusRect.height * HEADING_UP_MIRRORED_ANCHOR_FLOOR * ramp);
}

function navigationFocusPoint(focusRect = bestVisibleCanvasRect()) {
  const selected = selectedNavigationHeadingUpActive();
  const anchor = headingUpAnchorFraction(selected);
  if (!selected) return { x: focusRect.x + focusRect.width / 2, y: focusRect.y + focusRect.height * anchor };
  const y = floorTiltedFocusY(balancedNavigationAnchorY(focusRect, anchor), focusRect);
  return { x: balancedNavigationAnchorX(focusRect, y), y };
}

// The screen y navigationFocusPoint() would place the user at, damped so it does not track
// every live-heading-driven wobble of balancedNavigationAnchorY/headingUpAnchorFraction --
// see resolveHeadingUpAnchorFraction. Deliberately NOT folded into navigationFocusPoint
// itself: maxHeadingUpNavigationScale/maxNearbyHeadingUpScale must keep fitting against the
// instantaneous anchor exactly as before (smoothing that input regressed the walking
// zoom-glide tests -- a scale fit chasing a *lagging* anchor swung further, and more often
// urgently, than one chasing the live anchor directly). Only where the anchor is actually
// used to *place the camera* -- here -- does the lag matter for the reported bug: it shifts
// the whole map vertically, walker and destination together (up to 12% of the focus rect's height
// while held, briefly more while easing); scale and horizontal position are unaffected.
// `scale` is the one the map is to be drawn at: a held height that would cut the walk off at it is let go, and eases.
function dampedHeadingUpFocusY(rawFocus, focusRect, force, follow = false, scale = 0) {
  if (!selectedNavigationHeadingUpActive() || !(focusRect.height > 0)) return rawFocus.y;
  const held = state.headingUpAnchorFractionSmoothed;
  if (Number.isFinite(held) && state.headingUpAnchorTargetFor === selectedCompassTarget()
    && selectedWalkCutOffAt({ y: focusRect.y + focusRect.height * held }, scale, focusRect)) state.headingUpAnchorEasing = true;
  const targetFraction = (rawFocus.y - focusRect.y) / focusRect.height;
  const resolvedFraction = resolveHeadingUpAnchorFraction(targetFraction, focusRect, selectedCompassTarget(), force, performance.now(), follow);
  return focusRect.y + focusRect.height * resolvedFraction;
}

// dampedHeadingUpFocusY's counterpart across the map, for the walker's place beside a walk (balancedNavigationAnchorX).
function dampedHeadingUpFocusX(rawFocus, focusRect, force, follow = false, scale = 0) {
  if (!selectedNavigationHeadingUpActive() || !(focusRect.width > 0)) return rawFocus.x;
  const held = state.headingUpAcrossFractionSmoothed;
  // The route arriving redraws the walk, which heading noise never does: the hold lets go of the straight line's place.
  const routed = Boolean(state.routingGraphReady);
  if (Number.isFinite(held) && state.headingUpAcrossTargetFor === selectedCompassTarget()
    && (routed !== state.headingUpAcrossRouted
      || selectedWalkCutOffAt({ x: focusRect.x + focusRect.width * held }, scale, focusRect))) state.headingUpAcrossEasing = true;
  state.headingUpAcrossRouted = routed;
  const targetFraction = (rawFocus.x - focusRect.x) / focusRect.width;
  // The hold and ease are in fractions of one length; the rect's width stands for it here.
  const resolved = resolveHeadingUpAnchorFraction(targetFraction, { height: focusRect.width }, selectedCompassTarget(), force,
    performance.now(), follow, HEADING_UP_ANCHOR_ACROSS);
  return focusRect.x + focusRect.width * resolved;
}

function nearbyHeadingUpFocusY(useFinalBrowseState = false) {
  return headingUpAnchorFraction(false, useFinalBrowseState);
}

// See navigationFocusPoint: the rect is the caller's, for the same reason. useFinalBrowseState
// is threaded straight through to nearbyHeadingUpFocusY/tiltRampedAnchor -- see the comment
// there.
function nearbyNavigationFocusPoint(focusRect = bestVisibleCanvasRect(), useFinalBrowseState = false) {
  return {
    x: focusRect.x + focusRect.width / 2,
    y: focusRect.y + focusRect.height * nearbyHeadingUpFocusY(useFinalBrowseState),
  };
}

function selectedNavigationTargetPoints() {
  const target = selectedCompassTarget();
  if (!target) return [];
  if (state.selected && state.selected.type === "path" && target.segments) {
    return target.segments.flat();
  }
  if (!target.point) return [];
  // Off the map there is no walk to frame: the place alone is the fit.
  if (visitorOffMap()) return [target.point];
  // Frame the whole walk, not just its far end. This is the fit used by
  // maxHeadingUpNavigationScale (and the bearing behind headingUpAnchorFraction) in
  // heading-up navigation -- the mode in use outdoors whenever the compass is live -- and
  // returning the bare destination meant a route that loops out via real roads/paths was
  // routinely drawn well outside the framed area. selectedRoutePoints (js/renderer.js) is
  // the same memoized route the dashed line is drawn from and it ends at target.point, so
  // this is a superset of the old behaviour, never a narrower fit.
  //
  // While the routing graph is still building it yields the straight-line fallback, and the
  // real route arrives via ensureRoutingGraph's re-fit
  // (refitSelectionAfterRoutingGraphReady) exactly as it does for the non-heading-up path.
  if (state.userLocation && typeof selectedRoutePoints === "function") {
    const routePoints = selectedRoutePoints(target);
    if (routePoints && routePoints.length) return routePoints;
  }
  return [target.point];
}

function headingUpCompassSensorActive(now = performance.now()) {
  if (!Number.isFinite(state.compassLastEventAt)) return false;
  return (now - state.compassLastEventAt) < HEADING_UP_SENSOR_ACTIVE_MS;
}

// The follow (follow: compass ticks, GPS fixes and the draws between them) never snaps: the zoom goes to the fit on a critically damped spring in log scale (it eases in from rest and out
// into the fit, the same at any frame rate), advanced by every draw while it runs (advanceHeadingUpScaleEase). Only a forced
// fit (an app-driven framing, whose caller moves the camera itself), the target of a camera tween (animate) and a one-off framing
// with the compass quiet take the fit outright. With reduced motion so do the ahead view and a changed frame (reframed: the map
// area, or 3D on or off), but not a walk within the same frame, which would step the zoom past the hold band at once. glide: the ahead view, whose finds change under a still camera; it has no hold band and ends
// exactly on the fit, so a forced fit afterwards finds nothing left to correct. exact: a forced fit that also leaves the settle band.
// neverClip: the hold band works one way only (selected navigation), zooming out at once when the scale held would clip.
function resolveHeadingUpTargetScale(maxScale, previousScale, force = false, now = performance.now(), { glide = false, animate = false, follow = false, reframed = false, exact = false, neverClip = false } = {}) {
  if (!Number.isFinite(maxScale) || maxScale <= 0) return previousScale;
  const bufferedScale = maxScale * (1 - HEADING_UP_SCALE_BUFFER_RATIO);
  const nextScale = Number.isFinite(bufferedScale) && bufferedScale > 0 ? bufferedScale : maxScale;
  if (!Number.isFinite(previousScale) || previousScale <= 0) return nextScale;
  // A fit that follows the phone's pitch (it moved since the last fit, and the zoom wants to move the same way: in
  // as the phone rises, out as it lowers) tracks it closely: see HEADING_UP_SCALE_TILT_SETTLE_RATIO. A small
  // move the other way (the tilted fit is a touch wider than the level one just past the threshold) still holds
  // inside the settle tolerance, so lifting the phone never zooms the map back out.
  const fitBetaFresh = Number.isFinite(state.headingUpScaleFitBeta) && Number.isFinite(state.headingUpScaleFitBetaAt)
    && now - state.headingUpScaleFitBetaAt < HEADING_UP_SCALE_TILT_FIT_FRESH_MS;
  const pitchChange = fitBetaFresh ? state.tiltBetaSmoothed - state.headingUpScaleFitBeta : 0;
  // With the compass live the pitch loop's own speed says the phone is being lifted or lowered, whatever the
  // call rate: the 13% hold below then stands aside (the zoom follows the pitch in small eased steps), while a
  // fit that wants to move the other way, or heading noise with the pitch at rest, is still held.
  const followsLivePitch = Math.abs(state.tiltBetaVelocity) >= HEADING_UP_SCALE_TILT_LIVE_SPEED_DEG
    && (nextScale > previousScale) === (state.tiltBetaVelocity > 0);
  const followsPitch = followsLivePitch
    || (Math.abs(pitchChange) > HEADING_UP_SCALE_TILT_MOVING_DEG && (nextScale > previousScale) === (pitchChange > 0));
  const settleTolerance = Math.max(HEADING_UP_SCALE_SETTLE_MIN,
    previousScale * (followsPitch || glide ? HEADING_UP_SCALE_TILT_SETTLE_RATIO : HEADING_UP_SCALE_SETTLE_RATIO));
  // The hold band is there to stop live heading noise reading as the map breathing; with the compass quiet there is none.
  const sensorActive = headingUpCompassSensorActive(now);
  // neverClip (a selected place's walk): a scale over the fit, which would leave a fitted point off the map, is never held.
  const held = sensorActive && !glide && !(neverClip && previousScale > maxScale)
    && Math.abs(nextScale - previousScale) <= previousScale * HEADING_UP_SCALE_HOLD_RATIO;

  // A one-off framing with the compass quiet (not the follow, and no ease under way) is the caller's own placement.
  const placed = !follow && !glide && !sensorActive && !state.headingUpScaleEasing;
  if (force || animate || placed || (prefersReducedMotion() && (glide || reframed))) {
    state.headingUpScaleFitBeta = state.tiltBetaSmoothed;
    state.headingUpScaleFitBetaAt = now;
    state.headingUpScaleEaseAt = null;
    state.headingUpScaleEasing = false;
    if (!force && held) return previousScale;
    if (!glide && !exact && Math.abs(previousScale - nextScale) <= settleTolerance) return previousScale;
    return nextScale;
  }

  // Converged: stop, and drop the latch so the deadband below guards the next move.
  if (Math.abs(previousScale - nextScale) <= settleTolerance) {
    if (!followsPitch) state.headingUpScaleEaseAt = null;
    state.headingUpScaleEasing = false;
    return glide ? nextScale : previousScale;
  }

  // Hysteresis deadband (HEADING_UP_SCALE_HOLD_RATIO). The fit moves a little on every
  // frame -- live heading, live GPS, a route re-headed at the walker's current position --
  // and responding to all of it is what read as the map breathing. Hold the scale that is
  // on screen until the fit has drifted a real amount away from it, then glide the whole
  // way there. `headingUpScaleEasing` latches that glide so it is not cut short the moment
  // it re-enters the band; holding does not freeze the frame, since
  // alignHeadingUpNavigationViewport still re-derives tx/ty every frame.
  if (!state.headingUpScaleEasing && !followsLivePitch && held) {
    state.headingUpScaleEaseAt = null;
    return previousScale;
  }
  // The latch also carries a zoom that follows a moving pitch on to the fit once the pitch spring has decayed under
  // HEADING_UP_SCALE_TILT_LIVE_SPEED_DEG.
  state.headingUpScaleEasing = true;
  // The next frame carries the ease on, whether or not a compass reading arrives.
  requestDraw();

  const lastEaseAt = state.headingUpScaleEaseAt;
  const gapMs = Number.isFinite(lastEaseAt) ? (now - lastEaseAt) : null;
  // The first frame of an ease only starts the clock, and so does a gap past
  // HEADING_UP_SCALE_EASE_STALE_MS -- a genuinely stale timestamp (a backgrounded tab, a
  // screen the ease did not run on) would otherwise be integrated as one enormous dt and
  // snap, which is exactly the jump the ease exists to avoid.
  if (gapMs == null || gapMs > HEADING_UP_SCALE_EASE_STALE_MS) {
    state.headingUpScaleEaseAt = now;
    state.headingUpScaleVelocity = 0;
    return previousScale;
  }
  if (!(gapMs > 0)) return previousScale; // clock has not advanced (duplicate call this tick)
  // Ordinary frames (including an occasional slow one well short of the stale
  // threshold -- see HEADING_UP_SCALE_EASE_STALE_MS) integrate a dt clamped to
  // HEADING_UP_SCALE_EASE_MAX_DT, so a single frame still never steps more than that
  // bounded amount. The clock only advances by the clamped amount actually integrated (not
  // all the way to `now`), carrying the remainder over onto the next frame instead of
  // dropping it, so a stretch of moderately slow frames still converges.
  const dt = Math.min(gapMs, HEADING_UP_SCALE_EASE_MAX_DT * 1000) / 1000;
  state.headingUpScaleEaseAt = lastEaseAt + dt * 1000;
  // Zoom-out is stiffer, and stiffer again when the target has left the framed area: see HEADING_UP_SCALE_SNAP_RATIO.
  const omega = previousScale > maxScale * HEADING_UP_SCALE_SNAP_RATIO ? HEADING_UP_SCALE_EASE_URGENT_RATE
    : nextScale < previousScale ? HEADING_UP_SCALE_EASE_OUT_RATE : HEADING_UP_SCALE_EASE_RATE;
  // A scale someone else has written since the last step (a camera move) starts again from rest.
  if (previousScale !== state.headingUpScaleResolved) state.headingUpScaleVelocity = 0;
  // The exact critically damped step, so the path is the same however the frames fall. A fit that moved in to meet a zoom
  // still under way is run up to without crossing it (a stiffer spring for this step, as tiltBetaSpringStep does).
  const gap = Math.log(previousScale / nextScale);
  const speed = state.headingUpScaleVelocity;
  const w = speed * gap < 0 && Math.abs(speed) > omega * Math.abs(gap) ? Math.abs(speed / gap) : omega;
  const k = speed + w * gap;
  const decay = Math.exp(-w * dt);
  state.headingUpScaleVelocity = (speed - w * k * dt) * decay;
  const eased = nextScale * Math.exp((gap + k * dt) * decay);
  state.headingUpScaleResolved = Number.isFinite(eased) && eased > 0 ? eased : previousScale;
  return state.headingUpScaleResolved;
}

// Carries a running follow ease on by one frame (called by prepareCanvasForDraw), and keeps the fit in step with a pitch
// that is still moving, so neither waits for the compass tick's slower, sensor-driven fits. It stops by itself: the ease
// asks for the next frame only while it runs (resolveHeadingUpTargetScale, resolveHeadingUpAnchorFraction).
function advanceHeadingUpScaleEase() {
  // The anchor is only damped for a selected place: an ease cut off by leaving it must not keep every draw fitting.
  if (!selectedNavigationHeadingUpActive()) state.headingUpAnchorEasing = state.headingUpAcrossEasing = false;
  // Nor does a zoom ease outlive heading-up (a town opens north-up): there is nothing left for it to move.
  if (!navigationAnchorActive()) state.headingUpScaleEasing = false;
  if (!state.headingUpScaleEasing && !state.headingUpAnchorEasing && !state.headingUpAcrossEasing && !(tiltActive() && tiltBetaInMotion())) return;
  // The ahead view drives its own ease (advanceAheadView).
  if (state.aheadView || state.aheadTransition || state.nearbyOriginTransition || state.headingUpEntryFitPending) return;
  if (!navigationAnchorActive() || state.freePan) return;
  alignHeadingUpNavigationViewport({ follow: true });
}

// Holds/eases the heading-up navigation focus's vertical anchor toward targetFraction
// exactly the way resolveHeadingUpTargetScale holds/eases the scale -- see
// HEADING_UP_ANCHOR_HOLD_RATIO. Deliberately a fraction of focusRect's height rather than an
// absolute canvas y: the rect itself can shift (a window resize, the inspector opening) between
// one call and the next for reasons that have nothing to do with the compass, and holding a
// stale *absolute* pixel position across that shift places it nonsensically inside the new
// rect -- measured as a ~5.5x scale collapse when the rect's origin moved between two calls in
// the same frame. A fraction of the rect's own height is invariant to exactly that shift.
//
// state.headingUpAnchorFractionSmoothed is the anchor actually on screen; targetFraction is
// what balancedNavigationAnchorY/headingUpAnchorFraction would place it at right now, given
// the live (possibly still-rotating) heading. targetKey identifies the navigation target
// (selectedCompassTarget()) the caller is fitting: a fresh selection never eases in from
// wherever a *different* target's anchor last settled -- it takes effect immediately, same
// as manualCameraOverrideFor being keyed on selection identity elsewhere in this file. This
// also covers the very first call, when there is nothing to hold yet.
function resolveHeadingUpAnchorFraction(targetFraction, focusRect, targetKey, force = false, now = performance.now(), follow = false, axis = HEADING_UP_ANCHOR_DOWN) {
  const { value, targetFor, easeAt, easing } = axis;
  if (!Number.isFinite(targetFraction)) {
    return Number.isFinite(state[value]) ? state[value] : targetFraction;
  }

  if (state[targetFor] !== targetKey || !Number.isFinite(state[value])) {
    state[targetFor] = targetKey;
    state[easeAt] = null;
    state[easing] = false;
    state[value] = targetFraction;
    return targetFraction;
  }
  const previousFraction = state[value];

  // HEADING_UP_POSITION_PX_THRESHOLD converted to this rect's own fraction space, so "ignore
  // sub-pixel noise" means the same physical amount of screen regardless of rect height.
  const settleFraction = focusRect.height > 0 ? HEADING_UP_POSITION_PX_THRESHOLD / focusRect.height : 0;
  if (Math.abs(previousFraction - targetFraction) <= settleFraction) {
    state[easeAt] = null;
    state[easing] = false;
    return previousFraction;
  }

  // Same exemptions as resolveHeadingUpTargetScale: an app-driven framing (force) or a
  // quiet compass takes the requested anchor immediately, since nothing is fighting it.
  const sensorActive = headingUpCompassSensorActive(now);
  if (force || prefersReducedMotion() || (!follow && !sensorActive && !state[easing])) {
    state[easeAt] = null;
    state[easing] = false;
    state[value] = targetFraction;
    return targetFraction;
  }

  if (!state[easing]) {
    if (sensorActive && Math.abs(targetFraction - previousFraction) <= HEADING_UP_ANCHOR_HOLD_RATIO) {
      state[easeAt] = null;
      return previousFraction;
    }
    state[easing] = true;
  }
  requestDraw();

  const lastEaseAt = state[easeAt];
  const gapMs = Number.isFinite(lastEaseAt) ? (now - lastEaseAt) : null;
  if (gapMs == null || gapMs > HEADING_UP_SCALE_EASE_STALE_MS) {
    state[easeAt] = now;
    return previousFraction;
  }
  if (!(gapMs > 0)) return previousFraction; // clock has not advanced (duplicate call this tick)
  const dt = Math.min(gapMs, HEADING_UP_SCALE_EASE_MAX_DT * 1000) / 1000;
  state[easeAt] = lastEaseAt + dt * 1000;
  const eased = previousFraction + (targetFraction - previousFraction) * (1 - Math.exp(-HEADING_UP_ANCHOR_EASE_RATE * dt));
  state[value] = Number.isFinite(eased) ? eased : previousFraction;
  return state[value];
}

// The tilt camera as the viewport fit needs it. For a point `m` canvas px from the pivot
// along the screen's vertical axis (negative ahead, positive behind), the projected
// offset the renderer will actually draw it at is
//
//   projected = m * tiltCos / (1 - m * k),      k = sin(T) / (P * dpr)
//
// which is tiltProjectScreenPoint()'s arithmetic rearranged into canvas px. Deliberately
// reads the same tiltRotateXDeg() and tiltPerspectivePx() the renderer's tiltProjection()
// does (and so its own bestVisibleCanvasRect(), not the fit caller's) -- the fit has to
// agree with the draw, not with its caller's measurement, or the route lands somewhere
// other than where it was fitted. Returns null when tilt is inactive: there the
// relationship is the identity and the flat arithmetic is already exact.
//
// Because P depends only on the visible rect and the target's bearing -- never on
// viewport.scale -- everything downstream of this solves in closed form. That is what
// keeps worldToScreenFlat()'s no-feedback guarantee intact: the fit still never reads a
// tilted coordinate back off the screen, it just solves for the scale whose tilted
// result is right (see claude/3d-tilt-rendering.md).
function headingUpFitTiltCamera(useFinalBrowseState = false) {
  const tiltDeg = tiltRotateXDeg();
  if (!(tiltDeg > 0)) return null;
  const radians = toRadians(tiltDeg);
  const tiltSin = Math.sin(radians);
  const tiltCos = Math.cos(radians);
  if (!(tiltSin > 0)) return null;
  // A fit solves for the camera the basis is heading to (targetBasis), not the eased weight a frame is drawn at: where
  // the camera lands must not depend on how far the blend had got when the fit ran.
  const perspectivePx = tiltPerspectivePx(useFinalBrowseState, true);
  const dpr = pixelRatio();
  if (!(perspectivePx > 0) || !(dpr > 0)) return null;
  return {
    tiltCos,
    tiltSin,
    k: tiltSin / (perspectivePx * dpr),
    // Canvas px above the pivot the ground converges on infinitely far ahead: the hard
    // ceiling on how much screen an ahead point can occupy at any scale whatsoever.
    horizonPx: perspectivePx * (tiltCos / tiltSin) * dpr,
  };
}

// The ceiling maxHeadingUpNavigationScale clamps its own result to -- the selected-navigation
// half of the "no ceiling of its own" split described below. See minSelectionFitScale
// (js/app.js) for what it is and why. Deliberately NOT applied to the nearby ring fit
// (maxNearbyHeadingUpScale): the walking-radius floor's own "zoom in past the one-minute
// limit for a find that close" behaviour legitimately asks for more than this, and capping it
// there pinned the ring at the ceiling instead (see WALKING_RADIUS_TIGHT_MIN_MINUTES).

// The edges and the tilt camera one fit is solved against, worked out once however many points are tested against it
// (headingUpOffsetMaxScale). options: projectTilt, useFinalBrowseState, excludeBehindDuringTilt, topRoomPx, sideRoomPx, and
// minRoomPx, and rotationDegrees (the map's own rotation by default).
function headingUpFitFrame(focus, focusRect, options = {}) {
  // Nearby mode's item cluster is genuinely hidden behind the user during full tilt
  // (isBehindTiltHeading), so excluding those points from the fit is correct there --
  // fitting a hidden point would force a needless zoom-out. The selected navigation
  // target (and its route) are the one exception to that hiding rule (see
  // isBehindTiltHeading's spec note), so maxHeadingUpNavigationScale passes
  // excludeBehindDuringTilt: false to keep the fit actually framing them even when
  // they're behind the user's current heading.
  const excludeBehindDuringTilt = Boolean(state.map3dEnabled) && options.excludeBehindDuringTilt !== false;
  const margin = headingUpFitMarginPx(focusRect);
  // minRoomPx: the least room each side of the focus is taken to have. A focus on (or past) an edge of the rect would
  // otherwise leave a point on that side none, and the scale would collapse towards zero to give it some.
  const minRoom = options.minRoomPx || 0;
  // sideRoomPx: likewise at each side, for a pin's width.
  const side = Math.max(margin, options.sideRoomPx || 0);
  const left = Math.min(focusRect.x + side, minRoom ? focus.x - minRoom : Infinity);
  const right = Math.max(focusRect.x + focusRect.width - side, minRoom ? focus.x + minRoom : -Infinity);
  // topRoomPx: more room above than the plain margin (pin heads stand above their points).
  const top = focusRect.y + Math.max(margin, options.topRoomPx || 0);
  const bottom = Math.max(focusRect.y + focusRect.height - margin, minRoom ? focus.y + minRoom : -Infinity);
  const rotation = Number.isFinite(options.rotationDegrees) ? options.rotationDegrees : currentNavigationMapRotationDegrees();
  const radians = toRadians(rotation);
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  // Fit where the renderer will actually draw these points, not where flat arithmetic
  // says they land. Without this the fit is solved on untilted coordinates while
  // worldToScreen() projects through the tilt camera, which compresses everything ahead
  // of the pivot towards the horizon -- so the scale the fit believes fills the screen
  // renders the target into a fraction of it. Measured on a 1000x800 stage with a
  // destination 580 m dead ahead: the framed band came out 1.17x too wide at beta 30,
  // 1.96x at beta 60 and 5.27x at beta 85 (claude/heading-up-tilt-aware-fit.md; measured against the
  // earlier linear tilt ramp, so read them as the order of magnitude). Every
  // constraint below is the same inequality as before with the projection substituted
  // in, so with tilt inactive (or projectTilt off) tiltCos is 1, k is 0, and each one
  // collapses back to the exact flat expression it replaced.
  const tilt = options.projectTilt ? headingUpFitTiltCamera(Boolean(options.useFinalBrowseState)) : null;
  const tiltCos = tilt ? tilt.tiltCos : 1;
  const k = tilt ? tilt.k : 0;
  // Ahead of the pivot the projection is asymptotic, so "inside the rect" alone stops
  // constraining the fit at all once the top margin sits above the horizon -- which it
  // routinely does, since TILT_HORIZON_GROUND_RATIO puts the horizon at 62% of the band
  // above the pivot. Cap the projected ahead depth at the point where the perspective
  // divide has shrunk the ground to TILT_FIT_MIN_PERSPECTIVE_SCALE instead, so the
  // farthest fitted point is framed as far out as it can be while still being legible
  // rather than dissolved into the haze.
  const aheadRoom = Math.max(focus.y - top, minRoom || -Infinity);
  const maxAheadPx = tilt ? Math.min(aheadRoom, tilt.horizonPx * (1 - TILT_FIT_MIN_PERSPECTIVE_SCALE)) : aheadRoom;
  return { focus, focusRect, left, right, top, bottom, cos, sin, tiltCos, k, maxAheadPx, excludeBehindDuringTilt };
}

// The largest scale at which one point, given as its world offset from the camera origin already turned to the screen
// (rotatedY negative is ahead), stays inside the frame. Infinity when it does not constrain the fit.
function headingUpOffsetMaxScale(frame, rotatedX, rotatedY) {
  const { focus, focusRect, left, right, bottom, tiltCos, k, maxAheadPx, excludeBehindDuringTilt } = frame;
  let maxScale = Number.POSITIVE_INFINITY;
  // Points behind the user (rotatedY > 0) are only excluded from the fit while tilt
  // is active, since that's the only time isBehindTiltHeading() actually hides them
  // from the canvas (see that function) — fitting a hidden point there would force an
  // unnecessarily wide zoom-out, and under the tilt perspective transform a point that
  // close behind the camera balloons in size and looms over the view instead of
  // receding like points ahead do. When tilt is inactive, or when the caller says
  // these points are exempt from tilt culling (excludeBehindDuringTilt: false),
  // behind points are still drawn, so they must still constrain the bottom edge or
  // they end up off-screen.
  if (rotatedY > 0) {
    if (tiltActive() && excludeBehindDuringTilt) return Infinity;
    // For behind points, add extra vertical buffer (20% of focus rect height) to ensure
    // the route from user to destination has adequate visibility. Without this, points
    // far behind can be technically "inside" the focus rect but still visually cramped
    // or partially obscured at extreme tilt angles. Only apply this buffer while tilt
    // is active AND we're using the default behind-point exclusion behavior (when
    // excludeBehindDuringTilt is false, behind points are treated like normal points).
    const behindBuffer = (tiltActive() && excludeBehindDuringTilt) ? focusRect.height * 0.2 : 0;
    // Behind the pivot the projection magnifies rather than compresses (the point is
    // closer to the camera), so this is the same bottom-edge inequality with a
    // denominator that grows with depth -- always bounded, and never anywhere near the
    // magnification ceiling tiltDepthScale eases onto.
    const availableBelow = bottom - focus.y - behindBuffer;
    maxScale = Math.min(maxScale, availableBelow / (rotatedY * (tiltCos + availableBelow * k)));
    // Deliberately falls through to the horizontal constraint below rather than
    // `continue`-ing past it: a behind point still has a left/right position, and skipping
    // it let anything behind-and-to-the-side sail off the side of the screen however far
    // out it was, constrained only by how far below the pivot it sat. Seen on the Filter
    // screen, whose fit reaches for the nearest match of each selected filter regardless
    // of distance: a pub 1.4km behind-right was fitted vertically and then drawn 89px past
    // the right edge. The x formula below already handles behind points correctly -- its
    // `availableX * k * rotatedY` term is positive there, which is exactly the perspective
    // magnification that applies behind the pivot.
  }

  if (rotatedX !== 0) {
    // Horizontal: |rotatedX| * scale * perspective <= availableX. The perspective
    // factor depends on the point's own depth, which is itself proportional to scale,
    // so the two cancel into a single linear solve. A non-positive denominator means
    // the point's projected x converges inside the edge however far the scale goes
    // (only possible ahead of the pivot, where perspective shrinks faster than the
    // offset grows) -- no constraint, rather than a spurious negative one.
    const availableX = rotatedX > 0 ? right - focus.x : focus.x - left;
    const xDenom = Math.abs(rotatedX) + availableX * k * rotatedY;
    if (xDenom > 0) maxScale = Math.min(maxScale, availableX / xDenom);
  }
  if (rotatedY < 0) {
    const aheadDenom = -rotatedY * (tiltCos - maxAheadPx * k);
    // tiltCos - maxAheadPx * k is tiltCos * TILT_FIT_MIN_PERSPECTIVE_SCALE whenever the
    // horizon cap binds, so it is strictly positive there; it only reaches zero or
    // below when maxAheadPx itself is degenerate (focus above the top margin), which
    // the old arithmetic reported the same way -- as a non-positive maxScale, i.e. null.
    if (aheadDenom > 0) maxScale = Math.min(maxScale, maxAheadPx / aheadDenom);
    else maxScale = Math.min(maxScale, maxAheadPx);
  }
  return maxScale;
}

// Shared bounding-box scale-fit math for both heading-up modes (selected navigation
// and nearby survey): the maximum scale at which every point in `points` stays inside
// the rotated focus rect, honouring the tilt behind-heading exclusion. Returns null when
// no point constrains the fit (empty input, or every point sits exactly at the focus) so
// callers can fall back to the current viewport scale exactly as each did before this was
// factored out. This is pure fit-to-points geometry with no ceiling of its own: a ceiling
// baked in here (an arbitrary ratio against an unrelated reference scale) caused more bugs
// than it fixed, and callers now express what they want by choosing the points they pass --
// see nearbyCameraFitPoints and headingUpZoomCeiling above, where the selected-navigation
// caller applies its own.
function maxScaleForHeadingUpPoints(points, focus, focusRect, options = {}) {
  // The point the camera will place at `focus`, which every constraint below measures its
  // point offsets from. It has to be the same point alignHeadingUpNavigationViewport
  // translates to `focus`, or the fit solves one framing and the camera applies another:
  // with a browse anchor set, this used to stay on the real GPS fix while the camera
  // centred the anchor, so the ring was measured as if it sat hundreds of metres off to one
  // side and the scale collapsed to squeeze that into the rect -- each relocation left the
  // Nearby view a step further zoomed out. Defaults to the real fix, which is what selected
  // navigation always wants (you have to walk there from where you actually are).
  const originPoint = options.originPoint || state.userLocation.point;
  const frame = headingUpFitFrame(focus, focusRect, options);
  let maxScale = Number.POSITIVE_INFINITY;
  for (const point of points) {
    if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) continue;
    const dx = point.x - originPoint.x;
    const dy = point.y - originPoint.y;
    maxScale = Math.min(maxScale, headingUpOffsetMaxScale(frame, dx * frame.cos - dy * frame.sin, dx * frame.sin + dy * frame.cos));
  }
  if (!Number.isFinite(maxScale) || maxScale <= 0) return null;
  return maxScale;
}

function maxHeadingUpNavigationScale(focus, focusRect) {
  if (!state.userLocation) return state.viewport.scale;
  const points = selectedFitPoints();
  if (!points.length) return state.viewport.scale;
  // See maxScaleForHeadingUpPoints's comment: the selected destination/route stay
  // visible even when behind the user during full tilt, so the fit must keep framing
  // them there too, unlike nearby mode's item cluster.
  // projectTilt: fit where the tilt camera will actually draw the route. Selected
  // navigation only, deliberately: nearby survey mode has the identical flat-fit defect,
  // but its fit is wrapped in a walking-radius floor and a min-distance extension that
  // were both calibrated against flat geometry ([[nearby-view-zoom]] project memory), so
  // that one wants measuring and testing on its own rather than riding along here.
  const maxScale = maxScaleForHeadingUpPoints(points, focus, focusRect, {
    excludeBehindDuringTilt: false,
    projectTilt: true,
    topRoomPx: selectedFitTopRoomPx(focusRect),
    sideRoomPx: selectedFitSideRoomPx(focusRect),
    minRoomPx: headingUpFitMarginPx(focusRect),
  });
  if (maxScale == null) return state.viewport.scale;
  // See minSelectionFitScale: without a ceiling here, a target close to the user -- or a
  // routed-path point set that, once rotated into heading-up space, happens to sit tightly
  // around the focus -- had no ceiling at all and could demand an arbitrarily large scale.
  // Measured in the field as the camera suddenly zooming in far past anything sensible once
  // the routing graph replaced the straight-line fallback, and again on the next selection,
  // each one further than the last. Same MIN_SELECTION_VIEW_METRES floor the flat fit uses
  // (ensureUserAndSelectionVisible), so heading-up and flat selections agree on how tight a
  // view either will ever settle on.
  return Math.min(maxScale, minSelectionFitScale(focusRect, state.userLocation.latitude));
}

// The nearest single match for each filter the user has currently selected, ignoring the
// walking radius entirely. The Filters screen fits against these, Settings and Report do not (see
// nearbyCameraFitPoints): the screens are where you choose what you are looking for, so
// the map has to show that the nearest pub/pond/veteran tree exists at all -- even when it
// is a long walk outside the radius ring. One point per filter, not every match: the fit
// only ever has to reach the closest of each kind.
// Where on a matched item the camera should reach to. For a pin that is simply its own
// point; for a path (waymarked trails) it is the closest vertex to the origin, NOT
// `path.point` -- that is the label anchor at the midpoint of the path's longest segment
// (see pathLabelAnchor in js/normalize.js), which on a long-distance trail can sit
// kilometres from the stretch that actually runs past you. Fitting the anchor would zoom
// the whole map out to reach a part of the trail nobody asked about. Closest vertex rather
// than the exact perpendicular foot on the segment: the two differ by at most one segment
// length, far below the fit's own margin, and this needs no projection maths.
function nearestFitPointForEntry(entry, originPoint) {
  if (!entry || !entry.item) return null;
  const { segments } = entry.item;
  if (Array.isArray(segments) && segments.length) {
    let best = null;
    let bestDistance = Infinity;
    for (const segment of segments) {
      for (const vertex of segment) {
        if (!vertex || !Number.isFinite(vertex.x) || !Number.isFinite(vertex.y)) continue;
        const distance = Math.hypot(vertex.x - originPoint.x, vertex.y - originPoint.y);
        if (distance < bestDistance) {
          bestDistance = distance;
          best = vertex;
        }
      }
    }
    if (best) return best;
  }
  return entry.item.point || null;
}

// The entries behind those points. Split out from nearestSelectedFilterPoints below because
// the Filter/Settings/Report map now *highlights* the same items it zooms out to reach
// (buildFullNearbyIconLookup, js/renderer.js) -- framing a match the map then drew nothing for
// left the zoom-out looking like it had reached for empty ground.
// nearbyOrigin(), not the raw GPS fix: those screens draw the ring around the browse anchor and
// scan the matches inside it from there (overviewItemsForActiveFilter), so the reach past the
// ring has to start from the same place or it measures "nearest" from somewhere else entirely.
function nearestSelectedFilterEntries(origin = nearbyOrigin()) {
  if (!origin) return [];
  if (state.overviewFilters.length === 0) return [];
  const entries = [];
  for (const filterKey of getActivePointFilterKeys()) {
    const entry = nearestOverviewEntryForFilter(filterKey, origin.latitude, origin.longitude);
    if (entry && entry.item) entries.push(entry);
  }
  return entries;
}

function nearestSelectedFilterPoints() {
  // The same origin the map's highlighted reach set uses, so the camera frames what the map drew.
  const origin = nearbyScanOrigin();
  if (!origin || !origin.point) return [];
  const points = [];
  for (const entry of nearestSelectedFilterEntries(origin)) {
    const point = nearestFitPointForEntry(entry, origin.point);
    if (point) points.push(point);
  }
  return points;
}

// Everything the nearby/secondary-screen camera frames.
//
// On the Nearby screen this is the walking-radius ring and nothing else. The ring is what
// the screen is about ("how far can I get in N minutes"), it is centred on nearbyOrigin()
// and it is perfectly circular -- so the fit is a fixed calculation that does not depend on
// the compass heading at all, and the camera stops moving as soon as the circle does.
// Fitting the item cluster instead (what this used to do, via a min-distance clamp) made the
// camera chase whichever matches happened to be nearest: zoomed in past the ring and clipped
// it when they were clustered close, zoomed out past it when one sat near the edge, and
// re-solved on every compass frame.
//
// The Filters screen (and Search's recentre and Community) adds the nearest match for each selected filter, so the
// view zooms out past the ring far enough to show that each selected kind exists and which
// way it lies -- see nearestSelectedFilterPoints.
//
// Secondary screens also reach the nearest match of a filter the user has *just switched on*
// that turned out to have nothing inside the ring (see outOfRadiusFitPoints). Nearby deliberately
// does not: its map is a survey of the walking radius, and changing filters must not zoom the
// map out to a distant fallback that may not even be drawn on screen.
// While a cluster is expanded (state.clusterExpanded), the camera fits the group's own member
// points instead of the ring. This is not the "fit the item cluster" design the comment above
// warns against reverting to: that one re-solved every frame against whichever matches
// happened to be nearest, which chased and re-zoomed as the set or the compass heading changed.
// This point set is a fixed snapshot -- exactly the items a deliberate tap just expanded, never
// recomputed until the next tap -- so there is nothing to chase.
//
// Without this, the ring's own floor (WALKING_RADIUS_TIGHT_MIN_MINUTES, js/nav.js, ~21m) capped
// how far in the camera could ever zoom for *any* expanded group, ring-sized or not. A group
// tighter than that floor -- two veteran trees a couple of metres apart, not unusual in a dense
// patch of forest -- never actually separated on screen no matter how many times its badge was
// tapped: each tap re-narrowed state.clusterExpanded correctly, but the camera kept framing the
// same floor-sized ring, so the same unsplit badge just redrew in the same spot. Reported as
// "I get down to a cluster that does not expand". Fitting the group's own points instead lets
// the camera zoom in exactly as far as separating them needs, up to clusterTapScaleCeiling (a free-panned
// map's, far past the 220x-of-base a pinch is held to).
function expandedClusterFitPoints(group) {
  const items = Object.values(clusterItemsByType(group)).flat();
  return items.map((item) => item.point).filter(Boolean);
}

// How far a tap on a cluster may zoom to separate it: as far as a free-panned map goes, as the Community tap does
// (zoomToCommunityCluster), so a group of places metres apart still splits.
const CLUSTER_TAP_LARGEST_SHARE = 0.6;
const CLUSTER_TAP_SPLIT_MARGIN = 1.1;
function clusterTapScaleCeiling() {
  const base = state.baseFitScale > 0 ? state.baseFitScale : state.viewport.scale;
  return base * 220 * FREE_PAN_ZOOM_CEILING_FACTOR * Math.max(1, pixelRatio());
}

// The least scale the expanded group's camera may settle at: the one where the group's own
// members stop forming a single marker (clusterSplitScale, js/renderer.js), so one tap shows its
// real sub-clusters rather than the same badge again. Only for an expanded group; undefined
// everywhere else and when the group never splits within clusterTapScaleCeiling. The group is
// a fixed snapshot, so the answer is cached per group and base scale instead of re-solved on
// every heading-up frame.
let _clusterSplitCache = null;
function expandedClusterMinScale() {
  const group = state.clusterExpanded;
  if (!group || !(state.baseFitScale > 0)) return undefined;
  const ceiling = clusterTapScaleCeiling();
  const cache = _clusterSplitCache;
  // The split scale is in absolute map scale, so it holds across rotation and resize; it is solved again only
  // when the ceiling it could not reach has moved.
  if (cache && cache.group === group && (cache.ceiling === ceiling || (cache.scale !== undefined && cache.scale < cache.ceiling))) return cache.scale;
  // The scale at which the group falls into pieces (none holding most of it), a little past it so the regrouped
  // layout does not sit on the edge of merging; bounded in cost however large the group is (clusterTapScale).
  const scale = clusterTapScale(group, state.baseFitScale, ceiling, { largestShare: CLUSTER_TAP_LARGEST_SHARE, margin: CLUSTER_TAP_SPLIT_MARGIN });
  _clusterSplitCache = { group, ceiling, scale: scale == null ? undefined : scale };
  return _clusterSplitCache.scale;
}

// The open screens whose camera frames the walking-radius ring and nothing else.
function ringAloneScreenOpen() {
  return state.selected?.type === "settings" || state.selected?.type === "report";
}

// useFinalBrowseState: see cameraOriginPoint's comment -- threaded down to
// walkingRadiusCirclePoints so an animate:true fit solves the ring at the browse-origin
// slide's destination rather than wherever nearbyRenderOriginPoint's own interpolation has it
// at the instant the fit is solved. clusterExpanded's own points never went through that
// interpolation (they're the tapped group's fixed member positions), so this only matters for
// the plain-ring branch below -- the one restoreNearbyAnchorFromHistory falls back to once no
// anchor remains.
function nearbyCameraFitPoints(useFinalBrowseState = false) {
  if (nearbyTooFar() && !state.selected && loadedTowns()) return allTownsFitPoints();
  if (state.clusterExpanded) return expandedClusterFitPoints(state.clusterExpanded);
  const townScope = townFrameScope();
  if (state.townChoosing) return allTownsFitPoints();
  if (townScope) return townChosenPoints(townScope) || townFitPoints(townScope);
  if (radiusOffSurvey()) {
    const surveyPoints = categorySurveyFitPoints();
    if (surveyPoints.length) {
      _surveyFramedCount = surveyPoints.length;
      // The category's own box: every point, never absurdly tight (categorySurveyFramePoints).
      return categorySurveyFramePoints();
    }
  }
  const ring = walkingRadiusCirclePoints(64, useFinalBrowseState);
  // Nearby is always framed by the configured walking radius. In particular, don't append
  // out-of-radius fallback matches here: selecting a category can name a distant nearest item
  // in the list, but that must not pull the camera out to it. The Filters screen intentionally
  // uses the extra reach because its map explains the selected filters rather than surveying the
  // reader's walking area.
  if (!secondaryScreenActive()) return ring;
  // Resizing the ring (pinch, wheel, Settings slider) frames the ring alone: the survey reach below is
  // fixed, so with it in the fit the scale stopped following the radius and the pinch did not zoom the map.
  // Settings and Feedback always do: reaching past the ring there left it off centre and cut off.
  if (_ringOnlyFit || ringAloneScreenOpen()) return ring;
  const reach = ring.concat(outOfRadiusFitPoints());
  const base = reach.concat(nearestSelectedFilterPoints());
  return state.selected?.type === "community" && typeof communityFitPoints === "function" ? base.concat(communityFitPoints()) : base;
}

// How far past the walking radius the Nearby camera will reach for an out-of-radius match,
// as a multiple of the radius itself. There has to be a limit: some filters have their
// nearest match hundreds of kilometres away (a category with no local example at all), and
// framing that would shrink the walking radius -- the thing the screen is actually about --
// to a speck and put the user's own surroundings off the map entirely. At 12x the ring still
// occupies a legible slice of the view, which covers the case this exists for: a 5-minute
// radius reaching a few kilometres out to the nearest Underground station. Beyond that the
// list still names the match (and marks it out-of-radius); the map just stays where the user
// can read it.
const NEARBY_OUT_OF_RADIUS_FIT_MAX_RATIO = 12;

// The single nearest fallback match for each filter that has nothing at all inside the
// walking radius -- exactly the entries overviewItemsForActiveFilter marks `outOfRadius`, and
// exactly what the Nearby list is showing for those filters. One per kind, not the three the
// list offers: the camera only has to reach far enough to show that the nearest one exists
// and which way it lies. Reads the memoized scan, so this costs a walk of an array the list
// has already built.
function outOfRadiusFitPoints() {
  // Only for filters the user has just turned on (state.outOfRadiusRevealFilters, set by
  // setOverviewFilters). This is a response to an action, not a standing property of the
  // camera: reaching for every unanswered filter all the time would mean a saved filter set
  // with one far-off kind in it left the Nearby view permanently zoomed out, with the walking
  // radius -- the thing the screen is about -- a quarter of its proper size on every boot.
  if (!state.outOfRadiusRevealFilters.length) return [];
  // Not while browsing a tapped spot either. That view is "show me what is around *there*",
  // and the ring around the tapped spot is the whole of it.
  if (state.nearbyAnchor) return [];
  const origin = nearbyOrigin();
  if (!origin || !origin.point) return [];
  const radiusMetres = walkingDistanceToMetres(state.walkingDistanceMinutes);
  if (!(radiusMetres > 0)) return [];
  const maxMetres = radiusMetres * NEARBY_OUT_OF_RADIUS_FIT_MAX_RATIO;
  const revealing = new Set(state.outOfRadiusRevealFilters);
  const nearestByFilter = new Map();
  for (const entry of overviewItemsForActiveFilter()) {
    if (!entry.outOfRadius || !revealing.has(entry.outOfRadiusFilterKey)) continue;
    if (!(entry.metres <= maxMetres)) continue;
    const existing = nearestByFilter.get(entry.outOfRadiusFilterKey);
    if (!existing || entry.metres < existing.metres) nearestByFilter.set(entry.outOfRadiusFilterKey, entry);
  }
  const points = [];
  for (const entry of nearestByFilter.values()) {
    const point = nearestFitPointForEntry(entry, origin.point);
    if (point) points.push(point);
  }
  return points;
}

// The filter keys whose nearest match the camera should currently reach past the ring for:
// the ones just switched on that turned out to have nothing inside the walking radius at all.
// Recomputed on every filter change, so switching one off (or switching anything on that *is*
// in range) hands the camera straight back to the ring with nothing to reset.
function refreshOutOfRadiusReveal(previousFilters) {
  const previous = new Set(previousFilters || []);
  const added = state.overviewFilters.filter((key) => !previous.has(key));
  if (!added.length) {
    state.outOfRadiusRevealFilters = [];
    return;
  }
  const addedSet = new Set(added);
  const unanswered = new Set();
  for (const entry of overviewItemsForActiveFilter()) {
    if (entry.outOfRadius && addedSet.has(entry.outOfRadiusFilterKey)) unanswered.add(entry.outOfRadiusFilterKey);
  }
  state.outOfRadiusRevealFilters = Array.from(unanswered);
}

// useFinalBrowseState: see tiltRampedAnchor's comment -- skips the progress blend below and
// solves straight for the slide's destination, for a caller (alignHeadingUpNavigationViewport's
// animate:true path) that is about to hand the result to moveCamera and ease to it
// itself.
function maxNearbyHeadingUpScale(focus, focusRect, useFinalBrowseState = false) {
  if (!state.userLocation) return state.viewport.scale;
  const points = nearbyCameraFitPoints(useFinalBrowseState);
  if (!points.length) return state.viewport.scale;
  // projectTilt: solve against where the tilt camera will actually draw these points rather
  // than flat geometry -- see maxScaleForHeadingUpPoints.
  //
  // excludeBehindDuringTilt stays at its default (true), so in full 3D only the half of the
  // ring ahead of the heading constrains the fit. That matches what 3D actually renders
  // (isBehindTiltHeading culls everything behind the user) and is what fixes the "far too
  // zoomed out in 3D" case: with the pivot anchored near the bottom of the screen at tilt,
  // forcing the behind half of the ring into the few pixels below it collapsed the scale to
  // roughly a third of what the visible half needs. The behind half is still drawn
  // (the filter still covers the full circle) -- it simply runs off the bottom edge,
  // the same way the ground immediately behind you does in any first-person view.
  // Same origin alignHeadingUpNavigationViewport anchors the nearby camera on, so a browse
  // anchor moves the framing without changing how tightly the ring is framed.
  // excludeBehindDuringTilt is the first-person rule (see tiltHidesWhatIsBehind): when the
  // pivot is you, the ground behind you legitimately runs off the bottom edge, and forcing
  // that half of the ring on screen collapsed the 3D zoom to about a third of what the
  // visible half needs (the "far too zoomed out in 3D" report). Browsing turns it off, so
  // the whole nearest area stays inside the available map area.
  //
  // Which of those two rules applies flips on the frame the browse anchor is set, a whole
  // slide before the pivot it belongs to has finished moving there. Solved as-is, that put
  // the behind half of the ring into the fit while the pivot was still pinned near the
  // bottom edge for first-person -- exactly the collapse the rule exists to avoid -- so
  // tapping a spot in 3D zoomed the map out several-fold on one frame and then crept back
  // in over the slide, which is the "it jumps instead of sliding" report. Both ends are
  // solved in their own consistent pivot+rule pair and the *scale* is blended between them
  // on the slide's own easing, the same way tiltRampedAnchor blends the pivot position, so
  // the zoom starts at exactly what was on screen and lands on the browse fit with nothing
  // in between that neither end would have chosen.
  const browsing = !tiltCullsBehindByAnchor();
  const progress = useFinalBrowseState ? null : nearbyOriginTransitionEasedProgress();
  const fromBrowsing = progress == null ? browsing : state.nearbyOriginTransition.fromBrowsing;
  if (progress != null && fromBrowsing !== browsing) {
    const fromScale = nearbyPivotFitScale(points, fromBrowsing, focusRect);
    const toScale = nearbyPivotFitScale(points, browsing, focusRect);
    if (fromScale != null && toScale != null) {
      return fromScale + (toScale - fromScale) * progress;
    }
  }
  const maxScale = nearbyPivotFitScale(points, browsing, focusRect, focus, useFinalBrowseState);
  return maxScale == null ? state.viewport.scale : maxScale;
}

// The nearby ring fit for one end of a browse-origin slide: that end's own pivot position
// (nearbyPivotAnchorFraction) solved under that end's own behind-the-pivot rule. `focus` is
// passed only by the plain, non-blended call, which must keep using the focus point its
// caller already computed rather than re-deriving it. useFinalBrowseState: see
// cameraOriginPoint's comment -- only the non-blended call passes it through.
function nearbyPivotFitScale(points, browsing, focusRect, focus, useFinalBrowseState = false) {
  const pivotFocus = focus || {
    x: focusRect.x + focusRect.width / 2,
    y: focusRect.y + focusRect.height * nearbyPivotAnchorFraction(browsing),
  };
  const maxScale = maxScaleForHeadingUpPoints(points, pivotFocus, focusRect, {
    projectTilt: true,
    originPoint: cameraOriginPoint(useFinalBrowseState),
    useFinalBrowseState,
    excludeBehindDuringTilt: !browsing,
  });
  if (maxScale == null) return maxScale;
  return maxScale * nearbyFirstPersonFitZoom(browsing);
}

// How much tighter than "the whole ahead half of the walking-radius ring fits on screen" the
// first-person 3D camera frames. Fitting the ring exactly put its left and right extremes
// right on the screen edges, so 3D read as a small disc of forest floating in the middle of
// the map with the search area's own boundary drawn around it -- the "too zoomed out in 3D"
// report. Framing past those edges instead puts you *inside* the radius looking down it,
// which is what a heads-up view is for: the ring still runs off the sides (and behind you,
// as it already did), it is simply no longer the thing being framed.
//
// Ramped by tiltFitZoomFraction() (the pitch ramp without the camera angle's ease-in out of flat, so the
// zoom keeps up as the level frame hands over), so the flat 2D fit --
// which is precisely about seeing the whole ring -- is untouched at 1.0, and raising the
// phone eases the zoom in rather than stepping it.
const NEARBY_TILT_FIT_ZOOM = 1.6;

function nearbyFirstPersonFitZoom(browsing) {
  // Browsing a spot away from yourself has no "ahead" to zoom into: that pivot exists to
  // show the whole nearest area around the tapped point (see tiltHidesWhatIsBehind), so it
  // keeps the plain fit.
  if (browsing) return 1;
  return 1 + (NEARBY_TILT_FIT_ZOOM - 1) * tiltFitZoomFraction();
}

// The single animated Nearby refit waiting for an in-flight camera move to land (see the guard in
// alignHeadingUpNavigationViewport). Latest request wins: it is re-derived from current state when
// it runs, so an older request's options never need merging.
let pendingNearbyRefitOptions = null;
let pendingNearbyRefitFrame = null;
let pendingNearbyRefitFrameRequestedAt = null;

function deferAnimatedNearbyRefit(options) {
  pendingNearbyRefitOptions = { ...options };
  if (pendingNearbyRefitFrame != null) return;
  const retry = () => {
    pendingNearbyRefitFrame = null;
    if (!pendingNearbyRefitOptions) return;
    if (selectionCameraTransitionActive()) {
      requestRetry();
      return;
    }
    const next = pendingNearbyRefitOptions;
    pendingNearbyRefitOptions = null;
    // A queued GPS follow holds still under a secondary screen, as a plain fix does.
    if (next.queuedGpsFollow && (secondaryScreenActive() || state.searchScreenOpen || state.freePan)) return;
    alignHeadingUpNavigationViewport(next);
  };
  const requestRetry = () => {
    pendingNearbyRefitFrameRequestedAt = performance.now();
    pendingNearbyRefitFrame = requestAnimationFrame(retry);
  };
  requestRetry();
}

function wideFramingVisibility(fromPoint, toPoint, focusRect) {
  // Judged where the first leg lands, with the origin on the group (the slide eases the origin there over
  // that leg), so the clip and the projected positions are solved against the final browse-state camera.
  const live = tiltProjection();
  const perspectivePx = live ? tiltPerspectivePx(true) : 0;
  const sin = live ? live.sin : 0;
  const cos = live ? live.cos : 1;
  const dpr = live ? live.dpr : 1;
  // Same projection the draw uses (tiltDepthScale): points behind the camera are magnified up to a
  // ceiling rather than clipped, so there is no near-plane cut-off to test here.
  const tilted = (w) => {
    if (!live) return w;
    const dyCss = w.y / dpr;
    const scale = tiltDepthScale(dyCss, sin, perspectivePx);
    return { x: (w.x / dpr) * scale * dpr, y: dyCss * cos * scale * dpr };
  };
  const rotation = headingUpRotationFor(toPoint);
  const margin = Math.min(focusRect.width, focusRect.height) * STAGED_WIDE_FRAMING_EDGE_SHARE;
  // The camera origin has reached the group by the time the first leg lands (nearbyOriginSlideProgress).
  const origin = toPoint;
  const shows = (viewport, point) => {
    const drawn = tilted(headingUpOffsetFor(viewport, point, rotation, origin));
    if (!drawn) return false;
    const at = {
      x: origin.x * viewport.scale + viewport.tx + drawn.x,
      y: origin.y * viewport.scale + viewport.ty + drawn.y,
    };
    return Number.isFinite(at.x) && Number.isFinite(at.y)
      && at.x >= focusRect.x + margin && at.x <= focusRect.x + focusRect.width - margin
      && at.y >= focusRect.y + margin && at.y <= focusRect.y + focusRect.height - margin;
  };
  return (viewport) => shows(viewport, fromPoint) && shows(viewport, toPoint);
}

function wideFramingViewport(fromPoint, toPoint, focus, focusY, focusRect, startScale, minScale) {
  const showsBoth = wideFramingVisibility(fromPoint, toPoint, focusRect);
  const viewportAbout = (pivot, scale) => ({
    scale,
    tx: focus.x - pivot.x * scale,
    ty: focusY - pivot.y * scale,
  });
  const shares = [0.5, 0.4, 0.6, 0.3, 0.7, 0.2, 0.8, 0.1, 0.9];
  const floor = Math.min(minScale, startScale);
  for (let scale = startScale; ; scale = Math.max(scale * STAGED_WIDE_FRAMING_STEP, floor)) {
    for (const share of shares) {
      const pivot = {
        x: fromPoint.x + (toPoint.x - fromPoint.x) * share,
        y: fromPoint.y + (toPoint.y - fromPoint.y) * share,
      };
      const viewport = viewportAbout(pivot, scale);
      if (showsBoth(viewport)) return viewport;
    }
    // Written so that a NaN or infinite scale ends the search too: it must never be able to hang the page.
    if (!(scale > floor) || !Number.isFinite(scale)) break;
  }
  return viewportAbout(toPoint, floor);
}

// A place is selected and the first trusted heading has just arrived (nothing is drawn at a heading yet): the
// turn from north-up and the camera move from the selection fit to the heading-up fit are one eased move
// (animateToHeadingUpNavigationViewport sets renderedNavigationHeading, so this runs once). Called by whichever
// of the compass tick's align and the next draw sees the heading first, so neither steps the camera un-animated.
// Held off while another camera move is in flight and under Search or a secondary screen; the caller then
// carries on (prepareCanvasForDraw eases the turn alone). Returns whether it started the move.
function beginSelectedHeadingUpEntry(options = {}) {
  if (state.renderedNavigationHeading != null || state.headingUpEntryAnim != null) return false;
  if (!state.dataLoaded || !navigationAnchorActive() || !selectedNavigationHeadingUpActive()) return false;
  if (state.freePan || state.anchoredDragHold || state.clusterZoomed) return false;
  if (secondaryScreenActive() || (state.searchScreenOpen && !options.recentre)) return false;
  if (selectionCameraTransitionActive()) {
    // A move is in flight (a selection tween): only the turn eases now, and the first fit once it has landed
    // animates too (consumed in alignHeadingUpNavigationViewport) rather than stepping the camera mid-turn.
    state.headingUpEntryFitPending = true;
    state.headingUpEntryFitWaitSince = null;
    return false;
  }
  state.headingUpEntryFitPending = false;
  animateToHeadingUpNavigationViewport(HEADING_UP_NAV_ANIMATION_MS);
  return true;
}

// While a radius gesture or the Settings slider is refitting, the camera frames the ring alone
// (options.ringOnly). Set for the synchronous span of one fit; see nearbyCameraFitPoints.
let _ringOnlyFit = false;

let _solvingLandingTilt = false;

function alignHeadingUpNavigationViewport(options = {}) {
  // An animated move while the map is still tilting up (Back from a town with the phone raised) is fitted for the pitch
  // it will reach, so the zoom lands once rather than starting again when the move ends.
  if (options.animate && !_solvingLandingTilt && !selectionCameraTransitionActive()) state.landingTiltFit = landingTiltFitNow();
  const landingFit = _solvingLandingTilt ? null : state.landingTiltFit;
  if (landingFit && landingFit.target === state.selected) {
    _solvingLandingTilt = true;
    try {
      return atLandingTilt(() => alignHeadingUpNavigationViewport(options), landingFit.beta);
    } finally { _solvingLandingTilt = false; }
  }
  if (!options.ringOnly || _ringOnlyFit) return alignHeadingUpNavigationViewportNow(options);
  _ringOnlyFit = true;
  try { return alignHeadingUpNavigationViewportNow(options); } finally { _ringOnlyFit = false; }
}

function alignHeadingUpNavigationViewportNow(options = {}) {
  // Before real map data loads, state.trees/state.landmarks/etc are still empty, so the
  // points fed into maxHeadingUpNavigationScale/maxNearbyHeadingUpScale don't yet reflect
  // real nearby items -- fitting against that would either fit nothing meaningful or, for
  // a selected target, fail outright. On iOS the compass can fire (driving this via
  // startCompassSmoothing) before mapPromise resolves, so this must wait for real data.
  if (!state.dataLoaded) return false;
  if (!navigationAnchorActive()) return false;
  // A town (or the towns map) on the sheet holds the camera on the town: a GPS fix never re-frames it on the reader.
  if (options.gpsFollow && (townFrameScope() || state.townChoosing || (walkScreen() && !state.selected.navTarget))) return false;
  // A finger is dragging the anchored map: nothing re-anchors it until release, which asks for
  // the return itself with releaseDrag (js/nav.js, returnAnchoredMapAfterDrag).
  if (state.anchoredDragHold && !options.releaseDrag) return false;
  // While the reader drags the sheet the map waits: it is fitted to the sheet once, on release, as one move (recenterMap).
  // The ahead view holds its dot low, so it (and the ease into or out of it) keeps fitting above a rising sheet.
  if (state.inspectorDragging && !options.force && !options.animate && !state.aheadView && !state.aheadTransition) return false;
  // A free-panned map stays where it was left: only a deliberate refit (force/animate) moves it,
  // and that is the camera going back, so it ends free pan.
  if (state.freePan) {
    if ((!options.force && !options.animate) || options.queuedGpsFollow) return false;
    endFreePan();
  }
  if (!options.force && !options.animate && beginSelectedHeadingUpEntry(options)) return true;
  if (selectionCameraTransitionActive()) {
    // An animated refit that lands while another camera tween is running (tapping a place and
    // then Nearby quickly, or a filter pill mid-ease) used to be dropped here, so the camera
    // stopped on the earlier tween's framing until some later un-animated tick snapped it right.
    // Queue it instead and run it once the in-flight move has landed.
    if (options.animate) deferAnimatedNearbyRefit(options);
    // A GPS fix landing mid-move must not restart or snap the move, but the framing it asks for is
    // not dropped either: once the move has landed, one short ease carries the camera onto the fix.
    else if (options.gpsFollow && !pendingNearbyRefitOptions) deferAnimatedNearbyRefit({ animate: true, durationMs: 300, queuedGpsFollow: true });
    return false;
  }
  if (state.clusterZoomed) return false;
  // The first heading arrived while the selection's camera move was in flight and that move has now landed:
  // animate the fit once. Never from the smoothing loop's settle call (see the REVERTED note in the compass tick).
  // The settle call leaves it pending (and applies nothing) so the draw that follows consumes it, animated: see
  // prepareCanvasForDraw, which keeps drawing after the loop has gone.
  if (state.headingUpEntryFitPending && options.settle) return false;
  if (state.headingUpEntryFitPending) {
    state.headingUpEntryFitPending = false;
    if (selectedNavigationHeadingUpActive() && !options.force && !options.animate) {
      animateToHeadingUpNavigationViewport(HEADING_UP_NAV_ANIMATION_MS);
      return true;
    }
  }
  // This is the walking-radius ring's own framing (nearbyNavigationFocusPoint/
  // maxNearbyHeadingUpScale below), reached both directly -- every watchPosition fix calls it
  // whenever nothing is selected, which nearbyNavigationAnchorActive() makes true throughout
  // Search too -- and via ensureOverviewTargetsVisible, which every one of this function's other
  // callers (compass ticks, filter changes, GPS fixes) ultimately routes through under the same
  // "no selection" condition. While Search is open the camera belongs to the search fit
  // (fitCameraToSearchHighlights, js/map-search.js, which frames the highlighted matches after a typing
  // pause), so applying the ring's framing here, unconditionally and without animation, snapped an open
  // Search back out to the Nearby ring on the next GPS fix or compass tick, undoing that fit. That held
  // only once there were results to frame, so it still happened between opening Search and typing, and
  // after clearing a query. The camera stays wherever it was (or where the search fit put it) for as
  // long as Search is open; leaving Search runs its own refit (goToInitialView) after the screen is closed.
  // The recentre button is a deliberate return, so it frames the ring there too.
  if (state.searchScreenOpen && !options.recentre && !options.ringOnly) return false;
  // Every secondary screen (Filters, Settings, Feedback, Community) holds the camera the same way:
  // opening one leaves the camera where it was, and so does a plain GPS fix or compass tick, which
  // call this with no options. Without it, opening one from a zoomed-in place and then getting a fix
  // snapped the map out to the ring. A deliberate refit still happens: the radius slider, a filter
  // change and Filters opening (an animated survey fit) all pass `force` or `animate`.
  if (secondaryScreenActive() && !options.force && !options.animate) return false;
  syncAheadView();
  if (!options.force && !options.animate && aheadChangeLeftToQueuedRefit()) return false;
  // A refit queued behind a camera move just landed makes the change, as one move: the follow does not step there first.
  if (options.follow && !options.settle && pendingNearbyRefitOptions) return false;
  if (!options.animate) startAheadTransition();
  clearHeadingUpCanvasTransform();
  const previousScale = state.viewport.scale;
  const previousTx = state.viewport.tx;
  const previousTy = state.viewport.ty;
  // assumeInspectorOpen lets a caller that has just un-minimized the inspector fit against
  // its full open footprint. Without it this measured the *current* rect, which during the
  // 180ms max-height transition (css/inspector.css) is still the minimized size -- and can
  // even be the pre-toggle size, since the plain path reads the memoized _overlapRectCache.
  // setInspectorMinimized's whole reason for calling this is to avoid fitting against the
  // smaller footprint, so it must opt in; its sibling centerViewportOnPointsKeepScale path
  // already did.
  const focusRect = bestVisibleCanvasRect({
    assumeInspectorOpen: Boolean(options.assumeInspectorOpen),
  });
  // A caller passing animate:true is about to hand the result to moveCamera and ease
  // to it itself -- so the nearby pivot/scale/origin must solve for the browse-origin slide's
  // actual destination, not a progress snapshot of it taken at the instant the slide starts
  // (see tiltRampedAnchor's comment: that snapshot is what used to make the tween zoom past
  // the real framing and then have the next per-frame call snap it back). Scoped to the
  // nearby branch only -- selected navigation's own basis-switch ease (cameraOriginTransition)
  // is a different, still-wanted slide (see cameraOriginPoint's comment on "very jumpy").
  const useFinalBrowseState = Boolean(options.animate) && !selectedNavigationHeadingUpActive();
  // The one shared definition of where the camera is looking -- see cameraOriginPoint().
  const userPoint = cameraOriginPoint(useFinalBrowseState);
  // The plain Nearby view (nothing selected, no tilt, no expanded cluster, no secondary screen)
  // pins the ring to the bottom edge instead of centring it -- see bottomEdgeRadiusFrame. The
  // ring is a circle around the user, so this is the same framing at every compass heading.
  // A town frame (the town sheet, a town category) is framed by the town's bounds, never by the walking ring pinned to the
  // bottom edge, so it falls through to the points fit (nearbyCameraFitPoints) like any other fit of points.
  // The ahead view (js/nearby-ahead.js) frames its chosen finds with the dot low instead, at a scale held between choices.
  const ahead = !selectedNavigationHeadingUpActive() && state.aheadView ? aheadChoice(focusRect) : null;
  const plainNearby = !ahead
    && !selectedNavigationHeadingUpActive()
    && !state.clusterExpanded
    && !secondaryScreenActive()
    && !townFrameScope();
  // How much of that frame is still held as the phone rises past the tilt threshold: 1 level, easing to 0
  // over TILT_FLAT_FRAME_BLEND_DEG of pitch, so neither the zoom nor the "You" marker steps where tilt engages.
  const flatFrameWeight = plainNearby ? flatNearbyFrameWeight() : 0;
  const bottomFrame = flatFrameWeight > 0 ? bottomEdgeRadiusFrame(focusRect) : null;
  const blendedWithTilt = bottomFrame != null && flatFrameWeight < 1;
  // While the ahead view is left, the ring is solved for the pivot it lands on, not the low one still easing up: a ring
  // fitted around a low pivot needs a far wider zoom, and the target would swing as the pivot rose.
  const leavingAhead = !options.animate && !state.aheadView && state.aheadTransition
    && !state.aheadTransition.anchorOnly && !state.aheadTransition.withSlide;
  const ringFinal = useFinalBrowseState || Boolean(leavingAhead);
  const tiltFocus = !bottomFrame || blendedWithTilt ? nearbyNavigationFocusPoint(focusRect, ringFinal) : null;
  const focus = ahead ? aheadFocusPoint(focusRect) : bottomFrame
    ? (blendedWithTilt
      ? {
        x: tiltFocus.x + (bottomFrame.centreX - tiltFocus.x) * flatFrameWeight,
        y: tiltFocus.y + (bottomFrame.centreY - tiltFocus.y) * flatFrameWeight,
      }
      : { x: bottomFrame.centreX, y: bottomFrame.centreY })
    : selectedNavigationHeadingUpActive()
      ? navigationFocusPoint(focusRect)
      : tiltFocus;
  let maxScale;
  if (ahead) {
    maxScale = aheadScaleAtPitch(ahead, focusRect);
  } else if (blendedWithTilt) {
    const tiltScale = maxNearbyHeadingUpScale(tiltFocus, focusRect, ringFinal);
    maxScale = tiltScale > 0 ? tiltScale + (bottomFrame.scale - tiltScale) * flatFrameWeight : bottomFrame.scale;
  } else {
    maxScale = bottomFrame
      ? bottomFrame.scale
      : selectedNavigationHeadingUpActive()
        ? maxHeadingUpNavigationScale(focus, focusRect)
        : maxNearbyHeadingUpScale(focus, focusRect, ringFinal);
  }
  // An expanded group is pivoted on its own centre (state.nearbyAnchor), so zooming past the
  // bounding-box fit keeps it centred. Raised before resolveHeadingUpTargetScale applies its
  // buffer, so the landed scale is still at least the split scale. Tilt projects members
  // slightly differently from the flat probe; the sub-clusters may need a further pinch there.
  const splitMin = state.clusterExpanded && !selectedNavigationHeadingUpActive() ? expandedClusterMinScale() : undefined;
  if (splitMin > 0 && maxScale > 0) maxScale = Math.max(maxScale, splitMin / (1 - HEADING_UP_SCALE_BUFFER_RATIO));
  // Use maxScale directly: heading-up mode always fits all targets in the
  // rotated focus rect. Math.min would leave scale too low when the map
  // was previously at a wider zoom (e.g. walking-radius level on first load).
  // While the ahead view is entered or left the framing it is heading for is solved outright and eased to below.
  const aheadChange = !options.animate && !selectedNavigationHeadingUpActive() && state.aheadTransition && !state.aheadTransition.anchorOnly
    ? state.aheadTransition : null;
  const outright = Boolean(options.force) || Boolean(aheadChange);
  const frameKey = [focusRect.x, focusRect.y, focusRect.width, focusRect.height].map(Math.round).join()
    + `,${Boolean(state.map3dEnabled)},${tiltActive()}`;
  const reframed = frameKey !== state.headingUpFitFrameKey;
  state.headingUpFitFrameKey = frameKey;
  let targetScale = ahead
    ? resolveAheadTargetScale(maxScale, previousScale, { force: outright, animate: Boolean(options.animate) })
    // Easing out to the ring heads for its exact fit: no scale to hold (0), or the target becomes the drawn zoom once near it.
    : resolveHeadingUpTargetScale(maxScale, (options.landSlide || aheadChange) && maxScale > 0 ? 0 : previousScale, outright, performance.now(), { animate: Boolean(options.animate), follow: Boolean(options.follow || options.gpsFollow), reframed, exact: Boolean(options.exact), neverClip: selectedNavigationHeadingUpActive() });
  // A browse-origin slide that started from a different zoom carries the zoom change with it, on the
  // slide's own curve, so the map zooms and pans as one move instead of snapping to the final scale and
  // then sliding. Un-animated per-frame calls only: an animated call already hands the whole move to a tween.
  const slideProgress = options.animate ? null : nearbyOriginTransitionEasedProgress();
  const slideFromScale = state.nearbyOriginTransition ? state.nearbyOriginTransition.fromScale : null;
  // The change to or from the ahead view eases its own zoom, on that slide's clock (easedAheadFraming).
  const slideZoomInAheadChange = Boolean(aheadChange && aheadChange.withSlide);
  if (slideProgress != null && slideFromScale > 0 && targetScale > 0 && !slideZoomInAheadChange) {
    targetScale = zoomAlongTween(slideFromScale, targetScale, slideProgress);
  }
  // The scale above is fit against the instantaneous anchor (focus.y) so it always keeps the
  // destination on screen; the camera's own vertical placement is damped separately (see
  // dampedHeadingUpFocusY) so simply rotating on the spot does not bob the user's own marker.
  const focusY = dampedHeadingUpFocusY(focus, focusRect, Boolean(options.force), Boolean(options.follow || options.gpsFollow), targetScale);
  const focusX = dampedHeadingUpFocusX(focus, focusRect, Boolean(options.force), Boolean(options.follow || options.gpsFollow), targetScale);
  if (options.animate) handAheadTransitionToTween(options.durationMs || HEADING_UP_NAV_ANIMATION_MS);
  state.aheadRefitDue = false;
  state.aheadAlignedId = ahead ? ahead.id : null;
  const targetViewport = {
    scale: targetScale,
    tx: focusX - userPoint.x * targetScale,
    ty: focusY - userPoint.y * targetScale,
  };

  // focus/focusY/userPoint are all independent of scale (the Nearby pivot never rotates with
  // heading, and dampedHeadingUpFocusY is a no-op outside selected-navigation) -- so the same
  // tx/ty formula at *today's* scale is a real, reachable viewport: today's framing, re-centred
  // on the new pivot. stagePanThenZoom (focusNearbyOnClusterGroup) eases there first and only
  // then eases scale to targetScale, so a cluster that is already on screen slides into the
  // middle of it before the camera zooms in on it, rather than panning and zooming at once.
  //
  // Only worth doing when the new pivot is roughly where the old one was on screen -- the
  // premise this whole branch rests on ("it will already be in the viewport"). A cluster tap
  // while already tightly zoomed in elsewhere can land on a pivot that is world-far from here;
  // panning there at *today's* (tight) scale would cover that whole distance in screen pixels
  // within one short tween, reading as a fast, disorienting slide rather than a gentle
  // repositioning -- worse than the single combined ease it would be replacing. This is exactly
  // the "mega badge across the ring from an earlier browse anchor" case the old three-phase
  // zoom-out/pan/zoom-in tour existed for and was abandoned over (see focusNearbyOnClusterGroup's
  // own comment); staging still isn't the answer for it, so this falls back to the plain single
  // ease below instead, the same path a far jump already took before stagePanThenZoom existed.
  // (In 3D tilt a pivot outside the tilted view is the one exception, handled below: it gets a
  // pull-out and pan first, then the zoom-in.)
  const panDistancePx = Number.isFinite(previousScale) && previousScale > 0
    ? Math.hypot(
      (focus.x - userPoint.x * previousScale) - previousTx,
      (focusY - userPoint.y * previousScale) - previousTy
    )
    : Infinity;
  const panIsAlreadyOnScreen = panDistancePx <= Math.hypot(focusRect.width, focusRect.height);

  // In 3D tilt the flat distance above says nothing about whether the new pivot is in view: a
  // point behind the tilted camera (past its near plane) or outside the visible rect is not on
  // screen however short its flat distance. A tap whose group is out of view, or too far to pan to
  // at today's scale, takes the wide-framing move instead: pan and zoom out only as far as needed
  // to show both the old place and the new one (never past STAGED_WIDE_FRAMING_MIN_SCALE_RATIO),
  // then zoom in on the group. The ring's slide is paced by that first leg, so the camera origin
  // eases to the group and is on it where the leg lands; wideFramingViewport solves for that landing.
  let wideFramingMove = false;
  if (options.animate && options.stagePanThenZoom && tiltActive() && previousScale > 0) {
    const shown = tiltProjectScreenPoint(worldToScreenFlat(userPoint));
    const pivotOutOfTiltedView = !Number.isFinite(shown.x) || !Number.isFinite(shown.y)
      || shown.x < focusRect.x || shown.x > focusRect.x + focusRect.width
      || shown.y < focusRect.y || shown.y > focusRect.y + focusRect.height;
    wideFramingMove = pivotOutOfTiltedView || !panIsAlreadyOnScreen;
    // The pan leg keeps today's scale with the camera origin on the group; if that leaves the place the
    // camera is leaving behind the near plane or off the rect (a user behind a group ahead of them), it is
    // not a plain pan but a wide shot.
    if (!wideFramingMove) {
      const fromPoint = cameraOriginPoint(false) || userPoint;
      const panViewport = {
        scale: previousScale,
        tx: focus.x - userPoint.x * previousScale,
        ty: focusY - userPoint.y * previousScale,
      };
      wideFramingMove = !wideFramingVisibility(fromPoint, userPoint, focusRect)(panViewport);
    }
  }

  if (wideFramingMove) {
    const fromPoint = cameraOriginPoint(false) || userPoint;
    const wideScale = Math.min(previousScale, targetScale);
    const minRatio = state.aheadTransition ? STAGED_WIDE_FRAMING_FROM_AHEAD_MIN_SCALE_RATIO : STAGED_WIDE_FRAMING_MIN_SCALE_RATIO;
    const wide = wideFramingViewport(
      fromPoint, userPoint, focus, focusY, focusRect,
      Math.max(wideScale, previousScale * minRatio),
      previousScale * minRatio,
    );
    const totalMs = options.durationMs || HEADING_UP_NAV_ANIMATION_MS;
    const outMs = Math.max(MIN_VIEWPORT_ANIMATION_MS, Math.round(totalMs * STAGED_WIDE_FRAMING_LEG_SHARE));
    const zoomMs = Math.max(MIN_VIEWPORT_ANIMATION_MS, totalMs - outMs);
    const slide = state.nearbyOriginTransition;
    const started = moveCamera(wide, outMs, () => {
      // The origin has landed on the group with the first leg; the zoom-in leg is timed as if no slide ran.
      if (slide && state.nearbyOriginTransition === slide) {
        state.nearbyOriginTransition = null;
        _nearbyRenderOriginCache = undefined;
      }
      moveCamera(targetViewport, zoomMs);
    });
    if (started === "started" && slide && state.nearbyOriginTransition === slide) slide.wideLegTween = wide;
  } else if (options.animate && options.stagePanThenZoom && panIsAlreadyOnScreen) {
    const panViewport = {
      scale: previousScale,
      tx: focus.x - userPoint.x * previousScale,
      ty: focusY - userPoint.y * previousScale,
    };
    const totalMs = options.durationMs || HEADING_UP_NAV_ANIMATION_MS;
    // The pan leg's time follows how far it really travels on screen: a group already near the
    // camera focus would otherwise hold a few pixels of movement for the full share, a dead beat
    // before the zoom. moveCamera cannot run a leg shorter than MIN_VIEWPORT_ANIMATION_MS, so a pan
    // too short to run as its own leg is folded into the one ease, which carries the residual offset.
    const referencePanPx = Math.min(focusRect.width, focusRect.height) * STAGED_PAN_REFERENCE_SHORT_SIDE_SHARE;
    const panShare = referencePanPx > 0 ? Math.min(1, panDistancePx / referencePanPx) : 1;
    const panMs = Math.round(totalMs * STAGED_PAN_FULL_LEG_SHARE * panShare);
    if (panMs < MIN_VIEWPORT_ANIMATION_MS) {
      moveCamera(targetViewport, totalMs);
    } else {
      const zoomMs = Math.max(MIN_VIEWPORT_ANIMATION_MS, totalMs - panMs);
      moveCamera(panViewport, panMs, () => moveCamera(targetViewport, zoomMs));
    }
  } else if (options.animate) {
    moveCamera(
      targetViewport,
      options.durationMs || HEADING_UP_NAV_ANIMATION_MS,
      undefined,
      { cinematic: Boolean(options.cinematic), deliberate: Boolean(options.deliberate), focusPoint: { x: focus.x, y: focusY } },
    );
  } else {
    // An un-animated refit writes the viewport itself, so a wheel glide still chasing its own
    // target would overwrite it on its next frame.
    cancelZoomChase();
    if (aheadChange) {
      const drawn = easedAheadFraming(
        aheadChange,
        { scale: targetScale, x: focus.x, y: focusY },
        slideZoomInAheadChange ? slideFromScale : aheadChange.fromScale,
      );
      targetViewport.scale = drawn.scale;
      targetViewport.tx = drawn.x - userPoint.x * drawn.scale;
      targetViewport.ty = drawn.y - userPoint.y * drawn.scale;
    }
    state.viewport.scale = targetViewport.scale;
    state.viewport.tx = targetViewport.tx;
    state.viewport.ty = targetViewport.ty;
  }
  return Math.abs(previousScale - targetViewport.scale) > HEADING_UP_SCALE_EPSILON
    || Math.abs(previousTx - targetViewport.tx) > HEADING_UP_POSITION_PX_THRESHOLD
    || Math.abs(previousTy - targetViewport.ty) > HEADING_UP_POSITION_PX_THRESHOLD;
}

function clearHeadingUpCanvasTransform() {
  if (!els.canvas) return;
  els.canvas.style.transform = "";
  els.canvas.style.transformOrigin = "";
  if (els.overlayCanvas) {
    els.overlayCanvas.style.transform = "";
    els.overlayCanvas.style.transformOrigin = "";
  }
}

// A camera move made while the map is still tilting is fitted for the pitch the phone is held at, and so is every fit after
// it (alignHeadingUpNavigationViewport): one for the pitch drawn now would zoom out and back in as the map finishes tilting.
// A second move meanwhile (a GPS fix) carries on from the fitted pitch.
function landingTiltFitNow() {
  if (state.landingTiltFit && state.landingTiltFit.target === state.selected) return state.landingTiltFit;
  return tiltLandingFitDue() ? { target: state.selected, beta: tiltBetaTargetNow(), velocity: 0, at: null } : null;
}

// Once that move has landed the fitted pitch follows the phone on the same spring as the drawn one, so a phone that did not
// stop where it was eases the zoom, until the two meet. Called once per frame by prepareCanvasForDraw.
function advanceLandingTiltFit() {
  const fit = state.landingTiltFit;
  if (!fit) return;
  const now = performance.now();
  const landed = !selectionCameraTransitionActive();
  if (fit.target !== state.selected || state.freePan || !navigationAnchorActive() || prefersReducedMotion()
    || (landed && Math.abs(fit.beta - state.tiltBetaSmoothed) < 0.5)) {
    state.landingTiltFit = null;
    return;
  }
  if (landed) {
    const dt = fit.at == null ? 0 : Math.min(0.05, (now - fit.at) / 1000);
    const step = tiltBetaSpringStep(fit.beta, fit.velocity, tiltBetaTargetNow(), dt, tiltBetaSpringOmega());
    fit.beta = step.position;
    fit.velocity = step.velocity;
    alignHeadingUpNavigationViewport();
  }
  fit.at = now;
  requestDraw();
}

function animateToHeadingUpNavigationViewport(durationMs = HEADING_UP_NAV_ANIMATION_MS, options = {}) {
  if (!selectedNavigationHeadingUpActive()) return;
  clearHeadingUpCanvasTransform();
  state.selectionTransition.viewportPending = false;
  const safeDuration = Math.max(MIN_HEADING_UP_ANIMATION_MS, Number(durationMs) || HEADING_UP_NAV_ANIMATION_MS);
  let entryAnim = null;
  if (state.renderedNavigationHeading == null) {
    // Entering heading-up (the first compass heading of the session, or a later re-activation such as a new
    // destination): the map was drawn north-up, so ease renderedNavigationHeading from 0 toward the live
    // heading, baked into each canvas draw so pins always point down during the transition.
    const targetHeading = normalizeDegrees(state.compassHeading);
    state.renderedNavigationHeading = 0;
    if (prefersReducedMotion()) {
      state.renderedNavigationHeading = targetHeading;
    } else if (Math.abs(shortestCompassDelta(0, targetHeading)) > 0.5) {
      entryAnim = beginHeadingUpEntry(0, targetHeading, safeDuration);
    }
  }
  // assumeInspectorOpen: a caller that has just expanded the panel (a followed link) fits against its
  // full footprint, as the flat fit does; measuring now would report the panel mid-transition.
  const focusRect = bestVisibleCanvasRect({ assumeInspectorOpen: Boolean(options.assumeInspectorOpen) });
  const landingFit = state.landingTiltFit = landingTiltFitNow();
  const atFitTilt = landingFit ? (solve) => atLandingTilt(solve, landingFit.beta) : (solve) => solve();
  const focus = atFitTilt(() => navigationFocusPoint(focusRect));
  const maxScale = atFitTilt(() => maxHeadingUpNavigationScale(focus, focusRect));
  // Fit the selected target even when coming from a wider zoom (e.g. walking-radius overview), at the
  // same buffered scale every other route to this state lands on (alignHeadingUpNavigationViewport with
  // force), so the compass follow that comes next finds nothing left to correct.
  const targetScale = atFitTilt(() => resolveHeadingUpTargetScale(maxScale, state.viewport.scale, true));
  // force: true, matching maxScale being used directly above rather than through
  // resolveHeadingUpTargetScale -- this is a fresh selection, not the compass follow, so
  // the camera's own placement should not ease from wherever a previous selection last
  // settled (it also seeds state for the compass-follow frames that come after this one).
  const focusY = dampedHeadingUpFocusY(focus, focusRect, true);
  const focusX = dampedHeadingUpFocusX(focus, focusRect, true);
  const userPoint = state.userLocation.point;
  // The selected place itself is what must stay visible (a path has no single point, so its own points do).
  const keepPlace = selectedCompassTarget() && selectedCompassTarget().point ? selectedCompassTarget().point : null;
  // One continuous move: the camera takes as long as the turn (or longer), and the turn takes as long as the
  // camera if moveCamera stretched a big zoom.
  const started = moveCamera({
    scale: targetScale,
    tx: focusX - userPoint.x * targetScale,
    ty: focusY - userPoint.y * targetScale,
  }, entryAnim ? entryAnim.duration : safeDuration, undefined, {
    deliberate: Boolean(options.deliberate), pivotWorldPoint: userPoint,
    keepOnScreenPoints: keepPlace ? [keepPlace] : selectedNavigationTargetPoints(),
    keepOnScreenPrimary: keepPlace, keepOnScreenRect: focusRect,
  });
  if (entryAnim && started !== "ignored" && state.viewportAnimationTo != null) {
    entryAnim.duration = Math.max(entryAnim.duration, state.viewportAnimationDuration);
  }
}

// The duration of a heading ease for a turn of `angleDegrees`: the floor for a small turn, the full
// HEADING_UP_ENTRY_ANIMATION_MS for a half-turn, never shorter than `minMs`.
function headingUpEntryDurationMs(angleDegrees, minMs = 0) {
  const share = clamp(Math.abs(angleDegrees) / 180, 0, 1);
  const ms = HEADING_UP_ENTRY_MIN_ANIMATION_MS + (HEADING_UP_ENTRY_ANIMATION_MS - HEADING_UP_ENTRY_MIN_ANIMATION_MS) * share;
  return Math.round(Math.max(ms, minMs));
}

// Starts the ease of renderedNavigationHeading from `from` to the live compass heading (prepareCanvasForDraw
// advances it). `to` is only the heading at the start: every frame targets the live state.compassHeading.
function beginHeadingUpEntry(from, to, minMs = 0) {
  const delta = shortestCompassDelta(from, to);
  state.headingUpEntryAnim = {
    from,
    to,
    delta,
    startTime: performance.now(),
    duration: headingUpEntryDurationMs(delta, minMs),
  };
  return state.headingUpEntryAnim;
}

// True while the map eases back to north-up after the compass heading was lost (dropCompassHeading):
// headingUpActive() is already false, but the map is still drawn at state.renderedNavigationHeading, so every
// path that projects through the heading (the draw, the overlay, the 3D cull, hit tests) follows the drawn one.
function headingUpEasingOut() {
  return state.headingUpEntryAnim != null && state.headingUpEntryAnim.exit === true
    && Number.isFinite(state.renderedNavigationHeading);
}

// True while the heading chrome (the compass arrow, the Nearby list arrows and the radar cone) is driven by the
// drawn heading rather than the live one: the map easing back to north-up after the heading was lost, and the
// entry ease that takes over when a heading returns mid-way (anim.fromExit), so none of them steps.
function chromeFollowsDrawnHeading() {
  const anim = state.headingUpEntryAnim;
  return anim != null && (anim.exit === true || anim.fromExit === true)
    && Number.isFinite(state.renderedNavigationHeading) && !state.freePan;
}

// The heading the compass arrow and the Nearby list arrows are referenced to: the drawn one while the map
// eases out of (or back out of) heading-up, otherwise the live compass heading. Null when there is none.
function chromeHeading() {
  if (chromeFollowsDrawnHeading()) return state.renderedNavigationHeading;
  return Number.isFinite(state.compassHeading) ? state.compassHeading : null;
}

// The flat radar cone while the map eases back to north-up: the bearing it faced eases across the screen with the
// map and its strength fades with the same curve, from what was last painted. A heading returning mid-way blends
// it back to the live bearing at full strength, landing on the ordinary pointing-up cone. Null the rest of the time.
function radarConeEase() {
  if (!chromeFollowsDrawnHeading()) return null;
  const anim = state.headingUpEntryAnim;
  const e = headingUpEntryEase(Math.min(1, Math.max(0, (performance.now() - anim.startTime) / anim.duration)));
  const alpha0 = Number.isFinite(anim.coneAlpha0) ? anim.coneAlpha0 : 1;
  if (anim.exit) {
    if (!Number.isFinite(anim.coneHeading0)) return null;
    return { heading: anim.coneHeading0, alpha: alpha0 * (1 - e) };
  }
  if (!Number.isFinite(anim.coneHeading0) || !Number.isFinite(state.compassHeading)) return null;
  const heading = anim.coneHeading0 + shortestCompassDelta(anim.coneHeading0, state.compassHeading) * e;
  return { heading, alpha: alpha0 + (1 - alpha0) * e };
}

// How much of the selected-navigation camera basis is in force: 1 while the heading is live with a place selected,
// 0 otherwise. It is state that eases toward that target (advanceSelectedBasis, once per frame in
// prepareCanvasForDraw) rather than the target itself, so whatever the basis feeds that is drawn every frame (the
// tilt's perspective distance, tiltAvailableAheadCssPx) moves in one continuous ease from wherever it was: when
// the first heading arrives with a place selected, when it is lost, when it returns mid-exit, or when the
// selection is cleared or changed mid-ease. A phase 0..1 runs at a fixed rate and the weight is its smootherstep,
// so a reversal part-way continues from the current weight with no step. useFinalBrowseState callers (the fit's
// destination) get the target. Nothing runs once the phase has reached the target.
const SELECTED_BASIS_EASE_MS = HEADING_UP_ENTRY_ANIMATION_MS;
const SELECTED_BASIS_MAX_FRAME_MS = 50;

function selectedBasisTarget() {
  return selectedNavigationHeadingUpActive() ? 1 : 0;
}

function selectedBasisWeight(useFinalBrowseState = false) {
  if (useFinalBrowseState) return selectedBasisTarget();
  const phase = state.selectedBasisPhase;
  return phase == null ? selectedBasisTarget() : headingUpEntryEase(phase);
}

// Time the move the basis accompanies has left, so the drawn basis finishes no later than it: the heading turn
// (headingUpEntryAnim, entry or exit) and the camera tween, whichever ends last; null when neither is running (the
// basis alone changing: a fixed rate applies).
function selectedBasisRemainingMs(now) {
  let remaining = 0;
  let moving = false;
  const anim = state.headingUpEntryAnim;
  if (anim != null) {
    moving = true;
    remaining = Math.max(remaining, anim.startTime + anim.duration - now);
  }
  if (state.viewportAnimationTo != null) {
    moving = true;
    remaining = Math.max(remaining, cameraTweenRemainingMs(now));
  }
  return moving ? remaining : null;
}

// Time the camera tween in flight has left (all of it before its first frame).
function cameraTweenRemainingMs(now) {
  const started = state.viewportAnimationStartTime;
  return started == null ? state.viewportAnimationDuration : started + state.viewportAnimationDuration - now;
}

function advanceSelectedBasis() {
  const target = selectedBasisTarget();
  const now = performance.now();
  const last = state.selectedBasisAt;
  const wasMoving = state.selectedBasisMoving;
  state.selectedBasisAt = now;
  state.selectedBasisMoving = false;
  const visible = typeof document === "undefined" || document.visibilityState !== "hidden";
  // Nothing draws the basis while flat, so it just takes its target (no redraws for a blend nobody sees).
  if (state.selectedBasisPhase == null || last == null || !visible || prefersReducedMotion() || !tiltActive()) {
    state.selectedBasisPhase = target;
    return;
  }
  const phase = state.selectedBasisPhase;
  if (phase === target) return;
  // The frame a change begins from rest has no elapsed time to spend (the clock only runs while frames do, so an idle
  // gap would otherwise be spent in one step), and a late frame spends at most a few frames' worth.
  const dt = wasMoving ? clamp(now - last, 0, SELECTED_BASIS_MAX_FRAME_MS) : 0;
  // With a move to accompany, cover what is left of the distance in what is left of its time (a constant speed that
  // lands with it); alone, a fixed rate.
  const remaining = selectedBasisRemainingMs(now);
  const stride = remaining == null
    ? dt / SELECTED_BASIS_EASE_MS
    : Math.min(1, dt / Math.max(remaining, dt, 1)) * Math.abs(target - phase);
  const next = target > phase ? Math.min(target, phase + stride) : Math.max(target, phase - stride);
  state.selectedBasisPhase = Math.abs(target - next) < 1e-4 ? target : next;
  if (state.selectedBasisPhase !== target) {
    state.selectedBasisMoving = true;
    requestDraw();
  }
}

// The map is drawn heading-up: the live heading is trusted, or the map is still easing back from it.
function headingUpRendered() {
  return headingUpActive() || headingUpEasingOut() || Boolean(state.userHeading != null && state.userLocation);
}

// Drops the trusted compass heading. When the map is on screen at a heading it eases back to north-up over the
// same ease and duration rule as the entry (a snap with reduced motion, or while nobody can see it) instead of
// turning in a single frame; prepareCanvasForDraw advances it. A heading that returns mid-ease takes it over.
function dropCompassHeading() {
  const wasRendered = headingUpActive() && Number.isFinite(state.renderedNavigationHeading);
  const alreadyEasingOut = headingUpEasingOut();
  // The heading on screen. A flat map between redraws is the last drawn bitmap spun by CSS toward the live heading
  // (updateHeadingUpCanvasRotationTransform), so during a fast turn it is ahead of renderedNavigationHeading; the
  // ease starts from what is shown, not from the draw it lags. In 3D the heading is baked into every redraw, and
  // an entry ease or a free pan has no CSS spin.
  const spunByCss = wasRendered && tiltRotateXDeg() <= 0 && state.headingUpEntryAnim == null && !state.freePan
    && Number.isFinite(state.compassHeading);
  const shownHeading = spunByCss ? state.compassHeading : state.renderedNavigationHeading;
  beginAheadGrace();
  state.compassHeading = null;
  state.compassHeadingTarget = null;
  state.nearbyListHeading = null;
  state.headingUpEntryFitPending = false;
  const visible = typeof document === "undefined" || document.visibilityState !== "hidden";
  if (alreadyEasingOut) return;
  if (!wasRendered || !visible || prefersReducedMotion() || state.freePan) {
    state.renderedNavigationHeading = null;
    state.headingUpEntryAnim = null;
    // No ease will drive the direction arrows, so put them on north-up now, without the tilt's smoothing.
    updateOverviewDirectionArrows({ snap: true });
    updateCompassOverlay({ snap: true });
    return;
  }
  beginHeadingUpExit(shownHeading, spunByCss);
}

// Starts the ease of the drawn heading back to north-up from `shownHeading` (what is on screen; `spunByCss` when it
// is the live heading a flat map was spun to, so the radar cone starts from there). prepareCanvasForDraw advances it.
// Used when the compass is lost (dropCompassHeading) and when a place far from the forest takes over a heading-up
// Nearby map: both leave headingUpActive() false while the map is still drawn at a heading.
function beginHeadingUpExit(shownHeading, spunByCss) {
  const from = normalizeDegrees(shownHeading);
  const delta = shortestCompassDelta(from, 0);
  state.renderedNavigationHeading = from;
  state.headingUpEntryAnim = {
    from, to: 0, delta, exit: true,
    // The cone faces what is on screen (a CSS-spun flat map is ahead of the last draw), or none if it was not painted.
    coneHeading0: Number.isFinite(state.radarConeHeading) ? (spunByCss ? from : state.radarConeHeading) : null,
    coneAlpha0: state.radarConeAlpha,
    startTime: performance.now(),
    duration: headingUpEntryDurationMs(delta),
  };
  requestDraw();
}

// Runs the turn back to north-up on the clock of the camera move already under way, so the two land together (never
// quicker than the shortest turn). With no camera move it keeps its own duration.
function landHeadingUpExitWithCamera() {
  if (state.viewportAnimationTo == null) return;
  const anim = state.headingUpEntryAnim;
  const landsIn = cameraTweenRemainingMs(anim.startTime);
  anim.duration = Math.max(HEADING_UP_ENTRY_MIN_ANIMATION_MS, landsIn);
}

// Gentle at both ends (smootherstep): a cinematic start and landing rather than cubic's abrupt peak.
function headingUpEntryEase(progress) {
  return progress * progress * progress * (progress * (progress * 6 - 15) + 10);
}

// The fit left pending by a first heading that arrived mid camera move (beginSelectedHeadingUpEntry) is normally
// consumed by the compass loop's per-frame align. When the sensor went quiet first, the loop's settle call leaves
// it, and this draw (requested by that call) starts the eased fit instead: the loop is already gone, so no animator
// is handed the viewport as it exits (see the REVERTED note in startCompassSmoothing). While a move is still in
// flight it asks for the next frame, and ends the moment that move lands.
// Longest the pending entry fit keeps requesting a redraw per frame while a camera move is still in flight.
const HEADING_UP_ENTRY_FIT_WAIT_MS = 4000;

function consumePendingHeadingUpEntryFit() {
  if (!state.headingUpEntryFitPending) return;
  // The selection (or the heading) went before the move landed: the fit is moot, and a later selection must not
  // inherit it as an extra animated fit.
  if (!selectedNavigationHeadingUpActive()) {
    state.headingUpEntryFitPending = false;
    state.headingUpEntryFitWaitSince = null;
    return;
  }
  if (state.compassAnimationFrame != null) return;
  if (selectionCameraTransitionActive()) {
    // A move that never lands (a wedged tween) must not hold 60 fps redraws: stop asking after a few seconds. The
    // flag stays set, so the next draw anything else causes still consumes the fit once the move is over.
    const now = performance.now();
    if (state.headingUpEntryFitWaitSince == null) state.headingUpEntryFitWaitSince = now;
    if (now - state.headingUpEntryFitWaitSince < HEADING_UP_ENTRY_FIT_WAIT_MS) requestDraw();
    return;
  }
  state.headingUpEntryFitWaitSince = null;
  alignHeadingUpNavigationViewport();
}

function prepareCanvasForDraw() {
  // Whether the previous frame drove the chrome, kept as state so a path that drops the ease between frames (a free
  // pan clears it) still gets the one frame that lands the arrows on their north-up bearings.
  const chromeWasDriven = state.chromeDrivenLastFrame === true;
  // Before anything reads the position this frame: walk state.userLocation along the glide
  // set up by the last GPS fix (ingestLocationFix), so the camera, the fit, the route head
  // and the You marker all move together rather than stepping once a second.
  if (advanceLocationGlide()) requestDraw();
  dropFrameOverlapRect();
  _tiltProjectionCache = undefined;
  // A pivot release left from a pan is only ever drawn through a tilt: with 3D off it is dropped.
  if (state.freePanPivotRelease && !tiltActive()) state.freePanPivotRelease = null;
  _nearbyRenderOriginCache = undefined;
  _flatProjectionEpoch++;
  clearHeadingUpCanvasTransform();
  advanceSelectedBasis();
  reconcileFreePan();
  syncAheadView();
  syncWalkLean();
  consumePendingHeadingUpEntryFit();
  // A browse-origin slide is driven from here rather than by moveCamera: the camera
  // is re-derived from the interpolated origin every frame (see nearbyRenderOriginPoint),
  // which is what holds the walking-radius circle still while the map moves behind it.
  if (state.nearbyOriginTransition) {
    // The transition object lives for the slide itself. The frame the slide lands on is the last one
    // that runs the align below: nearbyRenderOriginPoint() has by then snapped from the interpolated
    // origin to the final one, and this one forced fit puts the camera on it, so the walking-radius
    // circle (which the slide exists to hold still) does not twitch as it lands. No later frames are
    // needed: the pins' own fade (markerGroupingPaused) carries the reveal.
    if (wideLegSlideFlying(state.nearbyOriginTransition)) {
      // The wide shot's first leg carries the origin across with the camera (nearbyOriginSlideProgress),
      // and the tween owns the camera, so there is nothing to align or drop until it lands.
      requestDraw();
    } else {
      const fading = nearbyRevealInProgress();
      if (!fading) state.nearbyOriginTransition = null;
      // The landing frame fits exactly: a scale already within the settle band of the fit would otherwise be
      // kept, leaving the camera wherever the slide's last drawn frame happened to be (a slow frame stops
      // short), so the same browse point framed a percent differently from one run to the next.
      alignHeadingUpNavigationViewport({ animate: false, force: true, landSlide: !fading });
      if (fading) requestDraw();
    }
  }
  advanceAheadView();
  advanceLandingTiltFit();
  advanceHeadingUpScaleEase();
  // The canvas size no longer depends on heading-up or tilt (see resizeCanvas), so nothing here
  // resizes it.
  if (state.userHeading != null) {
    state.renderedNavigationHeading = state.userHeading;
    state.headingUpEntryAnim = null;
    state.headingUpEntryFitPending = false;
  } else if (headingUpActive()) {
    if (headingUpEasingOut()) {
      // The heading came back while the map was easing to north: carry on from the heading it is drawn at to
      // the new live one (a fresh entry ease from there), so nothing steps.
      const drawn = state.renderedNavigationHeading;
      state.headingUpEntryAnim = null;
      // A return within half a degree of the drawn heading needs no turn, but a half-faded cone still needs its
      // short ease back to full strength (a minimum duration), or its strength would step.
      const coneFaded = Number.isFinite(state.radarConeAlpha) && state.radarConeAlpha < 0.999;
      if (Math.abs(shortestCompassDelta(drawn, state.compassHeading)) > 0.5 || coneFaded) {
        // The chrome carries on from where the exit left it (radarConeEase), so the cone and the arrows do not step.
        Object.assign(beginHeadingUpEntry(drawn, state.compassHeading, coneFaded ? 250 : 0), {
          fromExit: true, coneHeading0: state.radarConeHeading, coneAlpha0: state.radarConeAlpha,
        });
      }
    }
    if (state.freePan && Number.isFinite(state.freePanHeading)) {
      state.headingUpEntryAnim = null;
      state.renderedNavigationHeading = state.freePanHeading;
    } else if (state.headingUpEntryAnim != null) {
      const anim = state.headingUpEntryAnim;
      const progress = Math.min(1, (performance.now() - anim.startTime) / anim.duration);
      // Aim at the live heading each frame (the user may still be turning), from the fixed start, so the
      // landing frame is exactly the live heading and never steps. The turn's direction is kept stable
      // if the live heading crosses the half-turn point.
      let delta = shortestCompassDelta(anim.from, state.compassHeading);
      if (delta - anim.delta > 180) delta -= 360;
      else if (delta - anim.delta < -180) delta += 360;
      anim.delta = delta;
      if (progress >= 1) {
        state.headingUpEntryAnim = null;
        state.renderedNavigationHeading = normalizeDegrees(state.compassHeading);
      } else {
        state.renderedNavigationHeading = normalizeDegrees(anim.from + delta * headingUpEntryEase(progress));
        requestDraw();
      }
    } else if (state.renderedNavigationHeading === null) {
      // Heading-up (re-)activation, including the first trusted compass heading of the session (the selected-
      // place camera move is started by alignHeadingUpNavigationViewport; this keeps the turn eased even when
      // that was held off):
      // ease in from the north-up map that was on screen to the current heading (a snap with reduced motion).
      const targetHeading = normalizeDegrees(state.compassHeading);
      if (beginSelectedHeadingUpEntry()) {
        requestDraw();
      } else if (!prefersReducedMotion() && Math.abs(shortestCompassDelta(0, targetHeading)) > 0.5) {
        state.renderedNavigationHeading = 0;
        beginHeadingUpEntry(0, targetHeading);
        requestDraw();
      } else {
        state.renderedNavigationHeading = targetHeading;
      }
    } else {
      state.renderedNavigationHeading = normalizeDegrees(state.compassHeading);
    }
  } else if (headingUpEasingOut() && !state.freePan) {
    const anim = state.headingUpEntryAnim;
    const progress = Math.min(1, (performance.now() - anim.startTime) / anim.duration);
    if (progress >= 1) {
      state.headingUpEntryAnim = null;
      state.renderedNavigationHeading = null;
    } else {
      state.renderedNavigationHeading = normalizeDegrees(anim.from + anim.delta * headingUpEntryEase(progress));
      requestDraw();
    }
    state.headingUpEntryFitPending = false;
  } else if (Number.isFinite(state.renderedNavigationHeading) && Number.isFinite(state.compassHeading)
    && state.userLocation && !state.freePan && !prefersReducedMotion() && (typeof document === "undefined" || document.visibilityState !== "hidden")) {
    // The compass is still live but the screen that opened does not follow it (a town, the all-places map, a walk, a
    // forest-wide survey, or the visitor is off the map): ease back to north-up like a lost heading does, landing with
    // the camera move that opens it, rather than turning in one frame. The location going away keeps its snap.
    // A free pan is drawn at its own heading with no CSS spin, and whatever opened has already ended the pan.
    const spunByCss = !(state.renderedTiltRotateXDeg > 0) && state.headingUpEntryAnim == null && !state.renderedFreePan;
    beginHeadingUpExit(spunByCss ? state.compassHeading : state.renderedNavigationHeading, spunByCss);
    landHeadingUpExitWithCamera();
    state.headingUpEntryFitPending = false;
  } else {
    state.renderedNavigationHeading = null;
    state.headingUpEntryAnim = null;
    state.headingUpEntryFitPending = false;
  }
  // The draw that follows projects every main-canvas point through this angle; record it so
  // later overlay-only frames can tell whether the terrain still matches (tiltRenderStale).
  state.renderedTiltRotateXDeg = tiltRotateXDeg();
  state.renderedFreePan = Boolean(state.freePan);
  // The arrows follow the heading just drawn, once per frame (and on the landing frame, when the ease has just
  // cleared, so they land on their north-up bearings in the same frame as the map).
  const chromeDriven = chromeFollowsDrawnHeading();
  if (chromeWasDriven || chromeDriven) {
    updateOverviewDirectionArrows();
    updateCompassOverlay();
  }
  state.chromeDrivenLastFrame = chromeDriven;
  syncAheadHint();
}

function updateHeadingUpCanvasRotationTransform() {
  syncNorthButton();
  if (state.headingUpEntryAnim != null) return false; // entry animation loop interpolates renderedNavigationHeading each frame
  if (!headingUpActive()) {
    clearHeadingUpCanvasTransform();
    return false;
  }
  if (!Number.isFinite(state.renderedNavigationHeading)) {
    // The last draw predates the first compass reading, so there is no drawn heading for a CSS
    // delta to spin from. Without a redraw nothing else asks for one once the camera has
    // settled -- the 3D path used to, by redrawing every frame -- and the map stayed north-up
    // while the radar turned. prepareCanvasForDraw sets the heading on that draw.
    clearHeadingUpCanvasTransform();
    requestDraw();
    return false;
  }
  const renderedRotation = -normalizeDegrees(state.renderedNavigationHeading);
  const currentRotation = currentNavigationMapRotationDegrees();
  const delta = shortestCompassDelta(renderedRotation, currentRotation);
  // Pivots on the camera origin, not the GPS fix: the CSS delta rotation has to spin the
  // canvas around whatever point the viewport transform anchored at the focus, or a browse
  // anchor's ring would swing across the screen as the compass turns.
  const originWorld = cameraOriginPoint();
  if (!originWorld) {
    clearHeadingUpCanvasTransform();
    return false;
  }
  const origin = rawWorldToScreen(originWorld);
  const dpr = pixelRatio();
  const originCss = `${origin.x / dpr}px ${origin.y / dpr}px`;
  els.canvas.style.transformOrigin = originCss;
  if (tiltRotateXDeg() > 0) {
    // No CSS perspective()/rotateX() any more — tilt is baked into the drawn pixels by
    // worldToScreen. That also retires the inter-frame shortcut used in the flat case
    // below (spin the finished bitmap by the heading delta instead of redrawing):
    // rolling an already-perspective image around the pivot is not the same as
    // re-projecting the ground at the new heading, and would visibly roll the horizon.
    // Redraw instead. It is requestAnimationFrame-coalesced, and in 3D the main canvas
    // carries terrain only (pins move to the overlay), so it stays one cheap draw per
    // frame for as long as the compass is actually moving.
    els.canvas.style.transform = "";
    if (Math.abs(delta) > 0.01) requestDraw();
  } else {
    els.canvas.style.transform = Math.abs(delta) < 0.01 ? "" : `rotate(${delta}deg)`;
  }
  // Overlay stays flat — pin positions are projected via worldToScreenForOverlayTilted
  // so they appear upright (billboard) rather than lying flat on the tilted surface.
  if (els.overlayCanvas) {
    els.overlayCanvas.style.transformOrigin = "";
    els.overlayCanvas.style.transform = "";
  }
  return true;
}

// True while the camera should keep re-framing the user and the selected target on its own
// (GPS follow, resize). Deliberately false once the user has moved the camera by hand: per
// spec "Expand from minimized: recenter *once*", the follow is a correction, not a lock.
// It used to have no such escape hatch, so with a selection open and the inspector expanded
// the map simply could not be panned or zoomed -- every gesture was answered by an
// immediate re-fit back to where it started.
function shouldAutoRepositionSelection() {
  if (manualCameraOverrideActive()) return false;
  return Boolean(state.userLocation && selectedCompassTarget());
}

function manualCameraOverrideActive() {
  return Boolean(state.selected) && state.manualCameraOverrideFor === state.selected;
}

// Records that the user has taken the camera into their own hands for the current
// selection. Heading-up modes are exempt: those genuinely do lock the viewport to a fitted
// target (see zoomAt below), so there is no manual position to preserve.
function markManualCameraOverride() {
  if (typeof headingUpActive === "function" && headingUpActive()) return;
  state.manualCameraOverrideFor = state.selected;
}

// Hands the camera back to the app wherever a deliberate app-driven framing happens (a new
// selection, expanding the inspector, returning to Nearby), so the follow resumes instead
// of staying frozen on a pan the user made earlier.
function clearManualCameraOverride() {
  state.manualCameraOverrideFor = null;
}

// How much bigger than the straight line a real walking route's bounding box tends to be.
// While the routing graph is still building, selectedRoutePoints can only return the
// straight-line [user, destination] fallback, so fitting it exactly zooms in further than the
// eventual routed line needs -- which is then visible as a zoom-in immediately followed by a
// corrective zoom-out once the graph lands.
//
// Measured over 400 routed tree-to-tree pairs (120m-1.5km apart) against the real
// local-roads/local-paths datasets, as the ratio between the straight-line fit scale and the
// true routed fit scale: median 1.04, p75 1.12, p90 1.25, p95 1.40. Fitting with this much
// slack up front therefore leaves the finished route already inside the viewport for ~90% of
// selections, so ensureRoutingGraph's re-fit finds nothing near an edge and stays a no-op --
// one smooth movement instead of two. The remaining tail still gets corrected by that re-fit.
const ROUTE_UNKNOWN_FIT_SLACK = 1.25;
// A walk filling less of the visible map than this, both across and down, is framed again as the walker goes.
const SELECTION_FOLLOW_MIN_FILL = 0.6;
// ...and only if framing it again would bring the map in by at least this much. A small walk can stay under the fill
// above however it is framed (the closest-view ceiling, a short strip of map, the slack above), and a refit that
// changes next to nothing only reads as the map twitching. It must exceed ROUTE_UNKNOWN_FIT_SLACK.
const SELECTION_FOLLOW_MIN_ZOOM_GAIN = 1.3;

function ensureUserAndSelectionVisible(options = {}) {
  const target = selectedCompassTarget();
  if (!target) return;
  // force:true is an app-driven framing (a new selection, the first-load reveal, expanding
  // the inspector) and therefore also the point at which the app takes the camera back.
  // Unforced calls are the GPS follow, which must not fight a camera the user has moved by
  // hand -- the watchPosition handler calls this on every fix, so without this check a
  // panned-away map was dragged back to the fit roughly once a second.
  // A free-panned selection (its heading was lost mid-pan, so the anchored follow is off) is the user's own view
  // too: the unforced follow stands down, and a forced fit is the camera going back, which ends the pan.
  if (options.force) {
    endFreePan();
    clearManualCameraOverride();
  } else if (state.freePan || manualCameraOverrideActive()) return;
  const shouldAnimate = options.animate !== false;

  // No shared location: there is no origin to fit the selection against, so the view simply centres
  // on the selected place (no route, no walking distance, no direction arrow).
  if (!canGuideToPlaces()) {
    if (target.point) {
      // Never open deeper than the forest-wide base: keeping whatever scale the camera had (at boot,
      // the deepest zoom) left the place alone in an empty, over-zoomed view.
      // Open at about 1.2 km across the visible map, measured from the place itself: the forest-wide
      // base is too far out, and the deepest zoom leaves the place alone in an empty view.
      const focusRect = bestVisibleCanvasRect({ assumeInspectorOpen: true });
      const metresPerDegreeLon = 111320 * Math.cos(target.latitude * Math.PI / 180);
      const origin = projectLonLat(target.longitude, target.latitude);
      const eastOneKm = projectLonLat(target.longitude + 1000 / metresPerDegreeLon, target.latitude);
      const worldPerKm = Math.abs(eastOneKm.x - origin.x);
      const targetScale = focusRect.width / (worldPerKm * 1.2);
      // Centre in the same visible area the scale was sized against. The whole canvas's centre
      // sits under the expanded inspector panel on a phone, which hid the place it had opened.
      // The scale travels with the move (a snap here, with the old centre still in place, swung the place far
      // off the map for the first frames of an animated move).
      centerViewportOnPointsKeepScale([target.point], { ...options, scale: targetScale, focusVisibleArea: true, assumeInspectorOpen: true });
    }
    return;
  }
  if (!state.userLocation) return;

  let pointsToFit = [state.userLocation.point];

  // If a route is being displayed (navigating to a tree/place), include all route points
  // so the viewport fits the entire path, not just the origin and destination.
  // selectedRoutePoints returns the walking route via roads/paths, which may extend
  // significantly beyond the straight-line destination.
  // selectedRoutePoints falls back to the straight line whenever the graph is not ready yet,
  // so what we are fitting is then an under-estimate of the real route (see the constant above).
  let routeIsFallback = false;
  if (target.point && typeof selectedRoutePoints === "function") {
    const routePoints = selectedRoutePoints(target);
    // Only while the graph is still resolving. ensureRoutingGraph's catch also sets
    // routingGraphReady with routingGraph left null (it deliberately does not retry), and
    // in that state the straight line IS the final route -- so testing the graph object
    // here kept the detour slack on every selection for the rest of the session, leaving
    // the view permanently ~25% looser than it should be.
    routeIsFallback = !state.routingGraphReady;
    if (routePoints && routePoints.length > 0) {
      pointsToFit.push(...routePoints);
    }
  } else if (state.selected && state.selected.type === "path" && target.segments) {
    // For path selections (e.g., forest boundaries), include all segment points
    for (const segment of target.segments) pointsToFit.push(...segment);
  } else if (target.point) {
    // Fallback: just the destination point
    pointsToFit.push(target.point);
  }

  // On GPS-triggered calls (no force flag), check if animation is needed.
  // Only animate if ANY point is near the visible area edge, preventing jarring
  // invisible viewport jumps when points are already comfortably visible.
  // Uses the ACTUAL inspector state (not assumeInspectorOpen) so mobile
  // navigation — where the inspector is collapsed — fills the larger available area.
  const focusRect = bestVisibleCanvasRect({
    assumeInspectorOpen: Boolean(options.assumeInspectorOpen),
  });
  let minZoomGain = 0;
  if (!options.force && shouldAnimate) {
    const edgeMargin = Math.min(focusRect.width, focusRect.height) * 0.14;

    // Check if ANY point is near the edge (needs animation) vs ALL points are safe
    const anyNearEdge = pointsToFit.some((pt) => {
      const s = worldToScreen(pt);
      const nearLeft = s.x < focusRect.x + edgeMargin;
      const nearRight = s.x > focusRect.x + focusRect.width - edgeMargin;
      const nearTop = s.y < focusRect.y + Math.max(edgeMargin, pt === target.point ? selectedFitTopRoomPx(focusRect) : 0);
      const nearBottom = s.y > focusRect.y + focusRect.height - edgeMargin;
      return nearLeft || nearRight || nearTop || nearBottom;
    });

    // Nor may the walk be left as a speck: walking up to the place, the map comes back in.
    const screen = pointsToFit.map((pt) => worldToScreen(pt));
    const fill = Math.max(
      (Math.max(...screen.map((s) => s.x)) - Math.min(...screen.map((s) => s.x))) / focusRect.width,
      (Math.max(...screen.map((s) => s.y)) - Math.min(...screen.map((s) => s.y))) / focusRect.height,
    );

    if (!anyNearEdge) {
      if (fill >= SELECTION_FOLLOW_MIN_FILL) return;
      minZoomGain = SELECTION_FOLLOW_MIN_ZOOM_GAIN;
    }
  }

  // See minSelectionFitScale: the scale at which MIN_SELECTION_VIEW_METRES fills the shorter
  // side of the focus rect, overriding fitToPoints' own 220x-of-base ceiling for this fit alone.
  const maxScale = minSelectionFitScale(focusRect, state.userLocation.latitude, DEFAULT_FIT_PADDING_PX * pixelRatio());

  fitToPoints(pointsToFit, false, {
    focusVisibleArea: true,
    animate: shouldAnimate,
    cinematic: Boolean(options.cinematic),
    deliberate: Boolean(options.deliberate),
    skipIfScaleUnchanged: Boolean(options.skipIfScaleUnchanged),
    minZoomGain,
    durationMs: options.durationMs || 800,
    topRoomPx: selectedFitTopRoomPx(focusRect),
    minScale: state.baseFitScale > 0 ? state.baseFitScale : undefined,
    maxScale: maxScale > 0 ? maxScale : undefined,
    boundsSlack: routeIsFallback ? ROUTE_UNKNOWN_FIT_SLACK : 1,
    // Callers that have just expanded the inspector must opt in: its max-height transition
    // (180ms, css/inspector.css) has not run yet, so measuring now reports the minimized
    // footprint and the bottom of the route ends up behind the finished sheet.
    assumeInspectorOpen: Boolean(options.assumeInspectorOpen),
  });
}

// Building the regional routing graph is lazy and takes seconds (see ensureRoutingGraph in
// js/loader.js), so the viewport fit that ran the moment a selection was made could only see
// whatever selectedRoutePoints could return *then* -- which, with the graph still building,
// is the straight-line [user, destination] fallback. A route that actually winds via mapped
// roads/paths is routinely far longer than that crow-flies line (the ~230m-straight /
// ~548m-walked case this was reported for), so by the time the real route is drawn it can
// run well outside the fitted viewport or sit behind the inspector.
//
// ensureRoutingGraph calls this from its completion handler, as the viewport counterpart to
// the updateSelectedDetailFields() call that fixes the equally stale distance/walk-time chip.
//
// Deliberately NOT forced: ensureUserAndSelectionVisible's own near-edge check then makes
// this a no-op whenever the real route already sits comfortably on screen, so a settled map
// is never yanked out from under someone seconds after they selected something. The wait for
// any in-flight viewport animation exists because that near-edge check reads the live
// viewport -- judging it against a half-way-through animation frame would both give the wrong
// answer and retarget an animation mid-flight.
const ROUTING_REFIT_MAX_WAIT_FRAMES = 90;

function refitSelectionAfterRoutingGraphReady() {
  let framesWaited = 0;

  const run = () => {
    if (!state.userLocation || !selectedCompassTarget()) return;
    // A map the user has panned away stays where they left it; the route's marks travel with it.
    if (state.freePan) return;
    if (state.viewportAnimationTo != null && framesWaited < ROUTING_REFIT_MAX_WAIT_FRAMES) {
      framesWaited += 1;
      requestAnimationFrame(run);
      return;
    }
    // Heading-up navigation has its own camera (anchor + rotation aware); going through
    // ensureUserAndSelectionVisible there would be overwritten by the next compass frame.
    if (selectedNavigationHeadingUpActive()) {
      const focusRect = bestVisibleCanvasRect();
      const margin = headingUpFitMarginPx(focusRect);
      const routeNeedsRefit = selectedNavigationTargetPoints().some((point) => {
        const screen = worldToScreen(point);
        return screen.x < focusRect.x + margin
          || screen.x > focusRect.x + focusRect.width - margin
          || screen.y < focusRect.y + margin
          || screen.y > focusRect.y + focusRect.height - margin;
      });
      if (!routeNeedsRefit) return;
      alignHeadingUpNavigationViewport({ animate: true, durationMs: 520, force: true });
      return;
    }
    ensureUserAndSelectionVisible({ animate: true, durationMs: 520, skipIfScaleUnchanged: true });
  };

  run();
}

// The walking radius in world/projected units (same units as state.viewport.scale
// multiplies against). Shared by maxScaleForRadiusVisible (the centred, non-heading-up
// fit) and walkingRadiusCirclePoints (the heading-up fit) so both agree on how big the
// radius actually is.
function walkingRadiusWorldUnits() {
  const origin = nearbyOrigin();
  if (!origin) return 0;
  const radiusMetres = walkingDistanceToMetres(state.walkingDistanceMinutes);
  const edgeWorld = projectLonLat(
    origin.longitude + (radiusMetres / (111320 * Math.cos(origin.latitude * Math.PI / 180))),
    origin.latitude
  );
  return Math.abs(edgeWorld.x - origin.point.x);
}

// Metres represented by one world-projection unit (projectLonLat's x/y) at a given
// latitude. The projection is locally conformal (see projectLonLat), so this single
// figure applies equally to both axes -- same 111320*cos(lat) constant
// walkingRadiusWorldUnits() above already uses for the reverse conversion, kept as a
// named, independently-testable helper for any metres<->world-unit conversion.
function metresPerWorldUnit(latitudeDegrees) {
  return 111320 * Math.cos(latitudeDegrees * Math.PI / 180);
}

function metresToWorldUnits(metres, latitudeDegrees) {
  return metres / metresPerWorldUnit(latitudeDegrees);
}

// The tightest view a selected-destination fit (ensureUserAndSelectionVisible, flat; and
// maxHeadingUpNavigationScale, heading-up) will ever ask for: the scale at which this many
// real-world metres fill the shorter side of the focus rect. A destination a few metres from
// the user (reported from the field: "0 m" and "19 m" entries at the top of the Nearby list)
// has a bounding box small enough that fitToPoints' shared 220x-of-base ceiling
// (applyBoundsToViewport's baseFitScaleForCap, also the one maxScaleForHeadingUpPoints leaves
// to its own callers) is the only thing stopping the fit asking for an absurd scale -- but
// landing on that shared ceiling is itself the bug here: on this dataset it only zooms in
// enough to show a bit over a kilometre across the screen (baseFitScale is forest-wide), so a
// 19 m gap rendered as two pins a dozen screen pixels apart in the middle of an otherwise
// empty, still forest-wide-looking view -- reading as "very zoomed out" despite being at the
// camera's hardest possible zoom-in, on both the flat and heading-up fits alike. That shared
// ceiling exists for a different reason (matching what a manual pinch-zoom can reach, and
// stopping a near-coincident cluster's fit asking for literally infinite scale) and is
// deliberately left alone for every other caller of fitToPoints/maxScaleForHeadingUpPoints;
// this override says instead what a selected-destination view should show at minimum,
// regardless of how close the destination is.
const MIN_SELECTION_VIEW_METRES = 120;

function minSelectionFitScale(focusRect, latitudeDegrees, paddingPx = 0) {
  const minViewWorldUnits = metresToWorldUnits(MIN_SELECTION_VIEW_METRES, latitudeDegrees);
  if (!(minViewWorldUnits > 0)) return Infinity;
  const availablePx = Math.min(focusRect.width, focusRect.height) - paddingPx * 2;
  return availablePx > 0 ? availablePx / minViewWorldUnits : Infinity;
}

// The centred, north-up counterpart to maxNearbyHeadingUpScale: the largest scale that
// still leaves the whole walking-radius circle inside focusRect. Uses the same
// headingUpFitMarginPx() inset the heading-up fit does, so the flat fit (boot reveal,
// Settings walking-radius change) and the heading-up fit frame the circle at the same
// size -- a smaller inset here read as the map jumping a step wider the moment a compass
// heading arrived and the heading-up fit took over.
function maxScaleForRadiusVisible(focusRect) {
  if (!state.userLocation) return Number.POSITIVE_INFINITY;
  const worldRadius = walkingRadiusWorldUnits();
  if (worldRadius <= 0) return Number.POSITIVE_INFINITY;
  const availableHalf = Math.min(focusRect.width / 2, focusRect.height / 2) - headingUpFitMarginPx(focusRect);
  if (availableHalf <= 0) return Number.POSITIVE_INFINITY;
  return availableHalf / worldRadius;
}

// The default Nearby framing (no selection, no tilt): the walking-radius circle touches the left and
// right edges of the visible map and sits on the bottom edge, leaving the strip above it free so the
// label can poke up into it. The radius is the width fit, or the height fit when the map is shorter
// than that allows (landscape), so the whole circle always stays on screen. Returns the scale and the
// screen point the ring's centre should land on; the caller places `worldPoint` there. `scaleFactor`
// lets the boot reveal start a little wider or tighter than the final frame.
const RADIUS_FRAME_EDGE_INSET_PX = 6;
const RADIUS_FRAME_TOP_LABEL_ROOM_PX = 44;

// Pitch (degrees past TILT_BETA_THRESHOLD) over which the level frame above hands over to the tilted fit. The
// two solve the same circle differently (a 6px bottom inset against the heading-up margin and a centred
// anchor), so switching at the threshold stepped the zoom a few percent and the "You" marker about 50px in one
// frame. Level (beta at or under the threshold) is unchanged, and so is any pitch past the band.
const TILT_FLAT_FRAME_BLEND_DEG = 14;

// 1 while level (tilt inactive), easing to 0 across TILT_FLAT_FRAME_BLEND_DEG of pitch past the threshold.
function flatNearbyFrameWeight() {
  if (!tiltActive()) return 1;
  const t = (state.tiltBetaSmoothed - TILT_BETA_THRESHOLD) / tiltTuned("blend", TILT_FLAT_FRAME_BLEND_DEG);
  if (!(t < 1)) return 0;
  const eased = t * t * (3 - 2 * t);
  return 1 - Math.max(0, eased);
}

function bottomEdgeRadiusFrame(focusRect, scaleFactor = 1) {
  const worldRadius = walkingRadiusWorldUnits();
  if (!(worldRadius > 0)) return null;
  const px = pixelRatio();
  const edgeInset = RADIUS_FRAME_EDGE_INSET_PX * px;
  const topRoom = RADIUS_FRAME_TOP_LABEL_ROOM_PX * px;
  const radiusPx = Math.min(
    focusRect.width / 2 - edgeInset,
    (focusRect.height - edgeInset - topRoom) / 2,
  ) * scaleFactor;
  if (!(radiusPx > 0)) return null;
  return {
    scale: radiusPx / worldRadius,
    centreX: focusRect.x + focusRect.width / 2,
    centreY: focusRect.y + focusRect.height - edgeInset - radiusPx,
  };
}

// A ring of points approximating the walking-radius circle around the user, in world
// coordinates. Feeding these through the same maxScaleForHeadingUpPoints() bounding-box
// math used for selected navigation keeps the radius fit consistent with map rotation, the
// heading-up anchor, and the tilt behind-heading exclusion, instead of duplicating that
// geometry with a separate formula.
//
// 64 samples, not 16: a circle's fit is heading-independent in principle, so as you turn on
// the spot the Nearby camera should hold perfectly still. What breaks that is polygon
// sampling error -- whichever sample happens to land nearest the constraining edge changes
// as the ring rotates, by roughly (1 - cos(pi/count)): 1.9% at 16 samples, 0.12% at 64. The
// extra points cost one cheap arithmetic pass each in a fit that runs once per compass
// frame, and buy a fit that no longer wobbles (and a circle no longer clipped by up to 2%).
function walkingRadiusCirclePoints(count = 64, useFinalBrowseState = false) {
  const point = useFinalBrowseState
    ? ((nearbyOrigin() && nearbyOrigin().point) || null)
    : nearbyRenderOriginPoint();
  if (!point) return [];
  const worldRadius = walkingRadiusWorldUnits();
  if (worldRadius <= 0) return [];
  const points = [];
  for (let i = 0; i < count; i++) {
    const theta = (i / count) * Math.PI * 2;
    points.push({
      x: point.x + worldRadius * Math.cos(theta),
      y: point.y + worldRadius * Math.sin(theta),
    });
  }
  return points;
}

function centerOverviewOnUserLocation(options = {}) {
  if (!state.userLocation) return;
  if (state.selected && !secondaryScreenActive()) return;
  const requestedScale = Number.isFinite(options.scale) ? options.scale : state.viewport.scale;

  const focusRect = options.focusVisibleArea
    ? bestVisibleCanvasRect({ assumeInspectorOpen: true })
    : visibleCanvasRect();
  const targetScale = Math.min(requestedScale, maxScaleForRadiusVisible(focusRect));
  const focusCenter = {
    x: focusRect.x + focusRect.width / 2,
    y: focusRect.y + focusRect.height / 2,
  };
  const targetViewport = {
    scale: targetScale,
    tx: focusCenter.x - state.userLocation.point.x * targetScale,
    ty: focusCenter.y - state.userLocation.point.y * targetScale,
  };

  if (options.animate) {
    moveCamera(
      targetViewport,
      options.durationMs || OVERVIEW_TARGETS_DEFAULT_ANIMATION_MS,
      undefined,
      { cinematic: Boolean(options.cinematic), deliberate: Boolean(options.deliberate), focusPoint: { x: focusRect.x + focusRect.width / 2, y: focusRect.y + focusRect.height / 2 } },
    );
    return;
  }

  stopViewportAnimation();
  state.viewport.scale = targetViewport.scale;
  state.viewport.tx = targetViewport.tx;
  state.viewport.ty = targetViewport.ty;
  requestDraw();
}

function centerViewportOnPointsKeepScale(points, options = {}) {
  if (!Array.isArray(points) || points.length === 0) return;
  const validPoints = points.filter((point) => point && Number.isFinite(point.x) && Number.isFinite(point.y));
  if (!validPoints.length) return;

  const bounds = validPoints.reduce((next, point) => expandBounds(next, point), {
    minX: Infinity,
    minY: Infinity,
    maxX: -Infinity,
    maxY: -Infinity,
  });

  const centerWorld = {
    x: (bounds.minX + bounds.maxX) / 2,
    y: (bounds.minY + bounds.maxY) / 2,
  };

  const focusRect = options.focusVisibleArea
    ? bestVisibleCanvasRect({ assumeInspectorOpen: Boolean(options.assumeInspectorOpen) })
    : visibleCanvasRect();
  const focusCenter = {
    x: focusRect.x + focusRect.width / 2,
    y: focusRect.y + focusRect.height / 2,
  };

  const scale = Number.isFinite(options.scale) ? options.scale : state.viewport.scale;
  const targetViewport = {
    scale,
    tx: focusCenter.x - centerWorld.x * scale,
    ty: focusCenter.y - centerWorld.y * scale,
  };

  if (options.animate) {
    // deliberate only so that it snaps under reduced motion; this pan never takes the deliberate arc.
    moveCamera(targetViewport, options.durationMs || 420, undefined, { deliberate: Boolean(options.deliberate) && prefersReducedMotion() });
    return;
  }

  stopViewportAnimation();
  state.viewport.scale = scale;
  state.viewport.tx = targetViewport.tx;
  state.viewport.ty = targetViewport.ty;
  requestDraw();
}

// The all-walks page frames the forest in the whole map the sheet leaves (no pin headroom: its lines carry no pins) with a small margin,
// so the forest fills the visible map; the fill-screen floor still applies.
const WALKS_PAGE_FIT_PADDING_PX = 16;
function walksPageFocusRect() {
  return bestVisibleCanvasRect({ assumeInspectorOpen: true });
}

// The visible map area (canvas minus the inspector panel or sheet) less the pin headroom at the top.
function surveyFocusRect() {
  const rect = bestVisibleCanvasRect({ assumeInspectorOpen: true });
  const head = Math.min(SURVEY_PIN_HEADROOM_PX * pixelRatio(), rect.height / 4);
  return { x: rect.x, y: rect.y + head, width: rect.width, height: rect.height - head };
}

// The address is the forest-wide places map but the towns it frames are not in yet: the camera stays on the whole forest
// until they are, never on the reader.
function townsMapStillComing() {
  return onTownsPage() && !loadedTowns();
}

function ensureOverviewTargetsVisible(options = {}) {
  if (!state.dataLoaded || townsMapStillComing()) return;
  if ((options.force || options.deliberate) && tiltFlatScreenActive()) easeHeldHeadingForFit();
  // Too far from the forest, Nearby lies over the whole of it, framed as the towns map is.
  const wholeForest = state.townChoosing || (nearbyTooFar() && !state.selected && loadedTowns());
  if (wholeForest) {
    // The forest-wide towns map frames every town; it needs no location and no heading-up anchor.
    if (options.deliberate) state.townsCameraMoved = false;
    fitToPoints(allTownsFitPoints(), false, {
      focusVisibleArea: true,
      assumeInspectorOpen: true,
      fillScreen: true,
      animate: Boolean(options.animate),
      deliberate: Boolean(options.deliberate),
      durationMs: options.durationMs || OVERVIEW_TARGETS_DEFAULT_ANIMATION_MS,
      padding: OVERVIEW_FIT_PADDING_PX,
    });
    return;
  }
  // A town and the all-walks page are framed by their own bounds, with or without a location.
  if (!state.userLocation && !townFrameScope() && !walksPageSurvey()) return;
  if (state.selected && !secondaryScreenActive()) return;
  if (state.clusterZoomed) return;
  // A panel the reader folded stays folded, and the map is framed round it.
  if (state.panelFolded) options = { ...options, assumeInspectorOpen: false };
  else setInspectorMinimized(false);

  if (communityFramesOwnMarksOnly()) {
    fitCommunityOwnMarks(options);
    return;
  }

  if (nearbyNavigationAnchorActive()) {
    alignHeadingUpNavigationViewport({
      ringOnly: Boolean(options.ringOnly),
      animate: Boolean(options.animate),
      cinematic: Boolean(options.cinematic),
      deliberate: Boolean(options.deliberate),
      durationMs: options.durationMs || OVERVIEW_TARGETS_DEFAULT_ANIMATION_MS,
      force: Boolean(options.force),
      exact: Boolean(options.exact),
      stagePanThenZoom: Boolean(options.stagePanThenZoom),
      // Opened just above, unless the reader folded it.
      assumeInspectorOpen: !state.panelFolded,
    });
    return;
  }

  // North-up fallback (a real selection while a secondary screen is open, so the
  // heading-up anchor above does not apply): same points, fitted as a plain bounding box.
  const prevRingOnly = _ringOnlyFit;
  _ringOnlyFit = Boolean(options.ringOnly) || prevRingOnly;
  let points;
  try { points = nearbyCameraFitPoints(); } finally { _ringOnlyFit = prevRingOnly; }

  if (points.length) {
    if (townFrameScope() && !townFocusLive) scheduleTownFrameCheck();
    // A survey framed again is no longer where the reader put it, so a later panel resize may move it.
    if (radiusOffSurvey()) state.surveyCameraMovedFor = null;
    fitToPoints(points, false, {
      focusVisibleArea: true,
      assumeInspectorOpen: true,
      animate: Boolean(options.animate),
      cinematic: Boolean(options.cinematic),
      deliberate: Boolean(options.deliberate),
      durationMs: options.durationMs || OVERVIEW_TARGETS_DEFAULT_ANIMATION_MS,
      // A survey frames the category's own box (every point, see categorySurveyFramePoints) with the default
      // breathing room, extra room above for the pins, and no scale floor.
      customFocusRect: townFrameScope() ? townFocusRect() : walksPageSurvey() ? walksPageFocusRect() : radiusOffSurvey() ? surveyFocusRect() : undefined,
      // The all-walks page stays at the scale where the forest fills the map; other surveys frame every point they hold.
      fillScreen: walksPageSurvey() || undefined,
      // A town frames its whole bounds, which the walking-radius scale floor would clip on a phone.
      minScale: radiusOffSurvey() || townFrameScope() ? undefined
        : state.baseFitScale > 0 ? Math.max(state.baseFitScale, expandedClusterMinScale() || 0) : undefined,
      padding: walksPageSurvey() ? WALKS_PAGE_FIT_PADDING_PX : radiusOffSurvey() ? DEFAULT_FIT_PADDING_PX : OVERVIEW_FIT_PADDING_PX,
      // An expanded group may need more zoom than the pinch ceiling fitToPoints applies when it is given none.
      // So may the few places chosen on a town, to stand apart.
      maxScale: expandedClusterMinScale() > 0 ? Math.max(state.baseFitScale * 220, expandedClusterMinScale())
        : townFrameScope() && townChosenPoints(townFrameScope()) ? clusterTapScaleCeiling() : undefined,
    });
  } else {
    // No radius circle to frame (no origin, or a zero radius). Centre on the user and
    // leave the scale alone rather than fitting nothing.
    centerOverviewOnUserLocation({
      animate: Boolean(options.animate),
      cinematic: Boolean(options.cinematic),
      deliberate: Boolean(options.deliberate),
      durationMs: options.durationMs || OVERVIEW_TARGETS_DEFAULT_ANIMATION_MS,
      focusVisibleArea: true,
    });
  }
}

// Links shared before treeHashKey moved to recordNumber carry the old, unprefixed id/tag-based
// key. Those are still accepted -- but only once no record-number key has matched, and never for
// a key that is ambiguous under the old scheme ("0" matched 6,504 trees), which would otherwise
// resolve to an arbitrary one of them.
function findTreeByHashKey(key) {
  const normalized = normalizeTreeNumber(key);
  if (!normalized) return null;
  for (const tree of state.trees) {
    if (treeHashKey(tree) === normalized) return tree;
  }
  let legacyMatch = null;
  for (const tree of state.trees) {
    const legacyKeys = [tree.id, tree.tagNumber, tree.nationalDatabaseTagNumber];
    if (!legacyKeys.some((value) => value != null && value !== "" && normalizeTreeNumber(value) === normalized)) continue;
    if (legacyMatch) return null;
    legacyMatch = tree;
  }
  return legacyMatch;
}

function findPlaceByHashKey(key) {
  const probe = String(key).trim().toLowerCase();
  for (const place of state.landmarks) {
    if (placeHashKey(place).toLowerCase() === probe
      || (place.aliasIds || []).some((id) => `id:${id}`.toLowerCase() === probe)) return place;
  }
  return null;
}

// The live feed gives many collars no serial number, so a cow is named "Cow" and told apart by where it stands.
// How far a cow is taken to have wandered between two position refreshes and still be the same animal.
const COW_SAME_ANIMAL_METRES = 150;

function cowHasSerial(cow) {
  return cow.serialNo !== undefined && cow.serialNo !== null && cow.serialNo !== "";
}

function cowName(cow) {
  return cowDisplayName(cow);
}

function cowKey(cow) {
  return cowHasSerial(cow)
    ? `cow:${String(cow.serialNo)}`
    : `cow:@${Number(cow.latitude).toFixed(5)},${Number(cow.longitude).toFixed(5)}`;
}

// The cow standing where one was last seen, or null when none is that close.
function cowNearPosition(cows, latitude, longitude) {
  let best = null;
  let bestMetres = COW_SAME_ANIMAL_METRES;
  for (const cow of cows) {
    const metres = distanceMetres(latitude, longitude, cow.latitude, cow.longitude);
    if (metres <= bestMetres) { best = cow; bestMetres = metres; }
  }
  return best;
}

function findCowByKey(key) {
  const probe = String(key).trim().toLowerCase().replace(/^cow:/, "");
  for (const cow of state.cows) {
    if (cowKey(cow).toLowerCase() === `cow:${probe}`) return cow;
  }
  if (!probe.startsWith("@")) return null;
  const [latitude, longitude] = probe.slice(1).split(",").map(Number);
  return cowNearPosition(state.cows, latitude, longitude);
}

// True from the moment a location request starts until it answers, so the direction arrow can spin
// while it waits rather than appearing only once a fix lands (setLocationRequestPending).
function setLocationRequestPending(pending) {
  locationRequestPending = pending;
  // A new request owes nothing from an earlier card answer: it frames the map itself.
  if (pending) nearbyRefitOwedFromHeight = null;
  // An open Settings location row shows "finding you…" the moment a request starts and goes back to
  // its button or note when one fails, whichever code started or ended the request.
  if (typeof syncSettingsLocationRow === "function") syncSettingsLocationRow();
  updateCompassOverlay();
  if (!hasRealLocation() && state.selected?.type === "landmark") updateSelectedDetailFields();
}

// The walking aids, re-evaluated on every fix and selection change (updateCompassOverlay): the screen stays awake
// (syncScreenAwake, js/settings.js), arriving at the find is noticed and the watch is told the destination.
function syncNativeWalkingAids() {
  syncScreenAwake();
  syncArrival();
  if (typeof watchDestinationSync === "function") watchDestinationSync();
}

// The arrival moment (js/arrival.js): re-evaluated on every fix and selection change. Only a selected tree or
// place, with directions on, can arrive. The distance is from the fix the check card judges (communityFixLatLon). At a
// tree "You've arrived" and "you can verify it" switch on together; a place arrives where its visit counts (js/arrival.js).
function arrivalMetresTo(item) {
  if (!item || !Number.isFinite(item.latitude) || !Number.isFinite(item.longitude)) return NaN;
  const fix = typeof communityFixLatLon === "function" ? communityFixLatLon() : state.userLocation;
  return fix ? placeDistanceMetres(fix.latitude, fix.longitude, item) : NaN;
}

function syncArrival() {
  const kind = canGuideToPlaces() ? arrivalKindFor(state.selected) : "";
  if (!kind) {
    if (state.arrival) {
      state.arrival = null;
      arrivalPulseStop();
      arrivalAnnounce("");
      paintArrivalLine();
    }
    return;
  }
  const item = state.selected.item;
  if (!state.arrival || state.arrival.item !== item) {
    if (state.arrival) { arrivalPulseStop(); arrivalAnnounce(""); }
    state.arrival = { item, kind, step: null };
  }
  const before = state.arrival.step;
  const next = arrivalStep(before, arrivalMetresTo(item), kind, arrivalFixAccurateEnough(arrivalFixAccuracy()));
  state.arrival.step = next;
  if (next.fire) {
    appHaptic("arrive");
    arrivalPulseStart(item);
  }
  if (arrivalLineText(before) !== arrivalLineText(next)) {
    if (!(before && before.here) && next.here && next.how === "crossed") arrivalAnnounce(arrivalLineText(next));
    else if (!next.here) arrivalAnnounce("");
    paintArrivalLine();
  }
}

function arrivalFixAccuracy() {
  const fix = typeof communityFixLatLon === "function" ? communityFixLatLon() : state.userLocation;
  return fix ? Number(fix.accuracy) : NaN;
}

// Puts the arrival line into the open detail's slot, and lets the check card stop repeating "you're near".
function paintArrivalLine() {
  const slot = els.inspectorBody && els.inspectorBody.querySelector('[data-live-field="arrival"]');
  if (slot) slot.innerHTML = arrivalLineInnerHtml(Boolean(els.inspectorBody.querySelector('.detail-top-row [data-live-field="distance"]')));
  updateSelectedDetailFields(); // the pill follows the line: "Here" while it shows, the walking figure again once it goes
  if (typeof communityUpdateRangeNotes === "function") communityUpdateRangeNotes();
}

// `snap` writes the final angle, skipping the tilted arrow's smoothing.
function updateCompassOverlay({ snap = false } = {}) {
  // The title is still that of the page before: the arrow comes with the new one (placesMapGoes, js/places-map.js).
  if (typeof placesMapTurns === "function" && placesMapTurns()) return;
  syncNativeWalkingAids();
  const target = selectedCompassTarget();
  const arrow = els.compassArrow;
  // Waiting for the first fix: the arrow spins in place, with no bearing yet to point at.
  // The High Beach stand-in is not a real fix, so it gives no bearing either (hasRealLocation).
  if (target && !hasRealLocation() && locationRequestPending) {
    state.compassArrowAngle = null;
    if (arrow) {
      arrow.hidden = false;
      arrow.style.transform = "";
      arrow.classList.add("title-compass-arrow--searching");
      arrow.setAttribute("aria-label", "Finding your direction");
    }
    return;
  }
  if (!target || !canGuideToPlaces()) {
    if (arrow) arrow.hidden = true;
    state.compassArrowAngle = null;
    return;
  }

  // On a 3D town they go by its camera (placesMapArrowAngle, js/places-map.js), which is eased already.
  const on3d = typeof placesMapArrowAngle === "function" ? placesMapArrowAngle(target) : null;
  const tilted = on3d == null && typeof tiltActive === "function" && tiltActive();
  const eased = tilted || on3d != null;
  const transformOf = (angle) => (on3d == null ? directionArrowTransform(angle) : `rotate(${angle}deg)`);
  const bearingToTarget = bearingDegrees(state.userLocation.latitude, state.userLocation.longitude, target.latitude, target.longitude);
  const heading = chromeHeading();
  const relative = heading != null ? shortestCompassDelta(heading, bearingToTarget) : bearingToTarget;
  const projected = on3d ?? directionArrowAngleForWorldPoint(target.point, relative, state.compassArrowAngle);
  const unwrapped = unwrapAngle(state.compassArrowAngle, projected);
  state.compassArrowAngle = tilted && !snap
    ? smoothDirectionArrowAngle(state.compassArrowAngle, unwrapped)
    : unwrapped;

  const title = state.selected.type === "town-tree"
    ? townTreeName(target)
    : state.selected.type === "tree"
    ? treeDisplayName(target)
    : state.selected.type === "environment"
      ? (target.properties?.name || "Map feature")
    : placeTitle(target);
  if (arrow) {
    // The first bearing after the search: spin two full turns and slow into the direction, rather
    // than snapping straight to it.
    const settlingIn = arrow.hidden || arrow.classList.contains("title-compass-arrow--searching");
    arrow.classList.remove("title-compass-arrow--searching");
    arrow.hidden = false;
    arrow.classList.toggle("title-compass-arrow--tilted", tilted);
    arrow.style.transformStyle = tilted ? "preserve-3d" : "";
    if (settlingIn) {
      arrow.style.transition = "none";
      arrow.style.transform = transformOf(eased
        ? state.compassArrowAngle
        : state.compassArrowAngle + 720);
      if (!eased) {
        void arrow.offsetWidth;
        arrow.style.transition = "transform 1.6s cubic-bezier(0.2, 0.7, 0.2, 1)";
        arrow.addEventListener("transitionend", () => { arrow.style.transition = ""; }, { once: true });
      }
    }
    // The tilt projection is already smoothed in the compass loop. A second, long CSS
    // interpolation makes the DOM arrow chase each new 3D angle and reads as stutter.
    if (eased) arrow.style.transition = "none";
    else if (!settlingIn) arrow.style.transition = "";
    arrow.style.transform = transformOf(state.compassArrowAngle);
    arrow.setAttribute("aria-label", tooFarToWalk() ? `Direction to ${title}` : `Direction to ${title}, ${detailTypeLabel(distanceFromUser(target))}`);
  }
}

// A raised 3D town turns the arrows in every frame of its camera, and most of them are further down the panel than anyone sees: one
// of those is turned when it comes into sight, or when the map has come to rest. Until the browser has said, an arrow counts as in sight.
const _arrowsInSight = new WeakMap();
let _arrowSightObserver = null;
function arrowInSight(arrow) {
  if (typeof IntersectionObserver !== "function") return true;
  if (!_arrowSightObserver) {
    _arrowSightObserver = new IntersectionObserver((entries) => {
      let came = false;
      for (const { target, isIntersecting } of entries) {
        came = came || (isIntersecting && _arrowsInSight.get(target) === false);
        _arrowsInSight.set(target, isIntersecting);
        if (!target.isConnected) _arrowSightObserver.unobserve(target);
      }
      if (came) updateOverviewDirectionArrows({ snap: true });
    }, { rootMargin: "120px" });
  }
  if (!_arrowsInSight.has(arrow)) {
    _arrowsInSight.set(arrow, true);
    _arrowSightObserver.observe(arrow);
  }
  return _arrowsInSight.get(arrow);
}

function updateOverviewDirectionArrows({ snap = false, inSight = false } = {}) {
  // A place panel keeps its "Places close by" arrows turning too; the only .nearest-arrow in a selected place's body are those.
  if (!state.userLocation || isFarFromForest() || !els.inspectorBody) return;
  const arrows = els.inspectorBody.querySelectorAll(".nearest-arrow[data-item-lat]");
  if (!arrows.length) return;
  const { latitude, longitude } = state.userLocation;
  const tilted = typeof tiltActive === "function" && tiltActive();

  const heading = chromeHeading();
  for (const arrow of arrows) {
    if (inSight && !arrowInSight(arrow)) continue;
    const itemLat = Number(arrow.dataset.itemLat);
    const itemLon = Number(arrow.dataset.itemLon);
    if (!Number.isFinite(itemLat) || !Number.isFinite(itemLon)) continue;
    const bearing = bearingDegrees(latitude, longitude, itemLat, itemLon);
    const relative = heading != null ? shortestCompassDelta(heading, bearing) : bearing;
    const previousAngle = Number(arrow.dataset.currentAngle);
    const on3d = typeof placesMapArrowAngle === "function" ? placesMapArrowAngle({ latitude: itemLat, longitude: itemLon }) : null;
    const projected = on3d ?? directionArrowAngleForWorldPoint(
      projectLonLat(itemLon, itemLat),
      relative,
      previousAngle,
    );
    const unwrapped = unwrapAngle(previousAngle, projected);
    const nextAngle = tilted && on3d == null && !snap
      ? smoothDirectionArrowAngle(previousAngle, unwrapped)
      : unwrapped;
    arrow.dataset.currentAngle = String(nextAngle);
    if (arrow.classList?.toggle) arrow.classList.toggle("nearest-arrow--tilted", tilted && on3d == null);
    arrow.style.transform = on3d == null ? directionArrowTransform(nextAngle) : `rotate(${nextAngle}deg)`;
  }
}

// Re-renders the Nearby list when you have turned far enough for its heads-up order to
// change (see headsUpSortedEntries). Called from the compass smoothing loop alongside
// updateOverviewDirectionArrows, which spins the per-item arrows every frame; the list
// itself only re-sorts on a real turn, and selectOverview's own list-key check drops the
// re-render when the new heading happens to leave the order alone.
function refreshNearbyListForHeading() {
  // A re-sort is already due: it reads whatever the heading is by then.
  if (headingResortTimer != null) return;
  // A town category keeps its order (nearest first), whichever way the reader faces: nothing to re-sort.
  if (townCategoryScope()) return;
  if (!nearbyListHeadingTurned()) return;
  if (!isOverviewScreenActive() || typeof selectOverview !== "function") {
    syncNearbyListHeading();
    return;
  }
  // Turning quickly crosses the threshold many times a second, and each re-sort redraws the list.
  const wait = headingResortAt + HEADING_RESORT_INTERVAL_MS - performance.now();
  if (wait > 0) {
    headingResortTimer = setTimeout(() => {
      headingResortTimer = null;
      refreshNearbyListForHeading();
    }, wait);
    return;
  }
  headingResortAt = performance.now();
  syncNearbyListHeading();
  selectOverview();
}

function unwrapAngle(previous, target) {
  if (!Number.isFinite(target)) return previous;
  if (!Number.isFinite(previous)) return target;
  return previous + shortestCompassDelta(previous, target);
}

function normalizeDegrees(value) {
  const normalized = value % 360;
  return normalized < 0 ? normalized + 360 : normalized;
}

function bearingArrow(degrees) {
  const arrows = ["↑", "↗", "→", "↘", "↓", "↙", "←", "↖"];
  const index = Math.round(degrees / 45) % 8;
  return arrows[index];
}

function bearingCardinal(degrees) {
  const labels = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
  const index = Math.round(degrees / 45) % 8;
  return labels[index];
}

function cowCenterForRequest() {
  return { ...DEFAULT_COW_CENTER };
}

function cowEndpointUrl(center) {
  return `${COW_PROXY_URL_BASE}${Number(center.longitude)},${Number(center.latitude)}`;
}

function normalizeCowApiData(payload) {
  const collars = Array.isArray(payload && payload.collars) ? payload.collars : [];
  const cows = collars
    .map((collar) => {
      const coords = collar && collar.position && Array.isArray(collar.position.coordinates)
        ? collar.position.coordinates
        : [];
      const longitude = Number(coords[0]);
      const latitude = Number(coords[1]);
      if (!Number.isFinite(longitude) || !Number.isFinite(latitude)) return null;
      return {
        serialNo: collar.serialNo,
        displayName: cowDisplayName(collar.serialNo),
        type: collar.type || "cattle",
        latitude,
        longitude,
        point: projectLonLat(longitude, latitude),
      };
    })
    .filter(Boolean);

  const pastures = Array.isArray(payload && payload.pastures)
    ? payload.pastures.filter((pasture) => pasture && pasture.geometry && Array.isArray(pasture.geometry.coordinates))
    : [];

  return { cows, pastures };
}

// A selected tree or place omits empty nearby cards until their datasets arrive. Refresh an
// open detail when trees or cow positions load so it gains the newly available cards.
function refreshSelectedDetailForNearbyData() {
  const selected = state.selected;
  if (!selected || !selected.item || (selected.type !== "tree" && selected.type !== "town-tree" && selected.type !== "landmark")) return;
  // The slot belongs to the current detail, including when all nearby sections are empty.
  // Patch only that slot so the surrounding detail, forms and view tracking stay intact.
  const slot = els.inspectorBody && els.inspectorBody.querySelector("[data-live-nearby]");
  if (!slot) return;
  const item = selected.item;
  const html = nearbySectionsHtml({
    latitude: item.latitude,
    longitude: item.longitude,
    name: selected.type === "town-tree" ? townTreeName(item) : selected.type === "tree" ? item.commonName || null : item.name,
    subfilterKey: selected.type === "tree" || selected.type === "town-tree" ? "trees" : placeLabelFilterKey(item),
    pagePath: selected.type === "landmark" ? placePagePath(item) : null,
  });
  if (slot.innerHTML === html) return;
  const scroll = els.inspector.querySelector(".inspector-scroll");
  const scrollTop = scroll ? scroll.scrollTop : 0;
  slot.innerHTML = html;
  if (scroll) scroll.scrollTop = scrollTop;
}

function applyCowData(cows, pastures, updatedAt, { persist } = { persist: true }) {
  const cowsWereMissing = !state.cows || state.cows.length === 0;
  state.cows = (Array.isArray(cows) ? cows : []).map((cow) => ({
    ...cow,
    displayName: cowDisplayName(cow),
  }));
  state.cowPastures = pastures;
  // The open cow is a stale object once the list is replaced: follow it by its serial number (by where it stood,
  // without one), so a cow that has moved out of reach is seen as such (and one still in reach shows its new position).
  if (state.selected && state.selected.type === "cow" && state.selected.item) {
    const open = state.selected.item;
    const current = cowHasSerial(open)
      ? state.cows.find((cow) => cow.serialNo === open.serialNo)
      : cowNearPosition(state.cows, open.latitude, open.longitude);
    if (current) state.selected.item = current;
  }
  pruneBeyondMapReach({ trees: false, landmarks: false });
  cows = state.cows;
  pastures = state.cowPastures;
  state.cowLastUpdatedAt = updatedAt;

  if (state.userLocation) {
    state.nearestCow = nearestCowTo(state.userLocation.latitude, state.userLocation.longitude);
  }

  if (persist) {
    try {
      localStorage.setItem(COW_DATA_CACHE_KEY, JSON.stringify({
        updatedAt,
        cows: cows.map((cow) => ({
          serialNo: cow.serialNo,
          displayName: cow.displayName,
          type: cow.type,
          latitude: cow.latitude,
          longitude: cow.longitude,
        })),
        pastures,
      }));
    } catch {}
  }

  if (isOverviewScreenActive()) selectOverview();
  else if (cowsWereMissing && cows.length > 0) refreshSelectedDetailForNearbyData();
  // Refresh the "time ago" display if a cow detail panel is open
  updateCowTimeAgoField();
  requestDraw();
}

function applyCachedCowData() {
  try {
    const raw = localStorage.getItem(COW_DATA_CACHE_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw);
    const cows = Array.isArray(parsed && parsed.cows)
      ? parsed.cows.map((cow) => ({
        ...cow,
        displayName: cowDisplayName(cow),
        point: projectLonLat(Number(cow.longitude), Number(cow.latitude)),
      }))
      : [];
    const pastures = Array.isArray(parsed && parsed.pastures) ? parsed.pastures : [];
    applyCowData(cows, pastures, parsed && parsed.updatedAt ? parsed.updatedAt : null, { persist: false });
    return true;
  } catch {
    return false;
  }
}

async function refreshCowData(options = {}) {
  if (state.cowFetchInFlight && !options.force) return;
  state.cowFetchInFlight = true;
  let timeoutId = null;
  try {
    const center = cowCenterForRequest();
    const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : 7000;
    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    timeoutId = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
    const response = await fetch(cowEndpointUrl(center), {
      cache: "no-store",
      ...(controller ? { signal: controller.signal } : {}),
    });
    if (timeoutId != null) clearTimeout(timeoutId);
    if (!response.ok) throw new Error(`Cow data HTTP ${response.status}`);
    const payload = await response.json();
    const { cows, pastures } = normalizeCowApiData(payload);
    applyCowData(cows, pastures, Date.now(), { persist: true });
    return true;
  } catch {
    return false;
  } finally {
    if (timeoutId != null) clearTimeout(timeoutId);
    state.cowFetchInFlight = false;
  }
}

function scheduleCowRefresh() {
  if (IS_LOCAL_COW_CACHE_MODE) return;
  if (state.cowRefreshTimerId != null) return;
  state.cowRefreshTimerId = window.setInterval(() => {
    refreshCowData();
  }, COW_REFRESH_MS);
}

function nearestTreeTo(latitude, longitude) {
  let best = null;
  for (const tree of state.trees) {
    const metres = distanceMetres(latitude, longitude, tree.latitude, tree.longitude);
    if (!best || metres < best.metres) best = { tree, metres };
  }
  return best;
}

function nearestCowTo(latitude, longitude) {
  let best = null;
  for (const cow of state.cows) {
    const metres = distanceMetres(latitude, longitude, cow.latitude, cow.longitude);
    if (!best || metres < best.metres) best = { cow, metres };
  }
  return best;
}

function nearestTreesTo(latitude, longitude, limit) {
  return state.trees
    .map((tree) => ({
      tree,
      metres: distanceMetres(latitude, longitude, tree.latitude, tree.longitude),
    }))
    .sort((a, b) => a.metres - b.metres)
    .slice(0, limit);
}

function nearestCowsTo(latitude, longitude, limit) {
  return state.cows
    .map((cow) => ({
      cow,
      metres: distanceMetres(latitude, longitude, cow.latitude, cow.longitude),
    }))
    .sort((a, b) => a.metres - b.metres)
    .slice(0, limit);
}

function nearestPlacesTo(latitude, longitude, limit) {
  return state.landmarks
    .map((place) => ({
      place,
      metres: distanceMetres(latitude, longitude, place.latitude, place.longitude),
    }))
    .sort((a, b) => a.metres - b.metres)
    .slice(0, limit);
}

function nearestPlaceByFilter(latitude, longitude, filter) {
  let best = null;
  for (const place of state.landmarks) {
    if (!filter(place)) continue;
    const metres = distanceMetres(latitude, longitude, place.latitude, place.longitude);
    if (!best || metres < best.metres) best = { place, metres };
  }
  return best;
}

function nearestPlacesByFilter(latitude, longitude, filter, limit) {
  return state.landmarks
    .filter((place) => filter(place))
    .map((place) => ({
      place,
      metres: distanceMetres(latitude, longitude, place.latitude, place.longitude),
    }))
    .sort((a, b) => a.metres - b.metres)
    .slice(0, limit);
}


// A lat/lon box that strictly contains the circle of maxMetres around a point, so a scan can reject
// most of a dataset with two comparisons before paying for a haversine. The latitude half-height is the
// exact angular radius (a great-circle distance is never shorter than its latitude gap). The longitude
// half-width is the exact worst case asin(sin(radius) / cos(latitude)), widened by 0.1%; when the circle
// reaches a pole or the antimeridian there is no longitude reject. null means "do not reject anything"
// (a non-finite point or radius), so the result is always what the plain haversine filter would give.
function scanBoundingBox(latitude, longitude, maxMetres) {
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || !Number.isFinite(maxMetres) || maxMetres < 0) return null;
  const angular = maxMetres / EARTH_RADIUS_METRES;
  if (angular >= Math.PI / 2) return null;
  const latSpan = angular * 1.001 * (180 / Math.PI);
  const box = { minLat: latitude - latSpan, maxLat: latitude + latSpan, minLon: -Infinity, maxLon: Infinity };
  const cosLat = Math.cos(toRadians(latitude));
  const ratio = Math.sin(angular) / cosLat;
  if (cosLat > 0 && ratio < 1) {
    const lonSpan = Math.asin(ratio) * 1.001 * (180 / Math.PI);
    if (Math.abs(longitude) + lonSpan <= 180 && Math.abs(latitude) + latSpan < 90) {
      box.minLon = longitude - lonSpan;
      box.maxLon = longitude + lonSpan;
    }
  }
  return box;
}

// False only for a point that cannot be within the box's circle (and for a non-finite coordinate, which
// the haversine filter drops too: NaN <= maxMetres is false).
function pointInScanBox(box, latitude, longitude) {
  if (!box) return true;
  return latitude >= box.minLat && latitude <= box.maxLat && longitude >= box.minLon && longitude <= box.maxLon;
}

function nearbyItemsByPointWithinDistance(items, key, latitude, longitude, maxMetres, accept) {
  const box = scanBoundingBox(latitude, longitude, maxMetres);
  const found = [];
  for (const item of items) {
    if (accept && !accept(item)) continue;
    if (!pointInScanBox(box, item.latitude, item.longitude)) continue;
    const metres = distanceMetres(latitude, longitude, item.latitude, item.longitude);
    if (metres <= maxMetres) found.push({ [key]: item, metres });
  }
  return found.sort((a, b) => a.metres - b.metres);
}

function nearbyTreesWithinDistance(latitude, longitude, maxMetres) {
  return nearbyItemsByPointWithinDistance(state.trees, "tree", latitude, longitude, maxMetres);
}

function nearbyCowsWithinDistance(latitude, longitude, maxMetres) {
  return nearbyItemsByPointWithinDistance(state.cows, "cow", latitude, longitude, maxMetres);
}

function nearbyPlacesByFilterWithinDistance(latitude, longitude, filter, maxMetres) {
  return nearbyItemsByPointWithinDistance(state.landmarks, "place", latitude, longitude, maxMetres, filter);
}

function pointInsideBounds(point, bounds, extraMargin = 0) {
  if (!bounds) return false;
  const padX = (bounds.maxX - bounds.minX) * 0.08 + extraMargin;
  const padY = (bounds.maxY - bounds.minY) * 0.08 + extraMargin;
  return point.x >= bounds.minX - padX
    && point.x <= bounds.maxX + padX
    && point.y >= bounds.minY - padY
    && point.y <= bounds.maxY + padY;
}

function expandBounds(bounds, point) {
  return {
    minX: Math.min(bounds.minX, point.x),
    minY: Math.min(bounds.minY, point.y),
    maxX: Math.max(bounds.maxX, point.x),
    maxY: Math.max(bounds.maxY, point.y),
  };
}

// Straight-line distance whenever there is a user location, null without one. Off the map the chip shows
// the crossed-out walker instead of a time (see walkInfoExpandableHtml).
function distanceFromUser(item) {
  if (!state.userLocation) return null;
  return placeDistanceMetres(state.userLocation.latitude, state.userLocation.longitude, item);
}

function distanceFromUserToRoad(road) {
  if (!state.userLocation || !road || !road.segments || road.segments.length === 0) return null;
  
  const userLat = state.userLocation.latitude;
  const userLon = state.userLocation.longitude;
  let minDistance = Infinity;
  
  // Check all segments of the road
  for (const segment of road.segments) {
    for (let i = 1; i < segment.length; i++) {
      const p1 = segment[i - 1];
      const p2 = segment[i];
      
      // Unproject the points to get lat/lon
      const lonLat1 = unprojectPoint(p1);
      const lonLat2 = unprojectPoint(p2);
      
      // Calculate distance to this segment
      const dist = distanceToLineSegment(
        userLat, userLon,
        lonLat1.latitude, lonLat1.longitude,
        lonLat2.latitude, lonLat2.longitude
      );
      
      minDistance = Math.min(minDistance, dist);
    }
  }
  
  return minDistance === Infinity ? null : minDistance;
}

// Shared geometry behind distanceFromUserToPath (always the real GPS fix, used for real
// selection/navigation distances) and the nearby-list helpers below (which resolve their
// own origin -- the browse anchor when Nearby is showing one, real GPS otherwise).
function distanceFromPointToPath(latitude, longitude, path) {
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || !path || !path.segments || path.segments.length === 0) return null;
  let minDistance = Infinity;

  for (const segment of path.segments) {
    for (let i = 1; i < segment.length; i += 1) {
      const p1 = segment[i - 1];
      const p2 = segment[i];
      const lonLat1 = unprojectPoint(p1);
      const lonLat2 = unprojectPoint(p2);
      const dist = distanceToLineSegment(
        latitude, longitude,
        lonLat1.latitude, lonLat1.longitude,
        lonLat2.latitude, lonLat2.longitude
      );
      minDistance = Math.min(minDistance, dist);
    }
  }

  return minDistance === Infinity ? null : minDistance;
}

function distanceFromUserToPath(path) {
  if (!state.userLocation) return null;
  return distanceFromPointToPath(state.userLocation.latitude, state.userLocation.longitude, path);
}

// The lon/lat box around a path's vertices, computed once per path. A scan around a point skips
// every path whose box is clearly farther than the radius without walking its segments.
const _pathBoundsCache = new WeakMap();
function pathLonLatBounds(path) {
  let bounds = _pathBoundsCache.get(path);
  if (bounds) return bounds;
  bounds = { minLat: Infinity, maxLat: -Infinity, minLon: Infinity, maxLon: -Infinity };
  for (const segment of path.segments || []) {
    for (const point of segment) {
      const lonLat = unprojectPoint(point);
      if (lonLat.latitude < bounds.minLat) bounds.minLat = lonLat.latitude;
      if (lonLat.latitude > bounds.maxLat) bounds.maxLat = lonLat.latitude;
      if (lonLat.longitude < bounds.minLon) bounds.minLon = lonLat.longitude;
      if (lonLat.longitude > bounds.maxLon) bounds.maxLon = lonLat.longitude;
    }
  }
  _pathBoundsCache.set(path, bounds);
  return bounds;
}

// A lower bound on the distance from a point to anything inside the path's box: the latitude gap is a
// true great-circle lower bound, the longitude gap is scaled by the box's widest parallel and shaved
// by 10% so the bound can only ever be too small, never reject a path that is within reach.
function pathBoundsClearlyBeyond(latitude, longitude, bounds, maxMetres) {
  if (!(bounds.minLat <= bounds.maxLat)) return false;
  const dLat = Math.max(0, bounds.minLat - latitude, latitude - bounds.maxLat);
  const dLon = Math.max(0, bounds.minLon - longitude, longitude - bounds.maxLon);
  const widestLat = Math.max(Math.abs(bounds.minLat), Math.abs(bounds.maxLat), Math.abs(latitude));
  const latMetres = toRadians(dLat) * EARTH_RADIUS_METRES;
  const lonMetres = toRadians(dLon) * EARTH_RADIUS_METRES * Math.cos(toRadians(widestLat)) * 0.9;
  return Math.max(latMetres, lonMetres) > maxMetres;
}

function nearbyWaymarkedPathsWithinDistance(latitude, longitude, maxMetres) {
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return [];
  const found = [];
  for (const path of state.paths) {
    if (!isWaymarkedTrail(path)) continue;
    if (path.segments && path.segments.length && pathBoundsClearlyBeyond(latitude, longitude, pathLonLatBounds(path), maxMetres)) continue;
    const metres = distanceFromPointToPath(latitude, longitude, path);
    if (Number.isFinite(metres) && metres <= maxMetres) found.push({ path, metres });
  }
  return found.sort((a, b) => a.metres - b.metres);
}

// latitude/longitude are optional -- callers that already resolved the right origin
// (e.g. nearestOverviewEntryForFilter, which may be listing around the real GPS fix
// during Filter/Settings/Report) pass them through; omitting them falls back to
// nearbyOrigin() for plain Nearby-overview callers.
function nearestWaymarkedPathToUser(latitude, longitude) {
  const origin = (Number.isFinite(latitude) && Number.isFinite(longitude)) ? { latitude, longitude } : nearbyOrigin();
  if (!origin) return null;
  let best = null;
  for (const path of state.paths) {
    if (!isWaymarkedTrail(path)) continue;
    const metres = distanceFromPointToPath(origin.latitude, origin.longitude, path);
    if (!Number.isFinite(metres)) continue;
    if (!best || metres < best.metres) best = { path, metres };
  }
  return best;
}

function findPathByHashKey(key) {
  return state.paths.find((path) => pathHashKey(path) === key) || null;
}

// extractWaterFeatures, waterHashKey → js/normalize.js

function findWaterByHashKey(key) {
  return state.waterFeatures.find((w) => waterHashKey(w) === key) || null;
}

// roadHashKey / railwayHashKey → js/normalize.js

function findRoadByHashKey(key) {
  return state.roads.find((road) => roadHashKey(road) === key) || null;
}

function findRailwayByHashKey(key) {
  return state.environmentFeatures.find((feature) => (
    feature.properties
    && feature.properties.featureType === "railway"
    && railwayHashKey(feature) === key
  )) || null;
}

function findEnvironmentByHashKey(key) {
  return state.environmentFeatures.find((feature) => environmentHashKey(feature) === key) || null;
}

function nearbyWaterFeaturesWithinDistance(latitude, longitude, maxMetres) {
  const box = scanBoundingBox(latitude, longitude, maxMetres);
  return state.waterFeatures
    .filter((water) => waterInScanBox(box, water))
    .map((water) => ({ water, metres: placeDistanceMetres(latitude, longitude, water) }))
    .filter(({ metres }) => metres <= maxMetres)
    .sort((a, b) => a.metres - b.metres);
}

function nearestWaterFeatureTo(latitude, longitude) {
  let best = null;
  for (const w of state.waterFeatures) {
    const metres = placeDistanceMetres(latitude, longitude, w);
    if (!best || metres < best.metres) best = { water: w, metres };
  }
  return best;
}

function nearestWaterFeaturesTo(latitude, longitude, limit) {
  return state.waterFeatures
    .map((water) => ({ water, metres: placeDistanceMetres(latitude, longitude, water) }))
    .sort((a, b) => a.metres - b.metres)
    .slice(0, limit);
}

// latitude/longitude optional -- see nearestWaymarkedPathToUser above.
function nearestWaymarkedPathsToUser(limit, latitude, longitude) {
  const origin = (Number.isFinite(latitude) && Number.isFinite(longitude)) ? { latitude, longitude } : nearbyOrigin();
  if (!origin) return [];
  return state.paths
    .filter(isWaymarkedTrail)
    .map((path) => ({ path, metres: distanceFromPointToPath(origin.latitude, origin.longitude, path) }))
    .filter((x) => Number.isFinite(x.metres))
    .sort((a, b) => a.metres - b.metres)
    .slice(0, limit);
}

function escapeCssSelector(value) {
  return typeof CSS !== "undefined" && CSS && typeof CSS.escape === "function"
    ? CSS.escape(String(value))
    : String(value).replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

function overviewLandmarkItemSelector(placeKey) {
  const escapedKey = escapeCssSelector(placeKey);
  return `.nearest-item[data-overview-type="landmark"][data-overview-key="${escapedKey}"]`;
}

function shouldSkipOverviewBusStopHydration() {
  // Overview and Nearby screens can show nearest bus stops, so hydrate them whenever a
  // detail selection is not active.
  return !navigator.onLine || !els.inspectorBody || state.selected;
}

function transportCacheKey(place, type) {
  return `${type}:${placeHashKey(place)}`;
}

async function fetchTransportDeparturesData(place, type) {
  if (!place) return { error: "Transport stop missing" };
  const lookupType = type || (isBusCategory(place) ? "bus" : "train");
  const cacheKey = transportCacheKey(place, lookupType);
  if (state.transportLookupCache.has(cacheKey)) return state.transportLookupCache.get(cacheKey);
  if (state.transportLookupRequests.has(cacheKey)) return state.transportLookupRequests.get(cacheKey);
  const nameParam = lookupType === "train" && place.name ? `&name=${encodeURIComponent(place.name)}` : "";
  // A station is asked for by its name alone: the function has its train stops and the bus stops outside.
  const query = lookupType === "station"
    ? `type=station&station=${encodeURIComponent(StationLines.key(place.name))}`
    : `lat=${place.latitude}&lon=${place.longitude}&type=${lookupType}${nameParam}`;
  const url = `/.netlify/functions/transport-departures?${query}`;
  const request = fetch(url, { signal: AbortSignal.timeout(12000) })
    .then(async (res) => ({ data: await res.json(), headers: res.headers }))
    .then(({ data, headers }) => {
      if (!data || data.error) return data;
      // Its times are counted down from here (departuresBoardHtml), by the server's clock.
      data.fetchedAt = Date.now();
      window.TflLiveTrains?.keepClock(data, headers, data.fetchedAt);
      state.transportLookupCache.set(cacheKey, data);
      return data;
    })
    .finally(() => {
      state.transportLookupRequests.delete(cacheKey);
    });
  state.transportLookupRequests.set(cacheKey, request);
  return request;
}

function refreshOverviewBusStopName(place) {
  if (!els.inspectorBody) return;
  const placeKey = placeHashKey(place);
  const nameEls = els.inspectorBody.querySelectorAll(`${overviewLandmarkItemSelector(placeKey)} .nearest-name`);
  for (const nameEl of nameEls) nameEl.textContent = placeTitle(place);
}

// One pass over the landmarks, keyed like findPlaceByHashKey probes (lowercased primary key, then
// `id:<alias>`), first place in state.landmarks order winning -- same result as calling
// findPlaceByHashKey per key, without rescanning every landmark each time.
function buildPlaceHashIndex(places) {
  const index = new Map();
  for (const place of places) {
    const primary = placeHashKey(place).toLowerCase();
    if (!index.has(primary)) index.set(primary, place);
    for (const id of place.aliasIds || []) {
      const alias = `id:${id}`.toLowerCase();
      if (!index.has(alias)) index.set(alias, place);
    }
  }
  return index;
}

function hydrateOverviewBusStopDirections() {
  if (shouldSkipOverviewBusStopHydration()) return;
  const items = els.inspectorBody.querySelectorAll('.nearest-item[data-overview-type="landmark"][data-overview-key]');
  if (!items.length) return;
  const placeIndex = buildPlaceHashIndex(state.landmarks);
  for (const item of items) {
    const place = placeIndex.get(String(item.dataset.overviewKey || "").trim().toLowerCase()) || null;
    if (!place || !isBusCategory(place)) continue;
    if (place.stopDirection || state.transportLookupCache.has(transportCacheKey(place, "bus"))) {
      refreshOverviewBusStopName(place);
      continue;
    }
    fetchTransportDeparturesData(place, "bus")
      .then((data) => {
        if (!data || data.error) return;
        refreshOverviewBusStopName(place);
      })
      .catch((error) => {
        console.error("Failed to load nearby bus stop direction", error);
      });
  }
}

async function loadTransportDepartures(place) {
  const type = isBusCategory(place) ? "bus" : "train";
  const section = document.createElement("div");
  section.className = "departures-section";
  section.innerHTML = `<p class="departures-loading">Loading departures…</p>`;
  els.inspectorBody.appendChild(section);

  try {
    const data = await fetchTransportDeparturesData(place, type);

    // Bail silently if user has navigated away
    if (!state.selected || state.selected.item !== place) return;

    if (data.error || !data.departures) {
      section.innerHTML = `<p class="departures-error">Departures unavailable.</p>`;
      return;
    }
    keepDeparturesLive(section, place, type, data);
  } catch {
    if (state.selected && state.selected.item === place) {
      section.innerHTML = `<p class="departures-error">Departures unavailable.</p>`;
    }
  }
}

// "See transport on the map": the station's own town with the transport chips on, or all of it where it is in no town.
// Car parks are a transport chip too, but are left out: the list would open with them, ahead of the trains and buses.
function stationTransportHref(place) {
  const towns = loadedTowns();
  const town = towns ? townForPoint(towns, Number(place.longitude), Number(place.latitude)) : null;
  if (!town) return "/nearby/transport/";
  const chips = FILTER_GROUPS.find((group) => group.key === "transport").subfilters.map((chip) => chip.key).filter((key) => key !== "parking");
  return `${townTabPathFor(town.slug, "nearby")}?show=${chips.join(",")}`;
}

// The times of a station's card (js/station-card.js): trains and buses.
async function loadStationBoard(place) {
  const section = els.inspectorBody.querySelector("[data-station-board]");
  if (!section) return;
  let data = null;
  if (navigator.onLine) {
    try { data = await fetchTransportDeparturesData(place, "station"); } catch { data = null; }
  }
  // Bail silently if user has navigated away
  if (!state.selected || state.selected.item !== place || !section.isConnected) return;
  const answered = Boolean(data && !data.error && data.departures);
  const card = section.closest(".station-card");
  const name = placeTitle(place);
  // With no answer yet, one is tried as soon as there is a connection, then each minute.
  const first = answered ? data : { departures: null, fetchedAt: navigator.onLine ? Date.now() : 0 };
  keepDeparturesLive(section, place, "station", first, (latest, now, failed) => {
    const map = card.querySelector(".station-card-map");
    const href = stationTransportHref(place);
    if (map && map.getAttribute("href") !== href) map.setAttribute("href", href);
    return StationCard.boardHtml(name, latest, { now, failed, offline: !navigator.onLine });
  }, !answered);
}

// The board counts down, and is asked for again each minute, for as long as it is on the screen and the page is in view
// (js/transit.js). An answer that fails leaves the last one counting down.
function keepDeparturesLive(section, place, type, first, render = (latest, now, lost) => departuresBoardHtml(latest, type, now, lost), lostAtFirst = false) {
  let data = first;
  let drawn = "";
  let failed = lostAtFirst;
  const draw = () => {
    const html = render(data, Date.now(), failed);
    if (html === drawn) return;
    // The keyboard stays on the same bus, or on the board once that has gone.
    const held = section.contains?.(document.activeElement) ? document.activeElement.dataset : null;
    section.innerHTML = drawn = html;
    if (html.includes("departures-error") && typeof announceInspectorStatus === "function") announceInspectorStatus(DEPARTURES_LOST, 0);
    if (!held) return;
    const row = held.bus && section.querySelector(`[data-line="${held.line}"][data-bus="${held.bus}"]`);
    if (!row) section.tabIndex = -1;
    (row || section).focus({ preventScroll: true });
  };
  draw();
  // A bus opens its way, stops and times, and the map goes to it.
  section.addEventListener?.("click", (event) => {
    const button = event.target.closest("button[data-bus]");
    if (!button) return;
    placesMapSeeBus({ kind: "bus", line: button.dataset.line, id: button.dataset.bus }, button);
  });
  window.Transit?.countdown({
    draw,
    loadedAt: data.fetchedAt,
    alive: () => Boolean(section.isConnected) && state.selected?.item === place,
    load: async () => {
      let answered = false;
      try {
        if (!navigator.onLine) return;
        state.transportLookupCache.delete(transportCacheKey(place, type));
        const next = await fetchTransportDeparturesData(place, type);
        answered = Boolean(next && !next.error && next.departures);
        if (answered) data = next;
      } finally {
        failed = !answered;
      }
    },
  });
}

const DEPARTURES_LOST = "Live times are not available right now.";
// An answer this old with nothing left on it says nothing (js/transit.js has the same rule).
const DEPARTURES_STALE_MS = 120000;

function departuresBoardHtml(data, type, now, failed = false) {
  const rows = window.Transit ? window.Transit.boardRows(data.departures, data.fetchedAt ?? now, now, window.TflLiveTrains?.serverNow(data, now)) : data.departures;
  if (!rows.length) {
    return failed || now - (data.fetchedAt ?? now) > DEPARTURES_STALE_MS
      ? `<p class="departures-error">${DEPARTURES_LOST}</p>`
      : `<p class="empty departures-empty">No departures in the next few minutes.</p>`;
  }

  const stopLabel = data.stopName ? `<p class="departures-stop-name">${escapeHtml(data.stopName)}</p>` : "";
  const stopDirection = type === "bus" && data.stopDirection
    ? `<p class="departures-stop-direction">Buses towards ${escapeHtml(data.stopDirection)}</p>`
    : "";
  return `<h3 class="detail-section-heading departures-heading">Next departures</h3>${stopLabel}${stopDirection}
    <ul class="departures-list">
      ${rows.map((d) => {
        const goes = type === "bus" && d.vehicleId;
        // At a bus stop the time of day the bus is expected goes before the minutes (js/transit.js).
        const time = type === "bus" && d.clock ? window.Transit.timeText(d) : d.time ?? (d.due ? "Due" : `${d.minutesAway} min`);
        const cells = `
          <span class="departure-line">${escapeHtml(d.line)}</span>
          <span class="departure-direction">${escapeHtml(d.direction)}</span>
          <span class="departure-time${d.due ? ' due' : ''}">${escapeHtml(time)}</span>`;
        return goes
          ? `<li class="departure-item has-go"><button class="departure-go" type="button" data-line="${escapeHtml(d.lineId)}" data-bus="${escapeHtml(d.vehicleId)}">${cells}<span class="town-row-chevron" aria-hidden="true">\u203a</span></button></li>`
          : `<li class="departure-item">${cells}</li>`;
      }).join("")}
    </ul>`;
}

function distanceToLineSegment(lat, lon, lat1, lon1, lat2, lon2) {
  // Calculate distance from point to line segment in metres
  const d12 = distanceMetres(lat1, lon1, lat2, lon2);
  
  if (d12 === 0) {
    return distanceMetres(lat, lon, lat1, lon1);
  }
  
  // Calculate the projection of the point onto the line
  const dx = lon2 - lon1;
  const dy = lat2 - lat1;
  const t = Math.max(0, Math.min(1, ((lon - lon1) * dx + (lat - lat1) * dy) / (dx * dx + dy * dy)));
  
  const projLat = lat1 + t * dy;
  const projLon = lon1 + t * dx;
  
  return distanceMetres(lat, lon, projLat, projLon);
}

// forEachGeojsonCoordinate, walkCoordinates → js/normalize.js

function projectLonLat(longitude, latitude) {
  const clamped = clamp(latitude, -85, 85);
  const rad = clamped * Math.PI / 180;
  return {
    x: longitude,
    y: -Math.log(Math.tan(Math.PI / 4 + rad / 2)) * 180 / Math.PI,
  };
}

function unprojectPoint(point) {
  const latitude = (2 * Math.atan(Math.exp((-point.y) * Math.PI / 180)) - Math.PI / 2) * 180 / Math.PI;
  return { longitude: point.x, latitude };
}

function rawWorldToScreen(point) {
  return {
    x: point.x * state.viewport.scale + state.viewport.tx,
    y: point.y * state.viewport.scale + state.viewport.ty,
  };
}

function rawScreenToWorld(x, y) {
  return {
    x: (x - state.viewport.tx) / state.viewport.scale,
    y: (y - state.viewport.ty) / state.viewport.scale,
  };
}

function rotateScreenPoint(point, center, degrees) {
  const radians = toRadians(degrees);
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const dx = point.x - center.x;
  const dy = point.y - center.y;
  return {
    x: center.x + dx * cos - dy * sin,
    y: center.y + dx * sin + dy * cos,
  };
}

// Flat (untilted) screen position: the raw viewport transform plus the heading-up
// rotation — the map as it would look at zero tilt. Viewport fitting and "is this point
// still on screen" checks must use this rather than worldToScreen: near the top of a
// tilted screen the projection compresses huge world distances into a few pixels, so
// tilted coordinates would read as "point near the edge" and retrigger a re-fit every
// frame.
function worldToScreenFlat(point) {
  const raw = rawWorldToScreen(point);
  const frame = flatProjectionFrame();
  if (!frame.rotating) return raw;
  // Rotates about the camera origin (cameraOriginPoint), the same point the viewport
  // transform anchors at the focus -- pivoting on the GPS fix instead would swing a browse
  // anchor's framing around the screen every time the compass moved.
  const dx = raw.x - frame.pivot.x;
  const dy = raw.y - frame.pivot.y;
  return {
    x: frame.pivot.x + dx * frame.cos - dy * frame.sin,
    y: frame.pivot.y + dx * frame.sin + dy * frame.cos,
  };
}

// The heading-up rotation and the point it pivots on, for the current frame. worldToScreenFlat runs
// for every vertex of every road, path and polygon, and each call used to re-derive both (whether
// heading-up is active, the rotation, the camera origin and its projection), none of which change
// within a frame. In the tilted view that was a large share of the frame's cost. Reused only while
// everything they are derived from is unchanged, and never past the frame they were made in, so a
// fit or hit test that changes the viewport or selection between calls still gets fresh values.
function flatProjectionFrame() {
  const cached = _flatProjectionFrame;
  const view = state.viewport;
  if (cached
    && cached.epoch === _flatProjectionEpoch
    && cached.scale === view.scale && cached.tx === view.tx && cached.ty === view.ty
    && cached.userLocation === state.userLocation
    && cached.selected === state.selected
    && cached.compassHeading === state.compassHeading
    && cached.renderedHeading === state.renderedNavigationHeading
    && cached.userHeading === state.userHeading
    && cached.nearbyAnchor === state.nearbyAnchor
    && cached.slide === state.nearbyOriginTransition
    && cached.cameraSlide === state.cameraOriginTransition) {
    return cached;
  }
  const rotation = navigationMapRotationDegrees();
  const rotating = Boolean(rotation) && Boolean(mapRotationPivot());
  const radians = rotating ? toRadians(rotation) : 0;
  _flatProjectionFrame = {
    epoch: _flatProjectionEpoch,
    scale: view.scale, tx: view.tx, ty: view.ty,
    userLocation: state.userLocation,
    selected: state.selected,
    compassHeading: state.compassHeading,
    renderedHeading: state.renderedNavigationHeading,
    userHeading: state.userHeading,
    nearbyAnchor: state.nearbyAnchor,
    slide: state.nearbyOriginTransition,
    cameraSlide: state.cameraOriginTransition,
    rotating,
    pivot: rotating ? rawWorldToScreen(mapRotationPivot()) : null,
    cos: Math.cos(radians),
    sin: Math.sin(radians),
  };
  return _flatProjectionFrame;
}

// Screen position everything on the main canvas is drawn at, tilt included.
function worldToScreen(point) {
  const flat = worldToScreenFlat(point);
  if (!tiltActive()) return flat;
  return tiltProjectScreenPoint(flat);
}

// Overlay elements use the current heading-up rotation so they stay aligned with
// map features while compass updates trigger full-canvas redraws.
function worldToScreenForOverlay(point) {
  if (state.headingUpEntryAnim != null) return worldToScreen(point);
  const raw = rawWorldToScreen(point);
  const rotation = currentNavigationMapRotationDegrees();
  if (!rotation || !mapRotationPivot()) return raw;
  return rotateScreenPoint(raw, rawWorldToScreen(mapRotationPivot()), rotation);
}

// Projects an overlay canvas position through the active tilt perspective so pins
// appear at the correct depth but remain upright (billboard) on the flat overlay canvas.
// Also returns the perspective-divide `scale` it computed (matching
// projectCanvasPoint) so callers can detect points whose scale has blown up toward the
// camera's behind-pivot singularity without recomputing the projection a second time.
// The early "flat" fallback below (tilt inactive / no user location) has no scale
// property; callers that need one in every case should treat a missing scale as "not
// tilted" rather than assuming it's always present.
function worldToScreenForOverlayTilted(point) {
  const flat = worldToScreenForOverlay(point);
  if (!tiltActive() || !state.userLocation) return flat;
  // During heading-up entry, worldToScreenForOverlay delegates to worldToScreen so the
  // animation's intermediate camera already includes tilt. Applying tiltProjectScreenPoint
  // again here would project every overlay twice for the duration of that transition.
  if (state.headingUpEntryAnim != null) return flat;
  return tiltProjectScreenPoint(flat);
}

// Projects a raw canvas-pixel point through the active tilt perspective.
// Used to place radar/overlay elements in the same 3D space as the terrain canvas.
function projectCanvasPoint(px, py) {
  if (!tiltActive() || !state.userLocation) return { x: px, y: py, scale: 1 };
  return tiltProjectScreenPoint({ x: px, y: py });
}

// The canvas point the tilt's perspective projection draws at (x, y): the screen position the same ground has
// before the tilt is applied. The identity when 3D is off. Both screenToWorld and the cursor-anchored zoom
// (viewportTranslationFor) need it, since the viewport pans and zooms the flat map and the tilt is applied after.
function tiltUnprojectCanvasPoint(x, y) {
  let screenX = x, screenY = y;

  if (tiltActive() && state.userLocation) {
    const tiltDeg = tiltRotateXDeg();
    if (tiltDeg > 0) {
      const cam = tiltProjection();
      const origin = cam ? { x: cam.originX, y: cam.originY } : rawWorldToScreen(cameraOriginPoint());
      const dpr = pixelRatio();
      const perspective = tiltPerspectivePx();
      const T = tiltDeg * Math.PI / 180;
      const c = Math.cos(T);
      const s = Math.sin(T);

      // Convert screen offset to CSS pixels
      const x_rel = (screenX - origin.x) / dpr;
      const y_rel = (screenY - origin.y) / dpr;

      // Reverse the perspective projection
      // From forward: y' = dy * cos(T) * perspective / (perspective - dy * sin(T))
      // Solving for dy: dy = y_rel * perspective / (c * perspective + y_rel * s)
      //
      // That denominator vanishes exactly at the horizon and flips sign above it, so a
      // screen row at or above the horizon (every row above it is sky, and rows near it
      // are unboundedly far away) would unproject to an infinite or negative-distance
      // world point. Clamping to the row the far clip projects to keeps the inverse
      // finite and consistent with the forward projection's own draw distance.
      // Ahead of the pivot the closed form above holds; behind it the forward scale is eased
      // (see tiltDepthScale), so tiltUnprojectDy bisects on the forward map instead.
      const farClip = tiltFarClipCssPx();
      const yRelMin = Number.isFinite(farClip)
        ? -farClip * c * (perspective / (perspective + farClip * s))
        : -Infinity;
      const y_clamped = Math.max(y_rel, yRelMin);
      const dy = tiltUnprojectDy(y_clamped, s, c, perspective);
      const scale = tiltDepthScale(dy, s, perspective);
      const dx = x_rel / scale;

      // Convert back to screen pixels, accounting for the un-projected values
      screenX = origin.x + dx * dpr;
      screenY = origin.y + dy * dpr;
    }
  }
  return { x: screenX, y: screenY };
}

function screenToWorld(x, y) {
  // Handle tilt projection first (if active), then rotation
  const flat = tiltUnprojectCanvasPoint(x, y);
  const screenX = flat.x, screenY = flat.y;

  // Handle rotation (heading-up mode)
  const rotation = navigationMapRotationDegrees();
  if (!rotation || !mapRotationPivot()) return rawScreenToWorld(screenX, screenY);
  const unrotated = rotateScreenPoint({ x: screenX, y: screenY }, rawWorldToScreen(mapRotationPivot()), -rotation);
  return rawScreenToWorld(unrotated.x, unrotated.y);
}

function canvasPoint(event) {
  const rect = (els.mapStage || els.canvas).getBoundingClientRect();
  const dpr = pixelRatio();
  return {
    x: (event.clientX - rect.left) * dpr,
    y: (event.clientY - rect.top) * dpr,
  };
}

function centerPoint() {
  const r = visibleCanvasRect();
  return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
}

function isNearCanvas(point, margin) {
  const r = visibleCanvasRect();
  return point.x >= r.x - margin && point.y >= r.y - margin
    && point.x <= r.x + r.width + margin && point.y <= r.y + r.height + margin;
}

function requestDraw() {
  if (state.animationFrame) return;
  state.animationFrame = requestAnimationFrame(draw);
  state.animationFrameRequestedAt = performance.now();
}

function postDraw() {
  syncNorthButton();
  if (headingUpActive()) updateHeadingUpCanvasRotationTransform();
}

function setStatus(_message) {
}

function formatWalkTime(metres) {
  if (!Number.isFinite(metres)) return "Not recorded";
  const minutes = metres / (5000 / 60);
  if (minutes < 1) return "Under 1 min walk";
  if (minutes < 60) return `~${Math.round(minutes)} mins walk`;
  const hours = Math.floor(minutes / 60);
  const mins = Math.round(minutes % 60);
  return mins > 0 ? `~${hours} hr ${mins} mins walk` : `~${hours} hr walk`;
}

// How long .walk-chip--enter stays on the chip: its child values animation runs to 620ms (240ms delay + 380ms,
// css/inspector.css), and removing the parent class earlier would cut that animation short. Reduced motion has no
// animation, so the timer clears the class there too.
const WALK_CHIP_ENTER_MS = 640;

// Rewrites the walking figure only when its markup changes. A live refresh that changes nothing used to
// replace the chip node anyway, detaching it under the reader's tap, a measure or a running animation.
function setLiveWalkFigure(pill, html) {
  if (pill._liveFigure === html) return false;
  pill._liveFigure = html;
  // A new figure must not take the keyboard off the chip.
  const held = pill.contains(document.activeElement);
  pill.innerHTML = html;
  if (held) pill.querySelector("button")?.focus({ preventScroll: true });
  return true;
}

function updateSelectedDetailFields() {
  if (!state.selected) return;
  const item = selectedCompassTarget();
  if (!item) return;
  const distancePill = els.inspectorBody && els.inspectorBody.querySelector('[data-live-field="distance"]');
  // No shared location: there is no walking figure to show, so a place's slot offers to share it. With no position
  // at all too, so the slot waits on a tap and offers again after a refusal.
  if (distancePill && !hasRealLocation()) setLiveWalkFigure(distancePill, state.selected.type === "landmark" ? walkAskHtml() : "");
  if (!state.userLocation) return;
  // Prefer the real road/path route length (matches the drawn route line) once it's
  // available; fall back to the plain straight-line distance otherwise (routing graph
  // still building, item has no routable point e.g. a path/water feature, or no route
  // could be found) so the figure is never blank.
  const routedMetres = selectedRouteMetres(item);
  const noWalkableRoute = routedMetres != null && state.routingGraphReady && state.routingGraph && item.point
    && typeof selectedRouteIsFallback === "function" && selectedRouteIsFallback(item);
  const metres = routedMetres != null ? routedMetres : distanceFromUser(item);
  // The first figure replaces the loading chip and opens out into its slot (.walk-chip--enter). Later
  // updates only swap the numbers, so the chip never replays its entrance.
  // Too far to walk there is no figure: walkInfoExpandableHtml gives the crossed-out walker.
  if (distancePill && hasRealLocation() && !canGuideToPlaces() && Number.isFinite(metres)) {
    setLiveWalkFigure(distancePill, walkInfoExpandableHtml(metres));
  }
  // While the arrival line shows, the pill says "Here" instead of a walking figure that could contradict it.
  const arrived = Boolean(arrivalLineText(arrivalCurrentStep()));
  // Paths and roads still on their way: the figure would be the straight line presented as a route.
  if (distancePill && !arrived && walkRoutePendingNow(item)) {
    // Under the 3D look at the place no route is drawn, and so nothing else asks for the graph.
    ensureRoutingGraph();
    if (!distancePill.querySelector(".walk-chip--route-pending")) distancePill.innerHTML = walkRoutePendingHtml();
    distancePill._liveFigure = null; // the next figure is written, even one shown before
    updateCowTimeAgoField();
    return;
  }
  if (distancePill && canGuideToPlaces() && (arrived || Number.isFinite(metres))) {
    const isFirstFigure = !distancePill.querySelector(".walk-chip--ready");
    const changed = setLiveWalkFigure(distancePill, arrived ? walkHereHtml() : noWalkableRoute ? walkNoRouteHtml() : walkInfoExpandableHtml(metres));
    if (changed && isFirstFigure) {
      // The entrance clips its own overflow while the chip opens out, which also clips the chip's 44px hit area
      // (its ::after). Drop the class once the open-out has run, so the chip keeps its tap target.
      const entering = distancePill.querySelector(".walk-chip--ready");
      if (entering) {
        entering.classList.add("walk-chip--enter");
        setTimeout(() => entering.classList.remove("walk-chip--enter"), WALK_CHIP_ENTER_MS);
      }
    }
  }
  updateCowTimeAgoField();
}

function formatTimeAgo(timestamp) {
  if (!timestamp) return null;
  const seconds = Math.floor((Date.now() - timestamp) / 1000);
  if (seconds < 60) return "just now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min${minutes === 1 ? "" : "s"} ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} hr${hours === 1 ? "" : "s"} ago`;
  const days = Math.floor(hours / 24);
  return `${days} day${days === 1 ? "" : "s"} ago`;
}

// "When" row for an event's detail view -- "Sat 18 Oct, 10am–4pm" for a same-day range,
// "Sat 18 Oct – Sun 19 Oct" spanning days, or just the start time when there's no endsAt.
function formatEventWhen(event) {
  const starts = event && event.startsAt ? new Date(event.startsAt) : null;
  if (!starts || Number.isNaN(starts.getTime())) return null;
  const ends = event && event.endsAt ? new Date(event.endsAt) : null;
  const validEnds = ends && !Number.isNaN(ends.getTime()) ? ends : null;

  // The forest, and everyone walking in it, is in the UK -- fixed rather than the device's own
  // zone, so a visitor from elsewhere (or a CI runner in any zone) sees the same local time a
  // Londoner would, not their own offset re-applied to a UK event.
  const dateFmt = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "Europe/London" });
  const timeFmt = new Intl.DateTimeFormat("en-GB", { hour: "numeric", minute: "2-digit", timeZone: "Europe/London" });

  const dayFmt = new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit", timeZone: "Europe/London" });

  if (!validEnds) return `${dateFmt.format(starts)}, ${timeFmt.format(starts)}`;
  // Same day means the same UK calendar day, not the device's.
  if (dayFmt.format(starts) === dayFmt.format(validEnds)) {
    return `${dateFmt.format(starts)}, ${timeFmt.format(starts)}–${timeFmt.format(validEnds)}`;
  }
  return `${dateFmt.format(starts)} – ${dateFmt.format(validEnds)}`;
}

function eventStatusLabel(event, nowMs = Date.now()) {
  if (isEventLive(event, nowMs)) return "Happening now";
  const starts = event && event.startsAt ? new Date(event.startsAt).getTime() : NaN;
  return Number.isFinite(starts) && starts > nowMs ? "Upcoming" : null;
}

// This is when the app last checked the feed, not a timestamp supplied by the collar.
function cowPositionLastChecked() {
  const age = formatTimeAgo(state.cowLastUpdatedAt);
  return age ? `Position last checked ${age}` : "Position last checked: not recorded";
}

function updateCowTimeAgoField() {
  if (!state.selected || state.selected.type !== "cow") return;
  const el = els.inspectorBody && els.inspectorBody.querySelector('[data-live-field="cow-updated"]');
  if (!el) return;
  el.textContent = cowPositionLastChecked();
}

function displayValue(value) {
  if (value === null || value === undefined || value === "") return "Not recorded";
  return String(value);
}

function estimateTreeAgeFromGirth(tree) {
  const girthMetres = Number(tree && tree.girthMetres);
  if (!Number.isFinite(girthMetres) || girthMetres <= 0) return null;

  const girthCentimetres = girthMetres * 100;
  const growthModel = growthModelForTree(tree);
  const estimatedYearsAtMeasurement = Math.max(1, Math.round(girthCentimetres / growthModel.cmPerYear));
  const gpsDate = parseLooseDate(tree && tree.dateGpsd);
  const today = new Date();

  let estimatedYearsToday = estimatedYearsAtMeasurement;
  if (gpsDate) {
    const elapsedYears = Math.max(0, (today.getTime() - gpsDate.getTime()) / (365.2425 * 24 * 60 * 60 * 1000));
    estimatedYearsToday = Math.max(1, Math.round(estimatedYearsAtMeasurement + elapsedYears));
  }

  const estimatedStartYear = today.getFullYear() - estimatedYearsToday;
  // Without a usable measurement date the girth is taken as today's, so the label says so.
  const basis = gpsDate ? "" : " at today’s girth";
  return `~${estimatedYearsToday} years${basis} (c.${estimatedStartYear})`;
}

function growthModelForTree(tree) {
  const speciesText = [
    tree && tree.commonName,
    tree && tree.latinName,
    tree && tree.treeForm,
  ].filter(Boolean).join(" ").toLowerCase();

  const growthRates = [
    { tokens: ["yew", "taxus"], cmPerYear: 1.5 },
    { tokens: ["oak", "quercus"], cmPerYear: 2.5 },
    { tokens: ["beech", "fagus"], cmPerYear: 2.3 },
    { tokens: ["hornbeam", "carpinus"], cmPerYear: 2.4 },
    { tokens: ["lime", "tilia"], cmPerYear: 2.7 },
    { tokens: ["ash", "fraxinus"], cmPerYear: 2.8 },
    { tokens: ["chestnut", "castanea", "aesculus"], cmPerYear: 3.0 },
    { tokens: ["sycamore", "acer pseudoplatanus"], cmPerYear: 3.2 },
    { tokens: ["maple", "acer"], cmPerYear: 3.0 },
    { tokens: ["elm", "ulmus"], cmPerYear: 2.9 },
    { tokens: ["birch", "betula"], cmPerYear: 3.5 },
    { tokens: ["alder", "alnus"], cmPerYear: 3.6 },
    { tokens: ["willow", "salix"], cmPerYear: 4.2 },
    { tokens: ["poplar", "populus"], cmPerYear: 4.8 },
  ];

  for (const model of growthRates) {
    if (model.tokens.some((token) => speciesText.includes(token))) {
      return model;
    }
  }

  return { cmPerYear: 2.9 };
}

// The tree register's GPS date arrives as an ISO day ("2006-12-12"), an Excel day serial ("42032"), a bare year ("2004") or junk ("0", "3.7").
// Each is read by hand, never by new Date(text): engines disagree on those strings (Safari reads "0" as the year 0, which made a young tree
// ~2000 years old). A date outside 1990 to next year is no GPS date, so the age falls back to the age at measurement.
const TREE_GPS_FIRST_YEAR = 1990;
function parseLooseDate(value) {
  if (!value) return null;
  const lastYear = new Date().getFullYear() + 1;
  const inRange = (date) => (date && Number.isFinite(date.getTime()) && date.getFullYear() >= TREE_GPS_FIRST_YEAR && date.getFullYear() <= lastYear ? date : null);
  if (value instanceof Date) return inRange(value);

  const text = String(value).trim();
  const iso = text.match(/^(\d{4})-(\d{2})-(\d{2})(?:$|[T ])/);
  if (iso) {
    const [year, month, day] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
    const parsed = new Date(year, month - 1, day);
    return parsed.getFullYear() === year && parsed.getMonth() === month - 1 && parsed.getDate() === day ? inRange(parsed) : null;
  }
  if (/^\d{4}$/.test(text)) return inRange(new Date(Number(text), 0, 1));
  if (/^\d{5}$/.test(text)) {
    // Excel counts days from 1899-12-30.
    const serial = new Date(Date.UTC(1899, 11, 30 + Number(text)));
    return inRange(new Date(serial.getUTCFullYear(), serial.getUTCMonth(), serial.getUTCDate()));
  }
  const dayMonthYear = text.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})$/);
  if (!dayMonthYear) return null;
  const day = Number(dayMonthYear[1]);
  const month = Number(dayMonthYear[2]);
  const rawYear = Number(dayMonthYear[3]);
  const year = rawYear < 100 ? 2000 + rawYear : rawYear;
  const parsed = new Date(year, month - 1, day);
  return parsed.getFullYear() === year && parsed.getMonth() === month - 1 && parsed.getDate() === day ? inRange(parsed) : null;
}

// normalizeFolkloreLocations, isGenericFolkloreLocation, parseFolkloreCoordinates → js/normalize.js
// classifyFolklore*, normalizeTag, addExpandedTag, buildFolkloreCategoryTags,
// buildOsmCategoryTags, hasPlaceTag, filterKindEmoji, filterKindColor → js/categories.js

function pixelRatio() {
  return Number(els.canvas.dataset.dpr || cappedDevicePixelRatio());
}
