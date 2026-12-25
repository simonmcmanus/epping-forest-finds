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
const ACCOUNTS = Object.fromEntries("abcdefgh".split("").map((l) => [device(l), `account-${l}`]));
const compute = (reports, owners = ACCOUNTS, register = REGISTER, validations = [], previousOverlay = null) => consensus.computeCommunityState(reports, validations, owners, { registerTargets: register, previousOverlay });
// A check or problem report made standing at `metres` north of the listed pin, about the tree drawn there.
const at = (id, letter, status, metres, hours = 30) => ({ id, deviceId: device(letter), kind: "tree", target: "tree:42", status, targetLat: north(metres), targetLon: LISTED.lon, lat: north(metres), lon: LISTED.lon, ts: 1000 + hours * HOUR });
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

test("a verify at a claimed spot is not a second voice for someone who already verified, until the move is confirmed", () => {
  const claim = moved("report-0001", "g", 40, 0, { accuracy: 90 });
  const entry = compute([claim, at("report-0010", "a", "VERIFIED", 0, 1), at("report-0011", "a", "VERIFIED", 40, 2)]).overlay["tree:42"];
  assert.deepEqual([entry.s, entry.n], ["verified", 1]);
});

test("after a confirmed move one person's checks at the old and new spots still count once", () => {
  const reports = [...three(), at("report-0010", "d", "NOT_HERE", 0, 30), at("report-0011", "e", "VERIFIED", 0, 31), at("report-0012", "e", "VERIFIED", 40, 32)];
  const state = compute(reports);
  assert.equal(state.overlay["tree:42"].moved, true);
  assert.equal(state.scores[device("e")].verified, 1);
});

test("only signed-in walkers can move a tree; anonymous reports still question it", () => {
  const entry = compute(three(), null).overlay["tree:42"];
  assert.equal(entry.s, "questioned");
  assert.equal(entry.st, "MOVED");
  assert.equal(entry.moved, undefined);
});

test("anonymous claims elsewhere do not stop three signed-in walkers moving the tree", () => {
  const anon = ["m", "n", "o", "p"].map((l, i) => moved(`report-02${i}0`, l, 90, i));
  const entry = compute([...three(), ...anon]).overlay["tree:42"];
  assert.equal(entry.moved, true);
  assert.ok(Math.abs(metresFromListed(entry) - 40) < 0.5);
});

test("the 24 hours must separate counted reports by different accounts", () => {
  const same = [moved("report-0001", "a", 40, 0), moved("report-0002", "a", 40, 30), moved("report-0003", "b", 40, 15), moved("report-0004", "c", 40, 15.5)];
  assert.equal(compute(same).overlay["tree:42"].moved, undefined, "no two accounts are 24 hours apart");
  const early = [moved("report-0005", "a", 40, -40, { accuracy: 90 }), ...three().slice(0, 2), moved("report-0006", "c", 40, 2)];
  assert.equal(compute(early).overlay["tree:42"].moved, undefined, "an uncounted report adds no time");
});

test("every tree entry and conflict carries the register's position, not the reporter's", () => {
  const off = (r) => ({ ...r, targetLat: north(3), lat: north(3) });
  const questioned = compute([off(at("report-0001", "a", "NOT_HERE", 0)), off(at("report-0002", "b", "NOT_HERE", 0))]).overlay["tree:42"];
  assert.equal(questioned.tlat, LISTED.lat);
  const conflict = compute([off(at("report-0001", "a", "NOT_HERE", 0)), off(at("report-0002", "b", "VERIFIED", 0))]);
  assert.equal(conflict.conflictDetails[0].tlat, LISTED.lat);
});

test("people at the new spot can undo a confirmed move", () => {
  const one = compute([...three(), at("report-0010", "d", "NOT_HERE", 40)]).overlay["tree:42"];
  assert.equal(one.moved, true, "one report does not undo it");
  const two = compute([...three(), at("report-0010", "d", "NOT_HERE", 40), at("report-0011", "e", "DIFFERENT_TREE", 40)]).overlay["tree:42"];
  assert.equal(two.s, "questioned");
  assert.equal(two.moved, undefined);
});

