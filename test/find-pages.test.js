const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const {
  collectPages,
  renderPage,
  renderEventsPage,
  renderCowsPage,
  renderNearbyIndexPage,
  generate,
  listFindSlugs,
  slugFor,
  loadWaterFeatures,
  nearestWithinWalkingRadius,
  NEARBY_INDEX_FILTERS,
} = require("../scripts/generate-find-pages.js");
const { loadAppRules } = require("../scripts/report/map-inventory.js");

const REPO_ROOT = path.join(__dirname, "..");
const APP_HTML = fs.readFileSync(path.join(REPO_ROOT, "app.html"), "utf8");

const FAKE_RULES = {
  FILTER_GROUPS: [
    {
      key: "food",
      label: "Food",
      subfilters: [
        { key: "pubs", label: "Pubs & bars", title: "pubs and bars" },
        { key: "cafes", label: "Cafés", title: "cafés" },
      ],
    },
  ],
};

const FAKE_INVENTORY = {
  groups: [
    {
      key: "food",
      label: "Food",
      subfilters: [
        { key: "pubs", label: "Pubs & bars", count: 42 },
        { key: "cafes", label: "Cafés", count: 7 },
      ],
    },
  ],
};

test("slugFor turns an underscored filter key into a URL-friendly slug", () => {
  assert.equal(slugFor("national_rail"), "national-rail");
  assert.equal(slugFor("pubs"), "pubs");
});

test("collectPages produces one page per subfilter, each carrying its siblings but not itself", () => {
  const pages = collectPages(FAKE_RULES, FAKE_INVENTORY);
  assert.equal(pages.length, 3, "two subfilter pages plus one group page for \"food\"");

  const pubs = pages.find((p) => p.key === "pubs");
  assert.equal(pubs.slug, "pubs");
  assert.equal(pubs.count, 42);
  assert.equal(pubs.title, "pubs and bars");
  assert.equal(pubs.groupLabel, "Food");
  assert.equal(pubs.groupSlug, "food", "a subfilter page can link back up to its own group page");
  assert.deepEqual(pubs.siblings.map((s) => s.key), ["cafes"], "a page lists its siblings, never itself");
});

test("collectPages also produces one page per top-level group, summing its members' counts", () => {
  const pages = collectPages(FAKE_RULES, FAKE_INVENTORY);
  const food = pages.find((p) => p.key === "food");
  assert.ok(food, "the \"food\" group gets a page of its own");
  assert.equal(food.isGroup, true);
  assert.equal(food.slug, "food");
  assert.equal(food.label, "Food");
  assert.equal(food.count, 49, "42 pubs + 7 cafes");
  assert.deepEqual(food.members.map((m) => m.key), ["pubs", "cafes"], "every subfilter in the group, not just some");
});

test("a group with no entry in GROUP_TITLES gets no page of its own", () => {
  const rules = { FILTER_GROUPS: [{ key: "events", label: "Events", subfilters: [{ key: "events", label: "Events", title: "events" }] }] };
  const inventory = { groups: [{ key: "events", label: "Events", subfilters: [{ key: "events", label: "Events", count: 3 }] }] };
  const pages = collectPages(rules, inventory);
  assert.equal(pages.length, 1, "just the subfilter page -- no group page for a group GROUP_TITLES has no phrase for");
  assert.equal(pages[0].isGroup, undefined);
});

test("renderPage inserts <base href=\"/\"> right after <meta charset>, before any relative URL on the page", () => {
  const [pubs] = collectPages(FAKE_RULES, FAKE_INVENTORY);
  const html = renderPage(pubs, APP_HTML);

  const charsetIndex = html.indexOf('<meta charset="utf-8">');
  const baseIndex = html.indexOf('<base href="/">');
  assert.ok(charsetIndex !== -1 && baseIndex !== -1);
  assert.ok(baseIndex > charsetIndex, "<base> comes after <meta charset> but before everything else");

  // app.html's own relative references are left completely untouched -- <base> is what makes
  // them resolve correctly from /nearby/<slug>/, not a rewrite of the references themselves.
  assert.match(html, /href="css\/base\.css"/);
  assert.match(html, /src="js\/app\.js(?:\?[^"]*)?"/);
});

