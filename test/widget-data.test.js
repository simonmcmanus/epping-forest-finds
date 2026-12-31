"use strict";
// The data file the iPhone "Around you" widget reads (spec/spec-native.md "iPhone widgets"), built from the real datasets.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const { build } = require("../native/scripts/build-widget-data.js");

const out = fs.mkdtempSync(path.join(os.tmpdir(), "widget-data-"));
const result = build({ out });
const data = JSON.parse(fs.readFileSync(path.join(out, "widget-data.json"), "utf8"));
const item = (name) => data.items.find((entry) => entry.name === name);
const readOut = (file) => JSON.parse(fs.readFileSync(path.join(out, file), "utf8"));
const tiles = (data.treeCells || []).map((cell) => ({ cell, items: readOut(`trees/${cell}.json`).items }));
const trees = tiles.flatMap((tile) => tile.items);

test("the widget knows a town's places by the same key the visit history records", () => {
  const boot = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "boot-places.json"), "utf8")).places;
  const source = boot.find((place) => place.name === "Blue Plaque: Lopping Hall");
  const hall = item("Blue Plaque: Lopping Hall");
  assert.equal(hall.key, `id:${source.id}`);
  assert.equal(hall.kind, "place");
  assert.equal(hall.filter, "plaques");
  assert.equal(new URL(hall.path, "https://x.test").pathname, "/nearby");
  assert.equal(new URLSearchParams(hall.path.split("#")[1]).get("place"), hall.key);
  assert.ok(hall.story.length > 0 && source.plaqueDetails.inscription.startsWith(hall.story), "the plaque's own words");
});

test("veteran trees carry the visit-history key, tag number and a link that opens that tree", () => {
  assert.equal(data.items.filter((entry) => entry.kind === "tree").length, 0, "the core file holds places only");
  const register = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "trees", "index.json"), "utf8"));
  assert.ok(trees.length > 0.9 * register.recordCount);
  const tree = trees.find((entry) => entry.key === "tree:r5750");
  assert.equal(tree.filter, "trees");
  assert.equal(tree.name, "Common Beech");
  assert.equal(tree.tag, 6369);
  assert.equal(tree.icon, "icons/tree-common-beech.png");
  assert.equal(tree.path, "/nearby#tree=r5750");
  const all = [...data.items, ...trees];
  assert.equal(new Set(all.map((entry) => entry.key)).size, all.length, "no two items share a key");
});

test("stations, ponds and pubs are listed; live layers (events, cows) are not", () => {
  const station = data.items.find((entry) => entry.name === "Buckhurst Hill" && entry.station);
  assert.equal(station.filter, "underground");
  const filters = new Set(data.items.map((entry) => entry.filter));
  for (const key of ["pubs", "ponds_streams", "underground", "cafes"]) assert.ok(filters.has(key), key);
  assert.ok(!filters.has("events") && !filters.has("cows"));
});

test("a walk card has its length, time, coins, badge, link and stops", () => {
  const walk = data.walks.find((entry) => entry.id === "save-the-forest");
  const checkpoints = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "walk-checkpoints.json"), "utf8")).checkpoints;
  assert.equal(walk.town, "loughton");
  assert.equal(walk.km, 3.09);
  assert.equal(walk.minutes, 37); // 3.09 km at the app's 5 km/h
  assert.equal(walk.coins, checkpoints.filter((cp) => cp.walk === walk.id && cp.feature.type === "veteran-tree").length);
  assert.ok(walk.coins > 0);
  assert.equal(walk.path, "/walks/save-the-forest");
  assert.equal(walk.stops[0].name, "Lopping Hall");
  assert.equal(walk.stops.length, 3);
  for (const entry of data.walks) assert.ok(entry.km > 0 && entry.minutes > 0, entry.id);
});

test("towns and forest come with borders, and every picture referenced is in the folder", () => {
  assert.equal(data.schema, 1);
  assert.equal(data.towns.length, 12);
  const loughton = data.towns.find((town) => town.slug === "loughton");
  assert.ok(loughton.polygons[0].length > 20);
  assert.ok(data.forest.polygons.length > 0 && data.forest.polygons[0][0].length === 2);
  const referenced = [...data.towns.map((t) => t.badge), ...data.items.map((i) => i.icon), ...trees.map((i) => i.icon), ...data.walks.map((w) => w.badge),
    "icons/coin.png", "icons/walking-large.png", "icons/stories.png", "icons/walk-start.png",
    ...["seedling", "sapling", "woodward", "warden", "verderer", "conservator", "master-of-the-forest"].map((id) => `icons/level-${id}.png`)];
  for (const file of new Set(referenced)) assert.ok(fs.statSync(path.join(out, file)).size > 0, file);
});

