"use strict";
// Walks: the hand-edited list in data/walks.json (see spec/spec-data-fetching.md, "Walks (data)") and
// the pure helpers the town pages and the app build on. No DOM, no network.
//
// Every walk starts in exactly one town (the town its first stop is inside), so walksForTown() lists
// "Walks starting here". Coins live in the file for the app and are stripped by publicWalk(), the only
// accessor a public page may use.

const fs = require("node:fs");
const path = require("node:path");
const { townForPoint } = require("./towns.js");

const APP_ROOT = path.join(__dirname, "..", "..");
const WALKS_FILE = "data/walks.json";
const TRAILS_FILE = "data/walks-trails.json";

const WALK_TAGS = ["history", "legend", "wartime", "pubs", "archaeology", "trees", "nature", "cafes"];
// The trails file (official routes, OpenStreetMap routes and start markers) is one tag and a few route kinds.
const TRAIL_TAG = "trail";
const TRAIL_ROUTE_KINDS = ["start-only", "official", "osm"];
const STOP_KINDS = ["place", "tradition"];
// A tradition stop is a story tied to a place whose exact spot nobody knows; it always says so.
const TRADITION_LABEL = "tradition, location approximate";
// Wide enough for every town and the forest, tight enough to catch a swapped lat/lon or a typo.
const SANITY_BOUNDS = { west: -0.06, south: 51.54, east: 0.17, north: 51.75 };
// A stop is the same place as the walk's start when it is within a metre or so.
const START_TOLERANCE_DEGREES = 1e-5;
const APPROXIMATE_ACCURACY = /approx|rough|forest-wide/i;

const isNumber = (value) => typeof value === "number" && Number.isFinite(value);
const isNonEmptyString = (value) => typeof value === "string" && value.trim().length > 0;

let appRules = null;
/** The app's own rules (js/normalize.js, js/categories.js) as the map inventory loads them. */
function loadRules() {
  if (!appRules) appRules = require("../report/map-inventory.js").loadAppRules();
  return appRules;
}

/** Metres walked per minute: the app's own pace (the walking-distance slider), never a second constant. */
function walkingMetresPerMinute() {
  return loadRules().walkingDistanceToMetres(1);
}

/** Length of a [lon, lat][] route in kilometres, by the app's own distance function. */
function walkDistanceKm(route) {
  if (!Array.isArray(route) || route.length < 2) return 0;
  const { distanceMetres } = loadRules();
  let metres = 0;
  for (let i = 1; i < route.length; i += 1) {
    metres += distanceMetres(route[i - 1][1], route[i - 1][0], route[i][1], route[i][0]);
  }
  return metres / 1000;
}

/** The drawn pieces of a route: [lon, lat] runs split before every index in `gaps` (a leg with no walkable route is not drawn). Runs of one point are dropped. */
function routePieces(route, gaps) {
  if (!Array.isArray(route)) return [];
  const pieces = [];
  let start = 0;
  for (const gap of [...(Array.isArray(gaps) ? gaps : []), route.length]) {
    if (gap > start) pieces.push(route.slice(start, gap));
    start = gap;
  }
  return pieces.filter((piece) => piece.length >= 2);
}

/** Whole minutes to walk `km` at the app's pace; never less than one. */
function walkMinutes(km) {
  if (!isNumber(km) || km <= 0) return 0;
  return Math.max(1, Math.round((km * 1000) / walkingMetresPerMinute()));
}

/** "3.5 km · 45 min". */
function formatWalkSummary(km) {
  return `${km.toFixed(1)} km · ${walkMinutes(km)} min`;
}

function failWith(where, message, file = WALKS_FILE) {
  throw new Error(`${file}: ${where}: ${message}`);
}
const fail = failWith;

// The trails reach past the forest itself (Roydon, Greensted, Nazeing): same sanity check, a wider box.
const TRAIL_SANITY_BOUNDS = { west: -0.06, south: 51.5, east: 0.3, north: 51.85 };

function inBounds(lon, lat, b = SANITY_BOUNDS) {
  return lon >= b.west && lon <= b.east && lat >= b.south && lat <= b.north;
}

function nearestTown(towns, point) {
  const { distanceMetres } = loadRules();
  let best = null;
  let bestMetres = Infinity;
  for (const town of towns) {
    const metres = distanceMetres(point.lat, point.lon, town.centre.lat, town.centre.lon);
    if (metres < bestMetres) { best = town; bestMetres = metres; }
  }
  return best;
}

