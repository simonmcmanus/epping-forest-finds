// Which finds the ahead view shows (js/nearby-ahead.js), as pure rules. Offsets are metres: `at(metres, bearing)` from the reader.
const test = require("node:test");
const assert = require("node:assert/strict");
const { chooseAheadFinds, asideWorthSaying, aheadHeldScale, aheadHeldUp, aheadChoiceStale, aheadPinGroups } = require("../js/nearby-ahead.js");

const at = (name, metres, bearing) => {
  const r = bearing * Math.PI / 180;
  return { item: name, x: metres * Math.sin(r), y: -metres * Math.cos(r) };
};

// A flat phone map, 160px either side of the dot and 240px ahead of it.
function choose(points, { heading = 0, held = [], ...rest } = {}) {
  const chosen = chooseAheadFinds(points, {
    rotationDeg: -heading, metresPerUnit: 1, belowUnits: 6, held: new Set(held),
    fit: (x, y) => Math.min(x ? 160 / Math.abs(x) : Infinity, y < 0 ? 240 / -y : Infinity), ...rest,
  });
  return { ...chosen, names: chosen.finds.map((find) => find.point.item) };
}

test("shows the five nearest finds ahead and no more", () => {
  const points = [90, 50, 70, 60, 100, 80, 110].map((metres) => at(`m${metres}`, metres, 5));
  const { names, scale } = choose(points);
  assert.deepEqual(names, ["m50", "m60", "m70", "m80", "m90"]);
  assert.ok(Math.abs(scale - 240 / (90 * Math.cos(5 * Math.PI / 180))) < 1e-9, "as close as showing the fifth allows");
});

test("only finds in front of where the phone points are shown, and the nearest one elsewhere is named", () => {
  const points = [at("ahead", 60, 90), at("side", 45, 20), at("behind", 30, 270), at("edge", 70, 160)];
  const { names, elsewhere } = choose(points, { heading: 90 });
  assert.deepEqual(names, ["ahead", "side", "edge"]);
  assert.equal(elsewhere.point.item, "behind");
  assert.equal(Math.round(elsewhere.metres), 30);
  assert.deepEqual(choose(points, { heading: 270 }).names, ["behind"]);
});

test("a find to the side needs more room than one the same distance dead ahead, so it ranks after it", () => {
  assert.deepEqual(choose([at("wide", 100, 70), at("straight", 110, 0)]).names, ["straight", "wide"]);
});

test("a fourth or fifth find far past the others is left out, a close fifth is not", () => {
  const near = [at("a", 50, 0), at("b", 55, 0), at("c", 60, 0)];
  assert.deepEqual(choose([...near, at("far", 160, 0)]).names, ["a", "b", "c"]);
  assert.deepEqual(choose([...near, at("d", 140, 0)]).names, ["a", "b", "c", "d"]);
  assert.deepEqual(choose([at("a", 50, 0), at("far", 300, 0)]).names, ["a", "far"], "with fewer than three it still reaches");
});

test("the map never closes in past 40 metres of ground ahead", () => {
  const { scale, names } = choose([at("a", 15, 0), at("b", 20, 0)]);
  assert.equal(names.length, 2);
  assert.equal(scale, 240 / 40);
});

test("a find within a few steps counts as ahead whatever its bearing, unless the map cannot show it", () => {
  assert.deepEqual(choose([at("beside", 11, 95)]).names, ["beside"]);
  assert.deepEqual(choose([at("underfoot", 5, 180)]).names, ["underfoot"]);
  const behind = choose([at("behind", 11, 180)]);
  assert.deepEqual(behind.names, []);
  assert.equal(behind.elsewhere.point.item, "behind");
});

test("with nothing ahead there is no scale to fit, only what lies elsewhere", () => {
  const { names, scale, elsewhere } = choose([at("behind", 80, 180)]);
  assert.deepEqual(names, []);
  assert.equal(scale, null);
  assert.equal(elsewhere.point.item, "behind");
});

