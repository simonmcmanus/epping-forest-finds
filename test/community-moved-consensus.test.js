"use strict";

// A "I'm standing next to this tree" correction (MOVED) is made from the true spot, so it counts
// towards consensus from wherever that is, as long as the reporter stands at the spot they claim.

const test = require("node:test");
const assert = require("node:assert/strict");
const consensus = require("../netlify/functions/lib/community-consensus.js");

const LISTED = { lat: 51.65, lon: 0.04 };
const TRUE_SPOT = { lat: 51.65022, lon: 0.04 }; // ~25 m north of the listed spot

function moved(id, deviceId, extra = {}) {
  return {
    id, deviceId, kind: "tree", target: "tree:42", status: "MOVED", targetLat: LISTED.lat, targetLon: LISTED.lon,
    lat: TRUE_SPOT.lat, lon: TRUE_SPOT.lon, newLat: TRUE_SPOT.lat, newLon: TRUE_SPOT.lon, accuracy: 10, ts: 1, ...extra,
  };
}

test("a moved correction made 25 m from the listed spot counts and is not 'far'", () => {
  const first = moved("report-0001", "device-aaaa");
  assert.ok(consensus.distanceMetres(LISTED.lat, LISTED.lon, first.lat, first.lon) > 20, "set up beyond the 10 m check zone");
  const state = consensus.computeCommunityState([first]);
  assert.equal(consensus.reportOutcome(first, state.overlay["tree:42"], state.conflicts), "pending");
  assert.equal(state.scores["device-aaaa"].reports, 1);
});

test("two independent moved corrections question the tree at the moved position", () => {
  const reports = [moved("report-0001", "device-aaaa"), moved("report-0002", "device-bbbb", { ts: 2 })];
  const state = consensus.computeCommunityState(reports);
  const entry = state.overlay["tree:42"];
  assert.equal(entry.s, "questioned");
  assert.equal(entry.st, "MOVED");
  assert.equal(entry.n, 2);
  assert.equal(entry.lat, TRUE_SPOT.lat);
  assert.equal(entry.lon, TRUE_SPOT.lon);
  assert.equal(consensus.reportOutcome(reports[0], entry, state.conflicts), "confirmed");
  assert.equal(state.scores["device-aaaa"].points, 2, "an upheld correction earns the usual correction points");
});

test("a moved correction from a reporter standing 200 m from the spot they claim stays far", () => {
  const liar = moved("report-0001", "device-aaaa", { lat: TRUE_SPOT.lat + 0.0018 });
  assert.ok(consensus.distanceMetres(liar.lat, liar.lon, liar.newLat, liar.newLon) > 150);
  const other = moved("report-0002", "device-bbbb", { ts: 2 });
  const state = consensus.computeCommunityState([liar, other]);
  assert.equal(consensus.reportOutcome(liar, state.overlay["tree:42"], state.conflicts), "far");
  assert.equal(state.overlay["tree:42"], undefined, "one counted report is not consensus");
  assert.equal(state.scores["device-aaaa"].points, 0);
});

test("a moved correction with no reporter position stays far", () => {
  const blind = moved("report-0001", "device-aaaa", { lat: undefined, lon: undefined });
  const state = consensus.computeCommunityState([blind, moved("report-0002", "device-bbbb", { ts: 2 })]);
  assert.equal(consensus.reportOutcome(blind, state.overlay["tree:42"], state.conflicts), "far");
  assert.equal(state.overlay["tree:42"], undefined);
});

test("a moved correction with a poor 80 m fix is not counted", () => {
  const poor = moved("report-0001", "device-aaaa", { accuracy: 80 });
  const state = consensus.computeCommunityState([poor, moved("report-0002", "device-bbbb", { ts: 2 })]);
  assert.equal(consensus.reportOutcome(poor, state.overlay["tree:42"], state.conflicts), "far");
  assert.equal(state.overlay["tree:42"], undefined);
});

test("other tree statuses still need the reporter within 10 m of the listed spot", () => {
  const notHere = { ...moved("report-0001", "device-aaaa"), status: "NOT_HERE", newLat: undefined, newLon: undefined };
  assert.equal(consensus.reportOutcome(notHere, undefined, []), "far");
});
