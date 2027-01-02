// User analytics & location tracking module.
// Usage data is on unless the person has turned it off (see analyticsChoice).

const TRACKER_UID_KEY = "ff-uid";
const TRACKER_CONSENT_KEY = "ff-track-v1";
const TRACKER_QUEUE_KEY = "ff-track-queue";
const TRACK_URL = "/api/track";

// --- User identity ---

function trackerGetOrCreateUserId() {
  try {
    let uid = localStorage.getItem(TRACKER_UID_KEY);
    if (!uid) {
      uid = typeof crypto !== "undefined" && crypto.randomUUID
        ? crypto.randomUUID()
        : Array.from({ length: 16 }, () => Math.floor(Math.random() * 256).toString(16).padStart(2, "0")).join("");
      localStorage.setItem(TRACKER_UID_KEY, uid);
    }
    return uid;
  } catch {
    return "anon";
  }
}

// --- Consent ---

function hasTrackingConsent() {
  return analyticsChoice() === "granted";
}

// Usage data is one switch covering the anonymous usage events below (positions while the app is
// open, navigation, taps) and the Google Analytics cookies cookie-consent.js controls. It is on by
// default and turned off in Settings. Stored "1" on, "0" off, absent never changed.
function analyticsChoice() {
  try {
    const stored = localStorage.getItem(TRACKER_CONSENT_KEY);
    if (stored === "1") return "granted";
    if (stored === "0") return "denied";
    // A refusal of cookies on the website, made before or without the app's own switch, is honoured.
    if (localStorage.getItem("ff-cookie-consent") === "denied") return "denied";
  } catch {
    // With no storage an answer could never be remembered, so nothing is collected.
    return "denied";
  }
  return "granted";
}

// The device id the usage data was sent under, for an access or erasure request (terms.html § 7),
// or null when there is none: it only ever exists while usage analytics is on.
function trackerExistingUserId() {
  try {
    return localStorage.getItem(TRACKER_UID_KEY);
  } catch {
    return null;
  }
}

// Sets both analytics halves together, so the usage-data answer and cookie answer stay aligned.
function setAnalyticsConsent(granted) {
  setTrackingConsent(granted);
  if (typeof window !== "undefined" && window.ForestFindsCookieConsent) {
    window.ForestFindsCookieConsent.set(granted);
  } else {
    try { localStorage.setItem("ff-cookie-consent", granted ? "granted" : "denied"); } catch {}
  }
}

function setTrackingConsent(value) {
  try {
    if (value) {
      localStorage.setItem(TRACKER_CONSENT_KEY, "1");
    } else {
      localStorage.setItem(TRACKER_CONSENT_KEY, "0");
      // Events wait in the queue for up to a few minutes (batching, below); withdrawing consent
      // discards them rather than letting the next flush send them, and the device id goes too:
      // nothing collected for analytics stays on the device once analytics is refused.
      localStorage.removeItem(TRACKER_QUEUE_KEY);
      localStorage.removeItem(TRACKER_UID_KEY);
    }
  } catch {}
}

// --- Offline queue and batching ---
//
// Events wait in the queue and go up together rather than one request each: once enough have
// built up, every few minutes, and whenever the page is hidden or closed. One request per event
// meant a request and a stored blob a minute for every walker (see spec-admin.md "Storage").

const TRACKER_QUEUE_MAX = 500;
const TRACKER_FLUSH_AT = 20;
const TRACKER_FLUSH_INTERVAL_MS = 5 * 60 * 1000;
// A keepalive request (the one that survives the page closing) may carry at most 64 KB; 150 events
// is about 40 KB.
const TRACKER_MAX_BATCH = 150;
// After a failed upload nothing is tried again until the wait has passed: it starts at 30 seconds,
// doubles with each further failure, and is capped at ten minutes. A successful upload clears it.
// Events stay queued meanwhile, so an outage costs one request every few minutes, not one per tap.
const TRACKER_BACKOFF_MIN_MS = 30_000;
const TRACKER_BACKOFF_MAX_MS = 10 * 60 * 1000;

let _trackerBackoffMs = 0;
let _trackerRetryAt = 0;

function trackerBackOff() {
  _trackerBackoffMs = _trackerBackoffMs
    ? Math.min(_trackerBackoffMs * 2, TRACKER_BACKOFF_MAX_MS)
    : TRACKER_BACKOFF_MIN_MS;
  _trackerRetryAt = Date.now() + _trackerBackoffMs;
}

function trackerReadQueue() {
  try {
    const queue = JSON.parse(localStorage.getItem(TRACKER_QUEUE_KEY) || "[]");
    return Array.isArray(queue) ? queue : [];
  } catch {
    return [];
  }
}

function trackerWriteQueue(queue) {
  try {
    const kept = queue.length > TRACKER_QUEUE_MAX ? queue.slice(queue.length - TRACKER_QUEUE_MAX) : queue;
    if (kept.length) localStorage.setItem(TRACKER_QUEUE_KEY, JSON.stringify(kept));
    else localStorage.removeItem(TRACKER_QUEUE_KEY);
  } catch {}
}

