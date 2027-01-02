"use strict";
// The streets, houses and trees that each town on the 3D Places map has from close to: the files the app is served
// (data/places-map/towns), read the way the app reads them, and how large things are drawn on the way in to them.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const { town, pack, sources, forest, WAYS, AREAS, KIND } = require("../scripts/build-places-towns.js");
const slugs = JSON.parse(fs.readFileSync(path.join(ROOT, "data/towns.json"), "utf8")).towns.map((t) => t.slug);
const served = (slug) => fs.readFileSync(path.join(ROOT, `data/places-map/towns/${slug}.bin`));
const read = async (file) => (await import("../places-map/src/detail.js")).unpack(Uint8Array.from(file).buffer);
const xy = (lon, lat) => [(lon - 0.035) * Math.cos((51.65 * Math.PI) / 180) * 1000, (51.64 - lat) * 1000];
const toLine = ([x, y], p) => Math.min(...p.slice(1).map((b, k) => {
  const a = p[k];
  const d = [b[0] - a[0], b[1] - a[1]];
  const u = Math.max(0, Math.min(1, ((x - a[0]) * d[0] + (y - a[1]) * d[1]) / (d[0] ** 2 + d[1] ** 2 || 1)));
  return Math.hypot(a[0] + d[0] * u - x, a[1] + d[1] * u - y);
}));

test("every town has its file, small enough to fetch as the town is opened", () => {
  /* as sent, and as unpacked: a London town has some forty thousand trees */
  for (const slug of slugs) {
    const [sent, raw] = [require("node:zlib").brotliCompressSync(served(slug)).length, served(slug).length];
    assert.ok(sent < 292 * 1024 && raw < 450 * 1024, `${slug} is ${Math.round(raw / 1024)} KB, ${Math.round(sent / 1024)} KB as sent`);
  }
  assert.deepEqual(fs.readdirSync(path.join(ROOT, "data/places-map/towns")).sort(), slugs.map((slug) => `${slug}.bin`).sort());
});

test("the committed files are what the app's data builds", async () => {
  const from = await sources();
  for (const slug of slugs) assert.ok(served(slug).equals(pack(await town(slug, from))), `${slug} is out of date: run node scripts/build-places-towns.js and commit data/places-map/towns`);
});

test("what is packed comes back out as it was", async () => {
  const made = await town("loughton", await sources());
  const back = await read(pack(made));
  assert.equal(back.homes.n, made.homes.length);
  assert.equal(back.trees.n, made.trees.length + made.close.length);
  assert.equal(back.trees.near, made.trees.length, "those from close to only come after the others");
  /* the close ones come back square by square: each is where one was made, as it was made, to a metre or two */
  const spot = (x, y) => `${Math.round(x * 20)},${Math.round(y * 20)}`;
  const at = new Map();
  for (let i = back.trees.near; i < back.trees.n; i++) (at.get(spot(back.trees.x[i], back.trees.y[i])) || at.set(spot(back.trees.x[i], back.trees.y[i]), []).get(spot(back.trees.x[i], back.trees.y[i]))).push(i);
  for (const q of made.close.filter((_, n) => n % 97 === 0)) {
    const found = [-1, 0, 1].flatMap((a) => [-1, 0, 1].flatMap((b) => at.get(spot(q.x + a / 20, q.y + b / 20)) || []));
    assert.ok(found.some((i) => Math.hypot(back.trees.x[i] - q.x, back.trees.y[i] - q.y) < 0.012 && back.trees.kind[i] === q.kind), "a tree from close to is where and what it was");
  }
  for (const i of [0, 700, made.homes.length - 1]) {
    const [was, turned] = [made.homes[i], (v) => Math.abs(Math.sin(v))];
    assert.ok(Math.hypot(back.homes.x[i] - was.x, back.homes.y[i] - was.y) < 0.002, "within 20 cm of its place");
    assert.ok(Math.abs(back.homes.long[i] - was.long) < 0.003 && Math.abs(back.homes.short[i] - was.short) < 0.003, "the same size");
    assert.ok(turned(back.homes.an[i] - was.an) < 0.02, "facing the same way");
    assert.equal(back.homes.road[i], was.road);
  }
  for (const kind of ["shapes", "ways", "areas"]) {
    assert.deepEqual(back[kind].map((o) => [o.kind, o.p.length]), made[kind].map((o) => [o.kind, o.p.length]));
    const [a, b] = [back[kind].at(-1).p.at(-1), made[kind].at(-1).p.at(-1)];
    assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.002);
  }
});

// The piece of the bundle that all the towns are drawn from while the whole forest is in view.
let cut;
const fromFar = async () => (await import("../places-map/src/sketch.js")).read(new Uint8Array(await (cut ||= forest(slugs)))).map((plan) => plan());

test("the trees that stand live on the painting of the land are the first of each town's woods and a few of its open land, each just as it is in the town's own file", async () => {
  const plans = await fromFar();
  assert.equal(plans.length, slugs.length);
  let all = 0;
  for (const [i, slug] of slugs.entries()) {
    const [far, near] = [plans[i], await read(served(slug))];
    const { x, y, wood, gap } = near.trees;
    const known = new Map(Array.from(x, (_, k) => [`${x[k]},${y[k]}`, k]));
    const from = Array.from(far.trees.x, (_, k) => known.get(`${far.trees.x[k]},${far.trees.y[k]}`));
    assert.ok(!from.includes(undefined), `${slug}: every one of them stands where it does from near`);
    for (const key of ["gap", "kind", "wood"]) assert.deepEqual(Array.from(far.trees[key]), from.map((k) => near.trees[key][k]), `${slug}: trees' ${key}`);
    assert.deepEqual(from.filter((k) => wood[k]), Array.from(x, (_, k) => k).filter((k) => wood[k] && gap[k] >= 0.8), `${slug}: the first of its woods, and all of those`);
    const alone = from.filter((k) => !wood[k]);
    assert.ok(alone.length > 3 && alone.length < 60, `${slug}: ${alone.length} single trees`);
    for (const k of alone) assert.ok(alone.every((o) => o === k || Math.hypot(x[k] - x[o], y[k] - y[o]) > 3), `${slug}: they stand well apart`);
    all += from.length;
  }
  assert.ok(all < 3000, `${all} trees in all, which a phone can draw`);
});

test("from far off most of the woods' trees are twice as tall as they are painted, and none hides a main road, a lake, a landmark or a station behind it", async () => {
  const { PAINTED, treeSize, wide } = await import("../places-map/src/stature.js");
  const { YAW } = await import("../places-map/src/constants.js");
  const { map } = await sources();
  const plans = await fromFar();
  const inside = ([x, y], ring) => ring.reduce((odd, [a, b], i) => { const [c, d] = ring[(i || ring.length) - 1]; return b > y !== d > y && x < ((c - a) * (y - b)) / (d - b) + a ? !odd : odd; }, false);
  // The camera that all of the forest is seen by looks down at this angle, with north a little to the left. A tree is a picture that leans
  // back a little towards it, so what its crown is in front of is this far behind its foot.
  for (const like of PAINTED) {
    const [up, back] = [0.45 + 0.55 * Math.cos(like.pitch), 0.55 * Math.sin(like.pitch)].map((v, _, [a, b]) => v / Math.hypot(a, b));
    const behind = (high) => high * (up / Math.tan(like.pitch) + back);
    const north = [-Math.sin(YAW), -Math.cos(YAW)];
    let [tall, woods, lakes] = [0, 0, 0];
    for (const [i, slug] of slugs.entries()) {
      const { trees: t, ways } = plans[i];
      const main = ways.filter((w) => w.kind <= WAYS.tertiary);
      for (let k = 0; k < t.x.length; k++) {
        const high = t.tall[k] * like.crowns;
        if (t.wood[k]) woods++;
        if (t.wood[k] && high >= 1.9 * treeSize(like.trees)) tall++;
        if (!high) continue;
        const crown = [0, 1].map((n) => [t.x[k], t.y[k]][n] + north[n] * behind(high * 0.62));
        for (const w of main) assert.ok(toLine(crown, w.p) > wide(w.kind, like.roads) * 0.25, `${slug}: a tree at ${t.x[k]}, ${t.y[k]} stands over a main road`);
        for (const s of map.stations) assert.ok(Math.hypot(s[1] - crown[0], s[2] - crown[1]) > 0.9, `${slug}: a tree stands over ${s[0]} station`);
        if (map.water.some((ring) => inside(crown, ring))) lakes++;
      }
    }
    assert.ok(tall / woods > 0.7, `${like.name}: ${tall} of ${woods}`);
    assert.equal(lakes, 0, `${like.name}: none stands over a lake`);
  }
});

test("the railway is no wider than a main road with the forest in view, and widens evenly to its real self on the way in", async () => {
  const { PAINTED, line, train, wide } = await import("../places-map/src/stature.js");
  // of the strip that it is painted on the ballast has this much, in map units, and a carriage is this wide
  const [BED, CARRIAGE] = [2.64, 1.55 * 0.74];
  for (const [like, far, over] of [[PAINTED[0], 3.2, 8], [PAINTED[0], 2.6, 8], [PAINTED[1], 5.3, 18]]) {
    const primary = wide(WAYS.primary, like.roads);
    assert.ok(line(far, far, over, like.rails) * BED <= primary, `${like.name}: ${(line(far, far, over, like.rails) * BED).toFixed(2)} by a road of ${primary.toFixed(2)}`);
    // yet its trains can be seen: nearly as wide as all of it
    const share = (train(far, far, over) * CARRIAGE) / (line(far, far, over, like.rails) * BED);
    assert.ok(share > 0.8 && share < 1.15, `a train is ${share.toFixed(2)} of its width`);
    let was = null;
    for (let ppu = far; ppu < 230; ppu *= 1.01) {
      const now = [line(ppu, far, over, like.rails), train(ppu, far, over)];
      if (was) now.forEach((v, i) => assert.ok(Math.abs(Math.log(v / was[i])) < 0.02, `number ${i} at ${ppu.toFixed(1)}: ${was[i]} to ${v}`));
      was = now;
    }
    assert.ok(was[0] < 0.07 && Math.abs(was[0] - was[1]) < 1e-9, "in the street both have their real size");
  }
});

test("from far off a town's streets, woods and built-up ground lie where they do from near", async () => {
  const plans = await fromFar();
  for (const [i, slug] of slugs.entries()) {
    const [far, near] = [plans[i], await read(served(slug))];
    for (const kind of [WAYS.primary, WAYS.secondary, WAYS.tertiary, WAYS.residential]) {
      const real = near.ways.filter((w) => w.kind === kind).map((w) => w.p);
      const few = far.ways.filter((w) => w.kind === kind).map((w) => w.p);
      if (!real.length) continue;
      // within 25 m of it, and none of a main road missing
      for (const p of few) for (const q of p) assert.ok(Math.min(...real.map((r) => toLine(q, r))) < 0.23, `${slug}: a street of kind ${kind} at ${q}`);
      if (kind !== WAYS.residential) for (const p of real) for (const q of p) assert.ok(Math.min(...few.map((r) => toLine(q, r))) < 0.23, `${slug}: a road of kind ${kind} goes by ${q}`);
    }
    const { x, y, cell, across, at } = far.built;
    const on = (a, b) => at(Math.floor((b - y) / cell) * across + Math.floor((a - x) / cell));
    let there = 0;
    for (let k = 0; k < near.homes.n; k++) there += on(near.homes.x[k], near.homes.y[k]);
    assert.ok(there / near.homes.n > 0.75, `${slug}: ${there} of ${near.homes.n} houses are on ground that is built on`);
  }
});

test("all the towns from far off are one small piece", async () => {
  const size = (await forest(slugs)).length / slugs.length;
  assert.ok(size < 8 * 1024, `${Math.round(size / 1024)} KB a town`);
});

test("a wifi sign-in page, an empty answer or half a file is no town", async () => {
  assert.equal(await read(Buffer.from("<!doctype html><title>Sign in to the wifi</title>".repeat(4))), null);
  assert.equal(await read(Buffer.alloc(0)), null);
  assert.equal(await read(served("loughton").subarray(0, 60000)), null);
});

test("Loughton is laid out as Loughton is", async () => {
  const t = await read(served("loughton"));
  const main = t.ways.filter((w) => w.kind === WAYS.primary);
  // along the High Road, Church Hill and Goldings Hill
  for (const [name, at] of Object.entries({ "Lopping Hall": [0.0551, 51.6463], "St John's church": [0.0657, 51.6563] })) {
    const d = Math.min(...main.map((w) => toLine(xy(...at), w.p)));
    assert.ok(d < 2, `the High Road goes by ${name}: ${(d * 111).toFixed()} m off`);
  }
  const { map } = await sources();
  const rails = map.routes.map((r) => Array.from({ length: r.p.length / 2 }, (_, k) => [r.p[k * 2], r.p[k * 2 + 1]]));
  let onLine = 0;
  for (let i = 0; i < t.homes.n; i++) if (rails.some((p) => toLine([t.homes.x[i], t.homes.y[i]], p) < 0.05)) onLine++;
  assert.equal(onLine, 0, "no house stands on the railway");
  assert.ok(t.homes.n > 4500, `${t.homes.n} houses`);
  for (const kind of ["pitch", "parking", "allotments", "churchyard", "school"]) assert.ok(t.areas.some((a) => a.kind === AREAS[kind]), `it has its ${kind}`);
  // where the app itself has shops and cafés the buildings they are in have shop fronts
  const shops = [...t.shapes.filter((o) => o.kind === KIND.shop).map((o) => o.p), ...Array.from({ length: t.homes.n }, (_, i) => i).filter((i) => t.homes.kind[i] === KIND.shop).map((i) => [[t.homes.x[i], t.homes.y[i]]])];
  const along = shops.filter((p) => p.some((q) => main.some((w) => toLine(q, w.p) < 0.35))).length;
  assert.ok(along > 30, `${along} buildings with shops along its main road`);
});

test("landmarks are giants over the forest, about a third of that over a town and near their real size in the street, with no jump between", async () => {
  const { landmark } = await import("../places-map/src/stature.js");
  // pixels to a map unit with the forest in view, and with a town: a phone with its sheet half up and down, and a desktop
  for (const [far, over] of [[1.15, 8], [2.6, 8], [4, 18]]) {
    assert.equal(landmark(far, far, over), 1);
    assert.ok(landmark(over, far, over) > 0.25 && landmark(over, far, over) < 0.4);
    assert.ok(landmark(over * 12, far, over) < 0.08);
    let was = 1;
    for (let ppu = far; ppu < 230; ppu *= 1.01) {
      const now = landmark(ppu, far, over);
      assert.ok(now <= was && now > was * 0.98, `at ${ppu.toFixed(1)}: ${was} to ${now}`);
      was = now;
    }
  }
});

test("houses, trees and streets draw in evenly from the whole forest down to the street, each no larger than it was from further off", async () => {
  const { houseGap, treeGap, treeSize, least, wide } = await import("../places-map/src/stature.js");
  for (const dpr of [1, 2]) {
    let was = null;
    for (let ppu = 2.5; ppu < 1500; ppu *= 1.01) {
      const now = [least(houseGap(ppu * dpr, ppu))[0], treeSize(treeGap(ppu * dpr, ppu)), ...[1, 2, 3, 4].map((kind) => wide(kind, ppu))];
      if (was) now.forEach((v, i) => assert.ok(v <= was[i] * 1.0001 && v > was[i] * 0.97, `number ${i} at ${ppu.toFixed(1)}: ${was[i]} to ${v}`));
      was = now;
    }
  }
});

