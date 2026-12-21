"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const data = require("../data/walk-checkpoints.json");
const {
  WALK_CHECKPOINTS_KEY,
  checkpointDistanceMetres,
  checkpointsFor,
  checkpointId,
  checkpointsToTick,
  tickWalkCheckpoints,
  readWalkCheckpoints,
  writeWalkCheckpoints,
  resetWalkCheckpoints,
} = require("../js/walk-checkpoints.js");

function memoryStorage() {
  const map = new Map();
  return { getItem: (k) => (map.has(k) ? map.get(k) : null), setItem: (k, v) => map.set(k, String(v)) };
}

test("data file: every checkpoint is on a known trail with a valid position and order", () => {
  assert.ok(data.checkpoints.length > 0);
  const walks = new Set(data.checkpoints.map((cp) => cp.walk));
  for (const walk of walks) {
    const orders = checkpointsFor(walk, data).map((cp) => cp.order);
    assert.deepEqual(orders, orders.map((_, i) => i + 1), `${walk} orders run 1..n`);
  }
  for (const cp of data.checkpoints) {
    assert.ok(Number.isFinite(cp.lat) && Number.isFinite(cp.lon));
    assert.ok(cp.lon > -0.5 && cp.lon < 0.5 && cp.lat > 51.5 && cp.lat < 51.8, `${checkpointId(cp)} is in the forest area`);
  }
});

test("distance: about 111 km per degree of latitude, zero for the same point", () => {
  assert.equal(checkpointDistanceMetres({ lat: 51.6, lon: 0.1 }, { lat: 51.6, lon: 0.1 }), 0);
  const d = checkpointDistanceMetres({ lat: 51.6, lon: 0.1 }, { lat: 51.61, lon: 0.1 });
  assert.ok(Math.abs(d - 1112) < 5, `got ${d}`);
});

test("ticking: a checkpoint ticks within 10 m and not beyond", () => {
  const cps = [{ walk: "w", order: 1, lat: 51.6, lon: 0.1 }];
  const near = { lat: 51.6 + 9 / 111320, lon: 0.1 };
  const far = { lat: 51.6 + 12 / 111320, lon: 0.1 };
  assert.equal(checkpointsToTick(near, cps).length, 1);
  assert.equal(checkpointsToTick(far, cps).length, 0);
});

test("ticking: a reached checkpoint is not ticked again", () => {
  const cps = [{ walk: "w", order: 1, lat: 51.6, lon: 0.1 }];
  assert.equal(checkpointsToTick({ lat: 51.6, lon: 0.1 }, cps, ["w#1"]).length, 0);
});

test("tickWalkCheckpoints: stores ticks per walk and survives a second call", () => {
  const all = { checkpoints: [{ walk: "w", order: 1, lat: 51.6, lon: 0.1 }, { walk: "w", order: 2, lat: 51.61, lon: 0.1 }] };
  const storage = memoryStorage();
  assert.deepEqual(tickWalkCheckpoints("w", { lat: 51.6, lon: 0.1 }, all, storage), ["w#1"]);
  assert.deepEqual(tickWalkCheckpoints("w", { lat: 51.6, lon: 0.1 }, all, storage), []);
  assert.deepEqual(JSON.parse(storage.getItem(WALK_CHECKPOINTS_KEY)), { w: ["w#1"] });
  assert.deepEqual(tickWalkCheckpoints("w", { lat: 51.61, lon: 0.1 }, all, storage), ["w#2"]);
});

test("a bad position or an unreadable store ticks nothing and does not throw", () => {
  const all = { checkpoints: [{ walk: "w", order: 1, lat: 51.6, lon: 0.1 }] };
  assert.deepEqual(tickWalkCheckpoints("w", { lat: NaN, lon: 0.1 }, all, memoryStorage()), []);
  const broken = { getItem: () => "not json", setItem: () => { throw new Error("quota"); } };
  assert.deepEqual(tickWalkCheckpoints("w", { lat: 51.6, lon: 0.1 }, all, broken), ["w#1"]);
});

