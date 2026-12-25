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
