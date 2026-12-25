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
export function treesOf(w, [is, gap]) {
  w.gap = new Float32Array(w.n);
  w.kind = new Uint8Array(w.n);
  w.wood = new Uint8Array(w.n);
  /* one of a row along a road (scripts/build-tree-rows.js), which has a size and a distance of its own (rowGap, stature.js) */
  w.row = new Uint8Array(w.n);
  for (let j = 0; j < w.n; j++) {
    w.kind[j] = is(j) & 7;
    w.wood[j] = (is(j) >> 3) & 1;
    w.row[j] = is(j) >> 4;
    /* a garden's or a street's tree waits until it is seen from nearer than one of the forest's: few of them with the whole
       town in view, and more than of those from close to */
    w.gap[j] = w.wood[j] || w.row[j] ? gapOf(gap(j)) : 0.25 * Math.pow(gapOf(gap(j)) / 0.42, 0.5);
  }
}
