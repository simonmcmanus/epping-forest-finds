"use strict";
// The native shell's three moving parts (spec/spec-native.md): the js/native.js capability layer,
// executed against a fake Capacitor at the boundary; the www sync that decides what ships inside
// the app binary; and the CORS edge function the bundled app's API calls go through.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { makeTempDir } = require("./helpers/make-temp-dir");
const vm = require("vm");

const ROOT = path.join(__dirname, "..");
const NATIVE_SOURCE = fs.readFileSync(path.join(ROOT, "js", "native.js"), "utf8");
const PRODUCTION_ORIGIN = "https://www.eppingforestfinds.uk";

// Runs js/native.js in a page-like context. `capacitor` stands in for what the shell injects;
// `routes` answers fetch() by URL (anything else is a plain { ok: true }).
function loadNative({ capacitor = null, permissionsState = "prompt", apiBase, bundle, storage = {}, session = new Map(), routes = {}, location = "capacitor://localhost/nearby#tree=r1", document, abortSignal = AbortSignal, urlClass = URL } = {}) {
  const requested = [];
  const inits = [];
  const timers = [];
  const listeners = new Map();
  const store = new Map(Object.entries(storage));
  const browserGeolocation = { getCurrentPosition() {}, watchPosition() {}, clearWatch() {} };
  const opened = [];
  const window = {
    fetch: async (url, init) => {
      requested.push(url);
      inits.push({ url, init });
      const route = routes[url];
      if (typeof route === "function") return route(url, init);
      if (!route) return { ok: true };
      const bytes = Buffer.from(typeof route === "string" ? route : JSON.stringify(route));
      return {
        ok: true,
        json: async () => JSON.parse(bytes.toString()),
        arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length),
      };
    },
    addEventListener(type, fn) { listeners.set(type, [...(listeners.get(type) || []), fn]); },
    removeEventListener(type, fn) { listeners.set(type, (listeners.get(type) || []).filter((f) => f !== fn)); },
    location: new URL(location),
    sessionStorage: { getItem: (key) => (session.has(key) ? session.get(key) : null), setItem: (key, value) => session.set(key, String(value)) },
    open: (url, target) => opened.push({ url, target }),
  };
  if (capacitor) window.Capacitor = capacitor;
  if (apiBase) window.__FOREST_FINDS_API_BASE__ = apiBase;
  if (bundle) window.__FOREST_FINDS_BUNDLE__ = bundle;
  const context = {
    window,
    ...(document ? { document } : {}),
    setTimeout: (fn, ms) => { const timer = { fn, ms, live: true }; timers.push(timer); return timer; },
    clearTimeout: (timer) => { if (timer) timer.live = false; },
    AbortSignal: abortSignal,
    AbortController,
    DOMException,
    navigator: {
      onLine: true,
      geolocation: browserGeolocation,
      permissions: { query: async () => ({ state: permissionsState }) },
    },
    localStorage: {
      getItem: (key) => (store.has(key) ? store.get(key) : null),
      setItem: (key, value) => store.set(key, String(value)),
      removeItem: (key) => store.delete(key),
    },
    crypto: globalThis.crypto,
    TextDecoder,
    TextEncoder,
    URLSearchParams,
    URL: urlClass,
    Promise,
  };
  // js/native.js marks the page on Android.
  if (capacitor && capacitor.getPlatform && capacitor.getPlatform() === "android") context.document = { documentElement: { classList: { add() {} } }, addEventListener() {} };
  context.globalThis = context;
  if (document) context.document = document;
  vm.createContext(context);
  vm.runInContext(NATIVE_SOURCE, context);
  const fire = (type) => (listeners.get(type) || []).slice().forEach((fn) => fn({ type }));
  const runTimers = () => { for (const timer of timers.splice(0)) if (timer.live) { timer.live = false; timer.fn(); } };
  return { Native: context.Native, window, requested, inits, timers, runTimers, browserGeolocation, fire, store, opened, context };
}

function fakeCapacitor({ platform = "ios", permission = "granted", position, failWith, plugins = {} } = {}) {
  const calls = { clearWatch: [] };
  let watchCallback = null;
  return {
    calls,
    emitWatch: (pos, err) => watchCallback(pos, err),
    isNativePlatform: () => true,
    getPlatform: () => platform,
    Plugins: {
      Geolocation: {
        checkPermissions: async () => ({ location: permission, coarseLocation: permission }),
        getCurrentPosition: async () => {
          if (failWith) throw new Error(failWith);
          return position;
        },
        watchPosition: (options, callback) => { watchCallback = callback; return "watch-7"; },
        clearWatch: async ({ id }) => { calls.clearWatch.push(id); },
      },
      ...plugins,
    },
  };
}

const FIX = { timestamp: 1, coords: { latitude: 51.665, longitude: 0.045, accuracy: 8 } };

test("on the web nothing changes: same-origin API calls and the browser's own geolocation", async () => {
  const { Native, window, requested, browserGeolocation } = loadNative();
  assert.equal(Native.isNative, false);
  assert.equal(Native.platform, "web");
  await window.fetch("/api/track");
  assert.deepEqual(requested, ["/api/track"]);
  assert.equal(Native.geolocation, browserGeolocation);
  assert.equal(Native.compassNeedsPrompt, true, "iOS Safari still needs its in-app compass ask");
  assert.equal(await Native.locationPermissionState(), "prompt");
});

test("without AbortSignal.timeout (Safari before 16), a request's time limit still fires", () => {
  const abortSignal = {};
  const { runTimers, timers } = loadNative({ abortSignal });
  const signal = abortSignal.timeout(5000);
  assert.equal(signal.aborted, false);
  assert.deepEqual(timers.map((timer) => timer.ms), [5000]);
  runTimers();
  assert.equal(signal.aborted, true);
  assert.equal(signal.reason.name, "TimeoutError");
});

test("in the app, API calls go to the website and bundled files stay local", async () => {
  const { window, requested } = loadNative({ capacitor: fakeCapacitor() });
  await window.fetch("/api/track");
  await window.fetch("/.netlify/functions/report-missing-data");
  await window.fetch("data/trees/index.json");
  assert.deepEqual(requested, [
    `${PRODUCTION_ORIGIN}/api/track`,
    `${PRODUCTION_ORIGIN}/.netlify/functions/report-missing-data`,
    "data/trees/index.json",
  ]);
});

test("a build pointed at another deployment sends its API calls there", async () => {
  const { window, requested } = loadNative({ capacitor: fakeCapacitor(), apiBase: "https://deploy-preview-1--example.netlify.app" });
  await window.fetch("/api/cows?center=1,2");
  assert.deepEqual(requested, ["https://deploy-preview-1--example.netlify.app/api/cows?center=1,2"]);
});

test("in the app, location comes from the native plugin through the browser's callback API", async () => {
  const capacitor = fakeCapacitor({ position: FIX });
  const { Native, browserGeolocation } = loadNative({ capacitor });
  assert.notEqual(Native.geolocation, browserGeolocation, "never WebKit's own geolocation, which prompts a second time");
  const position = await new Promise((resolve, reject) => Native.geolocation.getCurrentPosition(resolve, reject));
  assert.equal(position.coords.latitude, 51.665);
});

test("a refusal in the app reports PERMISSION_DENIED, so the app remembers it like a browser refusal", async () => {
  const { Native } = loadNative({ capacitor: fakeCapacitor({ permission: "denied", failWith: "Location permission was denied" }) });
  const error = await new Promise((resolve) => Native.geolocation.getCurrentPosition(() => {}, resolve));
  assert.equal(error.code, 1);
});

test("a fix that does not arrive in time reports TIMEOUT, not a refusal", async () => {
  const { Native } = loadNative({ capacitor: fakeCapacitor({ permission: "granted", failWith: "Location request timed out" }) });
  const error = await new Promise((resolve) => Native.geolocation.getCurrentPosition(() => {}, resolve));
  assert.equal(error.code, 3);
});

test("a native watch delivers each fix and stops the plugin's watch when cleared", async () => {
  const capacitor = fakeCapacitor();
  const { Native } = loadNative({ capacitor });
  const fixes = [];
  const id = Native.geolocation.watchPosition((pos) => fixes.push(pos));
  capacitor.emitWatch(FIX);
  assert.equal(fixes.length, 1);
  Native.geolocation.clearWatch(id);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(capacitor.calls.clearWatch, ["watch-7"]);
  capacitor.emitWatch(FIX);
  assert.equal(fixes.length, 1, "nothing is delivered once cleared");
});

test("the native permission state answers in the same terms as the browser's", async () => {
  for (const [plugin, expected] of [["granted", "granted"], ["denied", "denied"], ["prompt", "prompt"], ["prompt-with-rationale", "prompt"]]) {
    const { Native } = loadNative({ capacitor: fakeCapacitor({ permission: plugin }) });
    assert.equal(await Native.locationPermissionState(), expected, plugin);
  }
});

test("in the app the compass is never asked for: the first tap collects the shell's grant silently", async () => {
  const { Native, window, fire } = loadNative({ capacitor: fakeCapacitor() });
  assert.equal(Native.compassNeedsPrompt, false);
  let asked = 0;
  window.DeviceOrientationEvent = { requestPermission: async () => { asked += 1; return "granted"; } };
  let granted = 0;
  Native.unlockMotionOnFirstGesture(() => { granted += 1; });
  fire("touchend");
  fire("click");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(asked, 1, "collected once, on the first tap only");
  assert.equal(granted, 1);
});

test("on the web the first tap is never used to ask for the compass", async () => {
  const { Native, window, fire } = loadNative();
  let asked = 0;
  window.DeviceOrientationEvent = { requestPermission: async () => { asked += 1; return "granted"; } };
  Native.unlockMotionOnFirstGesture(() => {});
  fire("click");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(asked, 0);
});

// --- Native features ------------------------------------------------------------------------

const crypto = require("crypto");
const sha = (text) => crypto.createHash("sha256").update(text).digest("hex");

function withPlugins(extra) {
  const capacitor = fakeCapacitor();
  Object.assign(capacitor.Plugins, extra);
  capacitor.convertFileSrc = (uri) => `capacitor://localhost/_capacitor_file_${uri.replace(/^file:\/\//, "")}`;
  return capacitor;
}

test("the native heading delivers every reading to the map, from one listener however often it is started", async () => {
  const calls = { start: 0, stop: 0, listeners: [], located: [] };
  const ForestHeading = {
    addListener: (event, fn) => { calls.listeners.push({ event, fn }); return { remove() {} }; },
    start: async () => { calls.start += 1; return { started: true }; },
    stop: async () => { calls.stop += 1; },
    setLocation: async (where) => { calls.located.push(where); },
  };
  const { Native } = loadNative({ capacitor: withPlugins({ ForestHeading }) });
  const readings = [];
  assert.equal(await Native.heading.start((r) => readings.push(r)), true);
  await Native.heading.start((r) => readings.push(r));
  assert.equal(calls.listeners.length, 1, "restarting after the background adds no second listener");
  calls.listeners[0].fn({ trueHeading: 12, magneticHeading: 11, accuracy: 5 });
  assert.equal(readings.length, 1);
  Native.heading.stop();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls.stop, 1);
});

test("the native heading is told where the walker is only when it has moved far enough to matter", () => {
  const located = [];
  const ForestHeading = { addListener() {}, start: async () => ({}), stop: async () => {}, setLocation: async (w) => { located.push(w); } };
  const { Native } = loadNative({ capacitor: withPlugins({ ForestHeading }) });
  Native.heading.setLocation(51.66, 0.04);
  Native.heading.setLocation(51.661, 0.041);
  Native.heading.setLocation(52.2, 0.12);
  assert.deepEqual(located.map((w) => w.latitude), [51.66, 52.2]);
});

test("on the web there is no native heading, and keep-awake and haptics do nothing", () => {
  const { Native } = loadNative();
  assert.equal(Native.heading, null);
  Native.keepAwake.set(true);
  assert.equal(Native.keepAwake.active, false);
  for (const tick of ["rail", "select", "arrive", "reward", "tap", "celebrate"]) Native.haptics[tick]();
});

test("in the shell each tick has its own strength: light for taps, medium for coins, success for arriving", async () => {
  const felt = [];
  const Haptics = {
    impact: async ({ style }) => felt.push(`impact ${style}`),
    notification: async ({ type }) => felt.push(`notification ${type}`),
  };
  const { Native } = loadNative({ capacitor: withPlugins({ Haptics }) });
  for (const tick of ["rail", "select", "arrive", "reward", "tap"]) Native.haptics[tick]();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(felt, ["impact LIGHT", "impact LIGHT", "notification SUCCESS", "impact MEDIUM", "impact LIGHT"]);
});

test("in the shell a celebration is a run of strong pulses over a few hundred milliseconds, ending in success", async () => {
  const felt = [];
  const Haptics = {
    impact: async ({ style }) => felt.push(`impact ${style}`),
    notification: async ({ type }) => felt.push(`notification ${type}`),
  };
  const { Native, context, runTimers } = loadNative({ capacitor: withPlugins({ Haptics }) });
  const delays = [];
  const later = context.setTimeout;
  context.setTimeout = (fn, ms) => { delays.push(ms); return later(fn, ms); };
  Native.haptics.celebrate();
  runTimers();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(felt, ["impact HEAVY", "impact HEAVY", "impact HEAVY", "impact HEAVY", "notification SUCCESS"]);
  assert.equal(new Set(delays).size, 5, "each at its own moment, not one tick");
  assert.ok(Math.max(...delays) >= 300 && Math.max(...delays) < 700, "it lasts, without dragging on");
});

test("a shell built without the haptics plugin stays quiet rather than failing", async () => {
  const { Native } = loadNative({ capacitor: withPlugins({}) });
  for (const tick of ["rail", "select", "arrive", "reward", "tap", "celebrate"]) assert.doesNotThrow(() => Native.haptics[tick]());
  await new Promise((resolve) => setImmediate(resolve));
});

test("the screen is asked to stay awake once when navigation starts and released once when it ends", async () => {
  const asked = [];
  const KeepAwake = { keepAwake: async () => asked.push("awake"), allowSleep: async () => asked.push("sleep") };
  const { Native } = loadNative({ capacitor: withPlugins({ KeepAwake }) });
  Native.keepAwake.set(true);
  Native.keepAwake.set(true);
  Native.keepAwake.set(false);
  Native.keepAwake.set(false);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(asked, ["awake", "sleep"]);
});

test("sharing from the app sends the website address of the screen, never the app's own", async () => {
  const shared = [];
  const Share = { share: async (what) => { shared.push(what); } };
  const { Native } = loadNative({ capacitor: withPlugins({ Share }), location: "capacitor://localhost/nearby#tree=r17338" });
  assert.equal(await Native.share({ title: "English Oak" }), "shared");
  assert.equal(shared[0].url, `${PRODUCTION_ORIGIN}/nearby#tree=r17338`);
});

test("the public site's address is the production origin whatever host the page runs on, so a share never points at a preview", () => {
  for (const location of ["https://deploy-preview-12--forest.netlify.app/nearby", "http://localhost:8080/nearby", "capacitor://localhost/nearby"]) {
    const { Native } = loadNative({ location });
    assert.equal(Native.productionOrigin, PRODUCTION_ORIGIN);
  }
});

test("the app reports the store version and build it was installed as", async () => {
  const App = { getInfo: async () => ({ version: "1.0.0", build: "42" }) };
  const { Native } = loadNative({ capacitor: withPlugins({ App }) });
  assert.deepEqual({ ...(await Native.appInfo()) }, { version: "1.0.0", build: "42" });
  assert.equal(await loadNative().Native.appInfo(), null);
});

// --- Recording a walk for Apple Health (iOS shell only) ---

