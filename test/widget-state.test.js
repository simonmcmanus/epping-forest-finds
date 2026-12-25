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

// js/watch-destination.js and js/widget-state.js together, on a walk screen looking at stop `stopIndex`.
function loadOnWalk({ stopIndex, reached, completedAt = null, routeKind }) {
  const stop = { name: "Stop", latitude: 51.66, longitude: 0.05 };
  const walk = { id: "w", stops: [stop, stop, stop, stop], routeKind };
  const app = load({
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

test("a walk ended from its lock screen card is no longer under way for the widget, until another stop is reached", () => {
  let ended = null;
  let reached = [0, 1];
  const app = load({
    walksEnabled: () => true,
    readWalkProgress: () => ({ w: { reached, startedAt: 5 } }),
    walkLockStored: () => ({ ended }),
  });
  assert.equal(app.sent.at(-1).activeWalk.id, "w");
  ended = { walkId: "w", reached: 2 };
  app.change();
  assert.equal(app.sent.at(-1).activeWalk, null);
  reached = [0, 1, 2];
  app.change();
  assert.equal(app.sent.at(-1).activeWalk.id, "w");
});
