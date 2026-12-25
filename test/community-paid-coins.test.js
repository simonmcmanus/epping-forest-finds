"use strict";

// What a player is paid is decided by the server and shown by the app: every coin in a total appears on a row, the
// register reward needs a near report, and the running total never promises the first-check coin.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const consensus = require("../netlify/functions/lib/community-consensus.js");
const validation = require("../netlify/functions/lib/community-validation.js");
const computed = require("../netlify/functions/lib/community-computed.js");
const { POINTS } = require("../netlify/functions/lib/community-points.js");
const overlay = require("../netlify/functions/community-overlay.js");

const dev = (n) => `device-aaaa0${n}_padpadpadpadpadpadpadpad`;
const HERE = { lat: 51.64, lon: 0.01 };
let seq = 0;
function report(overrides) {
  seq += 1;
  return {
    id: `paid-${String(seq).padStart(4, "0")}`, deviceId: dev(1), kind: "tree", target: "tree:1", status: "VERIFIED",
    targetLat: HERE.lat, targetLon: HERE.lon, lat: HERE.lat, lon: HERE.lon, ts: seq, ...overrides,
  };
}

function memoryStore(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    async get(key) { return data.has(key) ? JSON.parse(JSON.stringify(data.get(key))) : null; },
    async put(key, value) { data.set(key, JSON.parse(JSON.stringify(value))); },
    async list(prefix) { return [...data.keys()].filter((k) => k.startsWith(prefix)); },
    async delete(key) { data.delete(key); },
  };
}

// --- #1073: a register reward needs a near report ---

const register = { hasRecord: () => false, record: () => null, hasTag: () => false };

test("a not-here report made from far away earns no register reward when the register drops the tree, a near one does", () => {
  const near = report({ id: "reg-near-0001", status: "NOT_HERE", target: "tree:77", ts: 10 });
  const far = report({ id: "reg-far-00001", deviceId: dev(2), status: "NOT_HERE", target: "tree:77", lat: 51.7, lon: 0.1, ts: 10 });
  const noLocation = report({ id: "reg-none-0001", deviceId: dev(3), status: "NOT_HERE", target: "tree:77", lat: undefined, lon: undefined, ts: 10 });
  const items = validation.validateAgainstRegister([near, far, noLocation], register, 100, { hasRecord: () => true, record: () => null, hasTag: () => false });
  assert.deepEqual(items.map((i) => i.deviceId), [dev(1)], "only the report from beside the tree is rewarded");
});

test("a moved report made with a poor GPS fix earns no register reward", () => {
  const registerNow = { hasRecord: () => true, record: () => ({ lat: 51.6401, lon: 0.0101 }), hasTag: () => false };
  const moved = (id, device, accuracy) => report({ id, deviceId: device, status: "MOVED", target: "tree:78", targetLat: 51.64, targetLon: 0.01, lat: 51.6401, lon: 0.0101, newLat: 51.6401, newLon: 0.0101, accuracy, ts: 10 });
  const registerBefore = { hasRecord: () => true, record: () => ({ lat: 51.64, lon: 0.01 }), hasTag: () => false };
  const items = validation.validateAgainstRegister([moved("reg-mv-good001", dev(1), 10), moved("reg-mv-bad0001", dev(2), 80)], registerNow, 100, registerBefore);
  assert.deepEqual(items.map((i) => i.deviceId), [dev(1)]);
});

// --- #1070: scores are recomputed from the whole history ---

test("replaying an old ledger pays the first-check coin to whoever was first to verify, however long ago", () => {
  const long = Date.parse("2024-03-01T10:00:00Z");
  const reports = [
    report({ id: "old-first-0001", deviceId: dev(1), target: "tree:9", ts: long }),
    report({ id: "old-second-001", deviceId: dev(2), target: "tree:9", ts: long + 86400000 }),
    report({ id: "old-solo-00001", deviceId: dev(3), target: "tree:10", ts: long }),
  ];
  const state = consensus.computeCommunityState(reports);
  assert.equal(state.scores[dev(1)].points, POINTS.verify + POINTS.firstCheck + POINTS.verifyConfirmed, "the first checker is paid the coin for a report made years ago");
  assert.equal(state.scores[dev(2)].points, POINTS.verify + POINTS.verifyConfirmed, "a later checker never earns it");
  assert.equal(state.scores[dev(3)].points, POINTS.verify + POINTS.firstCheck, "a lone old verify is paid it too");
});

