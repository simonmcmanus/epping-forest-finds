"use strict";
// The 3D map saved for offline (js/places-map-offline.js): the list of its files, when saving runs, and what Settings says.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { offlineList, engine, OFFLINE_OUTPUT, OUTPUT } = require("../scripts/build-places-map.js");
const { selectFiles } = require("../native/scripts/sync-www.js");

const ROOT = path.join(__dirname, "..");
const committed = () => JSON.parse(fs.readFileSync(OFFLINE_OUTPUT, "utf8"));
const everything = (list) => [...Object.keys(list.engine), ...Object.keys(list.files), ...list.route];

test("the committed list of the 3D map's files is up to date", () => {
  // The owner edits buildings.json by hand, with no rebuild: its size is only a part of a percentage.
  const sizes = (list) => { delete list.files["data/places-map/buildings.json"]; return list; };
  assert.deepEqual(sizes(committed()), sizes(JSON.parse(offlineList())), "run npm run build:places-map and commit data/places-map/offline.json");
  assert.deepEqual(committed().faces, JSON.parse(offlineList()).faces, "run npm run build:places-map and commit data/places-map/offline.json");
});

test("every file that the engine can ask for is on the list", async () => {
  const context = vm.createContext({ console });
  vm.runInContext(`${fs.readFileSync(OUTPUT, "utf8")};globalThis.api = PlacesMap3d;`, context);
  const { MARKS, STOOD: all, standsOverForest } = await engine("monuments.js");
  // A drinking fountain is modelled: it has no file.
  const STOOD = all.filter((m) => !m.fountain);
  const { shapeSheet } = await engine("shaped.js");
  const towns = JSON.parse(fs.readFileSync(path.join(ROOT, "data/towns.json"), "utf8")).towns.map((t) => `towns/${t.slug}.bin`);
  const shapes = [...new Set([...MARKS, ...STOOD].filter((m) => shapeSheet(m) && !standsOverForest(m)).map((m) => `shapes/${m.t}.json`))];
  const named = [...context.api.PICTURES, ...towns, ...shapes, "buildings.json",
    ...[...MARKS.map((m) => m.id), ...STOOD.map((m) => m.pic), ...STOOD.map(shapeSheet).filter(Boolean)].flatMap((id) => (id.startsWith("shaped/") ? [`${id}.webp`] : [`${id}.webp`, `close/${id}.webp`]))];
  const listed = new Set(everything(committed()));
  assert.deepEqual(named.filter((file) => !listed.has(`data/places-map/${file}`)), []);
  const stills = fs.readdirSync(path.join(ROOT, "data/places-map/still")).map((file) => `data/places-map/still/${file}`);
  assert.deepEqual(stills.filter((file) => !listed.has(file)), []);
});

test("the iPhone app ships every file on the list, so that it has nothing to save", () => {
  const files = everything(committed());
  assert.deepEqual(files.filter((file) => !selectFiles(files).includes(file)), []);
  assert.deepEqual(files.filter((file) => !fs.existsSync(path.join(ROOT, file))), []);
});

// The page: a list of the engine, two pictures and one file of route data, the caches by name, and a worker that answers
// each file as `answer` says and keeps what it says it has.
const ORIGIN = "https://app.test/";
// Of these the base set is the engine and a.webp, and on a wide screen p.webp as well.
const LIST = { engine: { "js/places-map-3d.js": 4e6 }, files: { "data/places-map/a.webp": 3e6, "data/places-map/p.webp": 3e6 }, base: { all: ["data/places-map/a.webp"], phone: [], wide: ["data/places-map/p.webp"] }, route: ["data/walks.json"] };
const APP = "forest-finds-app-v7";
const DATA = "forest-finds-data-v3";

