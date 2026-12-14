"use strict";
// The marketing homepage links to every town's hub with plain crawlable links, and stays independent of the app.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const HOME = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
const TOWNS = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "towns.json"), "utf8")).towns;

test("the homepage has a Places by town block linking to every town hub", () => {
  const block = /<section class="town-links"[\s\S]*?<\/section>/.exec(HOME);
  assert.ok(block, "Places by town section");
  assert.match(block[0], /<h2[^>]*>Places by town<\/h2>/);
  for (const town of TOWNS) assert.ok(block[0].includes(`<a href="/towns/${town.slug}/">Places in ${town.name}</a>`), town.slug);
  assert.equal((block[0].match(/<a /g) || []).length, TOWNS.length);
});

test("the homepage block uses no app CSS, script or icon", () => {
  assert.doesNotMatch(HOME, /css\/inspector|css\/app|js\/app\.js|data\/icons/);
});
