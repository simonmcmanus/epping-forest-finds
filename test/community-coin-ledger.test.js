"use strict";

// Coins a person has earned stay earned, a City register reward needs a real change in the register, there is one
// reward per person, and a failed storage read stops a run instead of reading as "no rewards yet"
// (spec-community.md, "Scores" and "Rewards"; docs/community-points.md).

const test = require("node:test");
const assert = require("node:assert/strict");

const { rebuildComputed, loadScore } = require("../netlify/functions/lib/community-computed.js");
const { runValidation } = require("../netlify/functions/lib/community-validation.js");
const { deleteCommunityData } = require("../netlify/functions/lib/community-delete.js");
const { mergeScores } = require("../netlify/functions/lib/community-account.js");
const reportEndpoint = require("../netlify/functions/community-report.js");

const dev = (n) => `device-ledg0${n}_padpadpadpadpadpadpadpad`;
const HERE = { lat: 51.64, lon: 0.01 };
const NORTH = { lat: 51.641, lon: 0.01 }; // about 110 m north of HERE
let seq = 0;
function report(overrides) {
  seq += 1;
  return {
    id: `ledger-${String(seq).padStart(5, "0")}`, deviceId: dev(1), kind: "tree", target: "tree:1", status: "VERIFIED",
    targetLat: HERE.lat, targetLon: HERE.lon, lat: HERE.lat, lon: HERE.lon, ts: Date.now() - 100000 + seq, ...overrides,
  };
}

// A store that behaves like the deployed one: `get` turns a storage failure into "nothing there", `getStrict` throws.
function memoryStore() {
  const data = new Map();
  const store = {
    data,
    failRead: null, // (key) => boolean
    failWrite: null,
    async get(key) { return !store.failRead?.(key) && data.has(key) ? JSON.parse(JSON.stringify(data.get(key))) : null; },
    async getStrict(key) {
      if (store.failRead?.(key)) throw new Error(`storage read failed: ${key}`);
      return data.has(key) ? JSON.parse(JSON.stringify(data.get(key))) : null;
    },
    async put(key, value) {
      if (store.failWrite?.(key)) throw new Error(`storage write failed: ${key}`);
      data.set(key, JSON.parse(JSON.stringify(value)));
    },
    async list(prefix) { return [...data.keys()].filter((k) => k.startsWith(prefix)); },
    async delete(key) { data.delete(key); },
    // Compare-and-set like the deployed store: fn is re-run on the fresh value if the key changed while it ran.
    versions: new Map(),
    async update(key, fn) {
      for (;;) {
        const seen = store.versions.get(key) || 0;
        const next = await fn(data.has(key) ? JSON.parse(JSON.stringify(data.get(key))) : null);
        if ((store.versions.get(key) || 0) !== seen) continue;
        if (store.failWrite?.(key)) throw new Error(`storage write failed: ${key}`);
        data.set(key, JSON.parse(JSON.stringify(next)));
        store.versions.set(key, seen + 1);
        return next;
      }
    },
  };
  const put = store.put;
  store.put = async (key, value) => { await put(key, value); store.versions.set(key, (store.versions.get(key) || 0) + 1); };
  return store;
}
const addReports = async (store, reports) => { for (const r of reports) await store.put(`reports/${r.id}`, r); };
const link = (store, account, ...devices) => Promise.all(devices.map((d) => store.put(`devicelink/${d}`, { account })));
const total = async (store, ...devices) => mergeScores(await Promise.all(devices.map((d) => loadScore(store, d)))).points;
// Waits (spinning, at most one clock tick) until the clock reads a later millisecond, so "after" is strictly after.
const tick = () => { const t = Date.now(); while (Date.now() === t) { /* next millisecond */ } };

// A register: records [{ rn, tag, lat, lon }]; `version` changes its signature without changing what it holds.
const registerOf = (records, version = 1) => async (path) => {
  if (path.endsWith("index.json")) return { generatedAt: `v${version}`, sourceGeneratedAt: "s", recordCount: records.length, chunks: [{ url: "chunk.json" }] };
  return { trees: records.map((t) => ({ recordNumber: t.rn, tagNumber: t.tag || "0", latitude: t.lat ?? HERE.lat, longitude: t.lon ?? HERE.lon })) };
};

// --- a failed read aborts the run ---