// --- #1071/#1072: rows reconcile with the total ---

const FOREST_TREES = { chunks: [{ url: "chunk-1" }] };
const fetchJson = async (url) => (url === "data/trees/index.json" ? FOREST_TREES : { trees: [{ recordNumber: 5, latitude: HERE.lat, longitude: HERE.lon }] });

function mixedLedger() {
  const t0 = 1000;
  const at = (n) => t0 + n;
  return [
    // solo first verify
    report({ id: "mix-solo-0001", deviceId: dev(1), target: "tree:1", ts: at(1) }),
    // a pair
    report({ id: "mix-pair-a001", deviceId: dev(1), target: "tree:2", ts: at(2) }),
    report({ id: "mix-pair-b001", deviceId: dev(2), target: "tree:2", ts: at(3) }),
    // a conflicted tree: two verifies against one "not here"
    report({ id: "mix-conf-c001", deviceId: dev(3), target: "tree:3", ts: at(4) }),
    report({ id: "mix-conf-d001", deviceId: dev(4), target: "tree:3", ts: at(5) }),
    report({ id: "mix-conf-e001", deviceId: dev(5), target: "tree:3", status: "NOT_HERE", ts: at(6) }),
    // a flip: verifies, then reports a problem
    report({ id: "mix-flip-v001", deviceId: dev(6), target: "tree:4", ts: at(7) }),
    report({ id: "mix-flip-p001", deviceId: dev(6), target: "tree:4", status: "NOT_HERE", ts: at(8) }),
    // the adventure tree
    report({ id: "mix-advn-0001", deviceId: dev(7), target: "tree:5", adventure: true, ts: at(9) }),
    // a new tree found by two people
    report({ id: "mix-newt-a001", deviceId: dev(8), kind: "tree", target: undefined, status: "NEW_TREE", tagNumber: "T9", targetLat: undefined, targetLon: undefined, accuracy: 5, ts: at(10) }),
    report({ id: "mix-newt-b001", deviceId: dev(9), kind: "tree", target: undefined, status: "NEW_TREE", tagNumber: "T9", targetLat: undefined, targetLon: undefined, accuracy: 5, ts: at(11) }),
  ];
}

async function rebuilt(reports, links = {}, validations = []) {
  const store = memoryStore();
  if (validations.length) await store.put("validations", { items: validations });
  for (const [device, account] of Object.entries(links)) await store.put(`devicelink/${device}`, { account });
  for (const [i, r] of reports.entries()) await store.put(`reports/${i}`, r);
  const devices = [...new Set(reports.map((r) => r.deviceId))];
  for (const d of devices) await store.put(`mine/${d}`, reports.filter((r) => r.deviceId === d));
  await computed.rebuildComputed(store, { fetchJson });
  overlay.setStore(store);
  return { store, devices };
}

function loadCommunity() {
  const storage = new Map([["ff-features-v1", JSON.stringify({ community: true })]]);
  const noop = () => {};
  const context = {
    console,
    crypto: require("node:crypto").webcrypto,
    document: { body: null, querySelectorAll: () => [], getElementById: () => null, addEventListener: noop, createElement: () => ({ setAttribute: noop, appendChild: noop }), activeElement: null },
    window: { addEventListener: noop, matchMedia: () => ({ matches: true }) },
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
    AbortSignal,
    setTimeout,
    clearTimeout,
    Date, Math, Number, String, JSON, Map, Set, Promise, Object, Array, Boolean, Error,
  };
  context.hasRealLocation = () => false;
  context.globalThis = context;
  vm.createContext(context);
  for (const file of ["js/shared.js", "js/normalize.js", "js/points-currency.js", "js/community.js"]) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, "..", file), "utf8"), context, { filename: file });
  }
  return { context, storage };
}

