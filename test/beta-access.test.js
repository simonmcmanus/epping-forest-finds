/**
 * Beta access (netlify/functions/beta-codes.js, beta-redeem.js, lib/beta-access.js): an admin makes a code, a
 * signed-in person redeems it once, and that account then has every gated feature. Revoking takes it away.
 */

"use strict";

const test = require("node:test");
const holdClockMidHour = require("./helpers/hold-clock");
const assert = require("node:assert/strict");
const auth = require("../netlify/functions/lib/auth-session.js");
const features = require("../netlify/functions/features.js");
const codes = require("../netlify/functions/beta-codes.js");
const redeem = require("../netlify/functions/beta-redeem.js");
const beta = require("../netlify/functions/lib/beta-access.js");
const { GOOD_NAMES, BAD_NAMES } = require("./helpers/beta-names.js");

const ADMIN = "beta-admin-pw";
const KEY = "k".repeat(40);
const ENV = { AUTH0_DOMAIN: "tenant.example.auth0.test", AUTH0_CLIENT_ID: "id", AUTH0_CLIENT_SECRET: "s", AUTH_SECRET: KEY, ADMIN_PASSWORD: ADMIN };

function memoryStore(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    async get(key) { return data.has(key) ? JSON.parse(JSON.stringify(data.get(key))) : null; },
    async getStrict(key) { return this.get(key); },
    async put(key, value) { data.set(key, JSON.parse(JSON.stringify(value))); },
    async delete(key) { data.delete(key); },
    async putIfNew(key, value) { if (data.has(key)) return false; data.set(key, JSON.parse(JSON.stringify(value))); return true; },
    async list(prefix) { return [...data.keys()].filter((k) => k.startsWith(prefix)); },
  };
}