test("a failed read of the stored rewards stops the rebuild and leaves every score as it was", async () => {
  const store = memoryStore();
  await store.put("validations", { items: [{ kind: "register", deviceId: dev(1), target: "tree:9", status: "NOT_HERE" }, { kind: "placeConfirmed", deviceId: dev(1), issue: 3 }], register: { signature: "s", seenAt: 1 }, processedIssues: {} });
  await addReports(store, [report({})]);
  await rebuildComputed(store);
  assert.equal((await loadScore(store, dev(1))).points, 1 + 1 + 10 + 3);
  const before = JSON.stringify([...store.data.entries()]);

  store.failRead = (key) => key === "validations";
  await assert.rejects(rebuildComputed(store), /storage read failed/);
  assert.equal(JSON.stringify([...store.data.entries()]), before, "nothing was rewritten");
  store.failRead = null;
  assert.equal((await loadScore(store, dev(1))).points, 15, "the score is still there");
});

test("a failed read in the daily register check stops it and keeps the stored rewards", async () => {
  const store = memoryStore();
  const state = { items: [{ kind: "register", deviceId: dev(1), target: "tree:9", status: "NOT_HERE" }], register: { signature: "s", seenAt: 1 }, processedIssues: {} };
  await store.put("validations", state);
  store.failRead = (key) => key === "validations";
  await assert.rejects(runValidation({ store, fetchJson: registerOf([{ rn: "1" }]), github: null }), /storage read failed/);
  store.failRead = null;
  assert.deepEqual((await store.get("validations")).items, state.items);
});

test("a deletion made while the register check is running is not undone when the check saves", async () => {
  const store = memoryStore();
  const reward = (n) => ({ kind: "register", deviceId: dev(n), target: "tree:9", status: "NOT_HERE" });
  await store.put("validations", { items: [reward(1), reward(2)], register: null, processedIssues: {} });
  const register = registerOf([{ rn: "1" }]);
  let deleted = false;
  const fetchJson = async (url) => {
    if (!deleted) { deleted = true; await deleteCommunityData(store, { deviceId: dev(1) }); }
    return register(url);
  };
  await runValidation({ store, fetchJson, github: null });
  assert.deepEqual((await store.get("validations")).items.map((item) => item.deviceId), [dev(2)]);
});

const rewardOf = (n, target = "tree:9") => ({ kind: "register", deviceId: dev(n), target, status: "NOT_HERE" });
const storedRewards = async (store) => (await store.get("validations")).items.map((item) => `${item.deviceId} ${item.target}`);

test("a deletion that lands as the register check is saving is not undone", async () => {
  const store = memoryStore();
  await store.put("validations", { items: [rewardOf(1), rewardOf(2)], register: null, processedIssues: {} });
  // The check has read the stored rewards and the tombstones when the deletion lands.
  let deleted = false;
  const racing = Object.create(store);
  racing.list = async (prefix) => {
    const keys = await store.list(prefix);
    if (prefix === "deleted-coins/" && !deleted) { deleted = true; await deleteCommunityData(store, { deviceId: dev(1) }); }
    return keys;
  };
  await runValidation({ store: racing, fetchJson: registerOf([{ rn: "1" }]), github: null });
  assert.ok(deleted);
  assert.deepEqual(await storedRewards(store), [`${dev(2)} tree:9`]);
});

test("a register check that saves as soon as a deletion has removed rewards does not bring them back", async () => {
  const store = memoryStore();
  await store.put("validations", { items: [rewardOf(1), rewardOf(2)], register: null, processedIssues: {} });
  let started;
  let release;
  const reading = new Promise((resolve) => { started = resolve; });
  const gate = new Promise((resolve) => { release = resolve; });
  const register = registerOf([{ rn: "1" }]);
  const run = runValidation({ store, fetchJson: async (url) => { started(); await gate; return register(url); }, github: null });
  await reading; // the check holds the rewards as they were before the deletion
  const finishRun = async (key) => { if (key === "validations") { release(); await run; } };
  const deleting = Object.create(store);
  deleting.put = async (key, value) => { await store.put(key, value); await finishRun(key); };
  deleting.update = async (key, fn) => { const next = await store.update(key, fn); await finishRun(key); return next; };
  await deleteCommunityData(deleting, { deviceId: dev(1) });
  assert.deepEqual(await storedRewards(store), [`${dev(2)} tree:9`]);
});