test("a shop has painted fronts on its side to the street alone: whole ones, near their own shape, and the right way round", async () => {
  const { larger } = await import("../places-map/src/detail.js");
  // 33 m by 13 m, three storeys, with a street along its south side and none anywhere else
  for (const turn of [0, 0.7, 2.2, 4]) {
    const at = ([x, y]) => [x * Math.cos(turn) - y * Math.sin(turn), x * Math.sin(turn) + y * Math.cos(turn)];
    const p = [[0, 0], [0.3, 0], [0.3, 0.12], [0, 0.12]].map(at);
    const street = [[-1, 0.2], [1.3, 0.2]].map(at);
    const boxed = (q) => [Math.min(...q.map((v) => v[0])), Math.min(...q.map((v) => v[1])), Math.max(...q.map((v) => v[0])), Math.max(...q.map((v) => v[1]))];
    const g = await larger([{ kind: 1, levels: 3, p, box: boxed(p) }], [{ kind: 1, p: street, box: boxed(street) }], async () => {});
    const { position, normal, how } = g.attributes;
    const walls = new Map();
    for (let i = 0; i < position.count; i++) {
      const what = Math.round(how.getZ(i)) % 8;
      if (Math.abs(normal.getY(i)) > 0.1 || what < 4) continue;
      const out = [normal.getX(i), normal.getZ(i)].map((v) => v.toFixed(2)).join();
      if (!walls.has(out)) walls.set(out, []);
      walls.get(out).push({ x: position.getX(i), y: position.getY(i), z: position.getZ(i), along: how.getX(i), up: how.getY(i), what, out: [normal.getX(i), normal.getZ(i)] });
    }
    const shops = [...walls.values()].filter((wall) => wall[0].what === 4);
    assert.equal(walls.size, 4);
    assert.equal(shops.length, 1, "one side has the shops");
    const [wall] = shops;
    const south = at([0, 1]);
    assert.ok(wall[0].out[0] * south[0] + wall[0].out[1] * south[1] > 0.99, "the one to the street");
    const [left, right] = [wall.reduce((a, b) => (b.along < a.along ? b : a)), wall.reduce((a, b) => (b.along > a.along ? b : a))];
    const [n, long, tall] = [right.along - left.along, Math.hypot(right.x - left.x, right.z - left.z), Math.max(...wall.map((c) => c.y))];
    assert.ok(Math.abs(left.along) < 1e-6 && Math.abs(n - Math.round(n)) < 1e-6 && n >= 2, `${n} whole fronts`);
    assert.ok(Math.abs(Math.log(long / n / tall / 0.376)) < Math.log(1.42), "each about as wide for its height as it is painted");
    // seen from the street, up and to the right of who stands there
    const toRight = [wall[0].out[1], -wall[0].out[0]];
    assert.ok((right.x - left.x) * toRight[0] + (right.z - left.z) * toRight[1] > 0.29, "from left to right, so that it is never seen in a mirror");
    assert.ok(wall.every((c) => (c.up > 0.5) === (c.y > tall / 2)), "with its feet on the ground");
  }
});

test("a wall of any height has whole storeys of the painting, and one too narrow for a front has none", async () => {
  const { laid, SHOPS, HOUSES, BAYS } = await import("../places-map/src/fronts.js");
  const storey = 0.0337;
  for (const strip of [SHOPS, HOUSES, BAYS]) {
    let was = 0;
    for (const k of [1, 2, 3, 4, 7]) {
      const { high, n } = laid(strip, k, 0.6, k * storey);
      assert.ok(high > was, `${k} storeys come higher up the strip than ${k - 1}`);
      assert.ok(high / k > 0.27 && high / k < 0.6, `and a storey is much the same height at ${k}: ${(high / k).toFixed(2)}`);
      assert.ok(Number.isInteger(n) && n >= 1);
      was = high;
    }
    assert.equal(laid(strip, 3, 0.006, 3 * storey), null);
  }
});