function fakeRecorder(overrides = {}) {
  const walk = { state: "recording", walkId: "w1", title: "A walk", distanceMetres: 120, durationSeconds: 90 };
  return {
    available: async () => ({ available: true }),
    start: async (options) => ({ started: true, options }),
    status: async () => walk,
    finish: async () => ({ ...walk, state: "finished" }),
    save: async () => ({ saved: true, route: true }),
    discard: async () => ({ ...walk, state: "idle" }),
    ...overrides,
  };
}

const recorderCapacitor = (platform, recorder) =>
  fakeCapacitor({ platform, plugins: recorder ? { ForestWalkRecorder: recorder } : {} });

test("walk recording is offered only in the iOS app that carries the recorder: not on the web, Android or an older build", () => {
  assert.equal(loadNative().Native.walkRecorder, null);
  const document = { documentElement: { classList: { add() {} } }, addEventListener() {} };
  assert.equal(loadNative({ capacitor: recorderCapacitor("android", fakeRecorder()), document }).Native.walkRecorder, null);
  assert.equal(loadNative({ capacitor: recorderCapacitor("ios") }).Native.walkRecorder, null);
});

test("in the iOS app a walk can be started, followed, finished, saved and thrown away", async () => {
  const { walkRecorder } = loadNative({ capacitor: recorderCapacitor("ios", fakeRecorder()) }).Native;
  assert.equal((await walkRecorder.available()).available, true);
  const started = await walkRecorder.start({ walkId: "w1", title: "A walk" });
  assert.equal(started.started, true);
  assert.deepEqual({ ...started.options }, { walkId: "w1", title: "A walk" });
  assert.equal((await walkRecorder.status()).distanceMetres, 120);
  assert.equal((await walkRecorder.finish()).state, "finished");
  assert.equal((await walkRecorder.save()).saved, true);
  assert.equal((await walkRecorder.discard()).state, "idle");
});

test("a recorder that fails answers with a plain failure instead of an error", async () => {
  const fail = async () => { throw new Error("bridge"); };
  const throwing = () => { throw new Error("bridge"); };
  for (const broken of [fail, throwing]) {
    const recorder = fakeRecorder({ available: broken, start: broken, status: broken, finish: broken, save: broken, discard: broken });
    const { walkRecorder } = loadNative({ capacitor: recorderCapacitor("ios", recorder) }).Native;
    assert.deepEqual({ ...await walkRecorder.available() }, { available: false });
    assert.deepEqual({ ...await walkRecorder.start({ walkId: "w1", title: "A walk" }) }, { started: false });
    assert.deepEqual({ ...await walkRecorder.status() }, { state: "idle" });
    assert.deepEqual({ ...await walkRecorder.finish() }, { state: "idle" });
    assert.deepEqual({ ...await walkRecorder.save() }, { saved: false, reason: "failed" });
    assert.deepEqual({ ...await walkRecorder.discard() }, { state: "idle" });
  }
});

// A fake app-storage that records what was written.
function fakeFilesystem() {
  const files = new Map();
  return {
    files,
    writeFile: async ({ path: filePath, data, directory, encoding }) => {
      assert.equal(directory, "DATA");
      assert.equal(encoding, "utf8");
      files.set(filePath, data);
      return { uri: `file:///data/${filePath}` };
    },
  };
}

const BUNDLE = { dataVersion: "v43", generatedAt: "2026-10-27T00:00:00.000Z" };
const OLD_TREES = '{"trees":1}';
const NEW_TREES = '{"trees":2}';
const PATHS = '{"paths":1}';
const bundledManifest = { dataVersion: "v43", files: { "data/trees/index.json": { sha256: sha(OLD_TREES) }, "data/local-paths.geojson": { sha256: sha(PATHS) } } };
const liveManifest = { dataVersion: "v44", files: { "data/trees/index.json": { sha256: sha(NEW_TREES) }, "data/local-paths.geojson": { sha256: sha(PATHS) } } };
const dataRoutes = (treesBody = NEW_TREES) => ({
  [`${PRODUCTION_ORIGIN}/data/manifest.json`]: liveManifest,
  "data/manifest.json": bundledManifest,
  [`${PRODUCTION_ORIGIN}/data/trees/index.json`]: treesBody,
});

test("a data update downloads only the files the website has changed, and they are used from the next launch", async () => {
  const Filesystem = fakeFilesystem();
  const first = loadNative({ capacitor: withPlugins({ Filesystem }), bundle: BUNDLE, routes: dataRoutes() });
  const result = await first.Native.data.checkForUpdates();
  assert.equal(result.status, "updated");
  assert.deepEqual([...result.updated], ["data/trees/index.json"]);
  assert.ok(!first.requested.includes(`${PRODUCTION_ORIGIN}/data/local-paths.geojson`), "an unchanged file is never downloaded");
  assert.deepEqual([...Filesystem.files.values()], [NEW_TREES]);

  // This launch keeps loading what it started with.
  await first.window.fetch("data/trees/index.json");
  assert.equal(first.requested.at(-1), "data/trees/index.json");

  // The next launch loads the downloaded copy, and reports the new data release.
  const next = loadNative({ capacitor: withPlugins({ Filesystem }), bundle: BUNDLE, storage: Object.fromEntries(first.store) });
  await next.window.fetch("./data/trees/index.json");
  assert.match(next.requested.at(-1), /^capacitor:\/\/localhost\/_capacitor_file_.*data-updates\/[0-9a-f]{64}\.json$/);
  await next.window.fetch("data/local-paths.geojson");
  assert.equal(next.requested.at(-1), "data/local-paths.geojson");
  assert.equal(next.Native.data.activeVersion, "v44");
});

test("a downloaded file that does not match the website's manifest is never used", async () => {
  const Filesystem = fakeFilesystem();
  const app = loadNative({ capacitor: withPlugins({ Filesystem }), bundle: BUNDLE, routes: dataRoutes('{"trees":"tampered"}') });
  const result = await app.Native.data.checkForUpdates();
  assert.equal(result.status, "failed");
  assert.equal(Filesystem.files.size, 0);
  const next = loadNative({ capacitor: withPlugins({ Filesystem }), bundle: BUNDLE, storage: Object.fromEntries(app.store) });
  await next.window.fetch("data/trees/index.json");
  assert.equal(next.requested.at(-1), "data/trees/index.json");
  assert.equal(next.Native.data.activeVersion, "v43", "an incomplete update does not claim the new release");
});

test("the website is asked about data at most once a day unless the person asks", async () => {
  const Filesystem = fakeFilesystem();
  const app = loadNative({ capacitor: withPlugins({ Filesystem }), bundle: BUNDLE, routes: dataRoutes() });
  await app.Native.data.checkForUpdates();
  assert.equal((await app.Native.data.checkForUpdates()).status, "skipped");
  assert.equal((await app.Native.data.checkForUpdates({ force: true })).status, "current");
});

test("data downloaded for an older install is dropped once the app update bundles newer data", async () => {
  const Filesystem = fakeFilesystem();
  const first = loadNative({ capacitor: withPlugins({ Filesystem }), bundle: BUNDLE, routes: dataRoutes() });
  await first.Native.data.checkForUpdates();
  const updatedApp = loadNative({ capacitor: withPlugins({ Filesystem }), bundle: { dataVersion: "v45", generatedAt: "2026-11-03T00:00:00.000Z" }, storage: Object.fromEntries(first.store) });
  await updatedApp.window.fetch("data/trees/index.json");
  assert.equal(updatedApp.requested.at(-1), "data/trees/index.json");
  assert.equal(updatedApp.Native.data.activeVersion, "v45");
});

test("the 3D shapes' faces stay as the installed app has them, with its engine and sheets, and are inside it", () => {
  const { isDataFile } = require("../scripts/lib/data-manifest.js");
  const files = fs.readdirSync(path.join(ROOT, "data", "places-map", "shapes")).map((name) => `data/places-map/shapes/${name}`);
  assert.ok(files.length > 0);
  assert.deepEqual(files.filter(isDataFile), [], "not in the daily data updates");
  assert.deepEqual(require("../native/scripts/sync-www.js").selectFiles(files), files, "in the binary");
});

test("on the web there are no data updates to make: the service worker keeps data fresh", () => {
  assert.equal(loadNative().Native.data, null);
});

// --- What ships inside the binary ------------------------------------------------------------

const { sync, compactJson, FORBIDDEN } = require("../native/scripts/sync-www.js");
let built;
function builtWww() {
  if (!built) {
    const out = makeTempDir("ff-www-");
    built = { out, result: sync({ root: ROOT, out, apiBase: "" }) };
  }
  return built;
}

// The entry page with the one script the sync adds removed (see the test after next).
function entryPageWithoutHeadScript(out) {
  return fs.readFileSync(path.join(out, "index.html"), "utf8").replace(/<script>window\.__FOREST_FINDS_[^<]*<\/script>\n  /, "");
}

test("the app binary's entry page is the map app, never the marketing homepage", () => {
  const { out } = builtWww();
  assert.equal(entryPageWithoutHeadScript(out), fs.readFileSync(path.join(ROOT, "app.html"), "utf8"));
});

test("the app binary names the data release it carries, before any app script runs", () => {
  const { out, result } = builtWww();
  const html = fs.readFileSync(path.join(out, "index.html"), "utf8");
  const firstScript = html.slice(html.indexOf("<script"));
  assert.ok(firstScript.startsWith(`<script>window.__FOREST_FINDS_BUNDLE__ = ${JSON.stringify(result.bundle)};</script>`));
  const manifest = JSON.parse(fs.readFileSync(path.join(out, "data", "manifest.json"), "utf8"));
  assert.equal(manifest.generatedAt, result.bundle.generatedAt);
  assert.ok(manifest.files["data/trees/index.json"].sha256.match(/^[0-9a-f]{64}$/));
});

test("the app binary carries no admin dashboard, server code or source artwork", () => {
  const { out } = builtWww();
  for (const forbidden of ["admin.html", "js/admin.js", "css/admin.css", "netlify", "server.js", "scripts", "spec", "test", "data/icons/src", "data/tracking"]) {
    assert.equal(fs.existsSync(path.join(out, forbidden)), false, forbidden);
  }
});

test("the site's root app-links.json is refused by the binary's never-ship list, and absent from the built app", () => {
  assert.equal(FORBIDDEN.some((re) => re.test("app-links.json")), true);
  assert.equal(FORBIDDEN.some((re) => re.test("js/app.js")), false);
  assert.equal(fs.existsSync(path.join(builtWww().out, "app-links.json")), false);
});

