// The admin-only Community leaderboard: built at snapshot rebuild, served only to admins.
"use strict";

process.env.ADMIN_PASSWORD = "leaderboard-test-password";
process.env.BRANCH = "leaderboard-test";
delete process.env.CONTEXT;
delete process.env.NETLIFY;
delete process.env.AWS_LAMBDA_FUNCTION_NAME;

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { rebuildComputed, loadAdminLeaderboard } = require("../netlify/functions/lib/community-computed");
const { openStore, communityLocalDir } = require("../netlify/functions/lib/community-store");
const overlay = require("../netlify/functions/community-overlay");

function memoryStore(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    async get(key) { return data.has(key) ? JSON.parse(JSON.stringify(data.get(key))) : null; },
    async put(key, value) { data.set(key, JSON.parse(JSON.stringify(value))); },
    async list(prefix) { return [...data.keys()].filter((k) => k.startsWith(prefix)); },
    async delete(key) { data.delete(key); },
  };
}

let seq = 0;
// A near, valid report; each call targets its own tree unless told otherwise.
function report(deviceId, overrides = {}) {
  seq += 1;
  const n = overrides.n || seq;
  return {
    id: `report-${String(seq).padStart(6, "0")}`, deviceId, kind: "tree", target: `tree:${n}`, status: "VERIFIED",
    targetLat: 51.64, targetLon: 0.01, lat: 51.64, lon: 0.01, ts: 1000 + seq, ...overrides,
  };
}

async function seed(store, reports) {
  let i = 0;
  for (const r of reports) await store.put(`reports/${i++}`, r);
}

test("one account's linked devices become one leaderboard row with their points added together", async () => {
  const store = memoryStore({ "devicelink/phone-device": { account: "acct-1" }, "devicelink/laptop-device": { account: "acct-1" } });
  await seed(store, [report("phone-device"), report("laptop-device"), report("solo-device")]);
  await rebuildComputed(store);
  const board = await loadAdminLeaderboard(store);
  assert.equal(board.total, 2);
  assert.equal(board.rows.length, 2);
  assert.equal(board.rows[0].points, 2);
  assert.equal(board.rows[0].reports, 2);
  assert.equal(board.rows[1].points, 1);
});

test("a contributor is named by the note on their beta code, otherwise by a short Community ID that hides the device id", async () => {
  const store = memoryStore({
    "devicelink/phone-device": { account: "acct-1" },
    "beta-code/a234e": { note: "Priya", claimedBy: "acct-1" },
    "beta-code/b345f": { note: "Open code, nobody yet" },
  });
  await seed(store, [report("phone-device"), report("device-secret-1234")]);
  await rebuildComputed(store);
  const board = await loadAdminLeaderboard(store);
  const names = board.rows.map((r) => r.name).sort();
  assert.ok(names.includes("Priya"));
  const anon = board.rows.find((r) => r.name !== "Priya");
  assert.match(anon.name, /^Community ID [0-9a-f]{8}$/);
  const text = JSON.stringify(board);
  assert.ok(!text.includes("device-secret-1234") && !text.includes("acct-1") && !text.includes("a234e"));
});

test("a revoked beta code still names the person who claimed it", async () => {
  const store = memoryStore({ "beta-code/a234e": { note: "Old friend", claimedBy: "device-zzzz" }, "beta-revoked/a234e": { at: 5 } });
  await seed(store, [report("device-zzzz")]);
  await rebuildComputed(store);
  assert.equal((await loadAdminLeaderboard(store)).rows[0].name, "Old friend");
});

test("rows are ordered by points, then by a stable key, and carry the rank name and counts", async () => {
  const reports = [];
  for (const id of ["device-b", "device-a", "device-c"]) reports.push(report(id));
  for (let i = 0; i < 6; i += 1) reports.push(report("device-top"));
  const store = memoryStore();
  await seed(store, reports);
  await rebuildComputed(store);
  const first = await loadAdminLeaderboard(store);
  assert.deepEqual(first.rows.map((r) => r.rank), [1, 2, 3, 4]);
  assert.equal(first.rows[0].points, 6);
  assert.equal(first.rows[0].rankName, "Sapling");
  assert.equal(first.rows[0].verified, 6);
  assert.equal(first.rows[1].rankName, "Seedling");
  await rebuildComputed(store);
  assert.deepEqual((await loadAdminLeaderboard(store)).rows.map((r) => r.name), first.rows.map((r) => r.name), "ties keep their order across rebuilds");
});

test("the leaderboard keeps the top 50 and says how many contributors there are in total", async () => {
  const store = memoryStore();
  const reports = [];
  for (let i = 0; i < 53; i += 1) reports.push(report(`device-${String(i).padStart(3, "0")}`));
  await seed(store, reports);
  await rebuildComputed(store);
  const board = await loadAdminLeaderboard(store);
  assert.equal(board.rows.length, 50);
  assert.equal(board.total, 53);
  assert.ok(board.generatedAt > 0);
});

test("with no points yet the leaderboard is empty", async () => {
  const store = memoryStore();
  await rebuildComputed(store);
  const board = await loadAdminLeaderboard(store);
  assert.deepEqual(board.rows, []);
  assert.equal(board.total, 0);
});

async function call(query, headers = {}) {
  return overlay.handler({ httpMethod: "GET", queryStringParameters: query, headers });
}

test("the admin overlay request returns the leaderboard with the admin password and 401 without it", async () => {
  const dir = communityLocalDir();
  fs.rmSync(dir, { recursive: true, force: true });
  try {
    const store = openStore({});
    await seed(store, [report("device-admin-view")]);
    await store.put("beta-code/a234e", { note: "Simon", claimedBy: "device-admin-view" });
    await rebuildComputed(store);
    assert.equal((await call({ admin: "1" })).statusCode, 401);
    assert.equal((await call({ admin: "1" }, { authorization: "Bearer wrong" })).statusCode, 401);
    const ok = await call({ admin: "1" }, { authorization: `Bearer ${process.env.ADMIN_PASSWORD}` });
    assert.equal(ok.statusCode, 200);
    const body = JSON.parse(ok.body);
    assert.equal(body.leaderboard.rows[0].name, "Simon");
    assert.equal(typeof body.devices, "number", "the usual figures are still there");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("no beta note or contributor name appears on any public overlay response", async () => {
  const dir = communityLocalDir();
  fs.rmSync(dir, { recursive: true, force: true });
  try {
    const store = openStore({});
    await seed(store, [report("device-public-view")]);
    await store.put("beta-code/a234e", { note: "Private Person", claimedBy: "device-public-view" });
    await rebuildComputed(store);
    for (const query of [{}, { me: "device-public-view" }, { me: "device-public-view", list: "1" }]) {
      const res = await call(query);
      assert.equal(res.statusCode, 200);
      assert.ok(!/Private Person|leaderboard|Community ID/.test(res.body), JSON.stringify(query));
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
