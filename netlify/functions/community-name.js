// GET and POST /api/community/name   a beta tester's own leaderboard name (spec-community.md, "Testers' leaderboard").
// Signed-in beta members only, never cached. The account is always the session's, never one named by the request.
// Cross-site writes are stopped as for the other session writes: a POST does not carry the SameSite=Lax cookie.
const auth = require("./lib/auth-session");
const gate = require("./lib/feature-gate");
const { betaMember, cleanGreeting, testerNameKey } = require("./lib/beta-access");
const { accountOf } = require("./lib/community-account");
const { testerNames } = require("./lib/community-leaderboard");
const { claimSlot } = require("./lib/report-rate-limit");

const JSON_HEADERS = { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" };
const reply = (statusCode, body, headers) => ({ statusCode, headers: { ...JSON_HEADERS, ...headers }, body: JSON.stringify(body) });
const CHANGES_PER_HOUR = 20;
const INVALID = "Use up to 30 letters, with spaces, apostrophes, hyphens or full stops. Email and web addresses can't be used.";

exports.setStore = gate.setStore;

exports.handler = async (event) => {
  if (event.httpMethod !== "GET" && event.httpMethod !== "POST") return reply(405, { error: "Method not allowed" });
  try {
    const store = gate.storeFor(event);
    const strict = { strict: true };
    const session = await auth.sessionFromStore(event, store, Date.now(), strict);
    if (!session || !session.sub) return reply(401, { error: "Sign in to choose your name." });
    if (!(await betaMember(store, session, strict))) return reply(403, { error: "The leaderboard is for beta testers." });
    const account = await accountOf(store, session, strict);
    if (event.httpMethod === "GET") return reply(200, await testerNames(store, account));

    let body = null;
    try { body = JSON.parse(event.body || ""); } catch { /* refused below */ }
    // A missing name is refused rather than read as blank, which would clear the saved one.
    const name = body && typeof body.name === "string" ? cleanGreeting(body.name) : null;
    if (name === null) return reply(400, { error: INVALID, field: "name" });
    if (!(await claimSlot(store, { prefix: "accounts", name: "beta-name", value: account, limit: CHANGES_PER_HOUR }))) {
      const wait = String(3600 - (Math.floor(Date.now() / 1000) % 3600));
      return reply(429, { error: "Too many name changes. Try again in an hour." }, { "Retry-After": wait });
    }
    if (name) await store.put(testerNameKey(account), { name, at: Date.now() });
    else await store.delete(testerNameKey(account));
    // Answered from what was just written: a read back can be up to a minute behind.
    return reply(200, await testerNames(store, account, name));
  } catch (error) {
    console.error("beta leaderboard name failed", error && error.message);
    return reply(503, { error: "Your name could not be reached." });
  }
};
