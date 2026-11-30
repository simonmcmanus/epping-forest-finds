// Moderation records (spec-community.md, "Beta trust"): a person can void reports, and unvoid them again,
// without ever editing or deleting a report. Trust stays derived: every rebuild reads the reports and these
// records and recomputes the overlay and scores from scratch, so voiding takes effect at the next rebuild.
//
// One record per batch: `moderation/<batchId>` = { batchId, action: "void"|"unvoid", reportIds, at, note? }.
// A report is voided when the latest action that names it (by `at`, ties broken by batchId) is "void".
// Written only by the owner-run script scripts/moderate-reports.js; nothing deployed writes them.
const { mapLimit } = require("./map-limit");

const PREFIX = "moderation/";
const ACTIONS = new Set(["void", "unvoid"]);
const ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;
const RESERVED_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const MAX_REPORTS_PER_BATCH = 1000;
const NOTE_MAX = 500;

const validId = (id) => typeof id === "string" && ID_PATTERN.test(id) && !RESERVED_KEYS.has(id);
const moderationKey = (batchId) => `${PREFIX}${batchId}`;

// Returns null when the batch is acceptable, otherwise a short reason.
function validateBatch(batch) {
  if (!batch || typeof batch !== "object") return "a moderation batch must be an object";
  if (!validId(batch.batchId)) return "bad batch id";
  if (!ACTIONS.has(batch.action)) return "action must be void or unvoid";
  if (!Array.isArray(batch.reportIds) || !batch.reportIds.length) return "at least one report id is needed";
  if (batch.reportIds.length > MAX_REPORTS_PER_BATCH) return `at most ${MAX_REPORTS_PER_BATCH} report ids per batch`;
  const bad = batch.reportIds.find((id) => !validId(id));
  if (bad !== undefined) return `bad report id: ${String(bad).slice(0, 80)}`;
  if (!Number.isFinite(batch.at)) return "bad time";
  if (batch.note !== undefined && typeof batch.note !== "string") return "bad note";
  return null;
}

// Pure: the set of report ids voided by these records.
function voidedIdsFrom(records) {
  const ordered = (records || [])
    .filter((record) => !validateBatch(record))
    .sort((a, b) => a.at - b.at || String(a.batchId).localeCompare(String(b.batchId)));
  const voided = new Set();
  for (const record of ordered) {
    for (const id of record.reportIds) {
      if (record.action === "void") voided.add(id); else voided.delete(id);
    }
  }
  return voided;
}

// Writes one batch. Refuses a batch id that is already used, so a record is never silently replaced.
async function writeModerationBatch(store, { batchId, action, reportIds, at = Date.now(), note } = {}) {
  const ids = Array.isArray(reportIds) ? [...new Set(reportIds)] : reportIds;
  const record = { batchId, action, reportIds: ids, at, ...(note ? { note: String(note).slice(0, NOTE_MAX) } : {}) };
  const problem = validateBatch(record);
  if (problem) throw new Error(problem);
  const key = moderationKey(batchId);
  const existing = store.getStrict ? await store.getStrict(key) : await store.get(key);
  if (existing) throw new Error(`batch id ${batchId} is already used`);
  await store.put(key, record);
  return record;
}

// Every moderation record. A listing failure throws: publishing a snapshot without the records would put
// voided reports back into the overlay and scores, so the caller keeps its previous snapshot instead.
async function loadModerationRecords(store) {
  const keys = await store.list(PREFIX);
  const records = await mapLimit(keys, 25, (key) => store.get(key));
  return records.filter(Boolean);
}

async function loadVoidedIds(store) {
  return voidedIdsFrom(await loadModerationRecords(store));
}

module.exports = { writeModerationBatch, loadVoidedIds, loadModerationRecords, voidedIdsFrom, validateBatch, moderationKey, MAX_REPORTS_PER_BATCH };
