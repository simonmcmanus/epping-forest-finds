/* Where a pub, or one of a town's other churches, with a 3D shape stands (shaped.js); main churches stand where their paintings do. It is drawn far larger than life, larger still from far off, so on its real place it
   would sit across the streets round it. What it keeps still is the middle of its front, just off the road that it faces (the one
   ahead of it, after `turnDegrees`), and it grows backwards from there: the same front at every zoom. Of the places along that road,
   near its real one, it takes the one where the least of it lies over a road, as large as it is with its town in view, on its
   town's land and off the railway, and across no main building. Where the roads hem it in, some lies over one. Worked out as the map is made (buildings.js), so
   that the owner's sizes and turns count; the owner's moves come on top. */
import ROADS from 'places-map:roads';
import { free, lines } from './beside.js';
import { SHAPE_SIZE, TOWN_POP, kerb, PICTURE, landmark } from './stature.js';
import { YAW } from './constants.js';
import PAINTED from 'places-map:pictures';
import { distLine, inPoly } from './util.js';

/* how much of a road counts against a place: a main road (up to tertiary), a street, a yard's way */
const WEIGHT = [4, 4, 4, 4, 1, 0.25];
/* how far along its road from its real place it is looked for, how far off the kerb its front may stand, in map units (about 111 m) */
const [ALONG, BACK, STEP] = [1.2, [0, 0.15, 0.4], 0.16];
/* and how far forward over the kerb, where there is no room behind it */
const FORWARD = [-0.25, -0.5, -0.75, -1, -1.25, -1.5];
/* how much of a railway and its trains is kept clear of, as they are with a town in view */
const RAIL = 0.45;
/* and how much further off, in map units, it is worth going to have nothing of a street under it */
const ON_ROAD = 2;
/* and to have no main building across it */
const ON_MAIN = 3;

/* how large its shape is with its town in view, for one of its own height */
export const townSize = (m, scale) => m.H * landmark(1, 0.4, 1) * scale * TOWN_POP * SHAPE_SIZE;

/* the points of a footprint about its middle `c`, `wide` across the front and `deep` from it */
export function footprint(c, [nx, ny], wide, deep) {
  const out = [];
  for (let i = 0; i <= 8; i++) for (let k = 0; k <= 5; k++) {
    const [a, b] = [(i / 8 - 0.5) * wide, (k / 5 - 0.5) * deep];
    out.push([c[0] + a * ny + b * nx, c[1] - a * nx + b * ny]);
  }
  return out;
}

const nearest = ([x, y], [, ax, ay, bx, by]) => {
  const [dx, dy] = [bx - ax, by - ay];
  const u = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
  return [ax + dx * u, ay + dy * u];
};
/* how much of these points lie on a road as it is painted, weighed by what road it is */
export function covered(points, roads) {
  let sum = 0;
  for (const p of points) {
    let most = 0;
    for (const road of roads) {
      if (WEIGHT[road[0]] <= most) continue;
      const q = nearest(p, road);
      if (Math.hypot(q[0] - p[0], q[1] - p[1]) < kerb(PICTURE, road[0])) most = WEIGHT[road[0]];
    }
    sum += most;
  }
  return sum / points.length;
}
/* the road ahead of one that stands at `p` and faces `n`, or with none ahead the nearest there is */
export function faced(p, [nx, ny], roads) {
  let [best, far] = [null, Infinity];
  for (const road of roads) {
    const [x, y] = nearest(p, road);
    const d = Math.hypot(x - p[0], y - p[1]);
    const ahead = d < 0.02 ? 1 : ((x - p[0]) * nx + (y - p[1]) * ny) / d;
    /* a yard's way or one that is behind it is taken only with nothing else near */
    const cost = d + (ahead > 0.5 ? 0 : 3) + (road[0] === 5 ? 1.5 : 0);
    if (cost < far) [best, far] = [road, cost];
  }
  return best;
}

/* `m`, a pub as it is in the world, unmoved, `spin` degrees turned by the owner and `scale` times its size. `shape`: its own
   (places-map:shapes). Returns the middle of its front, the way the front faces and how deep its shape is, or null with no road */
