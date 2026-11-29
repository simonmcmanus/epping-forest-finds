// POST /api/community/position — store one accurate position sample for a tree, from someone who verified it
// from close by and said they were as close as they could get. One latest sample per device per tree.
// Samples never score points and never count for consensus, the overlay or existing reports.
const { openStore } = require("./lib/community-store");
const { validatePosition } = require("./lib/community-position");
const { checkRateLimit, configuredCommunityLimits, clientIp } = require("./lib/report-rate-limit");

const MAX_BODY_BYTES = 4096;

function respond(statusCode, body) {
  return {
    statusCode,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
    body: JSON.stringify(body),
  };
}

// Tests swap the store so nothing lands on disk.
let storeOverride = null;
exports.setStore = (store) => { storeOverride = store; };

exports.handler = async (event) => {
  if (event.httpMethod !== "POST") return respond(405, { error: "POST only" });
  const raw = event.isBase64Encoded ? Buffer.from(event.body || "", "base64").toString("utf8") : (event.body || "");
  if (raw.length > MAX_BODY_BYTES) return respond(413, { error: "Position too large" });
  let input;
  try { input = JSON.parse(raw); } catch { return respond(400, { error: "Invalid JSON" }); }
  if (!input || typeof input !== "object") return respond(400, { error: "Invalid position" });

  const sample = {
    id: input.id,
    deviceId: input.deviceId,
    target: input.target,
    targetLat: input.targetLat,
    targetLon: input.targetLon,
    lat: input.lat,
    lon: input.lon,
    accuracy: input.accuracy,
  };
  const problem = validatePosition(sample);
  if (problem) return respond(400, { error: problem });

  const store = storeOverride || openStore(event);
  const limited = await checkRateLimit(store, { ip: clientIp(event), deviceId: sample.deviceId, account: "", limits: configuredCommunityLimits(), key: "community-position-rate" });
  if (!limited.ok) {
    const refused = respond(429, { error: "Too many positions right now. Please try again in a little while." });
    refused.headers["Retry-After"] = String(limited.retryAfter);
    return refused;
  }
  await store.put(`positions/${sample.deviceId}/${sample.target}`, { ...sample, ts: Date.now() });
  return respond(200, { ok: true });
};
