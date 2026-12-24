// GET /api/features   whether this signed-in person is a beta member: { community: boolean, unsure?: true }
// Community is for beta members only (lib/beta-access.js); the app has no other way to learn that it is one.
// Read-only. Fail closed: any session or storage error answers false, so a broken store can never switch
// Community on. That false carries unsure: true, so the app never tells a member they are outside the beta.
const auth = require("./lib/auth-session");
const gate = require("./lib/feature-gate");
const { betaMember } = require("./lib/beta-access");

const JSON_HEADERS = { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" };
const reply = (statusCode, body) => ({ statusCode, headers: JSON_HEADERS, body: JSON.stringify(body) });

exports.setStore = gate.setStore;

exports.handler = async (event) => {
  if (event.httpMethod !== "GET") return reply(405, { error: "Method not allowed" });
  try {
    const store = gate.storeFor(event);
    const strict = { strict: true };
    const session = await auth.sessionFromStore(event, store, Date.now(), strict);
    return reply(200, { community: await betaMember(store, session, strict) });
  } catch {
    return reply(200, { community: false, unsure: true });
  }
};
