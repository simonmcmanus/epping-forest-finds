// The community snapshot: consensus recomputed from the report ledger. Shared by the public overlay
// and the City of London report so both always describe the same state.
//
// Cost shape (see spec-community.md, "Scaling"): the rebuild needs every report, so it runs on a
// schedule (community-rebuild-scheduled.js, hourly) and requests just read the stored result. The
// ledger is read through a cache (community-ledger.js), so a rebuild fetches only new reports. Scores
// are written as small shards so "my score" reads one tiny blob, not the whole snapshot, and the
// admin dashboard's usage figures and leaderboard are stored alongside so an admin view never reads the ledger.
const { computeCommunityState, communityAdminStats, distanceMetres, statusClass } = require("./community-consensus");
const { loadDeviceOwners } = require("./community-links");
const { buildLeaderboard, buildMemberTotals, LEADERBOARD_KEY, MEMBER_KEY } = require("./community-leaderboard");
const { loadLedger } = require("./community-ledger");
const { readStrict, readLatest } = require("./community-store");
const { loadPaidCoins, mergePaidCoins, pointsByDevice, legacyByDevice, updateLedger, loadIgnoredDevices } = require("./community-coins");
const { mapLimit } = require("./map-limit");
const { MOVED_TO_REPORTED_METRES } = require("./community-points");
const { isProductionDeploy } = require("./deploy-context");

const DEFAULT_TTL_MINUTES = 60;
const SCORE_SHARDS = 256;
const ADMIN_STATS_KEY = "admin-stats";
const ADMIN_REPORTS_KEY = "admin-reports";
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

