"use strict";
// What js/widget-state.js tells the iPhone widget about the place picked for navigation (spec/spec-native.md "iPhone widgets").

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const SOURCE = fs.readFileSync(path.join(__dirname, "..", "js", "widget-state.js"), "utf8");

function load(extra = {}) {
  const sent = [];
  const timers = [];
  const context = {
    Native: { widget: { setState: async (state) => { sent.push(state); return true; } } },
    document: { readyState: "complete", visibilityState: "visible", addEventListener() {} },
    setTimeout: (fn) => timers.push(fn),
    walksEnabled: () => false,
    visitLogEnabled: () => false,
    loadStoredOverviewFilters: () => ["pubs"],
    WALK_FILTER_KEYS: new Set(),
    ...extra,
  };
  vm.createContext(context);
  vm.runInContext(SOURCE, context);
  const settle = () => { while (timers.length) timers.shift()(); };
  settle();
  return { context, sent, change: () => { context.widgetStateChanged(); settle(); } };
}

test("the widget is told the place being navigated to, and when there is none", () => {
  let picked = { type: "landmark", name: "Loughton Camp", latitude: 51.6592, longitude: 0.0495, icon: "historic", path: "/nearby#place=id:camp", at: 1000 };
  const app = load({ guideDestination: () => picked });
  assert.deepEqual({ ...app.sent.at(-1).destination }, { name: "Loughton Camp", lat: 51.6592, lon: 0.0495, icon: "historic", path: "/nearby#place=id:camp", at: 1000 });
  picked = null;
  app.change();
  assert.equal(app.sent.at(-1).destination, null);
});

test("without a way to ask for the destination the widget is told there is none", () => {
  assert.equal(load().sent.at(-1).destination, null);
});

test("a member is told their coins and level; signed out there is none", () => {
  const score = { points: 30.4, keptRank: 0 };
  const rank = () => ({ name: "Sapling", coin: "sapling" });
  const progress = { readWalkProgress: () => ({}), walkLockStored: () => ({ ended: {} }) };
  const member = load({ ...progress, walksEnabled: () => true, communityReadScore: () => score, communityRank: rank });
  assert.deepEqual({ ...member.sent.at(-1).wallet }, { coins: 30, level: "Sapling", levelCoin: "sapling" });
  const signedOut = load({ ...progress, walksEnabled: () => false, communityReadScore: () => score, communityRank: rank });
  assert.equal(signedOut.sent.at(-1).wallet, null);
});

// js/watch-destination.js and js/widget-state.js together, on a walk screen looking at stop `stopIndex`.
function loadOnWalk({ stopIndex, reached, completedAt = null, routeKind, startedAt = Date.now() - 3600000, endedAt, newer, member = true }) {
  const stop = { name: "Stop", latitude: 51.66, longitude: 0.05 };
  const walk = { id: "w", stops: [stop, stop, stop, stop], routeKind };
  const progress = { w: { reached, completedAt, startedAt }, ...(newer ? { newer: { reached: [0], completedAt: null, startedAt: startedAt + 1 } } : {}) };
  const app = load({
    walksEnabled: () => member,
    readWalkProgress: () => progress,
    walkLockStored: () => ({ ended: endedAt === undefined ? {} : { w: endedAt } }),
    Native: { widget: { setState: async () => true }, watch: null },
    state: { selected: { type: "walk", walkId: "w", stopIndex, navTarget: stop } },
    loadedWalkById: () => walk,
    walkProgressOf: () => ({ reached, completedAt }),
    walkNextStopIndex: (_walk, progress, last) => [1, 2, 3, 4].map((step) => (last + step + 4) % 4).find((i) => !progress.reached.includes(i)),
    hasRealLocation: () => true,
    canGuideToPlaces: () => true,
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "js", "watch-destination.js"), "utf8"), app.context);
  app.change();
  return app.context.widgetState().destination;
}

test("the next stop of a walk under way is the walk, not a picked place, though the walk is not followed", () => {
  assert.equal(loadOnWalk({ stopIndex: 1, reached: [0] }), null);
});

test("another stop, a walk not started, a finished walk and a trail's stop are still places to head to", () => {
  for (const looking of [
    { stopIndex: 3, reached: [0] },
    { stopIndex: 0, reached: [] },
    { stopIndex: 1, reached: [0], completedAt: 5 },
    { stopIndex: 1, reached: [0], routeKind: "trail" },
  ]) {
    assert.equal(loadOnWalk(looking)?.path, "/walks/w", JSON.stringify(looking));
  }
});

