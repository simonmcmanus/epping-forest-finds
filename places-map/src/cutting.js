/* The railway goes down into a shallow cutting where a road or a footbridge crosses over it, so that the road has only a
   little way to rise. Depths and widths here are at a line's full width (`slim` 1, stature.js): all of them are times that.
   A station by such a bridge goes down with the line and is level from end to end. Where the line is over a road or meets
   one on the level, on its arches and near the edge of a town it stays on the ground. */
import { distLine, inPoly, clamp } from './util.js';

/* how deep at most, how far the dip reaches to each side, and the least that lets it have all of its depth */
export const DEEP = 1.3,
  REACH = 14,
  FULL = 3;
/* half the floor of a cutting, and how far its banks reach out for each unit of depth */
export const FLOOR = 1.8,
  LEAN = 0.4;
const CLIMB = 9,
  STATION = 2.8,
  /* a station this near a crossing is down in the same cutting */
  HELD = 6,
  OTHER = 1,
  EDGE = 1.5,
  STEP = 0.8;
/* a line comes out of its tunnel (`under`, shapes.js) up a short ramp, `OUT` long at most, from a mouth this deep (rails.js) */
export const MOUTH = 1.5,
  OUT = 4;
export const halfAt = (deep) => FLOOR + LEAN * deep;

/* where on a route [x, y] is: how far along, and how far off */
function onRoute(W, r, x, y) {
  let best = { d: 1e9, at: 0 };
  for (let i = 1; i < r.p.length; i++) {
    const [a, b] = [r.p[i - 1], r.p[i]];
    const [u, v] = [b[0] - a[0], b[1] - a[1]];
    const l = u * u + v * v || 1;
    const k = clamp(((x - a[0]) * u + (y - a[1]) * v) / l, 0, 1);
    const d = Math.hypot(x - a[0] - u * k, y - a[1] - v * k);
    if (d < best.d) best = { d, at: r.cum[i - 1] + Math.sqrt(l) * k };
  }
  return best;
}

/* Where another line passes under one that is up on its arches, as far along that one as it does: the arches make way there, and it rises a little (rails.js) */
export function spans(W) {
  for (const h of W.routes) {
    if (!h.high) continue;
    h.over = [];
    for (const o of W.routes)
      for (let j = 1; o !== h && j < h.p.length; j++) {
        const [c, d] = [h.p[j - 1], h.p[j]];
        for (let i = 1; i < o.p.length; i++) {
          const [a, b] = [o.p[i - 1], o.p[i]];
          const den = (b[0] - a[0]) * (d[1] - c[1]) - (b[1] - a[1]) * (d[0] - c[0]);
          if (!den) continue;
          const t = ((c[0] - a[0]) * (d[1] - c[1]) - (c[1] - a[1]) * (d[0] - c[0])) / den,
            u = ((c[0] - a[0]) * (b[1] - a[1]) - (c[1] - a[1]) * (b[0] - a[0])) / den;
          if (t < 0 || t > 1 || u < 0 || u > 1) continue;
          const at = h.cum[j - 1] + u * (h.cum[j] - h.cum[j - 1]);
          /* only where it is all the way up, and once where two lines share their track */
          if (at >= h.high[0] && at <= h.high[1] && !h.over.some((v) => Math.abs(v - at) < 1)) h.over.push(at);
        }
      }
  }
}

/* Gives every route its `cut(d)`, the depth `d` along it, and `dips`, the crossings it goes down for. Each town gets
   `cuts`, the lines of its cuttings: points [x, z, to the side x, to the side z, depth] */