test("every script, stylesheet and icon the app page links is in the app binary (cross-file invariant)", () => {
  const { out } = builtWww();
  const html = fs.readFileSync(path.join(ROOT, "app.html"), "utf8");
  const refs = [...html.matchAll(/(?:src|href)="\/?((?:js|css|data)\/[^"?#]+|cookie-consent\.js|manifest\.webmanifest|terms\.html)"/g)].map((m) => m[1]);
  assert.ok(refs.length > 20);
  for (const ref of refs) assert.ok(fs.existsSync(path.join(out, ref)), ref);
});

test("every app-shell file the offline service worker caches is in the app binary too (cross-file invariant)", () => {
  const { out } = builtWww();
  const sw = fs.readFileSync(path.join(ROOT, "sw.js"), "utf8");
  const shell = sw.slice(sw.indexOf("const APP_SHELL"), sw.indexOf("];", sw.indexOf("const APP_SHELL")));
  const files = [...shell.matchAll(/"\.\/([^"]+)"/g)].map((m) => m[1]);
  assert.ok(files.length > 20);
  // app.html ships as the shell's entry page, index.html.
  for (const file of files) assert.ok(fs.existsSync(path.join(out, file === "app.html" ? "index.html" : file)), file);
});

test("every dataset the offline service worker caches is in the app binary too (cross-file invariant)", () => {
  const { out } = builtWww();
  const sw = fs.readFileSync(path.join(ROOT, "sw.js"), "utf8");
  const dataFiles = [...sw.matchAll(/"\.\/(data\/[^"]+)"/g)].map((m) => m[1]);
  assert.ok(dataFiles.length > 20);
  for (const file of dataFiles) assert.ok(fs.existsSync(path.join(out, file)), file);
});

test("bundled GeoJSON keeps its properties and rounds only geometry, to six decimals", () => {
  const source = JSON.stringify({
    type: "FeatureCollection",
    features: [{ type: "Feature", properties: { name: "Oak", girth: 4.123456789 }, geometry: { type: "Point", coordinates: [0.0451234567, 51.6651234567] } }],
  }, null, 2);
  const compact = JSON.parse(compactJson(source, true));
  assert.deepEqual(compact.features[0].geometry.coordinates, [0.045123, 51.665123]);
  assert.equal(compact.features[0].properties.girth, 4.123456789);
});

test("a build for another deployment names it before any app script runs", () => {
  const out = makeTempDir("ff-www-");
  sync({ root: ROOT, out, apiBase: "https://deploy-preview-1--example.netlify.app" });
  const html = fs.readFileSync(path.join(out, "index.html"), "utf8");
  const firstScript = html.indexOf("<script");
  assert.ok(html.slice(firstScript).startsWith('<script>window.__FOREST_FINDS_API_BASE__ = "https://deploy-preview-1--example.netlify.app";'));
});

// --- CORS for the bundled app ------------------------------------------------------------------

async function loadEdgeFunction() {
  const source = fs.readFileSync(path.join(ROOT, "netlify", "edge-functions", "native-cors.js"), "utf8");
  return import(`data:text/javascript,${encodeURIComponent(source)}`);
}

function edgeContext(body = "ok") {
  const context = { reached: 0, next: async () => { context.reached += 1; return new Response(body, { status: 200, headers: { "Content-Type": "text/plain" } }); } };
  return context;
}

test("the app's preflight is answered for both native WebView origins", async () => {
  const { default: handler } = await loadEdgeFunction();
  for (const origin of ["capacitor://localhost", "https://localhost"]) {
    const context = edgeContext();
    const response = await handler(new Request("https://www.eppingforestfinds.uk/api/cows", {
      method: "OPTIONS",
      headers: { Origin: origin, "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "content-type" },
    }), context);
    assert.equal(response.status, 204);
    assert.equal(response.headers.get("access-control-allow-origin"), origin);
    assert.match(response.headers.get("access-control-allow-methods"), /POST/);
    assert.equal(response.headers.get("access-control-allow-headers"), "Content-Type");
    assert.equal(context.reached, 0, "a preflight never reaches the function");
  }
});

test("a preflight asking for extra request headers is granted Content-Type only", async () => {
  const { default: handler } = await loadEdgeFunction();
  const response = await handler(new Request("https://www.eppingforestfinds.uk/api/cows", {
    method: "OPTIONS",
    headers: { Origin: "https://localhost", "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "content-type, authorization, x-admin-key" },
  }), edgeContext());
  assert.equal(response.headers.get("access-control-allow-headers"), "Content-Type");
});

test("the app's real request reaches the function and comes back readable by the app", async () => {
  const { default: handler } = await loadEdgeFunction();
  const context = edgeContext("tracked");
  const response = await handler(new Request("https://www.eppingforestfinds.uk/api/track", { method: "POST", headers: { Origin: "capacitor://localhost" } }), context);
  assert.equal(context.reached, 1);
  assert.equal(await response.text(), "tracked");
  assert.equal(response.headers.get("access-control-allow-origin"), "capacitor://localhost");
  assert.equal(response.headers.get("access-control-allow-credentials"), null, "no cookies are ever allowed cross-origin");
});

test("any other origin passes through untouched, with no CORS grant", async () => {
  const { default: handler } = await loadEdgeFunction();
  for (const origin of ["https://evil.example", null]) {
    const context = edgeContext();
    const headers = origin ? { Origin: origin } : {};
    const response = await handler(new Request("https://www.eppingforestfinds.uk/api/track", { method: "POST", headers }), context);
    assert.equal(context.reached, 1);
    assert.equal(response.headers.get("access-control-allow-origin"), null);
  }
});

test("the iOS project ships the store version native/package.json names (cross-file invariant)", () => {
  const { version } = JSON.parse(fs.readFileSync(path.join(ROOT, "native", "package.json"), "utf8"));
  const project = fs.readFileSync(path.join(ROOT, "native", "ios", "App", "App.xcodeproj", "project.pbxproj"), "utf8");
  const declared = [...project.matchAll(/MARKETING_VERSION = ([^;]+);/g)].map((m) => m[1]);
  assert.ok(declared.length > 0);
  assert.deepEqual([...new Set(declared)], [version]);
});

test("the data manifest lists the same datasets whether or not git can be asked (CI containers and builds without .git)", () => {
  const { execFileSync } = require("child_process");
  const script = "const m=require('./scripts/lib/data-manifest.js');console.log(JSON.stringify(m.buildManifest('.').files))";
  const run = (env) => JSON.parse(execFileSync(process.execPath, ["-e", script], { cwd: ROOT, env }).toString());
  const withGit = run(process.env);
  const withoutGit = run({ ...process.env, PATH: "/nonexistent" });
  assert.ok(Object.keys(withGit).length > 20);
  assert.deepEqual(Object.keys(withoutGit), Object.keys(withGit));
});

test("the native build workflow runs only when started by hand, with a platform choice", () => {
  const yaml = fs.readFileSync(path.join(ROOT, ".github", "workflows", "native-build.yml"), "utf8");
  const on = yaml.match(/^on:\n((?:[ \t]+.*\n|\n)+)/m)[1];
  const triggers = [...on.matchAll(/^  (\w+):/gm)].map(([, name]) => name);
  assert.deepEqual(triggers, ["workflow_dispatch"]);
  assert.match(on, /options: \[both, android, ios\]/);
  assert.match(on, /default: both/);
});

test("the TestFlight upload runs only when started by hand", () => {
  const yaml = fs.readFileSync(path.join(ROOT, ".github", "workflows", "testflight.yml"), "utf8");
  const on = yaml.match(/^on:\n((?:[ \t]+.*\n|\n)+)/m)[1];
  const triggers = [...on.matchAll(/^  (\w+):/gm)].map(([, name]) => name);
  assert.deepEqual(triggers, ["workflow_dispatch"]);
});

test("the TestFlight upload stops early and names each signing value that is not set", () => {
  const { spawnSync } = require("child_process");
  const yaml = fs.readFileSync(path.join(ROOT, ".github", "workflows", "testflight.yml"), "utf8");
  const step = yaml.split(/^      - /m).find((s) => s.startsWith("name: Check the signing values are set"));
  const script = step.split(/^        run: \|\n/m)[1].replace(/^ {10}/gm, "");
  const names = ["APP_STORE_CONNECT_KEY_ID", "APP_STORE_CONNECT_ISSUER_ID", "APP_STORE_CONNECT_PRIVATE_KEY", "APPLE_TEAM_ID"];
  const all = Object.fromEntries(names.map((name) => [name, `value-of-${name}`]));
  const run = (env) => spawnSync("bash", ["-e", "-c", script], { env: { PATH: process.env.PATH, ...env }, encoding: "utf8" });

  assert.equal(run(all).status, 0);
  for (const missing of names) {
    const result = run({ ...all, [missing]: "" });
    assert.notEqual(result.status, 0);
    assert.ok(result.stdout.includes(missing), `names ${missing}`);
    for (const other of names.filter((n) => n !== missing)) assert.ok(!result.stdout.includes(other));
    assert.ok(!result.stdout.includes("value-of-"), "never prints a value");
  }
});

// The installed home-screen icon is the PWA's: the oak leaf on the gold gradient tile.
function readPng(file) {
  const zlib = require("zlib");
  const buf = fs.readFileSync(path.join(ROOT, file));
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  const colorType = buf[25];
  assert.equal(buf[24], 8, `${file} is 8-bit`);
  assert.ok(colorType === 2 || colorType === 6, `${file} is RGB or RGBA`);
  const bpp = colorType === 6 ? 4 : 3;
  const chunks = [];
  for (let at = 8; at < buf.length; ) {
    const len = buf.readUInt32BE(at);
    if (buf.toString("ascii", at + 4, at + 8) === "IDAT") chunks.push(buf.subarray(at + 8, at + 8 + len));
    at += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(chunks));
  const stride = width * bpp;
  const px = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    for (let i = 0; i < stride; i++) {
      const x = raw[y * (stride + 1) + 1 + i];
      const a = i >= bpp ? px[y * stride + i - bpp] : 0;
      const b = y ? px[(y - 1) * stride + i] : 0;
      const c = i >= bpp && y ? px[(y - 1) * stride + i - bpp] : 0;
      let v = x;
      if (filter === 1) v += a;
      else if (filter === 2) v += b;
      else if (filter === 3) v += (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      px[y * stride + i] = v & 255;
    }
  }
  const at = (x, y) => {
    const o = y * stride + x * bpp;
    return { r: px[o], g: px[o + 1], b: px[o + 2], a: bpp === 4 ? px[o + 3] : 255 };
  };
  return { width, height, at };
}

const near = (pixel, [r, g, b]) => Math.abs(pixel.r - r) < 4 && Math.abs(pixel.g - g) < 4 && Math.abs(pixel.b - b) < 4;
const GOLD_TOP = [247, 220, 130];
const GOLD_BOTTOM = [226, 161, 60];

test("the native app icon is the oak leaf on the PWA's gold tile, full bleed and opaque", () => {
  for (const file of ["native/resources/icon-only.png", "native/ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png"]) {
    const icon = readPng(file);
    assert.equal(icon.width, 1024);
    assert.equal(icon.height, 1024);
    assert.ok(near(icon.at(0, 0), GOLD_TOP), `${file} starts gold at the top left`);
    assert.ok(near(icon.at(1023, 1023), GOLD_BOTTOM), `${file} ends gold at the bottom right`);
    assert.equal(icon.at(0, 0).a, 255);
    assert.equal(icon.at(1023, 0).a, 255);
    const t = (512 + 512) / (2 * 1023);
    const gradient = GOLD_TOP.map((a, i) => a + (GOLD_BOTTOM[i] - a) * t);
    const centre = icon.at(512, 512);
    const distance = Math.abs(centre.r - gradient[0]) + Math.abs(centre.g - gradient[1]) + Math.abs(centre.b - gradient[2]);
    assert.ok(distance > 60, `${file} has the oak over the gold at the centre (differs by ${distance})`);
  }
});

test("the Android adaptive icon layers are a gold background and a transparent oak", () => {
  const background = readPng("native/resources/icon-background.png");
  assert.ok(near(background.at(0, 0), GOLD_TOP));
  assert.ok(near(background.at(1023, 1023), GOLD_BOTTOM));
  const foreground = readPng("native/resources/icon-foreground.png");
  assert.equal(foreground.at(0, 0).a, 0);
  assert.equal(foreground.at(1023, 1023).a, 0);
  assert.ok(foreground.at(512, 512).a > 200, "the oak sits in the centre");
  const layer = readPng("native/android/app/src/main/res/mipmap-xxxhdpi/ic_launcher_foreground.png");
  assert.equal(layer.width, 432);
  assert.equal(layer.at(0, 0).a, 0);
  const legacy = readPng("native/android/app/src/main/res/mipmap-xxxhdpi/ic_launcher_round.png");
  assert.equal(legacy.at(0, 0).a, 0, "the round icon is cropped to a circle");
});

test("the Android adaptive icons use the gold and oak layers directly, with no inset", () => {
  for (const name of ["ic_launcher", "ic_launcher_round"]) {
    const xml = fs.readFileSync(path.join(ROOT, "native/android/app/src/main/res/mipmap-anydpi-v26", `${name}.xml`), "utf8");
    assert.ok(!/<inset/.test(xml), `${name} has no inset`);
    assert.ok(/<background[^>]*android:drawable="@mipmap\/ic_launcher_background"/.test(xml));
    assert.ok(/<foreground[^>]*android:drawable="@mipmap\/ic_launcher_foreground"/.test(xml));
  }
});

test("the old tree-mark icon sources are gone", () => {
  assert.equal(fs.existsSync(path.join(ROOT, "native/resources/icon.svg")), false);
  assert.equal(fs.existsSync(path.join(ROOT, "native/resources/icon-foreground.svg")), false);
});

test("every native launch screen is the oak icon tile centred on the app's green, at its own size", () => {
  const glob = (dir, match) => fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? glob(path.join(dir, e.name), match) : match(e.name) ? [path.join(dir, e.name)] : []);
  const files = [
    "native/resources/splash.png",
    "native/resources/splash-dark.png",
    ...glob("native/ios/App/App/Assets.xcassets/Splash.imageset", (n) => n.endsWith(".png")),
    ...glob("native/android/app/src/main/res", (n) => n === "splash.png"),
  ];
  assert.ok(files.length >= 30, "iOS and every Android density are covered");
  const GREEN = [36, 56, 47];
  for (const file of files) {
    const img = readPng(file);
    const sized = file.match(/splash-(\d+)x(\d+)/);
    if (sized) assert.deepEqual([img.width, img.height], [Number(sized[1]), Number(sized[2])]);
    for (const [x, y] of [[0, 0], [img.width - 1, 0], [0, img.height - 1], [img.width - 1, img.height - 1]]) {
      assert.ok(near(img.at(x, y), GREEN), `${file} corner is the app green`);
    }
    const side = Math.min(img.width, img.height);
    const left = Math.floor((img.width - side * 0.30) / 2) + Math.ceil(side * 0.03);
    const top = Math.floor((img.height - side * 0.30) / 2) + Math.ceil(side * 0.03);
    const probe = img.at(left, top + Math.floor(side * 0.12));
    assert.ok(probe.r > 200 && probe.g > 140 && probe.b < 150, `${file} shows the gold tile beside the oak`);
    const centre = img.at(Math.floor(img.width / 2), Math.floor(img.height / 2));
    assert.ok(!near(centre, GREEN), `${file} centre is not green`);
  }
});

test("the iPhone app, widgets, Watch app and App Clip are named Epping Forest Finds; Android stays Forest Finds", () => {
  const read = (file) => fs.readFileSync(path.join(ROOT, file), "utf8");
  assert.equal(JSON.parse(read("native/capacitor.config.json")).appName, "Epping Forest Finds");
  for (const target of ["App", "EFFWidgets", "ForestWatch", "Clip"]) {
    assert.match(read(`native/ios/App/${target}/Info.plist`), /<key>CFBundleDisplayName<\/key>\s*<string>Epping Forest Finds<\/string>/, target);
  }
  const strings = read("native/android/app/src/main/res/values/strings.xml");
  for (const key of ["app_name", "title_activity_main"]) {
    assert.match(strings, new RegExp(`<string name="${key}">Forest Finds</string>`));
  }
});

// --- Native sign-in (spec/spec-native.md "Native sign-in (client)") ---

const b64url = (buffer) => Buffer.from(buffer).toString("base64url");
const SESSION_KEY = "ff-native-session-v1";

// Browser, App (deep links) and SecureStorage as the shell exposes them.
function authPlugins({ stored = null } = {}) {
  const log = { opened: [], closed: 0, secure: new Map(), listeners: {} };
  if (stored) log.secure.set(SESSION_KEY, JSON.stringify(stored));
  const on = (event, callback) => { log.listeners[event] = callback; return Promise.resolve({ remove: async () => {} }); };
  return {
    log,
    plugins: {
      Browser: { open: async (options) => { log.opened.push(options.url); }, close: async () => { log.closed += 1; }, addListener: on },
      App: { addListener: on, getLaunchUrl: async () => null },
      SecureStorage: {
        internalGetItem: async ({ prefixedKey }) => ({ data: log.secure.has(prefixedKey) ? log.secure.get(prefixedKey) : null }),
        internalSetItem: async ({ prefixedKey, data }) => { log.secure.set(prefixedKey, data); },
        internalRemoveItem: async ({ prefixedKey }) => ({ success: log.secure.delete(prefixedKey) }),
      },
    },
  };
}

const settle = () => new Promise((resolve) => setImmediate(resolve));
const jsonResponse = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body, clone() { return jsonResponse(status, body); } });
const SIGNED_IN = { token: "tok.en", name: "Alex", picture: "https://example.com/a.png", account: "acct-1", expiresAt: Date.now() + 86400000 };

function withAuth({ stored, routes = {}, ...rest } = {}) {
  const fake = authPlugins({ stored });
  const loaded = loadNative({ capacitor: fakeCapacitor({ plugins: fake.plugins }), routes, ...rest });
  return { ...loaded, fake, link: (url) => fake.log.listeners.appUrlOpen({ url }) };
}

function loginParams(fake) {
  assert.equal(fake.log.opened.length > 0, true, "the system browser was opened");
  return new URL(fake.log.opened[fake.log.opened.length - 1]);
}

test("signing in is offered only where the shell has a browser, deep links and secure storage", () => {
  assert.equal(loadNative().Native.auth, null, "never on the web");
  assert.equal(loadNative({ capacitor: fakeCapacitor() }).Native.auth, null, "not when the plugins are missing");
  assert.notEqual(withAuth().Native.auth, null);
});

test("the sign-in challenge is the base64url SHA-256 of the verifier (RFC 7636 test vector)", async () => {
  const { Native } = withAuth();
  assert.equal(await Native.auth.challengeFor("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"), "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
});

test("tapping sign in opens the system browser at the login page with a fresh challenge and state", async () => {
  const { Native, fake } = withAuth();
  await Native.auth.start();
  const url = loginParams(fake);
  assert.equal(url.origin + url.pathname, `${PRODUCTION_ORIGIN}/api/auth/login`);
  assert.equal(url.searchParams.get("native"), "1");
  assert.match(url.searchParams.get("challenge"), /^[A-Za-z0-9_-]{43}$/);
  assert.match(url.searchParams.get("nstate"), /^[A-Za-z0-9_-]{16,64}$/);
  assert.equal(Native.auth.status, "inProgress");
  await Native.auth.start();
  assert.notEqual(loginParams(fake).searchParams.get("nstate"), url.searchParams.get("nstate"), "a new attempt is a new state");
});

test("the link back with the right state trades the code and verifier for a token kept in secure storage", async () => {
  const exchanged = [];
  const { Native, fake, link, store } = withAuth({
    routes: { [`${PRODUCTION_ORIGIN}/api/auth/native-token`]: (url, init) => { exchanged.push(JSON.parse(init.body)); return jsonResponse(200, SIGNED_IN); } },
  });
  const changes = [];
  Native.auth.onChange((event) => changes.push(event.status));
  await Native.auth.start();
  const params = loginParams(fake).searchParams;
  await link(`eppingforestfinds://auth?code=CODE1&state=${params.get("nstate")}`);
  await settle();
  assert.equal(exchanged.length, 1);
  assert.equal(exchanged[0].code, "CODE1");
  assert.equal(b64url(crypto.createHash("sha256").update(exchanged[0].verifier).digest()), params.get("challenge"), "the verifier is the one the challenge came from");
  assert.equal(Native.auth.status, "signedIn");
  assert.equal(Native.auth.token(), "tok.en");
  assert.deepEqual(changes.slice(-1), ["signedIn"]);
  assert.equal(JSON.parse(fake.log.secure.get(SESSION_KEY)).token, "tok.en");
  assert.equal([...store.values()].some((value) => value.includes("tok.en")), false, "the token never touches localStorage");
  assert.equal(fake.log.closed > 0, true, "the browser sheet is dismissed");
});

test("a link with another state, another address, or no sign-in under way is ignored; the real one still works", async () => {
  let posts = 0;
  const { Native, fake, link } = withAuth({ routes: { [`${PRODUCTION_ORIGIN}/api/auth/native-token`]: () => { posts += 1; return jsonResponse(200, SIGNED_IN); } } });
  await link("eppingforestfinds://auth?code=C&state=aaaaaaaaaaaaaaaaaaaa");
  await settle();
  assert.equal(posts, 0, "nothing pending");
  assert.equal(Native.auth.status, "signedOut");
  await Native.auth.start();
  const state = loginParams(fake).searchParams.get("nstate");
  for (const bad of [
    `eppingforestfinds://auth?code=C&state=${state}x`,
    `eppingforestfinds://auth?code=C`,
    `eppingforestfinds://other?code=C&state=${state}`,
    `eppingforestfinds://auth/extra?code=C&state=${state}`,
    `otherscheme://auth?code=C&state=${state}`,
    `https://www.eppingforestfinds.uk/auth?code=C&state=${state}`,
  ]) { await link(bad); await settle(); }
  assert.equal(posts, 0);
  assert.equal(Native.auth.status, "inProgress", "a stray link does not end the real attempt");
  await link(`eppingforestfinds://auth?code=C&state=${state}`);
  await settle();
  assert.equal(posts, 1);
  assert.equal(Native.auth.status, "signedIn");
});

test("a link can be used once: replaying it, or a link from an abandoned attempt, does nothing", async () => {
  let posts = 0;
  const { Native, fake, link } = withAuth({ routes: { [`${PRODUCTION_ORIGIN}/api/auth/native-token`]: () => { posts += 1; return jsonResponse(200, SIGNED_IN); } } });
  await Native.auth.start();
  const first = loginParams(fake).searchParams.get("nstate");
  await Native.auth.start();
  const second = loginParams(fake).searchParams.get("nstate");
  await link(`eppingforestfinds://auth?code=C&state=${first}`);
  await settle();
  assert.equal(posts, 0, "the first attempt was discarded by the second");
  await link(`eppingforestfinds://auth?code=C&state=${second}`);
  await settle();
  await link(`eppingforestfinds://auth?code=C&state=${second}`);
  await settle();
  assert.equal(posts, 1);
});

test("a failed sign-in, a refused code and a failed exchange all end as 'failed', with nothing stored", async () => {
  const refuse = withAuth({ routes: { [`${PRODUCTION_ORIGIN}/api/auth/native-token`]: () => jsonResponse(400, { error: "invalid_request" }) } });
  await refuse.Native.auth.start();
  await refuse.link(`eppingforestfinds://auth?code=C&state=${loginParams(refuse.fake).searchParams.get("nstate")}`);
  await settle();
  assert.equal(refuse.Native.auth.status, "failed");
  assert.equal(refuse.Native.auth.failure, "failed");
  assert.equal(refuse.fake.log.secure.size, 0);

  const failed = withAuth();
  await failed.Native.auth.start();
  await failed.link(`eppingforestfinds://auth?error=failed&state=${loginParams(failed.fake).searchParams.get("nstate")}`);
  await settle();
  assert.equal(failed.Native.auth.status, "failed");

  const down = withAuth({ routes: { [`${PRODUCTION_ORIGIN}/api/auth/native-token`]: () => { throw new TypeError("network"); } } });
  await down.Native.auth.start();
  await down.link(`eppingforestfinds://auth?code=C&state=${loginParams(down.fake).searchParams.get("nstate")}`);
  await settle();
  assert.equal(down.Native.auth.status, "failed");
  await down.Native.auth.start();
  assert.equal(down.Native.auth.status, "inProgress", "Try again starts a fresh attempt");
});

test("closing the browser without finishing is a cancel, not an error; a link that lands just after still counts", async () => {
  const { Native, fake, link, runTimers } = withAuth({ routes: { [`${PRODUCTION_ORIGIN}/api/auth/native-token`]: () => jsonResponse(200, SIGNED_IN) } });
  await Native.auth.start();
  fake.log.listeners.browserFinished();
  runTimers();
  assert.equal(Native.auth.status, "signedOut");
  assert.equal(Native.auth.failure, null, "no error shown for a cancel");

  await Native.auth.start();
  const state = loginParams(fake).searchParams.get("nstate");
  fake.log.listeners.browserFinished();
  await link(`eppingforestfinds://auth?code=C&state=${state}`);
  runTimers();
  await settle();
  assert.equal(Native.auth.status, "signedIn", "Android may report the tab closing before the link arrives");
});

test("cancelling from the app stops waiting, and offline there is no browser to open", async () => {
  const { Native, fake, context } = withAuth();
  await Native.auth.start();
  Native.auth.cancel();
  assert.equal(Native.auth.status, "signedOut");
  context.navigator.onLine = false;
  const opened = fake.log.opened.length;
  await Native.auth.start();
  assert.equal(fake.log.opened.length, opened);
  assert.equal(Native.auth.status, "failed");
  assert.equal(Native.auth.failure, "offline");
});

test("the bearer token goes only to the endpoints that read the session, on the API origin", async () => {
  const { window, inits } = withAuth({ stored: SIGNED_IN });
  await settle();
  for (const url of ["/api/auth/me", "/api/auth/link", "/api/community/overlay?me=x", "/api/features?id=1", "/api/track", "/api/beta/redeem", "/api/community/leaderboard", "/api/community/name", "/api/community/report", "/api/cows?center=1,2"]) await window.fetch(url, { headers: { "Content-Type": "application/json" } });
  await window.fetch("https://evil.example/api/auth/me");
  await window.fetch(`${PRODUCTION_ORIGIN}.evil.example/api/auth/me`);
  await window.fetch("data/trees/index.json");
  const header = (url) => {
    const entry = inits.find((i) => i.url === url);
    const headers = entry.init && entry.init.headers;
    return headers && (typeof headers.get === "function" ? headers.get("Authorization") : headers.Authorization);
  };
  assert.equal(header(`${PRODUCTION_ORIGIN}/api/auth/me`), "Bearer tok.en");
  assert.equal(header(`${PRODUCTION_ORIGIN}/api/auth/link`), "Bearer tok.en");
  for (const url of ["/api/community/overlay?me=x", "/api/features?id=1", "/api/track", "/api/beta/redeem", "/api/community/leaderboard", "/api/community/name"]) {
    assert.equal(header(`${PRODUCTION_ORIGIN}${url}`), "Bearer tok.en", url);
  }
  assert.equal(header(`${PRODUCTION_ORIGIN}/api/community/report`) || null, null, "the CORS grant covers Authorization only where the session is read");
  assert.equal(header(`${PRODUCTION_ORIGIN}/api/cows?center=1,2`) || null, null);
  assert.equal(header("https://evil.example/api/auth/me") || null, null);
  assert.equal(header(`${PRODUCTION_ORIGIN}.evil.example/api/auth/me`) || null, null);
  assert.equal(inits.find((i) => i.url === `${PRODUCTION_ORIGIN}/api/auth/link`).init.headers["Content-Type"], "application/json", "the caller's own headers are kept");
});

test("on the web no request ever carries a bearer token", async () => {
  const { window, inits } = loadNative();
  await window.fetch("/api/auth/me");
  assert.equal(inits[0].init, undefined);
});

test("a token the server rejects, or an account it says is signed out, is discarded; a good answer keeps it", async () => {
  const me = (status, body) => withAuth({ stored: SIGNED_IN, routes: { [`${PRODUCTION_ORIGIN}/api/auth/me`]: () => jsonResponse(status, body) } });
  for (const [status, body] of [[401, { error: "Sign in first." }], [200, { signedIn: false }]]) {
    const { Native, window, fake } = me(status, body);
    await settle();
    assert.equal(Native.auth.status, "signedIn");
    await window.fetch("/api/auth/me");
    await settle();
    assert.equal(Native.auth.status, "signedOut", `${status} ${JSON.stringify(body)}`);
    assert.equal(Native.auth.token(), null);
    assert.equal(fake.log.secure.has(SESSION_KEY), false);
  }
  const good = me(200, { signedIn: true, name: "Alex", account: "acct-1" });
  await settle();
  await good.window.fetch("/api/auth/me");
  await settle();
  assert.equal(good.Native.auth.status, "signedIn");
  const flaky = me(503, { error: "down" });
  await settle();
  await flaky.window.fetch("/api/auth/me");
  await settle();
  assert.equal(flaky.Native.auth.status, "signedIn", "a server error is not a sign-out");
});

test("a refused leaderboard or name read keeps the token, so the account check can still say the account was deleted", async () => {
  for (const path of ["/api/community/leaderboard", "/api/community/name"]) {
    const { Native, window, inits } = withAuth({ stored: SIGNED_IN, routes: {
      [`${PRODUCTION_ORIGIN}${path}`]: () => jsonResponse(401, {}),
      [`${PRODUCTION_ORIGIN}/api/auth/me`]: () => jsonResponse(200, { signedIn: false, accountDeleted: true }),
    } });
    await settle();
    await window.fetch(path);
    await settle();
    assert.equal(Native.auth.status, "signedIn", path);
    await window.fetch("/api/auth/me");
    await settle();
    assert.equal(inits.at(-1).init.headers.Authorization, `Bearer ${SIGNED_IN.token}`, "the account check still carries the token");
    assert.equal(Native.auth.status, "signedOut");
  }
});

test("a token past its expiry is dropped at launch; a live one is restored", async () => {
  const expired = withAuth({ stored: { ...SIGNED_IN, expiresAt: Date.now() - 1000 } });
  await settle();
  assert.equal(expired.Native.auth.status, "signedOut");
  assert.equal(expired.fake.log.secure.has(SESSION_KEY), false);
  const live = withAuth({ stored: SIGNED_IN });
  await settle();
  assert.equal(live.Native.auth.status, "signedIn");
  assert.equal(live.Native.auth.account.name, "Alex");
});

test("signing out revokes the token on the server and forgets it here, even when the server cannot be reached", async () => {
  const ok = withAuth({ stored: SIGNED_IN, routes: { [`${PRODUCTION_ORIGIN}/api/auth/native-logout`]: () => jsonResponse(200, { ok: true }) } });
  await settle();
  await ok.Native.auth.signOut();
  const call = ok.inits.find((i) => i.url === `${PRODUCTION_ORIGIN}/api/auth/native-logout`);
  assert.equal(call.init.method, "POST");
  assert.equal(call.init.headers.Authorization, "Bearer tok.en");
  assert.equal(ok.Native.auth.status, "signedOut");
  assert.equal(ok.fake.log.secure.has(SESSION_KEY), false);

  const down = withAuth({ stored: SIGNED_IN, routes: { [`${PRODUCTION_ORIGIN}/api/auth/native-logout`]: () => { throw new TypeError("offline"); } } });
  await settle();
  await down.Native.auth.signOut();
  assert.equal(down.Native.auth.status, "signedOut");
  assert.equal(down.Native.auth.token(), null);
  assert.equal(down.fake.log.secure.has(SESSION_KEY), false);
});

test("a server error or a network failure on /me is not a sign-out: the token is kept", async () => {
  const down = withAuth({ stored: SIGNED_IN, routes: { [`${PRODUCTION_ORIGIN}/api/auth/me`]: () => { throw new TypeError("offline"); } } });
  await settle();
  await assert.rejects(down.window.fetch("/api/auth/me"));
  assert.equal(down.Native.auth.status, "signedIn");
  const outage = withAuth({ stored: SIGNED_IN, routes: { [`${PRODUCTION_ORIGIN}/api/auth/me`]: () => jsonResponse(503, { error: "Couldn't check" }) } });
  await settle();
  await outage.window.fetch("/api/auth/me");
  assert.equal(outage.Native.auth.status, "signedIn");
  assert.equal(outage.fake.log.secure.has(SESSION_KEY), true);
  assert.equal(outage.Native.auth.endedNotice, false);
});

test("once the link is back and the code is being traded there is nothing to cancel", async () => {
  let release;
  const { Native, fake, link } = withAuth({ routes: { [`${PRODUCTION_ORIGIN}/api/auth/native-token`]: () => new Promise((resolve) => { release = () => resolve(jsonResponse(200, SIGNED_IN)); }) } });
  await Native.auth.start();
  assert.equal(Native.auth.exchanging, false);
  link(`eppingforestfinds://auth?code=C&state=${loginParams(fake).searchParams.get("nstate")}`);
  await settle();
  assert.equal(Native.auth.exchanging, true);
  Native.auth.cancel();
  assert.equal(Native.auth.status, "inProgress", "cancel does nothing mid-exchange");
  release();
  await settle();
  assert.equal(Native.auth.status, "signedIn");
  assert.equal(Native.auth.exchanging, false);
});

test("a keystore that never answers costs the launch its sign-in but discards nothing", async () => {
  const fake = authPlugins({ stored: SIGNED_IN });
  fake.plugins.SecureStorage.internalGetItem = () => new Promise(() => {});
  const { Native, window, runTimers, inits } = loadNative({ capacitor: fakeCapacitor({ plugins: fake.plugins }) });
  let ready = false;
  Native.auth.ready.then(() => { ready = true; });
  await settle();
  assert.equal(ready, false);
  runTimers();
  await settle();
  assert.equal(ready, true, "ready is bounded");
  assert.equal(Native.auth.status, "signedOut");
  assert.equal(fake.log.secure.has(SESSION_KEY), true, "the stored sign-in is left alone");
  await window.fetch("/api/auth/me");
  const sent = inits.find((i) => i.url === `${PRODUCTION_ORIGIN}/api/auth/me`);
  assert.equal(sent.init, undefined, "no token was sent for it");
});

test("a rejected or expired stored sign-in is announced once, and cleared by the next attempt", async () => {
  const rejected = withAuth({ stored: SIGNED_IN, routes: { [`${PRODUCTION_ORIGIN}/api/auth/me`]: () => jsonResponse(401, {}) } });
  await settle();
  assert.equal(rejected.Native.auth.endedNotice, false);
  await rejected.window.fetch("/api/auth/me");
  assert.equal(rejected.Native.auth.endedNotice, true);
  await rejected.Native.auth.start();
  assert.equal(rejected.Native.auth.endedNotice, false);

  const expired = withAuth({ stored: { ...SIGNED_IN, expiresAt: Date.now() - 1 } });
  await settle();
  assert.equal(expired.Native.auth.endedNotice, true);

  const out = withAuth({ stored: SIGNED_IN });
  await settle();
  await out.Native.auth.signOut();
  assert.equal(out.Native.auth.endedNotice, false, "signing out yourself is not an ended sign-in");
});

test("a late keystore answer about an expired sign-in never overwrites a sign-in the person has started", async () => {
  const fake = authPlugins({ stored: { ...SIGNED_IN, expiresAt: Date.now() - 1000 } });
  let answer;
  const original = fake.plugins.SecureStorage.internalGetItem;
  fake.plugins.SecureStorage.internalGetItem = (options) => new Promise((resolve) => { answer = () => resolve(original(options)); });
  const { Native, runTimers } = loadNative({ capacitor: fakeCapacitor({ plugins: fake.plugins }) });
  runTimers();
  await Native.auth.ready;
  await Native.auth.start();
  assert.equal(Native.auth.status, "inProgress");
  answer();
  await settle();
  assert.equal(Native.auth.status, "inProgress", "the attempt in progress is left alone");
  assert.equal(Native.auth.endedNotice, true, "the expired sign-in is still reported once the attempt ends");
});

// --- iOS sign-in through the in-app ASWebAuthenticationSession plugin (spec/spec-native.md "Native sign-in (client)") ---

// A ForestAuthSession whose open() stays pending until the test ends the "system sheet".
function withAuthSession(options = {}) {
  const sheet = { urls: [], schemes: [], cancels: 0, finish: null, fail: null };
  const ForestAuthSession = {
    open: ({ url, callbackScheme }) => new Promise((resolve, reject) => {
      sheet.urls.push(url); sheet.schemes.push(callbackScheme);
      sheet.finish = (callbackUrl) => resolve({ url: callbackUrl });
      sheet.fail = (code) => reject(Object.assign(new Error(code), { code }));
    }),
    cancel: async () => { sheet.cancels += 1; },
  };
  const fake = authPlugins({ stored: options.stored });
  fake.plugins.ForestAuthSession = ForestAuthSession;
  const loaded = loadNative({ capacitor: fakeCapacitor({ plugins: fake.plugins }), routes: options.routes || {} });
  return { ...loaded, fake, sheet, stateOf: () => new URL(sheet.urls[sheet.urls.length - 1]).searchParams.get("nstate") };
}
const tokenRoute = (posts) => ({ [`${PRODUCTION_ORIGIN}/api/auth/native-token`]: () => { posts.push(1); return jsonResponse(200, SIGNED_IN); } });

test("on iOS the callback link from the system sign-in sheet signs the person in, without the browser plugin", async () => {
  const posts = [];
  const { Native, fake, sheet, stateOf } = withAuthSession({ routes: tokenRoute(posts) });
  await Native.auth.start();
  assert.equal(fake.log.opened.length, 0, "SFSafariViewController is not used");
  assert.equal(sheet.schemes[0], "eppingforestfinds");
  assert.equal(new URL(sheet.urls[0]).pathname, "/api/auth/login");
  assert.equal(Native.auth.status, "inProgress");
  sheet.finish(`eppingforestfinds://auth?code=CODE1&state=${stateOf()}`);
  await settle(); await settle();
  assert.equal(posts.length, 1);
  assert.equal(Native.auth.status, "signedIn");
  assert.equal(Native.auth.token(), "tok.en");
});

test("cancelling the iOS system sheet ends signed out with no failure note", async () => {
  const { Native, sheet } = withAuthSession();
  await Native.auth.start();
  sheet.fail("cancelled");
  await settle();
  assert.equal(Native.auth.status, "signedOut");
  assert.equal(Native.auth.failure, null);
});

test("an iOS sheet callback with the wrong state is a failed attempt that Try again can restart", async () => {
  const posts = [];
  const { Native, sheet, stateOf } = withAuthSession({ routes: tokenRoute(posts) });
  await Native.auth.start();
  sheet.finish("eppingforestfinds://auth?code=C&state=not-the-state-not-the-state");
  await settle(); await settle();
  assert.equal(posts.length, 0);
  assert.equal(Native.auth.status, "failed");
  assert.equal(Native.auth.failure, "failed");
  await Native.auth.start();
  assert.equal(Native.auth.status, "inProgress");
  assert.equal(sheet.urls.length, 2);
  assert.equal(stateOf().length > 0, true);
});

test("any other iOS sheet error is the failed state, and Cancel closes a live sheet", async () => {
  const { Native, sheet } = withAuthSession();
  await Native.auth.start();
  sheet.fail("failed");
  await settle();
  assert.equal(Native.auth.status, "failed");
  assert.equal(Native.auth.failure, "failed");
  await Native.auth.start();
  Native.auth.cancel();
  await settle();
  assert.equal(Native.auth.status, "signedOut");
  assert.equal(sheet.cancels > 0, true, "the system sheet is dismissed");
});

test("without the iOS plugin, sign-in still uses the browser and deep link", async () => {
  const { Native, fake, link } = withAuth({ routes: tokenRoute([]) });
  await Native.auth.start();
  assert.equal(fake.log.opened.length, 1);
  await link(`eppingforestfinds://auth?code=C&state=${loginParams(fake).searchParams.get("nstate")}`);
  await settle();
  assert.equal(Native.auth.status, "signedIn");
});

test("an iOS sheet nobody finishes for 5 minutes is dismissed and the attempt fails; one finished in time never shows failure", async () => {
  const stale = withAuthSession();
  await stale.Native.auth.start();
  stale.runTimers();
  await settle();
  assert.equal(stale.Native.auth.status, "failed");
  assert.equal(stale.Native.auth.failure, "failed");
  assert.equal(stale.sheet.cancels > 0, true, "the system sheet is dismissed");

  const posts = [];
  const timely = withAuthSession({ routes: tokenRoute(posts) });
  await timely.Native.auth.start();
  timely.sheet.finish(`eppingforestfinds://auth?code=C&state=${timely.stateOf()}`);
  await settle(); await settle();
  timely.runTimers();
  await settle();
  assert.equal(timely.Native.auth.status, "signedIn");

  const cancelled = withAuthSession();
  await cancelled.Native.auth.start();
  cancelled.sheet.fail("cancelled");
  await settle();
  cancelled.runTimers();
  await settle();
  assert.equal(cancelled.Native.auth.status, "signedOut");
});

// --- Opening a screen from outside (Siri, Shortcuts, Spotlight) ------------------------------

// An iPhone shell with an App plugin: `listeners` are every appUrlOpen listener added, `launch` the URL it was started with.
function openLinkShell({ launch = null, platform = "ios", session = new Map(), extra = {}, URL: urlClass } = {}) {
  const listeners = [];
  const App = {
    addListener: async (event, callback) => { if (event === "appUrlOpen") listeners.push(callback); return { remove() {} }; },
    getLaunchUrl: async () => (launch ? { url: launch } : null),
  };
  const capacitor = fakeCapacitor({ platform, plugins: { App, ...extra } });
  const loaded = loadNative({ capacitor, session, urlClass });
  const paths = [];
  return { ...loaded, listeners, paths, subscribe: () => loaded.Native.openLinks.subscribe((path) => paths.push(path)), emit: (url) => listeners.forEach((fn) => fn({ url })) };
}


const LINK = "eppingforestfinds://open/walks/golden-hill-trail?start=1";

test("a link from Siri while the app runs hands the website path to the app, through one listener", async () => {
  const shell = openLinkShell();
  shell.subscribe();
  shell.emit(LINK);
  shell.emit("eppingforestfinds://open/nearby#place=id%3A7");
  assert.equal(shell.listeners.length, 1);
  assert.deepEqual(shell.paths, ["/walks/golden-hill-trail?start=1", "/nearby#place=id%3A7"]);
});

test("a link that launched the app is delivered once, whichever way it arrives first, after the app is ready", async () => {
  for (const eventFirst of [true, false]) {
    const shell = openLinkShell({ launch: LINK });
    if (eventFirst) shell.emit(LINK);
    await settle();
    if (!eventFirst) shell.emit(LINK);
    shell.subscribe();
    await settle();
    assert.deepEqual(shell.paths, ["/walks/golden-hill-trail?start=1"], eventFirst ? "event first" : "launch URL first");
    shell.emit(LINK);
    assert.equal(shell.paths.length, 2, "asking again later is a new request");
  }
});

test("a reload of the page does not replay the link that launched the app", async () => {
  const session = new Map();
  const first = openLinkShell({ launch: LINK, session });
  first.subscribe();
  await settle();
  const reloaded = openLinkShell({ launch: LINK, session });
  reloaded.subscribe();
  await settle();
  assert.deepEqual(first.paths, ["/walks/golden-hill-trail?start=1"]);
  assert.deepEqual(reloaded.paths, []);
});

test("only the app's own open links are passed on", async () => {
  const shell = openLinkShell();
  shell.subscribe();
  for (const url of ["https://open/nearby", "eppingforestfinds://auth?code=a&state=b", "eppingforestfinds://user@open/nearby", "eppingforestfinds://open:9/nearby", "not a url"]) shell.emit(url);
  assert.deepEqual(shell.paths, []);
});

test("sign-in links still reach sign-in, from the same single listener", async () => {
  const opened = [];
  const shell = openLinkShell({
    launch: null,
    extra: {
      Browser: { open: async ({ url }) => { opened.push(url); }, close: async () => {}, addListener: async () => ({}) },
      SecureStorage: { internalGetItem: async () => ({ data: null }), internalSetItem: async () => {}, internalRemoveItem: async () => ({}) },
    },
  });
  await shell.Native.auth.start();
  const state = new URL(opened[0]).searchParams.get("nstate");
  shell.emit(`eppingforestfinds://auth?error=denied&state=${state}`);
  assert.equal(shell.listeners.length, 1);
  assert.equal(shell.Native.auth.status, "failed");
});

test("the web has no open links, and only the iPhone app has Siri", () => {
  assert.equal(loadNative().Native.openLinks, null);
  assert.equal(openLinkShell({ platform: "android", extra: { ForestIntents: {} } }).Native.siri, null);
});

// Android's App plugin tells a cold launch twice too: getLaunchUrl, and a retained appUrlOpen.
test("on Android an open link reaches the app, once when it launched it", async () => {
  const shell = openLinkShell({ platform: "android", launch: LINK });
  shell.emit(LINK);
  await settle();
  shell.subscribe();
  shell.emit("eppingforestfinds://open/nearby#place=id%3A7");
  assert.equal(shell.listeners.length, 1);
  assert.deepEqual(shell.paths, ["/walks/golden-hill-trail?start=1", "/nearby#place=id%3A7"]);
});

// Chromium before its standard parsing of app schemes leaves the host empty and the "//host" in the path.
class OldWebViewURL extends URL {
  get hostname() { return this.protocol === "eppingforestfinds:" ? "" : super.hostname; }
  get pathname() { return this.protocol === "eppingforestfinds:" ? `//${super.hostname}${super.pathname}` : super.pathname; }
}

test("an open link works on an older Android WebView that cannot parse the app's own scheme", async () => {
  const shell = openLinkShell({ platform: "android", URL: OldWebViewURL });
  shell.subscribe();
  shell.emit(LINK);
  shell.emit("eppingforestfinds://auth?code=a&state=b");
  shell.emit("eppingforestfinds://user@open/nearby");
  assert.deepEqual(shell.paths, ["/walks/golden-hill-trail?start=1"]);
});

test("sign-in links reach sign-in on an older Android WebView too, beside open links", async () => {
  const opened = [];
  const shell = openLinkShell({
    platform: "android",
    URL: OldWebViewURL,
    extra: {
      Browser: { open: async ({ url }) => { opened.push(url); }, close: async () => {}, addListener: async () => ({}) },
      SecureStorage: { internalGetItem: async () => ({ data: null }), internalSetItem: async () => {}, internalRemoveItem: async () => ({}) },
    },
  });
  shell.subscribe();
  await shell.Native.auth.start();
  const state = new URL(opened[0]).searchParams.get("nstate");
  shell.emit(`eppingforestfinds://auth?error=denied&state=${state}`);
  assert.equal(shell.Native.auth.status, "failed");
  assert.deepEqual(shell.paths, []);
});

test("the places Siri can head to reach the iPhone app with those it hears by name", async () => {
  const calls = [];
  const { Native } = openLinkShell({ platform: "ios", extra: { ForestIntents: { setPlaces: async (sent) => { calls.push(sent); } } } });
  const places = [{ id: "/find/a-pub/", title: "A pub", subtitle: "Pub" }];
  await Native.siri.setPlaces({ places, featured: ["/find/a-pub/"] });
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [{ places, featured: ["/find/a-pub/"] }]);
});

test("the Android app gets none of the iPhone-only features", () => {
  const iPhoneOnly = ["ForestIntents", "ForestAlerts", "ForestWalkRecorder", "ForestShortcuts"];
  const { Native } = openLinkShell({ platform: "android", extra: Object.fromEntries(iPhoneOnly.map((name) => [name, {}])) });
  for (const feature of ["siri", "treeAlerts", "walkRecorder"]) assert.equal(Native[feature], null, feature);
});

test("the Android app reaches its lock-screen cards through the same calls as the iPhone app", async () => {
  const calls = [];
  const plugin = new Proxy({}, { get: (_, name) => (name === "then" ? undefined : (options) => { calls.push([name, options]); return Promise.resolve({}); }) });
  const { Native } = openLinkShell({ platform: "android", extra: { ForestWalkActivity: plugin } });
  await Native.walkActivity.start({ session: 1 });
  await Native.walkActivity.startNearby({ session: 2 });
  await Native.walkActivity.getNearbyVerified();
  assert.deepEqual(calls.map(([name]) => name), ["start", "startNearby", "getNearbyVerified"]);
});

// js/router.js openPathTarget in the iOS shell, whose origin is capacitor://localhost: URL.origin is "null" there.
function openPathTargetAt(origin) {
  const context = { URL, URLSearchParams, window: { location: { origin, href: `${origin}/nearby` } } };
  vm.createContext(context);
  for (const file of ["router-rules.js", "router.js"]) vm.runInContext(fs.readFileSync(path.join(ROOT, "js", file), "utf8"), context);
  return (raw) => context.openPathTarget(raw);
}

test("in the iPhone app a link opens the screen it names, not Nearby", () => {
  const target = openPathTargetAt("capacitor://localhost");
  assert.equal(target("/walks/golden-hill-trail?start=1").url, "/walks/golden-hill-trail");
  assert.equal(target("/walks/golden-hill-trail?start=1").start, true);
  assert.equal(target("/nearby/search").url, "/nearby/search");
  assert.equal(target("//evil.example/walks").url, "/nearby");
});

test("a link drops a report pre-fill and keeps the rest of the hash", () => {
  const target = openPathTargetAt("https://www.eppingforestfinds.uk");
  assert.equal(target("/feedback#report=hello").url, "/feedback");
  assert.equal(target("/nearby##report=hello").url, "/nearby");
  assert.equal(target("/feedback#&#report=hello").url, "/feedback");
  assert.equal(target("/nearby#&##place=a").url, "/nearby#place=a");
  assert.equal(target("/nearby#%72eport=hello&place=a%2Fb").url, "/nearby#place=a%2Fb");
  assert.equal(target("/walks/golden-hill-trail#stop-2").url, "/walks/golden-hill-trail#stop-2");
});

// --- Home Screen quick actions (spec/spec-native.md "Home Screen quick actions") ----------------

const SHORTCUT_WALKS_KEY = "ff-native-shortcut-walks-v1";

function shortcutShell({ platform = "ios", storage = {}, failFirst = false } = {}) {
  const sets = [];
  let failures = failFirst ? 1 : 0;
  const ForestShortcuts = {
    set: async ({ items }) => {
      sets.push(JSON.parse(JSON.stringify(items)));
      if (failures) { failures -= 1; throw new Error("no"); }
    },
  };
  const loaded = loadNative({ capacitor: fakeCapacitor({ platform, plugins: { ForestShortcuts } }), storage });
  return { ...loaded, sets };
}
const titles = (items) => items.map((item) => item.title);

test("the app icon offers Nearby, Walks and Search, in that order, each opening its own screen", async () => {
  const { Native, sets } = shortcutShell();
  Native.homeShortcuts.set({ walks: true });
  await settle();
  assert.deepEqual(sets[0].map(({ title, path }) => [title, path]), [["Nearby", "/nearby"], ["Walks", "/walks"], ["Search", "/nearby/search"]]);
});

test("Walks is on the app icon only while the walks beta is on for the person", async () => {
  const { Native, sets } = shortcutShell();
  Native.homeShortcuts.set({ walks: false });
  Native.homeShortcuts.set({ walks: true });
  Native.homeShortcuts.set({ walks: false });
  await settle();
  assert.deepEqual(sets.map(titles), [["Nearby", "Search"], ["Nearby", "Walks", "Search"], ["Nearby", "Search"]]);
});

test("an unchanged answer is not sent to iOS again", async () => {
  const { Native, sets } = shortcutShell();
  Native.homeShortcuts.set({ walks: true });
  Native.homeShortcuts.set({ walks: true });
  Native.homeShortcuts.set({ walks: null });
  await settle();
  assert.equal(sets.length, 1);
});

test("before the beta answer is known, a Walks quick action from an earlier launch stays", async () => {
  const first = shortcutShell();
  first.Native.homeShortcuts.set({ walks: true });
  await settle();
  const next = shortcutShell({ storage: Object.fromEntries(first.store) });
  next.Native.homeShortcuts.set({ walks: null });
  await settle();
  assert.deepEqual(next.sets.map(titles), [["Nearby", "Walks", "Search"]]);
});

test("a first launch with no beta answer yet offers Nearby and Search only", async () => {
  const { Native, sets, store } = shortcutShell();
  Native.homeShortcuts.set({ walks: null });
  await settle();
  assert.deepEqual(sets.map(titles), [["Nearby", "Search"]]);
  assert.equal(store.has(SHORTCUT_WALKS_KEY), false);
});

test("quick actions iOS refused are sent again the next time", async () => {
  const { Native, sets } = shortcutShell({ failFirst: true });
  Native.homeShortcuts.set({ walks: false });
  await settle();
  Native.homeShortcuts.set({ walks: false });
  await settle();
  assert.equal(sets.length, 2);
});

test("on the web, on Android and in a build without the plugin there are no quick actions to set", async () => {
  const android = shortcutShell({ platform: "android" });
  for (const { Native } of [loadNative(), android, loadNative({ capacitor: fakeCapacitor() })]) {
    Native.homeShortcuts.set({ walks: true });
  }
  await settle();
  assert.equal(android.sets.length, 0);
});

test("every quick action icon the app names is a vector template image in the iOS asset catalog (cross-file invariant)", async () => {
  const { Native, sets } = shortcutShell();
  Native.homeShortcuts.set({ walks: true });
  await settle();
  assert.equal(new Set(sets[0].map((item) => item.icon)).size, 3, "each quick action has its own icon");
  for (const { icon } of sets[0]) {
    const dir = path.join(ROOT, "native", "ios", "App", "App", "Assets.xcassets", `${icon}.imageset`);
    const contents = JSON.parse(fs.readFileSync(path.join(dir, "Contents.json"), "utf8"));
    assert.equal(contents.properties["template-rendering-intent"], "template", icon);
    assert.equal(contents.properties["preserves-vector-representation"], true, icon);
    const svg = fs.readFileSync(path.join(dir, contents.images[0].filename), "utf8");
    assert.match(svg, /<svg [^>]*width="35" height="35" viewBox="0 0 24 24"/, icon);
  }
});

// --- Universal links: the website's own https address opens the same screens ------------------

const WEB = "https://www.eppingforestfinds.uk";

test("a trail sign's link opens its walk, marked as arriving from the sign, keeping other query keys and the hash", () => {
  const shell = openLinkShell();
  shell.subscribe();
  shell.emit(`${WEB}/sign/golden-hill-trail`);
  shell.emit("eppingforestfinds://open/sign/golden-hill-trail");
  shell.emit(`${WEB}/sign/golden-hill-trail/?show=pubs&from=elsewhere#stop-2`);
  assert.deepEqual(shell.paths, [
    "/walks/golden-hill-trail?from=sign",
    "/walks/golden-hill-trail?from=sign",
    "/walks/golden-hill-trail?show=pubs&from=sign#stop-2",
  ]);
});

test("a shared website link tapped while the app runs hands its path, query and hash to the app", async () => {
  const shell = openLinkShell();
  shell.subscribe();
  shell.emit(`${WEB}/nearby?show=pubs#tree=r17338`);
  shell.emit(`${WEB}/find/events-cafe/`);
  shell.emit(`${WEB}/walks/golden-hill-trail#stop-2`);
  assert.deepEqual(shell.paths, ["/nearby?show=pubs#tree=r17338", "/find/events-cafe/", "/walks/golden-hill-trail#stop-2"]);
});

test("a shared website link that launched the app is delivered once, whichever way it arrives first", async () => {
  const url = `${WEB}/nearby#place=id%3A7`;
  for (const eventFirst of [true, false]) {
    const shell = openLinkShell({ launch: url });
    if (eventFirst) shell.emit(url);
    await settle();
    if (!eventFirst) shell.emit(url);
    shell.subscribe();
    await settle();
    assert.deepEqual(shell.paths, ["/nearby#place=id%3A7"], eventFirst ? "event first" : "launch URL first");
  }
});

test("links to other hosts, schemes, ports or with a username are not opened", async () => {
  for (const launch of ["https://eppingforestfinds.uk/nearby#tree=r1", "https://www.eppingforestfinds.uk.evil.example/nearby", "https://evil.example/nearby", "http://www.eppingforestfinds.uk/nearby", "https://www.eppingforestfinds.uk:8443/nearby", "https://user@www.eppingforestfinds.uk/nearby", "https://:pw@www.eppingforestfinds.uk/nearby"]) {
    const shell = openLinkShell({ launch });
    shell.subscribe();
    shell.emit(launch);
    await settle();
    assert.deepEqual(shell.paths, [], launch);
  }
});

// --- Apple Watch (spec/spec-native.md "Apple Watch") -----------------------------------------

function fakeForestWatch({ held = [] } = {}) {
  const sent = [];
  const acked = [];
  const destinations = [];
  let listener = null;
  return {
    sent,
    acked,
    destinations,
    destination: async ({ destination }) => { destinations.push(destination && JSON.parse(destination)); },
    // Check-ins the plugin still holds natively, until acknowledged.
    pending: async () => ({ checkIns: held }),
    ack: async (entry) => { acked.push({ ...entry }); },
    checkIn: (event) => listener && listener(event),
    send: async ({ snapshot }) => { sent.push(JSON.parse(snapshot)); },
    addListener: (event, fn) => { if (event === "checkIn") listener = fn; return { remove() {} }; },
  };
}

const WATCH_WALK = {
  id: "royal", title: "Royal forest", town: "chingford", stops: [
    { name: "The Lodge", lat: 51.6340, lon: 0.0160 },
    { name: "Connaught Water", lat: 51.6420, lon: 0.0230 },
  ], start: { name: "Chingford station", lat: 51.633, lon: 0.0099 },
  route: [[0.0160, 51.6340], [0.0230, 51.6420]], routeGaps: [], km: 1,
};

// The walk screen's own check-in and publishing code over the real walk and progress stores, with the walk screen closed.
function loadWatchApp({ storage = {}, walks = [WATCH_WALK], held = [], platform = "ios" } = {}) {
  const ForestWatch = fakeForestWatch({ held });
  const capacitor = fakeCapacitor({ platform });
  capacitor.Plugins.ForestWatch = ForestWatch;
  const app = loadNative({ capacitor, storage });
  const { context } = app;
  Object.assign(context, {
    state: { selected: null },
    document: { querySelector: () => null, getElementById: () => null },
    fetchMapData: () => new Promise(() => {}),
    WALK_CHECKPOINTS_URL: "data/walk-checkpoints.json",
    requestDraw() {},
  });
  for (const file of ["arrival-story.js", "walks.js", "walk-progress.js", "walk-checkpoints.js", "walk-screen.js"]) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, "js", file), "utf8"), context);
  }
  if (walks) context.setLoadedWalks({ walks });
  const progress = () => context.progressFor("royal", 2);
  if (context.wireWatchCheckIns) context.wireWatchCheckIns();
  return { ...app, ForestWatch, progress };
}

