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
const claims = () => [moved("report-0001", "device-aaaa_padpadpadpadpadpadpadpad"), moved("report-0002", "device-bbbb_padpadpadpadpadpadpadpad", { ts: 2 })];

test("a walker at the reported spot confirms a moved tree, is paid 10 points once, and the entry shows it", () => {
  const state = compute([...claims(), confirm("report-0003", "device-cccc_padpadpadpadpadpadpadpad")]);
  assert.equal(state.overlay["tree:42"].mv, 1);
  assert.equal(state.scores["device-cccc_padpadpadpadpadpadpadpad"].points, POINTS.movedConfirm);
  assert.equal(POINTS.movedConfirm, 10);
  assert.equal(state.scores["device-aaaa_padpadpadpadpadpadpadpad"].points, 2, "the original movers keep their usual correction points");
});

test("a later report from the same device does not pay twice", () => {
  const state = compute([...claims(), confirm("report-0003", "device-cccc_padpadpadpadpadpadpadpad"), confirm("report-0004", "device-cccc_padpadpadpadpadpadpadpad", { ts: 11 })]);
  assert.equal(state.overlay["tree:42"].mv, 1);
  assert.equal(state.scores["device-cccc_padpadpadpadpadpadpadpad"].points, 10);
});

test("two independent walkers confirming count as two", () => {
  const state = compute([...claims(), confirm("report-0003", "device-cccc_padpadpadpadpadpadpadpad"), confirm("report-0004", "device-dddd_padpadpadpadpadpadpadpad")]);
  assert.equal(state.overlay["tree:42"].mv, 2);
});

test("a confirmation made at the listed spot, 25 m from the reported one, does not count", () => {
  const state = compute([...claims(), confirm("report-0003", "device-cccc_padpadpadpadpadpadpadpad", { lat: LISTED.lat, lon: LISTED.lon })]);
  assert.equal(state.overlay["tree:42"].mv, undefined);
  assert.equal(state.scores["device-cccc_padpadpadpadpadpadpadpad"].points, 0);
});

test("a confirmation from nowhere near, or with a poor or missing fix, does not count", () => {
  for (const extra of [{ lat: SPOT.lat + 0.01 }, { lat: undefined, lon: undefined }, { accuracy: 80 }, { accuracy: undefined }]) {
    const state = compute([...claims(), confirm("report-0003", "device-cccc_padpadpadpadpadpadpadpad", extra)]);
    assert.equal(state.overlay["tree:42"].mv, undefined, JSON.stringify(extra));
    assert.ok(!state.scores["device-cccc_padpadpadpadpadpadpadpad"] || state.scores["device-cccc_padpadpadpadpadpadpadpad"].points === 0);
  }
});

test("a confirmation 9 m from the reported spot counts and one 15 m away does not", () => {
  const nearby = compute([...claims(), confirm("report-0003", "device-cccc_padpadpadpadpadpadpadpad", { lat: SPOT.lat + north(9) })]);
  assert.equal(nearby.overlay["tree:42"].mv, 1);
  const off = compute([...claims(), confirm("report-0003", "device-cccc_padpadpadpadpadpadpadpad", { lat: SPOT.lat + north(15) })]);
  assert.equal(off.overlay["tree:42"].mv, undefined);
});

test("one of the people who made the moved claim cannot confirm it as well", () => {
  const state = compute([...claims(), confirm("report-0003", "device-aaaa_padpadpadpadpadpadpadpad")]);
  assert.equal(state.overlay["tree:42"].mv, undefined);
  assert.equal(state.scores["device-aaaa_padpadpadpadpadpadpadpad"].points, 2, "no extra 10 points, and the claim still counts");
  assert.equal(state.overlay["tree:42"].n, 2);
});