async function withStore(store, run) {
  const saved = {};
  for (const k of Object.keys(ENV)) saved[k] = process.env[k];
  Object.assign(process.env, ENV);
  for (const m of [features, codes, redeem]) m.setStore(store);
  try { return await run(); } finally {
    for (const m of [features, codes, redeem]) m.setStore(null);
    for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
}

const cookieFor = (sub) => `ff_session=${encodeURIComponent(auth.sign({ sub, name: "Sam", exp: Date.now() + 60000 }, KEY))}`;
const adminHeaders = { authorization: `Bearer ${ADMIN}` };
const adminPost = (body) => codes.handler({ httpMethod: "POST", headers: adminHeaders, body: JSON.stringify(body) });
const adminList = async () => JSON.parse((await codes.handler({ httpMethod: "GET", headers: adminHeaders })).body).codes;
const redeemAs = (sub, code) => redeem.handler({ httpMethod: "POST", headers: sub ? { cookie: cookieFor(sub) } : {}, body: JSON.stringify({ code }) });
const communityFor = async (sub) => JSON.parse((await features.handler({ httpMethod: "GET", headers: sub ? { cookie: cookieFor(sub) } : {} })).body).community;
const create = async (note = "Sam") => JSON.parse((await adminPost({ action: "create", note })).body);

test("an admin creates a ten-character beta code that is easy to read aloud", async () => {
  await withStore(memoryStore(), async () => {
    const response = await adminPost({ action: "create", note: "Sam" });
    assert.equal(response.statusCode, 200);
    const made = JSON.parse(response.body);
    assert.match(made.code, /^[abcdefghjkmnpqrstuvwxyz2-9]{10}$/);
    assert.equal(made.status, "open");
    assert.equal(made.note, "Sam");
  });
});

test("beta codes cannot be made or listed without the admin password", async () => {
  const store = memoryStore();
  await withStore(store, async () => {
    for (const headers of [{}, { authorization: "Bearer wrong" }]) {
      const post = await codes.handler({ httpMethod: "POST", headers, body: JSON.stringify({ action: "create" }) });
      assert.equal(post.statusCode, 401);
      assert.equal((await codes.handler({ httpMethod: "GET", headers })).statusCode, 401);
    }
    assert.deepEqual(await adminList(), [], "nothing was created");
  });
});

test("an unrecognised admin request is a 400", async () => {
  await withStore(memoryStore(), async () => {
    assert.equal((await adminPost({ action: "explode" })).statusCode, 400);
    assert.equal((await codes.handler({ httpMethod: "POST", headers: adminHeaders, body: "{nope" })).statusCode, 400);
  });
});

test("the admin list shows open, claimed and revoked codes and never an account", async () => {
  await withStore(memoryStore(), async () => {
    const open = await create("open one");
    const claimed = await create("claimed one");
    const revoked = await create("revoked one");
    assert.equal((await redeemAs("auth0|a", claimed.code)).statusCode, 200);
    assert.equal((await adminPost({ action: "revoke", code: revoked.code })).statusCode, 200);
    const response = await codes.handler({ httpMethod: "GET", headers: adminHeaders });
    const list = JSON.parse(response.body).codes;
    const status = Object.fromEntries(list.map((c) => [c.code, c.status]));
    assert.deepEqual(status, { [open.code]: "open", [claimed.code]: "claimed", [revoked.code]: "revoked" });
    assert.ok(list.find((c) => c.code === claimed.code).claimedAt);
    assert.ok(!/claimedBy|account/i.test(response.body), "no account value is returned");
  });
});

test("redeeming an open code gives that account Community", async () => {
  await withStore(memoryStore(), async () => {
    const { code } = await create();
    assert.equal(await communityFor("auth0|a"), false);
    assert.equal((await redeemAs("auth0|a", code.toUpperCase())).statusCode, 200);
    assert.equal(await communityFor("auth0|a"), true);
    assert.equal(await communityFor(null), false, "anonymous readers are unchanged");
    assert.equal(await communityFor("auth0|b"), false, "other accounts are unchanged");
  });
});

test("an unknown code is 404 and a revoked code is 410", async () => {
  await withStore(memoryStore(), async () => {
    assert.equal((await redeemAs("auth0|a", "zzzzz")).statusCode, 404);
    const { code } = await create();
    await adminPost({ action: "revoke", code });
    const gone = await redeemAs("auth0|a", code);
    assert.equal(gone.statusCode, 410);
    assert.equal(JSON.parse(gone.body).error, "That beta link has been withdrawn.");
    assert.equal((await adminPost({ action: "revoke", code: "zzzzz" })).statusCode, 404);
  });
});

test("a badly formed code or body is 400", async () => {
  await withStore(memoryStore(), async () => {
    for (const code of ["", "abc", "a234el", "a2340", "ab-de", null]) {
      const response = await redeemAs("auth0|a", code);
      assert.equal(response.statusCode, 400, String(code));
      assert.equal(JSON.parse(response.body).error, "That beta link isn't valid.");
    }
    const bad = await redeem.handler({ httpMethod: "POST", headers: { cookie: cookieFor("auth0|a") }, body: "{nope" });
    assert.equal(bad.statusCode, 400);
  });
});

test("a used code cannot be redeemed again, even by the account that claimed it, and that account keeps its access", async () => {
  await withStore(memoryStore(), async () => {
    const { code } = await create();
    assert.equal((await redeemAs("auth0|a", code)).statusCode, 200);
    const again = await redeemAs("auth0|a", code);
    assert.equal(again.statusCode, 409);
    assert.equal(JSON.parse(again.body).error, "That beta link has already been used.");
    assert.equal(await communityFor("auth0|a"), true);
  });
});

test("the claimant's second redeem is 409 marked member, and nothing changes", async () => {
  await withStore(memoryStore(), async () => {
    const { code } = await create();
    await redeemAs("auth0|a", code);
    const again = await redeemAs("auth0|a", code);
    assert.equal(again.statusCode, 409);
    assert.equal(JSON.parse(again.body).member, true);
    assert.equal(JSON.parse(again.body).error, "That beta link has already been used.");
    assert.equal(await communityFor("auth0|a"), true);
    const other = await redeemAs("auth0|b", code);
    assert.equal(other.statusCode, 409);
    assert.notEqual(JSON.parse(other.body).member, true);
    assert.equal(await communityFor("auth0|b"), false);
    assert.equal(await communityFor("auth0|a"), true);
  });
});

test("a member who opens a link claimed by someone else is 409 marked member, keeps their own access, and nothing is granted", async () => {
  await withStore(memoryStore(), async () => {
    const x = (await create("A")).code;
    const y = (await create("B")).code;
    assert.equal((await redeemAs("auth0|a", x)).statusCode, 200);
    assert.equal((await redeemAs("auth0|b", y)).statusCode, 200);
    const wife = await redeemAs("auth0|b", x);
    assert.equal(wife.statusCode, 409);
    assert.equal(JSON.parse(wife.body).member, true);
    assert.equal(await communityFor("auth0|b"), true);
    const stranger = await redeemAs("auth0|c", x);
    assert.equal(stranger.statusCode, 409);
    assert.notEqual(JSON.parse(stranger.body).member, true);
    assert.equal(await communityFor("auth0|c"), false);
    assert.equal(await communityFor("auth0|a"), true);
  });
});

test("a member redeeming a revoked code is 410, never marked member", async () => {
  await withStore(memoryStore(), async () => {
    const x = (await create("A")).code;
    const y = (await create("B")).code;
    await redeemAs("auth0|a", x);
    await redeemAs("auth0|b", y);
    await adminPost({ action: "revoke", code: x });
    const res = await redeemAs("auth0|b", x);
    assert.equal(res.statusCode, 410);
    assert.notEqual(JSON.parse(res.body).member, true);
  });
});

test("a code belongs to one person: another account gets 409 and has no access", async () => {
  await withStore(memoryStore(), async () => {
    const { code } = await create();
    assert.equal((await redeemAs("auth0|a", code)).statusCode, 200);
    const second = await redeemAs("auth0|b", code);
    assert.equal(second.statusCode, 409);
    assert.equal(JSON.parse(second.body).error, "That beta link has already been used.");
    assert.equal(await communityFor("auth0|b"), false);
    assert.equal(await communityFor("auth0|a"), true);
  });
});

test("revoking a claimed code removes that person's Community access", async () => {
  await withStore(memoryStore(), async () => {
    const { code } = await create();
    await redeemAs("auth0|a", code);
    assert.equal(await communityFor("auth0|a"), true);
    assert.deepEqual(JSON.parse((await adminPost({ action: "revoke", code })).body), { ok: true });
    assert.equal(await communityFor("auth0|a"), false);
    assert.equal((await adminList())[0].status, "revoked", "the record is kept");
  });
});

test("a signed-out redeem is 401 and reveals nothing about the code", async () => {
  await withStore(memoryStore(), async () => {
    const { code } = await create();
    for (const tried of [code, "zzzzz", "bad"]) {
      const response = await redeemAs(null, tried);
      assert.equal(response.statusCode, 401);
      assert.deepEqual(JSON.parse(response.body), { error: "Sign in first." });
    }
  });
});

test("when the beta record cannot be read, nobody is given access", async () => {
  const inner = memoryStore();
  const store = { ...inner, get: async (key) => { if (key.startsWith("beta-user/")) throw new Error("down"); return inner.get(key); },
    getStrict: async (key) => { if (key.startsWith("beta-user/")) throw new Error("down"); return inner.getStrict(key); } };
  await withStore(store, async () => {
    const response = await features.handler({ httpMethod: "GET", headers: { cookie: cookieFor("auth0|a") } });
    assert.equal(response.statusCode, 200);
    assert.equal(JSON.parse(response.body).community, false);
  });
});

test("an admin change that cannot reach storage is a 503", async () => {
  const fail = async () => { throw new Error("down"); };
  await withStore({ get: fail, getStrict: fail, put: fail, delete: fail, list: fail }, async () => {
    const response = await adminPost({ action: "create", note: "Sam" });
    assert.equal(response.statusCode, 503);
    assert.equal(JSON.parse(response.body).error, "Storage unavailable: nothing was saved. Try again.");
  });
});

test("an account whose code was revoked has no Community access even if its beta record was left behind", async () => {
  const inner = memoryStore();
  await withStore(inner, async () => {
    const { code } = await create();
    await redeemAs("auth0|a", code);
    assert.equal(await communityFor("auth0|a"), true);
    // A revoke that landed after the claim, with no clean-up of the account's record.
    await inner.put(`beta-code/${code}`, { ...(await inner.get(`beta-code/${code}`)), revokedAt: Date.now() });
    assert.equal(await communityFor("auth0|a"), false);
  });
});

test("an account whose beta record names a code it does not hold has no Community access", async () => {
  const inner = memoryStore();
  await withStore(inner, async () => {
    const { code } = await create();
    await redeemAs("auth0|a", code);
    await inner.put(`beta-user/${require("../netlify/functions/lib/community-account").accountKey("auth0|b")}`, { code, at: 1 });
    assert.equal(await communityFor("auth0|b"), false);
  });
});

test("a code revoked while it is being redeemed is 410 and leaves the account without access", async () => {
  const inner = memoryStore();
  await withStore(inner, async () => {
    const { code } = await create();
    const revokingMidWay = { ...inner, async put(key, value) {
      await inner.put(key, value);
      if (key.startsWith("beta-user/")) await inner.put(`beta-code/${code}`, { ...(await inner.get(`beta-code/${code}`)), revokedAt: Date.now() });
    } };
    const result = await beta.redeem(revokingMidWay, { sub: "auth0|a" }, code);
    assert.equal(result.status, 410);
    assert.equal(result.error, "That beta link has been withdrawn.");
    assert.equal(await communityFor("auth0|a"), false);
    assert.equal(await inner.get(`beta-user/${require("../netlify/functions/lib/community-account").accountKey("auth0|a")}`), null);
  });
});

test("a claimant whose grant failed to write retries the same link and is let in, once", async () => {
  const inner = memoryStore();
  await withStore(inner, async () => {
    const { code } = await create();
    let failed = false;
    const flaky = { ...inner, async put(key, value) {
      if (key.startsWith("beta-user/") && !failed) { failed = true; throw new Error("transient"); }
      return inner.put(key, value);
    } };
    await assert.rejects(beta.redeem(flaky, { sub: "auth0|a" }, code));
    assert.equal(await communityFor("auth0|a"), false);
    assert.equal((await redeemAs("auth0|b", code)).statusCode, 409);
    assert.equal(await communityFor("auth0|b"), false);
    assert.equal((await redeemAs("auth0|a", code)).statusCode, 200);
    assert.equal(await communityFor("auth0|a"), true);
    const again = await redeemAs("auth0|a", code);
    assert.equal(again.statusCode, 409);
    assert.equal(JSON.parse(again.body).member, true);
  });
});

test("creating a code without a note is refused and writes nothing", async () => {
  for (const note of [undefined, "", "   \t "]) {
    const store = memoryStore();
    await withStore(store, async () => {
      const response = await adminPost({ action: "create", note });
      assert.equal(response.statusCode, 400);
      assert.deepEqual(JSON.parse(response.body), { error: "Add a name for the person this code is for." });
      assert.deepEqual(await store.list("beta-code/"), [], "no beta-code record was written");
    });
  }
});

test("creating a code with a note still works and trims the note", async () => {
  await withStore(memoryStore(), async () => {
    const response = await adminPost({ action: "create", note: "  Sam from the club  " });
    assert.equal(response.statusCode, 200);
    assert.equal(JSON.parse(response.body).note, "Sam from the club");
  });
});

test("the admin list gives the revoked date of a revoked code and never an account", async () => {
  await withStore(memoryStore(), async () => {
    const claimed = await create("claimed then revoked");
    const open = await create("still open");
    assert.equal((await redeemAs("auth0|a", claimed.code)).statusCode, 200);
    assert.equal((await adminPost({ action: "revoke", code: claimed.code })).statusCode, 200);
    const response = await codes.handler({ httpMethod: "GET", headers: adminHeaders });
    const list = JSON.parse(response.body).codes;
    assert.equal(typeof list.find((c) => c.code === claimed.code).revokedAt, "number");
    assert.equal("revokedAt" in list.find((c) => c.code === open.code), false);
    assert.ok(!/claimedBy|account/i.test(response.body), "no account value is returned");
  });
});

const accountKeyOf = (sub) => require("../netlify/functions/lib/community-account").accountKey(sub);

test("a revoke that runs in full while a claim is being written still ends as 410 with no access", async () => {
  const inner = memoryStore();
  await withStore(inner, async () => {
    const { code } = await create();
    let revoked = false;
    const interleaved = { ...inner, async put(key, value) {
      if (key === `beta-code/${code}` && value.claimedBy && !revoked) { revoked = true; await beta.revokeCode(inner, code); }
      await inner.put(key, value);
    } };
    const result = await beta.redeem(interleaved, { sub: "auth0|a" }, code);
    assert.equal(result.status, 410);
    assert.equal(result.error, "That beta link has been withdrawn.");
    assert.equal(await communityFor("auth0|a"), false);
    assert.equal(await inner.get(`beta-user/${accountKeyOf("auth0|a")}`), null);
    assert.equal((await adminList())[0].status, "revoked");
  });
});

test("a revoke that lands after the claim and before the access is written is 410 with no access", async () => {
  const inner = memoryStore();
  await withStore(inner, async () => {
    const { code } = await create();
    let revoked = false;
    const interleaved = { ...inner, async put(key, value) {
      if (key.startsWith("beta-user/") && !revoked) { revoked = true; await beta.revokeCode(inner, code); }
      await inner.put(key, value);
    } };
    const result = await beta.redeem(interleaved, { sub: "auth0|a" }, code);
    assert.equal(result.status, 410);
    assert.equal(await communityFor("auth0|a"), false);
    assert.equal(await inner.get(`beta-user/${accountKeyOf("auth0|a")}`), null);
  });
});

test("revoking removes an existing claimant's access record as well as refusing the code", async () => {
  const inner = memoryStore();
  await withStore(inner, async () => {
    const { code } = await create();
    await redeemAs("auth0|a", code);
    assert.ok(await inner.get(`beta-user/${accountKeyOf("auth0|a")}`));
    await adminPost({ action: "revoke", code });
    assert.equal(await inner.get(`beta-user/${accountKeyOf("auth0|a")}`), null);
    assert.equal(await communityFor("auth0|a"), false);
    assert.equal((await redeemAs("auth0|a", code)).statusCode, 410);
    assert.equal(await communityFor("auth0|a"), false);
  });
});

test("a code revoked before revocation had its own record is still refused and gives no access", async () => {
  const inner = memoryStore();
  await withStore(inner, async () => {
    await inner.put("beta-code/abcde", { note: "old", createdAt: 5, revokedAt: 1234 });
    assert.equal((await redeemAs("auth0|a", "abcde")).statusCode, 410);
    assert.equal(await communityFor("auth0|a"), false);
    assert.equal(await inner.get(`beta-user/${accountKeyOf("auth0|a")}`), null);
    const [row] = await adminList();
    assert.equal(row.status, "revoked");
    assert.equal(row.revokedAt, 1234);
    // And an old claimed-then-revoked code with a left-over access record grants nothing.
    await inner.put("beta-code/fghjk", { note: "old2", createdAt: 6, claimedBy: accountKeyOf("auth0|b"), claimedAt: 7, revokedAt: 9 });
    await inner.put(`beta-user/${accountKeyOf("auth0|b")}`, { code: "fghjk", at: 7 });
    assert.equal(await communityFor("auth0|b"), false);
  });
});

test("the list shows a revoked claimed code as revoked with a numeric revoked date and no account", async () => {
  await withStore(memoryStore(), async () => {
    const { code } = await create("Sam");
    await redeemAs("auth0|a", code);
    await adminPost({ action: "revoke", code });
    const response = await codes.handler({ httpMethod: "GET", headers: adminHeaders });
    const row = JSON.parse(response.body).codes.find((c) => c.code === code);
    assert.equal(row.status, "revoked");
    assert.equal(typeof row.revokedAt, "number");
    assert.ok(!/claimedBy|account/i.test(response.body));
  });
});

test("revoking an earlier code does not take away access an account got from a later code", async () => {
  await withStore(memoryStore(), async () => {
    const first = await create("first");
    const second = await create("second");
    await redeemAs("auth0|x", first.code);
    await redeemAs("auth0|x", second.code);
    assert.equal(await communityFor("auth0|x"), true);
    assert.equal((await adminPost({ action: "revoke", code: first.code })).statusCode, 200);
    assert.equal(await communityFor("auth0|x"), true, "the account keeps the access its other code gives");
  });
});

// --- The deployed store is eventually consistent: an update to an existing key reaches readers late ---
const { staleStore } = require("./helpers/stale-store.js");

test("a new tester's first redeem is accepted and Community shows at once, though the store is slow to update", async () => {
  await withStore(staleStore(), async () => {
    const { code } = await create();
    assert.equal((await redeemAs("auth0|a", code)).statusCode, 200);
    assert.equal(await communityFor("auth0|a"), true);
  });
});

test("when two accounts race for one code, exactly one is let in", async () => {
  await withStore(staleStore(), async () => {
    const { code } = await create();
    const results = await Promise.all(["auth0|a", "auth0|b"].map((sub) => redeemAs(sub, code)));
    assert.deepEqual(results.map((r) => r.statusCode).sort(), [200, 409]);
    const access = [await communityFor("auth0|a"), await communityFor("auth0|b")];
    assert.deepEqual(access, results.map((r) => r.statusCode === 200));
  });
});

test("a used code is refused to a second person while the store still shows it as unused", async () => {
  await withStore(staleStore(), async () => {
    const { code } = await create();
    await redeemAs("auth0|a", code);
    assert.equal((await redeemAs("auth0|b", code)).statusCode, 409);
    assert.equal(await communityFor("auth0|b"), false);
    const again = await redeemAs("auth0|a", code);
    assert.equal(again.statusCode, 409);
    assert.equal(JSON.parse(again.body).member, true);
  });
});

test("the admin list shows a code as claimed as soon as it is redeemed", async () => {
  await withStore(staleStore(), async () => {
    const { code } = await create();
    assert.equal((await adminList())[0].status, "open");
    await redeemAs("auth0|a", code);
    const [row] = await adminList();
    assert.equal(row.status, "claimed");
    assert.equal(typeof row.claimedAt, "number");
  });
});

test("revoking a just-redeemed code removes access at once", async () => {
  await withStore(staleStore(), async () => {
    const { code } = await create();
    assert.equal((await redeemAs("auth0|a", code)).statusCode, 200);
    await adminPost({ action: "revoke", code });
    assert.equal(await communityFor("auth0|a"), false);
    assert.equal((await redeemAs("auth0|b", code)).statusCode, 410);
    assert.equal((await adminList())[0].status, "revoked");
  });
});

test("a claimant whose access failed to save can retry at once, and nobody else can take the code", async () => {
  const inner = staleStore();
  await withStore(inner, async () => {
    const { code } = await create();
    let failed = false;
    const flaky = { ...inner, async put(key, value) {
      if (key.startsWith("beta-user/") && !failed) { failed = true; throw new Error("transient"); }
      return inner.put(key, value);
    } };
    await assert.rejects(beta.redeem(flaky, { sub: "auth0|a" }, code));
    assert.equal((await redeemAs("auth0|b", code)).statusCode, 409);
    assert.equal((await redeemAs("auth0|a", code)).statusCode, 200);
    assert.equal(await communityFor("auth0|a"), true);
  });
});

test("a code claimed before claims had their own record stays claimed by the same person", async () => {
  const claimant = accountKeyOf("auth0|a");
  const store = staleStore({ "beta-code/abcde": { note: "old", createdAt: 1, claimedBy: claimant, claimedAt: 2 },
    [`beta-user/${claimant}`]: { code: "abcde", at: 2 } });
  await withStore(store, async () => {
    assert.equal(await communityFor("auth0|a"), true);
    assert.equal((await redeemAs("auth0|b", "abcde")).statusCode, 409);
    assert.equal(await communityFor("auth0|b"), false);
    assert.equal((await adminList())[0].status, "claimed");
    await adminPost({ action: "revoke", code: "abcde" });
    assert.equal(await communityFor("auth0|a"), false);
  });
});

test("when who holds a code cannot be read, nobody is given access", async () => {
  const inner = memoryStore();
  await withStore(inner, async () => {
    const { code } = await create();
    await redeemAs("auth0|a", code);
    const down = { ...inner, async getStrict(key) { if (key.startsWith("beta-claim/")) throw new Error("down"); return inner.get(key); } };
    assert.equal(await beta.betaMember(down, { sub: "auth0|a" }), false);
    await assert.rejects(beta.redeem(down, { sub: "auth0|b" }, code));
  });
});

// Reads of the given keys fail until `down` is cleared, as in a storage blip.
function readsFail(store, prefix) {
  const flaky = { ...store, down: true };
  flaky.getStrict = async (key) => {
    if (flaky.down && key.startsWith(prefix)) throw new Error("blip");
    return store.getStrict(key);
  };
  flaky.get = (key) => flaky.getStrict(key).catch(() => null); // the real store's `get` reads a failure as nothing
  return flaky;
}

// Every read redeem makes to decide whether the caller is already a member.
for (const prefix of ["beta-user/", "accountalias/"]) {
  test(`a tester opening a used link while ${prefix} cannot be read is asked to try again, not told it is used`, async () => {
    const inner = memoryStore();
    const account = require("../netlify/functions/lib/community-account.js");
    await withStore(inner, async () => {
      const { code } = await create();
      await redeemAs("auth0|old", code);
      // The claim is spent once the sign-ins are merged, so only the membership check can let this person on.
      await account.mergeAccounts(inner, accountKeyOf("auth0|old"), accountKeyOf("auth0|a"));
      const flaky = readsFail(inner, prefix);
      redeem.setStore(flaky);
      const sub = prefix === "accountalias/" ? "auth0|old" : "auth0|a";
      const response = await redeemAs(sub, code);
      assert.equal(response.statusCode, 503);
      assert.equal(JSON.parse(response.body).error, "Storage unavailable. Try again.");
      flaky.down = false;
      const again = await redeemAs(sub, code);
      assert.equal(again.statusCode, 409);
      assert.equal(JSON.parse(again.body).member, true);
    });
  });
}

test("a claimant's retry is let in when the store still remembers the code as unclaimed", async () => {
  const inner = staleStore({}, { cachedMisses: ["beta-claim/"] });
  await withStore(inner, async () => {
    const { code } = await create();
    let failed = false;
    const flaky = { ...inner, async put(key, value) {
      if (key.startsWith("beta-user/") && !failed) { failed = true; throw new Error("transient"); }
      return inner.put(key, value);
    } };
    await assert.rejects(beta.redeem(flaky, { sub: "auth0|a" }, code));
    assert.equal((await redeemAs("auth0|b", code)).statusCode, 409);
    assert.equal((await redeemAs("auth0|a", code)).statusCode, 200);
    assert.equal(await communityFor("auth0|a"), true);
  });
});

// --- The alpha gate: a redeemed code lets the tester into the app ---
const { pathToFileURL } = require("node:url");
const path = require("node:path");
const gateUrl = pathToFileURL(path.join(__dirname, "..", "netlify", "edge-functions", "alpha-gate.js")).href;
async function loadGate() {
  const emitWarning = process.emitWarning;
  process.emitWarning = () => {};
  try { return await import(gateUrl); } finally { process.emitWarning = emitWarning; }
}
const PASSED = { passed: "through to the app" };
async function visitApp(secrets, cookie) {
  const gate = await loadGate();
  globalThis.Netlify = { env: { get: (name) => (name === "ALPHA_SECRETS" ? secrets : undefined) } };
  return gate.default(new Request("https://example.test/nearby", { headers: cookie ? { cookie } : {} }), { next: () => PASSED });
}
const alphaCookieOf = (response) => ((response.multiValueHeaders || {})["Set-Cookie"] || []).find((c) => c.startsWith("ef_alpha="));
async function withAlpha(value, run) {
  const saved = process.env.ALPHA_SECRETS;
  if (value === undefined) delete process.env.ALPHA_SECRETS; else process.env.ALPHA_SECRETS = value;
  try { return await run(); } finally { if (saved === undefined) delete process.env.ALPHA_SECRETS; else process.env.ALPHA_SECRETS = saved; }
}
const httpsHeaders = (sub) => ({ cookie: cookieFor(sub), host: "example.test", "x-forwarded-proto": "https" });

test("a tester who redeems a beta code is let through the alpha gate with the cookie the redeem set", async () => {
  await withStore(memoryStore(), () => withAlpha("first phase, second phase", async () => {
    const { code } = await create();
    const res = await redeem.handler({ httpMethod: "POST", headers: httpsHeaders("auth0|a"), body: JSON.stringify({ code }) });
    assert.equal(res.statusCode, 200);
    const cookie = alphaCookieOf(res);
    assert.ok(cookie, "an ef_alpha cookie is set");
    assert.match(cookie, /Path=\/; Max-Age=31536000; HttpOnly; SameSite=Lax; Secure$/);
    assert.ok(!res.body.includes("second phase"), "the secret is never in the body");
    const sent = cookie.split(";")[0];
    assert.equal(await visitApp("first phase, second phase", sent), PASSED, "the gate accepts it");
    assert.equal((await visitApp("first phase, second phase")).status, 302, "without the cookie the gate still refuses");
    assert.equal(decodeURIComponent(sent.split("=")[1]), "second phase", "the newest (last) secret is used");
  }));
});

test("a member opening a link claimed by someone else also gets the alpha cookie", async () => {
  await withStore(memoryStore(), () => withAlpha("one-secret", async () => {
    const x = (await create()).code;
    await redeemAs("auth0|a", x);
    const again = await redeem.handler({ httpMethod: "POST", headers: httpsHeaders("auth0|a"), body: JSON.stringify({ code: x }) });
    assert.equal(again.statusCode, 409);
    assert.equal(JSON.parse(again.body).member, true);
    assert.equal(await visitApp("one-secret", alphaCookieOf(again).split(";")[0]), PASSED);
  }));
});

test("the alpha cookie has no Secure flag over plain http (local development)", async () => {
  await withStore(memoryStore(), () => withAlpha("one-secret", async () => {
    const { code } = await create();
    const res = await redeem.handler({ httpMethod: "POST", headers: { cookie: cookieFor("auth0|a"), host: "localhost:8888" }, body: JSON.stringify({ code }) });
    assert.equal(res.statusCode, 200);
    assert.ok(!/Secure/.test(alphaCookieOf(res)));
  }));
});

test("with no alpha secrets configured, a redeem sets no alpha cookie", async () => {
  for (const value of [undefined, "", " , "]) {
    await withStore(memoryStore(), () => withAlpha(value, async () => {
      const { code } = await create();
      const res = await redeemAs("auth0|a", code);
      assert.equal(res.statusCode, 200);
      assert.equal(alphaCookieOf(res), undefined);
    }));
  }
});

test("a refused redeem never sets the alpha cookie", async () => {
  await withStore(memoryStore(), () => withAlpha("one-secret", async () => {
    const taken = (await create()).code;
    await redeemAs("auth0|a", taken);
    const revoked = (await create()).code;
    await adminPost({ action: "revoke", code: revoked });
    const outcomes = {
      "signed out (401)": await redeemAs(null, taken),
      "malformed code (400)": await redeemAs("auth0|c", "AB"),
      "unknown code (404)": await redeemAs("auth0|c", "zzzzz"),
      "revoked code (410)": await redeemAs("auth0|c", revoked),
      "claimed by someone else, not a member (409)": await redeemAs("auth0|c", taken),
      "bad body (400)": await redeem.handler({ httpMethod: "POST", headers: { cookie: cookieFor("auth0|c") }, body: "{nope" }),
      "wrong method (405)": await redeem.handler({ httpMethod: "GET", headers: { cookie: cookieFor("auth0|c") } }),
    };
    for (const [name, res] of Object.entries(outcomes)) assert.equal(alphaCookieOf(res), undefined, name);
    assert.equal(outcomes["claimed by someone else, not a member (409)"].statusCode, 409);
    const down = memoryStore();
    down.getStrict = async () => { throw new Error("down"); };
    down.get = down.getStrict;
    await withStore(down, async () => {
      const res = await redeemAs("auth0|c", taken);
      assert.equal(res.statusCode, 503);
      assert.equal(alphaCookieOf(res), undefined, "storage failure (503)");
    });
  }));
});

// --- Codes already issued were five characters; new ones are ten ---
test("a five-character code issued earlier still redeems, lists, names its tester and can be revoked", async () => {
  const issued = () => memoryStore({ "beta-code/abcde": { note: "Early tester", createdAt: 1 } });
  // The local development store flattens "/" in listed keys.
  const flatten = (inner) => ({ ...inner, async list(prefix) { return (await inner.list(prefix)).map((k) => k.replace("/", "_")); } });
  for (const store of [issued(), flatten(issued())]) {
    await withStore(store, async () => {
      const made = await create("New tester");
      assert.deepEqual((await adminList()).map((r) => r.code).sort(), ["abcde", made.code].sort());
      assert.equal((await redeemAs("auth0|early", "ABCDE")).statusCode, 200);
      assert.equal((await redeemAs("auth0|new", made.code)).statusCode, 200);
      assert.equal(await communityFor("auth0|early"), true);
      const notes = await beta.loadBetaNotes(store);
      assert.equal(notes.get(accountKeyOf("auth0|early")), "Early tester");
      assert.equal(notes.get(accountKeyOf("auth0|new")), "New tester");
      assert.equal((await adminPost({ action: "revoke", code: "abcde" })).statusCode, 200);
      assert.equal(await communityFor("auth0|early"), false);
    });
  }
});

// --- Unrecognised links are limited per account and per address ---
const tryFrom = (sub, code, ip) => redeem.handler({ httpMethod: "POST",
  headers: { cookie: cookieFor(sub), ...(ip ? { "x-nf-client-connection-ip": ip } : {}) }, body: JSON.stringify({ code }) });
const unknown = (i) => `zzzzzzzz${"abcdefghjk"[Math.floor(i / 10)]}${"abcdefghjk"[i % 10]}`;
const HOUR_START = Date.UTC(2026, 11, 25, 10, 0, 0);

test("an account is paused after ten unrecognised links in an hour, and let back in the next hour", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: HOUR_START });
  await withStore(memoryStore(), async () => {
    const { code } = await create();
    for (let i = 0; i < 10; i += 1) assert.equal((await tryFrom("auth0|a", unknown(i), `10.0.0.${i}`)).statusCode, 404);
    const paused = await tryFrom("auth0|a", code, "10.0.1.1");
    assert.equal(paused.statusCode, 429);
    assert.equal(JSON.parse(paused.body).error, "Too many tries. Try again in an hour.");
    assert.equal(paused.headers["Retry-After"], "3600");
    assert.equal(await communityFor("auth0|a"), false);
    t.mock.timers.setTime(HOUR_START + 60 * 60 * 1000);
    assert.equal((await tryFrom("auth0|a", code, "10.0.1.1")).statusCode, 200);
  });
});

