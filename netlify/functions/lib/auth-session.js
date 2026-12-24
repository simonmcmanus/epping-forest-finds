// Sign-in for community accounts. The provider (Auth0, configured by env vars) does the login;
// we keep only a signed, HttpOnly cookie holding the provider's subject id and a display name.
// No session store: the cookie is an HMAC over its own JSON, checked with AUTH_SECRET.
const crypto = require("crypto");

const SESSION_COOKIE = "ff_session";
const STATE_COOKIE = "ff_auth_state";
const SESSION_MS = 30 * 24 * 60 * 60 * 1000;
// Long enough for a new person to create an account and password before coming back from the provider.
const STATE_MS = 60 * 60 * 1000;
const DEFAULT_RETURN = "/community";

// Null until all four are set, so an unconfigured deploy answers "sign-in isn't set up" instead of failing.
function authConfig() {
  const { AUTH0_DOMAIN, AUTH0_CLIENT_ID, AUTH0_CLIENT_SECRET, AUTH_SECRET } = process.env;
  if (!AUTH0_DOMAIN || !AUTH0_CLIENT_ID || !AUTH0_CLIENT_SECRET || !AUTH_SECRET || AUTH_SECRET.length < 32) return null;
  return { domain: AUTH0_DOMAIN, clientId: AUTH0_CLIENT_ID, clientSecret: AUTH0_CLIENT_SECRET, secret: AUTH_SECRET };
}

function sign(payload, key) {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const mac = crypto.createHmac("sha256", key).update(body).digest("base64url");
  return `${body}.${mac}`;
}

// Returns the payload only when the signature matches and the token has not expired.
function verify(token, key, now = Date.now()) {
  if (typeof token !== "string" || !key) return null;
  const dot = token.lastIndexOf(".");
  if (dot < 1) return null;
  const body = token.slice(0, dot);
  const expected = crypto.createHmac("sha256", key).update(body).digest();
  const given = Buffer.from(token.slice(dot + 1), "base64url");
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return null;
  let payload;
  try { payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8")); } catch { return null; }
  return payload && payload.exp > now ? payload : null;
}

function header(event, name) {
  const wanted = name.toLowerCase();
  const key = Object.keys(event.headers || {}).find((k) => k.toLowerCase() === wanted);
  return key ? event.headers[key] : "";
}

function parseCookies(text) {
  const out = {};
  for (const part of String(text || "").split(";")) {
    const i = part.indexOf("=");
    if (i < 1) continue;
    try { out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim()); } catch { /* ignore a malformed cookie */ }
  }
  return out;
}

// The signed-in account for this request, or null. Never throws, so an anonymous visitor is never an error.
// Two credentials, kept apart by explicit kinds so one can never stand in for the other:
//  - the ff_session cookie (web): a payload with a subject id and NO `kind`;
//  - `Authorization: Bearer <token>` (native apps): a payload with kind "native" and a jti.
// The cookie wins when both are sent. Codes (kind "native-code"), the sign-in state cookie and admin cookies
// are never sessions. A native token may have been revoked, which only the async sessionFromStore() can see.
const NATIVE_KIND = "native";
const NATIVE_CODE_KIND = "native-code";
const revokedKey = (jti) => `native-revoked/${jti}`;
const usedCodeKey = (jti) => `native-code-used/${jti}`;
// Left behind by account deletion (auth-delete-account.js): every sign-in made before `at` stops working, on every
// device. The key is the account key of the login (community-account.js, accountKey).
const deletedAccountKey = (sub) => `account-deleted/${crypto.createHash("sha256").update(String(sub)).digest("hex").slice(0, 32)}`;

// The marker when the account was deleted after this session was made, else null. A session's start is its expiry less
// its lifetime.
async function sessionDeleted(store, session) {
  const key = deletedAccountKey(session.sub);
  const marker = await (store.getLatest ? store.getLatest(key) : store.getStrict ? store.getStrict(key) : store.get(key));
  return marker && session.exp - SESSION_MS <= marker.at ? marker : null;
}

function sessionFrom(event, now = Date.now()) {
  const config = authConfig();
  if (!config) return null;
  const hasSub = (p) => p && typeof p.sub === "string" && p.sub;
  const cookiePayload = verify(parseCookies(header(event, "cookie"))[SESSION_COOKIE], config.secret, now);
  if (hasSub(cookiePayload) && cookiePayload.kind === undefined) return cookiePayload;
  const match = /^Bearer\s+(\S+)$/i.exec(String(header(event, "authorization") || "").trim());
  if (!match) return null;
  const token = verify(match[1], config.secret, now);
  return hasSub(token) && token.kind === NATIVE_KIND && typeof token.jti === "string" && token.jti ? token : null;
}

