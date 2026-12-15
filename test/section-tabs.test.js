const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { sectionTabsMarkup } = require("../js/section-tabs.js");
const { townTabsMarkup } = require("../js/towns.js");

const escape = (text) => String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
const hrefs = { places: "/places/", nearby: "/nearby", walks: "/walks" };
const linksOf = (html) => [...html.matchAll(/<a [^>]*href="([^"]*)"[^>]*>([^<]*)<\/a>/g)].map((m) => [m[2], m[1]]);

test("the shared tab strip reads Places, Nearby, Walks and marks the current one", () => {
  const html = sectionTabsMarkup({ current: "nearby", hrefs, label: "Epping Forest sections", escape });
  assert.deepEqual(linksOf(html), [["Places", "/places/"], ["Nearby", "/nearby"], ["Walks", "/walks"]]);
  assert.equal((html.match(/aria-current="page"/g) || []).length, 1);
  assert.match(html, /is-on" href="\/nearby" data-town-tab="nearby" aria-current="page">Nearby</);
});

test("the shared tab strip leaves the Walks tab out when walks are off", () => {
  const html = sectionTabsMarkup({ current: "places", hrefs, label: "x", walks: false, escape });
  assert.deepEqual(linksOf(html).map(([label]) => label), ["Places", "Nearby"]);
});

test("a town page's first tab is Places, at the town's own address", () => {
  const html = townTabsMarkup({ slug: "loughton", name: "Loughton" }, "about", escape);
  assert.deepEqual(linksOf(html), [["Places", "/places/loughton/"], ["Nearby", "/places/loughton/nearby/"], ["Walks", "/places/loughton/walks/"]]);
  assert.match(html, /aria-current="page">Places</);
});

test("the homepage tabs carry the same labels and addresses as the shared strip", () => {
  const home = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  const nav = /<nav class="home-tabs"[^>]*>([\s\S]*?)<\/nav>/.exec(home);
  assert.ok(nav, "the homepage has the tab nav");
  assert.deepEqual(linksOf(nav[1]), linksOf(sectionTabsMarkup({ current: "", hrefs, label: "x", escape })));
});
