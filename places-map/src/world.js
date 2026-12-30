/* The map as it runs: the layout worked out when the bundle was built (layout.js), and the herds, which move. */
import SPOTS from '../data/spots.json';
import LAYOUT from 'places-map:layout';
import FOREST from 'places-map:forest';
import { sketches } from './sketch.js';
import { without } from './plan.js';
import WATER from '../data/water.json';
import RIVERS from '../data/rivers.json';
import PANES from '../data/panes.json';
import { MARKS, STOOD } from './monuments.js';
import PAINTED from 'places-map:pictures';
import SHAPES from 'places-map:shapes';
import { banksOf } from './rivers.js';
import { TREE_CELLS, YAW } from './constants.js';
import { box, clamp, distLine, inland, inPoly, insideOf, xy } from './util.js';
import { ASHORE } from './stature.js';
import { crossover } from './ends.js';

const points = (flat) => {
  const p = [];
  for (let i = 0; i < flat.length; i += 2) p.push([flat[i], flat[i + 1]]);
  return p;
};

/* where one stands in a raised town, off its streets, and how much smaller than full it has to be there (spots.json) */
const settled = (id) => (SPOTS[id] ? { spot: SPOTS[id].slice(0, 2), raise: SPOTS[id][2], clearFrom: SPOTS[id][3], ...(SPOTS[id].length > 4 ? { hold: { by: SPOTS[id].slice(4, 6), at: SPOTS[id][6], push: Array.from({ length: (SPOTS[id].length - 7) / 3 }, (_, i) => SPOTS[id].slice(7 + 3 * i, 10 + 3 * i)) } } : {}) } : {});

