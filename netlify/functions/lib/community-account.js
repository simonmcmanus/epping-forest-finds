// Community accounts: one account can own several anonymous device ids (phone, laptop), so scores
// and the log add up across them. The device id stays the ledger key; an account is only a list of
// device ids, so no reports are moved or rewritten when someone signs in.
const crypto = require("crypto");
const { readStrict } = require("./community-store");
const { EMPTY_SCORE } = require("./community-computed");
const { loadDeviceOwners } = require("./community-links");

// The provider's subject id is never stored in the clear: the account key is its hash.
function accountKey(sub) {
  return crypto.createHash("sha256").update(String(sub)).digest("hex").slice(0, 32);
}

// Who owns a device is one record per device: `devicelink/<deviceId>` = { account }. That is the only
// thing trusted. An account's membership is a set of independent marker records,
// `accountdevices/<account>/<deviceId>`, written one per device, so two links never read-modify-write
// a shared list and nothing can be lost to a concurrent update. Every read still checks the owner record
// (devicesForRequest), so a stray or half-written marker can never expose another account's device.
//
// The store has no atomic compare-and-set, so linking claims the owner record first, then re-reads it to
// see whether a concurrent link won the write, and only then writes the marker. A failure between the two
// leaves the device owned but not yet a member, which linking the same pair again completes.
const markerPrefix = (account) => `accountdevices/${account}/`;

async function linkDevice(store, account, deviceId) {
  const owner = await store.get(`devicelink/${deviceId}`);
  // An owner record that points at a merged-away account counts as the surviving account.
  if (owner && (await canonicalAccount(store, owner.account)) !== (await canonicalAccount(store, account))) {
    return { ok: false, status: 409, error: "This device is already linked to another account." };
  }
  if (!owner) {
    await store.put(`devicelink/${deviceId}`, { account });
    const claimed = await store.get(`devicelink/${deviceId}`);
    if (!claimed || claimed.account !== account) return { ok: false, status: 409, error: "This device is already linked to another account." };
  } else if (owner.account !== account) {
    await store.put(`devicelink/${deviceId}`, { account });
  }
  await store.put(`${markerPrefix(account)}${deviceId}`, { at: Date.now() });
  return { ok: true };
}

// Merging two sign-ins leaves an alias behind: a login that was merged away still works, but as the account it
// was merged into. Followed a few hops so a chain of merges resolves, with a cap so a cycle cannot loop.
const ALIAS_PREFIX = "accountalias/";

// With `strict`, an alias that cannot be read throws instead of reading as "not merged".
async function canonicalAccount(store, key, { strict = false } = {}) {
  let current = key;
  for (let hop = 0; hop < 5; hop += 1) {
    const aliasKey = `${ALIAS_PREFIX}${current}`;
    const alias = await (strict ? readStrict(store, aliasKey) : store.get(aliasKey));
    if (!alias || !alias.to || alias.to === current) return current;
    current = alias.to;
  }
  return current;
}

// The account a signed-in session acts for, after any merges.
const accountOf = (store, session, options) => canonicalAccount(store, accountKey(session.sub), options);

// Brings every device of one account under another, and aliases the first to the second. The caller is
// responsible for having proved control of both logins. Order matters: devices are re-pointed and the alias
// written before the old markers go, so a failure part-way never leaves a device without an owner.
// Beta access is a record keyed by the account that redeemed the code, and the code's claim names that account.
// A merge moves the grant to the surviving account. The survivor's own grant always wins (the other is dropped, and
// deleting it leaves its code claimed but granting nothing). Kept or dropped, the merged-away login's claim record and
// claimedBy are re-pointed to the survivor, so the code does not depend on the alias (which deleting the account
// removes) to stay used. The re-pointed claim is marked spent, so the survivor cannot redeem it either. A slow read of
// the old claim still resolves through the alias (beta-access.js). A revoked code's grant is never carried over. Each
// step is safe to repeat, so a retried merge finishes a move that stopped part-way.
async function moveBetaGrant(store, from, into) {
  if (!from || from === into) return;
  const read = (key) => (store.getStrict ? store.getStrict(key) : store.get(key));
  const old = await read(`beta-user/${from}`);
  if (!old) return;
  const { holderOf, revokedAtOf } = require("./beta-access");
  const record = await read(`beta-code/${old.code}`);
  const holder = record && (await holderOf(store, old.code, record));
  const live = (holder === from || holder === into) && !(await revokedAtOf(store, old.code, record));
  if (live) {
    if (!(await read(`beta-user/${into}`))) await store.put(`beta-user/${into}`, { code: old.code, at: old.at });
    // An older code has no claim record; writing one (a new key) is readable at once.
    const claim = await read(`beta-claim/${old.code}`);
    if ((claim ? claim.account : record.claimedBy) === from) {
      await store.put(`beta-claim/${old.code}`, { account: into, at: claim ? claim.at : record.claimedAt, spent: true });
    }
    if (record.claimedBy === from) await store.put(`beta-code/${old.code}`, { ...record, claimedBy: into });
  }
  await store.delete(`beta-user/${from}`);
}

// `accountmerged/<into>/<from>` records which logins were merged into an account, so a device that was linked
// through the old key while the merge ran (its marker lands under the old key) can still be found and repaired.
const MERGED_PREFIX = "accountmerged/";

