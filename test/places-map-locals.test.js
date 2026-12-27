// The pubs and churches of a town that stands by itself (places-map/src/locals.js): none of them hangs over its land's edge.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const webpSize = require("../scripts/lib/webp-size.js");
const { engine } = require("../scripts/build-places-map.js");

const ROOT = path.join(__dirname, "..");
/* drawn with its town in view at this much of its height (stature.js `landmark`, map.js TOWN_POP), a shape at this much of that (shaped.js) */
const RAISED = 0.34 * 1.12 * 1.22;
const SHAPE = 0.82;

/* every few metres round a box of `wide` by `deep` about `at`, turned by `turn` */
function round([x, y], wide, deep, turn) {
  const [co, si] = [Math.cos(turn), Math.sin(turn)];
  const out = [];
  for (let i = 0; i <= 20; i++) {
    const k = i / 20 - 0.5;
    for (const [a, b] of [[k * wide, -deep / 2], [k * wide, deep / 2], [-wide / 2, k * deep], [wide / 2, k * deep]]) out.push([x + a * co + b * si, y + b * co - a * si]);
  }
  return out;
}

test("in a town that stands by itself no pub or church hangs over the edge of its land, from far or from near", async () => {
  const [{ buildWorld }, { YAW }, { inPoly, distLine }, { headings }, { sides, grown }, { S }, { adjust, parse, seat }] = await Promise.all(
    ["world.js", "constants.js", "util.js", "heading.js", "beside.js", "settings.js", "buildings.js"].map(engine));
  const shapes = require("../places-map/data/shapes.json");
  const faced = headings(Object.keys(shapes), (slug) => fs.readFileSync(path.join(ROOT, `data/places-map/towns/${slug}.bin`)));
  const W = buildWorld();
  /* as data/places-map/buildings.json moves and sizes them: a 3D shape stands on its real place, and is kept on the land by its line */
  adjust(W, parse(JSON.parse(fs.readFileSync(path.join(ROOT, "data/places-map/buildings.json"), "utf8"))));
  for (const m of W.locals) seat(W, m);
  const off = (town, at) => !inPoly(...at, town.poly) || distLine(...at, town.poly, true) < 0.05;
  const hanging = [];
  for (const m of W.locals) {
    const high = m.H * RAISED * m.scale * (m.raise || 1);
    /* where it is drawn with its town in view: off the railway and its trains, which have 0.45 of their width there (map.js `stood`) */
    const beside = sides(W, m.p, m.stand);
    const half = (m.H * m.scale * 0.34 * m.shape) / 2;
    /* one with a 3D shape stands where its front is (frontage.js), and nothing moves it from there */
    const { q } = m.front ? { q: m.p } : grown(beside.over(m.stand) ? beside.far : beside.near, m.stand, [Math.cos(YAW), -Math.sin(YAW)], half, 1.12, S.hoverOne, 0.45, 0.45);
    const shape = shapes[m.id];
    /* its painting faces the camera, where that is what is drawn */
    const foot = shape && !m.flat ? [] : round(q, high * m.shape, 0, YAW);
    /* turned as it is drawn: to its road, and further by the owner's turnDegrees */
    if (shape) foot.push(...round(q, shape.wide * high * SHAPE, shape.deep * high * SHAPE, (((shape.heading ?? faced[m.id]) - (m.spin || 0)) * Math.PI) / 180));
    if (foot.some((at) => off(m.town, at))) hanging.push(m.id);
    if (off(m.town, m.p)) hanging.push(`${m.id} (from near)`);
  }
  assert.deepEqual(hanging, []);
});