test("walk page: a trail walk's detail lists each of its checkpoints", () => {
  const { walkDetailMarkup, walkCheckpointsMarkup } = require("../js/walks.js");
  const walk = require("../data/walks-trails.json").walks.find((w) => w.id === "golden-hill-trail");
  const list = checkpointsFor(walk.id, data);
  assert.ok(list.length >= 2, "Golden Hill has checkpoints in the data");
  const escape = (value) => String(value);
  const checkpointsHtml = walkCheckpointsMarkup(walk, list, [], escape);
  const { walkPlacesMarkup } = require("../js/walks.js");
  const { townRowMarkup } = require("../js/towns.js");
  const partOfHtml = walkPlacesMarkup([{ slug: "chingford", name: "Chingford", tagline: "Royal lodge", iconHtml: "<img>", href: "/places/chingford/" }, { slug: "nowhere", name: "Nowhere", iconHtml: "", href: "/places/nowhere/" }], escape, { heading: true, tile: (town) => townRowMarkup(town, escape) });
  const html = walkDetailMarkup({ walk, progress: { status: "not-started", reached: [], count: 0, total: walk.stops.length }, summary: "", stats: [], checkpointsHtml, partOfHtml }, escape);
  assert.ok(html.indexOf('id="walk-checkpoints-heading"') < html.indexOf('class="walk-places"'), "Places come under the checkpoints");
  assert.match(html, /<a class="nearest-item nearby-link town-row town-neighbour" href="\/places\/chingford\/"[^>]*>\s*<span class="nearest-icon" aria-hidden="true"><img><\/span>[\s\S]*Chingford[\s\S]*Royal lodge/, "the page lists the standard place tile with its crest and tagline");
  assert.match(html, /<a class="nearest-item nearby-link town-row town-neighbour" href="\/places\/nowhere\/"[^>]*>\s*<div class="nearest-content">/, "a town with no crest is still a tile");
  assert.equal((html.match(/<ul class="nearest-list related-cards">/g) || []).length >= 1 && !html.includes("walk-places-row"), true, "tiles, not the shield row");
  assert.ok(html.indexOf('class="walk-places"') > html.lastIndexOf("data-walk-checkpoint="), "Places are at the bottom");
  assert.ok(html.endsWith(partOfHtml + "</article>"), "the row ends the page");
  assert.match(html, /<h3 class="detail-section-heading"[^>]*>Checkpoints<\/h3>/, "same small heading as Nearest and Related");
  assert.match(html, /<section class="walk-places" aria-labelledby="walk-places-heading"><h3 class="detail-section-heading" id="walk-places-heading">Places<\/h3>/, "heading shown: section named by it, heading not hidden");
  const panelRow = walkPlacesMarkup([{ name: "Chingford", iconHtml: "<img>", href: "/places/chingford/" }, { name: "Nowhere", iconHtml: "", href: "/places/nowhere/" }], escape);
  assert.match(panelRow, /<section class="walk-places" aria-label="Places this walk goes through">/, "no heading: named by aria-label");
  assert.match(panelRow, /<a class="walk-place-item" href="\/places\/chingford\/" aria-label="Chingford town page"><span class="walk-place-shield" aria-hidden="true"><img><\/span><span class="walk-place-name">Chingford<\/span>/, "panel row: a town with a shield is a link named for the town page");
  assert.match(panelRow, /<a class="walk-place-item" href="\/places\/nowhere\/" aria-label="Nowhere town page"><span class="walk-place-name">Nowhere<\/span>/, "panel row: no shield is a name-only link");
  assert.equal((panelRow.match(/<ul class="walk-places-row">/g) || []).length, 1, "one row");
  const withHeading = html;
  assert.ok(!withHeading.includes("aria-label=\"Places this walk") && !withHeading.includes("aria-hidden=\"true\">Places"));
  assert.equal((html.match(/data-walk-checkpoint=/g) || []).length, list.length);
  assert.ok(html.includes("Golding’s Hill Pond"), "the pond start is listed first");
});