// The rows a device shows, built the way the app does: the list the server sent is stored on the device, then each
// row's points are worked out from the device's own record, its outcome and what the server says it paid.
async function rowTotals(device, reports) {
  const { context, storage } = loadCommunity();
  const mine = reports.filter((r) => r.deviceId === device);
  const latest = new Map();
  for (const r of mine) {
    const key = r.target || `new:${r.tagNumber}`;
    if (!latest.has(key) || r.ts >= latest.get(key).ts) latest.set(key, r);
  }
  storage.set("ff-community-local-v1", JSON.stringify(Object.fromEntries([...latest].map(([key, r]) => [key, { id: r.id, status: r.status, ts: r.ts, lat: r.lat, lon: r.lon, ...(r.adventure ? { adventure: true } : {}) }]))));
  context.fetch = async () => {
    const response = await overlay.handler({ httpMethod: "GET", headers: {}, queryStringParameters: { me: device, list: "1" } });
    return { ok: true, json: async () => JSON.parse(response.body) };
  };
  await context.communityRefreshLog();
  const outcomes = JSON.parse(storage.get("ff-community-log-v1"));
  const adventurePaid = context.communityReadAdventurePaid();
  const coinsPaid = context.communityReadCoinsPaid();
  const rows = {};
  for (const [key, entry] of Object.entries(JSON.parse(storage.get("ff-community-local-v1")))) {
    rows[key] = context.communityFindPoints(entry, outcomes[entry.id] || "pending", outcomes[entry.id] !== undefined, adventurePaid.has(entry.id), key, coinsPaid);
  }
  // Older reports on a tree that were paid keep their own row, as Your Finds draws them.
  const older = typeof context.communityOlderPaidRows === "function" ? context.communityOlderPaidRows(JSON.parse(storage.get("ff-community-local-v1"))) : [];
  for (const { key, entry } of older) {
    rows[`${key}#${entry.id}`] = context.communityFindPoints(entry, outcomes[entry.id] || "pending", outcomes[entry.id] !== undefined, adventurePaid.has(entry.id), key, coinsPaid);
  }
  return rows;
}

test("the rows on every device add up to the points the server paid it", async () => {
  const reports = mixedLedger();
  const { store, devices } = await rebuilt(reports);
  for (const device of devices) {
    const score = (await computed.loadScore(store, device)).points;
    const rows = await rowTotals(device, reports);
    const sum = Object.values(rows).reduce((total, row) => total + (row.total || 0), 0);
    assert.equal(sum, score, `${device}: rows ${JSON.stringify(Object.fromEntries(Object.entries(rows).map(([k, r]) => [k, r.total])))} against a score of ${score}`);
  }
});

test("a solo first check, a flip and a conflicted tree each show the coins the server paid on their row", async () => {
  const reports = mixedLedger();
  await rebuilt(reports);
  const lines = (rows, key) => rows[key].earned.map(([text, n]) => `${text} +${n}`);
  const solo = await rowTotals(dev(1), reports);
  assert.ok(lines(solo, "tree:1").some((l) => /First to check this tree/.test(l)), "the first-check coin is a line on the row");
  assert.equal(solo["tree:1"].total, POINTS.verify + POINTS.firstCheck);
  const conflicted = await rowTotals(dev(3), reports);
  assert.equal(conflicted["tree:3"].total, POINTS.verify + POINTS.firstCheck + POINTS.verifyConfirmed, "paid the confirmation although the tree is in review");
  assert.ok(!conflicted["tree:3"].later.some(([text]) => /Another person confirms/.test(text)), "nothing more is promised for it");
  const flipped = await rowTotals(dev(6), reports);
  assert.equal(flipped["tree:4"].total, POINTS.firstCheck, "the first-check coin stays with the person who made it, on the row for that tree");
  const adventure = await rowTotals(dev(7), reports);
  assert.equal(adventure["tree:5"].total, POINTS.adventure + POINTS.firstCheck);
  const finder = await rowTotals(dev(8), reports);
  assert.equal(finder["new:T9"].total, POINTS.newTree + POINTS.newTreeSecondFinder, "both finders are paid the second-finder bonus");
});

