"use strict";
// The visit history (js/visit-log.js, spec/spec.md "Visit history"): which fixes count as a visit, the one-stay-one-visit rule,
// the on/off switch, clearing, and that it never touches anything that earns. The browser side is test/e2e/108-visit-log.spec.js.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const visits = require("../js/visit-log.js");

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const PUB = { id: "pub", latitude: 51.65, longitude: 0.05 };
const SHOP = { id: "shop", latitude: 51.66, longitude: 0.06 };
const PLACES = [PUB, SHOP];
const key = (place) => `id:${place.id}`;
const T0 = 1_700_000_000_000; // a real-looking clock: a stored time of 0 is not a time
const M = 1 / 111320; // a metre of latitude, in degrees

function fakeStorage(initial = {}) {
  const data = { ...initial };
  return {
    getItem: (k) => (k in data ? data[k] : null),
    setItem: (k, v) => { data[k] = String(v); },
    removeItem: (k) => { delete data[k]; },
    data,
  };
}
// A fix `metres` due north of a place.
const fix = (place, metres, accuracy = 5) => ({ latitude: place.latitude + metres * M, longitude: place.longitude, accuracy });
function setup() {
  const storage = fakeStorage();
  const tracker = visits.createVisitTracker(storage);
  const at = (f, now) => tracker.onFix(f, PLACES, { key, kind: "place", now: T0 + now });
  return { storage, at, count: (place = PUB) => visits.visitCountFor(key(place), storage) };
}

test("visit history: standing within 10 m of a place logs a visit, and with nothing that close the nearest place within 15 m does", () => {
  for (const metres of [9, 12, 14.9]) {
    const t = setup();
    assert.deepEqual(t.at(fix(PUB, metres), 1000), ["id:pub"], `${metres} m`);
    assert.equal(t.count(), 1);
  }
});

test("visit history: a place more than 15 m away is not a visit, however close to it", () => {
  for (const metres of [16, 20, 24, 26]) {
    const far = setup();
    assert.deepEqual(far.at(fix(PUB, metres), 1000), [], `${metres} m`);
    assert.deepEqual(visits.readVisitLog(far.storage), {});
  }
});

test("visit history: a place counts an indoor fix up to 40 m accuracy; worse, or no accuracy, is ignored", () => {
  const t = setup();
  t.at(fix(PUB, 1, 41), 1000);
  t.at({ latitude: PUB.latitude, longitude: PUB.longitude }, 2000);
  assert.equal(t.count(), 0);
  assert.deepEqual(t.at(fix(PUB, 12, 35), 3000), ["id:pub"]);
  assert.equal(t.count(), 1);
});

// Neighbours along one street: PUB at 0 m, NEXT 24 m north of it.
const NEXT = { id: "next", latitude: PUB.latitude + 24 * M, longitude: PUB.longitude };
function street(places = [PUB, NEXT]) {
  const storage = fakeStorage();
  const tracker = visits.createVisitTracker(storage);
  const at = (metres, now = 0, accuracy = 35) => tracker.onFix(fix(PUB, metres, accuracy), places, { key, kind: "place", now: T0 + now });
  return { storage, tracker, at };
}

test("visit history: between two places only the nearest is stamped", () => {
  assert.deepEqual(street().at(13), ["id:next"]);
  assert.deepEqual(street([NEXT, PUB]).at(11), ["id:pub"]);
});

test("visit history: a place within 10 m stops the wider 15 m reach adding another", () => {
  assert.deepEqual(street().at(9.5), ["id:pub"], "NEXT, 14.5 m away, is left alone");
});