test("devices linked to the same account as a mover are the same voice and cannot confirm", () => {
  const owners = { "device-cccc_padpadpadpadpadpadpadpad": "acct-1", "device-aaaa_padpadpadpadpadpadpadpad": "acct-1" };
  const state = consensus.computeCommunityState([...claims(), confirm("report-0003", "device-cccc_padpadpadpadpadpadpadpad")], [], owners, { registerTargets: REGISTER });
  assert.equal(state.overlay["tree:42"].mv, undefined);
});

test("with no moved tree on the overlay a confirmation counts for nothing and pays nothing", () => {
  const state = compute([moved("report-0001", "device-aaaa_padpadpadpadpadpadpadpad"), confirm("report-0003", "device-cccc_padpadpadpadpadpadpadpad")]);
  assert.equal(state.overlay["tree:42"], undefined, "one claim is not consensus, and a confirmation does not make it one");
  assert.equal(state.scores["device-cccc_padpadpadpadpadpadpadpad"].points, 0);
  assert.equal(state.scores["device-cccc_padpadpadpadpadpadpadpad"].reports, 1);
});

test("a confirmation never makes a verified entry or a conflict at the listed spot", () => {
  const alone = compute([confirm("report-0003", "device-cccc_padpadpadpadpadpadpadpad"), confirm("report-0004", "device-dddd_padpadpadpadpadpadpadpad")]);
  assert.equal(alone.overlay["tree:42"], undefined);
  assert.deepEqual(alone.conflicts, []);
  const withClaims = compute([...claims(), confirm("report-0003", "device-cccc_padpadpadpadpadpadpadpad")]);
  assert.deepEqual(withClaims.conflicts, []);
  assert.equal(withClaims.overlay["tree:42"].s, "questioned");
  assert.equal(withClaims.overlay["tree:42"].st, "MOVED");
});

test("a device that moved the tree and then confirmed it keeps its moved claim", () => {
  const reports = [moved("report-0001", "device-aaaa_padpadpadpadpadpadpadpad"), moved("report-0002", "device-bbbb_padpadpadpadpadpadpadpad", { ts: 2 }), confirm("report-0003", "device-aaaa_padpadpadpadpadpadpadpad", { ts: 20 })];
  assert.equal(compute(reports).overlay["tree:42"].n, 2);
});

test("validation accepts a well-formed confirmation and refuses a missing, out-of-Forest or bad-accuracy one", () => {
  assert.equal(consensus.validateReport(confirm("report-0003", "device-cccc_padpadpadpadpadpadpadpad")), null);
  assert.ok(consensus.validateReport(confirm("report-0003", "device-cccc_padpadpadpadpadpadpadpad", { lat: undefined, lon: undefined })));
  assert.ok(consensus.validateReport(confirm("report-0003", "device-cccc_padpadpadpadpadpadpadpad", { lat: 10, lon: 10 })));
  assert.ok(consensus.validateReport(confirm("report-0003", "device-cccc_padpadpadpadpadpadpadpad", { accuracy: undefined })));
  assert.ok(consensus.validateReport(confirm("report-0003", "device-cccc_padpadpadpadpadpadpadpad", { accuracy: -1 })));
  assert.ok(consensus.validateReport({ ...confirm("report-0003", "device-cccc_padpadpadpadpadpadpadpad"), kind: "place" }));
});

test("the walker's log reads confirmed once counted, pending with no entry and far from the spot", () => {
  const good = confirm("report-0003", "device-cccc_padpadpadpadpadpadpadpad");
  const state = compute([...claims(), good]);
  const entry = state.overlay["tree:42"];
  const counted = new Set(state.movedConfirmed);
  assert.equal(consensus.reportOutcome(good, entry, state.conflicts, null, null, null, counted), "confirmed");
  const off = confirm("report-0004", "device-dddd_padpadpadpadpadpadpadpad", { lat: LISTED.lat, lon: LISTED.lon });
  assert.equal(consensus.reportOutcome(off, entry, [], null, null, null, counted), "far");
  assert.equal(consensus.reportOutcome(good, undefined, [], null, null, null, new Set()), "pending");
});