export function frontage(W, m, shape, { scale, spin }) {
  const roads = ROADS[m.id];
  if (!roads?.length) return null;
  const turn = ((shape.heading - spin) * Math.PI) / 180;
  const n = [Math.sin(turn), Math.cos(turn)];
  const size = townSize(m, scale);
  const [wide, deep] = [shape.wide * size, shape.deep * size];
  const road = faced(m.p, n, roads);
  const poly = m.town.poly;
  const rails = lines(W, m.p);
  /* the stretches of its town's edge that are anywhere near: the rest of a long outline is not asked about */
  const edge = poly.flatMap((a, i) => {
    const b = poly[(i + 1) % poly.length];
    return Math.min(a[0], b[0]) < m.p[0] + 5 && Math.max(a[0], b[0]) > m.p[0] - 5 && Math.min(a[1], b[1]) < m.p[1] + 5 && Math.max(a[1], b[1]) > m.p[1] - 5 ? [[a, b]] : [];
  });
  /* what the main buildings of its town take of the picture, which it is not to stand across: left, top, right, bottom */
  const [co, si] = [Math.cos(YAW), Math.sin(YAW)];
  const box = ([x, y], w, high) => [x * co - y * si - w / 2, x * si + y * co - high, x * co - y * si + w / 2, x * si + y * co];
  const mains = W.marks.filter((o) => o.town === m.town).map((o) => {
    const high = o.H * landmark(1, 0.4, 1) * TOWN_POP;
    return box(o.stand, (high * PAINTED[o.pic][0]) / PAINTED[o.pic][1], high);
  });
  /* how much of one of them is behind or before it, 0 to 1 */
  const across = (c) => {
    const [l, t, r, b] = box(c, Math.hypot(wide, deep) * 0.85, size);
    return Math.max(0, ...mains.map((o) => (Math.max(0, Math.min(r, o[2]) - Math.max(l, o[0])) * Math.max(0, Math.min(b, o[3]) - Math.max(t, o[1]))) / Math.min((r - l) * (b - t), (o[2] - o[0]) * (o[3] - o[1]))));
  };
  let best = null;
  /* the places along one road: its stretch nearest to here and those that carry it on, end to end and much the same way */
  const along = (backs) => {
    const [ox, oy] = nearest(m.p, road);
    const long = Math.hypot(road[3] - road[1], road[4] - road[2]) || 1;
    const spots = [];
    const seen = new Set([road]);
    for (const way of seen) {
      const [, ax, ay, bx, by] = way;
      const count = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / STEP));
      for (let i = 0; i <= count; i++) {
        const q = [ax + ((bx - ax) * i) / count, ay + ((by - ay) * i) / count];
        if (Math.hypot(q[0] - ox, q[1] - oy) <= ALONG) spots.push(q);
      }
      for (const next of roads) {
        if (next[0] !== way[0] || seen.has(next)) continue;
        const [, cx, cy, dx, dy] = next;
        const joined = [[ax, ay], [bx, by]].some(([x, y]) => (x === cx && y === cy) || (x === dx && y === dy));
        const same = Math.abs((dx - cx) * (road[3] - road[1]) + (dy - cy) * (road[4] - road[2])) / ((Math.hypot(dx - cx, dy - cy) || 1) * long);
        if (joined && same > 0.7 && Math.min(Math.hypot(cx - ox, cy - oy), Math.hypot(dx - ox, dy - oy)) <= ALONG) seen.add(next);
      }
    }
    /* the likeliest first, so that most of the others need no look at all: the further one is from where it would be, the more
       it counts against it */
    const tries = spots.flatMap((q) => backs.map((back) => ({ q, back, away: Math.hypot(q[0] - ox, q[1] - oy) + Math.abs(back) }))).sort((a, b) => a.away - b.away);
    for (const { q, back, away } of tries) {
      if (best && away >= best.cost) break;
      const out = kerb(PICTURE, road[0]) + back;
      const front = [q[0] - n[0] * out, q[1] - n[1] * out];
      const c = [front[0] - (n[0] * deep) / 2, front[1] - (n[1] * deep) / 2];
      /* only what can reach under it is looked at, or this would take long */
      const reach = Math.hypot(wide, deep) / 2 + 0.5;
      const within = (ax, ay, bx, by) => Math.min(ax, bx) < c[0] + reach && Math.max(ax, bx) > c[0] - reach && Math.min(ay, by) < c[1] + reach && Math.max(ay, by) > c[1] - reach;
      /* a main building across it, or a little of a road under it, counts for a little distance */
      let cost = away + across(c) * ON_MAIN;
      if (best && cost >= best.cost) continue;
      const points = footprint(c, n, wide, deep);
      cost += covered(points, roads.filter(([, ax, ay, bx, by]) => within(ax, ay, bx, by))) * ON_ROAD;
      if (best && cost >= best.cost) continue;
      /* no distance is worth a hanging edge or a train. Far from the edge, one look says which side of it all of them are */
      const by = edge.filter(([a, b]) => within(a[0], a[1], b[0], b[1]));
      /* its outline, or where its flat painting is drawn instead (`shape` false), that one's ends, which face the camera */
      const half = (size / SHAPE_SIZE) * m.shape / 2;
      const ends = m.flat ? [-half, half].map((k) => [c[0] + co * k, c[1] - si * k]) : [];
      const hanging = by.length
        ? [...points.filter((p, i) => i < 6 || i >= 48 || i % 6 === 0 || i % 6 === 5), ...ends].filter((p) => by.some((e) => distLine(...p, e, true) < 0.12) || !inPoly(...p, poly)).length
        : inPoly(...c, poly) ? 0 : 50;
      if (hanging) cost += 10 + hanging * 2;
      if (rails.some((line) => [front, [c[0] - (n[0] * deep) / 2, c[1] - (n[1] * deep) / 2]].some((at) => free(line, at, [n[1], -n[0]], wide / 2, RAIL, RAIL) < 0))) cost += 20;
      if (!best || cost < best.cost) best = { cost, at: front, hanging };
    }
  };
  along(BACK);
  /* with no room on the land behind that kerb it stands forward, over its road, by as little as brings all of it on */
  if (best?.hanging) along(FORWARD);
  return best && { at: best.at, n, deep: shape.deep };
}
