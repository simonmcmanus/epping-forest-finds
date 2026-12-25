"use strict";

// What the app shows must equal what the server paid: the total never depends on the phone's clock, the check card
// promises what a verify pays, and Your Finds rows add up to the total with linked devices.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const consensus = require("../netlify/functions/lib/community-consensus.js");
const computed = require("../netlify/functions/lib/community-computed.js");
const overlay = require("../netlify/functions/community-overlay.js");
const reportApi = require("../netlify/functions/community-report.js");

const dev = (n) => `device-bbbb0${n}_padpadpadpadpadpadpadpad`;
const HERE = { lat: 51.64, lon: 0.01 };
let seq = 0;
const nextId = () => `disp-${String(++seq).padStart(6, "0")}`;
const base = Date.parse("2026-12-01T10:00:00Z");

function memoryStore(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    async get(key) { return data.has(key) ? JSON.parse(JSON.stringify(data.get(key))) : null; },
    async put(key, value) { data.set(key, JSON.parse(JSON.stringify(value))); },
    async putIfNew(key, value) { if (data.has(key)) return false; data.set(key, JSON.parse(JSON.stringify(value))); return true; },
    async list(prefix) { return [...data.keys()].filter((k) => k.startsWith(prefix)); },
    async delete(key) { data.delete(key); },
  };
}

const fetchJson = async (url) => (url === "data/trees/index.json" ? { chunks: [{ url: "chunk-1" }] } : { trees: [{ recordNumber: 5, latitude: HERE.lat, longitude: HERE.lon }] });

function loadCommunity({ skewMs = 0, now = () => Date.now() } = {}) {
  const storage = new Map([["ff-features-v1", JSON.stringify({ community: true })]]);
  const listeners = {};
  const noop = () => {};
  class SkewedDate extends Date {
    constructor(...args) { if (args.length) super(...args); else super(SkewedDate.now()); }
    static now() { return now() + skewMs; }
  }
  const context = {
    console,
    crypto: require("node:crypto").webcrypto,
    document: { body: null, querySelector: () => null, querySelectorAll: () => [], getElementById: () => null, addEventListener: noop, createElement: () => ({ setAttribute: noop, appendChild: noop }), activeElement: null },
    window: { addEventListener: (type, fn) => { (listeners[type] ||= []).push(fn); }, matchMedia: () => ({ matches: true }) },
    navigator: { onLine: true },
    localStorage: {
      getItem: (key) => storage.get(String(key)) ?? null,
      setItem: (key, value) => storage.set(String(key), String(value)),
      removeItem: (key) => storage.delete(String(key)),
    },
    state: { userLocation: { latitude: 51.65, longitude: 0.04, isDefault: true } },
    outboxAdd: async () => {},
    outboxList: async () => [],
    Native: { isNative: false },
    outboxFlush: noop,
    fetch: async () => { throw new Error("offline in this test"); },
    CustomEvent: class { constructor(type, init) { this.type = type; this.detail = init && init.detail; } },
    setTimeout,
    clearTimeout,
    AbortSignal,
    Date: SkewedDate, Math, Number, String, JSON, Map, Set, Promise, Object, Array, Boolean, Error,
  };
  context.hasRealLocation = () => false;
  context.globalThis = context;
  vm.createContext(context);
  for (const file of ["js/shared.js", "js/normalize.js", "js/points-currency.js", "js/community.js"]) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, "..", file), "utf8"), context, { filename: file });
  }
  const fire = (type, detail) => { for (const fn of listeners[type] || []) fn({ type, detail }); };
  return { context, storage, fire };
}

// --- The total never depends on the phone's clock ---

test("the server answers a report with its own time, and a retry gets the same time back", async () => {
  const store = memoryStore();
  reportApi.setStore(store);
  const body = JSON.stringify({ id: "clock-report-0001", deviceId: dev(1), kind: "tree", status: "VERIFIED", target: "tree:1", targetLat: HERE.lat, targetLon: HERE.lon, lat: HERE.lat, lon: HERE.lon, accuracy: 5 });
  const send = () => reportApi.handler({ httpMethod: "POST", headers: { "x-nf-client-connection-ip": "9.9.9.9" }, body });
  const before = Date.now();
  const first = JSON.parse((await send()).body);
  assert.equal(first.ok, true);
  assert.ok(first.ts >= before && first.ts <= Date.now(), "the accepted report carries the server's time");
  // The clock moves on before the retry, so a fresh time would differ from the stored one.
  const realNow = Date.now;
  Date.now = () => first.ts + 60e3;
  let again;
  try { again = JSON.parse((await send()).body); } finally { Date.now = realNow; }
  assert.equal(again.duplicate, true);
  assert.equal(again.ts, first.ts, "a repeat answers with the stored report's time, not a new one");
  assert.equal(again.storedAt, undefined, "a repeat never invents a new stored time");
});

