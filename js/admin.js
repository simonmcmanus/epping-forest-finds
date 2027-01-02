// Admin map renderer for Epping Forest Finds tracking data.

// Approximate bounding box for Epping Forest area
const BOUNDS = { minLat: 51.595, maxLat: 51.730, minLng: -0.110, maxLng: 0.155 };

const ADMIN_MAP_URLS = {
  forest: "data/epping-forest-land.geojson",
  buffer: "data/epping-buffer-land.geojson",
  environment: "data/local-environment.geojson",
  roads: "data/local-roads.geojson",
  paths: "data/local-paths.geojson",
};
// Earlier versions kept the password under this key. It is only ever removed now, never written.
const LEGACY_SESSION_PASSWORD_KEY = "ff-admin-session-password";
// The dashboard signs in with Auth0 (GET /api/auth/login?admin=1). The server keeps the sign-in in an HttpOnly
// cookie this script cannot read, so nothing about it is stored here. Every admin request carries this header
// instead: with a cookie it is the CSRF guard (another site cannot add it without a preflight, which is refused).
const ADMIN_FETCH_HEADERS = { "X-Requested-With": "admin" };
const adminFetch = (url, options = {}) => fetch(url, { ...options, headers: { ...ADMIN_FETCH_HEADERS, ...(options.headers || {}) } });
const SIGNIN_MESSAGES = {
  denied: "This account isn't on the admin list. Ask an existing admin to add it, or sign in with a different account.",
  failed: "Sign-in didn't finish. Try again.",
  unavailable: "Admin sign-in isn't set up on this site yet. The site owner needs to configure Auth0 and ADMIN_SUBJECTS.",
};
// Beta marking only began when the server started tagging events, so older activity is never counted under the beta filter.
const BETA_EMPTY_TEXT = "No beta user activity in this window yet. Activity from before beta users were marked isn't counted here.";
const BETA_CAVEAT_TEXT = "Beta users only: activity from before beta users were marked isn't counted here.";
const ME_CHECK_TIMEOUT_MS = 8000;
const ADMIN_LAYER_RECOVERED_MS = 4000; // how long "Roads loaded." stays after a successful Retry
let adminLayerRecoveredTimer = null;
const ADMIN_LAYER_TIMEOUT_MS = 30000; // a map layer request that never answers becomes a failed layer with Retry
const LOAD_TIMEOUT_MS = 20000; // a tracks load that never answers is a failed load (longer than a normal one)
const ADMIN_VIEWPORT_KEY = "ff-admin-map-viewport";
const BASE_MAP_OPACITY = 0.42;
const MIN_MAP_ZOOM = 0.85;
const MAX_MAP_ZOOM = 14;
const MAP_ZOOM_STEP = 1.35;
const TRACK_TOLERANCE_TOUCH = 12; // css px: how near a tap must land to a route line to pick it
const TRACK_TOLERANCE_MOUSE = 8;

// Colour palette for distinguishing users (cycles)
const USER_COLOURS = [
  "#4fc97e", "#e05f4f", "#5b8de8", "#e8a93c", "#b45be8",
  "#5ecdc8", "#e87f5b", "#a3c95e", "#e85b9a", "#5bb8e8",
  "#d4e85b", "#7e4fe8", "#e8c35b", "#5be888", "#e85b5b",
];

// ---- Coordinate helpers ----

let _fallbackBoundsCache = null;
let _mapFitCache = null;

let adminViewport = {
  zoom: 1,
  panX: 0,
  panY: 0,
  dragging: false,
  dragMoved: false,
  gesture: false, // a pointer is down on the map (dragging or pinching)
  pointerId: null,
  startX: 0,
  startY: 0,
  startPanX: 0,
  startPanY: 0,
};

function projectLonLat(longitude, latitude) {
  const clamped = Math.min(85, Math.max(-85, latitude));
  const rad = clamped * Math.PI / 180;
  return {
    x: longitude,
    y: -Math.log(Math.tan(Math.PI / 4 + rad / 2)) * 180 / Math.PI,
  };
}

function fallbackWorldBounds() {
  if (_fallbackBoundsCache) return _fallbackBoundsCache;
  const points = [
    projectLonLat(BOUNDS.minLng, BOUNDS.minLat),
    projectLonLat(BOUNDS.maxLng, BOUNDS.maxLat),
  ];
  _fallbackBoundsCache = boundsFromPoints(points);
  return _fallbackBoundsCache;
}

function boundsFromPoints(points) {
  return points.reduce((bounds, point) => ({
    minX: Math.min(bounds.minX, point.x),
    minY: Math.min(bounds.minY, point.y),
    maxX: Math.max(bounds.maxX, point.x),
    maxY: Math.max(bounds.maxY, point.y),
  }), { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity });
}

function mapFit(canvasW, canvasH) {
  const bounds = adminMap.bounds || fallbackWorldBounds();
  if (
    _mapFitCache
    && _mapFitCache.canvasW === canvasW
    && _mapFitCache.canvasH === canvasH
    && _mapFitCache.bounds === bounds
    && _mapFitCache.zoom === adminViewport.zoom
    && _mapFitCache.panX === adminViewport.panX
    && _mapFitCache.panY === adminViewport.panY
  ) {
    return _mapFitCache.fit;
  }

  const pad = Math.max(18, Math.min(canvasW, canvasH) * 0.045);
  const rangeX = Math.max(0.000001, bounds.maxX - bounds.minX);
  const rangeY = Math.max(0.000001, bounds.maxY - bounds.minY);
  const baseScale = Math.min((canvasW - pad * 2) / rangeX, (canvasH - pad * 2) / rangeY);
  const contentW = rangeX * baseScale;
  const contentH = rangeY * baseScale;
  const baseTx = (canvasW - contentW) / 2 - bounds.minX * baseScale;
  const baseTy = (canvasH - contentH) / 2 - bounds.minY * baseScale;
  const centerX = canvasW / 2;
  const centerY = canvasH / 2;
  const scale = baseScale * adminViewport.zoom;
  const fit = {
    scale,
    tx: baseTx * adminViewport.zoom + centerX * (1 - adminViewport.zoom) + adminViewport.panX,
    ty: baseTy * adminViewport.zoom + centerY * (1 - adminViewport.zoom) + adminViewport.panY,
  };
  _mapFitCache = {
    canvasW,
    canvasH,
    bounds,
    zoom: adminViewport.zoom,
    panX: adminViewport.panX,
    panY: adminViewport.panY,
    fit,
  };
  return fit;
}

function worldToCanvas(point, canvasW, canvasH) {
  const fit = mapFit(canvasW, canvasH);
  return {
    x: point.x * fit.scale + fit.tx,
    y: point.y * fit.scale + fit.ty,
  };
}

function latLngToCanvas(lat, lng, canvasW, canvasH) {
  return worldToCanvas(projectLonLat(Number(lng), Number(lat)), canvasW, canvasH);
}

function canvasToWorld(x, y, canvasW, canvasH) {
  const fit = mapFit(canvasW, canvasH);
  return {
    x: (x - fit.tx) / fit.scale,
    y: (y - fit.ty) / fit.scale,
  };
}

function invalidateMapFit() {
  _mapFitCache = null;
}

function finiteNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function readSavedViewport() {
  try {
    const saved = JSON.parse(localStorage.getItem(ADMIN_VIEWPORT_KEY) || "null");
    if (!saved || typeof saved !== "object") return;

    const zoom = finiteNumber(saved.zoom);
    const panX = finiteNumber(saved.panX);
    const panY = finiteNumber(saved.panY);
    if (zoom == null || panX == null || panY == null) return;

    adminViewport.zoom = clamp(zoom, MIN_MAP_ZOOM, MAX_MAP_ZOOM);
    adminViewport.panX = panX;
    adminViewport.panY = panY;
    invalidateMapFit();
  } catch {}
}

function saveViewport() {
  try {
    localStorage.setItem(ADMIN_VIEWPORT_KEY, JSON.stringify({
      zoom: adminViewport.zoom,
      panX: adminViewport.panX,
      panY: adminViewport.panY,
    }));
  } catch {}
}

// ---- User colour assignment ----

// A person's colour is a hash of their id, so it is the same on Overview, People and the map whatever order the data arrives in.
function userColour(uid) {
  return AdminTools.colourForUid(uid, USER_COLOURS);
}

// The same colour, darkened so a route or dot keeps at least 3:1 against the pale map (the list dots use the palette itself on the dark panel).
const _mapInkCache = new Map();
function mapInk(uid) {
  let ink = _mapInkCache.get(uid);
  if (!ink) {
    const hex = userColour(uid);
    const [r, g, b] = [1, 3, 5].map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * 0.5));
    ink = `rgb(${r}, ${g}, ${b})`;
    _mapInkCache.set(uid, ink);
  }
  return ink;
}

// The route stroke: a little see-through so where routes overlap or double back it reads as density, not a solid blob. The chosen person's line stays opaque.
const ROUTE_ALPHA = 0.75;
const _mapInkSoftCache = new Map();
function mapInkSoft(uid) {
  let ink = _mapInkSoftCache.get(uid);
  if (!ink) {
    ink = mapInk(uid).replace("rgb(", "rgba(").replace(")", `, ${ROUTE_ALPHA})`);
    _mapInkSoftCache.set(uid, ink);
  }
  return ink;
}

function shortUid(uid) {
  return typeof uid === "string" ? uid.slice(0, 8) : "unknown";
}

// ---- State ----

// rawData is what the server returned; allData is what the dashboard shows (rawData, or only beta members' events when the beta filter is on).
let rawData = { locations: [], clicks: [], navigation: [], walks: [], errors: [], searches: [], tags: [], features: [] };
let allData = rawData;
let lastMeta = null;
let selectedUid = null; // null = show all users
let selectedTrackUid = null; // the user whose track sheet is open (start and stop markers show for it and for selectedUid)
let trackWalkSpan = null; // { start, end } (ms) of the walk the user chose in the open track sheet: its identity, so data changes never swap it silently.
// It is re-found by overlap (a rolling window can trim a walk's first pings); while it is not in the window the latest walk is shown with a notice, and the notice clears as soon as the walk is found again.
let trackSheetFromList = false; // opened with the Track details button in the Users list, so closing returns focus there
// Time frame (`days` query value: 1, 7, 30, 90 or all) and beta filter, both kept in the page address (?days=7&beta=1).
let requestedWindow = "30"; // set from the address when the dashboard boots
let committedWindow = "30"; // the window asked for when the data on screen was loaded (differs from loadedWindow after a fallback)
let loadedWindow = null; // the window the data on screen actually covers (a 5xx can fall back to a shorter one)
let betaOnly = false; // set from the address when the dashboard boots
let selectedClickKey = null;
// The map's time range, replay and mode (see "Timeline and replay" in spec-admin.md). range: { from, to } in ms (or ms since midnight in "day" mode); null = the whole window.
const tl = { mode: "timeline", range: null, head: null, playing: false, msPerSecond: 86400000, raf: 0, last: 0 };
// Is a ping or tap at this time inside the chosen range? In One day mode the range is a span of the 24 hour clock.
function timeVisible(t) {
  if (!tl.range) return true;
  return AdminTools.inRange(tl.mode === "day" ? AdminTools.timeOfDayMs(t) : t, tl.range);
}
const rangeSignature = () => (tl.range ? `${tl.mode}:${tl.range.from}:${tl.range.to}` : "all");
let viewMode = "tracks"; // "tracks" | "heatmap" (the last map view; the Navigation page is a separate page-level view, not a map mode)
// Routes are `#<view>` or `#<view>/<param>`. Map views (tracks, heatmap) show the map; every other view is a page shown instead of it.
// `#stats` is an old alias for Overview.
const PAGE_VIEWS = ["overview", "people", "places", "navigation", "walks", "errors", "community", "beta", "feedback"];
const MAP_VIEWS = ["tracks", "heatmap"];
let activePage = null; // one of PAGE_VIEWS while that page is shown instead of the map
let routeSort = ""; // the `?sort=` of `#places?sort=taps`
let routeSeg = ""; // the `?seg=` of `#people?seg=new|returning|active`: the part of the period's people the People table is limited to
let routeParam = null; // the `<param>` of `#<view>/<param>` (a person's uid, a place key), decoded; null when the route has none
// The person or place the open profile is about (route `#people/<uid>`, `#places/<key>`). renderFocusChips() draws a chip for each.
const focus = { uid: null, placeKey: null };

const ADMIN_MAP_LAYER_NAMES = { forest: "forest", buffer: "forest edge", environment: "water and railways", roads: "roads", paths: "paths" };

// `loaded` marks forest and forest edge as settled. It gates only the one-time fit and the loadAdminBaseMap re-entry guard;
// the fallback outline depends on whether a forest layer exists, not on this flag.
// Each layer loads on its own and paints as soon as it arrives; `status` holds "loading" | "loaded" | "failed" per layer.
let adminMap = {
  loaded: false,
  loading: false,
  error: null,
  layers: [],
  environmentFeatures: [],
  roads: [],
  paths: [],
  bounds: null,
  boundsFixed: false,
  retryKeys: [],
  status: {},
  recovered: "",
};

// ---- Base map loading ----

async function fetchGeojson(url) {
  // A layer request that never answers ends as a failed layer (with Retry) instead of loading forever.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ADMIN_LAYER_TIMEOUT_MS);
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) throw new Error(`${url} HTTP ${response.status}`);
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}

// Draw order for lines: minor first, so a major road's stroke is never cut by a minor road's casing at a crossing. Sorted once at load, never per frame.
const ROAD_DRAW_RANK = { alley: 0, service: 1, unclassified: 2, residential: 3, tertiary: 4, secondary: 5, primary: 6, trunk: 7, motorway: 8 };
const PATH_DRAW_RANK = { trail: 0, permissive: 1, waymarked_trail: 2, byway: 3, bridleway: 4 };
const sortedByRank = (items, ranks, field) => items
  .map((item, index) => ({ item, index }))
  .sort((x, y) => ((ranks[x.item[field]] || 0) - (ranks[y.item[field]] || 0)) || (x.index - y.index))
  .map((entry) => entry.item);

function applyAdminLayer(key, data) {
  const features = Array.isArray(data && data.features) ? data.features : [];
  if (key === "forest" || key === "buffer") {
    const layers = adminMap.layers.filter((layer) => layer.key !== key);
    layers.push({ key, data: { ...data, features } });
    layers.sort((x, y) => (x.key === "buffer" ? 0 : 1) - (y.key === "buffer" ? 0 : 1)); // buffer under forest
    adminMap.layers = layers;
  } else if (key === "environment") {
    adminMap.environmentFeatures = features.filter((feature) => feature && feature.geometry && feature.properties);
  } else if (key === "roads") {
    adminMap.roads = sortedByRank(features.map(toAdminRoadFeature).filter(Boolean), ROAD_DRAW_RANK, "roadType");
  } else if (key === "paths") {
    adminMap.paths = sortedByRank(features.map(toAdminPathFeature).filter(Boolean), PATH_DRAW_RANK, "pathType");
  }
}

async function loadAdminLayer(key) {
  adminMap.status = { ...adminMap.status, [key]: "loading" };
  try {
    const data = await fetchGeojson(ADMIN_MAP_URLS[key]);
    if (!data || typeof data !== "object") throw new Error(`${ADMIN_MAP_URLS[key]} gave no data`);
    applyAdminLayer(key, data);
    adminMap.status = { ...adminMap.status, [key]: "loaded" };
  } catch (error) {
    console.warn("[admin] map layer failed", ADMIN_MAP_URLS[key], error);
    adminMap.status = { ...adminMap.status, [key]: "failed" };
  }
  const st = adminMap.status;
  if (st.forest !== "loading" && st.buffer !== "loading") {
    adminMap.loaded = true;
    // Fit the view once, when forest and edge have both settled: a later Retry never moves the user's view.
    if (!adminMap.boundsFixed && adminMap.layers.length) {
      adminMap.bounds = calculateBaseMapBounds(adminMap.layers);
      adminMap.boundsFixed = true;
    }
  }
  adminMap.loading = Object.values(st).some((v) => v === "loading");
  if (!adminMap.loading) {
    // A Retry that fixed everything is announced briefly ("Roads loaded."), then the note clears itself.
    const fixed = (adminMap.retryKeys || []).filter((k) => st[k] === "loaded");
    if (fixed.length && !Object.values(st).includes("failed")) {
      const names = joinNames(fixed.map((k) => ADMIN_MAP_LAYER_NAMES[k] || k));
      adminMap.recovered = `${names.charAt(0).toUpperCase()}${names.slice(1)} loaded.`;
      clearTimeout(adminLayerRecoveredTimer);
      adminLayerRecoveredTimer = setTimeout(() => { adminMap.recovered = ""; updateAdminLayerNote(); }, ADMIN_LAYER_RECOVERED_MS);
    }
    adminMap.retryKeys = [];
  }
  render();
  updateAdminLayerNote();
}

function loadAdminLayers(keys, { retry = false } = {}) {
  const status = { ...adminMap.status };
  for (const key of keys) status[key] = "loading";
  adminMap.status = status;
  adminMap.loading = true;
  adminMap.retryKeys = retry ? keys.slice() : [];
  adminMap.recovered = "";
  clearTimeout(adminLayerRecoveredTimer);
  updateAdminLayerNote();
  return Promise.all(keys.map(loadAdminLayer));
}

function loadAdminBaseMap() {
  if (adminMap.loaded || adminMap.loading) return Promise.resolve();
  return loadAdminLayers(Object.keys(ADMIN_MAP_URLS));
}

const joinNames = (names) => (names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0]);

// A plain-language note on the map while layers are arriving, or when a layer could not be loaded.
// The note box holds a status line (always in the page, so announcements are reliable) and a Retry button.
// Both keep their elements and only change when the message really changes, so focus on Retry survives and nothing is re-announced.
function ensureAdminLayerNote() {
  const area = document.querySelector(".admin-map-area");
  if (!area) return null;
  let note = document.getElementById("adminLayerNote");
  if (note) return note;
  note = document.createElement("div");
  note.id = "adminLayerNote";
  note.className = "admin-layer-note is-idle";
  const text = document.createElement("span");
  text.id = "adminLayerStatus";
  text.setAttribute("role", "status");
  const retry = document.createElement("button");
  retry.type = "button";
  retry.className = "admin-layer-retry";
  retry.hidden = true;
  retry.addEventListener("click", () => {
    if (retry.getAttribute("aria-disabled") === "true") return;
    const failed = Object.keys(adminMap.status).filter((key) => adminMap.status[key] === "failed");
    if (failed.length) loadAdminLayers(failed, { retry: true });
  });
  note.append(text, retry);
  area.appendChild(note);
  const canvas = document.getElementById("adminCanvas");
  if (canvas) {
    canvas.setAttribute("aria-label", "Admin map");
    canvas.setAttribute("aria-describedby", "adminLayerStatus");
  }
  return note;
}

function updateAdminLayerNote() {
  const note = ensureAdminLayerNote();
  if (!note) return;
  const text = note.querySelector("#adminLayerStatus");
  const retry = note.querySelector(".admin-layer-retry");
  const st = adminMap.status;
  const nameOf = (key) => ADMIN_MAP_LAYER_NAMES[key] || key;
  const keysIn = (state) => Object.keys(ADMIN_MAP_LAYER_NAMES).filter((key) => st[key] === state);
  const failed = keysIn("failed");
  const loading = keysIn("loading");
  const retrying = (adminMap.retryKeys || []).filter((key) => st[key] === "loading");

  let message = "";
  let buttonLabel = "";
  let busy = false;
  if (retrying.length) {
    message = `Loading ${joinNames(retrying.map(nameOf))}...`;
    buttonLabel = "Retrying...";
    busy = true;
  } else if (failed.length) {
    const names = failed.map(nameOf);
    message = `Couldn't load the ${joinNames(names)} ${names.length > 1 ? "layers" : "layer"}.`;
    buttonLabel = "Retry";
  } else if (loading.length) {
    message = `Loading ${loading.length > 2 ? "map layers" : joinNames(loading.map(nameOf))}...`;
  } else if (adminMap.recovered) {
    message = adminMap.recovered;
  }

  if (text.textContent !== message) text.textContent = message;
  if (retry.textContent !== buttonLabel) retry.textContent = buttonLabel;
  retry.setAttribute("aria-disabled", busy ? "true" : "false");
  if (busy) retry.setAttribute("aria-busy", "true"); else retry.removeAttribute("aria-busy");
  const showRetry = Boolean(buttonLabel);
  if (retry.hidden === showRetry) {
    // Never drop focus to the page body: when Retry goes away while it has focus, move to the map.
    if (!showRetry && document.activeElement === retry) {
      const canvas = document.getElementById("adminCanvas");
      if (canvas) { if (!canvas.hasAttribute("tabindex")) canvas.setAttribute("tabindex", "-1"); canvas.focus({ preventScroll: true }); }
    }
    retry.hidden = !showRetry;
  }
  note.classList.toggle("is-idle", !message);
}

function calculateBaseMapBounds(layers) {
  const points = [];
  for (const layer of layers) {
    forEachGeojsonCoordinate(layer.data, ([longitude, latitude]) => {
      const point = projectLonLat(Number(longitude), Number(latitude));
      if (Number.isFinite(point.x) && Number.isFinite(point.y)) points.push(point);
    });
  }
  return points.length ? boundsFromPoints(points) : fallbackWorldBounds();
}

function projectLineFeature(feature) {
  const segments = lineSegmentsFromGeometry(feature.geometry)
    .map((segment) => segment
      .map(([longitude, latitude]) => projectLonLat(Number(longitude), Number(latitude)))
      .filter((point) => Number.isFinite(point.x) && Number.isFinite(point.y)))
    .filter((segment) => segment.length >= 2);

  if (!segments.length) return null;

  const points = segments.flat();
  return { segments, bbox: boundsFromPoints(points) };
}

function toAdminPathFeature(feature) {
  const projected = projectLineFeature(feature);
  if (!projected) return null;

  const tags = feature.properties || {};
  const highway = tags.highway || null;
  const designation = String(tags.designation || "").toLowerCase();
  const horse = tags.horse || null;
  const foot = tags.foot || null;
  const access = tags.access || null;
  const pathType = highway === "bridleway"
    || designation.includes("bridleway")
    || horse === "designated"
    ? "bridleway"
    : (designation.includes("byway") || highway === "byway")
      ? "byway"
      : (access === "permissive" || foot === "permissive" || horse === "permissive")
        ? "permissive"
        : (tags.osmcSymbol || tags.trailVisibility)
          ? "waymarked_trail"
          : "trail";

  return {
    ...projected,
    pathType,
    name: tags.name || tags.ref || null,
  };
}

function toAdminRoadFeature(feature) {
  const projected = projectLineFeature(feature);
  if (!projected) return null;

  const tags = feature.properties || {};
  const highway = tags.highway || null;
  const service = tags.service || null;
  const roadType = highway === "motorway" || highway === "motorway_link"
    ? "motorway"
    : highway === "trunk" || highway === "trunk_link"
      ? "trunk"
      : highway === "primary" || highway === "primary_link"
        ? "primary"
        : highway === "secondary" || highway === "secondary_link"
          ? "secondary"
          : highway === "tertiary" || highway === "tertiary_link"
            ? "tertiary"
            : highway === "residential"
              ? "residential"
              : highway === "service" && service === "alley"
                ? "alley"
                : highway === "service"
                  ? "service"
                  : "unclassified";

  return {
    ...projected,
    roadType,
    name: tags.name || tags.ref || null,
  };
}

// ---- Rendering ----

// Drag and pinch fire pointermove faster than the screen refreshes: draw at most once a frame.
let _renderPending = false;
function scheduleRender() {
  if (_renderPending) return;
  _renderPending = true;
  requestAnimationFrame(() => { _renderPending = false; render(); });
}

function render() {
  const canvas = document.getElementById("adminCanvas");
  if (!canvas) return;

  const rect = canvas.getBoundingClientRect();
  if (rect.width === 0 || rect.height === 0) return;

  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  // Resizing the backing store is costly and clears it: only do it when the css size or the pixel ratio changed.
  const pixelW = Math.round(rect.width * dpr);
  const pixelH = Math.round(rect.height * dpr);
  if (canvas.width !== pixelW || canvas.height !== pixelH) {
    canvas.width = pixelW;
    canvas.height = pixelH;
  }
  const W = canvas.width;
  const H = canvas.height;

  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, W / dpr, H / dpr);
  const w = W / dpr;
  const h = H / dpr;

  drawBaseMapCached(ctx, w, h, dpr, W, H);

  if (viewMode === "heatmap") {
    drawHeatmap(ctx, w, h);
  } else {
    // During a replay the routes sit back, so the walkers moving along them stand out.
    if (tl.head != null) drawTracksLayer(ctx, w, h, dpr, W, H);
    else drawTracks(ctx, w, h);
  }
  if (tl.head == null) drawCurrentPositions(ctx, w, h);
  if (viewMode !== "heatmap" && tl.head == null) drawTrackEnds(ctx, w, h); // over the last-position dot, which would hide the stop marker
  drawPlaceBubbles(ctx, w, h);
  drawMovedTrees(ctx, w, h);
  drawReplay(ctx, w, h);
  if (inViewStale(w, h)) scheduleInView();
  drawReportPins(ctx, w, h);
}

// The base map only changes with the view or a layer arriving, so it is painted to an offscreen canvas and copied each frame (a replay redraws every frame).
const _baseCache = { canvas: null, key: "", bounds: null, zoom: 1, panX: 0, panY: 0, sizeKey: "" };
function drawBaseMapCached(ctx, w, h, dpr, pixelW, pixelH) {
  const sizeKey = [pixelW, pixelH, adminMap.layers.length, adminMap.roads.length, adminMap.paths.length, adminMap.environmentFeatures.length].join("|");
  const key = `${sizeKey}|${adminViewport.zoom}|${adminViewport.panX}|${adminViewport.panY}`;
  const fresh = _baseCache.canvas && _baseCache.key === key && _baseCache.bounds === adminMap.bounds;
  if (!fresh && _baseCache.canvas && _baseCache.sizeKey === sizeKey && _baseCache.bounds === adminMap.bounds && mapInMotion()) {
    // Mid-gesture: move and scale the picture already painted (the same transform the map applies) and repaint it once the gesture ends.
    const r = adminViewport.zoom / _baseCache.zoom;
    const cx = w / 2;
    const cy = h / 2;
    ctx.drawImage(_baseCache.canvas, cx + adminViewport.panX - r * (cx + _baseCache.panX), cy + adminViewport.panY - r * (cy + _baseCache.panY), w * r, h * r);
    return;
  }
  if (!fresh) {
    const off = _baseCache.canvas || document.createElement("canvas");
    if (off.width !== pixelW || off.height !== pixelH) { off.width = pixelW; off.height = pixelH; }
    const octx = off.getContext("2d");
    octx.setTransform(1, 0, 0, 1, 0, 0);
    octx.clearRect(0, 0, off.width, off.height);
    octx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawBaseMap(octx, w, h);
    Object.assign(_baseCache, { canvas: off, key, bounds: adminMap.bounds, zoom: adminViewport.zoom, panX: adminViewport.panX, panY: adminViewport.panY, sizeKey });
  }
  ctx.drawImage(_baseCache.canvas, 0, 0, w, h);
}

function drawForestOutline(ctx, w, h) {
  // Rough polygon approximating Epping Forest shape (simplified keypoints)
  const outline = [
    [51.730, 0.012], [51.720, 0.058], [51.700, 0.080], [51.685, 0.098],
    [51.660, 0.105], [51.645, 0.085], [51.625, 0.070], [51.605, 0.040],
    [51.598, -0.005], [51.610, -0.055], [51.635, -0.075], [51.660, -0.060],
    [51.690, -0.025], [51.710, -0.010], [51.730, 0.012],
  ];
  ctx.beginPath();
  outline.forEach(([lat, lng], i) => {
    const { x, y } = latLngToCanvas(lat, lng, w, h);
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  });
  ctx.closePath();
  ctx.fillStyle = "rgba(47, 111, 78, 0.15)";
  ctx.fill();
  ctx.strokeStyle = "rgba(79, 201, 126, 0.25)";
  ctx.lineWidth = 1;
  ctx.stroke();
}

function drawBaseMap(ctx, w, h) {
  const gradient = ctx.createLinearGradient(0, 0, w, h);
  gradient.addColorStop(0, "#edf2e9");
  gradient.addColorStop(1, "#cfdccb");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, w, h);

  ctx.save();
  ctx.globalAlpha = BASE_MAP_OPACITY;

  // Every layer paints as soon as it has arrived (an unarrived layer holds no data, so drawing it is a no-op); the layer note says what is still loading.
  // The whole base map is calm (soft green land, blue-grey water, light grey roads, faint dashed paths) so routes, bubbles and heat are the brightest things on screen.
  // Until the forest arrives, or if it could not be loaded, the rough outline stays, so the map still shows where the forest is.
  if (!adminMap.layers.some((layer) => layer.key === "forest")) drawForestOutline(ctx, w, h);
  for (const layer of adminMap.layers) drawAdminLayer(ctx, w, h, layer);
  drawAdminEnvironment(ctx, w, h);
  ctx.restore();
  drawAdminRoads(ctx, w, h);
  drawAdminPaths(ctx, w, h);
}

function drawAdminLayer(ctx, w, h, layer) {
  const style = layer.key === "buffer"
    ? { fill: "rgba(150, 196, 178, 0.18)", stroke: "rgba(110, 160, 145, 0.30)", width: 1 }
    : { fill: "rgba(128, 184, 128, 0.30)", stroke: "rgba(100, 156, 108, 0.40)", width: 1 };

  ctx.save();
  ctx.fillStyle = style.fill;
  ctx.strokeStyle = style.stroke;
  ctx.lineWidth = style.width;

  for (const feature of layer.data.features || []) {
    drawAdminPolygon(ctx, w, h, feature.geometry, style);
  }

  ctx.restore();
}

function drawAdminEnvironment(ctx, w, h) {
  if (!adminMap.environmentFeatures.length) return;

  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  for (const feature of adminMap.environmentFeatures) {
    const geometry = feature.geometry || {};
    const type = feature.properties && feature.properties.featureType;

    if (type === "hydrology_area") {
      drawAdminPolygon(ctx, w, h, geometry, {
        fill: "rgba(150, 186, 214, 0.50)",
        stroke: "rgba(128, 166, 198, 0.55)",
        width: 0.8,
      });
    } else if (type === "nature_designation") {
      drawAdminPolygon(ctx, w, h, geometry, {
        fill: "rgba(120, 175, 120, 0.10)",
        stroke: "rgba(100, 156, 108, 0.22)",
        width: 1,
      });
    } else if (type === "garden") {
      drawAdminPolygon(ctx, w, h, geometry, {
        fill: "rgba(150, 195, 120, 0.14)",
        stroke: "rgba(120, 165, 100, 0.22)",
        width: 1,
      });
    } else if (type === "hydrology_line") {
      drawAdminLines(ctx, w, h, geometry, {
        stroke: "rgba(128, 166, 198, 0.8)",
        width: 1.1,
      });
    } else if (type === "railway") {
      drawAdminLines(ctx, w, h, geometry, {
        stroke: "rgba(150, 152, 156, 0.7)",
        width: 1,
        dash: [5, 3],
      });
    }
  }

  ctx.restore();
}

function drawAdminRoads(ctx, w, h) {
  if (!adminMap.roads.length) return;
  const visible = visibleWorldBounds(w, h);

  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  // Two passes (every casing, then every stroke) over lines sorted minor to major, so crossings read cleanly.
  for (const pass of ["casing", "stroke"]) {
    for (const road of adminMap.roads) {
      if (!bboxIntersects(road.bbox, visible)) continue;
      const style = roadStyle(road.roadType);
      for (const segment of road.segments) drawProjectedSegment(ctx, w, h, segment, style, pass);
    }
  }

  ctx.restore();
}

function drawAdminPaths(ctx, w, h) {
  if (!adminMap.paths.length) return;
  const visible = visibleWorldBounds(w, h);

  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  for (const pass of ["casing", "stroke"]) {
    for (const path of adminMap.paths) {
      if (!bboxIntersects(path.bbox, visible)) continue;
      const style = pathStyle(path.pathType);
      for (const segment of path.segments) drawProjectedSegment(ctx, w, h, segment, style, pass);
    }
  }

  ctx.restore();
}

// Calm roads: light neutral greys, the hierarchy kept by width (and a little by tone), a soft white casing so crossings stay clean. Data stays the brightest thing on the map.
function roadStyle(roadType) {
  const casing = "rgba(255, 255, 255, 0.6)";
  switch (roadType) {
    case "motorway":
      return { stroke: "#b3b7bc", casing, width: 3.4, casingWidth: 4.8 };
    case "trunk":
      return { stroke: "#b8bcc0", casing, width: 3, casingWidth: 4.3 };
    case "primary":
      return { stroke: "#bec2c6", casing, width: 2.6, casingWidth: 3.8 };
    case "secondary":
      return { stroke: "#c5c9cc", casing, width: 2.2, casingWidth: 3.3 };
    case "tertiary":
      return { stroke: "#c6cacd", casing, width: 1.9, casingWidth: 2.9 };
    case "residential":
      return { stroke: "#cbcfd2", casing, width: 1.5, casingWidth: 2.4 };
    case "service":
      return { stroke: "#d2d5d8", casing, width: 1, casingWidth: 1.7 };
    case "alley":
      return { stroke: "#dde0e1", casing, width: 0.8, casingWidth: 1.4 };
    default:
      return { stroke: "#d3d6d8", casing, width: 1.4, casingWidth: 2.3 };
  }
}

// Paths: one faint grey-green dashed hairline; the kinds differ by dash pattern only.
function pathStyle(pathType) {
  const dash = pathType === "bridleway"
    ? [7, 4.5]
    : pathType === "byway"
      ? [10, 4, 2, 4]
      : pathType === "permissive"
        ? [2.5, 3.5]
        : pathType === "waymarked_trail"
          ? [9, 5]
          : [3, 3];
  return { stroke: "rgba(104, 138, 116, 0.5)", width: 0.9, dash };
}

function drawAdminPolygon(ctx, w, h, geometry, style) {
  const polygons = polygonRingsFromGeometry(geometry);
  for (const polygon of polygons) {
    if (!Array.isArray(polygon) || !polygon.length) continue;
    ctx.beginPath();
    for (const ring of polygon) {
      if (!Array.isArray(ring) || ring.length < 3) continue;
      for (let i = 0; i < ring.length; i += 1) {
        const point = worldToCanvas(projectLonLat(Number(ring[i][0]), Number(ring[i][1])), w, h);
        if (i === 0) ctx.moveTo(point.x, point.y);
        else ctx.lineTo(point.x, point.y);
      }
    }
    ctx.fillStyle = style.fill;
    ctx.fill("evenodd");
    ctx.strokeStyle = style.stroke;
    ctx.lineWidth = style.width;
    ctx.stroke();
  }
}

function drawAdminLines(ctx, w, h, geometry, style) {
  const segments = lineSegmentsFromGeometry(geometry);
  for (const segment of segments) {
    const projected = segment
      .map(([longitude, latitude]) => projectLonLat(Number(longitude), Number(latitude)))
      .filter((point) => Number.isFinite(point.x) && Number.isFinite(point.y));
    drawProjectedSegment(ctx, w, h, projected, style);
  }
}

function drawProjectedSegment(ctx, w, h, segment, style, pass) {
  if (!Array.isArray(segment) || segment.length < 2) return;
  ctx.beginPath();
  for (let i = 0; i < segment.length; i += 1) {
    const point = worldToCanvas(segment[i], w, h);
    if (i === 0) ctx.moveTo(point.x, point.y);
    else ctx.lineTo(point.x, point.y);
  }

  if (style.casing && pass !== "stroke") {
    ctx.setLineDash(style.dash || []);
    ctx.strokeStyle = style.casing;
    ctx.lineWidth = style.casingWidth;
    ctx.stroke();
  }

  if (pass !== "casing") {
    ctx.setLineDash(style.dash || []);
    ctx.strokeStyle = style.stroke;
    ctx.lineWidth = style.width;
    ctx.stroke();
  }
  ctx.setLineDash([]);
}

function visibleWorldBounds(w, h) {
  const fit = mapFit(w, h);
  const topLeft = { x: (0 - fit.tx) / fit.scale, y: (0 - fit.ty) / fit.scale };
  const bottomRight = { x: (w - fit.tx) / fit.scale, y: (h - fit.ty) / fit.scale };
  const marginX = Math.abs(bottomRight.x - topLeft.x) * 0.04;
  const marginY = Math.abs(bottomRight.y - topLeft.y) * 0.04;
  return {
    minX: Math.min(topLeft.x, bottomRight.x) - marginX,
    minY: Math.min(topLeft.y, bottomRight.y) - marginY,
    maxX: Math.max(topLeft.x, bottomRight.x) + marginX,
    maxY: Math.max(topLeft.y, bottomRight.y) + marginY,
  };
}

function bboxIntersects(a, b) {
  return a && b && a.maxX >= b.minX && a.minX <= b.maxX && a.maxY >= b.minY && a.minY <= b.maxY;
}

function canvasCssSize(canvas) {
  const rect = canvas.getBoundingClientRect();
  return { width: rect.width, height: rect.height, rect };
}

