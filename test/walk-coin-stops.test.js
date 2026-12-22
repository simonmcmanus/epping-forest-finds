"use strict";

// Coin stops: every walk with a route that has a tagged register tree right beside it offers a tree checkpoint (one coin each),
// and each one added for coins is no detour. See scripts/name-walk-checkpoints.js.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const data = require("../data/walk-checkpoints.json");
const { checkpointsFor } = require("../js/walk-checkpoints.js");
const { walkCheckpointsMarkup, walkCheckpointCoinTotal, walkDetailMarkup } = require("../js/walks.js");

const COIN_TREE_M = 15;
const END_MARGIN_M = 150;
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

const treeStops = (id) => checkpointsFor(id, data).filter((cp) => cp.feature.type === "veteran-tree");

test("coin stops: every walk with a tagged tree within 15 m of its route offers a tree checkpoint", () => {
  const trees = [...register.values()].filter((t) => hasRealTag(t) && t.location && t.location.wgs84 && !/dead|lost|fallen|felled/i.test(t.status || "") && !/almost dead/i.test(t.comments || ""));
  let checked = 0;
  for (const walk of routed) {
    const near = trees.some((t) => distToRouteM(walk.route, t.location.wgs84.longitude, t.location.wgs84.latitude) <= COIN_TREE_M);
    if (!near) continue;
    checked++;
    assert.ok(treeStops(walk.id).length >= 1, `${walk.id} has a tagged tree beside its route but no coin stop`);
  }
  assert.ok(checked >= 17, `${checked} walks have a coin stop to check`);
});

test("coin stops: the curated walks now offer coins (the 'save-the-forest' walk has two)", () => {
  assert.equal(treeStops("save-the-forest").length, 2);
  for (const id of ["royal-hunting-forest", "haunted-forest", "boudica-and-the-hillforts", "forest-at-war", "chingford-pub-crawl", "lodge-and-connaught-water"]) {
    assert.ok(treeStops(id).length >= 1, `${id} earns a coin`);
  }
});

test("coin stops: a coin stop added for coins is a tagged tree within 15 m of the route, no duplicates, in walking order", () => {
  const added = data.checkpoints.filter((cp) => cp.coinStop);
  assert.ok(added.length >= 20, `${added.length} coin stops added`);
  const seen = new Set();
  for (const cp of added) {
    const walk = routed.find((w) => w.id === cp.walk);
    assert.ok(walk, `${cp.walk} has a route`);
    assert.equal(cp.feature.type, "veteran-tree");
    assert.ok(cp.feature.treeOffsetM <= COIN_TREE_M, `${cp.walk}#${cp.order} tree is ${cp.feature.treeOffsetM} m from the route`);
    const tree = register.get(String(cp.feature.recordNumber));
    assert.ok(tree && hasRealTag(tree), `${cp.walk}#${cp.order} has a real tag`);
    assert.ok(distToRouteM(walk.route, tree.location.wgs84.longitude, tree.location.wgs84.latitude) <= COIN_TREE_M + 0.5, "true distance to the route line");
    const key = `${cp.walk}|${cp.feature.recordNumber}`;
    assert.ok(!seen.has(key), `${key} is listed once`);
    seen.add(key);
  }
  for (const walk of routed) {
    const along = checkpointsFor(walk.id, data).map((cp) => cp.alongM);
    assert.deepEqual(along, [...along].sort((a, b) => a - b), `${walk.id} is in walking order`);
  }
  // No curated walk is a legacy one: every tree it has was placed by the tight rule.
  for (const walk of curated) for (const cp of treeStops(walk.id)) assert.ok(cp.feature.treeOffsetM <= COIN_TREE_M, `${walk.id} tree is beside the route`);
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

test("coin stops: a curated walk's page lists its Checkpoints with coin chips,", () => {
  const walk = curated.find((w) => w.id === "save-the-forest");
  const list = checkpointsFor(walk.id, data);
  const total = walkCheckpointCoinTotal(list);
  assert.equal(total, 2);
  const esc = (s) => String(s);
  const section = walkCheckpointsMarkup(walk, list, [], esc, "<i></i>");
  assert.match(section, /id="walk-checkpoints-heading">Checkpoints</);
  assert.equal((section.match(/walk-checkpoint-reward/g) || []).length, 2, "a coin chip on each tree");
  const progress = { status: "not-started", reached: [], count: 0, total: walk.stops.length };
  const page = walkDetailMarkup({ walk, progress, summary: "", stats: [], coinIconHtml: "<i></i>", checkpointCoinTotal: total, checkpointsHtml: section }, esc);
  assert.match(page, /walk-coins-badge/, "the page's coin chip");
  assert.ok(page.indexOf("Stops along the way") < page.indexOf("Checkpoints</h3>"), "checkpoints follow the stops");
});
