"use strict";
// The 3D Places map's controller (js/places-map.js), run against a fake app and a fake engine: when the 3D map is used,
// and what the reader is shown as they move between screens. The browser journeys are test/e2e/137-places-map-3d.spec.js.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const SOURCE = ["places-town-still.js", "places-map.js", "nav-3d.js"].map((file) => fs.readFileSync(path.join(__dirname, "..", "js", file), "utf8")).join("\n");
// Bounds on a flat land where the 2D map is one pixel a unit.
const TOWNS = [{ slug: "loughton", name: "Loughton", bounds: [100, 200, 140, 240] }, { slug: "epping", name: "Epping", bounds: [300, 60, 340, 100] }];
const tick = () => new Promise((resolve) => setImmediate(resolve));

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

// As much of an element as the still picture needs.
function element(animations) {
  const el = {
    style: { setProperty(name, value) { el.style[name] = value; } }, children: [], parent: null, runs: {},
    classList: { add: (name) => { el.className = `${el.className || ""} ${name}`; } },
    setAttribute() {},
    append(child) { el.children.push(child); child.parent = el; },
    prepend(child) { el.children.unshift(child); child.parent = el; },
    after(child) { const { children } = el.parent; children.splice(children.indexOf(el) + 1, 0, child); child.parent = el.parent; },
    replaceChildren(...children) { el.children = children; },
    remove() { el.parent.children = el.parent.children.filter((child) => child !== el); },
    addEventListener(type, run) { el.runs[type] = run; },
    animate(frames, options) { const animation = { frames, ...options }; animations.push(animation); return animation; },
    get firstElementChild() { return el.children[0]; },
  };
  return el;
}

function harness({ renderer = "Apple GPU", webgl2 = true, saveData = false, forced = false, setting = true, always = true, calm = false, slugs = ["loughton", "epping"], fails = false, forest = "ready", town = "ready", missing = false, navigate: forcedPlaces = false } = {}) {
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
    has: (screen) => made.has("forest") || made.has(screen),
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
      map.covering = false;
      const move = deferred();
      moves.push(move);
      return move.promise;
    },
    slugs,
    monuments: (slug) => (slug === "loughton" ? [{ id: "hall", link: "/find/hall/" }] : []),
    hit: () => null,
    hover: () => {},
    fresh: () => { calls.push(["fresh"]); },
    // The raised town's own camera: a place is ten times its degrees across the page.
    place: (lon, lat) => [lon * 10, lat * 10],
    // As near as it goes: a group of pins cannot be come nearer to.
    nearest: false,
    choose: () => {},
    nearer: (places) => { calls.push(["nearer", places]); return !map.nearest; },
    hop: (links) => { calls.push(["hop", [...links]]); },
    // How much of the 2D map has come up through the painted land on the way down into it.
    melted: 0,
    land: () => { calls.push(["land"]); },
  };
  for (const name of ["resize", "destroy", "mapDrawn", "slim", "home"]) map[name] = (...args) => { calls.push([name, ...args]); };
  for (const name of ["open", "enter", "visit", "leave", "drop"]) {
    map[name] = (arg) => {
      calls.push([name, arg]);
      const move = deferred();
      // Once it is all there, nothing under it can be seen.
      map.covering = false;
      if (name !== "drop") move.promise.then(() => { if (moves.at(-1) === move) map.covering = true; });
      moves.push(move);
      return move.promise;
    };
  }
  const rect = { left: 0, top: 0, width: 400, height: 800 };
  const animations = [];
  const stage = Object.assign(element(animations), { dataset: { mode: "hidden" }, marked: new Set(), clientWidth: 400, getBoundingClientRect: () => rect });
  stage.toggleAttribute = (name, on) => { stage.marked[on ? "add" : "delete"](name); };
  const frames = [];
  const scroller = { scrollTop: 0, addEventListener: (type, run) => listeners.push([type, run]) };
  let host = null;
  const context = {
    URLSearchParams,
    console,
    performance,
    URL,
    observed: [],
    ResizeObserver: class { constructor(run) { this.run = run; } observe(el) { context.observed.push({ el, run: this.run }); } },
    setTimeout: (run, ms) => { timers.set(++timerId, { run, ms }); return timerId; },
    clearTimeout: (id) => timers.delete(id),
    requestAnimationFrame: (run) => frames.push(run),
    Image: class {},
    AbortController,
    // What this device has kept already, and every download that the app has asked for itself.
    caches: { match: async (url) => (context.kept.includes(new URL(url).pathname) ? {} : undefined) },
    kept: [],
    downloads: [],
    fetch: async (url, options = {}) => { context.downloads.push({ url, ...options }); return { ok: true, headers: { get: () => "image/webp" }, blob: async () => ({ of: url }) }; },
    matchMedia: () => ({ matches: false }),
    clamp: (value, low, high) => Math.min(high, Math.max(low, value)),
    projectLonLat: (x, y) => ({ x, y }),
    worldToScreen: ({ x, y }) => ({ x: 2 * x, y: 2 * y }),
    screenToWorld: (x, y) => ({ x: x / 2, y: y / 2 }),
    unprojectPoint: ({ x, y }) => ({ longitude: x, latitude: y }),
    townForPoint: () => TOWNS[0],
    // Whether the place that is open is on the raised town's land, and whether its reader is given directions to it.
    onLand: true,
    pointInTown: () => context.onLand,
    canGuideToPlaces: () => false,
    syncWalkBackButton: () => {},
    recentreShowsRoute: () => false,
    updateOverviewDirectionArrows: () => {},
    updateCompassOverlay: () => {},
    loadedTownBySlug: (slug) => TOWNS.find((town) => town.slug === slug) || null,
    requestDraw: () => calls.push(["requestDraw"]),
    draw: () => calls.push(["paint", ...(vm.runInContext("placesMapBare()", context) ? ["bare"] : [])]),
    settleMapDetail: () => {},
    navigator: { connection: { saveData } },
    state: { dataLoaded: true, townChoosing: false, townSlug: null, walksPage: false, viewportAnimationFrame: null, selected: null, selectionTransition: { startedAt: null }, viewport: { scale: 200, tx: 20, ty: 40 }, overviewFilters: ["trees", "pubs"], cows: [], cowPastures: [], userLocation: null },
    els: {
      canvas: { style: {}, addEventListener: (type, run) => listeners.push([type, run]) },
      inspector: { getBoundingClientRect: () => ({ left: 0, top: 800 - context.panel, width: 400, height: context.panel }), classList: { contains: (name) => name === "minimized" && context.panel < 100, add: () => {}, remove: () => {} }, querySelector: () => scroller },
      mapStage: stage,
    },
    document: {
      body: { dataset: {}, append: (notice) => { context.notice = notice; } },
      currentScript: null,
      visibilityState: "visible",
      baseURI: "https://app.test/",
      addEventListener: (type, run) => listeners.push([type, run]),
      removeEventListener: () => {},
      getElementById: (id) => (id === "nav3dNotice" ? context.notice : stage),
      createElement: (tag) => (tag === "canvas"
        ? { getContext: () => (webgl2 ? { RENDERER: 1, getExtension: (name) => (name === "WEBGL_debug_renderer_info" ? { UNMASKED_RENDERER_WEBGL: 2 } : null), getParameter: () => renderer } : null) }
        : element(animations)),
      head: { appendChild: () => { throw new Error("the fake engine is already on the page"); } },
    },
    loadedTowns: () => TOWNS,
    isOverviewScreenActive: () => !context.state.selected && !context.searching,
    walkScreen: () => (context.state.selected?.type === "walk" ? context.state.selected : null),
    onTownsPage: () => context.location.pathname === "/places/",
    secondaryScreenActive: () => context.searching,
    everythingFilterKeys: () => ["trees", "pubs"],
    isBottomSheetLayout: () => false,
    aheadSafeTopPx: () => 0,
    map3dPreferenceOn: () => context.setting,
    map3dPreferenceAlways: () => context.setting && context.always,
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
    startCompassSmoothing: () => calls.push(["compassSmoothing"]),
    appHaptic: (name) => calls.push(["haptic", name]),
    chooseTown: (slug) => { calls.push(["chooseTown", slug]); context.goTo(`/places/${slug}/`); },
    navigateInApp: (link) => { calls.push(["navigate", link]); context.goTo(link); },
    townTabPathFor: (slug, tab) => `/places/${slug}/${tab}/`,
    townCategoryRoute: (pathname) => { const match = /^\/places\/([a-z-]+)\/(pubs|cafes|churches)\/$/.exec(pathname); return match && { townSlug: match[1], categorySlug: match[2] }; },
    // The app's pins: what is chosen, what a tap is on, and what is drawn.
    chosen: [],
    activeIconLookup: () => ({ landmark: new Set(context.chosen) }),
    filterPinTransitionActive: () => false,
    forgetFilterPins: () => { calls.push(["forgetFilterPins"]); },
    settleRingFades: () => { calls.push(["settleRingFades"]); },
    // As js/renderer.js: none on the 2D map while they are kept back.
    markers: [],
    mapMarkersToPaint: () => (vm.runInContext("placesMapBare()", context) ? [] : vm.runInContext("placesMapPins", context)(context.markers)),
    cloneMarkersForReuse: (markers) => markers.map((marker) => ({ ...marker, screenPt: { x: 0, y: 0 } })),
    motionToken: (name, fallback) => fallback,
    queueMicrotask,
    updateTownUserArrow: () => {},
    forgetCrowd: () => {},
    hasRealSelection: () => Boolean(context.state.selected),
    drawOverlay: () => calls.push(["overlay"]),
    under: {},
    findClusterHit: () => context.under.cluster || null,
    pinDrawnOverCluster: () => null,
    findHit: () => context.under.hit || { type: "none" },
    pinSpreadShown: () => Boolean(context.under.spread),
    pinSpreadFold: () => calls.push(["fold"]),
    pinsNeverPart: ({ items }) => items.every((item) => item.longitude === items[0].longitude && item.latitude === items[0].latitude),
    handleMapClick: ({ clientX, clientY }) => calls.push(["click", clientX, clientY]),
    openTownChip: (href, chip) => { calls.push(["chip", href, chip]); context.goTo(href); context.state.overviewFilters = [chip]; },
    placePagePath: (item) => (item.findSlug ? `/find/${item.findSlug}/` : null),
    placeHashKey: (item) => `id:${item.id}`,
    SELECTION_ROUTES: [{ type: "landmark", toKey: (item) => `id:${item.id}` }, { type: "tree", toKey: (item) => `r${item.recordNumber}` }, { type: "town-tree", toKey: (item) => item.id }, { type: "addedtree", toKey: (item) => item.tag }, { type: "cow", toKey: (cow) => `cow:${cow.serialNo}` }],
    cowKey: (cow) => (cow.serialNo ? `cow:${cow.serialNo}` : `cow:@${cow.latitude.toFixed(5)},${cow.longitude.toFixed(5)}`),
    setting, always,
    searching: false,
    // 3D navigation (js/nav-3d.js): switched on in Settings by a beta member, off until a test turns it on for what is open.
    localStorage: { getItem: (key) => (key === "ff-3d-saved" ? null : "1"), setItem: () => {} },
    communityEnabled: () => true,
    selectedCompassTarget: () => { const { selected } = context.state; return (selected?.type === "walk" ? selected.navTarget : selected?.item) || null; },
    selectedNavigationHeadingUpActive: () => false,
    ensureUserAndSelectionVisible: () => calls.push(["frameFlat"]),
    dropUserHeading: () => {},
    endFreePan: () => {},
    clearManualCameraOverride: () => {},
    syncLocationButton: () => {},
    syncNorthButton: () => {},
    frameWalk: () => calls.push(["frameWalk"]),
    loadedWalkById: (id) => ({ id, stops: [{}, {}] }),
    walkProgressOf: () => ({ reached: context.reached }),
    walkStopNavTarget: (stop) => stop,
    reached: [],
    notice: null,
    uiEl: () => ({ append: () => {}, addEventListener: () => {}, remove: () => { context.notice = null; }, set textContent(words) { if (words !== "Dismiss") context.said.push(words); } }),
    said: [],
  };
  context.window = context;
  context.location = { pathname: "/nearby" };
  context.addEventListener = (type, run) => listeners.push([type, run]);
  context.removeEventListener = () => {};
  context.__placesMap3dForce = forced;
  // The visit to a place in 3D is kept for navigation and switched off (js/places-map.js).
  context.__placesMap3dNavigate = forcedPlaces;
  context.PlacesMap3d = {
    create: async (given) => {
      host = given;
      calls.push(["create"]);
      if (fails) throw new Error("a picture did not arrive");
      return map;
    },
  };
  // A screen's own entry in the history: `ffWalk` on one that the walking chip has set off from (placesMapSetOff).
  context.history = { state: null };
  context.NAV_DEPTH_KEY = "depth";
  context.navDepth = () => 0;
  context.writeHistoryEntry = (method, entry) => { context.history.state = entry; };
  // What the app's own routing would have set for an address.
  context.goTo = (url) => {
    context.history.state = null;
    const pathname = url.split("#")[0];
    const town = /^\/places\/([a-z-]+)\/(nearby\/)?$/.exec(pathname);
    context.location.pathname = pathname;
    context.location.href = `https://app.test${url}`;
    context.state.townChoosing = pathname === "/places/";
    context.state.townSlug = town ? town[1] : context.state.townSlug;
    const category = context.townCategoryRoute(pathname);
    if (category) context.state.overviewFilters = [category.categorySlug];
    else if (town && !town[2]) context.state.overviewFilters = ["trees", "pubs"];
    context.state.selected = /^\/(find\/|nearby$)/.test(pathname) && url !== "/nearby" ? { type: "landmark" } : null;
    context.searching = pathname === "/nearby/search";
    context.state.searchScreenOpen = context.searching;
  };
  vm.createContext(context);
  vm.runInContext(SOURCE, context);
  vm.runInContext("wirePlacesMap3d()", context);
  const run = (code) => vm.runInContext(code, context);
  // A draw: what the renderer does after each frame, then everything it sets going.
  const settle = async () => {
    run("placesMapDrew()");
    for (let round = 0; round < 3; round += 1) {
      for (let i = 0; i < 6; i += 1) await tick();
      frames.splice(0).forEach((frame) => frame());
      for (const [id, timer] of [...timers]) if (timer.ms < 1000) { timers.delete(id); timer.run(); }
    }
    for (let i = 0; i < 6; i += 1) await tick();
  };
  const show = async (url) => { context.goTo(url); await settle(); };
  // Into a town from the forest, which is there to go back to.
  const enter = async (slug) => { await show("/places/"); await land(); context.chooseTown(slug); await settle(); };
  // Navigation is turned on for what is open, by a reader who is given directions and has set off for it.
  const navigate = async () => {
    context.history.state = { ffWalk: true };
    context.canGuideToPlaces = () => true;
    context.state.userLocation = context.state.userLocation || { longitude: 1, latitude: 2, point: { x: 1, y: 2 } };
    run("nav3dStart()");
    await settle();
  };
  // Everything that was waiting for time to pass, however long.
  const wait = async () => { for (const [id, timer] of [...timers]) { timers.delete(id); timer.run(); } await tick(); await tick(); };
  const uses = (what) => listeners.filter(([type]) => type === what).forEach(([, run]) => run({ target: context.els.canvas }));
  const comeBack = async () => { listeners.filter(([type]) => type === "visibilitychange").forEach(([, run]) => run()); await settle(); };
  // Copied out of the vm realm so deep equality compares values.
  const moved = () => JSON.parse(JSON.stringify(calls.filter(([name]) => ["open", "enter", "visit", "leave", "drop", "hide"].includes(name))));
  const land = async () => {
    moves.forEach((move) => move.resolve());
    await tick();
    animations.splice(0).forEach((animation) => animation.onfinish && animation.onfinish());
    frames.splice(0).forEach((frame) => frame());
    await tick();
  };
  return { context, calls, map, moves, timers, run, settle, show, enter, navigate, wait, comeBack, moved, land, stage, host: () => host, scroller, uses, arrive: (error) => arrive(error) };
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

