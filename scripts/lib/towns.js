"use strict";
// Towns: the hand-curated list in data/towns.json (see spec/spec-data-fetching.md, "Towns") and the
// pure helpers the town page generator builds on. No DOM, no network.
//
// File order is precedence. A point inside the border of more than one town belongs to the FIRST
// one in data/towns.json, so the real OpenStreetMap polygons come before the approximate shapes
// that overlap them, and High Beach (a 1.4 km circle, not a parish) comes last so it only claims
// what no parish does.
//
// Counts are never stored: placesByTown() classifies places the way the map inventory does
// (scripts/report/map-inventory.js, via the app's own placeLabelFilterKey), so a town page's
// numbers can only be what the map would show.

const fs = require("node:fs");
const path = require("node:path");

// The point-in-border rules are the browser's own (js/towns.js), so a place is in the same town on the static
// pages as in the app; this file adds the build-only parts (validation, loading, counting).
const { pointInRing, pointInTown, townForPoint } = require("../../js/towns.js");

const APP_ROOT = path.join(__dirname, "..", "..");
const TOWNS_FILE = "data/towns.json";

// Every slug data/towns.json may use. The first nine are live in v1; the rest are planned and stay
// out of the file (and out of the icon registry) until they launch.
const V1_TOWN_SLUGS = [
  "loughton", "epping", "buckhurst-hill", "theydon-bois", "chingford",
  "woodford", "wanstead", "leytonstone", "walthamstow", "high-beach",
];
const LATER_TOWN_SLUGS = ["waltham-abbey", "leyton", "abridge"];
const KNOWN_TOWN_SLUGS = new Set([...V1_TOWN_SLUGS, ...LATER_TOWN_SLUGS]);

const BORDER_QUALITIES = ["osm_polygon", "ons_ward_union", "approximate"];
const MIN_BORDER_VERTICES = 8;

const isNumber = (value) => typeof value === "number" && Number.isFinite(value);
const isLonLat = (pair) => Array.isArray(pair) && pair.length === 2 && isNumber(pair[0]) && isNumber(pair[1])
  && Math.abs(pair[0]) <= 180 && Math.abs(pair[1]) <= 90;

function fail(where, message) {
  throw new Error(`${TOWNS_FILE}: ${where}: ${message}`);
}

/**
 * Throws on any schema violation. `options.iconExists(name)` says whether an icon name is in the
 * registry with a file behind it (loadTowns supplies the real check).
 */
