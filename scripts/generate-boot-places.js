#!/usr/bin/env node
"use strict";

/**
 * Regenerates data/boot-places.json -- the one compact, pre-normalised "first-screen places" file.
 *
 * The places list used to wait for seven landmark GeoJSON files (5.4 MB), business-slugs.json and the folklore
 * file, then categorise, tag and reconcile every place on the main thread of every visit. This file holds the
 * result of that work, so js/loader.js turns it into state.landmarks with one projection per place
 * (spec/spec-data-fetching.md "First-screen places file"). The classification is not re-implemented here: the
 * app's own js/categories.js and js/normalize.js run in a vm, so the file can never disagree with the app.
 *
 * What is baked in: OSM landmarks (category tags, plaque properties, business metadata from business-slugs.json and plaque-slugs.json),
 * normalised folklore places, and the reconcile step that merges a folklore place into its OSM place. Events are
 * not (they depend on today's date) and stay a runtime fetch. Null properties and the OSM bookkeeping nothing
 * reads (distance-to-boundary, osmType) are dropped; coordinates are rounded to 6 decimal places (about 0.1 m).
 * `sources` holds the SHA-256 of every file the places were built from, so the loader can tell when they changed, and
 * `canonicalSources` the SHA-256 of each file's canonical text (parsed, coordinates rounded, re-serialised), which the native
 * app's re-serialised copies of the same data still match (js/loader.js bootPlacesAreCurrent).
 *
 * Run after any change to the landmark, folklore or business-slugs data: `npm run regen:boot-places`
 * (after `regen:business-slugs`). test/boot-places.test.js fails the build when the committed file is stale.
 */

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const APP_ROOT = path.join(__dirname, "..");
const OUTPUT_PATH = path.join(APP_ROOT, "data", "boot-places.json");
const VERSION = 1;

const LANDMARK_FILES = [
  "data/local-landmarks-food.geojson",
  "data/local-landmarks-transport.geojson",
  "data/local-landmarks-gates.geojson",
  "data/local-landmarks-facilities.geojson",
  "data/local-landmarks-historic.geojson",
  "data/local-landmarks-tourism.geojson",
  "data/local-landmarks-misc.geojson",
];
const FOLKLORE_FILE = "data/epping_forest_folklore_locations.json";
const BUSINESS_FILE = "data/business-slugs.json";
const PLAQUE_FILE = "data/plaque-slugs.json";
const SOURCE_FILES = [...LANDMARK_FILES, FOLKLORE_FILE, BUSINESS_FILE, PLAQUE_FILE];

// Properties the app never reads (js/ has no reference) and that only inflate the file.
const DROPPED_OSM_PROPERTIES = new Set(["osmType", "distanceToForestBoundaryMetres", "distanceLimitFromForestBoundaryMetres"]);

// The app's own rules, run in a vm: categories and normalisation, plus the loader's place builders and file check (js/loader.js
// defines them at the top level; its boot-time wiring only needs a window to attach listeners to).
function loadAppRules(root) {
  const context = { console, projectLonLat: () => null, window: { addEventListener() {} }, document: { addEventListener() {} } };
  vm.createContext(context);
  for (const file of ["js/categories.js", "js/normalize.js", "js/loader.js"]) {
    vm.runInContext(fs.readFileSync(path.join(root, file), "utf8"), context, { filename: file });
  }
  return vm.runInContext(
    "({ reconcileLinkedLandmarks, businessForPlace, normalizeOsmLandmarks, normalizeFolklorePlaces, canonicalDataText, pageSlugFields, businessIndexEntries })",
    context
  );
}

function readJson(root, relativePath) {
  return JSON.parse(fs.readFileSync(path.join(root, relativePath), "utf8"));
}

function round6(value) {
  return Math.round(value * 1e6) / 1e6;
}

// The record as the loader builds it, minus what the page can recompute (`point`) or never reads (nulls).
function compact(place) {
  const out = {};
  for (const [key, value] of Object.entries(place)) {
    if (key === "point" || value === null || value === undefined || DROPPED_OSM_PROPERTIES.has(key)) continue;
    out[key] = key === "latitude" || key === "longitude" ? round6(value) : value;
  }
  return out;
}

function buildBootPlaces(root = APP_ROOT) {
  const rules = loadAppRules(root);
  const businessById = new Map();
  for (const entry of rules.businessIndexEntries(readJson(root, BUSINESS_FILE), readJson(root, PLAQUE_FILE))) businessById.set(entry.id, entry);

  // The loader's own builders, in the same order as its source path.
  const businessFor = (place) => rules.businessForPlace(businessById, place);
  const sources = [];
  for (const file of LANDMARK_FILES) sources.push(...rules.normalizeOsmLandmarks(readJson(root, file), businessFor));
  sources.push(...rules.normalizeFolklorePlaces(readJson(root, FOLKLORE_FILE), businessFor));

  const places = rules.reconcileLinkedLandmarks(sources).map((place) => {
    const business = businessFor(place);
    return compact(business
      ? { ...place, ...rules.pageSlugFields(business), verifiedAt: business.verifiedAt || null, businessAddress: business.address || null, royal: business.royal || place.royal || null }
      : place);
  });

  const sha256 = (data) => crypto.createHash("sha256").update(data).digest("hex");
  const hashes = {};
  const canonicalHashes = {};
  for (const file of SOURCE_FILES) {
    const bytes = fs.readFileSync(path.join(root, file));
    hashes[file] = sha256(bytes);
    canonicalHashes[file] = sha256(rules.canonicalDataText(bytes.toString("utf8")));
  }
  return { version: VERSION, sources: hashes, canonicalSources: canonicalHashes, count: places.length, places };
}

// One place per line: a data change shows as a line diff, and the file stays close to minified size.
function serializeBootPlaces(data) {
  const head = JSON.stringify({ version: data.version, sources: data.sources, canonicalSources: data.canonicalSources, count: data.count });
  return `${head.slice(0, -1)},"places":[\n${data.places.map((place) => JSON.stringify(place)).join(",\n")}\n]}\n`;
}

function main() {
  const text = serializeBootPlaces(buildBootPlaces());
  fs.writeFileSync(OUTPUT_PATH, text);
  console.log(`Wrote ${path.relative(APP_ROOT, OUTPUT_PATH)} (${(text.length / 1024).toFixed(0)} KB)`);
}

if (require.main === module) main();

module.exports = { buildBootPlaces, serializeBootPlaces, OUTPUT_PATH, SOURCE_FILES, VERSION };
