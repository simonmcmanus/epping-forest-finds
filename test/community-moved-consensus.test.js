"use strict";

// A "I'm standing next to this tree" correction (MOVED) is made from the true spot, so it counts
// towards consensus from wherever that is, as long as the reporter stands at the spot they claim.

const test = require("node:test");
const assert = require("node:assert/strict");
const consensus = require("../netlify/functions/lib/community-consensus.js");

const LISTED = { lat: 51.65, lon: 0.04 };
const TRUE_SPOT = { lat: 51.65022, lon: 0.04 }; // ~25 m north of the listed spot

// The register's own position for tree:42 (the server never trusts the report's targetLat/targetLon).
const REGISTER = new Map([["tree:42", { lat: LISTED.lat, lon: LISTED.lon }]]);
const compute = (reports, extra = {}) => consensus.computeCommunityState(reports, [], null, { registerTargets: REGISTER, ...extra });
const at = (metresNorth) => ({ lat: TRUE_SPOT.lat + metresNorth / 111195, newLat: TRUE_SPOT.lat + metresNorth / 111195 });

function moved(id, deviceId, extra = {}) {
  return {
    id, deviceId, kind: "tree", target: "tree:42", status: "MOVED", targetLat: LISTED.lat, targetLon: LISTED.lon,
    lat: TRUE_SPOT.lat, lon: TRUE_SPOT.lon, newLat: TRUE_SPOT.lat, newLon: TRUE_SPOT.lon, accuracy: 10, ts: 1, ...extra,
  };
}

test("a moved correction made 25 m from the listed spot counts and is not 'far'", () => {
  const first = moved("report-0001", "device-aaaa_padpadpadpadpadpadpadpad");
  assert.ok(consensus.distanceMetres(LISTED.lat, LISTED.lon, first.lat, first.lon) > 20, "set up beyond the 10 m check zone");
  const state = compute([first]);
  assert.equal(consensus.reportOutcome(first, state.overlay["tree:42"], state.conflicts), "pending");
  assert.equal(state.scores["device-aaaa_padpadpadpadpadpadpadpad"].reports, 1);
});

test("two independent moved corrections question the tree at the moved position", () => {
  const reports = [moved("report-0001", "device-aaaa_padpadpadpadpadpadpadpad"), moved("report-0002", "device-bbbb_padpadpadpadpadpadpadpad", { ts: 2 })];
  const state = compute(reports);
  const entry = state.overlay["tree:42"];
  assert.equal(entry.s, "questioned");
  assert.equal(entry.st, "MOVED");
  assert.equal(entry.n, 2);
  assert.equal(entry.lat, TRUE_SPOT.lat);
  assert.equal(entry.lon, TRUE_SPOT.lon);
  assert.equal(consensus.reportOutcome(reports[0], entry, state.conflicts), "confirmed");
  assert.equal(state.scores["device-aaaa_padpadpadpadpadpadpadpad"].points, 2, "an upheld correction earns the usual correction points");
});

test("a moved correction from a reporter standing 200 m from the spot they claim stays far", () => {
  const liar = moved("report-0001", "device-aaaa_padpadpadpadpadpadpadpad", { lat: TRUE_SPOT.lat + 0.0018 });
  assert.ok(consensus.distanceMetres(liar.lat, liar.lon, liar.newLat, liar.newLon) > 150);
  const other = moved("report-0002", "device-bbbb_padpadpadpadpadpadpadpad", { ts: 2 });
  const state = compute([liar, other]);
  assert.equal(consensus.reportOutcome(liar, state.overlay["tree:42"], state.conflicts), "far");
  assert.equal(state.overlay["tree:42"], undefined, "one counted report is not consensus");
  assert.equal(state.scores["device-aaaa_padpadpadpadpadpadpadpad"].points, 0);
});

test("a moved correction with no reporter position stays far", () => {
  const blind = moved("report-0001", "device-aaaa_padpadpadpadpadpadpadpad", { lat: undefined, lon: undefined });
  const state = compute([blind, moved("report-0002", "device-bbbb_padpadpadpadpadpadpadpad", { ts: 2 })]);
  assert.equal(consensus.reportOutcome(blind, state.overlay["tree:42"], state.conflicts), "far");
  assert.equal(state.overlay["tree:42"], undefined);
});

