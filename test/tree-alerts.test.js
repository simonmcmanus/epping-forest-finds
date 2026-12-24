"use strict";
// The page's half of locked-phone tree alerts (js/tree-alerts.js): which trees are watched, and what counts
// as something stopping the alerts.
const test = require("node:test");
const assert = require("node:assert/strict");
const { treeAlertTargets, treeAlertsProblem } = require("../js/tree-alerts.js");

const tree = (recordNumber, tag, metres) => ({ recordNumber, tag, latitude: metres, longitude: 0 });
const helpers = {
  origin: { latitude: 0, longitude: 0 },
  distance: (lat, lon, lat2) => Math.abs(lat2 - lat),
  tagOf: (t) => t.tag,
  targetOf: (t) => `tree:${t.recordNumber}`,
  keyOf: (t) => `r${t.recordNumber}`,
};

test("tree alerts watch tagged, unreported trees, nearest first, up to the cap", () => {
  const trees = [tree(1, "100", 300), tree(2, null, 5), tree(3, "No Tag", 6), tree(4, "400", 40), tree(5, "500", 10), tree(6, "600", 900)];
  const targets = treeAlertTargets(trees, { ...helpers, reported: { "tree:5": { status: "VERIFIED" } }, limit: 2 });
  assert.deepEqual(targets.map((t) => [t.id, t.tag, t.metres]), [["r4", "400", 40], ["r1", "100", 300]]);
});

test("tree alerts name what stops them: notifications first, then location", () => {
  const ok = { notifications: "granted", location: "granted", precise: true };
  assert.equal(treeAlertsProblem(ok), "");
  assert.equal(treeAlertsProblem({ notifications: "denied", location: "denied", precise: false }), "notifications");
  assert.equal(treeAlertsProblem({ ...ok, location: "denied" }), "location");
  assert.equal(treeAlertsProblem({ ...ok, precise: false }), "location");
  // Not asked yet is not a fault to send someone to iPhone Settings for.
  assert.equal(treeAlertsProblem({ notifications: "prompt", location: "prompt", precise: false }), "");
});
