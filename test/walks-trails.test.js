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

test("the four OpenStreetMap walks have a real route line, ODbL credit shown in the walk, and a sensible map frame", () => {
  const osm = DOC.walks.filter((w) => w.routeKind === "osm");
  assert.deepEqual(osm.map((w) => w.id).sort(), ["epping-forest-big-walk", "essex-way-epping-start", "london-loop-section-19", "london-loop-section-20"]);
  const { distanceMetres } = require("../scripts/report/map-inventory.js").loadAppRules();
  const walksLib = require("../js/walks.js");
  for (const walk of osm) {
    assert.ok(walk.route.length >= 50 && walk.route.length <= 400, `${walk.id}: ${walk.route.length} points`);
    assert.match(walk.attribution.text, /OpenStreetMap/);
    assert.match(walk.attribution.text, /ODbL/);
    assert.ok(walk.attribution.sourceLinks.some((url) => /^https:\/\/www\.openstreetmap\.org\/relation\/\d+$/.test(url)), `${walk.id} links its relation`);
    assert.ok(walk.towns.includes(walk.town));
    let metres = 0;
    for (let i = 1; i < walk.route.length; i += 1) {
      const [a, b] = [walk.route[i - 1], walk.route[i]];
      const step = distanceMetres(a[1], a[0], b[1], b[0]);
      assert.ok(step < 1500, `${walk.id} has no jump across the map`);
      metres += step;
    }
    assert.ok(metres / 1000 < 30, `${walk.id} stays within a town view`);
    const html = walksLib.trailWalkMarkup(walk, (text) => String(text));
    assert.match(html, /Route from OpenStreetMap, ODbL/, `${walk.id} shows the credit in the walk detail`);
  }
  const essex = osm.find((w) => w.id === "essex-way-epping-start");
  assert.match(essex.distanceText, /First 12 km/);
  assert.match(essex.distanceText, /130 km/);
});

test("replaced start-only entries are gone, and walks with publisher material link to it without copying it", () => {
  assert.equal(DOC.walks.filter((w) => w.id === "essex-way-epping-start" && w.routeKind === "start-only").length, 0);
  const withAssets = DOC.walks.filter((w) => w.sourceAssets);
  assert.ok(withAssets.length >= 15);
  const walksLib = require("../js/walks.js");
  for (const walk of withAssets) {
    for (const asset of walk.sourceAssets) {
      assert.match(asset.url, /^https:\/\//, `${walk.id} asset link`);
      assert.ok(["Publisher leaflet (PDF)", "Publisher guide (PDF)", "GPX download page"].includes(asset.label));
      assert.equal(asset.reuseStatus, "link-only");
      assert.ok(asset.kind);
    }
    const html = walksLib.trailWalkMarkup(walk, (text) => String(text));
    for (const asset of walk.sourceAssets) assert.ok(html.includes(`href="${asset.url}"`), `${walk.id} shows ${asset.label}`);
    assert.match(html, /Link only; owned by the publisher/);
  }
  const gpx = DOC.walks.find((w) => w.id === "trxo-epping-forest-from-chingford");
  assert.equal(gpx.sourceAssets[0].label, "GPX download page");
  assert.equal(JSON.stringify(DOC).includes(".gpx"), false, "no GPX file is copied in");
});
