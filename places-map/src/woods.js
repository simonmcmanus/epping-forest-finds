/* The live trees of the whole forest seen from far off, where they are larger than life: which of a town's trees they are, and how tall
   each can be there. One that would hide a main road, a lake, a green, a station, houses or the front of a landmark, seen from
   where the forest rests, is less tall, and one with no room at all stays as small as it is painted. Worked out when the bundle is
   built (scripts/build-places-map.js), so a phone only reads it. */
import { YAW } from './constants.js';
import { unpack } from './detail.js';
import { plan } from './planting.js';
import { shapes } from './shapes.js';
import { PAINTED, wide } from './stature.js';
import { box, distLine, inPoly, lerp, rnd, smooth } from './util.js';

/* the tallest is worked out for the phone's, which are the largest */
const { crowns: TALL, roads } = PAINTED[0];
/* the trees of the woods that are this far apart stand there, in map units */
const APART = 0.8;
/* how far up the map what a tree hides goes, for each unit of its height, and where its crown is: across, and up */
const BACK = 1.1;
const CROWN = [[0, 0.3], [-0.24, 0.46], [0.24, 0.46], [0, 0.6], [-0.34, 0.64], [0.34, 0.64], [-0.22, 0.85], [0.22, 0.85], [0, 0.96]];
/* the sizes that are tried, against what a tree is to have */
const TRIED = [1, 0.88, 0.76, 0.64, 0.53];
/* Single trees here and there in the open land and along the roads: how far they are from each other at least, and how tall. They keep to
   some parts of the land and leave the others open, or they would be dots all over it */
const LONE = 3.1;
const LONELY = 1.18;
const parts = (x, y) => 0.5 + 0.25 * (Math.sin(x * 0.31 + y * 0.17 + 1) + Math.sin(y * 0.37 - x * 0.13 + 4));

const [co, si] = [Math.cos(YAW), Math.sin(YAW)];
const view = (x, y) => [x * co - y * si, x * si + y * co];
const unview = (X, Y) => [X * co + Y * si, -X * si + Y * co];

/* `file(slug)` is a town's own file. The answer is, for a town, which of its trees stand there, in their order, and how tall */
export function woods(file) {
  const W = shapes();
  plan(W);
  const water = W.water.map((o) => ({ o, box: box(o) }));
  const line = W.routes.flatMap((r) => r.up);
  const patch = (X, Y) => 0.5 + 0.5 * Math.sin(X * 0.43 + Y * 0.61) * Math.cos(Y * 0.37 - X * 0.19);
  const on = (b, x, y, pad) => x > b[0] - pad && x < b[2] + pad && y > b[1] - pad && y < b[3] + pad;
  return (slug) => {
    const t = W.towns.find((q) => q.slug === slug);
    const { trees: w, ways, homes: h } = unpack(Uint8Array.from(file(slug)).buffer);
    const main = ways.filter((v) => v.kind < 4).map((v) => ({ ...v, half: wide(v.kind, roads) / 2 }));
    /* the houses that are painted there, by where they are */
    const homes = new Map();
    const key = (x, y) => `${Math.floor(x)},${Math.floor(y)}`;
    for (let i = 0; i < h.n; i++) if (h.gap[i] >= PAINTED[0].homes) (homes.get(key(h.x[i], h.y[i])) || homes.set(key(h.x[i], h.y[i]), []).get(key(h.x[i], h.y[i]))).push([h.x[i], h.y[i]]);
    const lived = (x, y, r) => [-1, 0, 1].some((i) => [-1, 0, 1].some((j) => homes.get(key(x + i, y + j))?.some(([a, b]) => Math.hypot(a - x, b - y) < r)));
    const marks = W.marks.map((m) => m.v);
    /* does a tree this high hide something that is to be seen? `houses`: how much of its crown may be before some */
    const hides = (x, y, high, houses) => {
      const [X, Y] = view(x, y);
      let over = 0;
      for (const [a, b] of CROWN) {
        const [U, V] = [X + a * high, Y - b * high * BACK];
        if (marks.some((o) => Y > o.Y - 0.3 && Math.abs(U - o.X) < o.w * 0.9 && V < o.Y - o.up * 0.1 && V > o.Y - o.up)) return true;
        const [u, v] = unview(U, V);
        if (main.some((r) => on(r.box, u, v, 1) && distLine(u, v, r.p) < r.half * 0.8)) return true;
        if (W.stations.some((s) => Math.hypot(s.p[0] - u, s.p[1] - v) < 1.3)) return true;
        if (water.some((r) => on(r.box, u, v, 0.15) && (inPoly(u, v, r.o) || distLine(u, v, r.o, true) < 0.15))) return true;
        if (W.onGreen(u, v, 0.05)) return true;
        /* crowns lean over the railway in places, so that it goes through trees and yet can be followed */
        if (patch(X, Y) < 0.66 && line.some((q) => Math.hypot(q[0] - u, q[1] - v) < 0.55)) return true;
        if (lived(u, v, 0.22)) over++;
      }
      return over > houses;
    };
    const found = [];
    const byRoad = (x, y) => main.some((r) => on(r.box, x, y, 1.5) && distLine(x, y, r.p) < r.half + 0.75);
    for (let i = 0; i < w.n; i++) {
      if (!w.wood[i] || w.gap[i] < APART) continue;
      const [x, y] = [w.x[i], w.y[i]];
      /* the further apart the taller, so that a wood has large trees and smaller ones between */
      const most = lerp(0.84, 1.06, smooth(APART, 1.25, w.gap[i]));
      const k = TRIED.find((v) => !hides(x, y, v * most * TALL, 2));
      found.push({ i, x, y, tall: k ? k * most : 0 });
    }
    /* the open land's: those by a road first */
    const lone = [];
    const open = Array.from({ length: w.n }, (_, i) => i).filter((i) => i < w.near && !w.wood[i] && !w.row[i]);
    const order = open.map((i) => ({ i, x: w.x[i], y: w.y[i], road: byRoad(w.x[i], w.y[i]) })).map((q) => ({ ...q, first: rnd(q.x, q.y) + (q.road ? 0 : 0.6) })).sort((a, b) => a.first - b.first);
    for (const q of order) {
      if (!q.road && parts(q.x, q.y) < 0.52) continue;
      if (lone.some((o) => Math.hypot(o.x - q.x, o.y - q.y) < LONE) || found.some((o) => Math.hypot(o.x - q.x, o.y - q.y) < 1.2)) continue;
      if (line.some((p) => Math.hypot(p[0] - q.x, p[1] - q.y) < 1.1) || distLine(q.x, q.y, t.poly, true) < 0.8) continue;
      const most = LONELY * lerp(0.85, 1.12, rnd(q.y, q.x));
      const k = TRIED.slice(0, 4).find((v) => !hides(q.x, q.y, v * most * TALL * 0.74, 0));
      if (k) lone.push({ i: q.i, x: q.x, y: q.y, tall: k * most });
    }
    return [...found, ...lone].sort((a, b) => a.i - b.i).map(({ i, tall }) => ({ i, tall }));
  };
}
