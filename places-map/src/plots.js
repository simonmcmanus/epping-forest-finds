/* What a pub or church of a raised town (locals.js) takes the place of. Of the town's own things only the one building goes where it
   stands: the large building that its foot is on, or else the one house nearest to it, and no tree right at its foot. It has two such
   spots, where it stands with the town in view and its real place, where it is from near. Which buildings those are is worked out once,
   when the town is made: from then on the graphics card only goes by whether that pub stands (`t.stood`, one number for each). */
import { distLine, inPoly } from './util.js';

/* how many a town can have */
export const PLOTS = 16;
/* how far round its foot nothing may stand, in map units (about 111 m): half a house's width */
const FOOT = 0.1;
/* and how far off the one house that it takes the place of may be: about from one house to the next */
const HOUSE = 0.3;

/* `locals`: those of one town. Returns `at(x, y)`: the number, from 1, of the one whose foot a tree at that place would cover, or 0.
   And `made(plan)`: the buildings that go, `homes` by their place in the plan and `large` by their outline, each with that number */
export function plotsOf(locals) {
  const spots = locals.flatMap((m) => [m.stand, m.p].map(([x, y]) => ({ x, y, is: m.plot + 1 })));
  const at = (x, y) => spots.find((q) => Math.hypot(x - q.x, y - q.y) <= FOOT)?.is || 0;
  const known = new WeakMap();
  const made = (plan) => {
    if (!known.has(plan)) {
      const { homes: h, shapes } = plan;
      const homes = new Uint8Array(h.n);
      const large = new Map();
      for (const q of spots) {
        let [best, off] = [null, FOOT];
        for (const o of shapes) {
          const d = inPoly(q.x, q.y, o.p) ? 0 : distLine(q.x, q.y, o.p, true);
          if (d <= off) [best, off] = [o.p, d];
        }
        if (best) {
          large.set(best, q.is);
          continue;
        }
        [best, off] = [-1, HOUSE];
        for (let i = 0; i < h.n; i++) {
          const d = Math.hypot(h.x[i] - q.x, h.y[i] - q.y);
          if (d <= off) [best, off] = [i, d];
        }
        if (best >= 0) homes[best] = q.is;
      }
      known.set(plan, { homes, large });
    }
    return known.get(plan);
  };
  return { at, made };
}
