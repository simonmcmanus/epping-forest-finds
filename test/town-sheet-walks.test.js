"use strict";
// The pure rules behind the town sheet and the Walks chip: the progress store, walk ordering and distance origin, the
// ?town= query, the "Part of" resolution, the sheet line and the picker. The browser side is test/e2e/68-town-sheet-walks.spec.js.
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
  assert.ok(fromCentre.every(({ walk }) => walk.town === "loughton"));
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

test("walk cards: summary wording, not started pill, progress ring, and no coins", () => {
  const walk = WALKS.find((candidate) => candidate.id === "loughton-pub-crawl");
  const summary = walksLib.walkSummaryText(walk, distanceMetres, 5000 / 60);
  assert.match(summary, /^5 stops · [\d.]+ km · about \d+ min$/);
  const fresh = walksLib.walkCardMarkup(walk, progress.progressFor(walk.id, 5, fakeStorage()), summary, esc);
  assert.match(fresh, /Not started/);
  assert.match(fresh, /Loughton pub crawl/);
  const storage = fakeStorage();
  progress.markStopReached(walk.id, 0, 5, storage);
  const started = walksLib.walkCardMarkup(walk, progress.progressFor(walk.id, 5, storage), summary, esc);
  assert.match(started, />1\/5</);
  assert.doesNotMatch(started, /coin/i);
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
  assert.match(row, new RegExp(`Stop ${traditionIndex + 1} of ${turpin.stops.length}`));
});

test("/towns/<slug>/walks/ names the town sheet; other paths, malformed slugs and ?town= name none", () => {
  assert.deepEqual(townsLib.townWalksRoute("/towns/loughton/walks/"), { townSlug: "loughton" });
  assert.deepEqual(townsLib.townWalksRoute("/towns/theydon-bois/walks"), { townSlug: "theydon-bois" });
  assert.equal(townsLib.townWalksPathFor("loughton"), "/towns/loughton/walks/");
  assert.deepEqual(townsLib.townWalksRoute("/towns/loughton/"), { townSlug: "loughton" }, "the town hub address opens the same town sheet");
  for (const bad of ["/towns/loughton/pubs/", "/towns//walks/", "/towns/Loughton/walks/", "/towns/../walks/", "/towns/a/b/walks/", `/towns/${"a".repeat(80)}/walks/`, "/nearby?town=loughton", "/nearby", "", null, undefined]) {
    assert.equal(townsLib.townWalksRoute(bad), null, String(bad));
  }
  assert.equal(townsLib.townSlugFromSearch, undefined, "?town= is gone: the town is in the path");
  for (const town of TOWNS) assert.ok(townsLib.townWalksRoute(townsLib.townWalksPathFor(town.slug)), town.slug);
});

test("Part of: a point inside a town resolves to it, a point outside every town to none", () => {
  const loughton = TOWNS.find((town) => town.slug === "loughton");
  const inside = townsLib.townForPoint(TOWNS, loughton.centre.lon, loughton.centre.lat);
  assert.equal(inside.slug, "loughton");
  assert.equal(townsLib.townForPoint(TOWNS, -3.0, 55.0), null);
  const row = townsLib.townPartOfMarkup(inside, "", esc);
  assert.match(row, /href="\/towns\/loughton\/"/);
  assert.match(row, /data-full-nav/);
  assert.match(row, />Part of</);
});

test("the town sheet line is a plain Town page link, and a sourced story adds its tagline and Read the story", () => {
  const plain = townsLib.townSheetLineMarkup({ slug: "loughton", name: "Loughton", story: null }, esc);
  assert.match(plain, /href="\/towns\/loughton\/"[^>]*>Town page</);
  assert.doesNotMatch(plain, /Read the story/);
  const storied = townsLib.townSheetLineMarkup({ slug: "loughton", name: "Loughton", story: { text: "Where it was won. More follows.", sources: [{}] } }, esc);
  assert.match(storied, /Where it was won\./);
  assert.match(storied, /Read the story/);
});

test("the town picker has a named button for every town, approximate borders dashed and real ones solid", () => {
  const markup = townsLib.townPickerMarkup(TOWNS, "loughton", () => "", esc);
  for (const town of TOWNS) {
    assert.match(markup, new RegExp(`class="town-picker-label[^"]*" type="button" data-town-pick="${town.slug}"`), town.slug);
    assert.match(markup, new RegExp(`class="town-picker-chip[^"]*" type="button" data-town-pick="${town.slug}"`), town.slug);
  }
  assert.match(markup, /Tap a town on the map, or pick from the list\./);
  const dashed = (markup.match(/stroke-dasharray/g) || []).length;
  assert.equal(dashed, TOWNS.filter((town) => town.borderQuality !== "osm_polygon").length);
  assert.match(markup, /aria-current="true"/);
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
  const chingford = TOWNS.find((town) => town.borderQuality === "approximate" && town.parish);
  assert.ok(chingford, "an approximate-boundary parish exists in the data");
  assert.equal(townsLib.townCategoryCountLine(pubs, 3, chingford), "3 pubs in the area");
  const loughton = TOWNS.find((town) => town.slug === "loughton");
  assert.equal(townsLib.townCategoryCountLine(pubs, 1, loughton), "1 pub in the parish");
});

test("one category order everywhere, one 'Town page' caption, and the picker explains dashed outlines", () => {
  assert.deepEqual(townsLib.TOWN_SUBFILTER_CHIP_KEYS, ["pubs", "cafes", "restaurants", "shops"]);
  assert.deepEqual(townsLib.TOWN_CATEGORY_DEFS.map((def) => def.label), ["Pubs", "Cafés", "Restaurants", "Shops", "History and plaques"]);
  const plain = { slug: "x", name: "X" };
  assert.match(townsLib.townCrumbMarkup(plain, "", esc), /town-crumb-note">Town page<\/span>/);
  assert.match(townsLib.townCrumbMarkup({ ...plain, story: { text: "A story." } }, "", esc), /town-crumb-note">Town page and story<\/span>/);
  const markup = townsLib.townPickerMarkup(TOWNS, null, () => "", esc);
  assert.match(markup, /Dashed outline = approximate boundary/);
  assert.doesNotMatch(townsLib.townPickerMarkup(TOWNS.filter((t) => t.borderQuality === "osm_polygon"), null, () => "", esc), /Dashed outline/);
});