function trackerEnqueueEvent(event) {
  const queue = trackerReadQueue();
  queue.push(event);
  trackerWriteQueue(queue);
  return queue.length;
}

let _trackerFlushing = false;
let _trackerFlushPending = false;

// Sends the queue in batches of TRACKER_MAX_BATCH. A batch leaves the queue before its request goes
// out, so events added meanwhile are kept; a failed batch goes back to the front. A refusal that
// can never succeed (400, 413) drops the batch rather than retrying it forever.
async function trackerFlushQueue() {
  // Nothing is sent without consent, even what was queued while it was given.
  if (!hasTrackingConsent()) {
    trackerWriteQueue([]);
    return;
  }
  if (!navigator.onLine) return;
  if (Date.now() < _trackerRetryAt) return;
  if (_trackerFlushing) {
    _trackerFlushPending = true;
    return;
  }
  _trackerFlushing = true;
  _trackerFlushPending = false;

  for (;;) {
    const queue = trackerReadQueue();
    if (!queue.length) break;
    const batch = queue.slice(0, TRACKER_MAX_BATCH);
    trackerWriteQueue(queue.slice(TRACKER_MAX_BATCH));
    let retry = false;
    try {
      const resp = await fetch(TRACK_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ events: batch }),
        keepalive: true,
      });
      retry = !resp.ok && (resp.status >= 500 || resp.status === 408 || resp.status === 429);
      if (resp.ok) {
        _trackerBackoffMs = 0;
        _trackerRetryAt = 0;
      }
    } catch {
      retry = true;
    }
    if (retry) {
      // Consent can be withdrawn while this request is in flight: the batch then goes, not back.
      if (hasTrackingConsent()) trackerWriteQueue([...batch, ...trackerReadQueue()]);
      trackerBackOff();
      break;
    }
  }

  _trackerFlushing = false;
  if (_trackerFlushPending) {
    _trackerFlushPending = false;
    setTimeout(trackerFlushQueue, 0);
  }
}

// Nothing about an event is stored on the device without consent, the device id included: it is
// created here, after the check, never while the event is being built.
function trackerSendEvent(event) {
  if (!hasTrackingConsent()) return;
  event.uid = trackerGetOrCreateUserId();
  const queued = trackerEnqueueEvent(event);
  if (queued >= TRACKER_FLUSH_AT && navigator.onLine) trackerFlushQueue();
}

// --- Walk events ---
//
// walk_start (the first stop of an attempt is reached), walk_stage (any stop is reached) and
// walk_complete (every stop is reached). They carry the walk's data id and how far through it the
// walker is, and nothing else: never a coordinate or the device position. They go through
// trackerSendEvent, so they need usage-analytics consent and use the same queue as everything else.
function trackWalkEvent(kind, walkId, stageIndex, stageCount) {
  if (!["start", "stage", "complete"].includes(kind) || typeof walkId !== "string" || !walkId) return;
  trackerSendEvent({
    type: `walk_${kind}`,
    ts: new Date().toISOString(),
    walkId,
    stageIndex: Number.isInteger(stageIndex) ? stageIndex : null,
    stageCount: Number.isInteger(stageCount) ? stageCount : null,
  });
}

// --- Search, walk opened and feature use ---
//
// What people look for, which walks they open and which features they use, for the admin (spec-admin.md).
// They go through trackerSendEvent like everything else, and never carry a position.

const TRACKER_QUERY_MAX = 80;
// How long the results must stay unchanged before a search is recorded.
const TRACKER_SEARCH_SETTLE_MS = 2000;

