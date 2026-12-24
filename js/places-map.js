// Epping Forest Finds — the 3D Places map: whether to use it, and when it shows. The engine (js/places-map-3d.js, global
// PlacesMap3d) is loaded only when /places/ or a town page is showing; until then, and wherever it cannot run, the 2D map
// is the map (spec/spec-data-rendering.md, "3D Places map").
//
// A classic script loaded before js/app.js (see app.html). It runs no code at load time beyond remembering its own tag
// and its state; the app's hooks call in once boot() has begun. The screen is read from the app's state after each draw,
// so every way of arriving or leaving settles the same way:
//   forest          /places/ (state.townChoosing)
//   town:<slug>     that town's own flat page, with the engine as a companion over the live 2D map
//   none            anything else

const PLACES_MAP_SCRIPT = typeof document !== "undefined" && document.currentScript ? document.currentScript.getAttribute("src") : "js/places-map.js";
// How long the person is away from Places and the town pages before the GPU memory is given back.
const PLACES_MAP_RELEASE_MS = 60000;
const PLACES_MAP_SOFTWARE_RENDERER = /swiftshader|llvmpipe|software|basic render/i;

const placesMap3d = {
  map: null, loading: false, failed: false, supported: null, scheduled: false,
  // "hidden", "forest", "town:<slug>" or "entering" (the move into a place or a cow).
  mode: "hidden",
  opened: false, move: 0, leaving: false, forced: false,
  // The click that is about to change the screen: the engine's move follows once the app has changed it.
  tap: null,
  release: 0, size: "", insets: { left: 0, top: 0, right: 0, bottom: 0 }, marks: null,
  // The markers the 2D map last painted: the engine clears its trees from over them.
  painted: [],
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
  const match = /^\/places\/([a-z0-9-]+)\/?$/.exec(window.location.pathname);
  return match && state.townSlug === match[1] && !state.walksPage ? `town:${match[1]}` : "none";
}

function placesMapSchedule() {
  if (placesMap3d.scheduled) return;
  placesMap3d.scheduled = true;
  Promise.resolve().then(placesMapSync);
}

// Puts the 3D map where the screen says it should be. Safe to run at any time, any number of times.
function placesMapSync() {
  const s = placesMap3d;
  s.scheduled = false;
  const tap = s.tap;
  s.tap = null;
  if (!map3dPreferenceOn()) { placesMapRemove(); return; }
  const screen = placesMapScreen();
  if (!s.map) {
    if (screen !== "none") placesMapLoad();
    return;
  }
  if (screen === "none") {
    if (s.mode === "forest" && tap && tap.kind !== "town") {
      s.mode = "entering";
      placesMapStage().dataset.mode = s.mode;
      placesMapPaint();
      placesMapMove(s.map.enter({ kind: tap.kind, id: tap.id }));
    } else if (s.mode !== "hidden" && s.mode !== "entering") placesMapHide();
    return;
  }
  if (s.mode === screen) { if (placesMapMeasure()) s.map.resize(); return; }
  if (screen === "forest") {
    if (s.mode.startsWith("town:")) { placesMapLeave(); return; }
    // The opening grows out of the 2D map, so it waits for that map's own camera move to land.
    if (s.mode === "hidden" && state.viewportAnimationFrame != null) return;
    placesMapShow("forest");
    placesMapPaint();
    const animate = !s.opened && !prefersReducedMotion();
    s.opened = true;
    placesMapMove(s.map.open({ animate }));
    return;
  }
  const slug = screen.slice("town:".length);
  if (s.mode === "forest") {
    placesMapShow(screen);
    placesMapPaint();
    // A click on the map says where the town spreads from; a row in the list has no place.
    const from = tap && tap.kind === "town" && tap.slug === slug ? { x: tap.x, y: tap.y } : null;
    placesMapMove(s.map.enter({ kind: "town", slug, ...from }));
    return;
  }
  // Arriving some other way than from the forest: wait for the map to be flat and north-up, as a town's page is.
  if (s.mode === "hidden" && (tiltActive() || navigationMapRotationDegrees())) return;
  placesMapShow(screen);
  s.map.companion(slug);
  requestDraw();
}

function placesMapShow(mode) {
  const s = placesMap3d;
  const stage = placesMapStage();
  const wasHidden = s.mode === "hidden";
  clearTimeout(s.release);
  s.mode = mode;
  s.leaving = false;
  s.marks = null;
  stage.dataset.mode = mode.startsWith("town:") ? "town" : mode;
  if (mode.startsWith("town:") && typeof s.map.monuments === "function") {
    s.marks = new Set(s.map.monuments(mode.slice("town:".length)).map((mark) => mark.link));
  }
  if (wasHidden) s.map.resume();
  s.size = "";
  placesMapMeasure();
  s.map.resize();
}

function placesMapHide() {
  const s = placesMap3d;
  if (!s.map) return;
  s.mode = "hidden";
  s.leaving = false;
  s.marks = null;
  s.move += 1;
  placesMapStage().dataset.mode = "hidden";
  els.canvas.style.cursor = "";
  s.map.companion(null);
  s.map.pause();
  clearTimeout(s.release);
  s.release = setTimeout(placesMapRemove, PLACES_MAP_RELEASE_MS);
  requestDraw();
}

function placesMapRemove() {
  const s = placesMap3d;
  if (!s.map) return;
  const map = s.map;
  placesMapHide();
  clearTimeout(s.release);
  s.map = null;
  map.destroy();
  placesMapStage().replaceChildren();
}

