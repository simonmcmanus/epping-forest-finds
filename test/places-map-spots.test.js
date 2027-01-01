"use strict";
// A painted building's two places on the 3D Places map (places-map/src/spots.js): in a clearing with all of the forest in view and on its real place from near, and how it
// gets from the one to the other. The browser journeys are in test/e2e/137-places-map-3d.spec.js and 138-homepage-forest.spec.js.
const test = require("node:test");
const assert = require("node:assert/strict");
const { engine } = require("../scripts/build-places-map.js");

const FRAME = 1 / 60;
const building = (id = "church", town = "leyton") => ({ id, t: town, W: 10, stand: [0, 0], p: [12, 5], pop: 1, speed: 0 });
// A map with these buildings that is seen from `near(seconds)` times nearer, frame by frame, as map.js has it.
async function film(marks, near, seconds, { still = () => false } = {}) {
  const spots = await engine("spots.js");
  const queue = { next: 0 };
  const frames = [];
  for (let i = 0; i * FRAME < seconds; i += 1) {
    const t = i * FRAME;
    for (const m of marks) {
      spots.hop(m, spots.turn(m.side, near(t), spots.TURNS), { now: 1000 + t * 1000, dt: FRAME, still: still(t), first: false }, queue);
      if (m.hop && !spots.falling(m)) spots.rise(m, 1, FRAME);
    }
    frames.push({ t, marks: marks.map(({ id, side, pop, way }) => ({ id, side, pop, way })) });
  }
  return frames;
}
const only = (frames) => frames.map(({ t, marks }) => ({ t, ...marks[0] }));
const changes = (list) => list.slice(1).filter((is, i) => is.side !== list[i].side);

for (const [how, seconds] of [["slowly", 4], ["quickly", 0.4]]) {
  test(`come in on ${how}, a building goes down in its clearing and springs up on its real place, once, and the same way back`, async () => {
    for (const [from, to] of [[1, 3], [3, 1]]) {
      const seen = only(await film([building()], (t) => from * (to / from) ** Math.min(1, t / seconds), seconds + 1));
      const [went, ...more] = changes(seen);
      assert.equal(more.length, 0);
      assert.equal(went.side, to > from ? 1 : 0);
      assert.ok(went.pop < 0.35, "nothing much is to be seen of it as it changes places");
      const away = seen.filter(({ pop }) => pop < 0.25);
      assert.ok(away.length * FRAME < 0.15, `gone for ${away.length} frames`);
      // From the first of it that goes to where it is up again, a little too tall, and at rest.
      const began = seen.find(({ pop }) => pop < 1).t;
      assert.ok(seen.find(({ t, pop }) => t > went.t && pop >= 1).t - began < 0.36);
      const most = Math.max(...seen.map(({ pop }) => pop));
      assert.ok(most > 1.04 && most < 1.25, `it bounces to ${most}`);
      assert.ok(Math.abs(seen.at(-1).pop - 1) < 0.02);
    }
  });
}

test("a building that a railway pushes aside as it is drawn larger from further off changes places before it is pushed far, and any other where they all do", async () => {
  const { TURNS, turns } = await engine("spots.js");
  assert.deepEqual(turns(() => 0), TURNS);
  assert.deepEqual(turns(() => 2), TURNS);
  // Leyton Town Hall's: twice as far off, more than twice as far from its real place.
  const push = (near) => 6 / (near / 1.2);
  const [out, into] = turns(push);
  assert.ok(out > TURNS[0] && push(out) <= 2 && push(out) > 1.8, `it goes at ${out}`);
  assert.ok(Math.abs(into / out - TURNS[1] / TURNS[0]) < 1e-9, "with as much room between the two for a camera that rests there");
  assert.ok(turns(() => 9)[0] <= 4, "one that is always pushed has a clearing no nearer than that");
});

test("a camera that rests near where a building changes places leaves it alone", async () => {
  const { TURNS } = await engine("spots.js");
  const seen = only(await film([building()], (t) => (t < 1 ? 1 + t * 0.62 : TURNS[1] - 0.05 + Math.sin(t * 9) * 0.07), 6));
  assert.equal(changes(seen).length, 1);
});

test("the buildings of a town go one after another, and all of the forest's are over in a moment", async () => {
  const towns = ["leyton", "walthamstow", "wanstead", "epping", "loughton"];
  const marks = towns.flatMap((town) => [1, 2, 3, 4].map((i) => building(`${town}-${i}`, town)));
  const frames = await film(marks, (t) => (t < 0.1 ? 1 : 2), 1.4);
  const went = marks.map((_, i) => changes(frames.map(({ t, marks: all }) => ({ t, ...all[i] })))[0].t);
  towns.forEach((_, i) => { const its = went.slice(i * 4, i * 4 + 4); its.slice(1).forEach((t, k) => assert.ok(t - its[k] >= 0.049)); });
  assert.ok(Math.max(...went) - Math.min(...went) < 0.5);
  assert.ok(frames.at(-1).marks.every(({ side, pop }) => side === 1 && Math.abs(pop - 1) < 0.02));
});

test("with nothing to move, or after a jump of the camera, it simply is where it belongs", async () => {
  const seen = only(await film([building()], (t) => (t < 0.5 ? 1 : 3), 1, { still: () => true }));
  assert.equal(changes(seen).length, 1);
  assert.ok(seen.every(({ pop, side, way }) => pop === 1 && way === side));
});

test("only a building whose places are next to each other, for how wide it is, eases over", async () => {
  const { far } = await engine("spots.js");
  assert.equal(far(building(), 0.6), true);
  assert.equal(far({ ...building(), p: [1.3, 0.5] }, 0.6), true);
  assert.equal(far({ ...building(), p: [1.3, 0.5] }, 1), false);
});