function validateTowns(doc, options = {}) {
  const iconExists = options.iconExists || (() => true);
  const placeIds = options.placeIds || null;
  if (!doc || typeof doc !== "object" || doc.version !== 1) fail("document", "version must be 1");
  if (!Array.isArray(doc.towns) || !doc.towns.length) fail("document", "towns must be a non-empty array");

  const seen = new Set();
  doc.towns.forEach((town, index) => {
    const where = `towns[${index}]${town && town.slug ? ` (${town.slug})` : ""}`;
    if (!town || typeof town !== "object") fail(where, "must be an object");
    if (typeof town.slug !== "string" || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(town.slug)) fail(where, "slug must be lowercase words joined by hyphens");
    if (!KNOWN_TOWN_SLUGS.has(town.slug)) fail(where, `unknown slug "${town.slug}"`);
    if (seen.has(town.slug)) fail(where, `duplicate slug "${town.slug}"`);
    seen.add(town.slug);
    if (typeof town.name !== "string" || !town.name.trim()) fail(where, "name is required");

    const { centre, bounds, border } = town;
    if (!centre || !isNumber(centre.lat) || !isNumber(centre.lon) || !isLonLat([centre.lon, centre.lat])) fail(where, "centre must be {lat, lon}");
    if (!Array.isArray(bounds) || bounds.length !== 4 || !bounds.every(isNumber)) fail(where, "bounds must be [west, south, east, north]");
    const [west, south, east, north] = bounds;
    if (!(west < east && south < north)) fail(where, "bounds must have west < east and south < north");
    if (centre.lon < west || centre.lon > east || centre.lat < south || centre.lat > north) fail(where, "centre is outside bounds");
    // The all-towns map camera frames this box when present (see spec-data-fetching.md), so it is held to the same rules.
    if (town.cameraBounds !== undefined) {
      const cb = town.cameraBounds;
      if (!Array.isArray(cb) || cb.length !== 4 || !cb.every(isNumber)) fail(where, "cameraBounds must be [west, south, east, north]");
      if (!(cb[0] < cb[2] && cb[1] < cb[3])) fail(where, "cameraBounds must have west < east and south < north");
      if (centre.lon < cb[0] || centre.lon > cb[2] || centre.lat < cb[1] || centre.lat > cb[3]) fail(where, "centre is outside cameraBounds");
    }

    if (!Array.isArray(border) || !border.every(isLonLat)) fail(where, "border must be a ring of [lon, lat] pairs");
    const first = border[0];
    const last = border[border.length - 1];
    if (border.length < 2 || first[0] !== last[0] || first[1] !== last[1]) fail(where, "border ring is not closed");
    if (border.length - 1 < MIN_BORDER_VERTICES) fail(where, `border needs at least ${MIN_BORDER_VERTICES} vertices`);
    if (border.some(([lon, lat]) => lon < west || lon > east || lat < south || lat > north)) fail(where, "border reaches outside bounds");
    if (!pointInRing(border, centre.lon, centre.lat)) fail(where, "centre is outside the border");

    if (!BORDER_QUALITIES.includes(town.borderQuality)) fail(where, `borderQuality must be one of ${BORDER_QUALITIES.join(", ")}`);
    // A real boundary is OpenStreetMap data, so its source must carry the licence the attribution depends on.
    if (town.borderQuality === "osm_polygon" && !(typeof town.borderSource === "string" && /ODbL/.test(town.borderSource))) {
      fail(where, "borderSource must name ODbL for an osm_polygon border");
    }
    // A union of ONS wards is official data under the Open Government Licence, so its source must say so.
    if (town.borderQuality === "ons_ward_union" && !(typeof town.borderSource === "string" && /ONS/.test(town.borderSource) && /Open Government Licence/.test(town.borderSource))) {
      fail(where, "borderSource must name ONS and Open Government Licence for an ons_ward_union border");
    }
    // The curated neighbouring places (slugs) the About tab lists; each must be another town in this file.
    if (!Array.isArray(town.neighbours) || !town.neighbours.every((slug) => typeof slug === "string" && slug !== town.slug && doc.towns.some((other) => other && other.slug === slug))) fail(where, "neighbours must be an array of other town slugs");
    if (town.treeCount !== undefined && !(Number.isInteger(town.treeCount) && town.treeCount >= 0)) fail(where, "treeCount must be a whole number (npm run sync:tree-counts)");
    if (typeof town.parish !== "boolean") fail(where, "parish must be true or false");

    for (const field of ["icon", "signpost"]) {
      const value = town[field];
      if (value === null) continue;
      if (typeof value !== "string" || !value) fail(where, `${field} must be an icon name or null`);
      if (!iconExists(value)) fail(where, `${field} "${value}" has no icon file`);
    }

    // The tagline: a short line (up to six words) under the town's name in its row and its panel header.
    if (typeof town.tagline !== "string" || !town.tagline.trim() || town.tagline.trim().split(/\s+/).length > 6) fail(where, "tagline must be a short line of at most six words");

    // The royal fact on the About tab (optional): one sentence naming the monarch, and the icon for their portrait (or null for the crown).
    if (town.royal !== undefined && town.royal !== null) {
      const { royal } = town;
      if (typeof royal.fact !== "string" || !royal.fact.trim()) fail(where, "royal must have a fact");
      if (typeof royal.monarch !== "string" || !royal.monarch.trim()) fail(where, "royal must name the monarch");
      if (royal.figure !== undefined && (typeof royal.figure !== "string" || !royal.figure.trim())) fail(where, "royal figure must be a non-empty string (the year shown as a chip inside the sentence) when present");
      if (royal.figure !== undefined && !royal.fact.includes(royal.figure)) fail(where, "royal figure must appear in the fact");
      if (royal.icon !== null && royal.icon !== undefined && (typeof royal.icon !== "string" || !iconExists(royal.icon))) fail(where, `royal icon "${royal.icon}" has no icon file`);
    }

    if (town.story !== null) {
      const { story } = town;
      if (!story || typeof story.text !== "string" || !story.text.trim()) fail(where, "story must be null or have text");
      if (!Array.isArray(story.sources) || !story.sources.length) fail(where, "story needs at least one source");
      for (const source of story.sources) {
        if (!source || typeof source.label !== "string" || !source.label.trim()
          || typeof source.url !== "string" || !/^https:\/\//.test(source.url)) {
          fail(where, "each story source needs a label and an https url");
        }
      }
      // Places the story names (optional): each `text` appears in the story and each `id` is a real place, so the link works.
      if (story.links !== undefined) {
        if (!Array.isArray(story.links)) fail(where, "story links must be an array");
        for (const link of story.links) {
          if (!link || typeof link.text !== "string" || !link.text || !story.text.includes(link.text)) fail(where, `story link text "${link && link.text}" is not in the story`);
          if (typeof link.id !== "string" || !link.id || (placeIds && !placeIds.has(link.id))) fail(where, `story link "${link.text}" names no known place id "${link && link.id}"`);
        }
      }
    }
  });
  return doc;
}

