"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const T = require("../js/admin-tools.js");

const LIMITS = { min: 0.85, max: 14 };
const SIZE = { width: 400, height: 600 };
// Screen position of a world point q (zoom 1, no pan) under a viewport, the way the map draws it.
const screen = (vp, q) => ({
  x: SIZE.width / 2 + vp.panX + vp.zoom * (q.x - SIZE.width / 2),
  y: SIZE.height / 2 + vp.panY + vp.zoom * (q.y - SIZE.height / 2),
});

test("pinching apart doubles the zoom and keeps the point under the fingers where it was", () => {
  const start = { zoom: 1, panX: 10, panY: -20, mid: { x: 150, y: 250 }, dist: 100 };
  const before = { x: 150 - 10 + 0, y: 250 + 20 };
  // The world point under the first midpoint (invert the screen formula).
  const q = { x: SIZE.width / 2 + (150 - SIZE.width / 2 - 10) / 1, y: SIZE.height / 2 + (250 - SIZE.height / 2 + 20) / 1 };
  assert.ok(before);
  const next = T.pinchViewport(start, { mid: { x: 150, y: 250 }, dist: 200 }, SIZE, LIMITS);
  assert.equal(next.zoom, 2);
  const at = screen(next, q);
  assert.ok(Math.abs(at.x - 150) < 1e-9 && Math.abs(at.y - 250) < 1e-9);
});

test("moving both fingers while pinching pans the map with them", () => {
  const start = { zoom: 2, panX: 0, panY: 0, mid: { x: 200, y: 300 }, dist: 80 };
  const q = { x: 200, y: 300 }; // centre world point sits at zoom-independent centre
  const next = T.pinchViewport(start, { mid: { x: 230, y: 280 }, dist: 80 }, SIZE, LIMITS);
  assert.equal(next.zoom, 2);
  const at = screen(next, q);
  assert.ok(Math.abs(at.x - 230) < 1e-9 && Math.abs(at.y - 280) < 1e-9);
});

test("pinching never zooms past the map's limits", () => {
  const start = { zoom: 10, panX: 0, panY: 0, mid: { x: 200, y: 300 }, dist: 50 };
  assert.equal(T.pinchViewport(start, { mid: start.mid, dist: 5000 }, SIZE, LIMITS).zoom, 14);
  assert.equal(T.pinchViewport(start, { mid: start.mid, dist: 1 }, SIZE, LIMITS).zoom, 0.85);
});

test("a pinch whose fingers touch (zero distance) does not produce NaN", () => {
  const next = T.pinchViewport({ zoom: 1, panX: 0, panY: 0, mid: { x: 1, y: 1 }, dist: 0 }, { mid: { x: 1, y: 1 }, dist: 0 }, SIZE, LIMITS);
  assert.ok(Number.isFinite(next.zoom) && Number.isFinite(next.panX) && Number.isFinite(next.panY));
});

test("a tap near a route line finds that user, within the tolerance only", () => {
  const tracks = [
    { uid: "a", points: [{ x: 0, y: 0 }, { x: 100, y: 0 }] },
    { uid: "b", points: [{ x: 0, y: 50 }, { x: 100, y: 50 }] },
  ];
  assert.equal(T.nearestTrackAt(tracks, 50, 10, 12).uid, "a");
  assert.equal(T.nearestTrackAt(tracks, 50, 40, 12).uid, "b");
  assert.equal(T.nearestTrackAt(tracks, 50, 25, 12), null);
  assert.equal(T.nearestTrackAt(tracks, 112, 0, 12).uid, "a"); // just past the end, still within reach
  assert.equal(T.nearestTrackAt([{ uid: "solo", points: [{ x: 5, y: 5 }] }], 8, 5, 12).uid, "solo");
});

const ping = (min, lat, lng) => ({ ts: new Date(Date.parse("2026-11-01T10:00:00Z") + min * 60000).toISOString(), lat, lng });

test("a track summary gives first and last ping, duration, ping count and straight-line distance", () => {
  // Out of order on purpose: the track is read by time.
  const s = T.summariseTrack([ping(2, 51.652, 0.04), ping(0, 51.650, 0.04), ping(1, 51.651, 0.04)]);
  assert.equal(s.count, 3);
  assert.equal(s.start.t, Date.parse("2026-11-01T10:00:00Z"));
  assert.equal(s.stop.t, Date.parse("2026-11-01T10:02:00Z"));
  assert.equal(s.start.lat, 51.65);
  assert.equal(s.stop.lat, 51.652);
  assert.equal(s.durationMs, 120000);
  assert.ok(Math.abs(s.distanceM - 222.4) < 1.5, `distance ${s.distanceM}`);
});

