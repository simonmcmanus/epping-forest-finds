"use strict";

// A second walker standing at the REPORTED spot of a moved tree can confirm the tree is really there
// (MOVED_CONFIRMED). It is evidence for the MOVED claim, never an ordinary verify of the listed spot.

const test = require("node:test");
const assert = require("node:assert/strict");
const consensus = require("../netlify/functions/lib/community-consensus.js");
const { POINTS } = require("../netlify/functions/lib/community-points.js");
const { adminReportsBlob } = require("../netlify/functions/lib/community-computed.js");
const { buildReportData } = require("../netlify/functions/lib/community-report-data.js");

const LISTED = { lat: 51.65, lon: 0.04 };
const SPOT = { lat: 51.65022, lon: 0.04 }; // ~25 m north of the listed spot
const REGISTER = new Map([["tree:42", LISTED]]);
const compute = (reports) => consensus.computeCommunityState(reports, [], null, { registerTargets: REGISTER });
const north = (metres) => metres / 111195;

function moved(id, deviceId, extra = {}) {
  return {
    id, deviceId, kind: "tree", target: "tree:42", status: "MOVED", targetLat: LISTED.lat, targetLon: LISTED.lon,
    lat: SPOT.lat, lon: SPOT.lon, newLat: SPOT.lat, newLon: SPOT.lon, accuracy: 10, ts: 1, tagNumber: "7788", ...extra,
  };
}
function confirm(id, deviceId, extra = {}) {
  return {
    id, deviceId, kind: "tree", target: "tree:42", status: "MOVED_CONFIRMED", targetLat: LISTED.lat, targetLon: LISTED.lon,
    lat: SPOT.lat, lon: SPOT.lon, accuracy: 12, ts: 10, ...extra,
  };
}
const claims = () => [moved("report-0001", "device-aaaa"), moved("report-0002", "device-bbbb", { ts: 2 })];

test("a walker at the reported spot confirms a moved tree, is paid 10 points once, and the entry shows it", () => {
  const state = compute([...claims(), confirm("report-0003", "device-cccc")]);
  assert.equal(state.overlay["tree:42"].mv, 1);
  assert.equal(state.scores["device-cccc"].points, POINTS.movedConfirm);
  assert.equal(POINTS.movedConfirm, 10);
  assert.equal(state.scores["device-aaaa"].points, 2, "the original movers keep their usual correction points");
});

test("a later report from the same device does not pay twice", () => {
  const state = compute([...claims(), confirm("report-0003", "device-cccc"), confirm("report-0004", "device-cccc", { ts: 11 })]);
  assert.equal(state.overlay["tree:42"].mv, 1);
  assert.equal(state.scores["device-cccc"].points, 10);
});

test("two independent walkers confirming count as two", () => {
  const state = compute([...claims(), confirm("report-0003", "device-cccc"), confirm("report-0004", "device-dddd")]);
  assert.equal(state.overlay["tree:42"].mv, 2);
});

test("a confirmation made at the listed spot, 25 m from the reported one, does not count", () => {
  const state = compute([...claims(), confirm("report-0003", "device-cccc", { lat: LISTED.lat, lon: LISTED.lon })]);
  assert.equal(state.overlay["tree:42"].mv, undefined);
  assert.equal(state.scores["device-cccc"].points, 0);
});

test("a confirmation from nowhere near, or with a poor or missing fix, does not count", () => {
  for (const extra of [{ lat: SPOT.lat + 0.01 }, { lat: undefined, lon: undefined }, { accuracy: 80 }, { accuracy: undefined }]) {
    const state = compute([...claims(), confirm("report-0003", "device-cccc", extra)]);
    assert.equal(state.overlay["tree:42"].mv, undefined, JSON.stringify(extra));
    assert.ok(!state.scores["device-cccc"] || state.scores["device-cccc"].points === 0);
  }
});

test("a confirmation 9 m from the reported spot counts and one 15 m away does not", () => {
  const nearby = compute([...claims(), confirm("report-0003", "device-cccc", { lat: SPOT.lat + north(9) })]);
  assert.equal(nearby.overlay["tree:42"].mv, 1);
  const off = compute([...claims(), confirm("report-0003", "device-cccc", { lat: SPOT.lat + north(15) })]);
  assert.equal(off.overlay["tree:42"].mv, undefined);
});

test("one of the people who made the moved claim cannot confirm it as well", () => {
  const state = compute([...claims(), confirm("report-0003", "device-aaaa")]);
  assert.equal(state.overlay["tree:42"].mv, undefined);
  assert.equal(state.scores["device-aaaa"].points, 2, "no extra 10 points, and the claim still counts");
  assert.equal(state.overlay["tree:42"].n, 2);
});

