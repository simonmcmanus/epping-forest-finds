/**
 * GET /api/admin/pin-corrections (netlify/functions/admin-pin-corrections.js): trees whose pin walkers say is a little off.
 * Admin only; built at rebuild from near, latest-per-voter VERIFIED_OFFSET reports; never anything that identifies a reporter.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const handlerModule = require("../netlify/functions/admin-pin-corrections.js");
const adminAuth = require("../netlify/functions/lib/admin-auth.js");
const auth = require("../netlify/functions/lib/auth-session.js");
const computed = require("../netlify/functions/lib/community-computed.js");
const { computeCommunityState, distanceMetres } = require("../netlify/functions/lib/community-consensus.js");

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

const PRIVATE = ["device-secret-aaaa", "device-secret-bbbb", "device-secret-cccc", "private note text", "photo-private-0001", "acct-hash-private-9999", "report-private-"];
let seq = 0;
// A walker standing 4 m from the listed pin, saying the tree is there but the pin is a little off.
function offset(overrides = {}) {
  seq += 1;
  return {
    id: `report-private-${String(seq).padStart(4, "0")}`,
    deviceId: "device-secret-aaaa",
    kind: "tree", target: "tree:77", status: "VERIFIED_OFFSET",
    targetLat: 51.64, targetLon: 0.01, lat: 51.64003, lon: 0.01003, newLat: 51.64003, newLon: 0.01003, accuracy: 5,
    note: "private note text", photoId: "photo-private-0001",
    ts: 1_700_000_000_000 + seq,
    ...overrides,
  };
}
const verified = (overrides = {}) => offset({ status: "VERIFIED", newLat: undefined, newLon: undefined, accuracy: undefined, ...overrides });
const rowsOf = (reports, owners = null) => computeCommunityState(reports, [], owners).adminPinCorrections;

test("a tree with a near pin-off report gets one row with the listed and mean reported positions, the offset and the counts", () => {
  const rows = rowsOf([
    offset({ deviceId: "device-secret-aaaa", newLat: 51.64004, newLon: 0.01004, lat: 51.64004, lon: 0.01004, accuracy: 8, ts: 1000 }),
    offset({ deviceId: "device-secret-bbbb", newLat: 51.64006, newLon: 0.01006, lat: 51.64006, lon: 0.01006, accuracy: 3, ts: 3000 }),
    verified({ deviceId: "device-secret-cccc", ts: 2000 }),
  ]);
  assert.equal(rows.length, 1);
  const row = rows[0];
  assert.equal(row.key, "tree:77");
  assert.equal(row.listedLat, 51.64); assert.equal(row.listedLon, 0.01);
  assert.equal(row.reportedLat, 51.64005); assert.equal(row.reportedLon, 0.01005);
  assert.equal(row.offsetMetres, Math.round(distanceMetres(51.64, 0.01, 51.64005, 0.01005)));
  assert.equal(row.n, 2);
  assert.equal(row.verifiers, 1);
  assert.equal(row.accuracyMetres, 3);
  assert.equal(row.t, 3000);
});

test("only near reports count, and only a device's latest report", () => {
  const far = offset({ deviceId: "device-secret-bbbb", targetLat: 51.65, targetLon: 0.01 }); // 1 km from the pin
  const changed = [
    offset({ deviceId: "device-secret-aaaa", ts: 1000 }),
    verified({ deviceId: "device-secret-aaaa", ts: 2000 }), // changed their mind: now says it is right
  ];
  assert.deepEqual(rowsOf([far, ...changed]), []);
  const rows = rowsOf([offset({ deviceId: "device-secret-aaaa", ts: 1000 }), verified({ deviceId: "device-secret-aaaa", ts: 2000 }), offset({ deviceId: "device-secret-aaaa", ts: 3000 })]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].n, 1);
  assert.equal(rows[0].verifiers, 0);
});

test("devices linked to one account are one voice", () => {
  const rows = rowsOf([offset({ deviceId: "device-secret-aaaa", ts: 1 }), offset({ deviceId: "device-secret-bbbb", ts: 2 })], { "device-secret-aaaa": "acct-hash-private-9999", "device-secret-bbbb": "acct-hash-private-9999" });
  assert.equal(rows[0].n, 1);
});

test("rows are whitelisted fields only and hold no device, account, note, photo or report id", () => {
  const rows = rowsOf([offset({ deviceId: "device-secret-aaaa" }), offset({ deviceId: "device-secret-bbbb" })]);
  assert.deepEqual(Object.keys(rows[0]).sort(), ["accuracyMetres", "key", "listedLat", "listedLon", "n", "offsetMetres", "reportedLat", "reportedLon", "t", "verifiers"]);
  const blob = computed.adminPinCorrectionsBlob(rows, 5);
  assert.deepEqual(Object.keys(blob).sort(), ["generatedAt", "rows", "truncated"]);
  for (const secret of PRIVATE) assert.ok(!JSON.stringify(blob).includes(secret), secret);
});

test("rows sort by reporters then offset, are capped at 2,000 and say how many were left off", () => {
  const mk = (key, n, offsetMetres) => ({ key, listedLat: 1, listedLon: 1, reportedLat: 1, reportedLon: 1, offsetMetres, n, verifiers: 0, accuracyMetres: 1, t: 1 });
  const small = computed.adminPinCorrectionsBlob([mk("tree:1", 1, 9), mk("tree:2", 2, 3), mk("tree:3", 2, 8)], 5);
  assert.deepEqual(small.rows.map((r) => r.key), ["tree:3", "tree:2", "tree:1"]);
  const many = Array.from({ length: computed.ADMIN_REPORTS_MAX_PINS + 5 }, (_, i) => mk(`tree:${i}`, 1, 1));
  const big = computed.adminPinCorrectionsBlob(many, 5);
  assert.equal(big.rows.length, computed.ADMIN_REPORTS_MAX_PINS);
  assert.equal(big.truncated, 5);
});

// --- endpoint ---
const bearer = (extra = {}) => ({ httpMethod: "GET", headers: { authorization: "Bearer s3cret-pass", ...extra } });
const cookie = (sub = "auth0|admin1") => `ff_admin=${encodeURIComponent(auth.sign({ typ: "admin", sub, name: "Ann", exp: Date.now() + 3600000 }, adminAuth.adminKey(KEY)))}`;
const call = async (event) => { const response = await handlerModule.handler(event); return { ...response, json: JSON.parse(response.body) }; };
async function seed(reports, extra = {}) {
  const store = memoryStore();
  reports.forEach((r) => store.data.set(`reports/${r.id}`, r));
  for (const [key, value] of Object.entries(extra)) store.data.set(key, value);
  handlerModule.setStore(store);
  return store;
}

test("no credentials, a wrong password, or a cookie without the CSRF header is 401; other methods 405; never cached", () => withEnv(async () => {
  await seed([offset()]);
  for (const event of [
    { httpMethod: "GET", headers: {} },
    { httpMethod: "GET", headers: { authorization: "Bearer wrong" } },
    { httpMethod: "GET", headers: { cookie: cookie() } },
  ]) {
    const response = await call(event);
    assert.equal(response.statusCode, 401);
    assert.deepEqual(response.json, { error: "Unauthorized" });
    assert.equal(response.headers["Cache-Control"], "no-store");
  }
  const post = await handlerModule.handler({ ...bearer(), httpMethod: "POST" });
  assert.equal(post.statusCode, 405);
  assert.equal(post.headers.Allow, "GET");
}));

test("the password and the dashboard cookie both get the rows, and the response leaks nothing about reporters", () => withEnv(async () => {
  const store = await seed([offset({ deviceId: "device-secret-aaaa" }), offset({ deviceId: "device-secret-bbbb" })], { "devicelink/device-secret-aaaa": { account: "acct-hash-private-9999" } });
  await computed.rebuildComputed(store);
  const byPassword = await call(bearer());
  const byCookie = await call({ httpMethod: "GET", headers: { cookie: cookie(), "X-Requested-With": "admin" } });
  for (const response of [byPassword, byCookie]) {
    assert.equal(response.statusCode, 200);
    assert.equal(response.headers["Cache-Control"], "no-store");
    assert.equal(response.json.rows.length, 1);
    assert.equal(response.json.rows[0].n, 2);
  }
  const body = (await handlerModule.handler(bearer())).body;
  for (const secret of PRIVATE) assert.ok(!body.includes(secret), secret);
}));

test("a stored blob with extra fields is answered with the named fields only", () => withEnv(async () => {
  const store = memoryStore();
  store.data.set("admin-pin-corrections", { generatedAt: 5, truncated: 0, deviceId: "device-secret-aaaa", rows: [{ key: "tree:1", listedLat: 51.6, listedLon: 0.1, reportedLat: 51.6, reportedLon: 0.1, offsetMetres: 4, n: 1, verifiers: 0, accuracyMetres: 5, t: 9, deviceId: "device-secret-aaaa", note: "private note text" }] });
  handlerModule.setStore(store);
  const body = (await handlerModule.handler(bearer())).body;
  assert.ok(!body.includes("device-secret-aaaa") && !body.includes("private note text"));
  assert.equal(JSON.parse(body).rows.length, 1);
}));

test("a missing blob is rebuilt once; an empty ledger answers empty; a store failure is 503", () => withEnv(async () => {
  const store = await seed([offset({ deviceId: "device-secret-aaaa" })]);
  assert.equal(store.data.has("admin-pin-corrections"), false);
  assert.equal((await call(bearer())).json.rows.length, 1);
  assert.equal(store.data.has("admin-pin-corrections"), true);
  await seed([]);
  const empty = await call(bearer());
  assert.equal(empty.statusCode, 200);
  assert.deepEqual(empty.json.rows, []);
  handlerModule.setStore({ async get() { throw new Error("blobs down"); }, async put() { throw new Error("blobs down"); }, async list() { return []; } });
  const failed = await call(bearer());
  assert.equal(failed.statusCode, 503);
  assert.equal(failed.headers["Cache-Control"], "no-store");
}));