// sessionFrom plus the checks only the store can answer: a revoked native token, and a deleted account (which ends
// cookie sessions too; `onDeleted` is called so the caller can tell that person's other devices). `store` may be a
// store or a function that opens one. A store that cannot be read makes a native token read as signed out (fail
// closed) and leaves a cookie session as it was. With `{ strict: true }` it throws for a native token instead, for
// callers (auth/me) that must tell "signed out" from "cannot tell".
async function sessionFromStore(event, store, now = Date.now(), { strict = false, onDeleted = null } = {}) {
  const session = sessionFrom(event, now);
  if (!session) return null;
  const native = session.kind === NATIVE_KIND;
  try {
    const s = typeof store === "function" ? store() : store;
    // Asked first, so the app that deleted the account and lost the answer (its token now revoked) is still told.
    const deleted = await sessionDeleted(s, session);
    if (deleted) {
      if (onDeleted) onDeleted(deleted);
      return null;
    }
    if (native) {
      const revoked = await (s.getStrict ? s.getStrict(revokedKey(session.jti)) : s.get(revokedKey(session.jti)));
      if (revoked) return null;
    }
    return session;
  } catch (error) {
    if (!native) return session;
    if (strict) throw error;
    return null;
  }
}

// Only same-site paths may be used after sign-in, so ?return= cannot send people off-site.
// Control characters are refused too: browsers strip tabs and newlines when parsing URLs, so
// "/\t/evil.example" would become "//evil.example", an off-site URL.
function safeReturnPath(value) {
  return typeof value === "string" && /^\/(?![/\\])/.test(value) && !/[\x00-\x1f\x7f]/.test(value) && value.length < 200 ? value : DEFAULT_RETURN;
}

function baseUrl(event) {
  const host = header(event, "host");
  const proto = header(event, "x-forwarded-proto") || (/^(localhost|127\.)/.test(host) ? "http" : "https");
  return `${proto}://${host}`;
}

// Secure whenever the request came in over https. A browser will not send a Secure cookie back over plain
// http, so over http (local development on localhost, which baseUrl() treats as http) it is left off or
// the sign-in could never complete.
function isSecureRequest(event) {
  return baseUrl(event).startsWith("https:");
}

function cookie(name, value, maxAgeSeconds, secure = true) {
  return `${name}=${value}; Path=/; HttpOnly;${secure ? " Secure;" : ""} SameSite=Lax; Max-Age=${maxAgeSeconds}`;
}

const sessionCookie = (session, secure = true) => cookie(SESSION_COOKIE, sign(session, authConfig().secret), SESSION_MS / 1000, secure);
const clearSessionCookie = (secure = true) => cookie(SESSION_COOKIE, "", 0, secure);
const stateCookie = (state, key, secure = true) => cookie(STATE_COOKIE, sign({ ...state, exp: Date.now() + STATE_MS }, key), STATE_MS / 1000, secure);
const clearStateCookie = (secure = true) => cookie(STATE_COOKIE, "", 0, secure);
// How a merge ended (merged | same | failed), for the page to show once. Not HttpOnly on purpose: the page reads
// it and clears it. It holds no identity, only the outcome word.
const mergeResultCookie = (outcome, secure = true) => `ff_merge_result=${outcome}; Path=/;${secure ? " Secure;" : ""} SameSite=Lax; Max-Age=120`;
// Set when a sign-in did not finish, so the page it returns to can say so once. Not HttpOnly on purpose: the app
// reads it and clears it. It holds only the word "failed".
const signinResultCookie = (outcome, secure = true) => `ff_signin_result=${outcome}; Path=/;${secure ? " Secure;" : ""} SameSite=Lax; Max-Age=300`;
const readState = (event, key) => verify(parseCookies(header(event, "cookie"))[STATE_COOKIE], key);

// Providers return the email address as `name` for email logins, and Auth0 then derives `nickname` from the
// address's local part ("sam" for sam@example.com). Neither is a name the person chose, so neither is shown or stored.
function displayName(user) {
  const addresses = [user.email, user.name].filter((v) => typeof v === "string" && v.includes("@"));
  const locals = new Set(addresses.map((v) => v.split("@")[0].trim().toLowerCase()).filter(Boolean));
  const nickname = typeof user.nickname === "string" && !locals.has(user.nickname.trim().toLowerCase()) ? user.nickname : "";
  const usable = [user.name, nickname].find((n) => typeof n === "string" && n.trim() && !n.includes("@"));
  return (usable || "Walker").trim().slice(0, 40);
}

// The provider's profile picture is an image address the page will load, so only a short https URL is kept.
// Anything else (http, javascript:, data:, too long, not a string) is dropped: "" means no picture.
const PICTURE_MAX = 300;
function safePicture(value) {
  if (typeof value !== "string" || value.length > PICTURE_MAX || /[\x00-\x20\x7f"'<>\\]/.test(value)) return "";
  try { return new URL(value).protocol === "https:" ? value : ""; } catch { return ""; }
}

module.exports = {
  safePicture,
  SESSION_MS,
  mergeResultCookie,
  signinResultCookie,
  authConfig,
  sign,
  verify,
  parseCookies,
  sessionFrom,
  sessionFromStore,
  sessionDeleted,
  deletedAccountKey,
  NATIVE_KIND,
  NATIVE_CODE_KIND,
  revokedKey,
  usedCodeKey,
  safeReturnPath,
  baseUrl,
  isSecureRequest,
  header,
  sessionCookie,
  clearSessionCookie,
  stateCookie,
  clearStateCookie,
  readState,
  displayName,
};