function page({ native = false, nav = true, failed = false, connection = { effectiveType: "4g" }, good = false, estimate = { quota: 1e9, usage: 0 }, answer = () => ({ ok: true }), controller = true, fast = false, list = {}, view3d = true, width = "phone", saved = true } = {}) {
  const stores = { [APP]: new Map(), [DATA]: new Map() };
  const asked = [];
  const told = [];
  const statusAsked = [];
  const marks = new Map();
  const worker = {
    postMessage: ({ url, base }, [port]) => {
      asked.push(url.replace(ORIGIN, ""));
      port.other.heard = (data) => told.push(data);
      const said = answer(asked.at(-1), context);
      if (!said) return;
      if (said.ok) {
        const store = stores[url.includes("/js/") ? APP : DATA];
        store.set(url, { headers: new Headers() });
        if (url.includes("/js/") && !base) store.set(`${ORIGIN}__places-saved`, { headers: new Headers() });
      }
      port.reply(said);
    },
  };
  const listeners = {};
  const context = {
    console, URL, clearTimeout, Promise, Set, Math,
    // A long wait that a test leaves behind does not keep it running.
    setTimeout: (run, ms) => { const wait = fast && ms >= 1000 ? Math.max(5, fast) : ms; const timer = setTimeout(run, wait); if (wait >= 5000) timer.unref(); return timer; },
    PLACES_MAP_SAVED_KEY: "ff-3d-saved",
    APP_CACHE_VERSION: "v7",
    DATA_CACHE_VERSION: "v3",
    Native: { isNative: native },
    nav3dEnabled: () => nav && !failed && view3d,
    nav3dChosen: () => nav,
    nav3dPreferenceOn: () => nav,
    map3dPreferenceOn: () => view3d,
    // As in the app (js/places-town-still.js): a slow connection holds the 3D map back unless it is marked as saved.
    placesMapSupported: () => !connection || (!connection.saveData && connection.effectiveType === "4g") || marks.has("ff-3d-saved"),
    placesMapCouldSave: () => true,
    localStorage: { getItem: (key) => marks.get(key) ?? null, setItem: (key, value) => marks.set(key, value), removeItem: (key) => marks.delete(key) },
    placesMapShows: () => view3d && !failed,
    placesMapLandWidth: () => width,
    state: { dataLoaded: true, offlineSave: { complete: saved } },
    requestOfflineSaveStatus: () => { statusAsked.push(true); },
    performance,
    placesMap3d: { loading: false, asked: new Map(), coming: null, script: null, map: null, mode: "hidden" },
    placesMapFirst: () => [{ url: "./data/places-map/a.webp" }],
    placesMapBusy: () => false,
    placesMapSignalGood: () => good,
    placesMapEngine: () => "js/places-map-3d.js?v=v7",
    requestPersistentStorage: () => {},
    document: { baseURI: ORIGIN, visibilityState: "visible", getElementById: () => null },
    navigator: {
      onLine: true,
      connection,
      storage: { estimate: async () => estimate },
      serviceWorker: { controller: controller ? worker : null, addEventListener: (type, run) => { listeners[type] = run; }, removeEventListener: () => {} },
    },
    MessageChannel: class {
      constructor() {
        const two = { heard: () => {} };
        this.port1 = { close: () => {}, onmessage: null, postMessage: (data) => two.heard(data) };
        this.port2 = { other: two, reply: (data) => setImmediate(() => this.port1.onmessage({ data })) };
      }
    },
    fetch: async () => ({ ok: true, headers: new Headers(list), json: async () => JSON.parse(JSON.stringify(LIST)) }),
    caches: { keys: async () => Object.keys(stores), match: async (url, { cacheName }) => stores[cacheName]?.get(url) },
  };
  context.window = context;
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/places-map-offline.js"), "utf8"), context);
  const run = (code) => vm.runInContext(code, context);
  const takesCharge = () => { context.navigator.serviceWorker.controller = worker; listeners.controllerchange?.(); };
  const size = () => stores[APP].size + stores[DATA].size;
  context.turnNav = (on) => { nav = on; };
  const wire = () => { context.window.addEventListener = () => {}; context.document.addEventListener = () => {}; run("wirePlacesMapOffline()"); run("clearTimeout(offline3d.timer)"); };
  // A worker that keeps what it is asked for waiting until it is answered.
  const holding = (onAsked = () => {}) => {
    const ports = new Map();
    context.navigator.serviceWorker.controller = { postMessage: ({ url }, [port]) => { asked.push(url.replace(ORIGIN, "")); port.other.heard = (data) => told.push(`${data} ${url.replace(ORIGIN, "")}`); ports.set(url.replace(ORIGIN, ""), port); onAsked(url.replace(ORIGIN, "")); } };
    return ports;
  };
  const mark = () => run("offline3dMark()");
  return { mark, marks, wire, holding, statusAsked, listeners, context, asked, told, stores, size, takesCharge, run, save: () => run("offline3dRun()"), press: () => { run("offline3d.asked = true"); return run("offline3dRun()"); }, look: () => run("offline3dLook()"), view: () => JSON.parse(run("JSON.stringify(offline3dView())")) };
}