test("the next stop of a walk the widget no longer shows as under way is a place to head to", () => {
  for (const looking of [
    { stopIndex: 1, reached: [0], startedAt: Date.now() - 25 * 3600000 },
    { stopIndex: 1, reached: [0], endedAt: 1 },
    { stopIndex: 1, reached: [0], newer: true },
    { stopIndex: 1, reached: [0], member: false },
  ]) {
    assert.equal(loadOnWalk(looking)?.path, "/walks/w", JSON.stringify(looking));
  }
});

// js/walk-lockscreen.js and js/widget-state.js together: "End walk" on the lock-screen card.
function loadEnding({ reached, following = "w", walkActivity = { stop: async () => {} } }) {
  const progress = { w: { reached, startedAt: 1000, completedAt: null } };
  const stored = new Map([["ff-walk-lockscreen-v1", JSON.stringify({ choice: "on", following: following && { walkId: following, since: Date.now() } })]]);
  const app = load({
    Native: { widget: null, walkActivity },
    walksEnabled: () => true,
    readWalkProgress: () => progress,
    localStorage: { getItem: (key) => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, value) },
    loadedWalks: () => null,
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "js", "walk-lockscreen.js"), "utf8"), app.context);
  return { context: app.context, progress, stored, active: () => app.context.widgetState().activeWalk };
}

test("a walk ended from its lock-screen card is no longer on the widget, until it is carried on", () => {
  const app = loadEnding({ reached: [0] });
  assert.equal(app.active().id, "w");
  app.context.walkLockEnd("w");
  assert.equal(app.active(), null);
  // Another stop reached: the walk is under way again.
  app.progress.w.reached = [0, 1];
  assert.equal(app.active().id, "w");
});

test("Start the walk or Start again after End walk puts it back on the widget", () => {
  for (const back of ["walkLockStartWalk", "walkLockRestart"]) {
    const app = loadEnding({ reached: [0] });
    app.context.walkScreen = () => ({ walkId: "w" });
    app.context.loadedWalkById = () => null;
    app.context.walkLockEnd("w");
    if (back === "walkLockStartWalk") app.context.walkLockStartWalk(() => {});
    else app.context.walkLockRestart("w");
    assert.equal(app.active()?.id, "w", back);
  }
});

test("ending the latest walk does not bring an older one back to the widget", () => {
  const app = loadEnding({ reached: [0] });
  app.progress.older = { reached: [0], startedAt: 500, completedAt: null };
  app.context.walkLockEnd("w");
  assert.equal(app.active(), null);
});

test("on the website, starting a walk or starting it again stores nothing for the lock screen", () => {
  const app = loadEnding({ reached: [0], walkActivity: null });
  app.stored.clear();
  app.context.walkScreen = () => ({ walkId: "w" });
  app.context.loadedWalkById = () => null;
  app.context.walkLockStartWalk(() => {});
  app.context.walkLockRestart("w");
  assert.deepEqual([...app.stored.keys()], []);
});

test("only a confirmed iPhone wallet supplies the local shimmer identity and numeric rank", () => {
  const extra = {
    readWalkProgress: () => ({}), walkLockStored: () => ({ ended: {} }), walksEnabled: () => true,
    communityReadScore: () => ({ points: 30, keptRank: 2 }),
    communityRank: () => ({ name: "Woodward", coin: "woodward" }),
    communityRankIndex: (points, keptRank) => { assert.equal(points, 30); assert.equal(keptRank, 2); return 2; },
    communityReadAccount: () => ({ signedIn: true, account: "account-a" }),
    communityIdentityConfirmed: true, communityIdentitySettled: true, communityAccountSwitching: false, communityScopeForeign: false,
  };
  const known = { coins: 30, level: "Woodward", levelCoin: "woodward" };
  const native = (platform, account = "account-a", token = "secret") => ({ platform, widget: { setState: async () => true },
    auth: { ready: Promise.resolve(), onChange() {}, token: () => token, account: { signedIn: true, account } } });
  const wallet = (platform, override = {}, account, token) => ({ ...load({ ...extra, ...override, Native: native(platform, account, token) }).context.widgetWallet() });
  assert.deepEqual(wallet("ios"), { ...known, animationAccount: "account-a", animationRank: 2 });
  assert.deepEqual(wallet("android"), known);
  assert.deepEqual(wallet("ios", { communityIdentityConfirmed: false }), known);
  assert.deepEqual(wallet("ios", { communityIdentitySettled: false }), known);
  assert.deepEqual(wallet("ios", { communityAccountSwitching: true }), known);
  assert.deepEqual(wallet("ios", { communityScopeForeign: true }), known);
  assert.deepEqual(wallet("ios", {}, "account-b"), known);
  assert.deepEqual(wallet("ios", { walksEnabled: () => false }), {});
  assert.deepEqual(wallet("ios", {}, "account-a", null), {});
});
