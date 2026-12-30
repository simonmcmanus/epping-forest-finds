"use strict";
// The made-up and real trains of the 3D Places map (places-map/src/trains.js) at the ends of their lines.
const test = require("node:test");
const assert = require("node:assert/strict");
const { engine } = require("../scripts/build-places-map.js");

// As much of a canvas as the carriages are painted on.
const paint = new Proxy(function () {}, { get: (_, key) => (key === "data" ? [] : paint), apply: () => paint, set: () => true });
global.document ||= { createElement: () => ({ width: 0, height: 0, getContext: () => paint }) };

async function running() {
  const [{ buildWorld }, { trains }, ends, { CAR }, P] = await Promise.all(["world.js", "trains.js", "ends.js", "constants.js", "platforms.js"].map((f) => engine(f)));
  const W = buildWorld();
  const fleet = await trains({ W, scene: { add() {} }, aniso: 1, night: { value: 0 }, liftAt: () => 0, heightOf: () => 0, turn: async () => {} });
  return { W, fleet, ends, CAR, P };
}
const SLIM = 0.45;
const DT = 1 / 30;
// How far along and to which side of its line a carriage is.
function lie(W, route, [x, y], near) {
  let best = null;
  for (let d = Math.max(0, near - 3); d <= Math.min(route.len, near + 3); d += 0.02) {
    const p = W.where(route, d);
    const far = Math.hypot(p[0] - x, p[1] - y);
    if (!best || far < best.far) best = { d, far };
  }
  const [a, b] = [W.where(route, best.d - 0.35), W.where(route, best.d + 0.35)];
  const side = Math.sign((x - a[0]) * (b[1] - a[1]) - (y - a[1]) * (b[0] - a[0]));
  return { d: best.d, out: side * best.far };
}

// Watches every carriage of the lines that end in sight, frame by frame.
function watch({ W, fleet, ends, CAR }, seconds, before = () => {}, settle = 0) {
  const seen = new Map();
  const turned = new Set();
  const wrong = [];
  const lane = CAR.lane * SLIM;
  let settled = 0;
  for (let frame = 0; frame < seconds / DT; frame++) {
    // a made-up train that becomes a real one going the other way goes over to that side: not a turn-round
    if (frame === settle / DT) settled = wrong.length;
    before(frame);
    fleet.drive(DT);
    fleet.place(() => 1, () => 1, SLIM, SLIM);
    const on = [];
    for (const car of fleet.running) {
      const x = ends.crossover(car.r);
      if (!x) continue;
      const was = seen.get(car);
      const all = was?.d ?? car.r.stops.map((s) => [s, W.where(car.r, s)]).concat(Array.from({ length: Math.ceil(car.r.len / 3) }, (_, i) => [i * 3, W.where(car.r, i * 3)])).sort((p, q) => Math.hypot(p[1][0] - car.x, p[1][1] - car.z) - Math.hypot(q[1][0] - car.x, q[1][1] - car.z))[0][0];
      const now = { ...lie(W, car.r, [car.x, car.z], all), at: [car.x, car.z], frame };
      seen.set(car, now);
      // on a track, or on the crossover between the two
      const between = now.d > x.from - 1 && now.d < x.to + 1;
      if (Math.abs(Math.abs(now.out) - lane) > 0.09 && !(between && Math.abs(now.out) < lane + 0.09)) wrong.push(`${car.r.n} off its rails at ${now.d.toFixed(1)}: ${now.out.toFixed(2)}`);
      if (between && Math.abs(now.out) < lane * 0.8) on.push(car);
      if (now.d < x.from && now.out < 0) turned.add(`${car.r.n} in`);
      if (now.d > x.to && now.d < x.to + 4 && now.out > 0) turned.add(`${car.r.n} out`);
      if (!was || was.frame !== frame - 1 || Math.abs(now.d - was.d) > 2) continue;
      const [along, aside] = [Math.abs(now.d - was.d), Math.abs(now.out - was.out)];
      // never sideways but as it goes along, and no further than it could have gone
      if (aside > along * 0.5 + 0.004) wrong.push(`${car.r.n} slides sideways at ${now.d.toFixed(1)}: ${aside.toFixed(3)} for ${along.toFixed(3)} along`);
      if (Math.hypot(now.at[0] - was.at[0], now.at[1] - was.at[1]) > 1) wrong.push(`${car.r.n} jumps at ${now.d.toFixed(1)}: ${Math.hypot(now.at[0] - was.at[0], now.at[1] - was.at[1]).toFixed(2)}`);
    }
    // one train at a time on the crossover: its three carriages at most, all of one line's train
    if (new Set(on.map((c) => c.r)).size < on.length / 3) wrong.push(`two trains on a crossover at frame ${frame}`);
    for (const a of fleet.running)
      for (const b of fleet.running) if (a !== b && a.r === b.r && ends.crossover(a.r) && Math.hypot(a.x - b.x, a.z - b.z) < (a.wide + b.wide) * 0.8) wrong.push(`${a.r.n}: two carriages in one place at frame ${frame}`);
  }
  wrong.splice(0, settled);
  assert.deepEqual(wrong.slice(0, 6), [], `${wrong.length} wrong`);
  return turned;
}