test("a track summary does not count the hop across a gap of more than 3 minutes as walked", () => {
  const s = T.summariseTrack([ping(0, 51.650, 0.04), ping(1, 51.651, 0.04), ping(10, 51.700, 0.04), ping(11, 51.701, 0.04)]);
  assert.equal(s.count, 4);
  assert.ok(s.distanceM < 250, `gap skipped, got ${s.distanceM}`);
  assert.equal(s.durationMs, 11 * 60000);
});

test("a track with a single ping or no usable pings summarises safely", () => {
  const one = T.summariseTrack([ping(0, 51.65, 0.04)]);
  assert.equal(one.count, 1);
  assert.equal(one.distanceM, 0);
  assert.equal(one.durationMs, 0);
  assert.equal(T.summariseTrack([]), null);
  assert.equal(T.summariseTrack([{ ts: "nonsense", lat: 1, lng: 1 }, { ts: ping(0).ts, lat: null, lng: 0.1 }]), null);
});

test("durations and distances read in plain units", () => {
  assert.equal(T.formatDuration(45000), "45 s");
  assert.equal(T.formatDuration(12 * 60000), "12 min");
  assert.equal(T.formatDuration(65 * 60000), "1 h 5 min");
  assert.equal(T.formatDistance(412.4), "412 m");
  assert.equal(T.formatDistance(1530), "1.53 km");
});

test("the time frame defaults to 30 days and unknown values fall back to it", () => {
  assert.equal(T.normaliseWindow(undefined), "30");
  assert.equal(T.normaliseWindow("7"), "7");
  assert.equal(T.normaliseWindow("ALL"), "all");
  assert.equal(T.normaliseWindow("365"), "30");
  assert.equal(T.normaliseWindow("abc"), "30");
});

test("a window that cannot load falls back to 7 then 1 days, never to a longer one", () => {
  assert.deepEqual(T.windowAttempts("30"), ["30", "7", "1"]);
  assert.deepEqual(T.windowAttempts("all"), ["all", "7", "1"]);
  assert.deepEqual(T.windowAttempts("90"), ["90", "7", "1"]);
  assert.deepEqual(T.windowAttempts("7"), ["7", "1"]);
  assert.deepEqual(T.windowAttempts("1"), ["1"]);
});

test("window wording reads naturally for 24 hours, days and all history", () => {
  assert.equal(T.windowPhrase(1), "the last 24 hours");
  assert.equal(T.windowPhrase(30), "the last 30 days");
  assert.equal(T.windowPhrase(null), "all history");
  assert.equal(T.windowPhrase(90), "the last 90 days");
  assert.equal(T.windowShort(1), "24 hours");
  assert.equal(T.windowShort(null), "All history");
});

test("the beta filter keeps only events marked beta and copes with old data that has no mark", () => {
  const events = [{ uid: "a", beta: true }, { uid: "b" }, { uid: "c", beta: false }, null];
  assert.deepEqual(T.onlyBeta(events).map((e) => e.uid), ["a"]);
  assert.deepEqual(T.onlyBeta(undefined), []);
});

test("pings are split into separate walks wherever there is a gap of more than 30 minutes", () => {
  const walks = T.splitWalks([
    ping(0, 51.65, 0.04), ping(2, 51.651, 0.04), ping(20, 51.652, 0.04), // 18 min gap: same walk
    ping(60, 51.7, 0.1), ping(61, 51.701, 0.1), // 40 min gap: a new walk
    ping(200, 51.6, 0.0),
  ]);
  assert.deepEqual(walks.map((w) => w.length), [3, 2, 1]);
  assert.equal(walks[1][0].lat, 51.7);
});