// The pre-existing 3D look journeys above and below are the explicitly chosen Always mode.
// Auto has separate coverage; it must not inadvertently raise a place or Community just because a forest map is loaded.
test("Auto uses 3D on forest/town overviews, not a selected location or Community, and preserves Back", async () => {
  const app = harness({ always: false });
  await app.enter("loughton");
  await app.land();
  assert.equal(app.run("placesMapScreen()"), "town:loughton");
  assert.equal(app.stage.dataset.mode, "town");
  const item = { id: "inn", findSlug: "inn", longitude: 1, latitude: 2, point: { x: 1, y: 2 } };
  app.context.goTo("/find/inn/");
  app.context.state.selected = { type: "landmark", item };
  await app.settle(); await app.land();
  assert.equal(app.run("placesMapScreen()"), "none");
  assert.equal(app.stage.dataset.mode, "hidden");
  assert.equal(app.calls.some(([kind]) => kind === "visit"), false);
  await app.show("/places/loughton/"); await app.land();
  assert.equal(app.stage.dataset.mode, "town");
  app.context.communityScreenOpen = () => true;
  assert.equal(app.run("placesMapScreen()"), "none");
});

test("Auto retains explicit 3D navigation without making a direct place link a static 3D look", async () => {
  const app = harness({ always: false });
  const item = { id: "inn", findSlug: "inn", longitude: 1, latitude: 2, point: { x: 1, y: 2 } };
  app.context.goTo("/find/inn/");
  app.context.state.selected = { type: "landmark", item };
  await app.settle();
  assert.equal(app.run("placesMapScreen()"), "none");
  await app.navigate(); await app.land();
  assert.equal(app.run("placesMapScreen()"), "place:loughton:id:inn");
  assert.equal(app.stage.dataset.mode, "place");
  app.run("nav3dStop()");
  await app.settle(); await app.land();
  assert.equal(app.run("placesMapScreen()"), "none");
  assert.equal(app.stage.dataset.mode, "hidden");
});

test("3D preference Auto is default, legacy explicit choices survive, and Auto reset persists", () => {
  const read = fs.readFileSync(path.join(__dirname, "../js/tilt.js"), "utf8");
  for (const [stored, expected] of [[null, "auto"], ["0", "always"], ["1", "off"], ["bad", "auto"]]) {
    const memory = new Map(stored === null ? [] : [["ff-3d-off-v1", stored]]);
    const c = { localStorage: { getItem: (k) => memory.get(k) ?? null, setItem: (k, v) => memory.set(k, v), removeItem: (k) => memory.delete(k) }, state: { tiltBetaSensor: 55, tiltBetaTarget: 0 }, prefersReducedMotion: () => false, startCompassSmoothing() {}, requestDraw() {} };
    vm.createContext(c); vm.runInContext(read, c);
    assert.equal(c.map3dPreferenceMode(), expected);
    assert.equal(c.map3dPreferenceOn(), expected !== "off");
    assert.equal(c.map3dPreferenceAlways(), expected === "always");
    c.setMap3dPreferenceMode("always"); assert.equal(memory.get("ff-3d-off-v1"), "0"); assert.equal(c.state.tiltBetaTarget, 55);
    c.setMap3dPreferenceMode("off"); assert.equal(memory.get("ff-3d-off-v1"), "1"); assert.equal(c.state.tiltBetaTarget, 0);
    c.setMap3dPreferenceMode("auto"); assert.equal(memory.has("ff-3d-off-v1"), false); assert.equal(c.state.tiltBetaTarget, 55);
    assert.equal(c.map3dPreferenceOn(), true); assert.equal(c.map3dPreferenceAlways(), false);
  }
});

test("a deliberate destination tap marks one entry and starts 3D only in Always with an eligible fix", async () => {
  const src = fs.readFileSync(path.join(__dirname, "../js/nav.js"), "utf8");
  const start = src.indexOf("let tappedPlaceWaitingForFix");
  const finish = src.indexOf("// The walking chip", start);
  assert.ok(start >= 0 && finish > start);
  for (const [always, guide, tooFar, enabled, inTown, expected] of [
    [false, true, false, true, true, false],
    [true, true, false, true, true, true],
    [true, true, false, false, true, false],
    [true, true, false, true, false, false],
    [true, false, false, true, true, false],
    [true, true, true, true, true, false],
  ]) {
    const app = harness({ always });
    const item = { id: "inn", findSlug: "inn", longitude: 1, latitude: 2, point: { x: 1, y: 2 } };
    app.context.state.selected = { type: "landmark", item };
    app.context.state.userLocation = guide ? { longitude: 1, latitude: 2, point: { x: 1, y: 2 } } : null;
    app.context.canGuideToPlaces = () => guide;
    app.context.hasRealLocation = () => guide;
    app.context.tooFarToWalk = () => tooFar;
    app.context.townForPoint = () => inTown ? TOWNS[0] : null;
    if (!enabled) app.run("setNav3dPreference(false)");
    app.context.history.state = { depth: 4 };
    const writes = [];
    app.context.writeHistoryEntry = (method, entry) => { writes.push(method); app.context.history.state = entry; };
    app.run(src.slice(start, finish));
    assert.equal(app.run("prepareTappedPlaceNavigation()"), guide && !tooFar);
    assert.deepEqual(writes, guide && !tooFar ? ["replaceState"] : []);
    assert.equal(app.context.history.state.depth, 4);
    assert.equal(Boolean(app.context.history.state.ffWalk), guide && !tooFar);
    assert.equal(app.run("Boolean(nav3d.key)"), expected);
    assert.equal(app.run("nav3d.automatic"), expected);
    // An external nearest link deliberately reuses a selection handler but remains a flat direction.
    app.run("nav3dStop(); placesMap3d.settingOff = true");
    writes.length = 0;
    app.context.history.state = { depth: 5 };
    assert.equal(app.run("prepareTappedPlaceNavigation()"), false);
    assert.deepEqual(writes, []);
    assert.equal(app.run("nav3d.key"), "");
  }
});

test("nothing is loaded on Nearby", async () => {
  const app = harness();
  await app.show("/nearby");
  assert.deepEqual(app.calls.filter(([name]) => name === "create"), []);
});

// The picture that stands in for the forest, by its file.
const stillOf = (app) => /still\/([a-z]+)-phone-light\.webp$/.exec(app.stage.children[0].firstElementChild.children[0].src)[1];

test("the first time the forest has its opening, over a still picture of the flat land it begins with and never the 2D map, and is simply there afterwards", async () => {
  const app = harness();
  app.context.goTo("/places/");
  app.run("placesMapDrew()");
  await tick();
  assert.equal(app.stage.dataset.mode, "still");
  assert.equal(stillOf(app), "land");
  assert.equal(app.run("placesMapCovering()"), true);
  await app.settle();
  assert.equal(app.calls.some(([name]) => name === "paint"), false);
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
  // Painted before anything fades off it.
  assert.equal(app.calls.some(([name]) => name === "paint"), true);
  await app.land();
  assert.equal(app.stage.dataset.mode, "hidden");
  assert.equal(app.run("placesMapCovering()"), false);
  // Only that screen is lost: the map is kept, and a town still comes up in 3D.
  assert.equal(app.calls.some(([name]) => name === "destroy"), false);
  await app.show("/places/loughton/");
  await app.settle();
  assert.equal(app.stage.dataset.mode, "town");
});

test("with reduced motion the forest has no opening, and its still picture has every town standing", async () => {
  const app = harness({ calm: true });
  app.context.goTo("/places/");
  app.run("placesMapDrew()");
  await tick();
  assert.equal(stillOf(app), "forest");
  await app.settle();
  assert.deepEqual(app.moved()[0][1], { animate: false });
});

test("a finger on the flat land that opens nothing leaves it the opening: the towns never stand there at a stroke", async () => {
  const app = harness();
  app.context.goTo("/places/");
  app.run("placesMapDrew()");
  await tick();
  app.uses("pointerdown");
  app.uses("pointerup");
  await app.settle();
  assert.deepEqual(app.moved()[0][1], { animate: true });
});

test("the 2D map is not painted while the forest hides it, and its camera lands at once", async () => {
  const app = harness();
  await app.show("/places/");
  await app.land();
  assert.equal(app.run("placesMapCovering()"), true);
  assert.equal(app.run("placesMapSnap()"), true);
  app.map.covering = false;
  assert.equal(app.run("placesMapCovering()"), false);
});

test("leaving the forest for a screen that is not a view of the map lands the 2D camera at once and paints it before the forest fades to meet it", async () => {
  for (const url of ["/nearby", "/nearby/search"]) {
    const app = harness();
    await app.show("/places/");
    await app.land();
    app.map.covering = true;
    app.calls.length = 0;
    app.context.goTo(url);
    // What moveCamera asks as the app sets off, before anything is drawn.
    assert.equal(app.run("placesMapSnap()"), true, url);
    await app.settle();
    const order = app.calls.map(([name]) => name).filter((name) => ["paint", "mapDrawn", "hide"].includes(name));
    assert.deepEqual(order, ["paint", "mapDrawn", "hide"], url);
    assert.deepEqual(app.moved().at(-1), ["hide", { toFlat: { scale: 100, tx: 10, ty: 20 } }], url);
    assert.equal(app.run("placesMapCovering()"), false, url);
    assert.equal(app.stage.dataset.mode, "leaving", url);
    await app.land();
    assert.equal(app.stage.dataset.mode, "hidden", url);
  }
});

