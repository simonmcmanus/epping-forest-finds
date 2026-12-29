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
