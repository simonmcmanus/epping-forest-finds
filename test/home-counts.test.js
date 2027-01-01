/**
 * The homepage quotes dataset sizes as marketing copy. Those numbers drift
 * every time a regeneration script runs -- spec.md's own figures were stale by
 * hundreds before this test existed -- and a public page cannot afford to be
 * caught out by that.
 *
 * So the counts live in the committed index.html (the page works with no build
 * step, which is the point of it) and this test holds them to the real data.
 * When a dataset grows, this fails and the copy gets corrected in the same
 * change. Run `node scripts/count-datasets.js` to see the current values.
 *
 * See spec/spec-marketing.md section 4.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const { readCounts, formatCount } = require("../scripts/count-datasets.js");

const ROOT = path.join(__dirname, "..");

function readHomepage() {
  return fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
}

/** The words of the page, for its headline claims. The story's figures are checked in test/home-story.test.js. */
function readHomepageText() {
  return readHomepage()
    .replace(/<script[\s\S]*?<\/script>/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ");
}

test("every dataset the homepage quotes can still be read", () => {
  const counts = readCounts(ROOT);
  for (const [name, value] of Object.entries(counts)) {
    assert.ok(
      Number.isInteger(value) && value > 0,
      `count for ${name} should be a positive integer, got ${value}`
    );
  }
});

test("the homepage's opening gives the size of the veteran register, and the count sync keeps it there and in the marketing spec", () => {
  const { updateHomepage, updateMarketingSpec } = require("../scripts/sync-homepage-counts.js");
  const counts = readCounts(ROOT);
  const figure = formatCount(counts.veteranTrees);
  assert.ok(readHomepageText().includes(`A free, offline map of ${figure} veteran trees, forest paths`));
  const opening = `offline map of <strong>${figure}</strong> veteran trees`;
  const html = readHomepage();
  assert.ok(html.includes(opening));
  assert.ok(updateHomepage(html.replace(opening, "offline map of <strong>1</strong> veteran trees"), counts).includes(opening));
  const spec = fs.readFileSync(path.join(ROOT, "spec", "spec-marketing.md"), "utf8");
  const line = `offline map of ${figure} veteran trees`;
  assert.ok(spec.includes(line));
  assert.ok(updateMarketingSpec(spec.replace(line, "offline map of 1 veteran trees"), counts).includes(line));
  assert.ok(counts.trees > counts.veteranTrees, "the notable trees add the public and protected ones to the register");
});

test("Find your way links to every category, and the count sync hides one that has nothing in it", () => {
  const { updateHomepage } = require("../scripts/sync-homepage-counts.js");
  const inventory = require("../scripts/report/map-inventory.js").buildInventory(ROOT);
  const html = readHomepage();
  const kinds = inventory.groups.flatMap((group) => group.subfilters);
  const item = (kind, hidden) => `<li data-nearby="${kind.key}"${hidden ? " hidden" : ""}><a href="/nearby/${kind.key.replace(/_/g, "-")}/">`;
  for (const kind of kinds) assert.ok(html.includes(item(kind, kind.count === 0)), kind.key);
  const shops = kinds.find((kind) => kind.key === "shops");
  const empty = { ...inventory, groups: inventory.groups.map((group) => ({ ...group, subfilters: group.subfilters.map((kind) => (kind.key === "shops" ? { ...kind, count: 0 } : kind)) })) };
  const without = updateHomepage(html, readCounts(ROOT), empty);
  assert.ok(without.includes(item(shops, true)));
  assert.equal(updateHomepage(without, readCounts(ROOT), inventory), html);
});

test("the count sync corrects the marketing spec too", () => {
  const { updateMarketingSpec } = require("../scripts/sync-homepage-counts.js");
  const counts = readCounts(ROOT);
  const specPath = path.join(ROOT, "spec", "spec-marketing.md");
  const stale = fs.readFileSync(specPath, "utf8").replace(/[\d,]+( pubs, cafés and shops)/, "123$1");

  const fixed = updateMarketingSpec(stale, counts);
  assert.ok(
    fixed.includes(`${formatCount(counts.food)} pubs, cafés and shops`),
    "spec-marketing.md §3.4 should be brought back in line with the data"
  );
});

test("every quoted count already matches -- sync is a no-op on a clean tree", () => {
  // If this fails, either the committed copy has drifted (run
  // `node scripts/sync-homepage-counts.js`) or the sync script's anchors no
  // longer find the numbers, which would make it silently stop working.
  const { sync } = require("../scripts/sync-homepage-counts.js");
  const { stale } = sync({ check: true });
  assert.deepStrictEqual(stale, [], `these files quote a stale count: ${stale.join(", ")}`);
});

test("what a search or a shared link says of the page leads with the size of the veteran register, and the count sync keeps it there", () => {
  const { updateHomepage } = require("../scripts/sync-homepage-counts.js");
  const counts = readCounts(ROOT);
  const figure = formatCount(counts.veteranTrees);
  const head = (html) => html.slice(0, html.indexOf("</head>"));
  const descriptions = (html) => ['name="description"', 'property="og:description"'].map((which) => new RegExp(`<meta ${which} content="([^"]*)"`).exec(head(html))[1]);
  const html = readHomepage();
  const texts = descriptions(html);
  for (const text of texts) assert.ok(text.startsWith(`Explore ${figure} veteran trees`), text);
  // and no other number of trees is anywhere in the head, structured data included
  assert.deepEqual(new Set(head(html).match(/\d[\d,]*(?= (?:\w+ )?trees)/g)), new Set([figure]));
  assert.deepEqual(descriptions(updateHomepage(html.replaceAll(`${figure} veteran trees`, "1 veteran trees"), counts)), texts);
});
