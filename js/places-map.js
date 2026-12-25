// Epping Forest Finds — the 3D Places map: whether to use it, and when it shows. The engine (js/places-map-3d.js, global
// PlacesMap3d) is loaded only when /places/ or a town page is showing; until then, and wherever it cannot run, the 2D map
// is the map (spec/spec-data-rendering.md, "3D Places map").
//
// A classic script loaded before js/app.js (see app.html). It runs no code at load time beyond remembering its own tag
// and its state; the app's hooks call in once boot() has begun. The screen is read from the app's state after each draw,
// so every way of arriving or leaving settles the same way:
//   forest          /places/ (state.townChoosing)
//   town:<slug>     a town's About page: that town raised by itself, in 3D
//   near:<slug>     its Nearby tab with Everything showing: the live 2D map, with the town's buildings, trees and cows
//                   standing small over it (the "companion")
//   none            anything else: the 2D map alone. From a raised town the engine falls into it ("falling"), if what has
//                   opened is a view of the map; otherwise it fades off
// On a phone /places/ is the whole screen: its sheet rests at its peek (the "sheet" part at the end).

const PLACES_MAP_SCRIPT = typeof document !== "undefined" && document.currentScript ? document.currentScript.getAttribute("src") : "js/places-map.js";
// How long the person is away from Places and the town pages before the GPU memory is given back.
const PLACES_MAP_RELEASE_MS = 60000;
// How soon after the page is back in view a lost graphics context still counts as lost while it was away.
const PLACES_MAP_BACK_MS = 5000;
// The panel has been scrolled, not only nudged.
const PLACES_MAP_SCROLLED_PX = 8;
// How long the panel's size has held still when it is measured.
const PLACES_MAP_SETTLED_MS = 80;
// How soon a town page asks again whether its map has come to rest.
const PLACES_MAP_RETRY_MS = 200;
const PLACES_MAP_SOFTWARE_RENDERER = /swiftshader|llvmpipe|software|basic render/i;

const placesMap3d = {
  map: null, loading: false, failed: false, supported: null, scheduled: false,
  // "hidden", "falling", or the screen it is showing.
  mode: "hidden",
  // `leaving`: the move from a town back to the forest is under way. `under`: the camera of the 2D map's last paint.
  opened: false, move: 0, leaving: false, forced: false, under: "",
  // The click that is about to change the screen: the engine's move follows once the app has changed it.
  tap: null,
  // The screen the last sync saw, and whether the reader has used its map or panel since it came: a town page that opened on
  // the 2D map only turns into the 3D town while they have not.
  screen: "", touched: false, retry: 0,
  // Places' own sheet on a phone: `before` is what it was when Places opened, `sheet` how Places had it when a town was opened.
  before: null, sheet: null,
  // The graphics context was lost, and whether the one more try has been made; when the page last came back into view.
  lost: false, retried: false, backAt: -Infinity,
  release: 0, size: "", measuredAt: 0, insets: { left: 0, top: 0, right: 0, bottom: 0 }, marks: null,
  // The markers the 2D map last painted: the engine clears its trees from over them.
  painted: [],
  // What the reader has moved the 3D map away from ("forest" or a town), while its way-back pill shows, and where that is.
  away: null, pill: null,
  // The address of what was opened straight from the forest: Back from it is to the forest as it was seen then.
  aside: "",
  // Pointers down anywhere on the page.
  fingers: new Set(),
};

function placesMapStage() { return document.getElementById("placesMapStage"); }

// WebGL2 on real hardware, and a reader who has not asked to save data. Asked once: it does not change on a page.
function placesMapSupported() {
  if (placesMap3d.supported !== null) return placesMap3d.supported;
  const forced = window.__placesMap3dForce === true;
  let ok = !(navigator.connection && navigator.connection.saveData);
  if (ok && !forced) {
    try {
      const gl = document.createElement("canvas").getContext("webgl2");
      const info = gl && gl.getExtension("WEBGL_debug_renderer_info");
      ok = Boolean(gl) && !PLACES_MAP_SOFTWARE_RENDERER.test(String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER)));
      const lose = gl && gl.getExtension("WEBGL_lose_context");
      if (lose) lose.loseContext();
    } catch { ok = false; }
  }
  placesMap3d.supported = ok;
  return ok;
}

