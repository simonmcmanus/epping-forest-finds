"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const I = require("../js/admin-insights.js");

// Local times keep the calendar day and weekday stable in any timezone. October 2026: the 1st is a Thursday, the 3rd a Saturday.
const at = (day, hour = 13, minute = 0, month = 9) => new Date(2026, month, day, hour, minute).toISOString();
const ping = (uid, ts, extra = {}) => ({ type: "location", uid, ts, lat: 51.65, lng: 0.04, heading: null, navTarget: null, ...extra });
const tap = (uid, ts, extra = {}) => ({ type: "click", uid, ts, itemType: "tree", itemId: "t1", itemName: "Oak", source: "map", ...extra });
const NOW = new Date(2026, 9, 31, 12).getTime();
const DAY = 24 * 60 * 60 * 1000;

test("a 30-day window compares the last 15 days with the 15 before", () => {
  const p = I.comparisonPeriods({ windowDays: 30, now: NOW });
  assert.equal(p.days, 15);
  assert.deepEqual(p.current, { start: NOW - 15 * DAY, end: NOW });
  assert.deepEqual(p.previous, { start: NOW - 30 * DAY, end: NOW - 15 * DAY });
});

test("short windows split into halves of 12 hours and 3.5 days, and 90 days into 45 and 45", () => {
  assert.equal(I.comparisonPeriods({ windowDays: 1, now: NOW }).current.start, NOW - 12 * 3600 * 1000);
  assert.equal(I.comparisonPeriods({ windowDays: 7, now: NOW }).days, 3.5);
  assert.equal(I.comparisonPeriods({ windowDays: 90, now: NOW }).previous.start, NOW - 90 * DAY);
});

test("all history (null window) compares the last 30 days with the 30 before", () => {
  const p = I.comparisonPeriods({ windowDays: null, now: NOW });
  assert.equal(p.days, 30);
  assert.equal(p.previous.start, NOW - 60 * DAY);
});

test("period labels read naturally", () => {
  assert.equal(I.periodLabel(15), "15 days");
  assert.equal(I.periodLabel(1), "1 day");
  assert.equal(I.periodLabel(0.5), "12 hours");
  assert.equal(I.periodLabel(3.5), "3.5 days");
});

function kpiFixture() {
  const locations = [
    ping("a", at(2)), // previous period
    ping("a", at(20)), ping("a", at(20, 13, 1), { lat: 51.6509 }), // one walk of 1 minute
    ping("c", at(20, 15)), // new person, a walk of 0 minutes
  ];
  const clicks = [tap("b", at(3)), tap("d", at(25))];
  const journeys = [{ uid: "a", startedAt: at(22), arrivedAt: at(22, 13, 10), arrived: true }];
  return { locations, clicks, journeys, windowDays: 30, now: NOW };
}

test("KPIs count the current period against the previous with fractional change", () => {
  const k = I.overviewKpis(kpiFixture());
  assert.deepEqual([k.activePeople.value, k.activePeople.previous, k.activePeople.change], [3, 2, 0.5]);
  assert.deepEqual([k.newPeople.value, k.newPeople.previous, k.newPeople.change], [2, 2, 0]);
  assert.deepEqual([k.walks.value, k.walks.previous, k.walks.change], [2, 1, 1]);
  assert.deepEqual([k.taps.value, k.taps.previous, k.taps.change], [1, 1, 0]);
});

test("returning share is people who had been active on an earlier day; change is null when the previous share is zero", () => {
  const k = I.overviewKpis(kpiFixture());
  assert.equal(k.returningShare.value, 1 / 3);
  assert.equal(k.returningShare.previous, 0);
  assert.equal(k.returningShare.change, null);
});

test("journeys completed counts by arrival time and median walk minutes uses walks starting in the period", () => {
  const k = I.overviewKpis(kpiFixture());
  assert.deepEqual([k.journeysCompleted.value, k.journeysCompleted.previous, k.journeysCompleted.change], [1, 0, null]);
  assert.equal(k.medianWalkMinutes.value, 0.5);
  assert.equal(k.medianWalkMinutes.previous, 0);
  assert.equal(k.medianWalkMinutes.change, null);
});

