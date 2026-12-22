#!/usr/bin/env node
// Counts everything the app can show on the map, grouped by the same
// high-level filter groups the app's Filter screen uses.
//
// Why Node and not Python like the rest of the report pipeline: a place's
// group is decided by the app's own classification rules (js/categories.js),
// which are tag-driven rather than file-driven -- a church, a school and a
// campsite all live in the same data file, and a plaque can arrive from
// either the folklore data or the historic data. Re-implementing those rules
// in Python would guarantee the report's numbers drifted away from the app's.
// This script loads the real rules instead, so the report can only ever
// report what the app would actually draw.
//
// Usage: node scripts/report/map-inventory.js [--root <dir>] [--pretty]
// Writes the inventory as JSON to stdout. --root points the data lookups at
// a different copy of the data (the report's own tests render against a
// stand-in directory); the classification rules always come from this
// checkout's js/ regardless.

const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const { loadMapReach } = require("../lib/map-reach.js");
const { townForPoint } = require("../../js/towns.js");
const { townCategories, townCategoryLinks } = require("../lib/town-categories.js");

const APP_ROOT = path.join(__dirname, "..", "..");

function dataRoot(argv) {
  const flag = argv.indexOf("--root");
  return flag === -1 ? APP_ROOT : path.resolve(argv[flag + 1]);
}

function loadAppRules() {
  // projectLonLat turns lon/lat into screen-space coordinates for drawing.
  // Counting never looks at the result, so a stub keeps this script free of
  // the whole camera/canvas layer.
  const context = { console, projectLonLat: () => null };
  vm.createContext(context);
  for (const file of ["js/categories.js", "js/normalize.js"]) {
    vm.runInContext(fs.readFileSync(path.join(APP_ROOT, file), "utf8"), context, { filename: file });
  }
  // `const` declarations inside a vm script stay in the context's lexical
  // scope rather than becoming properties of the context object, so the ones
  // this script needs are read back out with an expression.
  return vm.runInContext(
    "({ FILTER_GROUPS, ICON_PATHS, RAIL_CHIP_CHECK, placeLabelFilterKey, buildOsmCategoryTags, normalizeFolkloreLocations, reconcileLinkedLandmarks, extractWaterFeatures, waterHashKey, filterKindEmoji, appIconHtml, townButtonIconName, treeSpeciesIconHtml, normalizeTreeNumber, treeHashKey, treeTagLabel, treeDisplayName, DEFAULT_WALKING_DISTANCE_MINUTES, LANDING_PAGE_WALKING_DISTANCE_MINUTES, DEFAULT_LOCATION, DEFAULT_LOCATION_WALKING_DISTANCE_MINUTES, bearingDegrees, distanceMetres, formatDistance, walkingDistanceToMetres, formatWalkingRadius })",
    context
  );
}

function readJsonIfPresent(root, relativePath) {
  const full = path.join(root, relativePath);
  return fs.existsSync(full) ? JSON.parse(fs.readFileSync(full, "utf8")) : null;
}

const LANDMARK_FILES = [
  "data/local-landmarks-food.geojson",
  "data/local-landmarks-transport.geojson",
  "data/local-landmarks-gates.geojson",
  "data/local-landmarks-facilities.geojson",
  "data/local-landmarks-historic.geojson",
  "data/local-landmarks-tourism.geojson",
  "data/local-landmarks-misc.geojson",
];

// Subfilters whose items are not places in the landmark/folklore sense, so
// they are counted from their own datasets rather than by classifying places.
const TREE_KEY = "trees";
const COW_KEY = "cows";
const WATER_KEY = "ponds_streams";

// The map leaves out a place beyond its reach (js/app.js pruneBeyondMapReach: 5 km past the forest outline), so a count
// that quotes what the map shows leaves it out too. The outline is the data root's own when it has one (a report's
// stand-in root may not), else this checkout's.
function reachFor(root) {
  const own = path.join(root, "data", "epping-forest-land.geojson");
  return loadMapReach(fs.existsSync(own) ? root : APP_ROOT);
}

function loadPlaces(rules, root) {
  const withinReach = reachFor(root);
  const osm = LANDMARK_FILES.flatMap((file) => {
    const data = readJsonIfPresent(root, file);
    return ((data && data.features) || [])
      .filter((feature) => feature.geometry && feature.geometry.type === "Point")
      .filter((feature) => withinReach(feature.geometry.coordinates[0], feature.geometry.coordinates[1]))
      .map((feature) => ({
        ...feature.properties,
        categoryTags: rules.buildOsmCategoryTags(feature.properties),
        // The app's own loader (js/loader.js) sets these the same way; counting
        // ignores them, but the town counts (scripts/lib/towns.js) place a place
        // by them.
        longitude: Number(feature.geometry.coordinates[0]),
        latitude: Number(feature.geometry.coordinates[1]),
      }));
  });
  const folkloreData = readJsonIfPresent(root, "data/epping_forest_folklore_locations.json");
  const folklore = folkloreData
    ? rules.normalizeFolkloreLocations(folkloreData).filter((place) => withinReach(place.longitude, place.latitude))
    : [];
  return rules.reconcileLinkedLandmarks([...osm, ...folklore]);
}

function countTrees(root) {
  const index = readJsonIfPresent(root, "data/trees/index.json");
  if (index && Number.isFinite(index.recordCount)) return index.recordCount;
  const full = readJsonIfPresent(root, "Veteran_Tree_Register.json");
  return full && Array.isArray(full.trees) ? full.trees.length : 0;
}

