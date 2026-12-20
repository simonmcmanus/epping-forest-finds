const test = require("node:test");
const assert = require("node:assert/strict");
const { pressIsTap } = require("../js/shared.js");

test("a mouse press stays a tap only within 4 px", () => {
  assert.equal(pressIsTap("mouse", 2, 2), true);
  assert.equal(pressIsTap("mouse", 3, 3), false);
  assert.equal(pressIsTap("mouse", 2.5, 2.5), false, "a mouse keeps the summed-axis rule: 5 px is a drag");
});

test("a finger or pen press stays a tap within 10 px of where it landed", () => {
  assert.equal(pressIsTap("touch", 5, 4), true);
  assert.equal(pressIsTap("pen", 0, 10), true);
  assert.equal(pressIsTap("touch", 8, 7), false);
  assert.equal(pressIsTap("touch", 30, 0), false);
  assert.equal(pressIsTap("touch", 6, 6), true, "a finger uses straight-line distance: 8.5 px is a tap");
});
