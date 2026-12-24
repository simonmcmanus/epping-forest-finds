"use strict";
// The 3D Places map's controller (js/places-map.js), run against a fake app and a fake engine: when the 3D map is used,
// and what the reader is shown as they move between screens. The browser journeys are test/e2e/137-places-map-3d.spec.js.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const SOURCE = fs.readFileSync(path.join(__dirname, "..", "js", "places-map.js"), "utf8");
const TOWNS = [{ slug: "loughton" }, { slug: "epping" }];
const tick = () => new Promise((resolve) => setImmediate(resolve));

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

function harness({ renderer = "Apple GPU", webgl2 = true, saveData = false, forced = false, setting = true, calm = false, slugs = ["loughton", "epping"], fails = false } = {}) {
  const calls = [];
  const moves = [];
  const timers = new Map();
  let timerId = 0;
  const map = {
    covering: false,
    slugs,
    monuments: (slug) => (slug === "loughton" ? [{ id: "hall", link: "/find/hall/" }] : []),
    hit: () => null,
    hover: () => {},
  };
  for (const name of ["resize", "pause", "resume", "destroy", "companion", "mapDrawn"]) map[name] = (...args) => { calls.push([name, ...args]); };
  for (const name of ["open", "enter", "leave"]) {
    map[name] = (arg) => {
      calls.push([name, arg]);
      const move = deferred();
      moves.push(move);
      return move.promise;
    };
  }
  const rect = { left: 0, top: 0, width: 400, height: 800 };
  const stage = { dataset: {}, getBoundingClientRect: () => rect, replaceChildren: () => {} };
  let host = null;
  const context = {
    console,
    URL,
    setTimeout: (run, ms) => { timers.set(++timerId, { run, ms }); return timerId; },
    clearTimeout: (id) => timers.delete(id),
    requestAnimationFrame: (run) => setImmediate(run),
    requestDraw: () => calls.push(["requestDraw"]),
    draw: () => calls.push(["paint"]),
    settleMapDetail: () => {},
    navigator: { connection: { saveData } },
    state: { dataLoaded: true, townChoosing: false, townSlug: null, walksPage: false, viewportAnimationFrame: null, selected: null, viewport: { scale: 200, tx: 20, ty: 40 }, cows: [], userLocation: null },
    els: {
      canvas: { style: {}, addEventListener: () => {} },
      inspector: { getBoundingClientRect: () => ({ left: 0, top: 400, width: 400, height: 400 }), classList: { contains: () => false } },
      mapStage: stage,
    },
    document: {
      currentScript: null,
      getElementById: () => stage,
      createElement: (tag) => (tag === "canvas"
        ? { getContext: () => (webgl2 ? { RENDERER: 1, getExtension: (name) => (name === "WEBGL_debug_renderer_info" ? { UNMASKED_RENDERER_WEBGL: 2 } : null), getParameter: () => renderer } : null) }
        : {}),
      head: { appendChild: () => { throw new Error("the fake engine is already on the page"); } },
    },
    loadedTowns: () => TOWNS,
    isOverviewScreenActive: () => !context.state.selected && !context.searching,
    walkScreen: () => null,
    map3dPreferenceOn: () => context.setting,
    prefersReducedMotion: () => calm,
    tiltActive: () => false,
    navigationMapRotationDegrees: () => 0,
    bestVisibleCanvasRect: () => ({ x: 0, y: 0, width: 800, height: 800 }),
    pixelRatio: () => 2,
    mapEmojiScale: () => 1,
    aheadPinScale: () => 1,
    clusterFaceScale: () => 1,
    markerPaintedRects: (x, y) => [{ left: x - 20, right: x + 20, top: y - 60, bottom: y - 10 }, { left: x - 5, right: x + 5, top: y - 10, bottom: y }],
    hasRealLocation: () => false,
    appHaptic: (name) => calls.push(["haptic", name]),
    chooseTown: (slug) => { calls.push(["chooseTown", slug]); context.goTo(`/places/${slug}/`); },
    dismissTownPicker: () => { calls.push(["dismissTownPicker"]); context.state.townChoosing = false; },
    navigateInApp: (link) => { calls.push(["navigate", link]); context.goTo(link); },
    placePagePath: (item) => (item.findSlug ? `/find/${item.findSlug}/` : null),
    placeHashKey: (item) => `id:${item.id}`,
    setting,
    searching: false,
  };
  context.window = context;
  context.location = { pathname: "/nearby" };
  context.addEventListener = () => {};
  context.__placesMap3dForce = forced;
  context.PlacesMap3d = {
    create: async (given) => {
      host = given;
      calls.push(["create"]);
      if (fails) throw new Error("a picture did not arrive");
      return map;
    },
  };
  // What the app's own routing would have set for an address.
  context.goTo = (url) => {
    const pathname = url.split("#")[0];
    const town = /^\/places\/([a-z-]+)\/$/.exec(pathname);
    context.location.pathname = pathname;
    context.state.townChoosing = pathname === "/places/";
    context.state.townSlug = town ? town[1] : context.state.townSlug;
    context.state.selected = /^\/(find\/|nearby$)/.test(pathname) && url !== "/nearby" ? { type: "landmark" } : null;
    context.searching = pathname === "/nearby/search";
  };
  vm.createContext(context);
  vm.runInContext(SOURCE, context);
  const run = (code) => vm.runInContext(code, context);
  // A draw: what the renderer does after each frame, then everything it sets going.
  const settle = async () => {
    run("placesMapDrew()");
    for (let i = 0; i < 6; i += 1) await tick();
    for (const [id, timer] of [...timers]) if (timer.ms < 1000) { timers.delete(id); timer.run(); }
    for (let i = 0; i < 6; i += 1) await tick();
  };
  const show = async (url) => { context.goTo(url); await settle(); };
  // Copied out of the vm realm so deep equality compares values.
  const moved = () => JSON.parse(JSON.stringify(calls.filter(([name]) => ["open", "enter", "leave", "companion"].includes(name))));
  const land = async () => { moves.forEach((move) => move.resolve()); await tick(); await tick(); };
  return { context, calls, map, moves, timers, run, settle, show, moved, land, stage, host: () => host };
}

