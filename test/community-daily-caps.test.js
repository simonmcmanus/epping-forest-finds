"use strict";

// One person can mint any number of anonymous device ids, so accepted community reports are also capped
// per day by client IP and by linked account, and a zero GPS accuracy (a spoof tell) is refused.

const test = require("node:test");
const assert = require("node:assert");
const report = require("../netlify/functions/community-report.js");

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
