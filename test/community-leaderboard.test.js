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

const { buildLeaderboard, rankName } = require("../netlify/functions/lib/community-leaderboard");

test("a claim made by a since-merged sign-in names the account it was merged into", async () => {
  const store = memoryStore({
    "devicelink/phone-device": { account: "acct-new" },
    "accountalias/acct-old": { to: "acct-new" },
    "beta-code/a234e": { note: "Merged Mo", claimedBy: "acct-old" },
  });
  await seed(store, [report("phone-device")]);
  await rebuildComputed(store);
  assert.equal((await loadAdminLeaderboard(store)).rows[0].name, "Merged Mo");
});

test("a revoked code claimed by an account with linked devices still names that account's one row", async () => {
  const store = memoryStore({
    "devicelink/phone-device": { account: "acct-1" }, "devicelink/laptop-device": { account: "acct-1" },
    "beta-code/a234e": { note: "Revoked Rita", claimedBy: "acct-1" }, "beta-revoked/a234e": { at: 5 },
  });
  await seed(store, [report("phone-device"), report("laptop-device")]);
  await rebuildComputed(store);
  const board = await loadAdminLeaderboard(store);
  assert.equal(board.rows.length, 1);
  assert.equal(board.rows[0].name, "Revoked Rita");
  assert.equal(board.rows[0].points, 2);
});

test("people on equal points are listed in account key order whatever order they reported in", async () => {
  const store = memoryStore({
    "beta-code/a234e": { note: "Alice", claimedBy: "device-a" },
    "beta-code/b345f": { note: "Bob", claimedBy: "device-b" },
    "beta-code/c456g": { note: "Cara", claimedBy: "device-c" },
  });
  await seed(store, [report("device-c"), report("device-a"), report("device-b")]);
  await rebuildComputed(store);
  assert.deepEqual((await loadAdminLeaderboard(store)).rows.map((r) => r.name), ["Alice", "Bob", "Cara"]);
});

test("rank names change exactly at 5, 20 and 50 points", async () => {
  const points = [4, 5, 19, 20, 49, 50];
  const scores = Object.fromEntries(points.map((p) => [`device-${p}`, { points: p }]));
  const board = await buildLeaderboard(memoryStore(), scores, {});
  const byPoints = Object.fromEntries(board.rows.map((r) => [r.points, r.rankName]));
  assert.deepEqual(byPoints, { 4: "Seedling", 5: "Sapling", 19: "Sapling", 20: "Woodward", 49: "Woodward", 50: "Warden" });
  assert.equal(rankName(0), "Seedling");
});