test("the 3D map is used with WebGL2 on real hardware, and stays 2D otherwise", async () => {
  const cases = [
    [{}, true],
    [{ renderer: "Google SwiftShader" }, false],
    [{ renderer: "llvmpipe (LLVM 15)" }, false],
    [{ renderer: "Microsoft Basic Render Driver" }, false],
    [{ renderer: "Google SwiftShader", forced: true }, true],
    [{ webgl2: false }, false],
    [{ saveData: true }, false],
    [{ setting: false }, false],
  ];
  for (const [options, expected] of cases) {
    const app = harness(options);
    await app.show("/places/");
    assert.equal(app.calls.some(([name]) => name === "open"), expected, JSON.stringify(options));
  }
});

test("nothing is loaded on Nearby", async () => {
  const app = harness();
  await app.show("/nearby");
  assert.deepEqual(app.calls.filter(([name]) => name === "create"), []);
});

test("the forest grows out of the 2D map the first time, after painting it, and is simply there afterwards", async () => {
  const app = harness();
  await app.show("/places/");
  const order = app.calls.map(([name]) => name).filter((name) => ["paint", "mapDrawn", "open"].includes(name));
  assert.deepEqual(order, ["paint", "mapDrawn", "open"]);
  assert.deepEqual(app.moved()[0][1], { animate: true });
  assert.equal(app.stage.dataset.mode, "forest");
  await app.land();
  await app.show("/nearby/search");
  assert.equal(app.stage.dataset.mode, "hidden");
  await app.show("/places/");
  assert.deepEqual(app.moved().filter(([name]) => name === "open")[1][1], { animate: false });
});

test("with reduced motion the forest has no opening", async () => {
  const app = harness({ calm: true });
  await app.show("/places/");
  assert.deepEqual(app.moved()[0][1], { animate: false });
});

