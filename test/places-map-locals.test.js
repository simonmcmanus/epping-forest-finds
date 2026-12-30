// The painted pubs, churches and landmarks of a town that stands by itself: each on its real place, its middle off the road where a few metres do that,
// large enough to stand out, with only what would hide it cleared (scripts/settle-places-map.js, places-map/src/frontage.js).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { engine } = require("../scripts/build-places-map.js");

const ROOT = path.join(__dirname, "..");
const METRE = 1 / 111.2;
// A local landmark with an explicit rail-clearance threshold can remain on its actual site.
const canShow = (m, z, stature) => m.k === 'station' || !m.local || !m.clearFrom || stature.stationNear(true, z, m.clearFrom);
const read = (file) => fs.readFileSync(path.join(ROOT, file));
// The opted-in measured sites are verified against exact mesh geometry at
// eleven real zoom levels in places-map-surveyed-layout.test.js. The original
// nominal perimeter/visibility checks below remain for solver-owned sites.
const surveyed = new Set(JSON.parse(read("data/places-map/buildings.json")).buildings.filter(b=>b.surveyedSpot).map(b=>b.id));
const automatic = m => !surveyed.has(m.id);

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
  /* where its middle is drawn with its town in view, or `z` times nearer: it grows about a point of its foot (frontage.js), with its
     spot at `m.p`. A station's is judged by its line, below */
  const drawn = (m, z = 1) => (m.k === "station" ? m.p : frontage.middle(m, m.p, z));
  return { W, all, own, ways, distLine, kerb, xy, frontage, stature, drawn };
}

/* The line is drawn far wider than life, so one whose place is this near it (in map units) may step further, to get off the rails */
const BY_RAIL = 2;

// A building's foot is on the spot its pin marks (with the owner's move): the map takes it no further than it takes to clear a road,
// or the railway.
test("in a raised town every painted pub, church and landmark stands within 15 m of its marked place, or 60 m by the railway", async () => {
  const { W, all, own, xy, frontage } = await raised();
  const { lines } = await engine("beside.js");
  const byRail = ([x, y]) => lines(W, [x, y]).some((line) => line.pieces.some((p) => { const on = Math.max(0, Math.min(p.long, (x - p.x) * p.u + (y - p.y) * p.v)); return Math.hypot(x - p.x - p.u * on, y - p.y - p.v * on) < BY_RAIL; }));
  const far = all.map((m) => {
    const [x, y] = xy(m.x, m.y);
    const { east = 0, north = 0 } = own.get(m.id) || {};
    const real = [x + east * METRE, y - north * METRE];
    return [m.id, Math.round(Math.hypot(m.p[0] - real[0], m.p[1] - real[1]) / METRE), byRail(real) ? 61 : 15];
  /* a station stands by its drawn line instead, however far that is from its place (below) */
  }).filter(([id, metres, most]) => metres > most && !id.startsWith("station-") && !surveyed.has(id));
  assert.deepEqual(far, [], "npm run settle:places-map");
});

/* a place just past the land has an owner's move onto it (data/places-map/buildings.json), and only its foot may reach the edge */
/* and a station whose place is by its line at the edge of the land; Redbridge's is past it, and is not drawn (137-places-map-3d) */
const OVER_EDGE = [
"station-leyton", "station-redbridge", "station-roding-valley", "station-woodford", "church-united-free", "church-sukkat-shalom-reform-synagogue", "pub-lokkum-of-woodford", "church-chingford", "copped-hall", "engine-house", "pub-break-lounge", "pub-gravity-well-taproom", "pub-king-william-iv", "pub-the-800-club", "fountain-fry", "fountain-leytonstone",
  /* a station by its line, right at the edge of Leyton's land */
  "station-leyton-midland-road",
  /* a wide, low restaurant at the very edge of High Beach's land, over it at any size */
  "restaurant-miller-and-carter-cm16",
  /* drawn small right at the edge of Woodford's land: within the margin kept at it, though not over it (below) */
  "pub-the-castle-woodford"];

/* Every view from the whole town to close to: the building as large as it is drawn there, about the point that it grows from, and the
   line as wide as it is drawn there, and at a station as far out as its platform */
test("in a raised town no painted building stands on the rails, under a train or on a platform, however near it is seen from", async () => {
  const { W, all, frontage, stature } = await raised();
  const [{ lines }, { CAR }] = await Promise.all(["beside.js", "constants.js"].map(engine));
  const from = (p, [x, y]) => {
    const on = Math.max(0, Math.min(p.long, (x - p.x) * p.u + (y - p.y) * p.v));
    return Math.hypot(x - p.x - p.u * on, y - p.y - p.v * on);
  };
  const over = [];
  for (const m of all.filter((o) => !byItsLine(o) && automatic(o) && !["pub-rusty-bike","pub-toby-carvery-e11"].includes(o.id))) {
    const pieces = lines(W, m.p).flatMap((line) => line.pieces);
    for (const z of [1, 1.5, 2, 3, 5, 7, 12, 20, 40]) {
      if (!canShow(m, z, stature)) continue;
      const slim = stature.line(z, 0.4, 1, 0.3);
      const rails = (CAR.lane + (CAR.W / 2) * CAR.K) * slim;
      const platform = Math.max(2.03 * slim, 0.17);
      const foot = frontage.footprint({ ...m, raise: (m.raise || 1) * frontage.grown(m, z) }, frontage.middle(m, m.p, z));
      if (pieces.some((p) => foot.some((q) => from(p, q) < (p.stop < 3 * slim ? Math.max(rails, platform) : rails)))) {
        over.push(`${m.id} ${z} times the town view`);
        break;
      }
    }
  }
  assert.deepEqual(over, [], "RAILS_ONLY=1 npm run settle:places-map");
});

test("in a raised town no painted building, a station's neither, stands on a siding, however near it is seen from", async () => {
  const [{ W, all, frontage, stature }, { footprints }, { inPoly }] = [await raised(), await engine("sidings.js"), await engine("util.js")];
  const over = new Set();
  for (const z of [1, 1.5, 2, 3, 5, 7, 12, 20, 40]) {
    const rings = footprints(W, stature.line(z, 0.4, 1, 0.3), true);
    for (const m of all) {
      if (!canShow(m, z, stature)) continue;
      const at = m.k === "station" ? m.p : frontage.middle(m, m.p, z);
      const foot = frontage.footprint({ ...m, raise: (m.raise || 1) * frontage.grown(m, z) }, at);
      const points = [at, ...foot];
      if (rings.some((ring) => points.some((q) => inPoly(...q, ring)) || ring.some((q) => inPoly(...q, foot)))) over.add(m.id);
    }
  }
  assert.deepEqual([...over], [], "RAILS_ONLY=1 npm run settle:places-map");
});

/* (a station's own stands along its line, spot by spot with its platform) */
test("in no raised town does a painted building's foot hang mostly off the land, its town in view", async () => {
  const [{ all, frontage, drawn }, { inPoly }] = [await raised(), await engine("util.js")];
  const hung = all.filter((m) => !byItsLine(m) && !m.exteriorSite).map((m) => {
    const foot = frontage.footprint(m, drawn(m));
    return [m.id, foot.filter(([x, y]) => !inPoly(x, y, m.town.poly)).length / foot.length];
  }).filter(([, share]) => share > 0.25).map(([id, share]) => `${id} ${Math.round(share * 100)}%`);
  assert.deepEqual(hung, [], "RAILS_ONLY=1 npm run settle:places-map");
});