test("visit history: indoor GPS jitter between two neighbours stamps only one of them", () => {
  const s = street();
  assert.deepEqual(s.at(11, 0), ["id:pub"]);
  assert.deepEqual(s.at(13, MIN), [], "NEXT is now the nearest");
  assert.deepEqual(s.at(13.5, 2 * MIN), []);
  assert.deepEqual(s.at(11.5, 3 * MIN), []);
  assert.deepEqual(Object.keys(visits.readVisitLog(s.storage)), ["id:pub"]);
  assert.deepEqual(s.at(75, 4 * MIN), [], "walked away");
  assert.deepEqual(s.at(37, 5 * MIN), ["id:next"], "NEXT counts once the phone has left the first");
});

test("visit history: sitting in a pub counts it, though a plaque just walked past has not been left yet", () => {
  const { places } = require("../data/boot-places.json");
  const [pub, plaque] = ["way/816156003", "folklore-62"].map((id) => places.find((place) => place.id === id));
  const storage = fakeStorage();
  const tracker = visits.createVisitTracker(storage);
  const at = (f, now) => tracker.onFix(f, [pub, plaque], { key, kind: "place", now: T0 + now });
  assert.deepEqual(at(fix(plaque, 0, 10), 0), ["id:folklore-62"], "walking past the plaque");
  // 12 m south of the pub's pin: about 40 m from the plaque, so it is not left, but it no longer explains the fix.
  assert.deepEqual(at(fix(pub, -12, 35), MIN), ["id:way/816156003"]);
});

test("visit history: a place within 10 m still counts while the phone is inside another, as before", () => {
  const s = street();
  s.at(11, 0);
  assert.deepEqual(s.at(22, MIN), ["id:next"]);
});

test("visit history: drifting 40 m from a place and back after 30 minutes is not a second visit", () => {
  const t = setup();
  t.at(fix(PUB, 2), 0);
  t.at(fix(PUB, 40, 35), 10 * MIN);
  t.at(fix(PUB, 2), 45 * MIN);
  assert.equal(t.count(), 1);
});

test("visit history: an event is never the nearest place within 15 m", () => {
  const storage = fakeStorage();
  const tracker = visits.createVisitTracker(storage);
  const event = { id: "fair", latitude: PUB.latitude + 9 * M, longitude: PUB.longitude };
  const recorded = tracker.onFix(fix(PUB, 12, 30), [event, PUB], { key: (p) => (p === event ? "" : key(p)), kind: "place", now: T0 });
  assert.deepEqual(recorded, ["id:pub"]);
});

test("visit history: a veteran tree keeps the 10 m, 25 m accuracy and 30 m leave rules, even beside places read on poorer fixes", () => {
  const storage = fakeStorage();
  const tracker = visits.createVisitTracker(storage);
  const tree = { id: "oak", latitude: PUB.latitude, longitude: PUB.longitude };
  const trees = [tree];
  const treeFix = (metres, accuracy, now) => tracker.onFix(fix(tree, metres, accuracy), trees, { key: () => "tree:oak", now: T0 + now });
  assert.deepEqual(treeFix(12, 5, 0), [], "no wider reach for trees");
  assert.deepEqual(treeFix(2, 26, 0), [], "a 26 m fix is too poor for a tree");
  assert.deepEqual(treeFix(2, 5, 0), ["tree:oak"]);
  // A poor fix that only places accept does not count as leaving the tree.
  tracker.onFix(fix(tree, 80, 35), [PUB], { key, kind: "place", now: T0 + 5 * MIN });
  assert.deepEqual(treeFix(2, 5, 45 * MIN), []);
  treeFix(35, 5, 46 * MIN);
  assert.deepEqual(treeFix(2, 5, 90 * MIN), ["tree:oak"], "35 m is still leaving a tree");
});

test("visit history: a tree the phone is at does not stop a place counting within 15 m", () => {
  const storage = fakeStorage();
  const tracker = visits.createVisitTracker(storage);
  const tree = { id: "oak", latitude: PUB.latitude + 12 * M, longitude: PUB.longitude };
  tracker.onFix(fix(tree, 1), [tree], { key: () => "tree:oak", now: T0 });
  assert.deepEqual(tracker.onFix(fix(PUB, 12), [PUB], { key, kind: "place", now: T0 }), ["id:pub"]);
});

