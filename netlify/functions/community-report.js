// POST /api/community/report — store one community report (tree or place verification).
// Idempotent on the client-generated report id, so an outbox retry never double-counts.
const { openStore, putIfNew, updateKey, MINE_LOG_MAX, readLatest } = require("./lib/community-store");
const { validateReport } = require("./lib/community-consensus");
const { checkRateLimit, configuredCommunityLimits, configuredCommunityDailyLimits, clientIp, dailyKeyHash } = require("./lib/report-rate-limit");
const { parsePhoto, savePhoto, PRIVATE_TREE_PHOTOS, deletePhoto } = require("./lib/report-photo");
const { deviceDeleted, deletedDeviceBody, DELETED_DEVICE_STATUS } = require("./lib/deleted-devices");

// Large enough for one tag photo (base64 of REPORT_PHOTO_MAX_BYTES plus its JSON wrapper); a report
// without a photo is a few hundred bytes.
const MAX_BODY_BYTES = 5 * 1024 * 1024;
const MINE_RETRY_AFTER_SECONDS = 30;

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

// null and "" mean "not given" (Number(null) is 0, a point in the Atlantic), so they stay missing.
const given = (v) => (v == null || v === "" ? undefined : Number(v));

// Per-device index so a contributor can read their own log back without scanning the ledger.
// A MOVED correction is judged against the spot it claims, so its own record keeps that spot and the fix.
// Built from the stored report and deduped by id, so a retry after a crash between the create and this
// update repairs the log without adding a second entry. Only the report's own device is ever written.
async function ensureMine(store, stored, deviceId) {
  if (!stored || stored.deviceId !== deviceId) return;
  const movedFields = ["MOVED", "MOVED_CONFIRMED", "VERIFIED_OFFSET"].includes(stored.status) ? { newLat: stored.newLat, newLon: stored.newLon, accuracy: stored.accuracy } : {};
  const entry = { id: stored.id, kind: stored.kind, target: stored.target, status: stored.status, ts: stored.ts, lat: stored.lat, lon: stored.lon, targetLat: stored.targetLat, targetLon: stored.targetLon, tagNumber: stored.tagNumber, ...movedFields };
  await updateKey(store, `mine/${deviceId}`, (current) => {
    const mine = Array.isArray(current) ? current : [];
    if (!mine.some((m) => m && m.id === stored.id)) mine.push(entry);
    return mine.slice(-MINE_LOG_MAX);
  });
}

// Writes the log entry for a report that is already stored. Returns null once it is there, else the answer to
// give: a retryable 503, so the outbox keeps the item and the resend's duplicate path adds the entry. `saved`
// and `ts` tell the app the server has the report, so giving up on the resends does not mark it failed.
async function logForDevice(store, stored, deviceId) {
  try {
    await ensureMine(store, stored, deviceId);
    return null;
  } catch {
    // Without the error: its message holds the device id.
    console.warn("[community] report not added to its device's list, a resend was asked for");
    const retry = respond(503, { error: "Your report is saved, but it isn't in your list yet.", saved: true, ts: stored.ts });
    retry.headers["Retry-After"] = String(MINE_RETRY_AFTER_SECONDS);
    return retry;
  }
}

// Today's count documents, one per scope: the device, its linked account and the (hashed) client IP.
// An empty account or IP has no key, so it is skipped rather than pooling every unknown caller.
function dailyCaps(event, deviceId, link) {
  const day = new Date().toISOString().slice(0, 10);
  const limits = configuredCommunityDailyLimits();
  const ip = clientIp(event);
  const account = link && link.account ? String(link.account) : "";
  const caps = [{ key: `devices/${deviceId}-${day}`, max: limits.perDevice }];
  if (account) caps.push({ key: `accounts/${dailyKeyHash(account)}-${day}`, max: limits.perAccount });
  if (ip) caps.push({ key: `ips/${dailyKeyHash(ip)}-${day}`, max: limits.perIp });
  return caps;
}

