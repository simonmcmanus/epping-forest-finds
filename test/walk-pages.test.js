"use strict";
// A walk has its own real address, /walks/<id>/: the app page itself with the walk as static markup, so a refresh or a
// direct visit shows the walk before (and without) the app's script. Mirrors the town pages (test/town-category-pages.test.js).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { renderWalkPage, collectWalkPages, listWalkPagePaths, generateWalkPages } = require("../scripts/generate-find-pages.js");
const { collectUrls } = require("../scripts/generate-sitemap.js");
const { loadAppRules } = require("../scripts/report/map-inventory.js");

const ROOT = path.join(__dirname, "..");
const APP_HTML = fs.readFileSync(path.join(ROOT, "app.html"), "utf8");

function pageFor(id) {
  const { pages } = collectWalkPages(ROOT);
  const entry = pages.find((page) => page.walk.id === id);
  assert.ok(entry, `${id} has a page`);
  return { entry, html: renderWalkPage(APP_HTML, { ...entry, rules: loadAppRules() }) };
}

test("a multi-stop walk's page has one h1, a self canonical, and every stop listed", () => {
  const { entry, html } = pageFor("buckhurst-hill-pub-crawl");
  const h1s = html.match(/<h1[ >]/g) || [];
  assert.equal(h1s.length, 1);
  assert.match(html, new RegExp(`<h1 id="inspectorTitle">${entry.walk.title.replace(/[()]/g, ".")}</h1>`));
  assert.ok(html.includes('<link rel="canonical" href="https://www.eppingforestfinds.uk/walks/buckhurst-hill-pub-crawl/">'));
  const list = html.match(/<ol class="walk-static-stops">([^]*?)<\/ol>/);
  assert.ok(list, "the stops are an ordered list");
  for (const stop of entry.walk.stops) assert.ok(list[1].includes(stop.name.replace(/&/g, "&amp;")), `stop ${stop.name} is listed`);
  assert.match(html, /<noscript>[^]*opens in the app/i, "a no-JS visitor is told the walk opens in the app");
  assert.match(html, /application\/ld\+json/);
});

test("a walk page is the app page itself and shows no coins", () => {
  const { html } = pageFor("buckhurst-hill-pub-crawl");
  assert.ok(html.includes('<script src="js/app.js'), "the live app takes over");
  assert.ok(!/coin/i.test(html.match(/<aside id="inspector"[^]*?<\/aside>/)[0]), "no coins on a public walk page");
});

test("no generated walk page carries a walk card's checkpoint coin chip (coins are live-app only)", () => {
  const { pages } = collectWalkPages(ROOT);
  for (const entry of pages) {
    const html = renderWalkPage(APP_HTML, { ...entry, rules: loadAppRules() });
    assert.ok(!/walk-card-coin-total/.test(html), `${entry.walk.id} has no coin chip`);
  }
});

test("a trail walk (one start stop) also has a page with its km, duration and start", () => {
  const { entry, html } = pageFor("golden-hill-trail");
  assert.ok(html.includes("2.6 km"));
  assert.ok(html.includes("Approximately 30 minutes"));
  assert.ok(html.includes("Golding’s Hill Pond"));
  assert.ok(html.includes(entry.walk.title));
});

test("a walk with no stops or no start name gets no page", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "walkpages-"));
  fs.mkdirSync(path.join(dir, "data"));
  fs.copyFileSync(path.join(ROOT, "data", "walks.json"), path.join(dir, "data", "walks.json"));
  const trails = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "walks-trails.json"), "utf8"));
  trails.walks[0].stops = [];
  trails.walks[1].start = { ...trails.walks[1].start, name: "" };
  fs.writeFileSync(path.join(dir, "data", "walks-trails.json"), JSON.stringify(trails));
  const { pages, skipped } = collectWalkPages(ROOT, { trailsFile: path.join(dir, "data", "walks-trails.json") });
  assert.ok(!pages.some((page) => page.walk.id === trails.walks[0].id || page.walk.id === trails.walks[1].id));
  assert.deepEqual(skipped.filter((id) => id !== "beech-trail-legacy").sort(), [trails.walks[0].id, trails.walks[1].id].sort());
});

test("the sitemap lists exactly the walk pages on disk", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "walkpages-"));
  fs.mkdirSync(path.join(dir, "walks", "a-walk"), { recursive: true });
  fs.writeFileSync(path.join(dir, "walks", "a-walk", "index.html"), "x");
  fs.mkdirSync(path.join(dir, "walks", "empty"), { recursive: true });
  assert.deepEqual(listWalkPagePaths(dir), ["/walks/a-walk/"]);
});

// Reuse terms for data/walks-trails.json are unconfirmed (data/README.md): its pages are noindex and out of the sitemap,
// and a placeholder titled "verify before publishing" gets no page.
function builtWalkSite() {
  const site = fs.mkdtempSync(path.join(os.tmpdir(), "walk-site-"));
  fs.symlinkSync(path.join(ROOT, "app.html"), path.join(site, "app.html"));
  fs.symlinkSync(path.join(ROOT, "data"), path.join(site, "data"));
  generateWalkPages(site);
  return site;
}
const ROBOTS = /<meta\s+name="robots"[^>]*>/gi;

test("a walks.json walk page is indexable and listed in the sitemap", () => {
  const site = builtWalkSite();
  const html = fs.readFileSync(path.join(site, "walks/buckhurst-hill-pub-crawl/index.html"), "utf8");
  assert.ok(!/noindex/i.test(html));
  assert.ok(listWalkPagePaths(site).includes("/walks/buckhurst-hill-pub-crawl/"));
  assert.ok(collectUrls(site).some((url) => url.loc === "/walks/buckhurst-hill-pub-crawl/"));
});

test("a trail walk page is noindex (one robots meta) and absent from the sitemap", () => {
  const site = builtWalkSite();
  const html = fs.readFileSync(path.join(site, "walks/holly-trail/index.html"), "utf8");
  assert.deepEqual(html.match(ROBOTS), ['<meta name="robots" content="noindex, follow">']);
  assert.ok(!listWalkPagePaths(site).includes("/walks/holly-trail/"));
  assert.ok(!collectUrls(site).some((url) => url.loc === "/walks/holly-trail/"));
});

test("a walk titled 'verify before publishing' has no page", () => {
  const site = builtWalkSite();
  assert.ok(!fs.existsSync(path.join(site, "walks/beech-trail-legacy")));
  assert.ok(!listWalkPagePaths(site).includes("/walks/beech-trail-legacy/"));
});