function setMapZoom(nextZoom, anchor) {
  const canvas = document.getElementById("adminCanvas");
  if (!canvas) return;
  const { width, height } = canvasCssSize(canvas);
  if (!width || !height) return;

  const targetZoom = clamp(nextZoom, MIN_MAP_ZOOM, MAX_MAP_ZOOM);
  if (Math.abs(targetZoom - adminViewport.zoom) < 0.001) return;

  const focus = anchor || { x: width / 2, y: height / 2 };
  const before = canvasToWorld(focus.x, focus.y, width, height);

  adminViewport.zoom = targetZoom;
  invalidateMapFit();

  const after = worldToCanvas(before, width, height);
  adminViewport.panX += focus.x - after.x;
  adminViewport.panY += focus.y - after.y;
  invalidateMapFit();
  saveViewport();

  scheduleRender();
}

// The map is "in motion" while a finger or mouse moves it and for a moment after a wheel step: the layers then follow the gesture by moving the pictures
// already painted, and are redrawn properly once, when it settles.
let _motionUntil = 0;
let _motionTimer = 0;
const mapInMotion = () => !!adminViewport.gesture || performance.now() < _motionUntil;
function noteWheelMotion() {
  _motionUntil = performance.now() + 150;
  clearTimeout(_motionTimer);
  _motionTimer = setTimeout(() => { _motionTimer = 0; scheduleRender(); }, 170);
}

function zoomMapBy(factor, anchor) {
  setMapZoom(adminViewport.zoom * factor, anchor);
}

function resetMapView() {
  adminViewport.zoom = 1;
  adminViewport.panX = 0;
  adminViewport.panY = 0;
  adminViewport.dragging = false;
  adminViewport.pointerId = null;
  invalidateMapFit();
  saveViewport();
  scheduleRender();
}

function eventCanvasPoint(canvas, event) {
  const { rect } = canvasCssSize(canvas);
  return {
    x: event.clientX - rect.left,
    y: event.clientY - rect.top,
  };
}

function setupMapViewportHandlers(canvas, zoomInBtn, zoomOutBtn, resetMapBtn) {
  if (!canvas) return;

  if (zoomInBtn) zoomInBtn.addEventListener("click", () => zoomMapBy(MAP_ZOOM_STEP));
  if (zoomOutBtn) zoomOutBtn.addEventListener("click", () => zoomMapBy(1 / MAP_ZOOM_STEP));
  if (resetMapBtn) resetMapBtn.addEventListener("click", resetMapView);

  canvas.addEventListener("wheel", (event) => {
    event.preventDefault();
    const point = eventCanvasPoint(canvas, event);
    noteWheelMotion();
    zoomMapBy(event.deltaY < 0 ? MAP_ZOOM_STEP : 1 / MAP_ZOOM_STEP, point);
  }, { passive: false });

  // Every pointer on the canvas (a mouse, or up to two fingers). One pointer drags; two pinch (zoom about their midpoint and pan with it).
  const pointers = new Map(); // pointerId -> { x, y } in client pixels
  let pinch = null; // { zoom, panX, panY, mid, dist } at the start of the pinch
  let gestureRect = null; // the canvas box, read once when a gesture starts (not on every move)

  function pinchNow() {
    const [a, b] = [...pointers.values()];
    const rect = gestureRect || canvas.getBoundingClientRect();
    return { mid: { x: (a.x + b.x) / 2 - rect.left, y: (a.y + b.y) / 2 - rect.top }, dist: Math.hypot(a.x - b.x, a.y - b.y) };
  }

  function beginDrag(id, point) {
    adminViewport.dragging = true;
    adminViewport.pointerId = id;
    adminViewport.startX = point.x;
    adminViewport.startY = point.y;
    adminViewport.startPanX = adminViewport.panX;
    adminViewport.startPanY = adminViewport.panY;
    canvas.classList.add("dragging");
  }

  function endGesture() {
    adminViewport.dragging = false;
    adminViewport.pointerId = null;
    pinch = null;
    gestureRect = null;
    canvas.classList.remove("dragging");
  }

  canvas.addEventListener("pointerdown", (event) => {
    if (event.button != null && event.button !== 0) return;
    if (pointers.size >= 2 || pointers.has(event.pointerId)) return;
    event.preventDefault();
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    adminViewport.gesture = true;
    if (pointers.size === 1) gestureRect = canvas.getBoundingClientRect();
    try { canvas.setPointerCapture(event.pointerId); } catch {}
    if (pointers.size === 1) {
      adminViewport.dragMoved = false;
      beginDrag(event.pointerId, { x: event.clientX, y: event.clientY });
      return;
    }
    // Second finger: the drag turns into a pinch. It never counts as a tap.
    adminViewport.dragMoved = true;
    adminViewport.dragging = false;
    const now = pinchNow();
    pinch = { zoom: adminViewport.zoom, panX: adminViewport.panX, panY: adminViewport.panY, mid: now.mid, dist: now.dist };
    canvas.classList.add("dragging");
  });

  canvas.addEventListener("pointermove", (event) => {
    const known = pointers.get(event.pointerId);
    if (!known) return;
    known.x = event.clientX;
    known.y = event.clientY;
    if (pinch && pointers.size === 2) {
      const size = { width: (gestureRect || canvas.getBoundingClientRect()).width, height: (gestureRect || canvas.getBoundingClientRect()).height };
      const next = AdminTools.pinchViewport(pinch, pinchNow(), size, { min: MIN_MAP_ZOOM, max: MAX_MAP_ZOOM });
      adminViewport.zoom = next.zoom;
      adminViewport.panX = next.panX;
      adminViewport.panY = next.panY;
      invalidateMapFit();
      scheduleRender();
      return;
    }
    if (!adminViewport.dragging || event.pointerId !== adminViewport.pointerId) return;
    if (Math.hypot(event.clientX - adminViewport.startX, event.clientY - adminViewport.startY) > 4) adminViewport.dragMoved = true;
    adminViewport.panX = adminViewport.startPanX + (event.clientX - adminViewport.startX);
    adminViewport.panY = adminViewport.startPanY + (event.clientY - adminViewport.startY);
    invalidateMapFit();
    scheduleRender();
  });

  // A finger lifted (or cancelled): lifting one of two continues as a pan from where the other finger is now, so the map does not jump.
  function releasePointer(event) {
    if (!pointers.has(event.pointerId)) return;
    pointers.delete(event.pointerId);
    try { if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId); } catch {}
    saveViewport();
    if (pointers.size === 0) { adminViewport.gesture = false; endGesture(); scheduleRender(); return; }
    const [[id, point]] = [...pointers.entries()];
    pinch = null;
    beginDrag(id, point);
  }

  canvas.addEventListener("pointerup", releasePointer);
  canvas.addEventListener("pointercancel", releasePointer);
  canvas.addEventListener("lostpointercapture", releasePointer);

  canvas.addEventListener("click", (event) => {
    if (adminViewport.dragMoved) {
      adminViewport.dragMoved = false;
      return;
    }
    const point = eventCanvasPoint(canvas, event);
    const touch = event.pointerType === "touch" || event.pointerType === "pen";
    // Place report pins are drawn last, so they take the tap first.
    const pin = findReportPinAt(canvas, point.x, point.y, touch ? 20 : 14);
    if (pin) {
      _sheetOpener = null;
      closeTrackDetails();
      hideClickDetails();
      hideMovedDetails();
      selectedReportKey = pin.key;
      reportOpenedFromList = false;
      renderReportDetails(pin.key);
      render();
      document.getElementById("adminReportDetailsClose")?.focus();
      return;
    }
    const moved = findMovedTreeAt(canvas, point.x, point.y, touch ? 20 : 14);
    if (moved) {
      closeTrackDetails();
      hideClickDetails();
      hideReportDetails();
      selectedMovedKey = moved.target;
      movedOpenedFromList = false;
      renderMovedDetails(moved.target);
      render();
      document.getElementById("adminMovedDetailsClose")?.focus();
      return;
    }
    const bubble = findPlaceAt(canvas, point.x, point.y);
    if (bubble) {
      // Place bubbles win over a route line underneath them.
      _sheetOpener = null;
      closeTrackDetails();
      hideReportDetails();
      hideMovedDetails();
      selectedClickKey = bubble.key;
      renderClickDetails(selectedClickKey);
      render();
      const detailsClose = document.getElementById("adminClickDetailsClose");
      if (!document.getElementById("adminClickDetails")?.hidden) detailsClose?.focus();
      return;
    }
    if (viewMode !== "tracks" || activePage) return;
    const hit = findTrackAt(canvas, point.x, point.y, touch ? TRACK_TOLERANCE_TOUCH : TRACK_TOLERANCE_MOUSE);
    if (hit) { openTrackDetails(hit.uid, false, hit.walk); _sheetOpener = null; } // a map tap has no button to return to
  });
}

function filteredLocations() {
  const locs = allData.locations;
  if (!selectedUid) return locs;
  return locs.filter((e) => e.uid === selectedUid);
}

function filteredClicks() {
  const clicks = adminClickEvents();
  if (!selectedUid) return clicks;
  return clicks.filter((e) => e.uid === selectedUid);
}

let _locationsByUidCacheSource = null;
let _locationsByUidCache = null;
let _adminClickEventsCacheSource = null;
let _adminClickEventsCacheLocations = null;
let _adminClickEventsCache = null;

function eventTimeMs(event) {
  const time = Date.parse(event && event.ts);
  return Number.isFinite(time) ? time : null;
}

function locationsByUid() {
  if (_locationsByUidCacheSource === allData.locations && _locationsByUidCache) {
    return _locationsByUidCache;
  }

  const byUser = new Map();
  for (const event of allData.locations) {
    if (!event || event.uid == null || event.lat == null || event.lng == null) continue;
    if (!byUser.has(event.uid)) byUser.set(event.uid, []);
    byUser.get(event.uid).push({ ...event, _timeMs: eventTimeMs(event) });
  }
  for (const events of byUser.values()) {
    events.sort((a, b) => (a._timeMs ?? 0) - (b._timeMs ?? 0));
  }

  _locationsByUidCacheSource = allData.locations;
  _locationsByUidCache = byUser;
  return byUser;
}

function latLngFromKeys(event, latKeys, lngKeys) {
  for (let i = 0; i < latKeys.length; i += 1) {
    const lat = Number(event && event[latKeys[i]]);
    const lng = Number(event && event[lngKeys[i]]);
    if (Number.isFinite(lat) && Number.isFinite(lng)) return { lat, lng };
  }
  return null;
}

function nearestLocationForClick(event) {
  const userEvents = locationsByUid().get(event && event.uid);
  if (!userEvents || !userEvents.length) return null;

  const clickTime = eventTimeMs(event);
  if (clickTime == null) {
    const last = userEvents[userEvents.length - 1];
    return { lat: Number(last.lat), lng: Number(last.lng) };
  }

  let best = null;
  let bestDelta = Infinity;
  for (const location of userEvents) {
    if (location._timeMs == null) continue;
    const delta = Math.abs(location._timeMs - clickTime);
    if (delta < bestDelta) {
      best = location;
      bestDelta = delta;
    }
  }

  if (!best || bestDelta > 10 * 60 * 1000) return null;
  return { lat: Number(best.lat), lng: Number(best.lng) };
}

function clickLatLng(event) {
  return latLngFromKeys(event, ["targetLat", "itemLat", "lat"], ["targetLng", "itemLng", "lng"])
    || latLngFromKeys(event, ["userLat"], ["userLng"])
    || nearestLocationForClick(event);
}

function targetKey(target) {
  if (!target || typeof target !== "object") return "";
  return `${target.type || ""}:${target.id || target.name || ""}`;
}

function explicitClickMatchesTarget(clicks, location, target) {
  const key = targetKey(target);
  if (!key) return false;
  const locationTime = eventTimeMs(location);
  return clicks.some((click) => {
    if (!click || click.uid !== location.uid) return false;
    const clickKey = `${click.itemType || ""}:${click.itemId || click.itemName || ""}`;
    if (clickKey !== key) return false;
    const clickTime = eventTimeMs(click);
    return locationTime == null || clickTime == null || Math.abs(clickTime - locationTime) <= 2 * 60 * 1000;
  });
}

function navTargetClickEvents() {
  const clicks = Array.isArray(allData.clicks) ? allData.clicks : [];
  const derived = [];

  for (const [uid, events] of locationsByUid()) {
    let previousTargetKey = "";
    for (const event of events) {
      const target = event && event.navTarget;
      const key = targetKey(target);
      const targetLatLng = latLngFromKeys(target, ["targetLat", "lat"], ["targetLng", "lng"]);
      if (!key || !targetLatLng || key === previousTargetKey) continue;
      previousTargetKey = key;
      if (explicitClickMatchesTarget(clicks, event, target)) continue;

      derived.push({
        type: "click",
        uid,
        ts: event.ts,
        userLat: event.lat,
        userLng: event.lng,
        targetLat: targetLatLng.lat,
        targetLng: targetLatLng.lng,
        itemType: target.type || null,
        itemId: target.id || null,
        itemName: target.name || null,
        source: "navigation",
        derived: true,
      });
    }
  }

  return derived;
}

function adminClickEvents() {
  if (
    _adminClickEventsCacheSource === allData.clicks
    && _adminClickEventsCacheLocations === allData.locations
    && _adminClickEventsCache
  ) {
    return _adminClickEventsCache;
  }

  const explicit = Array.isArray(allData.clicks) ? allData.clicks : [];
  _adminClickEventsCacheSource = allData.clicks;
  _adminClickEventsCacheLocations = allData.locations;
  _adminClickEventsCache = explicit.concat(navTargetClickEvents());
  return _adminClickEventsCache;
}

function clickTargetKey(event) {
  if (!event || typeof event !== "object") return "";
  const type = event.itemType || event.type || "unknown";
  const id = event.itemId || event.itemName || `${event.targetLat || event.lat || ""},${event.targetLng || event.lng || ""}`;
  return `${type}:${id}`;
}

function clickTargetTitle(event) {
  return event?.itemName || event?.itemId || "Unknown target";
}

function clickTargetType(event) {
  const type = event?.itemType || "unknown";
  return type.charAt(0).toUpperCase() + type.slice(1);
}

function clickEventsForTarget(key) {
  return adminClickEvents().filter((event) => clickTargetKey(event) === key);
}

function clickTargetSummary(key) {
  const events = clickEventsForTarget(key);
  const sorted = [...events].sort((a, b) => (eventTimeMs(b) ?? 0) - (eventTimeMs(a) ?? 0));
  const first = sorted[0] || events[0] || null;
  return {
    key,
    first,
    events: sorted,
    totalClicks: events.length,
    uniqueUsers: new Set(events.map((event) => event.uid || "unknown")).size,
    explicitClicks: events.filter((event) => !event.derived).length,
    navigationClicks: events.filter((event) => event.derived || event.source === "navigation").length,
  };
}

// ---- Place bubbles: one circle per place, area following its taps ----

// Taps on the map: every tap with a position, inside the time range, for the chosen user. Aggregated per target key and cached per data, user and range.
let _placeCache = { clicks: null, locations: null, uid: null, range: "", places: [] };
function mapPlaces() {
  const clicks = adminClickEvents();
  const sig = rangeSignature();
  if (_placeCache.clicks === clicks && _placeCache.locations === allData.locations && _placeCache.uid === selectedUid && _placeCache.range === sig) return _placeCache.places;
  const taps = [];
  for (const event of clicks) {
    if (selectedUid && event.uid !== selectedUid) continue;
    const t = eventTimeMs(event);
    if (t != null && !timeVisible(t)) continue;
    if (t == null && tl.range) continue;
    const at = clickLatLng(event);
    if (!at) continue;
    taps.push({ key: clickTargetKey(event), name: clickTargetTitle(event), uid: event.uid, lat: at.lat, lng: at.lng, t });
  }
  const places = AdminTools.aggregatePlaces(taps);
  _placeCache = { clicks, locations: allData.locations, uid: selectedUid, range: sig, places };
  return places;
}

// Where each bubble sits on screen right now (busiest first).
let _bubbleLayout = { places: null, fit: null, list: [] };
function layoutBubbles(w, h) {
  const places = mapPlaces();
  if (!places.length) return [];
  const fit = mapFit(w, h);
  if (_bubbleLayout.places === places && _bubbleLayout.fit === fit) return _bubbleLayout.list;
  const max = places[0].taps;
  const list = places.map((p) => {
    const at = latLngToCanvas(p.lat, p.lng, w, h);
    return { place: p, x: at.x, y: at.y, r: AdminTools.bubbleRadius(p.taps, max, adminViewport.zoom) };
  });
  _bubbleLayout = { places, fit, list };
  return list;
}

// The bubble under a point: within its radius plus 6 px, nearest edge first.
function findPlaceAt(canvas, x, y) {
  const { width, height } = canvasCssSize(canvas);
  if (!width || !height) return null;
  let best = null;
  let bestGap = Infinity;
  for (const b of layoutBubbles(width, height)) {
    const gap = Math.hypot(b.x - x, b.y - y) - b.r;
    if (gap <= 6 && gap < bestGap) { best = b.place; bestGap = gap; }
  }
  return best;
}

// One time-sorted grouping of the pings by user, built once per load or filter change (not per frame, tap or list redraw):
// uid -> { walks: [[ping, ...], ...] (split at gaps over 30 minutes), events: all the user's usable pings oldest first, count (all pings), last (latest ts) }.
let _trackCache = { source: null, groups: null };
function resetDataCaches() {
  _trackCache = { source: null, groups: null };
  _locationsByUidCacheSource = null;
  _locationsByUidCache = null;
  _adminClickEventsCacheSource = null;
  _adminClickEventsCacheLocations = null;
  _adminClickEventsCache = null;
  // Everything derived from the pings goes too: the journeys and places built from them, route hit lists, painted layers (and their pixels), bubble layout and heat grid.
  _journeyCache = { locations: null, navigation: null, journeys: null };
  _placesCache = { clicks: null, journeys: null, rows: null };
  _hitTracks = { fit: null, locations: null, uid: null, sig: "", list: [] };
  _bubbleLayout = { places: null, fit: null, list: [] };
  _heatBuf = { lw: 0, lh: 0, grid: null, image: null };
  _walkTimesCache = new WeakMap();
  releaseMapCanvases();
  _heat = { key: "", locations: null, zoom: 0, panX: 0, panY: 0, canvas: null };
  _tracksLayer.canvas = null; _tracksLayer.key = ""; _tracksLayer.locations = null; _tracksLayer.sizeKey = "";
  _baseCache.canvas = null; _baseCache.key = ""; _baseCache.sizeKey = "";
}

// A page hides the map: free its offscreen canvases (a tall phone map is several megapixels each). They repaint when the map comes back.
function releaseMapCanvases() {
  for (const layer of [_baseCache, _tracksLayer, _heat]) {
    if (layer.canvas) { layer.canvas.width = 0; layer.canvas.height = 0; }
    layer.key = "";
    if ("sizeKey" in layer) layer.sizeKey = "";
  }
}

function trackGroups() {
  if (_trackCache.source === allData.locations && _trackCache.groups) return _trackCache.groups;
  const raw = new Map();
  const stats = new Map();
  for (const e of allData.locations) {
    if (!e) continue;
    if (!stats.has(e.uid)) stats.set(e.uid, { count: 0, last: e.ts });
    const st = stats.get(e.uid);
    st.count += 1;
    if (e.ts > st.last) st.last = e.ts;
    if (e.lat == null || e.lng == null) continue;
    if (!raw.has(e.uid)) raw.set(e.uid, []);
    raw.get(e.uid).push(e);
  }
  const groups = new Map();
  for (const [uid, st] of stats) {
    const walks = AdminTools.splitWalks(raw.get(uid) || []);
    groups.set(uid, { walks, events: walks.flat(), count: st.count, last: st.last });
  }
  _trackCache = { source: allData.locations, groups };
  return groups;
}

// The groups the map shows (the chosen user only, when one is chosen).
function visibleTrackGroups() {
  const groups = trackGroups();
  if (!selectedUid) return groups;
  return groups.has(selectedUid) ? new Map([[selectedUid, groups.get(selectedUid)]]) : new Map();
}

function walksFor(uid) {
  return visibleTrackGroups().get(uid)?.walks || [];
}

const walkSpan = (walk) => ({ start: Date.parse(walk[0].ts), end: Date.parse(walk[walk.length - 1].ts) });
// The walk overlapping the remembered span the most (a trimmed or extended walk still matches), or -1.
function walkIndexBySpan(walks, span) {
  if (!span) return -1;
  let best = -1;
  let bestOverlap = -1;
  walks.forEach((w, i) => {
    const s = walkSpan(w);
    const overlap = Math.min(s.end, span.end) - Math.max(s.start, span.start);
    if (overlap >= 0 && overlap > bestOverlap) { best = i; bestOverlap = overlap; }
  });
  return best;
}
// The walk the sheet shows: the remembered one, else the latest.
function shownWalkIndex(walks) {
  const found = walkIndexBySpan(walks, trackWalkSpan);
  return found >= 0 ? found : walks.length - 1;
}

// The walk whose start and stop are shown for a user: the open sheet's walk, otherwise their most recent.
function shownWalk(uid) {
  const walks = walksFor(uid);
  if (!walks.length) return null;
  if (uid === selectedTrackUid) return walks[shownWalkIndex(walks)];
  return walks[walks.length - 1];
}

// Which user's route, and which of their walks, lies under a point (canvas css px); null when none is within tolerance.
// Each walk is its own line (the same breaks the map draws), so the empty ground between two walks is never a hit.
let _hitTracks = { fit: null, locations: null, uid: null, sig: "", list: [] };
function findTrackAt(canvas, x, y, tolerance) {
  const { width, height } = canvasCssSize(canvas);
  if (!width || !height) return null;
  const fit = mapFit(width, height);
  const sig = rangeSignature();
  if (_hitTracks.fit !== fit || _hitTracks.locations !== allData.locations || _hitTracks.uid !== selectedUid || _hitTracks.sig !== sig) {
    const list = [];
    for (const [uid, group] of visibleTrackGroups()) {
      group.walks.forEach((walk, index) => {
        const wt = walkTimes(walk);
        if (tl.range && !walkVisible(wt)) return;
        walkXY(wt, fit);
        list.push({ uid, walk: index, n: wt.n, xs: wt.px, ys: wt.py, gaps: walkGaps(wt), bbox: wt.box });
      });
    }
    _hitTracks = { fit, locations: allData.locations, uid: selectedUid, sig, list };
  }
  const hit = AdminTools.nearestTrackAt(_hitTracks.list, x, y, tolerance);
  return hit ? { uid: hit.uid, walk: hit.walk } : null;
}

// The nearest named road or path within 80 m of a point, from the base map layers ("" when none is that close or the layers are not loaded).
function placeNameAt(lat, lng) {
  const p = projectLonLat(lng, lat);
  const reach = 80 / (111320 * Math.cos(lat * Math.PI / 180)); // metres to map units (degrees)
  let best = "";
  let bestDistance = reach;
  for (const features of [adminMap.roads, adminMap.paths]) {
    for (const f of features || []) {
      const box = f.bbox;
      if (!f.name || !box || p.x < box.minX - reach || p.x > box.maxX + reach || p.y < box.minY - reach || p.y > box.maxY + reach) continue;
      for (const segment of f.segments) {
        for (let i = 0; i + 1 < segment.length; i += 1) {
          const d = AdminTools.pointSegmentDistance(p.x, p.y, segment[i].x, segment[i].y, segment[i + 1].x, segment[i + 1].y);
          if (d < bestDistance) { bestDistance = d; best = f.name; }
        }
      }
    }
  }
  return best;
}

function drawTracks(ctx, w, h) {
  // One line per walk, so a long break never draws a false straight line between two walks (grouped and sorted once per load, see trackGroups).
  // The line also breaks wherever the pings jump (see AdminTools.implausibleHops). With a time range only the pings inside it are drawn (a break in the range breaks the line).
  const ranged = !!tl.range;
  const fit = mapFit(w, h);
  for (const [uid, { walks }] of visibleTrackGroups()) {
    const colour = mapInk(uid);
    const selected = selectedUid === uid;
    ctx.strokeStyle = selected ? colour : mapInkSoft(uid);
    ctx.lineWidth = selected ? 2.8 : 1.8;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.beginPath();
    for (const walk of walks) {
      const wt = walkXY(walkTimes(walk), fit);
      if (!walkNearScreen(wt, w, h)) continue;
      const gaps = walkGaps(wt);
      let pen = false;
      for (let i = 0; i < wt.n; i += 1) {
        if (ranged && !pingVisibleAt(wt, i)) { pen = false; continue; }
        if (pen && !gaps[i]) ctx.lineTo(wt.px[i], wt.py[i]); else ctx.moveTo(wt.px[i], wt.py[i]);
        pen = true;
      }
    }
    ctx.stroke();
    // A walk of one ping has no line: draw a small dot so it can be seen (and is what a tap on it hits).
    ctx.fillStyle = colour;
    for (const walk of walks) {
      if (walk.length !== 1) continue;
      const wt = walkXY(walkTimes(walk), fit);
      if (ranged && !pingVisibleAt(wt, 0)) continue;
      ctx.beginPath();
      ctx.arc(wt.px[0], wt.py[0], 3, 0, Math.PI * 2);
      ctx.fill();
    }

    // Direction arrows along each walk (every 5th point)
    for (const walk of walks) {
      const wt = walkXY(walkTimes(walk), fit);
      if (!walkNearScreen(wt, w, h)) continue;
      walk.forEach((e, i) => {
        if (i === 0 || i % 5 !== 0 || e.heading == null || (ranged && !pingVisibleAt(wt, i))) return;
        const rad = (e.heading - 90) * Math.PI / 180;
        const len = 6;
        ctx.save();
        ctx.translate(wt.px[i], wt.py[i]);
        ctx.rotate(rad);
        ctx.beginPath();
        ctx.moveTo(len, 0);
        ctx.lineTo(-len * 0.6, -len * 0.4);
        ctx.lineTo(-len * 0.6, len * 0.4);
        ctx.closePath();
        ctx.fillStyle = colour;
        ctx.fill();
        ctx.restore();
      });
    }
  }
}

// During a replay the routes sit back (30%) and are unchanged from frame to frame, so they are painted once to an offscreen layer and copied each frame.
const _tracksLayer = { canvas: null, key: "", locations: null, bounds: null, sizeKey: "", zoom: 1, panX: 0, panY: 0 };
function drawTracksLayer(ctx, w, h, dpr, pixelW, pixelH) {
  const sizeKey = [pixelW, pixelH, selectedUid || "", rangeSignature(), tl.mode].join("|");
  const key = `${sizeKey}|${adminViewport.zoom}|${adminViewport.panX}|${adminViewport.panY}`;
  const same = _tracksLayer.canvas && _tracksLayer.locations === allData.locations && _tracksLayer.bounds === adminMap.bounds;
  if (same && _tracksLayer.key !== key && _tracksLayer.sizeKey === sizeKey && mapInMotion()) {
    // Mid-gesture (a pan or pinch during a replay): move and scale the routes already painted, and repaint them once the map settles.
    const r = adminViewport.zoom / _tracksLayer.zoom;
    const cx = w / 2;
    const cy = h / 2;
    ctx.globalAlpha = 0.3;
    ctx.drawImage(_tracksLayer.canvas, cx + adminViewport.panX - r * (cx + _tracksLayer.panX), cy + adminViewport.panY - r * (cy + _tracksLayer.panY), w * r, h * r);
    ctx.globalAlpha = 1;
    return;
  }
  if (!same || _tracksLayer.key !== key) {
    const off = _tracksLayer.canvas || document.createElement("canvas");
    if (off.width !== pixelW || off.height !== pixelH) { off.width = pixelW; off.height = pixelH; }
    const octx = off.getContext("2d");
    octx.setTransform(1, 0, 0, 1, 0, 0);
    octx.clearRect(0, 0, off.width, off.height);
    octx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawTracks(octx, w, h);
    Object.assign(_tracksLayer, { canvas: off, key, locations: allData.locations, bounds: adminMap.bounds, sizeKey, zoom: adminViewport.zoom, panX: adminViewport.panX, panY: adminViewport.panY });
  }
  ctx.globalAlpha = 0.3;
  ctx.drawImage(_tracksLayer.canvas, 0, 0, w, h);
  ctx.globalAlpha = 1;
}

// ---- Heatmap: a smooth glowing density ----

const HEAT_CELL = 4; // css px per density cell (the density is computed at this low resolution and scaled up smooth)
let _heatLut = null;
// One hue: transparent, then the accent green, then a deep teal. No rainbow.
function heatRamp() {
  if (_heatLut) return _heatLut;
  const stops = [[0, 79, 201, 126, 0], [0.25, 79, 201, 126, 120], [0.6, 28, 150, 110, 195], [1, 6, 78, 92, 240]];
  const lut = new Uint8ClampedArray(256 * 4);
  for (let i = 0; i < 256; i += 1) {
    const t = i / 255;
    let k = 1;
    while (k < stops.length - 1 && t > stops[k][0]) k += 1;
    const [t0, ...c0] = stops[k - 1];
    const [t1, ...c1] = stops[k];
    const f = Math.min(1, Math.max(0, (t - t0) / (t1 - t0)));
    for (let c = 0; c < 4; c += 1) lut[i * 4 + c] = c0[c] + (c1[c] - c0[c]) * f;
  }
  _heatLut = lut;
  return lut;
}

const _kernels = new Map();
function heatKernel(radius) { // radial falloff weights, (2r+1)^2
  let k = _kernels.get(radius);
  if (!k) {
    const size = radius * 2 + 1;
    k = new Float32Array(size * size);
    for (let y = 0; y < size; y += 1) for (let x = 0; x < size; x += 1) {
      const d = Math.hypot(x - radius, y - radius) / (radius + 0.5);
      k[y * size + x] = d >= 1 ? 0 : (1 - d * d) ** 2;
    }
    _kernels.set(radius, k);
  }
  return k;
}

// Density cached per (data, user, time range, viewport); recomputed only when one of them changes.
let _heatBuf = { lw: 0, lh: 0, grid: null, image: null };
let _heat = { key: "", locations: null, zoom: 0, panX: 0, panY: 0, canvas: null };
function heatDensity(w, h) {
  const groups = visibleTrackGroups();
  const lw = Math.ceil(w / HEAT_CELL);
  const lh = Math.ceil(h / HEAT_CELL);
  const key = `${w}x${h}|${selectedUid || ""}|${rangeSignature()}`;
  const same = _heat.canvas && _heat.key === key && _heat.locations === allData.locations;
  if (same && _heat.zoom === adminViewport.zoom && _heat.panX === adminViewport.panX && _heat.panY === adminViewport.panY) return _heat;
  // While a finger or mouse (or a wheel) is moving the map, the picture just follows it (moved and scaled in drawHeatmap); the density is recomputed once it settles.
  if (same && mapInMotion()) return _heat;
  const radius = Math.max(2, Math.round(Math.min(40, Math.max(8, 12 * adminViewport.zoom ** 0.35)) / HEAT_CELL));
  const kernel = heatKernel(radius);
  const size = radius * 2 + 1;
  // The grid and image are reused while the size is unchanged (a big allocation otherwise, on every recompute).
  if (_heatBuf.lw !== lw || _heatBuf.lh !== lh) _heatBuf = { lw, lh, grid: new Float32Array(lw * lh), image: null };
  const grid = _heatBuf.grid;
  grid.fill(0);
  const fit = mapFit(w, h);
  for (const { events } of groups.values()) {
    for (const e of events) {
      const t = e._timeMs ?? Date.parse(e.ts);
      if (tl.range && !timeVisible(t)) continue;
      const world = projectLonLat(Number(e.lng), Number(e.lat));
      const cx = Math.round((world.x * fit.scale + fit.tx) / HEAT_CELL);
      const cy = Math.round((world.y * fit.scale + fit.ty) / HEAT_CELL);
      if (cx < -radius || cx >= lw + radius || cy < -radius || cy >= lh + radius) continue;
      for (let ky = 0; ky < size; ky += 1) {
        const gy = cy + ky - radius;
        if (gy < 0 || gy >= lh) continue;
        for (let kx = 0; kx < size; kx += 1) {
          const gx = cx + kx - radius;
          if (gx < 0 || gx >= lw) continue;
          grid[gy * lw + gx] += kernel[ky * size + kx];
        }
      }
    }
  }
  let max = 0;
  for (let i = 0; i < grid.length; i += 1) if (grid[i] > max) max = grid[i];
  const canvas = _heat.canvas || document.createElement("canvas");
  if (canvas.width !== lw || canvas.height !== lh) { canvas.width = lw; canvas.height = lh; }
  const hctx = canvas.getContext("2d");
  const image = _heatBuf.image || (_heatBuf.image = hctx.createImageData(lw, lh));
  image.data.fill(0);
  if (max > 0) {
    const lut = heatRamp();
    for (let i = 0; i < grid.length; i += 1) {
      const t = grid[i] / max;
      if (t < 0.01) continue;
      const li = Math.round(Math.min(1, t ** 0.65) * 255) * 4;
      image.data[i * 4] = lut[li];
      image.data[i * 4 + 1] = lut[li + 1];
      image.data[i * 4 + 2] = lut[li + 2];
      image.data[i * 4 + 3] = lut[li + 3];
    }
  }
  hctx.putImageData(image, 0, 0);
  _heat = { key, locations: allData.locations, zoom: adminViewport.zoom, panX: adminViewport.panX, panY: adminViewport.panY, canvas };
  return _heat;
}

function drawHeatmap(ctx, w, h) {
  if (!allData.locations.length) return;
  const heat = heatDensity(w, h);
  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  // Exact when the view matches; while it moves, the cached density is scaled about the centre and shifted by how far the view has moved (the map's own transform).
  const r = adminViewport.zoom / heat.zoom;
  const cx = w / 2;
  const cy = h / 2;
  ctx.drawImage(heat.canvas, cx + adminViewport.panX - r * (cx + heat.panX), cy + adminViewport.panY - r * (cy + heat.panY), heat.canvas.width * HEAT_CELL * r, heat.canvas.height * HEAT_CELL * r);
  ctx.restore();
}

const BUBBLE_LABELS = 6; // the busiest places in view get a name

function drawPlaceBubbles(ctx, w, h) {
  const bubbles = layoutBubbles(w, h).filter((b) => b.x > -b.r && b.x < w + b.r && b.y > -b.r && b.y < h + b.r);
  if (!bubbles.length) return;
  ctx.save();
  // Largest first, so a small bubble is never hidden under a big one.
  for (const b of bubbles) {
    const selected = b.place.key === selectedClickKey;
    ctx.beginPath();
    ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2);
    ctx.fillStyle = selected ? "rgba(245, 158, 11, 0.85)" : "rgba(245, 158, 11, 0.62)";
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = "#ffffff";
    ctx.stroke();
    ctx.beginPath(); // a thin dark outer edge keeps the bubble 3:1 against the pale map
    ctx.arc(b.x, b.y, b.r + 1.5, 0, Math.PI * 2);
    ctx.lineWidth = selected ? 2 : 1;
    ctx.strokeStyle = selected ? "#3b2a00" : "rgba(92, 56, 0, 0.7)";
    ctx.stroke();
  }
  // Labels for the busiest few in view; a label that would overlap an earlier one is skipped.
  ctx.font = "600 11px system-ui, sans-serif";
  ctx.textBaseline = "middle";
  const taken = [];
  let shown = 0;
  for (const b of bubbles) {
    if (shown >= BUBBLE_LABELS) break;
    if (b.x < 0 || b.x > w || b.y < 0 || b.y > h) continue;
    const name = String(b.place.name || "");
    if (!name) continue;
    const text = name.length > 24 ? `${name.slice(0, 23)}…` : name;
    const width = ctx.measureText(text).width;
    const box = { x: b.x + b.r + 4, y: b.y - 7, w: width, h: 14 };
    if (box.x + box.w > w) box.x = b.x - b.r - 4 - width;
    if (taken.some((o) => box.x < o.x + o.w && box.x + box.w > o.x && box.y < o.y + o.h && box.y + box.h > o.y)) continue;
    taken.push(box);
    shown += 1;
    ctx.lineWidth = 3;
    ctx.strokeStyle = "rgba(255, 255, 255, 0.92)";
    ctx.lineJoin = "round";
    ctx.strokeText(text, box.x, b.y);
    ctx.fillStyle = "#3b2a00";
    ctx.fillText(text, box.x, b.y);
  }
  ctx.restore();
}

// ---- Reports layer: one diamond per place with reports (GET /api/admin/reports) ----

const REPORT_STATUS_TEXT = { questioned: "Questioned", verified: "Verified", new: "New place", "new-confirmed": "New place, confirmed", conflict: "Conflicting reports", reported: "Reported" };
const REPORT_OUTCOME_TEXT = { accepted: "Accepted", pending: "Waiting for more reports", conflicting: "Conflicting, held for review" };
const REPORT_TYPE_TEXT = { CLOSED: "Closed", MOVED: "Moved", RENAMED: "Name changed", DETAILS_CHANGED: "Wrong details", WRONG_CATEGORY: "Wrong type", OPEN_CONFIRMED: "Confirmed open", NEW_PLACE: "Missing place" };
const REPORT_PIN_COLOURS = { accepted: "#ff8a5c", pending: "#8ec5ff", conflicting: "#e58bff" };
const REPORTS_STALE_MS = 5 * 60 * 1000; // switching the layer on again after this long asks the server again
let adminReports = { on: false, status: "idle", pins: [], unplaced: 0, truncated: 0, retrying: false, generatedAt: 0, loadedAt: 0 }; // status: idle | loading | loaded | failed
let selectedReportKey = null;
let reportOpenedFromList = false; // so closing the sheet hands focus back to the list button that opened it

