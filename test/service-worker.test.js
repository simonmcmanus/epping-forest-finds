// Behaviour of sw.js, executed against an in-memory Cache Storage and a scripted network.
// Every test asserts what a visitor or the network would observe (what was served, fetched,
// cached, or posted to open pages), never what the source text says.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.join(__dirname, "..");
const ORIGIN = "http://localhost:8080";
const absolute = (key) => new URL(typeof key === "string" ? key : key.url, `${ORIGIN}/`).href;

function makeCacheStorage(failPuts = []) {
  const stores = new Map();
  const open = (name) => {
    if (!stores.has(name)) stores.set(name, new Map());
    const entries = stores.get(name);
    const rebuild = (saved) => new Response(saved.body, { status: saved.status, headers: saved.headers });
    return {
      entries,
      async match(key) {
        const saved = entries.get(absolute(key));
        return saved ? rebuild(saved) : undefined;
      },
      async put(key, response) {
        for (const part of failPuts) {
          if (typeof part === "function" ? await part(name, absolute(key)) : name.includes(part)) throw new Error("QuotaExceededError");
        }
        entries.set(absolute(key), {
          status: response.status,
          headers: [...response.headers.entries()],
          body: await response.clone().text(),
        });
      },
      async delete(key) {
        return entries.delete(absolute(key));
      },
      async keys() {
        return [...entries.keys()].map((url) => ({ url }));
      },
      async addAll(urls) {
        for (const url of urls) await this.put(url, await fetchLog.fetch(url));
      },
      async add(url) {
        await this.put(url, await fetchLog.fetch(url));
      },
    };
  };
  const fetchLog = { fetch: null };
  return {
    stores,
    fetchLog,
    async open(name) { return open(name); },
    async keys() { return [...stores.keys()]; },
    async delete(name) { return stores.delete(name); },
    async match(key) {
      for (const name of stores.keys()) {
        const hit = await open(name).match(key);
        if (hit) return hit;
      }
      return undefined;
    },
  };
}

// network: (url, init) => Response | throws. Defaults to 200 with the URL as the body.
// update: an older worker is already active in this registration (an app or data release), as
// opposed to a visitor's very first install.
// Polls (bounded, yielding to the event loop) until the condition holds.
const until = async (condition) => {
  for (let i = 0; i < 1000; i += 1) {
    if (await condition()) return;
    await new Promise((resolve) => setImmediate(resolve));
  }
  assert.fail("condition was never met");
};

function loadServiceWorker({ dev = false, network, update = false, waiting = false, installing = false, fastTimers = false, failPuts = [], saveData = false, effectiveType } = {}) {
  const handlers = {};
  const waitingMessages = [];
  const registration = { ...(update ? { active: {} } : {}), ...(waiting ? { waiting: { postMessage: (message) => waitingMessages.push(message) } } : {}), ...(installing ? { installing: {} } : {}) };
  const cacheStorage = makeCacheStorage(failPuts);
  const requested = [];
  const posted = [];
  let skipWaitingCalls = 0;
  let matchAllImpl = async () => [{ postMessage: (message) => posted.push(message) }];

  let networkNow = network;
  const fetchImpl = async (input, init = {}) => {
    const url = absolute(input);
    requested.push({ url, init });
    if (networkNow) return networkNow(url, init);
    return new Response(`body of ${url}`, { status: 200 });
  };
  cacheStorage.fetchLog.fetch = fetchImpl;

  const context = {
    self: {
      __DEV__: dev ? true : undefined,
      location: { origin: ORIGIN, href: `${ORIGIN}/sw.js` },
      addEventListener: (type, handler) => { handlers[type] = handler; },
      skipWaiting: () => { skipWaitingCalls += 1; },
      clients: {
        claim: async () => {},
        matchAll: (...args) => matchAllImpl(...args),
      },
      registration,
      navigator: { connection: { saveData, effectiveType } },
    },
    importScripts: (...files) => {
      for (const file of files) vm.runInContext(fs.readFileSync(path.join(root, file), "utf8"), context);
    },
    caches: cacheStorage,
    fetch: fetchImpl,
    Response, Headers, URL, console, Date, Promise, AbortController,
    // fastTimers collapses long waits so a test need not sit through them: the 30s response timeout
    // becomes 20ms and the 5 minute file ceiling 300ms, keeping their order.
    setTimeout: (fn, ms, ...args) => setTimeout(fn, fastTimers && ms >= 1000 ? (ms >= 60000 ? 300 : 20) : ms, ...args),
    clearTimeout,
  };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(root, "sw.js"), "utf8"), context, { filename: "sw.js" });

  const constant = (name) => vm.runInContext(name, context);

  async function dispatchLifecycle(type) {
    const waits = [];
    handlers[type]({ waitUntil: (p) => waits.push(p) });
    await Promise.all(waits);
  }

  // Fires a fetch event; resolves to { handled, response }. handled is false when the worker
  // declined the request (so the browser goes to the network by itself).
  async function request(pathname, { mode = "cors", method = "GET" } = {}) {
    let responded;
    handlers.fetch({
      request: { url: `${ORIGIN}${pathname}`, method, mode },
      respondWith: (value) => { responded = Promise.resolve(value); },
      waitUntil: () => {},
    });
    if (!responded) return { handled: false };
    return { handled: true, response: await responded };
  }

  async function message(data, port) {
    const waits = [];
    const replies = [];
    // A port, for a message that is answered on one (SAVE_FILE).
    handlers.message({ data, waitUntil: (p) => waits.push(p), source: { postMessage: (m) => replies.push(m) }, ports: [Object.assign(port || {}, { postMessage: (m) => replies.push(JSON.parse(JSON.stringify(m))) })] });
    await Promise.all(waits);
    return replies;
  }

  const settle = () => new Promise((resolve) => setTimeout(resolve, 10));

  return { setNetwork: (fn) => { networkNow = fn; }, registration, waitingMessages, setMatchAll: (fn) => { matchAllImpl = fn; }, cacheStorage, requested, posted, constant, dispatchLifecycle, request, message, settle, skipWaiting: () => skipWaitingCalls };
}

const body = async (response) => response.text();