test("a train turns round at Epping and at Chingford over a crossover, never sliding or jumping to the other track", async () => {
  const map = await running();
  const turned = watch(map, 400);
  for (const line of ["main", "chingford"]) assert.ok(turned.has(`${line} in`) && turned.has(`${line} out`), `${line} has been in on one track and out past it on the other: ${[...turned]}`);
});

test("real trains take the crossover too when they turn, one at a time at the end of their line", async () => {
  const map = await running();
  const list = (main, chingford) => [...main, ...chingford.map((t) => ({ ...t, line: "chingford" }))];
  // Both Central line trains make for Epping at once; then they leave one after the other.
  watch(map, 200, (frame) => {
    const t = frame * DT;
    const train = (id, dir, d) => ({ id, line: "main", dir, d });
    if (frame % 30) return;
    map.fleet.steer(list(
      [t < 60 ? train("a", -1, 0) : train("a", 1, 80), t < 120 ? train("b", -1, 0) : train("b", 1, 60)],
      [t < 80 ? { id: "c", dir: -1, d: 0.6 } : { id: "c", dir: 1, d: 40 }],
    ));
  }, 4);
});

test("a real train that turns where there is no crossover goes from sight and comes on the other track, never sliding", async () => {
  const map = await running();
  const train = (dir, d) => [{ id: "a", line: "main", dir, d }];
  // It goes down the line, then turns back half way along it.
  watch(map, 30, (frame) => {
    const t = frame * DT;
    map.fleet.steer(train(t < 10 ? -1 : 1, t < 10 ? 60 : 80));
  }, 4);
});

test("a train at the end of its line stands beside the platform", async () => {
  const { W, ends, CAR, P } = await running();
  for (const id of ["station-epping", "station-chingford"])
    for (const site of P.sites(W).filter((s) => s.id === id)) {
      const x = ends.crossover(site.r);
      assert.ok(Math.abs(site.s - x.stand) < 0.005, `${id}: platform at ${site.s}, train at ${x.stand}`);
      assert.ok(x.from > site.s + site.half, `${id}: the crossover is outside the platforms`);
    }
});


test("a terminal train's entire three-car consist fits the measured deck at town and close zoom", async () => {
  const { W, fleet, ends, P } = await running();
  const sites = P.sites(W);
  const terminals = W.routes.filter((r) => ends.crossover(r));
  const by = new Map(terminals.map((r) => [r, ends.crossover(r)]));
  // Real arrival predictions locate both incoming trains at the measured stop,
  // even when the camera's schematic train scale is much larger than life.
  for (const r of terminals) assert.equal(r.stops[0], by.get(r).stand);
  const targets = [
    ...terminals.map((r) => ({ id: r.n, line: r.n, dir: -1, d: by.get(r).stand })),
    { id: "other", line: "main", dir: 1, d: 80 },
  ];
  for (let i = 0; i < 6000; i++) {
    if (i % 30 === 0) fleet.steer(targets);
    fleet.drive(DT);
    fleet.place(() => 1, () => 1, SLIM, SLIM);
  }
  for (const scale of [0.058, 0.13, SLIM, 1]) {
    fleet.place(() => 1, () => 1, scale, scale);
    for (const [r, x] of by) {
      const site = sites.find((s) => s.r === r && ["station-epping", "station-chingford"].includes(s.id));
      const cars = fleet.running.filter((c) => c.r === r)
        .map((c) => ({ c, ...lie(W, r, [c.x, c.z], x.stand) }))
        .filter(({ d }) => Math.abs(d - x.stand) < site.half + 0.1)
        .sort((a, b) => a.d - b.d);
      assert.equal(cars.length, 3, r.n + " three visible cars at scale " + scale);
      assert.ok(Math.abs(cars[1].d - site.s) < 0.04, r.n + " stopped at the centre");
      for (const { c, d } of cars) {
        assert.ok(d - c.long >= site.s - site.half - 0.04, r.n + " no car beyond the buffers");
        assert.ok(d + c.long <= site.s + site.half + 0.04, r.n + " no car beyond the platform");
      }
      for (let i = 1; i < cars.length; i++) {
        const before = cars[i - 1], after = cars[i];
        assert.ok(after.d - before.d >= before.c.long + after.c.long - 0.04, r.n + " no overlapping carriages");
      }
    }
  }
});
