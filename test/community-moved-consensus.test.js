"use strict";

// A "I'm standing next to this tree" correction (MOVED) is made from the true spot, so it counts
// towards consensus from wherever that is, as long as the reporter stands at the spot they claim.

const test = require("node:test");
const assert = require("node:assert/strict");
const consensus = require("../netlify/functions/lib/community-consensus.js");

const LISTED = { lat: 51.65, lon: 0.04 };
const TRUE_SPOT = { lat: 51.65022, lon: 0.04 }; // ~25 m north of the listed spot

// The register's own position for tree:42 (the server never trusts the report's targetLat/targetLon).
const REGISTER = new Map([["tree:42", { lat: LISTED.lat, lon: LISTED.lon }]]);
const compute = (reports, extra = {}) => consensus.computeCommunityState(reports, [], null, { registerTargets: REGISTER, ...extra });
const at = (metresNorth) => ({ lat: TRUE_SPOT.lat + metresNorth / 111195, newLat: TRUE_SPOT.lat + metresNorth / 111195 });

function moved(id, deviceId, extra = {}) {
  return {
    id, deviceId, kind: "tree", target: "tree:42", status: "MOVED", targetLat: LISTED.lat, targetLon: LISTED.lon,
    lat: TRUE_SPOT.lat, lon: TRUE_SPOT.lon, newLat: TRUE_SPOT.lat, newLon: TRUE_SPOT.lon, accuracy: 10, ts: 1, ...extra,
  };
}

test("a moved correction made 25 m from the listed spot counts and is not 'far'", () => {
  const first = moved("report-0001", "device-aaaa");
  assert.ok(consensus.distanceMetres(LISTED.lat, LISTED.lon, first.lat, first.lon) > 20, "set up beyond the 10 m check zone");
  const state = compute([first]);
  assert.equal(consensus.reportOutcome(first, state.overlay["tree:42"], state.conflicts), "pending");
  assert.equal(state.scores["device-aaaa"].reports, 1);
});

test("two independent moved corrections question the tree at the moved position", () => {
  const reports = [moved("report-0001", "device-aaaa"), moved("report-0002", "device-bbbb", { ts: 2 })];
  const state = compute(reports);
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
  const state = compute([liar, other]);
  assert.equal(consensus.reportOutcome(liar, state.overlay["tree:42"], state.conflicts), "far");
  assert.equal(state.overlay["tree:42"], undefined, "one counted report is not consensus");
  assert.equal(state.scores["device-aaaa"].points, 0);
});

test("a moved correction with no reporter position stays far", () => {
  const blind = moved("report-0001", "device-aaaa", { lat: undefined, lon: undefined });
  const state = compute([blind, moved("report-0002", "device-bbbb", { ts: 2 })]);
  assert.equal(consensus.reportOutcome(blind, state.overlay["tree:42"], state.conflicts), "far");
  assert.equal(state.overlay["tree:42"], undefined);
});

test("a moved correction with a poor 80 m fix is not counted", () => {
  const poor = moved("report-0001", "device-aaaa", { accuracy: 80 });
  const state = compute([poor, moved("report-0002", "device-bbbb", { ts: 2 })]);
  assert.equal(consensus.reportOutcome(poor, state.overlay["tree:42"], state.conflicts), "far");
  assert.equal(state.overlay["tree:42"], undefined);
});

test("other tree statuses still need the reporter within 10 m of the listed spot", () => {
  const notHere = { ...moved("report-0001", "device-aaaa"), status: "NOT_HERE", newLat: undefined, newLon: undefined };
  assert.equal(consensus.reportOutcome(notHere, undefined, []), "far");
});

test("two moved claims 1 km apart do not agree: no overlay entry, no averaged midpoint, no points", () => {
  const a = moved("report-0001", "device-aaaa");
  const b = moved("report-0002", "device-bbbb", { ts: 2, ...at(1000) });
  const state = compute([a, b]);
  assert.equal(state.overlay["tree:42"], undefined);
  assert.equal(consensus.reportOutcome(a, state.overlay["tree:42"], state.conflicts), "pending");
  assert.equal(consensus.reportOutcome(b, state.overlay["tree:42"], state.conflicts), "pending");
  assert.equal(state.scores["device-aaaa"].points, 0);
  assert.equal(state.scores["device-bbbb"].points, 0);
  assert.equal(state.scores["device-aaaa"].confirmed, 0);
});

