"use strict";
// Walk cards are rebuilt on every overview render and GPS fix, so a card is remembered while what it shows is unchanged
// (js/walks.js walkCardMarkupMemoised); the numbered stop plaques stop at the files that exist; and a walk without a named start
// is not usable. The browser side is test/e2e/80-walks-beta.spec.js.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const walksLib = require("../js/walks.js");
const WALKS = require("../data/walks.json").walks;

const esc = (text) => String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
const BASE = WALKS.find((candidate) => candidate.id === "loughton-pub-crawl") || WALKS[0];
// Each test gets its own copy of the walk (the memory is kept per walk id), so no test inherits another's cards.
let walk;
let serial = 0;
function freshWalk() {
  walk = JSON.parse(JSON.stringify(BASE));
  walk.id = `${BASE.id}-memo-${serial += 1}`;
  return walk;
}
const notStarted = { status: "not-started", count: 0, total: BASE.stops.length, reached: [] };
const SUMMARY = "5 stops · 1.1 km · about 14 min";

/** A projection that counts how many points the card's preview asked it to place. */
function countingProject() {
  const project = ([lon, lat]) => { project.calls += 1; return [lon, lat]; };
  project.calls = 0;
  return project;
}

function card(progress, extra) {
  return walksLib.walkCardMarkupMemoised(walk, progress, SUMMARY, esc, { townNames: ["Loughton"], backdropKey: "a", ...extra });
}

test("a walk card rendered again with unchanged inputs is reused, not rebuilt", () => {
  freshWalk();
  const project = countingProject();
  const first = card(notStarted, { project });
  const built = project.calls;
  assert.ok(built > 0, "the first render drew the route preview");
  const second = card({ ...notStarted, reached: [] }, { project });
  assert.equal(second, first);
  assert.equal(project.calls, built, "the second render did not rebuild the preview");
  let gathered = 0;
  card(notStarted, { project, backdrop: () => { gathered += 1; return {}; } });
  assert.equal(gathered, 0, "a reused card never gathers its map backdrop");
});

test("a walk card is rebuilt when its progress changes", () => {
  freshWalk();
  const before = card(notStarted);
  const started = card({ status: "in-progress", count: 1, total: walk.stops.length, reached: [0] });
  assert.notEqual(started, before);
  assert.match(started, new RegExp(`>1/${walk.stops.length}<`));
  const again = card({ status: "in-progress", count: 1, total: walk.stops.length, reached: [0] });
  assert.equal(again, started);
  const done = card({ status: "complete", count: walk.stops.length, total: walk.stops.length, reached: walk.stops.map((_, i) => i) });
  assert.match(done, /Done/);
});

test("a walk card is rebuilt when the map data behind its preview arrives", () => {
  freshWalk();
  const project = countingProject();
  const flat = card(notStarted, { backdropKey: "roads:0", project });
  const built = project.calls;
  const withRoads = card(notStarted, {
    backdropKey: "roads:1",
    project,
    backdrop: () => ({ roads: [{ type: "residential", line: walk.route.map(([lon, lat]) => [lon, lat]) }], forest: [], water: [], waterLines: [], paths: [] }),
  });
  assert.ok(project.calls > built, "the new backdrop key rebuilt the preview");
  assert.notEqual(withRoads, flat);
  assert.match(withRoads, /walk-map-road/);
  assert.doesNotMatch(flat, /walk-map-road/);
});

test("a walk card follows a different summary, town names and a reloaded walk", () => {
  freshWalk();
  const first = card(notStarted);
  assert.notEqual(walksLib.walkCardMarkupMemoised(walk, notStarted, "6 stops · 2 km", esc, { townNames: ["Loughton"], backdropKey: "a" }), first);
  assert.match(walksLib.walkCardMarkupMemoised(walk, notStarted, SUMMARY, esc, { townNames: ["Loughton", "Epping"], backdropKey: "a" }), /Epping/);
  const reloaded = JSON.parse(JSON.stringify(walk)); // the same id from a reloaded file: a different walk object
  reloaded.title = "Renamed walk";
  assert.match(walksLib.walkCardMarkupMemoised(reloaded, notStarted, SUMMARY, esc, { townNames: ["Loughton"], backdropKey: "a" }), /Renamed walk/);
});

test("stop plaques stop at the twentieth: a longer walk shows the blank plaque, never a missing file", () => {
  const src = (markup) => /src="([^"]+)"/.exec(markup)[1];
  assert.equal(src(walksLib.walkStopBadgeMarkup(1, false, esc, "walk-stop-num")), "data/icons/walk-stops/stop-01.png");
  assert.equal(src(walksLib.walkStopBadgeMarkup(20, false, esc, "walk-stop-num")), "data/icons/walk-stops/stop-20.png");
  for (const number of [21, 35, 0, -1, NaN]) {
    const file = src(walksLib.walkStopBadgeMarkup(number, false, esc, "walk-stop-num"));
    assert.equal(file, "data/icons/walk-stops/blank.png", `stop ${number}`);
    assert.ok(fs.existsSync(path.join(__dirname, "..", file)), "the file it points at exists");
  }
  assert.match(walksLib.walkStopBadgeMarkup(21, false, esc, "walk-stop-num"), /aria-label="Stop 21"/, "it is still named for assistive technology");
});

test("a walk whose start has no name is not usable and is dropped from the list", () => {
  const good = JSON.parse(JSON.stringify(WALKS[0]));
  const noName = JSON.parse(JSON.stringify(WALKS[0]));
  noName.id = "no-start-name";
  delete noName.start.name;
  const numberName = JSON.parse(JSON.stringify(WALKS[0]));
  numberName.id = "number-start-name";
  numberName.start.name = 7;
  walksLib.setLoadedWalks({ walks: [noName, numberName, good] });
  assert.deepEqual(walksLib.loadedWalks().map((w) => w.id), [good.id]);
  walksLib.setLoadedWalks({ walks: WALKS });
  assert.equal(walksLib.loadedWalks().length, WALKS.length, "every shipped walk names its start");
});
