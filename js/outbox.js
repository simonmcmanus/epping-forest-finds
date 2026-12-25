// Offline outbox: reports and feedback that could not be sent are kept in IndexedDB (photos make
// them too big for localStorage) and re-sent when the connection returns. Each item carries a
// client-generated id the server already uses to de-duplicate, so a retry can never double-post.
// Fires "outbox:change" ({pending, ids}) and "outbox:sent" ({item, ok, response, saved?}) on window. `saved`
// ({ts}) is set on a refused item the server has said it already holds. An item refused because its device's account
// was deleted is dropped with everything else queued for that device, and fires only "outbox:device-deleted" ({deviceId}).
const OUTBOX_DB = "ff-outbox";
const OUTBOX_STORE = "items";
const OUTBOX_MAX_ITEMS = 50;
const OUTBOX_BACKOFF_MS = [5000, 30000, 120000, 600000];
// A server refusal (5xx, 408, 429) is retried with backoff, but not forever: an item is given up after
// OUTBOX_MAX_ATTEMPTS refused attempts, or OUTBOX_MAX_AGE_MS after its first refusal, whichever comes first.
// A 429 that says when to come back (Retry-After, in whole seconds) is the exception to the backoff: the item
// waits until then (nextAttemptAt, stored with it so a reload keeps the wait), the refusal is not counted as an
// attempt, and only the age window bounds it.
const OUTBOX_MAX_ATTEMPTS = 10;
const OUTBOX_MAX_AGE_MS = 72 * 60 * 60 * 1000;
const OUTBOX_REQUEST_TIMEOUT_MS = 15000;
// A report carrying a photo is far bigger, so it has longer to upload, and it is sent in a queue of its own:
// however slowly it crawls, the reports without a photo still go.
const OUTBOX_PHOTO_TIMEOUT_MS = 60000;

const outboxMemory = []; // fallback when IndexedDB is unavailable (private window etc.)
// Items held only in outboxMemory are mirrored to localStorage (small payloads only: a photo does not fit)
// so a reload or an app kill does not lose them. When even that fails, outboxIsDurable() says so and the
// screens must not promise delivery after the app is closed.
const OUTBOX_FALLBACK_KEY = "ff-outbox-fallback-v1";
const OUTBOX_FALLBACK_MAX_CHARS = 400 * 1024;
let outboxDurable = true;
let outboxDbPromise = null;
// Each queue's own state. flushAgain: something was added (or a flush asked for) while it was already running.
const outboxLanes = {
  plain: { flushing: false, flushAgain: false, failures: 0 },
  photo: { flushing: false, flushAgain: false, failures: 0 },
};
let outboxRetryTimer = null;
let outboxRetryAt = 0;
let outboxRevisionCounter = 0;

function outboxFallbackSave() {
  try {
    if (!outboxMemory.length) { localStorage.removeItem(OUTBOX_FALLBACK_KEY); return true; }
    const text = JSON.stringify(outboxMemory);
    if (text.length > OUTBOX_FALLBACK_MAX_CHARS) return false;
    localStorage.setItem(OUTBOX_FALLBACK_KEY, text);
    return true;
  } catch { return false; }
}

function outboxFallbackRestore() {
  try {
    const saved = JSON.parse(localStorage.getItem(OUTBOX_FALLBACK_KEY));
    if (!Array.isArray(saved)) return;
    for (const item of saved) {
      if (item && item.id && item.url && !outboxMemory.some((m) => m.id === item.id)) outboxMemory.push(item);
    }
  } catch {}
}

// False when something queued would be lost if the app were closed now.
function outboxIsDurable() { return outboxDurable; }

function outboxOpen() {
  if (outboxDbPromise) return outboxDbPromise;
  outboxDbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(OUTBOX_DB, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(OUTBOX_STORE, { keyPath: "id" });
      req.onsuccess = () => resolve(req.result);
      req.onblocked = () => resolve(null);
      req.onerror = () => resolve(null);
    } catch { resolve(null); }
  });
  return outboxDbPromise;
}

async function outboxTx(mode, run) {
  const db = await outboxOpen();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(OUTBOX_STORE, mode);
      const result = run(tx.objectStore(OUTBOX_STORE));
      tx.oncomplete = () => resolve(result.result !== undefined ? result.result : true);
      tx.onerror = tx.onabort = () => resolve(null);
    } catch { resolve(null); }
  });
}

