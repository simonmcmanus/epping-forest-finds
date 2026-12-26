// The walk snapshot the lock screen reads, and the card's link back into the app (spec/spec-native.md "Walk on the lock screen").
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const walks = require("../js/walks.js");
globalThis.checkpointTitleText = walks.checkpointTitleText;
globalThis.checkpointEarnsCoin = walks.checkpointEarnsCoin;
const { buildWalkSnapshot } = require("../js/walk-snapshot.js");

const walk = {
  id: "w", title: "A walk",
  stops: [{ name: "Gate", lat: 51.6, lon: 0.01 }, { name: "Pond", lat: 51.61, lon: 0.02 }],
};
const tree = { walk: "w", order: 1, lat: 51.605, lon: 0.015, feature: { type: "veteran-tree", name: "English Oak", recordNumber: 7 } };
const journey = [{ kind: "stop", stopIndex: 0 }, { kind: "checkpoint", cp: tree }, { kind: "stop", stopIndex: 1 }];

test("the walk snapshot lists stops and trees in journey order with what is reached and the coins", () => {
  const snapshot = buildWalkSnapshot(walk, {
    journey, progress: { reached: [0], completedAt: null }, reachedIds: ["w#1"], earnedIds: [], coins: { earned: 0, total: 1 }, now: 123,
  });
  assert.deepEqual(snapshot, {
    v: 1, walkId: "w", title: "A walk", coins: { earned: 0, total: 1 }, completedAt: null, updatedAt: 123,
    items: [
      { kind: "stop", name: "Gate", lat: 51.6, lon: 0.01, reached: true, stopIndex: 0 },
      { kind: "checkpoint", name: "English Oak", lat: 51.605, lon: 0.015, reached: true, order: 1, coin: true, verified: false },
      { kind: "stop", name: "Pond", lat: 51.61, lon: 0.02, reached: false, stopIndex: 1 },
    ],
  });
});

test("a walk with no tree checkpoints is its stops", () => {
  const snapshot = buildWalkSnapshot(walk, { progress: { reached: [], completedAt: 9 } });
  assert.deepEqual(snapshot.items.map((item) => [item.kind, item.name, item.reached]), [["stop", "Gate", false], ["stop", "Pond", false]]);
  assert.equal(snapshot.completedAt, 9);
});

test("the walk snapshot carries the story each stop and tree tells on arrival, and none where there is nothing to say", () => {
  const told = { ...walk, stops: [{ ...walk.stops[0], fact: "The gate was built in 1890" }, { ...walk.stops[1], fact: "Maybe", confidence: "low" }] };
  const corner = { walk: "w", order: 2, lat: 51.606, lon: 0.016, feature: { type: "corner" } };
  const snapshot = buildWalkSnapshot(told, {
    journey: [...journey, { kind: "checkpoint", cp: corner }], progress: { reached: [] },
    treeStory: (cp) => (cp.order === 1 ? "A pollard, 3.7 m round." : ""),
  });
  assert.deepEqual(snapshot.items.map((item) => item.story), ["The gate was built in 1890.", "A pollard, 3.7 m round.", undefined, undefined]);
  assert.ok(!("story" in snapshot.items[2]) && !("story" in snapshot.items[3]));
});

// js/native.js in a page-like context: what the client can reach of the plugin, per platform.
function nativeFor({ platform = "ios", plugin = true, launchUrl = null, clock = { now: 0 }, sessionStorage, urlClass = URL } = {}) {
  const listeners = {};
  const App = {
    addListener: (event, handler) => { listeners[event] = handler; },
    getLaunchUrl: async () => (launchUrl ? { url: launchUrl } : undefined),
  };
  const window = {
    location: new URL("capacitor://localhost/"),
    sessionStorage,
    addEventListener() {},
    Capacitor: platform === "web" ? undefined : {
      isNativePlatform: () => true, getPlatform: () => platform,
      Plugins: { App, ...(plugin ? { ForestWalkActivity: { addListener() {}, isSupported: async () => ({ supported: true }) } } : {}) },
    },
  };
  const context = { window, document: { documentElement: { classList: { add() {} } }, addEventListener() {} }, navigator: {}, localStorage: { getItem: () => null }, URL: urlClass, Promise, setTimeout, clearTimeout, Date: { now: () => clock.now } };
  context.globalThis = context;
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "js", "native.js"), "utf8"), context);
  return { Native: context.Native, listeners };
}