// Lower-cased and trimmed, with anything that could say who or where taken out, and nothing at all kept when what is left
// is mostly digits. Safe to run twice.
function trackerScrubQuery(value) {
  if (typeof value !== "string") return "";
  const text = value.slice(0, 500).toLowerCase()
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\S*@\S*/g, " ") // email addresses and handles
    .replace(/(?:\b[a-z][a-z0-9+.-]*:\/\/|\bwww\.)\S*/g, " ") // web addresses
    .replace(/\S*[a-z0-9-]\.(?:com|net|org|uk|io|co|app|info|biz|me|dev|gov|edu|eu|ie|fr|de|nl|us|ca|au)\b\S*/g, " ")
    .replace(/-?\d+(?:[.]\d+)?\s*°[\s\d'"′″.nsew]*/g, " ") // degrees
    .replace(/\b[a-z]{2}[\s-]?\d{2}[\s-]?\d{2}[\s-]?\d{2}(?:[\s-]?[a-d])?\b/g, " ") // national insurance numbers
    .replace(/\bt[ql]\s?\d{2,5}\s?\d{2,5}\b/g, " ") // Ordnance Survey grid references
    .replace(/\+?\(?\d(?:[\s().\/-]*\d){6,}\)?/g, " ") // phone numbers and other long runs
    .replace(/-?\d+[.]\d+/g, " ") // decimal coordinates
    .replace(/\b[a-z]{1,2}\d[a-z\d]?\s?\d[a-z]{2}\b/g, " ") // UK postcodes
    .replace(/\b(?:e|ig|en|cm|rm)\d{1,2}\b/g, " ") // the forest's postcode districts on their own
    .replace(/\b[a-z]\d[a-z]\s?\d[a-z]\d\b/g, " ") // Canadian postal codes
    .replace(/\b\d{4}\s?[a-z]{2}\b/g, " ") // Dutch postal codes
    .replace(/\s+/g, " ")
    .replace(/^[\s,;]+|[\s,;]+$/g, "")
    .slice(0, TRACKER_QUERY_MAX)
    .trim();
  const digits = (text.match(/\d/g) || []).length;
  const letters = (text.match(/\p{L}/gu) || []).length;
  // A road number (A104, M11) is mostly digits but says nothing about anyone.
  return /^[abm]\d{1,4}$/.test(text) || (letters && digits <= letters) ? text : "";
}

// A number that can be a tree tag, as typed ("1234", "#0042", "EF 1234"): the tag without leading zeros, else null.
// Tags run to five digits; anything longer may be a phone number and is not a tag. No tree's tag starts with 0, and phone
// numbers do, so a leading 0 counts only when written with #.
function trackerTagQuery(value) {
  if (typeof value !== "string" || /^\s*0/.test(value)) return null;
  const digits = /^\s*(?:ef[\s-]*)?#?\s*(\d{1,6})\s*$/i.exec(value)?.[1];
  if (!digits) return null;
  const tag = digits.replace(/^0+(?=\d)/, "");
  return tag.length <= 5 ? tag : null;
}

let _trackerSearchPending = null;
let _trackerSearchTimer = null;
let _trackerSearchSent = "";

function trackerSearchFlush() {
  clearTimeout(_trackerSearchTimer);
  _trackerSearchTimer = null;
  const pending = _trackerSearchPending;
  _trackerSearchPending = null;
  if (!pending) return;
  _trackerSearchSent = pending.key;
  trackerSendEvent({ ts: new Date().toISOString(), ...pending.event });
}

// The newest typed query replaces whatever was waiting; `key` is null when it is not to be recorded. A `held` one is not
// sent on the pause: only a pick, or Search closing, says it is finished.
function trackerSearchSettle(key, event, { held = false } = {}) {
  if (!hasTrackingConsent()) return;
  clearTimeout(_trackerSearchTimer);
  _trackerSearchTimer = null;
  _trackerSearchPending = key && key !== _trackerSearchSent ? { key, event } : null;
  if (_trackerSearchPending && !held) _trackerSearchTimer = setTimeout(trackerSearchFlush, TRACKER_SEARCH_SETTLE_MS);
}

// Called each time results are drawn for a typed query; one event goes once they stop changing.
function trackSearchResults(query, resultCount) {
  const text = trackerScrubQuery(query);
  trackerSearchSettle(text || null, { type: "search", query: text, resultCount });
}

// A tree tag looked up: `matched` says whether a tree on the map carries that number. Held back, since a pause part way
// through typing a phone number leaves digits that look like a tag.
function trackTagLookup(tagNumber, matched) {
  trackerSearchSettle(`tag:${tagNumber}`, { type: "tag", tagNumber, matched }, { held: true });
}

// The field has changed: the number that was in it is not what is being looked up.
function trackTagDrop() {
  if (_trackerSearchPending?.event.type === "tag") _trackerSearchPending = null;
}

// Search is no longer open, so a number still held is final.
function trackSearchClosed() {
  if (_trackerSearchPending?.event.type === "tag") trackerSearchFlush();
}

// The field was emptied: the same words typed again are a new search.
function trackSearchCleared() {
  _trackerSearchSent = "";
}

function trackSearchPick(query, itemType, item) {
  trackerSearchFlush();
  const text = trackerScrubQuery(query);
  if (!text) return;
  trackerSendEvent({
    type: "search_pick",
    ts: new Date().toISOString(),
    query: text,
    itemType,
    itemId: trackerItemId(item),
    itemName: trackerItemName(item),
  });
}

const TRACKER_WALK_SOURCES = ["list", "search", "link"];

function trackWalkOpen(walkId, source) {
  if (typeof walkId !== "string" || !walkId) return;
  trackerSendEvent({
    type: "walk_open",
    ts: new Date().toISOString(),
    walkId,
    ...(TRACKER_WALK_SOURCES.includes(source) ? { source } : {}),
  });
}

// Every feature and value that may be recorded; anything else is stored as "other".
const TRACKER_FEATURES = {
  view: ["Nearby", "Places", "Walks", "Community"],
  "3d": ["on", "off"],
  "offline-save": ["start"],
  report: ["feedback", "location-issue", "missing-from-nearby", "tree-check", "place-check"],
  "tree-photo": ["add"],
  "tree-alerts": ["on", "off"],
  filter: [
    "setup", "nature", "trees", "cows", "ponds_streams", "food", "pubs", "restaurants", "cafes", "shops", "transport", "bus",
    "underground", "national_rail", "parking", "history", "historic", "plaques", "monuments", "ww2", "locations", "churches",
    "education", "medicine", "campsites", "courts", "gyms", "leisure", "stories", "legends", "literature", "film_tv", "art",
    "events", "walks",
  ],
};

function trackerFeatureFields(feature, value) {
  const known = Object.prototype.hasOwnProperty.call(TRACKER_FEATURES, feature);
  return { feature: known ? feature : "other", value: known && TRACKER_FEATURES[feature].includes(value) ? value : "other" };
}

function trackFeature(feature, value) {
  trackerSendEvent({ type: "feature", ts: new Date().toISOString(), ...trackerFeatureFields(feature, value) });
}

// --- Views ---
//
// The views counted in the first-party usage data are read from the address, so that a button, a link, Back and the launch
// all count alike. A town is part of Places. Anything else (a selection, a walk, Search, Settings) is not a view and leaves
// the last one standing.

function trackerViewFor(pathname, hash) {
  if (hash && !hash.startsWith("#near=")) return null;
  const path = pathname.replace(/\/+$/, "");
  if (path === "/walks") return "Walks";
  if (path === "/community") return "Community";
  if (path === "/places" || path.startsWith("/places/")) return "Places";
  if (path === "/nearby/search" || path === "/nearby/filter") return null;
  return path === "/nearby" || path.startsWith("/nearby/") || path === "/app" || path === "/app.html" ? "Nearby" : null;
}

let _trackerView = null;
let _trackerViewDue = false;

// Called wherever the address changes. Read on the next turn: one move can write more than one address on its way.
function trackViewSoon() {
  if (_trackerViewDue || typeof window === "undefined") return;
  _trackerViewDue = true;
  setTimeout(() => {
    _trackerViewDue = false;
    if (typeof state !== "undefined" && !state.searchScreenOpen) trackSearchClosed();
    // The launch is recorded when boot ends (routerBootFinished), and nothing is remembered without consent.
    if ((typeof routerBooting !== "undefined" && routerBooting) || !hasTrackingConsent()) return;
    const view = trackerViewFor(window.location.pathname, window.location.hash);
    if (!view || view === _trackerView) return;
    _trackerView = view;
    trackFeature("view", view);
  }, 0);
}

// --- Nav target (resolved from state.selected at event time) ---

function _getNavTarget() {
  if (typeof state === "undefined" || !state.selected?.item) return null;
  const item = state.selected.item;
  const target = trackerItemLatLng(item);
  return {
    id: trackerItemId(item),
    name: trackerItemName(item),
    type: state.selected.type || null,
    targetLat: target ? target.lat : null,
    targetLng: target ? target.lng : null,
    // A pond or lake: arrival is at its shore, not at its point. Not sent.
    shore: item.waterRings ? item : null,
  };
}

// --- Location tracking ---

let _trackerInterval = null;
let _trackerNavInterval = null;
const TRACKER_LOCATION_INTERVAL_MS = 60_000;
// A ping repeats the last GPS fix, so a fix that has stopped arriving (the watch was cleared, or the
// device stopped reporting) must not be repeated as though the walker were still there. A fix older
// than two intervals is not sent; a fresh one is sent at the next interval.
const TRACKER_FIX_MAX_AGE_MS = 2 * TRACKER_LOCATION_INTERVAL_MS;

function trackLocation(lat, lng, heading) {
  trackerSendEvent({
    type: "location",
    ts: new Date().toISOString(),
    lat,
    lng,
    heading: Number.isFinite(heading) ? Math.round(heading) : null,
    navTarget: _getNavTarget(),
  });
}

// Analytics record where the walker actually was, not where the camera was told to look.
// state.userLocation is smoothed and glided for the camera's benefit (ingestLocationFix in
// js/app.js); state.rawUserLocation is the fix the browser delivered. They differ by only a
// couple of metres, but a heat-map of real visits should be built from the real readings.
function trackedLocation() {
  if (typeof state === "undefined") return null;
  // In the app no position is recorded while it is off screen (tree alerts and a followed walk keep the page running).
  if (typeof Native !== "undefined" && Native.isNative && typeof document !== "undefined" && document.visibilityState === "hidden") return null;
  const fix = state.rawUserLocation || state.userLocation || null;
  // receivedAt is stamped when the fix arrives (ingestLocationFix, js/app.js). A fix without one, or
  // an older one, is not sent.
  if (!fix || !Number.isFinite(fix.receivedAt)) return null;
  if (Date.now() - fix.receivedAt > TRACKER_FIX_MAX_AGE_MS) return null;
  return fix;
}

// --- Navigation journeys ---
//
// A journey is the time the selected place (state.selected, via _getNavTarget) stays the same.
// navigation_start fires when a place with coordinates is chosen, navigation_arrive once when a
// fresh fix first lands within TRACKER_ARRIVE_METRES of it, and navigation_end when the place is
// cleared or replaced. Arriving does not close the journey. Everything goes through
// trackerSendEvent, so nothing is queued without consent. The check is a no-op while no place is
// selected and no journey is open.

const TRACKER_NAV_INTERVAL_MS = 5_000;
const TRACKER_ARRIVE_METRES = 30;
// Steps between two fixes more than this far apart in time are not counted as walked (the app was
// closed or the signal lost, and the straight line between them is not a walk).
const TRACKER_WALK_MAX_GAP_MS = 3 * 60 * 1000;

let _trackerJourney = null;

function trackerHaversineMetres(lat1, lng1, lat2, lng2) {
  const toRad = Math.PI / 180;
  const dLat = (lat2 - lat1) * toRad;
  const dLng = (lng2 - lng1) * toRad;
  const a = Math.sin(dLat / 2) ** 2
    + Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.min(1, Math.sqrt(a)));
}

