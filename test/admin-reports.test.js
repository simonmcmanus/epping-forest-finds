/**
 * GET /api/admin/reports (netlify/functions/admin-reports.js): the place pins behind the admin map's Reports layer.
 *
 * Admin only; built from the snapshot a rebuild stores, one pin per place; never anything that identifies a reporter.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const adminReports = require("../netlify/functions/admin-reports.js");
const adminAuth = require("../netlify/functions/lib/admin-auth.js");
const auth = require("../netlify/functions/lib/auth-session.js");
const computed = require("../netlify/functions/lib/community-computed.js");

const KEY = "k".repeat(40);
const AUTH_ENV = { AUTH0_DOMAIN: "tenant.example.auth0.test", AUTH0_CLIENT_ID: "client-id-1", AUTH0_CLIENT_SECRET: "client-secret-1", AUTH_SECRET: KEY };
const NAMES = [...Object.keys(AUTH_ENV), "ADMIN_SUBJECTS", "ADMIN_PASSWORD"];
const ENV = { ...AUTH_ENV, ADMIN_SUBJECTS: "auth0|admin1", ADMIN_PASSWORD: "s3cret-pass" };

async function withEnv(run) {
  const saved = Object.fromEntries(NAMES.map((n) => [n, process.env[n]]));
  for (const n of NAMES) delete process.env[n];
  Object.assign(process.env, ENV);
  try { return await run(); } finally { for (const n of NAMES) { if (saved[n] === undefined) delete process.env[n]; else process.env[n] = saved[n]; } }
}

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

const PRIVATE = ["device-secret-aaaa_padpadpadpadpadpadpadpad", "device-secret-bbbb_padpadpadpadpadpadpadpad", "device-secret-cccc_padpadpadpadpadpadpadpad", "Shutters down, call me on 07700 900123", "photo-private-0001", "acct-hash-private-9999", "report-private-"];
let seq = 0;
function placeReport(overrides) {
  seq += 1;
  return {
    id: `report-private-${String(seq).padStart(4, "0")}`,
    deviceId: "device-secret-aaaa_padpadpadpadpadpadpadpad",
    kind: "place",
    target: "place:id:node/1",
    status: "CLOSED",
    targetLat: 51.66, targetLon: 0.04, lat: 51.66, lon: 0.04,
    note: "Shutters down, call me on 07700 900123",
    photoId: "photo-private-0001",
    ts: 1_700_000_000_000 + seq,
    ...overrides,
  };
}

async function seed(reports, extra = {}) {
  const store = memoryStore();
  reports.forEach((r) => store.data.set(`reports/${r.id}`, r));
  for (const [key, value] of Object.entries(extra)) store.data.set(key, value);
  adminReports.setStore(store);
  return store;
}

const bearer = (extra = {}) => ({ httpMethod: "GET", headers: { authorization: "Bearer s3cret-pass", ...extra } });
const cookie = (sub = "auth0|admin1") => `ff_admin=${encodeURIComponent(auth.sign({ typ: "admin", sub, name: "Ann", exp: Date.now() + 3600000 }, adminAuth.adminKey(KEY)))}`;
const call = async (event) => { const response = await adminReports.handler(event); return { ...response, json: JSON.parse(response.body) }; };

test("a request with no credentials, a wrong password, or a cookie without the CSRF header is refused with 401", () => withEnv(async () => {
  await seed([placeReport({})]);
  for (const event of [
    { httpMethod: "GET", headers: {} },
    { httpMethod: "GET", headers: { authorization: "Bearer wrong" } },
    { httpMethod: "GET", headers: { cookie: cookie() } },
    { httpMethod: "GET", headers: { cookie: cookie("auth0|stranger"), "X-Requested-With": "admin" } },
  ]) {
    const response = await call(event);
    assert.equal(response.statusCode, 401);
    assert.deepEqual(response.json, { error: "Unauthorized" });
    assert.equal(response.headers["Cache-Control"], "no-store");
  }
}));

test("the password and the signed-in dashboard cookie (with its CSRF header) both get the pins, never cached", () => withEnv(async () => {
  await seed([placeReport({}), placeReport({ deviceId: "device-secret-bbbb_padpadpadpadpadpadpadpad" })]);
  const byPassword = await call(bearer());
  const byCookie = await call({ httpMethod: "GET", headers: { cookie: cookie(), "X-Requested-With": "admin" } });
  for (const response of [byPassword, byCookie]) {
    assert.equal(response.statusCode, 200);
    assert.equal(response.headers["Cache-Control"], "no-store");
    assert.equal(response.json.pins.length, 1);
  }
  assert.equal((await call({ ...bearer(), httpMethod: "POST" })).statusCode, 405);
}));

test("a place with agreeing, conflicting and new reports gets one pin each, with the right outcome, count and date", () => withEnv(async () => {
  const reports = [
    // two people say it closed: accepted
    placeReport({ target: "place:id:node/1", deviceId: "device-secret-aaaa_padpadpadpadpadpadpadpad", ts: 1000 }),
    placeReport({ target: "place:id:node/1", deviceId: "device-secret-bbbb_padpadpadpadpadpadpadpad", ts: 3000 }),
    // one confirms and one says renamed: conflicting
    placeReport({ target: "place:id:node/2", targetLat: 51.67, targetLon: 0.05, lat: 51.67, lon: 0.05, status: "OPEN_CONFIRMED", deviceId: "device-secret-aaaa_padpadpadpadpadpadpadpad", ts: 2000 }),
    placeReport({ target: "place:id:node/2", targetLat: 51.67, targetLon: 0.05, lat: 51.67, lon: 0.05, status: "RENAMED", deviceId: "device-secret-bbbb_padpadpadpadpadpadpadpad", ts: 4000 }),
    // one lone report: pending
    placeReport({ target: "place:id:node/3", targetLat: 51.68, targetLon: 0.06, lat: 51.68, lon: 0.06, status: "DETAILS_CHANGED", deviceId: "device-secret-cccc_padpadpadpadpadpadpadpad", ts: 5000 }),
    // a missing place found by one person, then a second at the same spot: new, then new-confirmed
    placeReport({ target: undefined, status: "NEW_PLACE", lat: 51.69, lon: 0.07, targetLat: undefined, targetLon: undefined, deviceId: "device-secret-aaaa_padpadpadpadpadpadpadpad", ts: 6000 }),
    placeReport({ target: undefined, status: "NEW_PLACE", lat: 51.69, lon: 0.07, targetLat: undefined, targetLon: undefined, deviceId: "device-secret-bbbb_padpadpadpadpadpadpadpad", ts: 7000 }),
    placeReport({ target: undefined, status: "NEW_PLACE", lat: 51.7, lon: 0.08, targetLat: undefined, targetLon: undefined, deviceId: "device-secret-cccc_padpadpadpadpadpadpadpad", ts: 8000 }),
  ];
  const store = await seed(reports);
  await computed.rebuildComputed(store);
  const { json } = await call(bearer());
  const pin = (key) => json.pins.find((p) => p.key === key);
  assert.equal(json.pins.length, 5);
  assert.equal(json.unplaced, 0);
  assert.deepEqual(pin("place:id:node/1"), { key: "place:id:node/1", lat: 51.66, lon: 0.04, status: "questioned", st: "CLOSED", outcome: "accepted", n: 2, t: 3000 });
  assert.deepEqual(pin("place:id:node/2"), { key: "place:id:node/2", lat: 51.67, lon: 0.05, status: "conflict", st: "RENAMED", outcome: "conflicting", n: 2, t: 4000 });
  assert.deepEqual(pin("place:id:node/3"), { key: "place:id:node/3", lat: 51.68, lon: 0.06, status: "reported", st: "DETAILS_CHANGED", outcome: "pending", n: 1, t: 5000 });
  const confirmedNew = json.pins.find((p) => p.status === "new-confirmed");
  assert.deepEqual(confirmedNew, { key: confirmedNew.key, lat: 51.69, lon: 0.07, status: "new-confirmed", st: "NEW_PLACE", outcome: "accepted", n: 2, t: 7000 });
  assert.match(confirmedNew.key, /^new:place:/);
  const single = json.pins.find((p) => p.status === "new");
  assert.equal(single.outcome, "pending");
  assert.equal(single.n, 1);
  // newest first
  assert.deepEqual(json.pins.map((p) => p.t), [8000, 7000, 5000, 4000, 3000]);
}));

test("the response and the stored blob hold no device, account, note, photo or report id", () => withEnv(async () => {
  const reports = [
    placeReport({ deviceId: "device-secret-aaaa_padpadpadpadpadpadpadpad" }),
    placeReport({ deviceId: "device-secret-bbbb_padpadpadpadpadpadpadpad" }),
    placeReport({ target: undefined, status: "NEW_PLACE", lat: 51.69, lon: 0.07, targetLat: undefined, targetLon: undefined, deviceId: "device-secret-cccc_padpadpadpadpadpadpadpad" }),
  ];
  const store = await seed(reports, {
    "devicelink/device-secret-aaaa_padpadpadpadpadpadpadpad": { account: "acct-hash-private-9999" },
    "devicelink/device-secret-bbbb_padpadpadpadpadpadpadpad": { account: "acct-hash-private-9999" },
  });
  await computed.rebuildComputed(store);
  const body = (await adminReports.handler(bearer())).body;
  const stored = JSON.stringify(store.data.get("admin-reports"));
  for (const secret of PRIVATE) {
    assert.ok(!body.includes(secret), `response leaks ${secret}`);
    assert.ok(!stored.includes(secret), `stored blob leaks ${secret}`);
  }
  for (const word of ["deviceId", "account", "session", "owner", "note", "photo", "ip\""]) {
    assert.ok(!body.includes(word), `response has a "${word}" field`);
  }
  const allowed = ["key", "lat", "lon", "status", "st", "outcome", "n", "t"].sort();
  for (const pin of JSON.parse(body).pins) assert.deepEqual(Object.keys(pin).sort(), allowed);
  assert.deepEqual(Object.keys(JSON.parse(body)).sort(), ["generatedAt", "moved", "pins", "truncated", "unplaced"]);
}));

test("a stored blob with extra fields is still answered with the named fields only", () => withEnv(async () => {
  const store = memoryStore();
  store.data.set("admin-reports", { generatedAt: 5, unplaced: 0, deviceId: "device-secret-aaaa_padpadpadpadpadpadpadpad", pins: [{ key: "place:x", lat: 51.6, lon: 0.1, status: "questioned", st: "CLOSED", outcome: "accepted", n: 2, t: 9, deviceId: "device-secret-aaaa_padpadpadpadpadpadpadpad", note: "private note" }] });
  adminReports.setStore(store);
  const body = (await adminReports.handler(bearer())).body;
  assert.ok(!body.includes("device-secret-aaaa_padpadpadpadpadpadpadpad") && !body.includes("private note"));
  assert.equal(JSON.parse(body).pins.length, 1);
}));

test("places the snapshot has no position for are counted as unplaced, not pinned", () => withEnv(async () => {
  const store = await seed([
    placeReport({ target: "place:id:node/9", targetLat: undefined, targetLon: undefined, lat: undefined, lon: undefined, deviceId: "device-secret-aaaa_padpadpadpadpadpadpadpad" }),
    placeReport({ target: "place:id:node/10", targetLat: undefined, targetLon: undefined, lat: undefined, lon: undefined, deviceId: "device-secret-bbbb_padpadpadpadpadpadpadpad" }),
    placeReport({ target: "place:id:node/1" }),
  ]);
  await computed.rebuildComputed(store);
  const { json } = await call(bearer());
  assert.equal(json.unplaced, 2);
  assert.deepEqual(json.pins.map((p) => p.key), ["place:id:node/1"]);
}));

test("trees are never pinned, however many people question them", () => withEnv(async () => {
  const tree = (deviceId, ts) => ({ id: `tree-report-${deviceId.slice(-4)}`, deviceId, kind: "tree", target: "tree:77", status: "NOT_HERE", targetLat: 51.64, targetLon: 0.01, lat: 51.64, lon: 0.01, ts });
  const store = await seed([tree("device-secret-aaaa_padpadpadpadpadpadpadpad", 1), tree("device-secret-bbbb_padpadpadpadpadpadpadpad", 2), placeReport({})]);
  await computed.rebuildComputed(store);
  const { json } = await call(bearer());
  assert.deepEqual(json.pins.map((p) => p.key), ["place:id:node/1"]);
  assert.equal(json.unplaced, 0);
}));

test("when no pins have been stored yet the layer rebuilds once and answers from that", () => withEnv(async () => {
  const store = await seed([placeReport({}), placeReport({ deviceId: "device-secret-bbbb_padpadpadpadpadpadpadpad" })]);
  assert.equal(store.data.has("admin-reports"), false);
  const first = await call(bearer());
  assert.equal(first.json.pins.length, 1);
  assert.equal(store.data.has("admin-reports"), true);
  // answered from the stored blob now, whatever the ledger gains meanwhile
  store.data.set("reports/late-report-0001", placeReport({ target: "place:id:node/5", id: "late-report-0001", deviceId: "device-secret-cccc_padpadpadpadpadpadpadpad" }));
  assert.equal((await call(bearer())).json.pins.length, 1);
}));

test("with no place reports at all the answer is empty, not an error", () => withEnv(async () => {
  await seed([]);
  const { statusCode, json } = await call(bearer());
  assert.equal(statusCode, 200);
  assert.deepEqual({ pins: json.pins, unplaced: json.unplaced }, { pins: [], unplaced: 0 });
}));

test("a null or empty target position is not pinned at 0,0, and an out-of-range one is refused", () => withEnv(async () => {
  const report = require("../netlify/functions/community-report.js");
  const store = memoryStore();
  report.setStore(store);
  adminReports.setStore(store);
  const post = (body) => report.handler({ httpMethod: "POST", headers: {}, body: JSON.stringify(body) });
  const base = { kind: "place", status: "CLOSED", target: "place:id:node/77" };
  assert.equal((await post({ ...base, id: "nullpos-0001", deviceId: "device-secret-aaaa_padpadpadpadpadpadpadpad", targetLat: null, targetLon: "", lat: null, lon: "" })).statusCode, 200);
  assert.equal((await post({ ...base, id: "nullpos-0002", deviceId: "device-secret-bbbb_padpadpadpadpadpadpadpad", targetLat: null, targetLon: null })).statusCode, 200);
  assert.equal((await post({ ...base, id: "badpos-0001", deviceId: "device-secret-cccc_padpadpadpadpadpadpadpad", targetLat: 91, targetLon: 0.1 })).statusCode, 400);
  assert.equal((await post({ ...base, id: "badpos-0002", deviceId: "device-secret-cccc_padpadpadpadpadpadpadpad", targetLat: 51.6, targetLon: 181 })).statusCode, 400);
  await computed.rebuildComputed(store);
  const { json } = await call(bearer());
  assert.deepEqual(json.pins, []);
  assert.equal(json.unplaced, 1);
}));

test("the place's position and a missing place's position do not depend on the order reports were read", () => withEnv(async () => {
  const mk = (id, deviceId, lat, ts) => placeReport({ id, deviceId, targetLat: lat, targetLon: 0.04, lat, ts });
  const reports = [mk("order-0001", "device-secret-aaaa_padpadpadpadpadpadpadpad", 51.6601, 10), mk("order-0002", "device-secret-bbbb_padpadpadpadpadpadpadpad", 51.66, 20), mk("order-0003", "device-secret-cccc_padpadpadpadpadpadpadpad", 51.66, 30)];
  const seen = [];
  for (const list of [reports, [...reports].reverse()]) {
    const store = await seed(list);
    await computed.rebuildComputed(store);
    seen.push((await call(bearer())).json.pins[0].lat);
  }
  assert.deepEqual(seen, [51.66, 51.66]);
}));

test("the pins are capped, most recent first, and the overflow is reported", () => {
  const places = Array.from({ length: computed.ADMIN_REPORTS_MAX_PINS + 5 }, (_, i) => ({ key: `place:p${i}`, lat: 51.6, lon: 0.1, status: "reported", st: "CLOSED", outcome: "pending", n: 1, t: i }));
  const blob = computed.adminReportsBlob(places, 1);
  assert.equal(blob.pins.length, computed.ADMIN_REPORTS_MAX_PINS);
  assert.equal(blob.truncated, 5);
  assert.equal(blob.pins[0].t, computed.ADMIN_REPORTS_MAX_PINS + 4);
});

test("the pin count is near reporters only", () => withEnv(async () => {
  const store = await seed([
    placeReport({ id: "near-00001", deviceId: "device-secret-aaaa_padpadpadpadpadpadpadpad" }),
    placeReport({ id: "near-00002", deviceId: "device-secret-bbbb_padpadpadpadpadpadpadpad" }),
    placeReport({ id: "near-00003", deviceId: "device-secret-cccc_padpadpadpadpadpadpadpad", lat: 51.7, lon: 0.2 }),
  ]);
  await computed.rebuildComputed(store);
  assert.equal((await call(bearer())).json.pins[0].n, 2);
}));
