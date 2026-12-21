"use strict";
// Stage motion: a coin that can still be earned pulses, an earned one is still, and reduced motion shows both static.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { walkCoinStateMarkup } = require("../js/walks.js");

const css = fs.readFileSync(path.join(__dirname, "../css/inspector.css"), "utf8");
const blocks = (query) => {
  const out = [];
  let at = css.indexOf(query);
  while (at !== -1) {
    let depth = 0, i = css.indexOf("{", at);
    const start = i;
    for (; i < css.length; i++) { if (css[i] === "{") depth++; else if (css[i] === "}" && --depth === 0) break; }
    out.push(css.slice(start, i + 1));
    at = css.indexOf(query, i);
  }
  return out.join("\n");
};

test("only the pending coin carries the pulsing state class; earned and none do not", () => {
  assert.match(walkCoinStateMarkup("pending"), /class="walk-coin-state is-pending"/);
  assert.match(walkCoinStateMarkup("earned"), /class="walk-coin-state is-earned"/);
  assert.equal(walkCoinStateMarkup("none"), "");
});

test("the pending coin pulses with one shared keyframes, and the earned coin has no animation", () => {
  assert.equal((css.match(/@keyframes walk-coin-pulse\b/g) || []).length, 1);
  const motion = blocks("@media (prefers-reduced-motion: no-preference)");
  assert.match(motion, /\.walk-coin-state\.is-pending \.walk-coin-icon \{[^}]*animation: walk-coin-pulse/);
  assert.doesNotMatch(css, /\.walk-coin-state\.is-earned[^{]*\{[^}]*animation/);
});

test("reduced motion shows the pulse and the stage entrance static", () => {
  const reduced = blocks("@media (prefers-reduced-motion: reduce)");
  assert.match(reduced, /\.walk-coin-state\.is-pending \.walk-coin-icon \{ animation: none/);
  const entrance = blocks("@media (prefers-reduced-motion: no-preference)");
  assert.match(entrance, /\.walk-stop-body > :not\(\.walk-stop-head\) \{ animation: town-about-rise/);
});