// Moved trees for the admin list, copied by name (the same shape is used when the blob is read back).
function movedRowOf(row) {
  const num = (v) => (v == null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
  return {
    target: String(row.target), ...(row.tag ? { tag: String(row.tag).slice(0, 20) } : {}),
    tlat: num(row.tlat), tlon: num(row.tlon), lat: num(row.lat), lon: num(row.lon),
    n: Number(row.n) || 0, mv: Number(row.mv) || 0, t: Number(row.t) || 0, d: num(row.d),
  };
}
const movedRowsOf = (rows) => (Array.isArray(rows) ? rows : []).map(movedRowOf).filter((row) => row.lat !== null && row.lon !== null);

// The admin map's Reports layer: one pin per place target, stored apart from the public overlay and built
// at rebuild time from the snapshot state. Every field is named here, so nothing about a reporter (device,
// account, note, photo, report id) can reach the stored blob or the response.
function adminReportsBlob(places, generatedAt, moved = []) {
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
  return { generatedAt, pins: pins.slice(0, ADMIN_REPORTS_MAX_PINS), unplaced, truncated, moved: movedRowsOf(moved).slice(0, ADMIN_REPORTS_MAX_PINS) };
}

// `legacy` (coins paid before the rank targets were raised) is for working out the kept rank; it is never published.
const EMPTY_SCORE = { points: 0, reports: 0, verified: 0, confirmed: 0, validated: 0, fixed: 0, legacy: 0 };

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

// Ids of MOVED reports a previous snapshot had already agreed on. `movedAgreed` is authoritative; a snapshot
// that lacks it falls back to its overlay: a MOVED report made before it was published, aimed at a tree whose
// entry was a MOVED question and within the reporting radius of the entry's position, was part of that entry.
function carriedMovedReports(previous, reports) {
  const carried = new Set(Array.isArray(previous?.movedAgreed) ? previous.movedAgreed : []);
  const overlay = previous && previous.overlay;
  if (!overlay) return carried;
  for (const r of reports) {
    if (!r || r.kind !== "tree" || r.status !== "MOVED") continue;
    const entry = overlay[r.target];
    if (!entry || entry.s !== "questioned" || entry.st !== "MOVED" || !Number.isFinite(entry.lat) || !Number.isFinite(entry.lon)) continue;
    if (Number.isFinite(previous.generatedAt) && Number.isFinite(r.ts) && r.ts > previous.generatedAt) continue;
    if (distanceMetres(entry.lat, entry.lon, r.newLat, r.newLon) <= MOVED_TO_REPORTED_METRES) carried.add(r.id);
  }
  return carried;
}

// The overlay without the positions worked out from people's own fixes. After a data deletion they must not be carried
// over from the last snapshot (the register may be unreadable): they can still hold the deleted person's position.
function withoutReportedPositions(overlay) {
  return Object.fromEntries(Object.entries(overlay || {}).map(([target, { off, moved, lat, lon, ...entry }]) =>
    [target, target.startsWith("tree:") ? entry : { off, moved, lat, lon, ...entry }]));
}

// `strict` (used when rebuilding after a data deletion) makes a failed read abort the rebuild, so a snapshot is
// never published from a partial ledger. The routine hourly rebuild keeps skipping records it cannot read.
// The register is fetched only when the ledger holds adventure claims or a tree position is to be published. If it is missing or unavailable, the rebuild
// does not fail: adventure report ids already awarded in the stored snapshot are kept, new claims earn only the
// normal point until a rebuild can reach the register, and the rest of the snapshot is still published.
async function rebuildComputed(store, { strict = false, fetchJson = null } = {}) {
  // Taken before anything is read, so a report that lands while this runs is never stamped as included.
  const generatedAt = Date.now();
  const get = strict && store.getStrict ? (k) => store.getStrict(k) : (k) => store.get(k);
  const previous = await get("computed");
  const ledgerStats = {};
  const loaded = await loadLedger(store, { strict, stats: ledgerStats });
  // What decides a person's rewards is always read strictly: a failed read ends the rebuild, leaving the last
  // snapshot and the stored rewards as they were, instead of reading as "no rewards yet".
  const rewardRecords = ((await readStrict(store, "validations")) || {}).items || [];
  // A read can lag a data deletion, so nothing of a device just deleted goes into the outputs.
  const deleted = await loadIgnoredDevices(store, generatedAt);
  const reports = loaded.filter((report) => !deleted.has(report?.deviceId));
  const validations = rewardRecords.filter((item) => !deleted.has(item.deviceId));
  const owners = await loadDeviceOwners(store, { strict: true });
  const adventureClaims = reports.some((report) => report && report.adventure === true);
  const movedClaims = reports.some((report) => report && report.kind === "tree" && report.status === "MOVED");
  // Every questioned or conflicting tree is published at the register's position, and a pin-off is measured from it.
  const positionClaims = reports.some((report) => report && report.kind === "tree"
    && (report.status === "VERIFIED_OFFSET" || statusClass(report.kind, report.status) === "question"));
  let adventureTargets = null;
  let adventureReportIds = null;
  let registerTargets = null; // the register's own tree positions, for the MOVED reach check
  if (adventureClaims || positionClaims) {
    adventureTargets = await loadAdventureTargets(fetchJson);
    registerTargets = adventureTargets;
    if (adventureClaims && adventureTargets === null) {
      console.warn("[community] veteran tree register unavailable; keeping previously awarded adventure rewards only");
      adventureReportIds = new Set(Array.isArray(previous?.adventureReports) ? previous.adventureReports : []);
    }
  }
  // With the register unavailable, MOVED reports the previous snapshot agreed on keep counting: its recorded ids,
  // plus (for a snapshot without them) the reports that sit in a MOVED overlay entry it published.
  const carriedMovedAgreed = movedClaims && registerTargets === null ? carriedMovedReports(previous, reports) : null;
  const state = computeCommunityState(reports, validations, owners, { adventureTargets, adventureReportIds, registerTargets, carriedMovedAgreed, previousOverlay: strict ? withoutReportedPositions(previous?.overlay) : previous?.overlay });
  const { payouts, overlay, conflicts, conflictDetails, scores, rewards, adventureReports, movedUncounted, movedAgreed, movedConfirmed, movedConfirmPaid, firstCheckPaid, confirmationPaid, supersededReports, adminPlaces, adminMoved } = state;
  // Coins already paid stay paid: a device's points are what the ledger credits to it, and the ledger is written
  // before the scores so a failed write leaves the old scores in place.
  const voterOf = (deviceId) => owners[deviceId] || deviceId;
  // The ledger is merged with compare-and-set (a concurrent rebuild or a data deletion is never undone), and anything
  // computed for a device deleted since this rebuild began is ignored. When the report read skipped a report, the
  // recount may be missing the true first verifier of a tree and would pay (and keep) a wrong first-check coin, so
  // nothing is added: the stored ledger stands until a rebuild reads every report.
  let ledger;
  let ignored;
  if (ledgerStats.skipped && ledgerStats.skipped.length) {
    console.warn(`[community] ${ledgerStats.skipped.length} report(s) could not be read; paid-coins left as stored this rebuild`);
    ledger = await loadPaidCoins(store);
    ignored = await loadIgnoredDevices(store, generatedAt);
  } else {
    ({ ledger, ignored } = await updateLedger(store, generatedAt, (stored, gone) => mergePaidCoins(stored, (state.paidItems || []).filter((item) => !gone.has(item.deviceId)), voterOf)));
  }
  for (const id of ignored) delete scores[id];
  const earned = pointsByDevice(ledger);
  for (const [id, score] of Object.entries(scores)) score.points = earned[id] || 0;
  for (const id of Object.keys(earned)) if (!scores[id] && !ignored.has(id)) scores[id] = { ...EMPTY_SCORE, points: earned[id] };
  const legacy = legacyByDevice(ledger);
  for (const [id, score] of Object.entries(scores)) score.legacy = legacy[id] || 0;
  const shards = {};
  for (const [id, score] of Object.entries(scores)) (shards[scoreShard(id)] ||= Object.create(null))[id] = score;
  await mapLimit(Object.entries(shards), 25, ([shard, map]) => store.put(`scores/${shard}`, { generatedAt, scores: map }));
  await store.put(ADMIN_STATS_KEY, { generatedAt, ...communityAdminStats(reports, state, generatedAt) });
  await store.put(ADMIN_REPORTS_KEY, adminReportsBlob(adminPlaces, generatedAt, adminMoved));
  await store.put(LEADERBOARD_KEY, await buildLeaderboard(store, scores, owners, { generatedAt }));
  await store.put(MEMBER_KEY, buildMemberTotals(scores, owners, { generatedAt }));
  const computed = { generatedAt, overlay, payouts, conflicts, conflictDetails, rewards, adventureReports, movedUncounted, movedAgreed, movedConfirmed, movedConfirmPaid, firstCheckPaid, confirmationPaid, supersededReports, reportCount: reports.length };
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
    if (isProductionDeploy()) {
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

// The admin leaderboard, as of the last rebuild. Names are personal data: only the admin path may serve it.
async function loadAdminLeaderboard(store, { fetchJson = null } = {}) {
  const stored = await store.get(LEADERBOARD_KEY);
  if (stored) return stored;
  await rebuildComputed(store, { fetchJson });
  return store.get(LEADERBOARD_KEY);
}

// The coins behind the beta testers' board, as of the last rebuild. Read from the latest, so a rebuild made by a
// data deletion is seen at once.
async function loadMemberTotals(store, { fetchJson = null } = {}) {
  const stored = await readLatest(store, MEMBER_KEY);
  if (stored) return stored;
  await rebuildComputed(store, { fetchJson });
  return readLatest(store, MEMBER_KEY);
}

async function loadScore(store, deviceId) {
  const shard = await store.get(`scores/${scoreShard(deviceId)}`);
  const stored = (shard && shard.scores && shard.scores[deviceId]) || {};
  // A score stored before the targets were raised has no `legacy`: all of its coins were earned under the old ones.
  return { ...EMPTY_SCORE, legacy: stored.points || 0, ...stored, generatedAt: shard ? shard.generatedAt : 0 };
}

module.exports = { ADMIN_REPORTS_MAX_PINS, loadComputed, rebuildComputed, loadAdminStats, loadAdminReports, adminReportsBlob, movedRowsOf, loadAdminLeaderboard, loadMemberTotals, loadScore, scoreShard, EMPTY_SCORE, loadAdventureTargets };