export function buildWorld() {
  const plans = sketches(FOREST);
  const towns = LAYOUT.towns.map((t, i) => {
    const poly = points(t.poly);
    /* `reach`: how far its land goes from its middle */
    let sketch;
    return { slug: t.slug, name: t.name, i, get sketch() {
      /* `before`: a landmark has been moved, and the trees before it go (buildings.js) */
      return (sketch ||= this.before ? without(plans[i](), this.before) : plans[i]());
    }, poly, box: box(poly), c: t.c, reach: Math.max(...poly.map((p) => Math.hypot(p[0] - t.c[0], p[1] - t.c[1]))) };
  });
  /* The town on the other side of each stretch of an outline, from one point to the next (`beside`), or -1 where the land ends. Two that share a
     border have the same points along it (borders.js) */
  const sides = new Map();
  const side = (t, k) => [t.poly[k], t.poly[(k + 1) % t.poly.length]].map(String).sort().join();
  for (const t of towns) t.poly.forEach((_, k) => sides.set(side(t, k), [...(sides.get(side(t, k)) || []), t.i]));
  for (const t of towns) t.beside = t.poly.map((_, k) => sides.get(side(t, k)).find((i) => i !== t.i) ?? -1);
  const stations = LAYOUT.stations.map(([n, x, y, central, t, dist]) => ({ n, p: [x, y], central: !!central, town: towns[t] || null, dist }));
  LAYOUT.towns.forEach((t, i) => (towns[i].station = stations[t.station]));
  const holds = towns.map((t) => insideOf(t.poly));
  const townOf = (p) =>
    towns.find((t, i) => p[0] >= t.box[0] && p[0] <= t.box[2] && p[1] >= t.box[1] && p[1] <= t.box[3] && holds[i](p[0], p[1]));

  const routes = LAYOUT.routes.map((r) => {
    const p = points(r.p);
    const cum = [0];
    for (let i = 1; i < p.length; i++) cum.push(cum[i - 1] + Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]));
    /* which stretch of line belongs to which town, so it rises with the land */
    const runs = r.runs.map(([t, from, n]) => ({ t: towns[t] || null, p: p.slice(from, from + n), a: cum[from], b: cum[from + n - 1] }));
    const under = r.under || 0;
    return { ...r, p, cum, runs, len: cum[cum.length - 1], under, up: under ? p.filter((_, i) => cum[i] >= under) : p };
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

  // Both live TfL arrival estimates and the simulated journeys use the
  // terminal's measured deck centre, not the station entrance's rounded stop.
  for (const r of routes) {
    const x = crossover(r);
    if (!x || x.start === undefined) continue;
    const first = stations.find((s) => s.dist?.[r.n] === r.stops[0]);
    if (first) {
      first.dist = { ...first.dist, [r.n]: x.stand };
      first.p = where(r, x.stand);
    }
    r.stops = [x.stand, ...r.stops.slice(1)];
  }

  const greens = LAYOUT.greens.map((rings) => ({ rings: rings.map(points) }));
  const water = [...WATER.map((v) => v.o), ...RIVERS.map(banksOf)].map((o) => ({ o, box: box(o) }));
  const beside = (x, y, r, b, pad) =>
    x > b[0] - pad && x < b[2] + pad && y > b[1] - pad && y < b[3] + pad && (inPoly(x, y, r) || distLine(x, y, r, true) < pad);

  for (const t of towns) {
    const q = LAYOUT.trees[t.i];
    t.wood = [];
    for (let i = 0; i < q.length; i += 6) {
      const [x, y, h, kind, is, tone] = q.slice(i, i + 6);
      const bush = !!(is & 8);
      t.wood.push({
        x,
        y,
        size: h,
        h: (h * 680) / 664,
        w: (h * 512) / 664,
        cell: TREE_CELLS[kind],
        flip: !!(is & 1),
        wood: !!(is & 2),
        side: !!(is & 4),
        bush,
        /* one that stands for a wood over the app's map. On the land the wood has trees of its own (sketch.js) */
        flat: !!(is & 2) && !(is & 12),
        tone,
        z0: -h * (bush ? 0.43 : 0.018),
        t,
        /* in the way of a herd: 1 while it stands, 0 once it has been cleared */
        up: 1,
        goal: 1,
      });
    }
  }
  const marks = MARKS.map((m, i) => {
    const [x, y, H, X, Y, w, up] = LAYOUT.marks[m.id];
    return { ...m, ...settled(m.id), pic: m.id, panes: PANES[m.id], p: xy(m.x, m.y), order: MARKS.slice(0, i).filter((o) => o.t === m.t).length, stand: [x, y], q: [x, y], H, size: 1, bounce: 1, v: { X, Y, w, up }, town: towns.find((t) => t.slug === m.t) };
  });
  /* The pubs and churches that only a raised town has: none of them is in `marks`, which the whole forest goes by. `p` is its real place (or just in from the edge of the land),
     `stand` where it is with its town in view (locals.js), which for one with a 3D shape is `p` too */
  const locals = STOOD.filter((m) => LAYOUT.locals[m.id]).map((m) => {
    const [x, y, H] = LAYOUT.locals[m.id];
    const p = m.fountain ? xy(m.x, m.y) : inland(xy(m.x, m.y), towns.find((t) => t.slug === m.t).poly, ASHORE);
    /* one with a 3D shape has but the one spot, or it would be seen to jump between them */
    const stand = SHAPES[m.id] ? [...p] : [x, y];
    /* `v.Y`: how far to the front it is, for which of two is pointed at */
    return { ...m, ...settled(m.id), shape: m.fountain ? SHAPES[m.id].wide : PAINTED[m.pic][0] / PAINTED[m.pic][1], p, stand, q: [...stand], H, size: 1, bounce: 1, pop: 0, speed: 0, born: 0, v: { Y: stand[0] * Math.sin(YAW) + stand[1] * Math.cos(YAW) }, town: towns.find((t) => t.slug === m.t) };
  });
  /* which of its town's each is (plots.js) */
  // Small freestanding memorials do not replace houses or consume a building plot.
  const plotted = locals.filter((m) => m.k !== "memorial");
  plotted.forEach((m, i) => (m.plot = plotted.slice(0, i).filter((o) => o.town === m.town).length));
  return {
    towns,
    townOf,
    routes,
    stations,
    marks,
    locals,
    greens,
    onGreen: (x, y, pad) => greens.some((v) => v.rings.some((r) => inPoly(x, y, r) || distLine(x, y, r, true) < pad)),
    rivers: RIVERS.map((r) => ({ ...r, box: box(r.p) })),
    inWater: (x, y, pad) => water.some((v) => beside(x, y, v.o, v.box, pad)),
    where,
    forest: LAYOUT.forest.map(points),
    herds: [],
  };
}
