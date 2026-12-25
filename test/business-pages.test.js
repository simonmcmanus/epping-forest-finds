const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { makeTempDir } = require("./helpers/make-temp-dir");

const {
  listBusinessesForFilterKey,
  nearestBusinesses,
  haversineMetres,
  renderBusinessPage,
  renderEventsIndexPage,
  generate,
  listBusinessSlugs,
} = require("../scripts/generate-business-pages.js");
const { loadAppRules } = require("../scripts/report/map-inventory.js");

const REPO_ROOT = path.join(__dirname, "..");
const APP_HTML = fs.readFileSync(path.join(REPO_ROOT, "app.html"), "utf8");

const FAKE_INDEX = [
  { slug: "the-forresters", key: "pubs", groupKey: "food", name: "The Forresters", address: "1 High St, Loughton", phone: "01234", website: "https://example.com", lat: 51.65, lon: 0.05, distanceToForestBoundaryMetres: 120, openingHours: "Mo-Su 11:00-23:00", summary: "A folklore note about this pub.", royal: { fact: "The Forresters was recorded by 1899, during Queen Victoria's reign.", monarch: "Queen Victoria", icon: "monarch-queen-victoria", figure: "1899", sources: [{ label: "Loughton Local History", url: "https://example.org/loughton" }, { label: "Essex Record Office", url: "https://example.org/ero" }] }, verifiedAt: "2026-10-16", id: "node/1" },
  { slug: "the-oak-cafe", key: "cafes", groupKey: "food", name: "The Oak Café", address: null, phone: null, website: null, lat: 51.6501, lon: 0.0501, distanceToForestBoundaryMetres: 80, openingHours: null, summary: null, verifiedAt: null, id: "node/2" },
  { slug: "far-away-shop", key: "shops", groupKey: "food", name: "Far Away Shop", address: null, phone: null, website: null, lat: 52.0, lon: 1.0, distanceToForestBoundaryMetres: 5000, openingHours: null, summary: null, verifiedAt: null, id: "node/3" },
];

