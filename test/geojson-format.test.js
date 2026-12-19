// scripts/geojson-format.js: the one-feature-per-line format the large generated datasets are written in.
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { stringifyFeatureLines } = require("../scripts/geojson-format");

const collection = {
  type: "FeatureCollection",
  name: "Épping test",
  features: [
    { type: "Feature", id: "way/1", geometry: { type: "Point", coordinates: [0.0123456, 51.654321] }, properties: { name: "Oak" } },
    { type: "Feature", id: "way/2", geometry: { type: "LineString", coordinates: [[0, 51], [0.1, 51.1]] }, properties: {} },
  ],
};

test("a dataset written one feature per line reads back as the same collection", () => {
  assert.deepEqual(JSON.parse(stringifyFeatureLines(collection)), collection);
});

test("each feature sits on its own line, so a regenerated dataset diffs per feature", () => {
  const lines = stringifyFeatureLines(collection).trimEnd().split("\n");
  assert.equal(lines.length, 2 + collection.features.length);
  assert.deepEqual(JSON.parse(lines[1].replace(/,$/, "")), collection.features[0]);
});

test("the format is much smaller than pretty-printed JSON", () => {
  assert.ok(stringifyFeatureLines(collection).length < JSON.stringify(collection, null, 2).length * 0.7);
});

// A property of the shipped data, not of any code: the six large datasets every first visit downloads
// stay in the compact format, so a regeneration that slips back to pretty-printing is caught here.
test("the large shipped map datasets are stored one feature per line", () => {
  const fs = require("fs");
  const path = require("path");
  for (const name of ["local-environment", "local-roads", "local-paths", "local-environment-buildings", "epping-forest-land", "epping-buffer-land"]) {
    const text = fs.readFileSync(path.join(__dirname, "..", "data", `${name}.geojson`), "utf8");
    const lines = text.trimEnd().split("\n");
    const { features } = JSON.parse(text);
    assert.equal(lines.length, features.length + 2, `${name}.geojson has one line per feature`);
  }
});

// First-load road and path files: smaller on the wire with the same features in the same order.
test("trimLineFeature drops null properties, rounds coordinates to 6 dp and keeps the feature shape", () => {
  const { trimLineFeature } = require("../scripts/geojson-format");
  const out = trimLineFeature({
    type: "Feature",
    id: "way/1",
    geometry: { type: "LineString", coordinates: [[0.12345678, 51.98765432], [0.2, 51.3]] },
    properties: { id: "way/1", name: "Lane", ref: null, surface: "asphalt" },
  });
  assert.deepEqual(out, {
    type: "Feature",
    id: "way/1",
    geometry: { type: "LineString", coordinates: [[0.123457, 51.987654], [0.2, 51.3]] },
    properties: { id: "way/1", name: "Lane", surface: "asphalt" },
  });
});

test("the shipped road and path files have no null properties and 6 dp coordinates, and keep their feature count", () => {
  const fs = require("fs");
  const path = require("path");
  for (const name of ["local-roads", "local-paths"]) {
    const data = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "data", `${name}.geojson`), "utf8"));
    if (data.metadata) assert.equal(data.features.length, data.metadata.count, `${name} count matches its header`);
    for (const feature of data.features) {
      assert.ok(Object.values(feature.properties).every((v) => v !== null), `${name} ${feature.id} has a null property`);
      for (const [lon, lat] of feature.geometry.coordinates) {
        assert.ok(Math.abs(lon * 1e6 - Math.round(lon * 1e6)) < 1e-6 && Math.abs(lat * 1e6 - Math.round(lat * 1e6)) < 1e-6, `${name} ${feature.id} coordinate precision`);
      }
    }
  }
});

// data/forest-outline.json: the tiny silhouette the forest-wide places map fills instead of drawing the detailed layers.
test("the places-overview forest outline is tiny, precached and covers the forest's extent", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const root = path.join(__dirname, "..");
  const outlinePath = path.join(root, "data", "forest-outline.json");
  assert.ok(fs.statSync(outlinePath).size < 40 * 1024, "the outline stays under 40 KB");
  const outline = JSON.parse(fs.readFileSync(outlinePath, "utf8"));
  assert.ok(outline.polygons.length > 10);
  assert.ok(outline.polygons.every((ring) => ring.length >= 6 && ring.length % 2 === 0));
  assert.match(fs.readFileSync(path.join(root, "sw.js"), "utf8"), /\.\/data\/forest-outline\.json/);
  const extent = (points) => points.reduce((box, [lon, lat]) => ({
    minLon: Math.min(box.minLon, lon), maxLon: Math.max(box.maxLon, lon), minLat: Math.min(box.minLat, lat), maxLat: Math.max(box.maxLat, lat),
  }), { minLon: Infinity, maxLon: -Infinity, minLat: Infinity, maxLat: -Infinity });
  const land = JSON.parse(fs.readFileSync(path.join(root, "data", "epping-forest-land.geojson"), "utf8"));
  const full = extent(land.features.flatMap((f) => (f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates).flatMap((p) => p[0])));
  const simple = extent(outline.polygons.flatMap((ring) => ring.reduce((acc, v, i) => (i % 2 ? (acc[acc.length - 1].push(v), acc) : (acc.push([v]), acc)), [])));
  for (const key of ["minLon", "maxLon", "minLat", "maxLat"]) assert.ok(Math.abs(full[key] - simple[key]) < 0.03, `${key} matches the full forest to about 2 km (specks are left out)`);
});
