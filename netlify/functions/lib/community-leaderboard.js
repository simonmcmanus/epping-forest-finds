// The admin-only Community leaderboard: all-time points per person, built during each snapshot rebuild
// (community-computed.js) and stored as its own key, so opening the admin page never reads the ledger.
// One row per account: devices linked to one account are merged (the same idea as `voterOf` in consensus).
// Names are personal data and are only ever served on the admin path. A person is named by the note on
// their beta code; without one they get a short Community ID, a hash that cannot be turned back into the
// device id or account key.
const crypto = require("crypto");
const { RANKS, keptRankOf } = require("./community-points");
const { loadBetaNotes } = require("./beta-access");

const LEADERBOARD_KEY = "admin-leaderboard";
const LEADERBOARD_LIMIT = 50;
const FIELDS = ["points", "reports", "verified", "confirmed", "validated", "legacy"];

function shortCommunityId(key) {
  return crypto.createHash("sha256").update(`community-id:${key}`).digest("hex").slice(0, 8);
}

// The rank by points, or the higher one kept from before the targets were raised (`legacy` coins).
function rankName(points, legacy = 0) {
  let index = keptRankOf(legacy);
  RANKS.forEach((rank, i) => { if (points >= rank.min && i > index) index = i; });
  return RANKS[index].name;
}

// scores: { [deviceId]: score } from computeCommunityState; owners: { [deviceId]: account key }.
async function buildLeaderboard(store, scores, owners, { generatedAt = Date.now(), limit = LEADERBOARD_LIMIT } = {}) {
  const people = new Map();
  for (const [deviceId, score] of Object.entries(scores || {})) {
    const key = (owners && owners[deviceId]) || deviceId;
    const total = people.get(key) || Object.fromEntries(FIELDS.map((f) => [f, 0]));
    for (const f of FIELDS) total[f] += Number(score[f]) || 0;
    people.set(key, total);
  }
  let notes = new Map();
  try {
    notes = await loadBetaNotes(store);
  } catch {
    // Without the notes everyone gets a Community ID; the rest of the rebuild must not fail for a name.
  }
  // Only people with points are on the board, so "no points yet" is a real empty state.
  const ranked = [...people.entries()].filter(([, total]) => total.points > 0)
    .sort((a, b) => b[1].points - a[1].points || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const rows = ranked.slice(0, limit).map(([key, total], i) => ({
    rank: i + 1,
    name: notes.get(key) || `Community ID ${shortCommunityId(key)}`,
    points: total.points,
    rankName: rankName(total.points, total.legacy),
    reports: total.reports,
    verified: total.verified,
    confirmed: total.confirmed,
    validated: total.validated,
  }));
  return { generatedAt, total: ranked.length, rows };
}

module.exports = { buildLeaderboard, shortCommunityId, rankName, LEADERBOARD_KEY, LEADERBOARD_LIMIT };