test("renderBusinessPage uses the shared monarch box for a pub history fact", () => {
  const rules = loadAppRules();
  const html = renderBusinessPage(FAKE_INDEX[0], APP_HTML, rules, FAKE_INDEX);
  assert.match(html, /data-town-royal/);
  assert.match(html, /class="town-royal-year">1899<\/span>/);
  assert.match(html, /data\/icons\/monarchs\/queen-victoria\.png/);
  assert.match(html, /The Forresters was recorded by [\s\S]*Queen Victoria&#39;s reign\./);
});
test("renderBusinessPage ends with one Sources section of labelled safe links, after every other section", () => {
  const rules = loadAppRules();
  const html = renderBusinessPage(FAKE_INDEX[0], APP_HTML, rules, FAKE_INDEX);
  assert.equal((html.match(/sources-heading/g) || []).length, 1, "one Sources heading");
  assert.match(html, /<h3 class="detail-section-heading sources-heading">Sources<\/h3>/);
  assert.doesNotMatch(html, /Sources for this fact/);
  const at = html.indexOf('class="sources-block"');
  assert.ok(at > html.lastIndexOf("detail-section-heading\">Related") && at > html.indexOf("data-town-royal"), "sources come after the card and the Related section");
  assert.ok(html.slice(at).split('<h3 class="detail-section-heading').length === 2, "no section heading follows the Sources section");
  for (const [label, url] of [["Loughton Local History", "https://example.org/loughton"], ["Essex Record Office", "https://example.org/ero"]]) {
    assert.match(html, new RegExp(`<a class="sources-row" href="${url}" target="_blank" rel="noopener noreferrer">[\\s\\S]*?${label}`));
  }
});
test("renderBusinessPage renders a pub history fact with no monarch using the generic history icon", () => {
  const rules = loadAppRules();
  const entry = { ...FAKE_INDEX[0], royal: { fact: "The pub dates from the late 17th century.", figure: "late 17th century", icon: "history" } };
  const html = renderBusinessPage(entry, APP_HTML, rules, [entry, ...FAKE_INDEX.slice(1)]);
  assert.match(html, /data-town-royal/);
  assert.match(html, /class="town-royal-year">late 17th century<\/span>/);
  assert.doesNotMatch(html, /tree-history-badge/);
  assert.doesNotMatch(html, /sources-block/);
});
test("haversineMetres returns a small distance for nearby points and a large one for far ones", () => {
  assert.ok(haversineMetres(FAKE_INDEX[0], FAKE_INDEX[1]) < 100);
  assert.ok(haversineMetres(FAKE_INDEX[0], FAKE_INDEX[2]) > 10000);
});

test("nearestBusinesses excludes the entry itself and sorts by real distance", () => {
  const nearest = nearestBusinesses(FAKE_INDEX[0], FAKE_INDEX, 10);
  assert.equal(nearest.length, 2);
  assert.ok(!nearest.some((n) => n.slug === FAKE_INDEX[0].slug));
  assert.equal(nearest[0].slug, "the-oak-cafe", "the nearer place sorts first");
});

test("listBusinessesForFilterKey matches a subfilter key or its group, sorted by name", () => {
  const pubs = listBusinessesForFilterKey("pubs", FAKE_INDEX);
  assert.deepEqual(pubs.map((p) => p.slug), ["the-forresters"]);
  const food = listBusinessesForFilterKey("food", FAKE_INDEX);
  assert.deepEqual(food.map((p) => p.name), ["Far Away Shop", "The Forresters", "The Oak Café"]);
});

test("renderBusinessPage swaps in a unique title, canonical, OG and LocalBusiness JSON-LD", () => {
  const rules = loadAppRules();
  const html = renderBusinessPage(FAKE_INDEX[0], APP_HTML, rules, FAKE_INDEX);

  assert.match(html, /<title>The Forresters – pub \| Epping Forest Finds<\/title>/);
  assert.match(html, /<link rel="canonical" href="https:\/\/www\.eppingforestfinds\.uk\/find\/the-forresters\/">/);
  assert.match(html, /<meta property="og:url" content="https:\/\/www\.eppingforestfinds\.uk\/find\/the-forresters\/">/);
  assert.match(html, /"@type":"BarOrPub"/);
  assert.match(html, /"name":"The Forresters"/);
  assert.ok(!html.includes("offline map of Epping Forest</title>"), "the generic /nearby title is gone");
});

test("renderBusinessPage's visible content includes address, phone, website and distance without any JS", () => {
  const rules = loadAppRules();
  const html = renderBusinessPage(FAKE_INDEX[0], APP_HTML, rules, FAKE_INDEX);

  assert.match(html, /120m from the forest boundary/);
  assert.match(html, /1 High St, Loughton/);
  assert.match(html, /href="tel:01234"/);
  assert.match(html, /href="https:\/\/example\.com"/);
});

test("renderBusinessPage lists real nearby businesses by distance, linking to their own /find/ pages", () => {
  const rules = loadAppRules();
  const html = renderBusinessPage(FAKE_INDEX[0], APP_HTML, rules, FAKE_INDEX);

  assert.match(html, /href="\/find\/the-oak-cafe\/"/);
  assert.ok(!html.includes('href="/find/far-away-shop/"'), "a 5km-away place is outside the nearby radius");
});

test("renderBusinessPage links up to its subfilter and group category pages, and to /nearby/trees/ and /nearby/cows/", () => {
  const rules = loadAppRules();
  const html = renderBusinessPage(FAKE_INDEX[0], APP_HTML, rules, FAKE_INDEX);

  assert.match(html, /href="\/nearby\/pubs\/"/);
  assert.match(html, /href="\/nearby\/food\/"/);
  // Both the trees and cows links carry this business's own position via the target page's
  // existing "near=<lat>,<lon>" anchor route, so landing there re-centres on the business rather
  // than the reader's own GPS fix.
  assert.match(html, /href="\/nearby\/trees\/#near=51\.650000%2C0\.050000"/);
  assert.match(html, /href="\/nearby\/cows\/#near=51\.650000%2C0\.050000"/);
});

test("renderBusinessPage's trees and cows links fall back to a plain /nearby/<slug>/ when the entry has no coordinates", () => {
  const rules = loadAppRules();
  const noCoords = { ...FAKE_INDEX[0], lat: null, lon: null };
  const html = renderBusinessPage(noCoords, APP_HTML, rules, FAKE_INDEX);
  assert.match(html, /href="\/nearby\/trees\/"/);
  assert.match(html, /href="\/nearby\/cows\/"/);
  assert.ok(!html.includes("/nearby/trees/#near="));
  assert.ok(!html.includes("/nearby/cows/#near="));
});

test("renderBusinessPage shows opening hours and a folklore summary when present, and omits them when absent", () => {
  const rules = loadAppRules();
  const withExtras = renderBusinessPage(FAKE_INDEX[0], APP_HTML, rules, FAKE_INDEX);
  assert.match(withExtras, /<div class="row row--value-only row--with-icon"><img[^>]*><dd>Mo-Su 11:00-23:00<\/dd><\/div>/);
  assert.match(withExtras, /A folklore note about this pub\./);
  // Distances (the Nearby list, the trees/cows links) are computed from the site's own data, not
  // fetched from OpenStreetMap, so nothing on the page credits it as a source for them.
  assert.ok(!withExtras.includes("OpenStreetMap"));

  const withoutExtras = renderBusinessPage(FAKE_INDEX[1], APP_HTML, rules, FAKE_INDEX);
  assert.ok(!withoutExtras.includes("Mo-Su 11:00-23:00"));
});

test("renderBusinessPage's no-JS panel carries the same headings and actions the live inspector shows", () => {
  const rules = loadAppRules();
  const html = renderBusinessPage(FAKE_INDEX[0], APP_HTML, rules, FAKE_INDEX);

  assert.match(html, /<h1 id="inspectorTitle">The Forresters<\/h1>/);
  assert.match(html, /id="inspectorType"[^>]*>Pub<\/p>/);
  assert.match(html, /<a [^>]*href="https:\/\/maps\.google\.com[^"]*"[^>]*aria-label="Open in Maps"/);
  assert.match(html, /<button [^>]*data-action="share-location"[^>]*aria-label="Share link"/);
  assert.match(html, /<h3 class="detail-section-heading">Nearby<\/h3>/);
  assert.match(html, /<h3 class="detail-section-heading">Related<\/h3>/);
  assert.ok(!html.includes("Epping Forest Finds</h1>"), "the generic app title is replaced on the business page");
});

test("renderEventsIndexPage lists every event with its date and source link", () => {
  const events = [{ title: "Autumn Fair", date: "2026-10-13", place: "Visitor Centre", body: "Stalls and crafts.", sourceUrl: "https://example.com/fair" }];
  const html = renderEventsIndexPage(APP_HTML, events);
  assert.match(html, /<title>Events near Epping Forest \| Epping Forest Finds<\/title>/);
  assert.match(html, /Autumn Fair/);
  assert.match(html, /href="https:\/\/example\.com\/fair"/);
});

test("the events index carries exactly one h1", () => {
  const html = renderEventsIndexPage(APP_HTML, [{ title: "Walk", date: "2026-05-01", body: "x" }]);
  assert.equal((html.match(/<h1[\s>]/g) || []).length, 1);
});

test("renderEventsIndexPage handles an empty event list without crashing", () => {
  const html = renderEventsIndexPage(APP_HTML, []);
  assert.match(html, /No events are currently listed/);
});

test("generate writes one page per business under find/<slug>/, plus find/events/, and listBusinessSlugs finds them back", () => {
  const dir = makeTempDir("business-pages-test-");
  fs.copyFileSync(path.join(REPO_ROOT, "app.html"), path.join(dir, "app.html"));
  fs.mkdirSync(path.join(dir, "data"));
  fs.writeFileSync(path.join(dir, "data", "forest-events.json"), JSON.stringify({ entries: [] }));

  const pages = generate(dir, FAKE_INDEX);
  assert.equal(pages.length, FAKE_INDEX.length + 1, "one page per business plus the events index");

  for (const entry of FAKE_INDEX) {
    assert.ok(fs.existsSync(path.join(dir, "find", entry.slug, "index.html")));
  }
  assert.ok(fs.existsSync(path.join(dir, "find", "events", "index.html")));
  assert.deepEqual(listBusinessSlugs(dir), ["events", "far-away-shop", "the-forresters", "the-oak-cafe"]);
});

test("no real business slug collides with the reserved /find/events/ index", () => {
  const { loadBusinessIndex } = require("../scripts/generate-business-pages.js");
  const index = loadBusinessIndex();
  assert.ok(!index.some((entry) => entry.slug === "events"));
});

test("listBusinessSlugs returns nothing for a site that has not generated any business pages yet", () => {
  const dir = makeTempDir("business-pages-empty-");
  assert.deepEqual(listBusinessSlugs(dir), []);
});

test("static business page detail rows and note carry the same icon markup as the live inspector", () => {
  const rules = loadAppRules();
  const html = renderBusinessPage(FAKE_INDEX[0], APP_HTML, rules, FAKE_INDEX);
  const icon = (name) => `<img class="detail-field-icon" src="data/icons/detail/${name}.png" width="28" height="28" alt="" aria-hidden="true">`;
  for (const name of ["address-v1", "website-v1", "phone-professional", "hours-v1"]) {
    assert.ok(html.includes(`<div class="row row--value-only row--with-icon">${icon(name)}<dd>`), `a ${name} row has the live icon and row--with-icon`);
  }
  assert.ok(html.includes(`<p class="details-description details-description--note">${icon("record-v1")}<span class="details-description-copy">A folklore note about this pub.</span></p>`));
  const tile = require("../scripts/lib/static-nearest-tile.js").staticNearestTileHtml(rules, "/x/", "", "X", 120);
  assert.ok(tile.includes(rules.appIconHtml("walking-large", "app-icon walk-icon")), "the walking chip uses the live walking-large icon");
});

const PLAQUE_ENTRY = {
  slug: "ken-campbell", key: "plaques", groupKey: "history", name: "Blue Plaque: Ken Campbell",
  address: "Swiss Cottage, 40 Baldwins Hill, Loughton IG10 1SF", lat: 51.65946, lon: 0.06252,
  summary: "Actor, director and playwright Ken Campbell lived here.",
  plaque: {
    blue: true, subject: "Ken Campbell", scheme: "Loughton Town Council blue plaques", inscription: "Actor, director and playwright Ken Campbell lived here.", town: "Loughton",
    sources: [{ url: "https://example.org/loughton.pdf", title: "Loughton list" }, { url: "https://example.org/openplaques", title: null }],
    externalLinks: [],
  },
  verifiedAt: null, id: "folklore-12",
};

test("a painted place's page is served with its painting beside its name, and in the row of a neighbour's page", () => {
  const rules = loadAppRules();
  const painted = { slug: "st-john-the-baptist-ig10", name: "St John the Baptist", key: "churches", groupKey: "locations", lat: 51.65295, lon: 0.06497, id: "way/148890455" };
  const neighbour = { ...painted, slug: "another-church", name: "Another Church", id: "way/1", lat: 51.6535 };
  const index = [painted, neighbour];
  const own = renderBusinessPage(painted, APP_HTML, rules, index);
  assert.match(own, /<span id="inspectorTitleEmoji"[^>]*><img [^>]*src="data\/icons\/places\/church-loughton\.webp"/);
  // Nothing takes the church from behind it before the app runs, so it is not put there.
  assert.doesNotMatch(own, /background-image/);
  const other = renderBusinessPage(neighbour, APP_HTML, rules, index);
  assert.match(other, /<span id="inspectorTitleEmoji"[^>]*><img [^>]*src="data\/icons\/church\.png"/);
  assert.match(other, /href="\/find\/st-john-the-baptist-ig10\/"[^>]*>\s*<span class="nearest-icon"[^>]*><img [^>]*src="data\/icons\/places\/church-loughton\.webp"/);
});

test("a plaque page names its subject, inscription, scheme and address in its title, description and body", () => {
  const rules = loadAppRules();
  const html = renderBusinessPage(PLAQUE_ENTRY, APP_HTML, rules, [PLAQUE_ENTRY, ...FAKE_INDEX]);
  assert.match(html, /<title>Ken Campbell blue plaque, Loughton \| Epping Forest Finds<\/title>/);
  const description = /<meta name="description" content="([^"]*)"/.exec(html)[1];
  for (const part of ["Ken Campbell lived here", "40 Baldwins Hill"]) assert.ok(description.includes(part), `description has ${part}`);
  assert.match(html, /<link rel="canonical" href="https:\/\/www\.eppingforestfinds\.uk\/plaques\/ken-campbell\/">/);
  assert.match(html, /<meta property="og:url" content="https:\/\/www\.eppingforestfinds\.uk\/plaques\/ken-campbell\/">/);
  assert.match(html, /<h1 id="inspectorTitle">Ken Campbell<\/h1>/);
  assert.match(html, /<p id="inspectorType" class="type">Blue plaque<\/p>/);
  assert.match(html, /<span id="inspectorTitleEmoji"[^>]*><img class="app-icon" src="data\/icons\/blue-plaques\.png"/);
  const body = html.slice(html.indexOf('id="inspectorBody"'));
  assert.match(body, /Actor, director and playwright Ken Campbell lived here\./);
  assert.match(body, /Swiss Cottage, 40 Baldwins Hill, Loughton IG10 1SF/);
  assert.match(body, /href="\/nearby\/plaques\/"/);
  assert.match(body, /href="\/nearby\/history\/"/);
  assert.doesNotMatch(body, /telephone|Opening hours/);
});