function trackerRoundedMetres(value) {
  return Number.isFinite(value) ? Math.round(value) : null;
}

// Every event of a journey carries the same non-null id: the place's own id, else its coordinates.
function trackerNavId(target) {
  if (target.id !== null && target.id !== undefined && target.id !== "") return String(target.id);
  return `ll:${target.targetLat.toFixed(5)},${target.targetLng.toFixed(5)}`;
}

function trackerCurrentNavTarget() {
  const target = _getNavTarget();
  if (!target || target.targetLat == null || target.targetLng == null) return null;
  return target;
}

function trackerJourneyMetres(fix, journey) {
  return journey.shore ? placeDistanceMetres(fix.latitude, fix.longitude, journey.shore)
    : trackerHaversineMetres(fix.latitude, fix.longitude, journey.targetLat, journey.targetLng);
}

// Length of the routed walk from the fix to the target when the routing graph is ready, else null.
// Called once per journey, at the start; any failure is null rather than an error.
function trackerRoutedMetres(fix, target) {
  try {
    if (!fix || typeof state === "undefined" || !state.routingGraphReady || !state.routingGraph) return null;
    if (typeof findRoutePoints !== "function" || typeof projectLonLat !== "function"
      || typeof unprojectPoint !== "function" || typeof distanceMetres !== "function") return null;
    const points = findRoutePoints(
      state.routingGraph,
      projectLonLat(fix.longitude, fix.latitude),
      projectLonLat(target.targetLng, target.targetLat),
      {
        toLatLon: unprojectPoint,
        distanceMetresFn: distanceMetres,
        connectorBlocked: typeof routeConnectorBlocked === "function" ? routeConnectorBlocked : null,
      },
    );
    if (!Array.isArray(points) || points.length < 2) return null;
    let total = 0;
    for (let i = 1; i < points.length; i += 1) {
      const a = unprojectPoint(points[i - 1]);
      const b = unprojectPoint(points[i]);
      total += distanceMetres(a.latitude, a.longitude, b.latitude, b.longitude);
    }
    return Number.isFinite(total) ? trackerRoundedMetres(total) : null;
  } catch {
    return null;
  }
}