function placesMapScreen() {
  if (!state.dataLoaded || !loadedTowns() || !isOverviewScreenActive() || walkScreen()) return "none";
  if (state.townChoosing) return "forest";
  const match = /^\/places\/([a-z0-9-]+)\/(nearby\/?)?$/.exec(window.location.pathname);
  if (!match || state.townSlug !== match[1] || state.walksPage) return "none";
  if (!match[2]) return `town:${match[1]}`;
  // With a filter on, the filter decides what is shown.
  return everythingFilterKeys().every((key) => state.overviewFilters.includes(key)) ? `near:${match[1]}` : "none";
}
const placesMapSlug = (screen) => screen.split(":")[1] || null;
const placesMapRaised = (mode) => mode === "forest" || mode.startsWith("town:");
// The 3D map meets the 2D one looking straight down with north at the top.
function placesMapFlat() { return !tiltActive() && !navigationMapRotationDegrees(); }
// What has opened is a view of the map (one of the town's own, a place, a cow, a walk), not Search, Settings and the like.
function placesMapDetail() {
  if (secondaryScreenActive()) return false;
  return state.selected ? true : Boolean(state.townSlug) && !state.townChoosing;
}

function placesMapSchedule() {
  if (placesMap3d.scheduled) return;
  placesMap3d.scheduled = true;
  Promise.resolve().then(placesMapSync);
}

// Puts the 3D map where the screen says it should be. Safe to run at any time, any number of times.
function placesMapSync({ rising = false } = {}) {
  const s = placesMap3d;
  s.scheduled = false;
  const tap = s.tap;
  s.tap = null;
  if (!map3dPreferenceOn()) { placesMapRemove(); return; }
  const screen = placesMapScreen();
  if (screen !== s.screen) { s.screen = screen; s.touched = false; }
  placesMapKeep(screen !== "none");
  if (!s.map) {
    if (screen !== "none") placesMapLoad();
    return;
  }
  const slug = placesMapSlug(screen);
  if (screen === "none") {
    if (s.mode === "hidden" || s.mode === "falling") {
      if (s.aside && s.aside !== window.location.href) s.aside = "";
      return;
    }
    // From the forest only what was tapped on it is something to go in on.
    if (placesMapRaised(s.mode) && placesMapDetail() && placesMapFlat() && (s.mode !== "forest" || (tap && tap.slug))) placesMapDrop(tap);
    else placesMapHide(tap);
    return;
  }
  if (s.mode === screen) { s.map.fresh(); if (placesMapMeasure()) s.map.resize(); return; }
  // The first time, the forest opens from close to in one town and comes out over all of it. It can begin as soon as that
  // town is there, and the rest is made while it does.
  const opens = screen === "forest" && s.mode === "hidden" && !s.opened && !prefersReducedMotion();
  const part = opens ? "opening" : screen;
  if (!s.map.has(part)) {
    if (s.mode !== "hidden" && s.mode !== "falling") placesMapHide();
    placesMapPrepare(screen, part);
    return;
  }
  if (screen === "forest") {
    if (s.mode !== "hidden") { placesMapLeave(); return; }
    // It comes in over the 2D map, so it waits for that map's own camera move to land.
    if (state.viewportAnimationFrame != null) return;
    placesMapShow("forest");
    placesMapPaint();
    s.opened = true;
    placesMapMove(!opens && placesMapRises() ? s.map.leave(placesMapAgain()) : s.map.open({ animate: opens }));
    if (opens) placesMapPrepare("forest");
    return;
  }
  if (screen.startsWith("near:")) {
    if (placesMapRaised(s.mode) || s.mode === "falling") {
      placesMapShow(screen);
      placesMapPaint();
      placesMapMove(s.map.drop({ slug, stay: true }));
      return;
    }
    // Arriving some other way than from 3D: wait for the map to be flat and north-up, as a town's page is.
    if (!placesMapFlat()) return;
    placesMapShow(screen);
    s.map.companion(slug);
    requestDraw();
    return;
  }
  // A town by itself. It comes up out of the 2D map in one move, so not while that map is moving, nor under the hand of a
  // reader who is already using it: then it stays as it is until they next open the town.
  if (!placesMapRaised(s.mode)) {
    if (s.touched || !placesMapFlat()) return;
    if (!rising && placesMapBusy()) {
      clearTimeout(s.retry);
      s.retry = setTimeout(placesMapSchedule, PLACES_MAP_RETRY_MS);
      return;
    }
  }
  const covered = placesMapRaised(s.mode);
  placesMapShow(screen);
  // The picture it comes up out of. From 3D the 2D map stays hidden, and is painted when the town falls into it.
  if (!covered && !rising) placesMapPaint();
  // A click on the map says where the town was touched; a row in the list has no place.
  const from = tap && tap.slug === slug ? { x: tap.x, y: tap.y } : null;
  placesMapMove(s.map.enter({ slug, ...from }));
}

