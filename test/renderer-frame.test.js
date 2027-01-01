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
    // js/tilt.js is not loaded here: the frame's tilt memo is stubbed as flat, which is what these draw tests expect.
    tiltActive: () => false, beginTiltFrame: () => {}, endTiltFrame: () => {},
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

test("walk route line is a thick, high-contrast stroke on the light map and unchanged on the dark map", () => {
  const { context } = loadRenderer();
  const light = vm.runInContext("mapPaletteFor('light')", context);
  const dark = vm.runInContext("mapPaletteFor('dark')", context);
  const rgb = (css) => css.match(/[\d.]+/g).slice(0, 3).map(Number);
  const alpha = (css) => { const m = css.match(/[\d.]+/g); return m.length > 3 ? Number(m[3]) : 1; };
  const lum = (c) => { const [r, g, b] = c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const ratio = (a, b) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
  for (const ground of [light.baseFrom, light.baseTo]) {
    const g = [1, 3, 5].map((i) => parseInt(ground.slice(i, i + 2), 16));
    const a = alpha(light.routeLine);
    const line = rgb(light.routeLine).map((v, i) => v * a + g[i] * (1 - a));
    assert.ok(ratio(line, g) >= 5, "light route line is at least 5:1 against the light ground");
  }
  assert.ok(light.routeWidth >= 4, "light route line is at least 4 CSS px");
  assert.ok(light.routeHaloExtra >= 3);
  assert.equal(dark.routeWidth, 3);
  assert.equal(dark.routeHaloExtra, 3);
  assert.equal(dark.routeLine, "rgba(242, 140, 108, 0.96)");
  assert.equal(dark.routeHalo, "rgba(9, 12, 16, 0.88)");
});

test("while the camera moves the map draws fewer, simpler roads, and the frame it settles on draws them all with their casing", () => {
  const { context, ctx, state } = loadRenderer({ matchMedia: () => ({ matches: false }) });
  let strokes = 0; let lineTos = 0;
  const counting = new Proxy(ctx, { get: (t, key) => (key === "stroke" ? () => { strokes++; } : key === "lineTo" ? () => { lineTos++; } : t[key]) });
  const dense = Array.from({ length: 200 }, (_, i) => ({ x: 20 + i * 0.1, y: 20 })); // 200 points in 20 px
  const speck = [{ x: 100, y: 100 }, { x: 100.5, y: 100.5 }];
  state.roads = [
    { roadType: "residential", bbox: { minX: 20, maxX: 40, minY: 20, maxY: 20 }, segments: [dense] },
    { roadType: "residential", bbox: { minX: 100, maxX: 100.5, minY: 100, maxY: 100.5 }, segments: [speck] },
  ];
  state.viewport.scale = 2; // past the fit scale, where roads are drawn
  state.canvasMotion = { capped: false };
  context.drawRoads(counting);
  const resting = { strokes, lineTos };
  strokes = 0; lineTos = 0;
  state.canvasMotion = { capped: true };
  context.drawRoads(counting);
  assert.equal(resting.strokes, 4, "at rest both roads are drawn, casing and colour each");
  assert.equal(strokes, 1, "in motion the speck is dropped and the long road has no casing");
  assert.ok(lineTos < resting.lineTos / 4, `a moving frame traces far fewer points (${lineTos} against ${resting.lineTos})`);
});

test("script animations read the shared motion tokens, and fall back when the page defines none", () => {
  const vm2 = require("node:vm");
  const load = (tokens) => {
    const context = { document: { documentElement: {} }, getComputedStyle: () => ({ getPropertyValue: (name) => tokens[name] || "" }), console };
    vm2.createContext(context);
    vm2.runInContext(fs.readFileSync(path.join(__dirname, "..", "js", "shared.js"), "utf8"), context, { filename: "js/shared.js" });
    return context.motionToken;
  };
  const withTokens = load({ "--motion-slow": " 280ms", "--ease-out": " cubic-bezier(0.2, 0.7, 0.2, 1)" });
  assert.equal(withTokens("--motion-slow", 1), 280);
  assert.equal(withTokens("--ease-out", "ease"), "cubic-bezier(0.2, 0.7, 0.2, 1)");
  assert.equal(load({})("--motion-slow", 280), 280);
});

// Level of detail follows the zoom level alone: the same rule on any screen (here a walk's stage, never the Places map).
test("zoomed far out the map keeps to the forest silhouette on any screen, and the detail returns once close enough", () => {
  const { context, state } = loadRenderer();
  state.forestOutline = [{ flat: new Float64Array([0, 0, 1, 0, 1, 1]), count: 3 }];
  state.townChoosing = false;
  state.walkStage = { index: 2 }; // not the Places map
  const scaleFor = (metresPerPixel) => (111320 * Math.cos((51.66 * Math.PI) / 180)) / metresPerPixel;
  state.viewport.scale = scaleFor(60);
  assert.equal(context.overviewDetailTarget(), 0, "far out: silhouette only");
  state.viewport.scale = scaleFor(22);
  assert.equal(context.overviewDetailTarget(), 0, "between the thresholds the silhouette holds");
  state.viewport.scale = scaleFor(15);
  assert.equal(context.overviewDetailTarget(), 1, "close in: detail");
  state.viewport.scale = scaleFor(22);
  assert.equal(context.overviewDetailTarget(), 1, "between the thresholds the detail holds (no flicker)");
  state.viewport.scale = scaleFor(30);
  assert.equal(context.overviewDetailTarget(), 0, "zoomed back out: silhouette again");
  state.forestOutline = null;
  assert.equal(context.overviewDetailTarget(), 1, "without the outline the full map always draws");
});

test("crossing out past the detail threshold drops the detail on that very frame, with no camera animation (pinch or wheel)", () => {
  const { context, state } = loadRenderer();
  state.forestOutline = [{ flat: new Float64Array([0, 0, 1, 0, 1, 1]), count: 3 }];
  state.townChoosing = false;
  const scaleFor = (metresPerPixel) => (111320 * Math.cos((51.66 * Math.PI) / 180)) / metresPerPixel;
  state.viewport.scale = scaleFor(10);
  for (let i = 0; i < 80; i += 1) context.overviewDetailMix(null);
  assert.equal(context.overviewDetailMix(null), 1, "close in the detail is fully shown");
  state.viewport.scale = scaleFor(40); // a pinch out: the viewport changes, no animation target is set
  assert.equal(state.viewportAnimationTo, undefined);
  assert.equal(context.overviewDetailMix(null), 0, "the detail is gone on the first frame past the threshold");
});

test("graded detail: major roads only through town-level zoom, minor roads and paths only when closer, with hysteresis", () => {
  const { context, state } = loadRenderer();
  const scaleFor = (metresPerPixel) => (111320 * Math.cos((51.66 * Math.PI) / 180)) / metresPerPixel;
  state.viewport.scale = scaleFor(15); // a phone's town frame
  assert.equal(context.lodExtrasWanted(), false, "town level: base only");
  state.viewport.scale = scaleFor(6);
  assert.equal(context.lodExtrasWanted(), true, "closer: the extras join");
  state.viewport.scale = scaleFor(8);
  assert.equal(context.lodExtrasWanted(), true, "inside the hysteresis band the extras hold");
  state.viewport.scale = scaleFor(10);
  assert.equal(context.lodExtrasWanted(), false, "back out: the extras go");
  const roads = [{ roadType: "primary" }, { roadType: "residential" }, { roadType: "tertiary" }, { roadType: "service" }];
  let base, extra, all;
  context.inLodPass("base", () => { base = context.lodItems(roads, context.lodRoadIsExtra).map((r) => r.roadType); });
  context.inLodPass("extra", () => { extra = context.lodItems(roads, context.lodRoadIsExtra).map((r) => r.roadType); });
  all = context.lodItems(roads, context.lodRoadIsExtra);
  assert.deepEqual(JSON.parse(JSON.stringify(base)), ["primary", "tertiary"], "the base pass walks the major roads only");
  assert.deepEqual(JSON.parse(JSON.stringify(extra)), ["residential", "service"], "the extra pass walks the rest, so no road is walked twice");
  assert.equal(all, roads, "outside a pass every road is drawn");
});

// Stubs what the extras layer needs: an off-screen canvas, a camera frame that follows the viewport, and a clock.
function extrasHarness({ reduced }) {
  const h = loadRenderer();
  const { context, state } = h;
  let nowMs = 1000;
  context.performance = { now: () => nowMs };
  context.requestDraw = () => {};
  context.prefersReducedMotion = () => reduced;
  context.flatProjectionFrame = () => ({ scale: state.viewport.scale, tx: state.viewport.x, ty: 0, rotating: false, cos: 1, sin: 0, pivot: null });
  Object.assign(state, { layers: [], cowPastures: [], environmentFeatures: [], buildingFeatures: [], canvasMotion: { scale: 1 } });
  const blank = () => new Proxy({ canvas: null, getTransform: () => ({}) }, { get: (t, k) => (k in t ? t[k] : () => {}), set: (t, k, v) => { t[k] = v; return true; } });
  context.document = { addEventListener() {}, createElement: () => { const canvas = { width: 0, height: 0 }; const c = blank(); c.canvas = canvas; canvas.getContext = () => c; return canvas; } };
  const screen = blank();
  screen.canvas = { width: 400, height: 300 };
  const scaleFor = (m) => (111320 * Math.cos((51.66 * Math.PI) / 180)) / m;
  state.viewport.scale = scaleFor(5); // close in: the extras are wanted
  const drawn = { count: 0 };
  context.drawRoads = () => { drawn.count += 1; };
  context.drawPaths = () => {};
  context.drawEnvironment = () => {};
  return { ...h, screen, drawn, advance: (ms) => { nowMs += ms; } };
}

test("with the camera at rest the minor roads and paths are not re-stroked each repaint, and a camera move paints them again", () => {
  const { context, state, screen, drawn, advance } = extrasHarness({ reduced: true });
  for (let i = 0; i < 3; i += 1) { context.drawOverviewExtras(screen); advance(16); } // first paint is direct, the repeat is cached
  const settled = drawn.count;
  for (let i = 0; i < 5; i += 1) { context.drawOverviewExtras(screen); advance(16); } // pins fading, a panel opening
  assert.equal(drawn.count, settled, "repaints at rest reuse the extras bitmap");
  state.viewport.x += 5; // a pan
  context.drawOverviewExtras(screen);
  assert.ok(drawn.count > settled, "a camera change paints the extras again");
});

test("the extras fade in from a small first step after the camera zooms in, not from a stale clock", () => {
  const { context, state, screen, advance } = extrasHarness({ reduced: false });
  const scaleFor = (m) => (111320 * Math.cos((51.66 * Math.PI) / 180)) / m;
  state.viewport.scale = scaleFor(15); // town level: extras off
  for (let i = 0; i < 5; i += 1) { context.drawOverviewExtras(screen); advance(1000); } // a long time in town view
  state.viewport.scale = scaleFor(5);
  context.drawOverviewExtras(screen);
  assert.ok(vm.runInContext("_lodExtraMix", context) <= 0.1, "the fade starts from its beginning");
});

test("only what is on the screen of a long dashed way is drawn, with every dash where it was", () => {
  const { context } = loadRenderer();
  const [width, height, margin, dash] = [780, 1688, 20, 36];
  const cut = (line) => JSON.parse(JSON.stringify(context.routeInView(line, width, height, margin, dash)));
  const long = (line) => line.reduce((sum, { x, y }, i) => (i ? sum + Math.hypot(x - line[i - 1].x, y - line[i - 1].y) : 0), 0);
  // The middle of every dash of a line, found by walking along it.
  const dashes = (line) => {
    const out = [];
    let at = 0;
    for (let i = 1; i < line.length; i += 1) {
      const [a, b] = [line[i - 1], line[i]];
      const far = Math.hypot(b.x - a.x, b.y - a.y);
      for (let n = Math.ceil((at - 10) / dash); n * dash + 10 < at + far; n += 1) {
        const t = (n * dash + 10 - at) / far;
        if (t >= 0) out.push([a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t]);
      }
      at += far;
    }
    return out;
  };
  const seen = ([x, y]) => x >= 0 && x <= width && y >= 0 && y <= height;
  // A way seen from close to: from far to the left over the screen, out below it, and back over it from the right.
  const way = [{ x: -60000, y: 300 }, { x: 200, y: 420 }, { x: 390, y: 900 }, { x: 500, y: 40000 }, { x: 9000, y: 1200 }, { x: 100, y: 1500 }, { x: 60, y: -30000 }];
  const pieces = cut(way);
  assert.equal(pieces.length, 2);
  const [all, drawn] = [dashes(way).filter(seen), pieces.flatMap(dashes).filter(seen)];
  assert.ok(all.length > 60);
  assert.equal(drawn.length, all.length);
  all.forEach(([x, y], i) => assert.ok(Math.hypot(x - drawn[i][0], y - drawn[i][1]) < 0.01, `dash ${i}`));
  assert.ok(pieces.reduce((sum, piece) => sum + long(piece), 0) < 7000, "nothing of what is far off the screen");
  // All of it in view stays as it is, and with none of it in view there is nothing.
  const whole = [{ x: 10, y: 10 }, { x: 300, y: 500 }, { x: 700, y: 600 }];
  assert.deepEqual(cut(whole).map((piece) => piece.map(({ x, y }) => [x, y].map((v) => Math.round(v * 1e6) / 1e6))), [[[10, 10], [300, 500], [700, 600]]]);
  assert.deepEqual(cut([{ x: -900, y: -900 }, { x: -100, y: 3000 }]), []);
});
