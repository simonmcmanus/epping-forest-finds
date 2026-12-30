/* A walk worked out from its route: the parts of it that are on the land, how far along it everything is, which trees it
   comes by, and where its name goes. Plain numbers, so node can run it. */
import { box, clamp, distLine, smooth, xy } from '../util.js';

/* A walk's colour goes by its place in the list: Save the forest, Turpin's trail and the pub trail, which are all from Loughton and
   far apart, and then the royal walk in its purple. None is one of the greens of the land or the red of its roofs, and each is dark
   enough for a number to be read in it on a white pin */
export const COLOURS = ['#a8470a', '#c4133f', '#1a4fd0', '#7a1fa8', '#0b6a8f', '#a3127a', '#4a3fc4', '#7d3c1f', '#b3261a'];

/* The walk round the old trees is by itself on the land, in the brown of their bark */
export const AGED = '#6a4220';

const gone = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);

/* The parts of a route, [lon, lat, gap] points, that are on the land: some walks go on far beyond it. The towns stand a little
   apart, and a walk from one to the next goes on over what is between them */
const BETWEEN = 4;
/* A place in the narrow gap between two towns, or a stone's throw off the edge of one, counts as on the land: Connaught Water
   lies in such a gap. A map unit is 111 m */
const GAP = 1;
const THROW = 0.15;
export function onLand(W, p) {
  if (W.townOf(p)) return true;
  /* one that is further off than the gap is wide has no say in it, and this is asked of every point of every walk at once */
  const by = W.towns.filter(({ box: [l, t, r, u] }) => p[0] > l - GAP && p[0] < r + GAP && p[1] > t - GAP && p[1] < u + GAP);
  const [a = 1e9, b = 1e9] = by.map((t) => distLine(...p, t.poly, true)).sort((m, n) => m - n);
  return a < THROW || a + b < GAP;
}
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
    if (!onLand(W, p)) {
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

/* The stops of a walk, in its order, each at its place with the building that it is (`m`), if there is one there. A building is that of the stop which is nearest to it and of no other */
const AT_ITS_DOOR = 0.6;
export function stopsOf(W, stops = []) {
  const all = stops.map(([lon, lat]) => ({ at: xy(lon, lat), m: null }));
  const near = all.flatMap((stop) => [...(W.marks || []), ...(W.locals || [])].filter((m) => !m.fountain).map((m) => {
    /* its real place, which it may stand a little off for a road or a railway */
    const [x, y] = xy(m.x, m.y);
    return { stop, m, off: Math.hypot(x - stop.at[0], y - stop.at[1]) };
  }));
  for (const { stop, m } of near.filter(({ off }) => off < AT_ITS_DOOR).sort((a, b) => a.off - b.off)) if (!stop.m && !all.some((o) => o.m === m)) stop.m = m;
  return all;
}

/* All that is drawn of a walk: its `runs` of [x, y, how far along it that is], how `long` it is in all, and for a way that has a name at its end (`to`) the `pin` there, { at, name }, and its `stops`.
   Null with no route on the land */
export function laid(W, { line, to, stops }) {
  let long = 0;
  const runs = stretches(W, line).map((run) => rounded(run).map((p, i, all) => [...p, (long += i ? gone(all[i - 1], p) : 0)]));
  if (!runs.length) return null;
  const at = to && xy(...line.at(-1));
  return { runs, long, pin: at && onLand(W, at) ? { at, name: to } : null, stops: stopsOf(W, stops) };
}

/* How a line goes along, easily from its start to its end. `at(age)` is how far it has come after so many seconds, `when(d)` how many it takes to come so far, and `ends` when it is all
   there. `quick`: how long it takes, as a share */
const LONG = 3.3;
export function paced({ long }, quick = 1) {
  const ends = quick * LONG;
  const at = (age) => long * smooth(0, ends, age);
  const when = (d) => {
    let [a, b] = [0, ends];
    for (let i = 0; i < 24; i++) [a, b] = at((a + b) / 2) < d ? [(a + b) / 2, b] : [a, (a + b) / 2];
    return b;
  };
  return { ends, at, when };
}

/* Does a tree this far from a path stand on it, or between it and us? `size`: how large it is, 1 for those that stand for a wood */
const [ws, wc] = [Math.sin(-0.45), Math.cos(-0.45)];
const inTheWay = (dx, dy, size) => {
  const ahead = (dx * ws + dy * wc) / size;
  return ahead > -0.7 && ahead < 2.3 && Math.abs(dx * wc - dy * ws) < 1.1 * size;
};
/* What a walk comes by. `meets`: is any of it near this piece of the land? `at`: how far along it is when it comes by a tree of this size
   at (x, y), or never. Thousands of trees ask at once, so each square of the ground has the points in it and round it, in the order of the way: the first that a tree
   is in the way of is the one */
export const NEVER = 1e6;
const SQUARE = 2.6;
export function passing({ runs }) {
  const way = runs.flat();
  const [l, t, r, b] = box(way);
  const squares = new Map();
  const key = (x, y) => Math.floor(x / SQUARE) * 1e4 + Math.floor(y / SQUARE);
  for (const p of way)
    for (const over of [-1e4, 0, 1e4])
      for (const up of [-1, 0, 1]) {
        const k = key(p[0], p[1]) + over + up;
        if (squares.has(k)) squares.get(k).push(p);
        else squares.set(k, [p]);
      }
  const meets = (o) => o[0] < r + SQUARE && o[2] > l - SQUARE && o[1] < b + SQUARE && o[3] > t - SQUARE;
  return {
    meets,
    at(x, y, size) {
      const near = squares.get(key(x, y));
      if (near) for (const p of near) if (inTheWay(x - p[0], y - p[1], size)) return p[2];
      return NEVER;
    },
  };
}

/* ---------- the name of a way: it lies behind its pin, which is at one end of it, as a station's is on a town's name ---------- */
/* a name over so many lines, each as short as can be */
export function broken(name, lines, wide) {
  const words = name.split(' ');
  if (lines === 1 || words.length < 2) return [name];
  let best = null;
  const least = (all) => Math.max(...all.map(wide));
  for (let i = 1; i < words.length; i++) {
    const all = [words.slice(0, i).join(' '), ...broken(words.slice(i).join(' '), lines - 1, wide)];
    if (!best || least(all) < least(best)) best = all;
  }
  return best;
}
/* two boxes, [left, top, right, bottom], that are nearer to each other than this */
export const over = (a, b, gap = 0) => a[0] < b[2] + gap && a[2] > b[0] - gap && a[1] < b[3] + gap && a[3] > b[1] - gap;
/* The places a name can have by its pin, `size` across: beyond it to the right or the left, and over or under it, more to one side or the other. `sizes`: how much room its words
   take over one line, two and three. As { box: [left, top, right, bottom], lines, words: the middle of them, side } */
const PAD = 9;
/* so far from its pin its words begin: that is larger as it comes, and does not reach them */
const BESIDE = 8;
/* and in a crowd a name may lie this far under its pin or over it */
const LOOSE = 18;
function places([x, y], size, sizes, [l, , r]) {
  const out = [];
  sizes.forEach(([w, h], i) => {
    /* the near end is behind the pin, and it may lean a little up or down from there */
    const [end, far] = [4, size / 2 + BESIDE + w + PAD];
    out.push(
      ...[0, -1, 1, -2, 2, -3, 3, -4, 4].flatMap((lean) => {
        const [top, foot] = [y - h / 2 + (lean * h) / 8, y + h / 2 + (lean * h) / 8];
        return [
          { side: Math.abs(lean) / 5, box: [x - end, top, x + far, foot], words: x + size / 2 + BESIDE + w / 2 },
          { side: Math.abs(lean) / 5, box: [x - far, top, x + end, foot], words: x - size / 2 - BESIDE - w / 2 },
        ];
      }),
      ...[-1, 1].flatMap((down) => [2, LOOSE].flatMap((off) => [0, -0.25, 0.25, -0.5, 0.5, -0.75, 0.75, -1, 1].map((aside) => {
        const mid = clamp(x + aside * (w / 2 + PAD - size / 2), l + w / 2 + PAD, r - w / 2 - PAD);
        const top = down < 0 ? y - size / 2 - off - h : y + size / 2 + off;
        return { side: 1 + Math.abs(aside) / 4 + (off > 2 ? 4 : 0), box: [mid - w / 2 - PAD, top, mid + w / 2 + PAD, top + h], words: mid };
      }))),
    );
    for (const o of out) o.lines ??= i + 1;
  });
  return out;
}
/* Where that name goes. `pin`: the middle of its pin on the screen, `size`: how large that is, `way`: places along the line on the screen, `room`: the clear part of that, `sizes`: how much
   room it takes over one line, two and three, and `faces`: the painted landmarks, [left, top, right, bottom], whose chimneys and spires it may touch (`TIPS`). It lies over none of those
   where there is room for it elsewhere */
const FACE = 800;
const TIPS = 5;
export function signed({ pin, size, way, room, sizes, faces = [] }) {
  const cost = (o) => {
    const [l, t, r, b] = o.box;
    const out = Math.max(0, room[0] - l) + Math.max(0, room[1] - t) + Math.max(0, r - room[2]) + Math.max(0, b - room[3]);
    return (out ? 1e5 + out * 100 : 0) + [0, 6, 40][o.lines - 1] + o.side * 14
      + faces.reduce((n, face) => n + (over(o.box, face, -TIPS) ? FACE : 0), 0)
      + way.reduce((n, p) => n + (over(o.box, [...p, ...p], 2) ? 1.5 : 0), 0);
  };
  return places(pin, size, sizes, room).map((o) => ({ ...o, cost: cost(o) })).reduce((a, b) => (b.cost < a.cost ? b : a));
}