test("reaching beyond the radius takes the nearest find and only those about as far, never wider than the forest", () => {
  const points = [at("a", 900, 0), at("b", 1000, 0), at("c", 1600, 0)];
  assert.deepEqual(choose(points, { keep: 1, straggler: 1.25 }).names, ["a", "b"]);
  assert.deepEqual(choose(points, { keep: 1, straggler: 1.25, minScale: 240 / 500 }).names, []);
});

test("the same place listed under two filters is one find", () => {
  assert.deepEqual(choose([at("pub", 50, 0), at("pub", 50, 0), at("b", 60, 0)]).names, ["pub", "b"]);
});

test("a find ahead that loses its place to five others though nearer than one of them is named, not forgotten", () => {
  // 74 degrees round, 72 m away: the map would have to be wider for it than for a find 90 m straight ahead.
  const points = [50, 60, 70, 80, 90].map((metres) => at(`m${metres}`, metres, 0)).concat(at("aside", 72, 74), at("behind", 95, 180));
  const { names, elsewhere } = choose(points);
  assert.deepEqual(names, ["m50", "m60", "m70", "m80", "m90"]);
  assert.equal(elsewhere.point.item, "aside");
  assert.equal(Math.round(elsewhere.metres), 72);
  assert.equal(choose([...points, at("closer", 15, 180)]).elsewhere.point.item, "closer", "what is behind comes first");
  assert.equal(choose([...points.slice(0, 5), at("sixth", 95, 0)]).elsewhere, null, "a find past the ones shown is not");
});

test("a find ahead that lost its place never hides one behind that is worth mentioning", () => {
  const ahead = (list) => list.map((metres) => at(`m${metres}`, metres, 0));
  const close = [...ahead([9, 9.5, 10, 10.5, 11]), at("aside", 8, 74)];
  assert.equal(choose(close).elsewhere.point.item, "aside");
  assert.equal(choose([...close, at("behind", 18, 180)]).elsewhere.point.item, "behind", "within 20 m, though past every find ahead");
  const near = [...ahead([25, 30, 35, 40, 42]), at("aside", 30, 74)];
  assert.equal(choose([...near, at("behind", 25, 180)]).elsewhere.point.item, "aside", "behind but more than 20 m off");
});

test("something out of view is said only when it is within 20 m, whatever is ahead", () => {
  assert.equal(asideWorthSaying(19, false), true);
  assert.equal(asideWorthSaying(25, false), false);
  assert.equal(asideWorthSaying(900, false), false);
  assert.equal(asideWorthSaying(undefined, false), false);
});

test("the pill does not blink at the 20 m line", () => {
  assert.equal(asideWorthSaying(21, true), true);
  assert.equal(asideWorthSaying(23, true), false);
});

test("a whole forest of finds is gone through without working out the fit of each, and none that belongs is missed", () => {
  let seed = 7;
  const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const forest = Array.from({ length: 25000 }, (_, i) => at(`t${i}`, 700 + random() * 9000, random() * 360));
  const fit = (x, y) => Math.min(x ? 160 / Math.abs(x) : Infinity, y < 0 ? 240 / -y : Infinity);
  for (const heading of [0, 100, 250]) {
    let fits = 0;
    const { names } = choose(forest, { heading, keep: 1, straggler: 1.25, fit: (x, y) => { fits += 1; return fit(x, y); } });
    assert.ok(fits < 1500, `${fits} fits worked out`);
    const ranked = forest.map((point) => {
      const r = -heading * Math.PI / 180;
      const x = point.x * Math.cos(r) - point.y * Math.sin(r);
      const y = point.x * Math.sin(r) + point.y * Math.cos(r);
      return { item: point.item, scale: Math.abs(Math.atan2(x, -y)) <= 75 * Math.PI / 180 ? fit(x, y) : 0 };
    }).sort((a, b) => b.scale - a.scale);
    assert.deepEqual(names, ranked.slice(0, 5).filter((find) => find.scale * 1.25 >= ranked[0].scale).map((find) => find.item));
  }
});