function validateStop(stop, where, file = WALKS_FILE, bounds = SANITY_BOUNDS) {
  const fail = (at, message) => failWith(at, message, file);
  if (!stop || typeof stop !== "object") fail(where, "must be an object");
  if (!isNonEmptyString(stop.name)) fail(where, "name is required");
  if (!isNumber(stop.lat) || !isNumber(stop.lon)) fail(where, "lat and lon must be finite numbers");
  if (!inBounds(stop.lon, stop.lat, bounds)) fail(where, `(${stop.lat}, ${stop.lon}) is outside the Epping Forest area`);
  if (!STOP_KINDS.includes(stop.kind)) fail(where, `kind must be one of ${STOP_KINDS.join(", ")}`);
  if (stop.kind === "tradition" && stop.locationNote !== TRADITION_LABEL) {
    fail(where, `a tradition stop must carry locationNote "${TRADITION_LABEL}"`);
  }
  if (stop.kind === "place" && stop.accuracy !== undefined && APPROXIMATE_ACCURACY.test(String(stop.accuracy))
    && !isNonEmptyString(stop.locationNote)) {
    fail(where, "an approximate stop needs a locationNote saying so");
  }
  if (stop.fact !== undefined && !isNonEmptyString(stop.fact)) fail(where, "fact must be text when present");
  // A tree stop: the veteran register record number of the tree it is. It pays a coin like a tree checkpoint.
  if (stop.tree !== undefined && !(Number.isInteger(stop.tree) && stop.tree > 0)) fail(where, "tree must be a register record number");
  if (stop.sourceLinks !== undefined
    && !(Array.isArray(stop.sourceLinks) && stop.sourceLinks.every((url) => typeof url === "string" && /^https:\/\//.test(url)))) {
    fail(where, "sourceLinks must be https URLs");
  }
}

/** The trail-only rules (see validateWalks). `sourcePages` maps a Visit Epping Forest product id to the trail that links it. */
function validateTrail(walk, where, fail, sourcePages) {
  if (walk.coins.perStop !== 0 || walk.coins.completion !== 0) fail(where, "trails earn no coins");
  if (!TRAIL_ROUTE_KINDS.includes(walk.routeKind)) fail(where, `routeKind must be one of ${TRAIL_ROUTE_KINDS.join(", ")}`);
  if (walk.routeKind === "start-only" && walk.route !== undefined) fail(where, "a start-only trail has no route line");
  if (walk.routeKind !== "start-only" && walk.route === undefined) fail(where, `a ${walk.routeKind} trail needs its route line`);
  const { attribution } = walk;
  if (!attribution || !isNonEmptyString(attribution.text)) fail(where, "attribution text is required: say where the route comes from");
  if (!Array.isArray(attribution.sourceLinks) || !attribution.sourceLinks.length
    || !attribution.sourceLinks.every((url) => typeof url === "string" && /^https:\/\//.test(url))) {
    fail(where, "attribution.sourceLinks must be https URLs");
  }
  for (const url of attribution.sourceLinks) {
    const product = /visiteppingforest\.org\/things-to-do\/.*-(p\d+)$/.exec(url);
    if (!product) continue;
    if (sourcePages.has(product[1]) && sourcePages.get(product[1]) !== walk.id) {
      fail(where, `links the same source page (${product[1]}) as ${sourcePages.get(product[1])}: one of them is the wrong page`);
    }
    sourcePages.set(product[1], walk.id);
  }
}

/**
 * Throws on any schema violation. `options.towns` (loadTowns' result) lets it check the town and that the
 * walk really starts inside it; `options.iconExists(slug)` says whether an icon is in the registry with a
 * file behind it (loadWalks supplies the real check). `options.trails` validates data/walks-trails.json instead: the
 * "trail" tag, one stop (the start), no coins, a known routeKind, a route line only where the kind has one, credit
 * linking https sources, and no two trails linking the same Visit Epping Forest page.
 */
function validateWalks(doc, options = {}) {
  const towns = options.towns || null;
  const iconExists = options.iconExists || (() => true);
  const trails = Boolean(options.trails);
  const file = trails ? TRAILS_FILE : WALKS_FILE;
  const bounds = trails ? TRAIL_SANITY_BOUNDS : SANITY_BOUNDS;
  const fail = (where, message) => failWith(where, message, file);
  const sourcePages = new Map();
  if (!doc || typeof doc !== "object" || doc.version !== 1) fail("document", "version must be 1");
  if (!Array.isArray(doc.walks) || !doc.walks.length) fail("document", "walks must be a non-empty array");

  const seen = new Set();
  doc.walks.forEach((walk, index) => {
    const where = `walks[${index}]${walk && walk.id ? ` (${walk.id})` : ""}`;
    if (!walk || typeof walk !== "object") fail(where, "must be an object");
    if (typeof walk.id !== "string" || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(walk.id)) fail(where, "id must be lowercase words joined by hyphens");
    if (seen.has(walk.id)) fail(where, `duplicate id "${walk.id}"`);
    seen.add(walk.id);
    if (!isNonEmptyString(walk.title)) fail(where, "title is required");
    if (trails ? walk.tag !== TRAIL_TAG : !WALK_TAGS.includes(walk.tag)) fail(where, `tag must be one of ${trails ? TRAIL_TAG : WALK_TAGS.join(", ")}`);
    if (typeof walk.icon !== "string" || !walk.icon || !iconExists(walk.icon)) fail(where, `icon "${walk.icon}" has no icon file`);
    if (walk.note !== undefined && !isNonEmptyString(walk.note)) fail(where, "note must be text when present");

    if (!Array.isArray(walk.stops) || (trails ? walk.stops.length !== 1 : walk.stops.length < 2)) fail(where, trails ? "a trail has one stop, its start" : "a walk needs at least 2 stops");
    walk.stops.forEach((stop, stopIndex) => validateStop(stop, `${where}.stops[${stopIndex}]`, file, bounds));
    // A loop's route leads back to the first stop, which is not listed again.
    if (walk.loop !== undefined && (walk.loop !== true || trails)) fail(where, "loop is true or left out, and never on a trail");
    const trees = walk.stops.map((stop) => stop.tree).filter((tree) => tree !== undefined);
    if (new Set(trees).size !== trees.length) fail(where, "a tree is a stop only once");
    if (trails && trees.length) fail(where, "trails have no tree stops");

    const { start } = walk;
    const first = walk.stops[0];
    if (!start || !isNonEmptyString(start.name) || !isNumber(start.lat) || !isNumber(start.lon)) fail(where, "start must be {name, lat, lon}");
    if (Math.abs(start.lat - first.lat) > START_TOLERANCE_DEGREES || Math.abs(start.lon - first.lon) > START_TOLERANCE_DEGREES) {
      fail(where, "start must be the first stop");
    }

    if (typeof walk.town !== "string") fail(where, "town is required");
    if (towns) {
      const town = towns.find((candidate) => candidate.slug === walk.town);
      if (!town) fail(where, `unknown town "${walk.town}"`);
      // The town a point belongs to is the first in file order whose border holds it (townForPoint), the same
      // rule the counts use, so a walk is listed under exactly one town.
      // A start outside every border belongs to the nearest town centre (the forest edge between two towns).
      const owner = townForPoint(towns, start.lon, start.lat) || nearestTown(towns, start);
      if (!owner || owner.slug !== walk.town) fail(where, `starts in ${owner ? owner.slug : "no town"}, not ${walk.town}`);
    }

    // `towns` lists every town the walk passes through (start town first); written by compute-walk-routes.
    if (walk.towns !== undefined) {
      if (!Array.isArray(walk.towns) || walk.towns[0] !== walk.town || new Set(walk.towns).size !== walk.towns.length
        || (towns && !walk.towns.every((slug) => towns.some((candidate) => candidate.slug === slug)))) {
        fail(where, "towns must be distinct town slugs, the walk's own town first");
      }
    }

    const { coins } = walk;
    if (!coins || !Number.isInteger(coins.perStop) || coins.perStop < 0 || !Number.isInteger(coins.completion) || coins.completion < 0) {
      fail(where, "coins must be {perStop, completion} whole numbers");
    }
    if (trails) validateTrail(walk, where, fail, sourcePages);

    if (walk.route !== undefined) {
      if (!Array.isArray(walk.route) || walk.route.length < 2
        || !walk.route.every((pair) => Array.isArray(pair) && pair.length === 2 && isNumber(pair[0]) && isNumber(pair[1]) && inBounds(pair[0], pair[1], bounds))) {
        fail(where, "route must be [lon, lat] pairs inside the Epping Forest area");
      }
      // A clipped long-distance route (the Essex Way) states its length in distanceText instead of a km figure.
      if ((!isNumber(walk.km) || walk.km <= 0) && !(trails && isNonEmptyString(walk.distanceText))) fail(where, "a walk with a route needs its km");
    }
    if (walk.routeGaps !== undefined) {
      const n = Array.isArray(walk.route) ? walk.route.length : 0;
      if (!Array.isArray(walk.routeGaps) || !walk.routeGaps.every((gap, i, all) => Number.isInteger(gap) && gap >= 1 && gap < n && (i === 0 || gap > all[i - 1]))) {
        fail(where, "routeGaps must be ascending route indexes, each after the first point");
      }
    }
  });
  return doc;
}

let appIconPaths = null;
function loadIconPaths() {
  if (!appIconPaths) appIconPaths = loadRules().ICON_PATHS;
  return appIconPaths;
}

/** Reads and validates data/walks.json against data/towns.json and the icon registry. */
function loadWalks(root = APP_ROOT) {
  const doc = JSON.parse(fs.readFileSync(path.join(root, WALKS_FILE), "utf8"));
  const { loadTowns } = require("./towns.js");
  const iconExists = (name) => {
    const file = loadIconPaths()[name];
    return Boolean(file) && fs.existsSync(path.join(root, file));
  };
  return validateWalks(doc, { towns: loadTowns(root), iconExists }).walks;
}

/** Reads and validates data/walks-trails.json the same way, as trails. */
function loadTrails(root = APP_ROOT) {
  const doc = JSON.parse(fs.readFileSync(path.join(root, TRAILS_FILE), "utf8"));
  const { loadTowns } = require("./towns.js");
  const iconExists = (name) => {
    const file = loadIconPaths()[name];
    return Boolean(file) && fs.existsSync(path.join(root, file));
  };
  return validateWalks(doc, { towns: loadTowns(root), iconExists, trails: true }).walks;
}

/** The walks that pass through a town (they start in it or cross it), in file order. */
function walksForTown(walks, townSlug) {
  return walks.filter((walk) => (walk.towns || [walk.town]).includes(townSlug));
}

function withoutCoins(value) {
  if (Array.isArray(value)) return value.map(withoutCoins);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).filter(([key]) => key !== "coins").map(([key, inner]) => [key, withoutCoins(inner)]));
  }
  return value;
}

