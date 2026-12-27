"use strict";
// Made-up trains and buses for preview deploys (?sample=live), so the 3D Places map can be looked at with no service.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const sample = () => require("../js/tfl-sample-arrivals.js");
const trains = require("../js/tfl-live-trains.js");
const buses = require("../js/tfl-live-buses.js");

const NOW = Date.parse("2026-12-25T12:00:00Z");
const preview = (search) => ({ hostname: "deploy-preview-1565--epping-forest.netlify.app", search });
const settle = () => new Promise((resolve) => setImmediate(resolve));

// What a poller is told, and whom it asks, when the page was opened at `location`.
async function told(kind, location) {
  const asked = [];
  const heard = [];
  const listener = { addEventListener() {}, removeEventListener() {} };
  const world = {
    fetch: async (url) => (asked.push(url), { ok: true, json: async () => [] }),
    now: () => NOW,
    setTimeout: () => 1,
    clearTimeout() {},
    document: { ...listener, visibilityState: "visible" },
    window: listener,
    navigator: { onLine: true },
    ...sample().options(kind, location, () => NOW),
  };
  const poller = kind === "trains" ? trains.poller({ ...world, onTrains: (l) => heard.push(l) }) : buses.poller({ ...world, onBuses: (l) => heard.push(l) });
  poller.start();
  await settle();
  poller.stop();
  return { asked, shown: heard[0] || [] };
}

test("on the live site the sample flag does nothing: TfL is asked as before", async () => {
  for (const hostname of ["eppingforestfinds.uk", "www.eppingforestfinds.uk", "localhost", "127.0.0.1", "evil-epping-forest.netlify.app"]) {
    for (const kind of ["trains", "buses"]) {
      const { asked, shown } = await told(kind, { hostname, search: "?sample=live" });
      assert.equal(asked.length, 1, `${hostname} ${kind}`);
      assert.match(asked[0], /^https:\/\/api\.tfl\.gov\.uk\//);
      assert.deepEqual(shown, []);
    }
  }
});

test("on a preview, ?sample=live shows trains and buses without asking TfL", async () => {
  for (const kind of ["trains", "buses"]) {
    const { asked, shown } = await told(kind, preview("?sample=live"));
    assert.deepEqual(asked, []);
    assert.ok(shown.length > 0, kind);
  }
});

test("a preview shows only the kinds that are asked for, and none without the flag", async () => {
  assert.deepEqual((await told("trains", preview("?sample=trains"))).asked, []);
  assert.equal((await told("buses", preview("?sample=trains"))).asked.length, 1);
  assert.deepEqual((await told("buses", preview("?sample=trains,buses"))).asked, []);
  assert.equal((await told("trains", preview(""))).asked.length, 1);
});

test("the sample trains and buses move on between two polls", () => {
  const where = (list) => new Map(list.map((v) => [v.id, `${v.station || v.stop}:${Math.round(v.seconds)}`]));
  for (const [list, read, every] of [[sample().trains, trains.estimate, 45000], [sample().buses, buses.estimate, 60000]]) {
    for (let poll = 0; poll < 40; poll++) {
      const [then, now] = [NOW + poll * every, NOW + (poll + 1) * every].map((t) => where(read(list(t), t)));
      assert.ok(then.size > 0 && then.size === now.size);
      for (const [id, at] of then) assert.notEqual(now.get(id), at, id);
    }
  }
});

test("every sample train and bus is one the map can place", async () => {
  const { engine } = require("../scripts/build-places-map.js");
  const [world, live] = await Promise.all([engine("world.js"), engine("live.js")]);
  const W = world.buildWorld();
  const routes = require("../places-map/data/bus-routes.json").routes;
  const lines = new Set();
  for (let t = NOW; t < NOW + 3600000; t += 45000) {
    const list = trains.estimate(sample().trains(t), t);
    const targets = live.targetsFor(W, list);
    assert.equal(targets.length, list.length);
    for (const target of targets) lines.add(target.line);
    for (const bus of buses.estimate(sample().buses(t), t)) {
      assert.ok(routes[bus.line][bus.way].stops.some(([stop]) => stop === bus.stop), `${bus.line} ${bus.stop}`);
    }
  }
  assert.deepEqual([...lines].sort(), ["barking", "chingford", "main", "wanstead"]);
  assert.deepEqual([...new Set(sample().buses(NOW).map((b) => b.lineId))].sort(), [...buses.ROUTES].sort());
});

// The app's own scripts, in the order app.html loads them, on a page opened at `location` with the 3D forest on screen.
test("on a preview the 3D map is given the sample trains and buses, and still is after the app has moved on from the address", async () => {
  const scripts = ["js/places-town-still.js", "js/tfl-live-trains.js", "js/tfl-live-buses.js", "js/tfl-sample-arrivals.js", "js/places-map.js"];
  const html = fs.readFileSync(path.join(__dirname, "..", "app.html"), "utf8");
  const listener = { addEventListener() {}, removeEventListener() {} };
  const asked = [];
  const context = vm.createContext({
    ...listener,
    location: { ...preview("?sample=live"), pathname: "/places/" },
    document: { ...listener, visibilityState: "visible" },
    navigator: { onLine: true },
    fetch: async (url) => (asked.push(url), { ok: true, json: async () => [] }),
    setTimeout: () => 1,
    clearTimeout() {},
    URLSearchParams,
    AbortController,
    prefersReducedMotion: () => false,
  });
  context.window = context;
  for (const file of scripts.sort((a, b) => html.indexOf(`"${a}"`) - html.indexOf(`"${b}"`))) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, "..", file), "utf8"), context);
  }
  context.location.search = "";
  const heard = { live: [], buses: [] };
  context.map = { live: (list) => heard.live.push(list), buses: (list) => heard.buses.push(list) };
  vm.runInContext('placesMap3d.map = map; placesMap3d.mode = "forest"; placesMapLive();', context);
  await settle();
  assert.deepEqual(asked, []);
  assert.equal(heard.live[0]?.length, 5);
  assert.equal(heard.buses[0]?.length, 20);
});
