// Deleting reporters' raw positions after 90 days (spec-community.md, "Beta trust", "Positions").
//
// A report keeps the reporter's GPS fix (lat, lon) only for 90 days after the server received it (`ts`).
// Before the fix goes, the facts derived from it are stored with the report, so consensus and scores give the
// same result after the deletion as before it:
//  - `distance`: metres from the fix to the thing reported (community-report.js stores it on new reports);
//  - `adventureDistance`: for an adventure claim, metres from the fix to the tree in the register. If the
//    register cannot be read, the claim keeps its position this run (fail closed) and is tried again next run;
//  - `accuracy` (the GPS accuracy at report time) is already stored and is kept.
// What is not deleted: a MOVED report's newLat/newLon (where the tree was found, not where the reporter
// stood), and the fix of a NEW_TREE / NEW_PLACE report, which is the new thing's own location.
//
// Runs from community-rebuild-scheduled.js before the hourly rebuild, at most PURGE_MAX_PER_RUN reports a run
// (the rest go next hour). It is idempotent: a purged report has no position, so it is never picked again.
const { statusClass, storedDistance } = require("./community-consensus");
const { loadLedger, replaceCachedReports } = require("./community-ledger");
const { loadAdventureTargets } = require("./community-computed");

const DAY_MS = 24 * 60 * 60 * 1000;
const POSITION_RETENTION_MS = 90 * DAY_MS;
const PURGE_MAX_PER_RUN = 200;

const hasPosition = (r) => Number.isFinite(r.lat) || Number.isFinite(r.lon);

function isPurgeDue(r, now) {
  if (!r || typeof r !== "object" || !hasPosition(r)) return false;
  if (!Number.isFinite(r.ts) || r.ts > now - POSITION_RETENTION_MS) return false;
  return statusClass(r.kind, r.status) !== "new"; // a new tree or place: the fix is its location (kept)
}

// Only these reports can earn the adventure bonus, so only they need the register before their fix goes.
const needsRegister = (r) => r.adventure === true && r.kind === "tree" && r.status === "VERIFIED" && /^tree:\d+$/.test(String(r.target || ""));

// Pure: the report without its raw position, with the derived facts kept.
function withoutPosition(report, now, adventureTargets = null) {
  const copy = { ...report };
  if (!Number.isFinite(copy.distance)) {
    const distance = storedDistance(copy.lat, copy.lon, copy.targetLat, copy.targetLon);
    if (distance !== null) copy.distance = distance;
  }
  if (needsRegister(copy) && !Number.isFinite(copy.adventureDistance) && adventureTargets instanceof Map) {
    const registered = adventureTargets.get(copy.target);
    const distance = registered ? storedDistance(copy.lat, copy.lon, registered.lat, registered.lon) : null;
    if (distance !== null) copy.adventureDistance = distance;
  }
  delete copy.lat;
  delete copy.lon;
  copy.positionPurgedAt = now;
  return copy;
}

// The same deletion in a contributor's own log (`mine/<deviceId>`), keeping the distance so "My reports"
// still knows the report was made at the tree.
function stripMineEntry(entry, purged, now) {
  const copy = { ...entry };
  delete copy.lat;
  delete copy.lon;
  if (!Number.isFinite(copy.distance) && Number.isFinite(purged.distance)) copy.distance = purged.distance;
  copy.positionPurgedAt = purged.positionPurgedAt || now;
  return copy;
}

async function purgeOldPositions(store, { now = Date.now(), fetchJson = null, limit = PURGE_MAX_PER_RUN } = {}) {
  const get = store.getStrict ? (k) => store.getStrict(k) : (k) => store.get(k);
  const due = (await loadLedger(store))
    .filter((r) => isPurgeDue(r, now))
    .sort((a, b) => a.ts - b.ts || String(a.id).localeCompare(String(b.id)));
  const summary = { due: due.length, purged: 0, skipped: 0, remaining: 0 };
  if (!due.length) return summary;

  let adventureTargets = null;
  if (due.some(needsRegister)) {
    adventureTargets = await loadAdventureTargets(fetchJson);
    if (adventureTargets === null) console.warn("[community] tree register unavailable; adventure claims keep their position until a later run");
  }
  const ready = due.filter((r) => !needsRegister(r) || adventureTargets !== null);
  summary.skipped = due.length - ready.length;
  const batch = ready.slice(0, Math.max(0, limit));
  summary.remaining = ready.length - batch.length;

  const replacements = new Map();
  const byDevice = new Map();
  for (const cached of batch) {
    const key = `reports/${cached.id}`;
    const fresh = await get(key);
    if (!fresh) continue; // deleted since the cache was read
    let next = fresh;
    if (isPurgeDue(fresh, now)) {
      // Read again just before writing: a data deletion (community-delete.js) that landed since must not be
      // resurrected by this put.
      const latest = await get(key);
      if (!latest) continue;
      if (isPurgeDue(latest, now)) {
        next = withoutPosition(latest, now, adventureTargets);
        await store.put(key, next);
        summary.purged += 1;
      } else {
        next = latest;
      }
    }
    // Either way the cache and the contributor's log must stop holding the old position.
    replacements.set(key, next);
    if (typeof next.deviceId === "string") {
      if (!byDevice.has(next.deviceId)) byDevice.set(next.deviceId, new Map());
      byDevice.get(next.deviceId).set(next.id, next);
    }
  }

  for (const [deviceId, purged] of byDevice) {
    const mineKey = `mine/${deviceId}`;
    if (!Array.isArray(await get(mineKey))) continue;
    // Strip the fresh copy, read just before writing, so a deleted log stays deleted and an entry appended
    // meanwhile is not dropped.
    const mine = await get(mineKey);
    if (!Array.isArray(mine)) continue;
    let changed = false;
    const updated = mine.map((entry) => {
      if (!entry || !purged.has(entry.id) || !hasPosition(entry)) return entry;
      changed = true;
      return stripMineEntry(entry, purged.get(entry.id), now);
    });
    if (changed) await store.put(mineKey, updated);
  }

  if (replacements.size) await replaceCachedReports(store, replacements);
  return summary;
}

module.exports = { purgeOldPositions, withoutPosition, isPurgeDue, POSITION_RETENTION_MS, PURGE_MAX_PER_RUN };
