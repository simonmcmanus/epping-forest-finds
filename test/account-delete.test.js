/**
 * In-app account deletion (POST /api/auth/delete-account, spec-community.md "Data deletion").
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert");

const auth = require("../netlify/functions/lib/auth-session.js");
const { accountKey, linkDevice, mergeAccounts } = require("../netlify/functions/lib/community-account.js");
const beta = require("../netlify/functions/lib/beta-access.js");
const endpoint = require("../netlify/functions/auth-delete-account.js");
const me = require("../netlify/functions/auth-me.js");
const link = require("../netlify/functions/auth-link.js");
const { pruneNativeRecords } = require("../netlify/functions/auth-native-prune-scheduled.js");

const KEY = "k".repeat(40);
const ENV = { AUTH0_DOMAIN: "tenant.example.auth0.test", AUTH0_CLIENT_ID: "id", AUTH0_CLIENT_SECRET: "secret", AUTH_SECRET: KEY, COMMUNITY_REF_SECRET: "ref-secret" };
const HOST = { host: "example.test", "x-forwarded-proto": "https" };
const MINE = "my-phone_padpadpadpadpadpadpadpad";
const LAPTOP = "my-laptop_padpadpadpadpadpadpadpad";
const THEIRS = "their-phone_padpadpadpadpadpadpadpad";

function memoryStore() {
  const data = new Map();
  const broken = new Set();
  const copy = (v) => JSON.parse(JSON.stringify(v));
  const store = {
    broken,
    data,
    async get(key) { return data.has(key) ? copy(data.get(key)) : null; },
    async getStrict(key) { return data.has(key) ? copy(data.get(key)) : null; },
    async put(key, value) { data.set(key, copy(value)); },
    async putIfNew(key, value) { if (data.has(key)) return false; data.set(key, copy(value)); return true; },
    async list(prefix) { return [...data.keys()].filter((k) => k.startsWith(prefix)); },
    async delete(key) { if (broken.has(key)) throw new Error("store down"); data.delete(key); },
    async *pages(prefix) { yield await store.list(prefix); },
    has: (key) => data.has(key),
  };
  return store;
}

const session = (sub, exp = Date.now() + auth.SESSION_MS) => ({ sub, name: "Sam", exp });
const cookieFor = (sub, exp) => `ff_session=${auth.sign(session(sub, exp), KEY)}`;
const bearerFor = (sub) => `Bearer ${auth.sign({ kind: "native", jti: `jti-${sub}`, ...session(sub) }, KEY)}`;

function request({ sub = "auth0|me", method = "POST", headers, body = { confirm: "delete" } } = {}) {
  return {
    httpMethod: method,
    headers: { ...HOST, "content-type": "application/json", origin: "https://example.test", ...(headers || { cookie: cookieFor(sub) }) },
    body: JSON.stringify(body),
  };
}

async function withStore(run) {
  const saved = {};
  for (const name of Object.keys(ENV)) { saved[name] = process.env[name]; process.env[name] = ENV[name]; }
  const store = memoryStore();
  for (const m of [endpoint, me, link]) m.setStore(store);
  try { return await run(store); } finally {
    for (const m of [endpoint, me, link]) m.setStore(null);
    for (const name of Object.keys(ENV)) { if (saved[name] === undefined) delete process.env[name]; else process.env[name] = saved[name]; }
  }
}

const report = (id, deviceId) => ({ id, deviceId, kind: "tree", target: "tree:1", status: "VERIFIED", ts: 1, lat: 51.6, lon: 0, targetLat: 51.6, targetLon: 0 });

// Two people: me (two devices, a beta invite) and someone else (one device).
async function seed(store) {
  const mine = accountKey("auth0|me");
  const theirs = accountKey("auth0|them");
  await linkDevice(store, mine, MINE);
  await linkDevice(store, mine, LAPTOP);
  await linkDevice(store, theirs, THEIRS);
  for (const [id, device] of [["r1", MINE], ["r2", LAPTOP], ["r3", THEIRS]]) await store.put(`reports/${id}`, report(id, device));
  for (const device of [MINE, THEIRS]) await store.put(`mine/${device}`, [report("x", device)]);
  const { code } = await beta.createCode(store, "Sam from the walk", "Sam");
  assert.ok((await beta.redeem(store, { sub: "auth0|me" }, code)).ok);
  return { mine, theirs, code };
}

const parsed = (response) => JSON.parse(response.body);
const keysHolding = (store, text) => [...store.data].filter(([k, v]) => `${k}${JSON.stringify(v)}`.includes(text)).map(([k]) => k);

test("deleting an account removes every one of its devices, its beta membership and its name, and nobody else's", async () => {
  await withStore(async (store) => {
    const { mine, theirs, code } = await seed(store);
    const response = await endpoint.handler(request());
    assert.strictEqual(response.statusCode, 200);
    assert.strictEqual(parsed(response).deleted, true);
    assert.match(response.multiValueHeaders["Set-Cookie"][0], /^ff_session=;.*Max-Age=0/);
    assert.deepStrictEqual(await store.list("reports/"), ["reports/r3"]);
    assert.ok(store.has(`devicelink/${THEIRS}`) && store.has(`accountdevices/${theirs}/${THEIRS}`) && store.has(`mine/${THEIRS}`));
    assert.ok(!store.has(`beta-user/${mine}`));
    assert.deepStrictEqual(keysHolding(store, MINE).filter((k) => !k.startsWith("deleted-coins/")), []);
    assert.deepStrictEqual(keysHolding(store, mine).filter((k) => !k.startsWith("account-deleted/")), []);
    assert.strictEqual((await store.get(`beta-code/${code}`)).note, "Deleted account");
    assert.strictEqual((await store.get(`beta-code/${code}`)).greeting, undefined);
    assert.strictEqual((await beta.redeem(store, { sub: "auth0|me" }, code)).status, 409, "the used invite stays used");
  });
});

test("an account with no linked device still loses its membership and is signed out", async () => {
  await withStore(async (store) => {
    const mine = accountKey("auth0|me");
    const { code } = await beta.createCode(store, "Sam");
    await beta.redeem(store, { sub: "auth0|me" }, code);
    assert.strictEqual(parsed(await endpoint.handler(request())).deleted, true);
    assert.ok(!store.has(`beta-user/${mine}`));
  });
});

test("a signed-out, wrong-method, unconfirmed or cross-site request deletes nothing", async () => {
  await withStore(async (store) => {
    await seed(store);
    const before = JSON.stringify([...store.data]);
    const cases = [
      [401, request({ headers: {} })],
      [401, request({ headers: { cookie: "ff_session=forged.value" } })],
      [405, request({ method: "GET" })],
      [400, request({ body: {} })],
      [403, request({ headers: { cookie: cookieFor("auth0|me"), origin: "https://evil.example" } })],
      [403, request({ headers: { cookie: cookieFor("auth0|me"), "content-type": "text/plain" } })],
    ];
    for (const [status, event] of cases) assert.strictEqual((await endpoint.handler(event)).statusCode, status);
    assert.strictEqual(JSON.stringify([...store.data]), before);
  });
});

test("ids named in the request are ignored: only the signed-in person's own data goes", async () => {
  await withStore(async (store) => {
    const { theirs } = await seed(store);
    await store.put(`accountdevices/${accountKey("auth0|me")}/${THEIRS}`, { at: 1 }); // a stray marker proves nothing
    const response = await endpoint.handler(request({ body: { confirm: "delete", deviceId: THEIRS, account: theirs, includeAccount: true } }));
    assert.strictEqual(parsed(response).deleted, true);
    assert.ok(store.has("reports/r3") && store.has(`devicelink/${THEIRS}`) && store.has(`mine/${THEIRS}`));
  });
});

test("a deletion that fails part-way is not reported as done, keeps the person signed in and can be retried", async () => {
  await withStore(async (store) => {
    const { mine } = await seed(store);
    store.broken.add("reports/r2");
    const failed = await endpoint.handler(request());
    assert.strictEqual(failed.statusCode, 503);
    assert.strictEqual(parsed(failed).deleted, false);
    assert.strictEqual(failed.multiValueHeaders, undefined);
    assert.deepStrictEqual(await store.list("account-deleted/"), []);
    store.broken.clear();
    assert.strictEqual(parsed(await endpoint.handler(request())).deleted, true);
    assert.ok(!store.has("reports/r2") && !store.has(`beta-user/${mine}`));
  });
});

test("a public issue that cannot be edited leaves the deletion unfinished, not reported as done", async () => {
  await withStore(async (store) => {
    await seed(store);
    await store.put(`issues/${MINE}/7`, {});
    const { setDeployStamp } = require("../netlify/functions/lib/deploy-context.js");
    const token = process.env.GITHUB_TOKEN;
    delete process.env.GITHUB_TOKEN;
    setDeployStamp({ production: true });
    try {
      const response = await endpoint.handler(request());
      assert.strictEqual(parsed(response).deleted, false);
      assert.ok(store.has(`issues/${MINE}/7`) && store.has(`devicelink/${MINE}`));
    } finally {
      setDeployStamp(null);
      if (token !== undefined) process.env.GITHUB_TOKEN = token;
    }
  });
});

test("another device's session stops working once the account is deleted, and is told why", async () => {
  await withStore(async (store) => {
    await seed(store);
    const otherCookie = { ...HOST, cookie: cookieFor("auth0|me", Date.now() + auth.SESSION_MS - 60000) };
    await endpoint.handler(request());
    const who = await me.handler({ headers: otherCookie });
    assert.deepStrictEqual(parsed(who), { signedIn: false, accountDeleted: true });
    assert.match(who.multiValueHeaders["Set-Cookie"][0], /Max-Age=0/);
    const relink = await link.handler({ httpMethod: "POST", headers: otherCookie, body: JSON.stringify({ deviceId: LAPTOP }) });
    assert.strictEqual(relink.statusCode, 401);
    assert.ok(!store.has(`devicelink/${LAPTOP}`));
    // Signing in again afterwards is a fresh, working sign-in.
    const later = { ...HOST, cookie: cookieFor("auth0|me", Date.now() + auth.SESSION_MS + 1000) };
    assert.strictEqual(parsed(await me.handler({ headers: later })).signedIn, true);
    // A repeat of the old request (its answer was lost) answers done and touches nothing new.
    await linkDevice(store, accountKey("auth0|me"), MINE);
    const again = await endpoint.handler(request({ headers: { cookie: otherCookie.cookie } }));
    assert.strictEqual(parsed(again).deleted, true);
    assert.ok(store.has(`devicelink/${MINE}`));
  });
});

test("a device linked while the deletion runs stops it being reported done, and the retry takes that device too", async () => {
  await withStore(async (store) => {
    await seed(store);
    const late = "my-tablet_padpadpadpadpadpadpadpad";
    const remove = store.delete;
    store.delete = async (key) => {
      if (key === "reports/r1" && !store.has(`devicelink/${late}`)) {
        await linkDevice(store, accountKey("auth0|me"), late);
        await store.put("reports/r9", report("r9", late));
      }
      return remove(key);
    };
    assert.strictEqual(parsed(await endpoint.handler(request())).deleted, false);
    assert.ok(store.has(`devicelink/${late}`));
    assert.strictEqual(parsed(await endpoint.handler(request())).deleted, true);
    assert.ok(!store.has("reports/r9") && !store.has(`devicelink/${late}`));
  });
});

test("merged sign-ins go together", async () => {
  await withStore(async (store) => {
    const { mine } = await seed(store);
    const second = accountKey("auth0|second");
    await mergeAccounts(store, second, mine);
    assert.strictEqual(parsed(await endpoint.handler(request({ sub: "auth0|second" }))).deleted, true);
    assert.deepStrictEqual(await store.list("reports/"), ["reports/r3"]);
    assert.deepStrictEqual(await store.list("accountalias/"), []);
    for (const sub of ["auth0|me", "auth0|second"]) {
      assert.strictEqual(parsed(await me.handler({ headers: { ...HOST, cookie: cookieFor(sub, Date.now() + auth.SESSION_MS - 60000) } })).signedIn, false, sub);
    }
  });
});

test("the native app's token can delete and is then revoked", async () => {
  await withStore(async (store) => {
    const { mine } = await seed(store);
    const headers = { authorization: bearerFor("auth0|me"), origin: "capacitor://localhost" };
    const response = await endpoint.handler(request({ headers }));
    assert.strictEqual(parsed(response).deleted, true);
    assert.ok(store.has("native-revoked/jti-auth0|me") && !store.has(`beta-user/${mine}`));
    store.data.set("native-revoked/jti-auth0|gone", { exp: Date.now() + 10000 });
    const revoked = await endpoint.handler(request({ headers: { authorization: bearerFor("auth0|gone") } }));
    assert.strictEqual(revoked.statusCode, 401);
  });
});

test("the deleted-account marker is pruned once every old session has expired", async () => {
  await withStore(async (store) => {
    await seed(store);
    await endpoint.handler(request());
    const [marker] = await store.list("account-deleted/");
    await pruneNativeRecords(store, Date.now());
    assert.ok(store.has(marker));
    await pruneNativeRecords(store, Date.now() + auth.SESSION_MS + 1000);
    assert.ok(!store.has(marker));
  });
});