test("a report that lands while a snapshot is rebuilding is never counted as already in that snapshot", async () => {
  const realStore = memoryStore();
  let rebuiltAt = 0;
  // The rebuild runs after the request was stamped and before its report is stored.
  const racing = { ...realStore, get: realStore.get, put: realStore.put, list: realStore.list, delete: realStore.delete, putIfNew: async (key, value) => {
    if (key.startsWith("reports/") && !rebuiltAt) {
      await new Promise((resolve) => setImmediate(resolve));
      const spin = Date.now() + 3;
      while (Date.now() < spin);
      await computed.rebuildComputed(realStore, { fetchJson });
      rebuiltAt = (await realStore.get("computed")).generatedAt;
      const stall = Date.now() + 3;
      while (Date.now() < stall);
    }
    return realStore.putIfNew(key, value);
  } };
  reportApi.setStore(racing);
  const body = JSON.stringify({ id: "race-report-0001", deviceId: dev(2), kind: "tree", status: "VERIFIED", target: "tree:1", targetLat: HERE.lat, targetLon: HERE.lon, lat: HERE.lat, lon: HERE.lon, accuracy: 5 });
  const answer = JSON.parse((await reportApi.handler({ httpMethod: "POST", headers: { "x-nf-client-connection-ip": "9.9.9.8" }, body })).body);
  assert.ok(rebuiltAt > 0, "the rebuild ran during the request");
  assert.ok(answer.ts <= rebuiltAt, "the stored report time predates the rebuild (the stamp was taken first)");
  assert.ok(answer.storedAt > rebuiltAt, "the time given to the app is after the report was stored");
  const { context, storage, fire } = loadCommunity();
  storage.set("ff-community-local-v1", JSON.stringify({ "tree:1": { id: "race-report-0001", status: "VERIFIED", ts: Date.now() } }));
  fire("outbox:sent", { item: { id: "race-report-0001", url: "/api/community/report" }, ok: true, response: answer });
  const local = JSON.parse(storage.get("ff-community-local-v1"));
  assert.equal(context.communityDisplayScore({ points: 0, verified: 0, generatedAt: rebuiltAt }, local, new Set()).points, 1, "the coin still counts as pending");
});

for (const skewHours of [2, -2]) {
  test(`a phone clock ${Math.abs(skewHours)} h ${skewHours > 0 ? "fast" : "slow"} shows the same total as a correct one, once the server accepted the check`, () => {
    const serverNow = Date.now();
    const shown = (skewMs, snapshot) => {
      const { context, storage, fire } = loadCommunity({ skewMs });
      // The check is made on the phone (its clock), then the outbox delivers it and the server answers with its own time.
      const phoneTs = Date.now() + skewMs;
      storage.set("ff-community-local-v1", JSON.stringify({ "tree:1": { id: "clock-report-0001", status: "VERIFIED", ts: phoneTs } }));
      fire("outbox:sent", { item: { id: "clock-report-0001", url: "/api/community/report" }, ok: true, response: { ok: true, ts: serverNow } });
      const local = JSON.parse(storage.get("ff-community-local-v1"));
      return context.communityDisplayScore(snapshot, local, new Set()).points;
    };
    // A snapshot built after the check (it includes the coin) and one built before it (it does not).
    const after = { points: 2, verified: 1, generatedAt: serverNow + 60e3 };
    const beforeIt = { points: 0, verified: 0, generatedAt: serverNow - 30 * 60e3 };
    assert.equal(shown(0, after), 2, "a correct clock: the snapshot already includes it");
    assert.equal(shown(skewHours * 3600e3, after), 2, "a wrong clock must not count the coin twice or drop it");
    assert.equal(shown(0, beforeIt), 1);
    assert.equal(shown(skewHours * 3600e3, beforeIt), 1, "a wrong clock must not hide the coin just earned");
  });
}

// --- The check card promises what a verify pays ---