test("a check-in from the Watch marks the stop reached on the phone with the walk screen closed, and tells the Watch", () => {
  const { ForestWatch, progress } = loadWatchApp();
  ForestWatch.checkIn({ walkId: "royal", stopIndex: 0 });
  assert.deepEqual([...progress().reached], [0]);
  assert.equal(progress().status, "in-progress");
  const snapshot = ForestWatch.sent.at(-1);
  assert.deepEqual(
    { v: snapshot.v, walkId: snapshot.walkId, title: snapshot.title, coins: snapshot.coins, completedAt: snapshot.completedAt },
    { v: 1, walkId: "royal", title: "Royal forest", coins: { earned: 0, total: 0 }, completedAt: null },
  );
  assert.deepEqual(snapshot.items, [
    { kind: "stop", stopIndex: 0, name: "The Lodge", lat: 51.634, lon: 0.016, reached: true },
    { kind: "stop", stopIndex: 1, name: "Connaught Water", lat: 51.642, lon: 0.023, reached: false },
  ]);
  assert.ok(snapshot.updatedAt > 0);
});

test("the last check-in from the Watch finishes the walk, and a second one for a reached stop changes nothing", () => {
  const { ForestWatch, progress } = loadWatchApp();
  ForestWatch.checkIn({ walkId: "royal", stopIndex: 1 });
  ForestWatch.checkIn({ walkId: "royal", stopIndex: 0 });
  const done = progress();
  assert.equal(done.status, "complete");
  assert.ok(done.completedAt);
  assert.equal(ForestWatch.sent.at(-1).completedAt, done.completedAt);
  const sent = ForestWatch.sent.length;
  ForestWatch.checkIn({ walkId: "royal", stopIndex: 0 });
  assert.equal(progress().completedAt, done.completedAt);
  assert.equal(ForestWatch.sent.length, sent);
});