test("splitting reads pings by time, drops unusable ones, and an empty track has no walks", () => {
  const walks = T.splitWalks([ping(61, 51.701, 0.1), { ts: "nonsense", lat: 1, lng: 1 }, ping(0, 51.65, 0.04), { ts: ping(1).ts, lat: null, lng: 0 }]);
  assert.deepEqual(walks.map((w) => w.length), [1, 1]);
  assert.equal(walks[0][0].lat, 51.65);
  assert.deepEqual(T.splitWalks([]), []);
  assert.deepEqual(T.splitWalks(undefined), []);
});

test("a walk's summary covers only that walk, not the days around it", () => {
  const [first, second] = T.splitWalks([ping(0, 51.65, 0.04), ping(1, 51.651, 0.04), ping(300, 51.7, 0.1), ping(302, 51.701, 0.1), ping(303, 51.702, 0.1)]);
  const a = T.summariseTrack(first);
  const b = T.summariseTrack(second);
  assert.equal(a.count, 2);
  assert.equal(a.durationMs, 60000);
  assert.equal(b.count, 3);
  assert.equal(b.durationMs, 3 * 60000);
  assert.equal(b.start.lat, 51.7);
});

test("a tap reports which point of the route it was nearest, and how far along the segment", () => {
  const hit = T.nearestTrackAt([{ uid: "a", points: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 200, y: 0 }] }], 170, 5, 12);
  assert.equal(hit.index, 1);
  assert.ok(Math.abs(hit.t - 0.7) < 1e-9);
});

test("a tap on the empty ground between two walks drawn as separate lines hits neither, and a hit names its walk", () => {
  const tracks = [
    { uid: "a", walk: 0, points: [{ x: 0, y: 0 }, { x: 50, y: 0 }] },
    { uid: "a", walk: 1, points: [{ x: 300, y: 0 }, { x: 350, y: 0 }] },
  ];
  assert.equal(T.nearestTrackAt(tracks, 175, 0, 12), null);
  assert.equal(T.nearestTrackAt(tracks, 320, 3, 12).walk, 1);
  assert.equal(T.nearestTrackAt(tracks, 10, 3, 12).walk, 0);
});

// ---- Map insights: colours, place bubbles, time range, replay and day folding ----

const HOUR = 3600000;
const DAYMS = 24 * HOUR;

test("a person's colour comes from their id alone, so it never depends on the order people are met", () => {
  const palette = ["a", "b", "c", "d", "e", "f", "g"];
  const first = ["u1", "u2", "u3", "u4"].map((u) => T.colourForUid(u, palette));
  const reversed = ["u4", "u3", "u2", "u1"].map((u) => T.colourForUid(u, palette)).reverse();
  assert.deepEqual(first, reversed);
  assert.ok(first.every((c) => palette.includes(c)));
  assert.equal(T.colourForUid("same", palette), T.colourForUid("same", palette));
  assert.equal(new Set(Array.from({ length: 60 }, (_, i) => T.colourForUid(`uid-${i}`, palette))).size, palette.length);
});

test("taps on one target merge into one place bubble, busiest first, with a mean position and the people who tapped", () => {
  const taps = [
    { key: "tree:oak", name: "Oak", uid: "a", lat: 51.6, lng: 0.0, t: 1 },
    { key: "tree:oak", name: "Oak", uid: "b", lat: 51.8, lng: 0.2, t: 2 },
    { key: "tree:oak", name: "Oak", uid: "a", lat: 51.7, lng: 0.1, t: 3 },
    { key: "place:cafe", name: "Cafe", uid: "a", lat: 51.5, lng: 0.5, t: 4 },
  ];
  const places = T.aggregatePlaces(taps);
  assert.deepEqual(places.map((p) => [p.key, p.taps, p.people]), [["tree:oak", 3, 2], ["place:cafe", 1, 1]]);
  assert.ok(Math.abs(places[0].lat - 51.7) < 1e-9 && Math.abs(places[0].lng - 0.1) < 1e-9);
  assert.equal(places[0].name, "Oak");
  assert.deepEqual(T.aggregatePlaces([]), []);
});

test("a place bubble's area follows its taps, stays between 5 and 22 px at zoom 1 and grows gently with zoom", () => {
  assert.ok(T.bubbleRadius(1, 100, 1) >= 5 && T.bubbleRadius(1, 100, 1) < 8);
  assert.equal(T.bubbleRadius(100, 100, 1), 22);
  const quarter = T.bubbleRadius(25, 100, 1);
  assert.ok(Math.abs(quarter - (5 + 17 * 0.5)) < 1e-9, "sqrt scale: a quarter of the taps is half the way");
  assert.ok(T.bubbleRadius(10, 100, 8) > T.bubbleRadius(10, 100, 1));
  assert.ok(T.bubbleRadius(10, 100, 8) < T.bubbleRadius(10, 100, 1) * 2, "gentle, not proportional");
  assert.equal(T.bubbleRadius(1, 1, 1), 22, "a single busiest place is full size");
});

