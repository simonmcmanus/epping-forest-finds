// GET /api/community/leaderboard   the beta testers' leaderboard (spec-community.md, "Testers' leaderboard").
// Signed-in beta members only, never cached. Fail closed: a store that cannot be read answers an error with no rows.
const auth = require("./lib/auth-session");
const gate = require("./lib/feature-gate");
const { betaMember } = require("./lib/beta-access");
const { accountOf } = require("./lib/community-account");
const { loadMemberTotals } = require("./lib/community-computed");
const { memberBoard } = require("./lib/community-leaderboard");
const { makeFetchJson } = require("./lib/community-fetch");

const JSON_HEADERS = { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" };
const reply = (statusCode, body) => ({ statusCode, headers: JSON_HEADERS, body: JSON.stringify(body) });

exports.setStore = gate.setStore;

exports.handler = async (event) => {
  if (event.httpMethod !== "GET") return reply(405, { error: "Method not allowed" });
  try {
    const store = gate.storeFor(event);
    const strict = { strict: true };
    const session = await auth.sessionFromStore(event, store, Date.now(), strict);
    if (!session || !session.sub) return reply(401, { error: "Sign in to see the leaderboard." });
    if (!(await betaMember(store, session, strict))) return reply(403, { error: "The leaderboard is for beta testers." });
    const you = await accountOf(store, session, strict);
    const totals = await loadMemberTotals(store, { fetchJson: makeFetchJson(event) });
    return reply(200, await memberBoard(store, totals, you));
  } catch (error) {
    console.error("beta leaderboard failed", error && error.message);
    return reply(503, { error: "The leaderboard could not be loaded." });
  }
};