test("an address is paused after thirty unrecognised links, without affecting testers elsewhere", async (t) => {
  holdClockMidHour(t);
  await withStore(memoryStore(), async () => {
    const first = await create("first");
    const second = await create("second");
    for (let i = 0; i < 30; i += 1) assert.equal((await tryFrom(`auth0|x${i}`, unknown(i), "203.0.113.9")).statusCode, 404);
    assert.equal((await tryFrom("auth0|new", first.code, "203.0.113.9")).statusCode, 429);
    assert.equal((await tryFrom("auth0|new", first.code, "198.51.100.4")).statusCode, 200);
    for (let i = 0; i < 12; i += 1) await tryFrom("auth0|x0", unknown(i), "203.0.113.9");
    assert.equal((await tryFrom("auth0|other", second.code, "198.51.100.5")).statusCode, 200);
  });
});

test("opening real links, however often, never pauses anyone", async () => {
  await withStore(memoryStore(), async () => {
    const mine = await create("mine");
    const theirs = await create("theirs");
    const gone = await create("gone");
    await adminPost({ action: "revoke", code: gone.code });
    await tryFrom("auth0|b", theirs.code, "203.0.113.9");
    assert.equal((await tryFrom("auth0|a", mine.code, "203.0.113.9")).statusCode, 200);
    for (let i = 0; i < 40; i += 1) {
      assert.equal((await tryFrom("auth0|a", mine.code, "203.0.113.9")).statusCode, 409);
      assert.equal((await tryFrom("auth0|a", gone.code, "203.0.113.9")).statusCode, 410);
      assert.equal((await tryFrom("auth0|a", "nope", "203.0.113.9")).statusCode, 400);
    }
    assert.equal((await tryFrom("auth0|a", unknown(0), "203.0.113.9")).statusCode, 404);
  });
});

