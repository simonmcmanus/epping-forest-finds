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

test("each town row carries the town's tagline and a homepage copy of the app's badge for it", () => {
  for (const town of TOWNS) {
    const row = new RegExp(`<button type="button" class="town-row" data-town="${town.slug}"[\\s\\S]*?</button>`).exec(HOME);
    assert.ok(row, `${town.slug} has a row`);
    assert.ok(row[0].includes(`<span class="town-row-name">${town.name}</span>`), town.slug);
    assert.ok(row[0].includes(`<span class="town-row-meta">${town.tagline}</span>`), town.slug);
    for (const size of [96, 192]) {
      assert.ok(row[0].includes(`assets/home/town-badges/${town.slug}-${size}.png`), `${town.slug} ${size}`);
      const copy = fs.readFileSync(path.join(ROOT, "assets", "home", "town-badges", `${town.slug}-${size}.png`));
      assert.ok(copy.equals(fs.readFileSync(path.join(ROOT, "data", "icons", `town-${town.slug}-badge-${size}.png`))), `${town.slug} ${size} is the app's art`);
    }
  }
});