test("renderPage produces the real app shell -- same scripts and canvas -- not a separate marketing page", () => {
  const [pubs] = collectPages(FAKE_RULES, FAKE_INVENTORY);
  const html = renderPage(pubs, APP_HTML);

  assert.match(html, /id="mapCanvas"/, "the real interactive map canvas is present");
  assert.match(html, /<script src="js\/app\.js(?:\?[^"]*)?"><\/script>/, "the real app script boots this page");
  assert.match(html, /<script src="js\/categories\.js(?:\?[^"]*)?"><\/script>/);
});

test("renderPage swaps in the category's own title, canonical, OG and JSON-LD, never the generic /nearby ones", () => {
  const [pubs] = collectPages(FAKE_RULES, FAKE_INVENTORY);
  const html = renderPage(pubs, APP_HTML);

  assert.match(html, /<title>42 Pubs &amp; bars near Epping Forest \| Epping Forest Finds<\/title>/);
  assert.match(html, /<link rel="canonical" href="https:\/\/www\.eppingforestfinds\.uk\/nearby\/pubs\/">/);
  assert.match(html, /<meta property="og:url" content="https:\/\/www\.eppingforestfinds\.uk\/nearby\/pubs\/">/);
  assert.match(html, /"numberOfItems":42/);
  assert.ok(!html.includes("offline map of Epping Forest</title>"), "the generic /nearby title is gone");
  assert.ok(!html.includes('href="https://www.eppingforestfinds.uk/nearby">'), "the generic /nearby canonical is gone");
});

test("renderPage replaces the app's initial empty-state message with real, crawlable category content and sibling links", () => {
  const [pubs] = collectPages(FAKE_RULES, FAKE_INVENTORY);
  const html = renderPage(pubs, APP_HTML);

  assert.ok(!html.includes("All veteran trees are shown"), "the generic placeholder text is gone");
  assert.match(html, /<nav class="filter-rail nearby-category-nav" aria-label="Filter nearby places">/);
  assert.doesNotMatch(html, /all-nearby|rail-meta|rail-link/, "the no-JS rail has no Everything link or meta row");
  assert.match(html, /data-rail-peek="food"/, "the landing's group card is open in the first HTML");
  assert.match(html, /<a class="rail-chip is-on" href="\/nearby\/pubs\/" aria-current="page">/);
  assert.match(html, /<h3 id="nearbyResultsHeading">Pubs &amp; bars nearby<\/h3>/);
  assert.match(html, /Find all 42 pubs and bars near Epping Forest/);
  assert.match(html, /href="\/nearby\/cafes\/"/, "a sibling cross-link uses the trailing slash Netlify serves directly");
  assert.match(html, /More in <a href="\/nearby\/food\/">Food<\/a>/, "and links back up to its own group page");
});

test("renderPage renders a group page's own title, count and member pills in the server rail", () => {
  const food = collectPages(FAKE_RULES, FAKE_INVENTORY).find((p) => p.isGroup);
  const html = renderPage(food, APP_HTML);

  assert.match(html, /<title>Food near Epping Forest — 49 places \| Epping Forest Finds<\/title>/);
  assert.match(html, /<link rel="canonical" href="https:\/\/www\.eppingforestfinds\.uk\/nearby\/food\/">/);
  assert.match(html, /"numberOfItems":49/, "the group's count is its members' counts summed");
  assert.match(html, /Find all 49 places to eat, drink and shop near Epping Forest/);
  assert.match(html, /<a class="rail-ico is-on is-open" href="\/nearby\/food\/" data-rail-key="food" aria-current="page" aria-label="Food: 4 of 4 categories shown">/);
  assert.match(html, /<a class="rail-chip is-on" href="\/nearby\/pubs\/">/);
  assert.match(html, /<a class="rail-chip is-on" href="\/nearby\/cafes\/">/);
  assert.match(html, /<a class="rail-chip is-on" href="\/nearby\/shops\/">/, "a group landing selects every category in the group");
  assert.match(html, /<span class="rail-peek-count" aria-live="polite">4 of 4 shown<\/span>/);
});