test("unrecognised links sent all at once are held to the same limit", async (t) => {
  holdClockMidHour(t);
  await withStore(staleStore(), async () => {
    const results = await Promise.all(Array.from({ length: 25 }, (_, i) => tryFrom("auth0|a", unknown(i), "203.0.113.9")));
    assert.equal(results.filter((r) => r.statusCode === 404).length, 10);
    assert.equal(results.filter((r) => r.statusCode === 429).length, 15);
  });
});

test("when the limit cannot be recorded, redeeming is a 503 and nothing is claimed", async () => {
  const inner = memoryStore();
  await withStore(inner, async () => {
    const { code } = await create();
    redeem.setStore({ ...inner, async putIfNew(key, value) { if (key.startsWith("ips/")) throw new Error("down"); return inner.putIfNew(key, value); } });
    assert.equal((await tryFrom("auth0|a", code, "203.0.113.9")).statusCode, 503);
    assert.deepEqual(await inner.list("beta-claim/"), []);
    assert.deepEqual(await inner.list("accounts/"), [], "the failed request is not counted");
  });
});

test("the limit's records name neither the account nor the address, and are cleared by the daily tidy-up", async () => {
  const inner = memoryStore();
  await withStore(inner, async () => {
    await tryFrom("auth0|a", unknown(0), "203.0.113.9");
    const keys = [...(await inner.list("accounts/")), ...(await inner.list("ips/"))];
    assert.equal(keys.length, 2);
    for (const key of keys) assert.ok(!key.includes("203.0.113.9") && !key.includes(accountKeyOf("auth0|a")) && !key.includes("auth0"), key);
    const { pruneDailyCaps } = require("../netlify/functions/lib/report-rate-limit");
    assert.equal(await pruneDailyCaps(inner, Date.now() + 3 * 24 * 60 * 60 * 1000), 2);
  });
});

