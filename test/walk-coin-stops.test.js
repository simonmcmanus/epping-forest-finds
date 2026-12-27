"use strict";

// Coin stops: every walk with a route that has a tagged register tree right beside it offers a tree checkpoint (one coin each),
// each one added for coins is no detour, and the trees are spread along the walk (no long stretch without a stop or a tree).
// See scripts/name-walk-checkpoints.js.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const data = require("../data/walk-checkpoints.json");
const { checkpointsFor } = require("../js/walk-checkpoints.js");
const { walkJourneyItems, walkDetailMarkup, walkStopPanelMarkup, walkCheckpointCoinTotal, walkCoinCheckpoints, checkpointEarnedIds, checkpointCoinsEarned } = require("../js/walks.js");

const COIN_TREE_M = 15;
const COIN_TREE_WIDE_M = 25;
const COIN_SPACING_M = 250;
const END_MARGIN_M = 150;
const GAP_TARGET_M = 1200;
const M = 111320;

const curated = require("../data/walks.json").walks;
const trails = require("../data/walks-trails.json").walks;
const routed = [...curated, ...trails].filter((w) => Array.isArray(w.route) && w.route.length > 1);

const register = new Map();
for (const file of fs.readdirSync(path.join(__dirname, "..", "data", "trees"))) {
  if (/^chunk-.*\.json$/.test(file)) for (const t of require(`../data/trees/${file}`).trees) register.set(String(t.recordNumber), t);
}
const hasRealTag = (t) => {
  const text = String(t && t.tagNumber != null ? t.tagNumber : "").trim();
  return Boolean(text) && Number(text) !== 0 && !/^no\s*tag/i.test(text);
};

function distToRouteM(route, lon, lat) {
  const x = (p) => [(p[0] - lon) * M * Math.cos((lat * Math.PI) / 180), (p[1] - lat) * M];
  let best = Infinity;
  for (let i = 1; i < route.length; i++) {
    const [ax, ay] = x(route[i - 1]);
    const [bx, by] = x(route[i]);
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    const t = len2 ? Math.max(0, Math.min(1, (-ax * dx - ay * dy) / len2)) : 0;
    best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
  }
  return best;
}

// The coin trees a walk offers: its tree checkpoints and, on a walk whose stops are trees, those stops.
const walkWithId = (id) => [...curated, ...trails].find((w) => w.id === id);
const treeStops = (id) => walkCoinCheckpoints(walkWithId(id), checkpointsFor(id, data)).filter((cp) => cp.feature.type === "veteran-tree");
const coinTrees = [...register.values()].filter((t) => hasRealTag(t) && t.location && t.location.wgs84 && !/dead|lost|fallen|felled/i.test(t.status || "") && !/almost dead/i.test(t.comments || ""));
const hasTreeBeside = (walk) => coinTrees.some((t) => distToRouteM(walk.route, t.location.wgs84.longitude, t.location.wgs84.latitude) <= COIN_TREE_M);

test("coin stops: every walk with a tagged tree within 15 m of its route offers a tree checkpoint", () => {
  let checked = 0;
  for (const walk of routed) {
    if (!hasTreeBeside(walk)) continue;
    checked++;
    assert.ok(treeStops(walk.id).length >= 1, `${walk.id} has a tagged tree beside its route but no coin stop`);
  }
  assert.ok(checked >= 16, `${checked} walks have a coin stop to check`);
});

test("coin stops: the curated walks now offer coins (the 'save-the-forest' walk has two)", () => {
  assert.equal(treeStops("save-the-forest").length, 2);
  for (const id of ["royal-hunting-forest", "haunted-forest", "boudica-and-the-hillforts", "forest-at-war", "chingford-pub-crawl"]) {
    assert.ok(treeStops(id).length >= 1, `${id} earns a coin`);
  }
});

test("coin stops: a walk with no tagged tree beside its route offers no coin", () => {
  const walk = curated.find((w) => w.id === "lodge-and-connaught-water");
  assert.equal(hasTreeBeside(walk), false);
  assert.equal(treeStops(walk.id).length, 0);
});

