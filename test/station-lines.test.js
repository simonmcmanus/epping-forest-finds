"use strict";
// A station's name as its live board asks for it (js/station-lines.js).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const lines = () => require("../js/station-lines.js");
test("a station's name is spelt one way, ours or TfL's", () => {
  assert.equal(lines().key("London Liverpool Street Station"), "liverpool-street");
  assert.equal(lines().key("Walthamstow Queen's Road Rail Station"), "walthamstow-queens-road");
  assert.equal(lines().key("Leytonstone Underground Station"), "leytonstone");
});

test("every station on the map has its stops listed for the live board", () => {
  const stops = require("../netlify/functions/lib/station-stops.json");
  const places = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "data", "local-landmarks-transport.geojson"), "utf8"));
  const stations = places.features.filter((f) => f.properties.category === "station" || f.properties.category === "train_station");
  assert.equal(stations.length, 29);
  for (const { properties } of stations) {
    const entry = stops[lines().key(properties.name)];
    assert.ok(entry && entry.rail.length, `${properties.name} has its train stop`);
    assert.ok(entry.bus.length <= 8, `${properties.name} asks about at most eight bus stops`);
  }
});
