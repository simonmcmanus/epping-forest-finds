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

test("low woodland groves keep only sparse short decorative trees, clear paths and water, and preserve individual trees", async () => {
  const { groveAt, groveScales } = await import("../places-map/src/groves.js");
  const plan = { ways: [{ kind: 5, p: [[-10, 0], [10, 0]] }], trees: {
    n: 5, x: [0, 0, 0, 5, 5], y: [0.05, 0.05, 0.05, 5, 5],
    wood: [1, 1, 1, 0, 1], own: [0, 1, 0, 0, 0], row: [0, 0, 1, 0, 0],
  } };
  const wet = (x, y) => x > 4 && y > 4;
  assert.deepEqual([...groveScales(plan, wet)], [0, 1, 1, 1, 0], "decorative trees never block paths or water; recorded trees and rows stay");
  const openWoods = { ways: [] };
  let kept = 0, total = 0;
  for (let x = -25; x < 25; x += 0.43) for (let y = -25; y < 25; y += 0.43) {
    const scale = groveAt(openWoods, () => false, x, y);
    assert.ok(scale === 0 || (scale >= 0.28 && scale <= 0.42), "groves stay low");
    kept += scale > 0;
    total++;
  }
  assert.ok(kept / total > 0.2 && kept / total < 0.28, "roughly a quarter of decorative woods remain visibly raised");
  // Choose a grove that would actually be visible, then introduce a path or pond.
  const visible = Array.from({ length: 100 }, (_, i) => [i * 0.7, 4]).find(([x, y]) => groveAt(openWoods, () => false, x, y) > 0);
  assert.ok(visible);
  const [x, y] = visible;
  const path = { ways: [{ kind: 5, p: [[x - 1, y], [x + 1, y]] }] };
  assert.equal(groveAt(path, () => false, x, y), 0, "an otherwise visible grove gives way to the path");
  assert.equal(groveAt(openWoods, (a, b, pad) => a === x && b === y && pad >= 0.2, x, y), 0, "an otherwise visible grove gives way to water");

});
