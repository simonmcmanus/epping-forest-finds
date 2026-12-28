/* What a pub or church of a raised town (locals.js) takes the place of. Of the town's own things only those go that would stand in it
   or hide it: the houses, large buildings and trees under its foot and just in front of it (frontage.js `screens`), as large as it
   is at rest. It has two spots, where it stands with the town in view and where it is from near, and only the one that it is at is
   cleared. What that is is worked out when the town is made, and again only where a pub is drawn off its spot (a railway pushes it,
   beside.js): from then on the graphics card only goes by which spots are taken (`t.stood`, one number for each). */
import { BEFORE, screens } from './frontage.js';
import { inPoly } from './util.js';

/* how many a town can have */
export const PLOTS = 28;
/* A thing is marked with the spot that takes it with the town in view, and `REAL` times the one that takes it from near. A spot's
   number is from 1: two for each pub, in that order. 0 is none */
export const REAL = 64;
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
  const spots = () => [0, 1].map((near) => locals.map((m) => ({ covers: screens(m, drawn.get(m)[near]), is: (2 * m.plot + near + 1) * (near ? REAL : 1) })));
  /* of each of the two, the first that a thing is in the way of */
  const mark = (lists, is) => lists.reduce((sum, list) => sum + (list.find(is)?.is || 0), 0);
  let known = new WeakMap();
  let trees = null;
  const at = (x, y) => mark((trees ||= spots()), (q) => q.covers(x, y, BEFORE.tree));
  const made = (plan) => {
    if (!known.has(plan)) {
      const { homes: h, shapes } = plan;
      const lists = spots();
      const homes = new Uint16Array(h.n);
      for (let i = 0; i < h.n; i++) homes[i] = mark(lists, (q) => q.covers(h.x[i], h.y[i], BEFORE.house));
      const large = new Map();
      for (const o of shapes) {
        const middle = o.p.reduce(([x, y], c) => [x + c[0] / o.p.length, y + c[1] / o.p.length], [0, 0]);
        const is = mark(lists, (q) => {
          const spot = drawn.get(locals[Math.floor(((q.is % REAL || q.is / REAL) - 1) / 2)])[q.is < REAL ? 0 : 1];
          return inPoly(...spot, o.p) || [middle, ...o.p].some((c) => q.covers(c[0], c[1], BEFORE.house));
        });
        if (is) large.set(o.p, is);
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
    trees = null;
    return true;
  };
  return { at, made, moved };
}
