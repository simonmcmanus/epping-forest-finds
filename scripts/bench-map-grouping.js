#!/usr/bin/env node
// Repeatable measurement of the map's grouping and footprint cost at synthetic scale (issues #1207, #1175).
// Usage: node scripts/bench-map-grouping.js [--json]
// BENCH_RENDERER=<path> times another copy of renderer.js (for a before/after comparison, e.g. `git show main:js/renderer.js`).
// Loads js/renderer.js in a vm sandbox (as test/renderer-frame.test.js does) and times, with deterministic data:
//   - groupMapMarkers over 25,000 places (cold build), plus 3,000 all-separate on-screen pointers
//   - clusterSplitScale probes for a 300-member group
//   - markerFootprints over the painted clusters while the camera pans (1x and 0.3x)
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function load() {
  const state = {
    viewport: { x: 0, tx: 0, ty: 0, scale: 1 }, fitScale: 1, canvasLogicalWidth: 400, canvasLogicalHeight: 800,
    emojiScaleAnimated: 1, tiltBetaSmoothed: 0,
  };
  const context = {
    window: { addEventListener() {}, devicePixelRatio: 1 }, document: { addEventListener() {} }, state, console,
    performance, Math, pixelRatio: () => 1,
    clamp: (v, lo, hi) => Math.min(hi, Math.max(lo, v)),
    els: {}, ICON_PATHS: {}, worldToScreen: (p) => ({ x: p.x, y: p.y }),
    tiltActive: () => false, tiltInfluence: () => 0,
    COMMUNITY_MOVED_COPY: { reportedHere: "Reported here" },
  };
  vm.createContext(context);
  for (const f of ["categories.js", "renderer.js"]) {
    const file = f === "renderer.js" && process.env.BENCH_RENDERER ? process.env.BENCH_RENDERER : path.join(__dirname, "..", "js", f);
    vm.runInContext(fs.readFileSync(file, "utf8"), context, { filename: file });
  }
  return context;
}

function rng(seed) { let s = seed; return () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648; }
function places(n, spread, seed = 7, types = ["tree", "landmark"]) {
  const next = rng(seed);
  const lookup = {};
  for (const t of types) lookup[t] = new Set();
  for (let i = 0; i < n; i++) lookup[types[i % types.length]].add({ id: `p${i}`, commonName: "Oak", point: { x: next() * spread, y: next() * spread } });
  return lookup;
}
function time(fn, runs = 9) {
  fn(); // warm up
  const t = [];
  for (let i = 0; i < runs; i++) { const s = performance.now(); fn(); t.push(performance.now() - s); }
  t.sort((a, b) => a - b);
  return t[0]; // the fastest run: least disturbed by whatever else the machine is doing
}

const ctx = load();
const results = {};
const screenAt = (scale, ox = 0) => (p) => ({ x: p.x * scale + ox, y: p.y * scale });
const fresh = () => ctx.resetMarkerGroupMemory && ctx.resetMarkerGroupMemory();

// 25k places over a forest-sized plane, at a zoomed-out and a closer camera.
const big = places(25000, 2500);
for (const scale of [0.3, 1]) {
  results[`group 25k places @${scale}x (cold)`] = time(() => { fresh(); ctx.groupMapMarkers(big, screenAt(scale), "bench"); });
}
// Warm: same lookup again with memory (the per-frame path while panning).
fresh(); ctx.groupMapMarkers(big, screenAt(1), "bench-warm");
results["group 25k places @1x (warm memory, pan)"] = time(() => { ctx.groupMapMarkers(big, screenAt(1, 3), "bench-warm"); });

// 3,000 on-screen pointers, all separate (#1175).
// A jittered lattice 64 px apart over a 3800 x 3200 px area: every pointer stands clear of its neighbours.
const sparse = { tree: new Set() };
{
  const next = rng(3);
  for (let i = 0; i < 3000; i++) sparse.tree.add({ id: `s${i}`, commonName: "Oak", point: { x: (i % 60) * 64 + next() * 6, y: Math.floor(i / 60) * 64 + next() * 6 } });
}
fresh();
if (ctx.groupMapMarkers(sparse, screenAt(1), "bench-sep").length !== 3000) throw new Error("fixture: the 3000 pointers must all be separate");
results["group 3000 all-separate pointers"] = time(() => { fresh(); ctx.groupMapMarkers(sparse, screenAt(1), "bench-sep"); }, 15);

// clusterSplitScale on a 300-member group (#1175) and the tap solve on a 2000-member group.
const group = { items: [...places(300, 400, 11, ["tree"]).tree], itemType: "tree" };
results["clusterSplitScale 300 members"] = time(() => { ctx.clusterSplitScale(group, 0.05, 40); }, 9);
const bigGroup = { items: [...places(2000, 2000, 5, ["tree"]).tree], itemType: "tree" };
results["clusterTapScale 2000 members"] = time(() => { ctx.clusterTapScale(bigGroup, 0.05, 40); }, 5);

// Footprints: the painted clusters of the 25k build, outlined each frame while the camera pans.
for (const scale of [1, 0.3]) {
  fresh();
  const markers = ctx.groupMapMarkers(big, screenAt(scale), "bench-fp");
  const painted = new Set(markers.filter((m) => m.items.length > 1).slice(0, 200));
  results[`(layout @${scale}x: ${markers.length} markers, ${painted.size} painted)`] = 0;
  let step = 0;
  const toFlat = (p) => ({ x: p.x * scale, y: p.y * scale });
  results[`footprints ${painted.size} painted @${scale}x (pan frame)`] = time(() => {
    step++;
    const dx = step * 0.5;
    ctx.markerFootprints(markers, (p) => ({ x: p.x * scale + dx, y: p.y * scale }), (p) => p, painted, false);
  }, 9);
  results[`footprints ${painted.size} painted @${scale}x (resting frame)`] = time(() => {
    ctx.markerFootprints(markers, toFlat, (p) => p, painted, false);
  }, 9);
}

if (process.argv.includes("--json")) console.log(JSON.stringify(results, null, 2));
else for (const [k, v] of Object.entries(results)) console.log(`${k.padEnd(52)} ${v.toFixed(2)} ms`);
