"use strict";

// "Pin a bit off" (VERIFIED_OFFSET): the tree is there but the listed pin is a little out. The reporter's own fix is
// the evidence; it verifies the tree and feeds the City of London report.

const test = require("node:test");
const assert = require("node:assert/strict");
const consensus = require("../netlify/functions/lib/community-consensus.js");
const { validateAgainstRegister } = require("../netlify/functions/lib/community-validation.js");
const { buildReportData, reportToCsv, reportToGeoJson, renderReportHtml } = require("../netlify/functions/lib/community-report-data.js");
const { rebuildComputed } = require("../netlify/functions/lib/community-computed.js");
const { deleteCommunityData } = require("../netlify/functions/lib/community-delete.js");

const LISTED = { lat: 51.65, lon: 0.04 };
const north = (metres) => LISTED.lat + metres / 111195;
const REGISTER = new Map([["tree:42", { ...LISTED }]]);
const device = (letter) => `device-${letter.repeat(4)}_padpadpadpadpadpadpadpad`;

function offset(id, letter, extra = {}, metres = 18) {
  return {
    id, deviceId: device(letter), kind: "tree", target: "tree:42", status: "VERIFIED_OFFSET", targetLat: LISTED.lat, targetLon: LISTED.lon,
    lat: north(metres), lon: LISTED.lon, newLat: north(metres), newLon: LISTED.lon, accuracy: 12, ts: 1000, ...extra,
  };
}
const compute = (reports, validations = []) => consensus.computeCommunityState(reports, validations, null, { registerTargets: REGISTER });

test("a pin-off report needs a usable fix, the reporter's own position and a spot close to the listed one", () => {
  assert.equal(consensus.validateReport(offset("report-0001", "a")), null);
  assert.ok(consensus.validateReport(offset("report-0001", "a", { accuracy: undefined })), "accuracy is required");
  assert.ok(consensus.validateReport(offset("report-0001", "a", { accuracy: 31 })), "30 m is the limit");
  assert.ok(consensus.validateReport(offset("report-0001", "a", { lat: undefined, lon: undefined })), "needs the fix");
  assert.ok(consensus.validateReport(offset("report-0001", "a", { newLat: undefined })), "needs the reported spot");
  assert.ok(consensus.validateReport(offset("report-0001", "a", { lat: north(80) })), "the spot must be where the reporter is");
  assert.ok(consensus.validateReport(offset("report-0001", "a", {}, 60)), "60 m from the listed pin is not a little off");
});

test("a pin-off report verifies the tree from where the walker stands and pays the verify coin", () => {
  const report = offset("report-0001", "a");
  const state = compute([report]);
  assert.equal(state.overlay["tree:42"].s, "verified");
  assert.equal(consensus.reportOutcome(report, state.overlay["tree:42"], state.conflicts), "pending");
  assert.equal(state.scores[device("a")].points, 2, "verify plus first check");
});

test("pin-off reports are averaged per tree on the shared overlay, against the register's position", () => {
  const state = compute([offset("report-0001", "a", {}, 16), offset("report-0002", "b", { ts: 2000, targetLat: north(2) }, 20)]);
  const entry = state.overlay["tree:42"];
  assert.equal(entry.s, "confirmed");
  assert.equal(entry.off.n, 2);
  assert.ok(Math.abs(consensus.distanceMetres(entry.off.lat, entry.off.lon, north(18), LISTED.lon)) < 0.5);
  assert.equal(entry.off.tlat, LISTED.lat);
});

test("the City of London report lists verified trees whose pin is slightly off, in every format", () => {
  const state = compute([offset("report-0001", "a")]);
  const report = buildReportData({ overlay: state.overlay, generatedAt: 0, reportCount: 1 }, {}, "https://example.test");
  assert.equal(report.offsets.length, 1);
  assert.equal(report.offsets[0].recordNumber, "42");
  assert.equal(report.offsets[0].distanceMetres, 18);
  assert.match(reportToCsv(report), /pin_offset,42,.*Verified, listed position slightly off/);
  assert.equal(reportToGeoJson(report).features.filter((f) => f.properties.section === "pin_offset").length, 1);
  assert.match(renderReportHtml(report), /Verified, listed position slightly off[\s\S]*18 m/);
});

test("the register moving the pin towards the reported spot pays the reward and clears the offset", () => {
  const report = offset("report-0001", "a");
  const register = (at) => ({ hasRecord: () => true, hasTag: () => false, record: () => at });
  const before = register({ lat: LISTED.lat, lon: LISTED.lon });
  assert.equal(validateAgainstRegister([report], register({ lat: north(16), lon: LISTED.lon }), 5000, before).length, 1);
  assert.equal(validateAgainstRegister([report], register({ lat: north(-16), lon: LISTED.lon }), 5000, before).length, 0, "moved away");
  assert.equal(validateAgainstRegister([report], before, 5000, before).length, 0, "unchanged");
  const state = compute([report], [{ kind: "register", deviceId: report.deviceId, target: "tree:42", status: "VERIFIED_OFFSET" }]);
  assert.equal(state.overlay["tree:42"].off, undefined);
});

test("a deleted person's position leaves the map even while the tree register cannot be read", async () => {
  const data = new Map();
  const store = {
    async get(key) { return data.has(key) ? structuredClone(data.get(key)) : null; },
    async put(key, value) { data.set(key, structuredClone(value)); },
    async list(prefix) { return [...data.keys()].filter((k) => k.startsWith(prefix)); },
    async delete(key) { data.delete(key); },
  };
  const register = async (url) => url === "data/trees/index.json"
    ? { chunks: [{ url: "chunk" }] }
    : { trees: [{ recordNumber: 42, latitude: LISTED.lat, longitude: LISTED.lon }] };
  await store.put("reports/report-0001", offset("report-0001", "a", {}, 24));
  await store.put("reports/report-0002", offset("report-0002", "b", { ts: 2000 }, 12));
  await rebuildComputed(store, { fetchJson: register });
  assert.equal((await store.get("computed")).overlay["tree:42"].off.n, 2);

  await deleteCommunityData(store, { deviceId: device("a"), fetchJson: async () => { throw new Error("register down"); } });
  const entry = (await store.get("computed")).overlay["tree:42"];
  assert.equal(entry.off, undefined, "no average that still holds the deleted position");

  await rebuildComputed(store, { fetchJson: register });
  assert.equal((await store.get("computed")).overlay["tree:42"].off.n, 1, "the other report returns with the register");
});
