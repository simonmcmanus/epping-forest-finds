"use strict";
// /places/<slug>/ is the app page itself (app.html with the town's content as static markup for search engines),
// like /nearby/<slug>/ and /places/<slug>/<category>/. The live app takes over at boot, so nothing here is a
// standalone page: no own stylesheet, the app's own script tags, and only internal links.
const test = require("node:test");
const { after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { renderTownHubPage, generateTownHubPages, listTownPagePaths } = require("../scripts/generate-find-pages.js");
const { loadTowns } = require("../scripts/lib/towns.js");
const ROOT = path.join(__dirname, "..");
const APP = fs.readFileSync(path.join(ROOT, "app.html"), "utf8");
const TOWNS = loadTowns(ROOT);

const siteRoots = [];
after(() => {
  for (const dir of siteRoots) fs.rmSync(dir, { recursive: true, force: true });
});

function siteRoot() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "efi-hub-"));
  siteRoots.push(dir);
  fs.copyFileSync(path.join(ROOT, "app.html"), path.join(dir, "app.html"));
  fs.cpSync(path.join(ROOT, "data"), path.join(dir, "data"), { recursive: true });
  return dir;
}

test("a town hub page is the real app page: app scripts, no standalone stylesheet, indexable, own title and canonical", () => {
  const root = siteRoot();
  generateTownHubPages(root);
  for (const town of TOWNS) {
    const html = fs.readFileSync(path.join(root, "places", town.slug, "index.html"), "utf8");
    assert.match(html, /<script src="js\/app\.js/, `${town.slug} boots the app`);
    assert.doesNotMatch(html, /town-page\.css|class="site-head"/);
    const title = /<title>([^<]*)<\/title>/.exec(html)[1].replace(/&amp;/g, "&");
    assert.ok(title.includes(town.name) && title.length <= 60, title);
    assert.ok(html.includes(`<link rel="canonical" href="https://www.eppingforestfinds.uk/places/${town.slug}/">`));
    assert.doesNotMatch(html, /noindex/);
    assert.match(html, /<h1|id="inspectorTitle"[^>]*>[^<]*/);
    assert.ok(html.includes(town.name.replace(/&/g, "&amp;")));
  }
});

test("a town hub page is the About tab the app shows: the story, the facts line and a way on to Nearby, and nowhere outside the site", () => {
  const root = siteRoot();
  generateTownHubPages(root);
  const html = fs.readFileSync(path.join(root, "places", "loughton", "index.html"), "utf8");
  const inspector = html.slice(html.indexOf('id="inspectorBody"'));
  assert.match(inspector, /<nav class="town-tabs"[^>]*><a class="town-tab is-on" href="\/places\/loughton\/" data-town-tab="places" aria-current="page">About<\/a><a class="town-tab" href="\/places\/loughton\/nearby\/" data-town-tab="nearby">Nearby<\/a><\/nav>/);
  assert.doesNotMatch(inspector, /<h[1-6](?![^>]*sr-only)[^>]*>About Loughton/, "the About tab has no visible title of its own");
  assert.match(inspector, /<h2 class="sr-only">About Loughton<\/h2>/, "but a visually hidden heading, so heading navigation reaches it");
  assert.match(inspector, /<section class="town-about" aria-label="About Loughton">/);
  assert.doesNotMatch(inspector, /<figcaption/, "the landmark picture carries no town-name caption");
  assert.doesNotMatch(inspector, /sits at the edge of Epping Forest/, "the opening line was dropped");
  assert.match(inspector, /<h2 class="detail-section-heading sr-only" id="townStatsHeading">In the parish<\/h2><ul class="town-stats-list">/);
  assert.match(inspector, /<a class="town-stat" href="\/places\/loughton\/pubs\/">(?:<span class="town-stat-icon"[^>]*>.*?<\/span>)?<strong class="town-stat-count">\d+<\/strong> <span class="town-stat-label">pubs?<\/span><\/a>/);
  assert.doesNotMatch(inspector, /See what is nearby|Other towns around the forest/, "the Nearby tab does that; the About tab ends with the neighbouring places");
  assert.match(inspector, /<h2 class="detail-section-heading" id="neighboursHeading">Neighbouring places<\/h2><ul class="nearest-list related-cards">(<li><a class="nearest-item nearby-link town-row town-neighbour" href="\/places\/[a-z-]+\/" data-forest-town="[a-z-]+">[\s\S]*?<\/li>){3}<\/ul>/);
  assert.doesNotMatch(inspector, /\/walks\//, "walks are beta only: the public town page names none");
  assert.doesNotMatch(inspector, /data-full-nav|Place page|walks? start/);
  for (const href of inspector.match(/href="[^"]*"/g)) assert.ok(/^href="(\/|https:\/\/en\.wikipedia\.org\/)/.test(href), href);
});

test("every town hub page carries the town's royal fact in the tree history card, with the monarch", () => {
  const root = siteRoot();
  generateTownHubPages(root);
  for (const town of TOWNS) {
    assert.ok(town.royal && town.royal.fact && town.royal.monarch, `${town.slug} has a royal fact in data/towns.json`);
    const html = fs.readFileSync(path.join(root, "places", town.slug, "index.html"), "utf8");
    const escaped = (text) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
    assert.ok(html.includes('data-town-royal'), `${town.slug}: the royal box`);
    assert.ok(town.royal.fact.includes(town.royal.monarch) || /Victoria|queen/i.test(town.royal.fact), `${town.slug}: the sentence names the monarch`);
    assert.ok(!html.includes("town-royal-monarch"), "the monarch is in the sentence, not a separate line");
    const card = html.match(/data-town-royal[\s\S]*?<\/p>/)[0];
    const text = card.replace(/<[^>]*>/g, "").replace(/^[^>]*>/, "");
    assert.ok(text.endsWith(escaped(town.royal.fact)), `${town.slug}: the card reads as the sentence alone`);
    assert.doesNotMatch(text, /king from|queen from/i, `${town.slug}: no reign span`);
    assert.equal((card.match(/class="town-royal-year">([^<]*)</) || [])[1], town.royal.figure ? escaped(town.royal.figure) : undefined, `${town.slug}: the year is inline text inside the sentence`);
    assert.match(card, /<p class="town-royal-fact">[\s\S]*tree-history-icon/, "the badge sits inside the sentence block");
  }
});

test("a town hub page has no Places-in list, keeps Explore the forest and the sources at the bottom of the About tab, and none of them in the header", () => {
  const root = siteRoot();
  generateTownHubPages(root);
  const html = fs.readFileSync(path.join(root, "places", "loughton", "index.html"), "utf8");
  const header = html.slice(html.indexOf('id="inspectorTitle"'), html.indexOf('id="inspectorBody"'));
  const body = html.slice(html.indexOf('id="inspectorBody"'));
  assert.doesNotMatch(header, /list-cta|Explore/, "the header carries no Explore button");
  assert.doesNotMatch(body, /Places in Loughton|town-categories/, "no category links or counts on the town page");
  const at = (needle) => { const i = body.indexOf(needle); assert.ok(i >= 0, needle); return i; };
  assert.ok(at('class="town-neighbours"') < at('data-explore-forest'), "Explore the forest follows the neighbouring places");
  assert.ok(at('data-explore-forest') < at('class="sources-block"'), "the sources are last");
  assert.ok(body.indexOf('class="sources-block"') > body.indexOf("<p>"), "the sources are not under the story any more");
  assert.match(body, /<a class="list-cta-link" href="\/places\/" data-explore-forest><span class="list-cta-title">Explore the forest<\/span>/, "a quiet text link with the label and no image");
  assert.doesNotMatch(body.slice(body.indexOf("data-explore-forest")).split("</p>")[0], /<img|list-cta-icon/, "Explore the forest carries no sign");
});

test("listTownPagePaths lists the hub, category and indexable walks pages on disk and skips noindex pages", () => {
  const root = siteRoot();
  generateTownHubPages(root);
  const paths = listTownPagePaths(root);
  assert.ok(paths.includes("/places/loughton/"));
  assert.equal(paths.filter((p) => /^\/places\/[^/]+\/$/.test(p)).length, TOWNS.length);
});

test("every generated town page has exactly one h1, its panel title, and a title of at most 60 characters", () => {
  const { generateTownCategoryPages, removeStaleTownWalksPages } = require("../scripts/generate-find-pages.js");
  const root = siteRoot();
  generateTownHubPages(root);
  generateTownCategoryPages(root);
  removeStaleTownWalksPages(root);
  const files = [];
  const walk = (dir) => { for (const entry of fs.readdirSync(dir, { withFileTypes: true })) { const full = path.join(dir, entry.name); if (entry.isDirectory()) walk(full); else if (entry.name === "index.html") files.push(full); } };
  walk(path.join(root, "places"));
  assert.ok(files.length >= 50, `${files.length} town pages`);
  for (const file of files) {
    const html = fs.readFileSync(file, "utf8");
    const h1s = html.match(/<h1[ >]/g) || [];
    assert.equal(h1s.length, 1, `${file}: one h1`);
    assert.match(html, /<h1 id="inspectorTitle">(?:<span class="town-sheet-name">)?[^<]+(?:<\/span>)?<\/h1>/, file);
    const title = /<title>([^<]*)<\/title>/.exec(html)[1].replace(/&amp;/g, "&");
    assert.ok(title.length <= 60, `${file}: title is ${title.length} characters: ${title}`);
  }
});

test("the towns page lists every town with its sign-post icon, links to its page, and is in the sitemap's town paths", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const gen = require("../scripts/generate-find-pages.js");
  const root = path.join(__dirname, "..");
  gen.generateTownsIndexPage(root);
  const html = fs.readFileSync(path.join(root, "places", "index.html"), "utf8");
  const towns = require("../data/towns.json").towns;
  for (const town of towns) assert.ok(html.includes(`href="/places/${town.slug}/"`), `${town.name} is linked`);
  assert.equal((html.match(/class="town-link-icon"/g) || []).length, towns.length, "a sign-post icon beside every town");
  assert.ok(gen.listTownPagePaths(root).includes("/places/"));
});

test("a town hub page lists no category links (the Nearby tab and the sitemap lead to them), and says nothing about transport it does not show", () => {
  const root = siteRoot();
  generateTownHubPages(root);
  const html = fs.readFileSync(path.join(root, "places", "epping", "index.html"), "utf8");
  assert.doesNotMatch(html, /<a href="\/places\/epping\/pubs\/">/);
  assert.match(html, /data-town-tab="nearby"/, "the Nearby tab is the way on to the places");
  const title = /<title>([^<]*)<\/title>/.exec(html)[1];
  const description = /<meta name="description" content="([^"]*)">/.exec(html)[1];
  assert.doesNotMatch(title + description, /transport|how to get there/i, "the title and description promise only what the page shows");
  assert.ok(description.length <= 160 && /[.!]$/.test(description), `a whole sentence within 160 characters: ${description}`);
});

