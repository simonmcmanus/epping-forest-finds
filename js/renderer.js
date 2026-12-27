const MAP_ICON_SCALE = 2;
const MAP_ICON_SCALE_UNSELECTED = 2.2;
const MAP_PNG_ICON_SIZE = 30;
const SELECTED_OVERLAY_PULSE_PERIOD_MS = 380;  // Shared pulse period for smooth animation
// Whole cycles, so the pulse ends where it rests with no jump.
const SELECTED_PULSE_DURATION_MS = SELECTED_OVERLAY_PULSE_PERIOD_MS * 10;
const USER_RADAR_RADIUS_METRES = 80;
const USER_RADAR_SPREAD_DEG = 24;
// On a town's map the frame is the whole town, where 80 m is a few pixels: the cone is drawn at least this long (CSS px).
const TOWN_RADAR_MIN_RADIUS_CSS_PX = 64;
const USER_RADAR_ARC_RATIOS = [0.42, 0.7, 1];

const mapImageCache = new Map();

// Map palette. Light is a soft cool-mist map and dark a soft slate map (see MAP_PALETTE_DARK); both are
// deliberately quiet, with the labels and information lines held to the audited contrast floors. `MP` is
// the one lookup every colour below reads. It is swapped (never rebuilt) when ForestFindsTheme reports a change,
// followed by a redraw, so a frame does no theme or DOM reads. The pin head is white in light and a dimmed
// white (#cfd4da) in dark, so PNG icons that assume a pale ground stay legible without a halo in both.
const MAP_PALETTE_LIGHT = Object.freeze({
  baseFrom: "#f3f5f3", baseTo: "#e9eeeb", baseLine: "rgba(50, 70, 70, 0.03)", loadingText: "#526158",
  layerBuffer: { fill: "rgba(85, 167, 160, 0.24)", stroke: "rgba(45, 120, 112, 0.5)", width: 1 },
  layerMain: { fill: "rgba(79, 139, 98, 0.29)", stroke: "rgba(52, 104, 70, 0.55)", width: 1 },
  forestOverviewFill: "rgba(79, 139, 98, 0.42)",
  // Both tree cue rings are solid: they hold 3:1 over the forest fill, where trees sit, as well as the bare ground.
  // The shared reward gold is too faint there, so light rings in the darker --current-ink gold.
  confirmedRim: "rgb(40, 110, 50)",
  highValueRim: "rgb(128, 97, 0)",
  pathCasing: "rgba(255, 255, 255, 0.65)",
  pathBridleway: "rgba(128, 106, 84, 0.79)", pathByway: "rgba(110, 104, 150, 0.79)", pathPermissive: "rgba(86, 112, 150, 0.8)",
  pathTrail: "rgba(128, 106, 152, 0.83)", pathDefault: "rgba(76, 106, 98, 0.74)",
  labelHalo: "rgba(248, 250, 249, 0.8)", labelHaloSoft: "rgba(248, 250, 249, 0.72)",
  labelInk: "rgba(66, 78, 76, 0.84)", labelGreen: "rgba(64, 94, 74, 0.87)", labelWater: "rgba(64, 110, 146, 0.99)",
  roadCasing: "rgba(60, 75, 75, 0.2)",
  roadMotorway: "rgba(226, 140, 120, 0.95)", roadTrunk: "rgba(236, 166, 108, 0.92)", roadPrimary: "rgba(250, 222, 140, 0.92)",
  roadSecondary: "rgba(250, 248, 215, 0.95)", roadTertiary: "rgba(255, 255, 255, 0.92)", roadResidential: "rgba(255, 255, 255, 0.85)",
  roadService: "rgba(255, 255, 255, 0.75)", roadAlley: "rgba(255, 255, 255, 0.65)", roadDefault: "rgba(255, 255, 255, 0.8)",
  waterAreaFill: "rgba(130, 175, 210, 0.2)", waterAreaStroke: "rgba(90, 140, 185, 0.69)", waterLine: "rgba(90, 140, 185, 0.81)",
  natureFill: "rgba(110, 160, 115, 0.1)", natureStroke: "rgba(80, 130, 90, 0.14)",
  openLandFill: "rgba(150, 175, 120, 0.09)", openLandStroke: "rgba(110, 140, 85, 0.11)",
  railStroke: "rgba(90, 96, 98, 0.71)", railCasing: "rgba(255, 255, 255, 0.4)", railTunnel: "rgba(255, 255, 255, 0.3)",
  gardenFill: "rgba(120, 170, 100, 0.1)", gardenStroke: "rgba(90, 140, 70, 0.14)",
  buildingFill: "rgb(225, 228, 226)", buildingOutline: "rgba(130, 140, 135, 0.12)",
  pastureFill: "rgba(154, 106, 47, 0.10)", pastureStroke: "rgba(154, 106, 47, 0.35)",
  townBorder: "rgba(134, 102, 12, 0.92)", townBorderCasing: "rgba(255, 252, 240, 0.78)", townLabelInk: "#1b2a22", townLabelChip: "rgba(255, 255, 255, 0.97)", townLabelShadow: "rgba(27, 42, 34, 0.22)", townBadgeGlow: "rgba(255, 252, 240, 1)",
  movedLine: "rgba(122, 82, 8, 0.85)", movedLabelHalo: "#fff", movedLabelInk: "#5c4600",
  anchor: "#c9660c",
  walkLine: "#1f5f8b", walkLineCasing: "#fff", walkStopTodo: "#806100", walkStopDone: "#1f6b43", walkStopRim: "#fff", walkStopInk: "#fff",
  userLabelFill: "rgba(255, 255, 255, 0.94)",
  userLabelStroke: "rgba(20, 33, 29, 0.18)", userLabelInk: "#14211d",
  pinFill: "white",
  walkingDim: "rgba(18, 28, 23, 0.4)", coneDim: "rgba(18, 28, 23, 0.13)",
  routeHalo: "rgb(255, 255, 255)", routeLine: "rgb(158, 45, 12)", routeWidth: 5, routeHaloExtra: 4,
  footprint: "#233d30",
  rimHighlight: "rgba(255, 250, 235, 0.55)", rimShadow: "rgba(20, 30, 24, 0.16)", ringEdge: null, ringEdgeBand: null,
  limitCore: "180, 40, 64", limitHighlight: "255, 200, 186", limitHalo: "150, 30, 54", limitHaloInner: "170, 35, 60",
});
// The forest edge (layerMain/layerBuffer strokes) is a 1 px line in the fill's own hue, so the detailed edge reads as the
// flat forestOverviewFill silhouette it fades into, rather than a heavy dark outline appearing as you zoom in.
// These strokes are area-edge tone, deliberately exempt from the 3:1 information-line floor, so they read as the flat forestOverviewFill silhouette.
// Dark is a soft slate map: a cool slate ground close to the panel (#1c2025, kept distinguishable from it), muted
// mid-luminance paths and roads in a clear hierarchy, soft tonal land areas whose fill (not outline) carries them, a
// deeper readable blue for water, quiet buildings with no bright outline, and soft off-white labels with a dark halo
// (labels 4.5:1, lines used as information 3:1 against the ground; the area fills are tone, not information, and the
// forest edge strokes (layerMain, layerBuffer) are area-edge tone, deliberately exempt from the 3:1 floor so they read as the flat forestOverviewFill silhouette).
const MAP_PALETTE_DARK = Object.freeze({
  baseFrom: "#272d34", baseTo: "#222830", baseLine: "rgba(150, 175, 205, 0.025)", loadingText: "#a3afbd",
  layerBuffer: { fill: "rgba(70, 150, 160, 0.2)", stroke: "rgba(100, 175, 182, 0.5)", width: 1 },
  layerMain: { fill: "rgba(80, 150, 120, 0.22)", stroke: "rgba(110, 180, 145, 0.5)", width: 1 },
  forestOverviewFill: "rgba(80, 150, 120, 0.36)",
  confirmedRim: "rgb(96, 184, 129)",
  highValueRim: "rgb(240, 200, 90)", // the lighter --current-ink gold: the reward gold is lost in its own halo here
  pathCasing: "rgba(14, 17, 21, 0.5)",
  pathBridleway: "rgba(160, 138, 110, 0.75)", pathByway: "rgba(132, 128, 176, 0.82)", pathPermissive: "rgba(104, 132, 172, 0.85)",
  pathTrail: "rgba(150, 128, 166, 0.79)", pathDefault: "rgba(112, 140, 128, 0.81)",
  labelHalo: "rgba(22, 26, 31, 0.78)", labelHaloSoft: "rgba(22, 26, 31, 0.7)",
  labelInk: "rgba(180, 188, 198, 0.86)", labelGreen: "rgba(150, 180, 158, 0.86)", labelWater: "rgba(146, 176, 208, 0.86)",
  roadCasing: "rgba(0, 0, 0, 0.14)",
  roadMotorway: "rgba(176, 126, 112, 0.78)", roadTrunk: "rgba(172, 146, 108, 0.69)", roadPrimary: "rgba(164, 150, 120, 0.61)",
  roadSecondary: "rgba(128, 134, 134, 0.54)", roadTertiary: "rgba(112, 122, 134, 0.41)", roadResidential: "rgba(100, 110, 122, 0.32)",
  roadService: "rgba(92, 102, 114, 0.3)", roadAlley: "rgba(84, 94, 106, 0.26)", roadDefault: "rgba(100, 110, 122, 0.32)",
  waterAreaFill: "rgba(78, 102, 140, 0.28)", waterAreaStroke: "rgba(120, 148, 184, 0.72)", waterLine: "rgba(124, 152, 188, 0.69)",
  natureFill: "rgba(84, 124, 96, 0.2)", natureStroke: "rgba(104, 146, 114, 0.12)",
  openLandFill: "rgba(116, 138, 92, 0.12)", openLandStroke: "rgba(132, 154, 104, 0.12)",
  railStroke: "rgba(140, 150, 162, 0.7)", railCasing: "rgba(0, 0, 0, 0.3)", railTunnel: "rgba(0, 0, 0, 0.4)",
  gardenFill: "rgba(84, 124, 96, 0.1)", gardenStroke: "rgba(104, 146, 114, 0.1)",
  buildingFill: "rgb(48, 55, 64)", buildingOutline: "rgba(66, 76, 88, 0.2)",
  pastureFill: "rgba(190, 144, 72, 0.12)", pastureStroke: "rgba(214, 168, 90, 0.58)",
  townBorder: "rgba(226, 188, 84, 0.92)", townBorderCasing: "rgba(9, 12, 16, 0.7)", townLabelInk: "#f7efd2", townLabelChip: "rgba(24, 29, 35, 0.97)", townLabelShadow: "rgba(0, 0, 0, 0.5)", townBadgeGlow: "rgba(255, 240, 190, 0.7)",
  movedLine: "rgba(236, 190, 110, 0.9)", movedLabelHalo: "rgba(9, 12, 16, 0.88)", movedLabelInk: "#f0d78a",
  anchor: "#f0944a",
  walkLine: "#6fb4e6", walkLineCasing: "#10161c", walkStopTodo: "#e0b23a", walkStopDone: "#4fbf84", walkStopRim: "#10161c", walkStopInk: "#10161c",
  pinFill: "#cfd4da",
  walkingDim: "rgba(2, 4, 7, 0.74)", coneDim: "rgba(2, 4, 7, 0.26)",
  routeHalo: "rgba(9, 12, 16, 0.88)", routeLine: "rgba(242, 140, 108, 0.96)", routeWidth: 3, routeHaloExtra: 3,
  footprint: "#98bba9",
  rimHighlight: "rgba(235, 244, 255, 0.4)", rimShadow: "rgba(0, 0, 0, 0.1)",
  ringEdge: "rgba(196, 226, 255, 0.31)", ringEdgeBand: "rgba(4, 6, 10, 0.2)",
  userLabelFill: "rgba(24, 31, 40, 0.96)",
  userLabelStroke: "rgba(192, 214, 244, 0.32)", userLabelInk: "#f1f6ff",
  // The garnet limit light is lifted so the ring stays 3:1 against the dark ground (the light core is about 2.5:1 there).
  limitCore: "240, 100, 124", limitHighlight: "255, 214, 204", limitHalo: "214, 64, 92", limitHaloInner: "228, 76, 104",
});
function mapPaletteFor(resolved) { return resolved === "dark" ? MAP_PALETTE_DARK : MAP_PALETTE_LIGHT; }
let MP = mapPaletteFor(typeof ForestFindsTheme !== "undefined" ? ForestFindsTheme.resolved() : "light");
if (typeof ForestFindsTheme !== "undefined") {
  ForestFindsTheme.onChange((resolved) => {
    MP = mapPaletteFor(resolved);
    if (typeof requestDraw === "function") requestDraw();
  });
}

// The blue of the reader, as red, green and blue: the token --you-blue-rgb (css/base.css), light and dark. The dot, its cone, the
// arrow towards them (css/map-ui.css) and the 3D town's "You" all take it. Read once for each theme.
let _youBlue = null;
function youBlueRgb() {
  if (_youBlue && _youBlue.palette === MP) return _youBlue.rgb;
  let rgb = "";
  try { rgb = getComputedStyle(document.documentElement).getPropertyValue("--you-blue-rgb").trim(); } catch { /* no page styles */ }
  if (!rgb) return "31, 94, 255";
  _youBlue = { palette: MP, rgb };
  return rgb;
}

// Tracks the previous tilt state so drawOverlay can detect transitions and trigger
// a full canvas redraw when tilt activates/deactivates.
let _overlayWasTilted = false;

// The selected road/path overlay pulses (see drawSelectedRoadOverlay/drawSelectedPathOverlay)
// via a sine wave with a ~350-400ms period, so redrawing at full display refresh rate (up to
// 120Hz) wastes CPU/GPU for no visible benefit. Throttle re-draws to a fixed interval instead.
const SELECTED_PULSE_REDRAW_INTERVAL_MS = 50;
let _selectedPulseTimer = null;

// Navigation owns activation; IconMotion only draws the artwork. Redraw the small
// overlay rather than rebuilding the map, clustering or route for each frame.
const SELECTED_ICON_FRAME_MS = 1000 / 15;
let _selectedIconMotionTimer = null;
let _selectedIconMotionItem = null;
let _selectedIconMotionStartedAt = 0;
let _selectedIconMotionDrawn = false;
let _iconMotionPreference = null;
const _iconMotionSlugByPath = new Map(Object.entries(ICON_PATHS).map(([slug, src]) => [src, slug]));

// Canvas text is not a DOM element, so keep the visible label bounds alongside the frame that
// painted them. inspector.js uses these regions before falling back to line/pin hit testing.
let _mapLabelHitRegions = [];
let _waterLabelLookupSource = null;
let _waterLabelLookupLength = -1;
let _waterLabelById = new Map();
let _waterLabelByName = new Map();

function resetMapLabelHitRegions() {
  _mapLabelHitRegions = [];
}

function waterFeatureForLabel(feature) {
  const features = Array.isArray(state.waterFeatures) ? state.waterFeatures : [];
  if (_waterLabelLookupSource !== features || _waterLabelLookupLength !== features.length) {
    _waterLabelLookupSource = features;
    _waterLabelLookupLength = features.length;
    _waterLabelById = new Map();
    _waterLabelByName = new Map();
    for (const water of features) {
      if (water && water.id != null && !_waterLabelById.has(String(water.id))) {
        _waterLabelById.set(String(water.id), water);
      }
      if (water && water.name && !_waterLabelByName.has(water.name)) {
        _waterLabelByName.set(water.name, water);
      }
    }
  }
  const properties = feature && feature.properties;
  const id = properties && properties.id != null ? String(properties.id) : "";
  const name = properties && properties.name ? properties.name : "";
  return _waterLabelById.get(id) || _waterLabelByName.get(name) || null;
}

// A name shared by dozens of unrelated paths ("Main path") tells the reader nothing zoomed out, where it
// repeats across the whole view: it is drawn only from this zoom (powers of two past the fitted view; the
// ordinary path-label threshold is 1.15 to 1.45). A Set lookup per path, nothing allocated per frame.
const GENERIC_PATH_LABEL_ZOOM = 2.75;
const GENERIC_PATH_NAMES = new Set(["Main path"]);

function registerMapLabelHit(type, item, point, text, ctx, padding = 10) {
  if (!point || !text || !ctx) return;
  const water = type === "water-label" ? waterFeatureForLabel(item) : null;
  if (type === "water-label" && !water) return;
  const width = ctx.measureText(String(text)).width;
  const fontSize = Number(ctx.font && String(ctx.font).match(/([0-9]+(?:\.[0-9]+)?)px/)?.[1]) || 10;
  _mapLabelHitRegions.push({
    type: type === "water-label" ? "water" : type,
    item: water || item,
    minX: point.x - width / 2 - padding,
    maxX: point.x + width / 2 + padding,
    minY: point.y - fontSize / 2 - padding,
    maxY: point.y + fontSize / 2 + padding,
  });
}

function findMapLabelHit(screen) {
  for (let i = _mapLabelHitRegions.length - 1; i >= 0; i -= 1) {
    const label = _mapLabelHitRegions[i];
    if (screen.x >= label.minX && screen.x <= label.maxX && screen.y >= label.minY && screen.y <= label.maxY) {
      return { type: label.type, item: label.item, distance: 0 };
    }
  }
  return null;
}

function stopSelectedIconMotion() {
  clearTimeout(_selectedIconMotionTimer);
  _selectedIconMotionTimer = null;
  _selectedIconMotionItem = null;
}

function initSelectedIconMotion() {
  _iconMotionPreference = window.matchMedia("(prefers-reduced-motion: reduce)");
  const refresh = () => { stopSelectedIconMotion(); drawOverlay(); };
  _iconMotionPreference.addEventListener("change", refresh);
  document.addEventListener("visibilitychange", refresh);
  window.addEventListener("pagehide", () => { stopSelectedIconMotion(); IconMotion.clear(); });
  window.addEventListener("pageshow", refresh);
}

function selectedIconMotionFrame() {
  if (!_iconMotionPreference || _iconMotionPreference.matches || document.visibilityState === "hidden") return null;
  const target = selectedCompassTarget();
  if (!target || target !== state.selected.item || !["tree", "town-tree", "landmark", "cow", "water", "path"].includes(state.selected.type)) return null;
  const now = performance.now();
  if (_selectedIconMotionItem !== target) {
    _selectedIconMotionItem = target;
    _selectedIconMotionStartedAt = now;
  }
  return { elapsed: (now - _selectedIconMotionStartedAt) / 1000 };
}

// A map icon that fails to load (a dropped request, a 5xx, a worker handing back a bad body) is retried
// with backoff and the map redrawn when it arrives, so a transient failure never leaves blank pins for the
// rest of the session. The failed entry stays cached while it waits so each frame does not re-request it. Once the quick retries
// are spent (a long outage) the entry is dropped after a cooldown, so a later frame asks for the image again from the start.
const MAP_IMAGE_RETRY_DELAYS_MS = [800, 2500, 7000, 20000];
const MAP_IMAGE_COOLDOWN_MS = 60000;
function loadMapImage(src, attempt) {
  const img = new Image();
  img.onload = () => { if (typeof requestDraw === "function") requestDraw(); };
  img.onerror = () => {
    if (attempt >= MAP_IMAGE_RETRY_DELAYS_MS.length) {
      setTimeout(() => {
        if (mapImageCache.get(src) !== img) return;
        mapImageCache.delete(src);
        if (typeof requestDraw === "function") requestDraw();
      }, MAP_IMAGE_COOLDOWN_MS);
      return;
    }
    setTimeout(() => {
      if (mapImageCache.get(src) !== img) return;
      mapImageCache.set(src, loadMapImage(src, attempt + 1));
    }, MAP_IMAGE_RETRY_DELAYS_MS[attempt]);
  };
  img.src = src;
  return img;
}

function getMapImage(src) {
  if (!mapImageCache.has(src)) mapImageCache.set(src, loadMapImage(src, 0));
  return mapImageCache.get(src);
}

// The pointer every map pin sits in (white in light, dimmed white in dark): a rounded rectangular head with a wedge
// drawn down to the place's own point. Returns the head's centre and radius
// so the caller can put artwork or a glyph inside it.
//
// Artwork is drawn at 1.85x the head radius, so anything reaching past
// 1/1.85 of its own half-width pokes out of the pointer. The generator
// (scripts/generate-map-icons.js) holds new icons well inside that via
// FIT_LIMIT (scripts/lib/icon-fit.js), which is independent of this
// multiplier, so raising it here is safe without touching icon assets.
function roundedPinPath(ctx, x, y, left, top, width, height, radius, pointerHalfWidth) {
  const right = left + width, bottom = top + height;
  ctx.beginPath();
  ctx.moveTo(x + pointerHalfWidth, bottom);
  ctx.lineTo(right - radius, bottom);
  ctx.arc(right - radius, bottom - radius, radius, Math.PI / 2, 0, true);
  ctx.lineTo(right, top + radius);
  ctx.arc(right - radius, top + radius, radius, 0, -Math.PI / 2, true);
  ctx.lineTo(left + radius, top);
  ctx.arc(left + radius, top + radius, radius, -Math.PI / 2, -Math.PI, true);
  ctx.lineTo(left, bottom - radius);
  ctx.arc(left + radius, bottom - radius, radius, Math.PI, Math.PI / 2, true);
  ctx.lineTo(x - pointerHalfWidth, bottom);
  ctx.lineTo(x, y);
  ctx.closePath();
}

// The cue for a high-value tree (see communityHighValueKind, js/community.js): a soft gold halo and a thin
// gold edge behind the pin. The Nearby row's edge does not match it: that keeps its own gold (--c-reward-rgb).
// Static, and well below the first-location highlight's pulsing disc, which still paints over it.
// The halo's gold is the shared token in css/inspector.css (read once, with this as the fallback), the same one
// the tree card's glow uses. The map's ring is the palette's own gold (MP.highValueRim), deeper
// in light and brighter in dark than the row's edge, because it has to read at 3:1 on the forest fill.
let _highValueGold = null;
function highValueGold() {
  if (_highValueGold) return _highValueGold;
  const read = (name, fallback) => {
    try { return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback; } catch { return fallback; }
  };
  _highValueGold = { halo: read("--c-reward-halo-rgb", "240, 184, 58") };
  return _highValueGold;
}
// The quiet "community confirmed" cue on a tree pin: a thin, static, muted green rim, the same stroke technique as the
// gold rim but no halo. Its colour is a palette key (MP.confirmedRim) so it stays visibly green, not teal or grey, over
// the cool-mist light ground and the slate dark ground alike.
function confirmedRingStyle() { return MP.confirmedRim; }
const HIGH_VALUE_GLOW_REACH = 2.0;      // halo radius, in pin-head radii (R)
const HIGH_VALUE_GLOW_SPRITE_PX = 128;
let _highValueGlowSprite;

// The halo is painted once into a small canvas and stamped per pin: no gradient or other object is
// built per pin per frame. Null where a canvas cannot be made (the thin edge still draws).
function highValueGlowSprite() {
  if (_highValueGlowSprite !== undefined) return _highValueGlowSprite;
  _highValueGlowSprite = null;
  try {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = HIGH_VALUE_GLOW_SPRITE_PX;
    const g = canvas.getContext("2d");
    if (g) {
      const mid = HIGH_VALUE_GLOW_SPRITE_PX / 2;
      const haloRgb = highValueGold().halo;
      const halo = g.createRadialGradient(mid, mid, 0, mid, mid, mid);
      halo.addColorStop(0, `rgba(${haloRgb}, 0.45)`);
      halo.addColorStop(0.5, `rgba(${haloRgb}, 0.33)`);
      halo.addColorStop(0.75, `rgba(${haloRgb}, 0.14)`);
      halo.addColorStop(1, `rgba(${haloRgb}, 0)`);
      g.fillStyle = halo;
      g.fillRect(0, 0, HIGH_VALUE_GLOW_SPRITE_PX, HIGH_VALUE_GLOW_SPRITE_PX);
      _highValueGlowSprite = canvas;
    }
  } catch {}
  return _highValueGlowSprite;
}

// Paints the cue behind a pin whose outline is the current path: the halo around the head, then a gold
// stroke of the pin's own shape, whose inner half the pin's fill covers.
function drawHighValuePinGlow(ctx, cx, cy, R, size) {
  const sprite = highValueGlowSprite();
  if (sprite) {
    const reach = R * HIGH_VALUE_GLOW_REACH;
    ctx.drawImage(sprite, cx - reach, cy - reach, reach * 2, reach * 2);
  }
  // Round joins keep the pin's sharp tip from growing a spike; the pin's own outline is drawn after, as before.
  const join = ctx.lineJoin;
  ctx.strokeStyle = MP.highValueRim;
  ctx.lineWidth = Math.max(1.75, size * 0.07);
  ctx.lineJoin = "round";
  ctx.stroke();
  ctx.lineJoin = join;
}

function drawMapPinShape(ctx, x, y, size, highValue = false) {
  const R = size * 0.32;
  const pH = R * 0.3;
  const cx = x;
  const cy = y - R - pH;
  roundedPinPath(ctx, x, y, x - R * 1.2, cy - R, R * 2.4, R * 2, R * 0.65, R * 0.3);
  if (highValue === "confirmed") {
    const join = ctx.lineJoin;
    ctx.strokeStyle = confirmedRingStyle();
    ctx.lineWidth = Math.max(1.25, size * 0.05);
    ctx.lineJoin = "round";
    ctx.stroke();
    ctx.lineJoin = join;
  } else if (highValue) drawHighValuePinGlow(ctx, cx, cy, R, size);
  ctx.fillStyle = MP.pinFill;
  ctx.fill();
  ctx.strokeStyle = "rgba(0,0,0,0.25)";
  ctx.lineWidth = Math.max(1, size * 0.04);
  ctx.stroke();

  return { cx, cy, R };
}

// The room a painting has in a pin's head, which is 2.4 by 2 of its radius.
const PAINTED_PIN_WIDTH = 2.05;
const PAINTED_PIN_HEIGHT = 1.8;

function drawPngMapIcon(ctx, src, x, y, size, motion = null, highValue = false) {
  if (!src) return false;
  const img = getMapImage(src);
  if (!img.complete || !img.naturalWidth) return false;

  ctx.save();
  const { cx, cy, R } = drawMapPinShape(ctx, x, y, size, highValue);
  const iconSize = R * 1.85;
  let animated = false;
  if (motion) {
    // Moving artwork stays inside the head, leaving the geographic tip fixed.
    ctx.beginPath();
    ctx.arc(cx, cy, R * 0.96, 0, Math.PI * 2);
    ctx.clip();
    animated = IconMotion.draw(ctx, img, _iconMotionSlugByPath.get(src),
      cx - iconSize / 2, cy - iconSize / 2, iconSize, motion.elapsed);
    if (animated) _selectedIconMotionDrawn = true;
  }
  if (!animated) ctx.drawImage(img, cx - iconSize / 2, cy - iconSize / 2, iconSize, iconSize);
  ctx.restore();
  return true;
}

// A place with a painting of its own (placePainting, js/categories.js) has that on its pin's face, in place of its kind's icon. The
// building stands in the head, and where only part of it is meant to be seen (`face`: its tower, its front) that part is what fills
// the head, and the rest runs on to the head's edge. False until the painting has come (and if it does not), so that the caller
// draws the kind's icon.
function drawPaintedPin(ctx, place, x, y, size) {
  const painting = placePainting(place);
  const img = painting && getMapImage(painting.src);
  if (!img || !img.complete || !img.naturalWidth) return false;
  ctx.save();
  const { cx, cy, R } = drawMapPinShape(ctx, x, y, size);
  const [left, top, right, bottom] = painting.face;
  const scale = Math.min(PAINTED_PIN_WIDTH * R / ((right - left) * img.naturalWidth), PAINTED_PIN_HEIGHT * R / ((bottom - top) * img.naturalHeight));
  const w = img.naturalWidth * scale, h = img.naturalHeight * scale;
  const edge = Math.max(1, size * 0.04) / 2;
  ctx.beginPath();
  ctx.roundRect(cx - R * 1.2 + edge, cy - R + edge, R * 2.4 - edge * 2, R * 2 - edge * 2, R * 0.65 - edge);
  ctx.clip();
  ctx.drawImage(img, cx - w * (left + right) / 2, cy + PAINTED_PIN_HEIGHT * R / 2 - h * bottom, w, h);
  ctx.restore();
  return true;
}

// The fallback for a place with no artwork of its own. It gets the same
// pointer with the emoji glyph where the icon would go, so every marker on
// the map reads as one pin family rather than a glyph floating on its own.
function drawEmojiMapPin(ctx, emoji, x, y, size) {
  // landmarkEmoji() returns an <img> for the categories that do have artwork;
  // those never reach here, but a glyph is the only thing that can be drawn.
  const glyph = typeof emoji === "string" && emoji && !emoji.startsWith("<") ? emoji : "📍";

  if (typeof visibleCanvasRect === "function") {
    const canvasRect = visibleCanvasRect();
    const margin = size + 10;
    if (x < canvasRect.x - margin || x > canvasRect.x + canvasRect.width + margin ||
        y < canvasRect.y - margin || y > canvasRect.y + canvasRect.height + margin) {
      return false;
    }
  }

  ctx.save();
  const { cx, cy, R } = drawMapPinShape(ctx, x, y, size);

  // The generic glyph is itself a map pin, and a pin inside a pin reads as a
  // mistake. A place the data says nothing about gets a plain dot instead.
  if (glyph === "📍") {
    ctx.beginPath();
    ctx.arc(cx, cy, R * 0.42, 0, Math.PI * 2);
    ctx.fillStyle = "#76702f";
    ctx.fill();
    ctx.restore();
    return true;
  }

  ctx.font = `${R * 1.2}px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", system-ui, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "#111";
  try {
    ctx.fillText(glyph, cx, cy);
  } catch (e) {
    ctx.beginPath();
    ctx.arc(cx, cy, R * 0.42, 0, Math.PI * 2);
    ctx.fillStyle = "#ccc";
    ctx.fill();
  }
  ctx.restore();
  return true;
}

// A newly selected road or path pulses for a moment so the eye finds it, then rests at the middle of the pulse: the
// pulse redraws the whole map, so it must not run for as long as the panel is open. Reduced motion never pulses.
let _selectedPulseItem = null;
let _selectedPulseStart = 0;

function selectedPulseRunning() {
  const selected = state.selected;
  if (!selected || (selected.type !== "road" && selected.type !== "path")) {
    _selectedPulseItem = null;
    return false;
  }
  if (typeof prefersReducedMotion === "function" && prefersReducedMotion()) return false;
  if (selected.item !== _selectedPulseItem) {
    _selectedPulseItem = selected.item;
    _selectedPulseStart = performance.now();
  }
  return performance.now() - _selectedPulseStart < SELECTED_PULSE_DURATION_MS;
}

// The pulse's strength (0-1, a sine wave from the selection), or its resting middle once it has stopped.
function getSelectedOverlayPulse() {
  if (!selectedPulseRunning()) return 0.5;
  const cyclePosition = ((performance.now() - _selectedPulseStart) % SELECTED_OVERLAY_PULSE_PERIOD_MS) / SELECTED_OVERLAY_PULSE_PERIOD_MS;
  return Math.sin(cyclePosition * Math.PI * 2) * 0.5 + 0.5;
}

// The shared pin opacity is sampled once per frame, at its start, so everything painted in the frame
// (the map pins, the overlay pins, the exiting filter pins) agrees on one value instead of each
// reading the clock a little later and seeing a different fade.
let _frameFade = null;

function framePinFade() {
  return _frameFade == null ? mapPinFadeOpacity() : _frameFade;
}

// (pointer: coarse) is cached as a MediaQueryList (like _iconMotionPreference) so paints do not allocate
// one per call; .matches is read live, so a convertible device switching pointer type still updates.
let _coarsePointerQuery = null;
function coarsePointerActive() {
  if (!_coarsePointerQuery) {
    if (typeof window.matchMedia !== "function") return false;
    _coarsePointerQuery = window.matchMedia("(pointer: coarse)");
  }
  return Boolean(_coarsePointerQuery && _coarsePointerQuery.matches);
}

// Unpadded world bounds of the four stage corners. Within one draw() pass the camera cannot change, so
// the result is shared by roads, paths and the environment layer; outside a pass (_frameViewScope off,
// e.g. a drawer called directly) it is always recomputed, and the memo also keys on the stage size.
let _frameViewScope = false;
let _frameViewMemo = null;
function viewWorldCorners(w, h) {
  const memo = _frameViewMemo;
  if (_frameViewScope && memo && memo.w === w && memo.h === h) return memo;
  const corners = [screenToWorld(0, 0), screenToWorld(w, 0), screenToWorld(0, h), screenToWorld(w, h)];
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, finite = true;
  for (const c of corners) {
    if (!c || !Number.isFinite(c.x) || !Number.isFinite(c.y)) finite = false;
    if (c) {
      if (c.x < minX) minX = c.x;
      if (c.x > maxX) maxX = c.x;
      if (c.y < minY) minY = c.y;
      if (c.y > maxY) maxY = c.y;
    }
  }
  // Math.min/max propagate NaN, so a NaN corner poisons the bounds exactly as before.
  const poisoned = corners.some((c) => c && (Number.isNaN(c.x) || Number.isNaN(c.y)));
  if (poisoned) { minX = maxX = minY = maxY = NaN; }
  const result = { w, h, minX, maxX, minY, maxY, finite };
  if (_frameViewScope) _frameViewMemo = result;
  return result;
}

function draw() {
  // Reconcile first: a pause that ends this frame starts its reveal here, so this frame paints with
  // the fade it started, not the one from before it.
  if (typeof reconcileMarkerPauses === "function") reconcileMarkerPauses();
  _frameFade = mapPinFadeOpacity();
  _frameViewScope = true;
  _frameViewMemo = null;
  try {
    drawFrame();
    if (typeof updateTownUserArrow === "function") updateTownUserArrow();
    if (typeof placesMapDrew === "function") placesMapDrew();
  } finally {
    _frameFade = null;
    _frameViewScope = false;
    _frameViewMemo = null;
    endTiltFrame();
    if (typeof endTownFrame === "function") endTownFrame();
  }
}

// The next paint shows the detail its zoom calls for, with no fade in: for a picture that is about to be copied
// (the 3D Places map lays the 2D canvas on its ground).
function settleMapDetail() {
  _overviewDetail = null;
  _lodExtraMix = 1;
}

// Zoom-level detail: 0 during a big camera move that leaves the detailed range and while the map is zoomed out past the detail threshold (outline loaded), else 1.
// The value eases toward its target over OVERVIEW_DETAIL_FADE_MS so leaving or re-entering the overview is one continuous fade
// (no pop, no blank gap); reduced motion jumps. The first frame on a page takes its target at once.
const OVERVIEW_DETAIL_FADE_MS = 450;
const OVERVIEW_DETAIL_FADE_OUT_MS = 160; // leaving full detail is quick: the detail is the cost, and the camera is already moving
let _overviewDetail = null;
// A camera move big enough that its in-between frames would paint detail nobody can read: a zoom of BIG_MOVE_ZOOM_LEVELS or
// more, or a pan of more than BIG_MOVE_PAN_VIEWS screens at the closer zoom. Worked out once per move (the move's target object).
const BIG_MOVE_ZOOM_LEVELS = 1.5;
const BIG_MOVE_PAN_VIEWS = 2;
let _bigMoveFor = null;
let _bigMoveFrom = null;
let _bigMove = false;
function bigCameraMoveActive() {
  const to = state.viewportAnimationTo;
  const from = state.viewportAnimationFrom;
  if (!to || !from) return false;
  if (_bigMoveFor === to && _bigMoveFrom === from) return _bigMove;
  if (!(from.scale > 0) || !(to.scale > 0) || !(state.canvasLogicalWidth > 0)) return false;
  _bigMoveFor = to;
  _bigMoveFrom = from;
  _bigMove = false;
  if (typeof prefersReducedMotion === "function" && prefersReducedMotion()) return false;
  const zoom = Math.abs(Math.log2(to.scale / from.scale));
  const w = state.canvasLogicalWidth, h = state.canvasLogicalHeight;
  const dx = ((w / 2 - to.tx) / to.scale - (w / 2 - from.tx) / from.scale);
  const dy = ((h / 2 - to.ty) / to.scale - (h / 2 - from.ty) / from.scale);
  const viewWidth = w / Math.max(from.scale, to.scale);
  _bigMove = zoom >= BIG_MOVE_ZOOM_LEVELS || Math.hypot(dx, dy) > BIG_MOVE_PAN_VIEWS * viewWidth;
  return _bigMove;
}
// Detail follows the zoom level alone, whatever screen or route set the camera. The measure is metres of ground per CSS pixel,
// which does not depend on the view or the viewport shape: roads and paths are 1 px or less across above ~20 m/px, so the map
// keeps to the silhouette until it is closer than DETAIL_SHOW_METRES_PER_PX and drops the detail again past
// DETAIL_HIDE_METRES_PER_PX (the gap stops it flickering around the threshold). A phone's town frame is ~12-19 m/px; the
// forest-wide overview is ~24 m/px on a wide screen and ~65 on a phone.
const DETAIL_SHOW_METRES_PER_PX = 21;
const DETAIL_HIDE_METRES_PER_PX = 23;
const METRES_PER_WORLD_UNIT = 111320 * Math.cos((51.66 * Math.PI) / 180); // the world x axis is degrees of longitude
let _detailWanted = null;
function metresPerPixelAt(scale) {
  // The world-to-bitmap scale is in device pixels; the threshold is in CSS pixels so a 3x phone and a 1x desktop agree.
  return scale > 0 ? (METRES_PER_WORLD_UNIT / scale) * pixelRatio() : Infinity;
}
function moveStaysDetailed() {
  const from = state.viewportAnimationFrom;
  const to = state.viewportAnimationTo;
  const closeEnough = (scale) => metresPerPixelAt(scale) < DETAIL_HIDE_METRES_PER_PX;
  if (!closeEnough(state.viewport.scale)) return false;
  if (from && from.scale > 0 && !closeEnough(from.scale)) return false;
  if (to && to.scale > 0 && !closeEnough(to.scale)) return false;
  return true;
}
function overviewDetailTarget() {
  if (!state.forestOutline || !state.forestOutline.length) return 1;
  // A big camera move (town to town, a long jump) or a panel screen slide (js/inspector.js) keeps the detail drawn while it starts
  // and ends inside the detailed range; it runs on the silhouette only when it crosses out of that range.
  const moving = bigCameraMoveActive() || (typeof screenSlideRunning === "function" && screenSlideRunning());
  if (moving && !moveStaysDetailed()) return 0;
  const now = metresPerPixelAt(state.viewport.scale);
  if (_detailWanted === null) _detailWanted = now <= DETAIL_SHOW_METRES_PER_PX;
  else if (_detailWanted && now >= DETAIL_HIDE_METRES_PER_PX) _detailWanted = false;
  else if (!_detailWanted && now <= DETAIL_SHOW_METRES_PER_PX) _detailWanted = true;
  // A move that ends zoomed out drops the detail at its first frame, not after it has been painted all the way out.
  const to = state.viewportAnimationTo;
  if (_detailWanted && to && to.scale > 0 && metresPerPixelAt(to.scale) >= DETAIL_HIDE_METRES_PER_PX) return 0;
  return _detailWanted ? 1 : 0;
}
// While the overview shows only the silhouette, the detailed layers' projections (the costly first-use work of a frame that draws
// them: ~130k vertices) are warmed in idle slices, so the first move into a town does not pay for them in one frame.
let _detailWarm = null;
function warmOverviewDetail() {
  const features = [...state.environmentFeatures, ...state.layers.flatMap((layer) => (layer.data && layer.data.features) || [])];
  if (!features.length) return;
  if (_detailWarm && _detailWarm.count === features.length) return;
  const job = { count: features.length, index: 0 };
  _detailWarm = job;
  const step = () => {
    if (_detailWarm !== job) return;
    const stop = performance.now() + 8;
    while (job.index < features.length && performance.now() < stop) {
      const geometry = features[job.index].geometry;
      if (geometry) projectedEnvironmentGeometry(geometry);
      job.index += 1;
    }
    if (job.index < features.length) setTimeout(step, 30);
    else { try { environmentFeaturesInView(state.environmentFeatures, environmentViewWorldBounds()); } catch (error) { /* warm only */ } }
  };
  setTimeout(step, 400);
}
// The detail arrives in three steps so the fade is never starved by the heavy paint: wait until the camera holds still (the
// detail's inputs match the previous frame), paint the detail bitmap off-screen on one frame nobody can see the result of, then
// fade that bitmap in with cheap composites on an eased curve. Reduced motion and uncacheable states (tilt) skip the wait. The wait
// for a still camera is bounded (DETAIL_REVEAL_MAX_WAIT_MS): a live compass, data arriving or a continuous camera change never repeats a key, and
// would otherwise leave the silhouette up indefinitely, so after that long the detail is painted and faded in anyway.
const DETAIL_REVEAL_MAX_WAIT_MS = 700;
let _detailRevealKey = null;
let _detailRevealWaitStart = null;
let _detailRevealLastCall = null;
function detailRevealReady(ctx) {
  const key = ctx ? staticDetailKey(ctx) : null;
  if (!key) { _detailRevealWaitStart = null; return true; }
  const now = performance.now();
  // A long gap with no draws (a hidden tab) is not time spent waiting: restart the clock.
  if (_detailRevealWaitStart == null || (_detailRevealLastCall != null && now - _detailRevealLastCall > 1000)) _detailRevealWaitStart = now;
  _detailRevealLastCall = now;
  if (now - _detailRevealWaitStart >= DETAIL_REVEAL_MAX_WAIT_MS) { _detailRevealWaitStart = null; return true; }
  if (!sameStaticDetailKey(_detailRevealKey, key)) {
    _detailRevealKey = key;
    requestDraw();
    return false;
  }
  // The camera has held still: the cap only bounds the wait for that, so a bitmap build in flight is never cut short.
  _detailRevealWaitStart = now;
  if (!_staticDetailCache || !sameStaticDetailKey(_staticDetailCache.key, key)) {
    buildStaticDetailStep(ctx, key);
    requestDraw();
    return false;
  }
  _detailRevealWaitStart = null;
  return true;
}
// The off-screen detail bitmap is painted one layer group per frame (land, environment, roads, paths) while the silhouette shows,
// so no single frame carries the whole paint. A change of inputs restarts it.
const STATIC_DETAIL_STAGES = [
  (c) => { for (const layer of state.layers) drawLayer(c, layer); drawCowPastures(c); },
  (c) => inLodPass("base", () => drawEnvironment(c)),
  (c) => inLodPass("base", () => drawRoads(c)),
];
let _staticDetailBuild = null;
function buildStaticDetailStep(ctx, key) {
  if (typeof document === "undefined") return;
  let layer = _staticDetailCache;
  if (!layer) {
    const canvas = document.createElement("canvas");
    const layerCtx = canvas.getContext && canvas.getContext("2d");
    if (!layerCtx) return;
    layer = _staticDetailCache = { canvas, ctx: layerCtx, key: null, hits: [] };
  }
  if (!_staticDetailBuild || !sameStaticDetailKey(_staticDetailBuild.key, key)) {
    _staticDetailBuild = { key, stage: 0, hits: [] };
    layer.key = null;
    if (layer.canvas.width !== ctx.canvas.width) layer.canvas.width = ctx.canvas.width;
    if (layer.canvas.height !== ctx.canvas.height) layer.canvas.height = ctx.canvas.height;
    layer.ctx.setTransform(1, 0, 0, 1, 0, 0);
    layer.ctx.clearRect(0, 0, layer.canvas.width, layer.canvas.height);
  }
  const build = _staticDetailBuild;
  layer.ctx.setTransform(ctx.getTransform());
  const hitsBefore = _mapLabelHitRegions.length;
  STATIC_DETAIL_STAGES[build.stage](layer.ctx);
  for (const hit of _mapLabelHitRegions.slice(hitsBefore)) build.hits.push(hit);
  _mapLabelHitRegions.length = hitsBefore;
  build.stage += 1;
  if (build.stage >= STATIC_DETAIL_STAGES.length) {
    layer.hits = build.hits;
    layer.key = key;
    _staticDetailBuild = null;
  }
}
// While a long camera move runs on the silhouette and ends close enough for detail, the detail bitmap for where it ends is painted
// ahead, one layer group per frame (the same cost the wait after it spent), by drawing with the destination viewport swapped in for
// that one step. When the camera settles the cache already matches, so the detail starts fading in at once instead of after the paint.
function prebuildDestinationDetail(ctx) {
  const to = state.viewportAnimationTo;
  if (!to || !(to.scale > 0) || !bigCameraMoveActive() || metresPerPixelAt(to.scale) >= DETAIL_SHOW_METRES_PER_PX) return;
  const view = state.viewport;
  const live = { scale: view.scale, tx: view.tx, ty: view.ty };
  view.scale = to.scale; view.tx = to.tx; view.ty = to.ty;
  try {
    const key = staticDetailKey(ctx);
    if (key && !(_staticDetailCache && sameStaticDetailKey(_staticDetailCache.key, key))) buildStaticDetailStep(ctx, key);
  } finally {
    view.scale = live.scale; view.tx = live.tx; view.ty = live.ty;
  }
}
const detailFadeCurve = (t) => 1 - Math.pow(1 - t, 3);
function overviewDetailMix(ctx) {
  const target = overviewDetailTarget();
  lodExtrasWanted(); // keeps the full-detail hysteresis current even while only the silhouette shows
  const now = performance.now();
  if (!_overviewDetail) _overviewDetail = { value: target, at: now };
  const reduced = typeof prefersReducedMotion === "function" && prefersReducedMotion();
  if (target === 0 && !reduced) prebuildDestinationDetail(ctx);
  if (target === 1 && _overviewDetail.value === 0 && !reduced && !detailRevealReady(ctx)) {
    _overviewDetail.at = performance.now();
    return 0;
  }
  const step = Math.min(0.35, (now - _overviewDetail.at) / (target < _overviewDetail.value ? OVERVIEW_DETAIL_FADE_OUT_MS : OVERVIEW_DETAIL_FADE_MS));
  _overviewDetail.at = now;
  // Past the threshold (a pinch, a wheel turn or a camera move alike) the detail is gone from the first frame (it is what makes
  // those frames slow), not faded out over frames that each still paint it.
  if (target === 0) { _overviewDetail.value = 0; _detailRevealWaitStart = null; }
  else if (typeof prefersReducedMotion === "function" && prefersReducedMotion()) _overviewDetail.value = target;
  else if (_overviewDetail.value < target) _overviewDetail.value = Math.min(target, _overviewDetail.value + Math.max(step, 0.02));
  else if (_overviewDetail.value > target) _overviewDetail.value = Math.max(target, _overviewDetail.value - Math.max(step, 0.02));
  if (_overviewDetail.value !== target) requestDraw();
  return detailFadeCurve(_overviewDetail.value);
}
// The simplified forest (data/forest-outline.json, projected once by the loader) as one flat green fill, no outline.
function drawForestOverviewFill(ctx, alpha) {
  const outline = state.forestOutline;
  if (!outline || !outline.length) return;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = MP.forestOverviewFill;
  ctx.beginPath();
  for (const ring of outline) {
    for (let index = 0; index < ring.count; index += 1) {
      const point = environmentVertexToScreen(ring.flat, index);
      if (index === 0) ctx.moveTo(point.x, point.y);
      else ctx.lineTo(point.x, point.y);
    }
    ctx.closePath();
  }
  ctx.fill("nonzero");
  ctx.restore();
}

// The towns map entrance (js/town-entrance.js): the forest's edge inks itself round, then clears. Nothing once it is over.
function drawTownEntranceBoundary(ctx) {
  if (!state.townChoosing || typeof townMapEntranceState !== "function") return;
  const entrance = townMapEntranceState();
  const outline = state.forestOutline;
  if (entrance.phase !== "running" || !outline || !outline.length) return;
  const pose = townBoundaryPose(entrance.t);
  if (!(pose.draw > 0) || !(pose.alpha > 0)) return;
  ctx.save();
  ctx.globalAlpha = pose.alpha;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.strokeStyle = MP.townBorder;
  ctx.lineWidth = 1.5 * pixelRatio();
  for (const ring of outline) {
    ctx.beginPath();
    let length = 0, first = null, last = null;
    for (let index = 0; index < ring.count; index += 1) {
      const point = environmentVertexToScreen(ring.flat, index);
      const x = point.x, y = point.y;
      if (!first) { ctx.moveTo(x, y); first = { x, y }; }
      else { ctx.lineTo(x, y); length += Math.hypot(x - last.x, y - last.y); }
      last = { x, y };
    }
    if (!first) continue;
    ctx.closePath();
    length += Math.hypot(first.x - last.x, first.y - last.y);
    ctx.setLineDash([length * pose.draw, length]);
    ctx.stroke();
  }
  ctx.restore();
}

// Graded detail. Below DETAIL_HIDE_METRES_PER_PX the map is the silhouette alone; from there in to DETAIL_FULL_HIDE_METRES_PER_PX
// it is the "base": the land, the big areas (water, nature, open ground) and the major roads (motorway to tertiary), which is
// all a town-level view needs; closer than that the "extras" join it and fade in: minor roads, paths, rail, gardens and
// buildings. Draw functions read _lodPass: "base" and "extra" each draw their own share, null draws everything. The road and
// environment lists are split once into a base and an extra array, so no feature is walked twice.
const DETAIL_FULL_SHOW_METRES_PER_PX = 7;
const DETAIL_FULL_HIDE_METRES_PER_PX = 8.5;
const DETAIL_EXTRAS_FADE_MS = 300;
const LOD_MAJOR_ROADS = new Set(["motorway", "trunk", "primary", "secondary", "tertiary"]);
let _lodPass = null;
let _lodFull = null;
let _lodExtraMix = 0;
let _lodExtraAt = 0;
function inLodPass(pass, draw) {
  const before = _lodPass;
  _lodPass = pass;
  try { draw(); } finally { _lodPass = before; }
}
function lodExtrasWanted() {
  const now = metresPerPixelAt(state.viewport.scale);
  if (_lodFull === null) _lodFull = now <= DETAIL_FULL_SHOW_METRES_PER_PX;
  else if (_lodFull && now >= DETAIL_FULL_HIDE_METRES_PER_PX) _lodFull = false;
  else if (!_lodFull && now <= DETAIL_FULL_SHOW_METRES_PER_PX) _lodFull = true;
  return _lodFull;
}
// The array a pass walks: the whole list when no pass is set, else its base or extra half (split once per list and length).
const _lodSplits = new WeakMap();
function lodItems(list, isExtra) {
  if (!_lodPass) return list;
  let split = _lodSplits.get(list);
  if (!split || split.length !== list.length) {
    split = { length: list.length, base: [], extra: [] };
    for (const item of list) (isExtra(item) ? split.extra : split.base).push(item);
    _lodSplits.set(list, split);
  }
  return _lodPass === "base" ? split.base : split.extra;
}
function lodRoadIsExtra(road) { return !LOD_MAJOR_ROADS.has(road.roadType); }
function lodEnvironmentIsExtra(feature) {
  const type = feature.properties && feature.properties.featureType;
  return type === "garden" || type === "railway" || type === "hydrology_line";
}
function drawOverviewDetail(ctx) {
  for (const layer of state.layers) drawLayer(ctx, layer);
  drawCowPastures(ctx);
  inLodPass("base", () => { drawEnvironment(ctx); drawRoads(ctx); });
}
// The extras (minor roads, paths, rail, gardens) are kept as their own bitmap under the same key as the static detail, so a repaint
// with the camera at rest (a pin fading, a panel opening) blits it instead of re-stroking them, and the fade-in is an alpha blit.
let _lodExtraLayer = null;
let _lodExtraLastKey = null;
function releaseOverviewExtras() {
  _lodExtraLastKey = null;
  if (!_lodExtraLayer) return;
  _lodExtraLayer.canvas.width = 0;
  _lodExtraLayer.canvas.height = 0;
  _lodExtraLayer = null;
}
function drawOverviewExtras(ctx) {
  const wanted = lodExtrasWanted();
  const now = performance.now();
  const reduced = typeof prefersReducedMotion === "function" && prefersReducedMotion();
  if (!wanted) { _lodExtraMix = 0; _lodExtraAt = now; }
  else if (reduced) _lodExtraMix = 1;
  else _lodExtraMix = Math.min(1, _lodExtraMix + Math.min(0.35, (_lodExtraMix > 0 ? now - (_lodExtraAt || now) : 0) / DETAIL_EXTRAS_FADE_MS) + 0.02);
  _lodExtraAt = now;
  if (_lodExtraMix <= 0) { releaseOverviewExtras(); return; }
  const draw = (c) => inLodPass("extra", () => { drawEnvironment(c); drawRoads(c); drawPaths(c); });
  const fading = _lodExtraMix < 1;
  if (fading) requestDraw();
  const key = staticDetailKey(ctx);
  if (key && _lodExtraLayer && sameStaticDetailKey(_lodExtraLayer.key, key)) { blitStaticDetail(ctx, _lodExtraLayer, _lodExtraMix); return; }
  // At full mix the first paint at a new camera goes straight to the screen (a pan never pays for the copy); the repeat is cached.
  const repeat = !!key && sameStaticDetailKey(_lodExtraLastKey, key);
  _lodExtraLastKey = key;
  if (!fading && !repeat) { draw(ctx); return; }
  if (typeof document === "undefined" || !ctx.canvas) { draw(ctx); return; }
  if (!_lodExtraLayer) {
    const canvas = document.createElement("canvas");
    const c2 = canvas.getContext && canvas.getContext("2d");
    if (!c2) { draw(ctx); return; }
    _lodExtraLayer = { canvas, ctx: c2, key: null, hits: [] };
  }
  const layer = _lodExtraLayer;
  layer.key = null;
  if (layer.canvas.width !== ctx.canvas.width) layer.canvas.width = ctx.canvas.width;
  if (layer.canvas.height !== ctx.canvas.height) layer.canvas.height = ctx.canvas.height;
  layer.ctx.setTransform(1, 0, 0, 1, 0, 0);
  layer.ctx.clearRect(0, 0, layer.canvas.width, layer.canvas.height);
  layer.ctx.setTransform(ctx.getTransform());
  const hitsBefore = _mapLabelHitRegions.length;
  draw(layer.ctx);
  layer.hits = _mapLabelHitRegions.slice(hitsBefore);
  _mapLabelHitRegions.length = hitsBefore;
  layer.key = key;
  blitStaticDetail(ctx, layer, _lodExtraMix);
}
// The land, pastures, environment, roads and paths only change with the camera, the stage size, the theme and their data, yet every
// repaint (a tab or nav switch asks for several while the camera is already at rest, and pins fading or a panel opening ask for
// more) re-projected and re-stroked all of it: ~80% of a frame. Once the same inputs have painted twice in a row, the detail is
// kept as one bitmap and blitted, with the label hit regions it registered. The first paint at any new camera still goes straight
// to the screen, so a pan or zoom (a new camera every frame) never pays for the copy.
const BUILDINGS_REVEAL_MS = 1200;
let _staticDetailCache = null;
let _staticDetailLastKey = null;
function staticDetailKey(ctx) {
  if (!ctx || !ctx.canvas || typeof ctx.getTransform !== "function") return null;
  if (typeof tiltActive === "function" && tiltActive()) return null;
  if (state.headingUpEntryAnim != null) return null;
  if (state.buildingFeatures.length && state.buildingsRevealStartTime
      && performance.now() - state.buildingsRevealStartTime < BUILDINGS_REVEAL_MS) return null;
  const frame = typeof flatProjectionFrame === "function" ? flatProjectionFrame() : null;
  if (!frame) return null;
  return {
    scale: frame.scale, tx: frame.tx, ty: frame.ty,
    rotating: frame.rotating, cos: frame.cos, sin: frame.sin,
    pivotX: frame.pivot ? frame.pivot.x : 0, pivotY: frame.pivot ? frame.pivot.y : 0,
    palette: MP,
    layers: state.layers, layerCount: state.layers.length,
    pastures: state.cowPastures, pastureCount: state.cowPastures.length,
    env: state.environmentFeatures, envCount: state.environmentFeatures.length,
    buildings: state.buildingFeatures, buildingCount: state.buildingFeatures.length,
    roads: state.roads, roadCount: state.roads.length,
    paths: state.paths, pathCount: state.paths.length,
    width: state.canvasLogicalWidth, height: state.canvasLogicalHeight,
    canvasWidth: ctx.canvas.width, canvasHeight: ctx.canvas.height,
    motion: state.canvasMotion.scale, dpr: pixelRatio(),
  };
}
function sameStaticDetailKey(a, b) {
  if (!a || !b) return false;
  for (const k in a) if (a[k] !== b[k]) return false;
  return true;
}
// The cached bitmap of the detail for the current inputs, painting it first when `build` is set (a cross-fade needs a bitmap
// anyway) or when these inputs have already painted once straight to the screen. Null when it is not cached (and not built now),
// or when the inputs cannot be cached (tilt, heading-up entry, buildings still revealing).
function staticDetailLayer(ctx, build) {
  const key = staticDetailKey(ctx);
  if (!key || typeof document === "undefined") {
    _staticDetailLastKey = null;
    return null;
  }
  const cache = _staticDetailCache;
  if (cache && sameStaticDetailKey(cache.key, key)) return cache;
  const repeat = sameStaticDetailKey(_staticDetailLastKey, key);
  _staticDetailLastKey = key;
  if (!build && !repeat) return null;
  let layer = cache;
  if (!layer) {
    const canvas = document.createElement("canvas");
    const layerCtx = canvas.getContext && canvas.getContext("2d");
    if (!layerCtx) return null;
    layer = _staticDetailCache = { canvas, ctx: layerCtx, key: null, hits: [] };
  }
  layer.key = null;
  if (layer.canvas.width !== ctx.canvas.width) layer.canvas.width = ctx.canvas.width;
  if (layer.canvas.height !== ctx.canvas.height) layer.canvas.height = ctx.canvas.height;
  layer.ctx.setTransform(1, 0, 0, 1, 0, 0);
  layer.ctx.clearRect(0, 0, layer.canvas.width, layer.canvas.height);
  layer.ctx.setTransform(ctx.getTransform());
  const hitsBefore = _mapLabelHitRegions.length;
  drawOverviewDetail(layer.ctx);
  layer.hits = _mapLabelHitRegions.slice(hitsBefore);
  layer.key = key;
  return layer;
}
// Blits a cached detail bitmap onto the map at `alpha`, handing back the label hit regions it painted.
function blitStaticDetail(ctx, layer, alpha) {
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  if (alpha < 1) ctx.globalAlpha = alpha;
  ctx.drawImage(layer.canvas, 0, 0);
  ctx.restore();
  for (const hit of layer.hits) _mapLabelHitRegions.push(hit);
}
function paintOverviewDetailCached(ctx) {
  const layer = staticDetailLayer(ctx, false);
  if (layer) blitStaticDetail(ctx, layer, 1);
  else drawOverviewDetail(ctx);
}

let _overviewDetailLayer = null;
function overviewDetailLayerFor(ctx) {
  if (typeof document === "undefined") return null;
  if (!_overviewDetailLayer) {
    const canvas = document.createElement("canvas");
    const layerCtx = canvas.getContext && canvas.getContext("2d");
    if (!layerCtx) return null;
    _overviewDetailLayer = { canvas, ctx: layerCtx };
  }
  const { width, height } = ctx.canvas;
  if (_overviewDetailLayer.canvas.width !== width) _overviewDetailLayer.canvas.width = width;
  if (_overviewDetailLayer.canvas.height !== height) _overviewDetailLayer.canvas.height = height;
  return _overviewDetailLayer;
}

function drawFrame() {
  // Cancel any *other* frame already queued, rather than only clearing the flag. requestDraw's
  // guard (index.html) assumes a queued draw stays queued until it runs, but a direct draw()
  // call -- there are several, from boot, the location gate and the compass loop -- clears the
  // flag while an rAF draw is still pending, so the next requestDraw() queues a second one for
  // the same frame. Every draw ends by requesting the next (prepareCanvasForDraw does it for as
  // long as a browse-origin slide is running), so each duplicate re-queues itself and the map is
  // painted two, three, four times per frame from then on -- measured at four full repaints per
  // frame, around 100ms of redundant work, which ran the slide at roughly 6fps and made the
  // camera move in visible steps instead of gliding. Cancelling here collapses any pile-up back
  // to one paint per frame; a draw that is already running is repainting the current state
  // anyway, so whatever it displaces would have drawn exactly the same thing.
  if (state.animationFrame != null && typeof cancelAnimationFrame === "function") {
    cancelAnimationFrame(state.animationFrame);
  }
  state.animationFrame = null;
  // The frame asked for in requestDraw() has now run: stop the wedge watchdog counting
  // against it (see recoverWedgedAnimationFrames, js/app.js).
  state.animationFrameRequestedAt = null;
  if (typeof syncNoticeCardRoom === "function") syncNoticeCardRoom();
  // A device-orientation event with a valid beta can arrive before a compass heading is
  // available (or on a browser that exposes pitch without north-referenced heading), so the
  // beta-smoothing loop must not be gated on compassHeading. draw() is also a useful recovery
  // nudge if an orientation frame arrived while the page was resuming.
  if (typeof startCompassSmoothing === "function"
      && typeof tiltBetaInMotion === "function" && tiltBetaInMotion()) {
    startCompassSmoothing();
  }
  // Wholly hidden under the 3D Places map: nothing here would be seen. The panel's footprint is still read afresh.
  if (typeof placesMapCovering === "function" && placesMapCovering()) {
    if (typeof dropFrameOverlapRect === "function") dropFrameOverlapRect();
    if (placesMapPinsOver()) drawRaisedTownPins();
    return;
  }
  if (typeof prepareCanvasForDraw === "function") prepareCanvasForDraw();
  // Before any pin is painted: a marker pause whose transition has gone must not hide the pins.
  if (typeof reconcileMarkerPauses === "function") reconcileMarkerPauses();
  if (_frameFade != null) _frameFade = mapPinFadeOpacity();
  if (typeof syncCanvasMotionResolution === "function") syncCanvasMotionResolution();
  resetMapLabelHitRegions();
  const ctx = els.canvas.getContext("2d");
  ctx.setTransform(state.canvasMotion.scale, 0, 0, state.canvasMotion.scale, 0, 0);
  // From here the frame only paints: tiltActive() is answered once and reused for every vertex (see tilt.js).
  beginTiltFrame();
  if (typeof beginTownFrame === "function") beginTownFrame();
  const width = state.canvasLogicalWidth;
  const height = state.canvasLogicalHeight;
  const animatedEmojiScale = updateAnimatedEmojiScale();
  // During heading-up/tilt movement every pin is drawn through drawOverlay(), where it is
  // projected and depth-sorted against the live camera. Building the main-canvas markers as
  // well was pure duplicate work: on a populated forest map it was enough to make the sensor
  // loop visibly paint in steps, so the flat path only runs when the main canvas draws pins.
  const useOverlayForPins = (typeof nearbyHeadingUpActive === "function" && nearbyHeadingUpActive())
    || (typeof tiltActive === "function" && tiltActive());
  ctx.clearRect(0, 0, width, height);
  drawBase(ctx, width, height);

  if (!state.bounds) {
    drawLoading(ctx);
    return;
  }

  // The forest-wide places overview shows the forest's shape alone (a tiny outline filled green); the land layer, pastures,
  // environment, roads and paths cross-fade in as the camera leaves it for a town, and back out when it returns.
  const detail = overviewDetailMix(ctx);
  if (detail < 1) drawForestOverviewFill(ctx, 1 - detail);
  if (detail === 0) { releaseOverviewExtras(); warmOverviewDetail(); }
  if (detail > 0 && detail < 1) releaseOverviewExtras();
  if (detail >= 1) {
    paintOverviewDetailCached(ctx);
    drawOverviewExtras(ctx);
  } else if (detail > 0) {
    // Mid-fade the detail is painted on its own layer and composited once, so every part of it (labels and buildings set their
    // own alpha) fades together rather than only the fills and strokes.
    const cachedLayer = staticDetailLayer(ctx, true);
    const layer = cachedLayer ? null : overviewDetailLayerFor(ctx);
    if (cachedLayer) {
      blitStaticDetail(ctx, cachedLayer, detail);
    } else if (layer) {
      layer.ctx.setTransform(1, 0, 0, 1, 0, 0);
      layer.ctx.clearRect(0, 0, layer.canvas.width, layer.canvas.height);
      layer.ctx.setTransform(ctx.getTransform());
      drawOverviewDetail(layer.ctx);
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = detail;
      ctx.drawImage(layer.canvas, 0, 0);
      ctx.restore();
    } else {
      drawOverviewDetail(ctx);
    }
  }
  drawTownEntranceBoundary(ctx);
  drawTownEdgeDimming(ctx);
  drawTownBorder(ctx);
  drawTownChoiceAreas(ctx);
  drawWalkingRadius(ctx);
  drawSelectedRoute(ctx);
  if (!useOverlayForPins) {
    // Paint the live location beneath the map pins. A nearby pin should own its pointer
    // visually when its geographic point is the same as (or very close to) the user's fix.
    drawUser(ctx, worldToScreen, false, "dot");
    drawMapMarkers(ctx, mapMarkersToPaint(worldToScreen, false), worldToScreen);
    if (typeof placesMapBare !== "function" || !placesMapBare()) drawSelectionExitMarkers(ctx, worldToScreen);
    // The town names sit above the reader's dot and the pins.
    drawTownChoiceNames(ctx);
  }
  drawSelectedRoadOverlay(ctx);
  drawSelectedPathOverlay(ctx);
  drawTiltDistanceFade(ctx, width, height);
  drawOverlay();

  if (filterPinTransitionActive()) requestDraw();
  if (typeof entranceMapRunning === "function" && entranceMapRunning()) requestDraw();
  if (aheadPinScaleEasing()) requestDraw();
  if (aheadConeEasing()) requestDraw();
  if (mapPinFadeInProgress()) requestDraw();
  // A frame sampled the fade at its start: if the fade then finished (or was retargeted) the pins in this
  // frame were painted at a partial alpha, so paint once more rather than leave them half faded.
  if (Math.abs(framePinFade() - mapPinFadeTarget()) > 1e-6) requestDraw();
  if (selectionOutgoingRevealInProgress()) requestDraw();
  if (selectionDestinationRevealInProgress()) requestDraw();

  if (Math.abs(animatedEmojiScale.target - animatedEmojiScale.value) > 0.001) {
    requestDraw();
  }

  // Asked every frame, so a selection that has gone is forgotten and picking it again pulses again.
  const pulsing = selectedPulseRunning();
  clearTimeout(_selectedPulseTimer);
  if (pulsing) {
    _selectedPulseTimer = setTimeout(requestDraw, SELECTED_PULSE_REDRAW_INTERVAL_MS);
  }

  if (typeof postDraw === "function") postDraw();
}

function drawOverlay() {
  // The ahead view is about to be entered or left, which only a full draw does (syncAheadView): what is painted stays up for
  // that one frame rather than the pins of a view the map is not in.
  if (typeof placesMapPinsOver === "function" && placesMapPinsOver()) { drawRaisedTownPins(); return; }
  if (aheadViewOutOfStep()) { requestDraw(); return; }
  if (typeof placesMapCovering === "function" && placesMapCovering()) return;
  // The compass loop repaints the overlay on its own, outside draw(): that is a painted frame too (tilt.js).
  const ownsTiltFrame = typeof beginTiltFrame === "function" && beginTiltFrame();
  try {
    paintOverlay();
  } finally {
    if (ownsTiltFrame) endTiltFrame();
  }
}

// The pins of what was chosen in a town, on that town as the 3D Places map has raised it (js/places-map.js). The overlay is
// over that map then and holds nothing else: what the 2D map has besides them is not part of the 3D town.
function drawRaisedTownPins() {
  const canvas = els.overlayCanvas;
  if (!canvas || !state.bounds || placesMapPinsBehind()) return;
  if (state.canvasMotion.scale !== 1) syncCanvasMotionResolution();
  const pinScale = updateAnimatedEmojiScale();
  const ctx = canvas.getContext("2d");
  ctx.setTransform(state.canvasMotion.scale, 0, 0, state.canvasMotion.scale, 0, 0);
  ctx.clearRect(0, 0, state.canvasLogicalWidth, state.canvasLogicalHeight);
  const old = placesMapOldPins();
  if (old) drawMapMarkers(ctx, old.markers, placesMapToScreen, true, { allowSelectionExit: true, markerOpacity: () => old.alpha });
  let changing = null;
  if (placesMapPinned()) {
    const kept = placesMapKeptPins();
    const markers = kept || mapMarkersToPaint(placesMapToScreen, true);
    changing = kept ? null : crowdChanging();
    if (changing) {
      for (const marker of changing.going.markers) Object.assign(marker.screenPt, placesMapToScreen(marker.worldPt));
      drawMapMarkers(ctx, changing.going.markers, placesMapToScreen, true, { allowSelectionExit: true, markerOpacity: () => 1 - changing.share });
    }
    drawMapMarkers(ctx, markers, placesMapToScreen, true, changing ? { markerOpacity: (_, __, marker) => (changing.coming.has(marker) ? changing.share : 1) } : {});
    // A reader among the pins is seen in front of them.
    placesMapBehindYou(ctx);
  } else {
    placesMapAsOpen(() => {
      if (placesMapGuides()) { drawSelectedRoute(ctx, placesMapToScreen, placesMapRoute, { inView: true }); placesMapBehindYou(ctx); }
      if (placesMap3d.held) drawSelectedOverlay(ctx, placesMapPinAt);
    });
  }
  drawLandingPins(ctx);
  drawPickedStopPin(ctx, placesMapToScreen);
  placesMap3d.pinsSeen = placesMapPinsSeen();
  if (changing || crowdWorking() || placesMapPinsMoving() || mapPinFadeInProgress() || Math.abs(pinScale.target - pinScale.value) > 0.001) requestDraw();
}

// The app's pointer, with a bus on it, on the stop picked from a bus's list (js/places-map.js), sized as the selected pin is.
function drawPickedStopPin(ctx, toScreen) {
  const stop = typeof placesMap3d === "object" ? placesMap3d.stop : null;
  if (!stop) return;
  const point = toScreen(stop.point);
  const size = MAP_PNG_ICON_SIZE * pixelRatio() * mapEmojiScale() * MAP_ICON_SCALE * selectedIconScale();
  if (isNearCanvas(point, size)) drawPngMapIcon(ctx, iconPath("bus"), point.x, point.y, size);
}

// Draws pins once where nobody sees them: what a group of thousands of trees has to work out for its face is done before
// anything moves, and not in the middle of the move that brings it.
let _unseenPins = null;
function warmMapMarkers(markers, toScreen) {
  _unseenPins = _unseenPins || Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d");
  if (_unseenPins) drawMapMarkers(_unseenPins, markers, toScreen);
}
// The pins of the 2D map that the raised town is turning into: the last of it to come, over the land as it melts.
function drawLandingPins(ctx) {
  const markers = placesMapLandingPins();
  if (!markers) return;
  drawMapMarkers(ctx, markers, placesMapToScreen);
  if (placesMap3d.held || !hasRealSelection() || !state.selected.item.point) return;
  const drop = placesMapPinDrop(placesMapToScreen(state.selected.item.point));
  ctx.save();
  if (drop) {
    ctx.globalAlpha = drop.alpha;
    ctx.translate(0, -drop.lift * pixelRatio());
  }
  drawSelectedOverlay(ctx, placesMapToScreen);
  ctx.restore();
}

function paintOverlay() {
  // A terrain/compass repaint already refreshes this layer. Coalesce the feedback's
  // pending frame so a held limit does not build the same overlay twice per frame.
  if (_walkingRadiusLimitFrame != null) {
    cancelAnimationFrame(_walkingRadiusLimitFrame);
    _walkingRadiusLimitFrame = null;
  }
  clearTimeout(_selectedIconMotionTimer);
  _selectedIconMotionTimer = null;
  _selectedIconMotionDrawn = false;
  const canvas = els.overlayCanvas;
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  ctx.setTransform(state.canvasMotion.scale, 0, 0, state.canvasMotion.scale, 0, 0);
  ctx.clearRect(0, 0, state.canvasLogicalWidth, state.canvasLogicalHeight);
  if (!state.bounds) return;
  const isTilted = typeof tiltActive === "function" && tiltActive();
  const useOverlayForPins = (typeof nearbyHeadingUpActive === "function" && nearbyHeadingUpActive())
    || isTilted;
  // When tilt mode changes, the compass tick calls only drawOverlay (not draw()), so
  // force a full redraw to synchronise the terrain and overlay projections.
  if (isTilted !== _overlayWasTilted) {
    _overlayWasTilted = isTilted;
    if (typeof requestDraw === "function") requestDraw();
  }
  const toScreen = isTilted && typeof worldToScreenForOverlayTilted === "function"
    ? worldToScreenForOverlayTilted
    : (typeof worldToScreenForOverlay === "function" ? worldToScreenForOverlay : worldToScreen);
  if (isTilted) drawUserRadarOverlayTilted(ctx);
  else drawUserRadarOverlay(ctx, toScreen);
  // Keep the limit colour above the radar wash, below the pins and labels.
  // The walking ring (and the dim it casts) is not drawn while a town frame is in force: the town is the map's subject.
  const radiusGeometry = walkingRingHiddenOnScreen() || walkingRadiusOff() || townFrameScope() ? null : walkingRadiusScreenGeometry(true);
  if (radiusGeometry) {
    const { center, radiusPx, tilted, dpr } = radiusGeometry;
    drawWalkingRadiusLimitFeedback(ctx, center, radiusPx, tilted, dpr);
  }
  // The first-location highlight is anchored to the pin that holds its tree, so it is built from
  // the markers the map paints (the overlay's own set when it draws the pins).
  // Only built when the overlay draws the pins or a highlight needs them: on the flat map with no
  // cue nothing here reads the markers, and the overlay repaints every frame while a cue pulses.
  const needsMarkers = useOverlayForPins || (typeof treeAdventureHighlight === "function" && Boolean(treeAdventureHighlight()));
  const paintedMarkers = !needsMarkers ? null
    : useOverlayForPins ? mapMarkersToPaint(toScreen, true) : mapMarkersToPaint(worldToScreen, false);
  const highlightedMarker = drawAdventureHighlight(ctx, toScreen, paintedMarkers, useOverlayForPins);
  if (highlightedMarker && !useOverlayForPins && framePinFade() >= 1 && !mapPinFadeInProgress() && !filterPinTransitionActive()) {
    // The flat map's pins are on the canvas below this one, so the disc would sit over its own pin.
    // Paint just that pin again here, over the disc. drawMapMarkers records what it paints for the
    // "You" label to steer clear of, so keep the main pass's record rather than replacing it with
    // this one-pin list. Only while the pins are fully opaque: a second, translucent copy over the
    // main canvas's would add opacity, so during a fade the pin stays under the disc.
    const mainPassSpecs = _drawnMarkerSpecs;
    drawMapMarkers(ctx, [highlightedMarker], toScreen, false);
    _drawnMarkerSpecs = mainPassSpecs;
  }
  // Walk lines sit under the location pins: drawn before the pins when the overlay draws them, else the pins (on the canvas below) are repainted over the lines.
  const walkLinesOn = walkMapLines().length > 0 || Boolean(state.selected && state.selected.type === "walk");
  if (useOverlayForPins) {
    drawWalkStarts(ctx, toScreen);
    drawWalkRoute(ctx, toScreen);
  }
  if (useOverlayForPins) {
    // Keep the blue dot behind location pins in heading-up/tilted mode too.
    drawUser(ctx, toScreen, isTilted, "dot");
    drawMapMarkers(ctx, paintedMarkers, toScreen, true);
    drawSelectionExitMarkers(ctx, toScreen, true);
    drawTownChoiceNames(ctx);
  }
  if (!state.townChoosing) drawFilterTransitionPins(ctx, toScreen);
  // The label is placed after the pins so it remains readable; its collision check uses the
  // marker rectangles recorded by the draw above.
  drawUser(ctx, toScreen, isTilted, "label");
  drawNearbyAnchorMarker(ctx, toScreen);
  if (DEBUG_FRAME) drawDebugFrame(ctx);
  drawMovedReports(ctx, toScreen);
  drawSelectedOverlay(ctx, toScreen);
  drawPickedStopPin(ctx, toScreen || worldToScreen);
  if (!useOverlayForPins) {
    drawWalkStarts(ctx, toScreen);
    drawWalkRoute(ctx, toScreen);
    if (walkLinesOn && framePinFade() >= 1 && !mapPinFadeInProgress() && !filterPinTransitionActive()) {
      const mainPassSpecs = _drawnMarkerSpecs;
      drawMapMarkers(ctx, mapMarkersToPaint(worldToScreen, false), toScreen, false);
      _drawnMarkerSpecs = mainPassSpecs;
    }
  }
  if (drawInspectorIconMotion(selectedIconMotionFrame())) _selectedIconMotionDrawn = true;
  if (_selectedIconMotionDrawn) {
    _selectedIconMotionTimer = setTimeout(drawOverlay, SELECTED_ICON_FRAME_MS);
  } else {
    stopSelectedIconMotion();
  }
}

// The Community screen's marks: a coloured disc with a check (verified), a cross (reported wrong) or a plus
// (a tree the user added), over a soft halo so it reads against any pin or footpath underneath. Kinds differ
// by shape as well as colour. `radius` is the disc's (10.5 CSS px for a lone mark, a chip's for a group face).
function drawCommunityDisc(ctx, kind, x, y, radius, withHalo) {
  const style = COMMUNITY_MARK_STYLE[kind] || COMMUNITY_MARK_STYLE.questioned;
  const k = radius / 10.5;
  ctx.save();
  if (withHalo) {
    ctx.beginPath();
    ctx.arc(x, y, 18 * k, 0, Math.PI * 2);
    ctx.fillStyle = style.halo;
    ctx.fill();
  }
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fillStyle = style.color;
  ctx.fill();
  ctx.lineWidth = 2 * k;
  ctx.strokeStyle = "#fff";
  ctx.stroke();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.beginPath();
  if (kind === "verified") {
    ctx.moveTo(x - 4.2 * k, y + 0.4 * k);
    ctx.lineTo(x - 1.2 * k, y + 3.4 * k);
    ctx.lineTo(x + 4.4 * k, y - 3 * k);
  } else if (kind === "moved") {
    // A ring with a dot: "the spot", unlike the check, cross and plus.
    ctx.moveTo(x + 4.6 * k, y);
    ctx.arc(x, y, 4.6 * k, 0, Math.PI * 2);
    ctx.moveTo(x + 0.9 * k, y);
    ctx.arc(x, y, 0.9 * k, 0, Math.PI * 2);
  } else if (kind === "added") {
    ctx.moveTo(x - 4 * k, y);
    ctx.lineTo(x + 4 * k, y);
    ctx.moveTo(x, y - 4 * k);
    ctx.lineTo(x, y + 4 * k);
  } else {
    ctx.moveTo(x - 3.6 * k, y - 3.6 * k);
    ctx.lineTo(x + 3.6 * k, y + 3.6 * k);
    ctx.moveTo(x + 3.6 * k, y - 3.6 * k);
    ctx.lineTo(x - 3.6 * k, y + 3.6 * k);
  }
  ctx.stroke();
  ctx.restore();
}

// A lone Community mark, centred on its position. `size` is the pin size the pass hands every lone marker;
// dividing out the zoom scale leaves the fixed-size disc, shrunk only by tilt and the merge animation.
function drawCommunityMark(ctx, item, x, y, size) {
  const unit = size / (MAP_PNG_ICON_SIZE * MAP_ICON_SCALE_UNSELECTED * mapEmojiScale());
  if (!(unit > 0)) return false;
  drawCommunityDisc(ctx, item.kind, x, y, 10.5 * unit, true);
  return true;
}

// Where people say a moved tree is, on the ordinary map: a "Reported here" marker (the Community screen's gold ring-
// and-dot disc, unlike a register pin) tied to the tree's own pin by a thin dashed line. The official pin is drawn by
// the pin pass as always and never moves or hides; this only adds to it. The list is the precomputed
// communityMovedReports() (rebuilt when the overlay is applied, not here), so a frame allocates nothing per tree. A
// tree the walker could verify at that spot (communityTreeKind "moved") also wears the gold ring the high-value pins do.
const MOVED_DASH_EMPTY = [];
const MOVED_MAP_LABEL = COMMUNITY_MOVED_COPY.reportedHere;
let _movedDash = null;
let _movedDashDpr = 0;
// A confirmed move draws the tree's own pin at the new spot; this only names it, once the map is zoomed in enough for
// the move to show (or the tree is the open one).
function drawConfirmedMoveLabels(ctx, toScreen, dpr) {
  if (typeof communityConfirmedMoves === "undefined" || !communityConfirmedMoves.length || communityScreenOpen()) return;
  const open = state.selected && state.selected.item;
  // Only beside the tree's own pin: the open tree's, or with none open, a pin that is not in a group.
  const lone = state.selected && MARKER_TYPES.includes(state.selected.type) ? [] : (_lastMarkerBuild || []);
  for (let i = 0; i < communityConfirmedMoves.length; i += 1) {
    const move = communityConfirmedMoves[i];
    const a = toScreen(move.listedPoint);
    const b = toScreen(move.point);
    if (!a || !b || !Number.isFinite(b.x) || !Number.isFinite(b.y)) continue;
    if (move.tree !== open && !(Math.hypot(a.x - b.x, a.y - b.y) >= 34 * dpr
      && lone.some((marker) => marker.items.length === 1 && marker.items[0] === move.tree))) continue;
    if (b.x < 0 || b.y < 0 || b.x > state.canvasLogicalWidth || b.y > state.canvasLogicalHeight) continue;
    ctx.save();
    drawMovedLabel(ctx, move.label, b.x, b.y + 12 * dpr, dpr, "center");
    ctx.restore();
  }
}

function drawMovedLabel(ctx, text, x, y, dpr, align) {
  ctx.font = `700 ${Math.round(11 * dpr)}px system-ui, -apple-system, "Segoe UI", sans-serif`;
  ctx.textAlign = align;
  ctx.textBaseline = "middle";
  ctx.lineJoin = "round";
  ctx.lineWidth = 3 * dpr;
  ctx.strokeStyle = MP.movedLabelHalo;
  ctx.strokeText(text, x, y);
  ctx.fillStyle = MP.movedLabelInk;
  ctx.fillText(text, x, y);
}

function drawMovedReports(ctx, toScreen) {
  if (typeof communityMovedReports !== "function") return;
  // The cheap answers first: an empty list (almost always) and the Community screen end the pass before anything is
  // read; the gate is a memo kept with the high-value answers, never a storage read in the draw path.
  const list = communityMovedReports();
  if (!toScreen) toScreen = worldToScreen;
  drawConfirmedMoveLabels(ctx, toScreen, pixelRatio());
  if (!list.length || communityScreenOpen() || !communityEnabledMemo()) return;
  const dpr = pixelRatio();
  if (_movedDashDpr !== dpr) {
    _movedDash = [5 * dpr, 4 * dpr];
    _movedDashDpr = dpr;
  }
  const w = state.canvasLogicalWidth;
  const h = state.canvasLogicalHeight;
  const margin = 40 * dpr;
  for (let i = 0; i < list.length; i += 1) {
    const moved = list[i];
    const a = toScreen(moved.listedPoint);
    const b = toScreen(moved.point);
    if (!a || !b || !Number.isFinite(a.x) || !Number.isFinite(a.y) || !Number.isFinite(b.x) || !Number.isFinite(b.y)) continue;
    if ((a.x < -margin && b.x < -margin) || (a.y < -margin && b.y < -margin) || (a.x > w + margin && b.x > w + margin) || (a.y > h + margin && b.y > h + margin)) continue;
    ctx.save();
    ctx.lineCap = "round";
    ctx.setLineDash(_movedDash);
    ctx.lineWidth = 1.5 * dpr;
    ctx.strokeStyle = MP.movedLine;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
    ctx.setLineDash(MOVED_DASH_EMPTY);
    if (moved.tree && communityTreeKind(moved.tree) === "moved") {
      ctx.beginPath();
      ctx.arc(b.x, b.y, 17 * dpr, 0, Math.PI * 2);
      ctx.lineWidth = 2.5 * dpr;
      ctx.strokeStyle = MP.highValueRim;
      ctx.stroke();
    }
    drawCommunityDisc(ctx, "moved", b.x, b.y, 10.5 * dpr, true);
    // Words beside the disc once the map is zoomed in enough for the dashed line to be clearly longer than the disc
    // (so the label never crowds a distant overview).
    if (Math.hypot(a.x - b.x, a.y - b.y) >= 34 * dpr) {
      drawMovedLabel(ctx, MOVED_MAP_LABEL, b.x + 15 * dpr, b.y, dpr, "left");
    }
    ctx.restore();
  }
}

// While the first-location veteran tree notice is open, the tree it names is picked out on the map:
// a gold disc with a dark-gold ring (colour and shape, so it never relies on hue alone) that
// breathes gently. treeAdventureHighlight() (js/adventure.js) says which tree, and its phase
// (0..1) drives the pulse; with reduced motion the phase stays at 0, a static highlight.
//
// The disc is anchored to the pointer tip of the pin that holds the tree (its own pin, or the
// cluster pin when the tree is grouped), so it never floats away from the pin it marks. It is drawn
// before the pins where the overlay paints them, so the pin card covers it; a tree with no painted
// pin keeps its own ground point.
function adventureHighlightMarker(markers, item, tilted) {
  // No pin is painted while the shared pin fade is out or the selection hides them.
  if (!Array.isArray(markers) || pinsHiddenBySelection(tilted) || framePinFade() < PIN_ALPHA_VISIBLE_MIN) return null;
  const dpr = pixelRatio();
  for (const marker of markers) {
    if (!marker.items || !marker.items.includes(item)) continue;
    const near = isNearCanvas(marker.screenPt, marker.items.length > 1 ? 84 * dpr : MAP_PNG_ICON_SIZE * dpr * mapEmojiScale() * MAP_ICON_SCALE_UNSELECTED * 2);
    return near ? marker : null;
  }
  return null;
}

// Returns the marker the disc is anchored to (null when it is at the tree's own point), so the
// caller can put that pin back over the disc where the pins are on a different canvas.
function drawAdventureHighlight(ctx, toScreen, markers, tilted = false) {
  if (typeof treeAdventureHighlight !== "function") return null;
  const highlight = treeAdventureHighlight();
  if (!highlight || !highlight.item || !highlight.item.point) return null;
  if (!toScreen) toScreen = worldToScreen;
  const marker = adventureHighlightMarker(markers, highlight.item, tilted);
  // The disc follows the pin's own screen point (the projection the pin is painted with, on either
  // canvas), so the two can never drift apart; with no pin it marks the tree's own point.
  const p = marker ? marker.screenPt : toScreen(highlight.item.point);
  if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) return null;
  const dpr = pixelRatio();
  const w = state.canvasLogicalWidth;
  const h = state.canvasLogicalHeight;
  if (p.x < -40 * dpr || p.y < -40 * dpr || p.x > w + 40 * dpr || p.y > h + 40 * dpr) return null;
  const pulse = 0.5 - 0.5 * Math.cos(highlight.phase * Math.PI * 2);
  // In tilt the disc lies on the ground like the pins and the "You" dot: scaled by the same
  // tilt pin scale (so it collapses with the pins behind the horizon) and squashed vertically by
  // the tilt, so it reads as a circle on the tilted ground rather than a sticker facing the screen.
  let discScale = 1;
  let foreshorten = 1;
  if (tilted) {
    const scale = typeof tiltPinScale === "function"
      ? tiltPinScale((marker && marker.worldPt) || highlight.item.point)
      : 1;
    discScale = Number.isFinite(scale) && scale > 0 ? Math.min(scale, 5) : 1;
    const cam = typeof tiltProjection === "function" ? tiltProjection() : null;
    if (cam && Number.isFinite(cam.cos) && cam.cos > 0) foreshorten = cam.cos;
  }
  ctx.save();
  let cx = p.x;
  let cy = p.y;
  if (foreshorten !== 1) {
    ctx.translate(p.x, p.y);
    ctx.scale(1, foreshorten);
    cx = 0;
    cy = 0;
  }
  const r = (v) => v * dpr * discScale;
  ctx.beginPath();
  ctx.arc(cx, cy, r(17 + 4 * pulse), 0, Math.PI * 2);
  ctx.fillStyle = highlight.halo;
  ctx.globalAlpha = 0.55 - 0.25 * pulse;
  ctx.fill();
  ctx.globalAlpha = 1;
  ctx.beginPath();
  ctx.arc(cx, cy, r(10 + 1.5 * pulse), 0, Math.PI * 2);
  ctx.fillStyle = highlight.fill;
  ctx.fill();
  ctx.lineWidth = 2.5 * dpr * discScale;
  ctx.strokeStyle = highlight.ring;
  ctx.stroke();
  ctx.lineWidth = 1.5 * dpr * discScale;
  ctx.strokeStyle = "#fff";
  ctx.beginPath();
  ctx.arc(cx, cy, r(12.5 + 1.5 * pulse), 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
  return marker;
}

// Marks state.nearbyAnchor (the Nearby view's browse point, set by tapping open ground -- see
// nearbyOrigin/focusNearbyOnMapPoint) distinctly from the real "You" dot drawn just above, so
// it's clear the radius/list have pivoted away from the user's actual GPS position without
// moving it.
// The open walk's route and numbered stops (js/walk-screen.js openWalk): a blue line with a white edge, then a gold disc per stop, a tick
// once reached, the stop being looked at drawn larger. The world points are worked out once per walk.
const _walkWorldPoints = new WeakMap();
function walkWorldPoints(walk) {
  let cached = _walkWorldPoints.get(walk);
  if (!cached) {
    cached = {
      route: walkRoutePoints(walk).map(([lon, lat]) => projectLonLat(lon, lat)),
      // The drawn runs of the route (walkRoutePieces): a leg with no walkable route is a gap between runs, never a line.
      pieces: walkRoutePieces(walk).map((piece) => piece.map(([lon, lat]) => projectLonLat(lon, lat))),
      stops: walk.stops.map((stop) => projectLonLat(stop.lon, stop.lat)),
    };
    _walkWorldPoints.set(walk, cached);
  }
  return cached;
}

// The Walks filter on the map: each walk's walking line (its route polyline), thin and themed, drawn only while the Walks chip is
// on and the overview is showing (no walk or place open, no other screen over the map; the walks of the town on screen, else every
// walk). A tap on a line opens that walk (walkStartAtScreenPoint, js/inspector.js), but a pin or group under the finger wins.
// Start-point-only walks have no route and stay off the map.
const WALK_LINE_TAP_REACH = 14;
function walkMapLines() {
  if (typeof loadedWalks !== "function" || typeof walksListActive !== "function" || !walksListActive()) return [];
  if (state.selected && state.selected.type === "walk") return [];
  // Lines belong to the walks list only (/walks and a town's Walks tab), the walks that list shows: not Nearby, and on a place,
  // Settings, Search, Community or Report they stay off the map too.
  if (typeof walksPageShowing !== "function" || !walksPageShowing()) return [];
  if (state.townChoosing || (typeof isOverviewScreenActive === "function" && !isOverviewScreenActive())) return [];
  const walks = loadedWalks();
  if (!walks) return [];
  const frame = typeof townFrameScope === "function" ? townFrameScope() : null;
  return walks
    .filter((walk) => !isStartOnlyWalk(walk) && walkRoutePieces(walk).length)
    .filter((walk) => !frame || walk.town === frame.town.slug || (walk.towns || []).includes(frame.town.slug))
    .map((walk) => ({ walk, route: walkWorldPoints(walk).route, pieces: walkWorldPoints(walk).pieces, colour: walkLineColour(walk) }));
}

// The walk's own route colour for the current theme (see walkColourFor, js/walks.js).
function walkLineColour(walk) {
  const colour = typeof walkColourFor === "function" ? walkColourFor(walk) : null;
  if (!colour) return MP.walkLine;
  return MP === MAP_PALETTE_DARK ? colour.dark : colour.light;
}

// A route as runs of screen points, split wherever a point cannot be drawn: off the map (not finite), or on a tilted map past the
// horizon's distance fade (its projected scale has fallen below TILT_FAR_FADE_RATIO and the ground there is already erased), so
// a long route never draws a line out over the sky nor takes a tap there.
// `pieces` is a list of runs (walkWorldPoints().pieces); a gap between runs is never joined.
function walkScreenRuns(pieces, toScreen) {
  const horizonY = typeof tiltHorizonCanvasY === "function" ? tiltHorizonCanvasY() : null;
  const farRatio = typeof TILT_FAR_FADE_RATIO === "number" ? TILT_FAR_FADE_RATIO : 0;
  const runs = [];
  for (const piece of pieces) {
    let run = [];
    for (const world of piece) {
      const point = toScreen(world);
      const drawable = Number.isFinite(point.x) && Number.isFinite(point.y)
        && !(Number.isFinite(point.scale) && point.scale < farRatio)
        && !(horizonY != null && point.y < horizonY);
      if (drawable) {
        run.push(point);
      } else if (run.length) {
        runs.push(run);
        run = [];
      }
    }
    if (run.length) runs.push(run);
  }
  return runs.filter((points) => points.length >= 2);
}

// Traces a route as one path made of its drawable runs (see walkScreenRuns), so it breaks where the projection cannot place a point.
function traceScreenRoute(ctx, pieces, toScreen) {
  traceRuns(ctx, walkScreenRuns(pieces, toScreen));
}
function traceRuns(ctx, runs) {
  ctx.beginPath();
  for (const points of runs) points.forEach((point, index) => { if (index) ctx.lineTo(point.x, point.y); else ctx.moveTo(point.x, point.y); });
}

// The walk the pointer is on (mouse hover) or the finger is long-pressing on the walks map, or null: the other walks fade so it stands out.
let walkFocusId = null;
const WALK_FADED_ALPHA = 0.18;
function setWalkFocus(id) {
  const next = id || null;
  if (next === walkFocusId) return;
  walkFocusId = next;
  if (typeof requestDraw === "function") requestDraw();
}

// ?debugframe=1: outlines the visible map the camera frames into (magenta, the rect a fit aims at) and the town box or the forest-wide
// extent being framed (cyan), with their numbers, so a screenshot of a wrong-looking frame says what the camera thought.
const DEBUG_FRAME = typeof location !== "undefined" && /[?&]debugframe=1\b/.test(location.search);
function drawDebugFrame(ctx) {
  const dpr = pixelRatio();
  const rect = typeof bestVisibleCanvasRect === "function" ? bestVisibleCanvasRect({ assumeInspectorOpen: true }) : null;
  const scope = typeof townFrameScope === "function" ? townFrameScope() : null;
  ctx.save();
  ctx.lineWidth = 2 * dpr;
  ctx.font = `${11 * dpr}px monospace`;
  if (rect) {
    ctx.strokeStyle = "#d0198f";
    ctx.strokeRect(rect.x, rect.y, rect.width, rect.height);
    ctx.fillStyle = "#d0198f";
    ctx.fillText(`rect ${Math.round(rect.x)},${Math.round(rect.y)} ${Math.round(rect.width)}x${Math.round(rect.height)} dpr ${dpr} scale ${Math.round(state.viewport.scale)}`, rect.x + 4 * dpr, rect.y + 14 * dpr);
  }
  if (scope && scope.town && scope.town.bounds) {
    const [west, south, east, north] = scope.town.bounds;
    const a = worldToScreen(projectLonLat(west, north));
    const b = worldToScreen(projectLonLat(east, south));
    ctx.strokeStyle = "#0891b2";
    ctx.strokeRect(a.x, a.y, b.x - a.x, b.y - a.y);
    ctx.fillStyle = "#0891b2";
    ctx.fillText(`${scope.town.slug} ${Math.round(a.x)},${Math.round(a.y)} to ${Math.round(b.x)},${Math.round(b.y)}`, Math.max(4, a.x) + 4 * dpr, Math.max(28 * dpr, a.y + 14 * dpr));
  }
  ctx.restore();
}

function drawWalkStarts(ctx, toScreen) {
  let lines = walkMapLines();
  if (!lines.length) return;
  // The focused walk is drawn last (on top) at full strength; with no focused line on the map nothing fades.
  const focused = walkFocusId && lines.some(({ walk }) => walk.id === walkFocusId) ? walkFocusId : null;
  if (focused) lines = lines.filter(({ walk }) => walk.id !== focused).concat(lines.filter(({ walk }) => walk.id === focused));
  const dpr = pixelRatio();
  ctx.save();
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  const projected = new Map();
  for (const { walk, pieces, colour } of lines) {
    const runs = walkScreenRuns(pieces, toScreen);
    if (!runs.length) continue;
    projected.set(walk.id, runs);
    const fade = focused && walk.id !== focused ? WALK_FADED_ALPHA : 1;
    const trace = () => traceRuns(ctx, runs);
    trace();
    ctx.strokeStyle = MP.walkLineCasing;
    ctx.globalAlpha = 0.7 * fade;
    ctx.lineWidth = 3.5 * dpr;
    ctx.stroke();
    trace();
    ctx.strokeStyle = colour;
    ctx.globalAlpha = 0.95 * fade;
    ctx.lineWidth = 2 * dpr;
    ctx.stroke();
  }
  if (typeof walksPageSurvey === "function" && walksPageSurvey()) drawWalkExitCues(ctx, lines, projected, focused, dpr);
  ctx.restore();
}

// The all-walks page frames the forest, so a route that carries on past the map edge is left running off it; this marks each place
// one does with a small arrowhead in the route's colour, set just inside the visible map and pointing the way the route goes. Only
// where a drawn line really crosses out of the visible map (not for a route wholly inside), one per spot, a few at most.
const WALK_EXIT_CUE_LIMIT = 20;
function drawWalkExitCues(ctx, lines, projected, focused, dpr) {
  const rect = typeof bestVisibleCanvasRect === "function" ? bestVisibleCanvasRect() : null;
  if (!rect || !(rect.width > 0 && rect.height > 0)) return;
  const inset = 6 * dpr;
  const x0 = rect.x + inset, y0 = rect.y + inset, x1 = rect.x + rect.width - inset, y1 = rect.y + rect.height - inset;
  const inside = (p) => p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1;
  const size = 5 * dpr;
  const grid = 16 * dpr;
  const taken = new Set();
  let count = 0;
  // The focused walk is drawn last in `lines`; its cues are placed first so the limit never leaves it without one.
  const ordered = focused ? lines.filter(({ walk }) => walk.id === focused).concat(lines.filter(({ walk }) => walk.id !== focused)) : lines;
  for (const { walk, colour } of ordered) {
    if (count >= WALK_EXIT_CUE_LIMIT) return;
    const fade = focused && walk.id !== focused ? WALK_FADED_ALPHA : 1;
    for (const run of projected.get(walk.id) || []) {
      for (let i = 1; i < run.length && count < WALK_EXIT_CUE_LIMIT; i += 1) {
        const a = run[i - 1];
        const b = run[i];
        if (!inside(a) || inside(b)) continue;
        // Where the segment leaves the inset rectangle (the smallest parameter that reaches an edge).
        const dx = b.x - a.x, dy = b.y - a.y;
        let t = 1;
        if (dx > 0) t = Math.min(t, (x1 - a.x) / dx); else if (dx < 0) t = Math.min(t, (x0 - a.x) / dx);
        if (dy > 0) t = Math.min(t, (y1 - a.y) / dy); else if (dy < 0) t = Math.min(t, (y0 - a.y) / dy);
        const length = Math.hypot(dx, dy);
        if (!(length > 0) || !(t >= 0)) continue;
        const key = `${Math.round((a.x + dx * t) / grid)},${Math.round((a.y + dy * t) / grid)}`;
        if (taken.has(key)) continue;
        taken.add(key);
        count += 1;
        const px = a.x + dx * t, py = a.y + dy * t;
        // The heading is the route's drift over its last stretch before the edge, so a jagged final segment does not point it askew.
        let back = run[i - 1];
        for (let j = i - 1; j >= 0; j -= 1) {
          back = run[j];
          if (Math.hypot(px - back.x, py - back.y) >= 30 * dpr) break;
        }
        const drift = Math.hypot(px - back.x, py - back.y);
        const ux = drift > 0 ? (px - back.x) / drift : dx / length, uy = drift > 0 ? (py - back.y) / drift : dy / length;
        // A small arrowhead on the line, its tip at the map edge.
        const arrow = () => {
          ctx.beginPath();
          ctx.moveTo(px, py);
          ctx.lineTo(px - ux * size * 1.6 - uy * size, py - uy * size * 1.6 + ux * size);
          ctx.lineTo(px - ux * size * 1.6 + uy * size, py - uy * size * 1.6 - ux * size);
          ctx.closePath();
        };
        arrow();
        ctx.strokeStyle = MP.walkLineCasing;
        ctx.lineJoin = "round";
        ctx.globalAlpha = 0.7 * fade;
        ctx.lineWidth = 3 * dpr;
        ctx.stroke();
        ctx.fillStyle = colour;
        ctx.globalAlpha = 0.95 * fade;
        ctx.fill();
      }
    }
  }
}

// The walk whose line is under a tap (canvas pixels), or null. Measured on the projection the line is drawn with (flat, rotated
// or tilted), like the pins' hit test.
function walkStartAtScreenPoint(screen) {
  const reach = WALK_LINE_TAP_REACH * pixelRatio();
  const tilted = typeof tiltActive === "function" && tiltActive();
  const toScreen = tilted && typeof worldToScreenForOverlayTilted === "function" ? worldToScreenForOverlayTilted
    : typeof nearbyHeadingUpActive === "function" && nearbyHeadingUpActive() && typeof worldToScreenForOverlay === "function" ? worldToScreenForOverlay
      : worldToScreen;
  let best = null;
  for (const { walk, pieces } of walkMapLines()) {
    for (const points of walkScreenRuns(pieces, toScreen)) {
      for (let i = 1; i < points.length; i += 1) {
        const a = points[i - 1];
        const b = points[i];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const lengthSquared = dx * dx + dy * dy;
        const t = lengthSquared ? Math.max(0, Math.min(1, ((screen.x - a.x) * dx + (screen.y - a.y) * dy) / lengthSquared)) : 0;
        const distance = Math.hypot(a.x + t * dx - screen.x, a.y + t * dy - screen.y);
        if (distance <= reach && (!best || distance < best.distance)) best = { walk, distance };
      }
    }
  }
  return best ? best.walk : null;
}

// Set while a chosen stop's pin pulses: the frame loop asks for another draw so the pulse keeps going.
let walkPulseWanted = false;
function walkPulseTick() {
  if (!walkPulseWanted) return;
  walkPulseWanted = false;
  requestAnimationFrame(() => { if (typeof requestDraw === "function") requestDraw(); });
}

/** The stop pin of the open walk under a screen point (pins stand on the stop, their heads above it), or -1. */
function walkStopAtScreenPoint(screen) {
  const sel = state.selected && state.selected.type === "walk" ? state.selected : null;
  const walk = sel && typeof loadedWalkById === "function" ? loadedWalkById(sel.walkId) : null;
  if (!walk) return -1;
  const dpr = pixelRatio();
  const { stops } = walkWorldPoints(walk);
  let best = -1;
  let bestDistance = 24 * dpr;
  stops.forEach((world, index) => {
    const point = worldToScreen(world);
    if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return;
    const d = Math.min(Math.hypot(screen.x - point.x, screen.y - point.y), Math.hypot(screen.x - point.x, screen.y - (point.y - 18 * dpr)));
    if (d < bestDistance) { bestDistance = d; best = index; }
  });
  return best;
}

/** The numbered pin of the open curated walk's merged journey under a screen point (a stop or a tree), as its journey item, or null. */
function walkJourneyPinAtScreenPoint(screen) {
  const sel = state.selected && state.selected.type === "walk" ? state.selected : null;
  const walk = sel && typeof loadedWalkById === "function" ? loadedWalkById(sel.walkId) : null;
  const journey = walk ? curatedWalkJourneyPins(walk) : null;
  if (!journey) return null;
  const dpr = pixelRatio();
  let best = null;
  let bestDistance = 24 * dpr;
  journey.items.forEach((item, index) => {
    const point = worldToScreen(journey.points[index]);
    if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return;
    const d = Math.min(Math.hypot(screen.x - point.x, screen.y - point.y), Math.hypot(screen.x - point.x, screen.y - (point.y - 18 * dpr)));
    if (d < bestDistance) { bestDistance = d; best = item; }
  });
  return best;
}

// One pin whose tip sits on `point`: gold while to do, green once done, with an optional label in its head.
function drawWalkPin(ctx, point, radius, done, dpr, fontPx, label) {
  const cy = point.y - radius * 1.55;
  ctx.beginPath();
  ctx.moveTo(point.x, point.y);
  ctx.bezierCurveTo(point.x - radius * 0.5, cy + radius * 0.9, point.x - radius, cy + radius * 0.5, point.x - radius, cy);
  ctx.arc(point.x, cy, radius, Math.PI, 0);
  ctx.bezierCurveTo(point.x + radius, cy + radius * 0.5, point.x + radius * 0.5, cy + radius * 0.9, point.x, point.y);
  ctx.closePath();
  ctx.fillStyle = done ? MP.walkStopDone : MP.walkStopTodo;
  ctx.fill();
  ctx.lineWidth = 2 * dpr;
  ctx.strokeStyle = MP.walkStopRim;
  ctx.stroke();
  if (!label) return;
  ctx.font = `800 ${fontPx}px system-ui`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = MP.walkStopInk;
  ctx.fillText(label, point.x, cy + 0.5 * dpr);
}

// A curated walk's journey (its stops and tree checkpoints as one numbered list: walkJourneyItems) with each item's projected point, kept
// until the walk or the loaded data changes (drawn every frame). Null until the walk has checkpoint data to merge.
let curatedJourneyMemo = { walkId: null, data: null, items: null, points: null };
function curatedWalkJourneyPins(walk) {
  if (walk.routeKind || typeof walkCheckpointsData === "undefined" || !walkCheckpointsData) return null;
  if (curatedJourneyMemo.walkId !== walk.id || curatedJourneyMemo.data !== walkCheckpointsData) {
    const items = walkJourneyOf(walk, checkpointsFor(walk.id, walkCheckpointsData)) || [];
    curatedJourneyMemo = {
      walkId: walk.id, data: walkCheckpointsData, items,
      points: items.map((item) => (item.kind === "stop" ? projectLonLat(walk.stops[item.stopIndex].lon, walk.stops[item.stopIndex].lat) : projectLonLat(item.cp.lon, item.cp.lat))),
    };
  }
  return curatedJourneyMemo.items.length ? curatedJourneyMemo : null;
}

function drawWalkRoute(ctx, toScreen) {
  const screen = state.selected && state.selected.type === "walk" ? state.selected : null;
  const walk = screen && typeof loadedWalkById === "function" ? loadedWalkById(screen.walkId) : null;
  if (!walk) return;
  const dpr = pixelRatio();
  const { pieces, stops } = walkWorldPoints(walk);
  // A trail walk's markers are its checkpoints (data/walk-checkpoints.json), numbered in walking order and ticked when reached.
  const trailCheckpoints = walk.routeKind && typeof walkCheckpointsData !== "undefined" && walkCheckpointsData
    ? checkpointsFor(walk.id, walkCheckpointsData) : null;
  // A curated walk with tree checkpoints draws one numbered pin per item of its journey (stops and trees alike, same style); until that data
  // loads, or without checkpoints, its own stops.
  const journey = curatedWalkJourneyPins(walk);
  const storeReached = trailCheckpoints || journey ? readWalkCheckpoints()[walk.id] || [] : [];
  const stopsReached = trailCheckpoints ? [] : progressFor(walk.id, walk.stops.length).reached;
  let pins;
  if (trailCheckpoints) {
    pins = trailCheckpoints.map((cp, index) => ({ world: projectLonLat(cp.lon, cp.lat), done: storeReached.includes(checkpointId(cp)), chosen: index + 1 === walkHighlightedCheckpoint, number: index + 1 }));
  } else if (journey) {
    pins = journey.items.map((item, index) => (item.kind === "stop"
      ? { world: journey.points[index], done: stopsReached.includes(item.stopIndex), chosen: item.stopIndex === screen.stopIndex, number: item.number }
      : { world: journey.points[index], done: storeReached.includes(checkpointId(item.cp)), chosen: !Number.isInteger(screen.stopIndex) && item.cp.order === walkHighlightedCheckpoint, number: item.number }));
  } else {
    pins = stops.map((world, index) => ({ world, done: stopsReached.includes(index), chosen: index === screen.stopIndex, number: index + 1 }));
  }
  ctx.save();
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  const line = () => traceScreenRoute(ctx, pieces, toScreen);
  line();
  ctx.strokeStyle = MP.walkLineCasing;
  ctx.lineWidth = 4.5 * dpr;
  ctx.stroke();
  line();
  ctx.strokeStyle = walkLineColour(walk);
  ctx.lineWidth = 2.5 * dpr;
  ctx.stroke();
  // A virtual marker per stop: a pin whose tip sits on the stop, gold with its number while to do, green with a tick once
  // reached, the one being looked at drawn larger. Drawn last so the route never covers one.
  pins.forEach(({ world, done, chosen, number }) => {
    const point = toScreen(world);
    if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return;
    // The chosen stop is bigger and pulses (a steady, larger pin with reduced motion).
    const pulse = chosen && !(typeof prefersReducedMotion === "function" && prefersReducedMotion()) ? 0.5 + 0.5 * Math.sin(performance.now() / 260) : 0;
    const radius = (chosen ? 17 + 2 * pulse : 11) * dpr;
    if (chosen) {
      ctx.beginPath();
      ctx.arc(point.x, point.y, (10 + 14 * pulse) * dpr, 0, Math.PI * 2);
      ctx.globalAlpha = 0.45 * (1 - pulse);
      ctx.fillStyle = MP.walkStopTodo;
      ctx.fill();
      ctx.globalAlpha = 1;
      if (!(typeof prefersReducedMotion === "function" && prefersReducedMotion())) walkPulseWanted = true;
    }
    drawWalkPin(ctx, point, radius, done, dpr, (chosen ? 16 : 12) * dpr, done ? "✓" : String(number));
  });
  ctx.restore();
  walkPulseTick();
}

function drawNearbyAnchorMarker(ctx, toScreen) {
  if (!state.nearbyAnchor || hasRealSelection()) return;
  if (!toScreen) toScreen = worldToScreen;
  // Rides the slide with the circle it sits at the centre of, rather than jumping to the new
  // anchor a frame before the circle gets there.
  const point = toScreen(nearbyRenderOriginPoint() || state.nearbyAnchor.point);
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return;
  const dpr = pixelRatio();
  ctx.save();
  ctx.beginPath();
  ctx.arc(point.x, point.y, 6 * dpr, 0, Math.PI * 2);
  ctx.strokeStyle = MP.anchor;
  ctx.lineWidth = 2 * dpr;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(point.x, point.y, 3 * dpr, 0, Math.PI * 2);
  ctx.fillStyle = MP.anchor;
  ctx.fill();
  ctx.strokeStyle = "#fff";
  ctx.lineWidth = 1.5 * dpr;
  ctx.stroke();
  ctx.restore();
}

// Flat-mode footprint/roof colour. 3D building extrusion (walls in tilt mode) was
// removed entirely for performance (see project notes) -- this constant remains
// because the always-on flat 2D footprint layer below still uses it.
// Building footprints never set an outline of their own, so for as long as the map has had them
// they were stroked with whatever style the last environment feature left on the context -- a
// garden's, since gardens come last in local-environment.geojson. That is the look every screenshot
// baseline records. Culling off-screen features changes which feature draws last, so the outline
// is now stated rather than inherited.
const BUILDING_OUTLINE_WIDTH = 1.2;

function drawCowPastures(ctx) {
  if (!state.cowPastures.length) return;
  const dpr = pixelRatio();
  ctx.save();
  ctx.fillStyle = MP.pastureFill;
  ctx.strokeStyle = MP.pastureStroke;
  ctx.lineWidth = 1.3 * dpr;

  for (const pasture of state.cowPastures) {
    const polygons = pasture.geometry.type === "Polygon"
      ? [pasture.geometry.coordinates]
      : pasture.geometry.coordinates;
    for (const polygon of polygons) {
      ctx.beginPath();
      for (const ring of polygon) {
        ring.forEach(([longitude, latitude], index) => {
          const point = worldToScreen(projectLonLat(longitude, latitude));
          if (index === 0) ctx.moveTo(point.x, point.y);
          else ctx.lineTo(point.x, point.y);
        });
      }
      ctx.fill("evenodd");
      ctx.stroke();
    }
  }

  ctx.restore();
}

// The border of the town a town category page is scoped to (towns.json ring, js/towns.js), drawn as a line over the
// land and under the pins while that scope is in force. Follows the environment layers' pattern: the ring is projected
// to flat world coordinates once per town (a typed array, kept by the ring itself) and each frame only runs the
// camera transform over it, and not at all when the town is off screen.
const _townBorderWorld = new WeakMap();
function townBorderWorld(border) {
  let cached = _townBorderWorld.get(border);
  if (cached) return cached;
  const flat = new Float64Array(border.length * 2);
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (let i = 0; i < border.length; i += 1) {
    const point = projectLonLat(Number(border[i][0]), Number(border[i][1]));
    flat[i * 2] = point.x;
    flat[i * 2 + 1] = point.y;
    if (point.x < minX) minX = point.x;
    if (point.x > maxX) maxX = point.x;
    if (point.y < minY) minY = point.y;
    if (point.y > maxY) maxY = point.y;
  }
  cached = { flat, count: border.length, minX, maxX, minY, maxY };
  _townBorderWorld.set(border, cached);
  return cached;
}

// While a town is being chosen every town's area is drawn and named (an approximate boundary dashed), the current one bolder.
// Each name sits on a rounded chip (theme surface colour) at the middle of the town's area, with its signpost beside it. The chip is
// clamped inside the visible map, so a town at the edge keeps a readable label that hangs off its area rather than off the screen.
// The signpost beside each town's name on the towns map, in CSS px (about 1.7x what it was, so the towns are the map's subject).
const TOWN_MARKER_ICON_CSS_PX = 52;
// The heading face (Roboto Slab via --panel-heading-font), so the map's names match the page titles and the places list. A canvas can't
// use a CSS variable, so the token is read once; the literal is the same stack for when it can't be read.
const TOWN_NAME_FONT_FALLBACK = '"Roboto Slab", "Roboto Slab Fallback", Georgia, "Times New Roman", serif';
const TOWN_NAME_FONT_STACK = (() => {
  try {
    const value = typeof document !== "undefined" && getComputedStyle(document.documentElement).getPropertyValue("--panel-heading-font").trim();
    return value || TOWN_NAME_FONT_FALLBACK;
  } catch (error) { return TOWN_NAME_FONT_FALLBACK; }
})();
const _townNameWidths = new Map();
function townNameWidth(ctx, name) {
  const key = `${ctx.font}|${ctx.letterSpacing}|${name}`;
  let width = _townNameWidths.get(key);
  if (width === undefined) { width = ctx.measureText(name).width; _townNameWidths.set(key, width); }
  return width;
}
// The middle of a town's area in world coordinates (the polygon's centroid, or its centre point when the centroid falls outside a
// concave outline), found once per ring.
function townLabelAnchorWorld(town, ring) {
  if (ring.anchor) return ring.anchor;
  const { flat, count } = ring;
  let area = 0, cx = 0, cy = 0;
  for (let i = 0; i < count; i += 1) {
    const j = (i + 1) % count;
    const x0 = flat[i * 2], y0 = flat[i * 2 + 1], x1 = flat[j * 2], y1 = flat[j * 2 + 1];
    const cross = x0 * y1 - x1 * y0;
    area += cross; cx += (x0 + x1) * cross; cy += (y0 + y1) * cross;
  }
  let anchor = projectLonLat(town.centre.lon, town.centre.lat);
  if (Math.abs(area) > 1e-12) {
    const candidate = { x: cx / (3 * area), y: cy / (3 * area) };
    let inside = false;
    for (let i = 0, j = count - 1; i < count; j = i, i += 1) {
      const xi = flat[i * 2], yi = flat[i * 2 + 1], xj = flat[j * 2], yj = flat[j * 2 + 1];
      if ((yi > candidate.y) !== (yj > candidate.y) && candidate.x < ((xj - xi) * (candidate.y - yi)) / (yj - yi) + xi) inside = !inside;
    }
    if (inside) anchor = candidate;
  }
  ring.anchor = anchor;
  return anchor;
}
function drawTownChoiceAreas(ctx) {
  if (!state.townChoosing) return;
  const towns = loadedTowns();
  if (!towns) return;
  const dpr = pixelRatio();
  ctx.save();
  ctx.lineJoin = "round";
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.font = `700 ${17 * dpr}px ${TOWN_NAME_FONT_STACK}`;
  if ("letterSpacing" in ctx) ctx.letterSpacing = "0px";
  for (const town of towns) {
    if (!Array.isArray(town.border) || town.border.length < 2) continue;
    const ring = townBorderWorld(town.border);
    ctx.beginPath();
    for (let index = 0; index < ring.count; index += 1) {
      const point = environmentVertexToScreen(ring.flat, index);
      if (index === 0) ctx.moveTo(point.x, point.y);
      else ctx.lineTo(point.x, point.y);
    }
    ctx.closePath();
    const hovered = town.slug === state.townHover;
    ctx.fillStyle = hovered ? "rgba(226, 188, 84, 0.34)" : "rgba(226, 188, 84, 0.18)";
    ctx.fill();
    ctx.setLineDash(town.borderQuality === "approximate" ? [8 * dpr, 6 * dpr] : []);
    ctx.strokeStyle = MP.townBorderCasing;
    ctx.lineWidth = 3.5 * dpr;
    ctx.stroke();
    ctx.strokeStyle = MP.townBorder;
    ctx.lineWidth = (town.slug === state.townSlug || hovered ? 2.5 : 1.5) * dpr;
    ctx.stroke();
    ctx.setLineDash([]);
  }
  ctx.restore();
}
// The town names are drawn after the reader's dot and the map pins, so they sit above both (the "You" chip is kept clear by the layout).
function drawTownChoiceNames(ctx) {
  if (!state.townChoosing) {
    townLabelHitRects = null;
    if (typeof finishTownMapEntrance === "function") finishTownMapEntrance();
    return;
  }
  const towns = loadedTowns();
  if (!towns) { townLabelHitRects = null; return; }
  const dpr = pixelRatio();
  // Labels go in the part of the map the sheet and the top chrome leave open, so none is nudged under the sheet.
  const view = typeof bestVisibleCanvasRect === "function" ? bestVisibleCanvasRect({ assumeInspectorOpen: true })
    : typeof visibleCanvasRect === "function" ? visibleCanvasRect() : { x: 0, y: 0, width: ctx.canvas.width, height: ctx.canvas.height };
  const labels = towns.filter((town) => Array.isArray(town.border) && town.border.length >= 2);
  ctx.save();
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  drawTownChoiceLabels(ctx, labels, view, dpr);
  ctx.restore();
}

// Town labels on the places map: each town's name and painted badge are one object, a slim name pill with the badge breaking out of its
// left end (or its right end, mirrored, when that is where there is room). The tier scales the whole label and is fixed by the screen
// (`townLabelTierFor`: compact on a phone, chip wider), never by zoom or crowding. A town whose pill cannot fit shows its badge alone, never nothing.
const TOWN_BADGE_ASPECT = 2 / 3;
const TOWN_LABEL_TIERS = {
  chip: { pill: 31, font: 17, badge: 52, overlap: 16, gap: 8, end: 16, reach: 28, blur: 10 },
  compact: { pill: 24, font: 13, badge: 40, overlap: 12, gap: 8, end: 12, reach: 24, blur: 8 },
};
const TOWN_LABEL_PAD = 14; // css px of transparent room around a cached label for its shadow
function townBadgeSrc(town, tier, dpr) {
  return `./data/icons/town-${town.slug}-badge-${tier.badge * TOWN_BADGE_ASPECT * dpr > 96 ? 192 : 96}.png`;
}
function townLabelBoxes(ctx, items, tier, dpr) {
  ctx.font = `700 ${tier.font * dpr}px ${TOWN_NAME_FONT_STACK}`;
  // Sized as if the badge is there, so the layout never jumps when its image arrives.
  return items.map(({ town, x, y, size, current, hover }) => {
    const badgeWidth = tier.badge * TOWN_BADGE_ASPECT * dpr;
    const textWidth = townNameWidth(ctx, town.name);
    const width = badgeWidth + (tier.gap + tier.end) * dpr + textWidth;
    return { town, slug: town.slug, x, y, size, width, height: tier.badge * dpr, badgeWidth, textWidth, current, hover };
  });
}
function townLabelImage(town, tier, dpr) {
  const image = getMapImage(townBadgeSrc(town, tier, dpr));
  return image && image.complete && image.naturalWidth ? image : null;
}
// Draws one town's label into an offscreen canvas (cached) so a frame only blits it. Box-relative: the label's top-left is (PAD, PAD).
const _townLabelSprites = new Map();
// `part` draws the crest ("badge") or the name ("pill") alone, for the entrance; without it the two are one sprite.
function townLabelSprite(box, spot, tier, dpr, part = "") {
  const image = townLabelImage(box.town, tier, dpr);
  const hot = box.current || box.hover;
  const key = [box.slug, tier.badge, spot.named ? spot.side : "badge", dpr, part, MP.townLabelChip, MP.townBorder, MP.townLabelInk, MP.townLabelShadow, MP.townBadgeGlow, hot ? 1 : 0, townLabelFontEpoch, image ? 1 : 0, Math.round(box.width)].join("|");
  let sprite = _townLabelSprites.get(key);
  if (sprite) return sprite;
  if (_townLabelSprites.size > 120) _townLabelSprites.clear();
  const pad = TOWN_LABEL_PAD * dpr;
  const w = spot.named ? box.width : box.badgeWidth, h = box.height;
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(w + pad * 2);
  canvas.height = Math.ceil(h + pad * 2);
  const c = canvas.getContext("2d");
  c.lineJoin = "round";
  const right = spot.side !== "left";
  const badgeX = pad + (right || !spot.named ? 0 : w - box.badgeWidth);
  // A soft white-gold halo lifts the badge off the map in both themes. It is painted first, so the name pill covers it and the halo never
  // tints the pill's fill. It is baked into this cached sprite, so it costs nothing per frame.
  // Badges differ in shape, so each is fitted inside the badge's box, never stretched to it. Beside a name it sits against the box's name
  // side, so the gap to the name is the same for every town; on its own it is centred.
  let art = null;
  if (image && part !== "pill") {
    const fit = Math.min(box.badgeWidth / image.naturalWidth, h / image.naturalHeight);
    const drawW = image.naturalWidth * fit, drawH = image.naturalHeight * fit;
    const spare = box.badgeWidth - drawW;
    art = [badgeX + (!spot.named ? spare / 2 : right ? spare : 0), pad + (h - drawH) / 2, drawW, drawH];
    c.save();
    c.shadowColor = MP.townBadgeGlow;
    c.shadowBlur = 12 * dpr;
    c.drawImage(image, ...art);
    c.drawImage(image, ...art);
    c.restore();
  }
  if (spot.named && part !== "badge") {
    const pillH = tier.pill * dpr, overlap = tier.overlap * dpr;
    const pillY = pad + (h - pillH) / 2; // the pill's middle is the badge's middle
    const pillX = right ? pad + box.badgeWidth - overlap : pad;
    const pillW = w - box.badgeWidth + overlap;
    c.beginPath();
    c.roundRect(pillX, pillY, pillW, pillH, pillH / 2);
    c.save();
    c.shadowColor = MP.townLabelShadow;
    c.shadowBlur = tier.blur * dpr;
    c.shadowOffsetY = 2 * dpr;
    c.fillStyle = MP.townLabelChip;
    c.fill();
    c.restore();
    c.lineWidth = (hot ? 2 : 1) * dpr;
    c.strokeStyle = MP.townBorder;
    c.stroke();
    c.font = `700 ${tier.font * dpr}px ${TOWN_NAME_FONT_STACK}`;
    if ("letterSpacing" in c) c.letterSpacing = "0px";
    c.textAlign = "left";
    c.textBaseline = "alphabetic";
    c.fillStyle = MP.townLabelInk;
    // The drawn glyphs (not the font's line box) start a fixed gap from the badge, and are centred top to bottom in the pill.
    const ink = c.measureText(box.town.name);
    // Each ink metric falls back to the advance width / font-size approximation when a browser does not provide it, so the name always draws.
    const fontPx = tier.font * dpr;
    const inkLeft = Number.isFinite(ink.actualBoundingBoxLeft) ? ink.actualBoundingBoxLeft : 0;
    const inkRight = Number.isFinite(ink.actualBoundingBoxRight) ? ink.actualBoundingBoxRight : ink.width;
    const inkAscent = Number.isFinite(ink.actualBoundingBoxAscent) ? ink.actualBoundingBoxAscent : fontPx * 0.72;
    const inkDescent = Number.isFinite(ink.actualBoundingBoxDescent) ? ink.actualBoundingBoxDescent : 0;
    const textX = right ? pad + box.badgeWidth + tier.gap * dpr + inkLeft : pad + w - box.badgeWidth - tier.gap * dpr - inkRight;
    const textY = pillY + pillH / 2 + (inkAscent - inkDescent) / 2;
    c.fillText(box.town.name, textX, textY);
  }
  const badgeOnlyHot = hot && !spot.named;
  if (part === "pill") {
    // the crest is its own sprite
  } else if (image) {
    // A badge-only town that is current or hovered has no pill border to thicken, so its badge gets a gold glow instead (drawn twice to read).
    c.shadowColor = badgeOnlyHot ? MP.townBorder : MP.townLabelShadow;
    c.shadowBlur = (badgeOnlyHot ? 6 : 4) * dpr;
    c.shadowOffsetY = badgeOnlyHot ? 0 : 1 * dpr;
    if (badgeOnlyHot) c.drawImage(image, ...art);
    c.drawImage(image, ...art);
  } else if (badgeOnlyHot) {
    c.beginPath();
    c.roundRect(badgeX, pad, box.badgeWidth, h, box.badgeWidth / 2);
    c.lineWidth = 2 * dpr;
    c.strokeStyle = MP.townBorder;
    c.stroke();
  }
  sprite = canvas;
  _townLabelSprites.set(key, sprite);
  return sprite;
}
// The label choice for this frame. It only depends on the view and each town's anchor, area and current flag, so an unchanged frame reuses it.
// Towns whose anchor is off screen get no label (a clamped one would only stack against the edge and force a smaller tier); the town is not visible anyway.
// Bumped when web fonts finish loading, so widths measured with the fallback face are not reused (the label key includes it).
let townLabelFontEpoch = 0;
// Canvas text alone may not start the web font download, so ask for the heading face up front.
if (typeof document !== "undefined" && document.fonts && document.fonts.load) document.fonts.load('700 16px "Roboto Slab"').catch(() => {});
if (typeof document !== "undefined" && document.fonts && document.fonts.addEventListener) {
  document.fonts.addEventListener("loadingdone", () => {
    townLabelFontEpoch += 1;
    _townNameWidths.clear();
    if (typeof requestDraw === "function") requestDraw();
  });
}
function townLabelPlan(ctx, labels, view, dpr) {
  const items = labels.map((town) => {
    const anchor = worldToScreen(townLabelAnchorWorld(town, townBorderWorld(town.border)));
    const ring = townBorderWorld(town.border);
    return { town, x: Math.round(anchor.x), y: Math.round(anchor.y), size: Math.round((ring.maxX - ring.minX) * (ring.maxY - ring.minY)), current: town.slug === state.townSlug, hover: town.slug === state.townHover };
  }).filter((item) => townLabelAnchorInView(item, view));
  const userLayout = townUserLayout(ctx, dpr);
  const avoid = userLayout ? userLayout.rects : [];
  // The tier follows the screen class alone: the full map width in css px against the phone breakpoint.
  const fullView = typeof visibleCanvasRect === "function" ? visibleCanvasRect() : view;
  const tierName = townLabelTierFor(fullView.width / dpr);
  const key = [view.x, view.y, view.width, view.height, dpr, townLabelFontEpoch, tierName, avoid.map((r) => `${r.x},${r.y},${r.w},${r.h}`).join(";"), ...items.map((i) => `${i.town.slug}:${i.x}:${i.y}:${i.size}:${i.current ? 1 : 0}${i.hover ? 1 : 0}`)].join("|");
  return townLabelDecision(key, () => {
    const tier = TOWN_LABEL_TIERS[tierName];
    const boxes = townLabelBoxes(ctx, items, tier, dpr);
    const spots = placeTownBadgePills(boxes, view, { margin: 6 * dpr, gap: 3 * dpr, step: 4 * dpr, reach: tier.reach * dpr, avoid });
    const best = { tier, boxes, spots };
    best.boxes.sort((a, b) => (a.current || a.hover ? 1 : 0) - (b.current || b.hover ? 1 : 0));
    return best;
  });
}
// The label rects of the last drawn frame, bottom to top, { slug, x, y, w, h } in canvas device px (what canvasPoint returns), for
// taps and hover; null when no labels are drawn. Built once per plan, so a frame with an unchanged plan allocates nothing.
let townLabelHitRects = null;
function townLabelRectsFor(plan) {
  if (plan.hitRects) return plan.hitRects;
  plan.hitRects = plan.boxes.map((box) => {
    const spot = plan.spots[box.slug];
    return { slug: box.slug, x: spot.x, y: spot.y, w: spot.named ? box.width : box.badgeWidth, h: box.height };
  });
  return plan.hitRects;
}
function drawTownChoiceLabels(ctx, labels, view, dpr) {
  const plan = townLabelPlan(ctx, labels, view, dpr);
  const pad = TOWN_LABEL_PAD * dpr;
  townLabelHitRects = townLabelRectsFor(plan);
  // Taps use the resting rects above, so the entrance never moves or delays a target.
  let t = null;
  if (typeof townMapEntranceProgress === "function") {
    const artReady = plan.boxes.map((box) => townLabelImage(box.town, plan.tier, dpr)).every(Boolean);
    t = townMapEntranceProgress(artReady && Boolean(state.dataLoaded));
  }
  const order = t === null ? null : townCrestOrder(labels);
  for (const box of plan.boxes) {
    const spot = plan.spots[box.slug];
    if (order) drawTownLabelArriving(ctx, box, spot, plan.tier, dpr, townCrestPose(order[box.slug], labels.length, t));
    else ctx.drawImage(townLabelSprite(box, spot, plan.tier, dpr), Math.round(spot.x - pad), Math.round(spot.y - pad));
  }
}
// One label part way through the entrance: the name slides out after its crest, which drops in swinging from its top.
function drawTownLabelArriving(ctx, box, spot, tier, dpr, pose) {
  const pad = TOWN_LABEL_PAD * dpr;
  const x = Math.round(spot.x - pad), y = Math.round(spot.y - pad);
  if (pose.rise === 0 && pose.angle === 0 && pose.alpha === 1 && pose.pillAlpha === 1) {
    ctx.drawImage(townLabelSprite(box, spot, tier, dpr), x, y);
    return;
  }
  ctx.save();
  if (spot.named && pose.pillAlpha > 0) {
    ctx.globalAlpha = pose.pillAlpha;
    const towardsCrest = spot.side === "left" ? 1 : -1;
    ctx.drawImage(townLabelSprite(box, spot, tier, dpr, "pill"), x + towardsCrest * pose.pillShift * tier.badge * dpr * 0.5, y);
  }
  if (pose.alpha > 0) {
    ctx.globalAlpha = pose.alpha;
    const pivotX = spot.x + (spot.named && spot.side === "left" ? box.width - box.badgeWidth : 0) + box.badgeWidth / 2;
    ctx.translate(pivotX, spot.y - pose.rise * box.height);
    ctx.rotate(pose.angle);
    ctx.drawImage(townLabelSprite(box, spot, tier, dpr, "badge"), x - pivotX, -pad);
  }
  ctx.restore();
}

function drawTownBorder(ctx) {
  const scope = typeof townFrameScope === "function" ? townFrameScope() : null;
  if (!scope || !Array.isArray(scope.town.border) || scope.town.border.length < 2) return;
  const ring = townBorderWorld(scope.town.border);
  const view = environmentViewWorldBounds();
  if (view && (ring.maxX < view.minX || ring.minX > view.maxX || ring.maxY < view.minY || ring.minY > view.maxY)) return;
  const dpr = pixelRatio();
  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.beginPath();
  for (let index = 0; index < ring.count; index += 1) {
    const point = environmentVertexToScreen(ring.flat, index);
    if (index === 0) ctx.moveTo(point.x, point.y);
    else ctx.lineTo(point.x, point.y);
  }
  ctx.closePath();
  ctx.strokeStyle = MP.townBorderCasing;
  ctx.lineWidth = 6 * dpr;
  ctx.stroke();
  ctx.strokeStyle = MP.townBorder;
  ctx.lineWidth = 3 * dpr;
  ctx.stroke();
  ctx.restore();
}

// Traces a polyline into the current path, skipping any points behind the user's heading
// in full 3D (tilt) mode — breaking into a fresh moveTo whenever the line re-enters the
// ahead half so a road/path that dips behind and back doesn't get an incorrect connecting
// stroke across the hidden gap. Returns false when nothing ahead was drawn (nothing to stroke).
// Traces a polyline into the current path without tilt-based heading filtering.
// Used for roads and paths which should remain visible even when behind the user's
// heading direction in tilt mode (unlike terrain/sky which is culled). Returns false
// when no points were drawn (nothing to stroke).
// Items carrying a world-space `bbox` ({minX,maxX,minY,maxY}), filtered to those overlapping `view`
// without touching each item every frame: boxes live in one flat typed array built once per array
// (rebuilt if its length changes). An item with no bbox is never culled. Order is preserved.
const _bboxItemIndex = new WeakMap();
// While the camera moves, a feature smaller than this many screen pixels in both directions is left out of the frame (the frame the
// camera settles on draws everything): at the whole-forest zoom that is most of the ~26,000 building footprints, road stubs and path
// pieces, none of them more than a speck, and they are what made a tab switch's camera move cost hundreds of milliseconds a frame.
const MOTION_DETAIL_FLOOR_PX = 3;
const MOTION_PATH_STEP_PX = 1.5;
function motionDetailFloor(view, worldWidth) {
  if (!(state.canvasMotion && state.canvasMotion.capped) || !(state.canvasLogicalWidth > 0)) return view;
  view.minSize = (worldWidth / state.canvasLogicalWidth) * MOTION_DETAIL_FLOOR_PX;
  return view;
}

function itemsOverlappingView(items, view) {
  if (!view) return items;
  let index = _bboxItemIndex.get(items);
  if (!index || index.length !== items.length) {
    const boxes = new Float64Array(items.length * 4);
    for (let i = 0; i < items.length; i += 1) {
      const b = items[i] && items[i].bbox;
      boxes[i * 4] = b ? b.minX : -Infinity;
      boxes[i * 4 + 1] = b ? b.maxX : Infinity;
      boxes[i * 4 + 2] = b ? b.minY : -Infinity;
      boxes[i * 4 + 3] = b ? b.maxY : Infinity;
    }
    index = { length: items.length, boxes };
    _bboxItemIndex.set(items, index);
  }
  const { boxes } = index;
  const floor = view.minSize || 0;
  const visible = [];
  for (let i = 0; i < items.length; i += 1) {
    const o = i * 4;
    if (boxes[o + 1] < view.minX || boxes[o] > view.maxX || boxes[o + 3] < view.minY || boxes[o + 2] > view.maxY) continue;
    if (floor && boxes[o + 1] - boxes[o] < floor && boxes[o + 3] - boxes[o + 2] < floor) continue;
    visible.push(items[i]);
  }
  return visible;
}

// `minStep` (screen px, 0 = every point): while the camera moves, a point closer than that to the last one drawn is skipped, so a long
// road is a few hundred segments instead of thousands; its last point is always drawn.
function traceAllPath(ctx, worldPoints, minStep = 0) {
  let any = false;
  let lastX = 0; let lastY = 0;
  for (let i = 0; i < worldPoints.length; i += 1) {
    const screenPoint = worldToScreen(worldPoints[i]);
    if (i === 0) { ctx.moveTo(screenPoint.x, screenPoint.y); lastX = screenPoint.x; lastY = screenPoint.y; any = true; continue; }
    if (minStep && i < worldPoints.length - 1 && Math.abs(screenPoint.x - lastX) < minStep && Math.abs(screenPoint.y - lastY) < minStep) continue;
    ctx.lineTo(screenPoint.x, screenPoint.y);
    lastX = screenPoint.x; lastY = screenPoint.y;
  }
  return any;
}

function drawPaths(ctx) {
  if (!state.paths.length || _lodPass === "base") return;

  const dpr = pixelRatio();
  const zoomLevel = Math.max(0, Math.log2(state.viewport.scale / state.fitScale));
  const isCoarsePointer = coarsePointerActive();
  const baseWidth = clamp(1.35 + zoomLevel * 0.18, 1.35, isCoarsePointer ? 2.5 : 2.2) * dpr;
  const namedLabels = [];
  const w = state.canvasLogicalWidth, h = state.canvasLogicalHeight;
  const raw = viewWorldCorners(w, h);
  const minWorldX = raw.minX, maxWorldX = raw.maxX, minWorldY = raw.minY, maxWorldY = raw.maxY;
  const margin = (maxWorldX - minWorldX) * 0.05;
  const cameraInMotion = Boolean(state.canvasMotion && state.canvasMotion.capped);

  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  const view = motionDetailFloor({ minX: minWorldX - margin, maxX: maxWorldX + margin, minY: minWorldY - margin, maxY: maxWorldY + margin }, maxWorldX - minWorldX);
  for (const path of itemsOverlappingView(state.paths, view)) {

    const pathColor = path.pathType === "bridleway"
      ? MP.pathBridleway
      : path.pathType === "byway"
        ? MP.pathByway
        : path.pathType === "permissive"
          ? MP.pathPermissive
          : path.pathType === "waymarked_trail"
            ? MP.pathTrail
            : MP.pathDefault;
    const dash = path.pathType === "bridleway"
      ? [7 * dpr, 4.5 * dpr]
      : path.pathType === "byway"
        ? [2 * dpr, 3 * dpr]
        : path.pathType === "permissive"
          ? [4 * dpr, 3 * dpr]
          : path.pathType === "waymarked_trail"
            ? [9 * dpr, 5 * dpr]
            : [];

    for (const segment of path.segments) {
      if (!segment || segment.length < 2) continue;
      ctx.beginPath();
      if (!traceAllPath(ctx, segment, cameraInMotion ? MOTION_PATH_STEP_PX : 0)) continue;

      ctx.setLineDash(dash);
      ctx.lineWidth = baseWidth + 1.9 * dpr;
      ctx.strokeStyle = MP.pathCasing;
      ctx.stroke();

      ctx.lineWidth = baseWidth;
      ctx.strokeStyle = pathColor;
      ctx.stroke();
    }

    if (path.name && zoomLevel >= (isCoarsePointer ? 1.45 : 1.15)
      && (zoomLevel >= GENERIC_PATH_LABEL_ZOOM || !GENERIC_PATH_NAMES.has(path.name))) {
      const anchor = pathLabelAnchor(path);
      if (anchor) namedLabels.push({ path, anchor, score: path.totalLength || 0 });
    }
  }

  if (namedLabels.length) {
    namedLabels.sort((a, b) => b.score - a.score);
    const limitedLabels = namedLabels.slice(0, isCoarsePointer ? 24 : 42);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = `700 ${Math.max(isCoarsePointer ? 9 : 10, Math.round((isCoarsePointer ? 9 : 10) * dpr))}px system-ui`;
    for (const item of limitedLabels) {
      const behindAlpha = behindTiltAlpha(item.anchor);
      if (behindAlpha <= 0) continue;
      const point = worldToScreen(item.anchor);
      if (!isNearCanvas(point, 28 * dpr)) continue;
      ctx.globalAlpha = behindAlpha;
      ctx.strokeStyle = MP.labelHalo;
      ctx.lineWidth = 3 * dpr;
      ctx.strokeText(item.path.name, point.x, point.y);
      ctx.fillStyle = MP.labelInk;
      ctx.fillText(item.path.name, point.x, point.y);
      registerMapLabelHit("path", item.path, point, item.path.name, ctx, 12 * dpr);
      ctx.globalAlpha = 1;
    }
  }

  ctx.restore();
}

function drawRoads(ctx) {
  if (!state.roads.length) return;

  const dpr = pixelRatio();
  const zoomLevel = Math.max(0, Math.log2(state.viewport.scale / state.fitScale));

  if (zoomLevel < -0.5) return;

  const w = state.canvasLogicalWidth, h = state.canvasLogicalHeight;
  const raw = viewWorldCorners(w, h);
  const minWorldX = raw.minX, maxWorldX = raw.maxX, minWorldY = raw.minY, maxWorldY = raw.maxY;
  const margin = (maxWorldX - minWorldX) * 0.05;
  const cameraInMotion = Boolean(state.canvasMotion && state.canvasMotion.capped);

  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  const view = motionDetailFloor({ minX: minWorldX - margin, maxX: maxWorldX + margin, minY: minWorldY - margin, maxY: maxWorldY + margin }, maxWorldX - minWorldX);
  for (const road of itemsOverlappingView(lodItems(state.roads, lodRoadIsExtra), view)) {

    let roadColor, roadWidth;
    switch (road.roadType) {
      case "motorway":
        roadColor = MP.roadMotorway;
        roadWidth = clamp(3.5 + zoomLevel * 0.35, 2.5, 5) * dpr;
        break;
      case "trunk":
        roadColor = MP.roadTrunk;
        roadWidth = clamp(3 + zoomLevel * 0.3, 2, 4.5) * dpr;
        break;
      case "primary":
        roadColor = MP.roadPrimary;
        roadWidth = clamp(2.5 + zoomLevel * 0.25, 1.8, 4) * dpr;
        break;
      case "secondary":
        roadColor = MP.roadSecondary;
        roadWidth = clamp(2 + zoomLevel * 0.2, 1.5, 3.5) * dpr;
        break;
      case "tertiary":
        roadColor = MP.roadTertiary;
        roadWidth = clamp(1.8 + zoomLevel * 0.18, 1.3, 3) * dpr;
        break;
      case "residential":
        roadColor = MP.roadResidential;
        roadWidth = clamp(1.5 + zoomLevel * 0.15, 1, 2.5) * dpr;
        break;
      case "service":
        roadColor = MP.roadService;
        roadWidth = clamp(1.2 + zoomLevel * 0.1, 0.8, 2) * dpr;
        break;
      case "alley":
        roadColor = MP.roadAlley;
        roadWidth = clamp(0.8 + zoomLevel * 0.08, 0.6, 1.5) * dpr;
        break;
      default:
        roadColor = MP.roadDefault;
        roadWidth = clamp(1.5 + zoomLevel * 0.15, 1, 2.5) * dpr;
    }

    for (const segment of road.segments) {
      if (segment.length < 2) continue;

      ctx.beginPath();
      if (!traceAllPath(ctx, segment, cameraInMotion ? MOTION_PATH_STEP_PX : 0)) continue;

      // While the camera is moving the casing (a second stroke of every road) is skipped: it is the thin outline under a road, too fine to
      // be missed in motion, and it is half the road strokes of every frame. The frame the camera settles on draws it again.
      if (!cameraInMotion) {
        ctx.strokeStyle = MP.roadCasing;
        ctx.lineWidth = roadWidth + (1.5 * dpr);
        ctx.stroke();
      }

      ctx.strokeStyle = roadColor;
      ctx.lineWidth = roadWidth;
      ctx.stroke();
    }
  }

  ctx.restore();
}

function drawEnvironment(ctx) {
  if (!state.environmentFeatures.length) return;

  const dpr = pixelRatio();
  const zoomLevel = Math.max(0, Math.log2(state.viewport.scale / state.fitScale));
  const view = environmentViewWorldBounds();
  const greenSpaceLabels = [];
  const namedLocalityLabels = [];
  const namedWaterLabels = [];
  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  for (const feature of environmentFeaturesInView(lodItems(state.environmentFeatures, lodEnvironmentIsExtra), view)) {
    const geometry = feature.geometry || {};
    const type = feature.properties && feature.properties.featureType;

    if (type === "hydrology_area") {
      drawEnvironmentPolygon(ctx, geometry, {
        fill: MP.waterAreaFill,
        stroke: MP.waterAreaStroke,
        width: 1.1 * dpr,
      });
      const name = feature.properties && feature.properties.name;
      if (name && name.trim()) namedWaterLabels.push({ feature, geometry, name });
      continue;
    }

    if (type === "nature_designation") {
      drawEnvironmentPolygon(ctx, geometry, {
        fill: MP.natureFill,
        stroke: MP.natureStroke,
        width: 1.1 * dpr,
      });
      const name = feature.properties && feature.properties.name;
      if (name && name.trim()) greenSpaceLabels.push({ feature, geometry, name });
      continue;
    }

    if (type === "open_land") {
      drawEnvironmentPolygon(ctx, geometry, {
        fill: MP.openLandFill,
        stroke: MP.openLandStroke,
        width: 1 * dpr,
      });
      const name = feature.properties && feature.properties.name;
      if (name && name.trim()) greenSpaceLabels.push({ feature, geometry, name });
      continue;
    }

    if (type === "named_locality") {
      const name = feature.properties && feature.properties.name;
      if (name && name.trim()) namedLocalityLabels.push({ feature, geometry, name });
      continue;
    }

    if (type === "hydrology_line") {
      drawEnvironmentLines(ctx, geometry, {
        stroke: MP.waterLine,
        width: 1.5 * dpr,
      });
      const name = feature.properties && feature.properties.name;
      if (name && name.trim()) namedWaterLabels.push({ feature, geometry, name });
    }

    if (type === "railway") {
      drawRailwayLines(ctx, geometry, feature.properties, {
        stroke: MP.railStroke,
        casing: MP.railCasing,
        width: 2.5 * dpr,
        casingWidth: 4.5 * dpr,
      });
    }

    if (type === "garden") {
      drawEnvironmentPolygon(ctx, geometry, {
        fill: MP.gardenFill,
        stroke: MP.gardenStroke,
        width: 1.2 * dpr,
      });
    }
  }

  if (greenSpaceLabels.length) drawGreenSpaceLabels(ctx, greenSpaceLabels, dpr);
  if (namedLocalityLabels.length) drawNamedLocalityLabels(ctx, namedLocalityLabels, dpr, zoomLevel);
  if (namedWaterLabels.length) drawWaterFeatureLabels(ctx, namedWaterLabels, dpr, zoomLevel);

  loadBuildingsIfNeeded();
  if (state.buildingFeatures.length && _lodPass !== "base") {
    const BUILDINGS_FADE_MS = BUILDINGS_REVEAL_MS;
    const fadeAlpha = state.buildingsRevealStartTime
      ? Math.min(1, (performance.now() - state.buildingsRevealStartTime) / BUILDINGS_FADE_MS)
      : 1;

    ctx.save();
    ctx.globalAlpha = fadeAlpha;
    // Whole-footprint bbox rather than the first vertex alone: never culls a building that
    // pokes into view, and reads a cached bbox instead of re-projecting ~20k vertices a frame.
    for (const feature of environmentFeaturesInView(state.buildingFeatures, view ? motionDetailFloor({ ...view }, view.maxX - view.minX) : view)) {
      const geom = feature.geometry || {};
      drawEnvironmentPolygon(ctx, geom, {
        fill: MP.buildingFill,
        stroke: MP.buildingOutline,
        width: BUILDING_OUTLINE_WIDTH * dpr,
      });
    }
    ctx.restore();

    if (fadeAlpha < 1) requestDraw();
  }

  ctx.restore();
}

// The environment layer is ~130k vertices (gardens, water, railways) plus ~130k more in
// buildings. It used to run projectLonLat -- a log and a tan -- on every one of them on every
// frame, and draw every feature whether or not it was on screen: around 70 ms a frame on a
// desktop CPU, several hundred on a phone, which is most of what a pan, zoom or compass tick
// cost. The lon/lat -> world projection never changes, so it is done once per geometry and
// kept alongside the geometry's world-space bbox; each frame then only runs worldToScreen for
// features whose bbox overlaps the view. Output is pixel-identical: the same world points go
// through the same worldToScreen, and a feature whose bbox misses the (5%-padded) view cannot
// put a pixel on the canvas.
const _projectedEnvironmentGeometry = new WeakMap();

function projectedEnvironmentGeometry(geometry) {
  let cached = _projectedEnvironmentGeometry.get(geometry);
  if (cached) return cached;
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  if (geometry && geometry.type === "Point") {
    const coordinates = geometry.coordinates || [0, 0];
    const point = projectLonLat(Number(coordinates[0]), Number(coordinates[1]));
    cached = { polygons: [], segments: [], point, minX: point.x, maxX: point.x, minY: point.y, maxY: point.y };
    _projectedEnvironmentGeometry.set(geometry, cached);
    return cached;
  }
  // Flat [x0, y0, x1, y1, ...] typed arrays rather than {x, y} objects: a quarter of a million
  // points is several megabytes less heap this way, which matters on the phones this is for.
  const projectLine = (line) => {
    const coordinates = Array.isArray(line) ? line : [];
    const flat = new Float64Array(coordinates.length * 2);
    for (let i = 0; i < coordinates.length; i += 1) {
      const point = projectLonLat(Number(coordinates[i][0]), Number(coordinates[i][1]));
      flat[i * 2] = point.x;
      flat[i * 2 + 1] = point.y;
      if (point.x < minX) minX = point.x;
      if (point.x > maxX) maxX = point.x;
      if (point.y < minY) minY = point.y;
      if (point.y > maxY) maxY = point.y;
    }
    return flat;
  };
  cached = {
    polygons: polygonRingsFromGeometry(geometry).map((polygon) => (Array.isArray(polygon) ? polygon : []).map(projectLine)),
    segments: lineSegmentsFromGeometry(geometry).map(projectLine),
    minX, maxX, minY, maxY,
  };
  _projectedEnvironmentGeometry.set(geometry, cached);
  return cached;
}

// World-space bounds of the whole logical stage (the visible map at full resolution, with no overscan),
// padded 5% -- the same corner test drawPaths already culls with, including under tilt, where screenToWorld
// clamps to the far clip. Null when the corners do not unproject to finite points: then nothing is culled.
function environmentViewWorldBounds() {
  const w = state.canvasLogicalWidth, h = state.canvasLogicalHeight;
  const raw = viewWorldCorners(w, h);
  if (!raw.finite) return null;
  const { minX, maxX, minY, maxY } = raw;
  const marginX = (maxX - minX) * 0.05;
  const marginY = (maxY - minY) * 0.05;
  return { minX: minX - marginX, maxX: maxX + marginX, minY: minY - marginY, maxY: maxY + marginY };
}

// worldToScreen reads x/y and never keeps its argument, so one scratch point serves every vertex.
const _environmentScratchPoint = { x: 0, y: 0 };
function environmentVertexToScreen(flat, index) {
  _environmentScratchPoint.x = flat[index * 2];
  _environmentScratchPoint.y = flat[index * 2 + 1];
  return worldToScreen(_environmentScratchPoint);
}

function environmentGeometryInView(geometry, view) {
  if (!view) return true;
  const g = projectedEnvironmentGeometry(geometry);
  return !(g.maxX < view.minX || g.minX > view.maxX || g.maxY < view.minY || g.minY > view.maxY);
}

// Flat [minX, maxX, minY, maxY, ...] boxes for a feature array, built once per array (rebuilt if
// its length changes). Scanning ~28k features a frame through a WeakMap lookup each was the
// largest single cost of a pan at default zoom, where only a couple of hundred are on screen.
const _environmentBoundsIndex = new WeakMap();

function environmentFeaturesInView(features, view) {
  if (!view) return features;
  let index = _environmentBoundsIndex.get(features);
  if (!index || index.length !== features.length) {
    const boxes = new Float64Array(features.length * 4);
    for (let i = 0; i < features.length; i += 1) {
      const g = projectedEnvironmentGeometry((features[i] && features[i].geometry) || {});
      boxes[i * 4] = g.minX;
      boxes[i * 4 + 1] = g.maxX;
      boxes[i * 4 + 2] = g.minY;
      boxes[i * 4 + 3] = g.maxY;
    }
    index = { length: features.length, boxes };
    _environmentBoundsIndex.set(features, index);
  }
  const { boxes } = index;
  const floor = view.minSize || 0;
  const visible = [];
  for (let i = 0; i < features.length; i += 1) {
    const o = i * 4;
    if (boxes[o + 1] < view.minX || boxes[o] > view.maxX || boxes[o + 3] < view.minY || boxes[o + 2] > view.maxY) continue;
    if (floor && boxes[o + 1] - boxes[o] < floor && boxes[o + 3] - boxes[o + 2] < floor) continue;
    visible.push(features[i]);
  }
  return visible;
}

function drawEnvironmentLines(ctx, geometry, style) {
  const segments = projectedEnvironmentGeometry(geometry).segments;
  for (const segment of segments) {
    const count = segment.length / 2;
    if (count < 2) continue;
    ctx.beginPath();
    for (let i = 0; i < count; i += 1) {
      const point = environmentVertexToScreen(segment, i);
      if (i === 0) ctx.moveTo(point.x, point.y);
      else ctx.lineTo(point.x, point.y);
    }
    if (style.stroke && style.width > 0) {
      ctx.strokeStyle = style.stroke;
      ctx.lineWidth = style.width;
      ctx.stroke();
    }
  }
}

function drawEnvironmentPolygon(ctx, geometry, style) {
  const polygons = projectedEnvironmentGeometry(geometry).polygons;
  for (const polygon of polygons) {
    if (!polygon.length) continue;
    ctx.beginPath();
    for (const ring of polygon) {
      const count = ring.length / 2;
      if (count < 3) continue;
      for (let i = 0; i < count; i += 1) {
        const point = environmentVertexToScreen(ring, i);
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

// Labels a nature-designation polygon with its name, but only when the polygon's own
// on-screen footprint is roomy enough for the text to sit inside it -- small reserves
// stay unlabeled rather than spilling text past their own outline. The "fits" check uses
// the polygon's cached world bbox (projectedEnvironmentGeometry) projected to a screen-space
// AABB, which stays correct under heading-up rotation and tilt since every corner goes
// through the same worldToScreen as the polygon fill itself.
function drawGreenSpaceLabels(ctx, labels, dpr) {
  ctx.save();
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const fontSize = Math.max(10, Math.round(11 * dpr));
  ctx.font = `600 ${fontSize}px system-ui`;
  const padding = 20 * dpr;

  for (const { feature, geometry, name } of labels) {
    const bounds = projectedEnvironmentGeometry(geometry);
    const worldCenter = { x: (bounds.minX + bounds.maxX) / 2, y: (bounds.minY + bounds.maxY) / 2 };
    const behindAlpha = behindTiltAlpha(worldCenter);
    if (behindAlpha <= 0) continue;

    const corners = [
      { x: bounds.minX, y: bounds.minY }, { x: bounds.maxX, y: bounds.minY },
      { x: bounds.minX, y: bounds.maxY }, { x: bounds.maxX, y: bounds.maxY },
    ].map(worldToScreen);
    const screenMinX = Math.min(...corners.map((c) => c.x));
    const screenMaxX = Math.max(...corners.map((c) => c.x));
    const screenMinY = Math.min(...corners.map((c) => c.y));
    const screenMaxY = Math.max(...corners.map((c) => c.y));
    const point = { x: (screenMinX + screenMaxX) / 2, y: (screenMinY + screenMaxY) / 2 };
    if (!isNearCanvas(point, 0)) continue;

    const textWidth = ctx.measureText(name).width;
    if (textWidth + padding > screenMaxX - screenMinX) continue;
    if (fontSize + padding > screenMaxY - screenMinY) continue;

    ctx.globalAlpha = behindAlpha;
    ctx.strokeStyle = MP.labelHaloSoft;
    ctx.lineWidth = 3 * dpr;
    ctx.strokeText(name, point.x, point.y);
    ctx.fillStyle = MP.labelGreen;
    ctx.fillText(name, point.x, point.y);
    registerMapLabelHit("environment", feature, point, name, ctx, 12 * dpr);
  }
  ctx.restore();
}

// Labels a named, boundary-less open-ground point (OSM place=locality -- e.g. a forest "plain"
// like Deershelter Plain that was never mapped as a polygon). There is no footprint to measure
// a "does it fit" check against the way drawGreenSpaceLabels has for a polygon, so this instead
// mirrors drawPaths' named-label gate: wait until zoomed in enough that a scattering of these
// points would not overwhelm the whole-forest view, same font/halo treatment as path names.
function drawNamedLocalityLabels(ctx, labels, dpr, zoomLevel) {
  const isCoarsePointer = coarsePointerActive();
  if (zoomLevel < (isCoarsePointer ? 1.45 : 1.15)) return;

  ctx.save();
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = `700 ${Math.max(isCoarsePointer ? 9 : 10, Math.round((isCoarsePointer ? 9 : 10) * dpr))}px system-ui`;
  for (const { feature, geometry, name } of labels) {
    const worldPoint = projectedEnvironmentGeometry(geometry).point;
    const behindAlpha = worldPoint ? behindTiltAlpha(worldPoint) : 0;
    if (!worldPoint || behindAlpha <= 0) continue;
    const point = worldToScreen(worldPoint);
    if (!isNearCanvas(point, 28 * dpr)) continue;
    ctx.globalAlpha = behindAlpha;
    ctx.strokeStyle = MP.labelHalo;
    ctx.lineWidth = 3 * dpr;
    ctx.strokeText(name, point.x, point.y);
    ctx.fillStyle = MP.labelInk;
    ctx.fillText(name, point.x, point.y);
    registerMapLabelHit("environment", feature, point, name, ctx, 12 * dpr);
  }
  ctx.restore();
}

// Named water is both a visible map label and a searchable water record. Areas use the same
// fit-to-footprint rule as green spaces; named streams use a zoom gate like localities.
function drawWaterFeatureLabels(ctx, labels, dpr, zoomLevel) {
  const isCoarsePointer = coarsePointerActive();
  ctx.save();
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = `700 ${Math.max(isCoarsePointer ? 9 : 10, Math.round((isCoarsePointer ? 9 : 10) * dpr))}px system-ui`;
  for (const { feature, geometry, name } of labels) {
    const bounds = projectedEnvironmentGeometry(geometry);
    const isArea = geometry.type === "Polygon";
    const worldPoint = isArea
      ? { x: (bounds.minX + bounds.maxX) / 2, y: (bounds.minY + bounds.maxY) / 2 }
      : bounds.point;
    const behindAlpha = worldPoint ? behindTiltAlpha(worldPoint) : 0;
    if (!worldPoint || behindAlpha <= 0) continue;
    const point = worldToScreen(worldPoint);
    if (!isNearCanvas(point, 28 * dpr)) continue;
    if (!isArea && zoomLevel < (isCoarsePointer ? 1.45 : 1.15)) continue;
    if (isArea) {
      const corners = [
        { x: bounds.minX, y: bounds.minY }, { x: bounds.maxX, y: bounds.minY },
        { x: bounds.minX, y: bounds.maxY }, { x: bounds.maxX, y: bounds.maxY },
      ].map(worldToScreen);
      const screenWidth = Math.max(...corners.map((corner) => corner.x)) - Math.min(...corners.map((corner) => corner.x));
      const screenHeight = Math.max(...corners.map((corner) => corner.y)) - Math.min(...corners.map((corner) => corner.y));
      if (ctx.measureText(name).width + 20 * dpr > screenWidth || ctx.font.match(/([0-9]+(?:\.[0-9]+)?)px/)?.[1] * 1 + 20 * dpr > screenHeight) continue;
    }
    ctx.globalAlpha = behindAlpha;
    ctx.strokeStyle = MP.labelHalo;
    ctx.lineWidth = 3 * dpr;
    ctx.strokeText(name, point.x, point.y);
    ctx.fillStyle = MP.labelWater;
    ctx.fillText(name, point.x, point.y);
    registerMapLabelHit("water-label", feature, point, name, ctx, 12 * dpr);
  }
  ctx.restore();
}

function drawRailwayLines(ctx, geometry, properties, style) {
  const segments = projectedEnvironmentGeometry(geometry).segments;
  const railwayType = properties && properties.railway;

  for (const segment of segments) {
    const count = segment.length / 2;
    if (count < 2) continue;

    ctx.beginPath();
    for (let i = 0; i < count; i += 1) {
      const point = environmentVertexToScreen(segment, i);
      if (i === 0) ctx.moveTo(point.x, point.y);
      else ctx.lineTo(point.x, point.y);
    }

    if (style.casing) {
      ctx.strokeStyle = style.casing;
      ctx.lineWidth = style.casingWidth;
      ctx.stroke();
    }

    ctx.strokeStyle = style.stroke;
    ctx.lineWidth = style.width;
    ctx.stroke();

    if (railwayType === "subway") {
      ctx.save();
      ctx.setLineDash([6, 4]);
      ctx.strokeStyle = MP.railTunnel;
      ctx.lineWidth = style.width * 0.6;
      ctx.stroke();
      ctx.restore();
    }
  }
}

// Traces a circle that lies on the ground plane, so it foreshortens with the terrain
// instead of staying a screen-space circle. ctx.arc() takes a single scalar radius and so
// can only ever draw a true circle; under tilt that reads as a ring standing up out of the
// map rather than painted on it, and it looks identical at every tilt angle. Sampling the
// circle flat and projecting each point is the same treatment the tilted radar cone gets.
function traceGroundCirclePath(ctx, centerFlat, radiusFlatPx) {
  // Enough segments that the polygon reads as a smooth curve at any radius, without
  // walking hundreds of points for a small ring.
  const steps = Math.max(48, Math.min(160, Math.round(radiusFlatPx / 4)));
  for (let i = 0; i <= steps; i += 1) {
    const angle = (Math.PI * 2 * i) / steps;
    const point = tiltProjectScreenPoint({
      x: centerFlat.x + radiusFlatPx * Math.cos(angle),
      y: centerFlat.y + radiusFlatPx * Math.sin(angle),
    });
    if (i === 0) ctx.moveTo(point.x, point.y);
    else ctx.lineTo(point.x, point.y);
  }
  ctx.closePath();
}

// Three tiers of one wash, so the Nearby view reads as a single picture rather than a set of
// unrelated markers: the walkable circle is left completely clear, everything outside it is
// dimmed, and -- while the user is browsing a spot they are standing away from -- the cone
// between them and the circle sits between the two at a fraction of the dim. The circle's
// clearness is the point (a filled-in circle used to read as *less* important than the map
// around it), and giving the cone its own shade rather than clearing it too keeps the circle
// the brightest thing on screen while still tying the "You" dot to it.

// Inside the radius stays completely untouched ("clear"). Flat and tilted maps share one
// crisp implementation: fill everywhere except the radius shape and cone (evenodd, using the
// same ground-projected polygon path under tilt that the rest of this file uses for the same
// reason -- a plain radial gradient can't represent that foreshortened ellipse). Canvas blur
// produces visibly different feather widths in Chrome and Safari, so the boundary is kept hard
// in every browser.
function drawWalkingRadiusDimming(ctx, center, radiusPx, tilted, cone) {
  ctx.save();

  // The cone first and on its own, so it carries its own lighter shade instead of the dim. It
  // never overlaps the circle (its far edge *is* the circle's near arc), so the two cutouts
  // below can't fight each other.
  if (cone) {
    ctx.beginPath();
    traceNearbyUserConePath(ctx, cone);
    ctx.fillStyle = MP.coneDim;
    ctx.fill();
  }

  ctx.beginPath();
  ctx.rect(0, 0, state.canvasLogicalWidth, state.canvasLogicalHeight);
  if (tilted) traceGroundCirclePath(ctx, center, radiusPx);
  else ctx.arc(center.x, center.y, radiusPx, 0, Math.PI * 2);
  ctx.closePath();
  if (cone) traceNearbyUserConePath(ctx, cone);
  ctx.fillStyle = MP.walkingDim;
  ctx.fill("evenodd");
  ctx.restore();
}

// A faint top-left-lit rim on the *inside* of the clear circle's edge -- same light direction as
// the app's top-lit shading, so a cluster zooming in to become this circle
// (focusNearbyOnClusterGroup, js/nav.js) reads as the same lit dome growing, not a flat gold
// coin dissolving into a flat gap. Stroked, not filled: the circle's interior must stay fully
// clear so the map underneath is untouched, exactly as the surrounding comment on
// drawWalkingRadiusDimming requires.
// (Light keeps these exact values through the palette's rimHighlight/rimShadow; dark also draws a crisp ringEdge
// line on the boundary, over a dark separation band, so the circle reads against the linework crossing it.)

// The feedback stays on the actual radius boundary. Only its light breathes: the
// radius and camera never move to suggest that more zoom is available.
const _walkingRadiusLimitFeedback = { active: false, startedAt: null, phaseStartedAt: null, from: 0, releasedAt: null, releaseOpacity: 0 };
const WALKING_RADIUS_LIMIT_ATTACK_MS = 120;
const WALKING_RADIUS_LIMIT_RELEASE_MS = 260;
const WALKING_RADIUS_LIMIT_BREATH_MS = 1500;
const WALKING_RADIUS_LIMIT_INHALE_MS = 500;
// Limit light, a crimson-leaning garnet rather than the app's orange-leaning error and selected
// reds (--status-error #b34733 and --selected #b95838 both sit near 10 deg hue; this core is
// ~350 deg), so it reads as a deliberate light on the boundary and not as a stock error state.
// A pale inner-edge specular gives the line a crisp lit lip, and the halo falls from a
// mid-tone near the core to a deeper garnet so it stays visible over both light and dark terrain.
// The colours themselves are the limitCore / limitHighlight / limitHalo / limitHaloInner entries of the map palette.
// Smoothstep-style falloff (1 at the edge, 0 at the reach) so the halo has no visible band.
const walkingRadiusLimitFalloff = t => (1 - t) * (1 - t) * (1 + 2 * t);
const WALKING_RADIUS_LIMIT_FALLOFF = [0, 0.15, 0.3, 0.45, 0.6, 0.75, 0.9, 1].map(t => [t, walkingRadiusLimitFalloff(t)]);

let _walkingRadiusLimitFrame = null;
let _walkingRadiusLimitReleaseTimer = null;

function requestWalkingRadiusLimitDraw() {
  if (_walkingRadiusLimitFrame != null || document.visibilityState === "hidden") return;
  _walkingRadiusLimitFrame = requestAnimationFrame(() => {
    _walkingRadiusLimitFrame = null;
    drawOverlay();
  });
}

function setWalkingRadiusLimitFeedback(active, { delayMs = 0 } = {}) {
  const feedback = _walkingRadiusLimitFeedback;
  clearTimeout(_walkingRadiusLimitReleaseTimer);
  _walkingRadiusLimitReleaseTimer = null;
  if (!active && delayMs > 0 && feedback.active && document.visibilityState !== "hidden") {
    _walkingRadiusLimitReleaseTimer = setTimeout(() => {
      _walkingRadiusLimitReleaseTimer = null;
      setWalkingRadiusLimitFeedback(false);
    }, delayMs);
    return;
  }
  if (feedback.active === active) return;
  const now = performance.now();
  const opacity = walkingRadiusLimitOpacity(now);
  feedback.active = active;
  if (active) {
    // A new attempt during release resumes the held light's phase as well as its
    // brightness; otherwise its halo would snap dimmer while the core stayed still.
    feedback.phaseStartedAt = opacity > 0 && feedback.releasedAt != null
      ? feedback.phaseStartedAt + now - feedback.releasedAt
      : now;
    feedback.startedAt = now;
    feedback.from = opacity;
    feedback.releasedAt = null;
  } else {
    feedback.releasedAt = now;
    feedback.releaseOpacity = opacity;
  }
  requestWalkingRadiusLimitDraw();
}

function walkingRadiusLimitBreath(elapsed) {
  const phase = Math.max(0, elapsed) % WALKING_RADIUS_LIMIT_BREATH_MS;
  const t = phase < WALKING_RADIUS_LIMIT_INHALE_MS
    ? phase / WALKING_RADIUS_LIMIT_INHALE_MS
    : (WALKING_RADIUS_LIMIT_BREATH_MS - phase) / (WALKING_RADIUS_LIMIT_BREATH_MS - WALKING_RADIUS_LIMIT_INHALE_MS);
  return (1 - Math.cos(Math.PI * t)) / 2;
}

function walkingRadiusLimitOpacity(now = performance.now()) {
  const feedback = _walkingRadiusLimitFeedback;
  if (feedback.startedAt == null) return 0;
  if (!feedback.active) {
    const t = clamp((now - feedback.releasedAt) / WALKING_RADIUS_LIMIT_RELEASE_MS, 0, 1);
    if (t >= 1) return 0;
    return feedback.releaseOpacity * (1 + Math.cos(Math.PI * t)) / 2;
  }
  const elapsed = Math.max(0, now - feedback.startedAt);
  const reducedMotion = _iconMotionPreference?.matches ?? window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  const breath = walkingRadiusLimitBreath(now - feedback.phaseStartedAt);
  const target = reducedMotion ? 0.6 : 0.56 + 0.04 * breath;
  return feedback.from + (target - feedback.from) * easeOutCubic(clamp(elapsed / WALKING_RADIUS_LIMIT_ATTACK_MS, 0, 1));
}

function drawWalkingRadiusLimitFeedback(ctx, center, radiusPx, tilted, dpr) {
  const feedback = _walkingRadiusLimitFeedback;
  const now = performance.now();
  const reducedMotion = _iconMotionPreference?.matches ?? window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  if ((feedback.active && (!reducedMotion || now - feedback.startedAt < WALKING_RADIUS_LIMIT_ATTACK_MS))
      || (!feedback.active && feedback.releasedAt != null && now - feedback.releasedAt < WALKING_RADIUS_LIMIT_RELEASE_MS)) {
    requestWalkingRadiusLimitDraw();
  }
  const opacity = walkingRadiusLimitOpacity(now);
  if (opacity <= 0) return;
  ctx.save();
  const lightAt = feedback.active ? now : feedback.releasedAt;
  const breath = reducedMotion ? 0.5 : walkingRadiusLimitBreath(lightAt - feedback.phaseStartedAt);
  drawWalkingRadiusLimitHalo(ctx, center, radiusPx, tilted, dpr, opacity * (0.18 + 0.05 * breath));
  ctx.beginPath();
  if (tilted) traceGroundCirclePath(ctx, center, radiusPx);
  else ctx.arc(center.x, center.y, radiusPx, 0, Math.PI * 2);
  ctx.lineWidth = 2.5 * dpr;
  ctx.strokeStyle = `rgba(${MP.limitCore}, ${opacity})`;
  ctx.stroke();
  // One extra stroke: a thin specular on the inner lip of the core, so the line looks lit.
  const lip = 0.9 * dpr;
  ctx.beginPath();
  if (tilted) traceGroundCirclePath(ctx, center, radiusPx - lip);
  else ctx.arc(center.x, center.y, radiusPx - lip, 0, Math.PI * 2);
  ctx.lineWidth = 0.8 * dpr;
  ctx.strokeStyle = `rgba(${MP.limitHighlight}, ${opacity * 0.5})`;
  ctx.stroke();
  ctx.restore();
}

// Most of the light falls outside the clear circle. Keep the same asymmetry under
// perspective: clipping each shoulder at the exact projected edge avoids a second ring.
function drawWalkingRadiusLimitHalo(ctx, center, radiusPx, tilted, dpr, opacity) {
  const inner = Math.min(6 * dpr, radiusPx * 0.3);
  const outer = Math.min(20 * dpr, radiusPx * 0.45);
  if (!tilted) {
    const glow = ctx.createRadialGradient(center.x, center.y, radiusPx - inner, center.x, center.y, radiusPx + outer);
    const edge = inner / (inner + outer);
    const halo = (rgb, a) => `rgba(${rgb}, ${opacity * a})`;
    for (const [t, a] of WALKING_RADIUS_LIMIT_FALLOFF) glow.addColorStop(edge * (1 - t), halo(MP.limitHaloInner, a));
    for (const [t, a] of WALKING_RADIUS_LIMIT_FALLOFF) if (t > 0) glow.addColorStop(edge + (1 - edge) * t, halo(MP.limitHalo, a));
    ctx.beginPath();
    ctx.arc(center.x, center.y, radiusPx + outer, 0, Math.PI * 2);
    ctx.fillStyle = glow;
    ctx.fill();
    return;
  }
  for (const shoulder of [{ outside: true, reach: outer, steps: 20 }, { outside: false, reach: inner, steps: 12 }]) {
    ctx.save();
    ctx.beginPath();
    if (shoulder.outside) ctx.rect(0, 0, state.canvasLogicalWidth, state.canvasLogicalHeight);
    traceGroundCirclePath(ctx, center, radiusPx);
    ctx.clip(shoulder.outside ? "evenodd" : "nonzero");
    ctx.beginPath();
    traceGroundCirclePath(ctx, center, radiusPx);
    // Stacked strokes, widest first. Stroke k alone is sized so the composited coverage at
    // its band equals the flat gradient's smoothstep falloff at the same distance.
    const covered = k => opacity * walkingRadiusLimitFalloff((k - 1) / shoulder.steps);
    for (let step = shoulder.steps; step >= 1; step--) {
      const outer = step === shoulder.steps ? 0 : covered(step + 1);
      ctx.lineWidth = 2 * shoulder.reach * step / shoulder.steps;
      ctx.strokeStyle = `rgba(${shoulder.outside ? MP.limitHalo : MP.limitHaloInner}, ${1 - (1 - covered(step)) / (1 - outer)})`;
      ctx.stroke();
    }
    ctx.restore();
  }
}

function drawWalkingRadiusRimHighlight(ctx, center, radiusPx, tilted, dpr) {
  const lineWidth = Math.max(1.5 * dpr, radiusPx * 0.012);
  const inset = lineWidth * 1.2;
  ctx.save();
  if (MP.ringEdge) {
    // Dark only: a dark band (separates the line from the paths under it) and a bright cool core, both on the boundary.
    ctx.beginPath();
    if (tilted) traceGroundCirclePath(ctx, center, radiusPx);
    else ctx.arc(center.x, center.y, radiusPx, 0, Math.PI * 2);
    ctx.lineWidth = 4 * dpr;
    ctx.strokeStyle = MP.ringEdgeBand;
    ctx.stroke();
    ctx.lineWidth = 1.6 * dpr;
    ctx.strokeStyle = MP.ringEdge;
    ctx.stroke();
  }
  ctx.beginPath();
  if (tilted) traceGroundCirclePath(ctx, center, radiusPx - inset);
  else ctx.arc(center.x, center.y, radiusPx - inset, 0, Math.PI * 2);
  const gradient = ctx.createLinearGradient(center.x - radiusPx, center.y - radiusPx, center.x + radiusPx, center.y + radiusPx);
  gradient.addColorStop(0, MP.rimHighlight);
  gradient.addColorStop(0.55, "rgba(255, 250, 235, 0)");
  gradient.addColorStop(1, MP.rimShadow);
  ctx.strokeStyle = gradient;
  ctx.lineWidth = lineWidth;
  ctx.stroke();
  ctx.restore();
}

function walkingRadiusScreenGeometry(overlay = false) {
  // The *rendered* origin, so the circle stays still on screen while a browse-origin slide moves
  // the map behind it (nearbyRenderOriginPoint, index.html).
  const originPoint = nearbyRenderOriginPoint();
  if (!originPoint) return;
  if (hasRealSelection()) return;

  const dpr = pixelRatio();
  // Centre and radius are measured on the flat (untilted) map, then projected as a whole —
  // measuring them post-projection would fold the perspective in twice.
  // During the cinematic fallback -> GPS handoff the camera is travelling between two world
  // positions while `state.userLocation` already names the destination. Projecting that live
  // destination through the in-flight viewport puts the ring away from the camera focus for
  // most of the tween. Hold its screen centre at the handoff focus instead; once the tween
  // lands, stopViewportAnimation clears the flag and normal world projection resumes.
  const holdingRevealFocus = state.locationRevealAnimationActive
    && state.viewportAnimationTo != null
    && state.locationRevealFocusPoint
    && Number.isFinite(state.locationRevealFocusPoint.x)
    && Number.isFinite(state.locationRevealFocusPoint.y);
  const tilted = typeof tiltActive === "function" && tiltActive();
  const projectedOrigin = overlay && !tilted ? worldToScreenForOverlay(originPoint) : worldToScreenFlat(originPoint);
  const center = holdingRevealFocus
    ? state.locationRevealFocusPoint
    : projectedOrigin;
  const edge = worldToScreenFlat({ x: originPoint.x + walkingRadiusWorldUnits(), y: originPoint.y });
  const flatOrigin = worldToScreenFlat(originPoint);
  const radiusPx = Math.max(8, Math.hypot(edge.x - flatOrigin.x, edge.y - flatOrigin.y));
  return { center, radiusPx, tilted, dpr };
}

// The ring and the wash outside it fade out while the map is free-panned (the ring belongs to where
// the user is, and the map is no longer showing that) and fade back in when it is recentred. One
// shared opacity, the same shape as the pin fade above: only the drawing fades, never the radius.
const RING_FADE_MS = 200;
const _ringFade = { from: 1, to: 1, startedAt: 0, duration: 0 };

function walkingRingHiddenOnScreen() {
  // The places map (/places/) shows the whole forest clear of any circle.
  return (typeof communityScreenOpen === "function" && communityScreenOpen()) || Boolean(state.townChoosing);
}

function walkingRingOpacity(now = performance.now()) {
  const fade = _ringFade;
  if (!fade.duration) return fade.to;
  const t = clamp((now - fade.startedAt) / fade.duration, 0, 1);
  return fade.from + (fade.to - fade.from) * t;
}

function walkingRingFadeInProgress(now = performance.now()) {
  return _ringFade.duration > 0 && now - _ringFade.startedAt < _ringFade.duration;
}

function fadeWalkingRingTo(to, fullDurationMs = RING_FADE_MS, now = performance.now()) {
  const current = walkingRingOpacity(now);
  const duration = fullDurationMs * Math.abs(to - current);
  if (typeof prefersReducedMotion === "function" && prefersReducedMotion() || !(duration > 0)) {
    Object.assign(_ringFade, { from: to, to, startedAt: now, duration: 0 });
  } else {
    Object.assign(_ringFade, { from: current, to, startedAt: now, duration });
  }
  if (typeof requestDraw === "function") requestDraw();
}

// With the radius off (walkingRadiusOff(), a survey/landing state) no radius is applied, so the ring and its wash fade
// out; the radius coming back on fades them in. Driven from the state on each draw, with its own fade so it
// composes with the free-pan fade above instead of fighting it.
const _ringAllFade = { from: 1, to: 1, startedAt: 0, duration: 0 };

// One fade per wash: eases its opacity towards the target it is given, over RING_FADE_MS (or at once under reduced motion).
let _ringFadesAtOnce = false;
function easedRingOpacity(fade, target, now) {
  const t = fade.duration ? clamp((now - fade.startedAt) / fade.duration, 0, 1) : 1;
  const current = fade.from + (fade.to - fade.from) * t;
  if (fade.to !== target || (_ringFadesAtOnce && fade.duration)) {
    const duration = RING_FADE_MS * Math.abs(target - current);
    const reduced = typeof prefersReducedMotion === "function" && prefersReducedMotion();
    Object.assign(fade, reduced || _ringFadesAtOnce || !(duration > 0)
      ? { from: target, to: target, startedAt: now, duration: 0 }
      : { from: current, to: target, startedAt: now, duration });
    return fade.duration ? current : target;
  }
  return current;
}

function easedRingFadeInProgress(fade, now) {
  return fade.duration > 0 && now - fade.startedAt < fade.duration;
}

function walkingRingRadiusOpacity(now = performance.now()) {
  return easedRingOpacity(_ringAllFade, walkingRadiusOff() || townFrameScope() ? 0 : 1, now);
}

function walkingRingRadiusFadeInProgress(now = performance.now()) {
  return easedRingFadeInProgress(_ringAllFade, now);
}

// The ahead view (js/nearby-ahead.js) frames the finds in front of the reader, not the radius, so no ring is drawn there.
const _ringAheadFade = { from: 1, to: 1, startedAt: 0, duration: 0 };
function walkingRingAheadOpacity(now = performance.now()) {
  return easedRingOpacity(_ringAheadFade, state.aheadView ? 0 : 1, now);
}

// The town's edge gets the same wash the Nearby radius puts round the walkable circle: everything outside the town's
// border is dimmed, the inside stays clear, so the reader's focus stays on the town. It is drawn with the town border
// (drawTownBorder) and uses the walking wash's own colour, so light and dark follow the map palette. It fades in when a
// town view opens and fades out with the same free-pan fade as the Nearby ring, so panning away and recentring
// remove and restore it exactly as they do on Nearby.
const _townEdgeFade = { from: 0, to: 0, startedAt: 0, duration: 0 };

function townEdgeDimWanted() {
  if (!townFrameScope() || state.townChoosing) return false;
  if (typeof communityScreenOpen === "function" && communityScreenOpen()) return false;
  return !hasRealSelection();
}

// While the reader drags or pinches the town map the edge wash steps back, as the Nearby ring does in a free pan. A town
// map never enters free pan (freePanEligible is for the Nearby screen), so it follows the gesture itself and fades back in
// once the gesture lets go.
function townEdgeOpacity(now = performance.now()) {
  const moving = Boolean(state.dragging || state.freePanPinch);
  return easedRingOpacity(_townEdgeFade, townEdgeDimWanted() && !moving ? 1 : 0, now);
}

// The map was hidden under the 3D Places map while the screen changed: the washes have no fade left to show on it.
function settleRingFades() {
  _ringFadesAtOnce = true;
  try { walkingRingRadiusOpacity(); walkingRingAheadOpacity(); townEdgeOpacity(); } finally { _ringFadesAtOnce = false; }
}

function drawTownEdgeDimming(ctx) {
  const now = performance.now();
  const opacity = townEdgeOpacity(now) * walkingRingOpacity(now);
  if (easedRingFadeInProgress(_townEdgeFade, now) || walkingRingFadeInProgress(now)) requestDraw();
  if (!(opacity > 0.004)) return;
  const scope = townFrameScope();
  if (!scope || !Array.isArray(scope.town.border) || scope.town.border.length < 3) return;
  const ring = townBorderWorld(scope.town.border);
  const alpha = ctx.globalAlpha;
  ctx.globalAlpha = alpha * Math.min(1, opacity);
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, state.canvasLogicalWidth, state.canvasLogicalHeight);
  for (let index = 0; index < ring.count; index += 1) {
    const point = environmentVertexToScreen(ring.flat, index);
    if (index === 0) ctx.moveTo(point.x, point.y);
    else ctx.lineTo(point.x, point.y);
  }
  ctx.closePath();
  ctx.fillStyle = MP.walkingDim;
  ctx.fill("evenodd");
  ctx.restore();
  ctx.globalAlpha = alpha;
}

function drawWalkingRadius(ctx) {
  // The Community screen has no walking-radius ring. The fade state is left alone, so the ring
  // is back, at the opacity it had, on the next screen.
  if (walkingRingHiddenOnScreen()) return;
  const opacity = walkingRingOpacity() * walkingRingRadiusOpacity() * walkingRingAheadOpacity();
  if (walkingRingFadeInProgress() || walkingRingRadiusFadeInProgress() || easedRingFadeInProgress(_ringAheadFade, performance.now())) requestDraw();
  if (!(opacity > 0.004)) return;
  const geometry = walkingRadiusScreenGeometry();
  if (!geometry) return;
  const { center, radiusPx, tilted, dpr } = geometry;
  // The live radius label follows the ring from the same geometry, in the same frame (js/nav.js placeRadiusGestureLabel).
  if (typeof placeRadiusGestureLabel === "function") placeRadiusGestureLabel(center, radiusPx, tilted);

  const alpha = ctx.globalAlpha;
  ctx.globalAlpha = alpha * Math.min(1, opacity);
  // The ring grows out from its centre during the first-load entrance.
  const ringPx = radiusPx * (typeof entranceRingScale === "function" ? entranceRingScale() : 1);
  drawWalkingRadiusDimming(ctx, center, ringPx, tilted, nearbyUserCone(center, ringPx, tilted));
  drawWalkingRadiusRimHighlight(ctx, center, ringPx, tilted, dpr);
  ctx.globalAlpha = alpha;
}

// Screen-space geometry for the wedge that ties the "You" dot to the walking-radius ring while
// the Nearby view is browsing an anchor (see setNearbyAnchor, js/nav.js) the user is standing
// away from. Its two edges are the tangents from the user to the ring, so the wedge opens out to
// land exactly on the circle: at a glance the shape says both which way the nearby circle lies
// and how far off it the user actually is, which two separate dots never did.
//
// Sampled on the flat map and projected point by point (same treatment as traceGroundCirclePath
// above) so it lies on the ground plane with the ring instead of floating over it under tilt.
// Returns null whenever there is no wedge to draw, which is what lets drawWalkingRadiusDimming
// take the result straight from here.
function nearbyUserCone(centerFlat, radiusPx, tilted) {
  if (!state.nearbyAnchor || !state.userLocation || !state.userInMapArea) return null;
  const userFlat = worldToScreenFlat(state.userLocation.point);
  if (!Number.isFinite(userFlat.x) || !Number.isFinite(userFlat.y)) return null;

  const dx = centerFlat.x - userFlat.x;
  const dy = centerFlat.y - userFlat.y;
  const distance = Math.hypot(dx, dy);
  // Inside the ring (or all but touching it) there is no wedge worth drawing -- the "You" dot is
  // already sitting in the circle, saying the same thing more directly. The margin keeps a user
  // hovering right on the edge from flickering a degenerate, near-180deg wedge on and off.
  if (distance <= radiusPx * 1.04) return null;

  // Tangent geometry: the tangent point subtends acos(r/d) at the centre from the centre->user
  // direction, so sweeping +/- that angle about it traces exactly the near face of the circle --
  // which is why the wedge and the circle share an edge instead of overlapping.
  const towardsUser = Math.atan2(-dy, -dx);
  const halfAngle = Math.acos(clamp(radiusPx / distance, 0, 1));
  const project = tilted ? tiltProjectScreenPoint : (point) => point;
  const STEPS = 28;

  const points = [project(userFlat)];
  for (let i = 0; i <= STEPS; i += 1) {
    const angle = towardsUser - halfAngle + (halfAngle * 2 * i) / STEPS;
    points.push(project({
      x: centerFlat.x + radiusPx * Math.cos(angle),
      y: centerFlat.y + radiusPx * Math.sin(angle),
    }));
  }
  if (!points.every((point) => Number.isFinite(point.x) && Number.isFinite(point.y))) return null;
  return points;
}

// Adds a nearbyUserCone() result to the current path. Used twice per frame on the same geometry
// -- once to lay down the cone's own shade, once as a cutout in the dimming laid over it -- so
// the two can never disagree about where the cone is.
function traceNearbyUserConePath(ctx, points) {
  ctx.moveTo(points[0].x, points[0].y);
  for (let i = 1; i < points.length; i += 1) ctx.lineTo(points[i].x, points[i].y);
  ctx.closePath();
}

// Minimum ground movement (in real metres) before the selected route line is recomputed. GPS
// watchPosition fires roughly once a second and jitters by a few metres even standing still --
// re-running Dijkstra on every fix would be wasted work and would make the line visibly twitch.
// 20m is small enough that the drawn line still tracks a walking user reasonably promptly.
const SELECTED_ROUTE_RECOMPUTE_MIN_METRES = 20;
// "No walking route" is looked at again sooner: it can be one stray GPS fix landing in a closed-in garden.
const SELECTED_ROUTE_RETRY_MIN_METRES = 5;
// After that first retry the walker is somewhere with no way out, not on a stray fix: the full distance again, and
// never more often than this however fast they travel (each search covers the whole network).
const SELECTED_ROUTE_RETRY_MIN_MS = 3000;
// The shortest time between two searches set off by the buildings round the walker rather than by distance: along a row
// of houses the first leg can meet one wall after another within a second.
const SELECTED_ROUTE_CROSSING_MIN_MS = 1000;
// The last joining point is watched for a clear way back to it until this many searches in a row have failed.
const SELECTED_ROUTE_LOST_JOIN_SEARCHES = 3;

// True when the straight walk from world point `a` to world point `b` would pass through a building.
// Used for the short connector between where someone stands (or a pin sits) and the nearest path:
// a connector through a house is not a walk anyone can take. The rule (own-building exemption for a pin on or
// within ROUTE_OWN_BUILDING_METRES of its own house, a thin building blocked when both ends are that close) lives
// in connectorBlockedByRings (js/routing.js), shared with scripts/compute-walk-routes.js. Buildings that have not
// loaded yet block nothing. `fromWalker` is the stricter form for a connector that starts at a person, not a pin.
// The buildings that can stand between two points: those whose box, in longitude and latitude, touches the box between them. The boxes are
// read once and need no projecting. Up to 40 connectors are tried from the same end, so what lies within two kilometres of it is kept.
const _buildingBoxes = new WeakMap();
function buildingBoxes(buildings) {
  const kept = _buildingBoxes.get(buildings);
  if (kept && kept.length === buildings.length * 4) return kept;
  const boxes = new Float64Array(buildings.length * 4);
  for (let i = 0; i < buildings.length; i += 1) {
    let west = Infinity, east = -Infinity, south = Infinity, north = -Infinity;
    for (const [outline] of polygonRingsFromGeometry(buildings[i].geometry)) {
      for (const at of outline || []) {
        const lon = at[0], lat = at[1];
        if (lon < west) west = lon;
        if (lon > east) east = lon;
        if (lat < south) south = lat;
        if (lat > north) north = lat;
      }
    }
    boxes[i * 4] = west;
    boxes[i * 4 + 1] = east;
    boxes[i * 4 + 2] = south;
    boxes[i * 4 + 3] = north;
  }
  _buildingBoxes.set(buildings, boxes);
  return boxes;
}
let _buildingsAround = [];
function buildingsBetween(buildings, a, b) {
  const boxes = buildingBoxes(buildings);
  const touching = (list, west, east, south, north) => list.filter((i) => boxes[i * 4] <= east && boxes[i * 4 + 1] >= west
    && boxes[i * 4 + 2] <= north && boxes[i * 4 + 3] >= south);
  let around = _buildingsAround.find((one) => one.boxes === boxes && Math.abs(one.latitude - a.latitude) < 0.002 && Math.abs(one.longitude - a.longitude) < 0.003);
  if (!around) {
    const { latitude, longitude } = a;
    around = { boxes, latitude, longitude, near: touching([...buildings.keys()], longitude - 0.03, longitude + 0.03, latitude - 0.02, latitude + 0.02) };
    // Both ends of a route are kept.
    _buildingsAround = [around, ..._buildingsAround].slice(0, 2);
  }
  const near = Math.abs(b.latitude - a.latitude) < 0.01 && Math.abs(b.longitude - a.longitude) < 0.015 ? around.near : [...buildings.keys()];
  // A hair wider than the two points, against the rounding of the projection.
  const hair = 1e-6;
  return touching(near, Math.min(a.longitude, b.longitude) - hair, Math.max(a.longitude, b.longitude) + hair,
    Math.min(a.latitude, b.latitude) - hair, Math.max(a.latitude, b.latitude) + hair).map((i) => buildings[i]);
}

// The projected areas of water that a walk goes round, sorted out once for each set of environment data.
const _routeWater = new WeakMap();
function routeWater(standing) {
  let water = _routeWater.get(state.environmentFeatures);
  if (!water || water.count !== state.environmentFeatures.length) {
    const of = (only) => state.environmentFeatures.filter((feature) => isRouteWater(feature.properties, only))
      .map((feature) => projectedEnvironmentGeometry(feature.geometry || {}));
    water = { count: state.environmentFeatures.length, all: of(false), standing: of(true) };
    _routeWater.set(state.environmentFeatures, water);
  }
  return standing ? water.standing : water.all;
}
// The outline (with its islands) of each area of `water` that the box round `points` touches.
function routeWaterNear(water, points) {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const { x, y } of points) {
    minX = Math.min(minX, x); maxX = Math.max(maxX, x);
    minY = Math.min(minY, y); maxY = Math.max(maxY, y);
  }
  return water.filter((area) => area.minX <= maxX && area.maxX >= minX && area.minY <= maxY && area.maxY >= minY)
    .flatMap((area) => area.polygons.filter((polygon) => polygon[0] && polygon[0].length >= 6));
}

// World x is degrees of longitude, so a metre is 1 / (111320 * cos(latitude)) of it.
const metresToRouteWorld = (latitude) => 1 / (111320 * Math.cos(latitude * Math.PI / 180));

function routeConnectorBlocked(a, b, fromWalker = false) {
  const buildings = state.buildingFeatures;
  const from = unprojectPoint(a);
  const metresToWorld = metresToRouteWorld(from.latitude);
  const rings = routeWaterNear(routeWater(false), [a, b]).map(([outline]) => outline);
  for (const feature of buildings && buildings.length ? buildingsBetween(buildings, from, unprojectPoint(b)) : []) {
    const geometry = projectedEnvironmentGeometry(feature.geometry || {});
    for (const polygon of geometry.polygons) rings.push(polygon[0]);
  }
  return connectorBlockedByRings(rings, a, b, metresToWorld, fromWalker);
}

// The points to keep drawing from the last search, or null when it is time for another. Each new position is checked
// against the buildings once (`checkedHead`).
function selectedRouteHeld(cache, from, movedMetres) {
  const searchAgeMs = performance.now() - cache.searchedAt;
  const headMoved = !cache.checkedHead || cache.checkedHead.x !== from.x || cache.checkedHead.y !== from.y;
  if (!cache.routed) {
    if (cache.lostJoin && headMoved) {
      cache.checkedHead = from;
      cache.lostJoinClear = !routeConnectorBlocked(from, cache.lostJoin, true);
    }
    // The way back to where the route was lost is open: worth a search now.
    if (cache.lostJoin && cache.lostJoinClear) {
      if (!(searchAgeMs < SELECTED_ROUTE_CROSSING_MIN_MS)) return null;
      redrawSelectedRouteAfter(SELECTED_ROUTE_CROSSING_MIN_MS - searchAgeMs);
    }
    if (cache.failures <= 1) return movedMetres < SELECTED_ROUTE_RETRY_MIN_METRES ? [from, ...cache.tail] : null;
    if (movedMetres < SELECTED_ROUTE_RECOMPUTE_MIN_METRES) return [from, ...cache.tail];
    if (!(searchAgeMs < SELECTED_ROUTE_RETRY_MIN_MS)) return null;
    redrawSelectedRouteAfter(SELECTED_ROUTE_RETRY_MIN_MS - searchAgeMs);
    return [from, ...cache.tail];
  }
  if (movedMetres >= SELECTED_ROUTE_RECOMPUTE_MIN_METRES) return null;
  // The live head makes a new first leg, which nothing has checked: a few metres along a garden can put
  // a row of houses between the walker and the old joining point.
  if (headMoved) {
    cache.checkedHead = from;
    if (!routeConnectorBlocked(from, cache.tail[0], cache.fromWalker)) cache.clearHead = from;
  }
  if (cache.clearHead === cache.checkedHead) return [from, ...cache.tail];
  if (!(searchAgeMs < SELECTED_ROUTE_CROSSING_MIN_MS)) return null;
  // Too soon to search again: the line keeps its last clear first leg, a step or two behind the walker, so it neither
  // crosses the house nor blinks out.
  redrawSelectedRouteAfter(SELECTED_ROUTE_CROSSING_MIN_MS - searchAgeMs);
  return [cache.clearHead, ...cache.tail];
}

// A walker who stops during the wait may bring no further fix or frame: ask for the one that searches again.
let _selectedRouteRedrawTimer = null;
function redrawSelectedRouteAfter(ms) {
  if (_selectedRouteRedrawTimer != null) return;
  _selectedRouteRedrawTimer = setTimeout(() => {
    _selectedRouteRedrawTimer = null;
    if (!selectedCompassTarget()) return;
    updateSelectedDetailFields();
    requestDraw();
  }, Math.max(0, ms));
}

// Returns the world-space points to draw for the "walk to the selected target" line: the actual
// road/path route when the routing graph is ready and a route can be found, or a plain 2-point
// straight line otherwise (graph still building, or findRoutePoints couldn't find a sensible
// route -- see js/routing.js). Result is memoized on state.selectedRouteCache, keyed by the
// target's own object identity (stable across frames -- see the `state.selected = {..., item}`
// assignments in js/inspector.js) and invalidated after SELECTED_ROUTE_RECOMPUTE_MIN_METRES of
// user movement, or once the first leg from the walker's new position would cross a building
// (#1389, selectedRouteHeld above), so Dijkstra runs only when the destination or the user's position actually changes
// meaningfully, never once per animation frame.
//
// The selected destination is the only thing that gets a drawn route at all: the ambient dashed
// lines from the user to every nearby match were removed (they crowded the map with a fan of
// dotted lines that nobody had asked to walk), so a route line now always means "this is the
// place you chose".
function selectedRoutePoints(target) {
  const from = state.userLocation.point;
  const to = target.point;
  const straightLine = [from, to];

  ensureRoutingGraph();
  if (!state.routingGraphReady || !state.routingGraph) return straightLine;

  const cache = state.selectedRouteCache;
  // An answer holds only for the graph it was searched on.
  const isSameTarget = cache && cache.target === target && cache.graph === state.routingGraph;
  const buildingsChanged = isSameTarget && ((cache.buildingsLoaded === false && Boolean(state.buildingsLoaded))
    || (cache.waterLoaded === false && state.environmentFeatures.length > 0));
  const movedMetres = isSameTarget && !buildingsChanged
    ? distanceMetres(cache.fromLatitude, cache.fromLongitude, state.userLocation.latitude, state.userLocation.longitude)
    : Infinity;
  // Only the *tail* of the route is memoized -- the junctions between here and the
  // destination. The head is always the live user position, re-read on every call, so the
  // line runs from where the walker is standing now rather than from wherever they were when
  // Dijkstra last ran. Caching the whole point list (as this used to) left the route starting
  // at the spot the journey began and trailing further behind the user with every step, which
  // is what "the route does not update as I walk" was.
  if (isSameTarget && !buildingsChanged) {
    const held = selectedRouteHeld(cache, from, movedMetres);
    if (held) return held;
  }

  const search = (connectorBlocked) => findRoutePoints(state.routingGraph, from, to, {
    toLatLon: unprojectPoint,
    distanceMetresFn: distanceMetres,
    connectorBlocked,
  });
  // The walker's own first leg is held to the stricter rule; the pin rule is only for when that leaves no way out, and
  // is searched only if it would let the walker onto a path the stricter rule refused (otherwise the answer is the same).
  let fromWalker = true;
  let pinRuleOpensMore = false;
  let routed = search((a, b) => {
    if (a !== from) return routeConnectorBlocked(a, b);
    if (!routeConnectorBlocked(a, b, true)) return false;
    pinRuleOpensMore = pinRuleOpensMore || !routeConnectorBlocked(a, b);
    return true;
  });
  if (!routed && pinRuleOpensMore) {
    fromWalker = false;
    routed = search(routeConnectorBlocked);
  }
  // A path that is mapped a few metres into a pond is followed along the shore.
  if (routed) {
    const metre = metresToRouteWorld(unprojectPoint(from).latitude);
    routed = routeRoundWater(routed, routeWaterNear(routeWater(true), routed),
      { clear: ROUTE_SHORE_CLEAR_METRES * metre, deepest: ROUTE_SHORE_DEEPEST_METRES * metre, longest: ROUTE_SHORE_LONGEST });
  }
  // routed already starts at `from`; drop it so the head stays live between recomputes.
  const tail = routed ? routed.slice(1) : [to];
  const failures = routed ? 0 : (isSameTarget ? cache.failures : 0) + 1;
  // A lost route remembers for a few searches where it last joined the network.
  const lastJoin = isSameTarget ? (cache.routed ? cache.tail[0] : cache.lostJoin) : null;
  const lostJoin = lastJoin && failures > 0 && failures < SELECTED_ROUTE_LOST_JOIN_SEARCHES ? lastJoin : null;
  state.selectedRouteCache = {
    target,
    graph: state.routingGraph,
    fromLatitude: state.userLocation.latitude,
    fromLongitude: state.userLocation.longitude,
    tail,
    routed: Boolean(routed),
    fromWalker,
    failures,
    lostJoin,
    lostJoinClear: false,
    searchedAt: performance.now(),
    clearHead: from,
    checkedHead: from,
    buildingsLoaded: Boolean(state.buildingsLoaded),
    waterLoaded: state.environmentFeatures.length > 0,
  };
  return [from, ...tail];
}

// True when the line for `target` is the crows-flight fallback rather than a real road/path
// route -- either because the routing graph is not built yet, or because it was built and no
// walkable route could be found (destination off the network, or only reachable by a detour
// longer than findRoutePoints will accept).
function selectedRouteIsFallback(target) {
  if (!state.routingGraphReady || !state.routingGraph) return true;
  selectedRoutePoints(target);
  const cache = state.selectedRouteCache;
  return !(cache && cache.target === target && cache.routed);
}

// Returns the real path-following distance (metres) for the "walk to the selected target"
// line, matching whatever selectedRoutePoints would draw: the routed road/path length once the
// routing graph is ready and a route was found, or the plain straight-line distance otherwise
// (graph still building, or no route could be found -- see selectedRoutePoints' own fallback).
// Reuses selectedRoutePoints itself (not a separately-read cache) so the displayed distance/walk
// time chip can never disagree with the drawn line, and so it benefits from the same movement-
// threshold memoization -- calling this is not itself a source of extra Dijkstra runs.
function selectedRouteMetres(target) {
  if (!canGuideToPlaces() || !target || !target.point) return null;
  const points = selectedRoutePoints(target);
  if (!points || points.length < 2) return null;
  let metres = 0;
  for (let i = 1; i < points.length; i += 1) {
    const a = unprojectPoint(points[i - 1]);
    const b = unprojectPoint(points[i]);
    metres += distanceMetres(a.latitude, a.longitude, b.latitude, b.longitude);
  }
  return metres;
}

// The pieces of a line of screen points that are on a canvas of this size, or no more than `margin` beside it: seen from near, nearly all of a
// long way is off the screen, and every dash of it would be worked out in every frame. Each piece begins a whole number of `dash`es along the
// line (a dash and its gap), so that every dash stays exactly where it is in the whole line.
function routeInView(line, width, height, margin, dash) {
  // A point behind the camera is not on the screen: the line goes on from the one before it.
  const points = line.filter(({ x, y }) => Number.isFinite(x) && Number.isFinite(y));
  if (points.length < 2) return points.length ? [points] : [];
  const along = [0];
  const pieces = [];
  for (let i = 1; i < points.length; i += 1) {
    const { x, y } = points[i - 1];
    const dx = points[i].x - x, dy = points[i].y - y;
    const long = Math.hypot(dx, dy);
    along.push(along[i - 1] + long);
    let from = 0, to = 1;
    for (const [at, by, size] of [[x, dx, width], [y, dy, height]]) {
      const ends = [(-margin - at) / by, (size + margin - at) / by];
      if (by) { from = Math.max(from, Math.min(...ends)); to = Math.min(to, Math.max(...ends)); }
      else if (at < -margin || at > size + margin) to = -1;
    }
    if (from > to) continue;
    const start = Math.floor((along[i - 1] + from * long) / dash) * dash;
    const end = along[i - 1] + to * long;
    const last = pieces.at(-1);
    if (last && start <= last.end) last.end = end;
    else pieces.push({ start, end });
  }
  const pointAt = (far, i) => {
    const long = along[i] - along[i - 1];
    const t = long ? (far - along[i - 1]) / long : 0;
    return { x: points[i - 1].x + (points[i].x - points[i - 1].x) * t, y: points[i - 1].y + (points[i].y - points[i - 1].y) * t };
  };
  const reaches = (far) => {
    const i = along.findIndex((d) => d >= far);
    return i < 0 ? points.length - 1 : Math.max(1, i);
  };
  return pieces.map(({ start, end }) => {
    const [first, last] = [reaches(start), reaches(end)];
    return [pointAt(start, first), ...points.slice(first, last), pointAt(end, last)];
  });
}

// The straight line is a fallback, not a placeholder. While the routing graph is still
// building there is no way to tell yet whether a real walking route exists, so nothing is
// drawn -- a crow-flies line that flicks over to a winding route a second later reads as the
// app changing its mind, and points the walker the wrong way in the meantime. Once the graph
// is ready the fallback is meaningful ("we looked, there is no route") and does get drawn.
// `runs`: the parts of it to draw, where not all of it can be (the raised town of the 3D Places map, js/places-map.js), and `inView`: only
// what is on the canvas is stroked (routeInView), where nothing turns the canvas itself.
function drawSelectedRoute(ctx, toScreen = worldToScreen, runs = (points) => [points], { inView = false } = {}) {
  const target = selectedCompassTarget();
  // No shared location means no route: the stand-in origin is not where the reader is.
  if (!canGuideToPlaces() || !target) return;
  if (!state.routingGraphReady) return;
  // No walkable route: say so (the walk chip does) rather than draw a line across houses and gardens.
  if (selectedRouteIsFallback(target)) return;

  const dpr = pixelRatio();
  const routeLineWidth = MP.routeWidth * dpr;
  const haloLineWidth = routeLineWidth + MP.routeHaloExtra * dpr;
  const dash = [10 * dpr, 8 * dpr];
  let lines = runs(selectedRoutePoints(target)).map((run) => run.map(toScreen));
  if (inView) lines = lines.flatMap((line) => routeInView(line, state.canvasLogicalWidth, state.canvasLogicalHeight, haloLineWidth, dash[0] + dash[1]));

  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.beginPath();
  for (const points of lines) {
    ctx.moveTo(points[0].x, points[0].y);
    for (let i = 1; i < points.length; i += 1) ctx.lineTo(points[i].x, points[i].y);
  }
  ctx.setLineDash(dash);
  ctx.strokeStyle = MP.routeHalo;
  ctx.lineWidth = haloLineWidth;
  ctx.stroke();
  ctx.strokeStyle = MP.routeLine;
  ctx.lineWidth = routeLineWidth;
  ctx.stroke();
  ctx.restore();
}

function drawBase(ctx, width, height) {
  const gradient = ctx.createLinearGradient(0, 0, width, height);
  gradient.addColorStop(0, MP.baseFrom);
  gradient.addColorStop(1, MP.baseTo);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, width, height);

  ctx.strokeStyle = MP.baseLine;
  ctx.lineWidth = 1.2 * pixelRatio();

  if (!state.bounds) {
    const gap = 86 * pixelRatio();
    for (let x = -gap; x < width + gap; x += gap) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.bezierCurveTo(x + gap * 0.6, height * 0.28, x - gap * 0.25, height * 0.62, x + gap * 0.8, height);
      ctx.stroke();
    }
    for (let y = gap * 0.45; y < height; y += gap) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.bezierCurveTo(width * 0.25, y - gap * 0.55, width * 0.58, y + gap * 0.55, width, y - gap * 0.18);
      ctx.stroke();
    }
    return;
  }

  const worldTopLeft = screenToWorld(0, 0);
  const worldBottomRight = screenToWorld(width, height);
  const minWorldX = Math.min(worldTopLeft.x, worldBottomRight.x);
  const maxWorldX = Math.max(worldTopLeft.x, worldBottomRight.x);
  const minWorldY = Math.min(worldTopLeft.y, worldBottomRight.y);
  const maxWorldY = Math.max(worldTopLeft.y, worldBottomRight.y);

  const worldRangeX = Math.max(0.0001, state.bounds.maxX - state.bounds.minX);
  const worldRangeY = Math.max(0.0001, state.bounds.maxY - state.bounds.minY);
  const worldGap = Math.max(1, Math.min(worldRangeX, worldRangeY) / 11.5);
  const startX = Math.floor((minWorldX - worldGap) / worldGap) * worldGap;
  const endX = maxWorldX + worldGap;
  const startY = Math.floor((minWorldY - worldGap) / worldGap) * worldGap;
  const endY = maxWorldY + worldGap;

  for (let x = startX; x <= endX; x += worldGap) {
    const p0 = worldToScreen({ x, y: minWorldY - worldGap });
    const p1 = worldToScreen({ x: x + worldGap * 0.6, y: minWorldY + (maxWorldY - minWorldY) * 0.28 });
    const p2 = worldToScreen({ x: x - worldGap * 0.25, y: minWorldY + (maxWorldY - minWorldY) * 0.62 });
    const p3 = worldToScreen({ x: x + worldGap * 0.8, y: maxWorldY + worldGap });
    ctx.beginPath();
    ctx.moveTo(p0.x, p0.y);
    ctx.bezierCurveTo(p1.x, p1.y, p2.x, p2.y, p3.x, p3.y);
    ctx.stroke();
  }

  for (let y = startY; y <= endY; y += worldGap) {
    const p0 = worldToScreen({ x: minWorldX - worldGap, y });
    const p1 = worldToScreen({ x: minWorldX + (maxWorldX - minWorldX) * 0.25, y: y - worldGap * 0.55 });
    const p2 = worldToScreen({ x: minWorldX + (maxWorldX - minWorldX) * 0.58, y: y + worldGap * 0.55 });
    const p3 = worldToScreen({ x: maxWorldX + worldGap, y: y - worldGap * 0.18 });
    ctx.beginPath();
    ctx.moveTo(p0.x, p0.y);
    ctx.bezierCurveTo(p1.x, p1.y, p2.x, p2.y, p3.x, p3.y);
    ctx.stroke();
  }
}

// Atmospheric haze over the last stretch of ground before the horizon, plus a clean sky
// above it. This used to be a blanket erase of the top 38% of the canvas, masking the fact
// that a CSS-rotated bitmap ran out of pixels short of the horizon — it hid real map, and
// with an oversized canvas it erased a band that wasn't even on screen. The ground now
// reaches the true horizon, so the fade is anchored to that horizon and only ever softens
// genuinely distant ground.
function drawTiltDistanceFade(ctx, width, height) {
  if (typeof tiltActive !== "function" || !tiltActive()) return;
  const horizonY = typeof tiltHorizonCanvasY === "function" ? tiltHorizonCanvasY() : null;
  if (horizonY == null) return;

  ctx.save();
  ctx.globalCompositeOperation = "destination-out";

  // Above the horizon is sky by definition — nothing belongs there.
  if (horizonY > 0) {
    ctx.fillStyle = "rgba(0, 0, 0, 1)";
    ctx.fillRect(0, 0, width, Math.min(horizonY, height));
  }

  const fadeTop = Math.max(0, horizonY);
  const fadeBottom = Math.min(height, horizonY + height * 0.28);
  if (fadeBottom > fadeTop) {
    const gradient = ctx.createLinearGradient(0, horizonY, 0, horizonY + height * 0.28);
    gradient.addColorStop(0,    "rgba(0, 0, 0, 1)");
    gradient.addColorStop(0.45, "rgba(0, 0, 0, 0.5)");
    gradient.addColorStop(1,    "rgba(0, 0, 0, 0)");
    ctx.fillStyle = gradient;
    ctx.fillRect(0, fadeTop, width, fadeBottom - fadeTop);
  }

  ctx.restore();
}

function drawLoading(ctx) {
  ctx.fillStyle = MP.loadingText;
  ctx.font = `${24 * pixelRatio()}px system-ui`;
  ctx.fillText("Loading offline map data...", 24 * pixelRatio(), 48 * pixelRatio());
}

function drawLayer(ctx, layer) {
  const style = layer.key === "buffer" ? MP.layerBuffer : MP.layerMain;

  ctx.save();
  ctx.fillStyle = style.fill;
  ctx.strokeStyle = style.stroke;
  ctx.lineWidth = style.width * pixelRatio();

  // Same cached projection as the environment layer (projectedEnvironmentGeometry): the forest
  // boundary is detailed enough that re-projecting it every frame was the single largest piece
  // of script time in a pan.
  const view = environmentViewWorldBounds();
  for (const feature of layer.data.features) {
    const geometry = feature.geometry;
    if (!geometry || !environmentGeometryInView(geometry, view)) continue;
    for (const polygon of projectedEnvironmentGeometry(geometry).polygons) {
      ctx.beginPath();
      for (const ring of polygon) {
        const count = ring.length / 2;
        for (let index = 0; index < count; index += 1) {
          const point = environmentVertexToScreen(ring, index);
          if (index === 0) ctx.moveTo(point.x, point.y);
          else ctx.lineTo(point.x, point.y);
        }
      }
      ctx.fill("evenodd");
      ctx.stroke();
    }
  }
  ctx.restore();
}

// Every marker on the map -- a lone pin or a group -- is built by this one pass, so what is drawn
// is exactly what is tappable (findClusterHit, js/inspector.js) in the flat and the tilted view.
//
// Order of the categories: the tie-break for equal density, and the order a marker lists its
// items in.
const MARKER_TYPES = ["tree", "town-tree", "landmark", "cow", "path", "water"];
// The Community screen's own marks (js/community.js communityMapMarks) are one more category of this
// pass. They are kept out of MARKER_TYPES on purpose: that list is the categories a place can be selected
// as (pinsHiddenBySelection, findHit), and the Community screen selects none of them.
const COMMUNITY_MARKER_TYPE = "community";
const MARKER_LOOKUP_TYPES = [...MARKER_TYPES, COMMUNITY_MARKER_TYPE];
// Tap geometry only (the frozen set during a zoom fade): breathing room around the box, and the
// smallest comfortable touch target. Neither takes part in deciding what merges.
const MARKER_COLLISION_GAP_CSS_PX = 4;
const MARKER_MIN_COLLISION_SIZE_CSS_PX = 44;
// Two markers merge only when their painted rectangles overlap by more than this: just past the
// pin's own 1 CSS-px-ish outline, so pins that merely touch edges stay separate and anything that
// visibly overlaps becomes one cluster.
const MARKER_OVERLAP_THRESHOLD_CSS_PX = 2;
// Past this many items in a seed's 3x3 cell block, occupancy replaces the exact overlap count.
const MARKER_DENSITY_EXACT_LIMIT = 32;

// Grouping remembers the last build (see buildMapMarkers) so a pinch or wheel zoom does not make
// items hop between neighbouring groups or a group split and re-merge frame to frame. An item
// stays with the marker of the seed it had last time until it is clearly separated: until the gap
// between their painted rectangles exceeds this, rather than merely stops overlapping.
const MARKER_SPLIT_MARGIN_CSS_PX = 6;
// A chain of overlapping pins wider than one cell is shown as a grid of clusters, one per occupied world cell. The
// cell is a power of two in world units (so cells nest as the map zooms in), chosen so it is at least this many
// painted faces wide on screen: neighbouring faces then fit side by side with room to spare.
const CLUSTER_CELL_FACES = 4;
// Fewer clusters than this on one map is read as "too coarse": the grid is retried at half the cell width (see groupMapMarkers).
// Whether a face over a place of another cluster of its kind takes that cluster in. Off: a dense patch may be several
// clusters whose faces sit over each other's places (the footprints are cut around the faces), so the map shows its spread.
const CLUSTER_FACE_OVER_PLACE_MERGES = false;
const CLUSTER_MIN_CLUSTERS = 6;
const CLUSTER_MAX_REFINEMENTS = 2;
// Clusters are per kind: inside a cell each kind of place gets its own cluster (badge, count and coverage of only its own
// members), so the map shows where trees are dense apart from where food or shops are. A kind is a coarse group of the
// categories the face already tells apart (see clusterKindOf). Each kind has a fixed slot in a 3x3 sub-grid of the
// cell, and its cluster is anchored on the member nearest that slot's centre, so the faces of the kinds in one cell sit
// side by side. Where they still overlap (members packed into one corner), the overlapping clusters merge into one mixed
// cluster rather than paint over each other. [column, row] of the slot, trees in the middle.
const CLUSTER_KINDS = ["tree", "food", "shop", "transport", "history", "nature", "other", "community"];
const CLUSTER_KIND_SLOTS = { tree: [1, 1], food: [0, 0], shop: [2, 0], transport: [0, 2], history: [2, 2], nature: [1, 0], other: [1, 2], community: [0, 1] };
// The hue of each kind: the same colours the app already gives these categories (filterKindColor, js/categories.js: trees,
// pubs, shops, bus, plaques, cows, events and landmarks). A cluster's footprint and its badge's count chip share it, so the
// area belongs to its badge by colour.
// Which of the app's filter categories gives each kind its hue.
const CLUSTER_KIND_FILTER_KEYS = { tree: "tree", food: "pub", shop: "shops", transport: "bus", history: "plaques", nature: "cow", other: "landmark", community: "events" };
// The tree and shop greens are near twins; the shop's is shifted toward lime so their footprints, outlines and chips part.
const CLUSTER_SHOP_LIME_SHIFT = 0.45;
const CLUSTER_SHOP_LIME = [154, 205, 50];
function clusterKindHex(kind) {
  const rgb = filterKindColor(CLUSTER_KIND_FILTER_KEYS[kind]).match(/\d+/g).slice(0, 3).map(Number);
  const mixed = kind === "shop" ? rgb.map((c, i) => Math.round(c * (1 - CLUSTER_SHOP_LIME_SHIFT) + CLUSTER_SHOP_LIME[i] * CLUSTER_SHOP_LIME_SHIFT)) : rgb;
  return `#${mixed.map((c) => c.toString(16).padStart(2, "0")).join("")}`;
}
const CLUSTER_KIND_COLOURS = Object.fromEntries(CLUSTER_KINDS.map((kind) => [kind, clusterKindHex(kind)]));
// White count text must read on the chip at this contrast; the hue is darkened by this step until it does.
const CLUSTER_CHIP_CONTRAST = 4.5;
const CLUSTER_CHIP_DARKEN_STEP = 0.92;
// On the dark map a footprint's tint is lifted this far toward white; on the light map the opened cluster's outline is darkened this far toward black.
const CLUSTER_DARK_TINT_LIFT = 0.4;
const CLUSTER_LIGHT_STROKE_DARKEN = 0.75;
const _clusterChipColours = {};
// The kind's hue darkened until white count text on it reads at 4.5:1 (an orange or teal at full strength would not).
function clusterKindChipColour(kind) {
  if (_clusterChipColours[kind]) return _clusterChipColours[kind];
  const hex = CLUSTER_KIND_COLOURS[kind];
  if (!hex) return MARKER_COUNT_CHIP_COLOR;
  const channel = (c) => { const v = c / 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
  let rgb = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const contrast = () => 1.05 / (0.2126 * channel(rgb[0]) + 0.7152 * channel(rgb[1]) + 0.0722 * channel(rgb[2]) + 0.05);
  while (contrast() < CLUSTER_CHIP_CONTRAST) rgb = rgb.map((c) => Math.round(c * CLUSTER_CHIP_DARKEN_STEP));
  return (_clusterChipColours[kind] = `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})`);
}
// The footprint tint on the current map: the hue as is on the light map, lifted toward white on the dark one so a low-alpha
// area still separates from the slate ground.
let _clusterTints = { palette: null, tints: {} };
function clusterKindTint(kind) {
  const hex = CLUSTER_KIND_COLOURS[kind];
  if (!hex) return MP.footprint;
  if (MP !== MAP_PALETTE_DARK) return hex;
  if (_clusterTints.palette !== MP) _clusterTints = { palette: MP, tints: {} };
  const lift = (i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * (1 - CLUSTER_DARK_TINT_LIFT) + 255 * CLUSTER_DARK_TINT_LIFT);
  return _clusterTints.tints[kind] || (_clusterTints.tints[kind] = `rgb(${lift(1)}, ${lift(3)}, ${lift(5)})`);
}
// The opened cluster's outline colour: the tint on the dark map; on the light map the hue darkened so a hairline holds against the pale ground.
const _clusterStrokes = {};
// The light map's ground, and the contrast that outline must hold against it.
const FOOTPRINT_LIGHT_GROUND = [236, 232, 222];
const FOOTPRINT_STROKE_CONTRAST = 3;
function clusterKindStroke(kind) {
  if (MP === MAP_PALETTE_DARK) return clusterKindTint(kind);
  const hex = CLUSTER_KIND_COLOURS[kind];
  if (!hex) return MP.footprint;
  if (_clusterStrokes[kind]) return _clusterStrokes[kind];
  // The hue darkened until, blended at its own outline alpha over the ground, it holds the contrast (kind by kind: an orange
  // needs far more darkening than a slate).
  const channel = (c) => { const v = c / 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
  const luminance = (rgb) => 0.2126 * channel(rgb[0]) + 0.7152 * channel(rgb[1]) + 0.0722 * channel(rgb[2]);
  const ground = luminance(FOOTPRINT_LIGHT_GROUND);
  const holds = (rgb) => {
    const blended = rgb.map((c, i) => c * FOOTPRINT_STROKE_ALPHA + FOOTPRINT_LIGHT_GROUND[i] * (1 - FOOTPRINT_STROKE_ALPHA));
    return (ground + 0.05) / (luminance(blended) + 0.05) >= FOOTPRINT_STROKE_CONTRAST;
  };
  let rgb = [1, 3, 5].map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * CLUSTER_LIGHT_STROKE_DARKEN));
  for (let guard = 0; guard < 40 && !holds(rgb); guard++) {
    rgb = rgb.map((c) => Math.round(c * 0.94));
  }
  return (_clusterStrokes[kind] = `rgb(${rgb.join(", ")})`);
}
const _clusterKindMemo = new WeakMap();
// The kind of a place: trees (every species, veteran and added trees included), food and drink (pubs, bars, cafes,
// restaurants), shops, transport, history (plaques and historic places), nature (cows, paths and ponds), community
// marks, and "other" for every remaining landmark.
function clusterKindOf(type, item) {
  if (type === "tree" || type === "town-tree") return "tree";
  if (type === "cow" || type === "path" || type === "water") return "nature";
  if (type === COMMUNITY_MARKER_TYPE) return "community";
  let kind = _clusterKindMemo.get(item);
  if (kind) return kind;
  if (isPubCategory(item) || isCafeCategory(item) || isRestaurantCategory(item)) kind = "food";
  else if (isShopCategory(item)) kind = "shop";
  else if (isTransportCategory(item)) kind = "transport";
  else if (isPlaqueCategory(item) || isHistoryCategory(item)) kind = "history";
  else kind = "other";
  _clusterKindMemo.set(item, kind);
  return kind;
}
// The cell grid's origin in world units. Not zero: the forest straddles the Greenwich meridian, which would otherwise
// be a cell edge at every level. A constant shift keeps the cells nested.
const CLUSTER_GRID_ORIGIN = 41.1;
// Keep the previous cell level while the ideal one (log2 of the needed world width) is within this much of it, so a
// slow zoom across a power-of-two boundary does not flip every cluster back and forth.
const CLUSTER_CELL_HYSTERESIS = 0.25;
// Memory per lookup context (see markerMemoryKey): { seeds }, seeds a Map of seed item -> the items
// it held, in seed order. Replaced wholesale by every build in its context, so it never outlives
// the items.
const _markerMemory = new Map();
// Bumped whenever the memory is cleared, so a cached marker set built from the old memory is not reused.
let _markerMemoryEpoch = 0;

// A clean slate for grouping: the next build forms its groups from scratch. Called when the Nearby
// filter set changes; builds in a context whose lookup was empty also start clean.
function resetMarkerGroupMemory() {
  _markerMemory.clear();
  _markerMemoryEpoch += 1;
}

// Memory belongs to one kind of lookup, so a narrowed one (an expanded cluster's members, search
// results, a held transition) never overwrites the main map's.
function markerMemoryKey() {
  if (communityScreenOpen()) return "community";
  if (state.selectionTransition && state.selectionTransition.mapHeld) return "held";
  if (state.searchScreenOpen && state.searchHighlightResults.length) return "search";
  if (state.clusterExpanded) return "expanded";
  if (aheadViewActive()) return "ahead";
  return "main";
}

// The markers of what the map shows now: the one pass draw(), drawOverlay() and findClusterHit share.
//
// A pure pan moves every marker by the same offset and never regroups them (see buildMapMarkers), so
// on the flat main-canvas projection the last build is reused and only translated while everything
// except the viewport's tx/ty is unchanged: scale, canvas size, pixel ratio, the pin scale, the
// lookup (identity), the memory context and the memory epoch. The rotated (heading-up) and tilted
// projections move markers non-uniformly: they reuse or re-project the last build (buildRotatedOrTiltedMarkers).
//
// While marker grouping is paused (a zoom gesture, or a scale-changing camera tween or browse-origin
// slide: markerGroupingPaused, js/nav.js) nothing is built at all: no in-radius scan, no grouping,
// and nothing to tap. mapMarkersToPaint draws the frozen set instead.
let _panMarkerCache = null;
let _lastMarkerBuild = null;
// The frozen set's reusable re-projection while grouping is paused.
let _frozenPaintView = null;

// A copy of a marker array whose screenPt objects belong to the copy, so it can be rewritten in
// place every frame without touching the build it came from.
function cloneMarkersForReuse(markers) {
  return markers.map((marker) => ({ ...marker, screenPt: { x: 0, y: 0 } }));
}

// The rotated (heading-up) and tilted projections move markers non-uniformly, so they cannot be translated.
// Instead the last build is reused while nothing it depends on has changed, and while the camera keeps
// changing (a compass sweep, a tilt) it is regrouped at most every MARKER_REBUILD_MIN_MS: between rebuilds every
// marker is re-projected from its world point, so each still paints and taps where its ground is, and a trailing
// redraw regroups once the camera settles. A change of zoom or of anything that feeds the grouping rebuilds at once,
// except that a zoom ease (mapZoomEasing) is regrouped at the same throttled rate.
const MARKER_REBUILD_MIN_MS = 150;
const MARKER_PROBE_COUNT = 4;
const MARKER_REBUILD_COST_FACTOR = 4;
let _projectedMarkerCache = null;
let _projectedRebuildTimer = null;

function dropProjectedMarkerCache() {
  _projectedMarkerCache = null;
  if (_projectedRebuildTimer != null && typeof clearTimeout === "function") clearTimeout(_projectedRebuildTimer);
  _projectedRebuildTimer = null;
}

// One trailing redraw, so a camera that has stopped moving is regrouped without waiting for another input.
function armProjectedRegroup(delayMs) {
  if (_projectedRebuildTimer != null || typeof setTimeout !== "function") return;
  _projectedRebuildTimer = setTimeout(() => {
    _projectedRebuildTimer = null;
    if (typeof requestDraw === "function") requestDraw();
  }, Math.max(1, delayMs));
}

// The ease into or out of the ahead view and the heading-up zoom glide write a new zoom every frame, so like a compass sweep
// they re-project and regroup at the throttled rate. Each is cleared before its landing frame builds, which regroups at the
// final zoom. A latch left on only holds a regroup back until the throttle's trailing redraw.
function mapZoomEasing() {
  return Boolean(state.headingUpScaleEasing || (state.aheadTransition && !state.aheadTransition.anchorOnly));
}

function buildRotatedOrTiltedMarkers(lookup, toScreen, memoryKey, tilted) {
  const view = state.viewport;
  const dpr = pixelRatio();
  const emojiScale = mapEmojiScale();
  const rect = bestVisibleCanvasRect();
  const now = performance.now();
  const cache = _projectedMarkerCache;
  if (cache && cache.toScreen === toScreen && cache.tilted === tilted && cache.lookup === lookup
      && cache.memoryKey === memoryKey && cache.epoch === _markerMemoryEpoch
      && (cache.scale === view.scale || mapZoomEasing())
      && cache.dpr === dpr && cache.emojiScale === emojiScale
      && cache.width === state.canvasLogicalWidth && cache.height === state.canvasLogicalHeight
      && cache.rect.x === rect.x && cache.rect.y === rect.y
      && cache.rect.width === rect.width && cache.rect.height === rect.height) {
    const age = now - cache.builtAt;
    const young = now >= cache.builtAt && age < cache.interval;
    if (!cache.probes.length) {
      // Nothing was grouped, so there is no pin to watch move: look again once the interval is up.
      if (young) {
        armProjectedRegroup(cache.interval - age + 1);
        return cache.markers;
      }
    } else {
      // The camera is whatever places a few fixed ground points: if they land where they did, nothing moved.
      let moved = false;
      for (const probe of cache.probes) {
        const at = toScreen(probe.world);
        if (!Object.is(at.x, probe.x) || !Object.is(at.y, probe.y)) { moved = true; break; }
      }
      const current = cache.view || cache.markers;
      if (!moved && !cache.regroupDue) return current;
      if (young) {
        if (moved) {
          cache.regroupDue = true;
          const shown = cache.view || (cache.view = cloneMarkersForReuse(cache.markers));
          for (let i = 0; i < shown.length; i += 1) {
            const point = toScreen(shown[i].worldPt);
            shown[i].screenPt.x = point.x;
            shown[i].screenPt.y = point.y;
          }
          for (const probe of cache.probes) {
            const at = toScreen(probe.world);
            probe.x = at.x;
            probe.y = at.y;
          }
        }
        // Moving, or settled but the last regroup is too recent (the trailing redraw came early): ask again.
        armProjectedRegroup(cache.interval - age + 1);
        return moved ? cache.view : current;
      }
    }
  }
  const markers = buildMapMarkers(lookup, toScreen, memoryKey, tilted);
  const probes = [];
  if (markers.length) {
    const seen = new Set();
    for (let k = 0; k < MARKER_PROBE_COUNT; k += 1) {
      const index = Math.floor((k * (markers.length - 1)) / (MARKER_PROBE_COUNT - 1));
      if (seen.has(index)) continue;
      seen.add(index);
      const at = toScreen(markers[index].worldPt);
      probes.push({ world: markers[index].worldPt, x: at.x, y: at.y });
    }
  }
  // Timed from when the build finished and spaced by what it cost: a slow build (a 25k-tree lookup) is not
  // followed straight away by another.
  const builtAt = performance.now();
  _projectedMarkerCache = {
    toScreen, tilted, lookup, memoryKey, epoch: _markerMemoryEpoch, scale: view.scale, dpr, emojiScale,
    width: state.canvasLogicalWidth, height: state.canvasLogicalHeight,
    rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
    builtAt, interval: Math.max(MARKER_REBUILD_MIN_MS, MARKER_REBUILD_COST_FACTOR * Math.max(0, builtAt - now)),
    markers, probes, view: null, regroupDue: false,
  };
  return markers;
}

// --- The pins on the raised 3D town ------------------------------------------------------------------------------
//
// Loughton has 12,506 trees, and groupMapMarkers takes a phone most of a second for them. On the raised town all pins, few or many,
// are grouped here instead, by the same rules: a pin that touches no other stays by itself, pins that touch are one group, a group
// is cut along cells of the land, and no face lies over another. What makes it quick, and calm to look at:
//  - where a place is on the land is worked out once, and one matrix puts them all on the screen (map.flat and map.spread);
//  - places within an eighth of a cell of each other (a "speck") are together without being compared;
//  - only the cells in sight are looked at, and always whole ones, so a group has the same number and place wherever it is seen from;
//  - they are worked out for the view that the map is going to rest in, once, a few ms in each frame on the way there (crowdMarkers).
// A cell is this many faces wide or up to 1.4 times that, and less where the reader is nearly as near as the map goes: there a group is
// to be a few trees and no more.
const CROWD_CELL_FACES = 1;
const CROWD_STREET_FACES = 0.8;
const CROWD_STREET_NEARER = 1.25;
const CROWD_SPECKS = 8;
// In the reader's hand the groups stay as they are, unless the map has come nearer or gone further off by more than this, or the finger
// has rested for this long. Land that comes into sight meanwhile gets its own: looked for each time the map has been moved this far, in
// screens.
const CROWD_REGROUP_SCALE = 2;
const CROWD_REST_MS = 90;
const CROWD_HELD_MS = 250;
const CROWD_MORE_SCREENS = 0.25;
const CROWD_MERGE_ROUNDS = 8;
// Groups that change come up and go over this long. On a flight of the map's own the old ones go as it begins and the new ones come as it
// lands; pins that drop on to the town begin to this long before that.
const CROWD_CHANGE_MS = 180;
const CROWD_LAND_MS = 260;
// What the working out may take of one frame: more of it while the town stands still and has none of its pins yet, which is all that the reader
// waits for then.
const CROWD_PIECE_MS = 4;
const CROWD_AWAITED_MS = 16;

function crowdedLookup(lookup) { return Boolean(lookup) && !lookup.ahead; }

// Works on, until it is done or the time is up: then undefined, and the next frame carries on.
function crowdWorked(work, until = Infinity) {
  for (;;) {
    const { done, value } = work.next();
    if (done) return value;
    if (performance.now() >= until) return undefined;
  }
}

// The places of a lookup on the land: `flat` puts [lon, lat] pairs there.
function crowdField(lookup, flat) {
  const items = [], types = [], kinds = [], places = [];
  for (const type of MARKER_LOOKUP_TYPES) {
    // A trail is a line on the ground, which the 3D town leaves to the 2D map.
    if (type === "path") continue;
    for (const item of (lookup && lookup[type]) || []) {
      if (!item.point) continue;
      const { longitude, latitude } = Number.isFinite(item.longitude) && Number.isFinite(item.latitude) ? item : unprojectPoint(item.point);
      items.push(item);
      types.push(type);
      kinds.push(clusterKindOf(type, item));
      places.push([longitude, latitude]);
    }
  }
  return { lookup, size: crowdSize(lookup), items, types, kinds, icons: [], land: flat(places), grids: new Map() };
}
const crowdSize = (lookup) => MARKER_LOOKUP_TYPES.reduce((n, type) => n + ((type !== "path" && lookup && lookup[type] && lookup[type].size) || 0), 0);
// The same places as the field was made of, in whatever order: every step of the reader's makes the lookup anew.
function crowdSame(field, lookup) {
  return crowdSize(lookup) === field.size && field.items.every((item, i) => lookup[field.types[i]].has(item));
}
// The map has gone: nothing of it is held on to.
function forgetCrowd() { _crowd = null; _crowdChange = null; }

// Those places in cells 2^(step / 2) map units wide: { kind, cx, cz, members, specks }. Kept, as each step is come by again and again.
function* crowdGrid(field, step) {
  const known = field.grids.get(step);
  if (known) return known;
  const width = Math.pow(2, step / 2);
  const byKey = new Map();
  const cells = [];
  const { land, kinds } = field;
  for (let i = 0; i < field.items.length; i += 1) {
    if (i % 400 === 399) yield;
    const cx = Math.floor(land[i * 2] / width), cz = Math.floor(land[i * 2 + 1] / width);
    const key = clusterWorldCellKey(kinds[i], cx, cz);
    let cell = byKey.get(key);
    if (!cell) {
      cell = { id: cells.length, kind: kinds[i], cx, cz, members: [], specks: null, groups: new Map() };
      byKey.set(key, cell);
      cells.push(cell);
    }
    cell.members.push(i);
  }
  const centres = new Float64Array(cells.length * 2);
  cells.forEach(({ cx, cz }, k) => { centres[k * 2] = (cx + 0.5) * width; centres[k * 2 + 1] = (cz + 0.5) * width; });
  const grid = { width, cells, centres, screen: new Float64Array(centres.length), merged: new Map() };
  field.grids.set(step, grid);
  return grid;
}

// The specks of a cell, each { id, members }, and where they are on the land. Made when the cell first comes into sight.
function crowdSpecks(field, grid, cell) {
  if (cell.specks) return cell.specks;
  const fine = grid.width / CROWD_SPECKS;
  const { land } = field;
  const byKey = new Map();
  for (const i of cell.members) {
    const key = Math.floor(land[i * 2 + 1] / fine - cell.cz * CROWD_SPECKS) * CROWD_SPECKS + Math.floor(land[i * 2] / fine - cell.cx * CROWD_SPECKS);
    const speck = byKey.get(key);
    if (speck) speck.members.push(i); else byKey.set(key, { id: byKey.size, members: [i], x: 0, y: 0 });
  }
  cell.specks = [...byKey.values()];
  cell.land = new Float64Array(cell.specks.length * 2);
  for (const { id, members } of cell.specks) {
    for (const i of members) {
      cell.land[id * 2] += land[i * 2] / members.length;
      cell.land[id * 2 + 1] += land[i * 2 + 1] / members.length;
    }
  }
  cell.screen = new Float64Array(cell.land.length);
  return cell.specks;
}

// One group of a crowd, or one pin: which places it holds and the one it stands on, the nearest to the middle of them.
function crowdGroup(field, members, kind) {
  const { land } = field;
  let x = 0, z = 0;
  for (const i of members) { x += land[i * 2]; z += land[i * 2 + 1]; }
  x /= members.length;
  z /= members.length;
  let anchor = members[0], least = Infinity;
  for (const i of members) {
    const far = (land[i * 2] - x) ** 2 + (land[i * 2 + 1] - z) ** 2;
    if (far < least) { least = far; anchor = i; }
  }
  return { members, kind, anchor, first: members[0], marker: null };
}

// What is painted for it, made once.
function crowdMarker(field, group) {
  if (group.marker) return group.marker;
  const items = group.members.map((i) => field.items[i]);
  const itemsByType = {};
  for (const i of group.members) (itemsByType[field.types[i]] || (itemsByType[field.types[i]] = [])).push(field.items[i]);
  const types = Object.keys(itemsByType);
  // Trees of two sorts have the tree on their face (collapseMixedTreeKinds): no need to look at thousands more of them.
  if (types.every((type) => type === "tree" || type === "town-tree")) {
    const sorts = new Set();
    for (const i of group.members) {
      sorts.add(field.icons[i] || (field.icons[i] = markerItemIconSrc(field.types[i], field.items[i])));
      if (sorts.size < 2) continue;
      _clusterKindsMemo.set(itemsByType, { byCategory: [{ total: items.length, kinds: [{ key: "tree:mixed", src: iconPath("tree"), count: items.length, itemType: "tree" }] }] });
      break;
    }
  }
  group.marker = {
    items, itemsByType, itemType: types.length > 1 ? "_mega" : types[0], kind: group.kind,
    screenPt: { x: 0, y: 0 }, worldPt: field.items[group.anchor].point, cellWidth: 0, crowd: true,
  };
  return group.marker;
}

function crowdFaces(nearer) { return nearer < CROWD_STREET_NEARER ? CROWD_STREET_FACES : CROWD_CELL_FACES; }

// The groups and pins of the part of a crowd that is in sight. `view`: { spread, scale: pixels to a map unit, lean: how much of its
// depth the land keeps, nearer: how many times nearer the map still goes, lone: the scale of a lone pin, width, height }, in CSS
// pixels, and `step` where the cells are to be those of another view. `step`: the cells that are in use, kept while they nearly fit. Returns { step, groups: [{ members, anchor, kind, count }] }.
function groupCrowd(field, view, step = null) { return crowdWorked(crowdGroups(field, view, step)); }
function* crowdGroups(field, view, step = null) {
  const faces = crowdFaces(view.nearer);
  const wide = MARKER_REACH_X + MARKER_PIN_K * 1.2;
  const ideal = 2 * Math.log2(Math.max(wide, MARKER_REACH_Y / Math.max(0.3, view.lean)) * faces / view.scale);
  const keeps = Number.isFinite(step) && step >= ideal - CLUSTER_CELL_HYSTERESIS && step <= ideal + 1 + CLUSTER_CELL_HYSTERESIS;
  const now = view.step ?? (keeps ? step : Math.ceil(ideal));
  const grid = yield* crowdGrid(field, now);
  const middles = view.spread(grid.centres, grid.screen);
  const { lone } = view;
  const threshold = MARKER_OVERLAP_THRESHOLD_CSS_PX;
  const touch = (a, b) => markerPaintedDepth(a.x, a.y, lone, 1, b.x, b.y, lone, 1, threshold) > threshold;
  // As far round the screen as a cell can reach into it from, and the face of its group.
  const reach = grid.width * view.scale * 1.5 + wide;
  const found = [];
  for (const cell of grid.cells) {
    const [x, y] = [middles[cell.id * 2], middles[cell.id * 2 + 1]];
    if (!(x > -reach && x < view.width + reach && y > -reach && y < view.height + reach)) continue;
    yield;
    const specks = crowdSpecks(field, grid, cell);
    const at = view.spread(cell.land, cell.screen);
    for (const speck of specks) { speck.x = at[speck.id * 2]; speck.y = at[speck.id * 2 + 1]; }
    // Which of them touch, as pins, whether straight or by way of others.
    for (let left = specks; left.length;) {
      const part = [left[0]];
      left = left.slice(1);
      for (let k = 0; k < part.length && left.length; k += 1) left = left.filter((speck) => !touch(part[k], speck) || !part.push(speck));
      const key = part.length === specks.length ? "all" : part.map(({ id }) => id).sort((a, b) => a - b).join();
      let group = cell.groups.get(key);
      if (!group) {
        group = crowdGroup(field, part.length === specks.length ? cell.members : part.flatMap(({ members }) => members), cell.kind);
        Object.assign(group, { id: `${cell.id}/${key}`, specks: part });
        cell.groups.set(key, group);
      }
      found.push(group);
    }
  }
  return { step: now, groups: yield* crowdApart(field, grid, found, view) };
}

// A group whose face would lie over another's stands on another of its places instead, the nearest that is clear of them all. Null
// where there is none.
function crowdAside(field, grid, mark, stand, view) {
  const far = (speck) => Math.hypot(speck.x - mark.x, speck.y - mark.y);
  for (const speck of mark.group.specks.slice().sort((a, b) => far(a) - far(b))) {
    const { x, y } = speck;
    if (stand.some((other) => markerPaintedDepth(x, y, 1, mark.count, other.x, other.y, other.count > 1 ? 1 : view.lone, other.count, 0) > 0)) continue;
    const id = `${mark.group.id}@${speck.id}`;
    let group = grid.merged.get(id);
    if (!group) {
      group = { ...mark.group, anchor: speck.members[0], specks: null, id, marker: null };
      group.marker = { ...crowdMarker(field, mark.group), screenPt: { x: 0, y: 0 }, worldPt: field.items[group.anchor].point };
      grid.merged.set(id, group);
    }
    return { ...mark, group, x, y };
  }
  return null;
}

// Those groups with no face over another: the largest stay where they are, and one that would lie over a larger one steps aside, or is
// part of it.
function* crowdApart(field, grid, found, view) {
  const threshold = MARKER_OVERLAP_THRESHOLD_CSS_PX;
  const land = new Float64Array(found.length * 2);
  const place = (list) => {
    list.forEach((group, k) => { land[k * 2] = field.land[group.anchor * 2]; land[k * 2 + 1] = field.land[group.anchor * 2 + 1]; });
    const at = view.spread(land.subarray(0, list.length * 2), new Float64Array(list.length * 2));
    return list.map((group, k) => ({ group, x: at[k * 2], y: at[k * 2 + 1], count: group.members.length, with: null }))
      .filter(({ x, y }) => Number.isFinite(x) && Number.isFinite(y));
  };
  let list = found;
  for (let round = 0; round < CROWD_MERGE_ROUNDS; round += 1) {
    const stand = [];
    let merged = false;
    for (const mark of place(list).sort((a, b) => b.count - a.count || a.group.first - b.group.first)) {
      yield;
      let over = null, deep = threshold;
      const unit = mark.count > 1 ? 1 : view.lone;
      for (const other of stand) {
        const depth = markerPaintedDepth(mark.x, mark.y, unit, mark.count, other.x, other.y, other.count > 1 ? 1 : view.lone, other.count, threshold);
        if (depth > deep) { deep = depth; over = other; }
      }
      const aside = over && mark.count > 1 && mark.group.specks ? crowdAside(field, grid, mark, stand, view) : null;
      if (aside || !over) { stand.push(aside || mark); continue; }
      (over.with || (over.with = [])).push(mark.group);
      merged = true;
    }
    list = stand.map((mark) => {
      if (!mark.with) return mark.group;
      const parts = [mark.group, ...mark.with];
      const id = parts.map((part) => part.id).join("+");
      let group = grid.merged.get(id);
      if (!group) {
        // It stays on the place that the largest of them stands on.
        const kinds = new Map();
        for (const part of parts) kinds.set(part.kind, (kinds.get(part.kind) || 0) + part.members.length);
        const members = parts.flatMap((part) => part.members);
        const [kind, most] = [...kinds].sort((a, b) => b[1] - a[1])[0];
        group = { members, kind: most >= members.length * CLUSTER_DOMINANT_SHARE ? kind : "_mixed", anchor: mark.group.anchor, first: mark.group.first, marker: null, id };
        grid.merged.set(id, group);
      }
      return group;
    });
    if (!merged) break;
  }
  return list;
}

// The pins on the raised town now: { map, field, set, job }, `set` being what is painted: { markers, land, screen, field, key, size, scale },
// its markers, where they stand on the land and which view they are the groups of (`key`, null while they are only some of them). `job`:
// the groups of another view, being worked out, and once they are (`job.set`) for as long as they are not due. `change`: what is coming
// and what is going since they last changed.
let _crowd = null;
let _crowdChange = null;

// The groups of the pins, and how they change without being restless:
//  - the map is on its way by itself (a tap on a group, a place that is left, the pill): the view it ends in is known (map.ahead), so the
//    groups are those of that view. The old ones that are not among them go as it begins, and the new ones come as it lands;
//  - it is in the reader's hand, or gliding: they stay as they are and keep to their places, and land that comes into sight gets its own;
//  - it is at rest: those of the view it rests in, however the reader came to it.
function crowdMarkers(lookup) {
  const s = placesMap3d;
  const { map } = s;
  const { lens, ahead } = map;
  const now = performance.now();
  if (_crowd && _crowd.map === map && _crowd.field.lookup !== lookup && crowdSame(_crowd.field, lookup)) _crowd.field.lookup = lookup;
  if (!_crowd || _crowd.map !== map || _crowd.field.lookup !== lookup) {
    _crowd = { map, field: crowdField(lookup, map.flat), set: _crowd && _crowd.map === map ? _crowd.set : null, job: null, at: "", since: now };
  }
  const crowd = _crowd;
  const { field } = crowd;
  const dpr = pixelRatio();
  const lone = mapEmojiScale();
  const size = `${state.canvasLogicalWidth},${state.canvasLogicalHeight},${dpr},${lone.toFixed(2)}`;
  if (lens.key !== crowd.at) Object.assign(crowd, { at: lens.key, since: now });
  const view = ahead || lens;
  const isOf = (set) => Boolean(set) && set.field === field && set.size === size;
  // They have just come on to the town: what stood there before is not to be seen again, unless it is what is wanted.
  if (s.fresh) {
    s.fresh = false;
    if (!isOf(crowd.set) || crowd.set.key !== view.key) crowd.set = null;
  }
  // Pins that drop on to the town do so as it lands, not while it is still on its way.
  if (ahead && s.dropAt > now) s.dropAt = Math.max(s.dropAt, now + ahead.left - CROWD_LAND_MS);
  const busy = !ahead && (lens.moving || s.fingers.size > 0) && now - crowd.since < CROWD_HELD_MS;
  const near = (scale) => scale / lens.scale < CROWD_REGROUP_SCALE && lens.scale / scale < CROWD_REGROUP_SCALE;
  const held = busy && isOf(crowd.set) && near(crowd.set.scale);
  const begin = (more) => {
    const seen = { ...view, lone, step: more ? crowd.set.step : null, width: state.canvasLogicalWidth / dpr, height: state.canvasLogicalHeight / dpr };
    crowd.job = { key: view.key, field, size, scale: view.scale, more, set: null, work: crowdWork(field, seen, size) };
  };
  if (held) {
    if (crowd.job && !crowd.job.more) crowd.job = null;
    const { at } = crowd.set;
    const gone = Math.hypot(lens.at[0] - at[0], lens.at[1] - at[1]) * lens.scale;
    if (!crowd.job && gone > Math.min(state.canvasLogicalWidth, state.canvasLogicalHeight) / dpr * CROWD_MORE_SCREENS) begin(true);
    armProjectedRegroup(CROWD_REST_MS);
  } else if (isOf(crowd.set) && crowd.set.key === view.key) crowd.job = null;
  else if (!isOf(crowd.job) || crowd.job.more || (crowd.job.key !== view.key && !(busy && near(crowd.job.scale)))) begin(false);
  const { job } = crowd;
  const piece = crowd.set || ahead || busy ? CROWD_PIECE_MS : CROWD_AWAITED_MS;
  if (job && !job.set) job.set = crowdWorked(job.work, prefersReducedMotion() ? Infinity : performance.now() + piece) || null;
  if (job && job.set) {
    if (job.more) {
      crowd.set = moreCrowd(crowd.set, job.set);
      crowd.job = null;
    } else if (ahead && crowd.set && ahead.left > CROWD_CHANGE_MS) {
      if (crowd.set.key !== null) crowd.set = lessCrowd(crowd.set, job.set);
    } else {
      if (crowd.set) changeCrowd(crowd.set, job.set);
      // They were not there yet when they were to begin to drop.
      else if (s.dropAt && s.dropAt < now) s.dropAt = now;
      crowd.set = job.set;
      crowd.job = null;
    }
  }
  if (!crowd.set) return [];
  putCrowd(crowd.set, map, dpr);
  return crowd.set.markers;
}

// Whether there is more to do in the next frame.
function crowdWorking() { return Boolean(_crowd && _crowd.job && !_crowd.job.set); }

// The set of one view, in pieces: its groups, and then what each has to work out for its face, which for thousands of trees takes a while.
function* crowdWork(field, view, size) {
  const { step, groups } = yield* crowdGroups(field, view);
  const land = new Float64Array(groups.length * 2);
  const markers = [];
  for (const [k, group] of groups.entries()) {
    yield;
    land[k * 2] = field.land[group.anchor * 2];
    land[k * 2 + 1] = field.land[group.anchor * 2 + 1];
    const marker = crowdMarker(field, group);
    if (group.members.length > 1) {
      clusterKindsByCategory(marker);
      yield;
      clusterHasHighValueTree(marker);
    }
    markers.push(marker);
  }
  return { field, key: view.key, size, step, scale: view.scale, at: view.at, markers, cells: groups.map(crowdCells), land, screen: new Float64Array(land.length) };
}
// The cells that a group is made of.
function crowdCells({ id }) { return id.split("+").map((part) => parseInt(part, 10)); }

// Some of a set: those of its markers that `keeps` says.
function someCrowd(set, keeps, rest) {
  const on = set.markers.flatMap((marker, k) => (keeps(marker, k) ? [k] : []));
  return { ...set, ...rest, markers: on.map((k) => set.markers[k]), cells: on.map((k) => set.cells[k]), land: Float64Array.from(on.flatMap((k) => [set.land[k * 2], set.land[k * 2 + 1]])), screen: new Float64Array(on.length * 2) };
}
// What stands on the same place in another set, a group where a group is and a pin where a pin is.
function crowdStands({ markers }) {
  const on = new Map(markers.map((marker) => [marker.worldPt, marker.items.length > 1]));
  return (marker) => on.get(marker.worldPt) === marker.items.length > 1;
}
// The map has set off: those that are not in the set it is going to go now.
function lessCrowd(set, next) {
  const stands = crowdStands(next);
  const going = set.markers.filter((marker) => !stands(marker));
  _crowdChange = going.length ? { at: performance.now(), coming: new Set(), going: { markers: cloneMarkersForReuse(going) } } : null;
  return someCrowd(set, stands, { key: null });
}
// The map has been moved on: those of the land that has come into sight since, beside the ones that stand there, which stay as they are.
function moreCrowd(set, seen) {
  const known = new Set(set.cells.flat());
  const more = someCrowd(seen, (_, k) => !seen.cells[k].some((cell) => known.has(cell)));
  if (more.markers.length) _crowdChange = { at: performance.now(), coming: new Set(more.markers), going: { markers: [] } };
  const land = Float64Array.from([...set.land, ...more.land]);
  return { ...set, key: null, at: seen.at, markers: [...set.markers, ...more.markers], cells: [...set.cells, ...more.cells], land, screen: new Float64Array(land.length) };
}

// Its markers where the camera sees them now.
function putCrowd(set, map, dpr) {
  const at = map.spread(set.land, set.screen);
  set.markers.forEach((marker, k) => { marker.screenPt.x = at[k * 2] * dpr; marker.screenPt.y = at[k * 2 + 1] * dpr; });
}

// A group or a pin that stands on the same place as before stays as it is. The others come up softly as those that they take the
// place of go.
function changeCrowd(before, now) {
  _crowdChange = null;
  if (prefersReducedMotion()) return;
  const [stood, stands] = [crowdStands(before), crowdStands(now)];
  const coming = new Set(now.markers.filter((marker) => !stood(marker)));
  const going = before.markers.filter((marker) => !stands(marker));
  if (coming.size || going.length) _crowdChange = { at: performance.now(), coming, going: { markers: cloneMarkersForReuse(going) } };
}

// That change, how much of it there has been, or null once it is over.
function crowdChanging() {
  if (!_crowdChange) return null;
  const share = (performance.now() - _crowdChange.at) / CROWD_CHANGE_MS;
  if (share >= 1) _crowdChange = null;
  return _crowdChange && { ..._crowdChange, share: easeOutCubic(Math.max(0, share)) };
}

function buildActiveMapMarkers(toScreen, tilted = false) {
  if (markerGroupingPaused()) return [];
  const lookup = activeIconLookup();
  if (_aheadTap && _aheadTap.lookup === lookup) return _aheadTap.markers;
  if (typeof placesMapToScreen === "function" && toScreen === placesMapToScreen && crowdedLookup(lookup)) return (_lastMarkerBuild = crowdMarkers(lookup));
  const memoryKey = markerMemoryKey();
  // The pins are sized for the set being drawn, so a set held on the map during a change keeps its size.
  easeAheadPinScale(lookup);
  const view = state.viewport;
  const translatable = toScreen === worldToScreen && !tilted && !tiltActive() && !flatProjectionFrame().rotating
    && !mapZoomEasing();
  if (!translatable) {
    _panMarkerCache = null;
    return (_lastMarkerBuild = buildRotatedOrTiltedMarkers(lookup, toScreen, memoryKey, tilted));
  }
  dropProjectedMarkerCache();
  const dpr = pixelRatio();
  const emojiScale = mapEmojiScale();
  const cache = _panMarkerCache;
  if (cache && cache.lookup === lookup && cache.memoryKey === memoryKey && cache.epoch === _markerMemoryEpoch
      && cache.scale === view.scale && cache.dpr === dpr && cache.emojiScale === emojiScale
      && cache.width === state.canvasLogicalWidth && cache.height === state.canvasLogicalHeight) {
    const dx = view.tx - cache.tx;
    const dy = view.ty - cache.ty;
    if (!dx && !dy) return (_lastMarkerBuild = cache.markers);
    // One reused array per build, rewritten in place: a pan frame allocates no marker objects.
    const panned = cache.panned || (cache.panned = cloneMarkersForReuse(cache.markers));
    for (let i = 0; i < panned.length; i += 1) {
      const from = cache.markers[i].screenPt;
      panned[i].screenPt.x = from.x + dx;
      panned[i].screenPt.y = from.y + dy;
    }
    return (_lastMarkerBuild = panned);
  }
  const markers = buildMapMarkers(lookup, toScreen, memoryKey, tilted);
  _panMarkerCache = {
    lookup, memoryKey, epoch: _markerMemoryEpoch, scale: view.scale, dpr, emojiScale,
    width: state.canvasLogicalWidth, height: state.canvasLogicalHeight,
    tx: view.tx, ty: view.ty, markers,
  };
  return (_lastMarkerBuild = markers);
}

// --- Zoom-gesture and transition pins ----------------------------------------------------------------------------
//
// While marker grouping is paused (markerGroupingPaused, js/nav.js) nothing is calculated, and the set that
// was on screen stays painted, re-projected each frame so it stays on its ground. The fresh set replaces it
// when the pause ends. Only a pause with no set to hold reveals the new one with a fade.
// Below one 8-bit alpha step a pin cannot be seen: it is not painted at all.
const PIN_ALPHA_VISIBLE_MIN = 1 / 255;
const ZOOM_PIN_REVEAL_MS = 220;
const _mapPinFade = { value: 1, from: 1, to: 1, startedAt: 0, duration: 0 };

function mapPinFadeOpacity(now = performance.now()) {
  const fade = _mapPinFade;
  if (!fade.duration) return fade.to;
  const t = clamp((now - fade.startedAt) / fade.duration, 0, 1);
  const eased = fade.to > fade.from ? easeOutCubic(t) : t;
  return fade.from + (fade.to - fade.from) * eased;
}

// Where the shared pin opacity is heading.
function mapPinFadeTarget() {
  return _mapPinFade.to;
}

function mapPinFadeInProgress(now = performance.now()) {
  return _mapPinFade.duration > 0 && now - _mapPinFade.startedAt < _mapPinFade.duration;
}

// Aims the shared pin opacity at `to`. The duration scales with the distance still to cover, so a
// reversal mid-fade keeps its speed instead of restarting a full-length fade.
function fadeMapPinsTo(to, fullDurationMs, now = performance.now()) {
  const current = mapPinFadeOpacity(now);
  const duration = fullDurationMs * Math.abs(to - current);
  if (typeof prefersReducedMotion === "function" && prefersReducedMotion() || !(duration > 0)) {
    Object.assign(_mapPinFade, { value: to, from: to, to, startedAt: now, duration: 0 });
  } else {
    Object.assign(_mapPinFade, { value: current, from: current, to, startedAt: now, duration });
  }
  if (typeof requestDraw === "function") requestDraw();
}

// True when the last build has pins in it: what a pause keeps on screen.
function mapPinsHeld() {
  return Boolean(_lastMarkerBuild && _lastMarkerBuild.length);
}

// Past this many held pins (a zoom out from deep in a dense patch) a pause holds only those on or near the screen:
// every held pin is painted on every frame of the gesture. The set that replaces them when it ends brings the rest.
const MARKER_HELD_LIMIT = 300;
const MARKER_HELD_NEAR_CSS_PX = 100;

// The pins a pause holds, chosen on its first painted frame from where the camera then puts them.
function heldPinsFrom(build, toScreen) {
  if (build.length <= MARKER_HELD_LIMIT) return cloneMarkersForReuse(build);
  const pad = MARKER_HELD_NEAR_CSS_PX * pixelRatio();
  return cloneMarkersForReuse(build.filter((marker) => isNearCanvas(toScreen(marker.worldPt), pad)));
}

// The held pins as their own set, for a selection made during a pause to hand to its exit (drawSelectionExitMarkers).
function heldPinsSnapshot() {
  if (!mapPinsHeld()) return null;
  const painted = _frozenPaintView && !_frozenPaintView.stale && _frozenPaintView.source === _lastMarkerBuild;
  return cloneMarkersForReuse(painted ? _frozenPaintView.markers : _lastMarkerBuild);
}

// The ahead view is taking over from the ring's pins and clusters, or handing back to them: the set on screen fades out,
// then the other fades in.
const AHEAD_PIN_SWAP_MS = 160;
let _aheadPinSwapAt = null;
function aheadPinSwapHolds() {
  return _aheadPinSwapAt != null && performance.now() < _aheadPinSwapAt;
}

function beginAheadPinSwap() {
  if (!mapPinsHeld()) return;
  _aheadPinSwapAt = performance.now() + AHEAD_PIN_SWAP_MS;
  beginMarkerPause("ahead");
  fadeMapPinsTo(0, AHEAD_PIN_SWAP_MS);
  setTimeout(requestDraw, AHEAD_PIN_SWAP_MS + 1);
}

// The size of the pins: AHEAD_PIN_SCALE of the usual while the ahead view's finds are drawn, eased between the two.
const _aheadPinScale = { from: 1, to: 1, startedAt: 0, duration: 0 };
function aheadPinScale(now = performance.now()) {
  const { from, to, startedAt, duration } = _aheadPinScale;
  if (!duration || now - startedAt >= duration) return to;
  return from + (to - from) * easeOutCubic(Math.max(0, now - startedAt) / duration);
}

function aheadPinScaleEasing(now = performance.now()) {
  return _aheadPinScale.duration > 0 && now - _aheadPinScale.startedAt < _aheadPinScale.duration;
}

function easeAheadPinScale(lookup) {
  const to = lookup.ahead ? AHEAD_PIN_SCALE : 1;
  // With no pins to size (a selected place) the last size stands: it is the one the outgoing pins leave at.
  if (_aheadPinScale.to === to || !MARKER_LOOKUP_TYPES.some((type) => lookup[type] && lookup[type].size)) return;
  Object.assign(_aheadPinScale, {
    from: aheadPinScale(), to, startedAt: performance.now(), duration: prefersReducedMotion() ? 0 : AHEAD_PIN_SCALE_MS,
  });
  requestDraw();
}

function revealMapPinsAfterZoom() {
  // Merges and splits caused by the zoom itself are not worth animating on top of the reveal.
  settleClusterJoinAnimations();
  if (!mapPinsHeld()) fadeMapPinsTo(0, 0);
  fadeMapPinsTo(1, ZOOM_PIN_REVEAL_MS);
}

// The markers draw()/drawOverlay() paint: normally the current build; while grouping is paused, the
// frozen last build re-projected through the live camera.
function mapMarkersToPaint(toScreen, tilted) {
  // They are on the raised 3D town, not on the 2D map that it comes up out of.
  if (typeof placesMapPinned === "function" && (placesMapPinned() || placesMapBare()) && toScreen !== placesMapToScreen) return [];
  const markers = builtMarkersToPaint(toScreen, tilted);
  // A place whose monument stands on the raised 3D town has no pin under it (js/places-map.js).
  return pinSpreadSync(typeof placesMapPins === "function" ? placesMapPins(markers) : markers, toScreen);
}

// An opened group that no zoom can part (two trees at one spot) is spread round the spot as pins of its own, each on a thin
// line to the spot (spec-data-rendering.md "A group that cannot be parted"). They are real buttons, over the map. A larger
// one stays one pin, with its list in the panel.
const PIN_SPREAD_MAX = 8;
// As near as the raised 3D town goes (nearer(), places-map/src/map.js).
const PIN_SPREAD_NEAREST = 1.06;
let _pinSpread = null;
// The pin a place was opened from: focus goes back to it when the spread comes back.
let _pinSpreadOpened = null;
const _pinNeverParts = new WeakMap();
// Whether the members stay one pin at the closest that the flat map goes.
function pinsNeverPart(group) {
  if (!_pinNeverParts.has(group)) {
    const scale = state.viewport.scale;
    _pinNeverParts.set(group, group.items.length > 1 && clusterSplitScale(group, scale, Math.max(scale, clusterTapScaleCeiling())) === null);
  }
  return _pinNeverParts.get(group);
}
// Whether no tap can part this group by coming nearer.
function pinSpreadHeld(group) {
  return pinsNeverPart(group) || (typeof placesMapPinned === "function" && placesMapPinned() && placesMap3d.map.lens?.nearer < PIN_SPREAD_NEAREST);
}
// Back to the one pin, with the group's list still up. A tap on it spreads them again.
function pinSpreadFold() {
  if (!_pinSpread || _pinSpread.folded) return false;
  _pinSpread.folded = true;
  _pinSpread.element.hidden = true;
  requestDraw();
  return true;
}
function pinSpreadShown() { return Boolean(_pinSpread && !_pinSpread.folded); }
function pinSpreadHide() {
  _pinSpread?.element?.remove();
  _pinSpread = null;
}
// Takes the group's one pin off the canvas while its members stand spread.
function pinSpreadSync(markers, toScreen) {
  const group = state.clusterExpanded;
  const marker = group && markers.length === 1 ? markers[0] : null;
  if (!marker || marker.items.length !== group.items.length || group.items.length > PIN_SPREAD_MAX
      || !isOverviewScreenActive() || !pinSpreadHeld(group)) {
    // A frame with no pins at all (held back during a move) says nothing about the group.
    if (!group || !isOverviewScreenActive() || markers.length) pinSpreadHide();
    return markers;
  }
  if (_pinSpread?.group !== group) {
    pinSpreadHide();
    _pinSpread = { group, folded: false, element: pinSpreadElement(marker) };
    els.overlayCanvas.after(_pinSpread.element);
    _pinSpread.returnTo = _pinSpreadOpened;
    _pinSpreadOpened = null;
  }
  if (_pinSpread.folded) return markers;
  const dpr = pixelRatio();
  // Both offsets are read before either is written, so the page is laid out once.
  const { offsetLeft, offsetTop } = els.overlayCanvas;
  _pinSpread.element.style.left = `${offsetLeft + marker.screenPt.x / dpr}px`;
  _pinSpread.element.style.top = `${offsetTop + marker.screenPt.y / dpr}px`;
  if (_pinSpread.returnTo) {
    const key = _pinSpread.returnTo;
    _pinSpread.returnTo = null;
    [..._pinSpread.element.querySelectorAll("button")].find((button) => button.dataset.key === key)?.focus({ preventScroll: true });
  }
  return [];
}
function pinSpreadElement(marker) {
  const members = MARKER_LOOKUP_TYPES.flatMap((type) => (marker.itemsByType[type] || []).map((item) => ({ type, item })));
  const root = uiEl("div", "pin-spread");
  root.setAttribute("role", "group");
  root.setAttribute("aria-label", `${members.length} places at this spot`);
  // Two go left and right; more go round from the top.
  const from = members.length === 2 ? 180 : -90;
  const radius = members.length > 4 ? 76 : 52;
  const names = members.map(nearestEntryName);
  members.forEach(({ type, item }, i) => {
    // Two of one name (trees of one species) are numbered.
    const same = names.filter((name) => name === names[i]).length;
    const number = names.slice(0, i + 1).filter((name) => name === names[i]).length;
    const angle = from + (i * 360) / members.length;
    const turn = (angle * Math.PI) / 180;
    const line = uiEl("span", "pin-spread-line");
    line.style.width = `${radius}px`;
    line.style.transform = `rotate(${angle}deg)`;
    const button = uiEl("button", "pin-spread-pin");
    button.type = "button";
    button.setAttribute("aria-label", same > 1 ? `${names[i]}, ${number} of ${same}` : names[i]);
    button.dataset.key = nearestEntryKey({ type, item });
    button.style.setProperty("--pin-x", `${Math.round(Math.cos(turn) * radius)}px`);
    button.style.setProperty("--pin-y", `${Math.round(Math.sin(turn) * radius)}px`);
    const icon = uiEl("img", "pin-spread-icon");
    icon.src = markerItemIconSrc(type, item);
    icon.alt = "";
    button.append(icon);
    button.addEventListener("click", () => {
      _pinSpreadOpened = button.dataset.key;
      openMapHit({ type, item });
    });
    root.append(line, button);
  });
  return root;
}

function builtMarkersToPaint(toScreen, tilted) {
  // The forest-wide towns map shows the towns alone: no place pins, thumbnails or clusters.
  // Pins that leave the screen here are forgotten, so a later pause cannot bring them back.
  if (state.townChoosing) { _lastMarkerBuild = null; return []; }
  // A walk's own page shows its route and checkpoints (drawn by drawWalkRoute), plus only the categories the reader has turned on
  // there. Those are kept apart from the overview filters: none is on by default, and the overview filters are restored after.
  if (state.selected && state.selected.type === "walk") {
    if (!walkPageFilterKeys.length) { _lastMarkerBuild = null; return []; }
    if (!markerGroupingPaused()) {
      const saved = state.overviewFilters;
      state.overviewFilters = walkPageFilterKeys.slice();
      try { return buildActiveMapMarkers(toScreen, tilted); } finally { state.overviewFilters = saved; }
    }
  }
  if (!markerGroupingPaused()) {
    // The next pause chooses its held set afresh: a pan rewrites the same array in place.
    if (_frozenPaintView) _frozenPaintView.stale = true;
    return buildActiveMapMarkers(toScreen, tilted);
  }
  if (!_lastMarkerBuild || framePinFade() < PIN_ALPHA_VISIBLE_MIN) return [];
  if (!_frozenPaintView || _frozenPaintView.stale || _frozenPaintView.source !== _lastMarkerBuild) {
    _frozenPaintView = { source: _lastMarkerBuild, markers: heldPinsFrom(_lastMarkerBuild, toScreen), stale: false };
  }
  const painted = _frozenPaintView.markers;
  for (let i = 0; i < painted.length; i += 1) {
    const point = toScreen(painted[i].worldPt);
    painted[i].screenPt.x = point.x;
    painted[i].screenPt.y = point.y;
  }
  return painted;
}

// True when a tap lands on a marker that is still painted while a programmatic transition
// holds the old set. Nothing is tappable then (the set is about to be replaced), but the tap
// must not be read as open ground either: handleMapClick swallows it, so an impatient double-tap on
// a badge cannot move the Nearby anchor out from under the move already in flight. A tap on
// ground with no painted marker is an ordinary open-ground tap.
function tapLandsOnFrozenPaintedMarker(screen) {
  // The press itself ends the pause (it stops the glide), so a tap whose press began under the pause counts too.
  if (!(programmaticMarkerPauseActive() || (tapStartedWhileMarkersPaused() && !markerGroupingPaused())) || !_frozenPaintView) return false;
  if (_frozenPaintView.source !== _lastMarkerBuild || mapPinFadeOpacity() < PIN_ALPHA_VISIBLE_MIN) return false;
  const dpr = pixelRatio();
  const box = markerCollisionBox(dpr, 1);
  for (const marker of _frozenPaintView.markers) {
    const { x, y } = marker.screenPt;
    if (screen.x >= x - box.left && screen.x <= x + box.right && screen.y >= y - box.top && screen.y <= y) return true;
    // A cluster's face and count chip reach further than a lone pin's box: a tap anywhere on what is painted counts.
    if (marker.items.length > 1) {
      const face = clusterMarkerRect(x, y, marker.items.length, dpr, 1);
      if (screen.x >= face.left && screen.x <= face.right && screen.y >= face.top && screen.y <= face.bottom) return true;
    }
  }
  return false;
}

// A touch-sized box at the anchor, used only to tap a marker still painted during a pause
// (tapLandsOnFrozenPaintedMarker). It plays no part in grouping: merging uses the painted rectangle
// (markerShapeRect).
function markerCollisionBox(dpr, scale = 1) {
  const left = markerCollisionLeft(dpr, scale);
  const right = markerCollisionRight(dpr, scale);
  return {
    left,
    right,
    top: markerCollisionTop(dpr, scale),
    width: left + right,
    height: markerCollisionTop(dpr, scale),
  };
}

// The count-100 badge is the conservative collision shape. Keep these calculations numeric in
// the per-item path: clusterMarkerRect/clusterBadgeGeometry return several short-lived objects,
// and buildMapMarkers runs on every animation frame.
function markerCollisionUnit(dpr, scale) {
  return dpr * scale;
}

function markerCollisionRadius(dpr, scale) {
  const unit = markerCollisionUnit(dpr, scale);
  return MAP_PNG_ICON_SIZE * MAP_ICON_SCALE_UNSELECTED * unit * 0.32;
}

function markerCollisionFloorExtra(dpr, scale) {
  const unit = markerCollisionUnit(dpr, scale);
  const radius = markerCollisionRadius(dpr, scale);
  const rawWidth = radius * 2.4 + 10 * unit + MARKER_COLLISION_GAP_CSS_PX * dpr;
  return Math.max(0, (MARKER_MIN_COLLISION_SIZE_CSS_PX * dpr - rawWidth) / 2);
}

function markerCollisionLeft(dpr, scale) {
  return markerCollisionRadius(dpr, scale) * 1.2
    + MARKER_COLLISION_GAP_CSS_PX * dpr / 2 + markerCollisionFloorExtra(dpr, scale);
}

function markerCollisionRight(dpr, scale) {
  const unit = markerCollisionUnit(dpr, scale);
  return markerCollisionRadius(dpr, scale) * 1.2 + 10 * unit
    + MARKER_COLLISION_GAP_CSS_PX * dpr / 2 + markerCollisionFloorExtra(dpr, scale);
}

function markerCollisionTop(dpr, scale) {
  const unit = markerCollisionUnit(dpr, scale);
  const radius = markerCollisionRadius(dpr, scale);
  return Math.max(MARKER_MIN_COLLISION_SIZE_CSS_PX * dpr,
    radius * 2.3 + 6 * unit + MARKER_COLLISION_GAP_CSS_PX * dpr);
}

// The individual pin's drawn scale and hit target are shared with inspector.js. A 44 CSS-px
// diameter is the minimum touch target even when the artwork shrinks to its zoom floor.
function mapMarkerPinScale(item, tilted = false) {
  return markerLoneScale(item, tilted) * aheadPinScale();
}

// The drawn scale of a cluster's face.
function clusterFaceScale(worldPt, tilted = false) {
  return (tilted ? Math.max(0.65, tiltPinScale(worldPt)) : 1) * aheadPinScale();
}

function mapMarkerPinHitRadius(dpr, scale) {
  const iconSize = MAP_PNG_ICON_SIZE * dpr * scale * MAP_ICON_SCALE_UNSELECTED;
  return Math.max(iconSize * 0.32 * 1.3, 22 * dpr);
}

// The scale grouping measures a lone pin at. Not aheadPinScale's: that is a passing size, and the ahead view's finds are
// grouped by where they stand (buildAheadMarkers).
function markerLoneScale(item, tilted = false) {
  const tiltScale = tilted && typeof tiltPinScale === "function" ? tiltPinScale(item.point) : 1;
  return mapEmojiScale() * tiltScale;
}

// What a marker paints, in units of its drawn scale `unit` (dpr times the zoom or tilt scale): the pin
// head (2.4R wide, 2R tall), the narrow tail down to the anchor, and, for a group, the count chip at
// its real label width. R is MARKER_PIN_K * unit. These are the rectangles markerPaintedRects returns.
// Numeric and allocation free: the grouping pass measures markers on every animation frame.
const MARKER_PIN_K = MAP_PNG_ICON_SIZE * MAP_ICON_SCALE_UNSELECTED * 0.32;
// How far any painted marker reaches from its anchor, per unit: sideways (a `99k+` chip is the widest)
// and upwards (the chip's top is the highest point). The bottom is the anchor.
const MARKER_REACH_X = MARKER_PIN_K * 1.2 + 12;
const MARKER_REACH_Y = MARKER_PIN_K * 2.3 + 6;
const _shapeA = { left: 0, right: 0, top: 0, bottom: 0 };
const _shapeB = { left: 0, right: 0, top: 0, bottom: 0 };
// Components whose painted marker changed since they were last measured (their roots), and a flag per
// index so each is listed once. The merge rounds re-measure only these.
let _markerDirtyList = [];
let _markerDirtyFlag = null;

// The count chip's label: exact up to 999, then thousands rounded down ("1k+", "12k+", at most "99k+"), so it stays
// within a pin-sized chip however many places a cluster holds.
function clusterCountLabel(count) {
  if (count <= 999) return String(count);
  return `${Math.min(99, Math.floor(count / 1000))}k+`;
}

// The chip's width per unit for a label: 22 for one or two characters, 28 for three, 32 for four.
function clusterCountChipWidth(count) {
  const length = count <= 99 ? 2 : count < 10000 ? 3 : 4;
  return length > 3 ? 32 : length > 2 ? 28 : 22;
}

function markerShapeRect(out, index, x, y, unit, count) {
  const radius = MARKER_PIN_K * unit;
  if (index === 0) {
    out.left = x - radius * 1.2; out.right = x + radius * 1.2; out.top = y - radius * 2.3; out.bottom = y - radius * 0.3;
  } else if (index === 1) {
    out.left = x - radius * 0.3; out.right = x + radius * 0.3; out.top = y - radius * 0.3; out.bottom = y;
  } else {
    const half = clusterCountChipWidth(count) / 2 * unit;
    const centreX = x + radius * 1.2 - 4 * unit, centreY = y - radius * 2.3 + 3 * unit;
    out.left = centreX - half; out.right = centreX + half; out.top = centreY - 9 * unit; out.bottom = centreY + 9 * unit;
  }
}

// How deep the painted shapes of two markers overlap (the deepest of their rectangle pairs, on each
// pair's shallower axis); negative is the gap. Two markers touch only when this exceeds the overlap
// threshold. A lone pin has two rectangles, a group three.
function markerPaintedDepth(ax, ay, aUnit, aCount, bx, by, bUnit, bCount, floor) {
  // Bounding boxes first: the shapes never overlap more deeply than the boxes that hold them, so a pair
  // whose boxes are not deeper than `floor` (the depth the caller cares about) is dismissed at once.
  // A negative floor (the hysteresis gap) widens the reach by that gap, so a pair inside the margin is kept.
  const reach = aUnit + bUnit, slack = floor < 0 ? -floor : 0;
  if (Math.abs(bx - ax) >= reach * MARKER_REACH_X + slack || Math.abs(by - ay) >= reach * MARKER_REACH_Y + slack) return -Infinity;
  const aRadius = MARKER_PIN_K * aUnit, bRadius = MARKER_PIN_K * bUnit;
  const aRight = aRadius * 1.2 + (aCount > 1 ? (aCount > 99 ? 10 : 7) * aUnit : 0);
  const bRight = bRadius * 1.2 + (bCount > 1 ? (bCount > 99 ? 10 : 7) * bUnit : 0);
  const aTop = aRadius * 2.3 + (aCount > 1 ? 6 * aUnit : 0), bTop = bRadius * 2.3 + (bCount > 1 ? 6 * bUnit : 0);
  const boxX = Math.min(ax + aRight, bx + bRight) - Math.max(ax - aRadius * 1.2, bx - bRadius * 1.2);
  if (boxX <= floor) return -Infinity;
  const boxY = Math.min(ay, by) - Math.max(ay - aTop, by - bTop);
  if (boxY <= floor) return -Infinity;
  // The two faces decide most pairs outright: if they already overlap deeper than `floor` that is the answer
  // the caller needs (the exact depth is the deepest of the shape pairs, so at least this).
  const faceX = Math.min(ax + aRadius * 1.2, bx + bRadius * 1.2) - Math.max(ax - aRadius * 1.2, bx - bRadius * 1.2);
  const faceY = Math.min(ay - aRadius * 0.3, by - bRadius * 0.3) - Math.max(ay - aRadius * 2.3, by - bRadius * 2.3);
  const faceDepth = faceX < faceY ? faceX : faceY;
  if (faceDepth > floor) return faceDepth;
  let best = -Infinity;
  const aShapes = aCount > 1 ? 3 : 2, bShapes = bCount > 1 ? 3 : 2;
  for (let i = 0; i < aShapes; i++) {
    markerShapeRect(_shapeA, i, ax, ay, aUnit, aCount);
    for (let j = 0; j < bShapes; j++) {
      markerShapeRect(_shapeB, j, bx, by, bUnit, bCount);
      const depth = Math.min(Math.min(_shapeA.right, _shapeB.right) - Math.max(_shapeA.left, _shapeB.left),
        Math.min(_shapeA.bottom, _shapeB.bottom) - Math.max(_shapeA.top, _shapeB.top));
      if (depth > best) best = depth;
    }
  }
  return best;
}

function markerFindRoot(nodes, index) {
  let root = index;
  while (nodes[root].parent !== root) root = nodes[root].parent;
  while (nodes[index].parent !== root) {
    const next = nodes[index].parent;
    nodes[index].parent = root;
    index = next;
  }
  return root;
}

function markerUnion(nodes, aIndex, bIndex) {
  const a = markerFindRoot(nodes, aIndex), b = markerFindRoot(nodes, bIndex);
  if (a === b) return false;
  const keep = nodes[a].size >= nodes[b].size ? a : b, drop = keep === a ? b : a;
  nodes[drop].parent = keep;
  nodes[keep].size += nodes[drop].size;
  if (nodes[nodes[drop].seed].rank < nodes[nodes[keep].seed].rank) nodes[keep].seed = nodes[drop].seed;
  if (!_markerDirtyFlag[keep]) {
    _markerDirtyFlag[keep] = 1;
    _markerDirtyList.push(keep);
  }
  return true;
}

// The painted marker of a component: its lone pin, or its group face at the seed's anchor.
function markerDepthTo(nodes, node, otherRoot, nodeUnit, nodeCount, floor) {
  const comp = nodes[otherRoot], seedNode = nodes[comp.seed];
  return markerPaintedDepth(node.sp.x, node.sp.y, nodeUnit, nodeCount, seedNode.sp.x, seedNode.sp.y,
    comp.size > 1 ? seedNode.faceUnit : seedNode.loneUnit, comp.size, floor);
}

// Cell keys are numeric; a key shared by two far-apart cells only adds candidates the exact test
// rejects (unit membership below also compares the real cell).
function markerCellKey(cx, cy) {
  return cx * 4194304 + cy;
}

// One number per (kind, world cell), exact: a cell index inside +/-2^20 packs into 21 bits, so two distinct cells (or kinds)
// never share a key (the grouping and the footprints test cell ownership for every member, and a template string per
// member was the main cost of that at 25k places). A cell outside the range, a kind this table does not list or a
// non-finite index falls back to the string the packing replaces, which never equals a number.
// (A null-prototype table: a kind named like an inherited property, such as "constructor", is not in it.)
const CLUSTER_KIND_INDEX = Object.assign(Object.create(null), { tree: 0, food: 1, shop: 2, transport: 3, history: 4, nature: 5, other: 6, community: 7, _mixed: 8 });
const CLUSTER_CELL_HALF_RANGE = 1048576;
function clusterCellKey(cx, cy) {
  if (!(cx > -CLUSTER_CELL_HALF_RANGE && cx < CLUSTER_CELL_HALF_RANGE && cy > -CLUSTER_CELL_HALF_RANGE && cy < CLUSTER_CELL_HALF_RANGE)) return `${cx},${cy}`;
  return (cx + CLUSTER_CELL_HALF_RANGE) * 2097152 + cy + CLUSTER_CELL_HALF_RANGE;
}
function clusterWorldCellKey(kind, cx, cy) {
  const k = CLUSTER_KIND_INDEX[kind];
  if (k === undefined || !(cx > -CLUSTER_CELL_HALF_RANGE && cx < CLUSTER_CELL_HALF_RANGE && cy > -CLUSTER_CELL_HALF_RANGE && cy < CLUSTER_CELL_HALF_RANGE)) return `${kind}|${cx},${cy}`;
  return (k * 2097152 + cx + CLUSTER_CELL_HALF_RANGE) * 2097152 + cy + CLUSTER_CELL_HALF_RANGE;
}

// The world cell width (a power of two, in world units) that a chain of overlapping pins is cut along: at least
// CLUSTER_CELL_FACES painted faces wide on screen in both directions (the ground can be foreshortened by tilt), taken
// from the local projection of a few of the scan's own points. `previous` is the level used last time in this context.
// Depends on the zoom (and tilt) only, never on the pan, so a pan moves no cut; zooming in only subdivides a cell.
function clusterCellLevel(nodes, toScreen, dpr, previous) {
  const step = 1e-4;
  // One painted face is as wide as its head plus the chip's overhang: the anchor-to-anchor gap two faces need.
  const faceW = (MARKER_REACH_X + MARKER_PIN_K * 1.2) * dpr * CLUSTER_CELL_FACES;
  const faceH = MARKER_REACH_Y * dpr * CLUSTER_CELL_FACES;
  const needs = [];
  const samples = Math.min(5, nodes.length);
  for (let k = 0; k < samples; k++) {
    const point = nodes[Math.floor((k + 0.5) * nodes.length / samples)].item.point;
    const at = toScreen(point);
    const ex = toScreen({ ...point, x: point.x + step });
    const ey = toScreen({ ...point, y: point.y + step });
    const sx = Math.hypot(ex.x - at.x, ex.y - at.y) / step;
    const sy = Math.hypot(ey.x - at.x, ey.y - at.y) / step;
    if (!(sx > 0) || !(sy > 0)) continue;
    needs.push(Math.max(faceW / sx, faceH / sy));
  }
  if (!needs.length) return null;
  needs.sort((a, b) => a - b);
  const ideal = Math.log2(needs[Math.floor(needs.length / 2)]);
  if (Number.isFinite(previous) && previous >= ideal - CLUSTER_CELL_HYSTERESIS && previous <= ideal + 1 + CLUSTER_CELL_HYSTERESIS) return previous;
  return Math.ceil(ideal);
}

// How deep a face of `count` places at `node` overlaps another cluster's painted marker, measured with that cluster's own
// count and anchor (never the pre-cut chain size a node may still carry).
function groupDepth(nodes, node, unit, count, other, floor) {
  const seedNode = nodes[other.seed];
  return markerPaintedDepth(node.sp.x, node.sp.y, unit, count, seedNode.sp.x, seedNode.sp.y,
    other.members.length > 1 ? seedNode.faceUnit : seedNode.loneUnit, other.members.length, floor);
}

// The `limit` members nearest `aim` in the world, visible ones first, nearest first: [{ i, distance }]. Few members are
// sorted whole; many go through a bounded max-heap. A cluster remembers the anchor it got (see placeClusterAnchors), so a pan
// that changes what is visible does not move it.
function nearestMembers(nodes, members, aim, limit, skip = -1) {
  // Members on the visible map (not under the sheet) come first, so a cluster's badge is where a finger can reach it.
  const entries = [];
  const heap = [];
  const sift = (k) => {
    for (;;) {
      let top = k; const l = 2 * k + 1, r = l + 1;
      if (l < heap.length && heap[l].distance > heap[top].distance) top = l;
      if (r < heap.length && heap[r].distance > heap[top].distance) top = r;
      if (top === k) return;
      [heap[k], heap[top]] = [heap[top], heap[k]]; k = top;
    }
  };
  for (const i of members) {
    if (i === skip) continue;
    const point = nodes[i].item.point;
    const entry = { i, distance: Math.hypot(point.x - aim.x, point.y - aim.y) + (nodes[i].onScreen ? 0 : 1e12) };
    if (members.length <= limit) { entries.push(entry); continue; }
    if (heap.length < limit) {
      heap.push(entry);
      for (let k = heap.length - 1; k > 0;) { const p = (k - 1) >> 1; if (heap[p].distance >= heap[k].distance) break; [heap[p], heap[k]] = [heap[k], heap[p]]; k = p; }
    } else if (entry.distance < heap[0].distance) { heap[0] = entry; sift(0); }
  }
  const out = members.length <= limit ? entries : heap;
  return out.sort((a, b) => a.distance - b.distance || a.i - b.i);
}

// Chooses the anchor of every cut cluster (those carrying `aim`, the centre of their kind's slot in their cell). A cluster
// is anchored on the member nearest its slot, on the visible map when any is; but where that face would sit over a face
// already placed (the other kinds' clusters of the cell and its neighbours, or a pin that keeps its own anchor), the next
// nearest member is tried instead, so kinds side by side in one cell keep their own clusters rather than merging into a
// mixed one. Clusters are placed biggest first (ties by first member), which depends on the layout alone, never on rank.
const CLUSTER_ANCHOR_CANDIDATES = 24;
// A cluster whose face collides can try this many of its members (nearest its slot first) before it merges.
const CLUSTER_REANCHOR_CANDIDATES = 400;
// And a build re-anchors at most this many clusters in all (a huge, crowded view merges the rest), so its cost is bounded.
const CLUSTER_REANCHOR_BUDGET = 512;
function placeClusterAnchors(nodes, groups, threshold, dpr, margin, nodeOfItem, remembered) {
  const cell = Math.max(MARKER_REACH_X * 2 * dpr, MARKER_REACH_Y * dpr) + margin;
  const placed = new Map();
  const add = (index, count) => {
    const node = nodes[index];
    const key = markerCellKey(Math.floor(node.sp.x / cell), Math.floor(node.sp.y / cell));
    const entry = { x: node.sp.x, y: node.sp.y, unit: count > 1 ? node.faceUnit : node.loneUnit, count };
    const list = placed.get(key);
    if (list) list.push(entry); else placed.set(key, [entry]);
  };
  const clear = (index, count) => {
    const node = nodes[index];
    const unit = count > 1 ? node.faceUnit : node.loneUnit;
    const fx = Math.floor(node.sp.x / cell), fy = Math.floor(node.sp.y / cell);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const list = placed.get(markerCellKey(fx + dx, fy + dy));
        if (!list) continue;
        for (const other of list) {
          if (markerPaintedDepth(node.sp.x, node.sp.y, unit, count, other.x, other.y, other.unit, other.count, threshold) > threshold) return false;
        }
      }
    }
    return true;
  };
  for (const group of groups) if (group.seed >= 0) add(group.seed, group.members.length);
  const placedAnchors = new Map();
  const todo = groups.filter((group) => group.seed < 0 && group.members.length);
  todo.sort((a, b) => b.members.length - a.members.length || a.members[0] - b.members[0]);
  for (const group of todo) {
    // The anchor this cluster had last time, while it is still a member and still clear: a pan never moves it.
    const best = nearestMembers(nodes, group.members, group.aim, CLUSTER_ANCHOR_CANDIDATES);
    const before = remembered && group.key !== undefined ? remembered.get(group.key) : undefined;
    const beforeNode = before ? nodeOfItem.get(before) : undefined;
    if (beforeNode && group.members.includes(beforeNode.order)) best.unshift({ i: beforeNode.order, distance: 0 });
    let seed = best[0].i;
    for (const candidate of best) {
      if (clear(candidate.i, group.members.length)) { seed = candidate.i; break; }
    }
    group.seed = seed;
    add(seed, group.members.length);
    if (group.key !== undefined) placedAnchors.set(group.key, nodes[seed].item);
  }
  return placedAnchors;
}

// The kind a cluster reads as: its kind when it holds one, or when one kind is at least this share of it (a few places a face
// could not avoid are absorbed rather than turning a whole cluster mixed), otherwise "_mixed".
const CLUSTER_DOMINANT_SHARE = 0.9;
function clusterDominantKind(nodes, members) {
  const first = nodes[members[0]].kind;
  let other = 0;
  let counts = null;
  for (const i of members) {
    const kind = nodes[i].kind;
    if (kind === first) continue;
    other++;
    if (!counts) counts = { [first]: members.length };
    counts[kind] = (counts[kind] || 0) + 1;
    counts[first]--;
  }
  if (!other) return first;
  let top = first, best = -1;
  for (const kind in counts) if (counts[kind] > best) { best = counts[kind]; top = kind; }
  return best >= members.length * CLUSTER_DOMINANT_SHARE ? top : "_mixed";
}

// Moves a cluster's anchor to the member nearest its slot whose face stands clear of every other face (at most 3 moves per
// cluster, carried through merges, so a layout that cannot be cleared falls through to the merge). `grid` buckets live clusters by their anchor.
function reanchorGroup(nodes, live, grid, cell, index, threshold, budget) {
  const group = live[index];
  if (!group.aim || (group.moves || 0) >= 3 || budget.left <= 0) return false;
  budget.left--;
  group.moves = (group.moves || 0) + 1;
  const best = nearestMembers(nodes, group.members, group.aim, CLUSTER_REANCHOR_CANDIDATES, group.seed);
  for (const { i } of best) {
    const node = nodes[i];
    const fx = Math.floor(node.sp.x / cell), fy = Math.floor(node.sp.y / cell);
    let clear = true;
    for (let dx = -1; dx <= 1 && clear; dx++) {
      for (let dy = -1; dy <= 1 && clear; dy++) {
        const list = grid.get(markerCellKey(fx + dx, fy + dy));
        if (!list) continue;
        for (const gj of list) {
          if (gj === index) continue;
          if (groupDepth(nodes, node, node.faceUnit, group.members.length, live[gj], threshold) > threshold) { clear = false; break; }
        }
      }
    }
    if (!clear) continue;
    // Keep the bucketing in step with the move, so the next test this round sees the cluster where it now stands.
    const old = nodes[group.seed];
    const oldList = grid.get(markerCellKey(Math.floor(old.sp.x / cell), Math.floor(old.sp.y / cell)));
    if (oldList) { const at = oldList.indexOf(index); if (at >= 0) oldList.splice(at, 1); }
    const key = markerCellKey(fx, fy);
    const list = grid.get(key);
    if (list) list.push(index); else grid.set(key, [index]);
    group.seed = i;
    return true;
  }
  return false;
}

// Shares the places of each kind's spacing-placed clusters out again, every place to the nearest of that kind's faces
// (straight-line distance in face units). The shares are convex, so no two of those clusters' member hulls cross, even
// after a merge left one reaching round another. Faces stay where they are.
function partitionSpacedGroups(nodes, groups, dpr, margin) {
  const faceW = MARKER_REACH_X * 2 * dpr + margin, faceH = MARKER_REACH_Y * dpr + margin;
  const byKind = new Map();
  const out = [];
  for (const group of groups) {
    if (group.members.length < 2) { out.push(group); continue; }
    const kind = clusterDominantKind(nodes, group.members);
    const list = byKind.get(kind);
    if (list) list.push(group); else byKind.set(kind, [group]);
  }
  for (const list of byKind.values()) {
    const owned = list.map(() => []);
    for (const group of list) {
      for (const i of group.members) {
        let best = 0, bestDistance = Infinity;
        list.forEach((other, k) => {
          const d = Math.hypot((nodes[i].sp.x - nodes[other.seed].sp.x) / faceW, (nodes[i].sp.y - nodes[other.seed].sp.y) / faceH);
          if (d < bestDistance) { bestDistance = d; best = k; }
        });
        owned[best].push(i);
      }
    }
    owned.forEach((members, k) => {
      if (!members.length) return;
      members.sort((a, b) => a - b);
      out.push({ members, seed: list[k].seed, cut: true });
    });
  }
  return out;
}

// The chains as one cluster per face-sized spot (see groupMapMarkers): per chain and kind, seeds a face apart chosen
// farthest-first from the member lowest in the world, every member joining its nearest seed (straight-line distance in
// face units, so each cluster's share is convex and their hulls stay apart). A kind with one member, or
// where every member is within a face of the first, stays as it is. Null when no chain has more than one member.
function spacedClusterGroups(nodes, chains, dpr, margin) {
  const faceW = MARKER_REACH_X * 2 * dpr + margin, faceH = MARKER_REACH_Y * dpr + margin;
  const groups = [];
  let any = false;
  for (const { root, members } of chains) {
    if (members.length < 2) { groups.push({ members, seed: nodes[root].seed, cut: false }); continue; }
    const byKind = new Map();
    for (const i of members) { const list = byKind.get(nodes[i].kind); if (list) list.push(i); else byKind.set(nodes[i].kind, [i]); }
    for (const part of byKind.values()) {
      if (part.length === 1) { groups.push({ members: part, seed: part[0], cut: true }); continue; }
      any = true;
      const apart = (a, b) => Math.max(Math.abs(nodes[a].sp.x - nodes[b].sp.x) / faceW, Math.abs(nodes[a].sp.y - nodes[b].sp.y) / faceH);
      let first = part[0];
      for (const i of part) {
        const p = nodes[i].item.point, q = nodes[first].item.point;
        if (p.x < q.x || (p.x === q.x && p.y < q.y)) first = i;
      }
      const seeds = [first];
      const nearest = part.map((i) => apart(i, first));
      for (;;) {
        let far = -1, farDistance = 1;
        for (let k = 0; k < part.length; k++) if (nearest[k] > farDistance) { farDistance = nearest[k]; far = k; }
        if (far < 0) break;
        seeds.push(part[far]);
        for (let k = 0; k < part.length; k++) nearest[k] = Math.min(nearest[k], apart(part[k], part[far]));
      }
      const owned = seeds.map(() => []);
      for (const i of part) {
        let best = 0, bestDistance = Infinity;
        seeds.forEach((seed, k) => {
          const d = Math.hypot((nodes[i].sp.x - nodes[seed].sp.x) / faceW, (nodes[i].sp.y - nodes[seed].sp.y) / faceH);
          if (d < bestDistance) { bestDistance = d; best = k; }
        });
        owned[best].push(i);
      }
      owned.forEach((list, k) => {
        list.sort((a, b) => a - b);
        groups.push({ members: list, seed: list.length > 1 ? seeds[k] : list[0], cut: true });
      });
    }
  }
  return any ? groups : null;
}

// Merges, until no two painted markers overlap, every pair of groups where one came from a cut (or an earlier merge):
// a face placed in one cell can reach a face or a pin in the next, and nothing painted may sit under another
// painted marker. Each round a group merges with its lowest-ranked overlapping neighbour; past the round limit
// every overlapping pair merges at once, so the loop always ends. A merged group keeps the seed of its largest part, so
// the result depends on the layout alone (not on rank, which a pan can change).
function mergeOverlappingGroups(nodes, groups, threshold, dpr, margin, cellWidth) {
  const cell = Math.max(MARKER_REACH_X * 2 * dpr, MARKER_REACH_Y * dpr) + margin;
  let live = groups.filter((group) => group.members.length);
  const budget = { left: CLUSTER_REANCHOR_BUDGET };
  // The ownership and member-cell tables outlive the rounds: a round only changes the groups that merged (a new group object
  // each, the groups they replaced marked `dead`), so only those are added again. Two groups that were both unchanged were
  // already tested against each other the round before and found clear, so the result is the one a rebuild from scratch gives.
  // Entries of a dead group are ignored where they are read.
  const owner = new Map();
  const memberCell = new Map();
  let fresh = live;
  for (let round = 0; ; round++) {
    const sweep = round >= _markerMergeRoundLimit;
    // Ordered by first member (lookup order), not rank: rank leans on grid-cell occupancy, which a pan can change.
    live.sort((a, b) => a.members[0] - b.members[0]);
    const grid = new Map();
    live.forEach((group, gi) => {
      const seed = nodes[group.seed];
      seed.seed = group.seed;
      seed.size = group.members.length;
      const key = markerCellKey(Math.floor(seed.sp.x / cell), Math.floor(seed.sp.y / cell));
      const list = grid.get(key);
      if (list) list.push(gi); else grid.set(key, [gi]);
    });
    const parent = live.map((_, i) => i);
    const find = (i) => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
    const touched = new Uint8Array(live.length);
    let merged = false;
    const kindOfGroup = live.map((group) => clusterDominantKind(nodes, group.members));
    live.forEach((group, gi) => { group.gi = gi; });
    // Two clusters never share a world cell: their footprints are drawn cell by cell, so one cell has one owner.
    if (Number.isFinite(cellWidth) && cellWidth > 0) {
      for (const group of fresh) {
        if (group.members.length < 2) continue;
        const gi = group.gi;
        const kind = kindOfGroup[gi];
        for (const i of group.members) {
          const point = nodes[i].item.point;
          // One owner per kind and cell: clusters of different kinds share ground, two of one kind never do.
          const key = clusterWorldCellKey(kind, Math.floor((point.x - CLUSTER_GRID_ORIGIN) / cellWidth), Math.floor((point.y - CLUSTER_GRID_ORIGIN) / cellWidth));
          const other = owner.get(key);
          if (other === undefined || other.dead) owner.set(key, group);
          else if (other !== group && find(other.gi) !== find(gi)) { parent[find(gi)] = find(other.gi); merged = true; }
        }
      }
    }
    // A cluster whose face would cover a place that belongs to another cluster takes it in: that place's footprint
    // cannot also stay clear of the face.
    // (Only within a kind: a face over another kind's cluster is not a conflict, kinds share ground.)
    if (CLUSTER_FACE_OVER_PLACE_MERGES) {
      const kindsConflict = (a, b) => kindOfGroup[a] === kindOfGroup[b];
      for (const group of fresh) {
        if (group.members.length < 2) continue;
        for (const i of group.members) {
          const key = markerCellKey(Math.floor(nodes[i].sp.x / cell), Math.floor(nodes[i].sp.y / cell));
          const list = memberCell.get(key);
          if (list) list.push(i, group); else memberCell.set(key, [i, group]);
        }
      }
      live.forEach((group, gi) => {
        if (group.members.length < 2) return;
        const seedNode = nodes[group.seed];
        const u = seedNode.faceUnit;
        const left = seedNode.sp.x - MARKER_REACH_X * u, right = seedNode.sp.x + MARKER_REACH_X * u;
        const top = seedNode.sp.y - MARKER_REACH_Y * u, bottom = seedNode.sp.y;
        for (let cx = Math.floor(left / cell); cx <= Math.floor(right / cell); cx++) {
          for (let cy = Math.floor(top / cell); cy <= Math.floor(bottom / cell); cy++) {
            const list = memberCell.get(markerCellKey(cx, cy));
            if (!list) continue;
            for (let k = 0; k < list.length; k += 2) {
              const sp = nodes[list[k]].sp;
              if (!(sp.x > left && sp.x < right && sp.y > top && sp.y < bottom)) continue;
              const other = list[k + 1];
              if (other.dead) continue;
              const oi = other.gi;
              if (find(oi) !== find(gi) && kindsConflict(oi, gi)) {
                parent[find(oi)] = find(gi);
                merged = true;
              }
            }
          }
        }
      });
    }
    for (let gi = 0; gi < live.length; gi++) {
      const a = live[gi];
      const seedA = nodes[a.seed];
      const unitA = a.members.length > 1 ? seedA.faceUnit : seedA.loneUnit;
      const fx = Math.floor(seedA.sp.x / cell), fy = Math.floor(seedA.sp.y / cell);
      let best = -1;
      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          const list = grid.get(markerCellKey(fx + dx, fy + dy));
          if (!list) continue;
          for (const gj of list) {
            if (gj === gi) continue;
            const b = live[gj];
            if (!a.cut && !b.cut) continue;
            if (!sweep && (touched[gi] || touched[gj])) continue;
            if (groupDepth(nodes, seedA, unitA, a.members.length, b, threshold) <= threshold) continue;
            // Two kinds' faces collide: the smaller one first tries another anchor of its own before the two merge.
            if (!sweep && kindOfGroup[gi] !== kindOfGroup[gj]) {
              const moverIndex = a.members.length <= b.members.length ? gi : gj;
              if (reanchorGroup(nodes, live, grid, cell, moverIndex, threshold, budget)) { merged = true; touched[gi] = 1; touched[gj] = 1; continue; }
            }
            if (sweep) { parent[find(gi)] = find(gj); merged = true; }
            else if (best < 0 || gj < best) best = gj;
          }
        }
      }
      if (best >= 0) { parent[find(gi)] = find(best); touched[gi] = 1; touched[best] = 1; merged = true; }
    }
    if (!merged) return live;
    const byRoot = new Map();
    live.forEach((group, gi) => {
      const root = find(gi);
      const into = byRoot.get(root);
      if (!into) { byRoot.set(root, { members: group.members.slice(), seed: group.seed, cut: group.cut, size: group.members.length, aim: group.aim, moves: group.moves || 0, key: group.key, parts: [group] }); return; }
      for (const m of group.members) into.members.push(m);
      into.moves = Math.max(into.moves || 0, group.moves || 0);
      if (group.members.length > into.size) { into.seed = group.seed; into.aim = group.aim; into.key = group.key; }
      into.size = Math.max(into.size, group.members.length);
      into.cut = true;
      into.parts.push(group);
    });
    live = [];
    fresh = [];
    for (const group of byRoot.values()) {
      const parts = group.parts;
      if (parts.length === 1) {
        // Nothing merged into this group: it carries over as it stands, and its table entries stay valid.
        const kept = parts[0];
        kept.moves = group.moves;
        if (kept.members.length > 1) kept.cut = true;
        live.push(kept);
        continue;
      }
      for (const part of parts) part.dead = true;
      delete group.parts;
      if (group.members.length > 1) group.cut = true;
      group.members.sort((x, y) => x - y);
      live.push(group);
      fresh.push(group);
    }
  }
}

// Seed-anchored overlap clustering (see the spec's "Clustering"). Nothing is ever hidden or dropped:
//  - a marker is measured by what it paints (markerShapeRect), and two markers merge exactly when
//    their painted shapes overlap by more than the small overlap threshold, so pins that only
//    graze, or do not touch, stay separate pins;
//  - merging is transitive through real overlap and repeats until no two painted markers overlap: a
//    merged group is drawn as one fixed-size face, which can reach a pin it did not cover before,
//    and that pin then joins too. So no painted pointer is ever covered by another one;
//  - a component is anchored at its seed item's own point, not an average: the remembered seed first
//    (in its previous order), otherwise the densest member (most other items overlapping its own
//    pin), ties by category then original order;
//  - hysteresis: an item a seed held last time stays with that seed's marker until it is clearly
//    separated (a gap of MARKER_SPLIT_MARGIN_CSS_PX instead of the overlap threshold).
// Building twice on the same input gives the same markers, and a pure pan never regroups. Every item
// is in exactly one marker. Grid-bounded (this runs every animation frame): lone pins that share a
// pin-sized cell overlap by construction and are merged wholesale, cells are then tested pairwise
// only where their anchors' bounds allow an overlap, and each merge round queries the 3x3 cells
// around a group instead of every marker. Merge rounds are bounded (MARKER_MERGE_ROUND_LIMIT): each
// round that continues has merged at least two components, and in practice groups settle in a few.
//
// Returns [{ items, itemsByType, itemType, screenPt, worldPt }]. `itemType` is the one category of
// the group, or "_mega" when the group mixes categories. A group that claimed nothing is an
// ordinary single-item pin.
function buildMapMarkers(lookup, toScreen, memoryKey = "main", tilted = false) {
  if (lookup && lookup.ahead) return buildAheadMarkers(lookup, toScreen, memoryKey);
  return groupMapMarkers(lookup, toScreen, memoryKey, tilted);
}

// The ahead view's few finds, each its own pin even where faces partly cover each other (aheadPinGroups).
function buildAheadMarkers(lookup, toScreen, memoryKey) {
  const dpr = pixelRatio();
  const tips = [];
  for (const type of MARKER_TYPES) {
    for (const item of lookup[type] || []) {
      if (!item.point) continue;
      const screenPt = toScreen(item.point);
      if (Number.isFinite(screenPt.x) && Number.isFinite(screenPt.y)) tips.push({ item, type, screenPt, x: screenPt.x / dpr, y: screenPt.y / dpr });
    }
  }
  const memory = _markerMemory.get(memoryKey);
  const seeds = new Map();
  const markers = aheadPinGroups(tips, memory && memory.seeds).map((group) => {
    const members = group.map((index) => tips[index]);
    const items = members.map((member) => member.item);
    const itemsByType = {};
    for (const { type, item } of members) (itemsByType[type] || (itemsByType[type] = [])).push(item);
    const kinds = new Set(members.map((member) => clusterKindOf(member.type, member.item)));
    const types = Object.keys(itemsByType);
    seeds.set(items[0], items);
    return {
      items, itemsByType, itemType: types.length > 1 ? "_mega" : types[0], kind: kinds.size > 1 ? "_mixed" : [...kinds][0],
      screenPt: members[0].screenPt, worldPt: items[0].point, cellWidth: 0,
    };
  });
  _markerMemory.set(memoryKey, { seeds });
  return markers;
}

// The ahead view's marker a tap belongs to: the topmost one painted there, otherwise the nearest pin within a touch target
// (the same reach as findHit, js/inspector.js). Null for open ground, or when the map is not showing that view.
function aheadMarkerAt(screen, markers, tilted) {
  const dpr = pixelRatio();
  const inside = (rect) => screen.x >= rect.left && screen.x <= rect.right && screen.y >= rect.top && screen.y <= rect.bottom;
  let top = null, near = null, nearest = Infinity;
  for (const marker of markers) {
    const { x, y } = marker.screenPt;
    const count = marker.items.length;
    const scale = count > 1 ? clusterFaceScale(marker.worldPt, tilted) : mapMarkerPinScale(marker.items[0], tilted);
    if (markerPaintedRects(x, y, count, dpr, scale).some(inside)) {
      if (!top || y >= top.screenPt.y) top = marker;
      continue;
    }
    const dx = Math.abs(screen.x - x), dy = Math.abs(screen.y - (y - MARKER_PIN_K * 1.3 * dpr * scale));
    if (count > 1 || Math.max(dx, dy) >= mapMarkerPinHitRadius(dpr, scale)) continue;
    const distance = Math.hypot(dx, dy);
    if (distance < nearest) { nearest = distance; near = marker; }
  }
  return top || near;
}

// Runs a tap's handler with only that marker to hit, so a pin that is partly covered never answers for the one in front.
let _aheadTap = null;
function withAheadTap(screen, handle) {
  const lookup = !markerGroupingPaused() && aheadViewActive() ? activeIconLookup() : null;
  if (lookup && lookup.ahead) {
    const tilted = tiltActive();
    const hit = aheadMarkerAt(screen, buildActiveMapMarkers(tilted ? worldToScreenForOverlayTilted : worldToScreenForOverlay, true), true);
    if (hit) _aheadTap = { lookup, markers: [hit] };
  }
  try { return handle(); } finally { _aheadTap = null; }
}

// Merge rounds after the first pin pass. A round only repeats when a face grew over another marker;
// past this many the remaining overlaps are resolved in one sweep that merges every overlapping pair
// (so the no-covered-pointer invariant holds whatever the layout).
const MARKER_MERGE_ROUND_LIMIT = 24;
// Tests lower this to reach the final sweep with a small layout.
let _markerMergeRoundLimit = MARKER_MERGE_ROUND_LIMIT;
function setMarkerMergeRoundLimit(limit = MARKER_MERGE_ROUND_LIMIT) {
  _markerMergeRoundLimit = limit;
}

// The grouping pass itself. clusterSplitScale probes it directly so a tap's what-if builds are not
// confused with the live map regrouping (which the camera flight must not do). With `countsOnly` it returns just each
// marker's member count (the same markers, in the same order) and builds neither the marker objects nor the memory.
function groupMapMarkers(lookup, toScreen, memoryKey = "main", tilted = false, countsOnly = false) {
  let memory = _markerMemory.get(memoryKey);
  const memoryEntry = memory;
  const dpr = pixelRatio();
  const threshold = MARKER_OVERLAP_THRESHOLD_CSS_PX * dpr;
  const margin = MARKER_SPLIT_MARGIN_CSS_PX * dpr;
  const hasTiltScale = tilted && typeof tiltPinScale === "function";
  // The part of the map the reader can see (not under the sheet), for ranking on-screen items first (null when
  // there is no canvas to ask). Anchoring on an item in it keeps a big group's badge in view and tappable.
  const canvasRect = typeof bestVisibleCanvasRect === "function" ? bestVisibleCanvasRect() : null;
  const badgePad = 40 * pixelRatio();
  const screenRect = canvasRect && canvasRect.width > 0 && canvasRect.height > 0
    ? { left: canvasRect.x - badgePad, top: canvasRect.y - badgePad, right: canvasRect.x + canvasRect.width + badgePad, bottom: canvasRect.y + canvasRect.height + badgePad }
    : null;
  // Without a tilt every lone pin draws at the map's own pin scale, which is the same number for the whole build.
  const flatLoneScale = hasTiltScale ? 1 : markerLoneScale(null, false);
  const nodes = [];
  const nodeOfItem = new Map();
  let minWidth = Infinity, minHeight = Infinity, maxWidth = 0, maxHeight = 0;
  for (const type of MARKER_LOOKUP_TYPES) {
    const set = lookup && lookup[type];
    if (!set) continue;
    for (const item of set) {
      if (!item.point) continue;
      const sp = toScreen(item.point);
      if (!Number.isFinite(sp.x) || !Number.isFinite(sp.y)) continue;
      const loneUnit = dpr * (hasTiltScale ? markerLoneScale(item, tilted) : flatLoneScale);
      const index = nodes.length;
      // A group's face is drawn at the seed's tilt scale, floored (drawMapMarkers).
      const faceUnit = dpr * (hasTiltScale ? Math.max(0.65, tiltPinScale(item.point)) : 1);
      nodes.push({ item, type, kind: clusterKindOf(type, item), sp, order: index, density: 0, loneUnit, faceUnit,
        parent: index, size: 1, seed: index, rank: 0, heldBy: -1, isSeed: false,
        cx: 0, cy: 0, gnext: -1, gcount: 1, dense: false,
        onScreen: screenRect ? sp.x >= screenRect.left && sp.x <= screenRect.right && sp.y >= screenRect.top && sp.y <= screenRect.bottom : false });
      nodeOfItem.set(item, nodes[index]);
      const width = MARKER_PIN_K * 2.4 * loneUnit, height = MARKER_PIN_K * 2.3 * loneUnit;
      // The faces (2R tall) are what two lone pins on one spot are guaranteed to share.
      if (width < minWidth) minWidth = width;
      if (height * 2 / 2.3 < minHeight) minHeight = height * 2 / 2.3;
      if (width > maxWidth) maxWidth = width;
      if (height > maxHeight) maxHeight = height;
    }
  }
  if (!nodes.length) {
    _markerMemory.delete(memoryKey);
    return [];
  }
  // Keep valid seed memories when the lookup changes. A seed whose own item or any remembered
  // member has gone is affected and starts fresh; other seeds keep their previous order and
  // memberships, so a cow refresh or a newly in-range place does not regroup the whole map.
  if (memory) {
    let hasInvalidSeed = false;
    for (const [seedItem, heldItems] of memory.seeds) {
      if (!nodeOfItem.has(seedItem) || heldItems.some(item => !nodeOfItem.has(item))) {
        hasInvalidSeed = true;
        break;
      }
    }
    if (hasInvalidSeed) {
      const validSeeds = new Map();
      for (const [seedItem, heldItems] of memory.seeds) {
        if (nodeOfItem.has(seedItem) && heldItems.every(item => nodeOfItem.has(item))) {
          validSeeds.set(seedItem, heldItems);
        }
      }
      memory = validSeeds.size ? validSeeds : undefined;
    } else {
      memory = memory.seeds;
    }
  }
  // Coarse grid, chained through each node's `gnext` (one Map entry per occupied cell, no per-cell
  // arrays). A cell is at least the widest painted marker plus the hysteresis margin, so anything that
  // can overlap is within the 3x3 block. Every drawn scale is at most 1 (mapEmojiScale is clamped to
  // [0.3, 1] and tilt scales never exceed 1), so a group face at scale 1 is the widest there is.
  // Lone pins are what this grid compares (a group face is compared through the marker grid below, whose
  // cell is the widest face).
  const faceCell = Math.max(MARKER_REACH_X * 2 * dpr, MARKER_REACH_Y * dpr) + margin;
  const cell = Math.max(maxWidth, maxHeight) + margin;
  // The grid and the pair pass below read flat numeric arrays (one pass over contiguous memory), not the
  // node objects: this is the part of the frame that touches every pair of neighbours.
  const count = nodes.length;
  const px = new Float64Array(count), py = new Float64Array(count), pu = new Float64Array(count);
  // Float64: a far outlier's cell index would wrap an Int32 and silently change the partition.
  const cellX = new Float64Array(count), cellY = new Float64Array(count);
  const chain = new Int32Array(count), cellCount = new Int32Array(count).fill(1), dense = new Uint8Array(count);
  const density = new Int32Array(count);
  let minCx = Infinity, maxCx = -Infinity, minCy = Infinity, maxCy = -Infinity;
  for (let i = 0; i < count; i++) {
    const node = nodes[i];
    px[i] = node.sp.x; py[i] = node.sp.y; pu[i] = node.loneUnit;
    const cx = Math.floor(px[i] / cell), cy = Math.floor(py[i] / cell);
    cellX[i] = cx; cellY[i] = cy;
    node.cx = cx; node.cy = cy;
    if (cx < minCx) minCx = cx;
    if (cx > maxCx) maxCx = cx;
    if (cy < minCy) minCy = cy;
    if (cy > maxCy) maxCy = cy;
  }
  // A view that fits a flat table of cells (one cell of padding each side, so a 3x3 block never leaves it)
  // uses one: a lookup is an index, not a hash. Items far off screen make that table too big, and they
  // fall back to a Map keyed by cell.
  const rowCells = maxCy - minCy + 3;
  const flatCells = (maxCx - minCx + 3) * rowCells;
  const flat = flatCells <= 8 * count + 4096 ? new Int32Array(flatCells).fill(-1) : null;
  const grid = flat ? null : new Map();
  const cellHead = (cx, cy) => {
    if (flat) return flat[(cx - minCx + 1) * rowCells + (cy - minCy + 1)];
    const head = grid.get(markerCellKey(cx, cy));
    return head === undefined ? -1 : head;
  };
  for (let i = 0; i < count; i++) {
    const head = cellHead(cellX[i], cellY[i]);
    chain[i] = head;
    // The cell's head carries the cell's count, so occupancy is read without walking the chain.
    if (head >= 0) cellCount[i] = cellCount[head] + 1;
    if (flat) flat[(cellX[i] - minCx + 1) * rowCells + (cellY[i] - minCy + 1)] = i;
    else grid.set(markerCellKey(cellX[i], cellY[i]), i);
  }
  const overlaps = [];
  // Seed priority is the number of other items whose own pin overlaps the item's. In a crowded block
  // that exact count would be quadratic, so past DENSITY_EXACT_LIMIT the block's occupancy stands
  // in for it (always ranked above any exact count), keeping this linear in the item count.
  for (let i = 0; i < count; i++) {
    let occupancy = 0;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const head = cellHead(cellX[i] + dx, cellY[i] + dy);
        if (head >= 0) occupancy += cellCount[head];
      }
    }
    if (occupancy > MARKER_DENSITY_EXACT_LIMIT) {
      density[i] = occupancy;
      dense[i] = 1;
    }
  }
  // Each pair outside a crowded block is measured once, from its lower-numbered side, and counted for both.
  // This exact pass also finds every overlap that touches a node outside a crowded block.
  for (let i = 0; i < count; i++) {
    if (dense[i]) continue;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (let j = cellHead(cellX[i] + dx, cellY[i] + dy); j >= 0; j = chain[j]) {
          if (j === i || (!dense[j] && j < i)) continue;
          if (markerPaintedDepth(px[i], py[i], pu[i], 1, px[j], py[j], pu[j], 1, threshold) > threshold) {
            density[i]++;
            if (!dense[j]) density[j]++;
            overlaps.push(i, j);
          }
        }
      }
    }
  }
  for (let i = 0; i < count; i++) {
    nodes[i].density = density[i];
    nodes[i].dense = dense[i] === 1;
  }
  // Seed order. Remembered groups keep their previous order and go first, then new groups densest
  // first, then remembered lone seeds, then the other lone items; ties by original order.
  const rememberedGroups = [];
  const rememberedLone = [];
  const heldNodes = [];
  if (memory) {
    for (const [prevItem, heldItems] of memory) {
      const node = nodeOfItem.get(prevItem);
      if (!node || node.isSeed) continue;
      node.isSeed = true;
      for (const heldItem of heldItems) {
        const member = nodeOfItem.get(heldItem);
        if (member && member !== node) {
          if (member.heldBy < 0) heldNodes.push(member);
          member.heldBy = node.order;
        }
      }
      (node.density > 0 || heldItems.length > 1 ? rememberedGroups : rememberedLone).push(node);
    }
  }
  // The rest by density (most overlaps first), then original order: sorted as numbers (a typed-array sort,
  // not a comparator called per pair), since every item of a very large view comes through here.
  let freshCount = 0;
  const freshKeys = new Float64Array(count);
  for (let i = 0; i < count; i++) {
    // On-screen items rank ahead of off-screen ones at equal standing, so a big group that reaches onto the
    // screen is anchored (and its badge drawn and tappable) on an item that is on the screen.
    if (!nodes[i].isSeed) freshKeys[freshCount++] = ((nodes[i].onScreen ? 0 : 4294967296) + 2147483648 - nodes[i].density) * count + i;
  }
  const sortedFresh = freshKeys.subarray(0, freshCount).sort();
  const seeds = rememberedGroups.slice();
  for (let k = 0; k < freshCount; k++) {
    const node = nodes[sortedFresh[k] % count];
    if (node.density > 0) seeds.push(node);
  }
  for (const node of rememberedLone) seeds.push(node);
  for (let k = 0; k < freshCount; k++) {
    const node = nodes[sortedFresh[k] % count];
    if (node.density === 0) seeds.push(node);
  }
  for (let rank = 0; rank < seeds.length; rank++) seeds[rank].rank = rank;

  // --- merging (union-find; a component's `seed` is its lowest-ranked member) ---
  _markerDirtyList = [];
  _markerDirtyFlag = new Uint8Array(nodes.length);
  for (let i = 0; i < overlaps.length; i += 2) markerUnion(nodes, overlaps[i], overlaps[i + 1]);
  // Pins whose anchors share one pin-sized cell overlap by more than the threshold on both axes by
  // construction, so a whole cell is one component without testing pairs (a stack on one spot, or a
  // fully zoomed-out view, stays linear). A unit is chained through `unext` from its head, whose
  // index also carries its anchors' bounds (typed arrays: one allocation, not an object per cell).
  const unitWidth = Math.max(minWidth - threshold, 1e-3), unitHeight = Math.max(minHeight - threshold, 1e-3);
  let hasDense = false;
  for (let i = 0; i < count && !hasDense; i++) hasDense = dense[i] === 1;
  if (hasDense) {
    const unitX = new Float64Array(count), unitY = new Float64Array(count);
    const minX = new Float64Array(count), maxX = new Float64Array(count);
    const minY = new Float64Array(count), maxY = new Float64Array(count);
    const unext = new Int32Array(count).fill(-1), ulast = new Int32Array(count);
    const unitsByCell = new Map();
    const heads = [];
    // Only nodes in a crowded block (past the exact count) come here: every other overlap was merged above.
    for (let i = 0; i < count; i++) {
      if (!nodes[i].dense) continue;
      const sp = nodes[i].sp;
      unitX[i] = Math.floor(sp.x / unitWidth);
      unitY[i] = Math.floor(sp.y / unitHeight);
      const key = markerCellKey(unitX[i], unitY[i]);
      const headIndex = unitsByCell.get(key);
      // A key shared by two distinct far-apart cells is not the same unit: it stays its own unit.
      // Pins of different drawn scales are left to the exact test: the cell's guarantee holds for equal ones.
      if (headIndex === undefined || unitX[headIndex] !== unitX[i] || unitY[headIndex] !== unitY[i]
        || nodes[headIndex].loneUnit !== nodes[i].loneUnit) {
        if (headIndex === undefined) unitsByCell.set(key, i);
        minX[i] = maxX[i] = sp.x;
        minY[i] = maxY[i] = sp.y;
        ulast[i] = i;
        heads.push(i);
        continue;
      }
      markerUnion(nodes, headIndex, i);
      unext[ulast[headIndex]] = i;
      ulast[headIndex] = i;
      if (sp.x < minX[headIndex]) minX[headIndex] = sp.x;
      if (sp.x > maxX[headIndex]) maxX[headIndex] = sp.x;
      if (sp.y < minY[headIndex]) minY[headIndex] = sp.y;
      if (sp.y > maxY[headIndex]) maxY[headIndex] = sp.y;
    }
    // Heads bucketed on a grid wide enough that anchors up to a unit apart still fall in the 3x3 block.
    // Only lone pins are compared here, so the cell follows the widest pin, not the widest face.
    const unitCell = Math.max(maxWidth, maxHeight) + 2 * Math.max(unitWidth, unitHeight);
    const unitGrid = new Map();
    const headNext = new Int32Array(count);
    const unitNear = new Int32Array(count);
    const gridX = new Float64Array(count), gridY = new Float64Array(count);
    for (const headIndex of heads) {
      const head = nodes[headIndex];
      gridX[headIndex] = Math.floor(head.sp.x / unitCell);
      gridY[headIndex] = Math.floor(head.sp.y / unitCell);
      const key = markerCellKey(gridX[headIndex], gridY[headIndex]);
      const first = unitGrid.get(key);
      headNext[headIndex] = first === undefined ? -1 : first;
      unitGrid.set(key, headIndex);
    }
    for (const headIndex of heads) {
      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          for (let o = unitGrid.get(markerCellKey(gridX[headIndex] + dx, gridY[headIndex] + dy)); o !== undefined && o >= 0; o = headNext[o]) {
            if (o <= headIndex) continue;
            if (markerFindRoot(nodes, headIndex) === markerFindRoot(nodes, o)) continue;
            const gapX = Math.max(0, minX[headIndex] - maxX[o], minX[o] - maxX[headIndex]);
            const gapY = Math.max(0, minY[headIndex] - maxY[o], minY[o] - maxY[headIndex]);
            if (gapX >= maxWidth - threshold || gapY >= maxHeight - threshold) continue;
            // Only pins within a pin's reach of the other unit's bounds can overlap anything in it, so each
            // side is first narrowed to its strip along the shared edge (exact: a pin further than that from
            // the other unit's bounds is too far from every pin inside them), then those strips are compared.
            let nearA = 0;
            for (let a = headIndex; a >= 0; a = unext[a]) {
              const ax = nodes[a].sp.x, ay = nodes[a].sp.y;
              if (Math.max(0, minX[o] - ax, ax - maxX[o]) >= maxWidth - threshold
                || Math.max(0, minY[o] - ay, ay - maxY[o]) >= maxHeight - threshold) continue;
              unitNear[nearA++] = a;
            }
            let nearB = nearA;
            for (let b = o; b >= 0; b = unext[b]) {
              const bx = nodes[b].sp.x, by = nodes[b].sp.y;
              if (Math.max(0, minX[headIndex] - bx, bx - maxX[headIndex]) >= maxWidth - threshold
                || Math.max(0, minY[headIndex] - by, by - maxY[headIndex]) >= maxHeight - threshold) continue;
              unitNear[nearB++] = b;
            }
            search:
            for (let ia = 0; ia < nearA; ia++) {
              const a = unitNear[ia];
              for (let ib = nearA; ib < nearB; ib++) {
                const b = unitNear[ib];
                if (markerPaintedDepth(nodes[a].sp.x, nodes[a].sp.y, nodes[a].loneUnit, 1, nodes[b].sp.x, nodes[b].sp.y,
                  nodes[b].loneUnit, 1, threshold) > threshold) { markerUnion(nodes, a, b); break search; }
              }
            }
          }
        }
      }
    }
  }
  // Faces are bigger than the pins they replaced, so merged groups can now reach further markers:
  // repeat until no two painted markers overlap. Remembered members stay with their seed's marker
  // until clearly separated (the looser margin); this also runs inside the loop, since a seed's
  // marker changes as it merges.
  let rounds = 0;
  const inWork = new Uint8Array(count);
  const cellNext = new Int32Array(count);
  // The marker grid's cells are group faces wide. Like the pin grid it is a flat table when it fits.
  let faceMinX = Infinity, faceMaxX = -Infinity, faceMinY = Infinity, faceMaxY = -Infinity;
  for (let i = 0; i < count; i++) {
    const fx = Math.floor(px[i] / faceCell), fy = Math.floor(py[i] / faceCell);
    if (fx < faceMinX) faceMinX = fx;
    if (fx > faceMaxX) faceMaxX = fx;
    if (fy < faceMinY) faceMinY = fy;
    if (fy > faceMaxY) faceMaxY = fy;
  }
  const faceRow = faceMaxY - faceMinY + 3;
  const faceCells = (faceMaxX - faceMinX + 3) * faceRow;
  const faceFlat = faceCells <= 8 * count + 4096 ? new Int32Array(faceCells) : null;
  let rootList = [];
  for (let i = 0; i < count; i++) if (nodes[i].parent === i) rootList.push(i);
  let firstRound = true;
  while (_markerDirtyList.length || firstRound) {
    // The components whose marker changed since last measured (all of them, the first time).
    const work = [];
    for (const index of _markerDirtyList) {
      _markerDirtyFlag[index] = 0;
      const root = markerFindRoot(nodes, index);
      if (!inWork[root]) {
        inWork[root] = 1;
        work.push(root);
      }
    }
    _markerDirtyList = [];
    for (const node of heldNodes) {
      const root = markerFindRoot(nodes, node.order), holderRoot = markerFindRoot(nodes, node.heldBy);
      if (root === holderRoot || (!firstRound && !inWork[root] && !inWork[holderRoot])) continue;
      const holder = nodes[node.heldBy];
      const own = nodes[root].size > 1 ? nodes[nodes[root].seed] : node;
      const near = markerPaintedDepth(node.sp.x, node.sp.y, node.loneUnit, 1, holder.sp.x, holder.sp.y, holder.loneUnit, 1, -margin) > -margin
        || markerDepthTo(nodes, own, holderRoot, nodes[root].size > 1 ? own.faceUnit : own.loneUnit, nodes[root].size, -margin) > -margin;
      if (near) markerUnion(nodes, root, holderRoot);
    }
    for (const index of work) inWork[index] = 0;
    firstRound = false;
    const sweep = rounds >= _markerMergeRoundLimit;
    rounds++;
    // The markers as they stand now, bucketed by their seed's coarse cell (one entry per marker, so a
    // group's neighbours are other markers, not every member behind them). A merge made later in this
    // round leaves a stale entry, which the seed check below skips; the merged marker is dirty and is
    // measured against a fresh bucketing next round, and overlap is symmetric.
    const markerGrid = faceFlat ? null : new Map();
    if (faceFlat) faceFlat.fill(-1);
    const live = [];
    for (const i of rootList) {
      if (nodes[i].parent !== i) continue;
      live.push(i);
      const seedIndex = nodes[i].seed, seedNode = nodes[seedIndex];
      const fx = Math.floor(seedNode.sp.x / faceCell), fy = Math.floor(seedNode.sp.y / faceCell);
      if (faceFlat) {
        const slot = (fx - faceMinX + 1) * faceRow + (fy - faceMinY + 1);
        cellNext[seedIndex] = faceFlat[slot];
        faceFlat[slot] = seedIndex;
      } else {
        const first = markerGrid.get(markerCellKey(fx, fy));
        cellNext[seedIndex] = first === undefined ? -1 : first;
        markerGrid.set(markerCellKey(fx, fy), seedIndex);
      }
    }
    rootList = live;
    // Lowest seed rank first, and each group merges with its lowest-rank overlapping neighbour, so which
    // pairs merge does not depend on where the grid's cell edges fall.
    if (work.length > 1) {
      // Sorted as numbers (rank, then index): a typed-array sort, not a comparator calling back per pair.
      const keys = new Float64Array(work.length);
      for (let k = 0; k < work.length; k++) keys[k] = nodes[nodes[work[k]].seed].rank * count + work[k];
      keys.sort();
      for (let k = 0; k < work.length; k++) work[k] = keys[k] % count;
    }
    for (const index of work) {
      const node = nodes[index];
      if (node.parent !== index || node.size < 2) continue;
      const seedNode = nodes[node.seed];
      // One merge per group per round (all of them in the final sweep): the face changes with it, so
      // the next round measures it again.
      const faceX = Math.floor(seedNode.sp.x / faceCell), faceY = Math.floor(seedNode.sp.y / faceCell);
      let best = -1, bestRank = Infinity;
      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          let i = faceFlat ? faceFlat[(faceX + dx - faceMinX + 1) * faceRow + (faceY + dy - faceMinY + 1)] : markerGrid.get(markerCellKey(faceX + dx, faceY + dy));
          if (i === undefined) i = -1;
          for (; i >= 0; i = cellNext[i]) {
            const other = nodes[i];
            if (!sweep && other.rank >= bestRank) continue;
            const otherRoot = markerFindRoot(nodes, i);
            if (otherRoot === index || nodes[nodes[otherRoot].seed] !== other) continue;
            if (markerDepthTo(nodes, seedNode, otherRoot, seedNode.faceUnit, node.size, threshold) > threshold) {
              if (sweep) markerUnion(nodes, index, otherRoot);
              else { best = otherRoot; bestRank = other.rank; }
            }
          }
        }
      }
      if (best >= 0) markerUnion(nodes, index, best);
    }
  }

  // Members of each component, chained through `mnext` in original order from its lowest index.
  const roots = [];
  const headOfRoot = new Int32Array(nodes.length).fill(-1);
  const mnext = new Int32Array(count).fill(-1), mtail = new Int32Array(count);
  for (let i = 0; i < nodes.length; i++) {
    const root = markerFindRoot(nodes, i);
    if (headOfRoot[root] < 0) { headOfRoot[root] = i; mtail[i] = i; roots.push(root); }
    else { const first = headOfRoot[root]; mnext[mtail[first]] = i; mtail[first] = i; }
  }
  // Each component becomes one group: { members: node indices in original order, seed: its lowest-ranked member }.
  // A chain wider than one world cell is cut along the cell grid (clusterCellLevel): one group per occupied cell,
  // anchored on the member nearest the cell's centre (on the visible map when any is). Then mergeOverlappingGroups
  // makes sure no painted face sits under another.
  let cellWidth = 0, cellLevel = null;
  const levelOf = () => {
    if (cellLevel === null) {
      cellLevel = clusterCellLevel(nodes, toScreen, dpr, memoryEntry && memoryEntry.level);
      cellWidth = cellLevel === null ? Infinity : Math.pow(2, cellLevel);
    }
    return cellWidth;
  };
  // What the next build remembers is each overlap chain's own seed and members (the pass that forms chains), not the
  // clusters cut from them: those follow from the layout alone, and an anchor chosen by the cut would feed back into
  // the next build's chains.
  const nextMemory = new Map();
  const chains = [];
  for (const root of roots) {
    const members = [];
    for (let i = headOfRoot[root]; i >= 0; i = mnext[i]) members.push(i);
    if (!countsOnly) nextMemory.set(nodes[nodes[root].seed].item, members.map((i) => nodes[i].item));
    chains.push({ root, members });
  }
  // The groups of the chains cut along a grid of `width`-wide world cells, their anchors placed and overlaps merged.
  const layoutAt = (width) => {
    let groups = [];
    let cutAny = false;
    for (const { root, members } of chains) {
      if (members.length < 2) { groups.push({ members, seed: nodes[root].seed, cut: false }); continue; }
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const i of members) {
        const point = nodes[i].item.point;
        if (point.x < minX) minX = point.x;
        if (point.x > maxX) maxX = point.x;
        if (point.y < minY) minY = point.y;
        if (point.y > maxY) maxY = point.y;
      }
      cutAny = true;
      const firstKind = nodes[members[0]].kind;
      const oneKind = members.every((i) => nodes[i].kind === firstKind);
      if (oneKind && Math.max(maxX - minX, maxY - minY) <= width) { groups.push({ members, seed: nodes[root].seed, cut: true }); continue; }
      // One cluster per kind in each cell it occupies.
      const byCell = new Map();
      for (const i of members) {
        const point = nodes[i].item.point;
        const cx = Math.floor((point.x - CLUSTER_GRID_ORIGIN) / width), cy = Math.floor((point.y - CLUSTER_GRID_ORIGIN) / width);
        const key = clusterWorldCellKey(nodes[i].kind, cx, cy);
        const cell = byCell.get(key);
        if (cell) cell.part.push(i); else byCell.set(key, { cx, cy, kind: nodes[i].kind, part: [i] });
      }
      for (const { cx, cy, kind, part } of byCell.values()) {
        if (part.length === 1) { groups.push({ members: part, seed: part[0], cut: true }); continue; }
        const slot = CLUSTER_KIND_SLOTS[kind] || [1, 1];
        const centreX = CLUSTER_GRID_ORIGIN + (cx + (slot[0] + 0.5) / 3) * width, centreY = CLUSTER_GRID_ORIGIN + (cy + (slot[1] + 0.5) / 3) * width;
        // The anchor is chosen below, once every cluster's candidates are known (placeClusterAnchors).
        groups.push({ members: part, seed: -1, cut: true, aim: { x: centreX, y: centreY }, key: `${cx},${cy},${kind}#${part[0]}` });
      }
    }
    // The anchors as first placed (before any merge or move) are what the next build starts from, so the same camera lays out
    // the same way build after build and a pan, which changes what is visible, moves none.
    const placedAnchors = cutAny ? placeClusterAnchors(nodes, groups, threshold, dpr, margin, nodeOfItem, memoryEntry && memoryEntry.anchors) : new Map();
    if (cutAny) groups = mergeOverlappingGroups(nodes, groups, threshold, dpr, margin, width);
    return { groups, placedAnchors, cutAny };
  };
  const firstWidth = chains.some((chain) => chain.members.length > 1) ? levelOf() : 0;
  let { groups, placedAnchors, cutAny } = layoutAt(firstWidth);
  // The map should show how places are spread, never one or two clusters where there is room for several: a cell wide
  // enough to hold a whole small view (or a patch that is all one kind) is tried again at half the width, up to
  // CLUSTER_MAX_REFINEMENTS times, each finer grid kept only when it shows more clusters. The common case (enough
  // clusters already) pays nothing. (Not for a what-if probe of a tapped group's own members, whose few clusters say
  // nothing about the live map: the probe must answer for the grid the live map uses. Nor for an opened cluster's members or search results, which are a narrowed view that taps zoom through.)
  // The level remembered is the one before any refinement, so a build with memory and a fresh one settle alike.
  const baseLevel = cellLevel;
  const shown = (layout) => layout.groups.filter((g) => g.members.length).length;
  for (let refined = 0; !countsOnly && memoryKey === "main" && refined < CLUSTER_MAX_REFINEMENTS && cutAny && Number.isFinite(cellWidth) && shown({ groups }) < CLUSTER_MIN_CLUSTERS; refined++) {
    const finer = layoutAt(cellWidth / 2);
    if (shown(finer) <= shown({ groups })) break;
    ({ groups, placedAnchors, cutAny } = finer);
    cellLevel -= 1;
    cellWidth /= 2;
  }
  // A compact patch (a town's ten pubs, trees in one clump) can still be one cluster after the grid has been halved, because
  // cells that are all within a face of each other merge again. Then place faces by spacing instead of by cell: seeds are
  // picked a face apart (each the member farthest from those already picked, starting from the one lowest in the world, so
  // a pan changes nothing), and every member joins its nearest seed. The faces cannot overlap by construction.
  if (!countsOnly && memoryKey === "main" && cutAny && shown({ groups }) < CLUSTER_MIN_CLUSTERS) {
    const spreadGroups = spacedClusterGroups(nodes, chains, dpr, margin);
    if (spreadGroups) {
      let merged = mergeOverlappingGroups(nodes, spreadGroups, threshold, dpr, margin, 0);
      // Sharing the places out again changes counts (and so chip widths): merge again until the faces stay clear.
      for (let before = Infinity; merged.length < before;) {
        before = merged.length;
        merged = mergeOverlappingGroups(nodes, partitionSpacedGroups(nodes, merged, dpr, margin), threshold, dpr, margin, 0);
      }
      if (shown({ groups: merged }) > shown({ groups })) {
        groups = merged;
        placedAnchors = new Map();
        cellWidth = 0;
      }
    }
  }
  // In lookup order (first member), so the same layout lists its markers the same way with or without memory.
  groups.sort((a, b) => a.members[0] - b.members[0]);
  if (countsOnly) {
    const sizes = [];
    for (const group of groups) if (group.members.length) sizes.push(group.members.length);
    return sizes;
  }
  const markers = [];
  for (const group of groups) {
    if (!group.members.length) continue;
    const seed = nodes[group.seed];
    const itemsByType = {};
    const items = new Array(group.members.length);
    let n = 0;
    for (const i of group.members) {
      const member = nodes[i];
      items[n++] = member.item;
      (itemsByType[member.type] || (itemsByType[member.type] = [])).push(member.item);
    }
    const types = Object.keys(itemsByType);
    const kind = clusterDominantKind(nodes, group.members);
    markers.push({
      items,
      itemsByType,
      itemType: types.length > 1 ? "_mega" : types[0],
      kind,
      screenPt: seed.sp,
      worldPt: seed.item.point,
      cellWidth: Number.isFinite(cellWidth) ? cellWidth : 0,
    });
  }
  const anchors = placedAnchors;
  _markerMemory.set(memoryKey, { seeds: nextMemory, level: baseLevel === null ? (memoryEntry && memoryEntry.level) : baseLevel, anchors });
  return markers;
}

// The smallest viewport scale in [minScale, maxScale] at which a tapped group's own members no
// longer form one marker, so a single tap on a cluster badge lands on its real sub-clusters or
// single pins instead of another badge. Runs buildMapMarkers on the members alone, projected
// flat at each candidate scale (world x scale; the heading-up rotation keeps distances), in a
// throwaway memory context that is deleted afterwards so the live map's marker memory is
// untouched. Bisects in log space with a fixed number of builds. Returns minScale when the
// members already split there, and null when they never do within the range (members on one
// spot, say), in which case the caller keeps its ordinary fit.
const CLUSTER_SPLIT_SEARCH_STEPS = 12;
// `largestShare` (below 1) asks for more than a first place peeling off: the scale at which no marker holds more
// than that share of the group. `probeAt(scale, run)` swaps in another projection for the what-if builds: it calls
// run(toScreen, tilted) with the group projected at `scale` the way the live map would draw it (the
// Community tap passes the tilted camera, which the flat default does not match).
function clusterSplitScale(group, minScale, maxScale, probeAt = null, { largestShare = 1 } = {}) {
  const byType = clusterItemsByType(group);
  const count = Object.values(byType).reduce((sum, list) => sum + list.length, 0);
  if (count < 2 || !(minScale > 0) || !(maxScale >= minScale)) return null;
  const stillOneMarker = (scale) => {
    const key = "cluster-split-probe";
    _markerMemory.delete(key);
    const build = (toScreen, tilted) => groupMapMarkers(byType, toScreen, key, tilted, true);
    let sizes;
    try {
      sizes = probeAt ? probeAt(scale, build) : build((p) => ({ x: p.x * scale, y: p.y * scale }), false);
    } finally {
      _markerMemory.delete(key);
    }
    // largestShare < 1: a group that only sheds a place or two at its edge is still, for a tap's purposes, one marker.
    return sizes.length === 1 || (largestShare < 1 && sizes.some((size) => size > count * largestShare));
  };
  if (!stillOneMarker(minScale)) return minScale;
  if (stillOneMarker(maxScale)) return null;
  let low = Math.log(minScale);
  let high = Math.log(maxScale);
  for (let i = 0; i < CLUSTER_SPLIT_SEARCH_STEPS; i += 1) {
    const mid = (low + high) / 2;
    if (stillOneMarker(Math.exp(mid))) low = mid;
    else high = mid;
  }
  return Math.exp(high);
}

// The scale a tap on a cluster zooms to (Nearby, see expandedClusterMinScale in js/app.js): the smallest in
// [minScale, maxScale] at which no marker holds more than `largestShare` of the group, found by one bisection over
// the whole range, so a group that only sheds a place at its edge does not count as split. A group that never
// falls into pieces by the ceiling but does separate somewhere is given the lowest scale probed where it did.
// null when it never separates (members on one spot), and the caller opens it as the Nearby list.
//
// Cost is bounded whatever the group's size: above CLUSTER_TAP_SAMPLE_LIMIT members the bisection runs on a
// deterministic spatially stratified sample of that many (one build of the sample per probe, a fixed 1 +
// CLUSTER_TAP_SEARCH_STEPS probes), and the answer is then checked against a larger sample (up to
// CLUSTER_TAP_VERIFY_LIMIT members, all of them for a smaller group) -- bumped, a bounded number of times, while
// more than `largestShare` of the group is still one marker. Each later tap re-solves for the smaller group it opens.
const CLUSTER_TAP_SAMPLE_LIMIT = 600;
const CLUSTER_TAP_VERIFY_LIMIT = 1500;
const CLUSTER_TAP_SEARCH_STEPS = 6;
const CLUSTER_TAP_VERIFY_STEPS = 1;
const CLUSTER_TAP_VERIFY_BUMP = 1.5;
const clusterTapStats = { probes: 0, verifies: 0 };

function clusterTapSample(byType, limit) {
  const entries = [];
  for (const type of Object.keys(byType)) for (const item of byType[type]) if (item && item.point) entries.push({ type, item });
  if (entries.length <= limit) return byType;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const { item } of entries) {
    minX = Math.min(minX, item.point.x); maxX = Math.max(maxX, item.point.x);
    minY = Math.min(minY, item.point.y); maxY = Math.max(maxY, item.point.y);
  }
  const cells = Math.max(1, Math.floor(Math.sqrt(limit)));
  const width = Math.max(1e-9, maxX - minX), height = Math.max(1e-9, maxY - minY);
  const chosen = new Set();
  const seen = new Set();
  entries.forEach((entry, index) => {
    const cx = Math.min(cells - 1, Math.floor((entry.item.point.x - minX) / width * cells));
    const cy = Math.min(cells - 1, Math.floor((entry.item.point.y - minY) / height * cells));
    const key = cy * cells + cx;
    if (!seen.has(key)) { seen.add(key); chosen.add(index); }
  });
  // The rest of the allowance by an even stride over what is left, so dense areas stay represented.
  const room = limit - chosen.size;
  const rest = entries.length - chosen.size;
  if (room > 0 && rest > 0) {
    const stride = rest / room;
    let next = 0, taken = 0;
    for (let i = 0; i < entries.length && taken < room; i += 1) {
      if (chosen.has(i)) continue;
      if (next >= taken * stride) { chosen.add(i); taken += 1; }
      next += 1;
    }
  }
  const sample = {};
  entries.forEach((entry, index) => { if (chosen.has(index)) (sample[entry.type] || (sample[entry.type] = [])).push(entry.item); });
  return sample;
}

function clusterTapScale(group, minScale, maxScale, { largestShare = 0.6, margin = 1.1 } = {}) {
  const full = clusterItemsByType(group);
  const total = Object.values(full).reduce((sum, list) => sum + list.length, 0);
  if (total < 2 || !(minScale > 0) || !(maxScale >= minScale)) return null;
  const sample = clusterTapSample(full, CLUSTER_TAP_SAMPLE_LIMIT);
  const key = "cluster-split-probe";
  // The largest marker's share of the members given, when they are laid out at `scale`.
  const shareAt = (members, scale, counter) => {
    counter();
    _markerMemory.delete(key);
    let sizes;
    try {
      sizes = groupMapMarkers(members, (p) => ({ x: p.x * scale, y: p.y * scale }), key, false, true);
    } finally {
      _markerMemory.delete(key);
    }
    const count = Object.values(members).reduce((sum, list) => sum + list.length, 0);
    return sizes.reduce((most, size) => Math.max(most, size), 0) / count;
  };
  const probe = (scale) => shareAt(sample, scale, () => { clusterTapStats.probes += 1; });
  const top = probe(maxScale);
  if (top >= 1) return null;
  let scale = maxScale;
  if (top <= largestShare) {
    let low = Math.log(minScale), high = Math.log(maxScale);
    for (let i = 0; i < CLUSTER_TAP_SEARCH_STEPS; i += 1) {
      const mid = (low + high) / 2;
      const share = probe(Math.exp(mid));
      if (share > largestShare) low = mid; else high = mid;
    }
    scale = Math.exp(high);
  } else {
    // Most of the group stays one marker even at the ceiling (a heap on one spot, the rest spread): the best a tap can
    // do is the first scale where it stops being one marker at all.
    let low = Math.log(minScale), high = Math.log(maxScale);
    for (let i = 0; i < CLUSTER_TAP_SEARCH_STEPS; i += 1) {
      const mid = (low + high) / 2;
      if (probe(Math.exp(mid)) < 1) high = mid; else low = mid;
    }
    scale = Math.exp(high);
  }
  const goal = top <= largestShare ? largestShare : 1 - 1e-9;
  if (sample !== full) {
    const checked = clusterTapSample(full, CLUSTER_TAP_VERIFY_LIMIT);
    // A thinner sample separates earlier than the group does: on an even spread the spacing between members shrinks
    // with the square root of how many there are, so start from that, then check against every member.
    const sampled = Object.values(sample).reduce((sum, list) => sum + list.length, 0);
    scale = Math.min(maxScale, scale * Math.sqrt(total / sampled) * margin);
    for (let i = 0; i < CLUSTER_TAP_VERIFY_STEPS && scale < maxScale; i += 1) {
      if (shareAt(checked, scale, () => { clusterTapStats.verifies += 1; }) <= goal) break;
      scale = Math.min(maxScale, scale * CLUSTER_TAP_VERIFY_BUMP);
    }
  } else {
    scale = Math.min(maxScale, scale * margin);
  }
  return scale;
}

// The dark green of a group's count chip; group footprints reuse it at low opacity.
const MARKER_COUNT_CHIP_COLOR = "#233d30";
// How far a footprint extends beyond its members' hull (ground plane, CSS px), with rounded corners.
const FOOTPRINT_PADDING_CSS_PX = 6;
// A footprint is only a hint of the ground a cluster stands for: a soft fill and no line, so it never competes with a town's
// border. It is never darker where kinds overlap (all footprints share one layer, so overlap is not stacked).
const FOOTPRINT_FILL_ALPHA = 0.07;
const FOOTPRINT_FILL_ALPHA_DARK = 0.08;
// The cluster that is open (just tapped) alone reads stronger: more fill, and a clear hairline outline in its kind's hue.
const FOOTPRINT_EMPHASIS_FILL = 1.8;
const FOOTPRINT_STROKE_ALPHA = 0.85;
const FOOTPRINT_STROKE_CSS_PX = 1.5;
// Beyond this many footprints the layer is always used (checking every pair for a shared box would cost more than it saves).
const FOOTPRINT_PAIR_CHECK_MAX = 64;
const FOOTPRINT_CORNER_SAMPLES = 12;

function footprintCross(o, a, b) {
  return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
}

function footprintHullHalf(list) {
  const hull = [];
  for (const p of list) {
    while (hull.length > 1 && footprintCross(hull[hull.length - 2], hull[hull.length - 1], p) <= 0) hull.pop();
    hull.push(p);
  }
  return hull;
}

// Monotone-chain hull of the actual member positions (duplicates collapse).
function footprintConvexHull(points) {
  const sorted = points.slice().sort((a, b) => a.x - b.x || a.y - b.y)
    .filter((p, i, all) => !i || p.x !== all[i - 1].x || p.y !== all[i - 1].y);
  if (sorted.length < 3) return sorted;
  return footprintHullHalf(sorted).slice(0, -1).concat(footprintHullHalf(sorted.slice().reverse()).slice(0, -1));
}

// The line that parts two convex hulls, as { nx, ny, at }: every point of `a` has nx*x + ny*y < at and every point of
// `b` has it greater, midway across the widest gap among their edge directions. Null when they touch or cross.
function footprintSeparator(a, b) {
  let best = null, bestGap = 1e-6;
  const tryAxis = (dx, dy) => {
    const length = Math.hypot(dx, dy);
    if (!(length > 0)) return;
    const nx = dx / length, ny = dy / length;
    let minA = Infinity, maxA = -Infinity, minB = Infinity, maxB = -Infinity;
    for (const p of a) { const d = p.x * nx + p.y * ny; if (d < minA) minA = d; if (d > maxA) maxA = d; }
    for (const p of b) { const d = p.x * nx + p.y * ny; if (d < minB) minB = d; if (d > maxB) maxB = d; }
    if (minB - maxA > bestGap) { bestGap = minB - maxA; best = { nx, ny, at: (maxA + minB) / 2 }; }
    if (minA - maxB > bestGap) { bestGap = minA - maxB; best = { nx: -nx, ny: -ny, at: -(minA + maxB) / 2 }; }
  };
  for (const hull of [a, b]) {
    for (let i = 0; i < hull.length; i++) {
      const p = hull[i], q = hull[(i + 1) % hull.length];
      tryAxis(q.y - p.y, p.x - q.x);
      // (A capsule or a single place has no area: its own direction parts hulls in one line.)
      if (hull.length < 3) tryAxis(q.x - p.x, q.y - p.y);
    }
  }
  if (a.length && b.length) tryAxis(b[0].x - a[0].x, b[0].y - a[0].y);
  return best;
}

// A lone pin's head in screen space relative to its point (see drawMapPinShape): 2.4R wide, rising
// 2.3R above the point, where R is 0.32 of the drawn pin size. `scale` is the pin's drawn zoom scale.
function pinHeadExtent(dpr, scale) {
  const radius = MAP_PNG_ICON_SIZE * dpr * scale * MAP_ICON_SCALE_UNSELECTED * 0.32;
  return { halfWidth: radius * 1.2, height: radius * 2.3 };
}

// The footprint of one group's own members: positions in the flat ground plane (`toFlat`), padded
// with rounded corners, then projected through the active tilt (`project`). The members' pin heads
// stand upright on screen above their points, so the head box of each member (`headOf(item)`, a
// { halfWidth, height } or null) is added in screen space and the whole is hulled again; no member
// pin then sits outside the footprint. Coincident members give a small round shape, collinear ones
// a capsule. Null when any point crosses the near-camera clip.
function groupFootprintPoints(items, toFlat, project, padding, headOf = null) {
  const points = [];
  const anchors = [];
  for (const item of items) {
    if (!item.point) continue;
    const p = toFlat(item.point);
    if (Number.isFinite(p.x) && Number.isFinite(p.y)) {
      points.push(p);
      if (headOf) anchors.push({ item, anchor: project(p) });
    }
  }
  const padded = [];
  for (const p of footprintConvexHull(points)) {
    for (let i = 0; i < FOOTPRINT_CORNER_SAMPLES; i++) {
      const angle = i * 2 * Math.PI / FOOTPRINT_CORNER_SAMPLES;
      padded.push({ x: p.x + Math.cos(angle) * padding, y: p.y + Math.sin(angle) * padding });
    }
  }
  let projected = footprintConvexHull(padded).map(project);
  if (projected.length < 3 || projected.some(p => !p)) return null;
  if (headOf) {
    const corners = [];
    for (const { item, anchor } of anchors) {
      const head = headOf(item);
      if (!head || !anchor) continue;
      corners.push({ x: anchor.x - head.halfWidth, y: anchor.y - head.height },
        { x: anchor.x + head.halfWidth, y: anchor.y - head.height },
        { x: anchor.x - head.halfWidth, y: anchor.y },
        { x: anchor.x + head.halfWidth, y: anchor.y });
    }
    if (corners.length) projected = footprintConvexHull(projected.concat(corners));
  }
  return projected;
}

// Which group markers draw a footprint, and its outline: [{ marker, points }]. Every group (more
// than one item) with a valid hull qualifies, whatever its neighbours on screen; lone pins draw
// none. `only` optionally limits which markers get an outline, so hulls are built only for groups
// that will paint. On the flat map the outline also covers each member's pin head at the scale it
// would draw as a lone pin. While the tilt is projecting (`tilted` and `tiltActive()`) it is only the padded ground hull projected through the tilt:
// upright head boxes over members spread in depth would stretch it up across the whole group.
// A group's hull is decided by the members on its own hull; the rest lie inside it and add nothing (the ground
// is an affine map of the world, so the world hull's vertices are the flat hull's), so a thousand-member
// group is outlined from a handful of members. Memoised per marker: its members never change. Used whenever
// every member's pin head is the same size. While a tilt is easing in or out (tiltInfluence() > 0) heads shrink
// by an eased, non-linear factor down the band, so an interior member can carry a taller head than every hull
// member; `footprintCover` then adds every member close enough to the outline to matter.
const _footprintHullItems = new WeakMap();
function footprintItems(marker, headOf, tilted) {
  if (marker.items.length < 12) return marker.items;
  let hull = _footprintHullItems.get(marker);
  if (!hull) {
    const cloud = [];
    for (const item of marker.items) if (item.point) cloud.push({ x: item.point.x, y: item.point.y, item });
    hull = footprintConvexHull(cloud).map(entry => entry.item);
    _footprintHullItems.set(marker, hull);
  }
  return hull;
}

// The members that decide a group's footprint while pin heads differ in size: the hull members, plus every other
// member whose point lies within one head's reach (the largest head box's diagonal, at the map's own pin scale,
// which no tilt scale exceeds) of the ground outline they make. A member further inside has its whole head box
// inside that outline, so it cannot change the hull, whatever its own head size. Cost is one distance test per
// non-hull member against the outline's edges, with no hull rebuilt over them.
function footprintCover(marker, toFlat, project, padding, dpr) {
  const base = footprintItems(marker, null, false);
  if (base === marker.items) return base;
  const outline = groupFootprintPoints(base, toFlat, project, padding, null);
  if (!outline || outline.length < 3) return marker.items;
  const head = pinHeadExtent(dpr, mapEmojiScale());
  const reach = Math.hypot(head.halfWidth, head.height);
  let area = 0;
  for (let i = 0; i < outline.length; i++) {
    const a = outline[i], b = outline[(i + 1) % outline.length];
    area += a.x * b.y - b.x * a.y;
  }
  const sign = area >= 0 ? 1 : -1;
  const edges = outline.map((a, i) => {
    const b = outline[(i + 1) % outline.length];
    const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    return { ax: a.x, ay: a.y, nx: -(b.y - a.y) / length * sign, ny: (b.x - a.x) / length * sign };
  });
  const cover = new Set(base);
  for (const item of marker.items) {
    if (cover.has(item) || !item.point) continue;
    const flat = toFlat(item.point);
    const at = project(flat);
    if (!at || !Number.isFinite(at.x) || !Number.isFinite(at.y)) { cover.add(item); continue; }
    let inside = Infinity;
    for (const e of edges) {
      const d = (at.x - e.ax) * e.nx + (at.y - e.ay) * e.ny;
      if (d < inside) inside = d;
      if (inside < reach) break;
    }
    if (inside < reach) cover.add(item);
  }
  return [...cover];
}

// Sutherland-Hodgman: a convex polygon clipped to a convex one (either winding).
function footprintClipConvex(subject, clip) {
  let area = 0;
  for (let i = 0; i < clip.length; i++) {
    const a = clip[i], b = clip[(i + 1) % clip.length];
    area += a.x * b.y - b.x * a.y;
  }
  const sign = area >= 0 ? 1 : -1;
  let output = subject;
  for (let i = 0; i < clip.length && output.length; i++) {
    const a = clip[i], b = clip[(i + 1) % clip.length];
    const side = (p) => sign * ((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x));
    const input = output;
    output = [];
    for (let k = 0; k < input.length; k++) {
      const cur = input[k], prev = input[(k + input.length - 1) % input.length];
      const sc = side(cur), sp = side(prev);
      if (sc >= 0) {
        if (sp < 0) { const t = sp / (sp - sc); output.push({ x: prev.x + (cur.x - prev.x) * t, y: prev.y + (cur.y - prev.y) * t }); }
        output.push(cur);
      } else if (sp >= 0) {
        const t = sp / (sp - sc);
        output.push({ x: prev.x + (cur.x - prev.x) * t, y: prev.y + (cur.y - prev.y) * t });
      }
    }
  }
  return output;
}

// A cluster's members split by the world cell they stand in (cells are `marker.cellWidth` wide, the grid the cluster was
// cut along): [{ cx, cy, items }]. Fixed for a marker, so memoised. A marker built without a grid is one piece.
const _footprintPieces = new WeakMap();
const _footprintOwners = new WeakMap();
const _footprintMemo = new WeakMap();
// The face boxes of one marker set, for one camera (keyed by where its first group projects).
let _footprintFaces = null;
function footprintPieces(marker) {
  let pieces = _footprintPieces.get(marker);
  if (pieces) return pieces;
  const width = marker.cellWidth;
  if (!(width > 0)) {
    pieces = [{ cx: 0, cy: 0, items: marker.items, whole: true }];
  } else {
    const byCell = new Map();
    for (const item of marker.items) {
      if (!item.point) continue;
      const cx = Math.floor((item.point.x - CLUSTER_GRID_ORIGIN) / width), cy = Math.floor((item.point.y - CLUSTER_GRID_ORIGIN) / width);
      const key = `${cx},${cy}`;
      const piece = byCell.get(key);
      if (piece) piece.items.push(item); else byCell.set(key, { cx, cy, items: [item] });
    }
    pieces = [...byCell.values()];
  }
  _footprintPieces.set(marker, pieces);
  return pieces;
}

// Which edges of a footprint piece are cuts (along a cell edge or another face's box) and not the cluster's own hull: only
// the hull is outlined, so a cut never draws as a ruled line or a rectangle. `lines` are polygons whose sides are the cut lines.
function footprintPointSegmentDistance(p, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const length2 = dx * dx + dy * dy;
  const t = length2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / length2)) : 0;
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}
function footprintCutEdges(points, lines, tolerance = 0.75, axes = []) {
  return points.map((a, i) => {
    const b = points[(i + 1) % points.length];
    // A cut along a face box is a straight run along one of its four sides' lines (axis-aligned, as long as the hull).
    for (const axis of axes) {
      if (axis.x !== undefined && Math.abs(a.x - axis.x) <= tolerance && Math.abs(b.x - axis.x) <= tolerance) return true;
      if (axis.y !== undefined && Math.abs(a.y - axis.y) <= tolerance && Math.abs(b.y - axis.y) <= tolerance) return true;
    }
    for (const line of lines) {
      for (let k = 0; k < line.length; k++) {
        const c = line[k], d = line[(k + 1) % line.length];
        if (footprintPointSegmentDistance(a, c, d) <= tolerance && footprintPointSegmentDistance(b, c, d) <= tolerance) return true;
      }
    }
    return false;
  });
}

// Each cluster's footprint is one polygon per world cell it occupies: the padded hull of the members standing in that cell
// (and their pin heads), clipped to the cell itself. Cells do not overlap and a cell has one owner, so no two footprints
// ever overlap; a head or the padding that would stick out past a cell's edge is cut at the seam, but every member's own
// point is inside its piece. A piece is also cut back (by one side of the face's box, when that keeps all its members)
// where it would run under a neighbouring cluster's face. The hull of a big cell is decided by its few hull members.
function markerFootprints(markers, toFlat, project = p => p, only = null, tilted = false) {
  const dpr = pixelRatio();
  const padding = FOOTPRINT_PADDING_CSS_PX * dpr;
  // Heading-up without a real tilt projects nothing, so its heads still sit over their points.
  const headOf = tilted && tiltActive() ? null : item => pinHeadExtent(dpr, markerLoneScale(item, tilted));
  const result = [];
  // Which cluster stands in each world cell (a cell has one owner).
  // (Per marker set: the markers of one build never change.)
  let owners = _footprintOwners.get(markers);
  if (!owners) {
    owners = new Map();
    for (const marker of markers) {
      if (marker.items.length < 2 || !(marker.cellWidth > 0)) continue;
      for (const piece of footprintPieces(marker)) owners.set(clusterWorldCellKey(marker.kind, piece.cx, piece.cy), marker);
    }
    _footprintOwners.set(markers, owners);
  }
  let faces = null;
  const faceGrid = () => {
    if (faces) return faces;
    const first = markers.find((m) => m.items.length > 1 && m.worldPt);
    const probe = first ? project(toFlat(first.worldPt)) : null;
    const stamp = probe ? `${probe.x.toFixed(2)},${probe.y.toFixed(2)},${dpr},${tilted}` : "";
    if (_footprintFaces && _footprintFaces.markers === markers && _footprintFaces.stamp === stamp && stamp) return (faces = _footprintFaces.grid);
    faces = new Map();
    const cell = 160 * dpr;
    for (const marker of markers) {
      if (marker.items.length < 2 || !marker.worldPt) continue;
      const at = project(toFlat(marker.worldPt));
      if (!at || !Number.isFinite(at.x) || !Number.isFinite(at.y)) continue;
      const rect = clusterMarkerRect(at.x, at.y, marker.items.length, dpr, 1);
      const entry = { marker, rect };
      for (let cx = Math.floor(rect.left / cell); cx <= Math.floor(rect.right / cell); cx++) {
        for (let cy = Math.floor(rect.top / cell); cy <= Math.floor(rect.bottom / cell); cy++) {
          const key = clusterCellKey(cx, cy);
          const list = faces.get(key);
          if (list) list.push(entry); else faces.set(key, [entry]);
        }
      }
    }
    faces.cell = cell;
    _footprintFaces = { markers, stamp, grid: faces };
    return faces;
  };
  // Clusters placed by spacing have no cell edges: each pair of one kind is cut along the line between their members.
  let spaced = null;
  const spacedHulls = () => spaced || (spaced = markers.filter((m) => m.items.length > 1 && !(m.cellWidth > 0)).map((marker) => {
    const hull = footprintConvexHull(footprintItems(marker, null, false).map((item) => project(toFlat(item.point))).filter(Boolean));
    return { marker, hull };
  }));
  const clipToNeighbours = (marker, points, cutLines) => {
    const own = spacedHulls().find((entry) => entry.marker === marker);
    if (!own) return points;
    const big = 1e5;
    for (const other of spaced) {
      if (other === own || other.marker.kind !== marker.kind || points.length < 3) continue;
      const line = footprintSeparator(own.hull, other.hull);
      if (!line) continue;
      const { nx, ny, at } = line;
      if (points.every((p) => p.x * nx + p.y * ny <= at)) continue;
      const on = { x: nx * at, y: ny * at };
      const side = [
        { x: on.x - ny * big, y: on.y + nx * big }, { x: on.x + ny * big, y: on.y - nx * big },
        { x: on.x + ny * big - nx * big, y: on.y - nx * big - ny * big }, { x: on.x - ny * big - nx * big, y: on.y + nx * big - ny * big },
      ];
      points = footprintClipConvex(points, side);
      cutLines.push(side);
    }
    return points;
  };
  const inside = (polygon, p) => {
    let sign = 0;
    for (let i = 0; i < polygon.length; i++) {
      const a = polygon[i], b = polygon[(i + 1) % polygon.length];
      const cross = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
      if (Math.abs(cross) < 1e-6) continue;
      const here = cross > 0 ? 1 : -1;
      if (sign && here !== sign) return false;
      sign = here;
    }
    return true;
  };
  for (const marker of markers) {
    if (marker.items.length < 2) continue;
    if (only && !only.has(marker)) continue;
    // Redrawn unchanged while the camera rests: the same camera (where the group and its last member project to) and
    // the same set of neighbours give the same polygons.
    const last = marker.items[marker.items.length - 1];
    const here = marker.worldPt ? project(toFlat(marker.worldPt)) : null, there = last.point ? project(toFlat(last.point)) : null;
    const memoKey = here && there ? `${here.x.toFixed(2)},${here.y.toFixed(2)},${there.x.toFixed(2)},${there.y.toFixed(2)},${dpr},${tilted},${tiltActive()},${mapEmojiScale()}` : null;
    const memo = memoKey ? _footprintMemo.get(marker) : null;
    if (memo && memo.key === memoKey && memo.markers === markers) { result.push({ marker, points: memo.points, polygons: memo.polygons }); continue; }
    const polygons = [];
    for (const piece of footprintPieces(marker)) {
      const cutLines = [], cutAxes = [];
      const sub = piece.whole ? marker : piece;
      const varied = headOf && tilted && sub.items.length >= 12 && typeof tiltInfluence === "function" && tiltInfluence() > 0;
      let points = groupFootprintPoints(varied ? footprintCover(sub, toFlat, project, padding, dpr) : footprintItems(sub, headOf, tilted), toFlat, project, padding, headOf);
      if (!points) continue;
      if (piece.whole) {
        points = clipToNeighbours(marker, points, cutLines);
        if (points.length < 3) continue;
      }
      if (!piece.whole) {
        // Cut only along the edges of this cell that another cluster's cell touches (a diagonal neighbour counts as
        // its vertical edge); where nothing is next door the piece keeps its full padding and heads.
        const width = marker.cellWidth;
        const taken = (dx, dy) => { const other = owners.get(clusterWorldCellKey(marker.kind, piece.cx + dx, piece.cy + dy)); return other !== undefined && other !== marker; };
        const left = taken(-1, 0) || taken(-1, -1) || taken(-1, 1), right = taken(1, 0) || taken(1, -1) || taken(1, 1);
        const above = taken(0, -1), below = taken(0, 1);
        if (left || right || above || below) {
          const x0 = CLUSTER_GRID_ORIGIN + (piece.cx - (left ? 0 : 1)) * width, x1 = CLUSTER_GRID_ORIGIN + (piece.cx + (right ? 1 : 2)) * width;
          const y0 = CLUSTER_GRID_ORIGIN + (piece.cy - (above ? 0 : 1)) * width, y1 = CLUSTER_GRID_ORIGIN + (piece.cy + (below ? 1 : 2)) * width;
          const corners = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(([x, y]) => project(toFlat({ x, y })));
          if (corners.some((c) => !c || !Number.isFinite(c.x) || !Number.isFinite(c.y))) continue;
          points = footprintClipConvex(points, corners);
          if (points.length < 3) continue;
          cutLines.push(corners);
        }
      }
      // Keep clear of other clusters' faces: cut along the face box side that leaves the piece the most room and
      // every member of it still inside.
      const grid = faceGrid();
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const p of points) { minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y); }
      const near = new Set();
      for (let cx = Math.floor(minX / grid.cell); cx <= Math.floor(maxX / grid.cell); cx++) {
        for (let cy = Math.floor(minY / grid.cell); cy <= Math.floor(maxY / grid.cell); cy++) {
          for (const entry of grid.get(clusterCellKey(cx, cy)) || []) if (entry.marker !== marker && entry.marker.kind === marker.kind) near.add(entry);
        }
      }
      let parts = [points];
      for (const { rect } of near) {
        if (rect.right <= minX || rect.left >= maxX || rect.bottom <= minY || rect.top >= maxY) continue;
        cutAxes.push({ x: rect.left }, { x: rect.right }, { y: rect.top }, { y: rect.bottom });
        const memberPoints = footprintItems(piece.whole ? marker : piece, null, false).map((item) => project(toFlat(item.point))).filter(Boolean);
        const big = 1e9;
        const sides = [
          [{ x: rect.left, y: -big }, { x: rect.left, y: big }, { x: -big, y: big }, { x: -big, y: -big }],
          [{ x: rect.right, y: -big }, { x: big, y: -big }, { x: big, y: big }, { x: rect.right, y: big }],
          [{ x: -big, y: rect.top }, { x: big, y: rect.top }, { x: big, y: -big }, { x: -big, y: -big }],
          [{ x: -big, y: rect.bottom }, { x: -big, y: big }, { x: big, y: big }, { x: big, y: rect.bottom }],
        ];
        const next = [];
        for (const part of parts) {
          let best = null, bestArea = -1;
          for (const side of sides) {
            const cut = footprintClipConvex(part, side);
            if (cut.length < 3 || !memberPoints.every((m) => inside(cut, m) || !inside(part, m))) continue;
            let area = 0;
            for (let i = 0; i < cut.length; i++) { const a = cut[i], b = cut[(i + 1) % cut.length]; area += a.x * b.y - b.x * a.y; }
            if (Math.abs(area) > bestArea) { bestArea = Math.abs(area); best = cut; }
          }
          if (best) { next.push(best); continue; }
          // Members on both sides of the face: what is left of it, right of it, and above and below it, as pieces.
          const strips = [
            [{ x: -big, y: -big }, { x: rect.left, y: -big }, { x: rect.left, y: big }, { x: -big, y: big }],
            [{ x: rect.right, y: -big }, { x: big, y: -big }, { x: big, y: big }, { x: rect.right, y: big }],
            [{ x: rect.left, y: -big }, { x: rect.right, y: -big }, { x: rect.right, y: rect.top }, { x: rect.left, y: rect.top }],
            [{ x: rect.left, y: rect.bottom }, { x: rect.right, y: rect.bottom }, { x: rect.right, y: big }, { x: rect.left, y: big }],
          ];
          for (const strip of strips) {
            const cut = footprintClipConvex(part, strip);
            if (cut.length >= 3) next.push(cut);
          }
        }
        parts = next;
      }
      // Never trade a member's own point for clear space: if the cuts left one outside, keep the piece whole.
      if (parts.length !== 1 || parts[0] !== points) {
        const everyone = parts.length > 1 ? piece.items : footprintItems(piece.whole ? marker : piece, null, false);
        const uncovered = everyone.some((item) => { const m = project(toFlat(item.point)); return m && !parts.some((part) => inside(part, m)); });
        if (uncovered) parts = [points];
      }
      for (const part of parts) {
        part.cuts = cutLines.length || cutAxes.length ? footprintCutEdges(part, cutLines, 0.75, cutAxes) : null;
        polygons.push(part);
      }
    }
    if (polygons.length) {
      let largest = polygons[0];
      for (const polygon of polygons) if (polygon.length > largest.length) largest = polygon;
      result.push({ marker, points: largest, polygons });
      if (memoKey) _footprintMemo.set(marker, { key: memoKey, markers, points: largest, polygons });
    }
  }
  return result;
}

// The ground-plane and tilt projections a footprint hull needs for the toScreen a draw path uses.
// The overlay's toScreen already includes the tilt while the heading eases in (worldToScreenForOverlay
// delegates to worldToScreen), so it cannot be projected a second time; the hull is instead built on the
// flat ground plane at the eased heading and tilted once, exactly as at rest, so it stays in 3D for the ease.
function footprintProjection(toScreen, tilted) {
  const easing = tilted && state.headingUpEntryAnim != null;
  if (!tilted || easing) {
    return { toFlat: worldToScreenFlat, project: tiltActive() ? tiltProjectScreenPoint : p => p };
  }
  const projects = tiltActive() && state.userLocation;
  return { toFlat: worldToScreenForOverlay, project: projects ? tiltProjectScreenPoint : p => p };
}

// The items of a tapped group by category: every marker carries this, and a hand-built
// single-category group ({ itemType, items }) reads the same way.
function clusterItemsByType(group) {
  if (group.itemsByType) return group.itemsByType;
  return group.itemType ? { [group.itemType]: group.items || [] } : {};
}

// Every draw() call rebuilds the markers from scratch (buildMapMarkers above), so there's no
// persistent cluster identity to animate between frames -- only the underlying items (the same
// tree/place/cow objects every frame, drawn fresh each time) have one. This tracks, per item,
// the cluster size it was drawn in last frame; when that jumps from a lone pin (1) to a group
// (>1) it's a genuine merge, and rather than just vanishing there, the item's own pin shrinks
// away to nothing while the cluster's pin grows in. Deliberately a size change, not a slide to
// the centroid (tried first, then dropped): a slide has to interpolate a screen *position*
// across frames, and the ordinary way a merge actually happens is mid pan/zoom, where the
// camera transform itself changes every frame -- a slide either has to fight that motion from a
// position frozen at join start, or constantly re-derive it, and either way reads as nothing at
// all or a glitch right when the zoom that caused the merge is what you're looking at. A pure
// size change has no such problem: every pin, shrinking or not, is always drawn at wherever
// *this* frame's camera already puts it -- only how big it's drawn changes. A cooldown after
// each animation finishes stops an item sitting right on the clustering radius boundary from
// restarting the shrink every time a pan/zoom nudges it in and out of range.
const CLUSTER_JOIN_ANIMATION_MS = 260;
const CLUSTER_JOIN_COOLDOWN_MS = 400;
// A pin scaled to exactly 0 hits drawImage's zero-size edge case in some engines and is
// pointless to attempt anyway (nothing would be visible); this floor keeps it a real, if tiny,
// draw for the first frame of a shrink or grow.
const CLUSTER_JOIN_MIN_SCALE = 0.05;
// Keyed by the item object, so an item that leaves the data takes its entry with it.
let _prevClusterSizeByItem = new WeakMap();
const _clusterJoinAnimations = new Map();
const _clusterJoinCooldownUntil = new Map();

function easeOutCubic(t) {
  return 1 - Math.pow(1 - t, 3);
}

// Filter changes are rendered on canvas, so a CSS transition cannot animate the pins without
// also scaling the whole map bitmap. Keep the motion at the marker level instead: new pins fade
// in at their normal size, while pins removed by a filter fade first and only shrink during the
// final part of their exit. The short duration keeps this perceptual polish from making a filter
// feel slow, and the artwork itself is still drawn through the normal high-resolution icon paths.
const FILTER_PIN_ANIMATION_MS = 340;
const FILTER_PIN_ENTER_POP_SCALE = 1.05;
const FILTER_PIN_ENTER_POP_PEAK = 0.2;
const FILTER_PIN_ENTER_POP_END = 0.58;
const FILTER_PIN_EXIT_SCALE = 0.06;
const FILTER_PIN_EXIT_SHRINK_START = 0.64;
const _filterPinAnimations = new Map();

function filterPinAnimationFor(item, now = performance.now()) {
  const animation = _filterPinAnimations.get(item);
  if (!animation) return null;
  const progress = clamp((now - animation.startedAt) / (animation.durationMs || FILTER_PIN_ANIMATION_MS), 0, 1);
  if (progress >= 1) return null;
  const alphaProgress = easeOutCubic(progress);
  const enterPopProgress = animation.direction === "enter"
    ? progress <= FILTER_PIN_ENTER_POP_PEAK
      ? easeOutCubic(progress / FILTER_PIN_ENTER_POP_PEAK)
      : 1 - Math.pow(
        clamp((progress - FILTER_PIN_ENTER_POP_PEAK) /
          (FILTER_PIN_ENTER_POP_END - FILTER_PIN_ENTER_POP_PEAK), 0, 1),
        3,
      )
    : 0;
  const shrinkProgress = animation.direction === "exit"
    ? clamp((progress - FILTER_PIN_EXIT_SHRINK_START) / (1 - FILTER_PIN_EXIT_SHRINK_START), 0, 1)
    : 0;
  const scaleProgress = easeOutCubic(shrinkProgress);
  return {
    scale: animation.direction === "enter"
      ? animation.fromScale + (FILTER_PIN_ENTER_POP_SCALE - animation.fromScale) * enterPopProgress
      : animation.fromScale + (animation.toScale - animation.fromScale) * scaleProgress,
    alpha: animation.fromAlpha + (animation.toAlpha - animation.fromAlpha) * alphaProgress,
  };
}

function filterPinClusterScale(cluster, now = performance.now()) {
  let scale = 1;
  if (!_filterPinAnimations.size) return scale;
  for (const item of cluster.items || []) {
    const animation = filterPinAnimationFor(item, now);
    if (animation) scale = Math.min(scale, animation.scale);
  }
  return scale;
}

function filterPinTransitionActive(now = performance.now()) {
  let active = false;
  for (const [item, animation] of _filterPinAnimations) {
    if (now - animation.startedAt >= (animation.durationMs || FILTER_PIN_ANIMATION_MS)) {
      _filterPinAnimations.delete(item);
    } else {
      active = true;
    }
  }
  return active;
}

// The pins that a change of filters set going are not seen coming or going: the map they were on has gone.
function forgetFilterPins() { _filterPinAnimations.clear(); }

// Called immediately after state.overviewFilters changes, while `previousLookup` still holds
// the pins from the previous filter set. The next lookup is built from the new state and the
// two sets are compared by object identity, which matches the renderer's existing dataset
// model and avoids introducing a synthetic marker key for every feature type.
function beginOverviewFilterPinTransition(previousLookup) {
  resetMarkerGroupMemory();
  if (!previousLookup || (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches)) {
    _filterPinAnimations.clear();
    return;
  }
  const nextLookup = buildNearbyIconLookup();
  const now = performance.now();
  _filterPinAnimations.clear();
  for (const type of MARKER_TYPES) {
    const before = previousLookup[type] || new Set();
    const after = nextLookup[type] || new Set();
    for (const item of after) {
      if (!before.has(item)) {
        _filterPinAnimations.set(item, {
          startedAt: now,
          fromScale: 1,
          toScale: 1,
          fromAlpha: 0,
          toAlpha: 1,
          direction: "enter",
          type,
        });
      }
    }
    for (const item of before) {
      if (!after.has(item)) {
        _filterPinAnimations.set(item, {
          startedAt: now,
          fromScale: 1,
          toScale: FILTER_PIN_EXIT_SCALE,
          fromAlpha: 1,
          toAlpha: 0,
          direction: "exit",
          type,
        });
      }
    }
  }
  if (_filterPinAnimations.size && typeof requestDraw === "function") requestDraw();
}

// The ahead view has chosen again: the finds that come and go use the same marker-level fades, picking up a fade already
// running rather than restarting it. A find coming on does so quickly (--motion-fast): the reader has just turned to it.
function beginAheadPinTransition(previousLookup, nextLookup) {
  if (prefersReducedMotion() || markerGroupingPaused()) return;
  const now = performance.now();
  const enterMs = motionToken("--motion-fast", 120);
  for (const type of MARKER_TYPES) {
    const before = previousLookup[type] || new Set();
    const after = nextLookup[type] || new Set();
    const fade = (item, direction) => {
      const running = filterPinAnimationFor(item, now);
      _filterPinAnimations.set(item, {
        startedAt: now, fromScale: 1, toScale: direction === "enter" ? 1 : FILTER_PIN_EXIT_SCALE,
        fromAlpha: running ? running.alpha : direction === "enter" ? 0 : 1, toAlpha: direction === "enter" ? 1 : 0, direction, type,
        durationMs: direction === "enter" ? enterMs : undefined,
      });
    };
    for (const item of after) if (!before.has(item)) fade(item, "enter");
    for (const item of before) if (!after.has(item)) fade(item, "exit");
  }
  requestDraw();
}

// Removed pins are no longer part of the active lookup, so draw them briefly on the overlay
// while they shrink. This keeps the normal clustered renderer authoritative for visible pins,
// and means the outgoing marker never has to be resurrected in the hit-test lookup.
function drawFilterTransitionPins(ctx, toScreen) {
  _drawnTransitionSpecs = [];
  if (!filterPinTransitionActive() || hasRealSelection() || pinsHiddenBySelection(true)) return;
  const dpr = pixelRatio();
  const iconSize = MAP_PNG_ICON_SIZE * dpr * mapEmojiScale() * aheadPinScale() * MAP_ICON_SCALE_UNSELECTED;
  const reveal = framePinFade();
  if (reveal < PIN_ALPHA_VISIBLE_MIN) return;
  for (const [item, animation] of _filterPinAnimations) {
    if (animation.direction !== "exit") continue;
    const stateAtFrame = filterPinAnimationFor(item);
    if (!stateAtFrame || !item.point) continue;
    const point = toScreen(item.point);
    const tiltScale = typeof tiltPinScale === "function" ? tiltPinScale(item.point) : 1;
    const scale = stateAtFrame.scale * tiltScale;
    if (!isNearCanvas(point, iconSize * 2)) continue;
    _drawnTransitionSpecs.push({ worldPt: item.point, count: 1, scale: iconSize * scale / (MAP_PNG_ICON_SIZE * MAP_ICON_SCALE_UNSELECTED * dpr) });
    ctx.save();
    ctx.globalAlpha = reveal * stateAtFrame.alpha;
    drawItemPin(ctx, animation.type, item, point.x, point.y, iconSize * scale);
    ctx.restore();
  }
}

// Resolves every in-flight cluster-join animation to its settled end state immediately, with
// no further frames of shrinking/growing. stopViewportAnimation() (js/app.js) calls this: that
// function already means "abruptly snap to now, no animation in flight" for the *camera*, and a
// pin-level animation left running past that point is the same kind of staleness -- the camera
// has stopped changing, so a merge that was genuinely still converging a moment ago has nothing
// left to converge *toward* that isn't already on screen. Without this, an animation that
// started during whatever camera motion just got interrupted keeps running for up to
// CLUSTER_JOIN_ANIMATION_MS afterwards against an unmoving view, which is exactly what made the
// "settle the camera, draw once, screenshot" pattern several e2e specs use flaky: the settled
// frame could still catch pins mid-shrink depending on exactly when the interruption landed.
function settleClusterJoinAnimations() {
  _clusterJoinAnimations.clear();
  // Also forget which size each item was last drawn in: a lone-to-group jump is what starts a
  // join, so without this the very next draw after a camera change would start one again.
  _prevClusterSizeByItem = new WeakMap();
  _joinTrackedReset();
}

// Returns null when a cluster's items should draw exactly as they always have (a lone pin, or
// a group with no merge in flight). Otherwise returns { shrinking, badgeScale }: shrinking is
// one { item, scale } per item still shrinking away at its own pin position, for the caller to
// draw with that item's own icon at `iconSize * scale` in place of (or alongside) the merged
// pin; badgeScale is how large to draw the merged pin/count-badge -- full size unless every
// member is newly joining (a brand-new cluster forming from scratch), in which case the badge
// grows in with the same motion so it doesn't just pop in at full size the instant the last pin
// arrives.
let _joinTracked = new WeakSet();
function _joinTrackedReset() { _joinTracked = new WeakSet(); }
function clusterJoinAnimationState(cluster, now = performance.now()) {
  const items = cluster.items;
  // A group already tracked this build, with no join animation in flight, has nothing to do: its members' sizes were
  // recorded when it was first seen and a merge only ever starts from a group not seen before.
  if (items.length > 1 && !_clusterJoinAnimations.size && _joinTracked.has(items)) return null;
  if (items.length > 1) _joinTracked.add(items);
  if (items.length <= 1) {
    const only = items[0];
    if (only) {
      if (_clusterJoinAnimations.size) _clusterJoinAnimations.delete(only);
      // A pin that stayed lone is not written again each frame.
      if (_prevClusterSizeByItem.get(only) !== 1) _prevClusterSizeByItem.set(only, 1);
    }
    return null;
  }

  const shrinking = [];
  let maxEased = 0;
  // A cluster is "forming from scratch" -- and so gets its badge growing in alongside the
  // shrinking pins -- only while every single member is still mid-join. The moment any member
  // has no active join (it was already a settled part of a bigger cluster, or its join just
  // finished), the badge itself already exists at full size: only wasLone, captured once when
  // each item's own animation was created, decides this, never a fresh per-frame lookup -- by
  // the second frame _prevClusterSizeByItem already reads the merged size for every member,
  // which would otherwise make a long-settled cluster look "new" again.
  let allStillJoiningFromScratch = true;
  for (const item of items) {
    let anim = _clusterJoinAnimations.get(item);
    if (!anim) {
      // Strictly "was drawn alone last frame", not merely "never tracked" -- the latter is also
      // true the first time an item is ever seen at all (page load, entering the nearby set),
      // when it was never actually visible as a separate pin for this animation to shrink away
      // from.
      const wasLone = _prevClusterSizeByItem.get(item) === 1;
      if (wasLone && !(_clusterJoinCooldownUntil.get(item) > now)) {
        anim = { startedAt: now, wasLone };
        _clusterJoinAnimations.set(item, anim);
      }
    }
    if (anim) {
      const t = Math.min(1, (now - anim.startedAt) / CLUSTER_JOIN_ANIMATION_MS);
      if (t >= 1) {
        _clusterJoinAnimations.delete(item);
        _clusterJoinCooldownUntil.set(item, now + CLUSTER_JOIN_COOLDOWN_MS);
        allStillJoiningFromScratch = false;
      } else {
        if (!anim.wasLone) allStillJoiningFromScratch = false;
        const eased = easeOutCubic(t);
        maxEased = Math.max(maxEased, eased);
        shrinking.push({ item, scale: Math.max(CLUSTER_JOIN_MIN_SCALE, 1 - eased) });
      }
    } else {
      allStillJoiningFromScratch = false;
    }
    if (_prevClusterSizeByItem.get(item) !== items.length) _prevClusterSizeByItem.set(item, items.length);
  }

  if (!shrinking.length) return null;
  if (typeof requestDraw === "function") requestDraw();
  const badgeScale = allStillJoiningFromScratch ? Math.max(CLUSTER_JOIN_MIN_SCALE, maxEased) : 1;
  return { shrinking, badgeScale };
}

function landmarkClusterKey(place) {
  if (isPubCategory(place)) return "pub";
  if (isCafeCategory(place)) return "cafe";
  if (isShopCategory(place)) return "shop";
  if (isTransportCategory(place)) return `transport_${getTransportType(place) || "bus"}`;
  // Cluster by the pin a place would draw, so two things that look the same
  // group together and two that do not never share one pin.
  return placeIconSlug(place) || "pin";
}

// A tree's own pin artwork: its species icon, or the generic tree icon when the species has none.
// Only draws a species icon when every given tree would independently draw that exact icon; any
// disagreement falls back to the generic tree icon, so a mixed set never claims one species.
function clusterTreeIconSrc(items) {
  const iconFor = (item) => (typeof treeSpeciesIconPath === "function" && treeSpeciesIconPath(item.commonName, item.latinName)) || iconPath("tree");
  const first = iconFor(items[0]);
  for (let i = 1; i < items.length; i++) {
    if (iconFor(items[i]) !== first) return iconPath("tree");
  }
  return first;
}

// A town tree's species picture, worked out once per tree: the name match is many regexes and pins repaint every frame.
const _townTreeIconSlugs = new WeakMap();
function townTreeItemIconSlug(item) {
  let slug = _townTreeIconSlugs.get(item);
  if (!slug) _townTreeIconSlugs.set(item, (slug = townTreeIconSlug(item.commonName, item.latinName)));
  return slug;
}

// The icon a single item draws in its pin, so a group's face shows the *actual* glyph for what is
// inside it. Station items keep their vector transport glyphs.
function markerItemIconSrc(type, item) {
  switch (type) {
    case "tree":
      return clusterTreeIconSrc([item]);
    case "town-tree":
      return iconPath(townTreeItemIconSlug(item));
    case "cow":
      return iconPath("cow");
    case COMMUNITY_MARKER_TYPE:
      return `vector:community-${item.kind}`;
    case "path":
      return iconPath("waymarked");
    case "water":
      return iconPath("ponds");
    case "landmark": {
      if (isPubCategory(item)) return iconPath("beer");
      if (isCafeCategory(item)) return iconPath("cafe");
      if (isShopCategory(item)) return iconPath("shop");
      if (isTransportCategory(item)) {
        const transportType = getTransportType(item);
        if (transportType === "parking") return iconPath("landmark-parking");
        if (transportType === "underground" || transportType === "national_rail") return `vector:${transportType}`;
        return iconPath("bus");
      }
      const slug = placeIconSlug(item);
      return (slug && iconPath(slug)) || iconPath("pin");
    }
    default:
      return iconPath("pin");
  }
}

// The chips a group's face shows (at most two). Kinds are what artwork tells apart: tree species
// sharing an icon share a slot, landmarks split by the pin they draw (pub, cafe, shop, station,
// ...), and cows, paths and water are one kind each. A group of several categories shows one chip
// per category first -- the categories with most items first, ties in category order, each as its
// most common kind -- so no category is hidden behind another's species; only a single-category
// group shows its second most common kind as the second chip.
function clusterPreviewEntries(marker, byCategory = clusterKindsByCategory(marker)) {
  if (byCategory.length === 1) return byCategory[0].kinds.slice(0, 2);
  return byCategory.slice(0, 2).map(category => category.kinds[0]);
}

const _clusterKindsMemo = new WeakMap();
// A cluster that mixes tree icons (more than one species, or a species beside the generic tree) shows the generic tree
// icon for all of its trees on its face, so it reads as mixed instead of as the most common species. Other kinds are unchanged.
function collapseMixedTreeKinds(byCategory) {
  const isTree = (kind) => kind.itemType === "tree" || kind.itemType === "town-tree";
  const treeKinds = byCategory.flatMap(category => category.kinds.filter(isTree));
  if (new Set(treeKinds.map(kind => kind.src)).size <= 1) return byCategory;
  const count = treeKinds.reduce((sum, kind) => sum + kind.count, 0);
  const generic = { key: "tree:mixed", src: iconPath("tree"), count, itemType: "tree" };
  const out = [];
  let placed = false;
  for (const category of byCategory) {
    const others = category.kinds.filter(kind => !isTree(kind));
    if (!placed && category.kinds.some(isTree)) {
      out.push({ total: count, kinds: [generic] });
      placed = true;
    }
    if (others.length) out.push({ total: others.reduce((sum, kind) => sum + kind.count, 0), kinds: others });
  }
  return out;
}

function clusterKindsByCategory(marker) {
  // Pure in the members, which a build's markers (and their pan clones, which share itemsByType) never change.
  const memo = marker.itemsByType && _clusterKindsMemo.get(marker.itemsByType);
  if (memo) return memo.byCategory;
  const byCategory = clusterKindsByCategoryUncached(marker);
  if (marker.itemsByType) _clusterKindsMemo.set(marker.itemsByType, { byCategory });
  return byCategory;
}

function clusterKindsByCategoryUncached(marker) {
  const byCategory = [];
  for (const type of MARKER_LOOKUP_TYPES) {
    const items = marker.itemsByType[type];
    if (!items || !items.length) continue;
    const byKey = new Map();
    for (const item of items) {
      const src = markerItemIconSrc(type, item);
      const key = type === "tree" || type === "town-tree" ? `${type}:${src}` : type === "landmark" ? `landmark:${landmarkClusterKey(item)}`
        : type === COMMUNITY_MARKER_TYPE ? `community:${item.kind}` : type;
      const entry = byKey.get(key);
      if (entry) entry.count++;
      else byKey.set(key, { key, src, count: 1, itemType: type });
    }
    byCategory.push({ total: items.length, kinds: Array.from(byKey.values()).sort((a, b) => b.count - a.count) });
  }
  byCategory.sort((a, b) => b.total - a.total);
  return collapseMixedTreeKinds(byCategory);
}

// The face previews at most two visual kinds. The remaining kinds feed the small stack behind
// those preview chips; matching by key keeps the visible/hidden split aligned with the preview
// ordering for both a single category and a mixed-category group.
function clusterOverflowEntries(marker, byCategory = clusterKindsByCategory(marker)) {
  const visible = new Set(clusterPreviewEntries(marker, byCategory).map(entry => entry.key));
  return byCategory.flatMap(category => category.kinds).filter(entry => !visible.has(entry.key));
}

// One category's icon, cropped to a circle, sitting directly on the badge underneath it -- no
// white disc of its own any more. Each map icon already carries its own coloured circular
// background baked into the artwork (the same icon appModule/appIconHtml use everywhere else),
// so a white backing behind it here was a second, redundant background rather than something
// the icon needed to read clearly -- just one more layer in an already layered badge. The
// circular clip stays: it is what keeps a square icon image from spilling past chipR at its
// corners, not what gives it a background. Draws nothing (leans on getMapImage's own redraw
// once loaded) if the icon image hasn't finished loading yet.
function drawClusterIconChip(ctx, x, y, src, chipR) {
  if (typeof src === "string" && src.startsWith("vector:community-")) {
    drawCommunityDisc(ctx, src.slice("vector:community-".length), x, y, chipR * 0.9, false);
    return;
  }
  if (src === "vector:underground" || src === "vector:national_rail") {
    ctx.save();
    ctx.beginPath();
    ctx.arc(x, y, chipR, 0, Math.PI * 2);
    ctx.fillStyle = "white";
    ctx.fill();
    const drawGlyph = src === "vector:underground" ? drawUndergroundGlyph : drawNationalRailGlyph;
    drawGlyph(ctx, x, y, chipR * 1.65);
    ctx.restore();
    return;
  }
  const img = src ? getMapImage(src) : null;
  if (!(img && img.complete && img.naturalWidth)) return;
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, chipR * 0.9, 0, Math.PI * 2);
  ctx.clip();
  const iconSize = chipR * 2.15;
  ctx.drawImage(img, x - iconSize / 2, y - iconSize / 2, iconSize, iconSize);
  ctx.restore();
}

// A group's marker is the compact pin-sized face: its tail is the group's anchor, the artwork sits
// in the head, and the count chip protrudes at the top right. Shared geometry keeps the whole face
// tappable and measurable in flat and tilted views; `scale` shrinks it (tilt, merge animation).
function clusterBadgeGeometry(x, y, count, dpr, scale = 1) {
  const unit = dpr * scale;
  const label = clusterCountLabel(count);
  const size = MAP_PNG_ICON_SIZE * MAP_ICON_SCALE_UNSELECTED * unit;
  const R = size * 0.32;
  const width = R * 2.4, height = R * 2, bottom = y - R * 0.3;
  const top = bottom - height;
  const countWidth = clusterCountChipWidth(count) * unit;
  return { left: x - width / 2, top, bottom, width, height, unit, label, size,
    countX: x + width / 2 - 4 * unit, countY: top + 3 * unit, countWidth, countHeight: 18 * unit };
}

// Everything a marker paints: face, tail and the protruding count chip.
function clusterMarkerRect(x, y, count, dpr, scale = 1) {
  const b = clusterBadgeGeometry(x, y, count, dpr, scale);
  return {
    left: b.left,
    right: Math.max(b.left + b.width, b.countX + b.countWidth / 2),
    top: Math.min(b.top, b.countY - b.countHeight / 2),
    bottom: y,
  };
}

// What a marker actually paints, as rectangles: the face, the count chip (groups only, at its real
// label width) and the narrow pointer down to the anchor. Unlike clusterMarkerRect's bounding box
// this leaves out the empty corners beside the pointer, so the "You" label can sit there.
function markerPaintedRects(x, y, count, dpr, scale = 1) {
  const b = clusterBadgeGeometry(x, y, count, dpr, scale);
  const R = b.size * 0.32;
  const rects = [
    { left: b.left, right: b.left + b.width, top: b.top, bottom: b.bottom },
    { left: x - R * 0.3, right: x + R * 0.3, top: b.bottom, bottom: y },
  ];
  if (count > 1) {
    rects.push({ left: b.countX - b.countWidth / 2, right: b.countX + b.countWidth / 2,
      top: b.countY - b.countHeight / 2, bottom: b.countY + b.countHeight / 2 });
  }
  return rects;
}

function clusterBadgeContains(screen, x, y, count, dpr, scale = 1) {
  const b = clusterBadgeGeometry(x, y, count, dpr, scale);
  const pad = 3 * dpr;
  if (Math.abs(screen.x - b.countX) <= b.countWidth / 2 + pad
    && Math.abs(screen.y - b.countY) <= b.countHeight / 2 + pad) return true;
  return screen.x >= b.left - pad && screen.x <= b.left + b.width + pad
    && screen.y >= b.top - pad && screen.y <= y + pad;
}

// The overflow chips form a distinct lower layer beneath the two preview chips. Keeping at most two
// larger peek icons inside the pin head makes the affordance legible on a phone; the plus covers
// the rest without giving the group another pointer or changing its collision/hit geometry.
function clusterStackChipGeometry(x, y, count, dpr, scale = 1, index = 0, total = 1) {
  const b = clusterBadgeGeometry(x, y, count, dpr, scale);
  const R = b.size * 0.32;
  const chipR = total <= 2 ? R * 0.3 : R * 0.26;
  const offsets = total === 1
    ? [-0.24]
    : total === 2
      ? [-0.38, 0.38]
      : [-0.45, 0, 0.45];
  const xOffset = offsets[Math.min(index, offsets.length - 1)] * R;
  const yOffset = total === 1 ? 0.5 : 0.52;
  return { cx: x + xOffset, cy: b.top + b.height * 0.5 + yOffset * R, radius: chipR };
}

// The plus sits in front of the hidden artwork, making the stack read as an affordance rather
// than a second row of equally-weighted pins. Its small half-opaque backing separates the mark
// from the artwork without becoming another badge; the group's existing count remains the only
// text.
function clusterMorePlusGeometry(x, y, count, dpr, scale = 1, total = 1) {
  const b = clusterBadgeGeometry(x, y, count, dpr, scale);
  const R = b.size * 0.32;
  return {
    cx: x + (total === 1 ? 0.24 : 0) * R,
    cy: b.top + b.height * 0.5 + 0.52 * R,
    radius: R * 0.3,
    unit: b.unit,
  };
}

function drawClusterMorePlus(ctx, geometry) {
  const { cx, cy, radius, unit } = geometry;
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.fillStyle = "rgba(255, 255, 255, 0.52)";
  ctx.fill();
  ctx.strokeStyle = "rgba(17, 17, 17, 0.25)";
  ctx.lineWidth = 0.75 * unit;
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(cx - radius * 0.48, cy);
  ctx.lineTo(cx + radius * 0.48, cy);
  ctx.moveTo(cx, cy - radius * 0.48);
  ctx.lineTo(cx, cy + radius * 0.48);
  ctx.strokeStyle = "#111111";
  ctx.lineCap = "round";
  ctx.lineWidth = 1.75 * unit;
  ctx.stroke();
}

// One artwork fills the head; two (the two most common kinds) sit side by side in it.
function drawClusterMarker(ctx, x, y, count, iconSources, dpr, scale = 1, overflowSources = [], highValue = false, kind = null, chipAlpha = null) {
  const sources = iconSources.slice(0, 2);
  const b = clusterBadgeGeometry(x, y, count, dpr, scale);
  const u = b.unit;
  ctx.save();
  const { cx, cy, R } = drawMapPinShape(ctx, x, y, b.size, highValue);
  const stackSources = overflowSources.slice(0, 2);
  stackSources.forEach((src, i) => {
    const chip = clusterStackChipGeometry(x, y, count, dpr, scale, i, stackSources.length);
    drawClusterIconChip(ctx, chip.cx, chip.cy, src, chip.radius);
  });
  if (stackSources.length) {
    drawClusterMorePlus(ctx, clusterMorePlusGeometry(x, y, count, dpr, scale, stackSources.length));
  }
  const previewCy = stackSources.length ? cy - R * 0.22 : cy;
  const previewRadius = stackSources.length ? R * 0.43 : R * 0.52;
  if (sources.length === 1) {
    drawClusterIconChip(ctx, cx, stackSources.length ? cy - R * 0.18 : cy, sources[0], stackSources.length ? R * 0.72 : R * 0.86);
  } else {
    sources.forEach((src, i) => drawClusterIconChip(ctx, cx + (i ? 1 : -1) * R * 0.48, previewCy, src, previewRadius));
  }
  // The count stays legible on an out-of-ring badge: its chip and white text paint at the badge's fade alone (reveal, transition
  // and member opacity), without the ring dimming, so a settled out-of-ring chip is full strength while a fading one still fades.
  if (chipAlpha !== null) ctx.globalAlpha = chipAlpha;
  ctx.beginPath();
  ctx.roundRect(b.countX - b.countWidth / 2, b.countY - b.countHeight / 2, b.countWidth, b.countHeight, 9 * u);
  ctx.fillStyle = kind ? clusterKindChipColour(kind) : MARKER_COUNT_CHIP_COLOR;
  ctx.fill();
  ctx.strokeStyle = "white";
  ctx.lineWidth = 1.5 * u;
  ctx.stroke();
  ctx.fillStyle = "white";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = `700 ${11 * u}px system-ui`;
  ctx.fillText(b.label, b.countX, b.countY);
  ctx.restore();
}

// A group carries the cue when any tree inside it is high value (other kinds never do). Memo hits only.
// Remembered per marker (by its list of trees, which a build never changes) for as long as nothing the answer reads has
// changed: the high-value memo itself (communityHighValueChanged replaces it), its per-tree answers (replaced when the walker
// moves or the radius changes) and the overlay. A tree with a moved-spot entry is judged from the walker's fix every time, but
// never carries the cue (communityTreeHighValue reads it as none), so it cannot change the answer.
const _clusterHighValueMemo = new WeakMap();
function clusterHasHighValueTree(marker) {
  if (typeof communityTreeHighValue !== "function") return false;
  const trees = marker.itemsByType && marker.itemsByType.tree;
  if (!trees) return false;
  const keyed = typeof communityHighValueMemo === "object" && communityHighValueMemo !== null
    && typeof communityHighValueSyncReach === "function" && typeof communityOverlay === "object";
  if (keyed) {
    communityHighValueSyncReach(communityHighValueMemo);
    const hit = _clusterHighValueMemo.get(trees);
    if (hit && hit.memo === communityHighValueMemo && hit.kinds === communityHighValueMemo.kinds && hit.overlay === communityOverlay) return hit.value;
  }
  let value = false;
  for (const tree of trees) if (communityTreeHighValue(tree)) { value = true; break; }
  if (keyed) _clusterHighValueMemo.set(trees, { memo: communityHighValueMemo, kinds: communityHighValueMemo.kinds, overlay: communityOverlay, value });
  return value;
}

// The kind mark on a lone public or protected tree pin (the canvas twin of .tree-kind-mark): a ring for a public-realm
// tree, a diamond for a protected one, on the pin head's top-right corner. Veteran pins carry none.
let _townTreeMarkColours = { palette: null, ordinary: "", protected: "" };
function drawTownTreeMark(ctx, kind, x, y, size) {
  if (_townTreeMarkColours.palette !== MP) {
    _townTreeMarkColours = { palette: MP, ordinary: motionToken("--forest", MP.confirmedRim), protected: motionToken("--nav", MP.confirmedRim) };
  }
  const R = size * 0.32;
  const r = R * 0.42;
  const cx = x + R, cy = y - R * 2.1;
  ctx.save();
  ctx.lineWidth = Math.max(1.5, R * 0.16);
  ctx.beginPath();
  if (kind === "protected") {
    ctx.moveTo(cx, cy - r);
    ctx.lineTo(cx + r, cy);
    ctx.lineTo(cx, cy + r);
    ctx.lineTo(cx - r, cy);
    ctx.closePath();
    ctx.fillStyle = _townTreeMarkColours.protected;
    ctx.strokeStyle = MP.pinFill;
  } else {
    ctx.arc(cx, cy, r * 0.75, 0, Math.PI * 2);
    ctx.fillStyle = MP.pinFill;
    ctx.strokeStyle = _townTreeMarkColours.ordinary;
  }
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

// What a lone pin draws for one item, at `size`.
function drawItemPin(ctx, type, item, x, y, size) {
  // Only a lone tree pin carries the high-value cue (never a cluster badge or another kind of pin).
  if (type === "tree") {
    let highValue = typeof communityTreeHighValue === "function" && Boolean(communityTreeHighValue(item));
    if (!highValue && typeof communityTreeConfirmed === "function" && communityTreeConfirmed(item)) highValue = "confirmed";
    return drawPngMapIcon(ctx, clusterTreeIconSrc([item]), x, y, size, null, highValue);
  }
  if (type === "town-tree") {
    const drawn = drawPngMapIcon(ctx, markerItemIconSrc(type, item), x, y, size);
    if (drawn) drawTownTreeMark(ctx, item.kind, x, y, size);
    return drawn;
  }
  if (type === "landmark") return drawLandmarkIcon(ctx, item, x, y, size);
  if (type === "cow") return drawPngMapIcon(ctx, iconPath("cow"), x, y, size);
  if (type === "path") return drawPngMapIcon(ctx, iconPath("waymarked"), x, y, size);
  if (type === "water") return drawPngMapIcon(ctx, iconPath("ponds"), x, y, size);
  if (type === COMMUNITY_MARKER_TYPE) return drawCommunityMark(ctx, item, x, y, size);
  return false;
}

function markerItemType(marker, item) {
  for (const type of MARKER_LOOKUP_TYPES) {
    const items = marker.itemsByType[type];
    if (items && items.includes(item)) return type;
  }
  return null;
}

// Only landmarks and cows dim with the active filter/selection; the other pins never did.
function lonePinOpacity(type, item) {
  return type === "landmark" || type === "cow" ? markerOpacityFor(type, item) : 1;
}

// How strongly a cluster whose members all lie outside the walking ring is drawn (face, count chip and footprint),
// against 1 inside it. 1: at rest a pin is either fully drawn or not drawn, never half faded (the ring itself still
// tells inside from outside). The constant stays so the dim has one place to return to.
const OUT_OF_RING_CLUSTER_ALPHA = 1;
const _outOfRingMemo = new WeakMap();

// The set of items the Nearby lookup records as outside the walking ring, or null when nothing is dimmed. Resolved once per draw pass.
// While grouping is paused the held pins keep the answer they were last painted with: a radius gesture changes the
// radius on every frame, and asking the lookup afresh scanned every tree and place each time.
let _ringOutsideSet = null;
function ringOutsideSet() {
  if (typeof markerGroupingPaused === "function" && markerGroupingPaused()) return _ringOutsideSet;
  const lookup = typeof activeIconLookup === "function" ? activeIconLookup() : null;
  const outside = lookup && lookup.outOfRadius;
  _ringOutsideSet = outside && outside.size ? outside : null;
  return _ringOutsideSet;
}

// True when every member of the group is outside the walking ring (`outside`, from ringOutsideSet). A group
// straddling the ring counts as inside, so one a walker can reach is never dimmed. Memoised per member list and set.
function clusterOutsideRing(marker, outside) {
  if (!outside || marker.items.length < 2) return false;
  const memo = _outOfRingMemo.get(marker.items);
  if (memo && memo.outside === outside) return memo.value;
  let value = true;
  for (const item of marker.items) {
    if (!outside.has(item)) { value = false; break; }
  }
  _outOfRingMemo.set(marker.items, { outside, value });
  return value;
}

// A group is as strong as its strongest member, so a group of dimmed pins dims like its neighbours; one wholly
// outside the walking ring is still drawn at full strength at rest (OUT_OF_RING_CLUSTER_ALPHA is 1); the ring tells inside from outside.
function groupOpacity(marker, outside = ringOutsideSet()) {
  const ring = clusterOutsideRing(marker, outside) ? OUT_OF_RING_CLUSTER_ALPHA : 1;
  return ring * groupMemberOpacity(marker);
}

function groupMemberOpacity(marker) {
  let best = 0;
  for (const type of MARKER_LOOKUP_TYPES) {
    const items = marker.itemsByType[type];
    if (!items) continue;
    for (const item of items) {
      best = Math.max(best, lonePinOpacity(type, item));
      if (best >= 1) return 1;
    }
  }
  return best;
}

// How strongly other places stay drawn while a place is selected (markerOpacityFor, js/inspector.js). The
// other members of a picked cluster group are not drawn at all. Static, so reduced motion needs no variant.
const SELECTION_SIBLING_OPACITY = 1;

// While a location is selected the Nearby pins give way to the selected destination.
function pinsHiddenBySelection(tilted) {
  if (tilted) return selectedNavigationMapModeActive();
  return Boolean(state.selected && MARKER_TYPES.includes(state.selected.type));
}

// What the last drawMapMarkers call (and drawFilterTransitionPins) painted -- world point, item
// count and drawn scale -- so drawUser can derive each marker's rectangle in its own coordinates
// and steer the "You" label clear of them.
let _drawnMarkerSpecs = [];
let _drawnTransitionSpecs = [];

// The world-space box round a group's members, kept per member list (clones and pan copies of a marker share
// it), so deciding whether a group reaches the screen never walks its members again.
const _memberBoundsCache = new WeakMap();
function memberWorldBounds(marker) {
  let bounds = _memberBoundsCache.get(marker.items);
  if (bounds) return bounds;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const item of marker.items) {
    const p = item.point;
    if (!p) continue;
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  bounds = { minX, minY, maxX, maxY };
  _memberBoundsCache.set(marker.items, bounds);
  return bounds;
}

// The groups whose anchor is off the canvas (so they are not in `visible`) but whose footprint can meet it: their
// hull can lie across the screen even when no member does. One box test per group, not per member. The member
// box is projected at its corners (and, when tilted, edge midpoints and centre too), and the screen box of those
// points is widened by what the footprint adds round a member (its pin head standing above it, the padding and
// the stroke) and, tilted, by a tenth of its own size. Rotation is affine, so the corners hold every member. The
// tilt's perspective maps a straight edge to a straight one only up to the depth where its scale is eased
// (tiltDepthScale's knee); past it an edge bows, which the extra samples and the slack cover. A point that does
// not project to a finite value counts as reaching, never silently excluded.
function groupsReachingCanvas(markers, visible, toScreen, tilted = false) {
  const drawn = new Set(visible);
  const rect = visibleCanvasRect();
  const dpr = pixelRatio();
  const reach = pinHeadExtent(dpr, 1).height + (FOOTPRINT_PADDING_CSS_PX + FOOTPRINT_STROKE_CSS_PX) * dpr;
  const result = [];
  for (const marker of markers) {
    if (marker.items.length < 2 || drawn.has(marker)) continue;
    const b = memberWorldBounds(marker);
    if (!(b.minX <= b.maxX)) continue;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    let finite = true;
    const steps = tilted ? 3 : 2;
    for (let iy = 0; iy < steps && finite; iy += 1) {
      for (let ix = 0; ix < steps; ix += 1) {
        const p = toScreen({
          x: b.minX + (b.maxX - b.minX) * ix / (steps - 1),
          y: b.minY + (b.maxY - b.minY) * iy / (steps - 1),
        });
        if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) { finite = false; break; }
        if (p.x < minX) minX = p.x;
        if (p.x > maxX) maxX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.y > maxY) maxY = p.y;
      }
    }
    if (finite) {
      const slack = tilted ? Math.max(maxX - minX, maxY - minY) * 0.1 : 0;
      const pad = reach + slack;
      if (!(maxX + pad >= rect.x && minX - pad <= rect.x + rect.width && maxY + pad >= rect.y && minY - pad <= rect.y + rect.height)) continue;
    }
    result.push(marker);
  }
  return result;
}

// The paint order of one marker set's footprints (biggest cluster first, then kind order, then position), worked out once per
// build: the markers of a build never change.
const _footprintRanks = new WeakMap();
function footprintDrawRanks(markers) {
  let ranks = _footprintRanks.get(markers);
  if (ranks) return ranks;
  const order = markers.filter((m) => m.items.length > 1).sort((a, b) => b.items.length - a.items.length
    || CLUSTER_KINDS.indexOf(a.kind) - CLUSTER_KINDS.indexOf(b.kind) || a.worldPt.x - b.worldPt.x || a.worldPt.y - b.worldPt.y);
  ranks = new Map(order.map((marker, i) => [marker, i]));
  _footprintRanks.set(markers, ranks);
  return ranks;
}

// Footprints paint first, beneath every face, at the same opacity their group is drawn at. They are
// not hit targets and take no part in clustering.
function drawGroupFootprints(ctx, markers, visible, reveal, tilted, toScreen, options, reaching = [], outside = null) {
  if (reveal <= 0) return;
  // Only groups that will actually paint get a hull built.
  const alphaOf = new Map();
  const only = new Set();
  for (let i = 0; i < visible.length; i++) {
    const marker = visible[i];
    if (marker.items.length < 2) continue;
    const transitionOpacity = options.markerOpacity ? options.markerOpacity(i, visible.length, marker) : 1;
    const alpha = reveal * transitionOpacity * groupOpacity(marker, outside);
    if (alpha <= 0) continue;
    alphaOf.set(marker, alpha);
    only.add(marker);
  }
  for (const marker of reaching) {
    const alpha = reveal * groupOpacity(marker, outside);
    if (alpha <= 0) continue;
    alphaOf.set(marker, alpha);
    only.add(marker);
  }
  if (only.size === 0) return;
  const { toFlat, project } = footprintProjection(toScreen, tilted);
  const footprints = markerFootprints(markers, toFlat, project, only, tilted);
  if (!footprints.length) return;
  const dpr = pixelRatio();
  const rank = footprintDrawRanks(markers);
  footprints.sort((a, b) => rank.get(a.marker) - rank.get(b.marker));
  const dark = MP === MAP_PALETTE_DARK;
  const cap = dark ? FOOTPRINT_FILL_ALPHA_DARK : FOOTPRINT_FILL_ALPHA;
  const canvas = ctx.canvas;
  const width = canvas && canvas.width > 0 ? canvas.width : 0, height = canvas && canvas.height > 0 ? canvas.height : 0;
  const box = footprintBounds(footprints, width, height);
  const expanded = state.clusterExpanded;
  const emphasised = (marker) => Boolean(expanded) && expanded.items.length === marker.items.length && expanded.items[0] === marker.items[0];
  ctx.save();
  // One layer, one alpha: each cluster's area is cut out of what is already there (as far as that cluster shows) and
  // painted in its hue, so where kinds share ground the top one shows alone at its own alpha, never two stacked. Only
  // the footprints' own box of the layer is cleared and composited. With no two footprints sharing a box there is
  // nothing to stack, so they are painted straight on the canvas.
  const layer = box && footprintsMayOverlap(footprints) ? footprintLayerFor(ctx) : null;
  const paint = layer ? layer.ctx : ctx;
  if (layer) { paint.setTransform(ctx.getTransform()); paint.save(); paint.setTransform(1, 0, 0, 1, 0, 0); paint.clearRect(box.x, box.y, box.w, box.h); paint.restore(); }
  const trace = (polygons) => {
    paint.beginPath();
    for (const points of polygons) {
      paint.moveTo(points[0].x, points[0].y);
      for (let i = 1; i < points.length; i++) paint.lineTo(points[i].x, points[i].y);
      paint.closePath();
    }
  };
  for (const { marker, polygons } of footprints) {
    const shown = alphaOf.get(marker);
    const alpha = shown * cap * (emphasised(marker) ? FOOTPRINT_EMPHASIS_FILL : 1);
    if (layer) {
      trace(polygons);
      paint.globalCompositeOperation = "destination-out";
      paint.globalAlpha = Math.min(1, shown);
      paint.fillStyle = "#000";
      paint.fill();
      paint.globalCompositeOperation = "source-over";
    }
    trace(polygons);
    paint.globalAlpha = alpha;
    paint.fillStyle = clusterKindTint(marker.kind);
    paint.fill();
  }
  if (layer) {
    const saved = ctx.getTransform();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.drawImage(layer.canvas, box.x, box.y, box.w, box.h, box.x, box.y, box.w, box.h);
    ctx.setTransform(saved);
  }
  // Only the opened cluster is outlined, along its own hull (a cut along a cell edge or another face is never drawn).
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.lineWidth = FOOTPRINT_STROKE_CSS_PX * dpr;
  for (const { marker, polygons } of footprints) {
    if (!emphasised(marker)) continue;
    ctx.strokeStyle = clusterKindStroke(marker.kind);
    ctx.globalAlpha = Math.min(1, alphaOf.get(marker)) * FOOTPRINT_STROKE_ALPHA;
    ctx.beginPath();
    for (const points of polygons) {
      for (let i = 0; i < points.length; i++) {
        if (points.cuts && points.cuts[i]) continue;
        const b = points[(i + 1) % points.length];
        ctx.moveTo(points[i].x, points[i].y);
        ctx.lineTo(b.x, b.y);
      }
    }
    ctx.stroke();
  }
  ctx.restore();
}

// The reusable offscreen layer the footprints are painted on, sized to the canvas being drawn (none where there is no
// document, as in the unit harness: the footprints are then painted straight onto the canvas).
let _footprintLayer = null;
function resetFootprintLayer() { _footprintLayer = null; }
function footprintLayerFor(ctx) {
  const canvas = ctx.canvas;
  const doc = canvas && (canvas.ownerDocument || (typeof document !== "undefined" ? document : null));
  if (!doc || !(canvas.width > 0) || !(canvas.height > 0) || typeof ctx.getTransform !== "function") return null;
  if (!_footprintLayer) {
    const layerCanvas = doc.createElement("canvas");
    _footprintLayer = { canvas: layerCanvas, ctx: layerCanvas.getContext("2d") };
  }
  // Resized in place (which also clears it) rather than replaced, so a change of scale allocates nothing.
  if (_footprintLayer.canvas.width !== canvas.width) _footprintLayer.canvas.width = canvas.width;
  if (_footprintLayer.canvas.height !== canvas.height) _footprintLayer.canvas.height = canvas.height;
  return _footprintLayer;
}

// The footprints' box on the canvas (integer device px, clipped to it), or null when none reaches it.
function footprintBounds(footprints, width, height) {
  if (!(width > 0) || !(height > 0)) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const { polygons } of footprints) for (const points of polygons) for (const p of points) {
    if (p.x < x0) x0 = p.x; if (p.x > x1) x1 = p.x; if (p.y < y0) y0 = p.y; if (p.y > y1) y1 = p.y;
  }
  x0 = Math.max(0, Math.floor(x0) - 2); y0 = Math.max(0, Math.floor(y0) - 2); x1 = Math.min(width, Math.ceil(x1) + 2); y1 = Math.min(height, Math.ceil(y1) + 2);
  return x1 > x0 && y1 > y0 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
}

// Whether any two clusters' footprints could share ground (their boxes meet): when none do there is no overlap to cap.
function footprintsMayOverlap(footprints) {
  if (footprints.length < 2) return false;
  if (footprints.length > FOOTPRINT_PAIR_CHECK_MAX) return true;
  const boxes = footprints.map(({ polygons }) => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const points of polygons) for (const p of points) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y); }
    return { x0, y0, x1, y1 };
  });
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
    if (boxes[i].x0 < boxes[j].x1 && boxes[j].x0 < boxes[i].x1 && boxes[i].y0 < boxes[j].y1 && boxes[j].y0 < boxes[i].y1) return true;
  }
  return false;
}

// Draws every marker in one pass, flat (main canvas) or tilted/heading-up (overlay). Painted in
// ascending screen Y so a marker lower on screen -- closer to the viewer -- paints over one further
// up, across all categories; faces cannot overlap, so this only orders tails, chips and labels.
function drawMapMarkers(ctx, markers, toScreen, tilted = false, options = {}) {
  _drawnMarkerSpecs = [];
  if (!markers.length || (pinsHiddenBySelection(tilted) && !options.allowSelectionExit)) return;
  // The outgoing selection set is not part of the radius hide: it is a separate, short handoff.
  const gestureOpacity = options.allowSelectionExit ? 1 : framePinFade();
  if (gestureOpacity < PIN_ALPHA_VISIBLE_MIN) return;
  if (!options.allowSelectionExit && mapPinFadeInProgress()) settleClusterJoinAnimations();
  const dpr = pixelRatio();
  const loneSize = MAP_PNG_ICON_SIZE * dpr * mapEmojiScale() * aheadPinScale() * MAP_ICON_SCALE_UNSELECTED;
  const reveal = gestureOpacity;
  const visible = markers.filter(m => isNearCanvas(m.screenPt, m.items.length > 1 ? 84 * dpr : loneSize * 2));
  visible.sort((a, b) => a.screenPt.y - b.screenPt.y);
  ctx.save();
  // A group whose anchor is off the canvas but whose members reach onto it still paints its coverage, so
  // no part of the screen it covers looks empty (its face is drawn only where its anchor is).
  // Not on the raised 3D town, whose ground is a painting of its own.
  const raised = typeof placesMapToScreen === "function" && toScreen === placesMapToScreen;
  const reaching = options.allowSelectionExit || raised ? [] : groupsReachingCanvas(markers, visible, toScreen, tilted);
  const outside = ringOutsideSet();
  // On a map that a 3D town has just turned into they come in softly: they were not on the town.
  const come = typeof placesMapShades === "function" ? placesMapShades() : 1;
  if (!raised) drawGroupFootprints(ctx, markers, visible, reveal * come, tilted, toScreen, options, reaching, outside);
  for (let markerIndex = 0; markerIndex < visible.length; markerIndex += 1) {
    const marker = visible[markerIndex];
    const transitionOpacity = options.markerOpacity
      ? options.markerOpacity(markerIndex, visible.length, marker)
      : 1;
    if (transitionOpacity <= 0) continue;
    const { items, worldPt } = marker;
    // The first-load entrance drops the pins in, nearest the reader first (js/entrance.js).
    const arriving = (typeof entrancePinState === "function" ? entrancePinState(marker.screenPt) : null)
      || (typeof placesMapPinDrop === "function" ? placesMapPinDrop(marker.screenPt) : null);
    const screenPt = arriving ? { x: marker.screenPt.x, y: marker.screenPt.y - arriving.lift * dpr } : marker.screenPt;
    const arrivalAlpha = arriving ? arriving.alpha : 1;
    const tiltScale = tilted ? tiltPinScale(worldPt) : 1;
    // The groups of a crowd have their own way of changing (changeCrowd).
    const joinState = marker.crowd ? null : clusterJoinAnimationState(marker);
    const joinScale = joinState ? joinState.badgeScale : 1;
    if (items.length > 1) {
      const fade = reveal * arrivalAlpha * transitionOpacity * groupMemberOpacity(marker);
      ctx.globalAlpha = fade * (clusterOutsideRing(marker, outside) ? OUT_OF_RING_CLUSTER_ALPHA : 1);
      const groupScale = clusterFaceScale(worldPt, tilted) * joinScale * filterPinClusterScale(marker);
      _drawnMarkerSpecs.push({ worldPt, count: items.length, scale: groupScale });
      const kinds = clusterKindsByCategory(marker);
      const overflow = clusterOverflowEntries(marker, kinds);
      drawClusterMarker(ctx, screenPt.x, screenPt.y, items.length,
        clusterPreviewEntries(marker, kinds).map(entry => entry.src), dpr, groupScale, overflow.map(entry => entry.src), clusterHasHighValueTree(marker), marker.kind, fade);
    } else {
      const type = marker.itemType;
      const animation = filterPinAnimationFor(items[0]);
      ctx.globalAlpha = reveal * arrivalAlpha * transitionOpacity * lonePinOpacity(type, items[0]) * (animation ? animation.alpha : 1);
      const pinSize = loneSize * tiltScale * joinScale * (animation ? animation.scale : 1);
      _drawnMarkerSpecs.push({ worldPt, count: 1, scale: pinSize / (MAP_PNG_ICON_SIZE * MAP_ICON_SCALE_UNSELECTED * dpr) });
      drawItemPin(ctx, type, items[0], screenPt.x, screenPt.y, pinSize);
    }
    if (joinState) {
      for (const shrinking of joinState.shrinking) {
        const p = toScreen(shrinking.item.point);
        const type = markerItemType(marker, shrinking.item);
        ctx.globalAlpha = reveal * transitionOpacity * lonePinOpacity(type, shrinking.item);
        const shrinkingTiltScale = tilted ? tiltPinScale(shrinking.item.point) : 1;
        // The transient pin is still visible while its group face grows. Include it in the
        // label-avoidance geometry for the duration of the merge, even though it is no longer
        // an independent marker in the settled layout.
        _drawnMarkerSpecs.push({
          worldPt: shrinking.item.point,
          count: 1,
          scale: mapEmojiScale() * aheadPinScale() * shrinkingTiltScale * shrinking.scale,
        });
        drawItemPin(ctx, type, shrinking.item, p.x, p.y, loneSize * shrinkingTiltScale * shrinking.scale);
      }
    }
    ctx.globalAlpha = 1;
  }
  ctx.restore();
}

// A render-only handoff for the set that was visible before a location was selected. The lookup
// is intentionally never returned by activeIconLookup(): these pins are not tappable while they
// leave. A short ordered fade preserves orientation during the camera move without resurrecting
// the old 50%-opacity filter state.
let _selectionExitCache = null;
function drawSelectionExitMarkers(ctx, toScreen, tilted = false) {
  const lookup = state.selectionTransition.outgoingIconLookup;
  // The grouping is only kept while the exit is playing: a finished or cleared exit holds nothing.
  if (!lookup || !selectionOutgoingRevealInProgress()) { _selectionExitCache = null; return; }
  // The camera mostly rests while the old pins reveal away, so the grouping built for it is reused while everything the
  // projection and the grouping read is unchanged (the fields buildRotatedOrTiltedMarkers keys on, plus the tilt and heading).
  const view = state.viewport, rect = bestVisibleCanvasRect();
  const key = [tilted, view.scale, view.tx, view.ty, pixelRatio(), mapEmojiScale(), state.canvasLogicalWidth, state.canvasLogicalHeight,
    rect.x, rect.y, rect.width, rect.height, state.tiltBetaSmoothed, state.renderedNavigationHeading, state.compassHeading, _markerMemoryEpoch].join("|");
  // Picked during a pause: the pins that were held leave as they were, never regrouped.
  let markers = state.selectionTransition.outgoingHeldPins;
  if (markers) {
    for (const marker of markers) {
      const point = toScreen(marker.worldPt);
      marker.screenPt.x = point.x;
      marker.screenPt.y = point.y;
    }
  } else if (_selectionExitCache && _selectionExitCache.lookup === lookup && _selectionExitCache.key === key) {
    markers = _selectionExitCache.markers;
  } else {
    markers = buildMapMarkers(lookup, toScreen, "selection-exit", tilted);
    _selectionExitCache = { lookup, key, markers };
  }
  const now = performance.now();
  drawMapMarkers(ctx, markers, toScreen, tilted, {
    allowSelectionExit: true,
    // Pins caught mid-reveal leave from the opacity they were last seen at, never jumping up to 1.
    markerOpacity: (index) => Math.min(
      state.selectionTransition.outgoingStartOpacity ?? 1,
      selectionOutgoingMarkerOpacity(index, now),
    ),
  });
}

// Draws just the operator's glyph, centred at (cx, cy) and sized sizePx wide/tall -- the shared
// pointer these sit inside (see below) already supplies the circular backing every
// other map icon has, so National Rail's own white disc (this used to draw one) would only be a
// redundant second background on top of the pin's own head.
function drawUndergroundGlyph(ctx, cx, cy, sizePx) {
  const scale = sizePx / 24;
  ctx.save();
  ctx.translate(cx - 12 * scale, cy - 12 * scale);
  ctx.scale(scale, scale);

  ctx.fillStyle = "#C9181E";
  const path = new Path2D("M12 2.25a9.73 9.73 0 0 0-9.49 7.5H0v4.5h2.51a9.73 9.73 0 0 0 9.49 7.5c4.62 0 8.48-3.2 9.49-7.5H24v-4.5h-2.51A9.73 9.73 0 0 0 12 2.25zM12 6c2.5 0 4.66 1.56 5.56 3.75H6.44A6.02 6.02 0 0 1 12 6zm-5.56 8.25h11.12A6.02 6.02 0 0 1 12 18a6.02 6.02 0 0 1-5.56-3.75Z");
  ctx.fill(path);

  ctx.restore();
}

function drawNationalRailGlyph(ctx, cx, cy, sizePx) {
  const scale = sizePx / 24;
  ctx.save();
  ctx.translate(cx - 12 * scale, cy - 12 * scale);
  ctx.scale(scale, scale);

  ctx.fillStyle = "#C9181E";
  const path = new Path2D("M0 12C0 5.373 5.372 0 12 0c6.627 0 11.999 5.373 11.999 12 0 6.628-5.372 12-11.999 12-6.628 0-12-5.372-12-12Zm6.195-5.842 6.076 2.794H2.835v1.884h9.499l-4.616 2.246H2.835v1.868h4.883l5.778 2.795h4.333l-6.092-2.795h9.469v-1.868h-9.453l4.616-2.246h4.837V8.952h-4.868l-5.777-2.794H6.195");
  ctx.fill(path);

  ctx.restore();
}

// These two used to draw their glyph bare, at a fixed 8px (or, for the selected rail logo, a
// mismatched 26px), with no pointer behind it -- a quarter the size of every other pin and the
// only markers on the map without the pointer every other one sits in. `size` is now the
// same full pin size every drawPngMapIcon call already receives, so a station reads as the same
// kind of marker as its neighbours: same pointer, same standard/selected size tier, just its own
// glyph instead of a PNG inside the head.
const _stationMotionArt = new Map();

function drawStationMapIcon(ctx, x, y, size, slug, drawGlyph, motion) {
  ctx.save();
  const { cx, cy, R } = drawMapPinShape(ctx, x, y, size);
  const iconSize = R * 1.85;
  if (motion) {
    if (!_stationMotionArt.has(slug)) {
      const artwork = document.createElement("canvas");
      artwork.width = artwork.height = 256;
      drawGlyph(artwork.getContext("2d"), 128, 128, 256);
      _stationMotionArt.set(slug, artwork);
    }
    ctx.beginPath();
    ctx.arc(cx, cy, R * 0.96, 0, Math.PI * 2);
    ctx.clip();
    if (IconMotion.draw(ctx, _stationMotionArt.get(slug), slug,
      cx - iconSize / 2, cy - iconSize / 2, iconSize, motion.elapsed)) {
      _selectedIconMotionDrawn = true;
    }
  } else {
    drawGlyph(ctx, cx, cy, iconSize);
  }
  ctx.restore();
}

function drawUndergroundRoundel(ctx, x, y, size, motion = null) {
  drawStationMapIcon(ctx, x, y, size, "underground-roundel", drawUndergroundGlyph, motion);
}

function drawNationalRailLogo(ctx, x, y, size, motion = null) {
  drawStationMapIcon(ctx, x, y, size, "national-rail-logo", drawNationalRailGlyph, motion);
}

function selectedIconScale(minScale = 1.05, maxScale = 1.17) {
  // Character motion belongs inside the artwork, never in the pin's geometry.
  const baseScale = (minScale + maxScale) / 2;
  const zoomScale = mapEmojiScale();
  const zoomFactor = 0.7 + (zoomScale * 0.3);
  return baseScale * zoomFactor;
}

// draw() calls buildNearbyIconLookup() twice per animation frame (once directly, once again
// inside drawUser()). overviewItemsForActiveFilter() now returns every match within the radius
// rather than a truncated handful (see its comment), so re-walking that full list into these
// Sets on every single frame -- even though each pass itself is cheap -- is wasted work the
// moment the radius/origin/filters haven't actually changed since the last frame. Memoized the
// same way, on the same inputs.
let _nearbyIconLookupCache = null;

// The free-panned map's scan area (state.panReach, js/nav.js), in the lookup's cache key so settling
// somewhere new rebuilds the pins and leaving free pan brings the ring's set back.
function panReachKey() {
  if (!panReachActive()) return "-";
  const reach = state.panReach;
  return `${reach.latitude},${reach.longitude},${reach.metres},${reach.tilt || 0}`;
}

// The pins of a free-panned map reach past the ring only on the plain Nearby map: not with the
// radius filter off (the ring's set is already everything), nor over an expanded group or a
// secondary screen.
function panReachActive() {
  return Boolean(state.freePan && state.panReach && !walkingRadiusOff()
    && !state.clusterExpanded && !secondaryScreenActive() && !selectedCompassTarget());
}

// The origin the nearby scan and the nearest-match reach are measured from: the stable one (a few metres of GPS wobble
// changes nothing in it), or the live one while a free-panned map measures its ring from the fix.
function nearbyScanOrigin() {
  return typeof stableNearbyOrigin === "function" && !panReachActive() ? stableNearbyOrigin() : nearbyOrigin();
}

// The town being framed decides the scoped source, so two town views with the same filters must not share a lookup.
function townKeyForLookup() {
  const scope = typeof townCategoryScope === "function" ? townCategoryScope() : null;
  return scope ? scope.town.slug : "";
}

function nearbyIconLookupCacheKey(reachesPastRing) {
  // The scan itself runs from the stable origin (a few metres of GPS wobble or glide changes nothing in it), so that is
  // what keys it: a glide frame then reuses the lookup, and the grouping built on it, instead of rebuilding both. A
  // free-panned map also measures its ring from the live origin, so it keys on that.
  const origin = typeof nearbyOrigin !== "function" ? state.userLocation
    : nearbyScanOrigin();
  if (!origin) {
    // No origin to scan from -- but on a /nearby/<slug> arrival (subfilter or group page alike)
    // buildFullNearbyIconLookup's fallback below still shows every match for the active
    // filter(s), so the key must still tell different filter sets apart rather than every
    // no-location state colliding on one constant "none".
    return `none|${state.overviewFilters.join(",")}|${townKeyForLookup()}`;
  }
  const townKey = townKeyForLookup();
  // The radius is part of the key on every screen now, Filters/Settings/Report included: their
  // highlighted set is the in-radius one, so a ring resized from any of them has to invalidate
  // this. The old filter-screen key named neither the radius nor the active filters, which is
  // exactly why resizing the ring from those screens left the same pins on the map.
  const scope = reachesPastRing ? "reach" : "ring";
  return `${scope}|${panReachKey()}|${origin.latitude}|${origin.longitude}|${state.walkingDistanceMinutes}|${state.overviewFilters.join(",")}|${walkingRadiusOff()}|${townKey}|${state.cowLastUpdatedAt}`;
}

// Mirrors overviewItemsDatasetsUnchanged in index.html: a key built from primitives alone
// can't see state.trees/etc. being reassigned to fresh arrays (only ever happens once, at
// load, in the real app -- but the unit test harness reassigns them between test cases while
// reusing this same running module, so a module-level cache like this one needs the extra
// check too).
function nearbyIconLookupDatasetsUnchanged(cache) {
  return cache.trees === state.trees
    && cache.townTrees === state.townTrees
    && cache.cows === state.cows
    && cache.landmarks === state.landmarks
    && cache.paths === state.paths
    && cache.waterFeatures === state.waterFeatures;
}

// While a group is expanded (state.clusterExpanded, set by tapping a multi-item cluster) the
// map shows that group and nothing else: every other highlighted location from the view the
// user came from is hidden, so it is unambiguous which items the group's list refers to.
// Memoized on the expanded group's own object identity plus the full lookup it narrows, so the
// extra pass costs nothing per frame; findHit (js/inspector.js) applies the same restriction so
// a hidden pin can't still be tapped.
let _groupIconLookupCache = null;

// While Search is open with an active query, the map shows only the top matches
// (state.searchHighlightResults, kept live by updateSearchHighlight in js/app.js) drawn with
// their normal species/place icons -- no separate highlight styling, no radius or filter
// gating (see markerOpacityFor's search bypass, js/inspector.js). Roads and railways are lines,
// not entries in this lookup, so a road/railway search match stays visible the way every line
// already is; only the point types (tree/landmark/cow/path/water) need narrowing here.
let _searchIconLookupCache = null;

function buildSearchIconLookup() {
  const results = state.searchHighlightResults;
  if (_searchIconLookupCache && _searchIconLookupCache.results === results) {
    return _searchIconLookupCache.result;
  }
  const result = {
    tree: new Set(), "town-tree": new Set(), landmark: new Set(), cow: new Set(), path: new Set(), water: new Set(),
    outOfRadius: new Set(),
  };
  for (const entry of results) {
    const set = result[entry.type];
    if (set) set.add(entry.item);
  }
  _searchIconLookupCache = { results, result };
  return result;
}

// The one lookup every pin-drawing pass and hit-test should use: Search's own restricted set
// while it has matches to show, the ordinary Nearby/Filter/Settings/Report set otherwise (an
// open Search screen with no query yet, or too short a query, falls back to this too -- see
// searchResultsHtml/updateSearchHighlight, js/app.js).
// On the Community screen the map shows only what the user has marked (communityIconLookup), so no
// ordinary pins are drawn or tappable underneath.
const COMMUNITY_EMPTY_ICON_LOOKUP = Object.freeze({
  tree: new Set(), "town-tree": new Set(), landmark: new Set(), cow: new Set(), path: new Set(), water: new Set(), outOfRadius: new Set(),
});
// Marks as an icon lookup, so the one marker pass groups them like any pin. communityMapMarks() makes new
// objects on every call, but seed memory, the pan cache and join animations are keyed by item identity, so a
// mark keeps one item for as long as its key, position and kind hold, and the lookup keeps one identity
// until a mark changes. Each visit to the screen (openCommunity makes a fresh state.selected) groups from scratch.
let _communityLookupCache = null;
let _communityVisit = null;
function communityIconLookup() {
  if (_communityVisit !== state.selected) {
    _communityVisit = state.selected;
    _markerMemory.delete("community");
    // The last build may be this screen's own from the previous visit, with that visit's grouping.
    _panMarkerCache = null;
  }
  // Rebuilt only when an input of communityMapMarks() changes (see communityMarksVersion, js/community.js): the
  // version, the register's trees and the places (replaced when they arrive late), or the function itself.
  const source = typeof communityMapMarks === "function" ? communityMapMarks : null;
  const version = typeof communityMarksVersion === "number" ? communityMarksVersion : 0;
  const trees = state.trees;
  const treeCount = trees ? trees.length : 0;
  const places = state.landmarks;
  const placeCount = places ? places.length : 0;
  const cache = _communityLookupCache;
  if (cache && cache.source === source && cache.version === version && cache.trees === trees && cache.treeCount === treeCount
    && cache.places === places && cache.placeCount === placeCount) return cache.lookup;
  const marks = source ? source() : [];
  if (cache && cache.items.length === marks.length && marks.every((mark, i) => {
    const item = cache.items[i];
    return item.key === mark.key && item.latitude === mark.lat && item.longitude === mark.lon && item.kind === mark.kind;
  })) {
    cache.source = source; cache.version = version; cache.trees = trees; cache.treeCount = treeCount; cache.places = places; cache.placeCount = placeCount;
    return cache.lookup;
  }
  const previous = new Map();
  if (cache) for (const item of cache.items) previous.set(item.key, item);
  const items = marks.map((mark) => {
    const old = previous.get(mark.key);
    if (old && old.latitude === mark.lat && old.longitude === mark.lon && old.kind === mark.kind) return old;
    return { key: mark.key, kind: mark.kind, latitude: mark.lat, longitude: mark.lon, point: projectLonLat(mark.lon, mark.lat) };
  });
  const lookup = Object.freeze({ ...COMMUNITY_EMPTY_ICON_LOOKUP, [COMMUNITY_MARKER_TYPE]: new Set(items) });
  _communityLookupCache = { items, lookup, source, version, trees, treeCount, places, placeCount };
  return lookup;
}

const SELECTED_NAVIGATION_EMPTY_ICON_LOOKUP = Object.freeze({
  tree: new Set(), "town-tree": new Set(), landmark: new Set(), cow: new Set(), path: new Set(), water: new Set(), outOfRadius: new Set(),
});

// Once a real location is selected for navigation, the map is a two-point view: the walker's
// position and the chosen destination. Nearby pins are useful while browsing, but leaving them
// underneath a selected route makes it unclear which marker the route is leading to. Use the
// shared target resolver so this also covers road navigation, whose selected type is not one of
// the point-pin categories.
function selectedNavigationMapModeActive() {
  return Boolean(
    state.selected?.item
    && typeof selectedCompassTarget === "function"
    && selectedCompassTarget(),
  );
}

function clusterGroupHasItem(group, item) {
  if (!group || !item) return false;
  return Object.values(clusterItemsByType(group)).some(items => items.includes(item));
}

// The group a selected place was picked from, while that context still applies: a real selection
// that is itself a member. Anything else (selection ended, replaced from outside) drops the record.
//
// Called several times a frame, so the membership scan is remembered per (record, selected place). The
// record and the selection are still read on every call, so a replaced record or a changed selection
// recomputes and a ended one returns null; group objects are replaced, never edited in place.
let _selectionClusterCheck = null;
function selectionClusterGroup() {
  const group = state.selectionCluster;
  if (!group || !hasRealSelection()) return null;
  const item = state.selected.item;
  if (_selectionClusterCheck && _selectionClusterCheck.group === group && _selectionClusterCheck.item === item) {
    return _selectionClusterCheck.member ? group : null;
  }
  const member = clusterGroupHasItem(group, item);
  _selectionClusterCheck = { group, item, member };
  return member ? group : null;
}

// Forgets the group the selected place came from. Every path that ends or replaces the selection calls
// this (or clearSelectionForNearby, which does); the one deliberate raw read is startCameraOriginTransition.
function clearSelectionClusterRecord() {
  state.selectionCluster = null;
}

function activeIconLookup() {
  if (communityScreenOpen()) return communityIconLookup();
  // Selection is a two-point map from its first frame. The camera can keep moving while the
  // route/destination overlay catches up, but Nearby pins must not leak through the handoff.
  if (hasRealSelection() && state.selectionTransition.mapHeld) return SELECTED_NAVIGATION_EMPTY_ICON_LOOKUP;
  if (selectedNavigationMapModeActive()) return SELECTED_NAVIGATION_EMPTY_ICON_LOOKUP;
  if (state.searchScreenOpen && state.searchHighlightResults.length) return buildSearchIconLookup();
  return buildNearbyIconLookup();
}

function buildNearbyIconLookup() {
  // The ahead view shows its chosen finds and nothing else.
  const ahead = aheadViewActive() ? aheadChoice() : null;
  if (ahead) return ahead.lookup;
  const full = buildFullNearbyIconLookup();
  const group = state.clusterExpanded;
  if (!group) return full;
  if (_groupIconLookupCache && _groupIconLookupCache.group === group && _groupIconLookupCache.full === full) {
    return _groupIconLookupCache.result;
  }
  const result = {
    tree: new Set(),
    "town-tree": new Set(),
    landmark: new Set(),
    cow: new Set(),
    path: new Set(),
    water: new Set(),
    outOfRadius: full.outOfRadius,
  };
  // A mixed group's own itemType is the synthetic "_mega", not one of the Sets above, so the
  // restore goes by the group's per-category breakdown.
  for (const [itemType, items] of Object.entries(clusterItemsByType(group))) {
    if (result[itemType]) result[itemType] = new Set(items);
  }
  _groupIconLookupCache = { group, full, result };
  return result;
}

// The Filter/Settings/Report camera reaches past the ring for the nearest match of each
// selected filter (nearestSelectedFilterPoints, js/app.js), so those screens highlight the same
// items -- otherwise the zoom-out framed a match the map drew nothing for. Only the ones
// genuinely outside the ring are added here: anything inside it is the in-radius pass's to draw
// (and to leave out, where the tree budget already dropped it).
function addNearestSelectedFilterReach(lookup) {
  // With the radius filter toggled off there is no ring to reach past: the in-radius pass has
  // already drawn the unlimited set, so every nearest match is on the map already.
  if (walkingRadiusOff()) return;
  const radiusMetres = walkingDistanceToMetres(state.walkingDistanceMinutes);
  // Measured from the same origin the cached lookup is keyed on, so a glide of a few metres cannot leave it out of step.
  const reachOrigin = nearbyScanOrigin();
  for (const entry of nearestSelectedFilterEntries(reachOrigin)) {
    if (!(entry.metres > radiusMetres)) continue;
    const set = lookup[entry.type];
    if (!set || set.has(entry.item)) continue;
    if ((entry.type === "path" || entry.type === "water") && !entry.item.point) continue;
    set.add(entry.item);
    lookup.outOfRadius.add(entry.item);
  }
}

function buildFullNearbyIconLookup() {
  // Every screen highlights the same thing: the matches inside the walking radius, scanned from
  // nearbyOrigin(). Filters/Settings/Report used to build their own unlimited, radius-blind set
  // instead, so resizing the ring from any of them (their pinch/wheel/slider all do) changed the
  // circle on the map and nothing inside it. They now differ only in reaching past the ring for
  // the nearest match of each selected filter, which is what their camera fit frames.
  const reachesPastRing = Boolean(secondaryScreenActive() && state.userLocation);
  const cacheKey = nearbyIconLookupCacheKey(reachesPastRing);
  if (_nearbyIconLookupCache && _nearbyIconLookupCache.key === cacheKey && nearbyIconLookupDatasetsUnchanged(_nearbyIconLookupCache)) {
    return _nearbyIconLookupCache.result;
  }

  const landmark = new Set();
  const cow = new Set();
  const path = new Set();
  const water = new Set();
  // Which of the highlighted items sit outside the walking radius. Nothing in the draw path
  // reads this for lone pins: they used to be drawn at 0.4 opacity, and the dim is
  // gone -- the walking-radius wash already darkens everything beyond the ring, so a pin out
  // there is visibly outside it without being faded as well, and fading the pin only made the
  // one thing the user is trying to read the hardest thing on that part of the map. Kept as
  // the lookup's record of the distinction, which the specs assert against.
  const outOfRadius = new Set();
  const treeCandidates = [];
  const townTree = new Set();
  // Mirrors overviewNearestHtml's own no-location fallback (js/app.js): without an origin,
  // overviewItemsForActiveFilter() always returns nothing to scan from, which used to mean the
  // map drew no pins at all for a /nearby/<slug> page -- the list showed every match, the map
  // showed none of them. Gated the same way that fallback is -- see
  // activeFiltersShowFullListWithoutLocation's comment (js/app.js).
  const reach = panReachActive() ? state.panReach : null;
  // On a town's map the full list is that town's places, as on the with-location path (townScopeEntries).
  const noLocationTown = !state.userLocation && activeFiltersShowFullListWithoutLocation() ? townCategoryScope() : null;
  const sourceEntries = (!state.userLocation && activeFiltersShowFullListWithoutLocation())
    ? (noLocationTown ? townScopeEntries(noLocationTown, noLocationTown.town.centre.lat, noLocationTown.town.centre.lon) : allEntriesForActiveFilters())
    : reach
      ? panReachScanEntries(reach)
      : overviewItemsForActiveFilter();
  const ringOrigin = reach ? nearbyOrigin() : null;
  const ringMetres = walkingDistanceToMetres(state.walkingDistanceMinutes);
  for (const entry of sourceEntries) {
    if (!entry || !entry.item) continue;
    // A free-panned map draws what is on screen past the ring too; only the ring's own set is "in radius".
    if (ringOrigin && entry.outOfRadius) continue;
    if (ringOrigin) {
      const at = entry.item.point ? unprojectPoint(entry.item.point) : entry.item;
      if (distanceMetres(ringOrigin.latitude, ringOrigin.longitude, at.latitude, at.longitude) > ringMetres) outOfRadius.add(entry.item);
    }
    if (entry.outOfRadius) {
      outOfRadius.add(entry.item);
      if (!walkingRadiusOff()) continue;
    }
    if (entry.type === "tree") treeCandidates.push(entry.item);
    else if (entry.type === "town-tree") townTree.add(entry.item);
    else if (entry.type === "landmark") landmark.add(entry.item);
    else if (entry.type === "cow") cow.add(entry.item);
    else if (entry.type === "path" && entry.item.point) path.add(entry.item);
    else if (entry.type === "water" && entry.item.point) water.add(entry.item);
  }
  // Every tree in the scan goes to the marker pass: grouping, not sampling, decides how many pointers a screen
  // gets, so no place is ever left out of a cluster's count or coverage.
  const tree = new Set(treeCandidates);
  const result = { tree, "town-tree": townTree, landmark, cow, path, water, outOfRadius };
  if (reachesPastRing) addNearestSelectedFilterReach(result);
  _nearbyIconLookupCache = {
    key: cacheKey,
    result,
    trees: state.trees,
    townTrees: state.townTrees,
    cows: state.cows,
    landmarks: state.landmarks,
    paths: state.paths,
    waterFeatures: state.waterFeatures,
  };
  return result;
}

function shouldDrawMapIcon(type, item, nearbyIconLookup) {
  if (state.selected && MARKER_TYPES.includes(state.selected.type)) return false;
  const typeSet = nearbyIconLookup && nearbyIconLookup[type];
  return Boolean(typeSet && typeSet.has(item));
}

// The pub/cafe/shop/transport/icon-slug/emoji chain a landmark pin picks its artwork from,
// factored out so a shrinking pin mid-merge (drawMapMarkers) can draw the same artwork
// for its own place at its own size, not just the cluster's representative item.
function drawLandmarkIcon(ctx, place, x, y, iconSize) {
  if (drawPaintedPin(ctx, place, x, y, iconSize)) return true;
  if (isPubCategory(place)) {
    return drawPngMapIcon(ctx, iconPath("beer"), x, y, iconSize);
  }
  if (isCafeCategory(place)) {
    return drawPngMapIcon(ctx, iconPath("cafe"), x, y, iconSize);
  }
  if (isShopCategory(place)) {
    return drawPngMapIcon(ctx, iconPath("shop"), x, y, iconSize);
  }
  if (isTransportCategory(place)) {
    const transportType = getTransportType(place);
    if (transportType === "underground") {
      drawUndergroundRoundel(ctx, x, y, iconSize);
      return false;
    }
    if (transportType === "national_rail") {
      drawNationalRailLogo(ctx, x, y, iconSize);
      return false;
    }
    if (transportType === "parking") {
      return drawPngMapIcon(ctx, iconPath("landmark-parking"), x, y, iconSize);
    }
    return drawPngMapIcon(ctx, iconPath("bus"), x, y, iconSize);
  }
  const iconSlug = placeIconSlug(place);
  if (iconSlug) {
    return drawPngMapIcon(ctx, iconPath(iconSlug), x, y, iconSize);
  }
  return drawEmojiMapPin(ctx, landmarkEmoji(place), x, y, iconSize);
}

// The cone's outer radius in device pixels: the walking-scale metres, or on a town's map at least TOWN_RADAR_MIN_RADIUS_CSS_PX.
function userRadarOuterRadius(point, toScreen, dpr) {
  const metric = radarRadiusForMetres(point, USER_RADAR_RADIUS_METRES, toScreen);
  const enlarged = typeof townMapShowing === "function" && townMapShowing() ? TOWN_RADAR_MIN_RADIUS_CSS_PX * dpr : 0;
  return Math.max(0.5, metric, enlarged);
}

// At the ahead view's close zoom 80 m of cone would wash most of the map, so there it reaches at most half the visible map's
// width. The cap eases on and off with the view (AHEAD_VIEW_EASE_MS), and stays through a look around.
const _aheadCone = { from: 0, to: 0, startedAt: 0, duration: 0 };
function aheadConeWeight(now = performance.now()) {
  const cone = _aheadCone;
  const at = () => !cone.duration || now - cone.startedAt >= cone.duration ? cone.to
    : cone.from + (cone.to - cone.from) * easeOutCubic(Math.max(0, now - cone.startedAt) / cone.duration);
  const to = state.aheadView ? 1 : 0;
  if (to !== cone.to) {
    Object.assign(cone, { from: at(), to, startedAt: now, duration: prefersReducedMotion() ? 0 : AHEAD_VIEW_EASE_MS });
  }
  return at();
}

function aheadConeEasing(now = performance.now()) {
  return _aheadCone.duration > 0 && now - _aheadCone.startedAt < _aheadCone.duration;
}

function aheadCappedRadius(radius) {
  const weight = aheadConeWeight();
  if (!weight) return radius;
  return radius - Math.max(0, radius - bestVisibleCanvasRect().width / 2) * weight;
}

// Draws the flat radar cone on the overlay canvas so it gets the same per-frame compass
// redraw as the live user marker. Always points in the direction the user is facing (forward
// in heading-up mode, or the compass heading in flat mode) — the dotted route line, not the
// radar cone, is what shows the bearing to a selected target.
function drawUserRadarOverlay(ctx, toScreen = worldToScreenForOverlay) {
  // isDefault: see drawUser's own comment -- the device's real heading pointing out of a
  // High Beach stand-in the reader isn't actually standing at would be its own false signal,
  // not just a mislabelled dot.
  if (!state.userLocation || state.userLocation.isDefault || !state.userInMapArea || (typeof walksPageShowing === "function" && walksPageShowing())) {
    // Not painted at all: a later loss must not fade a cone from stale values.
    state.radarConeAlpha = 1;
    state.radarConeHeading = null;
    return;
  }
  // While the map eases back to north-up (or back out of it) the cone follows the drawn heading and fades.
  const ease = typeof radarConeEase === "function" ? radarConeEase() : null;
  if (!ease && !Number.isFinite(state.compassHeading)) return;
  if (ease && ease.alpha <= 0.002) return;
  if (typeof tiltActive === "function" && tiltActive()) return;
  const dpr = pixelRatio();
  const point = toScreen(state.userLocation.point);
  const outerRadius = aheadCappedRadius(userRadarOuterRadius(point, toScreen, dpr));
  const innerRadius = Math.max(0.2, outerRadius * 0.25);
  const spread = toRadians(USER_RADAR_SPREAD_DEG);

  const isHeadingUp = typeof headingUpActive === "function" && headingUpActive();
  const drawn = Number.isFinite(state.renderedNavigationHeading) ? state.renderedNavigationHeading : 0;
  const headingRad = ease
    ? toRadians(ease.heading - drawn - 90)
    : isHeadingUp
      ? toRadians(-90)
      : toRadians(normalizeDegrees(state.compassHeading) - 90);
  // Remembered for the fade when the heading is lost: the bearing the cone points along and how strongly.
  state.radarConeHeading = ease ? ease.heading
    : isHeadingUp && Number.isFinite(state.renderedNavigationHeading) ? state.renderedNavigationHeading
    : normalizeDegrees(state.compassHeading);
  state.radarConeAlpha = ease ? ease.alpha : 1;

  ctx.save();
  if (ease) ctx.globalAlpha = ease.alpha;
  const fill = ctx.createRadialGradient(point.x, point.y, innerRadius * 0.2, point.x, point.y, outerRadius);
  fill.addColorStop(0, `rgba(${youBlueRgb()}, 0.22)`);
  fill.addColorStop(0.55, `rgba(${youBlueRgb()}, 0.09)`);
  fill.addColorStop(1, `rgba(${youBlueRgb()}, 0.015)`);
  ctx.beginPath();
  ctx.moveTo(point.x, point.y);
  ctx.arc(point.x, point.y, outerRadius, headingRad - spread, headingRad + spread);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();

  ctx.lineCap = "round";
  ctx.lineWidth = 1.4 * dpr;
  for (const [index, ratio] of USER_RADAR_ARC_RATIOS.entries()) {
    ctx.beginPath();
    ctx.arc(point.x, point.y, outerRadius * ratio, headingRad - spread, headingRad + spread);
    ctx.strokeStyle = `rgba(${youBlueRgb()}, ${[0.25, 0.38, 0.58][index]})`;
    ctx.stroke();
  }

  // A quiet centreline makes the beacon's direction legible without adding another arrow to the map.
  ctx.beginPath();
  ctx.moveTo(point.x + Math.cos(headingRad) * innerRadius, point.y + Math.sin(headingRad) * innerRadius);
  ctx.lineTo(point.x + Math.cos(headingRad) * outerRadius * 0.92, point.y + Math.sin(headingRad) * outerRadius * 0.92);
  ctx.lineWidth = 1 * dpr;
  ctx.strokeStyle = `rgba(${youBlueRgb()}, 0.32)`;
  ctx.stroke();

  ctx.restore();
}

// Draws the radar cone on the overlay canvas using explicit perspective projection so it
// appears to lie flat on the tilted ground plane. Each arc point is projected through
// projectCanvasPoint (same math the pins use) rather than relying on CSS rotateX, which
// produces a visually ambiguous fin shape for simple geometric arcs.
function drawUserRadarOverlayTilted(ctx) {
  if (!state.userLocation || state.userLocation.isDefault || !state.userInMapArea) {
    // Not painted at all: a later loss must not fade a cone from stale values.
    state.radarConeAlpha = 1;
    state.radarConeHeading = null;
    return;
  }
  if (typeof tiltActive !== "function" || !tiltActive()) return;
  if (typeof projectCanvasPoint !== "function") return;
  // With no heading there is nothing for the cone to point along, so it is only drawn with a live heading or
  // while it fades out with the map's ease back to north-up (radarConeEase).
  const ease = typeof radarConeEase === "function" ? radarConeEase() : null;
  if (!ease && !Number.isFinite(state.compassHeading)) return;
  if (ease && ease.alpha <= 0.002) return;

  const dpr = pixelRatio();
  // Use the same live, screen-space position as the You dot. The main canvas may be waiting
  // for its next terrain redraw while compass smoothing is running, but the overlay follows
  // every heading frame, so using the current overlay projection keeps the cone attached.
  const U = typeof worldToScreenForOverlay === "function"
    ? worldToScreenForOverlay(state.userLocation.point)
    : worldToScreenFlat(state.userLocation.point);

  const outerRadius = aheadCappedRadius(Math.max(0.5, radarRadiusForMetres(U, USER_RADAR_RADIUS_METRES, worldToScreenForOverlay)));
  const innerRadius = Math.max(0.2, outerRadius * 0.25);
  const spread = toRadians(USER_RADAR_SPREAD_DEG);

  // Heading direction in overlay canvas space: the heading rotation puts ahead at the top of
  // the screen everywhere (it is a rigid rotation, whatever it pivots about), and this mode is
  // only active while heading-up is active, so "up" = -y = ahead.
  // While the map eases back to north-up the cone keeps its bearing, so on the turning map it turns with it.
  const drawn = Number.isFinite(state.renderedNavigationHeading) ? state.renderedNavigationHeading : 0;
  const headingRad = ease ? toRadians(ease.heading - drawn - 90) : toRadians(-90); // up = forward in heading-up overlay
  // Remembered for the fade when the heading is lost (see drawUserRadarOverlay).
  state.radarConeHeading = ease ? ease.heading
    : Number.isFinite(state.renderedNavigationHeading) ? state.renderedNavigationHeading
    : normalizeDegrees(state.compassHeading);
  state.radarConeAlpha = ease ? ease.alpha : 1;

  const startAngle = headingRad - spread;
  const endAngle = headingRad + spread;
  const STEPS = 28;

  // Project a canvas-pixel point through the tilt perspective into the flat overlay plane.
  function proj(px, py) {
    const r = projectCanvasPoint(px, py);
    return { x: r.x, y: r.y };
  }

  const apex = proj(U.x, U.y);

  // Validate projection produced valid coordinates
  if (!Number.isFinite(apex.x) || !Number.isFinite(apex.y)) return;

  ctx.save();
  if (ease) ctx.globalAlpha = ease.alpha;

  const fill = ctx.createRadialGradient(apex.x, apex.y, innerRadius * 0.2, apex.x, apex.y, outerRadius);
  fill.addColorStop(0, `rgba(${youBlueRgb()}, 0.22)`);
  fill.addColorStop(0.55, `rgba(${youBlueRgb()}, 0.09)`);
  fill.addColorStop(1, `rgba(${youBlueRgb()}, 0.015)`);

  // Filled cone
  ctx.beginPath();
  ctx.moveTo(apex.x, apex.y);
  for (let i = 0; i <= STEPS; i++) {
    const a = startAngle + (endAngle - startAngle) * i / STEPS;
    const p = proj(U.x + outerRadius * Math.cos(a), U.y + outerRadius * Math.sin(a));
    // Skip invalid projections at extreme angles
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
    ctx.lineTo(p.x, p.y);
  }
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();

  // Concentric rings at 40 %, 70 %, 100 %
  ctx.lineCap = "round";
  ctx.lineWidth = 1.4 * dpr;
  for (const [index, ratio] of USER_RADAR_ARC_RATIOS.entries()) {
    ctx.beginPath();
    let first = true;
    for (let i = 0; i <= STEPS; i++) {
      const a = startAngle + (endAngle - startAngle) * i / STEPS;
      const p = proj(U.x + outerRadius * ratio * Math.cos(a), U.y + outerRadius * ratio * Math.sin(a));
      // Skip invalid projections at extreme angles
      if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
      if (first) { ctx.moveTo(p.x, p.y); first = false; }
      else ctx.lineTo(p.x, p.y);
    }
    ctx.strokeStyle = `rgba(${youBlueRgb()}, ${[0.25, 0.38, 0.58][index]})`;
    ctx.stroke();
  }

  const centrelineStart = proj(U.x + innerRadius * Math.cos(headingRad), U.y + innerRadius * Math.sin(headingRad));
  const centrelineEnd = proj(U.x + outerRadius * 0.92 * Math.cos(headingRad), U.y + outerRadius * 0.92 * Math.sin(headingRad));
  if (Number.isFinite(centrelineStart.x) && Number.isFinite(centrelineStart.y)
      && Number.isFinite(centrelineEnd.x) && Number.isFinite(centrelineEnd.y)) {
    ctx.beginPath();
    ctx.moveTo(centrelineStart.x, centrelineStart.y);
    ctx.lineTo(centrelineEnd.x, centrelineEnd.y);
    ctx.lineWidth = 1 * dpr;
    ctx.strokeStyle = `rgba(${youBlueRgb()}, 0.32)`;
    ctx.stroke();
  }

  ctx.restore();
}

// Where the "You" label goes, adjacent to the dot only: right, else left, below, above -- the first
// whose text box meets no marker rectangle and stays inside the visible canvas region. The side
// used last frame is kept while it is still free, so the label does not flip while the map pans or
// zooms. Returns null when all four are covered or clipped: the label is then not drawn and the
// dot alone marks the user. Otherwise
// { side, x, baseline, box }, x/baseline being the fillText origin.
const USER_LABEL_SIDES = ["right", "left", "below", "above"];
let _userLabelSide = "right";
// The label keeps the side it last sat on only while the map is moving, so it does not flicker from frame to frame. At rest
// the resting picture is worked out from the default side alone, so it depends on where the camera ended up and not on the
// frames drawn on the way there (the settled map is compared against that in test/e2e/68-settled-map-render.spec.js).
function labelSideForFrame() {
  const moving = state.viewportAnimationFrame != null || state.dragging || state.freePanPinch || state.zoomChase;
  return moving ? _userLabelSide : USER_LABEL_SIDES[0];
}

function placeUserLabel(dot, radius, textWidth, fontSize, gap, rightBaselineDrop, rects, lastSide, ascent = fontSize * 0.8, descent = fontSize * 0.2, paddingX = 0, paddingY = 0, bounds = null) {
  const at = (side) => {
    let x, baseline;
    if (side === "right") { x = dot.x + radius + gap + paddingX; baseline = dot.y + rightBaselineDrop; }
    else if (side === "left") { x = dot.x - radius - gap - textWidth - paddingX; baseline = dot.y + rightBaselineDrop; }
    else if (side === "below") { x = dot.x - textWidth / 2; baseline = dot.y + radius + gap + ascent; }
    else { x = dot.x - textWidth / 2; baseline = dot.y - radius - gap - descent; }
    return {
      side,
      x,
      baseline,
      box: { left: x - paddingX, right: x + textWidth + paddingX, top: baseline - ascent - paddingY, bottom: baseline + descent + paddingY },
    };
  };
  const fitsBounds = (c) => !bounds || (c.box.left >= bounds.left && c.box.right <= bounds.right
    && c.box.top >= bounds.top && c.box.bottom <= bounds.bottom);
  const free = (c) => fitsBounds(c) && !rects.some(r => c.box.left < r.right && r.left < c.box.right && c.box.top < r.bottom && r.top < c.box.bottom);
  if (USER_LABEL_SIDES.includes(lastSide)) {
    const kept = at(lastSide);
    if (free(kept)) return kept;
  }
  for (const side of USER_LABEL_SIDES) {
    const candidate = at(side);
    if (free(candidate)) return candidate;
  }
  return null;
}

function traceRoundedRect(ctx, left, top, right, bottom, radius) {
  const r = Math.max(0, Math.min(radius, (right - left) / 2, (bottom - top) / 2));
  ctx.beginPath();
  ctx.moveTo(left + r, top);
  ctx.lineTo(right - r, top);
  ctx.arc(right - r, top + r, r, -Math.PI / 2, 0);
  ctx.lineTo(right, bottom - r);
  ctx.arc(right - r, bottom - r, r, 0, Math.PI / 2);
  ctx.lineTo(left + r, bottom);
  ctx.arc(left + r, bottom - r, r, Math.PI / 2, Math.PI);
  ctx.lineTo(left, top + r);
  ctx.arc(left + r, top + r, r, Math.PI, Math.PI * 1.5);
  ctx.closePath();
}

// The location puck is a ground mark, not an upright map pin. In tilt mode trace the same small
// circle in flat map space through the shared perspective projection, so it becomes a shallow
// ellipse (and follows the local ground scale) instead of staying as a screen-facing disc.
function traceUserGroundCircle(ctx, flatPoint, radius, isTilted) {
  if (!isTilted || typeof projectCanvasPoint !== "function") {
    ctx.beginPath();
    ctx.arc(flatPoint.x, flatPoint.y, radius, 0, Math.PI * 2);
    return;
  }
  const steps = 32;
  let drawn = 0;
  ctx.beginPath();
  for (let i = 0; i <= steps; i += 1) {
    const angle = (Math.PI * 2 * i) / steps;
    const projected = projectCanvasPoint(flatPoint.x + Math.cos(angle) * radius, flatPoint.y + Math.sin(angle) * radius);
    if (!Number.isFinite(projected.x) || !Number.isFinite(projected.y)) continue;
    if (drawn === 0) ctx.moveTo(projected.x, projected.y);
    else ctx.lineTo(projected.x, projected.y);
    drawn += 1;
  }
  if (drawn > 2) ctx.closePath();
}

// The dot's radius and zoom scale: proportional to the actual zoom (not mapEmojiScale, which has a high floor), relative to baseFitScale or fitScale.
function userDotSizing(dpr, pinScale = 1) {
  const baseScale = state.baseFitScale > 0 ? state.baseFitScale : (state.fitScale > 0 ? state.fitScale : 1);
  const dotScale = clamp(state.viewport.scale / baseScale, 0.1, 1.5) * pinScale;
  return { dotScale, radius: Math.max(3 * dpr, 5 * dpr * dotScale) };
}
// On the forest-wide towns map: where the reader's dot and its "You" chip sit, as { x, y, w, h } rectangles the town labels keep clear of
// (the dot's whole halo, and the chip). Null when drawUser would draw no dot. drawUser draws the chip at exactly `label`.
// Memoised on the dot's screen point, zoom, dpr, visible area and font epoch, so a still map measures no text.
let townUserLayoutMemo = null;
function townUserLayout(ctx, dpr) {
  if (!state.townChoosing || !state.userLocation || state.userLocation.isDefault || !state.userInMapArea) return null;
  const point = worldToScreen(state.userLocation.point);
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return null;
  const view = typeof bestVisibleCanvasRect === "function" ? bestVisibleCanvasRect({ assumeInspectorOpen: true }) : null;
  const key = [point.x, point.y, state.viewport.scale, state.baseFitScale, state.fitScale, dpr, townLabelFontEpoch, view && view.x, view && view.y, view && view.width, view && view.height].join("|");
  if (townUserLayoutMemo && townUserLayoutMemo.key === key) return townUserLayoutMemo.layout;
  const layout = townUserLayoutCompute(ctx, dpr, point);
  townUserLayoutMemo = { key, layout };
  return layout;
}
function townUserLayoutCompute(ctx, dpr, point) {
  // The towns map is flat (never tilted), so pinScale does not apply and the default of 1 is right.
  const { dotScale, radius } = userDotSizing(dpr);
  const fontSize = 11 * dpr * dotScale;
  ctx.save();
  ctx.font = `800 ${fontSize}px system-ui`;
  const metrics = typeof ctx.measureText === "function" ? ctx.measureText("You") : null;
  ctx.restore();
  const textWidth = metrics ? metrics.width : fontSize * 1.8;
  const ascent = metrics && metrics.actualBoundingBoxAscent > 0 ? metrics.actualBoundingBoxAscent : fontSize * 0.8;
  const descent = metrics && metrics.actualBoundingBoxDescent >= 0 ? metrics.actualBoundingBoxDescent : fontSize * 0.2;
  const visible = typeof bestVisibleCanvasRect === "function" ? bestVisibleCanvasRect({ assumeInspectorOpen: true }) : null;
  const bounds = visible && Number.isFinite(visible.x) && Number.isFinite(visible.width)
    ? { left: visible.x, right: visible.x + visible.width, top: visible.y, bottom: visible.y + visible.height } : null;
  const label = placeUserLabel(point, radius, textWidth, fontSize, 4 * dpr, 4 * dpr * dotScale, [], null, ascent, descent, 5 * dpr, 3 * dpr, bounds);
  const halo = radius * 2.8;
  const rects = [{ x: point.x - halo, y: point.y - halo, w: halo * 2, h: halo * 2 }];
  if (label) rects.push({ x: label.box.left, y: label.box.top, w: label.box.right - label.box.left, h: label.box.bottom - label.box.top });
  return { label, rects };
}
function drawUser(ctx, toScreen, isTilted, phase = "all") {
  // isDefault (applyDefaultLocation, js/app.js): DEFAULT_LOCATION's High Beach stand-in, not a
  // real fix -- drawing "You" there would tell the reader they've been located somewhere they
  // are not actually standing.
  if (!state.userLocation || state.userLocation.isDefault || !state.userInMapArea) return;
  const dpr = pixelRatio();
  // Use provided toScreen function (handles tilt projection), fallback to worldToScreen
  if (!toScreen) toScreen = worldToScreen;

  const point = toScreen(state.userLocation.point);

  // Validate projection produced valid coordinates
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return;

  const flatPoint = isTilted && typeof worldToScreenFlat === "function"
    ? worldToScreenFlat(state.userLocation.point)
    : point;

  ctx.globalAlpha = 1;
  
  // In tilt mode, apply tiltPinScale if available.
  // Note: unlike landmarks/pins, the user location marker should always be visible
  // (no isNearCanvas culling) since it's critical UI that must show the user's position.
  let pinScale = 1;
  if (isTilted && typeof tiltPinScale === "function") {
    // Apply tilt-based scale if available, but ensure it's positive and finite
    const scale = tiltPinScale(state.userLocation.point);
    // Clamp scale to valid range; avoid zero, negative, or NaN scales
    pinScale = Number.isFinite(scale) && scale > 0 ? Math.min(scale, 5) : 1;
  }

  // Scale proportionally with actual zoom (not mapEmojiScale which has a high floor).
  // Use baseFitScale if set, otherwise fitScale, with a minimum of 1
  const { dotScale, radius } = userDotSizing(dpr, pinScale);

  const labelOnly = phase === "label";
  ctx.save();
  if (!labelOnly) {
    const halo = ctx.createRadialGradient(point.x, point.y, radius * 0.5, point.x, point.y, radius * 2.8);
    halo.addColorStop(0, `rgba(${youBlueRgb()}, 0.22)`);
    halo.addColorStop(1, `rgba(${youBlueRgb()}, 0)`);
    traceUserGroundCircle(ctx, flatPoint, radius * 2.8, isTilted);
    ctx.fillStyle = halo;
    ctx.fill();

    // The dot's first-load ripples.
    for (const progress of typeof entranceRipples === "function" ? entranceRipples() : []) {
      traceUserGroundCircle(ctx, flatPoint, radius * (1.55 + 5 * progress), isTilted);
      ctx.strokeStyle = `rgba(${youBlueRgb()}, ${0.55 * (1 - progress)})`;
      ctx.lineWidth = 2 * dpr;
      ctx.stroke();
    }

    traceUserGroundCircle(ctx, flatPoint, radius * 1.55, isTilted);
    ctx.fillStyle = `rgba(${youBlueRgb()}, 0.14)`;
    ctx.fill();
    ctx.strokeStyle = MP.userLabelFill;
    ctx.lineWidth = 1.2 * dpr;
    ctx.stroke();

    traceUserGroundCircle(ctx, flatPoint, radius * 0.88, isTilted);
    ctx.fillStyle = `rgb(${youBlueRgb()})`;
    ctx.fill();
    ctx.strokeStyle = MP.userLabelFill;
    ctx.lineWidth = 1.8 * dpr * dotScale;
    ctx.stroke();

    traceUserGroundCircle(ctx, flatPoint, Math.max(1.2 * dpr, radius * 0.28), isTilted);
    ctx.fillStyle = MP.userLabelFill;
    ctx.fill();
  }
  // The forest-wide towns map always names the dot (after the town labels, which keep clear of it); elsewhere the label shows on a tap.
  if (state.townChoosing ? phase === "dot" : (phase === "dot" || !state.userLabelVisible)) {
    ctx.globalAlpha = 1;
    ctx.restore();
    return;
  }
  ctx.fillStyle = MP.userLabelInk;
  const fontSize = 11 * dpr * dotScale;
  ctx.font = `800 ${fontSize}px system-ui`;
  // The glyphs' real extent (cap height, no descender in "You"), not the font box around them.
  const metrics = typeof ctx.measureText === "function" ? ctx.measureText("You") : null;
  const textWidth = metrics ? metrics.width : fontSize * 1.8;
  const ascent = metrics && metrics.actualBoundingBoxAscent > 0 ? metrics.actualBoundingBoxAscent : fontSize * 0.8;
  const descent = metrics && metrics.actualBoundingBoxDescent >= 0 ? metrics.actualBoundingBoxDescent : fontSize * 0.2;
  const rects = [];
  for (const spec of _drawnMarkerSpecs.concat(_drawnTransitionSpecs)) {
    const p = toScreen(spec.worldPt);
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
    // A 1 CSS px margin around what is painted (2 px left the default Nearby view's right-hand
    // side blocked by a gap of under a pixel).
    for (const r of markerPaintedRects(p.x, p.y, spec.count, dpr, spec.scale)) {
      rects.push({ left: r.left - dpr, right: r.right + dpr, top: r.top - dpr, bottom: r.bottom + dpr });
    }
  }
  const paddingX = 5 * dpr;
  const paddingY = 3 * dpr;
  const visible = typeof bestVisibleCanvasRect === "function" ? bestVisibleCanvasRect() : null;
  const labelBounds = visible && Number.isFinite(visible.x) && Number.isFinite(visible.y)
    && Number.isFinite(visible.width) && Number.isFinite(visible.height)
    ? { left: visible.x, right: visible.x + visible.width, top: visible.y, bottom: visible.y + visible.height }
    : null;
  const townLayout = state.townChoosing ? townUserLayout(ctx, dpr) : null;
  const label = townLayout ? townLayout.label
    : placeUserLabel(point, radius, textWidth, fontSize, 4 * dpr, 4 * dpr * dotScale, rects, labelSideForFrame(), ascent, descent, paddingX, paddingY, labelBounds);
  if (label) {
    _userLabelSide = label.side;
    traceRoundedRect(ctx, label.box.left, label.box.top, label.box.right, label.box.bottom, 7 * dpr);
    ctx.fillStyle = MP.userLabelFill;
    ctx.fill();
    ctx.lineWidth = 1 * dpr;
    ctx.strokeStyle = MP.userLabelStroke;
    ctx.stroke();
    // The small pill is intentionally filled before the text so it stays legible over busy map detail.
    ctx.fillStyle = MP.userLabelInk;
    ctx.fillText("You", label.x, label.baseline);
  }
  ctx.globalAlpha = 1;  // Reset opacity for subsequent drawing
  ctx.restore();
}

function drawSelectedOverlay(ctx, toScreen) {
  if (!state.selected || !state.selected.item) return;
  const reveal = selectionDestinationOpacity();
  if (reveal <= 0) return;
  if (!toScreen) toScreen = worldToScreen;

  ctx.save();
  ctx.globalAlpha *= reveal;

  const dpr = pixelRatio();
  const mapScale = mapEmojiScale();
  const selectedScale = selectedIconScale();
  const motion = selectedIconMotionFrame();
  const drawDestinationIcon = (context, src, x, y, size, highValue = false) => drawPngMapIcon(context, src, x, y, size, motion, highValue);

  if (state.selected.type === "tree") {
    const point = toScreen(state.selected.item.point);
    if (isNearCanvas(point, 24 * dpr * MAP_ICON_SCALE)) {
      const selectedTree = state.selected.item;
      const selectedTreeSrc = treeSpeciesIconPath(selectedTree.commonName, selectedTree.latinName) || iconPath("tree");
      // The tree being opened or headed to keeps its gold ring and glow while it is still worth checking.
      let highValue = typeof communitySelectedTreeHighValue === "function" && Boolean(communitySelectedTreeHighValue(selectedTree));
      if (!highValue && typeof communityTreeConfirmed === "function" && communityTreeConfirmed(selectedTree, true)) highValue = "confirmed";
      const lift = typeof arrivalPinLiftFor === "function" ? arrivalPinLiftFor(selectedTree) * dpr : 0;
      drawDestinationIcon(ctx, selectedTreeSrc, point.x, point.y - lift, MAP_PNG_ICON_SIZE * dpr * mapScale * MAP_ICON_SCALE * selectedScale, highValue);
      if (typeof drawArrivalPulse === "function") drawArrivalPulse(ctx, point, selectedTree);
    }
    ctx.restore();
    return;
  }

  const point = toScreen(state.selected.item.point);
  if (!isNearCanvas(point, 24 * dpr * MAP_ICON_SCALE)) {
    ctx.restore();
    return;
  }

  if (state.selected.type === "town-tree") {
    const size = MAP_PNG_ICON_SIZE * dpr * mapScale * MAP_ICON_SCALE * selectedScale;
    if (drawDestinationIcon(ctx, markerItemIconSrc("town-tree", state.selected.item), point.x, point.y, size)) {
      drawTownTreeMark(ctx, state.selected.item.kind, point.x, point.y, size);
    }
  } else if (state.selected.type === "cow") {
    drawDestinationIcon(ctx, iconPath("cow"), point.x, point.y, MAP_PNG_ICON_SIZE * dpr * mapScale * MAP_ICON_SCALE * selectedScale);
  } else if (state.selected.type === "water") {
    drawDestinationIcon(ctx, iconPath("ponds"), point.x, point.y, MAP_PNG_ICON_SIZE * dpr * mapScale * MAP_ICON_SCALE * selectedScale);
  } else if (state.selected.type === "landmark") {
    const selectedPlace = state.selected.item;
    // The pin itself hops on arrival (js/arrival.js); the ripple stays on the ground.
    const pinY = point.y - (typeof arrivalPinLiftFor === "function" ? arrivalPinLiftFor(selectedPlace) * dpr : 0);

    const iconSlug = placeIconSlug(selectedPlace);

    if (drawPaintedPin(ctx, selectedPlace, point.x, pinY, MAP_PNG_ICON_SIZE * dpr * mapScale * MAP_ICON_SCALE * selectedScale)) {
      // Its own painting.
    } else if (iconSlug) {
      // Generic landmark with PNG icon
      drawDestinationIcon(ctx, iconPath(iconSlug), point.x, pinY, MAP_PNG_ICON_SIZE * dpr * mapScale * MAP_ICON_SCALE * selectedScale);
    } else if (isPubCategory(selectedPlace)) {
      drawDestinationIcon(ctx, iconPath("beer"), point.x, pinY, MAP_PNG_ICON_SIZE * dpr * mapScale * MAP_ICON_SCALE * selectedScale);
    } else if (isCafeCategory(selectedPlace)) {
      drawDestinationIcon(ctx, iconPath("cafe"), point.x, pinY, MAP_PNG_ICON_SIZE * dpr * mapScale * MAP_ICON_SCALE * selectedScale);
    } else if (isShopCategory(selectedPlace)) {
      drawDestinationIcon(ctx, iconPath("shop"), point.x, pinY, MAP_PNG_ICON_SIZE * dpr * mapScale * MAP_ICON_SCALE * selectedScale);
    } else if (isTransportCategory(selectedPlace)) {
      const transportType = getTransportType(selectedPlace);
      if (transportType === "underground") {
        drawUndergroundRoundel(ctx, point.x, pinY, MAP_PNG_ICON_SIZE * dpr * mapScale * MAP_ICON_SCALE * selectedScale, motion);
      } else if (transportType === "national_rail") {
        drawNationalRailLogo(ctx, point.x, pinY, MAP_PNG_ICON_SIZE * dpr * mapScale * MAP_ICON_SCALE * selectedScale, motion);
      } else if (transportType === "parking") {
        drawDestinationIcon(ctx, iconPath("landmark-parking"), point.x, pinY, MAP_PNG_ICON_SIZE * dpr * mapScale * MAP_ICON_SCALE * selectedScale);
      } else {
        drawDestinationIcon(ctx, iconPath("bus"), point.x, pinY, MAP_PNG_ICON_SIZE * dpr * mapScale * MAP_ICON_SCALE * selectedScale);
      }
    } else {
      // No artwork for this one: the same pointer, with the glyph inside it.
      drawEmojiMapPin(ctx, landmarkEmoji(selectedPlace), point.x, pinY,
        MAP_PNG_ICON_SIZE * dpr * mapScale * MAP_ICON_SCALE * selectedScale);
    }
    if (typeof drawArrivalPulse === "function") drawArrivalPulse(ctx, point, selectedPlace);
  }
  ctx.restore();
}

function drawSelectedRoadOverlay(ctx) {
  if (!state.selected || state.selected.type !== "road" || !state.selected.item) return;

  const road = state.selected.item;
  const dpr = pixelRatio();
  const zoomLevel = Math.max(0, Math.log2(state.viewport.scale / state.fitScale));

  let highlightWidth;
  switch (road.roadType) {
    case "motorway":
      highlightWidth = clamp(4 + zoomLevel * 0.4, 3, 6) * dpr;
      break;
    case "trunk":
      highlightWidth = clamp(3.5 + zoomLevel * 0.35, 2.5, 5.5) * dpr;
      break;
    case "primary":
      highlightWidth = clamp(3 + zoomLevel * 0.3, 2.3, 5) * dpr;
      break;
    default:
      highlightWidth = clamp(2.5 + zoomLevel * 0.25, 2, 4.5) * dpr;
  }

  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  for (const segment of road.segments) {
    const count = segment.length / 2;
    if (count < 2) continue;

    ctx.beginPath();
    for (let i = 0; i < count; i += 1) {
      const point = environmentVertexToScreen(segment, i);
      if (i === 0) ctx.moveTo(point.x, point.y);
      else ctx.lineTo(point.x, point.y);
    }

    const pulse = getSelectedOverlayPulse();
    const alpha = 0.5 + pulse * 0.3;

    ctx.strokeStyle = `rgba(31, 94, 255, ${alpha})`;
    ctx.lineWidth = highlightWidth;
    ctx.stroke();
  }

  ctx.restore();
}

function drawSelectedPathOverlay(ctx) {
  if (!state.selected || state.selected.type !== "path" || !state.selected.item) return;

  const path = state.selected.item;
  const dpr = pixelRatio();
  const zoomLevel = Math.max(0, Math.log2(state.viewport.scale / state.fitScale));
  const isCoarsePointer = coarsePointerActive();

  const baseWidth = clamp(1.35 + zoomLevel * 0.18, 1.35, isCoarsePointer ? 2.5 : 2.2) * dpr;
  const highlightWidth = baseWidth * 3.5 + 2 * dpr;

  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  for (const segment of path.segments) {
    const count = segment.length / 2;
    if (count < 2) continue;

    ctx.beginPath();
    for (let i = 0; i < count; i += 1) {
      const point = environmentVertexToScreen(segment, i);
      if (i === 0) ctx.moveTo(point.x, point.y);
      else ctx.lineTo(point.x, point.y);
    }

    const pulse = getSelectedOverlayPulse();
    const alpha = 0.6 + pulse * 0.4;

    ctx.strokeStyle = `rgba(255, 215, 0, ${alpha})`;
    ctx.lineWidth = highlightWidth;
    ctx.stroke();
  }

  ctx.restore();
}

function zoomEmojiScaleTarget() {
  const baselineScale = state.baseFitScale > 0 ? state.baseFitScale : state.fitScale;
  const zoomRatio = baselineScale > 0 ? state.viewport.scale / baselineScale : 1;
  return clamp(Math.pow(Math.max(0.0001, zoomRatio), 0.35), 0.3, 1);
}

function updateAnimatedEmojiScale() {
  const target = zoomEmojiScaleTarget();
  const current = Number.isFinite(state.emojiScaleAnimated) ? state.emojiScaleAnimated : target;
  const next = current + (target - current) * 0.22;
  const snapped = Math.abs(target - next) < 0.001 ? target : next;
  state.emojiScaleAnimated = snapped;
  return { value: snapped, target };
}

function mapEmojiScale() {
  return Number.isFinite(state.emojiScaleAnimated) ? state.emojiScaleAnimated : zoomEmojiScaleTarget();
}

function destinationPointMetres(latitude, longitude, bearingDegrees, metres) {
  const earthRadiusMetres = 6371008.8;
  const angularDistance = metres / earthRadiusMetres;
  const bearing = toRadians(bearingDegrees);
  const lat1 = toRadians(latitude);
  const lon1 = toRadians(longitude);
  const sinLat1 = Math.sin(lat1);
  const cosLat1 = Math.cos(lat1);
  const sinAngular = Math.sin(angularDistance);
  const cosAngular = Math.cos(angularDistance);

  const lat2 = Math.asin((sinLat1 * cosAngular) + (cosLat1 * sinAngular * Math.cos(bearing)));
  const lon2 = lon1 + Math.atan2(
    Math.sin(bearing) * sinAngular * cosLat1,
    cosAngular - sinLat1 * Math.sin(lat2)
  );

  return {
    latitude: lat2 * 180 / Math.PI,
    longitude: lon2 * 180 / Math.PI,
  };
}

// `point` and the returned radius are both in whatever space `toScreen` maps into, and the two
// must match: the tilted radar builds its arcs in flat (pre-perspective) space and projects each
// point itself, so measuring its radius through the full projection mixed the two and inflated
// the cone -- badly so once the tilt pivot moved off the user for browsing, where the user sits
// far enough off-pivot for the perspective divide to magnify the projected distance.
function radarRadiusForMetres(point, metres, toScreen = worldToScreen) {
  if (!state.userLocation || !Number.isFinite(state.compassHeading)) return 0;
  const destination = destinationPointMetres(
    state.userLocation.latitude,
    state.userLocation.longitude,
    normalizeDegrees(state.compassHeading),
    metres
  );
  const destinationScreen = toScreen(projectLonLat(destination.longitude, destination.latitude));
  return Math.hypot(destinationScreen.x - point.x, destinationScreen.y - point.y);
}