// Names a walker sees for the checkpoints of a walk: the row text in the list.
function listedNames(walkId, type) {
  const { walkCheckpointsMarkup } = require("../js/walks.js");
  const list = checkpointsFor(walkId, data).filter((cp) => !type || cp.feature.type === type);
  const html = walkCheckpointsMarkup({ id: walkId }, list, [], (v) => String(v));
  return [...html.matchAll(/<span class="walk-stop-name[^"]*">([^<]*)<\/span>/g)].map((m) => m[1]);
}

test("checkpoint names: no checkpoint reads as just a bend in the road or route", () => {
  for (const walk of new Set(data.checkpoints.map((cp) => cp.walk))) {
    for (const name of listedNames(walk)) assert.ok(!/^bend in the (road|route)$/i.test(name), `${walk}: ${name}`);
  }
});

test("checkpoint names: bends are unique within a walk and short enough for a phone row", () => {
  for (const walk of new Set(data.checkpoints.map((cp) => cp.walk))) {
    const names = listedNames(walk, "corner");
    assert.equal(new Set(names).size, names.length, `${walk} repeats a name`);
    for (const name of names) assert.ok(name.length <= 45, `${walk}: "${name}" is too long`);
  }
});

test("checkpoint names: no name gives a direction to walk", () => {
  for (const walk of new Set(data.checkpoints.map((cp) => cp.walk))) {
    for (const name of listedNames(walk, "corner")) assert.ok(!/\b(left|right|turn|turning|bend)\b|\bafter \d/i.test(name), `${walk}: ${name}`);
  }
});

test("checkpoint names: London Loop section 20 names things to find, or a plain checkpoint number", () => {
  const names = listedNames("london-loop-section-20");
  assert.equal(names.length, 8);
  assert.equal(names[0], "Vicarage Lane");
  assert.equal(names[3], "Romford Road");
  assert.equal(names[1], "Checkpoint 2");
});

test("checkpoint names: a corner with a nearby landmark is named for it, never invented", () => {
  const names = listedNames("essex-way-epping-start");
  assert.ok(names.includes("Near Epping Underground Railway Station"));
});

test("checkpoint names: the generator reproduces the stored names (stable across regenerations)", () => {
  const { spawnSync } = require("node:child_process");
  const r = spawnSync(process.execPath, [require("path").join(__dirname, "..", "scripts", "name-walk-checkpoints.js"), "--check"], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
});

test("checkpoint names: a corner without a stored name still gets a plain numbered name", () => {
  const { walkCheckpointsMarkup } = require("../js/walks.js");
  const html = walkCheckpointsMarkup({ id: "w" }, [{ walk: "w", order: 1, alongM: 1240, feature: { type: "corner" } }], [], String);
  assert.ok(html.includes("Checkpoint 1<"));
});

const ORIGINAL_COUNTS = {
  "warlies-park-trail": 3, "chestnut-trail": 4, "gifford-wood-trail": 2, "holly-trail": 3, "hornbeam-trail": 2, "lime-trail": 2,
  "oak-trail": 6, "rowan-trail": 3, "willow-trail": 3, "epping-forest-big-walk": 14, "london-loop-section-19": 4,
  "london-loop-section-20": 8, "essex-way-epping-start": 7, "golden-hill-trail": 3,
};

test("checkpoints: no walk loses a checkpoint, and they run in walking order", () => {
  for (const [walk, count] of Object.entries(ORIGINAL_COUNTS)) {
    const list = checkpointsFor(walk, data);
    assert.ok(list.length >= count, `${walk} has ${list.length}, had ${count}`);
    const along = list.map((cp) => cp.alongM);
    assert.deepEqual(along, [...along].sort((a, b) => a - b), `${walk} is in walking order`);
  }
});

test("checkpoints: a tree checkpoint is a real register tree named for it, close to the route, and only one with points earns", () => {
  const { checkpointCoinsEarned } = require("../js/walks.js");
  const earns = (cp) => checkpointCoinsEarned([cp], [checkpointId(cp)], cp.walk) > 0;
  let trees = 0;
  for (const cp of data.checkpoints) {
    const f = cp.feature;
    if (f.type === "veteran-tree") {
      trees++;
      assert.ok(f.recordNumber && f.name && f.name !== "Veteran tree", `${checkpointId(cp)} is named by its tree`);
      assert.ok(f.treeOffsetM <= 40, `${checkpointId(cp)} tree is ${f.treeOffsetM} m from the route`);
      assert.equal(earns(cp), cp.feature.points > 0, `${checkpointId(cp)} earns exactly when it carries points`);
    } else {
      assert.ok(!earns(cp), `${checkpointId(cp)} earns no coin`);
    }
  }
  assert.ok(trees >= 29, "no tree checkpoint was lost");
});

test("checkpoints: the Big Walk lists more tree checkpoints than the 12 it had", () => {
  const trees = checkpointsFor("epping-forest-big-walk", data).filter((cp) => cp.feature.type === "veteran-tree");
  assert.ok(trees.length >= 16, `the Big Walk lists ${trees.length} trees`);
});

test("checkpoint panel: a bend has no fact box and no filler text", () => {
  const { walkCheckpointPanelMarkup } = require("../js/walks.js");
  const walk = require("../data/walks-trails.json").walks.find((w) => w.id === "london-loop-section-20");
  const list = checkpointsFor(walk.id, data);
  const html = walkCheckpointPanelMarkup(walk, list[0], false, (v) => String(v), "", { checkpoints: list, reachedIds: [] });
  assert.doesNotMatch(html, /route turns here|Follow the line|Did you know|walk-fact/);
});

test("checkpoint panel: a tree shows its recorded girth as the only fact", () => {
  const { walkCheckpointPanelMarkup } = require("../js/walks.js");
  const walk = require("../data/walks-trails.json").walks.find((w) => w.id === "golden-hill-trail");
  const list = checkpointsFor(walk.id, data);
  const tree = list.find((cp) => cp.feature.type === "veteran-tree" && cp.feature.girthMetres > 0);
  const html = walkCheckpointPanelMarkup(walk, tree, false, (v) => String(v), "", { checkpoints: list, reachedIds: [] });
  assert.match(html, /Did you know/);
  assert.match(html, new RegExp(`girth of ${tree.feature.girthMetres} m`));
});

test("checkpoint panel: one progress bar per checkpoint, the open one marked, each reachable by name", () => {
  const { walkCheckpointPanelMarkup } = require("../js/walks.js");
  const walk = require("../data/walks-trails.json").walks.find((w) => w.id === "london-loop-section-20");
  const list = checkpointsFor(walk.id, data);
  const html = walkCheckpointPanelMarkup(walk, list[2], false, (v) => String(v), "", { checkpoints: list, reachedIds: [`${walk.id}#1`] });
  assert.equal((html.match(/class="walk-segment[ "]/g) || []).length, list.length);
  assert.equal((html.match(/aria-current="step"/g) || []).length, 1);
  assert.match(html, new RegExp(`Checkpoint 1 of ${list.length}: [^"]+, reached`));
});

test("walk page: stops sit under a 'Stops along the way' heading with no town badge on their rows, with Nearby underneath", () => {
  const { walkDetailMarkup, walkCheckpointsMarkup } = require("../js/walks.js");
  const walk = require("../data/walks.json").walks.find((w) => w.id === "save-the-forest");
  const escape = (value) => String(value);
  const progress = { status: "not-started", reached: [], count: 0, total: walk.stops.length };
  const html = walkDetailMarkup({ walk, progress, summary: "", stats: [], nearbyHtml: '<h3 class="detail-section-heading">Nearest</h3>' }, escape);
  assert.match(html, /<h3 class="detail-section-heading"[^>]*>Stops along the way<\/h3>/);
  assert.ok(!/aria-label="Stops along the way"/.test(html), "the section is named by its visible heading");
  assert.equal((html.match(/class="walk-stop-town"/g) || []).length, 0, "the stops list rows carry no town badge");
  assert.ok(!/data-walk-share|detail-top-row walk-detail-top/.test(html), "the walk page has no Share / Open in Maps bar");
  const placesHtml = require("../js/walks.js").walkPlacesMarkup([{ name: "Loughton", iconHtml: "<img>", href: "/places/loughton/" }], escape);
  const stepPanel = require("../js/walks.js").walkStopPanelMarkup({ walk, progress, stopIndex: 0, placesHtml }, escape);
  assert.doesNotMatch(stepPanel, /walk-stop-town/, "no shield in the stop's header");
  assert.ok(stepPanel.endsWith(placesHtml + "</div></article>"), "the places row is the last thing in the stop panel");
  assert.ok(html.indexOf("Stops along the way") < html.indexOf(">Nearest<"), "Nearby comes after the stops");
  assert.ok(!/Checkpoints/.test(html));

  const trail = require("../data/walks-trails.json").walks.find((w) => w.id === "golden-hill-trail");
  const list = checkpointsFor(trail.id, data);
  const cpHtml = walkCheckpointsMarkup(trail, list, [], escape, "");
  assert.match(cpHtml, /<h3 class="detail-section-heading"[^>]*>Checkpoints<\/h3>/);
  assert.equal((cpHtml.match(/class="walk-stop-town"/g) || []).length, 0, "checkpoint rows carry no town badge");
});

test("Start again forgets that walk's ticked checkpoints and leaves other walks alone", () => {
  const storage = memoryStorage();
  writeWalkCheckpoints({ a: ["a#1", "a#2"], b: ["b#1"] }, storage);
  assert.equal(resetWalkCheckpoints("a", storage), true);
  assert.deepEqual(readWalkCheckpoints(storage), { b: ["b#1"] });
  assert.equal(resetWalkCheckpoints("a", storage), false, "nothing to forget the second time");
});

test("blocked browser storage reads as nothing ticked instead of throwing", () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { configurable: true, get() { throw new Error("SecurityError: storage is blocked"); } });
  try {
    assert.deepEqual(readWalkCheckpoints(), {});
    assert.equal(writeWalkCheckpoints({ a: ["a#1"] }), false);
  } finally {
    if (descriptor) Object.defineProperty(globalThis, "localStorage", descriptor); else delete globalThis.localStorage;
  }
});