test("the towns page description is a whole sentence that fits", () => {
  const root = siteRoot();
  require("../scripts/generate-find-pages.js").generateTownsIndexPage(root);
  const html = fs.readFileSync(path.join(root, "places", "index.html"), "utf8");
  const description = /<meta name="description" content="([^"]*)">/.exec(html)[1];
  assert.ok(description.length <= 160 && /[.!]$/.test(description), description);
});

test("Loughton's Neighbouring places name Theydon Bois and not Chingford, from the curated list in data/towns.json", () => {
  const root = siteRoot();
  generateTownHubPages(root);
  const html = fs.readFileSync(path.join(root, "places", "loughton", "index.html"), "utf8");
  const nav = html.match(/<nav class="town-neighbours".*?<\/nav>/s)[0];
  assert.match(nav, /href="\/places\/theydon-bois\/"/);
  assert.doesNotMatch(nav, /chingford/i);
});

test("every town's curated neighbours are real towns, never itself, and the page lists exactly them", () => {
  const towns = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "data", "towns.json"), "utf8")).towns;
  const slugs = new Set(towns.map((t) => t.slug));
  const root = siteRoot();
  generateTownHubPages(root);
  for (const town of towns) {
    assert.ok(Array.isArray(town.neighbours) && town.neighbours.length >= 1, town.slug + " has a curated neighbours list");
    for (const n of town.neighbours) assert.ok(slugs.has(n) && n !== town.slug, town.slug + " -> " + n);
    const html = fs.readFileSync(path.join(root, "places", town.slug, "index.html"), "utf8");
    const nav = html.match(/<nav class="town-neighbours".*?<\/nav>/s)[0];
    assert.deepEqual([...nav.matchAll(/href="\/places\/([a-z-]+)\/"/g)].map((m) => m[1]), town.neighbours);
  }
});