test("in a raised town no main church, nor the main pub, that stands as a 3D shape hangs over the edge of its land or stands on the railway", async () => {
  const [{ buildWorld }, { inPoly, distLine }, { lines, free, grown, sides }, { YAW }, { S }, { adjust, parse }] = await Promise.all(
    ["world.js", "util.js", "beside.js", "constants.js", "settings.js", "buildings.js"].map(engine));
  const shapes = require("../places-map/data/shapes.json");
  const faced = (await engine("heading.js")).headings(Object.keys(shapes), (slug) => fs.readFileSync(path.join(ROOT, `data/places-map/towns/${slug}.bin`)));
  const W = buildWorld();
  adjust(W, parse(JSON.parse(fs.readFileSync(path.join(ROOT, "data/places-map/buildings.json"), "utf8"))));
  const churches = W.marks.filter((m) => shapes[m.id]);
  assert.deepEqual(churches.map((m) => m.id).sort(), ["church-all-saints", "church-high-beach", "church-loughton", "church-theydon-bois", "pub-kings-oak"]);
  const wrong = [];
  for (const m of churches) {
    const shape = shapes[m.id];
    const high = m.H * RAISED * m.scale * (m.raise || 1);
    /* drawn where its painting is, on its real place and off the railway by the painting's width (map.js `stood`) */
    const { width, height } = webpSize(fs.readFileSync(path.join(ROOT, `data/places-map/${m.pic}.webp`)));
    const beside = sides(W, m.p, m.p);
    const { q } = grown(beside.near, m.p, [Math.cos(YAW), -Math.sin(YAW)], (m.H * m.scale * 0.34 * (width / height)) / 2, 1.12, S.hoverOne, 0.45, 0.45);
    const size = high * (shape.size ?? SHAPE);
    const foot = round(q, shape.wide * size, shape.deep * size, (((shape.heading ?? faced[m.id]) - (m.spin || 0)) * Math.PI) / 180);
    if (foot.some((at) => !inPoly(...at, m.town.poly) || distLine(...at, m.town.poly, true) < 0.05)) wrong.push(`${m.id} over the edge`);
    if (lines(W, q).some((line) => foot.some((at) => free(line, at, [1, 0], 0, 0.45, 0.45) < 0))) wrong.push(`${m.id} on the railway`);
  }
  assert.deepEqual(wrong, []);
});

test("in a raised town no painted building stands on a main road, mostly on streets or on the water, hangs off its land or hides another", async () => {
  const [{ buildWorld }, { adjust, parse, seat }, { townSize, footprint }, { roads, headings }, { distLine, inPoly }, { kerb, PICTURE, SHAPE_SIZE }, { YAW }] = await Promise.all(
    ["world.js", "buildings.js", "frontage.js", "heading.js", "util.js", "stature.js", "constants.js"].map(engine));
  const shapes = require("../places-map/data/shapes.json");
  const W = buildWorld();
  adjust(W, parse(JSON.parse(fs.readFileSync(path.join(ROOT, "data/places-map/buildings.json"), "utf8"))));
  for (const m of W.locals) seat(W, m);
  const all = [...W.marks, ...W.locals].filter((m) => m.town);
  const ways = roads(all.map((m) => m.id), (slug) => fs.readFileSync(path.join(ROOT, `data/places-map/towns/${slug}.bin`)), 12);
  const facing = headings(Object.keys(shapes), (slug) => fs.readFileSync(path.join(ROOT, `data/places-map/towns/${slug}.bin`)));
  /* its foot on the land as it is drawn at rest with its town in view, and what it takes of the picture */
  const drawn = (m) => {
    const shape = !m.flat && shapes[m.id];
    const size = townSize(m, m.scale) * ((shape && shape.size) || SHAPE_SIZE) / SHAPE_SIZE;
    const picture = webpSize(fs.readFileSync(path.join(ROOT, `data/places-map/${m.pic}.webp`)));
    const turn = shape ? (((shape.heading ?? facing[m.id]) - (m.spin || 0)) * Math.PI) / 180 : null;
    const n = shape ? [Math.sin(turn), Math.cos(turn)] : [Math.sin(YAW), Math.cos(YAW)];
    const high = shape ? size : size / SHAPE_SIZE;
    const wide = shape ? shape.wide * size : (high * picture.width) / picture.height;
    const deep = shape ? shape.deep * size : wide / 4;
    const [X, Y] = [m.p[0] * Math.cos(YAW) - m.p[1] * Math.sin(YAW), (m.p[0] * Math.sin(YAW) + m.p[1] * Math.cos(YAW)) * 0.7];
    const seen = shape ? Math.hypot(shape.wide, shape.deep) * size * 0.85 : wide;
    return { under: footprint(m.p, n, wide, deep), box: [X - seen / 2, Y - high, X + seen / 2, Y] };
  };
  const share = (under, list) => under.filter((p) => list.some(([kind, ax, ay, bx, by]) => distLine(...p, [[ax, ay], [bx, by]], true) < kerb(PICTURE, kind) - 0.03)).length / under.length;
  const area = (a) => (a[2] - a[0]) * (a[3] - a[1]);
  const over = (a, b) => (Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]))) / Math.min(area(a), area(b));
  const placed = all.map((m) => ({ m, ...drawn(m) }));
  const wrong = [];
  for (const { m, under, box } of placed) {
    /* up to tertiary */
    const main = share(under, ways[m.id].filter(([kind]) => kind <= 3));
    const streets = share(under, ways[m.id].filter(([kind]) => kind === 4));
    if (main > 0.02) wrong.push(`${m.id}: ${Math.round(main * 100)}% on a main road`);
    if (streets > 0.5) wrong.push(`${m.id}: ${Math.round(streets * 100)}% on streets`);
    if (under.some((p) => !inPoly(...p, m.town.poly))) wrong.push(`${m.id}: off its town's land`);
    /* the Engine House is the one exception, among the reservoirs (scripts/settle-places-map.js) */
    if (m.id !== "engine-house" && under.some((p) => W.inWater(p[0], p[1], 0))) wrong.push(`${m.id}: on the water`);
    for (const other of placed) if (other.m.town === m.town && other.m.id > m.id && over(box, other.box) > 0.25) wrong.push(`${m.id} and ${other.m.id}: ${over(box, other.box).toFixed(2)}`);
  }
  assert.deepEqual(wrong, [], "npm run settle:places-map puts each on a clear place again");
});

