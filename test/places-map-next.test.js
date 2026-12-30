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
