"use strict";
// Build-time maps for the town pages (scripts/generate-town-pages.js): one small inline SVG per town, drawn
// from the repo's own data, with no tiles and no third-party request. Pure functions apart from
// loadMapLayers(), which reads the three data files.
//
// The town map draws, bottom to top: a plain ground colour, the Epping Forest land, paths, roads, a veil over
// everything outside the town's border, and the border itself drawn thick. Roads and paths are clipped to the
// view, simplified and written as integer relative path commands, which is what keeps a page's map to tens of
// kilobytes; coarser settings are tried in turn if one is still over the budget (MAP_SVG_BUDGET_BYTES).
//
// Coordinates are projected from [lon, lat] to a flat plane scaled so the view is VIEW_WIDTH units wide
// (an equirectangular projection around the view's centre latitude, which is accurate to well under a pixel
// at the size of a town).

const fs = require("node:fs");
const path = require("node:path");

const APP_ROOT = path.join(__dirname, "..", "..");
const LAND_FILE = "data/epping-forest-land.geojson";
const ROADS_FILE = "data/local-roads.geojson";
const PATHS_FILE = "data/local-paths.geojson";

const VIEW_WIDTH = 1500;
const VIEW_ASPECT = 3 / 2;
// Free space around the town, as a share of its longer side, so the dimmed surroundings show.
const VIEW_MARGIN = 0.14;
// One page's map should stay under this; the generator tries coarser settings (below) until it fits.
const MAP_SVG_BUDGET_BYTES = 120 * 1024;

// Road classes drawn, thickest first. Service roads (driveways, car-park aisles) are not drawn: they are most
// of the road data and add noise, not orientation.
const ROAD_WIDTH = {
  motorway: 6, trunk: 6, motorway_link: 3.5, trunk_link: 3.5,
  primary: 5.5, secondary: 5, tertiary: 4, primary_link: 3, secondary_link: 3, tertiary_link: 3,
  unclassified: 2.6, residential: 2.6,
};
const MAJOR_ROADS = new Set(["motorway", "trunk", "primary", "secondary"]);

// Detail levels, finest first: [simplification tolerance in view units, draw pavement-style footways?].
const DETAIL_LEVELS = [
  { tolerance: 1.4, footways: true },
  { tolerance: 2.4, footways: true },
  { tolerance: 3.4, footways: false },
  { tolerance: 5, footways: false },
];

const COLOURS = {
  ground: "#ebe8df",
  land: "#c3d9ae",
  path: "#c9b98f",
  road: "#ffffff",
  roadMajor: "#ffffff",
  veil: "#e7e5e1",
  border: "#806100",
};

function bboxOf(coords) {
  let west = Infinity; let south = Infinity; let east = -Infinity; let north = -Infinity;
  for (const [lon, lat] of coords) {
    if (lon < west) west = lon;
    if (lon > east) east = lon;
    if (lat < south) south = lat;
    if (lat > north) north = lat;
  }
  return [west, south, east, north];
}

function overlaps(box, [west, south, east, north]) {
  return !(box[2] < west || box[0] > east || box[3] < south || box[1] > north);
}

/**
 * Reads the base-map layers once, with a bounding box on every feature so a town can pick its own quickly.
 * Returns { land: [{ box, rings }], roads: [{ box, coords, highway }], paths: [{ box, coords, type, highway }] }.
 */
function loadMapLayers(root = APP_ROOT) {
  const read = (file) => JSON.parse(fs.readFileSync(path.join(root, file), "utf8")).features || [];
  const land = [];
  for (const feature of read(LAND_FILE)) {
    const { type, coordinates } = feature.geometry || {};
    const polygons = type === "Polygon" ? [coordinates] : type === "MultiPolygon" ? coordinates : [];
    for (const rings of polygons) land.push({ box: bboxOf(rings[0]), rings });
  }
  const lines = (file, extra) => read(file)
    .filter((feature) => feature.geometry && feature.geometry.type === "LineString")
    .map((feature) => ({ box: bboxOf(feature.geometry.coordinates), coords: feature.geometry.coordinates, ...extra(feature.properties || {}) }));
  return {
    land,
    roads: lines(ROADS_FILE, (props) => ({ highway: props.highway })),
    paths: lines(PATHS_FILE, (props) => ({ highway: props.highway, type: props.pathType })),
  };
}