test("the zoom is kept while the new finds fit it, and given up as soon as one would not", () => {
  // A tall map: 700px of it ahead of the dot. Drawn with 4% to spare inside the held scale; hold within 13%.
  const tall = { fit: (x, y) => Math.min(x ? 160 / Math.abs(x) : Infinity, y < 0 ? 700 / -y : Infinity) };
  const next = (metres, held) => {
    const { scale, finds } = choose([at("a", 60, 0), at("far", metres, 0)], tall);
    const drawn = aheadHeldScale(scale, held, 0.13, 0.04) * 0.96;
    return { drawn, top: 700 - Math.max(...finds.map((find) => find.metres)) * drawn };
  };
  const first = next(100, null).drawn / 0.96;
  const farther = next(113, first);
  assert.ok(farther.top >= 0, `the farther find is on the map, not ${-farther.top}px off the top of it`);
  assert.equal(next(103, first).drawn, first * 0.96, "a little farther still fits: no zoom");
  assert.equal(next(90, first).drawn, first * 0.96, "a little nearer: the map does not creep in");
  assert.ok(next(80, first).drawn > first, "much nearer: it does");
});

test("a jittering heading and GPS fix leave the same finds on the map", () => {
  const spots = [[50, 74], [60, 0], [65, 10], [70, -20], [80, 30], [81, 5], [82, -5]];
  const points = spots.map(([metres, bearing], i) => at(`p${i}`, metres, bearing));
  const first = choose(points).names;
  for (const [turn, dx, dy] of [[3, 1, 1], [-3, -1, 2], [2, 2, -1], [-4, 0, 1]]) {
    const moved = points.map((point) => ({ ...point, x: point.x - dx, y: point.y - dy }));
    assert.deepEqual(choose(moved, { heading: turn, held: first }).names.sort(), [...first].sort(), `turned ${turn}, moved ${dx},${dy}`);
  }
});

test("a newcomer takes a held find's place only when it is clearly nearer", () => {
  const held = [50, 60, 70, 80, 100].map((metres) => at(`m${metres}`, metres, 0));
  const names = held.map((point) => point.item);
  assert.ok(choose([...held, at("new", 92, 0)], { held: names }).names.includes("m100"));
  const swapped = choose([...held, at("new", 82, 0)], { held: names }).names;
  assert.ok(swapped.includes("new") && !swapped.includes("m100"));
});

test("a choice is held until the phone turns 10 degrees, the reader walks 4 metres, or the list, map area or tilt changes", () => {
  const source = [];
  const was = { source, heading: 355, x: 0, y: 0, metresPerUnit: 1, beta: 30, width: 390, height: 300, rectStep: 4, at: 0 };
  const stale = (change, turning = false) => aheadChoiceStale(was, { ...was, at: 1000, phoneBeta: 30, drawnBeta: 30, ...change }, turning);
  assert.equal(stale({}), false);
  assert.equal(stale({ heading: 3 }), false);
  assert.equal(stale({ heading: 6 }), true);
  assert.equal(stale({ x: 3 }), false);
  assert.equal(stale({ x: 3, y: 3 }), true);
  assert.equal(stale({ phoneBeta: 33, drawnBeta: 33 }), false);
  assert.equal(stale({ phoneBeta: 36, drawnBeta: 36 }), true);
  assert.equal(stale({ phoneBeta: 36, drawnBeta: 32 }), false, "a phone that bobs takes the map with it only a little");
  assert.equal(stale({ phoneBeta: 32, drawnBeta: 0 }), false, "the map is still tilting up to the pitch it was made for");
  assert.equal(stale({ phoneBeta: 0, drawnBeta: 20 }), true, "the phone came back down before the map got there");
  assert.equal(stale({ height: 260 }), true);
  assert.equal(stale({ source: [] }), true);
  assert.equal(aheadChoiceStale(null, was, false), true);
  assert.equal(stale({ heading: 90, at: 100 }, true), false, "a phone mid-turn is not answered on every reading");
  assert.equal(stale({ heading: 90, at: 100 }, false), true, "one that has stopped is");
});

