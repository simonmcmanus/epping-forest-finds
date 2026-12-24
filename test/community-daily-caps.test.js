"use strict";

// One person can mint any number of anonymous device ids, so accepted community reports are also capped
// per day by client IP and by linked account, and a zero GPS accuracy (a spoof tell) is refused.

const test = require("node:test");
const assert = require("node:assert");
const report = require("../netlify/functions/community-report.js");
const { takeTry } = require("../netlify/functions/lib/beta-access.js");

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

const dev = (n) => `device-${String(n).padStart(4, "0")}_padpadpadpadpadpadpadpad`;
const post = (body, ip = "203.0.113.1") => report.handler({ httpMethod: "POST", headers: { "x-nf-client-connection-ip": ip }, body: JSON.stringify(body) });
const verify = (id, deviceId, extra = {}) => ({ id, deviceId, kind: "tree", target: "tree:42", status: "VERIFIED", targetLat: 51.65, targetLon: 0.04, lat: 51.65, lon: 0.04, accuracy: 8, ...extra });

function withEnv(env, fn) {
  return async () => {
    const saved = {};
    for (const k of Object.keys(env)) { saved[k] = process.env[k]; process.env[k] = env[k]; }
    try { await fn(); } finally { for (const k of Object.keys(env)) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } }
  };
}
// The hourly limiter is out of the way so only the daily caps decide.
const HOURLY = { COMMUNITY_LIMIT_PER_IP: "100000", COMMUNITY_LIMIT_PER_DEVICE: "100000", COMMUNITY_LIMIT_GLOBAL: "100000" };

test("one network cannot add more than its daily allowance with fresh device ids; another network is unaffected", withEnv({ ...HOURLY, COMMUNITY_DAILY_LIMIT_PER_IP: "3" }, async () => {
  report.setStore(memoryStore());
  for (let i = 1; i <= 3; i++) assert.strictEqual((await post(verify(`ip-report-000${i}`, dev(i)))).statusCode, 200);
  const over = await post(verify("ip-report-0004", dev(4)));
  assert.strictEqual(over.statusCode, 429);
  assert.deepStrictEqual(JSON.parse(over.body), { error: "Too many reports today" });
  assert.strictEqual((await post(verify("ip-report-0005", dev(5)), "198.51.100.9")).statusCode, 200);
}));

test("devices linked to one account share one daily allowance", withEnv({ ...HOURLY, COMMUNITY_DAILY_LIMIT_PER_ACCOUNT: "2" }, async () => {
  const store = memoryStore();
  report.setStore(store);
  store.data.set(`devicelink/${dev(1)}`, { account: "acct-one" });
  store.data.set(`devicelink/${dev(2)}`, { account: "acct-one" });
  assert.strictEqual((await post(verify("acct-report-001", dev(1)), "10.0.0.1")).statusCode, 200);
  assert.strictEqual((await post(verify("acct-report-002", dev(2)), "10.0.0.2")).statusCode, 200);
  assert.strictEqual((await post(verify("acct-report-003", dev(1)), "10.0.0.3")).statusCode, 429);
  assert.strictEqual((await post(verify("acct-report-004", dev(3)), "10.0.0.4")).statusCode, 200, "an unlinked device is not in the account's allowance");
}));

test("a duplicate report does not use up the daily allowance", withEnv({ ...HOURLY, COMMUNITY_DAILY_LIMIT_PER_IP: "2" }, async () => {
  report.setStore(memoryStore());
  assert.strictEqual((await post(verify("dup-report-0001", dev(1)))).statusCode, 200);
  for (let i = 0; i < 3; i++) assert.strictEqual(JSON.parse((await post(verify("dup-report-0001", dev(1)))).body).duplicate, true);
  assert.strictEqual((await post(verify("dup-report-0002", dev(2)))).statusCode, 200);
  assert.strictEqual((await post(verify("dup-report-0003", dev(3)))).statusCode, 429);
}));

