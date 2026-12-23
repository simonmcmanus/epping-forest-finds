/**
 * Beta access (netlify/functions/beta-codes.js, beta-redeem.js, lib/beta-access.js): an admin makes a code, a
 * signed-in person redeems it once, and that account then has every gated feature. Revoking takes it away.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const auth = require("../netlify/functions/lib/auth-session.js");
const features = require("../netlify/functions/features.js");
const codes = require("../netlify/functions/beta-codes.js");
const redeem = require("../netlify/functions/beta-redeem.js");
const beta = require("../netlify/functions/lib/beta-access.js");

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

test("an admin creates a five-character beta code that is easy to read aloud", async () => {
  await withStore(memoryStore(), async () => {
    const response = await adminPost({ action: "create", note: "Sam" });
    assert.equal(response.statusCode, 200);
    const made = JSON.parse(response.body);
    assert.match(made.code, /^[abcdefghjkmnpqrstuvwxyz2-9]{5}$/);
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