test("a reward saved while a deletion is removing another device's rewards is kept", async () => {
  const store = memoryStore();
  await store.put("validations", { items: [rewardOf(1), rewardOf(2)], register: null, processedIssues: {} });
  let saved = false;
  const racing = Object.create(store);
  racing.getStrict = async (key) => {
    const value = await store.getStrict(key);
    if (key === "validations" && !saved) { saved = true; await store.put(key, { ...value, items: [...value.items, rewardOf(2, "tree:10")] }); }
    return value;
  };
  const summary = await deleteCommunityData(racing, { deviceId: dev(1) });
  assert.ok(saved);
  assert.equal(summary.rewards, 1);
  assert.deepEqual(await storedRewards(store), [`${dev(2)} tree:9`, `${dev(2)} tree:10`]);
});

// --- a register reward needs a real change in the register ---

const newTreeReport = (overrides) => report({ status: "NEW_TREE", target: undefined, tagNumber: "4821", accuracy: 8, ...overrides });

test("a register re-published with the same contents pays nothing for reports it already agreed with", async () => {
  const store = memoryStore();
  const records = [{ rn: "77", tag: "4821" }, { rn: "78", tag: "5000", lat: HERE.lat, lon: HERE.lon }];
  await runValidation({ store, fetchJson: registerOf(records, 1), github: null, now: 1000 }); // baseline
  await addReports(store, [
    newTreeReport({ ts: 900 }), // its tag is already in the register
    report({ status: "NOT_HERE", target: "tree:999", ts: 900 }), // a record the register never had
    report({ status: "MOVED", target: "tree:78", targetLat: HERE.lat - 0.001, targetLon: HERE.lon, newLat: HERE.lat, newLon: HERE.lon, accuracy: 5, ts: 900 }),
  ]);
  const summary = await runValidation({ store, fetchJson: registerOf(records, 2), github: null, now: 3000 }); // same data, new signature
  assert.equal(summary.newRegisterRewards, 0);
  assert.equal((await loadScore(store, dev(1))).validated, 0);
  assert.ok(await store.get("register-snapshot"), "the register is kept for the next comparison");
});

test("a register update that adds the tag, drops the record or moves the tree pays the report that said so", async () => {
  const store = memoryStore();
  const before = [{ rn: "77", tag: "1111" }, { rn: "78", tag: "2222", lat: HERE.lat - 0.001 }];
  await runValidation({ store, fetchJson: registerOf(before, 1), github: null, now: 1000 });
  await addReports(store, [
    newTreeReport({ ts: 900 }),
    report({ status: "NOT_HERE", target: "tree:77", ts: 900, deviceId: dev(2) }),
    report({ status: "MOVED", target: "tree:78", targetLat: HERE.lat - 0.001, targetLon: HERE.lon, newLat: HERE.lat, newLon: HERE.lon, accuracy: 5, ts: 900, deviceId: dev(3) }),
  ]);
  const after = [{ rn: "78", tag: "2222", lat: HERE.lat, lon: HERE.lon }, { rn: "90", tag: "4821" }];
  const summary = await runValidation({ store, fetchJson: registerOf(after, 2), github: null, now: 3000 });
  assert.equal(summary.newRegisterRewards, 3);
  for (const n of [1, 2, 3]) assert.equal((await loadScore(store, dev(n))).validated, 1, `device ${n}`);
});

test("the first run that finds a changed register with no saved copy of the old one only saves it", async () => {
  const store = memoryStore();
  await store.put("validations", { items: [], register: { signature: "old|old|1", seenAt: 1 }, lastRegisterCheckAt: 1, processedIssues: {} });
  await addReports(store, [report({ status: "NOT_HERE", target: "tree:77", ts: 0 })]);
  const first = await runValidation({ store, fetchJson: registerOf([], 2), github: null, now: 1000 });
  assert.equal(first.newRegisterRewards, 0, "nothing to compare against, so nothing is paid");
  assert.ok(await store.get("register-snapshot"));
  // The next change is compared with what was just saved.
  await runValidation({ store, fetchJson: registerOf([{ rn: "77" }], 3), github: null, now: 2000 });
  await addReports(store, [report({ id: "ledger-second-01", status: "NOT_HERE", target: "tree:77", ts: 1500, deviceId: dev(2) })]);
  const second = await runValidation({ store, fetchJson: registerOf([], 4), github: null, now: 3000 });
  assert.equal(second.newRegisterRewards, 2, "both reports about the record that was in the saved copy and is now gone");
});