test("a plaque page has a LandmarksOrHistoricalBuildings JSON-LD with no business fields, and one Sources section", () => {
  const rules = loadAppRules();
  const html = renderBusinessPage(PLAQUE_ENTRY, APP_HTML, rules, [PLAQUE_ENTRY]);
  const jsonLd = JSON.parse(/<script type="application\/ld\+json">(.*?)<\/script>/.exec(html)[1]);
  assert.equal(jsonLd["@type"], "LandmarksOrHistoricalBuildings");
  assert.equal(jsonLd.name, "Ken Campbell blue plaque");
  assert.equal(jsonLd.url, "https://www.eppingforestfinds.uk/plaques/ken-campbell/");
  assert.equal(jsonLd.geo.latitude, 51.65946);
  assert.match(jsonLd.description, /Ken Campbell lived here/);
  assert.equal(jsonLd.telephone, undefined);
  assert.equal(jsonLd.openingHours, undefined);
  assert.equal((html.match(/sources-heading/g) || []).length, 1, "one Sources heading");
  assert.match(html, /Loughton list/);
  assert.match(html, /sources-row-title">example\.org/, "an untitled source shows its host");
});

test("a plaque that is not blue is a plain plaque, and a town it cannot name is left out of the title", () => {
  const rules = loadAppRules();
  const entry = { ...PLAQUE_ENTRY, slug: "x", name: "Plaque: X", plaque: { ...PLAQUE_ENTRY.plaque, blue: false, subject: "X", town: null } };
  const html = renderBusinessPage(entry, APP_HTML, rules, [entry]);
  assert.match(html, /<title>X plaque \| Epping Forest Finds<\/title>/);
  assert.match(html, /<p id="inspectorType" class="type">Plaque<\/p>/);
});

test("Places close by links a neighbouring plaque to its /plaques/ page and a business to its /find/ page", () => {
  const rules = loadAppRules();
  const near = { ...PLAQUE_ENTRY, slug: "near-plaque", name: "Blue Plaque: Near", lat: 51.6502, lon: 0.0502, id: "folklore-99" };
  const html = renderBusinessPage(FAKE_INDEX[0], APP_HTML, rules, [...FAKE_INDEX, near]);
  assert.match(html, /href="\/plaques\/near-plaque\/"/);
  assert.match(html, /href="\/find\/the-oak-cafe\/"/);
  assert.doesNotMatch(html, /\/find\/near-plaque/);
});

test("generate writes a /plaques/<slug>/ page for every plaque on the map, none under /find/, and lists them in the sitemap", () => {
  const dir = makeTempDir("plaque-pages-");
  fs.copyFileSync(path.join(REPO_ROOT, "app.html"), path.join(dir, "app.html"));
  const { loadPlaqueIndex, listPlaqueSlugs } = require("../scripts/generate-business-pages.js");
  const plaques = loadPlaqueIndex();
  assert.ok(plaques.length >= 68);
  generate(dir);
  const slugs = listPlaqueSlugs(dir);
  for (const plaque of plaques) assert.ok(slugs.includes(plaque.slug), `${plaque.slug} has a page`);
  assert.equal(listBusinessSlugs(dir).some((slug) => /ken-campbell/.test(slug)), false, "no plaque page under /find/");
  const page = fs.readFileSync(path.join(dir, "plaques", "ken-campbell", "index.html"), "utf8");
  assert.match(page, /Ken Campbell lived here/);
  const { collectUrls } = require("../scripts/generate-sitemap.js");
  const locs = collectUrls(dir).map((url) => url.loc);
  assert.ok(locs.includes("/plaques/ken-campbell/"), "the sitemap lists it");
  assert.equal(locs.filter((loc) => /^\/find\/.*plaque/.test(loc)).length, 0, "and no plaque under /find/");
});

test("a plaque page's meta description stays within 160 characters, dropping the tail, then the scheme, then trimming the inscription", () => {
  const { plaquePageCopy } = require("../scripts/generate-business-pages.js");
  const base = plaquePageCopy(PLAQUE_ENTRY).description;
  assert.ok(base.length <= 160, `short plaque fits (${base.length})`);
  assert.match(base, /Ken Campbell lived here\./);
  assert.match(base, /40 Baldwins Hill/);
  const mid = { ...PLAQUE_ENTRY, plaque: { ...PLAQUE_ENTRY.plaque, inscription: `${"Actor and playwright who lived here ".repeat(2).trim()}.` }, address: "Swiss Cottage, 40 Baldwins Hill, Loughton IG10 1SF" };
  const midCopy = plaquePageCopy(mid).description;
  assert.ok(midCopy.length <= 160, `mid fits (${midCopy.length})`);
  assert.doesNotMatch(midCopy, /Find it on the free offline/);
  const long = { ...PLAQUE_ENTRY, plaque: { ...PLAQUE_ENTRY.plaque, inscription: `${"A very long inscription about a person who lived and worked here for many years ".repeat(5).trim()}.` } };
  const longCopy = plaquePageCopy(long).description;
  assert.ok(longCopy.length <= 160, `long fits (${longCopy.length})`);
  assert.match(longCopy, /…/);
  assert.match(longCopy, /40 Baldwins Hill/, "the address is kept");
  const trimmed = longCopy.slice(0, longCopy.indexOf("…"));
  assert.ok(long.plaque.inscription.startsWith(trimmed) && long.plaque.inscription[trimmed.length] === " ", "trimmed at a word boundary");
});

test("a plaque page's title stays within 60 characters, dropping the brand, the town, then 'blue plaque'", () => {
  const { plaquePageCopy } = require("../scripts/generate-business-pages.js");
  assert.equal(plaquePageCopy(PLAQUE_ENTRY).titleTag, "Ken Campbell blue plaque, Loughton | Epping Forest Finds");
  const longName = { ...PLAQUE_ENTRY, plaque: { ...PLAQUE_ENTRY.plaque, subject: "Sir Alexander Fleming" } };
  // Where the plaque is says more than the brand, so the brand goes first.
  assert.equal(plaquePageCopy(longName).titleTag, "Sir Alexander Fleming blue plaque, Loughton");
  const longer = { ...PLAQUE_ENTRY, plaque: { ...PLAQUE_ENTRY.plaque, subject: "Reverend Doctor Alexander Fleming Smith-Jones" } };
  assert.equal(plaquePageCopy(longer).titleTag, "Reverend Doctor Alexander Fleming Smith-Jones blue plaque");
});


const HEADING_PLACE = {
  slug: "the-forresters", key: "pubs", groupKey: "food", name: "The Forresters", address: "1 High St, Loughton",
  lat: 51.65, lon: 0.05, distanceToForestBoundaryMetres: 120, id: "node/1",
};
const HEADING_PLAQUE = {
  slug: "ken-campbell", key: "plaques", groupKey: "history", name: "Blue Plaque: Ken Campbell",
  address: "40 Baldwins Hill, Loughton", lat: 51.65946, lon: 0.06252, id: "folklore-12",
  plaque: { blue: true, subject: "Ken Campbell", scheme: "Loughton Town Council blue plaques", inscription: "Ken Campbell lived here.", town: "Loughton", sources: [], externalLinks: [] },
};

function headingsOfLevel(html, level) {
  return [...html.matchAll(new RegExp(`<h${level}[ >][^]*?</h${level}>`, "g"))].map((m) => m[0]);
}

function assertOneH1(html, subject) {
  const h1s = headingsOfLevel(html, 1);
  assert.equal(h1s.length, 1, "exactly one h1");
  assert.match(h1s[0], /id="inspectorTitle"/);
  assert.ok(h1s[0].includes(subject), `h1 names ${subject}`);
  assert.equal(headingsOfLevel(html, 2).filter((h) => /inspectorTitle/.test(h)).length, 0, "the title is not also an h2");
}

test("a generated /find/ page has exactly one h1 naming the place", () => {
  assertOneH1(renderBusinessPage(HEADING_PLACE, APP_HTML, loadAppRules(), [HEADING_PLACE]), "The Forresters");
});

test("a generated /plaques/ page has exactly one h1 naming the subject", () => {
  assertOneH1(renderBusinessPage(HEADING_PLAQUE, APP_HTML, loadAppRules(), [HEADING_PLAQUE]), "Ken Campbell");
});

test("a generated /nearby/<slug>/ page has exactly one h1 naming the category", () => {
  const pubs = { key: "pubs", slug: "pubs", label: "Pubs & bars", title: "pubs and bars", count: 3, groupLabel: "Food", groupSlug: "food", siblings: [] };
  assertOneH1(require("../scripts/generate-find-pages.js").renderPage(pubs, APP_HTML), "Pubs &amp; bars");
});

test("a /find/ page for the court, the gyms and the farm park shows its own label, not restaurant", () => {
  const rules = loadAppRules();
  const index = require("../scripts/regenerate-business-slugs.js").buildIndex().entries;
  for (const [slug, label, chip] of [
    ["snaresbrook-crown-court", "court", "Courts"],
    ["nuffield-health-chingford", "gym", "Gyms"],
    ["e4-health-and-fitness-club", "gym", "Gyms"],
    ["lee-valley-farm-park", "leisure attraction", "Leisure"],
  ]) {
    const entry = index.find((candidate) => candidate.slug === slug);
    const html = renderBusinessPage(entry, APP_HTML, rules, index);
    const title = html.match(/<title>([^<]*)<\/title>/)[1];
    assert.ok(title.startsWith(`${entry.name.replace("&", "&amp;")} – ${label}`), title);
    assert.match(html, new RegExp(`<p id="inspectorType" class="type">${label}<`, "i"), slug);
    assert.ok(html.includes(`>${chip}<`), `${slug} links to ${chip}`);
  }
});
