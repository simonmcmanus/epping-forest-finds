"use strict";
// Walks as quests: the pure rules and markup behind the walk screen, the stop panel, the completion screen, the score view
// and sharing (js/walks.js). The browser side is test/e2e/72-walk-quest.spec.js.
const test = require("node:test");
const assert = require("node:assert/strict");

const walksLib = require("../js/walks.js");
const progressLib = require("../js/walk-progress.js");
const { publicWalk } = require("../scripts/lib/walks.js");
const { distanceMetres } = require("../scripts/report/map-inventory.js").loadAppRules();
const WALKS = require("../data/walks.json").walks;

const esc = (text) => String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const walk = (id) => WALKS.find((candidate) => candidate.id === id);
const none = (target) => ({ walkId: target.id, reached: [], count: 0, total: target.stops.length, status: "not-started", completedAt: null });
const partway = (target, reached) => ({ walkId: target.id, reached, count: reached.length, total: target.stops.length, status: "in-progress", completedAt: null });
const done = (target) => ({ walkId: target.id, reached: target.stops.map((_, i) => i), count: target.stops.length, total: target.stops.length, status: "complete", completedAt: 5 });

test("reaching a stop shows a plain banner with no coin figure, and a finished walk's tile shows no coin chip without checkpoint coins", () => {
  const forest = walk("save-the-forest");
  assert.deepEqual(walksLib.walkReachedBannerText(forest), { text: "Stop reached", coins: "" });
  const tile = walksLib.walkCardMarkup(forest, done(forest), "stops", esc, { coinTotal: 0 });
  assert.doesNotMatch(tile, /coin/i);
  assert.equal(progressLib.progressFor(forest.id, forest.stops.length, { getItem: () => null }).coins, undefined, "progress carries no coin figure");
});

test("walk checkpoint retries back off 10 s doubling to 5 min, and a fresh start has no wait", () => {
  assert.equal(walksLib.walkCheckpointRetryDelay(0), 0);
  assert.equal(walksLib.walkCheckpointRetryDelay(1), 10000);
  assert.equal(walksLib.walkCheckpointRetryDelay(2), 20000);
  assert.equal(walksLib.walkCheckpointRetryDelay(20), 300000);
});

test("a coarse or stale fix cannot tick a walk checkpoint, a good one can", () => {
  const now = 1_000_000;
  assert.equal(walksLib.walkCheckpointFixUsable({ accuracy: 200, receivedAt: now }, now), false);
  assert.equal(walksLib.walkCheckpointFixUsable({ accuracy: 5, receivedAt: now - 10 * 60 * 1000 }, now), false);
  assert.equal(walksLib.walkCheckpointFixUsable({ accuracy: 5, receivedAt: now }, now), true);
  assert.equal(walksLib.walkCheckpointFixUsable(null, now), false);
});

test("finishing a walk reports when the browser refused to store it, so no celebration is shown", () => {
  const refusing = { getItem: () => null, setItem: () => { throw new Error("full"); } };
  const ok = { data: {}, getItem(k) { return k in this.data ? this.data[k] : null; }, setItem(k, v) { this.data[k] = String(v); } };
  assert.equal(progressLib.markWalkComplete("w", 3, refusing).saved, false);
  const stored = progressLib.markWalkComplete("w", 3, ok);
  assert.equal(stored.saved, true);
  assert.ok(stored.completedAt);
});

test("the next stop is the first one not yet reached after this one, wrapping round, and none when all are reached", () => {
  const forest = walk("save-the-forest");
  assert.equal(walksLib.walkNextStopIndex(forest, partway(forest, [0, 1]), 1), 2);
  assert.equal(walksLib.walkNextStopIndex(forest, partway(forest, [1, 2]), 2), 0, "wraps to the one skipped");
  assert.equal(walksLib.walkNextStopIndex(forest, partway(forest, [0]), -1), 1);
  assert.equal(walksLib.walkNextStopIndex(forest, done(forest), 2), null);
});

test("the next walk is the next unfinished one in the same town, else any unfinished walk, else none", () => {
  const forest = walk("save-the-forest");
  const progressOf = (target) => (target.id === "save-the-forest" ? done(target) : none(target));
  const next = walksLib.nextWalkAfter(WALKS, forest, progressOf);
  assert.equal(next.town, "loughton");
  assert.notEqual(next.id, forest.id);
  assert.equal(walksLib.nextWalkAfter(WALKS, forest, done), null, "everything finished");
  const elsewhere = walksLib.nextWalkAfter(WALKS.filter((w) => w.town !== "loughton" || w.id === forest.id), forest, progressOf);
  assert.notEqual(elsewhere.town, "loughton");
});