test("a moved correction with a poor 80 m fix is not counted", () => {
  const poor = moved("report-0001", "device-aaaa_padpadpadpadpadpadpadpad", { accuracy: 80 });
  const state = compute([poor, moved("report-0002", "device-bbbb_padpadpadpadpadpadpadpad", { ts: 2 })]);
  assert.equal(consensus.reportOutcome(poor, state.overlay["tree:42"], state.conflicts), "far");
  assert.equal(state.overlay["tree:42"], undefined);
});

test("other tree statuses still need the reporter within 10 m of the listed spot", () => {
  const notHere = { ...moved("report-0001", "device-aaaa_padpadpadpadpadpadpadpad"), status: "NOT_HERE", newLat: undefined, newLon: undefined };
  assert.equal(consensus.reportOutcome(notHere, undefined, []), "far");
});

test("two moved claims 1 km apart do not agree: no overlay entry, no averaged midpoint, no points", () => {
  const a = moved("report-0001", "device-aaaa_padpadpadpadpadpadpadpad");
  const b = moved("report-0002", "device-bbbb_padpadpadpadpadpadpadpad", { ts: 2, ...at(1000) });
  const state = compute([a, b]);
  assert.equal(state.overlay["tree:42"], undefined);
  assert.equal(consensus.reportOutcome(a, state.overlay["tree:42"], state.conflicts), "pending");
  assert.equal(consensus.reportOutcome(b, state.overlay["tree:42"], state.conflicts), "pending");
  assert.equal(state.scores["device-aaaa_padpadpadpadpadpadpadpad"].points, 0);
  assert.equal(state.scores["device-bbbb_padpadpadpadpadpadpadpad"].points, 0);
  assert.equal(state.scores["device-aaaa_padpadpadpadpadpadpadpad"].confirmed, 0);
});

test("moved claims agreeing within 30 m form an entry at the agreeing average; an outlier is left out", () => {
  const a = moved("report-0001", "device-aaaa_padpadpadpadpadpadpadpad");
  const b = moved("report-0002", "device-bbbb_padpadpadpadpadpadpadpad", { ts: 2, ...at(10) });
  const c = moved("report-0003", "device-cccc_padpadpadpadpadpadpadpad", { ts: 3, ...at(1000) });
  const state = compute([a, b, c]);
  const entry = state.overlay["tree:42"];
  assert.equal(entry.s, "questioned");
  assert.equal(entry.n, 2);
  assert.ok(Math.abs(entry.lat - (a.newLat + b.newLat) / 2) < 1e-6, "average of the agreeing pair only");
  assert.equal(consensus.reportOutcome(a, entry, state.conflicts), "confirmed");
  assert.equal(consensus.reportOutcome(c, entry, state.conflicts), "pending", "the outlier is not upheld");
  assert.equal(state.scores["device-cccc_padpadpadpadpadpadpadpad"].points, 0);
  assert.equal(state.scores["device-aaaa_padpadpadpadpadpadpadpad"].points, 2);
});

test("a moved claim outside the Forest box is rejected and never counted", () => {
  for (const [lat, lon] of [[-80, -40], [1e9, 1e9], [51.65, 5]]) {
    const bad = moved("report-0001", "device-aaaa_padpadpadpadpadpadpadpad", { lat, lon, newLat: lat, newLon: lon });
    assert.ok(consensus.validateReport(bad), `rejected at ${lat},${lon}`);
    const state = compute([bad, { ...bad, id: "report-0002", deviceId: "device-bbbb_padpadpadpadpadpadpadpad" }]);
    assert.equal(state.overlay["tree:42"], undefined);
    assert.equal(state.scores["device-aaaa_padpadpadpadpadpadpadpad"], undefined, "not even recorded as a report");
  }
  assert.equal(consensus.validateReport(moved("report-0001", "device-aaaa_padpadpadpadpadpadpadpad")), null);
});

