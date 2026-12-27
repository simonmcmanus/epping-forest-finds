"use strict";
// The pure rules behind the town sheet and the Walks chip: the progress store, walk ordering and distance origin, the
// ?town= query, the "Located in" resolution, the sheet line and the picker. The browser side is test/e2e/68-town-sheet-walks.spec.js.
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

const progress = require("../js/walk-progress.js");
const walksLib = require("../js/walks.js");
const townsLib = require("../js/towns.js");
const { distanceMetres } = require("../scripts/report/map-inventory.js").loadAppRules();
const TOWNS = require("../data/towns.json").towns;
const WALKS = require("../data/walks.json").walks;

function fakeStorage(initial = {}) {
  const data = { ...initial };
  return { getItem: (key) => (key in data ? data[key] : null), setItem: (key, value) => { data[key] = String(value); }, data };
}
const esc = (text) => String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");

test("walk progress: reaching stops is remembered, idempotent, per walk, and reset forgets only that walk", () => {
  const storage = fakeStorage();
  assert.equal(progress.progressFor("a", 4, storage).status, "not-started");
  progress.markStopReached("a", 0, 4, storage, 1000);
  progress.markStopReached("a", 0, 4, storage, 2000);
  const after = progress.markStopReached("a", 2, 4, storage, 3000);
  assert.deepEqual(after.reached, [0, 2]);
  assert.equal(after.count, 2);
  assert.equal(after.startedAt, 1000, "the first stop starts the walk");
  assert.equal(after.status, "in-progress");
  progress.markStopReached("b", 1, 3, storage);
  assert.equal(progress.resetWalk("a", storage), true);
  assert.equal(progress.progressFor("a", 4, storage).status, "not-started");
  assert.deepEqual(progress.progressFor("b", 3, storage).reached, [1]);
});

test("walk progress: every stop reached, or marking complete, reads as complete; stops beyond the walk are not counted", () => {
  const storage = fakeStorage();
  [0, 1, 2].forEach((i) => progress.markStopReached("a", i, 3, storage));
  assert.equal(progress.progressFor("a", 3, storage).status, "complete");
  assert.equal(progress.progressFor("a", 2, storage).count, 2, "a stop past the end is ignored");
  progress.markWalkComplete("c", 5, storage, 9000);
  assert.equal(progress.progressFor("c", 5, storage).completedAt, 9000);
});

test("walk progress: unreadable, hand-edited or refused storage never throws", () => {
  assert.equal(progress.progressFor("a", 3, fakeStorage({ "ff-walk-progress-v1": "{nope" })).status, "not-started");
  assert.equal(progress.progressFor("a", 3, fakeStorage({ "ff-walk-progress-v1": JSON.stringify({ a: { reached: ["x", -1, 1.5, 2, 2] } }) })).count, 1);
  const refusing = { getItem: () => null, setItem: () => { throw new Error("quota"); } };
  assert.equal(progress.markStopReached("a", 0, 3, refusing).status, "not-started");
});

test("walks list: nearest start first from the origin given, and only the town's walks when a town is named", () => {
  const loughton = TOWNS.find((town) => town.slug === "loughton");
  const fromCentre = walksLib.walksByStartDistance(WALKS, { latitude: loughton.centre.lat, longitude: loughton.centre.lon }, distanceMetres, "loughton");
  assert.ok(fromCentre.length >= 2);
  assert.ok(fromCentre.every(({ walk }) => walk.towns.includes("loughton")), "every walk through the town, wherever it starts");
  const metres = fromCentre.map((entry) => entry.metres);
  assert.deepEqual(metres, [...metres].sort((a, b) => a - b));
  // With a different origin the order follows it: nearest to the first walk's own start puts that walk first.
  const start = fromCentre[fromCentre.length - 1].walk.start;
  const fromThere = walksLib.walksByStartDistance(WALKS, { latitude: start.lat, longitude: start.lon }, distanceMetres, "loughton");
  assert.equal(fromThere[0].walk.id, fromCentre[fromCentre.length - 1].walk.id);
  const everywhere = walksLib.walksByStartDistance(WALKS, { latitude: start.lat, longitude: start.lon }, distanceMetres, null);
  assert.equal(everywhere.length, WALKS.length, "with no town every walk is listed");
  assert.deepEqual(walksLib.walksStartingInTown(WALKS, "theydon-bois"), [], "a town with no walk starting in it lists none");
});

