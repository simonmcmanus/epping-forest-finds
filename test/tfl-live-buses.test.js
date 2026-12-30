"use strict";
// Live buses on the 3D Places map: the routes they are drawn on, what is read from TfL, when, and where each bus goes.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { engine, layout } = require("../scripts/build-places-map.js");

const DATA = path.join(__dirname, "../places-map/data/bus-routes.json");
const NOW = Date.parse("2026-12-28T10:00:00Z");
const bus = () => require("../js/tfl-live-buses.js");
let made = null;
const map = () => (made ||= engine("buses.js"));

// As TfL's /Line/{ids}/Arrivals answers, cut down to the fields that are read.
const arrival = (vehicleId, naptanId, timeToStation, { lineId = "20", direction = "inbound", ago = 10 } = {}) => ({
  vehicleId, naptanId, lineId, timeToStation, direction, timestamp: new Date(NOW - ago * 1000).toISOString(),
});

test("each bus is put at the next stop it is due at", () => {
  const list = bus().estimate([
    arrival("LX1", "B", 200), arrival("LX1", "A", 70), arrival("LX2", "C", 40, { direction: "outbound" }),
    arrival("LX1", "D", 30, { lineId: "397", direction: "" }),
  ], NOW);
  assert.deepEqual(list, [
    { id: "LX1", line: "20", stop: "A", seconds: 60, way: 0 },
    { id: "LX2", line: "20", stop: "C", seconds: 30, way: 1 },
    { id: "LX1", line: "397", stop: "D", seconds: 20, way: undefined },
  ]);
});

test("an answer that makes no sense, or is more than two minutes old, shows no bus", () => {
  const { estimate } = bus();
  for (const bad of [null, {}, "oops", [null, {}, { vehicleId: "1" }]]) assert.deepEqual(estimate(bad, NOW), []);
  assert.deepEqual(estimate([arrival("LX1", "A", 30, { ago: 121 })], NOW), []);
});

function setup({ onLine = true, connection = { saveData: false, effectiveType: "4g" }, visibility = "visible" } = {}) {
  const asked = [];
  const heard = [];
  const listeners = {};
  const listen = (type, run) => { (listeners[type] ||= new Set()).add(run); };
  const unlisten = (type, run) => { listeners[type]?.delete(run); };
  const world = {
    document: { visibilityState: visibility, addEventListener: listen, removeEventListener: unlisten },
    window: { addEventListener: listen, removeEventListener: unlisten },
    navigator: { onLine, connection },
  };
  Object.assign(world, { at: NOW, down: false, next: null });
  const poller = bus().poller({
    ...world,
    onBuses: (list) => heard.push(list.length),
    fetch: async (url, options) => {
      asked.push({ url, options });
      if (world.down) throw new Error("no answer");
      return { ok: true, json: async () => [arrival("LX1", "A", 300)] };
    },
    now: () => world.at,
    setTimeout: (run, ms) => { if (ms === 60000) world.next = run; return 1; },
    clearTimeout: () => {},
  });
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  const emit = async (type) => { for (const run of [...(listeners[type] || [])]) run(); await settle(); };
  return { poller, world, asked, heard, settle, emit };
}

test("TfL is asked once for all the routes while the map is on screen, sending nothing about the reader", async () => {
  const t = setup();
  t.poller.start();
  await t.settle();
  assert.equal(t.asked.length, 1);
  assert.equal(t.asked[0].url, `https://api.tfl.gov.uk/Line/${bus().ROUTES.join(",")}/Arrivals`);
  assert.equal(t.asked[0].options.credentials, "omit");
  assert.equal(t.asked[0].options.referrerPolicy, "no-referrer");
  assert.deepEqual(t.heard, [1]);
  t.world.document.visibilityState = "hidden";
  await t.emit("visibilitychange");
  assert.deepEqual(t.heard, [1, 0]);
});

// The next time TfL is asked, a minute on.
async function minute(t) {
  t.world.at += 60000;
  const run = t.world.next;
  t.world.next = null;
  run();
  await t.settle();
}

test("a request that fails leaves the buses on the map, and TfL is asked again", async () => {
  const t = setup();
  t.poller.start();
  await t.settle();
  t.world.down = true;
  await minute(t);
  assert.deepEqual(t.heard, [1], "the failed answer took the buses away");
  t.world.down = false;
  await minute(t);
  assert.equal(t.asked.length, 3);
  assert.deepEqual(t.heard, [1, 1]);
});

