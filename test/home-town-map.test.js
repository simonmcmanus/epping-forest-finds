"use strict";
// The homepage town map's layout: every town fitted into the frame, north up.
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

const TOWNS = require(path.join(__dirname, "..", "data", "towns.json")).towns;

test("the town map draws every town inside its frame with light outlines", () => {
  const { layoutTowns } = require("../assets/home/town-map.js");
  const map = layoutTowns(TOWNS);
  assert.deepEqual(map.towns.map((t) => t.slug), TOWNS.map((t) => t.slug));
  for (const town of map.towns) {
    assert.ok(town.points.length >= 3 && town.points.length <= 150, `${town.slug}: ${town.points.length} points`);
    for (const [x, y] of town.points.concat([town.label])) {
      assert.ok(x >= 0 && x <= map.width && y >= 0 && y <= map.height, `${town.slug} at ${x},${y}`);
    }
  }
  // North is up and east is right.
  const at = (slug) => map.towns.find((t) => t.slug === slug).label;
  assert.ok(at("epping")[1] < at("leytonstone")[1]);
  assert.ok(at("epping")[0] > at("leytonstone")[0]);
});

test("choosing a town zooms the map so that town fills the frame", () => {
  const { layoutTowns, zoomFor } = require("../assets/home/town-map.js");
  const map = layoutTowns(TOWNS);
  for (const town of map.towns) {
    const zoom = zoomFor(town.points, map.width, map.height);
    const at = town.points.map(([x, y]) => [x * zoom.k + zoom.x, y * zoom.k + zoom.y]);
    const xs = at.map((p) => p[0]);
    const ys = at.map((p) => p[1]);
    assert.ok(Math.min(...xs) >= 0 && Math.max(...xs) <= map.width, `${town.slug} fits across`);
    assert.ok(Math.min(...ys) >= 0 && Math.max(...ys) <= map.height, `${town.slug} fits down`);
    const fill = Math.max((Math.max(...xs) - Math.min(...xs)) / map.width, (Math.max(...ys) - Math.min(...ys)) / map.height);
    assert.ok(fill > 0.7, `${town.slug} fills ${fill}`);
  }
});