test("the 2D map is not painted while the forest hides it, and its camera lands at once", async () => {
  const app = harness();
  await app.show("/places/");
  app.map.covering = true;
  assert.equal(app.run("placesMapCovering()"), true);
  assert.equal(app.run("placesMapSnap()"), true);
  app.map.covering = false;
  assert.equal(app.run("placesMapCovering()"), false);
});

test("a tap on a town opens its page with one haptic tick and the move in, then the companion stays", async () => {
  const app = harness();
  await app.show("/places/");
  await app.land();
  app.host().onTown("loughton", { x: 100, y: 200 });
  await app.settle();
  assert.deepEqual(app.calls.filter(([name]) => name === "haptic"), [["haptic", "select"]]);
  assert.deepEqual(app.moved().at(-1), ["enter", { kind: "town", slug: "loughton", x: 100, y: 200 }]);
  assert.equal(app.stage.dataset.mode, "town");
  assert.equal(app.run("placesMapSnap()"), false);
});

test("a town chosen in the list moves in with no place clicked, even after a click that went nowhere", async () => {
  const app = harness();
  await app.show("/places/");
  await app.land();
  app.context.chooseTown("epping");
  await app.settle();
  assert.deepEqual(app.moved().at(-1), ["enter", { kind: "town", slug: "epping" }]);
});

test("the engine is told where the pins and clusters were last painted, in CSS pixels", async () => {
  const app = harness();
  await app.show("/places/loughton/");
  assert.deepEqual([...app.host().pins()], []);
  app.context.markers = [{ items: [{}], screenPt: { x: 100, y: 200 }, worldPt: {} }, { items: [{}, {}], screenPt: { x: 300, y: 400 }, worldPt: {} }];
  app.run("placesMapPins(markers)");
  assert.deepEqual(JSON.parse(JSON.stringify(app.host().pins())), [{ x: 40, y: 70, w: 20, h: 30 }, { x: 140, y: 170, w: 20, h: 30 }]);
});

test("from a town back to the forest plays the move backwards, keeping the town picture until it lands", async () => {
  const app = harness();
  await app.show("/places/loughton/");
  assert.deepEqual(app.moved(), [["companion", "loughton"]]);
  app.run("placesMapLeave()");
  app.context.goTo("/places/");
  assert.equal(app.run("placesMapCovering()"), true);
  await app.settle();
  assert.deepEqual(app.moved().map(([name]) => name), ["companion", "leave"]);
  await app.land();
  assert.equal(app.run("placesMapCovering()"), false);
});

test("a town with no move back still ends on the forest", async () => {
  const app = harness();
  await app.show("/places/loughton/");
  app.run("placesMapLeave()");
  app.context.goTo("/places/");
  app.moves.at(-1).resolve(false);
  await tick();
  await tick();
  assert.deepEqual(app.moved().at(-1), ["open", { animate: false }]);
});

test("any other way out of a town page hides the 3D map", async () => {
  for (const url of ["/places/loughton/walks/", "/places/loughton/pubs/", "/nearby", "/nearby/search", "/find/hall/"]) {
    const app = harness();
    await app.show("/places/loughton/");
    await app.show(url);
    assert.equal(app.stage.dataset.mode, "hidden", url);
    assert.deepEqual(app.moved().at(-1), ["companion", null], url);
    assert.equal(app.calls.some(([name]) => name === "leave"), false, url);
  }
});

test("Back and Forward in quick succession end on the screen the app is on", async () => {
  const app = harness();
  await app.show("/places/loughton/");
  app.run("placesMapLeave()");
  app.context.goTo("/places/");
  await app.show("/places/loughton/");
  await app.show("/places/");
  await app.show("/nearby");
  await app.land();
  assert.equal(app.stage.dataset.mode, "hidden");
});