// The GPU memory is given back once neither the forest nor a town's page has been the screen for a while. While one is,
// even one whose 3D is still being made, nothing is taken away.
function placesMapKeep(wanted) {
  const s = placesMap3d;
  if (!wanted && s.map) { s.release = s.release || setTimeout(placesMapRemove, PLACES_MAP_RELEASE_MS); return; }
  clearTimeout(s.release);
  s.release = 0;
}

// Has the engine make what a screen needs, or only the `part` it can begin with, then shows it if it is still wanted.
function placesMapPrepare(screen, part = screen) {
  const { map } = placesMap3d;
  map.prepare(part).then((made) => {
    if (made && placesMap3d.map === map) placesMapSchedule();
  }, () => {
    if (placesMap3d.map !== map) return;
    // The reader has gone on to another screen, which may be whole without it. It is asked for again when it is wanted.
    if (placesMapScreen() !== screen) return;
    // Something did not arrive. The 2D map is already there; nothing to tell the reader.
    placesMap3d.failed = true;
    placesMapRemove();
  });
}

function placesMapShow(mode) {
  const s = placesMap3d;
  const stage = placesMapStage();
  s.mode = mode;
  s.move += 1;
  s.leaving = false;
  s.marks = null;
  stage.dataset.mode = mode.split(":")[0];
  if (mode.startsWith("near:")) s.marks = new Set(s.map.monuments(placesMapSlug(mode)).map((mark) => mark.link));
  // The opening is for a reader who starts at Places. One who comes there from a town's page finds the forest standing.
  if (mode !== "forest") s.opened = true;
  s.size = "";
  placesMapMeasure();
}

// From 3D into the 2D map of what has just been opened. The town falls into it and is gone when it lands.
function placesMapDrop(tap) {
  const s = placesMap3d;
  const from = s.mode === "forest" ? { slug: tap.slug } : {};
  s.aside = from.slug ? window.location.href : "";
  placesMapShow("falling");
  placesMapPaint();
  const move = s.move + 1;
  const landed = s.map.drop({ ...from, link: tap ? tap.link : undefined });
  placesMapMove(landed);
  const gone = () => {
    if (move !== s.move || s.mode !== "falling") return;
    s.mode = "hidden";
    placesMapStage().dataset.mode = "hidden";
    placesMapSchedule();
  };
  Promise.resolve(landed).then(gone, gone);
}

// Fades it off over the 2D map, which carries on with the app's own camera move underneath.
function placesMapHide(tap) {
  const s = placesMap3d;
  if (!s.map) return;
  const stage = placesMapStage();
  const wasCovered = placesMapCovering();
  s.mode = "hidden";
  s.leaving = false;
  s.marks = null;
  const move = ++s.move;
  els.canvas.style.cursor = "";
  // What it covered has not been painted since: that has to be there before anything shows through.
  if (wasCovered) placesMapPaint();
  stage.dataset.mode = "leaving";
  const gone = () => { if (move === s.move) stage.dataset.mode = "hidden"; };
  Promise.resolve(s.map.hide({ link: tap ? tap.link : undefined })).then(gone, gone);
  requestDraw();
}

