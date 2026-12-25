"use strict";
// The iPhone lock screen's nearby card (spec/spec-native.md "Nearby on the lock screen"): its heading, how many rows it
// draws and the list the client hands it (native/ios/App/App/ForestNearbyCard.swift), compiled with swiftc and run through
// native/test-nearby-card/main.swift. Set SWIFTC to a compiler that is not on PATH.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync, spawnSync } = require("node:child_process");

const { townForPoint } = require("../js/towns.js");
const { compactJson, selectFiles } = require("../native/scripts/sync-www.js");

const ROOT = path.join(__dirname, "..");
const SWIFTC = process.env.SWIFTC || "swiftc";
const missing = !process.env.SWIFTC && spawnSync(SWIFTC, ["--version"]).error;
// CI (GitHub's Ubuntu runners ship Swift) must run these: there a missing compiler fails instead of skipping.
const skip = missing && !process.env.CI ? "no Swift compiler: set SWIFTC or put swiftc on PATH" : false;

const square = (west, south, east, north) => [[west, south], [east, south], [east, north], [west, north], [west, south]];
const base = { v: 2, coins: false, withinMetres: 2500, trees: [], places: [], walks: [] };
const towns = [
  { slug: "loughton", name: "Loughton", border: square(0.04, 51.64, 0.08, 51.66) },
  { slug: "high-beach", name: "High Beach", border: square(0.02, 51.65, 0.05, 51.67) },
];
// The borders the app bundles for its own pages, which the card reads for itself. The made-up squares first.
const bundled = (dir, text) => {
  fs.mkdirSync(path.join(dir, "public", "data"), { recursive: true });
  fs.writeFileSync(path.join(dir, "public", "data", "towns.json"), text);
  return dir;
};
const townsFile = fs.readFileSync(path.join(ROOT, "data", "towns.json"), "utf8");
const real = JSON.parse(townsFile).towns;
// A grid over every town's bounds and a margin round them: each town, the gaps between them and open country.
const bounds = real.map((town) => town.bounds);
const span = (low, high) => Array.from({ length: 60 }, (_, i) => Math.min(...bounds.map((b) => b[low])) - 0.01 +
  i * (Math.max(...bounds.map((b) => b[high])) - Math.min(...bounds.map((b) => b[low])) + 0.02) / 59);
const grid = span(1, 3).flatMap((lat) => span(0, 2).map((lon) => ({ lat, lon })));
// What an app from before the empty state sends, and what it sends now.
const lists = {
  old: JSON.stringify(base),
  now: JSON.stringify({ ...base, empty: { icons: ["cow"], text: "No cows within 30 min" } }),
};
const at = (lat, lon) => ({ lat, lon });
const headings = {
  inTown: at(51.645, 0.07),
  overlap: at(51.655, 0.045),
  other: at(51.665, 0.03),
  outside: at(51.7, 0.07),
};
const rows = (kinds, over = {}) => ({ kinds, atTree: false, walk: false, ...over });
const asked = {
  withWalk: rows(["trees", "pubs", "cafes"], { walk: true }),
  noWalk: rows(["trees", "trees", "pubs"]),
  oneKind: rows(["trees", "trees"]),
  atTree: rows(["trees", "pubs"], { atTree: true }),
  nothing: rows([]),
};
const place = (name, extra = {}) => ({ kind: "events", name, lat: 51.65, lon: 0.04, icon: "event", path: "/nearby", ...extra });
// The list was made while both events were on; the card reads it later. The pub is as an older app sends it.
const events = { nowMs: 2000, places: [place("Over", { ends: 1000 }), place("On", { ends: 3000 }), place("Pub", { kind: "pubs" })] };