test("the same data builds byte for byte the same file, with coordinates to 6 decimal places", () => {
  const again = fs.mkdtempSync(path.join(os.tmpdir(), "widget-data-"));
  build({ out: again });
  const first = fs.readFileSync(path.join(out, "widget-data.json"), "utf8");
  assert.equal(fs.readFileSync(path.join(again, "widget-data.json"), "utf8"), first);
  assert.ok(!/\.\d{7,}/.test(first.replace(/"story":"(?:[^"\\]|\\.)*"/g, "")), "no coordinate is finer than 6 places");
  assert.deepEqual(fs.readdirSync(path.join(again, "trees")).sort(), fs.readdirSync(path.join(out, "trees")).sort());
  for (const file of fs.readdirSync(path.join(out, "trees"))) {
    assert.equal(fs.readFileSync(path.join(again, "trees", file), "utf8"), fs.readFileSync(path.join(out, "trees", file), "utf8"), file);
  }
});

test("the Android app is given byte for byte the same widget files as the iPhone", () => {
  const iPhone = fs.mkdtempSync(path.join(os.tmpdir(), "widget-data-ios-"));
  const android = fs.mkdtempSync(path.join(os.tmpdir(), "widget-data-android-"));
  build({ out: iPhone, androidOut: android });
  const files = (dir) => fs.readdirSync(dir, { recursive: true }).filter((file) => fs.statSync(path.join(dir, file)).isFile()).sort();
  assert.ok(files(iPhone).includes("widget-data.json"));
  assert.deepEqual(files(android), files(iPhone));
  for (const file of files(iPhone)) assert.ok(fs.readFileSync(path.join(android, file)).equals(fs.readFileSync(path.join(iPhone, file))), file);
});

test("the widget only has to hold a small core file and a few small tree tiles in memory", () => {
  assert.ok(result.bytes < 2 * 1024 * 1024, `core file ${result.bytes} bytes`);
  assert.deepEqual(data.treeCells, [...data.treeCells].sort());
  assert.deepEqual(data.treeCells.map((cell) => `${cell}.json`).sort(), fs.readdirSync(path.join(out, "trees")).sort());
  for (const { cell, items } of tiles) {
    assert.ok(items.length > 0, cell);
    for (const tree of items) assert.equal(`${Math.floor(tree.lat * 100)}_${Math.floor(tree.lon * 100)}`, cell, tree.key);
    assert.ok(fs.statSync(path.join(out, "trees", `${cell}.json`)).size < 1024 * 1024, cell);
  }
});

test("visited veteran trees can be counted by town without loading a tile", () => {
  const towns = require("../data/towns.json").towns;
  assert.deepEqual(Object.keys(data.treeTowns), towns.map((town) => town.slug));
  const { townForPoint } = require("../js/towns.js");
  const tree = trees.find((entry) => townForPoint(towns, entry.lon, entry.lat));
  const slug = townForPoint(towns, tree.lon, tree.lat).slug;
  assert.ok(data.treeTowns[slug].includes(Number(tree.key.slice("tree:r".length))));
  const listed = Object.values(data.treeTowns).flat();
  assert.equal(listed.length, new Set(listed).size, "a tree counts for one town");
  assert.equal(listed.length, trees.filter((entry) => townForPoint(towns, entry.lon, entry.lat)).length);
});

test("a walk lists the veteran-tree checkpoints that pay a coin", () => {
  const all = require("../data/walk-checkpoints.json").checkpoints;
  for (const walk of data.walks) assert.equal(walk.checkpoints.length, walk.coins, walk.id);
  const walk = data.walks.find((entry) => entry.id === "save-the-forest");
  const source = all.filter((cp) => cp.walk === walk.id && cp.feature.type === "veteran-tree").sort((a, b) => a.order - b.order);
  assert.deepEqual(walk.checkpoints, source.map((cp) => ({ name: cp.feature.name, lat: cp.lat, lon: cp.lon, key: `tree:r${cp.feature.recordNumber}` })));
});

test("Central line stations say so, and other stations claim no line", () => {
  for (const name of ["Epping", "Theydon Bois", "Debden", "Loughton", "Buckhurst Hill", "Roding Valley", "South Woodford", "Snaresbrook", "Woodford", "Wanstead", "Leytonstone", "Leyton"]) {
    assert.equal(data.items.find((entry) => entry.station && entry.name === name).line, "Central line", name);
  }
  for (const name of ["Chingford", "Wanstead Park", "Leytonstone High Road"]) {
    assert.equal(data.items.find((entry) => entry.station && entry.name === name).line, undefined, name);
  }
});

// The lock screen's nearby card draws a find with icons/<slug>.png from this folder, whichever place it is (spec-native.md "Nearby on the lock screen").
test("every picture the lock screen card can name for a place is in the folder", () => {
  const vm = require("vm");
  const context = { console, window: { addEventListener() {} }, document: { addEventListener() {} } };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js", "categories.js"), "utf8"), context);
  const app = vm.runInContext("({ FILTER_SUBFILTERS, placeIconSlug, filterKindIconSlug, placeLabelFilterKey })", context);
  // The filters the card lists places under, and the tags a place can be pinned by.
  const chips = app.FILTER_SUBFILTERS.map((filter) => filter.key).filter((key) => !["trees", "walks", "cows", "events"].includes(key));
  const tags = ["gate", "bench", "toilets", "drinking_water", "information", "bicycle_parking", "memorial", "monument", "picnic_site", "viewpoint",
    "telephone", "archaeological_site", "museum", "camp_site", "dry_cleaning", "taxi", "alcohol", "chemist", "theatre", "cinema", "arts_centre",
    "library", "community_centre"];
  const slugs = new Set(chips.map((key) => app.filterKindIconSlug(key)));
  for (const tag of tags) slugs.add(app.placeIconSlug({ name: "x", tags: [tag], category: tag }));
  for (const key of ["blue_plaques", "royal", "celebrity_association", "science", "politics", "theatre", "social_history"]) slugs.add(app.filterKindIconSlug(key));
  slugs.delete(null);
  const missing = [...slugs].filter((slug) => !fs.existsSync(path.join(out, "icons", `${slug}.png`)));
  assert.deepEqual(missing, []);
  assert.ok(chips.every((key) => app.filterKindIconSlug(key)), "a find always names a picture");
});

// The app lists a place under every filter it matches (matchesPlaceFilter), so the widget is told all of them.
test("each place carries every filter chip the app would list it under", () => {
  const vm = require("vm");
  const context = { console, window: { addEventListener() {} }, document: { addEventListener() {} } };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js", "categories.js"), "utf8"), context);
  const app = vm.runInContext("({ FILTER_SUBFILTERS, matchesPlaceFilter })", context);
  const chips = app.FILTER_SUBFILTERS.map((filter) => filter.key).filter((key) => !["trees", "walks", "cows", "events"].includes(key));
  const boot = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "boot-places.json"), "utf8")).places;
  const byKey = new Map(data.items.map((entry) => [entry.key, entry]));
  let several = 0;
  for (const place of boot) {
    const entry = byKey.get(`id:${place.id}`);
    if (!entry) continue;
    const listed = [entry.filter, ...(entry.also || [])];
    assert.deepEqual([...listed].sort(), [...chips].filter((key) => app.matchesPlaceFilter(place, key)).sort(), entry.name);
    if (entry.also) several += 1;
  }
  assert.ok(several > 0);
});