test("a building opens its own page through the app, and the 3D map goes once it has landed", async () => {
  const app = harness();
  await app.show("/places/");
  await app.land();
  app.host().onPlace("/find/hall/", "hall");
  await app.settle();
  assert.deepEqual(app.calls.filter(([name]) => name === "navigate"), [["navigate", "/find/hall/"]]);
  assert.equal(app.calls.some(([name]) => name === "dismissTownPicker"), true);
  assert.deepEqual(app.moved().at(-1), ["enter", { kind: "place", id: "hall" }]);
  assert.equal(app.stage.dataset.mode, "entering");
  await app.land();
  assert.equal(app.stage.dataset.mode, "hidden");
});

test("a cow opens that cow, and a building with no page opens its town", async () => {
  const cow = harness();
  await cow.show("/places/");
  cow.host().onCow(42);
  await cow.settle();
  assert.deepEqual(cow.calls.filter(([name]) => name === "navigate"), [["navigate", "/nearby#cow=42"]]);
  const church = harness();
  await church.show("/places/");
  church.host().onPlace("/places/epping/", "church");
  await church.settle();
  assert.deepEqual(church.calls.filter(([name]) => name === "chooseTown"), [["chooseTown", "epping"]]);
});

test("on a town page a tap on a monument opens it, and its 2D pin is not drawn", async () => {
  const app = harness();
  await app.show("/places/loughton/");
  app.map.hit = (x, y) => (x === 50 && y === 60 ? { kind: "place", link: "/find/hall/", id: "hall" } : null);
  assert.equal(app.run("placesMapTap({ x: 10, y: 10 })"), false);
  const markers = [{ items: [{ findSlug: "hall" }] }, { items: [{ findSlug: "other" }] }, { items: [{ findSlug: "hall" }, { findSlug: "other" }] }];
  app.context.markers = markers;
  assert.equal(app.run("placesMapPins(markers).length"), 2);
  assert.equal(app.run("placesMapTap({ x: 100, y: 120 })"), true);
  await app.settle();
  assert.deepEqual(app.calls.filter(([name]) => name === "navigate"), [["navigate", "/find/hall/"]]);
  assert.equal(app.run("placesMapPins(markers).length"), 3);
});

test("a town the 3D map has no land for, or pictures that do not arrive, leave the 2D map", async () => {
  for (const options of [{ slugs: ["loughton"] }, { fails: true }]) {
    const app = harness(options);
    await app.show("/places/");
    await app.show("/places/loughton/");
    assert.deepEqual(app.moved(), [], JSON.stringify(options));
    assert.equal(app.run("placesMapCovering()"), false);
  }
});

test("a lost context, or turning 3D view off, removes the 3D map", async () => {
  const lost = harness();
  await lost.show("/places/");
  lost.host().onError(new Error("context lost"));
  await lost.settle();
  assert.equal(lost.calls.filter(([name]) => name === "destroy").length, 1);
  assert.equal(lost.stage.dataset.mode, "hidden");
  const off = harness();
  await off.show("/places/");
  off.context.setting = false;
  await off.settle();
  assert.equal(off.calls.filter(([name]) => name === "destroy").length, 1);
  assert.equal(off.stage.dataset.mode, "hidden");
});

test("the GPU memory is given back after a while away, and the 3D map is made again on return", async () => {
  const app = harness();
  await app.show("/places/");
  await app.show("/nearby");
  const release = [...app.timers.values()].find((timer) => timer.ms === 60000);
  assert.ok(release, "a release is waiting");
  release.run();
  assert.equal(app.calls.filter(([name]) => name === "destroy").length, 1);
  await app.show("/places/");
  assert.equal(app.calls.filter(([name]) => name === "create").length, 2);
});

test("the engine is told where the panel is, and the live camera, in CSS pixels", async () => {
  const app = harness();
  await app.show("/places/");
  assert.deepEqual({ ...app.host().viewport() }, { scale: 100, tx: 10, ty: 20 });
  assert.deepEqual({ ...app.host().insets() }, { left: 0, top: 0, right: 0, bottom: 400 });
  assert.equal(app.host().you(), null);
});
