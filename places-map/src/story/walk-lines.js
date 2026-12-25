/* A walk worked out from its route: the parts of it that are on the land, how far along it everything is, which trees it
   comes by, and where its round marks go. Plain numbers, so node can run it. */
import { YAW } from '../constants.js';
import { box, xy } from '../util.js';

/* A walk's colour goes by its place in the list. None is one of the greens of the land or the red of its roofs, each is dark
   enough for a number to be read in it on a white pin, and the first three, which the page turns through by itself, are the
   furthest apart */
export const COLOURS = ['#c4133f', '#7a1fa8', '#1a4fd0', '#a8470a', '#0b6a8f', '#a3127a', '#4a3fc4', '#7d3c1f', '#b3261a'];

const gone = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);

/* The parts of a route, [lon, lat, gap] points, that are on the land: some walks go on far beyond it. The towns stand a little
   apart, and a walk from one to the next goes on over what is between them */
const BETWEEN = 4;
export function stretches(W, line) {
  const out = [];
  let run = [];
  let off = [];
  const end = () => {
    if (run.length > 1) out.push(run);
    run = [];
    off = [];
  };
  for (const [lon, lat, gap] of line) {
    const p = xy(lon, lat);
    if (gap) end();
    if (!W.townOf(p)) {
      if (run.length) off.push(p);
      continue;
    }
    if (off.length && gone(run.at(-1), off[0]) + gone(off[0], p) > BETWEEN) end();
    run.push(...off, p);
    off = [];
  }
  end();
  return out;
}

/* A route follows its real streets, so it is left as it is given: only its corners are rounded, from 8 m before each to 8 m
   after it. No two of its points are then further apart than a stride, so that what is beside it can be told from them */
const CORNER = 0.072;
const STRIDE = 0.2;
/* so much of a walk is near its badge */
const SETS_OUT = 2.4;
export function rounded(p) {
  const out = [p[0]];
  const go = (q) => {
    const a = out.at(-1);
    const n = Math.ceil(gone(a, q) / STRIDE);
    for (let i = 1; i <= n; i++) out.push([a[0] + ((q[0] - a[0]) * i) / n, a[1] + ((q[1] - a[1]) * i) / n]);
  };
  for (let i = 1; i < p.length - 1; i++) {
    const b = p[i];
    const [from, to] = [p[i - 1], p[i + 1]].map((o) => {
      const k = Math.min(0.5, CORNER / gone(b, o));
      return [b[0] + (o[0] - b[0]) * k, b[1] + (o[1] - b[1]) * k];
    });
    for (const t of [0, 0.25, 0.5, 0.75, 1]) go([0, 1].map((k) => (1 - t) ** 2 * from[k] + 2 * t * (1 - t) * b[k] + t * t * to[k]));
  }
  go(p.at(-1));
  return out;
}

/* All that is drawn of a walk: its `runs` of [x, y, how far along it that is], how `long` it is in all, the `pins` of its stops
   as { at, d, n }, where it sets out, and to which side its badge leans there. Those of its stops that are off the land have no
   pin. Null with no route on the land */