test("visit history: one stay is one visit however many fixes arrive", () => {
  const t = setup();
  for (let i = 0; i < 50; i += 1) t.at(fix(PUB, 3), 1000 + i * 10 * 1000);
  assert.equal(t.count(), 1);
});

test("visit history: leaving beyond 50 m and returning counts again only once 30 minutes have passed", () => {
  const t = setup();
  t.at(fix(PUB, 2), 0);
  t.at(fix(PUB, 60), 5 * MIN);
  t.at(fix(PUB, 2), 10 * MIN);
  assert.equal(t.count(), 1, "back after 10 minutes is still the same outing");
  t.at(fix(PUB, 60), 12 * MIN);
  t.at(fix(PUB, 2), 31 * MIN);
  assert.equal(t.count(), 2, "left and back after 30 minutes counts");
});

test("visit history: wandering out to 45 m is not leaving", () => {
  const t = setup();
  t.at(fix(PUB, 2), 0);
  t.at(fix(PUB, 45), 10 * MIN);
  t.at(fix(PUB, 2), 45 * MIN);
  assert.equal(t.count(), 1);
});

test("visit history: staying put for 6 hours counts again, 5 hours does not", () => {
  const t = setup();
  t.at(fix(PUB, 2), 0);
  t.at(fix(PUB, 2), 5 * HOUR);
  assert.equal(t.count(), 1);
  t.at(fix(PUB, 2), 6 * HOUR);
  assert.equal(t.count(), 2);
});

test("visit history: a new session (app reopened) counts a returning visit once 30 minutes have passed since the last", () => {
  const storage = fakeStorage();
  visits.createVisitTracker(storage).onFix(fix(PUB, 2), PLACES, { key, now: T0 });
  visits.createVisitTracker(storage).onFix(fix(PUB, 2), PLACES, { key, now: T0 + 10 * MIN });
  assert.equal(visits.visitCountFor("id:pub", storage), 1);
  visits.createVisitTracker(storage).onFix(fix(PUB, 2), PLACES, { key, now: T0 + 40 * MIN });
  assert.equal(visits.visitCountFor("id:pub", storage), 2);
});

test("visit history: places are counted separately and keep first and last times", () => {
  const t = setup();
  t.at(fix(PUB, 1), 1000);
  t.at(fix(SHOP, 1), 2000);
  t.at(fix(PUB, 100), 3000);
  t.at(fix(PUB, 1), 2 * HOUR);
  const log = visits.readVisitLog(t.storage);
  assert.deepEqual(log["id:pub"], { count: 2, firstAt: T0 + 1000, lastAt: T0 + 2 * HOUR });
  assert.equal(log["id:shop"].count, 1);
});

test("visit history: switched off it records nothing but keeps the history; clearing deletes it", () => {
  const t = setup();
  t.at(fix(PUB, 1), 0);
  assert.equal(visits.visitLogEnabled(t.storage), true, "on by default");
  visits.setVisitLogEnabled(false, t.storage);
  assert.equal(visits.visitLogEnabled(t.storage), false);
  t.at(fix(SHOP, 1), 1000);
  t.at(fix(PUB, 100), 2000);
  t.at(fix(PUB, 1), 3 * HOUR);
  assert.equal(t.count(), 1, "existing history kept, nothing new added");
  assert.equal(t.count(SHOP), 0);
  visits.setVisitLogEnabled(true, t.storage);
  t.at(fix(SHOP, 1), 4 * HOUR);
  assert.equal(t.count(SHOP), 1);
  assert.equal(visits.clearVisitLog(t.storage), true);
  assert.deepEqual(visits.readVisitLog(t.storage), {});
  assert.equal(visits.visitLogEnabled(t.storage), true, "clearing leaves the switch alone");
});