test("a time range keeps only the instants inside it, edges included, and null keeps everything", () => {
  assert.equal(T.inRange(5, { from: 5, to: 9 }), true);
  assert.equal(T.inRange(9, { from: 5, to: 9 }), true);
  assert.equal(T.inRange(4, { from: 5, to: 9 }), false);
  assert.equal(T.inRange(10, { from: 5, to: 9 }), false);
  assert.equal(T.inRange(10, null), true);
  assert.deepEqual(T.filterByRange([1, 5, 7, 12], (t) => t, { from: 5, to: 9 }), [5, 7]);
});

test("time of day folds every day onto one 24 hour clock", () => {
  const a = new Date(2026, 2, 3, 14, 30, 15).getTime();
  const b = new Date(2026, 5, 20, 14, 30, 15).getTime();
  assert.equal(T.timeOfDayMs(a), 14 * HOUR + 30 * 60000 + 15000);
  assert.equal(T.timeOfDayMs(a), T.timeOfDayMs(b));
  assert.equal(T.timeOfDayMs(new Date(2026, 2, 3, 0, 0, 0).getTime()), 0);
});

const walkA = () => T.buildWalkTimes([
  { ts: "2026-03-03T10:00:00Z", lat: 51.0, lng: 0.0 },
  { ts: "2026-03-03T10:10:00Z", lat: 51.2, lng: 0.2 },
  { ts: "2026-03-03T10:20:00Z", lat: 51.2, lng: 0.6 },
]);

test("a walker is placed on the straight line between the two pings either side of the playhead", () => {
  const w = walkA();
  const t0 = Date.parse("2026-03-03T10:00:00Z");
  const out = { lat: 0, lng: 0 };
  assert.equal(T.positionAt(w, t0 + 5 * 60000, out), out);
  assert.ok(Math.abs(out.lat - 51.1) < 1e-9 && Math.abs(out.lng - 0.1) < 1e-9);
  T.positionAt(w, t0 + 15 * 60000, out);
  assert.ok(Math.abs(out.lat - 51.2) < 1e-9 && Math.abs(out.lng - 0.4) < 1e-9);
  T.positionAt(w, t0, out);
  assert.equal(out.lat, 51.0);
  T.positionAt(w, t0 + 20 * 60000, out);
  assert.equal(out.lng, 0.6);
});

test("a walker is not on the map before their walk starts or after it ends", () => {
  const w = walkA();
  const t0 = Date.parse("2026-03-03T10:00:00Z");
  assert.equal(T.positionAt(w, t0 - 1, { lat: 0, lng: 0 }), null);
  assert.equal(T.positionAt(w, t0 + 20 * 60000 + 1, { lat: 0, lng: 0 }), null);
});

test("the trail is the pings of the last ten minutes behind the playhead", () => {
  const w = walkA();
  const t0 = Date.parse("2026-03-03T10:00:00Z");
  assert.deepEqual(T.trailRange(w, t0 + 15 * 60000, 10 * 60000), { from: 1, to: 1 });
  assert.deepEqual(T.trailRange(w, t0 + 20 * 60000, 10 * 60000), { from: 1, to: 2 });
  assert.equal(T.trailRange(w, t0 - 5, 10 * 60000), null);
});

test("in One day mode a walk plays at its time of day, whichever day it was on", () => {
  const w = T.buildWalkTimes([
    { ts: new Date(2026, 2, 3, 9, 0, 0).toISOString(), lat: 51.0, lng: 0.0 },
    { ts: new Date(2026, 2, 3, 9, 30, 0).toISOString(), lat: 51.4, lng: 0.4 },
  ]);
  const out = { lat: 0, lng: 0 };
  assert.equal(T.positionAtFolded(w, 9 * HOUR + 15 * 60000, out), out);
  assert.ok(Math.abs(out.lat - 51.2) < 1e-9);
  assert.equal(T.positionAtFolded(w, 8 * HOUR, out), null);
  assert.equal(T.positionAtFolded(w, 10 * HOUR, out), null);
});

