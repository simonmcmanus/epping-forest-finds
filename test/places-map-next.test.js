const test = require("node:test");
const assert = require("node:assert");

// A square town of side 10 with its west side at `x`, its outline in points 1 apart, as borders.js leaves two neighbours: the very same points.
const square = (x, y = 0) => {
  const side = Array.from({ length: 10 }, (_, i) => i);
  const poly = [
    ...side.map((i) => [x + i, y]), ...side.map((i) => [x + 10, y + i]),
    ...side.map((i) => [x + 10 - i, y + 10]), ...side.map((i) => [x, y + 10 - i]),
  ];
  return { poly, c: [x + 5, y + 5] };
};

test("next to a town is one that shares its border, or has the next station on its line, and no other", async () => {
  const { neighbours } = await import("../places-map/src/next.js");
  // west | middle | east, then a town apart with a station on the line, and one that only meets the middle at a corner
  const towns = [square(0), square(10), square(20), square(50), square(20, 10)];
  const stations = [
    { town: 1, dist: { Line: 10 } },
    { town: null, dist: { Line: 20 } },
    { town: 3, dist: { Line: 30 } },
    { town: 0, dist: { Other: 1 } },
    { town: 2, dist: {} },
  ];
  const near = neighbours(towns, stations);
  const of = (i) => near[i].map((n) => n.town).sort();
  assert.deepStrictEqual(of(1), [0, 2, 3]);
  assert.deepStrictEqual(of(3), [1]);
  assert.deepStrictEqual(of(0), [1]);
  const east = near[1].find((n) => n.town === 2);
  assert.strictEqual(east.at[0], 20, "the way to a neighbour leaves by the border that the two share");
  assert.strictEqual(near[1].find((n) => n.town === 3).line, true);
  assert.strictEqual(near[1].find((n) => n.town === 3).at[0], 20, "and to the next station's town by the side that is towards it");
});

test("a mobile edge hint is chosen only for a real pan towards a neighbouring edge, with hysteresis", async () => {
  const { neighbours, edgeNeighbour } = await import("../places-map/src/next.js");
  const towns = [square(0), square(10), square(20), square(10, 10)];
  const near = neighbours(towns, [])[1], home = [15, 5];
  const which = (at, px = 100, held = null) => edgeNeighbour(near, home, at, px, held);
  assert.strictEqual(which(home), null);
  assert.strictEqual(which([16, 5]), null, "not close to an edge");
  assert.strictEqual(which([19, 5], 10), null, "not a deliberate spatial pan");
  assert.strictEqual(which([19, 5]), 2);
  assert.strictEqual(which([11, 5]), 0);
  assert.strictEqual(which([15, 9]), 3);
  assert.strictEqual(which([17.6, 5], 100, 2), 2, "small reverse motion does not flash the label");
  assert.strictEqual(which([17.6, 5]), null, "must get further towards the edge to reveal anew");
  assert.strictEqual(which([16, 5], 100, 2), null, "returning far enough hides it");
  assert.strictEqual(which([11, 5], 100, 2), 0, "the old direction cannot follow the camera across town");
});

test("a mobile edge hint has no seat rather than take a pin's tap, while the old desktop costs still apply", async () => {
  const { seats } = await import("../places-map/src/next.js");
  const finder = seats(), box = { x: 8, y: 8, w: 160, h: 44 };
  finder.land(box, []);
  const q = { w: 144, h: 44, e: [150, 30], u: [1, 0], there: false, x: 0, y: 0 };
  const pin = [[box.x, box.y, box.w, box.h, 10000]];
  assert.ok(finder.seat(q, pin, [], () => false), "wide-screen cost-based fallback remains");
  assert.strictEqual(finder.seat(q, pin, [], () => false, true), false);
  assert.strictEqual(finder.seat(q, [], [], () => true, true), false, "a hit test also vetoes the seat");
  assert.ok(finder.seat(q, [], [], () => false, true), "a clear mobile seat is usable");
});

// The twelve towns' own outlines, and who is next to each, on the clear part of a phone's and of a desktop's map.
const NEXT = {
  "buckhurst-hill": ["loughton", "chingford", "woodford"],
  chingford: ["loughton", "buckhurst-hill", "woodford", "walthamstow", "high-beach"],
  epping: ["theydon-bois"],
  "high-beach": ["loughton", "theydon-bois", "chingford", "waltham-abbey"],
  leyton: ["leytonstone", "walthamstow"],
  leytonstone: ["wanstead", "walthamstow", "leyton"],
  loughton: ["buckhurst-hill", "theydon-bois", "chingford", "high-beach"],
  "theydon-bois": ["loughton", "epping", "high-beach"],
  "waltham-abbey": ["high-beach"],
  walthamstow: ["chingford", "woodford", "wanstead", "leytonstone", "leyton"],
  wanstead: ["woodford", "leytonstone", "walthamstow"],
  woodford: ["buckhurst-hill", "chingford", "wanstead", "walthamstow"],
};
const CLEAR = {
  "393x700 with the sheet half up": { x: 8, y: 8, w: 377, h: 190 },
  "375x667": { x: 8, y: 8, w: 359, h: 180 },
  "393x852 under a 59px status bar": { x: 8, y: 67, w: 377, h: 190 },
  "desktop 1280x800": { x: 8, y: 80, w: 850, h: 712 },
};

