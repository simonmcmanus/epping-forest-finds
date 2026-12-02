// The community snapshot: consensus recomputed from the report ledger. Shared by the public overlay
// and the City of London report so both always describe the same state.
//
// Cost shape (see spec-community.md, "Scaling"): the rebuild needs every report, so it runs on a
// schedule (community-rebuild-scheduled.js, hourly) and requests just read the stored result. The
// ledger is read through a cache (community-ledger.js), so a rebuild fetches only new reports. Scores
// are written as small shards so "my score" reads one tiny blob, not the whole snapshot, and the
// admin dashboard's usage figures and leaderboard are stored alongside so an admin view never reads the ledger.
const { computeCommunityState, communityAdminStats } = require("./community-consensus");
const { loadDeviceOwners } = require("./community-links");
const { buildLeaderboard, LEADERBOARD_KEY } = require("./community-leaderboard");
const { loadLedger } = require("./community-ledger");
const { mapLimit } = require("./map-limit");

const DEFAULT_TTL_MINUTES = 60;
const SCORE_SHARDS = 256;
const ADMIN_STATS_KEY = "admin-stats";
const ADMIN_REPORTS_KEY = "admin-reports";
const ADMIN_PIN_CORRECTIONS_KEY = "admin-pin-corrections";
const ADMIN_REPORTS_MAX_PINS = 2000;

function ttlMs() {
  const minutes = Number(process.env.COMMUNITY_TTL_MINUTES);
  return (Number.isFinite(minutes) && minutes > 0 ? minutes : DEFAULT_TTL_MINUTES) * 60 * 1000;
}

// Deterministic two-hex-digit shard for a device id.
function scoreShard(deviceId) {
  let h = 0;
  for (const ch of String(deviceId)) h = (h * 31 + ch.charCodeAt(0)) % SCORE_SHARDS;
  return h.toString(16).padStart(2, "0");
}

// The admin map's Reports layer: one pin per place target, stored apart from the public overlay and built
// at rebuild time from the snapshot state. Every field is named here, so nothing about a reporter (device,
// account, note, photo, report id) can reach the stored blob or the response.
function adminReportsBlob(places, generatedAt) {
  const pins = [];
  let unplaced = 0;
  for (const place of places || []) {
    if (!Number.isFinite(place.lat) || !Number.isFinite(place.lon)) { unplaced += 1; continue; }
    pins.push({
      key: String(place.key), lat: place.lat, lon: place.lon, status: String(place.status), st: String(place.st),
      outcome: String(place.outcome), n: Number(place.n) || 0, t: Number(place.t) || 0,
    });
  }
  pins.sort((a, b) => b.t - a.t || a.key.localeCompare(b.key));
  // A bounded blob however many places are reported: the most recent pins, and how many were left off.
  const truncated = Math.max(0, pins.length - ADMIN_REPORTS_MAX_PINS);
  return { generatedAt, pins: pins.slice(0, ADMIN_REPORTS_MAX_PINS), unplaced, truncated };
}

// The admin Pin corrections view: trees walkers say are a little off. Fields are named here (see
// computeCommunityState), most reporters first, then the biggest offset; bounded like the pins.
function adminPinCorrectionsBlob(rows, generatedAt) {
  const num = (v) => Number(v) || 0;
  const clean = (rows || []).map((r) => ({
    key: String(r.key), listedLat: num(r.listedLat), listedLon: num(r.listedLon), reportedLat: num(r.reportedLat), reportedLon: num(r.reportedLon),
    offsetMetres: num(r.offsetMetres), n: num(r.n), verifiers: num(r.verifiers), accuracyMetres: num(r.accuracyMetres), t: num(r.t),
  }));
  clean.sort((a, b) => b.n - a.n || b.offsetMetres - a.offsetMetres || a.key.localeCompare(b.key));
  return { generatedAt, rows: clean.slice(0, ADMIN_REPORTS_MAX_PINS), truncated: Math.max(0, clean.length - ADMIN_REPORTS_MAX_PINS) };
}

const EMPTY_SCORE = { points: 0, reports: 0, verified: 0, confirmed: 0, validated: 0, fixed: 0 };

// The adventure reward is the one client-visible bonus that needs a server-side identity check.
// Keep the register lookup out of the request path: rebuilds already run on a schedule and can
// validate every claimed record against the same public tree chunks the app uses.
async function loadAdventureTargets(fetchJson) {
  if (typeof fetchJson !== "function") return null;
  try {
    const index = await fetchJson("data/trees/index.json");
    const targets = new Map();
    await mapLimit(index.chunks || [], 25, async (chunk) => {
      const data = await fetchJson(chunk.url);
      for (const tree of data.trees || []) {
        const record = tree.recordNumber;
        const location = tree.location && tree.location.wgs84 ? tree.location.wgs84 : tree;
        const lat = Number(location.latitude);
        const lon = Number(location.longitude);
        if (record != null && Number.isFinite(lat) && Number.isFinite(lon)) {
          targets.set(`tree:${record}`, { lat, lon });
        }
      }
    });
    return targets;
  } catch {
    // A failed register fetch must not grant a register-backed adventure reward, and callers must
    // not publish a replacement snapshot that silently strips rewards already earned.
    return null;
  }
}

