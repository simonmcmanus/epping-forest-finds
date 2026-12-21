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

test("walk list tiles and an open walk's stops carry an index that staggers their entrance, and reduced motion keeps them still", () => {
  const { walkCardMarkup, walkDetailMarkup } = require("../js/walks.js");
  const esc = (s) => String(s);
  const walk = { id: "w", title: "W", stops: [{ name: "A", lat: 51, lon: 0 }, { name: "B", lat: 51, lon: 0 }, { name: "C", lat: 51, lon: 0 }] };
  const tiles = [0, 1, 2].map((i) => walkCardMarkup(walk, null, "3 stops", esc, { index: i }));
  tiles.forEach((tile, i) => assert.match(tile, new RegExp(`^<li style="--walk-index:${i}">`)));
  const detail = walkDetailMarkup({ walk, progress: { status: "in-progress", reached: [] }, summary: "", startLine: "", coinIconHtml: "", stats: [] }, esc);
  [0, 1, 2].forEach((i) => assert.match(detail, new RegExp(`<li class="walk-stop-item" style="--walk-index:${i}">`)));
  const enter = blocks("@media (prefers-reduced-motion: no-preference)");
  assert.match(enter, /\.walk-list--enter > li\s*\{[^}]*town-about-rise[^}]*--walk-index[^}]*var\(--motion-/);
  assert.match(enter, /\.walk-detail \.walk-stop-item\s*\{[^}]*town-about-rise[^}]*--walk-index/);
  assert.doesNotMatch(css.replace(/@media \(prefers-reduced-motion: no-preference\)\s*\{[^]*?\n\}/g, ""), /\.walk-detail \.walk-stop-item\s*\{[^}]*animation/);
});
