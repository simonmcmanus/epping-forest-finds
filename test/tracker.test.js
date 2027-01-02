/**
 * Client-side usage tracking (js/tracker.js): events are queued and sent in batches, not one
 * request each. Runs the real script in a vm context with a scripted network.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const SOURCE = fs.readFileSync(path.join(__dirname, "..", "js", "tracker.js"), "utf8");

function loadTracker({ consent = true, respond = () => ({ ok: true, status: 200 }), state: appState } = {}) {
  // consent null is a new visitor: nothing stored.
  const storage = new Map(consent === null ? [] : [["ff-track-v1", consent ? "1" : "0"]]);
  const listeners = { window: new Map(), document: new Map() };
  const on = (map) => (type, fn) => { if (!map.has(type)) map.set(type, []); map.get(type).push(fn); };
  const sent = [];
  const timers = [];
  // A fake clock: the tracker reads Date.now() and new Date() for the wait between uploads and the
  // age of a GPS fix. Tests move clock.now forward instead of waiting.
  const clock = { now: Date.UTC(2026, 10, 6, 9, 0) };
  class FakeDate extends Date {
    constructor(...args) { if (args.length) super(...args); else super(clock.now); }
    static now() { return clock.now; }
  }
  const context = {
    Date: FakeDate,
    state: appState,
    localStorage: {
      getItem: (k) => storage.get(k) ?? null,
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: (k) => storage.delete(k),
    },
    navigator: { onLine: true },
    document: { visibilityState: "visible", addEventListener: on(listeners.document) },
    window: { addEventListener: on(listeners.window) },
    crypto: globalThis.crypto,
    setTimeout: (fn) => { fn(); return 0; },
    clearTimeout() {},
    setInterval: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    clearInterval() {},
    fetch: async (url, options) => {
      const events = JSON.parse(options.body).events;
      sent.push({ url, events, keepalive: options.keepalive });
      return respond(events);
    },
  };
  context.globalThis = context;
  vm.createContext(context);
  vm.runInContext(`${SOURCE}\nglobalThis.api = { trackSearchResults, trackSearchPick, trackSearchCleared, trackTagLookup, trackSearchClosed, trackTagDrop, trackWalkOpen, trackFeature, trackViewSoon, trackClick, trackLocation, initTracker, trackerFlushQueue, setTrackingConsent, startLocationTracking, stopLocationTracking };`, context);
  const queued = () => JSON.parse(storage.get("ff-track-queue") || "[]");
  const fire = (target, type) => Promise.all((listeners[target].get(type) || []).map((fn) => fn({ type })));
  return { api: context.api, sent, queued, timers, context, fire, clock };
}

const settle = () => new Promise((resolve) => setImmediate(resolve));

function trackN(api, n) {
  for (let i = 0; i < n; i += 1) api.trackLocation(51.65, 0.04 + i / 1e4, 90);
}

test("a handful of events wait in the queue instead of each sending a request", async () => {
  const { api, sent, queued } = loadTracker();
  trackN(api, 5);
  await settle();
  assert.equal(sent.length, 0);
  assert.equal(queued().length, 5);
});

test("once enough events have built up they go up together in one request", async () => {
  const { api, sent, queued } = loadTracker();
  trackN(api, 20);
  await settle();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].events.length, 20);
  assert.equal(sent[0].keepalive, true);
  assert.equal(queued().length, 0);
});

test("whatever is queued is sent when the page is hidden, and on the periodic timer", async () => {
  const tracker = loadTracker();
  tracker.api.initTracker();
  await settle();
  trackN(tracker.api, 3);
  tracker.context.document.visibilityState = "hidden";
  await tracker.fire("document", "visibilitychange");
  assert.equal(tracker.sent.length, 1);
  assert.equal(tracker.sent[0].events.length, 3);

  trackN(tracker.api, 2);
  const timer = tracker.timers.find((t) => t.ms >= 60_000);
  assert.ok(timer, "a periodic flush is scheduled");
  await timer.fn();
  assert.equal(tracker.sent.length, 2);
  assert.equal(tracker.sent[1].events.length, 2);
});

test("a long offline queue is sent in batches small enough for a keepalive request", async () => {
  const { api, sent, queued, context } = loadTracker();
  context.navigator.onLine = false;
  trackN(api, 400);
  assert.equal(queued().length, 400, "offline, everything waits");
  context.navigator.onLine = true;
  await api.trackerFlushQueue();
  assert.ok(sent.length >= 3);
  assert.ok(sent.every((request) => request.events.length <= 150));
  assert.equal(sent.reduce((n, r) => n + r.events.length, 0), 400);
  assert.equal(queued().length, 0);
});

test("a failed send keeps the events for the next attempt", async () => {
  let fail = true;
  const { api, sent, queued, clock } = loadTracker({ respond: () => (fail ? { ok: false, status: 503 } : { ok: true, status: 200 }) });
  trackN(api, 20);
  await settle();
  assert.equal(sent.length, 1);
  assert.equal(queued().length, 20, "nothing is lost on a server error");
  fail = false;
  clock.now += 60_000;
  await api.trackerFlushQueue();
  assert.equal(queued().length, 0);
  assert.equal(sent[1].events.length, 20);
});

test("a batch the server refuses outright is dropped rather than retried forever", async () => {
  const { api, queued } = loadTracker({ respond: () => ({ ok: false, status: 413 }) });
  trackN(api, 20);
  await settle();
  assert.equal(queued().length, 0);
});

test("without consent nothing is queued or sent", async () => {
  const { api, sent, queued } = loadTracker({ consent: false });
  trackN(api, 25);
  await settle();
  assert.equal(sent.length, 0);
  assert.equal(queued().length, 0);
});

test("whatever is queued is sent when the page is closed", async () => {
  const tracker = loadTracker();
  tracker.api.initTracker();
  await settle();
  trackN(tracker.api, 4);
  await tracker.fire("window", "pagehide");
  assert.equal(tracker.sent.length, 1);
  assert.equal(tracker.sent[0].events.length, 4);
  assert.equal(tracker.queued().length, 0);
});

test("events queued while offline are sent once the connection comes back", async () => {
  const tracker = loadTracker();
  tracker.api.initTracker();
  tracker.context.navigator.onLine = false;
  trackN(tracker.api, 25);
  await settle();
  assert.equal(tracker.sent.length, 0, "nothing goes out offline");
  tracker.context.navigator.onLine = true;
  await tracker.fire("window", "online");
  assert.equal(tracker.sent.reduce((n, r) => n + r.events.length, 0), 25);
});

test("the offline queue keeps the newest 500 events", async () => {
  const { api, queued, context } = loadTracker();
  context.navigator.onLine = false;
  trackN(api, 520);
  const queue = queued();
  assert.equal(queue.length, 500);
  assert.equal(queue[queue.length - 1].lng, 0.04 + 519 / 1e4, "the newest is kept");
});

test("withdrawing consent discards the queued events instead of sending them later", async () => {
  const tracker = loadTracker();
  tracker.api.initTracker();
  await settle();
  trackN(tracker.api, 5);
  vm.runInContext("setTrackingConsent(false)", tracker.context);
  assert.equal(tracker.queued().length, 0);
  await tracker.fire("window", "pagehide");
  const timer = tracker.timers.find((t) => t.ms >= 60_000);
  await timer.fn();
  assert.equal(tracker.sent.length, 0);
});

test("a queue left over from a session with consent is not sent once consent is gone", async () => {
  const tracker = loadTracker({ consent: false });
  tracker.context.localStorage.setItem("ff-track-queue", JSON.stringify([{ type: "location", uid: "u", ts: new Date().toISOString(), lat: 51.6, lng: 0.04 }]));
  await tracker.api.trackerFlushQueue();
  assert.equal(tracker.sent.length, 0);
  assert.equal(tracker.queued().length, 0, "and it is dropped");
});

test("without usage-analytics consent nothing is written to the device: no device id, no queued event", async () => {
  const tracker = loadTracker({ consent: false });
  tracker.api.trackLocation(51.65, 0.04, 90);
  tracker.api.trackClick("tree", { id: "t1", commonName: "Oak", latitude: 51.6, longitude: 0.04 }, 51.6, 0.04);
  await settle();
  assert.equal(tracker.context.localStorage.getItem("ff-uid"), null);
  assert.equal(tracker.context.localStorage.getItem("ff-track-queue"), null);
  assert.equal(tracker.sent.length, 0);
});

test("withdrawing usage-analytics consent deletes the device id the events were sent under", async () => {
  const tracker = loadTracker();
  tracker.api.trackLocation(51.65, 0.04, 90);
  assert.ok(tracker.context.localStorage.getItem("ff-uid"), "an id exists while consent is given");
  vm.runInContext("setTrackingConsent(false)", tracker.context);
  assert.equal(tracker.context.localStorage.getItem("ff-uid"), null);
});

test("events whose send fails after consent is withdrawn are not kept to send later", async () => {
  let failInFlight;
  const { api, sent, queued, clock } = loadTracker({
    respond: () => (sent.length === 1 ? new Promise((resolve) => { failInFlight = () => resolve({ ok: false, status: 503 }); }) : { ok: true, status: 200 }),
  });
  trackN(api, 20);
  await settle();
  assert.equal(sent.length, 1, "the batch is on its way");
  api.setTrackingConsent(false);
  failInFlight();
  await settle();
  assert.equal(queued().length, 0, "the failed batch is not put back");
  api.setTrackingConsent(true);
  clock.now += 60_000;
  await api.trackerFlushQueue();
  assert.equal(sent.length, 1, "nothing from before the withdrawal goes out after consent is given again");
});

test("a click on an item with null coordinates is located by its geometry, not at null island", () => {
  const { api, queued } = loadTracker();
  api.trackClick("tree", { id: "t1", lat: null, lon: null, geometry: { type: "Point", coordinates: [0.04, 51.65] } }, 51.6, 0.03);
  const [event] = queued();
  assert.equal(event.targetLat, 51.65);
  assert.equal(event.targetLng, 0.04);
});

test("an item with no usable coordinates at all is recorded without a target rather than at 0,0", () => {
  const { api, queued } = loadTracker();
  api.trackClick("tree", { id: "t2", lat: null, lon: null }, 51.6, 0.03);
  const [event] = queued();
  assert.equal(event.targetLat, null);
  assert.equal(event.targetLng, null);
});

// --- A stale GPS fix is not repeated as the walker's position ---

const MINUTE = 60_000;

function locationPingTimer(tracker) {
  return tracker.timers.find((t) => t.ms === MINUTE);
}

test("Analytics does not repeat a stale location fix once GPS has stopped", async () => {
  const appState = { rawUserLocation: null, userLocation: null, compassHeading: null };
  const tracker = loadTracker({ state: appState });
  const fixAt = tracker.clock.now;
  appState.rawUserLocation = { latitude: 51.65, longitude: 0.04, receivedAt: fixAt };
  tracker.api.startLocationTracking();
  // The watch delivers nothing more, while the minute timer keeps firing for five minutes.
  for (let minute = 1; minute <= 5; minute += 1) {
    tracker.clock.now = fixAt + minute * MINUTE;
    await locationPingTimer(tracker).fn();
  }
  await tracker.api.trackerFlushQueue();
  const pings = tracker.sent.flatMap((request) => request.events);
  assert.ok(pings.length >= 1, "the fix was recorded while it was fresh");
  assert.ok(pings.every((event) => event.lat === 51.65));
  const lastPingAt = Math.max(...pings.map((event) => Date.parse(event.ts)));
  assert.ok(lastPingAt <= fixAt + 2 * MINUTE, "no ping goes out more than two intervals after the last fix");
});

test("Analytics keeps recording a walker whose GPS is still delivering fixes, once a minute", async () => {
  const appState = { rawUserLocation: null, userLocation: null, compassHeading: null };
  const tracker = loadTracker({ state: appState });
  const start = tracker.clock.now;
  tracker.api.startLocationTracking();
  for (let minute = 1; minute <= 4; minute += 1) {
    tracker.clock.now = start + minute * MINUTE;
    appState.rawUserLocation = { latitude: 51.65 + minute / 1000, longitude: 0.04, receivedAt: tracker.clock.now - 1000 };
    await locationPingTimer(tracker).fn();
  }
  await tracker.api.trackerFlushQueue();
  const pings = tracker.sent.flatMap((request) => request.events);
  assert.equal(pings.length, 4, "one ping for each of the four minutes");
  assert.equal(new Set(pings.map((event) => event.lat)).size, 4, "each ping carries that minute's fix");
});

test("a walker whose GPS resumes after a silence is recorded again at the next minute", async () => {
  const appState = { rawUserLocation: null, userLocation: null, compassHeading: null };
  const tracker = loadTracker({ state: appState });
  const start = tracker.clock.now;
  appState.rawUserLocation = { latitude: 51.65, longitude: 0.04, receivedAt: start };
  tracker.api.startLocationTracking();
  tracker.clock.now = start + 10 * MINUTE;
  await locationPingTimer(tracker).fn();
  tracker.clock.now = start + 16 * MINUTE;
  appState.rawUserLocation = { latitude: 51.66, longitude: 0.05, receivedAt: tracker.clock.now - 1_000 };
  await locationPingTimer(tracker).fn();
  await tracker.api.trackerFlushQueue();
  const lats = tracker.sent.flatMap((request) => request.events).map((event) => event.lat);
  assert.equal(lats[lats.length - 1], 51.66, "the fresh fix is sent once GPS is back");
  assert.ok(!lats.slice(0, -1).includes(51.66));
});

// --- Waiting before retrying a failed upload ---

test("Analytics waits before retrying after a failed upload, and keeps the events meanwhile", async () => {
  let failing = true;
  const tracker = loadTracker({ respond: () => (failing ? { ok: false, status: 503 } : { ok: true, status: 200 }) });
  trackN(tracker.api, 20);
  await settle();
  assert.equal(tracker.sent.length, 1, "the first upload was attempted and failed");
  trackN(tracker.api, 5);
  await settle();
  assert.equal(tracker.sent.length, 1, "no further upload is started while the wait runs");
  assert.equal(tracker.queued().length, 25, "the events wait in the queue, none dropped");
  tracker.clock.now += 29_000;
  await tracker.api.trackerFlushQueue();
  assert.equal(tracker.sent.length, 1, "still inside the wait");
  failing = false;
  tracker.clock.now += 2_000;
  await tracker.api.trackerFlushQueue();
  assert.equal(tracker.sent.length, 2, "once the wait has passed the queue is tried again");
  assert.equal(tracker.sent[1].events.length, 25);
  assert.equal(tracker.queued().length, 0);
});

test("Analytics backs off for longer after each further failed upload", async () => {
  const tracker = loadTracker({ respond: () => ({ ok: false, status: 503 }) });
  trackN(tracker.api, 20);
  await settle();
  const attemptAfter = async (ms) => {
    tracker.clock.now += ms;
    await tracker.api.trackerFlushQueue();
  };
  await attemptAfter(29_000);
  assert.equal(tracker.sent.length, 1, "30 seconds after the first failure");
  await attemptAfter(1_000);
  assert.equal(tracker.sent.length, 2, "the first retry is at 30 seconds, and fails");
  await attemptAfter(59_000);
  assert.equal(tracker.sent.length, 2, "the second wait is a minute, so nothing at 59 seconds");
  await attemptAfter(1_000);
  assert.equal(tracker.sent.length, 3, "the second retry is at a minute, and fails");
  await attemptAfter(119_000);
  assert.equal(tracker.sent.length, 3, "the third wait is two minutes");
  await attemptAfter(1_000);
  assert.equal(tracker.sent.length, 4);
});

test("Analytics never waits more than ten minutes between upload attempts", async () => {
  const tracker = loadTracker({ respond: () => ({ ok: false, status: 503 }) });
  trackN(tracker.api, 20);
  await settle();
  for (let failures = 1; failures <= 10; failures += 1) {
    tracker.clock.now += 1_000;
    await tracker.api.trackerFlushQueue();
    assert.equal(tracker.sent.length, failures, `after failure ${failures} a retry a second later waits`);
    tracker.clock.now += 10 * MINUTE - 1_000;
    await tracker.api.trackerFlushQueue();
    assert.equal(tracker.sent.length, failures + 1, `after failure ${failures} the retry ten minutes on is made`);
  }
});

test("a successful upload ends the wait, so the next failure waits the shortest time again", async () => {
  let mode = "fail";
  const tracker = loadTracker({ respond: () => (mode === "fail" ? { ok: false, status: 503 } : { ok: true, status: 200 }) });
  trackN(tracker.api, 20);
  await settle();
  assert.equal(tracker.sent.length, 1);
  mode = "ok";
  tracker.clock.now += 30_000;
  await tracker.api.trackerFlushQueue();
  assert.equal(tracker.sent.length, 2, "the retry after 30 seconds succeeds");
  mode = "fail";
  trackN(tracker.api, 20);
  await settle();
  assert.equal(tracker.sent.length, 3, "a new batch goes straight out, with no wait left over");
  tracker.clock.now += 29_000;
  await tracker.api.trackerFlushQueue();
  assert.equal(tracker.sent.length, 3, "after a failure the wait is 30 seconds again, not a minute");
  tracker.clock.now += 1_000;
  await tracker.api.trackerFlushQueue();
  assert.equal(tracker.sent.length, 4);
});

test("in the app, no position is sent while it is hidden or the phone is locked (a followed walk keeps it running)", async () => {
  const fix = { latitude: 51.66, longitude: 0.05, receivedAt: 0 };
  const appState = { rawUserLocation: fix, compassHeading: null };
  const { api, queued, timers, context, clock } = loadTracker({ state: appState });
  context.Native = { isNative: true };
  fix.receivedAt = clock.now;
  context.document.visibilityState = "hidden";
  api.startLocationTracking();
  await settle();
  for (const timer of timers) timer.fn();
  assert.deepEqual(queued().filter((e) => e.type === "location"), []);
  context.document.visibilityState = "visible";
  for (const timer of timers) timer.fn();
  assert.equal(queued().filter((e) => e.type === "location").length, 1);
});

test("a new visitor's usage events are recorded without being asked", () => {
  const { api, queued } = loadTracker({ consent: null });
  trackN(api, 1);
  assert.equal(queued().length, 1);
});

// --- Search, walk opened and feature use ---

const tracking = require("../netlify/functions/lib/tracking-store.js");
const insights = require("../js/admin-insights.js");

test("without consent, searches, walk opens and feature use record nothing", async () => {
  const { api, queued, context } = loadTracker({ consent: false });
  api.trackSearchResults("oak", 3);
  api.trackSearchPick("oak", "tree", { tagNumber: "12" });
  api.trackWalkOpen("w1", "list");
  api.trackFeature("3d", "on");
  api.trackViewSoon();
  assert.deepEqual(queued(), []);
  assert.equal(context.localStorage.getItem("ff-uid"), null);
});

test("a search is recorded once it settles, lower-cased with emails and coordinates taken out, and with no position", () => {
  const { api, queued } = loadTracker({ state: { userLocation: { latitude: 51.65, longitude: 0.04 } } });
  api.trackSearchResults("  Hollow OAK bob@example.com 51.6612, 0.0456 ", 0);
  const [event, ...rest] = queued();
  assert.deepEqual(rest, []);
  assert.deepEqual(Object.keys(event).sort(), ["query", "resultCount", "ts", "type", "uid"]);
  assert.equal(event.query, "hollow oak");
  assert.equal(event.resultCount, 0);
});

test("a search made only of things that are scrubbed records nothing", () => {
  const { api, queued } = loadTracker();
  api.trackSearchResults("TQ 41234 98765", 0);
  api.trackSearchResults("IG10 4AE", 0);
  api.trackSearchResults("a@b.co", 0);
  assert.deepEqual(queued(), []);
});

test("redrawing the same results records one search; clearing the field makes the next one new", () => {
  const { api, queued } = loadTracker();
  api.trackSearchResults("oak", 30);
  api.trackSearchResults("oak", 30);
  api.trackSearchCleared();
  api.trackSearchResults("oak", 30);
  assert.equal(queued().filter((e) => e.type === "search").length, 2);
});

test("picking a result records the pending search first, then what was picked", () => {
  const app = loadTracker();
  app.context.setTimeout = () => 0; // the settle pause has not passed yet
  app.context.clearTimeout = () => {};
  app.api.trackSearchResults("oak", 3);
  assert.equal(app.queued().length, 0);
  app.api.trackSearchPick("Oak", "tree", { tagNumber: "1234", commonName: "English Oak" });
  assert.deepEqual(app.queued().map((e) => [e.type, e.query, e.itemId ?? null]), [["search", "oak", null], ["search_pick", "oak", "1234"]]);
});

test("a view is read from the address and recorded when it changes; other screens are not views", () => {
  const { api, queued, context } = loadTracker();
  const visit = (pathname, hash = "") => { context.window.location = { pathname, hash }; api.trackViewSoon(); };
  visit("/nearby");
  visit("/nearby", "#near=51.6,0.04");
  visit("/walks");
  visit("/walks/save-the-forest");
  visit("/walks");
  visit("/places/loughton/walks/");
  visit("/places/");
  visit("/settings");
  visit("/nearby", "#tree=r1");
  visit("/community");
  assert.deepEqual(queued().map((e) => e.value), ["Nearby", "Walks", "Places", "Community"]);
});

const NOW_ISO = "2026-11-06T09:00:00.000Z";
const NOW_MS = Date.parse(NOW_ISO);
const clean = (event) => tracking.sanitizeEvent({ uid: "u1", ts: NOW_ISO, userLat: 51.6, userLng: 0.04, lat: 51.6, lng: 0.04, ...event }, { now: NOW_MS });

test("the server keeps only the listed fields of the new events, never a position, and stores unknown features as other", () => {
  assert.deepEqual(clean({ type: "search", query: "Oak me@x.org 51.6612,0.0456", resultCount: 2 }), { type: "search", uid: "u1", ts: NOW_ISO, query: "oak", resultCount: 2 });
  assert.equal(clean({ type: "search", query: "x".repeat(200), resultCount: 0 }).query.length <= 80, true);
  assert.equal(clean({ type: "search", query: "oak" }), null);
  assert.equal(clean({ type: "search", query: "51.6612", resultCount: 0 }), null);
  assert.deepEqual(Object.keys(clean({ type: "search_pick", query: "oak", itemType: "tree", itemId: "1", itemName: "Oak" })).sort(), ["itemId", "itemName", "itemType", "query", "ts", "type", "uid"]);
  assert.deepEqual(clean({ type: "walk_open", walkId: "w1", source: "list" }), { type: "walk_open", uid: "u1", ts: NOW_ISO, walkId: "w1", source: "list" });
  assert.equal(clean({ type: "walk_open", walkId: "w1", source: "51.6,0.04" }).source, undefined);
  assert.deepEqual(clean({ type: "feature", feature: "3d", value: "on" }), { type: "feature", uid: "u1", ts: NOW_ISO, feature: "3d", value: "on" });
  assert.equal(clean({ type: "feature", feature: "3d", value: "51.6,0.04" }).value, "other");
  assert.deepEqual([clean({ type: "feature", feature: "__proto__", value: "x" }).feature, clean({ type: "feature", feature: "constructor" }).value], ["other", "other"]);
});

test("the new events survive packing, and walk rows stored before walk_open still read", () => {
  const events = [
    clean({ type: "search", query: "oak", resultCount: 2 }),
    clean({ type: "search_pick", query: "oak", itemType: "tree", itemId: "1", itemName: "Oak" }),
  ];
  assert.deepEqual(tracking.unpackEvents(tracking.packEvents("search", events)), events.map((e) => ({ ...e, ...(e.type === "search" ? { itemType: null, itemId: null, itemName: null } : { resultCount: null }) })));
  const features = [clean({ type: "feature", feature: "view", value: "Walks" }), clean({ type: "feature", feature: "3d", value: "off" })];
  assert.deepEqual(tracking.unpackEvents(tracking.packEvents("feature", features)), features);
  assert.equal(tracking.mergeEvents(features).length, 2, "two features in the same millisecond are both kept");
  const opened = clean({ type: "walk_open", walkId: "w1", source: "search" });
  const [back] = tracking.unpackEvents(tracking.packEvents("walk", [opened]));
  assert.deepEqual([back.type, back.walkId, back.source], ["walk_open", "w1", "search"]);
  const old = tracking.unpackEvents({ v: 2, type: "walk", uids: ["u1"], rows: [[0, NOW_MS, "w1", 1, 4, "stage"]] });
  assert.deepEqual([old[0].type, old[0].stageIndex, old[0].source], ["walk_stage", 1, undefined]);
});

test("new events are stored by day and read back for the admin", async () => {
  const data = new Map();
  const adapter = {
    getJSON: async (k) => data.get(k) ?? null,
    setJSON: async (k, v) => { data.set(k, v); },
    delete: async (k) => { data.delete(k); },
    listKeys: async (prefix) => [...data.keys()].filter((k) => k.startsWith(prefix)),
    firstPageKeys: async () => [],
  };
  await tracking.storeBatch(adapter, [
    clean({ type: "search_pick", query: "oak", itemType: "tree" }),
    clean({ type: "feature", feature: "report", value: "feedback" }),
    clean({ type: "walk_open", walkId: "w1" }),
  ], { now: NOW_MS });
  await tracking.compact(adapter, { now: NOW_MS });
  const read = await tracking.readWindow(adapter, { windowDays: 1, now: NOW_MS });
  assert.deepEqual([read.searches.map((e) => e.type), read.features.map((e) => e.value), read.walks.map((e) => e.type)], [["search_pick"], ["feedback"], ["walk_open"]]);
});

test("every filter the app offers can be recorded by name", () => {
  const context = {};
  vm.createContext(context);
  vm.runInContext(`${fs.readFileSync(path.join(__dirname, "..", "js", "categories.js"), "utf8")}\nglobalThis.keys = [...FILTER_SUBFILTERS_BY_KEY.keys()];`, context);
  const known = require("../js/tracker.js").TRACKER_FEATURES.filter;
  assert.deepEqual([...context.keys].filter((key) => !known.includes(key)), []);
});

test("search and feature summaries count picks, misses and people", () => {
  const ev = (type, uid, extra) => ({ type, uid, ts: NOW_ISO, ...extra });
  const rows = insights.summariseSearches([
    ev("search", "a", { query: "oak", resultCount: 5 }), ev("search_pick", "a", { query: "oak" }), ev("search_pick", "a", { query: "oak" }),
    ev("search", "b", { query: "oak", resultCount: 5 }), ev("search", "b", { query: "yew", resultCount: 0 }),
    ev("search_pick", "c", { query: "ash" }),
  ]);
  assert.deepEqual(rows.map((r) => [r.query, r.searches, r.picked, r.noResults, r.people]), [["oak", 2, 2, 0, 2], ["yew", 1, 0, 1, 1]]);
  const features = insights.summariseFeatures([ev("feature", "a", { feature: "3d", value: "on" }), ev("feature", "a", { feature: "3d", value: "on" }), ev("feature", "b", { feature: "report", value: "feedback" })]);
  assert.deepEqual(features.map((r) => [r.feature, r.value, r.count, r.people]), [["3d", "on", 2, 1], ["report", "feedback", 1, 1]]);
  const [walk] = insights.summariseWalks([ev("walk_open", "a", { walkId: "w1" }), ev("walk_open", "b", { walkId: "w1" })]);
  assert.deepEqual([walk.opened, walk.started, walk.completed, walk.completionRate], [2, 0, 0, null]);
});

const scrubQuery = require("../js/tracker.js").trackerScrubQuery;

test("phone numbers are taken out of a search, however they are written", () => {
  for (const number of ["07700 900123", "07700900123", "020 7946 0958", "(020) 7946-0958", "+44 (0)20 7946 0958", "+1 (212) 555-0199", "020.7946.0958", "555-0199"]) {
    assert.equal(scrubQuery(`oak ${number}`), "oak", number);
  }
});

test("insurance numbers, postal codes, and anything with an @ or looking like a web address are taken out of a search", () => {
  for (const private_ of ["QQ 12 34 56 C", "qq123456c", "IG10 4AE", "ig104ae", "IG10", "K1A 0B1", "1234 AB", "bob@home", "@bobsmith", "bob@example.com", "https://example.com/a?b=1", "www.example.org", "example.co.uk/me"]) {
    assert.equal(scrubQuery(`oak ${private_} pub`), "oak pub", private_);
  }
});

test("a search that is only or mostly digits is never kept", () => {
  for (const query of ["1234", "123456", "#1234", "ef 1234", "12 34 a", "51"]) assert.equal(scrubQuery(query), "", query);
});

test("an ordinary search is kept, and stays capped at 80 characters", () => {
  assert.equal(scrubQuery("Oak near Chingford"), "oak near chingford");
  for (const query of ["st. mary's church", "a104", "m11", "high beach", "tree 12"]) assert.equal(scrubQuery(query), query);
  assert.equal(scrubQuery("oak ".repeat(60)).length <= 80, true);
});

const tagQuery = require("../js/tracker.js").trackerTagQuery;

test("a tree tag is read from what was typed, and longer or phone-like numbers are not tags", () => {
  assert.deepEqual(["#0042", "42", "EF 1234", "ef-21500", "#0", "9"].map(tagQuery), ["42", "42", "1234", "21500", "0", "9"]);
  for (const query of ["07700900123", "07700 900123", "123456", "0123456", "a104", "m11", "oak 42"]) assert.equal(tagQuery(query), null, query);
});

test("a tag lookup waits for a pick or for Search to close, and carries no position", () => {
  for (const finish of [(api) => api.trackSearchClosed(), (api) => api.trackSearchPick("42", "tree", { tagNumber: "42" })]) {
    const { api, queued } = loadTracker({ state: { userLocation: { latitude: 51.65, longitude: 0.04 } } });
    api.trackTagLookup("42", true); // this harness runs every timer at once: the pause has passed
    assert.deepEqual(queued(), []);
    finish(api);
    const [event] = queued();
    assert.deepEqual(Object.keys(event).sort(), ["matched", "tagNumber", "ts", "type", "uid"]);
  }
});

test("a pause part way through a phone number records nothing, even when Search is then closed", () => {
  const { api, queued } = loadTracker();
  api.trackTagLookup("7700", false); // "07700", then a pause
  assert.deepEqual(queued(), []);
  api.trackTagDrop(); // the next digit is typed
  api.trackSearchResults("07700900123", 0);
  api.trackSearchClosed();
  assert.deepEqual(queued(), []);
});

test("tag lookups are kept by the server, survive packing and are summarised for the admin", () => {
  const event = clean({ type: "tag", tagNumber: "42", matched: false });
  assert.deepEqual(event, { type: "tag", uid: "u1", ts: NOW_ISO, tagNumber: "42", matched: false });
  for (const bad of [{ tagNumber: "7700900123", matched: true }, { tagNumber: "0042", matched: true }, { tagNumber: "42" }]) assert.equal(clean({ type: "tag", ...bad }), null);
  assert.deepEqual(tracking.unpackEvents(tracking.packEvents("tag", [event])), [event]);
  const rows = insights.summariseTags([event, { ...event, uid: "u2" }, clean({ type: "tag", tagNumber: "7", matched: true })]);
  assert.deepEqual(rows.map((r) => [r.tagNumber, r.lookups, r.matched, r.people]), [["42", 2, false, 2], ["7", 1, true, 1]]);
});

test("a number starting with 0 is a tag only when written with #", () => {
  assert.equal(tagQuery("07700"), null);
  assert.equal(tagQuery("#0042"), "42");
  assert.equal(tagQuery("1234"), "1234");
});