export function laid(W, { line, at, stops = [] }) {
  let long = 0;
  const runs = stretches(W, line).map((run) => rounded(run).map((p, i, all) => [...p, (long += i ? gone(all[i - 1], p) : 0)]));
  if (!runs.length) return null;
  const way = runs.flat();
  const pins = [];
  stops.forEach(([lon, lat], i) => {
    const p = xy(lon, lat);
    if (!W.townOf(p)) return;
    /* a walk may come by a stop again on its way back, and they are in the order they are walked */
    const from = pins.at(-1)?.d || 0;
    const q = way.filter((v) => v[2] >= from).reduce((a, b) => (gone(b, p) < gone(a, p) ? b : a));
    pins.push({ at: p, d: q[2], n: i + 1 });
  });
  const start = at && W.townOf(xy(...at)) ? xy(...at) : null;
  /* the badge stands over the way that a walk sets out on, if that is away from us: it leans to the other side */
  let lean = 0;
  if (start)
    for (const [x, y, d] of way) {
      const [dx, dy] = [x - start[0], y - start[1]];
      if (d < SETS_OUT && dx * Math.sin(YAW) + dy * Math.cos(YAW) < 0) lean -= dx * Math.cos(YAW) - dy * Math.sin(YAW);
    }
  return { runs, long, pins, start, lean: Math.sign(lean) };
}
/* Where the middle of the badge is from where it sets out, on the screen: on the ground there, or over the pin of the first stop */
export function badgeOver({ pins, lean }, sign, pin) {
  if (pins[0]?.n !== 1) return [0, -sign / 2];
  const far = (sign + pin) / 2 + 3;
  return lean ? [lean * far * 0.7, -far * 0.714] : [0, -far];
}

/* Does a tree this far from a path stand on it, or between it and us? `size`: how large it is, 1 for those that stand for a wood */
const [ws, wc] = [Math.sin(-0.45), Math.cos(-0.45)];
const inTheWay = (dx, dy, size) => {
  const [ahead, side] = [(dx * ws + dy * wc) / size, (dx * wc - dy * ws) / size];
  return Math.abs(side) < 1.1 && ahead > -0.7 && ahead < 2.3;
};
/* What a walk comes by. `meets`: is any of it near this piece of the land? `at`: how far along it is when it comes by a tree of this size
   at (x, y), or never. Its points are kept by the square of the ground they are in, so only those round a tree are gone through */
export const NEVER = 1e6;
const SQUARE = 2.6;
export function passing({ runs }) {
  const way = runs.flat();
  const [l, t, r, b] = box(way);
  const squares = new Map();
  const key = (x, y) => Math.floor(x / SQUARE) * 1e4 + Math.floor(y / SQUARE);
  for (const p of way) {
    const k = key(p[0], p[1]);
    if (!squares.has(k)) squares.set(k, []);
    squares.get(k).push(p);
  }
  const meets = (o) => o[0] < r + SQUARE && o[2] > l - SQUARE && o[1] < b + SQUARE && o[3] > t - SQUARE;
  return {
    meets,
    at(x, y, size) {
      let first = NEVER;
      if (!meets([x, y, x, y])) return first;
      const at = key(x, y);
      for (const over of [-1e4, 0, 1e4])
        for (const up of [-1, 0, 1]) {
          const near = squares.get(at + over + up);
          if (near) for (const p of near) if (p[2] < first && inTheWay(x - p[0], y - p[1], size)) first = p[2];
        }
      return first;
    },
  };
}

/* Round marks that would lie over each other on the screen step aside from one another, no further than they have to. `at`: where the
   middle of each is to be, `near`: how close two of them may be. The walk's badge is `over` the first of them and goes with it,
   and the others come no closer to its middle than `clear` */
export function parted(at, near, over = [0, 0], clear = 0) {
  const p = at.map((q) => [...q]);
  /* `a` goes this share of what is wanting, and `b` the rest */
  const push = (a, b, least, share) => {
    const l = gone(a, b);
    if (l >= least) return;
    const [x, y] = l > 0.01 ? [(a[0] - b[0]) / l, (a[1] - b[1]) / l] : [1, 0];
    const [mine, yours] = [(least - l) * share, (least - l) * (1 - share)];
    [a[0], a[1], b[0], b[1]] = [a[0] + x * mine, a[1] + y * mine, b[0] - x * yours, b[1] - y * yours];
  };
  for (let n = 0; n < 40; n++)
    for (let i = 1; i < p.length; i++) {
      push(p[i], [p[0][0] + over[0], p[0][1] + over[1]], clear, 1);
      for (let j = 0; j < i; j++) push(p[i], p[j], near, 0.5);
    }
  return p;
}