test("walk page Places: a place with no page is a plain tile with its name and no link", () => {
  const { walkPlacesMarkup } = require("../js/walks.js");
  const html = walkPlacesMarkup([{ name: "Nowhere", iconHtml: "", href: "" }], (v) => String(v));
  assert.doesNotMatch(html, /<a[\s>]/, "no link is rendered");
  assert.doesNotMatch(html, /href=/);
  assert.match(html, /<span class="walk-place-name">Nowhere<\/span>/, "the name is shown");
  assert.match(html, /class="walk-place-item walk-place-static/, "it opts out of the link styles");
});

test("checkpoint panel: no header shield, the places row is the last thing in the panel", () => {
  const { walkCheckpointPanelMarkup, walkPlacesMarkup } = require("../js/walks.js");
  const walk = require("../data/walks-trails.json").walks.find((w) => w.id === "golden-hill-trail");
  const list = checkpointsFor(walk.id, data);
  const placesHtml = walkPlacesMarkup([{ name: "Loughton", iconHtml: "<img>", href: "/places/loughton/" }], (v) => String(v));
  const html = walkCheckpointPanelMarkup(walk, list[0], false, (v) => String(v), "", { checkpoints: list, reachedIds: [], placesHtml });
  assert.doesNotMatch(html, /walk-stop-town/, "no shield in the header");
  assert.ok(html.endsWith(placesHtml + "</div></article>"), "the row is pinned at the bottom of the panel body");
  assert.match(html, /<a class="walk-place-item" href="\/places\/loughton\/" aria-label="Loughton town page">/);
});

test("tree checkpoint row: shows its tag, info and points, and a reached tree earns those points", () => {
  const { walkCheckpointsMarkup, checkpointCoinsEarned, walkCheckpointCoinTotal } = require("../js/walks.js");
  const walk = { id: "oak-trail" };
  const tree = { walk: walk.id, order: 2, feature: { type: "veteran-tree", name: "Oak", recordNumber: 21515, tag: "T-21515", info: "Oak (Quercus robur), girth 5.1 m.", points: 10 } };
  const corner = { walk: walk.id, order: 1, feature: { type: "corner" } };
  const plainTree = { walk: walk.id, order: 3, feature: { type: "veteran-tree", name: "Beech", recordNumber: 5 } };
  const list = [corner, tree, plainTree];
  const text = (html) => html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");
  assert.equal(walkCheckpointCoinTotal(list), 10, "only the tree with points counts, at its own points");
  assert.equal(checkpointCoinsEarned(list, []), 0);
  assert.equal(checkpointCoinsEarned(list, ["oak-trail#1", "oak-trail#2", "oak-trail#3"], walk.id), 10);
  const before = text(walkCheckpointsMarkup(walk, list, [], String));
  assert.match(before, /T-21515/);
  assert.match(before, /Oak \(Quercus robur\), girth 5\.1 m\./);
  assert.match(before, /10/, "the points on offer are shown");
  assert.doesNotMatch(before, /earned/);
  const after = text(walkCheckpointsMarkup(walk, list, ["oak-trail#2"], String));
  assert.match(after, /T-21515/);
  assert.match(after, /10 coins earned/);
  assert.doesNotMatch(after, /T-5\b/);
});

test("walk page: a walk with no tree checkpoints says it has no points to earn", () => {
  const { walkDetailMarkup } = require("../js/walks.js");
  const walk = { id: "w", name: "W", stops: [{ name: "A" }] };
  const base = { walk, progress: { status: "not-started", reached: [], count: 0 }, summary: "", startLine: "", coinIconHtml: "", stats: [] };
  const text = (html) => html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");
  assert.match(text(walkDetailMarkup({ ...base, checkpointsLoaded: true, checkpointCoinTotal: 0 }, String)), /This walk has no points to earn\./);
  assert.doesNotMatch(text(walkDetailMarkup({ ...base, checkpointsLoaded: false, checkpointCoinTotal: 0 }, String)), /no points to earn/, "not said while checkpoints are still loading");
  assert.doesNotMatch(text(walkDetailMarkup({ ...base, checkpointsLoaded: true, checkpointCoinTotal: 20 }, String)), /no points to earn/);
});

test("a walker who reached a tree under the old rule keeps that coin, and a newly reached tree pays its points", () => {
  const walkModule = require("../js/walks.js");
  const walkCheckpoints = require("../js/walk-checkpoints.js");
  const storage = memoryStorage();
  const tree = (order, lat) => ({ walk: "oak-trail", order, lat, lon: 0, feature: { type: "veteran-tree", name: "Oak " + order, recordNumber: 100 + order, tag: "T-" + (100 + order), info: "An oak.", points: 10 } });
  const all = { checkpoints: [tree(1, 51.6), tree(2, 51.7)] };
  const list = checkpointsFor("oak-trail", all);
  // Stored before the change: tree 1 reached, paid 1 coin then.
  writeWalkCheckpoints({ "oak-trail": ["oak-trail#1"] }, storage);
  const earned = () => {
    const legacy = walkCheckpoints.readLegacyCheckpoints(storage)["oak-trail"] || [];
    return walkModule.checkpointCoinsEarned(list, readWalkCheckpoints(storage)["oak-trail"] || [], "oak-trail", legacy);
  };
  assert.equal(earned(), 1, "the earlier reach keeps its old value");
  assert.deepEqual(tickWalkCheckpoints("oak-trail", { lat: 51.7, lon: 0 }, all, storage), ["oak-trail#2"]);
  assert.equal(earned(), 11, "the new reach pays 10 on top");
  const text = (html) => html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");
  const rows = text(walkModule.walkCheckpointsMarkup({ id: "oak-trail" }, list, ["oak-trail#1", "oak-trail#2"], String, "", { legacyIds: ["oak-trail#1"] }));
  assert.match(rows, /1 coin earned/);
  assert.match(rows, /10 coins earned/);
  // Start again forgets the old value: reaching that tree afresh pays 10.
  resetWalkCheckpoints("oak-trail", storage);
  tickWalkCheckpoints("oak-trail", { lat: 51.6, lon: 0 }, all, storage);
  assert.equal(earned(), 10);
});

test("a walker's coins earned never exceed the walk total when a legacy-reached tree has lost its points", () => {
  const walkModule = require("../js/walks.js");
  const text = (html) => html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");
  const tree = (order, points) => ({ walk: "oak-trail", order, feature: { type: "veteran-tree", name: "Oak", recordNumber: 100 + order, ...(points ? { points } : {}) } });
  const list = [tree(1), tree(2, 10)];
  const legacyIds = ["oak-trail#1"];
  const total = walkModule.walkCheckpointCoinTotal(list, "oak-trail", legacyIds);
  const earned = walkModule.checkpointCoinsEarned(list, ["oak-trail#1", "oak-trail#2"], "oak-trail", legacyIds);
  assert.equal(earned, 11);
  assert.ok(earned <= total, "earned " + earned + " <= total " + total);
  assert.equal(walkModule.walkCheckpointCoinTotal(list, "oak-trail", []), 10, "without a legacy reach the pointless tree adds nothing");
  const walk = { id: "oak-trail", name: "W", stops: [{ name: "A" }] };
  const only = [tree(1)];
  const html = walkModule.walkDetailMarkup({ walk, progress: { status: "not-started", reached: [], count: 0 }, summary: "", startLine: "", coinIconHtml: "", stats: [], checkpointsLoaded: true, checkpointCoinTotal: walkModule.walkCheckpointCoinTotal(only, "oak-trail", legacyIds), checkpointCoinsEarned: 1 }, String);
  assert.doesNotMatch(text(html), /no points to earn/);
  assert.match(text(html), /1 coin earned/);
});

test("a first read before any new tick freezes the old reaches, so a later reach is not legacy", () => {
  const storage = memoryStorage();
  const all = { checkpoints: [{ walk: "w", order: 1, lat: 51.6, lon: 0 }, { walk: "w", order: 2, lat: 51.7, lon: 0 }] };
  writeWalkCheckpoints({ w: ["w#1"] }, storage);
  assert.deepEqual(require("../js/walk-checkpoints.js").readLegacyCheckpoints(storage), { w: ["w#1"] });
  tickWalkCheckpoints("w", { lat: 51.7, lon: 0 }, all, storage);
  assert.deepEqual(require("../js/walk-checkpoints.js").readLegacyCheckpoints(storage), { w: ["w#1"] }, "w#2 is a new reach");
});

test("Start again on a walk with nothing stored writes no legacy ledger", () => {
  const storage = memoryStorage();
  assert.equal(resetWalkCheckpoints("w", storage), false);
  assert.equal(storage.getItem("ff-walk-checkpoints-legacy-v1"), null);
});