test("buses are taken off the map once TfL has not answered for two minutes", async () => {
  const t = setup();
  t.poller.start();
  await t.settle();
  t.world.down = true;
  await minute(t);
  await minute(t);
  assert.deepEqual(t.heard, [1, 0]);
});

test("back on the map just after a request has failed, the buses are still there", async () => {
  const t = setup();
  t.poller.start();
  await t.settle();
  t.world.down = true;
  await minute(t);
  t.poller.stop();
  t.world.at += 1000;
  t.poller.start();
  await t.settle();
  assert.equal(t.heard.at(-1), 1);
});

test("nothing is asked offline, when saving data, on a slow connection or in a hidden page", async () => {
  for (const options of [{ onLine: false }, { connection: { saveData: true } }, { connection: { effectiveType: "3g" } }, { visibility: "hidden" }]) {
    const t = setup(options);
    t.poller.start();
    await t.settle();
    assert.equal(t.asked.length, 0, JSON.stringify(options));
  }
});

test("the routes that are asked about are the ones the map has lines for, and their lines are small", () => {
  const text = fs.readFileSync(DATA, "utf8");
  assert.deepEqual(bus().ROUTES, JSON.parse(text).order);
  assert.ok(Buffer.byteLength(text) < 150 * 1024, `${Buffer.byteLength(text)} bytes`);
});

test("every route line is on the land of the town that carries it, where a bus can be drawn", async () => {
  const [{ ROUTES }, { towns }] = await Promise.all([map(), layout()]);
  // A stretch rises with its town, so it must be on that town's own land, or no more than 55 m past its border.
  const offBy = (poly, [x, y]) => {
    let inside = false, least = Infinity;
    for (let i = 0, j = poly.length - 2; i < poly.length; j = i, i += 2) {
      const [a, b, c, d] = [poly[i], poly[i + 1], poly[j], poly[j + 1]];
      if (b > y !== d > y && x < ((c - a) * (y - b)) / (d - b) + a) inside = !inside;
      const u = Math.max(0, Math.min(1, ((x - a) * (c - a) + (y - b) * (d - b)) / ((c - a) ** 2 + (d - b) ** 2 || 1)));
      least = Math.min(least, Math.hypot(x - a - u * (c - a), y - b - u * (d - b)));
    }
    return inside ? 0 : least;
  };
  const off = [];
  for (const route of ROUTES) {
    assert.ok(route.pieces.length, `${route.line} has no line`);
    assert.ok(route.stops.every((s, i) => !i || s.d >= route.stops[i - 1].d), `${route.line} has stops out of order`);
    for (const { town, points } of route.pieces) {
      const { poly } = towns.find((t) => t.slug === town);
      for (const [x, y] of points) if (offBy(poly, [x, y]) > 0.5) off.push([route.line, town, x, y]);
    }
  }
  assert.deepEqual(off.slice(0, 5), []);
});

test("no route line cuts straight across the streets", async () => {
  const { ROUTES } = await map();
  // The longest straight run of road on any of them is under a kilometre (9 map units).
  const long = ROUTES.flatMap((route) => route.pieces.flatMap(({ points }) =>
    points.slice(1).map((p, i) => [route.line, Math.round(Math.hypot(p[0] - points[i][0], p[1] - points[i][1]))]).filter(([, l]) => l > 9)));
  assert.deepEqual(long.slice(0, 5), []);
});

// A way and two of its stops that are both on its drawn line.
async function ride() {
  const m = await map();
  for (const route of m.ROUTES)
    for (let i = 1; i < route.stops.length; i++) {
      const [a, b] = [route.stops[i - 1], route.stops[i]];
      if (b.d - a.d > 2 && m.where(route, a.d) && m.where(route, b.d)) return { m, route, a, b };
    }
  throw new Error("no stretch of any route is drawn");
}

// A stop far enough along its way that a bus a quarter of an hour from it has not reached the start of the way.
async function farStop() {
  const m = await map();
  for (const route of m.ROUTES)
    for (let i = 1; i < route.stops.length; i++) {
      const [a, b] = [route.stops[i - 1], route.stops[i]];
      if (b.d > 960 * m.SPEED && b.d - a.d < 800 * m.SPEED) return { m, route, a, b, list: (seconds) => m.busTargets([{ id: "LX1", line: route.line, stop: b.stop, seconds, way: route.way }]) };
    }
  throw new Error("no route is long enough");
}