test("a register copy that cannot be saved stops the run, and the next run neither loses nor repeats the reward", async () => {
  const store = memoryStore();
  await runValidation({ store, fetchJson: registerOf([{ rn: "77" }], 1), github: null, now: 1000 });
  await addReports(store, [report({ status: "NOT_HERE", target: "tree:77", ts: 900 })]);
  store.failWrite = (key) => key === "register-snapshot";
  await assert.rejects(runValidation({ store, fetchJson: registerOf([], 2), github: null, now: 3000 }), /storage write failed/);
  store.failWrite = null;
  const retry = await runValidation({ store, fetchJson: registerOf([], 2), github: null, now: 4000 });
  assert.equal(retry.newRegisterRewards, 0, "the reward was kept by the failed run, so it is not found again");
  assert.equal((await loadScore(store, dev(1))).points, 10, "paid exactly once");
  assert.equal((await store.get("register-snapshot")).signature, "v2|s|0", "the copy is saved now");
});

test("rewards a run found are paid next time when the run could not save its rewards", async () => {
  const store = memoryStore();
  await runValidation({ store, fetchJson: registerOf([{ rn: "77" }], 1), github: null, now: 1000 });
  await addReports(store, [report({ status: "NOT_HERE", target: "tree:77", ts: 900 })]);
  store.failWrite = (key) => key === "validations";
  await assert.rejects(runValidation({ store, fetchJson: registerOf([], 2), github: null, now: 3000 }), /storage write failed/);
  store.failWrite = null;
  const retry = await runValidation({ store, fetchJson: registerOf([], 2), github: null, now: 4000 });
  assert.equal(retry.newRegisterRewards, 1, "the old register is still the one to compare with");
  assert.equal((await loadScore(store, dev(1))).points, 10);
});

test("one new tree is paid once however many targets its reports carried", async () => {
  const store = memoryStore();
  await runValidation({ store, fetchJson: registerOf([{ rn: "77", tag: "1111" }], 1), github: null, now: 1000 });
  await addReports(store, [0, 1, 2, 3, 4].map((i) => newTreeReport({ target: `x${i}`, ts: 900 + i })));
  const summary = await runValidation({ store, fetchJson: registerOf([{ rn: "77", tag: "1111" }, { rn: "78", tag: "4821" }], 2), github: null, now: 3000 });
  assert.equal(summary.newRegisterRewards, 1);
  assert.equal((await loadScore(store, dev(1))).points, 1 + 10);
});

test("a new-tree report keeps no target, however large the one it was sent with", async () => {
  const store = memoryStore();
  reportEndpoint.setStore(store);
  try {
    const body = { id: "ledger-new-tree-1", deviceId: dev(1), kind: "tree", status: "NEW_TREE", tagNumber: "4821", target: "x".repeat(200000), lat: HERE.lat, lon: HERE.lon, accuracy: 5 };
    const result = await reportEndpoint.handler({ httpMethod: "POST", body: JSON.stringify(body), headers: {} });
    assert.equal(result.statusCode, 200);
    const stored = await store.get("reports/ledger-new-tree-1");
    assert.equal(stored.target, undefined);
    assert.ok(JSON.stringify(stored).length < 2000);
    const tooLong = await reportEndpoint.handler({ httpMethod: "POST", body: JSON.stringify({ ...body, id: "ledger-verify-0001", status: "VERIFIED", target: `tree:${"9".repeat(200000)}`, targetLat: HERE.lat, targetLon: HERE.lon }), headers: {} });
    assert.equal(tooLong.statusCode, 400, "an oversized target of any other report is refused");
    assert.equal(await store.get("reports/ledger-verify-0001"), null);
  } finally { reportEndpoint.setStore(null); }
});

// --- earned coins stay earned ---

const treeRegister = registerOf([{ rn: "1", tag: "0" }, { rn: "5", tag: "0" }, { rn: "7", tag: "0" }]);