// The destination states draw the picture the app names for the place picked (js/watch-destination.js watchIconKey).
test("every picture a picked place can be drawn with is in the folder", () => {
  const vm = require("vm");
  const context = { console, URLSearchParams, projectLonLat: () => null, window: { addEventListener() {}, location: { pathname: "/" } }, document: { addEventListener() {} } };
  vm.createContext(context);
  for (const file of ["js/categories.js", "js/normalize.js", "js/router-rules.js", "js/inspector.js", "js/town-trees.js", "js/watch-destination.js"]) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, file), "utf8"), context, { filename: file });
  }
  const app = vm.runInContext(`({ watchIconKey, filterKindIconSlug, townSpecies: TOWN_TREE_SPECIES_ICONS, species: TREE_SPECIES_ICON_TOKENS,
    filters: [...PLACE_FILTER_PRIORITY, ...PLACE_FILTER_TOPIC_PRIORITY, ...PLACE_FILTER_FALLBACK_PRIORITY] })`, context);
  const keys = new Set(["tree", "pin"]);
  const add = (type, item) => keys.add(app.watchIconKey(type, item));
  for (const type of ["cow", "water", "path", "road", "walkstop"]) add(type, {});
  add("environment", { properties: { railway: "rail" } });
  for (const { tokens } of app.species) add("tree", { commonName: tokens[0] });
  for (const [, slug] of app.townSpecies) keys.add(slug);
  for (const filter of app.filters) keys.add(app.filterKindIconSlug(filter));
  for (const place of require("../scripts/generate-boot-places.js").buildBootPlaces(ROOT).places) add("landmark", place);
  const missing = [...keys].filter((key) => key && !fs.existsSync(path.join(out, "icons", `${key}.png`)));
  assert.deepEqual(missing, []);
});

// What js/watch-destination.js guideDestination can name, which the Android widget and lock screen draw from this folder.
test("every picture the app can name for the destination is in the folder", () => {
  const vm = require("vm");
  const context = { console, URLSearchParams, projectLonLat: () => null, window: { addEventListener() {}, location: { pathname: "/" } }, document: { addEventListener() {} } };
  vm.createContext(context);
  for (const file of ["js/categories.js", "js/normalize.js", "js/router-rules.js", "js/inspector.js", "js/watch-destination.js"]) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, file), "utf8"), context, { filename: file });
  }
  const guideIconSlug = vm.runInContext("guideIconSlug", context);
  const slugs = new Set(["tree", "town-tree", "cow", "water", "walkstop", "path", "road", "environment"].map((type) => guideIconSlug(type, {})));
  for (const place of require("../scripts/generate-boot-places.js").buildBootPlaces(ROOT).places) slugs.add(guideIconSlug("landmark", place));
  const missing = [...slugs].filter((slug) => !slug || !fs.existsSync(path.join(out, "icons", `${slug}.png`)));
  assert.deepEqual(missing, []);
});