// "Greet them as": the only text about a tester that their invite may show. The note stays private to the admin.
const createGreeted = (greeting, note = "Sam, keeps losing his password") => adminPost({ action: "create", note, greeting });

test("the greeting is stored, returned by create and list, and tidied", async () => {
  const store = memoryStore();
  await withStore(store, async () => {
    const response = await createGreeted("  Mary   Jane \n");
    assert.equal(response.statusCode, 200);
    const made = JSON.parse(response.body);
    assert.equal(made.greeting, "Mary Jane");
    assert.equal((await adminList())[0].greeting, "Mary Jane");
    assert.equal((await store.get(`beta-code/${made.code}`)).greeting, "Mary Jane");
  });
});

test("names in any script, with apostrophes, hyphens and full stops, are accepted up to 30 characters", async () => {
  await withStore(memoryStore(), async () => {
    for (const name of ["Zoë", "O'Neill", "D’Arcy", "Anne-Marie", "J. R.", "Сергей", "प्रिया", "李雷", "a".repeat(30), "𠮷".repeat(30)]) {
      const response = await createGreeted(name);
      assert.equal(response.statusCode, 200, name);
      assert.equal(JSON.parse(response.body).greeting, name);
    }
  });
});

test("a greeting that is not a plain name is refused with a clear message and nothing is written", async () => {
  for (const greeting of ["<b>Sam</b>", "https://evil.example", "Sam2", "Sam!", "Sam, hi", "a".repeat(31), "-", "...", 42, { a: 1 }]) {
    const store = memoryStore();
    await withStore(store, async () => {
      const response = await createGreeted(greeting);
      assert.equal(response.statusCode, 400, JSON.stringify(greeting));
      assert.deepEqual(JSON.parse(response.body), {
        error: "Use up to 30 letters, with spaces, apostrophes, hyphens or full stops (like J. R.). Or leave it blank.",
        field: "greeting",
      });
      assert.deepEqual(await store.list("beta-code/"), []);
    });
  }
});