test("devices linked to the same account as a mover are the same voice and cannot confirm", () => {
  const owners = { "device-cccc": "acct-1", "device-aaaa": "acct-1" };
  const state = consensus.computeCommunityState([...claims(), confirm("report-0003", "device-cccc")], [], owners, { registerTargets: REGISTER });
  assert.equal(state.overlay["tree:42"].mv, undefined);
});

test("with no moved tree on the overlay a confirmation counts for nothing and pays nothing", () => {
  const state = compute([moved("report-0001", "device-aaaa"), confirm("report-0003", "device-cccc")]);
  assert.equal(state.overlay["tree:42"], undefined, "one claim is not consensus, and a confirmation does not make it one");
  assert.equal(state.scores["device-cccc"].points, 0);
  assert.equal(state.scores["device-cccc"].reports, 1);
});

test("a confirmation never makes a verified entry or a conflict at the listed spot", () => {
  const alone = compute([confirm("report-0003", "device-cccc"), confirm("report-0004", "device-dddd")]);
  assert.equal(alone.overlay["tree:42"], undefined);
  assert.deepEqual(alone.conflicts, []);
  const withClaims = compute([...claims(), confirm("report-0003", "device-cccc")]);
  assert.deepEqual(withClaims.conflicts, []);
  assert.equal(withClaims.overlay["tree:42"].s, "questioned");
  assert.equal(withClaims.overlay["tree:42"].st, "MOVED");
});

test("a device that moved the tree and then confirmed it keeps its moved claim", () => {
  const reports = [moved("report-0001", "device-aaaa"), moved("report-0002", "device-bbbb", { ts: 2 }), confirm("report-0003", "device-aaaa", { ts: 20 })];
  assert.equal(compute(reports).overlay["tree:42"].n, 2);
});

test("validation accepts a well-formed confirmation and refuses a missing, out-of-Forest or bad-accuracy one", () => {
  assert.equal(consensus.validateReport(confirm("report-0003", "device-cccc")), null);
  assert.ok(consensus.validateReport(confirm("report-0003", "device-cccc", { lat: undefined, lon: undefined })));
  assert.ok(consensus.validateReport(confirm("report-0003", "device-cccc", { lat: 10, lon: 10 })));
  assert.ok(consensus.validateReport(confirm("report-0003", "device-cccc", { accuracy: undefined })));
  assert.ok(consensus.validateReport(confirm("report-0003", "device-cccc", { accuracy: -1 })));
  assert.ok(consensus.validateReport({ ...confirm("report-0003", "device-cccc"), kind: "place" }));
});

test("the walker's log reads confirmed once counted, pending with no entry and far from the spot", () => {
  const good = confirm("report-0003", "device-cccc");
  const state = compute([...claims(), good]);
  const entry = state.overlay["tree:42"];
  const counted = new Set(state.movedConfirmed);
  assert.equal(consensus.reportOutcome(good, entry, state.conflicts, null, null, null, counted), "confirmed");
  const off = confirm("report-0004", "device-dddd", { lat: LISTED.lat, lon: LISTED.lon });
  assert.equal(consensus.reportOutcome(off, entry, [], null, null, null, counted), "far");
  assert.equal(consensus.reportOutcome(good, undefined, [], null, null, null, new Set()), "pending");
});

test("the admin list has one row per moved tree with only whitelisted fields", () => {
  const state = compute([...claims(), confirm("report-0003", "device-cccc", { note: "secret", photoId: "photo-1" })]);
  assert.equal(state.adminMoved.length, 1);
  const row = state.adminMoved[0];
  assert.deepEqual(Object.keys(row).sort(), ["d", "lat", "lon", "mv", "n", "t", "tag", "target", "tlat", "tlon"].sort());
  assert.equal(row.target, "tree:42");
  assert.equal(row.tag, "7788");
  assert.equal(row.mv, 1);
  assert.equal(row.n, 2);
  assert.ok(row.d > 20 && row.d < 30, `distance ${row.d}`);
  const blob = adminReportsBlob([], 5, state.adminMoved);
  assert.deepEqual(blob.moved, state.adminMoved);
  const text = JSON.stringify(blob);
  for (const secret of ["device-", "report-000", "secret", "photo-1"]) assert.ok(!text.includes(secret), secret);
});

test("the City report shows how many people confirmed the tree at the reported spot", () => {
  const state = compute([...claims(), confirm("report-0003", "device-cccc")]);
  const data = buildReportData({ ...state, generatedAt: 1, reportCount: 3 });
  assert.equal(data.questioned[0].movedVerified, 1);
});
