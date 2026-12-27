"use strict";
// The marketing homepage links to every town's hub with plain crawlable links, and stays independent of the app.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { generate, listFindSlugs } = require("../scripts/generate-find-pages.js");

const ROOT = path.join(__dirname, "..");
const HOME = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
const TOWNS = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "towns.json"), "utf8")).towns;

test("the homepage has a Find your way card linking to every town hub", () => {
  const block = /<div class="index-towns">[\s\S]*?<\/div>/.exec(HOME);
  assert.ok(block, "the towns of Find your way");
  for (const town of TOWNS) assert.ok(block[0].includes(`<a href="/places/${town.slug}/">${town.name}</a>`), town.slug);
  assert.equal((block[0].match(/<a /g) || []).length, TOWNS.length + 1, "and one to all of them");
});

test("Find your way links to every page that is made under /nearby/", (t) => {
  /* the site as it is, with room of its own for what is made */
  const site = fs.mkdtempSync(path.join(os.tmpdir(), "nearby-"));
  t.after(() => fs.rmSync(site, { recursive: true, force: true }));
  for (const name of fs.readdirSync(ROOT)) if (!name.startsWith("nearby")) fs.symlinkSync(path.join(ROOT, name), path.join(site, name));
  generate(site);
  const slugs = listFindSlugs(site);
  assert.ok(slugs.includes("events") && slugs.includes("cows") && slugs.length > 20, slugs.join(" "));
  const block = /<div class="index-groups">[\s\S]*?<\/section>/.exec(HOME)[0];
  assert.deepEqual(slugs.filter((slug) => !block.includes(`<a href="/nearby/${slug}/">`)), [], "none is left out");
});

test("the homepage block uses no app CSS, script or icon", () => {
  assert.doesNotMatch(HOME, /css\/inspector|css\/app|js\/app\.js|data\/icons/);
});