// Every device with a marker under `fromKey` whose owner record resolves to `into` gets its owner record and its
// marker under `into` (re)written. Safe to repeat. Devices owned by anyone else are left alone.
async function adoptMarkers(store, fromKey, into) {
  const prefix = markerPrefix(fromKey);
  const adopted = [];
  for (const key of await store.list(prefix)) {
    const device = key.slice(prefix.length);
    const owner = await store.get(`devicelink/${device}`);
    const resolved = owner && (await canonicalAccount(store, owner.account));
    if (!owner || (resolved !== into && owner.account !== fromKey)) continue;
    if (owner.account !== into) await store.put(`devicelink/${device}`, { account: into });
    await store.put(`${markerPrefix(into)}${device}`, { at: Date.now() });
    adopted.push(device);
  }
  return adopted;
}

// `subs` are the logins' provider ids, the only lasting place they are kept: deleting the account needs them to remove
// the logins at Auth0, and removes this record with it. A repeat merge adds to what is there: made while signed in as
// the merged-away login it carries that login's id twice and not the survivor's, which must not be lost.
async function mergeAccounts(store, fromKey, intoKey, { subs } = {}) {
  const record = async (key) => {
    const known = [...new Set([...((await readStrict(store, key))?.subs || []), ...(subs || [])])];
    await store.put(key, { at: Date.now(), ...(known.length ? { subs: known } : {}) });
  };
  const from = await canonicalAccount(store, fromKey);
  const into = await canonicalAccount(store, intoKey);
  if (from === into) {
    // A retry after the alias was written: the login now resolves to the survivor, but its beta grant may not have
    // moved and a device may still be listed under the old key.
    await moveBetaGrant(store, fromKey, into);
    await require("./beta-access").moveTesterName(store, fromKey, into);
    if (fromKey !== into) {
      await record(`${MERGED_PREFIX}${into}/${fromKey}`);
      for (const device of await adoptMarkers(store, fromKey, into)) await store.delete(`${markerPrefix(fromKey)}${device}`);
    }
    return { ok: true, same: true, moved: 0 };
  }
  await record(`${MERGED_PREFIX}${into}/${from}`);
  // A device whose owner record already points at `into` (a merge that stopped between its two writes) is
  // completed too: its marker under `into` was never written.
  const devices = await adoptMarkers(store, from, into);
  await moveBetaGrant(store, from, into);
  await require("./beta-access").moveTesterName(store, from, into);
  await store.put(`${ALIAS_PREFIX}${from}`, { to: into, at: Date.now() });
  for (const device of devices) await store.delete(`${markerPrefix(from)}${device}`);
  return { ok: true, same: false, moved: devices.length };
}

// The devices that really belong to the signed-in account: each marker is checked against the authoritative
// owner record, so a stray or stale marker never counts.
async function devicesOfAccount(store, session) {
  if (!session || !session.sub) return [];
  const account = await accountOf(store, session);
  const owned = [];
  const seen = new Set();
  const sources = [account];
  for (let i = 0; i < sources.length && i < 20; i += 1) {
    const source = sources[i];
    const prefix = markerPrefix(source);
    for (const key of await store.list(prefix)) {
      const device = key.slice(prefix.length);
      if (seen.has(device)) continue;
      const owner = await store.get(`devicelink/${device}`);
      if (!owner || (await canonicalAccount(store, owner.account)) !== account) continue;
      seen.add(device);
      owned.push(device);
      // A marker found under a merged-away key is copied under the survivor, so the next read needs no repair.
      if (source !== account) {
        if (owner.account !== account) await store.put(`devicelink/${device}`, { account });
        await store.put(`${markerPrefix(account)}${device}`, { at: Date.now() });
        await store.delete(key);
      }
    }
    const merged = `${MERGED_PREFIX}${source}/`;
    for (const key of await store.list(merged)) {
      const from = key.slice(merged.length);
      if (!sources.includes(from)) sources.push(from);
    }
  }
  return owned;
}

// The device ids a request may read as one person.
//  - Anonymous (no session): the requested device alone, as before.
//  - Signed in, and the device is one of the account's: all of the account's devices that it still owns
//    (checked against each device's owner record).
//  - Signed in, and the device belongs to a different account: never that device. This account is shown
//    only its own devices, so a second person on someone else's browser sees none of their data.
//  - Signed in, and the device has no owner yet: the device alone (it is about to be linked).
async function devicesForRequest(store, deviceId, session) {
  if (!session || !session.sub) return [deviceId];
  const account = await accountOf(store, session);
  const owned = await devicesOfAccount(store, session);
  if (owned.includes(deviceId)) return owned;
  const owner = await store.get(`devicelink/${deviceId}`);
  if (owner && (await canonicalAccount(store, owner.account)) !== account) return owned;
  return [deviceId];
}

// Sums per-device scores. Each field is a count or points, so adding them is the account's total.
function mergeScores(scores) {
  const merged = { ...EMPTY_SCORE, generatedAt: 0 };
  for (const score of scores) {
    for (const key of Object.keys(EMPTY_SCORE)) merged[key] += Number(score[key]) || 0;
    merged.generatedAt = Math.max(merged.generatedAt, Number(score.generatedAt) || 0);
  }
  return merged;
}

module.exports = { accountKey, canonicalAccount, accountOf, mergeAccounts, linkDevice, devicesOfAccount, devicesForRequest, loadDeviceOwners, mergeScores };
