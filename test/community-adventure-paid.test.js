"use strict";

// A Your Finds row may show the +10 adventure reward only once the server has paid it. The server pays +10 for an
// eligible report and +1 otherwise, so the list a walker's device reads says which of their reports were paid.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const overlay = require("../netlify/functions/community-overlay.js");
const { POINTS } = require("../netlify/functions/lib/community-points.js");

function memoryStore() {
  const data = new Map();
  return {
    async get(key) { return data.has(key) ? JSON.parse(JSON.stringify(data.get(key))) : null; },
    async put(key, value) { data.set(key, JSON.parse(JSON.stringify(value))); },
    async list(prefix) { return [...data.keys()].filter((k) => k.startsWith(prefix)); },
    async delete(key) { data.delete(key); },
  };
}

test("the list a walker reads marks the adventure report the server paid, and not the one it did not", async () => {
  const store = memoryStore();
  overlay.setStore(store);
  const report = (id, target, ts) => ({ id, kind: "tree", target, status: "VERIFIED", adventure: true, lat: 51.65, lon: 0.04, ts });
  await store.put("mine/device-aaaa01_padpadpadpadpadpadpadpad", [report("paid-1", "tree:1", 2), report("unpaid-1", "tree:2", 1)]);
  await store.put("computed", { generatedAt: Date.now(), overlay: {}, conflicts: [], adventureReports: ["paid-1"], movedUncounted: [], movedAgreed: [] });
  const response = await overlay.handler({ httpMethod: "GET", headers: {}, queryStringParameters: { me: "device-aaaa01_padpadpadpadpadpadpadpad", list: "1" } });
  const reports = Object.fromEntries(JSON.parse(response.body).reports.map((r) => [r.id, r]));
  assert.equal(reports["paid-1"].adventurePaid, true);
  assert.notEqual(reports["unpaid-1"].adventurePaid, true);
});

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
    setTimeout,
    clearTimeout,
    AbortSignal,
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

test("a Your Finds row shows +10 for an adventure check only once the server paid it, and the verify point until then", async () => {
  const { context, storage } = loadCommunity();
  const entry = { id: "r1", status: "VERIFIED", adventure: true, ts: 1 };
  assert.equal(context.communityFindPoints(entry, "pending", false, false).total, null, "not listed by the server yet: no number");
  assert.equal(context.communityFindPoints(entry, "pending", true, false).total, 1, "listed and not paid: the verify point only");
  assert.equal(context.communityFindPoints(entry, "pending", true, true).total, 10, "the server paid the adventure reward");
  // The paid mark travels from the list the device refreshes to the row.
  context.fetch = async () => ({ ok: true, json: async () => ({ reports: [{ id: "r1", kind: "tree", target: "tree:1", status: "VERIFIED", ts: 1, outcome: "pending", adventurePaid: true }, { id: "r2", kind: "tree", target: "tree:2", status: "VERIFIED", ts: 1, outcome: "pending" }] }) });
  storage.set("ff-community-local-v1", JSON.stringify({ "tree:1": { ...entry, remote: false }, "tree:2": { id: "r2", status: "VERIFIED", adventure: true, ts: 1 } }));
  await context.communityRefreshLog();
  const paid = context.communityReadAdventurePaid();
  assert.equal(paid.has("r1"), true);
  assert.equal(paid.has("r2"), false);
});

// A rank-up card shows for a server rise only when this device's own reports can have paid it, so points brought over
// from another device that arrive with one own check are not celebrated (js/badge-moment.js).
function loadOwnRise() {
  const context = {
    console, COMMUNITY_POINTS: { ...POINTS },
    communityIsVerifyStatus: (status) => status === "VERIFIED" || status === "VERIFIED_OFFSET",
    document: { addEventListener: () => {} }, window: { addEventListener: () => {} },
  };
  vm.createContext(context);
  vm.runInContext(`${fs.readFileSync(path.join(__dirname, "..", "js/badge-moment.js"), "utf8")}\nglobalThis.__own = badgeMomentOwnRise;`, context);
  return context.__own;
}

const score = (generatedAt, points) => ({ generatedAt, points, verified: points ? 1 : 0, confirmed: 0 });
const rise = (own, entry, points) => own(score(10, 0), score(30, points), { "tree:1": { ts: 20, ...entry } });

test("adventure coins count towards a report's own rise only when it carries the adventure", () => {
  const own = loadOwnRise();
  assert.equal(rise(own, { status: "VERIFIED" }, 3), true, "verify, first check and confirmation");
  assert.equal(rise(own, { status: "VERIFIED" }, 13), false, "12 coins from elsewhere arrived with it");
  assert.equal(rise(own, { status: "VERIFIED", adventure: true }, 13), true);
});

test("a new tree and a moved-tree confirmation keep their own larger ceilings", () => {
  const own = loadOwnRise();
  assert.equal(own(score(10, 0), { ...score(30, POINTS.newTree + POINTS.newTreeSecondFinder), verified: 0 }, { "tree:1": { ts: 20, status: "NEW_TREE" } }), true);
  assert.equal(own(score(10, 0), { ...score(30, POINTS.movedConfirm), verified: 0 }, { "tree:1": { ts: 20, status: "MOVED_CONFIRMED" } }), true);
});