const reportPlural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

function reportsNoteText() {
  const r = adminReports;
  if (!r.on) return "";
  if (r.status === "loading") return r.retrying ? "Retrying…" : "Loading place reports…";
  if (r.status === "failed") return "Couldn't load place reports.";
  const missing = r.unplaced ? reportPlural(r.unplaced, "place has", "places have") + " reports but no known position" : "";
  if (!r.pins.length && !r.unplaced) return "No place reports yet.";
  const older = r.truncated ? ` Showing the most recent ${r.pins.length}; ${r.truncated} older not shown.` : "";
  if (!r.pins.length) return `${missing}, so none are shown.${older}`;
  const other = r.unplaced ? ` ${reportPlural(r.unplaced, "other place has", "other places have")} reports but no known position.` : "";
  return `${reportPlural(r.pins.length, "place", "places")} with reports shown.${other}${older}`;
}

// The keyboard and screen-reader route to the pins: the same sheet a tap on the canvas opens.
function reportPinLabel(pin) {
  return `${REPORT_STATUS_TEXT[pin.status] || "Place report"}: ${REPORT_TYPE_TEXT[pin.st] || "place report"} (${pin.key})`;
}

// Rows are built when the disclosure is opened (and kept current while it is open), never for a closed list.
function fillReportsList(force = false) {
  const box = document.getElementById("adminReportsListBox");
  const list = document.getElementById("adminReportsList");
  if (!box || !list || (!box.open && force !== true) || box.hidden) return;
  const stamp = `${adminReports.loadedAt}:${adminReports.pins.length}`;
  if (list.dataset.generated === stamp && list.children.length === adminReports.pins.length) return;
  list.dataset.generated = stamp;
  list.textContent = "";
  for (const pin of adminReports.pins) {
    const li = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.reportKey = pin.key;
    button.textContent = reportPinLabel(pin);
    li.appendChild(button);
    list.appendChild(li);
  }
}

// A short spoken-only message in its own live region (the layer note's own words never change for it); it clears itself,
// and when a report is opened or the sheet closes, so it can neither linger over a sheet nor clear a newer message early.
let reportsNoticeTimer = null;
function setReportsNotice(text) {
  clearTimeout(reportsNoticeTimer);
  reportsNoticeTimer = null;
  const el = document.getElementById("adminReportsNotice");
  if (!el) return;
  el.textContent = text;
  if (text) reportsNoticeTimer = setTimeout(() => setReportsNotice(""), 4000);
}

function syncReportsList() {
  const box = document.getElementById("adminReportsListBox");
  const list = document.getElementById("adminReportsList");
  if (!box || !list) return;
  const show = adminReports.on && adminReports.status === "loaded" && adminReports.pins.length > 0;
  box.hidden = !show;
  if (!show) { list.textContent = ""; delete list.dataset.generated; return; }
  const summary = document.getElementById("adminReportsListSummary");
  if (summary) summary.textContent = `Place list (${adminReports.pins.length})`;
  fillReportsList();
}

// A phone sheet sits below the legend, the layers group and a showing layer note: measure the real bottom of those
// (they change with the note, the list and the width) and hand it to the CSS, rather than guessing a fixed offset.
function syncSheetClearance() {
  const area = document.querySelector(".admin-map-area");
  if (!area) return;
  const top = area.getBoundingClientRect().top;
  let bottom = 0;
  for (const el of [document.querySelector(".admin-map-tools"), document.querySelector(".admin-map-side"), document.querySelector("#adminLayerNote:not(.is-idle)")]) {
    const rect = el && el.getBoundingClientRect();
    if (rect && rect.width > 2 && rect.height > 2) bottom = Math.max(bottom, rect.bottom - top);
  }
  area.style.setProperty("--admin-sheet-top", `${Math.ceil(bottom)}px`);
}

// The toggle's pressed state, the note (a live region, written only when its words change), the Retry button, the list and the legend rows.
function syncReportsUi() {
  const r = adminReports;
  document.getElementById("reportsToggleBtn")?.setAttribute("aria-pressed", String(r.on));
  document.querySelectorAll(".admin-legend-report").forEach((row) => { row.hidden = !r.on; });
  const text = reportsNoteText();
  setStatusText(document.getElementById("adminReportsNote"), text);
  document.getElementById("adminReportsNoteBox")?.classList.toggle("is-idle", !text);
  const retry = document.getElementById("adminReportsRetry");
  if (retry) {
    // Stays in place (aria-disabled, not removed) while retrying, so keyboard focus is never lost.
    const hide = !(r.on && (r.status === "failed" || (r.status === "loading" && r.retrying)));
    if (hide && document.activeElement === retry) document.getElementById("reportsToggleBtn")?.focus(); // never drop focus to the page body
    retry.hidden = hide;
    retry.setAttribute("aria-disabled", String(r.status === "loading"));
  }
  syncReportsList();
  syncSheetClearance();
}

function drawReportPins(ctx, w, h) {
  if (!adminReports.on || adminReports.status !== "loaded") return;
  ctx.save();
  for (const pin of adminReports.pins) {
    const { x, y } = latLngToCanvas(pin.lat, pin.lon, w, h);
    const selected = pin.key === selectedReportKey;
    const r = selected ? 9 : 6.5;
    ctx.shadowColor = "rgba(0, 0, 0, 0.6)";
    ctx.shadowBlur = selected ? 8 : 4;
    ctx.beginPath();
    // A shape per outcome, so colour is not the only cue: diamond accepted, square waiting, triangle conflicting.
    if (pin.outcome === "conflicting") {
      ctx.moveTo(x, y - r); ctx.lineTo(x + r, y + r * 0.8); ctx.lineTo(x - r, y + r * 0.8);
    } else if (pin.outcome === "pending") {
      const q = r * 0.8; ctx.rect(x - q, y - q, q * 2, q * 2);
    } else {
      ctx.moveTo(x, y - r); ctx.lineTo(x + r, y); ctx.lineTo(x, y + r); ctx.lineTo(x - r, y);
    }
    ctx.closePath();
    ctx.fillStyle = REPORT_PIN_COLOURS[pin.outcome] || REPORT_PIN_COLOURS.pending;
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.lineWidth = selected ? 3 : 1.5;
    ctx.strokeStyle = "rgba(255, 255, 255, 0.96)";
    ctx.stroke();
  }
  ctx.restore();
}

function findReportPinAt(canvas, x, y, reach = 14) {
  if (!adminReports.on || adminReports.status !== "loaded") return null;
  const { width, height } = canvasCssSize(canvas);
  if (!width || !height) return null;
  let best = null;
  let bestDistance = Infinity;
  for (const pin of adminReports.pins) {
    const point = latLngToCanvas(pin.lat, pin.lon, width, height);
    const distance = Math.hypot(point.x - x, point.y - y);
    if (distance <= reach && distance < bestDistance) { best = pin; bestDistance = distance; }
  }
  return best;
}

function renderReportDetails(key) {
  setReportsNotice("");
  const panel = document.getElementById("adminReportDetails");
  const body = document.getElementById("adminReportDetailsBody");
  const pin = adminReports.pins.find((p) => p.key === key);
  if (!panel || !body) return;
  if (!pin) { hideReportDetails(); return; }
  const row = (label, value) => `<div class="admin-click-meta-row"><dt class="admin-click-meta-label">${escapeHtml(label)}</dt><dd class="admin-click-meta-value">${escapeHtml(value)}</dd></div>`;
  body.innerHTML = `
    <h2 id="adminReportDetailsTitle" class="admin-click-title">Place report: ${escapeHtml(REPORT_STATUS_TEXT[pin.status] || "Reported")}</h2>
    <p class="admin-click-subtitle">${escapeHtml(REPORT_TYPE_TEXT[pin.st] || "Place report")}</p>
    <dl class="admin-click-meta">
      ${row("Outcome", REPORT_OUTCOME_TEXT[pin.outcome] || pin.outcome)}
      ${row("Reporters nearby", String(pin.n))}
      ${row("Last reported", pin.t ? formatEventTime(new Date(pin.t).toISOString()) : "Unknown time")}
      ${row("Place ID", pin.key)}
    </dl>
  `;
  panel.hidden = false;
}

function hideReportDetails() {
  setReportsNotice("");
  const key = selectedReportKey;
  selectedReportKey = null;
  const panel = document.getElementById("adminReportDetails");
  if (panel) {
    if (panel.contains(document.activeElement)) {
      let opener = reportOpenedFromList && key ? document.querySelector(`#adminReportsList [data-report-key="${CSS.escape(key)}"]`) : null;
      if (opener && !opener.closest("details")?.open) opener = document.getElementById("adminReportsListSummary"); // the list was folded
      (opener || sheetReturnTarget())?.focus();
    }
    panel.hidden = true;
  }
  reportOpenedFromList = false;
  render();
}

// Back to the default (off, nothing kept): a new sign-in never sees the last session's pins.
function resetReportsLayer() {
  setReportsNotice("");
  adminReports = { on: false, status: "idle", pins: [], unplaced: 0, truncated: 0, retrying: false, generatedAt: 0, loadedAt: 0 };
  selectedReportKey = null;
  const panel = document.getElementById("adminReportDetails");
  if (panel) panel.hidden = true;
  const body = document.getElementById("adminReportDetailsBody");
  if (body) body.textContent = "";
  syncReportsUi();
}

// ---- Trees in the wrong place layer: the register spot, the reported spot and a line between them (the `moved` rows of GET /api/admin/reports) ----

const MOVED_COLOURS = { confirmed: "#2ec4b6", unconfirmed: "#ffd23f" };
const MOVED_DASH_UNCONFIRMED = [6, 4];
const MOVED_DASH_NONE = [];
const MOVED_ORDER_TEXT = { distance: "Sorted by distance, furthest first", recent: "Sorted by last reported, newest first" };
const EMPTY_MOVED = () => ({ on: false, status: "idle", rows: [], ordered: [], order: "distance", retrying: false, generatedAt: 0, loadedAt: 0 }); // status: idle | loading | loaded | failed
let adminMoved = EMPTY_MOVED();
let selectedMovedKey = null;
let movedOpenedFromList = false; // so closing the sheet hands focus back to the list button that opened it

function movedNoteText() {
  const m = adminMoved;
  if (!m.on) return "";
  if (m.status === "loading") return m.retrying ? "Retrying…" : "Loading trees reported in the wrong place…";
  if (m.status === "failed") return "Couldn't load the trees reported in the wrong place.";
  if (!m.rows.length) return "No trees reported in the wrong place yet.";
  const capped = m.rows.length >= 2000 ? " Showing the 2000 most recent." : "";
  return `${reportPlural(m.rows.length, "tree", "trees")} reported in the wrong place.${capped}`;
}

const movedLabel = (row) => row.tag || row.target;
const movedMapsUrl = (lat, lon) => `https://maps.google.com/?q=${lat.toFixed(6)},${lon.toFixed(6)}`;
// The public map opens a register tree by its record number: "tree:123" is /nearby#tree=r123 (the Community screen builds the same link).
function movedPublicHref(row) {
  const m = /^tree:(.+)$/.exec(row.target);
  const key = m ? m[1].toLowerCase().replace(/[^a-z0-9]/g, "") : "";
  return key ? `/nearby#tree=r${key}` : "";
}
const movedDate = (t) => (t ? new Date(t).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "Unknown");

function setMovedNotice(text) {
  const el = document.getElementById("adminMovedNotice");
  if (el) el.textContent = text;
}

// Rows are built when the list is opened (and kept current while open), never for a closed list.
function fillMovedList(force = false) {
  const box = document.getElementById("adminMovedListBox");
  const list = document.getElementById("adminMovedList");
  if (!box || !list || (!box.open && force !== true) || box.hidden) return;
  const stamp = `${adminMoved.loadedAt}:${adminMoved.order}:${adminMoved.ordered.length}`;
  if (list.dataset.generated === stamp && list.children.length === adminMoved.ordered.length) return;
  const keep = document.activeElement && list.contains(document.activeElement) ? document.activeElement.dataset.movedKey : null;
  list.dataset.generated = stamp;
  list.textContent = "";
  const frag = document.createDocumentFragment();
  for (const row of adminMoved.ordered) {
    const tr = document.createElement("tr");
    const th = document.createElement("th");
    th.scope = "row";
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.movedKey = row.target;
    button.textContent = movedLabel(row);
    th.appendChild(button);
    tr.appendChild(th);
    for (const text of [AdminTools.formatDistance(row.d), String(row.n), String(row.mv), movedDate(row.t)]) {
      const td = document.createElement("td");
      td.textContent = text;
      tr.appendChild(td);
    }
    frag.appendChild(tr);
  }
  list.appendChild(frag);
  if (keep) list.querySelector(`[data-moved-key="${CSS.escape(keep)}"]`)?.focus();
}

function syncMovedList() {
  const box = document.getElementById("adminMovedListBox");
  const list = document.getElementById("adminMovedList");
  if (!box || !list) return;
  const show = adminMoved.on && adminMoved.status === "loaded" && adminMoved.rows.length > 0;
  box.hidden = !show;
  if (!show) { list.textContent = ""; delete list.dataset.generated; return; }
  const summary = document.getElementById("adminMovedListSummary");
  if (summary) summary.textContent = `Moved trees list (${adminMoved.rows.length})`;
  const order = document.getElementById("adminMovedOrder");
  if (order) order.textContent = MOVED_ORDER_TEXT[adminMoved.order];
  fillMovedList();
}

function syncMovedUi() {
  const m = adminMoved;
  document.getElementById("movedToggleBtn")?.setAttribute("aria-pressed", String(m.on));
  document.querySelectorAll(".admin-legend-moved").forEach((row) => { row.hidden = !m.on; });
  const text = movedNoteText();
  setStatusText(document.getElementById("adminMovedNote"), text);
  document.getElementById("adminMovedNoteBox")?.classList.toggle("is-idle", !text);
  const retry = document.getElementById("adminMovedRetry");
  if (retry) {
    const hide = !(m.on && (m.status === "failed" || (m.status === "loading" && m.retrying)));
    if (hide && document.activeElement === retry) document.getElementById("movedToggleBtn")?.focus(); // never drop focus to the page body
    retry.hidden = hide;
    retry.setAttribute("aria-disabled", String(m.status === "loading"));
  }
  const fit = document.getElementById("adminMovedFit");
  if (fit) {
    const hide = !(m.on && m.status === "loaded" && m.rows.length > 0);
    if (hide && document.activeElement === fit) document.getElementById("movedToggleBtn")?.focus();
    fit.hidden = hide;
  }
  syncMovedList();
  syncSheetClearance();
}

// Every tree in the wrong place in view at once.
function fitMovedTrees() {
  const box = AdminTools.movedWorldBox(adminMoved.rows);
  const canvas = document.getElementById("adminCanvas");
  if (!box || !canvas) return;
  const { width, height } = canvasCssSize(canvas);
  if (!width || !height) return;
  const fit = mapFit(width, height);
  const z = adminViewport.zoom;
  const base = { scale: fit.scale / z, tx: (fit.tx - (width / 2) * (1 - z) - adminViewport.panX) / z, ty: (fit.ty - (height / 2) * (1 - z) - adminViewport.panY) / z };
  const view = AdminTools.viewportForBox(box, { width, height }, base, { min: MIN_MAP_ZOOM, max: MAX_MAP_ZOOM });
  adminViewport.zoom = view.zoom;
  adminViewport.panX = view.panX;
  adminViewport.panY = view.panY;
  invalidateMapFit();
  saveViewport();
  scheduleRender();
  setMovedNotice(`Showing all ${reportPlural(adminMoved.rows.length, "tree", "trees")} on the map.`);
}

function drawMovedTrees(ctx, w, h) {
  if (!adminMoved.on || adminMoved.status !== "loaded") return;
  const fit = mapFit(w, h);
  const rows = adminMoved.rows;
  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (let i = 0; i < rows.length; i += 1) {
    const r = rows[i];
    const ax = r.wax * fit.scale + fit.tx; const ay = r.way * fit.scale + fit.ty;
    const bx = r.wbx * fit.scale + fit.tx; const by = r.wby * fit.scale + fit.ty;
    if ((ax < -20 && bx < -20) || (ax > w + 20 && bx > w + 20) || (ay < -20 && by < -20) || (ay > h + 20 && by > h + 20)) continue;
    const selected = r.target === selectedMovedKey;
    const colour = r.mv > 0 ? MOVED_COLOURS.confirmed : MOVED_COLOURS.unconfirmed;
    const dash = r.mv > 0 ? MOVED_DASH_NONE : MOVED_DASH_UNCONFIRMED;
    const len = Math.hypot(bx - ax, by - ay);
    const ux = len ? (bx - ax) / len : 0;
    const uy = len ? (by - ay) / len : 0;
    // The line, over a pale halo so it reads on any base layer.
    ctx.setLineDash(dash);
    ctx.lineWidth = selected ? 5.5 : 4;
    ctx.strokeStyle = "rgba(0, 0, 0, 0.55)";
    ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke();
    ctx.lineWidth = selected ? 3 : 2;
    ctx.strokeStyle = colour;
    ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke();
    ctx.setLineDash(MOVED_DASH_NONE);
    // Arrow head just short of the reported spot, when the line is long enough to show one.
    if (len >= 18) {
      const tx = bx - ux * 7; const ty = by - uy * 7;
      ctx.beginPath();
      ctx.moveTo(tx, ty);
      ctx.lineTo(tx - ux * 9 - uy * 5, ty - uy * 9 + ux * 5);
      ctx.lineTo(tx - ux * 9 + uy * 5, ty - uy * 9 - ux * 5);
      ctx.closePath();
      ctx.fillStyle = colour;
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.strokeStyle = "rgba(0, 0, 0, 0.7)";
      ctx.stroke();
    }
    // The register spot is hollow, the reported spot is filled.
    const rr = selected ? 6.5 : 5;
    ctx.beginPath(); ctx.arc(ax, ay, rr, 0, Math.PI * 2);
    ctx.lineWidth = 4.5; ctx.strokeStyle = "rgba(0, 0, 0, 0.55)"; ctx.stroke();
    ctx.lineWidth = selected ? 3 : 2; ctx.strokeStyle = colour; ctx.stroke();
    ctx.beginPath(); ctx.arc(bx, by, selected ? 7.5 : 6, 0, Math.PI * 2);
    ctx.fillStyle = colour; ctx.fill();
    ctx.lineWidth = selected ? 3 : 1.5; ctx.strokeStyle = "rgba(255, 255, 255, 0.96)"; ctx.stroke();
  }
  ctx.restore();
}

function findMovedTreeAt(canvas, x, y, reach = 14) {
  if (!adminMoved.on || adminMoved.status !== "loaded") return null;
  const { width, height } = canvasCssSize(canvas);
  if (!width || !height) return null;
  return AdminTools.nearestMovedAt(adminMoved.rows, mapFit(width, height), x, y, reach);
}

function renderMovedDetails(key) {
  setMovedNotice("");
  const panel = document.getElementById("adminMovedDetails");
  const body = document.getElementById("adminMovedDetailsBody");
  const row = adminMoved.rows.find((r) => r.target === key);
  if (!panel || !body) return;
  if (!row) { hideMovedDetails(); return; }
  const coords = (lat, lon) => `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
  const where = (label, lat, lon, linkName) => `<div class="admin-click-meta-row"><dt class="admin-click-meta-label">${escapeHtml(label)}</dt><dd class="admin-click-meta-value">${escapeHtml(coords(lat, lon))} · <a href="${escapeHtml(movedMapsUrl(lat, lon))}" target="_blank" rel="noopener noreferrer" aria-label="${escapeHtml(linkName)}">Open in Maps</a></dd></div>`;
  const plain = (label, value) => `<div class="admin-click-meta-row"><dt class="admin-click-meta-label">${escapeHtml(label)}</dt><dd class="admin-click-meta-value">${escapeHtml(value)}</dd></div>`;
  const publicHref = movedPublicHref(row);
  body.innerHTML = `
    <h2 id="adminMovedDetailsTitle" class="admin-click-title">Tree in the wrong place: ${escapeHtml(movedLabel(row))}</h2>
    <p class="admin-click-subtitle">${escapeHtml(AdminTools.formatDistance(row.d))} from the register spot, ${row.mv > 0 ? "confirmed at the reported spot" : "not yet confirmed at the reported spot"}</p>
    <dl class="admin-click-meta">
      ${where("Register spot", row.tlat, row.tlon, "Open the register spot in Maps")}
      ${where("Reported spot", row.lat, row.lon, "Open the reported spot in Maps")}
      ${plain("Distance", AdminTools.formatDistance(row.d))}
      ${plain("People who reported it moved", String(row.n))}
      ${plain("Confirmed at the reported spot", String(row.mv))}
      ${plain("Last reported", row.t ? formatEventTime(new Date(row.t).toISOString()) : "Unknown time")}
      ${plain("Tree ID", row.target)}
    </dl>
    ${publicHref ? `<p><a href="${escapeHtml(publicHref)}" target="_blank" rel="noopener noreferrer">View this tree on the public map</a></p>` : ""}
  `;
  panel.hidden = false;
}

function hideMovedDetails() {
  setMovedNotice("");
  const key = selectedMovedKey;
  selectedMovedKey = null;
  const panel = document.getElementById("adminMovedDetails");
  if (panel) {
    if (panel.contains(document.activeElement)) {
      let opener = movedOpenedFromList && key ? document.querySelector(`#adminMovedList [data-moved-key="${CSS.escape(key)}"]`) : null;
      if (opener && !opener.closest("details")?.open) opener = document.getElementById("adminMovedListSummary"); // the list was folded
      (opener || document.getElementById("adminCanvas"))?.focus();
    }
    panel.hidden = true;
  }
  movedOpenedFromList = false;
  render();
}

// Back to the default (off, nothing kept): a new sign-in never sees the last session's trees.
function resetMovedLayer() {
  setMovedNotice("");
  adminMoved = EMPTY_MOVED();
  selectedMovedKey = null;
  const panel = document.getElementById("adminMovedDetails");
  if (panel) panel.hidden = true;
  const body = document.getElementById("adminMovedDetailsBody");
  if (body) body.textContent = "";
  syncMovedUi();
}

// The marker colours are CSS tokens (--track-start, --track-stop) so the canvas and the legend cannot drift apart.
let _trackColours = null;
function trackMarkerColours() {
  if (!_trackColours) {
    const css = getComputedStyle(document.documentElement);
    _trackColours = { start: css.getPropertyValue("--track-start").trim() || "#1fa855", stop: css.getPropertyValue("--track-stop").trim() || "#e5383b", outline: css.getPropertyValue("--text-hi").trim() || "#ffffff" };
  }
  return _trackColours;
}

// Start (green circle) and stop (red square) of the selected user's track and of the track whose sheet is open. Different shapes, so colour is not the only cue.
function drawTrackEnds(ctx, w, h) {
  const uids = new Set([selectedUid, selectedTrackUid].filter(Boolean));
  for (const uid of uids) {
    const summary = AdminTools.summariseTrack(shownWalk(uid));
    if (!summary) continue;
    const start = latLngToCanvas(summary.start.lat, summary.start.lng, w, h);
    const stop = latLngToCanvas(summary.stop.lat, summary.stop.lng, w, h);
    ctx.save();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = trackMarkerColours().outline;
    ctx.shadowColor = "rgba(0, 0, 0, 0.6)";
    ctx.shadowBlur = 4;
    if (summary.count > 1) { // a walk of one ping is only a start: the square would sit under the circle
      ctx.fillStyle = trackMarkerColours().stop;
      ctx.beginPath();
      ctx.rect(stop.x - 7, stop.y - 7, 14, 14);
      ctx.fill();
      ctx.stroke();
    }
    ctx.fillStyle = trackMarkerColours().start;
    ctx.beginPath();
    ctx.arc(start.x, start.y, 8, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }
}

function drawCurrentPositions(ctx, w, h) {
  // Show last known position for each user (or selected user)
  const byUser = new Map();
  for (const e of allData.locations) {
    if (!selectedUid || e.uid === selectedUid) {
      if (!byUser.has(e.uid) || e.ts > byUser.get(e.uid).ts) {
        byUser.set(e.uid, e);
      }
    }
  }
  for (const [uid, e] of byUser) {
    if (e.lat == null || e.lng == null) continue;
    const { x, y } = latLngToCanvas(e.lat, e.lng, w, h);
    const colour = mapInk(uid);
    const isSelected = uid === selectedUid;
    ctx.beginPath();
    ctx.arc(x, y, isSelected ? 7 : 5, 0, Math.PI * 2);
    ctx.fillStyle = colour;
    ctx.fill();
    ctx.strokeStyle = "#fff";
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }
}

// ---- Timeline and replay ----
// A strip along the bottom of the map: activity per day (or per half hour of the day in One day mode), a two-handle range that filters
// what the map draws, and a replay in which each walker is a dot moving along their route with a short fading trail.

const TL_TRAIL_MS = 10 * 60 * 1000;
const TL_HOUR = 3600000;
const TL_DAY = 24 * 60 * 60 * 1000;

// Per-walk typed arrays of times and positions, built once per data load (the walk arrays come from the cached track groups).
let _walkTimesCache = new WeakMap();
function walkTimes(walk) {
  let wt = _walkTimesCache.get(walk);
  if (!wt) { wt = AdminTools.buildWalkTimes(walk); _walkTimesCache.set(walk, wt); }
  return wt;
}
function walkTod(wt) {
  if (!wt.tod) {
    wt.tod = new Float64Array(wt.n);
    for (let i = 0; i < wt.n; i += 1) wt.tod[i] = AdminTools.timeOfDayMs(wt.t[i]);
  }
  return wt.tod;
}
function pingVisibleAt(wt, i) {
  if (!tl.range) return true;
  return AdminTools.inRange(tl.mode === "day" ? walkTod(wt)[i] : wt.t[i], tl.range);
}
// Drawing geometry per walk, built lazily and reused: the hops where the line breaks (jumps and impossible speeds), the world coordinates (once),
// and the canvas px for the current view (refilled in place only when the view changes, so panning and hovering allocate nothing per ping).
function walkGaps(wt) {
  return wt.gaps || (wt.gaps = AdminTools.implausibleHops(wt));
}
function walkXY(wt, fit) {
  if (!wt.wx) {
    wt.wx = new Float64Array(wt.n);
    wt.wy = new Float64Array(wt.n);
    wt.px = new Float32Array(wt.n);
    wt.py = new Float32Array(wt.n);
    wt.box = { minX: 0, maxX: 0, minY: 0, maxY: 0 };
    for (let i = 0; i < wt.n; i += 1) { const p = projectLonLat(wt.lng[i], wt.lat[i]); wt.wx[i] = p.x; wt.wy[i] = p.y; }
  }
  if (wt.pfit !== fit) {
    let minX = Infinity; let maxX = -Infinity; let minY = Infinity; let maxY = -Infinity;
    for (let i = 0; i < wt.n; i += 1) {
      const x = wt.wx[i] * fit.scale + fit.tx;
      const y = wt.wy[i] * fit.scale + fit.ty;
      wt.px[i] = x; wt.py[i] = y;
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
    }
    wt.box.minX = minX; wt.box.maxX = maxX; wt.box.minY = minY; wt.box.maxY = maxY;
    wt.pfit = fit;
  }
  return wt;
}
const walkNearScreen = (wt, w, h, pad = 24) => wt.box.maxX >= -pad && wt.box.minX <= w + pad && wt.box.maxY >= -pad && wt.box.minY <= h + pad;

function walkVisible(wt) {
  if (!tl.range) return wt.n > 0;
  for (let i = 0; i < wt.n; i += 1) if (pingVisibleAt(wt, i)) return true;
  return false;
}

// The loaded window's first and last day (local midnights), from every ping and tap; null with no data.
let _tlBoundsCache = { locations: null, clicks: null, value: null };
function tlBounds() {
  if (_tlBoundsCache.locations === allData.locations && _tlBoundsCache.clicks === allData.clicks) return _tlBoundsCache.value;
  let min = Infinity;
  let max = -Infinity;
  for (const list of [allData.locations, allData.clicks]) {
    for (const e of list || []) {
      const t = eventTimeMs(e);
      if (t == null) continue;
      if (t < min) min = t;
      if (t > max) max = t;
    }
  }
  let value = null;
  if (Number.isFinite(min)) {
    const d0 = new Date(min); d0.setHours(0, 0, 0, 0);
    const d1 = new Date(max); d1.setHours(0, 0, 0, 0); d1.setDate(d1.getDate() + 1);
    value = { min: d0.getTime(), max: d1.getTime() };
  }
  _tlBoundsCache = { locations: allData.locations, clicks: allData.clicks, value };
  return value;
}

// The slider scale: index 0..n maps to min + index * unit (one day steps over a long window, one hour over a short one; half hours in One day mode).
function tlGeometry() {
  if (tl.mode === "day") return { min: 0, max: TL_DAY, unit: TL_DAY / 48, n: 48 };
  const b = tlBounds();
  if (!b) return null;
  const span = b.max - b.min;
  const unit = span > 3 * TL_DAY ? TL_DAY : TL_HOUR;
  return { min: b.min, max: b.max, unit, n: Math.max(1, Math.round(span / unit)) };
}
const tlClamp = (v, a, b) => Math.min(b, Math.max(a, v));
const tlPad = (n) => String(n).padStart(2, "0");
const tlClockText = (ms) => `${tlPad(Math.floor(ms / TL_HOUR) % 24)}:${tlPad(Math.floor(ms / 60000) % 60)}`;
function tlFormat(ms, withTime = true) {
  if (tl.mode === "day") return tlClockText(ms);
  const opts = withTime ? { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false } : { weekday: "short", day: "numeric", month: "short" };
  return new Date(ms).toLocaleString("en-GB", opts);
}

// The pings the histogram counts (the chosen user's), as one array of times, built once per data and user.
let _activityCache = { locations: null, uid: null, t: null, tod: null };
function activityTimes() {
  if (_activityCache.locations === allData.locations && _activityCache.uid === selectedUid && _activityCache.t) return _activityCache;
  const t = [];
  for (const { events } of visibleTrackGroups().values()) for (const e of events) { const ms = Date.parse(e.ts); if (Number.isFinite(ms)) t.push(ms); }
  _activityCache = { locations: allData.locations, uid: selectedUid, t, tod: t.map(AdminTools.timeOfDayMs) };
  return _activityCache;
}

const tlEls = () => ({ strip: document.getElementById("adminTimeline"), from: document.getElementById("tlFrom"), to: document.getElementById("tlTo"), hist: document.getElementById("tlHist"), fill: document.getElementById("tlFill"), head: document.getElementById("tlHead"), clock: document.getElementById("tlClock"), play: document.getElementById("tlPlay"), clear: document.getElementById("tlClear"), speed: document.getElementById("tlSpeed"), chart: document.getElementById("tlChart") });
const reducedMotion = () => !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);

// Playback span: the chosen range, else the whole scale.
function tlSpan() {
  const g = tlGeometry();
  if (!g) return null;
  return tl.range ? { lo: tl.range.from, hi: tl.range.to } : { lo: g.min, hi: g.max };
}

function drawTimelineHistogram() {
  const { hist, chart } = tlEls();
  const g = tlGeometry();
  if (!hist || !g || !chart || chart.offsetWidth === 0) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const cssW = chart.clientWidth;
  const cssH = chart.clientHeight;
  if (hist.width !== Math.round(cssW * dpr) || hist.height !== Math.round(cssH * dpr)) { hist.width = Math.round(cssW * dpr); hist.height = Math.round(cssH * dpr); }
  const times = tl.mode === "day" ? activityTimes().tod : activityTimes().t;
  const bins = tl.mode === "day" ? 48 : Math.min(120, Math.max(1, Math.round((g.max - g.min) / TL_DAY)));
  const counts = AdminTools.histogram(times, g.min, g.max, bins);
  const peak = Math.max(1, ...counts);
  const ctx = hist.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cssW, cssH);
  const barW = cssW / bins;
  counts.forEach((count, i) => {
    if (!count) return;
    const mid = g.min + ((i + 0.5) / bins) * (g.max - g.min);
    const inside = !tl.range || AdminTools.inRange(mid, tl.range);
    const height = Math.max(2, (count / peak) * (cssH - 6));
    ctx.fillStyle = inside ? "rgba(79, 201, 126, 0.9)" : "rgba(255, 255, 255, 0.28)";
    ctx.fillRect(i * barW + 0.5, cssH - height, Math.max(1, barW - 1), height);
  });
  const total = counts.reduce((a, b) => a + b, 0);
  const top = counts.indexOf(peak);
  const topAt = g.min + ((top + 0.5) / bins) * (g.max - g.min);
  hist.setAttribute("aria-label", total
    ? (tl.mode === "day"
      ? `Activity through the day: ${total} location pings, busiest around ${tlClockText(topAt)}.`
      : `Activity per day from ${tlFormat(g.min, false)} to ${tlFormat(g.max - 1, false)}: ${total} location pings, busiest ${tlFormat(topAt, false)} with ${peak}.`)
    : "No location pings to chart.");
}

// Brings the strip in line with the state: handles, aria-valuetext, range fill, playhead, clock, Play and Clear.
function syncTimelineUi() {
  const els = tlEls();
  if (!els.strip) return;
  const g = tlGeometry();
  const show = !!g && !activePage && !!tlBounds();
  els.strip.hidden = !show;
  const area = document.querySelector(".admin-map-area");
  if (!show) { area?.style.setProperty("--admin-tl", "0px"); return; }
  const a = tl.range ? tlClamp(Math.round((tl.range.from - g.min) / g.unit), 0, g.n) : 0;
  const b = tl.range ? tlClamp(Math.round((tl.range.to - g.min) / g.unit), 0, g.n) : g.n;
  els.from.max = els.to.max = String(g.n);
  els.from.value = String(a);
  els.to.value = String(b);
  els.from.setAttribute("aria-valuetext", tlFormat(g.min + a * g.unit, g.unit < TL_DAY));
  els.to.setAttribute("aria-valuetext", tlFormat(b >= g.n ? g.max - (g.unit >= TL_DAY ? 1 : 0) : g.min + b * g.unit, g.unit < TL_DAY));
  els.fill.style.left = `${(a / g.n) * 100}%`;
  els.fill.style.width = `${((b - a) / g.n) * 100}%`;
  const showHead = tl.head != null;
  els.head.hidden = !showHead;
  if (showHead) els.head.style.left = `${tlClamp((tl.head - g.min) / (g.max - g.min), 0, 1) * 100}%`;
  els.clock.textContent = showHead
    ? tlFormat(tl.head)
    : tl.range
      ? `${tlFormat(tl.range.from, g.unit < TL_DAY)} to ${tlFormat(tl.range.to >= g.max ? g.max - (g.unit >= TL_DAY ? 1 : 0) : tl.range.to, g.unit < TL_DAY)}`
      : (tl.mode === "day" ? "All day, every day" : "Whole window");
  const calm = reducedMotion();
  els.play.textContent = calm ? "Step" : tl.playing ? "Pause" : "Play";
  els.play.setAttribute("aria-label", calm ? `Step forward ${els.speed.selectedOptions[0].textContent.replace(" / s", "")}` : tl.playing ? "Pause the replay" : "Play the replay");
  Array.from(els.speed.options).forEach((o) => { o.textContent = o.textContent.replace(/ \/ s$| per step$/, calm ? " per step" : " / s"); });
  const clearNeeded = !!tl.range || showHead;
  if (els.clear.hidden !== !clearNeeded) {
    if (!clearNeeded && document.activeElement === els.clear) els.play.focus();
    els.clear.hidden = !clearNeeded;
  }
  document.getElementById("tlModeTimeline")?.setAttribute("aria-pressed", String(tl.mode === "timeline"));
  document.getElementById("tlModeDay")?.setAttribute("aria-pressed", String(tl.mode === "day"));
  drawTimelineHistogram();
  if (area) area.style.setProperty("--admin-tl", `${Math.ceil(els.strip.getBoundingClientRect().height) + 8}px`);
}

function setTimelineRange(range) {
  tl.range = range;
  syncTimelineUi();
  scheduleRender();
  scheduleInView();
}

function stopPlayback() {
  if (tl.raf) cancelAnimationFrame(tl.raf);
  tl.raf = 0;
  if (tl.playing) { tl.playing = false; syncTimelineUi(); }
}

function clearTimeline() {
  stopPlayback();
  tl.head = null;
  setTimelineRange(null);
}

function replayFrame(now) {
  tl.raf = 0;
  if (!tl.playing) return;
  const span = tlSpan();
  if (!span) { stopPlayback(); return; }
  const dt = Math.min(100, Math.max(0, now - tl.last));
  tl.last = now;
  tl.head = Math.min(span.hi, (tl.head == null ? span.lo : tl.head) + (dt / 1000) * tl.msPerSecond);
  if (tl.head >= span.hi) tl.playing = false;
  updateReplayClock();
  render();
  if (tl.playing) tl.raf = requestAnimationFrame(replayFrame);
  else syncTimelineUi();
}

