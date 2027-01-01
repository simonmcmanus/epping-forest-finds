// Visit history: a passive, local-only log of the places and veteran trees this phone has been at or close to (spec/spec.md "Visit history").
// A classic script like the other js/ files, loaded before js/app.js and `require`d by the unit tests. It depends on nothing
// else in the app on purpose: no points, coins, badges, collections, walk progress, community state, tracker or network. A visit
// earns nothing and is never verified. The store never throws: an unreadable or hand-edited value reads as "no visits", and a
// write the browser refuses (private mode, quota) is dropped.
//
// Shape of the stored value ("ff-visit-log-v1"):
//   { "<key>": { count, firstAt, lastAt } }
// A key is the app's placeHashKey for a place (e.g. "id:123") or "tree:<record number>" for a veteran tree (the "tree:" namespace
// keeps a tree from ever colliding with a place). The tracker is list-agnostic: the app feeds it landmarks and trees as separate
// lists, each with its own key function.
// The on/off switch lives apart, in "ff-visit-log-enabled-v1" ("0" = off; anything else, including nothing stored, = on).

const VISIT_LOG_KEY = "ff-visit-log-v1";
const VISIT_LOG_ENABLED_KEY = "ff-visit-log-enabled-v1";

// Veteran trees use the first three; places (kind "place") are looser, because indoor GPS is often more than 10 m out.

/** A fix this close (metres) is a visit. */
const VISIT_RADIUS_METRES = 10;
/** Once a visit is recorded the phone must get further than this from the tree before a return can count again. */
const VISIT_LEAVE_METRES = 30;
/** A fix less accurate than this (metres), or with no accuracy, is ignored. */
const VISIT_MAX_ACCURACY_METRES = 25;
/** With no place within VISIT_RADIUS_METRES, the single nearest place this close (metres) is the visit. */
const VISIT_PLACE_NEAR_METRES = 15;
/** The leave distance and accuracy limit for places. */
const VISIT_PLACE_LEAVE_METRES = 50;
const VISIT_PLACE_MAX_ACCURACY_METRES = 40;
/** After leaving and returning, a place counts again only once this long has passed since its last recorded visit. */
const VISIT_MIN_GAP_MS = 30 * 60 * 1000;
/** Without leaving at all, a long stay counts again after this long since its last recorded visit. */
const VISIT_LONG_STAY_MS = 6 * 60 * 60 * 1000;

// Cell size of the lookup grid, in degrees (about 111 m of latitude): the 3x3 cells round a fix cover well beyond VISIT_PLACE_NEAR_METRES.
const VISIT_GRID_DEGREES = 0.001;