test("coin stops: a coin stop added for coins is a tagged tree within 25 m of the route (15 m for most), no duplicates, in walking order", () => {
  const added = data.checkpoints.filter((cp) => cp.coinStop);
  const treeStopCount = curated.flatMap((walk) => walk.stops).filter((stop) => stop.tree).length;
  assert.ok(added.length + treeStopCount >= 20, `${added.length} coin stops added, ${treeStopCount} tree stops`);
  const seen = new Set();
  for (const cp of added) {
    const walk = routed.find((w) => w.id === cp.walk);
    assert.ok(walk, `${cp.walk} has a route`);
    assert.equal(cp.feature.type, "veteran-tree");
    assert.ok(cp.feature.treeOffsetM <= COIN_TREE_WIDE_M, `${cp.walk}#${cp.order} tree is ${cp.feature.treeOffsetM} m from the route`);
    const tree = register.get(String(cp.feature.recordNumber));
    assert.ok(tree && hasRealTag(tree), `${cp.walk}#${cp.order} has a real tag`);
    assert.ok(distToRouteM(walk.route, tree.location.wgs84.longitude, tree.location.wgs84.latitude) <= COIN_TREE_WIDE_M + 0.5, "true distance to the route line");
    const key = `${cp.walk}|${cp.feature.recordNumber}`;
    assert.ok(!seen.has(key), `${key} is listed once`);
    seen.add(key);
  }
  for (const walk of routed) {
    const along = checkpointsFor(walk.id, data).map((cp) => cp.alongM);
    assert.deepEqual(along, [...along].sort((a, b) => a - b), `${walk.id} is in walking order`);
  }
  // Most coin stops stand within 15 m of the route; the 25 m reach is only for a gap whose middle has no nearer tree.
  const wide = added.filter((cp) => cp.feature.treeOffsetM > COIN_TREE_M);
  assert.ok(wide.length <= added.length * 0.1, `${wide.length} of ${added.length} coin stops are 16-25 m from the route`);
  // No curated walk is a legacy one: every tree it has was placed by the coin-stop rule.
  for (const walk of curated) for (const cp of checkpointsFor(walk.id, data)) assert.ok(cp.feature.treeOffsetM <= COIN_TREE_WIDE_M, `${walk.id} tree is beside the route`);
});

function routeTotalM(route) {
  let total = 0;
  for (let i = 1; i < route.length; i++) {
    const dx = (route[i][0] - route[i - 1][0]) * M * Math.cos((route[i][1] * Math.PI) / 180);
    total += Math.hypot(dx, (route[i][1] - route[i - 1][1]) * M);
  }
  return total;
}

// The gaps along a curated walk between its start, its stops and trees (the one merged list) and its end, in metres.
function journeyGaps(walk) {
  const along = walkJourneyItems(walk, checkpointsFor(walk.id, data)).map((item) => item.alongM);
  const points = [0, ...along, routeTotalM(walk.route)].sort((a, b) => a - b);
  return points.slice(1).map((p, i) => p - points[i]);
}

test("coin stops: a coin stop keeps its distance (250 m) from the stops and trees either side of it", () => {
  for (const walk of curated.filter((w) => Array.isArray(w.route) && w.route.length > 1)) {
    const items = walkJourneyItems(walk, checkpointsFor(walk.id, data));
    const trees = items.filter((item) => item.kind === "checkpoint");
    items.forEach((item, i) => {
      if (item.kind !== "checkpoint" || !item.cp.coinStop || trees.length < 2) return;
      for (const other of [items[i - 1], items[i + 1]].filter(Boolean)) {
        assert.ok(Math.abs(other.alongM - item.alongM) >= COIN_SPACING_M - 2, `${walk.id}: the coin stop at ${Math.round(item.alongM)} m is ${Math.round(Math.abs(other.alongM - item.alongM))} m from its neighbour`);
      }
    });
  }
});

test("coin stops: the Haunted Forest has no long stretch without a stop or a tree (largest gap 1712 m before, now under 1100 m)", () => {
  const walk = curated.find((w) => w.id === "haunted-forest");
  const gaps = journeyGaps(walk);
  // 1100 m: the 1200 m (15 minute) target with margin, and well under the 1712 m gap the walk had before coin stops were spread out.
  assert.ok(Math.max(...gaps) < 1100, `largest gap ${Math.round(Math.max(...gaps))} m`);
});

test("coin stops: no curated walk keeps a gap over 1200 m except where no tagged tree stands in it", () => {
  // Save the Forest's first leg (1384 m, Lopping Hall to the churchyard) has no tagged tree within 25 m of the route that is also
  // 250 m from both ends of the gap.
  const known = { "save-the-forest": 1400 };
  for (const walk of curated.filter((w) => Array.isArray(w.route) && w.route.length > 1 && treeStops(w.id).length)) {
    const largest = Math.max(...journeyGaps(walk));
    assert.ok(largest <= (known[walk.id] || GAP_TARGET_M), `${walk.id} has a ${Math.round(largest)} m gap`);
  }
});