// The per-frame update: only the playhead marker and clock, not the histogram or sliders.
function updateReplayClock() {
  const els = tlEls();
  const g = tlGeometry();
  if (!els.clock || !g || tl.head == null) return;
  els.head.hidden = false;
  els.head.style.left = `${tlClamp((tl.head - g.min) / (g.max - g.min), 0, 1) * 100}%`;
  els.clock.textContent = tlFormat(tl.head);
}

function togglePlayback() {
  const span = tlSpan();
  if (!span) return;
  if (reducedMotion()) { // no animation: each press moves the playhead one speed step on
    const next = (tl.head == null ? span.lo : tl.head) + tl.msPerSecond;
    tl.head = tl.head != null && tl.head >= span.hi ? span.lo : Math.min(span.hi, next);
    syncTimelineUi();
    scheduleRender();
    return;
  }
  if (tl.playing) { stopPlayback(); return; }
  if (tl.head == null || tl.head >= span.hi || tl.head < span.lo) tl.head = span.lo;
  tl.playing = true;
  tl.last = performance.now();
  tl.raf = requestAnimationFrame(replayFrame);
  syncTimelineUi();
}

function setTimelineMode(mode) {
  if (tl.mode === mode) return;
  stopPlayback();
  tl.mode = mode;
  tl.range = null;
  tl.head = null;
  const speed = document.getElementById("tlSpeed");
  tl.msPerSecond = mode === "day" ? TL_HOUR : TL_DAY;
  if (speed) speed.value = String(tl.msPerSecond);
  syncTimelineUi();
  scheduleRender();
  scheduleInView();
}

// After a data load or a user change: keep the range inside the new window and redraw the strip.
let _tlSeenBounds = null; // the day span the strip was last laid out for
function refreshTimeline() {
  const b = tlBounds();
  if (tl.mode === "timeline" && tl.range) {
    if (!b || tl.range.to <= b.min || tl.range.from >= b.max) { tl.range = null; tl.head = null; }
    else tl.range = { from: Math.max(tl.range.from, b.min), to: Math.min(tl.range.to, b.max) };
  }
  if (!b) { stopPlayback(); tl.head = null; }
  else if (tl.head != null) {
    // The playhead is always inside the span: after a time frame change it goes back to the span's start, and playback pauses if the head had to move.
    const clamped = AdminTools.clampHead(tl.head, tlSpan());
    if (clamped !== tl.head) { stopPlayback(); tl.head = clamped; }
  }
  _tlSeenBounds = b;
  syncTimelineUi();
}

// Show a walk's whole day on the timeline (from a person's profile).
function showDayOnTimeline(ms) {
  if (tl.mode !== "timeline") setTimelineMode("timeline");
  const d0 = new Date(ms); d0.setHours(0, 0, 0, 0);
  const d1 = new Date(d0); d1.setDate(d1.getDate() + 1);
  stopPlayback();
  tl.head = null;
  const b = tlBounds();
  setTimelineRange({ from: Math.max(d0.getTime(), b ? b.min : d0.getTime()), to: Math.min(d1.getTime(), b ? b.max : d1.getTime()) });
}

function setupTimeline() {
  const els = tlEls();
  if (!els.strip) return;
  const fromSlider = () => {
    const g = tlGeometry();
    if (!g) return;
    let a = Number(els.from.value);
    let b = Number(els.to.value);
    if (a > b) { if (document.activeElement === els.from) a = b; else b = a; }
    setTimelineRange(a <= 0 && b >= g.n ? null : { from: g.min + a * g.unit, to: b >= g.n ? g.max : g.min + b * g.unit });
  };
  els.from.addEventListener("input", fromSlider);
  els.to.addEventListener("input", fromSlider);
  els.play.addEventListener("click", togglePlayback);
  els.clear.addEventListener("click", clearTimeline);
  els.speed.addEventListener("change", () => { tl.msPerSecond = Number(els.speed.value) || TL_DAY; });
  document.getElementById("tlModeTimeline")?.addEventListener("click", () => setTimelineMode("timeline"));
  document.getElementById("tlModeDay")?.addEventListener("click", () => setTimelineMode("day"));
  // Clicking the chart puts the playhead there.
  els.chart.addEventListener("click", (event) => {
    const g = tlGeometry();
    if (!g || event.target.closest(".tl-range") && event.target !== els.chart && event.target !== els.hist) return;
    const rect = els.chart.getBoundingClientRect();
    tl.head = g.min + Math.round(tlClamp((event.clientX - rect.left) / rect.width, 0, 1) * g.n) * g.unit; // snaps to a step (an hour, a day or half an hour)
    syncTimelineUi();
    scheduleRender();
  });
  document.addEventListener("visibilitychange", () => { if (document.hidden) stopPlayback(); });
  window.addEventListener("pagehide", stopPlayback);
  if (window.matchMedia) window.matchMedia("(prefers-reduced-motion: reduce)").addEventListener?.("change", () => { stopPlayback(); syncTimelineUi(); });
  window.addEventListener("resize", () => syncTimelineUi());
  syncTimelineUi();
}

// Walkers at the playhead: a dot on each route that is under way, with a fading trail of the last ten minutes of pings.
const _replayPos = { lat: 0, lng: 0 };
function drawReplay(ctx, w, h) {
  if (tl.head == null) return;
  const day = tl.mode === "day";
  const fit = mapFit(w, h);
  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (const [uid, { walks }] of visibleTrackGroups()) {
    const ink = mapInk(uid);
    for (const walk of walks) {
      const wt = walkTimes(walk);
      const real = day ? AdminTools.foldedTime(wt, tl.head) : tl.head;
      if (Number.isNaN(real)) continue;
      const pos = AdminTools.positionAt(wt, real, _replayPos);
      if (!pos) continue;
      walkXY(wt, fit); // the walk's px arrays for this view (reused; no object per ping)
      const trail = AdminTools.trailRange(wt, real, TL_TRAIL_MS);
      const head = latLngToCanvas(pos.lat, pos.lng, w, h);
      if (trail) {
        const gaps = walkGaps(wt);
        let prevX = head.x;
        let prevY = head.y;
        ctx.strokeStyle = ink;
        ctx.lineWidth = 3;
        for (let i = trail.to; i >= trail.from; i -= 1) {
          const x = wt.px[i];
          const y = wt.py[i];
          // No trail across a break in the route (a GPS jump), only from the playhead to the nearest ping.
          const jump = gaps[i + 1];
          if (!jump) {
            ctx.globalAlpha = Math.max(0.1, 1 - (real - wt.t[i]) / TL_TRAIL_MS);
            ctx.beginPath();
            ctx.moveTo(prevX, prevY);
            ctx.lineTo(x, y);
            ctx.stroke();
          }
          prevX = x;
          prevY = y;
        }
        ctx.globalAlpha = 1;
      }
      ctx.beginPath();
      ctx.arc(head.x, head.y, 6, 0, Math.PI * 2);
      ctx.fillStyle = ink;
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = "#ffffff";
      ctx.stroke();
    }
  }
  ctx.restore();
}

// ---- "In view" panel: what is inside the visible map and the time range ----

let _inView = { timer: 0, w: 0, h: 0, zoom: 0, panX: 0, panY: 0, from: NaN, to: NaN, uid: null, mode: "", locations: null, clicks: null, places: null };
// Numbers and references only (no string built per frame): is what the panel last counted different from what is on screen now?
function inViewStale(w, h) {
  const k = _inView;
  const r = tl.range;
  return k.w !== w || k.h !== h || k.zoom !== adminViewport.zoom || k.panX !== adminViewport.panX || k.panY !== adminViewport.panY
    || k.from !== (r ? r.from : NaN) || k.to !== (r ? r.to : NaN) || k.uid !== selectedUid || k.mode !== tl.mode
    || k.locations !== allData.locations || k.clicks !== allData.clicks;
}
// A trailing debounce: the counts are worked out once the map has been still for 200 ms, never during a drag, pinch or wheel zoom
// (so the live region is written at most once when things settle, and only if its words changed).
function scheduleInView() {
  clearTimeout(_inView.timer);
  _inView.timer = setTimeout(() => {
    _inView.timer = 0;
    if (mapInMotion()) { scheduleInView(); return; }
    refreshInView();
  }, 200);
}

function refreshInView() {
  const canvas = document.getElementById("adminCanvas");
  const summaryEl = document.getElementById("adminInViewSummary");
  const list = document.getElementById("adminInViewPlaces");
  if (!canvas || !summaryEl || !list || activePage) return;
  const { width: w, height: h } = canvasCssSize(canvas);
  const range = tl.range;
  Object.assign(_inView, { w, h, zoom: adminViewport.zoom, panX: adminViewport.panX, panY: adminViewport.panY, from: range ? range.from : NaN, to: range ? range.to : NaN, uid: selectedUid, mode: tl.mode, locations: allData.locations, clicks: allData.clicks });
  if (!w || !h) return; // nothing to render at no size; the panel is no longer stale
  const inside = (p) => p.x >= 0 && p.x <= w && p.y >= 0 && p.y <= h;
  const fit = mapFit(w, h);
  const people = new Set();
  let walks = 0;
  for (const [uid, { walks: list2 }] of visibleTrackGroups()) {
    for (const walk of list2) {
      const wt = walkXY(walkTimes(walk), fit);
      if (!walkNearScreen(wt, w, h, 0)) continue; // the walk's box is clear of the map: nothing of it is in view
      for (let i = 0; i < wt.n; i += 1) {
        if (!pingVisibleAt(wt, i)) continue;
        const x = wt.px[i];
        const y = wt.py[i];
        if (x >= 0 && x <= w && y >= 0 && y <= h) { walks += 1; people.add(uid); break; }
      }
    }
  }
  const places = mapPlaces().filter((p) => inside(latLngToCanvas(p.lat, p.lng, w, h)));
  const taps = places.reduce((n, p) => n + p.taps, 0);
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  setStatusText(summaryEl, `${plural(people.size, "person", "people")} · ${plural(walks, "walk", "walks")} · ${plural(taps, "tap", "taps")}`);
  const top = places.slice(0, 3);
  const sig = top.map((p) => `${p.key}:${p.taps}`).join("|");
  if (list.dataset.sig !== sig) {
    list.dataset.sig = sig;
    const focused = list.contains(document.activeElement) ? document.activeElement.dataset.placeKey : null;
    list.textContent = "";
    for (const p of top) {
      const li = document.createElement("li");
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "admin-inview-place";
      btn.dataset.placeKey = p.key;
      btn.innerHTML = `<span>${escapeHtml(p.name || "Unknown target")}</span><span>${p.taps}</span>`;
      btn.setAttribute("aria-label", `${p.name || "Unknown target"}, ${plural(p.taps, "tap", "taps")}. Open details`);
      li.appendChild(btn);
      list.appendChild(li);
    }
    if (focused) list.querySelector(`[data-place-key="${CSS.escape(focused)}"]`)?.focus();
  }
}

function openPlaceSheet(key) {
  const opener = currentSheetOpener();
  closeTrackDetails();
  hideReportDetails();
  _sheetOpener = opener; // after the swap: closing the old sheet must not consume it or move focus early
  selectedClickKey = key;
  renderClickDetails(key);
  render();
  if (!document.getElementById("adminClickDetails")?.hidden) document.getElementById("adminClickDetailsClose")?.focus();
}

// ---- Hover tooltip (mouse only): a route's person, day and duration; a bubble's name, taps and people ----

let _hoverPending = null;
function setupMapHover(canvas) {
  const tip = document.getElementById("adminMapTip");
  if (!canvas || !tip) return;
  const hide = () => { tip.hidden = true; canvas.style.cursor = ""; };
  canvas.addEventListener("pointerleave", () => { _hoverPending = null; hide(); });
  canvas.addEventListener("pointermove", (event) => {
    if (event.pointerType !== "mouse" || adminViewport.gesture) { if (!tip.hidden) hide(); return; }
    const first = !_hoverPending;
    _hoverPending = { clientX: event.clientX, clientY: event.clientY };
    if (!first) return;
    requestAnimationFrame(() => {
      const at = _hoverPending;
      _hoverPending = null;
      if (!at || adminViewport.gesture) return;
      const rect = canvas.getBoundingClientRect();
      const x = at.clientX - rect.left;
      const y = at.clientY - rect.top;
      let text = "";
      const bubble = findPlaceAt(canvas, x, y);
      if (bubble) {
        text = `${escapeHtml(bubble.name || "Unknown target")}<br>${bubble.taps} tap${bubble.taps === 1 ? "" : "s"} · ${bubble.people} ${bubble.people === 1 ? "person" : "people"}`;
      } else if (viewMode === "tracks" && !activePage) {
        const hit = findTrackAt(canvas, x, y, TRACK_TOLERANCE_MOUSE);
        const walk = hit && walksFor(hit.uid)[hit.walk];
        if (walk) {
          const span = walkSpan(walk);
          text = `${escapeHtml(shortUid(hit.uid))}<br>${escapeHtml(new Date(span.start).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" }))} · ${escapeHtml(AdminTools.formatDuration(span.end - span.start))}`;
        }
      }
      if (!text) { hide(); return; }
      tip.innerHTML = text;
      tip.hidden = false;
      canvas.style.cursor = "pointer";
      const area = canvas.parentElement.getBoundingClientRect();
      const left = Math.min(x + 14, area.width - tip.offsetWidth - 6);
      const top = y + 18 + tip.offsetHeight > area.height ? y - tip.offsetHeight - 10 : y + 18;
      tip.style.left = `${Math.max(4, left)}px`;
      tip.style.top = `${Math.max(4, top)}px`;
    });
  });
}

// ---- User list sidebar ----

function buildUserList({ reveal = false } = {}) {
  const list = document.getElementById("adminUserList");
  if (!list) return;

  const byUser = new Map();
  for (const [uid, g] of trackGroups()) byUser.set(uid, { count: g.count, clicks: 0, last: g.last });
  for (const e of adminClickEvents()) {
    if (!byUser.has(e.uid)) byUser.set(e.uid, { count: 0, clicks: 0, last: e.ts });
    const u = byUser.get(e.uid);
    u.clicks++;
    if (!u.last || e.ts > u.last) u.last = e.ts;
  }

  // Sort by last seen desc
  const users = [...byUser.entries()].sort((a, b) => b[1].last < a[1].last ? -1 : 1);

  const items = users.map(([uid, info]) => {
    const colour = userColour(uid);
    const lastSeen = new Date(info.last).toLocaleString();
    const div = document.createElement("button");
    div.type = "button";
    div.className = "admin-user-item" + (uid === selectedUid ? " selected" : "");
    div.dataset.uid = uid;
    div.setAttribute("aria-pressed", uid === selectedUid ? "true" : "false");
    div.innerHTML = `
      <span class="admin-user-dot" style="background:${colour}"></span>
      <span class="admin-user-label">${escapeHtml(shortUid(uid))}</span>
      <span class="admin-user-meta">${info.count} pts · ${info.clicks} taps</span>
    `;
    div.title = `Last seen: ${lastSeen}`;
    div.addEventListener("click", () => {
      selectedUid = selectedUid === uid ? null : uid;
      closeTrackDetails();
      buildUserList({ reveal: true });
      refreshTimeline();
      render();
    });
    return div;
  });

  // A re-render replaces the buttons, so remember which row had focus and give it back.
  const focused = list.contains(document.activeElement) ? document.activeElement : null;
  const focusedUid = focused ? (focused.dataset.uid || "") : null;
  // Emptying the list collapses it and would reset the strip to its start, so remember where it was scrolled.
  const scrollLeft = list.scrollLeft;
  const scrollTop = list.scrollTop;
  list.innerHTML = "";
  // "All users" row
  const allRow = document.createElement("button");
  allRow.type = "button";
  allRow.className = "admin-user-item" + (!selectedUid ? " selected" : "");
  allRow.dataset.uid = "";
  allRow.setAttribute("aria-pressed", !selectedUid ? "true" : "false");
  allRow.innerHTML = `<span class="admin-user-dot" style="background:#aaa"></span><span class="admin-user-label">${betaOnly ? "All beta users" : "All users"}</span><span class="admin-user-meta">${users.length} user${users.length === 1 ? "" : "s"}</span>`;
  allRow.addEventListener("click", clearSelectedUser);
  list.appendChild(allRow);
  items.forEach((el) => {
    list.appendChild(el);
    // Keyboard and screen-reader route to the track sheet (a canvas hit is not reachable that way): beside the chosen user, on the Tracks view.
    if (selectedUid && el.dataset.uid === selectedUid && viewMode === "tracks" && !activePage && walksFor(selectedUid).length) {
      const open = document.createElement("button");
      open.type = "button";
      open.className = "admin-track-btn";
      open.dataset.uid = `track:${selectedUid}`;
      open.textContent = "Track details";
      open.setAttribute("aria-label", `Track details for ${shortUid(selectedUid)}`);
      open.setAttribute("aria-controls", "adminTrackDetails");
      open.setAttribute("aria-expanded", document.getElementById("adminTrackDetails")?.hidden === false && selectedTrackUid === selectedUid ? "true" : "false");
      open.addEventListener("click", () => openTrackDetails(selectedUid, true));
      list.appendChild(open);
    }
  });
  list.scrollLeft = scrollLeft;
  list.scrollTop = scrollTop;
  if (focusedUid !== null) {
    const row = [...list.children].find((el) => (el.dataset.uid || "") === focusedUid);
    if (row) row.focus();
  }
  // Choosing a chip scrolls it fully into the strip; an already visible chip does not move.
  if (reveal) {
    const chosen = list.querySelector(".admin-user-item.selected");
    const calm = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (chosen) chosen.scrollIntoView({ inline: "nearest", block: "nearest", behavior: calm ? "auto" : "smooth" });
  }
  renderFocusChips();
  refreshScrollCues();
  refreshNavigationView();
  refreshWalksView();
  refreshErrorsView();
}

// Fade cue: mark the nav row and user strip with cue-start / cue-end while more of them is scrolled out of view at that edge.
function refreshScrollCues() {
  for (const el of document.querySelectorAll(".admin-user-list, .admin-nav, .pp-table-wrap, .ov-punch-scroll")) {
    if (!el.dataset.cueBound) {
      el.dataset.cueBound = "1";
      el.addEventListener("scroll", refreshScrollCues, { passive: true });
      // On phones, keyboard focus brings its control into view clear of the fade (scroll-padding in the CSS); the browser alone left it half cut off at 360px and 320px.
      el.addEventListener("focusin", (event) => {
        if (event.target !== el && window.matchMedia("(max-width: 720px)").matches) event.target.scrollIntoView({ inline: "nearest", block: "nearest" });
      });
    }
    const max = el.scrollWidth - el.clientWidth;
    el.classList.toggle("cue-start", max > 1 && el.scrollLeft > 1);
    el.classList.toggle("cue-end", max > 1 && el.scrollLeft < max - 1);
  }
}

function formatEventTime(value) {
  const time = Date.parse(value);
  if (!Number.isFinite(time)) return "Unknown time";
  return new Date(time).toLocaleString();
}

function sourceLabel(event) {
  if (event?.derived || event?.source === "navigation") return "Navigation";
  if (event?.source === "overview") return "Nearby list";
  if (event?.source === "map") return "Map tap";
  return "Tap";
}

function hideClickDetails() {
  selectedClickKey = null;
  const panel = document.getElementById("adminClickDetails");
  if (panel) {
    if (panel.contains(document.activeElement)) sheetReturnTarget()?.focus();
    panel.hidden = true;
  }
  render();
}

function refreshClickDetails() {
  if (!selectedClickKey) return;
  renderClickDetails(selectedClickKey);
}

function renderClickDetails(key) {
  const panel = document.getElementById("adminClickDetails");
  const body = document.getElementById("adminClickDetailsBody");
  if (!panel || !body) return;

  const summary = clickTargetSummary(key);
  if (!summary.first || !summary.totalClicks) {
    if (panel.contains(document.activeElement)) document.getElementById("adminCanvas")?.focus();
    panel.hidden = true;
    selectedClickKey = null;
    return;
  }

  const title = clickTargetTitle(summary.first);
  const type = clickTargetType(summary.first);
  const id = summary.first.itemId || "Unknown";
  const recent = summary.events.slice(0, 6).map((event) => `
    <li>
      <span>${escapeHtml(shortUid(event.uid))} · ${escapeHtml(sourceLabel(event))}</span>
      <span>${escapeHtml(formatEventTime(event.ts))}</span>
    </li>
  `).join("");

  body.innerHTML = `
    <h2 class="admin-click-title">${escapeHtml(title)}</h2>
    <p class="admin-click-subtitle">${escapeHtml(type)}</p>
    <div class="admin-click-summary">
      <div class="admin-click-summary-item">
        <span class="admin-click-summary-value">${summary.totalClicks}</span>
        <span class="admin-click-summary-label">tap${summary.totalClicks !== 1 ? "s" : ""}</span>
      </div>
      <div class="admin-click-summary-item">
        <span class="admin-click-summary-value">${summary.uniqueUsers}</span>
        <span class="admin-click-summary-label">user${summary.uniqueUsers !== 1 ? "s" : ""}</span>
      </div>
    </div>
    <dl class="admin-click-meta">
      <div class="admin-click-meta-row">
        <dt class="admin-click-meta-label">ID</dt>
        <dd class="admin-click-meta-value">${escapeHtml(id)}</dd>
      </div>
      <div class="admin-click-meta-row">
        <dt class="admin-click-meta-label">Explicit taps</dt>
        <dd class="admin-click-meta-value">${summary.explicitClicks}</dd>
      </div>
      <div class="admin-click-meta-row">
        <dt class="admin-click-meta-label">Navigation selections</dt>
        <dd class="admin-click-meta-value">${summary.navigationClicks}</dd>
      </div>
      <div class="admin-click-meta-row">
        <dt class="admin-click-meta-label">Last clicked</dt>
        <dd class="admin-click-meta-value">${escapeHtml(formatEventTime(summary.events[0].ts))}</dd>
      </div>
    </dl>
    <h3 class="admin-click-recent-title">Recent taps</h3>
    <ul class="admin-click-recent-list">${recent}</ul>
    <p class="admin-click-link"><a href="${placeHref(key)}">Open place page</a></p>
  `;
  panel.hidden = false;
}

// Where focus goes when a sheet closes: the control that opened it if it is still on screen, else the In view toggle on a phone (the
// card it belongs to), else the map canvas. Remembered when a sheet opens from a button (not from the canvas, whose own tap needs no return).
let _sheetOpener = null;
function currentSheetOpener() {
  const el = document.activeElement;
  return el && el !== document.body && el.id !== "adminCanvas" && !el.closest(".admin-click-details") ? el : null;
}
function rememberSheetOpener() {
  _sheetOpener = currentSheetOpener();
}
function sheetReturnTarget() {
  const shown = (el) => !!el && el.isConnected && el.getClientRects().length > 0;
  const opener = _sheetOpener;
  _sheetOpener = null;
  if (shown(opener)) return opener;
  const toggle = document.getElementById("adminInViewToggle");
  if (shown(toggle)) return toggle;
  return document.getElementById("adminCanvas");
}

// The tap details and the track details are the only overlays, over the map (one at a time). Closing one hands focus back when focus was inside.
function closeClickDetails() {
  if (selectedClickKey || !document.getElementById("adminClickDetails")?.hidden) hideClickDetails();
  if (selectedReportKey || !document.getElementById("adminReportDetails")?.hidden) hideReportDetails();
  if (selectedMovedKey || !document.getElementById("adminMovedDetails")?.hidden) hideMovedDetails();
  closeTrackDetails();
}

// ---- Track details sheet (start and stop of one user's route) ----

function syncTrackButton() {
  const open = document.getElementById("adminTrackDetails")?.hidden === false;
  for (const btn of document.querySelectorAll(".admin-track-btn")) btn.setAttribute("aria-expanded", open && btn.dataset.uid === `track:${selectedTrackUid}` ? "true" : "false");
}

// Live-region text is only written when it changed, so a repeated refresh never re-announces the same words.
function setStatusText(el, text) {
  if (el && el.textContent !== text) el.textContent = text;
}

// The walk status is a persistent live region. force (on opening the sheet) clears it first and writes the words a moment later, so a screen reader announces them even when they equal the last ones.
let _walkStatusText = "";
let _walkStatusTimer = null;
function cancelWalkStatusTimer() {
  if (_walkStatusTimer !== null) clearTimeout(_walkStatusTimer);
  _walkStatusTimer = null;
}
function setWalkStatus(text, force = false) {
  const el = document.getElementById("adminTrackWalkStatus");
  if (!el) return;
  _walkStatusText = text;
  if (!force) { setStatusText(el, text); return; }
  el.textContent = "";
  cancelWalkStatusTimer(); // a second forced call in the same task must not orphan the first timer
  _walkStatusTimer = setTimeout(() => { _walkStatusTimer = null; if (!el.textContent) el.textContent = _walkStatusText; }, 0);
}

function trackPlaceHtml(point) {
  const name = placeNameAt(point.lat, point.lng);
  const coords = `${point.lat.toFixed(5)}, ${point.lng.toFixed(5)}`;
  return `${name ? `${escapeHtml(name)} <span class="admin-click-muted">(${coords})</span>` : coords}`;
}

// Fills the sheet for selectedTrackUid. False when that user has no pings in the current view (the sheet is then closed).
// The walk is found by its start time; if it is no longer in the window the latest walk is shown and the status says so.
// The "Walk N of M" status and the Previous / Next buttons are persistent elements (in admin.html), updated in place, so the live region is announced and focus never drops.
function renderTrackDetails({ force = false } = {}) {
  const body = document.getElementById("adminTrackDetailsBody");
  const walks = selectedTrackUid ? walksFor(selectedTrackUid) : [];
  if (!walks.length || !body) return false;
  const found = walkIndexBySpan(walks, trackWalkSpan);
  const index = found >= 0 ? found : walks.length - 1;
  if (found >= 0) trackWalkSpan = walkSpan(walks[found]); // follow the walk as its ends move
  const summary = AdminTools.summariseTrack(walks[index]);
  if (!summary) return false;
  const lost = found < 0 && trackWalkSpan !== null;
  setWalkStatus(`Walk ${index + 1} of ${walks.length}${lost ? ". That walk is no longer in this window. Showing the latest." : ""}`, force);
  const nav = document.getElementById("adminTrackWalkNav");
  if (nav) {
    const wasFocused = nav.contains(document.activeElement);
    nav.hidden = walks.length < 2;
    // The buttons are going away: keep focus in the sheet rather than dropping it to the page.
    if (nav.hidden && wasFocused) document.getElementById("adminTrackDetailsClose")?.focus();
  }
  document.getElementById("adminTrackPrev")?.setAttribute("aria-disabled", index === 0 ? "true" : "false");
  document.getElementById("adminTrackNext")?.setAttribute("aria-disabled", index === walks.length - 1 ? "true" : "false");
  const when = (t) => escapeHtml(formatEventTime(new Date(t).toISOString()));
  body.innerHTML = `
    <p class="admin-click-subtitle"><span class="admin-user-dot" style="background:${userColour(selectedTrackUid)}"></span> User ${escapeHtml(shortUid(selectedTrackUid))}</p>
    <div class="admin-click-summary">
      <div class="admin-click-summary-item">
        <span class="admin-click-summary-value">${escapeHtml(AdminTools.formatDuration(summary.durationMs))}</span>
        <span class="admin-click-summary-label">duration</span>
      </div>
      <div class="admin-click-summary-item">
        <span class="admin-click-summary-value">${summary.count}</span>
        <span class="admin-click-summary-label">ping${summary.count !== 1 ? "s" : ""}</span>
      </div>
      <div class="admin-click-summary-item">
        <span class="admin-click-summary-value">${escapeHtml(AdminTools.formatDistance(summary.distanceM))}</span>
        <span class="admin-click-summary-label">walked</span>
      </div>
    </div>
    <dl class="admin-click-meta">
      <div class="admin-click-meta-row">
        <dt class="admin-click-meta-label"><span class="admin-track-key admin-track-key-start" aria-hidden="true"></span>Start</dt>
        <dd class="admin-click-meta-value">${when(summary.start.t)}<br>${trackPlaceHtml(summary.start)}</dd>
      </div>
      <div class="admin-click-meta-row">
        <dt class="admin-click-meta-label"><span class="admin-track-key admin-track-key-stop" aria-hidden="true"></span>Stop</dt>
        <dd class="admin-click-meta-value">${when(summary.stop.t)}<br>${trackPlaceHtml(summary.stop)}</dd>
      </div>
    </dl>
    <p class="admin-click-muted">A new walk starts after a 30-minute break. Distance is measured between recorded points, ignoring breaks over 3 minutes. On the map the start is the green circle and the stop the red square.</p>
    <p class="admin-click-link"><a href="${personHref(selectedTrackUid)}">Open person page</a></p>
  `;
  return true;
}

// walk: which walk to show (0 = oldest); omitted, the user's most recent walk.
function openTrackDetails(uid, fromList, walk) {
  rememberSheetOpener();
  const walks = walksFor(uid);
  if (!walks.length) return;
  trackWalkSpan = walkSpan(walks[Number.isInteger(walk) ? walk : walks.length - 1]);
  // One overlay at a time: the tap details give way (focus is not inside them, the pointer or list is where the user is).
  selectedClickKey = null;
  const tap = document.getElementById("adminClickDetails");
  if (tap) tap.hidden = true;
  selectedReportKey = null;
  const reportSheet = document.getElementById("adminReportDetails");
  if (reportSheet) reportSheet.hidden = true;
  selectedMovedKey = null;
  const movedSheet = document.getElementById("adminMovedDetails");
  if (movedSheet) movedSheet.hidden = true;
  selectedTrackUid = uid;
  trackSheetFromList = !!fromList;
  const panel = document.getElementById("adminTrackDetails");
  if (panel) panel.hidden = false;
  renderTrackDetails({ force: true }); // after the sheet is shown, so the status is announced
  syncTrackButton();
  render();
  document.getElementById("adminTrackDetailsClose")?.focus();
}

function closeTrackDetails() {
  const panel = document.getElementById("adminTrackDetails");
  if (!selectedTrackUid && (!panel || panel.hidden)) return;
  const uid = selectedTrackUid;
  const hadFocus = !!panel && panel.contains(document.activeElement);
  const fromList = trackSheetFromList;
  selectedTrackUid = null;
  trackSheetFromList = false;
  trackWalkSpan = null;
  cancelWalkStatusTimer(); // a pending announcement must not write the walk status back into the closed sheet
  const status = document.getElementById("adminTrackWalkStatus");
  if (status) status.textContent = "";
  if (panel) panel.hidden = true;
  if (hadFocus) {
    const opener = fromList ? document.querySelector(`#adminUserList [data-uid="track:${CSS.escape(uid || "")}"]`) : null;
    (opener || sheetReturnTarget())?.focus();
  }
  syncTrackButton();
  render();
}

// Previous / Next walk. The buttons are persistent (aria-disabled at either end), so focus stays on the one pressed.
function stepTrackWalk(delta) {
  const walks = selectedTrackUid ? walksFor(selectedTrackUid) : [];
  const next = shownWalkIndex(walks) + delta;
  if (next < 0 || next >= walks.length) return;
  trackWalkSpan = walkSpan(walks[next]);
  renderTrackDetails();
  render();
}

// After a refresh or a filter change: redraw the open sheet from the current data, or close it when its user is gone.
function refreshTrackDetails() {
  if (!selectedTrackUid) return;
  if (!renderTrackDetails()) closeTrackDetails();
}

// ---- Data loading ----

function updateEnvBadge(meta) {
  const badge = document.getElementById("adminEnvBadge");
  if (!badge) return;
  const storeName = meta?.storeName || "";
  const context = meta?.context || "local";
  // A local or unlinked server has no Netlify deploy context, so there is nothing to name: the badge is only for production and previews.
  if (!storeName || context === "local") {
    badge.hidden = true;
    return;
  }
  let label, cssClass;
  if (storeName === "tracking") {
    label = "production";
    cssClass = "env-prod";
  } else {
    label = storeName.replace(/^tracking-/, "preview: ");
    cssClass = "env-preview";
  }
  badge.textContent = label;
  badge.className = "admin-env-badge" + (cssClass ? ` ${cssClass}` : "");
  badge.hidden = false;
}

// The tracking function packs events (netlify/functions/lib/tracking-store.js packEvents): a shared
// uid table and one short row per event. Unpack them into the event objects the dashboard draws; a
// plain array (an older server, or a test fixture) is used as it is.
const PACKED_FIELDS = {
  location: ["lat", "lng", "heading"],
  click: ["userLat", "userLng", "targetLat", "targetLng", "itemType", "itemId", "itemName", "source"],
  navigation: ["navId", "navName", "navType", "targetLat", "targetLng", "userLat", "userLng", "routeM", "walkedM", "remainingM", "reason"],
  walk: ["walkId", "stageIndex", "stageCount"],
  error: ["message", "source", "line", "column", "screen", "appVersion", "device"],
  search: ["query", "resultCount", "itemType", "itemId", "itemName"],
  tag: ["tagNumber", "matched"],
  feature: ["feature", "value"],
};

function unpackTrackingEvents(packed) {
  if (Array.isArray(packed)) return packed;
  if (!packed || !Array.isArray(packed.rows)) return [];
  const fields = PACKED_FIELDS[packed.type] || [];
  // Rows the server marked as posted by a beta member (absent on old data and when no row is beta).
  const beta = new Set(Array.isArray(packed.beta) ? packed.beta : []);
  return packed.rows.map((row, index) => {
    const event = { type: packed.type, uid: packed.uids[row[0]], ts: new Date(row[1]).toISOString() };
    fields.forEach((field, i) => { event[field] = row[i + 2]; });
    // A navigation row ends with its kind (start, arrive or end); it becomes navigation_<kind>.
    if (packed.type === "navigation") event.type = `navigation_${row[fields.length + 2]}`;
    // A walk row has its kind (open, start, stage or complete) after its fields, then an open's source if it has one.
    if (packed.type === "walk") {
      event.type = `walk_${row[fields.length + 2]}`;
      if (row[fields.length + 3]) event.source = row[fields.length + 3];
    }
    if (packed.type === "search") event.type = row[fields.length + 2] === "pick" ? "search_pick" : "search";
    if (packed.type === "error") event.type = "app_error";
    if (packed.type === "location") {
      const target = row[fields.length + 2];
      event.navTarget = target >= 0 ? packed.targets[target] : null;
    }
    if (beta.has(index)) event.beta = true;
    return event;
  });
}

// When a window still has too much for one response the function can fail with a 5xx. Fall back to shorter windows (7 days, then 1; see
// AdminTools.windowAttempts) so the dashboard still opens, and say which window it ended up with (data.loadedWindow; the time frame control shows it).
const HTTP_STATUS_NAMES = { 400: "Bad Request", 403: "Forbidden", 404: "Not Found", 500: "Internal Server Error", 502: "Bad Gateway", 503: "Service Unavailable", 504: "Gateway Timeout" };

async function loadData(requested = requestedWindow) {
  let resp;
  let loaded = null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), LOAD_TIMEOUT_MS);
  let data;
  try {
  for (const days of AdminTools.windowAttempts(requested)) {
    loaded = days;
    try {
      resp = await adminFetch(`/api/admin/tracks?days=${days}`, { signal: controller.signal });
    } catch (cause) {
      const failure = new Error("network");
      failure.network = true;
      throw failure;
    }
    if (resp.status === 401) throw new Error("unauthorised");
    if (resp.ok || resp.status < 500) break;
  }
  if (!resp.ok) {
    // The raw body (possibly a page of HTML) goes to the console only; the screen gets the status and its plain name.
    const detail = await resp.text().catch(() => "");
    const name = resp.statusText || HTTP_STATUS_NAMES[resp.status] || "";
    const failure = new Error(`Server error ${resp.status}${name ? `: ${name}` : ""}`);
    failure.detail = detail.slice(0, 160);
    throw failure;
  }
  try {
    data = await resp.json();
  } catch (cause) {
    if (controller.signal.aborted) throw Object.assign(new Error("network"), { network: true });
    throw cause;
  }
  } finally {
    clearTimeout(timer);
  }
  data.locations = unpackTrackingEvents(data.locations);
  data.clicks = unpackTrackingEvents(data.clicks);
  data.navigation = unpackTrackingEvents(data.navigation);
  data.walks = unpackTrackingEvents(data.walks); // absent from an older server: no walks
  data.errors = unpackTrackingEvents(data.errors); // likewise
  data.searches = unpackTrackingEvents(data.searches);
  data.tags = unpackTrackingEvents(data.tags);
  data.features = unpackTrackingEvents(data.features);
  data.loadedWindow = loaded;
  return data;
}

// Keep the loaded data and what it says about itself, then derive what is shown (the beta filter). Called only for the newest load, so a late answer never lands here.
function setLoadedData(data) {
  rawData = data;
  loadedWindow = data.loadedWindow || loadedWindow;
  lastMeta = data.meta || null;
  updateEnvBadge(data.meta);
  applyDataFilter();
}

function userHasData(uid) {
  return allData.locations.some((e) => e.uid === uid) || allData.clicks.some((e) => e.uid === uid) || (allData.navigation || []).some((e) => e.uid === uid) || (allData.errors || []).some((e) => e.uid === uid);
}

