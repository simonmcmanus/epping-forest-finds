/* What a pub or church of a raised town (locals.js) takes the place of. Of the town's own things only the one building goes where it
   stands: the large building that its foot is on, or else the one house nearest to it, and no tree right at its foot. It has two such
   spots, where it stands with the town in view and where it is from near, and only the one that it is at is cleared. Which buildings
   those are is worked out when the town is made, and again only where a pub is drawn off its spot (a railway pushes it, beside.js):
   from then on the graphics card only goes by which spots are taken (`t.stood`, one number for each). */
import { distLine, inPoly } from './util.js';

/* how many a town can have */
export const PLOTS = 16;
/* A thing is marked with the spot that takes it with the town in view, and `REAL` times the one that takes it from near. A spot's
   number is from 1: two for each pub, in that order. 0 is none */
export const REAL = 64;
/* how far round its foot nothing may stand, in map units (about 111 m): half a house's width */
const FOOT = 0.1;
/* and how far off the one house that it takes the place of may be: about from one house to the next */
const HOUSE = 0.3;
/* how far off its spot one may be drawn before what is cleared goes with it */
const OFF = 0.15;

/* is this thing, so marked, gone while these spots are taken? */
export const cleared = (mark, stood) => [mark % REAL, Math.floor(mark / REAL)].some((is) => is > 0 && stood[is - 1] > 0);

/* `locals`: those of one town. Returns `at(x, y)`: the mark of a tree at that place. `made(plan)`: the buildings that go, `homes` by
   their place in the plan and `large` by their outline, each with its mark. No two pubs take the same one. `moved(m, near, to)`:
   that one is drawn at `to`, from near or not. True if that is off its spot, which then goes there */
export function plotsOf(locals) {
  const drawn = new Map(locals.map((m) => [m, [m.stand, m.p]]));
  /* all of them with the town in view, and then all from near */
  const spots = () => [0, 1].map((near) => locals.map((m) => ({ x: drawn.get(m)[near][0], y: drawn.get(m)[near][1], is: (2 * m.plot + near + 1) * (near ? REAL : 1) })));
  const at = (x, y) => spots().reduce((mark, list) => mark + (list.find((q) => Math.hypot(x - q.x, y - q.y) <= FOOT)?.is || 0), 0);
  let known = new WeakMap();
  const made = (plan) => {
    if (!known.has(plan)) {
      const { homes: h, shapes } = plan;
      const homes = new Uint16Array(h.n);
      const large = new Map();
      for (const list of spots()) {
        const [mine, taken] = [new Set(), new Set()];
        for (const q of list) {
          let [best, off] = [null, FOOT];
          for (const o of shapes) {
            if (taken.has(o.p)) continue;
            const d = inPoly(q.x, q.y, o.p) ? 0 : distLine(q.x, q.y, o.p, true);
            if (d <= off) [best, off] = [o.p, d];
          }
          if (best) {
            taken.add(best);
            large.set(best, (large.get(best) || 0) + q.is);
            continue;
          }
          [best, off] = [-1, HOUSE];
          for (let i = 0; i < h.n; i++) {
            const d = Math.hypot(h.x[i] - q.x, h.y[i] - q.y);
            if (d <= off && !mine.has(i)) [best, off] = [i, d];
          }
          if (best >= 0) {
            mine.add(best);
            homes[best] += q.is;
          }
        }
      }
      known.set(plan, { homes, large });
    }
    return known.get(plan);
  };
  const moved = (m, near, to) => {
    const spot = drawn.get(m)[near];
    if (Math.hypot(to[0] - spot[0], to[1] - spot[1]) <= OFF) return false;
    drawn.get(m)[near] = [to[0], to[1]];
    known = new WeakMap();
    return true;
  };
  return { at, made, moved };
}
