"use strict";

// The journey: a curated walk's real stops and its tree checkpoints as ONE list, in order along the route, numbered 1..N.

const test = require("node:test");
const assert = require("node:assert/strict");
const { walkJourneyItems, walkJourneyOf, walkStopAlongMetres, walkStopPanelMarkup, walkCheckpointPanelMarkup, walkStatTiles, walkSummaryText } = require("../js/walks.js");

// A straight 3 km route east along one latitude (0.0143 degrees of longitude is about 1 km here).
const LAT = 51.65;
const lon = (metres) => 0.1 + metres / (111320 * Math.cos((LAT * Math.PI) / 180));
const route = [0, 1000, 2000, 3000].map((m) => [lon(m), LAT]);
const stop = (name, metres) => ({ name, lat: LAT, lon: lon(metres) });
const tree = (order, metres, extra = {}) => ({ walk: "w", order, lat: LAT, lon: lon(metres), alongM: metres, feature: { type: "veteran-tree", name: `Oak ${order}`, recordNumber: 100 + order }, ...extra });
const walk = { id: "w", title: "W", route, stops: [stop("A", 0), stop("B", 1500), stop("C", 3000)] };

test("journey: stops and trees are one list in order along the route, numbered 1 to N", () => {
  const items = walkJourneyItems(walk, [tree(1, 700), tree(2, 2200)]);
  assert.deepEqual(items.map((item) => [item.kind, item.number]), [["stop", 1], ["checkpoint", 2], ["stop", 3], ["checkpoint", 4], ["stop", 5]]);
  assert.deepEqual(items.filter((item) => item.kind === "stop").map((item) => item.stopIndex), [0, 1, 2]);
});

test("journey: a tree level with a stop comes after it, and the stops keep their own order", () => {
  const items = walkJourneyItems(walk, [tree(1, 1500)]);
  assert.deepEqual(items.map((item) => item.kind), ["stop", "stop", "checkpoint", "stop"]);
});

test("journey: stops are projected onto the route in order, so an out-and-back route does not send a later stop to an earlier leg", () => {
  const there = [0, 1000, 2000].map((m) => [lon(m), LAT]);
  const back = [[lon(2000), LAT + 0.0002], [lon(1000), LAT + 0.0002], [lon(0), LAT + 0.0002]];
  const loop = { id: "o", route: [...there, ...back], stops: [stop("out", 0), stop("far", 2000), { name: "home leg", lat: LAT + 0.0002, lon: lon(900) }] };
  const along = walkStopAlongMetres(loop);
  assert.ok(along[0] < along[1] && along[1] < along[2], along.join(","));
  assert.ok(along[2] > 2900, "the last stop is on the way back");
});

test("journey: a trail walk, or a walk with no checkpoints, has no journey", () => {
  assert.equal(walkJourneyOf({ ...walk, routeKind: "official" }, [tree(1, 700)]), null);
  assert.equal(walkJourneyOf(walk, []), null);
  assert.equal(walkJourneyOf(walk, null), null);
});

test("journey: the stop panel and the tree panel show the merged number and total, with bars and steps over the one list", () => {
  const checkpoints = [tree(1, 700), tree(2, 2200)];
  const journey = walkJourneyItems(walk, checkpoints);
  const esc = (s) => String(s);
  const progress = { status: "in-progress", reached: [0], count: 1, total: 3 };
  const stopPanel = walkStopPanelMarkup({ walk, progress, stopIndex: 1, journey, reachedCheckpointIds: [] }, esc);
  assert.match(stopPanel, /Stop 3 of 5/);
  assert.equal((stopPanel.match(/class="walk-segment[ "]/g) || []).length, 5);
  assert.match(stopPanel, /data-walk-checkpoint="1"/);
  assert.doesNotMatch(stopPanel, /walk-step-arrow" type="button" data-walk-step="1"[^>]*disabled/, "next is open from stop 3 of 5");
  const treePanel = walkCheckpointPanelMarkup(walk, checkpoints[1], false, esc, "", { checkpoints, reachedIds: [], journey, progress });
  assert.match(treePanel, /Stop 4 of 5/);
  assert.match(treePanel, /All stops/);
  assert.equal((treePanel.match(/class="walk-segment[ "]/g) || []).length, 5);
  assert.match(treePanel, /data-walk-step="-1"/);
});

test("journey: the stops tile and the summary count the merged list", () => {
  const tiles = walkStatTiles(walk, () => 0, 80, 5);
  assert.deepEqual(tiles[0], { label: "Stops", value: "5" });
  assert.match(walkSummaryText(walk, () => 0, 80, 5), /^5 stops/);
});