const ALL = ["data/places-map/a.webp", "data/places-map/p.webp", "data/walks.json", "js/places-map-3d.js?v=v7"];

test("saving asks for every file and the route data, the engine by its release's address, and then says it is ready", async () => {
  const app = page();
  await app.save();
  assert.deepEqual(app.asked.sort(), ALL);
  assert.deepEqual(app.view(), { status: "ready", text: "Ready offline" });
  app.asked.length = 0;
  await app.save();
  assert.deepEqual(app.asked, [], "what is kept is not asked for again");
});

test("ready is what this release's caches hold now, the route data included", async () => {
  const app = page();
  await app.save();
  app.stores[DATA].delete(`${ORIGIN}data/walks.json`);
  await app.look();
  assert.deepEqual(app.view(), { status: "missing", text: "Not saved yet. About 1 MB.", button: "Save now" });
});

test("a file marked as old by an update is not ready, and saving refreshes it", async () => {
  const app = page();
  await app.save();
  app.stores[DATA].set(`${ORIGIN}data/places-map/a.webp`, { headers: new Headers({ "X-Forest-Finds-Old": "1" }) });
  await app.look();
  assert.equal(app.view().status, "missing");
  app.asked.length = 0;
  await app.save();
  assert.deepEqual(app.asked, ["data/places-map/a.webp"]);
  assert.equal(app.view().status, "ready");
});

test("a list of files left over from before an update does not say that all is saved", async () => {
  const list = {};
  const app = page({ list });
  await app.save();
  await app.look();
  assert.equal(app.view().status, "ready");
  list["X-Forest-Finds-Old"] = "1";
  await app.look();
  assert.deepEqual(app.view(), { status: "missing", text: "Not saved yet.", button: "Save now" });
});

test("an engine that was only fetched as the map opened is saved as such", async () => {
  const app = page();
  await app.save();
  app.stores[APP].delete(`${ORIGIN}__places-saved`);
  app.asked.length = 0;
  await app.save();
  assert.deepEqual(app.asked, ["js/places-map-3d.js?v=v7"]);
});

test("nothing is saved by itself with 3D view off, after the 3D map failed, while saving data, on 3G, or where the signal is not known to be good", async () => {
  for (const options of [{ view3d: false }, { nav: false, view3d: false }, { failed: true }, { connection: { saveData: true, effectiveType: "4g" } }, { connection: { effectiveType: "3g" } }, { connection: { effectiveType: "2g" } }, { connection: null }, { controller: false }]) {
    const app = page(options);
    await app.save();
    assert.deepEqual(app.asked, [], JSON.stringify(options));
  }
  const known = page({ connection: null, good: true });
  await known.save();
  assert.equal(known.asked.length, 4);
});

