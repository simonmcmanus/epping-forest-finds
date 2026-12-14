"use strict";
// data/walks-trails.json: the official City of London trails with real route lines, and the start-marker-only walks.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ROOT = path.join(__dirname, "..");
const DOC = JSON.parse(fs.readFileSync(path.join(ROOT, "data/walks-trails.json"), "utf8"));
const TOWNS = JSON.parse(fs.readFileSync(path.join(ROOT, "data/towns.json"), "utf8")).towns.map((t) => t.slug);
const ICONS = require("../scripts/report/map-inventory.js").loadAppRules().ICON_PATHS;

test("every trail walk is well-formed: a start, a known town and icon, and credit for where its route comes from", () => {
  assert.ok(DOC.walks.length >= 30);
  const ids = new Set();
  for (const walk of DOC.walks) {
    assert.ok(!ids.has(walk.id), `${walk.id} is duplicated`);
    ids.add(walk.id);
    assert.ok(TOWNS.includes(walk.town), `${walk.id} town`);
    assert.equal(walk.towns[0], walk.town);
    assert.ok(walk.towns.every((slug) => TOWNS.includes(slug)));
    assert.ok(ICONS[walk.icon] && fs.existsSync(path.join(ROOT, ICONS[walk.icon])), `${walk.id} icon ${walk.icon}`);
    assert.ok(Number.isFinite(walk.start.lat) && Number.isFinite(walk.start.lon));
    assert.equal(walk.stops.length, 1, "a trail has its start as its one stop");
    assert.deepEqual([walk.coins.perStop, walk.coins.completion], [0, 0], "trails earn no coins");
    assert.ok(walk.attribution && walk.attribution.text && walk.attribution.sourceLinks.every((url) => /^https:\/\//.test(url)));
    assert.ok(["Easy", "Moderate", "Challenging"].includes(walk.difficulty));
  }
});

test("the ten official trails carry a real, simplified route line; the others show no route line and say so", () => {
  const official = DOC.walks.filter((w) => w.routeKind === "official");
  assert.equal(official.length, 10);
  for (const walk of official) {
    assert.ok(walk.route.length >= 20 && walk.route.length <= 150, `${walk.id}: ${walk.route.length} points`);
    assert.match(walk.attribution.text, /City of London Corporation/);
    assert.match(walk.attribution.text, /OpenStreetMap/);
  }
  for (const walk of DOC.walks.filter((w) => w.routeKind === "start-only")) {
    assert.equal(walk.route, undefined, `${walk.id} has no invented route`);
    assert.equal(walk.geometryStatus, "Route approximate / see source");
  }
  assert.ok(fs.statSync(path.join(ROOT, "data/walks-trails.json")).size < 80 * 1024, "the trails file stays small");
});