// `strict` (used when rebuilding after a data deletion) makes a failed read abort the rebuild, so a snapshot is
// never published from a partial ledger. The routine hourly rebuild keeps skipping records it cannot read.
// The register is fetched only when the ledger holds adventure claims. If it is missing or unavailable, the rebuild
// does not fail: adventure report ids already awarded in the stored snapshot are kept, new claims earn only the
// normal point until a rebuild can reach the register, and the rest of the snapshot is still published.
async function rebuildComputed(store, { strict = false, fetchJson = null } = {}) {
  const get = strict && store.getStrict ? (k) => store.getStrict(k) : (k) => store.get(k);
  const previous = await get("computed");
  const reports = await loadLedger(store, { strict });
  const validations = ((await get("validations")) || {}).items || [];
  const owners = await loadDeviceOwners(store);
  const adventureClaims = reports.some((report) => report && report.adventure === true);
  const movedClaims = reports.some((report) => report && report.kind === "tree" && report.status === "MOVED");
  let adventureTargets = null;
  let adventureReportIds = null;
  let registerTargets = null; // the register's own tree positions, for the MOVED reach check
  if (adventureClaims || movedClaims) {
    adventureTargets = await loadAdventureTargets(fetchJson);
    registerTargets = adventureTargets;
    if (adventureClaims && adventureTargets === null) {
      console.warn("[community] veteran tree register unavailable; keeping previously awarded adventure rewards only");
      adventureReportIds = new Set(Array.isArray(previous?.adventureReports) ? previous.adventureReports : []);
    }
  }
  // With the register unavailable, MOVED reports the previous snapshot agreed on keep counting.
  const carriedMovedAgreed = movedClaims && registerTargets === null ? new Set(Array.isArray(previous?.movedAgreed) ? previous.movedAgreed : []) : null;
  const state = computeCommunityState(reports, validations, owners, { adventureTargets, adventureReportIds, registerTargets, carriedMovedAgreed });
  const { overlay, conflicts, conflictDetails, scores, rewards, adventureReports, movedUncounted, movedAgreed, adminPlaces, adminPinCorrections } = state;
  const generatedAt = Date.now();
  const shards = {};
  for (const [id, score] of Object.entries(scores)) (shards[scoreShard(id)] ||= Object.create(null))[id] = score;
  await mapLimit(Object.entries(shards), 25, ([shard, map]) => store.put(`scores/${shard}`, { generatedAt, scores: map }));
  await store.put(ADMIN_STATS_KEY, { generatedAt, ...communityAdminStats(reports, state, generatedAt) });
  await store.put(ADMIN_REPORTS_KEY, adminReportsBlob(adminPlaces, generatedAt));
  await store.put(ADMIN_PIN_CORRECTIONS_KEY, adminPinCorrectionsBlob(adminPinCorrections, generatedAt));
  await store.put(LEADERBOARD_KEY, await buildLeaderboard(store, scores, owners, { generatedAt }));
  const computed = { generatedAt, overlay, conflicts, conflictDetails, rewards, adventureReports, movedUncounted, movedAgreed, reportCount: reports.length };
  await store.put("computed", computed);
  return computed;
}

async function loadComputed(store, { forceRebuild = false, fetchJson = null } = {}) {
  const cached = await store.get("computed");
  if (!forceRebuild && cached) {
    const age = Date.now() - cached.generatedAt;
    if (age < ttlMs()) return cached;
    // The scheduled job keeps this fresh in production, and a request never rebuilds it there: if the
    // job is failing because the ledger outgrew it, every visitor's request would fail the same way,
    // so an old snapshot is served (and logged) rather than none.
    if (process.env.CONTEXT === "production") {
      console.warn(`[community] serving a snapshot ${Math.round(age / 60000)} minutes old; check community-rebuild-scheduled`);
      return cached;
    }
  }
  return rebuildComputed(store, { fetchJson });
}

// The admin dashboard's community figures, as of the last rebuild (normally under an hour old).
async function loadAdminStats(store, { fetchJson = null } = {}) {
  const stored = await store.get(ADMIN_STATS_KEY);
  if (stored) return stored;
  await rebuildComputed(store, { fetchJson });
  return store.get(ADMIN_STATS_KEY);
}

// The admin map's pins, as of the last rebuild. Like loadAdminStats, a missing blob (a store that has not
// rebuilt since this layer shipped) is rebuilt once rather than answered empty.
async function loadAdminReports(store, { fetchJson = null } = {}) {
  const stored = await store.get(ADMIN_REPORTS_KEY);
  if (stored) return stored;
  await rebuildComputed(store, { fetchJson });
  return store.get(ADMIN_REPORTS_KEY);
}

// The admin Pin corrections rows, as of the last rebuild; a missing blob is rebuilt once.
async function loadAdminPinCorrections(store, { fetchJson = null } = {}) {
  const stored = await store.get(ADMIN_PIN_CORRECTIONS_KEY);
  if (stored) return stored;
  await rebuildComputed(store, { fetchJson });
  return store.get(ADMIN_PIN_CORRECTIONS_KEY);
}

// The admin leaderboard, as of the last rebuild. Names are personal data: only the admin path may serve it.
async function loadAdminLeaderboard(store, { fetchJson = null } = {}) {
  const stored = await store.get(LEADERBOARD_KEY);
  if (stored) return stored;
  await rebuildComputed(store, { fetchJson });
  return store.get(LEADERBOARD_KEY);
}

async function loadScore(store, deviceId) {
  const shard = await store.get(`scores/${scoreShard(deviceId)}`);
  return { ...EMPTY_SCORE, ...((shard && shard.scores && shard.scores[deviceId]) || {}), generatedAt: shard ? shard.generatedAt : 0 };
}

module.exports = { ADMIN_REPORTS_MAX_PINS, loadComputed, rebuildComputed, loadAdminStats, loadAdminReports, adminReportsBlob, adminPinCorrectionsBlob, loadAdminPinCorrections, loadAdminLeaderboard, loadScore, scoreShard, EMPTY_SCORE, loadAdventureTargets };