test("Save now saves over a slow connection, and after the 3D map has failed, and says how much there is until then", async () => {
  for (const options of [{ connection: { effectiveType: "3g" } }, { failed: true }]) {
    const app = page(options);
    await app.look();
    assert.deepEqual(app.view(), { status: "missing", text: "Not saved yet. About 10 MB.", button: "Save now" });
    await app.press();
    assert.equal(app.view().text, "Ready offline", JSON.stringify(options));
  }
});

test("Save now with no worker yet waits for it, and says so if none comes", async () => {
  const late = page({ controller: false });
  const saving = late.press();
  assert.equal(late.view().status, "saving");
  late.takesCharge();
  await saving;
  assert.equal(late.view().status, "ready");
  const never = page({ controller: false, fast: true });
  await never.press();
  assert.deepEqual(never.view(), { status: "failed", text: "Couldn't finish saving.", button: "Try again" });
});

test("a page put away or gone offline stops the save, which goes on from there", async () => {
  for (const lose of [(context) => { context.document.visibilityState = "hidden"; }, (context) => { context.navigator.onLine = false; }]) {
    let first = true;
    const app = page({ answer: (file, context) => { if (first) lose(context); first = false; return { ok: true }; } });
    await app.save();
    assert.ok(app.asked.length <= 3, "no more are asked for");
    if (app.context.navigator.onLine === false) assert.match(app.view().text, /^No connection\. \d+% saved\.$/);
    app.context.document.visibilityState = "visible";
    app.context.navigator.onLine = true;
    await app.save();
    assert.equal(app.view().status, "ready");
    assert.equal(app.asked.length, 4, "what was saved is not asked for again");
  }
});

test("the device is marked as having the 3D map only while the set it draws from is all here, so that a weak signal does not switch it off", async () => {
  const app = page({ nav: false });
  await app.mark();
  assert.equal(app.marks.has("ff-3d-saved"), false, "nothing is saved yet");
  await app.save();
  await app.mark();
  assert.equal(app.marks.get("ff-3d-saved"), "v7");
  // An update that could not ask about a file keeps it, and it is used with no signal.
  app.stores[DATA].set(`${ORIGIN}data/places-map/a.webp`, { headers: new Headers({ "X-Forest-Finds-Old": "1" }) });
  await app.mark();
  assert.equal(app.marks.get("ff-3d-saved"), "v7");
  app.stores[DATA].delete(`${ORIGIN}data/places-map/a.webp`);
  await app.mark();
  assert.equal(app.marks.has("ff-3d-saved"), false);
});

test("a saved 3D map asks nothing of the connection; memory still counts, and so does the release while saving data", () => {
  const affordable = (navigator, mark, release) => {
    const context = vm.createContext({ navigator, localStorage: { getItem: () => mark }, ...(release && { APP_CACHE_VERSION: release }) });
    const source = fs.readFileSync(path.join(ROOT, "js/places-town-still.js"), "utf8");
    vm.runInContext(source, context);
    return vm.runInContext("placesMapAffordable()", context);
  };
  const slow = { connection: { effectiveType: "3g" } };
  const saving = { connection: { saveData: true, effectiveType: "4g" } };
  assert.equal(affordable(slow, null), false);
  assert.equal(affordable(slow, "v7", "v7"), true);
  assert.equal(affordable(slow, "v6", "v7"), true);
  assert.equal(affordable(saving, "v7", "v7"), true);
  assert.equal(affordable(saving, "v6", "v7"), false);
  assert.equal(affordable({ ...slow, deviceMemory: 2 }, "v7", "v7"), false);
});

test("turning 3D view off takes the mark away with the save", async () => {
  const app = page({ nav: false });
  await app.save();
  await app.mark();
  app.run("offline3dStop()");
  assert.equal(app.marks.has("ff-3d-saved"), false);
});

test("a file that fails is asked for once in a run, and again in the next", async () => {
  let down = true;
  const app = page({ answer: (file) => ({ ok: !(down && file.endsWith("a.webp")) }) });
  await app.save();
  assert.equal(app.asked.length, 4);
  assert.deepEqual(app.view(), { status: "failed", text: "Couldn't finish saving.", button: "Try again" });
  down = false;
  await app.save();
  assert.equal(app.asked.length, 5);
  assert.equal(app.view().text, "Ready offline");
});

