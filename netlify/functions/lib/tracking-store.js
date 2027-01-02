// Usage-tracking storage (spec-admin.md "Storage"). The layout keeps every read bounded by the
// days it asks for, however long the site has been live:
//
//   raw/<type>/<YYYY-MM-DD>/<ms>_<rand>.json   one POSTed batch, filed under its events' own day
//   daily/<type>/<YYYY-MM-DD>.json             that day's events, merged by the compaction job
//   location/<ms>_<rand>.json, click/...       the old flat layout: one blob per POST, forever,
//                                              which had to be listed in full on every admin read.
//                                              The compaction job migrates it into daily files.
//
// Daily files and admin responses are packed (see packEvents) so a day of events is one read of a
// few MB rather than tens of thousands of small blobs.
const { mapLimit } = require("./map-limit");
// The browser file that records app errors also owns the message scrub and allow-lists.
const errorRules = require("../../../js/tracker.js");

const TYPES = ["location", "click", "navigation", "walk", "error", "search", "tag", "feature"];
// Explicit navigation events (navigation_start, navigation_arrive, navigation_end) share one storage type.
const NAV_KINDS = ["start", "arrive", "end"];
// Walk events (walk_open, walk_start, walk_stage, walk_complete) share one "walk" storage type the same way.
const WALK_KINDS = ["open", "start", "stage", "complete"];
const storageType = (event) => {
  const type = event && event.type;
  if (typeof type !== "string") return type;
  if (type === "app_error") return "error";
  if (type === "search_pick") return "search";
  return type.startsWith("navigation_") ? "navigation" : type.startsWith("walk_") ? "walk" : type;
};
const DAY_MS = 24 * 60 * 60 * 1000;
const READ_CONCURRENCY = 25;
// The app queues events offline (js/tracker.js keeps the newest 500), so a batch can arrive late,
// but nothing legitimate is months old or dated in the future.
const MAX_EVENT_AGE_MS = 90 * DAY_MS;
const COORD_DP = 5; // ~1 m, finer than a phone's GPS fix

const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10);
const rawPrefix = (type, day) => `raw/${type}/${day}/`;
const dailyKey = (type, day) => `daily/${type}/${day}.json`;
const legacyPrefix = (type) => `${type}/`;

function eventMs(event) {
  const ms = Date.parse(event && event.ts);
  return Number.isFinite(ms) ? ms : null;
}

// ---- Incoming events: keep only known fields, bounded in size ----

function text(value, max) {
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return typeof value === "string" && value ? value.slice(0, max) : null;
}

