// Per-frame work in js/renderer.js: the coarse-pointer query is cached and the padded viewport bounds are
// shared across roads, paths and the environment layer, without ever serving stale bounds.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function loadRenderer({ matchMedia } = {}) {
  const calls = { screenToWorld: 0, matchMedia: [] };
  const viewport = { x: 0, scale: 1 };
  const lineWidths = [];
  const ctx = new Proxy({}, {
    get: (target, key) => (key in target ? target[key] : () => {}),
    set: (target, key, value) => { target[key] = value; if (key === "lineWidth") lineWidths.push(value); return true; },
  });
  const state = {
    viewport, fitScale: 1, canvasLogicalWidth: 400, canvasLogicalHeight: 300,
    roads: [{ roadType: "residential", bbox: { minX: 0, maxX: 10, minY: 0, maxY: 10 }, segments: [[{ x: 1, y: 1 }, { x: 5, y: 5 }]] }],
    paths: [{ pathType: "footpath", bbox: { minX: 0, maxX: 10, minY: 0, maxY: 10 }, segments: [[{ x: 1, y: 1 }, { x: 5, y: 5 }]] }],
  };
  const windowStub = {
    matchMedia: matchMedia ? (query) => { calls.matchMedia.push(query); return matchMedia(query); } : undefined,
    addEventListener() {},
  };
  const context = {
    window: windowStub, document: { addEventListener() {} }, state, console,
    performance: { now: () => 0 },
    pixelRatio: () => 1,
    clamp: (v, lo, hi) => Math.min(hi, Math.max(lo, v)),
    screenToWorld: (x, y) => { calls.screenToWorld++; return { x: x + viewport.x, y }; },
    els: {}, ICON_PATHS: {}, worldToScreen: (p) => ({ x: p.x, y: p.y }),
    // Globals js/community.js defines before renderer.js loads in app.html.
    COMMUNITY_MOVED_COPY: { reportedHere: "Reported here" },
  };
  vm.createContext(context);
  // js/categories.js loads before js/renderer.js in app.html (filterKindColor gives the cluster kinds their hues).
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "js", "categories.js"), "utf8"), context, { filename: "js/categories.js" });
  const file = path.join(__dirname, "..", "js", "renderer.js");
  vm.runInContext(fs.readFileSync(file, "utf8"), context, { filename: "js/renderer.js" });
  return { context, calls, viewport, ctx, lineWidths, state };
}

test("coarse-pointer query is created once, and a pointer-type change still updates the next paint", () => {
  const mql = { matches: false };
  const { context, calls, ctx, lineWidths } = loadRenderer({ matchMedia: () => mql });
  context.state.viewport.scale = 2 ** 10; // zoomed far enough that the coarse and fine width caps differ
  for (let i = 0; i < 5; i++) context.drawPaths(ctx);
  const fine = Math.max(...lineWidths);
  lineWidths.length = 0;
  mql.matches = true;
  context.drawPaths(ctx);
  const coarse = Math.max(...lineWidths);
  assert.ok(coarse > fine, "coarse pointer widens the path stroke");
  assert.equal(calls.matchMedia.filter((q) => q.includes("pointer: coarse")).length, 1);
});

test("drawing without matchMedia falls back to a fine pointer", () => {
  const { context, ctx } = loadRenderer();
  assert.doesNotThrow(() => context.drawPaths(ctx));
});

test("one draw pass unprojects the viewport corners once for roads, paths and environment", () => {
  const { context, calls, ctx } = loadRenderer({ matchMedia: () => ({ matches: false }) });
  context.drawFrame = () => {
    context.drawRoads(ctx);
    context.drawPaths(ctx);
    context.environmentViewWorldBounds();
  };
  context.mapPinFadeOpacity = () => 1;
  context.draw();
  assert.equal(calls.screenToWorld, 4);
});

test("a viewport change between draws is never served stale bounds", () => {
  const { context, viewport } = loadRenderer({ matchMedia: () => ({ matches: false }) });
  context.drawFrame = () => {};
  context.mapPinFadeOpacity = () => 1;
  const before = context.environmentViewWorldBounds();
  context.draw();
  viewport.x = 1000;
  const after = context.environmentViewWorldBounds();
  assert.ok(after.minX > before.minX + 900);
  // and inside one pass, a different stage size recomputes
  let inside;
  context.drawFrame = () => {
    context.environmentViewWorldBounds();
    context.state.canvasLogicalWidth = 800;
    inside = context.environmentViewWorldBounds();
  };
  context.draw();
  assert.ok(inside.maxX > after.maxX);
});
