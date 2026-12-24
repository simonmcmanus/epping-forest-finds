"use strict";

// A tree is confirmed as moved when three different people's MOVED reports agree within 10 m and span 24 hours or
// more; the map then draws it there. Below that bar it stays "Questioned by the community".

const test = require("node:test");
const assert = require("node:assert/strict");
const consensus = require("../netlify/functions/lib/community-consensus.js");
const { buildReportData, reportToCsv, reportToGeoJson, renderReportHtml } = require("../netlify/functions/lib/community-report-data.js");

const LISTED = { lat: 51.65, lon: 0.04 };
const HOUR = 3600000;
const north = (metres) => LISTED.lat + metres / 111195;
const REGISTER = new Map([["tree:42", { ...LISTED }]]);
const device = (letter) => `device-${letter.repeat(4)}_padpadpadpadpadpadpadpad`;
const FINDING = "Moved, confirmed by 3+ people";

// A claim from `metres` north of the listed pin, `hours` after the first.
function moved(id, letter, metres = 40, hours = 0, extra = {}) {
  return {
    id, deviceId: device(letter), kind: "tree", target: "tree:42", status: "MOVED", targetLat: LISTED.lat, targetLon: LISTED.lon,
    lat: north(metres), lon: LISTED.lon, newLat: north(metres), newLon: LISTED.lon, accuracy: 8, ts: 1000 + hours * HOUR, ...extra,
  };
}
const three = () => [moved("report-0001", "a", 38), moved("report-0002", "b", 40, 1), moved("report-0003", "c", 42, 25)];
const compute = (reports, owners = null, register = REGISTER, validations = []) => consensus.computeCommunityState(reports, validations, owners, { registerTargets: register });
const metresFromListed = (entry) => consensus.distanceMetres(LISTED.lat, LISTED.lon, entry.lat, entry.lon);

test("three people agreeing within 10 m over 24 hours confirm the move at their average", () => {
  const entry = compute(three()).overlay["tree:42"];
  assert.equal(entry.moved, true);
  assert.equal(entry.n, 3);
  assert.ok(Math.abs(metresFromListed(entry) - 40) < 0.5);
  assert.equal(entry.tlat, LISTED.lat);
  // Older apps only know "questioned", so they keep showing it that way.
  assert.equal(entry.s, "questioned");
  assert.equal(entry.st, "MOVED");
});

test("below the bar the tree is only questioned", () => {
  const cases = {
    "two people": three().slice(0, 2),
    "under 24 hours": [moved("report-0001", "a"), moved("report-0002", "b", 40, 1), moved("report-0003", "c", 40, 23)],
    "one spot 17 m off the average": [moved("report-0001", "a", 35), moved("report-0002", "b", 35, 1), moved("report-0003", "c", 60, 25)],
  };
  for (const [name, reports] of Object.entries(cases)) {
    const entry = compute(reports).overlay["tree:42"];
    assert.equal(entry.s, "questioned", name);
    assert.equal(entry.moved, undefined, name);
  }
});

test("linked devices count as one person towards a confirmed move", () => {
  const owners = { [device("b")]: "account-1", [device("c")]: "account-1" };
  assert.equal(compute(three(), owners).overlay["tree:42"].moved, undefined);
});

test("checking the tree at its new spot neither contradicts the move nor withdraws the reporter's claim", () => {
  const at = north(40);
  const verify = (id, letter, hours) => ({ id, deviceId: device(letter), kind: "tree", target: "tree:42", status: "VERIFIED", targetLat: at, targetLon: LISTED.lon, lat: at, lon: LISTED.lon, ts: 1000 + hours * HOUR });
  const reports = [...three(), verify("report-0004", "a", 30), verify("report-0005", "d", 31), verify("report-0006", "e", 32), verify("report-0007", "f", 33)];
  const entry = compute(reports).overlay["tree:42"];
  assert.equal(entry.moved, true);
  assert.equal(entry.n, 3);
});

test("a register that now agrees with the confirmed spot clears the entry", () => {
  const agreeing = new Map([["tree:42", { lat: north(41), lon: LISTED.lon }]]);
  assert.equal(compute(three(), null, agreeing).overlay["tree:42"], undefined);
});

test("the City of London report names a confirmed move with its listed and reported positions, in every format", () => {
  const report = buildReportData({ overlay: compute(three()).overlay, generatedAt: 0, reportCount: 3 }, {}, "https://example.test");
  assert.equal(report.questioned[0].finding, FINDING);
  assert.equal(report.questioned[0].listedLat, LISTED.lat);
  assert.ok(report.questioned[0].reportedLat > LISTED.lat);
  assert.ok(reportToCsv(report).includes(FINDING));
  assert.equal(reportToGeoJson(report).features[0].properties.finding, FINDING);
  assert.ok(renderReportHtml(report).includes(FINDING));
});