test("coins an adventure paid stay when the same account's other device later verifies that tree", async () => {
  const store = memoryStore();
  await link(store, "acc", dev(1), dev(2));
  await addReports(store, [report({ target: "tree:5", adventure: true })]);
  await rebuildComputed(store, { fetchJson: treeRegister });
  assert.equal(await total(store, dev(1), dev(2)), 10 + 1);
  await addReports(store, [report({ deviceId: dev(2), target: "tree:5" })]);
  await rebuildComputed(store, { fetchJson: treeRegister });
  assert.equal(await total(store, dev(1), dev(2)), 11, "the tablet's check does not take the adventure coins away");
});

test("coins an adventure paid stay when the register drops the tree", async () => {
  const store = memoryStore();
  await addReports(store, [report({ target: "tree:5", adventure: true })]);
  await rebuildComputed(store, { fetchJson: treeRegister });
  assert.equal((await loadScore(store, dev(1))).points, 11);
  await rebuildComputed(store, { fetchJson: registerOf([{ rn: "1" }]) });
  assert.equal((await loadScore(store, dev(1))).points, 11);
});

test("a moved-tree confirmation coin stays when later verifies end the moved claim", async () => {
  const store = memoryStore();
  const moved = (n) => report({ deviceId: dev(n), status: "MOVED", target: "tree:7", lat: NORTH.lat, lon: NORTH.lon, newLat: NORTH.lat, newLon: NORTH.lon, accuracy: 5 });
  await addReports(store, [moved(1), moved(2), report({ deviceId: dev(3), status: "MOVED_CONFIRMED", target: "tree:7", lat: NORTH.lat, lon: NORTH.lon, accuracy: 5 })]);
  await rebuildComputed(store, { fetchJson: treeRegister });
  assert.equal((await loadScore(store, dev(3))).points, 10, "the confirmer is paid");
  const claimer = (await loadScore(store, dev(1))).points;
  assert.ok(claimer > 0);
  await addReports(store, [report({ deviceId: dev(4), target: "tree:7" }), report({ deviceId: dev(5), target: "tree:7" })]);
  await rebuildComputed(store, { fetchJson: treeRegister });
  assert.equal((await loadScore(store, dev(3))).points, 10);
  assert.equal((await loadScore(store, dev(1))).points, claimer);
});

test("merging two accounts does not take coins either had earned", async () => {
  const store = memoryStore();
  const reports = [];
  for (let i = 1; i <= 4; i++) reports.push(report({ target: `tree:${i}` }), report({ deviceId: dev(2), target: `tree:${i}` }));
  await addReports(store, reports);
  await rebuildComputed(store);
  const separate = (await total(store, dev(1))) + (await total(store, dev(2)));
  assert.ok(separate > 0);
  await link(store, "merged", dev(1), dev(2));
  await rebuildComputed(store);
  assert.equal(await total(store, dev(1), dev(2)), separate);
});

test("a rebuild never lowers a device's points, and every score stays a whole number", async () => {
  const store = memoryStore();
  await addReports(store, [report({}), report({ deviceId: dev(2) })]);
  await rebuildComputed(store);
  const first = await total(store, dev(1), dev(2));
  await store.delete([...store.data.keys()].find((k) => k.startsWith("reports/"))); // a report goes missing from the ledger
  store.data.delete("ledger-cache/index");
  await rebuildComputed(store);
  assert.ok(await total(store, dev(1), dev(2)) >= first, "nothing earned is lost");
  for (const key of store.data.keys()) if (key.startsWith("scores/")) for (const s of Object.values(store.data.get(key).scores)) assert.ok(Number.isInteger(s.points) && s.points >= 0);
});

test("the paid-coin ledger is seeded from the history the first time and then kept", async () => {
  const store = memoryStore();
  await addReports(store, [report({})]);
  assert.equal(await store.get("paid-coins"), null);
  await rebuildComputed(store);
  assert.equal((await store.get("paid-coins")).entries.reduce((n, e) => n + e.p, 0), 2);
});

// --- one reward per person ---

