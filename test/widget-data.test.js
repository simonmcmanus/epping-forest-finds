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
  const trees = data.items.filter((entry) => entry.kind === "tree");
  const register = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "trees", "index.json"), "utf8"));
  assert.ok(trees.length > 0.9 * register.recordCount);
  const tree = trees.find((entry) => entry.key === "tree:r5750");
  assert.equal(tree.filter, "trees");
  assert.equal(tree.name, "Common Beech");
  assert.equal(tree.tag, 6369);
  assert.equal(tree.icon, "icons/tree-common-beech.png");
  assert.equal(tree.path, "/nearby#tree=r5750");
  assert.equal(new Set(data.items.map((entry) => entry.key)).size, data.items.length, "no two items share a key");
});

test("stations, ponds and pubs are listed; live layers (events, cows) are not", () => {
  const station = data.items.find((entry) => entry.name === "Buckhurst Hill" && entry.station);
  assert.equal(station.filter, "underground");
  const filters = new Set(data.items.map((entry) => entry.filter));
  for (const key of ["pubs", "ponds_streams", "underground", "trees", "cafes"]) assert.ok(filters.has(key), key);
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
  assert.equal(data.towns.length, 9);
  const loughton = data.towns.find((town) => town.slug === "loughton");
  assert.ok(loughton.polygons[0].length > 20);
  assert.ok(data.forest.polygons.length > 0 && data.forest.polygons[0][0].length === 2);
  const referenced = [...data.towns.map((t) => t.badge), ...data.items.map((i) => i.icon), ...data.walks.map((w) => w.badge), "icons/coin.png", "icons/walking-large.png"];
  for (const file of new Set(referenced)) assert.ok(fs.statSync(path.join(out, file)).size > 0, file);
});

test("the same data builds byte for byte the same file, with coordinates to 6 decimal places", () => {
  const again = fs.mkdtempSync(path.join(os.tmpdir(), "widget-data-"));
  build({ out: again });
  const first = fs.readFileSync(path.join(out, "widget-data.json"), "utf8");
  assert.equal(fs.readFileSync(path.join(again, "widget-data.json"), "utf8"), first);
  assert.ok(!/\.\d{7,}/.test(first.replace(/"story":"(?:[^"\\]|\\.)*"/g, "")), "no coordinate is finer than 6 places");
  assert.ok(result.bytes < 6 * 1024 * 1024, `${result.bytes} bytes`);
});