test.describe("installing", () => {
  test("a first install downloads the app shell and leaves the map data to the page already fetching it", async () => {
    const sw = loadServiceWorker();
    await sw.dispatchLifecycle("install");
    await sw.settle();
    const fetched = new Set(sw.requested.map((r) => r.url));
    for (const file of sw.constant("APP_SHELL")) {
      assert.ok(fetched.has(absolute(file)), `${file} should be downloaded`);
    }
    assert.deepEqual(sw.requested.filter((r) => r.url.includes("/data/")).map((r) => r.url), [],
      "no map file is downloaded a second time while the first page is downloading it");
  });

  test("a first install leaves the map data to the page even when the page's first files have already reached the cache", async () => {
    const sw = loadServiceWorker();
    // js/loader.js can hand over a small file before install gets as far as the data cache.
    await (await sw.cacheStorage.open(sw.constant("DATA_CACHE_NAME"))).put("./data/events.json", new Response("{}"));
    await sw.dispatchLifecycle("install");
    await sw.settle();
    assert.deepEqual(sw.requested.filter((r) => r.url.includes("/data/")).map((r) => r.url), []);
  });

  test("after a first visit, the map files the page handed over are served offline and the next sync fills in the rest", async () => {
    const sw = loadServiceWorker();
    await sw.dispatchLifecycle("install");
    await sw.dispatchLifecycle("activate");
    // What js/loader.js does on a first visit, for each file the page downloaded.
    const dataCache = await sw.cacheStorage.open(sw.constant("DATA_CACHE_NAME"));
    await dataCache.put("./data/local-paths.geojson", new Response("paths from the page"));
    sw.requested.length = 0;

    const served = await sw.request("/data/local-paths.geojson");
    assert.equal(await body(served.response), "paths from the page");
    assert.equal(sw.requested.length, 0, "served from the cache, not downloaded again");

    await sw.message({ type: "SYNC_DATA" });
    const synced = new Set(sw.requested.map((r) => r.url));
    for (const file of sw.constant("DATA_SHELL")) {
      assert.ok(await dataCache.match(file), `${file} is cached after the first sync`);
    }
    assert.ok(synced.has(absolute("./data/local-environment.geojson")), "a file the page never handed over is fetched by the sync");
  });

  test("the beta walks files are not downloaded by install or the first data sync", async () => {
    const sw = loadServiceWorker();
    await sw.dispatchLifecycle("install");
    await sw.dispatchLifecycle("activate");
    await sw.message({ type: "SYNC_DATA" });
    await sw.settle();
    const walks = sw.requested.filter((r) => /data\/walk/.test(r.url));
    assert.deepEqual(walks, [], "a device without the beta never fetches the walks files");
    for (const list of ["DATA_SHELL", "DATA_CACHE_OPPORTUNISTIC"]) {
      assert.ok(!sw.constant(list).some((u) => /data\/walk/.test(u)), `${list} holds no walks file`);
    }
  });

  test("a raised town's own pub and church pictures are not downloaded by install or the first data sync", async () => {
    const sw = loadServiceWorker();
    await sw.dispatchLifecycle("install");
    await sw.dispatchLifecycle("activate");
    await sw.message({ type: "SYNC_DATA" });
    await sw.settle();
    assert.deepEqual(sw.requested.filter((r) => /places-map\/(close\/)?local\//.test(r.url)).map((r) => r.url), []);
  });

  test("the lazily loaded buildings file is cached by the first sync so buildings work offline", async () => {
    const sw = loadServiceWorker();
    await sw.dispatchLifecycle("install");
    await sw.dispatchLifecycle("activate");
    await sw.message({ type: "SYNC_DATA" });
    const dataCache = await sw.cacheStorage.open(sw.constant("DATA_CACHE_NAME"));
    assert.ok(await dataCache.match("./data/local-environment-buildings.geojson"), "buildings are cached for offline use");
  });

  test("the named-tree stories file is cached by the first sync and still served with the network down", async () => {
    let online = true;
    const sw = loadServiceWorker({
      network: (url) => {
        if (!online) throw new TypeError("offline");
        return /named-trees\.json/.test(url) ? new Response('{"namedTrees":[]}') : new Response("ok");
      },
    });
    await sw.dispatchLifecycle("install");
    await sw.dispatchLifecycle("activate");
    await sw.message({ type: "SYNC_DATA" });
    online = false;
    const served = await sw.request("/data/named-trees.json");
    assert.ok(served.handled, "the worker answers the request itself");
    assert.equal(await body(served.response), '{"namedTrees":[]}');
  });

  test("a reinstall fetches only the shell files that are not already cached", async () => {
    const sw = loadServiceWorker({ update: true });
    const appShell = sw.constant("APP_SHELL");
    const dataShell = sw.constant("DATA_SHELL");
    const appCache = await sw.cacheStorage.open(sw.constant("APP_CACHE_NAME"));
    const dataCache = await sw.cacheStorage.open(sw.constant("DATA_CACHE_NAME"));
    for (const file of appShell.slice(1)) await appCache.put(file, new Response("cached"));
    for (const file of dataShell.slice(1)) await dataCache.put(file, new Response("cached"));

    await sw.dispatchLifecycle("install");
    await sw.settle();

    const shellFetches = sw.requested.map((r) => r.url);
    assert.ok(shellFetches.includes(absolute(appShell[0])), "the one missing app file is fetched");
    assert.ok(shellFetches.includes(absolute(dataShell[0])), "the one missing data file is fetched");
    for (const file of [...appShell.slice(1), ...dataShell.slice(1)]) {
      assert.ok(!shellFetches.includes(absolute(file)), `${file} was already cached and must not be re-downloaded`);
    }
  });

  test("an update is ready without waiting for the flat map's big files, which arrive behind it", async () => {
    // A visitor who has only used the 3D Places map has none of them yet.
    const big = ["local-paths", "local-environment", "local-environment-buildings"].map((name) => `${ORIGIN}/data/${name}.geojson`);
    const held = [];
    const sw = loadServiceWorker({
      update: true,
      network: (url) => big.includes(url)
        ? new Promise((resolve) => held.push(() => resolve(new Response("late"))))
        : new Response("new"),
    });

    let installed = false;
    const install = sw.dispatchLifecycle("install").then(() => { installed = true; });
    await until(() => installed);
    await install;

    await until(() => held.length === big.length);
    held.forEach((release) => release());
    const dataCache = await sw.cacheStorage.open(sw.constant("DATA_CACHE_NAME"));
    await until(async () => (await Promise.all(big.map((url) => dataCache.match(url)))).every(Boolean));
  });

  test("an update keeps the flat map's big files already saved, without downloading them again", async () => {
    const big = ["local-roads", "local-paths", "local-environment", "local-environment-buildings"].map((name) => `./data/${name}.geojson`);
    const sw = loadServiceWorker({ update: true });
    const older = await sw.cacheStorage.open("forest-finds-data-v1");
    for (const url of big) await older.put(url, new Response(`saved ${url}`));
    await sw.dispatchLifecycle("install");
    await sw.dispatchLifecycle("activate");

    const dataCache = await sw.cacheStorage.open(sw.constant("DATA_CACHE_NAME"));
    for (const url of big) assert.equal(await (await dataCache.match(url)).text(), `saved ${url}`);
    assert.deepEqual(sw.requested.filter(({ url }) => big.map(absolute).includes(url)), []);
  });

  test("a data cache version bump keeps the previous data usable and schedules a background refresh", async () => {
    const sw = loadServiceWorker({ update: true });
    const previous = await sw.cacheStorage.open("forest-finds-data-0");
    await previous.put("./data/local-roads.geojson", new Response("old roads"));

    await sw.dispatchLifecycle("install");

    const current = await sw.cacheStorage.open(sw.constant("DATA_CACHE_NAME"));
    assert.equal(await body(await current.match("./data/local-roads.geojson")), "old roads", "old bodies carried over");
    assert.ok(
      !sw.requested.some((r) => r.url.endsWith("/data/local-roads.geojson")),
      "the carried-over file is not downloaded again during install"
    );
    const state = await (await current.match("./__data-sync-state")).json();
    assert.notEqual(state.staleSince, undefined, "the adopted data is marked stale so the next sync is not throttled");
  });

  test("install succeeds even when the optional tree chunks and icons cannot be downloaded", async () => {
    const sw = loadServiceWorker({
      update: true,
      network: (url) => (/\/data\/(trees\/chunk-|icons\/)/.test(url) ? Promise.reject(new TypeError("offline")) : new Response("ok")),
    });
    await sw.dispatchLifecycle("install");
    await sw.settle();
    const dataCache = await sw.cacheStorage.open(sw.constant("DATA_CACHE_NAME"));
    assert.ok(await dataCache.match("./data/trees/index.json"), "the tree chunk index is in the cache");
    assert.ok(!(await dataCache.match("./data/trees/chunk-lat5163_lon0.json")), "a chunk that failed to download is simply absent, not an install failure");
  });

  test("a release keeps the 3D Places map for a device that had it, and does not download it for one that never opened it", async () => {
    const file = "/js/places-map-3d.js";
    const offered = (changed) => (url, init) => {
      if (!url.includes(file)) return new Response("ok");
      const known = init.headers && init.headers.get("If-None-Match") === '"v1"';
      return known && !changed ? new Response(null, { status: 304 }) : new Response("the new engine");
    };
    const updated = async (network, had = true) => {
      const sw = loadServiceWorker({ update: true, network });
      const old = await sw.cacheStorage.open("forest-finds-app-0");
      if (had) await old.put(`.${file}?v=0`, new Response("the old engine", { headers: { ETag: '"v1"' } }));
      await sw.dispatchLifecycle("install");
      await sw.settle();
      const asked = sw.requested.filter((request) => request.url.includes(file)).length;
      const url = `${file}${sw.constant("RELEASE_QUERY")}`;
      const saved = async () => {
        const hit = await (await sw.cacheStorage.open(sw.constant("APP_CACHE_NAME"))).match(`.${url}`);
        return hit ? body(hit) : null;
      };
      return { sw, asked, saved };
    };
    const same = await updated(offered(false));
    assert.equal(await same.saved(), "the old engine", "unchanged: the copy this device has, under the new release's address");
    const changed = await updated(offered(true));
    assert.equal(await changed.saved(), "the new engine");
    const never = await updated(offered(true), false);
    assert.equal(never.asked, 0, "never opened: not downloaded");
    const portal = await updated((url) => new Response(url.includes(file) ? "<p>Sign in</p>" : "ok", { headers: { "content-type": url.includes(file) ? "text/html" : "" } }));
    assert.equal(await portal.saved(), null, "a sign-in page is not kept as the engine");
  });

  test("the 3D Places map missed while installing with no signal is fetched when the release takes over", async () => {
    let signal = false;
    const sw = loadServiceWorker({
      update: true,
      network: (url) => { if (url.includes("places-map-3d") && !signal) throw new TypeError("offline"); return new Response("the new engine"); },
    });
    const old = await sw.cacheStorage.open("forest-finds-app-0");
    await old.put("./js/places-map-3d.js?v=0", new Response("the old engine"));
    await sw.dispatchLifecycle("install");
    await sw.settle();
    signal = true;
    await sw.dispatchLifecycle("activate");
    await sw.settle();
    const cache = await sw.cacheStorage.open(sw.constant("APP_CACHE_NAME"));
    assert.equal(await body(await cache.match(`./js/places-map-3d.js${sw.constant("RELEASE_QUERY")}`)), "the new engine");
    assert.ok(!(await sw.cacheStorage.keys()).includes("forest-finds-app-0"), "the old release's cache still goes");
  });

  test("a slow 3D Places map holds up neither the install for ever nor the new release's start, and is downloaded once", async () => {
    const file = "places-map-3d";
    let arrive;
    const sw = loadServiceWorker({
      update: true,
      fastTimers: true,
      network: (url) => (url.includes(file) ? new Promise((resolve) => { arrive = () => resolve(new Response("the new engine")); }) : new Response("ok")),
    });
    const old = await sw.cacheStorage.open("forest-finds-app-0");
    await old.put(`./js/${file}.js?v=0`, new Response("the old engine"));
    await sw.dispatchLifecycle("install");
    await sw.dispatchLifecycle("activate");
    assert.ok(!(await sw.cacheStorage.keys()).includes("forest-finds-app-0"));
    arrive();
    await sw.settle();
    const cache = await sw.cacheStorage.open(sw.constant("APP_CACHE_NAME"));
    assert.equal(await body(await cache.match(`./js/${file}.js${sw.constant("RELEASE_QUERY")}`)), "the new engine");
    assert.equal(sw.requested.filter(({ url }) => url.includes(file)).length, 1);
  });

  test("the install waits for the 3D Places map, so the worker is not stopped before it is saved", async () => {
    let done = false;
    const sw = loadServiceWorker({
      update: true,
      network: async (url) => {
        if (url.includes("places-map-3d")) { await new Promise((resolve) => setTimeout(resolve, 30)); done = true; }
        return new Response("ok");
      },
    });
    await (await sw.cacheStorage.open("forest-finds-app-0")).put("./js/places-map-3d.js?v=0", new Response("the old engine"));
    await sw.dispatchLifecycle("install");
    assert.equal(done, true);
  });

  test("a sign-in page that answers for the 3D Places map's script is not kept as the script", async () => {
    let signedIn = false;
    const sw = loadServiceWorker({
      network: (url) => (url.includes("places-map-3d") && !signedIn
        ? new Response("<p>Sign in</p>", { headers: { "content-type": "text/html; charset=utf-8" } })
        : new Response("the engine", { headers: { "content-type": "text/javascript" } })),
    });
    const script = `/js/places-map-3d.js${sw.constant("RELEASE_QUERY")}`;
    await sw.request(script);
    await sw.settle();
    signedIn = true;
    assert.equal(await body((await sw.request(script)).response), "the engine");
  });

  test("a page of an older release is not given the new 3D Places map, nor is it kept under the old address", async () => {
    const sw = loadServiceWorker({ network: () => new Response("the new engine") });
    const { response } = await sw.request("/js/places-map-3d.js?v=v1");
    await sw.settle();
    assert.equal((await response).type, "error");
    assert.ok(!(await (await sw.cacheStorage.open(sw.constant("APP_CACHE_NAME"))).match("./js/places-map-3d.js?v=v1")));
  });

  test("with data saving on a release does not download the 3D Places map again, or ask about its pictures", async () => {
    const sw = loadServiceWorker({ update: true, saveData: true, network: () => new Response("new") });
    await (await sw.cacheStorage.open("forest-finds-app-0")).put("./js/places-map-3d.js?v=0", new Response("the old engine"));
    await (await sw.cacheStorage.open(sw.constant("DATA_CACHE_NAME"))).put("./data/places-map/trees.webp", new Response("old trees"));
    await sw.dispatchLifecycle("install");
    await sw.settle();
    assert.equal(sw.requested.filter(({ url }) => /places-map(-3d\.js|\/trees)/.test(url)).length, 0);
  });

  const withKeptTowns = async (options) => {
    const sw = loadServiceWorker({ update: true, ...options });
    const cache = await sw.cacheStorage.open(sw.constant("DATA_CACHE_NAME"));
    for (let i = 0; i < 12; i += 1) await cache.put(`./data/places-map/towns/t${i}.bin`, new Response("old town"));
    await sw.dispatchLifecycle("install");
    await sw.settle();
    return sw;
  };
  const askedTowns = (sw) => sw.requested.filter(({ url }) => /places-map\/towns\/t\d/.test(url)).length;

  test("an edit to the 3D map's building places shows on the next load, and the saved file serves with no signal", async () => {
    const FILE = "/data/places-map/buildings.json";
    let online = true;
    const sw = loadServiceWorker({ network: () => { if (!online) throw new TypeError("offline"); return new Response("edited", { headers: { "content-type": "application/json" } }); } });
    await (await sw.cacheStorage.open(sw.constant("DATA_CACHE_NAME"))).put(`.${FILE}`, new Response("as it was"));
    const asked = async () => { const { response } = await sw.request(FILE); await sw.settle(); return body(response); };
    assert.equal(await asked(), "edited");
    online = false;
    assert.equal(await asked(), "edited");
  });

  test("a release asks about the kept 3D Places map files a few at a time", async () => {
    let now = 0;
    let most = 0;
    const sw = await withKeptTowns({
      network: async (url) => {
        if (!url.includes("places-map/towns/t")) return new Response("ok");
        most = Math.max(most, now += 1);
        await new Promise((done) => setTimeout(done, 5));
        now -= 1;
        return new Response("new town");
      },
    });
    assert.equal(askedTowns(sw), 12);
    assert.ok(most <= 4, `${most} asked at once`);
  });

  test("on a connection slower than 4G a release does not ask about the kept 3D Places map files", async () => {
    for (const effectiveType of ["slow-2g", "2g", "3g"]) assert.equal(askedTowns(await withKeptTowns({ effectiveType })), 0, effectiveType);
    assert.equal(askedTowns(await withKeptTowns({ effectiveType: "4g" })), 12);
  });

  test("as a release takes over, only the changed 3D Places map files are copied, a few side by side", async () => {
    const sw = loadServiceWorker({
      update: true,
      network: (url) => {
        const town = /places-map\/towns\/t(\d+)/.exec(url);
        if (!town) return new Response("ok");
        return Number(town[1]) < 8 ? new Response("new town") : new Response(null, { status: 304 });
      },
    });
    const name = sw.constant("DATA_CACHE_NAME");
    const cache = await sw.cacheStorage.open(name);
    for (let i = 0; i < 40; i += 1) await cache.put(`./data/places-map/towns/t${i}.bin`, new Response("old town"));
    await sw.dispatchLifecycle("install");
    await sw.settle();
    const open = sw.cacheStorage.open;
    let writes = 0;
    let now = 0;
    let most = 0;
    sw.cacheStorage.open = async (opened) => {
      const real = await open(opened);
      if (opened !== name) return real;
      return { ...real, put: async (key, response) => {
        writes += 1;
        most = Math.max(most, now += 1);
        await new Promise((done) => setTimeout(done, 5));
        await real.put(key, response);
        now -= 1;
      } };
    };
    await sw.dispatchLifecycle("activate");
    assert.equal(writes, 8, "an unchanged file is not written again");
    assert.ok(most > 1 && most <= 4, `${most} written at once`);
    assert.equal(await body(await cache.match("./data/places-map/towns/t0.bin")), "new town");
    assert.equal(await body(await cache.match("./data/places-map/towns/t39.bin")), "old town");
  });

  test("a slow connection does not hold the 3D map's buildings back when they are saved, and the next load has the edit", async () => {
    const FILE = "/data/places-map/buildings.json";
    let delay = 900;
    const sw = loadServiceWorker({
      network: async () => {
        await new Promise((done) => setTimeout(done, delay));
        return new Response("edited", { headers: { "content-type": "application/json" } });
      },
    });
    const cache = await sw.cacheStorage.open(sw.constant("DATA_CACHE_NAME"));
    await cache.put(`.${FILE}`, new Response("as it was"));
    assert.equal(await body((await sw.request(FILE)).response), "as it was");
    await until(async () => {
      await new Promise((done) => setTimeout(done, 5));
      return (await body(await cache.match(`.${FILE}`))) === "edited";
    });
    delay = 0;
    assert.equal(await body((await sw.request(FILE)).response), "edited");
  });

  // An update from a release whose picture of the trees is kept, up to the moment the new one takes over.
  const TREES = "/data/places-map/trees.webp";
  const updatedTrees = async (answer, options = {}) => {
    const state = { answer };
    const sw = loadServiceWorker({ update: true, ...options, network: (url, init) => (url.includes(TREES) ? state.answer(init) : new Response("ok")) });
    const cache = await sw.cacheStorage.open(sw.constant("DATA_CACHE_NAME"));
    await cache.put(`.${TREES}`, new Response("old trees", { headers: { ETag: '"v1"', "content-type": "image/webp" } }));
    await sw.dispatchLifecycle("install");
    await sw.settle();
    const waiting = await body(await cache.match(`.${TREES}`));
    await sw.dispatchLifecycle("activate");
    const used = async () => { const { response } = await sw.request(TREES); await sw.settle(); return body(response); };
    return { sw, state, waiting, used };
  };
  const newTrees = () => new Response("new trees", { headers: { "content-type": "image/webp", ETag: '"v2"' } });
  const noSignal = () => { throw new TypeError("offline"); };

  test("the old release goes on with its own 3D Places map files while the new one waits, which has the new ones once it takes over", async () => {
    const { sw, state, waiting, used } = await updatedTrees(newTrees);
    assert.equal(waiting, "old trees", "what the old page reads is as it was");
    state.answer = noSignal;
    assert.equal(await used(), "new trees");
    assert.ok(!(await sw.cacheStorage.keys()).some((name) => name.includes("places-next")));
  });

  test("a 3D Places map file that the release could not ask about is used with no signal, and asked about when there is one", async () => {
    for (const options of [{}, { effectiveType: "3g" }]) {
      const { sw, state, used } = await updatedTrees(noSignal, options);
      assert.equal(await used(), "old trees", "no signal: the map still works after the update");
      sw.requested.length = 0;
      state.answer = newTrees;
      if (options.effectiveType) {
        assert.equal(await used(), "old trees", "a slow connection is not asked");
        assert.equal(sw.requested.length, 0);
      } else {
        assert.equal(await used(), "new trees");
        assert.equal(sw.requested[0].init.headers.get("If-None-Match"), '"v1"');
      }
    }
  });

  test("an unchanged 3D Places map file is asked about once after a release that could not", async () => {
    const { sw, state, used } = await updatedTrees(noSignal);
    state.answer = () => new Response(null, { status: 304 });
    sw.requested.length = 0;
    assert.equal(await used(), "old trees");
    assert.equal(await used(), "old trees");
    assert.equal(sw.requested.length, 1);
  });

  test("an unchanged 3D Places map file is not asked about again after the release", async () => {
    const { sw, used } = await updatedTrees(() => new Response(null, { status: 304 }));
    sw.requested.length = 0;
    assert.equal(await used(), "old trees");
    assert.equal(sw.requested.length, 0);
  });

  // An update to the release that keeps the 3D shapes' faces in a file for each town, from one that kept only their sheets.
  const FACES = "/data/places-map/shapes/epping.json";
  const OTHER_FACES = "/data/places-map/shapes/leyton.json";
  const facesUpdate = async ({ sheet = true, savedAll = false, oldData = false, faces = () => new Response("{}", { headers: { "content-type": "application/json" } }), ...options } = {}) => {
    const list = { faces: { [FACES.slice(1)]: ["data/places-map/shaped/pub-a.webp"], [OTHER_FACES.slice(1)]: ["data/places-map/shaped/pub-b.webp"] } };
    const sw = loadServiceWorker({ update: true, ...options, network: (url, init) => {
      if (url.includes("/shapes/")) return faces(url, init);
      return url.endsWith("places-map/offline.json") ? new Response(JSON.stringify(list)) : new Response("ok");
    } });
    const data = await sw.cacheStorage.open(oldData ? "forest-finds-data-0" : sw.constant("DATA_CACHE_NAME"));
    if (sheet) await data.put("./data/places-map/shaped/pub-a.webp", new Response("sheet", { headers: { "content-type": "image/webp" } }));
    if (savedAll) await (await sw.cacheStorage.open("forest-finds-app-0")).put("./__places-saved", new Response("1"));
    await sw.dispatchLifecycle("install");
    await sw.settle();
    await sw.dispatchLifecycle("activate");
    const asked = sw.requested.map(({ url }) => new URL(url).pathname).filter((path) => path.includes("/shapes/")).sort();
    sw.setNetwork(() => { throw new TypeError("offline"); });
    const offline = async (path) => { try { const { response } = await sw.request(path); return response.ok ? await body(response) : null; } catch { return null; } };
    return { sw, asked, offline };
  };

  for (const oldData of [false, true]) {
    test(`a town whose buildings' sheets were kept has their faces too once the release takes over, with no signal${oldData ? ", also where the data is new" : ""}`, async () => {
      const { asked, offline } = await facesUpdate({ oldData });
      assert.deepEqual(asked, [FACES], "only the towns whose sheets are here");
      assert.equal(await offline(FACES), "{}");
    });
  }

  test("someone who saved all of the 3D map has every town's faces once the release takes over", async () => {
    const { offline } = await facesUpdate({ savedAll: true });
    assert.deepEqual([await offline(FACES), await offline(OTHER_FACES)], ["{}", "{}"]);
  });

  test("no 3D shapes' faces are asked for where no sheet is kept, with data saving on or on a slow connection", async () => {
    for (const options of [{ sheet: false }, { saveData: true }, { effectiveType: "3g" }]) assert.deepEqual((await facesUpdate(options)).asked, [], JSON.stringify(options));
  });

  test("a face file that does not come, or comes as a sign-in page, does not stop the release, and is not kept", async () => {
    const fails = [() => { throw new TypeError("offline"); }, () => new Response("<html>", { headers: { "content-type": "text/html" } }), () => new Response("no", { status: 404 })];
    for (const faces of fails) assert.equal(await (await facesUpdate({ faces })).offline(FACES), null);
  });

  // Headers in time, then a body that stops half way until the request is given up, as a real fetch does.
  const stalled = (init) => new Response(new ReadableStream({ start(controller) {
    controller.enqueue(new TextEncoder().encode("par"));
    const give = () => controller.error(new Error("aborted"));
    if (init.signal) init.signal.addEventListener("abort", give);
    setTimeout(give, 100);
  } }), { headers: { "content-type": "image/webp", ETag: '"v2"' } });

  test("an old 3D Places map file is used when the new one stops half way, and the new one is kept when it comes", async () => {
    const { state, used } = await updatedTrees(noSignal, { fastTimers: true });
    state.answer = stalled;
    assert.equal(await used(), "old trees");
    state.answer = newTrees;
    assert.equal(await used(), "new trees");
    state.answer = noSignal;
    assert.equal(await used(), "new trees");
  });

  test("the 3D map's saved buildings are used when the answer breaks off half way", async () => {
    const FILE = "/data/places-map/buildings.json";
    const sw = loadServiceWorker({ network: () => new Response(new ReadableStream({ start(controller) { controller.error(new Error("connection lost")); } })) });
    const cache = await sw.cacheStorage.open(sw.constant("DATA_CACHE_NAME"));
    await cache.put(`.${FILE}`, new Response("as it was"));
    assert.equal(await body((await sw.request(FILE)).response), "as it was");
  });

  for (const full of ["the new file", "anything"]) {
    test(`the new release takes over with no room for ${full}, and no old 3D Places map file is taken for a new one`, async () => {
      const failPuts = [];
      const sw = loadServiceWorker({ update: true, failPuts, network: (url) => (url.includes("places-map") ? new Response(url.includes("t0.bin") ? "new town 0" : "new town") : new Response("ok")) });
      const name = sw.constant("DATA_CACHE_NAME");
      const cache = await sw.cacheStorage.open(name);
      for (let i = 0; i < 6; i += 1) await cache.put(`./data/places-map/towns/t${i}.bin`, new Response("old town"));
      await sw.cacheStorage.open("forest-finds-app-0");
      await sw.dispatchLifecycle("install");
      await sw.settle();
      if (full === "anything") failPuts.push(name);
      else {
        const open = sw.cacheStorage.open;
        sw.cacheStorage.open = async (opened) => {
          const real = await open(opened);
          if (opened !== name) return real;
          return { ...real, put: async (key, response) => {
            if ((await response.clone().text()).startsWith("new")) throw new Error("QuotaExceededError");
            await real.put(key, response);
          } };
        };
      }
      await sw.dispatchLifecycle("activate");
      for (let i = 0; i < 6; i += 1) {
        const kept = await cache.match(`./data/places-map/towns/t${i}.bin`);
        // With room to mark it, the old one stays for no signal; with none, it goes.
        if (full === "anything") assert.equal(kept, undefined);
        else assert.equal(kept.headers.get("X-Forest-Finds-Old"), "1");
      }
      assert.deepEqual((await sw.cacheStorage.keys()).filter((key) => key.includes("places-next") || key === "forest-finds-app-0"), []);
    });
  }

  test("the app and data caches are named from their independent version markers", () => {
    const sw = loadServiceWorker();
    const read = (file, name) => vm.runInNewContext(`${fs.readFileSync(path.join(root, file), "utf8")}\n${name}`, {});
    assert.equal(sw.constant("APP_CACHE_NAME"), `forest-finds-app-${read("js/app-cache-version.js", "APP_CACHE_VERSION")}`);
    assert.equal(sw.constant("DATA_CACHE_NAME"), `forest-finds-data-${read("js/data-cache-version.js", "DATA_CACHE_VERSION")}`);
  });

  test("a new worker waits instead of taking over, until the page asks it to activate", async () => {
    const sw = loadServiceWorker();
    await sw.dispatchLifecycle("install");
    assert.equal(sw.skipWaiting(), 0, "install alone must not replace the running app");
    await sw.message({ type: "SKIP_WAITING" });
    assert.equal(sw.skipWaiting(), 1, "an explicit request activates it");
  });

  test("a worker tells the page which app release it carries, and still activates on request", async () => {
    const sw = loadServiceWorker();
    const version = vm.runInNewContext(`${fs.readFileSync(path.join(root, "js/app-cache-version.js"), "utf8")}\nAPP_CACHE_VERSION`, {});
    const replies = await sw.message({ type: "VERSION", requestId: "r1" });
    assert.deepEqual(JSON.parse(JSON.stringify(replies)), [{ type: "VERSION", requestId: "r1", version }]);
    assert.equal(sw.skipWaiting(), 0, "asking the version does not activate the worker");
    await sw.message({ type: "SKIP_WAITING" });
    assert.equal(sw.skipWaiting(), 1);
  });

  test("activating removes caches from older versions but keeps the current ones", async () => {
    const sw = loadServiceWorker();
    for (const name of ["forest-finds-app-0", "forest-finds-data-0", sw.constant("APP_CACHE_NAME"), sw.constant("DATA_CACHE_NAME"), sw.constant("COMMUNITY_CACHE_NAME")]) {
      await sw.cacheStorage.open(name);
    }
    await sw.dispatchLifecycle("activate");
    const remaining = await sw.cacheStorage.keys();
    assert.deepEqual(remaining.sort(), [sw.constant("APP_CACHE_NAME"), sw.constant("COMMUNITY_CACHE_NAME"), sw.constant("DATA_CACHE_NAME")].sort());
  });
});

test.describe("serving requests", () => {
  const offline = () => { throw new TypeError("offline"); };

  test("API calls always go to the network and are never cached", async () => {
    const sw = loadServiceWorker();
    const { response } = await sw.request("/api/cows");
    assert.equal(await body(response), `body of ${ORIGIN}/api/cows`);
    await sw.settle();
    for (const store of sw.cacheStorage.stores.values()) assert.equal(store.size, 0);
  });

  test("an offline API call fails for the caller to handle, rather than serving stale data", async () => {
    const sw = loadServiceWorker({ network: offline });
    await assert.rejects(sw.request("/api/cows"), /offline/);
  });

  test("a returning visitor gets the cached app instantly, and a newer deploy's page never replaces this release's", async () => {
    const sw = loadServiceWorker({ network: () => new Response("next release's shell") });
    const appCache = await sw.cacheStorage.open(sw.constant("APP_CACHE_NAME"));
    await appCache.put("./app.html", new Response("cached shell"));

    for (let visit = 0; visit < 2; visit += 1) {
      const { response } = await sw.request("/nearby", { mode: "navigate" });
      assert.equal(await body(response), "cached shell", "the page always matches the scripts this release cached");
      await sw.settle();
    }
    assert.equal(await body(await appCache.match("./app.html")), "cached shell");
  });

  test("every script and stylesheet app.html loads opens offline from the shell its release installed", async () => {
    let online = true;
    const sw = loadServiceWorker({
      network: (url) => {
        if (!online) throw new TypeError("offline");
        return new Response(`installed ${url}`);
      },
    });
    await sw.dispatchLifecycle("install");
    await sw.dispatchLifecycle("activate");
    online = false;

    // The build stamps the release into every URL (scripts/release-version.js); the page asks for them that way.
    const { readReleaseVersion, stampAssetUrls } = require("../scripts/release-version.js");
    const html = stampAssetUrls(fs.readFileSync(path.join(root, "app.html"), "utf8"), readReleaseVersion(root));
    const refs = [...html.matchAll(/(?:src|href)="\/?((?:js|css)\/[^"]+|cookie-consent\.js[^"]*)"/g)].map((m) => m[1]);
    assert.ok(refs.some((ref) => ref.startsWith("cookie-consent.js")));
    assert.ok(refs.every((ref) => ref.includes("?v=")));
    assert.ok(refs.some((ref) => ref.startsWith("js/")) && refs.some((ref) => ref.startsWith("css/")));
    for (const ref of refs) {
      const { handled, response } = await sw.request(`/${ref}`);
      assert.ok(handled, `${ref} should be answered by the worker`);
      assert.equal(await body(response), `installed ${ORIGIN}/${ref}`, `${ref} should come from the installed shell`);
    }
  });

  test("an app worker never serves a newer, still-waiting release's files", async () => {
    const sw = loadServiceWorker({ network: () => new Response("network js") });
    const waiting = await sw.cacheStorage.open("forest-finds-app-v999999");
    await waiting.put("./js/added-next-release.js", new Response("waiting release js"));
    const { response } = await sw.request("/js/added-next-release.js");
    assert.equal(await body(response), "network js");
  });

  test("an older release's cache cannot answer for a newer page's script", async () => {
    let installed = true;
    const sw = loadServiceWorker({ network: (url) => new Response(`${installed ? "installed" : "network"} ${url}`) });
    const version = vm.runInNewContext(`${fs.readFileSync(path.join(root, "js/app-cache-version.js"), "utf8")}\nAPP_CACHE_VERSION`, {}).replace(/^dev-/, "");
    // This release's cache holds its own app.js, keyed the way its pages ask for it.
    await sw.dispatchLifecycle("install");
    installed = false;
    const own = await sw.request(`/js/app.js?v=${version}`);
    assert.equal(await body(own.response), `installed ${ORIGIN}/js/app.js?v=${version}`, "this release's page gets this release's cached script");
    // A page from a newer release asks for its own URL: nothing cached answers, so the network does.
    const newer = await sw.request("/js/app.js?v=v999999");
    assert.equal(await body(newer.response), `network ${ORIGIN}/js/app.js?v=v999999`);
    // A page that names no release (an old release's page) is not handed this release's script either.
    const plain = await sw.request("/js/app.js");
    assert.equal(await body(plain.response), `network ${ORIGIN}/js/app.js`);
  });

  test("the shell is installed under the release's own script and stylesheet URLs", async () => {
    const sw = loadServiceWorker();
    await sw.dispatchLifecycle("install");
    const version = vm.runInNewContext(`${fs.readFileSync(path.join(root, "js/app-cache-version.js"), "utf8")}\nAPP_CACHE_VERSION`, {}).replace(/^dev-/, "");
    const held = [...(await sw.cacheStorage.open(sw.constant("APP_CACHE_NAME"))).entries.keys()];
    assert.ok(held.includes(`${ORIGIN}/js/app.js?v=${version}`));
    assert.ok(held.includes(`${ORIGIN}/css/base.css?v=${version}`));
    assert.ok(!held.includes(`${ORIGIN}/js/app.js`), "no script is cached under a URL that names no release");
    assert.ok(held.includes(`${ORIGIN}/app.html`));
  });

  test("a navigation applies a waiting update and opens the new page from the network", async () => {
    const sw = loadServiceWorker({ waiting: true, network: () => new Response('<script src="js/app-cache-version.js?v=v999999"></script> new page', { headers: { "content-type": "text/html" } }) });
    const appCache = await sw.cacheStorage.open(sw.constant("APP_CACHE_NAME"));
    await appCache.put("./app.html", new Response("old cached shell"));
    await (await sw.cacheStorage.open("forest-finds-app-v999999")).put("./js/app-cache-version.js?v=v999999", new Response("new version"));
    const { response } = await sw.request("/nearby", { mode: "navigate" });
    assert.match(await body(response), /new page/);
    await sw.settle();
    assert.deepEqual(JSON.parse(JSON.stringify(sw.waitingMessages)), [{ type: "SKIP_WAITING" }], "the waiting release is told to take over");
  });

  // The release a deploy has just published: its page, and the scripts it names.
  const NEW_PAGE = '<link rel="stylesheet" href="css/base.css?v=v999999"><script src="js/app-cache-version.js?v=v999999"></script><script src="js/app.js?v=v999999"></script> new page';
  const newPage = () => new Response(NEW_PAGE, { headers: { "content-type": "text/html" } });
  const NEW_ASSETS = ["css/base.css?v=v999999", "js/app-cache-version.js?v=v999999", "js/app.js?v=v999999"];

  async function updateOnWeakSignal({ saved, waiting = true }) {
    // The page arrives, nothing else does.
    const sw = loadServiceWorker({ waiting, network: (url) => { if (url.endsWith("/nearby") || url.includes("/places/")) return newPage(); throw new TypeError("no signal"); } });
    await (await sw.cacheStorage.open(sw.constant("APP_CACHE_NAME"))).put("./app.html", new Response("old cached shell"));
    const next = await sw.cacheStorage.open("forest-finds-app-v999999");
    for (const file of saved) await next.put(`./${file}`, new Response(`new ${file}`));
    return sw;
  }

  test("an update on weak signal opens the new release with every script from its saved shell", async () => {
    const sw = await updateOnWeakSignal({ saved: NEW_ASSETS });
    const page = await sw.request("/nearby", { mode: "navigate" });
    assert.match(await body(page.response), /new page/);
    for (const file of NEW_ASSETS) {
      // Asked of the older worker, before the new one has taken control.
      const { response } = await sw.request(`/${file}`);
      assert.equal(await body(response), `new ${file}`);
    }
  });

  for (const route of ["/nearby", "/places/loughton/"]) {
    for (const waiting of [true, false]) {
      test(`a new release that is not wholly saved does not take over: ${route}${waiting ? "" : " before its worker has installed"} opens the release in use`, async (t) => {
        // With no waiting worker the stable app screens are answered from the cached shell without asking the network.
        const sw = await updateOnWeakSignal({ saved: NEW_ASSETS.slice(0, 1), waiting });
        const { response } = await sw.request(route, { mode: "navigate" });
        assert.equal(await body(response), "old cached shell");
        await sw.settle();
        assert.deepEqual(sw.waitingMessages, []);
      });
    }
  }

  test("a page whose download stalls halfway is replaced by the shell in use", async () => {
    const sw = loadServiceWorker({
      waiting: true,
      fastTimers: true,
      network: () => new Response(new ReadableStream({ start(controller) { controller.enqueue(new TextEncoder().encode("<script")); } }), { headers: { "content-type": "text/html" } }),
    });
    await (await sw.cacheStorage.open(sw.constant("APP_CACHE_NAME"))).put("./app.html", new Response("old cached shell"));
    const { response } = await sw.request("/nearby", { mode: "navigate" });
    assert.equal(await body(response), "old cached shell");
  });

  test("a newer release's page is not stored for offline visits until that release is saved", async () => {
    const sw = await updateOnWeakSignal({ saved: [], waiting: false });
    await sw.request("/places/loughton/", { mode: "navigate" });
    await sw.settle();
    const pages = await sw.cacheStorage.open(sw.constant("PAGES_CACHE_NAME"));
    assert.equal((await pages.keys()).length, 0);
  });

  test("an app page that arrives as a redirect is never saved as the app", async () => {
    const redirected = () => Object.defineProperty(new Response("the homepage"), "redirected", { value: true });
    const sw = loadServiceWorker({ update: true, network: (url) => (url.endsWith("/app.html") ? redirected() : new Response(`body of ${url}`)) });
    await assert.rejects(sw.dispatchLifecycle("install"), "the install fails, so the release in use stays");
    const cache = await sw.cacheStorage.open(sw.constant("APP_CACHE_NAME"));
    assert.equal(await cache.match("./app.html"), undefined);
  });

  test("a waiting update is not applied when the network answers only after the cached shell was shown", async () => {
    const sw = loadServiceWorker({
      waiting: true,
      fastTimers: true,
      network: () => new Promise((resolve) => setTimeout(() => resolve(new Response('<script src="js/app-cache-version.js?v=v999999"></script>', { headers: { "content-type": "text/html" } })), 200)),
    });
    const appCache = await sw.cacheStorage.open(sw.constant("APP_CACHE_NAME"));
    await appCache.put("./app.html", new Response("old cached shell"));
    const { response } = await sw.request("/nearby", { mode: "navigate" });
    assert.equal(await body(response), "old cached shell");
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.deepEqual(sw.waitingMessages, [], "the page on screen is the old release, so its worker stays");
  });

  test("a waiting update is not applied for a page that is not the app (a captive portal's 200)", async () => {
    const sw = loadServiceWorker({ waiting: true, network: () => new Response("<html>sign in to wifi</html>", { headers: { "content-type": "text/html" } }) });
    const { response } = await sw.request("/nearby", { mode: "navigate" });
    assert.match(await body(response), /sign in to wifi/);
    await sw.settle();
    assert.deepEqual(sw.waitingMessages, []);
  });

  test("a navigation does not apply a waiting update when the network gives no app page", async () => {
    const sw = loadServiceWorker({ waiting: true, network: () => { throw new TypeError("offline"); } });
    const appCache = await sw.cacheStorage.open(sw.constant("APP_CACHE_NAME"));
    await appCache.put("./app.html", new Response("old cached shell"));
    const { response } = await sw.request("/nearby", { mode: "navigate" });
    assert.equal(await body(response), "old cached shell", "offline, the release in use keeps its complete shell");
    await sw.settle();
    assert.deepEqual(sw.waitingMessages, []);
  });

  test("with no cache yet, the first visit comes from the network", async () => {
    const sw = loadServiceWorker({ network: () => new Response("fresh shell") });
    const { response } = await sw.request("/nearby", { mode: "navigate" });
    assert.equal(await body(response), "fresh shell");
  });

  test("offline, every app screen opens from the cached shell", async () => {
    const sw = loadServiceWorker({ network: offline });
    const appCache = await sw.cacheStorage.open(sw.constant("APP_CACHE_NAME"));
    await appCache.put("./app.html", new Response("cached shell"));
    for (const pathname of ["/nearby", "/nearby/search", "/settings", "/nearby/pubs/", "/find/the-forresters/", "/plaques/ken-campbell/"]) {
      const { response } = await sw.request(pathname, { mode: "navigate" });
      assert.equal(await body(response), "cached shell", `${pathname} should open offline`);
    }
  });

  test("offline, a business or category page falls back to this release's shell, never a waiting release's", async () => {
    const sw = loadServiceWorker({ network: offline });
    // Created first, so a search across every cache would find it before this release's own.
    const waiting = await sw.cacheStorage.open("forest-finds-app-v0");
    await waiting.put("./app.html", new Response("waiting release shell"));
    const appCache = await sw.cacheStorage.open(sw.constant("APP_CACHE_NAME"));
    await appCache.put("./app.html", new Response("cached shell"));
    for (const pathname of ["/find/the-forresters/", "/plaques/ken-campbell/"]) {
      const { response } = await sw.request(pathname, { mode: "navigate" });
      assert.equal(await body(response), "cached shell", pathname);
    }
  });

  test("online, a business or category page shows its own content rather than the generic shell", async () => {
    const sw = loadServiceWorker({ network: () => new Response("the forresters page") });
    const appCache = await sw.cacheStorage.open(sw.constant("APP_CACHE_NAME"));
    await appCache.put("./app.html", new Response("cached shell"));
    const { response } = await sw.request("/find/the-forresters/", { mode: "navigate" });
    assert.equal(await body(response), "the forresters page");
    assert.equal(await body((await sw.request("/plaques/ken-campbell/", { mode: "navigate" })).response), "the forresters page", "a plaque page too");
    assert.equal((await appCache.keys()).filter((key) => key.url.includes("/plaques/")).length, 0, "a plaque page is never written into the shell cache");
  });

  test("every town's landmark and signpost icon is in the worker's offline data downloads", () => {
    const sw = loadServiceWorker();
    const downloads = new Set(sw.constant("ALL_DATA_URLS"));
    const { loadTowns } = require("../scripts/lib/towns.js");
    const { ICON_PATHS } = require("../scripts/report/map-inventory.js").loadAppRules();
    const towns = loadTowns(root);
    assert.ok(towns.length >= 10);
    for (const town of towns) {
      for (const name of [town.icon, town.signpost]) {
        assert.ok(downloads.has(`./${ICON_PATHS[name]}`), `${name} is downloaded for offline use`);
      }
    }
  });

  test("online, a town page and a town category page show their own content rather than the generic shell", async () => {
    const sw = loadServiceWorker({ network: (url) => new Response(`network ${new URL(url).pathname}`) });
    const appCache = await sw.cacheStorage.open(sw.constant("APP_CACHE_NAME"));
    await appCache.put("./app.html", new Response("cached shell"));
    for (const pathname of ["/places/loughton/", "/places/loughton", "/places/buckhurst-hill/pubs/", "/places/loughton/national-rail"]) {
      const { handled, response } = await sw.request(pathname, { mode: "navigate" });
      assert.ok(handled, `${pathname} should be answered by the worker`);
      assert.equal(await body(response), `network ${pathname}`, `${pathname} should come from the network`);
    }
    assert.equal((await appCache.keys()).filter((key) => key.url.includes("/places/")).length, 0, "a town page is never written into the shell cache");
  });

  test("offline, a town page and a town category page fall back to this release's shell", async () => {
    const sw = loadServiceWorker({ network: offline });
    const appCache = await sw.cacheStorage.open(sw.constant("APP_CACHE_NAME"));
    await appCache.put("./app.html", new Response("cached shell"));
    for (const pathname of ["/places/loughton/", "/places/loughton/pubs/"]) {
      const { response } = await sw.request(pathname, { mode: "navigate" });
      assert.equal(await body(response), "cached shell", `${pathname} should open offline`);
    }
  });

  test("online, a walk's own page shows its generated content, never the generic shell, and is never cached as the shell", async () => {
    const sw = loadServiceWorker({ network: (url) => new Response(`network ${new URL(url).pathname}`) });
    const appCache = await sw.cacheStorage.open(sw.constant("APP_CACHE_NAME"));
    await appCache.put("./app.html", new Response("cached shell"));
    for (const pathname of ["/walks/buckhurst-hill-pub-crawl/", "/walks/golden-hill-trail"]) {
      const { handled, response } = await sw.request(pathname, { mode: "navigate" });
      assert.ok(handled, `${pathname} should be answered by the worker`);
      assert.equal(await body(response), `network ${pathname}`);
    }
    assert.equal((await appCache.keys()).filter((key) => key.url.includes("/walks/")).length, 0, "a walk page is never written into the shell cache");
  });

  test("offline, a walk's own page, /walks/<id>, opens this release's app shell", async () => {
    const sw = loadServiceWorker({ network: offline });
    const appCache = await sw.cacheStorage.open(sw.constant("APP_CACHE_NAME"));
    await appCache.put("./app.html", new Response("cached shell"));
    for (const pathname of ["/walks", "/walks/buckhurst-hill-pub-crawl", "/walks/save-the-forest/"]) {
      const { response } = await sw.request(pathname, { mode: "navigate" });
      assert.equal(await body(response), "cached shell", `${pathname} should open offline`);
    }
  });

  test("offline, a trail sign's address /sign/<id> still leads to the walk", async () => {
    const sw = loadServiceWorker({ network: offline });
    for (const pathname of ["/sign/save-the-forest", "/sign/save-the-forest/"]) {
      const { handled, response } = await sw.request(pathname, { mode: "navigate" });
      assert.ok(handled, `${pathname} should be answered by the worker`);
      assert.equal(response.status, 302);
      assert.equal(response.headers.get("location"), `${ORIGIN}/walks/save-the-forest?from=sign`);
    }
    assert.deepEqual(sw.requested, [], "nothing is asked of the network");
  });

  test("when the network never answers, a walk, town or business page still opens this release's shell", async () => {
    // A hanging connection (a captive portal, one bar of signal): neither resolves nor rejects.
    const sw = loadServiceWorker({ network: () => new Promise(() => {}), fastTimers: true });
    const appCache = await sw.cacheStorage.open(sw.constant("APP_CACHE_NAME"));
    await appCache.put("./app.html", new Response("cached shell"));
    for (const pathname of ["/walks", "/walks/buckhurst-hill-pub-crawl", "/places/", "/places/loughton/", "/places/loughton/walks/", "/find/the-forresters/", "/plaques/ken-campbell/"]) {
      const { handled, response } = await Promise.race([
        sw.request(pathname, { mode: "navigate" }),
        new Promise((resolve) => setTimeout(() => resolve({ handled: true, response: new Response("still waiting") }), 1500)),
      ]);
      assert.ok(handled, `${pathname} should be answered by the worker`);
      assert.equal(await body(response), "cached shell", `${pathname} should not wait on a hanging network`);
    }
  });

  test("when the origin answers a walk or town page with a 5xx, the cached shell opens instead", async () => {
    const sw = loadServiceWorker({ network: () => new Response("bad gateway", { status: 502 }) });
    const appCache = await sw.cacheStorage.open(sw.constant("APP_CACHE_NAME"));
    await appCache.put("./app.html", new Response("cached shell"));
    for (const pathname of ["/walks", "/places/loughton/", "/find/the-forresters/"]) {
      const { response } = await sw.request(pathname, { mode: "navigate" });
      assert.equal(await body(response), "cached shell", `${pathname} should show the shell on a 5xx`);
    }
  });

  test("a 5xx on a generated page is shown as it is when no shell is cached", async () => {
    const sw = loadServiceWorker({ network: () => new Response("bad gateway", { status: 502 }) });
    const { response } = await sw.request("/walks", { mode: "navigate" });
    assert.equal(response.status, 502);
  });

  test("a slow network is still waited for when there is no cached shell to show instead", async () => {
    const sw = loadServiceWorker({
      network: () => new Promise((resolve) => setTimeout(() => resolve(new Response("late network page")), 200)),
      fastTimers: true,
    });
    const { response } = await sw.request("/walks/save-the-forest", { mode: "navigate" });
    assert.equal(await body(response), "late network page");
  });

  test("only real town page paths are treated as generated pages", async () => {
    const sw = loadServiceWorker({ network: () => new Response("network") });
    const appCache = await sw.cacheStorage.open(sw.constant("APP_CACHE_NAME"));
    await appCache.put("./app.html", new Response("cached shell"));
    for (const pathname of ["/places/loughton/pubs/extra/", "/places/Loughton/"]) {
      assert.equal((await sw.request(pathname, { mode: "navigate" })).handled, false, `${pathname} must be left to the network`);
    }
  });

  test("the towns page is a generated page like the town pages", async () => {
    const sw = loadServiceWorker({ network: () => new Response("network") });
    const appCache = await sw.cacheStorage.open(sw.constant("APP_CACHE_NAME"));
    await appCache.put("./app.html", new Response("cached shell"));
    for (const pathname of ["/places/", "/places"]) assert.equal((await sw.request(pathname, { mode: "navigate" })).handled, true, `${pathname} is a generated page`);
  });

  test("the marketing homepage and other site pages are left to the network", async () => {
    const sw = loadServiceWorker();
    const appCache = await sw.cacheStorage.open(sw.constant("APP_CACHE_NAME"));
    await appCache.put("./app.html", new Response("cached shell"));
    for (const pathname of ["/reports/", "/terms.html"]) {
      assert.equal((await sw.request(pathname, { mode: "navigate" })).handled, false, `${pathname} must not be answered by the app cache`);
    }
  });

  test("marketing assets are never read from or written to the app caches", async () => {
    const sw = loadServiceWorker();
    await sw.request("/assets/home/home.css");
    await sw.settle();
    const holding = [...sw.cacheStorage.stores].filter(([, entries]) => entries.has(absolute("/assets/home/home.css"))).map(([name]) => name);
    assert.deepEqual(holding, [sw.constant("HOME_CACHE_NAME")]);
  });

  test("the app shell does not contain the marketing homepage", () => {
    const shell = vm.runInContext("APP_SHELL", loadServiceWorkerContext());
    assert.ok(shell.includes("./app.html"));
    assert.ok(!shell.includes("./"), "'./' resolves to the marketing homepage");
  });

  test("app code is served cache-first in production", async () => {
    const sw = loadServiceWorker({ network: () => new Response("network js") });
    const appCache = await sw.cacheStorage.open(sw.constant("APP_CACHE_NAME"));
    await appCache.put("./js/app.js", new Response("cached js"));
    const { response } = await sw.request("/js/app.js");
    assert.equal(await body(response), "cached js");
    assert.equal(sw.requested.length, 0, "no network round trip for a cached file");
  });

  test("a failed response is handed to the page but never stored, so the next visit asks the network again", async () => {
    let calls = 0;
    const sw = loadServiceWorker({
      network: () => {
        calls += 1;
        return calls === 1 ? new Response("server error", { status: 500 }) : new Response("good js", { status: 200 });
      },
    });
    const first = await sw.request("/js/app.js");
    assert.equal(first.response.status, 500, "the page gets the failure it actually received");
    await sw.settle();
    const second = await sw.request("/js/app.js");
    assert.equal(await body(second.response), "good js", "the error was not cached as the file's body");
  });

  test("a missing file (404) is not stored either, so a file that arrives later is served", async () => {
    let calls = 0;
    const sw = loadServiceWorker({
      network: () => {
        calls += 1;
        return calls === 1 ? new Response("not found", { status: 404 }) : new Response("data", { status: 200 });
      },
    });
    await sw.request("/data/trees/index.json");
    await sw.settle();
    assert.equal(await body((await sw.request("/data/trees/index.json")).response), "data");
  });

  test("a captive portal's HTML page answering a data file request is shown but never cached under the data URL", async () => {
    let portal = true;
    const sw = loadServiceWorker({
      network: () => (portal
        ? new Response("<html>Sign in to wifi</html>", { status: 200, headers: { "content-type": "text/html; charset=utf-8" } })
        : new Response('{"ok":true}', { status: 200, headers: { "content-type": "application/json" } })),
    });
    for (const file of ["/data/trees/index.json", "/data/local-paths.geojson", "/data/places-map/towns/loughton.bin"]) {
      portal = true;
      await sw.request(file);
      await sw.settle();
      portal = false;
      assert.equal(await body((await sw.request(file)).response), '{"ok":true}', `${file} is fetched again, not served the portal page`);
    }
  });

  test("local dev prefers the network so edits show up, falling back to the cache offline", async () => {
    const sw = loadServiceWorker({ dev: true, network: () => new Response("edited js") });
    const appCache = await sw.cacheStorage.open(sw.constant("APP_CACHE_NAME"));
    await appCache.put("./js/app.js", new Response("cached js"));
    assert.equal(await body((await sw.request("/js/app.js")).response), "edited js");

    const offlineSw = loadServiceWorker({ dev: true, network: offline });
    const offlineCache = await offlineSw.cacheStorage.open(offlineSw.constant("APP_CACHE_NAME"));
    await offlineCache.put("./js/app.js", new Response("cached js"));
    assert.equal(await body((await offlineSw.request("/js/app.js")).response), "cached js");
  });

  test("the community overlay is served stale-while-revalidate and open pages hear about changes", async () => {
    const overlay = { reports: [1] };
    const sw = loadServiceWorker({ network: () => new Response(JSON.stringify(overlay), { headers: { "Content-Type": "application/json" } }) });
    const cache = await sw.cacheStorage.open(sw.constant("COMMUNITY_CACHE_NAME"));
    await cache.put("/api/community/overlay", new Response(JSON.stringify({ reports: [] })));

    const { response } = await sw.request("/api/community/overlay");
    assert.deepEqual(await response.json(), { reports: [] }, "the cached overlay is served immediately");
    await sw.settle();
    assert.deepEqual(JSON.parse(JSON.stringify(sw.posted)), [{ type: "COMMUNITY_UPDATED", data: overlay }]);

    sw.posted.length = 0;
    await sw.request("/api/community/overlay");
    await sw.settle();
    assert.deepEqual(sw.posted, [], "an unchanged overlay does not notify");
  });
});

test.describe("recently opened generated pages offline", () => {
  const page = (name) => `<!doctype html><html><head><script src="js/app-cache-version.js"></script></head><body>${name}</body></html>`;
  const html = (name, init = {}) => new Response(page(name), { status: 200, headers: { "content-type": "text/html; charset=utf-8" }, ...init });
  // A network that can be switched off after the visitor has opened some pages.
  function switchable() {
    const state = { online: true, answer: (url) => html(new URL(url).pathname) };
    state.network = (url) => { if (!state.online) throw new TypeError("offline"); return state.answer(url); };
    return state;
  }
  async function withShell(sw) {
    const appCache = await sw.cacheStorage.open(sw.constant("APP_CACHE_NAME"));
    await appCache.put("./app.html", new Response("cached shell"));
    return appCache;
  }
  // Lets the in-memory page write start (a macrotask turn runs every pending microtask), then waits
  // for the page cache's queue to run everything queued so far. No fixed delay.
  // When the caller expects the page to be stored, it waits for that exact entry, then drains.
  const flushPageWrites = async (sw, expected) => {
    if (expected) await until(async () => (await storedBody(sw, expected.pathname)) === expected.text);
    else await new Promise((resolve) => setImmediate(resolve));
    await drainPagesQueue(sw);
  };
  // `stores: false` is for pages that must NOT be stored (nothing to wait for). The shell fallback is never stored either.
  const open = async (sw, pathname, { stores = true } = {}) => {
    const { response } = await sw.request(pathname, { mode: "navigate" });
    const text = await body(response);
    await flushPageWrites(sw, stores && text !== "cached shell" ? { pathname, text } : undefined);
    return text;
  };

  test("a find page the visitor opened is served from its stored copy when the network is down, not the generic shell", async () => {
    const net = switchable();
    const sw = loadServiceWorker({ network: net.network });
    const appCache = await withShell(sw);
    assert.match(await open(sw, "/find/the-forresters/"), /\/find\/the-forresters\//);
    net.online = false;
    assert.match(await open(sw, "/find/the-forresters/"), /\/find\/the-forresters\//, "the page's own content");
    assert.equal(await open(sw, "/find/never-opened/"), "cached shell", "a page never opened still gets the shell");
    assert.equal((await appCache.keys()).length, 1, "the shared shell slot holds only app.html");
  });

  test("a stored page is also served when the network hangs past the wait", async () => {
    const net = switchable();
    const sw = loadServiceWorker({ network: (url) => (net.online ? net.network(url) : new Promise(() => {})), fastTimers: true });
    await withShell(sw);
    await open(sw, "/places/loughton/");
    net.online = false;
    assert.match(await open(sw, "/places/loughton/"), /\/places\/loughton\//);
  });

  test("a stored page is served when the origin answers 5xx", async () => {
    const net = switchable();
    const sw = loadServiceWorker({ network: net.network });
    await withShell(sw);
    await open(sw, "/nearby/pubs/");
    net.answer = () => new Response("bad gateway", { status: 502 });
    assert.match(await open(sw, "/nearby/pubs/"), /\/nearby\/pubs\//);
  });

  test("online, the freshest page is served and replaces the stored copy", async () => {
    const net = switchable();
    const sw = loadServiceWorker({ network: net.network });
    await withShell(sw);
    net.answer = () => html("version one");
    await open(sw, "/plaques/ken-campbell/");
    net.answer = () => html("version two");
    assert.match(await open(sw, "/plaques/ken-campbell/"), /version two/);
    net.online = false;
    assert.match(await open(sw, "/plaques/ken-campbell/"), /version two/);
  });

  test("at the cap the page opened longest ago is dropped, and opening a page again keeps it", async () => {
    const net = switchable();
    const sw = loadServiceWorker({ network: net.network });
    await withShell(sw);
    const cap = sw.constant("PAGES_CACHE_MAX_ENTRIES");
    assert.ok(cap >= 20 && cap <= 40, "about 30 pages");
    for (let i = 0; i < cap; i += 1) await open(sw, `/find/place-${i}/`);
    net.online = false;
    await open(sw, "/find/place-0/"); // opened again, now the most recent
    net.online = true;
    await open(sw, "/find/one-too-many/");
    net.online = false;
    assert.match(await open(sw, "/find/place-0/"), /place-0/, "the re-opened page survives");
    assert.equal(await open(sw, "/find/place-1/"), "cached shell", "the least recently opened page was dropped");
    assert.match(await open(sw, "/find/one-too-many/"), /one-too-many/);
    const store = await sw.cacheStorage.open(sw.constant("PAGES_CACHE_NAME"));
    assert.equal((await store.keys()).length, cap);
  });

  const drainPagesQueue = (sw) => sw.constant("inPagesQueue")(async () => {});
  const storedBody = async (sw, pathname) => {
    const store = await sw.cacheStorage.open(sw.constant("PAGES_CACHE_NAME"));
    const hit = await store.match(`${ORIGIN}${pathname.replace(/\/+$/, "")}`);
    return hit ? hit.text() : undefined;
  };

  test("a page that answers after the 3 second wait is still stored for the next offline visit", async () => {
    let release;
    const late = new Promise((resolve) => { release = resolve; });
    const sw = loadServiceWorker({ network: () => late, fastTimers: true });
    await withShell(sw);
    const { response } = await sw.request("/find/slow-page/", { mode: "navigate" });
    assert.equal(await body(response), "cached shell", "the shell is shown while the network is slow");
    release(html("slow page arrived"));
    await until(async () => (await storedBody(sw, "/find/slow-page/")) !== undefined);
    assert.match(await storedBody(sw, "/find/slow-page/"), /slow page arrived/);
  });

  test("a late store is not overwritten by an older copy being refreshed, and the cap holds", async () => {
    const net = switchable();
    const sw = loadServiceWorker({ network: (url) => (net.hang ? new Promise(() => {}) : net.network(url)), fastTimers: true });
    await withShell(sw);
    const cap = sw.constant("PAGES_CACHE_MAX_ENTRIES");
    net.answer = () => html("version one");
    for (let i = 0; i < cap; i += 1) await open(sw, `/find/page-${i}/`);
    // Hold the page cache's queue so a fresh copy is waiting to be written.
    let openGate;
    const gate = new Promise((resolve) => { openGate = resolve; });
    const held = sw.constant("inPagesQueue")(() => gate);
    net.answer = () => html("version two");
    await body((await sw.request("/find/page-5/", { mode: "navigate" })).response);
    // Offline now, the stored (older) copy is shown and its recency refresh is queued after the store.
    net.hang = true;
    assert.match(await body((await sw.request("/find/page-5/", { mode: "navigate" })).response), /version one/);
    net.hang = false;
    net.answer = () => html("brand new");
    await body((await sw.request("/find/brand-new/", { mode: "navigate" })).response);
    openGate();
    await held;
    await until(async () => /version two/.test((await storedBody(sw, "/find/page-5/")) || ""));
    await drainPagesQueue(sw);
    assert.match(await storedBody(sw, "/find/page-5/"), /version two/, "the fresher copy wins");
    const store = await sw.cacheStorage.open(sw.constant("PAGES_CACHE_NAME"));
    assert.ok((await store.keys()).length <= cap, "never over the cap");
  });

  test("a page fetched while a newer release is waiting is not stored under this release", async () => {
    const net = switchable();
    const sw = loadServiceWorker({ network: net.network, waiting: true });
    await withShell(sw);
    await open(sw, "/find/during-update/", { stores: false });
    assert.equal(await storedBody(sw, "/find/during-update/"), undefined);
  });

  test("a page fetched while a newer release is installing is not stored under this release", async () => {
    const net = switchable();
    const sw = loadServiceWorker({ network: net.network, installing: true });
    await withShell(sw);
    await open(sw, "/find/during-install/", { stores: false });
    await drainPagesQueue(sw);
    assert.equal(await storedBody(sw, "/find/during-install/"), undefined);
  });

  test("a newer release that starts installing while a page waits to be written stops that write", async () => {
    const net = switchable();
    const sw = loadServiceWorker({ network: net.network });
    await withShell(sw);
    let openGate;
    const gate = new Promise((resolve) => { openGate = resolve; });
    const held = sw.constant("inPagesQueue")(() => gate);
    // The first look at `installing` is the write's outer check (nothing installing yet, so it queues
    // behind the gate); every later look is the check made when its turn comes, and sees one installing.
    let looks = 0;
    Object.defineProperty(sw.registration, "installing", { configurable: true, get: () => { looks += 1; return looks > 1 ? {} : undefined; } });
    const { response } = await sw.request("/find/raced-install/", { mode: "navigate" });
    await body(response);
    await until(() => looks === 1);
    openGate();
    await held;
    await drainPagesQueue(sw);
    assert.ok(looks >= 2, "the write's own turn re-checked for a newer release");
    assert.equal(await storedBody(sw, "/find/raced-install/"), undefined);
  });

  test("only real 200 HTML pages from this app are stored", async () => {
    const net = switchable();
    const sw = loadServiceWorker({ network: net.network });
    await withShell(sw);
    const cases = {
      "/find/not-found/": () => html("missing", { status: 404 }),
      "/find/broken/": () => new Response("bad gateway", { status: 502 }),
      "/find/json/": () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } }),
      "/find/portal/": () => new Response("<html><body>Sign in to the wifi</body></html>", { status: 200, headers: { "content-type": "text/html" } }),
    };
    for (const [pathname, answer] of Object.entries(cases)) {
      net.answer = answer;
      await open(sw, pathname, { stores: false });
    }
    net.online = false;
    for (const pathname of Object.keys(cases)) assert.equal(await open(sw, pathname), "cached shell", `${pathname} was not stored`);
    const store = await sw.cacheStorage.open(sw.constant("PAGES_CACHE_NAME"));
    assert.equal((await store.keys()).length, 0);
  });

  test("a redirect answer is never stored", async () => {
    const net = switchable();
    const sw = loadServiceWorker({ network: net.network });
    await withShell(sw);
    const redirected = html("signin");
    Object.defineProperty(redirected, "redirected", { value: true });
    net.answer = () => redirected;
    await open(sw, "/find/redirected/", { stores: false });
    const store = await sw.cacheStorage.open(sw.constant("PAGES_CACHE_NAME"));
    assert.equal((await store.keys()).length, 0);
  });

  test("API calls and app screens never land in the page cache", async () => {
    const net = switchable();
    const sw = loadServiceWorker({ network: net.network });
    await withShell(sw);
    await sw.request("/api/community/overlay");
    await open(sw, "/settings", { stores: false });
    const store = await sw.cacheStorage.open(sw.constant("PAGES_CACHE_NAME"));
    assert.equal((await store.keys()).length, 0);
  });

  test("activating removes the page cache of an older release and keeps this one's", async () => {
    const sw = loadServiceWorker();
    for (const name of ["forest-finds-pages-0", sw.constant("PAGES_CACHE_NAME")]) await sw.cacheStorage.open(name);
    await sw.dispatchLifecycle("activate");
    const remaining = await sw.cacheStorage.keys();
    assert.ok(remaining.includes(sw.constant("PAGES_CACHE_NAME")));
    assert.ok(!remaining.includes("forest-finds-pages-0"));
  });
});

test.describe("community overlay resilience", () => {
  test("with no cached overlay, a failing cache write still hands the page the network response", async () => {
    const overlay = { reports: [1] };
    const sw = loadServiceWorker({
      failPuts: ["community"],
      network: () => new Response(JSON.stringify(overlay), { headers: { "Content-Type": "application/json" } }),
    });

    const { response } = await sw.request("/api/community/overlay");
    assert.deepEqual(await response.json(), overlay);
  });
});

test.describe("community overlay notify and change-check failures", () => {
  const json = (value) => new Response(JSON.stringify(value), { headers: { "Content-Type": "application/json" } });

  test("a throwing notify step still hands the page the network response when nothing was cached", async () => {
    const overlay = { reports: [1] };
    const sw = loadServiceWorker({ network: () => json(overlay) });
    sw.setMatchAll(async () => { throw new Error("no clients"); });
    const { response } = await sw.request("/api/community/overlay");
    assert.deepEqual(await response.json(), overlay);
  });

  test("a throwing change check with a cached copy serves the cached overlay without an unhandled rejection", async () => {
    const unclonable = () => {
      const fresh = json({ reports: [2] });
      fresh.clone = () => { throw new Error("cannot clone"); };
      return fresh;
    };
    const sw = loadServiceWorker({ network: unclonable });
    const cache = await sw.cacheStorage.open(sw.constant("COMMUNITY_CACHE_NAME"));
    await cache.put("/api/community/overlay", new Response(JSON.stringify({ reports: [] })));
    const unhandled = [];
    const onUnhandled = (reason) => unhandled.push(reason);
    process.on("unhandledRejection", onUnhandled);
    try {
      const { response } = await sw.request("/api/community/overlay");
      assert.deepEqual(await response.json(), { reports: [] });
      await sw.settle();
      await new Promise((resolve) => setImmediate(resolve));
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
    assert.deepEqual(unhandled, []);
  });

  test("a throwing change check with nothing cached still returns the network body", async () => {
    const overlay = { reports: [3] };
    const network = () => {
      const fresh = json(overlay);
      fresh.clone = () => { throw new Error("cannot clone"); };
      return fresh;
    };
    const sw = loadServiceWorker({ network });
    const { response } = await sw.request("/api/community/overlay");
    assert.deepEqual(await response.json(), overlay);
  });
});

test.describe("background data sync", () => {
  async function seededWorker(network, { fresh = false } = {}) {
    const sw = loadServiceWorker({ network });
    const cache = await sw.cacheStorage.open(sw.constant("DATA_CACHE_NAME"));
    await cache.put("./data/events.json", new Response("old events", { headers: { ETag: '"v1"' } }));
    if (fresh) await cache.put("./__data-sync-state", new Response(JSON.stringify({ lastSyncAt: Date.now() })));
    return { sw, cache };
  }

  const syncedUrls = (sw) => sw.requested.map((r) => r.url);

  test("an unchanged file costs a conditional request and no rewrite", async () => {
    const { sw, cache } = await seededWorker((url) => (url.endsWith("/events.json") ? new Response(null, { status: 304 }) : new Response("x", { status: 404 })));
    const [reply] = await sw.message({ type: "SYNC_DATA", force: true, requestId: "r1" });
    const events = sw.requested.find((r) => r.url.endsWith("/data/events.json"));
    assert.equal(events.init.headers.get("If-None-Match"), '"v1"', "revalidates with the validator it already holds");
    assert.equal(await body(await cache.match("./data/events.json")), "old events");
    assert.equal(sw.posted.length, 0, "nothing changed, so pages are not told");
    assert.equal(reply.requestId, "r1");
  });

  test("missing species guide photos are fetched before any already-cached file is revalidated", async () => {
    const { sw } = await seededWorker(() => new Response("x"));
    await sw.message({ type: "SYNC_DATA", force: true });
    const urls = syncedUrls(sw);
    const photoPositions = urls.map((u, i) => (u.includes("/data/trees/guide/") ? i : -1)).filter((i) => i >= 0);
    assert.equal(photoPositions.length, 21, "every missing photo was requested");
    const events = urls.findIndex((u) => u.endsWith("/data/events.json"));
    assert.ok(events > Math.max(...photoPositions), "the cached events file is revalidated after the photos");
    const roads = urls.findIndex((u) => u.endsWith("/data/local-roads.geojson"));
    assert.ok(roads > Math.max(...photoPositions), "the large map files follow the photos");
  });

  test("a guide photo that is already cached is revalidated with the cached files, and cached files come before the other missing files", async () => {
    const { sw, cache } = await seededWorker(() => new Response("x"));
    await cache.put("./data/trees/guide/beech-bark.webp", new Response("cached photo", { headers: { ETag: '"p1"' } }));
    await sw.message({ type: "SYNC_DATA", force: true });
    const urls = syncedUrls(sw);
    const at = (suffix) => urls.findIndex((u) => u.endsWith(suffix));
    const missingPhotos = urls.map((u, i) => (u.includes("/data/trees/guide/") && !u.endsWith("beech-bark.webp") ? i : -1)).filter((i) => i >= 0);
    assert.equal(missingPhotos.length, 20, "the 20 missing photos are fetched");
    const cachedPhoto = at("/data/trees/guide/beech-bark.webp");
    assert.ok(cachedPhoto > Math.max(...missingPhotos), "an already-cached photo is not pulled forward ahead of the missing ones");
    assert.ok(at("/data/events.json") > Math.max(...missingPhotos), "cached files follow the missing photos");
    assert.ok(Math.max(cachedPhoto, at("/data/events.json")) < at("/data/local-roads.geojson"), "cached files are revalidated before the other missing files");
    assert.equal(sw.requested[cachedPhoto].init.headers.get("If-None-Match"), '"p1"', "it is revalidated, not downloaded again");
  });

  test("a changed file replaces the cached copy and open pages are told", async () => {
    const { sw, cache } = await seededWorker((url) =>
      url.endsWith("/events.json") ? new Response("new events", { headers: { ETag: '"v2"' } }) : new Response("x", { status: 404 }));
    await sw.message({ type: "SYNC_DATA", force: true });
    assert.equal(await body(await cache.match("./data/events.json")), "new events");
    assert.deepEqual(JSON.parse(JSON.stringify(sw.posted)), [{ type: "DATA_UPDATED", changed: 1 }]);
  });

  test("filling in map files the cache never had stores them without announcing new map data", async () => {
    const { sw, cache } = await seededWorker((url) =>
      url.endsWith("/events.json") ? new Response(null, { status: 304 }) : new Response("first download"));
    await sw.message({ type: "SYNC_DATA", force: true });
    assert.equal(await body(await cache.match("./data/local-roads.geojson")), "first download");
    assert.deepEqual(sw.posted, [], "nothing on the person's map changed, so no restart is offered");
  });

  test("a server that ignores the conditional request but returns the same validator is not rewritten", async () => {
    const { sw, cache } = await seededWorker((url) =>
      url.endsWith("/events.json") ? new Response("old events", { headers: { ETag: '"v1"' } }) : new Response("x", { status: 404 }));
    await sw.message({ type: "SYNC_DATA", force: true });
    assert.equal(sw.posted.length, 0);
    assert.equal(await body(await cache.match("./data/events.json")), "old events");
  });

  test("a sync that ran recently is skipped unless forced", async () => {
    const { sw } = await seededWorker((url) => new Response("x"), { fresh: true });
    await sw.message({ type: "SYNC_DATA" });
    assert.deepEqual(syncedUrls(sw), [], "throttled: no network at all");
    await sw.message({ type: "SYNC_DATA", force: true });
    assert.ok(syncedUrls(sw).length > 0, "a manual refresh always checks");
  });

  test("a cache marked stale syncs even inside the throttle window", async () => {
    const { sw, cache } = await seededWorker(() => new Response(null, { status: 304 }), { fresh: true });
    await cache.put("./__data-sync-state", new Response(JSON.stringify({ lastSyncAt: Date.now(), staleSince: Date.now() })));
    await sw.message({ type: "SYNC_DATA" });
    assert.ok(syncedUrls(sw).length > 0);
  });

  const justNow = () => new Date().toUTCString();
  const eventsRequests = (sw) => sw.requested.filter((r) => r.url.endsWith("/data/events.json"));

  test("a copy the cache took in the last five minutes is not asked about again on a routine sync", async () => {
    const sw = loadServiceWorker({ network: () => new Response("x", { status: 404 }) });
    const cache = await sw.cacheStorage.open(sw.constant("DATA_CACHE_NAME"));
    await cache.put("./data/events.json", new Response("fresh events", { headers: { ETag: '"v1"', Date: justNow() } }));
    await sw.message({ type: "SYNC_DATA" });
    assert.deepEqual(eventsRequests(sw), [], "no request for a copy fetched a moment ago");
  });

  test("a forced sync still revalidates a copy fetched a moment ago", async () => {
    const sw = loadServiceWorker({ network: () => new Response(null, { status: 304 }) });
    const cache = await sw.cacheStorage.open(sw.constant("DATA_CACHE_NAME"));
    await cache.put("./data/events.json", new Response("fresh events", { headers: { ETag: '"v1"', Date: justNow() } }));
    await sw.message({ type: "SYNC_DATA", force: true });
    const [events] = eventsRequests(sw);
    assert.equal(events.init.headers.get("If-None-Match"), '"v1"');
  });

  test("a copy older than five minutes is revalidated on a routine sync", async () => {
    const old = new Date(Date.now() - 10 * 60 * 1000).toUTCString();
    const sw = loadServiceWorker({ network: () => new Response(null, { status: 304 }) });
    const cache = await sw.cacheStorage.open(sw.constant("DATA_CACHE_NAME"));
    await cache.put("./data/events.json", new Response("old events", { headers: { ETag: '"v1"', Date: old } }));
    await sw.message({ type: "SYNC_DATA" });
    const [events] = eventsRequests(sw);
    assert.equal(events.init.headers.get("If-None-Match"), '"v1"');
  });

  test("data carried over a data version bump is refreshed even when it was fetched minutes before", async () => {
    const network = (url) => (url.endsWith("/data/events.json")
      ? new Response("new events", { headers: { ETag: '"v2"', Date: justNow() } })
      : new Response("x", { status: url.includes("/data/") ? 404 : 200 }));
    const sw = loadServiceWorker({ update: true, network });
    const previous = await sw.cacheStorage.open("forest-finds-data-0");
    await previous.put("./data/events.json", new Response("old events", { headers: { ETag: '"v1"', Date: justNow() } }));
    await sw.dispatchLifecycle("install");
    await sw.message({ type: "SYNC_DATA" });
    const current = await sw.cacheStorage.open(sw.constant("DATA_CACHE_NAME"));
    assert.equal(await body(await current.match("./data/events.json")), "new events", "the stale copy is replaced");
  });

  test("a forced sync repairs files missing from a partial cache", async () => {
    const { sw, cache } = await seededWorker(() => new Response("downloaded"));
    await sw.message({ type: "SYNC_DATA", force: true });
    assert.equal(await body(await cache.match("./data/local-roads.geojson")), "downloaded");
  });

  test("a sync where the network is unreachable reports failure and keeps the cached data and the stale flag", async () => {
    const { sw, cache } = await seededWorker(() => { throw new TypeError("offline"); });
    await cache.put("./__data-sync-state", new Response(JSON.stringify({ staleSince: 123 })));
    const [reply] = await sw.message({ type: "SYNC_DATA", force: true });
    assert.equal(reply.ok, false);
    assert.equal(await body(await cache.match("./data/events.json")), "old events");
    const state = await (await cache.match("./__data-sync-state")).json();
    assert.equal(state.staleSince, 123, "a wholly failed sweep must not clear the stale flag");
    assert.equal(state.lastSyncAt, undefined, "and must not count as a successful check");
  });

  test("a hung data request times out as a failed file and a later sync runs a fresh pass", async () => {
    const sw = loadServiceWorker({ fastTimers: true, network: () => new Promise(() => {}) });
    const cache = await sw.cacheStorage.open(sw.constant("DATA_CACHE_NAME"));
    await cache.put("./data/events.json", new Response("old events", { headers: { ETag: '"v1"' } }));

    const [first] = await sw.message({ type: "SYNC_DATA", force: true });
    assert.equal(first.ok, false, "every file hung, so the pass reports failure instead of never finishing");
    assert.equal(await body(await cache.match("./data/events.json")), "old events");
    const before = sw.requested.length;
    assert.ok(before > 0);

    await sw.message({ type: "SYNC_DATA", force: true });
    assert.ok(sw.requested.length > before, "the later request starts a fresh pass that fetches again");
  });

  test("one hung file fails alone: others still update, the pass stays due and the hung file keeps its cached copy", async () => {
    const sw = loadServiceWorker({
      fastTimers: true,
      network: (url) => {
        if (url.endsWith("/data/events.json")) return new Promise(() => {});
        if (url.endsWith("/data/trees.json")) return new Response("new trees", { headers: { ETag: '"t2"' } });
        return new Response(null, { status: 304 });
      },
    });
    const cache = await sw.cacheStorage.open(sw.constant("DATA_CACHE_NAME"));
    await cache.put("./data/events.json", new Response("old events", { headers: { ETag: '"v1"' } }));
    await cache.put("./data/trees.json", new Response("old trees", { headers: { ETag: '"t1"' } }));

    const [first] = await sw.message({ type: "SYNC_DATA", force: true });
    assert.equal(first.ok, false, "a timed-out file makes the pass partial");
    assert.equal(first.changed, 1, "the other file's update still counts");
    assert.equal(await body(await cache.match("./data/trees.json")), "new trees");
    assert.equal(await body(await cache.match("./data/events.json")), "old events");
    assert.deepEqual(JSON.parse(JSON.stringify(sw.posted)), [{ type: "DATA_UPDATED", changed: 1 }]);

    const before = sw.requested.length;
    await sw.message({ type: "SYNC_DATA" });
    assert.ok(sw.requested.length > before, "the partial pass was not recorded, so an unforced sync still runs");
  });

  test("a response whose body stalls past the file ceiling fails that file and keeps the cached copy", async () => {
    const stalled = () => new Response(new ReadableStream({ start(controller) { controller.enqueue(new TextEncoder().encode("par")); } }), {
      headers: { ETag: '"v2"' },
    });
    const sw = loadServiceWorker({
      fastTimers: true,
      network: (url) => (url.endsWith("/data/events.json") ? stalled() : new Response(null, { status: 304 })),
    });
    const cache = await sw.cacheStorage.open(sw.constant("DATA_CACHE_NAME"));
    await cache.put("./data/events.json", new Response("old events", { headers: { ETag: '"v1"' } }));

    const started = Date.now();
    const [reply] = await sw.message({ type: "SYNC_DATA", force: true });
    assert.equal(reply.ok, false);
    assert.ok(Date.now() - started >= 250, "headers arrived at once, so only the file ceiling ended the wait");
    assert.equal(await body(await cache.match("./data/events.json")), "old events");
    await sw.settle();
    assert.deepEqual(sw.posted, [], "an abandoned file that finishes late announces nothing");
  });

  test("a file whose fetch ignores the abort and answers late cannot replace the cached copy afterwards", async () => {
    const sw = loadServiceWorker({
      fastTimers: true,
      network: (url) => (url.endsWith("/data/events.json")
        ? new Promise((resolve) => setTimeout(() => resolve(new Response("late events", { headers: { ETag: '"v2"' } })), 700))
        : new Response(null, { status: 304 })),
    });
    const cache = await sw.cacheStorage.open(sw.constant("DATA_CACHE_NAME"));
    await cache.put("./data/events.json", new Response("old events", { headers: { ETag: '"v1"' } }));

    const [reply] = await sw.message({ type: "SYNC_DATA", force: true });
    assert.equal(reply.ok, false);
    await new Promise((resolve) => setTimeout(resolve, 1000));
    await sw.settle();
    assert.equal(await body(await cache.match("./data/events.json")), "old events", "an abandoned file must not write late");
    assert.deepEqual(sw.posted, []);
  });

  test("a fully successful sync records the check and clears the stale flag", async () => {
    const { sw, cache } = await seededWorker(() => new Response(null, { status: 304 }));
    await cache.put("./__data-sync-state", new Response(JSON.stringify({ staleSince: 123 })));
    const [reply] = await sw.message({ type: "SYNC_DATA", force: true });
    assert.equal(reply.ok, true);
    const state = await (await cache.match("./__data-sync-state")).json();
    assert.equal(state.staleSince, null);
    assert.ok(state.lastSyncAt > 0);
  });
});

// A bare context with the worker's constants, for data-level checks that need no events.
function loadServiceWorkerContext() {
  const context = {
    self: { location: { href: `${ORIGIN}/sw.js`, origin: ORIGIN }, addEventListener() {} },
    importScripts: (...files) => files.forEach((f) => vm.runInContext(fs.readFileSync(path.join(root, f), "utf8"), context)),
    Response, Headers, URL, console,
  };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(root, "sw.js"), "utf8"), context, { filename: "sw.js" });
  return context;
}

// The shell the worker installs, read from the executed sw.js (not parsed out of its source), checked against
// the files app.html really loads. These are cross-file invariants: a file the page needs and the shell omits
// would be missing offline.
const appHtml = () => fs.readFileSync(path.join(root, "app.html"), "utf8");

test("the app shell includes css/tracking.css so the consent modal is positioned offline", () => {
  const shell = loadServiceWorker().constant("APP_SHELL").map((url) => url.split("?")[0]);
  assert.ok(shell.includes("./css/tracking.css"), "without it the consent modal has no positioning styles offline, and the location gate button looks unresponsive");
});

test("the app shell includes every stylesheet app.html links, so the page is not unstyled offline", () => {
  const shell = loadServiceWorker().constant("APP_SHELL").map((url) => url.split("?")[0]);
  const cssRefs = [...appHtml().matchAll(/href="(css\/[^"]+\.css)"/g)].map((m) => `./${m[1]}`);
  assert.ok(cssRefs.length > 0, "app.html should reference CSS files");
  assert.deepEqual(cssRefs.filter((file) => !shell.includes(file)), [], "every app.html stylesheet must be in the shell");
});

test("the app shell includes every script app.html loads, so the app still boots offline", () => {
  const shell = loadServiceWorker().constant("APP_SHELL").map((url) => url.split("?")[0]);
  const jsRefs = [...appHtml().matchAll(/src="(js\/[^"?]+\.js)(?:\?[^"]*)?"/g)].map((m) => `./${m[1]}`);
  assert.ok(jsRefs.length > 0, "app.html should reference JS files");
  assert.deepEqual(jsRefs.filter((file) => !shell.includes(file)), [], "every app.html script must be in the shell");
});

test("the species identification photos are precached so the open card works offline", () => {
  const sw = loadServiceWorker();
  const urls = [...sw.constant("DATA_CACHE_OPPORTUNISTIC"), ...sw.constant("DATA_SHELL")];
  const onDisk = fs.readdirSync(path.join(__dirname, "..", "data", "trees", "guide")).filter((f) => f.endsWith(".webp"));
  assert.equal(onDisk.length, 21, "a bark, a leaf and a buds-and-fruit photo for each of the seven species");
  for (const file of onDisk) assert.ok(urls.includes(`./data/trees/guide/${file}`), `${file} is precached`);
});

test("The shared tree-tag plate is cached with optional offline data", () => {
  const sw = loadServiceWorker();
  const textures = ["tree-tag-plate-01-scratched-silver.webp", "tree-tag-plate-02-moss-left.webp", "tree-tag-plate-03-lichen-right.webp"];
  let bytes = 0;
  for (const texture of textures) {
    assert.ok(sw.constant("DATA_CACHE_OPPORTUNISTIC").includes(`./data/icons/detail/${texture}`));
    const size = fs.statSync(path.join(__dirname, "../data/icons/detail", texture)).size;
    assert.ok(size < 20000, "each texture is within 20KB");
    bytes += size;
  }
  assert.ok(bytes < 55000, "all three textures cost less than 55KB combined");
});

test("every coin picture is precached so the coin still shows offline", () => {
  const sw = loadServiceWorker();
  const urls = [...sw.constant("DATA_CACHE_OPPORTUNISTIC"), ...sw.constant("DATA_SHELL")];
  const onDisk = fs.readdirSync(path.join(__dirname, "..", "data", "icons", "coin")).filter((f) => f.endsWith(".png"));
  assert.ok(onDisk.length >= 9, "front, back and shimmer faces at each stored size");
  for (const file of onDisk) assert.ok(urls.includes(`./data/icons/coin/${file}`), `${file} is precached`);
});

test("every badge is saved ahead of use at its small sizes, so the badges still show offline", () => {
  const sw = loadServiceWorker();
  const urls = [...sw.constant("DATA_CACHE_OPPORTUNISTIC"), ...sw.constant("DATA_SHELL")];
  const onDisk = fs.readdirSync(path.join(__dirname, "..", "data", "icons", "badges")).filter((f) => f.endsWith(".png"));
  assert.equal(onDisk.length, 30, "ten badges at three sizes");
  for (const file of onDisk) {
    assert.equal(urls.includes(`./data/icons/badges/${file}`), !file.endsWith("-384.png"), `${file}: the 96 and 192 px copies only`);
  }
});

test("every detail-field picture is precached for offline location details", () => {
  const sw = loadServiceWorker();
  const urls = [...sw.constant("DATA_CACHE_OPPORTUNISTIC"), ...sw.constant("DATA_SHELL")];
  const onDisk = fs.readdirSync(path.join(__dirname, "..", "data", "icons", "detail")).filter((f) => f.endsWith(".png"));
  assert.equal(onDisk.length, 12, "the approved detail-field icon set is present");
  for (const file of onDisk) assert.ok(urls.includes(`./data/icons/detail/${file}`), `${file} is precached`);
});

test("the compact and large walking pictures are precached for offline walk UI", () => {
  const sw = loadServiceWorker();
  const urls = [...sw.constant("DATA_CACHE_OPPORTUNISTIC"), ...sw.constant("DATA_SHELL")];
  for (const file of ["walking-small.png", "walking-large.png", "walk-start-large.png"]) {
    assert.ok(urls.includes(`./data/icons/${file}`), `${file} is precached`);
  }
});

test("no walk badge is downloaded ahead of use: they are saved when first shown", () => {
  const sw = loadServiceWorker();
  const urls = [...sw.constant("ALL_DATA_URLS")];
  assert.deepEqual(urls.filter((url) => url.includes("/walk-badges/")), []);
});

test("every town badge is saved ahead of use at all three sizes", () => {
  const sw = loadServiceWorker();
  const urls = new Set(sw.constant("RESPONSIVE_BADGE_URLS"));
  const ids = sw.constant("TOWN_BADGE_IDS");
  assert.equal(ids.length, 12, "all town badges should be registered");
  for (const id of ids) {
    for (const size of [96, 192, 384]) {
      assert.ok(urls.has(`./data/icons/town-${id}-badge-${size}.png`), `${id}-${size}.png is precached`);
    }
  }
});

test("every level coin picture is precached so each level's coin still shows offline", () => {
  const sw = loadServiceWorker();
  const urls = [...sw.constant("DATA_CACHE_OPPORTUNISTIC"), ...sw.constant("DATA_SHELL")];
  const onDisk = fs.readdirSync(path.join(__dirname, "..", "data", "icons", "coin", "levels")).filter((f) => f.endsWith(".png"));
  assert.equal(onDisk.length, 35, "a front picture at five sizes for each of the seven levels");
  for (const file of onDisk) assert.ok(urls.includes(`./data/icons/coin/levels/${file}`), `${file} is precached`);
});

test("the species guide photos lead the list of data files to fetch, ahead of the large map files", () => {
  const sw = loadServiceWorker();
  const all = Array.from(sw.constant("ALL_DATA_URLS"));
  const photos = all.filter((u) => u.includes("/trees/guide/"));
  assert.equal(photos.length, 21);
  assert.deepEqual(all.slice(0, 21), photos, "the 21 photos lead the list");
  assert.ok(all.indexOf("./data/local-roads.geojson") > 20);
});

test("the species identification guide is bundled in the app shell and loads before the inspector that draws it", () => {
  const shell = loadServiceWorker().constant("APP_SHELL").map((url) => url.split("?")[0]);
  assert.ok(shell.includes("./js/tree-guide.js"), "the guide is data in a script, so offline it must come from the shell");
  const scripts = [...appHtml().matchAll(/src="(js\/[^"?]+\.js)/g)].map((m) => m[1]);
  assert.ok(scripts.includes("js/tree-guide.js"), "app.html loads the guide");
  assert.ok(scripts.indexOf("js/tree-guide.js") < scripts.indexOf("js/inspector.js"), "the guide must be defined before the inspector uses it");
});

