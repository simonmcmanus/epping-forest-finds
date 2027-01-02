// Epping Forest Finds — the 3D Places map: whether to use it, and when it shows. The engine (js/places-map-3d.js, global
// PlacesMap3d) is loaded only when /places/ or a town page is showing; until then, and wherever it cannot run, the 2D map
// is the map (spec/spec-data-rendering.md, "3D Places map").
//
// A classic script loaded before js/app.js (see app.html). At load time it remembers its own tag and its state, and on
// /places/ itself asks for what the 3D map begins on; the app's hooks call in once boot() has begun. The screen is read from the app's state after each draw,
// so every way of arriving or leaving settles the same way:
//   forest          /places/ (state.townChoosing), also behind Settings and Feedback opened over it. And the
//                   Community screen, with the reader's own pins on it and the camera framing them ("mine")
//   town:<slug>     a town's About page: that town raised by itself, in 3D. With a category chosen, or on its Nearby tab, the
//                   same town with the app's own pins on it ("pinned")
//   place:<slug>:<key>  the page of a place, a tree or a cow on a town's land, however it was opened: the camera goes down to it
//                   Settings and Feedback opened over a raised town or such a place leave it there behind them
//   none            anything else: the 2D map alone. From a raised town the engine falls into it ("falling"), if what has
//                   opened is a view of the map; otherwise it fades off
// On a phone /places/ is the whole screen: its sheet rests at its peek (the "sheet" part at the end).

const PLACES_MAP_SCRIPT = typeof document !== "undefined" && document.currentScript ? document.currentScript.getAttribute("src") : "js/places-map.js";
// How long the person is away from Places and the town pages before the 3D map goes altogether. Its large pictures and its
// canvases are given back within seconds of its leaving the screen (slim, places-map/src/index.js).
const PLACES_MAP_RELEASE_MS = 600000;
// With no more places than this chosen on a town, or in a group that is tapped, the camera looks how they stand as groups and pins.
const PLACES_MAP_FEW = 300;
// How far inside the clear part of the map the place of a group or a pin stands for all of its face to be in it: from a side, and under the top.
const PLACES_MAP_FACE = [24, 40];
// How soon after the page is back in view a lost graphics context still counts as lost while it was away.
const PLACES_MAP_BACK_MS = 5000;
// A context lost in front of the reader is worth another try, but not one that goes again within this.
const PLACES_MAP_STEADY_MS = 60000;
// How long the engine's script may take before the 2D map is shown instead.
const PLACES_MAP_SCRIPT_MS = 25000;
// The engine's SPEAKS. An older page with no kept engine can be given a newer one, which is then not run.
const PLACES_MAP_SPEAKS = 1;
// How long the panel's size has held still when it is measured.
const PLACES_MAP_SETTLED_MS = 80;
// The share of the page a phone's sheet has when it rests (css/map-ui.css): pulled up further it goes over the land. It is right up when it
// leaves less than this share of the page in sight.
const PLACES_MAP_SHEET_RESTS = 0.5;
const PLACES_MAP_SHEET_UP = 0.125;
// What the 2D map shows better than a few pins can: walks and trails are lines on the ground. (Water is pins there too.)
const PLACES_MAP_FLAT = new Set(["walks", "waymarked_trails"]);
// The pins of a category drop on to the raised town this far, for this long each, the furthest from the middle this much later.
const PLACES_MAP_DROP_PX = 26;
const PLACES_MAP_DROP_LATER_MS = 180;
// The pins of the 2D map come last on the way down into it: once this much of it has come up through the painted land, and all of
// them within this long of each other.
const PLACES_MAP_LANDING_AT = 0.45;
const PLACES_MAP_LANDING_LATER_MS = 60;
// How far up from its place, and how wide, the pin of an open place takes a tap.
const PLACES_MAP_HELD_PX = 52;
// A reader who walks over the border of the town whose place is open is in the other view of it once they are this far past it, and it is
// looked at again when they have moved this far.
const PLACES_MAP_BORDER_METRES = 60;
const PLACES_MAP_MOVED_METRES = 8;
// The way across the whole forest is drawn with no more points than show: at the most this many metres from where it really goes, for how
// near it is seen, and never more than this many pixels.
const PLACES_MAP_THIN_METRES = [2, 8, 30];
const PLACES_MAP_THIN_PX = 0.8;

const placesMap3d = {
  // `trains` and `buses`: what asks TfL for the real ones, once each has been needed.
  // `failed`: no 3D until a reload. `lost`: the one screen that could not be made this time, which is on the 2D map.
  map: null, trains: null, buses: null, loading: false, failed: false, lost: null, supported: null, scheduled: false,
  // "hidden", "falling", or the screen it is showing.
  mode: "hidden", manualFlatAt: null,
  // `leaving`: the move from a town back to the forest is under way. `under`: the camera of the 2D map's last paint.
  opened: false, move: 0, leaving: false, forced: false, under: "",
  // The screen that a next town's name was pressed for, until it is showing.
  onward: "",
  // The click that is about to change the screen: the engine's move follows once the app has changed it.
  tap: null,
  // The screen the last sync saw.
  screen: "", retry: 0,
  // A link from outside the app is opening a place to be walked to (js/router.js).
  settingOff: false,
  // The raised town a tapped direction came from, retained through manual 2D/3D toggles.
  routeHandoffTown: "",
  routeHandoffTarget: null,
  routePitchHeld: false,
  lastRouteFlatPose: null,
  leanPose: null,
  // Places' own sheet on a phone: `before` is what it was when Places opened, `sheet` how Places had it when a town was opened.
  // `covered`: that was kept because Settings or the like only went over Places.
  before: null, sheet: null, covered: false,
  // When the graphics context was last lost in front of the reader, and when the page last came back into view.
  lostAt: -Infinity, backAt: -Infinity,
  // The camera has been told to frame the Community screen's pins: `mine`, and `own` for which of them and on which map.
  mine: false, own: "", ownMap: null,
  // The turn of the camera that the panel's arrows were last drawn for, and the timer for when it rests.
  turned: NaN, turning: 0, turns: false,
  // What was open before Places: the town, and whether it was a view of the map at all.
  came: null,
  standsFor: null, // the town that the visit began at, where the head had no picture of it up yet
  // The panel for a bus, a stop or a train: TfL's last answers, the stops of the buses shown in it, the address it opened on,
  // and whether it is picking a bus or raising a town itself.
  // `answersLost`: the last thing heard of each feed was that there is no answer. `panelRaised`: the panel brought a folded
  // sheet up.
  answers: { bus: undefined, train: undefined }, answersLost: { bus: false, train: false }, ways: new Map(), panelHref: "", picking: false, going: false,
  panelOpen: false, panelRaised: false,
  // The stop picked from a bus's list, which has the app's pin on it: { longitude, latitude, point }.
  stop: null,
  // The still picture of the forest, or of one town (`slug`), while it stands in for the 3D one: { el, of, slug, kind, src, going, and
  // where it is }. `up`: until when it is on its way up, on the clock of performance.now().
  still: null,
  release: 0, size: "", measuredAt: 0, insets: { left: 0, top: 0, right: 0, bottom: 0 }, foot: 0, framed: "", marks: null,
  // The markers the 2D map last painted: the engine clears its trees from over them.
  painted: [],
  // Members of groups the reader has opened keep their pins even when a monument stands for them.
  revealed: new Set(),
  // The raised town has the app's pins of the chosen places on it: since when they have been dropping on to it (0: they were
  // there already), and which choice they are of. `old`: pins that are on their way out, { markers, at }. `held`: the place
  // that has just been opened keeps its pin until the town has fallen into the 2D map, and for as long as the town stays up behind
  // its page. `spot`: where that pin is, which stays there when the others drop in round it again. `place`: what is open there, and
  // `behind`: Settings or the like was over it when the pin was last drawn.
  // `fresh`: they have just come (js/renderer.js, crowdMarkers).
  pinned: false, fresh: false, dropAt: 0, choice: "", old: null, held: false, spot: null, place: null, stays: null, behind: false,
  // The 2D map has been on the screen.
  seen: false,
  // On the way down into the 2D map: { markers }, its own pins. They are not in the picture of it that the land turns into, but
  // come up over that, upright, where it has them; under a town's small buildings only once the 2D map itself is there.
  landing: null,
  // When it last landed there.
  landedAt: -Infinity,
  // The choice that the pins the 2D map last painted were of.
  flat: "",
  // What the reader has moved the 3D map away from ("forest" or a town), while its way-back pill shows, and where that is.
  away: null, pill: null,
  // The way to the place that is open, as the 3D map was last told it (placesMapGuide).
  guide: null,
  // Whether the reader is outside the town that place is in, and where they were when that was last looked at: { slug, is, latitude, longitude }.
  // `whole`: the map that the whole forest is being made on for them.
  outside: null, whole: null,
  // A sensor has said how the phone is held (placesMapLean).
  lifts: false,
  // The address of what was opened straight from the forest: Back from it is to the forest as it was seen then.
  aside: "",
  // The screen that has been made ready for a tap (placesMapReady).
  ready: "",
  // What the page of a place still takes once the camera is on its way to it (placesMapGoes): { type, item, pieces, drawn }.
  rest: null,
  // Pointers down anywhere on the page.
  fingers: new Set(),
  // The still pictures of towns that have been fetched ahead, by their address.
  stills: new Map(),
  // What has been asked for before the engine was there to do it (placesMapAsk): the script, the files of the pictures by their
  // address until the engine takes them, and how much of the wait is over. `noScript`: the last request for the script failed or was too slow. `again`: it failed, and can be asked for once more.
  // `ahead`: the idle fetching of a visit has had its turn.
  script: null, noScript: false, again: false, askedAt: 0, asked: new Map(), here: 0, ahead: false, coming: null,
  // The one timer that looks whether to fetch ahead, and the address it last looked on ("" if a finger or a move was in the way).
  looking: 0, looked: "",
  // The timers that the app's cards wait for on a town's page (placesMapCards).
  cards: null, stood: null,
  // What says that the forest is on its way (placesMapWake): { land, pill, timers }. `woken`: who waits for that to be over.
  waking: null, woken: [],
};

function placesMapStage() { return document.getElementById("placesMapStage"); }

// Whether the device can draw it. Asked once: it does not change on a page.
function placesMapSupported() {
  // Without js/places-town-still.js there is no 3D map.
  if (placesMap3d.supported === null) placesMap3d.supported = typeof placesMapCanDraw === "function" && placesMapCanDraw();
  return placesMap3d.supported;
}

// Whether this device could draw it once it is saved, whatever the connection is now: for what saves it (js/places-map-offline.js).
function placesMapCouldSave() {
  if (placesMapSupported()) return true;
  if (placesMap3d.couldSave === undefined) placesMap3d.couldSave = typeof placesMapCanDraw === "function" && placesMapCanDraw(true);
  return placesMap3d.couldSave;
}

// Whether the 3D map is what this device shows: switched on, not failed and supported.
function placesMapShows() { return map3dPreferenceOn() && !placesMap3d.failed && placesMapSupported(); }
// The Explore tab then leads to the forest (js/nav.js), and its address says where it leads, for a new tab. Not while the
// engine could not be fetched.
function placesMapExplores() { return placesMapShows() && !placesMapNoEngine(); }

// Whether the Community screen is open: it is the forest, with the reader's own pins.
function placesMapMine() { return typeof communityScreenOpen === "function" && communityScreenOpen(); }
// Where those pins are, [[lon, lat], ...]: the reader's checks and visits, not other people's reports, and none off the 3D land.
const placesMapOwnOf = new WeakMap();
function placesMapOwnPlaces() {
  if (!placesMapMine() || !state.dataLoaded || !loadedTowns()) return [];
  const lookup = communityIconLookup();
  if (!placesMapOwnOf.has(lookup)) {
    placesMapOwnOf.set(lookup, Array.from(lookup.community || [])
      .filter((mark) => mark.kind !== "moved" && townForPoint(loadedTowns(), mark.longitude, mark.latitude))
      .map((mark) => [mark.longitude, mark.latitude]));
  }
  return placesMapOwnOf.get(lookup);
}
// The camera comes no nearer than shows this much of the land round one pin, or a few that are close together.
const PLACES_MAP_OWN_METRES = 600;
function placesMapOwnSpan(places, metres = PLACES_MAP_OWN_METRES) {
  if (!places.length) return places;
  const [lons, lats] = [0, 1].map((k) => places.map((place) => place[k]));
  const [lon, lat] = [lons, lats].map((all) => (Math.min(...all) + Math.max(...all)) / 2);
  const north = metres / 2 / 111320;
  const east = north / Math.cos((lat * Math.PI) / 180);
  if (Math.max(...lons) - Math.min(...lons) >= 2 * east || Math.max(...lats) - Math.min(...lats) >= 2 * north) return places;
  return [...places, [lon - east, lat], [lon + east, lat], [lon, lat - north], [lon, lat + north]];
}
// Tells the 3D forest what its camera is to frame: the Community screen's pins, or (null) all of it. Behind Settings and the like
// it stays as it was.
function placesMapOwn() {
  const s = placesMap3d;
  if (!s.map || placesMapBehind()) return;
  const pins = placesMapMine() ? placesMapOwnPlaces() : null;
  const places = pins && placesMapOwnSpan(pins);
  const own = JSON.stringify(places);
  s.mine = Boolean(places);
  if (s.ownMap === s.map && s.own === own) return;
  // Back from the town's trees that were tapped there: the town is seen as it was left.
  const back = Boolean(places) && s.ownTrees;
  if (places) s.ownTrees = false;
  Object.assign(s, { own, ownMap: s.map });
  // The town that all of them are in, if one is: the engine raises that one among them.
  const towns = new Set((pins || []).map(([lon, lat]) => townForPoint(loadedTowns(), lon, lat)?.slug));
  s.map.own?.(places, towns.size === 1 ? [...towns][0] : null, back);
}

function placesMapAddress() {
  return window.location.pathname + window.location.hash;
}
function placesMapManuallyFlat() {
  return placesMap3d.manualFlatAt === placesMapAddress();
}
function placesMapScreen() {
  // Search owns a flat, interactive results map, even with 3D Always saved.
  if (state.searchScreenOpen || placesMapManuallyFlat()) return "none";
  if (!state.dataLoaded || !loadedTowns()) return "none";
  if (walkScreen()) return placesMapPlace() || "none";
  if (placesMapMine()) return !map3dPreferenceAlways() || !placesMapShows() ? "none" : placesMap3d.ownTown ? `town:${placesMap3d.ownTown}` : "forest";
  if ((state.townChoosing || (map3dPreferenceAlways() && placesMap3d.mine && placesMap3d.mode === "forest" && !state.filterScreenOpen)) && placesMapBehind()) return "forest";
  if (placesMapUnder()) return placesMap3d.mode;
  if (placesMapStillUnderPanel()) return `town:${placesMap3d.still.slug}`;
  if (!isOverviewScreenActive()) return placesMapPlace() || "none";
  if (state.townChoosing) return "forest";
  const group = placesMapGroup();
  if (group) return group;
  const route = townCategoryRoute(window.location.pathname);
  const match = /^\/places\/([a-z0-9-]+)\/(nearby\/?)?$/.exec(window.location.pathname);
  const slug = route ? route.townSlug : match && state.townSlug === match[1] ? match[1] : null;
  if (!slug || state.walksPage || !loadedTownBySlug(slug)) return "none";
  if (match && !match[2]) return `town:${slug}`;
  return placesMapPinnable() ? `town:${slug}` : "none";
}
// A category page, or a town's Nearby tab with everything or only some filters on, is the raised town with the pins of what was
// chosen. The 2D map is for lines on the ground alone (with others chosen too, those have their pins here), and for a group of
// pins that was opened on it.
function placesMapPinnable() {
  const chosen = state.overviewFilters;
  return !state.nearbyAnchor && !state.clusterExpanded && !(chosen.length && chosen.every((key) => PLACES_MAP_FLAT.has(key)));
}
// A group of pins that the raised town could be come no nearer to, and whose places are listed now: the town stays as it is, with
// their pins. Null for one that was opened on the 2D map.
function placesMapGroup() {
  const { mode } = placesMap3d;
  if (!state.clusterExpanded || !placesMapTown(mode)) return null;
  const town = loadedTownBySlug(placesMapSlug(mode));
  return town && state.clusterExpanded.items.every((item) => pointInTown(town, item.longitude, item.latitude)) ? `town:${town.slug}` : null;
}
// Whether the raised town that is the screen has pins on it: any address of a town but its own page.
function placesMapChosen() { return !/^\/places\/[a-z0-9-]+\/?$/.test(window.location.pathname); }
// A screen over Places that has nothing of its own to show on the map. Search has its own flat results map.
function placesMapBehind() {
  return secondaryScreenActive() && !state.searchScreenOpen && state.selected?.type !== "community";
}
// The same over a raised town, or over a place in it: that stays behind the panel as it is, with its pins. Not behind Filters, which
// are chosen for what the map shows.
// A place that 3D navigation put there goes with it.
function placesMapUnder() {
  const s = placesMap3d;
  // A change from Always to Auto takes a static detail (or Community's own town) off the map,
  // even when the Settings panel that made the change still covers it. Active navigation is independent.
  if (!map3dPreferenceAlways() && (s.mine || (s.mode.startsWith("place:") && !placesMapNavigationOn()))) return false;
  return placesMapTown(s.mode) && !(s.mode.startsWith("place:") && s.navKey && !placesMapNavigationOn()) && !state.filterScreenOpen && placesMapBehind();
}
// And over the still picture of a town, which goes on waiting for its live one.
function placesMapStillUnderPanel() { return placesMapStanding() && Boolean(placesMap3d.still.slug) && placesMap3d.mode === "hidden" && !state.filterScreenOpen && placesMapBehind(); }
// The pins that stay there, where the town has them now, or null while no such panel is over it.
function placesMapKeptPins() {
  if (!placesMapPinned() || !placesMapUnder()) return null;
  for (const marker of placesMap3d.painted) Object.assign(marker.screenPt, placesMapToScreen(marker.worldPt));
  return placesMap3d.painted;
}
// A tap on one of them: its place opens, or the camera comes nearer to the group.
function placesMapKeptPin(x, y) {
  let at = null;
  placesMapPinBoxes().forEach((box, i) => { if (x >= box.x && x <= box.x + box.w && y >= box.y && y <= box.y + box.h) at = placesMap3d.painted[i].items; });
  if (!at) return null;
  return () => {
    if (at.length > 1 && placesMap3d.map.nearer(at.map(({ longitude, latitude }) => [longitude, latitude]))) appHaptic("select");
    else if (at.length === 1) placesMapOpen({ kind: "place", link: placesMapLinks(at[0]).find(Boolean) });
  };
}
// Draws the pin of the place that is open (js/renderer.js), which it still is on the map while such a panel is over it. Its page
// comes back to a pin that has been there all along, so that does not fade in.
function placesMapAsOpen(run) {
  const s = placesMap3d;
  const { selected } = state;
  const under = placesMapUnder();
  if (under) state.selected = s.place;
  else if (s.behind && selected && s.place && selected.item === s.place.item) state.selectionTransition.startedAt = null;
  s.behind = under;
  try { run(); } finally { state.selected = selected; }
}
// In Always mode the page of a place or cow that stands on a town's land is the 3D map, however it was opened: the camera goes down
// to it, with no route and nothing following the reader. The walking chip on the page sets off (placesMapSetOff), and then it
// is the flat map with the route, as it is wherever there is no 3D. Null for any other screen.
// A cow that the town draws counts too: her pasture may reach over a border, and the collar with it.
const PLACES_MAP_VISITS = new Set(["landmark", "tree", "town-tree", "addedtree", "cow"]);
// A tree is somewhere to walk to, not to be looked at in 3D (prepareTappedPlaceNavigation, js/nav.js).
const TREE_SELECTIONS = new Set(["tree", "town-tree", "addedtree"]);
// The longest that a page waits for the frame before it (placesMapGoes).
const PLACES_MAP_PIECE_MS = 120;
// Whether the camera is down at such a page's place now.
function placesMapLooks() { return placesMap3d.mode.startsWith("place:") && !placesMapWalking() && !placesMapNavigationOn() && !window.__placesMap3dNavigate; }
// Set off: for good on this screen's entry in the history, so Back is to the look at the place again.
function placesMapWalking() { return placesMap3d.settingOff || Boolean(typeof history === "object" && history.state?.ffWalk); }
function placesMapNavigatingTo(picked) { return typeof nav3dFor === "function" && nav3dFor(picked); }
function placesMapPlace(picked = state.selected) {
  // Navigation goes to a walk's stop too, and from the flat map as well as from a raised town.
  if (placesMapNavigatingTo(picked)) {
    const to = nav3dDestination();
    return to ? `place:${to.slug}:${to.id}` : null;
  }
  // A tree has no 3D look: it is on the flat map, with the way to it.
  if (!map3dPreferenceAlways() || !PLACES_MAP_VISITS.has(picked?.type) || TREE_SELECTIONS.has(picked.type) || secondaryScreenActive() || placesMapWalking() || !placesMapShows() || placesMapNoEngine()) return null;
  const { type, item } = picked;
  if (!item || !item.point || !loadedTowns()) return null;
  const { mode } = placesMap3d;
  const up = placesMapTown(mode) ? loadedTownBySlug(placesMapSlug(mode)) : null;
  const town = up && (pointInTown(up, item.longitude, item.latitude) || (type === "cow" && placesMap3d.map?.cow?.(placesMapCow(picked))))
    ? up : townForPoint(loadedTowns(), item.longitude, item.latitude);
  if (!town) return null;
  const { toKey } = SELECTION_ROUTES.find((route) => route.type === type);
  return `place:${town.slug}:${type === "landmark" ? "" : `${type}:`}${toKey(item)}`;
}
// Whether the page that is open is looked at in 3D: its walking chip then sets off.
function placesMapLooking() { return !placesMapNavigationOn() && Boolean(placesMapPlace()); }
// The walking chip was tapped on such a page: the flat map takes over, with the route, following and turning, as an entry of
// its own in the history.
function placesMapSetOff() {
  if (!placesMapLooking()) return false;
  writeHistoryEntry("pushState", { ...history.state, [NAV_DEPTH_KEY]: navDepth() + 1, ffWalk: true });
  return true;
}
// Back or Forward: 3D navigation goes with the walk that it was started on.
function placesMapWalked() {
  if (!(typeof history === "object" && history.state?.ffWalk) && !walkScreen() && typeof nav3dStop === "function") nav3dStop();
  placesMapSchedule();
}
// The town's own tab is tapped: the whole town again, from wherever the reader has gone in it.
function placesMapTabHome() {
  const s = placesMap3d;
  if (s.away && s.mode.startsWith("town:")) {
    placesMapClearReveal();
    s.map?.home();
  }
}
// Whether 3D navigation is on: what it needs done differently goes by this.
const placesMapNavigationOn = () => typeof nav3d === "object" && Boolean(nav3d.key);
// Whether the 3D map stays over the 2D one, and over all that that has on it, through the change that is under way: `picked` is what is about to
// be opened, if anything is.
function placesMapStays(picked) {
  return placesMapCovering() && Boolean(picked ? placesMapPlace(picked) : placesMapScreen() !== "none");
}
const placesMapSlug = (screen) => screen.split(":")[1] || null;
// The 3D map is one raised town, by itself or with the camera down at a place in it.
const placesMapTown = (mode) => mode.startsWith("town:") || mode.startsWith("place:");
// Whether a town is raised now, by itself or at a place in it.
function placesMapOnTown() { return placesMapTown(placesMap3d.mode); }
const placesMapRaised = (mode) => mode === "forest" || placesMapTown(mode);
// The 3D map meets the 2D one looking straight down with north at the top.
function placesMapFlat() { return !tiltActive() && !navigationMapRotationDegrees(); }
// A route can land into a heading-up flat picture as well: its texture and camera have the same bearing.
// The old north-up restriction is still needed for the pre-rendered stills.
function placesMapRouteLanding() {
  const s = placesMap3d;
  const sameRoute = s.mode.startsWith("place:") && s.navKey && s.navKey === nav3dKeyOf();
  const tappedRoute = typeof history === "object" && history.state?.ffTapDirections && selectedCompassTarget();
  // The close view of the same route is not a town overview: kicking its raised land up
  // before the cut can bring it through the camera. Match the live camera during the fade instead.
  return !sameRoute && Boolean(tappedRoute) && !tiltActive();
}
// The real flat picture is not centred on the raw viewport when the compass turns it about the reader.
// Express the centre and heading in the renderer's CSS pixels, so the two cameras see the same ground.
// When entering from a tilted map, use its local scale and pitch at the screen centre instead.
function placesMapHandoffViewport({ tilted = false } = {}) {
  const dpr = pixelRatio();
  const v = { scale: state.viewport.scale / dpr, tx: state.viewport.tx / dpr, ty: state.viewport.ty / dpr };
  const yaw = navigationMapRotationDegrees() * Math.PI / 180;
  if (!tilted && (!yaw || tiltActive())) return v;
  const rect = els.canvas.width && els.canvas.height ? { width: els.canvas.width / dpr, height: els.canvas.height / dpr } : placesMapStage().getBoundingClientRect();
  const { width, height } = rect;
  // The 2D perspective is a shifted lens, around the reader rather than the screen centre.
  // Preserve its optical pivot and perspective in the first textured camera, too.
  const perspective = tilted && typeof tiltProjection === "function" ? tiltProjection() : null;
  const x = perspective ? perspective.originX : width * dpr / 2, y = perspective ? perspective.originY : height * dpr / 2;
  const centre = screenToWorld(x, y);
  if (!Number.isFinite(centre.x) || !Number.isFinite(centre.y)) return v;
  if (tilted) {
    if (perspective) v.optical = { focal: perspective.perspectivePx, x: width / 2 - x / dpr, y: height / 2 - y / dpr };
    else {
      const a = screenToWorld(x - 8 * dpr, y), b = screenToWorld(x + 8 * dpr, y);
      const span = Math.hypot(a.x - b.x, a.y - b.y);
      if (span > 0 && Number.isFinite(span)) v.scale = 16 / span;
    }
    v.pitch = Math.PI / 2 - tiltRotateXDeg() * Math.PI / 180;
  }
  v.tx = width / 2 - centre.x * v.scale;
  v.ty = height / 2 - centre.y * v.scale;
  v.yaw = yaw;
  return v;
}
// What has opened is a view of the map (one of the town's own, a place, a cow, a walk), not Search, Settings and the like.
function placesMapDetail() {
  if (secondaryScreenActive()) return false;
  return state.selected ? true : Boolean(state.townSlug || townCategoryRoute(window.location.pathname)) && !state.townChoosing;
}