function loadWater(rules, root) {
  const environment = readJsonIfPresent(root, "data/local-environment.geojson");
  // A water feature beyond the map's reach is not on the map (js/loader.js drops it), so it is not counted.
  const withinReach = reachFor(root);
  return environment ? rules.extractWaterFeatures(environment.features || []).filter((water) => withinReach(water.longitude, water.latitude)) : [];
}

function countWater(rules, root) {
  return loadWater(rules, root).length;
}

function buildInventory(root = APP_ROOT) {
  const rules = loadAppRules();
  return inventoryOf(rules, loadPlaces(rules, root), countTrees(root), countWater(rules, root));
}

/**
 * Each town's own counts, peek text and category pages, for the homepage's town filter:
 * { [slug]: { total, groups, keys, always, tagline, neighbours, pages } } in towns.json order.
 * `pages` is { [category key]: path } for the town category pages the build writes (scripts/lib/town-categories.js).
 * A place or water feature belongs to the first town whose border holds it (js/towns.js townForPoint, as the app lists it),
 * and a town's trees are its stored treeCount, the figure its About page shows.
 */
function buildTownInventories(root = APP_ROOT) {
  const rules = loadAppRules();
  const towns = (readJsonIfPresent(root, "data/towns.json") || readJsonIfPresent(APP_ROOT, "data/towns.json")).towns;
  const places = loadPlaces(rules, root);
  const water = loadWater(rules, root);
  const categories = townCategories(rules);
  const inTown = (town) => (item) => townForPoint(towns, Number(item.longitude), Number(item.latitude)) === town;
  return Object.fromEntries(towns.map((town) => {
    const townPlaces = places.filter(inTown(town));
    const inventory = inventoryOf(rules, townPlaces, town.treeCount, water.filter(inTown(town)).length);
    const byKey = {};
    for (const place of townPlaces) (byKey[rules.placeLabelFilterKey(place)] ||= []).push(place);
    const pages = Object.fromEntries(townCategoryLinks(town.slug, byKey, categories).map(({ category, href }) => [category.key, href]));
    const keys = {};
    const groups = {};
    for (const group of inventory.groups) {
      groups[group.key] = group.count;
      for (const subfilter of group.subfilters) keys[subfilter.key] = subfilter.count;
    }
    const neighbours = town.neighbours.map((slug) => towns.find((other) => other.slug === slug).name);
    return [town.slug, { total: inventory.total, groups, keys, always: inventory.alwaysShown.count, tagline: town.tagline, neighbours, pages }];
  }));
}

function inventoryOf(rules, places, treeCount, waterCount) {
  const fixedCounts = { [TREE_KEY]: treeCount, [WATER_KEY]: waterCount };

  // A place can satisfy more than one subfilter (a historic pub is both), so
  // it is counted under the one filter chip the app lists it under. That keeps
  // the breakdown adding up to the total instead of double-counting. The app's
  // own placeLabelFilterKey decides, rather than a copy of its priority order:
  // that order has a fallback tier (historic, monuments) and a chipless key
  // (blue_plaques reads as Plaques), and a copy that missed them counted all
  // three as zero.
  const claimed = new Map();
  for (const place of places) {
    const key = rules.placeLabelFilterKey(place);
    if (!key) continue;
    claimed.set(key, (claimed.get(key) || 0) + 1);
  }
  const classifiedPlaces = Array.from(claimed.values()).reduce((sum, n) => sum + n, 0);

  // Array.from rather than .map: FILTER_GROUPS belongs to the sandbox the
  // app's rules were loaded into, and arrays derived from it with .map stay
  // sandbox-side, which trips up anything comparing them to ordinary arrays.
  //
  // Events is excluded here, not just left at a zero count: this inventory (and the
  // marketing homepage section built from it) describes the map's static business/landmark
  // presence -- counts a reader can take as a fact about the forest -- and a time-bound event
  // doesn't fit that model. It is never "0 events" the way "0 medical sites" can genuinely be
  // true; it is a category this report doesn't cover at all.
  const groups = Array.from(rules.FILTER_GROUPS.filter((group) => group.key !== "events" && group.key !== "walks"), (group) => {
    const subfilters = Array.from(
      // Cattle are tracked live from the grazing collars rather than stored
      // with the map data, so there is no fixed number to report here.
      group.subfilters.filter((subfilter) => subfilter.key !== COW_KEY),
      (subfilter) => ({
        key: subfilter.key,
        label: subfilter.label,
        count: subfilter.key in fixedCounts ? fixedCounts[subfilter.key] : (claimed.get(subfilter.key) || 0),
      })
    );
    return {
      key: group.key,
      label: group.label,
      count: subfilters.reduce((sum, subfilter) => sum + subfilter.count, 0),
      subfilters,
    };
  });

  const groupedTotal = groups.reduce((sum, group) => sum + group.count, 0);

  // Gates, benches, bins, toilets and the like are always drawn -- they have
  // no filter of their own -- so they would silently vanish from a breakdown
  // built only from the filter groups. Counted separately so the total is
  // honest about everything on the map.
  const alwaysShown = places.length - classifiedPlaces;

  return {
    generatedAt: new Date().toISOString().slice(0, 10),
    total: groupedTotal + alwaysShown,
    groups,
    alwaysShown: { label: "Gates, benches & other facilities", count: alwaysShown },
  };
}

if (require.main === module) {
  const pretty = process.argv.includes("--pretty");
  const inventory = buildInventory(dataRoot(process.argv));
  process.stdout.write(JSON.stringify(inventory, null, pretty ? 2 : 0) + "\n");
}

module.exports = { buildInventory, buildTownInventories, loadAppRules, loadPlaces };
