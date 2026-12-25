// scripts/regenerate_local_environment.py: OSM multipolygon relations (e.g. reservoirs) become
// polygons, fetched by their own query so their member ways never become features.
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { makeTempDir } = require("./helpers/make-temp-dir");
const { spawnSync } = require("node:child_process");

const root = path.resolve(__dirname, "..");
const ways = path.join(__dirname, "fixtures", "overpass-ways.json");
const relations = path.join(__dirname, "fixtures", "overpass-relations.json");

function regenerate() {
  const cwd = makeTempDir("env-rel-");
  fs.mkdirSync(path.join(cwd, "data"));
  for (const f of ["local-environment.overpassql", "local-environment-relations.overpassql"]) {
    fs.copyFileSync(path.join(root, "data", f), path.join(cwd, "data", f));
  }
  const run = spawnSync("python3", [path.join(root, "scripts", "regenerate_local_environment.py"),
    "--input-ways", ways, "--input-relations", relations], { cwd, encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  return JSON.parse(fs.readFileSync(path.join(cwd, "data", "local-environment.geojson"), "utf8"));
}

test("a reservoir mapped as a multipolygon relation appears as one polygon with its island as a hole", () => {
  const matches = regenerate().features.filter((f) => f.id === "relation/900");
  assert.equal(matches.length, 1);
  const feature = matches[0];
  assert.equal(feature.geometry.type, "Polygon");
  assert.equal(feature.geometry.coordinates.length, 2);
  const outer = feature.geometry.coordinates[0];
  assert.deepEqual(outer[0], outer[outer.length - 1]);
  assert.equal(outer.length, 5);
  assert.equal(feature.properties.osmType, "relation");
  assert.equal(feature.properties.featureType, "hydrology_area");
  assert.equal(feature.properties.name, "Test Reservoir");
});

test("member ways returned with a relation do not become features of their own", () => {
  const features = regenerate().features;
  assert.deepEqual(features.filter((f) => /^way\/[1-4]$/.test(f.id)), []);
  assert.deepEqual(features.filter((f) => /^node\/(1[1-4]|2[1-3]|3[1-3])$/.test(f.id)), []);
});

test("ways and localities from the way query are emitted as before", () => {
  const features = regenerate().features;
  assert.equal(features.find((f) => f.id === "way/50").geometry.type, "Polygon");
  assert.equal(features.find((f) => f.id === "node/60").geometry.type, "Point");
});

test("a relation whose outline cannot be closed is left out without failing the run", () => {
  assert.equal(regenerate().features.some((f) => f.id === "relation/901"), false);
});

test("the way query is unchanged and relations are asked for in their own query", () => {
  // sha256 of data/local-environment.overpassql as at commit 15406eb (known-good way query).
  const knownGood = "2d31aaf6dc8a65ebf8999488865e357eec56f73d3a28fe281571856ff9fe1a09";
  const bytes = fs.readFileSync(path.join(root, "data", "local-environment.overpassql"));
  assert.equal(require("node:crypto").createHash("sha256").update(bytes).digest("hex"), knownGood);
  const wayQuery = fs.readFileSync(path.join(root, "data", "local-environment.overpassql"), "utf8");
  assert.doesNotMatch(wayQuery, /relation\[/);
  const relQuery = fs.readFileSync(path.join(root, "data", "local-environment-relations.overpassql"), "utf8");
  assert.match(relQuery, /relation\["landuse"="reservoir"\]/);
  assert.doesNotMatch(relQuery, /^\s*way\[/m);
  assert.match(relQuery, /out body;\s*>;\s*out skel qt;/);
});