/**
 * The view for a town: its bounds plus a margin, widened to VIEW_ASPECT, centred on the town.
 * `project([lon, lat])` returns [x, y] in view units; `window` is the lon/lat box the view covers.
 */
function makeView(bounds, { width = VIEW_WIDTH, aspect = VIEW_ASPECT, margin = VIEW_MARGIN } = {}) {
  const [west, south, east, north] = bounds;
  const lat0 = (south + north) / 2;
  const kx = Math.cos((lat0 * Math.PI) / 180);
  let spanX = (east - west) * kx;
  let spanY = north - south;
  const pad = Math.max(spanX, spanY) * margin;
  spanX += pad * 2;
  spanY += pad * 2;
  if (spanX / spanY < aspect) spanX = spanY * aspect; else spanY = spanX / aspect;
  const scale = width / spanX;
  const lonCentre = (west + east) / 2;
  const x0 = lonCentre - spanX / (2 * kx);
  const y1 = lat0 + spanY / 2;
  const project = ([lon, lat]) => [(lon - x0) * kx * scale, (y1 - lat) * scale];
  return {
    width,
    height: Math.round(spanY * scale),
    project,
    window: [x0, lat0 - spanY / 2, x0 + spanX / kx, y1],
  };
}

// --- clipping -------------------------------------------------------------------------------------

/** Sutherland-Hodgman against the [0,w] x [0,h] rectangle. A ring in, a ring out (possibly empty). */
function clipRing(points, w, h) {
  const edges = [
    [(p) => p[0] >= 0, (a, b) => [0, a[1] + ((b[1] - a[1]) * (0 - a[0])) / (b[0] - a[0])]],
    [(p) => p[0] <= w, (a, b) => [w, a[1] + ((b[1] - a[1]) * (w - a[0])) / (b[0] - a[0])]],
    [(p) => p[1] >= 0, (a, b) => [a[0] + ((b[0] - a[0]) * (0 - a[1])) / (b[1] - a[1]), 0]],
    [(p) => p[1] <= h, (a, b) => [a[0] + ((b[0] - a[0]) * (h - a[1])) / (b[1] - a[1]), h]],
  ];
  let output = points;
  for (const [inside, cross] of edges) {
    const input = output;
    output = [];
    for (let i = 0; i < input.length; i += 1) {
      const current = input[i];
      const previous = input[(i + input.length - 1) % input.length];
      if (inside(current)) {
        if (!inside(previous)) output.push(cross(previous, current));
        output.push(current);
      } else if (inside(previous)) {
        output.push(cross(previous, current));
      }
    }
    if (!output.length) break;
  }
  return output;
}

/** Liang-Barsky for one segment against [0,w] x [0,h]; returns the clipped segment or null. */
function clipSegment(a, b, w, h) {
  let t0 = 0; let t1 = 1;
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  for (const [p, q] of [[-dx, a[0]], [dx, w - a[0]], [-dy, a[1]], [dy, h - a[1]]]) {
    if (p === 0) {
      if (q < 0) return null;
    } else {
      const r = q / p;
      if (p < 0) { if (r > t1) return null; if (r > t0) t0 = r; } else { if (r < t0) return null; if (r < t1) t1 = r; }
    }
  }
  return [[a[0] + t0 * dx, a[1] + t0 * dy], [a[0] + t1 * dx, a[1] + t1 * dy]];
}

/** A polyline clipped to the view: zero or more polylines (it can leave and re-enter). */
function clipLine(points, w, h) {
  const out = [];
  let current = null;
  for (let i = 1; i < points.length; i += 1) {
    const segment = clipSegment(points[i - 1], points[i], w, h);
    if (!segment) { current = null; continue; }
    const [start, end] = segment;
    const continues = current && current[current.length - 1][0] === start[0] && current[current.length - 1][1] === start[1];
    if (!continues) { current = [start]; out.push(current); }
    current.push(end);
  }
  return out;
}

// --- simplification and path text -----------------------------------------------------------------