test("sparklines are zero-filled daily series from the first to the last active day, oldest first", () => {
  const k = I.overviewKpis(kpiFixture());
  assert.equal(k.days[0], "2026-10-02");
  assert.equal(k.days.length, 24);
  assert.equal(k.activePeople.spark.length, 24);
  assert.equal(k.activePeople.spark[0], 1);
  assert.equal(k.activePeople.spark[1], 1);
  assert.equal(k.activePeople.spark[2], 0);
  assert.equal(k.activePeople.spark[18], 2);
  assert.equal(k.taps.spark[23], 1);
  assert.equal(k.journeysCompleted.spark[20], 1);
});

test("an event with an unreadable time is ignored by every metric", () => {
  const base = kpiFixture();
  base.locations.push(ping("z", "not a date"));
  base.clicks.push(tap("z", undefined));
  const k = I.overviewKpis(base);
  assert.equal(k.activePeople.value, 3);
  assert.equal(I.peopleTable(base).some((r) => r.uid === "z"), false);
});

test("empty inputs give empty or zero structures and never throw", () => {
  const k = I.overviewKpis({ locations: [], clicks: [], journeys: [], windowDays: null, now: NOW });
  assert.equal(k.activePeople.value, 0);
  assert.equal(k.activePeople.change, null);
  assert.equal(k.returningShare.value, null);
  assert.equal(k.medianWalkMinutes.value, null);
  assert.deepEqual(k.activePeople.spark, []);
  assert.deepEqual(I.dailyPeople({}), []);
  assert.equal(I.activityPunchcard({}).max, 0);
  assert.equal(I.activityPunchcard({}).busiestSlot, null);
  assert.deepEqual(I.engagementFunnel({}).map((s) => s.people), [0, 0, 0, 0]);
  assert.deepEqual(I.topPlaces({}), []);
  assert.deepEqual(I.peopleTable({}), []);
  assert.equal(I.personProfile("nobody", {}), null);
  assert.equal(I.placeProfile("tree:t1", {}), null);
  assert.deepEqual(I.headlineInsights({}), []);
});

test("daily people split new from returning by each person's first active day, with quiet days as zeros", () => {
  const rows = I.dailyPeople({
    locations: [ping("a", at(2)), ping("a", at(4)), ping("b", at(4))],
    clicks: [],
  });
  assert.deepEqual(rows, [
    { day: "2026-10-02", newPeople: 1, returningPeople: 0 },
    { day: "2026-10-03", newPeople: 0, returningPeople: 0 },
    { day: "2026-10-04", newPeople: 1, returningPeople: 1 },
  ]);
});

test("days are local calendar days even across the spring clock change", () => {
  const rows = I.dailyPeople({
    locations: [ping("a", at(28, 23, 30, 2)), ping("a", at(30, 0, 30, 2))],
    clicks: [],
  });
  assert.deepEqual(rows.map((r) => r.day), ["2026-03-28", "2026-03-29", "2026-03-30"]);
});

test("the punchcard counts distinct people per weekday and hour slot, by weekday (Monday first) and local hour", () => {
  const p = I.activityPunchcard({
    locations: [
      ping("a", at(3, 14, 0)), ping("b", at(3, 14, 10)), ping("a", at(10, 14, 0)), // Saturdays 2pm: a (twice, two weeks) and b
      ping("a", at(5, 9, 0)), // Monday 9am
    ],
    clicks: [tap("a", at(3, 14, 30)), tap("c", at(17, 14, 5))], // a again: not counted twice; c is a third person
  });
  assert.equal(p.matrix.length, 7);
  assert.equal(p.matrix[5][14], 3);
  assert.equal(p.matrix[0][9], 1);
  assert.equal(p.max, 3);
  assert.deepEqual(p.busiestSlot, { weekday: 5, hour: 14, value: 3 });
});

test("one person at noon on three Tuesdays is one person in that slot, not three", () => {
  const p = I.activityPunchcard({ locations: [ping("a", at(6, 12)), ping("a", at(13, 12)), ping("a", at(20, 12))], clicks: [] });
  assert.equal(p.matrix[1][12], 1);
  assert.equal(p.max, 1);
});

test("people segments split the latest period into new, returning and everyone active", () => {
  // 30-day window ending 31 Oct: current period is 16 to 31 Oct. a is first seen on 2 Oct (returning), b first seen on 20 Oct (new).
  const s = I.peopleSegments({
    locations: [ping("a", at(2)), ping("a", at(20)), ping("b", at(20)), ping("c", at(2))],
    clicks: [], windowDays: 30, now: NOW,
  });
  assert.deepEqual([...s.active].sort(), ["a", "b"]);
  assert.deepEqual([...s.new], ["b"]);
  assert.deepEqual([...s.returning], ["a"]);
  assert.equal(s.periodDays, 15);
});

