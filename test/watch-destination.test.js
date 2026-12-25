"use strict";
// The place picked on the iPhone, on the Apple Watch (spec/spec-native.md "Apple Watch"): the Watch's rules
// (native/ios/App/ForestWatch/DestinationLogic.swift), compiled with swiftc and run through native/test-destination/main.swift,
// and a picture in the Watch's asset catalog for every icon the iPhone can name. Set SWIFTC to a compiler that is not on PATH.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const { execFileSync, spawnSync } = require("node:child_process");

const ROOT = path.join(__dirname, "..");
const APP = path.join(ROOT, "native", "ios", "App");
const SWIFTC = process.env.SWIFTC || "swiftc";
const missing = !process.env.SWIFTC && spawnSync(SWIFTC, ["--version"]).error;
// CI (GitHub's Ubuntu runners ship Swift) must run these: there a missing compiler fails instead of skipping.
const skip = missing && !process.env.CI ? "no Swift compiler: set SWIFTC or put swiftc on PATH" : false;

const CATALOG = path.join(APP, "ForestWatch", "Assets.xcassets");
const imagesets = new Map(fs.readdirSync(CATALOG, { recursive: true }).filter((file) => file.endsWith(".imageset"))
  .map((dir) => [path.basename(dir, ".imageset"), path.join(CATALOG, dir)]));

// Every icon key js/watch-destination.js can send, got by giving it each kind of thing the app's own rules tell apart.
function sendableIconKeys() {
  const context = { console, URLSearchParams, projectLonLat: () => null, window: { addEventListener() {}, location: { pathname: "/" } }, document: { addEventListener() {} } };
  vm.createContext(context);
  for (const file of ["js/categories.js", "js/normalize.js", "js/router-rules.js", "js/inspector.js", "js/town-trees.js", "js/watch-destination.js"]) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, file), "utf8"), context, { filename: file });
  }
  const { watchIconKey, filterKindIconSlug, landmarkIconSlug, townSpecies, filters, speciesTokens } = vm.runInContext(`({ watchIconKey,
    filterKindIconSlug, landmarkIconSlug, townSpecies: TOWN_TREE_SPECIES_ICONS, speciesTokens: TREE_SPECIES_ICON_TOKENS,
    filters: [...PLACE_FILTER_PRIORITY, ...PLACE_FILTER_TOPIC_PRIORITY, ...PLACE_FILTER_FALLBACK_PRIORITY] })`, context);
  const keys = new Set(["tree"]);
  const add = (type, item) => keys.add(watchIconKey(type, item));
  for (const type of ["cow", "water", "path", "road", "walkstop"]) add(type, {});
  add("environment", { properties: {} });
  add("environment", { properties: { railway: "rail" } });
  for (const { tokens } of speciesTokens) add("tree", { commonName: tokens[0] });
  for (const [, slug] of townSpecies) keys.add(slug);
  for (const filter of filters) keys.add(filterKindIconSlug(filter));
  // Each tag the tag rules know, as a place of its own.
  const tags = ["gate", "bench", "toilets", "drinking_water", "information", "bicycle_parking", "memorial", "monument", "picnic_site",
    "viewpoint", "telephone", "archaeological_site", "museum", "camp_site", "dry_cleaning", "taxi", "alcohol", "chemist", "theatre",
    "cinema", "arts_centre", "library", "community_centre"];
  for (const tag of tags) {
    const place = { name: "x", categoryTags: [tag] };
    assert.ok(landmarkIconSlug(place), tag);
    add("landmark", place);
  }
  const { places } = require("../scripts/generate-boot-places.js").buildBootPlaces(ROOT);
  for (const place of places) add("landmark", place);
  return [...keys].filter(Boolean).sort();
}

test("every icon the iPhone can name has a picture in the Watch app", () => {
  const keys = sendableIconKeys();
  assert.ok(keys.length > 60, `found the icons (${keys.length})`);
  assert.deepEqual(keys.filter((key) => !imagesets.has(`Place-${key}`)), []);
  for (const [name, dir] of imagesets) {
    for (const image of JSON.parse(fs.readFileSync(path.join(dir, "Contents.json"), "utf8")).images) {
      assert.ok(!image.filename || fs.existsSync(path.join(dir, image.filename)), `${name}: ${image.filename}`);
    }
  }
});

