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
