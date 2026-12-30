"use strict";
// Walks are a beta feature: no public static page carries a walk. The build writes no /walks/<id>/ page, removes any an earlier build
// left, lists none in the sitemap, and no generated public page links to /walks. The one page that carries the list, /walks, is
// alpha-gated and keeps it hidden from anyone without the beta. spec/spec-alpha-access.md, spec/spec-marketing.md.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { makeTempDir } = require("./helpers/make-temp-dir");

const generator = require("../scripts/generate-find-pages.js");
const { collectUrls } = require("../scripts/generate-sitemap.js");

const ROOT = path.join(__dirname, "..");

function tmpSite() {
  return makeTempDir("walk-pages-");
}

test("the generator no longer offers a way to write a walk page", () => {
  for (const name of ["generateWalkPages", "renderWalkPage", "collectWalkPages", "listWalkPagePaths"]) {
    assert.equal(generator[name], undefined, `${name} is gone`);
  }
});

test("a walk page left by an earlier build is removed", () => {
  const site = tmpSite();
  fs.mkdirSync(path.join(site, "walks", "old-walk"), { recursive: true });
  fs.writeFileSync(path.join(site, "walks", "old-walk", "index.html"), "<html>walk</html>");
  generator.removeStaleWalkPages(site);
  assert.ok(!fs.existsSync(path.join(site, "walks")), "walks/ is gone");
});

test("the sitemap lists no walk URL, even when walk pages sit on disk", () => {
  const site = tmpSite();
  fs.mkdirSync(path.join(site, "walks", "old-walk"), { recursive: true });
  fs.writeFileSync(path.join(site, "walks", "old-walk", "index.html"), "<html>walk</html>");
  assert.ok(!collectUrls(site).some((entry) => /^\/walks/.test(entry.loc)));
});

test("no built public page links to /walks (a beta feature the live app adds for beta visitors)", () => {
  const offenders = [];
  const visit = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) visit(full);
      else if (entry.name === "index.html" && /href="\/walks/.test(fs.readFileSync(full, "utf8"))) offenders.push(path.relative(ROOT, full));
    }
  };
  for (const dir of ["places", "find", "plaques", "nearby"]) if (fs.existsSync(path.join(ROOT, dir))) visit(path.join(ROOT, dir));
  assert.deepEqual(offenders, []);
});

// --- The /walks page's own list (scripts/generate-walks-page.js): in the HTML, hidden, shown only to a beta member -------------

const vm = require("node:vm");

function walksSite({ title } = {}) {
  const site = tmpSite();
  fs.mkdirSync(path.join(site, "js"), { recursive: true });
  fs.mkdirSync(path.join(site, "data"), { recursive: true });
  fs.copyFileSync(path.join(ROOT, "app.html"), path.join(site, "app.html"));
  for (const file of ["js/app-cache-version.js", "data/walks-trails.json", "data/walk-checkpoints.json", "data/towns.json"]) {
    fs.copyFileSync(path.join(ROOT, file), path.join(site, file));
  }
  const walks = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "walks.json"), "utf8"));
  if (title) walks.walks[0].title = title;
  fs.writeFileSync(path.join(site, "data", "walks.json"), JSON.stringify(walks));
  return { site, walks: walks.walks };
}

function generateWalksPage(options) {
  const { site, walks } = walksSite(options);
  require("../scripts/generate-walks-page.js").generate(site);
  return { site, walks, html: fs.readFileSync(path.join(site, "walks-index.html"), "utf8") };
}

const decode = (text) => text.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");

test("the walks page carries every listed walk as a link to its own address, hidden until a script reveals it", () => {
  const { html, walks } = generateWalksPage();
  assert.match(html, /<div data-server-rendered-walks hidden>/);
  const titles = [...html.matchAll(/class="walk-card-title">([^<]*)</g)].map((match) => decode(match[1]));
  for (const walk of walks) {
    assert.ok(titles.includes(walk.title), `${walk.title} is listed`);
    assert.match(html, new RegExp(`<a class="walk-card" href="/walks/${walk.id}" data-walk-id="${walk.id}"`));
  }
  assert.ok(!/<button class="walk-card"/.test(html), "no card that needs a script to open");
  assert.ok(!/walk-coin/.test(html), "no coins outside the app");
  assert.match(html, /<meta name="robots" content="noindex">/);
});

test("the walks page has the title the started app gives it, and its own description and link preview", () => {
  const { html } = generateWalksPage();
  const { pageTitle } = require("../js/shared.js");
  // The running app titles /walks by its one selected filter (updateDocumentTitle, js/app.js), so the tab title does not change at start.
  assert.equal(html.match(/<title>([^<]*)<\/title>/)[1], pageTitle("Walks near Epping Forest"));
  const meta = (name) => html.match(new RegExp(`<meta (?:name|property)="${name}" content="([^"]*)">`))[1];
  for (const name of ["description", "og:title", "og:description"]) assert.match(meta(name), /\bwalks?\b/i, name);
  assert.equal(meta("og:url"), "https://www.eppingforestfinds.uk/walks");
});

test("walk text in the walks page is escaped", () => {
  const { html } = generateWalksPage({ title: '<img src=x onerror=alert(1)> & "friends"' });
  assert.ok(!html.includes("<img src=x"), "no markup from the data");
  assert.ok(html.includes("&lt;img src=x onerror=alert(1)&gt; &amp; &quot;friends&quot;"));
});

test("walk text holding replacement patterns reaches the walks page exactly as written", () => {
  const title = "Pay $$5 $& then $' and $` done";
  const { html } = generateWalksPage({ title });
  const titles = [...html.matchAll(/class="walk-card-title">([^<]*)</g)].map((match) => decode(match[1]));
  assert.ok(titles.includes(title), `the title is listed exactly, got ${titles.find((entry) => entry.startsWith("Pay"))}`);
});

test("the walks page's list is revealed only for a device that has a saved yes to the beta", () => {
  const script = fs.readFileSync(path.join(ROOT, "js", "walks-static.js"), "utf8");
  const revealed = (saved) => {
    const list = { hidden: true };
    vm.runInNewContext(script, {
      document: { querySelector: () => list },
      localStorage: { getItem: (key) => (key === "ff-features-v1" ? saved : null) },
    });
    return !list.hidden;
  };
  assert.equal(revealed(JSON.stringify({ community: true, at: 1, v: 2 })), true);
  assert.equal(revealed(JSON.stringify({ community: true })), true, "a seeded entry, as the app reads it");
  for (const saved of [null, "not json", "null", JSON.stringify({ community: false, at: 1, v: 2 }), JSON.stringify({ community: true, at: 1 })]) {
    assert.equal(revealed(saved), false, `${saved} shows nothing`);
  }
});

test("the walks page is not listed in the sitemap and /walks serves it, behind the alpha gate at every address it has", async () => {
  const { site } = generateWalksPage();
  assert.ok(!collectUrls(site).some((entry) => /walks/.test(entry.loc)));
  const toml = fs.readFileSync(path.join(ROOT, "netlify.toml"), "utf8");
  assert.match(toml, /from = "\/walks"\s+to = "\/walks-index\.html"\s+status = 200/);
  const gate = await import(require("node:url").pathToFileURL(path.join(ROOT, "netlify", "edge-functions", "alpha-gate.js")).href);
  for (const route of ["/walks", "/walks/", "/walks-index.html", "/walks-index", "/walks-index/"]) assert.ok(gate.config.path.includes(route), `${route} is gated`);
});