// A place opened on the raised town: its camera is on its way with the next frame. What its page takes comes after that, a piece between one
// frame and the next: the panel, then the 2D map's own camera under the 3D one, then what lies further down the page (js/inspector.js). False
// anywhere else, where all of it is done at once.
function placesMapGoes(...pieces) {
  const s = placesMap3d;
  s.rest = null;
  if (!s.map || !placesMapRaised(s.mode) || document.visibilityState === "hidden" || !placesMapPlace()) return false;
  const rest = s.rest = { type: state.selected.type, item: state.selected.item, pieces, drawn: false };
  // The camera clears the sheet as it is going to stand.
  springInspectorBack({ reframe: false });
  holdSelectionMapUntilCameraSettles();
  placesMapSync();
  placesMapNext(rest);
  return true;
}
function placesMapNext(rest) {
  let due = 0;
  const go = () => {
    cancelAnimationFrame(frame);
    clearTimeout(due);
    if (placesMap3d.rest !== rest) return;
    placesMapPiece(rest);
    if (rest.pieces.length) placesMapNext(rest);
  };
  // Behind a frame, or without one if none is drawn.
  const frame = requestAnimationFrame(() => { clearTimeout(due); due = setTimeout(go, 0); });
  due = setTimeout(go, PLACES_MAP_PIECE_MS);
}
function placesMapPiece(rest) {
  const s = placesMap3d;
  const piece = rest.pieces.shift();
  rest.drawn = true;
  rest.busy = true;
  // Something else may have been opened since. The same place can be a new object by now (loading makes one of it): it is drawn from that.
  const { type, item } = state.selected || {};
  const same = type === rest.type && item && (item === rest.item || (item.id != null && item.id === rest.item.id));
  try { if (same) piece(item); else rest.pieces = []; } finally { rest.busy = false; }
  if (!rest.pieces.length && s.rest === rest) s.rest = null;
}
// Whether the page that is coming is not on the panel yet.
function placesMapTurns() { const { rest } = placesMap3d; return Boolean(rest) && !rest.drawn; }
// What is left of it is done before another screen is drawn over it.
function placesMapSettle() {
  const { rest } = placesMap3d;
  while (rest && !rest.busy && placesMap3d.rest === rest) placesMapPiece(rest);
}

// What a tap is going to ask for is worked out before it, a few ms at a time while nothing moves and no finger is down: on the forest and on a
// raised town the kinds of each place and the town it is in (a town's page and its counts, and those on the page of a place), and on the town
// also what is on the map before one of its tiles is tapped, which of the forest's trees are its own, and what each of them has on its pin
// (its Trees tile).
const PLACES_MAP_READY_MS = 5;
const PLACES_MAP_READY_GAP_MS = 30;
function* placesMapReadyWork(town) {
  for (const place of state.landmarks) {
    placeLabelFilterKey(place);
    townForPoint(loadedTowns(), place.longitude, place.latitude);
    yield;
  }
  townPlacesIndex();
  if (!town) return;
  // What the town's page would have for pins: a tile asks for it, to know which of its own are new.
  if (isOverviewScreenActive() && typeof buildNearbyIconLookup === "function") buildNearbyIconLookup();
  yield;
  yield* townVeteranWork(town);
  for (const tree of townVeterans(town)) {
    if (typeof communityTreeHighValue === "function") communityTreeHighValue(tree);
    yield;
  }
}
function placesMapReady() {
  const s = placesMap3d;
  const { mode } = s;
  if (s.ready === mode || !placesMapRaised(mode) || mode.startsWith("place:") || !state.trees?.length || !state.landmarks?.length) return;
  s.ready = mode;
  const work = placesMapReadyWork(loadedTownBySlug(placesMapSlug(mode) || ""));
  const piece = () => {
    // Gone on from here: it is begun again when this is back.
    if (s.ready !== mode) return;
    if (!s.map || s.mode !== mode) { s.ready = ""; return; }
    const until = performance.now() + PLACES_MAP_READY_MS;
    if (!placesMapBusy() && !s.map.lens.moving) while (performance.now() < until) if (work.next().done) return;
    setTimeout(piece, PLACES_MAP_READY_GAP_MS);
  };
  setTimeout(piece, PLACES_MAP_READY_GAP_MS);
}

function placesMapSchedule() {
  if (placesMap3d.scheduled) return;
  placesMap3d.scheduled = true;
  Promise.resolve().then(placesMapSync);
}

// The flat map's big files are held back on /places/ (js/loader.js) until anything but the 3D forest of Places is wanted:
// the flat map, a town or a place, a walk, Search and the like. Asked on every draw and sync.
function placesMapWantsLayers() {
  if (typeof flatLayersHeld !== "function" || !flatLayersHeld() || !state.dataLoaded || routerBooting) return;
  if (placesMapShows() && !placesMapNoEngine() && !placesMap3d.lost && state.townChoosing && isOverviewScreenActive() && !state.walksPage) return;
  releaseFlatLayers();
}

// Puts the 3D map where the screen says it should be. Safe to run at any time, any number of times.
function placesMapSync({ rising = false } = {}) {
  const s = placesMap3d;
  s.scheduled = false;
  const tap = s.tap;
  s.tap = null;
  if (typeof nav3dSync === "function") nav3dSync();
  placesMapWantsLayers();
  if (!map3dPreferenceOn()) { placesMapAwake(); placesMapStillOff("forest"); placesMapRemove({ fade: true }); return; }
  const screen = placesMapScreen();
  // A town raised on Community is kept behind what is opened over it and through a place's page, and dropped on any other screen.
  if (!placesMapMine() && screen !== `town:${s.ownTown}`) s.ownTrees = false;
  if (!placesMapMine() && !placesMapBehind() && !screen.startsWith("place:") && !s.ownTrees) s.ownTown = null;
  // The reader leaves the screen that was lost: it is tried again the next time it is opened.
  if (s.lost && s.screen === s.lost && screen !== s.lost) placesMapTryAgain();
  if (screen !== s.screen && typeof offline3dSignal === "function") offline3dSignal();
  s.screen = screen;
  if (screen !== "forest") s.came = placesMapHere();
  placesMapKeep(screen !== "none");
  if (screen !== "none" && !s.map && screen !== s.lost) placesMapLoad();
  placesMapStill(screen);
  placesMapWakeTown(screen);
  if (screen === s.lost) {
    if (s.mode !== "hidden" && s.mode !== "falling") placesMapHide();
    return;
  }
  const slug = placesMapSlug(screen);
  // What comes after the still picture waits until it has gone, unless that is of the very town that is to come.
  const stands = placesMapStanding() && Boolean(s.still.slug) && (screen === `town:${s.still.slug}` || (screen.startsWith("place:") && slug === s.still.slug));
  if (screen !== s.mode) placesMapStillCovered();
  if (!s.map || (s.still && screen !== "forest" && s.mode === "hidden" && !stands)) return;
  // 3D navigation that is turned on again while the 3D map is on its way out waits for it to be gone, and comes as it does from
  // the flat map: going in part-way would blink, or rise only to dive again. It is asked again when it has gone.
  if (screen.startsWith("place:") && placesMapNavigationOn() && placesMapGoingOff()) return;
  if (screen === "none") {
    // Out of 3D navigation, on the place or walk it was for: the flat map is framed and following before it shows.
    const sameRoute = s.mode.startsWith("place:") && s.navKey && s.navKey === nav3dKeyOf();
    if (s.mode.startsWith("place:") && s.navKey === nav3dKeyOf()) nav3dSettleFlat();
    if (s.mode === "hidden" || s.mode === "falling") {
      if (s.aside && s.aside !== window.location.href) s.aside = "";
      return;
    }
    // From the forest only what was tapped on it is something to go in on.
    const into = !sameRoute && placesMapRaised(s.mode) && placesMapDetail() && (placesMapFlat() || placesMapRouteLanding()) && (s.mode !== "forest" || Boolean(tap && tap.slug));
    const lean = into && placesMapRaisedPhone();
    if (into && !lean) placesMapDrop(tap);
    else placesMapHide(tap, { lean });
    return;
  }
  // Community's town comes up, and goes down again, under the camera (placesMapNear).
  const near = placesMapMine() && (s.mode === "forest" || s.mode.startsWith("town:"));
  if (s.mode === screen) {
    if (screen === "forest" || screen.startsWith("town:")) placesMapOwn();
    s.map.fresh();
    // The first real fix: a map at rest (reduced motion) draws nothing until it is asked, so "You" would not come.
    const fixed = Boolean(hasRealLocation());
    if (fixed !== s.fixed) Object.assign(s, { fixed, size: "", measuredAt: 0 });
    if (placesMapMeasure()) s.map.resize();
    if (!placesMapUnder()) placesMapPinTown(true);
    placesMapWhole();
    placesMapReady();
    if (typeof restoreSearchOrigin3dCamera === "function") restoreSearchOrigin3dCamera();
    return;
  }
  // The first time, the towns of the forest spring up out of the flat land. That can begin before the last of it is there,
  // which is made while it goes on.
  const opens = screen === "forest" && s.mode === "hidden" && !placesMapMine() && placesMapOpens();
  // A place in the town that is up already needs nothing made; from anywhere else its town is made first, while the screen
  // stays as it is.
  const at = screen.startsWith("place:");
  const make = at && !(placesMapTown(s.mode) && placesMapSlug(s.mode) === slug);
  const part = opens ? "opening" : make ? `town:${slug}` : screen;
  // Community's forest stays as it is while its town is made: never by way of the flat map.
  if (near && !at && !s.map.has(part)) {
    placesMapPrepare(screen, part);
    return;
  }
  if (s.onward && (s.onward !== screen || s.mode === screen)) s.onward = "";
  if ((make || !at) && !s.map.has(part)) {
    // On to the next town: the one that is up stays while the other is made.
    if (s.onward && placesMapTown(s.mode)) { placesMapPrepare(screen, part); return; }
    if (!at && s.mode !== "hidden" && s.mode !== "falling") { placesMapHide(); placesMapStill(screen); }
    placesMapPrepare(screen, part);
    return;
  }
  if (screen === "forest") {
    if (s.mode !== "hidden") { placesMapLeave({ stay: near && s.ownStay }); return; }
    // It comes in over the 2D map, so it waits for that map's own camera move to land.
    if (state.viewportAnimationFrame != null) return;
    placesMapOwn();
    placesMapShow("forest");
    const sink = opens ? placesMapWakeOver() : null;
    placesMapAwake();
    s.opened = true;
    if (s.still) {
      placesMapMove(s.map.open({ animate: opens }));
      placesMapStillUnder();
      if (sink) sink();
    } else {
      placesMapPaint();
      const lean = !opens && s.map.over ? placesMapFromLean().fromFlat : null;
      placesMapMove(lean || (!opens && placesMapRises()) ? s.map.leave({ ...placesMapAgain(), ...(lean ? { fromFlat: lean } : {}) }) : s.map.open({ animate: opens }));
    }
    if (opens) placesMapPrepare("forest");
    return;
  }
  // A place in the town: the camera goes down to it, or along the ground from the last one.
  if (at) {
    const item = state.selected.item || nav3dDestination().item;
    s.navKey = placesMapNavigationOn() ? nav3d.key : "";
    // Over its town's still picture, that has to have come to rest.
    if (stands && s.mode === "hidden" && s.still.up > performance.now()) {
      clearTimeout(s.retry);
      s.retry = setTimeout(placesMapSchedule, s.still.up - performance.now());
      return;
    }
    // From another town that one rises first; from the flat map it fades in, all in the one move down.
    // One opened straight from the forest: Back from it is to the forest as the reader was seeing it.
    const keep = s.mode === "forest";
    if (keep) s.aside = window.location.href;
    let entry = null;
    if (!placesMapTown(s.mode) || placesMapSlug(s.mode) !== slug) {
      // While a usable flat route is still moving to its own framing, let it finish that one move.
      // Then seed the 3D visit from exactly that visible camera, rather than flashing the whole town.
      const fromFlat = s.mode === "hidden" && s.seen && !stands && placesMapNavigationOn() && !prefersReducedMotion();
      if (fromFlat && state.viewportAnimationFrame != null) return;
      entry = fromFlat ? placesMapHandoffViewport({ tilted: tiltActive() }) : null;
      s.map.enter({ slug, ...(keep ? { keep } : {}), ...(placesMapRaised(s.mode) ? {} : { animate: false }), ...(entry ? { fromFlat: entry } : {}) });
    }
    placesMapShow(screen);
    const cow = placesMapCow();
    placesMapMove(s.map.visit({ lon: item.longitude, lat: item.latitude, ...(entry ? { handoff: true } : {}), ...(cow ? { cow, links: [] } : { links: state.selected.item ? placesMapLinks(item) : [] }) }));
    if (stands) placesMapStillUnder();
    return;
  }
  // A town by itself takes the place of its still picture, unseen, once that has come to rest.
  if (stands && s.mode === "hidden") {
    const left = s.still.up - performance.now();
    if (left > 0) {
      clearTimeout(s.retry);
      s.retry = setTimeout(placesMapSchedule, left);
      return;
    }
    placesMapShow(screen);
    placesMapAwake();
    // It lies under the picture as the whole town, and goes in on what is chosen once it is there.
    s.map.choose(null);
    const entered = s.map.enter({ slug, animate: false });
    placesMapMove(entered);
    Promise.resolve(entered).then(() => { if (s.mode === screen && s.map && placesMapChosen()) s.map.choose(placesMapChosenFrom()); });
    placesMapStillUnder();
    return;
  }
  if (near) {
    placesMapOwn();
    placesMapShow(screen);
    placesMapMove(s.map.enter({ slug, stay: true }));
    return;
  }
  // Leaving Community for a town's page: its pins go first.
  if (s.mode === "forest" || s.mode.startsWith("town:")) placesMapOwn();
  // Or it comes up at once, out of whatever the 2D map is showing.
  const covered = placesMapRaised(s.mode);
  const gentle = !covered && s.routeHandoffTown === slug;
  // A town's fit can temporarily evaluate the destination (level) pitch before it
  // calls moveCamera. The last visible route paint is what the reader actually saw.
  const fromFlat = covered || prefersReducedMotion() ? null : gentle ? s.lastRouteFlatPose : s.leanPose;
  placesMapShow(screen);
  // The picture it comes up out of. From 3D the 2D map stays hidden, and is painted when the town falls into it. A town with
  // pins on it comes up out of a picture without any.
  if (!covered && !fromFlat && (!rising || (s.pinned && s.painted.length))) placesMapPaint();
  // A click on the map says where the town was touched; a row in the list has no place.
  const from = tap && tap.slug === slug ? { x: tap.x, y: tap.y } : null;
  const routeAnchor = gentle ? s.routeHandoffTarget : null;
  if (gentle) { s.routeHandoffTown = ""; s.routeHandoffTarget = null; s.lastRouteFlatPose = null; }
  placesMapMove(s.map.enter({ slug, ...from, ...(gentle ? { gentle } : {}), ...(fromFlat ? { fromFlat, animate: false, townHandoff: true, routeAnchor } : {}) }));
}

// The GPU memory is given back once neither the forest nor a town's page has been the screen for a while. While one is,
// even one whose 3D is still being made, nothing is taken away.
function placesMapKeep(wanted) {
  const s = placesMap3d;
  if (!wanted && s.map) { s.release = s.release || setTimeout(placesMapRemove, PLACES_MAP_RELEASE_MS); return; }
  clearTimeout(s.release);
  s.release = 0;
}

function placesMapTryAgain() { placesMap3d.lost = null; }

// Has the engine make what a screen needs, or only the `part` it can begin with, then shows it if it is still wanted.
function placesMapPrepare(screen, part = screen) {
  const { map } = placesMap3d;
  map.prepare(part).then((made) => {
    if (made && placesMap3d.map === map) placesMapSchedule();
  }, () => {
    if (placesMap3d.map !== map) return;
    // The reader has gone on to another screen, which may be whole without it. It is asked for again when it is wanted.
    if (placesMapScreen() !== screen) return;
    // A town that did not arrive under Community's forest leaves that as it is: it is asked for again when the reader next
    // comes near it, or once the phone is back online.
    if (placesMapMine() && screen.startsWith("town:") && placesMap3d.mode === "forest") {
      placesMap3d.ownMissed = placesMap3d.ownTown;
      placesMap3d.ownTown = null;
    } else {
      // Something did not arrive. The 2D map is already there; nothing to tell the reader.
      placesMap3d.lost = screen;
    }
    placesMapSchedule();
  });
}

// The app's cards (a question about location, say; css/loading.css) while the forest or a town is raised. Those of a visit that begins at
// either come once it has come up (the forest once its opening is over) and has stood for a moment, or after this long if it takes longer.
// On a phone they are below it, over the panel. A card that is standing stays through the moves between the two.
const PLACES_MAP_CARDS_MS = { stood: 1500, most: 8000 };
function placesMapCardsWait() {
  document.body.dataset.raisedTown = "coming";
  placesMap3d.cards = setTimeout(placesMapCardsCome, PLACES_MAP_CARDS_MS.most);
}
// A card that comes or goes changes the room the forest has.
if (typeof MutationObserver === "function" && typeof els !== "undefined" && els.consentBanner) {
  new MutationObserver(() => { placesMap3d.measuredAt = 0; placesMapCards(); requestDraw(); })
    .observe(els.consentBanner, { attributes: true, attributeFilter: ["hidden", "data-question"] });
}
function placesMapCardsCome() {
  clearTimeout(placesMap3d.cards);
  clearTimeout(placesMap3d.stood);
  placesMap3d.cards = null;
  placesMap3d.stood = 0;
  placesMapCards();
}
function placesMapCards() {
  const s = placesMap3d;
  const mode = placesMapStage().dataset.mode;
  const live = mode === "town" || mode === "place";
  const town = live || (mode === "still" && Boolean(s.still && s.still.slug));
  const forest = mode === "forest" || (mode === "still" && !town);
  if (forest && !document.body.dataset.raisedTown && els.consentBanner?.dataset.question && !els.consentBanner.hidden) { placesMapCardsWait(); return; }
  if (s.cards && (town || forest)) {
    const stands = (live || (mode === "forest" && !s.opening)) && !s.still;
    if (stands && !s.stood) s.stood = setTimeout(placesMapCardsCome, PLACES_MAP_CARDS_MS.stood);
    return;
  }
  clearTimeout(s.cards);
  clearTimeout(s.stood);
  s.cards = null;
  s.stood = 0;
  if (town || forest) document.body.dataset.raisedTown = "there";
  else delete document.body.dataset.raisedTown;
}

// What the stage is to the page (css/map-ui.css): with nothing of the 3D map on it, it may still have its still picture.
function placesMapMark(mode) {
  const { still } = placesMap3d;
  placesMapStage().dataset.mode = still && (mode === "hidden" || mode === "leaving") ? (still.going ? "leaving" : "still") : mode;
  placesMapCards();
  // The arrows of the panel point as seen on the map that is showing.
  const town = mode === "town" || mode === "place";
  if (town !== placesMap3d.turns) placesMapArrows();
  placesMap3d.turns = town;
  // While navigating, what the pointer button offers goes by what the 3D map has on screen (js/nav-3d.js).
  if (typeof nav3d === "object" && typeof syncLocationButton === "function") {
    syncLocationButton();
    nav3dTell();
  }
  placesMapLive();
}

