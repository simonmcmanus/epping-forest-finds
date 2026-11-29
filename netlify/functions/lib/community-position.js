// Validation for a position sample: where a verifier stood when they said they were as close to a tree as
// they could get. Samples never score points and never count for consensus (spec/spec-community.md).
const { NEAR_METRES } = require("./community-points");
const { distanceMetres } = require("./community-consensus");

const MAX_ACCURACY_METRES = 30;
const ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;
const RESERVED_KEYS = new Set(["__proto__", "constructor", "prototype"]);

const validLat = (n) => typeof n === "number" && Number.isFinite(n) && n >= -90 && n <= 90;
const validLon = (n) => typeof n === "number" && Number.isFinite(n) && n >= -180 && n <= 180;

// Returns null when the sample is acceptable, otherwise a short reason.
function validatePosition(input) {
  if (!input || typeof input !== "object") return "position must be an object";
  if (typeof input.id !== "string" || !ID_PATTERN.test(input.id) || RESERVED_KEYS.has(input.id)) return "bad id";
  if (typeof input.deviceId !== "string" || !ID_PATTERN.test(input.deviceId) || RESERVED_KEYS.has(input.deviceId)) return "bad deviceId";
  const target = input.target;
  if (typeof target !== "string" || !target.trim() || target.length > 120 || target.includes("/") || RESERVED_KEYS.has(target)) return "bad target";
  if (!validLat(input.targetLat) || !validLon(input.targetLon)) return "bad target coordinates";
  if (!validLat(input.lat) || !validLon(input.lon)) return "bad coordinates";
  if (typeof input.accuracy !== "number" || !Number.isFinite(input.accuracy) || input.accuracy <= 0 || input.accuracy > MAX_ACCURACY_METRES) return "bad accuracy";
  if (distanceMetres(input.lat, input.lon, input.targetLat, input.targetLon) > NEAR_METRES) return "too far from the tree";
  return null;
}

module.exports = { validatePosition, MAX_ACCURACY_METRES };
