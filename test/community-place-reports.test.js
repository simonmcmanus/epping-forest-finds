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
  const first = await post(closed("place-report-0001", "device-aaaa01_padpadpadpadpadpadpadpad"));
  assert.strictEqual(first.statusCode, 200);
  assert.strictEqual(store.data.get("reports/place-report-0001").target, "place:id:node/42");
  const again = await post(closed("place-report-0001", "device-aaaa01_padpadpadpadpadpadpadpad"));
  assert.deepStrictEqual(JSON.parse(again.body), { ok: true, duplicate: true, ts: store.data.get("reports/place-report-0001").ts });
  assert.strictEqual([...store.data.keys()].filter((k) => k.startsWith("reports/")).length, 1);
});

test("a missing-place report needs the reporter's position, and a move needs its new position", async () => {
  const store = memoryStore();
  report.setStore(store);
  const noFix = await post({ id: "place-report-0002", deviceId: "device-aaaa01_padpadpadpadpadpadpadpad", kind: "place", status: "NEW_PLACE" });
  assert.strictEqual(noFix.statusCode, 400);
  const withFix = await post({ id: "place-report-0003", deviceId: "device-aaaa01_padpadpadpadpadpadpadpad", kind: "place", status: "NEW_PLACE", lat: 51.665, lon: 0.045 });
  assert.strictEqual(withFix.statusCode, 200);
  const moved = await post(closed("place-report-0004", "device-aaaa01_padpadpadpadpadpadpadpad", { status: "MOVED" }));
  assert.strictEqual(moved.statusCode, 400);
});

test("place reports never appear in the public overlay, while tree reports still do", async () => {
  const store = memoryStore();
  report.setStore(store);
  overlay.setStore(store);
  for (const [n, device] of [["a", "device-aaaa01_padpadpadpadpadpadpadpad"], ["b", "device-bbbb01_padpadpadpadpadpadpadpad"]]) {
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
  await post(closed("place-closed-0001", "device-aaaa01_padpadpadpadpadpadpadpad"));
  await post(closed("place-closed-0002", "device-bbbb01_padpadpadpadpadpadpadpad"));
  const response = await overlay.handler({ httpMethod: "GET", headers: {}, queryStringParameters: { me: "device-aaaa01_padpadpadpadpadpadpadpad", list: "1" } });
  const [mine] = JSON.parse(response.body).reports;
  assert.strictEqual(mine.target, "place:id:node/42");
  assert.strictEqual(mine.outcome, "confirmed");
});

test("place reports count from the place's own 40 m zone, and earn no consensus points", () => {
  const at = (deviceId, lat) => ({ id: `rep-${deviceId}-${String(lat).replace(/\./g, "")}`, deviceId, kind: "place", status: "CLOSED", ...PLACE, lat, lon: PLACE.targetLon, ts: 1 });
  // ~22 m north of the place: outside a tree's 10 m, inside a place's 40 m.
  const state = consensus.computeCommunityState([at("device-aaaa01_padpadpadpadpadpadpadpad", 51.66020), at("device-bbbb01_padpadpadpadpadpadpadpad", 51.66020)]);
  assert.strictEqual(state.overlay["place:id:node/42"].s, "questioned");
  assert.strictEqual(state.scores["device-aaaa01_padpadpadpadpadpadpadpad"].points, 0);
  assert.strictEqual(state.scores["device-aaaa01_padpadpadpadpadpadpadpad"].reports, 1);
  // ~110 m away is too far to count.
  const far = consensus.computeCommunityState([at("device-aaaa01_padpadpadpadpadpadpadpad", 51.6611), at("device-bbbb01_padpadpadpadpadpadpadpad", 51.6611)]);
  assert.strictEqual(far.overlay["place:id:node/42"], undefined);
});

test("a conflict about a place is not filed as a tree issue or put in the City of London tree report", async () => {
  const confirm = (deviceId) => ({ id: `rep-${deviceId}`, deviceId, kind: "place", status: "OPEN_CONFIRMED", ...PLACE, lat: 51.66, lon: 0.04, ts: 1 });
  const state = consensus.computeCommunityState([confirm("device-aaaa01_padpadpadpadpadpadpadpad"), closed("rep-device-bbbb01_padpadpadpadpadpadpadpad", "device-bbbb01_padpadpadpadpadpadpadpad", { ts: 2 })]);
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
    closed("report-001", "device-aaaa01_padpadpadpadpadpadpadpad"), closed("report-002", "device-bbbb01_padpadpadpadpadpadpadpad"),
    { id: "report-003", deviceId: "device-aaaa01_padpadpadpadpadpadpadpad", kind: "place", status: "NEW_PLACE", lat: 51.67, lon: 0.05, ts: 1 },
  ];
  const state = consensus.computeCommunityState(reports);
  const stats = consensus.communityAdminStats(reports, state, 10);
  assert.strictEqual(stats.questioned, 0);
  assert.strictEqual(stats.newTreesUnconfirmed, 0);
});