// The real Central line trains and buses are asked for (js/tfl-live-trains.js, js/tfl-live-buses.js) while the forest or a raised town is on screen: the
// only views with trains and buses in them. Trains are also asked for while a town page lists its station's next ones (js/town-trains.js), with or without
// the 3D map. One poller serves both. Reduced motion stops only what the map moves: the town page's
// times are text.
function placesMapLive() {
  const s = placesMap3d;
  const still = prefersReducedMotion();
  const map = Boolean(s.map) && placesMapRaised(s.mode) && !still;
  const board = Boolean(window.TownTrains?.wanted());
  // On a preview deploy, made-up ones where the address asks for them (js/tfl-sample-arrivals.js).
  const sample = (kind) => window.TflSampleArrivals?.options(kind);
  // A panel that the reader opened by hand may ask where nothing is asked for otherwise (data saving, a slow connection).
  const opened = (kind) => (window.Transit?.current()?.kind === "train" ? "train" : window.Transit?.current() && "bus") === kind;
  if (!s.trains && (map || board) && window.TflLiveTrains) {
    s.trains = window.TflLiveTrains.poller({
      ...sample("trains"),
      asked: () => opened("train"),
      onTrains: (list) => { s.heard = { list, at: Date.now() }; if (s.map && s.map.live) s.map.live(prefersReducedMotion() ? [] : list); },
      onArrivals: (arrivals) => { placesMapHeard("train", arrivals); window.TownTrains?.feed(arrivals); },
    });
  }
  // A map that comes up while the town page has been asking is given what has already been heard.
  if (map && !s.mapTrains && s.heard?.list.length && s.map.live) {
    const age = (Date.now() - s.heard.at) / 1000;
    s.map.live(s.heard.list.map((train) => ({ ...train, seconds: Math.max(0, train.seconds - age) })));
  }
  s.mapTrains = map;
  // The panel for a bus or a train (js/transit.js) has its times from the same answers, so they go on while it is open.
  const panel = Boolean(window.Transit?.isOpen());
  if (s.trains && (map || board || panel)) s.trains.start();
  else {
    if (s.trains) s.trains.stop();
    if (board) window.TownTrains.feed(null);
  }
  if (!map && !panel) {
    if (s.buses) s.buses.stop();
    return;
  }
  if (!s.buses && window.TflLiveBuses) {
    s.buses = window.TflLiveBuses.poller({
      ...sample("buses"),
      asked: () => opened("bus"),
      onBuses: (list) => { if (s.map && s.map.buses && (!prefersReducedMotion() || !list.length)) s.map.buses(list); },
      onArrivals: (arrivals) => placesMapHeard("bus", arrivals),
    });
  }
  if (s.buses) s.buses.start();
}

// `measured`: the panel has been measured for this very move, which lays the page out and is not done twice.
function placesMapShow(mode, { measured = false } = {}) {
  const s = placesMap3d;
  // Pins that were coming up on the way down, when that is turned round.
  const going = s.landing && s.dropAt && !prefersReducedMotion() ? { markers: s.landing.markers, at: performance.now() } : null;
  placesMapLanded();
  s.mode = mode;
  s.leanPose = null;
  if (mode !== "falling") s.routePitchHeld = false;
  if (!mode.startsWith("place:")) s.outside = null;
  s.move += 1;
  s.leaving = false;
  placesMapMark(mode.split(":")[0]);
  placesMapPinTown(false);
  s.old = s.old || going;
  placesMapStage().toggleAttribute("data-pins", placesMapPinsOver());
  // The opening is for a reader who starts at Places. One who comes there from a town's page finds the forest standing.
  if (mode !== "forest") s.opened = true;
  if (measured) return;
  s.size = "";
  placesMapMeasure();
}

// The phone is held up far enough that the flat map it is going to leans back. A town cannot fall into that: it would
// come down to a view from overhead that then leans back, two moves where the camera can make one.
function placesMapRaisedPhone() {
  return !prefersReducedMotion() && hasRealLocation() && typeof tiltBetaTargetNow === "function" && tiltBetaTargetNow() > TILT_BETA_THRESHOLD;
}

// After a deliberate destination tap, what the camera-matched return to `slug` needs (placesMapSync). `gentle`: this was one.
function placesMapHandOn(slug) {
  const s = placesMap3d;
  const target = typeof history === "object" && history.state?.ffTapDirections && selectedCompassTarget();
  if (!target || prefersReducedMotion()) return { gentle: false };
  const at = target.point ? unprojectPoint(target.point) : null;
  const routeAnchor = at && Number.isFinite(at.longitude) && Number.isFinite(at.latitude) ? [at.longitude, at.latitude] : null;
  Object.assign(s, { routeHandoffTown: slug, routeHandoffTarget: routeAnchor, lastRouteFlatPose: null });
  return { gentle: true, routeAnchor };
}

// From 3D into the 2D map of what has just been opened. The town falls into it and is gone when it lands.
function placesMapDrop(tap) {
  const s = placesMap3d;
  const from = s.mode === "forest" ? { slug: tap.slug } : {};
  s.aside = from.slug ? window.location.href : "";
  const { gentle, routeAnchor } = placesMapHandOn(from.slug || placesMapSlug(s.mode));
  // While the town falls to the 2D ground, the flat pitch stays where that
  // plane actually is. The phone's pitch can ease in from it once visible.
  if (gentle) s.routePitchHeld = true;
  placesMapShow("falling");
  // Heading entry normally advances on flat draws. The 3D map covers those until the
  // landing, so settle the hidden heading/route before painting the sheet: the visible
  // descent itself turns to that heading, rather than the first uncovered frame snapping.
  if (gentle && selectedNavigationHeadingUpActive()) nav3dSettleFlat();
  placesMapPaintLanding();
  const move = s.move + 1;
  const landed = s.map.drop({ ...from, link: tap ? tap.link : undefined, ...(gentle ? { gentle, routeAnchor } : {}) });
  placesMapMove(landed);
  const gone = () => {
    if (move !== s.move || s.mode !== "falling") return;
    s.mode = "hidden";
    s.routePitchHeld = false;
    placesMapPinsGone();
    placesMapMark("hidden");
    if (gentle) startCompassSmoothing();
    placesMapSchedule();
  };
  Promise.resolve(landed).then(gone, gone);
}

// Paints the 2D map that 3D is about to turn into, without its pins, and says which those are.
function placesMapPaintLanding() {
  const s = placesMap3d;
  // Filters that were changed while it was hidden have no fade left to show on it, and neither has what shades it round a town.
  forgetFilterPins();
  settleRingFades();
  if (prefersReducedMotion()) { placesMapPaint(); return; }
  s.landing = { markers: [] };
  s.dropAt = 0;
  // The pin of a place that has been opened comes down with them, and does not fade in as well.
  if (hasRealSelection()) state.selectionTransition.startedAt = null;
  placesMapPaint();
  placesMapStage().toggleAttribute("data-pins", placesMapPinsOver());
}
function placesMapLandingMarkers() {
  const s = placesMap3d;
  const { landing } = s;
  if (!landing) return;
  // As the 2D map is going to draw them, and grouped as there.
  s.landing = null;
  try { landing.markers = cloneMarkersForReuse(mapMarkersToPaint(worldToScreen, false)); } finally { s.landing = landing; }
  for (const marker of landing.markers) Object.assign(marker.screenPt, worldToScreen(marker.worldPt));
  if (typeof warmMapMarkers === "function") warmMapMarkers(landing.markers, placesMapToScreen);
}
// Whether the 2D map is being painted without its pins (js/renderer.js).
function placesMapBare() { return Boolean(placesMap3d.landing); }
// Those pins where they are now, or null while they are still to come.
function placesMapLandingPins() {
  const s = placesMap3d;
  if (!s.landing || !s.map || s.mode !== "falling") return null;
  if (!s.dropAt) {
    if (s.map.melted < PLACES_MAP_LANDING_AT) return null;
    s.dropAt = performance.now();
  }
  for (const marker of s.landing.markers) Object.assign(marker.screenPt, placesMapToScreen(marker.worldPt));
  return s.landing.markers;
}
// The 2D map is there, and its pins are its own again: any that are still coming down go on doing so on it.
function placesMapLanded({ there = false } = {}) {
  const s = placesMap3d;
  if (!s.landing) return;
  if (there && !s.dropAt) s.dropAt = performance.now();
  s.landedAt = performance.now();
  s.landing = null;
  placesMapStage().toggleAttribute("data-pins", placesMapPinsOver());
  requestDraw();
}

// Puts the app's pins on the raised town, or takes them away, as the screen asks. The town stays where it is. `standing`: it was
// there already, so they drop on to it in sight. Buildings that stand in for their own pins: on a town with pins, and on its
// Nearby tab.
function placesMapPinTown(standing) {
  const s = placesMap3d;
  const town = s.mode.startsWith("town:");
  // On the Community screen the forest has the reader's own pins.
  const mine = (s.mode === "forest" || town) && placesMapMine();
  const on = mine || (town && placesMapChosen());
  s.marks = on && !mine ? new Set(s.map.monuments(placesMapSlug(s.mode)).map((mark) => mark.link)) : null;
  const choice = on ? placesMapChoice() : "";
  // The place that is open has its pin there, in the app's look for the one that is selected. Not one with a building of its own
  // that stands at it: a building that is stood too far off (`off`) leaves the pin at the real place.
  const at = s.mode.startsWith("place:");
  if (at) {
    // A walk's stop has its own pin (nav3dDrawStop).
    const { item } = state.selected;
    s.held = Boolean(item) && (Boolean(placesMapCow()) || !s.map.monuments(placesMapSlug(s.mode)).some((mark) => !mark.off && placesMapLinks(item).includes(mark.link)));
    s.spot = s.held ? item.point : null;
    s.place = state.selected;
    s.stays = null;
  } else if (s.mode !== "falling") {
    // On the way back, the pin that was open stays among the town's until the camera is there (placesMapMove).
    if (s.held) s.stays = s.spot;
    if (!s.held && !placesMapPinsMoving()) s.spot = null;
    s.held = false;
  }
  if (on !== s.pinned || choice !== s.choice) {
    s.revealed.clear();
    // A group whose list is opened leaves the camera where the reader is: the choice is still what it was.
    if (!at && !(on && state.clusterExpanded)) s.map.choose(on && town && !mine ? placesMapChosenFrom() : null);
    const still = prefersReducedMotion();
    // A chip that is turned on or off: the groups that stay stand, and the others go and come softly (changeCrowd, js/renderer.js). Not
    // each of its places as a pin of its own, as on the 2D map: here they were in groups, and there can be thousands of them.
    const chip = on && s.pinned && filterPinTransitionActive();
    // The 2D map that the town comes up out of may have had these pins already: those go as it sets off.
    const there = on && !standing && s.painted.length > 0 && s.flat === choice;
    s.old = (s.pinned || there) && !still && !chip ? { markers: cloneMarkersForReuse(s.painted), at: performance.now() } : null;
    if (!at) s.held = s.pinned && s.mode === "falling" && hasRealSelection() && Boolean(state.selected.item && state.selected.item.point);
    // It has been there all along, so it does not fade in at its place on the 2D map.
    if (s.held) state.selectionTransition.startedAt = null;
    s.dropAt = !on || still || chip ? 0 : performance.now() + (standing ? 0 : PLACES_MAP_DROP_LATER_MS);
    s.fresh = on && !chip;
    // The filters changed on the way here, for a map that showed none of these pins.
    if (on || s.pinned) forgetFilterPins();
    s.pinned = on;
    s.choice = choice;
    requestDraw();
    // A building that is one of the places chosen has no pin of its own, and says so with a hop.
    const chosen = new Set(s.marks ? Array.from(activeIconLookup().landmark || []).flatMap(placesMapLinks).filter((link) => s.marks.has(link)) : []);
    if (chosen.size) s.map.hop([...chosen]);
  }
  placesMapStage().toggleAttribute("data-pins", placesMapPinsOver());
}
// The picture of a pub or church has come on to the raised town (places-map/src/map.js): its pin goes.
function placesMapMonuments() {
  const s = placesMap3d;
  if (!s.map || !(s.mode.startsWith("town:") || s.mode.startsWith("place:")) || placesMapPinsBehind()) return;
  placesMapPinTown(true);
  requestDraw();
}
// How many groups and pins (groupCrowd, js/renderer.js) would stand in the clear part of the map in a view of the raised town (`lens`):
// of all the pins of `field`, or of those with one of `among` in them.
function placesMapParts(field, lens, among = null) {
  const dpr = pixelRatio();
  const [width, height] = [state.canvasLogicalWidth / dpr, state.canvasLogicalHeight / dpr];
  const { insets } = placesMap3d;
  const groups = groupCrowd(field, { ...lens, lone: mapEmojiScale(), step: null, width, height }).groups
    .filter(({ members }) => !among || members.some((i) => among.has(field.items[i])));
  const at = lens.spread(Float64Array.from(groups.flatMap(({ anchor }) => [field.land[anchor * 2], field.land[anchor * 2 + 1]])), new Float64Array(groups.length * 2));
  // Its face whole: in from the sides, and far enough under the top for it to stand on its place.
  const [side, over] = PLACES_MAP_FACE;
  return groups.filter((_, i) => at[i * 2] >= insets.left + side && at[i * 2] <= width - insets.right - side && at[i * 2 + 1] >= insets.top + over && at[i * 2 + 1] <= height - insets.bottom).length;
}
// How many places these are that could stand apart: those within some 10 m of each other are one.
function placesMapSpots(land) { return new Set(Array.from({ length: land.length / 2 }, (_, i) => `${Math.round(land[i * 2] * 10)},${Math.round(land[i * 2 + 1] * 10)}`)).size; }
// What the camera goes in on where few of a town's places are chosen (`choose`, places-map/src/map.js), or null. Of very many there are
// groups enough with the whole town in view.
function placesMapChosenFrom() {
  const slug = placesMapSlug(placesMap3d.mode);
  const town = loadedTownBySlug(slug);
  if (typeof crowdField !== "function") return null;
  const all = crowdField(activeIconLookup(), placesMap3d.map.flat);
  if (!town || all.items.length > PLACES_MAP_FEW) return null;
  const within = all.items.map((item, i) => i).filter((i) => {
    const { longitude, latitude } = Number.isFinite(all.items[i].longitude) ? all.items[i] : unprojectPoint(all.items[i].point);
    return pointInTown(town, longitude, latitude);
  });
  const land = Float64Array.from(within.flatMap((i) => [all.land[i * 2], all.land[i * 2 + 1]]));
  if (placesMapSpots(land) < 3) return null;
  const among = new Set(within.map((i) => all.items[i]));
  return { slug, land, count: (lens) => placesMapParts(all, lens, among) };
}
// Which places are chosen, as the address and the chips say.
function placesMapChoice() { return `${window.location.pathname}|${state.overviewFilters.join()}`; }
// The app has gone on to another choice or another screen, and the 3D map has not followed yet: its pins stay as they are.
function placesMapPinsBehind() {
  const s = placesMap3d;
  if (placesMapUnder()) return false;
  // In a place with no pins round it there may be nothing selected any more, and nothing to draw them by.
  if ((s.held || !placesMapPinned()) && s.mode.startsWith("place:")) return placesMapScreen() !== s.mode;
  return placesMapPinned() && (placesMapChoice() !== s.choice || placesMapScreen() !== s.mode);
}
// The 3D map has gone: the overlay is the 2D map's again.
function placesMapPinsGone() {
  placesMap3d.revealed.clear();
  Object.assign(placesMap3d, { pinned: false, held: false, stays: null, old: null, spot: null, dropAt: placesMap3d.landing ? placesMap3d.dropAt : 0, choice: "" });
  placesMapLanded();
  placesMapStage().toggleAttribute("data-pins", false);
}
// Whether the pins are on the raised town now, and whether the overlay (js/renderer.js) is over the 3D map: with those pins, or
// with ones that are going.
function placesMapPinned() { return placesMap3d.pinned && Boolean(placesMap3d.map); }
function placesMapPinsOver() {
  const { map, mode, pinned, old, held, landing, stop } = placesMap3d;
  return Boolean(map) && (pinned || held || Boolean(old) || (Boolean(landing) && mode === "falling") || placesMapGuides()
    || (Boolean(stop) && placesMapCovering()));
}
// The pin of the stop picked from a bus's list stands on it until another stop is picked or the panel is let go.
function placesMapMarkStop(geo) {
  const s = placesMap3d;
  const [longitude, latitude] = geo || [];
  if (!geo && !s.stop) return;
  s.stop = geo ? { longitude, latitude, point: projectLonLat(longitude, latitude) } : null;
  s.pinsSeen = "";
  if (s.map) placesMapStage().toggleAttribute("data-pins", placesMapPinsOver());
  requestDraw();
}
// While navigating in 3D the walking route is on the town too, on its own land (a place that is only looked at has none):
// beyond its edge there is nothing for it to lie on. In pieces, where it goes off that land and comes back. A reader who is outside that town
// has the whole forest round it, and all of the way there.
// window.__placesMap3dNavigate has every place page guided, for the tests of that view by itself.
function placesMapGuided() { return (placesMapNavigationOn() || Boolean(window.__placesMap3dNavigate)) && canGuideToPlaces(); }
function placesMapGuides() { return placesMap3d.mode.startsWith("place:") && placesMapGuided(); }
// "You" stands on the 3D map, which is under this canvas: the route begins at the edge of its dot and goes behind its bubble, and so do the pins.
function placesMapBehindYou(ctx) {
  const { map } = placesMap3d;
  const you = map.you && map.you();
  if (!you) return;
  const [x, y] = you.foot;
  ctx.save();
  ctx.globalCompositeOperation = "destination-out";
  ctx.scale(pixelRatio(), pixelRatio());
  ctx.beginPath();
  ctx.ellipse(x, y, 13, 13 * map.lens.lean, 0, 0, Math.PI * 2);
  ctx.fill();
  if (you.bubble) {
    const [left, top, width, height] = you.bubble;
    ctx.beginPath();
    ctx.roundRect(left, top, width, height * 0.78, height * 0.36);
    ctx.moveTo(left + width * 0.32, top + height * 0.7);
    ctx.lineTo(x, top + height);
    ctx.lineTo(left + width * 0.68, top + height * 0.7);
    ctx.fill();
  }
  ctx.restore();
}
// Which way a place lies from the reader on the 3D town, in degrees from straight up the screen, for the arrows of the panel. Null while
// the 2D map is what shows. A place or a reader behind the camera has no point on the screen: then it is the way over the ground.
function placesMapArrowAngle({ latitude, longitude }) {
  const { map, mode } = placesMap3d;
  if (!map || !placesMapTown(mode) || !Number.isFinite(map.lens?.yaw) || !state.userLocation) return null;
  const here = state.userLocation;
  const [from, to] = [map.place(here.longitude, here.latitude), map.place(longitude, latitude)];
  if (from && to && Math.hypot(to[0] - from[0], to[1] - from[1]) > 1) return normalizeDegrees((Math.atan2(to[0] - from[0], from[1] - to[1]) * 180) / Math.PI);
  return normalizeDegrees(bearingDegrees(here.latitude, here.longitude, latitude, longitude) + (map.lens.yaw * 180) / Math.PI);
}
// Where the reader is on the raised town, in the 2D canvases' pixels (`at` null: behind the camera), and how far round it is turned, in
// degrees: for the arrow towards them on the town (updateTownUserArrow, js/app.js). Null while the 2D map is what shows.
function placesMapReader({ latitude, longitude }) {
  if (!placesMapTurnsArrows()) return null;
  const { map } = placesMap3d;
  const at = map.place(longitude, latitude);
  const dpr = pixelRatio();
  return { at: at && { x: at[0] * dpr, y: at[1] * dpr }, turn: (map.lens.yaw * 180) / Math.PI };
}
// Whether they go by that camera, and so are turned with it and not with the compass (startCompassSmoothing, js/app.js).
function placesMapTurnsArrows() {
  const { map, mode } = placesMap3d;
  return Boolean(map) && placesMapTown(mode) && Number.isFinite(map.lens?.yaw);
}
// They turn with the camera: as it turns by a degree or more, and once more when it has come to rest.
function placesMapArrowsTurn(now) {
  const s = placesMap3d;
  const yaw = placesMapTown(s.mode) ? s.map?.lens?.yaw : NaN;
  if (!Number.isFinite(yaw)) return;
  clearTimeout(s.turning);
  if (!now) s.turning = setTimeout(() => placesMapArrowsTurn(true), PLACES_MAP_SETTLED_MS);
  if (!now && Math.abs(yaw - s.turned) < Math.PI / 180) return;
  s.turned = yaw;
  placesMapArrows(!now);
}
// `inSight`: only those that are, while the camera turns.
function placesMapArrows(inSight = false) {
  updateOverviewDirectionArrows({ snap: true, inSight });
  updateCompassOverlay({ snap: true });
}
// Part of that way can lie beside the land, where the country is lower.
const placesMapBeside = new WeakMap();
function placesMapBesideLand(point) {
  if (!placesMapBeside.has(point)) {
    const { longitude, latitude } = unprojectPoint(point);
    placesMapBeside.set(point, !townForPoint(loadedTowns(), longitude, latitude));
  }
  return placesMapBeside.get(point);
}
// Whether they are outside it. Near the border it stays as it was until they are well past it, and while a hand has the map.
function placesMapOutside(slug) {
  const s = placesMap3d;
  const { latitude, longitude } = state.userLocation;
  const town = loadedTownBySlug(slug);
  if (!town) return false;
  if (!s.outside || s.outside.slug !== slug) s.outside = { slug, is: !pointInTown(town, longitude, latitude), latitude, longitude };
  const was = s.outside;
  if (was.latitude === latitude && was.longitude === longitude) return was.is;
  if (s.away || s.fingers.size || distanceMetres(was.latitude, was.longitude, latitude, longitude) < PLACES_MAP_MOVED_METRES) return was.is;
  const is = !pointInTown(town, longitude, latitude);
  const past = is === was.is || placesMapToBorder(town, latitude, longitude) > PLACES_MAP_BORDER_METRES;
  s.outside = { slug, is: past ? is : was.is, latitude, longitude };
  return s.outside.is;
}
function placesMapToBorder({ border }, latitude, longitude) {
  const wide = 111320 * Math.cos((latitude * Math.PI) / 180);
  const at = border.map(([lon, lat]) => [(lon - longitude) * wide, (lat - latitude) * 111320]);
  return Math.min(...at.map(([x, y], i) => {
    const [a, b] = at[(i + 1) % at.length];
    const long = (a - x) ** 2 + (b - y) ** 2;
    const t = long ? Math.min(1, Math.max(0, -(x * (a - x) + y * (b - y)) / long)) : 0;
    return Math.hypot(x + (a - x) * t, y + (b - y) * t);
  }));
}
// The way to it is to be seen from another side: the 3D map looks at it again, should it be at rest.
function placesMapFresh() { if (placesMap3d.map && placesMapGuides()) placesMap3d.map.fresh(); }
function placesMapWide() {
  const { mode, map } = placesMap3d;
  return placesMapGuides() && map.has("forest") && placesMapOutside(placesMapSlug(mode));
}
// A town that was opened by its own address has no forest behind it yet. For a reader who is given directions and is outside it that is made
// while they look at the town. If it cannot be, a place there is seen with its own town alone.
function placesMapWhole() {
  const { map, mode, whole } = placesMap3d;
  if (whole === map || !placesMapTown(mode) || !placesMapGuided() || map.has("forest")) return;
  const town = loadedTownBySlug(placesMapSlug(mode));
  if (!town || pointInTown(town, state.userLocation.longitude, state.userLocation.latitude)) return;
  placesMap3d.whole = map;
  map.prepare("forest").then(() => { if (placesMap3d.map === map) requestDraw(); }, () => {});
}
// The points of a line, without those that are no more than so far from the line that is left.
function placesMapThinned(points, most) {
  const keep = new Set([0, points.length - 1]);
  const parts = [[0, points.length - 1]];
  while (parts.length) {
    const [from, to] = parts.pop();
    const [a, b] = [points[from], points[to]];
    const [dx, dy] = [b.x - a.x, b.y - a.y];
    const long = dx * dx + dy * dy;
    let [far, at] = [most, 0];
    for (let i = from + 1; i < to; i += 1) {
      const { x, y } = points[i];
      const t = long ? Math.min(1, Math.max(0, ((x - a.x) * dx + (y - a.y) * dy) / long)) : 0;
      const off = Math.hypot(a.x + dx * t - x, a.y + dy * t - y);
      if (off > far) [far, at] = [off, i];
    }
    if (at) { keep.add(at); parts.push([from, at], [at, to]); }
  }
  return points.filter((_, i) => keep.has(i));
}
// The route after the reader as it is drawn from as far off as `metres` a pixel, each worked out once for as long as it is the same route.
const placesMapThins = { of: null, lines: [] };
function placesMapThin(points, metres) {
  const s = placesMapThins;
  const of = [points.length, points[1], points.at(-1)];
  if (!s.of || of.some((it, i) => s.of[i] !== it)) Object.assign(s, { of, lines: [] });
  const level = Math.max(0, PLACES_MAP_THIN_METRES.findLastIndex((most) => most <= metres * PLACES_MAP_THIN_PX));
  if (!s.lines[level]) {
    const { latitude } = unprojectPoint(points.at(-1));
    s.lines[level] = placesMapThinned(points.slice(1), PLACES_MAP_THIN_METRES[level] / (111320 * Math.cos((latitude * Math.PI) / 180)));
  }
  return s.lines[level];
}
const placesMapOnLand = new WeakMap();
function placesMapRoute(points) {
  if (placesMapWide()) {
    const { scale, round } = placesMap3d.map.lens;
    const way = placesMapThin(points, 111.2 / scale);
    // It comes out from the place as the other towns come up round it, and not over nothing before that.
    return [round < 1 ? way.slice(Math.min(way.length - 1, Math.ceil((1 - round) * way.length))) : [points[0], ...way]];
  }
  const slug = placesMapSlug(placesMap3d.mode);
  const town = loadedTownBySlug(slug);
  const here = (point) => {
    if (placesMapOnLand.get(point)?.slug !== slug) {
      const { longitude, latitude } = unprojectPoint(point);
      placesMapOnLand.set(point, { slug, is: pointInTown(town, longitude, latitude) });
    }
    return placesMapOnLand.get(point).is;
  };
  const runs = [];
  let last = false;
  for (const point of points) {
    const on = here(point);
    if (on && last) runs.at(-1).push(point);
    else if (on) runs.push([point]);
    last = on;
  }
  return runs;
}
// How far the phone is lifted, as the 2D map leans back with it: 0 lying flat to 1. Null without a sensor that says so.
function placesMapLean() {
  const s = placesMap3d;
  s.lifts = s.lifts || state.tiltBetaSensor > 0;
  if (!s.lifts) return null;
  return Math.min(1, tiltRotateXDeg() / (state.map3dEnabled ? TILT_ROTATEX_MAX : tiltGentleRotateXMax()));
}
// What the 3D map needs to show the reader the way to the place that is open, as the 2D map does; it asks once a frame. `you`: where
// they are, null when that is not on this town's land. `wide`: they are outside it, and see it with the whole forest round it; then `you` is
// where they are all the same. `way`: what is drawn of the route after them, up to the place, the same array for as
// long as it is the same route. `heading`: what the map is turned to in degrees, as the 2D map would be just now, or null without a
// trusted compass, and `lean`: how far back it leans (placesMapLean). Null with no directions to give. Behind Settings and the like it stays as it was.
function placesMapGuide() {
  const s = placesMap3d;
  if (!placesMapGuides()) return null;
  if (placesMapUnder()) return s.guide;
  const target = selectedCompassTarget();
  // A walk's stop that has been reached has no way to it any more: the view goes on with the reader, with the stop alone ahead.
  const reached = !target && walkScreen() && placesMapNavigationOn() ? nav3dDestination()?.item : null;
  const to = target || reached;
  if (!to || !to.point) return null;
  const { point, longitude, latitude } = state.userLocation;
  const slug = placesMapSlug(s.mode);
  const points = reached ? [reached.point] : selectedRoutePoints(target);
  const wide = placesMapWide();
  const now = { slug, wide, n: points.length, next: points[1], last: points.at(-1) };
  if (!s.guide || Object.keys(now).some((key) => s.guide.of[key] !== now[key])) {
    const on = reached ? [] : wide ? placesMapThin(points, Infinity) : placesMapRoute(points.slice(1)).flat();
    s.guide = { of: now, way: (on.length ? on : [to.point]).map((at) => { const to = unprojectPoint(at); return [to.longitude, to.latitude]; }) };
  }
  s.guide = {
    ...s.guide,
    wide,
    you: point && (wide || pointInTown(loadedTownBySlug(slug), longitude, latitude)) ? [longitude, latitude] : null,
    heading: selectedNavigationHeadingUpActive() || (reached && state.userHeading == null && Number.isFinite(state.compassHeading)) ? state.compassHeading : null,
    lean: placesMapLean(),
  };
  return s.guide;
}
// The pins that are going, where they are now, and how much of them there still is.
function placesMapOldPins() {
  const { old } = placesMap3d;
  if (!old) return null;
  const alpha = 1 - (performance.now() - old.at) / motionToken("--motion-fast", 120);
  if (alpha <= 0) {
    placesMap3d.old = null;
    placesMapStage().toggleAttribute("data-pins", placesMapPinsOver());
    return null;
  }
  for (const marker of old.markers) Object.assign(marker.screenPt, placesMapToScreen(marker.worldPt));
  const open = placesMap3d.held && state.selected ? state.selected.item : null;
  return { markers: old.markers.filter((marker) => marker.items.length > 1 || marker.items[0] !== open), alpha };
}
// The pins of the raised town are the app's own (js/renderer.js), put through the 3D camera.
function placesMapToScreen(point) {
  const { longitude, latitude } = unprojectPoint(point);
  const { map, mode, guide } = placesMap3d;
  const at = map.place(longitude, latitude, Boolean(guide && guide.wide) && mode.startsWith("place:") && placesMapBesideLand(point));
  const dpr = pixelRatio();
  return at ? { x: at[0] * dpr, y: at[1] * dpr } : { x: NaN, y: NaN };
}
// What the pins over the raised town were painted by: the camera, one of them (with its town's height), You's place among
// them, and how much of a town has turned into the 2D map.
function placesMapPinsSeen() {
  const { map, painted, landing, stop } = placesMap3d;
  const marked = stop && placesMapToScreen(stop.point);
  const one = painted[0] && placesMapToScreen(painted[0].worldPt);
  const you = map.you && map.you();
  return `${map.lens && map.lens.key}|${one ? `${one.x},${one.y}` : ""}|${you ? `${you.foot}|${you.bubble}` : ""}|${landing ? map.melted : ""}|${marked ? `${marked.x},${marked.y}` : ""}`;
}
// How long a drop takes. Reading it is a look at the page's styles, so that is done once a frame, not once a pin.
let placesMapDropTakes = 0;
function placesMapDropMs() {
  if (!placesMapDropTakes) {
    placesMapDropTakes = motionToken("--motion-base", 200);
    queueMicrotask(() => { placesMapDropTakes = 0; });
  }
  return placesMapDropTakes;
}
// How far a pin that is dropping on to the town still is above its place, in CSS pixels, and how much of it is there.
function placesMapPinDrop(point) {
  const s = placesMap3d;
  if (!s.dropAt) return null;
  const stands = s.spot && placesMapToScreen(s.spot);
  if (stands && Math.hypot(point.x - stands.x, point.y - stands.y) < 1) return null;
  const whole = placesMapDropMs();
  const later = placesMapPinsLater();
  // The longest drop is over: nothing is asked of any pin from here. (On the way down, `dropAt` still says that they have set off.)
  if (performance.now() - s.dropAt >= whole + later) { if (!s.landing) s.dropAt = 0; return null; }
  const { x, y, width, height } = bestVisibleCanvasRect();
  const far = Math.min(1, Math.hypot(point.x - x - width / 2, point.y - y - height / 2) / (Math.hypot(width, height) / 2));
  const t = (performance.now() - s.dropAt - far * later) / whole;
  if (t >= 1) return null;
  const left = Math.pow(1 - Math.max(0, t), 3);
  return { alpha: 1 - left, lift: left * PLACES_MAP_DROP_PX };
}
// How much there is, just after the landing, of the shades under the groups of pins on the 2D map (js/renderer.js).
function placesMapShades() { return Math.min(1, (performance.now() - placesMap3d.landedAt) / motionToken("--motion-base", 200)); }
function placesMapPinsLater() { return placesMap3d.pinned ? PLACES_MAP_DROP_LATER_MS : PLACES_MAP_LANDING_LATER_MS; }
function placesMapPinsMoving() {
  const { dropAt, old } = placesMap3d;
  return Boolean(old) || (dropAt > 0 && performance.now() - dropAt < motionToken("--motion-base", 200) + placesMapPinsLater());
}
// What a tap on one of those pins does, or null where there is none: a place opens as it does on the 2D map, and a group is
// come nearer to, until that is as near as the map goes.
function placesMapPin(x, y) {
  if (!placesMapPinned()) return placesMapOnHeld(x, y) ? () => {} : null;
  if (placesMapUnder()) return placesMapKeptPin(x, y);
  const dpr = pixelRatio();
  const screen = { x: x * dpr, y: y * dpr };
  const cluster = findClusterHit(screen);
  const group = cluster && !pinDrawnOverCluster(screen, cluster) ? cluster : null;
  // A tap on nothing folds a spread group together again (pinSpreadSync, js/renderer.js).
  if (!group && findHit(screen, null).type === "none") return pinSpreadShown() ? () => pinSpreadFold() : null;
  return () => {
    // Members that stand at one spot are spread at once (pinSpreadSync, js/renderer.js): coming nearer would not part them.
    if (group && !pinsNeverPart(group) && placesMapNearer(group)) {
      placesMapRevealGroup(group);
      appHaptic("select");
      return;
    }
    // On the Community screen's forest no zoom parts it further: its pins are spread round the spot.
    if (group && placesMapMine()) { pinSpreadOwn(group); return; }
    const { left, top } = placesMapStage().getBoundingClientRect();
    handleMapClick({ clientX: left + x, clientY: top + y });
  };
}