test("a Watch check-in that arrives before the walks have loaded is kept, across a relaunch, and applied once they have", () => {
  const first = loadWatchApp({ walks: null });
  first.ForestWatch.checkIn({ walkId: "royal", stopIndex: 1 });
  assert.equal(first.progress().count, 0);
  const next = loadWatchApp({ walks: null, storage: Object.fromEntries(first.store) });
  next.context.setLoadedWalks({ walks: [WATCH_WALK] });
  next.context.applyWatchCheckIns();
  assert.deepEqual([...next.progress().reached], [1]);
  // Once applied it is gone: "Start again" is not undone by a replay.
  next.context.resetWalk("royal");
  next.context.applyWatchCheckIns();
  assert.equal(next.progress().count, 0);
});

test("a malformed Watch check-in, or a stop the walk does not have, is ignored", () => {
  const { ForestWatch, progress } = loadWatchApp();
  for (const event of [null, {}, { walkId: "royal" }, { walkId: "royal", stopIndex: -1 }, { walkId: "royal", stopIndex: 7 }, { walkId: "royal", stopIndex: null }]) ForestWatch.checkIn(event);
  assert.equal(progress().count, 0);
});

test("the Watch is sent each change once, and nothing outside the iPhone app", () => {
  const { Native } = loadWatchApp();
  assert.ok(Native.watch);
  const ForestWatch = fakeForestWatch();
  const link = loadNative({ capacitor: withPlugins({ ForestWatch }) }).Native.watch;
  const snapshot = { v: 1, walkId: "royal", items: [], updatedAt: 1 };
  link.send(snapshot);
  link.send({ ...snapshot, updatedAt: 2 });
  link.send({ ...snapshot, items: [{ kind: "stop" }], updatedAt: 3 });
  // Opening the walk again sends it even if unchanged, and says when it was opened.
  link.opened();
  link.send({ ...snapshot, items: [{ kind: "stop" }], updatedAt: 4 });
  assert.deepEqual(ForestWatch.sent.map((s) => s.updatedAt), [1, 3, 4]);
  // Progress keeps the time of the last opening, so a walk ended on the Watch stays ended.
  assert.deepEqual(ForestWatch.sent.map((s) => s.openedAt > 0), [false, false, true]);
  link.send({ ...snapshot, updatedAt: 5 });
  assert.equal(ForestWatch.sent[3].openedAt, ForestWatch.sent[2].openedAt);
  assert.equal(link.walkId, "royal");
  assert.equal(loadNative().Native.watch, null);
  assert.equal(loadNative({ capacitor: fakeCapacitor() }).Native.watch, null, "an Android app without the Wear OS link has no watch");
});