test("painted buildings stand near their own places, drawn smaller where that keeps them there but never under seven tenths", async () => {
  const [{ buildWorld }, { adjust, parse, seat }, { xy }] = await Promise.all(["world.js", "buildings.js", "util.js"].map(engine));
  const own = parse(JSON.parse(fs.readFileSync(path.join(ROOT, "data/places-map/buildings.json"), "utf8")));
  const spots = require("../places-map/data/spots.json");
  const W = buildWorld();
  adjust(W, own);
  for (const m of W.locals) seat(W, m);
  /* metres from where each really is (and the owner's move) to where it stands */
  const away = [...W.marks, ...W.locals].filter((m) => m.town).map((m) => {
    const [x, y] = xy(m.x, m.y);
    const { east = 0, north = 0 } = own.get(m.id) || {};
    return Math.hypot(m.p[0] - x - east / 111.2, m.p[1] - y + north / 111.2) * 111.2;
  }).sort((a, b) => a - b);
  const near = away.filter((metres) => metres <= 150).length;
  assert.ok(away[away.length >> 1] <= 170, `half are over ${Math.round(away[away.length >> 1])} m from their places`);
  assert.ok(near >= away.length * 0.45, `only ${near} of ${away.length} are within 150 m`);
  assert.ok(away.at(-1) <= 500, `one stands ${Math.round(away.at(-1))} m from its place`);
  /* the Engine House, among the reservoirs, is the one that may be smaller, to stay near them */
  assert.deepEqual(Object.entries(spots).filter(([id, [, , size]]) => size < (id === "engine-house" ? 0.6 : 0.7)), [], "none is drawn under seven tenths of its size");
  const engineHouse = W.marks.find((m) => m.id === "engine-house");
  const [x, y] = xy(engineHouse.x, engineHouse.y);
  const { east = 0, north = 0 } = own.get("engine-house") || {};
  const metres = Math.hypot(engineHouse.p[0] - x - east / 111.2, engineHouse.p[1] - y + north / 111.2) * 111.2;
  assert.ok(metres <= 230, `the Engine House stands ${Math.round(metres)} m from its place`);
});