test("a walk that crosses midnight keeps playing through the fold", () => {
  const w = T.buildWalkTimes([
    { ts: new Date(2026, 2, 3, 23, 50, 0).toISOString(), lat: 51.0, lng: 0.0 },
    { ts: new Date(2026, 2, 4, 0, 10, 0).toISOString(), lat: 51.4, lng: 0.4 },
  ]);
  const out = { lat: 0, lng: 0 };
  assert.ok(T.positionAtFolded(w, 5 * 60000, out));
  assert.ok(Math.abs(out.lat - 51.3) < 1e-9);
});

test("the activity histogram counts instants per bin across the window and ignores those outside it", () => {
  const counts = T.histogram([0, 1, DAYMS, DAYMS + 5, 2 * DAYMS + 1, 9 * DAYMS], 0, 3 * DAYMS, 3);
  assert.deepEqual(counts, [2, 2, 1]);
  assert.deepEqual(T.histogram([], 0, DAYMS, 2), [0, 0]);
});

// ---- Implausible hops: a route's line breaks where the pings jump ----
const hopWalk = (pings) => T.buildWalkTimes(pings.map(([min, lat, lng]) => ({ ts: new Date(Date.UTC(2026, 4, 1, 10, min)).toISOString(), lat, lng })));

test("a route keeps its line along a normal walking pace", () => {
  // about 100 m north every minute: 6 km/h
  const wt = hopWalk([[0, 51.65, 0.05], [1, 51.6509, 0.05], [2, 51.6518, 0.05], [3, 51.6527, 0.05]]);
  assert.deepEqual([...T.implausibleHops(wt)], [0, 0, 0, 0]);
});

test("a route's line breaks at a GPS jump of 2 km and carries on after it", () => {
  const wt = hopWalk([[0, 51.65, 0.05], [1, 51.6509, 0.05], [2, 51.6689, 0.05], [3, 51.6698, 0.05]]);
  assert.deepEqual([...T.implausibleHops(wt)], [0, 0, 1, 0]);
});

test("a route's line breaks when the pace is faster than a running pace even for a short hop", () => {
  // 300 m in 20 seconds (54 km/h) is under the jump limit but not a walker
  const wt = T.buildWalkTimes([
    { ts: "2026-05-01T10:00:00Z", lat: 51.65, lng: 0.05 },
    { ts: "2026-05-01T10:00:20Z", lat: 51.6527, lng: 0.05 },
    { ts: "2026-05-01T10:01:20Z", lat: 51.6529, lng: 0.05 },
  ]);
  assert.deepEqual([...T.implausibleHops(wt)], [0, 1, 0]);
});

test("a jump over 400 m breaks the line even when the pings are far apart in time", () => {
  const wt = hopWalk([[0, 51.65, 0.05], [25, 51.6590, 0.05]]); // 1 km in 25 minutes is slow, but still a jump
  assert.deepEqual([...T.implausibleHops(wt)], [0, 1]);
});

test("hit-testing a walk's typed points skips the broken hop", () => {
  const track = { uid: "a", walk: 0, n: 4, xs: Float32Array.from([0, 50, 300, 350]), ys: Float32Array.from([0, 0, 0, 0]), gaps: Uint8Array.from([0, 0, 1, 0]) };
  assert.equal(T.nearestTrackAt([track], 175, 0, 12), null); // empty ground between the broken ends
  assert.equal(T.nearestTrackAt([track], 25, 3, 12).uid, "a");
  assert.equal(T.nearestTrackAt([track], 325, 3, 12).uid, "a");
  assert.equal(T.nearestTrackAt([{ ...track, bbox: { minX: 0, maxX: 350, minY: 0, maxY: 0 } }], 500, 0, 12), null);
});

test("a playback head is clamped into the span, or the start when it falls outside", () => {
  assert.equal(T.clampHead(50, { lo: 0, hi: 100 }), 50);
  assert.equal(T.clampHead(500, { lo: 0, hi: 100 }), 0);
  assert.equal(T.clampHead(-5, { lo: 0, hi: 100 }), 0);
  assert.equal(T.clampHead(null, { lo: 0, hi: 100 }), null);
});