function trackerEndJourney(reason) {
  const journey = _trackerJourney;
  _trackerJourney = null;
  if (!journey) return;
  const fix = journey.lastFix;
  trackerSendEvent({
    type: "navigation_end",
    ts: new Date().toISOString(),
    navId: journey.navId,
    reason: journey.arrived && reason !== "arrived" ? "arrived" : reason,
    userLat: fix ? fix.latitude : null,
    userLng: fix ? fix.longitude : null,
    remainingM: fix ? trackerRoundedMetres(trackerJourneyMetres(fix, journey)) : null,
    walkedM: trackerRoundedMetres(journey.walkedM),
  });
}

function trackerStartJourney(target, fix) {
  const navId = trackerNavId(target);
  _trackerJourney = {
    navId,
    key: `${navId}|${target.targetLat}|${target.targetLng}`,
    targetLat: target.targetLat,
    targetLng: target.targetLng,
    shore: target.shore,
    walkedM: 0,
    arrived: false,
    lastFix: fix,
  };
  trackerSendEvent({
    type: "navigation_start",
    ts: new Date().toISOString(),
    navId,
    navName: target.name,
    navType: target.type,
    targetLat: target.targetLat,
    targetLng: target.targetLng,
    userLat: fix ? fix.latitude : null,
    userLng: fix ? fix.longitude : null,
    routeM: trackerRoutedMetres(fix, target),
  });
}

function trackerNavigationTick() {
  // No consent, no journey state: a later consent must not produce an arrive or end without a start.
  if (!hasTrackingConsent()) return;
  const target = trackerCurrentNavTarget();
  if (!target && !_trackerJourney) return;
  const fix = trackedLocation();

  if (_trackerJourney && (!target || _trackerJourney.key !== `${trackerNavId(target)}|${target.targetLat}|${target.targetLng}`)) {
    trackerEndJourney(target ? "changed" : "cleared");
  }
  if (target && !_trackerJourney) {
    trackerStartJourney(target, fix);
    return;
  }
  const journey = _trackerJourney;
  if (!journey || !fix) return;

  const previous = journey.lastFix;
  // The walk ends at arrival: jitter while standing at the place adds nothing.
  if (!journey.arrived && previous && fix.receivedAt !== previous.receivedAt) {
    if (fix.receivedAt - previous.receivedAt <= TRACKER_WALK_MAX_GAP_MS) {
      journey.walkedM += trackerHaversineMetres(
        previous.latitude, previous.longitude, fix.latitude, fix.longitude);
    }
  }
  journey.lastFix = fix;

  if (!journey.arrived
    && trackerJourneyMetres(fix, journey) <= TRACKER_ARRIVE_METRES) {
    journey.arrived = true;
    trackerSendEvent({
      type: "navigation_arrive",
      ts: new Date().toISOString(),
      navId: journey.navId,
      targetLat: journey.targetLat,
      targetLng: journey.targetLng,
      userLat: fix.latitude,
      userLng: fix.longitude,
      walkedM: trackerRoundedMetres(journey.walkedM),
    });
  }
}