// The camera goes in on a group until it stands as three groups or pins, or as each of its places where there are fewer.
function placesMapNearer(group) {
  const { map } = placesMap3d;
  const places = group.items.map(({ longitude, latitude }) => [longitude, latitude]);
  const among = new Set(group.items);
  const field = group.items.length > PLACES_MAP_FEW || typeof crowdField !== "function" ? null : crowdField(activeIconLookup(), map.flat);
  return map.nearer(places, field && ((lens) => placesMapParts(field, lens, among)), field && Math.min(3, placesMapSpots(map.flat(places))));
}

// The pin of the place that is open: its page is there already, and what stands behind the pin is not what was tapped.
function placesMapOnHeld(x, y) {
  const s = placesMap3d;
  if (!s.held || !s.mode.startsWith("place:") || !state.selected || !state.selected.item) return false;
  const { longitude, latitude } = state.selected.item;
  const at = placesMapCowTop() || s.map.place(longitude, latitude);
  return Boolean(at) && Math.abs(x - at[0]) < PLACES_MAP_HELD_PX / 2 && y < at[1] + 4 && y > at[1] - PLACES_MAP_HELD_PX;
}

// The serial number that the 3D map knows the open cow by (`cows` below), or null.
function placesMapCow(picked = state.selected) { return picked && picked.type === "cow" ? cowKey(picked.item).replace("cow:", "") : null; }
// Where the open cow's pin points while she is on the 3D town: the top of her as she is drawn, a little way from her collar, so
// that it does not hide her. In CSS pixels. Null for anything else.
function placesMapCowTop() {
  const { map, mode } = placesMap3d;
  return mode.startsWith("place:") && placesMapCow() ? map.cow() : null;
}
// Where the pin of what is open goes (js/renderer.js).
function placesMapPinAt(point) {
  const top = state.selected && point === state.selected.item.point && placesMapCowTop();
  const dpr = pixelRatio();
  return top ? { x: top[0] * dpr, y: top[1] * dpr } : placesMapToScreen(point);
}

// Fades it off over the 2D map, which is already where it is going (placesMapSnap): the 3D camera goes to that view as it
// fades. `lean`: in place of a fall into a map that leans back with the phone.
function placesMapHide(tap, { lean = false } = {}) {
  const s = placesMap3d;
  if (!s.map) return;
  const wasCovered = placesMapCovering();
  const matched = wasCovered && !prefersReducedMotion();
  if (wasCovered) { forgetFilterPins(); settleRingFades(); }
  if (lean) {
    const forest = s.mode === "forest";
    s.aside = forest ? window.location.href : "";
    placesMapHandOn(forest ? tap.slug : placesMapSlug(s.mode));
  }
  // The 2D map has its pitch and heading before it shows.
  if (matched) {
    if (typeof tiltBetaLand === "function") tiltBetaLand();
    if (typeof selectedNavigationHeadingUpActive === "function" && selectedNavigationHeadingUpActive()) nav3dSettleFlat();
  }
  placesMapLanded();
  s.mode = "hidden";
  s.leaving = false;
  placesMapPinTown(false);
  const move = ++s.move;
  els.canvas.style.cursor = "";
  // What it covered has not been painted since: that has to be there before anything shows through.
  if (wasCovered && !placesMapStanding()) placesMapPaint();
  placesMapMark("leaving");
  const gone = () => {
    if (move !== s.move) return;
    placesMapMark("hidden");
    if (placesMapNavigationOn()) placesMapSchedule();
  };
  const toFlat = matched && !placesMapStanding() ? placesMapHandoffViewport({ tilted: tiltActive() }) : null;
  const faded = Promise.resolve(s.map.hide({ link: tap ? tap.link : undefined, ...(toFlat ? { toFlat } : {}) })).then(gone, gone);
  if (lean) startCompassSmoothing();
  requestDraw();
  return faded;
}

// Falling into the 2D map, or fading off it.
function placesMapGoingOff() { return placesMap3d.mode === "falling" || (placesMap3d.mode === "hidden" && placesMapStage().dataset.mode === "leaving"); }

// `fade`: the reader turned it off in front of it, so it is let go of only once it has faded from sight.
function placesMapRemove({ fade = false } = {}) {
  const s = placesMap3d;
  if (!s.map) return;
  const map = s.map;
  const faded = s.mode !== "hidden" ? placesMapHide() : null;
  const going = fade && Boolean(faded);
  placesMapPinsGone();
  s.map = null;
  s.aside = "";
  s.ownTown = null;
  s.routeHandoffTown = "";
  s.routeHandoffTarget = null;
  s.routePitchHeld = false;
  s.lastRouteFlatPose = null;
  s.leanPose = null;
  // The next map is made ready afresh.
  s.ready = "";
  placesMapKeep(false);
  s.move += 1;
  const destroy = () => {
    map.destroy();
    // Unless another one has been made since.
    if (going && !s.map) placesMapMark("hidden");
  };
  if (going) faded.then(destroy);
  else destroy();
  forgetCrowd();
  // The next map is at rest where it begins: there is no way back to offer from it.
  Object.assign(s, { whole: null, painted: [], away: null, pill: null });
  syncWalkBackButton();
  placesMapMark(going ? "leaving" : "hidden");
}

// A move in flight: the 2D map is drawn again when it lands.
function placesMapMove(promise) {
  const s = placesMap3d;
  const move = ++s.move;
  // The forest is still on its way up: the card waits for that to be over.
  s.opening = s.mode === "forest";
  const done = (landed) => {
    if (move !== s.move) return;
    s.opening = false;
    placesMapStayed();
    if (typeof restoreSearchOrigin3dCamera === "function") restoreSearchOrigin3dCamera();
    placesMapCards();
    const couldNotLeave = s.leaving && landed === false;
    s.leaving = false;
    // The engine had no move back from here: show the forest as it is.
    if (couldNotLeave) placesMapMove(s.map.open({ animate: false }));
    else requestDraw();
  };
  Promise.resolve(promise).then(done, done);
}

// The camera is back: a pin that only stayed for the way, over its own building, fades out as other pins do.
function placesMapStayed() {
  const s = placesMap3d;
  const { stays, marks, painted } = s;
  s.stays = null;
  const going = painted.filter((marker) => marker.items.length === 1 && stays && marker.items[0].point === stays && placesMapLinks(marker.items[0]).some((link) => marks?.has(link)));
  if (going.length && !prefersReducedMotion()) s.old = { markers: cloneMarkersForReuse(going), at: performance.now() };
}
// From a town, or any view of the 2D map, back to the whole forest. Called by openTownPicker before the 2D camera or canvas
// change, and the 2D canvas is not repainted until the move lands, so the engine has that picture and camera to move from.
function placesMapLeave({ stay = false } = {}) {
  const s = placesMap3d;
  if (s.mode === "forest" || !map3dPreferenceOn()) return;
  // A still picture that the live map covers, or what is left of a town's, is not in the way of the live forest.
  placesMapStillCovered();
  if (s.still && s.still.slug && (s.still.going || s.mode !== "hidden")) placesMapStillGone();
  if (!s.map || !s.map.has("forest") || s.still) { placesMapStillUp(); return; }
  // Up out of whatever the 2D map is showing. With reduced motion there is no such rise: the still picture comes over it at
  // once, so the 2D map is never seen moved out to all the towns.
  if (s.mode === "hidden" && !(s.opened && (placesMapRises() || (placesMapFromLean().fromFlat && s.map.over)))) {
    if (s.came && prefersReducedMotion()) placesMapStillUp();
    return;
  }
  s.size = "";
  placesMapMeasure();
  placesMapOwn();
  const moved = s.map.leave({ ...placesMapAgain(), stay, ...placesMapFromLean() });
  placesMapShow("forest", { measured: true });
  s.leaving = true;
  placesMapMove(moved);
}

// The 2D map was last seen turned or leaning back (placesMapDrew): the 3D camera begins just as it did, in one move.
function placesMapFromLean() {
  const { mode, leanPose } = placesMap3d;
  return mode === "hidden" && leanPose && !prefersReducedMotion() ? { fromFlat: leanPose } : {};
}

// Back from what was opened on the forest itself is to the forest as it was seen then. From a town that the reader went on to
// from there it is to all of it.
function placesMapAgain() {
  const again = Boolean(placesMap3d.aside) && !placesMap3d.mode.startsWith("town:");
  placesMap3d.aside = "";
  return { again };
}

// The forest can spring up out of the 2D map: that is a view of the same land, looked straight down on.
function placesMapRises() { return !prefersReducedMotion() && placesMapFlat() && placesMap3d.map.over; }

// The 2D map's part: it is not painted while the 3D map hides it. On the way into a town it already has that town's
// picture (placesMapPaint), so it is painted again only if its camera has moved since.
function placesMapCovering() {
  const s = placesMap3d;
  if (s.forced) return false;
  if (placesMapStanding()) return true;
  if (s.mode === "hidden" || !s.map) return false;
  if (s.leaving) return true;
  return Boolean(s.map.covering) && (placesMapRaised(s.mode) || s.under === placesMapCamera());
}
function placesMapCamera() { return `${state.viewport.scale},${state.viewport.tx},${state.viewport.ty},${navigationMapRotationDegrees()}`; }
// Under 3D the 2D camera lands at once where the 3D map makes the move: on its way into a town or one of its views, or
// still framing the whole forest. On the way to any other screen it is the 2D map's own move, and the reader sees it.
function placesMapSnap() {
  const s = placesMap3d;
  const screen = placesMapScreen();
  // The forest, or a town, while there is no 3D map of it: its still picture comes out of what is there now, too.
  if (screen === "forest" || screen.startsWith("town:")) placesMapStill(screen);
  if (placesMapStanding() && s.mode === "hidden") return true;
  if (!s.map) return false;
  // Back to a town from a view of its map: it comes up out of the picture that is there now, before the camera leaves it.
  const routeReturn = screen.startsWith("town:") && s.routeHandoffTown === placesMapSlug(screen);
  const leanReturn = Boolean(s.leanPose);
  if (!placesMapRaised(s.mode) && screen.startsWith("town:") && screen !== s.screen && s.map.has(screen) && !prefersReducedMotion() && (placesMapFlat() || routeReturn || leanReturn)) {
    placesMapSync({ rising: true });
    if ((routeReturn || leanReturn) && s.mode === screen) return true;
  }
  // And so does the forest, back from a place that was opened straight from it.
  if (!placesMapRaised(s.mode) && screen === "forest" && s.map.has(screen)) placesMapLeave();
  if (s.mode === "falling") return true;
  // Leaving for a screen with the 2D map: it is put there at once, out of sight, and the 3D camera makes the move to it
  // as it goes (placesMapHide), so that nothing is seen moving twice.
  if (screen === "none" && placesMapCovering()) return true;
  // A place that is looked at: the 3D map makes the move.
  if (screen.startsWith("place:") && !placesMapNavigationOn()) return true;
  if (s.mode === "forest") {
    return state.townChoosing || placesMapMine() || (Boolean(state.townSlug) && isOverviewScreenActive())
      || (Boolean(s.tap && s.tap.slug) && placesMapDetail() && (placesMapFlat() || placesMapRouteLanding()));
  }
  return (screen.startsWith("place:") && placesMapTown(s.mode)) || placesMapUnder() || (placesMapTown(s.mode) && placesMapDetail() && (placesMapFlat() || placesMapRouteLanding()));
}
function placesMapDrew() {
  const s = placesMap3d;
  if (!placesMapStanding()) s.seen = true;
  if (s.map && !s.forced && !placesMapCovering()) {
    placesMapLandingMarkers();
    s.under = placesMapCamera();
    s.map.mapDrawn();
    // Where a move back into 3D begins from a map that is turned or leans back (placesMapFromLean).
    if (s.mode === "hidden") s.leanPose = placesMapFlat() ? null : placesMapHandoffViewport({ tilted: tiltActive() });
    if (s.mode === "hidden" && s.routeHandoffTown && state.selected && typeof history === "object" && history.state?.ffTapDirections) {
      s.lastRouteFlatPose = placesMapHandoffViewport({ tilted: tiltActive() });
      const target = selectedCompassTarget();
      const at = target?.point && unprojectPoint(target.point);
      if (at && Number.isFinite(at.longitude) && Number.isFinite(at.latitude)) s.routeHandoffTarget = [at.longitude, at.latitude];
    }
    if (!s.landing && (placesMapShades() < 1 || (s.dropAt && placesMapPinsMoving()))) requestDraw();
  }
  placesMapSchedule();
  placesMapAheadAgain();
}
// Paints the 2D map now, for a move that starts from it (or lands on it), with its detail already in place.
function placesMapPaint() {
  const s = placesMap3d;
  s.forced = true;
  try { settleMapDetail(); draw(); } finally { s.forced = false; }
  placesMapLandingMarkers();
  s.under = placesMapCamera();
  if (s.map) s.map.mapDrawn();
}
// The forest is about two thirds as wide as it is high; and it is too small to make out when less than this many pixels wide.
const PLACES_MAP_FOREST_SHAPE = 0.67;
const PLACES_MAP_FOREST_LEAST = 60;
// `insets` with the card counted at the end of the map that leaves the forest the most room: above it or below it. On a short
// phone it stands about the middle. Where neither leaves room to make the forest out, as on a phone on its side, the forest
// may stand beside the card.
function placesMapClearOf(card, stage, insets) {
  const { offsetLeft, offsetTop, offsetWidth, offsetHeight } = card;
  const cut = (side, by) => ({ ...insets, [side]: Math.max(insets[side], by) });
  const room = (at) => Math.min(stage.width - at.left - at.right, (stage.height - at.top - at.bottom) * PLACES_MAP_FOREST_SHAPE);
  const roomiest = (ways) => ways.reduce((best, way) => (room(way) > room(best) ? way : best));
  const across = roomiest([cut("bottom", stage.bottom - offsetTop), cut("top", offsetTop + offsetHeight - stage.top)]);
  if (room(across) >= PLACES_MAP_FOREST_LEAST) return across;
  return roomiest([across, cut("right", stage.right - offsetLeft), cut("left", offsetLeft + offsetWidth - stage.left)]);
}

