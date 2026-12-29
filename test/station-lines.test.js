"use strict";
// Which stations come next from a station (js/station-lines.js).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const lines = () => require("../js/station-lines.js");
const next = (name, rows) => lines().next(name, rows);
const train = (direction, extra = {}) => ({ lineId: "central", direction, ...extra });

test("before any answer the line shows the way out into the forest", () => {
  assert.deepEqual(next("Leytonstone"), { line: "central", stations: ["Snaresbrook", "South Woodford", "Woodford"], ends: false });
  assert.deepEqual(next("Debden"), { line: "central", stations: ["Theydon Bois", "Epping"], ends: true });
  assert.deepEqual(next("Wood Street").stations, ["Highams Park", "Chingford"]);
});

test("at a terminus the line shows the only way there is", () => {
  assert.deepEqual(next("Epping"), { line: "central", stations: ["Theydon Bois", "Debden", "Loughton"], ends: false });
  assert.deepEqual(next("Chingford").stations, ["Highams Park", "Wood Street", "Walthamstow Central"]);
});

test("the line follows the next train to leave", () => {
  assert.deepEqual(next("Leytonstone", [train("West Ruislip"), train("Epping")]).stations, ["Leyton", "Stratford", "Mile End"]);
  assert.deepEqual(next("Leytonstone", [train("Ealing Broadway")]).stations[0], "Leyton");
  assert.equal(next("Loughton", [train("Check Front of Train", { platform: "Westbound - Platform 2" })]).stations[0], "Buckhurst Hill");
});

test("the Hainault loop is taken through the station the train goes through", () => {
  assert.deepEqual(next("Leytonstone", [train("Hainault via Newbury Park")]).stations, ["Wanstead", "Redbridge", "Gants Hill"]);
  assert.deepEqual(next("Leytonstone", [train("Woodford via Hainault")]).stations[0], "Snaresbrook");
  assert.deepEqual(next("Woodford", [train("Hainault")]).stations, ["Roding Valley", "Chigwell", "Grange Hill"]);
  assert.equal(next("Roding Valley", [train("Woodford")]).stations[0], "Woodford");
  assert.equal(next("Wanstead", [train("West Ruislip")]).stations[0], "Leytonstone");
});

test("the Overground is followed from its own destinations", () => {
  const weaver = (destination) => ({ lineId: "weaver", destination });
  assert.deepEqual(next("Highams Park", [weaver("London Liverpool Street")]).stations, ["Wood Street", "Walthamstow Central", "St James Street"]);
  assert.equal(next("Walthamstow Queen's Road", [{ lineId: "suffragette", destination: "Gospel Oak" }]).stations[0], "Blackhorse Road");
});

test("a station on two lines follows the line we have, and one we have no line for says nothing", () => {
  const victoria = { lineId: "victoria", direction: "Brixton" };
  assert.equal(next("Walthamstow Central", [victoria, { lineId: "weaver", destination: "Chingford" }]).stations[0], "Wood Street");
  assert.equal(next("Blackhorse Road", [victoria, { lineId: "suffragette", destination: "Gospel Oak" }]).line, "suffragette");
  for (const name of ["Forest Gate", "Manor Park", "Cheshunt", "Waltham Cross", "Lea Bridge"]) assert.equal(next(name), null, name);
});

test("every station on the map has its stops listed for the live board", () => {
  const stops = require("../netlify/functions/lib/station-stops.json");
  const places = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "data", "local-landmarks-transport.geojson"), "utf8"));
  const stations = places.features.filter((f) => f.properties.category === "station" || f.properties.category === "train_station");
  assert.equal(stations.length, 29);
  for (const { properties } of stations) {
    const entry = stops[lines().key(properties.name)];
    assert.ok(entry && entry.rail.length, `${properties.name} has its train stop`);
    assert.ok(entry.bus.length <= 8, `${properties.name} asks about at most eight bus stops`);
  }
});