test("a snapshot from before the paid lists existed still answers, and the row keeps its older behaviour", async () => {
  const device = dev(1);
  const store = memoryStore({
    "mine/device": [],
    computed: { generatedAt: Date.now(), overlay: {}, conflicts: [], adventureReports: [], movedUncounted: [], movedAgreed: [] },
  });
  await store.put(`mine/${device}`, [report({ id: "old-snap-0001", deviceId: device, target: "tree:1" })]);
  overlay.setStore(store);
  const response = await overlay.handler({ httpMethod: "GET", headers: {}, queryStringParameters: { me: device, list: "1" } });
  const [row] = JSON.parse(response.body).reports;
  assert.equal(row.firstPaid, undefined, "the server cannot say, so it says nothing");
  const { context } = loadCommunity();
  const points = context.communityFindPoints({ id: "old-snap-0001", status: "VERIFIED", ts: 1 }, "pending", true, false, "tree:1", null);
  assert.equal(points.total, POINTS.verify);
  assert.ok(points.later.some(([text]) => /Another person confirms/.test(text)));
});

// --- #1074: the running total never promises the first-check coin ---

test("the running total on this device does not add the first-check coin, even for a tree that showed as unchecked", () => {
  const { context } = loadCommunity();
  const first = { "tree:1": { id: "opt-first-0001", status: "VERIFIED", ts: 1000, first: true } };
  assert.equal(context.communityPendingScore(first, 0).points, POINTS.verify);
  const others = { "tree:2": { id: "opt-other-0001", status: "VERIFIED", ts: 1000, others: true } };
  assert.equal(context.communityPendingScore(others, 0).points, POINTS.verify + POINTS.verifyConfirmed, "the confirmation is still counted");
});

// --- one account on two devices is one voice: rows still add up per device ---

async function expectRowsMatchScores(reports, links, validations = []) {
  const { store, devices } = await rebuilt(reports, links, validations);
  const rows = {};
  for (const device of devices) {
    rows[device] = await rowTotals(device, reports);
    const sum = Object.values(rows[device]).reduce((total, row) => total + (row.total || 0), 0);
    assert.equal(sum, (await computed.loadScore(store, device)).points, `${device} rows against its score`);
  }
  return rows;
}

test("two devices on one account, the older one's check still adds up: rows equal each device's score", async () => {
  // dev(1) checks first, a stranger confirms, then the same person checks again on dev(2): that later report is the account's voice.
  const reports = [
    report({ id: "acct-first-0001", deviceId: dev(1), target: "tree:20", ts: 5001 }),
    report({ id: "acct-other-0001", deviceId: dev(3), target: "tree:20", ts: 5002 }),
    report({ id: "acct-later-0001", deviceId: dev(2), target: "tree:20", ts: 5003 }),
  ];
  const rows = await expectRowsMatchScores(reports, { [dev(1)]: "acct-x", [dev(2)]: "acct-x" });
  assert.equal(rows[dev(1)]["tree:20"].total, POINTS.firstCheck, "the older device keeps only the first-check coin");
  assert.match(rows[dev(1)]["tree:20"].none, /later report on this tree from your account counts instead/);
  assert.equal(rows[dev(2)]["tree:20"].total, POINTS.verify + POINTS.verifyConfirmed);
});

test("the first verify made on a different device from the one holding the account's latest report", async () => {
  const reports = [
    report({ id: "acct2-first-001", deviceId: dev(2), target: "tree:21", ts: 6001 }),
    report({ id: "acct2-later-001", deviceId: dev(1), target: "tree:21", ts: 6002 }),
    report({ id: "acct2-other-001", deviceId: dev(3), target: "tree:21", ts: 6003 }),
  ];
  const rows = await expectRowsMatchScores(reports, { [dev(1)]: "acct-y", [dev(2)]: "acct-y" });
  assert.equal(rows[dev(2)]["tree:21"].total, POINTS.firstCheck);
  assert.equal(rows[dev(1)]["tree:21"].total, POINTS.verify + POINTS.verifyConfirmed);
  assert.equal(rows[dev(3)]["tree:21"].total, POINTS.verify + POINTS.verifyConfirmed);
});

// --- a far newest report whose row carries the first-check coin ---

test("a far newest report that carries the first-check coin says it earned nothing itself, not that it earns 0", () => {
  const { context } = loadCommunity();
  const paid = { first: new Set(["far-newest-01"]), confirmed: new Set(), superseded: new Set() };
  const row = context.communityFindPoints({ id: "far-newest-01", status: "VERIFIED", far: true, ts: 1 }, "far", true, false, "tree:1", paid);
  assert.equal(row.total, POINTS.firstCheck);
  assert.equal(JSON.stringify(row.earned.map(([text]) => text)), JSON.stringify(["First to check this tree"]));
  assert.equal(row.none, "Made outside the 10m check zone, so this report earned nothing itself. The coin below is from your earlier check.");
  const plain = context.communityFindPoints({ id: "far-newest-02", status: "VERIFIED", far: true, ts: 1 }, "far", true, false, "tree:1", paid);
  assert.equal(plain.total, 0);
  assert.match(plain.none, /so it earns 0 coins\./);
});

