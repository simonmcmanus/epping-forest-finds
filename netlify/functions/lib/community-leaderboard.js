// The admin-only Community leaderboard: all-time points per person, built during each snapshot rebuild
// (community-computed.js) and stored as its own key, so opening the admin page never reads the ledger.
// One row per account: devices linked to one account are merged (the same idea as `voterOf` in consensus).
// Names are personal data. On the admin board a person is named by the note on their beta code; without
// one they get a short Community ID, a hash that cannot be turned back into the device id or account key.
// Beta testers have a board of their own (memberBoard), which never carries the note: see testerName.
const crypto = require("crypto");
const { RANKS, keptRankOf } = require("./community-points");
const { loadBetaNotes, holdsGrant, cleanGreeting, testerNameKey } = require("./beta-access");
const { readLatest } = require("./community-store");
const { loadIgnoredDevices } = require("./community-coins");
const { mapLimit } = require("./map-limit");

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

// The beta testers' board is built in two steps. A rebuild keeps one private row per linked device with coins;
// who is on the board is decided only when it is read, so a revoked tester or a deleted device goes at once.
const MEMBER_KEY = "member-leaderboard";
const MEMBER_LIMIT = 20;

function buildMemberTotals(scores, owners, { generatedAt = Date.now() } = {}) {
  const devices = [];
  for (const [device, score] of Object.entries(scores || {})) {
    const account = owners && owners[device];
    const points = Number(score.points) || 0;
    if (account && points > 0) devices.push({ device, account, points, legacy: Number(score.legacy) || 0 });
  }
  return { generatedAt, devices };
}

// What other testers see someone called: the name they chose, else the "Greet them as" name on the invite they hold,
// otherwise a code. Never the admin's note, the sign-in name or an email address.
function testerName(account, invite, chosen) {
  const greeting = invite && !invite.erasedAt ? cleanGreeting(invite.greeting) : "";
  return cleanGreeting(chosen) || greeting || `Walker ${shortCommunityId(account)}`;
}

async function inviteOf(store, account) {
  const grant = await store.getStrict(`beta-user/${account}`);
  return grant && readLatest(store, `beta-code/${grant.code}`);
}

// Read from the latest, so a name just saved or cleared is what shows.
async function chosenNameOf(store, account) {
  const record = await readLatest(store, testerNameKey(account));
  return (record && cleanGreeting(record.name)) || "";
}

// A member's own view of their name: what they chose ("" for nothing), what testers see, and what they would see
// with nothing chosen. A caller that has just written passes what it wrote.
async function testerNames(store, account, written) {
  const invite = await inviteOf(store, account);
  const name = written === undefined ? await chosenNameOf(store, account) : written;
  return { name, shown: testerName(account, invite, name), fallback: testerName(account, invite) };
}

// The name of a current beta member, or null for everyone else. Throws when the store cannot be read.
async function memberName(store, account) {
  if (!(await holdsGrant(store, account, { strict: true }))) return null;
  return testerName(account, await inviteOf(store, account), await chosenNameOf(store, account));
}

// The board as `you` (an account key) may see it: the top rows, plus their own when it is further down.
// Only names, coins and ranks leave here, never an account or device id.
async function memberBoard(store, totals, you, { limit = MEMBER_LIMIT } = {}) {
  const { canonicalAccount } = require("./community-account");
  const deleted = await loadIgnoredDevices(store, totals.generatedAt);
  const people = new Map();
  const survivors = new Map();
  for (const row of totals.devices) {
    if (deleted.has(row.device)) continue;
    if (!survivors.has(row.account)) survivors.set(row.account, await canonicalAccount(store, row.account, { strict: true }));
    const account = survivors.get(row.account);
    const total = people.get(account) || { points: 0, legacy: 0 };
    total.points += row.points;
    total.legacy += row.legacy;
    people.set(account, total);
  }
  const members = (await mapLimit([...people], 10, async ([account, total]) => {
    const name = await memberName(store, account);
    return name && { account, name, ...total };
  })).filter(Boolean)
    .sort((a, b) => b.points - a.points || (a.account < b.account ? -1 : a.account > b.account ? 1 : 0));
  const rows = members.map((m, i) => ({ rank: i + 1, name: m.name, coins: m.points, rankName: rankName(m.points, m.legacy), you: m.account === you }));
  return { generatedAt: totals.generatedAt, total: rows.length, rows: rows.filter((row, i) => i < limit || row.you) };
}

module.exports = { buildLeaderboard, buildMemberTotals, memberBoard, testerNames, shortCommunityId, rankName, LEADERBOARD_KEY, MEMBER_KEY, LEADERBOARD_LIMIT, MEMBER_LIMIT };
