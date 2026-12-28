"use strict";
// The historic drinking fountains on the 3D Places map (places-map/src/fountains.js): modelled in code, not painted.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const { engine, allShapes } = require("../scripts/build-places-map.js");
const read = (file) => fs.readFileSync(path.join(ROOT, file));
const METRE = 1 / 111.2;
const IDS = ["fountain-chingford", "fountain-epping", "fountain-fry", "fountain-leytonstone", "fountain-loughton", "fountain-snaresbrook", "fountain-wanstead"];

// Every raised town's buildings where they stand, the owner's moves taken in.
async function raised() {
  const [{ buildWorld }, { adjust, parse, seat }] = [await engine("world.js"), await engine("buildings.js")];
  const W = buildWorld();
  const own = parse(JSON.parse(read("data/places-map/buildings.json")));
  adjust(W, own);
  for (const m of W.locals) seat(W, m);
  return { W, own, fountains: W.locals.filter((m) => m.fountain).sort((a, b) => a.id.localeCompare(b.id)) };
}

test("each of the seven drinking fountains stands on its town's land, at its marked place", async () => {
  const { W, own, fountains } = await raised();
  const [{ xy, inPoly }] = [await engine("util.js")];
  assert.deepEqual(fountains.map((m) => m.id), IDS);
  assert.deepEqual(W.marks.filter((m) => m.fountain), [], "none is part of the whole forest");
  for (const m of fountains) {
    const [x, y] = xy(m.x, m.y);
    const { east = 0, north = 0 } = own.get(m.id);
    const off = Math.hypot(m.p[0] - x - east * METRE, m.p[1] - y + north * METRE) / METRE;
    assert.ok(off <= 15, `${m.id} is ${off.toFixed(0)} m from its place: npm run settle:places-map`);
    assert.ok(inPoly(...m.p, m.town.poly), `${m.id} is off its town's land`);
  }
});

test("no drinking fountain stands in a road, as it is painted from close to", async () => {
  const { fountains } = await raised();
  const [{ roads }, { distLine }, { kerb }] = [await engine("heading.js"), await engine("util.js"), await engine("stature.js")];
  const ways = roads(IDS, (slug) => read(`data/places-map/towns/${slug}.bin`), 3);
  const on = fountains.filter((m) => ways[m.id].some(([kind, ax, ay, bx, by]) => kind <= 4 && distLine(...m.p, [[ax, ay], [bx, by]], true) < kerb(60, kind)));
  assert.deepEqual(on.map((m) => m.id), []);
});

test("a drinking fountain is drawn lower than every pub of its town, with the town in view and from close to, and large enough to be seen", async () => {
  const { W, fountains } = await raised();
  const [frontage, { SIZES, SHAPE_SIZE }] = [await engine("frontage.js"), await engine("stature.js")];
  const shapes = await allShapes();
  // The low ones of Chingford, left out by name: a fountain lower than these would be too small to make out. The United
  // Services Club is a single-storey hall (its shape's `size`, 0.45). The other four are drawn at 42 to 45% of their size,
  // to fit where they stand (scripts/settle-places-map.js).
  const LOW = ["pub-united-services-chingford-club", "pub-larkshall", "pub-rusty-bike", "pub-the-stag-and-lantern", "pub-county-arms",
    // and the Robin Hood, drawn at half size on its own spot beside a road painted wide over it
    "restaurant-robin-hood",
    // and three long, low libraries drawn at half size or so to fit
    "library-hale-end", "library-leytonstone",
    "historic-wanstead-library",
    // and The Warren, a long house drawn at half size to fit
    "historic-the-warren",
    // and Epping's Garnon Bushes, a low pub
    "pub-garnon-bushes"];
  // How tall each is drawn with its town in view, and from close to (its own `zoomedOut` and `closeUp`, stature.js): a flat
  // painting as tall as its size, a 3D shape by its own measures, as shaped.js `pose` draws it.
  const drawn = (m) => {
    const { zoomedOut, closeUp } = m.sizes || SIZES;
    const shape = !m.flat && shapes[m.id];
    const far = (frontage.townSize(m, m.scale) / SHAPE_SIZE) * (shape ? (shape.size ?? SHAPE_SIZE) * shape.high : 1);
    return [far, (far * closeUp) / zoomedOut];
  };
  for (const m of fountains) {
    const pubs = W.locals.filter((o) => o.town === m.town && o.k === "pub" && !LOW.includes(o.id));
    assert.ok(pubs.length, m.town.slug);
    for (const pub of pubs) drawn(m).forEach((mine, i) => assert.ok(mine < drawn(pub)[i], `${m.id} ${mine.toFixed(3)}, ${pub.id} ${drawn(pub)[i].toFixed(3)}`));
    assert.ok(drawn(m)[0] >= 0.55, `${m.id}: ${drawn(m)[0].toFixed(3)}`);
  }
});

test("each drinking fountain is a solid that stands on the ground, with its measures taken from it", async () => {
  const { FOUNTAINS, mesh } = await engine("fountains.js");
  const shapes = await allShapes();
  for (const { id, model } of FOUNTAINS) {
    const { at, colour, wide, deep } = mesh(model);
    assert.equal(at.length, colour.length, id);
    assert.equal(at.length % 9, 0, `${id}: whole triangles`);
    assert.ok(at.every(Number.isFinite), id);
    const heights = at.filter((_, i) => i % 3 === 1);
    assert.equal(Math.min(...heights), 0, `${id} stands on the ground`);
    assert.ok(Math.max(...heights) <= 1.02, id);
    assert.ok(wide > 0.2 && deep > 0.2, `${id} has a front and sides: ${wide} by ${deep}`);
    assert.ok(Math.abs(shapes[id].wide - wide) < 0.001, id);
  }
});
