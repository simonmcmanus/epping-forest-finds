"use strict";
// "Next Central line trains" on a town page: which towns have it, which trains it lists and when it says it cannot.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const NOW = Date.parse("2026-12-28T10:00:00Z");
const arrival = (vehicleId, stationName, timeToStation, towards = "West Ruislip", ago = 0) => ({
  vehicleId, stationName: `${stationName} Underground Station`, timeToStation, towards,
  timestamp: new Date(NOW - ago * 1000).toISOString(),
});
const lib = () => require("../js/town-trains.js");

test("the next three trains at the town's station are listed, soonest first, and other stations are left out", () => {
  const board = lib().board([
    arrival("1", "Loughton", 600, "Epping"),
    arrival("2", "Debden", 10),
    arrival("3", "Loughton", 40),
    arrival("4", "Loughton", 280, "Ealing Broadway", 10),
    arrival("5", "Loughton", 900),
  ], "Loughton", NOW);
  assert.equal(board.state, "live");
  assert.deepEqual(board.trains, [
    { towards: "West Ruislip", due: "due" },
    { towards: "Ealing Broadway", due: "4 min" },
    { towards: "Epping", due: "10 min" },
  ]);
});

test("a train with no usable destination takes TfL's destination name, and one that ends at this station is not listed", () => {
  const unclear = { ...arrival("1", "Epping", 120, "Check Front of Train"), destinationName: "Ealing Broadway Underground Station" };
  const unknown = arrival("2", "Epping", 180, undefined);
  delete unknown.towards;
  const ending = arrival("3", "Epping", 60, "Epping");
  assert.deepEqual(lib().board([unclear, { ...unknown, towards: undefined }, ending], "Epping", NOW).trains, [
    { towards: "Ealing Broadway", due: "2 min" },
    { towards: "Check the front of the train", due: "3 min" },
  ]);
});

test("waiting, nothing due, and no live data are told apart", () => {
  const { board } = lib();
  assert.equal(board(undefined, "Loughton", NOW).state, "loading");
  assert.equal(board([arrival("1", "Debden", 60)], "Loughton", NOW).state, "none");
  for (const missing of [null, [], {}]) assert.equal(board(missing, "Loughton", NOW).state, "unavailable");
  assert.equal(board([arrival("1", "Loughton", 500, "Epping", 121)], "Loughton", NOW).state, "unavailable");
});

test("the towns with the block are those with a Central line station of their own name", () => {
  const towns = require("../data/towns.json").towns;
  const central = new Set(require("../data/station-lines.json").lines.find((l) => l.name === "Central line").stations.map((s) => s.name));
  assert.deepEqual(
    towns.filter((town) => lib().stationFor(town.slug)).map((town) => [town.slug, lib().stationFor(town.slug)]),
    towns.filter((town) => central.has(town.name)).map((town) => [town.slug, town.name]),
  );
  assert.equal(lib().stationFor("chingford"), null);
});

test("made-up arrivals on a preview give a station several trains, each with a destination", () => {
  const sample = require("../js/tfl-sample-arrivals.js");
  const board = lib().board(sample.trains(NOW), "Loughton", NOW);
  assert.equal(board.state, "live");
  assert.ok(board.trains.length >= 2);
  assert.ok(board.trains.every((train) => train.towards && train.towards !== "Check the front of the train"));
});

// The app's own scripts on a page with no 3D map, as a town page is on a device that cannot draw it.
function page({ reducedMotion = false, wanted = true } = {}) {
  const listener = { addEventListener() {}, removeEventListener() {} };
  const asked = [];
  const fed = [];
  const context = vm.createContext({
    ...listener,
    location: { hostname: "localhost", search: "", pathname: "/places/loughton/" },
    document: { ...listener, visibilityState: "visible" },
    navigator: { onLine: true },
    fetch: async (url) => (asked.push(url), { ok: true, json: async () => [arrival("1", "Loughton", 60)] }),
    setTimeout: () => 1,
    clearTimeout() {},
    URLSearchParams,
    AbortController,
    prefersReducedMotion: () => reducedMotion,
  });
  context.window = context;
  for (const file of ["js/places-town-still.js", "js/tfl-live-trains.js", "js/places-map.js"]) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, "..", file), "utf8"), context);
  }
  context.TownTrains = { wanted: () => wanted, feed: (arrivals) => fed.push(arrivals) };
  return { context, asked, fed, live: () => vm.runInContext("placesMapLive()", context) };
}
const settle = () => new Promise((resolve) => setImmediate(resolve));

test("a town page asks TfL about trains once, without the 3D map", async () => {
  const { live, asked, fed } = page();
  live();
  live();
  await settle();
  assert.deepEqual(asked, ["https://api.tfl.gov.uk/Line/central,weaver,suffragette/Arrivals"]);
  assert.equal(fed[0], undefined);
  assert.equal(fed.at(-1).length, 1);
});

test("with reduced motion the town page still asks TfL and shows the times", async () => {
  const { live, asked, fed } = page({ reducedMotion: true });
  live();
  await settle();
  assert.deepEqual(asked, ["https://api.tfl.gov.uk/Line/central,weaver,suffragette/Arrivals"]);
  const board = lib().board(fed.at(-1), "Loughton", NOW);
  assert.equal(board.state, "live");
  assert.deepEqual(board.trains, [{ towards: "West Ruislip", due: "1 min" }]);
});

test("with reduced motion the 3D map's trains are not steered by the times the town page asks for", async () => {
  const { context, live } = page({ reducedMotion: true });
  const steered = [];
  context.steer = (list) => steered.push(list);
  vm.runInContext("placesMap3d.map = { live: (list) => steer(list) }; placesMap3d.mode = 'forest';", context);
  live();
  await settle();
  assert.ok(steered.every((list) => list.length === 0));
});
