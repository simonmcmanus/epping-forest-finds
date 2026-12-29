"use strict";
// The live board and the line on a station's page (js/station-card.js).
const test = require("node:test");
const assert = require("node:assert/strict");

const card = () => require("../js/station-card.js");
const NOW = 1_800_000_000_000;
const train = (extra) => ({ mode: "tube", lineId: "central", line: "Central", direction: "Epping", destination: "Epping", minutesAway: 3, vehicleId: "T", ...extra });
const bus = (extra) => ({ mode: "bus", lineId: "145", line: "145", direction: "Dagenham", minutesAway: 2, vehicleId: "B", ...extra });
const board = (departures, options, fetchedAt = NOW) => card().boardHtml("Leytonstone", departures && { departures, fetchedAt }, { now: NOW, ...options });
const text = (html) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

test("the board shows the soonest six trains and buses together, counted down, and says it is live", () => {
  const rows = [bus(), ...Array.from({ length: 7 }, (_, i) => train({ vehicleId: `T${i}`, minutesAway: 3 + i }))];
  const said = text(card().boardHtml("Leytonstone", { departures: rows, fetchedAt: NOW - 60000 }, { now: NOW }));
  assert.match(said, /^Leytonstone station Live Bus 145 Dagenham 1 min Central line Epping 2 min/);
  assert.equal(said.match(/Epping/g).length, 5);
});

test("an answer that has gone stale, or a failed try, is not called live", () => {
  assert.doesNotMatch(text(board([train()], { failed: true })), /Live/);
  assert.match(text(board([train({ minutesAway: 9 })], {}, NOW - 200000)), /^Leytonstone station (?!Live)/);
});

test("the board says why there are no times", () => {
  assert.match(text(board(null, { loading: true })), /Loading live times/);
  assert.match(text(board([], {})), /Live No trains or buses due in the next few minutes/);
  assert.match(text(board(null, { failed: true })), /Live times are not available right now/);
  assert.match(text(board(null, { offline: true })), /Live times need a connection/);
});

test("the line names the next stop and lists the stations in order", () => {
  const said = text(card().lineHtml("Leytonstone", [{ lineId: "central", direction: "Epping" }]));
  assert.equal(said, "Next stop: Snaresbrook Leytonstone Snaresbrook South Woodford Woodford");
  assert.equal(card().lineHtml("Forest Gate"), "");
});

test("at the end of a line the board does not claim there are no trains", () => {
  const said = text(card().boardHtml("Epping", { departures: [], startsHere: true, fetchedAt: NOW }, { now: NOW }));
  assert.match(said, /No buses due in the next few minutes\. TfL gives no times for trains that start here\./);
});
