/* The walks as lines on the land, worked out from their recordings: which parts are on the land, the paths they share, how
   far to one side each is drawn where they do, and a colour for each. Plain numbers, so node can run it. */
import { xy } from '../util.js';

/* the parts of a recorded line, [lon, lat, gap] points, that are on the land: some walks go on far beyond it */
export function stretches(W, line) {
  const out = [];
  let run = [];
  for (const [lon, lat, gap] of line) {
    const p = xy(lon, lat);
    const land = W.townOf(p);
    if (gap || !land) {
      if (run.length > 1) out.push(run);
      run = [];
    }
    if (land) run.push(p);
  }
  if (run.length > 1) out.push(run);
  return out;
}

const gone = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
export const length = (p) => p.slice(1).reduce((n, q, i) => n + gone(p[i], q), 0);

/* a path as a walker remembers it: points an even way apart, each drawn towards those round it. Its ends stay */
const STRIDE = 0.35;
function evenly(p) {
  const out = [p[0]];
  let left = STRIDE;
  for (let i = 1; i < p.length; i++) {
    const l = gone(p[i - 1], p[i]);
    let d = left;
    for (; d < l; d += STRIDE) out.push([p[i - 1][0] + ((p[i][0] - p[i - 1][0]) * d) / l, p[i - 1][1] + ((p[i][1] - p[i - 1][1]) * d) / l]);
    left = d - l;
  }
  out.push(p[p.length - 1]);
  return out;
}
export function flowing(p, wide = 3.2) {
  const q = evenly(p);
  if (q.length < 5) return q;
  const R = Math.ceil(wide * 2.4);
  const k = Array.from({ length: R + 1 }, (_, i) => Math.exp(-(i * i) / (2 * wide * wide)));
  return q.map((_, i) => {
    /* less of it towards an end, so that the end is where it was */
    const r = Math.min(R, i, q.length - 1 - i);
    let [x, y, n] = [0, 0, 0];
    for (let j = -r; j <= r; j++) {
      const f = k[Math.abs(j)];
      x += q[i + j][0] * f;
      y += q[i + j][1] * f;
      n += f;
    }
    return [x / n, y / n];
  });
}

/* points by the square of the ground they are in */
export function grid(size) {
  const cells = new Map();
  const cell = (v) => Math.floor(v / size);
  return {
    add(p, item = p) {
      const key = `${cell(p[0])},${cell(p[1])}`;
      if (!cells.has(key)) cells.set(key, []);
      cells.get(key).push(item);
    },
    /* all that is in this square and the eight round it */
    *round(p) {
      for (let x = -1; x < 2; x++) for (let y = -1; y < 2; y++) yield* cells.get(`${cell(p[0]) + x},${cell(p[1]) + y}`) || [];
    },
  };
}
const nearest = (g, p, within, at = (o) => o) => {
  let best = null;
  let d = within;
  for (const o of g.round(p)) {
    const l = gone(at(o), p);
    if (l < d) [best, d] = [o, l];
  }
  return best;
};

/* Many walks share the same paths, a little apart in the recordings. Drawn as they are, they tangle, so whatever runs
   beside a path that is already there becomes that path. `net` is every path once, `own` the runs of each walk along them */
const BESIDE = 1.7;
export function network(walked) {
  const there = grid(BESIDE);
  const net = [];
  const own = walked.map(() => []);
  const long = (runs) => runs.reduce((n, v) => n + length(v), 0);
  const order = walked.map((runs, id) => ({ id, runs: runs.map((v) => flowing(v, 2)) })).sort((a, b) => long(b.runs) - long(a.runs));
  for (const { id, runs } of order) {
    for (const run of runs) {
      const route = [];
      const fresh = [];
      /* a path may pass close to itself: only what is well behind counts as already there */
      const waiting = [];
      let now = null;
      let last = null;
      const end = (join) => {
        if (now) {
          if (join) now.push(join);
          if (length(now) > (join && now.joined ? 3 : join || now.joined ? 6 : 2)) fresh.push(now);
        }
        now = null;
      };
      for (const p of run) {
        while (waiting.length > 14) there.add(waiting.shift());
        const q = nearest(there, p, BESIDE);
        if (q) end(q);
        else {
          if (!now) {
            now = last ? [last] : [];
            now.joined = !!last;
          }
          now.push(p);
          waiting.push(p);
        }
        last = q;
        const to = q || p;
        if (!route.length || gone(to, route[route.length - 1]) > 0.05) route.push(to);
      }
      end(null);
      for (const p of waiting) there.add(p);
      net.push(...fresh.map((v) => flowing(v)));
      if (route.length > 1) own[id].push(flowing(route));
    }
  }
  /* the ends that met another path meet it still, now that both have been smoothed */
  for (const r of net)
    for (const [end, next] of [[0, 1], [r.length - 1, r.length - 2]]) {
      let [best, d] = [null, 1.6];
      for (const o of net) if (o !== r) for (const q of o) if (gone(q, r[end]) < d) [best, d] = [q, gone(q, r[end])];
      if (!best || !next) continue;
      const [x, y] = [best[0] - r[end][0], best[1] - r[end][1]];
      for (let i = 0; i < Math.min(8, r.length >> 1); i++) {
        const k = Math.abs(end - i);
        const f = 1 - i / 8;
        r[k] = [r[k][0] + x * f, r[k][1] + y * f];
      }
    }
  return { net, own };
}