test("a turning phone gets its new finds within an eighth of a second, and no more often than that, however it is pitched", () => {
  const source = [];
  const was = { source, heading: 0, x: 0, y: 0, metresPerUnit: 1, beta: 30, width: 390, height: 300, rectStep: 4, at: 0 };
  const stale = (change, turning) => aheadChoiceStale(was, { ...was, phoneBeta: 30, drawnBeta: 30, ...change }, turning);
  assert.equal(stale({ heading: 90, at: 130 }, true), true);
  assert.equal(stale({ heading: 90, at: 60 }, true), false);
  assert.equal(stale({ heading: 20, phoneBeta: 36, drawnBeta: 36, at: 60 }, true), false, "a pitch change mid-turn waits too");
  assert.equal(stale({ heading: 20, phoneBeta: 36, drawnBeta: 36, at: 130 }, true), true);
  assert.equal(stale({ phoneBeta: 36, drawnBeta: 36, at: 60 }, false), true, "a phone that is not turning is answered at once");
  assert.equal(stale({ x: 9, at: 60 }, true), true, "walking on is not held back");
});

test("a close find behind the reader is chosen with ground to spare, and chosen again before walking on takes it off the map", () => {
  const behind = (metres) => [at("ahead", 50, 0), at("behind", metres, 180)];
  assert.ok(choose(behind(3)).names.includes("behind"));
  assert.ok(!choose(behind(5.2)).names.includes("behind"), "under 1 m short of the bottom of the map is too close to it to start");
  assert.ok(choose(behind(5.2), { held: ["behind"] }).names.includes("behind"), "one already shown stays a little longer");
  assert.ok(!choose(behind(5.7), { held: ["behind"] }).names.includes("behind"));
  const { roomMetres } = choose(behind(3));
  const was = { source: null, heading: 0, x: 0, y: 0, metresPerUnit: 1, beta: 0, width: 390, height: 300, rectStep: 4, at: 0, roomMetres };
  assert.equal(aheadChoiceStale(was, { ...was, phoneBeta: 0, drawnBeta: 0, y: -2.5 }, false), false);
  assert.equal(aheadChoiceStale(was, { ...was, phoneBeta: 0, drawnBeta: 0, y: -3.5 }, false), true);
});

const tip = (item, x, y) => ({ item, x, y });

test("finds whose pointers stand clearly apart are never one marker, however close", () => {
  assert.deepEqual(aheadPinGroups([tip("a", 0, 0), tip("b", 17, 0), tip("c", 0, 17), tip("d", 17, 17)]), [[0], [1], [2], [3]]);
});

test("finds on practically the same spot are one marker, and a row of them is not chained into one", () => {
  assert.deepEqual(aheadPinGroups([tip("a", 0, 0), tip("b", 10, 5)]), [[0, 1]]);
  assert.deepEqual(aheadPinGroups([tip("a", 0, 0), tip("b", 12, 0), tip("c", 24, 0), tip("d", 36, 0)]), [[0, 1], [2, 3]]);
});

test("a pair at the limit does not part and rejoin while the map turns a little", () => {
  const apart = (px, held) => aheadPinGroups([tip("a", 0, 0), tip("b", px, 0)], held).length;
  const one = new Map([["a", ["a", "b"]]]);
  const two = new Map([["a", ["a"]], ["b", ["b"]]]);
  assert.equal(apart(17, one), 1);
  assert.equal(apart(17, two), 2);
  assert.equal(apart(21, one), 2);
  assert.equal(apart(15, two), 1);
});

test("the view is entered above 25 degrees and left below 15, so a phone held between them does not flip it", () => {
  assert.equal(aheadHeldUp(false, 0), false);
  assert.equal(aheadHeldUp(false, 25), false);
  assert.equal(aheadHeldUp(false, 26), true);
  assert.equal(aheadHeldUp(true, 16), true);
  assert.equal(aheadHeldUp(false, 24), false);
  assert.equal(aheadHeldUp(true, 15), true);
  assert.equal(aheadHeldUp(true, 14), false);
});