test("three failures in a row end the run", async () => {
  LIST.files = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`data/places-map/${i}.webp`, 1e5]));
  try {
    const app = page({ answer: () => ({ ok: false }) });
    await app.save();
    assert.ok(app.asked.length <= 5, `${app.asked.length} asked for`);
    assert.equal(app.view().status, "failed");
  } finally {
    LIST.files = { "data/places-map/a.webp": 3e6, "data/places-map/p.webp": 3e6 };
  }
});

test("a file that does not come is given up, and the worker is told to stop fetching it", async () => {
  // Long enough that the files that do come are never given up as well, on a busy computer.
  const app = page({ fast: 150, answer: (file) => (file.endsWith("a.webp") ? null : { ok: true }) });
  await app.save();
  assert.deepEqual(app.told, ["abort"]);
  assert.equal(app.view().status, "failed");
});

test("a phone with no room is not filled: by what it says it has, or when a file will not go in", async () => {
  const little = page({ estimate: { quota: 75e6, usage: 10e6 } });
  await little.save();
  assert.deepEqual(little.asked, []);
  assert.deepEqual(little.view(), { status: "full", text: "Not enough space on this phone to save it.", button: "Try again" });
  const filled = page({ answer: () => ({ ok: false, full: true }) });
  await filled.save();
  // The base set, which may still fit, finds the same at its first files.
  assert.ok(filled.asked.length <= 5, `${filled.asked.length} asked for`);
  assert.equal(filled.view().status, "full");
});

test("the iPhone app has the files in it: ready, with nothing fetched", async () => {
  const app = page({ native: true });
  await app.look();
  await app.save();
  assert.deepEqual(app.view(), { status: "ready", text: "Ready offline" });
  assert.deepEqual(app.asked, []);
});

const BASE = ["data/places-map/a.webp", "js/places-map-3d.js?v=v7"];
const later = (ms = 30) => new Promise((resolve) => setTimeout(resolve, ms));

test("with 3D view on and 3D navigation off, the base set alone is saved, and Settings says nothing of it", async () => {
  for (const [width, set] of [["phone", BASE], ["wide", [...BASE, "data/places-map/p.webp"].sort()]]) {
    const app = page({ nav: false, width });
    await app.save();
    assert.deepEqual(app.asked.sort(), set, width);
    assert.equal(app.view(), null);
    assert.equal(app.stores[APP].has(`${ORIGIN}__places-saved`), false, "the mark is the whole map's");
    app.asked.length = 0;
    await app.save();
    assert.deepEqual(app.asked, [], "what is kept is not asked for again");
  }
});

test("the base set is not saved with 3D view off, while saving data, on 3G, unseen, with no worker, after the 3D map failed or in the iPhone app", async () => {
  for (const options of [{ view3d: false }, { connection: { saveData: true, effectiveType: "4g" } }, { connection: { effectiveType: "3g" } }, { connection: null }, { controller: false }, { failed: true }, { native: true }]) {
    const app = page({ nav: false, ...options });
    await app.save();
    assert.deepEqual(app.asked, [], JSON.stringify(options));
  }
  const unseen = page({ nav: false });
  unseen.context.document.visibilityState = "hidden";
  await unseen.save();
  assert.deepEqual(unseen.asked, []);
});

test("3D navigation switched on goes on from the base set to the whole map", async () => {
  const app = page({ nav: false });
  await app.save();
  app.asked.length = 0;
  app.context.turnNav(true);
  await app.look();
  assert.equal(app.view().status, "missing");
  await app.save();
  assert.deepEqual(app.asked.sort(), ["data/places-map/p.webp", "data/walks.json", "js/places-map-3d.js?v=v7"], "the engine is asked for again, for its mark");
  assert.equal(app.view().text, "Ready offline");
});

