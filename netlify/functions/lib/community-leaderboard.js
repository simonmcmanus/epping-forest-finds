// The admin-only Community leaderboard: all-time points per person, built during each snapshot rebuild
// (community-computed.js) and stored as its own key, so opening the admin page never reads the ledger.
// One row per account: devices linked to one account are merged (the same idea as `voterOf` in consensus).
// Names are personal data and are only ever served on the admin path. A person is named by, in order: the name
// they chose in the Community screen, the note on their beta code, the name their sign-in provider gave, and
// otherwise a short Community ID, a hash that cannot be turned back into the device id or account key. Names are
// read only for the rows that are returned, and a name that cannot be read only means the next source is used.
// A name chosen or changed shows here from the next rebuild (hourly), not at once.
const crypto = require("crypto");
const { RANKS } = require("./community-points");
const { loadBetaNotes } = require("./beta-access");
const { loadNamesFor } = require("./community-username");

const LEADERBOARD_KEY = "admin-leaderboard";
const LEADERBOARD_LIMIT = 50;
const FIELDS = ["points", "reports", "verified", "confirmed", "validated"];

function shortCommunityId(key) {
  return crypto.createHash("sha256").update(`community-id:${key}`).digest("hex").slice(0, 8);
}

function rankName(points) {
  let name = RANKS[0].name;
  for (const rank of RANKS) if (points >= rank.min) name = rank.name;
  return name;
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
  const top = ranked.slice(0, limit);
  // Only account keys carry names: an unlinked device is its own key, and has none.
  const accounts = new Set(Object.values(owners || {}));
  const names = await loadNamesFor(store, top.map(([key]) => key).filter((key) => accounts.has(key)));
  const rows = top.map(([key, total], i) => ({
    rank: i + 1,
    name: (names.get(key) || {}).chosen || notes.get(key) || (names.get(key) || {}).given || `Community ID ${shortCommunityId(key)}`,
    points: total.points,
    rankName: rankName(total.points),
    reports: total.reports,
    verified: total.verified,
    confirmed: total.confirmed,
    validated: total.validated,
  }));
  return { generatedAt, total: ranked.length, rows };
}

module.exports = { buildLeaderboard, shortCommunityId, rankName, LEADERBOARD_KEY, LEADERBOARD_LIMIT };
