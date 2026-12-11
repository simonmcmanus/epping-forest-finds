// The closed-alpha access cookie, issued from the server side of a beta redemption. The edge function
// (netlify/edge-functions/alpha-gate.js, ES syntax) cannot be required here, so the two rules it shares with
// this file -- how ALPHA_SECRETS is parsed and which attributes the cookie carries -- are repeated, and
// test/beta-access.test.js proves the gate accepts a cookie built here. See spec/spec-alpha-access.md.
const COOKIE_NAME = "ef_alpha";
const YEAR_SECONDS = 31536000;

// Comma split, trimmed, empties dropped: the same reading the gate gives ALPHA_SECRETS.
function parseSecrets(raw) {
  return String(raw || "").split(",").map((value) => value.trim()).filter(Boolean);
}

// The newest phase is the last one listed and the one kept longest. Null when the gate is off.
function currentSecret(raw = process.env.ALPHA_SECRETS) {
  const secrets = parseSecrets(raw);
  return secrets.length ? secrets[secrets.length - 1] : null;
}

// Same attributes as the gate's own cookie. HttpOnly keeps the secret away from the page's scripts.
function buildCookie(secret, secure = true) {
  return [`${COOKIE_NAME}=${encodeURIComponent(secret)}`, "Path=/", `Max-Age=${YEAR_SECONDS}`, "HttpOnly", "SameSite=Lax", ...(secure ? ["Secure"] : [])].join("; ");
}

// The Set-Cookie value to send, or null when no secret is configured (the app is already open).
function cookieFor(secure, raw) {
  const secret = currentSecret(raw);
  return secret ? buildCookie(secret, secure) : null;
}

module.exports = { COOKIE_NAME, parseSecrets, currentSecret, buildCookie, cookieFor };