// True when `stored` is the very entry that was sent. Every outboxAdd stamps a unique revision, so a
// re-add of the same id during an in-flight send is told apart even within one millisecond; entries stored
// before revisions existed fall back to createdAt.
function outboxSameEntry(stored, sent) {
  if (!stored || !sent) return false;
  if (stored.revision || sent.revision) return stored.revision === sent.revision;
  return stored.createdAt === sent.createdAt;
}

// Reads the stored entry and, in the same readwrite transaction, lets `act` change it only when it is still
// the sent one. Resolves "done" when the entry was acted on, "replaced" when the id holds a different entry,
// "gone" when no entry has that id, and null when the transaction did not complete (or IndexedDB is unavailable).
async function outboxIfUnchanged(sent, act) {
  const outcome = { result: "gone" };
  const done = await outboxTx("readwrite", (store) => {
    const req = store.get(sent.id);
    req.onsuccess = () => {
      if (!req.result) return;
      if (outboxSameEntry(req.result, sent)) { act(store); outcome.result = "done"; } else outcome.result = "replaced";
    };
    return outcome;
  });
  return done === null ? null : outcome.result;
}

// Acts on the sent item in IndexedDB and in the memory fallback, and says what became of it:
// "done" (acted on), "replaced" (a newer same-id entry is queued), "gone" (nothing is queued under that id any
// more, e.g. another tab sent it) or "failed" (the write did not complete, so the entry is still stored).
async function outboxResolve(sent, act, actMemory) {
  const stored = await outboxIfUnchanged(sent, act);
  const at = outboxMemory.findIndex((m) => m.id === sent.id);
  let memory = "gone";
  if (at >= 0) {
    if (outboxSameEntry(outboxMemory[at], sent)) { actMemory(at); outboxDurable = outboxFallbackSave(); memory = "done"; } else memory = "replaced";
  }
  if (stored === "done" || memory === "done") return "done";
  if (stored === "replaced" || memory === "replaced") return "replaced";
  if (stored === null && (await outboxOpen())) return "failed";
  return "gone";
}

async function outboxList() {
  const stored = await outboxTx("readonly", (store) => store.getAll());
  return (Array.isArray(stored) ? stored : []).concat(outboxMemory).sort((a, b) => a.createdAt - b.createdAt);
}

async function outboxNotify() {
  const queued = await outboxList();
  window.dispatchEvent(new CustomEvent("outbox:change", { detail: { pending: queued.length, ids: queued.map((item) => item.id) } }));
}

// item: { id, url, payload }. Re-adding an id replaces it (a retried form stays one entry).
async function outboxAdd(item) {
  const entry = { id: item.id, url: item.url, payload: item.payload, createdAt: Date.now(), revision: `${Date.now()}-${++outboxRevisionCounter}-${Math.random().toString(36).slice(2)}` };
  const ok = await outboxTx("readwrite", (store) => store.put(entry));
  if (!ok) {
    const at = outboxMemory.findIndex((m) => m.id === entry.id);
    if (at >= 0) outboxMemory.splice(at, 1);
    outboxMemory.push(entry);
    if (outboxMemory.length > OUTBOX_MAX_ITEMS) outboxMemory.shift();
    outboxDurable = outboxFallbackSave();
  }
  await outboxNotify();
  return entry;
}

// Removes the entry only if it is still the one that was sent: an outboxAdd of the same id while the send
// was in flight holds a newer payload that must stay queued. Returns "done", "replaced", "gone" or "failed".
function outboxRemove(sent) {
  return outboxResolve(sent, (store) => store.delete(sent.id), (at) => outboxMemory.splice(at, 1));
}

// What a refusal says the server already holds: {ts}, its time there, or null.
function outboxSavedBy(body) {
  return body && body.saved === true ? { ts: Number(body.ts) || 0 } : null;
}

// Counts a refused attempt on the queued item (its attempt count, and when it was first refused). Returns
// { state, updated }: state is as for outboxRemove, and a newer same-id add is left untouched and uncounted
// (the refusal belongs to the old payload).
// Network errors are not counted: they never reached the server.
async function outboxRecordRefusal(item, retryAfterMs, saved) {
  const now = Date.now();
  const updated = { ...item, attempts: (item.attempts || 0) + (retryAfterMs ? 0 : 1), firstAttemptAt: item.firstAttemptAt || now };
  if (saved) updated.saved = saved; // kept: a later refusal for another reason does not unsay it
  if (retryAfterMs) {
    // Never wait past the end of the age window: the attempt made then is the one that gives the item up.
    updated.nextAttemptAt = now + Math.min(retryAfterMs, Math.max(updated.firstAttemptAt + OUTBOX_MAX_AGE_MS - now, 1000));
  } else delete updated.nextAttemptAt;
  const state = await outboxResolve(item, (store) => store.put(updated), (at) => { outboxMemory[at] = updated; });
  return { state, updated };
}

