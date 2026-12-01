// GET /api/auth/me — who is signed in on this device, for the Community screen. Never an error for
// an anonymous visitor.
const auth = require("./lib/auth-session");
const { openStore } = require("./lib/community-store");
const { accountKey, accountOf } = require("./lib/community-account");
const { describeNames, readAccountNames, saveProviderName, strictReads, tidyProviderName } = require("./lib/community-username");

// Tests hand in a store of their own so nothing touches disk.
let storeOverride = null;
const getStore = (event) => storeOverride || openStore(event);
exports.setStore = (store) => { storeOverride = store; };

// The provider's name held by a session, or "". A session says so itself (`provided: true`); one made before display
// names existed has no `provided` flag, so a real name counts and the "Walker" stand-in does not. `provided: false`
// never counts. The name is tidied the same way a new sign-in's would be.
function providerNameOf(session) {
  const flag = session.provided;
  if (flag !== true && flag !== undefined) return "";
  if (typeof session.name !== "string" || session.name.includes("@") || (flag === undefined && session.name === "Walker")) return "";
  return tidyProviderName(session.name);
}

// The account and the names to show. Reads go through strict reads (the real store's plain `get` turns a storage error
// into "nothing there", which would show the wrong names or overwrite a stored default). When the account or its names
// cannot be read the answer is still 200, with the session's own account key and name and `namesUnavailable: true`, so
// the Community screen still knows who is signed in and can keep the names it already has. The flag is present only
// then.
async function resolveIdentity(event, session) {
  let store;
  let reads;
  let account;
  try {
    // After a merge the account is the one this login was merged into.
    store = getStore(event);
    reads = strictReads(store);
    account = await accountOf(reads, session);
  } catch {
    return { account: accountKey(session.sub), ...describeNames(session), namesUnavailable: true };
  }
  try {
    const names = await readAccountNames(reads, account);
    // A session that carries a real provider name but has no stored default yet keeps it now: the sign-in's own
    // write may have failed, or the session may predate display names. Only after the default was read and found
    // missing, so a stored one is never overwritten. Best effort: the name shown does not depend on it.
    const given = !names.given && providerNameOf(session);
    if (given) {
      try { await saveProviderName(store, account, given); names.given = given; } catch { /* retried on the next visit */ }
    }
    return { account, ...describeNames(session, names) };
  } catch {
    return { account, ...describeNames(session), namesUnavailable: true };
  }
}

exports.handler = async (event) => {
  const session = auth.sessionFrom(event);
  const identity = session ? await resolveIdentity(event, session) : null;
  const picture = session ? auth.safePicture(session.picture) : "";
  return {
    statusCode: 200,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
    body: JSON.stringify(session ? { signedIn: true, name: identity.name, defaultName: identity.defaultName, custom: identity.custom, ...(identity.namesUnavailable ? { namesUnavailable: true } : {}), ...(picture ? { picture } : {}), account: identity.account } : { signedIn: false }),
  };
};