test("renderPage's server-rendered rail ends its strip row with an inert chevron placeholder and has no close control in the chip row", () => {
  const [pubs] = collectPages(FAKE_RULES, FAKE_INVENTORY);
  const html = renderPage(pubs, APP_HTML);
  assert.match(html, /<span class="rail-fold rail-ph" aria-hidden="true" inert><\/span><\/div>/, "the chevron placeholder ends the strip row");
  assert.doesNotMatch(html, /rail-peek-x|rail-peek-head/, "the chip row is one scrolling row: no close button or header");
  const placeholders = [...html.matchAll(/<span class="[^"]*\brail-ph\b[^"]*"([^>]*)>/g)];
  assert.ok(placeholders.length >= 1);
  for (const [, attrs] of placeholders) assert.match(attrs, /aria-hidden="true" inert/);
  assert.match(html, /<a class="rail-chip is-on" href="\/nearby\/pubs\/" aria-current="page"><img[^>]*><span>[^<]*<\/span><span class="rail-chip-state"> \(shown\)<\/span><svg class="rail-chip-check"[\s\S]*?<\/svg><\/a>/, "a chosen chip names its state and carries the tick circle");
});

test("renderNearbyIndexPage server-renders the top-level rail", () => {
  const html = renderNearbyIndexPage(APP_HTML, { rules: loadAppRules(), trees: [] });
  assert.match(html, /<nav class="filter-rail nearby-category-nav" aria-label="Filter nearby places">/, "plain Nearby is drawn unfolded, so links stay reachable without JavaScript");
  assert.match(html, /<span class="rail-fold rail-ph" aria-hidden="true" inert><span class="rail-summary">[^]*?<\/span><svg class="rail-chevron"/, "the stand-in bar carries the selection summary and chevron, inert");
  assert.doesNotMatch(html, /all-nearby|rail-meta|Tap a group/);
  assert.match(html, /<a class="rail-ico[^"]*" href="\/nearby\/food\/" data-rail-key="food"/);
  assert.match(html, /<div class="rail-peek" role="group" aria-labelledby="railPeekTitle" data-rail-peek="" hidden>/, "plain Nearby has no card open");
});

test("renderPage's own trees pill marks the current page and never doubles up with the nature group's own type pill", () => {
  const treesPage = { key: "trees", slug: "trees", label: "Trees", title: "trees", count: 24906, groupLabel: "Nature", groupSlug: "nature", siblings: [] };
  const html = renderPage(treesPage, APP_HTML);
  assert.match(html, /<a class="rail-chip is-on" href="\/nearby\/trees\/" aria-current="page">/, "the trees page marks its current category as enabled");
  assert.match(html, /<a class="rail-chip" href="\/nearby\/cows\/">/);

  const naturePage = { key: "nature", slug: "nature", label: "Nature", title: "trees and water features", count: 25017, isGroup: true, members: [{ key: "trees", slug: "trees", label: "Trees" }, { key: "ponds_streams", slug: "ponds-streams", label: "Ponds & streams" }] };
  const natureHtml = renderPage(naturePage, APP_HTML);
  assert.equal((natureHtml.match(/href="\/nearby\/trees\/"/g) || []).length, 1, "the nature group has one Trees chip");
  assert.match(natureHtml, /href="\/nearby\/ponds-streams\/"/);
});

test("renderEventsPage lists real event titles/dates and the server-rendered rail", () => {
  const events = [{ title: "Autumn Fair", date: "2026-10-13" }, { title: "Recurring litter pick", date: null }];
  const html = renderEventsPage(APP_HTML, events);
  assert.match(html, /<title>2 Events near Epping Forest \| Epping Forest Finds<\/title>/);
  assert.match(html, /<link rel="canonical" href="https:\/\/www\.eppingforestfinds\.uk\/nearby\/events\/">/);
  assert.match(html, /Autumn Fair \(2026-10-13\)/);
  assert.match(html, /Recurring litter pick<\/li>/, "an event with no date still lists, just without a parenthetical");
  assert.match(html, /href="\/find\/events\/"/);
  assert.doesNotMatch(html, /all-nearby/);
});

