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
  const session = await auth.sessionFromStore(event, () => getStore(event));
  let account = "";
  if (session) {
    // After a merge the account is the one this login was merged into; a store failure falls back to its own.
    try { account = await accountOf(getStore(event), session); } catch { account = accountKey(session.sub); }
  }
  const picture = session ? auth.safePicture(session.picture) : "";
  return {
    statusCode: 200,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
    body: JSON.stringify(session ? { signedIn: true, name: session.name, ...(picture ? { picture } : {}), account } : { signedIn: false }),
  };
};
