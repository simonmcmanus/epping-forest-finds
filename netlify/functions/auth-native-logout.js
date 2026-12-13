// POST /api/auth/native-logout (Authorization: Bearer) — revoke this app's token until it would have expired anyway.
// Provider-side logout stays web only; the app also discards the token locally.
const auth = require("./lib/auth-session");
const { openStore } = require("./lib/community-store");

let storeOverride = null;
const getStore = (event) => storeOverride || openStore(event);
exports.setStore = (store) => { storeOverride = store; };

const reply = (statusCode, body) => ({ statusCode, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }, body: JSON.stringify(body) });

exports.handler = async (event) => {
  if (event.httpMethod !== "POST") return reply(405, { error: "POST only" });
  const session = auth.sessionFrom({ headers: { authorization: auth.header(event, "authorization") } });
  if (!session || session.kind !== auth.NATIVE_KIND) return reply(401, { error: "Sign in first." });
  try {
    await getStore(event).put(auth.revokedKey(session.jti), { exp: session.exp });
  } catch {
    return reply(503, { error: "Storage unavailable. Try again." });
  }
  return reply(200, { ok: true });
};