test("walk cards: summary wording, no progress until started, progress ring, and no coin chip (walking earns nothing)", () => {
  const walk = WALKS.find((candidate) => candidate.id === "loughton-pub-crawl");
  const summary = walksLib.walkSummaryText(walk, distanceMetres, 5000 / 60);
  assert.match(summary, /^5 stops · [\d.]+ km · about \d+ min$/);
  const fresh = walksLib.walkCardMarkup(walk, progress.progressFor(walk.id, 5, fakeStorage()), summary, esc);
  assert.doesNotMatch(fresh, /Not started|walk-progress/, "a walk nobody has started shows no progress");
  assert.match(fresh, /Loughton pub crawl/);
  const storage = fakeStorage();
  progress.markStopReached(walk.id, 0, 5, storage);
  const started = walksLib.walkCardMarkup(walk, progress.progressFor(walk.id, 5, storage), summary, esc);
  assert.match(started, />1\/5</);
  assert.doesNotMatch(started, /walk-card-coin|for finishing/, "finishing a walk pays nothing, so the card shows no coin chip");
});

test("walk cards: a coin chip with the checkpoint coin count, nothing when the walk has no coin checkpoints", () => {
  const walk = WALKS.find((candidate) => candidate.id === "loughton-pub-crawl");
  const summary = "5 stops · 3 km · about 40 min";
  const tree = (order, recordNumber) => ({ order, feature: { type: "veteran-tree", recordNumber } });
  const checkpoints = [tree(1, "A1"), { order: 2, feature: { type: "corner" } }, tree(3, "A3"), tree(4, null)];
  const count = walksLib.walkCheckpointCoinTotal(checkpoints);
  assert.equal(count, 2, "one coin for each veteran tree with a register record, the rule check-ins pay by");
  assert.equal(count, walksLib.checkpointCoinsEarned(checkpoints, ["w#1", "w#2", "w#3", "w#4"].map((id) => id.replace("w", walk.id)), walk.id), "the total is what reaching every checkpoint earns");
  const withCoins = walksLib.walkCardMarkup(walk, null, summary, esc, { coinTotal: count, coinIconHtml: "<img>" });
  assert.match(withCoins, /walk-card-coin-total[^]*?<img>[^]*?\+2/, "the chip shows the coin picture then +2");
  assert.match(withCoins, /role="img" aria-label="Coin pending"/, "screen readers hear the pending coin");
  for (const none of [0, undefined]) assert.doesNotMatch(walksLib.walkCardMarkup(walk, null, summary, esc, { coinTotal: none, coinIconHtml: "<img>" }), /coin-total|>0 coin|earn/, "no chip, never a 0");
});

test("a place that is a stop of a walk is found by name and position; tradition stops carry their label", () => {
  const walk = WALKS.find((candidate) => candidate.id === "loughton-pub-crawl");
  const stop = walk.stops[3];
  const found = walksLib.walksForPlace(WALKS, { latitude: stop.lat, longitude: stop.lon }, stop.name, distanceMetres);
  assert.ok(found.some((entry) => entry.walk.id === walk.id && entry.stopIndex === 3));
  assert.deepEqual(walksLib.walksForPlace(WALKS, { latitude: 51.7, longitude: 0.1 }, stop.name, distanceMetres), [], "elsewhere is not a stop");
  const turpin = WALKS.find((candidate) => candidate.id === "turpins-trail");
  const traditionIndex = turpin.stops.findIndex((s) => s.kind === "tradition");
  const row = walksLib.walkStopRowMarkup(turpin, traditionIndex, "1.9 km · about 23 min", "", esc);
  assert.match(row, /tradition, location approximate/);
  assert.match(row, /^<a class="place-walk-row" href="\/walks\/turpins-trail"/, "the whole tile is one link");
  assert.doesNotMatch(row, /See this walk/);
  assert.match(row, new RegExp(`Stop ${traditionIndex + 1} of ${turpin.stops.length}`));
});

