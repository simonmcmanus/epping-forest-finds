"use strict";
// The homepage's stop at Leytonstone station: which buses it has, what its board says of TfL's answers, when it asks, and that no bus is ever made up.
const test = require("node:test");
const assert = require("node:assert/strict");
const { engine, layout } = require("../scripts/build-places-map.js");
const DATA = require("../places-map/data/station-buses.json");
// What TfL answered on 28 December 2026, a little after seven, for each stop: only the fields that are read, and with numbers in place of the vehicles' own.
const REAL = require("./fixtures/leytonstone-arrivals.json");

const NOW = Date.parse("2026-12-28T07:05:38Z");
const HERE = [-16.63, 71.68];
const SETS_OFF = "490000137T";
let made = null;
const map = () => (made ||= engine('export * from "./story/station.js"; export * from "./buses.js"; export { default as read } from "../../js/tfl-live-buses.js";', { home: true }));

test("every day route that calls at the station is there both ways, on the land round it and no further", async () => {
  const { ROUTES, where } = await map();
  assert.deepEqual(DATA.order, ["66", "145", "257", "339", "w12", "w13", "w15", "w16", "w19"]);
  for (const line of DATA.order) assert.deepEqual(ROUTES.filter((r) => r.line === line).map((r) => r.way), [0, 1], line);
  for (const stop of DATA.stops) assert.ok(ROUTES.some((r) => r.stops.some((s) => s.stop === stop)), stop);
  for (const route of ROUTES) {
    const points = route.pieces.flatMap((p) => p.points);
    assert.ok(points.every(([x, y]) => Math.hypot(x - HERE[0], y - HERE[1]) < 19), route.line);
    // every bus of that way is seen near the station
    assert.ok(route.stops.some(({ d }) => { const at = where(route, d); return at && Math.hypot(at[0] - HERE[0], at[1] - HERE[1]) < 3; }), `${route.line} ${route.way}`);
  }
});

test("the board has the real trains and buses in the order they leave, and none that ends its way there", async () => {
  const { board } = await map();
  const rows = board(Object.values(REAL).flat(), NOW);
  assert.deepEqual(rows.slice(0, 5), [
    { kind: "tube", line: "Central", to: "Hainault", seconds: 61 },
    { kind: "bus", line: "W15", to: "North Walthamstow", seconds: 75 },
    { kind: "bus", line: "W15", to: "Hackney", seconds: 176 },
    { kind: "tube", line: "Central", to: "Ealing Broadway", seconds: 241 },
    { kind: "bus", line: "257", to: "Stratford", seconds: 404 },
  ]);
  assert.ok(rows.every((r, i) => !i || r.seconds >= rows[i - 1].seconds));
  assert.ok(rows.some((r) => r.to === "Epping") && !rows.some((r) => /^Leytonstone/.test(r.to)));
  assert.deepEqual(board(Object.values(REAL).flat(), NOW + 180_000), [], "three minutes later the same answer says nothing");
});

test("a bus that has called at its stop and is on no list any more drives on, one that ends there does not, and one that was still far away goes", async () => {
  const { onward } = await map();
  const last = DATA.routes["66"][1].stops.at(-1)[0];
  const before = [
    { id: "a", line: "145", stop: SETS_OFF, seconds: 20, way: 0 }, { id: "b", line: "66", stop: last, seconds: 20, way: 1 },
    { id: "c", line: "257", stop: "490000137W", seconds: 400, way: 0 }, { id: "d", line: "66", stop: SETS_OFF, seconds: 25, way: 0 },
  ];
  const now = [{ id: "d", line: "66", stop: "490007490N", seconds: 40, way: 0 }];
  assert.deepEqual(onward(now, before, 30), [now[0], { id: "a", line: "145", stop: SETS_OFF, seconds: -10, way: 0 }]);
});

test("a bus that is due at a stop further on, and at the station no more, is past the station, however long TfL gives it from there", async () => {
  const { past, busTargets, along, SPEED } = await map();
  const way = DATA.routes["257"][0].stops;
  const [here, there] = ["490000137W", "490009141S"].map((id) => way.find(([stop]) => stop === id)[1] / 10);
  const at = (bus) => along(busTargets([past({ id: "a", line: "257", way: 0, ...bus })])[0]);
  assert.ok(Math.abs(at({ stop: "490009141S", seconds: 900 }) - here) < 1e-6);
  assert.ok(Math.abs(at({ stop: "490009141S", seconds: 20 }) - (there - 20 * SPEED)) < 1e-6, "one nearer to it is where its time says");
  assert.ok(Math.abs(at({ stop: "490000137W", seconds: 100 }) - (here - 100 * SPEED)) < 1e-6, "and so is one that has yet to come to the station");
});