test("a moved claim more than 3 km from the register position is not counted even when two devices agree", () => {
  const far = at(3500);
  const a = moved("report-0001", "device-aaaa_padpadpadpadpadpadpadpad", far);
  const b = moved("report-0002", "device-bbbb_padpadpadpadpadpadpadpad", { ts: 2, ...far });
  const state = compute([a, b]);
  assert.equal(state.overlay["tree:42"], undefined);
  assert.equal(consensus.reportOutcome(a, undefined, [], null, new Set(state.movedUncounted)), "far");
  assert.equal(state.scores["device-aaaa_padpadpadpadpadpadpadpad"].points, 0);
  const near = [moved("report-0003", "device-aaaa_padpadpadpadpadpadpadpad", at(2500)), moved("report-0004", "device-bbbb_padpadpadpadpadpadpadpad", { ts: 2, ...at(2500) })];
  assert.equal(compute(near).overlay["tree:42"].s, "questioned", "inside 3 km counts");
});

test("a moved claim is not counted when the register position is unavailable", () => {
  const reports = [moved("report-0001", "device-aaaa_padpadpadpadpadpadpadpad"), moved("report-0002", "device-bbbb_padpadpadpadpadpadpadpad", { ts: 2 })];
  assert.equal(consensus.computeCommunityState(reports).overlay["tree:42"], undefined);
  assert.equal(compute(reports, { registerTargets: new Map() }).overlay["tree:42"], undefined);
});

test("the register position, not the report's own targetLat/targetLon, bounds the claim", () => {
  const lie = at(3500);
  const reports = [moved("report-0001", "device-aaaa_padpadpadpadpadpadpadpad", { ...lie, targetLat: lie.newLat, targetLon: TRUE_SPOT.lon }),
    moved("report-0002", "device-bbbb_padpadpadpadpadpadpadpad", { ts: 2, ...lie, targetLat: lie.newLat, targetLon: TRUE_SPOT.lon })];
  assert.equal(compute(reports).overlay["tree:42"], undefined);
});

test("a moved report with no accuracy is not counted", () => {
  const blind = moved("report-0001", "device-aaaa_padpadpadpadpadpadpadpad", { accuracy: undefined });
  const state = compute([blind, moved("report-0002", "device-bbbb_padpadpadpadpadpadpadpad", { ts: 2 })]);
  assert.equal(consensus.reportOutcome(blind, state.overlay["tree:42"], state.conflicts), "far");
  assert.equal(state.overlay["tree:42"], undefined);
});

test("a moved report whose reporter stands more than 30 m from the claimed spot is not counted", () => {
  const off = moved("report-0001", "device-aaaa_padpadpadpadpadpadpadpad", { lat: TRUE_SPOT.lat + 0.0004 }); // ~44 m
  assert.ok(consensus.distanceMetres(off.lat, off.lon, off.newLat, off.newLon) > 30);
  const state = compute([off, moved("report-0002", "device-bbbb_padpadpadpadpadpadpadpad", { ts: 2 })]);
  assert.equal(consensus.reportOutcome(off, state.overlay["tree:42"], state.conflicts), "far");
  assert.equal(state.overlay["tree:42"], undefined);
});

test("out-of-range coordinates on a non-moved tree report are rejected", () => {
  const base = { id: "report-0001", deviceId: "device-aaaa_padpadpadpadpadpadpadpad", kind: "tree", target: "tree:42", status: "VERIFIED", targetLat: 51.65, targetLon: 0.04, lat: 51.65, lon: 0.04, ts: 1 };
  assert.equal(consensus.validateReport(base), null);
  assert.ok(consensus.validateReport({ ...base, targetLat: undefined, targetLon: undefined }));
  assert.ok(consensus.validateReport({ ...base, lat: 1e9 }));
  assert.ok(consensus.validateReport({ ...base, lon: -400 }));
  assert.ok(consensus.validateReport({ ...base, targetLat: 95 }));
});

// ---- Repair round 4: deterministic clusters, agreed ids, stored MOVED fields, outage carry-over ----

const { rebuildComputed } = require("../netlify/functions/lib/community-computed.js");
const reportEndpoint = require("../netlify/functions/community-report.js");

function memoryStore() {
  const data = new Map();
  return {
    data,
    async get(key) { return data.has(key) ? JSON.parse(JSON.stringify(data.get(key))) : null; },
    async put(key, value) { data.set(key, JSON.parse(JSON.stringify(value))); },
    async list(prefix) { return [...data.keys()].filter((k) => k.startsWith(prefix)); },
    async delete(key) { data.delete(key); },
  };
}

