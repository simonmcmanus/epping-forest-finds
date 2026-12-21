// Walk checkpoints: points along a trail walk's route line that tick off by themselves when the walker comes within
// tickRadiusM of them. No check-in button, no extra stops, no coins. Reached checkpoints are kept on the device under
// ff-walk-checkpoints-v1, the same way as js/walk-progress.js. A classic script, `require`d by the unit tests.
// Data: data/walk-checkpoints.json (see that file's note).

const WALK_CHECKPOINTS_KEY = "ff-walk-checkpoints-v1";
const CHECKPOINT_TICK_METRES = 10;
// Checkpoints reached under the old rule (1 coin per register tree), kept so those reaches keep their old value. See legacyCheckpointIds.
const LEGACY_CHECKPOINTS_KEY = "ff-walk-checkpoints-legacy-v1";

/** Great-circle distance in metres between two { lat, lon } points. */
function checkpointDistanceMetres(a, b) {
  const R = 6371000;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** The checkpoints of one walk, in walking order. `all` is the parsed data file. */
function checkpointsFor(walkId, all) {
  const list = all && Array.isArray(all.checkpoints) ? all.checkpoints : [];
  return list.filter((cp) => cp.walk === walkId).sort((a, b) => a.order - b.order);
}

function checkpointId(cp) {
  return `${cp.walk}#${cp.order}`;
}

/**
 * Given the walker's position, returns the checkpoints not yet reached that are within the tick radius now.
 * Pure: it changes nothing. `reached` is a list of checkpoint ids already ticked.
 */
function checkpointsToTick(position, checkpoints, reached = [], radius = CHECKPOINT_TICK_METRES) {
  if (!position || !Number.isFinite(position.lat) || !Number.isFinite(position.lon)) return [];
  return checkpoints.filter((cp) => !reached.includes(checkpointId(cp)) && checkpointDistanceMetres(position, cp) <= radius);
}

function sanitizeReached(value) {
  return Array.isArray(value) ? Array.from(new Set(value.filter((id) => typeof id === "string" && id))) : [];
}

// Blocked storage can throw on the very access of `localStorage` (a SecurityError), so the lookup is guarded too.
function walkCheckpointsStorage(storage) {
  if (storage) return storage;
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

function readWalkCheckpoints(storage) {
  const store = walkCheckpointsStorage(storage);
  if (!store) return {};
  let parsed = null;
  try {
    parsed = JSON.parse(store.getItem(WALK_CHECKPOINTS_KEY) || "null");
  } catch {
    return {};
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
  const out = {};
  for (const [walkId, ids] of Object.entries(parsed)) {
    const clean = sanitizeReached(ids);
    if (clean.length) out[walkId] = clean;
  }
  return out;
}

function writeWalkCheckpoints(all, storage) {
  const store = walkCheckpointsStorage(storage);
  if (!store) return false;
  try {
    store.setItem(WALK_CHECKPOINTS_KEY, JSON.stringify(all));
    return true;
  } catch {
    return false;
  }
}

/**
 * The checkpoint ids reached before tree checkpoints paid feature.points, per walk, for the coin total to count at the old value.
 * The first call on a device freezes whatever is reached by then; reaches after that are never legacy. Returns { walkId: [ids] }.
 */
function readLegacyCheckpoints(storage) {
  const store = walkCheckpointsStorage(storage);
  if (!store) return {};
  try {
    const saved = store.getItem(LEGACY_CHECKPOINTS_KEY);
    if (saved) {
      const parsed = JSON.parse(saved);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
    }
    const frozen = readWalkCheckpoints(storage);
    store.setItem(LEGACY_CHECKPOINTS_KEY, JSON.stringify(frozen));
    return frozen;
  } catch {
    return {};
  }
}

/** Forgets one walk's reached checkpoints ("Start again"). Other walks are untouched. */
function resetWalkCheckpoints(walkId, storage) {
  const legacy = readLegacyCheckpoints(storage);
  if (walkId in legacy) {
    delete legacy[walkId];
    try {
      walkCheckpointsStorage(storage).setItem(LEGACY_CHECKPOINTS_KEY, JSON.stringify(legacy));
    } catch {}
  }
  const all = readWalkCheckpoints(storage);
  if (!(walkId in all)) return false;
  delete all[walkId];
  return writeWalkCheckpoints(all, storage);
}

/** Ticks every checkpoint within reach of the position, stores them, and returns the ids newly ticked. */
function tickWalkCheckpoints(walkId, position, all, storage) {
  const checkpoints = checkpointsFor(walkId, all);
  readLegacyCheckpoints(storage); // freeze what was reached under the old rule before anything new is ticked
  const store = readWalkCheckpoints(storage);
  const reached = store[walkId] || [];
  const fresh = checkpointsToTick(position, checkpoints, reached).map(checkpointId);
  if (fresh.length) {
    store[walkId] = reached.concat(fresh);
    writeWalkCheckpoints(store, storage);
  }
  return fresh;
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    WALK_CHECKPOINTS_KEY,
    CHECKPOINT_TICK_METRES,
    checkpointDistanceMetres,
    checkpointsFor,
    checkpointId,
    checkpointsToTick,
    readWalkCheckpoints,
    readLegacyCheckpoints,
    LEGACY_CHECKPOINTS_KEY,
    writeWalkCheckpoints,
    tickWalkCheckpoints,
    resetWalkCheckpoints,
  };
}