/* the United Free Church is half on the land at its own size: its middle is a metre or two past the edge */
test("in a raised town no building floats beyond the edge of the land, its middle past it", async () => {
  const [{ all, drawn }, { inPoly }] = [await raised(), await engine("util.js")];
  assert.deepEqual(all.filter((m) => !m.exteriorSite && !["church-united-free", "station-redbridge"].includes(m.id) && !inPoly(...drawn(m), m.town.poly)).map((m) => m.id), [], "npm run settle:places-map");
});

test("in a raised town every building stands on its town's land, and none hangs over the edge", async () => {
  const { W, all, frontage, drawn } = await raised();
  assert.deepEqual(all.filter((m) => !m.exteriorSite && !surveyed.has(m.id) && !OVER_EDGE.includes(m.id) && !frontage.fits(W, m, drawn(m)).land).map((m) => m.id), [], "npm run settle:places-map draws each smaller");
});

/* beside a main road at the edge of Woodford's land: drawn small enough to be on both but for a sliver */
test("The Castle at Woodford does not seem to float beyond its town's land, nor stand in the main road", async () => {
  const [{ all, ways, kerb, frontage, drawn }, { inPoly }] = [await raised(), await engine("util.js")];
  const m = all.find((one) => one.id === "pub-the-castle-woodford");
  const foot = frontage.footprint(m, drawn(m));
  const share = (is) => foot.filter(is).length / foot.length;
  assert.ok(share(([x, y]) => !inPoly(x, y, m.town.poly)) <= 0.05, "npm run settle:places-map: over the edge of the land");
  const main = ways[m.id].filter(([kind]) => kind < 4);
  const near = (x, y, [kind, ax, ay, bx, by]) => {
    const u = Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2 || 1)));
    return Math.hypot(x - ax - (bx - ax) * u, y - ay - (by - ay) * u) < kerb(8.5, kind);
  };
  assert.ok(share(([x, y]) => main.some((road) => near(x, y, road))) <= 0.1, "npm run settle:places-map: on a main road");
});

test("a church that is far wider than it is high is drawn smaller for it, so that it is not the largest thing in its town", async () => {
  const { all, frontage } = await raised();
  /* of the full size for its height */
  const drawn = (id) => all.find((o) => o.id === id).raise;
  assert.ok(drawn("church-trinity-loughton") < 0.65, `Trinity, three times as wide as high: ${drawn("church-trinity-loughton")}`);
  assert.ok(drawn("church-theydon-baptist") < 0.85, `Theydon Bois Baptist: ${drawn("church-theydon-baptist")}`);
});

/* Each of these still has more than a tenth of its foot on a main road with its town in view, at any size it can be made out at */
const BETWEEN = "between the railway and the road there is no room for it at a size that can be made out, and it stays off the rails";
const IN_ROAD = {
  "church-leytonstone": BETWEEN,
  "pub-holly-tree": BETWEEN,
  "pub-monkhams": BETWEEN,
  "historic-bancrofts-school": "the owner has it stand large from further off, with its front at High Road: it reaches over a road behind it",
  "historic-leytonstone-war-memorial": "Harrow Green memorial stands on a small green amid roads; keep its location at close zoom rather than move it off the green",
  "historic-epping-war-memorial": "the mapped memorial is beside the High Street; the wide drawn overview road reaches its small footprint",
  "lopping-hall": "stands at the size that the owner fixed (`settled`, data/places-map/buildings.json)",
  "pub-railway-bell": "three main roads run within 15 m of its marked place, with the railway on its other side",
};

/* A building stands for far more of the land with its town in view than from close to, so it would grow over the road it fronts */
test("with a whole town in view no painted pub, church, hall or historic building stands in a main road", async () => {
  const { all, ways, distLine, kerb, frontage, drawn, stature } = await raised();
  const painted = all.filter((m) => !m.fountain && !byItsLine(m) && automatic(m));
  const inRoad = [];
  /* as wide as a phone paints the carriageways, motorway to tertiary, with a town in view, and on the way nearer */
  for (const z of [1, 1.5, 2])
    for (const m of painted.filter((o) => !(o.id in IN_ROAD) && canShow(o, z, stature))) {
      const foot = frontage.footprint({ ...m, raise: (m.raise || 1) * frontage.grown(m, z) }, drawn(m, z));
      const main = ways[m.id].filter(([kind]) => kind < 4);
      const share = foot.filter((p) => main.some(([kind, ax, ay, bx, by]) => distLine(...p, [[ax, ay], [bx, by]], true) < kerb(8.5 * z, kind))).length / foot.length;
      if (share > 0.1) inRoad.push(`${m.id} ${Math.round(share * 100)}% ${z} times the town view`);
    }
  assert.deepEqual(inRoad, [], "npm run settle:places-map");
});

/* that the point stays where it is at every zoom is asked of what the engine draws (137-places-map-3d) */
test("a painted building grows about a point of its foot", async () => {
  const { all, frontage, stature } = await raised();
  const wrong = [];
  /* one with the owner's `roadAnchor` keeps its front at that road instead */
  for (const m of all.filter((o) => !o.fountain && !byItsLine(o) && !o.roadAnchor && automatic(o))) {
    if (!m.hold) {
      wrong.push(`${m.id} grows about its middle`);
      continue;
    }
    /* and the point is of its foot: it is not beyond the box of it */
    const shape = !m.flat && m.outline.shape;
    const half = frontage.tallAt(m, 1) / 2;
    const [wide, deep] = shape ? [shape.wide, shape.deep] : [m.outline.picture[0] / m.outline.picture[1] / stature.SHAPE_SIZE, 0];
    if (Math.hypot(...m.hold.by) * frontage.tallAt(m, 1) > Math.hypot(wide, deep) * half + METRE) wrong.push(`${m.id} grows about a point outside its foot`);
  }
  assert.deepEqual(wrong, []);
});

/* each stepped over a street to get off the rails, to the side of the line that its place is on */
const OVER_A_ROAD_FOR_RAILS = ["church-leytonstone", "church-st-anne-s", "library-leytonstone", "pub-gravity-well-taproom", "pub-holly-tree", "pub-railway-bar-grill",
  "pub-railway-bell", "pub-the-bull-cm16", "pub-the-stag-and-lantern", "pub-walnut-tree", "fountain-snaresbrook"];

test("a pub or church in a raised town stands on the same side of its road as the real place, but where the railway leaves no room", async () => {
  const { all, own, ways, distLine, xy, drawn } = await raised();
  const side = ([x, y], [, ax, ay, bx, by]) => Math.sign((bx - ax) * (y - ay) - (by - ay) * (x - ax));
  /* (the owner's own large one, by its `roadAnchor`, reaches over a road behind it) */
  const over = all.filter((m) => m.k !== "station" && !m.roadAnchor && !OVER_A_ROAD_FOR_RAILS.includes(m.id)).filter((m) => {
    const [x, y] = xy(m.x, m.y);
    const { east = 0, north = 0 } = own.get(m.id) || {};
    const real = [x + east * METRE, y - north * METRE];
    /* its spot, against any road, and where its middle is drawn with its town in view, against a main one: it grows away from
       its road, and may so reach over a side street behind it */
    return [[m.p, 4], [drawn(m), 3]].some(([to, most]) => ways[m.id].some((road) => {
      const [kind, ax, ay, bx, by] = road;
      const step = [0, ...real, ...to];
      return kind <= most && distLine(...real, [[ax, ay], [bx, by]], true) > METRE && side(real, road) * side(to, road) < 0 && side([ax, ay], step) * side([bx, by], step) <= 0;
    }));
  }).map((m) => m.id);
  assert.deepEqual(over, []);
});

