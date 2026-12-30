/* The sidings where trains are kept beside a line (places-map/data/sidings.json, from OpenStreetMap by scripts/build-places-sidings.js).
   Where each yard begins and ends along its line, and on which side of it, is as it is; its tracks are spread out from the line as much
   wider than life as the line itself is drawn, so that none ever lies under it, and draw in with it from near */
import YARDS from '../data/sidings.json';
import { CAR } from './constants.js';
import { sites, SHOWN } from './platforms.js';
import { clamp, smooth, xy } from './util.js';

/* out from the middle of the line to its first track, and from one to the next, with the line at its full width */
const FIRST = 2.3;
const APART = 1.3;
/* no more are drawn side by side */
const MOST = 4;
/* a yard is drawn at least this long, or it is not seen */
const LONG = 8;
/* how much shorter each track is than the one inside it, and how far along its points take to reach it */
const SHORTER = 0.6;
const LEAD = 2.4;

/* how far along `r` the nearest of it is to a place, and how far out of it that is: to the side of `lane` 1, or -1 */
function by(W, r, [x, y]) {
  let best = null;
  for (let d = 0; d <= r.len; d += 0.1) {
    const p = W.where(r, d);
    const far = Math.hypot(p[0] - x, p[1] - y);
    if (!best || far < best.far) best = { d, far, p };
  }
  const [a, b] = [W.where(r, best.d - 0.35), W.where(r, best.d + 0.35)];
  best.side = (x - best.p[0]) * (b[1] - a[1]) - (y - best.p[1]) * (b[0] - a[0]) < 0 ? -1 : 1;
  return best;
}

const kept = new WeakMap();
/* [{ name, r, side, roads: [{ from, to, out }] }]: `from` is where a track leaves the line, `to` its buffers, both along the line, and
   `out` how far out from it it lies */
export function yards(W) {
  if (kept.has(W)) return kept.get(W);
  const platforms = sites(W);
  const made = YARDS.flatMap((y) => {
    const r = W.routes.find((r) => r.n === y.line);
    let [from, to] = [by(W, r, xy(...y.from)).d, by(W, r, xy(...y.to)).d];
    const way = Math.sign(to - from) || 1;
    const long = Math.max(LONG, Math.abs(to - from));
    to = clamp(from + way * long, 0, r.len);
    from = clamp(to - way * long, 0, r.len);
    const { side } = by(W, r, xy(...y.amid));
    /* clear of every platform of its line: it is moved on along the line from each that it would run into, to the side of that station that
       it is really on */
    let [low, high] = [Math.min(from, to), Math.max(from, to)];
    const size = high - low;
    for (const p of platforms.filter((p) => p.r === r)) {
      const [a, b] = [p.s - p.half - 0.3, p.s + p.half + 0.3];
      if (b <= low || a >= high) continue;
      const stop = r.stops.reduce((q, v) => (Math.abs(v - p.s) < Math.abs(q - p.s) ? v : q));
      [low, high] = low + high < 2 * stop ? [a - size, a] : [b, b + size];
    }
    [low, high] = [Math.max(0, low), Math.min(r.len, high)];
    [from, to] = way > 0 ? [low, high] : [high, low];
    const roads = Array.from({ length: Math.min(MOST, y.roads) }, (_, k) => ({ from, to: to - way * k * SHORTER, out: FIRST + k * APART }));
    return [{ name: y.name, town: y.town, r, side, roads }];
  });
  kept.set(W, made);
  return made;
}

/* how far out of the line a track is at `d` along it, to the side it is on, with the line at its full width: from the line's own
   nearer track, over its points, to its place */
export function outAt(road, d) {
  const k = smooth(0, LEAD + (road.out - FIRST) * 0.5, Math.abs(d - road.from));
  return CAR.lane + (road.out - CAR.lane) * k;
}

/* the land each yard takes, as rings: between its line and past its outer track, as wide as with a town in view */
export function footprints(W, slim = SHOWN) {
  return yards(W).map(({ r, side, roads }) => {
    const { from, to } = roads[0];
    const inner = [],
      outer = [];
    const n = Math.ceil(Math.abs(to - from) / 0.5);
    for (let i = 0; i <= n; i++) {
      const d = from + ((to - from) * i) / n;
      const [a, p, b] = [W.where(r, d - 0.35), W.where(r, d), W.where(r, d + 0.35)];
      const l = (Math.hypot(b[0] - a[0], b[1] - a[1]) || 1) * side;
      const reach = (outAt(roads[roads.length - 1], d) + 0.9) * slim;
      inner.push(p);
      outer.push([p[0] + ((b[1] - a[1]) / l) * reach, p[1] - ((b[0] - a[0]) / l) * reach]);
    }
    return [...inner, ...outer.reverse()];
  });
}