test("moved claims agreeing within 30 m form an entry at the agreeing average; an outlier is left out", () => {
  const a = moved("report-0001", "device-aaaa");
  const b = moved("report-0002", "device-bbbb", { ts: 2, ...at(10) });
  const c = moved("report-0003", "device-cccc", { ts: 3, ...at(1000) });
  const state = compute([a, b, c]);
  const entry = state.overlay["tree:42"];
  assert.equal(entry.s, "questioned");
  assert.equal(entry.n, 2);
  assert.ok(Math.abs(entry.lat - (a.newLat + b.newLat) / 2) < 1e-6, "average of the agreeing pair only");
  assert.equal(consensus.reportOutcome(a, entry, state.conflicts), "confirmed");
  assert.equal(consensus.reportOutcome(c, entry, state.conflicts), "pending", "the outlier is not upheld");
  assert.equal(state.scores["device-cccc"].points, 0);
  assert.equal(state.scores["device-aaaa"].points, 2);
});

test("a moved claim outside the Forest box is rejected and never counted", () => {
  for (const [lat, lon] of [[-80, -40], [1e9, 1e9], [51.65, 5]]) {
    const bad = moved("report-0001", "device-aaaa", { lat, lon, newLat: lat, newLon: lon });
    assert.ok(consensus.validateReport(bad), `rejected at ${lat},${lon}`);
    const state = compute([bad, { ...bad, id: "report-0002", deviceId: "device-bbbb" }]);
    assert.equal(state.overlay["tree:42"], undefined);
    assert.equal(state.scores["device-aaaa"], undefined, "not even recorded as a report");
  }
  assert.equal(consensus.validateReport(moved("report-0001", "device-aaaa")), null);
});

test("a moved claim more than 3 km from the register position is not counted even when two devices agree", () => {
  const far = at(3500);
  const a = moved("report-0001", "device-aaaa", far);
  const b = moved("report-0002", "device-bbbb", { ts: 2, ...far });
  const state = compute([a, b]);
  assert.equal(state.overlay["tree:42"], undefined);
  assert.equal(consensus.reportOutcome(a, undefined, [], null, state.movedUncounted), "far");
  assert.equal(state.scores["device-aaaa"].points, 0);
  const near = [moved("report-0003", "device-aaaa", at(2500)), moved("report-0004", "device-bbbb", { ts: 2, ...at(2500) })];
  assert.equal(compute(near).overlay["tree:42"].s, "questioned", "inside 3 km counts");
});

test("a moved claim is not counted when the register position is unavailable", () => {
  const reports = [moved("report-0001", "device-aaaa"), moved("report-0002", "device-bbbb", { ts: 2 })];
  assert.equal(consensus.computeCommunityState(reports).overlay["tree:42"], undefined);
  assert.equal(compute(reports, { registerTargets: new Map() }).overlay["tree:42"], undefined);
});

test("the register position, not the report's own targetLat/targetLon, bounds the claim", () => {
  const lie = at(3500);
  const reports = [moved("report-0001", "device-aaaa", { ...lie, targetLat: lie.newLat, targetLon: TRUE_SPOT.lon }),
    moved("report-0002", "device-bbbb", { ts: 2, ...lie, targetLat: lie.newLat, targetLon: TRUE_SPOT.lon })];
  assert.equal(compute(reports).overlay["tree:42"], undefined);
});

test("a moved report with no accuracy is not counted", () => {
  const blind = moved("report-0001", "device-aaaa", { accuracy: undefined });
  const state = compute([blind, moved("report-0002", "device-bbbb", { ts: 2 })]);
  assert.equal(consensus.reportOutcome(blind, state.overlay["tree:42"], state.conflicts), "far");
  assert.equal(state.overlay["tree:42"], undefined);
});

test("a moved report whose reporter stands more than 30 m from the claimed spot is not counted", () => {
  const off = moved("report-0001", "device-aaaa", { lat: TRUE_SPOT.lat + 0.0004 }); // ~44 m
  assert.ok(consensus.distanceMetres(off.lat, off.lon, off.newLat, off.newLon) > 30);
  const state = compute([off, moved("report-0002", "device-bbbb", { ts: 2 })]);
  assert.equal(consensus.reportOutcome(off, state.overlay["tree:42"], state.conflicts), "far");
  assert.equal(state.overlay["tree:42"], undefined);
});

test("out-of-range coordinates on a non-moved tree report are rejected", () => {
  const base = { id: "report-0001", deviceId: "device-aaaa", kind: "tree", target: "tree:42", status: "VERIFIED", lat: 51.65, lon: 0.04, ts: 1 };
  assert.equal(consensus.validateReport(base), null);
  assert.ok(consensus.validateReport({ ...base, lat: 1e9 }));
  assert.ok(consensus.validateReport({ ...base, lon: -400 }));
  assert.ok(consensus.validateReport({ ...base, targetLat: 95 }));
});
