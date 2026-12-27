"use strict";
// The panel for a bus, a bus stop or a train, and departure times that count down (js/transit.js).
const test = require("node:test");
const assert = require("node:assert/strict");
const { engine } = require("../scripts/build-places-map.js");

const transit = () => require("../js/transit.js");
const NOW = Date.parse("2026-12-28T10:00:00Z");

// As TfL's arrivals answer, cut down to the fields that are read.
const arrival = (naptanId, timeToStation, more = {}) => ({
  vehicleId: "LX1", lineId: "20", naptanId, stationName: `Stop ${naptanId}`, destinationName: "Debden", timeToStation,
  timestamp: new Date(NOW).toISOString(), ...more,
});
const ROUTE = [
  { stop: "A", name: "First Road", town: null, at: null },
  { stop: "B", name: "Second Road", town: "loughton", at: [1, 1] },
  { stop: "C", name: "Third Road", town: "loughton", at: [2, 2] },
  { stop: "D", name: "Debden", town: "loughton", at: [3, 3] },
];

test("a bus is shown with where it is going and every stop of its way, with times at those still to come", () => {
  const view = transit().busView([arrival("B", 20), arrival("C", 200), arrival("B", 20, { vehicleId: "OTHER" })], { line: "20", id: "LX1" }, ROUTE, NOW);
  assert.equal(view.title, "Bus 20");
  assert.equal(view.sub, "To Debden");
  assert.deepEqual(view.rows.map((r) => [r.name, r.time, r.passed]), [["First Road", "", true], ["Second Road", "Due", false], ["Third Road", "3 min", false], ["Debden", "", false]]);
});

test("a bus's times count down between answers, and a stop it has left has no time", () => {
  const arrivals = [arrival("B", 60), arrival("C", 420)];
  const later = (seconds) => transit().busView(arrivals, { line: "20", id: "LX1" }, ROUTE, NOW + seconds * 1000).rows.map((r) => r.time);
  assert.deepEqual(later(0), ["", "1 min", "7 min", ""]);
  assert.deepEqual(later(100), ["", "", "5 min", ""]);
});

test("a picked bus lists only the stops it has still to reach, with the one it is due at", () => {
  const route = ROUTE.map((stop, i) => ({ ...stop, d: i * 10 }));
  const view = (arrivals, reached) => transit().busView(arrivals, { line: "20", id: "LX1" }, route, NOW, reached);
  const names = (shown) => shown.rows.map((r) => r.name);
  const due = [arrival("C", 100), arrival("D", 200)];
  assert.deepEqual(names(view(due, 15)), ["Third Road", "Debden"]);
  assert.equal(view(due, 15).sub, "To Debden");
  // Overdue, it has been drawn on past the stop TfL still has it due at.
  assert.deepEqual(names(view([arrival("B", -10), arrival("C", 100)], 10.5)), ["Second Road", "Third Road", "Debden"]);
  // One that TfL no longer lists, fading where it is.
  assert.deepEqual(names(view([], 25)), ["Debden"]);
  assert.deepEqual(names(view([], 31)), []);
  // Not on the map: there is no telling where it is, and the list is whole.
  assert.deepEqual(names(view(due, undefined)), ["First Road", "Second Road", "Third Road", "Debden"]);
});

test("a bus stop lists the buses due there, soonest first", () => {
  const view = transit().stopView([
    arrival("B", 300, { vehicleId: "LX2", lineName: "397", lineId: "397", destinationName: "Debden" }),
    arrival("B", 60), arrival("C", 10),
  ], { stop: "B", name: "Second Road" }, NOW);
  assert.equal(view.title, "Second Road");
  assert.deepEqual(view.rows.map((r) => [r.label, r.to, r.time, r.id]), [["20", "Debden", "1 min", "LX1"], ["397", "Debden", "5 min", "LX2"]]);
});

test("a train is shown with its destination and the stations it has still to call at", () => {
  const at = (station, seconds) => arrival("x", seconds, { vehicleId: "T1", lineId: "central", stationName: `${station} Underground Station`, towards: "Epping", destinationName: "Epping Underground Station" });
  const view = transit().trainView([at("Debden", 200), at("Loughton", 40)], { id: "T1" }, NOW);
  assert.equal(view.title, "Central line");
  assert.equal(view.sub, "To Epping");
  assert.deepEqual(view.rows.map((r) => [r.name, r.time]), [["Loughton", "1 min"], ["Debden", "3 min"]]);
});

test("a departures board counts down from when it was answered, and drops a bus that has gone", () => {
  const { boardRows } = transit();
  const departures = [{ line: "20", direction: "Debden", minutesAway: 7, due: false }, { line: "397", direction: "Debden", minutesAway: 1, due: false }];
  const at = (seconds) => boardRows(departures, NOW, NOW + seconds * 1000).map((d) => `${d.line} ${d.time}`);
  assert.deepEqual(at(0), ["20 7 min", "397 1 min"]);
  assert.deepEqual(at(300), ["20 2 min"]);
  assert.deepEqual(at(40), ["20 6 min", "397 Due"]);
  // TfL's expected time is used where the phone's clock agrees with it.
  const [timed] = boardRows([{ ...departures[0], expected: new Date(NOW + 390000).toISOString() }], NOW, NOW);
  assert.equal(timed.time, "7 min");
});