// The Wear OS app's picture for a key is named by Icons.drawableName (native/android/wear): lower case, "-" as "_".
test("every icon the phone can name has a picture in the Wear OS app", () => {
  const drawables = path.join(ROOT, "native", "android", "wear", "src", "main", "res", "drawable-nodpi");
  const name = (key) => `place_${key.toLowerCase().replace(/-/g, "_")}.png`;
  assert.deepEqual(sendableIconKeys().filter((key) => !fs.existsSync(path.join(drawables, name(key)))), []);
});

// Metres north of the place at 51.65.
const at = (metres, extra = {}) => ({ lat: 51.65 + metres / 111195, accuracy: 8, age: 1, ...extra });
const HOUR = 3600000;
const sent = { name: "The Owl", latitude: 51.65, longitude: 0.05, icon: "beer", at: 1000 };
const input = {
  contexts: { picked: JSON.stringify(sent), cleared: "", damaged: "{", short: JSON.stringify({ name: "x" }) },
  screens: {
    picked: { at: 1000, showsNearby: false, nowMs: 2000 },
    pickedOverNearby: { at: 1000, showsNearby: true, nowMs: 2000 },
    nearlyExpired: { at: 1000, showsNearby: true, nowMs: 1000 + 3 * HOUR - 1 },
    expired: { at: 1000, showsNearby: true, nowMs: 1000 + 3 * HOUR },
    expiredNoNearby: { at: 1000, showsNearby: false, nowMs: 1000 + 3 * HOUR },
    none: { showsNearby: true, nowMs: 2000 },
    walking: { showsNearby: false, nowMs: 2000 },
  },
  walks: {
    approach: { steps: [null, at(235), at(11), at(9), at(14), at(16), at(8)] },
    poorFix: { steps: [at(5, { accuracy: 40 }), at(5, { age: 20 }), at(5, { accuracy: 80 }), at(5, { age: 130 }), at(5)] },
    pickedAgain: { steps: [at(2), at(2), at(2)], again: 2 },
  },
  icons: ["beer", "tree-english-oak", "no-such-picture", ""],
  assets: [...imagesets.keys()],
};

let out;
if (!skip) {
  test.before(() => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "watch-destination-"));
    const driver = path.join(dir, "driver");
    const sources = [path.join(APP, "App", "ForestWatchNearby.swift"), path.join(APP, "ForestWatch", "WalkLogic.swift"),
      path.join(APP, "ForestWatch", "CoinMoment.swift"), path.join(APP, "ForestWatch", "NearbyLogic.swift"),
      path.join(APP, "ForestWatch", "DestinationLogic.swift"), path.join(ROOT, "native", "test-destination", "main.swift")];
    execFileSync(SWIFTC, ["-swift-version", "5", "-o", driver, ...sources], { stdio: ["ignore", "pipe", "pipe"] });
    out = JSON.parse(execFileSync(driver, { input: JSON.stringify(input) }));
    fs.rmSync(dir, { recursive: true, force: true });
  });
}
const check = (name, body) => test(name, { skip }, () => body());

check("the Watch reads the iPhone's destination, and none once the iPhone says it is cleared", () => {
  assert.deepEqual(out.read.picked, sent);
  for (const name of ["cleared", "damaged", "short", "absent"]) assert.equal(out.read[name] ?? null, null, name);
});

check("a destination takes the screen from the walk and the nearby finds until three hours have passed", () => {
  assert.deepEqual(out.screens, {
    picked: "destination", pickedOverNearby: "destination", nearlyExpired: "destination", expired: "nearby",
    expiredNoNearby: "walk", none: "nearby", walking: "walk",
  });
});

check("the wrist is tapped once on arriving within 10 m, and the arrival holds until more than 15 m away", () => {
  assert.deepEqual(out.walks.approach.map((s) => [s.sight, s.tap]), [
    ["locating", false], ["away", false], ["away", false], ["arrived", true], ["arrived", false], ["away", false], ["arrived", false],
  ]);
  assert.equal(out.walks.approach[1].metres, 235);
});

check("only a recent, accurate fix says the walker has arrived", () => {
  assert.deepEqual(out.walks.poorFix.map((s) => s.sight), ["away", "away", "locating", "locating", "arrived"]);
});

check("picking the place again on the iPhone taps again on arriving", () => {
  assert.deepEqual(out.walks.pickedAgain.map((s) => s.tap), [true, false, true]);
});

check("a place's picture is the one the iPhone named, and a pin where the Watch has none", () => {
  assert.deepEqual(out.icons, { beer: "Place-beer", "tree-english-oak": "Place-tree-english-oak", "no-such-picture": "Place-pin", "": "Place-pin" });
});
