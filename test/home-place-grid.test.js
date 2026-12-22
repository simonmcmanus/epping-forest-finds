"use strict";
// The baked place grid behind the homepage map teaser's live counts.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");

const ROOT = path.join(__dirname, "..");
const GRID_FILE = path.join(ROOT, "assets", "home", "place-grid.json");
const grid = JSON.parse(fs.readFileSync(GRID_FILE, "utf8"));
const { countInBounds } = require("../assets/home/place-grid-count.js");
const { buildInventory, buildTownInventories } = require("../scripts/report/map-inventory.js");

const inventory = buildInventory(ROOT);
const everything = { south: -90, west: -180, north: 90, east: 180 };

function inventoryByKey() {
  const byKey = { always: inventory.alwaysShown.count };
  for (const group of inventory.groups) for (const sub of group.subfilters) byKey[sub.key] = sub.count;
  return byKey;
}

test("the baked grid is up to date with the data", () => {
  const { sync } = require("../scripts/build-home-place-grid.js");
  assert.equal(sync({ check: true }).stale, false, "run: node scripts/build-home-place-grid.js");
});

test("the whole forest counts every sub-category exactly as the homepage inventory does", () => {
  const counted = countInBounds(grid, everything);
  const wanted = inventoryByKey();
  assert.deepEqual(Object.keys(counted.byKey).sort(), Object.keys(wanted).sort());
  for (const [key, count] of Object.entries(wanted)) assert.equal(counted.byKey[key], count, key);
  assert.equal(counted.total, inventory.total);
  for (const group of inventory.groups) assert.equal(counted.byGroup[group.key], group.count, group.key);
  assert.equal(counted.byGroup.always, inventory.alwaysShown.count);
});

test("only trees without coordinates are left out of the cells, and they are reported", () => {
  const placed = countInBounds(grid, { ...grid.bounds });
  for (const [key, count] of Object.entries(grid.unplaced)) {
    assert.equal(key, "trees");
    assert.ok(count > 0 && count < 50, `${count} unplaced`);
  }
  // Bounds that take in the grid add them (above); a view inside it never does.
  const inside = countInBounds(grid, { south: 51.6, west: 0, north: 51.7, east: 0.1 });
  assert.ok(inside.byKey.trees < placed.byKey.trees);
});

test("a small view over Loughton's centre counts a plausible part of Loughton", () => {
  const loughton = buildTownInventories(ROOT).loughton;
  const { towns } = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "towns.json"), "utf8"));
  const centre = towns.find((town) => town.slug === "loughton").centre;
  const view = countInBounds(grid, { south: centre.lat - 0.004, north: centre.lat + 0.004, west: centre.lon - 0.006, east: centre.lon + 0.006 });
  assert.ok(view.total > 0, "something is in view");
  assert.ok(view.total <= loughton.total, `${view.total} <= ${loughton.total}`);
  for (const [key, count] of Object.entries(view.byKey)) assert.ok(count <= (loughton.keys[key] ?? loughton.always), key);
  const grouped = Object.values(view.byGroup).reduce((sum, n) => sum + n, 0);
  assert.equal(grouped, view.total);
});

test("a view that follows cell edges counts whole cells and splitting a view adds back up", () => {
  const { south, west } = grid.bounds;
  const whole = countInBounds(grid, { south, west, north: south + grid.cellLat * 40, east: west + grid.cellLon * 30 });
  const lower = countInBounds(grid, { south, west, north: south + grid.cellLat * 20, east: west + grid.cellLon * 30 });
  const upper = countInBounds(grid, { south: south + grid.cellLat * 20, west, north: south + grid.cellLat * 40, east: west + grid.cellLon * 30 });
  assert.equal(lower.total + upper.total, whole.total);
});

test("a view with no area, or away from the forest, counts nothing", () => {
  for (const view of [
    { south: 51.65, west: 0.05, north: 51.65, east: 0.05 },
    { south: 40, west: 10, north: 41, east: 11 },
    { south: 51.7, west: 0.1, north: 51.6, east: 0 },
  ]) {
    const counted = countInBounds(grid, view);
    assert.equal(counted.total, 0);
    assert.ok(Object.values(counted.byKey).every((n) => n === 0));
  }
});

test("the baked grid stays small enough for a marketing page", () => {
  const raw = fs.readFileSync(GRID_FILE);
  assert.ok(raw.length <= 150 * 1024, `${raw.length} bytes raw`);
  assert.ok(zlib.gzipSync(raw).length <= 40 * 1024, "gzip size");
});
