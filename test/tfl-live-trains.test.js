"use strict";
// Live Central line trains on the 3D Places map: what is read from TfL, when it is asked for, and where the trains go.
const test = require("node:test");
const assert = require("node:assert/strict");

const NOW = Date.parse("2026-12-28T10:00:00Z");
// As TfL's /Line/central/Arrivals answers, cut down to the fields that are read.
const arrival = (vehicleId, stationName, timeToStation, platformName = "Westbound - Platform 1", ago = 10) => ({
  vehicleId, stationName: `${stationName} Underground Station`, naptanId: "940GZZLULYS", timeToStation, platformName,
  towards: "West Ruislip", direction: "outbound", timestamp: new Date(NOW - ago * 1000).toISOString(),
});
const FIXTURE = [
  arrival("001", "Snaresbrook", 200),
  arrival("001", "Leytonstone", 70),
  arrival("002", "Epping", 30, "Eastbound - Platform 1"),
];

const tfl = () => require("../js/tfl-live-trains.js");

test("each train is put at the next station it is due at, under the name the map uses", () => {
  const list = tfl().estimate(FIXTURE, NOW);
  assert.deepEqual(list.map(({ id, station, seconds, east }) => ({ id, station, seconds, east })), [
    { id: "001", station: "Leytonstone", seconds: 60, east: false },
    { id: "002", station: "Epping", seconds: 20, east: true },
  ]);
});

test("an answer that makes no sense moves no train", () => {
  const { estimate } = tfl();
  for (const bad of [null, undefined, {}, "oops"]) assert.deepEqual(estimate(bad, NOW), []);
  assert.deepEqual(estimate([null, 4, {}, { vehicleId: "1" }, { ...arrival("3", "Epping", 5), timeToStation: "soon" }], NOW), []);
});

test("predictions more than two minutes old are not used", () => {
  assert.deepEqual(tfl().estimate([arrival("001", "Epping", 30, undefined, 121)], NOW), []);
});

test("a request that fails in any way gives nothing", async () => {
  const { fetchCentralArrivals } = tfl();
  const answers = [
    async () => { throw new TypeError("offline"); },
    async () => ({ ok: false, json: async () => [] }),
    async () => ({ ok: true, json: async () => { throw new SyntaxError("html"); } }),
    async () => ({ ok: true, json: async () => ({ message: "rate limit" }) }),
  ];
  for (const fetch of answers) assert.equal(await fetchCentralArrivals({ fetch }), null);
  assert.deepEqual(await fetchCentralArrivals({ fetch: async () => ({ ok: true, json: async () => FIXTURE }) }), FIXTURE);
});

function setup({ onLine = true, saveData = false, visibility = "visible", webdriver = false, answer = FIXTURE } = {}) {
  const heard = [];
  const asked = [];
  const timers = new Map();
  let id = 0;
  const listeners = {};
  const listen = (type, run) => { (listeners[type] ||= new Set()).add(run); };
  const unlisten = (type, run) => { listeners[type]?.delete(run); };
  const world = {
    answer,
    document: { visibilityState: visibility, addEventListener: listen, removeEventListener: unlisten },
    window: { addEventListener: listen, removeEventListener: unlisten },
    navigator: { onLine, webdriver, connection: { saveData } },
  };
  const poller = tfl().poller({
    ...world,
    onTrains: (list) => heard.push(list.map((train) => train.station)),
    fetch: async (url, options) => {
      asked.push({ url, options });
      if (!world.answer) throw new TypeError("no signal");
      return { ok: true, json: async () => world.answer };
    },
    now: () => NOW,
    setTimeout: (run, ms) => { timers.set(++id, { run, ms }); return id; },
    clearTimeout: (key) => timers.delete(key),
  });
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  const emit = async (type) => { for (const run of [...(listeners[type] || [])]) run(); await settle(); };
  const wait = async () => {
    const [key, timer] = [...timers].find(([, t]) => t.ms === 45000) || [];
    if (!key) return false;
    timers.delete(key);
    timer.run();
    await settle();
    return true;
  };
  return { poller, world, heard, asked, settle, emit, wait, timers, listeners };
}

test("while the map is on screen TfL is asked again about every 45 seconds, sending nothing about the reader", async () => {
  const t = setup();
  t.poller.start();
  t.poller.start();
  await t.settle();
  assert.equal(t.asked.length, 1);
  assert.equal(t.asked[0].url, "https://api.tfl.gov.uk/Line/central/Arrivals");
  assert.equal(t.asked[0].options.credentials, "omit");
  assert.equal(t.asked[0].options.referrerPolicy, "no-referrer");
  assert.deepEqual(t.heard, [["Leytonstone", "Epping"]]);
  assert.ok(await t.wait());
  assert.equal(t.asked.length, 2);
});

