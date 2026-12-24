// What is left of a deleted device id: `deleted-device/<hash>` = { at, exp }. An upload queued on a phone or in
// another tab can arrive long after its account was deleted, and the report endpoints are anonymous, so every endpoint
// that stores by device id refuses one with this record. Only a hash of the id is kept, and ids are never reused.
const crypto = require("crypto");
const { readLatest } = require("./community-store");

const PREFIX = "deleted-device/";
// The outbox has no age limit on what has never reached the server, so this is long rather than tight.
const DELETED_DEVICE_MS = 365 * 24 * 60 * 60 * 1000;

// The app computes the same hash (communityDeviceHash, js/community.js) to tell which of its ids were deleted.
const deviceHash = (deviceId) => crypto.createHash("sha256").update(`ff-device:${deviceId}`).digest("hex").slice(0, 32);
const tombstoneKey = (deviceId) => `${PREFIX}${deviceHash(deviceId)}`;

async function writeDeviceTombstones(store, deviceIds, at = Date.now()) {
  for (const id of deviceIds) await store.put(tombstoneKey(id), { at, exp: at + DELETED_DEVICE_MS });
}

// Throws when it cannot be read: a caller must answer "try again", never accept the write.
const deviceDeleted = async (store, deviceId) => Boolean(await readLatest(store, tombstoneKey(deviceId)));

// 410 with `deviceDeleted` tells the app to discard what it was sending and not to try again.
const DELETED_DEVICE_STATUS = 410;
const deletedDeviceBody = () => ({ error: "That wasn't sent. Please send it again.", deviceDeleted: true });

module.exports = { PREFIX, DELETED_DEVICE_MS, DELETED_DEVICE_STATUS, deletedDeviceBody, deviceHash, writeDeviceTombstones, deviceDeleted };