function applyDataFilter() {
  allData = betaOnly
    ? { ...rawData, locations: AdminTools.onlyBeta(rawData.locations), clicks: AdminTools.onlyBeta(rawData.clicks), navigation: AdminTools.onlyBeta(rawData.navigation), walks: AdminTools.onlyBeta(rawData.walks || []), errors: AdminTools.onlyBeta(rawData.errors || []), searches: AdminTools.onlyBeta(rawData.searches || []), tags: AdminTools.onlyBeta(rawData.tags || []), features: AdminTools.onlyBeta(rawData.features || []) }
    : rawData;
  // A selected user the filter or the new window hides would leave an empty map with no way to see why: clear the selection.
  if (selectedUid && !userHasData(selectedUid)) selectedUid = null;
}

// The days the data on screen covers, or null for all history.
function loadedDays() {
  if (loadedWindow) return loadedWindow === "all" ? null : Number(loadedWindow);
  return Number.isFinite(lastMeta?.windowDays) ? lastMeta.windowDays : null;
}

function audienceText() {
  return selectedUid ? `user ${shortUid(selectedUid)}` : betaOnly ? "beta users" : "all users";
}

// Community verification usage (netlify/functions/community-overlay.js ?admin=1).
async function loadCommunityStats() {
  const resp = await adminFetch("/api/community/overlay?admin=1");
  if (!resp.ok) {
    const failure = new Error(`Server error ${resp.status}`);
    failure.status = resp.status;
    throw failure;
  }
  return resp.json();
}

function communityRow(label, value) {
  return `<tr><th scope="row">${escapeHtml(label)}</th><td>${escapeHtml(value)}</td></tr>`;
}

// The figures part of the Community panel: replaced after a rebuild without touching the buttons or the result line.
function renderCommunityFigures(stats) {
  const row = communityRow;
  const card = (label, value) => `<li class="nav-card"><span class="nav-card-value">${escapeHtml(String(value))}</span><span class="nav-card-label">${escapeHtml(label)}</span></li>`;
  const statusRows = Object.entries(stats.byStatus || {}).sort((a, b) => b[1] - a[1])
    .map(([status, n]) => row(status, n)).join("");
  const days = Object.entries(stats.perDay || {}).sort().slice(-7)
    .map(([day, n]) => row(day, n)).join("");
  return `${stats.generatedAt ? `<p class="admin-community-asof">As of the last snapshot, ${escapeHtml(formatEventTime(new Date(stats.generatedAt).toISOString()))}</p>` : ""}
    <ul class="nav-cards">
      ${card("People reporting (all time)", stats.devices)}
      ${card("Active, last 24 h / 7 days", `${stats.activeDevices1d} / ${stats.activeDevices7d}`)}
      ${card("Reports", stats.reports)}
      ${card("Trees questioned", stats.questioned)}
      ${card("Trees verified", stats.verified)}
      ${card("New trees (unconfirmed / confirmed)", `${stats.newTreesUnconfirmed} / ${stats.newTreesConfirmed}`)}
      ${card("Conflicts awaiting review", Array.isArray(stats.conflictList) ? stats.conflictList.length : stats.conflicts)}
      ${card("Coins awarded", stats.totalPoints)}
    </ul>
    <div class="nav-grid">${renderCommunityConflicts(stats.conflictList)}</div>
    <div class="nav-grid">
      <section class="nav-panel"><h3>By report type</h3><table class="nav-trend-table">${statusRows || row("None yet", "")}</table></section>
      <section class="nav-panel"><h3>Last 7 days with reports</h3><table class="nav-trend-table">${days || row("None yet", "")}</table></section>
    </div>
    <div class="nav-grid">${renderCommunityLeaderboard(stats.leaderboard)}</div>`;
}

const CONFLICT_STATUS_TEXT = {
  VERIFIED: "confirmed as recorded", OPEN_CONFIRMED: "still right", NO_TAG_LIKELY_SAME: "no tag, likely the same tree",
  NO_TAG_UNSURE: "no tag, not sure", DIFFERENT_TREE: "a different tree", NOT_HERE: "not there", MOVED: "moved",
  CLOSED: "closed", RENAMED: "name changed", DETAILS_CHANGED: "details wrong", WRONG_CATEGORY: "wrong type of place",
};

// Which targets the reports disagree about. A snapshot from before the list existed has none to show.
function renderCommunityConflicts(list) {
  const panel = (content) => `<section class="nav-panel nav-panel-wide admin-conflicts"><h3>What conflicts</h3>${content}</section>`;
  if (!Array.isArray(list)) return panel(`<p class="admin-leaderboard-empty">This snapshot doesn't list conflicts yet. Use Rebuild snapshot now to see them.</p>`);
  if (!list.length) return panel(`<p class="admin-leaderboard-empty">No conflicts to review.</p>`);
  const body = list.map((c) => {
    const counts = Object.entries(c.counts || {}).sort((a, b) => b[1] - a[1]);
    const says = counts.map(([status, n]) => `${n} ${n === 1 ? "says" : "say"} ${CONFLICT_STATUS_TEXT[status] || status}`).join(", ");
    const total = counts.reduce((sum, [, n]) => sum + Number(n), 0);
    const name = c.kind === "tree" ? `Tree ${c.ref}` : `Place ${c.ref}`;
    return `<tr><th scope="row">${escapeHtml(name)}</th><td>${escapeHtml(says)}</td><td>${escapeHtml(total)}</td><td>${escapeHtml(dateText(c.t ? new Date(c.t).toISOString() : ""))}</td></tr>`;
  }).join("");
  return panel(`<div class="nav-table-wrap" tabindex="0" role="region" aria-label="Conflicts, scrollable"><table class="nav-trend-table"><caption class="sr-only">Targets with conflicting community reports, latest first</caption>
    <thead><tr><th scope="col">Target</th><th scope="col">Reports disagree</th><th scope="col">Reports</th><th scope="col">Latest</th></tr></thead><tbody>${body}</tbody></table></div>`);
}

// Admin-only: the top contributors by all-time coins, from the last snapshot. Every value is escaped.
function renderCommunityLeaderboard(board) {
  if (!board || !Array.isArray(board.rows)) return `<section class="nav-panel nav-panel-wide admin-leaderboard"><h3>Leaderboard</h3><p class="admin-leaderboard-empty">Could not load the leaderboard.</p></section>`;
  const rows = board.rows;
  const total = Number(board.total) || 0;
  const head = `<h3>Leaderboard</h3>`;
  if (!rows.length) return `<section class="nav-panel nav-panel-wide admin-leaderboard">${head}<p class="admin-leaderboard-empty">No coins yet.</p></section>`;
  const body = rows.map((r) => `<tr><td>${escapeHtml(String(r.rank))}</td><th scope="row">${escapeHtml(r.name)}</th><td>${escapeHtml(String(r.points))}</td><td>${escapeHtml(r.rankName)}</td><td>${escapeHtml(String(r.reports))}</td><td>${escapeHtml(String(r.verified))}</td><td>${escapeHtml(String(r.confirmed))}</td><td>${escapeHtml(String(r.validated))}</td></tr>`).join("");
  const note = total > rows.length ? `Top ${rows.length} of ${total} contributors.` : `${total} ${total === 1 ? "contributor" : "contributors"}.`;
  return `<section class="nav-panel nav-panel-wide admin-leaderboard">${head}<p class="admin-community-asof">${escapeHtml(note)} All-time coins, as of the last snapshot.</p>
    <div class="nav-table-wrap" tabindex="0" role="region" aria-label="Leaderboard, scrollable"><table class="nav-trend-table admin-leaderboard-table"><caption class="sr-only">Community leaderboard by all-time coins</caption>
    <thead><tr><th scope="col">#</th><th scope="col">Name</th><th scope="col">Coins</th><th scope="col">Title</th><th scope="col">Reports</th><th scope="col">Verified</th><th scope="col">Confirmed</th><th scope="col">Register validated</th></tr></thead>
    <tbody>${body}</tbody></table></div></section>`;
}

function renderCommunityStats(stats) {
  return `<div class="admin-panel-actions"><button type="button" class="admin-btn" id="communityRebuildBtn">Rebuild snapshot now</button> <button type="button" class="admin-btn" id="communityValidateBtn">Run reward check now</button></div>
    <span id="communityValidateResult" class="admin-panel-status" role="status"></span>
    <p class="admin-panel-links"><a href="/reports/tree-report" target="_blank" rel="noopener">City of London discrepancy report</a> · <a href="/reports/tree-report?format=csv">CSV</a></p>
    <div id="communityFigures">${renderCommunityFigures(stats)}</div>`;
}

// Plain-language result of the reward check; a GitHub error is cut down to a short single-line reason.
function rewardCheckText(data) {
  const plural = (n, word) => `${n} ${word}${Number(n) === 1 ? "" : "s"}`;
  const register = Number(data.newRegisterRewards) || 0;
  const issues = Number(data.issueRewards) || 0;
  const parts = [];
  if (data.baseline) parts.push("first check done — today's register is now the baseline.");
  else if (!data.registerChecked) parts.push("the register was not checked.");
  const given = [register && plural(register, "register reward"), issues && plural(issues, "issue reward")].filter(Boolean);
  if (given.length) parts.push(`${given.join(" and ")} given.`);
  else if (data.baseline || !data.registerChecked) parts.push("No rewards given yet.");
  else if (!data.issueError) parts.push("nothing new to reward.");
  if (data.issueError) {
    const flat = String(data.issueError).replace(/\s+/g, " ").trim();
    const reason = flat.length > 40 ? `${flat.slice(0, 40).trimEnd()}…` : flat;
    parts.push(`${parts.length ? "Issue" : "issue"} rewards could not be checked${reason ? ` (${reason})` : ""}.`);
  }
  return parts.join(" ");
}

// A password copy left in browser storage by an earlier version is removed on load.
function clearLegacyStoredPassword() {
  for (const store of [sessionStorage, localStorage]) {
    try {
      store.removeItem(LEGACY_SESSION_PASSWORD_KEY);
    } catch {}
  }
}

// ---- Navigation view (daily trend charts) ----

// Journeys for the Navigation view: the same user filter and loaded (time-windowed) data as the stats block.
function navigationJourneysForView() {
  if (typeof deriveNavJourneys !== "function") return [];
  const navEvents = (allData.navigation || []).filter((e) => !selectedUid || e.uid === selectedUid);
  return combineNavJourneys(buildExplicitJourneys(navEvents), deriveNavJourneys(filteredLocations()));
}

const NAV_SVG_W = 420;
const NAV_SVG_WIDE_W = 840;
const NAV_SVG_H = 200;
const NAV_PLOT = { l: 34, r: 34, t: 10, b: 24 };

function navChartFrame(rows, width = NAV_SVG_W) {
  const p = NAV_PLOT;
  const pw = width - p.l - p.r;
  const ph = NAV_SVG_H - p.t - p.b;
  const band = pw / rows.length;
  const step = Math.ceil(rows.length / (width > NAV_SVG_W ? 14 : 6));
  const xLabels = rows.map((r, i) => (i % step === 0
    ? `<text x="${(p.l + band * (i + 0.5)).toFixed(1)}" y="${NAV_SVG_H - 8}" text-anchor="middle">${escapeHtml(r.day.slice(5))}</text>` : "")).join("");
  const grid = (ys) => ys.map((y) => `<line class="nav-grid-line" x1="${p.l}" y1="${y.toFixed(1)}" x2="${width - p.r}" y2="${y.toFixed(1)}"/>`).join("");
  return { p, pw, ph, band, xLabels, width, grid, cx: (i) => p.l + band * (i + 0.5) };
}

function navLinePath(points) {
  // points: [x, y] or null for a gap; returns one path per run plus dots.
  let d = "";
  let pen = false;
  for (const pt of points) {
    if (!pt) { pen = false; continue; }
    d += `${pen ? "L" : "M"}${pt[0].toFixed(1)} ${pt[1].toFixed(1)}`;
    pen = true;
  }
  return d;
}

function navTitle(text) {
  return `<title>${escapeHtml(text)}</title>`;
}

function navTrendChartSvg(rows) {
  const { p, ph, band, xLabels, cx, width, grid } = navChartFrame(rows, NAV_SVG_WIDE_W);
  const max = Math.max(1, ...rows.map((r) => r.started));
  const yCount = (v) => p.t + ph - (v / max) * ph;
  const yRate = (v) => p.t + ph - v * ph;
  const bw = Math.min(18, band * 0.35);
  const rateText = (r) => (r.completionRate === null ? "" : `, ${Math.round(r.completionRate * 100)}%`);
  const dayText = (r) => `${r.day}: ${r.started} started, ${r.completed} completed${rateText(r)}`;
  const bars = rows.map((r, i) => `<rect class="nav-bar-started" x="${(cx(i) - bw).toFixed(1)}" y="${yCount(r.started).toFixed(1)}" width="${bw.toFixed(1)}" height="${(p.t + ph - yCount(r.started)).toFixed(1)}">${navTitle(dayText(r))}</rect>`
    + `<rect class="nav-bar-completed" x="${cx(i).toFixed(1)}" y="${yCount(r.completed).toFixed(1)}" width="${bw.toFixed(1)}" height="${(p.t + ph - yCount(r.completed)).toFixed(1)}">${navTitle(dayText(r))}</rect>`).join("");
  const pts = rows.map((r, i) => (r.completionRate === null ? null : [cx(i), yRate(r.completionRate)]));
  const dots = rows.map((r, i) => (pts[i] ? `<circle class="nav-dot" cx="${pts[i][0].toFixed(1)}" cy="${pts[i][1].toFixed(1)}" r="3.5">${navTitle(dayText(r))}</circle>` : "")).join("");
  const rightTicks = [0, 0.5, 1].map((v) => `<text x="${width - p.r + 4}" y="${(yRate(v) + 4).toFixed(1)}">${v * 100}%</text>`).join("");
  const totalStarted = rows.reduce((a, r) => a + r.started, 0);
  const totalCompleted = rows.reduce((a, r) => a + r.completed, 0);
  const label = `Journeys started and completed per day, with completion rate, over ${rows.length} day${rows.length === 1 ? "" : "s"} from ${rows[0].day} to ${rows[rows.length - 1].day}: ${totalStarted} started, ${totalCompleted} completed.`;
  return `<svg class="nav-chart" viewBox="0 0 ${width} ${NAV_SVG_H}" role="img" aria-label="${escapeHtml(label)}">`
    + grid([p.t, yRate(0.5)])
    + `<line class="nav-axis" x1="${p.l}" y1="${p.t + ph}" x2="${width - p.r}" y2="${p.t + ph}"/>`
    + `<text x="${p.l - 4}" y="${p.t + 4}" text-anchor="end">${max}</text><text x="${p.l - 4}" y="${p.t + ph + 4}" text-anchor="end">0</text>`
    + `${rightTicks}${bars}<path class="nav-line" d="${navLinePath(pts)}"/>${dots}${xLabels}</svg>`;
}

function navBucketChartSvg(rows) {
  const { p, ph, band, xLabels, cx, width, grid } = navChartFrame(rows);
  const keys = ["lt5", "b5to15", "b15to30", "gt30"];
  const names = { lt5: "under 5 min", b5to15: "5-15 min", b15to30: "15-30 min", gt30: "over 30 min" };
  const total = (r) => keys.reduce((a, k) => a + r.timeBuckets[k], 0);
  const max = Math.max(1, ...rows.map(total));
  const bw = Math.min(28, band * 0.6);
  const bars = rows.map((r, i) => {
    let y = p.t + ph;
    return keys.map((k) => {
      const h = (r.timeBuckets[k] / max) * ph;
      y -= h;
      return h > 0 ? `<rect class="nav-bar-${k}" x="${(cx(i) - bw / 2).toFixed(1)}" y="${y.toFixed(1)}" width="${bw.toFixed(1)}" height="${h.toFixed(1)}">${navTitle(`${r.day}: ${r.timeBuckets[k]} ${names[k]} (${total(r)} completed)`)}</rect>` : "";
    }).join("");
  }).join("");
  const sum = (k) => rows.reduce((a, r) => a + r.timeBuckets[k], 0);
  const label = `Completed journeys per day by time to arrive, from ${rows[0].day} to ${rows[rows.length - 1].day}: under 5 minutes ${sum("lt5")}, 5 to 15 minutes ${sum("b5to15")}, 15 to 30 minutes ${sum("b15to30")}, over 30 minutes ${sum("gt30")}.`;
  return `<svg class="nav-chart" viewBox="0 0 ${width} ${NAV_SVG_H}" role="img" aria-label="${escapeHtml(label)}">`
    + grid([p.t, p.t + ph / 2])
    + `<line class="nav-axis" x1="${p.l}" y1="${p.t + ph}" x2="${width - p.r}" y2="${p.t + ph}"/>`
    + `<text x="${p.l - 4}" y="${p.t + 4}" text-anchor="end">${max}</text><text x="${p.l - 4}" y="${p.t + ph + 4}" text-anchor="end">0</text>`
    + `${bars}${xLabels}</svg>`;
}

function navDetourChartSvg(rows) {
  const { p, ph, xLabels, cx, width, grid } = navChartFrame(rows);
  const vals = rows.map((r) => r.medianDetourRatio).filter((v) => v !== null);
  const lo = Math.floor((Math.min(1, ...vals) - 0.1) * 10) / 10;
  const hi = Math.ceil((Math.max(1, ...vals) + 0.1) * 10) / 10;
  const y = (v) => p.t + ph - ((v - lo) / (hi - lo)) * ph;
  const pts = rows.map((r, i) => (r.medianDetourRatio === null ? null : [cx(i), y(r.medianDetourRatio)]));
  const dots = rows.map((r, i) => (pts[i] ? `<circle class="nav-dot nav-dot-detour" cx="${pts[i][0].toFixed(1)}" cy="${pts[i][1].toFixed(1)}" r="3.5">${navTitle(`${r.day}: median detour ${r.medianDetourRatio.toFixed(2)}x`)}</circle>` : "")).join("");
  const label = vals.length
    ? `Median detour ratio per day, from ${rows[0].day} to ${rows[rows.length - 1].day}: lowest ${Math.min(...vals).toFixed(2)}, highest ${Math.max(...vals).toFixed(2)}, where 1.0 is the shortest route.`
    : "Median detour ratio per day: no completed journeys with a detour ratio in this window.";
  return `<svg class="nav-chart" viewBox="0 0 ${width} ${NAV_SVG_H}" role="img" aria-label="${escapeHtml(label)}">`
    + grid([y(hi), (y(hi) + y(lo)) / 2])
    + `<line class="nav-axis" x1="${p.l}" y1="${p.t + ph}" x2="${width - p.r}" y2="${p.t + ph}"/>`
    + `<text x="${p.l - 4}" y="${(y(hi) + 4).toFixed(1)}" text-anchor="end">${hi.toFixed(1)}</text><text x="${p.l - 4}" y="${(y(lo) + 4).toFixed(1)}" text-anchor="end">${lo.toFixed(1)}</text>`
    + `<line class="nav-ref" x1="${p.l}" y1="${y(1).toFixed(1)}" x2="${width - p.r}" y2="${y(1).toFixed(1)}"/>`
    + `<text x="${width - p.r}" y="${(y(1) - 4).toFixed(1)}" text-anchor="end">1.0 shortest route</text>`
    + `<path class="nav-line nav-line-detour" d="${navLinePath(pts)}"/>${dots}${xLabels}</svg>`;
}

function navTable(caption, label, headers, bodyRows) {
  return `<div class="nav-table-wrap" tabindex="0" role="region" aria-label="${escapeHtml(label)}"><table class="nav-trend-table"><caption class="sr-only">${escapeHtml(caption)}</caption>`
    + `<thead><tr>${headers.map((h) => `<th scope="col">${escapeHtml(h)}</th>`).join("")}</tr></thead>`
    + `<tbody>${bodyRows.map((r) => `<tr>${r.map((c, i) => (i === 0 ? `<th scope="row">${escapeHtml(c)}</th>` : `<td>${escapeHtml(c)}</td>`)).join("")}</tr>`).join("")}</tbody></table></div>`;
}

// A table alternative folded away by default; the chart's own label still describes the trend.
function detailsTable(summary, tableHtml) {
  return `<details class="ov-details"><summary>${escapeHtml(summary)}</summary>${tableHtml}</details>`;
}

// "Top destinations this week": journeys started in the last 7 days, grouped by destination.
function navigationDestinationsHtml(journeys) {
  const head = `<h3>Top destinations, last 7 days</h3><p class="nav-note">Counted back from now, within the loaded data and selected user.</p>`;
  const rows = typeof topDestinationsThisWeek === "function" ? topDestinationsThisWeek(journeys, { now: Date.now() }) : [];
  if (!rows.length) return `<section class="nav-panel nav-panel-wide nav-destinations">${head}<p class="nav-empty">No navigation journeys in the last 7 days.</p></section>`;
  const min = (v) => (v === null ? "n/a" : `${v.toFixed(v % 1 ? 1 : 0)} min`);
  const body = rows.map((r) => `<tr><th scope="row"><span class="nav-dest-name">${escapeHtml(r.name)}</span>`
    + `<span class="nav-dest-bar" aria-hidden="true"><span style="width:${Math.max(2, Math.round(r.share * 100))}%"></span></span></th>`
    + `<td>${r.started}</td><td>${r.completed}</td><td>${r.completionRate === null ? "n/a" : `${Math.round(r.completionRate * 100)}%`}</td><td>${min(r.medianMinutesToArrive)}</td></tr>`).join("");
  return `<section class="nav-panel nav-panel-wide nav-destinations">${head}<div class="nav-table-wrap" tabindex="0" role="region" aria-label="Top destinations, scrollable"><table class="nav-trend-table nav-dest-table">`
    + `<caption class="sr-only">Top destinations by journeys started in the last 7 days</caption>`
    + `<thead><tr><th scope="col">Destination</th><th scope="col">Started</th><th scope="col">Completed</th><th scope="col">Completion rate</th><th scope="col">Median time</th></tr></thead>`
    + `<tbody>${body}</tbody></table></div></section>`;
}

function navPanel(cls, title, legend, svg, table, note) {
  return `<section class="nav-panel ${cls}"><h3>${title}</h3>${note ? `<p class="nav-note">${escapeHtml(note)}</p>` : ""}<ul class="nav-legend">${legend}</ul>${svg}${table}</section>`;
}

function navigationViewHtml() {
  const journeys = navigationJourneysForView();
  if (!journeys.length) return `<p class="nav-empty nav-empty-state">${betaOnly && !selectedUid ? `No beta user navigation journeys in this window yet. Activity from before beta users were marked isn't counted here.` : `No navigation journeys in this window${selectedUid ? " for the selected user" : ""}.`}</p>`;
  const s = summariseNavJourneys(journeys);
  const rows = groupJourneysByDay(journeys);
  const pct = (v) => (v === null ? "n/a" : `${Math.round(v * 100)}%`);
  const card = (label, value, title, full) => `<li class="nav-card"${title ? ` title="${escapeHtml(title)}"` : ""}><span class="nav-card-value">${escapeHtml(value)}</span><span class="nav-card-label">${escapeHtml(label)}</span>${full ? `<span class="sr-only">${escapeHtml(full)}</span>` : ""}</li>`;
  const cards = [
    card("Started", String(s.started)),
    card("Completed", String(s.completed)),
    card("Completion rate", pct(s.completionRate)),
    card("Median arrival", s.medianArriveMinutes === null ? "n/a" : `${s.medianArriveMinutes.toFixed(s.medianArriveMinutes % 1 ? 1 : 0)} min`, "Median time to arrive", "median time to arrive"),
    card("Distance walked", `${(s.totalDistanceWalkedM / 1000).toFixed(2)}km`),
    card("Median detour", s.medianDetourRatio === null ? "n/a" : `${s.medianDetourRatio.toFixed(2)}x`, "Median detour ratio: distance walked divided by the shortest route"),
    card("Detour sample", String(s.detourCount), "Number of journeys with a detour ratio", "number of journeys with a detour ratio"),
  ].join("");
  const swatch = (cls, text, line) => `<li><span class="nav-swatch${line ? " nav-swatch-line" : ""} nav-bar-${cls}"></span>${text}</li>`;
  const md = s.medianDetourRatio;
  const detourNote = md === null ? "No completed walks with a route yet."
    : `${md.toFixed(2)}x means the walk was ${Math.round(Math.abs(md - 1) * 100)}% ${md < 1 ? "shorter" : "longer"} than the shortest route.`;
  const ratio = (v) => (v === null ? "n/a" : `${v.toFixed(2)}x`);
  const panel = navPanel;
  return `<ul class="nav-cards">${cards}</ul><p class="nav-note">Started and completed count journeys, not people. Distance includes abandoned walks.</p><div class="nav-grid">`
    + navigationDestinationsHtml(journeys)
    + panel("nav-panel-wide", "Started, completed and completion rate by day",
      `${swatch("started", "Started")}${swatch("completed", "Completed")}<li><span class="nav-swatch nav-swatch-line" style="background:var(--nav-rate)"></span>Completion rate (right axis, 0-100%)</li>`,
      navTrendChartSvg(rows),
      navTable("Journeys by day", "Daily figures, scrollable", ["Day", "Started", "Completed", "Completion rate"], rows.map((r) => [r.day, String(r.started), String(r.completed), pct(r.completionRate)])))
    + panel("", "Time to arrive by day",
      `${swatch("lt5", "Under 5 min")}${swatch("b5to15", "5-15 min")}${swatch("b15to30", "15-30 min")}${swatch("gt30", "Over 30 min")}`,
      navBucketChartSvg(rows),
      navTable("Completed journeys by time to arrive per day", "Daily time to arrive figures, scrollable", ["Day", "Under 5 min", "5-15 min", "15-30 min", "Over 30 min"], rows.map((r) => [r.day, ...["lt5", "b5to15", "b15to30", "gt30"].map((k) => String(r.timeBuckets[k]))])), "Completed journeys only.")
    + panel("", "Median detour by day",
      `<li><span class="nav-swatch nav-swatch-line" style="background:var(--nav-completed)"></span>Median detour ratio</li>`,
      navDetourChartSvg(rows),
      navTable("Median detour ratio per day", "Daily detour figures, scrollable", ["Day", "Median detour", "Journeys with a ratio"], rows.map((r) => [r.day, ratio(r.medianDetourRatio), String(r.detourCount)])), detourNote)
    + `</div>`;
}

function refreshNavigationView() {
  const el = document.getElementById("adminNavigation");
  const body = document.getElementById("adminNavigationBody");
  if (!el || !body || el.hidden) return;
  body.innerHTML = navigationViewHtml();
  const sub = document.getElementById("adminNavigationSub");
  const windowText = AdminTools.windowPhrase(loadedDays());
  if (sub) sub.textContent = `Navigation journeys over ${windowText}, for ${audienceText()}.${selectedUid ? " Choose another user, or all users, on the Map." : ""}`;
}

// ---- Walks view (started, completed and completion per walk) ----

// Walk titles by id, read once from data/walks.json (the app's own file). Best effort: until it arrives, or if it cannot be
// read, a walk shows under its id. Never blocks the page.
let walkNames = {};
let walkIds = null; // Set of the ids in data/walks.json; null until read, when every id is shown (best effort).
let walkNamesRequested = false;
function loadWalkNames() {
  if (walkNamesRequested) return;
  walkNamesRequested = true;
  fetchGeojson("data/walks.json").then((data) => {
    const names = {};
    for (const walk of Array.isArray(data && data.walks) ? data.walks : []) if (walk && typeof walk.id === "string" && typeof walk.title === "string") names[walk.id] = walk.title;
    walkNames = names;
    const ids = (Array.isArray(data && data.walks) ? data.walks : []).filter((w) => w && typeof w.id === "string").map((w) => w.id);
    walkIds = ids.length ? new Set(ids) : null; // an empty or non-array list is unreadable: show every id
    refreshWalksView();
  }).catch(() => { walkNamesRequested = false; });
}

function walksViewHtml() {
  const rows = AdminInsights.summariseWalks(allData.walks || [], { names: walkNames, knownIds: walkIds }).filter((r) => !selectedUid || (allData.walks || []).some((e) => e.uid === selectedUid && e.walkId === r.walkId));
  if (!rows.length) return `<p class="nav-empty nav-empty-state">${betaOnly && !selectedUid ? "No beta user walks in this window yet. Activity from before beta users were marked isn't counted here." : `No walks started in this window${selectedUid ? " for the selected user" : ""}.`}</p>`;
  const totals = rows.reduce((t, r) => ({ opened: t.opened + r.opened, started: t.started + r.started, completed: t.completed + r.completed }), { opened: 0, started: 0, completed: 0 });
  const rate = (r) => (r === null ? "—" : `${Math.round(r * 100)}%`);
  const rateSr = (r) => (r === null ? "no walks started" : `${Math.round(r * 100)} percent`);
  const body = rows.map((r) => `<tr><th scope="row">${escapeHtml(r.name)}</th><td class="num">${r.opened}</td><td class="num">${r.started}</td><td class="num">${r.completed}</td>`
    + `<td class="num"><span aria-hidden="true">${rate(r.completionRate)}</span><span class="sr-only">${rateSr(r.completionRate)}</span></td>`
    + `<td class="num">${r.avgStagesReached === null ? "—" : `${(Math.round(r.avgStagesReached * 10) / 10).toString()}${r.stageCount ? ` of ${r.stageCount}` : ""}`}</td></tr>`).join("");
  return ppChips([["Walks opened", String(totals.opened)], ["Walks started", String(totals.started)], ["Walks completed", String(totals.completed)], ["Completion", rate(totals.started ? Math.min(1, totals.completed / totals.started) : null)]])
    + `<p class="nav-note">Opened, started and completed count walks, not people. A walk started before this time frame can finish inside it.</p>`
    + `<div class="pp-table-wrap" tabindex="0" role="region" aria-label="Walks, scrollable"><table class="pp-table walks-table"><caption class="sr-only">Walks in this time frame, most started first, ${rows.length} shown</caption>`
    + `<thead><tr><th scope="col">Walk</th><th scope="col" class="num">Opened</th><th scope="col" class="num">Started</th><th scope="col" class="num">Completed</th><th scope="col" class="num">Completion</th><th scope="col" class="num">Typical stops reached</th></tr></thead>`
    + `<tbody>${body}</tbody></table></div><p class="ov-scroll-hint" aria-hidden="true">Scroll for more →</p>`;
}

function refreshWalksView() {
  const el = document.getElementById("adminWalks");
  const body = document.getElementById("adminWalksBody");
  if (!el || !body || el.hidden) return;
  loadWalkNames();
  body.innerHTML = walksViewHtml();
  const sub = document.getElementById("adminWalksSub");
  if (sub) sub.textContent = `Walks opened, started and completed over ${AdminTools.windowPhrase(loadedDays())}, for ${audienceText()}.${selectedUid ? " Choose another user, or all users, on the Map." : ""}`;
  refreshScrollCues();
}

// ---- Searches (Places page) and feature use (Overview) ----

const USAGE_COVERAGE_TEXT = "Only people who agreed to usage tracking are covered.";
const SEARCH_ROWS = 25;
const FEATURE_NAMES = { view: "View opened", "3d": "3D map", "offline-save": "Save for offline", report: "Report sent", "tree-photo": "Tree photo", "tree-alerts": "Tree alerts", filter: "Filter changed", other: "Other" };

function usagePanel(cls, title, note, content) {
  return `<section class="nav-panel ${cls}"><h3>${escapeHtml(title)}</h3>${note ? `<p class="nav-note">${escapeHtml(note)}</p>` : ""}${content}</section>`;
}

function searchPanelsHtml() {
  const rows = AdminInsights.summariseSearches(allData.searches || []);
  if (!rows.length) return usagePanel("nav-panel-wide admin-searches", "Searches", USAGE_COVERAGE_TEXT, `<p class="nav-empty">No searches recorded in this time frame.</p>`);
  const missed = rows.filter((r) => !r.picked).sort((a, b) => (b.noResults - a.noResults) || (b.searches - a.searches) || a.query.localeCompare(b.query));
  const top = navTable("Most searched terms", "Searches, scrollable", ["Search", "Times", "Result picked", "People"],
    rows.slice(0, SEARCH_ROWS).map((r) => [r.query, String(r.searches), String(r.picked), String(r.people)]));
  const miss = missed.length
    ? navTable("Searches with no result picked, those with no results first", "Searched, nothing picked, scrollable", ["Search", "Times", "Results shown", "People"],
      missed.slice(0, SEARCH_ROWS).map((r) => [r.query, String(r.searches), r.resultCount ? String(r.resultCount) : "None", String(r.people)]))
    : `<p class="nav-empty">Every search had a result picked.</p>`;
  return usagePanel("nav-panel-wide admin-searches", "Searches", USAGE_COVERAGE_TEXT, top)
    + usagePanel("nav-panel-wide admin-searches-missed", "Searched, nothing picked", "", miss);
}

function tagPanelsHtml() {
  const rows = AdminInsights.summariseTags(allData.tags || []);
  if (!rows.length) return usagePanel("nav-panel-wide admin-tags-missed", "Tag lookups that matched nothing", USAGE_COVERAGE_TEXT, `<p class="nav-empty">No tree tags searched in this time frame.</p>`);
  const missed = rows.filter((r) => !r.matched);
  const miss = missed.length
    ? navTable("Tree tag numbers searched that matched no tree", "Tag lookups that matched nothing, scrollable", ["Tag", "Lookups", "People"],
      missed.slice(0, SEARCH_ROWS).map((r) => [r.tagNumber, String(r.lookups), String(r.people)]))
    : `<p class="nav-empty">Every tag searched matched a tree.</p>`;
  const all = navTable("Tree tag numbers searched", "Tags searched, scrollable", ["Tag", "Lookups", "Matched a tree", "People"],
    rows.slice(0, SEARCH_ROWS).map((r) => [r.tagNumber, String(r.lookups), r.matched ? "Yes" : "No", String(r.people)]));
  return usagePanel("nav-panel-wide admin-tags-missed", "Tag lookups that matched nothing", USAGE_COVERAGE_TEXT, miss)
    + usagePanel("nav-panel-wide admin-tags", "Tags searched", "", all);
}

function featurePanelHtml() {
  const rows = AdminInsights.summariseFeatures(allData.features || []);
  const table = rows.length
    ? navTable("Feature use", "Feature use, scrollable", ["Feature", "Value", "Times", "People"],
      rows.map((r) => [FEATURE_NAMES[r.feature] || r.feature, r.value, String(r.count), String(r.people)]))
    : `<p class="nav-empty">No feature use recorded in this time frame.</p>`;
  return usagePanel("admin-features", "Feature use", USAGE_COVERAGE_TEXT, table);
}

// ---- Errors page: uncaught app errors, grouped ----

const ERRORS_COVERAGE_TEXT = "Only people who agreed to usage tracking are covered.";

function errorsViewHtml(now) {
  const events = (allData.errors || []).filter((e) => !selectedUid || e.uid === selectedUid);
  const rows = AdminInsights.summariseErrors(events);
  const partial = lastMeta?.partial ? `<p class="nav-note">Partial: too much data for one read, newest shown.</p>` : "";
  if (!rows.length) {
    const who = selectedUid ? " for the selected user" : betaOnly ? " for beta users" : "";
    return `${partial}<p class="nav-empty nav-empty-state">No app errors recorded in this window${who}. ${ERRORS_COVERAGE_TEXT} Errors on other people's devices are not recorded.</p>`;
  }
  const source = (r) => (r.source === "other" ? "Other or external script" : r.line ? `${r.source}:${r.line}` : r.source);
  const body = rows.map((r) => `<tr><th scope="row" class="errors-message">${escapeHtml(r.message)}</th>`
    + `<td>${escapeHtml(source(r))}${r.versions.length ? `<span class="errors-version">${escapeHtml(r.versions.join(", "))}</span>` : ""}</td>`
    + `<td>${escapeHtml(r.screens.join(", "))}</td><td>${escapeHtml(r.devices.join(", "))}</td>`
    + `<td class="num">${r.times}</td><td class="num">${r.people}</td><td>${escapeHtml(upFirst(relativeAgo(r.lastSeen, now)))}</td></tr>`).join("");
  return `${partial}<p class="nav-note">${ERRORS_COVERAGE_TEXT} Screen is the part of the app that was open.</p>`
    + `<div class="pp-table-wrap" tabindex="0" role="region" aria-label="Errors, scrollable"><table class="pp-table errors-table"><caption class="sr-only">App errors in this time frame, most recently seen first, ${rows.length} shown</caption>`
    + `<thead><tr><th scope="col">Message</th><th scope="col">Where</th><th scope="col">Screen</th><th scope="col">Device</th><th scope="col" class="num">Times</th><th scope="col" class="num">People</th><th scope="col">Last seen</th></tr></thead>`
    + `<tbody>${body}</tbody></table></div><p class="ov-scroll-hint" aria-hidden="true">Scroll for more →</p>`;
}

function refreshErrorsView() {
  const el = document.getElementById("adminErrors");
  const body = document.getElementById("adminErrorsBody");
  if (!el || !body || el.hidden) return;
  body.innerHTML = errorsViewHtml(Date.now());
  const sub = document.getElementById("adminErrorsSub");
  if (sub) sub.textContent = `Errors the app ran into over ${AdminTools.windowPhrase(loadedDays())}, for ${audienceText()}.${selectedUid ? " Choose another user, or all users, on the Map." : ""}`;
  refreshScrollCues();
}