test("a bus a long way from its stop is not parked at the one before: it moves from one reading to the next", async () => {
  const { m, list } = await farStop();
  assert.ok(Math.abs(m.along(list(840)[0]) - m.along(list(900)[0]) - 60 * m.SPEED) < 1e-9);
  const fleet = new Map();
  m.steer(fleet, list(900));
  const [one] = fleet.values();
  const start = one.d;
  for (let i = 0; i < 600; i++) m.drive(fleet, 0.1);
  assert.ok(Math.abs(one.d - start - 60 * m.SPEED) < 0.01, `${one.d - start}`);
});

test("a bus is drawn as far back from the stop it is due at as it has still to go, and never before the start of its way", async () => {
  const { m, route, a, b, list } = await farStop();
  assert.equal(m.along(list(0)[0]), b.d);
  assert.ok(Math.abs(m.along(list(20)[0]) - (b.d - 20 * m.SPEED)) < 1e-9);
  const long = m.along(list(900)[0]);
  assert.ok(long < a.d, "further back than the stop before");
  assert.ok(Math.abs(long - (b.d - 900 * m.SPEED)) < 1e-9);
  assert.equal(m.along(list(1e6)[0]), 0);
  assert.deepEqual(m.busTargets([{ id: "x", line: "999", stop: b.stop, seconds: 1 }, { id: "y", line: route.line, stop: "nowhere", seconds: 1 }]), []);
});

test("a bus too far from its stop for its route to show it is still drawn, waiting at the start of the route", async () => {
  const { m, route, b } = await ride();
  assert.ok(b.d < 1500 * m.SPEED, "a route that is short before this stop");
  const fleet = new Map();
  m.steer(fleet, m.busTargets([{ id: "LX1", line: route.line, stop: b.stop, seconds: 1500, way: route.way }]));
  assert.deepEqual([...fleet.values()].map((bus) => bus.d), [0]);
});

test("between answers a bus creeps on smoothly, waits when it is ahead of itself, and fades once TfL drops it", async () => {
  const { m, route, b } = await ride();
  const list = (seconds) => m.busTargets([{ id: "LX1", line: route.line, stop: b.stop, seconds, way: route.way }]);
  const fleet = new Map();
  m.steer(fleet, list(30));
  const [one] = fleet.values();
  const start = one.d;
  for (let i = 0; i < 100; i++) m.drive(fleet, 0.1);
  assert.ok(Math.abs(one.d - start - 10 * m.SPEED) < 0.01, `${one.d - start}`);
  // A later answer that puts it a little further back does not make it reverse.
  const held = one.d;
  m.steer(fleet, list(30));
  m.drive(fleet, 0.1);
  assert.equal(one.d, held);
  m.steer(fleet, []);
  assert.equal(fleet.size, 1, "fading, not blinked out");
  m.drive(fleet, m.FADE);
  assert.equal(fleet.size, 0);
});

test("an overdue bus carries on at its usual pace, no further than the last stop of its way", async () => {
  const { m, route, b } = await ride();
  const list = (seconds) => m.busTargets([{ id: "LX1", line: route.line, stop: b.stop, seconds, way: route.way }]);
  const fleet = new Map();
  m.steer(fleet, list(0));
  const [one] = fleet.values();
  for (let i = 0; i < 100; i++) m.drive(fleet, 0.1);
  const end = route.stops.at(-1).d;
  assert.ok(Math.abs(one.d - Math.min(end, b.d + 10 * m.SPEED)) < 0.01, `${one.d - b.d}`);
  for (let i = 0; i < 100; i++) m.drive(fleet, 60);
  assert.equal(fleet.size, 1);
  assert.equal(one.d, end);
});

test("an arrival that TfL's answer says is well past is passed over for the bus's next stop", () => {
  const { estimate } = bus();
  assert.deepEqual(estimate([arrival("LX1", "A", 30, { ago: 90 }), arrival("LX1", "B", 150, { ago: 90 })], NOW),
    [{ id: "LX1", line: "20", stop: "B", seconds: 60, way: 0 }]);
  assert.deepEqual(estimate([arrival("LX1", "A", 30, { ago: 90 })], NOW), []);
});

