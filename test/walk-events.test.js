/**
 * Walk events (spec/spec.md "Walk events"): the app reports a walk being started, a stop reached and a walk
 * completed; the server stores them in their own "walk" type and returns them from the admin read.
 */

"use strict";

const ADMIN = "walk-events-admin";
process.env.ADMIN_PASSWORD = ADMIN;

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const track = require("../netlify/functions/track.js");
const tracking = require("../netlify/functions/lib/tracking-store.js");

function memoryStore() {
  const blobs = new Map();
  return {
    blobs,
    async getJSON(key) { return blobs.has(key) ? JSON.parse(blobs.get(key)) : null; },
    async setJSON(key, value) { blobs.set(key, JSON.stringify(value)); },
    async delete(key) { blobs.delete(key); },
    async listKeys(prefix) { return [...blobs.keys()].filter((k) => k.startsWith(prefix)).sort(); },
    async firstPageKeys(prefix) { return [...blobs.keys()].filter((k) => k.startsWith(prefix)).sort(); },
  };
}

let ip = 0;
const post = (events) => track.handler({ httpMethod: "POST", headers: { "x-nf-client-connection-ip": `10.8.0.${++ip}` }, body: JSON.stringify({ events }) });
const adminRead = async () => {
  const result = await track.handler({ httpMethod: "GET", headers: { authorization: `Bearer ${ADMIN}` }, queryStringParameters: { days: "2" } });
  assert.equal(result.statusCode, 200);
  return JSON.parse(result.body);
};
const walkEvent = (type, extra = {}) => ({ type, uid: "dev-1", ts: new Date().toISOString(), walkId: "high-beach-loop", stageIndex: 0, stageCount: 4, ...extra });

test("walk start, stage and complete events are stored and come back from the admin read", async () => {
  const store = memoryStore();
  track.setStore(store);
  try {
    const sent = [walkEvent("walk_start"), walkEvent("walk_stage"), walkEvent("walk_stage", { stageIndex: 1 }), walkEvent("walk_complete", { stageIndex: 3 })];
    const res = await post(sent);
    assert.equal(res.statusCode, 200);
    assert.equal(JSON.parse(res.body).stored, 4);
    const body = await adminRead();
    const walks = tracking.unpackEvents(body.walks);
    assert.deepEqual(walks.map((e) => [e.type, e.walkId, e.stageIndex, e.stageCount]).sort(),
      [["walk_complete", "high-beach-loop", 3, 4], ["walk_stage", "high-beach-loop", 0, 4], ["walk_stage", "high-beach-loop", 1, 4], ["walk_start", "high-beach-loop", 0, 4]]);
    assert.deepEqual(tracking.unpackEvents(body.locations), []);
  } finally { track.setStore(null); }
});

test("a walk event keeps only the walk id and progress: a position sent with it is never stored", async () => {
  const store = memoryStore();
  track.setStore(store);
  try {
    await post([walkEvent("walk_stage", { lat: 51.65, lng: 0.04, userLat: 51.65, userLng: 0.04, targetLat: 51.66 })]);
    const stored = [...store.blobs.values()].join("");
    assert.match(stored, /high-beach-loop/);
    // A timestamp's seconds can read like the longitude (00:34:30.046Z), so drop well-formed "ts" values first.
    const rest = stored.replace(/"ts":"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z"/g, "");
    assert.ok(!/51\.6[56]|0\.04|lat|lng/i.test(rest), rest);
  } finally { track.setStore(null); }
});

test("walk events with no walk id, or a stop outside the walk, are refused", async () => {
  const store = memoryStore();
  track.setStore(store);
  try {
    const res = await post([walkEvent("walk_start", { walkId: "" }), walkEvent("walk_stage", { stageIndex: 9 }), walkEvent("walk_stage", { stageIndex: -1 }), walkEvent("walk_other")]);
    assert.equal(JSON.parse(res.body).stored, 0);
  } finally { track.setStore(null); }
});

test("walk events count toward the 500-event limit of a request", async () => {
  const store = memoryStore();
  track.setStore(store);
  try {
    assert.equal((await post(Array.from({ length: 501 }, () => walkEvent("walk_stage")))).statusCode, 413);
    assert.equal((await post(Array.from({ length: 500 }, () => walkEvent("walk_stage")))).statusCode, 200);
  } finally { track.setStore(null); }
});

test("compaction keeps walk events in their daily file", async () => {
  const store = memoryStore();
  await tracking.storeBatch(store, [walkEvent("walk_start")].map((e) => tracking.sanitizeEvent(e)));
  await tracking.compact(store);
  const keys = await store.listKeys("daily/walk/");
  assert.equal(keys.length, 1);
  assert.equal(tracking.unpackEvents(await store.getJSON(keys[0]))[0].type, "walk_start");
});

// ---- The client side ----