// Not while a finger is down, the camera is moving or a screen is sliding in: the engine makes nothing then.
function placesMapBusy() {
  return placesMap3d.fingers.size > 0 || state.viewportAnimationFrame != null
    || (typeof screenSlideRunning === "function" && screenSlideRunning());
}

// Re-reads what the panel and nav cover, where the panel is going to settle; true when that or the stage has changed. It is
// asked after every paint, so between changes it measures the page a few times a second at most, and not while a finger
// is still pulling the panel or moving the map: that lays the page out anew in the middle of a drag, and the panel lies still
// then. One whose size does change has it measured all the same (`measuredAt` 0).
// `screen`: what the map is measured for. A still picture is placed while the app is still booting, before it has a screen.
function placesMapMeasure(screen = placesMapScreen()) {
  const s = placesMap3d;
  if (s.size && (state.inspectorDragging || (s.measuredAt && (s.fingers.size || performance.now() - s.measuredAt < 250)))) return false;
  s.measuredAt = performance.now();
  s.behind = undefined;
  const stage = placesMapStage().getBoundingClientRect();
  const framed = `${stage.width},${stage.height}`;
  const dpr = pixelRatio();
  // The panel's footprint is held from one paint of the 2D map to the next, and under the forest there are none.
  dropFrameOverlapRect();
  const free = bestVisibleCanvasRect({ assumeInspectorOpen: placesMapHoldsSheet() || !els.inspector.classList.contains("minimized") });
  const insets = {
    left: free.x / dpr,
    top: Math.max(free.y / dpr, aheadSafeTopPx()),
    right: Math.max(0, stage.width - (free.x + free.width) / dpr),
    bottom: Math.max(0, stage.height - (free.y + free.height) / dpr),
  };
  // The forest stands clear of the question about location, from before it shows: it does not move when the card comes.
  const card = s.mode === "forest" && els.consentBanner && !els.consentBanner.hidden && els.consentBanner.dataset.question ? els.consentBanner : null;
  if (card) {
    Object.assign(insets, placesMapClearOf(card, stage, insets));
  }
  let foot = insets.bottom;
  // A phone's sheet that is pulled up past where it rests slides over the land, which stays as it is with the sheet at rest. Pulled right
  // up it moves nothing at all: the land is there as it was when the sheet comes down.
  if (state.inspectorHeightPercent > PLACES_MAP_SHEET_RESTS * 100 && isBottomSheetLayout()) {
    const under = stage.bottom - els.inspector.getBoundingClientRect().bottom;
    foot = under + (stage.height * state.inspectorHeightPercent) / 100;
    insets.top = aheadSafeTopPx();
    insets.bottom = under + stage.height * PLACES_MAP_SHEET_RESTS;
    if (s.framed === framed && stage.height - insets.top - foot < stage.height * PLACES_MAP_SHEET_UP) Object.assign(insets, s.insets);
  }
  s.framed = framed;
  const size = [stage.width, stage.height, insets.left, insets.top, insets.right, insets.bottom, foot].map(Math.round).join();
  if (size === s.size) return false;
  s.size = size;
  s.insets = insets;
  s.foot = foot;
  placesMapMeasurePill();
  return true;
}

// Where the panel covers the map for certain, { x, y, w, h } in the stage's pixels: while the map moves the engine leaves that
// unpainted (`hides`). Null when that is not certain: the panel is being pulled, is on its way, is not there or lets the map
// through. Read once and kept until the panel changes, not to lay the page out in every frame.
function placesMapHides() {
  const s = placesMap3d;
  if (state.inspectorDragging || els.inspector.hidden || (typeof screenSlideRunning === "function" && screenSlideRunning())) return null;
  if (s.behind === undefined) s.behind = placesMapBehindPanel();
  return s.behind || null;
}
// Well inside the panel, clear of its rounded corners. Undefined while a transition or an animation of its own runs: asked again.
function placesMapBehindPanel() {
  const panel = els.inspector;
  if (panel.getAnimations().length) return undefined;
  const look = getComputedStyle(panel);
  // A colour with no transparency in it is written `rgb(…)`.
  if (look.visibility !== "visible" || look.opacity !== "1" || !look.backgroundColor.startsWith("rgb(")) return null;
  const inset = 16 + Math.max(...[look.borderTopLeftRadius, look.borderTopRightRadius, look.borderBottomLeftRadius, look.borderBottomRightRadius].map((r) => parseFloat(r) || 0));
  const stage = placesMapStage().getBoundingClientRect();
  const box = panel.getBoundingClientRect();
  const x = Math.max(0, box.left - stage.left + inset);
  const y = Math.max(0, box.top - stage.top + inset);
  const w = Math.min(stage.width, box.right - stage.left - inset) - x;
  const h = Math.min(stage.height, box.bottom - stage.top - inset) - y;
  return w > 0 && h > 0 ? { x, y, w, h } : null;
}

// The way back to all of it, once the reader has zoomed, moved or turned the 3D map: the app's own "back" pill (mapHomePill,
// js/app.js). The names on the map keep clear of it.
function placesMapHomePill() {
  const { map, mode, away } = placesMap3d;
  // With a group of pins open the panel has the way back.
  if (!map || !away || !placesMapRaised(mode) || placesMapGroup()) return null;
  // With a place open it leads back to the place or route, independently of the location and renderer controls.
  if (mode.startsWith("place:")) return { name: placesMapGuided() && recentreShowsRoute() ? "Back to route" : "Back to the place", go: () => map.home() };
  if (placesMapMine()) return placesMapOwnPlaces().length ? { name: "Back to my places", go: () => map.home() } : { name: "Whole forest", go: () => map.home() };
  const town = away === "forest" ? null : loadedTownBySlug(away);
  // To the whole town, also from where the camera had gone in on what is chosen there.
  return { name: town ? `Back to ${town.name}` : "Whole forest", go: () => { placesMapClearReveal(); map.home(town ? { whole: true } : undefined); } };
}
function placesMapStrayed(from) {
  placesMap3d.away = from;
  syncWalkBackButton();
  syncLocationButton();
  placesMapMeasurePill();
}
function placesMapMeasurePill() {
  const s = placesMap3d;
  const box = s.away && els.walkBackButton && !els.walkBackButton.hidden ? els.walkBackButton.getBoundingClientRect() : null;
  const stage = box && placesMapStage().getBoundingClientRect();
  s.pill = box ? { x: box.left - stage.left, y: box.top - stage.top, w: box.width, h: box.height } : null;
}

// The engine tells of a tapped bus (`places-bus-pick`, busfleet.js).
function placesMapBusHeard(event) {
  const bus = event.detail;
  // One picked by a tap on the map has its panel; one picked from the panel has it already.
  if (!bus || placesMap3d.picking) return;
  placesMapMarkStop(null);
  window.Transit?.open({ kind: "bus", line: bus.line, id: bus.id });
}
function placesMapTrainHeard(event) { window.Transit?.open({ kind: "train", id: event.detail.id, line: event.detail.line }); }

// --- The panel for a bus, a stop or a train (js/transit.js) -----------------------------------------------------------
// What TfL last answered. Undefined while the first answer is awaited, null when there has never been one: a later answer
// that fails leaves the last one, whose times go on counting down until they are too old to say, and is marked as lost.
function placesMapHeard(kind, arrivals) {
  const s = placesMap3d;
  if (Array.isArray(arrivals)) {
    s.answers[kind] = arrivals;
    s.answersLost[kind] = false;
  } else if (arrivals === null) {
    s.answers[kind] = s.answers[kind] || null;
    s.answersLost[kind] = true;
  } else if (s.answers[kind] === null) {
    // Asked at last: it is loading, not lost.
    s.answers[kind] = undefined;
    s.answersLost[kind] = false;
  }
  window.Transit?.draw();
}
// A phone's sheet that is folded to its line comes up for a panel that opens, and folds again as that is closed on the same screen.
function placesMapPanelSheet(open) {
  const s = placesMap3d;
  if (open === s.panelOpen) return;
  s.panelOpen = open;
  if (open) {
    s.panelRaised = els.inspector.classList.contains("minimized");
    if (s.panelRaised) placesMapSetSheet({ minimized: false, height: null });
  } else if (s.panelRaised && window.location.href === s.panelHref) placesMapSetSheet({ minimized: true, height: null });
}
function placesMapPick(view) {
  const s = placesMap3d;
  s.picking = true;
  try { return Boolean(s.map?.pickBus?.(`${view.line}:${view.id}`)); } finally { s.picking = false; }
}
// A bus tapped in a departures board (js/app.js): its panel, and the map goes to it, wherever it is, in one move. TfL is
// asked for the stop it is due at next, which says the town. A bus of a route the map draws is gone to where it is drawn;
// any other is not drawn, and that stop is marked instead.
async function placesMapSeeBus(view, trigger) {
  const s = placesMap3d;
  const drawn = Boolean(window.TflLiveBuses?.ROUTES.includes(view.line));
  const bus = drawn ? { ...view } : { ...view, own: true };
  const from = window.location.href;
  window.Transit?.open(bus, { trigger });
  let found = null;
  try { found = await window.TflLiveBuses.find(view); } catch { found = null; }
  if (window.Transit?.current() !== bus) return;
  if (!drawn) Object.assign(bus, { arrivals: found?.arrivals ?? null, near: found?.geo ? found.next.name : "", geo: found?.geo || null });
  window.Transit.draw();
  const towns = loadedTowns();
  if (!found?.geo || !towns) return;
  const town = townForPoint(towns, ...found.geo)?.slug || "";
  const mode = town ? `town:${town}` : "forest";
  if (isBottomSheetLayout()) {
    if (state.townChoosing) placesMapSetSheet({ minimized: true, height: null });
    else springInspectorBack({ reframe: false });
    s.measuredAt = 0;
    placesMapMeasure();
  }
  const key = `${view.line}:${view.id}`;
  let tries = 0;
  // A bus that is drawn is waited for a moment, as its town and its place on it may still be coming.
  const there = () => {
    if (s.mode !== mode || !s.map) return false;
    const here = s.map.busReached?.(key) !== undefined;
    if (drawn && !here && !prefersReducedMotion() && tries < 25) return false;
    placesMapMarkStop(here ? null : found.geo);
    placesMapPick(bus);
    return Boolean(s.map.toBus?.(key, found.geo, town));
  };
  s.going = true;
  // Back, on the panel and in the browser, returns to the board.
  if (s.mode !== mode || !s.map) {
    if (town) placesMapOpenTown(town);
    else navigateInApp("/places/");
    if (window.location.href !== from) bus.back = () => window.history.back();
    window.Transit.draw();
  }
  if (!s.map) placesMapMarkStop(found.geo);
  const wait = () => {
    // Where no 3D map is going to come there is nothing to wait for: the flat map has the stop marked already.
    if (window.Transit.current() !== bus || !placesMapExplores() || there() || (tries += 1) > 60) {
      s.going = false;
      s.panelHref = window.location.href;
      return;
    }
    setTimeout(wait, 200);
  };
  s.panelHref = window.location.href;
  wait();
}
// The one request for a bus that the map does not draw, made again while its panel is open (js/transit.js). One that fails
// leaves what was last answered, until that is too old to say. The stop's marker moves when the next stop does.
async function placesMapReloadBus(bus) {
  const found = await window.TflLiveBuses.find(bus);
  if (window.Transit.current() !== bus) return;
  const geo = found.geo || null;
  const moved = String(geo) !== String(bus.geo);
  Object.assign(bus, { arrivals: found.arrivals, near: geo ? found.next.name : "", geo });
  if (moved) placesMapMarkStop(geo);
}
// The stops of the way a bus is on. Kept, as the answer it came from goes.
function placesMapBusStops({ line, id }) {
  const s = placesMap3d;
  const key = `${line}:${id}`;
  const mine = (s.answers.bus || []).filter((item) => item.vehicleId === id && item.lineId === line);
  if (s.map?.busStops && mine.length) {
    const way = { inbound: 0, outbound: 1 }[mine[0].direction];
    s.ways.set(key, s.map.busStops(line, mine.map((item) => item.naptanId), way));
  }
  return s.ways.get(key) || null;
}
// The camera goes to a stop of the list, on whichever town it is. A town that is not on the screen in 3D has its page opened
// first, which raises it, or shows it on the 2D map where there is no 3D one.
function placesMapToStop(view, row) {
  const s = placesMap3d;
  // A phone's sheet comes down so that the stop is in sight.
  if (isBottomSheetLayout()) {
    if (state.townChoosing) placesMapSetSheet({ minimized: true, height: null });
    else springInspectorBack({ reframe: false });
    s.measuredAt = 0;
    placesMapMeasure();
  }
  placesMapMarkStop(row.geo);
  const there = () => { placesMapPick(view); return Boolean(s.map?.toStop?.(row.at, row.town)); };
  if (s.map && (s.mode === "forest" || (placesMapTown(s.mode) && placesMapSlug(s.mode) === row.town))) { there(); return; }
  s.going = true;
  placesMapOpenTown(row.town);
  let tries = 0;
  const wait = () => {
    if (!window.Transit.isOpen() || !s.map || (s.mode === `town:${row.town}` && there()) || (tries += 1) > 60) {
      s.going = false;
      s.panelHref = window.location.href;
      return;
    }
    setTimeout(wait, 200);
  };
  setTimeout(wait, 200);
}
function placesMapPanel() {
  const s = placesMap3d;
  window.Transit?.use({
    arrivals: (kind) => s.answers[kind],
    lost: (kind) => s.answersLost[kind],
    route: placesMapBusStops,
    reached: ({ line, id }) => s.map?.busReached?.(`${line}:${id}`),
    go: placesMapToStop,
    pick: placesMapPick,
    reload: placesMapReloadBus,
    changed: () => {
      const open = window.Transit.isOpen();
      placesMapPanelSheet(open);
      // The 3D view offer makes way for the panel, unanswered, and is made again once it has closed.
      if (open) {
        dismissMotionPrompt();
        s.panelHref = window.location.href;
      } else {
        showMotionPrompt();
        s.ways.clear();
        placesMapMarkStop(null);
        // The bus that was looked at is let go, so that the next tap on it picks it.
        s.map?.letBusGo?.();
      }
      placesMapLive();
    },
    gone: () => !s.going && window.location.href !== s.panelHref,
  });
  document.addEventListener("places-bus-pick", placesMapBusHeard);
  document.addEventListener("places-train-pick", placesMapTrainHeard);
  document.addEventListener("places-map-tap", () => window.Transit?.close());
  // So does a tap on the 2D map, heard before the map acts on it. A drag or a pinch is not one.
  els.canvas.addEventListener("pointerup", () => { if (!state.moved && !state.multiTouchOccurred) window.Transit?.close(); }, true);
  // The nav bar and the browser's own Back leave it, also for the screen it is over.
  document.querySelector?.(".inspector-actions")?.addEventListener("click", () => window.Transit?.close(), true);
  window.addEventListener("popstate", () => window.Transit?.close());
}

function placesMapHost() {
  return {
    stage: placesMapStage(),
    mapCanvas: els.canvas,
    assetBase: PLACES_MAP_PICTURES,
    // The full-quality static loading still renderer opts out of the network-sized overview tier.
    farPictures: !window.__placesMap3dFullPictures,
    ahead: placesMapTake,
    spare: (name) => placesMapSpare(PLACES_MAP_PICTURES + name),
    order: placesMapTownOrder,
    // The reader looks at a still picture: the map is made without a pause.
    waiting: () => placesMapStanding() && document.visibilityState === "visible",
    insets: () => placesMap3d.insets,
    foot: () => placesMap3d.foot,
    hides: placesMapHides,
    pin: placesMapPin,
    // On the way into the 2D map there is nothing on the overlay until its pins come.
    onMoved: () => {
      syncNorthButton();
      placesMapArrowsTurn();
      updateTownUserArrow();
      // The pointer button keeps off the way as it turns.
      if (typeof nav3d === "object" && nav3d.key) syncLocationButton();
      const { landing, pinned, held, old, dropAt, map } = placesMap3d;
      if (!placesMapPinsOver() || !(!landing || pinned || held || old || dropAt || map.melted >= PLACES_MAP_LANDING_AT)) return;
      // Only what moves the pins, or You's place among them, has them painted again. What else changes them asks for its own frame.
      if (placesMapPinsSeen() === placesMap3d.pinsSeen) return;
      // draw() takes the place of one that was asked for, so that there is one paint in this frame.
      if (state.animationFrame && placesMapCovering()) draw(); else drawOverlay();
      // The engine asks for its next frame after this. One asked for by that paint is asked for again, to come after it.
      queueMicrotask(() => {
        if (!state.animationFrame || !placesMapCovering()) return;
        cancelAnimationFrame(state.animationFrame);
        state.animationFrame = null;
        requestDraw();
      });
    },
    viewport: () => placesMapHandoffViewport(),
    dark: () => Boolean(window.ForestFindsTheme) && window.ForestFindsTheme.resolved() === "dark",
    // The flat map's gold town boundary and its casing (js/renderer.js), by day and by night.
    border: () => ["light", "dark"].map((theme) => { const palette = mapPaletteFor(theme); return [palette.townBorder, palette.townBorderCasing]; }),
    blue: () => youBlueRgb(),
    calm: prefersReducedMotion,
    you: () => (hasRealLocation() ? { lon: state.userLocation.longitude, lat: state.userLocation.latitude } : null),
    // Which way the phone faces, in degrees from north, while the 2D map would show it (drawUserRadarOverlay, js/renderer.js).
    facing: () => (hasRealLocation() && state.userInMapArea && Number.isFinite(state.compassHeading) ? normalizeDegrees(state.compassHeading) : null),
    // Many collars have no serial number: such a cow is known by where it stands, as in her own address (cowKey, js/app.js).
    cows: () => state.cows.map((cow) => ({ lon: cow.longitude, lat: cow.latitude, serial: cowKey(cow).replace("cow:", "") })),
    pastures: () => state.cowPastures,
    // The Community screen stays: a town is not opened from under its pins.
    onTown: (slug, at) => { if (!placesMapMine()) placesMapOpenTown(slug, at); },
    onNext: placesMapNextTown,
    // The town has the app's pins of a chosen kind on it.
    pins: () => placesMap3d.pinned,
    // Where they and their groups are, for what keeps off them, and how they are grouped, which says when to look again.
    pinBoxes: () => (placesMapPinned() ? placesMapPinBoxes().map((box) => [box.x, box.y, box.w, box.h]) : []),
    pinKey: () => (placesMapPinned() ? placesMap3d.painted.map((marker) => marker.items.length).join() : ""),
    controls: placesMapControls,
    onNear: placesMapNear,
    onMonuments: placesMapMonuments,
    onOpen: placesMapOpen,
    onAway: placesMapStrayed,
    guide: placesMapGuide,
    pill: () => placesMap3d.pill,
    // The Christmas robin stands over the map, on the edge of a phone's sheet.
    robin: christmasRobinPerch,
    busy: placesMapBusy,
    onError: (error) => {
      const s = placesMap3d;
      s.failed = !(error && error.lost && placesMapAnother());
      if (!s.failed && placesMapScreen() === "forest") placesMapStillUp({ at: true });
      placesMapRemove();
      placesMapSchedule();
    },
  };
}

// The graphics context went. A phone takes it from a page in the background, and may only say so once the page is back: then
// the map is simply made again. A device that keeps losing it with the page in view has the 2D map.
function placesMapAnother() {
  const s = placesMap3d;
  const now = performance.now();
  if (document.visibilityState !== "visible" || now - s.backAt < PLACES_MAP_BACK_MS) return true;
  const steady = now - s.lostAt > PLACES_MAP_STEADY_MS;
  s.lostAt = now;
  return steady;
}

// The reader has come near enough to a town on Community's forest for it to be raised among their pins (its slug), or drawn back
// from it (null; `back`: by the way-back pill, to all the pins).
function placesMapNear(slug, { back = false } = {}) {
  const s = placesMap3d;
  if (!placesMapMine() || !(s.mode === "forest" || s.mode.startsWith("town:"))) return;
  s.ownTown = slug;
  s.ownMissed = null;
  s.ownStay = !back;
  placesMapSchedule();
}

function placesMapOpenTown(slug, at) {
  appHaptic("select");
  if (at) placesMap3d.tap = { slug, x: at.x, y: at.y };
  chooseTown(slug);
}

// The name of the next town, standing off a raised one (places-map/src/next.js), was pressed: that town, on the same tab with the
// same things chosen, in the one move across to it. The town that is up stays until the other can be shown.
function placesMapNextTown(slug, keyed = false) {
  const from = state.townSlug;
  if (placesMapMine() || !from || from === slug) return;
  appHaptic("select");
  placesMap3d.onward = `town:${slug}`;
  const { pathname, search } = window.location;
  if (pathname === townPagePathFor(from)) chooseTown(slug);
  else navigateInApp(`${pathname.replace(`/places/${from}/`, `/places/${slug}/`)}${search}`);
  // The name that was pressed has gone: the keyboard goes on to the heading of the town it led to. After the key's own events.
  if (keyed) setTimeout(() => { els.inspectorTitle.tabIndex = -1; els.inspectorTitle.focus({ preventScroll: true }); }, 0);
}
// What the app has over the map that those names keep clear of, [x, y, w, h] in the stage's pixels.
function placesMapControls() {
  const stage = placesMapStage().getBoundingClientRect();
  return ["recentreMapButton", "northButton", "mapZoomControls", "mapModeButton", "townUserArrow", "locationButton", "consentBanner"].flatMap((id) => {
    const el = document.getElementById(id);
    const box = el && !el.hidden ? el.getBoundingClientRect() : null;
    return box && box.width ? [[box.x - stage.x, box.y - stage.y, box.width, box.height]] : [];
  });
}

