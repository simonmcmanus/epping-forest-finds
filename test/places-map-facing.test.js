"use strict";
// Opening a building on the 3D Places map turns the camera to its front (places-map/src/buildings.js `facing`), so the front is what the
// reader sees, not its side or back. The camera sits at (sin yaw, cos yaw) from what it looks at, as map.js sets it.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { engine } = require("../scripts/build-places-map.js");

test("a building opened in 3D is turned so that its front faces the camera", async () => {
  const [buildings] = await Promise.all(["buildings.js"].map(engine));
  const shapes = JSON.parse(fs.readFileSync(path.join(__dirname, "../places-map/data/shapes.json"), "utf8"));
  assert.equal(typeof buildings.facing, "function", "buildings.js exports facing");
  const [id, shape] = Object.entries(shapes).find(([, s]) => s && typeof s.heading === "number");
  const yaw = buildings.facing({ id, spin: 0 });
  // The front is the side the shape's heading points to: the direction the map draws its front in (frontOf in map.js).
  const turn = (shape.heading * Math.PI) / 180;
  assert.ok(Math.abs(Math.sin(yaw) - Math.sin(turn)) < 1e-9 && Math.abs(Math.cos(yaw) - Math.cos(turn)) < 1e-9);
});

test("only what stands between the camera and an open building, near enough to hide its front, sinks", async () => {
  const [cutouts] = await Promise.all(["cutouts.js"].map(engine));
  // A building whose front is at (10, 10) and faces south (+y), 1 wide and 0.8 deep, seen so that a thing hides it from up to as far in front as it is tall.
  const open = { openAt: { value: { x: 10, y: 10, z: 0, w: 1 } }, openBy: { value: { x: 0.5, y: 0.8, z: 1, w: 1 } } };
  const sunk = (x, y, tall = 0.3, wide = 0.2) => cutouts.inFront(open, x, y, tall, wide);
  assert.equal(sunk(10, 10.2), 1, "a tree just before the front");
  assert.equal(sunk(10.52, 10.2), 1, "one that reaches over a corner of it");
  assert.equal(sunk(10.7, 10.2), 0, "one beside it");
  assert.equal(sunk(10, 8.9), 0, "one behind it");
  assert.equal(sunk(10.6, 9.8), 0, "one at its side");
  assert.equal(sunk(10, 10.5), 0, "one too far off to reach it, as across the road");
  assert.equal(sunk(10, 10.5, 0.8), 1, "a tall one from as far off");
  open.openBy.value.w = 0.4;
  assert.equal(sunk(10, 10.2), 0.4, "part of the way as it goes");
  open.openBy.value.w = 0;
  assert.equal(sunk(10, 10.2), 0, "no place open");
});