test("a superseded older report still shows the register reward the server paid it, and its row adds up", async () => {
  // dev(1) says the tree is not here, dev(2) (same account) then verifies it, and the register later drops the tree.
  const reports = [
    report({ id: "reg-sup-nothere1", deviceId: dev(1), target: "tree:30", status: "NOT_HERE", ts: 7001 }),
    report({ id: "reg-sup-verify01", deviceId: dev(2), target: "tree:30", ts: 7002 }),
  ];
  const validations = [{ kind: "register", deviceId: dev(1), target: "tree:30", status: "NOT_HERE", reason: "gone", at: 7500 }];
  const rows = await expectRowsMatchScores(reports, { [dev(1)]: "acct-z", [dev(2)]: "acct-z" }, validations);
  assert.equal(rows[dev(1)]["tree:30"].total, POINTS.register);
  assert.ok(rows[dev(1)]["tree:30"].earned.some(([text]) => /City of London register agrees/.test(text)));
  assert.equal(rows[dev(1)]["tree:30"].none, "A later report on this tree from your account counts instead, so this check itself adds no coins.");
});

test("a register reward paid to an earlier not-here report keeps its own row after the same device verifies the tree", async () => {
  const reports = [
    report({ id: "reg-own-nothere1", deviceId: dev(1), target: "tree:31", status: "NOT_HERE", ts: 8001 }),
    report({ id: "reg-own-verify01", deviceId: dev(1), target: "tree:31", ts: 8002 }),
  ];
  const validations = [{ kind: "register", deviceId: dev(1), target: "tree:31", status: "NOT_HERE", reason: "gone", at: 8500 }];
  const rows = await expectRowsMatchScores(reports, {}, validations);
  const mine = rows[dev(1)];
  assert.equal(mine["tree:31"].total, POINTS.verify + POINTS.firstCheck, "the newest row keeps only its own points");
  assert.equal(mine["tree:31#reg-own-nothere1"].total, POINTS.register, "the older report has its own register row");
  assert.ok(mine["tree:31#reg-own-nothere1"].earned.some(([text]) => /City of London register agrees/.test(text)));
});

test("older paid reports that are the only new data from the server still repaint the open Community screen", async () => {
  const { context, storage } = loadCommunity();
  storage.set("ff-community-local-v1", JSON.stringify({ "tree:1": { id: "local-newer-01", status: "VERIFIED", ts: 20 } }));
  context.state.selected = { type: "community" };
  let repaints = 0;
  for (const name of ["communityRefreshStatusSlots", "communityPointsHudSync", "communityMarksChanged"]) context[name] = () => {};
  context.communityRenderContributions = () => { repaints += 1; };
  const answer = (reports) => { context.fetch = async () => ({ ok: true, json: async () => ({ reports }) }); };
  const older = { id: "remote-older-01", outcome: "validated", kind: "tree", target: "tree:1", status: "NOT_HERE", ts: 10 };
  answer([older]);
  await context.communityRefreshLog();
  assert.equal(repaints, 1, "the older paid row appears without waiting for another render");
  await context.communityRefreshLog();
  assert.equal(repaints, 1, "an unchanged list does not repaint again");
});

test("a log refresh with no older paid reports on a device that has none stored does not repaint", async () => {
  const { context, storage } = loadCommunity();
  storage.set("ff-community-local-v1", JSON.stringify({ "tree:1": { id: "local-newer-01", status: "VERIFIED", ts: 20 } }));
  context.state.selected = { type: "community" };
  let repaints = 0;
  for (const name of ["communityRefreshStatusSlots", "communityPointsHudSync", "communityMarksChanged"]) context[name] = () => {};
  context.communityRenderContributions = () => { repaints += 1; };
  context.fetch = async () => ({ ok: true, json: async () => ({ reports: [] }) });
  await context.communityRefreshLog();
  assert.equal(repaints, 0, "nothing new arrived, so the open screen is left alone");
});