test("renderCowsPage has no fixed count (live-tracked data) but is a real, linkable page", () => {
  const html = renderCowsPage(APP_HTML);
  assert.match(html, /<title>Epping Forest grazing cattle \| Epping Forest Finds<\/title>/);
  assert.match(html, /<link rel="canonical" href="https:\/\/www\.eppingforestfinds\.uk\/nearby\/cows\/">/);
  assert.match(html, /GPS collar/);
  assert.ok(!html.includes('"numberOfItems"'), "no fixed count to quote for live-tracked positions");
  assert.match(html, /<a class="rail-chip" href="\/nearby\/trees\/">/, "links onward to trees");
  assert.match(html, /<a class="rail-chip is-on" href="\/nearby\/cows\/" aria-current="page">/, "the cows page marks its current category as enabled");
});

test("generate writes one index.html per page under nearby/<slug>/, and listFindSlugs finds them back", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "find-pages-test-"));
  fs.copyFileSync(path.join(REPO_ROOT, "app.html"), path.join(dir, "app.html"));
  const pages = generate(dir, FAKE_INVENTORY);
  assert.equal(pages.length, 3);

  assert.ok(fs.existsSync(path.join(dir, "nearby", "pubs", "index.html")));
  assert.ok(fs.existsSync(path.join(dir, "nearby", "cafes", "index.html")));
  assert.ok(fs.existsSync(path.join(dir, "nearby", "food", "index.html")), "the group page too");
  assert.ok(fs.existsSync(path.join(dir, "nearby", "events", "index.html")), "events always gets its own page too, even outside collectPages");
  assert.ok(fs.existsSync(path.join(dir, "nearby", "cows", "index.html")), "cows too, same reasoning");

  assert.deepEqual(listFindSlugs(dir), ["cafes", "cows", "events", "food", "pubs"]);
});

test("generated bare Nearby uses the same eight default filters as the app", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "find-pages-defaults-"));
  fs.copyFileSync(path.join(REPO_ROOT, "app.html"), path.join(dir, "app.html"));
  generate(dir, FAKE_INVENTORY);

  const expectedDefaults = ["trees", "cows", "events", "pubs", "churches", "campsites", "plaques", "parking"];
  assert.deepEqual(NEARBY_INDEX_FILTERS, expectedDefaults);
  const html = fs.readFileSync(path.join(dir, "nearby-index.html"), "utf8");
  const rules = loadAppRules();
  const expectedGroupCount = rules.FILTER_GROUPS.filter((group) =>
    group.subfilters.some((subfilter) => expectedDefaults.includes(subfilter.key))
  ).length;
  // The rail's group icons light up for the default set: one per group holding a default filter.
  const litGroups = [...html.matchAll(/<a class="rail-ico is-on[^"]*"[^>]*data-rail-key="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(litGroups.length, expectedGroupCount, "the generated index must advertise the complete default filter set in its rail");
  for (const group of rules.FILTER_GROUPS) {
    const holdsDefault = group.subfilters.some((subfilter) => expectedDefaults.includes(subfilter.key));
    assert.equal(litGroups.includes(group.key), holdsDefault, `${group.key} is lit only when it holds a default filter`);
  }
  // The Map setup button ships hidden (JS-only), so the page no longer advertises a count.
  assert.doesNotMatch(html, /aria-label="Map setup: \d+ top-level filters selected"/);
});

test("no generated category slug ever collides with the /nearby/filter or /nearby/search screens", () => {
  const { loadAppRules, buildInventory } = require("../scripts/report/map-inventory.js");
  const pages = collectPages(loadAppRules(), buildInventory(REPO_ROOT));
  for (const page of pages) {
    assert.ok(!["filter", "search"].includes(page.slug), `"${page.slug}" would collide with a /nearby/ app screen`);
  }
});

test("listFindSlugs returns nothing for a site that has not generated any category pages yet", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "find-pages-empty-"));
  assert.deepEqual(listFindSlugs(dir), []);
});

function writeJson(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(data), "utf8");
}

