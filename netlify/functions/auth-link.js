// POST /api/auth/link {deviceId} — add this device to the signed-in account, so its reports count
// towards the account's score and log.
const auth = require("./lib/auth-session");
const { openStore } = require("./lib/community-store");
const { accountOf, linkDevice } = require("./lib/community-account");

const { isDeviceId } = require("./lib/device-id");

// Tests hand in a store of their own so nothing touches disk.
let storeOverride = null;
const getStore = (event) => storeOverride || openStore(event);
exports.setStore = (store) => { storeOverride = store; };

function respond(statusCode, body) {
  return { statusCode, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }, body: JSON.stringify(body) };
}

exports.handler = async (event) => {
  if (event.httpMethod !== "POST") return respond(405, { error: "POST only" });
  // A revoked native token, or a store that cannot be read, is signed out (fail closed).
  const session = await auth.sessionFromStore(event, () => getStore(event));
  if (!session) return respond(401, { error: "Sign in first." });
  let input;
  try { input = JSON.parse(event.body || "{}"); } catch { return respond(400, { error: "Invalid JSON" }); }
  if (!input || typeof input !== "object") return respond(400, { error: "Invalid device id" });
  if (!isDeviceId(input.deviceId)) return respond(400, { error: "Invalid device id" });
  const store = getStore(event);
  const result = await linkDevice(store, await accountOf(store, session), input.deviceId);
  if (!result.ok) return respond(result.status, { error: result.error });
  return respond(200, { ok: true });
};
