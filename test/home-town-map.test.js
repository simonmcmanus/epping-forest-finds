"use strict";
// The homepage town map: a lazy teaser beside the plain town list, which stays the only route without JavaScript.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const HOME = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
const TOWNS = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "towns.json"), "utf8")).towns;
const block = () => (/<section class="town-links"[\s\S]*?<\/section>/.exec(HOME) || [""])[0];

test("the Browse places block offers one map slot, hidden until script shows it, beside the full town list", () => {
  assert.equal((HOME.match(/data-town-map/g) || []).length, 1);
  const slot = /<div[^>]*data-town-map[^>]*><\/div>/.exec(block());
  assert.ok(slot, "empty map container inside the section");
  assert.match(slot[0], /\shidden[\s>]/, "without JavaScript no blank box is shown");
  for (const town of TOWNS) assert.ok(block().includes(`<a href="/places/${town.slug}/">Places in ${town.name}</a>`), town.slug);
});

test("the town map script is deferred and comes after the page content, with no app CSS or script", () => {
  const tag = /<script[^>]*src="assets\/home\/town-map\.js"[^>]*>/.exec(HOME);
  assert.ok(tag, "town-map.js is loaded");
  assert.match(tag[0], /\sdefer[\s>]/);
  assert.ok(tag.index > HOME.indexOf("</main>"));
  assert.doesNotMatch(HOME, /(?:src|href)="\/?(?:js|css)\//);
});

test("the town map draws every town inside its frame with light outlines", () => {
  const { layoutTowns } = require("../assets/home/town-map.js");
  const map = layoutTowns(TOWNS);
  assert.deepEqual(map.towns.map((t) => t.slug), TOWNS.map((t) => t.slug));
  for (const town of map.towns) {
    assert.ok(town.points.length >= 3 && town.points.length <= 150, `${town.slug}: ${town.points.length} points`);
    for (const [x, y] of town.points.concat([town.label])) {
      assert.ok(x >= 0 && x <= map.width && y >= 0 && y <= map.height, `${town.slug} at ${x},${y}`);
    }
  }
  // North is up and east is right.
  const at = (slug) => map.towns.find((t) => t.slug === slug).label;
  assert.ok(at("epping")[1] < at("leytonstone")[1]);
  assert.ok(at("epping")[0] > at("leytonstone")[0]);
});