const near = (extra) => ({ id: nextId(), kind: "tree", target: "tree:1", targetLat: HERE.lat, targetLon: HERE.lon, lat: HERE.lat, lon: HERE.lon, accuracy: 5, ...extra });
const STATES = {
  unchecked: [],
  "one verify": ["VERIFIED"],
  "two verifies": ["VERIFIED", "VERIFIED"],
  "one problem": ["NOT_HERE"],
  "two problems (questioned)": ["NOT_HERE", "NOT_HERE"],
  "verify and a problem (conflict)": ["VERIFIED", "NOT_HERE"],
  "verify and two problems (questioned)": ["VERIFIED", "NOT_HERE", "NOT_HERE"],
  "far verify only": ["FAR"],
  "first verifier changed their mind, nobody else verified": ["FLIP"],
  "first verifier changed their mind, two problems": ["FLIP", "NOT_HERE"],
};

function history(statuses) {
  const reports = [];
  let n = 0;
  for (const s of statuses) {
    n += 1;
    const ts = base + n * 1000;
    if (s === "FAR") reports.push(near({ deviceId: dev(n), status: "VERIFIED", lat: 51.7, ts }));
    else if (s === "FLIP") {
      reports.push(near({ deviceId: dev(n), status: "VERIFIED", ts }));
      reports.push(near({ deviceId: dev(n), status: "NOT_HERE", ts: ts + 500 }));
    } else reports.push(near({ deviceId: dev(n), status: s, ts }));
  }
  return reports;
}

for (const [name, statuses] of Object.entries(STATES)) {
  test(`a tree with ${name}: the check card promises exactly what the verify is paid`, async () => {
    const reports = history(statuses);
    // What the server pays a new person who then verifies it next to the tree.
    const stranger = near({ deviceId: dev(9), status: "VERIFIED", ts: base + 60e3 });
    const paid = consensus.computeCommunityState([...reports, stranger]).scores[dev(9)].points;
    // What the card says, from the public overlay the app downloads.
    const store = memoryStore();
    for (const [i, r] of reports.entries()) await store.put(`reports/${i}`, r);
    await computed.rebuildComputed(store, { fetchJson });
    overlay.setStore(store);
    const response = JSON.parse((await overlay.handler({ httpMethod: "GET", headers: {}, queryStringParameters: {} })).body);
    const { context } = loadCommunity();
    context.communityApplyOverlay(response);
    const promised = context.communityVerifyPoints(context.communityPayoutKind("tree:1"));
    assert.equal(promised, paid, `the card promises ${promised} but the server pays ${paid}`);
  });
}

// --- A tree with disagreeing reports is not shown as unchecked ---