test("the funnel counts distinct people at each step with the share of those who shared usage data", () => {
  const f = I.engagementFunnel({
    locations: [ping("a", at(3)), ping("b", at(3)), ping("c", at(3)), ping("c", at(4))],
    clicks: [tap("a", at(3)), tap("b", at(3)), tap("b", at(4))],
    journeys: [{ uid: "a", arrived: true }, { uid: "b", arrived: false }],
  });
  assert.deepEqual(f.map((s) => [s.key, s.label, s.people]), [
    ["opened", "Shared usage data", 3], ["tapped", "Tapped a place", 2], ["started", "Started directions", 2], ["arrived", "Arrived", 1],
  ]);
  assert.equal(f[0].shareOfFirst, 1);
  assert.equal(f[3].shareOfFirst, 1 / 3);
});

function placeFixture() {
  const clicks = [
    tap("u1", at(3)), tap("u1", at(5)), tap("u2", at(4), { source: "list" }),
    { type: "click", uid: "u1", ts: at(6), itemType: "business", itemName: "Cafe", targetLat: 51.7, targetLng: 0.1 },
  ];
  const journeys = [
    { uid: "u1", navId: "t1", arrived: true, startedAt: at(5), target: { id: "t1", targetLat: 51.2, targetLng: 0.2 } },
    { uid: "u3", navId: null, arrived: false, startedAt: at(7), target: { id: null, targetLat: 51.70009, targetLng: 0.1 } }, // ~10 m from the cafe
    { uid: "u3", navId: null, arrived: true, startedAt: at(8), target: { id: null, targetLat: 51.8, targetLng: 0.1 } }, // nowhere near
  ];
  return { clicks, journeys };
}

test("place keys match the admin tap-target key", () => {
  assert.equal(I.placeKey({ itemType: "tree", itemId: "t1", itemName: "Oak" }), "tree:t1");
  assert.equal(I.placeKey({ itemType: "business", itemName: "Cafe" }), "business:Cafe");
  assert.equal(I.placeKey({ type: "click", targetLat: 51.6, targetLng: 0.04 }), "click:51.6,0.04");
  assert.equal(I.placeKey(null), "");
});

test("top places rank by taps and join journeys by id or by target within 30 m", () => {
  const rows = I.topPlaces(placeFixture());
  assert.equal(rows.length, 2);
  assert.deepEqual(
    { key: rows[0].key, name: rows[0].name, type: rows[0].type, taps: rows[0].taps, people: rows[0].people, s: rows[0].journeysStarted, a: rows[0].journeysArrived, lastTs: rows[0].lastTs },
    { key: "tree:t1", name: "Oak", type: "tree", taps: 3, people: 2, s: 1, a: 1, lastTs: at(5) },
  );
  assert.deepEqual([rows[1].key, rows[1].journeysStarted, rows[1].journeysArrived, rows[1].lat, rows[1].lng], ["business:Cafe", 1, 0, 51.7, 0.1]);
  assert.equal(I.topPlaces({ ...placeFixture(), limit: 1 }).length, 1);
});

test("a tap with an unreadable time or a coordinate-less place does not break place ranking", () => {
  const rows = I.topPlaces({ clicks: [tap("u1", "bad"), tap("u1", at(3), { itemId: undefined, itemName: "Pond", itemType: "water" })] });
  assert.deepEqual(rows.map((r) => [r.key, r.lat, r.lng]), [["water:Pond", null, null]]);
});

function peopleFixture() {
  return {
    locations: [
      ping("a", at(20, 13, 0)), ping("a", at(20, 13, 1), { lat: 51.651 }), // one 1-minute walk of about 111 m
      ping("a", at(21, 13, 0), { beta: true }), // second walk
      ping("z", at(10, 13, 0)),
    ],
    clicks: [tap("a", at(20, 13, 0))],
    journeys: [{ uid: "a", arrived: true, startedAt: at(20, 13, 0) }, { uid: "a", arrived: false, startedAt: at(21, 13, 0) }],
    now: NOW,
  };
}

test("the people table gives one row per person, newest activity first, with walks, distance, taps, journeys and beta", () => {
  const rows = I.peopleTable(peopleFixture());
  assert.deepEqual(rows.map((r) => r.uid), ["a", "z"]);
  const a = rows[0];
  assert.deepEqual([a.firstSeen, a.lastSeen, a.activeDays, a.walks, a.minutes, a.taps, a.journeysStarted, a.journeysArrived, a.beta],
    [at(20, 13, 0), at(21, 13, 0), 2, 2, 1, 1, 2, 1, true]);
  assert.ok(Math.abs(a.distanceM - 111.2) < 1);
  assert.equal(rows[1].beta, false);
  assert.equal(rows[1].walks, 1);
});

