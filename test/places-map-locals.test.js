// The painted pubs, churches and landmarks of a town that stands by itself: each on its real place, beside its road and not in it,
// large enough to stand out, with only what would hide it cleared (scripts/settle-places-map.js, places-map/src/frontage.js).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { engine } = require("../scripts/build-places-map.js");

const ROOT = path.join(__dirname, "..");
const METRE = 1 / 111.2;
const read = (file) => fs.readFileSync(path.join(ROOT, file));

/* the map as it is built, with data/places-map/buildings.json, every building of a town where it stands */
async function raised() {
  const [{ buildWorld }, { adjust, parse, seat }, { roads }, { distLine }, { kerb }, { xy }, frontage, stature] = await Promise.all(
    ["world.js", "buildings.js", "heading.js", "util.js", "stature.js", "util.js", "frontage.js", "stature.js"].map(engine));
  const own = parse(JSON.parse(read("data/places-map/buildings.json")));
  const W = buildWorld();
  adjust(W, own);
  for (const m of W.locals) seat(W, m);
  const all = [...W.marks, ...W.locals].filter((m) => m.town);
  const ways = roads(all.map((m) => m.id), (slug) => read(`data/places-map/towns/${slug}.bin`), 3);
  return { W, all, own, ways, distLine, kerb, xy, frontage, stature };
}

test("in a raised town every painted pub, church and landmark stands within 60 m of its real place", async () => {
  const { all, own, xy } = await raised();
  /* a station stands beside its line, however far from its real place that is */
  const far = all.filter((m) => m.k !== "station").map((m) => {
    const [x, y] = xy(m.x, m.y);
    const { east = 0, north = 0 } = own.get(m.id) || {};
    const real = [x + east * METRE, y - north * METRE];
    return [m.id, Math.round(Math.hypot(m.p[0] - real[0], m.p[1] - real[1]) / METRE)];
  }).filter(([, metres]) => metres > 60);
  assert.deepEqual(far, []);
});

/* real places so close to the line, or at the edge of the land, that nothing within 60 m is clear of it at a size that can be made out */
const ON_RAILS = ["ancient-house", "engine-house", "pub-chop-shop-tavern", "pub-gravity-well-taproom", "pub-railway-bar-grill", "pub-railway-bell", "pub-the-stag-and-lantern"];
const OVER_EDGE = ["church-chingford", "pub-prince-of-wales-leyton"];
/* and a station in a tunnel, with no line to stand beside, whose place is past the edge */
const EDGE_STATIONS = ["station-redbridge"];

test("in a raised town no building stands on the railway, so that the trains run clear of it", async () => {
  const { W, all, frontage } = await raised();
  assert.deepEqual(all.filter((m) => m.k !== "station" && !ON_RAILS.includes(m.id) && !frontage.fits(W, m, m.p).rails).map((m) => m.id), [], "npm run settle:places-map draws each smaller, or moves it a little");
});

test("a pub that nothing near its real place clears of the railway is drawn small there, so that less of it is over the line", async () => {
  const { W, all, frontage } = await raised();
  assert.deepEqual(all.filter((m) => m.local && m.k === "pub" && !frontage.fits(W, m, m.p).rails && m.raise > 0.45).map((m) => `${m.id} ${m.raise}`), [], "npm run settle:places-map draws each smaller");
});

test("in a raised town no building floats beyond the edge of the land, its middle past it", async () => {
  const [{ all }, { inPoly }] = [await raised(), await engine("util.js")];
  assert.deepEqual(all.filter((m) => m.id !== "church-chingford" && !inPoly(...m.p, m.town.poly)).map((m) => m.id), [], "npm run settle:places-map moves each inland");
});

test("in a raised town every building stands on its town's land, and none hangs over the edge", async () => {
  const { W, all, frontage } = await raised();
  assert.deepEqual(all.filter((m) => !OVER_EDGE.includes(m.id) && !EDGE_STATIONS.includes(m.id) && !frontage.fits(W, m, m.p).land).map((m) => m.id), [], "npm run settle:places-map draws each smaller, or moves it inland");
});

test("a church that is far wider than it is high is drawn smaller for it, so that it is not the largest thing in its town", async () => {
  const { all, frontage } = await raised();
  /* of the full size for its height */
  const drawn = (id) => all.find((o) => o.id === id).raise;
  assert.ok(drawn("church-trinity-loughton") < 0.65, `Trinity, three times as wide as high: ${drawn("church-trinity-loughton")}`);
  assert.ok(drawn("church-theydon-baptist") < 0.85, `Theydon Bois Baptist: ${drawn("church-theydon-baptist")}`);
});

