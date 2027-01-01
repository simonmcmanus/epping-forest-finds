/* The opening. The whole forest lies under the camera like a map, flat and seen from straight above. As the camera leans down to
   where it rests, town after town springs up out of it, from the south to the north: its land, then its trees in a ripple from
   its middle outwards, then its landmarks one after another. All of that goes by one clock, in seconds, so every part of it is a
   sum of the time alone. map.js moves things by it. */
import { OPENING, S } from './settings.js';
import { clamp, lerp } from './util.js';

/* A spring let go at 0 that comes to rest at 1, past it and back: where it is after `t` seconds, and how fast it goes. They are the
   same springs as those that everything else on the map moves by (settings.js) */
export function spring(stiff, bounce) {
  const rate = Math.sqrt(stiff);
  const d = rate * (1 - bounce / 100);
  const q = Math.sqrt(stiff - d * d);
  return {
    at: (t) => (t > 0 ? 1 - Math.exp(-d * t) * (Math.cos(q * t) + (d / q) * Math.sin(q * t)) : 0),
    speed: (t) => (t > 0 ? (Math.exp(-d * t) * stiff * Math.sin(q * t)) / q : 0),
    /* the same for a shader */
    glsl: `(t>0.?1.-exp(-${d.toFixed(3)}*t)*(cos(${q.toFixed(3)}*t)+${(d / q).toFixed(4)}*sin(${q.toFixed(3)}*t)):0.)`,
  };
}
export const LAND = spring(S.townStiff, S.townBounce);
export const STANDS = spring(S.outStiff, S.outBounce);
export const MARK = spring(S.markStiff, S.markBounce);

/* A spring's bounce, a percentage, for a building that has its own (buildings.js): with none, next to no way past its size */
export const lively = (pct, bounce) => clamp(pct * bounce, 1, 90);

/* What comes onto the map later springs up once it is well `inside` the screen, `size`, and does so anew only after it has been well outside it: true, false, or null in
   between, where it stays as it is. `at`: where it is on the screen, or null with nothing of it there */
export function sighted(at, { w, h }, inside = 0.08) {
  const out = at ? Math.max(-at[0] / w, at[0] / w - 1, -at[1] / h, at[1] / h - 1) : Infinity;
  return out < -inside ? true : out > 0.15 ? false : null;
}

/* the towns in the order in which they spring up */
export const fromSouth = (W) => [...W.towns].sort((a, b) => b.c[1] - a.c[1]);
/* when each town springs up and when its landmarks do, by that clock */
export function births(W) {
  fromSouth(W).forEach((t, i) => (t.born = OPENING.first + i * OPENING.apart));
  for (const m of W.marks) m.born = m.town.born + OPENING.marks + m.order * OPENING.next;
}

/* the camera on its way from the one view to the other: soon under way, so that the land is seen to rise, and long in settling */
export function between(from, to, t, out) {
  const u = come(OPENING.camera, t);
  const e = 1 - (1 - u) ** 3 * (1 + 3 * u);
  for (const k of ['x', 'z', 'yaw', 'pitch']) out[k] = lerp(from[k], to[k], e);
  out.dist = from.dist * Math.pow(to.dist / from.dist, e);
  return out;
}
/* how much there is of what only comes in once the towns are up, `[from, to]` in seconds */
export const come = ([from, to], t) => clamp((t - from) / (to - from), 0, 1);
