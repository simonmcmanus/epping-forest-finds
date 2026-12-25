// The paid-coin ledger: every coin the server has ever paid, add-only (spec-community.md, "Scores").
//
// A score used to be recounted from the whole report history each hour, so a later event (another device
// verifying the same tree, the register dropping a tree, accounts merging) could make a coin earned earlier
// vanish. The rebuild now merges what it would pay today into this ledger and a device's points are the sum of
// its ledger entries. An entry is never removed by a rebuild, only by data deletion.
//
// An entry is { d: device credited, k: what it was paid for (e.g. "verify|tree:12"), p: points, n: 1 }. `n` marks an
// entry paid since the rank targets were raised; entries without it are the earlier coins that keep their rank
// (community-points.js, keptRankOf). Two entries are
// the same coin when the same person holds them: a device counts as the account it is linked to, so linking
// devices later, or a person's second device earning the same thing, never pays one person twice.
const { readStrict, updateKey, readLatest } = require("./community-store");
const { canonicalTreeKey } = require("./community-consensus");

const PAID_COINS_KEY = "paid-coins";
// Data deletion leaves `deleted-coins/<deviceId>` = { at } behind. A rebuild that began before `at`, or within
// STALE_READ_WINDOW_MS after it (report reads can lag a deletion by up to a minute), may still see the deleted reports
// and must not pay that device again; a later rebuild (new reports from a reused id) is unaffected. A tombstone older
// than a day can no longer matter to any rebuild and is removed.
const TOMBSTONE_PREFIX = "deleted-coins/";
const TOMBSTONE_TTL_MS = 24 * 60 * 60 * 1000;
const STALE_READ_WINDOW_MS = 2 * 60 * 1000;

const wholePoints = (value) => (Number.isFinite(Number(value)) && Number(value) > 0 ? Math.floor(Number(value)) : 0);

// Strict: a failed read throws, so a rebuild stops rather than seed an empty ledger over the stored one.
// The ledger as the entries stored now, each in { d, k, p } form, keeping the `n` marker.
const entriesOf = (stored) => (stored && Array.isArray(stored.entries) ? stored.entries : [])
  .filter((e) => e && typeof e.d === "string" && typeof e.k === "string")
  .map((e) => ({ d: e.d, k: e.k, p: wholePoints(e.p), ...(e.n ? { n: 1 } : {}) }));

async function loadPaidCoins(store) {
  return entriesOf(await readStrict(store, PAID_COINS_KEY));
}

async function writeTombstones(store, deviceIds, at = Date.now()) {
  for (const id of deviceIds) await store.put(`${TOMBSTONE_PREFIX}${id}`, { at });
}

// Devices deleted after `since` (a rebuild's start) or shortly before it: anything the rebuild computed for them is ignored. Strict,
// and from the latest tombstones where the store offers that (`listLatest`, `getLatest`).
async function loadIgnoredDevices(store, since) {
  const ignored = new Set();
  for (const key of await (store.listLatest ? store.listLatest(TOMBSTONE_PREFIX) : store.list(TOMBSTONE_PREFIX))) {
    const tomb = await readLatest(store, key);
    if (!tomb) continue;
    const at = Number(tomb.at);
    if (Number.isFinite(at) && at > since - STALE_READ_WINDOW_MS) ignored.add(key.slice(TOMBSTONE_PREFIX.length));
    else if (!Number.isFinite(at) || at < since - TOMBSTONE_TTL_MS) await store.delete(key); // no usable time counts as expired
  }
  return ignored;
}

// Merges into the stored ledger with the store's compare-and-set, re-running on the fresh value, so a concurrent
// rebuild or a data deletion between this rebuild's read and its write is never undone. `compute(ignored)` is given the devices
// loadIgnoredDevices names for `since`. Returns { ledger, ignored }.
async function updateLedger(store, since, build) {
  let ignored = new Set();
  const next = await updateKey(store, PAID_COINS_KEY, async (stored) => {
    ignored = await loadIgnoredDevices(store, since);
    return { generatedAt: since, entries: build(entriesOf(stored), ignored) };
  });
  return { ledger: entriesOf(next), ignored };
}

// Returns the next ledger: every stored entry, with points raised to the computed amount where this recount pays
// more, plus one entry for each coin not yet in it. Nothing is lowered or removed.
function mergePaidCoins(stored, paidItems, voterOf) {
  // A new tree paid under a zero-padded tag is held under the key it is computed by now, so it is not paid again.
  const next = stored.map((e) => ({ ...e, k: canonicalTreeKey(e.k) }));
  const byPerson = new Map();
  for (const entry of next) {
    const id = `${voterOf(entry.d)}|${entry.k}`;
    if (!byPerson.has(id)) byPerson.set(id, entry);
  }
  for (const item of paidItems || []) {
    const points = wholePoints(item.points);
    if (!points) continue;
    const id = `${voterOf(item.deviceId)}|${item.key}`;
    const held = byPerson.get(id);
    if (held) {
      held.p = Math.max(held.p, points);
    } else {
      const entry = { d: item.deviceId, k: item.key, p: points, n: 1 };
      next.push(entry);
      byPerson.set(id, entry);
    }
  }
  return next;
}

// device id -> points credited to it.
function pointsByDevice(entries) {
  const totals = Object.create(null);
  for (const entry of entries) totals[entry.d] = (totals[entry.d] || 0) + entry.p;
  return totals;
}

// device id -> coins credited to it before the rank targets were raised.
const legacyByDevice = (entries) => pointsByDevice(entries.filter((entry) => !entry.n));

module.exports = { TOMBSTONE_PREFIX, writeTombstones, loadIgnoredDevices, updateLedger, PAID_COINS_KEY, loadPaidCoins, mergePaidCoins, pointsByDevice, legacyByDevice };
