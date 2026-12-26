/* Where the pubs and churches that only a raised town has (monuments.js) stand on it. Worked out when the bundle is built (layout.js),
   after everything else, so that nothing else moves for them. Each is as near its real place as it can be at the size it has there with
   its town in view, clear of the other buildings, the railway, the water and the edge of the town's land. From near, where all are
   small, it is on its real place (map.js). */
import { STOOD } from './monuments.js';
import { free, lines } from './beside.js';
import PAINTED from 'places-map:pictures';
import { YAW } from './constants.js';
import { distLine, inPoly, xy } from './util.js';

/* how tall one is with all of the forest in view, smaller than the churches (10.4) and pubs (7) that are seen from there */
const TALL = { pub: 5.6, church: 8 };
/* how much of that it is drawn with its town in view (`landmark`, stature.js, and TOWN_POP, map.js) */
const RAISED = 0.34 * 1.12;
/* how far from its real place one may stand, in map units (about 111 m), and how much of one may be behind or before another */
const FAR = 6;
const OVER = 0.12;
/* each a little smaller where there is no room at its size */
const SMALLER = [1, 0.86, 0.74, 0.6];
/* how much of a railway and its trains is kept clear of, as they are with a town in view (stature.js) */
const RAIL = 0.45;

export function spread(W) {
  const [co, si] = [Math.cos(YAW), Math.sin(YAW)];
  const view = ([x, y]) => [x * co - y * si, x * si + y * co];
  /* what it takes of the picture: left, top, right, bottom */
  const box = (at, high, wide) => {
    const [X, Y] = view(at);
    return [X - wide / 2, Y - high, X + wide / 2, Y];
  };
  const area = (a) => (a[2] - a[0]) * (a[3] - a[1]);
  const over = (a, b) => (Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]))) / Math.min(area(a), area(b));
  const taken = W.marks.map((m) => {
    const high = m.H * RAISED * (m.small ?? 1);
    const [w, h] = PAINTED[m.id];
    return box(m.p, high, (high * w) / h);
  });
  const wet = (p) => W.water.some((r) => inPoly(...p, r));
  return Object.fromEntries(
    STOOD.map((m) => {
      const town = W.towns.find((t) => t.slug === m.t);
      const real = xy(m.x, m.y);
      const [w, h] = PAINTED[m.pic];
      /* a long low one is lower, or it would take the room of two */
      const full = TALL[m.k] / Math.sqrt(Math.max(1, w / h));
      const rails = lines(W, real);
      let best = null;
      for (const size of SMALLER) {
        const high = full * size * RAISED;
        const wide = (high * w) / h;
        for (let ring = 0; ring <= FAR / 0.25 && !(best && best.cost <= ring * 0.25); ring++)
          for (let i = 0; i < (ring ? 32 : 1); i++) {
            const turn = (i / 32) * 2 * Math.PI;
            const at = [real[0] + Math.cos(turn) * ring * 0.25, real[1] + Math.sin(turn) * ring * 0.25];
            if (W.townOf(at)?.slug !== m.t || distLine(...at, town.poly, true) < 0.3 + wide / 3) continue;
            if ([-0.5, 0, 0.5].some((k) => wet([at[0] + co * wide * k, at[1] - si * wide * k])) || W.onGreen(...at, 0.2)) continue;
            if (rails.some((line) => free(line, at, [co, -si], wide / 2, RAIL, RAIL) < 0)) continue;
            const mine = box(at, high, wide);
            const most = Math.max(0, ...taken.map((other) => over(mine, other)));
            if (most > OVER) continue;
            const cost = ring * 0.25 + most * 4;
            if (!best || cost < best.cost) best = { cost, at, size, mine };
          }
        if (best) break;
      }
      /* with no room anywhere near it is left off the map, and keeps its pin */
      if (!best) return [m.id, null];
      taken.push(best.mine);
      return [m.id, [best.at[0], best.at[1], full * best.size]];
    }),
  );
}