// A picked place (spec-native.md "A picked place on the lock screen").
const find = (name, metresNorth) => ({ name, lat: 51.65 + metresNorth / 111320, lon: 0.04 });
const near = (over) => ({ lat: 51.65, lon: 0.04, reach: 3, finds: [find("here", 0), find("oak", 20), find("pub", 90)], ...over });
const tagged = (arrived, pays) => ({ name: "Pedunculate Oak", tag: "4021", arrived, ...(pays ? { pays } : {}) });
// What js/nearby-lockscreen.js sends for a tagged tree: no picture, which is the app's tree.
const destination = JSON.stringify({ name: "Pedunculate Oak", lat: 51.65, lon: 0.04, path: "/nearby#tree=1", since: 1,
  tree: { key: "1", target: "tree:1", name: "Pedunculate Oak", tag: "4021", lat: 51.65, lon: 0.04, coins: 1 } });
const guide = {
  walk: [40, 11, 10, 14, 15, 16, 11],
  words: {
    going: tagged(false, 1),
    paying: tagged(true, 1),
    checked: tagged(true),
    veteran: { name: "Veteran tree", tag: "7", pays: 1, arrived: true },
    place: { name: "The Owl", arrived: true },
  },
  near: {
    place: near({ skip: "here" }),
    itself: near(),
    stop: near({ reach: 25 }),
    none: near({ finds: [find("here", 0)] }),
  },
  destination,
  notices: { unverified: false, verified: true, none: null },
  checkIns: {
    story: { story: "An old pollard.", stop: 2, total: 4, finished: false },
    plain: { stop: 2, total: 4, finished: false },
    last: { stop: 4, total: 4, finished: true },
  },
};
const noGuide = { walk: [], words: {}, near: {}, destination: "", checkIns: {}, notices: {} };

const card = {
  tree: [20, 9, 18, 25, 26, 20],
  access: { fine: { allowed: true, precise: true }, rough: { allowed: true, precise: false }, off: { allowed: false, precise: true } },
  gone: {
    swiped: { running: false, closedByApp: false, hasCard: false },
    quit: { running: false, closedByApp: true, hasCard: false },
    there: { running: false, closedByApp: false, hasCard: true },
    running: { running: true, closedByApp: false, hasCard: false },
  },
  distances: [40, 999.4, 1400, 2000],
};
const noCard = { tree: [], access: {}, gone: {}, distances: [] };

let out;
if (!skip) {
  test.before(() => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "efi-nearby-card-"));
    const driver = path.join(dir, "driver");
    const app = path.join(ROOT, "native", "ios", "App", "App");
    const sources = [path.join(app, "ForestVerify.swift"), path.join(app, "ForestNearbyCard.swift"),
      path.join(ROOT, "native", "test-nearby-card", "main.swift")];
    execFileSync(SWIFTC, ["-swift-version", "5", "-o", driver, ...sources], { stdio: ["ignore", "pipe", "pipe"] });
    const run = (input) => JSON.parse(execFileSync(driver, { input: JSON.stringify(input) }));
    const nothing = { lists: {}, headings: {}, rows: {}, events: { nowMs: 0, places: [] }, guide: noGuide, card: noCard };
    out = run({ ...nothing, lists, headings, rows: asked, events, guide, card, bundle: bundled(path.join(dir, "squares"), JSON.stringify({ towns })) });
    // As native/scripts/sync-www.js writes it into the app.
    out.real = run({ ...nothing, headings: Object.fromEntries(grid.map((point, index) => [index, point])),
      bundle: bundled(path.join(dir, "real"), compactJson(townsFile, false)) }).headings;
    out.unbundled = run({ ...nothing, headings: { here: at(51.645, 0.07) }, bundle: path.join(dir, "none") }).headings.here;
    fs.rmSync(dir, { recursive: true, force: true });
  });
}
const check = (name, body) => test(name, { skip }, () => body());

check("the card is headed with the town the reader is in, with its badge", () => {
  assert.deepEqual(out.headings.inTown, { title: "Loughton", icon: "town-loughton-badge" });
  assert.equal(out.headings.overlap.title, "Loughton");
  assert.equal(out.headings.other.title, "High Beach");
});

check("outside every town, or with no bundled borders, the card is headed Nearby with no badge", () => {
  assert.deepEqual(out.headings.outside, { title: "Nearby" });
  assert.deepEqual(out.unbundled, { title: "Nearby" });
});

