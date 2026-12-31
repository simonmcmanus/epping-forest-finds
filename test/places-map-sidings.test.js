"use strict";
// The stabling sidings of the 3D Places map (places-map/src/sidings.js): beside their lines, with nothing built on them and no train left in them.
const test = require("node:test");
const assert = require("node:assert/strict");
const { engine } = require("../scripts/build-places-map.js");

const paint = new Proxy(function () {}, { get: (_, key) => (key === "data" ? [] : paint), apply: () => paint, set: () => true });
global.document ||= { createElement: () => ({ width: 0, height: 0, getContext: () => paint }) };

const YARDED = ["chingford", "loughton", "woodford"];

async function map() {
  const [{ buildWorld }, S, P, { CAR }, { inPoly }] = await Promise.all(["world.js", "sidings.js", "platforms.js", "constants.js", "util.js"].map((f) => engine(f)));
  return { W: buildWorld(), S, P, CAR, inPoly };
}

test("Woodford, Loughton, Debden and Chingford have their sidings beside the line, never under it or a platform", async () => {
  const { W, S, P, CAR } = await map();
  const yards = S.yards(W);
  assert.deepEqual(yards.map((y) => y.name).sort(), ["Chingford Carriage Sidings", "Debden sidings", "Loughton Sidings", "Woodford sidings"]);
  const shaped = P.sites(W);
  for (const { name, r, side, roads } of yards) {
    for (const road of roads)
      for (let i = 0; i <= 40; i++) {
        const d = road.from + ((road.to - road.from) * i) / 40;
        const out = S.outAt(road, d);
        // it leaves the line's own track at its points, and is clear of the line's trains and ballast past them
        assert.ok(out >= CAR.lane - 1e-9 && out <= road.out + 1e-9, name);
        if (Math.abs(d - road.from) > 4) assert.ok(out - 0.42 > 1.6, `${name} lies under the line: ${out}`);
        // a platform on its side (2.03 out to its back) has it pass behind, never through
        for (const p of shaped.filter((p) => p.r === r && Math.abs(p.s - d) < p.half)) {
          const [u, v] = [W.where(r, p.s - 0.35), W.where(r, p.s + 0.35)];
          if (Math.sign(p.n[0] * (v[1] - u[1]) - p.n[1] * (v[0] - u[0])) === side) assert.ok(out - 0.36 >= 2.03, `${name} runs into ${p.id}: ${out} out`);
        }
      }
    assert.ok(Math.abs(side) === 1 && roads.length >= 2 && Math.abs(roads[0].to - roads[0].from) > 4, name);
  }
});

test("no house, tree, pitch or painted building stands on a siding as it is drawn from close to", async () => {
  const { W, S, inPoly } = await map();
  const rings = S.clearings(W);
  const on = (p) => rings.some((ring) => inPoly(...p, ring));
  const { town, WAYS } = require("../scripts/build-places-towns.js");
  for (const slug of YARDED) {
    const d = await town(slug);
    assert.equal(d.ways.filter((w) => w.kind > WAYS.tertiary && w.kind !== WAYS.stream && w.p.some(on)).length, 0, `${slug}: streets through its sidings`);
    assert.equal(d.homes.filter((h) => on([h.x, h.y])).length, 0, `${slug}: houses on its sidings`);
    assert.equal([...d.trees, ...d.close].filter((t) => on([t.x, t.y])).length, 0, `${slug}: trees on its sidings`);
    assert.equal(d.shapes.filter((o) => o.p.some(on)).length, 0, `${slug}: buildings on its sidings`);
  }
  for (const [id, spot] of Object.entries(require("../places-map/data/spots.json"))) assert.ok(!on([spot[0], spot[1]]), `${id} stands on a siding`);
});