test("visit history: corrupt or hand-edited storage reads as no visits and never throws", () => {
  for (const raw of ["{nope", "null", "[1]", '"x"', JSON.stringify({ a: { count: -1 }, b: { count: "3" }, c: 5 })]) {
    const storage = fakeStorage({ [visits.VISIT_LOG_KEY]: raw });
    assert.deepEqual(visits.readVisitLog(storage), {}, raw);
    const tracker = visits.createVisitTracker(storage);
    assert.deepEqual(tracker.onFix(fix(PUB, 1), PLACES, { key, now: 5 }), ["id:pub"], "a fresh visit is still recorded over junk");
    assert.equal(visits.visitCountFor("id:pub", storage), 1);
  }
  const refusing = { getItem() { throw new Error("blocked"); }, setItem() { throw new Error("full"); }, removeItem() { throw new Error("blocked"); } };
  assert.deepEqual(visits.readVisitLog(refusing), {});
  assert.equal(visits.visitLogEnabled(refusing), true);
  assert.deepEqual(visits.createVisitTracker(refusing).onFix(fix(PUB, 1), PLACES, { key, now: 5 }), []);
  assert.equal(visits.clearVisitLog(refusing), false);
});

test("visit history: the stamp says when the first visit was, with the time today and the date before that", () => {
  const first = new Date(2026, 11, 26, 12, 14).getTime();
  const sameDay = new Date(2026, 11, 26, 23, 59).getTime();
  const nextDay = new Date(2026, 11, 27, 0, 1).getTime();
  assert.equal(visits.visitStampText(0, first, sameDay), null);
  assert.equal(visits.visitStampHtml(0, first), "");
  assert.equal(visits.visitStampText(1, first, sameDay).headline, "First visit today at 12:14");
  assert.equal(visits.visitStampText(1, first, sameDay).spoken, "Visited once. First visit today at 12:14.");
  assert.equal(visits.visitStampText(1, first, nextDay).headline, "First visited 26 Dec 2026");
  assert.equal(visits.visitStampText(20, first, nextDay).headline, "First visited 26 Dec 2026");
  assert.equal(visits.visitStampText(20, first, nextDay).spoken, "Visited 20 times, first visited 26 Dec 2026.");
  assert.equal(visits.visitStampText(2, first, sameDay).spoken, "Visited 2 times, first visited today at 12:14.");
  assert.equal(visits.visitStampText(1, null, sameDay).headline, "First visit");
  const html = visits.visitStampHtml(20, first);
  assert.doesNotMatch(html, /Yours only|Not verified|earns nothing/);
});

test("visit history: a list row says first visit once, the count after that, and nothing for none", () => {
  assert.equal(visits.visitRowText(0), "");
  assert.equal(visits.visitRowText(1), "First visit");
  assert.equal(visits.visitRowText(3), "Visited 3 times");
});

test("visit history: an arrival rolls the old count out and welcomes back, a first visit is welcomed as the first", () => {
  assert.equal(visits.visitWelcomeText(21), "Welcome back. That is visit 21.");
  assert.equal(visits.visitWelcomeText(1), "Welcome. That is your first visit.");
  assert.equal(visits.visitWelcomeText(0), "");
  const html = visits.visitStampHtml(21, 1_700_000_000_000, { from: 20, arrival: true });
  assert.match(html, />20</);
  assert.match(html, />21</);
  assert.match(html, /Welcome back\. That is visit 21\./);
  assert.doesNotMatch(visits.visitStampHtml(21, 1_700_000_000_000), /Welcome/);
});