// A register with tree:42 at the listed spot and tree:43 at the same place; `fail` simulates an outage.
const registerFetch = (fail = false) => async (path) => {
  if (fail) throw new Error("register unavailable");
  if (path.endsWith("index.json")) return { chunks: [{ url: "chunk.json" }] };
  return { trees: [{ recordNumber: 42, latitude: LISTED.lat, longitude: LISTED.lon }, { recordNumber: 43, latitude: LISTED.lat, longitude: LISTED.lon }] };
};

test("three claims 0, +29 and -14 m apart give the same overlay and points whatever order they arrive in", () => {
  const a = moved("report-0001", "device-aaaa_padpadpadpadpadpadpadpad", { ts: 1, ...at(0) });
  const b = moved("report-0002", "device-bbbb_padpadpadpadpadpadpadpad", { ts: 2, ...at(29) });
  const c = moved("report-0003", "device-cccc_padpadpadpadpadpadpadpad", { ts: 3, ...at(-14) });
  const orders = [[a, b, c], [c, b, a], [b, c, a], [c, a, b]].map((list) => compute(list));
  for (const state of orders) {
    assert.deepEqual(state.overlay["tree:42"], orders[0].overlay["tree:42"]);
    for (const device of ["device-aaaa_padpadpadpadpadpadpadpad", "device-bbbb_padpadpadpadpadpadpadpad", "device-cccc_padpadpadpadpadpadpadpad"]) {
      assert.equal(state.scores[device].points, orders[0].scores[device].points, device);
    }
  }
  assert.equal(orders[0].overlay["tree:42"].n, 2);
  assert.equal(orders[0].scores["device-aaaa_padpadpadpadpadpadpadpad"].points, 2, "the earliest claim leads the tied cluster");
  assert.equal(orders[0].scores["device-cccc_padpadpadpadpadpadpadpad"].points, 0);
});

test("a claim within 30 m of the average but outside the agreeing cluster is not confirmed and earns nothing", () => {
  const a = moved("report-0001", "device-aaaa_padpadpadpadpadpadpadpad", { ts: 1, ...at(0) });
  const b = moved("report-0002", "device-bbbb_padpadpadpadpadpadpadpad", { ts: 2, ...at(29) });
  const c = moved("report-0003", "device-cccc_padpadpadpadpadpadpadpad", { ts: 3, ...at(-14) });
  const state = compute([a, b, c]);
  const entry = state.overlay["tree:42"];
  assert.ok(consensus.distanceMetres(entry.lat, entry.lon, c.newLat, c.newLon) <= 30, "set up: within 30 m of the average");
  const outcome = (r) => consensus.reportOutcome(r, entry, state.conflicts, null, new Set(state.movedUncounted), new Set(state.movedAgreed));
  assert.equal(outcome(c), "pending");
  assert.equal(state.scores["device-cccc_padpadpadpadpadpadpadpad"].points, 0);
  assert.equal(outcome(a), "confirmed");
  assert.equal(outcome(b), "confirmed");
  assert.equal(state.scores["device-aaaa_padpadpadpadpadpadpadpad"].points, 2);
});

const movedBody = (id, deviceId, extra = {}) => ({
  id, deviceId, kind: "tree", target: "tree:42", status: "MOVED", targetLat: LISTED.lat, targetLon: LISTED.lon,
  lat: TRUE_SPOT.lat, lon: TRUE_SPOT.lon, newLat: TRUE_SPOT.lat, newLon: TRUE_SPOT.lon, accuracy: 10, ...extra,
});
const post = (body) => reportEndpoint.handler({ httpMethod: "POST", body: JSON.stringify(body) });