test("linked devices of one account reporting the same new tree or the same place issue are rewarded once", async () => {
  const store = memoryStore();
  await link(store, "acc", dev(1), dev(2));
  await addReports(store, [newTreeReport({ ts: 900 }), newTreeReport({ deviceId: dev(2), ts: 901 })]);
  await store.put("validations", { items: [
    { kind: "register", deviceId: dev(1), target: "new:tree:tag:4821", tag: "4821", status: "NEW_TREE" },
    { kind: "register", deviceId: dev(2), target: "new:tree:tag:4821", tag: "4821", status: "NEW_TREE" },
    { kind: "placeConfirmed", deviceId: dev(1), issue: 7 },
    { kind: "placeConfirmed", deviceId: dev(2), issue: 7 },
    { kind: "fix", deviceId: dev(1), issue: 8 },
    { kind: "fix", deviceId: dev(2), issue: 8 },
  ], register: { signature: "s", seenAt: 1 }, processedIssues: {} });
  await rebuildComputed(store);
  assert.equal(await total(store, dev(1), dev(2)), 1 + 10 + 3 + 1);
  const scores = mergeScores([await loadScore(store, dev(1)), await loadScore(store, dev(2))]);
  assert.equal(scores.validated, 1);
  assert.equal(scores.fixed, 2);
});


// --- data deletion ---

test("deleting a device's data takes its paid coins with it and leaves everyone else's", async () => {
  const store = memoryStore();
  await addReports(store, [report({ target: "tree:1" }), report({ deviceId: dev(2), target: "tree:2" })]);
  await rebuildComputed(store);
  assert.equal((await loadScore(store, dev(1))).points, 2);
  const summary = await deleteCommunityData(store, { deviceId: dev(1) });
  assert.ok(summary.coins >= 1);
  assert.deepEqual([...new Set((await store.get("paid-coins")).entries.map((e) => e.d))], [dev(2)]);
  assert.equal((await loadScore(store, dev(1))).points, 0);
  assert.equal((await loadScore(store, dev(2))).points, 2);
});

test("deleting data stops when the coin ledger cannot be read", async () => {
  const store = memoryStore();
  await addReports(store, [report({})]);
  await rebuildComputed(store);
  store.failRead = (key) => key === "paid-coins";
  await assert.rejects(deleteCommunityData(store, { deviceId: dev(1) }), /storage read failed/);
});

// --- the snapshot time ---

test("a report that lands while a rebuild runs is not stamped as included in it", async () => {
  const store = memoryStore();
  await addReports(store, [report({})]);
  let landed = null;
  const racing = Object.create(store);
  racing.list = async (prefix) => {
    if (prefix === "devicelink/" && !landed) {
      tick();
      landed = report({ id: "ledger-landing-01", deviceId: dev(2), ts: Date.now() });
      await store.put(`reports/${landed.id}`, landed);
    }
    return store.list(prefix);
  };
  const computed = await rebuildComputed(racing);
  assert.ok(landed.ts > computed.generatedAt, "the snapshot is stamped from before the report arrived");
});

// --- an incomplete read of the reports ---

test("a rebuild that could not read every report pays no new coins, so the true first verifier is paid the first-check coin once", async () => {
  const store = memoryStore();
  const first = report({ deviceId: dev(1), target: "tree:5" });
  const later = report({ deviceId: dev(2), target: "tree:5" });
  await addReports(store, [first, later]);
  store.failRead = (key) => key === `reports/${first.id}`;
  await rebuildComputed(store);
  assert.equal((await store.get("paid-coins")), null, "nothing was added to the ledger from a partial read");
  store.failRead = null;
  await rebuildComputed(store);
  const coins = (await store.get("paid-coins")).entries;
  const firstChecks = coins.filter((e) => e.k.startsWith("firstCheck"));
  assert.equal(firstChecks.length, 1, "paid once");
  assert.equal(firstChecks[0].d, dev(1), "to the true first verifier");
});

// --- deletion racing a rebuild ---

test("a deletion between a rebuild's read and its write is not undone: no coins and no score come back", async () => {
  const store = memoryStore();
  await addReports(store, [report({ target: "tree:1" }), report({ deviceId: dev(2), target: "tree:2" })]);
  await rebuildComputed(store);
  // The rebuild has read every report (the deleted device's included) when its device links are listed; the deletion
  // lands then, and the rebuild goes on to write.
  let deleted = false;
  const racing = Object.create(store);
  racing.list = async (prefix) => {
    if (prefix === "devicelink/" && !deleted) {
      deleted = true;
      tick();
      await deleteCommunityData(store, { deviceId: dev(1) });
    }
    return store.list(prefix);
  };
  await rebuildComputed(racing);
  assert.ok(deleted);
  assert.deepEqual([...new Set((await store.get("paid-coins")).entries.map((e) => e.d))], [dev(2)], "no ledger entries for the deleted device");
  assert.equal((await loadScore(store, dev(1))).points, 0);
  assert.equal((await loadScore(store, dev(2))).points, 2);
});