export function cut(W, crossings) {
  spans(W);
  for (const t of W.towns) t.cuts = [];
  for (const r of W.routes) {
    const meets = crossings.map((c) => ({ c, ...onRoute(W, r, c.x, c.y) })).filter((m) => m.d < 0.6 && m.at >= r.under);
    const level = [
      ...meets.filter((m) => m.c.how === 'level' || (['under', 'unsaid'].includes(m.c.how) && m.c.kind < 6)).map((m) => [m.at - OTHER, m.at + OTHER]),
      ...(r.high ? [[r.high[0] - CLIMB, r.high[1] + CLIMB]] : []),
    ];
    /* how far from `at` the line may still dip, going `way` */
    const room = (at, way, town, others) => {
      let far = REACH;
      for (const [a, b] of [...level, ...others]) {
        if (at > a && at < b) return 0;
        const gap = way > 0 ? a - at : at - b;
        if (gap >= 0) far = Math.min(far, gap);
      }
      for (let x = 0; x <= far; x += 0.5) {
        const d = at + way * x,
          p = W.where(r, d);
        if (d < 0 || d > r.len || W.townOf(p) !== town || distLine(...p, town.poly, true) < EDGE || W.marks.some((m) => Math.hypot(m.p[0] - p[0], m.p[1] - p[1]) < 2)) return Math.max(0, x - 0.5);
      }
      return far;
    };
    const dips = meets
      .filter((m) => m.c.how === 'over' || m.c.how === 'foot')
      .map((m) => {
        const town = W.townOf(W.where(r, m.at));
        /* the stretch that lies level at the bottom: the crossing, and the platforms of a station beside it */
        let [from, to] = [m.at, m.at];
        for (const s of r.stops) if (Math.abs(s - m.at) < HELD) [from, to] = [Math.min(from, s - STATION), Math.max(to, s + STATION)];
        const others = r.stops.filter((s) => s < from || s > to).map((s) => [s - STATION, s + STATION]);
        const sides = town ? [room(from, -1, town, others), room(to, 1, town, others)] : [0, 0];
        /* a level stretch that is itself over a road or off the town cannot go down */
        for (let d = from; d <= to && town; d += 0.5) if (level.some(([a, b]) => d > a && d < b)) sides[0] = 0;
        const share = Math.min(1, Math.min(...sides) / FULL);
        return { c: m.c, town, at: m.at, from, to, sides, deep: share < 0.2 ? 0 : DEEP * share };
      })
      .filter((m) => m.deep)
      .sort((a, b) => a.at - b.at);
    const bell = (m, d) => {
      const [out, reach] = d < m.from ? [m.from - d, m.sides[0]] : [Math.max(0, d - m.to), m.sides[1]];
      return out >= reach ? 0 : m.deep * Math.cos((Math.PI * out) / (2 * reach)) ** 2;
    };
    r.dips = dips;
    const dipped = (d) => {
      let deep = 0;
      for (const [i, m] of dips.entries()) {
        deep = Math.max(deep, bell(m, d));
        /* two that are near each other are one cutting */
        const n = dips[i + 1];
        if (n && d > m.to && d < n.from && n.from - m.to < REACH && n.town === m.town) {
          const k = (1 - Math.cos((Math.PI * (d - m.to)) / (n.from - m.to))) / 2;
          deep = Math.max(deep, m.deep + (n.deep - m.deep) * k);
        }
      }
      return deep;
    };
    /* and every station is level from end to end, as deep as the line is at its middle */
    const stops = r.stops.map((s) => [s, dipped(s)]);
    const level2 = (d) => stops.reduce((deep, [s, at]) => at + (deep - at) * clamp((Math.abs(d - s) - STATION) / 2, 0, 1), dipped(d));
    /* the ramp down to a tunnel ends where the next station's platforms begin, and is level from there */
    const top = r.under ? Math.min(r.under + OUT, ...r.stops.filter((s) => s > r.under).map((s) => s - STATION)) : 0;
    r.cut = r.under ? (d) => Math.max(level2(d), MOUTH * clamp((top - d) / (top - r.under), 0, 1) ** 1.5) : level2;
    /* the stretches that are cut, for the land to open there */
    let run = null;
    /* `before`, `after`: the points either side of it, where the line is level again. A short one is opened from there to there,
       or the line would dip under closed ground */
    let before = null;
    const end = (after) => {
      if (run && run.pts.length < 3) run.pts = [run.before, ...run.pts, after].filter((q) => q && W.townOf(q) === run.town);
      if (run && run.pts.length > 1) {
        const mid = run.pts[run.pts.length >> 1];
        /* a line that two routes share is cut once */
        if (!run.town.cuts.some((o) => o.some((q) => Math.hypot(q[0] - mid[0], q[1] - mid[1]) < 2 * halfAt(DEEP)))) run.town.cuts.push(run.pts);
      }
      run = null;
    };
    if (dips.length || r.under)
      for (let d = r.under; d <= r.len; d += STEP) {
        const deep = r.cut(d);
        const [a, p, b] = [-0.4, 0, 0.4].map((o) => W.where(r, d + o));
        const town = deep > 0.03 && W.townOf(p);
        const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
        const point = [p[0], p[1], -(b[1] - a[1]) / l, (b[0] - a[0]) / l, deep];
        if (!town) end(point);
        else {
          if (run && run.town !== town) end(point);
          run ||= { town, pts: [], before };
          run.pts.push(point);
        }
        before = point;
      }
    end();
  }
}

/* how deep the line is at the crossing `c`, at its full width */
export function deepAt(W, c) {
  return Math.max(0, ...W.routes.filter((r) => r.cut).map((r) => { const m = onRoute(W, r, c.x, c.y); return m.d < 0.6 ? r.cut(m.at) : 0; }));
}

/* the outline of one cutting: down one side and back up the other */
export const mouth = (pts) =>
  [1, -1].flatMap((s) => (s > 0 ? pts : [...pts].reverse()).map(([x, z, nx, nz, deep]) => ({ x: x + s * nx * halfAt(deep), z: z + s * nz * halfAt(deep), out: [s * nx * halfAt(deep), s * nz * halfAt(deep)] })));

/* no house or tree of a town stands in a cutting or on its banks, as wide as those are from where each house is seen by
   itself (for `without`, plan.js). Towns are built right up to the line, so more than that would cost them their houses */
export function banksOn(t) {
  return t.cuts.map((pts) => {
    const line = pts.map(([x, y]) => [x, y]);
    const mid = line[line.length >> 1];
    const long = line.length * STEP;
    return {
      foot: mid,
      at: (x, y, size = 0.06) => Math.abs(x - mid[0]) < long && Math.abs(y - mid[1]) < long && inPoly(x, y, t.poly) && distLine(x, y, line, false) < 0.21 + size / 2 - 0.03,
    };
  });
}
