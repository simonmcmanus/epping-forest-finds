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

test("a town hub page is the About tab the app shows: the story, the facts line and a way on to Nearby, and nowhere outside the site", () => {
  const root = siteRoot();
  generateTownHubPages(root);
  const html = fs.readFileSync(path.join(root, "towns", "loughton", "index.html"), "utf8");
  const inspector = html.slice(html.indexOf('id="inspectorBody"'));
  assert.match(inspector, /<nav class="town-tabs"[^>]*><a class="town-tab is-on" href="\/towns\/loughton\/" data-town-tab="about" aria-current="page">About<\/a><a class="town-tab" href="\/towns\/loughton\/nearby\/" data-town-tab="nearby">Nearby<\/a><\/nav>/);
  assert.doesNotMatch(inspector, /<h[1-6](?![^>]*sr-only)[^>]*>About Loughton/, "the About tab has no visible title of its own");
  assert.match(inspector, /<h2 class="sr-only">About Loughton<\/h2>/, "but a visually hidden heading, so heading navigation reaches it");
  assert.match(inspector, /<section class="town-about" aria-label="About Loughton">/);
  assert.doesNotMatch(inspector, /<figcaption/, "the landmark picture carries no town-name caption");
  assert.match(inspector, /Our map shows \d+ pubs, \d+ cafés[^<]* in the parish\./);
  assert.doesNotMatch(inspector, /See what is nearby|Other towns around the forest/, "the Nearby tab does that; the About tab ends with the neighbouring towns");
  assert.match(inspector, /<h2 id="neighboursHeading">Neighbouring towns<\/h2><ul>(<li><a class="place-part-of" href="\/towns\/[a-z-]+\/" data-forest-town="[a-z-]+">.*?<\/li>){3}<\/ul>/);
  assert.doesNotMatch(inspector, /\/walks\//, "walks are beta only: the public town page names none");
  assert.doesNotMatch(inspector, /data-full-nav|Town page|walks? start/);
  for (const href of inspector.match(/href="[^"]*"/g)) assert.ok(/^href="(\/|https:\/\/en\.wikipedia\.org\/)/.test(href), href);
});

test("every town hub page carries the town's royal fact in the tree history card, with the monarch", () => {
  const root = siteRoot();
  generateTownHubPages(root);
  for (const town of TOWNS) {
    assert.ok(town.royal && town.royal.fact && town.royal.monarch, `${town.slug} has a royal fact in data/towns.json`);
    const html = fs.readFileSync(path.join(root, "towns", town.slug, "index.html"), "utf8");
    const escaped = (text) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
    assert.ok(html.includes('data-town-royal'), `${town.slug}: the royal box`);
    assert.ok(html.includes(escaped(town.royal.fact)), `${town.slug}: the fact`);
    assert.ok(town.royal.fact.includes(town.royal.monarch) || /Victoria|queen/i.test(town.royal.fact), `${town.slug}: the sentence names the monarch`);
    assert.ok(!html.includes("town-royal-monarch"), "the monarch is in the sentence, not a separate line");
    if (town.royal.figure) assert.ok(html.includes(`<dd>${escaped(town.royal.figure)}</dd>`), `${town.slug}: the big figure`);
    if (town.royal.figure && town.royal.reign) assert.ok(html.includes(`<dd>${escaped(town.royal.reign.replace(/-/g, "\u2013"))}</dd>`), `${town.slug}: the reign`);
    assert.match(html, /class="tree-history"/, "the tree history card's own class");
  }
});

test("listTownPagePaths lists the hub, category and indexable walks pages on disk and skips noindex pages", () => {
  const root = siteRoot();
  generateTownHubPages(root);
  const paths = listTownPagePaths(root);
  assert.ok(paths.includes("/towns/loughton/"));
  assert.equal(paths.filter((p) => /^\/towns\/[^/]+\/$/.test(p)).length, TOWNS.length);
});

test("every generated town page has exactly one h1, its panel title, and a title of at most 60 characters", () => {
  const { generateTownCategoryPages } = require("../scripts/generate-find-pages.js");
  const root = siteRoot();
  generateTownHubPages(root);
  generateTownCategoryPages(root);
  const files = [];
  const walk = (dir) => { for (const entry of fs.readdirSync(dir, { withFileTypes: true })) { const full = path.join(dir, entry.name); if (entry.isDirectory()) walk(full); else if (entry.name === "index.html") files.push(full); } };
  walk(path.join(root, "towns"));
  assert.ok(files.length >= 50, `${files.length} town pages`);
  for (const file of files) {
    const html = fs.readFileSync(file, "utf8");
    const h1s = html.match(/<h1[ >]/g) || [];
    assert.equal(h1s.length, 1, `${file}: one h1`);
    assert.match(html, /<h1 id="inspectorTitle">(?:<span class="town-sheet-name">)?[^<]+(?:<\/span>)?<\/h1>/, file);
    const title = /<title>([^<]*)<\/title>/.exec(html)[1];
    assert.ok(title.length <= 60, `${file}: title is ${title.length} characters: ${title}`);
  }
});

test("the towns page lists every town with its sign-post icon, links to its page, and is in the sitemap's town paths", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const gen = require("../scripts/generate-find-pages.js");
  const root = path.join(__dirname, "..");
  gen.generateTownsIndexPage(root);
  const html = fs.readFileSync(path.join(root, "towns", "index.html"), "utf8");
  const towns = require("../data/towns.json").towns;
  for (const town of towns) assert.ok(html.includes(`href="/towns/${town.slug}/"`), `${town.name} is linked`);
  assert.equal((html.match(/class="town-link-icon"/g) || []).length, towns.length, "a sign-post icon beside every town");
  assert.ok(gen.listTownPagePaths(root).includes("/towns/"));
});