test("loadWaterFeatures lists only named hydrology features, alphabetically, each with a real #water= hash key", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "find-pages-water-"));
  writeJson(path.join(dir, "data", "local-environment.geojson"), {
    features: [
      { properties: { id: "way/2", name: "Baldwins Pond", featureType: "hydrology_area" }, geometry: { type: "Polygon", coordinates: [[[0, 51], [0.001, 51], [0.001, 51.001], [0, 51]]] } },
      { properties: { id: "way/1", name: "Aldersbrook", featureType: "hydrology_line" }, geometry: { type: "LineString", coordinates: [[0, 51], [0.001, 51.001]] } },
      // No name at all -- the live app's own extractWaterFeatures skips these, so this list must too.
      { properties: { id: "way/3", featureType: "hydrology_area" }, geometry: { type: "Polygon", coordinates: [[[0, 51], [0.001, 51], [0.001, 51.001], [0, 51]]] } },
      // Not a water feature -- a building, say -- must never leak into this list.
      { properties: { id: "way/4", name: "Not water", featureType: "building" }, geometry: { type: "Polygon", coordinates: [[[0, 51], [0.001, 51], [0.001, 51.001], [0, 51]]] } },
    ],
  });
  const result = loadWaterFeatures(loadAppRules(), dir);
  assert.deepEqual(result.map((w) => w.name), ["Aldersbrook", "Baldwins Pond"], "alphabetical, unnamed/non-water features excluded");
  assert.deepEqual(result.map((w) => w.key), ["way/1", "way/2"], "the same key waterHashKey/findWaterByHashKey (js/app.js) use for the live #water= deep link");
});

test("loadWaterFeatures returns nothing when there is no environment data to read", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "find-pages-water-empty-"));
  assert.deepEqual(loadWaterFeatures(loadAppRules(), dir), []);
});

// Well within LANDING_PAGE_WALKING_RADIUS_METRES (2500m) of DEFAULT_LOCATION (51.667591, 0.037454).
const NEAR_DEFAULT_LOCATION = { latitude: 51.668, longitude: 0.038 };

test("build-time rules expose the runtime tree identity and display helpers", () => {
  const rules = loadAppRules();
  assert.equal(rules.DEFAULT_WALKING_DISTANCE_MINUTES, 5);
  assert.equal(rules.LANDING_PAGE_WALKING_DISTANCE_MINUTES, 30);
  assert.deepEqual(
    { latitude: rules.DEFAULT_LOCATION.latitude, longitude: rules.DEFAULT_LOCATION.longitude },
    { latitude: 51.667591, longitude: 0.037454 }
  );
  assert.equal(rules.formatDistance(1500), "1.5km");
  assert.equal(rules.walkingDistanceToMetres(30), 2500);
  assert.equal(rules.formatWalkingRadius(0.25), "15 sec");
  assert.equal(rules.distanceMetres(51, 0, 51, 0), 0);
  assert.equal(rules.normalizeTreeNumber(" R-1 "), "r1");
  assert.equal(rules.treeHashKey({ recordNumber: "1-2" }), "r12");
  assert.equal(rules.treeTagLabel({ tagNumber: "0" }), null);
  assert.equal(rules.treeDisplayName({ commonName: "English Oak" }), "English Oak");
});

// A tree fixture with just enough fields for the shared treeHashKey/treeDisplayName helpers
// to resolve.
function treeFixture({ recordNumber, commonName, ...point }) {
  return { recordNumber, commonName, ...NEAR_DEFAULT_LOCATION, ...point };
}