test("town badges are fetched smallest size first", () => {
  const sw = loadServiceWorker();
  const urls = Array.from(sw.constant("RESPONSIVE_BADGE_URLS"));
  const sizeOf = (url) => Number(/-(\d+)\.png$/.exec(url)[1]);
  const sizes = urls.map(sizeOf);
  assert.equal(sizes.join(), [...sizes].sort((a, b) => a - b).join(), "smaller copies come before larger ones");
  assert.equal(new Set(urls).size, urls.length, "no badge listed twice");
});

test.describe("saving for offline: one badge size per device", () => {
  const badgeSizeOf = (url) => { const m = /-(96|192|384)\.png$/.exec(url); return m ? Number(m[1]) : null; };
  const isBadge = (sw) => { const all = new Set(sw.constant("RESPONSIVE_BADGE_URLS")); return (url) => all.has(url); };
  const fetchedBadgeSizes = (sw) => new Set(sw.requested.map((r) => r.url)
    .filter((u) => /\/data\/icons\/(walk-badges\/|town-).*-(96|192|384)\.png$/.test(u)).map(badgeSizeOf));

  // sizes: what the page told the worker on an earlier visit, which an update's install reads from the data cache.
  async function warmWorker(sw, sizes) {
    if (sizes) await (await sw.cacheStorage.open(sw.constant("DATA_CACHE_NAME"))).put("./__data-sync-state", new Response(JSON.stringify({ badgeSizes: sizes })));
    await sw.dispatchLifecycle("install");
    await sw.dispatchLifecycle("activate");
  }

  test("a sync that is told this device needs 192 px badges downloads only that size", async () => {
    const sw = loadServiceWorker({ update: true });
    await warmWorker(sw, [192]);
    sw.requested.length = 0;
    await sw.message({ type: "SYNC_DATA", force: true, badgeSizes: [192] });
    assert.deepEqual([...fetchedBadgeSizes(sw)], [192]);
    const dataCache = await sw.cacheStorage.open(sw.constant("DATA_CACHE_NAME"));
    assert.ok(await dataCache.match("./data/icons/town-epping-badge-192.png"), "the needed size is saved");
    assert.equal(await dataCache.match("./data/icons/town-epping-badge-384.png"), undefined, "the unused size is not");
  });

  test("after a data cache version bump the device's badge sizes are kept, so the next sync still fetches only those", async () => {
    const sw = loadServiceWorker({ update: true });
    const previous = await sw.cacheStorage.open("forest-finds-data-0");
    await previous.put("./data/local-roads.geojson", new Response("old roads"));
    await previous.put("./__data-sync-state", new Response(JSON.stringify({ badgeSizes: [192] })));
    await sw.dispatchLifecycle("install");
    await sw.dispatchLifecycle("activate");
    const current = await sw.cacheStorage.open(sw.constant("DATA_CACHE_NAME"));
    assert.deepEqual((await (await current.match("./__data-sync-state")).json()).badgeSizes, [192]);
    sw.requested.length = 0;
    await sw.message({ type: "SYNC_DATA", force: true });
    assert.deepEqual([...fetchedBadgeSizes(sw)], [192]);
  });

  test("installing an update downloads no 384 px badge unless the device asked for it", async () => {
    for (const [sizes, expected] of [[undefined, [96, 192]], [[96], [96]], [[96, 192], [96, 192]], [[96, 192, 384], [96, 192, 384]]]) {
      const sw = loadServiceWorker({ update: true });
      await warmWorker(sw, sizes);
      await until(() => fetchedBadgeSizes(sw).size === expected.length);
      assert.deepEqual([...fetchedBadgeSizes(sw)].sort((a, b) => a - b), expected, `told ${sizes}`);
    }
  });

  test("a device that never said what it needs gets every size on a sync", async () => {
    const sw = loadServiceWorker({ update: true });
    await warmWorker(sw);
    sw.requested.length = 0;
    await sw.message({ type: "SYNC_DATA", force: true });
    assert.deepEqual([...fetchedBadgeSizes(sw)].sort((a, b) => a - b), [96, 192, 384]);
  });

  test("the sizes a device asked for are remembered by later syncs that do not repeat them", async () => {
    const sw = loadServiceWorker({ update: true });
    await warmWorker(sw, [96]);
    sw.requested.length = 0;
    await sw.message({ type: "SYNC_DATA", force: true });
    assert.deepEqual([...fetchedBadgeSizes(sw)], [96]);
  });

  test("a badge size this device did not precache is saved when it is first used, and then works offline", async () => {
    let offline = false;
    const sw = loadServiceWorker({ update: true, network: (url) => { if (offline) throw new TypeError("offline"); return new Response(`body of ${url}`, { headers: { "content-type": "image/png" } }); } });
    await warmWorker(sw);
    await sw.message({ type: "SYNC_DATA", force: true, badgeSizes: [96] });
    const url = "/data/icons/town-epping-badge-384.png";
    const first = await sw.request(url);
    assert.equal(first.response.status, 200);
    const dataCache = await sw.cacheStorage.open(sw.constant("DATA_CACHE_NAME"));
    await until(async () => Boolean(await dataCache.match(url)));
    offline = true;
    const served = await sw.request(url);
    assert.equal(served.response.status, 200, "the copy kept on first use is served with no network");
  });

  test("offline, a badge size that was never saved is answered with a size that was, not a broken image", async () => {
    let offline = false;
    const sw = loadServiceWorker({ update: true, network: (url) => { if (offline) throw new TypeError("offline"); return new Response(`body of ${url}`); } });
    await warmWorker(sw, [192]);
    await sw.message({ type: "SYNC_DATA", force: true });
    offline = true;
    const result = await sw.request("/data/icons/town-epping-badge-384.png");
    assert.equal(result.response.status, 200);
    assert.match(await body(result.response), /town-epping-badge-192\.png/);
  });

  test("offline, a walk badge never seen is answered with a saved size, else the plain walk picture", async () => {
    let offline = false;
    const sw = loadServiceWorker({ update: true, network: (url) => { if (offline) throw new TypeError("offline"); return new Response(`body of ${url}`, { headers: { "content-type": "image/png" } }); } });
    await warmWorker(sw);
    await sw.message({ type: "SYNC_DATA", force: true });
    const seen = "/data/icons/walk-badges/oak-trail-192.png";
    await sw.request(seen);
    const dataCache = await sw.cacheStorage.open(sw.constant("DATA_CACHE_NAME"));
    await until(async () => Boolean(await dataCache.match(seen)));
    offline = true;
    assert.match(await body((await sw.request("/data/icons/walk-badges/oak-trail-384.png")).response), /oak-trail-192\.png/);
    assert.match(await body((await sw.request("/data/icons/walk-badges/lime-trail-96.png")).response), /data\/icons\/walks-walking\.png/);
  });

  test("installing does not download the town trees' species pictures; each is saved when it is first shown", async () => {
    let offline = false;
    const sw = loadServiceWorker({ update: true, network: (url) => { if (offline) throw new TypeError("offline"); return new Response(`body of ${url}`, { headers: { "content-type": "image/png" } }); } });
    await warmWorker(sw);
    await sw.message({ type: "SYNC_DATA", force: true });
    const url = "/data/icons/trees/london-plane.png";
    assert.ok(!sw.requested.some((r) => r.url.endsWith(url)), "not fetched ahead of use");
    assert.ok(sw.requested.some((r) => r.url.endsWith("/data/icons/trees/oak.png")), "the veteran trees' pictures still are");
    await sw.request(url);
    const dataCache = await sw.cacheStorage.open(sw.constant("DATA_CACHE_NAME"));
    await until(async () => Boolean(await dataCache.match(url)));
    offline = true;
    assert.match(await body((await sw.request(url)).response), /london-plane\.png/);
  });

  test("offline, a species picture that was never saved is answered with the plain tree picture, not a blank", async () => {
    let offline = false;
    const sw = loadServiceWorker({ update: true, network: (url) => { if (offline) throw new TypeError("offline"); return new Response(`body of ${url}`, { headers: { "content-type": "image/png" } }); } });
    await warmWorker(sw);
    await sw.message({ type: "SYNC_DATA", force: true });
    offline = true;
    const result = await sw.request("/data/icons/trees/sycamore.png");
    assert.equal(result.response.status, 200);
    assert.match(await body(result.response), /data\/icons\/tree\.png/);
  });

  test("the amount a device has to save drops by two thirds of the badges when it needs one size", async () => {
    const sw = loadServiceWorker({ update: true });
    await warmWorker(sw);
    const [all] = await sw.message({ type: "SAVE_STATUS" });
    const [one] = await sw.message({ type: "SAVE_STATUS", badgeSizes: [192] });
    const badges = Array.from(sw.constant("RESPONSIVE_BADGE_URLS")).length;
    assert.equal(all.total - one.total, (badges * 2) / 3);
  });
});