test("a footpath is painted as sand and a stream as water", async () => {
  const { town: ground } = await import("../places-map/src/streets.js");
  // Just enough of a canvas to say what colour each line was drawn in. Like a real one, it takes no notice of what is no colour.
  const drawn = [];
  let [points, colour] = [[], "#000000"];
  const canvas = new Proxy({ beginPath: () => { points = []; }, moveTo: (...p) => points.push(p), lineTo: (...p) => points.push(p), stroke: () => drawn.push({ colour, at: points.map((p) => p.join()) }) }, {
    get: (own, key) => own[key] || (() => {}),
    set: (own, key, value) => { if (key === "strokeStyle" && /^(#[0-9a-f]{6}|rgba?\(.+\))$/.test(value)) colour = value; return true; },
  });
  const way = (kind, y) => ({ kind, p: [[1, y], [4, y]], box: [1, y, 4, y] });
  const plan = { homes: { n: 0, x: [], y: [] }, trees: { n: 0 }, shapes: [], areas: [], ways: [way(WAYS.path, 2), way(WAYS.stream, 3)] };
  const t = { poly: [[0, 0], [5, 0], [5, 5], [0, 5]], box: [0, 0, 5, 5] };
  await ground(canvas, { forest: [], rivers: [], routes: [] }, t, plan, { on: () => true, sides: [0, 5], ppu: 200, px: 200, slim: 1, turn: async () => {} });
  const last = (y) => drawn.filter((line) => line.at.includes(`1,${y}`)).at(-1).colour;
  const [path, stream] = [last(2), last(3)].map((c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)));
  assert.ok(path[0] > path[2] + 40, `the footpath is warm: ${path}`);
  assert.ok(stream[2] > stream[0] + 40, `the stream is blue: ${stream}`);
});

// What a painting of the ground draws, line by line: its colour, how wide it is in map units and the points it goes through.
async function painted(area, scale, ppu) {
  const { engine } = require("../scripts/build-places-map.js");
  const { ground } = await engine("ground.js");
  const lines = [];
  let points = [];
  const pen = { beginPath: () => { points = []; }, moveTo: (...p) => points.push(p), lineTo: (...p) => points.push(p), stroke: () => lines.push({ colour: pen.strokeStyle, wide: pen.lineWidth, points }), createLinearGradient: () => ({ addColorStop() {} }) };
  const canvas = () => ({ getContext: () => new Proxy(pen, { get: (own, key) => own[key] ?? (() => {}), set: (own, key, value) => { own[key] = value; return true; } }) });
  globalThis.document = { createElement: canvas };
  try {
    await ground({ towns: [], rivers: [], routes: [], forest: [] }, { area, scale, ppu, brush: { forest: [], strewn: [] }, turn: async () => {}, deepest: 1e9 }, () => {});
  } finally {
    delete globalThis.document;
  }
  return lines;
}
const WATER = JSON.parse(fs.readFileSync(path.join(ROOT, "places-map/data/water.json"), "utf8"));
const PALE = "#dbe3bd";

test("a pond's pale shore is a few pixels wide from close to with no corners in it, and from far off it is as the land is painted", async () => {
  for (const pond of [WATER.find((v) => v.r < 0.4), WATER.reduce((a, b) => (b.r > a.r ? b : a))]) {
    const [x, y] = pond.o[0];
    const rim = (lines, close) => lines.find((line) => line.colour === PALE && line.points.some(([a, b]) => Math.hypot(a - x, b - y) < (close ? 0.3 : 1e-9)));
    const far = rim(await painted([-64, -89, 68, 94], 20, 8.5));
    assert.ok(Math.abs(far.wide - Math.min(pond.r, 0.14 + 0.3 * Math.min(1, pond.r / 1.3))) < 1e-9, `from far off ${far.wide}`);
    assert.deepEqual(far.points, pond.o, "its outline is the map's own there");
    for (const ppu of [300, 1000]) {
      const near = rim(await painted([x - 1, y - 1, x + 1, y + 1], ppu * 1.4, ppu), true);
      /* half of it lies under the water */
      assert.ok((near.wide * ppu) / 2 > 2 && (near.wide * ppu) / 2 < 8, `${(near.wide * ppu) / 2} pixels at ${ppu}`);
      const turns = near.points.map((b, i, all) => {
        const [a, c] = [all.at(i - 1), all[(i + 1) % all.length]];
        const by = Math.atan2(c[1] - b[1], c[0] - b[0]) - Math.atan2(b[1] - a[1], b[0] - a[0]);
        return Math.abs(Math.atan2(Math.sin(by), Math.cos(by)));
      });
      const gentle = turns.filter((by) => by < 0.45).length / turns.length;
      assert.ok(gentle > 0.9 && near.points.length > pond.o.length * 6, `only ${Math.round(gentle * 100)}% of its turns are gentle`);
    }
  }
});

// ---- the rows of trees that people know ----
const lineOf = (name, file = "local-roads.geojson") => JSON.parse(fs.readFileSync(path.join(ROOT, "data", file), "utf8")).features
  .filter((f) => f.properties.name === name && f.geometry.type === "LineString").map((f) => f.geometry.coordinates.map((q) => xy(...q)));
const inside = ([x, y], ring) => ring.reduce((odd, [a, b], i) => { const [c, d] = ring[(i || ring.length) - 1]; return b > y !== d > y && x < ((c - a) * (y - b)) / (d - b) + a ? !odd : odd; }, false);
const rowTrees = ({ trees: t }) => Array.from({ length: t.n }, (_, i) => i).filter((i) => t.row[i]).map((i) => ({ x: t.x[i], y: t.y[i], gap: t.gap[i], kind: t.kind[i] }));

test("a double row of oaks lines the road across Theydon Bois' green, evenly spaced from the whole town down to the street", async () => {
  const { KINDS } = await import("../places-map/src/constants.js");
  const { PAINTED, rowGap } = await import("../places-map/src/stature.js");
  const plan = await read(served("theydon-bois"));
  const road = lineOf("The Green").find((p) => Math.hypot(p[0][0] - 37.884, p[0][1] + 31.084) < 0.01);
  const [a, b] = [road[0], road.at(-1)];
  const long = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const on = ({ x, y }) => ((x - a[0]) * (b[0] - a[0]) + (y - a[1]) * (b[1] - a[1])) / long;
  const side = ({ x, y }) => Math.sign((x - a[0]) * (b[1] - a[1]) - (y - a[1]) * (b[0] - a[0]));
  const oaks = rowTrees(plan);
  assert.ok(oaks.every((q) => KINDS[q.kind] === "oak"), "all of them oaks");
  assert.ok(oaks.every((q) => toLine([q.x, q.y], road) > 0.09 && toLine([q.x, q.y], road) < 0.16), "beside the road, 10 to 18 metres from its middle");
  const views = [...[8, 20, 45, 90, 210].map((ppu) => [`${ppu} pixels to a unit`, rowGap(ppu)]), ...PAINTED.map((like) => [`painted, ${like.name}`, rowGap(like.roads)])];
  for (const way of [-1, 1]) {
    const row = oaks.filter((q) => side(q) === way).sort((p, q) => on(p) - on(q));
    assert.ok(row.length >= 10, `${row.length} on one side`);
    assert.ok(on(row.at(-1)) - on(row[0]) > long * 0.75, "along most of the green");
    for (const [view, apart] of views) {
      const seen = row.filter((q) => q.gap >= apart);
      assert.ok(seen.length >= 4, `${view}: ${seen.length} on one side`);
      const steps = seen.slice(1).map((q, k) => on(q) - on(seen[k]));
      assert.ok(Math.max(...steps) < Math.min(...steps) * 1.25, `${view}: evenly spaced, ${steps.map((v) => v.toFixed(2))}`);
    }
    assert.equal(row.filter((q) => q.gap >= rowGap(210) * 1.18).length, row.length, "all of them full grown from the nearest");
  }
  // a green of its own round it, with the trees that OpenStreetMap has there by themselves and no other, and the pond in view
  const { single } = JSON.parse(fs.readFileSync(path.join(ROOT, "places-map/data/tree-rows.json"), "utf8"));
  const alone = Array.from({ length: plan.trees.n }, (_, i) => i).filter((i) => !plan.trees.row[i] && single.at.some((at) => Math.hypot(xy(...at)[0] - plan.trees.x[i], xy(...at)[1] - plan.trees.y[i]) < 0.01));
  assert.ok(alone.length >= 6, `${alone.length} trees stand by themselves on the green`);
  assert.ok(alone.every((i) => KINDS[plan.trees.kind[i]] === "oak"), "oaks too");
  const ponds = JSON.parse(fs.readFileSync(path.join(ROOT, "places-map/data/water.json"), "utf8")).map((v) => v.o);
  assert.ok(alone.every((i) => ponds.every((o) => toLine([plan.trees.x[i], plan.trees.y[i]], [...o, o[0]]) > 0.4)), "none against a pond");
  /* from further off; from close to a recorded one is there wherever it stands */
  const others = Array.from({ length: plan.trees.near }, (_, i) => i).filter((i) => !plan.trees.row[i]);
  assert.ok(others.every((i) => oaks.every((q) => Math.hypot(q.x - plan.trees.x[i], q.y - plan.trees.y[i]) > 0.4)), "and no other tree against them");
});

test("Woodford Green has its avenue and the rows along its High Road, and Buckhurst Hill those of its two main roads, none in the road or in a pond", async () => {
  const water = JSON.parse(fs.readFileSync(path.join(ROOT, "places-map/data/water.json"), "utf8")).map((v) => v.o);
  const beside = async (slug, names) => {
    const plan = await read(served(slug));
    const trees = rowTrees(plan);
    for (const q of trees) {
      for (const w of plan.ways) if (w.kind < 5) assert.ok(toLine([q.x, q.y], w.p) > 0.05, `${slug}: ${q.x.toFixed(2)}, ${q.y.toFixed(2)} stands in a road`);
      for (const o of water) assert.ok(toLine([q.x, q.y], [...o, o[0]]) > 0.1 && !inside([q.x, q.y], o), `${slug}: ${q.x.toFixed(2)}, ${q.y.toFixed(2)} stands in a pond`);
    }
    return { trees, by: names.map((name) => { const roads = lineOf(name); return trees.filter((q) => roads.some((p) => toLine([q.x, q.y], p) < 0.24)).length; }) };
  };
  const woodford = await beside("woodford", ["High Road Woodford Green"]);
  assert.ok(woodford.by[0] >= 15, `${woodford.by[0]} along the High Road`);
  const [from, to] = [xy(0.02248, 51.60805), xy(0.01935, 51.60424)];
  assert.ok(woodford.trees.filter((q) => toLine([q.x, q.y], [from, to]) < 0.3).length >= 30, "the avenue across the green");
  const hill = await beside("buckhurst-hill", ["Epping New Road", "High Road"]);
  assert.ok(hill.by[0] >= 25, `${hill.by[0]} along Epping New Road`);
  assert.ok(hill.by[1] >= 45, `${hill.by[1]} along the High Road`);
  // where the High Road comes down through the forest from Loughton it is lined on both sides
  const [north, south] = [xy(0.039108, 51.635162), xy(0.037101, 51.632625)];
  const across = (q) => (q.x - north[0]) * (south[1] - north[1]) - (q.y - north[1]) * (south[0] - north[0]);
  const there = hill.trees.filter((q) => q.y > north[1] && q.y < south[1] && toLine([q.x, q.y], [north, south]) < 0.5);
  for (const way of [-1, 1]) assert.ok(there.filter((q) => Math.sign(across(q)) === way).length >= 10, `both sides of the High Road through the forest: ${there.length} in all`);
});

test("Waltham Forest Town Hall has no tree in front of it, and one fountain: the pond that its painting has is not on the land too", async () => {
  const { YAW } = await import("../places-map/src/constants.js");
  const plan = await read(served("walthamstow"));
  const hall = xy(-0.01352, 51.5912);
  const seen = (x, y) => [x - hall[0], y - hall[1]].map((_, i, [u, v]) => (i ? u * Math.sin(YAW) + v * Math.cos(YAW) : u * Math.cos(YAW) - v * Math.sin(YAW)));
  /* from further off: from close to every recorded tree is there, wherever it stands */
  const trees = Array.from({ length: plan.trees.near }, (_, i) => seen(plan.trees.x[i], plan.trees.y[i]));
  assert.ok(trees.some(([x, y]) => Math.abs(x) < 2.4 && y < -0.1 && y > -2), "there are trees behind it");
  assert.equal(trees.filter(([x, y]) => Math.abs(x) < 2.3 && y > 0 && y < 1.4).length, 0, "and none before it");
  const water = JSON.parse(fs.readFileSync(path.join(ROOT, "places-map/data/water.json"), "utf8"));
  assert.ok(water.every((v) => v.o.every((q) => { const [x, y] = seen(...q); return Math.abs(x) > 1.2 || y < 0 || y > 1.4; })), "no pond before it");
});

test("towns that share a border have the very same line there, and three that meet leave no hole between them", async () => {
  const { layout } = require("../scripts/build-places-map.js");
  const rings = (await layout()).towns.map((t) => ({ slug: t.slug, p: Array.from({ length: t.poly.length / 2 }, (_, k) => [t.poly[k * 2], t.poly[k * 2 + 1]]) }));
  const holds = ([x, y], p) => p.reduce((odd, a, i) => { const b = p[(i + 1) % p.length]; return (a[1] > y) !== (b[1] > y) && x < a[0] + ((y - a[1]) / (b[1] - a[1])) * (b[0] - a[0]) ? !odd : odd; }, false);
  const ends = (p, k) => [p[k], p[(k + 1) % p.length]].map(String).sort().join(" ");
  const at = new Map();
  for (const { slug, p } of rings) p.forEach((_, k) => at.set(ends(p, k), [...(at.get(ends(p, k)) || []), slug]));
  const neighbours = new Set([...at.values()].filter((v) => v.length === 2).map((v) => v.sort().join(" and ")));
  for (const pair of ["leytonstone and walthamstow", "wanstead and woodford", "chingford and high-beach", "buckhurst-hill and loughton", "epping and theydon-bois"]) assert.ok(neighbours.has(pair), `${pair} share a line`);
  // a stretch that is one town's alone has no land beside it: nothing runs along another town at a small distance, or into it
  for (const { slug, p } of rings) p.forEach((a, k) => {
    if (at.get(ends(p, k)).length === 2) return;
    const b = p[(k + 1) % p.length];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    for (const side of [-0.05, 0.05]) {
      const q = [(a[0] + b[0]) / 2 + ((b[1] - a[1]) / l) * side, (a[1] + b[1]) / 2 - ((b[0] - a[0]) / l) * side];
      const other = rings.find((t) => t.slug !== slug && holds(q, t.p));
      assert.ok(!other, `${slug} and ${other?.slug} do not fit each other at ${q.map((v) => v.toFixed(2))}`);
    }
  });
  // round each place where three of them meet
  const points = new Map();
  for (const { slug, p } of rings) for (const q of p) points.set(`${q}`, { q, of: new Set([...(points.get(`${q}`)?.of || []), slug]) });
  const three = [...points.values()].filter(({ of }) => of.size > 2);
  assert.ok(three.length >= 7, `${three.length} places where three towns meet`);
  for (const { q, of } of three) for (let i = 0; i < 16; i++) for (const far of [0.05, 0.2]) {
    const spot = [q[0] + Math.cos(i * 0.39 + 0.1) * far, q[1] + Math.sin(i * 0.39 + 0.1) * far];
    assert.ok(rings.some((t) => holds(spot, t.p)), `land all round where ${[...of].join(", ")} meet`);
  }
});

test("the turf of a town is whole up to its outline, so nothing of the earth under it shows through where two towns meet", async () => {
  const { layout, engine } = require("../scripts/build-places-map.js");
  const { land } = await engine("land.js");
  for (const { slug, poly } of (await layout()).towns) {
    const outline = Array.from({ length: poly.length / 2 }, (_, k) => [poly[k * 2], poly[k * 2 + 1]]);
    const { position: p, rim } = (await land({ poly: outline, beside: outline.map(() => 0) }, async () => {})).attributes;
    // the triangles on top, each point where it is while the border is shut
    let turf = 0;
    for (let i = 0; i < p.count; i += 3) {
      /* neither the cut earth under it nor what stands over the rim */
      if ([i, i + 1, i + 2].some((k) => Math.abs(p.getY(k)) > 0.001)) continue;
      const [a, b, c] = [i, i + 1, i + 2].map((k) => [p.getX(k) + rim.getX(k), p.getZ(k) + rim.getY(k)]);
      turf += Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / 2;
    }
    const whole = Math.abs(outline.reduce((sum, a, i) => { const b = outline[(i + 1) % outline.length]; return sum + (a[0] * b[1] - b[0] * a[1]) / 2; }, 0));
    assert.ok(Math.abs(turf - whole) < 0.1, `${slug}: ${turf.toFixed(2)} of ${whole.toFixed(2)} square units have turf`);
  }
});

test("a town whose file could not be had is not asked for again for ten seconds, or until the browser is back online", async () => {
  const { details } = await import("../places-map/src/detail.js");
  const [fetched, now, clock] = [global.fetch, performance.now, { at: 1000 }];
  let asked = 0;
  global.fetch = async () => { asked += 1; throw new TypeError("no signal"); };
  performance.now = () => clock.at;
  try {
    const towns = details({ art: { texture: () => ({}) }, groups: [], routes: [], base: "", night: { value: 0 }, dusk: { value: 0 }, turn: { along: async () => {} }, changed: () => {} });
    const town = { slug: "loughton" };
    for (let i = 0; i < 20; i += 1) { assert.equal(await towns.load(town), null); clock.at += 100; }
    assert.equal(asked, 1);
    clock.at += 9000;
    await towns.load(town);
    assert.equal(asked, 2);
    towns.again();
    await towns.load(town);
    assert.equal(asked, 3);
  } finally {
    global.fetch = fetched;
    performance.now = now;
  }
});

test("a painted building that is out of the view is not drawn, and one in it is", async () => {
  const T = await import("three");
  const { inView } = await import("../places-map/src/cutouts.js");
  const camera = new T.PerspectiveCamera(30, 1, 1, 1000);
  camera.position.set(0, 100, 100);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  const view = new T.Frustum().setFromProjectionMatrix(new T.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
  const drawn = (x) => {
    const building = new T.Mesh(new T.PlaneGeometry(1, 1));
    building.frustumCulled = false;
    inView(building, x, 2, 0, 5);
    return !building.frustumCulled || view.intersectsObject(building);
  };
  assert.equal(drawn(0), true);
  assert.equal(drawn(400), false);
});

test("while the camera moves the streets are asked for at most every tenth of a second", async () => {
  const { atMost } = await import("../places-map/src/util.js");
  const asks = atMost(100);
  // Sixty frames a second, for one second.
  assert.equal(Array.from({ length: 60 }, (_, i) => i * (1000 / 60)).filter(asks).length, 10);
});

test("making one town's rivers again leaves the rest of each river where it was", () => {
  const { remade } = require("../scripts/build-places-land.js");
  const line = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => [from + i, 0]);
  // The river runs from 0 to 30 units east; the town that is made again, and the box that is asked for, reach no further than 10.
  const old = [{ n: "River Roding", w: 0.09, p: line(0, 30) }];
  const fresh = [{ n: "River Roding", w: 0.09, p: line(0, 12) }];
  const rivers = remade(old, fresh, [[-1, -1, 10, 1]]);
  const covered = new Set(rivers.flatMap(({ p }) => p.map(([x]) => x)));
  assert.deepEqual(line(0, 30).filter(([x]) => !covered.has(x)), []);
  // And nothing is drawn twice over what was asked for again.
  assert.equal(rivers.filter(({ p }) => p.some(([x]) => x < 10)).length, 1);
});

test("a part of an answer from OpenStreetMap, sent when its query ran out of time, is not taken for all of it", async () => {
  const { ask } = require("../scripts/build-places-towns.js");
  const [fetched, later] = [global.fetch, global.setTimeout];
  const answers = [{ elements: [1], remark: "runtime error: Query timed out in \"query\" at line 1" }, { elements: [1, 2] }];
  global.fetch = async () => ({ ok: true, json: async () => answers.shift() || { elements: [], remark: "runtime error: out of memory" } });
  global.setTimeout = (done) => done();
  try {
    assert.deepEqual(await ask("way;out;"), [1, 2]);
    await assert.rejects(ask("way;out;"), /in full: runtime error: out of memory/);
  } finally {
    [global.fetch, global.setTimeout] = [fetched, later];
  }
});

// ---- the recorded trees, each where it is recorded ----
test("veteran-register records keep their source locations but are not emitted as 3D scenery at either zoom", async () => {
  const from = await sources();
  assert.ok(from.trees.filter((q) => q.veteran).length > 1000, "the renderer still reads the full veteran register for deduplication");
  const made = await town("loughton", from);
  assert.ok(made.veteransOmitted.far > 0, "registered veterans would otherwise stand at overview");
  assert.ok(made.veteransOmitted.close > 0, "registered veterans would otherwise stand at street zoom");
  assert.ok([...made.trees, ...made.close].every((q) => !q.veteran), "neither scenery layer includes a veteran model");
  assert.ok(made.trees.some((q) => q.wood && !q.real), "decorative woodland is still represented");
  assert.ok([...made.trees, ...made.close].some((q) => q.real && !q.wood && !q.row), "non-veteran recorded town trees remain");
});
const recordedTrees = () => {
  const data = (dir, pick) => fs.readdirSync(path.join(ROOT, "data", dir)).filter((f) => /^chunk-/.test(f) || dir === "town-trees").flatMap((f) => JSON.parse(fs.readFileSync(path.join(ROOT, "data", dir, f), "utf8")).trees || []).map(pick);
  return data("town-trees", (t) => ({ p: xy(t.lon, t.lat), latin: t.species?.latin || "" })).filter((t) => t.p[0] && Number.isFinite(t.p[1]));
};
const nearTrees = ({ trees: t }) => {
  const at = new Map();
  for (let i = 0; i < t.n; i++) { const k = `${Math.floor(t.x[i] * 4)},${Math.floor(t.y[i] * 4)}`; (at.get(k) || at.set(k, []).get(k)).push(i); }
  return ([x, y]) => [-1, 0, 1].flatMap((i) => [-1, 0, 1].flatMap((j) => at.get(`${Math.floor(x * 4) + i},${Math.floor(y * 4) + j}`) || [])).reduce((best, k) => { const d = Math.hypot(t.x[k] - x, t.y[k] - y); return d < best.d ? { d, k } : best; }, { d: 9, k: -1 });
};
const inRing = ([x, y], p) => p.reduce((odd, a, i) => { const b = p[(i + 1) % p.length]; return (a[1] > y) !== (b[1] > y) && x < a[0] + ((y - a[1]) / (b[1] - a[1])) * (b[0] - a[0]) ? !odd : odd; }, false);

test("every recorded town tree has a drawn one where it is recorded, to a few metres, from close to", async (t) => {
  const { layout, engine } = require("../scripts/build-places-map.js");
  const all = recordedTrees();
  /* but for one that is recorded where a yard's tracks are drawn, which are wider than they are: none stands on them (places-map-sidings) */
  const [{ buildWorld }, { footprints }] = await Promise.all([engine("world.js"), engine("sidings.js")]);
  const yards = footprints(buildWorld());
  for (const town of (await layout()).towns) {
    const land = Array.from({ length: town.poly.length / 2 }, (_, k) => [town.poly[k * 2], town.poly[k * 2 + 1]]);
    const on = all.filter((q) => inRing(q.p, land) && !yards.some((ring) => inRing(q.p, ring)));
    if (on.length < 50) continue;
    const plan = await read(served(town.slug));
    /* those within 28 m of a row that people know are that row's trees, which stand where the row does */
    const row = nearTrees({ trees: { n: plan.trees.n, x: plan.trees.x.map((v, i) => (plan.trees.row[i] ? v : 1e6)), y: plan.trees.y } });
    const near = nearTrees(plan);
    const off = on.filter((q) => row(q.p).d > 0.25).map((q) => near(q.p).d).sort((a, b) => a - b);
    const at = (share) => off[Math.floor(share * (off.length - 1))] * 111.2;
    t.diagnostic(`${town.slug}: ${on.length} recorded, median ${at(0.5).toFixed(1)} m, 95% ${at(0.95).toFixed(1)} m, 99% ${at(0.99).toFixed(1)} m`);
    assert.ok(at(0.5) < 1 && at(0.95) < 6 && at(0.99) < 12, `${town.slug}: half within ${at(0.5).toFixed(1)} m, 95% within ${at(0.95).toFixed(1)} m, 99% within ${at(0.99).toFixed(1)} m`);
  }
});

/* the map of trees outside woods (places-map/data/crowns.bin.gz), from lidar: most of the trees of a town's streets and gardens */
test("every tree that the map of trees shows on a town's land has a drawn one where it stands, from close to", async (t) => {
  const { layout } = require("../scripts/build-places-map.js");
  const all = require("../scripts/build-places-crowns.js").crowns();
  for (const town of (await layout()).towns) {
    const land = Array.from({ length: town.poly.length / 2 }, (_, k) => [town.poly[k * 2], town.poly[k * 2 + 1]]);
    const on = all.filter((q) => inRing(q, land));
    assert.ok(on.length > 500, `${town.slug}: ${on.length} trees of the map`);
    const near = nearTrees(await read(served(town.slug)));
    const off = on.map((q) => near(q).d).sort((a, b) => a - b);
    const within = (metres) => off.filter((d) => d * 111.2 < metres).length / off.length;
    const said = `${town.slug}: ${(within(5) * 100).toFixed(1)}% of the map's ${on.length} trees have a drawn one within 5 m, ${(within(9) * 100).toFixed(1)}% within 9 m`;
    t.diagnostic(said);
    /* one that is recorded within 8 m of where the map has it is drawn where it is recorded; a few stand in a road, a house or water and are left out */
    assert.ok(within(5) > 0.87 && within(9) > 0.9, said);
  }
});

test("a recorded tree is painted as the kind it is, or the one that looks most like it", async () => {
  const { KINDS } = await import("../places-map/src/constants.js");
  const plan = await read(served("walthamstow"));
  const near = nearTrees(plan);
  const looks = { Quercus: "oak", Betula: "birch", Tilia: "lime", Platanus: "plane", Fraxinus: "ash", Prunus: "cherry", Crataegus: "hawthorn", Acer: "maple", Sorbus: "rowan", Alnus: "hornbeam", Chamaecyparis: "holly", Liquidambar: "plane", Malus: "hornbeam" };
  for (const [genus, kind] of Object.entries(looks)) {
    const of = recordedTrees().filter((q) => q.latin.startsWith(`${genus} `)).map((q) => near(q.p)).filter((q) => q.d < 0.01);
    assert.ok(of.length >= 10, `${genus}: ${of.length} stand where they are recorded`);
    const right = of.filter((q) => KINDS[plan.trees.kind[q.k]] === kind).length;
    assert.ok(right > of.length * 0.9, `${genus}: ${right} of ${of.length} are painted as ${kind}`);
  }
});

test("no recorded tree stands in a street or inside a house as they are drawn from close to", async () => {
  const half = [0.135, 0.067, 0.057, 0.05, 0.037, 0.02];
  for (const slug of slugs) {
    const { trees: w, ways, homes: h } = await read(served(slug));
    const roads = ways.filter((v) => v.kind < 6);
    const houses = new Map();
    for (let i = 0; i < h.n; i++) { const k = `${Math.floor(h.x[i] * 2)},${Math.floor(h.y[i] * 2)}`; (houses.get(k) || houses.set(k, []).get(k)).push(i); }
    let [road, house, all] = [0, 0, 0];
    for (let i = w.near; i < w.n; i += 4) {
      const p = [w.x[i], w.y[i]];
      all++;
      if (roads.some((r) => p[0] > r.box[0] - 0.2 && p[0] < r.box[2] + 0.2 && p[1] > r.box[1] - 0.2 && p[1] < r.box[3] + 0.2 && toLine(p, r.p) < half[r.kind] - 0.012)) road++;
      const by = [-1, 0, 1].flatMap((a) => [-1, 0, 1].flatMap((b) => houses.get(`${Math.floor(p[0] * 2) + a},${Math.floor(p[1] * 2) + b}`) || []));
      if (by.some((k) => { const [u, v, c, s] = [p[0] - h.x[k], p[1] - h.y[k], Math.cos(h.an[k]), Math.sin(h.an[k])]; return Math.abs(u * c + v * s) < h.long[k] / 2 - 0.012 && Math.abs(v * c - u * s) < h.short[k] / 2 - 0.012; })) house++;
    }
    assert.ok(road < all * 0.01, `${slug}: ${road} of ${all} stand in a street`);
    assert.ok(house < all * 0.02, `${slug}: ${house} of ${all} stand inside a house`);
  }
});

// ---- the trees that the district protects (scripts/fetch-protected-trees.js) ----
const ESSEX = ["loughton", "epping", "buckhurst-hill", "theydon-bois", "waltham-abbey", "high-beach"];
// a little under what each town has of the trees that only an order knows of
const CROWNED = { loughton: 115, epping: 145, "buckhurst-hill": 28, "theydon-bois": 75, "waltham-abbey": 85, "high-beach": 350 };
const ADDED = { loughton: 75, epping: 45, "buckhurst-hill": 6, "theydon-bois": 18, "waltham-abbey": 28, "high-beach": 125 };

test("a preservation order says what a tree is only when it names one kind, and nothing else of it is kept", () => {
  const { readSpecies, snapshot } = require("../scripts/fetch-protected-trees.js");
  assert.deepEqual(readSpecies("1 OAK"), { count: 1, latin: "Quercus" });
  assert.deepEqual(readSpecies(" 8 PINE "), { count: 8, latin: "Pinus" });
  assert.equal(readSpecies("1 HORSE").latin, "Aesculus hippocastanum");
  assert.equal(readSpecies("1 FIELDM").latin, "Acer campestre");
  for (const v of ["", null, "2 OAK , 1 HORNBEAM", "0 MIX", "1 WEEPING", "- 179 LONDON ROAD", "CM16 7BE", "OAK", "1 CONSTRUCTOR"]) assert.equal(readSpecies(v), null, `${v}`);

  const square = (x, y, d) => [[[x, y], [x + d, y], [x + d, y + d], [x, y + d], [x, y]]];
  const feature = (FIELD2, rings) => ({ attributes: { FIELD2, FIELD4: "1 High Road", ID: "TPO/1" }, geometry: rings && { rings } });
  const inside = [{ border: [[0, 0], [1, 0], [1, 1], [0, 1]] }];
  const made = snapshot([
    feature("1 OAK", square(0.5, 0.5, 0.0002)),
    feature("1 ASH", square(0.2, 0.2, 0.0002)),
    feature("4 LIME", square(0.3, 0.3, 0.001)),
    feature("1 OAK", square(5, 5, 0.0002)),
    feature("1 OAK", null),
    feature("1 MIX", square(0.6, 0.6, 0.0002)),
  ], inside);
  assert.deepEqual(made.trees, [[20010, 20010, "Fraxinus excelsior"], [50010, 50010, "Quercus"]]);
  assert.deepEqual(made.groups, [["Tilia", [30000, 30000, 100, 0, 0, 100, -100, 0]]]);
  assert.doesNotMatch(JSON.stringify(made), /High Road|TPO/);
});

test("a group of protected trees is kept only as a rough outline, to about 10 m and without its corners and kinks", () => {
  const { snapshot } = require("../scripts/fetch-protected-trees.js");
  // a plot about 70 by 110 m, one side of it stepping 3 m in and out as a fence does
  const fence = Array.from({ length: 9 }, (_, k) => [0.301013 + (k % 2) * 0.00004, 0.300013 + (k + 1) * 0.0001]);
  const ring = [[0.300013, 0.300013], [0.301013, 0.300013], ...fence, [0.301013, 0.301013], [0.300013, 0.301013], [0.300013, 0.300013]].reverse();
  const made = snapshot([{ attributes: { FIELD2: "4 LIME" }, geometry: { rings: [ring] } }], [{ border: [[0, 0], [1, 0], [1, 1], [0, 1]] }]);
  const [[, flat]] = made.groups;
  assert.equal(flat.length, 8, `${flat.length / 2} corners`);
  assert.ok(flat.every((v) => v % 10 === 0), `${flat} is finer than 4 decimal places`);

  // one no more than a few metres across is still there, as a box of that grid
  const small = [[0.500013, 0.500013], [0.500013, 0.500053], [0.500053, 0.500053], [0.500053, 0.500033], [0.500033, 0.500013], [0.500013, 0.500013]];
  const kept = snapshot([{ attributes: { FIELD2: "4 LIME" }, geometry: { rings: [small] } }], [{ border: [[0, 0], [1, 0], [1, 1], [0, 1]] }]);
  assert.deepEqual(kept.groups, [["Tilia", [50000, 50000, 10, 0, 0, 10, -10, 0]]]);
});

test("a protected tree names the tree already there, or stands by itself, and is never drawn twice", () => {
  const { protect } = require("../scripts/build-places-towns.js");
  const METRE = 1 / 111.2;
  const at = ([x, y]) => [Math.round((0.05 + x / 69000) * 1e5), Math.round((51.65 - y / 111200) * 1e5)];
  const spot = (x, y) => xy(at([x, y])[0] / 1e5, at([x, y])[1] / 1e5);
  const loose = (x, y) => ({ p: spot(x, y), latin: "" });
  const near = loose(5, 0), far = loose(200, 0), grouped = loose(410, 10), outside = loose(600, 0);
  const box = [at([400, 0]), at([420, 0]), at([420, 20]), at([400, 20])];
  const flat = box.flatMap((q, i) => (i ? [q[0] - box[i - 1][0], q[1] - box[i - 1][1]] : q));
  const added = protect([near, far, grouped, outside], [spot(100, 0)], {
    trees: [[...at([0, 0]), "Quercus"], [...at([100, 0]), "Pinus"], [...at([300, 0]), "Tilia"], [...at([300, 0]), "Tilia"]],
    groups: [["Carpinus betulus", flat]],
  });
  assert.deepEqual([near.by, grouped.by, added[0].by], ["single", "group", "single"]);
  assert.equal(near.latin, "Quercus", "the one 5 m off is that tree");
  assert.equal(far.latin, "");
  assert.equal(grouped.latin, "Carpinus betulus", "inside a group of one kind");
  assert.equal(outside.latin, "");
  assert.deepEqual(added.map((t) => t.latin), ["Tilia"], "one lime, and no second pine where one is recorded");
  assert.ok(Math.hypot(added[0].p[0] - spot(300, 0)[0], added[0].p[1] - spot(300, 0)[1]) < METRE);

  /* a crown of the map of trees is a tree of which only the position is known too */
  const crown = (x, y) => ({ p: spot(x, y), tall: 9, wide: 6 });
  const under = crown(3, 0), within = crown(415, 5), another = crown(30, 0);
  assert.deepEqual(protect([under, within, another], [], { trees: [[...at([0, 0]), "Quercus"]], groups: [["Carpinus betulus", flat]] }), [], "the crown 3 m off is the oak: no second tree");
  assert.deepEqual([under.latin, within.latin, another.latin], ["Quercus", "Carpinus betulus", undefined]);
});

test("the trees that the district protects stand in the Essex towns as what they are", async () => {
  const from = await sources();
  const { protected: orders } = from;
  const { TREES, kindOf } = require("../scripts/build-places-towns.js");
  assert.ok(orders.trees.length > 500, `${orders.trees.length} single trees`);
  const at = ([lon, lat]) => xy(lon / 1e5, lat / 1e5);
  const spots = new Map(orders.trees.map(([lon, lat, latin]) => [`${at([lon, lat])}`, latin]));
  // the trees of which only the position is known, OpenStreetMap's and the map's crowns, and have a kind in the towns all the same
  const unnamed = new Set(JSON.parse(fs.readFileSync(path.join(ROOT, "places-map/data/osm-trees.json"), "utf8")).filter((t) => !t[2]).map((t) => `${at(t)}`));
  const named = new Map(from.trees.filter((t) => t.latin && unnamed.has(`${t.p}`)).map((t) => [`${t.p}`, t.latin]));
  const crowns = new Map(from.lidar.filter((c) => c.latin).map((c) => [`${c.p}`, c.latin]));
  let taken = 0;
  for (const slug of ESSEX) {
    const made = await town(slug, from);
    let added = 0, crowned = 0;
    for (const q of [...made.trees, ...made.close]) {
      if (!q.at) continue;
      const own = spots.get(`${q.at}`), crown = crowns.get(`${q.at}`), latin = own || crown || named.get(`${q.at}`);
      if (!latin) continue;
      if (own) added++;
      else if (crown) crowned++;
      else taken++;
      if (kindOf(latin) !== null) assert.equal(q.kind, kindOf(latin), `${slug}: ${latin} at ${q.at} is drawn as ${TREES[q.kind]}`);
    }
    assert.ok(added >= ADDED[slug], `${slug}: ${added} trees stand where only an order has one, at least ${ADDED[slug]} expected`);
    assert.ok(crowned >= CROWNED[slug], `${slug}: ${crowned} crowns are drawn as what an order says, at least ${CROWNED[slug]} expected`);
  }
  assert.ok(taken >= 2, `${taken} trees of OpenStreetMap that had no kind are drawn as what an order says, at least 2 expected`);
});

test("Loughton's cricket ground is there as cricket, and every pitch's markings lie on it", async () => {
  const { marks, sportOf } = await import("../places-map/src/pitches.js");
  const { inPoly } = await import("../places-map/src/util.js");
  const loughton = await read(served("loughton"));
  /* Loughton Cricket Club, by the High Road */
  const at = [(0.05894 - 0.035) * Math.cos((51.65 * Math.PI) / 180) * 1000, (51.64 - 51.65008) * 1000];
  const ground = loughton.areas.find((a) => sportOf(a.kind) === "cricket" && inPoly(...at, a.p));
  assert.ok(ground, "it is a cricket ground");
  const { strip, lines } = marks(ground.kind, ground.p);
  assert.ok(strip && lines.some((l) => l.as === "stump"), "with a strip and its stumps");
  /* the strip runs north and south */
  const [w, h] = [0, 1].map((k) => Math.max(...strip.map((q) => q[k])) - Math.min(...strip.map((q) => q[k])));
  assert.ok(h > 5 * w, `${h} long and ${w} wide`);
  const sports = new Set();
  for (const slug of ["loughton", "chingford", "wanstead", "leyton", "walthamstow"])
    for (const a of (await read(served(slug))).areas) {
      if (!sportOf(a.kind)) continue;
      const found = marks(a.kind, a.p);
      if (!found) continue;
      sports.add(found.sport);
      for (const { p } of [...found.lines, ...found.fills]) for (const q of p) assert.ok(inPoly(...q, a.p), `${slug} ${found.sport} at ${q}`);
    }
  for (const sport of ["cricket", "football", "rugby", "tennis", "basketball", "netball", "multi", "bowls", "hockey", "athletics"]) assert.ok(sports.has(sport), `there is ${sport}`);
});

/* a painted pub as plots.js has it: a little under half a map unit (111 m) wide and tall with its town in view */
const paintedPub = (stand, p, plot) => ({ stand, p, plot, H: 1, scale: 1, k: "pub", outline: { picture: [1, 1] } });

test("a pub clears what stands in it or close before it, and nothing beside or behind it", async () => {
  const { plotsOf, cleared, REAL, SPOT } = await import("../places-map/src/plots.js");
  /* which spots take a thing: with the town in view, and from near */
  const taken = (mark) => [(mark % REAL) % SPOT, Math.floor(mark / REAL) % SPOT];
  const square = (x, y, half) => [[x - half, y - half], [x + half, y - half], [x + half, y + half], [x - half, y + half]];
  const plots = plotsOf([paintedPub([0, 0], [0, 0], 0)]);
  /* under it, just before it, behind it, and well to one side */
  const plan = {
    homes: { n: 4, x: [0.05, 0, 0, 1], y: [0, 0.15, -0.5, 0] },
    shapes: [{ p: square(0.1, 0, 0.08) }, { p: square(2, 0, 0.2) }],
  };
  const { homes, large } = plots.made(plan);
  assert.deepEqual([...homes].map(taken), [[1, 2], [1, 2], [0, 0], [0, 0]]);
  assert.deepEqual([...large].map(([p, mark]) => [p, taken(mark)]), [[plan.shapes[0].p, [1, 2]]]);
  assert.deepEqual(taken(plots.at(0, 0.3)), [1, 2], "a tree before it, which would hide it");
  assert.equal(plots.at(0, -0.5), 0, "one behind it stays");
  assert.equal(plots.at(1, 0), 0, "one beside it stays");
  /* drawn smaller, as from close to: the one directly before it, which would cover it, stays away, and one before an end of its
     foot, which it no longer reaches, stands again */
  const wide = plots.made({ homes: { n: 3, x: [0.05, 0, 0.2], y: [0, 0.15, 0.1] }, shapes: [] }).homes;
  assert.deepEqual([...wide].map((mark) => cleared(mark, [1, 0])), [1, 1, 1], "all in its way at rest");
  assert.deepEqual([...wide].map((mark) => cleared(mark, [0.3, 0])), [1, 1, 0]);
});

test("the house a pub's pin is at the door of stays away however small the pub is drawn, and the next one along stands again", async () => {
  const { plotsOf, cleared } = await import("../places-map/src/plots.js");
  const plots = plotsOf([paintedPub([0, 0], [0, 0], 0)]);
  /* two long houses, their middles well behind the pin: one ends at it, the other beside it */
  const homes = { n: 2, x: [-0.05, -0.3], y: [-0.17, -0.17], long: [0.3, 0.3], short: [0.1, 0.1], an: [Math.PI / 2, Math.PI / 2] };
  assert.deepEqual([...plots.made({ homes, shapes: [] }).homes].map((mark) => cleared(mark, [0.1, 0])), [1, 0]);
});

test("the former King's Head replaces only the two generic footprints that obstruct its 3D model", async () => {
  const { plotsOf, cleared } = await import("../places-map/src/plots.js");
  const mark = JSON.parse(fs.readFileSync(path.join(ROOT, "places-map/data/locals.json"), "utf8"))
    .find((p) => p.id === "historic-former-kings-head-loughton");
  const sites = [[mark.x, mark.y], ...mark.replaceAlso].map(([x, y]) => xy(x, y));
  const plan = await read(served("loughton"));
  const close = (point, distance) => Array.from({ length: plan.homes.n }, (_, i) => i)
    .filter((i) => Math.hypot(plan.homes.x[i] - point[0], plan.homes.y[i] - point[1]) < distance);
  for (const site of sites) assert.equal(close(site, 0.01).length, 0, "replaced generic footprint is omitted from the town file");
  assert.ok(close(sites[0], 0.6).length > 3, "surrounding houses remain");
  // A previously cached town plan still hides both source buildings even with the model moved away.
  const shifted = [sites[0][0] - 0.5, sites[0][1] - 0.5];
  const pub = { ...paintedPub(shifted, shifted, 0), ...mark, stand: shifted, p: shifted };
  const old = { homes: { n: 3, x: [sites[0][0], sites[1][0], sites[0][0]+3], y: [sites[0][1], sites[1][1], sites[0][1]], long: [0.25,0.15,0.15], short: [0.12,0.12,0.12], an: [0,0,0] }, shapes: [] };
  assert.deepEqual([...plotsOf([pub]).made(old).homes].map((code) => cleared(code, [0, 0.08])), [1,1,0]);
});

test("a pub clears only the spot that it is at, and one drawn off its spot clears where it is drawn", async () => {
  const { plotsOf, cleared } = await import("../places-map/src/plots.js");
  /* each away from its real place with the town in view */
  const one = paintedPub([0, 0], [3, 0], 0);
  const plots = plotsOf([one, paintedPub([9, 0], [6, 0], 1)]);
  const plan = { homes: { n: 4, x: [0.03, 3.05, 9.02, 1.5], y: [0, 0, 0, 0] }, shapes: [] };
  const gone = (stood) => [...plots.made(plan).homes].map((mark) => cleared(mark, stood) === 1);
  assert.deepEqual(gone([1, 0, 0, 0]), [true, false, false, false], "with the town in view, only the one there");
  assert.deepEqual(gone([0, 1, 0, 0]), [false, true, false, false], "from near, only the one at its real place");
  assert.deepEqual(gone([0, 0, 1, 0]), [false, false, true, false]);
  assert.equal(plots.moved(one, 0, [0.05, 0]), false, "a nudge is still its spot");
  assert.equal(plots.moved(one, 0, [1.5, 0]), true);
  assert.deepEqual(gone([1, 0, 0, 0]), [false, false, false, true], "pushed off by a railway, it clears where it is drawn");
});

// where the streets meet the railway, and which is on top (scripts/build-rail-crossings.js, from OpenStreetMap)
test("the road at Theydon Bois station goes over the railway on a bridge, and every town's crossings are told apart", () => {
  const rows = JSON.parse(require("node:fs").readFileSync(require("node:path").join(__dirname, "../places-map/data/rail-crossings.json")));
  const road = rows.filter(([town, , , , , , , , name]) => town === "theydon-bois" && name === "Abridge Road");
  assert.deepEqual(road.map(([, how]) => how), ["over"]);
  const count = {};
  for (const [, how] of rows) count[how] = (count[how] || 0) + 1;
  assert.deepEqual(count, { over: 29, under: 46, foot: 13, level: 1, tunnel: 28, unsaid: 34 });
});

// the highest of a shape's triangles over [x, z]: how high it is there, and its colour (linear), or null where it has none
const topAt = (g, x, z) => {
  const [p, c] = [g.attributes.position, g.attributes.color];
  let best = null;
  for (let i = 0; i < g.drawRange.count; i += 3) {
    const [ax, az, bx, bz, cx, cz] = [p.getX(i), p.getZ(i), p.getX(i + 1), p.getZ(i + 1), p.getX(i + 2), p.getZ(i + 2)];
    const d = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
    if (Math.abs(d) < 1e-9) continue;
    const u = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / d,
      v = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / d;
    if (u < -1e-6 || v < -1e-6 || u + v > 1 + 1e-6) continue;
    const y = u * p.getY(i) + v * p.getY(i + 1) + (1 - u - v) * p.getY(i + 2);
    if (!best || y > best.y) best = { y, light: c ? c.getX(i) + c.getY(i) + c.getZ(i) : 0 };
  }
  return best;
};

test("the only level crossing is Highams Park's, where the road runs flat over the line with the rails across it", async () => {
  const { engine } = require("../scripts/build-places-map.js");
  const [both, { buildWorld }, T] = [await engine("export * from './rails.js'; export * from './bridges.js';"), await engine("world.js"), await import("three")];
  const [rails, bridges] = [both, both];
  const level = bridges.CROSSINGS.filter((c) => c.how === "level");
  assert.deepEqual(level.map((c) => [c.town, c.kind, c.x, c.y]), [["chingford", 3, -22.04, 32.31]]);
  const [c] = level;
  const W = buildWorld();
  bridges.cuttings(W);
  W.carve = { value: 0.2 };
  // the railway's own strip of track here, as it is drawn
  const nothing = new Proxy(function () {}, { get: (o, k) => (k === Symbol.toPrimitive ? () => 0 : nothing), apply: () => nothing, set: () => true });
  const was = globalThis.document;
  globalThis.document = { createElement: () => ({ getContext: () => nothing }) };
  const town = W.towns.find((t) => t.slug === "chingford");
  const groups = W.towns.map(() => new T.Group());
  try {
    const kit = await rails.railway({ W, groups, links: new T.Group(), shift: (p) => p, depth: 1, aniso: 1, rnd: () => 0.5, lane: 0.6, turn: async () => {} });
    await kit.lay(town);
  } finally {
    globalThis.document = was;
  }
  const track = groups[town.i].children.find((m) => m.renderOrder === 1).geometry;
  const ways = (await read(served("chingford"))).ways.filter((w) => w.kind === c.kind || w.kind === c.kind - 1).map((w) => w.p || w.points);
  // the painted road that goes over the line: the town's streets of its kind, along the crossing's own line
  const own = Array.from({ length: c.way.length / 2 }, (_, i) => [c.way[2 * i], c.way[2 * i + 1]]);
  const painted = ways.flatMap((way) => way.slice(1).flatMap((b, i) => Array.from({ length: 100 }, (_, k) => [way[i][0] + ((b[0] - way[i][0]) * k) / 100, way[i][1] + ((b[1] - way[i][1]) * k) / 100]))).filter((q) => toLine(q, own) < 0.02);
  const fromPaint = (q) => Math.min(...ways.map((way) => (way.length > 1 ? toLine(q, way) : 1e9)));

  for (const [slim, ppu] of [[0.12, 90], [0.25, 60], [0.45, 30]]) {
    const shape = bridges.bridgeShape(W, [c]);
    shape.place(slim, slim, ppu, 0);
    // each stretch of the track by the crossing: its middle and the way across it, at both ends
    const [p, mid, ix] = [track.attributes.position, track.attributes.mid, track.index.array];
    const cross = (i) => ({ m: [mid.getX(i), mid.getY(i)], n: [(p.getX(i) - p.getX(i + 1)) / 3.4, (p.getZ(i) - p.getZ(i + 1)) / 3.4] });
    const bed = [];
    for (let i = 0; i < ix.length; i += 6) {
      const [a, b] = [cross(ix[i]), cross(ix[i + 1])];
      if (toLine([c.x, c.y], [a.m, b.m]) < 2) bed.push([a, b]);
    }
    const centre = bed.map(([a, b]) => [a.m, b.m]);
    const across = (q) => Math.min(...centre.map((seg) => toLine(q, seg)));
    const half = bridges.halfRoad(c.kind, ppu);
    const under = painted.filter((q) => across(q) <= 1.75 * slim);
    assert.ok(under.length > 10);
    for (const [j, q] of under.entries()) {
      if (j % 5) continue;
      const y = topAt(shape.top, ...q)?.y;
      assert.ok(y > 0.09 && y < 0.12, `no road over the bed at ${q.map((v) => v.toFixed(2))}, ${across(q).toFixed(2)} from the line, at ${slim}: ${y}`);
    }
    const road = shape.top.attributes.position;
    for (let i = 0; i < shape.top.drawRange.count; i++) assert.ok(fromPaint([road.getX(i), road.getZ(i)]) <= half + 0.025, "off the painted road");
    // the four rails, where the painted track has them: over the road, and seen as steel
    for (const u of [-0.85, -0.35, 0.35, 0.85]) {
      let seen = 0;
      for (const [a, b] of bed) {
        const [from, to] = [a, b].map((e) => [e.m[0] + e.n[0] * u * slim, e.m[1] + e.n[1] * u * slim]);
        for (let k = 0; k <= 1; k += 0.002) {
          const q = [from[0] + (to[0] - from[0]) * k, from[1] + (to[1] - from[1]) * k];
          if (toLine(q, own) > half * 0.8) continue;
          const [deck, over] = [topAt(shape.top, ...q), topAt(shape.walls, ...q)];
          assert.ok(deck && over && over.y > deck.y && over.y < 0.12 && over.light > 1.5, `no rail ${u} at ${q.map((v) => v.toFixed(3))}, at ${slim}`);
          seen++;
        }
      }
      assert.ok(seen > 3, `rail ${u} is not across the road`);
    }
  }
  // and a bus drives over it
  assert.ok(bridges.overBridge([c], c.x, c.y, 0.25, 0.25, 0) > 0);
});

// The level crossing's arms (bridges.js), worked by the map's own trains (trains.js), a frame at a time as map.js does it.
const crossingAt = async () => {
  const { engine } = require("../scripts/build-places-map.js");
  const [kit, { buildWorld }, T] = [await engine("export * from './trains.js'; export * from './bridges.js';"), await engine("world.js"), await import("three")];
  const W = buildWorld();
  kit.cuttings(W);
  W.carve = { value: 0.2 };
  W.flat = 1;
  /* the Chingford line's trains alone */
  for (const r of W.routes) if (r.n !== "chingford") r.trains = 0;
  const nothing = new Proxy(function () {}, { get: (o, k) => (k === Symbol.toPrimitive ? () => 0 : nothing), apply: () => nothing, set: () => true });
  const c = kit.CROSSINGS.find((q) => q.how === "level");
  const route = W.routes.find(r=>r.n==="chingford");
  const gate = route.p.slice(1).map((b,i)=>{
    const a=route.p[i],u=b[0]-a[0],v=b[1]-a[1],k=Math.max(0,Math.min(1,((c.x-a[0])*u+(c.y-a[1])*v)/(u*u+v*v||1)));
    return {gap:Math.hypot(c.x-a[0]-u*k,c.y-a[1]-v*k),along:route.cum[i]+Math.hypot(u,v)*k};
  }).sort((a,b)=>a.gap-b.gap)[0].along;
  const make = async (slim) => {
    const was = globalThis.document;
    globalThis.document = { createElement: () => ({ getContext: () => nothing }) };
    try {
      const fleet = await kit.trains({ W, scene: new T.Scene(), aniso: 1, night: { value: 0 }, liftAt: () => 0, heightOf: () => 0, turn: async () => {} });
      fleet.place(() => 1, () => 1, slim, slim);
      /* one frame: the trains go on, and then the arms. Says how far down they are and whether a carriage is on the road */
      const frame = (dt = 0.05, { calm = false, seen = true } = {}) => {
        if (!calm) fleet.drive(dt);
        fleet.place(() => 1, () => 1, slim, slim);
        kit.barriers(seen, seen && fleet.due(calm ? 0 : kit.barriersDown() === 1 ? kit.HOLD : kit.LEAD), dt, calm);
        const road = kit.halfRoad(c.kind, 20);
        const on = fleet.running.filter((v) => {
          const [x, y] = [c.x - v.x, c.y - v.z];
          return Math.abs(x * v.dx + y * v.dz) < v.long + road && Math.abs(x * v.dz - y * v.dx) < 1.2 * slim + road;
        });
        return { down: kit.barriersDown(), on: on.length > 0, /* how far along the way of the line the middle of the train is */
        along: fleet.running.reduce((sum, v) => sum + (v.x * c.line[0] + v.z * c.line[1]) / fleet.running.length, 0) };
      };
      return { fleet, frame };
    } finally {
      globalThis.document = was;
    }
  };
  return { kit, W, c, make, gate };
};
/* each time a train is on the road, as [first frame, last frame] */
const passes = (frames) => frames.reduce((out, f, i) => {
  if (f.on) out.at(-1)?.[1] === i - 1 ? (out.at(-1)[1] = i) : out.push([i, i]);
  return out;
}, []);

test("Highams Park's barriers are down before a train reaches the crossing, stay down to its last carriage, and rise after it", async () => {
  const { kit, make } = await crossingAt();
  for (const slim of [0.14, 0.25, 0.4]) {
    kit.barriers(false, false, 0);
    const { frame } = await make(slim);
    const frames = Array.from({ length: 10 * 420 }, () => frame(0.1));
    const met = passes(frames).filter(([a, b]) => a > 50 && b < frames.length - 50);
    assert.ok(met.length >= 3, `only ${met.length} trains came by at ${slim}`);
    for (const [a, b] of met) {
      for (let i = a; i <= b; i++) assert.equal(frames[i].down, 1, `not down with a train on it, at ${slim}, frame ${i}`);
      assert.ok(frames.slice(b + 1, b + 31).some((f) => f.down === 0), `still down 3 s after it, at ${slim}`);
      /* they swing, and do not jump */
      for (let i = a - 40; i < b + 30; i++) assert.ok(Math.abs(frames[i + 1].down - frames[i].down) < 0.09);
    }
    assert.ok(frames.filter((f) => f.down === 0).length > frames.length / 4, `hardly ever up, at ${slim}`);
    /* both ways along the line: a carriage's own way, along the track or against it */
    assert.equal(new Set(met.map(([a]) => Math.sign(frames[a + 3].along - frames[a].along))).size, 2, `one way only, at ${slim}`);
  }
});

test("the barriers fall for a real train from either side, and stay down while a second one is close behind", async () => {
  const { kit, W, make, gate } = await crossingAt();
  const r = W.routes.find((q) => q.n === "chingford");
  const trains = r.trains;
  r.trains = 2;
  try {
    for (const dir of [1, -1]) {
      kit.barriers(false, false, 0);
      const { fleet, frame } = await make(0.25);
      /* two real trains, one a little behind the other, and both far short of the crossing */
      const feed = (a, b) => fleet.steer([{ id: "a", line: "chingford", d: a, dir }, { id: "b", line: "chingford", d: b, dir }]);
      feed(gate - 30 * dir, gate - 36 * dir);
      for (let i = 0; i < 20 * 20; i++) frame();
      assert.equal(frame().down, 0, "down with both trains far off");
      feed(gate + 8 * dir, gate + 2 * dir);
      const frames = Array.from({ length: 20 * 30 }, () => frame());
      const met = passes(frames);
      assert.ok(met.length, "neither came over");
      for (const [a, b] of met) for (let i = a; i <= b; i++) assert.equal(frames[i].down, 1, `not down with a train on it, ${dir}`);
      for (let i = met[0][0]; i <= met.at(-1)[1]; i++) assert.equal(frames[i].down, 1, "they rose between two trains close together");
      assert.equal(frames.at(-1).down, 0, "still down after both");
    }
  } finally {
    r.trains = trains;
  }
});

test("the barriers stay up for a real train that stands short of the crossing, or moves to a place short of it, and fall for one on its way over", async () => {
  const { kit, W, make, gate } = await crossingAt();
  const r = W.routes.find((q) => q.n === "chingford");
  for (const dir of [1, -1]) {
    const { fleet } = await make(0.25);
    /* a real train at `from`, then said by its feed to be at `to` */
    const due = (from, to = from) => {
      fleet.steer([{ id: "a", line: r.n, d: from, dir }]);
      for (let i = 0; i < 100; i++) fleet.drive(0.1);
      fleet.steer([{ id: "a", line: r.n, d: to, dir }]);
      return fleet.due(kit.HOLD);
    };
    assert.equal(due(gate - 20 * dir), false, `due for one standing 20 short of it, ${dir}`);
    assert.equal(due(gate - 20 * dir, gate - 12 * dir), false, `due for one that will stop short of it, ${dir}`);
    assert.equal(due(gate - 24 * dir, gate + 8 * dir), true, `not due for one on its way over, ${dir}`);
    assert.equal(due(gate + 12 * dir, gate + 20 * dir), false, `due for one going away, ${dir}`);
  }
});

test("with reduced motion the barriers do not swing: they are down while a train is there, and up otherwise", async () => {
  const { kit, make, gate } = await crossingAt();
  kit.barriers(false, false, 0);
  const { fleet, frame } = await make(0.25);
  const seen = new Set();
  for (let d = 10; d < 45; d += 0.5) {
    fleet.steer([{ id: "a", line: "chingford", d, dir: 1 }]);
    for (let i = 0; i < 100; i++) fleet.drive(0.1);
    const { down, on } = frame(0.05, { calm: true });
    seen.add(down);
    if (on) assert.equal(down, 1, `not down with a train at ${d}`);
    if (Math.abs(d - gate) > 5) assert.equal(down, 0, `down with the train at ${d}`);
  }
  assert.deepEqual([...seen].sort(), [0, 1]);
});

test("out of sight nothing is worked out for the barriers, and they are found as they should be", async () => {
  const { kit, make, gate } = await crossingAt();
  const { fleet, frame } = await make(0.25);
  fleet.steer([{ id: "a", line: "chingford", d: gate, dir: 1 }]);
  for (let i = 0; i < 200; i++) fleet.drive(0.1);
  assert.equal(frame(0.05, { seen: false }).down, null);
  assert.equal(frame().down, 1);
});

test("a lowered barrier lies across its half of the road at about a car's height, and the one opposite all but meets it", async () => {
  const { kit, c, make } = await crossingAt();
  await make(0.2);
  const shape = kit.bridgeShape((await crossingAt()).W, [c]);
  shape.place(0.2, 0.2, 60, 0);
  const g = shape.walls;
  const [p, arm] = [g.attributes.position, g.attributes.arm];
  /* each point of an arm, up and across the road, as the material turns it: [how far from the road's middle, how high] */
  const { at, near } = kit.along(c);
  const points = [];
  for (let i = 0; i < g.drawRange.count; i++) {
    const [fx, fz, u, h] = [arm.getX(i), arm.getY(i), arm.getZ(i), arm.getW(i)];
    if (!fx && !fz) continue;
    const up = near(p.getX(i), p.getZ(i));
    const down = near(p.getX(i) + fx * (h - u), p.getZ(i) + fz * (h - u));
    points.push({ up, down, high: p.getY(i), low: p.getY(i) - h - u });
  }
  assert.ok(points.length > 0, "no arms");
  const half = kit.halfRoad(c.kind, 60);
  const arms = new Map();
  for (const q of points) {
    const key = `${Math.sign(q.up.a)},${Math.sign(q.up.q)}`;
    (arms.get(key) || arms.set(key, []).get(key)).push(q);
  }
  assert.equal(arms.size, 4, "one at each side of the road, each side of the line");
  for (const list of arms.values()) {
    const side = Math.sign(list[0].up.q);
    const spread = (values) => Math.max(...values) - Math.min(...values);
    assert.ok(spread(list.map((q) => q.up.q)) < 0.5 * spread(list.map((q) => q.high)), "up, it stands on end");
    const tip = Math.min(...list.map((q) => q.down.q * side));
    assert.ok(tip > -0.01 && tip < 0.02, `down, it ends ${tip} short of the road's middle`);
    assert.ok(Math.max(...list.map((q) => q.down.q * side)) > half, "and reaches from beyond the road's edge");
    const low = list.map((q) => q.low);
    assert.ok(Math.min(...low) > 0.15 && Math.max(...low) < 0.3, `at ${Math.min(...low)} to ${Math.max(...low)}`);
  }
});

// the road's hump over the railway (bridges.js): what a reader sees of it
const overRail = async () => {
  const bridges = await require("../scripts/build-places-map.js").engine("bridges.js");
  return { ...bridges, roads: bridges.CROSSINGS.filter((c) => c.how === "over" && c.kind < 4) };
};
// how high a bus stands as it goes along the road, at every 0.05 of it
const drive = ({ along, overBridge }, c, slim) => Array.from({ length: 241 }, (_, i) => {
  const [x, y] = along ? along(c).at((i - 120) * 0.05) : [c.x + c.dx * (i - 120) * 0.05, c.y + c.dy * (i - 120) * 0.05];
  return overBridge([c], x, y, slim, slim, 0);
});

test("a road's hump over the railway has no corner in it, from foot to crown to foot", async () => {
  const bridges = await overRail();
  for (const slim of [0.3, 0.45])
    for (const c of bridges.roads) {
      const slope = drive(bridges, c, slim).map((h, i, all) => (i ? Math.atan((h - all[i - 1]) / 0.05) : 0)).slice(1);
      const jump = Math.max(...slope.slice(1).map((v, i) => Math.abs(v - slope[i])));
      assert.ok(jump < (3 * Math.PI) / 180, `${c.town} ${c.name}: the slope jumps by ${((jump * 180) / Math.PI).toFixed(1)} degrees`);
    }
});

test("a train passes under a road's deck, roof and all", async () => {
  const bridges = await overRail();
  for (const slim of [0.3, 0.45])
    for (const c of bridges.roads) {
      const { span, low } = bridges.hump(c, slim, slim);
      /* the train's outer side is 0.87 of the way to the edge of the bed, and its roof 1.66 above the bed */
      for (let a = -0.87 * span; a <= 0.87 * span; a += 0.05) assert.ok(low(a) >= 0.12 + 1.66 * slim, `${c.town} ${c.name}: ${low(a).toFixed(2)} at ${a.toFixed(2)}`);
    }
});

test("no house or tree of a town stands on a road's bridge, and those beside it stay", async () => {
  const bridges = await overRail();
  const { without } = await require("../scripts/build-places-map.js").engine("plan.js");
  const c = bridges.roads.find((r) => r.town === "theydon-bois" && r.name === "Abridge Road");
  const [on, beside] = [bridges.along(c).at(1, 0), bridges.along(c).at(1, 0.3)];
  const list = { x: Float32Array.of(on[0], beside[0]), y: Float32Array.of(on[1], beside[1]), n: 2 };
  const plan = { homes: list, trees: { ...list }, shapes: [] };
  const left = without(plan, bridges.decksOn([[c.x - 9, c.y - 9], [c.x + 9, c.y - 9], [c.x + 9, c.y + 9], [c.x - 9, c.y + 9]]));
  assert.deepEqual([left.homes.n, left.trees.n], [1, 1]);
  assert.ok(Math.abs(left.homes.x[0] - beside[0]) < 1e-3, "the one beside the road stands yet");
});

test("a town's bridges cost it less than one house in a hundred, and Walthamstow fewer than 60", async () => {
  const bridges = await overRail();
  const { engine } = require("../scripts/build-places-map.js");
  const [{ without }, { buildWorld }, { banksOn }] = [await engine("plan.js"), await engine("world.js"), await engine("cutting.js")];
  const W = buildWorld();
  bridges.cuttings(W);
  for (const slug of slugs) {
    const plan = await read(served(slug));
    const town = W.towns.find((t) => t.slug === slug);
    /* every bridge near the town, its own and a neighbour's, and the banks of its cuttings */
    const left = without(plan, [...bridges.decksOn([[-1e4, -1e4], [1e4, -1e4], [1e4, 1e4], [-1e4, 1e4]]), ...(town ? banksOn(town) : [])]);
    const lost = plan.homes.n - left.homes.n;
    assert.ok(lost < plan.homes.n / 100 && (slug !== "walthamstow" || lost < 60), `${slug} loses ${lost} of ${plan.homes.n} houses`);
  }
});

// Each town's bridges, as their shape is made (bridges.js), with the line as large as from close to.
test("no bridge hangs over its town's edge, and a road's bridge lies on its road", async () => {
  const { engine } = require("../scripts/build-places-map.js");
  const [bridges, { buildWorld }] = [await engine("bridges.js"), await engine("world.js")];
  const W = buildWorld();
  bridges.cuttings(W);
  const out = [];
  let drawn = 0;
  for (const town of W.towns) {
    const ways = (await read(served(town.slug))).ways;
    const lines = (kind) => ways.filter((w) => w.kind === kind).map((w) => w.p || w.points);
    const mine = bridges.CROSSINGS.filter((c) => W.townOf([c.x, c.y]) === town);
    for (const [name, list, cuts] of [...mine.map((c) => [`${c.how} ${c.name || c.kind}`, [c], []]), ["cuttings", [mine[0]].filter(Boolean), town.cuts]]) {
      const shape = bridges.bridgeShape(W, list, cuts);
      if (!shape) continue;
      for (const [slim, ppu] of [[0.3, 60], [0.45, 20]]) {
        shape.place(slim, slim, ppu, 0);
        const half = list[0] && bridges.halfRoad(list[0].kind, ppu);
        const road = name.startsWith("over") && lines(list[0].kind);
        // (the same road may go on as the next kind of street a little way from the line, as Blackhorse Road does:
        // that counts only where it lies on the crossing's own line too)
        const next = road && [-1, 1].flatMap((step) => lines(list[0].kind + step));
        const own = road && Array.from({ length: list[0].way.length / 2 }, (_, i) => [list[0].way[2 * i], list[0].way[2 * i + 1]]);
        const near = (at, set) => set.some((line) => line.length > 1 && toLine(at, line) <= half + 0.2);
        let [edge, off] = [0, 0];
        for (const g of [shape.top, shape.walls]) {
          const p = g.attributes.position;
          for (let i = 0; p && i < g.drawRange.count; i++) {
            const at = [p.getX(i), p.getZ(i)];
            if (!inside(at, town.poly)) edge++;
            if (road && !near(at, road) && !(near(at, [own]) && near(at, next))) off++;
          }
        }
        if (road && shape.top.drawRange.count) drawn++;
        if (edge || off) out.push(`${town.slug} ${name} at ${slim}: ${edge} over the edge, ${off} off the road`);
      }
    }
  }
  assert.deepEqual(out, []);
  assert.ok(drawn >= 4, `only ${drawn} road bridges are left to see`);
});

// A footbridge is a slight thing: none on flat ground, where its stairs make a great block, and none on a road (bridges.js).
test("no footbridge stands on a road that goes over the line, and none where the line is not in a cutting", async () => {
  const { engine } = require("../scripts/build-places-map.js");
  const [bridges, { buildWorld }] = [await engine("bridges.js"), await engine("world.js")];
  const W = buildWorld();
  bridges.cuttings(W);
  const roads = bridges.CROSSINGS.filter((c) => c.kind < 6 && ["over", "level"].includes(c.how)).map((c) => ({ c, line: Array.from({ length: 101 }, (_, i) => bridges.along(c).at(i / 10 - 5)) }));
  const drawn = [];
  for (const c of bridges.CROSSINGS.filter((c) => c.how === "foot")) {
    const shape = bridges.bridgeShape(W, [c]);
    if (!shape) continue;
    shape.place(0.25, 0.25, 60, 0);
    const p = shape.walls.attributes.position;
    if (!shape.walls.drawRange.count) continue;
    drawn.push(c);
    assert.ok(c.deep >= 0.4, `${c.town} at ${c.x}: the line is only ${c.deep.toFixed(2)} down`);
    for (let i = 0; i < shape.walls.drawRange.count; i++)
      for (const road of roads)
        assert.ok(toLine([p.getX(i), p.getZ(i)], road.line) >= bridges.halfRoad(road.c.kind, 60), `${c.town} at ${c.x} stands on ${road.c.name}`);
  }
  assert.ok(drawn.length >= 3, `only ${drawn.length} footbridges are left`);
});

// Where there is no room for a ramp the road stays level and the train goes under it (bridges.js).
test("a road that goes over the railway a unit or more inside its town has a bridge, level enough, with the train hidden under it", async () => {
  const { engine } = require("../scripts/build-places-map.js");
  const [bridges, { buildWorld }, { distLine }] = [await engine("bridges.js"), await engine("world.js"), await engine("util.js")];
  const W = buildWorld();
  bridges.cuttings(W);
  const inside = bridges.CROSSINGS.filter((c) => {
    const town = W.townOf([c.x, c.y]);
    return c.how === "over" && town && distLine(c.x, c.y, town.poly, true) >= 1;
  });
  // but for those that would not read as one: a road that runs nearly along the line (Albert Road) or hardly goes on past
  // it, and one whose bridge would touch a larger road's
  assert.deepEqual(inside.filter((c) => c.none).map((c) => c.name || `${c.town} ${c.kind}`).sort(), ["Albert Road", "Northcote Road", "Palmerston Road", "Queens Road", "Shrubland Road", "The Viaduct", "Vernon Road", "Vestry Road", "theydon-bois 5"]);
  const flat = inside.filter((c) => c.flat && !c.none);
  assert.ok(flat.length >= 9, `only ${flat.length} flat bridges`);
  for (const c of flat) {
    const { at, ends } = bridges.along(c);
    const [from, to] = [at(-0.4), at(0.4)];
    const across = Math.abs((to[0] - from[0]) * c.line[1] - (to[1] - from[1]) * c.line[0]) / Math.hypot(to[0] - from[0], to[1] - from[1]);
    assert.ok(across >= Math.sin((35 * Math.PI) / 180), `${c.name}: runs along the line`);
    assert.ok(Math.min(...ends) >= 1.4, `${c.name}: its road stops short`);
  }
  // no two bridges touch
  const drawn = bridges.CROSSINGS.filter((c) => c.how === "over" && !c.none).map((c) => {
    const { at } = bridges.along(c),
      [back, on] = bridges.hump(c, 0.45, 0.45).ends.map((end) => Math.min(3, end));
    return { c, points: Array.from({ length: Math.floor((back + on) * 10) }, (_, i) => at(i / 10 - back)) };
  });
  for (const [i, a] of drawn.entries())
    for (const b of drawn.slice(i + 1)) {
      const room = bridges.halfRoad(a.c.kind, 20) + bridges.halfRoad(b.c.kind, 20);
      assert.ok(!a.points.some(([x, y]) => b.points.some(([u, v]) => Math.hypot(x - u, y - v) < room)), `${a.c.name} touches ${b.c.name}`);
    }
  for (const c of flat) {
    const { h } = bridges.hump(c, 0.45, 0.45);
    assert.ok(h(0) >= 0.06 && h(0) <= 0.2, `${c.name}: ${h(0)} high`);
    for (let a = -3.2; a < 3.2; a += 0.02) assert.ok(Math.abs(h(a + 0.01) - h(a - 0.01)) / 0.02 <= Math.tan((6 * Math.PI) / 180), `${c.name}: steeper than 6 degrees`);
  }
  // the train is cut away over all of each deck, and before it has sunk till its roof is no higher than the parapet (stations apart)
  for (const [slim, big] of [[0.2, 0.2], [0.45, 0.45]]) {
    const under = bridges.trainsUnder(slim, big, 0);
    assert.equal(under.length, flat.length);
    for (const [i, c] of flat.entries()) {
      const u = under[i];
      assert.ok(u.half >= bridges.halfRoad(c.kind, 20), `${c.name}: the clip is narrower than the road`);
      assert.ok(u.sink <= 0.6 && u.sink / u.reach <= Math.tan((8 * Math.PI) / 180), `${c.name}: the dip is too steep`);
      const roof = 0.12 + 1.66 * big - (c.deep || 0) * slim - u.sink;
      if (!u.station) assert.ok(roof <= bridges.hump(c, slim, big).h(0) + u.wall + 0.03, `${c.name}: the roof stands ${roof.toFixed(2)} high`);
    }
  }
});

// Phones must not pay for bridges nobody sees: a town's shapes are made again only when that shows (rails.js).
test("zooming shapes a bridge again only for a town in view, not on a map, and only for a change that is seen", async () => {
  const { engine } = require("../scripts/build-places-map.js");
  const [rails, bridges, { buildWorld }, T] = [await engine("rails.js"), await engine("bridges.js"), await engine("world.js"), await import("three")];
  const W = buildWorld();
  bridges.cuttings(W);
  W.carve = { value: 0.45 };
  // as much of a canvas as the railway's paintings need
  const nothing = new Proxy(function () {}, { get: (o, k) => (k === Symbol.toPrimitive ? () => 0 : nothing), apply: () => nothing, set: () => true });
  const was = globalThis.document;
  globalThis.document = { createElement: () => ({ getContext: () => nothing }) };
  try {
    const groups = W.towns.map(() => new T.Group());
    const kit = await rails.railway({ W, groups, links: new T.Group(), shift: (p) => p, depth: 1, aniso: 1, rnd: () => 0.5, lane: 0.6, turn: async () => {} });
    const town = W.towns.find((t) => t.slug === "walthamstow");
    await kit.lay(town);
    const [top, walls] = groups[town.i].children.slice(-2);
    const made = () => walls.geometry.attributes.position.version;
    let seen = true;
    const view = (slim, afar = 0) => kit.narrow(slim, afar, slim, 40, () => seen);
    kit.show(true);
    view(0.3);
    const first = made();
    seen = false;
    view(0.2);
    view(0.2);
    assert.equal(made(), first, "a town out of view was shaped again");
    seen = true;
    view(0.2);
    assert.ok(made() > first, "a town in view was not shaped");
    const shaped = made();
    view(0.201);
    assert.equal(made(), shaped, "shaped again for a change nobody sees");
    view(0.201);
    assert.ok(made() > shaped, "not exact once at rest");
    const rested = made();
    view(0.1, 1);
    view(0.1, 1);
    assert.equal(made(), rested, "shaped on a map");
    assert.ok(!walls.visible && !top.visible, "a bridge is drawn on a map");
  } finally {
    globalThis.document = was;
  }
});

// With reduced motion the view jumps from a raised town to the map: a train left sunk there is cut in two at every level crossing.
test("after a jump from a raised town to the map no train is left sunk at a level crossing", async () => {
  const { engine } = require("../scripts/build-places-map.js");
  const [both, { buildWorld }, T] = [await engine("export * from './rails.js'; export * from './bridges.js';"), await engine("world.js"), await import("three")];
  const W = buildWorld();
  both.cuttings(W);
  W.carve = { value: 0.45 };
  const nothing = new Proxy(function () {}, { get: (o, k) => (k === Symbol.toPrimitive ? () => 0 : nothing), apply: () => nothing, set: () => true });
  const was = globalThis.document;
  globalThis.document = { createElement: () => ({ getContext: () => nothing }) };
  try {
    const kit = await both.railway({ W, groups: W.towns.map(() => new T.Group()), links: new T.Group(), shift: (p) => p, depth: 1, aniso: 1, rnd: () => 0.5, lane: 0.6, turn: async () => {} });
    // what the carriages' shader is told (bridges.js)
    const train = {};
    both.goUnder([train]);
    const shader = { uniforms: {}, vertexShader: "", fragmentShader: "" };
    train.onBeforeCompile(shader);
    // (those with a line's way are level bridges; the rest of the list is unused)
    const under = () => shader.uniforms.lines.value.filter((line) => (line.x || line.y) && (line.z > 0 || line.w > 0)).length;
    kit.show(true);
    kit.narrow(0.3, 0, 0.3, 40, () => true);
    assert.ok(under() > 0, "no train goes under any level crossing of a raised town");
    kit.narrow(0.3, 1, 0.3, 40, () => true);
    assert.equal(under(), 0);
  } finally {
    globalThis.document = was;
  }
});

// A cutting is a hole in its town's turf (cutting.js, land.js). One that reaches over the outline or into another tears the ground.
test("every cutting lies whole inside its town, apart from the others, and closed on a map it leaves the turf as it was", async () => {
  const { engine } = require("../scripts/build-places-map.js");
  const [bridges, { buildWorld }, { mouth }, { inPoly }, { land }] = [await engine("bridges.js"), await engine("world.js"), await engine("cutting.js"), await engine("util.js"), await engine("land.js")];
  const W = buildWorld();
  bridges.cuttings(W);
  const turn = (a, b, c) => Math.sign((b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x));
  const cross = ([p, q], [r, s]) => turn(p, q, r) * turn(p, q, s) < 0 && turn(r, s, p) * turn(r, s, q) < 0;
  // the area of the turf with its holes closed, as the shader closes them on a map (scenery.js)
  const turf = async (town) => {
    const g = await land(town, async () => {});
    const [p, hole, lid] = [g.attributes.position, g.attributes.hole, g.groups[0]];
    let sum = 0;
    for (let i = lid.start; i < lid.start + lid.count; i += 3) {
      if (![0, 1, 2].every((k) => p.getY(i + k) > -0.001)) continue;
      const [a, b, c] = [0, 1, 2].map((k) => [p.getX(i + k) - hole.getX(i + k), p.getZ(i + k) - hole.getY(i + k)]);
      sum += ((c[0] - a[0]) * (b[1] - a[1]) - (b[0] - a[0]) * (c[1] - a[1])) / 2;
    }
    return sum;
  };
  const cut = W.towns.filter((t) => t.cuts.length);
  assert.ok(cut.length >= 3);
  for (const t of cut) {
    const holes = t.cuts.map(mouth);
    const sides = holes.flatMap((h, hole) => h.map((q, i) => ({ hole, i, n: h.length, ends: [q, h[(i + 1) % h.length]] })));
    for (const h of holes) for (const q of h) assert.ok(inPoly(q.x, q.z, t.poly), `${t.slug}: a cutting reaches over the edge`);
    for (const [j, a] of sides.entries())
      for (const b of sides.slice(j + 1))
        if (a.hole !== b.hole || (b.i > a.i + 1 && !(a.i === 0 && b.i === b.n - 1))) assert.ok(!cross(a.ends, b.ends), `${t.slug}: cuttings cross`);
    const was = t.cuts;
    const open = await turf(t);
    t.cuts = [];
    const plain = await turf(t);
    t.cuts = was;
    assert.ok(Math.abs(open - plain) < plain * 1e-4, `${t.slug}: ${open} of turf where there is ${plain}`);
  }
});

// The line goes down only for a bridge that is drawn, and wherever it goes down the ground opens above it, with a floor.
test("no railway goes down under closed ground, and no cutting is without its floor or its bridge", async () => {
  const { engine } = require("../scripts/build-places-map.js");
  const [bridges, { buildWorld }] = [await engine("bridges.js"), await engine("world.js")];
  const W = buildWorld();
  bridges.cuttings(W);
  const hidden = [];
  for (const r of W.routes)
    for (let d = r.under; r.cut && d <= r.len; d += 0.2) {
      const p = W.where(r, d),
        town = W.townOf(p);
      if (town && r.cut(d) > 0.15 && !town.cuts.some((pts) => pts.some(([x, y]) => Math.hypot(x - p[0], y - p[1]) < 1.2))) hidden.push(town.slug);
    }
  assert.deepEqual([...new Set(hidden)], [], "the line is under the turf");
  for (const t of W.towns.filter((t) => t.cuts.length)) assert.ok(bridges.bridgeShape(W, [], t.cuts)?.walls.drawRange.count, `${t.slug}: a cutting has no floor`);
  // a road whose bridge there is no room for gets no cutting either
  const road = bridges.CROSSINGS.find((c) => c.name === "Simmons Lane" && c.how === "over");
  const way = road.way;
  road.way = [road.x - road.dx * 0.3, road.y - road.dy * 0.3, road.x + road.dx * 0.3, road.y + road.dy * 0.3];
  try {
    const other = buildWorld();
    const moved = { ...road };
    bridges.CROSSINGS.splice(bridges.CROSSINGS.indexOf(road), 1, moved);
    bridges.cuttings(other);
    bridges.CROSSINGS.splice(bridges.CROSSINGS.indexOf(moved), 1, road);
    assert.ok(moved.none, "there is still a bridge");
    assert.ok(!other.routes.some((r) => (r.dips || []).some((m) => m.c === moved)), "a cutting without its bridge");
  } finally {
    road.way = way;
  }
});

/* The owner: a pond must not go over a road. Ponds are at their real size, so what a town has lies beside them */
/* a point can only be in a pond whose box it is in, so each square of a unit knows the ponds whose boxes reach it: some two million
   points are asked about */
const SQUARES = new Map();
for (const v of WATER) {
  const [xs, ys] = [v.o.map((q) => q[0]), v.o.map((q) => q[1])];
  for (let i = Math.floor(Math.min(...xs)); i <= Math.floor(Math.max(...xs)); i++)
    for (let j = Math.floor(Math.min(...ys)); j <= Math.floor(Math.max(...ys)); j++) (SQUARES.get(`${i},${j}`) || SQUARES.set(`${i},${j}`, []).get(`${i},${j}`)).push(v);
}
const inWater = ([x, y], deep = 0.03) => SQUARES.get(`${Math.floor(x)},${Math.floor(y)}`)?.find((v) => inside([x, y], v.o) && !v.h.some((h) => inside([x, y], h)) && toLine([x, y], v.o) > deep);
/* footpaths that do cross the water or run along its very edge: a dam, a causeway or a walk on the bank */
const CROSSINGS = ["Banbury Reservoir", "Connaught Water", "Earl's Path Pond", "Golding's Hill Pond", "High Maynard Reservoir", "Lockwood Reservoir", "Waltham Abbey Gardens Moat", null];
const along = (p, on) => p.slice(1).some((b, k) => {
  const a = p[k], n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.02) || 1;
  return Array.from({ length: n + 1 }, (_, j) => [a[0] + ((b[0] - a[0]) * j) / n, a[1] + ((b[1] - a[1]) * j) / n]).some(on);
});

test("no road or railway runs through a pond, and no house or tree stands in one, in any town", async () => {
  const wrong = [], paths = new Set();
  const { map } = await sources();
  for (const r of map.routes) {
    const p = Array.from({ length: r.p.length / 2 }, (_, k) => [r.p[2 * k], r.p[2 * k + 1]]);
    along(p, (q) => inWater(q) && wrong.push(`railway ${r.n} in ${inWater(q).n}`));
  }
  for (const slug of slugs) {
    const plan = await read(served(slug));
    for (const w of plan.ways) {
      if (w.kind === WAYS.stream) continue;
      along(w.p, (q) => {
        const pond = inWater(q);
        if (pond && w.kind === WAYS.path) paths.add(pond.n);
        else if (pond) wrong.push(`${slug}: a road in ${pond.n} at ${q.map((v) => v.toFixed(2))}`);
        return !!pond;
      });
    }
    for (let i = 0; i < plan.trees.n; i++) if (inWater([plan.trees.x[i], plan.trees.y[i]], 0.015)) wrong.push(`${slug}: a tree in water at ${plan.trees.x[i]}, ${plan.trees.y[i]}`);
    /* one house, at the edge of a small pond in Walthamstow, is where OpenStreetMap has both */
    for (let i = 0; i < plan.homes.n; i++) if (inWater([plan.homes.x[i], plan.homes.y[i]]) && Math.hypot(plan.homes.x[i] + 45.05, plan.homes.y[i] - 76.66) > 0.3) wrong.push(`${slug}: a house in water at ${plan.homes.x[i]}, ${plan.homes.y[i]}`);
  }
  assert.deepEqual(wrong.slice(0, 8), [], `${wrong.length} in water`);
  assert.deepEqual([...paths].filter((n) => !CROSSINGS.includes(n)), []);
});

/* lines, each as wide as it is, to ask what is within one: a line's piece is known in every square of a unit that it reaches */
const soaking = (lines) => {
  const squares = new Map();
  for (const { p, half } of lines)
    p.slice(1).forEach((b, k) => {
      const a = p[k];
      for (let i = Math.floor(Math.min(a[0], b[0]) - half); i <= Math.floor(Math.max(a[0], b[0]) + half); i++)
        for (let j = Math.floor(Math.min(a[1], b[1]) - half); j <= Math.floor(Math.max(a[1], b[1]) + half); j++) (squares.get(`${i},${j}`) || squares.set(`${i},${j}`, []).get(`${i},${j}`)).push({ p: [a, b], half });
    });
  return (q) => !!squares.get(`${Math.floor(q[0])},${Math.floor(q[1])}`)?.some((o) => toLine(q, o.p) < o.half);
};

test("no tree stands in a pond, a river or a stream as it is drawn, in any town, from far off or from close to", async (t) => {
  const { engine } = require("../scripts/build-places-map.js");
  const [{ buildWorld }, { unpack }, { thicken }, { WIDE }] = await Promise.all(["world.js", "detail.js", "thicket.js", "stature.js"].map(engine));
  const W = buildWorld();
  const inRiver = soaking(JSON.parse(fs.readFileSync(path.join(ROOT, "places-map/data/rivers.json"), "utf8")).map((r) => ({ p: r.p, half: r.w / 2 })));
  for (const slug of slugs) {
    /* the file's trees, and with them those that come up between a wood's from close to (thicket.js) */
    const at = W.towns.find((o) => o.slug === slug);
    const plan = await thicken(unpack(Uint8Array.from(served(slug)).buffer), at.poly, async () => {}, W.inWater);
    /* a stream from close to, with the 0.03 of bank that is painted round it (streets.js) */
    const inStream = soaking(plan.ways.filter((w) => w.kind === WAYS.stream).map((w) => ({ p: w.p, half: (WIDE[WAYS.stream] + 0.03) / 2 })));
    const wet = [];
    for (let i = 0; i < plan.trees.n; i++) {
      const q = [plan.trees.x[i], plan.trees.y[i]];
      const where = inWater(q, 0) ? "pond" : inRiver(q) ? "river" : inStream(q) && "stream";
      if (where) wet.push(`${where} at ${q.map((v) => v.toFixed(3))}`);
    }
    /* and the large trees that stand for the woods before a town's own file has come */
    for (const { x, y } of at.wood) if (inWater([x, y], 0) || inRiver([x, y])) wet.push(`far off at ${x.toFixed(3)},${y.toFixed(3)}`);
    t.diagnostic(`${slug}: ${plan.trees.n} trees, ${at.wood.length} from far off`);
    assert.deepEqual(wet.slice(0, 6), [], `${slug}: ${wet.length} trees in water`);
  }
});

test("where a road as it is drawn reaches a pond, the road is above the water", async () => {
  const { engine } = require("../scripts/build-places-map.js");
  const { ground } = await engine("ground.js");
  const pond = WATER.reduce((a, b) => (b.r > a.r ? b : a));
  const xs = pond.o.map((q) => q[0]), ys = pond.o.map((q) => q[1]);
  const [x0, y0, x1, y1] = [Math.min(...xs) - 1, Math.min(...ys) - 1, Math.max(...xs) + 1, Math.max(...ys) + 1];
  /* a road along the whole of its north side */
  const road = { kind: WAYS.residential, p: [[x0, y0 + 1], [x1, y0 + 1]], box: [x0, y0 + 1, x1, y0 + 1] };
  const t = { i: 0, poly: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], box: [x0, y0, x1, y1], beside: [-1, -1, -1, -1], plan: { homes: { n: 0, x: [], y: [] }, trees: { n: 0 }, shapes: [], areas: [], ways: [road] } };
  const done = [];
  let points = [];
  const pen = { beginPath: () => { points = []; }, moveTo: (...p) => points.push(p), lineTo: (...p) => points.push(p), stroke: () => done.push({ road: points.some((q) => q[0] === x0 && q[1] === y0 + 1) }), fill: () => done.push({ water: pen.fillStyle === "#4f9ab4" }), createLinearGradient: () => ({ addColorStop() {} }), createPattern: () => null };
  const canvas = () => ({ getContext: () => new Proxy(pen, { get: (own, key) => own[key] ?? (() => {}), set: (own, key, value) => { own[key] = value; return true; } }) });
  globalThis.document = { createElement: canvas };
  try {
    await ground({ towns: [t], rivers: [], routes: [], forest: [] }, { area: t.box, scale: 100, ppu: 100, brush: { forest: [], strewn: [] }, turn: async () => {}, deepest: 1e9, only: t }, () => {});
  } finally {
    delete globalThis.document;
  }
  const [water, above] = [done.findLastIndex((d) => d.water), done.findLastIndex((d) => d.road)];
  assert.ok(water >= 0 && above > water, `the last water is drawn at ${water}, the road at ${above}`);
});