test("a watch that cannot be told is not tried again on every fix", async () => {
  const ForestWatch = fakeForestWatch();
  let tries = 0;
  ForestWatch.destination = ForestWatch.send = async () => { tries += 1; throw new Error("no watch"); };
  const { Native, context } = loadNative({ capacitor: withPlugins({ ForestWatch }) });
  const at = (ms) => vm.runInContext(`Date.now = () => ${ms}`, context);
  const place = { name: "The Owl", latitude: 51.65, longitude: 0.05, icon: "beer", at: 1 };
  const snapshot = { v: 1, walkId: "royal", updatedAt: 1 };
  const fix = async () => { Native.watch.destination(place); Native.watch.send(snapshot); await settle(); };
  at(1000);
  await fix();
  at(2000);
  await fix();
  assert.equal(tries, 2, "one each");
  // Something new goes at once, and the same is tried again after a while.
  Native.watch.destination({ ...place, name: "The Oak" });
  await settle();
  assert.equal(tries, 3);
  at(70000);
  await fix();
  assert.equal(tries, 5);
  // Opening the walk again tries straight away.
  Native.watch.opened();
  await fix();
  assert.equal(tries, 6);
});

test("\"Start again\" on the phone is not undone by a check-in the Watch made before it", () => {
  const { context, ForestWatch, progress } = loadWatchApp();
  const before = Date.now() - 60000;
  ForestWatch.checkIn({ walkId: "royal", stopIndex: 0, checkedAt: before });
  context.state.selected = { type: "walk", walkId: "royal" };
  context.setWalkView = () => {};
  context.walkRestart();
  context.state.selected = null;
  ForestWatch.checkIn({ walkId: "royal", stopIndex: 1, checkedAt: before });
  assert.equal(progress().count, 0);
  ForestWatch.checkIn({ walkId: "royal", stopIndex: 1, checkedAt: Date.now() + 1000 });
  assert.deepEqual([...progress().reached], [1]);
});

test("\"Start again\" drops a Watch check-in still waiting for its walk", () => {
  const { context, ForestWatch, store } = loadWatchApp({ walks: null });
  ForestWatch.checkIn({ walkId: "royal", stopIndex: 0, checkedAt: Date.now() - 1000 });
  ForestWatch.checkIn({ walkId: "other", stopIndex: 0, checkedAt: Date.now() - 1000 });
  context.state.selected = { type: "walk", walkId: "royal" };
  context.setWalkView = () => {};
  context.walkRestart();
  assert.deepEqual(JSON.parse(store.get("ff-watch-checkins-v1")).map((entry) => entry.walkId), ["other"]);
});

test("a check-in the iPhone shell still holds is applied at the next launch and then acknowledged", async () => {
  const entry = { walkId: "royal", stopIndex: 1, checkedAt: 1000 };
  const { ForestWatch, progress } = loadWatchApp({ held: [entry] });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual([...progress().reached], [1]);
  assert.deepEqual(ForestWatch.acked, [entry]);
});

test("the snapshot lists a walk's tree checkpoints among its stops", () => {
  const { walkSnapshotOf } = require("../js/walks.js");
  const checkpoint = { walk: "royal", order: 1, lat: 51.638, lon: 0.02, feature: { type: "veteran-tree", name: "English Oak" } };
  const snapshot = walkSnapshotOf(WATCH_WALK, { reached: [], completedAt: null }, {
    journey: [{ kind: "stop", stopIndex: 0 }, { kind: "checkpoint", cp: checkpoint }, { kind: "stop", stopIndex: 1 }],
    reachedIds: ["royal#1"], coins: { earned: 1, total: 2 }, now: 5,
  });
  assert.deepEqual(snapshot.items[1], { kind: "checkpoint", name: "English Oak", lat: 51.638, lon: 0.02, reached: true });
  assert.deepEqual(snapshot.coins, { earned: 1, total: 2 });
  assert.equal(snapshot.updatedAt, 5);
});

test("the Watch is given each stop's arrival story, and no story where there is nothing to tell", () => {
  const { walkSnapshotOf } = require("../js/walks.js");
  const stops = [
    { ...WATCH_WALK.stops[0], fact: "Built in 1883.", confidence: "high" },
    { ...WATCH_WALK.stops[1], fact: "Boudica fought here.", confidence: "low" },
    { name: "High Beach", lat: 51.66, lon: 0.04 },
  ];
  const snapshot = walkSnapshotOf({ ...WATCH_WALK, stops }, { reached: [], completedAt: null });
  assert.equal(snapshot.v, 1);
  assert.deepEqual(snapshot.items.map((item) => item.story), ["Built in 1883.", undefined, undefined]);
  assert.deepEqual(snapshot.items.map((item) => "story" in item), [true, false, false]);
});