function startLocationTracking() {
  if (_trackerInterval) return;
  _trackerNavInterval = setInterval(trackerNavigationTick, TRACKER_NAV_INTERVAL_MS);
  const initial = trackedLocation();
  if (initial) {
    trackLocation(initial.latitude, initial.longitude,
      typeof state !== "undefined" ? state.compassHeading : null);
  }
  _trackerInterval = setInterval(() => {
    const current = trackedLocation();
    if (current) {
      trackLocation(current.latitude, current.longitude, state.compassHeading);
    }
  }, TRACKER_LOCATION_INTERVAL_MS);
}

function stopLocationTracking() {
  // The open journey is kept: the app backgrounding must not split one walk into two journeys.
  clearInterval(_trackerInterval);
  clearInterval(_trackerNavInterval);
  _trackerInterval = null;
  _trackerNavInterval = null;
}

// --- Click / selection tracking ---

// A missing coordinate is null, never 0: Number(null) and Number("") are both 0, which would put a
// place or walker at null island (0,0).
function trackerFiniteNumber(value) {
  if (value === null || value === undefined || typeof value === "boolean") return null;
  if (typeof value === "string" && value.trim() === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function trackerGeojsonLatLng(geometry) {
  if (!geometry || !geometry.coordinates) return null;
  const points = [];

  function collect(value) {
    if (!Array.isArray(value)) return;
    if (value.length >= 2 && typeof value[0] === "number" && typeof value[1] === "number") {
      points.push({ lng: value[0], lat: value[1] });
      return;
    }
    value.forEach(collect);
  }

  collect(geometry.coordinates);
  if (!points.length) return null;
  const totals = points.reduce((sum, point) => ({
    lat: sum.lat + point.lat,
    lng: sum.lng + point.lng,
  }), { lat: 0, lng: 0 });
  return {
    lat: totals.lat / points.length,
    lng: totals.lng / points.length,
  };
}

function trackerPointLatLng(point) {
  if (!point || typeof unprojectPoint !== "function") return null;
  const x = trackerFiniteNumber(point.x);
  const y = trackerFiniteNumber(point.y);
  if (x == null || y == null) return null;
  const lonLat = unprojectPoint({ x, y });
  const lat = trackerFiniteNumber(lonLat && lonLat.latitude);
  const lng = trackerFiniteNumber(lonLat && lonLat.longitude);
  return lat == null || lng == null ? null : { lat, lng };
}

function trackerItemLatLng(item) {
  if (!item || typeof item !== "object") return null;

  const directLat = trackerFiniteNumber(item.latitude ?? item.lat);
  const directLng = trackerFiniteNumber(item.longitude ?? item.lng ?? item.lon);
  if (directLat != null && directLng != null) return { lat: directLat, lng: directLng };

  const pointLatLng = trackerPointLatLng(item.point);
  if (pointLatLng) return pointLatLng;

  if (item.bbox) {
    const minX = trackerFiniteNumber(item.bbox.minX);
    const maxX = trackerFiniteNumber(item.bbox.maxX);
    const minY = trackerFiniteNumber(item.bbox.minY);
    const maxY = trackerFiniteNumber(item.bbox.maxY);
    if (minX != null && maxX != null && minY != null && maxY != null) {
      const bboxLatLng = trackerPointLatLng({ x: (minX + maxX) / 2, y: (minY + maxY) / 2 });
      if (bboxLatLng) return bboxLatLng;
    }
  }

  return trackerGeojsonLatLng(item.geometry || item.feature?.geometry);
}

function trackerItemId(item) {
  return item?.tagNumber || item?.id || item?.osmId || item?.key || item?.ref
    || item?.feature?.id || item?.feature?.properties?.id || null;
}

function trackerItemName(item) {
  return item?.commonName || item?.name || item?.feature?.properties?.name || null;
}

function trackClick(itemType, item, userLat, userLng, source = "map") {
  const target = trackerItemLatLng(item);
  trackerSendEvent({
    type: "click",
    ts: new Date().toISOString(),
    userLat: userLat ?? null,
    userLng: userLng ?? null,
    targetLat: target ? target.lat : null,
    targetLng: target ? target.lng : null,
    itemType,
    itemId: trackerItemId(item),
    itemName: trackerItemName(item),
    source,
  });
}

// --- Google Analytics engagement events ---
//
// Separate from trackClick/trackLocation above: those are the first-party admin-dashboard
// pipeline (/api/track), gated on the location/usage consent toggle in Settings → Privacy. These
// go to Google Analytics instead (via the gtag() loaded in app.html's <head>), gated by the
// site-wide cookie-consent banner (cookie-consent.js) rather than that toggle -- the two consents
// are deliberately independent (see spec.md "User Tracking & Analytics"). Never pass raw
// coordinates here: gtag sends to a third party, and what place or screen someone looked at is
// enough to answer "what are people doing", without exporting their GPS trail off this origin.

function trackGaEvent(name, params) {
  if (typeof window !== "undefined" && typeof window.gtag === "function") {
    window.gtag("event", name, params);
  }
}

function trackGaScreenView(screenName) {
  trackGaEvent("screen_view", { screen_name: screenName });
}

function trackGaItemSelected(itemType, item, source) {
  // item_type is the broad kind (tree/landmark/path/...); for a landmark that's too coarse to
  // tell a cafe from a viewpoint, so item_category carries the specific filter chip kind
  // (resolvePlaceKind, js/app.js) -- the dimension that actually shows which venues get traffic.
  const category = itemType === "landmark" && typeof resolvePlaceKind === "function"
    ? resolvePlaceKind(item)
    : itemType;
  trackGaEvent("select_map_item", {
    item_type: itemType,
    item_category: category,
    item_id: trackerItemId(item),
    item_name: trackerItemName(item),
    source,
  });
}

// --- App errors ---
//
// Uncaught script errors and unhandled rejections become "app_error" events so the site owner can see what
// breaks. They go through trackerSendEvent, so they need usage-analytics consent and are dropped when it is
// withdrawn. An event carries only the fields trackerErrorEvent builds: never a position, a place name, a
// full URL, the user agent or a stack. The server applies the same scrub and allow-lists again
// (netlify/functions/lib/tracking-store.js, which requires this file).

const TRACKER_ERROR_MESSAGE_MAX = 200;
const TRACKER_ERRORS_PER_PAGE = 10;
const TRACKER_SCREENS = ["nearby", "places", "walks", "settings", "feedback", "community", "plaques", "find"];
const TRACKER_DEVICES = ["iOS", "Android", "desktop", "other"];
const TRACKER_SCRIPT_NAME = /^[A-Za-z0-9_-][A-Za-z0-9_.-]{0,59}\.m?js$/;
const TRACKER_FILE_NAME = /^[A-Za-z0-9_-][A-Za-z0-9_.-]{0,59}\.(?:m?js|css|json|geojson|png|jpe?g|svg|webp|gif|html|woff2?)$/;
const TRACKER_IDENTIFIER = /^[A-Za-z_$][\w$.]{0,39}$/;

function trackerFileNameOnly(url) {
  const name = url.split(/[?#]/)[0].split("/").pop().replace(/(?::\d+){1,2}$/, "");
  return TRACKER_FILE_NAME.test(name) ? name : "[url]";
}

// Single quotes are also apostrophes (can't, King's), so one quoted plain code name is kept only when it is the
// only quotation; otherwise everything from the first opening quote to the last quote (or the end) goes.
function trackerScrubSingleQuoted(text) {
  const open = /(?<![\p{L}\p{N}])'/u.exec(text);
  if (!open) return text;
  const start = open.index;
  const inWord = /^[\p{L}\p{N}]/u;
  // Every quote from the opening one that is not inside a word.
  const marks = [...text.matchAll(/(?<![\p{L}\p{N}])'|'(?![\p{L}\p{N}])/gu)].map((m) => m.index).filter((i) => i >= start);
  if (marks.length === 2 && !inWord.test(text.slice(marks[1] + 1)) && TRACKER_IDENTIFIER.test(text.slice(start + 1, marks[1]))) return text;
  const last = text.lastIndexOf("'");
  const closed = last > start && !inWord.test(text.slice(last + 1));
  return `${text.slice(0, start)}[text]${closed ? text.slice(last + 1) : ""}`;
}

// Takes personal or location detail out of an error message. It is safe to run twice.
function trackerScrubMessage(value) {
  if (typeof value !== "string") return "";
  let text = value.slice(0, 2000).replace(/[\u0000-\u001f\u007f\s]+/g, " ").trim();
  text = text.replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"');
  text = text.replace(/\b(?:[a-z][a-z0-9+.-]*:\/\/|blob:|data:)[^\s'"`<>()]*/gi, trackerFileNameOnly);
  text = text.replace(/(^|[\s'"`(=])((?:\.{0,2}\/)[^\s'"`<>()]+)/g, (m, lead, path) => lead + trackerFileNameOnly(path));
  text = text.replace(/[?&#][\w.%-]+=[^\s'"`)]*/g, "");
  text = text.replace(/[^\s'"`<>()@]+@[^\s'"`<>()@]+\.[a-z]{2,}/gi, "[email]");
  // Quoted text is often what someone typed or a piece of data. Only a plain code name survives.
  text = text.replace(/`[^`]*(?:`|$)/g, "[text]");
  const first = text.indexOf('"');
  if (first !== -1) {
    const property = /^(.*?\bproperty )"([A-Za-z_$][\w$.]{0,39})"([^"]*)$/.exec(text);
    if (!property) {
      const last = text.lastIndexOf('"');
      text = `${text.slice(0, first)}[text]${last > first ? text.slice(last + 1) : ""}`;
    }
  }
  text = trackerScrubSingleQuoted(text);
  // Anything that could be a coordinate, then long ids, tokens and digit runs.
  text = text.replace(/-?\d+\.\d+/g, "[number]");
  text = text.replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, "[id]");
  text = text.replace(/[A-Za-z0-9_+=-]{16,}/g, (token) => (
    token.length >= 32 || /\d/.test(token) ? "[id]" : token));
  text = text.replace(/\d{6,}/g, "[id]");
  return text.slice(0, TRACKER_ERROR_MESSAGE_MAX).trim();
}

// The script's file name when it is this site's own, else "other": never a path or a query.
function trackerErrorSource(filename) {
  try {
    const url = new URL(filename, window.location.href);
    if (url.origin !== window.location.origin) return "other";
    const name = url.pathname.split("/").pop();
    return TRACKER_SCRIPT_NAME.test(name) ? name : "other";
  } catch {
    return "other";
  }
}

function trackerErrorScreen() {
  try {
    const first = window.location.pathname.split("/")[1];
    return TRACKER_SCREENS.includes(first) ? first : "other";
  } catch {
    return "other";
  }
}

// A coarse family only; the user agent itself is never sent.
function trackerDeviceFamily() {
  try {
    const agent = navigator.userAgent || "";
    if (/iPhone|iPad|iPod/.test(agent) || (/Macintosh/.test(agent) && navigator.maxTouchPoints > 1)) return "iOS";
    if (/Android/.test(agent)) return "Android";
    return /Windows|Macintosh|Linux|CrOS/.test(agent) ? "desktop" : "other";
  } catch {
    return "other";
  }
}

const _trackerErrorsSeen = new Set();
let _trackerRecordingError = false;

// Never throws and never records an error raised while recording one.
function trackerRecordError(message, filename, line, column) {
  if (_trackerRecordingError) return;
  _trackerRecordingError = true;
  try {
    if (!hasTrackingConsent()) return;
    const text = trackerScrubMessage(message);
    if (!text) return;
    const source = trackerErrorSource(filename);
    const at = (n) => (Number.isInteger(n) && n > 0 ? n : null);
    const key = [text, source, at(line), at(column)].join("|");
    if (_trackerErrorsSeen.has(key) || _trackerErrorsSeen.size >= TRACKER_ERRORS_PER_PAGE) return;
    _trackerErrorsSeen.add(key);
    const event = {
      type: "app_error",
      ts: new Date().toISOString(),
      message: text,
      source,
      line: at(line),
      column: at(column),
      screen: trackerErrorScreen(),
      device: trackerDeviceFamily(),
    };
    if (typeof APP_CACHE_VERSION === "string") event.appVersion = APP_CACHE_VERSION;
    trackerSendEvent(event);
  } catch {
    // Recording is best effort.
  } finally {
    _trackerRecordingError = false;
  }
}

// Script errors only: an image or other resource that fails to load has no message and targets the element.
function trackerOnError(event) {
  try {
    if (!event || typeof event.message !== "string" || (event.target && event.target !== window)) return;
    trackerRecordError(event.message, event.filename, event.lineno, event.colno);
  } catch {}
}

// A rejection has no file of its own, so the top stack frame supplies it; the stack itself is not kept.
// Only an Error's message or a string reason is read: other values are never serialised.
function trackerOnRejection(event) {
  try {
    const reason = event && event.reason;
    const message = typeof reason === "string" ? reason
      : reason && typeof reason.message === "string" ? `${reason.name || "Error"}: ${reason.message}`
        : "Unhandled rejection with no error message";
    const frame = reason && typeof reason.stack === "string"
      ? /([a-z][a-z0-9+.-]*:\/\/[^\s()]+?):(\d+):(\d+)/i.exec(reason.stack) : null;
    trackerRecordError(message, frame ? frame[1] : "", frame ? Number(frame[2]) : null, frame ? Number(frame[3]) : null);
  } catch {}
}

// Listening starts as this file loads, so a failure while the app boots is caught too.
if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  window.addEventListener("error", trackerOnError);
  window.addEventListener("unhandledrejection", trackerOnRejection);
}

// --- Init ---

let _trackerFlushTimer = null;

function initTracker() {
  window.addEventListener("online", trackerFlushQueue);
  // The last chance to send what is queued before the page is frozen or closed.
  window.addEventListener("pagehide", trackerFlushQueue);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") trackerFlushQueue();
  });
  if (!_trackerFlushTimer) _trackerFlushTimer = setInterval(trackerFlushQueue, TRACKER_FLUSH_INTERVAL_MS);
  if (hasTrackingConsent()) trackerFlushQueue();
  // Turned off elsewhere (a Decline on the website): what was kept for it goes too.
  else if (analyticsChoice() === "denied") setTrackingConsent(false);
}

// The server shares the message scrub and the allow-lists.
if (typeof module !== "undefined" && module.exports) {
  module.exports = { trackerScrubMessage, trackerScrubQuery, trackerTagQuery, trackerFeatureFields, TRACKER_FEATURES, TRACKER_WALK_SOURCES, TRACKER_SCREENS, TRACKER_DEVICES, TRACKER_SCRIPT_NAME };
}