test("a report with accuracy 0 is refused on a new tree and a moved confirmation, a real accuracy is accepted", withEnv(HOURLY, async () => {
  report.setStore(memoryStore());
  const newTree = (id, accuracy) => ({ id, deviceId: dev(1), kind: "tree", status: "NEW_TREE", tagNumber: "123", lat: 51.65, lon: 0.04, accuracy });
  const confirmMoved = (id, accuracy) => verify(id, dev(1), { status: "MOVED_CONFIRMED", accuracy });
  for (const make of [newTree, confirmMoved, (id, accuracy) => verify(id, dev(1), { accuracy })]) {
    const zero = await post(make("zero-report-0001", 0));
    assert.strictEqual(zero.statusCode, 400);
    assert.deepStrictEqual(JSON.parse(zero.body), { error: "bad accuracy" });
    assert.strictEqual((await post(make(`real-report-${Math.random().toString(36).slice(2, 8)}`, 5))).statusCode, 200);
  }
  assert.strictEqual((await post(verify("none-report-0001", dev(1), { accuracy: undefined }))).statusCode, 200, "no accuracy still behaves as before");
}));

const { pruneDailyCaps, dailyKeyHash } = require("../netlify/functions/lib/report-rate-limit.js");
const { deleteCommunityData } = require("../netlify/functions/lib/community-delete.js");
const hourlyCounts = (store) => (store.data.get("community-report-rate") || { counts: {} }).counts;

test("a request refused by a daily cap does not use up hourly allowance", withEnv({ COMMUNITY_LIMIT_PER_IP: "2", COMMUNITY_LIMIT_PER_DEVICE: "100000", COMMUNITY_LIMIT_GLOBAL: "100000", COMMUNITY_DAILY_LIMIT_PER_IP: "1" }, async () => {
  const store = memoryStore();
  report.setStore(store);
  assert.strictEqual((await post(verify("hour-report-001", dev(1)))).statusCode, 200);
  const before = JSON.stringify(hourlyCounts(store));
  for (let i = 2; i <= 6; i++) {
    const refused = await post(verify(`hour-report-00${i}`, dev(i)));
    assert.strictEqual(refused.statusCode, 429);
    assert.deepStrictEqual(JSON.parse(refused.body), { error: "Too many reports today" }, "refused by the daily cap, not the hourly one");
  }
  assert.strictEqual(JSON.stringify(hourlyCounts(store)), before, "the hourly counters were not touched");
}));

test("a report that fails to store does not use up the daily allowance", withEnv({ ...HOURLY, COMMUNITY_DAILY_LIMIT_PER_DEVICE: "1", COMMUNITY_DAILY_LIMIT_PER_IP: "1" }, async () => {
  const store = memoryStore();
  let fail = true;
  store.putIfNew = async (key, value) => {
    if (fail) { fail = false; throw new Error("store down"); }
    if (store.data.has(key)) return false;
    await store.put(key, value);
    return true;
  };
  report.setStore(store);
  assert.strictEqual((await post(verify("fail-report-001", dev(1)))).statusCode, 503);
  assert.strictEqual((await post(verify("fail-report-002", dev(1)))).statusCode, 200, "the failed report did not count");
  assert.strictEqual((await post(verify("fail-report-003", dev(1)))).statusCode, 429);
}));

test("a request with no known IP skips the IP cap and writes no IP counter", withEnv({ ...HOURLY, COMMUNITY_DAILY_LIMIT_PER_IP: "1" }, async () => {
  const store = memoryStore();
  report.setStore(store);
  for (let i = 1; i <= 3; i++) assert.strictEqual((await post(verify(`noip-report-00${i}`, dev(i)), "")).statusCode, 200);
  assert.deepStrictEqual([...store.data.keys()].filter((k) => k.startsWith("ips/")), []);
}));

test("the daily-cap 429 says when to try again, in seconds to the next UTC midnight", withEnv({ ...HOURLY, COMMUNITY_DAILY_LIMIT_PER_DEVICE: "1" }, async () => {
  report.setStore(memoryStore());
  assert.strictEqual((await post(verify("retry-report-001", dev(1)))).statusCode, 200);
  const refused = await post(verify("retry-report-002", dev(1)));
  assert.strictEqual(refused.statusCode, 429);
  const seconds = Number(refused.headers["Retry-After"]);
  assert.ok(Number.isInteger(seconds) && seconds >= 1 && seconds <= 86400, `Retry-After was ${refused.headers["Retry-After"]}`);
}));