test("locked-phone tree alerts exist only in the iPhone app that has the plugin", async () => {
  const started = [];
  const ForestAlerts = { start: async (session) => { started.push(session); return { started: true }; }, status: async () => { throw new Error("no answer"); } };
  const ios = loadNative({ capacitor: withPlugins({ ForestAlerts }) }).Native;
  assert.equal(await ios.treeAlerts.start({ targets: [] }), true);
  assert.equal(started.length, 1);
  assert.equal((await ios.treeAlerts.status()).notifications, "prompt", "a failed answer is never read as granted");
  const android = withPlugins({ ForestAlerts });
  android.getPlatform = () => "android";
  assert.equal(loadNative({ capacitor: android }).Native.treeAlerts, null);
  assert.equal(loadNative({ capacitor: withPlugins({}) }).Native.treeAlerts, null);
  assert.equal(loadNative().Native.treeAlerts, null);
});

// --- iPhone widget (spec/spec-native.md "iPhone widgets") ---

function widgetPlugin({ fail = false } = {}) {
  const sent = [];
  return {
    sent,
    setState: async ({ json }) => {
      sent.push(JSON.parse(json));
      if (fail) throw new Error("no app group");
    },
  };
}

test("only the iPhone and Android apps with the widget plugin get a widget bridge", async () => {
  assert.equal(loadNative().Native.widget, null);
  assert.equal(loadNative({ capacitor: fakeCapacitor() }).Native.widget, null);
  assert.equal(loadNative({ capacitor: fakeCapacitor({ platform: "android" }) }).Native.widget, null);
  for (const platform of ["ios", "android"]) {
    const plugin = widgetPlugin({ fail: true });
    const { Native } = loadNative({ capacitor: fakeCapacitor({ platform, plugins: { ForestWidget: plugin } }) });
    assert.equal(await Native.widget.setState({ schema: 1 }), false, "a failing widget never throws into the app");
    assert.deepEqual(plugin.sent, [{ schema: 1 }], platform);
  }
});

// The real stores and js/widget-state.js in one page, with the bridge from js/native.js.
function loadWidgetApp({ plugin = widgetPlugin(), storage = {}, member = true, platform = "ios", plugins = {} } = {}) {
  const page = loadNative({ capacitor: fakeCapacitor({ platform, plugins: { ...plugins, ForestWidget: plugin } }), storage, document: { addEventListener() {} } });
  const { context } = page;
  const timers = [];
  const handlers = {};
  const gate = { member };
  context.setTimeout = (fn) => timers.push(fn);
  context.document = { readyState: "complete", visibilityState: "visible", addEventListener: (type, fn) => { handlers[type] = fn; } };
  context.communityEnabled = () => gate.member;
  context.state = { overviewFilters: [], overviewExpandedGroups: [] };
  vm.runInContext("const FILTER_STATE_KEY = 'forest-finds-filter-state-v1';", context);
  for (const file of ["categories.js", "walks.js", "walk-progress.js", "visit-log.js", "filter-state.js", "widget-state.js"]) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, "js", file), "utf8"), context, { filename: file });
  }
  const settle = async () => {
    while (timers.length) timers.shift()();
    await new Promise((resolve) => setImmediate(resolve));
  };
  const run = async (code) => { vm.runInContext(code, context); await settle(); };
  const background = async () => { context.document.visibilityState = "hidden"; handlers.visibilitychange(); await settle(); };
  return { ...page, plugin, gate, run, settle, background };
}

test("the widget is told the saved filters, visits and walk under way, and only when something changes", async () => {
  const app = loadWidgetApp();
  await app.settle();
  assert.equal(app.plugin.sent.length, 1);
  const [first] = app.plugin.sent;
  assert.equal(first.schema, 1);
  assert.ok(first.updatedAt > 0);
  assert.ok(first.filters.includes("pubs"));
  assert.deepEqual({ visits: first.visits, walk: first.activeWalk, member: first.walksMember }, { visits: {}, walk: null, member: true });
  await app.background();
  assert.equal(app.plugin.sent.length, 1, "nothing changed, nothing sent");

  await app.run("state.overviewFilters = ['pubs', 'trees']; saveFilterState();");
  assert.deepEqual(app.plugin.sent.at(-1).filters, ["pubs", "trees"]);
  await app.run("createVisitTracker().onFix({ latitude: 51.6, longitude: 0.05, accuracy: 5 }, [{ id: 'hall', latitude: 51.6, longitude: 0.05 }], { key: () => 'id:hall', now: 1000 });");
  assert.deepEqual(app.plugin.sent.at(-1).visits, { "id:hall": { count: 1, lastAt: 1000 } });
  await app.run("markStopReached('older', 0, 3, null, 10); markStopReached('newer', 1, 3, null, 20);");
  assert.deepEqual(app.plugin.sent.at(-1).activeWalk, { id: "newer", reached: [1], startedAt: 20 });
  await app.run("markWalkComplete('newer', 3);");
  assert.deepEqual(app.plugin.sent.at(-1).activeWalk, { id: "older", reached: [0], startedAt: 10 });
  await app.run("resetWalk('older');");
  assert.equal(app.plugin.sent.at(-1).activeWalk, null);
});

test("the widget is told which trees this reader has already checked, so it offers no coins for them", async () => {
  const app = loadWidgetApp();
  app.context.communityReadLocal = () => ({ "tree:12": { status: "VERIFIED" }, "tree:3": { status: "GONE" }, "place:id:x": { status: "OPEN_CONFIRMED" }, "moved-confirm:tree:9": {} });
  await app.settle();
  assert.deepEqual(app.plugin.sent.at(-1).verifiedTrees, ["tree:r12", "tree:r3"]);
  app.gate.member = false;
  await app.run("widgetStateChanged();");
  assert.deepEqual(app.plugin.sent.at(-1).verifiedTrees, []);
});

test("clearing or turning off visit history empties it in the widget too", async () => {
  const storage = { "ff-visit-log-v1": JSON.stringify({ "tree:r1": { count: 2, firstAt: 1, lastAt: 5 } }) };
  for (const change of ["clearVisitLog();", "setVisitLogEnabled(false);"]) {
    const app = loadWidgetApp({ storage });
    await app.settle();
    assert.deepEqual(app.plugin.sent.at(-1).visits, { "tree:r1": { count: 2, lastAt: 5 } });
    await app.run(change);
    assert.deepEqual(app.plugin.sent.at(-1).visits, {}, change);
  }
});

test("someone without the beta sends no walk, and leaving the beta is picked up", async () => {
  const storage = { "ff-walk-progress-v1": JSON.stringify({ w: { reached: [0], startedAt: 1, completedAt: null } }) };
  const app = loadWidgetApp({ storage });
  await app.settle();
  assert.deepEqual(app.plugin.sent.at(-1).activeWalk, { id: "w", reached: [0], startedAt: 1 });
  app.gate.member = false;
  await app.run("widgetStateChanged();");
  assert.equal(app.plugin.sent.at(-1).walksMember, false);
  assert.equal(app.plugin.sent.at(-1).activeWalk, null);
});

test("a state the widget did not accept is sent again at the next chance, and the Android app sends it too", async () => {
  const app = loadWidgetApp({ plugin: widgetPlugin({ fail: true }) });
  await app.settle();
  await app.background();
  assert.equal(app.plugin.sent.length, 2);
  const android = loadWidgetApp({ platform: "android" });
  await android.run("saveFilterState();");
  await android.settle();
  assert.equal(android.plugin.sent.length, 1);
});

test("signing out in the app tells the widget at once that this reader is no longer a member, offline too", async () => {
  const forest = widgetPlugin();
  const auth = authPlugins({ stored: SIGNED_IN });
  const app = loadWidgetApp({ plugin: forest, plugins: auth.plugins });
  app.context.communityReadLocal = () => ({ "tree:12": { status: "VERIFIED" } });
  app.context.markStopReached("walk", 0, 3, null, 10);
  await settle();
  await app.settle();
  assert.deepEqual([forest.sent.at(-1).walksMember, forest.sent.at(-1).verifiedTrees.length], [true, 1]);
  await app.Native.auth.signOut();
  await app.settle();
  const last = forest.sent.at(-1);
  assert.deepEqual([last.walksMember, last.activeWalk, last.verifiedTrees], [false, null, []]);
});

// The Watch app with the real report code, so a tree is verified as the tree card does it. `checkpoints: null` is an app
// relaunched and not yet asked for the walk's trees.
const WATCH_TREE = { walk: "royal", order: 1, lat: 51.638, lon: 0.019, feature: { type: "veteran-tree", recordNumber: "12", species: "Oak" } };
const HOUR = 60 * 60 * 1000;
function loadWatchReportApp({ checkpoints = [WATCH_TREE], storage } = {}) {
  const app = loadWatchApp({ storage });
  const { context } = app;
  for (const file of ["points-currency.js", "community.js"]) vm.runInContext(fs.readFileSync(path.join(ROOT, "js", file), "utf8"), context);
  context.fetch = () => {};
  context.fetchMapData = async () => ({ ok: true, json: async () => ({ checkpoints: [WATCH_TREE] }) });
  Object.assign(context, { communityEnabled: () => true, communityWhenDeviceDecided: async () => {}, communityRefreshStatusSlots() {}, communityRange: () => ({ state: "near" }), outboxAdd: async () => {}, crypto: globalThis.crypto });
  if (checkpoints) vm.runInContext(`walkCheckpointsData = ${JSON.stringify({ checkpoints })}`, context);
  const verify = async (number) => {
    await context.communitySubmitReport({ target: `tree:${number}`, status: "VERIFIED", targetLat: WATCH_TREE.lat, targetLon: WATCH_TREE.lon });
    await settle();
  };
  const later = (ms) => vm.runInContext(`{ const at = Date.now() + ${ms}; Date.now = () => at; }`, context);
  return { ...app, verify, later, coins: () => app.ForestWatch.sent.map((s) => s.coins) };
}

test("verifying a coin tree away from the walk screen sends the Watch the walk's new coin count", async () => {
  const app = loadWatchReportApp();
  app.context.publishWalkSnapshot(WATCH_WALK);
  await app.verify("99");
  assert.equal(app.ForestWatch.sent.length, 1);
  await app.verify("12");
  assert.deepEqual(app.coins(), [{ earned: 0, total: 1 }, { earned: 1, total: 1 }]);
});

test("verifying a tree of a walk left more than 12 hours ago does not bring it back on the Watch", async () => {
  const app = loadWatchReportApp();
  app.context.publishWalkSnapshot(WATCH_WALK);
  app.later(12 * HOUR + 1000);
  await app.verify("12");
  assert.equal(app.ForestWatch.sent.length, 1);
});

test("a coin sent to the Watch does not lengthen the 12 hours the walk is followed for", async () => {
  const second = { ...WATCH_TREE, order: 2, feature: { ...WATCH_TREE.feature, recordNumber: "13" } };
  const app = loadWatchReportApp({ checkpoints: [WATCH_TREE, second] });
  app.context.publishWalkSnapshot(WATCH_WALK);
  const walkedAt = app.ForestWatch.sent[0].updatedAt;
  app.later(11 * HOUR);
  await app.verify("12");
  assert.equal(app.ForestWatch.sent.at(-1).activeAt, walkedAt);
  app.later(2 * HOUR);
  await app.verify("13");
  assert.equal(app.ForestWatch.sent.length, 2);
});

test("a tree verified after a relaunch, before the walk's trees have loaded, still sends the Watch its coin", async () => {
  const before = loadWatchReportApp();
  before.context.publishWalkSnapshot(WATCH_WALK);
  const app = loadWatchReportApp({ checkpoints: null, storage: Object.fromEntries(before.store) });
  await app.verify("12");
  assert.deepEqual(app.coins(), [{ earned: 1, total: 1 }]);
});

test("a trail walk is not sent to the Watch, which would check in its start and finish it unwalked", () => {
  const trail = { ...WATCH_WALK, id: "trail", routeKind: "official", stops: [WATCH_WALK.stops[0]] };
  const { context, ForestWatch } = loadWatchApp({ walks: [WATCH_WALK, trail] });
  context.publishWalkSnapshot(trail);
  assert.equal(ForestWatch.sent.length, 0);
  context.publishWalkSnapshot(WATCH_WALK);
  assert.deepEqual(ForestWatch.sent.map((s) => s.walkId), ["royal"]);
});

test("a Watch plugin with no destination call does not stop the app from working", () => {
  const { send, addListener, pending, ack } = fakeForestWatch();
  const link = loadNative({ capacitor: withPlugins({ ForestWatch: { send, addListener, pending, ack } }) }).Native.watch;
  assert.doesNotThrow(() => { link.destination(null); link.destination({ name: "The Owl" }); });
});

// --- The place being navigated to, on the Watch ------------------------------------------------

// The app's own naming and icon rules over js/watch-destination.js. The selection's target is the item itself, as
// selectedCompassTarget (js/app.js) gives it for these types; test/e2e/121-apple-watch.spec.js drives the real one.
function loadDestinationApp({ native = true, platform = "ios" } = {}) {
  const ForestWatch = fakeForestWatch();
  const capacitor = fakeCapacitor({ platform });
  capacitor.Plugins.ForestWatch = ForestWatch;
  const app = loadNative(native ? { capacitor } : {});
  const { context } = app;
  Object.assign(context, {
    state: { selected: null, userLocation: { latitude: 51.66, longitude: 0.05 } },
    document: { querySelector: () => null, getElementById: () => null, addEventListener() {} },
    projectLonLat: () => null,
    selectedCompassTarget: () => {
      const { selected } = context.state;
      if (!selected) return null;
      if (selected.type === "walk") throw new Error("a walk's target is not to be asked for: asking makes one");
      return selected.type === "settings" ? null : selected.item;
    },
    hasRealLocation: () => Boolean(context.state.userLocation) && !context.state.userLocation.isDefault,
    canGuideToPlaces: () => true,
  });
  context.window.addEventListener = context.window.addEventListener || (() => {});
  for (const file of ["categories.js", "normalize.js", "router-rules.js", "inspector.js", "town-trees.js", "cow-names.js", "watch-destination.js"]) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, "js", file), "utf8"), context, { filename: file });
  }
  const select = (selected) => { context.state.selected = selected; context.watchDestinationSync(); };
  return { ...app, ForestWatch, select };
}

const OAK = { commonName: "Pedunculate Oak", latinName: "Quercus robur", latitude: 51.6612345678, longitude: 0.0512345678 };
const PUB = { name: "The Owl", latitude: 51.655, longitude: 0.041, category: "pub" };

test("the place selected on the iPhone goes to the Watch with its name, position and the app's own icon", () => {
  const { ForestWatch, select } = loadDestinationApp();
  select({ type: "tree", item: OAK });
  const sent = ForestWatch.destinations.at(-1);
  assert.deepEqual({ ...sent, at: 0 }, { name: "Pedunculate Oak", latitude: 51.661235, longitude: 0.051235, icon: "tree-english-oak", at: 0 });
  assert.ok(Math.abs(Date.now() - sent.at) < 60000);
});