test("a picked bus shows the rest of its route, from where it is now to its last stop", async () => {
  const { m, route, a } = await ride();
  const end = route.stops.at(-1).d;
  const stretch = m.ahead(route, a.d + 0.5);
  const points = stretch.flatMap((piece) => piece.points);
  assert.ok(stretch.length > 0);
  assert.deepEqual(points[0].slice(0, 2), m.where(route, a.d + 0.5).slice(0, 2));
  assert.ok(points.every(([, , at]) => at >= a.d + 0.5 - 1e-9 && at <= end + 1e-9), "nothing behind the bus, nothing past the last stop");
  // Every drawn part of the way between the bus and the last stop is in it.
  const drawn = route.pieces.filter(({ points: p }) => p.at(-1)[2] > a.d + 0.5 && p[0][2] < end);
  assert.equal(stretch.length, drawn.length);
  assert.ok(Math.abs(points.at(-1)[2] - Math.min(end, drawn.at(-1).points.at(-1)[2])) < 1e-9);
  assert.deepEqual(m.ahead(route, end), []);
});

test("a tap on a bus picks that bus, the nearest of two, and a tap on open ground picks none", async () => {
  const m = await map();
  const buses = [{ key: "20:LX1", at: [100, 100] }, { key: "20:LX2", at: [112, 100] }];
  assert.equal(m.busAt(buses, 99, 103, 20), "20:LX1");
  assert.equal(m.busAt(buses, 110, 100, 20), "20:LX2");
  assert.equal(m.busAt(buses, 300, 300, 20), null);
  assert.equal(m.busAt([], 100, 100, 20), null);
});

test("a second tap on the picked bus, or a tap elsewhere, clears its route", async () => {
  const m = await map();
  assert.equal(m.picking(null, "20:LX1"), "20:LX1");
  assert.equal(m.picking("20:LX1", "20:LX2"), "20:LX2");
  assert.equal(m.picking("20:LX1", "20:LX1"), null);
  assert.equal(m.picking("20:LX1", null), null);
});

// Loughton station as the map has it: its real place, the line it stands beside, and its building as large as it is drawn,
// from its own painting's shape, pushed clear of the rails as map.js pushes it.
async function loughton(big) {
  const [m, { shapes }, { lines, clear, away }, { marks }] = await Promise.all([map(), engine("shapes.js"), engine("beside.js"), layout()]);
  const W = shapes();
  const mark = W.marks.find((k) => k.id === "station-loughton");
  const line = lines(W, mark.p).find((l) => l.n === mark.along);
  const picture = require("../scripts/lib/webp-size.js")(fs.readFileSync(path.join(__dirname, "../data/places-map/station-loughton.webp")));
  const half = (marks[mark.id][2] * (picture.width / picture.height) * big) / 2;
  const foot = [1, 0];
  const q = clear([line], mark.p, foot, half, 0.45, big);
  return { m, building: { q, foot, half, off: line.off, rails: -away(line, ...q) }, line };
}

test("a live bus at Loughton station waits behind the building, never between it and the tracks, and gets there smoothly", async () => {
  for (const big of [0.35, 0.7, 1.2]) {
    const { m, building } = await loughton(big);
    const { q, foot, half, off } = building;
    const reach = [0.5 * big, 0.5 * big];
    const across = (p) => (p[0] - q[0]) * off[0] + (p[1] - q[1]) * off[1];
    const along = (p) => (p[1] - q[1]) * off[0] - (p[0] - q[0]) * off[1];
    const wide = Math.abs(foot[1] * off[0] - foot[0] * off[1]) * half;
    let near = 0;
    for (const route of m.ROUTES) {
      let last = null;
      for (let d = 0; d <= route.stops.at(-1).d; d += 0.05) {
        const at = m.where(route, d);
        if (!at) { last = null; continue; }
        const drawn = m.behind(at, building, reach);
        if (Math.abs(along(at)) <= wide && across(at) > building.rails - 1) {
          near++;
          assert.ok(across(drawn) >= -1e-9, `${route.line} is on the track side of the station at ${d.toFixed(2)}, ${across(drawn).toFixed(2)}`);
        }
        if (last) assert.ok(Math.hypot(drawn[0] - last[0], drawn[1] - last[1]) < 0.5, `${route.line} jumps at ${d.toFixed(2)}`);
        last = drawn;
      }
    }
    assert.ok(near > 0, `no route comes by the station building at size ${big}`);
  }
});

