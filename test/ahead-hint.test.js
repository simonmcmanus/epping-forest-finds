// When the pill beside the blue dot and the line about the filters speak up, and what they say (js/ahead-hint.js), as pure rules.
const test = require("node:test");
const assert = require("node:assert/strict");
const { keepAsideFind, asideDirection, asideWorthSaying, hiddenWorthSaying } = require("../js/ahead-hint.js");

test("the words say behind, left or right of where the phone points", () => {
  assert.deepEqual([180, -170, 90, -90, 270, 190].map((angle) => asideDirection(angle, null)),
    ["behind", "behind", "right", "left", "left", "behind"]);
});

test("a compass wavering at the edge of a direction does not flip the words", () => {
  let word = null;
  const words = [130, 138, 131, 140, 133].map((angle) => (word = asideDirection(angle, word)));
  assert.deepEqual(new Set(words), new Set(["right"]));
  word = asideDirection(150, word);
  assert.equal(word, "behind");
  assert.deepEqual([134, 126, 139].map((angle) => (word = asideDirection(angle, word))), ["behind", "behind", "behind"]);
  assert.equal(asideDirection(120, word), "right");
});

test("the find named stays until another is clearly nearer or it comes into view", () => {
  const beech = { item: "beech", metres: 40, offAxis: 170 };
  assert.equal(keepAsideFind(beech, { item: "oak", metres: 37, offAxis: 100 }), beech);
  assert.equal(keepAsideFind(beech, { item: "oak", metres: 25, offAxis: 100 }).item, "oak");
  assert.equal(keepAsideFind({ ...beech, offAxis: 30 }, { item: "oak", metres: 60, offAxis: 100 }).item, "oak");
  assert.equal(keepAsideFind(beech, null), null);
});

test("something aside is said when it is nearer than the farthest find ahead, or nothing is ahead", () => {
  assert.equal(asideWorthSaying(60, [20, 80], false), true);
  assert.equal(asideWorthSaying(85, [20, 80], false), false);
  assert.equal(asideWorthSaying(85, [20, 80], true), true, "a pill already up does not blink at the edge");
  assert.equal(asideWorthSaying(900, [], false), true);
  assert.equal(asideWorthSaying(undefined, [], false), false);
});

test("the filters are only mentioned when what they hide is much closer", () => {
  assert.equal(hiddenWorthSaying(20, 60, false), true);
  assert.equal(hiddenWorthSaying(35, 60, false), false, "more than half as far");
  assert.equal(hiddenWorthSaying(5, 30, false), false, "under 30 m nearer");
  assert.equal(hiddenWorthSaying(34, 60, true), true, "a line already up does not come and go at the edge");
  assert.equal(hiddenWorthSaying(200, Infinity, false), true, "nothing matches inside the walk");
  assert.equal(hiddenWorthSaying(Infinity, Infinity, false), false);
});
