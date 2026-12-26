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

/**
 * Strip the markup when checking headline marketing claims; the structured
 * inventory assertions below inspect its group and subfilter markup directly.
 */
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

test("the grouped homepage inventory matches the app's map inventory", () => {
  const html = readHomepage();
  const inventory = require("../scripts/report/map-inventory.js").buildInventory(ROOT);
  assert.match(html, new RegExp(`inventory-total[\\s\\S]*?<strong>${formatCount(inventory.total)}</strong>`));
  for (const group of inventory.groups) {
    const block = html.match(new RegExp(`data-inventory-group="${group.key}"([\\s\\S]*?)</section>`));
    assert.ok(block, `the homepage should show the ${group.label} group`);
    assert.ok(block[1].includes(`<strong>${formatCount(group.count)}</strong>`));
    for (const subfilter of group.subfilters) {
      const label = subfilter.label.replace(/&/g, "&amp;").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      assert.match(block[1], new RegExp(`<dt><a href="/nearby/${subfilter.key.replace(/_/g, "-")}/"><img[^>]*>${label}</a></dt><dd>${formatCount(subfilter.count)}</dd>`));
    }
  }
  assert.match(html, new RegExp(`data-inventory-always[\\s\\S]*?<strong>${formatCount(inventory.alwaysShown.count)}</strong>`));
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

/**
 * The test above says when the page is wrong. It took a person reading the
 * failure and editing the copy to make it right again -- which the weekly
 * data run, which changes the food count unattended, could not do. Every data
 * change it proposed therefore arrived with this suite already red.
 * scripts/sync-homepage-counts.js closes that loop, so it has to actually
 * correct a stale page rather than merely notice one.
 */
test("the count sync corrects a homepage that has drifted", () => {
  const { updateHomepage } = require("../scripts/sync-homepage-counts.js");
  const counts = readCounts(ROOT);
  const inventory = require("../scripts/report/map-inventory.js").buildInventory(ROOT);
  const stale = readHomepage().replace(
    /(<dt><a href="\/nearby\/shops\/"><img[^>]*>Shops<\/a><\/dt><dd>)[\d,]+(<\/dd>)/,
    "$1123$2"
  );

  assert.notStrictEqual(stale, readHomepage(), "the fixture should actually be stale");
  const fixed = updateHomepage(stale, counts, inventory);
  const shops = inventory.groups.find(group => group.key === "food").subfilters.find(item => item.key === "shops");
  assert.ok(
    new RegExp(`<dt><a href="/nearby/shops/"><img[^>]*>Shops</a></dt><dd>${formatCount(shops.count)}</dd>`).test(fixed),
    "sync-homepage-counts.js should put the real shop count back"
  );
  assert.ok(!fixed.includes(">123<"), "the stale number should be gone");
});

test("the count sync corrects the headline total beside its map-pin icon", () => {
  const { updateHomepage } = require("../scripts/sync-homepage-counts.js");
  const counts = readCounts(ROOT);
  const inventory = require("../scripts/report/map-inventory.js").buildInventory(ROOT);
  const stale = readHomepage().replace(
    /(class="inventory-total"><img[^>]*><strong>)[\d,]+(<\/strong>)/,
    "$1123$2"
  );

  assert.notStrictEqual(stale, readHomepage(), "the fixture should actually be stale");
  assert.match(
    updateHomepage(stale, counts, inventory),
    new RegExp(`class="inventory-total"><img[^>]*><strong>${formatCount(inventory.total)}</strong>`)
  );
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

test("the search description ties tag numbers to the veteran trees, and the count sync keeps both figures", () => {
  const { updateHomepage } = require("../scripts/sync-homepage-counts.js");
  const counts = readCounts(ROOT);
  const description = (html) => html.match(/<meta name="description" content="([^"]*)"/)[1];
  const text = description(readHomepage());
  assert.ok(text.includes(`${formatCount(counts.trees)} notable trees`));
  assert.ok(text.includes(`${formatCount(counts.veteranTrees)} veteran trees by tag number`));
  const stale = readHomepage().replaceAll(`${formatCount(counts.veteranTrees)} veteran trees`, "1 veteran trees");
  assert.equal(description(updateHomepage(stale, counts)), text);
});