test("it stops asking when the page is hidden, and starts again when it is back", async () => {
  const t = setup();
  t.poller.start();
  await t.settle();
  t.world.document.visibilityState = "hidden";
  await t.emit("visibilitychange");
  assert.equal(await t.wait(), false);
  assert.deepEqual(t.heard.at(-1), []);
  t.world.document.visibilityState = "visible";
  await t.emit("visibilitychange");
  assert.equal(t.asked.length, 2);
});

test("once the map has gone nothing more is asked, and the pretend trains are back", async () => {
  const t = setup();
  t.poller.start();
  await t.settle();
  t.poller.stop();
  assert.deepEqual(t.heard.at(-1), []);
  assert.equal(await t.wait(), false);
  await t.emit("visibilitychange");
  await t.emit("online");
  assert.equal(t.asked.length, 1);
});

test("an answer that arrives after the map has gone is dropped", async () => {
  const t = setup();
  t.poller.start();
  t.poller.stop();
  await t.settle();
  assert.deepEqual(t.heard, []);
});

test("nothing is asked offline, when saving data, in a hidden page or in an automated browser", async () => {
  for (const options of [{ onLine: false }, { saveData: true }, { visibility: "hidden" }, { webdriver: true }]) {
    const t = setup(options);
    t.poller.start();
    await t.settle();
    assert.equal(t.asked.length, 0, JSON.stringify(options));
  }
  const t = setup({ onLine: false });
  t.poller.start();
  t.world.navigator.onLine = true;
  await t.emit("online");
  assert.equal(t.asked.length, 1);
});

test("when TfL cannot be reached the pretend trains come back, and it is tried again", async () => {
  const t = setup();
  t.poller.start();
  await t.settle();
  t.world.answer = null;
  await t.wait();
  assert.deepEqual(t.heard.at(-1), []);
  assert.ok(await t.wait());
});

// --- on the map --------------------------------------------------------------------------------------------------------
const { engine } = require("../scripts/build-places-map.js");
let made = null;
const map = () => (made ||= Promise.all([engine("world.js"), engine("live.js")]).then(([world, live]) => ({ W: world.buildWorld(), ...live })));
const route = (W, n) => W.routes.find((r) => r.n === n);
const station = (W, n) => W.stations.find((s) => s.n === n);
const train = (W, n, d, dir = 1) => ({ r: route(W, n), d, dir, lane: dir, v: 0, dwell: 0 });

test("a train coming to a station is drawn short of it, on the side it comes from, and at it when it is due", async () => {
  const { W, targetsFor } = await map();
  const at = station(W, "Leytonstone").dist.main;
  const [west, east, due] = targetsFor(W, [
    { id: "a", station: "Leytonstone", seconds: 45, east: false },
    { id: "b", station: "Leytonstone", seconds: 900, east: true },
    { id: "c", station: "Leytonstone", seconds: 0 },
  ]);
  assert.deepEqual([west.line, west.dir, east.dir], ["main", 1, -1]);
  assert.equal(west.d, at - 1.5);
  assert.equal(east.d, at + 3);
  assert.equal(due.d, at);
  // Towards London is up the line, so Epping is at its start.
  assert.ok(station(W, "Epping").dist.main < station(W, "Leyton").dist.main);
});

test("trains on the Wanstead branch run there, and stations off the map are left out", async () => {
  const { W, targetsFor } = await map();
  const list = targetsFor(W, ["Wanstead", "Oxford Circus", "Walthamstow Central"].map((s, i) => ({ id: `${i}`, station: s, seconds: 0 })));
  assert.deepEqual(list.map((t) => t.line), ["wanstead"]);
});

test("each train on the map takes the nearest real one, keeps to it, and pretends again when it has none", async () => {
  const { W, pair } = await map();
  const fleet = [train(W, "main", 10), train(W, "main", 60), train(W, "wanstead", 5)];
  pair(fleet, [{ id: "far", line: "main", d: 58, dir: -1 }, { id: "near", line: "main", d: 12, dir: 1 }]);
  assert.deepEqual(fleet.map((f) => [f.id, f.live, f.dir]), [["near", 12, 1], ["far", 58, -1], [null, null, 1]]);
  pair(fleet, [{ id: "far", line: "main", d: 11, dir: -1 }, { id: "near", line: "main", d: 59, dir: 1 }]);
  assert.deepEqual(fleet.map((f) => [f.id, f.live]), [["near", 59], ["far", 11], [null, null]]);
  pair(fleet, []);
  assert.deepEqual(fleet.map((f) => f.live), [null, null, null]);
});

test("a train goes to its real place no faster than it is allowed, and stays there", async () => {
  const { follow } = await map();
  const f = { d: 10, live: 15 };
  follow(f, 2);
  assert.equal(f.d, 12);
  follow(f, 9);
  assert.equal(f.d, 15);
  f.live = 1;
  follow(f, 4);
  assert.equal(f.d, 11);
});