test("visit history: many visits touch no points, coins, walk progress or community state, and need none of them to run", () => {
  const others = {
    "ff-walk-progress-v1": '{"a":{"reached":[0],"startedAt":5,"completedAt":null}}',
    "ff-community-points-v1": "120",
    "ff-community-outbox-v1": "[]",
    "ff-collections-v1": '{"pub":1}',
    "ff-badges-v1": '["first"]',
    "ff-track-v1": "0",
  };
  const storage = fakeStorage(others);
  const before = JSON.stringify(others);
  const tracker = visits.createVisitTracker(storage);
  for (let i = 0; i < 40; i += 1) {
    for (const place of PLACES) {
      tracker.onFix(fix(place, 2), PLACES, { key, now: T0 + i * 7 * HOUR });
      tracker.onFix(fix(place, 80), PLACES, { key, now: T0 + i * 7 * HOUR + HOUR });
    }
  }
  assert.equal(visits.visitCountFor("id:pub", storage), 40);
  const { [visits.VISIT_LOG_KEY]: _log, [visits.VISIT_LOG_ENABLED_KEY]: _on, ...rest } = storage.data;
  assert.equal(JSON.stringify(rest), before, "every other stored value is exactly as it was");
  // Run alone in an empty world: no other script's functions exist, so a call into points, coins, the tracker or the network would throw.
  const source = fs.readFileSync(path.join(__dirname, "..", "js", "visit-log.js"), "utf8");
  const sandbox = vm.createContext({ localStorage: fakeStorage() });
  vm.runInContext(`${source}\nthis.api = { createVisitTracker, visitCountFor };`, sandbox);
  const result = sandbox.api.createVisitTracker().onFix(fix(PUB, 1), PLACES, { key, now: 1 });
  assert.deepEqual(Array.from(result), ["id:pub"]);
});

test("visit history: a fix only looks at places near it, so a long list is cheap", () => {
  const many = [];
  for (let i = 0; i < 20000; i += 1) many.push({ id: `p${i}`, latitude: 51.5 + (i % 200) * 0.001, longitude: -0.1 + Math.floor(i / 200) * 0.001 });
  many.push({ id: "target", latitude: 51.7, longitude: 0.3 });
  const storage = fakeStorage();
  const tracker = visits.createVisitTracker(storage);
  tracker.onFix({ latitude: 51.7, longitude: 0.3, accuracy: 4 }, many, { key: key, now: 1 });
  assert.equal(visits.visitCountFor("id:target", storage), 1);
  let worst = 0;
  for (let i = 0; i < 200; i += 1) {
    tracker.onFix({ latitude: 51.7 + i * 1e-7, longitude: 0.3, accuracy: 4 }, many, { key, now: 2 + i });
    worst = Math.max(worst, tracker.lastExamined);
  }
  assert.ok(worst >= 1 && worst <= 20, `each fix examined ${worst} places, not the 20,001 in the list`);
});

test("visit history: clearing while standing at a place does not instantly re-record it until the phone leaves and returns", () => {
  const t = setup();
  const tracker = visits.createVisitTracker(t.storage);
  const at = (f, now) => tracker.onFix(f, PLACES, { key, kind: "place", now: T0 + now });
  assert.deepEqual(at(fix(PUB, 2), 0), ["id:pub"]);
  assert.equal(tracker.clear(), true);
  assert.deepEqual(visits.readVisitLog(t.storage), {});
  assert.deepEqual(at(fix(PUB, 2), 1000), [], "next fix at the same spot records nothing");
  assert.deepEqual(at(fix(PUB, 2), 2 * HOUR), [], "still the same stay");
  at(fix(PUB, 60), 3 * HOUR);
  assert.deepEqual(at(fix(PUB, 2), 4 * HOUR), ["id:pub"], "leave and return counts");
});

test("visit history: off, leave, on, then return after 30 minutes counts", () => {
  const t = setup();
  t.at(fix(PUB, 2), 0);
  visits.setVisitLogEnabled(false, t.storage);
  t.at(fix(PUB, 60), 5 * MIN);
  visits.setVisitLogEnabled(true, t.storage);
  t.at(fix(PUB, 2), 40 * MIN);
  assert.equal(t.count(), 2);
});

