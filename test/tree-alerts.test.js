"use strict";
// The page's half of locked-phone tree alerts (js/tree-alerts.js): which trees are watched, and what counts
// as something stopping the alerts.
const test = require("node:test");
const assert = require("node:assert/strict");
const { treeAlertTargets, treeAlertPlaqueTargets, treeAlertSessionTargets, treeAlertsProblem } = require("../js/tree-alerts.js");

const tree = (recordNumber, tag, metres) => ({ recordNumber, tag, latitude: metres, longitude: 0 });
const helpers = {
  origin: { latitude: 0, longitude: 0 },
  distance: (lat, lon, lat2) => Math.abs(lat2 - lat),
  tagOf: (t) => t.tag,
  targetOf: (t) => `tree:${t.recordNumber}`,
  keyOf: (t) => `r${t.recordNumber}`,
};

test("tree alerts watch tagged, unreported trees, nearest first, up to the cap", () => {
  const trees = [tree(1, "100", 300), tree(2, null, 5), tree(3, "No Tag", 6), tree(4, "400", 40), tree(5, "500", 10), tree(6, "600", 900)];
  const targets = treeAlertTargets(trees, { ...helpers, reported: { "tree:5": { status: "VERIFIED" } }, limit: 2 });
  assert.deepEqual(targets.map((t) => [t.id, t.tag, t.metres]), [["r4", "400", 40], ["r1", "100", 300]]);
});

// A tree every 20 m for 2.5 km each way, about as dense as the forest's densest register cells.
test("in dense forest the watched trees still cover a long locked walk", () => {
  const origin = { latitude: 51.665, longitude: 0.045 };
  const perLat = 111320;
  const perLon = 111320 * Math.cos((origin.latitude * Math.PI) / 180);
  const distance = (lat, lon, lat2, lon2) => Math.hypot((lat2 - lat) * perLat, (lon2 - lon) * perLon);
  const trees = [];
  for (let north = -2500; north <= 2500; north += 20) {
    for (let east = -2500; east <= 2500; east += 20) {
      trees.push(tree(trees.length + 1, String(trees.length + 1), origin.latitude + north / perLat));
      trees.at(-1).longitude = origin.longitude + east / perLon;
    }
  }
  const reported = {};
  for (const t of trees) if (distance(origin.latitude, origin.longitude, t.latitude, t.longitude) < 100) reported[`tree:${t.recordNumber}`] = {};
  const targets = treeAlertTargets(trees, { ...helpers, origin, distance, reported });

  assert.ok(targets.length <= 3000, `${targets.length} targets`);
  assert.ok(targets.at(-1).metres > 1400, `covers only ${Math.round(targets.at(-1).metres)} m`);
  assert.ok(targets.every((t) => t.metres <= 2000));
  assert.ok(targets.every((t, i) => !i || targets[i - 1].metres <= t.metres), "nearest first");
  // Reported trees take no place, so the ring just beyond them is still watched.
  assert.ok(targets[0].metres >= 100 && targets[0].metres < 130);
  // Every stretch of the walk has a tree within a short detour.
  for (let metres = 200; metres <= 1300; metres += 50) {
    const north = origin.latitude + metres / perLat;
    assert.ok(targets.some((t) => distance(north, origin.longitude, t.lat, t.lon) <= 110), `gap ${metres} m north`);
  }
});

test("tree alerts name what stops them: notifications first, then location", () => {
  const ok = { notifications: "granted", location: "granted", precise: true };
  assert.equal(treeAlertsProblem(ok), "");
  assert.equal(treeAlertsProblem({ notifications: "denied", location: "denied", precise: false }), "notifications");
  assert.equal(treeAlertsProblem({ ...ok, location: "denied" }), "location");
  assert.equal(treeAlertsProblem({ ...ok, precise: false }), "location");
  // Not asked yet is not a fault to send someone to iPhone Settings for.
  assert.equal(treeAlertsProblem({ notifications: "prompt", location: "prompt", precise: false }), "");
});

test("watched trees carry their story", () => {
  const targets = treeAlertTargets([tree(1, "100", 30)], { ...helpers, storyOf: (t) => `Story ${t.tag}.` });
  assert.equal(targets[0].story, "Story 100.");
});

test("watched plaques are those within reach with something to tell, nearest first", () => {
  const plaque = (id, metres, story) => ({ id, name: `Blue Plaque: ${id}`, story, latitude: metres, longitude: 0 });
  const targets = treeAlertPlaqueTargets([plaque("far", 2500, "A."), plaque("b", 90, "B."), plaque("mute", 10, ""), plaque("a", 40, "A.")], {
    ...helpers, keyOf: (p) => `id:${p.id}`, titleOf: (p) => p.name.replace("Blue Plaque: ", ""), storyOf: (p) => p.story,
  });
  assert.deepEqual(targets.map((t) => [t.id, t.kind, t.title, t.story]), [["id:a", "plaque", "a", "A."], ["id:b", "plaque", "b", "B."]]);
});

test("trees and plaques together never pass the cap, and plaques take their places first", () => {
  // A tree every 100 m of longitude, so each has a grid square to itself and thinning drops none.
  const trees = Array.from({ length: 4000 }, (_, i) => ({ ...tree(i + 1, String(i + 1), 100), longitude: i }));
  const plaques = Array.from({ length: 50 }, (_, i) => ({ id: i, latitude: 1500 + i, longitude: 0 }));
  const plaqueOptions = { ...helpers, keyOf: (p) => `id:${p.id}`, titleOf: () => "Plaque", storyOf: () => "A." };
  const targets = treeAlertSessionTargets(trees, plaques, helpers, plaqueOptions);
  assert.equal(targets.length, 3000);
  assert.equal(targets.filter((t) => t.kind === "plaque").length, 50);
  assert.ok(targets.every((t, i) => !i || targets[i - 1].metres <= t.metres), "nearest first");
});

test("watched trees are named as the cards and widget name them, for the alert to say", () => {
  const named = [["Common Beech", "9931"], ["English Oak", "1234"], [undefined, "7"]].map(([commonName, tag], i) => ({ ...tree(i + 1, tag, 30 * (i + 1)), commonName }));
  const targets = treeAlertTargets(named, helpers);
  assert.deepEqual(targets.map((t) => t.name), ["Beech, tag 9931", "English Oak, tag 1234", "Veteran tree, tag 7"]);
});
