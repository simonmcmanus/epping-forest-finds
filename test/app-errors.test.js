/**
 * App error recording: what js/tracker.js sends when the app breaks, how the server scrubs, stores and returns it,
 * how the admin groups it, and the community conflict list the admin shows.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const tracking = require("../netlify/functions/lib/tracking-store.js");
const insights = require("../js/admin-insights.js");
const consensus = require("../netlify/functions/lib/community-consensus.js");

const SOURCE = fs.readFileSync(path.join(__dirname, "..", "js", "tracker.js"), "utf8");
const ORIGIN = "https://forest.test";
const NOW = Date.UTC(2026, 10, 6, 9, 0);

function loadTracker({ consent = true, pathname = "/nearby/filter", agent = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0)" } = {}) {
  const storage = new Map([["ff-track-v1", consent ? "1" : "0"]]);
  const listeners = new Map();
  const window = { location: { origin: ORIGIN, href: `${ORIGIN}${pathname}?q=Smith#here`, pathname } };
  window.addEventListener = (type, fn) => { if (!listeners.has(type)) listeners.set(type, []); listeners.get(type).push(fn); };
  const context = {
    window,
    URL,
    APP_CACHE_VERSION: "v12",
    localStorage: { getItem: (k) => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, String(v)), removeItem: (k) => storage.delete(k) },
    navigator: { onLine: false, userAgent: agent, maxTouchPoints: 5 },
    document: { addEventListener() {} },
    crypto: globalThis.crypto,
    setInterval: () => 1,
    clearInterval() {},
    setTimeout: () => 0,
  };
  context.globalThis = context;
  vm.createContext(context);
  vm.runInContext(`${SOURCE}\nglobalThis.api = { setTrackingConsent };`, context);
  const fire = (type, event) => { for (const fn of listeners.get(type) || []) fn(event); };
  return {
    api: context.api,
    storage,
    context,
    queued: () => JSON.parse(storage.get("ff-track-queue") || "[]"),
    error: (message, extra = {}) => fire("error", { message, filename: `${ORIGIN}/js/app.js?v=3`, lineno: 12, colno: 5, target: window, ...extra }),
    reject: (reason) => fire("unhandledrejection", { reason }),
  };
}

test("an uncaught script error is recorded with only the listed fields", () => {
  const app = loadTracker();
  app.error("Uncaught TypeError: Cannot read properties of undefined (reading 'name')");
  const [event] = app.queued();
  assert.deepEqual(Object.keys(event).sort(), ["appVersion", "column", "device", "line", "message", "screen", "source", "ts", "type", "uid"]);
  assert.equal(event.type, "app_error");
  assert.equal(event.message, "Uncaught TypeError: Cannot read properties of undefined (reading 'name')");
  assert.deepEqual([event.source, event.line, event.column, event.screen, event.device, event.appVersion], ["app.js", 12, 5, "nearby", "iOS", "v12"]);
});

test("no error is recorded without usage-tracking consent, and withdrawal drops queued ones", () => {
  const without = loadTracker({ consent: false });
  without.error("boom");
  without.reject(new Error("boom"));
  assert.equal(without.queued().length, 0);
  assert.equal(without.storage.has("ff-uid"), false);

  const app = loadTracker();
  app.error("boom");
  assert.equal(app.queued().length, 1);
  app.api.setTrackingConsent(false);
  assert.equal(app.queued().length, 0);
});

test("positions, addresses, emails, ids and typed text are taken out of the message and the script name", () => {
  const app = loadTracker({ pathname: "/secret-place", agent: "curl/8" });
  app.error('Failed at 51.65432,-0.04321 fetching https://forest.test/data/local-roads.geojson?uid=abc#frag for bob@example.com token abcdef0123456789abcdef and "Grandma\'s house" id 3f2b9c1a-1111-2222-3333-444455556666', {
    filename: "https://cdn.example.com/lib.js?key=1",
  });
  const [event] = app.queued();
  for (const leak of ["51.65", "0.043", "forest.test", "uid=", "frag", "bob@", "abcdef0123", "Grandma", "3f2b9c1a"]) {
    assert.ok(!event.message.includes(leak), `${leak} left in: ${event.message}`);
  }
  assert.ok(event.message.includes("local-roads.geojson"), event.message);
  assert.deepEqual([event.source, event.screen, event.device], ["other", "other", "other"]);
  assert.ok(!JSON.stringify(event).includes("curl"));
});

test("a long message is cut to 200 characters and a JSON parse error keeps none of the quoted data", () => {
  const app = loadTracker();
  app.error(`x ${"long words ".repeat(60)}`);
  app.error('SyntaxError: Unexpected token o, "{"name":"Bo Smith"}" is not valid JSON');
  const [long, json] = app.queued();
  assert.equal(long.message.length <= 200, true);
  assert.equal(/Bo|Smith|name/.test(json.message), false, json.message);
});

test("quoted text holding an apostrophe, or in curly quotes, is taken out whole", () => {
  const scrub = require("../js/tracker.js").trackerScrubMessage;
  const cases = [
    ["Unknown place 'King's Oak'", "Unknown place [text]"],
    ["No entry for 'John Smith's house' in cache", "No entry for [text] in cache"],
    ["Unknown place 'King's Oak", "Unknown place [text]"],
    ["Bad names 'oak' and 'Jess' Cottage' here", "Bad names [text] here"],
    ["Unknown place \u2018King\u2019s Oak\u2019", "Unknown place [text]"],
    ["Unknown place \u201cJohn Smith\u201d", "Unknown place [text]"],
    ["Note \u2018Bo Smith lives here", "Note [text]"],
  ];
  for (const [message, expected] of cases) {
    assert.equal(scrub(message), expected, message);
    assert.equal(scrub(expected), expected, "safe to run twice");
  }
});

test("a plain code name in quotes and ordinary apostrophes stay readable", () => {
  const scrub = require("../js/tracker.js").trackerScrubMessage;
  for (const message of [
    "Cannot read properties of undefined (reading 'name')",
    "can't access property \"name\", x is undefined",
    "We can't read 'name' here",
  ]) assert.equal(scrub(message), message);
  assert.equal(scrub("can\u2019t read \u2018name\u2019"), "can't read 'name'");
});

test("a failed image or other resource is not an app error", () => {
  const app = loadTracker();
  app.error(undefined, { target: { tagName: "IMG" } });
  app.error("Script error.", { target: { tagName: "IMG" } });
  assert.equal(app.queued().length, 0);
});

test("repeats are recorded once and a page records at most ten different errors", () => {
  const app = loadTracker();
  for (let i = 0; i < 5; i += 1) app.error("same");
  assert.equal(app.queued().length, 1);
  for (let i = 0; i < 30; i += 1) app.error("other", { lineno: 100 + i });
  assert.equal(app.queued().length, 10);
});

test("an unhandled rejection takes its place from the top stack frame and never sends the stack", () => {
  const app = loadTracker();
  const reason = new TypeError("nope");
  reason.stack = `TypeError: nope\n    at load (${ORIGIN}/js/loader.js?v=1:40:7)\n    at boot (${ORIGIN}/js/app.js:9:1)`;
  app.reject(reason);
  app.reject({ lat: 51.6, name: "Secret Tree" });
  const [first, second] = app.queued();
  assert.deepEqual([first.message, first.source, first.line, first.column], ["TypeError: nope", "loader.js", 40, 7]);
  assert.ok(!JSON.stringify(first).includes("boot"));
  assert.equal(second.message, "Unhandled rejection with no error message");
  assert.ok(!JSON.stringify(second).includes("Secret"));
});

test("the error handler never throws, even when storage and the reason do", () => {
  const app = loadTracker();
  app.context.localStorage.getItem = () => { throw new Error("blocked"); };
  assert.doesNotThrow(() => app.error("boom"));
  const hostile = {};
  Object.defineProperty(hostile, "message", { get() { throw new Error("trap"); } });
  assert.doesNotThrow(() => app.reject(hostile));
});

const raw = (over = {}) => ({ type: "app_error", uid: "u1", ts: new Date(NOW).toISOString(), message: "boom", source: "app.js", line: 3, column: 4, screen: "walks", device: "Android", appVersion: "v12", ...over });

test("the server scrubs and allow-lists an error again, and keeps no other field", () => {
  const stored = tracking.sanitizeEvent(raw({
    message: "at 51.5,0.1 mail a@b.com https://x.test/a.js?q=secret", source: "https://x.test/a.js?q=1", screen: "Secret Tree", device: "Pixel 9 build", appVersion: "ua string",
    line: -1, column: "4", lat: 51.6, stack: "at x", userAgent: "UA", url: "https://x.test/",
  }), { now: NOW });
  assert.deepEqual(Object.keys(stored).sort(), ["appVersion", "column", "device", "line", "message", "screen", "source", "ts", "type", "uid"]);
  assert.equal(stored.message, "at [number],[number] mail [email] a.js");
  assert.deepEqual([stored.source, stored.line, stored.column, stored.screen, stored.device, stored.appVersion], ["other", null, null, "other", "other", null]);
  assert.equal(tracking.sanitizeEvent(raw({ message: "" }), { now: NOW }), null);
});

function memoryStore() {
  const blobs = new Map();
  return {
    blobs,
    async getJSON(key) { return blobs.has(key) ? JSON.parse(blobs.get(key)) : null; },
    async setJSON(key, value) { blobs.set(key, JSON.stringify(value)); },
    async delete(key) { blobs.delete(key); },
    async listKeys(prefix) { return [...blobs.keys()].filter((k) => k.startsWith(prefix)).sort(); },
    async firstPageKeys(prefix) { return this.listKeys(prefix); },
  };
}

test("errors are stored apart from visits and come back the same before and after compaction", async () => {
  const store = memoryStore();
  const events = [raw(), raw({ message: "another" }), raw({ uid: "u2" })].map((e) => tracking.sanitizeEvent(e, { now: NOW }));
  events[2].beta = true;
  await tracking.storeBatch(store, events, { now: NOW });
  const before = await tracking.readWindow(store, { windowDays: 7, now: NOW });
  assert.equal(before.errors.length, 3, "two different errors in the same millisecond are both kept");
  assert.equal(before.locations.length + before.clicks.length + before.walks.length + before.navigation.length, 0);
  await tracking.compact(store, { now: NOW });
  assert.ok([...store.blobs.keys()].every((k) => k.startsWith("daily/error/")));
  const after = await tracking.readWindow(store, { windowDays: 7, now: NOW });
  assert.deepEqual(after.errors, before.errors);
  assert.equal(after.errors.filter((e) => e.beta).length, 1);
});

test("the admin groups identical errors with times, people, places seen and the newest first", () => {
  const at = (m) => new Date(NOW + m * 60000).toISOString();
  const rows = insights.summariseErrors([
    raw({ ts: at(0) }), raw({ ts: at(5), uid: "u2", screen: "nearby", device: "iOS" }), raw({ ts: at(6) }),
    raw({ ts: at(9), message: "newer" }),
  ]);
  assert.deepEqual(rows.map((r) => r.message), ["newer", "boom"]);
  const [, boom] = rows;
  assert.deepEqual([boom.times, boom.people, boom.source, boom.line, boom.lastSeen], [3, 2, "app.js", 3, at(6)]);
  assert.deepEqual([boom.screens, boom.devices, boom.versions], [["nearby", "walks"], ["Android", "iOS"], ["v12"]]);
});

test("the admin community figures list what conflicts, with no one's device, position or note", () => {
  const state = {
    overlay: {}, conflicts: ["tree:42", "place:id:node/7"], scores: {},
    conflictDetails: [
      { target: "tree:42", counts: { VERIFIED: 1, NOT_HERE: 1 }, t: 100, tlat: 51.6, tlon: 0.1 },
      { target: "place:id:node/7", counts: { OPEN_CONFIRMED: 1, CLOSED: 2 }, t: 200 },
    ],
  };
  const { conflictList } = consensus.communityAdminStats([], state, NOW);
  assert.deepEqual(conflictList, [
    { kind: "place", ref: "node/7", counts: { OPEN_CONFIRMED: 1, CLOSED: 2 }, t: 200 },
    { kind: "tree", ref: "42", counts: { VERIFIED: 1, NOT_HERE: 1 }, t: 100 },
  ]);
});