test("a tree with disagreeing near reports reads as being reviewed, pays 2 and has no unchecked cue", async () => {
  const store = memoryStore();
  for (const [i, r] of history(["VERIFIED", "NOT_HERE"]).entries()) await store.put(`reports/${i}`, r);
  await computed.rebuildComputed(store, { fetchJson });
  overlay.setStore(store);
  const response = JSON.parse((await overlay.handler({ httpMethod: "GET", headers: {}, queryStringParameters: {} })).body);
  const { context, storage } = loadCommunity();
  // Standing at the tree, someone who has taken part before (a new walker has the row cue held back anyway).
  context.state.userLocation = { latitude: HERE.lat, longitude: HERE.lon };
  context.state.walkingDistanceMinutes = 10;
  context.hasRealLocation = () => true;
  context.walkingDistanceToMetres = () => 800;
  storage.set("ff-community-score-v1", JSON.stringify({ points: 3 }));
  context.communityApplyOverlay(response);
  const tree = { recordNumber: 1, latitude: HERE.lat, longitude: HERE.lon };

  const card = context.communityCardParts("tree", tree).html;
  assert.match(card, />Being reviewed</);
  assert.match(card, /You&#039;ll get <span[^>]*aria-label="2 coins"/, "the card promises the 2 coins the server pays");
  assert.doesNotMatch(card, /Be the first to check|community-check-high-value|community-high-value-lead/);
  assert.equal(context.communityTreeHighValue(tree), "", "no gold pin");
  assert.doesNotMatch(context.communityNearestClueInnerHtml("tree:1", undefined, tree), /Not checked yet/);

  await context.communitySubmitReport({ target: "tree:1", status: "VERIFIED", targetLat: HERE.lat, targetLon: HERE.lon, accuracy: 5 });
  const local = JSON.parse([...storage].find(([key]) => key.startsWith("ff-community-local"))[1]);
  assert.equal(context.communityDisplayScore({ points: 0, verified: 0, generatedAt: response.generatedAt }, local, new Set()).points, 2);
});

// --- Your Finds rows add up to the total with linked devices ---

async function rebuilt(reports, links) {
  const store = memoryStore();
  for (const [device, account] of Object.entries(links)) await store.put(`devicelink/${device}`, { account });
  for (const [i, r] of reports.entries()) await store.put(`reports/${i}`, r);
  for (const d of new Set(reports.map((r) => r.deviceId))) await store.put(`mine/${d}`, reports.filter((r) => r.deviceId === d));
  await computed.rebuildComputed(store, { fetchJson });
  overlay.setStore(store);
  return store;
}

// The rows one device shows: its own record per tree, the account's other devices' reports from the server's list.
async function rowSum(device, reports, accountDevices = [device]) {
  const { context, storage } = loadCommunity();
  const latest = new Map();
  for (const r of reports.filter((x) => x.deviceId === device)) {
    const key = r.target || `new:${r.tagNumber}`;
    if (!latest.has(key) || r.ts >= latest.get(key).ts) latest.set(key, r);
  }
  storage.set("ff-community-local-v1", JSON.stringify(Object.fromEntries([...latest].map(([key, r]) => [key, { id: r.id, status: r.status, ts: r.ts, lat: r.lat, lon: r.lon, ...(r.lat === 51.7 ? { far: true } : {}) }]))));
  // Signed in, the server's list is every device on the account (devicesForRequest); the handler is asked per device here.
  context.fetch = async () => {
    const parts = [];
    for (const me of accountDevices) parts.push(...JSON.parse((await overlay.handler({ httpMethod: "GET", headers: {}, queryStringParameters: { me, list: "1" } })).body).reports);
    parts.sort((a, b) => b.ts - a.ts);
    return { ok: true, json: async () => ({ reports: parts }) };
  };
  await context.communityRefreshLog();
  const outcomes = JSON.parse(storage.get("ff-community-log-v1"));
  const adventurePaid = context.communityReadAdventurePaid();
  const coinsPaid = context.communityReadCoinsPaid();
  const local = JSON.parse(storage.get("ff-community-local-v1"));
  const rows = [...Object.entries(local).map(([key, entry]) => ({ key, entry })), ...context.communityOlderPaidRows(local)];
  return rows.reduce((sum, { key, entry }) => sum + (context.communityFindPoints(entry, outcomes[entry.id] || "pending", outcomes[entry.id] !== undefined, adventurePaid.has(entry.id), key, coinsPaid).total || 0), 0);
}

test("with devices linked to one account, the rows on each screen add up to the total it shows", async () => {
  const statuses = ["VERIFIED", "VERIFIED", "VERIFIED", "NOT_HERE", "FAR", "NEW_TREE"];
  let state = 7;
  const rnd = (k) => { state = (state * 1103515245 + 12345) & 0x7fffffff; return Math.floor(state / 65536) % k; };
  const bad = [];
  for (let run = 0; run < 60; run += 1) {
    const devices = [1, 2, 3].map(dev);
    const reports = [];
    for (let i = 0; i < 9; i += 1) {
      const s = statuses[rnd(statuses.length)];
      const d = devices[rnd(3)];
      const tree = 1 + rnd(3);
      const ts = base + run * 1e6 + i * 1000;
      if (s === "NEW_TREE") reports.push({ id: nextId(), deviceId: d, kind: "tree", status: s, tagNumber: `Z${rnd(2)}`, lat: HERE.lat, lon: HERE.lon, accuracy: 5, ts });
      else reports.push(near({ deviceId: d, target: `tree:${tree}`, status: s === "FAR" ? "VERIFIED" : s, ...(s === "FAR" ? { lat: 51.7 } : {}), ts }));
    }
    const store = await rebuilt(reports, { [devices[0]]: "acct-x", [devices[1]]: "acct-x" });
    for (const d of devices.slice(1, 2)) {
      const total = (await computed.loadScore(store, d)).points + (await computed.loadScore(store, devices[0])).points;
      const rows = await rowSum(d, reports, [devices[0], devices[1]]);
      if (rows !== total) bad.push({ run, rows, total });
    }
  }
  assert.deepEqual(bad, [], "screens whose rows differ from the total");
});