// ---- Feedback page: open feedback and place reports (GitHub issues) ----

const FEEDBACK_KIND_TEXT = { "place-check": "Place check", "feature-request": "Feature request", "location-issue": "Location issue", "missing-data": "Missing map data", feedback: "Feedback", other: "Report" };

function feedbackHtml(data) {
  const items = Array.isArray(data.items) ? data.items : [];
  if (!items.length) return `<p class="nav-empty nav-empty-state">No open feedback or place reports.</p>`;
  const count = `${items.length} open ${items.length === 1 ? "report" : "reports"}`;
  const note = data.capped ? `Showing the newest ${count}. There are more on GitHub.` : `${count}, newest first.`;
  const rows = items.map((item) => {
    // Only an https link is made clickable.
    const title = /^https:\/\//.test(item.url)
      ? `<a href="${escapeHtml(item.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(item.title)}<span class="sr-only"> (opens GitHub in a new tab)</span></a>`
      : escapeHtml(item.title);
    const comments = `${item.comments} ${item.comments === 1 ? "comment" : "comments"}`;
    return `<li><span class="admin-beta-note">${title}</span><span class="admin-beta-state">#${escapeHtml(item.number)} · ${escapeHtml(FEEDBACK_KIND_TEXT[item.kind] || FEEDBACK_KIND_TEXT.other)} · ${escapeHtml(dateText(item.createdAt))} · ${escapeHtml(comments)}</span></li>`;
  }).join("");
  return `<p class="admin-community-asof">${escapeHtml(note)}</p><section class="nav-panel"><ul class="admin-beta-list" aria-label="Open feedback">${rows}</ul></section>`;
}

// ---- Overview (the landing page: headlines, KPI tiles and charts) ----

const OV_NEW_COLOUR = "var(--chart-new)";
const OV_RETURNING_COLOUR = "var(--chart-returning)";
const OV_SPARK_W = 100;
const OV_SPARK_H = 28;
const WEEKDAY_NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const WEEKDAY_SHORT = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
// The "Try a longer time frame" button on an empty Overview calls this; adminBoot supplies it (the time frame code lives there).
const overviewActions = { changeWindow: null };

const ovCount = (n) => (Number.isFinite(n) ? n.toLocaleString("en-GB") : "—");
const ovPlural = (n, one, many) => `${ovCount(n)} ${n === 1 ? one : many}`;

// "just now", "5 minutes ago", "2 hours ago", "2 days ago".
function upFirst(text) {
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : text;
}

function relativeAgo(ts, now) {
  const t = Date.parse(ts);
  if (!Number.isFinite(t)) return "unknown";
  const minutes = Math.max(0, Math.round((now - t) / 60000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} ${minutes === 1 ? "minute" : "minutes"} ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} ${hours === 1 ? "hour" : "hours"} ago`;
  const days = Math.round(hours / 24);
  return `${days} ${days === 1 ? "day" : "days"} ago`;
}

// Journeys are derived from the loaded locations and navigation events, which is slow: keep them until either list is replaced.
let _journeyCache = { locations: null, navigation: null, journeys: null };
function overviewJourneys() {
  const locations = allData.locations;
  const navigation = allData.navigation || [];
  if (_journeyCache.journeys && _journeyCache.locations === locations && _journeyCache.navigation === allData.navigation) return _journeyCache.journeys;
  const journeys = typeof deriveNavJourneys === "function"
    ? combineNavJourneys(buildExplicitJourneys(navigation), deriveNavJourneys(locations))
    : [];
  _journeyCache = { locations, navigation: allData.navigation, journeys };
  return journeys;
}

function overviewInputs(now) {
  return { locations: allData.locations, clicks: adminClickEvents(), journeys: overviewJourneys(), windowDays: loadedDays(), now };
}

// The aggregated place list for the whole loaded window, kept while the clicks and journeys it came from are the same arrays.
let _placesCache = { clicks: null, journeys: null, rows: null };
function allTopPlaces() {
  const clicks = adminClickEvents();
  const journeys = overviewJourneys();
  if (_placesCache.rows && _placesCache.clicks === clicks && _placesCache.journeys === journeys) return _placesCache.rows;
  const rows = AdminInsights.topPlaces({ clicks, journeys });
  _placesCache = { clicks, journeys, rows };
  return rows;
}

const OV_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
// "2026-09-23" -> "23 Sep", the one date style on the Overview, People and Places charts and tables.
function dayShort(day) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(day));
  return m ? `${Number(m[3])} ${OV_MONTHS[Number(m[2]) - 1]}` : String(day);
}

// Charts are drawn at the width they are shown at, so their text keeps its CSS size (about 12px) on a phone instead of shrinking with the picture.
let ovChartWidthUsed = 0;
const ovChartNeedsWidth = new Set(); // hosts drawn while hidden
function ovChartWidth(hostId) {
  const host = document.getElementById(hostId);
  const w = host ? host.clientWidth : 0;
  ovChartWidthUsed = w;
  if (w) ovChartNeedsWidth.delete(hostId); else ovChartNeedsWidth.add(hostId); // drawn while hidden: draw again when the page is shown
  // The host's width less its card padding (2 x 12px on phones, 2 x 18px beyond) and border.
  const inner = w ? w - (window.matchMedia("(max-width: 720px)").matches ? 26 : 38) : 840;
  return Math.round(Math.max(240, Math.min(1100, inner)));
}

// Frame for the per-day charts: fewer date labels and a taller plot when narrow, labels in "23 Sep" style.
function ovChartFrame(rows, width) {
  const compact = width < 520;
  const height = compact ? 230 : 200;
  const p = { l: 30, r: 10, t: 10, b: 26 };
  const pw = width - p.l - p.r;
  const ph = height - p.t - p.b;
  const band = pw / rows.length;
  const step = Math.max(1, Math.ceil(rows.length / Math.max(2, Math.floor(pw / 64))));
  const xLabels = rows.map((r, i) => (i % step === 0
    ? `<text x="${(p.l + band * (i + 0.5)).toFixed(1)}" y="${height - 8}" text-anchor="middle">${escapeHtml(dayShort(r.day))}</text>` : "")).join("");
  const grid = (ys) => ys.map((y) => `<line class="nav-grid-line" x1="${p.l}" y1="${y.toFixed(1)}" x2="${width - p.r}" y2="${y.toFixed(1)}"/>`).join("");
  return { p, pw, ph, band, xLabels, width, height, grid, cx: (i) => p.l + band * (i + 0.5) };
}

// The change badge. The direction is in the words and the arrow, never in colour alone.
function overviewDelta(item, vs, count = true) {
  const { value, previous, change } = item;
  // "New" is only for counts: a share or a median has nothing to compare with when the previous period had none.
  if (count && previous === 0 && Number.isFinite(value) && value > 0) return { cls: "up", text: "New", sr: `new, none in ${vs}` };
  if (!Number.isFinite(change)) return { cls: "flat", text: "—", sr: `no comparison with ${vs}` };
  const pct = Math.round(Math.abs(change) * 100);
  if (pct === 0) return { cls: "flat", text: "No change", sr: `no change on ${vs}` };
  // A tiny base makes a percentage alarming and meaningless (2 to 0 is "100% down"): say what it was instead.
  if (count && previous < 3) return { cls: "flat", text: `was ${ovCount(previous)}`, sr: `was ${ovCount(previous)} in ${vs}` };
  return change > 0
    ? { cls: "up", text: `▲ ${pct}%`, sr: `up ${pct}% on ${vs}` }
    : { cls: "down", text: `▼ ${pct}%`, sr: `down ${pct}% on ${vs}` };
}

function overviewSparkline(series) {
  if (!Array.isArray(series) || series.length < 2) return "";
  const max = Math.max(1, ...series);
  const step = OV_SPARK_W / (series.length - 1);
  const y = (v) => (OV_SPARK_H - 3 - (v / max) * (OV_SPARK_H - 6)).toFixed(1);
  const d = series.map((v, i) => `${i ? "L" : "M"}${(i * step).toFixed(1)} ${y(v)}`).join("");
  return `<svg class="ov-spark" viewBox="0 0 ${OV_SPARK_W} ${OV_SPARK_H}" preserveAspectRatio="none" aria-hidden="true" focusable="false"><path d="${d}" fill="none" vector-effect="non-scaling-stroke"/></svg>`;
}

function overviewKpiTile({ label, def, item, format, href, vs, trendText, count = true }) {
  const delta = overviewDelta(item, vs, count);
  const peak = Array.isArray(item.spark) && item.spark.length ? Math.max(...item.spark) : 0;
  const trend = item.spark && item.spark.length > 1 ? `<span class="sr-only">Daily trend over ${item.spark.length} days, highest ${ovCount(peak)}${trendText ? ` ${trendText}` : ""}.</span>` : "";
  return `<li><a class="ov-kpi stat-card" href="${escapeHtml(href)}">`
    + `<span class="ov-kpi-label">${escapeHtml(label)}</span>`
    + `<span class="ov-kpi-def">${escapeHtml(def)}</span>`
    + `<span class="ov-kpi-value">${escapeHtml(format(item.value))}</span>`
    + `<span class="ov-delta ov-delta-${delta.cls}"><span aria-hidden="true">${escapeHtml(delta.text)}</span><span class="sr-only">${escapeHtml(delta.sr)}</span></span>`
    + `${overviewSparkline(item.spark)}${trend}<span class="ov-chevron" aria-hidden="true">→</span></a></li>`;
}

// A rectangle with only its top corners rounded, anchored on its bottom edge.
function roundedTopPath(x, y, w, h, r) {
  const rad = Math.max(0, Math.min(r, w / 2, h));
  return `M${x.toFixed(1)} ${(y + h).toFixed(1)}V${(y + rad).toFixed(1)}Q${x.toFixed(1)} ${y.toFixed(1)} ${(x + rad).toFixed(1)} ${y.toFixed(1)}H${(x + w - rad).toFixed(1)}Q${(x + w).toFixed(1)} ${y.toFixed(1)} ${(x + w).toFixed(1)} ${(y + rad).toFixed(1)}V${(y + h).toFixed(1)}Z`;
}

// New against returning people per day: stacked, flat on the baseline, rounded at the top, a 2px gap between the segments.
function overviewPeopleChartSvg(rows, chartWidth) {
  const { p, ph, band, xLabels, cx, width, height, grid } = ovChartFrame(rows, chartWidth);
  const max = Math.max(1, ...rows.map((r) => r.newPeople + r.returningPeople));
  const unit = ph / max;
  const bw = Math.min(26, band * 0.7);
  const base = p.t + ph;
  const GAP = 2;
  const marks = rows.map((r, i) => {
    const x = cx(i) - bw / 2;
    const text = `${dayShort(r.day)}: ${ovPlural(r.newPeople, "new person", "new people")}, ${ovPlural(r.returningPeople, "returning person", "returning people")}`;
    const retH = r.returningPeople * unit;
    const newH = r.newPeople * unit;
    let out = "";
    // Returning sits on the baseline; new people stack above it.
    if (retH > 0) {
      const top = !newH;
      out += `<path class="ov-bar-returning" d="${top ? roundedTopPath(x, base - retH, bw, retH, 4) : `M${x.toFixed(1)} ${base}V${(base - retH).toFixed(1)}H${(x + bw).toFixed(1)}V${base}Z`}"/>`;
    }
    if (newH > 0) {
      const y0 = base - retH - (retH > 0 ? GAP : 0);
      out += `<path class="ov-bar-new" d="${roundedTopPath(x, y0 - newH, bw, newH, 4)}"/>`;
    }
    // One hit area per day, so a quiet day can be read too.
    out += `<rect class="ov-hit" x="${(cx(i) - band / 2).toFixed(1)}" y="${p.t}" width="${band.toFixed(1)}" height="${ph}">${navTitle(text)}</rect>`;
    return out;
  }).join("");
  const totalNew = rows.reduce((a, r) => a + r.newPeople, 0);
  const totalReturning = rows.reduce((a, r) => a + r.returningPeople, 0);
  const label = `People active per day, new and returning, over ${rows.length} day${rows.length === 1 ? "" : "s"} from ${dayShort(rows[0].day)} to ${dayShort(rows[rows.length - 1].day)}: ${ovPlural(totalNew, "new person-day", "new person-days")} and ${ovPlural(totalReturning, "returning person-day", "returning person-days")}.`;
  return `<svg class="nav-chart ov-chart" viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeHtml(label)}">`
    + grid([p.t, p.t + ph / 2])
    + `<line class="nav-axis" x1="${p.l}" y1="${base}" x2="${width - p.r}" y2="${base}"/>`
    + `<text x="${p.l - 4}" y="${p.t + 4}" text-anchor="end">${max}</text><text x="${p.l - 4}" y="${base + 4}" text-anchor="end">0</text>`
    + `${marks}${xLabels}</svg>`;
}

const hourShort = (h) => `${h % 12 === 0 ? 12 : h % 12}${h < 12 ? "am" : "pm"}`;

// The 7 x 24 punchcard: one hue, light to dark, empty cells a neutral tint. Drawn at 1:1 in a scrolling region on phones, so its text stays readable.
function overviewPunchcardSvg(punchcard) {
  const LEFT = 40;
  const TOP = 20;
  const CELL_W = 22;
  const CELL_H = 22;
  const GAP = 2;
  const width = LEFT + 24 * CELL_W;
  const height = TOP + 7 * CELL_H;
  const lerp = (a, b, t) => Math.round(a + (b - a) * t);
  const light = [212, 236, 221];
  const dark = [20, 105, 58];
  const colour = (v) => {
    const t = punchcard.max ? v / punchcard.max : 0;
    return `rgb(${lerp(light[0], dark[0], t)},${lerp(light[1], dark[1], t)},${lerp(light[2], dark[2], t)})`;
  };
  let cells = "";
  for (let w = 0; w < 7; w++) {
    for (let h = 0; h < 24; h++) {
      const v = punchcard.matrix[w][h];
      cells += `<rect class="ov-cell${v > 0 ? "" : " ov-cell-empty"}" x="${LEFT + h * CELL_W}" y="${TOP + w * CELL_H}" width="${CELL_W - GAP}" height="${CELL_H - GAP}" rx="3"${v > 0 ? ` fill="${colour(v)}"` : ""}>${navTitle(`${WEEKDAY_NAMES[w]} ${AdminInsights.hourLabel(h)}: ${ovPlural(v, "person", "people")}`)}</rect>`;
    }
  }
  const dayLabels = WEEKDAY_SHORT.map((d, w) => `<text x="${LEFT - 6}" y="${TOP + w * CELL_H + CELL_H / 2 + 4}" text-anchor="end">${d}</text>`).join("");
  const hourLabels = [0, 3, 6, 9, 12, 15, 18, 21].map((h) => `<text x="${LEFT + h * CELL_W}" y="12">${hourShort(h)}</text>`).join("");
  const slot = punchcard.busiestSlot;
  const label = slot
    ? `Activity by weekday and hour. Busiest: ${WEEKDAY_NAMES[slot.weekday]} around ${AdminInsights.hourLabel(slot.hour)}, ${ovPlural(slot.value, "person", "people")}.`
    : "Activity by weekday and hour: no activity.";
  return `<div class="ov-punch-scroll" tabindex="0" role="region" aria-label="Activity by weekday and hour, scrollable">`
    + `<svg class="nav-chart ov-punchcard" viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeHtml(label)}">${hourLabels}${dayLabels}${cells}</svg></div>`
    + `<p class="ov-scroll-hint" aria-hidden="true">Scroll for more →</p>`;
}

function overviewTopSlots(punchcard) {
  const slots = [];
  for (let w = 0; w < 7; w++) for (let h = 0; h < 24; h++) if (punchcard.matrix[w][h] > 0) slots.push({ w, h, v: punchcard.matrix[w][h] });
  slots.sort((a, b) => b.v - a.v || a.w - b.w || a.h - b.h);
  return slots.slice(0, 5);
}

function overviewFunnelHtml(funnel) {
  const rows = funnel.map((s) => `<li class="ov-funnel-row"><span class="ov-funnel-label">${escapeHtml(s.label)}</span>`
    + `<span class="ov-funnel-track" aria-hidden="true"><span style="width:${s.people ? Math.max(1.5, Math.round(s.shareOfFirst * 1000) / 10) : 0}%"></span></span>`
    + `<span class="ov-funnel-figure">${escapeHtml(ovPlural(s.people, "person", "people"))}, ${Math.round(s.shareOfFirst * 100)}%</span></li>`).join("");
  return `<ol class="ov-funnel">${rows}</ol><p class="nav-note">Each step counts people on their own, as a share of everyone who agreed to usage tracking and sent a location or tap.</p>`;
}

function overviewPlacesHtml(places) {
  if (!places.length) return `<p class="nav-empty ov-none">No places tapped in this window.</p>`;
  const top = Math.max(1, places[0].taps);
  return `<ul class="ov-list">${places.map((p) => `<li><a class="ov-row" href="#places/${escapeHtml(encodeURIComponent(p.key))}">`
    + `<span class="ov-row-main"><span class="ov-row-name">${escapeHtml(p.name)}</span><span class="ov-row-sub">${escapeHtml(upFirst(p.type))}</span>`
    + `<span class="ov-row-bar" aria-hidden="true"><span style="width:${Math.max(3, Math.round((p.taps / top) * 100))}%"></span></span></span>`
    + `<span class="ov-row-figures"><span>${escapeHtml(ovPlural(p.taps, "tap", "taps"))}</span><span>${escapeHtml(ovPlural(p.people, "person", "people"))}</span></span><span class="ov-chevron" aria-hidden="true">→</span></a></li>`).join("")}</ul>`;
}

function overviewPeopleHtml(people, now) {
  if (!people.length) return `<p class="nav-empty ov-none">No people active in this window.</p>`;
  return `<ul class="ov-list">${people.map((p) => `<li><a class="ov-row" href="#people/${escapeHtml(encodeURIComponent(p.uid))}">`
    + `<span class="ov-row-main"><span class="ov-chip"><span class="admin-user-dot" style="background:${userColour(p.uid)}" aria-hidden="true"></span>${escapeHtml(shortUid(p.uid))}</span>`
    + `<span class="ov-row-sub">Last seen ${escapeHtml(relativeAgo(p.lastSeen, now))}</span></span>`
    + `<span class="ov-row-figures"><span>${escapeHtml(ovPlural(p.activeDays, "active day", "active days"))}</span><span>${escapeHtml(ovPlural(p.walks, "walk", "walks"))}</span><span>${escapeHtml(ovPlural(p.taps, "tap", "taps"))}</span></span><span class="ov-chevron" aria-hidden="true">→</span></a></li>`).join("")}</ul>`;
}

function overviewEmptyHtml(idBase = "adminOverview") {
  if (betaOnly && !allData.locations.length && !allData.clicks.length && !(allData.navigation || []).length) {
    return `<div class="ov-empty"><p>${escapeHtml(BETA_EMPTY_TEXT)}</p></div>`;
  }
  const options = AdminTools.WINDOW_OPTIONS;
  const at = options.findIndex((o) => o.value === (loadedWindow || requestedWindow));
  const next = at >= 0 && at < options.length - 1 ? options[at + 1] : null;
  return `<div class="ov-empty"><p>No activity in this window yet. Try a longer time frame.</p>`
    + `${next ? `<button type="button" class="admin-btn admin-btn-primary" id="${idBase}Longer" data-window="${escapeHtml(next.value)}">Show ${escapeHtml(next.value === "all" ? "all history" : next.label)}</button>` : ""}</div>`;
}