test("Wanstead has its streets, houses and trees over the Central line's tunnel, and no cutting or platform there", async () => {
  const { engine } = require("../scripts/build-places-map.js");
  const [{ shapes }, { cuttings }] = [await engine("shapes.js"), await engine("bridges.js")];
  const W = shapes();
  cuttings(W);
  /* the tunnel as OpenStreetMap has it, past Wanstead station and Redbridge */
  const tunnel = [[0.0188, 51.5726], [0.0239, 51.5741], [0.0286, 51.5756], [0.0394, 51.5766]].map(([lon, lat]) => xy(lon, lat));
  const wanstead = await read(served("wanstead"));
  const over = (list) => Array.from({ length: list.n }, (_, i) => toLine([list.x[i], list.y[i]], tunnel)).filter((d) => d < 0.12).length;
  assert.ok(over(wanstead.trees) + over(wanstead.homes) > 20, `${over(wanstead.homes)} houses and ${over(wanstead.trees)} trees stand over the tunnel`);
  const land = (name) => W.towns.find((t) => t.slug === name);
  assert.deepEqual(land("wanstead").cuts, []);
  const branch = W.routes.find((r) => r.n === "wanstead");
  const station = W.stations.find((s) => s.n === "Wanstead");
  assert.ok(station && branch.stops.includes(station.dist.wanstead), "the station is still there, and its trains still call");
  assert.ok(station.dist.wanstead < branch.under, "under the ground: no platforms or rails");
  const mouth = W.where(branch, branch.under);
  assert.equal(W.townOf(mouth).slug, "leytonstone");
  assert.ok(branch.up.every((p) => W.townOf(p)?.slug !== "wanstead"), "no line over the ground in Wanstead");
  /* the line goes down to the mouth */
  assert.ok(branch.cut(branch.under) > 1 && branch.cut(branch.under + 4) === 0);
  assert.ok(land("leytonstone").cuts.length > 0);
});