test("after a first sync, the event, warning and walk action icons are there with no signal", async () => {
  let offline = false;
  const sw = loadServiceWorker({ update: true, network: (url) => { if (offline) throw new TypeError("offline"); return new Response(`body of ${url}`, { headers: { "content-type": "image/png" } }); } });
  await sw.dispatchLifecycle("install");
  await sw.dispatchLifecycle("activate");
  await sw.message({ type: "SYNC_DATA", force: true });
  offline = true;
  for (const icon of ["event.png", "community/warning-v1.png", "walk-open-in-maps.png", "walk-share.png", "walk-start.png"]) {
    const { response } = await sw.request(`/data/icons/${icon}`);
    assert.match(await body(response), new RegExp(icon), `${icon} should be saved`);
  }
});

test.describe("a data file the site has removed", () => {
  const stale = "./data/retired.json";
  async function syncWith(status, file) {
    const sw = loadServiceWorker({ update: true, network: (url) => (url.endsWith(file.slice(1)) ? new Response("gone", { status }) : new Response("body", { status: 200 })) });
    const cache = await sw.cacheStorage.open(sw.constant("DATA_CACHE_NAME"));
    await cache.put(file, new Response("old"));
    const [reply] = await sw.message({ type: "SYNC_DATA", force: true, requestId: "r" });
    return { reply, cache };
  }

  test("is dropped, and the sync still counts as complete", async () => {
    const { reply, cache } = await syncWith(404, stale);
    assert.equal(reply.ok, true);
    assert.equal(await cache.match(stale), undefined);
  });

  test("a file this release still needs is kept when the server cannot give it", async () => {
    const { reply, cache } = await syncWith(404, "./data/events.json");
    assert.equal(reply.ok, false);
    assert.equal(await body(await cache.match("./data/events.json")), "old");
  });

  test("a server error never drops a saved file", async () => {
    const { reply, cache } = await syncWith(503, stale);
    assert.equal(reply.ok, false);
    assert.equal(await body(await cache.match(stale)), "old");
  });
});

