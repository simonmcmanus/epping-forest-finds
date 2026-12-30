/* The way to the cows: the walk from where "you" are, along its paths, to the nearest cow of a herd, and how the camera and its line go there.
   Plain numbers, so node can run it. */
import { METRE } from '../plan.js';
import { clamp, lonLat, smooth, xy } from '../util.js';
import { MADE_COW, MADE_HERD } from '../constants.js';
import { view } from '../field.js';

/* The made-up herd by the tagged tree, as the map takes a herd (cows.js, meadows.js). Its cows graze where they are put: none has anywhere to walk to. It has no collars, and no
   pasture's trees go but those that would stand in front of it */
export function madeHerd(W) {
  const spots = MADE_HERD.map((ll) => ({ at: xy(...ll), v: view(...xy(...ll)), share: 1 }));
  const q = [0, 1].map((k) => spots.reduce((sum, s) => sum + s.at[k], 0) / spots.length);
  const town = W.townOf(q);
  return {
    made: MADE_COW,
    ring: [q], cows: [], collars: [], serials: [], c: q, q, n: spots.length, few: spots.length, size: 1, town, spots,
    field: { town: town.slug, x: q[0] - 1, y: q[1] - 1, cell: 1, w: 2, h: 2, room: new Uint8Array(4) },
    reach: spots.map((s) => s.at),
    ok: () => false,
    sight: spots.map((s) => s.v),
  };
}

/* it has this place among the walks (walks.js) */
export const COWS = 'cows';
/* and so has the walk from Woodford's station to the landmarks there (sights.json) */
export const SIGHTS = 'sights';
/* and the walk round the veteran trees (veteran-walk.json) */
export const AMONG = 'veterans';
/* The app's own route: its line by day and at night (drawSelectedRoute, js/renderer.js) */
export const ROUTE = ['#9e2d0c', '#f28c6c'];
/* a way that ends no nearer to a herd than this, in map units, is not the way to it */
const REACH = 8;

/* How far through the stop everything is once the nearest herd has been picked: its line sets out, and the camera comes in with it from over all of the
   forest to where it has the way and the herd in view together */
const GOES = [0.29, 0.86];
const COMES = [0.27, 0.92];
/* the cows are drawn larger once they are the answer, by so much of what they are from near, and more so by the end */
const SEEN = [0.45, 0.62];

const gone = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);

/* From the way's beginning along `line` to where that comes nearest to a place, and then straight over the grass to it */
function reached(line, place) {
  let best = { d: Infinity };
  for (let i = 1; i < line.length; i++) {
    const [a, b] = [line[i - 1], line[i]];
    const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
    const u = clamp(((place[0] - a[0]) * dx + (place[1] - a[1]) * dy) / (dx * dx + dy * dy || 1), 0, 1);
    const at = [a[0] + dx * u, a[1] + dy * u];
    if (gone(at, place) < best.d) best = { d: gone(at, place), i, at };
  }
  const way = [...line.slice(0, best.i), best.at, place];
  return { way, long: way.slice(1).reduce((sum, p, i) => sum + gone(way[i], p), 0) };
}
/* `ways`: [{ from, line: [[lon, lat]], metres }]. The one that ends nearest to herd `h`, drawn as far as to one of its cows, or null with none near it. `cows`: how far each cow that was reported is, the nearest
   first, { serial, metres, at }: from her own collar, as a herd's cows are drawn where there is room for them and not where they are, and no more than so many. The way goes to the one that is drawn nearest to the
   nearest collar, and is as long as that is far. `own`: the herd stands on its own pasture, and not on another field that stands for that: then all of it is as far as the way to its own is long, which is the way's
   `metres`. `seen`: its collars have been reported there */
export function wayTo(ways, h) {
  const all = ways.map(({ line, ...way }) => ({ ...way, line: line.map((p) => xy(...p)) }));
  const near = all.reduce((a, b) => (a && gone(a.line.at(-1), h.q) <= gone(b.line.at(-1), h.q) ? a : b), null);
  if (!near || gone(near.line.at(-1), h.q) > REACH) return null;
  const { from, line } = near;
  const own = !h.field.at;
  const drawn = h.spots.map(({ at }) => ({ at, ...reached(line, at) })).sort((a, b) => a.long - b.long);
  const cows = h.collars.map((collar, n) => ({ serial: h.serials[n], collar, long: own ? reached(line, collar).long : 0 })).sort((a, b) => a.long - b.long);
  const [first] = own ? cows : [];
  const goal = first ? drawn.reduce((a, b) => (gone(b.at, first.collar) < gone(a.at, first.collar) ? b : a)) : drawn[0];
  const metres = own ? (first || goal).long / METRE : near.metres ?? null;
  return {
    from, own, seen: cows.length > 0, metres,
    cows: cows.map(({ serial, collar, long }) => ({ serial, metres: own ? long / METRE : metres, at: lonLat(...(own ? collar : goal.at)) })),
    line: goal.way.map((p) => lonLat(...p)),
  };
}

/* `k` of the way through the stop: how far along its line, which is so `long`, that has come, how much of the way in the camera is, and how large the cows are by then */
export const searched = (k, long) => {
  const near = smooth(...COMES, k);
  return { head: long * clamp((k - GOES[0]) / (GOES[1] - GOES[0]), 0, 1), near, seen: SEEN[0] + (SEEN[1] - SEEN[0]) * near };
};
