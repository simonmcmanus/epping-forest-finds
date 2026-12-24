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
  const store = memoryStore({ "devicelink/phone-device_padpadpadpadpadpadpadpad": { account: "acct-1" }, "devicelink/laptop-device_padpadpadpadpadpadpadpad": { account: "acct-1" } });
  await seed(store, [report("phone-device_padpadpadpadpadpadpadpad"), report("laptop-device_padpadpadpadpadpadpadpad"), report("solo-device_padpadpadpadpadpadpadpad")]);
  await rebuildComputed(store);
  const board = await loadAdminLeaderboard(store);
  assert.equal(board.total, 2);
  assert.equal(board.rows.length, 2);
  assert.equal(board.rows[0].points, 4);
  assert.equal(board.rows[0].reports, 2);
  assert.equal(board.rows[1].points, 2);
});

test("a contributor is named by the note on their beta code, otherwise by a short Community ID that hides the device id", async () => {
  const store = memoryStore({
    "devicelink/phone-device_padpadpadpadpadpadpadpad": { account: "acct-1" },
    "beta-code/a234e": { note: "Priya", claimedBy: "acct-1" },
    "beta-code/b345f": { note: "Open code, nobody yet" },
  });
  await seed(store, [report("phone-device_padpadpadpadpadpadpadpad"), report("device-secret-1234_padpadpadpadpadpadpadpad")]);
  await rebuildComputed(store);
  const board = await loadAdminLeaderboard(store);
  const names = board.rows.map((r) => r.name).sort();
  assert.ok(names.includes("Priya"));
  const anon = board.rows.find((r) => r.name !== "Priya");
  assert.match(anon.name, /^Community ID [0-9a-f]{8}$/);
  const text = JSON.stringify(board);
  assert.ok(!text.includes("device-secret-1234_padpadpadpadpadpadpadpad") && !text.includes("acct-1") && !text.includes("a234e"));
});

test("a revoked beta code still names the person who claimed it", async () => {
  const store = memoryStore({ "beta-code/a234e": { note: "Old friend", claimedBy: "device-zzzz_padpadpadpadpadpadpadpad" }, "beta-revoked/a234e": { at: 5 } });
  await seed(store, [report("device-zzzz_padpadpadpadpadpadpadpad")]);
  await rebuildComputed(store);
  assert.equal((await loadAdminLeaderboard(store)).rows[0].name, "Old friend");
});

test("rows are ordered by points, then by a stable key, and carry the rank name and counts", async () => {
  const reports = [];
  for (const id of ["device-b_padpadpadpadpadpadpadpad", "device-a_padpadpadpadpadpadpadpad", "device-c_padpadpadpadpadpadpadpad"]) reports.push(report(id));
  for (let i = 0; i < 6; i += 1) reports.push(report("device-top_padpadpadpadpadpadpadpad"));
  const store = memoryStore();
  await seed(store, reports);
  await rebuildComputed(store);
  const first = await loadAdminLeaderboard(store);
  assert.deepEqual(first.rows.map((r) => r.rank), [1, 2, 3, 4]);
  assert.equal(first.rows[0].points, 12);
  assert.equal(first.rows[0].rankName, "Seedling", "12 coins, all paid since the targets went up");
  assert.equal(first.rows[0].verified, 6);
  assert.equal(first.rows[1].rankName, "Seedling");
  await rebuildComputed(store);
  assert.deepEqual((await loadAdminLeaderboard(store)).rows.map((r) => r.name), first.rows.map((r) => r.name), "ties keep their order across rebuilds");
});