test("daily IP and account counters are keyed by a secret HMAC, never the plain or hashed address", withEnv({ ...HOURLY, COMMUNITY_REF_SECRET: "test-secret-one" }, async () => {
  const store = memoryStore();
  report.setStore(store);
  store.data.set(`devicelink/${dev(1)}`, { account: "acct-one" });
  assert.strictEqual((await post(verify("hmac-report-001", dev(1)), "203.0.113.77")).statusCode, 200);
  const day = new Date().toISOString().slice(0, 10);
  assert.ok(store.data.has(`ips/${dailyKeyHash("203.0.113.77", "test-secret-one")}-${day}`));
  assert.ok(store.data.has(`accounts/${dailyKeyHash("acct-one", "test-secret-one")}-${day}`));
  assert.notStrictEqual(dailyKeyHash("203.0.113.77", "test-secret-one"), dailyKeyHash("203.0.113.77", "another-secret"));
  assert.strictEqual(dailyKeyHash("x", "s").length, 24);
}));

test("pruning removes daily counters older than yesterday and keeps yesterday's and today's", async () => {
  const store = memoryStore();
  const now = Date.UTC(2026, 11, 11, 12);
  for (const day of ["2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11"]) {
    store.data.set(`ips/aaa-${day}`, { n: 1 });
    store.data.set(`accounts/bbb-${day}`, { n: 1 });
  }
  store.data.set("devices/ccc-2026-12-01", { n: 1 });
  await pruneDailyCaps(store, now);
  assert.deepStrictEqual([...store.data.keys()].sort(), ["accounts/bbb-2026-12-10", "accounts/bbb-2026-12-11", "devices/ccc-2026-12-01", "ips/aaa-2026-12-10", "ips/aaa-2026-12-11"]);
});

test("pruning deletes at most 2000 stale counters per run and the next run finishes the rest", async () => {
  const store = memoryStore();
  const now = Date.UTC(2026, 11, 11, 12);
  for (let i = 0; i < 2300; i += 1) store.data.set(`ips/h${i}-2026-12-01`, { n: 1 });
  store.data.set("accounts/keep-2026-12-10", { n: 1 });
  store.data.set("ips/keep-2026-12-11", { n: 1 });
  const stale = () => [...store.data.keys()].filter((k) => k.endsWith("-2026-12-01")).length;
  await pruneDailyCaps(store, now);
  assert.strictEqual(stale(), 300);
  await pruneDailyCaps(store, now);
  assert.strictEqual(stale(), 0);
  assert.deepStrictEqual([...store.data.keys()].sort(), ["accounts/keep-2026-12-10", "ips/keep-2026-12-11"]);
});

test("deleting an account's community data removes its daily report counters", withEnv({ COMMUNITY_REF_SECRET: "test-secret-one" }, async () => {
  const store = memoryStore();
  store.data.set(`devicelink/${dev(1)}`, { account: "acct-one" });
  store.data.set(`accountdevices/acct-one/${dev(1)}`, { at: 1 });
  const mine = `accounts/${dailyKeyHash("acct-one")}`;
  const other = `accounts/${dailyKeyHash("acct-two")}`;
  store.data.set(`${mine}-2026-12-11`, { n: 3 });
  store.data.set(`${mine}-2026-12-10`, { n: 3 });
  store.data.set(`${other}-2026-12-11`, { n: 3 });
  await deleteCommunityData(store, { deviceId: dev(1), includeAccount: true });
  assert.deepStrictEqual([...store.data.keys()].filter((k) => k.startsWith("accounts/")), [`${other}-2026-12-11`]);
}));

// A stored report is accepted when a daily count fails, and asked for again when the device's log misses it.
const saved = verify("book-report-001", dev(1));

const assertNoDeviceId = (logged) => assert.ok(logged.mock.calls.every((call) => !call.arguments.some((arg) => String(arg && arg.stack || arg).includes(dev(1)))), "without the device id");

