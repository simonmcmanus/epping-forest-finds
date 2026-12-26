"use strict";
// The marketing homepage links to every town's hub with plain crawlable links, and stays independent of the app.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const HOME = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
const TOWNS = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "towns.json"), "utf8")).towns;

test("the homepage has a Find your way card linking to every town hub", () => {
  const block = /<div class="index-towns">[\s\S]*?<\/div>/.exec(HOME);
  assert.ok(block, "the towns of Find your way");
  for (const town of TOWNS) assert.ok(block[0].includes(`<a href="/places/${town.slug}/">${town.name}</a>`), town.slug);
  assert.equal((block[0].match(/<a /g) || []).length, TOWNS.length + 1, "and one to all of them");
});

test("the homepage block uses no app CSS, script or icon", () => {
  assert.doesNotMatch(HOME, /css\/inspector|css\/app|js\/app\.js|data\/icons/);
});
