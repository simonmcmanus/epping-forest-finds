// GET /api/auth/callback — the provider sends the user back here with a one-time code. We exchange it
// on the server (the client secret never reaches the browser), read the subject id and name, and set
// the session cookie.
const crypto = require("crypto");
const auth = require("./lib/auth-session");
const adminAuth = require("./lib/admin-auth");
const { openStore } = require("./lib/community-store");
const { accountKey, accountOf, mergeAccounts } = require("./lib/community-account");
const { betaList, addContact } = require("./lib/mailing-lists");

const NATIVE_REDIRECT = "eppingforestfinds://auth";
const NATIVE_CODE_MS = 2 * 60 * 1000;

// Tests hand in a store of their own so nothing touches disk.
let storeOverride = null;
const getStore = (event) => storeOverride || openStore(event);
exports.setStore = (store) => { storeOverride = store; };

function back(event, query, cookies) {
  return { statusCode: 302, headers: { Location: `${query}`, "Cache-Control": "no-store" }, multiValueHeaders: { "Set-Cookie": cookies }, body: "" };
}

// The invite page's ticked box: the sign-in's own verified address joins the beta waiting list. It is used here and not
// kept, and nothing that goes wrong with it stops the sign-in. Logs never carry the address.
async function joinBetaList(user, context) {
  const tag = `auth-callback [${(context && context.awsRequestId) || "unknown"}]`;
  const log = (message) => console.info(`${tag}: ${message}`);
  if (typeof user.email !== "string" || !user.email || String(user.email_verified) !== "true") {
    log("no verified email, beta list not joined");
    return;
  }
  const { BREVO_API_KEY: apiKey, BREVO_BETA_LIST_ID: listId } = process.env;
  if (!apiKey || !listId || !Number.isInteger(Number(listId))) {
    console.error(`${tag}: beta list configuration unavailable`);
    return;
  }
  // One time limit for all of Brevo's requests, well inside the function's own.
  await addContact({ apiKey, email: user.email, lists: [betaList(listId)], tag, log, signal: AbortSignal.timeout(3000) });
}

exports.handler = async (event, context) => {
  const config = auth.authConfig();
  if (!config) return { statusCode: 503, body: "Sign-in isn't set up yet." };
  const params = event.queryStringParameters || {};
  const pending = auth.readState(event, config.secret);
  const secure = auth.isSecureRequest(event);
  const cleared = auth.clearStateCookie(secure);
  // Where a failed sign-in lands. The dashboard and the beta page each show their own message; anywhere else
  // the person goes back to where they started, with a one-time cookie the app turns into a visible error.
  // A native app's sign-in ends at its own custom scheme, never at a page. The nstate was charset-checked at login
  // and sealed in the signed cookie, so it cannot inject anything into this address. Only a callback whose provider
  // state matches reports back to the app; anything else falls through to the ordinary failure below.
  const nativeOk = Boolean(pending && pending.native && params.state === pending.state && /^[A-Za-z0-9_-]{16,64}$/.test(String(pending.nstate)) && /^[A-Za-z0-9_-]{43}$/.test(String(pending.challenge)));
  const toApp = (query) => ({ statusCode: 302, headers: { Location: `${NATIVE_REDIRECT}?${query}&state=${pending.nstate}`, "Cache-Control": "no-store" }, multiValueHeaders: { "Set-Cookie": [cleared] }, body: "" });
  const fail = () => {
    if (nativeOk) return toApp("error=failed");
    if (pending && pending.admin) return back(event, "/admin?signin=failed", [cleared]);
    const ret = pending && typeof pending.ret === "string" ? pending.ret : "";
    if (ret.startsWith("/beta/")) return back(event, `${ret.split(/[?#]/)[0]}?signin=failed`, [cleared]);
    return back(event, ret || "/nearby", [auth.signinResultCookie("failed", secure), cleared]);
  };
  if (!params.code || !pending || params.state !== pending.state) return fail();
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
    if (nativeOk) {
      // One-time code, redeemed at POST /api/auth/native-token with the app's verifier. It is stateless (signed), and
      // single use is enforced there through the community store. No session cookie is set for a native sign-in.
      const picture = auth.safePicture(user.picture);
      const code = auth.sign({
        kind: auth.NATIVE_CODE_KIND, sub: String(user.sub), name: auth.displayName(user), ...(picture ? { picture } : {}),
        challenge: pending.challenge, jti: crypto.randomBytes(16).toString("base64url"), exp: Date.now() + NATIVE_CODE_MS,
      }, config.secret);
      return toApp(`code=${encodeURIComponent(code)}`);
    }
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
        const store = getStore(event);
        const current = await auth.sessionFromStore(event, store);
        if (current && (await accountOf(store, current)) === pending.merge) {
          const result = await mergeAccounts(store, accountKey(String(user.sub)), pending.merge, { subs: [String(user.sub), current.sub] });
          outcome = result.ok ? (result.same ? "same" : "merged") : "failed";
        }
      } catch { outcome = "failed"; }
      return back(event, pending.ret, [auth.mergeResultCookie(outcome, secure), cleared]);
    }
    const session = { sub: String(user.sub), name: auth.displayName(user), exp: Date.now() + auth.SESSION_MS };
    const picture = auth.safePicture(user.picture);
    if (picture) session.picture = picture;
    if (pending.betaList) await joinBetaList(user, context);
    return back(event, pending.ret, [auth.sessionCookie(session, secure), cleared]);
  } catch {
    return fail();
  }
};
