"use strict";
// The forest Places list is ordered nearest town first from the reader's real fix, and only re-sorts once they have moved on.
const test = require("node:test");
const assert = require("node:assert/strict");
const { nextTownAnchor, townsNearestFirst } = require("../js/towns.js");

// A flat-earth metre distance is enough for ordering: 1 degree = 100 km here.
const distance = (lat1, lon1, lat2, lon2) => Math.hypot((lat2 - lat1) * 100000, (lon2 - lon1) * 100000);
const TOWNS = [
  { slug: "loughton", centre: { lat: 51.65, lon: 0.05 } },
  { slug: "epping", centre: { lat: 51.70, lon: 0.11 } },
  { slug: "chingford", centre: { lat: 51.63, lon: 0.0 } },
];
const slugs = (rows) => rows.map((row) => row.town.slug);

test("towns are ordered nearest first from the fix, with each distance", () => {
  const rows = townsNearestFirst(TOWNS, { latitude: 51.7, longitude: 0.1 }, distance);
  assert.deepEqual(slugs(rows), ["epping", "loughton", "chingford"]);
  assert.ok(rows[0].metres < rows[1].metres && rows[1].metres < rows[2].metres);
});

test("equally near towns keep their file order", () => {
  const twins = [{ slug: "a", centre: { lat: 1, lon: 0 } }, { slug: "b", centre: { lat: -1, lon: 0 } }];
  assert.deepEqual(slugs(townsNearestFirst(twins, { latitude: 0, longitude: 0 }, distance)), ["a", "b"]);
});

test("with no fix the list stays in file order and shows no distances", () => {
  const rows = townsNearestFirst(TOWNS, null, distance);
  assert.deepEqual(slugs(rows), ["loughton", "epping", "chingford"]);
  assert.ok(rows.every((row) => row.metres === null));
  assert.equal(nextTownAnchor({ latitude: 1, longitude: 1 }, null, distance), null);
});

test("the first real fix becomes the anchor and small moves keep it", () => {
  const first = nextTownAnchor(null, { latitude: 51.7, longitude: 0.1 }, distance);
  assert.deepEqual(first, { latitude: 51.7, longitude: 0.1 });
  // About 100 m away: the same anchor object, so the order and the distances shown do not change.
  assert.equal(nextTownAnchor(first, { latitude: 51.7009, longitude: 0.1 }, distance), first);
});

test("moving more than 250 m from the anchor re-anchors", () => {
  const first = { latitude: 51.7, longitude: 0.1 };
  const moved = nextTownAnchor(first, { latitude: 51.7030, longitude: 0.1 }, distance);
  assert.notEqual(moved, first);
  assert.deepEqual(moved, { latitude: 51.703, longitude: 0.1 });
});
