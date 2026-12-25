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

function harness({ renderer = "Apple GPU", webgl2 = true, saveData = false, forced = false, setting = true, calm = false, slugs = ["loughton", "epping"], fails = false, forest = "ready", missing = false } = {}) {
  const calls = [];
  const moves = [];
  const timers = new Map();
  const listeners = [];
  let timerId = 0;
  let arrive = null;
  // What the engine has made so far: a town's own page takes less than the whole forest.
  const made = new Set();
  const map = {
    covering: false,
    has: (slug) => made.has(null) || made.has(slug),
    prepare: async (slug) => {
      calls.push(["prepare", slug]);
      if (missing || (!slug && forest === "missing")) throw new Error("a picture did not arrive");
      if (!slug && forest === "later") {
        await new Promise((resolve, reject) => { arrive = (error) => (error ? reject(error) : resolve()); });
      }
      made.add(slug);
      return true;
    },
    hide: (options) => {
      calls.push(["hide", JSON.parse(JSON.stringify(options || {}))]);
      const move = deferred();
      moves.push(move);
      return move.promise;
    },
    slugs,
    monuments: (slug) => (slug === "loughton" ? [{ id: "hall", link: "/find/hall/" }] : []),
    hit: () => null,
    hover: () => {},
    fresh: () => { calls.push(["fresh"]); },
  };
  for (const name of ["resize", "destroy", "companion", "mapDrawn"]) map[name] = (...args) => { calls.push([name, ...args]); };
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
    performance,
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
      inspector: { getBoundingClientRect: () => ({ left: 0, top: 800 - context.panel, width: 400, height: context.panel }), classList: { contains: (name) => name === "minimized" && context.panel < 100 } },
      mapStage: stage,
    },
    document: {
      currentScript: null,
      visibilityState: "visible",
      addEventListener: (type, run) => listeners.push([type, run]),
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
    // As the app's own: what the panel covers is held until it is dropped.
    bestVisibleCanvasRect: () => ({ x: 0, y: 0, width: 800, height: 2 * (800 - (context.held = context.held ?? context.panel)) }),
    dropFrameOverlapRect: () => { context.held = undefined; },
    panel: 400,
    pixelRatio: () => 2,
    mapEmojiScale: () => 1,
    aheadPinScale: () => 1,
    clusterFaceScale: () => 1,
    markerPaintedRects: (x, y) => [{ left: x - 20, right: x + 20, top: y - 60, bottom: y - 10 }, { left: x - 5, right: x + 5, top: y - 10, bottom: y }],
    hasRealLocation: () => false,
    appHaptic: (name) => calls.push(["haptic", name]),
    chooseTown: (slug) => { calls.push(["chooseTown", slug]); context.goTo(`/places/${slug}/`); },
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
  vm.runInContext("wirePlacesMap3d()", context);
  const run = (code) => vm.runInContext(code, context);
  // A draw: what the renderer does after each frame, then everything it sets going.
  const settle = async () => {
    run("placesMapDrew()");
    for (let i = 0; i < 6; i += 1) await tick();
    for (const [id, timer] of [...timers]) if (timer.ms < 1000) { timers.delete(id); timer.run(); }
    for (let i = 0; i < 6; i += 1) await tick();
  };
  const show = async (url) => { context.goTo(url); await settle(); };
  // Into a town from the forest, which is there to go back to.
  const enter = async (slug) => { await show("/places/"); await land(); context.chooseTown(slug); await settle(); };
  // Everything that was waiting for time to pass, however long.
  const wait = async () => { for (const [id, timer] of [...timers]) { timers.delete(id); timer.run(); } await tick(); await tick(); };
  const comeBack = async () => { listeners.filter(([type]) => type === "visibilitychange").forEach(([, run]) => run()); await settle(); };
  // Copied out of the vm realm so deep equality compares values.
  const moved = () => JSON.parse(JSON.stringify(calls.filter(([name]) => ["open", "enter", "leave", "companion", "hide"].includes(name))));
  const land = async () => { moves.forEach((move) => move.resolve()); await tick(); await tick(); };
  return { context, calls, map, moves, timers, run, settle, show, enter, wait, comeBack, moved, land, stage, host: () => host, arrive: (error) => arrive(error) };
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
  assert.equal(app.stage.dataset.mode, "leaving");
  await app.land();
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

test("leaving the forest for any other screen paints the 2D map before the forest fades, and its camera makes its own move", async () => {
  for (const url of ["/nearby", "/nearby/search", "/places/loughton/walks/", "/find/hall/"]) {
    const app = harness();
    await app.show("/places/");
    await app.land();
    app.map.covering = true;
    app.calls.length = 0;
    app.context.goTo(url);
    if (url.endsWith("/walks/")) app.context.state.walksPage = true;
    // What moveCamera asks as the app sets off, before anything is drawn.
    if (!url.startsWith("/places/")) assert.equal(app.run("placesMapSnap()"), false, url);
    await app.settle();
    const order = app.calls.map(([name]) => name).filter((name) => ["paint", "mapDrawn", "hide"].includes(name));
    assert.deepEqual(order, ["paint", "mapDrawn", "hide"], url);
    assert.equal(app.run("placesMapCovering()"), false, url);
    assert.equal(app.stage.dataset.mode, "leaving", url);
    await app.land();
    assert.equal(app.stage.dataset.mode, "hidden", url);
  }
});

test("a town page opened directly never has the forest made behind it, however long it is up", async () => {
  const app = harness();
  await app.show("/places/loughton/");
  assert.equal(app.stage.dataset.mode, "town");
  await app.wait();
  await app.settle();
  assert.deepEqual(app.calls.filter(([name]) => name === "prepare"), [["prepare", "loughton"]]);
  assert.equal(app.stage.dataset.mode, "town");
});

test("from a town page opened directly, Places is the 2D towns map until the forest is there, which then comes with no opening", async () => {
  const app = harness({ forest: "later" });
  await app.show("/places/loughton/");
  app.run("placesMapLeave()");
  await app.show("/places/");
  await app.land();
  assert.equal(app.stage.dataset.mode, "hidden");
  assert.equal(app.run("placesMapCovering()"), false);
  assert.deepEqual(app.calls.filter(([name]) => name === "prepare").at(-1), ["prepare", null]);
  app.arrive();
  await app.settle();
  assert.equal(app.stage.dataset.mode, "forest");
  assert.deepEqual(app.moved(), [["companion", "loughton"], ["hide", {}], ["open", { animate: false }]]);
});

test("a forest that cannot be made for a reader who has gone on to another screen takes nothing from it", async () => {
  for (const url of ["/places/loughton/", "/nearby"]) {
    const app = harness({ forest: "later" });
    await app.show("/places/");
    await app.show(url);
    app.arrive(new Error("a picture did not arrive"));
    await app.settle();
    await app.show("/places/loughton/");
    assert.equal(app.stage.dataset.mode, "town", url);
    assert.equal(app.calls.some(([name]) => name === "destroy"), false, url);
  }
});

test("a forest that takes longer to make than the 3D map is kept for is still shown", async () => {
  const app = harness({ forest: "later" });
  await app.show("/places/loughton/");
  await app.show("/nearby");
  await app.show("/places/");
  await app.wait();
  assert.equal(app.calls.some(([name]) => name === "destroy"), false);
  app.arrive();
  await app.settle();
  assert.equal(app.stage.dataset.mode, "forest");
});

test("a town page has the engine look at the cows again each time the app draws", async () => {
  const app = harness();
  await app.show("/places/loughton/");
  app.calls.length = 0;
  await app.settle();
  assert.deepEqual(app.calls.filter(([name]) => name === "fresh"), [["fresh"]]);
});

test("the forest is framed again round a panel made small, though the 2D map under it is not painted", async () => {
  const app = harness();
  await app.show("/places/");
  app.map.covering = true;
  assert.equal(app.host().insets().bottom, 400);
  app.context.panel = 60;
  app.run("placesMap3d.measuredAt = -Infinity");
  await app.settle();
  assert.equal(app.host().insets().bottom, 60);
  assert.equal(app.calls.some(([name]) => name === "resize"), true);
});

test("a tap on a town opens its page with one haptic tick and the move in, then the companion stays", async () => {
  const app = harness();
  await app.show("/places/");
  await app.land();
  app.host().onTown("loughton", { x: 100, y: 200 });
  await app.settle();
  assert.deepEqual(app.calls.filter(([name]) => name === "haptic"), [["haptic", "select"]]);
  assert.deepEqual(app.moved().at(-1), ["enter", { slug: "loughton", x: 100, y: 200 }]);
  assert.equal(app.stage.dataset.mode, "town");
  assert.equal(app.run("placesMapSnap()"), false);
});

test("on the way into a town the 2D map is painted again only if its camera has moved since", async () => {
  const app = harness();
  await app.show("/places/");
  await app.land();
  app.host().onTown("loughton", { x: 100, y: 200 });
  await app.settle();
  app.map.covering = true;
  assert.equal(app.run("placesMapCovering()"), true);
  app.context.state.viewport.ty += 50;
  assert.equal(app.run("placesMapCovering()"), false);
});

test("the engine makes nothing while a finger is down, the camera is moving or a screen is sliding", async () => {
  const app = harness();
  await app.show("/places/");
  const { busy } = app.host();
  assert.equal(busy(), false);
  app.context.state.viewportAnimationFrame = 7;
  assert.equal(busy(), true);
  app.context.state.viewportAnimationFrame = null;
  app.context.screenSlideRunning = () => true;
  assert.equal(busy(), true);
  app.context.screenSlideRunning = () => false;
  app.run("placesMap3d.fingers.add(1)");
  assert.equal(busy(), true);
});

test("a town chosen in the list moves in with no place clicked", async () => {
  const app = harness();
  await app.show("/places/");
  await app.land();
  app.context.chooseTown("epping");
  await app.settle();
  assert.deepEqual(app.moved().at(-1), ["enter", { slug: "epping" }]);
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
  await app.enter("loughton");
  app.run("placesMapLeave()");
  app.context.goTo("/places/");
  assert.equal(app.run("placesMapCovering()"), true);
  await app.settle();
  assert.deepEqual(app.moved().map(([name]) => name), ["open", "enter", "leave"]);
  await app.land();
  assert.equal(app.run("placesMapCovering()"), false);
});

test("a town with no move back still ends on the forest", async () => {
  const app = harness();
  await app.enter("loughton");
  app.run("placesMapLeave()");
  app.context.goTo("/places/");
  app.moves.at(-1).resolve(false);
  await tick();
  await tick();
  assert.deepEqual(app.moved().at(-1), ["open", { animate: false }]);
});

test("any other way out of a town page fades the 3D map off", async () => {
  for (const url of ["/places/loughton/walks/", "/places/loughton/pubs/", "/nearby", "/nearby/search", "/find/hall/"]) {
    const app = harness();
    await app.show("/places/loughton/");
    await app.show(url);
    assert.equal(app.stage.dataset.mode, "leaving", url);
    assert.deepEqual(app.moved().at(-1), ["hide", {}], url);
    assert.equal(app.calls.some(([name]) => name === "leave"), false, url);
    await app.land();
    assert.equal(app.stage.dataset.mode, "hidden", url);
  }
});

test("Back and Forward in quick succession end on the screen the app is on", async () => {
  const app = harness();
  await app.enter("loughton");
  app.run("placesMapLeave()");
  app.context.goTo("/places/");
  await app.show("/places/loughton/");
  await app.show("/places/");
  await app.show("/nearby");
  await app.land();
  assert.equal(app.stage.dataset.mode, "hidden");
});

test("a town page left and come back to before the fade is over stays up", async () => {
  const app = harness();
  await app.show("/places/loughton/");
  await app.show("/nearby/search");
  await app.show("/places/loughton/");
  await app.land();
  assert.equal(app.stage.dataset.mode, "town");
  assert.deepEqual(app.moved().map(([name]) => name), ["companion", "hide", "companion"]);
});

test("on a town page a tap on a monument opens it, its 2D pin is not drawn, and the engine is told which one was tapped", async () => {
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
  assert.deepEqual(app.moved().at(-1), ["hide", { link: "/find/hall/" }]);
  assert.equal(app.run("placesMapPins(markers).length"), 3);
});

test("a town the 3D map has no land for, or pictures that do not arrive, leave the 2D map", async () => {
  for (const options of [{ slugs: ["loughton"] }, { fails: true }, { missing: true }]) {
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

test("a graphics context lost in the background is asked for once more when the page is back, and not again", async () => {
  const app = harness();
  const lose = async () => { app.host().onError(Object.assign(new Error("context lost"), { lost: true })); await app.settle(); };
  const created = () => app.calls.filter(([name]) => name === "create").length;
  await app.show("/places/");
  await lose();
  assert.equal(app.stage.dataset.mode, "hidden");
  assert.equal(created(), 1);
  await app.comeBack();
  assert.equal(app.stage.dataset.mode, "forest");
  await lose();
  await app.comeBack();
  assert.equal(app.stage.dataset.mode, "hidden");
  assert.equal(created(), 2);
  // Some phones only say so once the page is back.
  const late = harness();
  await late.show("/places/");
  await late.comeBack();
  late.host().onError(Object.assign(new Error("context lost"), { lost: true }));
  await late.settle();
  assert.equal(late.stage.dataset.mode, "forest");
  // Any other failure would only fail again.
  const broken = harness();
  await broken.show("/places/");
  broken.host().onError(new Error("a mistake in the drawing"));
  await broken.comeBack();
  assert.equal(broken.stage.dataset.mode, "hidden");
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