test("the base set stands aside while the map is moved", async () => {
  const app = page({ nav: false, fast: true });
  let busy = true;
  app.context.placesMapBusy = () => busy;
  const saving = app.save();
  await later();
  assert.deepEqual(app.asked, []);
  busy = false;
  await saving;
  assert.equal(app.asked.length, 2);
});

test("what the page is fetching ahead is waited for, not fetched beside it", async () => {
  const app = page({ nav: false });
  let engine; let picture;
  const { placesMap3d } = app.context;
  placesMap3d.coming = new Promise((resolve) => { engine = resolve; });
  placesMap3d.asked.set("./data/places-map/a.webp", new Promise((resolve) => { picture = resolve; }));
  const saving = app.save();
  await later();
  assert.deepEqual(app.asked, []);
  app.stores[APP].set(`${ORIGIN}js/places-map-3d.js?v=v7`, { headers: new Headers() });
  app.stores[DATA].set(`${ORIGIN}data/places-map/a.webp`, { headers: new Headers() });
  engine();
  picture();
  await saving;
  assert.deepEqual(app.asked, []);
});

test("a file on its way for the base set is not asked for twice when navigation is switched on", async () => {
  const answers = [];
  const app = page({ nav: false, answer: () => null });
  app.context.navigator.serviceWorker.controller = { postMessage: ({ url }, [port]) => { app.asked.push(url.replace(ORIGIN, "")); answers.push(port); } };
  const base = app.save();
  await later();
  app.context.turnNav(true);
  const whole = app.save();
  await later();
  assert.equal(app.asked.filter((file) => file.endsWith("a.webp")).length, 1);
  for (let i = 0; i < 8; i += 1) { answers.splice(0).forEach((port) => port.reply({ ok: false })); await later(10); }
  await Promise.all([base, whole]);
  // The base set has looked for the whole map to go on with: not here.
  app.run("clearTimeout(offline3d.timer)");
});

test("3D view turned off stops what is on its way", async () => {
  const app = page({ nav: false, answer: () => null });
  const saving = app.save();
  await later();
  app.run("offline3dStop()");
  await saving;
  assert.deepEqual(app.told, ["abort", "abort"]);
});

test("the base set stops after three failures in a row, and fills no phone that has no room", async () => {
  LIST.base = { all: Object.keys(LIST.files).concat(["x", "y", "z", "w", "v", "u"].map((n) => `data/places-map/${n}.webp`)), phone: [], wide: [] };
  try {
    const app = page({ nav: false, answer: () => ({ ok: false }) });
    await app.save();
    assert.ok(app.asked.length <= 5, `${app.asked.length} asked for`);
  } finally {
    LIST.base = { all: ["data/places-map/a.webp"], phone: [], wide: ["data/places-map/p.webp"] };
  }
  const little = page({ nav: false, estimate: { quota: 65e6, usage: 0 } });
  await little.save();
  assert.deepEqual(little.asked, []);
});

test("the base set on the list: the engine's usual pictures, every town and one ground for each width", () => {
  const { base, files } = committed();
  const all = base.all.map((file) => file.replace("data/places-map/", ""));
  const towns = JSON.parse(fs.readFileSync(path.join(ROOT, "data/towns.json"), "utf8")).towns.map((t) => `towns/${t.slug}.bin`);
  assert.deepEqual([...towns, "buildings.json", "trees.webp", "cows.webp", "bushes.webp", "london.webp", "edge/cliff.webp", "close/fronts.webp", "far/church-loughton.webp", "far/pub-kings-oak.webp", "lopping-hall.webp"].filter((file) => !all.includes(file)), []);
  for (const far of all.filter((name) => name.startsWith("far/"))) {
    const normal = far.slice(4);
    assert.ok(!all.includes(normal), "base must not save both sizes");
    assert.ok(files[`data/places-map/${normal}`] > files[`data/places-map/${far}`], "complete set retains larger original");
  }
  /* The station and distant gatehouse stand over the forest; the others come with their towns. */
  assert.ok(all.includes("shaped/station-loughton.webp"));
  assert.ok(all.includes("shaped/historic-bancrofts-school.webp"));
  assert.deepEqual(all.filter((file) => /^(local|shaped(?!\/(station-loughton|historic-bancrofts-school)\.)|shapes|still|ground)\/|^close\/(?!fronts)/.test(file)), []);
  assert.deepEqual([base.phone, base.wide], [["data/places-map/ground/phone.webp"], ["data/places-map/ground/wide.webp"]]);
  const bytes = [...base.all, ...base.phone].reduce((sum, file) => sum + files[file], 0) + Object.values(committed().engine)[0];
  assert.ok(bytes < 6.5e6, `${bytes} bytes for a phone`);
});