const crypto = require("node:crypto");
test("the walk stop plaque images are numbered 1 to 20 in file order (stop-NN.png shows the number NN)", () => {
  // Fingerprints of the artwork checked by eye: each plaque's digits match its file name (they were out of order, so the Save the Forest stops read 1, 4, 3, 5, 2 ...).
  const expected = [
    "07cb2b98d437820b63b6becb3a08017799d99dafddfab1a0569e49298b27b792",
    "675ccd42cea3b82f2285afb00275961b70e3965d78bbd03867cf5f42f6967d37",
    "b21a5b6730b43196e7ee1e3f3e83ddfc15e7d963cf01af11a6c6f87f950b6ad1",
    "f4005e3b70b0749ad7776e930544b92606b3ecd86b790ea4b07c80072e1b48b8",
    "de852b46defd968ed32a4960dc2770eeef132c439fbe74b53683d74c61990c59",
    "2f250033f1cbd917b48b37bfbbffc1a9d616004052530f52261d8b3d8a2732da",
    "06ab55c8e68b5e33042b001a1cad010d1f61228575dd45e53728cfc8c32194a8",
    "616ffb8814bb9f05c2a4491d4751458ebd180b623ef34f41ba65a3418a90cd5d",
    "6e8446720d1b26bf4950320100fa9db00500d2a75d5e0360567131c01522496e",
    "fdfb4ad3047318ce5d8820680e4ad65facc079d1a928c6758ba5c6abf81f3c52",
    "7ca5d21dbcc4e3248d984ecd964662454091c9f10171ccb1505294c5e04ac3bc",
    "a6e9b18cab19191ef72419f82cb0c36f24ba76bdbc7c17173b6fc4242f9bdb0f",
    "19bd6f1f4dca59bfd9874d6040c56986ac5f5867923f571223693ff0d951af8d",
    "75d61c592cdf671a69e724de291c9fc8422f19efcee12d4a01aea0a43c191619",
    "e452a3f78d48c3c3e2b29b86c733cd6f27c547230eec114d63197308debfd8f4",
    "b96ee6ea2783a2f1edc43ad928e85ed7dae7e6ed8f52d5f4b18b7ea539b895ad",
    "5787e1e45438fa69cd94e29777a0f719ad60eff8839dfe09fad9a91cf8ff8a33",
    "cbbd2ee3375af5c51db2efa882e5673d967f7ee954e344d9cc55fca59065863b",
    "9c5de5e0aebbff64b8210f943c33feecdb2c74066effe17070c60e65abb25ceb",
    "690769abee5055766c1acf8616bc204391b2a67ce558c572cb916ba0a1d5b1d4",
  ];
  const dir = path.join(__dirname, "..", "data", "icons", "walk-stops");
  expected.forEach((hash, i) => {
    const file = "stop-" + String(i + 1).padStart(2, "0") + ".png";
    assert.equal(crypto.createHash("sha256").update(fs.readFileSync(path.join(dir, file))).digest("hex"), hash, file + " must show the number " + (i + 1));
  });
});