test.describe("saving for offline: progress", () => {
  async function warm(sw) {
    await sw.dispatchLifecycle("activate");
  }

  test("progress counts what this worker's own caches hold against what this device needs", async () => {
    const sw = loadServiceWorker({ update: true });
    await warm(sw);
    const [empty] = await sw.message({ type: "SAVE_STATUS", badgeSizes: [96] });
    assert.equal(empty.type, "SAVE_STATUS");
    assert.equal(empty.complete, false);
    assert.ok(empty.total > 0 && empty.cached < empty.total);
    const dataCache = await sw.cacheStorage.open(sw.constant("DATA_CACHE_NAME"));
    await dataCache.put("./data/events.json", new Response("[]"));
    const [one] = await sw.message({ type: "SAVE_STATUS", badgeSizes: [96] });
    assert.equal(one.cached, empty.cached + 1);
    assert.equal(one.total, empty.total);
  });

  test("progress follows the cache itself: a file that leaves the cache stops counting", async () => {
    const sw = loadServiceWorker({ update: true });
    await warm(sw);
    const dataCache = await sw.cacheStorage.open(sw.constant("DATA_CACHE_NAME"));
    const [before] = await sw.message({ type: "SAVE_STATUS", badgeSizes: [96] });
    await dataCache.put("./data/events.json", new Response("[]"));
    const [kept] = await sw.message({ type: "SAVE_STATUS", badgeSizes: [96] });
    assert.equal(kept.cached, before.cached + 1);
    dataCache.entries.delete(absolute("./data/events.json"));
    const [gone] = await sw.message({ type: "SAVE_STATUS", badgeSizes: [96] });
    assert.equal(gone.cached, before.cached);
  });

  test("a finished sync tells the page that asked whether everything is saved", async () => {
    const sw = loadServiceWorker({ update: true });
    await sw.dispatchLifecycle("install");
    await warm(sw);
    const replies = await sw.message({ type: "SYNC_DATA", force: true, badgeSizes: [192], requestId: "s1" });
    const status = replies.find((m) => m.type === "SAVE_STATUS");
    assert.ok(status, "the asker is told the save state");
    assert.equal(status.complete, true);
    assert.equal(status.cached, status.total);
  });

  test("a sync that could not fetch everything does not report complete", async () => {
    const sw = loadServiceWorker({
      update: true,
      network: (url) => (url.endsWith("/data/local-roads.geojson") ? new Response("no", { status: 500 }) : new Response(`body of ${url}`)),
    });
    await warm(sw);
    const replies = await sw.message({ type: "SYNC_DATA", force: true, badgeSizes: [192] });
    const status = replies.find((m) => m.type === "SAVE_STATUS");
    assert.equal(status.complete, false);
    assert.ok(status.cached < status.total);
    assert.equal(status.syncFinished, true, "the page is told the sync is over, so it can stop asking");
  });
});