test("visit history: clearing or switching with storage that refuses reports failure", () => {
  const refusing = { getItem: () => null, setItem() { throw new Error("full"); }, removeItem() { throw new Error("blocked"); } };
  assert.equal(visits.setVisitLogEnabled(false, refusing), false);
  assert.equal(visits.createVisitTracker(refusing).clear(), false);
});

test("visit history: a failed clear does not hold the place the phone is standing at", () => {
  const data = {};
  const storage = { getItem: (k) => (k in data ? data[k] : null), setItem: (k, v) => { data[k] = String(v); }, removeItem() { throw new Error("blocked"); } };
  const tracker = visits.createVisitTracker(storage);
  const at = (f, now) => tracker.onFix(f, PLACES, { key, now: T0 + now });
  assert.deepEqual(at(fix(PUB, 2), 0), ["id:pub"]);
  assert.equal(tracker.clear(), false);
  assert.deepEqual(at(fix(PUB, 2), 7 * HOUR), ["id:pub"], "behaviour unchanged: a long stay still counts again");
});

test("visit history: a stored value that reads as no visits still counts as something to clear", () => {
  assert.equal(visits.hasStoredVisitLog(fakeStorage()), false);
  assert.equal(visits.hasStoredVisitLog(fakeStorage({ "ff-visit-log-v1": "" })), false);
  const corrupt = fakeStorage({ "ff-visit-log-v1": "{not json" });
  assert.deepEqual(visits.readVisitLog(corrupt), {});
  assert.equal(visits.hasStoredVisitLog(corrupt), true);
  assert.equal(visits.hasStoredVisitLog(fakeStorage({ "ff-visit-log-v1": JSON.stringify({ a: { count: 0 } }) })), true);
  assert.equal(visits.clearVisitLog(corrupt), true);
  assert.equal(visits.hasStoredVisitLog(corrupt), false);
});

// Veteran trees share the store under a "tree:" key and the same tracker (the app calls onFix once for places, once for trees).
const treeKey = (tree) => `tree:r${tree.recordNumber}`;
const TREE = { recordNumber: 23941, latitude: 51.64, longitude: 0.04 };

test("visit history: a veteran tree within 10 m is logged under its own namespaced key, once per stay", () => {
  const storage = fakeStorage();
  const tracker = visits.createVisitTracker(storage);
  const trees = [TREE, { recordNumber: 5, latitude: 51.7, longitude: 0.2 }];
  assert.deepEqual(tracker.onFix(fix(TREE, 9), trees, { key: treeKey, now: T0 }), ["tree:r23941"]);
  assert.equal(visits.visitCountFor("tree:r23941", storage), 1);
  assert.equal(visits.visitCountFor("r23941", storage), 0);
  assert.deepEqual(tracker.onFix(fix(TREE, 2), trees, { key: treeKey, now: T0 + MIN }), [], "the same stay is not counted again");
  assert.deepEqual(tracker.onFix(fix(TREE, 12), trees, { key: treeKey, now: T0 + 2 * MIN }), [], "12 m is outside the radius");
  assert.equal(visits.visitCountFor("tree:r23941", storage), 1);
});

test("visit history: a tree and a place with the same raw id never share a count", () => {
  const storage = fakeStorage();
  const tracker = visits.createVisitTracker(storage);
  const both = { latitude: 51.6, longitude: 0.01 };
  tracker.onFix({ ...both, accuracy: 4 }, [{ ...both, id: "r7" }], { key, now: T0 });
  tracker.onFix({ ...both, accuracy: 4 }, [{ ...both, recordNumber: 7 }], { key: treeKey, now: T0 });
  assert.equal(visits.visitCountFor("id:r7", storage), 1);
  assert.equal(visits.visitCountFor("tree:r7", storage), 1);
});