test("a missing place's position does not depend on the order its reports were read, and a tie goes to the earliest", () => {
  const found = (id, deviceId, lat, ts) => ({ id, deviceId, kind: "place", status: "NEW_PLACE", lat, lon: 0.045, ts });
  const a = found("new-place-0001", "device-aaaa01_padpadpadpadpadpadpadpad", 51.66501, 10);
  const b = found("new-place-0002", "device-bbbb01_padpadpadpadpadpadpadpad", 51.66502, 20); // same ~11 m grid cell
  const pinsOf = (reports) => consensus.computeCommunityState(reports).adminPlaces;
  const forward = pinsOf([a, b]);
  const reversed = pinsOf([b, a]);
  assert.strictEqual(forward.length, 1);
  assert.deepStrictEqual(forward, reversed);
  assert.strictEqual(forward[0].lat, 51.66501);
  // same timestamp: the lower id wins, whatever the read order
  const tieA = { ...a, ts: 5 };
  const tieB = { ...b, ts: 5 };
  assert.deepStrictEqual(pinsOf([tieA, tieB]), pinsOf([tieB, tieA]));
  assert.strictEqual(pinsOf([tieB, tieA])[0].lat, 51.66501);
});

test("an empty accuracy on a new tree is refused like a missing one, never read as 0 m", async () => {
  const store = memoryStore();
  report.setStore(store);
  const tree = { kind: "tree", status: "NEW_TREE", tagNumber: "7001", lat: 51.65, lon: 0.02 };
  const empty = await post({ ...tree, id: "new-tree-0001", deviceId: "device-aaaa01_padpadpadpadpadpadpadpad", accuracy: "" });
  const absent = await post({ ...tree, id: "new-tree-0002", deviceId: "device-aaaa01_padpadpadpadpadpadpadpad" });
  assert.strictEqual(empty.statusCode, 400);
  assert.strictEqual(absent.statusCode, 400);
  assert.strictEqual(JSON.parse(empty.body).error, JSON.parse(absent.body).error);
});

// A store whose reads yield, so concurrent requests interleave between "check" and "write". Its
// putIfNew and update are atomic, like the Blobs conditional writes they stand in for.
function interleavingStore() {
  const data = new Map();
  const tick = () => new Promise((resolve) => setImmediate(resolve));
  const clone = (v) => JSON.parse(JSON.stringify(v));
  return {
    data,
    async get(key) { await tick(); return data.has(key) ? clone(data.get(key)) : null; },
    async put(key, value) { await tick(); data.set(key, clone(value)); },
    async putIfNew(key, value) { await tick(); if (data.has(key)) return false; data.set(key, clone(value)); return true; },
    async update(key, fn) { await tick(); const next = await fn(data.has(key) ? clone(data.get(key)) : null); data.set(key, clone(next)); return next; },
    async list(prefix) { return [...data.keys()].filter((k) => k.startsWith(prefix)); },
    async delete(key) { data.delete(key); },
  };
}

test("the same report sent concurrently is stored once, counted once and logged once", async () => {
  const store = interleavingStore();
  report.setStore(store);
  try {
    const device = "race-device-0123456789abcd";
    const results = await Promise.all(Array.from({ length: 5 }, () => post(closed("race-report-0001", device))));
    const bodies = results.map((r) => JSON.parse(r.body));
    assert.ok(results.every((r) => r.statusCode === 200));
    assert.strictEqual(bodies.filter((b) => !b.duplicate).length, 1, "exactly one request creates the report");
    assert.strictEqual([...store.data.keys()].filter((k) => k.startsWith("reports/")).length, 1);
    const day = [...store.data.entries()].find(([k]) => k.startsWith(`devices/${device}-`));
    assert.strictEqual(day[1].n, 1);
    assert.strictEqual(store.data.get(`mine/${device}`).length, 1);
  } finally { report.setStore(null); }
});

