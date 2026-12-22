// The paid-coin ledger: every coin the server has ever paid, add-only (spec-community.md, "Scores").
//
// A score used to be recounted from the whole report history each hour, so a later event (another device
// verifying the same tree, the register dropping a tree, accounts merging) could make a coin earned earlier
// vanish. The rebuild now merges what it would pay today into this ledger and a device's points are the sum of
// its ledger entries. An entry is never removed by a rebuild, only by data deletion.
//
// An entry is { d: device credited, k: what it was paid for (e.g. "verify|tree:12"), p: points }. Two entries are
// the same coin when the same person holds them: a device counts as the account it is linked to, so linking
// devices later, or a person's second device earning the same thing, never pays one person twice.
const { readStrict } = require("./community-store");

const PAID_COINS_KEY = "paid-coins";

const wholePoints = (value) => (Number.isFinite(Number(value)) && Number(value) > 0 ? Math.floor(Number(value)) : 0);

// Strict: a failed read throws, so a rebuild stops rather than seed an empty ledger over the stored one.
async function loadPaidCoins(store) {
  const stored = await readStrict(store, PAID_COINS_KEY);
  const entries = stored && Array.isArray(stored.entries) ? stored.entries : [];
  return entries
    .filter((e) => e && typeof e.d === "string" && typeof e.k === "string")
    .map((e) => ({ d: e.d, k: e.k, p: wholePoints(e.p) }));
}

// Returns the next ledger: every stored entry, with points raised to the computed amount where this recount pays
// more, plus one entry for each coin not yet in it. Nothing is lowered or removed.
function mergePaidCoins(stored, paidItems, voterOf) {
  const next = stored.map((e) => ({ ...e }));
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
      const entry = { d: item.deviceId, k: item.key, p: points };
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

module.exports = { PAID_COINS_KEY, loadPaidCoins, mergePaidCoins, pointsByDevice };