test("the admin list has one row per moved tree with only whitelisted fields", () => {
  const state = compute([...claims(), confirm("report-0003", "device-cccc_padpadpadpadpadpadpadpad", { note: "secret", photoId: "photo-1" })]);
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
  const state = compute([...claims(), confirm("report-0003", "device-cccc_padpadpadpadpadpadpadpad")]);
  const data = buildReportData({ ...state, generatedAt: 1, reportCount: 3 });
  assert.equal(data.questioned[0].movedVerified, 1);
});

test("fresh devices confirming the same tree earn 10 points for the first two only; all still count towards mv", () => {
  const farm = ["a", "b", "c", "d", "e"].map((x, i) => confirm(`report-100${i}`, `device-farm-${x}x_padpadpadpadpadpadpadpad`, { ts: 100 + i }));
  const state = compute([...claims(), ...farm]);
  assert.equal(state.overlay["tree:42"].mv, 5);
  const paid = farm.map((r) => state.scores[r.deviceId].points);
  assert.deepEqual(paid, [10, 10, 0, 0, 0]);
  assert.equal(paid.reduce((a, b) => a + b, 0), 20);
});

test("which confirmations are paid never depends on the order reports are read", () => {
  const farm = ["a", "b", "c"].map((x, i) => confirm(`report-100${i}`, `device-farm-${x}x_padpadpadpadpadpadpadpad`, { ts: 100 + i }));
  const forward = compute([...claims(), ...farm]);
  const backward = compute([...farm].reverse().concat(claims().reverse()));
  for (const r of farm) assert.equal(backward.scores[r.deviceId].points, forward.scores[r.deviceId].points);
  assert.equal(forward.scores["device-farm-cx_padpadpadpadpadpadpadpad"].points, 0);
  const tied = ["a", "b", "c"].map((x, i) => confirm(`report-200${i}`, `device-tie-${x}xxx_padpadpadpadpadpadpadpad`, { ts: 500 }));
  const one = compute([...claims(), ...tied]);
  const two = compute([...claims(), ...[...tied].reverse()]);
  assert.deepEqual(tied.map((r) => one.scores[r.deviceId].points), [10, 10, 0]);
  assert.deepEqual(tied.map((r) => two.scores[r.deviceId].points), [10, 10, 0]);
});

test("a device's confirmation and its own verify of the same tree do not replace each other", () => {
  const verify = { id: "report-0500", deviceId: "device-cccc_padpadpadpadpadpadpadpad", kind: "tree", target: "tree:42", status: "VERIFIED", targetLat: SPOT.lat, targetLon: SPOT.lon, lat: SPOT.lat, lon: SPOT.lon, accuracy: 5, ts: 5 };
  for (const list of [[verify, confirm("report-0501", "device-cccc_padpadpadpadpadpadpadpad", { ts: 6 })], [confirm("report-0501", "device-cccc_padpadpadpadpadpadpadpad", { ts: 4 }), verify]]) {
    const state = compute([...claims(), ...list]);
    assert.equal(state.overlay["tree:42"].mv, 1, "the confirmation survives the verify");
    assert.equal(state.scores["device-cccc_padpadpadpadpadpadpadpad"].verified, 1, "the verify survives the confirmation");
  }
});

// ---- through the stored snapshot and the overlay endpoint ----
const { rebuildComputed } = require("../netlify/functions/lib/community-computed.js");
const reportEndpoint = require("../netlify/functions/community-report.js");
const overlayEndpoint = require("../netlify/functions/community-overlay.js");

function memoryStore() {
  const data = new Map();
  return {
    data,
    async get(key) { return data.has(key) ? JSON.parse(JSON.stringify(data.get(key))) : null; },
    async put(key, value) { data.set(key, JSON.parse(JSON.stringify(value))); },
    async list(prefix) { return [...data.keys()].filter((k) => k.startsWith(prefix)); },
    async delete(key) { data.delete(key); },
  };
}
const registerFetch = async (path) => (path.endsWith("index.json")
  ? { chunks: [{ url: "chunk.json" }] }
  : { trees: [{ recordNumber: 42, latitude: LISTED.lat, longitude: LISTED.lon }] });