/** A copy of a walk that is safe for a public page: no coins anywhere in it. */
function publicWalk(walk) {
  return withoutCoins(walk);
}

// --- Stable file format --------------------------------------------------------------------------

const WALK_KEY_ORDER = ["id", "title", "town", "tag", "icon", "note", "towns", "loop", "routePreference", "routeNote", "start", "stops", "coins", "km", "route", "routeGaps"];
const STOP_KEY_ORDER = ["name", "dataName", "kind", "lat", "lon", "locationNote", "address", "fact", "accuracy", "confidence", "ref", "folkloreId", "tree", "sourceLinks"];
const ROUTE_PAIRS_PER_LINE = 4;

function orderedKeys(object, order) {
  const known = order.filter((key) => object[key] !== undefined);
  const extra = Object.keys(object).filter((key) => !order.includes(key) && object[key] !== undefined).sort();
  return [...known, ...extra];
}

// `kind` tells the serializer what an object is, so walks and stops get their fixed key order.
function serializeValue(value, depth, kind) {
  const pad = "  ".repeat(depth);
  const inner = "  ".repeat(depth + 1);
  if (Array.isArray(value)) {
    if (!value.length) return "[]";
    if (kind === "route") {
      const pairs = value.map((pair) => `[${pair[0]},${pair[1]}]`);
      const lines = [];
      for (let i = 0; i < pairs.length; i += ROUTE_PAIRS_PER_LINE) lines.push(`${inner}${pairs.slice(i, i + ROUTE_PAIRS_PER_LINE).join(",")}`);
      return `[\n${lines.join(",\n")}\n${pad}]`;
    }
    const itemKind = kind === "walks" ? "walk" : kind === "stops" ? "stop" : null;
    return `[\n${value.map((item) => `${inner}${serializeValue(item, depth + 1, itemKind)}`).join(",\n")}\n${pad}]`;
  }
  if (value && typeof value === "object") {
    const order = kind === "walk" ? WALK_KEY_ORDER : kind === "stop" ? STOP_KEY_ORDER : null;
    const keys = order ? orderedKeys(value, order) : Object.keys(value).filter((key) => value[key] !== undefined);
    return `{\n${keys.map((key) => `${inner}${JSON.stringify(key)}: ${serializeValue(value[key], depth + 1, key)}`).join(",\n")}\n${pad}}`;
  }
  return JSON.stringify(value);
}

/**
 * The one way data/walks.json is written: fixed key order, two-space indent, routes four points a line.
 * Rewriting an unchanged file reproduces it byte for byte, so a regenerate leaves no diff.
 */
function serializeWalks(doc) {
  return `${serializeValue({ version: doc.version, walks: doc.walks }, 0, null)}\n`;
}

module.exports = {
  WALKS_FILE,
  WALK_TAGS,
  STOP_KINDS,
  TRADITION_LABEL,
  SANITY_BOUNDS,
  walkingMetresPerMinute,
  walkDistanceKm,
  routePieces,
  walkMinutes,
  formatWalkSummary,
  validateWalks,
  loadWalks,
  loadTrails,
  TRAILS_FILE,
  walksForTown,
  publicWalk,
  serializeWalks,
};