test("a town loses no house more than 25 m from a yard's track, and those under the wider views of one come back from close to", async (t) => {
  const { W, S } = await map();
  const { town } = require("../scripts/build-places-towns.js");
  const { plotsOf, cleared, PLOTS } = await engine("plots.js");
  const { outAt, yards, under } = S;
  const tracks = yards(W).flatMap(({ r, side, roads }) =>
    roads.flatMap((road) =>
      Array.from({ length: 201 }, (_, i) => {
        const d = road.from + ((road.to - road.from) * i) / 200;
        const [a, p, b] = [W.where(r, d - 0.35), W.where(r, d), W.where(r, d + 0.35)];
        const out = (outAt(road, d) * 0.058 * side) / Math.hypot(b[0] - a[0], b[1] - a[1]);
        return [p[0] + (b[1] - a[1]) * out, p[1] - (b[0] - a[0]) * out];
      }),
    ),
  );
  const far = ([x, y]) => tracks.every(([u, v]) => Math.hypot(x - u, y - v) > 25 / 111.2);
  const key = (q) => `${q.x.toFixed(4)},${q.y.toFixed(4)}`;
  let sunk = 0;
  for (const slug of YARDED) {
    const [was, is] = [await town(slug, { noYards: true }), await town(slug)];
    const kept = new Set(is.homes.map(key));
    const lost = was.homes.filter((h) => !kept.has(key(h)));
    t.diagnostic(`${slug}: houses ${was.homes.length} -> ${is.homes.length}, larger buildings ${was.shapes.length} -> ${is.shapes.length}, trees ${was.trees.length + was.close.length} -> ${is.trees.length + is.close.length}`);
    assert.deepEqual(lost.filter((h) => far([h.x, h.y])).map(key), [], `${slug}: houses lost away from its sidings`);
    const n = is.homes.length;
    const plan = { homes: { n, x: is.homes.map((h) => h.x), y: is.homes.map((h) => h.y) }, shapes: [] };
    const marks = plotsOf([], under(W)).made(plan).homes;
    const at = (share) => {
      const stood = new Array(2 * PLOTS + 1).fill(0);
      stood[2 * PLOTS] = share;
      return marks.filter((m) => cleared(m, stood) > 0.5).length;
    };
    sunk += at(1);
    assert.equal(at(0.058 / 0.45), 0, `${slug}: all of them stand again from close to`);
  }
  assert.ok(sunk > 0, "some sink under the tracks as they are with a town in view");
});

// Woodford's lie where this drawing has its station building (on one side) and no land (on the other): they are put further from the
// station, on the side of it that they are on.
const MOVED = { "Woodford sidings": 600 };

test("each yard is where it really is along its line, within 150 m, but where the drawing has no room for it there", async () => {
  const { W, S } = await map();
  const { xy } = await engine("util.js");
  const data = require("../places-map/data/sidings.json");
  for (const { name, r, roads } of S.yards(W)) {
    const y = data.find((q) => q.name === name);
    const [a, b] = [y.from, y.to].map((ll) => {
      const [u, v] = xy(...ll);
      let best = null;
      for (let d = 0; d <= r.len; d += 0.05) {
        const far = Math.hypot(W.where(r, d)[0] - u, W.where(r, d)[1] - v);
        if (!best || far < best.far) best = { d, far };
      }
      return best.d;
    });
    const off = Math.abs((roads[0].from + roads[0].to) / 2 - (a + b) / 2) * 111;
    assert.ok(off < (MOVED[name] || 150), `${name} is ${Math.round(off)} m along from its place`);
  }
});

test("the yards hold no train: every carriage drawn is on a running line, over the whole forest and with a town alone", async () => {
  const { W, S, CAR } = await map();
  const { trains } = await engine("trains.js");
  const fleet = await trains({ W, scene: { add() {} }, aniso: 1, night: { value: 0 }, liftAt: () => 0, heightOf: () => 0, turn: async () => {} });
  const line = W.routes.flatMap((r) => Array.from({ length: Math.ceil(r.len * 20) }, (_, i) => W.where(r, i / 20)));
  const slim = 0.45;
  /* where each carriage (and its shadow) is that is drawn at any size, read from what the graphics card is given */
  const drawn = () => fleet.meshes.flatMap((mesh) => {
    const m = mesh.instanceMatrix.array;
    return Array.from({ length: mesh.count }, (_, i) => m.slice(i * 16, i * 16 + 16)).filter((q) => Math.hypot(q[0], q[1], q[2]) > 1e-6).map((q) => [q[12], q[14]]);
  });
  const yards = S.yards(W);
  assert.equal(yards.length, 4);
  for (const town of [null, ...["chingford", "loughton", "woodford"].map((slug) => W.towns.find((t) => t.slug === slug))]) {
    fleet.keepTo(town);
    fleet.drive(5);
    fleet.place(() => 1, () => 1, slim, slim);
    const cars = drawn();
    assert.ok(cars.length, "the running trains are drawn");
    for (const [x, z] of cars) {
      const off = Math.min(...line.map(([u, v]) => Math.hypot(u - x, v - z)));
      assert.ok(off < 2 * CAR.lane * slim, `a carriage is drawn ${off.toFixed(2)} off its line at ${x.toFixed(1)}, ${z.toFixed(1)}`);
    }
  }
});