test("beside the train that waits a bus is clear of it and seen whole, on its own side, and those of one street stay in their order", async () => {
  const { berth } = await map();
  const train = { at: [0, 0], line: [1, 0], half: 1.9, tall: 0.45, bed: 0.35, eye: [0, 1], slant: 0.9 };
  const [side, long] = [0.2, 0.6];
  const to = (x, y) => berth([x, y], train, side, long);
  const near = [0.05, 0.4, 0.9, 1.6, 2.5, 4, 6];
  for (const way of [1, -1]) {
    const far = near.map((y) => to(0.5, y * way)[1] * way);
    assert.ok(far[0] > 1.6 * 0.35 + 2 * side + 0.4, `clear of the tracks and of what hides behind: ${far[0]}`);
    far.slice(1).forEach((y, i) => assert.ok(y - far[i] > (near[i + 1] - near[i]) * 0.5, "one behind the other"));
    assert.equal(far.at(-1), 6, "further off nothing is moved");
  }
  assert.deepEqual(to(3, 0.2), [3, 0.2], "past its ends neither");
  for (let x = 0, was = to(0, 0.3); x < 4; x += 0.05) { const next = to(x, 0.3); assert.ok(Math.hypot(next[0] - was[0], next[1] - was[1]) < 0.25, "and it does not jump"); was = next; }
  assert.deepEqual(berth([1, 0.1], null, side, long), [1, 0.1]);
});

test("a bus that has not set out yet is nowhere on the road, and none is drawn in another", async () => {
  const { under, queued, busTargets, along, where } = await map();
  assert.equal(under({ line: "145", stop: SETS_OFF, seconds: 900, way: 0 }), false);
  assert.equal(under({ line: "257", stop: "490000137W", seconds: 60, way: 0 }), true);
  const list = queued([10, 14, 18].map((seconds, i) => ({ id: `${i}`, line: ["257", "w13", "257"][i], stop: "490000137W", seconds, way: 0 })));
  assert.equal(list.length, 3);
  assert.equal(list[0].seconds, 10, "the first is where TfL has it");
  const spots = busTargets(list).map((t) => where(t.route, along(t)));
  for (const [i, a] of spots.entries()) for (const b of spots.slice(i + 1)) assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1]) > 1.4);
});

test("a bus on a street beside the railway keeps clear of the tracks on its own side, and one that crosses them is not moved", async () => {
  const { kerbs } = await map();
  const drive = kerbs([[[0, 0], [10, 0]]]);
  const [bed, half] = [1.6 * 0.4, 0.3];
  for (const side of [1, -1]) {
    const [x, y] = drive([5, 0.2 * side], [1, 0], 0.4, half);
    assert.ok(Math.abs(x - 5) < 1e-9 && Math.abs(y - side * (bed + half)) < 1e-9, `${side}`);
  }
  assert.deepEqual(drive([5, 0.2], [0, 1], 0.4, half), [5, 0.2]);
  assert.deepEqual(drive([5, 2], [1, 0], 0.4, half), [5, 2]);
});

// The buses' drawing, run here: `sizes()` is how long each bus is as it is drawn now, `whole` how long one is that is all there.
async function drawnBuses(t) {
  const [{ busfleet }, { towns }] = await Promise.all([engine("busfleet.js", { home: true }), layout()]);
  const context = new Proxy({}, { get: () => () => {}, set: () => true });
  globalThis.document = { createElement: () => ({ getContext: () => context }), dispatchEvent() {} };
  t.after(() => delete globalThis.document);
  const fleet = busfleet({ scene: { add() {} }, W: { towns: towns.map((town, i) => ({ ...town, i })), routes: [] }, groups: towns.map(() => ({ add() {} })), aniso: 1, night: { value: 0 }, heightOf: () => 0 });
  let sees = true;
  const frame = (dt, halted) => { fleet.drive(dt, halted); fleet.place(1, () => 1, 1, 1, 10, [], () => sees); };
  const sizes = () => fleet.running.map((b) => +(b.long * 2).toFixed(3));
  const at = () => fleet.running.map((b) => [b.x, b.z]);
  return { fleet, frame, sizes, at, look: (v) => { sees = v; }, list: [40, 90].map((seconds, i) => ({ id: `${i}`, line: "257", stop: "490000137W", seconds, way: 0 })), whole: [1.9, 1.9] };
}

test("while the movement is stopped the buses are there at once and whole, stand still, and go on from there with no jump in size", async (t) => {
  const { fleet, frame, sizes, at, look, list, whole } = await drawnBuses(t);
  look(false);
  fleet.steer(list);
  frame(0, true);
  assert.deepEqual(sizes(), [0, 0], "not while the camera is still on its way");
  look(true);
  frame(0, true);
  assert.deepEqual(sizes(), whole, "in the first frame, as no other may follow");
  const stand = at();
  for (let i = 0; i < 5; i++) frame(0, true);
  assert.deepEqual([sizes(), at()], [whole, stand]);
  for (let i = 0; i < 30; i++) { frame(0.05, false); assert.deepEqual(sizes(), whole); }
  assert.ok(Math.hypot(at()[0][0] - stand[0][0], at()[0][1] - stand[0][1]) > 0.05, "they drive on");
});