test("a retry after a crash between create and the mine update repairs the device's log once", async () => {
  const store = memoryStore();
  report.setStore(store);
  try {
    const device = "crash-device-0123456789abcd";
    const body = closed("crash-report-0001", device);
    // Simulate the first attempt dying right after the atomic create.
    await post(body);
    const stored = store.data.get("reports/crash-report-0001");
    store.data.delete(`mine/${device}`);
    for (let i = 0; i < 2; i++) {
      const res = await post(body);
      assert.strictEqual(res.statusCode, 200);
      assert.strictEqual(JSON.parse(res.body).duplicate, true);
      const mine = store.data.get(`mine/${device}`);
      assert.strictEqual(mine.length, 1);
      assert.strictEqual(mine[0].id, "crash-report-0001");
      assert.strictEqual(mine[0].ts, stored.ts);
    }
    const day = [...store.data.entries()].find(([k]) => k.startsWith(`devices/${device}-`));
    assert.strictEqual(day[1].n, 1, "the retry does not count the report again");
  } finally { report.setStore(null); }
});

test("different reports sent concurrently by one device are all counted and logged", async () => {
  const store = interleavingStore();
  report.setStore(store);
  try {
    const device = "race-device-0123456789abcd";
    await Promise.all([1, 2, 3, 4].map((i) => post(closed(`race-report-000${i}`, device))));
    const day = [...store.data.entries()].find(([k]) => k.startsWith(`devices/${device}-`));
    assert.strictEqual(day[1].n, 4);
    assert.strictEqual(store.data.get(`mine/${device}`).length, 4);
  } finally { report.setStore(null); }
});

test("a device id under 24 characters is refused everywhere and a 24-character one is accepted", async () => {
  const short = "a".repeat(23);
  const ok = "a".repeat(24);
  const store = memoryStore();
  report.setStore(store);
  overlay.setStore(store);
  try {
    const refused = await post(closed("short-device-0001", short));
    assert.strictEqual(refused.statusCode, 400);
    assert.deepStrictEqual(Object.keys(Object.fromEntries(store.data)).filter((k) => k.startsWith("reports/")), []);
    assert.strictEqual((await post(closed("short-device-0002", ok))).statusCode, 200);
    for (const query of [{ me: short }, { me: short, list: "1" }]) {
      const res = await overlay.handler({ httpMethod: "GET", headers: {}, queryStringParameters: query });
      assert.strictEqual(res.statusCode, 400, JSON.stringify(query));
    }
    const mine = await overlay.handler({ httpMethod: "GET", headers: {}, queryStringParameters: { me: ok, list: "1" } });
    assert.strictEqual(mine.statusCode, 200);
    assert.strictEqual(JSON.parse(mine.body).reports.length, 1);
  } finally { report.setStore(null); overlay.setStore(null); }
});

// A signed-in person's confirmation is sent with no walker position, so their other devices can show it.
const confirmation = (id, deviceId, extra = {}) => ({ id, deviceId, kind: "place", status: "OPEN_CONFIRMED", ...PLACE, ...extra });

test("a confirmation with no walker position is stored for its device, and never confirms or disputes a place", async () => {
  const store = memoryStore();
  report.setStore(store);
  overlay.setStore(store);
  assert.strictEqual((await post(confirmation("place-confirm-0001", "device-cccc01_padpadpadpadpadpadpadpad"))).statusCode, 200);
  let snapshot = await computed.rebuildComputed(store);
  assert.strictEqual(snapshot.overlay["place:id:node/42"], undefined);
  const response = await overlay.handler({ httpMethod: "GET", headers: {}, queryStringParameters: { me: "device-cccc01_padpadpadpadpadpadpadpad", list: "1" } });
  const [listed] = JSON.parse(response.body).reports;
  assert.strictEqual(listed.target, "place:id:node/42");
  assert.strictEqual(listed.lat, undefined);
  assert.strictEqual((await post(closed("place-closed-0001", "device-aaaa01_padpadpadpadpadpadpadpad"))).statusCode, 200);
  assert.strictEqual((await post(closed("place-closed-0002", "device-bbbb01_padpadpadpadpadpadpadpad"))).statusCode, 200);
  snapshot = await computed.rebuildComputed(store);
  assert.strictEqual(snapshot.overlay["place:id:node/42"].s, "questioned");
  assert.ok(!snapshot.conflicts.includes("place:id:node/42"));
});

test("a report on the place with the longest id in the data is accepted", async () => {
  const places = require("../data/boot-places.json");
  const ids = JSON.stringify(places).match(/"id":"[^"]+"/g).map((m) => m.slice(6, -1));
  const longest = ids.reduce((a, b) => (b.length > a.length ? b : a));
  assert.ok(longest.length >= 74, longest);
  const store = memoryStore();
  report.setStore(store);
  const response = await post(confirmation("place-confirm-0002", "device-cccc01_padpadpadpadpadpadpadpad", { target: `place:id:${longest}` }));
  assert.strictEqual(response.statusCode, 200, response.body);
  assert.strictEqual(store.data.get("reports/place-confirm-0002").target, `place:id:${longest}`);
});