test("renderPage's trees/ponds-streams/nature pages show a real nearest-item list matching the live Nearby list's own per-filter radius-or-nearest-3 computation, not a species breakdown or a water-only guess", () => {
  const enrichment = {
    waterFeatures: [{ name: "Aldersbrook", key: "way/1", ...NEAR_DEFAULT_LOCATION }],
    trees: [treeFixture({ recordNumber: 1, commonName: "English Oak" })],
  };

  const treesPage = { key: "trees", slug: "trees", label: "Trees", title: "trees", count: 24906, groupLabel: "Nature", groupSlug: "nature", siblings: [] };
  const treesHtml = renderPage(treesPage, APP_HTML, enrichment);
  assert.ok(!treesHtml.includes("By species"), "no species breakdown -- dropped entirely");
  assert.match(treesHtml, /class="nearest-item" href="\/nearby\/trees\/#tree=r1"/, "a real #tree= deep link, not a dead-end button");
  assert.match(treesHtml, /<span class="nearest-name">English Oak<\/span>/);

  const waterPage = { key: "ponds_streams", slug: "ponds-streams", label: "Ponds & streams", title: "ponds and streams", count: 111, groupLabel: "Nature", groupSlug: "nature", siblings: [] };
  const waterHtml = renderPage(waterPage, APP_HTML, enrichment);
  assert.match(waterHtml, /class="nearest-item" href="\/nearby\/ponds-streams\/#water=way%2F1"/);
  assert.match(waterHtml, /<span class="nearest-name">Aldersbrook<\/span>/);
  assert.match(waterHtml, /class="nearest-walk-values">\d+m · < 1 min/, "the passive walking metadata's distance and time");
  assert.match(waterHtml, /<span class="nearest-meta">.*Ponds &amp; streams/, "the footer names the place's type, as the live row does");
  assert.ok(!waterHtml.includes("/nearby/trees/#tree="), "the water-only page never pulls in trees");

  // The nature GROUP page mixes trees and water together, exactly like overviewItemsForActiveFilter
  // (js/app.js) does live: both fixtures are within the walking radius here, so both appear,
  // sorted by real distance rather than split into a tree-only and a water-only section.
  const naturePage = { key: "nature", slug: "nature", label: "Nature", title: "trees and water features", count: 25017, isGroup: true, members: [{ key: "trees", slug: "trees", label: "Trees" }, { key: "ponds_streams", slug: "ponds-streams", label: "Ponds & streams" }] };
  const natureHtml = renderPage(naturePage, APP_HTML, enrichment);
  assert.match(natureHtml, /class="nearest-item" href="\/nearby\/trees\/#tree=r1"/);
  assert.match(natureHtml, /class="nearest-item" href="\/nearby\/ponds-streams\/#water=way%2F1"/);
  assert.ok(!natureHtml.includes("By species"));

  const [pubs] = collectPages(FAKE_RULES, FAKE_INVENTORY);
  const pubsHtml = renderPage(pubs, APP_HTML, enrichment);
  assert.ok(
    !pubsHtml.includes("By species:") && !pubsHtml.includes("/nearby/trees/#tree=") && !pubsHtml.includes("/nearby/ponds-streams/#water="),
    "an ordinary business-scope page never gets any of this, even when enrichment data is passed in"
  );
});

test("the /nearby/nature/ page shows dog walks in the same one distance-ordered list as the trees, as the live screen does", () => {
  const trees = [treeFixture({ recordNumber: 1, commonName: "English Oak", latitude: 51.667591, longitude: 0.037454 })];
  const naturePage = { key: "nature", slug: "nature", label: "Nature", title: "trees, water features and dog walks", count: 7, isGroup: true, members: [{ key: "trees", slug: "trees", label: "Trees" }, { key: "dog_walks", slug: "dog-walks", label: "Dog walks" }] };
  const html = renderPage(naturePage, APP_HTML, { trees, waterFeatures: [], rules: loadAppRules() });
  assert.equal((html.match(/class="nearest-list"/g) || []).length, 1);
  const list = html.slice(html.indexOf('class="nearest-list"'));
  assert.ok(list.indexOf("/nearby/trees/#tree=r1") < list.indexOf('href="/find/high-beach-dog-walk/"'), "nearest first, across both");
});

test("natureNearestListHtml caps the combined, distance-sorted list to the live Nearby list's own display cap (10)", () => {
  const { natureNearestListHtml } = require("../scripts/generate-find-pages.js");
  const trees = Array.from({ length: 12 }, (_, i) => treeFixture({ recordNumber: i, commonName: `Tree ${i}`, latitude: 51.667591 + i * 0.0001, longitude: 0.037454 }));
  const html = natureNearestListHtml(["trees"], { trees, waterFeatures: [] }, loadAppRules());
  const count = (html.match(/class="nearest-item"/g) || []).length;
  assert.equal(count, 10, "state.nearestItemsCount (js/app.js) caps the live list to 10 -- the static one must match");
});