test("the lock-screen walk exists only in the iOS and Android apps with their plugin", () => {
  assert.ok(nativeFor().Native.walkActivity);
  assert.ok(nativeFor({ platform: "android" }).Native.walkActivity);
  assert.equal(nativeFor({ platform: "web" }).Native.walkActivity, null);
  assert.equal(nativeFor({ platform: "android", plugin: false }).Native.walkActivity, null);
  assert.equal(nativeFor({ plugin: false }).Native.walkActivity, null);
});

test("tapping the card opens the walk at that stop or tree, launching the app once or while it runs", async () => {
  const { Native, listeners } = nativeFor({ launchUrl: "eppingforestfinds://walk/save-the-forest?checkpoint=2" });
  const opened = [];
  Native.walkActivity.onOpen((link) => opened.push({ ...link }));
  await new Promise((resolve) => setImmediate(resolve));
  // iOS also replays the launch address as an event: opened once.
  listeners.appUrlOpen({ url: "eppingforestfinds://walk/save-the-forest?checkpoint=2" });
  listeners.appUrlOpen({ url: "eppingforestfinds://walk/save-the-forest?stop=0" });
  listeners.appUrlOpen({ url: "eppingforestfinds://auth?code=x&state=y" });
  listeners.appUrlOpen({ url: "eppingforestfinds://walk/" });
  assert.deepEqual(opened, [
    { walkId: "save-the-forest", stopIndex: null, checkpoint: 2 },
    { walkId: "save-the-forest", stopIndex: 0, checkpoint: null },
  ]);
});

const CARD = "eppingforestfinds://walk/w?stop=1";
const settled = () => new Promise((resolve) => setImmediate(resolve));

test("the link that launched the app opens once when the event arrives first", async () => {
  const { Native, listeners } = nativeFor({ launchUrl: CARD });
  let opened = 0;
  Native.walkActivity.onOpen(() => { opened += 1; });
  listeners.appUrlOpen({ url: CARD });
  await settled();
  assert.equal(opened, 1);
});

test("tapping the same card again later opens the walk again, replayed launch event or not", async () => {
  const clock = { now: 0 };
  const { Native, listeners } = nativeFor({ launchUrl: CARD, clock });
  let opened = 0;
  Native.walkActivity.onOpen(() => { opened += 1; });
  await settled();
  clock.now = 60_000;
  listeners.appUrlOpen({ url: CARD });
  assert.equal(opened, 2);
});

test("tapping the nearby-trees card opens the app at that tree", async () => {
  const { Native, listeners } = nativeFor();
  const opened = [];
  Native.walkActivity.onOpen((link) => opened.push({ ...link }));
  await settled();
  listeners.appUrlOpen({ url: "eppingforestfinds://tree/r123" });
  listeners.appUrlOpen({ url: "eppingforestfinds://tree/" });
  assert.deepEqual(opened, [{ treeKey: "r123" }]);
});

const END = "eppingforestfinds://end-walk/save-the-forest";

test("End walk on the card is read only in the app's own link shape", async () => {
  const { Native, listeners } = nativeFor();
  const opened = [];
  Native.walkActivity.onOpen((link) => opened.push({ ...link }));
  await settled();
  for (const url of [
    "https://end-walk/save-the-forest",
    "eppingforestfinds://end-walk/",
    "eppingforestfinds://end-walk/a/b",
    `${END}?x=1`,
    `${END}#x`,
    "eppingforestfinds://user@end-walk/save-the-forest",
    "eppingforestfinds://end-walk/%E0%A4%A",
    END,
  ]) listeners.appUrlOpen({ url });
  assert.deepEqual(opened, [{ walkId: "save-the-forest", endWalk: true }]);
});

