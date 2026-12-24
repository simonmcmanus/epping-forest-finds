"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const entrance = require("../js/town-entrance.js");

const town = (slug, lat) => ({ slug, border: [[0, lat - 0.01], [0.01, lat], [0, lat + 0.01]] });

test("crests take their turn north to south", () => {
  const order = entrance.townCrestOrder([town("south", 51.57), town("north", 51.7), town("middle", 51.64)]);
  assert.deepEqual([order.north, order.middle, order.south], [0, 1, 2]);
});

test("a crest starts unseen above its place and ends at rest with its name", () => {
  const start = entrance.townCrestPose(3, 9, 0);
  assert.equal(start.alpha, 0);
  assert.equal(start.pillAlpha, 0);
  for (const index of [0, 4, 8]) {
    const end = entrance.townCrestPose(index, 9, 1);
    assert.deepEqual(end, { alpha: 1, rise: 0, angle: 0, pillAlpha: 1, pillShift: 0 });
  }
});

test("each crest starts after the one north of it, and its name follows it", () => {
  const t = 0.45;
  const poses = [0, 1, 2, 3].map((i) => entrance.townCrestPose(i, 9, t));
  for (let i = 1; i < poses.length; i += 1) assert.ok(poses[i].alpha <= poses[i - 1].alpha);
  const early = entrance.townCrestPose(0, 9, 0.36);
  assert.ok(early.alpha > early.pillAlpha);
});

test("a crest swings both ways before it rests", () => {
  const angles = [];
  for (let t = 0.3; t <= 0.7; t += 0.01) angles.push(entrance.townCrestPose(0, 9, t).angle);
  assert.ok(angles.some((a) => a > 0) && angles.some((a) => a < 0));
});

test("the forest boundary draws from nothing to the whole line and then clears", () => {
  assert.equal(entrance.townBoundaryPose(0).draw, 0);
  assert.equal(entrance.townBoundaryPose(0.6).draw, 1);
  assert.equal(entrance.townBoundaryPose(1).alpha, 0);
});

test("a count rises from 0 and lands exactly on the final number", () => {
  assert.equal(entrance.countUpValue(128, 0), 0);
  assert.equal(entrance.countUpValue(128, 1), 128);
  assert.equal(entrance.countUpValue(128, 2), 128);
  const mid = entrance.countUpValue(128, 0.3);
  assert.ok(mid > 0 && mid < 128);
});

test("an entrance plays once per session, and keeps its claim for the page that is playing it", () => {
  const data = new Map();
  const storage = { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, v) };
  const first = entrance.createEntranceLedger(storage);
  assert.equal(first("town-crest:loughton"), true);
  assert.equal(first("town-crest:loughton"), true, "a re-render in the same page keeps playing");
  const reloaded = entrance.createEntranceLedger(storage);
  assert.equal(reloaded("town-crest:loughton"), false);
  assert.equal(reloaded("town-crest:epping"), true);
});

test("storage that throws still lets the entrance play", () => {
  const claim = entrance.createEntranceLedger({ getItem() { throw new Error("blocked"); }, setItem() { throw new Error("blocked"); } });
  assert.equal(claim("towns-map"), true);
});
