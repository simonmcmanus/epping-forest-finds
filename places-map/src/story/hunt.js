/* The way to the cows: the walk from where "you" are, along its paths, to the nearest cow of a herd, and the camera's way over it.
   Plain numbers, so node can run it. */
import { METRE } from '../plan.js';
import { clamp, lerp, lonLat, smooth, xy } from '../util.js';
import { evened } from './trail.js';

/* it has this place among the walks (walks.js) */
export const COWS = 'cows';
/* The app's own route: its line by day and at night (drawSelectedRoute, js/renderer.js) */
export const ROUTE = ['#9e2d0c', '#f28c6c'];
/* a way that ends no nearer to a herd than this, in map units, is not the way to it */
const REACH = 8;

/* How far through the stop everything is. The question is asked and answered with all of the way in view, the camera goes to where it sets out, and
   follows its line, which begins as the camera is nearly there, to the herd */
const NEARS = [0.27, 0.4];
const GOES = [0.34, 0.88];
const COMES = [0.78, 0.97];
/* from far off the herd is drawn larger once it is the answer, by so much of what it is from near */
const ANSWERS = [0.17, 0.22];
const SEEN = 0.5;

const gone = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);

/* `ways`: [{ from, line: [[lon, lat]] }]. The one that ends nearest to herd `h`, as far as it comes to its nearest cow and then straight over the
   grass to that, or null with none near it. `own`: the herd stands on its own pasture, and not on another field that
   stands for that, and `seen`: its collars have been reported there */
export function wayTo(ways, h) {
  const all = ways.map(({ from, line }) => ({ from, line: line.map((p) => xy(...p)) }));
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
  return { from, own: !h.field.at, seen: h.serials.length > 0, metres: long / METRE, line: way.map((p) => lonLat(...p)) };
}

/* The camera's way along that, `run` as it is drawn (walk-lines.js): `at(k)` is the place on the land in the middle of the picture, and `head(k)` how
   far along it the line is */
export function followed({ runs, long }) {
  const { place } = evened(runs.flat(), 0, long);
  const along = (k) => {
    const u = clamp((k - GOES[0]) / (GOES[1] - GOES[0]), 0, 1);
    /* an even pace, but for the first and last of it */
    return (u + smooth(0, 1, u)) / 2;
  };
  return {
    at(k) {
      const [a, b, t] = place(along(k));
      return [lerp(a.at[0], b.at[0], t), lerp(a.at[1], b.at[1], t)];
    },
    head: (k) => long * along(k),
    /* how much of the way in the camera is from all of it to its beginning, and from there to the herd */
    nears: (k) => smooth(...NEARS, k),
    comes: (k) => smooth(...COMES, k),
    seen: (k) => SEEN * smooth(...ANSWERS, k),
  };
}