function placesMapRemove() {
  const s = placesMap3d;
  if (!s.map) return;
  const map = s.map;
  if (s.mode !== "hidden") placesMapHide();
  s.map = null;
  s.aside = "";
  placesMapKeep(false);
  s.move += 1;
  map.destroy();
  placesMapStage().dataset.mode = "hidden";
  placesMapStage().replaceChildren();
}

// A move in flight: the 2D map is drawn again when it lands.
function placesMapMove(promise) {
  const s = placesMap3d;
  const move = ++s.move;
  const done = (landed) => {
    if (move !== s.move) return;
    const couldNotLeave = s.leaving && landed === false;
    s.leaving = false;
    // The engine had no move back from here: show the forest as it is.
    if (couldNotLeave) placesMapMove(s.map.open({ animate: false }));
    else requestDraw();
  };
  Promise.resolve(promise).then(done, done);
}

// From a town, or any view of the 2D map, back to the whole forest. Called by openTownPicker before the 2D camera or canvas
// change, and the 2D canvas is not repainted until the move lands, so the engine has that picture and camera to move from.
function placesMapLeave() {
  const s = placesMap3d;
  if (!s.map || s.mode === "forest" || !map3dPreferenceOn() || !s.map.has("forest")) return;
  // Up out of whatever the 2D map is showing.
  if (s.mode === "hidden" && !(s.opened && placesMapRises())) return;
  s.size = "";
  placesMapMeasure();
  const moved = s.map.leave(placesMapAgain());
  placesMapShow("forest");
  s.leaving = true;
  placesMapMove(moved);
}

// Back from what was opened on the forest itself is to the forest as it was seen then.
function placesMapAgain() {
  const again = Boolean(placesMap3d.aside);
  placesMap3d.aside = "";
  return { again };
}

// The forest can spring up out of the 2D map: that is a view of the same land, looked straight down on.
function placesMapRises() { return !prefersReducedMotion() && placesMapFlat() && placesMap3d.map.over; }

// The 2D map's part: it is not painted while the 3D map hides it. On the way into a town it already has that town's
// picture (placesMapPaint), so it is painted again only if its camera has moved since.
function placesMapCovering() {
  const s = placesMap3d;
  if (s.forced || s.mode === "hidden" || !s.map) return false;
  if (s.leaving) return true;
  return Boolean(s.map.covering) && (placesMapRaised(s.mode) || s.under === placesMapCamera());
}
function placesMapCamera() { return `${state.viewport.scale},${state.viewport.tx},${state.viewport.ty}`; }
// Under 3D the 2D camera lands at once where the 3D map makes the move: on its way into a town or one of its views, or
// still framing the whole forest. On the way to any other screen it is the 2D map's own move, and the reader sees it.
function placesMapSnap() {
  const s = placesMap3d;
  if (!s.map) return false;
  const screen = placesMapScreen();
  // Back to a town from a view of its map: it comes up out of the picture that is there now, before the camera leaves it.
  if (!placesMapRaised(s.mode) && screen.startsWith("town:") && screen !== s.screen && s.map.has(screen) && !prefersReducedMotion() && placesMapFlat()) {
    placesMapSync({ rising: true });
  }
  // And so does the forest, back from a place that was opened straight from it.
  if (!placesMapRaised(s.mode) && screen === "forest" && s.map.has(screen)) placesMapLeave();
  if (s.mode === "falling") return true;
  if (s.mode === "forest") {
    return state.townChoosing || (Boolean(state.townSlug) && isOverviewScreenActive())
      || (Boolean(s.tap && s.tap.slug) && placesMapDetail() && placesMapFlat());
  }
  return s.mode.startsWith("town:") && placesMapDetail() && placesMapFlat();
}
function placesMapDrew() {
  const s = placesMap3d;
  if (s.map && !s.forced && !placesMapCovering()) { s.under = placesMapCamera(); s.map.mapDrawn(); }
  placesMapSchedule();
}
// Paints the 2D map now, for a move that starts from it (or lands on it), with its detail already in place.
function placesMapPaint() {
  const s = placesMap3d;
  s.forced = true;
  try { settleMapDetail(); draw(); } finally { s.forced = false; }
  s.under = placesMapCamera();
  s.map.mapDrawn();
}
// Not while a finger is down, the camera is moving or a screen is sliding in: the engine makes nothing then.
function placesMapBusy() {
  return placesMap3d.fingers.size > 0 || state.viewportAnimationFrame != null
    || (typeof screenSlideRunning === "function" && screenSlideRunning());
}

