// GET /api/auth/me — who is signed in on this device, for the Community screen. Never an error for
// an anonymous visitor.
const auth = require("./lib/auth-session");
const { openStore } = require("./lib/community-store");
const { accountKey, accountOf } = require("./lib/community-account");
const { describeNames, readAccountNames, saveProviderName } = require("./lib/community-username");

// Tests hand in a store of their own so nothing touches disk.
let storeOverride = null;
const getStore = (event) => storeOverride || openStore(event);
exports.setStore = (store) => { storeOverride = store; };

// The account and the names to show. A store failure falls back to the session's own account key and name rather
// than failing the endpoint, so the Community screen still knows who is signed in.
async function resolveIdentity(event, session) {
  let store;
  let account;
  try {
    // After a merge the account is the one this login was merged into.
    store = getStore(event);
    account = await accountOf(store, session);
  } catch {
    return { account: accountKey(session.sub), ...describeNames(session) };
  }
  try {
    const names = await readAccountNames(store, account);
    // A session that carries a real provider name but has no stored default yet (the sign-in's own write failed)
    // keeps it now. Best effort: the name shown does not depend on it.
    if (session.provided === true && !names.given) {
      try { await saveProviderName(store, account, session.name); names.given = session.name; } catch { /* retried on the next visit */ }
    }
    return { account, ...describeNames(session, names) };
  } catch {
    return { account, ...describeNames(session) };
  }
}

exports.handler = async (event) => {
  const session = auth.sessionFrom(event);
  const identity = session ? await resolveIdentity(event, session) : null;
  const picture = session ? auth.safePicture(session.picture) : "";
  return {
    statusCode: 200,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
    body: JSON.stringify(session ? { signedIn: true, name: identity.name, defaultName: identity.defaultName, custom: identity.custom, ...(picture ? { picture } : {}), account: identity.account } : { signedIn: false }),
  };
};