test("a blank greeting stores none, and redeeming answers as before", async () => {
  for (const greeting of [undefined, null, "", "   "]) {
    const store = memoryStore();
    await withStore(store, async () => {
      const made = JSON.parse((await createGreeted(greeting)).body);
      assert.ok(!("greeting" in made));
      assert.ok(!("greeting" in (await adminList())[0]));
      assert.ok(!("greeting" in (await store.get(`beta-code/${made.code}`))));
      assert.deepEqual(JSON.parse((await redeemAs("auth0|a", made.code)).body), { ok: true });
    });
  }
});

test("a successful redeem answers with the greeting and never the note, and the record keeps the greeting", async () => {
  const store = memoryStore();
  await withStore(store, async () => {
    const made = JSON.parse((await createGreeted("Sam")).body);
    const response = await redeemAs("auth0|a", made.code);
    assert.equal(response.statusCode, 200);
    assert.deepEqual(JSON.parse(response.body), { ok: true, greeting: "Sam" });
    assert.ok(!response.body.includes("password"), "the private note never reaches the tester");
    assert.equal((await store.get(`beta-code/${made.code}`)).greeting, "Sam");
    assert.equal((await adminList())[0].greeting, "Sam");
  });
});

test("a used or withdrawn code answers without the greeting or the note", async () => {
  await withStore(memoryStore(), async () => {
    const used = JSON.parse((await createGreeted("Sam")).body);
    await redeemAs("auth0|a", used.code);
    const withdrawn = JSON.parse((await createGreeted("Sam")).body);
    await adminPost({ action: "revoke", code: withdrawn.code });
    const answers = [
      [await redeemAs("auth0|a", used.code), 409], // the claimant again, marked member
      [await redeemAs("auth0|b", used.code), 409],
      [await redeemAs("auth0|b", withdrawn.code), 410],
      [await redeemAs(null, used.code), 401],
    ];
    for (const [response, status] of answers) {
      assert.equal(response.statusCode, status);
      assert.ok(!/greeting|Sam|password/.test(response.body), response.body);
    }
  });
});

test("an invite name may hold initials and hyphens but never reads as a web address", () => {
  for (const name of GOOD_NAMES) assert.equal(beta.cleanGreeting(name), name, JSON.stringify(name));
  for (const name of BAD_NAMES) assert.equal(beta.cleanGreeting(name), null, JSON.stringify(name));
});