// Seconds from a Retry-After header as milliseconds, or 0 when it is missing or not a positive whole number.
function outboxRetryAfterMs(response) {
  const value = response && response.headers && typeof response.headers.get === "function" ? response.headers.get("Retry-After") : null;
  if (typeof value !== "string" || !/^\s*\d+\s*$/.test(value)) return 0;
  const seconds = parseInt(value, 10);
  return seconds > 0 ? seconds * 1000 : 0;
}

function outboxScheduleRetry(failures, delayOverride) {
  const delay = delayOverride || OUTBOX_BACKOFF_MS[Math.min(failures, OUTBOX_BACKOFF_MS.length) - 1] || OUTBOX_BACKOFF_MS[0];
  const at = Date.now() + delay;
  // A timer already waiting for a sooner moment stands; a later one (a long Retry-After) is replaced.
  if (outboxRetryTimer) {
    if (outboxRetryAt <= at) return;
    clearTimeout(outboxRetryTimer);
  }
  outboxRetryAt = at;
  outboxRetryTimer = setTimeout(() => { outboxRetryTimer = null; outboxFlush(); }, delay);
}

// Account deletion holds the queue, so nothing is sent while the server is removing it and what was queued for it
// can be dropped before it is ever sent. The hold is shared with every tab through localStorage, as the time the
// request should have ended by. When nobody can say whether the account was deleted it stays, over reloads too, until
// the account check answers (outboxConfirmHold).
const OUTBOX_HOLD_KEY = "ff-outbox-hold-v1";
const OUTBOX_HOLD_MS = 3 * 60 * 1000;
let outboxHeld = false; // this tab's own hold, which stands where storage is blocked
let outboxUnconfirmed = false;

// The time the stored hold's request should have ended by (0: it has, outcome unknown), or null when there is none.
function outboxStoredHold() {
  try {
    const value = localStorage.getItem(OUTBOX_HOLD_KEY);
    return value === null ? null : Number(value) || 0;
  } catch { return null; }
}

function outboxStoreHold(value) {
  try {
    if (value === null) localStorage.removeItem(OUTBOX_HOLD_KEY);
    else localStorage.setItem(OUTBOX_HOLD_KEY, String(value));
  } catch {}
}

const outboxIsHeld = () => outboxHeld || outboxStoredHold() !== null;

// Waits for a send of this tab's already under way (each request has its own timeout).
async function outboxHold() {
  outboxHeld = true;
  outboxUnconfirmed = false;
  outboxStoreHold(Date.now() + OUTBOX_HOLD_MS);
  while (Object.values(outboxLanes).some((lane) => lane.flushing)) await new Promise((resolve) => setTimeout(resolve, 100));
}

function outboxRelease() {
  outboxHeld = false;
  outboxUnconfirmed = false;
  outboxStoreHold(null);
  outboxFlush();
}

// The deletion's outcome is not known: the hold stays until the account check answers.
function outboxAwaitConfirm() {
  outboxUnconfirmed = true;
  outboxStoreHold(0);
}

// The hold is waiting for the account check: its request has ended without an answer, or its tab has gone.
function outboxHoldUnconfirmed() {
  const stored = outboxStoredHold();
  return outboxUnconfirmed || (stored !== null && stored <= Date.now());
}

// The account check has answered. A hold whose request may still be running is left alone.
function outboxConfirmHold() {
  if (outboxHoldUnconfirmed()) outboxRelease();
}

// A device's account was deleted: nothing queued for it is ever sent.
async function outboxDeviceDeleted(deviceId) {
  await outboxPurge((item) => Boolean(item.payload) && item.payload.deviceId === deviceId);
  window.dispatchEvent(new CustomEvent("outbox:device-deleted", { detail: { deviceId } }));
}

// Drops every queued item `drop` says to, unsent.
async function outboxPurge(drop) {
  for (const item of await outboxList()) {
    if (drop(item)) await outboxRemove(item);
  }
  await outboxNotify();
}

function outboxLaneOf(item) {
  return item.payload && item.payload.photo ? "photo" : "plain";
}

async function outboxFlush() {
  if (!navigator.onLine) return;
  if (outboxIsHeld()) {
    if (outboxHoldUnconfirmed()) window.dispatchEvent(new CustomEvent("outbox:confirm-hold"));
    return;
  }
  await Promise.all(Object.keys(outboxLanes).map(outboxFlushLane));
}

