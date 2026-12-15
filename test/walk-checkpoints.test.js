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
  const html = walkDetailMarkup({ walk, progress: { status: "not-started", reached: [], count: 0, total: walk.stops.length }, summary: "", stats: [], checkpointsHtml }, escape);
  assert.equal((html.match(/data-walk-checkpoint=/g) || []).length, list.length);
  assert.ok(html.includes("Golding’s Hill Pond"), "the pond start is listed first");
});

test("walk page: stops sit under a 'Stops along the way' heading, each linking to its town, with Nearby underneath", () => {
  const { walkDetailMarkup, walkCheckpointsMarkup } = require("../js/walks.js");
  const walk = require("../data/walks.json").walks.find((w) => w.id === "save-the-forest");
  const escape = (value) => String(value);
  const progress = { status: "not-started", reached: [], count: 0, total: walk.stops.length };
  const townLinkFor = () => '<a class="walk-stop-town" href="/places/loughton/" aria-label="Loughton">shield</a>';
  const html = walkDetailMarkup({ walk, progress, summary: "", stats: [], townLinkFor, nearbyHtml: '<h3 class="detail-section-heading">Nearest</h3>' }, escape);
  assert.match(html, /<h3 class="detail-section-heading"[^>]*>Stops along the way<\/h3>/);
  assert.ok(!/aria-label="Stops along the way"/.test(html), "the section is named by its visible heading");
  assert.equal((html.match(/class="walk-stop-town"/g) || []).length, walk.stops.length);
  assert.ok(html.indexOf("Stops along the way") < html.indexOf(">Nearest<"), "Nearby comes after the stops");
  assert.ok(!/Checkpoints/.test(html));

  const trail = require("../data/walks-trails.json").walks.find((w) => w.id === "golden-hill-trail");
  const list = checkpointsFor(trail.id, data);
  const cpHtml = walkCheckpointsMarkup(trail, list, [], escape, "", townLinkFor);
  assert.match(cpHtml, /Stops along the way/);
  assert.ok(!/Checkpoints/.test(cpHtml));
  assert.equal((cpHtml.match(/class="walk-stop-town"/g) || []).length, list.length);
});
