// POST /api/auth/delete-account {confirm: "delete"} — the signed-in person deletes their own account and everything
// held for it, at once (spec-community.md, "Data deletion"). Cookie session on the web, bearer token in the native app.
// The body names no account or device: what goes is what the session's account is proven to own (lib/community-delete.js).
// The answer names what went (account keys and device-id hashes), so the app forgets those and no one else's.
// Answers {deleted: true} only when nothing is left to do, and only then ends the sign-in. Otherwise {deleted: false}
// and the person stays signed in: the same request again carries on where this one stopped.
// On the production deploy with a management key, the logins are removed at Auth0 too, once the app data has gone.
const auth = require("./lib/auth-session");
const { openStore } = require("./lib/community-store");
const { accountKey, accountOf } = require("./lib/community-account");
const { deleteAccountData } = require("./lib/community-delete");
const { deletePhoto } = require("./lib/report-photo");
const { makeFetchJson, makeGithubIssueEditor } = require("./lib/community-fetch");
const { isProductionDeploy } = require("./lib/deploy-context");
const { managementConfig, deleteUsers } = require("./lib/auth0-users");

// Public issues are edited one at a time: none is started this long into a request, leaving the rest of the function's
// time limit for rebuilding the snapshot. The app sends the request again for what is left.
const ISSUE_BUDGET_MS = 6000;

let storeOverride = null;
const getStore = (event) => storeOverride || openStore(event);
exports.setStore = (store) => { storeOverride = store; };

function reply(statusCode, body, cookies) {
  return {
    statusCode,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
    ...(cookies ? { multiValueHeaders: { "Set-Cookie": cookies } } : {}),
    body: JSON.stringify(body),
  };
}

// A cookie rides along on requests other pages start, so a cookie request must be JSON (which another origin cannot
// send without a preflight this endpoint never grants) and, where the browser names an origin, come from this site.
function fromThisSite(event) {
  if (!/^application\/json\b/i.test(String(auth.header(event, "content-type") || ""))) return false;
  const origin = auth.header(event, "origin");
  return !origin || origin === auth.baseUrl(event);
}

// The live site redacts the public issues too. Without a GitHub token they cannot be, which is a failure, not success.
function issueEditor() {
  if (!isProductionDeploy()) return null;
  const unavailable = async () => { throw new Error("no GitHub token"); };
  return makeGithubIssueEditor() || { getIssue: unavailable, listComments: unavailable, editIssue: unavailable, editComment: unavailable };
}

exports.handler = async (event) => {
  if (event.httpMethod !== "POST") return reply(405, { error: "POST only" });
  const session = auth.sessionFrom(event);
  if (!session) return reply(401, { error: "Sign in first." });
  const native = session.kind === auth.NATIVE_KIND;
  if (!native && !fromThisSite(event)) return reply(403, { error: "Forbidden" });
  let input;
  try { input = JSON.parse(event.body || "{}"); } catch { return reply(400, { error: "Invalid JSON" }); }
  if (!input || input.confirm !== "delete") return reply(400, { error: 'Send "confirm": "delete" to confirm: this cannot be undone.' });
  const done = ({ accounts = [], devices = [] }) => reply(200, { deleted: true, accounts, devices }, native ? undefined : [auth.clearSessionCookie(auth.isSecureRequest(event))]);
  try {
    const store = getStore(event);
    // A repeat after the answer was lost: already done, and nothing made since then is touched.
    const already = await auth.sessionDeleted(store, session);
    if (already) return done(already);
    if (native && (await store.getStrict(auth.revokedKey(session.jti)))) return reply(401, { error: "Sign in first." });
    const redact = isProductionDeploy();
    const at = Date.now();
    let gone = {};
    const summary = await deleteAccountData(store, await accountOf(store, session, { strict: true }), {
      photos: { delete: (photoId) => deletePhoto(event, photoId) },
      github: issueEditor(),
      redactIssues: redact,
      issueBudgetMs: ISSUE_BUDGET_MS,
      fetchJson: makeFetchJson(event),
      sub: session.sub,
      // Removes the logins at Auth0, then ends every sign-in of each, this one included. An account key is the hash the marker is named by.
      // This request's own login is marked last: once it is, sending the request again answers "done".
      afterRemoved: async (logins, devices, subs) => {
        // Production only: previews share the Auth0 tenant but not the data.
        const auth0 = redact ? managementConfig() : null;
        if (auth0) {
          await deleteUsers(subs, auth0);
          // Logins merged before their ids were kept. A number only: no id is logged.
          if (logins.length > subs.length) console.warn(`[account-delete] Auth0 logins to check by hand: ${logins.length - subs.length}`);
        }
        gone = { accounts: logins, devices };
        const own = accountKey(session.sub);
        for (const login of [...logins.filter((l) => l !== own), own]) await store.put(`account-deleted/${login}`, { at, exp: at + auth.SESSION_MS, ...gone });
      },
    });
    // Issues nothing could tie to this person are left for someone to look at, and an unfinished attempt may be the
    // last one, so it says so too. Numbers only: no id is logged.
    const { pending, photosToCheck } = summary.issues;
    if (redact && (pending.length || photosToCheck.length)) console.warn("[account-delete] check by hand", JSON.stringify({ pending, photosToCheck }));
    if (!summary.complete) return reply(200, { deleted: false });
    if (native) await store.put(auth.revokedKey(session.jti), { exp: session.exp });
    return done(gone);
  } catch (error) {
    console.warn("[account-delete] not finished:", error && error.name);
    return reply(503, { deleted: false, error: "We couldn't delete everything. Try again." });
  }
};