async function outboxFlushLane(name) {
  const lane = outboxLanes[name];
  if (lane.flushing) { lane.flushAgain = true; return; } // run again once this pass is done, so a late add is never stranded
  lane.flushing = true;
  let nextDue = 0; // earliest moment a Retry-After wait ends, so a timer can wake the queue then
  try {
    for (const item of await outboxList()) {
      if (outboxIsHeld()) break;
      if (outboxLaneOf(item) !== name) continue;
      if (item.nextAttemptAt && item.nextAttemptAt > Date.now()) { nextDue = nextDue ? Math.min(nextDue, item.nextAttemptAt) : item.nextAttemptAt; continue; }
      let response;
      let body = {};
      const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
      const TIMED_OUT = {};
      let expire;
      const expired = new Promise((resolve) => { expire = resolve; });
      // One timeout covers the request and its body, and the races abandon a call that ignores the abort.
      let timedOut = false;
      const timeoutId = setTimeout(() => { timedOut = true; if (controller) controller.abort(); expire(TIMED_OUT); }, name === "photo" ? OUTBOX_PHOTO_TIMEOUT_MS : OUTBOX_REQUEST_TIMEOUT_MS);
      try {
        response = await Promise.race([
          fetch(item.url, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(item.payload),
            ...(controller ? { signal: controller.signal } : {}),
          }),
          expired,
        ]);
        if (response === TIMED_OUT) throw new Error("timeout");
        // A body that stalls is given up as empty: the server already answered, so the status stands.
        body = await Promise.race([response.json().catch(() => ({})), expired.then(() => ({}))]);
      } catch {
        lane.failures += 1;
        outboxScheduleRetry(lane.failures);
        // A photo too slow to get through must not hold the next photo back; with no connection at all, stop.
        if (name === "photo" && timedOut) continue;
        break;
      } finally {
        clearTimeout(timeoutId);
      }
      if (response.status === 410 && body.deviceDeleted && item.payload) {
        await outboxDeviceDeleted(item.payload.deviceId);
        lane.flushAgain = true; // what was listed for this pass may be gone
        break;
      }
      // 5xx / 408 / 429 are worth retrying until the ceiling; any other 4xx will never succeed, so drop it.
      // A given-up item is dropped the same way a 4xx is: removed, and reported with ok:false.
      const saved = outboxSavedBy(body) || item.saved;
      if (!response.ok && (response.status >= 500 || response.status === 408 || response.status === 429)) {
        const retryAfterMs = response.status === 429 ? outboxRetryAfterMs(response) : 0;
        const refused = await outboxRecordRefusal(item, retryAfterMs, saved);
        if (refused.state === "replaced") { lane.flushAgain = true; continue; } // a newer add: send that one next
        if (refused.state === "gone") continue; // already dealt with elsewhere (another tab): nothing to keep
        const giveUp = refused.state === "done" && (refused.updated.attempts >= OUTBOX_MAX_ATTEMPTS || Date.now() - refused.updated.firstAttemptAt >= OUTBOX_MAX_AGE_MS);
        if (!giveUp && retryAfterMs && refused.state === "done") {
          nextDue = nextDue ? Math.min(nextDue, refused.updated.nextAttemptAt) : refused.updated.nextAttemptAt;
          continue;
        }
        if (!giveUp) {
          lane.failures += 1;
          outboxScheduleRetry(lane.failures);
          break;
        }
      }
      // A replaced entry stays queued and is sent next; this answer belongs to the old payload, so it is not reported.
      const removed = await outboxRemove(item);
      if (removed === "replaced") { lane.flushAgain = true; continue; }
      if (removed === "failed") { // still stored: retry with backoff (the server de-duplicates the resend)
        lane.failures += 1;
        outboxScheduleRetry(lane.failures);
        break;
      }
      lane.failures = 0;
      window.dispatchEvent(new CustomEvent("outbox:sent", { detail: { item, ok: response.ok, response: body, ...(saved && !response.ok ? { saved } : {}) } }));
    }
  } finally {
    lane.flushing = false;
    if (nextDue) outboxScheduleRetry(lane.failures, Math.max(nextDue - Date.now(), 1000));
    await outboxNotify();
  }
  if (lane.flushAgain) { lane.flushAgain = false; if (navigator.onLine) await outboxFlushLane(name); }
}

if (typeof window !== "undefined" && window.addEventListener) {
  outboxFallbackRestore();
  window.addEventListener("online", outboxFlush);
  // Another tab has let the queue go.
  window.addEventListener("storage", (event) => { if (event.key === OUTBOX_HOLD_KEY && event.newValue === null) outboxFlush(); });
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") outboxFlush(); });
  outboxFlush();
}