test("/places/<slug>/walks/ names the town sheet; other paths, malformed slugs and ?town= name none", () => {
  assert.deepEqual(townsLib.townWalksRoute("/places/loughton/walks/"), { townSlug: "loughton", tab: "walks" });
  assert.deepEqual(townsLib.townWalksRoute("/places/theydon-bois/walks"), { townSlug: "theydon-bois", tab: "walks" });
  assert.equal(townsLib.townWalksPathFor("loughton"), "/places/loughton/walks/");
  assert.deepEqual(townsLib.townWalksRoute("/places/loughton/nearby/"), { townSlug: "loughton", tab: "nearby" });
  assert.deepEqual(townsLib.townWalksRoute("/places/loughton/"), { townSlug: "loughton", tab: "about" }, "the town hub address opens the About tab");
  for (const bad of ["/places/loughton/pubs/", "/places//walks/", "/places/Loughton/walks/", "/places/../walks/", "/places/a/b/walks/", `/places/${"a".repeat(80)}/walks/`, "/nearby?town=loughton", "/nearby", "", null, undefined]) {
    assert.equal(townsLib.townWalksRoute(bad), null, String(bad));
  }
  assert.equal(townsLib.townSlugFromSearch, undefined, "?town= is gone: the town is in the path");
  for (const town of TOWNS) assert.ok(townsLib.townWalksRoute(townsLib.townWalksPathFor(town.slug)), town.slug);
});

test("Located in: a point inside a town resolves to it, a point outside every town to none", () => {
  const loughton = TOWNS.find((town) => town.slug === "loughton");
  const inside = townsLib.townForPoint(TOWNS, loughton.centre.lon, loughton.centre.lat);
  assert.equal(inside.slug, "loughton");
  assert.equal(townsLib.townForPoint(TOWNS, -3.0, 55.0), null);
  const row = townsLib.townLocatedInMarkup(inside, "", esc);
  assert.match(row, /<h3 class="detail-section-heading"[^>]*>Located in<\/h3>/);
  assert.match(row, /<ul class="nearest-list related-cards"[^>]*><li><a class="nearest-item[^"]*town-row[^"]*" href="\/places\/loughton\/"/);
  assert.match(row, /<span class="nearest-name">Loughton<\/span>/);
  assert.match(row, /data-forest-town="loughton"/, "the shared town row, opened through chooseTown");
  assert.match(row, /<ul class="nearest-list related-cards" aria-label="Located in">/);
  assert.doesNotMatch(row, /data-full-nav/, "an in-app link");
  assert.doesNotMatch(row, /Part of/);
});

test("townPlaceIndex tests the border before classifying, so a place in no town is never classified", () => {
  const loughton = TOWNS.find((town) => town.slug === "loughton");
  const places = [
    { id: "in", longitude: loughton.centre.lon, latitude: loughton.centre.lat },
    { id: "out1", longitude: -3, latitude: 55 },
    { id: "out2", longitude: -3.1, latitude: 55.1 },
  ];
  let classified = 0;
  const index = townsLib.townPlaceIndex(places, TOWNS, () => { classified += 1; return "pubs"; }, ["pubs"]);
  assert.equal(classified, 1);
  assert.deepEqual(index.get("loughton").map((entry) => entry.place.id), ["in"]);
});

test("walksForPlace: a place within 30 m under a different name, or nameless on the very spot, is not a stop", () => {
  const walk = WALKS.find((candidate) => candidate.id === "loughton-pub-crawl");
  const stop = walk.stops[3];
  const here = { latitude: stop.lat, longitude: stop.lon };
  const nearby = { latitude: stop.lat + 0.0001, longitude: stop.lon };
  assert.ok(distanceMetres(here.latitude, here.longitude, nearby.latitude, nearby.longitude) < 30);
  const hits = (place, name) => walksLib.walksForPlace(WALKS, place, name, distanceMetres).filter((entry) => entry.walk.id === walk.id && entry.stopIndex === 3);
  assert.equal(hits(nearby, "Zzyzx Launderette").length, 0, "within 30 m but a different name");
  assert.equal(hits(here, "").length, 0, "a nameless place on the same spot");
  assert.equal(hits(here, "Zzyzx Launderette").length, 0, "an unrelated place on the same spot");
  assert.equal(hits(here, `${stop.name} (renamed)`).length, 1, "a renamed duplicate on the same spot still matches");
});

