// Walk progress: which stops of which walk this device has reached, kept in localStorage (spec/spec-community.md "Walks").
// A classic script like the other js/ files, loaded before js/app.js and `require`d by the unit tests. Offline-first by
// construction: no network, no account, nothing leaves the device. The store never throws: an unreadable or hand-edited
// value reads as "nothing reached", and a write the browser refuses (private mode, quota) is dropped.
//
// Shape of the stored value ("ff-walk-progress-v1"):
//   { "<walk id>": { reached: [stop index, ...], startedAt: <ms>, completedAt: <ms> | null } }
// `startedAt` is when the first stop was reached. `completedAt` is set by markWalkComplete (the next stage calls it once
// every stop is reached), and cleared again by resetWalk. Stop indexes are zero-based positions in the walk's `stops`.

const WALK_PROGRESS_KEY = "ff-walk-progress-v1";

function walkProgressStorage(storage) {
  if (storage) return storage;
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

function sanitizeWalkProgressEntry(entry) {
  if (!entry || typeof entry !== "object") return null;
  const reached = Array.isArray(entry.reached)
    ? Array.from(new Set(entry.reached.filter((index) => Number.isInteger(index) && index >= 0))).sort((a, b) => a - b)
    : [];
  const time = (value) => (Number.isFinite(value) && value > 0 ? value : null);
  const startedAt = time(entry.startedAt);
  const completedAt = time(entry.completedAt);
  if (!reached.length && !completedAt) return null;
  return { reached, startedAt: startedAt || completedAt, completedAt };
}

/** Every walk's stored progress, sanitised: { [walkId]: { reached, startedAt, completedAt } }. */
function readWalkProgress(storage) {
  const store = walkProgressStorage(storage);
  if (!store) return {};
  let parsed = null;
  try {
    parsed = JSON.parse(store.getItem(WALK_PROGRESS_KEY) || "null");
  } catch {
    return {};
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
  const out = {};
  for (const [walkId, entry] of Object.entries(parsed)) {
    const clean = sanitizeWalkProgressEntry(entry);
    if (clean) out[walkId] = clean;
  }
  return out;
}

function writeWalkProgress(all, storage) {
  const store = walkProgressStorage(storage);
  if (!store) return false;
  try {
    store.setItem(WALK_PROGRESS_KEY, JSON.stringify(all));
    if (typeof widgetStateChanged === "function") widgetStateChanged();
    return true;
  } catch {
    return false;
  }
}

/**
 * Where a walk stands. `totalStops` is the walk's stop count; stops beyond it (a walk that has since lost stops) are not
 * counted. `status` is "not-started", "in-progress" or "complete" (complete once markWalkComplete has run, or when every
 * stop has been reached).
 */
function progressFor(walkId, totalStops, storage) {
  const entry = readWalkProgress(storage)[walkId];
  const total = Number.isInteger(totalStops) && totalStops > 0 ? totalStops : 0;
  const reached = entry ? entry.reached.filter((index) => !total || index < total) : [];
  const completedAt = entry ? entry.completedAt : null;
  const status = completedAt || (total && reached.length >= total) ? "complete" : reached.length ? "in-progress" : "not-started";
  return { walkId, reached, count: reached.length, total, startedAt: entry ? entry.startedAt : null, completedAt, status };
}

/**
 * Records that a stop (zero-based) was reached. Returns the walk's progress afterwards, plus `saved`: false when the browser
 * refused the write (blocked or full storage), so the stop is not remembered and the caller must not claim it. Reaching a
 * stop twice changes nothing.
 */
function markStopReached(walkId, stopIndex, totalStops, storage, now = Date.now()) {
  if (typeof walkId !== "string" || !walkId || !Number.isInteger(stopIndex) || stopIndex < 0) return { ...progressFor(walkId, totalStops, storage), saved: false };
  const all = readWalkProgress(storage);
  const entry = all[walkId] || { reached: [], startedAt: now, completedAt: null };
  if (!entry.reached.includes(stopIndex)) {
    entry.reached = entry.reached.concat(stopIndex).sort((a, b) => a - b);
    entry.startedAt = entry.startedAt || now;
  }
  all[walkId] = entry;
  const saved = writeWalkProgress(all, storage);
  return { ...progressFor(walkId, totalStops, storage), saved };
}

/** Stamps a walk complete (the next stage calls this when the last stop is reached). Returns its progress afterwards, plus `saved` (false when the browser refused the write). */
function markWalkComplete(walkId, totalStops, storage, now = Date.now()) {
  const all = readWalkProgress(storage);
  const entry = all[walkId] || { reached: [], startedAt: now, completedAt: null };
  entry.completedAt = entry.completedAt || now;
  all[walkId] = entry;
  const saved = writeWalkProgress(all, storage);
  return { ...progressFor(walkId, totalStops, storage), saved };
}

/** Forgets a walk's progress ("Start again"). Other walks are untouched. */
function resetWalk(walkId, storage) {
  const all = readWalkProgress(storage);
  if (!(walkId in all)) return false;
  delete all[walkId];
  return writeWalkProgress(all, storage);
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = { WALK_PROGRESS_KEY, readWalkProgress, progressFor, markStopReached, markWalkComplete, resetWalk };
}
