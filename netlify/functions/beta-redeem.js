// POST /api/beta/redeem   { code }: a signed-in person claims a beta code and gets full Community access.
const auth = require("./lib/auth-session");
const gate = require("./lib/feature-gate");
const beta = require("./lib/beta-access");
const alpha = require("./lib/alpha-access");

const JSON_HEADERS = { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" };
const reply = (statusCode, body) => ({ statusCode, headers: JSON_HEADERS, body: JSON.stringify(body) });

// A redeemed beta code is a second way to receive the alpha cookie (spec-alpha-access.md 3.3). Nothing is added
// when no secret is configured, because the gate is then off.
function withAlphaCookie(event, response) {
  const cookie = alpha.cookieFor(auth.isSecureRequest(event));
  return cookie ? { ...response, multiValueHeaders: { "Set-Cookie": [cookie] } } : response;
}

exports.setStore = gate.setStore;

exports.handler = async (event) => {
  if (event.httpMethod !== "POST") return reply(405, { error: "Method not allowed" });
  // Signed-out callers get only this, so they cannot probe which codes exist.
  const session = await auth.sessionFromStore(event, () => gate.storeFor(event));
  if (!session) return reply(401, { error: "Sign in first." });
  let body;
  try { body = JSON.parse(event.body || "{}"); } catch { return reply(400, { error: "That beta link isn't valid." }); }
  try {
    const result = await beta.redeem(gate.storeFor(event), session, body && body.code);
    if (result.ok) return withAlphaCookie(event, reply(200, { ok: true }));
    // An account that already holds beta access is let through the alpha gate too; every other refusal is not.
    if (result.member) return withAlphaCookie(event, reply(result.status, { error: result.error, member: true }));
    return reply(result.status, { error: result.error });
  } catch {
    return reply(503, { error: "Storage unavailable. Try again." });
  }
};