test("a counted moved correction reads back to its author as counted, an uncounted one as far", async () => {
  const store = memoryStore();
  reportEndpoint.setStore(store);
  try {
    for (const body of [movedBody("report-0001", "device-aaaa_padpadpadpadpadpadpadpad"), movedBody("report-0002", "device-bbbb_padpadpadpadpadpadpadpad"),
      movedBody("report-0003", "device-cccc_padpadpadpadpadpadpadpad", { newLat: TRUE_SPOT.lat + 3500 / 111195, lat: TRUE_SPOT.lat + 3500 / 111195 }),
      movedBody("report-0004", "device-dddd_padpadpadpadpadpadpadpad", { newLat: TRUE_SPOT.lat + 3500 / 111195, lat: TRUE_SPOT.lat + 3500 / 111195 })]) {
      assert.equal((await post(body)).statusCode, 200);
    }
    const computed = await rebuildComputed(store, { fetchJson: registerFetch() });
    const outcome = async (device) => {
      const [mine] = await store.get(`mine/${device}`);
      const movedUncounted = new Set(computed.movedUncounted);
      const movedAgreed = new Set(computed.movedAgreed);
      return consensus.reportOutcome(mine, computed.overlay[consensus.canonicalTarget(mine)], computed.conflicts, null, movedUncounted, movedAgreed);
    };
    assert.equal(await outcome("device-aaaa_padpadpadpadpadpadpadpad"), "confirmed");
    assert.equal(await outcome("device-cccc_padpadpadpadpadpadpadpad"), "far");
  } finally { reportEndpoint.setStore(null); }
});

test("a verify without target coordinates is rejected with 400; out-of-range coordinates and bad MOVED positions are still rejected", async () => {
  reportEndpoint.setStore(memoryStore());
  try {
    const verify = { id: "report-0010", deviceId: "device-aaaa_padpadpadpadpadpadpadpad", kind: "tree", target: "tree:42", status: "VERIFIED", lat: LISTED.lat, lon: LISTED.lon };
    assert.equal((await post(verify)).statusCode, 400);
    assert.equal((await post({ ...verify, id: "report-0011", targetLat: 95, targetLon: LISTED.lon })).statusCode, 400);
    assert.equal((await post({ ...verify, id: "report-0012", targetLat: LISTED.lat, targetLon: "abc" })).statusCode, 400);
    assert.equal((await post(movedBody("report-0013", "device-aaaa_padpadpadpadpadpadpadpad", { newLat: 95 }))).statusCode, 400);
    assert.equal((await post(movedBody("report-0014", "device-aaaa_padpadpadpadpadpadpadpad", { newLon: 5 }))).statusCode, 400);
  } finally { reportEndpoint.setStore(null); }
});

test("tree verify and not-here reports with no target position are rejected and never confirm or score, even from two devices", async () => {
  const store = memoryStore();
  reportEndpoint.setStore(store);
  try {
    const here = { lat: LISTED.lat, lon: LISTED.lon, accuracy: 10 };
    const bodies = [
      { kind: "tree", target: "tree:42", status: "VERIFIED" },
      { kind: "tree", target: "tree:42", status: "NOT_HERE" },
    ];
    let n = 0;
    for (const b of bodies) {
      for (const device of ["device-aaaa_padpadpadpadpadpadpadpad", "device-bbbb_padpadpadpadpadpadpadpad"]) {
        n += 1;
        assert.equal((await post({ id: `report-9${String(n).padStart(3, "0")}`, deviceId: device, ...b, ...here })).statusCode, 400, `${b.status} ${device}`);
      }
    }
    const computed = await rebuildComputed(store, { fetchJson: registerFetch() });
    assert.deepEqual(Object.keys(computed.overlay), []);
    for (const device of ["device-aaaa_padpadpadpadpadpadpadpad", "device-bbbb_padpadpadpadpadpadpadpad"]) {
      const shard = await store.get("scores/" + require("../netlify/functions/lib/community-computed.js").scoreShard(device));
      assert.ok(!shard || !shard.scores[device] || !shard.scores[device].points);
    }
  } finally { reportEndpoint.setStore(null); }
});

test("a new tree report with no target coordinates but a position, accuracy and tag is still accepted", async () => {
  reportEndpoint.setStore(memoryStore());
  try {
    const res = await post({ id: "report-0020", deviceId: "device-aaaa_padpadpadpadpadpadpadpad", kind: "tree", target: "new:tree-1", status: "NEW_TREE", lat: LISTED.lat, lon: LISTED.lon, accuracy: 10, tagNumber: "123" });
    assert.equal(res.statusCode, 200);
  } finally { reportEndpoint.setStore(null); }
});