test("a bus away from the station building stays on its road", async () => {
  const { m, building } = await loughton(0.7);
  const [x, y] = building.q;
  for (const p of [[x + 30, y + 30], [x - building.off[0] * 20, y - building.off[1] * 20], [x + building.off[0] * 15, y + building.off[1] * 15]])
    assert.deepEqual(m.behind(p, building, [0.5, 0.5]), p);
});

test("a bus that goes off the edge of the land is whole until its nose is there and fades as it crosses it", async () => {
  const m = await map();
  let seen = 0;
  for (const route of m.ROUTES) {
    const last = route.stops[route.stops.length - 1].d;
    const end = Math.max(...route.pieces.map(({ points }) => points[points.length - 1][2]));
    if (end > last - 0.3) continue;
    for (const long of [0.2, 0.6]) {
      const at = (inside) => m.crossing(route, end - inside * long, long);
      assert.equal(at(1).there, 1, `${route.line}: inside`);
      assert.ok(Math.abs(at(-0.35).there - 0.5) < 0.01, `${route.line}: half way ${at(-0.35).there}`);
      assert.equal(at(-1.05), null, `${route.line}: past`);
      // It goes on the way it was going.
      assert.ok(Math.abs(Math.hypot(at(-0.5).at[0] - at(0).at[0], at(-0.5).at[1] - at(0).at[1]) - 0.5 * long) < 1e-6, route.line);
      seen++;
    }
  }
  assert.ok(seen > 4, `${seen}`);
});

// The buses' drawing, run here: what is added to the land, and which of its lines are showing.
test("no bus route is drawn over the map until a bus is picked, and then only the way that bus has still to go", async (t) => {
  const [{ busfleet }, m, { towns }] = await Promise.all([engine("busfleet.js"), map(), layout()]);
  const context = new Proxy({}, { get: () => () => {}, set: () => true });
  globalThis.document = { createElement: () => ({ getContext: () => context }), dispatchEvent() {} };
  t.after(() => delete globalThis.document);
  const lines = [];
  const groups = towns.map(() => ({ add: (mesh) => lines.push(mesh) }));
  const W = { towns: towns.map((town, i) => ({ ...town, i })), routes: [] };
  const fleet = busfleet({ scene: { add() {} }, W, groups, aniso: 1, night: { value: 0 }, heightOf: () => 0 });
  const frame = () => fleet.place(1, () => 1, 1, 1, 10, []);
  const drawn = () => lines.filter((mesh) => mesh.visible && mesh.geometry.attributes.position?.count > 0);
  const { route, b } = await ride();
  fleet.steer([0, 1].map((i) => ({ id: `LX${i}`, line: route.line, stop: b.stop, seconds: 30 + i, way: route.way })));
  frame();
  assert.equal(fleet.running.length, 2, "both buses are there");
  assert.equal(drawn().length, 0, "lines with no bus picked");
  const key = `${route.line}:LX0`;
  fleet.pick(key);
  frame();
  // Every line now showing runs along the picked bus's own route.
  const own = m.ROUTES.find((r) => r.line === route.line && r.way === route.way).pieces.flatMap((piece) => piece.points);
  assert.ok(drawn().length > 0, "the picked bus has no line");
  for (const mesh of drawn()) {
    const at = mesh.geometry.attributes.position;
    for (let i = 0; i < at.count; i++) {
      const [x, z] = [at.getX(i), at.getZ(i)];
      const near = own.some((p, j) => {
        if (!j) return false;
        const [ax, ay] = own[j - 1];
        const [dx, dy] = [p[0] - ax, p[1] - ay];
        const u = Math.max(0, Math.min(1, ((x - ax) * dx + (z - ay) * dy) / (dx * dx + dy * dy || 1)));
        return Math.hypot(x - ax - u * dx, z - ay - u * dy) < 0.01;
      });
      assert.ok(near, `a line off the picked bus's route at ${x}, ${z}`);
    }
  }
  fleet.pick(key);
  frame();
  assert.equal(drawn().length, 0, "lines left after the bus was let go");
});

