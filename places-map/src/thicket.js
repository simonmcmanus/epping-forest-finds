/* The trees of a wood that are only there from close to. A town's file has one for every 40 m or so, and from further off each stands, larger
   than life, for those round it. From near a tree is as large as it is (treeSize, stature.js), and these come up between, or a wood would be
   a lawn with trees on it. They are planted here, as the file would be four times as long with them. */
import { AGAINST } from './constants.js';
import { lerp, rnd, squares } from './util.js';

/* one in each square of a grid this wide, and no nearer than this to another tree. A wood goes this far on past its last tree */
const CELL = 0.215;
const ROOM = 0.12;
const REACH = 0.32;
/* they come up one after another, as there is room for trees this far apart */
const GAPS = [0.155, 0.24];
/* what they keep off is marked on squares: each street and path on ones this wide, and the edge of the land on wider ones */
const FINE = 0.055;
const EDGE = 0.4;

/* `plan` as unpack gives it, with the trees of its woods between the others, after all of those that are there from further off (`first` of
   them) and before the recorded ones that are there from close to only, which stay the last (from `near`). `wet(x, y, pad)`: is there water? */
export async function thicken(plan, poly, turn, wet = () => false) {
  const { trees: w, ways } = plan;
  const key = (x, y, cell) => Math.floor(x / cell) * 65536 + Math.floor(y / cell);
  /* the squares that a line goes through, and those beside them */
  const along = (into, p, wide) => {
    for (let i = 1; i < p.length; i++) {
      const [a, b] = [p[i - 1], p[i]];
      const parts = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / wide) || 1;
      for (let k = 0; k <= parts; k++) {
        const x = lerp(a[0], b[0], k / parts), y = lerp(a[1], b[1], k / parts);
        into.mark(x, y);
        into.mark(x + wide, y);
        into.mark(x - wide, y);
        into.mark(x, y + wide);
        into.mark(x, y - wide);
      }
    }
  };
  const ring = [...poly, poly[0]];
  const [kept, edge] = [squares(ways.map((v) => v.p), FINE), squares([ring], EDGE)];
  for (const [i, v] of ways.entries()) {
    along(kept, v.p, FINE);
    if (i % 10 === 9) await turn();
  }
  along(edge, ring, EDGE);
  await turn();
  const near = new Map();
  const rows = [];
  for (let i = 0; i < w.n; i++) {
    if (w.row[i]) rows.push(i);
    const k = key(w.x[i], w.y[i], REACH);
    if (near.has(k)) near.get(k).push(i);
    else near.set(k, [i]);
    if (i % 500 === 499) await turn();
  }
  /* the nearest of the file's trees, and how far it is */
  const beside = (x, y) => {
    let [best, off] = [-1, REACH];
    for (let a = -1; a < 2; a++)
      for (let b = -1; b < 2; b++)
        for (const i of near.get(key(x + a * REACH, y + b * REACH, REACH)) || []) {
          const d = Math.hypot(w.x[i] - x, w.y[i] - y);
          if (d < off) [best, off] = [i, d];
        }
    return [best, off];
  };
  const against = (x, y) => rows.some((i) => Math.hypot(w.x[i] - x, w.y[i] - y) < AGAINST);
  const seen = new Set();
  const more = { x: [], y: [], gap: [], kind: [], wood: [], row: [], own: [] };
  for (let i = 0; i < w.n; i++) {
    if (i % 15 === 14) await turn();
    if (!w.wood[i]) continue;
    const [u, v] = [Math.floor(w.x[i] / CELL), Math.floor(w.y[i] / CELL)];
    for (let a = -1; a < 2; a++)
      for (let b = -1; b < 2; b++) {
        const square = (u + a) * 65536 + v + b;
        if (seen.has(square)) continue;
        seen.add(square);
        const [x, y] = [(u + a + 0.2 + rnd(u + a, v + b) * 0.6) * CELL, (v + b + 0.2 + rnd(v + b, u + a) * 0.6) * CELL];
        if (kept.has(x, y) || edge.has(x, y)) continue;
        const [by, off] = beside(x, y);
        if (by < 0 || off < ROOM || !w.wood[by] || wet(x, y, FINE) || against(x, y)) continue;
        more.x.push(x);
        more.y.push(y);
        more.gap.push(lerp(...GAPS, rnd(x, y)));
        more.kind.push(w.kind[by]);
        more.wood.push(1);
        more.row.push(0);
        more.own.push(0);
      }
  }
  const [first, added] = [w.near, more.x.length];
  const both = Object.fromEntries(Object.entries(more).map(([name, list]) => {
    const all = new w[name].constructor(w.n + added);
    all.set(w[name].subarray(0, first));
    all.set(list, first);
    all.set(w[name].subarray(first), first + added);
    return [name, all];
  }));
  return { ...plan, trees: { ...both, n: w.n + added, first, near: first + added } };
}