test("the overlay list reads a counted confirmation as confirmed and one made elsewhere as far", async () => {
  const store = memoryStore();
  reportEndpoint.setStore(store);
  overlayEndpoint.setStore(store);
  try {
    const body = ({ id, deviceId, ts, ...rest }) => ({ ...rest, id, deviceId });
    const all = [...claims(), confirm("report-0003", "device-cccc_padpadpadpadpadpadpadpad"), confirm("report-0004", "device-dddd_padpadpadpadpadpadpadpad", { lat: LISTED.lat, lon: LISTED.lon })];
    for (const r of all) {
      const res = await reportEndpoint.handler({ httpMethod: "POST", body: JSON.stringify(body(r)) });
      assert.equal(res.statusCode, 200, res.body);
    }
    await rebuildComputed(store, { fetchJson: registerFetch });
    const outcomeOf = async (device) => {
      const res = await overlayEndpoint.handler({ httpMethod: "GET", queryStringParameters: { me: device, list: "1" }, headers: {} });
      const { reports } = JSON.parse(res.body);
      assert.equal(reports.length, 1);
      return reports[0].outcome;
    };
    assert.equal(await outcomeOf("device-cccc_padpadpadpadpadpadpadpad"), "confirmed");
    assert.equal(await outcomeOf("device-dddd_padpadpadpadpadpadpadpad"), "far");
  } finally { reportEndpoint.setStore(null); overlayEndpoint.setStore(null); }
});

test("the log reads confirmed for the two paid walkers, counted for the third (0 points), far for a walker elsewhere, and stays stable on a second rebuild", async () => {
  const store = memoryStore();
  reportEndpoint.setStore(store);
  overlayEndpoint.setStore(store);
  try {
    const all = [...claims(),
      confirm("report-0003", "device-cccc_padpadpadpadpadpadpadpad"), confirm("report-0004", "device-dddd_padpadpadpadpadpadpadpad"), confirm("report-0005", "device-eeee_padpadpadpadpadpadpadpad"),
      confirm("report-0006", "device-ffff_padpadpadpadpadpadpadpad", { lat: LISTED.lat, lon: LISTED.lon })];
    for (const { ts, ...r } of all) assert.equal((await reportEndpoint.handler({ httpMethod: "POST", body: JSON.stringify(r) })).statusCode, 200);
    const outcomeOf = async (device) => {
      const res = await overlayEndpoint.handler({ httpMethod: "GET", queryStringParameters: { me: device, list: "1" }, headers: {} });
      return JSON.parse(res.body).reports[0].outcome;
    };
    const read = async () => [await outcomeOf("device-cccc_padpadpadpadpadpadpadpad"), await outcomeOf("device-dddd_padpadpadpadpadpadpadpad"), await outcomeOf("device-eeee_padpadpadpadpadpadpadpad"), await outcomeOf("device-ffff_padpadpadpadpadpadpadpad")];
    await rebuildComputed(store, { fetchJson: registerFetch });
    const first = await read();
    assert.deepEqual(first, ["confirmed", "confirmed", "counted", "far"]);
    const points = async (d) => (await overlayEndpoint.handler({ httpMethod: "GET", queryStringParameters: { me: d }, headers: {} }), JSON.parse((await overlayEndpoint.handler({ httpMethod: "GET", queryStringParameters: { me: d }, headers: {} })).body).points);
    assert.equal(await points("device-eeee_padpadpadpadpadpadpadpad"), 0);
    assert.equal(await points("device-cccc_padpadpadpadpadpadpadpad"), 10);
    await rebuildComputed(store, { fetchJson: registerFetch });
    assert.deepEqual(await read(), first);
    const overlay = (await store.get("computed")).overlay;
    assert.ok(!JSON.stringify(overlay).includes("report-000"), "the overlay carries no report ids");
  } finally { reportEndpoint.setStore(null); overlayEndpoint.setStore(null); }
});