function loadTracker(consent) {
  // Usage data is on by default, so "no consent" here means the person switched it off in Settings (stored as "0").
  const storage = new Map(consent === undefined ? [] : [["ff-track-v1", consent ? "1" : "0"]]);
  const context = {
    localStorage: { getItem: (k) => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, String(v)), removeItem: (k) => storage.delete(k) },
    navigator: { onLine: false },
    document: { visibilityState: "visible", addEventListener() {} },
    window: { addEventListener() {} },
    crypto: globalThis.crypto,
  };
  context.globalThis = context;
  vm.createContext(context);
  vm.runInContext(`${fs.readFileSync(path.join(__dirname, "..", "js", "tracker.js"), "utf8")}\nglobalThis.api = { trackWalkEvent };`, context);
  return { api: context.api, queued: () => JSON.parse(storage.get("ff-track-queue") || "[]") };
}

test("with usage analytics on, a walk event is queued with only the walk id and progress", () => {
  const t = loadTracker(true);
  t.api.trackWalkEvent("stage", "high-beach-loop", 2, 5);
  const [event] = t.queued();
  assert.equal(event.type, "walk_stage");
  assert.deepEqual(Object.keys(event).sort(), ["stageCount", "stageIndex", "ts", "type", "uid", "walkId"]);
  assert.equal(event.walkId, "high-beach-loop");
  assert.equal(event.stageIndex, 2);
  assert.equal(event.stageCount, 5);
});

test("without usage analytics consent, a walk event is not queued", () => {
  const t = loadTracker(false);
  t.api.trackWalkEvent("start", "high-beach-loop", 0, 5);
  assert.deepEqual(t.queued(), []);
});

// ---- The admin summary (js/admin-insights.js) ----

const insights = require("../js/admin-insights.js");
const ev = (type, uid, walkId, stageIndex, stageCount, ts = "2026-10-21T10:00:00Z") => ({ type, uid, ts, walkId, stageIndex, stageCount });

test("walk summary: started, completed, completion rate, most started first, names with id fallback", () => {
  const events = [
    ev("walk_start", "a", "w1", 0, 4), ev("walk_stage", "a", "w1", 0, 4), ev("walk_stage", "a", "w1", 1, 4),
    ev("walk_start", "b", "w1", 0, 4), ev("walk_stage", "b", "w1", 0, 4),
    ev("walk_stage", "a", "w1", 3, 4), ev("walk_complete", "a", "w1", 3, 4),
    ev("walk_start", "c", "w2", 0, 3), ev("walk_start", "d", "w2", 0, 3), ev("walk_start", "e", "w2", 0, 3),
  ];
  const rows = insights.summariseWalks(events, { names: { w1: "High Beach loop" } });
  assert.deepEqual(rows.map((r) => [r.walkId, r.name, r.started, r.completed]), [["w2", "w2", 3, 0], ["w1", "High Beach loop", 2, 1]]);
  assert.equal(rows[0].completionRate, 0);
  assert.equal(rows[1].completionRate, 0.5);
  assert.equal(rows[1].people, 2);
  assert.equal(rows[1].avgStagesReached, 2.5);
  assert.equal(rows[1].stageCount, 4);
});

test("walk summary: an invented walk id adds no row and a known walk's counts are unchanged", () => {
  const events = [ev("walk_start", "a", "w1", 0, 4), ev("walk_complete", "a", "w1", 3, 4), ev("walk_start", "x", "junk", 0, 1), ev("walk_start", "y", "junk", 0, 1)];
  const rows = insights.summariseWalks(events, { knownIds: new Set(["w1"]) });
  assert.deepEqual(rows.map((r) => [r.walkId, r.started, r.completed]), [["w1", 1, 1]]);
  assert.equal(insights.summariseWalks(events).length, 2, "without a list every id still shows");
});

test("walk summary: an empty walks list is treated as unreadable and still shows the walk", () => {
  const events = [ev("walk_start", "a", "w1", 0, 4)];
  assert.deepEqual(insights.summariseWalks(events, { knownIds: new Set() }).map((r) => r.walkId), ["w1"]);
});

test("walk summary: no starts gives no rate, a completion without a start in the window is capped at 100%, and nothing gives no rows", () => {
  const rows = insights.summariseWalks([ev("walk_stage", "a", "w1", 1, 4), ev("walk_complete", "b", "w2", 2, 3), ev("walk_complete", "c", "w2", 2, 3), ev("walk_start", "c", "w2", 0, 3), ev("location", "z", "x", 0, 1)]);
  const w1 = rows.find((r) => r.walkId === "w1");
  const w2 = rows.find((r) => r.walkId === "w2");
  assert.equal(w1.started, 0);
  assert.equal(w1.completionRate, null);
  assert.equal(w2.completionRate, 1);
  assert.deepEqual(insights.summariseWalks([]), []);
  assert.deepEqual(insights.summariseWalks(null), []);
});