test("the trees of a known row stand whatever is built large beside them", async () => {
  const { without } = await import("../places-map/src/plan.js");
  const two = (more) => ({ n: 2, x: Float32Array.of(0, 0), y: Float32Array.of(0, 0), ...more });
  const plan = { homes: { n: 0, x: new Float32Array(0), y: new Float32Array(0) }, trees: two({ row: Uint8Array.of(1, 0) }), shapes: [] };
  const { trees } = without(plan, [{ at: () => true, foot: [0, 0] }]);
  assert.deepEqual([trees.n, [...trees.row]], [1, [1]]);
});

test("Theydon Bois has both its separate real footbridge structures with an open train span", async () => {
  const { engine } = require("../scripts/build-places-map.js");
  const [bridges, station, { buildWorld }, { BED }, { inPoly }] = await Promise.all(
    ["bridges.js","station-footbridges.js","world.js","constants.js","util.js"].map(engine));
  const W = buildWorld();
  bridges.cuttings(W);
  const actual = bridges.CROSSINGS.filter(c => station.stationFootbridge(c));
  assert.equal(actual.length, 2);
  assert.deepEqual(actual.map(c => station.stationFootbridge(c).osmWay).sort((a,b)=>a-b), [23326290,571670852]);
  const roads = bridges.CROSSINGS.filter(c=>c.town==="theydon-bois" && c.how==="over" && !c.none).map(road=>({road,line:Array.from({length:101},(_,k)=>bridges.along(road).at(k/10-5))}));
  for (const c of actual) {
    const src = station.stationFootbridge(c);
    assert.ok(!c.none, `${src.id} is no longer suppressed by the default bridge stairs`);
    assert.equal(c.town, "theydon-bois");
    assert.ok(Math.hypot(xy(src.lon,src.lat)[0]-c.x,xy(src.lon,src.lat)[1]-c.y)<.07);
    const town=W.townOf([c.x,c.y]);
    for (const slim of [.25,.13,.058]) {
      const shape=bridges.bridgeShape(W,[c]);
      shape.place(slim,slim,60,0);
      const p=shape.walls.attributes.position, colors=shape.walls.attributes.color;
      assert.ok(shape.walls.drawRange.count>1000, `${src.id} has framed mesh, not a generic wall`);
      assert.ok(colors.count>=shape.walls.drawRange.count);
      const dims=station.stationBridgeDimensions(src.kind,{slim,big:slim,deep:c.deep,open:slim,bed:BED,roof:1.66});
      assert.ok(dims.deck-dims.thick > dims.rail+BED+1.66*slim, "underside clears train roof");
      for(let i=0;i<shape.walls.drawRange.count;i++){
        const q=[p.getX(i),p.getZ(i)];
        assert.ok(inPoly(...q,town.poly));
        for (const {road,line} of roads) {
          assert.ok(toLine(q,line)>=bridges.halfRoad(road.kind,60), "no stair lies on Abridge Road");
        }
      }
      const faces=station.stationBridgeFaces(src.kind,dims);
      const direction=src.kind==="public"?-1:1;
      const outer=faces.flatMap(f=>f.pts).filter(q=>Math.abs(q[0])>dims.over-dims.width*.6);
      assert.ok(outer.some(p=>p[1]*direction>dims.w+dims.run*.8), "real staircase descends the documented direction");
      assert.ok(Math.max(...outer.map(p=>-p[1]*direction))<dims.w+dims.run*.25, "no opposite generic stair");
    }
  }
});