exports.handler = async (event) => {
  if (event.httpMethod !== "POST") return respond(405, { error: "POST only" });
  const raw = event.isBase64Encoded ? Buffer.from(event.body || "", "base64").toString("utf8") : (event.body || "");
  if (raw.length > MAX_BODY_BYTES) return respond(413, { error: "Report too large" });
  let input;
  try { input = JSON.parse(raw); } catch { return respond(400, { error: "Invalid JSON" }); }
  if (!input || typeof input !== "object") return respond(400, { error: "Invalid report" });

  const report = {
    id: input.id,
    deviceId: input.deviceId,
    kind: input.kind,
    // A new tree or place is identified by its tag or position, never by a target (the app sends none), so one sent
    // anyway is dropped: it would otherwise be stored as unchecked free text and could split one tree's rewards
    // by what it said. Any other target is checked by validateReport (at most 120 after the "tree:" or "place:"); the cut here only
    // stops an oversized one being read as far as that check.
    target: input.status === "NEW_TREE" || input.status === "NEW_PLACE" ? undefined : typeof input.target === "string" ? input.target.slice(0, 200) : input.target,
    status: input.status,
    targetLat: given(input.targetLat),
    targetLon: given(input.targetLon),
    lat: given(input.lat),
    lon: given(input.lon),
    tagNumber: typeof input.tagNumber === "string" || typeof input.tagNumber === "number" ? String(input.tagNumber).trim().slice(0, 20) : undefined,
    // A boolean must not become 0 or 1, so it is passed on unconverted for validateReport to refuse.
    accuracy: typeof input.accuracy === "boolean" ? input.accuracy : given(input.accuracy),
    newLat: given(input.newLat),
    newLon: given(input.newLon),
    adventure: input.adventure === true,
    note: typeof input.note === "string" ? input.note.slice(0, 500) : undefined,
    ts: Date.now(),
  };
  const problem = validateReport(report);
  if (problem) return respond(400, { error: problem });
  let photo;
  try { photo = parsePhoto(input.photo); } catch (error) { return respond(400, { error: error.message }); }

  const store = storeOverride || openStore(event);
  const key = `reports/${report.id}`;
  const unsaved = () => respond(503, { error: "Could not save the report. Please try again." });
  const refuseDeleted = () => respond(DELETED_DEVICE_STATUS, deletedDeviceBody());
  try {
    if (await deviceDeleted(store, report.deviceId)) return refuseDeleted();
  } catch { return unsaved(); }
  const existing = await store.get(key);
  if (existing) {
    return (await logForDevice(store, existing, report.deviceId)) || respond(200, { ok: true, duplicate: true, ts: existing.ts });
  }

  // Cheap daily caps (device, account, IP), each a small count document so we never list every report. The check
  // is a cheap early refusal and runs before the hourly counters are touched, so a refused request burns no hourly
  // allowance; the authoritative count is incremented after the report is stored.
  const link = await store.get(`devicelink/${report.deviceId}`);
  const caps = dailyCaps(event, report.deviceId, link);
  for (const { key: capKey, max } of caps) {
    const day = (await store.get(capKey)) || { n: 0 };
    if (day.n >= max) {
      const now = new Date();
      const refused = respond(429, { error: "Too many reports today" });
      refused.headers["Retry-After"] = String(Math.max(1, Math.ceil((Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1) - now.getTime()) / 1000)));
      return refused;
    }
  }

  // The device id is chosen by the caller, so it cannot prove a second report is from a second person.
  // Cap what one network and the whole site can add per hour, so fresh ids cannot be minted without
  // limit to confirm, question or farm points (lib/report-rate-limit.js).
  const limited = await checkRateLimit(store, { ip: clientIp(event), deviceId: report.deviceId, account: link && link.account ? link.account : "", limits: configuredCommunityLimits(), key: "community-report-rate" });
  if (!limited.ok && limited.unavailable) {
    const unavailable = respond(503, { error: "Reports cannot be accepted right now. Please try again in a little while." });
    unavailable.headers["Retry-After"] = String(limited.retryAfter);
    return unavailable;
  }
  if (!limited.ok) {
    const refused = respond(429, { error: "Too many reports right now. Please try again in a little while." });
    refused.headers["Retry-After"] = String(limited.retryAfter);
    return refused;
  }

  // The photo of the tree tag is kept for the review. It is stored privately and never published: a tree
  // report is not a public issue (spec/spec-community.md). Saved after the duplicate check, so a retry
  // does not store a second copy; a storage failure is a 503, so the outbox sends the report again.
  if (photo) {
    try { report.photoId = await savePhoto(event, photo, { namespace: PRIVATE_TREE_PHOTOS }); } catch { return respond(503, { error: "Could not save the photo. Please try again." }); }
  }
  // The authoritative duplicate check is the conditional create: of two concurrent requests for one id,
  // only one creates the report and counts it. The other gives its photo back and answers as a duplicate.
  let created;
  try { created = await putIfNew(store, key, report); } catch {
    // The photo goes only when the ledger can be read and no stored report uses it; the retry saves it again.
    if (report.photoId) {
      try {
        const found = await readLatest(store, key);
        if (!found || found.photoId !== report.photoId) await deletePhoto(event, report.photoId);
      } catch { /* an unreferenced private photo at worst */ }
    }
    return respond(503, { error: "Could not save the report. Please try again." });
  }
  if (!created) {
    // Read as missing above, so re-read from the latest.
    const found = await readLatest(store, key).catch(() => null);
    // The photo goes only when the stored report is seen not to use it: the store client retries a write whose answer
    // was lost, and that retry is refused by this request's own report. Best effort: a kept or failed cleanup only
    // leaves an unreferenced private photo.
    if (report.photoId && found && found.photoId !== report.photoId) await deletePhoto(event, report.photoId).catch(() => {});
    const stored = found || report;
    return (await logForDevice(store, stored, report.deviceId)) || respond(200, { ok: true, duplicate: true, ts: stored.ts });
  }
  // A deletion that began while this request ran may have listed the reports before this one was there.
  let goneMeanwhile;
  try { goneMeanwhile = await deviceDeleted(store, report.deviceId); } catch { goneMeanwhile = false; }
  if (goneMeanwhile) {
    if (report.photoId) await deletePhoto(event, report.photoId).catch(() => {});
    await store.delete(key);
    return refuseDeleted();
  }
  // The report is saved from here on. A daily count that cannot be updated is logged and the answer stays 200.
  // A missing log entry can only be restored by the same id arriving again (the duplicate paths above), and a
  // 200 would make the outbox drop it, so that failure asks for a resend. The counts are updated first, once.
  // The console line names only the scope: the key, and so the error, holds the device id.
  for (const { key: capKey } of caps) {
    try {
      await updateKey(store, capKey, (current) => ({ n: ((current && current.n) || 0) + 1 }));
    } catch {
      console.warn(`[community] daily count not saved (${capKey.split("/")[0]})`);
    }
  }
  const retry = await logForDevice(store, report, report.deviceId);
  if (retry) return retry;
  // The server's own time, taken after the report is stored, so the app can tell whether a snapshot includes it
  // without trusting the phone's clock. `ts` (taken at the start of the request) stays the report's time for the
  // rules; a rebuild that ran in between would otherwise make a not-yet-stored report look already counted.
  return respond(200, { ok: true, ts: report.ts, storedAt: Date.now() });
};
