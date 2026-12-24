/**
 * Merging two sign-ins must not take beta access away (lib/community-account.js mergeAccounts, lib/beta-access.js).
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const beta = require("../netlify/functions/lib/beta-access.js");
const account = require("../netlify/functions/lib/community-account.js");

function memoryStore() {
  const data = new Map();
  return {
    async get(key) { return data.has(key) ? JSON.parse(JSON.stringify(data.get(key))) : null; },
    async getStrict(key) { return this.get(key); },
    async put(key, value) { data.set(key, JSON.parse(JSON.stringify(value))); },
    async delete(key) { data.delete(key); },
    async list(prefix) { return [...data.keys()].filter((k) => k.startsWith(prefix)); },
  };
}

const FIRST = { sub: "auth0|first" };   // the signed-in account the merge starts from (survivor)
const SECOND = { sub: "google|second" }; // the login merged in
const keyOf = (s) => account.accountKey(s.sub);
const merge = (store) => account.mergeAccounts(store, keyOf(SECOND), keyOf(FIRST));
const { staleStore } = require("./helpers/stale-store.js");
const statusOf = async (store, code) => (await beta.listCodes(store)).find((c) => c.code === code).status;

async function redeemed(store, session) {
  const { code } = await beta.createCode(store, "Sam");
  assert.deepEqual(await beta.redeem(store, session, code), { ok: true });
  return code;
}

test("a merged-in login that redeemed the beta code still gives the survivor beta access", async () => {
  const store = memoryStore();
  const code = await redeemed(store, SECOND);
  assert.equal(await beta.betaMember(store, FIRST), false);
  await merge(store);
  assert.equal(await beta.betaMember(store, FIRST), true);
  assert.equal(await beta.betaMember(store, SECOND), true);
  assert.equal(await statusOf(store, code), "claimed");
});

test("revoking the code after a merge removes the access it granted", async () => {
  const store = memoryStore();
  const code = await redeemed(store, SECOND);
  await merge(store);
  await beta.revokeCode(store, code);
  assert.equal(await beta.betaMember(store, FIRST), false);
  assert.equal(await beta.betaMember(store, SECOND), false);
  assert.equal(await statusOf(store, code), "revoked");
});

test("a survivor that already has beta keeps it, and revoking either code removes only its own access", async () => {
  const store = memoryStore();
  const mine = await redeemed(store, FIRST);
  const theirs = await redeemed(store, SECOND);
  await merge(store);
  assert.equal(await beta.betaMember(store, FIRST), true);
  await beta.revokeCode(store, theirs);
  assert.equal(await beta.betaMember(store, FIRST), true, "the dropped code's revoke leaves the survivor's own grant");
  await beta.revokeCode(store, mine);
  assert.equal(await beta.betaMember(store, FIRST), false);
});

test("a revoked code's access is not carried over by a merge", async () => {
  const store = memoryStore();
  const code = await redeemed(store, SECOND);
  await beta.revokeCode(store, code);
  await merge(store);
  assert.equal(await beta.betaMember(store, FIRST), false);
  assert.equal(await beta.betaMember(store, SECOND), false);
  assert.equal(await statusOf(store, code), "revoked");
});

test("a merge retried after the alias was written still moves the beta access", async () => {
  const store = memoryStore();
  await redeemed(store, SECOND);
  // The first attempt got as far as the alias, then failed before the grant moved.
  await store.put(`accountalias/${keyOf(SECOND)}`, { to: keyOf(FIRST), at: 1 });
  assert.equal(await beta.betaMember(store, FIRST), false);
  const result = await merge(store);
  assert.equal(result.ok, true);
  assert.equal(await beta.betaMember(store, FIRST), true);
});

test("a merge retried after the grant was copied but before the old record went completes the move", async () => {
  const store = memoryStore();
  const code = await redeemed(store, SECOND);
  const old = await store.get(`beta-user/${keyOf(SECOND)}`);
  await store.put(`beta-user/${keyOf(FIRST)}`, old);
  await merge(store);
  assert.equal(await beta.betaMember(store, FIRST), true);
  await beta.revokeCode(store, code);
  assert.equal(await beta.betaMember(store, FIRST), false);
});

test("merging twice changes nothing the second time", async () => {
  const store = memoryStore();
  await redeemed(store, SECOND);
  await merge(store);
  await merge(store);
  assert.equal(await beta.betaMember(store, FIRST), true);
});

test("the surviving account has beta access as soon as the merge ends, and loses it on revoke, though the store is slow", async () => {
  const store = staleStore();
  const code = await redeemed(store, SECOND);
  await merge(store);
  assert.equal(await beta.betaMember(store, FIRST), true);
  await beta.revokeCode(store, code);
  assert.equal(await beta.betaMember(store, FIRST), false);
});

test("merging a login with an older claimed code gives the survivor access at once", async () => {
  const store = staleStore({ "beta-code/abcde": { note: "old", createdAt: 1, claimedBy: keyOf(SECOND), claimedAt: 2 },
    [`beta-user/${keyOf(SECOND)}`]: { code: "abcde", at: 2 } });
  assert.equal(await beta.betaMember(store, SECOND), true);
  await merge(store);
  assert.equal(await beta.betaMember(store, FIRST), true);
});

const { deleteCommunityData } = require("../netlify/functions/lib/community-delete.js");

// A device on the survivor, so the account's community data can be deleted afterwards.
const DEVICE = "0123456789abcdef0123456789abcdef";
async function deleteSurvivorData(store) {
  assert.equal((await account.linkDevice(store, keyOf(FIRST), DEVICE)).ok, true);
  await deleteCommunityData(store, { deviceId: DEVICE, includeAccount: true });
  assert.equal(await store.get(`accountalias/${keyOf(SECOND)}`), null, "the deletion removed the merge alias");
}
// Fails the first write to a key with this prefix.
function failingOnce(store, prefix) {
  let failed = false;
  return { ...store, async put(key, value) {
    if (key.startsWith(prefix) && !failed) { failed = true; throw new Error("transient"); }
    return store.put(key, value);
  } };
}

test("deleting a merged account's community data leaves its beta access with it, not the merged-away login", async () => {
  const store = memoryStore();
  const code = await redeemed(store, SECOND);
  await merge(store);
  await deleteSurvivorData(store);
  assert.equal(await beta.betaMember(store, FIRST), true);
  assert.equal(await beta.betaMember(store, SECOND), false);
  assert.equal((await beta.redeem(store, SECOND, code)).status, 409);
  assert.equal(await beta.betaMember(store, SECOND), false);
});

test("a merge that fails before the alias is written still leaves the survivor with beta access", async () => {
  const store = memoryStore();
  await redeemed(store, SECOND);
  await assert.rejects(merge(failingOnce(store, "accountalias/")));
  assert.equal(await beta.betaMember(store, FIRST), true);
  await merge(store);
  assert.equal(await beta.betaMember(store, FIRST), true);
  assert.equal(await beta.betaMember(store, SECOND), true);
});

test("a merge that stopped while moving the code's holder finishes it on retry", async () => {
  const store = memoryStore();
  await redeemed(store, SECOND);
  await assert.rejects(merge(failingOnce(store, "beta-code/")));
  await merge(store);
  await deleteSurvivorData(store);
  assert.equal(await beta.betaMember(store, FIRST), true);
  assert.equal(await beta.betaMember(store, SECOND), false);
});

test("a code the merge dropped cannot restore access once the survivor's own code is revoked", async () => {
  const store = memoryStore();
  const mine = await redeemed(store, FIRST);
  const theirs = await redeemed(store, SECOND);
  await merge(store);
  await beta.revokeCode(store, mine);
  for (const session of [FIRST, SECOND]) {
    assert.equal((await beta.redeem(store, session, theirs)).status, 409);
    assert.equal(await beta.betaMember(store, session), false);
  }
});

test("a login whose code the merge dropped cannot redeem it again after the account's data is deleted", async () => {
  const store = memoryStore();
  await redeemed(store, FIRST);
  const theirs = await redeemed(store, SECOND);
  await merge(store);
  await deleteSurvivorData(store);
  assert.equal((await beta.redeem(store, SECOND, theirs)).status, 409);
  assert.equal(await beta.betaMember(store, SECOND), false);
});

test("an older claimed code the merge dropped stays used for both logins", async () => {
  const store = memoryStore();
  const mine = await redeemed(store, FIRST);
  await store.put("beta-code/abcde", { note: "old", createdAt: 1, claimedBy: keyOf(SECOND), claimedAt: 2 });
  await store.put(`beta-user/${keyOf(SECOND)}`, { code: "abcde", at: 2 });
  await merge(store);
  await beta.revokeCode(store, mine);
  assert.equal((await beta.redeem(store, FIRST, "abcde")).status, 409);
  assert.equal(await beta.betaMember(store, FIRST), false);
  await deleteSurvivorData(store);
  assert.equal((await beta.redeem(store, SECOND, "abcde")).status, 409);
  assert.equal(await beta.betaMember(store, SECOND), false);
});

test("a merge keeps the greeting on the code record", async () => {
  const store = memoryStore();
  const { code } = await beta.createCode(store, "private note", "Sam");
  await beta.redeem(store, SECOND, code);
  await merge(store);
  assert.equal((await store.get(`beta-code/${code}`)).greeting, "Sam");
});

// Account deletion takes the tester's name off every invite they used, and leaves the invite used.
async function greetedAndRedeemed(store, session, greeting) {
  const { code } = await beta.createCode(store, `private note about ${greeting}`, greeting);
  assert.equal((await beta.redeem(store, session, code)).ok, true);
  return code;
}
const codeRecord = (store, code) => store.get(`beta-code/${code}`);
async function assertErased(store, code) {
  const record = await codeRecord(store, code);
  assert.ok(!("greeting" in record), "the greeting is gone");
  assert.equal(record.note, "Deleted account");
}

test("deleting account data removes the tester's name from every invite held by the account or a merged login", async () => {
  const store = memoryStore();
  const mine = await greetedAndRedeemed(store, FIRST, "Sam");
  const theirs = await greetedAndRedeemed(store, SECOND, "Sammy");
  // A revoked invite's claim is not re-pointed by the merge: only the merge alias ties it to the account.
  const revoked = await greetedAndRedeemed(store, { sub: SECOND.sub }, "Samuel");
  await beta.revokeCode(store, revoked);
  const older = (await beta.createCode(store, "older note", "Old Sam")).code;
  await store.put(`beta-code/${older}`, { ...(await codeRecord(store, older)), claimedBy: keyOf(SECOND), claimedAt: 1 });
  const other = await greetedAndRedeemed(store, { sub: "auth0|someone-else" }, "Alex");
  await merge(store);
  const claims = new Map();
  for (const code of [mine, theirs, revoked]) claims.set(code, await store.get(`beta-claim/${code}`));
  const statuses = async () => (await beta.listCodes(store)).map((c) => `${c.code} ${c.status}`).sort();
  const before = await statuses();

  await deleteSurvivorData(store);

  for (const code of [mine, theirs, revoked, older]) await assertErased(store, code);
  assert.equal((await codeRecord(store, other)).greeting, "Alex");
  assert.equal((await codeRecord(store, other)).note, "private note about Alex");
  for (const code of [mine, theirs, revoked]) assert.deepEqual(await store.get(`beta-claim/${code}`), claims.get(code));
  assert.deepEqual(await statuses(), before, "a used invite stays used");
  assert.equal(await beta.betaMember(store, FIRST), true, "access is left as it was");
  assert.equal((await beta.redeem(store, { sub: "auth0|newcomer" }, mine)).status, 409);
  const notes = await beta.loadBetaNotes(store);
  assert.equal(notes.has(keyOf(FIRST)), false, "a returning person is not named Deleted account");
  assert.equal(notes.get(account.accountKey("auth0|someone-else")), "private note about Alex");
});

test("deleting one device's data only leaves the invite's name", async () => {
  const store = memoryStore();
  const code = await greetedAndRedeemed(store, FIRST, "Sam");
  await account.linkDevice(store, keyOf(FIRST), DEVICE);
  await deleteCommunityData(store, { deviceId: DEVICE });
  assert.equal((await codeRecord(store, code)).greeting, "Sam");
});

test("a deletion that fails while removing an invite's name removes it when sent again", async () => {
  for (const failing of ["getStrict", "put"]) {
    const store = memoryStore();
    const code = await greetedAndRedeemed(store, SECOND, "Sam");
    await beta.revokeCode(store, code);
    await merge(store);
    await account.linkDevice(store, keyOf(FIRST), DEVICE);
    let failed = false;
    const flaky = { ...store, async [failing](key, value) {
      if (key === `beta-code/${code}` && !failed) { failed = true; throw new Error("transient"); }
      return store[failing](key, value);
    } };
    const request = () => deleteCommunityData(flaky, { deviceId: DEVICE, includeAccount: true });
    await assert.rejects(request(), /transient/, failing);
    assert.equal((await request()).invites, 1, failing);
    await assertErased(store, code);
  }
});
