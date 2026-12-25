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

function harness({ renderer = "Apple GPU", webgl2 = true, saveData = false, forced = false, setting = true, calm = false, slugs = ["loughton", "epping"], fails = false, forest = "ready", town = "ready", missing = false } = {}) {
  const calls = [];
  const moves = [];
  const timers = new Map();
  const listeners = [];
  let timerId = 0;
  let arrive = null;
  // What the engine has made so far: a town by itself takes less than the whole forest, and its small buildings less again.
  const made = new Set();
  const map = {
    covering: false,
    // The 2D map shows this land.
    over: true,
    has: (screen) => made.has("forest") || made.has(screen) || made.has(screen.replace("near:", "town:")),
    prepare: async (screen) => {
      calls.push(["prepare", screen]);
      if (missing) throw new Error("a picture did not arrive");
      if (screen === "forest" ? forest === "later" : town === "later") {
        await new Promise((resolve, reject) => { arrive = (error) => (error ? reject(error) : resolve()); });
      }
      made.add(screen);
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
  for (const name of ["open", "enter", "leave", "drop"]) {
    map[name] = (arg) => {
      calls.push([name, arg]);
      const move = deferred();
      moves.push(move);
      return move.promise;
    };
  }
  const rect = { left: 0, top: 0, width: 400, height: 800 };
  const stage = { dataset: {}, getBoundingClientRect: () => rect, replaceChildren: () => {} };
  const scroller = { scrollTop: 0, addEventListener: (type, run) => listeners.push([type, run]) };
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
    state: { dataLoaded: true, townChoosing: false, townSlug: null, walksPage: false, viewportAnimationFrame: null, selected: null, viewport: { scale: 200, tx: 20, ty: 40 }, overviewFilters: ["trees", "pubs"], cows: [], userLocation: null },
    els: {
      canvas: { style: {}, addEventListener: (type, run) => listeners.push([type, run]) },
      inspector: { getBoundingClientRect: () => ({ left: 0, top: 800 - context.panel, width: 400, height: context.panel }), classList: { contains: (name) => name === "minimized" && context.panel < 100, add: () => {}, remove: () => {} }, querySelector: () => scroller },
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
    secondaryScreenActive: () => context.searching,
    everythingFilterKeys: () => ["trees", "pubs"],
    isBottomSheetLayout: () => false,
    aheadSafeTopPx: () => 0,
    map3dPreferenceOn: () => context.setting,
    prefersReducedMotion: () => calm,
    tiltActive: () => false,
    navigationMapRotationDegrees: () => 0,
    // As the app's own: what the panel covers is held until it is dropped.
    bestVisibleCanvasRect: () => ({ x: 0, y: 0, width: 800, height: 2 * (800 - (context.held = context.held ?? context.panel)) }),
    dropFrameOverlapRect: () => { context.held = undefined; },
    christmasRobinPerch: () => null,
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
    townTabPathFor: (slug, tab) => `/places/${slug}/${tab}/`,
    openTownChip: (href, chip) => { calls.push(["chip", href, chip]); context.goTo(href); context.state.overviewFilters = [chip]; },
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
    const town = /^\/places\/([a-z-]+)\/(nearby\/)?$/.exec(pathname);
    context.location.pathname = pathname;
    context.location.href = `https://app.test${url}`;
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
  const uses = (what) => listeners.filter(([type]) => type === what).forEach(([, run]) => run({}));
  const comeBack = async () => { listeners.filter(([type]) => type === "visibilitychange").forEach(([, run]) => run()); await settle(); };
  // Copied out of the vm realm so deep equality compares values.
  const moved = () => JSON.parse(JSON.stringify(calls.filter(([name]) => ["open", "enter", "leave", "drop", "companion", "hide"].includes(name))));
  const land = async () => { moves.forEach((move) => move.resolve()); await tick(); await tick(); };
  return { context, calls, map, moves, timers, run, settle, show, enter, wait, comeBack, moved, land, stage, host: () => host, scroller, uses, arrive: (error) => arrive(error) };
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

test("the first time the forest has its opening, over the 2D map as it was last painted, and is simply there afterwards", async () => {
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
  // Any later time it comes up out of the 2D map.
  await app.show("/places/");
  assert.deepEqual(app.moved().at(-1)[0], "leave");
});

test("from any view of the 2D map the forest comes up out of the picture that is there before the camera leaves it", async () => {
  const app = harness();
  await app.show("/places/");
  await app.show("/nearby");
  await app.land();
  // openTownPicker, before it frames the forest and before the address changes.
  app.run("placesMapLeave()");
  assert.deepEqual(app.moved().at(-1)[0], "leave");
  assert.equal(app.stage.dataset.mode, "forest");
  app.context.goTo("/places/");
  assert.equal(app.run("placesMapSnap()"), true);
  assert.equal(app.run("placesMapCovering()"), true);
  await app.settle();
  assert.equal(app.moved().filter(([name]) => name === "leave").length, 1);
});

for (const [why, change] of [
  ["the 2D map is somewhere else", (app) => { app.map.over = false; }],
  ["it is turned or tilted", (app) => { app.context.navigationMapRotationDegrees = () => 30; }],
  ["the reader wants no movement", (app) => { app.context.prefersReducedMotion = () => true; }],
]) {
  test(`the forest fades in over the 2D towns map when ${why}`, async () => {
    const app = harness();
    await app.show("/places/");
    await app.show("/nearby");
    await app.land();
    change(app);
    app.run("placesMapLeave()");
    assert.equal(app.moved().some(([name]) => name === "leave"), false);
    await app.show("/places/");
    assert.deepEqual(app.moved().at(-1), ["open", { animate: false }]);
  });
}

test("the opening begins as soon as its first part is there, and the rest of the forest is made while it runs", async () => {
  const app = harness({ forest: "later" });
  await app.show("/places/");
  const asked = app.calls.filter(([name]) => name === "prepare" || name === "open");
  assert.equal(JSON.stringify(asked), JSON.stringify([["prepare", "opening"], ["open", { animate: true }], ["prepare", "forest"]]));
  // The app draws again, for the cows or a panel that moves: the opening carries on.
  await app.settle();
  assert.equal(app.stage.dataset.mode, "forest");
  app.arrive();
  await app.settle();
  await app.land();
  assert.deepEqual(app.moved().map(([name]) => name), ["open"]);
  assert.equal(app.stage.dataset.mode, "forest");
});

test("an opening whose forest cannot be finished gives way to the 2D map", async () => {
  const app = harness({ forest: "later" });
  await app.show("/places/");
  app.arrive(new Error("a picture did not arrive"));
  await app.settle();
  assert.equal(app.stage.dataset.mode, "hidden");
  assert.equal(app.calls.some(([name]) => name === "destroy"), true);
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

test("leaving the forest for a screen that is not a view of the map paints the 2D map before the forest fades, and its camera makes its own move", async () => {
  for (const url of ["/nearby", "/nearby/search"]) {
    const app = harness();
    await app.show("/places/");
    await app.land();
    app.map.covering = true;
    app.calls.length = 0;
    app.context.goTo(url);
    // What moveCamera asks as the app sets off, before anything is drawn.
    assert.equal(app.run("placesMapSnap()"), false, url);
    await app.settle();
    const order = app.calls.map(([name]) => name).filter((name) => ["paint", "mapDrawn", "hide"].includes(name));
    assert.deepEqual(order, ["paint", "mapDrawn", "hide"], url);
    assert.equal(app.run("placesMapCovering()"), false, url);
    assert.equal(app.stage.dataset.mode, "leaving", url);
    await app.land();
    assert.equal(app.stage.dataset.mode, "hidden", url);
  }
});

test("from a raised town a view of the map falls into it: the 2D camera lands at once, and nothing is left over it at the end", async () => {
  for (const url of ["/find/hall/", "/places/loughton/pubs/", "/places/loughton/walks/"]) {
    const app = harness();
    await app.show("/places/loughton/");
    await app.land();
    app.calls.length = 0;
    app.context.goTo(url);
    assert.equal(app.run("placesMapSnap()"), true, url);
    await app.settle();
    const order = app.calls.map(([name]) => name).filter((name) => ["paint", "drop", "hide"].includes(name));
    assert.deepEqual(order, ["paint", "drop"], url);
    assert.equal(app.stage.dataset.mode, "falling", url);
    await app.land();
    assert.equal(app.stage.dataset.mode, "hidden", url);
  }
});

test("a building tapped on the forest itself falls into its own place, and Back is to the forest as it was seen then", async () => {
  for (const between of [null, "/nearby"]) {
    const app = harness();
    await app.show("/places/");
    await app.land();
    app.calls.length = 0;
    app.host().onOpen({ kind: "place", link: "/find/hall/", slug: "loughton" });
    assert.equal(app.run("placesMapSnap()"), true);
    await app.settle();
    assert.deepEqual(app.moved(), [["drop", { slug: "loughton", link: "/find/hall/" }]]);
    await app.land();
    assert.equal(app.stage.dataset.mode, "hidden");
    // Straight back, or by way of somewhere else: then it is all of the forest again.
    if (between) await app.show(between);
    await app.show("/places/");
    assert.deepEqual(app.moved().at(-1), ["leave", { again: !between }]);
  }
});

test("a place opened from the forest some other way has no building to go in on: the 3D map fades off it", async () => {
  const app = harness();
  await app.show("/places/");
  await app.land();
  app.calls.length = 0;
  app.context.goTo("/find/hall/");
  assert.equal(app.run("placesMapSnap()"), false);
  await app.settle();
  assert.deepEqual(app.moved(), [["hide", {}]]);
});

test("a 2D map that is tilted or turned cannot be fallen into: the 3D map fades off over it", async () => {
  for (const tilt of ["tiltActive", "navigationMapRotationDegrees"]) {
    const app = harness();
    await app.show("/places/loughton/");
    await app.land();
    app.context[tilt] = () => 30;
    await app.show("/find/hall/");
    assert.deepEqual(app.moved().at(-1), ["hide", {}], tilt);
    assert.equal(app.stage.dataset.mode, "leaving", tilt);
  }
});

test("a town page opened directly comes up in 3D by itself, and the forest is never made behind it however long it is up", async () => {
  const app = harness();
  await app.show("/places/loughton/");
  assert.equal(app.stage.dataset.mode, "town");
  assert.deepEqual(app.moved(), [["enter", { slug: "loughton" }]]);
  await app.wait();
  await app.settle();
  assert.deepEqual(app.calls.filter(([name]) => name === "prepare"), [["prepare", "town:loughton"]]);
  assert.equal(app.stage.dataset.mode, "town");
});

test("a town page whose map or panel has been used before its 3D is ready stays on the 2D map until the town is next opened", async () => {
  for (const use of [(app) => { app.uses("pointerdown"); app.uses("pointerup"); }, (app) => app.uses("wheel"), (app) => { app.scroller.scrollTop = 40; app.uses("scroll"); }]) {
    const app = harness({ town: "later" });
    await app.show("/places/loughton/");
    use(app);
    app.arrive();
    await app.settle();
    assert.deepEqual(app.moved(), []);
    await app.show("/find/hall/");
    await app.show("/places/loughton/");
    assert.deepEqual(app.moved(), [["enter", { slug: "loughton" }]]);
  }
  // A page that only came back to its top has not been scrolled.
  const app = harness({ town: "later" });
  await app.show("/places/loughton/");
  app.uses("scroll");
  app.arrive();
  await app.settle();
  assert.deepEqual(app.moved(), [["enter", { slug: "loughton" }]]);
});

test("a town does not come up out of a 2D map that is still moving", async () => {
  const app = harness();
  app.context.state.viewportAnimationFrame = 7;
  await app.show("/places/loughton/");
  assert.deepEqual(app.moved(), []);
  app.context.state.viewportAnimationFrame = null;
  await app.settle();
  assert.deepEqual(app.moved(), [["enter", { slug: "loughton" }]]);
});

test("from a town page opened directly, Places is the 2D towns map until the forest is there, which then comes up out of it with no opening", async () => {
  const app = harness({ forest: "later" });
  await app.show("/places/loughton/");
  app.run("placesMapLeave()");
  await app.show("/places/");
  await app.land();
  assert.equal(app.stage.dataset.mode, "hidden");
  assert.equal(app.run("placesMapCovering()"), false);
  assert.deepEqual(app.calls.filter(([name]) => name === "prepare").at(-1), ["prepare", "forest"]);
  app.arrive();
  await app.settle();
  assert.equal(app.stage.dataset.mode, "forest");
  assert.deepEqual(app.moved(), [["enter", { slug: "loughton" }], ["hide", {}], ["leave", { again: false }]]);
});

test("a town's Nearby tab keeps its small buildings with everything showing, and has nothing over it with a filter on", async () => {
  const app = harness();
  await app.show("/places/loughton/");
  await app.show("/places/loughton/nearby/");
  assert.equal(app.stage.dataset.mode, "near");
  assert.deepEqual(app.moved().at(-1), ["drop", { slug: "loughton", stay: true }]);
  app.context.state.overviewFilters = ["pubs"];
  await app.settle();
  assert.deepEqual(app.moved().at(-1), ["hide", {}]);
  await app.land();
  assert.equal(app.stage.dataset.mode, "hidden");
  app.context.state.overviewFilters = ["trees", "pubs"];
  await app.settle();
  assert.deepEqual(app.moved().at(-1), ["companion", "loughton"]);
  assert.equal(app.stage.dataset.mode, "near");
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

test("a town has the engine look at the cows again each time the app draws", async () => {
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

test("a tap on a town opens its page with one haptic tick and the move in, and the town stays the 3D map's", async () => {
  const app = harness();
  await app.show("/places/");
  await app.land();
  app.host().onTown("loughton", { x: 100, y: 200 });
  await app.settle();
  assert.deepEqual(app.calls.filter(([name]) => name === "haptic"), [["haptic", "select"]]);
  assert.deepEqual(app.moved().at(-1), ["enter", { slug: "loughton", x: 100, y: 200 }]);
  await app.land();
  assert.equal(app.stage.dataset.mode, "town");
  app.map.covering = true;
  assert.equal(app.run("placesMapCovering()"), true);
});

test("on the way down into a view of the map it is painted again only if its camera has moved since", async () => {
  const app = harness();
  await app.show("/places/loughton/");
  await app.land();
  await app.show("/places/loughton/nearby/");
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
  await app.show("/places/loughton/nearby/");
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
  for (const url of ["/nearby/search"]) {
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
  assert.deepEqual(app.moved().map(([name]) => name), ["enter", "hide", "enter"]);
});

test("on a town's map a tap on a monument opens it, its 2D pin is not drawn, and the engine is told which one was tapped", async () => {
  const app = harness();
  await app.show("/places/loughton/nearby/");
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

test("what is tapped on a raised town opens as its own page, and its trees as the town's trees", async () => {
  for (const [what, call, move] of [
    [{ kind: "place", link: "/find/hall/" }, ["navigate", "/find/hall/"], { link: "/find/hall/" }],
    [{ kind: "cow", serial: "C 1" }, ["navigate", "/nearby#cow=C%201"], {}],
    [{ kind: "trees" }, ["chip", "/places/loughton/nearby/", "trees"], {}],
  ]) {
    const app = harness();
    await app.show("/places/loughton/");
    await app.land();
    app.host().onOpen({ slug: "loughton", ...what });
    await app.settle();
    assert.deepEqual(app.calls.filter(([name]) => ["haptic", "navigate", "chip"].includes(name)), [["haptic", "select"], call]);
    assert.deepEqual(app.moved().at(-1), ["drop", move]);
  }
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
