// scripts/regenerate_local_environment.py: OSM multipolygon relations (e.g. reservoirs) become polygons.
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const root = path.resolve(__dirname, "..");
const fixture = path.join(__dirname, "fixtures", "overpass-reservoir-relation.json");

function regenerate(input = fixture) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "env-rel-"));
  fs.mkdirSync(path.join(cwd, "data"));
  fs.copyFileSync(path.join(root, "data", "local-environment.overpassql"), path.join(cwd, "data", "local-environment.overpassql"));
  const run = spawnSync("python3", [path.join(root, "scripts", "regenerate_local_environment.py"), "--input", input], { cwd, encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  return JSON.parse(fs.readFileSync(path.join(cwd, "data", "local-environment.geojson"), "utf8"));
}

test("a reservoir mapped as a multipolygon relation appears as a polygon with its island as a hole", () => {
  const feature = regenerate().features.find((f) => f.id === "relation/900");
  assert.ok(feature, "relation/900 is emitted");
  assert.equal(feature.geometry.type, "Polygon");
  assert.equal(feature.geometry.coordinates.length, 2);
  const outer = feature.geometry.coordinates[0];
  assert.deepEqual(outer[0], outer[outer.length - 1]);
  assert.equal(outer.length, 5);
  assert.equal(feature.properties.osmType, "relation");
  assert.equal(feature.properties.featureType, "hydrology_area");
  assert.equal(feature.properties.name, "Test Reservoir");
});

test("a relation whose outline cannot be closed is left out", () => {
  assert.equal(regenerate().features.some((f) => f.id === "relation/901"), false);
});

test("the Overpass query also asks for relations so reservoirs are not dropped", () => {
  const query = fs.readFileSync(path.join(root, "data", "local-environment.overpassql"), "utf8");
  assert.match(query, /relation\["landuse"="reservoir"\]/);
});

test("untagged member ways returned beside a relation do not become features of their own", () => {
  const geojson = regenerate(path.join(__dirname, "fixtures", "overpass-reservoir-relation-with-members.json"));
  assert.ok(geojson.features.find((f) => f.id === "relation/900" && f.geometry.type === "Polygon"), "the relation still yields its polygon");
  assert.deepEqual(geojson.features.filter((f) => f.properties.osmType === "way"), []);
});