test("the leaderboard keeps the top 50 and says how many contributors there are in total", async () => {
  const store = memoryStore();
  const reports = [];
  for (let i = 0; i < 53; i += 1) reports.push(report(`device-${String(i).padStart(3, "0")}_padpadpadpadpadpadpadpad`));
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
    await seed(store, [report("device-admin-view_padpadpadpadpadpadpadpad")]);
    await store.put("beta-code/a234e", { note: "Simon", claimedBy: "device-admin-view_padpadpadpadpadpadpadpad" });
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
    await seed(store, [report("device-public-view_padpadpadpadpadpadpadpad")]);
    await store.put("beta-code/a234e", { note: "Private Person", claimedBy: "device-public-view_padpadpadpadpadpadpadpad" });
    await rebuildComputed(store);
    for (const query of [{}, { me: "device-public-view_padpadpadpadpadpadpadpad" }, { me: "device-public-view_padpadpadpadpadpadpadpad", list: "1" }]) {
      const res = await call(query);
      assert.equal(res.statusCode, 200);
      assert.ok(!/Private Person|leaderboard|Community ID/.test(res.body), JSON.stringify(query));
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

const { buildLeaderboard, rankName } = require("../netlify/functions/lib/community-leaderboard");

test("a claim made by a since-merged sign-in names the account it was merged into", async () => {
  const store = memoryStore({
    "devicelink/phone-device_padpadpadpadpadpadpadpad": { account: "acct-new" },
    "accountalias/acct-old": { to: "acct-new" },
    "beta-code/a234e": { note: "Merged Mo", claimedBy: "acct-old" },
  });
  await seed(store, [report("phone-device_padpadpadpadpadpadpadpad")]);
  await rebuildComputed(store);
  assert.equal((await loadAdminLeaderboard(store)).rows[0].name, "Merged Mo");
});

test("a revoked code claimed by an account with linked devices still names that account's one row", async () => {
  const store = memoryStore({
    "devicelink/phone-device_padpadpadpadpadpadpadpad": { account: "acct-1" }, "devicelink/laptop-device_padpadpadpadpadpadpadpad": { account: "acct-1" },
    "beta-code/a234e": { note: "Revoked Rita", claimedBy: "acct-1" }, "beta-revoked/a234e": { at: 5 },
  });
  await seed(store, [report("phone-device_padpadpadpadpadpadpadpad"), report("laptop-device_padpadpadpadpadpadpadpad")]);
  await rebuildComputed(store);
  const board = await loadAdminLeaderboard(store);
  assert.equal(board.rows.length, 1);
  assert.equal(board.rows[0].name, "Revoked Rita");
  assert.equal(board.rows[0].points, 4);
});

test("people on equal points are listed in account key order whatever order they reported in", async () => {
  const store = memoryStore({
    "beta-code/a234e": { note: "Alice", claimedBy: "device-a_padpadpadpadpadpadpadpad" },
    "beta-code/b345f": { note: "Bob", claimedBy: "device-b_padpadpadpadpadpadpadpad" },
    "beta-code/c456g": { note: "Cara", claimedBy: "device-c_padpadpadpadpadpadpadpad" },
  });
  await seed(store, [report("device-c_padpadpadpadpadpadpadpad"), report("device-a_padpadpadpadpadpadpadpad"), report("device-b_padpadpadpadpadpadpadpad")]);
  await rebuildComputed(store);
  assert.deepEqual((await loadAdminLeaderboard(store)).rows.map((r) => r.name), ["Alice", "Bob", "Cara"]);
});

test("rank names change exactly at 25, 60, 120, 250, 500 and 1000 points", async () => {
  const points = [24, 25, 59, 60, 119, 120, 249, 250, 499, 500, 999, 1000];
  const scores = Object.fromEntries(points.map((p) => [`device-${p}_padpadpadpadpadpadpadpad`, { points: p }]));
  const board = await buildLeaderboard(memoryStore(), scores, {});
  const byPoints = Object.fromEntries(board.rows.map((r) => [r.points, r.rankName]));
  assert.deepEqual(byPoints, { 24: "Seedling", 25: "Sapling", 59: "Sapling", 60: "Woodward", 119: "Woodward", 120: "Warden", 249: "Warden", 250: "Verderer", 499: "Verderer", 500: "Conservator", 999: "Conservator", 1000: "Master of the Forest" });
  assert.equal(rankName(0), "Seedling");
});

test("an admin who has the usual figures but no leaderboard yet gets one built on the spot", async () => {
  const store = memoryStore();
  await seed(store, [report("device-late_padpadpadpadpadpadpadpad")]);
  await rebuildComputed(store);
  store.data.delete("admin-leaderboard");
  assert.ok(store.data.has("admin-stats"));
  const board = await loadAdminLeaderboard(store);
  assert.equal(board.rows.length, 1);
  assert.ok(store.data.has("admin-leaderboard"));
});

test("two codes claimed by one account use the note of the earliest claim, then the lower code", async () => {
  const claims = {
    "beta-code/a234e": { note: "Earlier", claimedBy: "acct-old", claimedAt: 100 },
    "beta-code/b345f": { note: "Later", claimedBy: "acct-1", claimedAt: 200 },
    "accountalias/acct-old": { to: "acct-1" },
    "devicelink/phone-device_padpadpadpadpadpadpadpad": { account: "acct-1" },
  };
  const store = memoryStore(claims);
  await seed(store, [report("phone-device_padpadpadpadpadpadpadpad")]);
  await rebuildComputed(store);
  assert.equal((await loadAdminLeaderboard(store)).rows[0].name, "Earlier");
  const tie = memoryStore({ ...claims, "beta-code/a234e": { note: "Tie A", claimedBy: "acct-old", claimedAt: 100 }, "beta-code/b345f": { note: "Tie B", claimedBy: "acct-1", claimedAt: 100 } });
  await seed(tie, [report("phone-device_padpadpadpadpadpadpadpad")]);
  await rebuildComputed(tie);
  assert.equal((await loadAdminLeaderboard(tie)).rows[0].name, "Tie A");
});

test("if the leaderboard cannot be loaded the admin figures still come back, with leaderboard null", async () => {
  const computed = require("../netlify/functions/lib/community-computed");
  const original = computed.loadAdminLeaderboard;
  const overlayPath = require.resolve("../netlify/functions/community-overlay");
  const dir = communityLocalDir();
  fs.rmSync(dir, { recursive: true, force: true });
  try {
    computed.loadAdminLeaderboard = async () => { throw new Error("store down"); };
    delete require.cache[overlayPath];
    const broken = require("../netlify/functions/community-overlay");
    const store = openStore({});
    await seed(store, [report("device-x_padpadpadpadpadpadpadpad")]);
    await rebuildComputed(store);
    const res = await broken.handler({ httpMethod: "GET", queryStringParameters: { admin: "1" }, headers: { authorization: `Bearer ${process.env.ADMIN_PASSWORD}` } });
    assert.equal(res.statusCode, 200);
    const body = JSON.parse(res.body);
    assert.equal(body.leaderboard, null);
    assert.equal(typeof body.devices, "number");
  } finally {
    computed.loadAdminLeaderboard = original;
    delete require.cache[overlayPath];
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