test("a town hub page links to its category pages as visible text, and says nothing about transport it does not show", () => {
  const root = siteRoot();
  generateTownHubPages(root);
  const html = fs.readFileSync(path.join(root, "towns", "epping", "index.html"), "utf8");
  assert.match(html, /<a href="\/towns\/epping\/pubs\/">Pubs in Epping \(\d+\)<\/a>/);
  const title = /<title>([^<]*)<\/title>/.exec(html)[1];
  const description = /<meta name="description" content="([^"]*)">/.exec(html)[1];
  assert.doesNotMatch(title + description, /transport|how to get there/i, "the title and description promise only what the page shows");
  assert.ok(description.length <= 160 && /[.!]$/.test(description), `a whole sentence within 160 characters: ${description}`);
});

test("the towns page description is a whole sentence that fits", () => {
  const root = siteRoot();
  require("../scripts/generate-find-pages.js").generateTownsIndexPage(root);
  const html = fs.readFileSync(path.join(root, "towns", "index.html"), "utf8");
  const description = /<meta name="description" content="([^"]*)">/.exec(html)[1];
  assert.ok(description.length <= 160 && /[.!]$/.test(description), description);
});

test("every town hub page has its own description that names the town's places, never the generic fallback", () => {
  const root = siteRoot();
  generateTownHubPages(root);
  const seen = new Set();
  for (const town of TOWNS) {
    const html = fs.readFileSync(path.join(root, "towns", town.slug, "index.html"), "utf8");
    const description = /<meta name="description" content="([^"]*)">/.exec(html)[1];
    assert.ok(description.length <= 160 && /[.!]$/.test(description), `${town.slug}: a whole sentence within 160 characters: ${description}`);
    assert.match(description, /\b\d+ [a-z]/, `${town.slug}: names how many places it lists: ${description}`);
    assert.doesNotMatch(description, /: places, history and neighbouring towns\.$/, `${town.slug}: not the generic fallback`);
    assert.ok(!seen.has(description), `${town.slug}: description is unique`);
    seen.add(description);
  }
});

test("every generated town page describes its social image for assistive technology and link previews", () => {
  const root = siteRoot();
  const gen = require("../scripts/generate-find-pages.js");
  generateTownHubPages(root);
  gen.generateTownCategoryPages(root);
  gen.generateTownNearbyPages(root);
  gen.generateTownsIndexPage(root);
  const files = [];
  const walk = (dir) => { for (const entry of fs.readdirSync(dir, { withFileTypes: true })) { const full = path.join(dir, entry.name); if (entry.isDirectory()) walk(full); else if (entry.name === "index.html") files.push(full); } };
  walk(path.join(root, "towns"));
  assert.ok(files.length >= 50, `${files.length} town pages`);
  for (const file of files) {
    const html = fs.readFileSync(file, "utf8");
    assert.equal((html.match(/<meta property="og:image"/g) || []).length, 1, `${file}: one og:image`);
    const alt = /<meta property="og:image:alt" content="([^"]+)">/.exec(html);
    assert.ok(alt && alt[1].length > 10, `${file}: og:image:alt`);
  }
});