function number(value) {
  if (value == null || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

// Distances are metres: finite, not negative and at most MAX_METRES (a forged huge value would
// swamp analytics), else unknown.
const MAX_METRES = 1_000_000;
function metres(value) {
  const n = number(value);
  return n == null || n < 0 || n > MAX_METRES ? null : Math.round(n * 10) / 10;
}

// A whole number from 0 to 1000 (a stop index or count), else unknown.
function whole(value) {
  const n = number(value);
  return n == null || !Number.isInteger(n) || n < 0 || n > 1000 ? null : n;
}

function coord(value, limit) {
  const n = number(value);
  if (n == null || n < -limit || n > limit) return null;
  return Number(n.toFixed(COORD_DP));
}

function sanitizeEvent(event, { now = Date.now(), maxAgeMs = MAX_EVENT_AGE_MS } = {}) {
  if (!event || typeof event !== "object") return null;
  const ms = eventMs(event);
  if (ms == null || ms > now + DAY_MS || ms < now - maxAgeMs) return null;
  // The device id is what the client generates (a UUID, or hex on old browsers): letters, digits, dashes and
  // underscores only. Anything else is not an identifier, and the admin dashboard shows it, so it is refused here.
  const uid = text(event.uid, 64);
  if (!uid || !/^[A-Za-z0-9_-]+$/.test(uid)) return null;
  const base = { type: event.type, uid, ts: new Date(ms).toISOString() };

  if (event.type === "location") {
    const lat = coord(event.lat, 90);
    const lng = coord(event.lng ?? event.lon, 180);
    if (lat == null || lng == null) return null;
    const heading = number(event.heading);
    const nav = event.navTarget && typeof event.navTarget === "object" ? event.navTarget : null;
    return {
      ...base,
      lat,
      lng,
      heading: heading == null ? null : Math.round(heading),
      navTarget: nav ? {
        id: text(nav.id, 80),
        name: text(nav.name, 120),
        type: text(nav.type, 30),
        targetLat: coord(nav.targetLat, 90),
        targetLng: coord(nav.targetLng, 180),
      } : null,
    };
  }

  if (event.type === "click") {
    return {
      ...base,
      userLat: coord(event.userLat, 90),
      userLng: coord(event.userLng, 180),
      targetLat: coord(event.targetLat, 90),
      targetLng: coord(event.targetLng, 180),
      itemType: text(event.itemType, 30),
      itemId: text(event.itemId, 80),
      itemName: text(event.itemName, 120),
      source: text(event.source, 30),
    };
  }

  const kind = typeof event.type === "string" && event.type.startsWith("navigation_") ? event.type.slice(11) : null;
  if (NAV_KINDS.includes(kind)) {
    const targetLat = coord(event.targetLat, 90);
    const targetLng = coord(event.targetLng, 180);
    if (kind !== "end" && (targetLat == null || targetLng == null)) return null;
    return {
      ...base,
      navId: text(event.navId, 80),
      navName: kind === "start" ? text(event.navName, 120) : null,
      navType: kind === "start" ? text(event.navType, 30) : null,
      targetLat: kind === "end" ? null : targetLat,
      targetLng: kind === "end" ? null : targetLng,
      userLat: coord(event.userLat, 90),
      userLng: coord(event.userLng, 180),
      routeM: kind === "start" ? metres(event.routeM) : null,
      walkedM: kind === "start" ? null : metres(event.walkedM),
      remainingM: kind === "end" ? metres(event.remainingM) : null,
      reason: kind === "end" ? text(event.reason, 30) : null,
    };
  }

  const walkKind = typeof event.type === "string" && event.type.startsWith("walk_") ? event.type.slice(5) : null;
  if (WALK_KINDS.includes(walkKind)) {
    // Only the walk's data id and how far through it: never a position.
    const walkId = text(event.walkId, 80);
    if (walkKind === "open") {
      if (!walkId) return null;
      return { ...base, walkId, ...(errorRules.TRACKER_WALK_SOURCES.includes(event.source) ? { source: event.source } : {}) };
    }
    const stageIndex = whole(event.stageIndex);
    const stageCount = whole(event.stageCount);
    if (!walkId || stageCount == null || stageCount < 1 || stageIndex == null || stageIndex >= stageCount) return null;
    return { ...base, walkId, stageIndex, stageCount };
  }

  // Search and feature events carry no position: only the fields listed here are kept.
  if (event.type === "search" || event.type === "search_pick") {
    const query = errorRules.trackerScrubQuery(event.query);
    if (!query) return null;
    if (event.type === "search") {
      const resultCount = whole(event.resultCount);
      return resultCount == null ? null : { ...base, query, resultCount };
    }
    return { ...base, query, itemType: text(event.itemType, 30), itemId: text(event.itemId, 80), itemName: text(event.itemName, 120) };
  }

  if (event.type === "tag") {
    const { tagNumber, matched } = event;
    if (typeof matched !== "boolean" || typeof tagNumber !== "string" || errorRules.trackerTagQuery(`#${tagNumber}`) !== tagNumber) return null;
    return { ...base, tagNumber, matched };
  }

  if (event.type === "feature") return { ...base, ...errorRules.trackerFeatureFields(event.feature, event.value) };

  if (event.type === "app_error") {
    // Scrubbed and allow-listed again: what a client sends is not trusted to have been.
    const message = errorRules.trackerScrubMessage(event.message);
    if (!message) return null;
    const allowed = (value, list) => (list.includes(value) ? value : "other");
    const position = (value) => (Number.isInteger(value) && value > 0 && value <= MAX_METRES ? value : null);
    return {
      ...base,
      message,
      source: typeof event.source === "string" && errorRules.TRACKER_SCRIPT_NAME.test(event.source) ? event.source : "other",
      line: position(event.line),
      column: position(event.column),
      screen: allowed(event.screen, errorRules.TRACKER_SCREENS),
      appVersion: typeof event.appVersion === "string" && /^(dev-)?v\d{1,6}$/.test(event.appVersion) ? event.appVersion : null,
      device: allowed(event.device, errorRules.TRACKER_DEVICES),
    };
  }

  return null;
}

// ---- Packed form: a shared uid (and nav target) table plus one short array per event ----

const LOCATION_FIELDS = ["lat", "lng", "heading"];
const CLICK_FIELDS = ["userLat", "userLng", "targetLat", "targetLng", "itemType", "itemId", "itemName", "source"];

const NAVIGATION_FIELDS = ["navId", "navName", "navType", "targetLat", "targetLng", "userLat", "userLng", "routeM", "walkedM", "remainingM", "reason"];

const WALK_FIELDS = ["walkId", "stageIndex", "stageCount"];

const ERROR_FIELDS = ["message", "source", "line", "column", "screen", "appVersion", "device"];

const SEARCH_FIELDS = ["query", "resultCount", "itemType", "itemId", "itemName"];
const FEATURE_FIELDS = ["feature", "value"];
const TAG_FIELDS = ["tagNumber", "matched"];

const FIELDS = { location: LOCATION_FIELDS, navigation: NAVIGATION_FIELDS, walk: WALK_FIELDS, error: ERROR_FIELDS, search: SEARCH_FIELDS, tag: TAG_FIELDS, feature: FEATURE_FIELDS };

function fieldsFor(type) {
  return FIELDS[type] || CLICK_FIELDS;
}

function packEvents(type, events) {
  const uids = [];
  const uidIndex = new Map();
  const targets = [];
  const targetIndex = new Map();
  const indexOf = (map, list, key, value) => {
    if (!map.has(key)) { map.set(key, list.length); list.push(value); }
    return map.get(key);
  };
  const fields = fieldsFor(type);
  const beta = [];
  const rows = events.map((event, i) => {
    if (event.beta === true) beta.push(i);
    const row = [indexOf(uidIndex, uids, event.uid, event.uid), eventMs(event), ...fields.map((f) => event[f] ?? null)];
    // A navigation row ends with its kind (start, arrive or end) so one table holds all three.
    if (type === "navigation") row.push(String(event.type).slice(11));
    // A walk row has its kind (open, start, stage or complete) after its fields, then an open's source if it has one.
    // The source goes last so that rows stored before it existed still read.
    if (type === "walk") row.push(String(event.type).slice(5), ...(event.source ? [event.source] : []));
    // A search row ends with its kind (search or pick).
    if (type === "search") row.push(event.type === "search_pick" ? "pick" : "search");
    if (type === "location") {
      const nav = event.navTarget;
      row.push(nav ? indexOf(targetIndex, targets, JSON.stringify(nav), nav) : -1);
    }
    return row;
  });
  // `beta` lists the indexes of rows from a beta member; it is left out when there are none, so an old
  // client (which ignores it) and a response with no beta events are unchanged.
  const packed = type === "location" ? { v: 2, type, uids, targets, rows } : { v: 2, type, uids, rows };
  if (beta.length) packed.beta = beta;
  return packed;
}

function unpackEvents(packed) {
  if (!packed || !Array.isArray(packed.rows)) return [];
  const type = packed.type;
  const fields = fieldsFor(type);
  const beta = new Set(Array.isArray(packed.beta) ? packed.beta : []);
  return packed.rows.map((row, index) => {
    const event = { type, uid: packed.uids[row[0]], ts: new Date(row[1]).toISOString() };
    if (type === "navigation") event.type = `navigation_${row[fields.length + 2]}`;
    if (type === "walk") {
      event.type = `walk_${row[fields.length + 2]}`;
      if (row[fields.length + 3]) event.source = row[fields.length + 3];
    }
    if (type === "search") event.type = row[fields.length + 2] === "pick" ? "search_pick" : "search";
    if (type === "error") event.type = "app_error";
    fields.forEach((field, i) => { event[field] = row[i + 2]; });
    if (type === "location") {
      const t = row[fields.length + 2];
      event.navTarget = t >= 0 ? packed.targets[t] : null;
    }
    if (beta.has(index)) event.beta = true;
    return event;
  });
}

// A crash between writing a daily file and deleting the batches it absorbed would merge those
// batches twice on the next run; an event's own fields identify it well enough to drop the copy.
function eventIdentity(event) {
  return [event.type, event.uid, event.ts, event.lat ?? event.userLat, event.lng ?? event.userLng, event.itemId ?? event.navId ?? event.walkId ?? "", event.stageIndex ?? "", event.query ?? "", event.tagNumber ?? "", event.feature ?? "", event.value ?? "", event.message ?? "", event.source ?? "", event.line ?? "", event.column ?? ""].join("|");
}

function mergeEvents(...lists) {
  const seen = new Set();
  const merged = [];
  for (const list of lists) {
    for (const event of list) {
      const id = eventIdentity(event);
      if (seen.has(id)) continue;
      seen.add(id);
      merged.push(event);
    }
  }
  return merged.sort((a, b) => eventMs(a) - eventMs(b));
}

// ---- Store adapter: the Netlify Blobs store, or any object with the same five methods ----

function blobAdapter(store) {
  return {
    getJSON: (key) => store.get(key, { type: "json" }),
    setJSON: (key, value) => store.setJSON(key, value),
    delete: (key) => store.delete(key),
    async listKeys(prefix) {
      const keys = [];
      let cursor;
      do {
        const page = await store.list({ prefix, ...(cursor ? { cursor } : {}) });
        keys.push(...(page.blobs || []).map((b) => b.key));
        cursor = page.cursor;
      } while (cursor);
      return keys;
    },
    // One page only, so the legacy migration never has to list the whole old layout in one run.
    async firstPageKeys(prefix) {
      const pages = store.list({ prefix, paginate: true });
      if (pages && typeof pages[Symbol.asyncIterator] === "function") {
        for await (const page of pages) return (page.blobs || []).map((b) => b.key);
        return [];
      }
      return ((await pages).blobs || []).map((b) => b.key);
    },
  };
}

// ---- Write ----

async function storeBatch(adapter, events, { now = Date.now(), rand = Math.random().toString(36).slice(2, 8) } = {}) {
  const groups = new Map();
  for (const event of events) {
    const group = `${storageType(event)}|${dayOf(eventMs(event))}`;
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push(event);
  }
  const keys = [...groups.keys()].map((group, i) => {
    const [type, day] = group.split("|");
    return `${rawPrefix(type, day)}${now}_${rand}${i}.json`;
  });
  await Promise.all([...groups.values()].map((list, i) => adapter.setJSON(keys[i], list)));
  return keys;
}

// ---- Read ----

// A key whose read throws is left out of `read`, so compaction (which deletes what it read) leaves it for
// the next run instead of deleting events it never saw. A key that reads as missing is already gone.
async function readKeysUntil(adapter, keys, deadline, clock) {
  const read = [];
  let partial = false;
  await mapLimit(keys, READ_CONCURRENCY, async (key) => {
    if (clock() > deadline) { partial = true; return; }
    let value;
    try {
      value = await adapter.getJSON(key);
    } catch {
      return;
    }
    read.push({ key, events: Array.isArray(value) ? value : [] });
  });
  return { read, partial };
}

// Raw batches first, the daily file last. Compaction writes the daily file before deleting the batches
// it absorbed, so a batch gone by the time it is read is already in the daily file read after it, and
// one read before it went is de-duplicated against that file. A daily file that fails to read marks the
// day partial rather than quietly showing only its uncompacted batches.
async function readDay(adapter, type, day, deadline, clock) {
  const rawKeys = await adapter.listKeys(rawPrefix(type, day));
  const { read, partial } = await readKeysUntil(adapter, rawKeys, deadline, clock);
  let daily = null;
  let dailyFailed = false;
  try {
    daily = await adapter.getJSON(dailyKey(type, day));
  } catch {
    dailyFailed = true;
  }
  return { events: mergeEvents(unpackEvents(daily), ...read.map((r) => r.events)), partial: partial || dailyFailed };
}

// Rough size of an event once packed into the admin response.
function packedSize(event) {
  if (event.type === "location") return 48;
  if (storageType(event) === "error") return 100 + JSON.stringify([event.message, event.source]).length;
  if (storageType(event) === "navigation") return 120 + JSON.stringify([event.navId, event.navName, event.navType, event.reason]).length;
  if (storageType(event) === "walk") return 80 + String(event.walkId).length;
  if (storageType(event) === "search") return 80 + JSON.stringify([event.query, event.itemType, event.itemId, event.itemName]).length;
  if (storageType(event) === "feature" || storageType(event) === "tag") return 80;
  return 64 + JSON.stringify([event.itemType, event.itemId, event.itemName, event.source]).length;
}

// Newest day first, a few days at a time, until the window, the time budget or the response size
// runs out. A response bigger than Netlify's 6 MB limit fails outright, so the size budget sits
// well under it, and the newest events win when a single day is bigger than that. When reading stops
// part-way through a day, that day's events are still returned (dropping them would return nothing
// when a single day is over budget), and `oldestDayIncomplete` says the earliest day is only in part.
// Newest first; the caller reverses to oldest first. Events in the same millisecond keep a fixed
// order: an arrive or end comes before a start, so a "changed" end is never read after the start of
// the next journey (which would close the old one without its data).
const NAV_ORDER = { navigation_arrive: 0, navigation_end: 1, navigation_start: 2 };
function newestFirst(a, b) {
  return (eventMs(b) - eventMs(a)) || ((NAV_ORDER[b.type] ?? 0) - (NAV_ORDER[a.type] ?? 0));
}

async function readWindow(adapter, { windowDays, now = Date.now(), budgetMs = 7000, maxBytes = 4_500_000, clock = Date.now, dayGroup = 3, calendar = false } = {}) {
  const deadline = clock() + budgetMs;
  // A window of N days is the last N*24 hours, which reaches into N+1 UTC days: the oldest one is read
  // only for its tail, and events before the cutoff are dropped. `calendar` (days=all) reads exactly the
  // days given, untrimmed.
  const rolling = Number.isFinite(windowDays) && !calendar;
  const cutoff = rolling ? now - windowDays * DAY_MS : null;
  const days = Array.from({ length: rolling ? windowDays + 1 : windowDays }, (_, i) => dayOf(now - i * DAY_MS));
  const kept = Object.fromEntries(TYPES.map((type) => [type, []]));
  let bytes = 0;
  let partial = false;
  let oldestDay = null;
  let oldestDayIncomplete = false;

  outer:
  for (let i = 0; i < days.length; i += dayGroup) {
    if (clock() > deadline) { partial = true; break; }
    const group = days.slice(i, i + dayGroup);
    const results = await Promise.all(group.map(async (day) => {
      return { day, reads: await Promise.all(TYPES.map((type) => readDay(adapter, type, day, deadline, clock))) };
    }));
    for (const result of results) {
      const events = result.reads.flatMap((read) => read.events)
        .filter((event) => cutoff == null || eventMs(event) == null || eventMs(event) >= cutoff)
        .sort(newestFirst);
      for (const event of events) {
        const size = packedSize(event);
        if (bytes + size > maxBytes) { partial = true; oldestDay = result.day; oldestDayIncomplete = true; break outer; }
        bytes += size;
        kept[storageType(event)].push(event);
      }
      oldestDay = result.day;
      if (result.reads.some((read) => read.partial)) { partial = true; oldestDayIncomplete = true; break outer; }
    }
  }

  return { locations: kept.location.reverse(), clicks: kept.click.reverse(), navigation: kept.navigation.reverse(), walks: kept.walk.reverse(), errors: kept.error.reverse(), searches: kept.search.reverse(), tags: kept.tag.reverse(), features: kept.feature.reverse(), partial, oldestDay, oldestDayIncomplete };
}

// ---- Compaction (track-compact-scheduled.js) ----

// A failed read of the existing daily file must stop the merge: writing over it with only the new events
// would lose the whole day. The error ends this run with the batches still in place for the next one.
async function mergeIntoDaily(adapter, type, day, events) {
  const existing = unpackEvents(await adapter.getJSON(dailyKey(type, day)));
  await adapter.setJSON(dailyKey(type, day), packEvents(type, mergeEvents(existing, events)));
}

// Folds raw batches into daily files, migrates a page of the old flat layout, and drops data past the
// retention period. Each step stops at the deadline and leaves the rest for the next run; a batch is
// deleted only after the daily file holding its events has been written.
//
// Every raw batch is swept, whatever day it is filed under: an offline queue can deliver events weeks
// late, and those must be merged (or, past retention, deleted) like any other. Listing all of `raw/`
// stays cheap because this job runs every ten minutes, so it only ever holds the last few minutes'
// batches plus the odd late one.
async function compact(adapter, { now = Date.now(), budgetMs = 20000, clock = Date.now, retentionDays = null } = {}) {
  const deadline = clock() + budgetMs;
  const summary = { compacted: 0, migrated: 0, expired: 0, partial: false };
  const remove = (keys) => mapLimit(keys, READ_CONCURRENCY, (key) => adapter.delete(key).catch(() => {}));
  const cutoff = retentionDays ? dayOf(now - retentionDays * DAY_MS) : null;

  for (const type of TYPES) {
    if (clock() > deadline) { summary.partial = true; return summary; }
    const byDay = new Map();
    for (const key of await adapter.listKeys(`raw/${type}/`)) {
      const day = key.split("/")[2];
      if (!byDay.has(day)) byDay.set(day, []);
      byDay.get(day).push(key);
    }
    for (const day of [...byDay.keys()].sort().reverse()) {
      if (clock() > deadline) { summary.partial = true; return summary; }
      const keys = byDay.get(day);
      if (cutoff && day < cutoff) {
        await remove(keys);
        summary.expired += keys.length;
        continue;
      }
      const { read, partial } = await readKeysUntil(adapter, keys, deadline, clock);
      if (read.length) {
        await mergeIntoDaily(adapter, type, day, read.flatMap((r) => r.events));
        await remove(read.map((r) => r.key));
        summary.compacted += read.length;
      }
      if (partial) { summary.partial = true; return summary; }
    }
  }

  for (const type of TYPES) {
    if (clock() > deadline) { summary.partial = true; return summary; }
    const keys = await adapter.firstPageKeys(legacyPrefix(type));
    if (!keys.length) continue;
    const { read, partial } = await readKeysUntil(adapter, keys, deadline, clock);
    const byDay = new Map();
    for (const { events } of read) {
      for (const raw of events) {
        // Old batches predate the age check, so keep them whatever their date.
        const event = sanitizeEvent({ ...raw, type: type === "navigation" || type === "walk" ? raw.type : type }, { now, maxAgeMs: Number.POSITIVE_INFINITY });
        if (!event) continue;
        const day = dayOf(eventMs(event));
        if (!byDay.has(day)) byDay.set(day, []);
        byDay.get(day).push(event);
      }
    }
    for (const [day, events] of byDay) await mergeIntoDaily(adapter, type, day, events);
    await remove(read.map((r) => r.key));
    summary.migrated += read.length;
    if (partial) { summary.partial = true; return summary; }
  }

  if (cutoff) {
    for (const type of TYPES) {
      const expired = (await adapter.listKeys(`daily/${type}/`))
        .filter((key) => key.slice(`daily/${type}/`.length, -".json".length) < cutoff);
      await remove(expired);
      summary.expired += expired.length;
    }
  }

  return summary;
}

// ---- One-time copy of the history filed in the wrong store (track-compact-scheduled.js) ----

// Outside every prefix the layout uses, so nothing reads or compacts it as events.
const COPY_MARKER_KEY = "migration/tracking-dev.json";

const LEGACY_TRIES = 3;

// Copies `source`'s days into `target`, one day-file at a time, until `deadline`. Additive and resumable:
// nothing is deleted or changed in `source`, and a day is marked done only once all of it was read and
// written. Each day is written as one raw batch under a fixed key, so the target's own compaction merges
// and de-duplicates it and the copy never rewrites a daily file.
//
// The first run only fixes the cutoff. Events from then on reached `source` as preview traffic and are
// never copied; waiting a run also lets the last writes settle before they are read.
async function copyHistory(source, target, { now = Date.now(), deadline = Infinity, clock = Date.now, retentionDays = null } = {}) {
  // A failed read of the marker throws: reading it as absent would move the cutoff.
  const marker = await target.getJSON(COPY_MARKER_KEY);
  if (!marker) {
    await target.setJSON(COPY_MARKER_KEY, { cutoffMs: now, done: [], complete: false });
    return { copied: 0, complete: false };
  }
  const summary = { copied: 0, complete: Boolean(marker.complete) };
  if (marker.complete) return summary;

  // The old one-blob-per-POST layout has to be in daily files first (compact() migrates it a page a run). A file
  // that cannot be parsed would never leave that layout, so it is logged, recorded in the marker and passed over. Any
  // other read failure waits for a later run, and is passed over the same way once it has failed on LEGACY_TRIES runs.
  const failures = marker.failures || {};
  let waiting = false;
  let failed = false;
  const skipped = new Set(marker.skipped || []);
  legacy:
  for (const type of TYPES) {
    for (const key of await source.firstPageKeys(legacyPrefix(type))) {
      if (skipped.has(key)) continue;
      try {
        await source.getJSON(key);
        waiting = true;
        break legacy;
      } catch (error) {
        failed = true;
        failures[key] = (failures[key] || 0) + 1;
        if (error instanceof SyntaxError || failures[key] >= LEGACY_TRIES) {
          console.warn("track-copy-legacy-skipped", key, error && error.message);
          skipped.add(key);
        } else {
          console.warn("track-copy-legacy-retry", key, error && error.message);
          waiting = true;
        }
      }
    }
  }
  if (failed) {
    Object.assign(marker, { failures, skipped: [...skipped] });
    await target.setJSON(COPY_MARKER_KEY, marker);
  }
  if (waiting) return summary;

  const oldest = retentionDays ? dayOf(now - retentionDays * DAY_MS) : "";
  const newest = dayOf(marker.cutoffMs);
  const done = new Set(marker.done);
  const pending = [];
  for (const type of TYPES) {
    const days = [
      ...(await source.listKeys(`daily/${type}/`)).map((key) => key.split("/")[2].replace(/\.json$/, "")),
      ...(await source.listKeys(`raw/${type}/`)).map((key) => key.split("/")[2]),
    ];
    for (const day of new Set(days)) {
      if (day >= oldest && day <= newest && !done.has(`${type}/${day}`)) pending.push({ type, day });
    }
  }
  pending.sort((a, b) => b.day.localeCompare(a.day));

  let left = pending.length;
  for (const { type, day } of pending) {
    if (clock() > deadline) break;
    try {
      const rawKeys = await source.listKeys(rawPrefix(type, day));
      const { read } = await readKeysUntil(source, rawKeys, deadline, clock);
      if (read.length !== rawKeys.length) continue;
      const daily = unpackEvents(await source.getJSON(dailyKey(type, day)));
      const events = mergeEvents(daily, ...read.map((r) => r.events)).filter((e) => eventMs(e) < marker.cutoffMs);
      if (events.length) await target.setJSON(`${rawPrefix(type, day)}copy-tracking-dev.json`, events);
      done.add(`${type}/${day}`);
      await target.setJSON(COPY_MARKER_KEY, { ...marker, done: [...done] });
      summary.copied += 1;
      left -= 1;
    } catch (error) {
      console.warn("track-copy-day-failed", type, day, error && error.message);
    }
  }
  if (!left) {
    await target.setJSON(COPY_MARKER_KEY, { ...marker, done: [...done], complete: true });
    summary.complete = true;
  }
  return summary;
}

module.exports = {
  TYPES,
  COPY_MARKER_KEY,
  copyHistory,
  DAY_MS,
  dayOf,
  dailyKey,
  rawPrefix,
  sanitizeEvent,
  storageType,
  packEvents,
  unpackEvents,
  mergeEvents,
  blobAdapter,
  storeBatch,
  readWindow,
  compact,
};