test("a verify with target coordinates and a nearby reporter still counts and scores", async () => {
  const store = memoryStore();
  reportEndpoint.setStore(store);
  try {
    for (const [i, device] of ["device-aaaa_padpadpadpadpadpadpadpad", "device-bbbb_padpadpadpadpadpadpadpad"].entries()) {
      const res = await post({ id: `report-003${i}`, deviceId: device, kind: "tree", target: "tree:42", status: "VERIFIED", targetLat: LISTED.lat, targetLon: LISTED.lon, lat: LISTED.lat, lon: LISTED.lon, accuracy: 10 });
      assert.equal(res.statusCode, 200);
    }
    const computed = await rebuildComputed(store, { fetchJson: registerFetch() });
    assert.equal(computed.overlay["tree:42"].n, 2);
    const shard = await store.get("scores/" + require("../netlify/functions/lib/community-computed.js").scoreShard("device-aaaa_padpadpadpadpadpadpadpad"));
    assert.ok(shard.scores["device-aaaa_padpadpadpadpadpadpadpad"].points > 0);
  } finally { reportEndpoint.setStore(null); }
});

test("a register outage keeps the published moved entry and does not count claims made during it", async () => {
  const store = memoryStore();
  reportEndpoint.setStore(store);
  try {
    await post(movedBody("report-0001", "device-aaaa_padpadpadpadpadpadpadpad"));
    await post(movedBody("report-0002", "device-bbbb_padpadpadpadpadpadpadpad"));
    const before = await rebuildComputed(store, { fetchJson: registerFetch() });
    assert.equal(before.overlay["tree:42"].s, "questioned");
    await post(movedBody("report-0003", "device-cccc_padpadpadpadpadpadpadpad", { target: "tree:43" }));
    await post(movedBody("report-0004", "device-dddd_padpadpadpadpadpadpadpad", { target: "tree:43" }));
    const during = await rebuildComputed(store, { fetchJson: registerFetch(true) });
    assert.deepEqual(during.overlay["tree:42"], before.overlay["tree:42"], "the public overlay does not flap");
    assert.equal(during.overlay["tree:43"], undefined, "a claim newly made in the outage does not count");
    assert.equal((await store.get("scores/" + require("../netlify/functions/lib/community-computed.js").scoreShard("device-aaaa_padpadpadpadpadpadpadpad"))).scores["device-aaaa_padpadpadpadpadpadpadpad"].points, 2);
    const after = await rebuildComputed(store, { fetchJson: registerFetch() });
    assert.equal(after.overlay["tree:43"].s, "questioned");
  } finally { reportEndpoint.setStore(null); }
});

test("a register outage keeps a published moved entry even when the stored snapshot has no list of agreed claims", async () => {
  const store = memoryStore();
  reportEndpoint.setStore(store);
  try {
    await post(movedBody("report-0001", "device-aaaa_padpadpadpadpadpadpadpad"));
    await post(movedBody("report-0002", "device-bbbb_padpadpadpadpadpadpadpad"));
    const before = await rebuildComputed(store, { fetchJson: registerFetch() });
    assert.equal(before.overlay["tree:42"].s, "questioned");
    const stored = await store.get("computed");
    delete stored.movedAgreed; // a snapshot published before the agreed ids were kept
    await store.put("computed", stored);
    const during = await rebuildComputed(store, { fetchJson: registerFetch(true) });
    assert.deepEqual(during.overlay["tree:42"], before.overlay["tree:42"], "the moved tree stays moved through the outage");
  } finally { reportEndpoint.setStore(null); }
});

test("an earlier moved claim by the same device that the register cannot reach reads far", () => {
  const first = moved("report-0001", "device-aaaa_padpadpadpadpadpadpadpad", { ts: 1, ...at(3500) });
  const second = moved("report-0002", "device-aaaa_padpadpadpadpadpadpadpad", { ts: 2 });
  const state = compute([first, second]);
  assert.equal(consensus.reportOutcome(first, undefined, [], null, new Set(state.movedUncounted), new Set(state.movedAgreed)), "far");
});