test("a device id that reports again after its data was deleted is paid by the next rebuild", async () => {
  const store = memoryStore();
  await addReports(store, [report({ target: "tree:1" })]);
  await rebuildComputed(store);
  await deleteCommunityData(store, { deviceId: dev(1) });
  assert.ok(await store.get(`deleted-coins/${dev(1)}`), "a tombstone is left");
  await store.put(`deleted-coins/${dev(1)}`, { at: Date.now() - 3 * 60 * 1000 }); // some minutes later
  await addReports(store, [report({ target: "tree:3" })]);
  await rebuildComputed(store);
  assert.equal((await loadScore(store, dev(1))).points, 2);
});

test("a rebuild just after a data deletion does not pay for a deleted report it can still read", async () => {
  const store = memoryStore();
  const gone = report({ target: "tree:1" });
  await addReports(store, [gone, report({ deviceId: dev(2), target: "tree:2" })]);
  await rebuildComputed(store);
  await deleteCommunityData(store, { deviceId: dev(1) });
  tick();
  await addReports(store, [gone]); // a read that lags the deletion still returns it
  await rebuildComputed(store);
  assert.deepEqual([...new Set((await store.get("paid-coins")).entries.map((e) => e.d))], [dev(2)]);
  assert.equal((await loadScore(store, dev(1))).points, 0);
});

test("a rebuild just after a data deletion publishes nothing from deleted reports or rewards it can still read", async () => {
  const store = memoryStore();
  // Place reports, because only they become admin-reports pins (tree reports never do).
  const gone = report({ kind: "place", target: "place:id:node/1", status: "CLOSED" });
  const reward = { kind: "fix", issue: 7, deviceId: dev(1), points: 10 };
  await addReports(store, [gone, report({ deviceId: dev(2), kind: "place", target: "place:id:node/2", status: "CLOSED" })]);
  await deleteCommunityData(store, { deviceId: dev(1) });
  tick();
  await addReports(store, [gone]); // reads that lag the deletion still return the report and the reward record
  await store.put("validations", { items: [reward] });
  const computed = await rebuildComputed(store);
  assert.equal(computed.reportCount, 1);
  assert.deepEqual(Object.keys(computed.overlay).filter((key) => key === "place:id:node/1"), [], "no overlay entry");
  assert.equal(computed.rewards.fix, 0);
  assert.equal((await store.get("admin-stats")).reports, 1);
  assert.deepEqual((await store.get("admin-reports")).pins.map((pin) => pin.key), ["place:id:node/2"]);
});

test("a deletion marker with no usable time is treated as expired and removed", async () => {
  const { loadIgnoredDevices } = require("../netlify/functions/lib/community-coins.js");
  const store = memoryStore();
  await store.put(`deleted-coins/${dev(1)}`, {});
  await store.put(`deleted-coins/${dev(2)}`, { at: "soon" });
  const ignored = await loadIgnoredDevices(store, Date.now());
  assert.equal(ignored.size, 0);
  assert.deepEqual(await store.list("deleted-coins/"), []);
});

test("resetting all community data removes the deletion tombstones too", async () => {
  const { resetCommunityData } = require("../netlify/functions/lib/community-reset.js");
  const store = memoryStore();
  await addReports(store, [report({})]);
  await deleteCommunityData(store, { deviceId: dev(1) });
  await resetCommunityData(store);
  assert.deepEqual(await store.list("deleted-coins/"), []);
});

test("two rebuilds running at once keep each other's coins", async () => {
  const store = memoryStore();
  await addReports(store, [report({ target: "tree:1" })]);
  // Rebuild A has read its reports and the stored ledger (empty) when rebuild B, which sees a newer report, completes
  // and A is about to write.
  let injected = false;
  const runB = async () => {
    if (injected) return;
    injected = true;
    await addReports(store, [report({ deviceId: dev(2), target: "tree:2" })]);
    await rebuildComputed(store);
  };
  const a = Object.create(store);
  a.getStrict = async (key) => { const value = await store.getStrict(key); if (key === "paid-coins") await runB(); return value; };
  a.update = async (key, fn) => store.update(key, async (current) => { const next = await fn(current); if (key === "paid-coins") await runB(); return next; });
  await rebuildComputed(a);
  assert.ok(injected);
  const owners = new Set((await store.get("paid-coins")).entries.map((e) => e.d));
  assert.deepEqual([...owners].sort(), [dev(1), dev(2)]);
});

