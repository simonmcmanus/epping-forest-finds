"use strict";

// How the 3D Places map frames the reader, the way and the place (places-map/src/guide.js): only sums, so they are checked here without a browser.
const test = require("node:test");
const assert = require("node:assert/strict");

const TURN = Math.PI / 180;
// A phone: the clear part is 374 by 250 pixels with 19 left free at the edges, and the camera leans at 40 degrees.
const lens = (more = {}) => ({ f: 1575, pitch: () => 40 * TURN, near: 13.5, far: 200, room: { w: 168, t: 106, b: 106 }, key: "phone", ...more });
// The reader, a place so many map units off in a direction from north, and a way with a corner in it.
const scene = (off, degrees) => {
  const [x, z] = [Math.sin(degrees * TURN) * off, -Math.cos(degrees * TURN) * off];
  return [[0, 0, 50], [x, z, 48], [x * 0.5 + z * 0.15, z * 0.5 - x * 0.15, 4]];
};
const steps = (guide, n, at) => Array.from({ length: n }, (_, i) => guide.step(1 / 60, { at: [0, 0], live: true, lens: lens(), calm: false, ...at(i) }));

test("the fit holds everything, as near as that allows, half way between top and bottom", async () => {
  const { fit, holds, turned } = await import("../places-map/src/guide.js");
  for (const off of [0.7, 2.3, 8]) {
    for (let degrees = 0; degrees < 360; degrees += 15) {
      for (const mid of [true, false]) {
        const points = turned(scene(off, degrees), 0);
        const at = fit(points, lens(), mid);
        assert.ok(holds(points, lens(), at, 0.5), `${off} units off at ${degrees}`);
        if (mid) assert.ok(Math.abs(at.x) < 1e-6, "in the middle across");
        // Any nearer something would leave it, unless it is as near as it goes.
        if (at.far > lens().near * 1.001) assert.ok(!holds(points, lens(), { ...at, far: at.far * 0.9 }, 0), `${off} at ${degrees} could be nearer`);
      }
    }
  }
});

test("turning on the spot changes nothing at first, then goes further off once, and never in and out", async () => {
  const { guide, holds, turned, headed } = await import("../places-map/src/guide.js");
  const g = guide();
  const points = scene(2.3, 0);
  let yaw = 0;
  const seen = steps(g, 720, (i) => { yaw = headed(i, yaw); return { points, yaw }; });
  seen.forEach((now, i) => {
    assert.ok(holds(turned(points, -i * TURN), lens(), now, 8), `turned by ${i}`);
    assert.ok(!i || now.far >= seen[i - 1].far - 1e-6, `nearer again at ${i}`);
    assert.ok(Math.abs(now.x) < 1e-9, "in the middle across");
  });
  assert.deepEqual(seen[25], seen[0]);
  assert.deepEqual(seen[719], seen[300]);
  assert.ok(seen[719].far < seen[0].far * 2.2);
});

test("a hand that shakes moves nothing but the heading", async () => {
  const { guide } = await import("../places-map/src/guide.js");
  const g = guide();
  const points = scene(2.3, 40);
  const seen = steps(g, 600, (i) => ({ points, yaw: Math.sin(i / 9) * 12 * TURN }));
  for (const now of seen) assert.deepEqual(now, seen[0]);
});

test("a walk to the place comes nearer in calm steps, with all of it in view", async () => {
  const { guide, holds, turned } = await import("../places-map/src/guide.js");
  const g = guide();
  const far = 5;
  // 1.4 metres a second, 60 frames a second.
  const seen = steps(g, 60 * 60 * 5, (i) => ({ points: scene(Math.max(0.2, far - i * (1.4 / 111 / 60)), 5), at: [0, -i * (1.4 / 111 / 60)], yaw: 0 }));
  seen.forEach((now, i) => {
    assert.ok(holds(turned(scene(Math.max(0.2, far - i * (1.4 / 111 / 60)), 5), 0), lens(), now, 8), `frame ${i}`);
    if (i) assert.ok(Math.abs(Math.log(now.far / seen[i - 1].far)) < 0.02 && Math.abs(now.y - seen[i - 1].y) < 4, `a jump at ${i}`);
  });
  const nearer = seen.filter((now, i) => i && now.far < seen[i - 1].far - 1e-9).length;
  const back = seen.filter((now, i) => i && now.far > seen[i - 1].far + 1e-3).length;
  assert.ok(seen.at(-1).far < seen[0].far / 2);
  assert.ok(nearer > 0 && back === 0, `${back} frames further off again`);
});