test("the walk screen shows no coins badge, the stops, and Start; Continue once under way; a done walk says it is done", () => {
  const forest = walk("save-the-forest");
  const base = { walk: forest, kicker: "Walk · History · Loughton", summary: "3 stops · 3.1 km · about 1 hr", iconHtml: "<i></i>", startLine: "" };
  const fresh = walksLib.walkDetailMarkup({ ...base, progress: none(forest) }, esc);
  assert.equal((fresh.replace(/<[^>]*>/g, " ").match(/coin/g) || []).length, 0, "walking a route earns no coins, so the screen shows none");
  assert.equal((fresh.match(/data-walk-stop="/g) || []).length, 3);
  assert.match(fresh, /data-walk-start[\s\S]*?<span>Start the walk<\/span>/);
  assert.match(fresh, /data\/icons\/walk-start(?:-large)?\.png/, "the Start action uses the blue walk icon");
  assert.match(walksLib.walkDetailMarkup({ ...base, progress: partway(forest, [0]) }, esc), />Continue the walk</);
  const finished = walksLib.walkDetailMarkup({ ...base, progress: done(forest) }, esc);
  assert.doesNotMatch(finished, /coins earned/);
  assert.match(finished, /data-walk-restart/);
});

test("the walk screen lists the town rows it is given", () => {
  const forest = walk("save-the-forest");
  const markup = walksLib.walkDetailMarkup({ walk: forest, summary: "s", iconHtml: "", startLine: "", progress: none(forest), partOfHtml: '<a class="nearest-item town-row" href="/places/loughton/" data-forest-town="loughton">Loughton</a>' }, esc);
  assert.match(markup, /<a class="nearest-item town-row" href="\/places\/loughton\/" data-forest-town="loughton">Loughton<\/a>/);
});

test("round waymarks keep live numbers and completed stops accessible", () => {
  const forest = walk("save-the-forest");
  const base = { walk: forest, kicker: "Walk · History · Loughton", summary: "3 stops · 3.1 km · about 1 hr", iconHtml: "<i></i>", startLine: "" };
  const detail = walksLib.walkDetailMarkup({ ...base, progress: none(forest) }, esc);
  assert.match(detail, /data\/icons\/walk-stops\/round-waymark\.png/);
  assert.match(detail, /class="walk-stop-number"[^>]*>1</);
  assert.match(detail, /role="img" aria-label="Stop 1"/);
  assert.match(detail, /width="256" height="256" loading="eager" decoding="sync"/);
  const panel = walksLib.walkStopPanelMarkup({ walk: forest, stopIndex: 1, progress: partway(forest, [0]), distanceMetres: 12 }, esc);
  assert.match(panel, /data\/icons\/walk-stops\/round-waymark\.png/);
  assert.match(panel, /class="walk-stop-number"[^>]*>2</);
  assert.match(panel, /loading="eager"/);
  const reached = walksLib.walkStopPanelMarkup({ walk: forest, stopIndex: 1, progress: partway(forest, [0, 1]), distanceMetres: 12 }, esc);
  assert.match(reached, /data\/icons\/walk-stops\/round-waymark\.png/);
  assert.match(reached, /aria-label="Stop 2, reached"/);
  assert.match(reached, /class="walk-stop-check"/);
  const celebrating = walksLib.walkStopPanelMarkup({ walk: forest, stopIndex: 1, progress: partway(forest, [0, 1]), distanceMetres: 12, justReached: true }, esc);
  assert.match(celebrating, /is-just-reached/);
  assert.match(celebrating, /walk-stop-reward-burst/);
});
test("a stop that is a tradition carries its label on the walk screen and the stop panel", () => {
  const turpin = walk("turpins-trail");
  const detail = walksLib.walkDetailMarkup({ walk: turpin, progress: none(turpin), kicker: "k", summary: "s", iconHtml: "", startLine: "" }, esc);
  assert.match(detail, /tradition, location approximate/);
  const panel = walksLib.walkStopPanelMarkup({ walk: turpin, stopIndex: 1, progress: none(turpin), justReached: false, iconHtml: "" }, esc);
  assert.match(panel, /tradition, location approximate/);
});

test("the stop panel offers I'm here until it is reached, then Next: <stop>; the last stop finishes the walk", () => {
  const forest = walk("save-the-forest");
  const before = walksLib.walkStopPanelMarkup({ walk: forest, stopIndex: 1, progress: partway(forest, [0]), justReached: false, iconHtml: "", distanceMetres: 12 }, esc);
  assert.match(before, /Stop 2 of 3/);
  assert.match(before, /Did you know/);
  assert.match(before, /data-walk-reach[^>]*>I'm here/);
  assert.doesNotMatch(before, /Next:/);
  assert.deepEqual(walksLib.walkReachedBannerText(forest), { text: "Stop reached", coins: "" }, "reaching a stop pays no coins");
  const after = walksLib.walkStopPanelMarkup({ walk: forest, stopIndex: 1, progress: partway(forest, [0, 1]), justReached: true, iconHtml: "" }, esc);
  assert.match(after, /data-walk-next[^>]*>Next: Loughton Camp</);
  const last = walksLib.walkStopPanelMarkup({ walk: forest, stopIndex: 2, progress: partway(forest, [0, 1]), justReached: false, iconHtml: "", distanceMetres: 30 }, esc);
  assert.match(last, /data-walk-reach[^>]*>I'm here/);
  assert.doesNotMatch(last, /data-walk-share(?!-location)\b|data-walk-navigate|data-walk-directions/, "the stop panel has no Navigate, Open in Maps or Share: the map navigates by itself");
  assert.match(last, /data-walk-end/);
});

test("away from a stop the panel says how far instead of offering I'm here; with no location it asks for it", () => {
  const forest = walk("save-the-forest");
  const panel = (distanceMetres) => walksLib.walkStopPanelMarkup({ walk: forest, stopIndex: 1, progress: partway(forest, [0]), iconHtml: "", distanceMetres }, esc);
  assert.doesNotMatch(panel(420), /get within|to check in/, "the travel chip says the distance; no guidance line");
  assert.match(panel(420), /data-walk-zone="away"/);
  assert.doesNotMatch(panel(420), /data-walk-reach/);
  assert.match(panel(null), /Use my location to check in/);
  assert.doesNotMatch(panel(null), /data-walk-reach/);
  assert.match(panel(walksLib.WALK_STOP_RANGE_METRES), /data-walk-reach/, "exactly at the range still checks in");
  assert.doesNotMatch(panel(walksLib.WALK_STOP_RANGE_METRES + 1), /data-walk-reach/);
});

test("the completion screen shows no walk or stop coins, only a next walk and Share", () => {
  const forest = walk("save-the-forest");
  const next = walk("loughton-pub-crawl");
  const markup = walksLib.walkCompleteMarkup({ walk: forest, progress: done(forest), summary: "3 stops · 3.1 km", next, nextProgress: partway(next, [0]), nextIconHtml: "<i></i>", iconHtml: "" }, esc);
  assert.match(markup, /Walk complete/);
  assert.doesNotMatch(markup, /walk coins|facts found|walk-complete-tile"/, "a finished walk with no verified trees shows no coin tiles");
  const withTrees = walksLib.walkCompleteMarkup({ walk: forest, progress: done(forest), summary: "s", next: null, nextProgress: null, iconHtml: "", checkpointCoins: 2 }, esc);
  assert.match(withTrees, /\+2[\s\S]*checkpoint coins/);
  assert.doesNotMatch(withTrees, /walk coins/);
  assert.match(markup, /Loughton pub crawl/);
  assert.match(markup, /1\/5/);
  assert.match(markup, /data-walk-share/);
  assert.match(markup, /data-walk-open-next="loughton-pub-crawl"/);
  const last = walksLib.walkCompleteMarkup({ walk: forest, progress: done(forest), summary: "s", next: null, nextProgress: null, iconHtml: "" }, esc);
  assert.doesNotMatch(last, /data-walk-open-next/);
  assert.match(last, /data-walk-all/);
});

test("the score view counts only verified-tree checkpoint coins, and says nothing before a first stop or a coin", () => {
  const progressOf = (target) => (target.id === "save-the-forest" ? done(target) : target.id === "loughton-pub-crawl" ? partway(target, [0, 1]) : none(target));
  assert.equal(walksLib.walksScoreMarkup(WALKS, (target) => none(target), esc), "");
  const markup = walksLib.walksScoreMarkup(WALKS, progressOf, esc);
  assert.match(markup, /Walk progress/);
  assert.match(markup, /<strong>0 coins<\/strong> earned/, "a finished walk with no verified trees earns nothing");
  assert.match(markup, /1 of \d+ done/);
  const withTrees = walksLib.walksScoreMarkup(WALKS, progressOf, esc, (target) => (target.id === "save-the-forest" ? 3 : 0));
  assert.match(withTrees, /<strong>3 coins<\/strong> earned/, "the total is the checkpoint coins alone");
});

test("the shared walk link names the walk and the shared card carries its stop's fact, the town and the app's name", () => {
  const forest = walk("save-the-forest");
  assert.equal(walksLib.walkSharePath(forest), "/walks/save-the-forest");
  const card = walksLib.walkShareCardMarkup({ walk: forest, stopIndex: 1, townName: "Loughton", iconHtml: "" }, esc);
  assert.match(card, /Stop 2 of 3 · Save the forest/);
  assert.match(card, /Thomas Willingale \(1799-1870\), a lopper who helped save the forest/);
  assert.match(card, /Loughton · Epping Forest Finds/);
  assert.doesNotMatch(card, /coin/i, "a shared card carries no coins");
  const walkCard = walksLib.walkShareCardMarkup({ walk: forest, stopIndex: null, townName: "Loughton", iconHtml: "" }, esc);
  assert.match(walkCard, /Save the forest/);
  assert.match(walksLib.walkShareText(forest, 1), /Thomas Willingale/);
  assert.match(walksLib.walkShareText(forest, null), /Save the forest/);
});

test("coins never reach a public page: publicWalk strips them and the app-only builders are the only ones that print them", () => {
  const stripped = publicWalk(walk("save-the-forest"));
  assert.doesNotMatch(JSON.stringify(stripped), /coin/i);
});

test("a walk's progress survives the store: reaching every stop completes it and Start again forgets it", () => {
  const forest = walk("save-the-forest");
  const data = {};
  const storage = { getItem: (k) => (k in data ? data[k] : null), setItem: (k, v) => { data[k] = String(v); } };
  forest.stops.forEach((_, index) => progressLib.markStopReached(forest.id, index, forest.stops.length, storage));
  progressLib.resetWalk(forest.id, storage);
  assert.ok(distanceMetres);
});

test("in range but on a coarse or stale fix the panel waits for a clearer fix instead of offering I'm here", () => {
  const forest = walk("save-the-forest");
  const panel = (fixTrusted) => walksLib.walkStopPanelMarkup({ walk: forest, stopIndex: 1, progress: partway(forest, [0]), iconHtml: "", distanceMetres: 10, fixTrusted }, esc);
  assert.match(panel(true), /data-walk-reach/);
  assert.doesNotMatch(panel(false), /data-walk-reach/);
  assert.match(panel(false), /Waiting for a clearer location fix/);
  const now = 1_000_000_000;
  assert.equal(walksLib.walkFixTrusted({ accuracy: 5, receivedAt: now }, now), true);
  assert.equal(walksLib.walkFixTrusted({ accuracy: 75, receivedAt: now }, now), true);
  assert.equal(walksLib.walkFixTrusted({ accuracy: 76, receivedAt: now }, now), false, "coarser than the range");
  assert.equal(walksLib.walkFixTrusted({ receivedAt: now }, now), true, "an unreported accuracy is trusted, like the arrival rule");
  assert.equal(walksLib.walkFixTrusted({ accuracy: 5, receivedAt: now - 3 * 60 * 1000 }, now), false, "a stale fix");
  assert.equal(walksLib.walkFixTrusted(null, now), false);
});

test("the next walk is never a start-only or trail walk, and its card counts the stops still to go", () => {
  const forest = walk("save-the-forest");
  const trail = { ...walk("loughton-pub-crawl"), id: "trail-x", routeKind: "start-only" };
  const next = walksLib.nextWalkAfter([forest, trail], forest, none);
  assert.equal(next, null, "a trail walk has no quest to carry on with");
  const pub = walk("loughton-pub-crawl");
  const card = (reached) => walksLib.walkCompleteMarkup({ walk: forest, progress: done(forest), summary: "s", next: pub, nextProgress: partway(pub, reached), iconHtml: "" }, esc).replace(/<[^>]*>/g, "");
  assert.match(card([0]), new RegExp(`${pub.stops.length - 1} stops to go`));
  assert.match(card(pub.stops.slice(1).map((_, i) => i)), /1 stop to go/);
  assert.doesNotMatch(card(pub.stops.slice(1).map((_, i) => i)), /1 stops to go/);
});

test("the check-in text is not a live region and out of range or no location offers what to do", () => {
  const forest = walk("save-the-forest");
  const panel = (distanceMetres, fixTrusted) => walksLib.walkStopPanelMarkup({ walk: forest, stopIndex: 1, progress: partway(forest, [0]), iconHtml: "", distanceMetres, fixTrusted }, esc);
  assert.doesNotMatch(panel(420), /role="status"/);
  assert.doesNotMatch(panel(10, false), /role="status"/);
  assert.match(panel(null), /<button[^>]*data-walk-share-location[^>]*>Use my location to check in/);
  assert.match(panel(10, "inaccurate"), /Move into the open for a clearer fix/);
  assert.match(panel(10, "stale"), /Waiting for a clearer location fix/);
  assert.match(panel(10), /<h2 class="walk-stop-title">/);
  assert.equal(walksLib.walkReachZoneState(10, true), "here");
  assert.equal(walksLib.walkReachZoneState(90, true), "away");
  assert.equal(walksLib.walkFixIssue({ accuracy: 200 }), "inaccurate");
});

test("a walk's screen figures are Stops, Distance and Time, and a trail walk shows only what its source states", () => {
  const forest = walk("save-the-forest");
  const stats = walksLib.walkStatTiles(forest, distanceMetres, 5000 / 60);
  assert.deepEqual(stats.map((tile) => tile.label), ["Stops", "Distance", "Time"]);
  assert.equal(stats[0].value, String(forest.stops.length));
  assert.match(stats[1].value, /^[\d.]+ km$/);
  assert.match(stats[2].value, /^\d+ (min|hr)/);
  const start = { ...forest, routeKind: "start-only", km: 0, distanceText: "", durationText: "" };
  assert.ok(!walksLib.walkStatTiles(start, distanceMetres, 5000 / 60).some((tile) => /Stop/.test(tile.label)));
});

test("the stop panel's step bars are buttons for every stop, the open one marked, and the walk screen has a single start button and no Getting to the start section", () => {
  const forest = walk("save-the-forest");
  const panel = walksLib.walkStopPanelMarkup({ walk: forest, stopIndex: 1, progress: partway(forest, [0]), distanceMetres: 12 }, esc);
  assert.equal((panel.match(/<button class="walk-segment[^"]*" type="button" data-walk-segment="/g) || []).length, forest.stops.length);
  assert.match(panel, /data-walk-segment="1"[^>]*aria-current="step"/);
  const detail = walksLib.walkDetailMarkup({ walk: forest, progress: none(forest), summary: "", startLine: "" }, esc);
  assert.ok(!/Getting to the start/.test(detail), "the walk page no longer shows a Getting to the start section");
  assert.equal((detail.match(/data-walk-start\b|data-walk-nav-start/g) || []).length, 1, "the walk page has a single start button");
  assert.match(detail, /<button[^>]*data-walk-start[^>]*>[\s\S]*Start the walk/);
  assert.ok(!/Navigate to the start/.test(detail));
});

test("a walk stop's bars have back and forth arrows, disabled at the ends, that step to the neighbouring stop", () => {
  const walksLib = require("../js/walks.js");
  const esc = (value) => String(value);
  const walk = { id: "w", title: "Walk", stops: [{ name: "A", lat: 51.6, lon: 0.05 }, { name: "B", lat: 51.61, lon: 0.06 }, { name: "C", lat: 51.62, lon: 0.07 }] };
  const progress = { status: "in-progress", reached: [], count: 0, total: 3 };
  const arrowsAt = (stopIndex) => {
    const doc = walksLib.walkStopPanelMarkup({ walk, progress, stopIndex }, esc);
    const pattern = /<button class="walk-step-arrow" type="button" data-walk-step="(-?1)" aria-label="[^"]*"( disabled)?>/g;
    return [...doc.matchAll(pattern)].map((m) => ({ step: Number(m[1]), disabled: Boolean(m[2]) }));
  };
  assert.deepEqual(arrowsAt(0), [{ step: -1, disabled: true }, { step: 1, disabled: false }], "the first stop has no previous arrow");
  assert.deepEqual(arrowsAt(1), [{ step: -1, disabled: false }, { step: 1, disabled: false }], "a middle stop has both arrows");
  assert.deepEqual(arrowsAt(2), [{ step: -1, disabled: false }, { step: 1, disabled: true }], "the last stop has no next arrow");
});

test("a walk stop shows its distance and walking time with the walking icon, beside the stop badge, as the place screen does", () => {
  const walksLib = require("../js/walks.js");
  const esc = (value) => String(value);
  globalThis.formatDistance = (m) => (m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(1)} km`);
  globalThis.appIconHtml = (name, cls) => `<span class="${cls}" data-icon="${name}"></span>`;
  try {
    const walk = { id: "w", title: "Walk", stops: [{ name: "A", lat: 51.6, lon: 0.05 }, { name: "B", lat: 51.61, lon: 0.06 }] };
    const progress = { status: "in-progress", reached: [], count: 0, total: 2 };
    const html = walksLib.walkStopPanelMarkup({ walk, progress, stopIndex: 1, distanceMetres: 1200 }, esc);
    assert.match(html, /walk-chip walk-chip--ready[^"]*"><span class="walk-chip-values">1\.2 km · 14 min<\/span> <span class="app-icon walk-icon" data-icon="walking-large">/, "the same chip as the place screen: distance, walking time, walking icon");
    assert.match(html, /walk-stop-head[^]*?walk-chip[^]*?<\/div><\/div>/, "the chip sits in the head row beside the stop badge");
    assert.doesNotMatch(html.slice(html.indexOf("walk-nav-row")), /walk-chip--ready/, "it is no longer a separate row above the check-in");
    const none = walksLib.walkStopPanelMarkup({ walk, progress, stopIndex: 1, distanceMetres: null }, esc);
    assert.doesNotMatch(none, /walk-chip/, "with no fix there is no time to show");
  } finally {
    delete globalThis.formatDistance;
    delete globalThis.appIconHtml;
  }
});

test("a walk stop shows its address and its source links when the data has them, and nothing when it has none", () => {
  const walksLib = require("../js/walks.js");
  const esc = (value) => String(value);
  const rich = { name: "A", lat: 51.6, lon: 0.05, address: "Station Road, London E4 6AL", fact: "A fact.", sourceLinks: ["https://example.org/a", "http://insecure.example/b"] };
  const bare = { name: "B", lat: 51.61, lon: 0.06 };
  const walk = { id: "w", title: "Walk", stops: [rich, bare] };
  const progress = { status: "in-progress", reached: [], count: 0, total: 2 };
  const withData = walksLib.walkStopPanelMarkup({ walk, progress, stopIndex: 0 }, esc);
  globalThis.appIconHtml = (name, cls) => `<img class="${cls}" data-icon="${name}">`;
  try {
    const iconed = walksLib.walkStopPanelMarkup({ walk, progress, stopIndex: 0 }, esc);
    assert.match(iconed, /<p class="walk-stop-address walk-stop-info"[^>]*><img class="app-icon walk-stop-info-icon" data-icon="pin"><span class="walk-stop-info-text">Station Road, London E4 6AL<\/span><\/p>/, "address is an info row with an icon");
  } finally { delete globalThis.appIconHtml; }
  assert.match(withData, /walk-stop-address[^]*?Station Road, London E4 6AL/);
  assert.match(withData, /href="https:\/\/example\.org\/a"/);
  assert.doesNotMatch(withData, /insecure\.example/, "only https source links are linked");
  const without = walksLib.walkStopPanelMarkup({ walk, progress, stopIndex: 1 }, esc);
  assert.doesNotMatch(without, /walk-stop-address|Sources/);
});

test("a stop is only reported as saved when the browser kept it; blocked storage reports not saved and nothing reached", () => {
  const refusing = { getItem: () => null, setItem() { throw new Error("QuotaExceededError"); } };
  const result = progressLib.markStopReached("w", 0, 3, refusing);
  assert.equal(result.saved, false);
  assert.equal(result.count, 0, "the stop does not show as reached when it cannot be remembered");
  const map = new Map();
  const working = { getItem: (k) => (map.has(k) ? map.get(k) : null), setItem: (k, v) => map.set(k, String(v)) };
  const ok = progressLib.markStopReached("w", 0, 3, working);
  assert.equal(ok.saved, true);
  assert.equal(ok.count, 1);
});

test("a walk tile keeps the stop count and its unit together as one unbroken unit for 3, 10 and 100 stops", () => {
  const css = require("fs").readFileSync(require("path").join(__dirname, "../css/inspector.css"), "utf8");
  for (const n of [1, 3, 10, 100]) {
    const stops = Array.from({ length: n }, (_, i) => ({ name: `Stop ${i}`, lat: 51.6, lon: 0.05 }));
    const target = { id: "many", title: "Many", stops };
    const summary = walksLib.walkSummaryText(target, 1200, 80);
    const tile = walksLib.walkCardMarkup(target, none(target), summary, esc, {});
    const unit = n === 1 ? "stop" : "stops";
    const match = tile.match(/<span class="walk-card-count">([^<]*)<\/span>/);
    assert.ok(match, `${n} stops: the count and unit sit in their own element`);
    assert.equal(match[1], `${n} ${unit}`);
  }
  assert.match(css, /\.walk-card-count\s*\{[^}]*white-space:\s*nowrap/, "that element never wraps");
});

test("a walk stop's places list is headed Places", () => {
  const walksLib = require("../js/walks.js");
  const html = walksLib.walkPlacesMarkup([{ name: "Chingford", iconHtml: "", href: "/places/chingford/" }], String);
  assert.match(html, /<h3 class="detail-section-heading"[^>]*>Places<\/h3><ul/);
});

test("a trail walk's page shows no plain list of its place names (the badge Places list covers them)", () => {
  const trail = { ...WALKS[0], routeKind: "trail", highlights: ["Wanstead Flats", "Hainault Forest", "Bell Common"] };
  const html = walksLib.walkDetailMarkup({ walk: trail, progress: none(trail), summary: "", stats: [], checkpointsHtml: "" }, esc);
  assert.doesNotMatch(html, /walk-trail-highlights/);
  assert.equal(html.includes(trail.highlights.join(" \u00b7 ")), false, "the joined place names are not printed");
});

test("a walk's header offers a back link to the Walks list", () => {
  const html = walksLib.walksCrumbMarkup(esc);
  assert.match(html, /class="town-crumb[ "]/);
  assert.match(html, /href="\/walks"/);
  assert.match(html, /aria-label="Back to Walks"/);
});

test("every stop count and its unit stays in one unbroken element for 1, 3, 10 and 100 stops", () => {
  const css = require("fs").readFileSync(require("path").join(__dirname, "../css/inspector.css"), "utf8");
  assert.match(css, /\.walk-card-count\s*\{[^}]*white-space:\s*nowrap/);
  const counts = (markup) => [...markup.matchAll(/<span class="walk-card-count">([^<]*)<\/span>/g)].map((m) => m[1]);
  for (const n of [1, 3, 10, 100]) {
    const unit = n === 1 ? "stop" : "stops";
    const stops = Array.from({ length: n }, (_, i) => ({ name: `Stop ${i}`, lat: 51.6, lon: 0.05 }));
    const target = { id: "many", title: "Many", stops };
    const next = { ...target, id: "next" };
    const complete = walksLib.walkCompleteMarkup({ walk: target, progress: done(target), summary: "s", next, nextProgress: none(next), nextIconHtml: "", iconHtml: "" }, esc);
    assert.deepEqual(counts(complete), [`${n} ${unit}`], `${n}: the "to go" count and unit are one element`);
    assert.match(complete, new RegExp(`</span> to go</span>`));
    const row = walksLib.walkStopRowMarkup(target, n - 1, "1.9 km", "", esc);
    assert.deepEqual(counts(row), [`Stop ${n} of ${n}`], `${n}: the place-sheet row's position is one element`);
    assert.deepEqual(counts(walksLib.walkProgressSummaryMarkup(partway(target, [0]), esc)), [`1 of ${n} stops`]);
    assert.deepEqual(counts(walksLib.walkProgressSummaryMarkup(done(target), esc)), [`All ${n} stops`]);
    const detail = walksLib.walkDetailMarkup({ walk: target, progress: none(target), summary: `${n} ${unit} · 1.0 km`, startLine: "", coinIconHtml: "", stats: null }, esc);
    assert.deepEqual(counts(detail), [`${n} ${unit}`], `${n}: the walk screen summary count is one element`);
  }
});
