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
const everything = (list) => [...["engine", "shared", "phone", "wide"].flatMap((part) => Object.keys(list[part])), ...list.route];

test("the committed list of the 3D map's files is up to date", () => {
  // The owner edits buildings.json by hand, with no rebuild: its size is only a part of a percentage.
  const sizes = (list) => { delete list.shared["data/places-map/buildings.json"]; return list; };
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

// The page: a list of five files and one of route data, the caches as a set of addresses, and a worker that answers each file.
const ORIGIN = "https://app.test/";
const LIST = { engine: { "js/places-map-3d.js": 4e6 }, shared: { "data/places-map/a.webp": 3e6 }, phone: { "data/places-map/p.webp": 3e6 }, wide: { "data/places-map/w.webp": 9e6 }, route: ["data/walks.json"] };

function page({ native = false, nav = true, connection = { effectiveType: "4g" }, good = false, estimate = { quota: 1e9, usage: 0 }, answer = () => ({ ok: true }) } = {}) {
  const kept = new Set();
  const asked = [];
  const context = {
    console, URL, setTimeout, clearTimeout, Promise, Set, Math,
    Native: { isNative: native },
    nav3dEnabled: () => context.nav,
    nav3dPreferenceOn: () => true,
    nav,
    state: { dataLoaded: true },
    placesMap3d: { loading: false },
    placesMapBusy: () => false,
    placesMapSignalGood: () => context.good,
    good,
    placesMapStage: () => ({ clientWidth: 390 }),
    placesMapEngine: () => "js/places-map-3d.js?v=7",
    requestPersistentStorage: () => {},
    document: { baseURI: ORIGIN, visibilityState: "visible", getElementById: () => null },
    navigator: {
      onLine: true,
      connection,
      storage: { estimate: async () => estimate },
      serviceWorker: { controller: { postMessage: ({ url }, [port]) => { asked.push(url.replace(ORIGIN, "")); const said = answer(asked.at(-1), context); if (said.ok) kept.add(url); port.reply(said); } } },
    },
    MessageChannel: class {
      constructor() {
        this.port1 = { close: () => {}, onmessage: null };
        this.port2 = { reply: (data) => setImmediate(() => this.port1.onmessage({ data })) };
      }
    },
    fetch: async () => ({ ok: true, json: async () => JSON.parse(JSON.stringify(LIST)) }),
    caches: { match: async (url) => (kept.has(url) ? {} : undefined) },
  };
  context.window = context;
  context.window.innerWidth = 390;
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/places-map-offline.js"), "utf8"), context);
  const run = (code) => vm.runInContext(code, context);
  return { context, asked, kept, run, save: () => run("offline3dRun()"), look: () => run("offline3dLook()"), view: () => JSON.parse(run("JSON.stringify(offline3dView())")) };
}

test("saving asks for this width's files and the route data, the engine by its release's address, and then says it is ready", async () => {
  const app = page();
  await app.save();
  assert.deepEqual(app.asked.sort(), ["data/places-map/a.webp", "data/places-map/p.webp", "data/walks.json", "js/places-map-3d.js?v=7"]);
  assert.deepEqual(app.view(), { status: "ready", text: "Ready offline" });
  app.asked.length = 0;
  await app.save();
  assert.deepEqual(app.asked, [], "what is kept is not asked for again");
});

test("ready is what the caches hold now, the route data included", async () => {
  const app = page();
  await app.save();
  app.kept.delete(`${ORIGIN}data/walks.json`);
  await app.look();
  assert.deepEqual(app.view(), { status: "missing", text: "Not saved yet. About 1 MB.", button: "Save now" });
});

test("nothing is saved by itself with navigation off, while saving data, on 3G, or where the signal is not known to be good", async () => {
  for (const options of [{ nav: false }, { connection: { saveData: true, effectiveType: "4g" } }, { connection: { effectiveType: "3g" } }, { connection: { effectiveType: "2g" } }, { connection: null }]) {
    const app = page(options);
    await app.save();
    assert.deepEqual(app.asked, [], JSON.stringify(options));
  }
  const known = page({ connection: null, good: true });
  await known.save();
  assert.equal(known.asked.length, 4);
});

test("Save now saves over a slow connection, and says how much there is until then", async () => {
  const app = page({ connection: { effectiveType: "3g" } });
  await app.look();
  assert.deepEqual(app.view(), { status: "missing", text: "Not saved yet. About 10 MB.", button: "Save now" });
  app.run("offline3d.asked = true");
  await app.save();
  assert.equal(app.view().text, "Ready offline");
});

test("a page put away or gone offline stops the save, which goes on from there", async () => {
  for (const lose of [(context) => { context.document.visibilityState = "hidden"; }, (context) => { context.navigator.onLine = false; }]) {
    let first = true;
    const app = page({ answer: (file, context) => { if (first) lose(context); first = false; return { ok: true }; } });
    await app.save();
    assert.ok(app.asked.length <= 3, "no more are asked for");
    assert.equal(app.kept.size, app.asked.length);
    if (app.context.navigator.onLine === false) assert.match(app.view().text, /^No connection\. \d+% saved\.$/);
    app.context.document.visibilityState = "visible";
    app.context.navigator.onLine = true;
    await app.save();
    assert.equal(app.kept.size, 4);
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

test("a phone with no room is not filled: by what it says it has, or when a file will not go in", async () => {
  const little = page({ estimate: { quota: 20e6, usage: 5e6 } });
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
