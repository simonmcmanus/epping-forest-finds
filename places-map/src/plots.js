/* What a pub or church of a raised town (locals.js) takes the place of. Of the town's own things only those make way that would
   stand in it or hide it: the houses, large buildings and trees under its foot and just in front of it (frontage.js `reach`), and
   each only while it is drawn large enough for that. It is largest with the town in view and comes down from nearer, and what it
   no longer covers stands again. It has two spots, where it stands with the town in view and where it is from near.
   Which things a spot can take, and how large the pub has to be drawn for each, is worked out when the town is made, and again only
   where a pub is drawn off its spot (a railway pushes it, beside.js). From then on the graphics card only goes by how large the pub
   at each spot is drawn (`t.stood`, one number for each: its share of the size at rest, 0 where it is not). */
import { BEFORE, COVER, reach } from './frontage.js';
import { distLine, inPoly, smooth, xy } from './util.js';

/* how many a town can have: as many as a mark has room to tell apart (`SPOT`, two spots each) */
export const PLOTS = 39;
/* and one spot more, for the yards beside the line (sidings.js): what stands there is as large as the line is wide (detail.js) */
export const YARD = 2 * PLOTS + 1;
/* A thing's mark is one whole number for each of two spots that can take it: the spot (from 1, two for each pub: town in view,
   then from near) and `SPOT` times how large the pub has to be there, in 1 to `STEPS` of its size at rest. The one with the town
   in view, and `REAL` times the one from near. 0 is none */
export const SPOT = 80;
export const STEPS = 50;
export const REAL = SPOT * (STEPS + 1);
/* a thing sinks as the pub over it grows from this much of the size that covers it */
export const SOFT = 0.8;
/* how near its place the wall of a house or a large building has to be for that to be its own site, though the place itself is just
   outside it: a pin is often at the door */
const DOOR = 0.05;
/* how far off its spot one may be drawn before what is cleared goes with it */
const OFF = 0.15;

/* how much of a thing, so marked, is gone while the pubs are drawn so large: 0 to 1 */
const hidden = (code, stood) => {
  if (!code) return 0;
  const need = Math.floor(code / SPOT) / STEPS;
  return smooth(need * SOFT, need, stood[(code % SPOT) - 1]);
};
export const cleared = (mark, stood) => Math.max(hidden(mark % REAL, stood), hidden(Math.floor(mark / REAL), stood));

/* `locals`: those of one town. `opened(m)`: that one's place is open, or null for none. The camera then turns to its front, so what is
   straight in front of it from the town's own side is beside it: from near it takes only what is under its foot, and what covers its
   front sinks by itself (cutouts.js `inFront`). True if that changed what is taken. Returns `at(x, y)`: the mark of a tree at that place. `made(plan)`: the buildings that go, `homes` by
   their place in the plan and `large` by their outline, each with its mark. A thing is of the pub that needs to be the least large to take it. `moved(m, near, to)`:
   that one is drawn at `to`, from near or not. True if that is off its spot, which then goes there */
export function plotsOf(locals, yard = () => 0) {
  const drawn = new Map(locals.map((m) => [m, [m.stand, m.p]]));
  /* all of them with the town in view, and then all from near */
  const spots = () => [0, 1].map((near) => locals.map((m) => ({ needs: reach(m, drawn.get(m)[near]), at: drawn.get(m)[near], source: m.replaceFootprint ? [[m.x, m.y], ...(m.replaceAlso || [])].map(([x, y]) => xy(x, y)) : [], spot: 2 * m.plot + near + 1, open: near === 1 && m === open })));
  /* of each of the two, the one that takes it soonest */
  const mark = (lists, needs) => lists.reduce((sum, list, near) => {
    let [spot, least] = [0, Infinity];
    for (const q of list) {
      const need = needs(q);
      if (need <= 1 && need < least) [spot, least] = [q.spot, need];
    }
    return sum + (spot ? (spot + SPOT * Math.max(1, Math.ceil(least * STEPS))) * (near ? REAL : 1) : 0);
  }, 0);
  /* with what a yard takes of the thing at these places, in whichever half of its mark is free */
  const yarded = (code, places) => {
    const need = places.reduce((least, [x, y]) => {
      const is = yard(x, y);
      return is && (!least || is < least) ? is : least;
    }, 0);
    if (!need) return code;
    const is = YARD + SPOT * Math.max(1, Math.ceil(need * STEPS));
    return code % REAL === 0 ? code + is : code < REAL ? code + is * REAL : code;
  };
  let known = new WeakMap();
  let trees = null;
  let open = null;
  const cover = (q, kind) => (q.open ? undefined : COVER[kind]);
  const at = (x, y) => yarded(mark((trees ||= spots()), (q) => q.needs(x, y, BEFORE.tree, cover(q, 'tree'))), [[x, y]]);
  const made = (plan) => {
    if (!known.has(plan)) {
      const { homes: h, shapes } = plan;
      const lists = spots();
      const homes = new Float32Array(h.n);
      /* the one that the pub stands on, or at the door of, goes however small it is drawn */
      const site = (i, [x, y]) => {
        if (!h.long) return false;
        const [dx, dy, co, si] = [x - h.x[i], y - h.y[i], Math.cos(h.an[i]), Math.sin(h.an[i])];
        return Math.abs(dx * co + dy * si) < h.long[i] / 2 + DOOR && Math.abs(dy * co - dx * si) < h.short[i] / 2 + DOOR;
      };
      for (let i = 0; i < h.n; i++) homes[i] = yarded(mark(lists, (q) => (site(i, q.at) || q.source.some((at) => site(i, at)) ? 0 : q.needs(h.x[i], h.y[i], BEFORE.house, cover(q, 'house')))), [[h.x[i], h.y[i]]]);
      const large = new Map();
      for (const o of shapes) {
        const middle = o.p.reduce(([x, y], c) => [x + c[0] / o.p.length, y + c[1] / o.p.length], [0, 0]);
        /* and places along its walls, which may run across a front with no corner there */
        const round = o.p.flatMap((a, i) => {
          const b = o.p[(i + 1) % o.p.length];
          const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / COVER.large.half));
          return Array.from({ length: n }, (_, k) => [a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
        });
        /* one that the pub stands on, or at the door of, goes however small it is drawn */
        const onSite = (at) => inPoly(...at, o.p) || distLine(...at, o.p, true) < DOOR;
        const is = yarded(mark(lists, (q) => (onSite(q.at) || q.source.some(onSite) ? 0 : Math.min(...[middle, ...round].map((c) => q.needs(c[0], c[1], BEFORE.house, cover(q, 'large')))))), [middle, ...round]);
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
  const opened = (m) => {
    const is = locals.includes(m) ? m : null;
    if (is === open) return false;
    open = is;
    known = new WeakMap();
    trees = null;
    return true;
  };
  return { at, made, moved, opened };
}