/** Douglas-Peucker, iterative. Keeps both ends. */
function simplify(points, tolerance) {
  if (points.length <= 2) return points;
  const keep = new Uint8Array(points.length);
  keep[0] = 1; keep[points.length - 1] = 1;
  const stack = [[0, points.length - 1]];
  const t2 = tolerance * tolerance;
  while (stack.length) {
    const [first, last] = stack.pop();
    let worst = -1; let index = -1;
    const [ax, ay] = points[first];
    const dx = points[last][0] - ax;
    const dy = points[last][1] - ay;
    const len2 = dx * dx + dy * dy;
    for (let i = first + 1; i < last; i += 1) {
      const px = points[i][0] - ax;
      const py = points[i][1] - ay;
      let d2;
      if (len2 === 0) d2 = px * px + py * py;
      else {
        const t = Math.max(0, Math.min(1, (px * dx + py * dy) / len2));
        const ex = px - t * dx;
        const ey = py - t * dy;
        d2 = ex * ex + ey * ey;
      }
      if (d2 > worst) { worst = d2; index = i; }
    }
    if (worst > t2) { keep[index] = 1; stack.push([first, index], [index, last]); }
  }
  return points.filter((_, i) => keep[i]);
}

/** SVG path text for polylines/rings as integers: an absolute M then relative l steps, `z` when closed. */
function pathText(lines, { closed = false } = {}) {
  const parts = [];
  for (const line of lines) {
    const rounded = [];
    for (const p of line) {
      const x = Math.round(p[0]);
      const y = Math.round(p[1]);
      const last = rounded[rounded.length - 1];
      if (!last || last[0] !== x || last[1] !== y) rounded.push([x, y]);
    }
    if (rounded.length < (closed ? 3 : 2)) continue;
    let text = `M${rounded[0][0]} ${rounded[0][1]}l`;
    const steps = [];
    for (let i = 1; i < rounded.length; i += 1) steps.push(`${rounded[i][0] - rounded[i - 1][0]} ${rounded[i][1] - rounded[i - 1][1]}`);
    text += steps.join(" ");
    parts.push(closed ? `${text}z` : text);
  }
  return parts.join("");
}

function ringArea(points) {
  let sum = 0;
  for (let i = 0; i < points.length; i += 1) {
    const [x1, y1] = points[i];
    const [x2, y2] = points[(i + 1) % points.length];
    sum += x1 * y2 - x2 * y1;
  }
  return Math.abs(sum) / 2;
}

function polygonRings(rings, view, tolerance) {
  const out = [];
  for (const ring of rings) {
    const clipped = clipRing(ring.map(view.project), view.width, view.height);
    if (clipped.length < 3) continue;
    const simple = simplify(clipped, tolerance);
    if (simple.length >= 3 && ringArea(simple) > 6) out.push(simple);
  }
  return out;
}

function lineGroups(features, view, tolerance, minLength) {
  const out = [];
  for (const feature of features) {
    const projected = feature.coords.map(view.project);
    for (const piece of clipLine(projected, view.width, view.height)) {
      const simple = simplify(piece, tolerance);
      let length = 0;
      for (let i = 1; i < simple.length; i += 1) length += Math.hypot(simple[i][0] - simple[i - 1][0], simple[i][1] - simple[i - 1][1]);
      if (length >= minLength) out.push(simple);
    }
  }
  return out;
}

