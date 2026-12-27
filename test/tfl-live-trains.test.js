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
  const { fetchTrainArrivals } = tfl();
  const answers = [
    async () => { throw new TypeError("offline"); },
    async () => ({ ok: false, json: async () => [] }),
    async () => ({ ok: true, json: async () => { throw new SyntaxError("html"); } }),
    async () => ({ ok: true, json: async () => ({ message: "rate limit" }) }),
  ];
  for (const fetch of answers) assert.equal(await fetchTrainArrivals({ fetch }), null);
  assert.deepEqual(await fetchTrainArrivals({ fetch: async () => ({ ok: true, json: async () => FIXTURE }) }), FIXTURE);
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
    at: NOW,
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
    now: () => world.at,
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
  assert.equal(t.asked[0].url, "https://api.tfl.gov.uk/Line/central,weaver,suffragette/Arrivals");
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
  // Back much later: the answer on hand is too old, so TfL is asked at once.
  t.world.at += 46000;
  t.world.document.visibilityState = "visible";
  await t.emit("visibilitychange");
  assert.equal(t.asked.length, 2);
});

test("back within 45 seconds, the last answer is shown and TfL is asked only when those are over", async () => {
  const t = setup();
  t.poller.start();
  await t.settle();
  const shown = t.heard.at(-1);
  assert.ok(shown.length);
  for (const after of [5000, 20000]) {
    t.poller.stop();
    t.world.at = NOW + after;
    t.poller.start();
    await t.settle();
    assert.deepEqual(t.heard.at(-1), shown);
    assert.equal(t.asked.length, 1);
    assert.deepEqual([...t.timers.values()].map(({ ms }) => ms), [45000 - after]);
  }
  const [[key, timer]] = t.timers;
  t.timers.delete(key);
  timer.run();
  await t.settle();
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
    { id: "a", station: "Leytonstone", seconds: 45, east: false, location: "Left Snaresbrook" },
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

test("a westbound train off the Wanstead branch stays on it at Leytonstone, and is left out when its branch cannot be told", async () => {
  const { W, targetsFor } = await map();
  // As TfL answers: the next station, and in words where the train is now.
  const heard = (vehicleId, stationName, timeToStation, currentLocation) =>
    targetsFor(W, tfl().estimate([{ ...arrival(vehicleId, stationName, timeToStation, undefined, 0), currentLocation }], NOW)).map((t) => t.line);
  assert.deepEqual(heard("w1", "Leytonstone", 60, "Between Wanstead and Leytonstone"), ["wanstead"]);
  assert.deepEqual(heard("m1", "Leytonstone", 60, "Between Snaresbrook and Leytonstone"), ["main"]);
  // Seen coming to Wanstead before, so it is known from then on, also south of the junction.
  assert.deepEqual(heard("w2", "Wanstead", 30, ""), ["wanstead"]);
  assert.deepEqual(heard("w2", "Leytonstone", 60, "Approaching Leytonstone"), ["wanstead"]);
  assert.deepEqual(heard("w2", "Leyton", 60, "Between Leytonstone and Leyton"), ["wanstead"]);
  // Nothing says which way it came: not drawn on the main line by guesswork.
  assert.deepEqual(heard("u1", "Leytonstone", 60, "Approaching Leytonstone"), []);
  assert.deepEqual(heard("u2", "Leytonstone", 60, undefined), []);
  // Standing at the junction, or on the track that both branches share, it can be either.
  assert.deepEqual(heard("u3", "Leytonstone", 0, "At Leytonstone"), ["main"]);
  assert.deepEqual(heard("u4", "Leyton", 60, "Between Leytonstone and Leyton"), ["main"]);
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

// The trains themselves, as trains.js runs them on the real lines, with canvases that take any painting and keep none of it.
async function running() {
  const { engine } = require("../scripts/build-places-map.js");
  const T = require("three");
  const paint = () => new Proxy(function () {}, { get: (_, name) => (name === Symbol.toPrimitive ? () => 0 : name === "data" ? new Uint8ClampedArray(4) : paint()), apply: () => paint(), set: () => true });
  globalThis.document ||= { createElement: () => ({ width: 0, height: 0, getContext: () => paint() }) };
  const [{ buildWorld }, { trains }, { S }] = await Promise.all(["world.js", "trains.js", "settings.js"].map(engine));
  const W = buildWorld();
  const fleet = async () => {
    const it = await trains({ W, scene: new T.Scene(), aniso: 1, night: { value: 0 }, liftAt: () => 0, heightOf: () => 0, turn: async () => {} });
    it.place(() => 1, () => 1);
    const cars = it.running;
    // Where every carriage is after this long, and the furthest any of them went in one step of it.
    const run = (seconds) => {
      let most = 0;
      for (let t = 0; t < seconds; t += 0.05) {
        const was = cars.map((c) => [c.x, c.z]);
        it.drive(0.05);
        it.place(() => 1, () => 1);
        cars.forEach((c, i) => (most = Math.max(most, Math.hypot(c.x - was[i][0], c.z - was[i][1]))));
      }
      return { most, at: cars.map((c) => [c.x, c.z]) };
    };
    return { ...it, cars, run };
  };
  const targets = (share) => W.routes.flatMap((r) => Array.from({ length: r.trains || 0 }, (_, i) => ({ id: `${r.n}-${i}`, line: r.n, dir: i ? -1 : 1, d: r.len * (share + i * 0.3) })));
  return { fleet, targets, pace: 2 * S.trainSpeed * 0.05 };
}
const apart = (a, b) => Math.max(...a.map((p, i) => Math.hypot(p[0] - b[i][0], p[1] - b[i][1])));

test("while the trains are made-up ones they run on from where they are, whatever comes from TfL, and then go to where the real ones are by now at a train's pace", async () => {
  const { fleet, targets, pace } = await running();
  const [ours, alone] = [await fleet(), await fleet()];
  const jump = pace * 1.2 + 0.2;
  for (const it of [ours, alone]) it.steer(targets(0.3));
  const held = ours.run(60).at;
  alone.run(60);
  assert.ok(apart(ours.run(3).at, held) < 1e-6, "a real train stands where it is told to");
  alone.run(3);
  for (const it of [ours, alone]) it.scripted(true);
  ours.steer(targets(0.55));
  for (let n = 0; n < 8; n++) {
    const [a, b] = [ours.run(1), alone.run(1)];
    assert.ok(a.most < jump, `no jump: ${a.most}`);
    assert.ok(apart(a.at, b.at) < 1e-9, "what TfL says meanwhile moves none of them");
  }
  assert.ok(apart(ours.run(1).at, held) > 3, "they run on");
  ours.scripted(false);
  const back = ours.run(90);
  assert.ok(back.most < jump, `at a train's pace: ${back.most}`);
  // where a fleet is that only ever heard the newest
  const fresh = await fleet();
  fresh.steer(targets(0.55));
  const there = fresh.run(90).at;
  // whichever of them took which real one
  const off = Math.max(...back.at.map((p) => Math.min(...there.map((q) => Math.hypot(p[0] - q[0], p[1] - q[1])))));
  assert.ok(off < 0.5, `they are where the real ones are by now: ${off}`);
});

// What a phone shows of one answer from TfL, when its clock reads `ahead` seconds more than TfL's. `date` is the answer's
// Date header, which a browser only has where TfL lets it be read.
async function shownBy(ahead, { date } = {}) {
  const phone = NOW + ahead * 1000;
  const at = (id, naptanId, seconds, ago) => ({
    ...arrival(id, "Loughton", seconds, undefined, ago), lineId: "20", naptanId, towards: "Ealing Broadway",
  });
  const answer = [at("T1", "A", 200, 10), at("T2", "B", 100, 0)];
  let heard = null;
  let arrivals = null;
  const listen = () => {};
  const poller = tfl().poller({
    onTrains: (list) => { heard = list; },
    onArrivals: (got) => { arrivals = got; },
    fetch: async () => ({
      ok: true,
      headers: { get: (name) => (name.toLowerCase() === "date" ? date || null : null) },
      json: async () => structuredClone(answer),
    }),
    now: () => phone,
    setTimeout: () => 1,
    clearTimeout: listen,
    document: { visibilityState: "visible", addEventListener: listen, removeEventListener: listen },
    window: { addEventListener: listen, removeEventListener: listen },
    navigator: { onLine: true },
  });
  poller.start();
  await new Promise((resolve) => setImmediate(resolve));
  poller.stop = () => {};
  const { estimate } = require("../js/tfl-live-buses.js");
  const transit = require("../js/transit.js");
  return {
    map: (heard || []).map(({ id, seconds }) => `${id} ${seconds}`),
    town: require("../js/town-trains.js").board(arrivals || [], "Loughton", phone).trains.map((t) => t.due),
    buses: estimate(arrivals, phone).map(({ id, seconds }) => `${id} ${seconds}`),
    bus: transit.busView(arrivals, { line: "20", id: "T1" }, null, phone).rows.map((r) => r.time),
    stop: transit.stopView(arrivals, { stop: "B" }, phone).rows.map((r) => r.time),
    train: transit.trainView(arrivals, { id: "T1" }, phone).rows.map((r) => r.time),
  };
}

test("a phone whose clock is wrong shows the same trains and buses as one whose clock is right", async () => {
  const right = await shownBy(0);
  assert.deepEqual(right.map, ["T1 190", "T2 100"]);
  assert.deepEqual(right.bus, ["3 min"]);
  for (const ahead of [30, 121, -300]) assert.deepEqual(await shownBy(ahead), right, `${ahead} s ahead`);
});

test("how old a prediction is goes by the Date of TfL's answer where the browser can read it", async () => {
  const date = new Date(NOW + 60000).toUTCString();
  const shown = await shownBy(600, { date });
  assert.deepEqual(shown.map, ["T1 130", "T2 40"]);
  // A minute more, and both are more than two minutes old by TfL's clock.
  assert.deepEqual((await shownBy(0, { date: new Date(NOW + 180000).toUTCString() })).map, []);
});

test("a departures board is counted down by the server's clock, not the phone's", () => {
  const { boardRows } = require("../js/transit.js");
  const phone = NOW + 30000;
  const [row] = boardRows([{ line: "20", minutesAway: 7, expected: new Date(NOW + 390000).toISOString() }], phone, phone, NOW);
  assert.equal(row.time, "7 min");
});

test("a train that is left right at the end of its line, nearer to it than the others turn round, stands there a moment and goes back up the line in no jump", async () => {
  const { fleet, targets, pace } = await running();
  const it = await fleet();
  it.steer(targets(0.3).map((train) => (train.line === "chingford" ? { ...train, d: 2, dir: -1 } : train)));
  const stood = it.run(60).at;
  it.scripted(true);
  const { most } = it.run(2);
  assert.ok(most < pace * 1.2 + 0.2, `it jumps by ${most}`);
  assert.ok(apart(it.run(20).at, stood) > 5, "and it does not stay there");
});

// As TfL's answer for the Weaver and Suffragette lines, cut down to what is read.
const over = (lineId, vehicleId, stationName, timeToStation, destinationName) => ({
  vehicleId, lineId, stationName: `${stationName} Rail Station`, destinationName: `${destinationName} Rail Station`, timeToStation,
  platformName: "Platform 2", direction: "", currentLocation: "", towards: "", timestamp: new Date(NOW).toISOString(),
});
const engines = () => {
  const { engine } = require("../scripts/build-places-map.js");
  return Promise.all(["world.js", "live.js", "buses.js"].map(engine));
};

test("an Overground train is put on its line, going the way its next stops say", async () => {
  const [{ buildWorld }, live] = await engines();
  const W = buildWorld();
  const list = tfl().estimate([
    // Between Highams Park and Wood Street, on its way to London: the stops after, by time.
    over("weaver", "w1", "Wood Street", 45, "London Liverpool Street"),
    over("weaver", "w1", "Walthamstow Central", 165, "London Liverpool Street"),
    // Coming in to where it ends.
    over("weaver", "w2", "Chingford", 30, "Chingford"),
    // TfL's names are not quite the map's.
    over("suffragette", "s1", "Walthamstow Queens Road", 0, "Gospel Oak"),
    over("suffragette", "s1", "Blackhorse Road", 120, "Gospel Oak"),
    over("weaver", "w3", "St James Street (London)", 0, "Chingford"),
    // Another branch of the Weaver line, a station that is not on this land, and a train that is not running yet.
    over("weaver", "enfield", "Bruce Grove", 30, "Enfield Town"),
    over("suffragette", "far", "Wanstead Park", 30, "Woodgrange Park"),
    over("weaver", "later", "Chingford", 20, "London Liverpool Street"),
    over("weaver", "later", "Highams Park", 3000, "London Liverpool Street"),
  ], NOW);
  const targets = new Map(live.targetsFor(W, list).map((t) => [t.id, t]));
  assert.deepEqual([...targets.keys()].sort(), ["s1", "w1", "w2", "w3"]);
  const stop = (name, line) => W.stations.find((s) => s.n === name).dist[line];
  const w1 = targets.get("w1");
  assert.deepEqual([w1.line, w1.dir], ["chingford", 1]);
  assert.ok(w1.d < stop("Wood Street", "chingford") && w1.d > stop("Highams Park", "chingford"));
  assert.equal(targets.get("w2").dir, -1);
  assert.equal(targets.get("w3").dir, -1);
  assert.deepEqual(targets.get("s1"), { id: "s1", line: "barking", dir: -1, d: stop("Walthamstow Queen’s Road", "barking") });
  // A carriage is only ever a train of its own line.
  const at = W.where(W.routes.find((r) => r.n === "barking"), targets.get("s1").d);
  assert.equal(live.trainAt(W, [targets.get("s1")], at, W.routes.find((r) => r.n === "barking")), "s1");
  assert.equal(live.trainAt(W, [targets.get("s1")], at, W.routes.find((r) => r.n === "main")), null);
});

test("a tap anywhere on a drawn train is on it: its ends, its sides and the gaps between carriages", async () => {
  const [, , { busAt, shownAs }] = await engines();
  // 50 pixels to a unit: two carriages that are 200 pixels long and 60 wide, end to end along the screen.
  const screen = (x, y, z) => [x * 50, z * 50 - y * 50];
  const carriages = [0, 4].map((x, key) => shownAs({ key, x, y: 0, z: 0, dx: 1, dz: 0, long: 2, wide: 0.6, high: 1 }, screen));
  const hit = (x, y) => busAt(carriages, x, y, 22, 10);
  const middle = screen(0, 0.5, 0)[1];
  assert.equal(hit(-95, middle), 0);
  assert.equal(hit(-135, middle), 0);
  assert.equal(hit(100, middle), 0);
  assert.equal(hit(295, middle), 1);
  assert.equal(hit(50, middle + 38), 0);
  assert.equal(hit(-145, middle), null);
  assert.equal(hit(50, middle + 45), null);
  // One far off and tiny is still hit with a finger's room round its middle.
  assert.equal(busAt([{ key: "far", a: [0, 0], b: [2, 0], r: 1 }], 1, 20, 22, 10), "far");
});