test("in a raised town no painted building stands centred on a road: it is beside it", async () => {
  const { all, ways, distLine, kerb } = await raised();
  /* the carriageways, motorway to residential, as wide as a phone paints them with a town in view */
  const within = (m, part) => ways[m.id].some(([kind, ax, ay, bx, by]) => kind <= 4 && distLine(...m.p, [[ax, ay], [bx, by]], true) < kerb(8.5, kind) * part);
  /* a main road is painted so wide that two have no room for all of that beside it on their side */
  const tight = ["church-leytonstone", "lopping-hall", "pub-railway-bell", "pub-the-bull-cm16", "station-woodford"];
  assert.deepEqual(all.filter((m) => within(m, tight.includes(m.id) ? 0.2 : 1)).map((m) => m.id), [], "npm run settle:places-map steps each off its road again");
});

test("a pub or church in a raised town stands on the same side of its road as the real place", async () => {
  const { all, own, ways, distLine, xy } = await raised();
  const side = ([x, y], [, ax, ay, bx, by]) => Math.sign((bx - ax) * (y - ay) - (by - ay) * (x - ax));
  const over = all.filter((m) => m.k !== "station").filter((m) => {
    const [x, y] = xy(m.x, m.y);
    const { east = 0, north = 0 } = own.get(m.id) || {};
    const real = [x + east * METRE, y - north * METRE];
    return ways[m.id].some((road) => {
      const [kind, ax, ay, bx, by] = road;
      const step = [0, ...real, ...m.p];
      return kind <= 4 && distLine(...real, [[ax, ay], [bx, by]], true) > METRE && side(real, road) * side(m.p, road) < 0 && side([ax, ay], step) * side([bx, by], step) <= 0;
    });
  }).map((m) => m.id);
  assert.deepEqual(over, []);
});

/* the stations of the towns whose buildings are painted (Loughton's is one of the whole forest's) */
const STATIONS = ["buckhurst-hill", "chingford", "debden", "epping", "highams-park", "leyton", "leyton-midland-road", "leytonstone", "leytonstone-high-road", "loughton",
  "redbridge", "roding-valley", "snaresbrook", "south-woodford", "theydon-bois", "walthamstow-central", "walthamstow-queens-road", "wanstead", "wood-street", "woodford"];

