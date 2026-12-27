// The pubs and churches of a town that stands by itself (places-map/src/locals.js): none of them hangs over its land's edge.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { engine } = require("../scripts/build-places-map.js");
const webpSize = require("../scripts/lib/webp-size.js");

const ROOT = path.join(__dirname, "..");
/* drawn with its town in view at this much of its height (stature.js `landmark`, map.js TOWN_POP), a shape at this much of that (shaped.js) */
const RAISED = 0.34 * 1.12;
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
    const high = m.H * RAISED * m.scale;
    /* where it is drawn with its town in view: off the railway and its trains, which have 0.45 of their width there (map.js `stood`) */
    const beside = sides(W, m.p, m.stand);
    const half = (m.H * m.scale * 0.34 * m.shape) / 2;
    /* one with a 3D shape stands where its front is (frontage.js), and nothing moves it from there */
    const { q } = m.front ? { q: m.p } : grown(beside.over(m.stand) ? beside.far : beside.near, m.stand, [Math.cos(YAW), -Math.sin(YAW)], half, 1.12, S.hoverOne, 0.45, 0.45);
    const shape = shapes[m.id];
    /* its painting faces the camera, where that is what is drawn */
    const foot = shape && !m.flat ? [] : round(q, high * m.shape, 0, YAW);
    if (shape) foot.push(...round(q, shape.wide * high * SHAPE, shape.deep * high * SHAPE, ((shape.heading ?? faced[m.id]) * Math.PI) / 180));
    if (foot.some((at) => off(m.town, at))) hanging.push(m.id);
    if (off(m.town, m.p)) hanging.push(`${m.id} (from near)`);
  }
  assert.deepEqual(hanging, []);
});

test("in a raised town no main church that stands as a 3D shape hangs over the edge of its land or stands on the railway", async () => {
  const [{ buildWorld }, { inPoly, distLine }, { lines, free, grown, sides }, { YAW }, { S }, { adjust, parse }] = await Promise.all(
    ["world.js", "util.js", "beside.js", "constants.js", "settings.js", "buildings.js"].map(engine));
  const shapes = require("../places-map/data/shapes.json");
  const W = buildWorld();
  adjust(W, parse(JSON.parse(fs.readFileSync(path.join(ROOT, "data/places-map/buildings.json"), "utf8"))));
  const churches = W.marks.filter((m) => shapes[m.id]);
  assert.deepEqual(churches.map((m) => m.id).sort(), ["church-all-saints", "church-high-beach", "church-loughton", "church-theydon-bois"]);
  const wrong = [];
  for (const m of churches) {
    const shape = shapes[m.id];
    const high = m.H * RAISED * m.scale;
    /* drawn where its painting is, on its real place and off the railway by the painting's width (map.js `stood`) */
    const { width, height } = webpSize(fs.readFileSync(path.join(ROOT, `data/places-map/${m.pic}.webp`)));
    const beside = sides(W, m.p, m.p);
    const { q } = grown(beside.near, m.p, [Math.cos(YAW), -Math.sin(YAW)], (m.H * m.scale * 0.34 * (width / height)) / 2, 1.12, S.hoverOne, 0.45, 0.45);
    const size = high * (shape.size ?? SHAPE);
    const foot = round(q, shape.wide * size, shape.deep * size, ((shape.heading - (m.spin || 0)) * Math.PI) / 180);
    if (foot.some((at) => !inPoly(...at, m.town.poly) || distLine(...at, m.town.poly, true) < 0.05)) wrong.push(`${m.id} over the edge`);
    if (lines(W, q).some((line) => foot.some((at) => free(line, at, [1, 0], 0, 0.45, 0.45) < 0))) wrong.push(`${m.id} on the railway`);
  }
  assert.deepEqual(wrong, []);
});

test("a pub with a 3D shape stands back from its road, and off the streets round it, with its town in view", async () => {
  const [{ buildWorld }, { adjust, parse, seat }, { townSize, footprint, faced }, { roads }, { distLine }, { kerb, PICTURE }] = await Promise.all(
    ["world.js", "buildings.js", "frontage.js", "heading.js", "util.js", "stature.js"].map(engine));
  const shapes = require("../places-map/data/shapes.json");
  const ways = roads(Object.keys(shapes), (slug) => fs.readFileSync(path.join(ROOT, `data/places-map/towns/${slug}.bin`)));
  const W = buildWorld();
  adjust(W, parse(JSON.parse(fs.readFileSync(path.join(ROOT, "data/places-map/buildings.json"), "utf8"))));
  const lies = { "the road it faces": [], "a main road": [], "streets, for more than two fifths of it": [] };
  /* a main church is no pub: it stands where its painting does, not back from a road */
  for (const id of Object.keys(shapes).filter((key) => key.startsWith("pub-"))) {
    const m = W.locals.find((local) => local.id === id);
    seat(W, m);
    const { at, n, deep } = m.front;
    const size = townSize(m, m.scale);
    const under = footprint([at[0] - (n[0] * deep * size) / 2, at[1] - (n[1] * deep * size) / 2], n, shapes[id].wide * size, deep * size);
    /* how much of it lies over any of these roads as they are painted */
    const share = (list) => under.filter((p) => list.some(([kind, ax, ay, bx, by]) => distLine(...p, [[ax, ay], [bx, by]], true) < kerb(PICTURE, kind) - 0.02)).length / under.length;
    const front = faced(m.unmoved, n, ways[id]);
    if (share(ways[id].filter(([kind]) => kind === front[0])) > 0.1) lies["the road it faces"].push(id);
    if (share(ways[id].filter(([kind]) => kind <= 3)) > 0.1) lies["a main road"].push(id);
    if (share(ways[id].filter(([kind]) => kind === 4)) > 0.4) lies["streets, for more than two fifths of it"].push(id);
  }
  /* Where the roads hem one in there is no place for all of it: The Castle has its town's edge behind it, the others have main roads
     before and behind, and the Gravity Well's arch has the railway behind it and streets all round. The Royal Oak is turned
     to show its front, which leaves a corner over the road that it faces */
  assert.deepEqual(lies, {
    "the road it faces": ["pub-gravity-well-taproom", "pub-royal-oak-ig8", "pub-slug-and-lettuce", "pub-the-castle-woodford"],
    "a main road": ["pub-george-dragon-epping", "pub-gravity-well-taproom", "pub-slug-and-lettuce", "pub-the-castle-woodford"],
    "streets, for more than two fifths of it": [],
  });
});