// A move in flight: the 2D map is drawn again when it lands, and a place or cow leaves nothing of the 3D map behind.
function placesMapMove(promise) {
  const s = placesMap3d;
  const move = ++s.move;
  const done = (landed) => {
    if (move !== s.move) return;
    const couldNotLeave = s.leaving && landed === false;
    s.leaving = false;
    if (s.mode === "entering") placesMapHide();
    // The engine had no move back from here: show the forest as it is.
    else if (couldNotLeave) placesMapMove(s.map.open({ animate: false }));
    else requestDraw();
  };
  Promise.resolve(promise).then(done, done);
}

// From a town back to the whole forest. Called by openTownPicker before the 2D camera or canvas change, and the 2D
// canvas is not repainted until the move lands, so the engine has the town picture and camera to move from.
function placesMapLeave() {
  const s = placesMap3d;
  if (!s.map || !s.mode.startsWith("town:") || !map3dPreferenceOn()) return;
  const moved = s.map.leave();
  placesMapShow("forest");
  s.leaving = true;
  placesMapMove(moved);
}

// The 2D map's part: it is not painted while the 3D map hides it, and its camera lands at once under the forest.
function placesMapCovering() {
  const s = placesMap3d;
  return !s.forced && s.mode !== "hidden" && Boolean(s.map) && (s.leaving || Boolean(s.map.covering));
}
function placesMapSnap() {
  return Boolean(placesMap3d.map) && placesMap3d.mode === "forest";
}
function placesMapDrew() {
  const s = placesMap3d;
  if (s.map && s.mode !== "hidden" && !s.forced && !placesMapCovering()) s.map.mapDrawn();
  placesMapSchedule();
}
// Paints the 2D map now, for a move that starts from it (or lands on it), with its detail already in place.
function placesMapPaint() {
  const s = placesMap3d;
  s.forced = true;
  try { settleMapDetail(); draw(); } finally { s.forced = false; }
  s.map.mapDrawn();
}

// Re-reads what the panel and nav cover when the stage or the panel has changed size; true when it had.
function placesMapMeasure() {
  const s = placesMap3d;
  const stage = placesMapStage().getBoundingClientRect();
  const panel = els.inspector.getBoundingClientRect();
  const size = [stage.width, stage.height, panel.left, panel.top, panel.width, panel.height].map(Math.round).join();
  if (size === s.size) return false;
  s.size = size;
  const dpr = pixelRatio();
  const free = bestVisibleCanvasRect({ assumeInspectorOpen: !els.inspector.classList.contains("minimized") });
  s.insets = {
    left: free.x / dpr,
    top: free.y / dpr,
    right: Math.max(0, stage.width - (free.x + free.width) / dpr),
    bottom: Math.max(0, stage.height - (free.y + free.height) / dpr),
  };
  return true;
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
    onPlace: (link, id) => {
      const town = /^\/places\/([a-z0-9-]+)\/?$/.exec(link || "");
      if (town) placesMapOpenTown(town[1]);
      else if (link) placesMapOpenPage(link, { kind: "place", id });
    },
    onCow: (serial) => placesMapOpenPage(`/nearby#cow=${encodeURIComponent(serial)}`, { kind: "cow", id: serial }),
    onError: () => { placesMap3d.failed = true; placesMapRemove(); },
  };
}

function placesMapOpenTown(slug, at) {
  appHaptic("select");
  if (at) placesMap3d.tap = { kind: "town", slug, x: at.x, y: at.y };
  chooseTown(slug);
}

// A place or a cow, through the app's ordinary in-app navigation. The towns map is closed first: it is not their screen.
function placesMapOpenPage(link, tap) {
  appHaptic("select");
  placesMap3d.tap = tap;
  dismissTownPicker({ refit: false, render: false, keepUrl: true });
  navigateInApp(link);
  placesMapSchedule();
}

function placesMapLoadScript() {
  if (window.PlacesMap3d) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    // The same release query as this script's own tag (scripts/release-version.js).
    script.src = PLACES_MAP_SCRIPT.replace("places-map.js", "places-map-3d.js");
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
        map.pause();
        s.release = setTimeout(placesMapRemove, PLACES_MAP_RELEASE_MS);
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
  const idle = window.requestIdleCallback ? (run) => window.requestIdleCallback(run, { timeout: 2000 }) : (run) => setTimeout(run, 200);
  requestAnimationFrame(() => idle(placesMapBuild));
}

// A tap on a town page's 2D map: a monument or a cow standing over it is what was tapped.
function placesMapTap(screen) {
  const s = placesMap3d;
  if (!s.map || !s.mode.startsWith("town:")) return false;
  const dpr = pixelRatio();
  const hit = s.map.hit(screen.x / dpr, screen.y / dpr);
  if (!hit) return false;
  appHaptic("select");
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
    if (!s.map || !s.mode.startsWith("town:") || event.pointerType !== "mouse") return;
    const rect = placesMapStage().getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;
    const over = event.type !== "pointerleave";
    s.map.hover(over ? x : null, over ? y : undefined);
    els.canvas.style.cursor = over && s.map.hit(x, y) ? "pointer" : "";
  };
  els.canvas.addEventListener("pointermove", hover);
  els.canvas.addEventListener("pointerleave", hover);
  // The panel can change size with no map repaint of its own (a drag, a rotation).
  if (typeof ResizeObserver === "function") {
    const observer = new ResizeObserver(placesMapSchedule);
    observer.observe(els.inspector);
    observer.observe(placesMapStage());
  }
  if (window.ForestFindsTheme) window.ForestFindsTheme.onChange(() => { if (placesMap3d.map) placesMap3d.map.resize(); });
  // A download that failed for want of signal is worth one more go when it comes back.
  window.addEventListener("online", () => { if (!placesMap3d.map) { placesMap3d.failed = false; placesMapSchedule(); } });
}
