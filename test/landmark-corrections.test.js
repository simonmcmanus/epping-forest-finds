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