test("from a raised town a view of the map falls into it: the 2D camera lands at once, and nothing is left over it at the end", async () => {
  for (const url of ["/find/hall/", "/places/loughton/walks/"]) {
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
  assert.equal(app.run("placesMapSnap()"), true);
  await app.settle();
  assert.deepEqual(app.moved(), [["hide", { toFlat: { scale: 100, tx: 10, ty: 20 } }]]);
});

test("a 2D map that is tilted or turned cannot be fallen into: the 3D map fades off over it", async () => {
  for (const tilt of ["tiltActive", "navigationMapRotationDegrees"]) {
    const app = harness();
    await app.show("/places/loughton/");
    await app.land();
    app.context[tilt] = () => 30;
    app.context.tiltRotateXDeg = () => 0;
    await app.show("/find/hall/");
    assert.deepEqual(app.moved().at(-1)[0], "hide", tilt);
    assert.ok(app.moved().at(-1)[1].toFlat, tilt);
    assert.equal(app.stage.dataset.mode, "leaving", tilt);
  }
});

test("a town page opened directly comes up in 3D by itself, and the forest is never made behind it however long it is up", async () => {
  const app = harness();
  await app.show("/places/loughton/");
  assert.equal(app.stage.dataset.mode, "town");
  assert.deepEqual(app.moved(), [["enter", { slug: "loughton", animate: false }]]);
  await app.wait();
  await app.settle();
  assert.deepEqual(app.calls.filter(([name]) => name === "prepare"), [["prepare", "town:loughton"]]);
  assert.equal(app.stage.dataset.mode, "town");
});

test("a town that is still to be made has its own picture up from the start, whatever the reader does meanwhile, and the live town takes its place", async () => {
  for (const use of [() => {}, (app) => { app.uses("pointerdown"); app.uses("pointerup"); }, (app) => app.uses("wheel"), (app) => { app.scroller.scrollTop = 40; app.uses("scroll"); }]) {
    const app = harness({ town: "later" });
    await app.show("/places/loughton/");
    assert.equal(app.stage.dataset.mode, "still");
    assert.match(app.stage.children[0].firstElementChild.children[0].src, /still\/town-loughton-phone-light\.webp$/);
    // The 2D map under it is not painted, and its camera lands at once.
    assert.equal(app.run("placesMapCovering()"), true);
    assert.equal(app.run("placesMapSnap()"), true);
    use(app);
    app.arrive();
    await app.settle();
    assert.equal(app.stage.dataset.mode, "town");
    assert.deepEqual(app.moved(), [["enter", { slug: "loughton", animate: false }]]);
  }
});

test("a town that is made comes up at once out of the 2D map, though that is still moving or in the reader's hand", async () => {
  const app = harness();
  await app.show("/places/");
  await app.show("/nearby");
  await app.land();
  app.context.state.viewportAnimationFrame = 7;
  app.uses("pointerdown");
  await app.show("/places/loughton/");
  assert.deepEqual(app.moved().at(-1), ["enter", { slug: "loughton" }]);
  assert.equal(app.stage.dataset.mode, "town");
});

test("from a town page opened directly, Places is a still picture of the forest until the forest is there, which then comes in over it with no opening", async () => {
  const app = harness({ forest: "later" });
  await app.show("/places/loughton/");
  app.run("placesMapLeave()");
  await app.show("/places/");
  await app.land();
  assert.equal(app.stage.dataset.mode, "still");
  assert.equal(stillOf(app), "forest");
  assert.equal(app.run("placesMapCovering()"), true);
  assert.equal(app.run("placesMapSnap()"), true);
  assert.deepEqual(app.calls.filter(([name]) => name === "prepare").at(-1), ["prepare", "forest"]);
  app.arrive();
  await app.settle();
  assert.equal(app.stage.dataset.mode, "forest");
  assert.deepEqual(app.moved(), [["enter", { slug: "loughton", animate: false }], ["hide", {}], ["open", { animate: false }]]);
  await app.land();
  assert.deepEqual(app.stage.children, []);
});

test("a town's Nearby tab leaves the raised town where it is, with its pins, whatever is chosen: only walks or trails and nothing else are the 2D map's", async () => {
  const app = harness();
  await app.show("/places/loughton/");
  await app.land();
  const stood = app.moved().length;
  // Everything, then one chip off, then trees or water alone, and lines with other things beside them: it never moves.
  const everything = app.run("everythingFilterKeys()");
  assert.ok(everything.length > 1);
  for (const [what, keys] of Object.entries({ everything, "one off": everything.slice(1), trees: ["trees"], water: ["ponds_streams"], "trails and cafes": ["waymarked_trails", "cafes"], "walks and everything": ["walks", ...everything] })) {
    if (what === "everything") await app.show("/places/loughton/nearby/");
    app.context.state.overviewFilters = keys;
    await app.settle();
    assert.equal(app.moved().length, stood, what);
    assert.equal(app.stage.dataset.mode, "town", what);
    assert.equal(app.run("placesMapPinned()"), true, what);
  }
  // And back on its own page it has no pins, and has still not moved.
  await app.show("/places/loughton/");
  assert.equal(app.run("placesMapPinned()"), false);
  assert.equal(app.moved().length, stood);
  // What is lines on the ground and nothing else is for the 2D map alone.
  await app.show("/places/loughton/nearby/");
  for (const keys of [["walks"], ["waymarked_trails"], ["walks", "waymarked_trails"]]) {
    app.context.state.overviewFilters = keys;
    await app.settle();
    assert.deepEqual(app.moved().at(-1), ["drop", {}], keys.join());
    await app.land();
    assert.equal(app.stage.dataset.mode, "hidden", keys.join());
    assert.equal(app.run("placesMapPinned()"), false, keys.join());
    app.context.state.overviewFilters = everything;
    await app.settle();
    assert.deepEqual(app.moved().at(-1), ["enter", { slug: "loughton" }], keys.join());
    assert.equal(app.stage.dataset.mode, "town", keys.join());
    await app.land();
  }
});

test("a category chosen on a raised town leaves the town where it is and puts its pins over it, and Back takes them away", async () => {
  const app = harness();
  await app.show("/places/loughton/");
  await app.land();
  assert.equal(app.stage.marked.has("data-pins"), false);
  const before = app.moved().length;
  for (const url of ["/places/loughton/pubs/", "/places/loughton/cafes/"]) {
    app.context.goTo(url);
    assert.equal(app.run("placesMapSnap()"), true, "the 2D camera lands at once, out of sight");
    await app.settle();
    assert.equal(app.run("placesMapPinned()"), true, url);
    assert.equal(app.stage.marked.has("data-pins"), true, url);
    assert.equal(app.stage.dataset.mode, "town", url);
  }
  await app.show("/places/loughton/");
  assert.equal(app.run("placesMapPinned()"), false);
  assert.equal(app.moved().length, before, "the 3D map never moved");
  // The old pins fade first, over the town still.
  assert.equal(app.stage.marked.has("data-pins"), true);
  app.run("placesMap3d.old.at -= 1000; placesMapOldPins()");
  assert.equal(app.stage.marked.has("data-pins"), false);
});

test("a category's own address comes up in 3D with its pins, and a group of them that can part no further is listed with the town still there", async () => {
  const app = harness();
  await app.show("/places/loughton/pubs/");
  assert.deepEqual(app.moved(), [["enter", { slug: "loughton", animate: false }]]);
  assert.equal(app.run("placesMapPinned()"), true);
  await app.land();
  // The app lists them on an address of its own.
  const group = { items: [{ longitude: 1, latitude: 2 }, { longitude: 1, latitude: 2 }] };
  app.context.state.clusterExpanded = group;
  app.context.goTo("/nearby");
  await app.settle();
  assert.deepEqual(app.moved(), [["enter", { slug: "loughton", animate: false }]], "it has not moved");
  assert.equal(app.stage.dataset.mode, "town");
  assert.equal(app.run("placesMapPinned()"), true);
  // One with a place off its land is for the 2D map, and so is any that was opened there.
  app.context.onLand = false;
  await app.settle();
  assert.equal(app.moved().at(-1)[0], "hide");
  await app.land();
  app.context.onLand = true;
  await app.settle();
  assert.equal(app.stage.dataset.mode, "hidden");
  assert.equal(app.run("placesMapScreen()"), "none");
});

test("the pins on a raised town go through its own camera, and are drawn again whenever that has moved", async () => {
  const app = harness();
  await app.show("/places/loughton/");
  await app.land();
  app.host().onMoved();
  assert.equal(app.calls.some(([name]) => name === "overlay"), false, "a town without pins has nothing to draw");
  await app.show("/places/loughton/pubs/");
  app.host().onMoved();
  assert.equal(app.calls.filter(([name]) => name === "overlay").length, 1);
  // Two pixels of the canvas to one of the page.
  assert.deepEqual({ ...app.run("placesMapToScreen({ x: 3, y: 4 })") }, { x: 60, y: 80 });
  app.map.place = () => null;
  assert.equal(Number.isNaN(app.run("placesMapToScreen({ x: 3, y: 4 })").x), true, "a place behind the camera is nowhere on the screen");
});

test("a tap on a group asks to come near enough for three groups or pins, or each place where there are fewer", async () => {
  const app = harness();
  await app.show("/places/loughton/");
  await app.land();
  await app.show("/places/loughton/pubs/");
  const asked = [];
  app.map.flat = (places) => Float64Array.from(places.flat());
  app.map.nearer = (places, count, need) => { asked.push(need); return true; };
  app.context.crowdField = () => ({ items: [], land: new Float64Array(0) });
  const at = (...spots) => ({ cluster: { items: spots.map((longitude) => ({ longitude, latitude: 0 })) } });
  for (const group of [at(1, 2, 3, 4), at(1, 1, 2, 2), at(1, 2)]) {
    app.context.under = group;
    app.host().pin(50, 60)();
  }
  assert.deepEqual(asked, [3, 2, 2]);
});

test("a tap on a pin of a raised town opens it as on the 2D map, and one on a group comes nearer for as long as it can", async () => {
  const app = harness();
  const tap = () => app.host().pin(50, 60);
  await app.show("/places/loughton/");
  await app.land();
  app.context.under = { hit: { type: "landmark" } };
  assert.equal(tap(), null, "no pins, nothing to tap");
  await app.show("/places/loughton/pubs/");
  app.calls.length = 0;
  tap()();
  assert.deepEqual(app.calls, [["click", 50, 60]]);
  app.context.under = {};
  assert.equal(tap(), null, "beside the pins a tap is the town's own");
  app.context.under = { cluster: { items: [{ longitude: 1, latitude: 2 }, { longitude: 3, latitude: 4 }] } };
  app.calls.length = 0;
  tap()();
  assert.deepEqual(JSON.parse(JSON.stringify(app.calls)), [["nearer", [[1, 2], [3, 4]]], ["requestDraw"], ["haptic", "select"]]);
  app.map.nearest = true;
  app.calls.length = 0;
  tap()();
  assert.deepEqual(app.calls.map(([name]) => name), ["nearer", "click"]);
  app.context.under = { cluster: { items: [{ longitude: 1, latitude: 2 }, { longitude: 1, latitude: 2 }] } };
  app.calls.length = 0;
  tap()();
  assert.deepEqual(app.calls.map(([name]) => name), ["click"], "coming nearer would not part two at one spot");
  app.context.under = { spread: true };
  app.calls.length = 0;
  tap()();
  assert.deepEqual(app.calls, [["fold"]], "a tap beside spread pins folds them together again");
});

test("a place opened from a raised town is looked at in 3D, setting off is the flat map, and navigation puts its town up again with its pin alone", async () => {
  const inn = { id: "inn", findSlug: "inn", longitude: 1, latitude: 2, point: { x: 1, y: 2 } };
  const hall = { ...inn, id: "hall", findSlug: "hall" };
  const app = harness();
  const open = async (item) => {
    app.context.goTo(`/find/${item.findSlug}/`);
    app.context.state.selected = { type: "landmark", item };
    app.context.state.selectionTransition = { startedAt: 5 };
    await app.settle();
    await app.land();
  };
  await app.show("/places/loughton/pubs/");
  await app.land();
  const setOff = async () => { app.context.history.state = { ffWalk: true }; await app.settle(); await app.land(); };
  await open(inn);
  assert.equal(app.run("placesMapScreen()"), "place:loughton:id:inn");
  assert.equal(app.stage.dataset.mode, "place");
  assert.equal(app.run("placesMapGuides()"), false, "with no way there on it");
  await setOff();
  assert.equal(app.run("placesMapScreen()"), "none");
  assert.equal(app.stage.dataset.mode, "hidden");
  await app.navigate();
  assert.equal(app.stage.dataset.mode, "place");
  assert.equal(app.run("placesMapPinned()"), false, "the other pins are not there");
  assert.equal(app.stage.marked.has("data-pins"), true, "and its own is");
  await app.land();
  // Separate area/route and renderer controls: when a camera has moved, a Back pill remains available.
  app.host().onAway("loughton");
  assert.equal(app.run("placesMapHomePill().name"), "Back to the place");
  app.context.recentreShowsRoute = () => true;
  assert.equal(app.run("placesMapHomePill().name"), "Back to route");
  app.run("placesMapHomePill().go()");
  assert.deepEqual(app.calls.at(-1), ["home"]);
  assert.equal(app.run("nav3dButtonState()"), "nav-back");
  // Another place is another thing to go to: it is only looked at.
  await open(hall);
  assert.equal(app.run("placesMapScreen()"), "place:loughton:id:hall");
  assert.equal(app.run("nav3d.key"), "");
  // Set off for and navigated to in its turn, its painted building is its marker.
  await setOff();
  await app.navigate();
  app.run("placesMap3d.old = null; placesMapPinTown(true)");
  assert.equal(app.run("placesMap3d.held"), false);
  assert.deepEqual(JSON.parse(JSON.stringify(app.moved().filter(([name]) => name === "visit"))), [inn, inn, hall, hall].map(({ id, findSlug }, i) => ["visit", { lon: 1, lat: 2, ...(i % 2 ? { handoff: true } : {}), links: [`/find/${findSlug}/`, `/find/${findSlug}/`, `/nearby#place=id:${id}`] }]));
  app.context.state.selected = null;
  await app.show("/places/loughton/pubs/");
  assert.equal(app.run("nav3d.key"), "", "leaving the page turns it off");
  assert.deepEqual(app.moved().at(-1), ["enter", { slug: "loughton" }]);
  assert.equal(app.run("placesMapPinned()"), true);
});

// A place's page on a phone with 3D navigation turned on for it, from a visit that has had no 3D map yet.
async function navigating(options = {}, item = { id: "inn", findSlug: "inn", longitude: 1, latitude: 2, point: { x: 1, y: 2 } }) {
  const app = harness(options);
  app.context.goTo("/find/inn/");
  app.context.state.selected = { type: "landmark", item };
  app.context.state.selectionTransition = { startedAt: null };
  await app.navigate();
  return app;
}

test("navigation turned on from the flat map waits for the town with the flat map up, then moves into 3D in one go with no still picture", async () => {
  const app = await navigating({ town: "later" });
  assert.equal(app.stage.dataset.mode, "hidden");
  assert.equal(app.stage.children.length, 0, "no picture of a town stands in");
  assert.equal(app.run("placesMapCovering()"), false, "the 2D map stays up and is painted");
  assert.equal(app.run("placesMapSnap()"), false, "and its camera moves as ever");
  assert.equal(app.run("nav3dButtonState()"), "nav-wait");
  // An already running flat-map camera move is not interrupted by a whole town being shown on top of it.
  app.context.state.viewportAnimationFrame = 42;
  app.arrive();
  await app.settle();
  assert.equal(app.stage.dataset.mode, "hidden");
  assert.equal(app.moved().length, 0);
  // The 3D renderer takes the actual camera that has just landed, in CSS pixels, not its own whole-town frame.
  app.context.state.viewport = { scale: 400, tx: 60, ty: 100 };
  app.context.state.viewportAnimationFrame = null;
  await app.settle();
  assert.deepEqual(app.moved().slice(-2), [["enter", { slug: "loughton", animate: false, fromFlat: { scale: 200, tx: 30, ty: 50 } }], ["visit", { lon: 1, lat: 2, handoff: true, links: ["/find/inn/", "/find/inn/", "/nearby#place=id:inn"] }]]);
  assert.equal(app.run("nav3dButtonState()"), "nav-flat");
});

test("a heading-up navigation handoff uses the projected screen centre, and returns through the same bearing", async () => {
  const app = await navigating({ town: "later" });
  // The rotated map's centre is not the raw viewport's centre; the app's unprojection owns that calculation.
  app.context.navigationMapRotationDegrees = () => -90;
  app.context.screenToWorld = (x, y) => ({ x: y / 200, y: -x / 200 });
  app.arrive();
  await app.settle();
  const entry = app.moved().find(([name]) => name === "enter")[1].fromFlat;
  assert.deepEqual(entry, { scale: 100, tx: -200, ty: 600, yaw: -Math.PI / 2 });
  assert.deepEqual(JSON.parse(JSON.stringify(app.host().viewport())), entry);
  await app.land();
  app.run("nav3dStop()");
  await app.settle();
  assert.equal(app.stage.dataset.mode, "leaving");
  assert.deepEqual(app.moved().at(-1), ["hide", { toFlat: entry }]);
  await app.land();
  assert.equal(app.stage.dataset.mode, "hidden");
  assert.equal(app.run("nav3d.key"), "");
});

test("a deliberate Auto route from a turned town lands into the heading-up map, without changing its selection", async () => {
  const app = harness({ always: false });
  await app.show("/places/loughton/");
  await app.land();
  app.context.navigationMapRotationDegrees = () => -90;
  app.context.goTo("/find/inn/");
  app.context.history.state = { ffTapDirections: true, ffWalk: true };
  const selected = app.context.state.selected = { type: "landmark", item: { id: "inn", findSlug: "inn", longitude: 1, latitude: 2, point: { x: 1, y: 2 } } };
  assert.equal(app.run("placesMapSnap()"), true, "the hidden flat camera is framed before the raised map drops");
  await app.settle();
  assert.equal(app.stage.dataset.mode, "falling");
  assert.equal(app.moved().at(-1)[0], "drop");
  assert.equal(app.moved().at(-1)[1].gentle, true);
  assert.deepEqual(app.moved().at(-1)[1].routeAnchor, [1, 2]);
  assert.equal(app.run("placesMap3d.routePitchHeld"), true);
  await app.land();
  assert.equal(app.stage.dataset.mode, "hidden");
  assert.equal(app.run("placesMap3d.routePitchHeld"), false);
  assert.ok(app.calls.some(([name]) => name === "compassSmoothing"));
  assert.equal(app.context.state.selected, selected);
  assert.equal(app.context.history.state.ffTapDirections, true);
});

test("a tilted 2D entry takes its actual local scale and pitch, while reduced motion keeps a cut", async () => {
  for (const calm of [false, true]) {
    const app = await navigating({ calm, town: "later" });
    app.context.tiltActive = () => true;
    app.context.tiltRotateXDeg = () => 30;
    app.context.screenToWorld = (x, y) => ({ x: x / 400, y: y / 200 });
    app.arrive();
    await app.settle();
    const flat = app.moved().find(([name]) => name === "enter")[1].fromFlat;
    if (calm) assert.equal(flat, undefined);
    else {
      assert.ok(Math.abs(flat.scale - 200) < 1e-8);
      assert.ok(Math.abs(flat.pitch - Math.PI / 3) < 1e-8);
      assert.ok(Math.abs(flat.tx) < 1e-8);
      assert.ok(Math.abs(flat.ty + 400) < 1e-8);
    }
    await app.land();
    app.run("nav3dStop()");
    await app.settle();
    const down = app.moved().at(-1);
    assert.equal(down[0], "hide");
    if (calm) assert.equal(down[1].toFlat, undefined);
    else assert.deepEqual(down[1].toFlat, flat, "the tilted route fades toward the same local camera");
  }
});

test("a tap on the ground between the houses does not end navigation in 3D, and outside it moves Nearby as before", async () => {
  const app = await navigating();
  app.context.focusNearbyOnMapPoint = () => app.calls.push(["browse"]);
  const tap = () => app.host().onOpen({ kind: "ground", slug: "loughton", at: [1.1, 2.1] });
  tap();
  await app.settle();
  assert.equal(app.calls.filter(([name]) => name === "browse").length, 0);
  assert.equal(app.run("nav3dButtonState()"), "nav-flat", "still navigating");
  app.run("nav3dStop()");
  await app.settle();
  tap();
  assert.equal(app.calls.filter(([name]) => name === "browse").length, 1);
});

test("choosing something else while 3D is on its way cancels it", async () => {
  const app = await navigating({ town: "later" });
  app.context.goTo("/find/hall/");
  app.context.state.selected = { type: "landmark", item: { id: "hall", longitude: 1, latitude: 2, point: { x: 1, y: 2 } } };
  await app.settle();
  app.arrive();
  await app.settle();
  assert.equal(app.run("nav3d.key"), "");
  assert.deepEqual(app.moved().filter(([name]) => name === "visit").map(([, to]) => to.links.at(-1)), ["/nearby#place=id:hall"], "only what is open is gone to");
});

test("3D that cannot be had leaves the flat map, says so once, and can be tried again", async () => {
  const app = await navigating({ town: "later" });
  app.arrive(new Error("a picture did not arrive"));
  await app.settle();
  await app.settle();
  assert.equal(app.stage.dataset.mode, "hidden");
  assert.equal(app.run("nav3d.key"), "");
  assert.deepEqual(app.context.said, ["The 3D map didn't load, so the map is staying flat. Tap 3D to try again."]);
  await app.navigate();
  assert.equal(app.context.notice, null, "the notice goes with the new try");
  app.arrive();
  await app.settle();
  assert.equal(app.stage.dataset.mode, "place");
});

test("turning navigation off goes back to the flat map, framed before it shows", async () => {
  const app = await navigating();
  await app.land();
  app.calls.length = 0;
  app.run("nav3dStop()");
  await app.settle();
  const names = app.calls.map(([name]) => name);
  assert.ok(names.indexOf("frameFlat") >= 0 && names.indexOf("frameFlat") < names.indexOf("hide"), names.join());
  assert.deepEqual(app.moved().at(-1), ["hide", { toFlat: { scale: 100, tx: 10, ty: 20 } }]);
});

test("turning the switch or 3D view off turns navigation off", async () => {
  for (const off of [(app) => app.run("setNav3dPreference(false)"), (app) => { app.context.setting = false; }]) {
    const app = await navigating();
    await app.land();
    off(app);
    await app.settle();
    await app.land();
    assert.equal(app.run("nav3d.key"), "");
    assert.notEqual(app.stage.dataset.mode, "place");
  }
});

test("Settings opened over navigation leaves it as it was", async () => {
  const app = await navigating();
  await app.land();
  const { selected } = app.context.state;
  app.context.searching = true;
  app.context.state.selected = { type: "settings" };
  await app.settle();
  assert.equal(app.stage.dataset.mode, "place");
  app.context.searching = false;
  app.context.state.selected = selected;
  await app.settle();
  assert.equal(app.stage.dataset.mode, "place");
  assert.equal(app.moved().filter(([name]) => name === "visit").length, 1);
});

test("a walker who leaves the land the 3D map can show has the flat map until they are well back, with navigation still on", async () => {
  const app = await navigating();
  await app.land();
  // Metres north of the only border there is.
  app.context.townForPoint = (towns, lon, lat) => (lat <= 2 ? TOWNS[0] : null);
  app.context.placesMapToBorder = (town, latitude) => latitude - 2;
  const walkTo = async (metres) => {
    app.context.state.userLocation = { longitude: 1, latitude: 2 + metres, point: { x: 1, y: 2 } };
    await app.settle();
    await app.land();
    return app.stage.dataset.mode;
  };
  assert.equal(await walkTo(650), "place", "not yet far enough to leave");
  assert.equal(await walkTo(750), "hidden");
  assert.equal(app.run("nav3d.key"), "landmark:id:inn");
  assert.equal(await walkTo(600), "hidden", "and not back and forth at the edge");
  assert.equal(await walkTo(500), "place");
});

test("a destination off every town's land stays flat", async () => {
  const app = await navigating();
  await app.land();
  app.context.townForPoint = () => null;
  app.context.placesMapToBorder = () => 100;
  // The towns as read anew: what was worked out for them before is not used.
  const towns = [...TOWNS];
  app.context.loadedTowns = () => towns;
  await app.settle();
  await app.land();
  assert.equal(app.stage.dataset.mode, "hidden");
});

test("on a walk navigation stays on from stop to stop, through a check-in, and goes off on the finish card", async () => {
  const app = harness();
  const stop = (longitude) => ({ longitude, latitude: 2, point: { x: longitude, y: 2 } });
  app.context.goTo("/walks/w");
  app.context.state.selected = { type: "walk", item: null, walkId: "w", stopIndex: 0, navTarget: stop(1) };
  await app.navigate();
  await app.land();
  assert.equal(app.stage.dataset.mode, "place");
  assert.equal(app.run("placesMapScreen()"), "place:loughton:walkstop:w:0");
  // Reached: the app lets the way go, and the town stays up round the stop.
  app.context.reached = [0];
  app.context.loadedWalkById = () => ({ id: "w", stops: [stop(1), stop(3)] });
  delete app.context.state.selected.navTarget;
  await app.settle();
  assert.equal(app.stage.dataset.mode, "place");
  Object.assign(app.context.state.selected, { stopIndex: 1, navTarget: stop(3) });
  await app.settle();
  assert.deepEqual(app.moved().at(-1), ["visit", { lon: 3, lat: 2, links: [] }]);
  Object.assign(app.context.state.selected, { stopIndex: null, complete: true });
  delete app.context.state.selected.navTarget;
  await app.settle();
  await app.land();
  assert.equal(app.run("nav3d.key"), "");
  assert.equal(app.stage.dataset.mode, "hidden");
});

test("a tree navigated to has its town up, with its own pin, whether it is of the register, the town's or one that was added", async () => {
  const at = { longitude: 1, latitude: 2, point: { x: 1, y: 2 } };
  for (const [type, item, key] of [["tree", { ...at, recordNumber: 7 }, "tree:r7"], ["town-tree", { ...at, id: "l-3" }, "town-tree:l-3"], ["addedtree", { ...at, tag: "a9" }, "addedtree:a9"]]) {
    const app = harness();
    await app.show("/places/loughton/");
    await app.land();
    app.context.goTo("/nearby#tree=r7");
    app.context.state.selected = { type, item };
    app.context.state.selectionTransition = { startedAt: 5 };
    await app.navigate();
    assert.equal(app.run("placesMapScreen()"), `place:loughton:${key}`);
    assert.equal(app.stage.dataset.mode, "place", type);
    assert.equal(app.stage.marked.has("data-pins"), true, type);
    assert.deepEqual(app.moved().at(-1).slice(0, 1), ["visit"], type);
    assert.equal(app.calls.some(([name]) => name === "drop"), false, type);
  }
});

test("a place, a tree or a cow opened from the 2D map is looked at in 3D, and stays on the 2D map once set off for", async () => {
  const item = { id: "inn", findSlug: "inn", longitude: 1, latitude: 2, point: { x: 1, y: 2 } };
  for (const [from, type] of [["/nearby", "landmark"], ["/places/loughton/walks/", "landmark"], ["/places/loughton/walks/", "cow"]]) {
    const app = harness();
    await app.show(from);
    await app.land();
    app.context.goTo("/find/inn/");
    app.context.state.selected = { type, item };
    await app.settle();
    assert.match(app.run("placesMapScreen()"), /^place:loughton:/, `${type} from ${from}`);
    assert.equal(app.calls.some(([name]) => name === "visit"), true);
    app.context.history.state = { ffWalk: true };
    await app.settle();
    assert.equal(app.run("placesMapScreen()"), "none", `${type} from ${from}, set off`);
  }
});

test("a tree opened from the 2D map stays on the 2D map: it has no 3D look", async () => {
  const item = { id: "oak", longitude: 1, latitude: 2, point: { x: 1, y: 2 } };
  for (const [from, type] of [["/nearby", "tree"], ["/places/loughton/walks/", "town-tree"], ["/places/loughton/", "addedtree"]]) {
    const app = harness();
    await app.show(from);
    await app.land();
    app.context.goTo("/find/inn/");
    app.context.state.selected = { type, item };
    await app.settle();
    assert.equal(app.run("placesMapScreen()"), "none", `${type} from ${from}`);
  }
});

test("a cow navigated to has its town up, and the camera goes to the one with her serial number", async () => {
  const app = harness();
  await app.show("/places/loughton/");
  await app.land();
  app.context.cowKey = (cow) => `cow:${cow.serialNo}`;
  app.run(`SELECTION_ROUTES.find((route) => route.type === "cow").toKey = (item) => cowKey(item)`);
  app.context.goTo("/find/inn/");
  app.context.state.selected = { type: "cow", item: { serialNo: "7", longitude: 1, latitude: 2, point: { x: 1, y: 2 } } };
  await app.navigate();
  assert.equal(app.run("placesMapScreen()"), "place:loughton:cow:cow:7");
  assert.equal(app.calls.filter(([name]) => name === "visit").at(-1)[1].cow, "7");
});

test("the pin of a place off the town's land stays over the town until that has fallen into the 2D map", async () => {
  const app = harness();
  await app.show("/places/loughton/pubs/");
  await app.land();
  // It is not on any town's land.
  app.context.onLand = false;
  app.context.townForPoint = () => null;
  app.context.goTo("/find/inn/");
  app.context.state.selected = { type: "landmark", item: { point: { x: 1, y: 2 } } };
  app.context.state.selectionTransition = { startedAt: 5 };
  await app.settle();
  assert.equal(app.stage.dataset.mode, "falling");
  assert.equal(app.run("placesMapPinned()"), false);
  assert.equal(app.stage.marked.has("data-pins"), true);
  assert.equal(app.context.state.selectionTransition.startedAt, null, "it does not fade in at its place: it has been there all along");
  await app.land();
  assert.equal(app.stage.dataset.mode, "hidden");
  assert.equal(app.stage.marked.has("data-pins"), false);
});

test("a building that is one of the places chosen has no pin of its own, and hops", async () => {
  const app = harness();
  app.context.chosen = [{ findSlug: "hall" }, { findSlug: "inn" }];
  await app.show("/places/loughton/");
  await app.land();
  assert.equal(app.calls.some(([name]) => name === "hop"), false);
  await app.show("/places/loughton/pubs/");
  assert.deepEqual(app.calls.filter(([name]) => name === "hop"), [["hop", ["/find/hall/"]]]);
  const markers = app.run(`placesMapPins([{ items: [{ findSlug: "hall" }] }, { items: [{ findSlug: "inn" }] }, { items: [{ findSlug: "hall" }, { findSlug: "inn" }] }])`);
  assert.deepEqual(JSON.parse(JSON.stringify(markers)).map(({ items }) => items.map((item) => item.findSlug)), [["inn"], ["hall", "inn"]]);
});

test("a painted place retains its pointer when its group is opened, until returning home or changing the choice", async () => {
  const app = harness();
  const hall = { id: "hall", findSlug: "hall", longitude: 1, latitude: 2 };
  const inn = { id: "inn", findSlug: "inn", longitude: 3, latitude: 4 };
  const other = { id: "other", findSlug: "other", longitude: 5, latitude: 6 };
  app.map.monuments = () => [{ link: "/find/hall/" }, { link: "/find/other/" }];
  await app.show("/places/loughton/");
  await app.land();
  await app.show("/places/loughton/pubs/");
  app.context.markers = [hall, inn, other].map((item) => ({ items: [item] }));
  const pins = () => Array.from(app.run("placesMapPins(markers)"), ({ items }) => items[0].id);
  assert.deepEqual(pins(), ["inn"], "the overview still lets the paintings stand in for their pins");
  app.context.under = { cluster: { items: [hall, inn] } };
  app.host().pin(50, 60)();
  assert.deepEqual(pins(), ["hall", "inn"], "only the inspected group's painting keeps its pointer");
  app.run('placesMapStrayed("loughton")');
  app.map.home = () => {};
  app.run("placesMapHomePill().go()");
  assert.deepEqual(pins(), ["inn"], "return to town restores the ordinary overview");
  app.host().pin(50, 60)();
  assert.deepEqual(pins(), ["hall", "inn"]);
  await app.show("/places/loughton/nearby/");
  assert.deepEqual(pins(), ["inn"], "changing the choice clears the disclosed group");
});

test("a forest that cannot be made for a reader who has gone on to another screen takes nothing from it", async () => {
  for (const url of ["/places/loughton/", "/nearby"]) {
    const app = harness({ forest: "later" });
    await app.show("/places/");
    await app.show(url);
    app.arrive(new Error("a picture did not arrive"));
    await app.settle();
    await app.land();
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

test("while a finger moves the map the panel is not measured, unless it has changed its size, and it is again once the finger is up", async () => {
  const app = harness();
  await app.show("/places/");
  assert.equal(app.host().insets().bottom, 400);
  app.run("placesMap3d.fingers.add(1)");
  app.context.panel = 60;
  app.run("placesMap3d.measuredAt = -Infinity");
  await app.settle();
  assert.equal(app.host().insets().bottom, 400, "a move of the map lays nothing out");
  // The browser has said that the panel is another size (the ResizeObserver).
  app.run("placesMap3d.measuredAt = 0");
  await app.settle();
  assert.equal(app.host().insets().bottom, 60);
  app.context.panel = 300;
  app.run("placesMap3d.fingers.clear(); placesMap3d.measuredAt = -Infinity");
  await app.settle();
  assert.equal(app.host().insets().bottom, 300);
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
  await app.show("/places/loughton/walks/");
  assert.equal(app.stage.dataset.mode, "falling");
  app.map.covering = true;
  assert.equal(app.run("placesMapCovering()"), true);
  app.context.state.viewport.ty += 50;
  assert.equal(app.run("placesMapCovering()"), false);
});

test("the 2D map is painted without its pins for the way down into it: they come up over the land once most of it has turned into that map", async () => {
  const app = harness();
  app.context.markers = [{ items: [{ id: 1 }], worldPt: { x: 3, y: 4 } }];
  await app.show("/places/loughton/");
  await app.land();
  app.calls.length = 0;
  await app.show("/find/hall/");
  assert.equal(app.stage.dataset.mode, "falling");
  const paints = app.calls.filter(([name]) => name === "paint");
  assert.deepEqual(paints, [["paint", "bare"]], "one picture of it, and none of its pins in that");
  assert.equal(app.calls.findIndex(([name]) => name === "forgetFilterPins") < app.calls.findIndex(([name]) => name === "paint"), true, "filters that changed out of sight have no fade left to show");
  const settled = app.calls.findIndex(([name]) => name === "settleRingFades");
  assert.equal(settled >= 0 && settled < app.calls.findIndex(([name]) => name === "paint"), true, "and what shades the map round a town is as it stays");
  const pins = () => JSON.parse(JSON.stringify(app.run("placesMapLandingPins()")));
  assert.equal(pins(), null, "nothing of them while the land is still painted");
  app.map.melted = 0.6;
  // Each on its place as the 3D camera sees it just then, a little above it and still faint.
  assert.deepEqual(pins().map(({ screenPt }) => screenPt), [{ x: 60, y: 80 }]);
  const drop = app.run("placesMapPinDrop({ x: 400, y: 400 })");
  assert.ok(drop.lift > 0 && drop.alpha < 1);
  await app.land();
  assert.equal(app.run("placesMapBare()"), false, "from the landing on the 2D map draws them itself");
  assert.equal(pins(), null);
  assert.equal(app.stage.marked.has("data-pins"), false);
});

test("a finger or a wheel on the map during the way down is for the 2D map, which is there at once", async () => {
  for (const what of ["pointerdown", "wheel"]) {
    const app = harness();
    await app.show("/places/loughton/");
    await app.land();
    app.uses(what);
    assert.equal(app.calls.some(([name]) => name === "land"), false, "not on the town that is standing");
    await app.show("/find/hall/");
    app.uses(what);
    assert.equal(app.calls.filter(([name]) => name === "land").length, 1);
    app.run("placesMap3d.map.melted = 1; placesMapLandingPins()");
    assert.equal(app.run("placesMapPinDrop({ x: 400, y: 400 })"), null, "with its pins standing");
  }
});

test("without movement there is no way down: the 2D map has its pins from the first", async () => {
  const app = harness({ calm: true });
  await app.show("/places/loughton/");
  await app.land();
  app.calls.length = 0;
  await app.show("/find/hall/");
  assert.deepEqual(app.calls.filter(([name]) => name === "paint")[0], ["paint"]);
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

test("a tap on the pins that a raised town keeps goes by where they were last painted, in CSS pixels", async () => {
  const app = harness();
  await app.show("/places/loughton/nearby/");
  const boxes = () => JSON.parse(JSON.stringify(app.run("placesMapPinBoxes()")));
  assert.deepEqual(boxes(), []);
  app.context.markers = [{ items: [{}], screenPt: { x: 100, y: 200 }, worldPt: {} }, { items: [{}, {}], screenPt: { x: 300, y: 400 }, worldPt: {} }];
  app.run("placesMapPins(markers)");
  assert.deepEqual(boxes(), [{ x: 40, y: 70, w: 20, h: 30 }, { x: 140, y: 170, w: 20, h: 30 }]);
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
  app.map.covering = false;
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

// Search with something found, which is on the 2D map.
const find = (app) => { Object.assign(app.context.state, { searchScreenOpen: true, searchHighlightResults: [{}] }); return app.show("/nearby/search"); };

test("any other way out of a town page fades the 3D map off", async () => {
  const app = harness();
  await app.show("/places/loughton/");
  app.context.state.filterScreenOpen = true;
  await find(app);
  assert.equal(app.stage.dataset.mode, "leaving");
  assert.deepEqual(app.moved().at(-1), ["hide", {}]);
  assert.equal(app.calls.some(([name]) => name === "leave"), false);
  await app.land();
  assert.equal(app.stage.dataset.mode, "hidden");
});

test("Search over a raised town gives the flat results map its own pins and Back raises the same town", async () => {
  for (const url of ["/places/loughton/", "/places/loughton/pubs/"]) {
    const app = harness();
    app.context.markers = [{ items: [{ id: 1 }], worldPt: { x: 1, y: 1 }, screenPt: { x: 0, y: 0 } }];
    await app.show(url);
    await app.land();
    const before = app.moved();
    const pinned = app.run("placesMapPinned()");
    await app.show("/nearby/search");
    assert.equal(app.stage.dataset.mode, "leaving", url);
    await app.land();
    assert.equal(app.stage.dataset.mode, "hidden", url);
    assert.equal(app.run("placesMapPinned()"), false, url);
    await app.show(url);
    await app.land();
    assert.equal(app.run("placesMapPinned()"), pinned, url);
    assert.deepEqual(app.moved().slice(before.length).map(([name]) => name), ["hide", "enter"], url);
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
  app.context.state.filterScreenOpen = true;
  await find(app);
  app.context.state.filterScreenOpen = false;
  await app.show("/places/loughton/");
  await app.land();
  assert.equal(app.stage.dataset.mode, "town");
  assert.deepEqual(app.moved().map(([name]) => name), ["enter", "hide", "enter"]);
});

test("on a town's Nearby tab a place with a painted building has no pin of its own, only in a group, and a tap on that building opens it, to be navigated to in 3D", async () => {
  const app = harness();
  await app.show("/places/loughton/nearby/");
  await app.land();
  const markers = [{ items: [{ findSlug: "hall" }] }, { items: [{ findSlug: "other" }] }, { items: [{ findSlug: "hall" }, { findSlug: "other" }] }];
  app.context.markers = markers;
  assert.deepEqual(app.run("placesMapPins(markers)").map(({ items }) => items.map((item) => item.findSlug).join()), ["other", "hall,other"]);
  app.host().onOpen({ kind: "place", slug: "loughton", link: "/find/hall/" });
  assert.deepEqual(app.calls.filter(([name]) => name === "navigate"), [["navigate", "/find/hall/"]]);
  Object.assign(app.context.state.selected, { item: { id: "hall", findSlug: "hall", longitude: 1, latitude: 2, point: { x: 1, y: 2 } } });
  await app.navigate();
  assert.equal(app.stage.dataset.mode, "place");
  assert.equal(app.moved().at(-1)[0], "visit");
  assert.equal(app.run("placesMap3d.held"), false, "its building is its marker");
});

test("what is tapped on a raised town opens as its own page, and its trees as the town's trees", async () => {
  for (const [what, call, move] of [
    [{ kind: "place", link: "/find/hall/" }, ["navigate", "/find/hall/"], ["drop", { link: "/find/hall/" }]],
    [{ kind: "cow", serial: "C 1" }, ["navigate", "/nearby#cow=C%201"], ["drop", {}]],
    // Their pins come on to the town, which stays where it is.
    [{ kind: "trees" }, ["chip", "/places/loughton/nearby/", "trees"], ["enter", { slug: "loughton", animate: false }]],
  ]) {
    const app = harness();
    await app.show("/places/loughton/");
    await app.land();
    app.host().onOpen({ slug: "loughton", ...what });
    await app.settle();
    assert.deepEqual(app.calls.filter(([name]) => ["haptic", "navigate", "chip"].includes(name)), [["haptic", "select"], call]);
    assert.deepEqual(app.moved().at(-1), move);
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

test("a mistake in the drawing, or turning 3D view off, removes the 3D map", async () => {
  const lost = harness();
  await lost.show("/places/");
  lost.host().onError(new Error("a mistake in the drawing"));
  await lost.settle();
  await lost.land();
  assert.equal(lost.calls.filter(([name]) => name === "destroy").length, 1);
  assert.equal(lost.stage.dataset.mode, "hidden");
  const off = harness();
  await off.show("/places/");
  off.context.setting = false;
  await off.settle();
  await off.land();
  assert.equal(off.calls.filter(([name]) => name === "destroy").length, 1);
  assert.equal(off.stage.dataset.mode, "hidden");
  // Also while only its still picture is there.
  const early = harness({ forest: "later" });
  await early.show("/places/loughton/");
  early.run("placesMapLeave()");
  await early.show("/places/");
  assert.equal(early.stage.dataset.mode, "still");
  early.context.setting = false;
  await early.settle();
  await early.land();
  assert.equal(early.stage.dataset.mode, "hidden");
  assert.equal(early.run("placesMapCovering()"), false);
});

test("a graphics context lost while the page was away is always made again, and the still picture is there meanwhile", async () => {
  const app = harness();
  const lose = () => app.host().onError(Object.assign(new Error("context lost"), { lost: true }));
  const created = () => app.calls.filter(([name]) => name === "create").length;
  await app.show("/places/");
  await app.land();
  for (const times of [2, 3, 4]) {
    app.context.document.visibilityState = "hidden";
    await app.comeBack();
    assert.equal(app.stage.children.length, 1, "the still picture waits under the forest");
    // Some phones only say so once the page is back.
    if (times % 2) lose();
    app.context.document.visibilityState = "visible";
    app.comeBack();
    if (times % 2 === 0) lose();
    assert.equal(app.stage.dataset.mode, "still");
    assert.equal(app.run("placesMapCovering()"), true);
    await app.settle();
    assert.equal(app.stage.dataset.mode, "forest");
    assert.equal(created(), times);
    await app.land();
  }
});

test("a graphics context lost in front of the reader is made again once, and a device that loses that too has the 2D map", async () => {
  const app = harness();
  const lose = async () => { app.host().onError(Object.assign(new Error("context lost"), { lost: true })); await app.settle(); await app.land(); };
  await app.show("/places/");
  await app.land();
  await lose();
  assert.equal(app.stage.dataset.mode, "forest");
  await lose();
  assert.equal(app.stage.dataset.mode, "hidden");
  assert.equal(app.run("placesMapCovering()"), false);
  assert.equal(app.calls.filter(([name]) => name === "create").length, 2);
});

test("the 3D map is kept for ten minutes away, its large pictures given back when the page is left, and made again on return after that", async () => {
  const app = harness();
  await app.show("/places/");
  await app.show("/nearby");
  await app.land();
  // Beside the look at whether to fetch it ahead, which finds that it is there.
  assert.deepEqual([...app.timers.values()].map((timer) => timer.ms).filter((ms) => ms !== 5000), [600000]);
  app.context.document.visibilityState = "hidden";
  await app.comeBack();
  assert.equal(app.calls.filter(([name]) => name === "slim").length, 1);
  app.context.document.visibilityState = "visible";
  await app.show("/places/");
  assert.equal(app.calls.filter(([name]) => name === "create").length, 1);
  await app.show("/nearby");
  await app.wait();
  assert.equal(app.calls.filter(([name]) => name === "destroy").length, 1);
  await app.show("/places/");
  assert.equal(app.calls.filter(([name]) => name === "create").length, 2);
});

test("what the forest begins on is asked for at once, each thing once, and the engine is given those files", async () => {
  const app = harness({ forest: "later" });
  await app.show("/places/");
  const pictures = ["ground/phone", "trees", "cows", "edge/cliff"].map((name) => `./data/places-map/${name}.webp`);
  assert.deepEqual(app.context.downloads.map(({ url }) => url), pictures);
  for (const url of pictures) assert.deepEqual({ ...(await app.host().ahead(url)) }, { of: url });
  // Once: from then on, and for any other, the engine fetches it itself.
  assert.equal(await app.host().ahead(pictures[1]), null);
  assert.equal(await app.host().ahead("./data/places-map/temple.webp"), null);
  await app.show("/nearby");
  await app.show("/places/");
  assert.equal(app.context.downloads.length, pictures.length);
});

test("the words that the forest is growing come after a moment, change when it takes long, and go as it opens", async () => {
  const app = harness({ forest: "later", town: "later" });
  const words = () => app.stage.children.filter((el) => /map-wait-pill/.test(el.className) && !/is-going/.test(el.className)).map((el) => el.children[0].textContent || "");
  app.context.goTo("/places/");
  app.run("placesMapStillUp()");
  assert.deepEqual(words(), [""]);
  await app.settle();
  assert.deepEqual(words(), ["Growing the forest"]);
  await app.wait();
  assert.deepEqual(words(), ["Slow signal, but it's growing. The list of places is ready"]);
  await app.arrive();
  await app.settle();
  assert.equal(app.stage.dataset.mode, "forest");
  assert.deepEqual(words(), []);
});

test("a town's own page says that the town is growing until it is there, at once while its picture has not arrived and after some seconds over that", async () => {
  for (const arrived of [false, true]) {
    const app = harness({ town: "later" });
    const words = () => app.stage.children.filter((el) => /map-wait-pill/.test(el.className) && !/is-going/.test(el.className)).map((el) => el.children[0].textContent || "");
    app.context.goTo("/places/loughton/");
    app.run("placesMapStillUp({ town: 'loughton' })");
    if (arrived) app.run("placesMap3d.still.there = true");
    // The app is at rest, and less than a second has passed.
    await app.settle();
    assert.deepEqual(words(), [arrived ? "" : "Growing Loughton"]);
    await app.wait();
    assert.deepEqual(words(), ["Growing Loughton"]);
    app.arrive();
    await app.settle();
    assert.equal(app.stage.dataset.mode, "town");
    assert.deepEqual(words(), []);
  }
});

test("a forest that is there at once says nothing about waiting", async () => {
  const app = harness();
  app.context.goTo("/places/");
  app.run("placesMapStillUp()");
  // The app draws, and the engine is there, before any time has passed.
  app.run("placesMapDrew()");
  for (let i = 0; i < 20; i += 1) await new Promise((resolve) => setImmediate(resolve));
  assert.equal(app.stage.dataset.mode, "forest");
  assert.deepEqual([...app.timers.values()].map((timer) => timer.ms).filter((ms) => [400, 700, 8000].includes(ms)), []);
});

test("on another screen at rest it is fetched ahead once, with little urgency, and only what the device has not kept", async () => {
  const app = harness();
  app.context.PlacesMap3d = undefined;
  app.context.kept = ["/data/places-map/trees.webp"];
  await app.show("/nearby");
  assert.equal(app.context.downloads.length, 0);
  await app.wait();
  for (let i = 0; i < 60; i += 1) await new Promise((resolve) => setImmediate(resolve));
  const urls = app.context.downloads.map(({ url }) => url);
  assert.deepEqual(urls, ["js/places-map-3d.js", "./data/places-map/still/land-phone-light.webp", "./data/places-map/ground/phone.webp", "./data/places-map/cows.webp", "./data/places-map/edge/cliff.webp"]);
  assert.ok(app.context.downloads.every(({ priority }) => priority === "low"));
  await app.wait();
  for (let i = 0; i < 60; i += 1) await new Promise((resolve) => setImmediate(resolve));
  assert.equal(app.context.downloads.length, urls.length);
});

for (const [why, options, set] of [
  ["a reader who saves data", { saveData: true }, () => {}],
  ["a slow connection", {}, (app) => { app.context.navigator.connection.effectiveType = "3g"; }],
  ["no signal", {}, (app) => { app.context.navigator.onLine = false; }],
  ["a page in the background", {}, (app) => { app.context.document.visibilityState = "hidden"; }],
  ["3D view turned off", { setting: false }, () => {}],
  ["a device without real 3D", { renderer: "SwiftShader" }, () => {}],
]) {
  test(`nothing is fetched ahead with ${why}`, async () => {
    const app = harness(options);
    set(app);
    await app.show("/nearby");
    await app.wait();
    for (let i = 0; i < 30; i += 1) await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(app.context.downloads, []);
  });
}

// Five minutes with the app open and drawing its map, in steps of five seconds: how often the 3D map had the phone woken.
const minutes = async (app, each = () => {}) => {
  let woken = 0;
  for (let i = 0; i < 60; i += 1) {
    woken += app.timers.size;
    await app.wait();
    app.run("placesMapDrew()");
    each(i);
    await tick();
  }
  return woken + app.timers.size;
};

for (const [why, options, most] of [
  ["on a device without WebGL", { webgl2: false }, 1],
  ["on a device without real 3D", { renderer: "Google SwiftShader" }, 1],
  ["with data saving on", { saveData: true }, 0],
  ["with 3D view turned off", { setting: false }, 0],
]) {
  test(`${why} the 3D map never wakes the app again while it is open`, async () => {
    const app = harness(options);
    await app.show("/nearby");
    const woken = await minutes(app, (i) => { if (i % 10 === 0) app.context.goTo(i % 20 ? "/nearby" : "/find/hall/"); });
    assert.ok(woken <= most, `${woken} times in five minutes`);
    assert.deepEqual(app.context.downloads, []);
  });
}

test("a script that does not arrive is asked for once, and once more when the signal is back", async () => {
  const app = harness();
  app.context.PlacesMap3d = undefined;
  let asked = 0;
  app.context.document.head.appendChild = (el) => {
    if (el.rel === "preload") return;
    asked += 1;
    el.parent = { children: [el] };
    queueMicrotask(() => el.onerror());
  };
  // The early request of a page that opens on Places, which has failed before the app is there to ask.
  app.context.goTo("/places/");
  app.run("placesMapAsk()");
  for (let i = 0; i < 6; i += 1) await tick();
  assert.equal(asked, 1);
  await app.settle();
  await app.land();
  await app.show("/places/loughton/");
  await app.show("/places/");
  assert.equal(asked, 1);
  assert.equal(app.stage.dataset.mode, "hidden");
  // Nothing stands in for a map that is not coming.
  assert.equal(app.stage.children.length, 0);
  app.uses("online");
  await app.settle();
  assert.equal(asked, 2);
});

// A page whose requests for the engine's script are held for the test to answer, on a clock that the test moves.
function noEngine() {
  const app = harness();
  const engine = app.context.PlacesMap3d;
  app.context.PlacesMap3d = undefined;
  const asked = [];
  let now = 1000;
  app.context.performance = { now: () => now, getEntriesByType: () => [] };
  app.context.document.head.appendChild = (el) => {
    if (el.rel === "preload") return;
    asked.push(el);
    el.parent = { children: [el] };
  };
  const answer = async (how) => {
    if (how === "engine") app.context.PlacesMap3d = engine;
    asked.at(-1)[how === "nothing" ? "onerror" : "onload"]();
    await app.settle();
  };
  // Neither a still picture nor the pill: the 2D map alone.
  const flat = () => assert.deepEqual([app.stage.children.length, app.stage.dataset.mode], [0, "hidden"]);
  // Long enough for what is going to be gone.
  const gone = async () => { await app.wait(); await app.settle(); await app.land(); };
  return { app, asked, answer, flat, gone, later: (ms) => { now += ms; } };
}

for (const [why, how] of [["did not arrive", "nothing"], ["was a sign-in page", "page"]]) {
  test(`where the 3D map's script ${why}, every screen is the 2D map at once, and it is asked for again no sooner than 30 seconds later`, async () => {
    const { app, asked, answer, flat, gone, later } = noEngine();
    await app.show("/places/");
    assert.equal(app.stage.dataset.mode, "still");
    await answer(how);
    await gone();
    flat();
    later(29000);
    for (const url of ["/places/loughton/", "/places/", "/nearby", "/places/epping/"]) {
      await app.show(url);
      await gone();
      flat();
    }
    assert.equal(asked.length, 1);
    later(2000);
    await app.show("/places/");
    assert.equal(asked.length, 2);
    flat();
    await answer("engine");
    await app.show("/places/loughton/");
    assert.equal(app.moved().at(-1)[0], "enter");
  });
}

test("a script of the 3D map that is too slow leaves every screen on the 2D map until it comes, and is used from the next screen on", async () => {
  const { app, asked, answer, flat, gone, later } = noEngine();
  await app.show("/places/");
  await gone();
  flat();
  later(60000);
  for (const url of ["/places/loughton/", "/places/"]) {
    await app.show(url);
    await gone();
    flat();
  }
  // The request is still on its way: it is not made a second time.
  assert.equal(asked.length, 1);
  await answer("engine");
  flat();
  await app.show("/places/loughton/");
  assert.equal(app.moved().at(-1)[0], "enter");
});

test("once what Places begins on has been fetched ahead, the app is not woken for it again", async () => {
  const app = harness();
  app.context.PlacesMap3d = undefined;
  await app.show("/nearby");
  await app.wait();
  for (let i = 0; i < 60; i += 1) await tick();
  assert.ok(app.context.downloads.length > 4);
  assert.equal(await minutes(app, (i) => app.context.goTo(i % 2 ? "/nearby" : "/find/hall/")), 0);
  // Coming back to the page sets the one timer that has always taken away the still picture under the forest.
  await app.comeBack();
  app.uses("online");
  assert.equal(app.timers.size, 1);
});

for (const [why, set, passes, others = 0] of [
  ["the signal was gone, once it is back", (app) => { app.context.navigator.onLine = false; }, (app) => { app.context.navigator.onLine = true; app.uses("online"); }],
  ["the page was in the background, once it is in view", (app) => { app.context.document.visibilityState = "hidden"; }, async (app) => { app.context.document.visibilityState = "visible"; await app.comeBack(); }, 1],
  ["the connection was slow, once another screen has opened", (app) => { app.context.navigator.connection.effectiveType = "3g"; }, async (app) => { app.context.navigator.connection.effectiveType = "4g"; await app.show("/find/hall/"); }],
  ["a finger was down, once it is up", (app) => { app.run("placesMap3d.fingers.add(1)"); }, (app) => { app.run("placesMap3d.fingers.clear()"); app.uses("pointerup"); }],
  ["the map was moving, once it has come to rest", (app) => { app.context.state.viewportAnimationFrame = 7; }, (app) => { app.context.state.viewportAnimationFrame = null; app.run("placesMapDrew()"); }],
]) {
  test(`where ${why}, it is fetched ahead five seconds later, and until then nothing looks for it`, async () => {
    const app = harness();
    app.context.PlacesMap3d = undefined;
    set(app);
    await app.show("/nearby");
    assert.ok(await minutes(app) <= 1);
    assert.deepEqual(app.context.downloads, []);
    await passes(app);
    assert.deepEqual([...app.timers.values()].map(({ ms }) => ms), Array(1 + others).fill(5000));
    await app.wait();
    for (let i = 0; i < 60; i += 1) await tick();
    assert.equal(app.context.downloads.length, 6);
  });
}

test("a tap on the still picture opens the town it is on, and one beside the forest opens nothing", async () => {
  const app = harness({ forest: "later" });
  await app.show("/places/loughton/");
  app.run("placesMapLeave()");
  await app.show("/places/");
  const [still] = app.stage.children;
  const at = JSON.parse(app.run("JSON.stringify(placesMapStillTown(placesMap3d.still, 'epping'))"));
  still.runs.click({ clientX: 2, clientY: 2 });
  assert.deepEqual(app.calls.filter(([name]) => name === "chooseTown"), []);
  still.runs.click({ clientX: at.x + 4, clientY: at.y - 6 });
  assert.deepEqual(app.calls.filter(([name]) => name === "chooseTown"), [["chooseTown", "epping"]]);
});

test("the engine is told where the panel is, and the live camera, in CSS pixels", async () => {
  const app = harness();
  await app.show("/places/");
  assert.deepEqual({ ...app.host().viewport() }, { scale: 100, tx: 10, ty: 20 });
  assert.deepEqual({ ...app.host().insets() }, { left: 0, top: 0, right: 0, bottom: 400 });
  assert.equal(app.host().you(), null);
});

// ---------- the herds: the engine's own herds, run without a browser ----------
const { engine } = require("../scripts/build-places-map.js");
const ROOT = path.join(__dirname, "..");
// The feed as it was on 25 December 2026, when it gave no serial numbers: where each collar was, and the four pastures.
const COLLARS = [[0.07369,51.63929],[0.07369,51.63933],[0.0738,51.63948],[-0.14226,51.65094],[-0.14193,51.651],[-0.18577,51.66621],[-0.18572,51.66621],[-0.1857,51.66623],[-0.18567,51.66621],[-0.18549,51.66605],[-0.18548,51.66617],[-0.18544,51.66603],[-0.18373,51.66722],[-0.18347,51.66697],[-0.18325,51.6669],[0.07403,51.69074],[0.07404,51.6908],[0.0742,51.69085],[0.07451,51.69105],[0.07464,51.69101],[0.07465,51.69102],[0.07475,51.69094],[0.07495,51.69058],[0.07503,51.69068],[0.07506,51.6909],[0.07507,51.69095],[0.07508,51.69069],[0.07508,51.69028],[0.07519,51.6904],[0.0752,51.6904],[0.07521,51.69078],[0.07521,51.69093],[0.07526,51.69051],[0.07527,51.69089],[0.07529,51.69063],[0.0753,51.69074],[0.07537,51.69054],[0.07542,51.69028],[0.07549,51.6903],[0.07552,51.69046]];
const FEED = {
  cows: COLLARS.map(([lon, lat]) => ({ lon, lat, serial: `@${lat},${lon}` })),
  pastures: JSON.parse(fs.readFileSync(path.join(ROOT, "places-map/data/grazing-areas.json"), "utf8")).map((ring, id) => ({ id, geometry: { type: "Polygon", coordinates: [ring] } })),
};
let made = null;
const land = () => (made ||= (async () => {
  const [{ buildWorld }, { meadows }, { herds, herdLife }, { unpack }] = await Promise.all(["world.js", "meadows.js", "cows.js", "detail.js"].map(engine));
  const W = buildWorld();
  const files = new Map();
  const file = (slug) => {
    if (!files.has(slug)) files.set(slug, unpack(Uint8Array.from(fs.readFileSync(path.join(ROOT, `data/places-map/towns/${slug}.bin`))).buffer));
    return files.get(slug);
  };
  const { clearing } = meadows(W);
  const placed = (cows, pastures) => herds(cows, pastures).filter(clearing).map((h) => Object.assign(h, { life: herdLife(h, (a, b) => Math.abs(Math.sin(a * 12.9898 + b * 78.233) * 43758.5453) % 1) }));
  return { W, file, placed };
})());
const toMap = ([lon, lat]) => [(lon - 0.035) * Math.cos((51.65 * Math.PI) / 180) * 1000, (51.64 - lat) * 1000];
const within = ([x, y], p) => p.reduce((c, [a, b], i) => { const [d, e] = p[(i + 1) % p.length]; return b > y !== e > y && x < ((d - a) * (y - b)) / (e - b) + a ? !c : c; }, false);
const from = ([x, y], p) => Math.min(...p.slice(1).map((b, k) => {
  const a = p[k];
  const d = [b[0] - a[0], b[1] - a[1]];
  const u = Math.max(0, Math.min(1, ((x - a[0]) * d[0] + (y - a[1]) * d[1]) / (d[0] ** 2 + d[1] ** 2 || 1)));
  return Math.hypot(a[0] + d[0] * u - x, a[1] + d[1] * u - y);
}));
// Everything in a town that no cow may stand on, as it really is, with a name for it: only what is near these places.
function inTheWay({ W, file }, slug, [x, y], reach) {
  const { homes: h, shapes, ways, areas } = file(slug);
  const near = (p) => p.some((q) => Math.hypot(q[0] - x, q[1] - y) < reach) || within([x, y], p);
  const houses = [...Array.from({ length: h.n }, (_, i) => [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => {
    const [c, s] = [Math.cos(h.an[i]), Math.sin(h.an[i])];
    return [h.x[i] + (c * a * h.long[i] - s * b * h.short[i]) / 2, h.y[i] + (s * a * h.long[i] + c * b * h.short[i]) / 2];
  })), ...shapes.map((o) => o.p)].filter(near);
  // half as wide as each kind of way really is: the first six are streets, then paths, then streams
  const wide = [0.135, 0.068, 0.058, 0.05, 0.038, 0.02, 0, 0.011];
  const streets = ways.filter((w) => w.kind !== 6 && near(w.p)).map((w) => ({ what: w.kind === 7 ? "a stream" : "a street", p: w.p, wide: wide[w.kind] }));
  const woods = areas.filter((a) => a.kind === 10 && near(a.p)).map((a) => a.p);
  const rails = W.routes.map((r) => r.p.filter((q) => Math.hypot(q[0] - x, q[1] - y) < reach + 3)).filter((p) => p.length > 1);
  const housed = (at) => houses.some((p) => within(at, p));
  const on = (at) => (housed(at) ? "a house" : streets.find((w) => from(at, w.p) < w.wide)?.what || (woods.some((p) => within(at, p)) && "a wood") || (rails.some((p) => from(at, p) < 1) && "the railway") || (W.inWater(...at, 0) && "water") || (!W.townOf(at) && "nothing") || "");
  return { on, housed };
}

test("cows stay on the open ground of their own pasture and hide no house, through minutes of grazing and a few frights", async () => {
  const world = await land();
  const herds = world.placed(FEED.cows, FEED.pastures);
  assert.deepEqual(herds.map((h) => [h.town.slug, h.serials.length]), [["loughton", 3], ["high-beach", 25]]);
  const [byTheRoding, offTheLand] = FEED.pastures.map((p) => p.geometry.coordinates[0].map(toMap)).filter((p) => p[0][0] > 0);
  for (const h of herds) {
    const { on, housed } = inTheWay(world, h.town.slug, h.q, 6);
    const fields = world.file(h.town.slug).areas.filter((a) => [0, 1, 5, 14].includes(a.kind)).map((a) => a.p);
    // The other herd's pasture lies just off the land, so it has the nearest open field, within 1.6 km.
    const inField = h.town.slug === "loughton" ? (at) => within(at, byTheRoding) : (at) => fields.some((p) => within(at, p)) && from(at, [...offTheLand, offTheLand[0]]) < 14.4;
    const been = h.life.cows.map(() => new Set());
    let ran = 0;
    // five minutes, seen from all of the forest, then from nearer and nearer, and from far off again
    for (let i = 0; i < 6000; i += 1) {
      if (i % 700 === 350) h.life.startle([h.q[0] + (i % 3) - 1, h.q[1] + (i % 5) / 2 - 1], true);
      const size = [1, 1, 0.76, 0.3, 0.05, 1][Math.floor(i / 1000)];
      h.life.step(0.05, -0.3, size);
      ran += h.life.cows.some((c) => c.do === "run");
      if (i % 5) continue;
      h.life.cows.forEach((c, k) => {
        const at = [...c.q];
        been[k].add(at.map((v) => v.toFixed(1)).join());
        assert.equal(on(at), "", `${h.town.slug}: cow ${k} is on ${on(at)} at ${at}, after ${i / 20} s`);
        assert.ok(inField(at), `${h.town.slug}: cow ${k} has left her field at ${at}`);
        if (!h.life.there(c, size)) return;
        // What her picture is in front of: up the view from her feet, as wide as she is. The view is turned by 0.3.
        const high = 2.35 * c.k * h.size * size;
        for (const up of [0.2, 0.5, 0.8]) for (const side of [-0.5, 0, 0.5]) {
          const [u, v] = [side * high, -up * high];
          const behind = [at[0] + u * Math.cos(0.3) - v * Math.sin(0.3), at[1] + u * Math.sin(0.3) + v * Math.cos(0.3)];
          assert.ok(!housed(behind), `${h.town.slug}: cow ${k} at ${at} hides a house at ${behind}`);
        }
      });
    }
    assert.ok(ran > 5, `${h.town.slug}: they run from a fright`);
    assert.ok(been.filter((spots) => spots.size > 8).length >= Math.min(3, h.n), `${h.town.slug}: they wander`);
  }
});

test("three to five cows of a herd are seen from far off, each clear of the next, and more from nearer", async () => {
  const { placed } = await land();
  for (const [cows, pastures] of [[FEED.cows, FEED.pastures], [[], []]]) {
    for (const h of placed(cows, pastures)) {
      const seen = (size) => h.life.cows.filter((c) => h.life.there(c, size) > 0.5);
      assert.ok(seen(1).length >= Math.min(h.n, 3) && seen(1).length <= 5, `${h.town.slug}: ${seen(1).length} from far off`);
      assert.ok(seen(0.05).length === h.life.cows.length && seen(0.05).length <= 12);
      if (h.n > 6) assert.ok(seen(0.7).length > seen(1).length, "more of a large herd with one town in view");
      for (const size of [1, 0.76, 0.4]) {
        h.life.draw(size);
        const across = 2.35 * h.size * size;
        // With all of the forest in view no two lie over each other: one is a cow's length from the next, or most of her height above it.
        const [long, high] = size === 1 ? [1.18, 0.66] : [0.9, 0.405];
        for (const a of seen(size)) for (const b of seen(size)) if (a !== b) assert.ok(Math.hypot((a.q[0] - b.q[0]) / (across * long), (a.q[1] - b.q[1]) / (across * high)) > 1, `${h.town.slug}: two cows at ${a.q} and ${b.q}, ${across} long`);
      }
    }
  }
});

// How much of each cow there is from one moment to the next, `size` as large as she is drawn, and `is`: whether the herd is in view.
const grazing = (h) => (seconds, size, is = true, dt = 0.02) => {
  const out = [];
  for (let t = 0; t < seconds; t += dt || 0.02) {
    h.life.step(dt, -0.3, size);
    h.life.sight(is);
    out.push(h.life.cows.map((c) => h.life.there(c, size)));
  }
  return out;
};

test("the cows spring up from the ground one shortly after the other as they come into view, with a bounce", async () => {
  const [h] = (await land()).placed([], []);
  const go = grazing(h);
  assert.ok(go(1, 0.05, false).flat().every((v) => v === 0), "none before that");
  const film = go(4, 0.05);
  const cows = h.life.cows.map((_, i) => film.map((all) => all[i]));
  assert.ok(cows.every((c) => c[0] < 0.05 && c.at(-1) === 1), "each comes up from nothing, and stands there whole");
  for (const c of cows) assert.ok(Math.max(...c) > 1.15 && Math.max(...c) < 1.45 && Math.min(...c.slice(c.indexOf(Math.max(...c)))) < 0.97, "over her size and back under it");
  const up = cows.map((c) => c.findIndex((v) => v > 0.5)).sort((a, b) => a - b);
  for (const [i, at] of up.entries()) if (i) assert.ok(at - up[i - 1] >= 4, `one after the other: ${up}`);
});

test("cows that are there stay as the camera moves a little, and come up again only after they have been out of view", async () => {
  const [h] = (await land()).placed([], []);
  const go = grazing(h);
  go(4, 0.05);
  const whole = (film) => film.every((all) => all.every((v) => v === 1));
  assert.ok(whole([...go(1, 0.05, null), ...go(1, 0.06), ...go(0.5, 0.05, null), ...go(1, 0.05)]));
  // From further off there is only room for the first of them: the others sink back.
  const [first, last] = [go(1, 1)[0], go(1, 1).at(-1)];
  assert.ok(last.filter((v) => v === 1).length >= 3 && last.filter((v) => v === 0).length > 0 && first.every((v) => v > 0.9), `${last}`);
  go(0.1, 0.05, false);
  assert.ok(go(4, 0.05)[0].every((v) => v < 0.05));
  // A herd that the camera rests with at the very edge of the screen is not left out.
  go(0.1, 0.05, false);
  assert.ok(whole([go(5, 0.05, null).at(-1)]));
});

test("with reduced motion, or with the movement stopped, the cows are simply there", async () => {
  const [h] = (await land()).placed([], []);
  h.life.draw(0.05);
  h.life.sight(true);
  assert.ok(h.life.cows.every((c) => h.life.there(c, 0.05) === 1));
  const [other] = (await land()).placed([], []);
  grazing(other)(1, 0.05, false);
  assert.ok(grazing(other)(0.2, 0.05, true, 0).at(-1).every((v) => v === 1));
});

test("what comes onto the map later springs up once it is well inside the screen, and anew only after it was well outside it", async () => {
  const { sighted } = await engine("opening.js");
  const on = (x, y) => sighted([x, y], { w: 400, h: 600 });
  assert.deepEqual([on(200, 300), on(5, 300), on(-20, 300), on(-90, 300), on(200, 720), sighted(null, { w: 400, h: 600 })], [true, null, null, false, false, false]);
});

test("a herd is the collars in a pasture: one that is in none, or far from the land, is not on the map, and with no collars there are cows that open nothing", async () => {
  const { placed } = await land();
  const stray = { lon: 0.05, lat: 51.66, serial: "7" };
  assert.deepEqual(placed([stray], FEED.pastures), []);
  assert.deepEqual(placed([{ lon: -0.142, lat: 51.651, serial: "8" }], FEED.pastures), []);
  // 200 m from the edge of the one by the Roding
  assert.deepEqual(placed([stray, { lon: 0.0835, lat: 51.6398, serial: "9" }], FEED.pastures).map((h) => [h.town.slug, h.serials]), [["loughton", ["9"]]]);
  assert.deepEqual(placed([], []).map((h) => [h.town.slug, h.serials.length]), [["loughton", 0], ["high-beach", 0]]);
  assert.ok(placed([], []).every((h) => h.life.cows.every((c) => c.serial === null)));
});

test("a pasture the map has never seen before works the same way", async () => {
  const { W, file, placed } = await land();
  // The feed moves the one by the Roding 150 m to the east.
  const moved = FEED.pastures[1].geometry.coordinates[0].map(([lon, lat]) => [lon + 0.0022, lat]);
  const [h] = placed([{ lon: 0.0765, lat: 51.6398, serial: "1" }], [{ geometry: { type: "MultiPolygon", coordinates: [[moved]] } }]);
  assert.equal(h.town.slug, "loughton");
  const { on } = inTheWay({ W, file }, "loughton", h.q, 6);
  for (let i = 0; i < 2000; i += 1) {
    h.life.step(0.05, -0.3, 1);
    for (const c of h.life.cows) assert.ok(within(c.q, moved.map(toMap)) && !/house|street|railway|water/.test(on(c.q)), `on ${on(c.q)} at ${c.q}`);
  }
});

test("the engine is given the pastures next to the cows, and a cow with no serial number is known by where she stands", async () => {
  const app = harness();
  app.context.state.cows = [{ longitude: 0.0737, latitude: 51.6393, serialNo: 12 }, { longitude: 0.07505572, latitude: 51.69089874 }];
  app.context.state.cowPastures = FEED.pastures;
  await app.show("/places/");
  assert.deepEqual(JSON.parse(JSON.stringify(app.host().cows())), [{ lon: 0.0737, lat: 51.6393, serial: "12" }, { lon: 0.07505572, lat: 51.69089874, serial: "@51.69090,0.07506" }]);
  assert.deepEqual(app.host().pastures(), FEED.pastures);
});

test("what a tap on a town and on its trees asks for is worked out ahead, a little at a time: not under a finger or a moving map, and once for each screen", async () => {
  const app = harness();
  const asked = [];
  // Every look at the clock is a ms later, so that a piece is a few steps long.
  let ms = 0;
  app.context.performance = { now: () => (ms += 1) };
  app.map.lens = { moving: false };
  Object.assign(app.context.state, { trees: Array.from({ length: 30 }, (_, i) => ({ tree: i })), landmarks: Array.from({ length: 30 }, (_, i) => ({ place: i })) });
  Object.assign(app.context, {
    placeLabelFilterKey: ({ place }) => { asked.push(`place ${place}`); },
    townForPoint: () => null,
    townPlacesIndex: () => { asked.push("index"); },
    townVeteranWork: function* work({ slug }) { yield; asked.push(`trees of ${slug}`); },
    townVeterans: () => app.context.state.trees,
    communityTreeHighValue: ({ tree }) => { asked.push(`tree ${tree}`); },
  });
  const places = [...Array.from({ length: 30 }, (_, i) => `place ${i}`), "index"];
  // One piece of it, and nothing else that waits.
  const piece = () => {
    const [id, timer] = [...app.timers].find(([, { ms: after }]) => after === 30);
    app.timers.delete(id);
    const before = asked.length;
    timer.run();
    return asked.length - before;
  };
  const all = () => { while ([...app.timers.values()].some(({ ms: after }) => after === 30)) assert.ok(piece() <= 6); return asked.splice(0); };
  await app.show("/places/");
  await app.land();
  app.run("placesMapSync()");
  assert.ok(piece() > 0);
  app.run("placesMap3d.fingers.add(1)");
  assert.equal(piece(), 0, "under a finger");
  app.run("placesMap3d.fingers.clear()");
  app.map.lens.moving = true;
  assert.equal(piece(), 0, "while the map moves");
  app.map.lens.moving = false;
  assert.deepEqual(all(), places);
  app.run("placesMapSync()");
  assert.deepEqual(all(), [], "once");
  app.context.chooseTown("loughton");
  await app.settle();
  await app.land();
  app.run("placesMapSync()");
  assert.deepEqual(all(), [...places, "trees of loughton", ...Array.from({ length: 30 }, (_, i) => `tree ${i}`)]);
});

/* ---------- the bushes at the foot of the painted buildings (places-map/src/bushes.js) ---------- */
test("every painted building stands in bushes, no two alike, always the same, low and clear of the door", async () => {
  const { engine } = require("../scripts/build-places-map.js");
  const [{ bushesOf }, { MARKS }] = await Promise.all([engine("bushes.js"), engine("monuments.js")]);
  const painted = require("../places-map/data/bushes.json");
  const all = MARKS.filter((m) => painted[m.id]).map((m) => ({ m, list: bushesOf(m) }));
  assert.deepEqual(all.map(({ list }) => list), all.map(({ m }) => bushesOf(m)), "a building has other bushes the next time");
  for (const { m, list } of all) {
    const small = ["statue", "obelisk"].includes(m.k);
    assert.ok(list.length >= (small || m.k === "station" ? 1 : 3) && list.length <= (small ? 2 : 5), `${m.id}: ${list.length} bushes`);
    if (!small && m.k !== "station") assert.ok(list.some((b) => b.x < 0) && list.some((b) => b.x > 0) && list.some((b) => b.back), `${m.id}: not on both sides and behind`);
  }
  assert.equal(new Set(all.map(({ list }) => JSON.stringify(list))).size, all.length, "two look alike");
  for (const { m, list } of all) {
    if (m.k === "station") assert.ok(list.every((b) => b.back), "bushes on the platform side");
    if (["statue", "obelisk"].includes(m.k)) assert.ok(list.length <= 1 && list.every((b) => b.h <= 0.1), m.id);
    for (const b of list) {
      const [, , , , doorFrom, doorTo, shape] = painted[m.id];
      assert.ok(b.h <= 0.2 && b.h > 0.05, `${m.id}: a bush ${b.h} of its height`);
      assert.ok(b.y >= 0 && b.y < 0.14, `${m.id}: a bush not at its foot`);
      assert.ok(Math.abs(b.x) <= 0.55, `${m.id}: a bush away from it`);
      /* as wide as it is painted, in parts of the building's width */
      const half = (b.h * [1.074, 1.984, 0.911][b.kind]) / shape / 2;
      if (!b.back && !["statue", "obelisk"].includes(m.k)) assert.ok(b.x + 0.5 + half <= doorFrom + 0.001 || b.x + 0.5 - half >= doorTo - 0.001, `${m.id}: a bush before the door`);
      if (b.kind === 2) assert.ok(b.back, `${m.id}: the tall bush stands behind`);
    }
  }
});

test("when a building bounces each of its bushes moves for itself, never much smaller than it was, and all come to rest", async () => {
  const { engine } = require("../scripts/build-places-map.js");
  const [{ bushesOf, stirring }, { MARKS }] = await Promise.all([engine("bushes.js"), engine("monuments.js")]);
  const list = bushesOf(MARKS.find((m) => m.id === "church-buckhurst-hill") || MARKS.find((m) => m.k === "church"));
  const bushes = stirring(list);
  bushes.step(1, 0);
  let early, last;
  for (let i = 1; i <= 120; i++) {
    last = bushes.step(1.25, 1 / 60);
    for (const [wide, tall] of last.sizes) assert.ok(tall >= 0.86 && wide >= 0.95 && tall <= 1.28 && wide <= 1.1, `${wide} by ${tall}`);
    if (i === 9) early = structuredClone(last.sizes);
  }
  const talls = early.map(([, tall]) => tall);
  assert.ok(Math.max(...talls) - Math.min(...talls) > 0.02, `at 150 ms they move as one: ${talls}`);
  assert.deepEqual(last.sizes, list.map(() => [1, 1]), "not at rest");
  assert.equal(last.moving, 0);
  /* at rest nothing is said to have changed, so nothing is sent to be drawn again; the next bounce moves them */
  assert.equal(bushes.step(1.25, 1 / 60).changed, false);
  bushes.step(1.5, 1 / 60);
  assert.equal(bushes.step(1.5, 0.1).changed, true);
});

test("Loughton station is at its full size with its town raised, as tall as a town pub like the other stations", async () => {
  const [{ MAIN }, { MARKS }, { footing }] = await Promise.all([engine("stature.js"), engine("monuments.js"), engine("beside.js")]);
  const station = MARKS.find((mark) => mark.id === "station-loughton");
  assert.ok(Math.abs(station.high - MAIN.pub.high * 0.7) < 0.01);
  assert.equal(station.small, undefined, "it is not made smaller with its town in view or from nearer");
  // What stands behind it is told where its foot is, how large it is and which side is away from the line.
  const rails = { near: [{ n: "main", off: [1, 0] }] };
  assert.deepEqual(footing({ q: [2, 3], W: 4, H: 2, size: 0.5, pop: 1, along: "main", rails }), { at: [2, 3], half: 1, high: 1, away: [1, 0] });
});

/* ---------- tilting the phone (js/places-map-sway.js) ---------- */
// With the Nearby map's own pitch curve and spring (js/tilt.js), and the numbers they go by (js/app.js).
const sway = () => {
  const read = (file) => fs.readFileSync(path.join(__dirname, "..", "js", file), "utf8");
  const context = { Math, state: { map3dEnabled: false, tiltTuning: {} } };
  const numbers = read("app.js").split("\n").filter((line) => /^const TILT_\w+ = [\d./ ]+;/.test(line)).join("\n");
  require("node:vm").runInNewContext([numbers, read("tilt.js"), read("places-map-sway.js"), "this.api = { placesMapSwayer, placesMapSwayAxes, tiltLiftShare };"].join("\n;"), context);
  return context.api;
};
const held = (swayer, seconds, how = "on") => {
  let out;
  for (let i = 0; i < seconds * 60; i += 1) out = swayer.step(1 / 60, how);
  return Array.from(out);
};

test("a turn of the phone turns the picture smoothly, never past 10 degrees, and the way the phone is held becomes the middle", () => {
  const swayer = sway().placesMapSwayer();
  swayer.read(0, null);
  assert.deepEqual(held(swayer, 1), [0, null, false]);
  swayer.read(8, null);
  const first = swayer.step(1 / 60, "on")[0];
  assert.ok(first > 0 && first < 0.5, `it starts gently: ${first}`);
  const turned = held(swayer, 0.7)[0];
  assert.ok(turned > 2 && turned < 4, `${turned}`);
  assert.deepEqual(held(swayer, 20), [0, null, false], "held like that, it is the middle");
  swayer.read(-32, null);
  let most = 0;
  for (let i = 0; i < 90; i += 1) most = Math.min(most, swayer.step(1 / 60, "on")[0]);
  assert.ok(most >= -10 && most < -7, `${most}`);
});

test("a turn smaller than the sensor's noise does nothing, a finger holds the picture, and a move takes it back to 0", () => {
  const swayer = sway().placesMapSwayer();
  swayer.read(0, 45);
  held(swayer, 3);
  assert.equal(swayer.read(0.3, 45), false);
  assert.equal(held(swayer, 1)[2], false);
  swayer.read(15, 45);
  const [turned, lifted] = held(swayer, 0.5);
  swayer.read(-15, 5);
  assert.deepEqual(held(swayer, 1, "hold"), [turned, lifted, false]);
  assert.ok(Math.abs(held(swayer, 0.05)[0] - turned) < 0.2, "no jump as the finger lifts");
  assert.equal(held(swayer, 3, "off")[0], 0);
});

test("the phone's pitch is followed from the usual view down to lying flat, by the Nearby map's thresholds and curve", () => {
  const { placesMapSwayer, tiltLiftShare } = sway();
  assert.deepEqual([tiltLiftShare(0), tiltLiftShare(12), tiltLiftShare(66), tiltLiftShare(85)], [0, 0, 1, 1]);
  const swayer = placesMapSwayer();
  assert.equal(swayer.read(0, 0), true);
  assert.equal(swayer.step(0, "on")[1], 1, "no jump as the sensor starts");
  assert.equal(held(swayer, 3)[1], 0, "laid flat");
  swayer.read(0, 30);
  const [, half, moving] = held(swayer, 3);
  assert.ok(half > 0.1 && half < 0.9 && !moving, `${half}`);
  assert.equal(half, tiltLiftShare(30));
  swayer.read(0, 75);
  assert.equal(held(swayer, 3)[1], 1);
});

test("a tilt is taken as the screen is looked at, whichever way up it is", () => {
  const { placesMapSwayAxes } = sway();
  const at = (angle) => Array.from(placesMapSwayAxes(30, 10, angle));
  assert.deepEqual([at(0), at(90), at(180), at(-90)], [[10, 30], [30, -10], [-10, -30], [-30, 10]]);
});

test("You comes up from behind a painted pub that is put up while it stands there", async () => {
  const T = await import("three");
  const { youMarker } = await import("../places-map/src/you.js");
  // A page that paints nothing: the marker's pictures are of no account here.
  const paint = new Proxy({}, { get: () => () => ({ addColorStop() {} }), set: () => true });
  const was = [globalThis.document, globalThis.Path2D];
  globalThis.document = { createElement: () => ({ getContext: () => paint }) };
  globalThis.Path2D = class { moveTo() {} bezierCurveTo() {} arcTo() {} lineTo() {} closePath() {} };
  try {
    const cam = new T.PerspectiveCamera(30, 0.5, 0.1, 100);
    cam.position.set(0, 10, 10);
    cam.lookAt(0, 0, 0);
    cam.updateMatrixWorld();
    const [w, h] = [400, 800];
    const pr = (x, y, z) => { const v = new T.Vector3(x, y, z).project(cam); return [((v.x + 1) / 2) * w, ((1 - v.y) / 2) * h]; };
    let standing = [];
    const you = youMarker({ aniso: 1, calm: () => true, font: () => "", pr, cam, size: () => ({ w, h }), things: () => standing, lean: () => 0.55, facing: () => null, dark: () => false, opened: () => null });
    you.place([0, 0], new T.Group(), 0);
    let built = [];
    const frames = () => { for (let i = 0; i < 50; i += 1) you.step(0.016, i * 16, { px: 100, raised: 1, shown: 1, still: true, town: null, built }); };
    frames();
    assert.equal(you.spot().rise, 0, "nothing in front of it yet");
    standing = [{ x: 0, z: 0.3, h: () => 2, w: () => 2, lift: () => 0 }];
    built = [...standing];
    frames();
    assert.ok(you.spot().rise > 20, "up, to be seen over it");
  } finally {
    [globalThis.document, globalThis.Path2D] = was;
  }
});

test("no town has more painted pubs and churches than it can have plots cleared for", async () => {
  const [{ buildWorld }, { PLOTS }] = [await engine("world.js"), await engine("plots.js")];
  const { towns, locals } = buildWorld();
  for (const town of towns) {
    const own = locals.filter((place) => place.town === town && place.plot != null).length;
    assert.ok(own <= PLOTS, `${town.slug} has ${own}, and ${PLOTS} plots`);
  }
});

// A walk open on a stop, navigated in 3D.
async function walking() {
  const app = harness();
  const stop = (longitude) => ({ longitude, latitude: 2, point: { x: longitude, y: 2 } });
  app.context.goTo("/walks/w");
  app.context.state.selected = { type: "walk", item: null, walkId: "w", stopIndex: 0, navTarget: stop(1) };
  const walk = { id: "w", stops: [stop(1), stop(3)] };
  app.context.loadedWalkById = () => walk;
  return { app, stop };
}

test("after a check-in the 3D view goes on following the walker and the phone, with the reached stop alone ahead", async () => {
  const { app } = await walking();
  Object.assign(app.context, { placesMapLean: () => null, selectedRoutePoints: (target) => [app.context.state.userLocation.point, target.point], unprojectPoint: ({ x, y }) => ({ longitude: x, latitude: y }) });
  await app.navigate();
  await app.land();
  const guide = () => JSON.parse(JSON.stringify(app.run("placesMapGuide()")));
  guide();
  app.context.state.selected.navTarget = null;
  app.context.reached = [0];
  app.context.state.userLocation = { longitude: 1.5, latitude: 2.5, point: { x: 1.5, y: 2.5 } };
  app.context.state.compassHeading = 90;
  const after = guide();
  assert.deepEqual([after.you, after.heading, after.way], [[1.5, 2.5], 90, [[1, 2]]]);
  assert.equal(app.run("placesMapGuide().way === placesMapGuide().way"), true, "the same way from frame to frame");
});

test("navigation turned on before the towns are in waits, throws nothing, and goes into 3D when they arrive", async () => {
  const app = harness();
  let towns = null;
  app.context.loadedTowns = () => towns;
  app.context.townForPoint = (list, lon, lat) => list.find(() => true) || null;
  app.context.goTo("/find/inn/");
  app.context.state.selected = { type: "landmark", item: { id: "inn", findSlug: "inn", longitude: 1, latitude: 2, point: { x: 1, y: 2 } } };
  await app.navigate();
  assert.equal(app.run("nav3dWalkerIn()"), false);
  assert.equal(app.stage.dataset.mode, "hidden");
  towns = TOWNS;
  await app.settle();
  await app.land();
  assert.equal(app.stage.dataset.mode, "place");
});

test("an engine that does not load while Settings or a walk's list of stops is up ends flat, said once when the way is back on screen", async () => {
  for (const away of ["settings", "stops"]) {
    const { app } = await walking();
    let loading = false;
    await app.navigate();
    Object.assign(app.context, { placesMapNoEngine: () => loading });
    const open = app.context.state.selected;
    if (away === "settings") { app.context.searching = true; app.context.state.selected = { type: "community" }; }
    else app.context.state.selected = { ...open, stopIndex: null, navTarget: null };
    app.run("placesMap3d.map = null");
    loading = true;
    await app.settle();
    assert.deepEqual(app.context.said, [], `${away}: not said elsewhere`);
    app.context.searching = false;
    app.context.state.selected = open;
    await app.settle();
    await app.settle();
    assert.equal(app.run("nav3d.key"), "", away);
    assert.equal(app.context.said.length, 1, away);
  }
});

test("how far the walker is from the towns is worked out once for each position, not in every frame", async () => {
  const app = await navigating();
  await app.land();
  let borders = 0;
  const towns = [...TOWNS];
  app.context.loadedTowns = () => towns;
  app.context.townForPoint = () => null;
  app.context.placesMapToBorder = () => { borders += 1; return 100; };
  app.context.state.userLocation = { longitude: 9, latitude: 9, point: { x: 9, y: 9 } };
  for (let frame = 0; frame < 20; frame += 1) app.run("nav3dWalkerIn()");
  assert.equal(borders, towns.length);
});

test("a tap on the waiting button cancels a slow load, and navigation that cannot be shown can still be turned off", async () => {
  const app = harness({ town: "later" });
  app.context.goTo("/find/inn/");
  app.context.state.selected = { type: "landmark", item: { id: "inn", findSlug: "inn", longitude: 1, latitude: 2, point: { x: 1, y: 2 } } };
  await app.navigate();
  assert.equal(app.run("nav3dButtonState()"), "nav-wait");
  app.run("nav3dStop()");
  app.arrive();
  await app.settle();
  assert.equal(app.stage.dataset.mode, "hidden");
  await app.navigate();
  await app.land();
  app.context.townForPoint = () => null;
  app.context.placesMapToBorder = () => 900;
  app.context.state.userLocation = { longitude: 8, latitude: 8, point: { x: 8, y: 8 } };
  const towns = [...TOWNS];
  app.context.loadedTowns = () => towns;
  await app.settle();
  assert.equal(app.run("nav3dButtonState()"), "nav-stop");
});

test("a screen reader is told of the wait, the 3D map and the flat one, once each", async () => {
  const app = harness({ town: "later" });
  const told = [];
  app.context.els.aheadHintStatus = { set textContent(words) { told.push(words); } };
  app.context.goTo("/find/inn/");
  app.context.state.selected = { type: "landmark", item: { id: "inn", findSlug: "inn", longitude: 1, latitude: 2, point: { x: 1, y: 2 } } };
  await app.navigate();
  await app.settle();
  assert.deepEqual(told, ["Loading the 3D map"]);
  app.arrive();
  await app.settle();
  await app.land();
  await app.settle();
  app.run("nav3dStop()");
  await app.settle();
  assert.deepEqual(told, ["Loading the 3D map", "3D map showing", "Flat map"]);
});

test("the notice that 3D could not be had goes with the page, but not behind Settings", async () => {
  const app = harness();
  app.context.goTo("/find/inn/");
  app.context.state.selected = { type: "landmark", item: { id: "inn", longitude: 1, latitude: 2, point: { x: 1, y: 2 } } };
  app.run("nav3dSay('landmark:id:inn', true)");
  const open = app.context.state.selected;
  app.context.searching = true;
  app.context.state.selected = { type: "community" };
  await app.settle();
  assert.ok(app.context.notice, "kept behind Settings");
  app.context.searching = false;
  app.context.state.selected = null;
  await app.settle();
  assert.equal(app.context.notice, null);
  assert.ok(open);
});

test("a next stop in a town that is not ready yet keeps the old view until it is", async () => {
  const app = harness({ town: "later" });
  const stop = (longitude) => ({ longitude, latitude: 2, point: { x: longitude, y: 2 } });
  const walk = { id: "w", stops: [stop(1), stop(3)] };
  app.context.loadedWalkById = () => walk;
  app.context.townForPoint = (towns, lon) => TOWNS[lon === 3 ? 1 : 0];
  app.context.goTo("/walks/w");
  app.context.state.selected = { type: "walk", item: null, walkId: "w", stopIndex: 0, navTarget: walk.stops[0] };
  await app.navigate();
  app.arrive();
  await app.settle();
  await app.land();
  const before = app.moved().length;
  app.context.state.selected = { ...app.context.state.selected, stopIndex: 1, navTarget: walk.stops[1] };
  await app.settle();
  assert.deepEqual([app.stage.dataset.mode, app.moved().length], ["place", before]);
  app.arrive();
  await app.settle();
  assert.equal(app.run("placesMap3d.mode"), "place:epping:walkstop:w:1");
});

test("navigation turned on while the 3D map is still going waits for it to be gone, then comes as from the flat map", async () => {
  const app = await navigating();
  await app.land();
  const told = [];
  app.context.els.aheadHintStatus = { set textContent(words) { told.push(words); } };
  app.run("nav3dStop()");
  await app.settle();
  const before = app.moved().length;
  await app.navigate();
  await app.wait();
  assert.equal(app.moved().length, before, "nothing is entered while it goes");
  assert.equal(app.run("nav3dButtonState()"), "nav-wait");
  assert.ok(!told.includes("Loading the 3D map"));
  await app.land();
  await app.settle();
  assert.deepEqual(app.moved().slice(before).map(([name]) => name), ["enter", "visit"]);
});

test("\"Stop 3D\" is only for a walker out of range with a real fix and the towns in: at home, without a fix or while loading the button is the usual one", async () => {
  const app = await navigating();
  await app.land();
  const towns = [...TOWNS];
  app.context.loadedTowns = () => towns;
  app.context.townForPoint = () => null;
  app.context.placesMapToBorder = () => 900;
  app.context.state.userLocation = { longitude: 8, latitude: 8, point: { x: 8, y: 8 } };
  await app.settle();
  assert.equal(app.run("nav3dButtonState()"), "nav-stop", "out of range");
  app.context.canGuideToPlaces = () => false;
  assert.equal(app.run("nav3dButtonState()"), null, "off the map, at home");
  app.context.state.userLocation = null;
  assert.equal(app.run("nav3dButtonState()"), null, "no fix");
  app.context.canGuideToPlaces = () => true;
  app.context.state.userLocation = { longitude: 8, latitude: 8, point: { x: 8, y: 8 } };
  app.context.loadedTowns = () => null;
  assert.equal(app.run("nav3dButtonState()"), null, "towns still loading");
});

test("a 3D map that cannot be had is told by the alert alone, with no \"Flat map\" before it", async () => {
  const app = harness({ fails: true });
  const told = [];
  app.context.els.aheadHintStatus = { set textContent(words) { told.push(words); } };
  app.context.goTo("/find/inn/");
  app.context.state.selected = { type: "landmark", item: { id: "inn", longitude: 1, latitude: 2, point: { x: 1, y: 2 } } };
  await app.navigate();
  await app.wait();
  await app.settle();
  await app.settle();
  assert.equal(app.context.said.length, 1);
  assert.deepEqual(told.filter((words) => words === "Flat map"), []);
});

test("\"Stop 3D\" shows too when the destination is off every town's land, so navigation can be turned off on the map", async () => {
  const app = await navigating();
  await app.land();
  // The walker is on a town's land, the place is not.
  app.context.townForPoint = (list, lon) => (lon === 1 ? null : TOWNS[0]);
  app.context.state.userLocation = { longitude: 8, latitude: 2, point: { x: 8, y: 2 } };
  const towns = [...TOWNS];
  app.context.loadedTowns = () => towns;
  await app.settle();
  await app.land();
  assert.equal(app.stage.dataset.mode, "hidden");
  assert.equal(app.run("nav3dButtonState()"), "nav-stop");
  app.context.canGuideToPlaces = () => false;
  assert.equal(app.run("nav3dButtonState()"), null, "without a real fix on the map");
});

// Where a road or a footbridge crosses over the railway, the line goes down into a cutting and the road rises only a little (cutting.js, bridges.js).
test("a road over the railway is a gentle one over a line that has gone down under it, in every town and from every distance", async () => {
  const [{ buildWorld }, bridges, { lifted }] = [await engine("world.js"), await engine("bridges.js"), await engine("rails.js")];
  const W = buildWorld();
  bridges.cuttings(W);
  const steepest = Math.tan((6 * Math.PI) / 180);
  // those that there is room for a ramp in: elsewhere the road stays level (places-map-towns.test.js)
  const over = bridges.CROSSINGS.filter((c) => c.how === "over" && !c.none && !c.flat);
  let cut = 0;
  // as wide as the line is, as large as a train and as high as the bridge stands: from close to, in a town's view, and further out, where it has
  // sunk half into the painted road (beyond that it is flat)
  for (const [slim, big, up] of [[0.07, 0.07, 1], [0.2, 0.2, 1], [0.45, 0.45, 1], [0.38, 0.52, 0.5]])
    for (const c of over) {
      const { h, low, span, ends, high } = bridges.hump(c, slim, big, up);
      for (let a = -ends[0] - 0.2; a < ends[1] + 0.2; a += 0.02)
        assert.ok(Math.abs(h(a + 0.01) - h(a - 0.01)) / 0.02 <= steepest, `${c.name || c.town}: the road is steeper than 6 degrees at ${slim}`);
      const track = Math.max(...W.routes.map((r) => (r.dips || []).filter((m) => m.c === c).map((m) => Math.max(...[-0.2, 0, 0.2].map((o) => lifted(r, m.at + o, slim))))).flat(), c.deep ? -1e9 : 0);
      for (let a = -0.85 * span; up === 1 && a <= 0.85 * span; a += span / 10)
        assert.ok(low(a) >= track + 0.12 + 1.66 * big - 1e-6, `${c.name || c.town}: a train hits the bridge at ${slim}`);
      if (c.deep > 1.15 && slim === 0.45) {
        cut++;
        assert.ok(high < 0.42 * (0.12 + 1.78 * big), `${c.name || c.town}: the road still rises ${high.toFixed(2)}`);
      }
    }
  assert.ok(cut >= 2, `only ${cut} roads have their line in a full cutting`);
  // the two the owner's pictures showed: Palmerston Road at Buckhurst Hill and Abridge Road at Theydon Bois
  for (const name of ["Palmerston Road", "Abridge Road"]) assert.ok(over.some((c) => c.name === name && c.deep > 1.15), `${name}: the line is not down under it`);
  // level from end to end of every station, down in the cutting or on the ground, so that no platform slopes
  for (const r of W.routes)
    for (const s of r.stops) for (let x = -2.6; x <= 2.6; x += 0.2) assert.ok(Math.abs((r.cut?.(s + x) || 0) - (r.cut?.(s) || 0)) < 0.02, "the line slopes at a station");
  // the ground is open just as deep as the line lies, so ballast, rails and trains are on its floor
  for (const t of W.towns)
    for (const pts of t.cuts)
      for (const [x, y, , , deep] of pts) {
        const off = Math.min(...W.routes.filter((r) => r.cut).map((r) => {
          let best = 1e9;
          for (let d = r.under; d <= r.len; d += 0.8) { const p = W.where(r, d); if (Math.hypot(p[0] - x, p[1] - y) < 0.05) best = Math.min(best, Math.abs(r.cut(d) - deep)); }
          return best;
        }));
        assert.ok(off < 0.02, `${t.slug}: the floor of a cutting is not where the line is`);
      }
});

test("a train on a town raised alone is only shown where that town has rails under it, on every line and both ways", async () => {
  const [{ buildWorld }, ends, { CAR }, { inPoly }] = [await engine("world.js"), await engine("ends.js"), await engine("constants.js"), await engine("util.js")];
  const W = buildWorld();
  const bare = new Set();
  for (const t of W.towns)
    for (const close of [0, 1])
      /* a stretch that is all in a tunnel has no train to show (137-places-map-3d.spec.js) */
      for (const r of W.routes.filter((r) => r.trains && r.runs.some((s) => s.t === t && s.b > r.under))) {
        ends.fades(W, t, 1, close);
        /* the rails that are drawn: this town's stretches of the line, but for what is gone past its ends */
        const rails = [];
        for (const s of r.runs.filter((s) => s.t === t))
          for (let d = Math.max(s.a, r.under); d <= s.b; d += 0.15) if (ends.inked(W, r, W.where(r, d)) >= 0.02) rails.push(W.where(r, d));
        /* a carriage is there or not by where it is, whichever way it goes */
        const long = CAR.L * CAR.K;
        /* as far as a train kept to this town goes (trains.js): a little past its stretch of the line */
        const own = r.runs.filter((s) => s.t === t);
        const past = 2.5 * CAR.S + 0.6;
        for (let d = Math.max(r.under, Math.min(...own.map((s) => s.a)) - past); d <= Math.min(r.len, Math.max(...own.map((s) => s.b)) + past); d += 0.25) {
          const there = ends.thereOf(W, r, d, long);
          if (!there) continue;
          const p = W.where(r, d);
          const off = Math.min(...rails.map((q) => Math.hypot(q[0] - p[0], q[1] - p[1])));
          /* one that is all there has them right under it. One that is fading away past their end is within its own length of them */
          if (off > (there === 1 ? 0.2 : long + 0.6)) bare.add(`${t.slug} ${r.n} at ${Math.round(d)}, ${off.toFixed(1)} from rails`);
        }
      }
  assert.deepEqual([...bare], []);
});

test("a panel that changes its size no longer counts as hiding the map, before its new size has settled", async () => {
  const app = harness();
  await app.show("/places/");
  app.run("placesMap3d.behind = { x: 0, y: 0, w: 10, h: 10 }");
  app.context.observed.find(({ el }) => el === app.context.els.inspector).run();
  assert.equal(app.run("placesMap3d.behind"), undefined);
});

test("opening the 3D map has the base saves stand aside, and the save is looked at again as the map comes and as the screen changes", async () => {
  const app = harness();
  const heard = [];
  app.context.offline3dAside = () => heard.push("aside");
  app.context.offline3dSignal = () => heard.push(app.run("placesMap3d.map") ? "signal, map" : "signal");
  await app.show("/places/");
  assert.equal(heard.filter((what) => what === "aside").length, 1);
  assert.ok(heard.includes("signal, map"), "when the map has come");
  heard.length = 0;
  await app.show("/places/loughton/");
  assert.ok(heard.includes("signal, map"), "when the screen changes");
});

// A location transition follows the same ground plane as the rising/falling land.
// The destination's projected position must not fly out and back as the land changes height.
test("a route trajectory preserves its ground anchor and is reversible across a large change of scale", async () => {
  const { routeTrajectory, routeTravelTime } = await engine("dive.js");
  const start = { x: 0, z: -8, dist: 34, yaw: 0, pitch: Math.PI / 2, free: 1 };
  const goal = { x: 9, z: 4, dist: 1.5, yaw: 0, pitch: Math.PI / 2, free: 0 };
  const high = 4;
  const samples = Array.from({ length: 101 }, (_, i) => routeTrajectory(start, goal, high, 0, i / 100));
  assert.deepEqual(samples[0].pose, start);
  assert.deepEqual(samples.at(-1).pose, goal);
  assert.ok(routeTravelTime(start, goal, high, 0) > 1, "a 20x move is not squeezed into the old short leap");
  for (let i = 1; i < samples.length; i++) {
    const a = samples[i - 1], b = samples[i];
    assert.ok(b.far <= a.far && b.far > 0, "distance to the actual land is monotone and in front of the camera");
    assert.ok(b.high <= a.high && b.high >= 0, "the town's height never kicks up before going down");
    const point = sample => (goal.x - sample.pose.x) / sample.far;
    assert.ok(point(b) <= point(a) + 1e-10 && point(b) >= -1e-10, "destination approaches smoothly without crossing the ground anchor");
  }
  const near = samples[1], far = samples.at(-2);
  assert.ok(Math.abs(Math.log(near.far / samples[0].far)) < 0.002, "the move does not start at full speed");
  assert.ok(Math.abs(Math.log(far.far / samples.at(-1).far)) < 0.002, "the move eases into its destination");
  const reverse = Array.from({ length: 101 }, (_, i) => routeTrajectory(start, goal, high, 0, 1 - i / 100));
  assert.deepEqual(reverse[0].pose, goal);
  assert.deepEqual(reverse.at(-1).pose, start);
});

test("a pitched route's actual off-centre ground point has a monotone screen path with a changing optical centre", async () => {
  const { routeTrajectory, routePoint, routeAnchorPose } = await engine("dive.js");
  const start = { x: 0, z: -8, dist: 34, yaw: -0.3, pitch: 0.82, free: 1 };
  const goal = { x: 9, z: 4, dist: 1.5, yaw: 0, pitch: Math.PI / 2, free: 0 };
  const screen = { w: 393, h: 852 }, point = [9.35, 3.7], high = 4;
  const focal = 420;
  const from = routePoint(start, high, point, focal, { x: 0, y: 250 }, screen);
  const end = routePoint(goal, 0, point, focal, { x: 0, y: 0 }, screen);
  assert.ok(from && end);
  for (let i = 0; i <= 100; i++) {
    const u = i / 100, p = u * u * (3 - 2 * u);
    const { pose, high: land } = routeTrajectory(start, goal, high, 0, u);
    const offset = { x: 0, y: 250 * (1 - p) };
    const pixel = from.map((x, k) => x + (end[k] - x) * p);
    const fixed = routeAnchorPose(pose, land, point, pixel, focal, offset, screen);
    const projected = routePoint(fixed, land, point, focal, offset, screen);
    assert.ok(Math.hypot(projected[0] - pixel[0], projected[1] - pixel[1]) < 1e-7);
    for (const k of ["yaw", "pitch", "dist", "free"]) assert.equal(fixed[k], pose[k]);
    if (i === 0 || i === 100) assert.ok(Math.hypot(fixed.x - pose.x, fixed.z - pose.z) < 1e-7, "exact endpoint unchanged");
  }
});
