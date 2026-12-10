// A device id is the only secret guarding a contributor's own log (GET community-overlay?me=<id>&list=1)
// and their erasure request, so it must have the entropy clients actually mint (communityRandomId in
// js/community.js: 24 base-36 characters). Every place a device id enters or is used as a read key
// validates it here, so a guessable short id is refused everywhere alike.
const DEVICE_ID_MIN = 24;
const DEVICE_ID_MAX = 64;
const DEVICE_ID_RE = new RegExp(`^[A-Za-z0-9_-]{${DEVICE_ID_MIN},${DEVICE_ID_MAX}}$`);

function isDeviceId(value) {
  return typeof value === "string" && DEVICE_ID_RE.test(value);
}

module.exports = { DEVICE_ID_MIN, DEVICE_ID_MAX, DEVICE_ID_RE, isDeviceId };