test("the base set waits for the app's own offline save, and asks how that stands", async () => {
  const app = page({ nav: false, saved: false });
  await app.save();
  assert.deepEqual(app.asked, []);
  assert.equal(app.statusAsked.length, 1);
  app.context.state.offlineSave = { complete: true };
  await app.save();
  assert.deepEqual(app.asked.sort(), BASE);
});

test("an update about to take over stops what is being saved, and nothing more is started", async () => {
  for (const nav of [false, true]) {
    const app = page({ nav });
    app.holding();
    const saving = app.save();
    await later();
    const before = app.asked.length;
    app.run("offline3dHold()");
    await saving;
    assert.equal(app.told.length, before, "each one on its way is given up");
    await app.save();
    assert.equal(app.asked.length, before, "no more are asked for");
    app.run("clearTimeout(offline3d.timer)");
  }
});

test("a 3D map that starts to open stops the base saves that it does not begin on, which are saved afterwards", { timeout: 10000 }, async () => {
  const app = page({ nav: false });
  let ready;
  const retried = new Promise((resolve) => { ready = resolve; });
  const ports = app.holding((file) => {
    if (file === "data/places-map/a.webp" && app.asked.filter((url) => url === file).length === 2) ready();
  });
  const saving = app.save();
  await later();
  app.context.placesMap3d.loading = true;
  app.run("offline3dAside()");
  await later();
  assert.deepEqual(app.told, [], "the engine and the picture it begins on go on");
  app.context.placesMapFirst = () => [];
  app.run("offline3dAside()");
  await later();
  assert.deepEqual(app.told, ["abort data/places-map/a.webp"]);
  assert.equal(app.asked.filter((file) => file.endsWith("a.webp")).length, 1, "not retried while opening");
  app.context.placesMap3d.loading = false;
  // The saver polls every 500ms and waits for 1000ms of quiet. A busy runner can
  // delay a poll, so wait for the actual worker request rather than a fixed sleep.
  await retried;
  assert.equal(app.asked.filter((file) => file.endsWith("a.webp")).length, 2, "asked for again, and not counted as a failure");
  ports.get("data/places-map/a.webp").reply({ ok: true });
  ports.get("js/places-map-3d.js?v=v7").reply({ ok: true });
  await saving;
});

test("the base set stands aside while the 3D map glides or flies, and for a moment after", async () => {
  const app = page({ nav: false, fast: true });
  const lens = { moving: true };
  Object.assign(app.context.placesMap3d, { map: { lens }, mode: "forest" });
  const saving = app.save();
  await later();
  assert.deepEqual(app.asked, []);
  lens.moving = false;
  await later(200);
  assert.deepEqual(app.asked, [], "not at once");
  await later(1100);
  await saving;
  assert.equal(app.asked.length, 2);
});

