/**
 * Usage tracking storage: netlify/functions/track.js and lib/tracking-store.js.
 *
 * The admin read used to list every blob ever written (one per POST, forever) before it could
 * apply its window, so it slowed down with every day the site was live and eventually timed out.
 * These tests drive the handler and the compaction job against an in-memory store and assert what
 * a caller sees: what is stored, what an admin read returns, and which parts of the store a read
 * has to touch.
 */

"use strict";

process.env.ADMIN_PASSWORD = "admin-pw";

const test = require("node:test");
const assert = require("node:assert");

const track = require("../netlify/functions/track.js");
const tracking = require("../netlify/functions/lib/tracking-store.js");

const DAY = 24 * 60 * 60 * 1000;

function memoryStore({ pageSize = 1000 } = {}) {
  const blobs = new Map();
  const listed = [];
  return {
    blobs,
    listed,
    async getJSON(key) { return blobs.has(key) ? JSON.parse(blobs.get(key)) : null; },
    async setJSON(key, value) { blobs.set(key, JSON.stringify(value)); },
    async delete(key) { blobs.delete(key); },
    async listKeys(prefix) { listed.push(prefix); return [...blobs.keys()].filter((k) => k.startsWith(prefix)).sort(); },
    async firstPageKeys(prefix) { listed.push(prefix); return [...blobs.keys()].filter((k) => k.startsWith(prefix)).sort().slice(0, pageSize); },
  };
}

function location(uid, ms, extra = {}) {
  return { type: "location", uid, ts: new Date(ms).toISOString(), lat: 51.65, lng: 0.04, heading: 90, navTarget: null, ...extra };
}

function click(uid, ms, extra = {}) {
  return { type: "click", uid, ts: new Date(ms).toISOString(), userLat: 51.65, userLng: 0.04, targetLat: 51.66, targetLng: 0.05, itemType: "tree", itemId: "r1", itemName: "Oak", source: "map", ...extra };
}

let ipSeq = 0;
function post(events, { ip = `10.0.0.${++ipSeq}`, body } = {}) {
  return track.handler({
    httpMethod: "POST",
    headers: { "x-nf-client-connection-ip": ip },
    body: body ?? JSON.stringify({ events }),
  });
}

async function adminRead(days) {
  const result = await track.handler({
    httpMethod: "GET",
    headers: { authorization: "Bearer admin-pw" },
    queryStringParameters: days ? { days: String(days) } : {},
  });
  const body = JSON.parse(result.body);
  return { status: result.statusCode, meta: body.meta, locations: tracking.unpackEvents(body.locations), clicks: tracking.unpackEvents(body.clicks) };
}

test("parseWindowDays defaults to 30 days when no days param is given", () => {
  assert.strictEqual(track.parseWindowDays({ queryStringParameters: {} }), track.DEFAULT_WINDOW_DAYS);
  assert.strictEqual(track.parseWindowDays({ queryStringParameters: null }), track.DEFAULT_WINDOW_DAYS);
});

test("parseWindowDays honours an explicit numeric days param, and treats days=all as no window", () => {
  assert.strictEqual(track.parseWindowDays({ queryStringParameters: { days: "7" } }), 7);
  assert.strictEqual(track.parseWindowDays({ queryStringParameters: { days: "all" } }), null);
  for (const days of ["0", "-5", "nope", ""]) {
    assert.strictEqual(track.parseWindowDays({ queryStringParameters: { days } }), track.DEFAULT_WINDOW_DAYS);
  }
});

test("an admin read with no credentials is rejected", async () => {
  const result = await track.handler({ httpMethod: "GET", queryStringParameters: {} });
  assert.strictEqual(result.statusCode, 401);
});

test("a posted batch is stored and comes back on the admin read", async () => {
  track.setStore(memoryStore());
  const now = Date.now();
  const stored = await post([location("u1", now - 60_000), click("u1", now - 30_000)]);
  assert.strictEqual(stored.statusCode, 200);
  assert.strictEqual(JSON.parse(stored.body).stored, 2);

  const read = await adminRead(1);
  assert.strictEqual(read.status, 200);
  assert.deepStrictEqual(read.locations.map((e) => [e.uid, e.lat, e.lng, e.heading]), [["u1", 51.65, 0.04, 90]]);
  assert.deepStrictEqual(read.clicks.map((e) => [e.uid, e.itemId, e.itemName]), [["u1", "r1", "Oak"]]);
});

