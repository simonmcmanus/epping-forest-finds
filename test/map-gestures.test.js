const test = require("node:test");
const assert = require("node:assert/strict");
const { mapGestureScreen, mapGesturePolicy, MAP_TWIST_SLOP_DEG } = require("../js/map-gestures.js");

const none = { townMap: false, community: false, walk: false, selected: false, survey: false };

test("Nearby, the ahead view, Community and a selected place take a zoom as a free pan, so nothing refits it away", () => {
  for (const facts of [{}, { ahead: true }, { community: true }, { selected: true }]) {
    assert.equal(mapGesturePolicy({ ...none, ...facts }).takes, true, JSON.stringify(facts));
  }
  assert.equal(mapGestureScreen({ ...none, ahead: true, selected: true }), "place");
  assert.equal(mapGestureScreen({ ...none, ahead: true, survey: true }), "survey");
});

test("a town wins over everything, then Community, then a walk, then a place", () => {
  assert.equal(mapGestureScreen({ ...none, townMap: true, community: true, walk: true, selected: true }), "town");
  assert.equal(mapGestureScreen({ ...none, community: true, walk: true, selected: true }), "community");
  assert.equal(mapGestureScreen({ ...none, walk: true, selected: true }), "walk");
  assert.equal(mapGestureScreen({ ...none, selected: true, survey: true }), "place");
});

test("a twist has to pass a slop before the map turns, so a plain pinch never does", () => {
  assert.ok(MAP_TWIST_SLOP_DEG >= 8 && MAP_TWIST_SLOP_DEG <= 20);
});