function storeFailingFor(prefix) {
  const data = new Map();
  const store = {
    data,
    broken: true,
    async get(key) { return data.has(key) ? JSON.parse(JSON.stringify(data.get(key))) : null; },
    async put(key, value) { data.set(key, JSON.parse(JSON.stringify(value))); },
    async update(key, fn) {
      if (store.broken && key.startsWith(prefix)) throw new Error(`could not update ${key}`);
      const next = await fn(await store.get(key));
      await store.put(key, next);
      return next;
    },
  };
  return store;
}

for (const prefix of ["devices/", "ips/"]) {
  test(`a saved report is accepted when updating ${prefix} fails`, async (t) => {
    const logged = t.mock.method(console, "warn", () => {});
    const store = storeFailingFor(prefix);
    report.setStore(store);
    const res = await post(saved);
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(JSON.parse(res.body).ok, true);
    assert.ok(store.data.has(`reports/${saved.id}`), "the report is stored");
    assert.ok(logged.mock.callCount() >= 1, "the failure is logged");
    assertNoDeviceId(logged);
    const others = ["devices/", "ips/", "mine/"].filter((p) => p !== prefix);
    for (const other of others) assert.ok([...store.data.keys()].some((k) => k.startsWith(other)), `${other} is still written`);
  });
}

test("a report missing from the device's log is asked to be sent again, and the resend adds it without counting twice", async (t) => {
  const logged = t.mock.method(console, "warn", () => {});
  const store = storeFailingFor("mine/");
  report.setStore(store);
  const first = await post(saved);
  assert.strictEqual(first.statusCode, 503);
  assert.strictEqual(first.headers["Retry-After"], "30");
  assert.ok(store.data.has(`reports/${saved.id}`), "the report is stored");
  assert.ok(logged.mock.callCount() >= 1, "the failure is logged");
  assertNoDeviceId(logged);
  const answer = JSON.parse(first.body);
  assert.deepStrictEqual([answer.saved, answer.ts], [true, store.data.get(`reports/${saved.id}`).ts], "the app is told the server has it, and since when");
  const counts = () => [...store.data.keys()].filter((k) => /^(devices|ips)\//.test(k)).map((k) => store.data.get(k).n);
  assert.deepStrictEqual(counts(), [1, 1], "the daily counts are updated");
  assert.strictEqual((await post(saved)).statusCode, 503, "a resend is asked for again while the log still cannot be written");
  store.broken = false;
  const again = await post(saved);
  assert.strictEqual(again.statusCode, 200);
  assert.strictEqual(JSON.parse(again.body).duplicate, true);
  assert.deepStrictEqual(store.data.get(`mine/${dev(1)}`).map((m) => m.id), [saved.id]);
  assert.deepStrictEqual(counts(), [1, 1], "the resend is not counted again");
});

test("a report that is saved but cannot yet be listed answers 503 with words that do not promise a resend", withEnv(HOURLY, async () => {
  const store = memoryStore();
  report.setStore(store);
  assert.strictEqual((await post(verify("unlisted-report-001", dev(1)))).statusCode, 200);
  const put = store.put;
  store.put = async (key, value) => { if (key.startsWith("mine/")) throw new Error("log down"); return put(key, value); };
  const retry = await post(verify("unlisted-report-001", dev(1)));
  assert.strictEqual(retry.statusCode, 503);
  assert.strictEqual(JSON.parse(retry.body).error, "Your report is saved, but it isn't in your list yet.");
  assert.ok(Number(retry.headers["Retry-After"]) >= 1, "the 503 still tells the outbox when to retry");
}));

test("deleting an account's community data removes the record of its beta code tries", withEnv({ COMMUNITY_REF_SECRET: "test-secret-one" }, async () => {
  const store = memoryStore();
  store.data.set(`devicelink/${dev(1)}`, { account: "acct-one" });
  store.data.set(`accountdevices/acct-one/${dev(1)}`, { at: 1 });
  await takeTry(store, { account: "acct-one", ip: "" });
  await takeTry(store, { account: "acct-two", ip: "" });
  const tries = () => [...store.data.keys()].filter((k) => k.startsWith("accounts/beta-try-"));
  const other = tries().filter((k) => k.includes(dailyKeyHash("acct-two")));
  assert.strictEqual(tries().length, 2);
  await deleteCommunityData(store, { deviceId: dev(1), includeAccount: true });
  assert.deepStrictEqual(tries(), other);
}));
