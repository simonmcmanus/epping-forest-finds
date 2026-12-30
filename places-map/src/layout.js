/* Everything about the map that never changes, as plain numbers: run by scripts/build-places-map.js, which puts the
   answer in the bundle, so a phone only has to read it. world.js turns it back into the map. */
import { shapes } from './shapes.js';
import { plan } from './planting.js';
import { spread } from './locals.js';
import { KINDS } from './constants.js';
import { footprints } from './sidings.js';
import { inPoly } from './util.js';

const cut = (v, n = 3) => Math.round(v * 10 ** n) / 10 ** n;
const line = (p) => p.flatMap((q) => [cut(q[0]), cut(q[1])]);

export function layout() {
  const W = shapes();
  /* none of them on a yard's tracks */
  const sidings = footprints(W);
  const trees = plan(W).trees.filter((q) => !sidings.some((ring) => inPoly(q.x, q.y, ring)));
  const town = (t) => (t ? t.i : -1);
  return {
    towns: W.towns.map((t) => ({
      slug: t.slug,
      name: t.name,
      c: t.c.map((v) => cut(v)),
      poly: line(t.poly),
      station: t.station ? W.stations.indexOf(t.station) : -1,
    })),
    routes: W.routes.map((r) => ({
      n: r.n,
      k: r.k,
      trains: r.trains,
      startOpen: r.startOpen || 0,
      ...(r.high && { high: r.high.map((v) => cut(v)) }),
      ...(r.under && { under: cut(r.under) }),
      p: line(r.p),
      stops: r.stops.map((v) => cut(v)),
      runs: r.runs.map((s) => [town(s.t), r.p.indexOf(s.p[0]), s.p.length]),
    })),
    /* 1 for one with the Underground's sign, 0 for the Overground's */
    stations: W.stations.map((s) => [
      s.n,
      cut(s.p[0]),
      cut(s.p[1]),
      s.central || s.tube ? 1 : 0,
      town(s.town),
      /* how far along each line it stops on, by the line's name */
      Object.fromEntries(Object.entries(s.dist || {}).map(([n, d]) => [n, cut(d)])),
    ]),
    /* where each building stands, its height, and its foot as the planting saw it: half its width, and its height */
    marks: Object.fromEntries(W.marks.map((m) => [m.id, [m.q[0], m.q[1], m.H, m.v.X, m.v.Y, m.v.w, m.v.up].map((v) => cut(v))])),
    /* the pubs and churches of a raised town: where each stands on it and how tall it is, or null with no room for it */
    locals: Object.fromEntries(Object.entries(spread(W)).map(([id, v]) => [id, v && v.map((n) => cut(n))])),
    greens: W.greens.map((v) => v.rings.map(line)),
    forest: W.forest.map(line),
    /* x, y, height, kind, what it is (1 flipped, 2 in real woodland, 4 beside a line, 8 a bush), tone, for each town */
    trees: W.towns.map((t) =>
      trees
        .filter((q) => q.t === t)
        .flatMap((q) => [
          cut(q.x, 2),
          cut(q.y, 2),
          cut(q.h, 2),
          KINDS.indexOf(q.kind),
          (q.flip ? 1 : 0) + (q.wood ? 2 : 0) + (q.side ? 4 : 0) + (q.bush ? 8 : 0),
          cut(q.tone, 2),
        ]),
    ),
  };
}