test("once the register adopts the new position, checks there verify and confirm the tree", () => {
  const agreeing = new Map([["tree:42", { lat: north(40), lon: LISTED.lon }]]);
  const state = compute([...three(), at("report-0010", "d", "VERIFIED", 40), at("report-0011", "e", "VERIFIED", 40)], ACCOUNTS, agreeing);
  assert.equal(state.overlay["tree:42"].s, "confirmed");
  assert.deepEqual(state.conflicts, []);
});

test("without the register nothing new is published from report positions", () => {
  const before = compute(three()).overlay;
  const ids = new Set(three().map((r) => r.id));
  const shifted = three().map((r) => ({ ...r, targetLat: north(5), newLat: r.newLat + 6 / 111195, lat: r.lat + 6 / 111195 }));
  const run = (previousOverlay) => consensus.computeCommunityState(shifted, [], ACCOUNTS, { registerTargets: null, carriedMovedAgreed: ids, previousOverlay }).overlay["tree:42"];
  const kept = run(before);
  assert.deepEqual([kept.lat, kept.lon, kept.tlat, kept.tlon, kept.moved, kept.n], [before["tree:42"].lat, before["tree:42"].lon, LISTED.lat, LISTED.lon, true, 3]);
  const fresh = run({});
  assert.deepEqual([fresh.lat, fresh.tlat, fresh.moved], [undefined, undefined, undefined]);
});

test("the pin-off reward hides only offsets reported up to that reward", () => {
  const off = (id, letter, ts) => ({ ...at(id, letter, "VERIFIED_OFFSET", 18), targetLat: LISTED.lat, newLat: north(18), newLon: LISTED.lon, accuracy: 8, ts });
  const reward = [{ kind: "register", deviceId: device("a"), target: "tree:42", status: "VERIFIED_OFFSET", at: 2000 }];
  assert.equal(compute([off("report-0001", "a", 1000)], ACCOUNTS, REGISTER, reward).overlay["tree:42"].off, undefined);
  assert.equal(compute([off("report-0001", "a", 1000), off("report-0002", "b", 3000)], ACCOUNTS, REGISTER, reward).overlay["tree:42"].off.n, 1);
});

// A walker at the listed position reports the tree back there: the card drew it at the moved spot, so that is the
// report's target, and their own fix (near the register's position) is the claim.
const back = (id, letter, hours = 30, target = 40) => ({
  id, deviceId: device(letter), kind: "tree", target: "tree:42", status: "MOVED", targetLat: north(target), targetLon: LISTED.lon,
  lat: north(2), lon: LISTED.lon, newLat: north(2), newLon: LISTED.lon, accuracy: 8, ts: 1000 + hours * HOUR,
});

test("two walkers reporting a moved tree back at its listed position withdraw the move", () => {
  const one = compute([...three(), back("report-0004", "d")]).overlay["tree:42"];
  assert.equal(one.moved, true, "one voice is not enough");
  const entry = compute([...three(), back("report-0004", "d"), back("report-0005", "e", 31)]).overlay["tree:42"];
  assert.equal(entry.moved, undefined);
});

test("a claim the register has since adopted is still stale", () => {
  const register = new Map([["tree:42", { lat: north(40), lon: LISTED.lon }]]);
  assert.equal(compute(three(), ACCOUNTS, register).overlay["tree:42"], undefined);
});

// One later claim naming the old spot must not bring back the claims the register has adopted.
for (const [name, extra, owners] of [
  ["signed-in", {}, ACCOUNTS],
  ["anonymous", {}, Object.fromEntries("abc".split("").map((l) => [device(l), `account-${l}`]))],
  ["inaccurate", { accuracy: 90 }, ACCOUNTS],
]) {
  test(`a later ${name} claim naming the old spot does not revive adopted claims`, () => {
    const register = new Map([["tree:42", { lat: north(40), lon: LISTED.lon }]]);
    const later = moved("report-0009", "d", 0, 48, { targetLat: north(40), ...extra });
    assert.equal(compute([...three(), later], owners, register).overlay["tree:42"], undefined);
  });
}