test("the titles' own font is given from what is saved, with no signal", async () => {
  const sw = loadServiceWorker({ network: () => { throw new TypeError("offline"); } });
  const FONT = "/assets/fonts/RobotoSlab-latin-var.woff2";
  await (await sw.cacheStorage.open(sw.constant("APP_CACHE_NAME"))).put(`.${FONT}`, new Response("the font"));
  const { handled, response } = await sw.request(FONT);
  assert.equal(handled, true);
  assert.equal(await body(response), "the font");
  assert.equal((await sw.request("/assets/fonts/another.woff2")).handled, false);
});

test("a sign-in page given for the titles' font is not kept as it", async () => {
  const sw = loadServiceWorker({ network: () => new Response("<p>sign in</p>", { headers: { "content-type": "text/html" } }) });
  const FONT = "/assets/fonts/RobotoSlab-latin-var.woff2";
  await sw.request(FONT);
  await sw.settle();
  assert.equal(await (await sw.cacheStorage.open(sw.constant("APP_CACHE_NAME"))).match(`.${FONT}`), undefined);
});

test.describe("an update on a nearly full phone", () => {
  const FLAT = ["./data/local-roads.geojson", "./data/trees/chunk-3.json"];
  const PICTURE = "./data/places-map/trees.webp";
  // A data release, with what the last one saved, and no room for any file named by `full`.
  const released = async (full, held) => {
    const sw = loadServiceWorker({ update: true, network: () => new Response("ok") });
    const before = await sw.cacheStorage.open("forest-finds-data-0");
    for (const file of held) await before.put(file, new Response(`saved ${file}`));
    const name = sw.constant("DATA_CACHE_NAME");
    const open = sw.cacheStorage.open;
    sw.cacheStorage.open = async (opened) => {
      const real = await open(opened);
      if (opened !== name) return real;
      return { ...real, put: async (key, response) => {
        if (String(key.url || key).includes(full)) throw new DOMException("full", "QuotaExceededError");
        await real.put(key, response);
      } };
    };
    return { sw, before, cache: await open(name) };
  };

  for (const file of FLAT) {
    for (const held of [FLAT, [...FLAT, PICTURE]]) {
      test(`with no room for ${file} the release does not install, and the old one keeps the flat map (${held.length} files)`, async () => {
        const { sw, before } = await released(file.slice(1), held);
        await assert.rejects(sw.dispatchLifecycle("install"), { name: "QuotaExceededError" });
        await sw.settle();
        for (const kept of FLAT) assert.equal(await body(await before.match(kept)), `saved ${kept}`);
      });
    }
  }

  test("taking over after a data release looks nothing up file by file, so a page is not kept waiting", async () => {
    const files = Array.from({ length: 200 }, (_, i) => `./data/trees/chunk-${i}.json`);
    const { sw, cache } = await released("nothing is refused", files);
    await sw.dispatchLifecycle("install");
    await sw.settle();
    const open = sw.cacheStorage.open;
    let lookups = 0;
    sw.cacheStorage.open = async (opened) => {
      const real = await open(opened);
      return { ...real, match: (key) => { lookups += 1; return real.match(key); } };
    };
    await sw.dispatchLifecycle("activate");
    assert.ok(lookups < 20, `${lookups} lookups`);
    assert.equal(await body(await cache.match(files[199])), `saved ${files[199]}`);
  });

  test("a 3D map file moved over late is not taken for current where what was here could not be written down", async () => {
    const LIST = "./data/places-map/offline.json";
    const sw = loadServiceWorker({ update: true, network: () => new Response("ok") });
    const before = await sw.cacheStorage.open("forest-finds-data-0");
    for (const file of [PICTURE, LIST, ...FLAT]) await before.put(file, new Response(`saved ${file}`));
    const open = sw.cacheStorage.open;
    let full = true;
    sw.cacheStorage.open = async (opened) => {
      const real = await open(opened);
      return { ...real, put: async (key, response) => {
        if (full && /places-map\/(trees\.webp|offline\.json)$|__places-seen$/.test(String(key.url || key))) throw new DOMException("full", "QuotaExceededError");
        await real.put(key, response);
      } };
    };
    await sw.dispatchLifecycle("install");
    await sw.settle();
    full = false;
    await sw.dispatchLifecycle("activate");
    const cache = await open(sw.constant("DATA_CACHE_NAME"));
    for (const file of [PICTURE, LIST]) assert.equal((await cache.match(file)).headers.get("X-Forest-Finds-Old"), "1", file);
    for (const file of FLAT) assert.equal((await cache.match(file)).headers.get("X-Forest-Finds-Old"), null, file);
  });

  test("with no room for a file of the 3D map the release installs, and the flat map is there when it takes over", async () => {
    const { sw, cache } = await released("places-map", [PICTURE, ...FLAT]);
    await sw.dispatchLifecycle("install");
    await sw.settle();
    await sw.dispatchLifecycle("activate");
    for (const kept of FLAT) assert.equal(await body(await cache.match(kept)), `saved ${kept}`);
  });
});