// Re-reads what the panel and nav cover, where the panel is going to settle; true when that or the stage has changed. It is
// asked after every paint, so between changes it measures the page a few times a second at most, and not while a finger
// is still pulling the panel.
function placesMapMeasure() {
  const s = placesMap3d;
  if (s.size && (performance.now() - s.measuredAt < 250 || state.inspectorDragging)) return false;
  s.measuredAt = performance.now();
  const stage = placesMapStage().getBoundingClientRect();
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
  const size = [stage.width, stage.height, insets.left, insets.top, insets.right, insets.bottom].map(Math.round).join();
  if (size === s.size) return false;
  s.size = size;
  s.insets = insets;
  placesMapMeasurePill();
  return true;
}

// The way back to all of it, once the reader has zoomed, moved or turned the 3D map: the app's own "back" pill (mapHomePill,
// js/app.js). The names on the map keep clear of it.
function placesMapHomePill() {
  const { map, mode, away } = placesMap3d;
  if (!map || !away || !placesMapRaised(mode)) return null;
  const town = away === "forest" ? null : loadedTownBySlug(away);
  return { name: town ? `Back to ${town.name}` : "Whole forest", go: () => map.home() };
}
function placesMapStrayed(from) {
  placesMap3d.away = from;
  syncWalkBackButton();
  placesMapMeasurePill();
}
function placesMapMeasurePill() {
  const s = placesMap3d;
  const box = s.away && els.walkBackButton && !els.walkBackButton.hidden ? els.walkBackButton.getBoundingClientRect() : null;
  const stage = box && placesMapStage().getBoundingClientRect();
  s.pill = box ? { x: box.left - stage.left, y: box.top - stage.top, w: box.width, h: box.height } : null;
}

function placesMapHost() {
  return {
    stage: placesMapStage(),
    mapCanvas: els.canvas,
    assetBase: "./data/places-map/",
    insets: () => placesMap3d.insets,
    pins: placesMapPinBoxes,
    viewport: () => {
      const dpr = pixelRatio();
      return { scale: state.viewport.scale / dpr, tx: state.viewport.tx / dpr, ty: state.viewport.ty / dpr };
    },
    dark: () => Boolean(window.ForestFindsTheme) && window.ForestFindsTheme.resolved() === "dark",
    calm: prefersReducedMotion,
    you: () => (hasRealLocation() ? { lon: state.userLocation.longitude, lat: state.userLocation.latitude } : null),
    cows: () => state.cows.map((cow) => ({ lon: cow.longitude, lat: cow.latitude, serial: cow.serialNo })),
    onTown: (slug, at) => placesMapOpenTown(slug, at),
    onOpen: placesMapOpen,
    onAway: placesMapStrayed,
    pill: () => placesMap3d.pill,
    // The Christmas robin stands over the map, on the edge of a phone's sheet.
    robin: christmasRobinPerch,
    busy: placesMapBusy,
    onError: (error) => {
      const s = placesMap3d;
      s.failed = true;
      s.lost = Boolean(error && error.lost);
      placesMapRemove();
      // A phone takes the context from a page in the background, and may only say so once the page is back.
      if (performance.now() - s.backAt < PLACES_MAP_BACK_MS) placesMapRetry();
    },
  };
}

// One more try after a lost context. A device that loses it again keeps the 2D map.
function placesMapRetry() {
  const s = placesMap3d;
  if (!s.lost || s.retried) return;
  s.retried = true;
  s.failed = false;
  placesMapSchedule();
}

