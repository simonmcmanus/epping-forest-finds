/* The way to the cows: the walk from where "you" are, along its paths, to the nearest cow of a herd, and how the camera and its line go there.
   Plain numbers, so node can run it. */
import { METRE } from '../plan.js';
import { clamp, lonLat, smooth, xy } from '../util.js';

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

/* `ways`: [{ from, line: [[lon, lat]], metres }]. The one that ends nearest to herd `h`, as far as it comes to its nearest cow and then straight over the
   grass to that, or null with none near it. `own`: the herd stands on its own pasture, and not on another field that
   stands for that: then it is as far as the way to its own is long, which is the way's `metres`. `seen`: its collars have been reported there */
export function wayTo(ways, h) {
  const all = ways.map(({ line, ...way }) => ({ ...way, line: line.map((p) => xy(...p)) }));
  const near = all.reduce((a, b) => (a && gone(a.line.at(-1), h.q) <= gone(b.line.at(-1), h.q) ? a : b), null);
  if (!near || gone(near.line.at(-1), h.q) > REACH) return null;
  const { from, line } = near;
  const cow = h.spots.map((s) => s.at).reduce((a, b) => (gone(b, line.at(-1)) < gone(a, line.at(-1)) ? b : a));
  let best = { d: Infinity };
  for (let i = 1; i < line.length; i++) {
    const [a, b] = [line[i - 1], line[i]];
    const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
    const u = clamp(((cow[0] - a[0]) * dx + (cow[1] - a[1]) * dy) / (dx * dx + dy * dy || 1), 0, 1);
    const at = [a[0] + dx * u, a[1] + dy * u];
    if (gone(at, cow) < best.d) best = { d: gone(at, cow), i, at };
  }
  const way = [...line.slice(0, best.i), best.at, cow];
  const long = way.slice(1).reduce((sum, p, i) => sum + gone(way[i], p), 0);
  return { from, own: !h.field.at, seen: h.serials.length > 0, metres: h.field.at ? near.metres ?? null : long / METRE, line: way.map((p) => lonLat(...p)) };
}

/* `k` of the way through the stop: how far along its line, which is so `long`, that has come, how much of the way in the camera is, and how large the cows are by then */
export const searched = (k, long) => {
  const near = smooth(...COMES, k);
  return { head: long * clamp((k - GOES[0]) / (GOES[1] - GOES[0]), 0, 1), near, seen: SEEN[0] + (SEEN[1] - SEEN[0]) * near };
};