// Headers in time, then a body that only ends when the request is given up, with an error, as a real fetch does.
test("an old copy of the 3D map's engine is used when the new one stops half way", async () => {
  const sw = loadServiceWorker({
    fastTimers: true,
    network: (url, init) => new Response(new ReadableStream({ start(controller) {
      controller.enqueue(new TextEncoder().encode("par"));
      init.signal.addEventListener("abort", () => controller.error(new DOMException("aborted", "AbortError")));
    } }), { headers: { "content-type": "text/javascript" } }),
  });
  const address = `/js/places-map-3d.js?v=${sw.constant("APP_CACHE_VERSION")}`;
  const cache = await sw.cacheStorage.open(sw.constant("APP_CACHE_NAME"));
  await cache.put(`.${address}`, new Response("old engine", { headers: { "X-Forest-Finds-Old": "1" } }));
  assert.equal(await body((await sw.request(address)).response), "old engine");
});

test.describe("the 3D map saved for offline", () => {
  const TOWN = "/data/places-map/towns/epping.bin";
  const PICTURE = "/data/places-map/trees.webp";
  const LIST = "/data/places-map/offline.json";
  const offline = () => { throw new TypeError("offline"); };
  const engineOf = (sw) => `/js/places-map-3d.js${sw.constant("RELEASE_QUERY")}`;
  const served = (url) => new Response(`body of ${url}`, { headers: { "content-type": url.endsWith(".webp") ? "image/webp" : "application/octet-stream" } });
  const save = (sw, file) => sw.message({ type: "SAVE_FILE", url: `${ORIGIN}${file}` });
  const text = async (sw, file) => body((await sw.request(file)).response);
  const put = async (sw, cache, file, what = "kept", headers) => (await sw.cacheStorage.open(cache)).put(`.${file}`, new Response(what, { headers }));
  const quota = () => Object.assign(new Error("full"), { name: "QuotaExceededError" });
  // Puts that the phone has no room for.
  const full = (sw, when) => {
    const open = sw.cacheStorage.open;
    sw.cacheStorage.open = async (name) => {
      const cache = await open(name);
      return { ...cache, put: async (key, response) => { if (when(name, absolute(key))) throw quota(); return cache.put(key, response); } };
    };
  };

  test("a file the page asks to have saved is served with no signal, cache first as in production", async () => {
    let down = false;
    const sw = loadServiceWorker({ network: (url) => (down ? offline() : served(url)) });
    const files = [TOWN, PICTURE, engineOf(sw)];
    for (const file of files) assert.deepEqual(await save(sw, file), [{ ok: true }], file);
    down = true;
    sw.requested.length = 0;
    for (const file of files) assert.equal(await text(sw, file), `body of ${ORIGIN}${file}`);
    assert.equal(sw.requested.length, 0, "the network is not asked");
  });

  test("only the 3D map's own kinds of file are saved, a picture only as a picture, and no older release's engine", async () => {
    const sw = loadServiceWorker({ network: (url) => (url.endsWith(".webp") ? new Response("<svg>", { headers: { "content-type": "text/plain" } }) : new Response("x")) });
    for (const file of [PICTURE, "/js/app.js", "/js/places-map-3d.js?v=v1", "/api/community/overlay", "/data/notes.txt", "/admin.html"]) {
      assert.deepEqual(await save(sw, file), [{ ok: false }], file);
    }
    assert.deepEqual(await sw.message({ type: "SAVE_FILE", url: "https://elsewhere.test/data/x.bin" }), [{ ok: false }]);
  });

  test("a full phone is said to be full, and a sign-in page is not saved", async () => {
    const sw = loadServiceWorker();
    full(sw, () => true);
    assert.deepEqual(await save(sw, TOWN), [{ ok: false, full: true }]);
    const portal = loadServiceWorker({ network: () => new Response("<p>sign in</p>", { headers: { "content-type": "text/html" } }) });
    assert.deepEqual(await save(portal, TOWN), [{ ok: false }]);
  });

  test("a file that the page gives up on is no longer fetched", async () => {
    let signal;
    const sw = loadServiceWorker();
    const port = {};
    sw.setNetwork((url, init) => new Promise((resolve, reject) => { signal = init.signal; signal.addEventListener("abort", () => reject(new Error("aborted"))); }));
    const answered = sw.message({ type: "SAVE_FILE", url: `${ORIGIN}${TOWN}` }, port);
    await until(() => signal);
    port.onmessage({ data: "abort" });
    assert.deepEqual(await answered, [{ ok: false, full: false }]);
  });

  test("a saved copy that an update marked as old is asked about, and kept where it has not changed", async () => {
    let headers;
    const sw = loadServiceWorker({ network: (url, init) => { headers = init.headers; return new Response(null, { status: 304 }); } });
    const data = sw.constant("DATA_CACHE_NAME");
    await put(sw, data, TOWN, "town", { etag: '"a"', "X-Forest-Finds-Old": "1" });
    assert.deepEqual(await save(sw, TOWN), [{ ok: true }]);
    assert.equal(new Headers(headers).get("if-none-match"), '"a"');
    const kept = await (await sw.cacheStorage.open(data)).match(`.${TOWN}`);
    assert.equal(kept.headers.get("X-Forest-Finds-Old"), null);
    assert.equal(await body(kept), "town");
  });

  // Answers that are held until they are let go.
  const slow = () => {
    const waiting = [];
    return { waiting, network: (url) => new Promise((resolve, reject) => waiting.push({ let: () => resolve(served(url)), fail: () => reject(new TypeError("offline")) })) };
  };

  test("the page's request for a file that is being saved waits for it, and it is downloaded once", async () => {
    for (const dev of [false, true]) {
      const { waiting, network } = slow();
      const sw = loadServiceWorker({ network, dev });
      const saving = save(sw, TOWN);
      await until(() => waiting.length === 1);
      const page = sw.request(TOWN);
      await sw.settle();
      assert.equal(waiting.length, 1);
      waiting[0].let();
      assert.deepEqual(await saving, [{ ok: true }]);
      assert.equal(await body((await page).response), `body of ${ORIGIN}${TOWN}`);
      assert.equal(sw.requested.length, 1, `dev: ${dev}`);
    }
  });

  test("a save that fails or stalls does not keep the page from its file", async () => {
    for (const end of ["fail", "stall"]) {
      const { waiting, network } = slow();
      const sw = loadServiceWorker({ network, fastTimers: true });
      const saving = save(sw, TOWN);
      await until(() => waiting.length === 1);
      const page = sw.request(TOWN);
      if (end === "fail") waiting[0].fail();
      // The stalled one is waited for 2 s, which fastTimers makes 20 ms.
      else await new Promise((resolve) => setTimeout(resolve, 40));
      await until(() => waiting.length === 2);
      waiting[1].let();
      assert.equal(await body((await page).response), `body of ${ORIGIN}${TOWN}`, end);
      if (end === "stall") waiting[0].let();
      await saving;
    }
  });

  test("the page's request for a file never waits for another of its own requests", async () => {
    for (const dev of [false, true]) {
      const { waiting, network } = slow();
      const sw = loadServiceWorker({ network, dev });
      const first = sw.request(TOWN);
      await until(() => waiting.length === 1);
      const second = sw.request(TOWN);
      await until(() => waiting.length === 2);
      waiting.forEach((answer) => answer.let());
      await Promise.all([(await first).response, (await second).response]);
    }
  });

  test("a save given up while it was opening the cache does not wait for the page's request", async () => {
    const { waiting, network } = slow();
    const sw = loadServiceWorker({ network });
    const page = sw.request(PICTURE);
    await until(() => waiting.length === 1);
    const port = {};
    let answered = false;
    const saving = sw.message({ type: "SAVE_FILE", url: `${ORIGIN}${PICTURE}` }, port).then((replies) => { answered = true; return replies; });
    port.onmessage({ data: "abort" });
    await sw.settle();
    assert.equal(answered, true);
    waiting.splice(0).forEach((answer) => answer.let());
    await page;
    assert.deepEqual(await saving, [{ ok: false, full: false }]);
  });

  test("the page's request for a copy marked as old waits for the save that is renewing it", async () => {
    const { waiting, network } = slow();
    const sw = loadServiceWorker({ network });
    await put(sw, sw.constant("DATA_CACHE_NAME"), TOWN, "old town", { "X-Forest-Finds-Old": "1" });
    const saving = save(sw, TOWN);
    await until(() => waiting.length === 1);
    const page = sw.request(TOWN);
    await sw.settle();
    assert.equal(waiting.length, 1);
    waiting[0].let();
    await saving;
    assert.equal(await body((await page).response), `body of ${ORIGIN}${TOWN}`);
    assert.equal(sw.requested.length, 1);
  });

  test("a save of a file that the page is fetching waits for it, and it is downloaded once", async () => {
    const { waiting, network } = slow();
    const sw = loadServiceWorker({ network });
    const page = sw.request(PICTURE);
    await until(() => waiting.length === 1);
    const saving = save(sw, PICTURE);
    await sw.settle();
    assert.equal(waiting.length, 1);
    waiting[0].let();
    await page;
    assert.deepEqual(await saving, [{ ok: true }]);
    assert.equal(sw.requested.length, 1);
  });

  // An update is waiting while the old worker goes on saving: what it saved then is carried over as the new release takes over.
  for (const saveData of [false, true]) {
    test(`what was saved while a release waited is there with no signal once it takes over${saveData ? ", with data saving on" : ""}`, async () => {
      let down = false;
      const sw = loadServiceWorker({ update: true, saveData, network: (url) => (down ? offline() : served(url)) });
      await put(sw, "forest-finds-data-v1", "/data/local-paths.geojson", "paths");
      await sw.dispatchLifecycle("install");
      await sw.settle();
      await put(sw, "forest-finds-data-v1", TOWN, "town");
      await put(sw, "forest-finds-data-v1", "/data/walks.json", "walks");
      await put(sw, sw.constant("DATA_CACHE_NAME"), PICTURE, "picture");
      await put(sw, "forest-finds-app-v1", "/js/places-map-3d.js?v=v1", "the engine");
      await put(sw, "forest-finds-app-v1", "/__places-saved");
      down = true;
      await sw.dispatchLifecycle("activate");
      await sw.settle();
      assert.deepEqual((await sw.cacheStorage.keys()).filter((name) => name.endsWith("-v1")), []);
      assert.equal(await text(sw, TOWN), "town");
      assert.equal(await text(sw, PICTURE), "picture");
      assert.equal(await text(sw, "/data/walks.json"), "walks");
      assert.equal(await text(sw, engineOf(sw)), "the engine");
      const cache = await sw.cacheStorage.open(sw.constant("DATA_CACHE_NAME"));
      for (const file of [TOWN, PICTURE]) assert.equal((await cache.match(`.${file}`)).headers.get("X-Forest-Finds-Old"), null, `${file} was fetched after the release was out`);
    });
  }

  test("the engine saved with the base set is not asked about by a release while saving data", async () => {
    const sw = loadServiceWorker({ update: true, saveData: true, network: () => new Response("the new engine") });
    await sw.message({ type: "SAVE_FILE", url: `${ORIGIN}${engineOf(sw)}`, base: true });
    assert.equal(await (await sw.cacheStorage.open(sw.constant("APP_CACHE_NAME"))).match("./__places-saved"), undefined);
    sw.requested.length = 0;
    await put(sw, "forest-finds-app-v1", "/js/places-map-3d.js?v=v1", "the engine");
    await sw.dispatchLifecycle("install");
    await sw.settle();
    assert.equal(sw.requested.filter(({ url }) => url.includes("places-map-3d")).length, 0);
  });

  test("with data saving on, a release still asks about the engine of someone who saved it for offline", async () => {
    const sw = loadServiceWorker({ update: true, saveData: true, network: () => new Response("the new engine") });
    await put(sw, "forest-finds-app-v1", "/js/places-map-3d.js?v=v1", "the engine");
    await put(sw, "forest-finds-app-v1", "/__places-saved");
    await sw.dispatchLifecycle("install");
    await sw.settle();
    assert.equal(sw.requested.filter(({ url }) => url.includes("places-map-3d")).length, 1);
    await sw.dispatchLifecycle("activate");
    assert.equal(await text(sw, engineOf(sw)), "the new engine");
  });

  test("a phone that fills during a data release keeps the flat map's data first, and still marks what could not be replaced", async () => {
    const sw = loadServiceWorker({ update: true, network: (url) => (url.includes("places-map") ? new Response("new") : new Response("ok")) });
    await put(sw, "forest-finds-data-v1", TOWN, "old town");
    await put(sw, "forest-finds-data-v1", "/data/local-paths.geojson", "paths");
    const order = [];
    full(sw, (name, url) => { if (name === sw.constant("DATA_CACHE_NAME")) order.push(url); return url.endsWith("epping.bin"); });
    await sw.dispatchLifecycle("install");
    assert.ok(order.indexOf(`${ORIGIN}/data/local-paths.geojson`) < order.indexOf(`${ORIGIN}${TOWN}`), "the flat map's first");

    const two = loadServiceWorker({ update: true, network: () => offline() });
    const data = two.constant("DATA_CACHE_NAME");
    for (const file of [TOWN, PICTURE]) await put(two, data, file, "old");
    await two.cacheStorage.open(two.constant("PLACES_NEXT_NAME"));
    full(two, (name, url) => name === data && url.endsWith("epping.bin"));
    await two.dispatchLifecycle("activate");
    assert.equal((await (await two.cacheStorage.open(data)).match(`.${PICTURE}`)).headers.get("X-Forest-Finds-Old"), "1");
  });

  test("the list of files is not answered from the saved copy while the new one is on its way", async () => {
    const sw = loadServiceWorker({
      network: async () => {
        await new Promise((done) => setTimeout(done, 900));
        return new Response("new list", { headers: { "content-type": "application/json" } });
      },
    });
    const cache = await sw.cacheStorage.open(sw.constant("DATA_CACHE_NAME"));
    await cache.put(`.${LIST}`, new Response("old list"));
    assert.equal(await body((await sw.request(LIST)).response), "new list");
  });

  test("the list of files is asked of the network first, and the saved one is used with no signal", async () => {
    let list = "first";
    const sw = loadServiceWorker({ network: () => (list ? new Response(list) : offline()) });
    assert.equal(await text(sw, LIST), "first");
    list = "second";
    assert.equal(await text(sw, LIST), "second");
    list = "";
    assert.equal(await text(sw, LIST), "second");
  });
});