test("Theydon station stays its measured width, on the correct side of the real platform bridge", async () => {
  const { engine } = require("../scripts/build-places-map.js");
  const [{buildWorld}, bridges, station, platforms, {adjust,parse,seat}, frontage, stature, {xy,inPoly}] = await Promise.all(
    ["world.js","bridges.js","station-footbridges.js","platforms.js","buildings.js","frontage.js","stature.js","util.js"].map(engine));
  const W=buildWorld();
  bridges.cuttings(W);
  adjust(W, parse(require("../data/places-map/buildings.json")));
  for(const m of W.locals)seat(W,m);
  const m=W.locals.find(m=>m.id==="station-theydon-bois");
  assert.equal(m.realWidthMetres,19.5);
  assert.equal(m.fixedRealWidth,true);
  assert.deepEqual([m.x,m.y],[0.103165,51.671759],"the existing Nearby pin did not move");
  const sites=platforms.sites(W).filter(s=>s.id===m.id);
  assert.equal(sites.length,2);
  const centre=xy(...station.THEYDON_PLATFORM_CENTRE);
  for(const s of sites)assert.ok(Math.hypot(...s.at.map((v,i)=>v-centre[i]))<.03);
  const c=bridges.CROSSINGS.find(c=>station.stationFootbridge(c)?.kind==="lattice");
  for(const z of [7,12,20,40]){
    const slim=stature.line(z,.4,1,.3),big=stature.train(z,.4,1);
    const size=frontage.tallAt(m,z),shape=m.outline.shape;
    assert.ok(Math.abs(size*shape.wide*111.2-19.5)<.05);
    const at=m.hold?m.p.map((v,k)=>v+m.hold.by[k]*(size-m.hold.at)):m.p;
    const heading=(shape.heading-(m.spin||0))*Math.PI/180;
    const [co,si]=[Math.cos(heading),Math.sin(heading)];
    const dims=station.stationBridgeDimensions("lattice",{slim,big,deep:c.deep,open:slim});
    // Each real stair foot lands on the corresponding painted platform.
    const siteRings=sites.map(s=>{
      const row=(d)=>Array.from({length:17},(_,i)=>platforms.drawn(s,(i/16-.5)*s.shape.long,d,slim));
      return [...row(platforms.LIP),...row(2.03).reverse()];
    });
    for(const sign of [-1,1]){
      const a=sign*dims.over,q=dims.w+dims.run;
      const foot=[c.x+c.dx*a-c.dy*q,c.y+c.dy*a+c.dx*q];
      assert.ok(siteRings.some(r=>inPoly(...foot,r)),"bridge stair lands on its platform");
    }
    const faces=station.stationBridgeFaces("lattice",dims);
    for(const f of faces)for(const [a,q,h] of f.pts){
      const x=c.x+c.dx*a-c.dy*q-at[0],y=c.y+c.dy*a+c.dx*q-at[1];
      assert.ok(!(Math.abs(x*co-y*si)<shape.wide*size/2-.003&&Math.abs(x*si+y*co)<shape.deep*size/2-.003&&h>0&&h<shape.high*size), "station no longer covers the bridge's ironwork");
    }
  }
});