/* How many lanes over, and which way, each point of each walk is drawn, so that walks on the same path run side by side:
   each run of `own` gets `aside`, one [x, y] a point. The net's own direction says which side is which, whichever way a
   walk goes along it */
const MOST = 6;
export function lanes(net, own) {
  const spots = grid(2);
  for (const run of net) {
    run.spots = run.map((p, i) => {
      const [a, b] = [run[Math.max(0, i - 1)], run[Math.min(run.length - 1, i + 1)]];
      const l = gone(a, b) || 1;
      const at = { p, n: [-(b[1] - a[1]) / l, (b[0] - a[0]) / l], run, i, ids: new Set() };
      spots.add(p, at);
      return at;
    });
  }
  const on = own.map((runs, id) => runs.map((run) => run.map((p) => {
    const o = nearest(spots, p, 2, (v) => v.p);
    o?.ids.add(id);
    return o;
  })));
  own.forEach((runs, id) => runs.forEach((run, j) => {
    const raw = on[id][j].map((o) => {
      if (!o) return [0, 0];
      const ids = new Set();
      for (let i = o.i - 4; i <= o.i + 4; i++) o.run.spots[i]?.ids.forEach((v) => ids.add(v));
      const all = [...ids].sort((a, b) => a - b);
      const lane = (all.indexOf(id) - (all.length - 1) / 2) * Math.min(1, MOST / all.length);
      return [o.n[0] * lane, o.n[1] * lane];
    });
    run.aside = raw.map((_, i) => {
      let [x, y, n] = [0, 0, 0];
      for (let k = Math.max(0, i - 12); k <= Math.min(raw.length - 1, i + 12); k++) {
        const f = Math.exp(-((k - i) ** 2) / 50);
        x += raw[k][0] * f;
        y += raw[k][1] * f;
        n += f;
      }
      return [x / n, y / n];
    });
  }));
}

/* Colours in OKLab, so that "far apart" is far apart to the eye. The greens of the forest are left out, so that every line
   shows on the trees */
const HUES = [8, 30, 48, 66, 88, 180, 205, 228, 250, 272, 296, 320, 345];
const LIGHT = [[0.62, 0.19], [0.77, 0.13], [0.46, 0.15], [0.69, 0.1]];
const lab = (l, c, h) => [l, c * Math.cos((h * Math.PI) / 180), c * Math.sin((h * Math.PI) / 180)];
function hex([L, a, b]) {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const rgb = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
  return `#${rgb.map((v) => {
    const c = Math.min(1, Math.max(0, v));
    return Math.round(255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055)).toString(16).padStart(2, '0');
  }).join('')}`;
}
const apart = (a, b) => Math.hypot((a[0] - b[0]) * 1.1, a[1] - b[1], a[2] - b[2]);

/* Gives a hex colour, or null where there is no route, for each walk of `own`. None is used twice, and walks that meet are
   given colours far apart */
export function colours(own) {
  let left = [];
  const boxes = own.map((runs) => new Set(runs.flat().map((p) => `${Math.round(p[0] / 4)},${Math.round(p[1] / 4)}`)));
  const given = own.map(() => null);
  const order = own.map((_, i) => i).filter((i) => boxes[i].size).sort((a, b) => boxes[b].size - boxes[a].size);
  for (const i of order) {
    if (!left.length) left = LIGHT.flatMap(([l, c]) => HUES.map((h) => lab(l, c, h)));
    const met = order.filter((j) => given[j]).map((j) => [given[j], [...boxes[i]].some((k) => boxes[j].has(k)) ? 1 : 0.35]);
    let [best, most] = [0, -1];
    left.forEach((c, n) => {
      const d = Math.min(1, ...met.map(([o, near]) => apart(c, o) / near)) - n * 1e-4;
      if (d > most) [best, most] = [n, d];
    });
    [given[i]] = left.splice(best, 1);
  }
  return given.map((c) => c && hex(c));
}

/* All of it for a list of walks: each gets `near` (it starts on the land), `shown` (it has a route on the land) and, if so,
   `colour` */
export function layWalks(W, list) {
  const { net, own } = network(list.map((w) => stretches(W, w.line)));
  for (const w of list) w.near = !!(w.at && W.townOf(xy(...w.at)));
  lanes(net, own);
  colours(own).forEach((colour, i) => {
    list[i].shown = own[i].length > 0;
    if (colour) list[i].colour = colour;
  });
  return { net, own };
}