test("each town's stations stand in it as 3D buildings, and each opens its own station's place", async () => {
  const { all } = await raised();
  const shapes = JSON.parse(read("places-map/data/shapes.json"));
  const places = new Map(JSON.parse(read("data/local-landmarks-transport.geojson")).features.map((f) => [f.properties.id, f.properties]));
  const stations = all.filter((m) => m.k === "station");
  assert.deepEqual(stations.map((m) => m.id).sort(), STATIONS.map((name) => `station-${name}`).sort());
  for (const m of stations) {
    const place = places.get(/^\/nearby#place=id:(.+)$/.exec(m.link)?.[1]);
    assert.equal(place?.category, "station", `${m.id} opens ${m.link}`);
    assert.equal(`${place.name} Station`.replace(/'/g, "’"), m.n, m.id);
    assert.ok(shapes[m.id] && !m.flat, `${m.id} is a 3D shape`);
  }
});

test("no station's building lies on the drawn railway with its town in view: it stands beside it, past the room for a platform, its back to the line", async () => {
  const { W, all, frontage } = await raised();
  const { lines } = await engine("beside.js");
  const from = (p, [x, y]) => {
    const on = Math.max(0, Math.min(p.long, (x - p.x) * p.u + (y - p.y) * p.v));
    return [Math.hypot(x - p.x - p.u * on, y - p.y - p.v * on), x - p.x - p.u * on, y - p.y - p.v * on];
  };
  let beside = 0;
  for (const m of all.filter((m) => m.k === "station")) {
    const pieces = lines(W, m.p).flatMap((line) => line.pieces);
    const points = [m.p, ...frontage.footprint(m, m.p)];
    const over = points.filter((point) => pieces.some((p) => from(p, point)[0] < frontage.PLATFORM_EDGE));
    assert.equal(over.length, 0, `${m.id} lies on its line`);
    /* Wanstead and Redbridge are in tunnel: no line is drawn by them */
    const by = pieces.map((p) => ({ p, gap: from(p, m.p) })).filter(({ gap }) => gap[0] < 3);
    if (!by.length) continue;
    beside += 1;
    const turn = (m.outline.shape.heading * Math.PI) / 180;
    const [fx, fy] = [Math.sin(turn), Math.cos(turn)];
    /* where two lines run by it, the one it belongs to */
    assert.ok(by.some(({ p, gap }) => Math.abs(fx * p.u + fy * p.v) < 0.25 && fx * gap[1] + fy * gap[2] > 0), `${m.id} stands square to its line, its front away from it`);
    assert.ok(m.raise === undefined || m.raise >= 0.69, `${m.id} is large enough to make out: ${m.raise}`);
  }
  assert.ok(beside >= 17, `${beside} stations have a line to stand beside`);
});

test("Trinity Church, Loughton is modest beside the town's pubs, no wider than a large one", async () => {
  const { all, frontage } = await raised();
  const { SHAPE_SIZE } = await engine("stature.js");
  const wide = (m) => {
    const { shape, picture } = m.outline;
    const size = frontage.townSize(m, m.scale);
    return shape ? (Math.max(shape.wide, shape.deep) * size * (shape.size ?? SHAPE_SIZE)) / SHAPE_SIZE : (size / SHAPE_SIZE) * (picture[0] / picture[1]);
  };
  const trinity = wide(all.find((m) => m.id === "church-trinity-loughton"));
  const largest = Math.max(...all.filter((m) => m.t === "loughton" && m.k === "pub").map(wide));
  assert.ok(trinity <= largest, `Trinity ${trinity.toFixed(2)}, the largest Loughton pub ${largest.toFixed(2)}`);
});

test("a painted pub in a raised town is drawn large enough to stand out, and a main church about as tall as one or more", async () => {
  const { all, frontage } = await raised();
  /* how tall its painting or shape is with its town in view, in map units of about 111 m; a house is about 0.1 */
  const tall = (m) => frontage.townSize(m, m.scale);
  const pubs = all.filter((m) => m.local && m.k === "pub");
  assert.deepEqual(pubs.filter((m) => tall(m) < 0.55).map((m) => m.id), []);
  const usual = pubs.map(tall).sort((a, b) => a - b)[pubs.length >> 1];
  assert.ok(usual >= 1, `the middle pub is ${usual.toFixed(2)} tall`);
  assert.deepEqual(all.filter((m) => !m.local && m.k === "church" && tall(m) < 0.8 * usual).map((m) => m.id), []);
});

test("a raised town's building clears what is under it and close before it, and nothing beside or behind it", async () => {
  const { all, frontage } = await raised();
  const { YAW } = await engine("constants.js");
  const m = all.find((o) => o.id === "pub-gunmakers-arms");
  const hides = frontage.screens(m, m.p);
  /* so far to the right of it and towards whoever looks */
  const at = (right, nearer) => [m.p[0] + right * Math.cos(YAW) + nearer * Math.sin(YAW), m.p[1] - right * Math.sin(YAW) + nearer * Math.cos(YAW)];
  const size = frontage.townSize(m, m.scale);
  assert.ok(hides(...at(0, 0)), "under its middle");
  assert.ok(!hides(...at(3 * size, 0), 0.45), "well to one side");
  assert.ok(!hides(...at(0, -3 * size), 0.25), "well behind");
  assert.ok(!hides(...at(0, 3 * size), 0.45), "well in front");
});

/* Belgian Brewer is just behind St John's church in Epping: no size of the church that leaves it recognisable shows it */
const BEHIND = ["pub-belgian-brewer-epping"];

test("in a raised town every painted building shows past all the nearer ones together, so that it can be seen and tapped", async () => {
  const { all, frontage, stature } = await raised();
  const { headings } = await engine("heading.js");
  const shapes = JSON.parse(read("places-map/data/shapes.json"));
  const facing = headings(Object.keys(shapes), (slug) => read(`data/places-map/towns/${slug}.bin`));
  const seen = new Map(all.map((m) => {
    const shape = !m.flat && m.outline.shape;
    const turn = shape ? (((shape.heading ?? facing[m.id]) - (m.spin || 0)) * Math.PI) / 180 : 0;
    return [m.id, frontage.pictured({ ...m, front: shape && { n: [Math.sin(turn), Math.cos(turn)] } }, m.p)];
  }));
  const hidden = all.filter((m) => !BEHIND.includes(m.id))
    .map((m) => [m.id, frontage.shows(seen.get(m.id), all.filter((o) => o !== m && o.town === m.town).map((o) => seen.get(o.id)))])
    .filter(([, share]) => share < frontage.SHOWS).map(([id, share]) => `${id} ${share.toFixed(2)}`);
  assert.deepEqual(hidden, [], "npm run settle:places-map draws the ones in front smaller");
});
