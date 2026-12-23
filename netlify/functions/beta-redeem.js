// POST /api/beta/redeem   { code }: a signed-in person claims a beta code and gets full Community access.
const auth = require("./lib/auth-session");
const gate = require("./lib/feature-gate");
const beta = require("./lib/beta-access");
const alpha = require("./lib/alpha-access");
const { accountOf } = require("./lib/community-account");
const { clientIp } = require("./lib/report-rate-limit");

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
  // Only an unrecognised code (404) keeps its try; past the hourly limit nothing is looked up.
async function limitedRedeem(event, session, code) {
  const store = gate.storeFor(event);
  if (!beta.normalizeCode(code)) return beta.redeem(store, session, code);
  const giveBack = await beta.takeTry(store, { account: await accountOf(store, session), ip: clientIp(event) });
  if (!giveBack) return { ok: false, status: 429, error: "Too many tries. Try again in an hour." };
  let result;
  try {
    result = await beta.redeem(store, session, code);
  } catch (error) {
    await giveBack();
    throw error;
  }
  if (result.status !== 404) await giveBack();
  return result;
}

// Signed-out callers get only this, so they cannot probe which codes exist.
  const session = await auth.sessionFromStore(event, () => gate.storeFor(event));
  if (!session) return reply(401, { error: "Sign in first." });
  let body;
  try { body = JSON.parse(event.body || "{}"); } catch { return reply(400, { error: "That beta link isn't valid." }); }
  try {
    const result = await limitedRedeem(event, session, body && body.code);
    if (result.ok) return withAlphaCookie(event, reply(200, { ok: true }));
    // An account that already holds beta access is let through the alpha gate too; every other refusal is not.
    if (result.member) return withAlphaCookie(event, reply(result.status, { error: result.error, member: true }));
    if (result.status === 429) {
      const wait = { "Retry-After": String(3600 - (Math.floor(Date.now() / 1000) % 3600)) };
      return { ...reply(429, { error: result.error }), headers: { ...JSON_HEADERS, ...wait } };
    }
    return reply(result.status, { error: result.error });
  } catch {
    return reply(503, { error: "Storage unavailable. Try again." });
  }
};