function escapeAttr(value) {
  return String(value).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function roadClassGroup(highway) {
  if (MAJOR_ROADS.has(highway)) return "major";
  return ROAD_WIDTH[highway] !== undefined ? highway : null;
}

/** The ground, forest, path and road layers for a view, as SVG markup (no border, no veil). */
function baseLayersSvg(layers, view, detail) {
  const box = view.window;
  const land = layers.land.filter((feature) => overlaps(feature.box, box));
  const landRings = land.flatMap((feature) => polygonRings(feature.rings, view, detail.tolerance));
  const landD = pathText(landRings, { closed: true });

  // Pavement-style footways are most of the path data and clutter a small map; the coarser detail levels drop them.
  const keptPaths = layers.paths.filter((feature) => overlaps(feature.box, box) && (detail.footways || feature.type !== "footway"));
  const pathD = pathText(lineGroups(keptPaths, view, detail.tolerance, detail.footways ? 10 : 18));

  const roads = layers.roads.filter((feature) => overlaps(feature.box, box) && roadClassGroup(feature.highway));
  const byWidth = new Map();
  for (const feature of roads) {
    const width = ROAD_WIDTH[feature.highway];
    if (!byWidth.has(width)) byWidth.set(width, []);
    byWidth.get(width).push(feature);
  }
  const roadMarkup = [...byWidth.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([width, features]) => {
      const d = pathText(lineGroups(features, view, detail.tolerance, 6));
      return d ? `<path d="${d}" stroke-width="${width}"/>` : "";
    })
    .join("");

  return (
    (landD ? `<path d="${landD}" fill="${COLOURS.land}" fill-rule="evenodd"/>` : "") +
    (pathD ? `<path d="${pathD}" fill="none" stroke="${COLOURS.path}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>` : "") +
    (roadMarkup ? `<g fill="none" stroke="${COLOURS.road}" stroke-linecap="round" stroke-linejoin="round">${roadMarkup}</g>` : "")
  );
}

/**
 * The town page map: an inline <svg role="img"> with the real border drawn thick and everything outside it
 * dimmed. `description` is the text alternative. The base layers are rendered at the finest detail level whose
 * whole SVG fits MAP_SVG_BUDGET_BYTES.
 */
function townMapSvg(town, layers, { description, id = "townMap", budget = MAP_SVG_BUDGET_BYTES } = {}) {
  const view = makeView(town.bounds);
  const border = simplify(town.border.map(view.project), 1.2);
  const borderRing = pathText([border], { closed: true });
  const veil = `M0 0H${view.width}V${view.height}H0z${borderRing}`;
  const titleId = `${id}Title`;
  let svg = "";
  for (const detail of DETAIL_LEVELS) {
    svg =
      `<svg id="${id}" class="town-map-svg" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${view.width} ${view.height}" role="img" aria-labelledby="${titleId}" preserveAspectRatio="xMidYMid slice">` +
      `<title id="${titleId}">${escapeAttr(description)}</title>` +
      `<rect width="${view.width}" height="${view.height}" fill="${COLOURS.ground}"/>` +
      baseLayersSvg(layers, view, detail) +
      `<path d="${veil}" fill="${COLOURS.veil}" fill-opacity=".62" fill-rule="evenodd"/>` +
      `<path d="${borderRing}" fill="none" stroke="${COLOURS.border}" stroke-width="11" stroke-linejoin="round" stroke-linecap="round"/>` +
      `</svg>`;
    if (Buffer.byteLength(svg) <= budget) break;
  }
  return svg;
}

/**
 * A walk's thumbnail: a small square SVG of its route over the forest land, with a ring on the start.
 * `route` is [lon, lat][]; the view fits the route with room around it.
 */
function routeThumbnailSvg(route, layers, { description } = {}) {
  const [west, south, east, north] = bboxOf(route);
  const view = makeView([west, south, east, north], { width: 240, aspect: 1, margin: 0.28 });
  const land = layers.land.filter((feature) => overlaps(feature.box, view.window));
  const landD = pathText(land.flatMap((feature) => polygonRings(feature.rings, view, 0.9)), { closed: true });
  const line = simplify(route.map(view.project), 0.5);
  const routeD = pathText([line]);
  const [sx, sy] = view.project(route[0]);
  const [ex, ey] = view.project(route[route.length - 1]);
  const labelled = description ? ` role="img" aria-label="${escapeAttr(description)}"` : ' aria-hidden="true" focusable="false"';
  return (
    `<svg class="walk-thumb-svg" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${view.width} ${view.height}"${labelled}>` +
    `<rect width="${view.width}" height="${view.height}" fill="${COLOURS.ground}"/>` +
    (landD ? `<path d="${landD}" fill="${COLOURS.land}" fill-rule="evenodd"/>` : "") +
    `<path d="${routeD}" fill="none" stroke="#fff" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/>` +
    `<path d="${routeD}" fill="none" stroke="#1f5f8f" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>` +
    `<circle cx="${Math.round(sx)}" cy="${Math.round(sy)}" r="7" fill="#fff" stroke="#1f5f8f" stroke-width="3.5"/>` +
    `<circle cx="${Math.round(ex)}" cy="${Math.round(ey)}" r="4.5" fill="#1f5f8f" stroke="#fff" stroke-width="2"/>` +
    `</svg>`
  );
}

module.exports = {
  LAND_FILE, ROADS_FILE, PATHS_FILE, VIEW_WIDTH, MAP_SVG_BUDGET_BYTES, COLOURS,
  loadMapLayers, makeView, clipRing, clipLine, simplify, pathText, townMapSvg, routeThumbnailSvg,
};