check("wherever the reader walks, the heading is the town the app itself would name, from the borders it bundles", () => {
  assert.ok(selectFiles(["data/towns.json"]).length, "the app ships the borders");
  const named = new Set();
  grid.forEach(({ lat, lon }, index) => {
    const town = townForPoint(real, lon, lat);
    if (town) named.add(town.slug);
    assert.equal(out.real[index].title, town ? town.name : "Nearby", `${lat},${lon}`);
  });
  assert.equal(named.size, real.length, "the grid reaches every town");
});

check("one small row under the closest find: the walk, else one more find of another kind", () => {
  assert.deepEqual(out.rows.withWalk, ["trees"]);
  assert.deepEqual(out.rows.noWalk, ["trees", "pubs"]);
  assert.deepEqual(out.rows.oneKind, ["trees", "trees"]);
  assert.deepEqual(out.rows.atTree, ["trees"]);
  assert.deepEqual(out.rows.nothing, []);
});

check("a list from an older app still reads, and a current one carries what to say when nothing is near", () => {
  assert.deepEqual(out.decoded, ["now", "old"]);
  assert.deepEqual(out.empty, { now: { icons: ["cow"], text: "No cows within 30 min" } });
});

check("an event that has ended since the list was made is dropped from the locked card", () => {
  assert.deepEqual(out.current, ["On", "Pub"]);
});

check("a picked place is arrived at within 10 m and stays so until more than 15 m away", () => {
  assert.deepEqual(out.arrived, [false, false, true, true, true, false, false]);
});

check("the picked place's card says Stop on the way and Done there, asking to verify only a tree that pays", () => {
  assert.deepEqual(out.words.going, { headline: "Pedunculate Oak, tag 4021", detail: "", pill: "Stop", verify: false });
  assert.deepEqual(out.words.paying, { headline: "You're at the Pedunculate Oak", detail: "Look for tag 4021", pill: "Done", verify: true });
  assert.deepEqual(out.words.checked, { headline: "You've arrived", detail: "Pedunculate Oak, tag 4021", pill: "Done", verify: false });
  assert.equal(out.words.veteran.headline, "You're at the veteran tree");
  assert.deepEqual(out.words.place, { headline: "You've arrived", detail: "The Owl", pill: "Done", verify: false });
});

check("the also-near row is the closest find that is not where the card already points", () => {
  assert.deepEqual(out.near, { place: "oak", itself: "oak", stop: "pub", none: "" });
});

check("a picked tree handed over by the app reads on the phone", () => {
  assert.equal(out.picked, "Pedunculate Oak|4021||/nearby#tree=1");
});

check("a check-in under a picked place's card still says the stop reached, not the distance to the place", () => {
  assert.deepEqual(out.checkIns, { story: "An old pollard.", plain: "Stop 2 of 4", last: "All stops reached" });
});

check("after a check-in the walk card holds the tree until 25 m, so GPS wobble does not flip it", () => {
  assert.deepEqual(out.atTree, [false, true, true, true, false, false]);
});

check("a card says when location or Precise Location is turned off under it", () => {
  assert.deepEqual(out.trouble, { fine: "", rough: "Precise Location is off", off: "Location is off" });
});

check("a card swiped away while the app was not running does not come back; one the app closed does", () => {
  assert.deepEqual(out.gone, { swiped: true, quit: false, there: false, running: false });
});

check("the walk card writes distances as the other cards do", () => {
  assert.deepEqual(out.distances, ["40 m", "999 m", "1.4 km", "2 km"]);
});

check("a verify whose pay the app could not tell says a coin was earned, with no number", () => {
  assert.deepEqual(out.earned, ["1 coin earned", "2 coins earned", "You earned a coin"]);
});

check("a card still saying a tree is being checked goes stale soon after that message should have gone", () => {
  // The message lasts a minute; the other cards keep the two minutes the app re-sends them within.
  assert.deepEqual(out.stale, { unverified: 70, verified: 120, none: 120 });
});
