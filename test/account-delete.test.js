/**
 * In-app account deletion (POST /api/auth/delete-account, spec-community.md "Data deletion").
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert");

const auth = require("../netlify/functions/lib/auth-session.js");
const { accountKey, accountOf, linkDevice, mergeAccounts } = require("../netlify/functions/lib/community-account.js");
const beta = require("../netlify/functions/lib/beta-access.js");
const endpoint = require("../netlify/functions/auth-delete-account.js");
const me = require("../netlify/functions/auth-me.js");
const link = require("../netlify/functions/auth-link.js");
const { deleteAccountData } = require("../netlify/functions/lib/community-delete.js");
const { pruneNativeRecords } = require("../netlify/functions/auth-native-prune-scheduled.js");
const communityReport = require("../netlify/functions/community-report.js");
const missingData = require("../netlify/functions/report-missing-data.js");
const crypto = require("node:crypto");

const YEAR_MS = 365 * 24 * 60 * 60 * 1000;
const deviceHash = (id) => crypto.createHash("sha256").update(`ff-device:${id}`).digest("hex").slice(0, 32);
const post = (body) => ({ httpMethod: "POST", headers: { ...HOST }, body: JSON.stringify(body) });
const upload = (id, deviceId) => post({ ...report(id, deviceId) });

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
    assert.deepStrictEqual([parsed(who).signedIn, parsed(who).accountDeleted], [false, true]);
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

test("a queued upload from a deleted device is refused and stores nothing", async () => {
  await withStore(async (store) => {
    await seed(store);
    communityReport.setStore(store);
    try {
      await endpoint.handler(request());
      const before = JSON.stringify([...store.data]);
      for (const device of [MINE, LAPTOP]) {
        const refused = await communityReport.handler(upload("queued-after-delete", device));
        assert.strictEqual(refused.statusCode, 410);
        assert.strictEqual(parsed(refused).deviceDeleted, true);
      }
      assert.strictEqual(JSON.stringify([...store.data]), before);
      // A device nobody deleted still reports, and only hashes of the deleted ids are kept.
      assert.strictEqual((await communityReport.handler(upload("still-fine", THEIRS))).statusCode, 200);
      assert.ok(store.has(`deleted-device/${deviceHash(MINE)}`));
    } finally {
      communityReport.setStore(null);
    }
  });
});

test("a report that lands while its device is being deleted is taken back out", async () => {
  await withStore(async (store) => {
    communityReport.setStore(store);
    const create = store.putIfNew;
    store.putIfNew = async (key, value) => {
      await store.put(`deleted-device/${deviceHash(MINE)}`, { at: Date.now() });
      return create(key, value);
    };
    try {
      const refused = await communityReport.handler(upload("racing-report", MINE));
      assert.strictEqual(refused.statusCode, 410);
      assert.ok(!store.has("reports/racing-report") && !store.has(`mine/${MINE}`));
    } finally {
      communityReport.setStore(null);
    }
  });
});

test("queued feedback from a deleted device files no public issue", async () => {
  await withStore(async (store) => {
    await seed(store);
    await endpoint.handler(request());
    const saved = { token: process.env.GITHUB_TOKEN, fetch: global.fetch };
    process.env.GITHUB_TOKEN = "token";
    const called = [];
    global.fetch = async (url) => { called.push(String(url)); return { ok: true, status: 201, json: async () => ({ number: 1, items: [] }) }; };
    missingData.setRateLimitStore(store);
    missingData.setClaimStore(store);
    try {
      const refused = await missingData.handler(post({ reportType: "feedback", details: "Hello", deviceId: MINE, requestId: "queued-feedback" }));
      assert.strictEqual(refused.statusCode, 410);
      assert.strictEqual(parsed(refused).deviceDeleted, true);
      assert.deepStrictEqual(called, []);
    } finally {
      missingData.setRateLimitStore(null);
      missingData.setClaimStore(null);
      global.fetch = saved.fetch;
      if (saved.token === undefined) delete process.env.GITHUB_TOKEN; else process.env.GITHUB_TOKEN = saved.token;
    }
  });
});

test("a deleted Community ID cannot be linked to an account again", async () => {
  await withStore(async (store) => {
    await seed(store);
    await endpoint.handler(request());
    const refused = await link.handler({ httpMethod: "POST", headers: { ...HOST, cookie: cookieFor("auth0|new") }, body: JSON.stringify({ deviceId: MINE }) });
    assert.strictEqual(refused.statusCode, 410);
    assert.strictEqual(parsed(refused).deviceDeleted, true);
    assert.ok(!store.has(`devicelink/${MINE}`));
  });
});

test("the refusal of a deleted device lasts a year, long enough for anything still queued", async () => {
  await withStore(async (store) => {
    await seed(store);
    await endpoint.handler(request());
    await pruneNativeRecords(store, Date.now() + YEAR_MS - 60000);
    assert.ok(store.has(`deleted-device/${deviceHash(MINE)}`));
    await pruneNativeRecords(store, Date.now() + YEAR_MS + 60000);
    assert.ok(!store.has(`deleted-device/${deviceHash(MINE)}`));
  });
});

test("the deletion, and every other device told of it, names the sign-ins and devices that went", async () => {
  await withStore(async (store) => {
    const { mine } = await seed(store);
    const second = accountKey("auth0|second");
    await mergeAccounts(store, second, mine);
    const done = parsed(await endpoint.handler(request()));
    assert.deepStrictEqual([...done.accounts].sort(), [mine, second].sort());
    assert.deepStrictEqual([...done.devices].sort(), [deviceHash(MINE), deviceHash(LAPTOP)].sort());
    const other = parsed(await me.handler({ headers: { ...HOST, cookie: cookieFor("auth0|second", Date.now() + auth.SESSION_MS - 60000) } }));
    assert.strictEqual(other.accountDeleted, true);
    assert.deepStrictEqual([...other.accounts].sort(), [mine, second].sort());
    assert.deepStrictEqual([...other.devices].sort(), [...done.devices].sort());
    const repeat = await endpoint.handler(request({ headers: { cookie: cookieFor("auth0|me", Date.now() + auth.SESSION_MS - 60000) } }));
    assert.deepStrictEqual(parsed(repeat).accounts.sort(), [mine, second].sort(), "a repeat names them too");
  });
});

test("another native device is told the account was deleted even though its token is revoked", async () => {
  await withStore(async (store) => {
    await seed(store);
    const headers = { authorization: bearerFor("auth0|me"), origin: "capacitor://localhost" };
    await endpoint.handler(request({ headers }));
    assert.strictEqual(parsed(await me.handler({ headers: { ...HOST, ...headers } })).accountDeleted, true);
  });
});

test("a failure while the merged sign-ins are being removed is never reported as done on retry", async () => {
  await withStore(async (store) => {
    const { mine } = await seed(store);
    const second = accountKey("auth0|second");
    await mergeAccounts(store, second, mine);
    store.broken.add(`accountalias/${second}`);
    const asSecond = () => endpoint.handler(request({ sub: "auth0|second" }));
    assert.strictEqual((await asSecond()).statusCode, 503);
    assert.ok(!store.has(`account-deleted/${second}`));
    assert.strictEqual((await asSecond()).statusCode, 503, "still not done while it still cannot be removed");
    store.broken.clear();
    assert.strictEqual(parsed(await asSecond()).deleted, true);
    assert.deepStrictEqual(await store.list("accountalias/"), []);
  });
});

test("the requesting sign-in is the last to be marked as deleted", async () => {
  await withStore(async (store) => {
    const { mine } = await seed(store);
    const second = accountKey("auth0|second");
    await mergeAccounts(store, second, mine);
    const written = [];
    const put = store.put;
    store.put = async (key, value) => { if (key.startsWith("account-deleted/")) written.push(key); return put(key, value); };
    await endpoint.handler(request());
    assert.deepStrictEqual(written, [`account-deleted/${second}`, `account-deleted/${mine}`]);
  });
});

test("a retry after a half-released invite takes the account off it", async () => {
  await withStore(async (store) => {
    const { code } = await seed(store);
    const put = store.put;
    let failed = false;
    store.put = async (key, value) => {
      if (!failed && key === `beta-code/${code}` && !value.claimedBy) { failed = true; throw new Error("store down"); }
      return put(key, value);
    };
    assert.strictEqual((await endpoint.handler(request())).statusCode, 503);
    assert.strictEqual(parsed(await endpoint.handler(request())).deleted, true);
    assert.strictEqual((await store.get(`beta-code/${code}`)).claimedBy, undefined);
    assert.strictEqual((await beta.redeem(store, { sub: "auth0|me" }, code)).status, 409);
  });
});

test("issue numbers to check by hand are logged even when the deletion has not finished", async (t) => {
  await withStore(async (store) => {
    await seed(store);
    await store.put(`issues/${MINE}/7`, {});
    await store.put(`issues/${MINE}/8`, {});
    const warn = t.mock.method(console, "warn", () => {});
    const { setDeployStamp } = require("../netlify/functions/lib/deploy-context.js");
    const saved = { token: process.env.GITHUB_TOKEN, fetch: global.fetch };
    process.env.GITHUB_TOKEN = "token";
    setDeployStamp({ production: true });
    // #7 has gone (left for a person); #8 cannot be read just now.
    global.fetch = async (url) => (/issues\/7/.test(String(url))
      ? { ok: false, status: 404, headers: { get: () => null }, json: async () => ({}) }
      : { ok: false, status: 500, headers: { get: () => null }, json: async () => ({}) });
    try {
      assert.strictEqual(parsed(await endpoint.handler(request())).deleted, false);
      const logged = warn.mock.calls.map((c) => c.arguments.join(" ")).join("\n");
      assert.match(logged, /check by hand.*"pending":\[7\]/);
    } finally {
      setDeployStamp(null);
      global.fetch = saved.fetch;
      if (saved.token === undefined) delete process.env.GITHUB_TOKEN; else process.env.GITHUB_TOKEN = saved.token;
    }
  });
});

// A marker is the last thing written, after the aliases that said which sign-ins were one person's are gone.
for (const failing of ["second", "me"]) {
  test(`a failed sign-out marker (${failing}) is retried for every merged sign-in, naming the same accounts and devices`, async () => {
    await withStore(async (store) => {
      const { mine } = await seed(store);
      const second = accountKey("auth0|second");
      await mergeAccounts(store, second, mine);
      const put = store.put;
      let failed = false;
      store.put = async (key, value) => {
        if (!failed && key === `account-deleted/${accountKey(`auth0|${failing}`)}`) { failed = true; throw new Error("store down"); }
        return put(key, value);
      };
      const asMe = () => endpoint.handler(request());
      assert.strictEqual((await asMe()).statusCode, 503);
      const done = parsed(await asMe());
      assert.strictEqual(done.deleted, true);
      assert.deepStrictEqual([...done.accounts].sort(), [mine, second].sort());
      assert.deepStrictEqual([...done.devices].sort(), [deviceHash(MINE), deviceHash(LAPTOP)].sort());
      for (const sub of ["auth0|me", "auth0|second"]) {
        const who = parsed(await me.handler({ headers: { ...HOST, cookie: cookieFor(sub, Date.now() + auth.SESSION_MS - 60000) } }));
        assert.deepStrictEqual([who.signedIn, who.accountDeleted], [false, true], sub);
        assert.deepStrictEqual([...who.devices].sort(), [...done.devices].sort(), sub);
      }
      assert.deepStrictEqual(await store.list("account-leaving/"), []);
    });
  });
}

test("a deletion that was never finished leaves no list behind once every old sign-in has expired", async () => {
  await withStore(async (store) => {
    await seed(store);
    const put = store.put;
    store.put = async (key, value) => { if (key.startsWith("account-deleted/")) throw new Error("store down"); return put(key, value); };
    await endpoint.handler(request());
    store.put = put;
    assert.strictEqual((await store.list("account-leaving/")).length, 1);
    await pruneNativeRecords(store, Date.now() + auth.SESSION_MS + 1000);
    assert.deepStrictEqual(await store.list("account-leaving/"), []);
  });
});

test("a deletion sees records written moments before it, where ordinary reads still lag", async () => {
  await withStore(async (store) => {
    const { mine } = await seed(store);
    const unfiled = `photo-unfiled/${MINE}/cccc-3333.jpg`;
    await store.put(`issues/${MINE}/7`, { ts: 1, photos: ["aaaa-1111.jpg"] });
    await store.put(`mine/${MINE}`, [{ id: "f", kind: "feedback", issue: 8, ts: 1 }]);
    await store.put(unfiled, { ts: 1 });
    await store.put(`account-leaving/${mine}`, { accounts: [mine], devices: ["f".repeat(32)], exp: Date.now() + auth.SESSION_MS });
    const lagging = (key) => [`issues/${MINE}/`, `mine/${MINE}`, "photo-unfiled/", "account-leaving/"].some((prefix) => key.startsWith(prefix));
    const latest = { get: store.getStrict, list: store.list };
    store.getLatest = (key) => latest.get(key);
    store.listLatest = (prefix) => latest.list(prefix);
    store.get = store.getStrict = async (key) => (lagging(key) ? null : latest.get(key));
    store.list = async (prefix) => (await latest.list(prefix)).filter((key) => !lagging(key));

    const photos = [];
    let hashes = [];
    const summary = await deleteAccountData(store, mine, { photos: { delete: async (id) => photos.push(id) }, afterRemoved: async (logins, devices) => { hashes = devices; } });

    assert.deepStrictEqual([...summary.issues.pending].sort(), [7, 8]);
    assert.deepStrictEqual(photos.sort(), ["aaaa-1111.jpg", "cccc-3333.jpg"]);
    assert.ok(hashes.includes("f".repeat(32)), "what an earlier attempt listed is carried on");
    assert.ok(!store.data.has(unfiled) && !store.data.has(`issues/${MINE}/7`) && !store.data.has(`mine/${MINE}`));
  });
});

test("deleting an account takes its moved and pin-off positions off the map, even while the tree register cannot be read", async () => {
  const store = memoryStore();
  const account = accountKey("auth0|me");
  await linkDevice(store, account, MINE);
  const target = { targetLat: 51.6, targetLon: 0, lat: 51.60005, lon: 0, newLat: 51.60005, newLon: 0, accuracy: 5 };
  await store.put("reports/offset-report-1", { ...report("offset-report-1", MINE), ...target, status: "VERIFIED_OFFSET" });
  await store.put("reports/offset-report-2", { ...report("offset-report-2", THEIRS), ...target, status: "VERIFIED_OFFSET" });
  await store.put("computed", { overlay: {
    "tree:1": { s: "confirmed", n: 2, t: 1, off: { n: 2, lat: 51.6001, lon: 0, tlat: 51.6, tlon: 0, t: 1 } },
    "tree:2": { s: "questioned", st: "MOVED", moved: true, lat: 51.7, lon: 0.1, n: 3, t: 1 },
  } });
  await deleteAccountData(store, account, { fetchJson: async () => { throw new Error("register down"); } });
  const { overlay } = await store.get("computed");
  assert.equal(overlay["tree:1"].off, undefined);
  assert.ok(!Object.values(overlay).some((entry) => entry.moved || entry.lat !== undefined));
});

// The login records at Auth0 (App Store 5.1.1(v)). Auth0 is stubbed: a token endpoint and the users it holds.
const AUTH0_USER = "https://tenant.eu.auth0.test/api/v2/users/";

async function withAuth0(t, { users = ["auth0|me"], env = {}, production = true } = {}, run) {
  const { setDeployStamp } = require("../netlify/functions/lib/deploy-context.js");
  const wanted = { AUTH0_MGMT_CLIENT_ID: "mgmt-id", AUTH0_MGMT_CLIENT_SECRET: "mgmt-secret", AUTH0_MGMT_DOMAIN: "tenant.eu.auth0.test", ...env };
  const saved = { fetch: global.fetch };
  for (const name of Object.keys(wanted)) { saved[name] = process.env[name]; if (wanted[name] === undefined) delete process.env[name]; else process.env[name] = wanted[name]; }
  const auth0 = { users: new Set(users), calls: [], fail: new Set(), onDelete: null };
  global.fetch = async (url, options = {}) => {
    const address = String(url);
    const answer = (status, body = {}) => ({ ok: status >= 200 && status < 300, status, headers: { get: () => null }, json: async () => body });
    if (!address.includes("auth0")) return answer(404);
    auth0.calls.push({ url: address, method: options.method, headers: options.headers || {}, body: options.body });
    if (address.endsWith("/oauth/token")) return auth0.fail.has("token") ? answer(401) : answer(200, { access_token: "mgmt-token" });
    const sub = decodeURIComponent(address.slice(address.lastIndexOf("/") + 1));
    if (auth0.onDelete) auth0.onDelete(sub);
    if (auth0.fail.has(sub)) return answer(500);
    return answer(auth0.users.delete(sub) ? 204 : 404);
  };
  const logged = [];
  t.mock.method(console, "warn", (...args) => logged.push(args.join(" ")));
  setDeployStamp(production ? { production: true } : null);
  try { return await run(auth0, logged); } finally {
    setDeployStamp(null);
    global.fetch = saved.fetch;
    for (const name of Object.keys(wanted)) { if (saved[name] === undefined) delete process.env[name]; else process.env[name] = saved[name]; }
  }
}

// The merge as a person does it: signed in as one login, then signing in with the second.
async function mergeByCallback(store, keep, second) {
  const callback = require("../netlify/functions/auth-callback.js");
  callback.setStore(store);
  const real = global.fetch;
  global.fetch = async (url) => ({ ok: true, status: 200, json: async () => (String(url).endsWith("/userinfo") ? { sub: second, name: "Sam" } : { access_token: "t" }) });
  try {
    const state = auth.stateCookie({ state: "s1", ret: "/settings", merge: await accountOf(store, { sub: keep }) }, KEY).split(";")[0];
    const response = await callback.handler({ headers: { ...HOST, cookie: `${state}; ${cookieFor(keep)}` }, queryStringParameters: { code: "c", state: "s1" } });
    assert.match(response.multiValueHeaders["Set-Cookie"].join(), /ff_merge_result=(merged|same)/);
  } finally {
    global.fetch = real;
    callback.setStore(null);
  }
}

test("deleting an account also deletes the login at Auth0, after the app data and before signing out", async (t) => {
  await withStore(async (store) => {
    await seed(store);
    await withAuth0(t, {}, async (auth0) => {
      auth0.onDelete = () => {
        assert.deepStrictEqual([...store.data.keys()].filter((k) => k.startsWith("reports/")), ["reports/r3"]);
        assert.deepStrictEqual([...store.data.keys()].filter((k) => k.startsWith("account-deleted/")), []);
      };
      const response = await endpoint.handler(request());
      assert.strictEqual(parsed(response).deleted, true);
      assert.strictEqual(auth0.users.size, 0);
      const [token, removal] = auth0.calls;
      assert.strictEqual(token.url, "https://tenant.eu.auth0.test/oauth/token");
      assert.deepStrictEqual(JSON.parse(token.body), { grant_type: "client_credentials", client_id: "mgmt-id", client_secret: "mgmt-secret", audience: "https://tenant.eu.auth0.test/api/v2/" });
      assert.deepStrictEqual([removal.method, removal.url, removal.headers.Authorization], ["DELETE", `${AUTH0_USER}auth0%7Cme`, "Bearer mgmt-token"]);
      assert.deepStrictEqual(keysHolding(store, "auth0|"), []);
    });
  });
});

test("merged sign-ins are deleted at Auth0 too, whichever of them asks", async (t) => {
  for (const asking of ["auth0|me", "google-oauth2|2"]) {
    await withStore(async (store) => {
      await seed(store);
      await mergeByCallback(store, "auth0|me", "google-oauth2|2");
      await withAuth0(t, { users: ["auth0|me", "google-oauth2|2", "auth0|them"] }, async (auth0, logged) => {
        assert.strictEqual(parsed(await endpoint.handler(request({ sub: asking }))).deleted, true);
        assert.deepStrictEqual([...auth0.users], ["auth0|them"], asking);
        assert.deepStrictEqual(keysHolding(store, "google-oauth2|2"), []);
        assert.deepStrictEqual(logged, []);
      });
    });
  }
});

for (const failing of ["token", "auth0|me", "google-oauth2|2"]) {
  test(`an Auth0 failure (${failing}) is not reported as done, and asking again from either sign-in finishes it`, async (t) => {
    for (const retryAs of ["auth0|me", "google-oauth2|2"]) {
      await withStore(async (store) => {
        await seed(store);
        await mergeByCallback(store, "auth0|me", "google-oauth2|2");
        await withAuth0(t, { users: ["auth0|me", "google-oauth2|2"] }, async (auth0, logged) => {
          auth0.fail.add(failing);
          const failed = await endpoint.handler(request());
          assert.deepStrictEqual([failed.statusCode, parsed(failed).deleted, failed.multiValueHeaders], [503, false, undefined]);
          assert.deepStrictEqual(await store.list("account-deleted/"), []);
          assert.doesNotMatch(logged.join(), /auth0\|me|google-oauth2|mgmt-secret|mgmt-token/);
          auth0.fail.clear();
          assert.strictEqual(parsed(await endpoint.handler(request({ sub: retryAs }))).deleted, true);
          assert.strictEqual(auth0.users.size, 0);
          assert.deepStrictEqual(keysHolding(store, "google-oauth2|2"), []);
        });
      });
    }
  });
}

test("a sign-out marker that fails after Auth0 has removed the logins is finished by asking again", async (t) => {
  await withStore(async (store) => {
    await seed(store);
    await withAuth0(t, {}, async (auth0) => {
      const put = store.put;
      store.put = async (key, value) => { if (key.startsWith("account-deleted/")) throw new Error("store down"); return put(key, value); };
      assert.strictEqual((await endpoint.handler(request())).statusCode, 503);
      assert.strictEqual(auth0.users.size, 0);
      store.put = put;
      assert.strictEqual(parsed(await endpoint.handler(request())).deleted, true);
    });
  });
});

test("sign-ins merged before their ids were kept do not block deletion, and are counted for a check by hand", async (t) => {
  await withStore(async (store) => {
    const { mine } = await seed(store);
    await mergeAccounts(store, accountKey("google-oauth2|2"), mine);
    await withAuth0(t, { users: ["auth0|me", "google-oauth2|2"] }, async (auth0, logged) => {
      assert.strictEqual(parsed(await endpoint.handler(request())).deleted, true);
      assert.deepStrictEqual([...auth0.users], ["google-oauth2|2"]);
      assert.match(logged.join("\n"), /Auth0 logins to check by hand: 1$/);
      assert.doesNotMatch(logged.join(), new RegExp(`auth0\\||google|${mine}`));
    });
  });
});

test("merging the same sign-ins again records the ids an older merge did not keep", async (t) => {
  await withStore(async (store) => {
    const { mine } = await seed(store);
    await mergeAccounts(store, accountKey("google-oauth2|2"), mine);
    await mergeByCallback(store, "auth0|me", "google-oauth2|2");
    await withAuth0(t, { users: ["auth0|me", "google-oauth2|2"] }, async (auth0) => {
      assert.strictEqual(parsed(await endpoint.handler(request())).deleted, true);
      assert.strictEqual(auth0.users.size, 0);
    });
  });
});

test("merging again while signed in as the merged-away sign-in still deletes both at Auth0", async (t) => {
  await withStore(async (store) => {
    await seed(store);
    await mergeByCallback(store, "auth0|me", "google-oauth2|2");
    await mergeByCallback(store, "google-oauth2|2", "google-oauth2|2");
    await withAuth0(t, { users: ["auth0|me", "google-oauth2|2"] }, async (auth0, logged) => {
      assert.strictEqual(parsed(await endpoint.handler(request({ sub: "google-oauth2|2" }))).deleted, true);
      assert.deepStrictEqual([...auth0.users], []);
      assert.deepStrictEqual(logged, []);
    });
  });
});

for (const [name, options] of [
  ["without the management key", { env: { AUTH0_MGMT_CLIENT_SECRET: undefined } }],
  ["on a preview deploy", { production: false }],
]) {
  test(`${name}, the account is deleted here and Auth0 is not asked`, async (t) => {
    await withStore(async (store) => {
      await seed(store);
      await withAuth0(t, options, async (auth0) => {
        assert.strictEqual(parsed(await endpoint.handler(request())).deleted, true);
        assert.deepStrictEqual(auth0.calls, []);
        assert.strictEqual(auth0.users.size, 1);
      });
    });
  });
}

test("the management API is at the sign-in domain unless a tenant domain is given", async (t) => {
  await withStore(async (store) => {
    await seed(store);
    await withAuth0(t, { env: { AUTH0_MGMT_DOMAIN: undefined } }, async (auth0) => {
      assert.strictEqual(parsed(await endpoint.handler(request())).deleted, true);
      assert.strictEqual(auth0.calls[0].url, `https://${ENV.AUTH0_DOMAIN}/oauth/token`);
    });
  });
});