test("a person profile lists days, walks, tapped places and journeys", () => {
  const p = I.personProfile("a", peopleFixture());
  assert.equal(p.row.uid, "a");
  assert.deepEqual(p.byDay, [{ day: "2026-10-20", pings: 2, taps: 1 }, { day: "2026-10-21", pings: 1, taps: 0 }]);
  assert.deepEqual(p.walks.map((w) => [w.start, w.end, w.pings, w.minutes]), [[at(20, 13, 0), at(20, 13, 1), 2, 1], [at(21, 13, 0), at(21, 13, 0), 1, 0]]);
  assert.deepEqual(p.places, [{ key: "tree:t1", name: "Oak", type: "tree", taps: 1, lastTs: at(20, 13, 0) }]);
  assert.equal(p.journeys.length, 2);
  assert.equal(I.personProfile("nobody", peopleFixture()), null);
});

test("a place profile shows daily taps, who tapped, and the newest 20 taps", () => {
  const f = placeFixture();
  const p = I.placeProfile("tree:t1", f);
  assert.equal(p.summary.taps, 3);
  assert.deepEqual(p.byDay, [{ day: "2026-10-03", taps: 1, people: 1 }, { day: "2026-10-04", taps: 1, people: 1 }, { day: "2026-10-05", taps: 1, people: 1 }]);
  assert.deepEqual(p.people, [{ uid: "u1", taps: 2, lastTs: at(5) }, { uid: "u2", taps: 1, lastTs: at(4) }]);
  assert.deepEqual(p.recent.map((r) => [r.uid, r.source]), [["u1", "map"], ["u2", "list"], ["u1", "map"]]);
  assert.equal(I.placeProfile("tree:nope", f), null);
  const many = Array.from({ length: 25 }, (_, i) => tap("u1", at(1 + i % 28, 10 + (i % 3))));
  assert.equal(I.placeProfile("tree:t1", { clicks: many }).recent.length, 20);
});

test("headline sentences are short plain English and skipped when data is missing", () => {
  const lines = I.headlineInsights({
    kpis: { activePeople: { change: 0.2344 } },
    punchcard: { busiestSlot: { weekday: 5, hour: 14, value: 3 } },
    topPlaces: [{ name: "Oak", taps: 12, people: 5 }],
    funnel: [{ key: "started", people: 10 }, { key: "arrived", people: 4 }],
    periodLabel: "15 days",
  });
  assert.deepEqual(lines, [
    "Active people up 23% on the previous 15 days.",
    "Busiest time: Saturdays around 2pm.",
    "Most tapped: Oak (12 taps from 5 people).",
    "4 in 10 people who started directions arrived.",
  ]);
  assert.deepEqual(I.headlineInsights({ kpis: { activePeople: { change: -0.1 } }, periodLabel: "7 days" }), ["Active people down 10% on the previous 7 days."]);
  assert.deepEqual(I.headlineInsights({ kpis: { activePeople: { change: null } } }), []);
});

test("a change on a small base is given as counts, not a percentage", () => {
  const line = (value, previous, label = "15 days") => I.headlineInsights({ kpis: { activePeople: { value, previous, change: (value - previous) / previous } }, periodLabel: label })[0];
  assert.equal(line(3, 2), "3 active people, up from 2 in the previous 15 days.");
  assert.equal(line(1, 2), "1 active person, down from 2 in the previous 15 days.");
  assert.equal(line(4, 4), "Active people unchanged on the previous 15 days.");
  assert.equal(line(9, 6), "Active people up 50% on the previous 15 days.");
});

test("headline hours read as midnight, noon, am and pm, and singular counts agree", () => {
  const line = (hour) => I.headlineInsights({ punchcard: { busiestSlot: { weekday: 0, hour, value: 1 } } })[0];
  assert.equal(line(0), "Busiest time: Mondays around midnight.");
  assert.equal(line(11), "Busiest time: Mondays around 11am.");
  assert.equal(line(12), "Busiest time: Mondays around noon.");
  assert.equal(I.headlineInsights({ topPlaces: [{ name: "Pond", taps: 1, people: 1 }] })[0], "Most tapped: Pond (1 tap from 1 person).");
});
