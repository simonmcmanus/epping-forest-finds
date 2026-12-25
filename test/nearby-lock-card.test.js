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
// What an app from before towns and the empty state sends, and what it sends now.
const lists = {
  old: JSON.stringify(base),
  now: JSON.stringify({ ...base, towns, empty: { icons: ["cow"], text: "No cows within 30 min" } }),
};
const at = (list, lat, lon) => ({ list, lat, lon });
const headings = {
  inTown: at("now", 51.645, 0.07),
  overlap: at("now", 51.655, 0.045),
  other: at("now", 51.665, 0.03),
  outside: at("now", 51.7, 0.07),
  oldApp: at("old", 51.645, 0.07),
};
const rows = (kinds, over = {}) => ({ kinds, atTree: false, walk: false, ...over });
const asked = {
  withWalk: rows(["trees", "pubs", "cafes"], { walk: true }),
  noWalk: rows(["trees", "trees", "pubs"]),
  oneKind: rows(["trees", "trees"]),
  atTree: rows(["trees", "pubs"], { atTree: true }),
  nothing: rows([]),
};

let out;
if (!skip) {
  test.before(() => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "efi-nearby-card-"));
    const driver = path.join(dir, "driver");
    const app = path.join(ROOT, "native", "ios", "App", "App");
    const sources = [path.join(app, "ForestVerify.swift"), path.join(app, "ForestNearbyCard.swift"),
      path.join(ROOT, "native", "test-nearby-card", "main.swift")];
    execFileSync(SWIFTC, ["-swift-version", "5", "-o", driver, ...sources], { stdio: ["ignore", "pipe", "pipe"] });
    out = JSON.parse(execFileSync(driver, { input: JSON.stringify({ lists, headings, rows: asked }) }));
    fs.rmSync(dir, { recursive: true, force: true });
  });
}
const check = (name, body) => test(name, { skip }, () => body());

check("the card is headed with the town the reader is in, with its badge", () => {
  assert.deepEqual(out.headings.inTown, { title: "Loughton", icon: "town-loughton-badge" });
  assert.equal(out.headings.overlap.title, "Loughton");
  assert.equal(out.headings.other.title, "High Beach");
});

check("outside every town, or before the towns are known, the card is headed Near you with no badge", () => {
  assert.deepEqual(out.headings.outside, { title: "Near you" });
  assert.deepEqual(out.headings.oldApp, { title: "Near you" });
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
