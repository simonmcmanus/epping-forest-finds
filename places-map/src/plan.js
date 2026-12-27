import { inPoly, rnd } from './util.js';
/* What the bytes of a house and of a tree stand for: the same in a town's own file (detail.js) and in the whole forest's (sketch.js) */
export const METRE = 1 / 111.2;
export const gapOf = (v) => 0.04 * Math.exp(v / 64);

/* `h` has their places; `byte[k](j)` is the k-th byte of the j-th of them */
export function homesOf(h, byte) {
  for (const key of ['long', 'short', 'an', 'gap', 'from', 'off']) h[key] = new Float32Array(h.n);
  for (const key of ['kind', 'levels', 'road']) h[key] = new Uint8Array(h.n);
  const [long, short, an, gap, from, off, is] = byte;
  for (let j = 0; j < h.n; j++) {
    h.long[j] = long(j) * 0.5 * METRE;
    h.short[j] = short(j) * 0.5 * METRE;
    h.an[j] = (an(j) / 256) * Math.PI;
    h.gap[j] = gapOf(gap(j));
    h.from[j] = (from(j) / 128) * Math.PI;
    h.off[j] = off(j) / 400;
    h.kind[j] = is(j) & 3;
    h.levels[j] = (is(j) >> 2) & 7;
    h.road[j] = 1 + (is(j) >> 5);
  }
}
/* A town's plan without what would stand in the foot of a building that has been moved or enlarged (buildings.js): a house or
   a tree whose place is `under` it, and a large building whose middle is or that it stands on */
export function without(plan, under) {
  /* the trees of a known row, such as the oaks across Theydon Bois' green, stand whatever is built large beside them */
  const kept = (o) => Array.from({ length: o.n }, (_, i) => i).filter((i) => o.row?.[i] || !under.some((u) => u.at(o.x[i], o.y[i], o.short?.[i])));
  const only = (o, list) => Object.fromEntries(Object.entries(o).map(([key, v]) => [key, v?.length === o.n ? (ArrayBuffer.isView(v) ? v.constructor.from(list, (i) => v[i]) : list.map((i) => v[i])) : v]));
  const [homes, trees] = [kept(plan.homes), kept(plan.trees)];
  const below = (n) => trees.filter((i) => i < n).length;
  const { near = plan.trees.n, first = plan.trees.n } = plan.trees;
  const middle = (p) => p.reduce(([x, y], q) => [x + q[0] / p.length, y + q[1] / p.length], [0, 0]);
  return {
    ...plan,
    homes: { ...only(plan.homes, homes), n: homes.length },
    trees: { ...only(plan.trees, trees), n: trees.length, near: below(near), first: below(first) },
    shapes: plan.shapes.filter((o) => !under.some((u) => u.at(...middle(o.p)) || inPoly(...u.foot, o.p))),
  };
}
/* how large a recorded tree is, by the two bits for that */
const SIZES = [1, 0.8, 0.62, 0.48];
export function treesOf(w, [is, gap]) {
  w.gap = new Float32Array(w.n);
  w.kind = new Uint8Array(w.n);
  w.wood = new Uint8Array(w.n);
  /* one of a row along a road (scripts/build-tree-rows.js), which has a size and a distance of its own (rowGap, stature.js) */
  w.row = new Uint8Array(w.n);
  /* 0 for one that is made up or in a row; else how large a recorded one is from close to (closeTree, stature.js) */
  w.own = new Float32Array(w.n);
  /* how many there are from further off: the recorded ones that are only there from close to come after all the others */
  w.near = w.n;
  for (let j = 0; j < w.n; j++) {
    /* four bits of kind, one for in a wood, and three: 1 in a row, or 4 for a recorded one and two bits of its size */
    w.kind[j] = is(j) & 15;
    w.wood[j] = (is(j) >> 4) & 1;
    w.row[j] = is(j) >> 5 === 1 ? 1 : 0;
    /* a garden's or a street's tree waits until it is seen from nearer than one of the forest's: few of them with the whole
       town in view, and more than of those from close to */
    const real = is(j) >> 7;
    /* a recorded one with no gap is there from close to only, and in a wood is as much of its crowns as the others */
    if (real && !gap(j)) {
      w.near = Math.min(w.near, j);
      w.gap[j] = 0.05 + 0.17 * rnd(w.x[j], w.y[j]);
      w.own[j] = SIZES[(is(j) >> 5) & 3] * (w.wood[j] ? 1.3 : 1);
    } else {
      w.gap[j] = w.wood[j] || w.row[j] ? gapOf(gap(j)) : 0.25 * Math.pow(gapOf(gap(j)) / 0.42, 0.5);
      if (real && !w.wood[j]) w.own[j] = SIZES[(is(j) >> 5) & 3];
    }
  }
}