test("the Watch is told only when the destination changes, and that there is none once it is deselected or left", () => {
  const { ForestWatch, select, context } = loadDestinationApp();
  const { destinations } = ForestWatch;
  select(null);
  assert.deepEqual(destinations, [""], "clears what an earlier launch left there");
  const selected = { type: "landmark", item: PUB };
  select(selected);
  context.watchDestinationSync();
  context.watchDestinationSync();
  assert.equal(destinations.length, 2);
  assert.equal(destinations[1].name, "The Owl");
  assert.equal(destinations[1].icon, "beer");
  select({ type: "water", item: { name: "Connaught Water", latitude: 51.642, longitude: 0.023 } });
  assert.deepEqual([destinations[2].name, destinations[2].icon], ["Connaught Water", "ponds"]);
  select({ type: "cow", item: { serialNo: "12", latitude: 51.65, longitude: 0.04 } });
  assert.deepEqual([destinations[3].name, destinations[3].icon], ["Ethel", "cow"]);
  context.state.selected.item = { serialNo: "12", latitude: 51.651, longitude: 0.04 };
  context.watchDestinationSync();
  assert.equal(destinations[4].latitude, 51.651, "a cow that has moved");
  assert.equal(destinations[4].at, destinations[3].at, "is the same destination, not a new one");
  select({ type: "walk", walkId: "royal" });
  assert.equal(destinations[5], "");
  select({ type: "settings" });
  select(null);
  assert.equal(destinations.length, 6);
});

test("a place being headed to outlasts Settings, Feedback and Community, and is the same pick on coming back", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1000 });
  const { ForestWatch, select, context, changes } = loadGuideApp();
  context.Date = Date; // the app's clock is the mocked one
  select({ type: "landmark", item: PUB });
  for (const type of ["settings", "report", "community"]) {
    t.mock.timers.tick(60000);
    select({ type, item: null });
    assert.equal(context.guideDestination()?.name, "The Owl", type);
  }
  t.mock.timers.tick(60000);
  select({ type: "landmark", item: PUB });
  assert.equal(ForestWatch.destinations.length, 1, "the Watch was told once");
  assert.equal(changes.length, 1, "and so were the widget and lock screen");
  assert.equal(context.guideDestination().at, 1000);
  select({ type: "settings", item: null });
  select(null);
  assert.equal(ForestWatch.destinations.at(-1), "", "Nearby ends it");
  select({ type: "settings", item: null });
  assert.equal(context.guideDestination(), null, "and it stays ended");
  select({ type: "landmark", item: PUB });
  context.canGuideToPlaces = () => false;
  select({ type: "water", item: { name: "Connaught Water", latitude: 51.642, longitude: 0.023 } });
  context.canGuideToPlaces = () => true;
  select({ type: "settings", item: null });
  assert.equal(context.guideDestination(), null, "nor does the last one return after opening something else");
});

test("tapping the same place again is a new pick, so a card stopped, swiped away or timed out comes back", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1000 });
  const { context, select, ForestWatch } = loadGuideApp();
  context.Date = Date;
  select({ type: "landmark", item: PUB });
  t.mock.timers.tick(60000);
  select({ type: "landmark", item: PUB });
  assert.equal(context.guideDestination().at, 61000);
  assert.equal(ForestWatch.destinations.at(-1).at, 61000);
  t.mock.timers.tick(3 * 3600000);
  select({ type: "landmark", item: PUB });
  assert.equal(context.guideDestination().at, 61000 + 3 * 3600000);
});

test("a place never headed to is not picked up later from Settings", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1000 });
  const { context, select } = loadGuideApp();
  context.Date = Date;
  context.state.userLocation = null;
  select({ type: "landmark", item: PUB });
  t.mock.timers.tick(5 * 3600000);
  context.state.userLocation = { latitude: 51.66, longitude: 0.05 };
  select({ type: "settings", item: null });
  assert.equal(context.guideDestination(), null);
});

test("a place held through Settings is dropped three hours after it was picked", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1000 });
  const { ForestWatch, select, context } = loadGuideApp();
  context.Date = Date;
  select({ type: "landmark", item: PUB });
  select({ type: "settings", item: null });
  t.mock.timers.tick(3 * 3600000 - 1);
  context.watchDestinationSync();
  assert.equal(ForestWatch.destinations.at(-1).name, "The Owl");
  t.mock.timers.tick(1);
  context.watchDestinationSync();
  assert.equal(ForestWatch.destinations.at(-1), "");
});

test("nothing is sent as a destination without a real location, or for a place that cannot be guided to", () => {
  const { ForestWatch, select, context } = loadDestinationApp();
  context.state.userLocation = { isDefault: true };
  select({ type: "tree", item: OAK });
  context.state.userLocation = { latitude: 51.66, longitude: 0.05 };
  context.canGuideToPlaces = () => false;
  select({ type: "tree", item: OAK });
  context.canGuideToPlaces = () => true;
  select({ type: "environment", item: { properties: { name: "Deer park" } } });
  assert.deepEqual(ForestWatch.destinations, [""]);
});

test("the website and an app without the watch link send no destination", () => {
  const web = loadDestinationApp({ native: false });
  web.select({ type: "tree", item: OAK });
  assert.deepEqual(web.ForestWatch.destinations, []);
  assert.equal(loadNative({ capacitor: fakeCapacitor({ platform: "android" }) }).Native.watch, null);
});

test("the place selected in the Android app goes to the Wear OS watch", () => {
  const { ForestWatch, select } = loadDestinationApp({ platform: "android" });
  select({ type: "tree", item: OAK });
  const sent = ForestWatch.destinations.at(-1);
  assert.deepEqual([sent.name, sent.latitude, sent.longitude, sent.icon], ["Pedunculate Oak", 51.661235, 0.051235, "tree-english-oak"]);
  select(null);
  assert.equal(ForestWatch.destinations.at(-1), "");
});

test("a check-in from a Wear OS watch marks the stop reached in the Android app, and the watch hears back", () => {
  const { ForestWatch, progress } = loadWatchApp({ platform: "android" });
  ForestWatch.checkIn({ walkId: "royal", stopIndex: 0, checkedAt: Date.now() });
  assert.deepEqual([...progress().reached], [0]);
  assert.equal(ForestWatch.sent.at(-1).walkId, "royal");
  assert.equal(ForestWatch.sent.at(-1).items[0].reached, true);
});

// What the widget and the lock screen are told about the destination (guideDestination, js/watch-destination.js).
function loadGuideApp(options) {
  const app = loadDestinationApp(options);
  const changes = [];
  Object.assign(app.context, {
    SELECTION_ROUTES: [{ type: "tree", param: "tree", toKey: (item) => app.context.treeHashKey(item) }],
    widgetStateChanged: () => changes.push(app.context.guideDestination()),
  });
  return { ...app, changes };
}

test("the destination is told as a place with its picture and page, with or without a Watch", () => {
  const { context, select } = loadGuideApp();
  context.Native.watch = null;
  select({ type: "tree", item: { ...OAK, recordNumber: "12" } });
  const destination = context.guideDestination();
  assert.deepEqual(Object.keys(destination).sort(), ["at", "icon", "latitude", "longitude", "name", "path", "type"]);
  assert.deepEqual([destination.type, destination.name, destination.icon], ["tree", "Pedunculate Oak", context.filterKindIconSlug("trees")]);
  assert.ok(destination.path.startsWith("/nearby#tree="), destination.path);
  select(null);
  assert.equal(context.guideDestination(), null);
});

test("the widget is told once when the destination changes and once when it goes", () => {
  const { context, select, changes } = loadGuideApp();
  select({ type: "landmark", item: PUB });
  context.watchDestinationSync();
  assert.equal(changes.length, 1);
  assert.equal(changes[0].name, "The Owl");
  select(null);
  assert.equal(changes.length, 2);
  assert.equal(changes[1], null);
});

// A walk opened and sent to a watch, none of its stops reached yet, with its first stop being navigated to.
function guideFirstStop(platform) {
  const app = loadGuideApp({ platform });
  const { context, select } = app;
  const walk = { id: "royal", title: "Royal", stops: [{}, {}] };
  Object.assign(context, {
    WATCH_STALE_MS: 12 * 3600000,
    loadedWalkById: (id) => (id === walk.id ? walk : null),
    walkProgressOf: () => ({ reached: [] }),
    walkNextStopIndex: () => 0,
  });
  context.Native.watch.send({ walkId: walk.id, updatedAt: Date.now() });
  select({ type: "walk", walkId: walk.id, stopIndex: 0, navTarget: { name: "Lodge", latitude: 51.66, longitude: 0.05 } });
  return context.guideDestination();
}

test("Android still shows a just-opened walk's first stop on the widget and lock screen, watch or no watch", () => {
  assert.equal(guideFirstStop("android").name, "Lodge");
});

test("the iPhone leaves the next stop of a walk its Watch follows to the walk", () => {
  assert.equal(guideFirstStop("ios"), null);
});

test("a tree checkpoint opened on the way to a walk stop, and the way back to it, keep the stop as the destination", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1000 });
  const { context, select, ForestWatch } = loadGuideApp();
  context.Date = Date;
  const walk = { id: "royal", title: "Royal", stops: [{}, {}] };
  const reached = [];
  Object.assign(context, {
    WATCH_STALE_MS: 12 * 3600000,
    loadedWalkById: () => walk,
    walkProgressOf: () => ({ reached }),
    walkNextStopIndex: () => 1,
  });
  const lodge = () => ({ name: "Lodge", latitude: 51.66, longitude: 0.05 });
  select({ type: "walk", walkId: walk.id, stopIndex: 0, navTarget: lodge() });
  t.mock.timers.tick(60000);
  select({ type: "walk", walkId: walk.id, stopIndex: null, checkpoint: 2 });
  assert.equal(context.guideDestination()?.name, "Lodge");
  // Back on the stop: its screen is drawn before its target is made again.
  select({ type: "walk", walkId: walk.id, stopIndex: 0 });
  assert.equal(context.guideDestination()?.name, "Lodge");
  select({ type: "walk", walkId: walk.id, stopIndex: 0, navTarget: lodge() });
  assert.equal(context.guideDestination().at, 1000);
  assert.equal(ForestWatch.destinations.length, 1);
  select({ type: "walk", walkId: walk.id, stopIndex: null, checkpoint: 2 });
  reached.push(0);
  context.watchDestinationSync();
  assert.equal(ForestWatch.destinations.at(-1), "", "a stop checked in meanwhile is no longer headed to");
});

// A two-stop walk on screen, moved about by the walk screen's own setWalkView.
function loadWalkGuideApp() {
  const app = loadGuideApp();
  const { context } = app;
  const walk = { id: "royal", title: "Royal", stops: [{ name: "Lodge", lat: 51.66, lon: 0.05 }, { name: "Pond", lat: 51.65, lon: 0.04 }] };
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js", "walk-screen.js"), "utf8"), context, { filename: "walk-screen.js" });
  Object.assign(context, {
    WATCH_STALE_MS: 12 * 3600000,
    routeApplyDepth: 0,
    walkCheckpointsData: null,
    loadedWalkById: () => walk,
    walkProgressOf: () => ({ reached: [], status: "active" }),
    walkNextStopIndex: () => 1,
    walkScreen: () => (context.state.selected?.type === "walk" ? context.state.selected : null),
    walkNavigateToStop: () => {
      context.state.selected.navTarget = context.walkStopNavTarget(walk.stops[context.state.selected.stopIndex]);
      context.watchDestinationSync();
    },
    ...Object.fromEntries(["renderWalkScreen", "syncHashFromSelection", "replaceUrlWithCurrentScreenRoute", "clearWalkBanner",
      "ensureRoutingGraph", "frameWalk", "updateCompassOverlay", "requestDraw"].map((name) => [name, () => {}])),
  });
  app.select({ type: "walk", walkId: walk.id, stopIndex: null });
  return app;
}

test("closing a tree checkpoint opened on the way to a walk stop keeps the stop as the destination", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1000 });
  const { context, ForestWatch } = loadWalkGuideApp();
  context.Date = Date;
  context.setWalkView({ stopIndex: 0 });
  t.mock.timers.tick(60000);
  context.setWalkView({ checkpoint: 2 });
  context.setWalkView({ checkpoint: null });
  assert.equal(context.guideDestination()?.name, "Lodge");
  assert.equal(ForestWatch.destinations.at(-1).name, "Lodge");
  context.setWalkView({ stopIndex: 0 });
  assert.equal(context.guideDestination().at, 1000);
});

test("Back to the walk from the stop itself ends the heading, and the stop opened again is a new pick", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1000 });
  const { context, ForestWatch } = loadWalkGuideApp();
  context.Date = Date;
  context.setWalkView({ stopIndex: 0 });
  context.setWalkView({});
  assert.equal(context.guideDestination(), null);
  assert.equal(ForestWatch.destinations.at(-1), "");
  t.mock.timers.tick(60000);
  context.setWalkView({ stopIndex: 0 });
  assert.equal(context.guideDestination().at, 61000);
});

// The same walk with the lock screen's own code, stop 0 its next: what setDestination is given while a stop is navigated to.
async function lockStops({ followed }) {
  const app = loadGuideApp();
  const { context, select } = app;
  const walk = { id: "crawl", title: "Crawl", stops: [{}, {}] };
  const told = [];
  context.localStorage.setItem("ff-nearby-lockscreen-v1", JSON.stringify({ choice: "on", since: null }));
  if (followed) context.localStorage.setItem("ff-walk-lockscreen-v1", JSON.stringify({ choice: "on", following: { walkId: walk.id, since: Date.now() } }));
  for (const file of ["walk-lockscreen.js", "nearby-lockscreen.js"]) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, "js", file), "utf8"), context, { filename: file });
  }
  Object.assign(context, {
    loadedWalkById: () => walk,
    walkProgressOf: () => ({ reached: [] }),
    walkNextStopIndex: () => 0,
    widgetMember: () => true,
    widgetActiveWalk: () => ({ id: walk.id, startedAt: Date.now() }),
    walkLockPlugin: () => ({
      setDestination: async ({ destination }) => told.push(destination.name),
      clearDestination: async () => told.push(null),
    }),
    nearbyLockList: () => ({}),
    nearbyLockWatch: () => {},
    nearbyLockRedraw: () => {},
  });
  vm.runInContext("nearbyLockSupported = true; destinationLockReady = true", context);
  const stop = async (stopIndex, name) => {
    select({ type: "walk", walkId: walk.id, stopIndex, navTarget: { name, latitude: 51.66 + stopIndex / 1000, longitude: 0.05 } });
    await vm.runInContext("nearbyLockQueue", context);
    return { lock: told.at(-1) ?? null, widget: context.guideDestination()?.name ?? null };
  };
  return { next: await stop(0, "Foresters Arms"), other: await stop(1, "Lodge") };
}

test("the lock screen card keeps the picked place's own details while Settings is open", async () => {
  const app = loadGuideApp();
  const { context, select } = app;
  const told = [];
  context.localStorage.setItem("ff-nearby-lockscreen-v1", JSON.stringify({ choice: "on", since: null }));
  for (const file of ["walk-lockscreen.js", "nearby-lockscreen.js"]) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, "js", file), "utf8"), context, { filename: file });
  }
  Object.assign(context, {
    walkLockPlugin: () => ({
      setDestination: async ({ destination }) => told.push(destination),
      clearDestination: async () => told.push(null),
    }),
    nearbyLockList: () => ({}),
    nearbyLockWatch: () => {},
    nearbyLockRedraw: () => {},
  });
  vm.runInContext("nearbyLockSupported = true; destinationLockReady = true", context);
  select({ type: "landmark", item: PUB });
  await vm.runInContext("nearbyLockQueue", context);
  select({ type: "settings", item: null });
  context.destinationLockSync();
  await vm.runInContext("nearbyLockQueue", context);
  assert.deepEqual(told.map((destination) => destination?.name), ["The Owl"]);
});

test("a stop of a walk that is under way but not on the lock screen is shown there, while the widget keeps the next stop as the walk", async () => {
  const { next, other } = await lockStops({ followed: false });
  assert.deepEqual(next, { lock: "Foresters Arms", widget: null });
  assert.deepEqual(other, { lock: "Lodge", widget: "Lodge" });
});

test("a walk followed on the lock screen shows its own next stop, and another of its stops takes the card over", async () => {
  const { next, other } = await lockStops({ followed: true });
  assert.deepEqual(next, { lock: null, widget: null });
  assert.deepEqual(other, { lock: "Lodge", widget: "Lodge" });
});