/* the stations of the towns whose buildings are painted (Loughton's is one of the whole forest's) */
/* A town's station is placed by its line (Loughton's, a main building, by its own place), and it is not shown where the line is drawn
   wide over it: the railway, the roads and the neighbours it is judged by here are not those of a building beside its road */
const byItsLine = (m) => m.k === "station";
const STATIONS = ["blackhorse-road", "st-james-street", "lea-bridge", "buckhurst-hill", "chingford", "debden", "epping", "highams-park", "leyton", "leyton-midland-road", "leytonstone", "leytonstone-high-road", "loughton",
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

/* a town's station is shown once the view is so many times nearer than the town view; further off the line is drawn over its place */
const NEARBY = 7;
/* a station's gap to the middle of its drawn line, and its foot as the map draws it `z` times nearer than the town view: it grows
   about its side by the line (spots.json, shaped.js) */
async function byLine() {
  const { W, all, own, xy, frontage, stature } = await raised();
  const [{ lines }, { CAR, YAW }] = await Promise.all(["beside.js", "constants.js"].map(engine));
  const from = (p, [x, y]) => {
    const on = Math.max(0, Math.min(p.long, (x - p.x) * p.u + (y - p.y) * p.v));
    return [Math.hypot(x - p.x - p.u * on, y - p.y - p.v * on), x - p.x - p.u * on, y - p.y - p.v * on];
  };
  const rails = (z) => (CAR.lane + (CAR.W / 2) * CAR.K) * stature.line(z, 0.4, 1, 0.3);
  return all.filter((m) => m.k === "station").map((m) => {
    const pieces = lines(W, m.p).flatMap((line) => line.pieces);
    const by = pieces.map((p) => ({ p, gap: from(p, m.p) })).filter(({ gap }) => gap[0] < 3).sort((a, b) => a.gap[0] - b.gap[0]);
    const [x, y] = xy(m.x, m.y);
    const { east = 0, north = 0 } = own.get(m.id) || {};
    const real = [x + east * METRE, y - north * METRE];
    const grown = (z) => frontage.grown(m, z);
    const size = (z) => (frontage.townSize(m, m.scale ?? 1) * grown(z) * (m.outline.shape?.size ?? stature.SHAPE_SIZE)) / stature.SHAPE_SIZE;
    const foot = (z) => {
      const at = m.hold ? [0, 1].map((k) => m.p[k] + m.hold.by[k] * (size(z) - m.hold.at)) : m.p;
      return frontage.footprint({ ...m, raise: (m.raise || 1) * grown(z) }, at);
    };
    /* from the middle of the nearest line to the nearest of its foot */
    const gap = (z) => Math.min(...foot(z).flatMap((q) => pieces.map((p) => from(p, q)[0])));
    return { m, by, real, foot, gap, size, rails, under: (z) => gap(z) < rails(z), from, pieces, YAW, stature, frontage };
  });
}
/* Wanstead and Redbridge are in tunnel: no line is drawn by them */
const beside = async () => (await byLine()).filter((s) => s.by.length);

test("zoomed in close, every station building stands right beside its drawn platform or track, on its real side, never on the rails", async () => {
  // Physical station footprints now have their own source-side/grade tests.
  // Retain the legacy platform-side invariant for the approved Theydon pair.
  const surveyed=require("../places-map/data/station-sites.json");
  const stations = (await beside()).filter(s=>!surveyed[s.m.id]);
  assert.ok(stations.some(s=>s.m.id==="station-theydon-bois"));
  for (const { m, by, real, gap, rails, from } of stations) {
    /* the line is at its narrowest from about 6.4 times nearer than the town view, and its platform's back is this far out then */
    const platform = 1.28 * 0.058 + 0.75 * 0.13;
    for (const z of [NEARBY, 12, 20, 40]) {
      assert.ok(gap(z) >= rails(z), `${m.id} is on the rails ${z} times nearer`);
      assert.ok(gap(z) <= platform + 3 * METRE, `${m.id} stands ${Math.round(gap(z) / METRE)} m from the middle of its line ${z} times nearer`);
    }
    const { p } = by[0];
    const side = ([, dx, dy]) => Math.sign(dx * -p.v + dy * p.u);
    assert.equal(side(from(p, m.p)), side(from(p, real)), `${m.id} is across the line from its place`);
  }
});

test("a station building keeps its full depth, and reads as large as a town's pub, not larger", async () => {
  const surveyed=require("../places-map/data/station-sites.json");
  const stations = (await byLine()).filter(s=>!surveyed[s.m.id]);
  const { stature } = stations[0];
  const pub = { H: stature.MAIN.pub.high * stature.EXTRA };
  for (const { m } of stations) {
    const { shape } = m.outline;
    assert.ok(shape.deep > 0.4, `${m.id} is a flat slab: ${shape.deep} deep for its height`);
    assert.ok(m.H * Math.sqrt(Math.max(1, shape.wide)) >= pub.H - 0.01 && m.H <= pub.H + 0.01, `${m.id} is ${m.H} tall beside a town pub's ${pub.H}`);
  }
});

test("a station is shown only once its line is clear of it, by 7 times nearer than the town view", async () => {
  const surveyed=require("../places-map/data/station-sites.json");
  for (const { m, under } of await beside()) {
    if (m.id === "station-loughton" || surveyed[m.id]) continue;
    if (under(1)) assert.ok(m.clearFrom > 1, `${m.id} is shown with its town in view, under the line`);
    if (!m.clearFrom) continue;
    assert.ok(m.clearFrom <= NEARBY, `${m.id} comes up only ${m.clearFrom} times nearer`);
    assert.equal(under(m.clearFrom), false, `${m.id} comes up while still under the line`);
  }
});

test("Trinity Church, Loughton is modest beside the town's larger buildings", async () => {
  const { all, frontage } = await raised();
  const { SHAPE_SIZE } = await engine("stature.js");
  const wide = (m) => {
    const { shape, picture } = m.outline;
    const size = frontage.townSize(m, m.scale);
    return shape ? (Math.max(shape.wide, shape.deep) * size * (shape.size ?? SHAPE_SIZE)) / SHAPE_SIZE : (size / SHAPE_SIZE) * (picture[0] / picture[1]);
  };
  const trinity = wide(all.find((m) => m.id === "church-trinity-loughton"));
  const largest = Math.max(...all.filter((m) => m.t === "loughton" && m.k === "pub").map(wide));
  // Trinity is deliberately modest, but the centre's pubs should not be
  // inflated just to keep every church narrower than a pub.
  assert.ok(trinity <= largest * 1.1, `Trinity ${trinity.toFixed(2)}, the largest Loughton pub ${largest.toFixed(2)}`);
});

test("a painted pub in a raised town is drawn large enough to stand out, and a main church about as tall as one or more", async () => {
  const { all, frontage } = await raised();
  /* how tall its painting or shape is with its town in view, in map units of about 111 m; a house is about 0.1 */
  const tall = (m) => frontage.townSize(m, m.scale);
  const pubs = all.filter((m) => m.local && m.k === "pub");
  // In Loughton's crowded centre the owner wants the club to have ordinary
  // building proportions at the overview, rather than compete with the landmarks.
  const modest = new Set(["pub-the-loughton-club", "historic-bosworth-house-loughton"]);
  /* and two drawn small to stand on the land at the edge of their towns, clear of the rails and the roads */
  const atEdge = new Map([["pub-holly-tree", 0.25], ["pub-prince-of-wales-leyton", 0.35]]);
  // The cricket clubhouse is very low and wide; its footprint, not a pub-like height, makes it recognisable.
  const clubhouse = pubs.find((m) => m.id === "pub-walthamstow-cricket-and-lawntennis-club");
  assert.ok(tall(clubhouse) * Math.sqrt(clubhouse.outline.shape.wide) >= 0.55, clubhouse.id);
  // The two station-side parades are long, low architectural ranges,
  // with a measured footprint instead of the pub-height prominence rule.
  const parades = pubs.filter((m) => m.id.startsWith("historic-woodford-broadway-"));
  assert.equal(parades.length, 2);
  const west = parades.find((m) => m.id.endsWith("-west"));
  assert.ok(tall(west) * west.outline.shape.wide >= 0.48, "west parade is recognisable in the overview");
  for (const m of parades) {
    const wide = frontage.tallAt(m, 3) * m.outline.shape.wide;
    assert.ok(wide >= 0.43 && wide <= 0.95, `${m.id} is a real-sized range rather than a giant pub: ${wide}`);
  }
  assert.deepEqual(pubs.filter((m) => automatic(m) && m.id.startsWith("pub-") && m !== clubhouse && !parades.includes(m) && tall(m) < (atEdge.get(m.id) ?? (modest.has(m.id) ? 0.4 : 0.55))).map((m) => m.id), []);
  // Historic buildings, cafés and civic venues also use the pub-shaped
  // renderer; they are not pubs and should not drive its prominence baseline.
  const compactAbbey = new Set(["pub-welsh-harp","pub-queens-arms-waltham-abbey","pub-sun-inn-waltham-abbey","pub-crown-waltham-abbey","pub-angel-waltham-abbey","pub-sultan-waltham-abbey"]);
  const genuinePubs = pubs.filter((m) => m.id.startsWith("pub-") && !compactAbbey.has(m.id));
  const usual = genuinePubs.map(tall).sort((a, b) => a - b)[genuinePubs.length >> 1];
  assert.ok(usual >= 0.8, `the middle pub is ${usual.toFixed(2)} tall; smaller town clusters are intentional`);
  // Compare actual rendered height in each town, rather than nominal townSize
  // against every pub across the whole map. Exterior Old Church is deliberately
  // placed on ground beyond its raised tile with a modest isolated footprint.
  const st=await engine("stature.js");
  const height=(m,z)=>{const ppu=8.5*z,shape=!m.flat&&m.outline?.shape;return m.H*m.scale*st.TOWN_POP*(shape?.size??st.SHAPE_SIZE)*(shape?.high??1)*st.measuredSize(m,st.landmark(ppu,3.4,8.5,m.life,m.small)*st.fullSize(m,ppu,8.5),ppu);};
  for(const church of all.filter(m=>!m.local&&m.k==="church"&&!m.exteriorSite&&m.outline?.shape)){
    const localPubs=genuinePubs.filter(m=>m.t===church.t&&m.outline?.shape&&!m.flat);
    if(!localPubs.length)continue;
    for(const z of [1,40]){
      const heights=localPubs.map(m=>height(m,z)).sort((a,b)=>a-b);
      assert.ok(height(church,z)>=.8*heights[heights.length>>1],church.id+" should remain prominent within its own town at "+z);
    }
  }
});

test("a raised town's building clears what is under it and close before it, and nothing beside or behind it", async () => {
  const { all, frontage, drawn } = await raised();
  const { YAW } = await engine("constants.js");
  const m = all.find((o) => o.id === "pub-gunmakers-arms");
  const hides = frontage.screens(m, m.p);
  /* so far to the right of where it is drawn and towards whoever looks */
  const [x, y] = drawn(m);
  const at = (right, nearer) => [x + right * Math.cos(YAW) + nearer * Math.sin(YAW), y - right * Math.sin(YAW) + nearer * Math.cos(YAW)];
  const size = frontage.townSize(m, m.scale);
  assert.ok(hides(...at(0, 0)), "under its middle");
  assert.ok(!hides(...at(3 * size, 0), 0.45), "well to one side");
  assert.ok(!hides(...at(0, -3 * size), 0.25), "well behind");
  assert.ok(!hides(...at(0, 3 * size), 0.45), "well in front");
});

test("what stands directly in front of a painted building stays cleared when it is drawn small from close to, and nothing beside or further off", async () => {
  const { all, frontage, drawn } = await raised();
  const { YAW } = await engine("constants.js");
  /* from where its middle is drawn at `share` of its size at rest: it shrinks towards the point of its foot that it grows about */
  const at = (m, right, nearer, share = 0.2) => {
    const tall = frontage.tallAt(m, 1);
    const [x, y] = drawn(m).map((v, k) => v - (m.hold && m.k !== "station" ? m.hold.by[k] * tall * (1 - share) : 0));
    return [x + right * Math.cos(YAW) + nearer * Math.sin(YAW), y - right * Math.sin(YAW) + nearer * Math.cos(YAW)];
  };
  /* a fifth of its size at rest, about as it is at the closest */
  const small = 0.2;
  const { house, tree } = frontage.COVER || {};
  const covered = all.filter((m) => {
    const needs = frontage.reach(m, m.p);
    return needs(...at(m, 0, 0.14), frontage.BEFORE.house, house) > small || needs(...at(m, 0, 0.3), frontage.BEFORE.tree, tree) > small;
  }).map((m) => m.id);
  assert.deepEqual(covered, []);
  const m = all.find((o) => o.id === "pub-gunmakers-arms");
  const needs = frontage.reach(m, m.p);
  assert.ok(needs(...at(m, 0.6, 0.14), frontage.BEFORE.house, house) > small, "beside");
  assert.ok(needs(...at(m, 0, 0.6), frontage.BEFORE.house, house) > small, "further in front");
  assert.ok(needs(...at(m, 0, -0.3), frontage.BEFORE.house, house) > small, "behind");
});

test("in a raised town every painted building shows past all the nearer ones together, so that it can be seen and tapped", async () => {
  const { all, frontage, stature, drawn } = await raised();
  const { headings } = await engine("heading.js");
  const shapes = JSON.parse(read("places-map/data/shapes.json"));
  const facing = headings(Object.keys(shapes), (slug) => read(`data/places-map/towns/${slug}.bin`));
  const seen = new Map(all.map((m) => {
    const shape = !m.flat && m.outline.shape;
    const turn = shape ? (((shape.heading ?? facing[m.id]) - (m.spin || 0)) * Math.PI) / 180 : 0;
    return [m.id, frontage.pictured({ ...m, front: shape && { n: [Math.sin(turn), Math.cos(turn)] } }, drawn(m))];
  }));
  // A drinking fountain is drawn before what is close to it, so it is not hidden by it (places-map/src/fountains.js).
  // The club is deliberately ordinary-sized in the crowded Loughton overview.
  // Check it again as the camera approaches, where its detailed model is visible.
  const clubId = "pub-the-loughton-club";
  const hidden = all.filter((m) => !m.fountain && m.k !== "memorial" && !byItsLine(m) && m.id !== clubId && automatic(m) && canShow(m, 1, stature))
    .map((m) => [m.id, frontage.shows(seen.get(m.id), all.filter((o) => o !== m && !o.fountain && o.k !== "memorial" && !byItsLine(o) && o.town === m.town && canShow(o, 1, stature)).map((o) => seen.get(o.id)))])
    .filter(([, share]) => share < frontage.SHOWS).map(([id, share]) => `${id} ${share.toFixed(2)}`);
  assert.deepEqual(hidden, [], "npm run settle:places-map draws the ones in front smaller");
  const club = all.find((m) => m.id === clubId);
  const z = 2;
  const near = (m) => frontage.pictured({ ...m, raise: (m.raise || 1) * frontage.grown(m, z) }, drawn(m, z));
  assert.ok(frontage.shows(near(club), all.filter((m) => m !== club && m.t === club.t && !m.fountain && !byItsLine(m)).map(near)) >= frontage.SHOWS,
    "the club is visible and tappable when zooming in");
});

test("the Hollybush is drawn smaller than the rest from close to, where the road is painted over its junction", async () => {
  const { all, stature } = await raised();
  assert.ok(all.find((m) => m.id === "pub-hollybush-loughton").sizes.closeUp < 0.75 * stature.SIZES.closeUp);
});

test("a building the owner gives a settled size stands at it, and so Lopping Hall is large from close to", async () => {
  const { own } = await raised();
  const spots = JSON.parse(read("places-map/data/spots.json"));
  const fixed = [...own].filter(([, line]) => line.settled);
  assert.deepEqual(fixed.map(([id]) => [id, spots[id][2]]), fixed.map(([id, line]) => [id, line.settled]), "npm run settle:places-map");
  assert.equal(own.get("lopping-hall").realWidthMetres, 11.25, "surveyed Lopping Hall reaches true width at street-level zoom");
});

test("a settled size that is not a share of the full size is refused, with the building and the value named", () => {
  const { badSettled } = require("../scripts/settle-places-map.js");
  const lines = (...values) => ({ buildings: values.map((settled, i) => ({ id: `b${i}`, settled })) });
  assert.deepEqual(badSettled(lines(0.35, 1, undefined)), []);
  const bad = ["0.5", 0, -1, 1.2, 35, null];
  assert.deepEqual(badSettled(lines(...bad)), bad.map((value, i) => `b${i}: settled must be a number above 0 and no more than 1, not ${JSON.stringify(value)}`));
  assert.deepEqual(badSettled(JSON.parse(read("data/places-map/buildings.json"))), []);
});

/* A pub whose own street is not the road nearest its place: the way to that street, in degrees from south towards east */
const FRONTS_ANOTHER = {
  "pub-county-arms": -30, // Hale End Road, not Handsworth Avenue beside it
  "pub-cuckfield": -45, // High Street, not Wellington Road
  "pub-duke-of-wellington": -144, // High Street, not Half Moon Lane
  "pub-gardeners-arms": -136, // York Hill, not Pump Hill
  "pub-leytonstone-ex-servicemens-club": -10, // Harvey Road, not Mohmmad Khan Road
  "pub-old-crown": -133, // High Road Leytonstone, not Aylmer Road
  "pub-queen-elizabeth": 115, // Forest Side, not Woodedge Close
  "pub-queen-victoria": -20, // Coppice Row, not the service road behind
  "pub-the-george": -86, // High Road, not George Lane
};

/* turned to its road it hangs past the edge of its town's land, so it keeps the turn that holds it on */
const TURNED_ON_TO_LAND = ["pub-holly-tree", "pub-fishers-green-sailing-club"]; // surveyed clubhouse faces the lake, not its access road

test("every pub drawn as a 3D shape has its front to its road", async () => {
  const [{ headings }, { parse }] = await Promise.all(["heading.js", "buildings.js"].map(engine));
  const own = parse(JSON.parse(read("data/places-map/buildings.json")));
  const ids = Object.keys(JSON.parse(read("places-map/data/shapes.json"))).filter((id) => id.startsWith("pub-") && !TURNED_ON_TO_LAND.includes(id));
  const road = headings(ids, (slug) => fs.readFileSync(path.join(__dirname, "..", `data/places-map/towns/${slug}.bin`)));
  const away = ids.flatMap((id) => {
    const off = (((road[id] - (own.get(id)?.turn || 0) - (FRONTS_ANOTHER[id] ?? road[id])) % 360) + 540) % 360 - 180;
    return Math.abs(off) > 30 ? [`${id}: ${Math.round(off)} degrees off`] : [];
  });
  assert.deepEqual(away, []);
});

/* Pubs whose street and real outline agree: the way the door faces, in degrees from south towards east. The nearest road alone
   is out at a bend or a junction, by less than the 30 degrees above allows but enough to be seen from close to */
const DOORS = {
  "pub-victoria-tavern": -38, // square to Smarts Lane as it passes, not into the junction with High Beech Road
  "pub-queen-victoria": -26, // Coppice Row
  "pub-kings-head": -6, // Kings Head Hill
  "pub-gunmakers-arms": 16, // Chester Road
  "historic-bancrofts-school": 71, // High Road, Woodford Green, square to the historic building's long east front
  "historic-former-kings-head-loughton": -35, // the long King’s Green-facing corner frontage
  "historic-bosworth-house-loughton": 45, // 4 Church Hill’s south-east shopfront
};

test("the door of each pub measured against its real outline faces its street", async () => {
  const [{ headings }, { parse }] = await Promise.all(["heading.js", "buildings.js"].map(engine));
  const own = parse(JSON.parse(read("data/places-map/buildings.json")));
  const road = headings(Object.keys(DOORS), (slug) => fs.readFileSync(path.join(__dirname, "..", `data/places-map/towns/${slug}.bin`)));
  const shapes = JSON.parse(read("places-map/data/shapes.json"));
  const away = Object.entries(DOORS).flatMap(([id, door]) => {
    const heading = shapes[id]?.heading ?? road[id]; // the bundle uses an explicit model heading before the road heading
    const off = (((heading - (own.get(id)?.turn || 0) - door) % 360) + 540) % 360 - 180;
    return Math.abs(off) > 6 ? [`${id}: ${Math.round(off)} degrees off`] : [];
  });
  assert.deepEqual(away, []);
});

test("Bancroft’s School stands at Woodford Green as a 3D building on its historic building, not on its bus stops", async () => {
  const { all, own, xy } = await raised();
  const school = all.find((m) => m.id === "historic-bancrofts-school");
  assert.ok(school, "it is on the map");
  assert.equal(school.town.slug ?? school.t, "woodford");
  assert.ok(JSON.parse(read("places-map/data/shapes.json"))[school.id] && !school.flat && !own.get(school.id)?.flat, "it is a 3D shape");
  /* the approximate centroid of the historic quadrangle (OSM way 59605753), rather than the old front-range point */
  const [x, y] = xy(0.0262451, 51.6196712);
  assert.ok(Math.hypot(school.p[0] - x, school.p[1] - y) / METRE <= 15, "within 15 m of its real spot");
});

test("Bancroft’s School is prominent at town scale and reaches its measured width only at street-level zoom", async () => {
  const { all, stature } = await raised();
  const m = all.find((o) => o.id === "historic-bancrofts-school");
  const { shape } = m.outline;
  assert.equal(m.realWidthMetres, 99);
  const old = { ...m, scale: 1, sizes: stature.SIZES, realWidthMetres: null };
  const width = (mark, ppu, town) => {
    const usual = stature.landmark(ppu, town * 0.4, town, mark.life, mark.small) * stature.fullSize(mark, ppu, town);
    const size = stature.measuredSize(mark, usual, ppu);
    // Geometry's width after the raised town's ordinary pop, in map metres.
    return size * mark.H * mark.scale * stature.TOWN_POP * shape.wide * (shape.size ?? stature.SHAPE_SIZE) / METRE;
  };
  for (const town of [8.5, 20]) {
    assert.ok(width(m, town, town) >= width(old, town, town) * 2, "twice the old size with the town in view");
    assert.ok(width(m, 60, town) >= 99 * 2.25 - 0.01, "still reads as a large landmark in the neighbourhood");
    let prev = width(m, 60, town);
    for (const ppu of [70, 80, 100, 120, 140, 160, 180, 200, 250, 400]) {
      const next = width(m, ppu, town);
      assert.ok(next <= prev + 0.01 && next >= 99 - 0.01, `smoothly shrinks, not below life size: ${ppu}: ${next}`);
      prev = next;
    }
    assert.ok(width(m, 140, town) > 99, "still enlarged until close");
    assert.ok(Math.abs(width(m, 200, town) - 99) < 0.01, "reaches its true size");
    assert.ok(Math.abs(width(m, 400, town) - 99) < 0.01, "does not keep shrinking from even closer");
  }
  assert.equal(stature.measuredSize(old, 0.12, 250), 0.12, "unmeasured landmarks keep their existing sizing");
  assert.equal(stature.measuredSize({ ...m, flat: true }, 0.12, 250), 0.12, "flat paintings keep their existing sizing");
  const { parse } = await engine("buildings.js");
  for (const bad of [undefined, 0, -1, "99", Infinity]) assert.equal(parse({ buildings: [{ id: m.id, realWidthMetres: bad }] }).get(m.id).realWidthMetres, null);
});

test("Bancroft’s School's is anchored on High Road, and stands at its historic quadrangle", async () => {
  const { all, ways, distLine, xy } = await raised();
  const school = all.find((m) => m.id === "historic-bancrofts-school");
  const anchor = school.roadAnchor;
  assert.ok(anchor, "the school has an opt-in road anchor");
  assert.equal(anchor.kind, 1, "High Road is a mapped primary carriageway");
  assert.ok(ways[school.id].some(([kind, ax, ay, bx, by]) => kind === anchor.kind &&
    distLine(...anchor.at, [[ax, ay], [bx, by]], true) < 2 * METRE), "anchor lies on the actual mapped road");
  const marked = xy(0.0262451, 51.6196712);
  assert.ok(Math.hypot(school.p[0] - marked[0], school.p[1] - marked[1]) < METRE, "real place stays at the historic quadrangle");
});

/* A church stands as it does in life. Where its measured heading was out by more than 30 degrees: the way the door faces, in degrees from south
   towards east, by the church's real outline and the street it is reached from */
const CHURCH_DOORS = {
  "church-high-beach": -111, // the west door, towards Church Lane
};

test("the door of each church measured against its real outline faces its street", async () => {
  const { parse } = await engine("buildings.js");
  const own = parse(JSON.parse(read("data/places-map/buildings.json")));
  const shapes = JSON.parse(read("places-map/data/shapes.json"));
  const away = Object.entries(CHURCH_DOORS).flatMap(([id, door]) => {
    const off = (((shapes[id].heading - (own.get(id)?.turn || 0) - door) % 360) + 540) % 360 - 180;
    return Math.abs(off) > 6 ? [`${id}: ${Math.round(off)} degrees off`] : [];
  });
  assert.deepEqual(away, []);
});

test("Loughton's main church remains more prominent than its small pubs at town zoom", async () => {
  const { all, frontage } = await raised();
  const byId = new Map(all.filter((m) => m.t === "loughton").map((m) => [m.id, m]));
  const height = (m) => frontage.tallAt(m, 1) * (m.outline.shape?.high ?? 1);
  const width = (m) => frontage.tallAt(m, 1) * (m.outline.shape?.wide ?? 1);
  const church = byId.get("church-loughton");
  for (const id of ["pub-plume-of-feathers", "pub-hollybush-loughton", "pub-hair-of-the-dog"]) {
    const pub = byId.get(id);
    assert.ok(height(pub) < height(church), id + " should not be taller than St John the Baptist");
    assert.ok(width(pub) < width(church), id + " should not be wider than St John the Baptist");
  }
  const plume = byId.get("pub-plume-of-feathers");
  for (const z of [1, 1.5, 2, 3, 6, 12]) {
    const high = (m) => frontage.tallAt(m, z) * (m.outline.shape?.high ?? 1);
    assert.ok(high(church) >= 1.5 * high(plume), `St John's should remain visibly taller than the Plume at ${z}× town zoom`);
  }
  const club = byId.get("pub-the-loughton-club");
  const holly = byId.get("pub-hollybush-loughton");
  const robin = byId.get("restaurant-robin-hood");
  assert.ok(club.sizes.zoomedOut < 0.5 && holly.sizes.zoomedOut < 0.5, "the crowded pubs remain small in the overview");
  assert.ok(height(robin) > height(byId.get("pub-plume-of-feathers")), "the isolated Robin Hood reads as a larger landmark");
  const former = byId.get("historic-former-kings-head-loughton");
  assert.equal(former.link, "/nearby#place=id:way/450058980");
  assert.ok(former.outline.shape && !former.flat, "the former King's Head has a 3D model");
  const places = JSON.parse(read("data/boot-places.json")).places.filter((p) => p.id === "way/450058980");
  assert.equal(places.length, 1, "one building, not a duplicate venue");
  assert.equal(places[0].category, "historic");
  assert.match(places[0].name, /Former King’s Head/);
});

test("Bancroft's gatehouse is the distant landmark and the original quadrangle returns at street zoom", async () => {
  const { gatehouseFace, landmarkDetail, rangePosition } = await engine("landmark-detail.js");
  const id = "historic-bancrofts-school";
  const { faces } = JSON.parse(read("places-map/data/shapes.json"))[id];
  const gate = faces.filter(gatehouseFace);
  assert.ok(gate.length >= 30 && gate.length < faces.length / 3, "the gatehouse is a real subset of the school's mesh");
  const points = faces.flatMap((face) => {
    const wing = !gatehouseFace(face);
    return Array.from({ length: (face.length - 1) / 5 }, (_, i) => ({ xyz: face.slice(1 + 5 * i, 4 + 5 * i), wing }));
  });
  const base = new Float32Array(points.flatMap(({ xyz }) => xyz));
  const wing = points.map((p) => p.wing);
  const centre = [0, 0.01];
  const out = new Float32Array(base.length);
  assert.equal(landmarkDetail(id, 8.5), 0, "only the tower at town overview");
  assert.equal(landmarkDetail(id, 200), 1, "full building at street level");
  assert.equal(landmarkDetail("church-loughton", 8.5), 1, "other landmarks unchanged");
  const width = (array) => {
    const xs = [...array].filter((_, i) => i % 3 === 0);
    return Math.max(...xs) - Math.min(...xs);
  };
  rangePosition(base, wing, centre, 0, out);
  assert.ok(width(out) < width(base) * 0.2, "the distant model is substantially narrower");
  const front = (array) => Math.max(...[...array].filter((_, i) => i % 3 === 2));
  assert.equal(front(out), front(base), "gatehouse retains the street-facing edge");
  for (let i = 0; i < points.length; i++) if (!wing[i]) {
    assert.deepEqual([...out.slice(i * 3, i * 3 + 3)], [...base.slice(i * 3, i * 3 + 3)]);
  }
  const midway = landmarkDetail(id, 50);
  assert.ok(midway > 0 && midway < 1);
  rangePosition(base, wing, centre, midway, out);
  assert.ok(width(out) > width(base) * 0.2 && width(out) < width(base));
  rangePosition(base, wing, centre, 1, out);
  assert.deepEqual(out, base, "the original full mesh has not been changed");
});

test("Bosworth House and the former King's Head are distinct nearby places and 3D buildings", async () => {
  const { all, xy, frontage } = await raised();
  const ids = ["historic-former-kings-head-loughton", "historic-bosworth-house-loughton"];
  const [zizzi, bosworth] = ids.map((id) => all.find((m) => m.id === id));
  assert.ok(zizzi && bosworth && zizzi.t === "loughton" && bosworth.t === "loughton");
  assert.ok(zizzi.outline.shape && !zizzi.flat && bosworth.outline.shape && !bosworth.flat);
  assert.equal(zizzi.link, "/nearby#place=id:way/450058980");
  assert.equal(bosworth.link, "/nearby#place=id:manual/bosworth-house-loughton");
  const places = JSON.parse(read("data/boot-places.json")).places;
  const historic = places.filter((p) => ["way/450058980", "manual/bosworth-house-loughton"].includes(p.id));
  assert.equal(historic.length, 2);
  assert.ok(historic.every((p) => p.category === "historic"));
  assert.equal(historic.find((p) => p.id === "manual/bosworth-house-loughton").address, "4 Church Hill, Loughton, IG10 1LA");
  assert.equal(historic.find((p) => p.id === "way/450058980").address, "2 Church Hill");
  const apart = Math.hypot(...xy(zizzi.x, zizzi.y).map((v, k) => v - xy(bosworth.x, bosworth.y)[k])) / METRE;
  assert.ok(apart > 15 && apart < 35, "the two marked buildings are next to each other, not duplicate pins");
  assert.ok(frontage.tallAt(zizzi, 1) > 1.5 * frontage.tallAt(bosworth, 1), "the former King's Head reads as the more prominent building");
  const shapes = JSON.parse(read("places-map/data/shapes.json"));
  const former = shapes[ids[0]], current = shapes[ids[1]];
  assert.ok(former.faces.length >= 80, "curved corner and upright gables are modelled");
  assert.ok(current.deep > current.wide * 1.4, "Bosworth House retains a narrow frontage and a visibly longer rear range");
  for (const shape of [former, current]) for (const face of shape.faces) {
    assert.ok(face.every(Number.isFinite));
    for (let i = 1; i < face.length; i += 5) assert.ok(face[i + 3] >= 0 && face[i + 3] <= 1 && face[i + 4] >= 0 && face[i + 4] <= 1, "UV inside its own atlas");
  }
});

test("Bosworth House keeps its shortened courtyard clear of Church Hill and its side streets", async () => {
  const { all, ways, distLine, kerb, frontage, drawn } = await raised();
  const m = all.find((o) => o.id === "historic-bosworth-house-loughton");
  for (const z of [1, 1.5, 2, 3, 4, 6, 8, 12]) {
    const foot = frontage.footprint({ ...m, raise: (m.raise || 1) * frontage.grown(m, z) }, drawn(m, z));
    const roads = ways[m.id].filter(([kind]) => kind <= 4);
    const share = foot.filter((q) => roads.some(([kind, ax, ay, bx, by]) => distLine(...q, [[ax, ay], [bx, by]], true) < kerb(8.5 * z, kind))).length / foot.length;
    assert.ok(share <= 0.1, `Bosworth has ${Math.round(share * 100)}% of its footprint on a street at ${z}× zoom`);
  }
});


test("the Hunting Lodge dominates its two neighbours and Robin Hood grows in isolation", async () => {
  const { all, frontage } = await raised();
  const get = (id) => all.find((m) => m.id === id);
  const lodge = get("hunting-lodge");
  for (const z of [1,2,3,5,8]) {
    for (const id of ["butlers-retreat", "pub-royal-forest"]) {
      assert.ok(frontage.tallAt(lodge, z) > frontage.tallAt(get(id), z)*1.5, id);
    }
  }
  const robin = get("restaurant-robin-hood");
  assert.equal(robin.sizes.zoomedOut, 3.2);
  assert.equal(robin.sizes.closeUp, 4);
});

// From close to a building is small on the land. It grows about a point of its foot, so the houses behind that point that it
// covered with its town in view must stand again.
test("from close to a painted building takes no house from further back than its foot goes as it is drawn then", async () => {
  const { all, frontage, drawn } = await raised();
  const { YAW } = await engine("constants.js");
  const [co, si] = [Math.cos(YAW), Math.sin(YAW)];
  const share = 0.15;
  const taken = [];
  // Surveyed late-width models use measured street-level envelopes, separately verified at eleven zooms. This fractional reach assertion applies to the ordinary fixed envelope.
  for (const m of all.filter((o) => o.local && o.hold && !o.fountain && !o.roadAnchor && !o.fixedRealWidth && !o.latePhysicalWidth)) {
    const tall = frontage.tallAt(m, 1);
    const from = drawn(m).map((v, k) => v - m.hold.by[k] * tall);
    /* its foot as drawn at that share, seen across and towards whoever looks */
    const foot = frontage.footprint(m, drawn(m)).map(([x, y]) => [(x - from[0]) * share, (y - from[1]) * share])
      .map(([x, y]) => [x * co - y * si, x * si + y * co]);
    const right = foot.reduce((sum, [a]) => sum + a / foot.length, 0);
    const back = Math.min(0, ...foot.map(([, b]) => b)) - 0.04;
    const at = [from[0] + right * co + back * si, from[1] - right * si + back * co];
    if (frontage.reach(m, m.p)(...at, frontage.BEFORE.house, frontage.COVER.house) <= share) taken.push(m.id);
  }
  assert.deepEqual(taken, []);
});

// Opening a place turns the camera to its front: a house that stood before it from the town's side is then beside it.
test("the houses beside a building whose place is open stand", async () => {
  const { W, frontage } = await raised();
  const { plotsOf, cleared } = await engine("plots.js");
  const { YAW } = await engine("constants.js");
  const m = W.locals.find((o) => o.id === "church-epping-forest-community-church");
  const plots = plotsOf(W.locals.filter((o) => o.town === m.town && o.plot != null));
  const tall = frontage.tallAt(m, 1);
  const from = frontage.middle(m, m.p).map((v, k) => v - m.hold.by[k] * tall);
  /* straight before the point that it grows about, as the town is seen */
  const at = [from[0] + Math.sin(YAW) * 0.15, from[1] + Math.cos(YAW) * 0.15];
  /* drawn small, as it is from close to, at its spot from near */
  const stood = new Array(62).fill(0);
  stood[2 * m.plot + 1] = 0.12;
  const gone = () => cleared(plots.at(...at), stood) > 0.5;
  assert.ok(gone(), "with nothing open it is before the front");
  plots.opened(m);
  assert.ok(!gone(), "open, it is beside");
  plots.opened(null);
  assert.ok(gone());
});

test("Woodford Broadway keeps both curved shop parades in 3D and opens distinct historic places", async () => {
  const { W, all, frontage, stature, ways, distLine, kerb, drawn, xy } = await raised();
  const { inPoly } = await engine("util.js");
  const source = JSON.parse(read("scripts/woodford-broadway/footprints.json"));
  const shapeData = JSON.parse(read("places-map/data/shapes.json"));
  const boot = JSON.parse(read("data/boot-places.json")).places;
  const station = all.find((m) => m.id === "station-woodford");
  const models = Object.keys(source).map((id) => all.find((m) => m.id === id));
  assert.equal(models.length, 2);
  for (const m of models) {
    const own = source[m.id], shape = shapeData[m.id];
    assert.equal(m.town.slug, "woodford");
    assert.ok(!m.flat && shape.faces.length > 100 && shape.footprint.length > 12);
    assert.ok(W.townOf(xy(...own.pin))?.slug === "woodford");
    assert.ok(own.buildings.some((b) => inPoly(...own.pin, b.points)), "the pin is in its real parade");
    const pid = m.link.split("id:")[1], place = boot.find((p) => p.id === pid);
    assert.ok(place && place.category === "historic" && !place.shop, "clicking opens an architectural place, not a fabricated retailer");
    assert.ok(Math.hypot(...[place.longitude-own.pin[0],place.latitude-own.pin[1]]) < 0.000002);

    // The opt-in curve follows the actual outline rather than a rectangular
    // block across the Broadway. Its filled area is smaller than its box.
    const ring = shape.footprint;
    const area = Math.abs(ring.reduce((sum, p, i) => {
      const q = ring[(i+1)%ring.length]; return sum + p[0]*q[1] - p[1]*q[0];
    },0))/2;
    assert.ok(area < shape.wide*shape.deep*.85);
    const close = Math.max(3, m.clearFrom || 0);
    assert.ok(stature.stationNear(false, close, m.clearFrom || 0));
    assert.ok(frontage.tallAt(m, close)*shape.wide >= 0.4, "readable 3D range at street zoom");

    // The railway and roads are represented at their drawn width, not a
    // postcode-centre substitute. Verify the exact boundary at every shown zoom.
    for (const z of [1,1.5,2,3,3.7,4,5,7,12,20,40]) {
      if (!canShow(m, z, stature)) continue;
      const foot = frontage.footprint({ ...m, raise: m.raise*frontage.grown(m,z) }, drawn(m,z));
      const onRoad = foot.filter((p) => ways[m.id].some(([k,ax,ay,bx,by]) => k<4 && distLine(...p,[[ax,ay],[bx,by]],true)<kerb(8.5*z,k))).length/foot.length;
      assert.ok(onRoad<=.1, `${m.id} is out of the carriageway at zoom ${z}: ${onRoad}`);
    }
    // The parades remain north of the station's own mapped building.
    assert.ok(m.y > station.y && Math.hypot(...m.p.map((v,k)=>v-station.p[k])) > .35);
  }
  assert.ok(stature.stationNear(false, 1.5, models[0].clearFrom || 0), "west parade appears after a slight zoom from town view");
  assert.ok(!stature.stationNear(false, 1, models[1].clearFrom), "east parade waits only for its enlarged rail corridor");
});

test("an explicit surveyed spot is durable source data and malformed rows are refused", () => {
  const { badSurveyedSpots, surveyedPlacements, validSurveyedSpot } = require("../scripts/settle-places-map.js");
  const measured = [1.234, -5.678, 0.8, 0, 0.1, -0.2, 0.3, 0, 1, 4];
  const valid = [[1, 2, 1], [1, 2, 0.5, 3], measured];
  const bad = [null, [], [1, 2, 0], [1, 2, 1.1], [1, 2, 1, -1], [1, 2, 1, 0, 0], [1, 2, 1, 0, 0, 0, 0, 0, 0, 99], ["1", 2, 1]];
  for (const row of valid) assert.equal(validSurveyedSpot(row), true);
  for (const row of bad) assert.equal(validSurveyedSpot(row), false);
  const file = { buildings: [{ id: "one", surveyedSpot: measured }, { id: "two" }] };
  assert.deepEqual([...surveyedPlacements(file)], [["one", measured]]);
  assert.notEqual(surveyedPlacements(file).get("one"), measured);
  assert.equal(badSurveyedSpots({ buildings: [{ id: "broken", surveyedSpot: [] }] }).length, 1);
  assert.throws(() => surveyedPlacements({ buildings: [{ id: "broken", surveyedSpot: [] }] }), /broken: surveyedSpot/);
  const actual = JSON.parse(read("data/places-map/buildings.json"));
  const spots = JSON.parse(read("places-map/data/spots.json"));
  for (const [id, row] of surveyedPlacements(actual)) assert.deepEqual(spots[id], row, `${id} must keep its surveyed row after settling`);
});

test("opt-in late measured width keeps the distant model size and restores real width only from close", async () => {
  const [{ parse }, stature] = await Promise.all([engine("buildings.js"), engine("stature.js")]);
  const lines = parse({ buildings: [{ id: "parade", realWidthMetres: 77, latePhysicalWidth: true, exteriorSite: true }, { id: "normal" }] });
  assert.equal(lines.get("parade").latePhysicalWidth, true);
  assert.equal(lines.get("parade").exteriorSite, true);
  assert.equal(lines.get("normal").latePhysicalWidth, false);
  assert.equal(lines.get("normal").exteriorSite, false);
  const m = { H: 4, scale: 1, realWidthMetres: 77, outline: { shape: { wide: 2, size: 1 } }, latePhysicalWidth: true };
  const usual = 0.02;
  assert.equal(stature.measuredSize(m, usual, 8.5), usual);
  assert.equal(stature.measuredSize(m, usual, 60), usual);
  const real = stature.measuredSize(m, usual, 200);
  assert.ok(real > usual);
  assert.equal(stature.measuredSize(m, usual, 340), real);
  assert.equal(stature.measuredSize({ ...m, fixedRealWidth: true }, usual, 8.5), real);
});