function visitLogStorage(storage) {
  if (storage) return storage;
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

function sanitizeVisitEntry(entry) {
  if (!entry || typeof entry !== "object") return null;
  const time = (value) => (Number.isFinite(value) && value > 0 ? value : null);
  const count = Number.isInteger(entry.count) && entry.count > 0 ? entry.count : 0;
  if (!count) return null;
  const lastAt = time(entry.lastAt);
  return { count, firstAt: time(entry.firstAt) || lastAt, lastAt };
}

/** Every stored visit, sanitised: { [place key]: { count, firstAt, lastAt } }. */
function readVisitLog(storage) {
  const store = visitLogStorage(storage);
  if (!store) return {};
  let parsed = null;
  try {
    parsed = JSON.parse(store.getItem(VISIT_LOG_KEY) || "null");
  } catch {
    return {};
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
  const out = {};
  for (const [key, entry] of Object.entries(parsed)) {
    const clean = sanitizeVisitEntry(entry);
    if (clean) out[key] = clean;
  }
  return out;
}

function writeVisitLog(all, storage) {
  const store = visitLogStorage(storage);
  if (!store) return false;
  try {
    store.setItem(VISIT_LOG_KEY, JSON.stringify(all));
    if (typeof widgetStateChanged === "function") widgetStateChanged();
    return true;
  } catch {
    return false;
  }
}

/** How many visits are logged for a place key (0 when none). */
function visitCountFor(key, storage) {
  const entry = readVisitLog(storage)[key];
  return entry ? entry.count : 0;
}

/** Whether tracking is on (the default). */
function visitLogEnabled(storage) {
  const store = visitLogStorage(storage);
  if (!store) return true;
  try {
    return store.getItem(VISIT_LOG_ENABLED_KEY) !== "0";
  } catch {
    return true;
  }
}

/** Turns tracking on or off. Turning it off keeps the history. Returns false when the browser refused the write. */
function setVisitLogEnabled(enabled, storage) {
  const store = visitLogStorage(storage);
  if (!store) return false;
  try {
    store.setItem(VISIT_LOG_ENABLED_KEY, enabled ? "1" : "0");
    if (typeof widgetStateChanged === "function") widgetStateChanged();
    return true;
  } catch {
    return false;
  }
}

/** True when something is stored under the history key other than nothing or an empty log, even if it reads as no visits (so corrupt data can still be cleared). */
function hasStoredVisitLog(storage) {
  const store = visitLogStorage(storage);
  if (!store) return false;
  let raw = null;
  try {
    raw = store.getItem(VISIT_LOG_KEY);
  } catch {
    return false;
  }
  if (typeof raw !== "string" || raw === "") return false;
  try {
    const parsed = JSON.parse(raw);
    return !(parsed === null || (typeof parsed === "object" && !Array.isArray(parsed) && !Object.keys(parsed).length));
  } catch {
    return true; // present but unreadable: still worth clearing
  }
}

/** Deletes the whole history (the on/off switch is left as it is). */
function clearVisitLog(storage) {
  const store = visitLogStorage(storage);
  if (!store) return false;
  try {
    store.removeItem(VISIT_LOG_KEY);
    if (typeof widgetStateChanged === "function") widgetStateChanged();
    return true;
  } catch {
    return false;
  }
}

/** When a first visit was: "today at 12:14" or "26 Dec 2026" (local time, en-GB), "" when it is not a usable time. */
function visitFirstWhen(time, now = Date.now()) {
  if (!Number.isFinite(time) || time <= 0) return "";
  try {
    const then = new Date(time);
    if (then.toDateString() === new Date(now).toDateString()) {
      return `today at ${then.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" })}`;
    }
    return then.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
  } catch {
    return "";
  }
}

/** What a place's passport stamp says: the count, the bold line, and the one-sentence text equivalent for assistive tech. */
function visitStampText(count, firstAt, now = Date.now()) {
  if (!Number.isInteger(count) || count < 1) return null;
  const when = visitFirstWhen(firstAt, now);
  const headline = !when ? (count === 1 ? "First visit" : "")
    : when.startsWith("today") ? `First visit ${when}` : `First visited ${when}`;
  const spoken = count === 1
    ? (when ? `Visited once. ${headline}.` : "Visited once.")
    : `Visited ${count} times${when ? `, first visited ${when}` : ""}.`;
  return { count, headline, spoken };
}

/** The visit count as a list row says it: "First visit", "Visited 3 times", or "" with none. */
function visitRowText(count) {
  if (!Number.isInteger(count) || count < 1) return "";
  return count === 1 ? "First visit" : `Visited ${count} times`;
}

/** The quiet line that follows an arrival while the place stays open. */
function visitWelcomeText(count) {
  if (!Number.isInteger(count) || count < 1) return "";
  return count === 1 ? "Welcome. That is your first visit." : `Welcome back. That is visit ${count}.`;
}

/**
 * The passport-stamp block for a place's screen (the "Visit stamp" in /design-system/): a round ink stamp with the count, beside
 * "First visited 26 Dec 2026". Empty string with nothing to say. `extraHtml` is a trusted line the screen adds under it (the
 * coin line, js/community.js; this file knows nothing of coins). `from` (a count, 0 for none) turns on the
 * odometer pair for an arrival: the old number rolls out, the new rolls in. The visible welcome line is aria-hidden; the one
 * announcement comes from the persistent live region in the place markup (inspector.js), so it is never re-created here. Only numbers and our own words are interpolated.
 */
function visitStampHtml(count, firstAt, { from = null, arrival = false, extraHtml = "" } = {}) {
  const text = visitStampText(count, firstAt);
  if (!text) return "";
  const digits = Math.min(String(text.count).length, 7); // 7 stands for "7 or more": the smallest size, so nothing clips
  const odo = from !== null && from !== text.count
    ? `${from > 0 ? `<span class="visit-stamp-old">${from}</span>` : ""}<span class="visit-stamp-new">${text.count}</span>`
    : `<span class="visit-stamp-new">${text.count}</span>`;
  const welcome = arrival ? visitWelcomeText(text.count) : "";
  return `<div class="visit-stamp-wrap${arrival ? " is-arriving" : ""}">`
    + `<span class="visit-stamp" aria-hidden="true"><span class="visit-stamp-ripple"></span><span class="visit-stamp-ring"><small>Visits</small><span class="visit-stamp-odo" data-digits="${digits}">${odo}</span></span></span>`
    + `<span class="visit-stamp-copy"><span class="sr-only">${text.spoken}</span>`
    + `<span aria-hidden="true">${text.headline ? `<strong class="visit-stamp-title">${text.headline}</strong>` : ""}</span>`
    + extraHtml
    + `<span class="visit-stamp-welcome" aria-hidden="true">${welcome}</span></span></div>`;
}

// Metres between two points (equirectangular: exact enough at 50 m, and it keeps this file free of other scripts).
function visitDistanceMetres(lat1, lon1, lat2, lon2) {
  // The same earth radius as the rest of the app (the verify distance and the dev fake location), so "within 10 m" agrees everywhere.
  const metresPerDegree = 6371000 * Math.PI / 180;
  const dy = (lat2 - lat1) * metresPerDegree;
  const dx = (lon2 - lon1) * metresPerDegree * Math.cos(((lat1 + lat2) / 2) * Math.PI / 180);
  return Math.hypot(dx, dy);
}

function visitCell(lat, lon) {
  return `${Math.floor(lat / VISIT_GRID_DEGREES)},${Math.floor(lon / VISIT_GRID_DEGREES)}`;
}

/**
 * A tracker holds the in-memory half of the rule (which places the phone is inside right now, and which it has since left)
 * and a grid over the places, so a fix only looks at the few places in the cells round it, never the whole list.
 *
 *   tracker.onFix({ latitude, longitude, accuracy }, places, { key, kind, now }) -> the keys whose count went up
 *
 * tracker.lastExamined is how many places the most recent onFix call looked at (per call, 0 when it returned early), and
 * tracker.gridBuilds counts lookup-grid builds (one per list, again only if a list's length changes).
 *
 * `places` is an array of { latitude, longitude } objects; `options.key(place)` gives a place its stable key (the app passes
 * placeHashKey; "" skips one). `options.kind: "place"` applies the places rule; without it the stricter tree rule. Storage, tracking on/off and the accuracy gate are checked here, so the caller only needs to know the fix
 * is a real one.
 *
 * A pond or lake is measured to its shore, not to a point: the caller hands over only those near the fix and gives
 * `options.distance(latitude, longitude, place)`. They and other places do not hold each other back.
 *
 * For places, when none is within VISIT_RADIUS_METRES, the nearest within VISIT_PLACE_NEAR_METRES counts instead, but not
 * while another place it has yet to leave is still within VISIT_PLACE_NEAR_METRES of the fix. Jitter between neighbours
 * cannot stamp a second one only while the fix stays within VISIT_PLACE_NEAR_METRES of that counted place; once the fix
 * is further than that, the 10-15 m band counts again, even if jitter caused the wander.
 *
 * One stay is one visit. A place with no visit yet counts at once. A place already logged counts again only when the phone
 * has been outside its leave distance since (leave and return) AND VISIT_MIN_GAP_MS has passed since its last visit,
 * or when VISIT_LONG_STAY_MS has passed since its last visit regardless of leaving. A place the tracker has not seen this
 * session counts as left (the app was closed in between), so only the gap applies.
 */
function createVisitTracker(storage) {
  const seen = new Map(); // key -> { place, distanceTo, isPlace, inside, left, held }
  let lastExamined = 0;
  let gridBuilds = 0;
  // One grid per places array (the app alternates landmarks and trees every fix), rebuilt only when that array's length changes.
  const grids = new WeakMap(); // places array -> { cells, length }

  const pointDistance = (latitude, longitude, place) => visitDistanceMetres(latitude, longitude, place.latitude, place.longitude);

  function gridFor(places) {
    const cached = grids.get(places);
    if (cached && cached.length === places.length) return cached.cells;
    gridBuilds += 1;
    const cells = new Map();
    for (const place of places) {
      if (!Number.isFinite(place.latitude) || !Number.isFinite(place.longitude)) continue;
      const cell = visitCell(place.latitude, place.longitude);
      const list = cells.get(cell);
      if (list) list.push(place);
      else cells.set(cell, [place]);
    }
    grids.set(places, { cells, length: places.length });
    return cells;
  }

  function candidates(places, latitude, longitude) {
    const cells = gridFor(places);
    const out = [];
    for (let dy = -1; dy <= 1; dy += 1) {
      for (let dx = -1; dx <= 1; dx += 1) {
        const list = cells.get(visitCell(latitude + dy * VISIT_GRID_DEGREES, longitude + dx * VISIT_GRID_DEGREES));
        if (list) out.push(...list);
      }
    }
    return out;
  }

  /** What this fix is at: everything within VISIT_RADIUS_METRES, or for places the one nearest within the wider reach. */
  function matches(near, latitude, longitude, keyOf, isPlace, distanceTo) {
    const close = [];
    let nearest = null;
    for (const place of near) {
      const distance = distanceTo(latitude, longitude, place);
      if (distance > (isPlace ? VISIT_PLACE_NEAR_METRES : VISIT_RADIUS_METRES)) continue;
      const key = keyOf(place);
      if (!key) continue;
      if (distance <= VISIT_RADIUS_METRES) close.push({ place, key });
      else if (!nearest || distance < nearest.distance) nearest = { place, key, distance };
    }
    if (close.length || !nearest) return close;
    // Another place already counted blocks the wider reach only while it could still explain where the phone is now.
    const stayingElsewhere = !seen.get(nearest.key)?.inside && [...seen.values()].some((info) => info.isPlace && info.inside && info.distanceTo === distanceTo
      && distanceTo(latitude, longitude, info.place) <= VISIT_PLACE_NEAR_METRES);
    return stayingElsewhere ? [] : [nearest];
  }

  function onFix(fix, places, options = {}) {
    const recorded = [];
    lastExamined = 0;
    if (!fix || !Array.isArray(places) || !places.length) return recorded;
    const { latitude, longitude, accuracy } = fix;
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return recorded;
    const isPlace = options.kind === "place";
    const maxAccuracy = isPlace ? VISIT_PLACE_MAX_ACCURACY_METRES : VISIT_MAX_ACCURACY_METRES;
    if (!Number.isFinite(accuracy) || accuracy > maxAccuracy) return recorded;
    const keyOf = typeof options.key === "function" ? options.key : (place) => `ll:${place.latitude},${place.longitude}`;
    const now = Number.isFinite(options.now) ? options.now : Date.now();
    const distanceTo = options.distance || pointDistance;

    // Places already tracked are watched for the phone leaving them, wherever they are.
    // Each is judged by its own rule, so a poor fix that only places accept never counts as leaving a tree.
    for (const info of seen.values()) {
      if (accuracy > (info.isPlace ? VISIT_PLACE_MAX_ACCURACY_METRES : VISIT_MAX_ACCURACY_METRES)) continue;
      const leave = info.isPlace ? VISIT_PLACE_LEAVE_METRES : VISIT_LEAVE_METRES;
      if (info.distanceTo(latitude, longitude, info.place) > leave) {
        info.inside = false;
        info.left = true;
        info.held = false;
      }
    }
    // Tracking off: leaving is still noticed above (so off, leave, on, return counts), but nothing new is watched or recorded.
    if (!visitLogEnabled(storage)) return recorded;

    let log = null;
    const near = options.distance ? places : candidates(places, latitude, longitude);
    lastExamined = near.length;
    for (const { place, key } of matches(near, latitude, longitude, keyOf, isPlace, distanceTo)) {
      let info = seen.get(key);
      if (!info) {
        info = { place, distanceTo, isPlace, inside: false, left: true, held: false };
        seen.set(key, info);
      }
      log = log || readVisitLog(storage);
      const entry = log[key];
      const sinceLast = entry && entry.lastAt ? now - entry.lastAt : Infinity;
      const due = !info.held && (!entry
        || sinceLast >= VISIT_LONG_STAY_MS
        || (!info.inside && info.left && sinceLast >= VISIT_MIN_GAP_MS));
      info.inside = true;
      info.left = false;
      if (!due) continue;
      log[key] = entry
        ? { count: entry.count + 1, firstAt: entry.firstAt || now, lastAt: now }
        : { count: 1, firstAt: now, lastAt: now };
      recorded.push(key);
    }
    if (recorded.length && !writeVisitLog(log, storage)) return [];
    return recorded;
  }

  /**
   * Deletes the stored history. A place the phone is standing at right now is held: it is not recorded again until the phone
   * has left it, so clearing while stationary does not instantly log the same stay. Returns false when storage refused.
   */
  function clear() {
    const cleared = clearVisitLog(storage);
    if (cleared) for (const info of seen.values()) if (info.inside) info.held = true;
    return cleared;
  }

  return { onFix, clear, get lastExamined() { return lastExamined; }, get gridBuilds() { return gridBuilds; } };
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    VISIT_LOG_KEY, VISIT_LOG_ENABLED_KEY, VISIT_RADIUS_METRES, VISIT_LEAVE_METRES, VISIT_MAX_ACCURACY_METRES,
    VISIT_PLACE_NEAR_METRES, VISIT_PLACE_LEAVE_METRES, VISIT_PLACE_MAX_ACCURACY_METRES, VISIT_MIN_GAP_MS, VISIT_LONG_STAY_MS, readVisitLog, visitCountFor, visitLogEnabled, setVisitLogEnabled, clearVisitLog,
    hasStoredVisitLog, visitStampText, visitRowText, visitWelcomeText, visitStampHtml, createVisitTracker,
  };
}