// --- kept rank: the raised rank targets take no rank away (spec-community.md, "Kept rank") ---

const overlayEndpoint = require("../netlify/functions/community-overlay.js");

async function myScore(store, device) {
  overlayEndpoint.setStore(store);
  try {
    return JSON.parse((await overlayEndpoint.handler({ httpMethod: "GET", queryStringParameters: { me: device }, headers: {} })).body);
  } finally { overlayEndpoint.setStore(null); }
}
// Coins paid before the targets were raised: entries with no marker.
const paidBefore = (n, points, key = "verify|tree:900") => ({ d: dev(n), k: key, p: points });

test("a walker keeps the rank their coins had already reached when the targets went up, and a new walker does not", async () => {
  const store = memoryStore();
  await store.put("paid-coins", { entries: [paidBefore(1, 11)] });
  await addReports(store, [report({ deviceId: dev(2), target: "tree:2" })]);
  await rebuildComputed(store);

  const kept = await myScore(store, dev(1));
  assert.equal(kept.points, 11);
  assert.equal(kept.keptRank, 1, "11 coins was a Sapling before the change");
  assert.ok(!("legacy" in kept), "the earlier coin count is not published");
  const fresh = await myScore(store, dev(2));
  assert.equal(fresh.points, 2);
  assert.equal(fresh.keptRank, 0);

  const board = (await store.get("admin-leaderboard")).rows;
  assert.deepEqual(board.map((r) => r.rankName), ["Sapling", "Seedling"]);
  assert.ok(board.every((r) => !("legacy" in r) && !("keptRank" in r)));
});

test("coins earned after the change never raise the kept rank, however many rebuilds run", async () => {
  const store = memoryStore();
  await store.put("paid-coins", { entries: [paidBefore(1, 4)] });
  await addReports(store, [report({})]);
  await rebuildComputed(store);
  await rebuildComputed(store);
  const score = await myScore(store, dev(1));
  assert.equal(score.points, 6, "4 earlier coins and 2 new ones");
  assert.equal(score.keptRank, 0, "only the 4 earlier coins count, one short of Sapling's old 5");
});

test("a score stored before the change still keeps its rank until the next rebuild", async () => {
  const store = memoryStore();
  await store.put("paid-coins", { entries: [paidBefore(1, 20)] });
  await rebuildComputed(store);
  const shardKey = [...store.data.keys()].find((k) => k.startsWith("scores/"));
  const shard = store.data.get(shardKey);
  delete shard.scores[dev(1)].legacy; // as the previous release stored it
  assert.equal((await myScore(store, dev(1))).keptRank, 2);
});

test("linked devices add their earlier coins together, and deleting the data removes the kept rank", async () => {
  const store = memoryStore();
  await link(store, "acc", dev(1), dev(2));
  await store.put("paid-coins", { entries: [paidBefore(1, 3), paidBefore(2, 3, "verify|tree:901")] });
  await rebuildComputed(store);
  const merged = mergeScores([await loadScore(store, dev(1)), await loadScore(store, dev(2))]);
  assert.equal(merged.legacy, 6);
  assert.equal((await store.get("admin-leaderboard")).rows[0].rankName, "Sapling");

  await deleteCommunityData(store, { deviceId: dev(1) });
  assert.equal((await myScore(store, dev(1))).keptRank, 0);
});

test("a walker with no rank to keep is told so, so a score an older app stores is not judged by the old targets", async () => {
  const store = memoryStore();
  await addReports(store, Array.from({ length: 6 }, (_, i) => report({ target: `tree:${i + 1}` })));
  await rebuildComputed(store);
  const score = await myScore(store, dev(1));
  assert.ok(score.points >= 5, "enough coins to have been a Sapling under the old target");
  assert.equal(score.keptRank, 0);
  const unknown = await myScore(store, dev(9));
  assert.equal(unknown.keptRank, 0, "a device with no coins yet is told the same");
});