function placesMapOpenTown(slug, at) {
  appHaptic("select");
  if (at) placesMap3d.tap = { slug, x: at.x, y: at.y };
  chooseTown(slug);
}

// Something on a raised town, or on the forest seen from close to, was tapped: a building or a real cow opens its page, the
// trees the town's trees.
function placesMapOpen({ kind, link, serial, slug }) {
  appHaptic("select");
  placesMap3d.tap = { link, slug };
  if (kind === "trees") openTownChip(townTabPathFor(slug, "nearby"), "trees");
  else navigateInApp(kind === "cow" ? `/nearby#cow=${encodeURIComponent(serial)}` : link);
}

// The same release query as this script's own tag (scripts/release-version.js).
function placesMapEngine() { return PLACES_MAP_SCRIPT.replace("places-map.js", "places-map-3d.js"); }
function placesMapLoadScript() {
  if (window.PlacesMap3d) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = placesMapEngine();
    script.onload = () => (window.PlacesMap3d ? resolve() : reject(new Error("no PlacesMap3d")));
    script.onerror = () => { script.remove(); reject(new Error("the 3D map did not load")); };
    document.head.appendChild(script);
  });
}

async function placesMapBuild() {
  const s = placesMap3d;
  try {
    await placesMapLoadScript();
    if (map3dPreferenceOn() && placesMapScreen() !== "none") {
      placesMapMeasure();
      const map = await window.PlacesMap3d.create(placesMapHost());
      if ((loadedTowns() || []).every((town) => map.slugs.includes(town.slug))) {
        s.map = map;
      } else {
        s.failed = true;
        map.destroy();
        placesMapStage().replaceChildren();
      }
    }
  } catch {
    // The 2D map is already there; nothing to tell the reader.
    s.failed = true;
    placesMapStage().replaceChildren();
  }
  s.loading = false;
  if (s.map) placesMapSync();
}

// After a paint and once the page is idle, so the 3D map never holds up what is already on screen.
function placesMapLoad() {
  const s = placesMap3d;
  if (s.loading || s.failed || !placesMapSupported()) return;
  s.loading = true;
  // On its way at once, and only run then.
  if (!window.PlacesMap3d) {
    const early = document.createElement("link");
    Object.assign(early, { rel: "preload", as: "script", href: placesMapEngine() });
    document.head.appendChild(early);
  }
  const idle = window.requestIdleCallback ? (run) => window.requestIdleCallback(run, { timeout: 1000 }) : (run) => setTimeout(run, 200);
  requestAnimationFrame(() => idle(placesMapBuild));
}