test("a nearest card's footer names its type and carries a direction arrow pointing at the place, from the same bearing the live arrow starts at", () => {
  const { natureNearestListHtml } = require("../scripts/generate-find-pages.js");
  const tree = treeFixture({ recordNumber: 1, commonName: "English Oak", tagNumber: "42", latitude: 51.67, longitude: 0.04 });
  const html = natureNearestListHtml(["trees"], { trees: [tree], waterFeatures: [] }, loadAppRules());
  assert.match(html, /class="nearest-walk-values">[^<]+ · [^<]+/, "passive walking metadata with distance and time");
  assert.match(html, /· Tree · #42/, "then the type label and tag");
  assert.match(html, /class="nearest-arrow"[^>]*data-item-lat="51\.67"[^>]*data-item-lon="0\.04"/, "an arrow the live app can keep pointing at the place");
});

test("nearestWithinWalkingRadius keeps only items within the walking radius, nearest first, and falls back to the nearest 3 overall when none are within it", () => {
  const items = [
    { name: "Near", ...NEAR_DEFAULT_LOCATION },
    { name: "Mid", latitude: 51.69, longitude: 0.06 }, // a few km out -- outside the radius
    { name: "Far", latitude: 52.0, longitude: 0.5 }, // tens of km out -- outside the radius
  ];
  const within = nearestWithinWalkingRadius(items, (i) => i);
  assert.deepEqual(within.map((r) => r.item.name), ["Near"], "only the one fixture inside the walking radius");

  const allFar = items.slice(1);
  const fallback = nearestWithinWalkingRadius(allFar, (i) => i);
  assert.deepEqual(fallback.map((r) => r.item.name), ["Mid", "Far"], "nothing within radius -- falls back to nearest overall, not an empty list");
});

test("plain /nearby folds its static rail from a head script keyed like the app's rail memory, and no other page has it", () => {
  const html = renderNearbyIndexPage(APP_HTML, { rules: loadAppRules(), trees: [] });
  const head = html.slice(0, html.indexOf("</head>"));
  const script = [...head.matchAll(/<script>([^]*?)<\/script>/g)].map((m) => m[1]).find((c) => c.includes("rail-start-folded"));
  assert.ok(script, "an inline script in <head> marks the page folded");
  const appKey = /const RAIL_COLLAPSED_KEY = "([^"]+)"/.exec(fs.readFileSync(path.join(__dirname, "..", "js", "app.js"), "utf8"))[1];
  const run = (store) => {
    const classes = new Set();
    new Function("localStorage", "document", script)(
      { getItem: (k) => (k in store ? store[k] : null) },
      { documentElement: { classList: { add: (c) => classes.add(c) } } }
    );
    return classes.has("rail-start-folded");
  };
  assert.equal(run({}), true, "nothing stored: folded");
  assert.equal(run({ [appKey]: "1" }), true, "stored folded");
  assert.equal(run({ [appKey]: "0" }), false, "the reader unfolded it: stays unfolded");
  const blocked = [];
  new Function("localStorage", "document", script)({ getItem() { throw new Error("blocked"); } }, { documentElement: { classList: { add: (c) => blocked.push(c) } } });
  assert.deepEqual(blocked, ["rail-start-folded"], "storage blocked: folded, like the app");
  const [pubs] = collectPages(FAKE_RULES, FAKE_INVENTORY);
  assert.doesNotMatch(renderPage(pubs, APP_HTML), /rail-start-folded/);
});

