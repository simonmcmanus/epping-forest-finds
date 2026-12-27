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
});

test("every file that the engine can ask for is on the list", async () => {
  const context = vm.createContext({ console });
  vm.runInContext(`${fs.readFileSync(OUTPUT, "utf8")};globalThis.api = PlacesMap3d;`, context);
  const { MARKS, STOOD } = await engine("monuments.js");
  const { shapeSheet } = await engine("shaped.js");
  const towns = JSON.parse(fs.readFileSync(path.join(ROOT, "data/towns.json"), "utf8")).towns.map((t) => `towns/${t.slug}.bin`);
  const named = [...context.api.PICTURES, ...towns, "buildings.json",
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
const LIST = { engine: { "js/places-map-3d.js": 4e6 }, files: { "data/places-map/a.webp": 3e6, "data/places-map/p.webp": 3e6 }, route: ["data/walks.json"] };
const APP = "forest-finds-app-v7";
const DATA = "forest-finds-data-v3";

function page({ native = false, nav = true, failed = false, connection = { effectiveType: "4g" }, good = false, estimate = { quota: 1e9, usage: 0 }, answer = () => ({ ok: true }), controller = true, fast = false, list = {} } = {}) {
  const stores = { [APP]: new Map(), [DATA]: new Map() };
  const asked = [];
  const told = [];
  const worker = {
    postMessage: ({ url }, [port]) => {
      asked.push(url.replace(ORIGIN, ""));
      port.other.heard = (data) => told.push(data);
      const said = answer(asked.at(-1), context);
      if (!said) return;
      if (said.ok) {
        const store = stores[url.includes("/js/") ? APP : DATA];
        store.set(url, { headers: new Headers() });
        if (url.includes("/js/")) store.set(`${ORIGIN}__places-saved`, { headers: new Headers() });
      }
      port.reply(said);
    },
  };
  const listeners = {};
  const context = {
    console, URL, clearTimeout, Promise, Set, Math,
    setTimeout: (run, ms) => setTimeout(run, fast && ms >= 1000 ? 5 : ms),
    APP_CACHE_VERSION: "v7",
    DATA_CACHE_VERSION: "v3",
    Native: { isNative: native },
    nav3dEnabled: () => nav && !failed,
    nav3dAllowed: () => true,
    nav3dPreferenceOn: () => nav,
    map3dPreferenceOn: () => true,
    placesMapSupported: () => true,
    state: { dataLoaded: true },
    placesMap3d: { loading: false },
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
  return { context, asked, told, stores, size, takesCharge, run, save: () => run("offline3dRun()"), press: () => { run("offline3d.asked = true"); return run("offline3dRun()"); }, look: () => run("offline3dLook()"), view: () => JSON.parse(run("JSON.stringify(offline3dView())")) };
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

test("nothing is saved by itself with navigation off, after the 3D map failed, while saving data, on 3G, or where the signal is not known to be good", async () => {
  for (const options of [{ nav: false }, { failed: true }, { connection: { saveData: true, effectiveType: "4g" } }, { connection: { effectiveType: "3g" } }, { connection: { effectiveType: "2g" } }, { connection: null }, { controller: false }]) {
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
  const app = page({ fast: true, answer: (file) => (file.endsWith("a.webp") ? null : { ok: true }) });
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
  assert.ok(filled.asked.length <= 3);
  assert.equal(filled.view().status, "full");
});

test("the iPhone app has the files in it: ready, with nothing fetched", async () => {
  const app = page({ native: true });
  await app.look();
  await app.save();
  assert.deepEqual(app.view(), { status: "ready", text: "Ready offline" });
  assert.deepEqual(app.asked, []);
});