for (const [screen, box] of Object.entries(CLEAR)) {
  test(`every neighbour of every town has its button wholly in the clear part, on the side it is on: ${screen}`, async () => {
    const { seats } = await import("../places-map/src/next.js");
    const { towns } = require("../data/towns.json");
    const at = (town) => [town.centre.lon * 0.62, -town.centre.lat];
    const finder = seats();
    for (const town of towns) {
      const points = town.border.map(([lon, lat]) => [lon * 0.62, -lat]);
      const xs = points.map((p) => p[0]);
      const ys = points.map((p) => p[1]);
      const k = Math.min((box.w * 0.9) / (Math.max(...xs) - Math.min(...xs)), (box.h * 0.95) / (Math.max(...ys) - Math.min(...ys)));
      const mid = [(Math.max(...xs) + Math.min(...xs)) / 2, (Math.max(...ys) + Math.min(...ys)) / 2];
      const seen = (p) => [box.x + box.w / 2 + (p[0] - mid[0]) * k, box.y + box.h / 2 + (p[1] - mid[1]) * k];
      finder.land(box, [Float32Array.from(points.flatMap(seen))]);
      const placed = [];
      for (const slug of NEXT[town.slug]) {
        const to = at(towns.find((t) => t.slug === slug));
        const from = at(town);
        const long = Math.hypot(to[0] - from[0], to[1] - from[1]);
        const u = [(to[0] - from[0]) / long, (to[1] - from[1]) / long];
        const exit = points.reduce((best, p) => (Math.hypot(p[0] - to[0], p[1] - to[1]) < Math.hypot(best[0] - to[0], best[1] - to[1]) ? p : best));
        const q = { slug, w: slug.length > 11 ? 176 : 144, h: 44, e: seen(exit), u, there: false, x: 0, y: 0 };
        assert.ok(finder.seat(q, [], placed, () => false), `${town.slug}: no room for ${slug}`);
        assert.ok(q.x >= box.x && q.y >= box.y && q.x + q.w <= box.x + box.w + 0.01 && q.y + q.h <= box.y + box.h + 0.01, `${town.slug}: ${slug} is out of the clear part`);
        for (const p of placed) assert.ok(q.x >= p.x + p.w || p.x >= q.x + q.w || q.y >= p.y + p.h || p.y >= q.y + q.h, `${town.slug}: ${slug} over ${p.slug}`);
        // Where a rim is full one stands round the corner from its way, never across the map from it.
        const [vx, vy] = [q.x + q.w / 2 - box.x - box.w / 2, q.y + q.h / 2 - box.y - box.h / 2];
        assert.ok(vx * u[0] + vy * u[1] > -0.25 * Math.hypot(vx, vy), `${town.slug}: ${slug} is on the other side of the map`);
        placed.push(q);
      }
    }
  });
}

test("one keeps its place as the map moves a little, and slides along the rim after its way", async () => {
  const { seats } = await import("../places-map/src/next.js");
  const finder = seats();
  const box = CLEAR["393x700 with the sheet half up"];
  finder.land(box, []);
  const q = { w: 144, h: 44, e: [700, 60], u: [1, 0], there: false, x: 0, y: 0 };
  finder.seat(q, [], [], () => false);
  q.there = true;
  for (const y of [66, 72, 80, 90]) {
    const before = q.y;
    q.e = [700, y];
    finder.seat(q, [], [], () => false);
    assert.strictEqual(q.x + q.w, box.x + box.w, "held at the rim");
    assert.ok(q.y >= before && q.y - before <= 12, "slides");
  }
});

test("one whose edge is out of view stands at the rim, not among what is on the map", async () => {
  const { seats } = await import("../places-map/src/next.js");
  const finder = seats();
  const box = CLEAR["393x700 with the sheet half up"];
  finder.land(box, []);
  // Its way is off to the lower right, and a control takes the corner there.
  const q = { w: 144, h: 44, e: [700, 500], u: [0.8, 0.6], there: false, x: 0, y: 0 };
  assert.ok(finder.seat(q, [[box.x + box.w - 150, box.y + box.h - 60, 150, 60]], [], () => false));
  assert.ok(q.x <= box.x + 1 || q.y <= box.y + 1 || q.x + q.w >= box.x + box.w - 1 || q.y + q.h >= box.y + box.h - 1);
});