test("a visible station crossing is refreshed even when the town fails the coarse sight test", async () => {
  const { engine } = require("../scripts/build-places-map.js");
  const [rails, bridges, station, {buildWorld}] = await Promise.all(["rails.js","bridges.js","station-footbridges.js","world.js"].map(engine));
  const W = buildWorld();
  bridges.cuttings(W);
  const actual = bridges.CROSSINGS.filter(c => station.stationFootbridge(c));
  assert.equal(actual.length, 2);
  const town=W.townOf([actual[0].x,actual[0].y]);
  const seen=(t,x,y)=>t===town && Math.hypot(x-actual[1].x,y-actual[1].y)<.1;
  assert.ok(rails.bridgeInSight(town,actual,()=>false,seen));
  assert.ok(!rails.bridgeInSight(town,actual.map(c=>({...c,none:true})),()=>false,seen));
  assert.ok(!rails.bridgeInSight(town,actual,()=>false,()=>false));
  assert.ok(rails.bridgeInSight(town,actual,()=>true,()=>false));
});

test("the eight Waltham Abbey public architectural models have real 3D volume and unique Nearby identities", async () => {
  const { engine } = require("../scripts/build-places-map.js");
  const [{ buildWorld }, { LOCALS }] = await Promise.all(["world.js", "monuments.js"].map(engine));
  const W = buildWorld();
  const shapes=JSON.parse(fs.readFileSync(path.join(ROOT,"places-map/data/shapes.json")));
  const food=JSON.parse(fs.readFileSync(path.join(ROOT,"data/local-landmarks-food.geojson"))).features;
  const historic=JSON.parse(fs.readFileSync(path.join(ROOT,"data/local-landmarks-historic.geojson"))).features;
  const ids={
    "pub-welsh-harp":"manual/welsh-harp",
    "pub-queens-arms-waltham-abbey":"manual/the-queens-arms",
    "pub-sun-inn-waltham-abbey":"manual/the-sun-inn",
    "pub-crown-waltham-abbey":"manual/the-crown",
    "pub-angel-waltham-abbey":"manual/the-angel",
    "pub-sultan-waltham-abbey":"manual/the-sultan",
    "historic-waltham-abbey-town-hall":"way/541373925",
    "historic-waltham-abbey-war-memorial":"manual/waltham-abbey-war-memorial"
  };
  for (const [id,source] of Object.entries(ids)) {
    const m=LOCALS.find(x=>x.id===id),shape=shapes[id];
    assert.ok(m && shape, id);
    assert.equal(m.t,"waltham-abbey");
    assert.ok(W.townOf(xy(m.x,m.y))?.slug==="waltham-abbey",id);
    assert.equal([...food,...historic].filter(x=>x.id===source).length,1,id+" must link to precisely one existing or new public place");
    assert.ok(shape.faces.length>=30 && shape.deep>.2 && shape.wide>.5,id+" is a solid, not a board");
    for (const f of shape.faces) for(let i=1;i<f.length;i+=5) {
      assert.ok(f[i+1]>=0 && f[i+1]<=1.001 && f[i+3]>=0 && f[i+3]<=1 && f[i+4]>=0 && f[i+4]<=1,id);
    }
    for(const view of ["front","side","back"]){
      const pic=fs.readFileSync(path.join(ROOT,`assets/towns/landmarks/${id}-${view}.png`));
      assert.equal(pic.readUInt32BE(16),512);
      assert.equal(pic.readUInt32BE(20),512);
      assert.equal(pic[25],6,"RGBA");
    }
  }
  assert.ok(historic.find(x=>x.id==="manual/waltham-abbey-war-memorial").properties.description.includes("precise wall position is unverified"));
  assert.equal(historic.find(x=>x.id==="way/541373925").properties.era.year,1904);
});

// The reader zooming in on a town waits for this on the main thread, also with its file cached: a Set entry for every step along every
// street took most of the time of planting its woods, several hundred thousand of them for one town.
test("planting a town's close woods and groves does not build a hash entry for every step of its streets, so a zoom in is not held up", async () => {
  const { engine } = require("../scripts/build-places-map.js");
  const [{ buildWorld }, { unpack }, { thicken }, { groveScales }] = await Promise.all(["world.js", "detail.js", "thicket.js", "groves.js"].map(engine));
  const W = buildWorld();
  const at = W.towns.find((o) => o.slug === "loughton");
  const file = unpack(Uint8Array.from(served("loughton")).buffer);
  const add = Set.prototype.add;
  let added = 0;
  Set.prototype.add = function (value) {
    added += 1;
    return add.call(this, value);
  };
  let plan;
  try {
    plan = await thicken(file, at.poly, async () => {}, W.inWater);
    groveScales(plan, W.inWater);
  } finally {
    Set.prototype.add = add;
  }
  assert.ok(plan.trees.n > file.trees.n, "the woods still have their close trees");
  assert.ok(added < 100000, `${added} Set entries for one town`);
});
