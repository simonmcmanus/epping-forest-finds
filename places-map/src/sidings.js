/* The sidings where trains are kept beside a line (places-map/data/sidings.json, from OpenStreetMap by scripts/build-places-sidings.js).
   Where each yard begins and ends along its line, and on which side of it, is as it is; its tracks are spread out from the line as much
   wider than life as the line itself is drawn, so that none ever lies under it, and draw in with it from near */
import YARDS from '../data/sidings.json';
import SPOTS from '../data/spots.json';
import { CAR } from './constants.js';
import { sites, SHOWN } from './platforms.js';
import { clamp, smooth, xy } from './util.js';

/* out from the middle of the line to its first track, past the back of a platform (platforms.js), and from one to the next, with the
   line at its full width */
const FIRST = 2.55;
const APART = 1.1;
/* no more are drawn side by side */
const MOST = 3;
/* a yard whose middle is this near its drawn line lies to both sides of it: it is drawn to the side that has no station building */
const ASTRIDE = 0.3;
/* a yard is drawn at least this long, about its own middle, or no train can stand in it */
const LONG = 6.5;
/* how much shorter each track is than the one inside it, and how far along its points take to reach it */
const SHORTER = 0.3;
const LEAD = 2.4;
/* as far as a yard may be moved along for its points to be clear of a platform: about 150 m */
const MOVE = 1.35;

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

/* which side of the line at `d` the way `[x, y]` out of it is, as `by` says it */
function sideOf(W, r, d, [x, y]) {
  const [a, b] = [W.where(r, d - 0.35), W.where(r, d + 0.35)];
  return x * (b[1] - a[1]) - y * (b[0] - a[0]) < 0 ? -1 : 1;
}

/* [from, to] of a yard `half` as long to either side of `middle`, with its points at the end that they are at (`way`) or else the
   other, and as little moved along as has them clear of every platform of `there` */
function lie(r, there, middle, half, way) {
  for (let step = 0; step <= MOVE / 0.15; step++)
    for (const shift of step ? [step * 0.15, -step * 0.15] : [0])
      for (const w of [way, -way]) {
        const mid = clamp(middle + shift, half, r.len - half);
        const from = mid - w * half;
        const [a, b] = [from, from + w * LEAD].sort((p, q) => p - q);
        if (there.every((p) => b <= p.s - p.half || a >= p.s + p.half)) return [from, mid + w * half];
      }
  const mid = clamp(middle, half, r.len - half);
  return [mid - way * half, mid + way * half];
}

const kept = new WeakMap();
/* [{ name, r, side, roads: [{ from, to, out }] }]: `from` is where a track leaves the line, `to` its buffers, both along the line, and
   `out` how far out from it it lies */
export function yards(W) {
  if (kept.has(W)) return kept.get(W);
  const platforms = sites(W);
  const made = YARDS.flatMap((y) => {
    const r = W.routes.find((r) => r.n === y.line);
    const [start, end] = [by(W, r, xy(...y.from)).d, by(W, r, xy(...y.to)).d];
    const middle = (start + end) / 2;
    const half = Math.max(LONG, Math.abs(end - start)) / 2;
    const amid = by(W, r, xy(...y.amid));
    const station = platforms.find((p) => p.r === r && Math.abs(p.s - middle) < half + p.half && SPOTS[p.id]);
    const side = station && amid.far < ASTRIDE ? -sideOf(W, r, station.s, [SPOTS[station.id][0] - station.on[0], SPOTS[station.id][1] - station.on[1]]) : amid.side;
    /* the platforms of its line on its side of it: its tracks pass behind them, so its points must not be beside one */
    const there = platforms.filter((p) => p.r === r && sideOf(W, r, p.s, p.n) === side);
    const [from, to] = lie(r, there, middle, half, Math.sign(end - start) || 1);
    const way = Math.sign(to - from);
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

/* the land each yard takes, as rings: between its line and past its outer track, as wide as with a town in view, or `slim`.
   `tracks`: only where its tracks themselves lie, not the strip between them and the line */
export function footprints(W, slim = SHOWN, tracks = false) {
  return yards(W).map(({ r, side, roads }) => {
    const { from, to } = roads[0];
    const inner = [],
      outer = [];
    const n = Math.ceil(Math.abs(to - from) / 0.5);
    for (let i = 0; i <= n; i++) {
      const d = from + ((to - from) * i) / n;
      const [a, p, b] = [W.where(r, d - 0.35), W.where(r, d), W.where(r, d + 0.35)];
      const l = (Math.hypot(b[0] - a[0], b[1] - a[1]) || 1) * side;
      const reach = (outAt(roads[roads.length - 1], d) + (tracks ? 0.45 : 0.9)) * slim;
      const near = tracks ? (outAt(roads[0], d) - 0.45) * slim : 0;
      inner.push([p[0] + ((b[1] - a[1]) / l) * near, p[1] - ((b[0] - a[0]) / l) * near]);
      outer.push([p[0] + ((b[1] - a[1]) / l) * reach, p[1] - ((b[0] - a[0]) / l) * reach]);
    }
    return [...inner, ...outer.reverse()];
  });
}
