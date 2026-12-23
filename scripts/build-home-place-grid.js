#!/usr/bin/env node
"use strict";

/**
 * Bakes the places the homepage "What's on the map" teaser counts into a compact spatial grid
 * (assets/home/place-grid.json), so the teaser can total what is inside the map's visible bounds
 * without shipping every place to a marketing page.
 *
 * It classifies exactly as scripts/report/map-inventory.js does (the app's own placeLabelFilterKey;
 * places no filter claims are "always" facilities; trees from the tree register; water from the
 * environment data), so summing a key over every cell equals that key's figure in the homepage
 * inventory. Trees with no coordinates cannot be put in a cell: they are listed under `unplaced`
 * and counted only when the bounds take in the whole grid (assets/home/place-grid-count.js).
 *
 * Cell size: 0.001 degrees of latitude (about 111 m) by the same distance in longitude
 * (0.001 / cos(51.65 degrees)). A town-sized view is then accurate to well under a percent at its
 * edges (the count is only approximate within one 111 m cell), and the file stays tiny: about 24 KB
 * raw and 7 KB gzipped, against a 150 KB budget asserted in test/home-place-grid.test.js. Each key
 * stores only its non-empty cells, as [cellIndexDelta, count, ...].
 *
 * Usage:
 *   node scripts/build-home-place-grid.js            # write assets/home/place-grid.json
 *   node scripts/build-home-place-grid.js --check    # exit 1 when the committed file is stale
 */

const fs = require("node:fs");
const path = require("node:path");

const { loadAppRules, loadPlaces } = require("./report/map-inventory.js");
const { loadMapReach } = require("./lib/map-reach.js");

const ROOT = path.join(__dirname, "..");
const OUTPUT = path.join(ROOT, "assets", "home", "place-grid.json");
const CELL_LAT = 0.001;
const CELL_LON = Number((CELL_LAT / Math.cos((51.65 * Math.PI) / 180)).toFixed(6));
const EXCLUDED_GROUPS = new Set(["events", "walks"]);
const EXCLUDED_KEYS = new Set(["cows"]);

function readJson(root, relative) {
  const full = path.join(root, relative);
  return fs.existsSync(full) ? JSON.parse(fs.readFileSync(full, "utf8")) : null;
}

/** Every counted item as { key, lat, lon } (lat/lon null when it has none), plus the key -> group map. */
function collectItems(root = ROOT) {
  const rules = loadAppRules();
  const groups = {};
  const keys = [];
  for (const group of rules.FILTER_GROUPS) {
    if (EXCLUDED_GROUPS.has(group.key)) continue;
    for (const sub of group.subfilters) {
      if (EXCLUDED_KEYS.has(sub.key)) continue;
      keys.push(sub.key);
      groups[sub.key] = group.key;
    }
  }
  keys.push("always");
  groups.always = "always";

  const items = [];
  for (const place of loadPlaces(rules, root)) {
    items.push({ key: rules.placeLabelFilterKey(place) || "always", lat: Number(place.latitude), lon: Number(place.longitude) });
  }

  const environment = readJson(root, "data/local-environment.geojson");
  const reach = loadMapReach(fs.existsSync(path.join(root, "data", "epping-forest-land.geojson")) ? root : ROOT);
  if (environment) {
    for (const water of rules.extractWaterFeatures(environment.features || [])) {
      if (reach(water.longitude, water.latitude)) items.push({ key: "ponds_streams", lat: Number(water.latitude), lon: Number(water.longitude) });
    }
  }

  const index = readJson(root, "data/trees/index.json");
  for (const chunk of (index && index.chunks) || []) {
    const data = readJson(root, chunk.url);
    for (const tree of (data && data.trees) || []) {
      const wgs = tree.location && tree.location.wgs84;
      const lat = wgs && Number(wgs.latitude);
      const lon = wgs && Number(wgs.longitude);
      items.push({ key: "trees", lat: wgs && wgs.latitude != null ? lat : null, lon: wgs && wgs.longitude != null ? lon : null });
    }
  }
  return { items, keys, groups };
}

function buildGrid(root = ROOT) {
  const { items, keys, groups } = collectItems(root);
  const placed = items.filter((item) => Number.isFinite(item.lat) && Number.isFinite(item.lon) && !(item.lat === 0 && item.lon === 0));
  const placedItems = new Set(placed);
  const unplaced = {};
  for (const item of items) if (!placedItems.has(item)) unplaced[item.key] = (unplaced[item.key] || 0) + 1;

  const round = (n) => Number(n.toFixed(6));
  const south = round(Math.min(...placed.map((i) => i.lat)));
  const north = round(Math.max(...placed.map((i) => i.lat)));
  const west = round(Math.min(...placed.map((i) => i.lon)));
  const east = round(Math.max(...placed.map((i) => i.lon)));
  const cols = Math.floor((east - west) / CELL_LON) + 1;

  const perKey = Object.fromEntries(keys.map((key) => [key, new Map()]));
  for (const item of placed) {
    const row = Math.floor((item.lat - south) / CELL_LAT);
    const col = Math.floor((item.lon - west) / CELL_LON);
    const cells = perKey[item.key];
    cells.set(row * cols + col, (cells.get(row * cols + col) || 0) + 1);
  }
  const cells = {};
  for (const key of keys) {
    const flat = [];
    let previous = 0;
    for (const [index, count] of [...perKey[key]].sort((a, b) => a[0] - b[0])) {
      flat.push(index - previous, count);
      previous = index;
    }
    cells[key] = flat;
  }
  const sortedUnplaced = Object.fromEntries(keys.filter((key) => unplaced[key]).map((key) => [key, unplaced[key]]));
  return {
    version: 1,
    bounds: { south, west, north, east },
    cellLat: CELL_LAT,
    cellLon: CELL_LON,
    cols,
    keys,
    groups,
    unplaced: sortedUnplaced,
    cells,
  };
}

function render(grid) {
  return `${JSON.stringify(grid)}\n`;
}

/** Writes the grid, or with check reports whether the committed file differs. Returns { stale }. */
function sync({ check = false, root = ROOT, output = OUTPUT } = {}) {
  const wanted = render(buildGrid(root));
  const current = fs.existsSync(output) ? fs.readFileSync(output, "utf8") : null;
  const stale = current !== wanted;
  if (stale && !check) fs.writeFileSync(output, wanted);
  return { stale, bytes: Buffer.byteLength(wanted) };
}

module.exports = { buildGrid, collectItems, render, sync, OUTPUT, CELL_LAT, CELL_LON };

if (require.main === module) {
  const check = process.argv.includes("--check");
  const { stale, bytes } = sync({ check });
  if (stale && check) {
    console.error("assets/home/place-grid.json is out of date. Run: node scripts/build-home-place-grid.js");
    process.exit(1);
  }
  console.log(stale ? `Wrote assets/home/place-grid.json (${bytes} bytes)` : "assets/home/place-grid.json is up to date.");
}