test("buses that are stopped as they come up are whole at once, and those that are too old go at once while it is stopped", async (t) => {
  const { fleet, frame, sizes, list, whole } = await drawnBuses(t);
  fleet.steer(list);
  frame(0.05, false);
  frame(0.05, false);
  assert.ok(sizes()[1] < 1, "one has hardly begun");
  frame(0, true);
  assert.deepEqual(sizes(), whole);
  fleet.steer([]);
  frame(0, true);
  assert.deepEqual(sizes(), []);
  // One that was fading as it was stopped goes too.
  fleet.steer(list);
  frame(0, true);
  fleet.steer(list.slice(1));
  frame(0.2, false);
  assert.equal(sizes().length, 2);
  frame(0, true);
  assert.deepEqual(sizes(), whole.slice(1));
});

async function setup({ connection = { saveData: false }, onLine = true, calm = false, answer = (id) => REAL[id], ...how } = {}) {
  const { station, ASKED } = await map();
  const t = { at: NOW, asked: [], boards: [], drawn: [], timers: [], down: false };
  const quiet = { addEventListener() {}, removeEventListener() {} };
  const { start, stop } = station({
    onBoard: (b) => t.boards.push(b), drive: (list) => t.drawn.push(list), calm: () => calm, ...how,
    document: { visibilityState: "visible", ...quiet }, window: quiet, navigator: { onLine, connection },
    now: () => t.at,
    fetch: async (url, options) => { t.asked.push([url, options]); if (t.down) throw new Error("no signal"); return { ok: true, json: async () => answer(url.split("/").at(-2)) }; },
    setTimeout: (run, ms) => { const timer = { run, due: t.at + ms }; t.timers.push(timer); return timer; },
    clearTimeout: (timer) => { t.timers = t.timers.filter((o) => o !== timer); },
  });
  const settle = () => new Promise((done) => setImmediate(() => setImmediate(done)));
  // the clock goes on by so many seconds, with what is due on the way
  t.pass = async (secs) => {
    const end = t.at + secs * 1000;
    for (let next; (next = t.timers.filter((o) => o.due <= end).sort((a, b) => a.due - b.due)[0]); await settle()) {
      t.timers = t.timers.filter((o) => o !== next);
      t.at = Math.max(t.at, next.due);
      next.run();
    }
    t.at = end;
  };
  return Object.assign(t, { stops: ASKED.length, start: async () => { start(); await settle(); await t.pass(0); }, stop });
}

test("TfL is asked about each stop once and once more for a reader who stays, with nothing about the reader, and what is shown goes when it is two minutes old", async () => {
  const t = await setup();
  await t.start();
  assert.equal(t.asked.length, t.stops);
  assert.ok(t.asked.every(([url, how]) => /^https:\/\/api\.tfl\.gov\.uk\/StopPoint\/\w+\/Arrivals$/.test(url) && how.credentials === "omit" && how.referrerPolicy === "no-referrer"));
  assert.equal(t.boards.length, 1);
  assert.equal(t.boards[0].at, NOW);
  assert.ok(t.drawn.at(-1).length > 3);
  await t.pass(31);
  assert.equal(t.asked.length, 2 * t.stops);
  await t.pass(100);
  assert.equal(t.asked.length, 2 * t.stops, "no third round");
  assert.ok(t.boards.at(-1));
  await t.pass(30);
  assert.equal(t.boards.at(-1), null);
  assert.deepEqual(t.drawn.at(-1), []);
});

test("the buses go when the story leaves, and nothing more is said or asked", async () => {
  const t = await setup();
  await t.start();
  t.stop();
  assert.deepEqual(t.drawn.at(-1), []);
  await t.pass(200);
  assert.deepEqual([t.boards.length, t.asked.length], [1, t.stops]);
});

test("with a second answer that does not come, the first stays for as long as it is fresh", async () => {
  const t = await setup();
  await t.start();
  t.down = true;
  await t.pass(60);
  assert.ok(t.boards.at(-1) && t.drawn.at(-1).length);
  await t.pass(65);
  assert.equal(t.boards.at(-1), null);
  assert.deepEqual(t.drawn.at(-1), []);
});

for (const [who, how, asks] of [
  ["saves data", { connection: { saveData: true } }, false],
  ["has a slow connection", { good: () => false }, false],
  ["has no signal", { onLine: false }, false],
  ["wants no movement", { calm: true }, false],
  ["gets no answer", { answer: () => null }, true],
  ["comes when nothing runs", { answer: () => [] }, true],
]) test(`a reader who ${who} is told that there is no board, once, and no bus is drawn`, async () => {
  const t = await setup(how);
  await t.start();
  assert.deepEqual(t.boards, [null]);
  assert.ok(t.drawn.every((list) => !list.length));
  assert.equal(t.asked.length > 0, asks);
});