test("unknown fields and malformed events are dropped rather than stored", async () => {
  const store = memoryStore();
  track.setStore(store);
  const now = Date.now();
  const result = await post([
    location("u1", now, { secret: "x".repeat(10_000) }),
    location("u2", now, { lat: "not a number" }),
    { type: "pageview", uid: "u3", ts: new Date(now).toISOString() },
    location("u4", now + 10 * DAY),
  ]);
  assert.strictEqual(JSON.parse(result.body).stored, 1);
  const read = await adminRead(1);
  assert.deepStrictEqual(read.locations.map((e) => e.uid), ["u1"]);
  assert.strictEqual(read.locations[0].secret, undefined);
});

test("a batch too big for the app to have sent is refused", async () => {
  track.setStore(memoryStore());
  const now = Date.now();
  const tooMany = Array.from({ length: track.MAX_EVENTS_PER_REQUEST + 1 }, (_, i) => location("u1", now - i));
  assert.strictEqual((await post(tooMany)).statusCode, 413);
  assert.strictEqual((await post(null, { body: JSON.stringify({ events: [], pad: "x".repeat(300 * 1024) }) })).statusCode, 413);
});

test("one address sending far more than a phone would is told to slow down", async () => {
  process.env.TRACK_LIMIT_PER_IP = "2";
  try {
    track.setStore(memoryStore());
    const now = Date.now();
    assert.strictEqual((await post([location("u1", now)], { ip: "192.0.2.1" })).statusCode, 200);
    assert.strictEqual((await post([location("u1", now + 1)], { ip: "192.0.2.1" })).statusCode, 200);
    const third = await post([location("u1", now + 2)], { ip: "192.0.2.1" });
    assert.strictEqual(third.statusCode, 429);
    assert.ok(Number(third.headers["Retry-After"]) > 0);
    assert.strictEqual((await post([location("u2", now)], { ip: "192.0.2.2" })).statusCode, 200, "another address is unaffected");
  } finally {
    delete process.env.TRACK_LIMIT_PER_IP;
  }
});

test("an admin read only looks at the days in its window, however much history is stored", async () => {
  const store = memoryStore();
  track.setStore(store);
  const now = Date.now();
  for (let d = 0; d < 60; d += 1) await tracking.storeBatch(store, [location("u1", now - d * DAY - 1000)], { now: now - d * DAY });
  await store.setJSON("location/1700000000000_old.json", [location("u0", 1700000000000)]);
  store.listed.length = 0;

  const read = await adminRead(7);
  assert.strictEqual(read.locations.length, 7);
  // The 7 days back plus the day the 7 * 24 hour cutoff falls in, which is read for its tail only.
  const days = new Set(Array.from({ length: 8 }, (_, i) => tracking.dayOf(now - i * DAY)));
  for (const prefix of store.listed) {
    assert.ok([...days].some((day) => prefix.endsWith(`${day}/`)), `listed ${prefix}, outside the 7-day window`);
  }
});

test("when a window holds more than one response can carry, the newest events are returned and the read says where it stopped", async () => {
  const store = memoryStore();
  const now = Date.now();
  for (let d = 0; d < 5; d += 1) {
    await tracking.storeBatch(store, Array.from({ length: 10 }, (_, i) => location(`u${i}`, now - d * DAY - i * 1000)), { now });
  }
  const result = await tracking.readWindow(store, { windowDays: 5, now, maxBytes: 48 * 25 });
  assert.strictEqual(result.partial, true);
  assert.strictEqual(result.locations.length, 25);
  assert.strictEqual(result.oldestDay, tracking.dayOf(now - 2 * DAY));
  assert.strictEqual(result.oldestDayIncomplete, true, "the read stopped inside that day, and says so");
  const newest = Math.max(...result.locations.map((e) => Date.parse(e.ts)));
  assert.strictEqual(newest, now, "the newest event is kept");
});

test("compaction folds a day's batches into one daily file without changing what the admin sees", async () => {
  const store = memoryStore();
  track.setStore(store);
  const now = Date.now();
  for (let i = 0; i < 5; i += 1) await tracking.storeBatch(store, [location("u1", now - i * 60_000), click("u1", now - i * 60_000)], { now: now + i });
  const before = await adminRead(1);

  const summary = await tracking.compact(store, { now });
  assert.strictEqual(summary.compacted, 10);
  assert.deepStrictEqual([...store.blobs.keys()].filter((k) => k.startsWith("raw/")), [], "raw batches are removed once merged");
  assert.ok(store.blobs.has(tracking.dailyKey("location", tracking.dayOf(now))));

  const after = await adminRead(1);
  assert.deepStrictEqual(after.locations, before.locations);
  assert.deepStrictEqual(after.clicks, before.clicks);
});

