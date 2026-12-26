/* The camera's way along a walk: the walk's own route, evened out so that no corner of it is felt, at one pace. Plain numbers, so node can run it. */
import { TAGGED } from '../constants.js';
import { clamp, lerp, smooth, xy } from '../util.js';

/* The middle of the picture begins this far along it, so that the walk's badge has room over where it sets out, and the line is this far ahead of the
   middle once the camera is on its way. In map units, as all here */
const FROM = 1.2;
const AHEAD = 1.5;
/* A phone has so little room between the page's buttons and its card that the camera comes from this much further back there: the badge, the first pin
   and their names set out at the foot of it. It also gathers pace only slowly there, for so much of the way, so that they are all to be read before they
   have gone up to the buttons */
const BEFORE = 2.6;
const GATHERS = 0.5;
/* it goes to where the walk comes by the tagged tree, if it does so within this, and otherwise so far */
const NEAR = 5;
const FAR = 16;
/* how much of the route on either side is evened out into one place of the way */
const EVEN = 1.7;
const STEPS = 96;

const gone = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
/* A walk's `run` from so far along it to so far, evened out: the places of the way, and those on either side of how far `u` of it is gone, with how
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
/* `at(k)`: the place on the land in the middle of the picture, and `head(k)`: how far along the walk its line is there. Null for a walk with next to nothing of it on the land */
export function along({ runs: [run] }, phone = false) {
  const long = run.at(-1)[2];
  const tree = xy(TAGGED.lon, TAGGED.lat);
  const by = run.reduce((a, b) => (gone(b, tree) < gone(a, tree) ? b : a));
  const to = gone(by, tree) < NEAR && by[2] > FROM * 3 ? by[2] : Math.min(long, FAR);
  if (to < FROM * 3) return null;
  const { way, place: past } = evened(run, FROM, to);
  if (phone) {
    const [x, y] = way[0].at;
    const { at: next, s } = way[8];
    for (const o of way) o.s += BEFORE;
    way.unshift({ at: [x - ((next[0] - x) / s) * BEFORE, y - ((next[1] - y) / s) * BEFORE], d: FROM - BEFORE, s: 0 });
  }
  const share = (k) => (!phone ? k : (k < GATHERS ? k ** 2 / 2 / GATHERS : k - GATHERS / 2) / (1 - GATHERS / 2));
  const place = (k) => past(share(clamp(k, 0, 1)));
  return {
    at(k) {
      const [a, b, t] = place(k);
      return [lerp(a.at[0], b.at[0], t), lerp(a.at[1], b.at[1], t)];
    },
    head(k) {
      const [a, b, t] = place(k);
      return Math.min(long, lerp(a.d, b.d, t) + lerp(-way[0].d, AHEAD, smooth(0, 0.2, k)));
    },
  };
}