let appIconPaths = null;

/** The app's icon registry (ICON_PATHS in js/categories.js): icon name -> file, relative to the app root. */
function loadIconPaths() {
  if (!appIconPaths) appIconPaths = require("../report/map-inventory.js").loadAppRules().ICON_PATHS;
  return appIconPaths;
}

/**
 * Reads and validates data/towns.json. A town's `icon`/`signpost` is a registry name (js/categories.js
 * ICON_PATHS) or null; the generator falls back to a generic icon for null.
 */
function loadTowns(root = APP_ROOT) {
  const doc = JSON.parse(fs.readFileSync(path.join(root, TOWNS_FILE), "utf8"));
  const iconExists = (name) => {
    const file = loadIconPaths()[name];
    return Boolean(file) && fs.existsSync(path.join(root, file));
  };
  // A root with no place data (a test's cut-down copy) has nothing to check the links against.
  const hasLinks = doc.towns.some((town) => town && town.story && town.story.links);
  const mapInventory = hasLinks ? require("../report/map-inventory.js") : null;
  const ids = mapInventory ? new Set(mapInventory.loadPlaces(mapInventory.loadAppRules(), root).map((place) => String(place.id))) : null;
  const placeIds = ids && ids.size ? ids : null;
  return validateTowns(doc, { iconExists, placeIds }).towns;
}

/**
 * Splits places into towns and, within a town, by the filter chip the app lists each under
 * (placeLabelFilterKey, as scripts/report/map-inventory.js does). Returns
 * { [slug]: { [filterKey]: place[] } } with a key only when the town has places for it, so a town
 * page can list exactly the categories that exist. Places the app never lists under a chip (gates,
 * benches), places with no usable coordinates and places outside every town are left out.
 * Trees, ponds and cows are separate datasets, not places, and are not counted here.
 */
function placesByTown(towns, places, placeKey) {
  const result = Object.fromEntries(towns.map((town) => [town.slug, {}]));
  for (const place of places) {
    const key = placeKey(place);
    if (!key) continue;
    const town = townForPoint(towns, Number(place.longitude), Number(place.latitude));
    if (!town) continue;
    (result[town.slug][key] ||= []).push(place);
  }
  return result;
}

/** { [slug]: { [filterKey]: count } } from placesByTown(); never stored, always recomputed. */
function countTownPlaces(grouped) {
  return Object.fromEntries(Object.entries(grouped).map(([slug, byKey]) => [
    slug,
    Object.fromEntries(Object.entries(byKey).map(([key, list]) => [key, list.length])),
  ]));
}

/** Loads the towns and the app's places and returns both groupings, the way the inventory builds places. */
function loadTownPlaces(root = APP_ROOT) {
  const { loadAppRules, loadPlaces } = require("../report/map-inventory.js");
  const rules = loadAppRules();
  const towns = loadTowns(root);
  const grouped = placesByTown(towns, loadPlaces(rules, root), (place) => rules.placeLabelFilterKey(place));
  return { towns, grouped, counts: countTownPlaces(grouped), rules };
}

module.exports = {
  TOWNS_FILE,
  V1_TOWN_SLUGS,
  LATER_TOWN_SLUGS,
  BORDER_QUALITIES,
  pointInRing,
  pointInTown,
  townForPoint,
  validateTowns,
  loadTowns,
  placesByTown,
  countTownPlaces,
  loadTownPlaces,
};