test.describe("the homepage with no signal", () => {
  const offline = () => { throw new TypeError("Failed to fetch"); };
  const site = (version) => (url) => {
    const { pathname } = new URL(url);
    if (pathname === "/app.html") return new Response("<script src=\"js/app-cache-version.js\"></script>", { headers: { "content-type": "text/html" } });
    if (pathname === "/") return new Response(`<h1>Your guide ${version}</h1><script src="assets/home/story.js"></script>`, { headers: { "content-type": "text/html" } });
    return new Response(`${version} ${pathname}`, { headers: { "content-type": "application/octet-stream" } });
  };
  const still = "/data/places-map/still/forest-phone-light.webp";

  async function visited(options = {}) {
    const sw = loadServiceWorker({ network: site("v1"), ...options });
    await sw.dispatchLifecycle("install");
    await sw.dispatchLifecycle("activate");
    await sw.message({ type: "FILL_HOME", urls: [`${ORIGIN}${still}`, `${ORIGIN}/api/cows`, "https://elsewhere.test/x.js"], forest: true, ground: "phone" });
    return sw;
  }

  test("after one visit the page, its files, the still picture and the 3D forest open offline", async () => {
    const sw = await visited();
    sw.setNetwork(offline);
    const page = await sw.request("/", { mode: "navigate" });
    assert.equal(page.handled, true);
    assert.match(await body(page.response), /Your guide/);
    for (const file of ["/cookie-consent.js", "/assets/home/home.css", "/assets/home/story.js", "/assets/home/fonts/Fraunces-latin-var.woff2", still, "/assets/home/forest-3d.js", "/data/places-map/ground/phone.webp", "/data/places-map/trees.webp", "/assets/home/story/grid.json"]) {
      assert.equal(await body((await sw.request(file)).response), `v1 ${file}`);
    }
    assert.ok(!sw.requested.some(({ url }) => url.includes("/api/") || url.includes("elsewhere")));
  });

  test("the saved homepage is shown at once, and the next load has what was fetched behind it", async () => {
    const sw = await visited();
    sw.setNetwork(site("v2"));
    assert.match(await body((await sw.request("/", { mode: "navigate" })).response), /v1/);
    assert.equal(await body((await sw.request("/assets/home/story.js")).response), "v1 /assets/home/story.js");
    await sw.settle();
    assert.match(await body((await sw.request("/", { mode: "navigate" })).response), /v2/);
    assert.equal(await body((await sw.request("/assets/home/story.js")).response), "v2 /assets/home/story.js");
  });

  test("a release that only partly comes leaves the whole saved homepage as it was, and then changes all of it at once", async () => {
    const sw = await visited();
    const open = async () => [await body((await sw.request("/", { mode: "navigate" })).response), await body((await sw.request("/assets/home/story.js")).response)];
    sw.setNetwork((url) => (url.endsWith("/assets/home/story.js") ? offline() : site("v2")(url)));
    await open();
    await sw.settle();
    const [page, script] = await open();
    assert.match(page, /v1/);
    assert.equal(script, "v1 /assets/home/story.js");
    await sw.settle();

    sw.setNetwork(site("v2"));
    const during = await open();
    await sw.settle();
    assert.equal(await body((await sw.request("/assets/home/home.css")).response), "v1 /assets/home/home.css", "a page still loading keeps its release");
    assert.match(during[0], /v1/);
    const [next, nextScript] = await open();
    assert.match(next, /v2/);
    assert.equal(nextScript, "v2 /assets/home/story.js");
  });

  test("a next release that is waiting to be taken up outlives the next worker taking over", async () => {
    const sw = await visited();
    sw.setNetwork(site("v2"));
    await sw.request("/", { mode: "navigate" });
    await sw.settle();
    await sw.dispatchLifecycle("activate");
    sw.setNetwork(offline);
    assert.match(await body((await sw.request("/", { mode: "navigate" })).response), /v2/);
    assert.equal(await body((await sw.request("/assets/home/story.js")).response), "v2 /assets/home/story.js");
  });

  test("a file that the next release adds comes with the rest, or the homepage stays as it was", async () => {
    const sw = await visited();
    const next = (url) => (new URL(url).pathname === "/"
      ? new Response('<h1>Your guide v2</h1><link rel="stylesheet" href="assets/home/new.css"><script src="assets/home/new.js"></script><script src="assets/home/story.js"></script>', { headers: { "content-type": "text/html" } })
      : site("v2")(url));
    const open = async () => body((await sw.request("/", { mode: "navigate" })).response);
    sw.setNetwork((url) => (url.endsWith("/assets/home/new.js") ? offline() : next(url)));
    await open();
    await sw.settle();
    assert.match(await open(), /v1/);
    await sw.settle();
    sw.setNetwork(next);
    await open();
    await sw.settle();
    sw.setNetwork(offline);
    assert.match(await open(), /v2/);
    for (const file of ["/assets/home/new.css", "/assets/home/new.js"]) assert.equal(await body((await sw.request(file)).response), `v2 ${file}`);
  });

  test("a file of the homepage's list that was not saved yet is fetched with the next set", async () => {
    const sw = await visited({ network: (url) => (url.endsWith("/assets/home/home.js") ? offline() : site("v1")(url)) });
    sw.setNetwork(site("v2"));
    await sw.request("/", { mode: "navigate" });
    await sw.settle();
    await sw.request("/", { mode: "navigate" });
    sw.setNetwork(offline);
    assert.equal(await body((await sw.request("/assets/home/home.js")).response), "v2 /assets/home/home.js");
  });

  test("once one file of the next release does not come, no more are asked for", async () => {
    const sw = await visited();
    const asked = () => sw.requested.length;
    sw.setNetwork(site("v2"));
    let before = asked();
    await sw.request("/", { mode: "navigate" });
    await sw.settle();
    const all = asked() - before;
    await sw.request("/", { mode: "navigate" });
    await sw.settle();
    sw.setNetwork((url) => (url.endsWith("/assets/home/story.js") ? offline() : site("v3")(url)));
    before = asked();
    await sw.request("/", { mode: "navigate" });
    await sw.settle();
    assert.ok(asked() - before < all / 2, `${asked() - before} of ${all}`);
  });

  // A release fetched and waiting; `fail` is asked before every write to the saved homepage itself.
  async function waiting() {
    const failPuts = [];
    const sw = await visited({ failPuts });
    sw.setNetwork(site("v2"));
    await sw.request("/", { mode: "navigate" });
    await sw.settle();
    const fail = (verdict) => { failPuts.splice(0, 1, (name, key) => name === "forest-finds-home" && verdict(key)); };
    const open = async () => [await body((await sw.request("/", { mode: "navigate" })).response), await body((await sw.request("/assets/home/story.js")).response), await body((await sw.request("/assets/home/home.css")).response)];
    const whole = (version, files) => {
      assert.match(files[0], new RegExp(version));
      assert.deepEqual(files.slice(1), [`${version} /assets/home/story.js`, `${version} /assets/home/home.css`]);
    };
    return { sw, failPuts, fail, open, whole };
  }

  test("with no room to copy the next release over, it is still shown whole, and copied once there is room", async () => {
    const { sw, failPuts, fail, open, whole } = await waiting();
    fail(() => true);
    sw.setNetwork(offline);
    whole("v2", await open());
    await sw.settle();
    whole("v2", await open());
    failPuts.length = 0;
    await open();
    await sw.settle();
    assert.ok(!(await sw.cacheStorage.keys()).includes("forest-finds-home-next"));
    whole("v2", await open());
  });

  test("a copy that stops half way, with a worker taking over, still shows the next release whole", async () => {
    const { sw, failPuts, fail, open, whole } = await waiting();
    let writes = 0;
    fail(() => (writes += 1) > 2);
    sw.setNetwork(offline);
    whole("v2", await open());
    await sw.dispatchLifecycle("activate");
    whole("v2", await open());
    failPuts.length = 0;
    whole("v2", await open());
  });

  test("a worker taking over while the next release is being copied leaves it whole", async () => {
    const { sw, fail, open, whole } = await waiting();
    let release;
    let writing = false;
    const gate = new Promise((resolve) => { release = resolve; });
    fail(async () => { writing = true; await gate; return false; });
    sw.setNetwork(offline);
    const opened = open();
    await until(() => writing);
    await sw.dispatchLifecycle("activate");
    release();
    whole("v2", await opened);
  });

  test("two tabs opened at once each get one whole release, and then the next", async () => {
    const sw = await visited();
    sw.setNetwork(site("v2"));
    const tab = () => sw.request("/", { mode: "navigate" }).then(({ response }) => response).then(body);
    for (const page of await Promise.all([tab(), tab()])) assert.match(page, /v1/);
    await sw.settle();
    for (const page of await Promise.all([tab(), tab()])) assert.match(page, /v2/);
    for (const file of ["/assets/home/story.js", "/assets/home/home.css"]) assert.equal(await body((await sw.request(file)).response), `v2 ${file}`);
  });

  test("the saved homepage outlives the next worker taking over", async () => {
    const sw = await visited();
    await (await sw.cacheStorage.open(sw.constant("HOME_CACHE_NAME"))).put("./marker", new Response("kept"));
    await sw.dispatchLifecycle("activate");
    sw.setNetwork(offline);
    assert.match(await body((await sw.request("/", { mode: "navigate" })).response), /Your guide/);
    assert.equal(await body(await (await sw.cacheStorage.open(sw.constant("HOME_CACHE_NAME"))).match("./marker")), "kept");
  });

  test("a sign-in page that answers for the homepage is not kept in its place", async () => {
    const sw = await visited();
    const portal = () => new Response("<h1>Hotel wifi</h1>", { headers: { "content-type": "text/html" } });
    sw.setNetwork(portal);
    await sw.request("/", { mode: "navigate" });
    await sw.request("/assets/home/story.js");
    await sw.settle();
    sw.setNetwork(offline);
    assert.match(await body((await sw.request("/", { mode: "navigate" })).response), /Your guide/);
    assert.equal(await body((await sw.request("/assets/home/story.js")).response), "v1 /assets/home/story.js");
  });

  test("every file the homepage is to have saved is there to be fetched", () => {
    /* an array of its own realm is never strictly equal to one of ours */
    const listed = Array.from(vm.runInContext('[...HOME_SHELL, LONGHORNS, ...HOME_FOREST, "./data/places-map/ground/phone.webp", "./data/places-map/ground/wide.webp"]', loadServiceWorkerContext()));
    assert.deepEqual(listed.filter((file) => file !== "./" && !fs.existsSync(path.join(root, file))), []);
  });

  test("a homepage file that does not come does not stop the app installing", async () => {
    const sw = loadServiceWorker({ network: (url) => (url.includes("/assets/home/") ? offline() : site("v1")(url)) });
    await sw.dispatchLifecycle("install");
    const app = await sw.cacheStorage.open(sw.constant("APP_CACHE_NAME"));
    assert.ok(await app.match("./app.html"));
  });

  test("an update does not download the map data for someone who has only been to the homepage", async () => {
    const sw = loadServiceWorker({ network: site("v2"), update: true });
    await (await sw.cacheStorage.open(sw.constant("HOME_CACHE_NAME"))).put("./__home-visited", new Response("1"));
    await sw.dispatchLifecycle("install");
    assert.ok(!sw.requested.some(({ url }) => url.includes("/data/") && !url.includes("/data/places-map/")));
  });

  test("where the app is not to be had, nothing but app.html is asked for", async () => {
    const sw = loadServiceWorker({ network: (url) => (url.endsWith("/app.html") ? new Response("no", { status: 403 }) : site("v1")(url)) });
    await assert.rejects(sw.dispatchLifecycle("install"));
    assert.deepEqual(sw.requested.map(({ url }) => url), [`${ORIGIN}/app.html`]);
  });
});

test.describe("one download for the page and the data sync", () => {
  for (const file of ["local-paths.geojson", "local-roads.geojson", "local-environment.geojson", "local-environment-buildings.geojson"]) {
    const gated = () => {
      let open;
      const gate = new Promise((resolve) => { open = resolve; });
      const sw = loadServiceWorker({ network: async (url) => {
        if (url.endsWith(`/data/${file}`)) await gate;
        return new Response(`{"from":"${url.split("/").pop()}"}`, { headers: { "content-type": "application/json" } });
      } });
      const asks = () => sw.requested.filter(({ url }) => url === `${ORIGIN}/data/${file}`).length;
      return { sw, open, asks };
    };

    test(`a page asking for ${file} while the sync downloads it gets that download`, async () => {
      const { sw, open, asks } = gated();
      const synced = sw.message({ type: "SYNC_DATA" });
      await until(() => asks() === 1);
      const page = sw.request(`/data/${file}`);
      await sw.settle();
      open();
      assert.equal(await body((await page).response), `{"from":"${file}"}`);
      await synced;
      assert.equal(asks(), 1);
    });

    test(`the sync does not download ${file} again while a page is downloading it`, async () => {
      const { sw, open, asks } = gated();
      const page = sw.request(`/data/${file}`);
      await until(() => asks() === 1);
      const synced = sw.message({ type: "SYNC_DATA" });
      await sw.settle();
      await sw.settle();
      open();
      assert.equal(await body((await page).response), `{"from":"${file}"}`);
      await synced;
      assert.equal(asks(), 1);
    });
  }

  test("a page's download that stalls does not hold the sync up", async () => {
    let asked = 0;
    const file = `${ORIGIN}/data/local-paths.geojson`;
    const sw = loadServiceWorker({ fastTimers: true, network: (url) => {
      if (url === file && (asked += 1) === 1) return new Promise(() => {});
      return new Response("{}", { headers: { "content-type": "application/json" } });
    } });
    sw.request("/data/local-paths.geojson");
    await until(() => asked === 1);
    let synced = false;
    sw.message({ type: "SYNC_DATA" }).then(() => { synced = true; });
    await new Promise((resolve) => setTimeout(resolve, 1500));
    assert.equal(synced, true);
    assert.equal(asked, 2);
  });
});