// The buses' drawing with no line or land to look at: only which buses are drawn, where and how big.
async function drawing(t) {
  const [{ busfleet }, m, { towns }] = await Promise.all([engine("busfleet.js"), map(), layout()]);
  const context = new Proxy({}, { get: () => () => {}, set: () => true });
  const heard = [];
  globalThis.document = { createElement: () => ({ getContext: () => context }), dispatchEvent: (event) => heard.push(event.detail) };
  t.after(() => delete globalThis.document);
  const lines = [];
  const groups = towns.map(() => ({ add: (mesh) => lines.push(mesh) }));
  const fleet = busfleet({ scene: { add() {} }, W: { towns: towns.map((town, i) => ({ ...town, i })), routes: [] }, groups, aniso: 1, night: { value: 0 }, heightOf: () => 0 });
  const frame = () => { fleet.place(1, () => 1, 1, 1, 10, []); return fleet.running; };
  const run = (seconds) => { for (let i = 0; i < seconds * 10; i++) fleet.drive(0.1); return frame(); };
  return { m, fleet, frame, run, heard, lines };
}

// A stop with a clear stretch of drawn road after it.
async function onward(seconds) {
  const m = await map();
  for (const route of m.ROUTES)
    for (const stop of route.stops) {
      const [p, q] = [m.where(route, stop.d), m.where(route, stop.d + seconds * m.SPEED)];
      if (p && q && stop.d + seconds * m.SPEED < route.stops.at(-1).d && Math.hypot(q[0] - p[0], q[1] - p[1]) > 1.5) return { route, stop, p, q };
    }
  throw new Error("no stretch of any route is long enough");
}

test("a bus 40 seconds past its due time is still drawn, and has moved on from its stop along its route", async (t) => {
  const { fleet, frame, run } = await drawing(t);
  const { route, stop, p, q } = await onward(40);
  fleet.steer([{ id: "LX1", line: route.line, stop: stop.stop, seconds: 0, way: route.way }]);
  assert.equal(frame().length, 1);
  const [one] = run(40);
  assert.ok(one, "the overdue bus was taken off the map");
  const from = (at) => Math.hypot(one.x - at[0], one.z - at[1]);
  assert.ok(from(p) > 1, `still at its stop, ${from(p)}`);
  assert.ok(from(q) < 0.5, `off its route, ${from(q)}`);
});

test("a bus that a new answer no longer lists fades away over a second or two", async (t) => {
  const { fleet, frame, run } = await drawing(t);
  const { route, stop } = await onward(40);
  const answer = [{ id: "LX1", line: route.line, stop: stop.stop, seconds: 30, way: route.way }];
  fleet.steer(answer);
  frame();
  const [{ middle }] = run(2);
  fleet.steer([]);
  const [fading] = run(0.7);
  assert.ok(fading, "it blinked out");
  assert.ok(fading.middle < middle * 0.7, "it is drawn smaller as it goes");
  assert.equal(run(1).length, 0);
  // Listed again before it has gone, it is whole again.
  fleet.steer(answer);
  frame();
  fleet.steer([]);
  run(0.7);
  fleet.steer(answer);
  assert.equal(run(2)[0].middle, middle);
});

test("buses spring up from the road one shortly after the other as they come onto the map, with a bounce, and not again while they are in view", async (t) => {
  const { fleet } = await drawing(t);
  const { route, stop } = await onward(40);
  const frame = (seen) => { fleet.place(1, () => 1, 1, 1, 10, [], () => seen); return fleet.running.map((b) => b.middle); };
  const film = (seconds, seen) => Array.from({ length: seconds * 50 }, () => { fleet.drive(0.02); return frame(seen); });
  const answer = [0, 1].map((i) => ({ id: `LX${i}`, line: route.line, stop: stop.stop, seconds: 5 + i * 5, way: route.way }));
  fleet.steer(answer);
  assert.deepEqual(film(1, false).at(-1), [0, 0], "not before they are in view");
  frame(true);
  const both = film(3, true);
  const [one, two] = [both.map((all) => all[0]), both.map((all) => all[1])];
  const full = one.at(-1);
  for (const bus of [one, two]) {
    assert.ok(bus[0] < full * 0.1 && bus.at(-1) === full, "from nothing to all of it");
    assert.ok(Math.max(...bus) > full * 1.15 && Math.min(...bus.slice(bus.indexOf(Math.max(...bus)))) < full * 0.97, "over its size and back under it");
  }
  const up = (bus) => bus.findIndex((v) => v > full / 2);
  assert.ok(up(two) - up(one) >= 4, `one after the other: ${up(one)}, ${up(two)}`);
  // The next answer, and a camera that moves a little, leave them as they are.
  fleet.steer(answer);
  assert.ok([...film(0.5, null), ...film(0.5, true)].flat().every((v) => v === full));
  film(0.1, false);
  assert.ok(film(0.02, true).flat().every((v) => v < full * 0.1), "up again once they have been out of view");
});