test("only the corners of a long way are looked at, and they hold the rest", async () => {
  const { outline } = await import("../places-map/src/guide.js");
  const way = Array.from({ length: 400 }, (_, i) => [Math.sin(i * 1.7) * (i % 7), Math.cos(i * 2.3) * (i % 5)]);
  const corners = outline(way);
  assert.ok(corners.length < 40);
  for (let a = 0; a < 360; a += 10) {
    const reach = (list) => Math.max(...list.map(([x, z]) => x * Math.cos(a * TURN) + z * Math.sin(a * TURN)));
    assert.ok(Math.abs(reach(way) - reach(corners)) < 1e-9);
  }
});

test("with reduced motion it is there at once", async () => {
  const { guide } = await import("../places-map/src/guide.js");
  const g = guide();
  const [first] = steps(g, 1, () => ({ points: scene(1, 0), yaw: 0, calm: true }));
  const [next] = steps(g, 1, () => ({ points: scene(6, 0), yaw: 0, calm: true }));
  assert.deepEqual(next, steps(g, 1, () => ({ points: scene(6, 0), yaw: 0, calm: true }))[0]);
  assert.ok(next.far > first.far * 1.5);
});

test("over the whole forest a full circle with the phone keeps all of a long way in view, no further off than half as far again", async () => {
  const { guide, holds, turned, headed } = await import("../places-map/src/guide.js");
  const g = guide();
  // From Loughton station to Leyton: nine kilometres as the crow flies, with the reader at one end of it.
  const points = scene(85, 205);
  const wide = lens({ near: 6.5, far: 1800 });
  let yaw = 0;
  const seen = steps(g, 720, (i) => { yaw = headed(i, yaw); return { points, yaw, wide: true, lens: wide }; });
  seen.forEach((now, i) => assert.ok(holds(turned(points, -i * TURN), wide, now, 8), `turned by ${i}`));
  const off = seen.map(({ far }) => far);
  assert.ok(Math.max(...off) < Math.min(...off) * 1.6, `from ${Math.min(...off)} to ${Math.max(...off)}`);
});

test("over the whole forest the way is in the middle, and not one end of it", async () => {
  const { guide } = await import("../places-map/src/guide.js");
  const points = scene(85, 60);
  const step = (wide) => guide().step(1 / 60, { points, at: [0, 0], yaw: 0, live: true, wide, lens: lens({ near: 6.5, far: 1800 }), calm: false });
  assert.ok(step(true).far < step(false).far * 0.7);
});

test("a reader who turns on the spot, or stands still, is framed as one whose view is worked out anew every time", async () => {
  const { guide, fit, turned, outer } = await import("../places-map/src/guide.js");
  for (const off of [0.7, 2.3, 8]) {
    for (const wide of [false, true]) {
      for (const sways of [[0], [-0.5, 0, 0.5], Array.from({ length: 16 }, (_, i) => (i * Math.PI) / 8)]) {
        const points = turned([...scene(off, 70), [off * 0.4, -off * 0.2, 4], [off * 0.3, off * 0.1, 4], [off * 0.1, off * 0.3, 4]], 0.4, sways);
        const [all, few] = [fit(points, lens(), !wide), fit(outer(points), lens(), !wide)];
        for (const key of ["far", "x", "y"]) assert.ok(Math.abs(all[key] - few[key]) < 1e-6, `${key} at ${off}`);
      }
    }
  }
  // What it is framed by is looked at again as soon as any of it changes: the lean, the place, the panel.
  const g = guide();
  const points = scene(2.3, 40);
  const at = (more) => g.step(1 / 60, { points, at: [0, 0], yaw: 0, live: true, lens: lens(), calm: true, ...more });
  const first = at();
  assert.deepEqual(at(), first);
  assert.notDeepEqual(at({ points: scene(6, 40) }), first);
  assert.notDeepEqual(at({ lens: lens({ room: { w: 168, t: 60, b: 60 }, key: "panel" }) }), first);
  assert.deepEqual(at({ lens: lens({ key: "phone" }) }), first);
});

test("with no movement wanted, only what is to be seen of the way wakes the map", async () => {
  const { changed } = await import("../places-map/src/guide.js");
  const way = [[0.07, 51.65]];
  const was = { you: [0.06, 51.65], way, heading: 90, lean: 0.3, wide: false };
  assert.equal(changed(was, { ...was, you: [0.06, 51.65] }), false);
  assert.equal(changed(was, { ...was, heading: 90.01, lean: 0.301 }), false, "a phone that lies still says a little of something else all the time");
  assert.equal(changed(null, null), false);
  for (const other of [{ heading: 91 }, { heading: null }, { lean: 0.4 }, { you: null }, { you: [0.0601, 51.65] }, { way: [...way] }, { wide: true }]) assert.equal(changed(was, { ...was, ...other }), true, JSON.stringify(other));
  assert.equal(changed(was, null), true);
  assert.equal(changed(null, was), true);
});
