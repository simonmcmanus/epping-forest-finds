/* The shapes the map is made of, in map units: towns, lines, stations, woods, water, greens and the herds. */
import TOWNS from 'places-map:towns';
import D from '../data/woods-and-rails.json';
import WATER from '../data/water.json';
import { MARKS, GREENS } from './monuments.js';
import { herds } from './cows.js';
import { SPUR } from './constants.js';
import { clamp, xy, inPoly, distLine, box, chaikin, even, relax } from './util.js';
export function buildWorld(seen) {
  const towns = TOWNS.map((t, i) => {
    const poly = relax(
      even(
        t.border.map((p) => xy(...p)),
        0.7,
        true,
      ),
      9,
      true,
    );
    return { ...t, i, poly, box: box(poly), c: xy(t.centre.lon, t.centre.lat) };
  });
  const townOf = (p) =>
    towns.find((t) => p[0] >= t.box[0] && p[0] <= t.box[2] && p[1] >= t.box[1] && p[1] <= t.box[3] && inPoly(...p, t.poly));
  const raw = Object.fromEntries(D.routes.map((r) => [r.n, r.p]));
  {
    const q = raw.wanstead;
    let k = 14,
      b = 1e9;
    for (let i = 14; i < q.length; i++) {
      const d = Math.hypot(q[i][0] - 0.00864, q[i][1] - 51.5688);
      if (d < b) {
        b = d;
        k = i;
      }
    }
    raw.wanstead = [q[0], ...q.slice(k)];
  }
  /* on from Leytonstone through Leyton to Stratford, following the real line, then off towards Mile End */
  const south = [
    [0.0036, 51.56263],
    [-0.00546, 51.55659],
    [-0.00661, 51.55577],
    [-0.0074, 51.552],
    [-0.0053, 51.5475],
    [-0.0033, 51.5417],
    [-0.0062, 51.5385],
    [-0.0125, 51.5345],
  ];
  const west = [
    [-0.01997, 51.58291],
    [-0.02494, 51.58236],
    [-0.0283, 51.58197],
    [-0.0312, 51.5814],
  ];
  const defs = [
    { n: 'main', k: 'central', p: [...raw.main, ...south], trains: 2 },
    { n: 'wanstead', k: 'central', p: [...[...raw.wanstead].reverse(), ...south], trains: 1, startOpen: true },
    { n: 'roding', k: 'central', p: raw.roding, trains: 0 },
    { n: 'chingford', k: 'over', p: [...[...raw.chingford].reverse(), ...west], trains: 1 },
  ];
  const routes = defs.map((r) => {
    let p = relax(
      even(
        chaikin(
          r.p.map((q) => xy(...q)),
          false,
          2,
        ),
        0.6,
        false,
      ),
      12,
      false,
    );
    const cum = [0];
    /* off to London: a short viaduct past the last of the land, then cloud */
    if (r.trains) {
      let k = p.length - 1;
      while (k > 0 && !townOf(p[k])) k--;
      p = p.slice(0, k + 1 + Math.round(SPUR / 0.6));
    }
    for (let i = 1; i < p.length; i++) cum.push(cum[i - 1] + Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]));
    return { ...r, p, cum, len: cum[cum.length - 1], stops: [] };
  });
  const where = (r, d) => {
    d = clamp(d, 0, r.len);
    let lo = 1,
      hi = r.p.length - 1;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      r.cum[m] < d ? (lo = m + 1) : (hi = m);
    }
    const a = r.p[lo - 1],
      b = r.p[lo],
      u = (d - r.cum[lo - 1]) / (r.cum[lo] - r.cum[lo - 1] || 1);
    return [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u];
  };
  const list = [
    ...D.stations.map((s) => ({ n: s.n, p: xy(s.x, s.y), central: s.central })),
    { n: 'Leyton', p: xy(-0.0054, 51.5566), central: true },
  ].filter((s) => townOf(s.p) || towns.some((t) => distLine(...s.p, t.poly, true) < 1.5));
  for (const s of list) {
    let on = null,
      best = 5;
    for (const r of routes) {
      if (s.central !== (r.k === 'central')) continue;
      let b = 1e9,
        at = 0,
        q = null;
      r.p.forEach((v, i) => {
        const d = Math.hypot(v[0] - s.p[0], v[1] - s.p[1]);
        if (d < b) {
          b = d;
          at = r.cum[i];
          q = v;
        }
      });
      if (b < 5) {
        r.stops.push(at);
        if (b < best) {
          best = b;
          on = q;
        }
      }
    }
    if (on) s.p = on;
    s.town = townOf(s.p) || null;
  }
  for (const t of towns) t.station = list.find((s) => s.n === t.name);
  for (const r of routes) {
    r.stops.sort((a, b) => a - b);
    r.spans = {};
    r.runs = [];
    /* which stretch of line belongs to which town, so it rises with the land */
    let cur = null;
    for (let i = 0; i < r.p.length; i++) {
      const t = townOf(r.p[i]) || null;
      if (!cur || cur.t !== t) {
        if (cur) {
          cur.p.push(r.p[i]);
          cur.b = r.cum[i];
        }
        cur = { t, p: [r.p[i]], a: r.cum[i], b: r.cum[i] };
        r.runs.push(cur);
      } else {
        cur.p.push(r.p[i]);
        cur.b = r.cum[i];
      }
    }
    for (const s of r.runs) if (s.t) (r.spans[s.t.slug] = r.spans[s.t.slug] || []).push([s.a, s.b]);
  }
  const marks = MARKS.map((m, i) => ({
    ...m,
    p: xy(m.x, m.y),
    town: towns.find((t) => t.slug === m.t),
    order: MARKS.slice(0, i).filter((o) => o.t === m.t).length,
  }));
  const greens = GREENS.map((v) => {
    const rings = v.rings.map((r) =>
        relax(
          even(
            r.map((p) => xy(...p)),
            0.35,
            true,
          ),
          3,
          true,
        ),
      ),
      b = box(rings.flat());
    return { ...v, rings, town: towns.find((t) => t.slug === v.t), q: [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2], H: 1.2, pop: 1 };
  });
  const onGreen = (x, y, pad) => greens.find((v) => v.rings.some((r) => inPoly(x, y, r) || distLine(x, y, r, true) < pad));
  return {
    herds: herds(seen, { xy, towns, townOf, distLine }),
    towns,
    townOf,
    routes,
    stations: list,
    marks,
    greens,
    onGreen,
    where,
    forest: D.forest.map((r) => r.map((p) => xy(...p))),
    water: WATER.map((v) => v.o),
    ponds: WATER.filter((v) => v.n)
      .map((v) => {
        const b = box(v.o);
        return { o: v.o, q: [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2] };
      })
      .filter((v) => townOf(v.q)),
  };
}