test("while a panel is open its times are drawn each second and fetched again each minute, not in a hidden page, and not once it closes", async () => {
  let clock = NOW;
  let open = true;
  let tick = null;
  let drawn = 0;
  let asked = 0;
  const listeners = new Set();
  const document = { visibilityState: "visible", addEventListener: (_, f) => listeners.add(f), removeEventListener: (_, f) => listeners.delete(f) };
  transit().countdown({
    draw: () => { drawn += 1; }, load: async () => { asked += 1; }, alive: () => open, loadedAt: NOW, document,
    now: () => clock, setInterval: (run) => { tick = run; return 1; }, clearInterval: () => { tick = null; },
  });
  const run = async (seconds) => {
    for (let i = 0; i < seconds && tick; i++) { clock += 1000; tick(); await new Promise((done) => setImmediate(done)); }
  };
  await run(59);
  assert.equal(asked, 0);
  assert.ok(drawn >= 59);
  await run(1);
  assert.equal(asked, 1);
  await run(60);
  assert.equal(asked, 2);
  document.visibilityState = "hidden";
  const before = drawn;
  await run(300);
  assert.deepEqual([drawn, asked], [before, 2]);
  document.visibilityState = "visible";
  for (const seen of listeners) seen();
  await new Promise((done) => setImmediate(done));
  assert.equal(asked, 3, "old on return, so asked at once");
  open = false;
  await run(1);
  assert.equal(tick, null);
  assert.equal(listeners.size, 0);
});

test("a route's stops are listed with their names, and those on the land have a place to go to", async () => {
  const { stopsOf, ROUTES } = await engine("buses.js");
  const route = ROUTES[0];
  const stops = stopsOf(route.line, route.stops.map((s) => s.stop), route.way);
  assert.equal(stops.length, route.stops.length);
  assert.ok(stops.every((s) => s.name), "a stop has no name");
  assert.ok(stops.some((s) => s.town && s.at), "no stop on the land");
  assert.deepEqual(stopsOf("999", ["nowhere"]), []);
});

test("a carriage beside where a real train is said to be is that train, and one far from all of them is none", async () => {
  const { trainAt } = await engine("live.js");
  const W = { routes: [{ n: "main" }], where: (_, d) => [d, 0] };
  const targets = [{ id: "T1", line: "main", d: 10 }, { id: "T2", line: "main", d: 40 }];
  assert.equal(trainAt(W, targets, [11, 0.3]), "T1");
  assert.equal(trainAt(W, targets, [38, 0]), "T2");
  assert.equal(trainAt(W, targets, [25, 0]), null);
});

// 14:25 by the phone's own clock, wherever the test runs.
const AT_1425 = new Date(2026, 11, 28, 14, 25, 0).getTime();

test("a bus stop says what time each bus is expected, beside the minutes away", () => {
  const due = (seconds, vehicleId) => arrival("B", seconds, { vehicleId, timestamp: new Date(AT_1425).toISOString() });
  const view = transit().stopView([due(420, "LX1"), due(0, "LX2")], { stop: "B", name: "Second Road" }, AT_1425);
  assert.deepEqual(view.rows.map(transit().timeText), ["14:25 · Due", "14:32 · 7 min"]);
});

test("a bus stop page's departures say what time each bus is expected, by the server's clock and not a fast phone's", () => {
  const { boardRows, timeText } = transit();
  const departures = [{ line: "20", direction: "Debden", minutesAway: 0, due: true }, { line: "397", direction: "Debden", minutesAway: 7, due: false }];
  const texts = (rows) => rows.map(timeText);
  assert.deepEqual(texts(boardRows(departures, AT_1425, AT_1425)), ["14:25 · Due", "14:32 · 7 min"]);
  const fast = AT_1425 + 5 * 60000;
  assert.deepEqual(texts(boardRows(departures, fast, fast, AT_1425)), ["14:25 · Due", "14:32 · 7 min"]);
  // A minute on, the count has come down and the time is the same.
  assert.deepEqual(texts(boardRows(departures, AT_1425, AT_1425 + 60000)), ["14:32 · 6 min"]);
});

test("a train that no real one is known for says its line and that there are no live times, never where it goes", () => {
  const { trainView } = require("../js/transit.js");
  const now = Date.parse("2026-12-28T10:00:00Z");
  const arrivals = [{ vehicleId: "1", stationName: "Chingford Rail Station", destinationName: "Chingford Rail Station", timeToStation: 60, timestamp: new Date(now).toISOString() }];
  assert.deepEqual(trainView(arrivals, { id: null, line: "weaver" }, now), { title: "Weaver line", sub: "", rows: [], state: "unavailable" });
  assert.equal(trainView(arrivals, { id: null, line: "central" }, now).title, "Central line");
});
