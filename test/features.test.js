/**
 * Who sees Community (netlify/functions/features.js): beta members only, read-only, and never switched on by
 * a storage failure. test/beta-access.test.js covers redeeming and revoking.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const auth = require("../netlify/functions/lib/auth-session.js");
const features = require("../netlify/functions/features.js");

const KEY = "k".repeat(40);
const ENV = { AUTH0_DOMAIN: "tenant.example.auth0.test", AUTH0_CLIENT_ID: "id", AUTH0_CLIENT_SECRET: "s", AUTH_SECRET: KEY, ADMIN_PASSWORD: "features-admin-pw" };
const TESTER_ID = "0123456789";

function memoryStore(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    async get(key) { return data.has(key) ? JSON.parse(JSON.stringify(data.get(key))) : null; },
    async getStrict(key) { return this.get(key); },
    async put(key, value) { data.set(key, JSON.parse(JSON.stringify(value))); },
    async delete(key) { data.delete(key); },
    async list() { return []; },
  };
}

async function withStore(store, run) {
  const saved = {};
  for (const k of Object.keys(ENV)) saved[k] = process.env[k];
  Object.assign(process.env, ENV);
  features.setStore(store);
  try { return await run(); } finally {
    features.setStore(null);
    for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
}

const cookieFor = (sub) => `ff_session=${encodeURIComponent(auth.sign({ sub, name: "Sam", exp: Date.now() + 60000 }, KEY))}`;

test("a Tester ID left on the old list no longer gives anyone Community", async () => {
  const store = memoryStore({ "features-allowlist": { community: [{ id: TESTER_ID, note: "" }] } });
  await withStore(store, async () => {
    const response = await features.handler({ httpMethod: "GET", queryStringParameters: { id: TESTER_ID }, headers: {} });
    assert.equal(response.statusCode, 200);
    assert.deepEqual(JSON.parse(response.body), { community: false });
  });
});

test("the endpoint is read-only: an admin cannot switch Community on through it", async () => {
  const store = memoryStore();
  await withStore(store, async () => {
    const response = await features.handler({
      httpMethod: "POST",
      headers: { authorization: `Bearer ${ENV.ADMIN_PASSWORD}` },
      body: JSON.stringify({ community: [{ id: TESTER_ID, note: "Sam" }] }),
    });
    assert.equal(response.statusCode, 405);
    assert.equal(store.data.size, 0, "nothing was saved");
  });
});

test("when the store cannot be read, a signed-in person is not given Community", async () => {
  const fail = async () => { throw new Error("blob store unavailable"); };
  await withStore({ get: fail, getStrict: fail, put: fail, delete: fail, list: fail }, async () => {
    const response = await features.handler({ httpMethod: "GET", headers: { cookie: cookieFor("auth0|a") } });
    assert.equal(response.statusCode, 200);
    assert.deepEqual(JSON.parse(response.body), { community: false });
  });
});
