"use strict";
// The marketing homepage links to every town's hub with plain crawlable links, and stays independent of the app.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const HOME = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
const TOWNS = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "towns.json"), "utf8")).towns;

test("the homepage's one map section links to every town hub with plain links", () => {
  const block = /<section class="counts"[\s\S]*?<ul class="town-browse"[^>]*>([\s\S]*?)<\/ul>/.exec(HOME);
  assert.ok(block, "town list inside the What's on the map section");
  for (const town of TOWNS) assert.ok(block[1].includes(`<a href="/places/${town.slug}/">Places in ${town.name}</a>`), town.slug);
  assert.equal((block[1].match(/<a /g) || []).length, TOWNS.length);
});

test("the homepage block uses no app CSS, script or icon", () => {
  assert.doesNotMatch(HOME, /css\/inspector|css\/app|js\/app\.js|data\/icons/);
});

test("each town's homepage badge is a copy of the app's art, at the size the map's labels use", () => {
  for (const town of TOWNS) {
    const copy = fs.readFileSync(path.join(ROOT, "assets", "home", "town-badges", `${town.slug}-96.png`));
    assert.ok(copy.equals(fs.readFileSync(path.join(ROOT, "data", "icons", `town-${town.slug}-badge-96.png`))), `${town.slug} is the app's art`);
  }
});
