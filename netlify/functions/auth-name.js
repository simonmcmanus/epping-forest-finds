// POST /api/auth/name {name} — set the display name shown for the signed-in account (null or blank goes back
// to the name the sign-in provider gave). The name is kept against the canonical account, so every login merged
// into it shares one name.
const auth = require("./lib/auth-session");
const { openStore } = require("./lib/community-store");
const { accountOf } = require("./lib/community-account");
const { cleanUsername, clearChosenName, describeNames, readProviderName, saveChosenName, strictReads, USERNAME_ERRORS } = require("./lib/community-username");

// Tests hand in a store of their own so nothing touches disk.
let storeOverride = null;
const getStore = (event) => storeOverride || openStore(event);
exports.setStore = (store) => { storeOverride = store; };

function respond(statusCode, body) {
  return { statusCode, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }, body: JSON.stringify(body) };
}

exports.handler = async (event) => {
  if (event.httpMethod !== "POST") return respond(405, { error: "POST only" });
  const session = auth.sessionFrom(event);
  if (!session) return respond(401, { error: "Sign in first." });
  let input;
  try { input = JSON.parse(event.body || "{}"); } catch { return respond(400, { error: USERNAME_ERRORS.unreadable }); }
  // A body without a `name` is malformed; only an explicit null (or a blank name) clears.
  const cleaned = input && typeof input === "object" && !Array.isArray(input) ? cleanUsername(input.name) : { ok: false, error: USERNAME_ERRORS.unreadable };
  if (!cleaned.ok) return respond(400, { error: cleaned.error });
  let account;
  let given;
  try {
    const store = getStore(event);
    // Every read that decides what is written goes through strict reads: a read error that looked like "nothing
    // there" would write the name under the wrong account (an alias that failed to load looks like "not merged") or
    // answer with a wrong default. All reads come before the write, so a 503 always means the name was not saved.
    const reads = strictReads(store);
    account = await accountOf(reads, session);
    given = await readProviderName(reads, account);
    if (cleaned.name) await saveChosenName(store, account, cleaned.name);
    else await clearChosenName(store, account);
  } catch {
    return respond(503, { error: "Couldn't save your name just now. Try again." });
  }
  return respond(200, { ok: true, ...describeNames(session, { chosen: cleaned.name, given }) });
};