test("a base set found complete is not looked for again, until another worker takes over or 3D view has been off", async () => {
  const app = page({ nav: false });
  app.wire();
  await app.save();
  await app.save();
  let looked = 0;
  const { match } = app.context.caches;
  app.context.caches.match = (...args) => { looked += 1; return match(...args); };
  await app.save();
  assert.equal(looked, 0);
  app.listeners.controllerchange();
  app.run("clearTimeout(offline3d.timer)");
  await app.save();
  assert.equal(looked, 2);
  await app.save();
  assert.equal(looked, 2);
  app.run("offline3dStop()");
  await app.save();
  assert.equal(looked, 4);
});

test("a phone with no room for the base set is not tried again in that visit", async () => {
  const estimate = { quota: 65e6, usage: 0 };
  const app = page({ nav: false, estimate });
  await app.save();
  estimate.quota = 1e9;
  await app.save();
  assert.deepEqual(app.asked, []);
});

test("where the browser does not say how good the signal is, a save is tried again once the visit has shown it", async () => {
  let good = false;
  const app = page({ nav: false, connection: null });
  app.context.placesMapSignalGood = () => good;
  app.context.map3dPreferenceOn = () => true;
  await app.save();
  assert.deepEqual(app.asked, []);
  good = true;
  app.run("offline3dSignal()");
  assert.ok(app.run("offline3d.timer"), "another look is due");
  app.run("clearTimeout(offline3d.timer)");
});

test("the whole map's engine is not asked for again once 3D view has been switched off", async () => {
  const app = page({ nav: false });
  const ports = app.holding();
  const base = app.save();
  await later();
  app.context.turnNav(true);
  const whole = app.save();
  await later();
  app.context.map3dPreferenceOn = () => false;
  app.context.nav3dEnabled = () => false;
  app.context.placesMapShows = () => false;
  app.run("offline3dStop()");
  await Promise.all([base, whole]);
  await later();
  assert.equal(app.asked.filter((file) => file.startsWith("js/")).length, 1);
  assert.ok(ports);
});

test("with no room for the whole map the base set is saved, and Settings goes on saying that there is none", async () => {
  // Room for the base set of 7 MB and what is kept free, not for all 10 MB.
  const app = page({ estimate: { quota: 68e6, usage: 0 } });
  await app.save();
  assert.deepEqual(app.asked.sort(), BASE);
  assert.equal(app.view().status, "full");
});

test("the app's own save becoming complete starts the base set", async () => {
  const app = page({ nav: false, saved: false, fast: true });
  // js/nav.js as it is, which the worker's answer goes to.
  Object.assign(app.context, { escapeHtml: (text) => text, localStorage: { getItem: () => "1", setItem: () => {} }, map3dPreferenceOn: () => true });
  app.context.window.innerWidth = 390;
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/nav.js"), "utf8"), app.context);
  app.run("requestOfflineSaveStatus = () => {}");
  await app.save();
  assert.deepEqual(app.asked, []);
  app.run("setOfflineSaveStatus({ cached: 2, total: 2, complete: true })");
  await later(100);
  assert.deepEqual(app.asked.sort(), BASE);
});

test("a base save that the whole map's run has joined and that is stood aside is asked for again, not counted as failed", async () => {
  // The first request for a.webp is not answered.
  let kept = false;
  const app = page({ nav: false, answer: (file) => { if (kept || !file.endsWith("a.webp")) return { ok: true }; kept = true; return null; } });
  const base = app.save();
  await later();
  app.context.turnNav(true);
  const whole = app.save();
  await later();
  app.context.placesMapFirst = () => [];
  app.run("offline3dAside()");
  await Promise.all([base, whole]);
  app.run("clearTimeout(offline3d.timer)");
  assert.equal(app.view().status, "ready");
  assert.equal(app.asked.filter((file) => file.endsWith("a.webp")).length, 2);
});

test("a signal shown good later has the base set saved", async () => {
  let good = false;
  const app = page({ nav: false, connection: null, fast: true });
  app.context.placesMapSignalGood = () => good;
  app.context.map3dPreferenceOn = () => true;
  await app.save();
  good = true;
  app.run("offline3dSignal()");
  await later(100);
  assert.deepEqual(app.asked.sort(), BASE);
});