test("a batch merged twice (a crash before its raw blob was deleted) is not counted twice", async () => {
  const store = memoryStore();
  const now = Date.now();
  const keys = await tracking.storeBatch(store, [location("u1", now)], { now });
  const copy = store.blobs.get(keys[0]);
  await tracking.compact(store, { now });
  store.blobs.set(keys[0], copy);
  await tracking.compact(store, { now });
  const result = await tracking.readWindow(store, { windowDays: 1, now });
  assert.strictEqual(result.locations.length, 1);
});

test("compaction that runs out of time leaves the rest for its next run and loses nothing", async () => {
  const store = memoryStore();
  const now = Date.now();
  for (let i = 0; i < 60; i += 1) await tracking.storeBatch(store, [location(`u${i}`, now - i * 1000)], { now: now + i });
  let clock = 0;
  const first = await tracking.compact(store, { now, budgetMs: 5, clock: () => (clock += 1) });
  assert.strictEqual(first.partial, true);
  assert.ok(first.compacted > 0 && first.compacted < 60);
  await tracking.compact(store, { now });
  const result = await tracking.readWindow(store, { windowDays: 1, now });
  assert.strictEqual(result.locations.length, 60);
});

test("the old one-blob-per-POST layout is migrated into daily files a page at a time", async () => {
  const store = memoryStore({ pageSize: 2 });
  const now = Date.now();
  const old = now - 3 * DAY;
  for (let i = 0; i < 3; i += 1) await store.setJSON(`location/${old + i}_abc${i}.json`, [{ uid: `u${i}`, ts: new Date(old + i).toISOString(), lat: 51.6, lng: 0.05 }]);
  await store.setJSON(`click/${old}_abc.json`, [{ uid: "u0", ts: new Date(old).toISOString(), itemType: "tree", itemId: "r9" }]);

  const first = await tracking.compact(store, { now });
  assert.strictEqual(first.migrated, 3, "one page of each old prefix per run");
  await tracking.compact(store, { now });
  assert.deepStrictEqual([...store.blobs.keys()].filter((k) => /^(location|click)\//.test(k)), []);

  const result = await tracking.readWindow(store, { windowDays: 5, now });
  assert.deepStrictEqual(result.locations.map((e) => e.uid), ["u0", "u1", "u2"]);
  assert.deepStrictEqual(result.clicks.map((e) => e.itemId), ["r9"]);
});

test("daily files older than the retention period are deleted and newer ones kept", async () => {
  const store = memoryStore();
  const now = Date.now();
  for (const age of [10, 400, 500]) {
    await store.setJSON(tracking.dailyKey("location", tracking.dayOf(now - age * DAY)), tracking.packEvents("location", [location("u1", now - age * DAY)]));
  }
  const summary = await tracking.compact(store, { now, retentionDays: 365 });
  assert.strictEqual(summary.expired, 2);
  const result = await tracking.readWindow(store, { windowDays: 30, now });
  assert.strictEqual(result.locations.length, 1);
});

test("retention defaults to a year, and TRACKING_RETENTION_DAYS=0 keeps everything", () => {
  assert.strictEqual(track.retentionDays({}), 365);
  assert.strictEqual(track.retentionDays({ TRACKING_RETENTION_DAYS: "90" }), 90);
  assert.strictEqual(track.retentionDays({ TRACKING_RETENTION_DAYS: "0" }), null);
});

test("a batch spanning midnight files each event under its own day", async () => {
  const store = memoryStore();
  track.setStore(store);
  const midnight = Date.parse(`${tracking.dayOf(Date.now())}T00:00:00Z`);
  await post([location("u1", midnight - 60_000), location("u1", midnight + 60_000)]);
  const days = [...store.blobs.keys()].filter((k) => k.startsWith("raw/")).map((k) => k.split("/")[2]).sort();
  assert.deepStrictEqual(days, [tracking.dayOf(midnight - 60_000), tracking.dayOf(midnight)]);
  assert.strictEqual((await adminRead(2)).locations.length, 2);
});

test("days=all reads back as far as the retention period and no further", async () => {
  process.env.TRACKING_RETENTION_DAYS = "10";
  try {
    const store = memoryStore();
    track.setStore(store);
    const now = Date.now();
    for (const age of [0, 5, 9, 20]) await tracking.storeBatch(store, [location(`age${age}`, now - age * DAY)], { now });
    store.listed.length = 0;
    const read = await track.handler({ httpMethod: "GET", headers: { authorization: "Bearer admin-pw" }, queryStringParameters: { days: "all" } });
    const body = JSON.parse(read.body);
    assert.strictEqual(body.meta.windowDays, null);
    assert.deepStrictEqual(tracking.unpackEvents(body.locations).map((e) => e.uid).sort(), ["age0", "age5", "age9"]);
    assert.strictEqual(new Set(store.listed.map((p) => p.split("/")[2])).size, 10, "ten days listed, not the whole store");
  } finally {
    delete process.env.TRACKING_RETENTION_DAYS;
  }
});

test("the scheduled compaction job folds batches into daily files and applies the configured retention", async () => {
  const compactJob = require("../netlify/functions/track-compact-scheduled.js");
  process.env.TRACKING_RETENTION_DAYS = "30";
  const log = console.log;
  try {
    const store = memoryStore();
    track.setStore(store);
    const now = Date.now();
    await tracking.storeBatch(store, [location("u1", now)], { now });
    await store.setJSON(tracking.dailyKey("location", tracking.dayOf(now - 40 * DAY)), tracking.packEvents("location", [location("old", now - 40 * DAY)]));
    console.log = () => {};
    const result = await compactJob.handler({});
    console.log = log;
    const summary = JSON.parse(result.body);
    assert.strictEqual(summary.compacted, 1);
    assert.strictEqual(summary.expired, 1);
    assert.deepStrictEqual([...store.blobs.keys()].filter((k) => k.startsWith("raw/")), []);
    assert.deepStrictEqual((await adminRead(1)).locations.map((e) => e.uid), ["u1"]);
  } finally {
    console.log = log;
    delete process.env.TRACKING_RETENTION_DAYS;
  }
});

// Config invariant: a *-scheduled function with no schedule in netlify.toml is deployed but never runs, which
// for the tracking compaction job means the store silently goes back to growing without bound.
test("every scheduled function, the tracking compaction job included, has a schedule in netlify.toml", () => {
  const fs = require("fs");
  const path = require("path");
  const toml = fs.readFileSync(path.join(__dirname, "..", "netlify.toml"), "utf8");
  const scheduled = fs.readdirSync(path.join(__dirname, "..", "netlify", "functions")).filter((f) => f.endsWith("-scheduled.js")).map((f) => f.replace(/\.js$/, ""));
  assert.ok(scheduled.includes("track-compact-scheduled"));
  for (const name of scheduled) {
    assert.match(toml, new RegExp(`\\[functions\\."${name}"\\]\\s*\\n\\s*schedule = "[^"]+"`), `${name} has a schedule`);
  }
});

test("a batch delivered weeks late is merged into its day like any other", async () => {
  const store = memoryStore();
  const now = Date.now();
  const late = now - 30 * DAY;
  await tracking.storeBatch(store, [location("late-u", late)], { now });
  await tracking.compact(store, { now, retentionDays: 365 });
  assert.deepStrictEqual([...store.blobs.keys()].filter((k) => k.startsWith("raw/")), [], "no raw batch is left behind");
  assert.ok(store.blobs.has(tracking.dailyKey("location", tracking.dayOf(late))));
});

test("a late batch filed under a day past retention is deleted rather than kept", async () => {
  const store = memoryStore();
  const now = Date.now();
  // Written directly: the endpoint itself refuses events this old, but a batch can outlive its day.
  await store.setJSON(`${tracking.rawPrefix("location", tracking.dayOf(now - 400 * DAY))}1_x.json`, [location("old", now - 400 * DAY)]);
  const summary = await tracking.compact(store, { now, retentionDays: 365 });
  assert.strictEqual(summary.expired, 1);
  assert.deepStrictEqual([...store.blobs.keys()], []);
});

test("a raw batch that fails to read is kept for the next run, never deleted unseen", async () => {
  const store = memoryStore();
  const now = Date.now();
  const keys = await tracking.storeBatch(store, [location("u1", now)], { now });
  const getJSON = store.getJSON;
  store.getJSON = async (key) => { if (key === keys[0]) throw new Error("blobs hiccup"); return getJSON(key); };
  await tracking.compact(store, { now });
  assert.ok(store.blobs.has(keys[0]), "the batch is still there");
  store.getJSON = getJSON;
  await tracking.compact(store, { now });
  assert.deepStrictEqual((await tracking.readWindow(store, { windowDays: 1, now })).locations.map((e) => e.uid), ["u1"]);
});

test("a daily file that fails to read is never overwritten with only the new events", async () => {
  const store = memoryStore();
  const now = Date.now();
  await tracking.storeBatch(store, [location("first", now - 60_000)], { now });
  await tracking.compact(store, { now });
  const raw = await tracking.storeBatch(store, [location("second", now)], { now: now + 1 });
  const getJSON = store.getJSON;
  store.getJSON = async (key) => { if (key.startsWith("daily/")) throw new Error("blobs hiccup"); return getJSON(key); };
  await assert.rejects(tracking.compact(store, { now }), /hiccup/);
  store.getJSON = getJSON;
  assert.ok(store.blobs.has(raw[0]), "the new batch waits for the next run");
  await tracking.compact(store, { now });
  const uids = (await tracking.readWindow(store, { windowDays: 1, now })).locations.map((e) => e.uid);
  assert.deepStrictEqual(uids, ["first", "second"]);
});

test("a read that reaches the end of its window says its earliest day is complete", async () => {
  const store = memoryStore();
  const now = Date.now();
  await tracking.storeBatch(store, [location("u1", now)], { now });
  const result = await tracking.readWindow(store, { windowDays: 2, now });
  assert.strictEqual(result.partial, false);
  assert.strictEqual(result.oldestDayIncomplete, false);
});

test("a read that runs out of time inside a day marks that day as only partly read", async () => {
  const store = memoryStore();
  const now = Date.now();
  for (let i = 0; i < 60; i += 1) await tracking.storeBatch(store, [location(`u${i}`, now - i * 1000)], { now: now + i });
  let clock = 0;
  const result = await tracking.readWindow(store, { windowDays: 3, now, budgetMs: 5, clock: () => (clock += 1) });
  assert.strictEqual(result.partial, true);
  assert.strictEqual(result.oldestDay, tracking.dayOf(now));
  assert.strictEqual(result.oldestDayIncomplete, true);
});

test("an admin read that overlaps a compaction run still returns every event", async () => {
  const inner = memoryStore();
  const now = Date.now();
  for (let i = 0; i < 3; i += 1) await tracking.storeBatch(inner, [location(`u${i}`, now - i * 1000)], { now: now + i });
  // Compaction lands just after the read has listed the raw batches: they are merged and deleted.
  let compacted = false;
  const store = {
    ...inner,
    async listKeys(prefix) {
      const keys = await inner.listKeys(prefix);
      if (!compacted && prefix.startsWith("raw/location/")) { compacted = true; await tracking.compact(inner, { now }); }
      return keys;
    },
  };
  const result = await tracking.readWindow(store, { windowDays: 1, now });
  assert.ok(compacted);
  assert.deepStrictEqual(result.locations.map((e) => e.uid).sort(), ["u0", "u1", "u2"]);
});

test("a daily file that fails to read marks the day incomplete instead of quietly showing fewer events", async () => {
  const store = memoryStore();
  const now = Date.now();
  await tracking.storeBatch(store, [location("u1", now)], { now });
  await tracking.compact(store, { now });
  const getJSON = store.getJSON;
  store.getJSON = async (key) => { if (key.startsWith("daily/")) throw new Error("blobs hiccup"); return getJSON(key); };
  const result = await tracking.readWindow(store, { windowDays: 3, now });
  assert.strictEqual(result.partial, true);
  assert.strictEqual(result.oldestDayIncomplete, true);
  assert.strictEqual(result.oldestDay, tracking.dayOf(now));
});

test("the admin read takes the password from the Authorization header only, never from the address", async () => {
  track.setStore(memoryStore());
  const byAddress = await track.handler({ httpMethod: "GET", headers: {}, queryStringParameters: { days: "all", pw: "admin-pw" } });
  assert.strictEqual(byAddress.statusCode, 401, "a password in the URL would be written to logs and history");
  const byHeader = await track.handler({ httpMethod: "GET", headers: { authorization: "Bearer admin-pw" }, queryStringParameters: { days: "all" } });
  assert.strictEqual(byHeader.statusCode, 200);
});

test("an event whose device id is not a plain identifier is refused, so markup in an id never reaches the admin dashboard", () => {
  const now = Date.now();
  const at = { type: "location", ts: new Date(now).toISOString(), lat: 51.65, lng: 0.04 };
  assert.ok(tracking.sanitizeEvent({ ...at, uid: "3f2a9c1e-7b4d-4e8a-9c61-2d5f0a8b7e10" }, { now }), "a UUID is kept");
  assert.ok(tracking.sanitizeEvent({ ...at, uid: "local-u1" }, { now }), "a short dashed id is kept");
  assert.equal(tracking.sanitizeEvent({ ...at, uid: '"><img src=x onerror=alert(1)>' }, { now }), null);
  assert.equal(tracking.sanitizeEvent({ ...at, uid: "device one" }, { now }), null, "a space is not an identifier character");
});

test("Tracking days=all reads back the retention period, and a year when retention is switched off", async () => {
  process.env.TRACKING_RETENTION_DAYS = "0";
  try {
    const store = memoryStore();
    track.setStore(store);
    const now = Date.now();
    for (const age of [0, 200, 400]) await tracking.storeBatch(store, [location(`age${age}`, now - age * DAY)], { now });
    const read = await track.handler({ httpMethod: "GET", headers: { authorization: "Bearer admin-pw" }, queryStringParameters: { days: "all" } });
    const body = JSON.parse(read.body);
    assert.strictEqual(body.meta.windowDays, null);
    assert.deepStrictEqual(tracking.unpackEvents(body.locations).map((e) => e.uid).sort(), ["age0", "age200"]);
  } finally {
    delete process.env.TRACKING_RETENTION_DAYS;
  }
});

test("a 24 hour window at 00:30 UTC returns the last 24 hours, not just the new UTC day", async () => {
  const store = memoryStore();
  const now = Date.UTC(2026, 5, 10, 0, 30);
  const H = 60 * 60 * 1000;
  await tracking.storeBatch(store, [location("evening", now - H), location("old", now - 25 * H), location("new", now - 10 * 60 * 1000)], { now });
  const result = await tracking.readWindow(store, { windowDays: 1, now });
  assert.deepStrictEqual(result.locations.map((e) => e.uid).sort(), ["evening", "new"]);
  assert.strictEqual(result.partial, false, "skipping nothing in the window is a complete read");
});

test("a 7 day window respects the rolling cutoff, not the UTC day boundary", async () => {
  const store = memoryStore();
  const now = Date.UTC(2026, 5, 10, 0, 30);
  const H = 60 * 60 * 1000;
  await tracking.storeBatch(store, [location("in", now - 7 * DAY + H), location("out", now - 7 * DAY - H), location("far", now - 8 * DAY)], { now });
  const result = await tracking.readWindow(store, { windowDays: 7, now });
  assert.deepStrictEqual(result.locations.map((e) => e.uid), ["in"]);
});

test("a read that runs out of time before the boundary day is partial; one that reads every day is not", async () => {
  const now = Date.UTC(2026, 5, 10, 0, 30);
  const store = memoryStore();
  await tracking.storeBatch(store, [location("n", now - 1000)], { now });
  await tracking.compact(store, { now }); // daily files only, so the clock is not read per blob
  // Time "runs out" once a given number of days (one listing per storage type) has been read.
  store.listed.length = 0;
  const outAfterDays = (n) => () => (store.listed.length >= n * tracking.TYPES.length ? 10_000 : 0);
  // windowDays 3 reads days 0-2 in one group; the boundary day (the tail of the window) is left.
  const skipped = await tracking.readWindow(store, { windowDays: 3, now, budgetMs: 100, clock: outAfterDays(3) });
  assert.strictEqual(skipped.partial, true, "the boundary day holds the end of the window");
  assert.strictEqual(skipped.oldestDay, tracking.dayOf(now - 2 * DAY));
  store.listed.length = 0;
  const all = await tracking.readWindow(store, { windowDays: 3, now, budgetMs: 100, clock: () => 0 });
  assert.strictEqual(all.partial, false);
  assert.strictEqual(all.oldestDay, tracking.dayOf(now - 3 * DAY));
  store.listed.length = 0;
  const cut = await tracking.readWindow(store, { windowDays: 4, now, budgetMs: 100, dayGroup: 2, clock: outAfterDays(2) });
  assert.strictEqual(cut.partial, true, "days inside the window were skipped");
});

test("a 1 day window ending at a UTC midnight trims the boundary day, and 2 days keeps it", async () => {
  const store = memoryStore();
  const m = Date.UTC(2026, 5, 10);
  await tracking.storeBatch(store, [location("before", m - 60_000), location("after", m + 60_000)], { now: m + 120_000 });
  const one = await tracking.readWindow(store, { windowDays: 1, now: m + 60_000 + DAY });
  assert.deepStrictEqual(one.locations.map((e) => e.uid), ["after"]);
  const two = await tracking.readWindow(store, { windowDays: 2, now: m + DAY });
  assert.deepStrictEqual(two.locations.map((e) => e.uid), ["before", "after"]);
});

test("boundary-day events older than the cutoff do not use up the size budget", async () => {
  const store = memoryStore();
  const now = Date.UTC(2026, 5, 10, 12, 0);
  const H = 60 * 60 * 1000;
  const inWindow = [location("in1", now - H), location("in2", now - 2 * H)];
  const old = Array.from({ length: 30 }, (_, i) => location(`old${i}`, now - 25 * H - i * 1000));
  await tracking.storeBatch(store, [...inWindow, ...old], { now });
  const result = await tracking.readWindow(store, { windowDays: 1, now, maxBytes: 48 * 2 });
  assert.strictEqual(result.partial, false);
  assert.deepStrictEqual(result.locations.map((e) => e.uid).sort(), ["in1", "in2"]);
});

// ---- Production: the history filed in "tracking-dev" while the live site could not tell it was production ----

const { setDeployStamp } = require("../netlify/functions/lib/deploy-context.js");
const compactJob = require("../netlify/functions/track-compact-scheduled.js");

// Runs the scheduled job as the live site sees it: the stamp, a live store and the old one.
async function onLiveSite(fn) {
  const live = memoryStore();
  const old = memoryStore();
  track.setStore(live);
  track.setStore(old, "tracking-dev");
  setDeployStamp({ production: true });
  try {
    await fn({ live, old, run: () => compactJob.handler({}) });
  } finally {
    setDeployStamp(null);
    track.setStore(null);
    track.setStore(null, "tracking-dev");
  }
}

const uids = (read) => read.locations.map((e) => e.uid).sort();

test("the live dashboard gets back the history filed in the old store, once, and nothing is taken from it", async () => {
  await onLiveSite(async ({ old, run }) => {
    const now = Date.now();
    await tracking.storeBatch(old, [location("compacted", now - 3 * DAY)]);
    await tracking.compact(old);
    await tracking.storeBatch(old, [location("still-raw", now - 2 * DAY)]);
    await run();
    // From now on the old store only hears from previews.
    await tracking.storeBatch(old, [location("preview", Date.now() + 1000)]);
    await run();
    await run();

    assert.deepStrictEqual(uids(await adminRead(30)), ["compacted", "still-raw"]);
    const kept = await tracking.readWindow(old, { windowDays: 30, now: Date.now() + 5000 });
    assert.deepStrictEqual(kept.locations.map((e) => e.uid).sort(), ["compacted", "preview", "still-raw"]);

    await tracking.storeBatch(old, [location("later-preview", now - 4 * DAY)]);
    await run();
    await run();
    assert.deepStrictEqual(uids(await adminRead(30)), ["compacted", "still-raw"], "the copy is over");
  });
});

test("the old store keeps having its retention applied on the live site", async () => {
  await onLiveSite(async ({ old, run }) => {
    await old.setJSON(tracking.dailyKey("location", tracking.dayOf(Date.now() - 400 * DAY)), tracking.packEvents("location", []));
    await run();
    assert.deepStrictEqual(await old.listKeys("daily/"), []);
  });
});

test("a day of the old history that cannot be read is copied on a later run, not marked as done", async () => {
  await onLiveSite(async ({ old, run }) => {
    const now = Date.now();
    await tracking.storeBatch(old, [location("fine", now - 3 * DAY), location("flaky", now - 2 * DAY)]);
    await tracking.compact(old);
    const flakyKey = tracking.dailyKey("location", tracking.dayOf(now - 2 * DAY));
    const read = old.getJSON;
    old.getJSON = async (key) => {
      if (key === flakyKey) throw new Error("blob hiccup");
      return read(key);
    };
    await run();
    await run();
    assert.deepStrictEqual(uids(await adminRead(30)), ["fine"]);
    old.getJSON = read;
    await run();
    assert.deepStrictEqual(uids(await adminRead(30)), ["fine", "flaky"]);
  });
});

test("an old-layout file that can never be read is logged and skipped, not left blocking the history copy", async () => {
  await onLiveSite(async ({ old, run }) => {
    await tracking.storeBatch(old, [location("fine", Date.now() - 3 * DAY)]);
    await tracking.compact(old);
    old.blobs.set("location/1_bad.json", "{not json");
    const warnings = [];
    const warn = console.warn;
    console.warn = (...args) => warnings.push(args.join(" "));
    try {
      await run();
      await run();
      await run();
    } finally {
      console.warn = warn;
    }
    assert.deepStrictEqual(uids(await adminRead(30)), ["fine"]);
    assert.ok(warnings.some((line) => line.includes("location/1_bad.json")), "the key is logged");
    const marker = await track.openAdapter().getJSON(tracking.COPY_MARKER_KEY);
    assert.deepStrictEqual(marker.skipped, ["location/1_bad.json"]);
    assert.ok(old.blobs.has("location/1_bad.json"), "nothing is taken from the old store");
  });
});

test("a briefly unreadable old-layout file is copied once it can be read, and given up on only after three runs", async () => {
  for (const hiccups of [1, Infinity]) {
    await onLiveSite(async ({ old, run }) => {
      await tracking.storeBatch(old, [location("fine", Date.now() - 3 * DAY)]);
      await tracking.compact(old);
      await run();
      await old.setJSON("location/1_slow.json", [location("slow", Date.now() - 5 * DAY)]);
      const read = old.getJSON;
      let left = hiccups;
      let copyRead = true;
      old.getJSON = async (key) => {
        // Only the copy's own read fails (compaction of the old store reads it again straight after).
        if (key === "location/1_slow.json") {
          if (copyRead && left > 0) { copyRead = false; left -= 1; throw new Error("blob hiccup"); }
          if (hiccups === Infinity) { copyRead = true; throw new Error("blob hiccup"); }
        }
        return read(key);
      };
      const warn = console.warn;
      console.warn = () => {};
      try {
        await run();
        assert.deepStrictEqual(uids(await adminRead(30)), [], "the copy waits for the next run");
        await run();
        if (hiccups === Infinity) {
          assert.deepStrictEqual(uids(await adminRead(30)), [], "still waiting after two failures");
          await run();
          assert.deepStrictEqual(uids(await adminRead(30)), ["fine"], "given up on the third");
        } else {
          await run();
          assert.deepStrictEqual(uids(await adminRead(30)), ["fine", "slow"]);
        }
      } finally {
        console.warn = warn;
      }
    });
  }
});

test("a copy that runs out of time carries on where it stopped", async () => {
  const source = memoryStore();
  const target = memoryStore();
  const now = Date.now();
  await tracking.storeBatch(source, [1, 2, 3, 4, 5].map((d) => location(`day-${d}`, now - d * DAY)));
  await tracking.copyHistory(source, target, { now });
  let ticks = 0;
  const first = await tracking.copyHistory(source, target, { now, deadline: 2, clock: () => ++ticks });
  assert.strictEqual(first.complete, false);
  assert.ok(first.copied > 0 && first.copied < 5, `copied ${first.copied}`);
  const second = await tracking.copyHistory(source, target, { now });
  assert.strictEqual(second.copied, 5 - first.copied, "no day is copied twice");
  assert.strictEqual(second.complete, true);
  const read = await tracking.readWindow(target, { windowDays: 30, now });
  assert.strictEqual(read.locations.length, 5);
});

test("the old one-blob-per-POST layout is moved into days before the history is copied", async () => {
  await onLiveSite(async ({ old, run }) => {
    await old.setJSON("location/1_a.json", [location("legacy", Date.now() - 5 * DAY)]);
    await run();
    await run();
    await run();
    assert.deepStrictEqual(uids(await adminRead(30)), ["legacy"]);
  });
});

test("off the live site the compaction job leaves the old store alone", async () => {
  const store = memoryStore();
  const old = memoryStore();
  track.setStore(store);
  track.setStore(old, "tracking-dev");
  try {
    await tracking.storeBatch(old, [location("preview", Date.now() - DAY)]);
    await compactJob.handler({});
    await compactJob.handler({});
    assert.deepStrictEqual(old.listed, []);
    assert.deepStrictEqual([...store.blobs.keys()], []);
  } finally {
    track.setStore(null);
    track.setStore(null, "tracking-dev");
  }
});
