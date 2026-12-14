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
  const osmRoutes = JSON.parse(fs.readFileSync(path.join(walksDir, "osm-routes.geojson"), "utf8"));
  const sourceAssets = JSON.parse(fs.readFileSync(path.join(walksDir, "source-assets.json"), "utf8"));
  const routeData = JSON.parse(fs.readFileSync(path.join(walksDir, "route-data.json"), "utf8"));

  assert.equal(official.features.length, 10);
  assert.equal(additional.walks.length, 28);
  assert.equal(manifest.contents.perWalkIcons, 38);
  assert.equal(osmRoutes.features.length, 4);
  assert.equal(manifest.contents.openRouteGeometryFeatures, 4);
  assert.equal(sourceAssets.assets.length, 18);
  assert.equal(manifest.contents.sourceAssetLinks, 18);
  assert.equal(routeData.length, 27);
  assert.equal(manifest.contents.routeDataRecords, 27);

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

  for (const route of osmRoutes.features) {
    assert.ok(["LineString", "MultiLineString"].includes(route.geometry.type), route.id);
    assert.equal(route.properties.sourceLicense, "Open Database License (ODbL) 1.0", route.id);
    assert.equal(route.properties.attribution, "© OpenStreetMap contributors", route.id);
  }

  for (const asset of sourceAssets.assets) {
    assert.ok(asset.walkIds.length > 0);
    assert.match(asset.url, /^https:\/\//);
    assert.match(asset.reuse, /link-only|ODbL/);
  }

  for (const record of routeData) {
    assert.match(record.id, /^[a-z0-9-]+$/);
    assert.ok(record.km === null || record.km > 0, record.id);
    assert.ok(Array.isArray(record.route), record.id);
    for (const point of record.route) {
      assert.equal(point.length, 2, record.id);
      assert.ok(point[0] > 51 && point[0] < 52, record.id);
      assert.ok(point[1] > -1 && point[1] < 1, record.id);
    }
  }
});

test("walk ZIP is readable and contains the research manifest", () => {
  const zipPath = path.join(ROOT, "assets", "epping-forest-walks.zip");
  assert.ok(fs.statSync(zipPath).size > 1000);
  const listing = execFileSync("unzip", ["-l", zipPath], { encoding: "utf8" });
  assert.match(listing, /epping-forest-walks\/official-trails\.geojson/);
  assert.match(listing, /epping-forest-walks\/manifest\.json/);
  assert.match(listing, /epping-forest-walks\/osm-routes\.geojson/);
  assert.match(listing, /epping-forest-walks\/source-assets\.json/);
  assert.match(listing, /epping-forest-walks\/route-data\.json/);
  execFileSync("unzip", ["-tq", zipPath]);
});