function overviewHtml(now) {
  const input = overviewInputs(now);
  const hasActivity = input.locations.length || input.clicks.length || (allData.navigation || []).length;
  const partial = lastMeta?.partial
    ? `<p class="nav-note ov-partial">Partial: too much data for one read, newest shown${lastMeta.oldestDay ? ` (back to ${escapeHtml(lastMeta.oldestDay)}${lastMeta.oldestDayIncomplete ? ", that day only in part" : ""})` : ""}.</p>`
    : "";
  if (!hasActivity) return `${partial}${overviewEmptyHtml()}${(allData.features || []).length ? featurePanelHtml() : ""}`;

  const kpis = AdminInsights.overviewKpis(input);
  const days = AdminInsights.dailyPeople(input);
  const punchcard = AdminInsights.activityPunchcard(input);
  const funnel = AdminInsights.engagementFunnel(input);
  const places = allTopPlaces().slice(0, 6);
  const people = AdminInsights.peopleTable(input)
    .sort((a, b) => b.activeDays - a.activeDays || b.walks - a.walks || b.taps - a.taps || Date.parse(b.lastSeen) - Date.parse(a.lastSeen))
    .slice(0, 6);
  const period = AdminInsights.periodLabel(kpis.periods.days);
  const vs = `the previous ${period}`;
  const headlines = AdminInsights.headlineInsights({ kpis, punchcard, topPlaces: places, funnel, periodLabel: period });

  const minutes = (v) => (v == null ? "—" : `${v < 10 ? Math.round(v * 10) / 10 : Math.round(v)} min`);
  const tiles = [
    { label: "Active people", def: "Agreed to usage tracking and sent a location or tap", item: kpis.activePeople, format: ovCount, href: "#people?seg=active" },
    { label: "New people", def: "First seen in this period (within the loaded data)", item: kpis.newPeople, format: ovCount, href: "#people?seg=new" },
    { label: "Returning", def: "Share who had been active on an earlier day", item: kpis.returningShare, format: (v) => (v == null ? "—" : `${Math.round(v * 100)}%`), href: "#people?seg=returning", trendText: "", count: false },
    { label: "Walks", def: "Separate outings, split after 30 min breaks", item: kpis.walks, format: ovCount, href: "#tracks" },
    { label: "Taps", def: "Places tapped on the map", item: kpis.taps, format: ovCount, href: "#places?sort=taps" },
    { label: "Journeys completed", def: "Directions followed to arrival", item: kpis.journeysCompleted, format: ovCount, href: "#navigation" },
    { label: "Median walk", def: "Typical length of one walk", item: kpis.medianWalkMinutes, format: minutes, href: "#tracks", count: false },
  ].map((t) => overviewKpiTile({ ...t, vs })).join("");

  const swatch = (colour, text) => `<li><span class="nav-swatch" style="background:${colour}"></span>${escapeHtml(text)}</li>`;
  const totalNew = days.reduce((a, r) => a + r.newPeople, 0);
  const totalReturning = days.reduce((a, r) => a + r.returningPeople, 0);
  const peopleChart = days.length
    ? `<ul class="nav-legend">${swatch(OV_NEW_COLOUR, `New (${ovCount(totalNew)} person-days)`)}${swatch(OV_RETURNING_COLOUR, `Returning (${ovCount(totalReturning)} person-days)`)}</ul>`
      + overviewPeopleChartSvg(days, ovChartWidth("adminOverviewBody"))
      + detailsTable("Show daily figures", navTable("People active per day, new and returning", "Daily people figures, scrollable", ["Day", "New", "Returning"], days.map((r) => [dayShort(r.day), String(r.newPeople), String(r.returningPeople)])))
    : `<p class="nav-empty">No people active in this window.</p>`;

  const slot = punchcard.busiestSlot;
  const caption = slot ? `Busiest: ${WEEKDAY_NAMES[slot.weekday]}s around ${AdminInsights.hourLabel(slot.hour)} (${ovPlural(slot.value, "person", "people")}).` : "No activity yet.";
  const topSlots = overviewTopSlots(punchcard);
  const slotsTable = topSlots.length
    ? detailsTable("Show busiest times", navTable("Busiest weekday and hour slots", "Busiest slots, scrollable", ["Slot", "People"], topSlots.map((s) => [`${WEEKDAY_NAMES[s.w]} ${AdminInsights.hourLabel(s.h)}`, String(s.v)])))
    : "";

  return `${partial}`
    + (headlines.length ? `<section class="ov-card ov-headlines" aria-labelledby="ovHeadlinesTitle"><h3 id="ovHeadlinesTitle">What stands out</h3><ul>${headlines.map((h) => `<li><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z"/></svg><span>${escapeHtml(h)}</span></li>`).join("")}</ul></section>` : "")
    + `<ul class="ov-kpis" aria-label="Key figures">${tiles}</ul>`
    + `<section class="nav-panel ov-people-day" aria-labelledby="ovPeopleDayTitle"><h3 id="ovPeopleDayTitle">People by day</h3><p class="nav-note">Everyone active each day. New: first day we saw them in the loaded data. Returning: seen on an earlier day.</p>${peopleChart}</section>`
    + `<div class="ov-two">`
    + `<section class="nav-panel" aria-labelledby="ovWhenTitle"><h3 id="ovWhenTitle">When people use it</h3><p class="nav-note">${escapeHtml(caption)} Each cell counts the different people active in that hour across the whole window.</p>${overviewPunchcardSvg(punchcard)}${slotsTable}</section>`
    + `<section class="nav-panel" aria-labelledby="ovFunnelTitle"><h3 id="ovFunnelTitle">From opening to arriving</h3>${overviewFunnelHtml(funnel)}</section>`
    + `</div><div class="ov-two">`
    + `<section class="nav-panel" aria-labelledby="ovPlacesTitle"><div class="ov-panel-head"><h3 id="ovPlacesTitle">Most tapped places</h3><a class="ov-see-all" href="#places">See all places <span aria-hidden="true">→</span></a></div>${overviewPlacesHtml(places)}</section>`
    + `<section class="nav-panel" aria-labelledby="ovPeopleTitle"><div class="ov-panel-head"><h3 id="ovPeopleTitle">Most active people</h3><a class="ov-see-all" href="#people">See all people <span aria-hidden="true">→</span></a></div>${overviewPeopleHtml(people, now)}</section>`
    + `</div>`
    + featurePanelHtml();
}

function bindLonger(id) {
  const longer = document.getElementById(id);
  if (longer && overviewActions.changeWindow) longer.addEventListener("click", () => overviewActions.changeWindow(longer.dataset.window));
}

function refreshOverview() {
  const el = document.getElementById("adminOverview");
  const body = document.getElementById("adminOverviewBody");
  if (!el || !body || el.hidden) return;
  const now = Date.now();
  body.innerHTML = overviewHtml(now);
  bindLonger("adminOverviewLonger");
  refreshScrollCues();
  const sub = document.getElementById("adminOverviewSub");
  if (sub) {
    const days = loadedDays();
    const { days: half } = AdminInsights.comparisonPeriods({ windowDays: days, now });
    const period = AdminInsights.periodLabel(half);
    sub.textContent = `How people used the app over ${AdminTools.windowPhrase(days)}${betaOnly ? ", for beta users" : ""}. Changes compare the latest ${period} with the ${period} before.`;
  }
}

// ---- People and Places pages ----
// `#people` and `#places` are sortable, searchable tables; `#people/<uid>` and `#places/<key>` are profiles. All figures come from
// AdminInsights over the loaded (time frame and beta filtered) data, so they follow the same filters as Overview.

const ppState = {
  people: { key: "lastSeen", dir: "desc", search: "", rows: [], now: 0, segSet: null },
  places: { key: "taps", dir: "desc", search: "", type: "", rows: [], now: 0 },
};

const ppFinite = (n) => Number.isFinite(n);
const ppMedian = (nums) => {
  if (!nums.length) return null;
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};
// "45 min", "1 h 20 min", "2 h". Under a minute reads "Under 1 min".
function durationText(minutes) {
  if (!ppFinite(minutes)) return "—";
  const total = Math.round(minutes);
  if (total < 1) return minutes > 0 ? "Under 1 min" : "0 min";
  if (total < 60) return `${total} min`;
  const h = Math.floor(total / 60);
  const m = total % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}
const distanceText = (metres) => (ppFinite(metres) ? `${(metres / 1000).toFixed(1)}km` : "—");
function dateTimeText(ts) {
  const t = Date.parse(ts);
  return ppFinite(t) ? new Date(t).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "Unknown time";
}
function dateText(ts) {
  const t = Date.parse(ts);
  return ppFinite(t) ? new Date(t).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "Unknown date";
}
const personHref = (uid) => `#people/${encodeURIComponent(uid)}`;
const placeHref = (key) => `#places/${encodeURIComponent(key)}`;
const personChip = (uid) => `<span class="ov-chip"><span class="admin-user-dot" style="background:${userColour(uid)}" aria-hidden="true"></span>${escapeHtml(shortUid(uid))}</span>`;
const betaBadge = `<span class="pp-beta">Beta</span>`;

const PEOPLE_COLUMNS = [
  { key: "uid", label: "Person", first: "asc", value: (r) => String(r.uid) },
  { key: "lastSeen", label: "Last seen", value: (r) => Date.parse(r.lastSeen) },
  { key: "activeDays", label: "Active days", num: true, value: (r) => r.activeDays },
  { key: "walks", label: "Walks", num: true, value: (r) => r.walks },
  { key: "minutes", label: "Time in app", num: true, value: (r) => r.minutes },
  { key: "distanceM", label: "Distance", num: true, value: (r) => r.distanceM },
  { key: "taps", label: "Taps", num: true, value: (r) => r.taps },
  { key: "journeys", label: "Journeys", hint: "started / arrived", num: true, value: (r) => r.journeysStarted * 100000 + r.journeysArrived },
  { key: "beta", label: "Beta", first: "desc", value: (r) => (r.beta ? 1 : 0) },
];
const PLACES_COLUMNS = [
  { key: "name", label: "Place", first: "asc", value: (r) => r.name.toLowerCase() },
  { key: "type", label: "Type", first: "asc", value: (r) => String(r.type || "") },
  { key: "taps", label: "Taps", num: true, value: (r) => r.taps },
  { key: "people", label: "People", num: true, value: (r) => r.people },
  { key: "journeysStarted", label: "Directions started", num: true, value: (r) => r.journeysStarted },
  { key: "journeysArrived", label: "Arrived", num: true, value: (r) => r.journeysArrived },
  { key: "lastTs", label: "Last tapped", value: (r) => Date.parse(r.lastTs) },
];

function ppSortedRows(rows, columns, state, tieKey) {
  const col = columns.find((c) => c.key === state.key) || columns[0];
  const sign = state.dir === "asc" ? 1 : -1;
  const cmp = (a, b) => {
    const x = col.value(a);
    const y = col.value(b);
    const bad = (v) => typeof v === "number" && !ppFinite(v);
    if (bad(x) !== bad(y)) return bad(x) ? 1 : -1;
    const base = typeof x === "string" ? x.localeCompare(y) : x - y;
    return base * sign || String(tieKey(a)).localeCompare(String(tieKey(b)));
  };
  return [...rows].sort(cmp);
}

function ppHeader(columns, state) {
  return `<thead><tr>${columns.map((c) => {
    const on = state.key === c.key;
    const aria = on ? (state.dir === "asc" ? "ascending" : "descending") : "none";
    return `<th scope="col" aria-sort="${aria}"${c.num ? ` class="num"` : ""}><button type="button" class="pp-sort" data-sort="${c.key}">`
      + `<span>${escapeHtml(c.label)}${c.hint ? `<small>${escapeHtml(c.hint)}</small>` : ""}</span><span class="pp-arrow" aria-hidden="true">${on ? (state.dir === "asc" ? "▲" : "▼") : ""}</span></button></th>`;
  }).join("")}</tr></thead>`;
}

function peopleRowHtml(r, now) {
  const href = personHref(r.uid);
  return `<tr data-href="${escapeHtml(href)}"><th scope="row"><a class="pp-link" href="${escapeHtml(href)}">${personChip(r.uid)}</a></th>`
    + `<td>${escapeHtml(upFirst(relativeAgo(r.lastSeen, now)))}</td><td class="num">${r.activeDays}</td><td class="num">${r.walks}</td>`
    + `<td class="num">${escapeHtml(durationText(r.minutes))}</td><td class="num">${escapeHtml(distanceText(r.distanceM))}</td><td class="num">${r.taps}</td>`
    + `<td class="num"><span aria-hidden="true">${r.journeysStarted} / ${r.journeysArrived}</span><span class="sr-only">${r.journeysStarted} started, ${r.journeysArrived} arrived</span></td>`
    + `<td>${r.beta ? betaBadge : ""}</td></tr>`;
}

const noMatch = (what, search, kind) => `<div class="ov-none pp-nomatch" role="status"><p>No ${what} match${search ? ` “${escapeHtml(search)}”` : ""}.</p>`
  + `${search ? `<button type="button" class="admin-btn" data-clear-search="${kind}">Clear search</button>` : ""}</div>`;

function peopleTableHtml() {
  const st = ppState.people;
  const search = st.search.trim();
  const prefix = search.toLowerCase();
  const rows = ppSortedRows(st.rows.filter((r) => (!st.segSet || st.segSet.has(r.uid)) && (!prefix || String(r.uid).toLowerCase().startsWith(prefix))), PEOPLE_COLUMNS, st, (r) => r.uid);
  if (!rows.length) return noMatch("people", search, "people");
  return `<div class="pp-table-wrap" tabindex="0" role="region" aria-label="People, scrollable"><table class="pp-table"><caption class="sr-only">People active in this time frame, ${rows.length} shown</caption>`
    + `${ppHeader(PEOPLE_COLUMNS, st)}<tbody>${rows.map((r) => peopleRowHtml(r, st.now)).join("")}</tbody></table></div>`
    + `<p class="ov-scroll-hint" aria-hidden="true">Scroll for more →</p>`;
}

function ppChips(items) {
  return `<ul class="pp-chips" aria-label="Summary">${items.map(([label, value]) => `<li class="stat-card"><span class="pp-chip-value">${escapeHtml(value)}</span><span class="pp-chip-label">${escapeHtml(label)}</span></li>`).join("")}</ul>`;
}

const SEGMENTS = {
  new: (period) => `New in the last ${period}`,
  returning: (period) => `Returning in the last ${period}`,
  active: (period) => `Active in the last ${period}`,
};

function peopleListHtml(now) {
  const input = overviewInputs(now);
  const rows = AdminInsights.peopleTable(input);
  const st = ppState.people;
  st.rows = rows;
  st.now = now;
  st.segSet = null;
  if (!rows.length) return overviewEmptyHtml("adminPeople");
  let segChip = "";
  if (Object.hasOwn(SEGMENTS, routeSeg)) {
    const segments = AdminInsights.peopleSegments(input);
    st.segSet = segments[routeSeg];
    const count = rows.filter((r) => st.segSet.has(r.uid)).length;
    const text = SEGMENTS[routeSeg](AdminInsights.periodLabel(segments.periodDays));
    segChip = `<p class="pp-filter"><span class="admin-chip pp-seg-chip"><span>${escapeHtml(text)}</span>`
      + `<a class="admin-chip-x" href="#people" aria-label="Clear filter: ${escapeHtml(text)}">×</a></span>`
      + `<span class="pp-count" role="status">${ovPlural(count, "person", "people")}</span></p>`;
  }
  const returning = rows.filter((r) => r.activeDays > 1).length;
  const chips = ppChips([
    ["People", ovCount(rows.length)],
    ["Median active days", String(Math.round(ppMedian(rows.map((r) => r.activeDays)) * 10) / 10)],
    ["Active on 2+ days", `${Math.round((returning / rows.length) * 100)}%`],
  ]);
  return `${chips}${segChip}<div class="pp-tools"><label class="pp-search" for="adminPeopleSearch"><span>Find a person</span>`
    + `<input id="adminPeopleSearch" type="search" class="admin-select" autocomplete="off" spellcheck="false" placeholder="Search by id (first characters)" value="${escapeHtml(st.search)}"></label></div>`
    + `<div id="adminPeopleTable" class="ov-card pp-card">${peopleTableHtml()}</div>`;
}

// Single-series bars per day (zero-filled), one y axis, a title on every bar and a summarising label.
function ppFillDays(rows, keys) {
  if (!rows.length) return [];
  const byDay = new Map(rows.map((r) => [r.day, r]));
  const out = [];
  const end = Date.parse(`${rows[rows.length - 1].day}T12:00:00Z`);
  for (let t = Date.parse(`${rows[0].day}T12:00:00Z`); t <= end && out.length < 4000; t += 86400000) {
    const day = new Date(t).toISOString().slice(0, 10);
    out.push(byDay.get(day) || { day, ...Object.fromEntries(keys.map((k) => [k, 0])) });
  }
  return out;
}

function ppDayBarsSvg(rows, key, unitOne, unitMany, lead, hostId) {
  if (!rows.length) return "";
  const { p, ph, band, xLabels, cx, width, height, grid } = ovChartFrame(rows, ovChartWidth(hostId));
  const max = Math.max(1, ...rows.map((r) => r[key]));
  const bw = Math.min(26, band * 0.7);
  const base = p.t + ph;
  const total = rows.reduce((a, r) => a + r[key], 0);
  const marks = rows.map((r, i) => {
    const h = (r[key] / max) * ph;
    const x = cx(i) - bw / 2;
    const text = `${dayShort(r.day)}: ${ovPlural(r[key], unitOne, unitMany)}`;
    return (h > 0 ? `<path class="ov-bar-new" d="${roundedTopPath(x, base - h, bw, h, 4)}"/>` : "")
      + `<rect class="ov-hit" x="${(cx(i) - band / 2).toFixed(1)}" y="${p.t}" width="${band.toFixed(1)}" height="${ph}">${navTitle(text)}</rect>`;
  }).join("");
  const label = `${lead} per day over ${rows.length} day${rows.length === 1 ? "" : "s"} from ${dayShort(rows[0].day)} to ${dayShort(rows[rows.length - 1].day)}: ${ovPlural(total, unitOne, unitMany)} in all, most in one day ${ovCount(max)}.`;
  return `<svg class="nav-chart ov-chart" viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeHtml(label)}">`
    + grid([p.t, p.t + ph / 2])
    + `<line class="nav-axis" x1="${p.l}" y1="${base}" x2="${width - p.r}" y2="${base}"/>`
    + `<text x="${p.l - 4}" y="${p.t + 4}" text-anchor="end">${max}</text><text x="${p.l - 4}" y="${base + 4}" text-anchor="end">0</text>`
    + `${marks}${xLabels}</svg>`;
}

const ppKpis = (items) => `<ul class="pp-kpis" aria-label="Key figures">${items.map(([label, value]) => `<li class="pp-kpi stat-card"><span class="ov-kpi-label">${escapeHtml(label)}</span><span class="ov-kpi-value">${escapeHtml(value)}</span></li>`).join("")}</ul>`;
const ppBack = (href, text) => `<a class="pp-back" href="${href}"><span aria-hidden="true">←</span> ${escapeHtml(text)}</a>`;
const ppPanel = (id, title, inner) => `<section class="nav-panel" aria-labelledby="${id}"><h3 id="${id}">${escapeHtml(title)}</h3>${inner}</section>`;
const ppNone = (text) => `<p class="nav-empty ov-none">${escapeHtml(text)}</p>`;

function ppUnknownHtml(backHref, backText, message) {
  return `${ppBack(backHref, backText)}<div class="ov-empty"><p>${escapeHtml(message)}</p><a class="admin-btn" href="${backHref}">${escapeHtml(backText)}</a></div>`;
}

function personProfileHtml(uid, now) {
  const prof = AdminInsights.personProfile(uid, overviewInputs(now));
  if (!prof) return ppUnknownHtml("#people", "All people", "This person has no activity in this time frame.");
  const r = prof.row;
  const head = `${ppBack("#people", "All people")}<header class="pp-head"><h3 class="pp-name">${personChip(uid)}${r.beta ? betaBadge : ""}</h3>`
    + `<p class="pp-sub">First seen ${escapeHtml(dateTimeText(r.firstSeen))}. Last seen ${escapeHtml(relativeAgo(r.lastSeen, now))}.</p>`
    + `<p class="pp-id">Anonymous id <code>${escapeHtml(uid)}</code></p></header>`;
  const kpis = ppKpis([
    ["Active days", ovCount(r.activeDays)], ["Walks", ovCount(r.walks)], ["Time in app", durationText(r.minutes)],
    ["Distance", distanceText(r.distanceM)], ["Taps", ovCount(r.taps)], ["Journeys arrived / started", `${r.journeysArrived} / ${r.journeysStarted}`],
  ]);
  const days = ppFillDays(prof.byDay, ["pings", "taps"]);
  const chart = days.length && days.some((d) => d.pings)
    ? ppDayBarsSvg(days, "pings", "location update", "location updates", "Location updates", "adminPeopleBody")
      + detailsTable("Show daily figures", navTable("Activity by day", "Daily activity figures, scrollable", ["Day", "Location updates", "Taps"], prof.byDay.map((d) => [dayShort(d.day), String(d.pings), String(d.taps)])))
    : ppNone("No location updates in this time frame.") + (prof.byDay.length ? detailsTable("Show daily figures", navTable("Activity by day", "Daily activity figures, scrollable", ["Day", "Location updates", "Taps"], prof.byDay.map((d) => [dayShort(d.day), String(d.pings), String(d.taps)]))) : "");
  const walks = prof.walks.length
    ? `<ul class="ov-list pp-list">${[...prof.walks].reverse().map((w) => `<li class="pp-item"><span class="ov-row-main"><span class="ov-row-name">${escapeHtml(dateTimeText(w.start))}</span>`
      + `<span class="ov-row-sub">${escapeHtml(durationText(w.minutes))} · ${escapeHtml(distanceText(w.distanceM))} · ${ovPlural(w.pings, "location update", "location updates")}</span></span>`
      + `<button type="button" class="pp-link-btn" data-show-walk data-uid="${escapeHtml(uid)}" data-start="${escapeHtml(w.start)}" data-end="${escapeHtml(w.end)}" aria-label="Show the walk on ${escapeHtml(dateTimeText(w.start))} on the map">Show on map</button></li>`).join("")}</ul>`
    : ppNone("No walks with a location in this time frame.");
  const places = prof.places.length
    ? `<ul class="ov-list">${prof.places.map((p) => `<li><a class="ov-row" href="${escapeHtml(placeHref(p.key))}"><span class="ov-row-main"><span class="ov-row-name">${escapeHtml(p.name)}</span><span class="ov-row-sub">${escapeHtml(upFirst(p.type))}</span></span>`
      + `<span class="ov-row-figures"><span>${escapeHtml(ovPlural(p.taps, "tap", "taps"))}</span><span>${escapeHtml(upFirst(relativeAgo(p.lastTs, now)))}</span></span></a></li>`).join("")}</ul>`
    : ppNone("No places tapped in this time frame.");
  const journeys = prof.journeys.length
    ? `<ul class="ov-list pp-list">${[...prof.journeys].reverse().map((j) => {
      const mins = j.arrived && j.arrivedAt ? (Date.parse(j.arrivedAt) - Date.parse(j.startedAt)) / 60000 : null;
      return `<li class="pp-item"><span class="ov-row-main"><span class="ov-row-name">${escapeHtml((j.target && j.target.name) || "Unnamed place")}</span><span class="ov-row-sub">Started ${escapeHtml(dateTimeText(j.startedAt))}</span></span>`
        + `<span class="ov-row-figures"><span>${j.arrived ? "Arrived" : "Did not arrive"}</span>${ppFinite(mins) ? `<span>${escapeHtml(durationText(mins))}</span>` : ""}</span></li>`;
    }).join("")}</ul>`
    : "";
  return `${head}${kpis}${ppPanel("ppActivityTitle", "Activity by day", `<p class="nav-note">Location updates received each day. Taps are in the daily figures.</p>${chart}`)}`
    + `${ppPanel("ppWalksTitle", "Walks", walks)}${ppPanel("ppPlacesTitle", "Places they tapped", places)}`
    + (journeys ? ppPanel("ppJourneysTitle", "Journeys", journeys) : "");
}

function placeRowHtml(r, now, top) {
  const href = placeHref(r.key);
  return `<tr data-href="${escapeHtml(href)}"><th scope="row"><a class="pp-link" href="${escapeHtml(href)}">${escapeHtml(r.name)}</a></th><td>${escapeHtml(upFirst(r.type))}</td>`
    + `<td class="num"><span class="pp-taps"><span class="pp-bar" aria-hidden="true"><span style="width:${Math.max(3, Math.round((r.taps / top) * 100))}%"></span></span>${r.taps}</span></td>`
    + `<td class="num">${r.people}</td><td class="num">${r.journeysStarted}</td><td class="num">${r.journeysArrived}</td><td>${escapeHtml(upFirst(relativeAgo(r.lastTs, now)))}</td></tr>`;
}

function placesTableHtml() {
  const st = ppState.places;
  const needle = st.search.trim().toLowerCase();
  const top = Math.max(1, ...st.rows.map((r) => r.taps));
  const rows = ppSortedRows(st.rows.filter((r) => (!st.type || r.type === st.type) && (!needle || r.name.toLowerCase().includes(needle))), PLACES_COLUMNS, st, (r) => r.key);
  if (!rows.length) return noMatch("places", st.search.trim(), "places");
  return `<div class="pp-table-wrap" tabindex="0" role="region" aria-label="Places, scrollable"><table class="pp-table"><caption class="sr-only">Places tapped in this time frame, ${rows.length} shown</caption>`
    + `${ppHeader(PLACES_COLUMNS, st)}<tbody>${rows.map((r) => placeRowHtml(r, st.now, top)).join("")}</tbody></table></div>`
    + `<p class="ov-scroll-hint" aria-hidden="true">Scroll for more →</p>`;
}

function placesListHtml(now) {
  const rows = allTopPlaces();
  const st = ppState.places;
  st.rows = rows;
  st.now = now;
  if (!rows.length) return `<div class="ov-empty"><p>No places tapped in this time frame yet. Try a longer time frame.</p></div>${tagPanelsHtml()}${searchPanelsHtml()}`;
  const types = [...new Set(rows.map((r) => r.type).filter(Boolean))].sort();
  if (st.type && !types.includes(st.type)) st.type = "";
  const taps = rows.reduce((a, r) => a + r.taps, 0);
  const chips = ppChips([["Places tapped", ovCount(rows.length)], ["Taps", ovCount(taps)], ["Types", ovCount(types.length)]]);
  return `${chips}<div class="pp-tools"><label class="pp-search" for="adminPlacesSearch"><span>Find a place</span>`
    + `<input id="adminPlacesSearch" type="search" class="admin-select" autocomplete="off" spellcheck="false" placeholder="Search by place name" value="${escapeHtml(st.search)}"></label>`
    + `<label class="pp-search" for="adminPlacesType"><span>Type</span><select id="adminPlacesType" class="admin-select"><option value="">All types</option>`
    + `${types.map((t) => `<option value="${escapeHtml(t)}"${st.type === t ? " selected" : ""}>${escapeHtml(upFirst(t))}</option>`).join("")}</select></label></div>`
    + `<div id="adminPlacesTable" class="ov-card pp-card">${placesTableHtml()}</div>`
    + tagPanelsHtml()
    + searchPanelsHtml();
}

function placeProfileHtml(key, now) {
  const prof = AdminInsights.placeProfile(key, { clicks: adminClickEvents(), journeys: overviewJourneys() });
  if (!prof) return ppUnknownHtml("#places", "All places", "This place has no taps in this time frame.");
  const s = prof.summary;
  const completion = s.journeysStarted > 0 ? `${Math.round((s.journeysArrived / s.journeysStarted) * 100)}%` : "—";
  const head = `${ppBack("#places", "All places")}<header class="pp-head"><h3 class="pp-name">${escapeHtml(s.name)}</h3>`
    + `<p class="pp-sub">${escapeHtml(upFirst(s.type))}. Last tapped ${escapeHtml(relativeAgo(s.lastTs, now))}.</p>`
    + `${ppFinite(Number(s.lat)) && s.lat != null && s.lng != null ? `<p><button type="button" class="admin-btn" data-show-place="${escapeHtml(key)}">Show on map</button></p>` : ""}</header>`;
  const kpis = ppKpis([["Taps", ovCount(s.taps)], ["People", ovCount(s.people)], ["Directions started", ovCount(s.journeysStarted)], ["Arrived", ovCount(s.journeysArrived)], ["Completion", completion]]);
  const rowsTable = prof.byDay.map((d) => [dayShort(d.day), String(d.taps), String(d.people)]);
  const chart = ppDayBarsSvg(ppFillDays(prof.byDay, ["taps", "people"]), "taps", "tap", "taps", "Taps", "adminPlacesBody")
    + detailsTable("Show daily figures", navTable("Taps by day", "Daily tap figures, scrollable", ["Day", "Taps", "People"], rowsTable));
  const who = `<ul class="ov-list">${prof.people.map((p) => `<li><a class="ov-row" href="${escapeHtml(personHref(p.uid))}"><span class="ov-row-main">${personChip(p.uid)}<span class="ov-row-sub">Last tapped ${escapeHtml(relativeAgo(p.lastTs, now))}</span></span>`
    + `<span class="ov-row-figures"><span>${escapeHtml(ovPlural(p.taps, "tap", "taps"))}</span></span></a></li>`).join("")}</ul>`;
  const recent = `<ul class="ov-list">${prof.recent.map((e) => `<li class="pp-item"><span class="ov-row-main"><a class="pp-link" href="${escapeHtml(personHref(e.uid))}">${personChip(e.uid)}</a><span class="ov-row-sub">${escapeHtml(sourceLabel(e))}</span></span>`
    + `<span class="ov-row-figures"><span>${escapeHtml(dateTimeText(e.ts))}</span></span></li>`).join("")}</ul>`;
  return `${head}${kpis}${ppPanel("ppTapsTitle", "Taps by day", chart)}`
    + `<div class="ov-two">${ppPanel("ppWhoTitle", "Who tapped it", who)}${ppPanel("ppRecentTitle", "Recent taps", recent)}</div>`;
}

function refreshInsightPage(pageId, bodyId, subId, listHtml, profileHtml, param, searchId) {
  const page = document.getElementById(pageId);
  const body = document.getElementById(bodyId);
  if (!page || !body || page.hidden) return;
  const now = Date.now();
  const hadSearchFocus = searchId && document.activeElement && document.activeElement.id === searchId;
  const caret = hadSearchFocus ? document.activeElement.selectionStart : null;
  body.innerHTML = param ? profileHtml(param, now) : listHtml(now);
  const sub = document.getElementById(subId);
  if (sub) {
    sub.hidden = !!param;
    const phrase = AdminTools.windowPhrase(loadedDays());
    sub.textContent = subId === "adminPeopleSub"
      ? `Everyone active over ${phrase}${betaOnly ? ", for beta users" : ""}. Choose a heading to sort, or a person to see what they did.`
      : `Every place tapped over ${phrase}${betaOnly ? ", for beta users" : ""}. Choose a heading to sort, or a place to see who tapped it.`;
  }
  bindLonger(`${pageId}Longer`);
  refreshScrollCues();
  if (hadSearchFocus) {
    const input = document.getElementById(searchId);
    if (input) { input.focus(); if (caret != null) input.setSelectionRange(caret, caret); }
  }
}
function refreshPeople() {
  refreshInsightPage("adminPeople", "adminPeopleBody", "adminPeopleSub", peopleListHtml, personProfileHtml, activePage === "people" ? routeParam : null, "adminPeopleSearch");
}
function refreshPlaces() {
  refreshInsightPage("adminPlaces", "adminPlacesBody", "adminPlacesSub", placesListHtml, placeProfileHtml, activePage === "places" ? routeParam : null, "adminPlacesSearch");
}

// Sorting, searching, the type filter and whole-row clicks on both lists. Only the table is redrawn, so the search box keeps focus.
function bindInsightPages() {
  for (const [bodyId, name, tableId, tableHtml, searchId] of [
    ["adminPeopleBody", "people", "adminPeopleTable", peopleTableHtml, "adminPeopleSearch"],
    ["adminPlacesBody", "places", "adminPlacesTable", placesTableHtml, "adminPlacesSearch"],
  ]) {
    const body = document.getElementById(bodyId);
    const redraw = () => { const host = document.getElementById(tableId); if (host) host.innerHTML = tableHtml(); refreshScrollCues(); };
    body.addEventListener("click", (event) => {
      const clear = event.target.closest("button[data-clear-search]");
      if (clear) {
        ppState[name].search = "";
        const box = document.getElementById(searchId);
        if (box) { box.value = ""; box.focus(); }
        redraw();
        refreshScrollCues();
        return;
      }
      const sort = event.target.closest("button[data-sort]");
      if (sort) {
        const st = ppState[name];
        const columns = name === "people" ? PEOPLE_COLUMNS : PLACES_COLUMNS;
        const col = columns.find((c) => c.key === sort.dataset.sort);
        if (st.key === col.key) st.dir = st.dir === "asc" ? "desc" : "asc";
        else { st.key = col.key; st.dir = col.first || "desc"; }
        redraw();
        document.querySelector(`#${tableId} button[data-sort="${col.key}"]`)?.focus();
        return;
      }
      const row = event.target.closest("tr[data-href]");
      if (row && !event.target.closest("a, button")) row.querySelector("a")?.click();
    });
    body.addEventListener("input", (event) => {
      if (event.target.id === searchId) { ppState[name].search = event.target.value; redraw(); }
    });
    body.addEventListener("change", (event) => {
      if (event.target.id === "adminPlacesType") { ppState.places.type = event.target.value; redraw(); }
    });
  }
}

// Focus chips ("Person 3f2a9c1d ×", "Place: Oak ×") show which person or place is open. They reflect the route; × returns to the list.
// Choosing "All users" in the list, or the person chip's ×, on the map: show everyone again.
function clearSelectedUser() {
  selectedUid = null;
  closeTrackDetails();
  buildUserList({ reveal: true });
  refreshTimeline();
  render();
}

function renderFocusChips() {
  const area = document.getElementById("adminFocusChips");
  if (!area) return;
  const items = [];
  // On a profile the chip reflects the route; on the map it reflects the chosen user (the same selection as the Users list).
  if (activePage ? focus.uid : selectedUid) {
    if (activePage) items.push({ text: `Person ${shortUid(focus.uid)}`, back: "#people", clear: "Clear person, back to all people" });
    else items.push({ text: `Person ${shortUid(selectedUid)}`, onMap: true, clear: "Clear person, show all users" });
  }
  if (focus.placeKey) {
    const place = allTopPlaces().find((p) => p.key === focus.placeKey);
    items.push({ text: `Place: ${place ? place.name : focus.placeKey.replace(/^[^:]*:/, "")}`, back: "#places", clear: "Clear place, back to all places" });
  }
  // Redrawn only when it changed, so a data refresh never drops focus from a chip's ×.
  const sig = items.map((i) => `${i.onMap ? "map" : i.back}:${i.text}`).join("|");
  if (area.dataset.sig === sig && (sig || !area.firstChild)) return;
  area.dataset.sig = sig;
  area.textContent = "";
  for (const item of items) {
    const chip = document.createElement("span");
    chip.className = "admin-chip";
    const label = document.createElement("span");
    label.textContent = item.text;
    const x = document.createElement("button");
    x.type = "button";
    x.className = "admin-chip-x";
    x.setAttribute("aria-label", item.clear);
    x.textContent = "×";
    x.addEventListener("click", () => {
      if (!item.onMap) { location.hash = item.back; return; }
      clearSelectedUser();
      // the chip is gone: the All users row is where the choice is made (not shown on some phones: the canvas then)
      const all = document.querySelector('#adminUserList [data-uid=""]');
      (all && all.isConnected && all.getClientRects().length ? all : document.getElementById("adminCanvas"))?.focus();
    });
    chip.append(label, x);
    area.append(chip);
  }
}

// ---- Boot ----

async function adminBoot() {
  const loginScreen = document.getElementById("loginScreen");
  const adminApp = document.getElementById("adminApp");
  const loginBtn = document.getElementById("loginBtn");
  const loginError = document.getElementById("loginError");
  const heatmapBtn = document.getElementById("heatmapBtn");
  const tracksBtn = document.getElementById("tracksBtn");
  const refreshBtn = document.getElementById("refreshBtn");
  const logoutBtn = document.getElementById("logoutBtn");
  const canvas = document.getElementById("adminCanvas");
  const zoomInBtn = document.getElementById("zoomInBtn");
  const zoomOutBtn = document.getElementById("zoomOutBtn");
  const resetMapBtn = document.getElementById("resetMapBtn");
  const clickDetailsClose = document.getElementById("adminClickDetailsClose");
  const communityBody = document.getElementById("adminCommunityBody");
  const communityStatus = document.getElementById("adminCommunityStatus");
  const toolbar = document.getElementById("adminToolbar");
  const windowSelect = document.getElementById("adminWindowSelect");
  const windowNote = document.getElementById("adminWindowNote");
  const filterNote = document.getElementById("adminFilterNote");
  const audienceBtns = { all: document.getElementById("adminAudienceAll"), beta: document.getElementById("adminAudienceBeta") };
  const trackDetailsClose = document.getElementById("adminTrackDetailsClose");

  let signedIn = false;
  let reportsToken = 0; // guards the Reports layer's request: only the newest answer lands
  let movedToken = 0; // the same for the Trees in the wrong place layer
  const initialQuery = new URLSearchParams(location.search);
  requestedWindow = AdminTools.normaliseWindow(initialQuery.get("days"));
  betaOnly = initialQuery.get("beta") === "1";
  clearLegacyStoredPassword();
  readSavedViewport();
  ensureAdminLayerNote(); // in the page and empty before the first message, so screen readers announce it
  loadAdminBaseMap();
  setupMapViewportHandlers(canvas, zoomInBtn, zoomOutBtn, resetMapBtn);
  setupMapHover(canvas);
  setupTimeline();
  // On a phone the key starts folded, so the In view card stays small and the map stays clear.
  if (window.matchMedia) {
    const phone = window.matchMedia("(max-width: 720px)");
    const foldKey = () => { if (phone.matches) document.getElementById("adminKey")?.removeAttribute("open"); };
    foldKey();
    phone.addEventListener?.("change", foldKey);
  }
  const inViewToggle = document.getElementById("adminInViewToggle");
  inViewToggle?.addEventListener("click", () => {
    const card = document.getElementById("adminInView");
    const open = card.classList.toggle("is-open");
    inViewToggle.setAttribute("aria-expanded", String(open));
    inViewToggle.setAttribute("aria-label", open ? "Hide busiest places and key" : "Show busiest places and key");
    inViewToggle.firstElementChild.textContent = open ? "\u25BE" : "\u25B8";
    syncSheetClearance();
  });
  document.getElementById("adminInViewPlaces")?.addEventListener("click", (event) => {
    const btn = event.target.closest && event.target.closest("[data-place-key]");
    if (btn) openPlaceSheet(btn.dataset.placeKey);
  });

  const refreshStatus = document.getElementById("adminRefreshStatus");
  const communityRetry = document.getElementById("adminCommunityRetry");

  // The sign-in card stays hidden (admin-checking, set before first paint in admin.html) until the check below resolves.
  // The safety timer in admin.html is only cancelled once the check has resolved (endChecking), so a hung check or a throw before it can never leave the note up forever.
  const endChecking = () => {
    clearTimeout(Number(document.documentElement.dataset.checkTimer));
    document.documentElement.classList.remove("admin-checking");
  };

  let sessionId = 0; // bumped on sign-out so a late response cannot bring old data back
  let lastLoadedAt = null;

  function clockText(date) {
    const pad = (n) => String(n).padStart(2, "0");
    return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }

  // The refresh note changes the map's height, so lay the map out again.
  function relayout() {
    invalidateMapFit();
    render();
  }

  function setRefreshNote(text, announceAgain = false) {
    if (refreshStatus.textContent === text) {
      // Same words again: write the live region afresh (no layout change) so it is announced once more.
      if (announceAgain && text) refreshStatus.replaceChildren(document.createTextNode(text));
      return;
    }
    refreshStatus.textContent = text;
    relayout();
  }

  let refreshHadFocus = false;
  function setRefreshing(busy) {
    // A disabled button drops focus to the body: give it back when the refresh is over.
    if (busy && !refreshBtn.disabled) refreshHadFocus = document.activeElement === refreshBtn;
    refreshBtn.disabled = busy;
    if (!busy && refreshHadFocus && (!document.activeElement || document.activeElement === document.body)) refreshBtn.focus();
    if (!busy) refreshHadFocus = false;
    refreshBtn.textContent = busy ? "Refreshing…" : "Refresh";
    if (busy) refreshBtn.setAttribute("aria-busy", "true");
    else refreshBtn.removeAttribute("aria-busy");
  }

  // ---- Time frame and beta filter (toolbar under the top bar) ----
  windowSelect.replaceChildren(...AdminTools.WINDOW_OPTIONS.map((o) => {
    const option = document.createElement("option");
    option.value = o.value;
    option.textContent = o.label;
    return option;
  }));
  let loadSeq = 0; // newest load wins: a slower, older answer is dropped

  function syncUrl() {
    const query = new URLSearchParams(location.search);
    if (requestedWindow === AdminTools.DEFAULT_WINDOW) query.delete("days"); else query.set("days", requestedWindow);
    if (betaOnly) query.set("beta", "1"); else query.delete("beta");
    const text = query.toString();
    history.replaceState(null, "", `${location.pathname}${text ? `?${text}` : ""}${location.hash}`);
  }

  // The control shows the window actually loaded, which is shorter than the one asked for after a fallback.
  function syncToolbar() {
    windowSelect.value = loadedWindow && AdminTools.WINDOW_OPTIONS.some((o) => o.value === loadedWindow) ? loadedWindow : requestedWindow;
    audienceBtns.all.setAttribute("aria-pressed", betaOnly ? "false" : "true");
    audienceBtns.beta.setAttribute("aria-pressed", betaOnly ? "true" : "false");
    audienceBtns.all.classList.toggle("active", !betaOnly);
    audienceBtns.beta.classList.toggle("active", betaOnly);
  }

  function setToolbarBusy(busy) {
    toolbar.setAttribute("aria-busy", busy ? "true" : "false");
  }

  // Beta users only, with nothing to show: say why (events are only marked from the release of beta tagging on).
  function updateFilterNote() {
    const empty = betaOnly && !allData.locations.length && !allData.clicks.length && !(allData.navigation || []).length && !(allData.errors || []).length;
    setStatusText(filterNote, empty ? BETA_EMPTY_TEXT : betaOnly ? BETA_CAVEAT_TEXT : "");
  }

  // Redraw everything that depends on the data or the filters.
  function renderAll() {
    buildUserList();
    refreshOverview();
    refreshPeople();
    refreshPlaces();
    refreshErrorsView();
    renderFocusChips();
    refreshClickDetails();
    refreshTrackDetails();
    updateFilterNote();
    syncToolbar();
    refreshTimeline();
    render();
  }

  // One result of a load (first, Refresh, auto-refresh or a time frame change) landing on screen.
  function applyLoaded(data, asked) {
    if (asked !== committedWindow) stopPlayback(); // a new time frame ends a replay (refreshTimeline then clamps the playhead into the new span)
    committedWindow = asked;
    setLoadedData(data);
    lastLoadedAt = new Date();
    setRefreshNote("");
    setStatusText(windowNote, loadedWindow !== asked ? `Showing ${AdminTools.windowPhrase(loadedDays())}: ${AdminTools.windowPhrase(asked === "all" ? null : Number(asked))} was too much to load.` : "");
    renderAll();
  }

  // A load for another window failed: go back to the window the data on screen was asked for, in the control, the address and a note.
  function revertWindow(failed, { quiet = false } = {}) {
    requestedWindow = committedWindow;
    syncUrl();
    syncToolbar();
    if (quiet) { windowNote.textContent = ""; return; }
    windowNote.textContent = `Could not load ${AdminTools.windowPhrase(failed === "all" ? null : Number(failed))}. Still showing ${AdminTools.windowPhrase(loadedDays())}.`;
  }

  async function changeWindow(value) {
    const asked = AdminTools.normaliseWindow(value);
    requestedWindow = asked;
    syncUrl();
    const seq = ++loadSeq;
    const sid = sessionId;
    setToolbarBusy(true);
    windowNote.textContent = `Loading ${AdminTools.windowPhrase(asked === "all" ? null : Number(asked))}…`;
    try {
      const data = await loadData(asked);
      if (seq !== loadSeq || sid !== sessionId) return;
      applyLoaded(data, asked);
    } catch (err) {
      if (seq !== loadSeq || sid !== sessionId) return;
      if (err.message === "unauthorised") { forgetSession("Admin session expired. Sign in again."); return; }
      // Keep the data (and the window it covers) on screen; the next Refresh uses the window that works.
      revertWindow(asked);
    } finally {
      if (seq === loadSeq && sid === sessionId) setToolbarBusy(false);
    }
  }

  function setAudience(onlyBeta) {
    if (betaOnly === onlyBeta) return;
    betaOnly = onlyBeta;
    syncUrl();
    closeTrackDetails();
    applyDataFilter();
    renderAll();
  }

  windowSelect.addEventListener("change", () => changeWindow(windowSelect.value));
  audienceBtns.all.addEventListener("click", () => setAudience(false));
  audienceBtns.beta.addEventListener("click", () => setAudience(true));

  function showAdminApp() {
    endChecking();
    loginScreen.hidden = true;
    adminApp.hidden = false;
    lastLoadedAt = new Date();
    committedWindow = requestedWindow;
    setRefreshNote("");
    windowNote.textContent = loadedWindow !== requestedWindow ? `Showing ${AdminTools.windowPhrase(loadedDays())}: ${AdminTools.windowPhrase(requestedWindow === "all" ? null : Number(requestedWindow))} was too much to load.` : "";
    buildUserList();
    refreshClickDetails();
    refreshTrackDetails();
    updateFilterNote();
    syncToolbar();
    refreshScrollCues();
    const route = parseRoute();
    if (route.alias) history.replaceState(null, "", `${location.pathname}${location.search}#${route.view}`);
    applyView(route.view, { focusHeading: PAGE_VIEWS.includes(route.view), param: route.param, seg: route.seg, sort: route.sort });
    requestAnimationFrame(render);
  }

  // The signed-in name at the foot of the navigation (from GET /api/admin/me); hidden when there is none.
  function setSignedInName(name) {
    document.getElementById("adminSignedInName").textContent = name;
    document.getElementById("adminSignedIn").hidden = !name;
  }

  function showLogin(message = "") {
    endChecking();
    adminApp.hidden = true;
    loginScreen.hidden = false;
    loginError.textContent = message;
  }

  function forgetSession(message = "") {
    sessionId++;
    signedIn = false;
    setRefreshing(false); // an answer still on its way is ignored, so it can no longer re-enable the button
    communityAction = null;
    communityResultStash = "";
    rawData = { locations: [], clicks: [], navigation: [], walks: [], errors: [] };
    allData = rawData;
    resetDataCaches(); // location pings must not stay in memory after sign-out
    loadedWindow = null;
    loadSeq++;
    setToolbarBusy(false);
    windowNote.textContent = "";
    filterNote.textContent = "";
    selectedUid = null;
    selectedClickKey = null;
    stopPlayback();
    tl.range = null;
    tl.head = null;
    // Nothing from this session may reappear at the next sign-in: close the tap details and the track sheet (closeClickDetails closes both), leave the pages and empty what they held.
    closeClickDetails();
    reportsToken++;
    resetReportsLayer();
    movedToken++;
    resetMovedLayer();
    resetView();
    buildUserList(); // the Users list and the In view card held this session's people and places: empty them too
    for (const id of ["adminInViewPlaces", "adminInViewSummary"]) { const el = document.getElementById(id); if (el) el.textContent = ""; }
    _inView.locations = null;
    resetBetaPanel();
    feedbackToken++;
    for (const id of ["adminFeedbackBody", "adminFeedbackStatus", "adminErrorsBody"]) document.getElementById(id).textContent = "";
    document.getElementById("adminFeedbackRetry").hidden = true;
    communityToken++;
    communityBody.textContent = "";
    communityStatus.textContent = "";
    communityRetry.hidden = true;
    document.getElementById("adminClickDetailsBody").textContent = "";
    setSignedInName("");
    setRefreshNote("");
    showLogin(message);
    loginBtn.focus();
  }

  // On load, ask the server who is signed in (the HttpOnly cookie rides along). 200 shows the dashboard, 401 the
  // sign-in card. Coming back from Auth0 with ?signin=denied|failed shows why, then the address is cleaned.
  const signinResult = new URLSearchParams(location.search).get("signin");
  const signinMessage = Object.prototype.hasOwnProperty.call(SIGNIN_MESSAGES, signinResult) ? SIGNIN_MESSAGES[signinResult] : "";
  if (signinResult !== null) history.replaceState(null, "", `/admin${location.hash}`);
  async function restoreSession() {
    try {
      // A check that never answers is a failed check: abort after 8 s.
      const controller = new AbortController();
      const abortTimer = setTimeout(() => controller.abort(), ME_CHECK_TIMEOUT_MS);
      let me;
      try { me = await adminFetch("/api/admin/me", { signal: controller.signal }); } finally { clearTimeout(abortTimer); }
      if (me.status === 401) { showLogin(signinMessage); return; }
      if (!me.ok) throw Object.assign(new Error(`Server error ${me.status}`), { status: me.status });
      const who = await me.json().catch(() => null);
      setSignedInName(who && typeof who.name === "string" ? who.name : "");
      const data = await loadData();
      setLoadedData(data);
      signedIn = true;
      showAdminApp();
    } catch (err) {
      console.error("[admin] could not restore the sign-in:", err, err.detail || "");
      if (err.message === "unauthorised") showLogin(signinMessage || "Admin session expired. Sign in again.");
      else {
        showLogin(err.network || err instanceof TypeError ? "Could not reach the server. Check your connection, then reload the page." : "Could not check your sign-in. Reload the page, then sign in.");
      }
    }
  }
  restoreSession();

  const navLinks = {
    overview: document.getElementById("overviewBtn"),
    people: document.getElementById("peopleBtn"),
    places: document.getElementById("placesBtn"),
    navigation: document.getElementById("navigationBtn"),
    walks: document.getElementById("walksBtn"),
    errors: document.getElementById("errorsBtn"),
    feedback: document.getElementById("feedbackBtn"),
    map: document.getElementById("mapBtn"),
    community: document.getElementById("communityBtn"),
    beta: document.getElementById("betaBtn"),
  };
  const mapArea = document.querySelector(".admin-map-area");
  const sidebar = document.querySelector(".admin-sidebar");
  // Pages sit beside the map area, never over it: the map area is hidden while one is shown. The Users list is the map's
  // user filter, so only the map shows it. The filters bar (time frame, audience) is for every page except Community and Beta.
  const PAGES = {
    overview: { el: document.getElementById("adminOverview"), title: "adminOverviewTitle", link: navLinks.overview, filters: true, label: "Overview" },
    people: { el: document.getElementById("adminPeople"), title: "adminPeopleTitle", link: navLinks.people, filters: true, label: "People" },
    places: { el: document.getElementById("adminPlaces"), title: "adminPlacesTitle", link: navLinks.places, filters: true, label: "Places" },
    navigation: { el: document.getElementById("adminNavigation"), title: "adminNavigationTitle", link: navLinks.navigation, filters: true, label: "Navigation" },
    walks: { el: document.getElementById("adminWalks"), title: "adminWalksTitle", link: navLinks.walks, filters: true, label: "Walks" },
    errors: { el: document.getElementById("adminErrors"), title: "adminErrorsTitle", link: navLinks.errors, filters: true, label: "Errors" },
    community: { el: document.getElementById("adminCommunity"), title: "adminCommunityTitle", link: navLinks.community, filters: false, label: "Community" },
    beta: { el: document.getElementById("adminBeta"), title: "adminBetaTitle", link: navLinks.beta, filters: false, label: "Beta" },
    feedback: { el: document.getElementById("adminFeedback"), title: "adminFeedbackTitle", link: navLinks.feedback, filters: false, label: "Feedback" },
  };
  const ROUTE_VIEWS = [...MAP_VIEWS, ...PAGE_VIEWS];

  // One route parser: `#<view>` or `#<view>/<param>`. `#stats` (the retired Stats page) is an alias for Overview.
  // An empty or unknown hash is Overview. The param is decoded; a malformed one is kept as typed.
  function parseRoute(hash = location.hash) {
    let raw = String(hash || "").replace(/^#/, "");
    const mark = raw.indexOf("?");
    const query = new URLSearchParams(mark === -1 ? "" : raw.slice(mark + 1));
    if (mark !== -1) raw = raw.slice(0, mark);
    const slash = raw.indexOf("/");
    const name = slash === -1 ? raw : raw.slice(0, slash);
    let param = slash === -1 ? "" : raw.slice(slash + 1);
    try { param = decodeURIComponent(param); } catch { /* keep as typed */ }
    if (name === "stats") return { view: "overview", param: null, alias: true };
    if (!ROUTE_VIEWS.includes(name)) return { view: "overview", param: null };
    const seg = name === "people" && !param && Object.hasOwn(SEGMENTS, query.get("seg")) ? query.get("seg") : "";
    return { view: name, param: param || null, seg, sort: name === "places" && !param ? query.get("sort") || "" : "" };
  }
  const currentView = () => activePage || viewMode;
  const routeHash = (name, param, seg = "", sort = "") => `#${name}${param ? `/${encodeURIComponent(param)}` : ""}${seg ? `?seg=${encodeURIComponent(seg)}` : sort ? `?sort=${encodeURIComponent(sort)}` : ""}`;

  // Show one view: a page (map area hidden, tap details closed) or a map view. Entering Community or Beta loads its data.
  // The People and Places pages read `routeParam` (a uid or place key) and set `focus`, which the filter chips show.
  function applyView(name, { focusHeading = false, param = null, seg = "", sort = "" } = {}) {
    const wasPage = activePage;
    routeParam = param;
    routeSeg = seg;
    routeSort = sort;
    if (name === "places" && sort === "taps") { ppState.places.key = "taps"; ppState.places.dir = "desc"; }
    // Leaving a page hides its focused heading: decide before hiding (browsers fix focus up at different times), then hand it to the matching view button.
    const lostFocus = wasPage && PAGES[wasPage].el.contains(document.activeElement);
    if (PAGES[name]) {
      closeClickDetails();
      for (const [key, page] of Object.entries(PAGES)) page.el.hidden = key !== name;
      activePage = name;
      releaseMapCanvases();
      stopPlayback();
      mapArea.hidden = true;
      sidebar.hidden = true;
      toolbar.hidden = !PAGES[name].filters;
      setActiveView(name);
      focus.uid = name === "people" ? param : null;
      focus.placeKey = name === "places" ? param : null;
      const refreshers = { overview: refreshOverview, people: refreshPeople, places: refreshPlaces, navigation: refreshNavigationView, walks: refreshWalksView, errors: refreshErrorsView };
      if (refreshers[name]) {
        refreshers[name]();
        if (ovChartNeedsWidth.has(`admin${name[0].toUpperCase()}${name.slice(1)}Body`)) refreshers[name](); // its charts were first drawn while hidden (no width): draw them again at the shown width
      }
      const loaders = { community: loadCommunity, beta: loadBeta, feedback: loadFeedback };
      if (loaders[name] && wasPage !== name) loaders[name]();
      renderFocusChips();
      if (focusHeading) document.getElementById(PAGES[name].title).focus({ preventScroll: true });
      return;
    }
    activePage = null;
    focus.uid = null;
    focus.placeKey = null;
    viewMode = name;
    mapArea.dataset.view = name;
    for (const page of Object.values(PAGES)) page.el.hidden = true;
    sidebar.hidden = false;
    toolbar.hidden = false;
    mapArea.hidden = false;
    syncTimelineUi();
    // Start and stop markers and the track sheet are for the Tracks view only.
    if (name === "heatmap") closeTrackDetails();
    if (adminApp.hidden === false) buildUserList();
    setActiveView(name);
    renderFocusChips();
    if (lostFocus) (name === "heatmap" ? heatmapBtn : tracksBtn).focus();
    if (wasPage) invalidateMapFit();
    render();
  }
  // Moves go through the hash so the browser's Back and Forward restore the view.
  function goToView(name, param = null, opts = {}) {
    applyView(name, { ...opts, param });
    const target = routeHash(name, param, opts.seg, opts.sort);
    if (location.hash !== target && !(name === "overview" && !param && !location.hash)) location.hash = target;
  }
  function resetView() {
    applyView("overview");
    if (location.hash) history.replaceState(null, "", location.pathname + location.search);
  }
  function setActiveView(name) {
    const onMap = !PAGES[name];
    // The Map link returns to the map view last used.
    navLinks.map.setAttribute("href", `#${onMap ? name : viewMode}`);
    for (const [key, link] of Object.entries(navLinks)) {
      const active = key === "map" ? onMap : key === name;
      if (active) link.setAttribute("aria-current", "page"); else link.removeAttribute("aria-current");
      link.classList.toggle("active", active);
    }
    for (const [mode, btn] of [["tracks", tracksBtn], ["heatmap", heatmapBtn]]) {
      btn.classList.toggle("active", onMap && mode === name);
      btn.setAttribute("aria-pressed", onMap && mode === name ? "true" : "false");
    }
    // On a phone the nav row scrolls: keep the current item in view.
    const current = navLinks[onMap ? "map" : name];
    if (!adminApp.hidden && window.matchMedia("(max-width: 720px)").matches) current.scrollIntoView({ inline: "nearest", block: "nearest" });
  }
  tracksBtn.addEventListener("click", () => goToView("tracks"));
  heatmapBtn.addEventListener("click", () => goToView("heatmap"));
  // Route links (rail, tiles, rows) are plain `<a href="#view/param">`: a normal click goes through goToView, so focus moves to the new page's heading.
  adminApp.addEventListener("click", (event) => {
    const link = event.target.closest && event.target.closest('a[href^="#"]');
    if (!link || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const route = parseRoute(link.getAttribute("href"));
    event.preventDefault();
    const next = route.alias ? { ...route, param: null } : route;
    const same = next.view === currentView() && next.param === routeParam && (next.seg || "") === routeSeg && (next.sort || "") === routeSort;
    if (same) { if (PAGES[next.view]) document.getElementById(PAGES[next.view].title).focus({ preventScroll: true }); return; }
    goToView(next.view, next.param, { focusHeading: PAGE_VIEWS.includes(next.view), seg: next.seg, sort: next.sort });
  });
  window.addEventListener("hashchange", () => {
    if (adminApp.hidden) return;
    const route = parseRoute();
    if (route.alias) history.replaceState(null, "", `${location.pathname}${location.search}#${route.view}`);
    if (route.view !== currentView() || route.param !== routeParam || (route.seg || "") !== routeSeg || (route.sort || "") !== routeSort) applyView(route.view, { focusHeading: PAGE_VIEWS.includes(route.view), param: route.param, seg: route.seg, sort: route.sort });
  });
  overviewActions.changeWindow = (value) => changeWindow(value);
  bindInsightPages();
  // "Show on map" in a profile: the person's walk in the track details sheet, or the place's tap details.
  adminApp.addEventListener("click", (event) => {
    const walkBtn = event.target.closest && event.target.closest("[data-show-walk]");
    if (walkBtn) {
      const uid = walkBtn.dataset.uid;
      selectedUid = uid;
      goToView("tracks");
      const at = walkIndexBySpan(walksFor(uid), { start: Date.parse(walkBtn.dataset.start), end: Date.parse(walkBtn.dataset.end) });
      openTrackDetails(uid, false, at >= 0 ? at : undefined);
      showDayOnTimeline(Date.parse(walkBtn.dataset.start)); // the timeline narrows to that walk's day
      return;
    }
    const placeBtn = event.target.closest && event.target.closest("[data-show-place]");
    if (placeBtn) {
      selectedUid = null;
      goToView("tracks");
      closeTrackDetails();
      hideReportDetails();
      selectedClickKey = placeBtn.dataset.showPlace;
      renderClickDetails(selectedClickKey);
      render();
      if (!document.getElementById("adminClickDetails")?.hidden) document.getElementById("adminClickDetailsClose")?.focus();
    }
  });

  // ---- Community panel ----
  let communityToken = 0;
  // One rebuild / reward check at a time, even if the panel is closed and reopened meanwhile: the fresh buttons come up
  // disabled with the progress text. A result that finds no result line is kept for the next render.
  let communityAction = null;
  let communityResultStash = "";

  function setCommunityBusy(busy, text) {
    const rebuildBtn = document.getElementById("communityRebuildBtn");
    const validateBtn = document.getElementById("communityValidateBtn");
    const result = document.getElementById("communityValidateResult");
    if (!rebuildBtn || !validateBtn || !result) return false;
    rebuildBtn.disabled = busy;
    validateBtn.disabled = busy;
    result.textContent = text;
    return true;
  }

  async function loadCommunity() {
    const token = ++communityToken;
    communityRetry.hidden = true;
    communityBody.textContent = "";
    communityStatus.textContent = "Loading…";
    const sid = sessionId;
    try {
      const html = renderCommunityStats(await loadCommunityStats());
      if (token !== communityToken || sid !== sessionId) return;
      communityStatus.textContent = "";
      communityBody.innerHTML = html;
      document.getElementById("communityRebuildBtn").addEventListener("click", () => runCommunityAction({
        buttonId: "communityRebuildBtn",
        name: "Rebuild",
        progress: "Rebuilding…",
        url: "/api/community/rebuild",
        failure: "Could not rebuild the snapshot",
        success: (data) => `Rebuilt from ${data.reports} reports (${data.targets} trees on the overlay).`,
        refreshFigures: true,
      }));
      document.getElementById("communityValidateBtn").addEventListener("click", () => runCommunityAction({
        buttonId: "communityValidateBtn",
        name: "Reward check",
        progress: "Checking rewards…",
        url: "/api/community/validate",
        failure: "Could not run the reward check",
        success: rewardCheckText,
      }));
      if (communityAction) setCommunityBusy(true, communityAction.progress);
      else if (communityResultStash) {
        document.getElementById("communityValidateResult").textContent = communityResultStash;
        communityResultStash = "";
      }
    } catch (error) {
      if (token !== communityToken || sid !== sessionId) return;
      if (error.status === 401) {
        forgetSession("Admin session expired. Sign in again.");
        return;
      }
      communityBody.textContent = "";
      if (error.status) console.error("[admin] community stats failed:", error.status);
      communityStatus.textContent = error.status ? "Could not load community stats." : "Could not load community stats. Check your connection.";
      communityRetry.hidden = false;
    }
  }

  // Rebuild and the reward check: say what is running, keep both buttons off meanwhile, prefix the result with the action,
  // and after a rebuild refresh the figures in place (the buttons and the result line are not replaced, so focus stays put).
  // The result line is written once, when everything is done, so a screen reader reads it once.
  async function runCommunityAction({ buttonId, name, progress, url, failure, success, refreshFigures }) {
    if (communityAction) return;
    const sid = sessionId;
    const action = { progress };
    communityAction = action;
    setCommunityBusy(true, progress);
    let ok = false;
    let text;
    try {
      const resp = await adminFetch(url);
      if (sid !== sessionId) return;
      if (resp.status === 401) {
        forgetSession("Admin session expired. Sign in again.");
        return;
      }
      if (resp.ok) {
        text = `${name}: ${success(await resp.json())}`;
        ok = true;
      } else {
        text = `${name}: ${failure} (${resp.status}). Try again.`;
      }
    } catch (error) {
      if (sid !== sessionId) return;
      text = `${name}: ${failure}. Check your connection and try again.`;
    }
    if (ok && refreshFigures) {
      try {
        const stats = await loadCommunityStats();
        if (sid !== sessionId) return;
        const figures = document.getElementById("communityFigures");
        if (figures) figures.innerHTML = renderCommunityFigures(stats);
      } catch (error) {
        if (sid !== sessionId) return;
        if (error.status === 401) {
          forgetSession("Admin session expired. Sign in again.");
          return;
        }
        text += " The figures below could not be refreshed.";
      }
    }
    if (communityAction === action) communityAction = null;
    if (!setCommunityBusy(false, text)) communityResultStash = text;
    const button = document.getElementById(buttonId);
    const active = document.activeElement;
    if (button && (!active || active === document.body || active === button)) button.focus();
  }

  communityRetry.addEventListener("click", () => {
    document.getElementById("adminCommunityTitle").focus({ preventScroll: true });
    loadCommunity();
  });

  // ---- Feedback page ----
  let feedbackToken = 0;
  const feedbackStatus = document.getElementById("adminFeedbackStatus");
  const feedbackBody = document.getElementById("adminFeedbackBody");
  const feedbackRetry = document.getElementById("adminFeedbackRetry");

  async function loadFeedback() {
    const token = ++feedbackToken;
    const sid = sessionId;
    feedbackRetry.hidden = true;
    feedbackBody.textContent = "";
    feedbackStatus.textContent = "Loading…";
    let status = 0;
    try {
      const resp = await adminFetch("/api/admin/feedback", { signal: AbortSignal.timeout(LOAD_TIMEOUT_MS) });
      status = resp.status;
      if (!resp.ok) throw new Error(`Server error ${resp.status}`);
      const html = feedbackHtml(await resp.json());
      if (token !== feedbackToken || sid !== sessionId) return;
      feedbackStatus.textContent = "";
      feedbackBody.innerHTML = html;
    } catch (error) {
      if (token !== feedbackToken || sid !== sessionId) return;
      if (status === 401) {
        forgetSession("Admin session expired. Sign in again.");
        return;
      }
      console.error("[admin] feedback failed:", error.message);
      feedbackStatus.textContent = status ? "Could not load the feedback." : "Could not load the feedback. Check your connection.";
      feedbackRetry.hidden = false;
    }
  }

  feedbackRetry.addEventListener("click", () => {
    document.getElementById("adminFeedbackTitle").focus({ preventScroll: true });
    loadFeedback();
  });

  // ---- Beta codes: one code per person, shared as /beta/<code>. Revoking a claimed code removes that person's access. ----
  const betaPanel = document.getElementById("adminBeta");
  const betaLists = {
    users: document.getElementById("adminBetaUsers"),
    open: document.getElementById("adminBetaOpen"),
    revoked: document.getElementById("adminBetaRevoked"),
  };
  const betaStatus = document.getElementById("adminBetaStatus");
  const betaNote = document.getElementById("adminBetaNote");
  const betaGreeting = document.getElementById("adminBetaGreeting");
  const betaCreate = document.getElementById("adminBetaCreate");
  const betaRetry = document.getElementById("adminBetaRetry");
  let betaCodes = [];
  let betaLoaded = false;
  let betaBusy = false;
  let betaArmed = ""; // the code whose Revoke awaits its confirming second press
  let betaToken = 0;
  let betaStatusSeq = 0;

  // The greeting rides in the fragment, which never reaches a server, so the invite can show it before sign-in.
  const betaLink = (code) => {
    const greeting = betaCodes.find((c) => c.code === code)?.greeting;
    return `${location.origin}/beta/${code}${greeting ? `#${encodeURIComponent(greeting)}` : ""}`;
  };
  const betaDate = (iso) => {
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
  };

  function betaShareButton(code) {
    const share = document.createElement("button");
    share.type = "button";
    share.className = "admin-btn";
    share.dataset.share = code;
    share.textContent = "Share link";
    share.setAttribute("aria-label", `Share link for ${code}`);
    share.addEventListener("click", () => { betaDisarm(); shareBetaLink(code, share); });
    return share;
  }

  // shareCode adds a Share link button after the text (used right after a code is created).
  function setBetaStatus(text, shareCode = "") {
    // Clear first, then set on the next tick, so identical text is announced again.
    const seq = ++betaStatusSeq;
    betaStatus.textContent = "";
    if (!text) return;
    setTimeout(() => {
      if (seq !== betaStatusSeq) return;
      betaStatus.textContent = text;
      if (shareCode) {
        const share = betaShareButton(shareCode);
        share.disabled = !betaLoaded || betaBusy;
        betaStatus.append(" ", share);
      }
    }, 0);
  }

  function syncBetaCreate() {
    betaCreate.disabled = !(betaLoaded && !betaBusy && betaNote.value.trim());
  }

  function betaDisarm() {
    if (!betaArmed) return;
    betaArmed = "";
    syncBetaArmed();
  }

  function syncBetaArmed() {
    for (const btn of betaPanel.querySelectorAll("button[data-revoke]")) {
      const armed = btn.dataset.revoke === betaArmed;
      btn.textContent = armed ? "Confirm revoke" : "Revoke";
      btn.setAttribute("aria-label", `${armed ? "Confirm revoke code" : "Revoke code"} ${btn.dataset.revoke}`);
    }
  }

  function syncBetaEnabled() {
    const enabled = betaLoaded && !betaBusy;
    // A focused control gets aria-disabled instead of disabled: disabling it would blur it and drop focus to the body.
    const set = (el, off) => {
      if (off && el === document.activeElement) { el.setAttribute("aria-disabled", "true"); el.disabled = false; }
      else { el.removeAttribute("aria-disabled"); el.disabled = off; }
    };
    for (const field of [betaNote, betaGreeting]) {
      set(field, !enabled);
      field.readOnly = betaBusy; // text typed while a request is pending would be lost when it finishes
    }
    for (const btn of betaPanel.querySelectorAll("button[data-revoke]")) set(btn, !enabled);
    for (const btn of betaPanel.querySelectorAll("button[data-share]")) set(btn, !enabled);
    syncBetaCreate();
    if (betaCreate === document.activeElement && betaBusy) { betaCreate.setAttribute("aria-disabled", "true"); betaCreate.disabled = false; }
    else betaCreate.removeAttribute("aria-disabled");
  }

  // focusWhat: "copy" focuses the row's Copy link button, or its code if there is none; "revoke" focuses its Revoke button.
  function renderBeta(focusCode = "", focusWhat = "") {
    for (const list of Object.values(betaLists)) list.textContent = "";
    betaCreate.removeAttribute("aria-disabled");
    const enabled = betaLoaded && !betaBusy;
    for (const field of [betaNote, betaGreeting]) {
      field.removeAttribute("aria-disabled");
      field.disabled = !enabled;
      field.readOnly = betaBusy;
    }
    syncBetaCreate();
    let target = null;
    const groups = { users: [], open: [], revoked: [] };
    for (const item of betaCodes) {
      const li = document.createElement("li");
      const code = document.createElement("span");
      code.className = "admin-beta-code";
      code.tabIndex = -1;
      code.textContent = item.code;
      const note = document.createElement("span");
      note.className = "admin-beta-note";
      note.textContent = item.note || "";
      if (!item.note) { note.textContent = "No name"; note.classList.add("admin-beta-noname"); }
      const state = document.createElement("span");
      const claimed = item.claimedAt && betaDate(item.claimedAt) ? ` ${betaDate(item.claimedAt)}` : "";
      const revokedOn = item.revokedAt && betaDate(item.revokedAt) ? ` ${betaDate(item.revokedAt)}` : "";
      state.textContent = item.status === "claimed"
        ? `claimed${claimed}`
        : item.status === "revoked" ? `${item.claimedAt ? `claimed${claimed}, ` : ""}revoked${revokedOn}` : "open";
      state.className = "admin-beta-state";
      li.append(note, code, state);
      if (item.greeting) {
        const greets = document.createElement("span");
        greets.className = "admin-beta-state";
        greets.textContent = `Greets them as ${item.greeting}`;
        li.append(greets);
      }
      let copy = null;
      if (item.status !== "revoked") {
        copy = document.createElement("button");
        copy.type = "button";
        copy.className = "admin-btn";
        copy.textContent = "Copy link";
        copy.setAttribute("aria-label", `Copy link for ${item.code}`);
        copy.addEventListener("click", () => { betaDisarm(); copyBetaLink(item.code); });
        copy.dataset.copy = item.code;
        li.append(copy);
        const share = betaShareButton(item.code);
        share.disabled = !enabled;
        li.append(share);
      }
      let revoke = null;
      if (item.status === "open" || item.status === "claimed") {
        revoke = document.createElement("button");
        revoke.type = "button";
        revoke.className = "admin-btn";
        revoke.dataset.revoke = item.code;
        revoke.disabled = !enabled;
        revoke.addEventListener("click", () => revokeBeta(item.code));
        li.append(revoke);
      }
      if (item.code === focusCode) target = focusWhat === "revoke" && revoke ? revoke : copy || code;
      const group = item.status === "claimed" ? "users" : item.status === "revoked" ? "revoked" : "open";
      groups[group].push(item);
      betaLists[group].append(li);
    }
    // Section headings carry the counts; an empty section says so once the list has loaded (not while loading or after a failed load).
    for (const [group, title] of [["users", "Beta users"], ["open", "Open codes"], ["revoked", "Revoked"]]) {
      const id = group[0].toUpperCase() + group.slice(1);
      document.getElementById(`adminBeta${id}Head`).textContent = betaLoaded ? `${title} (${groups[group].length})` : title;
      document.getElementById(`adminBeta${id}Empty`).hidden = !(betaLoaded && !groups[group].length);
    }
    syncBetaArmed();
    if (target) target.focus();
  }

  function resetBetaPanel() {
    betaToken++;
    betaCodes = [];
    betaLoaded = false;
    betaBusy = false;
    betaArmed = "";
    betaNote.value = "";
    betaGreeting.value = "";
    setBetaStatus("");
    betaRetry.hidden = true;
    renderBeta();
  }

  async function betaFetch(options) {
    const resp = await adminFetch("/api/beta/codes", options);
    if (resp.status === 401) return { unauthorised: true };
    let data = null;
    try { data = await resp.json(); } catch { /* not JSON */ }
    if (!resp.ok) throw Object.assign(new Error("http"), { status: resp.status, serverMessage: data && data.error, field: data && data.field });
    return { data };
  }

  function betaProblem(error, what, useServerText = true) {
    if (useServerText && (error.status === 503 || error.field) && error.serverMessage) return error.serverMessage;
    return error.status ? `Could not ${what}. Try again.` : `Could not ${what}. Check your connection and try again.`;
  }

  async function loadBeta() {
    const token = ++betaToken;
    const sid = sessionId;
    betaLoaded = false;
    betaBusy = false;
    betaArmed = "";
    betaRetry.hidden = true;
    setBetaStatus("Loading…");
    renderBeta();
    try {
      const result = await betaFetch({});
      if (token !== betaToken || sid !== sessionId) return;
      if (result.unauthorised) { forgetSession("Admin session expired. Sign in again."); return; }
      betaCodes = Array.isArray(result.data.codes) ? result.data.codes : [];
      betaLoaded = true;
      setBetaStatus("");
    } catch (error) {
      if (token !== betaToken || sid !== sessionId) return;
      betaCodes = [];
      setBetaStatus(betaProblem(error, "load beta codes", false));
      betaRetry.hidden = false;
    }
    renderBeta();
  }

  async function betaAction(body, onDone, onFailFocus = null) {
    const token = betaToken;
    const sid = sessionId;
    let focus = onFailFocus;
    let refused = betaNote; // the create field to go back to after a failure
    betaBusy = true;
    syncBetaEnabled(); // not renderBeta(): rebuilding the list would drop the focused button mid-request
    try {
      const result = await betaFetch({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      if (token !== betaToken || sid !== sessionId) return;
      if (result.unauthorised) { forgetSession("Admin session expired. Sign in again."); return; }
      betaBusy = false;
      focus = onDone(result.data) || null;
    } catch (error) {
      if (token !== betaToken || sid !== sessionId) return;
      betaBusy = false;
      if (error.field === "greeting") refused = betaGreeting;
      setBetaStatus(betaProblem(error, body.action === "create" ? "create a code" : "revoke the code"));
    }
    if (focus) renderBeta(focus.code, focus.what);
    else renderBeta();
    if (!focus && body.action === "create") refused.focus();
  }

  betaNote.addEventListener("input", syncBetaCreate);
  betaCreate.addEventListener("click", () => {
    if (!betaLoaded || betaBusy || !betaNote.value.trim()) return;
    betaArmed = "";
    setBetaStatus("Creating…");
    betaAction({ action: "create", note: betaNote.value.trim().slice(0, 80), greeting: betaGreeting.value.trim() }, (created) => {
      betaCodes.unshift(created);
      betaNote.value = "";
      betaGreeting.value = "";
      setBetaStatus(`New code ${created.code}: ${betaLink(created.code)}`, created.code);
      return { code: created.code, what: "copy" };
    });
  });

  function revokeBeta(code) {
    if (!betaLoaded || betaBusy) return;
    if (betaArmed !== code) {
      betaArmed = code;
      setBetaStatus(`Revoke ${code}? Press Confirm revoke to be sure. A claimed code loses that person's beta access.`);
      syncBetaArmed();
      return;
    }
    betaArmed = "";
    setBetaStatus("Revoking…");
    betaAction({ action: "revoke", code }, () => {
      const row = betaCodes.find((c) => c.code === code);
      if (row) { row.status = "revoked"; row.revokedAt = Date.now(); }
      setBetaStatus(`Revoked ${code}.`);
      return { code, what: "copy" };
    }, { code, what: "revoke" });
  }

  async function copyBetaLink(code) {
    const link = betaLink(code);
    try {
      if (!navigator.clipboard || !navigator.clipboard.writeText) throw new Error("no clipboard");
      await navigator.clipboard.writeText(link);
      setBetaStatus(`Copied ${link}`);
    } catch {
      setBetaStatus(`Could not copy automatically. Copy this link: ${link}`);
    }
  }

  // The native share sheet where there is one; otherwise (or if it fails) the copy behaviour. The note is never shared.
  async function shareBetaLink(code, button) {
    if (!betaLoaded || betaBusy) return;
    const token = betaToken;
    let done = false;
    if (typeof navigator.share === "function") {
      try {
        await navigator.share({ title: "Epping Forest Finds beta", text: "Join the Epping Forest Finds beta. Let us know what you like, what you don't like, and anything that isn't working.", url: betaLink(code) });
        done = true;
      } catch (error) {
        if (error && error.name === "AbortError") done = true;
      }
    }
    if (token !== betaToken) return;
    if (!done) {
      await copyBetaLink(code);
      if (token !== betaToken) return;
    }
    if (button.isConnected) button.focus();
    else if (betaCodes.some((c) => c.code === code)) {
      const copy = betaPanel.querySelector(`button[data-copy="${code}"]`);
      const row = copy || [...betaPanel.querySelectorAll(".admin-beta-code")].find((el) => el.textContent === code);
      if (row) row.focus();
    }
  }

  // The Retry button hides itself when the load starts, so focus moves to the page heading first.
  betaRetry.addEventListener("click", () => {
    document.getElementById("adminBetaTitle").focus({ preventScroll: true });
    loadBeta();
  });

  // Refresh and the 5-minute auto-refresh share this: a failure leaves the data on screen and says so (a 401 still signs out).
  // A repeated failure adds the time of the latest attempt and is announced again.
  async function refreshData() {
    const sid = sessionId;
    const seq = ++loadSeq;
    const asked = requestedWindow; // Refresh and the auto-refresh keep the chosen time frame
    setRefreshing(true);
    try {
      const data = await loadData(asked);
      if (sid !== sessionId || seq !== loadSeq) return; // signed out, or a newer load (a time frame change) took over
      applyLoaded(data, asked);
    } catch (err) {
      if (sid !== sessionId || seq !== loadSeq) return;
      if (err.message === "unauthorised") {
        forgetSession("Admin session expired. Sign in again.");
      } else {
        // A Refresh that overtook a time frame change and failed: the data is still the old window, so the control must say so.
        // One note, not two: the refresh note also says which window could not be loaded and which is still shown.
        const reverted = asked !== committedWindow;
        if (reverted) revertWindow(asked, { quiet: true });
        const again = refreshStatus.textContent.startsWith("Could not refresh");
        const clock = clockText(lastLoadedAt || new Date());
        const base = reverted
          ? `Could not refresh. Could not load ${AdminTools.windowPhrase(asked === "all" ? null : Number(asked))}; still showing ${AdminTools.windowPhrase(loadedDays())} (data from ${clock}).`
          : `Could not refresh — showing data from ${clock}.`;
        setRefreshNote(again ? `${base} Tried again at ${clockText(new Date())}.` : base, again);
      }
    } finally {
      // A late answer from a signed-out session must not touch the new session's button (forgetSession already reset it).
      if (sid === sessionId) {
        setRefreshing(false);
        if (seq === loadSeq) {
          setToolbarBusy(false);
          if (windowNote.textContent.startsWith("Loading")) windowNote.textContent = "";
        }
      }
    }
  }
  refreshBtn.addEventListener("click", refreshData);

  if (logoutBtn) {
    logoutBtn.addEventListener("click", async () => {
      // Clear the cookie on the server first. If that fails the admin is still signed in, so say so and keep the dashboard.
      let ok = false;
      try { const resp = await adminFetch("/api/admin/logout", { method: "POST" }); ok = resp.ok || resp.status === 401; } catch {}
      if (!ok) { setRefreshNote("Could not log out. Check your connection and try again.", true); return; }
      forgetSession("");
    });
  }

  if (clickDetailsClose) {
    clickDetailsClose.addEventListener("click", hideClickDetails);
  }

  // Reports layer: off by default, fetched the first time it is switched on (and again when switched on after a
  // failure or after a while), never with the tracking data. A failure is said in words; the raw answer is not shown.
  async function loadReportsLayer({ retry = false } = {}) {
    const token = ++reportsToken;
    const sid = sessionId;
    adminReports.status = "loading";
    adminReports.retrying = retry;
    syncReportsUi();
    // A request that never answers ends in the failed note with Retry, like a map layer.
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), ADMIN_LAYER_TIMEOUT_MS);
    let outcome = "failed";
    let data = null;
    try {
      const resp = await adminFetch("/api/admin/reports", { credentials: "same-origin", signal: controller.signal });
      if (resp.status === 401) outcome = "unauthorised";
      else if (resp.ok) { data = await resp.json(); if (data && Array.isArray(data.pins)) outcome = "loaded"; }
    } catch { /* offline, timed out or a broken answer: the note says so */ } finally { clearTimeout(timer); }
    if (token !== reportsToken || sid !== sessionId) return;
    if (outcome === "unauthorised") { forgetSession("Admin session expired. Sign in again."); return; }
    if (outcome === "loaded") {
      adminReports.pins = data.pins
        .map((p) => ({ key: String(p.key), lat: Number(p.lat), lon: Number(p.lon), status: String(p.status), st: String(p.st), outcome: String(p.outcome), n: Number(p.n) || 0, t: Number(p.t) || 0 }))
        .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lon));
      adminReports.unplaced = Math.max(0, Number(data.unplaced) || 0);
      adminReports.truncated = Math.max(0, Number(data.truncated) || 0);
      adminReports.generatedAt = Number(data.generatedAt) || 0;
      adminReports.loadedAt = Date.now();
    } else {
      adminReports.pins = [];
      adminReports.unplaced = 0;
      adminReports.truncated = 0;
    }
    adminReports.status = outcome;
    adminReports.retrying = false;
    syncReportsUi();
    render();
  }
  function setReportsLayer(on) {
    adminReports.on = on;
    if (!on) {
      reportsToken++; // an answer still on its way is ignored
      if (adminReports.status === "loading") adminReports.status = "idle";
      if (selectedReportKey || !document.getElementById("adminReportDetails")?.hidden) { hideReportDetails(); }
      syncReportsUi();
      render();
      return;
    }
    const stale = adminReports.status !== "loaded" || Date.now() - adminReports.loadedAt > REPORTS_STALE_MS;
    if (stale) loadReportsLayer();
    else { syncReportsUi(); render(); }
  }
  if (typeof ResizeObserver === "function") {
    const watch = new ResizeObserver(syncSheetClearance);
    for (const el of [document.querySelector(".admin-map-area"), document.querySelector(".admin-map-side"), document.querySelector(".admin-map-tools")]) if (el) watch.observe(el);
    const layerNote = document.getElementById("adminLayerNote");
    if (layerNote) watch.observe(layerNote);
  }
  syncSheetClearance();
  document.getElementById("reportsToggleBtn")?.addEventListener("click", () => setReportsLayer(!adminReports.on));
  document.getElementById("adminReportsRetry")?.addEventListener("click", () => { if (adminReports.on && adminReports.status === "failed") loadReportsLayer({ retry: true }); });
  document.getElementById("adminReportsListBox")?.addEventListener("toggle", () => fillReportsList());
  document.getElementById("adminReportsListSummary")?.addEventListener("click", () => {
    const opening = !document.getElementById("adminReportsListBox").open; // the click comes before the toggle
    if (opening) fillReportsList(true); // so the rows exist for the very next Tab
    // On a phone the open list and the sheet cannot share the screen: opening the list puts the sheet away
    // (and says so in a spoken-only notice); folding it leaves an open sheet alone.
    if (opening && selectedReportKey && window.matchMedia("(max-width: 720px)").matches) {
      hideReportDetails();
      setReportsNotice("Place report closed.");
    }
  });
  document.getElementById("adminReportsList")?.addEventListener("click", (event) => {
    const button = event.target.closest("button[data-report-key]");
    if (!button) return;
    closeTrackDetails();
    rememberSheetOpener();
    hideClickDetails();
    hideMovedDetails();
    selectedReportKey = button.dataset.reportKey;
    reportOpenedFromList = true;
    // On a phone the open list and the sheet cannot both fit: fold the list, and focus returns to its summary on close.
    if (window.matchMedia("(max-width: 720px)").matches) document.getElementById("adminReportsListBox").open = false;
    renderReportDetails(selectedReportKey);
    render();
    document.getElementById("adminReportDetailsClose")?.focus();
  });
  document.getElementById("adminReportDetailsClose")?.addEventListener("click", hideReportDetails);

  // Trees in the wrong place layer: off by default, fetched the first time it is switched on (and again after a failure or a while).
  async function loadMovedLayer({ retry = false } = {}) {
    const token = ++movedToken;
    const sid = sessionId;
    adminMoved.status = "loading";
    adminMoved.retrying = retry;
    syncMovedUi();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), ADMIN_LAYER_TIMEOUT_MS);
    let outcome = "failed";
    let data = null;
    try {
      const resp = await adminFetch("/api/admin/reports", { credentials: "same-origin", signal: controller.signal });
      if (resp.status === 401) outcome = "unauthorised";
      else if (resp.ok) { data = await resp.json(); if (data && Array.isArray(data.moved)) outcome = "loaded"; }
    } catch { /* offline, timed out or a broken answer: the note says so */ } finally { clearTimeout(timer); }
    if (token !== movedToken || sid !== sessionId) return;
    if (outcome === "unauthorised") { forgetSession("Admin session expired. Sign in again."); return; }
    if (outcome === "loaded") {
      adminMoved.rows = AdminTools.normaliseMovedRows(data.moved);
      adminMoved.ordered = AdminTools.orderMoved(adminMoved.rows, adminMoved.order);
      adminMoved.generatedAt = Number(data.generatedAt) || 0;
      adminMoved.loadedAt = Date.now();
    } else {
      adminMoved.rows = [];
      adminMoved.ordered = [];
    }
    adminMoved.status = outcome;
    adminMoved.retrying = false;
    syncMovedUi();
    render();
  }
  function setMovedLayer(on) {
    adminMoved.on = on;
    if (!on) {
      movedToken++; // an answer still on its way is ignored
      if (adminMoved.status === "loading") adminMoved.status = "idle";
      if (selectedMovedKey || !document.getElementById("adminMovedDetails")?.hidden) hideMovedDetails();
      syncMovedUi();
      render();
      return;
    }
    const stale = adminMoved.status !== "loaded" || Date.now() - adminMoved.loadedAt > REPORTS_STALE_MS;
    if (stale) loadMovedLayer();
    else { syncMovedUi(); render(); }
  }
  document.getElementById("movedToggleBtn")?.addEventListener("click", () => setMovedLayer(!adminMoved.on));
  document.getElementById("adminMovedRetry")?.addEventListener("click", () => { if (adminMoved.on && adminMoved.status === "failed") loadMovedLayer({ retry: true }); });
  document.getElementById("adminMovedFit")?.addEventListener("click", fitMovedTrees);
  document.getElementById("adminMovedOrder")?.addEventListener("click", () => {
    adminMoved.order = adminMoved.order === "distance" ? "recent" : "distance";
    adminMoved.ordered = AdminTools.orderMoved(adminMoved.rows, adminMoved.order);
    syncMovedList();
    setMovedNotice(MOVED_ORDER_TEXT[adminMoved.order] + ".");
  });
  document.getElementById("adminMovedListBox")?.addEventListener("toggle", () => fillMovedList());
  document.getElementById("adminMovedListSummary")?.addEventListener("click", () => {
    const opening = !document.getElementById("adminMovedListBox").open; // the click comes before the toggle
    if (opening) fillMovedList(true); // so the rows exist for the very next Tab
    // On a phone the open list and the sheet cannot share the screen: opening the list puts the sheet away.
    if (opening && selectedMovedKey && window.matchMedia("(max-width: 720px)").matches) {
      hideMovedDetails();
      setMovedNotice("Moved tree details closed.");
    }
  });
  document.getElementById("adminMovedList")?.addEventListener("click", (event) => {
    const button = event.target.closest("button[data-moved-key]");
    if (!button) return;
    closeTrackDetails();
    hideClickDetails();
    hideReportDetails();
    selectedMovedKey = button.dataset.movedKey;
    movedOpenedFromList = true;
    if (window.matchMedia("(max-width: 720px)").matches) document.getElementById("adminMovedListBox").open = false;
    renderMovedDetails(selectedMovedKey);
    render();
    document.getElementById("adminMovedDetailsClose")?.focus();
  });
  document.getElementById("adminMovedDetailsClose")?.addEventListener("click", hideMovedDetails);
  if (trackDetailsClose) trackDetailsClose.addEventListener("click", closeTrackDetails);
  document.getElementById("adminTrackPrev")?.addEventListener("click", () => stepTrackWalk(-1));
  document.getElementById("adminTrackNext")?.addEventListener("click", () => stepTrackWalk(1));

  // Escape closes the tap details (the only overlay left).
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !adminApp.hidden) closeClickDetails();
  });

  let chartResizeTimer = 0;
  window.addEventListener("resize", () => {
    invalidateMapFit(); refreshScrollCues(); scheduleRender();
    // Charts are drawn at their shown width: draw them again once the width has settled.
    clearTimeout(chartResizeTimer);
    chartResizeTimer = setTimeout(() => {
      const host = document.querySelector(".admin-page:not([hidden]) .admin-overview-body");
      if (!host || !ovChartWidthUsed || Math.abs(host.clientWidth - ovChartWidthUsed) < 8) return;
      refreshOverview(); refreshPeople(); refreshPlaces();
    }, 150);
  });

  // Auto-refresh every 5 minutes
  // (skipped while the tab is hidden; coming back to a tab whose data is older than that refreshes it once)
  const AUTO_REFRESH_MS = 5 * 60 * 1000;
  setInterval(() => { if (signedIn && !document.hidden) refreshData(); }, AUTO_REFRESH_MS);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && signedIn && lastLoadedAt && Date.now() - lastLoadedAt.getTime() >= AUTO_REFRESH_MS) refreshData();
  });
}

// A throw anywhere in boot must still end the "Checking your sign-in…" note: show the card with its link.
async function adminBootSafely() {
  try {
    await adminBoot();
  } catch (error) {
    console.error("[admin] boot failed:", error);
    clearTimeout(Number(document.documentElement.dataset.checkTimer));
    document.documentElement.classList.remove("admin-checking");
    const adminApp = document.getElementById("adminApp");
    const loginScreen = document.getElementById("loginScreen");
    const loginError = document.getElementById("loginError");
    if (adminApp) adminApp.hidden = true;
    if (loginScreen) loginScreen.hidden = false;
    if (loginError) loginError.textContent = "Could not check your sign-in. Reload the page, then sign in.";
  }
}

document.addEventListener("DOMContentLoaded", adminBootSafely);