test("an admin who has the usual figures but no leaderboard yet gets one built on the spot", async () => {
  const store = memoryStore();
  await seed(store, [report("device-late")]);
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
    "devicelink/phone-device": { account: "acct-1" },
  };
  const store = memoryStore(claims);
  await seed(store, [report("phone-device")]);
  await rebuildComputed(store);
  assert.equal((await loadAdminLeaderboard(store)).rows[0].name, "Earlier");
  const tie = memoryStore({ ...claims, "beta-code/a234e": { note: "Tie A", claimedBy: "acct-old", claimedAt: 100 }, "beta-code/b345f": { note: "Tie B", claimedBy: "acct-1", claimedAt: 100 } });
  await seed(tie, [report("phone-device")]);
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
    await seed(store, [report("device-x")]);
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

// --- Display names on the board ---
// Chosen name > the note on the beta code > the name the sign-in provider gave > a Community ID. Names are looked up
// only for the rows that are returned, and a lookup that fails only means the next source is used.

// A store that fails the reads `failGet` names, and remembers every read.
function watchedStore(initial, failGet = () => false) {
  const store = memoryStore(initial);
  const reads = [];
  return {
    ...store,
    reads,
    async get(key) { reads.push(key); if (failGet(key)) throw new Error("store down"); return store.get(key); },
  };
}

const NAMING_FIXTURE = {
  "accountname/acct-1": { name: "Chosen Cher", at: 1 },
  "accountdefault/acct-1": { name: "Provider Dee", at: 1 },
  "beta-code/a234e": { note: "Note Nina", claimedBy: "acct-1" },
  "accountdefault/acct-2": { name: "Provider Dee Two", at: 1 },
  "beta-code/b345f": { note: "Note Nell", claimedBy: "acct-2" },
  "accountdefault/acct-3": { name: "Provider Pat", at: 1 },
};
const NAMING_SCORES = { "device-1": { points: 4 }, "device-2": { points: 3 }, "device-3": { points: 2 }, "device-4": { points: 1 } };
const NAMING_OWNERS = { "device-1": "acct-1", "device-2": "acct-2", "device-3": "acct-3", "device-4": "acct-4" };
const namesOf = (board) => board.rows.map((r) => r.name);

test("a row is named by the chosen name, then the beta code note, then the provider's name, then a Community ID", async () => {
  const board = await buildLeaderboard(memoryStore(NAMING_FIXTURE), NAMING_SCORES, NAMING_OWNERS);
  const names = namesOf(board);
  assert.deepEqual(names.slice(0, 3), ["Chosen Cher", "Note Nell", "Provider Pat"]);
  assert.match(names[3], /^Community ID [0-9a-f]{8}$/);
  assert.deepEqual(board.rows.map((r) => Object.keys(r)), board.rows.map(() => ["rank", "name", "points", "rankName", "reports", "verified", "confirmed", "validated"]), "the row shape is unchanged");
  assert.ok(!JSON.stringify(board).includes("acct-"), "no account key is shown");
});

test("a name that cannot be looked up falls through to the next source, and the board is still built", async () => {
  const noChosen = await buildLeaderboard(watchedStore(NAMING_FIXTURE, (k) => k.startsWith("accountname/")), NAMING_SCORES, NAMING_OWNERS);
  assert.deepEqual(namesOf(noChosen).slice(0, 3), ["Note Nina", "Note Nell", "Provider Pat"], "no chosen name: the note names the first person");
  const noNames = await buildLeaderboard(watchedStore(NAMING_FIXTURE, (k) => k.startsWith("accountname/") || k.startsWith("accountdefault/")), NAMING_SCORES, NAMING_OWNERS);
  assert.deepEqual(namesOf(noNames).slice(0, 2), ["Note Nina", "Note Nell"]);
  assert.match(namesOf(noNames)[2], /^Community ID /, "no provider name either: a Community ID");
  const noDefault = await buildLeaderboard(watchedStore(NAMING_FIXTURE, (k) => k.startsWith("accountdefault/")), NAMING_SCORES, NAMING_OWNERS);
  assert.deepEqual(namesOf(noDefault).slice(0, 2), ["Chosen Cher", "Note Nell"], "a failed provider-name read does not hide a chosen name");
  assert.equal(noDefault.rows.length, 4);
});

test("a snapshot rebuild is not failed by names that cannot be read", async () => {
  const base = memoryStore({ "devicelink/phone-device": { account: "acct-1" }, "accountname/acct-1": { name: "Chosen Cher", at: 1 } });
  await seed(base, [report("phone-device")]);
  const store = { ...base, async get(key) { if (key.startsWith("accountname/") || key.startsWith("accountdefault/")) throw new Error("store down"); return base.get(key); } };
  await rebuildComputed(store);
  const board = await loadAdminLeaderboard(store);
  assert.equal(board.rows.length, 1);
  assert.match(board.rows[0].name, /^Community ID /);
});

test("names are looked up only for the rows that are returned, and only for accounts", async () => {
  const scores = {};
  const owners = {};
  const initial = {};
  for (let i = 1; i <= 5; i += 1) {
    scores[`device-${i}`] = { points: 10 - i };
    owners[`device-${i}`] = `acct-${i}`;
    initial[`accountname/acct-${i}`] = { name: `Chosen ${i}`, at: 1 };
  }
  // An unlinked device is its own key on the board; a name record that happens to share its id is not a name.
  scores["device-solo-1"] = { points: 9 };
  initial["accountname/device-solo-1"] = { name: "Planted", at: 1 };
  const store = watchedStore(initial);
  const board = await buildLeaderboard(store, scores, owners, { limit: 3 });
  assert.deepEqual(namesOf(board).slice(0, 1), ["Chosen 1"]);
  assert.equal(board.rows.length, 3);
  const looked = store.reads.filter((k) => k.startsWith("accountname/") || k.startsWith("accountdefault/"));
  assert.deepEqual([...new Set(looked)].sort(), ["accountdefault/acct-1", "accountdefault/acct-2", "accountname/acct-1", "accountname/acct-2"], "the two returned accounts only; not acct-3 to acct-5 and not the unlinked device");
  assert.ok(!namesOf(board).includes("Planted"));
  assert.match(board.rows[1].name, /^Community ID /, "an unlinked device is named by Community ID");
});

test("a chosen name reaches the admin leaderboard at the next rebuild, not before", async () => {
  const store = memoryStore({ "devicelink/phone-device": { account: "acct-1" } });
  await seed(store, [report("phone-device")]);
  await rebuildComputed(store);
  assert.match((await loadAdminLeaderboard(store)).rows[0].name, /^Community ID /);
  await store.put("accountdefault/acct-1", { name: "Provider Pat", at: 1 });
  await store.put("accountname/acct-1", { name: "Chosen Cher", at: 2 });
  assert.match((await loadAdminLeaderboard(store)).rows[0].name, /^Community ID /, "the stored board is as of the last rebuild");
  await rebuildComputed(store);
  assert.equal((await loadAdminLeaderboard(store)).rows[0].name, "Chosen Cher");
  await store.delete("accountname/acct-1");
  await rebuildComputed(store);
  assert.equal((await loadAdminLeaderboard(store)).rows[0].name, "Provider Pat", "clearing the chosen name returns to the provider's");
});

test("two linked devices of one account show the account's chosen name once", async () => {
  const store = memoryStore({ "devicelink/phone-device": { account: "acct-1" }, "devicelink/laptop-device": { account: "acct-1" }, "accountname/acct-1": { name: "Chosen Cher", at: 1 } });
  await seed(store, [report("phone-device"), report("laptop-device")]);
  await rebuildComputed(store);
  const board = await loadAdminLeaderboard(store);
  assert.deepEqual(board.rows.map((r) => [r.name, r.points]), [["Chosen Cher", 2]]);
});

test("a chosen or provider name appears on no public overlay response, only on the admin one", async () => {
  const dir = communityLocalDir();
  fs.rmSync(dir, { recursive: true, force: true });
  try {
    const store = openStore({});
    await seed(store, [report("device-public-view")]);
    await store.put("devicelink/device-public-view", { account: "acct-pub" });
    await store.put("accountname/acct-pub", { name: "Chosen Secret", at: 1 });
    await store.put("accountdefault/acct-pub", { name: "Provider Secret", at: 1 });
    await rebuildComputed(store);
    for (const query of [{}, { me: "device-public-view" }, { me: "device-public-view", list: "1" }]) {
      const res = await call(query);
      assert.equal(res.statusCode, 200);
      assert.ok(!/Chosen Secret|Provider Secret/.test(res.body), JSON.stringify(query));
    }
    const admin = await call({ admin: "1" }, { authorization: `Bearer ${process.env.ADMIN_PASSWORD}` });
    assert.equal(JSON.parse(admin.body).leaderboard.rows[0].name, "Chosen Secret");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
