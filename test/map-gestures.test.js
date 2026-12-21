const test = require("node:test");
const assert = require("node:assert/strict");
const { MAP_GESTURE_RULES, mapGestureScreen, mapGesturePolicy } = require("../js/map-gestures.js");

const none = { townMap: false, community: false, walk: false, selected: false, survey: false };

test("Nearby, Filter, Search, Settings and Feedback share one row: pinch and wheel resize the walking radius", () => {
  assert.equal(mapGesturePolicy(none).zoom, "radius");
  assert.equal(mapGesturePolicy(none).screen, "nearby");
});

test("walks, towns, Community, a selected place and a survey zoom the map", () => {
  for (const facts of [{ townMap: true }, { walk: true }, { community: true }, { selected: true }, { survey: true }]) {
    assert.equal(mapGesturePolicy({ ...none, ...facts }).zoom, "camera", JSON.stringify(facts));
  }
});

test("a town wins over everything, then Community, then a walk, then a place", () => {
  assert.equal(mapGestureScreen({ ...none, townMap: true, community: true, walk: true, selected: true }), "town");
  assert.equal(mapGestureScreen({ ...none, community: true, walk: true, selected: true }), "community");
  assert.equal(mapGestureScreen({ ...none, walk: true, selected: true }), "walk");
  assert.equal(mapGestureScreen({ ...none, selected: true, survey: true }), "place");
});

test("every screen that can move away from home names where Recentre goes back to", () => {
  for (const screen of ["town", "walk", "community", "place", "nearby"]) assert.ok(MAP_GESTURE_RULES[screen].home, screen);
});