test("with reduced motion a bus is there at once, as large as it will be", async (t) => {
  const { fleet, frame } = await drawing(t);
  const { route, stop } = await onward(40);
  globalThis.matchMedia = () => ({ matches: true });
  t.after(() => delete globalThis.matchMedia);
  fleet.steer([{ id: "LX1", line: route.line, stop: stop.stop, seconds: 30, way: route.way }]);
  const [{ middle }] = frame();
  assert.ok(middle > 0);
  assert.equal(frame()[0].middle, middle);
});

test("with reduced motion a bus that TfL drops is gone at once", async (t) => {
  const { fleet, frame } = await drawing(t);
  const { route, stop } = await onward(40);
  globalThis.matchMedia = () => ({ matches: true });
  t.after(() => delete globalThis.matchMedia);
  fleet.steer([{ id: "LX1", line: route.line, stop: stop.stop, seconds: 30, way: route.way }]);
  frame();
  fleet.steer([]);
  assert.equal(frame().length, 0);
});

test("a picked bus stays picked while overdue and while fading, and its route goes when it has", async (t) => {
  const { fleet, frame, run, heard, lines } = await drawing(t);
  const { route, stop } = await onward(40);
  const drawn = () => lines.filter((mesh) => mesh.visible && mesh.geometry.attributes.position?.count > 0);
  const key = `${route.line}:LX1`;
  fleet.steer([{ id: "LX1", line: route.line, stop: stop.stop, seconds: 5, way: route.way }]);
  fleet.pick(key);
  run(30);
  assert.equal(fleet.picked, key);
  assert.deepEqual(heard.map(Boolean), [true]);
  fleet.steer([]);
  run(0.5);
  assert.equal(fleet.picked, key, "let go while still on the map");
  assert.ok(drawn().length > 0);
  run(1.5);
  frame();
  assert.equal(fleet.picked, null);
  assert.deepEqual(heard.map(Boolean), [true, false]);
  assert.deepEqual([heard[0].line, heard[0].id], [route.line, "LX1"]);
  assert.equal(drawn().length, 0, "its route is left on the map");
});

test("every stop on every route has a name to be listed by", () => {
  const { routes, names = {} } = JSON.parse(fs.readFileSync(DATA, "utf8"));
  const nameless = Object.values(routes).flatMap((ways) => ways.flatMap((way) => way.stops.map(([id]) => id))).filter((id) => !names[id]);
  assert.deepEqual(nameless.slice(0, 5), []);
});

test("a live bus waits behind all of a station building that stands as a 3D shape, which goes further from the line than a flat one", async () => {
  const { m, building } = await loughton(0.7);
  const { q, off } = building;
  const at = [q[0] + off[0] * 0.1, q[1] + off[1] * 0.1];
  const across = (p) => (p[0] - q[0]) * off[0] + (p[1] - q[1]) * off[1];
  const drawn = m.behind(at, { ...building, reach: 2 }, [0.3, 0.3]);
  assert.ok(across(drawn) >= 2.3 - 1e-9, `${across(drawn).toFixed(2)} from the middle of the building`);
});

test("a tapped bus is found by its own predictions: the next stop it is due at, and where that stop is", async () => {
  const { find } = require("../js/tfl-live-buses.js");
  const asked = [];
  const get = async (url) => {
    asked.push(url);
    const json = url.includes("/StopPoint/") ? { lon: 0.1, lat: 51.7 } : [
      { vehicleId: "Z9", lineId: "66", naptanId: "B", stationName: "Later", timeToStation: 300 },
      { vehicleId: "Z9", lineId: "66", naptanId: "A", stationName: "Next", timeToStation: 60 },
      { vehicleId: "Z9", lineId: "70", naptanId: "C", stationName: "Another route", timeToStation: 10 },
    ];
    return { ok: true, json: async () => json };
  };
  const found = await find({ line: "66", id: "Z9" }, get);
  assert.deepEqual(found.next, { name: "Next", seconds: 60 });
  assert.deepEqual(found.geo, [0.1, 51.7]);
  assert.equal(found.arrivals.length, 2);
  assert.match(asked[1], /\/StopPoint\/A$/);
});
