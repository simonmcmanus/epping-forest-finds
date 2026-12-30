"use strict";

// The trees that make way for the walker in 3D navigation, and what counts as a reason to draw it again (places-map/src/wayside.js).
const test = require("node:test");
const assert = require("node:assert/strict");

const load = () => import("../places-map/src/wayside.js");
const REACH = 0.4;

test("trees by the walker, towards the camera and beside the way just ahead shrink to a little over a third, and others keep their size", async () => {
  const { ends, sizeBy, SMALLEST } = await load();
  // The walker at the middle, the camera far to the south, the way going east and then north.
  const to = ends([0, 0], [0, 10], [[0, 0], [0.8, 0], [0.8, -5]], REACH);
  const at = [0, 0, 1, REACH];
  const size = (x, y) => sizeBy([x, y], at, to);
  assert.ok(Math.abs(size(0, 0) - SMALLEST) < 1e-9);
  assert.ok(SMALLEST > 0.33 && SMALLEST < 0.45);
  assert.equal(size(0, 1).toFixed(2), SMALLEST.toFixed(2), "between the camera and the walker");
  assert.equal(size(0.8, -0.3).toFixed(2), SMALLEST.toFixed(2), "beside the way round the corner");
  assert.equal(size(-1, 0), 1, "behind, away from the camera and the way");
  assert.equal(size(0, -1), 1);
  assert.equal(size(0.8, -3), 1, "far along the way");
  assert.equal(size(0, 4), 1, "far towards the camera");
});

test("the shrinking is graded with distance, with no step, and there is none of it outside navigation", async () => {
  const { ends, sizeBy } = await load();
  const to = ends([0, 0], [0, 10], [], REACH);
  let last = sizeBy([0, 0], [0, 0, 1, REACH], to);
  for (let x = 0; x <= REACH * 1.5; x += 0.002) {
    const now = sizeBy([x, 0], [0, 0, 1, REACH], to);
    assert.ok(now >= last - 1e-12 && now - last < 0.02, `at ${x}`);
    last = now;
  }
  assert.equal(last, 1);
  assert.equal(sizeBy([0, 0], [0, 0, 0, REACH], to), 1);
  const half = sizeBy([0, 0], [0, 0, 0.5, REACH], to);
  assert.ok(half > sizeBy([0, 0], [0, 0, 1, REACH], to) && half < 1, "it eases in");
});

test("a still phone's and a still fix's small wanderings are no reason to draw, a step or a turn is", async () => {
  const { worthDrawing } = await load();
  const xy = (lon, lat) => [lon * 620, -lat * 1000];
  const way = [[0, 51.65], [0.01, 51.66]];
  const was = { you: [0, 51.65], heading: 359, lean: 0.5, wide: false, way };
  assert.equal(worthDrawing(was, { ...was, you: [0.000005, 51.650005], heading: 1, lean: 0.52, way: [...way] }, xy), false);
  assert.equal(worthDrawing(was, { ...was, you: [0, 51.65005] }, xy), true, "five metres on");
  assert.equal(worthDrawing(was, { ...was, heading: 20 }, xy), true);
  assert.equal(worthDrawing(was, { ...was, lean: 0.8 }, xy), true);
  assert.equal(worthDrawing(was, { ...was, heading: null }, xy), true);
  assert.equal(worthDrawing(was, null, xy), true);
});