test("setLoadedWalks drops malformed walks instead of letting the list throw", () => {
  const good = JSON.parse(JSON.stringify(WALKS[0]));
  const clone = (change) => { const copy = JSON.parse(JSON.stringify(good)); change(copy); copy.id = `broken-${Math.random()}`; return copy; };
  const broken = [
    clone((w) => { delete w.start; }),
    clone((w) => { w.start = { lat: "x", lon: 0.1 }; }),
    clone((w) => { w.start = { lat: 51.6, lon: null }; }),
    clone((w) => { w.route = "not a route"; }),
    clone((w) => { w.route = [[0.1, 51.6]]; }),
    clone((w) => { w.route = [[0.1, 51.6], [0.1]]; }),
    clone((w) => { w.stops = [w.stops[0]]; }),
    clone((w) => { w.stops[1].lat = NaN; }),
    clone((w) => { w.stops[1] = null; }),
  ];
  walksLib.setLoadedWalks({ walks: [...broken, good] });
  assert.deepEqual(walksLib.loadedWalks().map((w) => w.id), [good.id]);
  for (const walk of walksLib.loadedWalks()) assert.doesNotThrow(() => walksLib.walkThumbnailSvg(walk));
  walksLib.setLoadedWalks({ walks: broken });
  assert.equal(walksLib.loadedWalks(), null);
  walksLib.setLoadedWalks({ walks: WALKS });
  assert.equal(walksLib.loadedWalks().length, WALKS.length, "every shipped walk is usable");
});

test("a walk's card and thumbnail never draw a line across a leg with no walkable route", () => {
  const stops = [{ name: "A", lon: 0.05, lat: 51.65 }, { name: "B", lon: 0.052, lat: 51.652 }, { name: "C", lon: 0.07, lat: 51.67 }];
  const gapped = { id: "g", title: "G", town: "loughton", stops, route: [[0.05, 51.65], [0.051, 51.651], [0.052, 51.652], [0.07, 51.67]], routeGaps: [3], km: 0.3 };
  const routeD = (svg, cls) => (svg.match(new RegExp(`<path d="([^"]*)" class="${cls}"`)) || [])[1];
  const drawn = routeD(walksLib.walkMapPreviewSvg(gapped), "walk-map-route");
  assert.equal((drawn.match(/M/g) || []).length, 1, "one drawn piece");
  assert.equal((drawn.match(/L/g) || []).length, 2, "A to B only, the leg to C is not drawn");
  assert.ok(routeD(walksLib.walkThumbnailSvg(gapped), "walk-thumb-route"), "the thumbnail draws the piece");
  assert.deepEqual(walksLib.walkRoutePieces(gapped), [[[0.05, 51.65], [0.051, 51.651], [0.052, 51.652]]]);
  assert.equal(walksLib.walkSummaryText(gapped, distanceMetres, 80), "3 stops \u00b7 0.3 km \u00b7 about 4 min", "the km is the drawn length");
});

test("a walk with no route at all shows its stops and start only, no line and no length", () => {
  const plain = { id: "p", title: "P", town: "loughton", stops: [{ name: "A", lon: 0.05, lat: 51.65 }, { name: "B", lon: 0.07, lat: 51.67 }] };
  const preview = walksLib.walkMapPreviewSvg(plain);
  assert.ok(!preview.includes("walk-map-route"), "no route line in the map preview");
  assert.ok(preview.includes("walk-map-start") && preview.includes("walk-map-end"), "start and end markers stay");
  const thumb = walksLib.walkThumbnailSvg(plain);
  assert.ok(!thumb.includes("walk-thumb-route") && thumb.includes("walk-thumb-start"));
  assert.deepEqual(walksLib.walkRoutePieces(plain), []);
  assert.equal(walksLib.walkSummaryText(plain, distanceMetres, 80), "2 stops", "no invented km");
});

test("category headings and walk captions say where the list is measured from", () => {
  const pubs = townsLib.TOWN_CATEGORY_DEFS.find((def) => def.key === "pubs");
  assert.equal(townsLib.townCategoryResultsHeading(pubs), "Pubs, nearest the centre first", "the static page's heading");
  assert.equal(townsLib.townCategoryResultsHeading(pubs, true), "Pubs, nearest the centre first");
  assert.equal(townsLib.townCategoryResultsHeading(pubs, false), "Pubs, nearest you first");
  const loughton = TOWNS.find((town) => town.slug === "loughton");
  assert.equal(townsLib.walksOriginCaption(loughton, true), "Nearest the centre of Loughton first");
  assert.equal(townsLib.walksOriginCaption(loughton, false), "Nearest you first");
  assert.equal(townsLib.walksOriginCaption(null, false), "Nearest you first");
});

