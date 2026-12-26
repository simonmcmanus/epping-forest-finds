/* The camera's way along a route (hunt.js), evened out so that no corner of it is felt, at one pace. Plain numbers, so node can run it. */
import { clamp, lerp } from '../util.js';

/* how much of the route on either side is evened out into one place of the way */
const EVEN = 1.7;
const STEPS = 96;

const gone = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
/* A route's `run` from so far along it to so far, evened out: the places of the way, and those on either side of how far `u` of it is gone, with how
   much of the way from one to the other that is */
export function evened(run, from, to) {
  const way = [];
  for (let i = 0; i <= STEPS; i++) {
    const d = lerp(from, to, i / STEPS);
    let [x, y, all] = [0, 0, 0];
    for (const p of run) {
      const share = Math.exp(-(((p[2] - d) / EVEN) ** 2));
      x += p[0] * share;
      y += p[1] * share;
      all += share;
    }
    const at = [x / all, y / all];
    way.push({ at, d, s: way.length ? way.at(-1).s + gone(way.at(-1).at, at) : 0 });
  }
  const place = (u) => {
    const s = u * way.at(-1).s;
    const i = clamp(way.findIndex((o) => o.s >= s), 1, way.length - 1);
    const [a, b] = [way[i - 1], way[i]];
    return [a, b, (s - a.s) / (b.s - a.s)];
  };
  return { way, place };
}
