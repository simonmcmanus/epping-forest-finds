const test = require("node:test");
const assert = require("node:assert/strict");
const { correctedCoordinates } = require("../scripts/landmark-corrections");
const { auditPlaques } = require("../scripts/audit-plaques");

test("a reviewed coordinate correction moves a landmark and leaves others where OSM put them", () => {
  const corrections = { "node/1": { coordinates: [0.0505, 51.6505], coordinatesReason: "wrong building" } };
  assert.deepEqual(correctedCoordinates("node/1", [0.05, 51.65], corrections), [0.0505, 51.6505]);
  assert.deepEqual(correctedCoordinates("node/2", [0.05, 51.65], corrections), [0.05, 51.65]);
});

test("a malformed or implausible coordinate override keeps the OSM point", () => {
  const osm = [0.057, 51.65];
  const bad = [["0.0505", "51.6505"], [true, false], [NaN, 51.65], [Infinity, 51.65], [0.0505], [0.05, 51.65, 1], [181, 51.65], [0.05, 91],
    [51.65, 0.057], [0.057, 51.68], "0.05,51.65", { lon: 0.05, lat: 51.65 }, null];
  for (const coordinates of bad) {
    assert.deepEqual(correctedCoordinates("node/1", osm, { "node/1": { coordinates } }), osm, JSON.stringify(coordinates));
  }
});

test("an unknown coordinatesSource note does not stop a valid override applying", () => {
  const corrections = { "node/1": { coordinates: [0.0575, 51.6505], coordinatesSource: "https://example.org" } };
  assert.deepEqual(correctedCoordinates("node/1", [0.057, 51.65], corrections), [0.0575, 51.6505]);
});

test("the plaque audit fails when a coordinate override is not what the landmark data holds", () => {
  const correction = { coordinates: [0.0505, 51.6505], source: "https://example.org", verifiedOn: "2026-10-31" };
  const run = coordinates => auditPlaques({
    features: [{ properties: { id: "node/1", category: "memorial", categoryLabel: "Memorial" }, geometry: { coordinates } }],
    locations: [], corrections: { "node/1": correction },
  });
  assert.deepEqual(run([0.0505, 51.6505]).errors, []);
  assert.deepEqual(run([0.05050000001, 51.65050000001]).errors, []);
  assert.ok(run([0.05, 51.65]).errors.some(e => e.includes("node/1") && e.includes("coordinate")));
});

test("every merged duplicate is gone from the landmark data and points at a place that exists", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const dir = path.join(__dirname, "..", "data");
  const read = name => JSON.parse(fs.readFileSync(path.join(dir, name), "utf8"));
  const ids = new Set();
  for (const name of fs.readdirSync(dir).filter(n => /^local-landmarks-.*\.geojson$/.test(n))) {
    for (const feature of read(name).features) ids.add(feature.id || feature.properties?.id);
  }
  const folklore = new Set(read("epping_forest_folklore_locations.json").locations.map(l => l.id));
  const merged = Object.entries(read("landmark-corrections.json").mergedDuplicates || {});
  assert.ok(merged.length > 0);
  for (const [source, { mergedInto }] of merged) {
    assert.ok(!ids.has(source), `${source} is still on the map`);
    assert.ok(ids.has(mergedInto) || folklore.has(mergedInto), `${source} merges into missing ${mergedInto}`);
  }
});

test("places left out on review are not on the map", () => {
  const fs = require("node:fs"), path = require("node:path");
  const read = (name) => JSON.parse(fs.readFileSync(path.join(__dirname, "..", "data", name), "utf8"));
  const excluded = Object.entries(read("landmark-corrections.json").excluded || {});
  assert.ok(excluded.length > 0);
  const onMap = new Set(fs.readdirSync(path.join(__dirname, "..", "data")).filter((n) => /^local-landmarks-.*\.geojson$/.test(n)).flatMap((n) => read(n).features.map((f) => f.properties.id)));
  for (const [id, { reason, source }] of excluded) {
    assert.ok(!onMap.has(id), `${id} is still on the map`);
    assert.ok(reason && /^https:/.test(source), `${id} needs a reason and a source`);
  }
});

test("places included on review despite their distance are on the map", () => {
  const fs = require("node:fs"), path = require("node:path");
  const read = (name) => JSON.parse(fs.readFileSync(path.join(__dirname, "..", "data", name), "utf8"));
  const included = Object.entries(read("landmark-corrections.json").included || {});
  assert.ok(included.length > 0);
  const onMap = new Set(fs.readdirSync(path.join(__dirname, "..", "data")).filter((n) => /^local-landmarks-.*\.geojson$/.test(n)).flatMap((n) => read(n).features.map((f) => f.properties.id)));
  for (const [id, { reason, source }] of included) {
    assert.ok(onMap.has(id), `${id} is missing from the map`);
    assert.ok(reason && /^https:/.test(source), `${id} needs a reason and a source`);
  }
});