test("an approximate boundary says 'in the area', never 'in the parish', whatever its parish flag", () => {
  const pubs = townsLib.TOWN_CATEGORY_DEFS.find((def) => def.key === "pubs");
  const loughtonShape = TOWNS.find((town) => town.slug === "loughton");
  const approximateParish = { ...loughtonShape, borderQuality: "approximate", parish: true };
  assert.equal(townsLib.townCategoryCountLine(pubs, 3, approximateParish), "3 pubs in the area");
  const wardUnion = TOWNS.find((town) => town.slug === "chingford");
  assert.equal(townsLib.townCategoryCountLine(pubs, 3, wardUnion), "3 pubs in the area", "an ONS ward union is an area, not a parish");
  const loughton = TOWNS.find((town) => town.slug === "loughton");
  assert.equal(townsLib.townCategoryCountLine(pubs, 1, loughton), "1 pub in the parish");
});

test("the town page's back pill names the whole forest", () => {
  const pill = townsLib.forestCrumbMarkup();
  assert.match(pill, /href="\/places\/" aria-label="Back to Epping Forest"/);
  assert.match(pill, /‹ Epping Forest/);
});

test("one category order everywhere, no 'Place page' caption, ", () => {
  assert.deepEqual(townsLib.TOWN_SUBFILTER_CHIP_KEYS, ["pubs", "cafes", "restaurants", "shops"]);
  assert.deepEqual(townsLib.TOWN_CATEGORY_DEFS.map((def) => def.label), ["Pubs", "Cafés", "Restaurants", "Shops", "History and plaques"]);
  const plain = { slug: "x", name: "X" };
  for (const town of [plain, { ...plain, story: { text: "A story." } }]) {
    const crumb = townsLib.townCrumbMarkup(town, esc);
    assert.doesNotMatch(crumb, /Place page|town-crumb-note|data-full-nav/);
    assert.match(crumb, /href="\/places\/x\/"/);
  }
});

test("trail walks summarise from the source's own figures, never 0.0 km", () => {
  const trails = require("../data/walks-trails.json").walks;
  const pace = 5000 / 60;
  for (const walk of trails) {
    const text = walksLib.walkSummaryText(walk, distanceMetres, pace);
    assert.doesNotMatch(text, /\b0\.0 km/, walk.id);
    assert.doesNotMatch(text, /1 stop/, walk.id);
    assert.ok(text.length > 3, walk.id);
  }
  const stated = trails.find((walk) => walk.durationText && walk.km);
  assert.match(walksLib.walkSummaryText(stated, distanceMetres, pace), new RegExp(`${stated.km.toFixed(1)} km`));
  assert.match(walksLib.walkSummaryText(stated, distanceMetres, pace), /about \d+ min/i);
  const noKm = trails.find((walk) => !walk.km && walk.distanceText);
  if (noKm) assert.ok(walksLib.walkSummaryText(noKm, distanceMetres, pace).includes(noKm.distanceText));
});

