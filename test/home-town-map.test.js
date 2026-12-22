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
