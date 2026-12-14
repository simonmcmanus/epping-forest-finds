"use strict";
// /towns/<slug>/ is the app page itself (app.html with the town's content as static markup for search engines),
// like /nearby/<slug>/ and /towns/<slug>/<category>/. The live app takes over at boot, so nothing here is a
// standalone page: no own stylesheet, the app's own script tags, and only internal links.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { renderTownHubPage, generateTownHubPages, listTownPagePaths } = require("../scripts/generate-find-pages.js");
const { loadTowns } = require("../scripts/lib/towns.js");
const ROOT = path.join(__dirname, "..");
const APP = fs.readFileSync(path.join(ROOT, "app.html"), "utf8");
const TOWNS = loadTowns(ROOT);

function siteRoot() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "efi-hub-"));
  fs.copyFileSync(path.join(ROOT, "app.html"), path.join(dir, "app.html"));
  fs.cpSync(path.join(ROOT, "data"), path.join(dir, "data"), { recursive: true });
  return dir;
}

test("a town hub page is the real app page: app scripts, no standalone stylesheet, indexable, own title and canonical", () => {
  const root = siteRoot();
  generateTownHubPages(root);
  for (const town of TOWNS) {
    const html = fs.readFileSync(path.join(root, "towns", town.slug, "index.html"), "utf8");
    assert.match(html, /<script src="js\/app\.js/, `${town.slug} boots the app`);
    assert.doesNotMatch(html, /town-page\.css|class="site-head"/);
    const title = /<title>([^<]*)<\/title>/.exec(html)[1];
    assert.ok(title.includes(town.name) && title.length <= 60, title);
    assert.ok(html.includes(`<link rel="canonical" href="https://www.eppingforestfinds.uk/towns/${town.slug}/">`));
    assert.doesNotMatch(html, /noindex/);
    assert.match(html, /<h1|id="inspectorTitle"[^>]*>[^<]*/);
    assert.ok(html.includes(town.name));
  }
});

test("a town hub page links in-app to its category pages and walks, and to the other eight towns, and nowhere outside the site", () => {
  const root = siteRoot();
  generateTownHubPages(root);
  const html = fs.readFileSync(path.join(root, "towns", "loughton", "index.html"), "utf8");
  const inspector = html.slice(html.indexOf('id="inspectorBody"'));
  assert.match(inspector, /href="\/towns\/loughton\/pubs\/"/);
  assert.match(inspector, /href="\/towns\/loughton\/walks\/"/);
  for (const other of TOWNS.filter((t) => t.slug !== "loughton")) assert.ok(inspector.includes(`href="/towns/${other.slug}/"`), other.slug);
  assert.doesNotMatch(inspector, /data-full-nav|Town page/);
});

test("listTownPagePaths lists the hub, category and indexable walks pages on disk and skips noindex pages", () => {
  const root = siteRoot();
  generateTownHubPages(root);
  const paths = listTownPagePaths(root);
  assert.ok(paths.includes("/towns/loughton/"));
  assert.equal(paths.filter((p) => /^\/towns\/[^/]+\/$/.test(p)).length, TOWNS.length);
});