// A tap on a town's 2D map: a monument or a cow standing over it is what was tapped.
function placesMapTap(screen) {
  const s = placesMap3d;
  if (!s.map || !s.mode.startsWith("near:")) return false;
  const dpr = pixelRatio();
  const hit = s.map.hit(screen.x / dpr, screen.y / dpr);
  if (!hit) return false;
  appHaptic("select");
  s.tap = { link: hit.link };
  navigateInApp(hit.kind === "cow" ? `/nearby#cow=${encodeURIComponent(hit.serial)}` : hit.link);
  return true;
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

// The pins without those of places whose monument the companion is showing.
function placesMapPins(markers) {
  const marks = placesMap3d.marks;
  if (!marks || !marks.size) return (placesMap3d.painted = markers);
  return (placesMap3d.painted = markers.filter((marker) => {
    if (marker.items.length !== 1) return true;
    const item = marker.items[0];
    return ![placePagePath(item), item.findSlug && `/find/${item.findSlug}/`, `/nearby#place=${placeHashKey(item)}`].some((link) => marks.has(link));
  }));
}

function wirePlacesMap3d() {
  const hover = (event) => {
    const s = placesMap3d;
    if (!s.map || !s.mode.startsWith("near:") || event.pointerType !== "mouse") return;
    const rect = placesMapStage().getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;
    const over = event.type !== "pointerleave";
    s.map.hover(over ? x : null, over ? y : undefined);
    els.canvas.style.cursor = over && s.map.hit(x, y) ? "pointer" : "";
  };
  els.canvas.addEventListener("pointermove", hover);
  els.canvas.addEventListener("pointerleave", hover);
  // The reader has begun to use the 2D map or the panel.
  const touch = () => { placesMap3d.touched = true; };
  els.canvas.addEventListener("pointerdown", touch, { passive: true });
  els.canvas.addEventListener("wheel", touch, { passive: true });
  const scroller = els.inspector.querySelector(".inspector-scroll");
  if (scroller) scroller.addEventListener("scroll", () => { if (scroller.scrollTop > PLACES_MAP_SCROLLED_PX) touch(); }, { passive: true });
  const { fingers } = placesMap3d;
  document.addEventListener("pointerdown", (event) => fingers.add(event.pointerId), { capture: true, passive: true });
  for (const type of ["pointerup", "pointercancel"]) document.addEventListener(type, (event) => fingers.delete(event.pointerId), { capture: true, passive: true });
  // The panel can change size with no map repaint of its own (a drag, a rotation). The picture follows once it has settled, as
  // the 2D map does; a new screen size is taken at once.
  if (typeof ResizeObserver === "function") {
    const measure = () => { placesMap3d.measuredAt = 0; placesMapSchedule(); };
    let settled = 0;
    new ResizeObserver(() => { clearTimeout(settled); settled = setTimeout(measure, PLACES_MAP_SETTLED_MS); }).observe(els.inspector);
    new ResizeObserver(measure).observe(placesMapStage());
  }
  if (window.ForestFindsTheme) window.ForestFindsTheme.onChange(() => { if (placesMap3d.map) placesMap3d.map.resize(); });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible") return;
    placesMap3d.backAt = performance.now();
    placesMapRetry();
  });
  // A download that failed for want of signal is worth one more go when it comes back.
  window.addEventListener("online", () => { if (!placesMap3d.map) { placesMap3d.failed = false; placesMapSchedule(); } });
}

// --- The sheet -------------------------------------------------------------------------------------------------------
// The 3D forest needs a phone's whole screen, so there /places/ opens with the sheet at its peek. It is so from the start,
// before the 3D map has come, and stays so if it never does: nothing moves by itself later. The reader can pull it up, and
// it is as they left it when they come back from a town.
function placesMapFullScreen() {
  return isBottomSheetLayout() && map3dPreferenceOn() && !placesMap3d.failed && placesMapSupported();
}
// True while Places has its own sheet: the app's usual "a new screen opens the sheet" does not apply.
function placesMapHoldsSheet() { return Boolean(placesMap3d.before) && isBottomSheetLayout(); }
function placesMapSheetNow() { return { minimized: els.inspector.classList.contains("minimized"), height: state.inspectorHeightPercent }; }
function placesMapSetSheet({ minimized, height }) {
  // The line that shows at the peek is the top of what scrolls.
  const scroller = minimized && els.inspector.querySelector(".inspector-scroll");
  if (scroller) scroller.scrollTop = 0;
  setInspectorHeightPercent(height);
  setInspectorMinimized(minimized, { reframe: false });
}
function placesMapOpenSheet() {
  const s = placesMap3d;
  if (s.before || !placesMapFullScreen()) return;
  s.before = placesMapSheetNow();
  els.inspector.classList.add("places-sheet");
  placesMapSetSheet(s.sheet || { minimized: true, height: null });
}
// Asked whenever a screen opens: true on Places itself, whose sheet stays as its reader has it. Settings, Search and the like
// open over Places without closing it, with their own usual sheet.
function placesMapKeepsSheet() {
  if (state.townChoosing && isOverviewScreenActive()) placesMapOpenSheet();
  else placesMapCloseSheet({ toTown: false });
  return placesMapHoldsSheet();
}
// Leaving Places: every other screen has its own usual sheet back.
function placesMapCloseSheet({ toTown }) {
  const s = placesMap3d;
  if (!s.before) return;
  s.sheet = toTown ? placesMapSheetNow() : null;
  const { before } = s;
  s.before = null;
  els.inspector.classList.remove("places-sheet");
  if (isBottomSheetLayout()) placesMapSetSheet(before);
}