// Something on a raised town, or on the forest seen from close to, was tapped: a building or a real cow opens its page, the
// trees the town's trees.
function placesMapOpen({ kind, link, serial, slug, at }) {
  // A tap on the 3D town while walking to a stop does not leave the walk, and one on the Community screen's forest is for its
  // pins alone. A town raised there takes taps as it does on Explore.
  if (walkScreen() || (placesMapMine() && !placesMap3d.mode.startsWith("town:"))) return;
  if (kind === "ground") {
    // While navigating in 3D a tap between the houses does nothing, so one stray tap cannot end it. Otherwise it moves Nearby there.
    if (placesMapNavigationOn()) return;
    const [longitude, latitude] = at;
    focusNearbyOnMapPoint({ longitude, latitude }, projectLonLat(longitude, latitude));
    requestDraw();
    return;
  }
  appHaptic("select");
  placesMap3d.tap = { link, slug };
  // The town's trees, opened from Community, keep the town that was raised there.
  if (kind === "trees" && placesMapMine()) placesMap3d.ownTrees = true;
  if (kind === "trees") openTownChip(townTabPathFor(slug, "nearby"), "trees");
  else {
    navigateInApp(kind === "cow" ? `/nearby#cow=${encodeURIComponent(serial)}` : link, "forward", { selectionTap: true });
  }
}

// The same release query as this script's own tag (scripts/release-version.js).
function placesMapEngine() { return PLACES_MAP_SCRIPT.replace("places-map.js", "places-map-3d.js"); }
function placesMapLoadScript() {
  if (window.PlacesMap3d) return Promise.resolve();
  const s = placesMap3d;
  // One that is being fetched ahead is not asked for twice.
  s.script = s.script || new Promise((resolve, reject) => {
    const not = (why) => { s.noScript = true; reject(Object.assign(new Error(why), { noScript: true })); };
    // A request can hang for ever on a weak signal. It is not made again: what it brings after all is used from the next screen on.
    const late = setTimeout(() => not("the 3D map is too slow"), PLACES_MAP_SCRIPT_MS);
    Promise.resolve(s.coming).then(() => {
      const script = document.createElement("script");
      script.src = placesMapEngine();
      // One that failed can be asked for again. So can one with no engine in it, such as the sign-in page of a hotel's wifi.
      const failed = (why) => { clearTimeout(late); script.remove(); s.again = true; not(why); };
      script.onload = () => {
        if (!window.PlacesMap3d) { failed("no PlacesMap3d"); return; }
        clearTimeout(late);
        // Come after all, behind a screen that has gone without it: that one stays the 2D map until it is left.
        if (s.noScript && typeof state !== "undefined" && state.dataLoaded && placesMapScreen() !== "none") s.lost = placesMapScreen();
        s.noScript = false;
        resolve();
      };
      script.onerror = () => failed("the 3D map did not load");
      s.askedAt = performance.now();
      s.again = false;
      document.head.appendChild(script);
    });
  });
  return s.script;
}
// The engine is not here for now: until it is, no screen waits for it behind a still picture or the pill, and all are the 2D map.
function placesMapNoEngine() { return placesMap3d.noScript && !window.PlacesMap3d; }
// Asked for again in the background when a map screen is opened, this long after the last time at the soonest.
const PLACES_MAP_SCRIPT_AGAIN_MS = 30000;
function placesMapScriptAgain() {
  const s = placesMap3d;
  if (!s.again || performance.now() - s.askedAt < PLACES_MAP_SCRIPT_AGAIN_MS) return;
  s.again = false;
  s.script = null;
  placesMapLoadScript().catch(() => {});
}