test("a start-only trail walk labels its route approximate and links and credits its source", () => {
  const walk = require("../data/walks-trails.json").walks.find((item) => item.routeKind === "start-only");
  const html = walksLib.trailWalkMarkup(walk, esc);
  assert.match(html, /Start marker only/);
  assert.match(html, /href="https:\/\//);
  assert.match(html, /<section class="sources-block"><h3[^>]*>Sources<\/h3>/);
  assert.match(html, /<a class="sources-row" href="https:\/\/[^"]+" target="_blank" rel="noopener noreferrer"><span class="sources-row-text"><span class="sources-row-title">Route source<\/span>/);
  assert.ok(html.includes(esc(walk.attribution.text)));
  assert.equal(walksLib.trailWalkMarkup({ ...WALKS[0], attribution: undefined }, esc), "");
});

test("a curated walk with its own attribution shows a quiet source note on its page, and one without shows none", () => {
  const base = WALKS[0];
  const detail = (walk) => walksLib.walkDetailMarkup({ walk, progress: { status: "not-started", reached: [], count: 0 }, summary: "", startLine: "", coinIconHtml: "", stats: [] }, esc);
  const credited = { ...base, attribution: { text: "Walk written for Epping Forest Finds.", sourceLinks: ["https://example.org/walk"] } };
  const html = detail(credited);
  assert.match(html, /<p class="source-note">Walk written for Epping Forest Finds\.<\/p>/);
  assert.match(html, /href="https:\/\/example\.org\/walk"/);
  assert.doesNotMatch(detail({ ...base, attribution: undefined }), /source-note/);
});

test("walking directions go to the stop with no origin, so the maps app starts from the reader", () => {
  const stop = { name: "Gate", lat: 51.7, lon: 0.1 };
  const google = walksLib.walkDirectionsUrl(stop);
  assert.match(google, /destination=51\.7,0\.1&travelmode=walking$/);
  assert.doesNotMatch(google, /origin/);
  assert.equal(walksLib.walkDirectionsUrl(stop, true), "https://maps.apple.com/?daddr=51.7,0.1&dirflg=w");
});

test("a walk is listed under every town it passes through, on the /walks page and a town's Walks tab", () => {
  const all = [...WALKS, ...require("../data/walks-trails.json").walks];
  const groups = walksLib.walksGroupedByTown(all, TOWNS);
  const boudica = all.find((walk) => walk.id === "boudica-and-the-hillforts");
  assert.ok(boudica.towns.length >= 2);
  for (const slug of boudica.towns) {
    assert.ok(groups.find((group) => group.town.slug === slug).walks.includes(boudica), slug);
  }
  assert.equal(walksLib.walksForTown(all, "theydon-bois").length, all.filter((walk) => walk.towns.includes("theydon-bois")).length);
  assert.ok(groups.every((group) => group.walks.length > 0));
});

test("a walk with no start name is not listed (no 'undefined · 0.6 km' line)", () => {
  const good = JSON.parse(JSON.stringify(WALKS[0]));
  const nameless = JSON.parse(JSON.stringify(WALKS[0]));
  nameless.id = "nameless-start";
  delete nameless.start.name;
  walksLib.setLoadedWalks({ walks: [nameless, good] });
  assert.deepEqual(walksLib.loadedWalks().map((w) => w.id), [good.id]);
  walksLib.setLoadedWalks({ walks: WALKS });
});

test("a stop with a double-digit number uses the round waymark and live number", () => {
  const html = walksLib.walkStopBadgeMarkup(21, false, esc, "walk-stop-num");
  assert.match(html, /round-waymark\.png/);
  assert.match(html, /is-double-digit/);
  assert.match(html, /class="walk-stop-number"[^>]*>21</);
  assert.match(html, /aria-label="Stop 21"/);
  assert.match(walksLib.walkStopBadgeMarkup(20, false, esc, "walk-stop-num"), /round-waymark\.png/);
});

test("walk tile: the difficulty chip is the walk page's chip, and the coin total shows with the coin image", () => {
  const walk = { ...WALKS.find((candidate) => candidate.id === "loughton-pub-crawl"), difficulty: "Challenging" };
  const prog = progress.progressFor(walk.id, walk.stops.length, fakeStorage());
  const coinHtml = '<img class="walk-coin-img" src="/coin.png" alt="">';
  const card = walksLib.walkCardMarkup(walk, prog, "5 stops", esc, { coinTotal: 3, coinIconHtml: coinHtml });
  const chips = card.split('<span class="walk-chip ').slice(1);
  assert.ok(chips.some((chip) => /Challenging/.test(chip)), "the difficulty is a walk chip");
  assert.ok(chips.some((chip) => /walk-card-coin-total/.test(chip) && /\+3/.test(chip) && /aria-label="Coin pending"/.test(chip) && /coin\.png/.test(chip)), "the coin total sits in a chip with the coin image");
  assert.equal((card.match(/<a\b[^>]*href="\/town/g) || []).length, 0, "a list tile has no link to a town page");
  assert.doesNotMatch(card, /walk-place-shield/, "a list tile has no place shield");
  const none = walksLib.walkCardMarkup(walk, prog, "5 stops", esc, { coinTotal: 0, coinIconHtml: coinHtml });
  assert.doesNotMatch(none, /coin/i, "no coins on offer, no coin chip");
});

test("walk stage page shows the same coin total as the tile", () => {
  const walk = WALKS.find((candidate) => candidate.id === "loughton-pub-crawl");
  const cps = [1, 2, 3].map((order) => ({ walk: walk.id, order, feature: { type: "veteran-tree", recordNumber: 100 + order } })).concat([{ walk: walk.id, order: 4, feature: { type: "corner" } }]);
  const total = walksLib.walkCheckpointCoinTotal(cps);
  assert.equal(total, 3);
  const coinHtml = '<img class="walk-coin-img" src="/coin.png" alt="">';
  const prog = progress.progressFor(walk.id, walk.stops.length, fakeStorage());
  const tile = walksLib.walkCardMarkup(walk, prog, "s", esc, { coinTotal: total, coinIconHtml: coinHtml });
  const stage = walksLib.walkDetailMarkup({ walk, progress: prog, summary: "s", startLine: "", coinIconHtml: coinHtml, checkpointCoinTotal: total, checkpointCoinsEarned: 0 }, esc);
  assert.match(tile, /\+3/);
  assert.match(stage, /walk-coins-badge[^]*\+3/);
  assert.equal(walksLib.walkCheckpointCoinTotal([]), 0);
  const withDifficulty = walksLib.walkDetailMarkup({ walk: { ...walk, difficulty: "Moderate" }, progress: prog, summary: "s", startLine: "", coinIconHtml: coinHtml, checkpointCoinTotal: total, checkpointCoinsEarned: 0 }, esc);
  assert.match(withDifficulty, /Moderate/, "the walk page shows its difficulty");
  assert.match(withDifficulty, /walk-chip[^>]*>[^]*Moderate/, "the difficulty is the place page's square stat chip");
});

test("a walk card's map preview stays small however detailed the map behind it, and keeps the route's ends", () => {
  const walk = { id: "d", title: "D", town: "loughton", stops: [{ name: "A", lon: 0.05, lat: 51.65 }, { name: "B", lon: 0.06, lat: 51.66 }], route: [[0.05, 51.65], [0.06, 51.66]], km: 1 };
  // A road 2,000 points long that runs along the whole card, plus a forest ring whose far side is a thousand points off to one side.
  const project = ([lon, lat]) => [lon, lat];
  const road = Array.from({ length: 2000 }, (_, i) => [0.045 + (i / 2000) * 0.02, 51.655 + Math.sin(i / 50) * 0.00001]);
  const ring = [[0.045, 51.645], [0.065, 51.645], ...Array.from({ length: 1000 }, (_, i) => [0.5 + i * 0.001, 52 + i * 0.0001]), [0.045, 51.665]];
  const backdrop = { forest: [ring], water: [], waterLines: [], roads: [{ type: "residential", line: road }, { type: "residential", line: road.map(([x, y]) => [x, y + 0.001]) }], paths: [] };
  const svg = walksLib.walkMapPreviewSvg(walk, backdrop, project);
  assert.ok(svg.length < 12000, `the preview is ${svg.length} characters for 4,000 road points`);
  assert.equal((svg.match(/<path class="walk-map-road"/g) || []).length, 1, "roads of one width share one drawing");
  assert.ok(svg.includes("walk-map-route") && svg.includes("walk-map-start") && svg.includes("walk-map-end"), "the route and both markers are drawn");
  const forest = (svg.match(/class="walk-map-forest" d="([^"]*)"/) || [])[1];
  assert.ok(forest && forest.endsWith("Z"), "the forest ring still closes");
  assert.ok((forest.match(/L/g) || []).length < 20, "the thousand points far off the card are not drawn");
});

test("an island in a lake is left dry on a walk card's map, as on the main map", () => {
  const walk = { id: "d", title: "D", town: "loughton", stops: [{ name: "A", lon: 0.05, lat: 51.65 }, { name: "B", lon: 0.06, lat: 51.66 }], route: [[0.05, 51.65], [0.06, 51.66]], km: 1 };
  const square = (x, y, size) => [[x, y], [x + size, y], [x + size, y + size], [x, y + size], [x, y]];
  const lake = square(0.05, 51.65, 0.008);
  lake.holes = [square(0.053, 51.653, 0.002)];
  const svg = walksLib.walkMapPreviewSvg(walk, { water: [lake] }, ([lon, lat]) => [lon, lat]);
  const [, rule, d] = svg.match(/<path class="walk-map-water"( fill-rule="evenodd")? d="([^"]*)"/) || [];
  assert.ok(rule, "a ring inside another is cut out of it");
  assert.equal((d.match(/M/g) || []).length, 2, "the outline and its island");
});