test("no generated page's rail links to a Nearby path that is not generated, and Walks is not in the no-JS rail", () => {
  const rules = loadAppRules();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "find-pages-deadlinks-"));
  fs.copyFileSync(path.join(REPO_ROOT, "app.html"), path.join(dir, "app.html"));
  const { buildInventory } = require("../scripts/report/map-inventory.js");
  generate(dir, buildInventory(REPO_ROOT));
  const slugs = new Set(listFindSlugs(dir));
  assert.ok(slugs.size > 5);
  const pubs = fs.readFileSync(path.join(dir, "nearby", "pubs", "index.html"), "utf8");
  const hrefs = [...pubs.matchAll(/<a [^>]*class="rail-(?:ico|chip)[^"]*"[^>]*href="\/nearby\/([^/"]+)\/"|<a [^>]*href="\/nearby\/([^/"]+)\/"[^>]*class="rail-(?:ico|chip)/g)].map((m) => m[1] || m[2]);
  assert.ok(hrefs.length > 5);
  for (const slug of hrefs) assert.ok(slugs.has(slug), `/nearby/${slug}/ is linked from the rail but not generated`);
  assert.ok(!pubs.includes('data-rail-key="walks"'), "no Walks icon in the static rail");
  // The category count is the groups the page actually offers, so Walks adds nothing to it.
  const withoutWalks = rules.FILTER_GROUPS.filter((g) => g.key !== "walks").length;
  assert.equal([...pubs.matchAll(/data-rail-key="/g)].length, withoutWalks);
});

test("the generated /nearby/plaques/ page headlines the same radius-free \"Nearest Plaques around High Beach\" the live survey shows", () => {
  const rules = loadAppRules();
  const pages = collectPages(rules, { groups: [{ key: "history", label: "History", subfilters: [{ key: "plaques", label: "Plaques", count: 68 }] }] });
  const plaques = pages.find((p) => p.key === "plaques");
  const html = renderPage(plaques, APP_HTML, { rules });
  assert.match(html, /<p id="inspectorType" class="type">Nearest Plaques around High Beach<\/p>/, "no walking-radius count in the heading");
});

test("generated single-category pages headline the radius-free \"Nearest <Title> around High Beach\" the live survey shows, never a within-radius count", () => {
  const [pubs] = collectPages(FAKE_RULES, FAKE_INVENTORY);
  const html = renderPage(pubs, APP_HTML);
  assert.match(html, /<p id="inspectorType" class="type">Nearest [^<]+ around High Beach<\/p>/);
  assert.doesNotMatch(html, /<p id="inspectorType" class="type">\d+ /);
});

test("the plaques hub links every plaque page, not only the nearest ten, so each is reachable from a crawlable page", () => {
  const { loadPlaqueIndex } = require("../scripts/generate-business-pages.js");
  const plaques = loadPlaqueIndex();
  assert.ok(plaques.length > 10, "more plaques than the nearest list shows");
  const page = { key: "plaques", slug: "plaques", label: "Plaques", title: "plaques", count: plaques.length, groupLabel: "History", groupSlug: "history", siblings: [] };
  const html = renderPage(page, APP_HTML);
  const hrefs = new Set([...html.matchAll(/href="(\/plaques\/[^"/]+\/)"/g)].map((m) => m[1]));
  for (const plaque of plaques) assert.ok(hrefs.has(`/plaques/${plaque.slug}/`), `${plaque.slug} is linked from /nearby/plaques/`);
  assert.match(html, /<h3[^>]*>All plaques<\/h3>/);
});

test("only the plaques hub carries the all-plaques list", () => {
  const pubs = { key: "pubs", slug: "pubs", label: "Pubs & bars", title: "pubs and bars", count: 3, groupLabel: "Food", groupSlug: "food", siblings: [] };
  assert.doesNotMatch(renderPage(pubs, APP_HTML), /All plaques/);
});

test("a category page counts things that can be counted", () => {
  const rules = loadAppRules();
  const render = (key, count) => {
    const group = rules.FILTER_GROUPS.find((g) => g.subfilters.some((s) => s.key === key));
    const inventory = { groups: [{ ...group, subfilters: [{ ...group.subfilters.find((s) => s.key === key), count }] }] };
    return renderPage(collectPages(rules, inventory)[0], APP_HTML);
  };
  assert.match(render("underground", 13), /<title>13 Underground stations near Epping Forest/);
  assert.match(render("pubs", 125), /<title>125 Pubs &amp; bars near Epping Forest/);
  assert.match(render("art", 1), /<title>1 Art location near Epping Forest/);
  assert.match(render("art", 1), /Find 1 art location near Epping Forest/);
  assert.match(render("literature", 4), /Find all 4 literary locations near Epping Forest/);
});
