/**
 * Place reports reach the community ledger (POST /api/community/report) but never the public overlay.
 * The admin map's Reports layer reads them (test/admin-reports.test.js); walkers' apps must not.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert");

const report = require("../netlify/functions/community-report.js");
const overlay = require("../netlify/functions/community-overlay.js");
const consensus = require("../netlify/functions/lib/community-consensus.js");
const computed = require("../netlify/functions/lib/community-computed.js");
const escalation = require("../netlify/functions/lib/community-escalation.js");
const { buildReportData } = require("../netlify/functions/lib/community-report-data.js");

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

const post = (body) => report.handler({ httpMethod: "POST", headers: {}, body: JSON.stringify(body) });
const PLACE = { target: "place:id:node/42", targetLat: 51.66, targetLon: 0.04 };
const closed = (id, deviceId, extra = {}) => ({ id, deviceId, kind: "place", status: "CLOSED", ...PLACE, lat: 51.66, lon: 0.04, ...extra });

test("a closed-place report is accepted into the ledger and a repeat of the same request is a duplicate", async () => {
  const store = memoryStore();
  report.setStore(store);
  const first = await post(closed("place-report-0001", "device-aaaa01"));
  assert.strictEqual(first.statusCode, 200);
  assert.strictEqual(store.data.get("reports/place-report-0001").target, "place:id:node/42");
  const again = await post(closed("place-report-0001", "device-aaaa01"));
  assert.deepStrictEqual(JSON.parse(again.body), { ok: true, duplicate: true });
  assert.strictEqual([...store.data.keys()].filter((k) => k.startsWith("reports/")).length, 1);
});

test("a missing-place report needs the reporter's position, and a move needs its new position", async () => {
  const store = memoryStore();
  report.setStore(store);
  const noFix = await post({ id: "place-report-0002", deviceId: "device-aaaa01", kind: "place", status: "NEW_PLACE" });
  assert.strictEqual(noFix.statusCode, 400);
  const withFix = await post({ id: "place-report-0003", deviceId: "device-aaaa01", kind: "place", status: "NEW_PLACE", lat: 51.665, lon: 0.045 });
  assert.strictEqual(withFix.statusCode, 200);
  const moved = await post(closed("place-report-0004", "device-aaaa01", { status: "MOVED" }));
  assert.strictEqual(moved.statusCode, 400);
});

test("place reports never appear in the public overlay, while tree reports still do", async () => {
  const store = memoryStore();
  report.setStore(store);
  overlay.setStore(store);
  for (const [n, device] of [["a", "device-aaaa01"], ["b", "device-bbbb01"]]) {
    assert.strictEqual((await post(closed(`place-closed-000${n}`, device))).statusCode, 200);
    assert.strictEqual((await post({ id: `new-place-0000${n}`, deviceId: device, kind: "place", status: "NEW_PLACE", lat: 51.67, lon: 0.05 })).statusCode, 200);
    assert.strictEqual((await post({ id: `tree-report-000${n}`, deviceId: device, kind: "tree", target: "tree:7", status: "NOT_HERE", targetLat: 51.64, targetLon: 0.01, lat: 51.64, lon: 0.01 })).statusCode, 200);
  }
  const snapshot = await computed.rebuildComputed(store);
  // The snapshot knows the places (that is what the admin map reads) ...
  assert.strictEqual(snapshot.overlay["place:id:node/42"].s, "questioned");
  assert.ok(Object.keys(snapshot.overlay).some((k) => k.startsWith("new:place:")));
  // ... the public answer does not.
  const response = await overlay.handler({ httpMethod: "GET", headers: {}, queryStringParameters: {} });
  const entries = JSON.parse(response.body).entries;
  assert.deepStrictEqual(Object.keys(entries), ["tree:7"]);
});

test("a reporter still gets the outcome of their own place report in their log", async () => {
  const store = memoryStore();
  report.setStore(store);
  overlay.setStore(store);
  await post(closed("place-closed-0001", "device-aaaa01"));
  await post(closed("place-closed-0002", "device-bbbb01"));
  const response = await overlay.handler({ httpMethod: "GET", headers: {}, queryStringParameters: { me: "device-aaaa01", list: "1" } });
  const [mine] = JSON.parse(response.body).reports;
  assert.strictEqual(mine.target, "place:id:node/42");
  assert.strictEqual(mine.outcome, "confirmed");
});

test("place reports count from the place's own 40 m zone, and earn no consensus points", () => {
  const at = (deviceId, lat) => ({ id: `rep-${deviceId}-${String(lat).replace(/\./g, "")}`, deviceId, kind: "place", status: "CLOSED", ...PLACE, lat, lon: PLACE.targetLon, ts: 1 });
  // ~22 m north of the place: outside a tree's 10 m, inside a place's 40 m.
  const state = consensus.computeCommunityState([at("device-aaaa01", 51.66020), at("device-bbbb01", 51.66020)]);
  assert.strictEqual(state.overlay["place:id:node/42"].s, "questioned");
  assert.strictEqual(state.scores["device-aaaa01"].points, 0);
  assert.strictEqual(state.scores["device-aaaa01"].reports, 1);
  // ~110 m away is too far to count.
  const far = consensus.computeCommunityState([at("device-aaaa01", 51.6611), at("device-bbbb01", 51.6611)]);
  assert.strictEqual(far.overlay["place:id:node/42"], undefined);
});

test("a conflict about a place is not filed as a tree issue or put in the City of London tree report", async () => {
  const confirm = (deviceId) => ({ id: `rep-${deviceId}`, deviceId, kind: "place", status: "OPEN_CONFIRMED", ...PLACE, lat: 51.66, lon: 0.04, ts: 1 });
  const state = consensus.computeCommunityState([confirm("device-aaaa01"), closed("rep-device-bbbb01", "device-bbbb01", { ts: 2 })]);
  assert.deepStrictEqual(state.conflicts, ["place:id:node/42"]);
  const snapshot = { generatedAt: 1, overlay: state.overlay, conflicts: state.conflicts, conflictDetails: state.conflictDetails };
  const filed = [];
  const result = await escalation.escalateConflicts(memoryStore(), snapshot, { post: async (issue) => { filed.push(issue); return { number: 1, html_url: "x" }; } });
  assert.strictEqual(result.filed, 0);
  assert.strictEqual(filed.length, 0);
  assert.strictEqual(buildReportData(snapshot).conflicts.length, 0);
});

test("the admin figures count trees only, not place reports", () => {
  const reports = [
    closed("report-001", "device-aaaa01"), closed("report-002", "device-bbbb01"),
    { id: "report-003", deviceId: "device-aaaa01", kind: "place", status: "NEW_PLACE", lat: 51.67, lon: 0.05, ts: 1 },
  ];
  const state = consensus.computeCommunityState(reports);
  const stats = consensus.communityAdminStats(reports, state, 10);
  assert.strictEqual(stats.questioned, 0);
  assert.strictEqual(stats.newTreesUnconfirmed, 0);
});
