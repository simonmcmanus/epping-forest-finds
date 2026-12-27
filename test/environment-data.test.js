const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const read = (name) => JSON.parse(fs.readFileSync(path.join(__dirname, "..", "data", name), "utf8"));
const environment = read("local-environment.geojson");

// The renderer draws each of these from the environment file.
const DRAWN_FEATURE_TYPES = ["hydrology_area", "hydrology_line", "nature_designation", "open_land", "named_locality", "railway", "garden"];

function* coordinateNumbers(value) {
  if (typeof value === "number") yield value;
  else for (const item of value) yield* coordinateNumbers(item);
}

test("the first-load environment file carries no buildings, which load lazily from their own file", () => {
  assert.equal(environment.features.filter((f) => f.properties.featureType === "building").length, 0);
  assert.ok(read("local-environment-buildings.geojson").features.length > 20000);
});

test("every map layer the environment file feeds still has features", () => {
  const counts = {};
  for (const f of environment.features) counts[f.properties.featureType] = (counts[f.properties.featureType] || 0) + 1;
  for (const type of DRAWN_FEATURE_TYPES) assert.ok(counts[type] > 0, `${type} features are present`);
});

test("environment features carry no null-valued properties", () => {
  const withNull = environment.features.filter((f) => Object.values(f.properties).some((v) => v === null));
  assert.equal(withNull.length, 0);
});

test("environment coordinates are rounded to six decimal places", () => {
  let tooPrecise = 0;
  for (const f of environment.features) {
    for (const n of coordinateNumbers(f.geometry.coordinates)) {
      if (Math.abs(n * 1e6 - Math.round(n * 1e6)) > 1e-6) tooPrecise += 1;
    }
  }
  assert.equal(tooPrecise, 0);
});

test("the big lakes that OpenStreetMap maps as relations are water on the map, with their islands dry", () => {
  const { extractWaterFeatures } = require("../scripts/report/map-inventory.js").loadAppRules();
  const listed = new Set([...extractWaterFeatures(environment.features)].map((water) => water.name));
  const inRing = ([x, y], ring) => ring.slice(1).reduce((inside, b, i) => {
    const a = ring[i];
    return (a[1] > y) !== (b[1] > y) && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0] ? !inside : inside;
  }, false);
  // The map fills each area by the same even-odd rule: in the outline and in none of its holes.
  const water = (point) => environment.features.some(({ properties, geometry }) => properties.natural === "water" && geometry.type === "Polygon"
    && geometry.coordinates.filter((ring) => inRing(point, ring)).length % 2 === 1);
  for (const [name, wet, island] of [
    ["Connaught Water", [0.02601, 51.6382], [0.02809, 51.63919]],
    ["Hollow Pond", [0.00902, 51.57936], [0.00826, 51.57991]],
    ["Highams Park Boating Lake", [0.01027, 51.61013], [0.00996, 51.60954]],
  ]) {
    assert.ok(listed.has(name), `${name} is in the list of ponds and lakes`);
    assert.ok(water(wet), `${name} is water`);
    assert.ok(!water(island), `the island in ${name} is dry`);
  }
});

test("every pond and lake has its pin on its own water, and one whose middle is water keeps it there", () => {
  const { extractWaterFeatures } = require("../scripts/report/map-inventory.js").loadAppRules();
  const byId = new Map(environment.features.map((f) => [f.id, f]));
  const wet = ([x, y], rings) => rings.reduce((inside, ring) => ring.slice(1).reduce((now, b, i) => {
    const a = ring[i];
    return (a[1] > y) !== (b[1] > y) && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0] ? !now : now;
  }, inside), false);
  const dry = [];
  for (const pond of extractWaterFeatures(environment.features)) {
    const { geometry } = byId.get(pond.id);
    if (geometry.type !== "Polygon") continue;
    const [outline] = geometry.coordinates;
    const middle = [0, 1].map((axis) => outline.reduce((sum, c) => sum + c[axis], 0) / outline.length);
    if (!wet([pond.longitude, pond.latitude], geometry.coordinates)) dry.push(pond.name);
    else if (wet(middle, geometry.coordinates)) assert.deepEqual([pond.longitude, pond.latitude], middle, `${pond.name} has not moved`);
  }
  assert.deepEqual(dry, []);
});