test("coin stops: no coin stop is within 150 m of either end of its walk's route", () => {
  for (const cp of data.checkpoints.filter((c) => c.coinStop)) {
    const walk = routed.find((w) => w.id === cp.walk);
    let total = 0;
    for (let i = 1; i < walk.route.length; i++) {
      const dx = (walk.route[i][0] - walk.route[i - 1][0]) * M * Math.cos((walk.route[i][1] * Math.PI) / 180);
      total += Math.hypot(dx, (walk.route[i][1] - walk.route[i - 1][1]) * M);
    }
    assert.ok(cp.alongM >= END_MARGIN_M - 1 && cp.alongM <= total - END_MARGIN_M + 1, `${cp.walk}#${cp.order} is ${cp.alongM} m along a ${Math.round(total)} m route`);
  }
});

test("coin stops: a curated walk's page is one numbered list of stops and trees, trees carrying the coin chip", () => {
  const walk = curated.find((w) => w.id === "save-the-forest");
  const list = checkpointsFor(walk.id, data);
  const total = walkCheckpointCoinTotal(list);
  assert.equal(total, 2);
  const esc = (s) => String(s);
  const items = walkJourneyItems(walk, list);
  const progress = { status: "not-started", reached: [], count: 0, total: walk.stops.length };
  const page = walkDetailMarkup({ walk, progress, summary: "", stats: [], coinIconHtml: "<i></i>", checkpointCoinTotal: total, journey: { items, reachedIds: [] } }, esc);
  assert.match(page, /walk-coins-badge/, "the page's coin chip");
  assert.ok(!/Checkpoints<\/h3>/.test(page), "no separate Checkpoints heading");
  assert.equal((page.match(/class="walk-stop-num[ \"]/g) || []).length, 5, "five numbered stops");
  assert.deepEqual([...page.matchAll(/<span class="walk-stop-number" aria-hidden="true">(\d+)</g)].map((m) => Number(m[1])), [1, 2, 3, 4, 5]);
  assert.equal((page.match(/walk-checkpoint-reward/g) || []).length, 2, "a coin chip on each tree");
});

// --- The veteran tree walk: its stops are the trees -------------------------------------------------------------------------
const TREE_WALK = curated.find((w) => w.id === "pollard-trees-trail");
const esc = (s) => String(s);
const chips = (html) => (html.match(/walk-checkpoint-reward/g) || []).length;

test("veteran tree walk: the page lists each tree once, by tag number, and offers one coin for each", () => {
  const trees = TREE_WALK.stops.filter((stop) => stop.tree);
  const list = walkCoinCheckpoints(TREE_WALK, checkpointsFor(TREE_WALK.id, data));
  assert.equal(walkCheckpointCoinTotal(list), trees.length, "one coin per tree, none for the car park or finishing");
  assert.ok(trees.length >= 7 && trees.length <= 9);
  for (const tag of ["4951", "20863", "4694"]) assert.ok(trees.some((stop) => stop.name.endsWith(`tag ${tag}`)), `tree ${tag}`);
  const journey = walkJourneyItems(TREE_WALK, checkpointsFor(TREE_WALK.id, data));
  assert.equal(journey.length, TREE_WALK.stops.length, "no tree is listed again as a checkpoint");
  const progress = { status: "not-started", reached: [], count: 0, total: TREE_WALK.stops.length };
  const page = walkDetailMarkup({ walk: TREE_WALK, progress, summary: "", stats: [], coinIconHtml: "<i></i>", checkpointCoinTotal: trees.length }, esc);
  for (const stop of trees) assert.equal(page.split(stop.name).length - 1, 1, `${stop.name} once`);
  assert.equal(chips(page), trees.length, "a coin chip on each tree, none on the car park");
});

test("veteran tree walk: verifying a stop's tree earns its coin; reaching the stop alone does not", () => {
  const list = walkCoinCheckpoints(TREE_WALK, []);
  const [first] = list;
  const local = { [`tree:${first.feature.recordNumber}`]: { status: "VERIFIED" } };
  assert.equal(checkpointCoinsEarned(list, checkpointEarnedIds(list, {}), TREE_WALK.id), 0);
  const earnedIds = checkpointEarnedIds(list, local);
  assert.equal(checkpointCoinsEarned(list, earnedIds, TREE_WALK.id), 1);
  const index = TREE_WALK.stops.findIndex((stop) => stop.tree === first.feature.recordNumber);
  const progress = { status: "started", reached: [index], count: 1, total: TREE_WALK.stops.length };
  const panel = (ids) => walkStopPanelMarkup({ walk: TREE_WALK, progress, stopIndex: index, earnedIds: ids, coinIconHtml: "<i></i>" }, esc);
  assert.match(panel([]), /Coin pending|walk-checkpoint-reward/);
  assert.doesNotMatch(panel([]), /Coin earned/);
  assert.match(panel(earnedIds), /Coin earned/);
});
