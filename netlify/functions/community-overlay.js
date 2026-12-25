// GET /api/community/overlay        — the public delta of community findings (cacheable).
// GET /api/community/overlay?me=<deviceId> — that device's score (small, per-user).
//
// The overlay is rebuilt from the report ledger hourly (COMMUNITY_TTL_MINUTES, default 60) by
// community-rebuild-scheduled.js, which is what makes other users' reports take about an hour to appear. It lives
// outside data/**, so it never moves the data cache version.
const { openStore } = require("./lib/community-store");
const { reportOutcome, canonicalTarget, isPlaceTarget, registerTargetOf } = require("./lib/community-consensus");
const { loadComputed, loadAdminStats, loadAdminLeaderboard, loadScore } = require("./lib/community-computed");
const { makeFetchJson } = require("./lib/community-fetch");
const { sessionFromStore } = require("./lib/auth-session");
const { devicesForRequest, mergeScores } = require("./lib/community-account");
const { keptRankOf } = require("./lib/community-points");
const { isDeviceId } = require("./lib/device-id");

const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "";
const { isAdminRequest } = require("./lib/admin-auth");

// Tests swap the store so nothing lands on disk.
let storeOverride = null;
exports.setStore = (store) => { storeOverride = store; };
const open = (event) => storeOverride || openStore(event);

// Place reports are kept in the snapshot for the admin map and a reporter's own log, but there is no public
// overlay for places (spec-community.md): the app never gets their entries.
function publicEntries(overlay) {
  const entries = Object.create(null);
  for (const [key, entry] of Object.entries(overlay || {})) if (!isPlaceTarget(key)) entries[key] = entry;
  return entries;
}

function queryParam(event, name) {
  return event.queryStringParameters?.[name] || new URLSearchParams(event.rawQuery || "").get(name);
}

// Admin stats come from the last rebuild (community-computed.js), so an admin view never reads the
// whole ledger; "Rebuild snapshot now" on the dashboard refreshes them on demand.
async function adminStats(event) {
  if (!isAdminRequest(event, ADMIN_PASSWORD)) {
    return { statusCode: 401, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ error: "Unauthorized" }) };
  }
  const store = open(event);
  const fetchJson = makeFetchJson(event);
  const stats = await loadAdminStats(store, { fetchJson });
  let leaderboard = null;
  try {
    leaderboard = await loadAdminLeaderboard(store, { fetchJson });
  } catch (error) {
    // The usual figures still go out; the panel says the leaderboard could not load.
    console.error("admin leaderboard failed", error && error.message);
  }
  return {
    statusCode: 200,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
    body: JSON.stringify({ ...stats, leaderboard }),
  };
}

exports.handler = async (event) => {
  if (event.httpMethod !== "GET") return { statusCode: 405, body: "GET only" };
  if (queryParam(event, "admin")) return adminStats(event);
  const me = queryParam(event, "me");
  // The device id is the secret behind the personal views, so a short, guessable one reads nothing.
  if (me && !isDeviceId(me)) return { statusCode: 400, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }, body: JSON.stringify({ error: "Invalid device id" }) };
  // "My score" reads one small shard; only the other views need the whole snapshot.
  if (me && !queryParam(event, "list")) {
    const store = open(event);
    const devices = await devicesForRequest(store, me, await sessionFromStore(event, () => open(event)));
    const { legacy, ...score } = mergeScores(await Promise.all(devices.map((d) => loadScore(store, d))));
    // Always sent, 0 included: an app cached from before stores this as it is, and a score without the field is
    // read as one earned under the old rank targets (communityReadScore).
    score.keptRank = keptRankOf(legacy);
    return {
      statusCode: 200,
      headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
      body: JSON.stringify(score),
    };
  }
  const computed = await loadComputed(open(event), { fetchJson: makeFetchJson(event) });
  if (me && queryParam(event, "list")) {
    const store = open(event);
    const devices = await devicesForRequest(store, me, await sessionFromStore(event, () => open(event)));
    const mine = (await Promise.all(devices.map(async (d) => ((await store.get(`mine/${d}`)) || []).map((r) => ({ ...r, deviceId: d }))))).flat().sort((a, b) => b.ts - a.ts);
    const items = ((await store.get("validations")) || {}).items || [];
    const validatedKeys = new Set(items.filter((i) => i.kind === "register").map((i) => `${i.deviceId}|${registerTargetOf(i)}|${i.status}`));
    const issueRewards = new Map(items.filter((i) => i.kind !== "register" && devices.includes(i.deviceId)).map((i) => [i.issue, i.kind]));
    const movedUncounted = new Set(computed.movedUncounted || []);
    const movedAgreed = Array.isArray(computed.movedAgreed) ? new Set(computed.movedAgreed) : null;
    const movedConfirmed = Array.isArray(computed.movedConfirmed) ? new Set(computed.movedConfirmed) : null;
    const movedConfirmPaid = Array.isArray(computed.movedConfirmPaid) ? new Set(computed.movedConfirmPaid) : null;
    // The +10 adventure reward is paid only to an eligible report; the walker's device shows it only once paid.
    const adventurePaid = new Set(Array.isArray(computed.adventureReports) ? computed.adventureReports : []);
    // Which coins the server paid, per report. A snapshot from before these lists existed says nothing (the fields are
    // left out), and the app keeps its older reading of the outcome for it.
    const firstCheckPaid = Array.isArray(computed.firstCheckPaid) ? new Set(computed.firstCheckPaid) : null;
    const confirmationPaid = Array.isArray(computed.confirmationPaid) ? new Set(computed.confirmationPaid) : null;
    const supersededReports = Array.isArray(computed.supersededReports) ? new Set(computed.supersededReports) : null;
    const reports = mine.map((r) => {
      const entry = canonicalTarget(r) ? computed.overlay[canonicalTarget(r)] : null;
      let outcome = reportOutcome(r, entry, computed.conflicts || [], validatedKeys, movedUncounted, movedAgreed, movedConfirmed, movedConfirmPaid);
      if (r.issue && issueRewards.has(r.issue)) outcome = issueRewards.get(r.issue) === "fix" ? "fixed" : "confirmed";
      return { id: r.id, kind: r.kind, target: r.target || null, status: r.status, ts: r.ts, lat: r.lat, lon: r.lon, tagNumber: r.tagNumber, outcome, adventurePaid: adventurePaid.has(r.id), ...(firstCheckPaid && confirmationPaid && supersededReports ? { firstPaid: firstCheckPaid.has(r.id), confirmPaid: confirmationPaid.has(r.id), superseded: supersededReports.has(r.id) } : {}) };
    });
    return {
      statusCode: 200,
      headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
      body: JSON.stringify({ generatedAt: computed.generatedAt, reports }),
    };
  }
  // Trees whose near reports disagree have no entry (no result is published); they are only named, so the app does
  // not read them as unchecked.
  const conflicts = (computed.conflicts || []).filter((key) => !isPlaceTarget(key));
  return {
    statusCode: 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      // Browsers keep it 5 minutes; Netlify's edge shares one copy between everyone for 5 minutes
      // and may serve it a while longer while it refreshes, so cost does not grow with users.
      "Cache-Control": "public, max-age=300",
      "Netlify-CDN-Cache-Control": "public, s-maxage=300, stale-while-revalidate=3600",
      ETag: `"c${computed.generatedAt}"`,
    },
    body: JSON.stringify({ generatedAt: computed.generatedAt, entries: publicEntries(computed.overlay), ...(conflicts.length ? { conflicts } : {}), ...(computed.payouts ? { payouts: computed.payouts } : {}) }),
  };
};
