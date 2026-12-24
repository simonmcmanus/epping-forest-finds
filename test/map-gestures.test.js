const test = require("node:test");
const assert = require("node:assert/strict");
const { mapGestureScreen, mapGesturePolicy, walkedOnSinceNudge } = require("../js/map-gestures.js");

const none = { townMap: false, community: false, walk: false, selected: false, survey: false };

test("Nearby without a compass, Filter, Search, Settings and Feedback share one row: pinch and wheel resize the walking radius", () => {
  assert.equal(mapGesturePolicy(none).zoom, "radius");
  assert.equal(mapGesturePolicy(none).screen, "nearby");
});

test("walks, towns, Community, a selected place and a survey zoom the map", () => {
  for (const facts of [{ townMap: true }, { walk: true }, { community: true }, { selected: true }, { survey: true }]) {
    assert.equal(mapGesturePolicy({ ...none, ...facts }).zoom, "camera", JSON.stringify(facts));
  }
});

test("Nearby with a live compass (the ahead view) is a free pan from the first touch; a place or a town still wins over it", () => {
  assert.deepEqual(mapGesturePolicy({ ...none, ahead: true }), { screen: "ahead", zoom: "camera", takes: true, resumes: true });
  assert.equal(mapGestureScreen({ ...none, ahead: true, selected: true }), "place");
  assert.equal(mapGestureScreen({ ...none, ahead: true, survey: true }), "survey");
});

test("a town wins over everything, then Community, then a walk, then a place", () => {
  assert.equal(mapGestureScreen({ ...none, townMap: true, community: true, walk: true, selected: true }), "town");
  assert.equal(mapGestureScreen({ ...none, community: true, walk: true, selected: true }), "community");
  assert.equal(mapGestureScreen({ ...none, walk: true, selected: true }), "walk");
  assert.equal(mapGestureScreen({ ...none, selected: true, survey: true }), "place");
});

test("only Nearby and Community, whose Recentre returns to the walker, may go back to them after a nudge", () => {
  assert.equal(mapGesturePolicy(none).resumes, true);
  assert.equal(mapGesturePolicy({ ...none, community: true }).resumes, true);
  for (const facts of [{ townMap: true }, { walk: true }, { selected: true }, { survey: true }]) {
    assert.equal(mapGesturePolicy({ ...none, ...facts }).resumes, false, JSON.stringify(facts));
  }
});

test("walking on means 15 m beyond what the fix's own accuracy could explain", () => {
  assert.equal(walkedOnSinceNudge(24, 10), false);
  assert.equal(walkedOnSinceNudge(26, 10), true);
  assert.equal(walkedOnSinceNudge(40, 30), false, "a poor fix needs a longer walk");
  assert.equal(walkedOnSinceNudge(16, null), true);
});
