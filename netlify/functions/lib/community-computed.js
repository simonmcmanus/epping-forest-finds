// The community snapshot: consensus recomputed from the report ledger. Shared by the public overlay
// and the City of London report so both always describe the same state.
//
// Cost shape (see spec-community.md, "Scaling"): the rebuild needs every report, so it runs on a
// schedule (community-rebuild-scheduled.js, hourly) and requests just read the stored result. The
// ledger is read through a cache (community-ledger.js), so a rebuild fetches only new reports. Scores
// are written as small shards so "my score" reads one tiny blob, not the whole snapshot, and the
// admin dashboard's usage figures are stored alongside so an admin view never reads the ledger.
const { computeCommunityState, communityAdminStats, canonicalTarget } = require("./community-consensus");
const { loadDeviceOwners } = require("./community-links");
const { loadLedger } = require("./community-ledger");
const { loadVoidedIds } = require("./community-moderation");
const { mapLimit } = require("./map-limit");

const DEFAULT_TTL_MINUTES = 60;
const SCORE_SHARDS = 256;
const ADMIN_STATS_KEY = "admin-stats";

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

// Register rewards follow voids (spec-community.md, "Beta trust"). A reward is keyed per device, target and status, so
// one item can stand for several reports; `reportId` names only the first. The reward is dropped only when every
// report with that device, canonical target and status (the `reportId` one included) is voided, so a second
// qualifying report keeps it. If the named report is no longer in the ledger the matching reports still decide.
// Unvoiding brings the reward back at the next rebuild. A legacy item without `reportId` follows the same rule.
// Issue rewards (fix, placeConfirmed) are unaffected.
function activeValidations(items, ledger, voidedIds) {
  if (!voidedIds || !voidedIds.size) return items;
  return items.filter((item) => {
    if (!item || item.kind !== "register") return true;
    const matching = ledger.filter((r) => r && (r.id === item.reportId || (r.deviceId === item.deviceId && r.status === item.status
      && (canonicalTarget(r) === item.target || r.target === item.target))));
    return !(matching.length && matching.every((r) => voidedIds.has(r.id)));
  });
}

// `strict` (used when rebuilding after a data deletion) makes a failed read abort the rebuild, so a snapshot is
// never published from a partial ledger. The routine hourly rebuild keeps skipping records it cannot read.
// The register is fetched only when the ledger holds adventure claims. If it is missing or unavailable, the rebuild
// does not fail: adventure report ids already awarded in the stored snapshot are kept, new claims earn only the
// normal point until a rebuild can reach the register, and the rest of the snapshot is still published.
async function rebuildComputed(store, { strict = false, fetchJson = null } = {}) {
  const get = strict && store.getStrict ? (k) => store.getStrict(k) : (k) => store.get(k);
  const previous = await get("computed");
  const ledger = await loadLedger(store, { strict });
  // Voided reports (community-moderation.js) stay in the ledger but take no part in consensus or scores.
  const voidedIds = await loadVoidedIds(store);
  const reports = voidedIds.size ? ledger.filter((report) => !(report && voidedIds.has(report.id))) : ledger;
  const validations = activeValidations(((await get("validations")) || {}).items || [], ledger, voidedIds);
  const owners = await loadDeviceOwners(store);
  const adventureClaims = reports.some((report) => report && report.adventure === true);
  let adventureTargets = null;
  let adventureReportIds = null;
  if (adventureClaims) {
    adventureTargets = await loadAdventureTargets(fetchJson);
    if (adventureTargets === null) {
      console.warn("[community] veteran tree register unavailable; keeping previously awarded adventure rewards only");
      adventureReportIds = new Set(Array.isArray(previous?.adventureReports) ? previous.adventureReports : []);
    }
  }
  const state = computeCommunityState(reports, validations, owners, { adventureTargets, adventureReportIds });
  const { overlay, conflicts, conflictDetails, scores, rewards, adventureReports } = state;
  const generatedAt = Date.now();
  const shards = {};
  for (const [id, score] of Object.entries(scores)) (shards[scoreShard(id)] ||= Object.create(null))[id] = score;
  await mapLimit(Object.entries(shards), 25, ([shard, map]) => store.put(`scores/${shard}`, { generatedAt, scores: map }));
  // A shard whose every device no longer scores (all their reports voided, say) is emptied, not left stale.
  // The local file store lists sanitised names (scores_ab), Netlify Blobs lists keys (scores/ab): read the shard id from either.
  const stale = (await store.list("scores/")).filter((key) => !Object.prototype.hasOwnProperty.call(shards, String(key).replace(/^scores[/_]/, "")));
  await mapLimit(stale, 25, (key) => store.put(key, { generatedAt, scores: {} }));
  await store.put(ADMIN_STATS_KEY, { generatedAt, ...communityAdminStats(ledger, state, generatedAt, { voidedIds }) });
  // The contributor's own list marks a report "validated" from these keys, so it needs the void-filtered register
  // rewards but must not read the ledger or moderation records per request.
  const registerRewardKeys = validations.filter((i) => i && i.kind === "register").map((i) => `${i.deviceId}|${i.target}|${i.status}`);
  const computed = { generatedAt, overlay, conflicts, conflictDetails, rewards, adventureReports, reportCount: reports.length, registerRewardKeys };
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

async function loadScore(store, deviceId) {
  const shard = await store.get(`scores/${scoreShard(deviceId)}`);
  return { ...EMPTY_SCORE, ...((shard && shard.scores && shard.scores[deviceId]) || {}), generatedAt: shard ? shard.generatedAt : 0 };
}

module.exports = { activeValidations, loadComputed, rebuildComputed, loadAdminStats, loadScore, scoreShard, EMPTY_SCORE, loadAdventureTargets };