test("visit history: a fix only looks at trees near it, so 6,500 trees stay cheap", () => {
  const trees = [];
  for (let i = 0; i < 6500; i += 1) trees.push({ recordNumber: i, latitude: 51.6 + (i % 80) * 0.002, longitude: 0.0 + Math.floor(i / 80) * 0.002 });
  const tracker = visits.createVisitTracker(fakeStorage());
  let worst = 0;
  for (let i = 0; i < 100; i += 1) {
    tracker.onFix({ latitude: 51.6 + i * 1e-6, longitude: 0.0, accuracy: 4 }, trees, { key: treeKey, now: T0 + i });
    worst = Math.max(worst, tracker.lastExamined);
  }
  assert.ok(worst >= 1 && worst <= 20, `each fix examined ${worst} trees, not the 6,500 in the list`);
});

test("visit history: alternating landmark and tree lists builds each lookup grid once, not on every fix", () => {
  const places = [];
  const trees = [];
  for (let i = 0; i < 500; i += 1) {
    places.push({ id: `p${i}`, latitude: 51.5 + (i % 25) * 0.002, longitude: -0.1 + Math.floor(i / 25) * 0.002 });
    trees.push({ recordNumber: i, latitude: 51.6 + (i % 25) * 0.002, longitude: 0.0 + Math.floor(i / 25) * 0.002 });
  }
  const tracker = visits.createVisitTracker(fakeStorage());
  let worst = 0;
  for (let i = 0; i < 50; i += 1) {
    const fix = { latitude: 51.55 + i * 1e-6, longitude: 0.05, accuracy: 4 };
    tracker.onFix(fix, places, { key, now: T0 + i });
    const first = tracker.lastExamined;
    tracker.onFix(fix, trees, { key: treeKey, now: T0 + i });
    worst = Math.max(worst, first + tracker.lastExamined);
  }
  assert.equal(tracker.gridBuilds, 2);
  assert.ok(worst <= 40, `one fix examined ${worst} places and trees together`);
});

test("visit history: a list that grows in place rebuilds the lookup grid so the new places are found", () => {
  const list = [{ id: "a", latitude: 51.5, longitude: 0 }];
  const storage = fakeStorage();
  const tracker = visits.createVisitTracker(storage);
  tracker.onFix({ latitude: 51.7, longitude: 0.2, accuracy: 4 }, list, { key, now: T0 });
  assert.equal(visits.visitCountFor("id:b", storage), 0);
  list.push({ id: "b", latitude: 51.7, longitude: 0.2 });
  tracker.onFix({ latitude: 51.7, longitude: 0.2, accuracy: 4 }, list, { key, now: T0 + 1 });
  assert.equal(visits.visitCountFor("id:b", storage), 1);
});

test("visit history: a poor-accuracy fix examines no places", () => {
  const tracker = visits.createVisitTracker(fakeStorage());
  tracker.onFix(fix(PUB, 3, 5), PLACES, { key, now: T0 });
  tracker.onFix(fix(PUB, 3, 60), PLACES, { key, now: T0 + 1 });
  assert.equal(tracker.lastExamined, 0);
});

test("visit history: a pond counts by the distance handed in (its bank), and neither it nor a pub beside it holds the other back", () => {
  const storage = fakeStorage();
  const tracker = visits.createVisitTracker(storage);
  const pond = { id: "pond", latitude: 51.65, longitude: 0.05 };
  const distance = (latitude) => Math.max(0, (latitude - pond.latitude) / M - 100); // a bank 100 m north of the pin
  const bank = (metres) => fix(pond, 100 + metres);
  const onFix = (metres, now) => tracker.onFix(bank(metres), [pond], { key, kind: "place", distance, now: T0 + now });
  assert.deepEqual(onFix(40, 0), []);
  assert.deepEqual(onFix(12, MIN), ["id:pond"]);
  const pub = { id: "pub-by-pond", latitude: bank(24).latitude, longitude: 0.05 };
  assert.deepEqual(tracker.onFix(bank(12), [pub], { key, kind: "place", now: T0 + 2 * MIN }), ["id:pub-by-pond"]);
});
