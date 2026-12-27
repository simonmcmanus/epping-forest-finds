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

/* every shaped building as the map draws it with its town in view: where its mesh stands, how large, and which way round (shaped.js `pose`) */
async function footprints() {
  const [{ buildWorld }, { adjust, parse, seat }, { sides, grown }, { YAW }, { S }, { SHAPE_SIZE, TOWN_POP, landmark }, { headings }] = await Promise.all(
    ["world.js", "buildings.js", "beside.js", "constants.js", "settings.js", "stature.js", "heading.js"].map(engine));
  const shapes = require("../places-map/data/shapes.json");
  const faced = headings(Object.keys(shapes), (slug) => fs.readFileSync(path.join(ROOT, `data/places-map/towns/${slug}.bin`)));
  const W = buildWorld();
  adjust(W, parse(JSON.parse(fs.readFileSync(path.join(ROOT, "data/places-map/buildings.json"), "utf8"))));
  return [...W.marks, ...W.locals].filter((m) => shapes[m.id] && !m.flat).map((m) => {
    const shape = shapes[m.id];
    const pop = landmark(1, 0.4, 1) * m.scale * TOWN_POP;
    const size = pop * m.H * (shape.size ?? SHAPE_SIZE);
    let q = m.p;
    if (m.local) {
      seat(W, m);
      const { at, n, deep } = m.front;
      const back = (deep * pop * m.H * SHAPE_SIZE) / 2;
      q = [at[0] - n[0] * back, at[1] - n[1] * back];
    } else {
      /* a main church stands where its painting does, off the railway by the painting's width (map.js `stood`) */
      const { width, height } = webpSize(fs.readFileSync(path.join(ROOT, `data/places-map/${m.pic}.webp`)));
      q = grown(sides(W, m.p, m.p).near, m.p, [Math.cos(YAW), -Math.sin(YAW)], (m.H * m.scale * 0.34 * (width / height)) / 2, TOWN_POP, S.hoverOne, 0.45, 0.45).q;
    }
    const turn = (((shape.heading ?? faced[m.id]) - (m.spin || 0)) * Math.PI) / 180;
    const corners = shape.faces.flatMap(([, ...all]) => Array.from({ length: all.length / 5 }, (_, i) => [all[i * 5], all[i * 5 + 2]]));
    const [x0, x1] = [Math.min(...corners.map((c) => c[0])), Math.max(...corners.map((c) => c[0]))];
    const [z0, z1] = [Math.min(...corners.map((c) => c[1])), Math.max(...corners.map((c) => c[1]))];
    const outline = [[x0, z0], [x1, z0], [x1, z1], [x0, z1]].map(([x, z]) => [
      q[0] + (x * Math.cos(turn) + z * Math.sin(turn)) * size,
      q[1] + (z * Math.cos(turn) - x * Math.sin(turn)) * size,
    ]);
    return { m, outline, W };
  });
}

/* two convex outlines lie over each other unless some side of one of them has all of the other beyond it */
const overlap = (a, b) => ![a, b].some((poly) => poly.some(([x, y], i) => {
  const [u, v] = poly[(i + 1) % poly.length];
  const span = (of) => of.map(([p, q]) => p * (v - y) + q * (x - u));
  const [mine, theirs] = [span(a), span(b)];
  return Math.max(...mine) <= Math.min(...theirs) || Math.max(...theirs) <= Math.min(...mine);
}));

test("no 3D pub or church stands on top of another", async () => {
  const all = await footprints();
  assert.ok(all.length >= 26, `${all.length}`);
  const over = all.flatMap((a, i) => all.slice(i + 1).filter((b) => overlap(a.outline, b.outline)).map((b) => `${a.m.id} on ${b.m.id}`));
  assert.deepEqual(over, []);
});

test("no 3D pub or church hangs over the edge of its land or has a railway track under it", async () => {
  const { inPoly, distLine } = await engine("util.js");
  const hanging = [];
  const tracked = [];
  for (const { m, outline, W } of await footprints()) {
    /* every side of it in steps, not its corners only */
    const points = outline.flatMap(([x, y], i) => {
      const [u, v] = outline[(i + 1) % 4];
      return Array.from({ length: 12 }, (_, k) => [x + ((u - x) * k) / 12, y + ((v - y) * k) / 12]);
    });
    if (points.some((at) => !inPoly(...at, m.town.poly) || distLine(...at, m.town.poly, true) < 0.05)) hanging.push(m.id);
    const near = ([x, y]) => inPoly(x, y, outline) || distLine(x, y, outline, true) < 0.35;
    const under = W.routes.some((r) => r.p.slice(1).some(([x, y], i) => {
      const [u, v] = r.p[i];
      return Array.from({ length: 31 }, (_, k) => [u + ((x - u) * k) / 30, v + ((y - v) * k) / 30]).some(near);
    }));
    if (under) tracked.push(m.id);
  }
  assert.deepEqual(hanging, []);
  /* the Gravity Well is in a railway arch */
  assert.deepEqual(tracked, ["pub-gravity-well-taproom"]);
});
