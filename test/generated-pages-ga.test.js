const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const { collectPages, renderPage, renderEventsPage, renderCowsPage } = require("../scripts/generate-find-pages.js");
const { renderBusinessPage, renderEventsIndexPage } = require("../scripts/generate-business-pages.js");
const { loadAppRules } = require("../scripts/report/map-inventory.js");

const APP_HTML = fs.readFileSync(path.join(__dirname, "..", "app.html"), "utf8");
const RULES = { FILTER_GROUPS: [{ key: "food", label: "Food", subfilters: [{ key: "pubs", label: "Pubs & bars", title: "pubs and bars" }] }] };
const INVENTORY = { groups: [{ key: "food", label: "Food", subfilters: [{ key: "pubs", label: "Pubs & bars", count: 1, items: [] }] }] };
const ENTRY = { slug: "the-forresters", key: "pubs", groupKey: "food", name: "The Forresters", address: "1 High St", phone: null, website: null, lat: 51.65, lon: 0.05, distanceToForestBoundaryMetres: 120, openingHours: null, summary: null, verifiedAt: null, id: "node/1" };

function assertHasGa(html, label) {
  assert.match(html, /gtag\('consent', 'default', \{ analytics_storage: 'denied'/, `${label}: consent default`);
  assert.match(html, /gtag\('config', 'G-M9NL06G2JB'/, `${label}: GA config`);
  assert.match(html, /<script src="\/cookie-consent\.js" defer><\/script>/, `${label}: cookie-consent.js`);
  assert.ok(html.indexOf("gtag('consent', 'default'") < html.indexOf("gtag('config'"), `${label}: consent default before config`);
}

test("generated find, events, cows and business pages carry the GA tag with consent default", () => {
  const rules = loadAppRules();
  const [pubs] = collectPages(RULES, INVENTORY);
  assertHasGa(renderPage(pubs, APP_HTML), "find page");
  assertHasGa(renderEventsPage(APP_HTML, [], rules), "events page");
  assertHasGa(renderCowsPage(APP_HTML, rules), "cows page");
  assertHasGa(renderBusinessPage(ENTRY, APP_HTML, rules, [ENTRY]), "business page");
  assertHasGa(renderEventsIndexPage(APP_HTML, []), "business events index");
});
