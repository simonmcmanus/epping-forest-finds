"use strict";

// The forest's trees give way with nearness, and what counts as a reason to draw navigation again (places-map/src/wayside.js).
const test = require("node:test");
const assert = require("node:assert/strict");

const load = () => import("../places-map/src/wayside.js");
const thin = (much) => [much, 0, 0, 1];

// Import the actual source graph, not the esbuild bundle. Native Node JSON-module semantics
// differ from esbuild and an invalid import here otherwise appears late in the town suite.
test("the town detail source graph loads natively under Node", async () => {
  const { unpack } = await import("../places-map/src/detail.js");
  assert.equal(typeof unpack, "function");
});

test("the woods' trees are as they were until the view is 1.5 times nearer than the town at rest, and all gone where paths are read", async () => {
  const { nearness, FROM, GONE_BY } = await load();
  assert.equal(nearness(1), 0);
  assert.equal(nearness(FROM), 0);
  assert.equal(nearness(GONE_BY), 1);
  let last = 0;
  for (let k = 1; k < 5; k += 0.05) {
    assert.ok(nearness(k) >= last && nearness(k) - last < 0.1, `smooth at ${k}`);
    last = nearness(k);
  }
});

test("every wood tree goes, a recorded tree stays and a street's tree is only a little smaller", async () => {
  const { thinned, TOWN } = await load();
  for (const [x, z] of [[0, 0], [3, 4], [40, 9]]) {
    assert.equal(thinned(x, z, 1, thin(0)), 1);
    assert.equal(thinned(x, z, 1, thin(1)), 0);
    assert.equal(thinned(x, z, 0, thin(1)), 1);
    assert.ok(thinned(x, z, TOWN, thin(1)) >= 0.6);
  }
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
