"use strict";
// Whether the 3D Places map says a device cannot keep up (places-map/src/quality.js), from the times of its frames alone.
const test = require("node:test");
const assert = require("node:assert/strict");

// A device: how often its display can show a frame, how long one of ours takes it, and stalls (ms) at some frames of a move.
async function device({ display, takes, stalls = {} }) {
  const { keeper } = await import("../places-map/src/quality.js");
  const frame = keeper();
  let now = 1000;
  let follows = false;
  // The time the next frame comes, after one that had this much work in it.
  const wait = (work) => Math.max(1, Math.ceil((work - 0.5) / display)) * display;
  const move = (ms) => {
    const end = now + ms;
    for (let i = 0; now < end; i += 1) {
      assert.equal(frame(now, true, follows), "", "nothing is ever said during a move");
      now += wait(takes + (stalls[i] || 0));
      follows = true;
    }
  };
  // At rest, drawing about 30 times a second: the first thing said, if anything, and how many frames went by empty.
  const rest = (ms = 1000) => {
    const end = now + ms;
    let empty = 0;
    let drawn = -Infinity;
    while (now < end) {
      const said = frame(now, false, follows);
      if (said === "slow") return { slow: true, empty };
      follows = true;
      if (said === "empty") { empty += 1; now += display; continue; }
      const due = now - drawn >= 29;
      if (due) drawn = now;
      now += wait(due ? takes : 0);
    }
    return { slow: false, empty };
  };
  return { move, rest };
}

const HERTZ = { 30: 1000 / 30, 60: 1000 / 60, 120: 1000 / 120 };

test("a device that shows every frame its display can keeps its quality, at 30, 60 and 120 frames a second", async () => {
  for (const display of Object.values(HERTZ)) {
    const phone = await device({ display, takes: 5 });
    for (let i = 0; i < 4; i += 1) {
      phone.move(1000);
      assert.equal(phone.rest().slow, false, `${display} ms, move ${i + 1}`);
    }
  }
});

test("Low Power Mode is looked into once, not after every move", async () => {
  const phone = await device({ display: HERTZ[30], takes: 5 });
  phone.move(1000);
  assert.ok(phone.rest().empty > 0);
  phone.move(1000);
  assert.equal(phone.rest().empty, 0);
});

test("a device that shows only every other frame is found out after one move", async () => {
  const phone = await device({ display: HERTZ[60], takes: 24 });
  phone.move(1000);
  assert.equal(phone.rest().slow, true);
});

test("a fast display that draws 60 frames a second is quick enough", async () => {
  const phone = await device({ display: HERTZ[120], takes: 14 });
  phone.move(1000);
  assert.equal(phone.rest().slow, false);
});

test("very slow devices are found out too, though they draw few frames in a move", async () => {
  for (const takes of [50, 100, 150]) {
    const phone = await device({ display: HERTZ[60], takes });
    // In, and back out.
    phone.move(1000);
    const first = phone.rest().slow;
    phone.move(800);
    assert.equal(first || phone.rest().slow, true, `${takes} ms a frame`);
  }
});

test("a stall or two in a move that is otherwise smooth is not a slow device", async () => {
  for (const stalls of [{ 0: 220 }, { 1: 120, 2: 90 }, { 20: 200 }, { 12: 60, 30: 60, 40: 90 }]) {
    const phone = await device({ display: HERTZ[60], takes: 5, stalls });
    phone.move(1000);
    assert.equal(phone.rest().slow, false, JSON.stringify(stalls));
  }
});

test("a device that has left Low Power Mode is judged by its own display again", async () => {
  const { keeper } = await import("../places-map/src/quality.js");
  const frame = keeper();
  let now = 0;
  const run = (busy, ms, count) => { let said = ""; for (let i = 0; i < count && said !== "slow"; i += 1) { now += ms; said = frame(now, busy, true); } return said; };
  run(true, HERTZ[30], 40);
  assert.notEqual(run(false, HERTZ[30], 20), "slow");
  // Power is back: one smooth move, then the phone gets too hot to keep it up.
  run(true, HERTZ[60], 60);
  assert.notEqual(run(false, HERTZ[60], 20), "slow");
  run(true, HERTZ[30], 40);
  assert.equal(run(false, HERTZ[60], 20), "slow");
});

