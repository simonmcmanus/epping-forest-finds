// GET /api/auth/callback — the provider sends the user back here with a one-time code. We exchange it
// on the server (the client secret never reaches the browser), read the subject id and name, and set
// the session cookie.
const auth = require("./lib/auth-session");
const adminAuth = require("./lib/admin-auth");
const { openStore } = require("./lib/community-store");
const { createContact, LEDGER_TAG } = require("./lib/mailing-list");
const { accountKey, accountOf, mergeAccounts } = require("./lib/community-account");

// Tests hand in a store of their own so nothing touches disk.
let storeOverride = null;
const getStore = (event) => storeOverride || openStore(event);
exports.setStore = (store) => { storeOverride = store; };

function back(event, query, cookies) {
  return { statusCode: 302, headers: { Location: `${query}`, "Cache-Control": "no-store" }, multiValueHeaders: { "Set-Cookie": cookies }, body: "" };
}

// Recorded with the contact so the consent record survives later copy changes.
const LEDGER_SIGNIN_WORDING = "I signed in to the Epping Forest Finds beta and asked for the weekly Epping Forest Ledger by email, to the address I signed in with.";
const LEDGER_TIMEOUT_MS = 3000;

// Best effort and never fatal: sign-in must complete whatever happens here. Only the request id and the
// upstream status are logged, never the address.
async function subscribeToLedger(email, event) {
  const apiKey = process.env.EMAILOCTOPUS_API_KEY || "";
  const listId = process.env.EMAILOCTOPUS_LIST_ID || "";
  const requestId = (event && event.requestContext && event.requestContext.requestId) || "unknown";
  if (!apiKey || !listId) { console.error(`auth-callback [${requestId}]: ledger sign-up skipped, mailing list not configured`); return; }
  try {
    const upstream = await createContact({ email, consentWording: LEDGER_SIGNIN_WORDING, tags: [LEDGER_TAG], apiKey, listId, timeoutMs: LEDGER_TIMEOUT_MS });
    console.info(`auth-callback [${requestId}]: ledger sign-up answered ${upstream.status}`);
  } catch {
    console.error(`auth-callback [${requestId}]: ledger sign-up request failed`);
  }
}

exports.handler = async (event) => {
  const config = auth.authConfig();
  if (!config) return { statusCode: 503, body: "Sign-in isn't set up yet." };
  const params = event.queryStringParameters || {};
  const pending = auth.readState(event, config.secret);
  const secure = auth.isSecureRequest(event);
  const cleared = auth.clearStateCookie(secure);
  const failedTo = pending && pending.admin ? "/admin?signin=failed" : "/community?signin=failed";
  if (!params.code || !pending || params.state !== pending.state) return back(event, failedTo, [cleared]);
  try {
    const token = await fetch(`https://${config.domain}/oauth/token`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        grant_type: "authorization_code",
        client_id: config.clientId,
        client_secret: config.clientSecret,
        code: params.code,
        redirect_uri: `${auth.baseUrl(event)}/api/auth/callback`,
      }),
    });
    if (!token.ok) throw new Error(`token ${token.status}`);
    const { access_token: accessToken } = await token.json();
    const profile = await fetch(`https://${config.domain}/userinfo`, { headers: { Authorization: `Bearer ${accessToken}` } });
    if (!profile.ok) throw new Error(`userinfo ${profile.status}`);
    const user = await profile.json();
    if (!user.sub) throw new Error("no subject");
    if (pending.admin) {
      // The dashboard's sign-in: only an allow-listed subject gets the admin cookie, and the community session
      // is neither created nor changed. The subject id is never put in the address; email is never read.
      if (!adminAuth.isAllowedSubject(String(user.sub))) return back(event, "/admin?signin=denied", [cleared]);
      return back(event, "/admin", [adminAuth.adminCookie({ sub: String(user.sub), name: auth.displayName(user) }, secure), cleared]);
    }
    if (pending.merge) {
      // A merge: this login is the *second* one. The person must still be signed in, as the same account the
      // merge was started from; then the new login's devices move into that account and the new login is
      // aliased to it. The session cookie is left exactly as it was (still the first account).
      let outcome = "failed";
      try {
        const current = auth.sessionFrom(event);
        const store = getStore(event);
        if (current && (await accountOf(store, current)) === pending.merge) {
          const result = await mergeAccounts(store, accountKey(String(user.sub)), pending.merge);
          outcome = result.ok ? (result.same ? "same" : "merged") : "failed";
        }
      } catch { outcome = "failed"; }
      return back(event, pending.ret, [auth.mergeResultCookie(outcome, secure), cleared]);
    }
    // The email is read once, here, only when the person ticked the Ledger box on the beta page, and only to
    // hand it to the mailing list (double opt-in). It is not kept: not in the session, the store, logs or the redirect.
    if (pending.ledger === true && typeof user.email === "string" && user.email_verified === true) await subscribeToLedger(user.email.trim(), event);
    const session = { sub: String(user.sub), name: auth.displayName(user), exp: Date.now() + auth.SESSION_MS };
    const picture = auth.safePicture(user.picture);
    if (picture) session.picture = picture;
    return back(event, pending.ret, [auth.sessionCookie(session, secure), cleared]);
  } catch {
    return back(event, failedTo, [cleared]);
  }
};

exports.LEDGER_SIGNIN_WORDING = LEDGER_SIGNIN_WORDING;
