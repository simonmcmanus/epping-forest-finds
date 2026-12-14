const MAP_ICON_SCALE = 2;
const MAP_ICON_SCALE_UNSELECTED = 2.2;
const MAP_PNG_ICON_SIZE = 30;
// The 30 CSS-px clustering radius below was tuned against the original 16px icon size; scale
// it with MAP_PNG_ICON_SIZE so bigger pins merge into a count badge sooner instead of just
// overlapping each other when a lot of them fall close together.
const MAX_MAP_TREES = 60;
const SELECTED_OVERLAY_PULSE_PERIOD_MS = 380;  // Shared pulse period for smooth animation
const USER_RADAR_RADIUS_METRES = 80;

const mapImageCache = new Map();

// Map palette. Light is a soft cool-mist map and dark a soft slate map (see MAP_PALETTE_DARK); both are
// deliberately quiet, with the labels and information lines held to the audited contrast floors. `MP` is
// the one lookup every colour below reads. It is swapped (never rebuilt) when ForestFindsTheme reports a change,
// followed by a redraw, so a frame does no theme or DOM reads. The pin head is white in light and a dimmed
// white (#cfd4da) in dark, so PNG icons that assume a pale ground stay legible without a halo in both.
const MAP_PALETTE_LIGHT = Object.freeze({
  baseFrom: "#f3f5f3", baseTo: "#e9eeeb", baseLine: "rgba(50, 70, 70, 0.03)", loadingText: "#526158",
  layerBuffer: { fill: "rgba(85, 167, 160, 0.24)", stroke: "rgba(20, 110, 105, 0.82)", width: 1.8 },
  layerMain: { fill: "rgba(79, 139, 98, 0.29)", stroke: "rgba(30, 36, 34, 0.85)", width: 1.5 },
  confirmedRim: "rgba(46, 125, 56, 0.55)",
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
  townBorder: "rgba(134, 102, 12, 0.92)", townBorderCasing: "rgba(255, 252, 240, 0.78)", townLabelInk: "#1b2a22", townLabelHalo: "rgba(255, 252, 240, 0.95)",
  movedLine: "rgba(122, 82, 8, 0.85)", movedLabelHalo: "#fff", movedLabelInk: "#5c4600",
  anchor: "#c9660c",
  walkLine: "#1f5f8b", walkLineCasing: "#fff", walkStopTodo: "#806100", walkStopDone: "#1f6b43", walkStopRim: "#fff", walkStopInk: "#fff",
  pinFill: "white",
  walkingDim: "rgba(18, 28, 23, 0.4)", coneDim: "rgba(18, 28, 23, 0.13)",
  routeHalo: "rgba(255, 255, 255, 0.92)", routeLine: "rgba(179, 79, 49, 0.9)",
  footprint: "#233d30",
  rimHighlight: "rgba(255, 250, 235, 0.55)", rimShadow: "rgba(20, 30, 24, 0.16)", ringEdge: null, ringEdgeBand: null, userLabelInk: "#14211d",
  limitCore: "180, 40, 64", limitHighlight: "255, 200, 186", limitHalo: "150, 30, 54", limitHaloInner: "170, 35, 60",
});
// Dark is a soft slate map: a cool slate ground close to the panel (#1c2025, kept distinguishable from it), muted
// mid-luminance paths and roads in a clear hierarchy, soft tonal land areas whose fill (not outline) carries them, a
// deeper readable blue for water, quiet buildings with no bright outline, and soft off-white labels with a dark halo
// (labels 4.5:1, lines used as information 3:1 against the ground; the area fills are tone, not information).
const MAP_PALETTE_DARK = Object.freeze({
  baseFrom: "#272d34", baseTo: "#222830", baseLine: "rgba(150, 175, 205, 0.025)", loadingText: "#a3afbd",
  layerBuffer: { fill: "rgba(70, 150, 160, 0.2)", stroke: "rgba(100, 180, 188, 0.8)", width: 1.8 },
  layerMain: { fill: "rgba(80, 150, 120, 0.22)", stroke: "rgba(10, 13, 16, 0.85)", width: 1.5 },
  confirmedRim: "rgba(96, 184, 129, 0.5)",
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
  townBorder: "rgba(226, 188, 84, 0.92)", townBorderCasing: "rgba(9, 12, 16, 0.7)", townLabelInk: "#f7efd2", townLabelHalo: "rgba(9, 12, 16, 0.92)",
  movedLine: "rgba(236, 190, 110, 0.9)", movedLabelHalo: "rgba(9, 12, 16, 0.88)", movedLabelInk: "#f0d78a",
  anchor: "#f0944a",
  walkLine: "#6fb4e6", walkLineCasing: "#10161c", walkStopTodo: "#e0b23a", walkStopDone: "#4fbf84", walkStopRim: "#10161c", walkStopInk: "#10161c",
  pinFill: "#cfd4da",
  walkingDim: "rgba(2, 4, 7, 0.74)", coneDim: "rgba(2, 4, 7, 0.26)",
  routeHalo: "rgba(9, 12, 16, 0.88)", routeLine: "rgba(242, 140, 108, 0.96)",
  footprint: "#98bba9",
  rimHighlight: "rgba(235, 244, 255, 0.4)", rimShadow: "rgba(0, 0, 0, 0.1)",
  ringEdge: "rgba(196, 226, 255, 0.31)", ringEdgeBand: "rgba(4, 6, 10, 0.2)", userLabelInk: "#eef3f8",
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

// Animation state for smooth pulsing without Date.now() jitter
let _animationStartTime = null;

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
  if (!target || target !== state.selected.item || !["tree", "landmark", "cow", "water", "path"].includes(state.selected.type)) return null;
  const now = performance.now();
  if (_selectedIconMotionItem !== target) {
    _selectedIconMotionItem = target;
    _selectedIconMotionStartedAt = now;
  }
  return { elapsed: (now - _selectedIconMotionStartedAt) / 1000 };
}

// A map icon that fails to load (a dropped request, a 5xx, a worker handing back a bad body) is retried
// with backoff and the map redrawn when it arrives, so a transient failure never leaves blank pins for the
// rest of the session. The failed entry stays cached while it waits so each frame does not re-request it.
const MAP_IMAGE_RETRY_DELAYS_MS = [800, 2500, 7000, 20000];
function loadMapImage(src, attempt) {
  const img = new Image();
  img.onload = () => { if (typeof requestDraw === "function") requestDraw(); };
  img.onerror = () => {
    if (attempt >= MAP_IMAGE_RETRY_DELAYS_MS.length) return;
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
// gold edge behind the pin, in the same gold the Nearby row's edge uses (--gold-tint's rgb and --c-reward).
// Static, and well below the first-location highlight's pulsing disc, which still paints over it.
// The two golds come from the shared tokens in css/inspector.css (read once, with these as the fallback), so the
// map cue and the Nearby row's ring cannot drift apart.
let _highValueGold = null;
function highValueGold() {
  if (_highValueGold) return _highValueGold;
  const read = (name, fallback) => {
    try { return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback; } catch { return fallback; }
  };
  const ring = read("--c-reward-rgb", "197, 139, 0");
  _highValueGold = { ring, ringStyle: `rgba(${ring}, 0.7)`, halo: read("--c-reward-halo-rgb", "240, 184, 58") };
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
  ctx.strokeStyle = highValueGold().ringStyle;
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

// Get smooth pulsing value for selected overlay animations (0-1, smooth sine wave)
// Uses elapsed time from animation start rather than Date.now() to avoid jitter
function getSelectedOverlayPulse() {
  if (_animationStartTime === null) _animationStartTime = performance.now();
  const elapsed = performance.now() - _animationStartTime;
  const cyclePosition = (elapsed % SELECTED_OVERLAY_PULSE_PERIOD_MS) / SELECTED_OVERLAY_PULSE_PERIOD_MS;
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
  } finally {
    _frameFade = null;
    _frameViewScope = false;
    _frameViewMemo = null;
  }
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
  // Initialize animation timing on first draw
  if (_animationStartTime === null) _animationStartTime = performance.now();

  // A device-orientation event with a valid beta can arrive before a compass heading is
  // available (or on a browser that exposes pitch without north-referenced heading), so the
  // beta-smoothing loop must not be gated on compassHeading. draw() is also a useful recovery
  // nudge if an orientation frame arrived while the page was resuming.
  if (typeof startCompassSmoothing === "function"
      && typeof tiltBetaInMotion === "function" && tiltBetaInMotion()) {
    startCompassSmoothing();
  }
  if (typeof prepareCanvasForDraw === "function") prepareCanvasForDraw();
  // Before any pin is painted: a marker pause whose transition has gone must not hide the pins.
  if (typeof reconcileMarkerPauses === "function") reconcileMarkerPauses();
  if (_frameFade != null) _frameFade = mapPinFadeOpacity();
  if (typeof syncCanvasMotionResolution === "function") syncCanvasMotionResolution();
  resetMapLabelHitRegions();
  const ctx = els.canvas.getContext("2d");
  ctx.setTransform(state.canvasMotion.scale, 0, 0, state.canvasMotion.scale, 0, 0);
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

  for (const layer of state.layers) drawLayer(ctx, layer);
  drawCowPastures(ctx);
  drawEnvironment(ctx);
  drawRoads(ctx);
  drawPaths(ctx);
  drawTownBorder(ctx);
  drawTownChoiceAreas(ctx);
  drawWalkingRadius(ctx);
  drawSelectedRoute(ctx);
  if (!useOverlayForPins) {
    // Paint the live location beneath the map pins. A nearby pin should own its pointer
    // visually when its geographic point is the same as (or very close to) the user's fix.
    drawUser(ctx, worldToScreen, false, "dot");
    drawMapMarkers(ctx, mapMarkersToPaint(worldToScreen, false), worldToScreen);
    drawSelectionExitMarkers(ctx, worldToScreen);
  }
  drawSelectedRoadOverlay(ctx);
  drawSelectedPathOverlay(ctx);
  drawTiltDistanceFade(ctx, width, height);
  drawOverlay();

  if (filterPinTransitionActive()) requestDraw();
  if (mapPinFadeInProgress()) requestDraw();
  if (selectionOutgoingRevealInProgress()) requestDraw();
  if (selectionDestinationRevealInProgress()) requestDraw();

  if (Math.abs(animatedEmojiScale.target - animatedEmojiScale.value) > 0.001) {
    requestDraw();
  }

  if (state.selected && ["road", "path"].includes(state.selected.type)) {
    clearTimeout(_selectedPulseTimer);
    _selectedPulseTimer = setTimeout(requestDraw, SELECTED_PULSE_REDRAW_INTERVAL_MS);
  }

  if (typeof postDraw === "function") postDraw();
}

function drawOverlay() {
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
  if (useOverlayForPins) {
    // Keep the blue dot behind location pins in heading-up/tilted mode too.
    drawUser(ctx, toScreen, isTilted, "dot");
    drawMapMarkers(ctx, paintedMarkers, toScreen, true);
    drawSelectionExitMarkers(ctx, toScreen, true);
  }
  drawFilterTransitionPins(ctx, toScreen);
  // The label is placed after the pins so it remains readable; its collision check uses the
  // marker rectangles recorded by the draw above.
  drawUser(ctx, toScreen, isTilted, "label");
  drawNearbyAnchorMarker(ctx, toScreen);
  drawMovedReports(ctx, toScreen);
  drawSelectedOverlay(ctx, toScreen);
  drawWalkStarts(ctx, toScreen);
  drawWalkRoute(ctx, toScreen);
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
let _movedFont = "";
function drawMovedReports(ctx, toScreen) {
  if (typeof communityMovedReports !== "function") return;
  // The cheap answers first: an empty list (almost always) and the Community screen end the pass before anything is
  // read; the gate is a memo kept with the high-value answers, never a storage read in the draw path.
  const list = communityMovedReports();
  if (!list.length || communityScreenOpen() || !communityEnabledMemo()) return;
  if (!toScreen) toScreen = worldToScreen;
  const dpr = pixelRatio();
  if (_movedDashDpr !== dpr) {
    _movedDash = [5 * dpr, 4 * dpr];
    _movedFont = `700 ${Math.round(11 * dpr)}px system-ui, -apple-system, "Segoe UI", sans-serif`;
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
      ctx.strokeStyle = highValueGold().ringStyle;
      ctx.stroke();
    }
    drawCommunityDisc(ctx, "moved", b.x, b.y, 10.5 * dpr, true);
    // Words beside the disc once the map is zoomed in enough for the dashed line to be clearly longer than the disc
    // (so the label never crowds a distant overview).
    if (Math.hypot(a.x - b.x, a.y - b.y) >= 34 * dpr) {
      ctx.font = _movedFont;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.lineJoin = "round";
      ctx.lineWidth = 3 * dpr;
      ctx.strokeStyle = MP.movedLabelHalo;
      ctx.strokeText(MOVED_MAP_LABEL, b.x + 15 * dpr, b.y);
      ctx.fillStyle = MP.movedLabelInk;
      ctx.fillText(MOVED_MAP_LABEL, b.x + 15 * dpr, b.y);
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
// The open walk's route and numbered stops (js/app.js openWalk): a blue line with a white edge, then a gold disc per stop, a tick
// once reached, the stop being looked at drawn larger. The world points are worked out once per walk.
const _walkWorldPoints = new WeakMap();
function walkWorldPoints(walk) {
  let cached = _walkWorldPoints.get(walk);
  if (!cached) {
    cached = {
      route: walkRoutePoints(walk).map(([lon, lat]) => projectLonLat(lon, lat)),
      stops: walk.stops.map((stop) => projectLonLat(stop.lon, stop.lat)),
    };
    _walkWorldPoints.set(walk, cached);
  }
  return cached;
}

// The Walks filter on the map: one start pin per walk (the walks of the town on screen, else every walk), drawn only while
// the Walks chip is on and no walk is open. A tap on one opens that walk (walkStartAtScreenPoint, js/inspector.js).
const WALK_START_PIN_RADIUS = 13;
function walkStartPins() {
  if (typeof loadedWalks !== "function" || typeof walksListActive !== "function" || !walksListActive()) return [];
  if (state.selected && state.selected.type === "walk") return [];
  const walks = loadedWalks();
  if (!walks) return [];
  const frame = typeof townFrameScope === "function" ? townFrameScope() : null;
  return walks
    .filter((walk) => state.walksMoreOpen || !isStartOnlyWalk(walk))
    .filter((walk) => !frame || walk.town === frame.town.slug || (walk.towns || []).includes(frame.town.slug))
    .map((walk) => ({ walk, world: projectLonLat(walk.start.lon, walk.start.lat) }));
}

function drawWalkStarts(ctx, toScreen) {
  const pins = walkStartPins();
  if (!pins.length) return;
  const dpr = pixelRatio();
  ctx.save();
  for (const { world } of pins) {
    const point = toScreen(world);
    if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) continue;
    const radius = WALK_START_PIN_RADIUS * dpr;
    ctx.beginPath();
    ctx.arc(point.x, point.y, radius + 2.5 * dpr, 0, Math.PI * 2);
    ctx.fillStyle = "#fff";
    ctx.fill();
    ctx.beginPath();
    ctx.arc(point.x, point.y, radius, 0, Math.PI * 2);
    ctx.fillStyle = "#1f5f8b";
    ctx.fill();
    // A play triangle: where the walk starts.
    ctx.beginPath();
    ctx.moveTo(point.x - 3.5 * dpr, point.y - 6 * dpr);
    ctx.lineTo(point.x + 6.5 * dpr, point.y);
    ctx.lineTo(point.x - 3.5 * dpr, point.y + 6 * dpr);
    ctx.closePath();
    ctx.fillStyle = "#fff";
    ctx.fill();
  }
  ctx.restore();
}

// The walk whose start pin is under a tap (canvas pixels), or null.
function walkStartAtScreenPoint(screen) {
  const reach = (WALK_START_PIN_RADIUS + 8) * pixelRatio();
  let best = null;
  for (const { walk, world } of walkStartPins()) {
    const point = worldToScreen(world);
    const distance = Math.hypot(point.x - screen.x, point.y - screen.y);
    if (distance <= reach && (!best || distance < best.distance)) best = { walk, distance };
  }
  return best ? best.walk : null;
}

function drawWalkRoute(ctx, toScreen) {
  const screen = state.selected && state.selected.type === "walk" ? state.selected : null;
  const walk = screen && typeof loadedWalkById === "function" ? loadedWalkById(screen.walkId) : null;
  if (!walk) return;
  const dpr = pixelRatio();
  const { route, stops } = walkWorldPoints(walk);
  const reached = progressFor(walk.id, walk.stops.length).reached;
  ctx.save();
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  const line = () => {
    ctx.beginPath();
    route.forEach((world, index) => {
      const point = toScreen(world);
      if (index) ctx.lineTo(point.x, point.y); else ctx.moveTo(point.x, point.y);
    });
  };
  line();
  ctx.strokeStyle = MP.walkLineCasing;
  ctx.lineWidth = 8 * dpr;
  ctx.stroke();
  line();
  ctx.strokeStyle = MP.walkLine;
  ctx.lineWidth = 5 * dpr;
  ctx.stroke();
  // A virtual marker per checkpoint: a pin whose tip sits on the stop, gold with its number while to do, green with a tick once
  // reached, the one being looked at drawn larger. Drawn last so the route never covers one.
  stops.forEach((world, index) => {
    const point = toScreen(world);
    if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return;
    const done = reached.includes(index);
    const radius = (index === screen.stopIndex ? 14 : 11) * dpr;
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
    ctx.font = `800 ${(index === screen.stopIndex ? 14 : 12) * dpr}px system-ui, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = MP.walkStopInk;
    ctx.fillText(done ? "✓" : String(index + 1), point.x, cy + 0.5 * dpr);
  });
  ctx.restore();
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
function drawTownChoiceAreas(ctx) {
  if (!state.townChoosing) return;
  const towns = loadedTowns();
  if (!towns) return;
  const dpr = pixelRatio();
  ctx.save();
  ctx.lineJoin = "round";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = `800 ${13 * dpr}px system-ui, sans-serif`;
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
    ctx.fillStyle = "rgba(226, 188, 84, 0.18)";
    ctx.fill();
    ctx.setLineDash(town.borderQuality === "approximate" ? [8 * dpr, 6 * dpr] : []);
    ctx.strokeStyle = MP.townBorderCasing;
    ctx.lineWidth = 6 * dpr;
    ctx.stroke();
    ctx.strokeStyle = MP.townBorder;
    ctx.lineWidth = (town.slug === state.townSlug ? 4 : 2.5) * dpr;
    ctx.stroke();
    ctx.setLineDash([]);
    const centre = worldToScreen(projectLonLat(town.centre.lon, town.centre.lat));
    // The town's sign-post icon sits beside its name; the name has a theme-aware ink and halo so it reads on light and dark maps.
    const iconSrc = town.signpost && typeof iconPath === "function" ? iconPath(town.signpost) : null;
    const image = iconSrc ? getMapImage(iconSrc) : null;
    const hasIcon = Boolean(image && image.complete && image.naturalWidth);
    const iconSize = 30 * dpr;
    const gap = 4 * dpr;
    const textWidth = ctx.measureText(town.name).width;
    const total = textWidth + (hasIcon ? iconSize + gap : 0);
    const left = centre.x - total / 2;
    if (hasIcon) ctx.drawImage(image, left, centre.y - iconSize / 2, iconSize, iconSize);
    ctx.textAlign = "left";
    const textX = left + (hasIcon ? iconSize + gap : 0);
    ctx.lineWidth = 5 * dpr;
    ctx.strokeStyle = MP.townLabelHalo;
    ctx.strokeText(town.name, textX, centre.y);
    ctx.fillStyle = MP.townLabelInk;
    ctx.fillText(town.name, textX, centre.y);
    ctx.textAlign = "center";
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
  const visible = [];
  for (let i = 0; i < items.length; i += 1) {
    const o = i * 4;
    if (boxes[o + 1] < view.minX || boxes[o] > view.maxX || boxes[o + 3] < view.minY || boxes[o + 2] > view.maxY) continue;
    visible.push(items[i]);
  }
  return visible;
}

function traceAllPath(ctx, worldPoints) {
  let any = false;
  for (let i = 0; i < worldPoints.length; i += 1) {
    const worldPoint = worldPoints[i];
    const screenPoint = worldToScreen(worldPoint);
    if (i === 0) ctx.moveTo(screenPoint.x, screenPoint.y);
    else ctx.lineTo(screenPoint.x, screenPoint.y);
    any = true;
  }
  return any;
}

function drawPaths(ctx) {
  if (!state.paths.length) return;

  const dpr = pixelRatio();
  const zoomLevel = Math.max(0, Math.log2(state.viewport.scale / state.fitScale));
  const isCoarsePointer = coarsePointerActive();
  const baseWidth = clamp(1.35 + zoomLevel * 0.18, 1.35, isCoarsePointer ? 2.5 : 2.2) * dpr;
  const namedLabels = [];
  const w = state.canvasLogicalWidth, h = state.canvasLogicalHeight;
  const raw = viewWorldCorners(w, h);
  const minWorldX = raw.minX, maxWorldX = raw.maxX, minWorldY = raw.minY, maxWorldY = raw.maxY;
  const margin = (maxWorldX - minWorldX) * 0.05;

  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  const view = { minX: minWorldX - margin, maxX: maxWorldX + margin, minY: minWorldY - margin, maxY: maxWorldY + margin };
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
      if (!traceAllPath(ctx, segment)) continue;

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

  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  const view = { minX: minWorldX - margin, maxX: maxWorldX + margin, minY: minWorldY - margin, maxY: maxWorldY + margin };
  for (const road of itemsOverlappingView(state.roads, view)) {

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
      if (!traceAllPath(ctx, segment)) continue;

      ctx.strokeStyle = MP.roadCasing;
      ctx.lineWidth = roadWidth + (1.5 * dpr);
      ctx.stroke();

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

  for (const feature of environmentFeaturesInView(state.environmentFeatures, view)) {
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
  if (state.buildingFeatures.length) {
    const BUILDINGS_FADE_MS = 1200;
    const fadeAlpha = state.buildingsRevealStartTime
      ? Math.min(1, (performance.now() - state.buildingsRevealStartTime) / BUILDINGS_FADE_MS)
      : 1;

    ctx.save();
    ctx.globalAlpha = fadeAlpha;
    // Whole-footprint bbox rather than the first vertex alone: never culls a building that
    // pokes into view, and reads a cached bbox instead of re-projecting ~20k vertices a frame.
    for (const feature of environmentFeaturesInView(state.buildingFeatures, view)) {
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
  const visible = [];
  for (let i = 0; i < features.length; i += 1) {
    const o = i * 4;
    if (boxes[o + 1] < view.minX || boxes[o] > view.maxX || boxes[o + 3] < view.minY || boxes[o + 2] > view.maxY) continue;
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
  return typeof communityScreenOpen === "function" && communityScreenOpen();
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

// With the radius pill set to All (state.showAllOutsideRadius) no radius is applied, so the ring and its wash fade
// out; switching the radius back on fades them in. Driven from the state on each draw, with its own fade so it
// composes with the free-pan fade above instead of fighting it.
const _ringAllFade = { from: 1, to: 1, startedAt: 0, duration: 0 };

function walkingRingRadiusOpacity(now = performance.now()) {
  const target = walkingRadiusOff() || townFrameScope() ? 0 : 1;
  const fade = _ringAllFade;
  const t = fade.duration ? clamp((now - fade.startedAt) / fade.duration, 0, 1) : 1;
  const current = fade.from + (fade.to - fade.from) * t;
  if (fade.to !== target) {
    const duration = RING_FADE_MS * Math.abs(target - current);
    const reduced = typeof prefersReducedMotion === "function" && prefersReducedMotion();
    Object.assign(fade, reduced || !(duration > 0)
      ? { from: target, to: target, startedAt: now, duration: 0 }
      : { from: current, to: target, startedAt: now, duration });
    return fade.duration ? current : target;
  }
  return current;
}

function walkingRingRadiusFadeInProgress(now = performance.now()) {
  return _ringAllFade.duration > 0 && now - _ringAllFade.startedAt < _ringAllFade.duration;
}

function drawWalkingRadius(ctx) {
  // The Community screen has no walking-radius ring. The fade state is left alone, so the ring
  // is back, at the opacity it had, on the next screen.
  if (walkingRingHiddenOnScreen()) return;
  const opacity = walkingRingOpacity() * walkingRingRadiusOpacity();
  if (walkingRingFadeInProgress() || walkingRingRadiusFadeInProgress()) requestDraw();
  if (!(opacity > 0.004)) return;
  const geometry = walkingRadiusScreenGeometry();
  if (!geometry) return;
  const { center, radiusPx, tilted, dpr } = geometry;

  const alpha = ctx.globalAlpha;
  ctx.globalAlpha = alpha * Math.min(1, opacity);
  drawWalkingRadiusDimming(ctx, center, radiusPx, tilted, nearbyUserCone(center, radiusPx, tilted));
  drawWalkingRadiusRimHighlight(ctx, center, radiusPx, tilted, dpr);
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

// True when the straight walk from world point `a` to world point `b` would pass through a building.
// Used for the short connector between where someone stands (or a pin sits) and the nearest path:
// a connector through a house is not a walk anyone can take. A building that holds one of the ends
// is never held against the connector: a plaque pin sits on (or in) its own house and has to leave it
// somewhere. Buildings that have not loaded yet block nothing.
function routeConnectorBlocked(a, b) {
  const buildings = state.buildingFeatures;
  if (!buildings || !buildings.length) return false;
  const view = {
    minX: Math.min(a.x, b.x), maxX: Math.max(a.x, b.x),
    minY: Math.min(a.y, b.y), maxY: Math.max(a.y, b.y),
  };
  const inner = {
    a: { x: a.x + (b.x - a.x) * 1e-3, y: a.y + (b.y - a.y) * 1e-3 },
    b: { x: b.x + (a.x - b.x) * 1e-3, y: b.y + (a.y - b.y) * 1e-3 },
  };
  for (const feature of environmentFeaturesInView(buildings, view)) {
    const geometry = projectedEnvironmentGeometry(feature.geometry || {});
    for (const polygon of geometry.polygons) {
      const ring = polygon[0];
      if (!ring || ring.length < 6) continue;
      if (routePointInRing(ring, a) || routePointInRing(ring, b)) continue;
      // Both ends are pulled in a hair so a pin lying exactly on a wall, walking away from it, does not
      // read as touching that wall.
      if (routeSegmentCrossesRing(ring, inner.a, inner.b)) return true;
    }
  }
  return false;
}

function routePointInRing(ring, p) {
  let inside = false;
  const n = ring.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i, i += 1) {
    const xi = ring[i * 2], yi = ring[i * 2 + 1], xj = ring[j * 2], yj = ring[j * 2 + 1];
    if ((yi > p.y) !== (yj > p.y) && p.x < ((xj - xi) * (p.y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function routeSegmentCrossesRing(ring, a, b) {
  const n = ring.length / 2;
  const orient = (px, py, qx, qy, rx, ry) => (qx - px) * (ry - py) - (qy - py) * (rx - px);
  for (let i = 0, j = n - 1; i < n; j = i, i += 1) {
    const cx = ring[j * 2], cy = ring[j * 2 + 1], dx = ring[i * 2], dy = ring[i * 2 + 1];
    const o1 = orient(a.x, a.y, b.x, b.y, cx, cy);
    const o2 = orient(a.x, a.y, b.x, b.y, dx, dy);
    const o3 = orient(cx, cy, dx, dy, a.x, a.y);
    const o4 = orient(cx, cy, dx, dy, b.x, b.y);
    if (((o1 > 0) !== (o2 > 0)) && ((o3 > 0) !== (o4 > 0))) {
      return true;
    }
  }
  return false;
}

// Returns the world-space points to draw for the "walk to the selected target" line: the actual
// road/path route when the routing graph is ready and a route can be found, or a plain 2-point
// straight line otherwise (graph still building, or findRoutePoints couldn't find a sensible
// route -- see js/routing.js). Result is memoized on state.selectedRouteCache, keyed by the
// target's own object identity (stable across frames -- see the `state.selected = {..., item}`
// assignments in js/inspector.js) and invalidated after SELECTED_ROUTE_RECOMPUTE_MIN_METRES of
// user movement, so Dijkstra runs only when the destination or the user's position actually
// changes meaningfully, never once per animation frame.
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
  const isSameTarget = cache && cache.target === target;
  const buildingsChanged = isSameTarget && cache.buildingsLoaded === false && Boolean(state.buildingsLoaded);
  const movedMetres = isSameTarget && !buildingsChanged
    ? distanceMetres(cache.fromLatitude, cache.fromLongitude, state.userLocation.latitude, state.userLocation.longitude)
    : Infinity;
  // Only the *tail* of the route is memoized -- the junctions between here and the
  // destination. The head is always the live user position, re-read on every call, so the
  // line runs from where the walker is standing now rather than from wherever they were when
  // Dijkstra last ran. Caching the whole point list (as this used to) left the route starting
  // at the spot the journey began and trailing further behind the user with every step, which
  // is what "the route does not update as I walk" was.
  if (isSameTarget && movedMetres < SELECTED_ROUTE_RECOMPUTE_MIN_METRES) return [from, ...cache.tail];

  const routed = findRoutePoints(state.routingGraph, from, to, {
    toLatLon: unprojectPoint,
    distanceMetresFn: distanceMetres,
    connectorBlocked: routeConnectorBlocked,
  });
  // routed already starts at `from`; drop it so the head stays live between recomputes.
  const tail = routed ? routed.slice(1) : [to];
  state.selectedRouteCache = {
    target,
    fromLatitude: state.userLocation.latitude,
    fromLongitude: state.userLocation.longitude,
    tail,
    routed: Boolean(routed),
    buildingsLoaded: Boolean(state.buildingsLoaded),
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

// The straight line is a fallback, not a placeholder. While the routing graph is still
// building there is no way to tell yet whether a real walking route exists, so nothing is
// drawn -- a crow-flies line that flicks over to a winding route a second later reads as the
// app changing its mind, and points the walker the wrong way in the meantime. Once the graph
// is ready the fallback is meaningful ("we looked, there is no route") and does get drawn.
function drawSelectedRoute(ctx) {
  const target = selectedCompassTarget();
  // No shared location means no route: the stand-in origin is not where the reader is.
  if (!canGuideToPlaces() || !target) return;
  if (!state.routingGraphReady) return;
  // No walkable route: say so (the walk chip does) rather than draw a line across houses and gardens.
  if (selectedRouteIsFallback(target)) return;

  const dpr = pixelRatio();
  const points = selectedRoutePoints(target).map(worldToScreen);
  const routeLineWidth = 3 * dpr;
  const haloLineWidth = routeLineWidth + 3 * dpr;

  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.beginPath();
  ctx.moveTo(points[0].x, points[0].y);
  for (let i = 1; i < points.length; i += 1) ctx.lineTo(points[i].x, points[i].y);
  ctx.setLineDash([10 * dpr, 8 * dpr]);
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
const MARKER_TYPES = ["tree", "landmark", "cow", "path", "water"];
// The Community screen's own marks (js/community.js communityMapMarks) are one more category of this
// pass. They are kept out of MARKER_TYPES on purpose: that list is the categories a place can be selected
// as (pinsHiddenBySelection, findHit), and the Community screen selects none of them.
const COMMUNITY_MARKER_TYPE = "community";
const MARKER_LOOKUP_TYPES = [...MARKER_TYPES, COMMUNITY_MARKER_TYPE];
// Breathing room added around every marker's collision box.
const MARKER_COLLISION_GAP_CSS_PX = 4;
// Keep a lone pin's collision target comfortably tappable after its artwork shrinks with zoom.
const MARKER_MIN_COLLISION_SIZE_CSS_PX = 44;
// Past this many items in a seed's 3x3 cell block, occupancy replaces the exact overlap count.
const MARKER_DENSITY_EXACT_LIMIT = 32;

// Grouping remembers the last build (see buildMapMarkers) so a pinch or wheel zoom does not make
// items hop between neighbouring groups or a group split and re-merge frame to frame. An item
// stays with the seed it had last time until it leaves this larger "split" box (this multiple of
// the normal collision box on each axis).
const MARKER_SPLIT_BOX_FACTOR = 1.25;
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
  return "main";
}

// The markers of what the map shows now: the one pass draw(), drawOverlay() and findClusterHit share.
//
// A pure pan moves every marker by the same offset and never regroups them (see buildMapMarkers), so
// on the flat main-canvas projection the last build is reused and only translated while everything
// except the viewport's tx/ty is unchanged: scale, canvas size, pixel ratio, the pin scale, the
// lookup (identity), the memory context and the memory epoch. The rotated (heading-up) and tilted
// projections move markers non-uniformly, so they always rebuild.
//
// While marker grouping is paused (a zoom gesture, or a scale-changing camera tween or browse-origin
// slide: markerGroupingPaused, js/nav.js) nothing is built at all: no in-radius scan, no grouping,
// and nothing to tap. mapMarkersToPaint draws the frozen set for the short fade-out instead.
let _panMarkerCache = null;
let _lastMarkerBuild = null;
// The frozen set's reusable re-projection while a zoom gesture fades the pins out.
let _frozenPaintView = null;

// A copy of a marker array whose screenPt objects belong to the copy, so it can be rewritten in
// place every frame without touching the build it came from.
function cloneMarkersForReuse(markers) {
  return markers.map((marker) => ({ ...marker, screenPt: { x: 0, y: 0 } }));
}

function buildActiveMapMarkers(toScreen, tilted = false) {
  if (markerGroupingPaused()) return [];
  const lookup = activeIconLookup();
  const memoryKey = markerMemoryKey();
  const view = state.viewport;
  const translatable = toScreen === worldToScreen && !tilted && !tiltActive() && !flatProjectionFrame().rotating;
  if (!translatable) {
    _panMarkerCache = null;
    return (_lastMarkerBuild = buildMapMarkers(lookup, toScreen, memoryKey, tilted));
  }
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

// --- Zoom-gesture and transition pin fade ---------------------------------------------------------------------
//
// While a zoom gesture is live (zoomGestureLive, js/nav.js) item pins and clusters are neither
// calculated nor drawn. They leave together in one quick fade over the frozen set (re-projected
// each frame so they stay on their ground), and the freshly calculated set arrives together in one
// ease-out reveal once the gesture ends. A gesture that starts mid-reveal fades out from the
// current opacity, and one that ends mid-fade reveals from it, so opacity never jumps.
// Below one 8-bit alpha step a pin cannot be seen: it is not painted at all.
const PIN_ALPHA_VISIBLE_MIN = 1 / 255;
const ZOOM_PIN_FADE_OUT_MS = 120;
const ZOOM_PIN_REVEAL_MS = 220;
const _mapPinFade = { value: 1, from: 1, to: 1, startedAt: 0, duration: 0 };

function mapPinFadeOpacity(now = performance.now()) {
  const fade = _mapPinFade;
  if (!fade.duration) return fade.to;
  const t = clamp((now - fade.startedAt) / fade.duration, 0, 1);
  const eased = fade.to > fade.from ? easeOutCubic(t) : t;
  return fade.from + (fade.to - fade.from) * eased;
}

// Where the shared pin opacity is heading: below 1 while the pins are hidden or leaving.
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

function hideMapPinsForZoom() {
  fadeMapPinsTo(0, ZOOM_PIN_FADE_OUT_MS);
}

function revealMapPinsAfterZoom() {
  // Merges and splits caused by the zoom itself are not worth animating on top of the reveal.
  settleClusterJoinAnimations();
  fadeMapPinsTo(1, ZOOM_PIN_REVEAL_MS);
}

// The markers draw()/drawOverlay() paint: normally the current build; while grouping is paused, the
// frozen last build re-projected through the live camera while it fades out, then nothing.
function mapMarkersToPaint(toScreen, tilted) {
  if (!markerGroupingPaused()) return buildActiveMapMarkers(toScreen, tilted);
  if (!_lastMarkerBuild || framePinFade() < PIN_ALPHA_VISIBLE_MIN) return [];
  if (!_frozenPaintView || _frozenPaintView.source !== _lastMarkerBuild) {
    _frozenPaintView = { source: _lastMarkerBuild, markers: cloneMarkersForReuse(_lastMarkerBuild) };
  }
  const painted = _frozenPaintView.markers;
  for (let i = 0; i < painted.length; i += 1) {
    const point = toScreen(painted[i].worldPt);
    painted[i].screenPt.x = point.x;
    painted[i].screenPt.y = point.y;
  }
  return painted;
}

// True when a tap lands on a marker that is still visibly painted while a programmatic transition
// fades the old set out. Nothing is tappable then (the set is about to be replaced), but the tap
// must not be read as open ground either: handleMapClick swallows it, so an impatient double-tap on
// a badge cannot move the Nearby anchor out from under the move already in flight. Once the fade
// has finished nothing is painted, and a tap on that ground is an ordinary open-ground tap.
function tapLandsOnFrozenPaintedMarker(screen) {
  if (!programmaticMarkerPauseActive() || !_frozenPaintView) return false;
  if (_frozenPaintView.source !== _lastMarkerBuild || mapPinFadeOpacity() < PIN_ALPHA_VISIBLE_MIN) return false;
  const dpr = pixelRatio();
  const box = markerCollisionBox(dpr, 1);
  for (const marker of _frozenPaintView.markers) {
    const { x, y } = marker.screenPt;
    if (screen.x >= x - box.left && screen.x <= x + box.right && screen.y >= y - box.top && screen.y <= y) return true;
  }
  return false;
}

// The rectangle a compact cluster face covers with its tail and its count chip, relative to the
// anchor point. A lone pin uses this same conservative shape at its drawn scale, with a minimum
// touch-sized box; a group always passes scale 1 because its face stays fixed across map zoom.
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
  const tiltScale = tilted && typeof tiltPinScale === "function" ? tiltPinScale(item.point) : 1;
  return mapEmojiScale() * tiltScale;
}

function mapMarkerPinHitRadius(dpr, scale) {
  const iconSize = MAP_PNG_ICON_SIZE * dpr * scale * MAP_ICON_SCALE_UNSELECTED;
  return Math.max(iconSize * 0.32 * 1.3, 22 * dpr);
}

function markerLoneScale(item, tilted = false) {
  return mapMarkerPinScale(item, tilted);
}

function markerCollisionBoxesOverlap(a, b, aBox = a.collisionBox, bBox = b.collisionBox) {
  const aLeft = aBox ? aBox.left : a.collisionLeft;
  const aRight = aBox ? aBox.right : a.collisionRight;
  const aTop = aBox ? aBox.top : a.collisionTop;
  const bLeft = bBox ? bBox.left : b.collisionLeft;
  const bRight = bBox ? bBox.right : b.collisionRight;
  const bTop = bBox ? bBox.top : b.collisionTop;
  return a.sp.x - aLeft < b.sp.x + bRight
    && b.sp.x - bLeft < a.sp.x + aRight
    && a.sp.y - aTop < b.sp.y
    && b.sp.y - bTop < a.sp.y;
}

// Seed-anchored, single pass, deliberately not transitive (chaining A-near-B-near-C walked across
// whole dense views and merged the lot into one badge):
//  - seeds that were seeds on the previous build and are still present go first, in their previous
//    order; the other candidates follow densest first (most other items inside their own box),
//    ties broken by category then original order;
//  - a seed claims every still-unclaimed item, of any category, whose box overlaps its own, and
//    also keeps any item that was its member last time while it is inside the 1.25x split box
//    (so a kept member can sit up to that far from its seed);
//  - the marker is anchored at the seed item's own point, not at an average.
// An item that no earlier seed claimed is outside every earlier seed's box by construction, so no
// two markers can overlap (a remembered seed inside an earlier seed's box is simply absorbed).
// Building twice on the same input gives the same markers, and a pure pan never regroups.
// Grid-bounded: this runs every animation frame.
//
// Returns [{ items, itemsByType, itemType, screenPt, worldPt }]. `itemType` is the one category of
// the group, or "_mega" when the group mixes categories. A group that claimed nothing is an
// ordinary single-item pin.
function buildMapMarkers(lookup, toScreen, memoryKey = "main", tilted = false) {
  return groupMapMarkers(lookup, toScreen, memoryKey, tilted);
}

// The grouping pass itself. clusterSplitScale probes it directly so a tap's what-if builds are not
// confused with the live map regrouping (which the camera flight must not do).
function groupMapMarkers(lookup, toScreen, memoryKey = "main", tilted = false) {
  let memory = _markerMemory.get(memoryKey);
  const dpr = pixelRatio();
  const groupBox = markerCollisionBox(dpr);
  const groupBoxW = groupBox.width, groupBoxH = groupBox.height;
  const splitW = groupBoxW * MARKER_SPLIT_BOX_FACTOR, splitH = groupBoxH * MARKER_SPLIT_BOX_FACTOR;
  const cell = Math.max(groupBoxW, groupBoxH);
  const nodes = [];
  const nodeOfItem = new Map();
  for (const type of MARKER_LOOKUP_TYPES) {
    const set = lookup && lookup[type];
    if (!set) continue;
    for (const item of set) {
      if (!item.point) continue;
      const sp = toScreen(item.point);
      if (!Number.isFinite(sp.x) || !Number.isFinite(sp.y)) continue;
      const loneScale = markerLoneScale(item, tilted);
      const node = { item, type, sp, order: nodes.length, density: 0,
        collisionLeft: markerCollisionLeft(dpr, loneScale),
        collisionRight: markerCollisionRight(dpr, loneScale),
        collisionTop: markerCollisionTop(dpr, loneScale),
        claimed: false, isSeed: false, cx: Math.floor(sp.x / cell), cy: Math.floor(sp.y / cell) };
      nodes.push(node);
      nodeOfItem.set(item, node);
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
  // Numeric cell keys (a collision between two far-apart cells only adds candidates the exact
  // box test below rejects). A cell edge equal to the box's longer side guarantees an overlapping
  // item is never more than one cell away on either axis, so a 3x3 block never misses one.
  const cellKey = (cx, cy) => cx * 4194304 + cy;
  const grid = new Map();
  for (const node of nodes) {
    const key = cellKey(node.cx, node.cy);
    const bucket = grid.get(key);
    if (bucket) bucket.push(node);
    else grid.set(key, [node]);
  }
  // Seed priority is the number of other items inside the item's own box. In a crowded block
  // that exact count would be quadratic, so past DENSITY_EXACT_LIMIT the block's occupancy stands
  // in for it (always ranked above any exact count), keeping this linear in the item count.
  for (const node of nodes) {
    let occupancy = 0;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const bucket = grid.get(cellKey(node.cx + dx, node.cy + dy));
        if (bucket) occupancy += bucket.length;
      }
    }
    if (occupancy > MARKER_DENSITY_EXACT_LIMIT) {
      node.density = occupancy;
      continue;
    }
    let count = 0;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const bucket = grid.get(cellKey(node.cx + dx, node.cy + dy));
        if (!bucket) continue;
        for (const other of bucket) {
          if (other !== node && markerCollisionBoxesOverlap(node, other)) count++;
        }
      }
    }
    node.density = count;
  }
  // Group-sized seeds must claim before lone remembered seeds. A lone seed can be earlier in
  // memory than a seed that has just become a group (for example, when a distant item moves next
  // to the latter without changing the item count). If the lone seed claims itself first, the
  // later group's fixed face can overlap it even though the group box would have claimed it.
  // Keep the previous order within remembered groups, then use densest-first for new groups; the
  // same ordering is applied to lone seeds after all group-sized exclusions have been reserved.
  const rememberedGroups = [];
  const rememberedLone = [];
  if (memory) {
    for (const prevItem of memory.keys()) {
      const node = nodeOfItem.get(prevItem);
      if (node && !node.isSeed) {
        node.isSeed = true;
        const held = memory.get(prevItem);
        (node.density > 0 || (held && held.length > 1) ? rememberedGroups : rememberedLone).push(node);
      }
    }
  }
  const fresh = nodes.filter(node => !node.isSeed).sort((a, b) => b.density - a.density || a.order - b.order);
  const freshGroups = fresh.filter(node => node.density > 0);
  const freshLone = fresh.filter(node => node.density === 0);
  const seeds = [...rememberedGroups, ...freshGroups, ...rememberedLone, ...freshLone];
  const markers = [];
  const nextMemory = new Map();
  for (const seed of seeds) {
    if (seed.claimed) continue;
    seed.claimed = true;
    const members = [seed];
    const held = memory && memory.get(seed.item);
    const isGroup = seed.density > 0 || (held && held.length > 1);
    // New members must stand inside the group face footprint; members this seed held last time
    // are kept up to the split box (looked up directly, not through the grid).
    if (isGroup) {
      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          const bucket = grid.get(cellKey(seed.cx + dx, seed.cy + dy));
          if (!bucket) continue;
          for (const other of bucket) {
            // Membership is by location: a neighbour joins only when its own point lies inside
            // this group's face footprint. A neighbour whose box merely overlaps the face stays
            // its own pin and may draw over the face.
            if (other.claimed) continue;
            const offX = other.sp.x - seed.sp.x, offY = other.sp.y - seed.sp.y;
            if (offX < -groupBox.left || offX > groupBox.right || offY < -groupBox.top || offY > groupBox.top) continue;
            other.claimed = true;
            members.push(other);
          }
        }
      }
    }
    if (held) {
      for (const heldItem of held) {
        const other = nodeOfItem.get(heldItem);
        if (!other || other.claimed || Math.abs(other.sp.x - seed.sp.x) >= splitW || Math.abs(other.sp.y - seed.sp.y) >= splitH) continue;
        other.claimed = true;
        members.push(other);
      }
    }
    if (members.length > 1) members.sort((a, b) => a.order - b.order);
    const itemsByType = {};
    const items = new Array(members.length);
    for (let i = 0; i < members.length; i++) {
      const member = members[i];
      items[i] = member.item;
      (itemsByType[member.type] || (itemsByType[member.type] = [])).push(member.item);
    }
    nextMemory.set(seed.item, items);
    const types = Object.keys(itemsByType);
    markers.push({
      items,
      itemsByType,
      itemType: types.length > 1 ? "_mega" : types[0],
      screenPt: seed.sp,
      worldPt: seed.item.point,
    });
  }
  _markerMemory.set(memoryKey, { seeds: nextMemory });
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
// `probeAt(scale, run)` swaps in another projection for the what-if builds: it calls
// run(toScreen, tilted) with the group projected at `scale` the way the live map would draw it (the
// Community tap passes the tilted camera, which the flat default does not match).
function clusterSplitScale(group, minScale, maxScale, probeAt = null) {
  const byType = clusterItemsByType(group);
  const count = Object.values(byType).reduce((sum, list) => sum + list.length, 0);
  if (count < 2 || !(minScale > 0) || !(maxScale >= minScale)) return null;
  const stillOneMarker = (scale) => {
    const key = "cluster-split-probe";
    _markerMemory.delete(key);
    const build = (toScreen, tilted) => groupMapMarkers(byType, toScreen, key, tilted);
    const markers = probeAt ? probeAt(scale, build) : build((p) => ({ x: p.x * scale, y: p.y * scale }), false);
    _markerMemory.delete(key);
    return markers.length === 1;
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

// The dark green of a group's count chip; group footprints reuse it at low opacity.
const MARKER_COUNT_CHIP_COLOR = "#233d30";
// How far a footprint extends beyond its members' hull (ground plane, CSS px), with rounded corners.
const FOOTPRINT_PADDING_CSS_PX = 6;
const FOOTPRINT_FILL_ALPHA = 0.11;
const FOOTPRINT_STROKE_ALPHA = 0.28;
const FOOTPRINT_STROKE_CSS_PX = 1;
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
function markerFootprints(markers, toFlat, project = p => p, only = null, tilted = false) {
  const dpr = pixelRatio();
  const padding = FOOTPRINT_PADDING_CSS_PX * dpr;
  // Heading-up without a real tilt projects nothing, so its heads still sit over their points.
  const headOf = tilted && tiltActive() ? null : item => pinHeadExtent(dpr, mapMarkerPinScale(item, tilted));
  const result = [];
  for (const marker of markers) {
    if (marker.items.length < 2) continue;
    if (only && !only.has(marker)) continue;
    const points = groupFootprintPoints(marker.items, toFlat, project, padding, headOf);
    if (points) result.push({ marker, points });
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
const _prevClusterSizeByItem = new Map();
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
  const progress = clamp((now - animation.startedAt) / FILTER_PIN_ANIMATION_MS, 0, 1);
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
  for (const item of cluster.items || []) {
    const animation = filterPinAnimationFor(item, now);
    if (animation) scale = Math.min(scale, animation.scale);
  }
  return scale;
}

function filterPinTransitionActive(now = performance.now()) {
  let active = false;
  for (const [item, animation] of _filterPinAnimations) {
    if (now - animation.startedAt >= FILTER_PIN_ANIMATION_MS) {
      _filterPinAnimations.delete(item);
    } else {
      active = true;
    }
  }
  return active;
}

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
  for (const type of ["tree", "landmark", "cow", "path", "water"]) {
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

// Removed pins are no longer part of the active lookup, so draw them briefly on the overlay
// while they shrink. This keeps the normal clustered renderer authoritative for visible pins,
// and means the outgoing marker never has to be resurrected in the hit-test lookup.
function drawFilterTransitionPins(ctx, toScreen) {
  _drawnTransitionSpecs = [];
  if (!filterPinTransitionActive() || hasRealSelection() || pinsHiddenBySelection(true)) return;
  const dpr = pixelRatio();
  const iconSize = MAP_PNG_ICON_SIZE * dpr * mapEmojiScale() * MAP_ICON_SCALE_UNSELECTED;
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
  _prevClusterSizeByItem.clear();
}

// Returns null when a cluster's items should draw exactly as they always have (a lone pin, or
// a group with no merge in flight). Otherwise returns { shrinking, badgeScale }: shrinking is
// one { item, scale } per item still shrinking away at its own pin position, for the caller to
// draw with that item's own icon at `iconSize * scale` in place of (or alongside) the merged
// pin; badgeScale is how large to draw the merged pin/count-badge -- full size unless every
// member is newly joining (a brand-new cluster forming from scratch), in which case the badge
// grows in with the same motion so it doesn't just pop in at full size the instant the last pin
// arrives.
function clusterJoinAnimationState(cluster, now = performance.now()) {
  const items = cluster.items;
  if (items.length <= 1) {
    const only = items[0];
    if (only) {
      _clusterJoinAnimations.delete(only);
      _prevClusterSizeByItem.set(only, 1);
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
    _prevClusterSizeByItem.set(item, items.length);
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

// The icon a single item draws in its pin, so a group's face shows the *actual* glyph for what is
// inside it. Station items keep their vector transport glyphs.
function markerItemIconSrc(type, item) {
  switch (type) {
    case "tree":
      return clusterTreeIconSrc([item]);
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

function clusterKindsByCategory(marker) {
  const byCategory = [];
  for (const type of MARKER_LOOKUP_TYPES) {
    const items = marker.itemsByType[type];
    if (!items || !items.length) continue;
    const byKey = new Map();
    for (const item of items) {
      const src = markerItemIconSrc(type, item);
      const key = type === "tree" ? `tree:${src}` : type === "landmark" ? `landmark:${landmarkClusterKey(item)}`
        : type === COMMUNITY_MARKER_TYPE ? `community:${item.kind}` : type;
      const entry = byKey.get(key);
      if (entry) entry.count++;
      else byKey.set(key, { key, src, count: 1, itemType: type });
    }
    byCategory.push({ total: items.length, kinds: Array.from(byKey.values()).sort((a, b) => b.count - a.count) });
  }
  byCategory.sort((a, b) => b.total - a.total);
  return byCategory;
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
  const label = count > 99 ? "99+" : String(count);
  const size = MAP_PNG_ICON_SIZE * MAP_ICON_SCALE_UNSELECTED * unit;
  const R = size * 0.32;
  const width = R * 2.4, height = R * 2, bottom = y - R * 0.3;
  const top = bottom - height;
  const countWidth = (label.length > 2 ? 28 : 22) * unit;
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
function drawClusterMarker(ctx, x, y, count, iconSources, dpr, scale = 1, overflowSources = [], highValue = false) {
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
  ctx.beginPath();
  ctx.roundRect(b.countX - b.countWidth / 2, b.countY - b.countHeight / 2, b.countWidth, b.countHeight, 9 * u);
  ctx.fillStyle = MARKER_COUNT_CHIP_COLOR;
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
function clusterHasHighValueTree(marker) {
  if (typeof communityTreeHighValue !== "function") return false;
  const trees = marker.itemsByType && marker.itemsByType.tree;
  if (!trees) return false;
  for (const tree of trees) if (communityTreeHighValue(tree)) return true;
  return false;
}

// What a lone pin draws for one item, at `size`.
function drawItemPin(ctx, type, item, x, y, size) {
  // Only a lone tree pin carries the high-value cue (never a cluster badge or another kind of pin).
  if (type === "tree") {
    let highValue = typeof communityTreeHighValue === "function" && Boolean(communityTreeHighValue(item));
    if (!highValue && typeof communityTreeConfirmed === "function" && communityTreeConfirmed(item)) highValue = "confirmed";
    return drawPngMapIcon(ctx, clusterTreeIconSrc([item]), x, y, size, null, highValue);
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

// A group is as strong as its strongest member, so a group of dimmed pins dims like its neighbours.
function groupOpacity(marker) {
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
const SELECTION_SIBLING_OPACITY = 0.45;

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

// Footprints paint first, beneath every face, at the same opacity their group is drawn at. They are
// not hit targets and take no part in the collision box or clustering.
function drawGroupFootprints(ctx, markers, visible, reveal, tilted, toScreen, options) {
  if (reveal <= 0) return;
  // Only groups that will actually paint get a hull built.
  const alphaOf = new Map();
  const only = new Set();
  for (let i = 0; i < visible.length; i++) {
    const marker = visible[i];
    if (marker.items.length < 2) continue;
    const transitionOpacity = options.markerOpacity ? options.markerOpacity(i, visible.length, marker) : 1;
    const alpha = reveal * transitionOpacity * groupOpacity(marker);
    if (alpha <= 0) continue;
    alphaOf.set(marker, alpha);
    only.add(marker);
  }
  if (only.size === 0) return;
  const { toFlat, project } = footprintProjection(toScreen, tilted);
  const footprints = markerFootprints(markers, toFlat, project, only, tilted);
  if (!footprints.length) return;
  const dpr = pixelRatio();
  ctx.save();
  ctx.fillStyle = MP.footprint;
  ctx.strokeStyle = MP.footprint;
  ctx.lineWidth = FOOTPRINT_STROKE_CSS_PX * dpr;
  ctx.lineJoin = "round";
  for (const { marker, points } of footprints) {
    const alpha = alphaOf.get(marker);
    ctx.beginPath();
    ctx.moveTo(points[0].x, points[0].y);
    for (let i = 1; i < points.length; i++) ctx.lineTo(points[i].x, points[i].y);
    ctx.closePath();
    ctx.globalAlpha = alpha * FOOTPRINT_FILL_ALPHA;
    ctx.fill();
    ctx.globalAlpha = alpha * FOOTPRINT_STROKE_ALPHA;
    ctx.stroke();
  }
  ctx.restore();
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
  const loneSize = MAP_PNG_ICON_SIZE * dpr * mapEmojiScale() * MAP_ICON_SCALE_UNSELECTED;
  const reveal = gestureOpacity;
  const visible = markers.filter(m => isNearCanvas(m.screenPt, m.items.length > 1 ? 84 * dpr : loneSize * 2));
  visible.sort((a, b) => a.screenPt.y - b.screenPt.y);
  ctx.save();
  drawGroupFootprints(ctx, markers, visible, reveal, tilted, toScreen, options);
  for (let markerIndex = 0; markerIndex < visible.length; markerIndex += 1) {
    const marker = visible[markerIndex];
    const transitionOpacity = options.markerOpacity
      ? options.markerOpacity(markerIndex, visible.length, marker)
      : 1;
    if (transitionOpacity <= 0) continue;
    const { screenPt, items, worldPt } = marker;
    const tiltScale = tilted ? tiltPinScale(worldPt) : 1;
    const joinState = clusterJoinAnimationState(marker);
    const joinScale = joinState ? joinState.badgeScale : 1;
    if (items.length > 1) {
      ctx.globalAlpha = reveal * transitionOpacity * groupOpacity(marker);
      const groupScale = Math.max(0.65, tiltScale) * joinScale * filterPinClusterScale(marker);
      _drawnMarkerSpecs.push({ worldPt, count: items.length, scale: groupScale });
      const kinds = clusterKindsByCategory(marker);
      const overflow = clusterOverflowEntries(marker, kinds);
      drawClusterMarker(ctx, screenPt.x, screenPt.y, items.length,
        clusterPreviewEntries(marker, kinds).map(entry => entry.src), dpr, groupScale, overflow.map(entry => entry.src), clusterHasHighValueTree(marker));
    } else {
      const type = marker.itemType;
      const animation = filterPinAnimationFor(items[0]);
      ctx.globalAlpha = reveal * transitionOpacity * lonePinOpacity(type, items[0]) * (animation ? animation.alpha : 1);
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
          scale: mapEmojiScale() * shrinkingTiltScale * shrinking.scale,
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
function drawSelectionExitMarkers(ctx, toScreen, tilted = false) {
  const lookup = state.selectionTransition.outgoingIconLookup;
  if (!lookup || !selectionOutgoingRevealInProgress()) return;
  const markers = buildMapMarkers(lookup, toScreen, "selection-exit", tilted);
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

function nearbyIconLookupCacheKey(reachesPastRing) {
  const origin = typeof nearbyOrigin === "function" ? nearbyOrigin() : state.userLocation;
  if (!origin) {
    // No origin to scan from -- but on a /nearby/<slug> arrival (subfilter or group page alike)
    // buildFullNearbyIconLookup's fallback below still shows every match for the active
    // filter(s), so the key must still tell different filter sets apart rather than every
    // no-location state colliding on one constant "none".
    return `none|${state.overviewFilters.join(",")}`;
  }
  // The radius is part of the key on every screen now, Filters/Settings/Report included: their
  // highlighted set is the in-radius one, so a ring resized from any of them has to invalidate
  // this. The old filter-screen key named neither the radius nor the active filters, which is
  // exactly why resizing the ring from those screens left the same pins on the map.
  const scope = reachesPastRing ? "reach" : "ring";
  return `${scope}|${panReachKey()}|${origin.latitude}|${origin.longitude}|${state.walkingDistanceMinutes}|${state.overviewFilters.join(",")}|${state.showAllOutsideRadius}|${state.cowLastUpdatedAt}`;
}

// Mirrors overviewItemsDatasetsUnchanged in index.html: a key built from primitives alone
// can't see state.trees/etc. being reassigned to fresh arrays (only ever happens once, at
// load, in the real app -- but the unit test harness reassigns them between test cases while
// reusing this same running module, so a module-level cache like this one needs the extra
// check too).
function nearbyIconLookupDatasetsUnchanged(cache) {
  return cache.trees === state.trees
    && cache.cows === state.cows
    && cache.landmarks === state.landmarks
    && cache.paths === state.paths
    && cache.waterFeatures === state.waterFeatures;
}

// Picks up to `max` entries evenly spread across a distance-sorted list, by stride, instead
// of just taking the first N. Tree density is high enough that "nearest N" always resolves
// to the same tight cluster around the user regardless of how far the walking radius reaches
// -- widening the radius grew the candidate list but never changed what got drawn. Striding
// across the full sorted range keeps representation from near to far, so a bigger radius
// actually surfaces farther trees instead of only ever the closest cluster.
// A free-panned map's trees: the `max` with the lowest fixed rank (a hash of where the tree stands), not an
// even stride through the list. The ranking never changes, so scanning a smaller area (zooming in) keeps every
// tree already drawn there and only adds more: a badge splits into the pins it was made of instead of
// being redrawn from a different sample. Run once per rescan, never per frame.
const MAX_PAN_REACH_TREES = 150;
function treeStableRank(tree) {
  const point = tree && tree.point;
  if (!point) return 0;
  let h = Math.imul(Math.round(point.x * 1e5) | 0, 0x9e3779b1) ^ Math.imul(Math.round(point.y * 1e5) | 0, 0x85ebca6b);
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  h ^= h >>> 12;
  return h >>> 0;
}

function sampleStableTrees(list, max) {
  if (list.length <= max) return list;
  return list.map((tree) => ({ tree, rank: treeStableRank(tree) }))
    .sort((a, b) => a.rank - b.rank || 0)
    .slice(0, max)
    .map((entry) => entry.tree);
}

function sampleSpread(list, max) {
  if (list.length <= max) return list;
  const step = list.length / max;
  const result = [];
  for (let i = 0; i < max; i++) result.push(list[Math.floor(i * step)]);
  return result;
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
    tree: new Set(), landmark: new Set(), cow: new Set(), path: new Set(), water: new Set(),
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
  tree: new Set(), landmark: new Set(), cow: new Set(), path: new Set(), water: new Set(), outOfRadius: new Set(),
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
  // version, the register's trees (replaced when they arrive late), or the function itself.
  const source = typeof communityMapMarks === "function" ? communityMapMarks : null;
  const version = typeof communityMarksVersion === "number" ? communityMarksVersion : 0;
  const trees = state.trees;
  const treeCount = trees ? trees.length : 0;
  const cache = _communityLookupCache;
  if (cache && cache.source === source && cache.version === version && cache.trees === trees && cache.treeCount === treeCount) return cache.lookup;
  const marks = source ? source() : [];
  if (cache && cache.items.length === marks.length && marks.every((mark, i) => {
    const item = cache.items[i];
    return item.key === mark.key && item.latitude === mark.lat && item.longitude === mark.lon && item.kind === mark.kind;
  })) {
    cache.source = source; cache.version = version; cache.trees = trees; cache.treeCount = treeCount;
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
  _communityLookupCache = { items, lookup, source, version, trees, treeCount };
  return lookup;
}

const SELECTED_NAVIGATION_EMPTY_ICON_LOOKUP = Object.freeze({
  tree: new Set(), landmark: new Set(), cow: new Set(), path: new Set(), water: new Set(), outOfRadius: new Set(),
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
  const full = buildFullNearbyIconLookup();
  const group = state.clusterExpanded;
  if (!group) return full;
  if (_groupIconLookupCache && _groupIconLookupCache.group === group && _groupIconLookupCache.full === full) {
    return _groupIconLookupCache.result;
  }
  const result = {
    tree: new Set(),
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
  for (const entry of nearestSelectedFilterEntries()) {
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
  // reads this any more: out-of-radius pins used to be drawn at 0.4 opacity, and the dim is
  // gone -- the walking-radius wash already darkens everything beyond the ring, so a pin out
  // there is visibly outside it without being faded as well, and fading the pin only made the
  // one thing the user is trying to read the hardest thing on that part of the map. Kept as
  // the lookup's record of the distinction, which the specs assert against.
  const outOfRadius = new Set();
  const treeCandidates = [];
  // Mirrors overviewNearestHtml's own no-location fallback (js/app.js): without an origin,
  // overviewItemsForActiveFilter() always returns nothing to scan from, which used to mean the
  // map drew no pins at all for a /nearby/<slug> page -- the list showed every match, the map
  // showed none of them. Gated the same way that fallback is -- see
  // activeFiltersShowFullListWithoutLocation's comment (js/app.js).
  const reach = panReachActive() ? state.panReach : null;
  const sourceEntries = (!state.userLocation && activeFiltersShowFullListWithoutLocation())
    ? allEntriesForActiveFilters()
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
    else if (entry.type === "landmark") landmark.add(entry.item);
    else if (entry.type === "cow") cow.add(entry.item);
    else if (entry.type === "path" && entry.item.point) path.add(entry.item);
    else if (entry.type === "water" && entry.item.point) water.add(entry.item);
  }
  const tree = new Set(reach ? sampleStableTrees(treeCandidates, MAX_PAN_REACH_TREES) : sampleSpread(treeCandidates, MAX_MAP_TREES));
  const result = { tree, landmark, cow, path, water, outOfRadius };
  if (reachesPastRing) addNearestSelectedFilterReach(result);
  _nearbyIconLookupCache = {
    key: cacheKey,
    result,
    trees: state.trees,
    cows: state.cows,
    landmarks: state.landmarks,
    paths: state.paths,
    waterFeatures: state.waterFeatures,
  };
  return result;
}

function shouldDrawMapIcon(type, item, nearbyIconLookup) {
  if (state.selected && ["tree", "landmark", "cow", "path", "water"].includes(state.selected.type)) return false;
  const typeSet = nearbyIconLookup && nearbyIconLookup[type];
  return Boolean(typeSet && typeSet.has(item));
}

// The pub/cafe/shop/transport/icon-slug/emoji chain a landmark pin picks its artwork from,
// factored out so a shrinking pin mid-merge (drawMapMarkers) can draw the same artwork
// for its own place at its own size, not just the cluster's representative item.
function drawLandmarkIcon(ctx, place, x, y, iconSize) {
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

// Draws the flat radar cone on the overlay canvas so it gets the same per-frame compass
// redraw as the live user marker. Always points in the direction the user is facing (forward
// in heading-up mode, or the compass heading in flat mode) — the dotted route line, not the
// radar cone, is what shows the bearing to a selected target.
function drawUserRadarOverlay(ctx, toScreen = worldToScreenForOverlay) {
  // isDefault: see drawUser's own comment -- the device's real heading pointing out of a
  // High Beach stand-in the reader isn't actually standing at would be its own false signal,
  // not just a mislabelled dot.
  if (!state.userLocation || state.userLocation.isDefault || !state.userInMapArea) {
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
  const outerRadius = Math.max(0.5, radarRadiusForMetres(point, USER_RADAR_RADIUS_METRES, toScreen));
  const innerRadius = Math.max(0.2, outerRadius * 0.28);
  const spread = toRadians(26);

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
  fill.addColorStop(0, "rgba(31, 94, 255, 0.34)");
  fill.addColorStop(1, "rgba(31, 94, 255, 0.03)");
  ctx.beginPath();
  ctx.moveTo(point.x, point.y);
  ctx.arc(point.x, point.y, outerRadius, headingRad - spread, headingRad + spread);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();

  ctx.lineWidth = 2 * dpr;
  ctx.strokeStyle = "rgba(31, 94, 255, 0.64)";
  for (const ratio of [0.4, 0.7, 1]) {
    ctx.beginPath();
    ctx.arc(point.x, point.y, outerRadius * ratio, headingRad - spread, headingRad + spread);
    ctx.stroke();
  }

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

  const outerRadius = Math.max(0.5, radarRadiusForMetres(U, USER_RADAR_RADIUS_METRES, worldToScreenForOverlay));
  const innerRadius = Math.max(0.2, outerRadius * 0.28);
  const spread = toRadians(26);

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
  const STEPS = 24;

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
  fill.addColorStop(0, "rgba(31, 94, 255, 0.34)");
  fill.addColorStop(1, "rgba(31, 94, 255, 0.03)");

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
  ctx.lineWidth = 2 * dpr;
  ctx.strokeStyle = "rgba(31, 94, 255, 0.64)";
  for (const ratio of [0.4, 0.7, 1]) {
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
    ctx.stroke();
  }

  ctx.restore();
}

// Where the "You" label goes, adjacent to the dot only: right, else left, below, above -- the first
// whose text box meets no marker rectangle. The side used last frame is kept while it is still
// free, so the label does not flip while the map pans or zooms. Returns null when all four are
// covered: the label is then not drawn and the dot alone marks the user. Otherwise
// { side, x, baseline, box }, x/baseline being the fillText origin.
const USER_LABEL_SIDES = ["right", "left", "below", "above"];
let _userLabelSide = "right";
function placeUserLabel(dot, radius, textWidth, fontSize, gap, rightBaselineDrop, rects, lastSide, ascent = fontSize * 0.8, descent = fontSize * 0.2) {
  const at = (side) => {
    let x, baseline;
    if (side === "right") { x = dot.x + radius + gap; baseline = dot.y + rightBaselineDrop; }
    else if (side === "left") { x = dot.x - radius - gap - textWidth; baseline = dot.y + rightBaselineDrop; }
    else if (side === "below") { x = dot.x - textWidth / 2; baseline = dot.y + radius + gap + ascent; }
    else { x = dot.x - textWidth / 2; baseline = dot.y - radius - gap - descent; }
    return { side, x, baseline, box: { left: x, right: x + textWidth, top: baseline - ascent, bottom: baseline + descent } };
  };
  const free = (c) => !rects.some(r => c.box.left < r.right && r.left < c.box.right && c.box.top < r.bottom && r.top < c.box.bottom);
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
  const baseScale = state.baseFitScale > 0 ? state.baseFitScale : (state.fitScale > 0 ? state.fitScale : 1);
  const dotScale = clamp(state.viewport.scale / baseScale, 0.1, 1.5) * pinScale;
  const radius = Math.max(2 * dpr, 4 * dpr * dotScale);
  
  const labelOnly = phase === "label";
  ctx.save();
  if (!labelOnly) {
    ctx.beginPath();
    ctx.arc(point.x, point.y, radius, 0, Math.PI * 2);
    ctx.fillStyle = "#1f5eff";
    ctx.fill();
    ctx.strokeStyle = "#fff";
    ctx.lineWidth = 2 * dpr * dotScale;
    ctx.stroke();
  }
  if (phase === "dot") {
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
  const label = placeUserLabel(point, radius, textWidth, fontSize, 3 * dpr, 4 * dpr * dotScale, rects, _userLabelSide, ascent, descent);
  if (label) {
    _userLabelSide = label.side;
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
      drawDestinationIcon(ctx, selectedTreeSrc, point.x, point.y, MAP_PNG_ICON_SIZE * dpr * mapScale * MAP_ICON_SCALE * selectedScale, highValue);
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

  if (state.selected.type === "cow") {
    drawDestinationIcon(ctx, iconPath("cow"), point.x, point.y, MAP_PNG_ICON_SIZE * dpr * mapScale * MAP_ICON_SCALE * selectedScale);
  } else if (state.selected.type === "water") {
    drawDestinationIcon(ctx, iconPath("ponds"), point.x, point.y, MAP_PNG_ICON_SIZE * dpr * mapScale * MAP_ICON_SCALE * selectedScale);
  } else if (state.selected.type === "landmark") {
    const selectedPlace = state.selected.item;

    const iconSlug = placeIconSlug(selectedPlace);

    if (iconSlug) {
      // Generic landmark with PNG icon
      drawDestinationIcon(ctx, iconPath(iconSlug), point.x, point.y, MAP_PNG_ICON_SIZE * dpr * mapScale * MAP_ICON_SCALE * selectedScale);
    } else if (isPubCategory(selectedPlace)) {
      drawDestinationIcon(ctx, iconPath("beer"), point.x, point.y, MAP_PNG_ICON_SIZE * dpr * mapScale * MAP_ICON_SCALE * selectedScale);
    } else if (isCafeCategory(selectedPlace)) {
      drawDestinationIcon(ctx, iconPath("cafe"), point.x, point.y, MAP_PNG_ICON_SIZE * dpr * mapScale * MAP_ICON_SCALE * selectedScale);
    } else if (isShopCategory(selectedPlace)) {
      drawDestinationIcon(ctx, iconPath("shop"), point.x, point.y, MAP_PNG_ICON_SIZE * dpr * mapScale * MAP_ICON_SCALE * selectedScale);
    } else if (isTransportCategory(selectedPlace)) {
      const transportType = getTransportType(selectedPlace);
      if (transportType === "underground") {
        drawUndergroundRoundel(ctx, point.x, point.y, MAP_PNG_ICON_SIZE * dpr * mapScale * MAP_ICON_SCALE * selectedScale, motion);
      } else if (transportType === "national_rail") {
        drawNationalRailLogo(ctx, point.x, point.y, MAP_PNG_ICON_SIZE * dpr * mapScale * MAP_ICON_SCALE * selectedScale, motion);
      } else if (transportType === "parking") {
        drawDestinationIcon(ctx, iconPath("landmark-parking"), point.x, point.y, MAP_PNG_ICON_SIZE * dpr * mapScale * MAP_ICON_SCALE * selectedScale);
      } else {
        drawDestinationIcon(ctx, iconPath("bus"), point.x, point.y, MAP_PNG_ICON_SIZE * dpr * mapScale * MAP_ICON_SCALE * selectedScale);
      }
    } else {
      // No artwork for this one: the same pointer, with the glyph inside it.
      drawEmojiMapPin(ctx, landmarkEmoji(selectedPlace), point.x, point.y,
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
