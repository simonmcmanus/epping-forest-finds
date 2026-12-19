const test = require("node:test");
const assert = require("node:assert/strict");
const { pressIsTap } = require("../js/shared.js");

test("a mouse press stays a tap only within 4 px", () => {
  assert.equal(pressIsTap("mouse", 2, 2), true);
  assert.equal(pressIsTap("mouse", 3, 3), false);
});

test("a finger or pen press stays a tap within 10 px of where it landed", () => {
  assert.equal(pressIsTap("touch", 5, 4), true);
  assert.equal(pressIsTap("pen", 0, 10), true);
  assert.equal(pressIsTap("touch", 8, 7), false);
  assert.equal(pressIsTap("touch", 30, 0), false);
});