// What the forest begins on is asked for in one go, the script with the pictures, as soon as Places is going to be shown, and
// not one after the other. The engine takes the files from here, so each is downloaded once. The numbers are how much of all
// that each one is; the last tenth is the making of the map.
const PLACES_MAP_PICTURES = "./data/places-map/";
const PLACES_MAP_FIRST = { trees: 0.12, cows: 0.07, "edge/cliff": 0.06 };
const PLACES_MAP_SCRIPT_SHARE = 0.33;
const PLACES_MAP_LAND_SHARE = 0.32;
// As wide as the engine draws a phone's land: which painted ground this device has.
function placesMapLandWidth() { return ((placesMapStage() && placesMapStage().clientWidth) || window.innerWidth) < 800 ? "phone" : "wide"; }
function placesMapFirst() {
  const land = placesMapLandWidth();
  return Object.entries({ [`ground/${land}`]: PLACES_MAP_LAND_SHARE, ...PLACES_MAP_FIRST }).map(([name, share]) => ({ url: `${PLACES_MAP_PICTURES}${name}.webp`, share }));
}
function placesMapFetch(url, options) {
  // A body can break off after its answer has come: that is no file either.
  return fetch(url, options).then((answer) => (answer.ok && /^image\//.test(answer.headers.get("content-type") || "image/") ? answer.blob() : null)).catch(() => null);
}
function placesMapAsk() {
  const s = placesMap3d;
  if (s.map || s.failed || placesMapNoEngine() || !map3dPreferenceOn() || !placesMapSupported()) return;
  const arrived = (share) => { s.here += share; placesMapWakeShare(); };
  if (!s.script && !window.PlacesMap3d) placesMapLoadScript().then(() => arrived(PLACES_MAP_SCRIPT_SHARE), () => {});
  // A town paints its own land.
  for (const { url, share } of placesMapFirst()) {
    if (s.asked.has(url) || (s.still && s.still.slug && url.includes("/ground/"))) continue;
    const file = placesMapFetch(url);
    s.asked.set(url, file);
    // One that did not come is asked for again.
    file.then((is) => { if (is) arrived(share); else if (s.asked.get(url) === file) s.asked.delete(url); });
  }
}
// The reader is on another screen and the app is at rest: a few seconds after it has opened, what the forest begins on is fetched
// with little urgency, one thing after another, so that a tap on Places finds it here. Once a visit, on a good connection, only
// what this device has not kept already, and no further once the page is hidden or the signal gone.
const PLACES_MAP_AHEAD_MS = 5000;
const PLACES_MAP_AHEAD_TOWNS = 3;
function placesMapAheadAllowed() {
  const s = placesMap3d;
  const { connection } = navigator;
  return !s.ahead && !s.map && !s.loading && !s.failed && !s.still && navigator.onLine !== false && document.visibilityState === "visible"
    && !(connection && (connection.saveData || (connection.effectiveType && connection.effectiveType !== "4g")))
    && state.dataLoaded && placesMapScreen() === "none" && map3dPreferenceOn() && placesMapSupported();
}
// Where the browser does not say how good the connection is (Safari), this visit's downloads do: the largest one over 50 KB that came over the
// network, at 400 KB a second or more.
function placesMapSignalGood() {
  let largest = null;
  for (const entry of performance.getEntriesByType("resource")) if (entry.transferSize > 50000 && entry.responseStart && !(largest && largest.transferSize >= entry.transferSize)) largest = entry;
  return Boolean(largest) && largest.transferSize / Math.max(1, largest.responseEnd - largest.responseStart) >= 400;
}
// Whether the engine may make a town ready before the reader asks for it: its file is up to 330 KB and its picture some MB of memory. Not where
// data is being saved, on a slow connection or on a small device. Where the browser does not say how good the connection is, only if this visit
// has shown it to be good, or the file is on the device already.
async function placesMapSpare(url) {
  const { connection, deviceMemory } = navigator;
  if ((connection && (connection.saveData || (connection.effectiveType && connection.effectiveType !== "4g"))) || deviceMemory < 4) return false;
  if (connection || placesMapSignalGood()) return true;
  try { return Boolean(await caches.match(new URL(url, document.baseURI).href)); } catch { return false; }
}
async function placesMapFetchAhead() {
  const s = placesMap3d;
  if (!placesMapAheadAllowed()) return;
  s.ahead = true;
  const stop = new AbortController();
  const quit = () => { if (document.visibilityState !== "visible" || navigator.onLine === false) stop.abort(); };
  window.addEventListener("offline", quit);
  document.addEventListener("visibilitychange", quit);
  const kept = async (url) => { try { return Boolean(await caches.match(new URL(url, document.baseURI).href)); } catch { return false; } };
  const low = { priority: "low", signal: stop.signal };
  const beingSaved = (url) => typeof offline3dComing === "function" && offline3dComing(url);
  const wide = placesMapStage().clientWidth >= 800;
  const still = placesMapStillLook(prefersReducedMotion() ? "forest" : "land", wide ? "wide" : "phone").src;
  const sure = Boolean(navigator.connection) || placesMapSignalGood();
  // The script and the still picture are found again in the browser's own cache or the service worker's.
  const plain = (url) => fetch(url, low).then((answer) => answer.blob()).then(() => {}, () => {});
  try {
    if (!window.PlacesMap3d && !s.script && !(await kept(placesMapEngine())) && !beingSaved(placesMapEngine())) await (s.coming = plain(placesMapEngine()));
    if (!stop.signal.aborted && !(await kept(still))) await plain(still);
    // The rest waits for the tap where the signal is not known to be good.
    if (!sure) return;
    for (const slug of placesMapTownsInView().slice(0, PLACES_MAP_AHEAD_TOWNS)) if (!stop.signal.aborted) await placesMapStillAhead(slug, "low");
    for (const { url, share } of placesMapFirst()) {
      // One that is being saved for later (js/places-map-offline.js) is not asked for beside that.
      if (stop.signal.aborted || await kept(url) || s.asked.has(url) || beingSaved(url)) continue;
      const file = placesMapFetch(url, low);
      s.asked.set(url, file);
      if (await file) s.here += share;
      else s.asked.delete(url);
    }
  } finally {
    s.coming = null;
    window.removeEventListener("offline", quit);
    document.removeEventListener("visibilitychange", quit);
  }
}
// Not while the reader's finger is down or the map moves, nor before the app's own data is in. It looks once, five seconds on. If
// that was not the time, it looks again only after something that can change the answer: another screen has been drawn, the finger
// is up or the map at rest if that was in the way (placesMapAheadAgain), the page is back in view, or the signal is back.
function placesMapAheadSoon() {
  const s = placesMap3d;
  const { connection } = navigator;
  // What does not change on a page is not asked about twice.
  if (s.looking || s.ahead || s.map || s.failed || s.supported === false || (connection && connection.saveData) || !map3dPreferenceOn()) return;
  s.looking = setTimeout(() => {
    s.looking = 0;
    const passing = !state.dataLoaded || placesMapBusy();
    s.looked = passing ? "" : window.location.href;
    if (!passing) placesMapFetchAhead();
  }, PLACES_MAP_AHEAD_MS);
}
function placesMapAheadAgain() {
  if (placesMap3d.looked !== window.location.href && state.dataLoaded && !placesMapBusy()) placesMapAheadSoon();
}
// The town whose page a link, a row of the list or the still picture of the forest leads to there, or null.
function placesMapLeadsTo(event) {
  const { target } = event;
  if (!target || !target.closest) return null;
  const row = target.closest("[data-forest-town]");
  if (row) return row.dataset.forestTown;
  const link = target.closest("a[href]");
  if (link) return link.origin === window.location.origin ? (/^\/places\/([a-z0-9-]+)\//.exec(link.pathname) || [])[1] || null : null;
  return event.type === "pointerdown" && target.closest(".places-map-still") ? placesMapStillTownAt(event) : null;
}
// The towns in the order in which the list on Places shows them.
function placesMapTownOrder() {
  const rows = [...document.querySelectorAll(".forest-about [data-forest-town]")].map((row) => row.dataset.forestTown);
  return rows.length ? rows : (loadedTowns() || []).map((town) => town.slug);
}
// Its page is about to be opened: its still picture is on its way, and the engine, if it is there, makes the town.
function placesMapAheadTown(slug) {
  const s = placesMap3d;
  if (!slug || !PLACES_MAP_STILLS.town[slug] || s.failed || s.supported === false || !map3dPreferenceOn() || !placesMapSupported()) return;
  const screen = `town:${slug}`;
  s.map?.named(slug);
  if (s.map && s.map.has(screen)) return;
  placesMapStillAhead(slug);
  if (s.map) s.map.prepare(screen).catch(() => {});
}
// The still picture of a town, whole and ready to be shown.
function placesMapStillAhead(slug, priority = "high") {
  const { src } = placesMapStillLook("town", placesMapStage().clientWidth < 800 ? "phone" : "wide", slug);
  const { stills } = placesMap3d;
  if (!stills.has(src)) stills.set(src, Object.assign(new Image(), { alt: "", draggable: false, decoding: "async", fetchPriority: priority, src }));
  return placesMapArrives(stills.get(src)).then(() => {}, () => { stills.delete(src); });
}
const placesMapArrives = (image) => (image.decode ? image.decode() : new Promise((there, not) => Object.assign(image, { onload: there, onerror: not })));
// The towns whose middles the 2D map shows, those nearest to the middle of it first.
function placesMapTownsInView() {
  const { width, height } = els.canvas;
  return (loadedTowns() || []).filter(({ slug }) => PLACES_MAP_STILLS.town[slug]).map(({ slug, bounds: [w, s, e, n] }) => ({ slug, ...worldToScreen(projectLonLat((w + e) / 2, (s + n) / 2)) }))
    .filter(({ x, y }) => x > 0 && x < width && y > 0 && y < height)
    .sort((a, b) => Math.hypot(a.x - width / 2, a.y - height / 2) - Math.hypot(b.x - width / 2, b.y - height / 2)).map(({ slug }) => slug);
}
// The engine asks for a picture: the file of it that is here or on its way, once. Nothing, and it fetches it itself.
function placesMapTake(url) {
  const { asked } = placesMap3d;
  const file = asked.get(url);
  asked.set(url, null);
  return file || null;
}

async function placesMapBuild() {
  const s = placesMap3d;
  try {
    await placesMapLoadScript();
    if ((window.PlacesMap3d.SPEAKS || 1) !== PLACES_MAP_SPEAKS) s.failed = true;
    else if (map3dPreferenceOn() && placesMapScreen() !== "none") {
      placesMapMeasure();
      const map = await window.PlacesMap3d.create(placesMapHost());
      if ((loadedTowns() || []).every((town) => map.slugs.includes(town.slug))) {
        s.map = map;
      } else {
        s.failed = true;
        map.destroy();
      }
    }
  } catch (error) {
    // The 2D map is already there; nothing to tell the reader. A script that did not come is for now, anything else for good.
    if (!error.noScript) s.failed = true;
    else {
      const screen = placesMapScreen();
      s.lost = screen !== "none" ? screen : placesMapStanding() ? (s.still.slug ? `town:${s.still.slug}` : "forest") : null;
      s.screen = s.lost || s.screen;
    }
  }
  s.loading = false;
  if (typeof offline3dSignal === "function") offline3dSignal();
  placesMapWantsLayers();
  if (s.map || s.still) placesMapSync();
  // 3D navigation is waiting for it, and hears of a failure with the next paint.
  else if (typeof nav3d === "object" && nav3d.key) requestDraw();
}

// After a paint and once the page is idle, so the 3D map never holds up what is already on screen.
function placesMapLoad() {
  const s = placesMap3d;
  if (s.loading || s.failed || !placesMapSupported()) return;
  if (placesMapNoEngine()) { placesMapScriptAgain(); return; }
  s.loading = true;
  if (typeof offline3dAside === "function") offline3dAside();
  // A town's page is one Back away from the forest: the picture of that is here by then.
  if (!s.still) Object.assign(new Image(), { fetchPriority: "low", src: placesMapStillLook("forest", placesMapStillBox("forest").kind).src });
  // Under the still picture nothing else is waited for.
  if (s.still) {
    if (!s.still.slug && (!s.waking || s.waking.town)) placesMapWake();
    placesMapAsk();
    placesMapBuild();
    return;
  }
  // On its way at once, and only run then.
  if (!window.PlacesMap3d && !s.script) {
    const early = document.createElement("link");
    Object.assign(early, { rel: "preload", as: "script", href: placesMapEngine() });
    document.head.appendChild(early);
  }
  const idle = window.requestIdleCallback ? (run) => window.requestIdleCallback(run, { timeout: 1000 }) : (run) => setTimeout(run, 200);
  requestAnimationFrame(() => idle(placesMapBuild));
}

// Where the 2D map last painted its pins and clusters, as boxes in CSS pixels.
function placesMapPinBoxes() {
  const dpr = pixelRatio();
  return placesMap3d.painted.map((marker) => {
    const count = marker.items.length;
    const scale = count > 1 ? clusterFaceScale(marker.worldPt) : mapEmojiScale() * aheadPinScale();
    const rects = markerPaintedRects(marker.screenPt.x, marker.screenPt.y, count, dpr, scale);
    const left = Math.min(...rects.map((rect) => rect.left));
    const top = Math.min(...rects.map((rect) => rect.top));
    const width = Math.max(...rects.map((rect) => rect.right)) - left;
    const height = Math.max(...rects.map((rect) => rect.bottom)) - top;
    return { x: left / dpr, y: top / dpr, w: width / dpr, h: height / dpr };
  });
}

// The way back to the whole town restores its ordinary pin policy.
function placesMapClearReveal() {
  if (!placesMap3d.revealed.size) return;
  placesMap3d.revealed.clear();
  requestDraw();
}

// A chosen group counted its monuments too: keep their pointers as the group parts, so every counted place can be picked.
function placesMapRevealGroup(group) {
  const s = placesMap3d;
  if (!s.marks) return;
  for (const item of group.items) s.revealed.add(placeHashKey(item));
  requestDraw();
}

// The pins without those of places whose monument stands on the raised town, except when inspecting a group.
function placesMapPins(markers) {
  const { marks, pinned, stays, revealed } = placesMap3d;
  if (!pinned) placesMap3d.flat = placesMapChoice();
  if (!marks || !marks.size) return (placesMap3d.painted = markers);
  return (placesMap3d.painted = markers.filter((marker) => marker.items.length !== 1 || (stays && marker.items[0].point === stays) || revealed.has(placeHashKey(marker.items[0])) || !placesMapLinks(marker.items[0]).some((link) => marks.has(link))));
}
// The addresses that a place can have on a monument. A tree has none.
function placesMapLinks(item) {
  return [placePagePath(item), item.findSlug && `/find/${item.findSlug}/`, `/nearby#place=${placeHashKey(item)}`];
}

// The town whose row in the list on /places the mouse or the keyboard is on (setTownHover, js/app.js) rises on the 3D map as it does
// under the mouse there. Between two rows it stays up for a moment, so that the next is gone to with nothing coming down between.
const PLACES_MAP_ROW_MS = 140;
const PLACES_MAP_TOUCH_MS = 120;
function placesMapPoint(slug) {
  const s = placesMap3d;
  clearTimeout(s.pointing);
  const to = () => { if (s.map) s.map.point(s.mode === "forest" ? slug : null); };
  if (slug) to();
  else s.pointing = setTimeout(to, PLACES_MAP_ROW_MS);
}

function wirePlacesMap3d() {
  placesMapPanel();
  // Zooming out of the town, by wheel or by two fingers, folds a spread group together again (pinSpreadSync, js/renderer.js).
  const onMap = (event) => placesMapRaised(placesMap3d.mode) && !event.target.closest?.("#inspector");
  document.addEventListener("wheel", (event) => { if (event.deltaY > 0 && onMap(event)) pinSpreadFold(); }, { capture: true, passive: true });
  document.addEventListener("touchstart", (event) => { if (event.touches.length > 1 && onMap(event)) pinSpreadFold(); }, { capture: true, passive: true });
  // A finger or the mouse has gone down on what leads to a town's page, or the keyboard has come to it.
  // A finger may only be scrolling the list: the browser is given a moment to say so (pointercancel). A mouse or a pen starts at once.
  let touched = 0;
  const ahead = (event) => {
    const slug = placesMapLeadsTo(event);
    if (!slug) return;
    clearTimeout(touched);
    if (event.pointerType === "touch" && event.type === "pointerdown") touched = setTimeout(placesMapAheadTown, PLACES_MAP_TOUCH_MS, slug);
    else placesMapAheadTown(slug);
  };
  for (const type of ["pointerdown", "click"]) document.addEventListener(type, ahead, { capture: true, passive: true });
  document.addEventListener("pointercancel", () => {
    clearTimeout(touched);
    placesMap3d.map?.named?.(null);
  }, { capture: true, passive: true });
  document.addEventListener("focusin", ahead);
  // On the way down into the 2D map a finger or a wheel on it is for that map, which is there at once.
  const land = (event) => {
    const s = placesMap3d;
    if (!s.landing || !s.map || (event.target !== els.canvas && event.target !== els.overlayCanvas)) return;
    s.dropAt = -Infinity;
    s.map.land();
  };
  for (const type of ["pointerdown", "wheel"]) document.addEventListener(type, land, { capture: true, passive: true });
  const { fingers } = placesMap3d;
  // A finger may never say that it is up: the app loses them all when it is left, and a first touch means that no other is down.
  document.addEventListener("pointerdown", (event) => { if (event.isPrimary) fingers.clear(); fingers.add(event.pointerId); }, { capture: true, passive: true });
  for (const type of ["blur", "pagehide"]) window.addEventListener(type, () => fingers.clear());
  for (const type of ["pointerup", "pointercancel"]) document.addEventListener(type, (event) => { fingers.delete(event.pointerId); placesMapAheadAgain(); }, { capture: true, passive: true });
  // The panel can change size with no map repaint of its own (a drag, a rotation). The picture follows once it has settled, as
  // the 2D map does; a new screen size is taken at once.
  if (typeof ResizeObserver === "function") {
    const measure = () => { placesMap3d.measuredAt = 0; placesMap3d.behind = undefined; placesMapSchedule(); };
    let settled = 0;
    // What it hides is out of date at once; where the map stands follows once the size has held still.
    new ResizeObserver(() => { moved(); clearTimeout(settled); settled = setTimeout(measure, PLACES_MAP_SETTLED_MS); }).observe(els.inspector);
    new ResizeObserver(measure).observe(placesMapStage());
  }
  // What the panel hides is read again once it changes (placesMapHides).
  const moved = (event) => {
    if (event && event.target !== els.inspector) return;
    placesMap3d.behind = undefined;
    placesMap3d.map?.uncover?.();
  };
  if (typeof MutationObserver === "function") new MutationObserver(() => moved()).observe(els.inspector, { attributes: true, attributeFilter: ["class", "style", "hidden"] });
  for (const type of ["transitionrun", "transitionend", "transitioncancel", "animationstart", "animationend", "animationcancel"]) els.inspector.addEventListener?.(type, moved);
  if (window.ForestFindsTheme) window.ForestFindsTheme.onChange(() => {
    placesMapStillPlace();
    if (placesMap3d.map) placesMap3d.map.resize();
  });
  document.addEventListener("visibilitychange", () => {
    const s = placesMap3d;
    if (document.visibilityState === "visible") {
      s.backAt = performance.now();
      placesMapAheadSoon();
      setTimeout(() => { if (s.map && s.map.covering) placesMapStillGone(); }, PLACES_MAP_BACK_MS);
      return;
    }
    fingers.clear();
    // A phone may take the 3D picture away meanwhile. Under the forest its still picture waits, so there is no gap to come back to;
    // when it is not on the screen at all, its large pictures go now.
    if (s.mode === "forest") placesMapStillUp({ at: true });
    else if (s.map && s.mode === "hidden" && s.map.slim) s.map.slim();
  });
  placesMapAheadSoon();
  // A download that failed for want of signal is worth one more go when it comes back.
  window.addEventListener("online", () => {
    const s = placesMap3d;
    if (s.loading) return;
    placesMapTryAgain();
    if (s.ownMissed && placesMapMine()) s.ownTown = s.ownMissed;
    s.ownMissed = null;
    // The script is asked for again, and the screen that is up waits for it as the first one did.
    if (s.noScript) { s.noScript = false; s.script = null; }
    placesMapSchedule();
    placesMapAheadSoon();
  });
}

// --- The sheet -------------------------------------------------------------------------------------------------------
// On a phone /places/ (Explore) opens with the sheet folded to its title and the section tabs, with the 3D or the flat map.
// The reader can open it, and it stays open while they are there (and under Settings or Search over it). Coming back to
// /places/ from another screen folds it again. A panel beside the map never folds (setInspectorMinimized, js/nav.js).
// True while Places has its own sheet: the app's usual "a new screen opens the sheet" does not apply.
function placesMapHoldsSheet() { return Boolean(placesMap3d.before); }
function placesMapSheetNow() { return { minimized: els.inspector.classList.contains("minimized"), height: state.inspectorHeightPercent }; }
function placesMapSetSheet({ minimized, height }) {
  // The line that shows when folded is the top of what scrolls.
  const scroller = minimized && els.inspector.querySelector(".inspector-scroll");
  if (scroller) scroller.scrollTop = 0;
  setInspectorHeightPercent(height);
  // What the handle says of the height is read with the next frame: here the page would be laid out for that alone, before the new panel is in it.
  setInspectorMinimized(minimized, { reframe: false, valueLater: true });
}
function placesMapOpenSheet() {
  const s = placesMap3d;
  if (s.before) return;
  // The served page is folded from its first paint (js/places-town-still.js); a reader who opened it before the app came keeps it open.
  const root = document.documentElement.classList;
  if (routerBooting && !root.contains("places-folded-boot")) s.sheet = { minimized: false, height: null };
  s.before = placesMapSheetNow();
  els.inspector.classList.add("places-sheet");
  placesMapSetSheet(s.sheet || { minimized: true, height: null });
  root.remove("places-folded-boot");
}
// Asked whenever a screen opens: true on Places itself, whose sheet stays as its reader has it. Settings, Search and the like
// open over Places without closing it, with their own usual sheet.
function placesMapKeepsSheet() {
  if (state.townChoosing && isOverviewScreenActive()) placesMapOpenSheet();
  else placesMapCloseSheet({ toTown: false });
  // From Settings or the like the reader has gone on to another screen: Places starts again folded.
  if (placesMap3d.covered && !state.townChoosing && !placesMapBehind()) Object.assign(placesMap3d, { sheet: null, covered: false });
  return placesMapHoldsSheet();
}
// Leaving Places: every other screen has its own usual panel back.
function placesMapCloseSheet({ toTown }) {
  const s = placesMap3d;
  if (!s.before) return;
  // A screen that only covers Places gives it back as it was.
  s.covered = !toTown && placesMapBehind();
  s.sheet = s.covered ? placesMapSheetNow() : null;
  const { before } = s;
  s.before = null;
  els.inspector.classList.remove("places-sheet");
  placesMapSetSheet(before);
}

// --- Until the forest is there ---------------------------------------------------------------------------------------
// The forest is waking up: what there is to see over the still picture while the 3D one is on its way. If it is not there in a
// moment, clumps of trees come up where the towns are going to, from the south to the north, and sunlight goes over the land.
// If it takes longer than that, a pill says what is happening and how far it is; after some seconds it says that the signal is
// slow, and that the list is there. All of it leaves as the towns begin to spring up. It moves by transform and opacity alone.
const PLACES_MAP_WAKE_MS = { life: 400, words: 700, town: 3000, slow: 8000, off: 240 };
const PLACES_MAP_WAKE_WORDS = { growing: "Growing the forest", slow: "Slow signal, but it's growing. The list of places is ready" };

// `town`: the name of the one that a page of its own is waiting for, over its still picture. There it is the first words alone, and only
// after some seconds: the town is there to look at. Without its picture they come as soon as over the forest.
function placesMapWake(town) {
  const s = placesMap3d;
  placesMapAwake();
  // It is there before its words are, or they would not be read out.
  const [pill, text, bar] = ["map-wait-pill", "map-wait-words", "map-wait-bar"].map((className) => Object.assign(document.createElement("div"), { className }));
  pill.setAttribute("role", "status");
  pill.append(text);
  pill.append(bar);
  placesMapStage().append(pill);
  // Written only when they change, or they are read out again.
  const say = (words) => { if (text.textContent !== words) text.textContent = words; pill.classList.add("is-there"); };
  const { life, words, slow, town: late } = PLACES_MAP_WAKE_MS;
  const bare = () => !(s.still && s.still.there);
  bar.hidden = Boolean(town);
  s.waking = { pill, bar, town, land: null, timers: town ? [setTimeout(() => bare() && say(`Growing ${town}`), words), setTimeout(() => say(`Growing ${town}`), late)] : [
    setTimeout(placesMapWakeLand, life),
    setTimeout(() => say(PLACES_MAP_WAKE_WORDS.growing), words),
    setTimeout(() => say(PLACES_MAP_WAKE_WORDS.slow), slow),
  ] };
  placesMapWakeShare();
  placesMapWakePlace();
}
// Over the still picture of a town: its name.
function placesMapWakeTown(screen) {
  const s = placesMap3d;
  const due = screen.startsWith("town:") && s.mode === "hidden" && !(s.still && !s.still.slug) && !s.failed && !placesMapNoEngine() && screen !== s.lost && !(s.map && s.map.has(screen)) && placesMapSupported();
  const town = due ? loadedTownBySlug(placesMapSlug(screen)) : null;
  const was = s.waking && s.waking.town;
  if (was && (!town || town.name !== was)) placesMapAwake();
  if (town && !s.waking) placesMapWake(town.name);
}
// Clumps of trees where the towns will be, in the order in which those come up, and the light. Over the picture in which the
// towns stand already there is only the light.
function placesMapWakeLand() {
  const { still, waking } = placesMap3d;
  if (!still || still.going || !waking || prefersReducedMotion()) return;
  const land = document.createElement("div");
  land.className = "places-map-waking";
  land.append(Object.assign(document.createElement("div"), { className: "places-map-waking-light" }));
  still.el.firstElementChild.append(land);
  waking.land = land;
  if (still.of !== "land") { land.classList.add("is-there"); return; }
  const { towns } = PLACES_MAP_STILLS.land[still.kind];
  const theme = /-dark\.webp$/.test(still.src) ? "dark" : "light";
  const clumps = Object.assign(new Image(), { src: `${PLACES_MAP_PICTURES}waking/${theme}.webp` });
  waking.clumps = Object.entries(towns).sort(([, a], [, b]) => b[1] - a[1]).map(([slug, [x, y]], i) => {
    const clump = document.createElement("i");
    clump.className = "places-map-clump";
    clump.style.cssText = `left:${x * 100}%;top:${y * 100}%;background-image:url(${clumps.src});background-position-x:${(i % 3) * 50}%`;
    clump.style.setProperty("--nth", i);
    land.append(clump);
    return { clump, slug };
  });
  const there = () => { land.classList.add("is-there"); waking.there = true; };
  clumps.decode ? clumps.decode().then(there, () => {}) : (clumps.onload = there);
}
// The clumps as the towns begin to spring up: they are put over the live map, just as they stand. Each keeps to its place on the
// land while the camera leans down, and goes into the ground as its own town comes up there with its trees. The answer sets that
// going, once the live map has begun; null where no clump stands.
function placesMapWakeOver() {
  const { still, waking } = placesMap3d;
  if (!still || !waking || !waking.there) return null;
  const over = document.createElement("div");
  over.className = "places-map-waking is-sinking";
  const { left, top, width, height } = still.el.firstElementChild.style;
  Object.assign(over.style, { left, top, width, height });
  const { clumps } = waking;
  for (const { clump } of clumps) clump.style.transform = getComputedStyle(clump).transform;
  over.append(...clumps.map(({ clump }) => clump));
  placesMapStage().append(over);
  return () => {
    const { map } = placesMap3d;
    const slugs = clumps.map(({ slug }) => slug);
    const from = map.springs(slugs);
    let left = clumps.length;
    const step = () => {
      const s = placesMap3d;
      if (!left || s.map !== map || s.mode !== "forest") { over.remove(); return; }
      map.springs(slugs).forEach(({ at, up }, i) => {
        const { clump } = clumps[i];
        clump.style.translate = `${at[0] - from[i].at[0]}px ${at[1] - from[i].at[1]}px`;
        if (!up || clump.sinks) return;
        clump.sinks = clump.animate({ scale: ["1", "0"] }, { duration: motionToken("--motion-base", 200), easing: motionToken("--ease-clump-sink", "ease-in"), fill: "forwards" });
        clump.sinks.onfinish = () => { left -= 1; };
      });
      requestAnimationFrame(step);
    };
    step();
  };
}
// Resolves once the forest has begun to come up, or something else is on the screen: what is large and not needed for it can wait
// for that, though not for ever.
function placesMapWoken() {
  const s = placesMap3d;
  if (!s.waking || s.waking.town) return Promise.resolve();
  return new Promise((go) => { s.woken.push(go); setTimeout(go, PLACES_MAP_WAKE_MS.slow); });
}
// How much of what is needed has arrived.
function placesMapWakeShare() {
  const { waking, here } = placesMap3d;
  if (waking) waking.bar.style.setProperty("--share", Math.min(1, 0.06 + here * 0.94).toFixed(3));
}
// Clear of the sheet on a phone.
function placesMapWakePlace() {
  const { waking, foot } = placesMap3d;
  if (waking) waking.pill.style.setProperty("--foot", `${foot}px`);
}
function placesMapAwake() {
  const s = placesMap3d;
  const { waking } = s;
  if (!waking) return;
  s.waking = null;
  waking.timers.forEach(clearTimeout);
  s.woken.splice(0).forEach((go) => go());
  const parts = [waking.pill, waking.land].filter(Boolean);
  for (const el of parts) el.classList.add("is-going");
  setTimeout(() => parts.forEach((el) => el.remove()), prefersReducedMotion() ? 0 : PLACES_MAP_WAKE_MS.off);
}

// --- The still picture -----------------------------------------------------------------------------------------------
// Until the 3D forest can be shown (the first time, after a long while elsewhere, or when the phone has taken it back), a
// picture of it stands where it is going to be, so /places/ is never the 2D towns map on a device that has the 3D one, and
// is there at once. It comes out of what the 2D map was showing as the 3D forest does, a tap on it opens the town, and the
// 3D map fades in over it. A small seed of it is in this file, for the moment until the picture itself has arrived.
// There are two of it. "land" is how the opening begins, flat and seen from straight above, for a reader who is going to see
// that; "forest" is all of it standing, for everybody else.
// A town that is still to be made has one of its own ("town"), raised by itself. It springs up out of where the town lies on the 2D
// map, which goes at once: no town page is that map first on a device that has the 3D one. Its tone alone is there until it has arrived.
const PLACES_MAP_STILL_MS = { up: 760, off: 420, seen: 110, town: 560 };
function placesMapStillMs(of) { return motionToken(`--motion-still-${of}`, PLACES_MAP_STILL_MS[of]); }
// A town's begins at this share of its height, and no smaller or larger than this against the size it comes to.
const PLACES_MAP_STILL_FLAT = 0.3;
const PLACES_MAP_STILL_FROM = [0.2, 1.4];
// The nearest its zoom out begins and its zoom in ends.
const PLACES_MAP_STILL_ZOOM = 7;
// A screen this many times as high as the forest on it sees it from as far off as a tablet does.
const PLACES_MAP_STILL_FAR = 1.5;
// How far from the middle of a town, as a share of the picture's height, a tap is still on it.
const PLACES_MAP_STILL_REACH = 0.13;

// It is there, and not on its way off: nothing under it can be seen.
function placesMapStanding() { return Boolean(placesMap3d.still) && !placesMap3d.still.going; }
// The town that the address is a page of, if that has it raised: not for its walks or trails alone.
function placesMapStillAddress() {
  const slug = typeof placesTownStillAddress === "function" ? placesTownStillAddress(window.location.pathname) : null;
  if (!slug) return null;
  const chosen = typeof filterKeysFromQuery === "function" ? filterKeysFromQuery(window.location.search) : [];
  return chosen.length && chosen.every((key) => PLACES_MAP_FLAT.has(key)) ? null : slug;
}
// What a still picture stands in for on this screen: "forest", a town by its slug, or null. Before the towns have come, and the app has
// opened its first screen, that is known by the address.
function placesMapStillDue(screen) {
  // With no list of towns there is nothing for a picture to give way to.
  if (typeof townsRegistry !== "undefined" && townsRegistry.failed) return null;
  const early = !(state.dataLoaded && loadedTowns());
  const address = early || (typeof routerBooting !== "undefined" && routerBooting) ? placesMapStillAddress() : null;
  // And for a place that is looked at, the picture of its town until that is made.
  const is = screen === "forest" || (early && onTownsPage()) ? "forest" : screen.startsWith("town:") || (screen.startsWith("place:") && !placesMapNavigationOn()) ? placesMapSlug(screen) : address;
  if (!is || (is !== "forest" && !PLACES_MAP_STILLS.town[is])) return null;
  // A picture of the whole forest is not what the Community screen is going to frame: the flat map, with its pins, waits.
  if (is === "forest" && placesMapOwnPlaces().length) return null;
  return !placesMap3d.failed && !placesMapNoEngine() && placesMap3d.lost !== (is === "forest" ? is : `town:${is}`) && map3dPreferenceOn() && placesMapSupported() ? is : null;
}
// The towns are going to spring up when the 3D forest comes: the first time, and not over a picture in which they stand already.
function placesMapOpens() {
  const s = placesMap3d;
  return !s.opened && !(s.still && s.still.of !== "land") && !prefersReducedMotion();
}
function placesMapStill(screen) {
  const s = placesMap3d;
  const is = placesMapStillDue(screen);
  if (!is) { placesMapStillOff(screen); return; }
  if (s.mode !== "hidden") return;
  if (is === "forest") {
    if (!(s.map && (s.map.has("forest") || (placesMapOpens() && s.map.has("opening"))))) placesMapStillUp();
    return;
  }
  // A town that is made rises by itself, if it can come up out of what is there now.
  // A picture of something else gives way to this town's, which hands over to the live one.
  if (placesMapStanding() && s.still.slug === is) placesMapStillFollow();
  else if (placesMapStanding() || !(s.map && s.map.has(`town:${is}`) && (prefersReducedMotion() || placesMapFlat() || s.leanPose))) placesMapStillUp({ town: is });
}

// The share of the clear part of the map that the forest takes across and down, and how far to the right of its middle that is,
// as the engine frames it (`share`, places-map/src/map.js).
function placesMapStillShare({ w, h }, phone, mouse) {
  if (!phone) return [Math.min(0.98, Math.max(0.62, 560 / w)), 0.94, 0];
  if (w >= 560) return [0.62, 0.94, 0];
  if (mouse) return [0.98, 0.97, 0];
  return [Math.min(0.87, Math.max(0.4, 2.61 - 666 / w)), Math.min(0.88, Math.max(320 / h, 1 - 144 / h)), h > w * 1.5 ? 0.03 : 0.015];
}
function placesMapStillArea(screen) {
  const s = placesMap3d;
  s.size = "";
  placesMapMeasure(screen);
  const stage = placesMapStage().getBoundingClientRect();
  const { insets } = s;
  return { stage, area: { x: insets.left + 8, y: insets.top + 8, w: Math.max(80, stage.width - insets.left - insets.right - 16), h: Math.max(80, stage.height - insets.top - insets.bottom - 16) } };
}
// A town by itself, where the live one is going to be (js/places-town-still.js).
function placesMapStillTownBox(slug) {
  const { stage, area } = placesMapStillArea();
  return { of: "town", ...placesTownStillBox(slug, stage, area) };
}
function placesMapStillBox(of) {
  // The forest, and the flat land before it opens, are both placed for the forest.
  const { stage, area } = placesMapStillArea("forest");
  const phone = stage.width < 800;
  const mouse = window.matchMedia("(hover: hover) and (pointer: fine)").matches;
  const share = placesMapStillShare(area, phone, mouse);
  // How large a picture is drawn here for its land, or for all that stands on it, to fit; and how far down its middle is.
  const scale = ({ size, boxes, end }) => {
    const [x0, y0, x1, y1] = boxes[mouse ? 1 : 0].map((v, i) => v * size[i % 2]);
    // Where it is wide, or a phone's clear part is short, the live forest rests higher: London has its room under the end of the
    // Central line, `end` on the picture (`forestView`, places-map/src/map.js).
    const wide = area.w >= 560 || !phone;
    const under = !end ? 0 : wide ? 16 + Math.min(125, Math.max(83, area.h * 0.13)) : !mouse && area.w >= 330 && area.h >= 420 && area.h < 640 ? 20 : 0;
    const down = wide || area.h <= 464 ? share[1] : Math.min(0.94, share[1] + under / area.h);
    const foot = under ? end[1] * size[1] : y1;
    const k = Math.min((area.w * share[0]) / (x1 - x0), (area.h * down) / (y1 - y0), (area.h * down - under) / (foot - y0));
    return { k, down: (y0 * k + Math.max(y1 * k, foot * k + under)) / 2, x0, y0, x1, y1 };
  };
  const fit = (kind) => {
    const { size } = PLACES_MAP_STILLS[of][kind];
    const { k: own, down: middle, x0, y0, x1, y1 } = scale(PLACES_MAP_STILLS[of][kind]);
    // The opening's flat land is never seen from nearer than the forest rests (`above`, places-map/src/map.js). A wider screen's
    // two pictures are drawn at the one scale, so there the forest's holds the land's back. A phone's land is narrower than that.
    const k = of === "land" && !phone ? Math.min(own, scale(PLACES_MAP_STILLS.forest[kind]).k) : own;
    return { of, kind, x: area.x + area.w * (0.5 + share[2]) - ((x0 + x1) / 2) * k, y: area.y + area.h / 2 - middle * (k / own), w: size[0] * k, h: size[1] * k, middle: [(x0 + x1) / 2 / size[0], (y0 + y1) / 2 / size[1]], land: (y1 - y0) * k };
  };
  if (phone) return fit("phone");
  // The less of the screen's height it has, the further off it is seen from, as above a tablet's panel.
  const wide = fit("wide");
  return stage.height / wide.land > PLACES_MAP_STILL_FAR ? fit("tall") : wide;
}
function placesMapStillLook(of, kind, slug = null) {
  const theme = window.ForestFindsTheme && window.ForestFindsTheme.resolved() === "dark" ? "dark" : "light";
  if (slug) return { tone: PLACES_MAP_STILLS.town[slug][kind][theme === "dark" ? 8 : 7], src: placesTownStillSrc(slug, kind) };
  return { ...PLACES_MAP_STILLS[of][kind][theme], src: `./data/places-map/still/${of}-${kind}-${theme}.webp` };
}
// Puts it where the 3D forest is going to be, in the reader's theme.
function placesMapStillPlace() {
  const { still } = placesMap3d;
  if (!still) return;
  const box = still.slug ? placesMapStillTownBox(still.slug) : placesMapStillBox(still.of);
  const { src, tone, seed } = placesMapStillLook(box.of, box.kind, still.slug);
  const picture = still.el.firstElementChild;
  if (still.src !== src) {
    still.src = src;
    still.el.style.backgroundColor = tone;
    if (seed) picture.style.backgroundImage = `url(${seed})`;
    const { stills } = placesMap3d;
    const sharp = stills.get(src) || Object.assign(new Image(), { alt: "", draggable: false, decoding: "async", fetchPriority: "high" });
    stills.delete(src);
    if (!still.slug) sharp.onload = () => sharp.classList.add("is-there");
    if (!sharp.src) sharp.src = src;
    picture.replaceChildren(sharp, ...[...picture.children].filter((el) => el !== still.sharp));
    still.sharp = sharp;
  }
  Object.assign(still, box, { framedSize: placesMap3d.size });
  for (const [side, value] of [["left", box.x], ["top", box.y], ["width", box.w], ["height", box.h]]) picture.style[side] = `${value}px`;
  placesMapWakePlace();
}
const placesMapStillTown = (still, slug) => {
  const at = still.slug ? null : PLACES_MAP_STILLS[still.of][still.kind].towns[slug];
  return at ? { x: still.x + at[0] * still.w, y: still.y + at[1] * still.h } : null;
};
// What the 2D map is showing: a town, or something somewhere in one.
function placesMapHere() { return { slug: state.selected ? null : state.townSlug, detail: placesMapDetail() }; }
// The zoom that lays it over what the 2D map shows now, about the town that is there. Null where that is not a view of a town
// or of something in one, or not one it can be laid over.
function placesMapStillOver({ slug, detail }) {
  const { still } = placesMap3d;
  if (prefersReducedMotion() || !placesMapFlat()) return null;
  const dpr = pixelRatio();
  const clear = { x: still.x + still.w * still.middle[0], y: still.y + still.h * still.middle[1] };
  const under = () => { const at = unprojectPoint(screenToWorld(clear.x * dpr, clear.y * dpr)); return townForPoint(loadedTowns(), at.longitude, at.latitude); };
  const town = slug ? loadedTownBySlug(slug) : detail && under();
  const to = town && placesMapStillTown(still, town.slug);
  if (!to) return null;
  const middle = ({ bounds: [w, s, e, n] }) => { const p = worldToScreen(projectLonLat((w + e) / 2, (s + n) / 2)); return { x: p.x / dpr, y: p.y / dpr }; };
  const here = middle(town);
  // How much larger the land is on the 2D map: from this town to the furthest of the others.
  const far = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const spans = loadedTowns().filter((other) => placesMapStillTown(still, other.slug)).map((other) => [far(placesMapStillTown(still, other.slug), to), far(middle(other), here)]);
  const [there, now] = spans.reduce((a, b) => (b[0] > a[0] ? b : a));
  const zoom = clamp(now / there, 1, PLACES_MAP_STILL_ZOOM);
  // Any nearer than that, and it is only the middle of the screen that is looked at.
  const near = now / there > PLACES_MAP_STILL_ZOOM ? clear : here;
  return { zoom, dx: near.x - to.x, dy: near.y - to.y, origin: `${to.x - still.x}px ${to.y - still.y}px` };
}
const placesMapStillAt = ({ zoom, dx, dy }) => `translate(${dx}px, ${dy}px) scale(${zoom})`;

// Where a town lies on what is there now, on the map or on the still picture of the forest, and how large against its own still picture.
// Null where nothing has been there yet, or it is not a view that a town can come up out of.
function placesMapStillFrom(still, was) {
  const { x, y, w, h } = still.area;
  const near = (from) => ({ x: clamp(from.x, x - w / 4, x + w * 1.25), y: clamp(from.y, y - h / 4, y + h * 1.25), zoom: clamp(from.zoom, ...PLACES_MAP_STILL_FROM) });
  if (was) { const at = placesMapStillTown(was, still.slug); return at && near({ ...at, zoom: 0 }); }
  const town = placesMap3d.seen && placesMapFlat() ? loadedTownBySlug(still.slug) : null;
  if (!town) return null;
  const [west, south, east, north] = town.bounds;
  const dpr = pixelRatio();
  const [a, b] = [[west, north], [east, south]].map((at) => worldToScreen(projectLonLat(...at)));
  return near({ x: (a.x + b.x) / 2 / dpr, y: (a.y + b.y) / 2 / dpr, zoom: (b.x - a.x) / dpr / (still.land[2] - still.land[0]) });
}
// The foot of a town's picture that it springs up from: a little below the middle of its land.
const placesMapStillFoot = ({ land: [x0, y0, x1, y1] }) => ({ x: (x0 + x1) / 2, y: y0 + (y1 - y0) * 0.62 });
// How it lies on its way: `size` and `height` are 1 at the end, and `way` how much of the way there is left.
function placesMapStillLies(still, from, { size, height, way }) {
  const foot = placesMapStillFoot(still);
  return `translate(${from ? (from.x - still.x - foot.x) * way : 0}px, ${from ? (from.y - still.y - foot.y) * way : 0}px) scale(${size}, ${size * height})`;
}
// A spring that has come to rest at 1: past it once by `over`, and back.
const placesMapSpring = (t, over) => (t >= 1 ? 1 : 1 - Math.exp(Math.log(over) * t * 2.3) * Math.cos(Math.PI * t * 2.3));
// It springs up once it has arrived, but stands where the visit began at its town. With nothing there before it, in its place.
function placesMapStillRise(still, was) {
  const picture = still.el.firstElementChild;
  const from = prefersReducedMotion() ? null : placesMapStillFrom(still, was);
  const foot = placesMapStillFoot(still);
  picture.style.transformOrigin = `${foot.x}px ${foot.y}px`;
  const rise = () => {
    const s = placesMap3d;
    if (s.still !== still || still.going || s.mode !== "hidden") return;
    still.there = true;
    still.el.classList.add("is-up");
    // From when it is at rest it goes with the panel.
    const moves = !still.stands && !prefersReducedMotion();
    still.up = performance.now() + (moves ? placesMapStillMs("town") : 0);
    if (!moves) return;
    const steps = 28;
    const zoom = from ? from.zoom : 0.86;
    picture.animate(Array.from({ length: steps + 1 }, (_, i) => {
      const t = i / steps;
      const size = zoom + (1 - zoom) * placesMapSpring(t, 0.06);
      const height = PLACES_MAP_STILL_FLAT + (1 - PLACES_MAP_STILL_FLAT) * placesMapSpring(t, 0.2);
      return { transform: placesMapStillLies(still, from, { size, height, way: 1 - placesMapSpring(t, 0.04) }), opacity: Math.min(1, i / 4) };
    }), { duration: placesMapStillMs("town") });
  };
  const { sharp } = still;
  if (sharp.complete && sharp.naturalWidth) rise();
  else placesMapArrives(sharp).then(rise, () => {});
}
// One that the page had up before the app was there (js/places-town-still.js) stands already: nothing of it moves.
function placesMapStillTake(up) {
  const s = placesMap3d;
  s.still = { ...up, going: false, of: "town", there: true, up: performance.now() };
  const foot = placesMapStillFoot(s.still);
  s.still.el.firstElementChild.style.transformOrigin = `${foot.x}px ${foot.y}px`;
  placesMapAsk();
}
// The panel has changed size: the picture goes where the live town is going to be now.
function placesMapStillFollow() {
  const { still } = placesMap3d;
  if (!still.up || performance.now() < still.up) return;
  placesMapMeasure();
  // Layout is shared by the map, panel and still. Another caller can already have consumed
  // the size change; compare the picture's own last framing with the latest measured size.
  if (still.framedSize === placesMap3d.size) return;
  const { x, y, w } = still;
  placesMapStillPlace();
  if (prefersReducedMotion() || Math.hypot(x - still.x, y - still.y, w - still.w) < 1) return;
  const foot = placesMapStillFoot(still);
  const picture = still.el.firstElementChild;
  picture.style.transformOrigin = "0 0";
  picture.animate([{ transform: `translate(${x - still.x}px, ${y - still.y}px) scale(${w / still.w})` }, { transform: "none" }], { duration: motionToken("--motion-base", 200), easing: motionToken("--ease-still-shift", "ease-out") })
    .onfinish = () => { picture.style.transformOrigin = `${foot.x}px ${foot.y}px`; };
}
// `at`: with no move, where the 3D forest is or has just been. `town`: of that town, not of the forest.
function placesMapStillUp({ at = false, town = null } = {}) {
  const s = placesMap3d;
  // One of something else that is there stays under this one until this has covered it.
  const was = placesMapStanding() ? s.still : null;
  if (was && was.slug === town) return;
  if (s.failed || placesMapNoEngine() || !map3dPreferenceOn() || !placesMapSupported()) return;
  if (!town && placesMapOwnPlaces().length) return;
  if (was) placesMapAwake();
  else if (s.still) placesMapStillGone();
  const el = document.createElement("div");
  el.className = town ? "places-map-still" : "places-map-still is-forest";
  el.setAttribute("aria-hidden", "true");
  el.append(Object.assign(document.createElement("div"), { className: "places-map-still-picture" }));
  el.addEventListener("click", placesMapStillTap);
  // After a town or a place it is a way back, not the start of a visit, so there is no opening to follow.
  if (s.came && (s.came.slug || s.came.detail)) s.opened = true;
  s.still = { el, going: false, src: "", slug: town, of: town ? "town" : !at && placesMapOpens() ? "land" : "forest", up: 0, stands: Boolean(town) && town === s.standsFor };
  s.standsFor = null;
  if (was) was.el.after(el);
  else placesMapStage().prepend(el);
  placesMapStillPlace();
  placesMapAsk();
  // Under the live forest it only waits for the page to come back.
  if (s.mode !== "forest" && !town) placesMapWake();
  placesMapMark(s.mode === "forest" ? "forest" : "hidden");
  const covers = () => was && was.el.remove();
  if (at || prefersReducedMotion() || !(was || (state.dataLoaded && els.canvas.width))) covers();
  else el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: placesMapStillMs("seen") }).onfinish = covers;
  if (town) { placesMapStillRise(s.still, was); return; }
  if (at || prefersReducedMotion()) return;
  const from = s.came && state.dataLoaded && loadedTowns() ? placesMapStillOver(s.came) : null;
  if (!from) return;
  const picture = el.firstElementChild;
  picture.style.transformOrigin = from.origin;
  const end = placesMapStillAt({ zoom: 1, dx: 0, dy: 0 });
  picture.animate([
    { transform: placesMapStillAt(from), easing: motionToken("--ease-still-up", "cubic-bezier(0.22, 0.8, 0.3, 1)") },
    { transform: placesMapStillAt({ zoom: 0.975, dx: 0, dy: 0 }), offset: 0.72, easing: motionToken("--ease-still-settle", "ease-in-out") },
    { transform: end },
  ], { duration: placesMapStillMs("up") });
}

// Another screen: it goes in on the town that was chosen, or only fades, over the 2D map as it is there.
function placesMapStillOff(screen) {
  const s = placesMap3d;
  const { still } = s;
  if (!still || still.going) return;
  placesMapAwake();
  // Under the 3D map there is nothing of it to see.
  if (s.mode !== "hidden" && s.map && s.map.covering) { placesMapStillGone(); return; }
  still.going = true;
  placesMapPaint();
  if (s.mode === "hidden") placesMapMark("hidden");
  const picture = still.el.firstElementChild;
  // A town's goes down flat into its place on that map.
  if (still.slug && !prefersReducedMotion()) {
    const from = placesMapStillFrom(still);
    if (from) picture.animate([{}, { transform: placesMapStillLies(still, from, { size: from.zoom, height: PLACES_MAP_STILL_FLAT, way: 1 }) }], { duration: placesMapStillMs("off"), easing: motionToken("--ease-still-off", "cubic-bezier(0.5, 0, 0.2, 1)"), fill: "forwards" });
  }
  const into = !s.failed && screen !== "forest" && !still.slug ? placesMapStillOver(placesMapHere()) : null;
  if (into) {
    picture.style.transformOrigin = into.origin;
    picture.animate([{ transform: placesMapStillAt({ zoom: 1, dx: 0, dy: 0 }) }, { transform: placesMapStillAt(into) }], { duration: placesMapStillMs("off"), easing: motionToken("--ease-still-off", "cubic-bezier(0.5, 0, 0.2, 1)"), fill: "forwards" });
  }
  const fade = still.el.animate([{ opacity: 1 }, { opacity: 1, offset: into ? 0.35 : still.slug ? 0.15 : 0 }, { opacity: 0 }], { duration: prefersReducedMotion() ? 0 : placesMapStillMs("off"), fill: "forwards" });
  fade.onfinish = () => { if (s.still === still) placesMapStillGone(); };
  requestDraw();
}
// The 3D map is coming in over it: it stays until that is all there.
function placesMapStillUnder() {
  const { still } = placesMap3d;
  if (!still) return;
  const wait = () => {
    const s = placesMap3d;
    if (s.still !== still || still.going) return;
    if (s.map && placesMapRaised(s.mode) && s.map.covering) placesMapStillGone();
    else requestAnimationFrame(wait);
  };
  wait();
}
// One that waits under a live map that covers it must never hold up a move.
function placesMapStillCovered() {
  const s = placesMap3d;
  if (placesMapStanding() && s.map && s.mode !== "hidden" && s.map.covering) placesMapStillGone();
}
function placesMapStillGone() {
  const s = placesMap3d;
  if (!s.still) return;
  placesMapAwake();
  s.still.el.remove();
  s.still = null;
  if (s.mode === "hidden") placesMapMark("hidden");
  else placesMapCards();
  placesMapSchedule();
}
function placesMapStillTap(event) {
  const town = placesMapStillTownAt(event);
  if (town) placesMapOpenTown(town);
}
// The town that is there on the still picture of the forest, or null.
function placesMapStillTownAt(event) {
  const { still } = placesMap3d;
  if (!placesMapStanding() || still.slug || !state.dataLoaded || !loadedTowns() || placesMapMine()) return null;
  const box = placesMapStage().getBoundingClientRect();
  const from = (slug) => { const at = placesMapStillTown(still, slug); return Math.hypot(at.x + box.left - event.clientX, at.y + box.top - event.clientY); };
  const [nearest] = Object.keys(PLACES_MAP_STILLS[still.of][still.kind].towns).filter((slug) => loadedTownBySlug(slug)).sort((a, b) => from(a) - from(b));
  return nearest && from(nearest) < still.h * PLACES_MAP_STILL_REACH ? nearest : null;
}

// stills:start (written by scripts/render-places-map-stills.js; do not edit)
const PLACES_MAP_STILLS = {
  forest: {
    phone: {
      size: [780,1040], boxes: [[0.2728,0.1836,0.7628,0.7364],[0.2728,0.1509,0.7628,0.7364]], end: [0.5373,0.7358],
      towns: {"loughton":[0.5875,0.3657],"epping":[0.67,0.2233],"buckhurst-hill":[0.5632,0.4556],"theydon-bois":[0.6634,0.3042],"chingford":[0.4522,0.4991],"woodford":[0.5536,0.5296],"wanstead":[0.6463,0.6382],"leytonstone":[0.5456,0.6724],"walthamstow":[0.4233,0.6173],"leyton":[0.4639,0.7002],"waltham-abbey":[0.3969,0.2635],"high-beach":[0.4761,0.3287]},
      light: {"tone":"#dfe8d5","seed":"data:image/webp;base64,UklGRsAAAABXRUJQVlA4ILQAAAAwBgCdASokADAAPtFWo0woJKMiNVK4AQAaCWMAwCg1EOskxi/9Q2lNhUsVzHvdSS5ujWbf8G3uhZJYAP70ypN5uM65tXJkK6YrJIZmgib6jr5BZUBmZFx9+UF9dzGhl+lmMv+H/GEhIDfRvTEZGeo6410HpIiYeEQ0PupUyRYQQbipKxuSWkScTcIvJncFBUkGqlIvXIo3Ms5JU9cnTuq7y8XH2SkXANv20k5tI356QhE0AAA="},
      dark: {"tone":"#2c3741","seed":"data:image/webp;base64,UklGRooAAABXRUJQVlA4IH4AAAAwBACdASokADAAPtFapk4oJSOiJytpABoJZQDKeBNZdj+8S8ZkqzAhxsAA/u4fhTwYy3sxSjpCXr1/oswza8VTYUQfSH3c8BGTSPOYpUHYNkCOdnFZC20SCGv+aOpUvF1GBkwesETL9/DWJeXOGi47U/KAiQ5a+VCwbjkQAAA="},
    },
    wide: {
      size: [1240,860], boxes: [[0.3286,0.0944,0.6714,0.8149],[0.3286,0.0402,0.6714,0.8149]], end: [0.5112,0.814],
      towns: {"loughton":[0.5479,0.3248],"epping":[0.6048,0.1509],"buckhurst-hill":[0.5306,0.4385],"theydon-bois":[0.6011,0.2487],"chingford":[0.4501,0.4947],"woodford":[0.5236,0.5344],"wanstead":[0.5923,0.6794],"leytonstone":[0.5176,0.7261],"walthamstow":[0.4273,0.6511],"leyton":[0.4564,0.7645],"waltham-abbey":[0.4142,0.1992],"high-beach":[0.469,0.2789]},
      light: {"tone":"#dee7d4","seed":"data:image/webp;base64,UklGRogAAABXRUJQVlA4IHwAAADQBACdASokABkAPs1Wo0unpKMhtVQIAPAZiWMAw6w5X73oTpE9bCj0hmJ77x2jcAD+9NE2FV5OsIzvHX4cV2plV5pBIBrucRUmXtVcZYJX/b81JnlOjjSmU51Eiw1RoPNsmXHJcI8Ao76OcSKF16WpmnOfZWDlkOIeTaAA"},
      dark: {"tone":"#2a363f","seed":"data:image/webp;base64,UklGRmQAAABXRUJQVlA4IFgAAAAwBQCdASokABkAPsVSn0unpSKhtVv4APAYiWUAy+AhYYJYG22g/cVndxVPBMAAQpsFhAD+7o9w5aU635FBQ4TczrARJPU1cFz2fKuPN1sU0kOyIbKhQAAA"},
    },
    tall: {
      size: [768,897], boxes: [[0.2437,0.1305,0.7563,0.7501],[0.2437,0.0854,0.7563,0.7501]], end: [0.5178,0.7494],
      towns: {"loughton":[0.5725,0.3371],"epping":[0.6596,0.1788],"buckhurst-hill":[0.5465,0.4371],"theydon-bois":[0.6523,0.2686],"chingford":[0.4299,0.4856],"woodford":[0.536,0.5195],"wanstead":[0.6328,0.6405],"leytonstone":[0.5269,0.6787],"walthamstow":[0.3989,0.6172],"leyton":[0.4411,0.7097],"waltham-abbey":[0.3734,0.2235],"high-beach":[0.4559,0.2959]},
      light: {"tone":"#dfe7d3","seed":"data:image/webp;base64,UklGRrwAAABXRUJQVlA4ILAAAAAQBgCdASokACoAPtFapUwoJSeiLjgLMQAaCWMAxcgupBO2UyyoUNaK2wdtNI2JFJm/lAOXsTHhJAAA/vNrGhn0HhT0HbVTN9R+x8QNdC81ImqYMLHdfUX4UJIyI1vBz02dIhb35aAj4j4y9evyM2PArD+Dnn1rikVoqQcb1ne4XbVjBKgCTQrua0hzv3E8Ta81u9KhSqOSVqkiz1JjrTgoK6f4yAHyFvVhCnzBgsAAAA=="},
      dark: {"tone":"#2f3b46","seed":"data:image/webp;base64,UklGRn4AAABXRUJQVlA4IHIAAADQBACdASokACoAPtFeqVAoJKOmqrVYAQAaCWUAz9wJRpYz4mwVtpUkqJabhsBvQAD+7WdoXyMpKgpNYbz/c55goBp6DAs5c5Uh8QZViDpT6Jk7JGGiNQiINOwQqy9zqA7GHHzkz4dlQhRm7seNkUFAAAA="},
    },
  },
  land: {
    phone: {
      size: [780,1040], boxes: [[0.26,0.1917,0.7755,0.7283],[0.26,0.1917,0.7755,0.7283]],
      towns: {"loughton":[0.5808,0.4077],"epping":[0.7134,0.2777],"buckhurst-hill":[0.5242,0.4894],"theydon-bois":[0.6696,0.3605],"chingford":[0.4212,0.5098],"woodford":[0.4878,0.5555],"wanstead":[0.5165,0.6663],"leytonstone":[0.4293,0.6776],"walthamstow":[0.3575,0.6099],"leyton":[0.3597,0.6867],"waltham-abbey":[0.4682,0.2676],"high-beach":[0.5063,0.35]},
      light: {"tone":"#dfe8d6","seed":"data:image/webp;base64,UklGRpwAAABXRUJQVlA4IJAAAADQBQCdASokADAAPtFYo0uoJSMhtVK4AQAaCWMAyng1EBne9ZaJHdEJ0NgSaU514AOUpdpDaf0IAP7zbLOaPX5pCVSAwn5xnEvPsy5BvQu90WOh9WdJEsHkXrCQBj07FSNaFBAXvL+TMS0JIlBgZtGiVRra6Mx/m8EYBpmV1zXgE4BzBBxm2CsAvBdnpiUwAAA="},
      dark: {"tone":"#29333c","seed":"data:image/webp;base64,UklGRngAAABXRUJQVlA4IGwAAACQBACdASokADAAPtFUn0yoMaKiMdZqAjAaCWcAADO3d/4JkUZADK+H9MBz6UAA/u5XimzLdGWFFJuemMXxTySpkloPV6xnRYnAspVOksqUaKTcdYewz20BIERPo9+tPz/d8wrqBt/BMZQcAAA="},
    },
    wide: {
      size: [1240,860], boxes: [[0.2712,0.0421,0.7288,0.9579],[0.2712,0.0421,0.7288,0.9579]],
      towns: {"loughton":[0.5559,0.4108],"epping":[0.6736,0.1889],"buckhurst-hill":[0.5057,0.5502],"theydon-bois":[0.6348,0.3301],"chingford":[0.4142,0.585],"woodford":[0.4734,0.6631],"wanstead":[0.4989,0.8521],"leytonstone":[0.4214,0.8714],"walthamstow":[0.3577,0.7557],"leyton":[0.3597,0.887],"waltham-abbey":[0.4559,0.1716],"high-beach":[0.4898,0.3122]},
      light: {"tone":"#dee7d2","seed":"data:image/webp;base64,UklGRo4AAABXRUJQVlA4IIIAAABQBQCdASokABkAPtFUpEwoJKOiNVQIAQAaCWMAzncsAt4WSDdejY6PIC38VL6bY5o5vAAA/vTXoeXTNIGAIWMQaIlEhXOHnyQdbPfAX9P6SjWTJfG/2FejobSCRIpGgU8hZq5vcx0qUFImoinqvY9Luilp61gt/50ffIY3O5SvgAAA"},
      dark: {"tone":"#2f3b46","seed":"data:image/webp;base64,UklGRmgAAABXRUJQVlA4IFwAAADwAwCdASokABkAPtFco0woJSMiKqwBABoJZQDKtBvk5h9KY8TvXbkgAP7tIbwBMFZsTe04TeIk8QNxonzCRB5mjJUUxtQVWYI4vHZG1h9Wli2su7sfydDQ+AgAAA=="},
    },
    tall: {
      size: [768,897], boxes: [[0.1891,0.1305,0.8109,0.8695],[0.1891,0.1305,0.8109,0.8695]],
      towns: {"loughton":[0.576,0.428],"epping":[0.7359,0.249],"buckhurst-hill":[0.5078,0.5405],"theydon-bois":[0.6831,0.3629],"chingford":[0.3835,0.5686],"woodford":[0.4638,0.6316],"wanstead":[0.4985,0.7841],"leytonstone":[0.3933,0.7997],"walthamstow":[0.3067,0.7064],"leyton":[0.3094,0.8123],"waltham-abbey":[0.4401,0.235],"high-beach":[0.4862,0.3485]},
      light: {"tone":"#dfe7d1","seed":"data:image/webp;base64,UklGRrgAAABXRUJQVlA4IKwAAABwBgCdASokACoAPslYokunpaMhtVVYAPAZCWMAyFw9iAdPRx4J2C1aBhflqw9z0nUkZDKAznBlFlHVQAAA/vNqesSe4WBFyLwMQJvTtFtfsLulFv/aHUaJcKCWno3YIkPuo7uuosOvdFkyrb9oRL4B6INThnx8kErOwJjiCrsC59jW/XhzRGcrxYmAwQU2TGI2V6DZOoCiJe3ir0tnrTfXGVCg3hWZNN4ZIwAA"},
      dark: {"tone":"#323e4a","seed":"data:image/webp;base64,UklGRn4AAABXRUJQVlA4IHIAAACQBACdASokACoAPtFapk2oJKOiKrqqqQAaCWUAADLC9f0n/IGbFQMDYwDFpoAA/u0gYA1OYXqP8mJvPWmD4Jxu7/oshM9xt3XEf0AICjrFW85wWYNvf5qUvFrJU06QChaAeUJyM6f1jkPuOBDedqa7gAA="},
    },
  },
  // The towns' are in js/places-town-still.js, which has one of them up before the rest of the app is there.
  // Without that file the app starts all the same, with no picture of a town to show while it loads.
  town: typeof PLACES_TOWN_STILLS === "undefined" ? {} : PLACES_TOWN_STILLS,
};
// stills:end

// The homepage had its own 3D forest up when the reader chose Places or a town there: there is nothing to find out about this device first.
try {
  if (sessionStorage.getItem("ff-from-forest") !== null) {
    sessionStorage.removeItem("ff-from-forest");
    sessionStorage.removeItem("ff-from-forest-still");
    if (typeof placesMapAffordable === "function" && placesMapAffordable()) placesMap3d.supported = true;
  }
} catch { /* no storage: it is found out */ }
// A visit that begins at a town's page: the still picture of that town, which may have been up since the first paint.
if (typeof document !== "undefined" && typeof onTownsPage === "function" && document.getElementById("placesMapStage")) {
  const slug = placesMapStillAddress();
  const wanted = slug && map3dPreferenceOn() && placesMapSupported();
  const up = typeof placesTownStillTake === "function" ? placesTownStillTake() : null;
  if (wanted || (onTownsPage() && map3dPreferenceOn() && placesMapSupported())) placesMapCardsWait();
  if (up && wanted) placesMapStillTake(up);
  else if (up) { up.el.remove(); placesMapStage().dataset.mode = "hidden"; }
  else if (wanted) {
    // Where the app is here before the head's script has put it up, the one that the app puts up stands too.
    placesMap3d.standsFor = slug;
    placesMapStillAhead(slug);
  }
}
// A visit that begins at Places: what the forest begins on is on its way before the rest of the app is, its still picture first. On
// a phone there is only one that it can be.
if (typeof document !== "undefined" && typeof fetch === "function" && typeof onTownsPage === "function" && document.getElementById("placesMapStage") && onTownsPage() && map3dPreferenceOn() && placesMapSupported()) {
  const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (placesMapStage().clientWidth < 800) Object.assign(new Image(), { fetchPriority: "high", src: placesMapStillLook(calm ? "forest" : "land", "phone").src });
  placesMapAsk();
}