test("a page reload does not replay the End walk link that launched the app", async () => {
  const store = new Map();
  const sessionStorage = { getItem: (key) => store.get(key) ?? null, setItem: (key, value) => store.set(key, value) };
  let opened = 0;
  for (let load = 0; load < 2; load += 1) {
    const { Native } = nativeFor({ launchUrl: END, sessionStorage });
    Native.walkActivity.onOpen(() => { opened += 1; });
    await settled();
  }
  assert.equal(opened, 1);
});

// Chromium before its standard parsing of app schemes leaves the host empty and the "//host" in the path.
class OldWebViewURL extends URL {
  get hostname() { return this.protocol === "eppingforestfinds:" ? "" : super.hostname; }
  get pathname() { return this.protocol === "eppingforestfinds:" ? `//${super.hostname}${super.pathname}` : super.pathname; }
}

test("the card's links open on an older Android WebView that cannot parse the app's own scheme", async () => {
  const { Native, listeners } = nativeFor({ platform: "android", urlClass: OldWebViewURL });
  const opened = [];
  Native.walkActivity.onOpen((link) => opened.push({ ...link }));
  await settled();
  listeners.appUrlOpen({ url: "eppingforestfinds://walk/save-the-forest?stop=1" });
  listeners.appUrlOpen({ url: "eppingforestfinds://tree/r123" });
  assert.deepEqual(opened, [{ walkId: "save-the-forest", stopIndex: 1, checkpoint: null }, { treeKey: "r123" }]);
});

// js/walk-lockscreen.js on one platform, with a plugin whose start fails: what the walk screen's row then says.
async function rowAfterFailedStart(platform) {
  const store = new Map([["ff-walk-lockscreen-v1", JSON.stringify({ choice: "on", following: null })]]);
  const walkRow = { id: "w", stops: [{ name: "Gate" }, { name: "Pond" }] };
  const plugin = {
    isSupported: async () => ({ supported: true }),
    start: async () => { throw Object.assign(new Error("no"), { code: "disabled" }); },
    stop: async () => ({}),
    getState: async () => ({ active: false, running: false, checkIns: [] }),
    onCheckIn() {},
    onOpen() {},
  };
  const context = {
    Native: { platform, walkActivity: plugin },
    localStorage: { getItem: (key) => store.get(key) ?? null, setItem: (key, value) => store.set(key, value) },
    document: { addEventListener() {} },
    setTimeout: () => 0,
    escapeHtml: (text) => String(text).replaceAll("'", "&#39;"),
    walkScreen: () => ({ walkId: "w" }),
    renderWalkScreen() {},
    loadedWalkById: () => walkRow,
    loadedWalks: () => [walkRow],
    walkProgressOf: () => ({ status: "active", reached: [] }),
    walkSnapshotFor: () => ({}),
    lockSettingsButtonHtml: () => "",
    walkingDistanceToMetres: () => 83,
    Promise, Date, JSON,
  };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "js", "walk-lockscreen.js"), "utf8"), context);
  context.wireWalkLockScreen();
  await settled();
  context.walkLockToggle();
  await settled();
  return context.walkLockRowHtml(walkRow);
}

test("a lock-screen start that fails names what to check on each phone", async () => {
  assert.match(await rowAfterFailedStart("ios"), /Check that Live Activities are on for Epping Forest Finds in your phone&#39;s Settings\./);
  const android = await rowAfterFailedStart("android");
  assert.match(android, /Check that notifications are on for Epping Forest Finds in your phone&#39;s Settings\./);
  assert.doesNotMatch(android, /Live Activit/);
});
