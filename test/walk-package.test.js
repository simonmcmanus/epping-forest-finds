"use strict";

const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");
const test = require("node:test");
const assert = require("node:assert/strict");

const ROOT = path.join(__dirname, "..");
const walksDir = path.join(ROOT, "data", "walks");

test("walk package has official route geometry, markers and per-walk icons", () => {
  const official = JSON.parse(fs.readFileSync(path.join(walksDir, "official-trails.geojson"), "utf8"));
  const additional = JSON.parse(fs.readFileSync(path.join(walksDir, "additional-walks.json"), "utf8"));
  const manifest = JSON.parse(fs.readFileSync(path.join(walksDir, "manifest.json"), "utf8"));

  assert.equal(official.features.length, 10);
  assert.equal(additional.walks.length, 20);
  assert.equal(manifest.contents.perWalkIcons, 30);

  for (const feature of official.features) {
    assert.ok(["LineString", "MultiLineString"].includes(feature.geometry.type), feature.id);
    assert.ok(feature.properties.marker.latitude > 51 && feature.properties.marker.latitude < 52, feature.id);
    assert.ok(feature.properties.marker.longitude > -1 && feature.properties.marker.longitude < 1, feature.id);
    assert.ok(fs.existsSync(path.join(ROOT, feature.properties.iconSource)), feature.id);
  }

  for (const walk of additional.walks) {
    assert.match(walk.icon, /^icons\/.+\.png$/);
    assert.ok(fs.existsSync(path.join(ROOT, walk.iconSource)), walk.id);
  }
});

test("walk ZIP is readable and contains the research manifest", () => {
  const zipPath = path.join(ROOT, "assets", "epping-forest-walks.zip");
  assert.ok(fs.statSync(zipPath).size > 1000);
  const listing = execFileSync("unzip", ["-l", zipPath], { encoding: "utf8" });
  assert.match(listing, /epping-forest-walks\/official-trails\.geojson/);
  assert.match(listing, /epping-forest-walks\/manifest\.json/);
  execFileSync("unzip", ["-tq", zipPath]);
});
