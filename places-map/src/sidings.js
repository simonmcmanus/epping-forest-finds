/* The sidings where trains are kept beside a line (places-map/data/sidings.json, from OpenStreetMap by scripts/build-places-sidings.js).
   Where each yard begins and ends along its line, and on which side of it, is as it is; its tracks are spread out from the line as much
   wider than life as the line itself is drawn, so that none ever lies under it, and draw in with it from near */
import YARDS from '../data/sidings.json';
import SPOTS from '../data/spots.json';
import { CAR } from './constants.js';
import { sites, CLOSE, SHOWN } from './platforms.js';
import { clamp, smooth, xy } from './util.js';

/* out from the middle of the line to its first track, past the back of a platform (platforms.js), and from one to the next, with the
   line at its full width */
const FIRST = 2.55;
const APART = 1.1;
/* no more are drawn side by side */
const MOST = 3;
/* a yard whose middle is this near its drawn line lies to both sides of it, and may be drawn to either */
const ASTRIDE = 0.3;
/* a yard is drawn at least this long, about its own middle, or no train can stand in it */
const LONG = 6.5;
/* how much shorter each track is than the one inside it, and how far along its points take to reach it */
const SHORTER = 0.3;
const LEAD = 2.4;
/* as far as a yard may be moved along for its points to be clear of a platform: about 150 m */
const MOVE = 1.35;

/* half a house: one this far past the outer track is still on it */
const MARGIN = 0.08;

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

/* Where a yard `half` as long to either side of `middle` lies: { side, from, to }, with its points at the end that they are at (`way`)
   or else the other, on one of `sides`, and as little moved along as has it `fits`. It is moved by more than `MOVE` only where nothing
   nearer does, and then only further from the station, never past it */
function lie(r, sides, middle, half, way, fits) {
  const stop = r.stops.reduce((q, v) => (Math.abs(v - middle) < Math.abs(q - middle) ? v : q));
  const on = Math.sign(middle - stop) || 1;
  for (let step = 0; step <= 80; step++) {
    const moved = step * 0.15;
    for (const shift of !step ? [0] : moved <= MOVE ? [moved * on, -moved * on] : [moved * on])
      for (const side of sides)
        for (const w of [way, -way]) {
          const mid = clamp(middle + shift, half, r.len - half);
          if (fits(side, mid - w * half, mid + w * half)) return { side, from: mid - w * half, to: mid + w * half };
        }
  }
  return { side: sides[0], from: middle - way * half, to: middle + way * half };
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
    /* whether the land goes on under its outer track at `d`, to one side */
    const landed = (side, d) => {
      const [a, p, b] = [W.where(r, d - 0.35), W.where(r, d), W.where(r, d + 0.35)];
      const out = ((FIRST + APART + 0.4) * SHOWN * side) / (Math.hypot(b[0] - a[0], b[1] - a[1]) || 1);
      return W.townOf([p[0] + (b[1] - a[1]) * out, p[1] - (b[0] - a[0]) * out]);
    };
    const own = platforms.filter((p) => p.r === r);
    /* all of it on the land; its points beside no platform on its side, which its tracks pass behind; and none of it where a
       station's building stands on that side */
    const fits = (side, from, to) => {
      const meets = (p, a, b) => Math.max(a, b) > p.s - p.half && Math.min(a, b) < p.s + p.half;
      for (let d = Math.min(from, to); d <= Math.max(from, to); d += 0.5) if (!landed(side, d)) return false;
      return own.every((p) => {
        if (sideOf(W, r, p.s, p.n) === side && meets(p, from, from + Math.sign(to - from) * LEAD)) return false;
        const spot = SPOTS[p.id];
        return !spot || sideOf(W, r, p.s, [spot[0] - p.on[0], spot[1] - p.on[1]]) !== side || !meets(p, from, to);
      });
    };
    const station = own.find((p) => Math.abs(p.s - middle) < half + p.half && SPOTS[p.id]);
    const away = station ? -sideOf(W, r, station.s, [SPOTS[station.id][0] - station.on[0], SPOTS[station.id][1] - station.on[1]]) : amid.side;
    const { side, from, to } = lie(r, amid.far < ASTRIDE ? [away, -away] : [amid.side], middle, half, Math.sign(end - start) || 1, fits);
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
export function footprints(W, slim = SHOWN, tracks = false, margin = 0) {
  return yards(W).map(({ r, side, roads }) => {
    const { from, to } = roads[0];
    const inner = [],
      outer = [];
    const n = Math.ceil(Math.abs(to - from) / 0.5);
    for (let i = 0; i <= n; i++) {
      const d = from + ((to - from) * i) / n;
      const [a, p, b] = [W.where(r, d - 0.35), W.where(r, d), W.where(r, d + 0.35)];
      const l = (Math.hypot(b[0] - a[0], b[1] - a[1]) || 1) * side;
      const reach = (outAt(roads[roads.length - 1], d) + (tracks ? 0.45 : 0.9)) * slim + margin;
      const near = tracks ? (outAt(roads[0], d) - 0.45) * slim - margin : 0;
      inner.push([p[0] + ((b[1] - a[1]) / l) * near, p[1] - ((b[0] - a[0]) / l) * near]);
      outer.push([p[0] + ((b[1] - a[1]) / l) * reach, p[1] - ((b[0] - a[0]) / l) * reach]);
    }
    return [...inner, ...outer.reverse()];
  });
}

/* The ground that a town's own file leaves bare for the yards (scripts/build-places-towns.js): only what their tracks lie on as they are
   drawn from close to, and a few metres round that */
export const clearings = (W) => footprints(W, CLOSE, true, 0.03);

/* What the tracks take from further off, where they are spread wider: for a thing at [x, y], how wide the line is when they reach it,
   as a share of its width with a town in view, or 0 if they never do. It sinks then, and stands again as they draw in (plots.js) */
export function under(W) {
  const samples = yards(W).map(({ r, side, roads }) => {
    const { from, to } = roads[0];
    const n = Math.ceil(Math.abs(to - from) / 0.2);
    return Array.from({ length: n + 1 }, (_, i) => {
      const d = from + ((to - from) * i) / n;
      const [a, p, b] = [W.where(r, d - 0.35), W.where(r, d), W.where(r, d + 0.35)];
      const l = (Math.hypot(b[0] - a[0], b[1] - a[1]) || 1) * side;
      return { x: p[0], y: p[1], u: (b[0] - a[0]) / l, v: (b[1] - a[1]) / l, reach: outAt(roads[roads.length - 1], d) + 0.45 };
    });
  });
  return (x, y) => {
    let need = 0;
    for (const list of samples) {
      /* none is near a yard that is a long way off */
      if (Math.abs(x - list[0].x) + Math.abs(y - list[0].y) > 24) continue;
      for (const q of list) {
        const [dx, dy] = [x - q.x, y - q.y];
        /* out from the line to the yard's side, and along it from this sample */
        const out = dx * q.v - dy * q.u;
        if (out <= 0 || Math.abs(dx * q.u + dy * q.v) > 0.2) continue;
        /* what stands from close to stays there: it sinks only as the tracks spread over it */
        const share = Math.max((CLOSE * 1.6) / SHOWN, (out - MARGIN) / (q.reach * SHOWN));
        if (share <= 1 && (!need || share < need)) need = share;
      }
    }
    return need;
  };
}
