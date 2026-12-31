// GET /api/auth/login?return=/community — start sign-in with the provider's hosted login page.
const crypto = require("crypto");
const auth = require("./lib/auth-session");
const { openStore } = require("./lib/community-store");
const { accountOf } = require("./lib/community-account");

// Tests hand in a store of their own so nothing touches disk.
let storeOverride = null;
const getStore = (event) => storeOverride || openStore(event);
exports.setStore = (store) => { storeOverride = store; };

exports.handler = async (event) => {
  const config = auth.authConfig();
  // The dashboard's sign-in answers an unconfigured deploy with a page that explains it, not bare text.
  if (!config && event.queryStringParameters?.admin === "1") return { statusCode: 302, headers: { Location: "/admin?signin=unavailable", "Cache-Control": "no-store" }, body: "" };
  // An invite link's sign-in comes back to the beta page, which explains it, rather than to bare text.
  const betaReturn = auth.safeReturnPath(event.queryStringParameters?.return);
  if (!config && betaReturn.startsWith("/beta/")) return { statusCode: 302, headers: { Location: `${betaReturn.split(/[?#]/)[0]}?signin=unavailable`, "Cache-Control": "no-store" }, body: "" };
  if (!config) return { statusCode: 503, headers: { "Content-Type": "text/plain; charset=utf-8" }, body: "Sign-in isn't set up yet." };
  const query = event.queryStringParameters || {};
  // ?native=1 is the iOS/Android app's sign-in (see spec/spec-native.md "Native sign-in (server)"). The app sends the
  // SHA-256 of its secret verifier (`challenge`) and its own opaque `nstate`, both sealed into the signed state cookie.
  // The callback then hands a one-time code to the app's custom scheme. Both values are charset-checked so neither can
  // carry `&` or `#` into that redirect, and no user-supplied address is ever used as a redirect target.
  if (query.native !== undefined) {
    const valid = query.native === "1" && query.admin === undefined && query.merge === undefined
      && typeof query.challenge === "string" && /^[A-Za-z0-9_-]{43}$/.test(query.challenge)
      && typeof query.nstate === "string" && /^[A-Za-z0-9_-]{16,64}$/.test(query.nstate);
    if (!valid) return { statusCode: 400, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" }, body: "Invalid native sign-in request." };
  }
  const native = query.native === "1" ? { native: true, challenge: query.challenge, nstate: query.nstate } : null;
  const state = crypto.randomBytes(16).toString("base64url");
  // ?admin=1 is the dashboard's sign-in: the return path is forced to /admin, the provider is told to ask for a
  // fresh login (prompt=login, max_age=0), and `admin` is sealed into the signed state cookie so the callback
  // checks the ADMIN_SUBJECTS allowlist instead of starting a community session.
  const admin = event.queryStringParameters?.admin === "1";
  const returnTo = admin ? "/admin" : auth.safeReturnPath(event.queryStringParameters?.return);
  // ?merge=1 asks to bring a second sign-in into the account this person is signed in as right now. It is
  // honoured only when they are signed in, and the account is sealed into the signed state cookie, so the
  // callback can check that the same person is still signed in as the same account.
  let merge;
  if (!admin && event.queryStringParameters?.merge === "1") {
    const session = auth.sessionFrom(event);
    if (session) { try { merge = await accountOf(getStore(event), session); } catch { merge = undefined; } }
  }
  // ?switch=1 is the beta page's "Switch account": the provider asks who is signing in even though it still
  // has a session. Nobody is signed out first; the callback replaces the session cookie. Ordinary sign-in only.
  // ?beta=1 is the invite page's ticked "sign up for the beta as well" box: only then is the email address asked for, and
  // the callback adds it to the beta waiting list. A link from anywhere else must not sign someone up, so a browser
  // that says the navigation did not come from this site is not listened to.
  const fetchSite = Object.entries(event.headers || {}).find(([name]) => name.toLowerCase() === "sec-fetch-site")?.[1];
  const betaList = query.beta === "1" && !admin && query.merge === undefined && !native && returnTo.startsWith("/beta/")
    && (!fetchSite || fetchSite === "same-origin");
  const switching = query.switch === "1" && !admin && query.merge === undefined && !native;
  // A merge asks too: the provider's remembered session must not choose the second login, which deleting the account
  // later removes at Auth0 (on a shared browser it can be someone else's).
  const merging = query.merge === "1" && !admin;
  const url = new URL(`https://${config.domain}/authorize`);
  url.search = new URLSearchParams({
    response_type: "code",
    client_id: config.clientId,
    redirect_uri: `${auth.baseUrl(event)}/api/auth/callback`,
    scope: betaList ? "openid profile email" : "openid profile",
    state,
    ...(admin ? { prompt: "login", max_age: "0" } : {}),
    // The app's sign-in sheet shares the phone browser's session, so it shows the sign-in screen again and the person
    // chooses, rather than a remembered account being reused silently (Auth0 does not reliably honour select_account).
    ...(native || switching || merging ? { prompt: "login" } : {}),
  }).toString();
  return {
    statusCode: 302,
    headers: { Location: url.toString(), "Cache-Control": "no-store" },
    multiValueHeaders: { "Set-Cookie": [auth.stateCookie({ state, ret: returnTo, ...(native || {}), ...(admin ? { admin: true } : {}), ...(merge ? { merge } : {}), ...(betaList ? { betaList: true } : {}) }, config.secret, auth.isSecureRequest(event))] },
    body: "",
  };
};
