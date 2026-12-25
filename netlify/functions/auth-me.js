// GET /api/auth/me — who is signed in on this device, for the Community screen. Never an error for
// an anonymous visitor.
const auth = require("./lib/auth-session");
const { openStore } = require("./lib/community-store");
const { accountKey, accountOf } = require("./lib/community-account");

// Tests hand in a store of their own so nothing touches disk.
let storeOverride = null;
const getStore = (event) => storeOverride || openStore(event);
exports.setStore = (store) => { storeOverride = store; };

exports.handler = async (event) => {
  // A revoked or unverifiable native token reads as signed out (fail closed).
  let session;
  let deleted = null;
  try {
    session = await auth.sessionFromStore(event, () => getStore(event), Date.now(), { strict: true, onDeleted: (marker) => { deleted = marker; } });
  } catch {
    // Cannot tell whether a bearer token was revoked: not an answer of "signed out", so the app keeps its token.
    return { statusCode: 503, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }, body: JSON.stringify({ error: "Couldn't check your sign-in just now." }) };
  }
  let account = "";
  if (session) {
    // After a merge the account is the one this login was merged into; a store failure falls back to its own.
    try { account = await accountOf(getStore(event), session); } catch { account = accountKey(session.sub); }
  }
  const picture = session ? auth.safePicture(session.picture) : "";
  // Another device of a deleted account: told once, so it forgets what it holds, and its cookie is cleared.
  if (deleted) {
    return {
      statusCode: 200,
      headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
      multiValueHeaders: { "Set-Cookie": [auth.clearSessionCookie(auth.isSecureRequest(event))] },
      body: JSON.stringify({ signedIn: false, accountDeleted: true, accounts: deleted.accounts || [], devices: deleted.devices || [] }),
    };
  }
  return {
    statusCode: 200,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
    body: JSON.stringify(session ? { signedIn: true, name: session.name, ...(picture ? { picture } : {}), account } : { signedIn: false }),
  };
};