test("a map that is taken down leaves no channel open behind it, and what waited for its turn is told that it has gone", { timeout: 5000 }, async () => {
  const { pacer, GONE } = await import("../places-map/src/pace.js");
  const Channel = global.MessageChannel;
  const open = new Set();
  global.MessageChannel = class extends Channel {
    constructor() {
      super();
      for (const port of [this.port1, this.port2]) {
        open.add(port);
        const close = port.close.bind(port);
        port.close = () => { open.delete(port); close(); };
      }
    }
  };
  try {
    let gone = false;
    const turn = pacer({ busy: () => false, gone: () => gone });
    const spent = performance.now() + 15;
    while (performance.now() < spent);
    const waiting = assert.rejects(turn(), (error) => error === GONE);
    gone = true;
    turn.close();
    await waiting;
    assert.equal(open.size, 0);
  } finally {
    global.MessageChannel = Channel;
  }
});

test("a piece that was wanted during a move is made though a finger comes down as it is asked for, and others wait for the finger to lift", { timeout: 5000 }, async () => {
  const { pacer } = await import("../places-map/src/pace.js");
  let busy = false;
  const turn = pacer({ busy: () => busy, gone: () => false });
  // Longer than a piece runs before it hands the page back.
  const spend = () => { const spent = performance.now() + 15; while (performance.now() < spent); };
  const soon = () => new Promise((done) => setTimeout(done, 200, "waiting"));
  try {
    for (const [ask, then] of [[() => turn.along(), "made"], [() => turn(), "waiting"]]) {
      busy = false;
      spend();
      const piece = ask().then(() => "made");
      busy = true;
      assert.equal(await Promise.race([piece, soon()]), then);
      busy = false;
      await piece;
    }
  } finally {
    busy = false;
    turn.close();
  }
});

test("the painted edge of the land runs on round a town by the distance along it, in whole repeats, with no stretch or jump at a corner", async () => {
  const { engine } = require("../scripts/build-places-map.js");
  const { land } = await engine("land.js");
  const { EDGE, DEPTH } = await engine("constants.js");
  // Sides of very different lengths, none along x or z, so that a paint laid by x or z would smear.
  const poly = [[0, 0], [40, 11], [52, 44], [31, 71], [9, 63], [-6, 30]];
  const g = await land({ i: 1, poly, beside: poly.map(() => -1) }, async () => {});
  const side = g.groups.find((x) => x.materialIndex === 1);
  const [p, uv] = [g.attributes.position, g.attributes.uv];
  // The stretches of the wall itself: two points at the foot of the ground's level that are furthest out.
  const pieces = [];
  for (let i = side.start; i < side.start + side.count; i += 3) {
    const corners = [i, i + 1, i + 2].map((k) => ({ x: p.getX(k), y: p.getY(k), z: p.getZ(k), u: uv.getX(k) }));
    for (const [a, b] of [[0, 1], [1, 2], [2, 0]].map(([m, n]) => [corners[m], corners[n]])) {
      const length = Math.hypot(b.x - a.x, b.z - a.z);
      if (Math.abs(a.y - b.y) < 1e-4 && length > 5) pieces.push({ length, rate: Math.abs(b.u - a.u) / length, ends: [a.u, b.u] });
    }
  }
  assert.ok(pieces.length > poly.length, "the walls were found");
  // Every long stretch, on every side and at every height, has the paint as close as every other.
  const rates = pieces.filter((q) => q.length > 20).map((q) => q.rate);
  assert.ok(Math.max(...rates) / Math.min(...rates) < 1.08, `as close on every side: ${Math.min(...rates)} to ${Math.max(...rates)}`);
  assert.ok(Math.abs(rates[0] * EDGE.long - 1) < 0.1, "about as close as it was painted to lie");
  // Once round is a whole number of repeats, so there is no join.
  const all = Array.from({ length: side.count }, (_, k) => uv.getX(side.start + k));
  const round = Math.max(...all) - Math.min(...all);
  assert.ok(Math.abs(round - Math.round(round)) < 1e-3 && round >= 1, `whole repeats, not ${round}`);
  // Where two stretches meet, one paint: each value inside the run is the end of two stretches.
  const ys = Array.from({ length: side.count }, (_, k) => p.getY(side.start + k));
  assert.ok(Math.max(...ys) > 0.5 && Math.min(...ys) < -DEPTH + 0.01, "the ferns stand over the rim of a wall as deep as the land");
  const points = new Map();
  for (let k = side.start; k < side.start + side.count; k++) {
    const key = [p.getX(k), p.getY(k), p.getZ(k)].map((v) => v.toFixed(3)).join();
    points.set(key, [...(points.get(key) || []), uv.getX(k)]);
  }
  const jumps = [...points.values()].filter((us) => Math.max(...us) - Math.min(...us) > 1e-3 && Math.abs(Math.max(...us) - Math.min(...us) - round) > 1e-3);
  assert.deepEqual(jumps, []);
});