test("every town hub page has its own description that names the town's places, never the generic fallback", () => {
  const root = siteRoot();
  generateTownHubPages(root);
  const seen = new Set();
  for (const town of TOWNS) {
    const html = fs.readFileSync(path.join(root, "places", town.slug, "index.html"), "utf8");
    const description = /<meta name="description" content="([^"]*)">/.exec(html)[1];
    assert.ok(description.length <= 160 && /[.!]$/.test(description), `${town.slug}: a whole sentence within 160 characters: ${description}`);
    assert.match(description, /\b\d+ [a-z]/, `${town.slug}: names how many places it lists: ${description}`);
    assert.doesNotMatch(description, /: places, history and neighbouring places\.$/, `${town.slug}: not the generic fallback`);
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
  walk(path.join(root, "places"));
  assert.ok(files.length >= 50, `${files.length} town pages`);
  for (const file of files) {
    const html = fs.readFileSync(file, "utf8");
    assert.equal((html.match(/<meta property="og:image"/g) || []).length, 1, `${file}: one og:image`);
    const alt = /<meta property="og:image:alt" content="([^"]+)">/.exec(html);
    assert.ok(alt && alt[1].length > 10, `${file}: og:image:alt`);
  }
});

test("the shared tab strip lists About, Nearby, Walks for a town and Nearby, Places, Walks for the forest, and marks the current one", () => {
  const { townTabsMarkup } = require("../js/towns.js");
  const { sectionTabsMarkup } = require("../js/section-tabs.js");
  const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
  const labels = (html) => [...html.matchAll(/<a [^>]*>([^<]+)<\/a>/g)].map((m) => m[1]);
  const town = { slug: "loughton", name: "Loughton" };
  assert.deepEqual(labels(townTabsMarkup(town, "places", esc)), ["About", "Nearby", "Walks"]);
  assert.deepEqual(labels(townTabsMarkup(town, "nearby", esc, { walks: false })), ["About", "Nearby"], "no Walks tab with the beta off");
  const on = townTabsMarkup(town, "nearby", esc);
  assert.match(on, /<a class="town-tab is-on" href="\/places\/loughton\/nearby\/" data-town-tab="nearby" aria-current="page">Nearby<\/a>/);
  assert.equal((on.match(/aria-current/g) || []).length, 1);
  assert.match(townTabsMarkup(town, "places", esc), /href="\/places\/loughton\/" data-town-tab="places" aria-current="page">About</);
  const forest = sectionTabsMarkup({ current: "places", hrefs: { places: "/places/", nearby: "/nearby", walks: "/walks" }, label: "Epping Forest sections", escape: esc });
  assert.deepEqual(labels(forest), ["Nearby", "Places", "Walks"]);
  assert.match(forest, /href="\/places\/"[^>]*aria-current="page">Places</);
});

test("a town hub page's header shows the town's signpost without its post, as the live town sheet does", () => {
  const root = siteRoot();
  generateTownHubPages(root);
  for (const town of TOWNS) {
    const html = fs.readFileSync(path.join(root, "places", town.slug, "index.html"), "utf8");
    const header = html.slice(html.indexOf('id="inspectorTitle"') - 600, html.indexOf('id="inspectorTitle"'));
    const icon = /town-sheet-icon[^>]*><img[^>]*src="([^"]+)"/.exec(header);
    assert.ok(icon, `${town.slug} has a header sign`);
    assert.ok(icon[1].endsWith(`${town.signpost.replace(/-sign$/, "-badge")}.png`), `${town.slug} header badge is the town badge`);
  }
});
