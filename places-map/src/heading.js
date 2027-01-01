/* Which way each painted pub with a 3D shape faces (shaped.js): towards the road nearest its real place, so that its front runs along
   it. Worked out when the bundle is built (scripts/build-places-map.js) from the town's own streets. */
import { unpack } from './detail.js';
import { LOCALS, MARKS } from './monuments.js';
import { xy } from './util.js';

/* the kinds of way it may face (WAYS, scripts/build-places-towns.js): a road from primary to residential, and a service road only
   where none of those is within NEAR map units (about 111 m each), as most are yards and car parks */
const [FIRST, LAST, SERVICE, NEAR] = [1, 4, 5, 0.5];

/* degrees from facing south, towards east: the way from the place to the nearest road, square to it */
export function facing(at, ways) {
  const nearest = (last) => {
    let best = null;
    for (const { kind, p } of ways) {
      if (kind < FIRST || kind > last) continue;
      for (let i = 1; i < p.length; i++) {
        const [a, b] = [p[i - 1], p[i]];
        const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
        const long = dx * dx + dy * dy;
        if (!long) continue;
        const u = Math.max(0, Math.min(1, ((at[0] - a[0]) * dx + (at[1] - a[1]) * dy) / long));
        const [qx, qy] = [a[0] + dx * u - at[0], a[1] + dy * u - at[1]];
        const far = Math.hypot(qx, qy);
        if (!best || far < best.far) {
          const side = Math.sign(-dy * qx + dx * qy) || 1;
          best = { far, x: (-dy * side) / Math.sqrt(long), y: (dx * side) / Math.sqrt(long) };
        }
      }
    }
    return best;
  };
  let road = nearest(LAST);
  if (!road || road.far > NEAR) {
    const any = nearest(SERVICE);
    if (any && (!road || any.far < road.far)) road = any;
  }
  return road ? Math.round((Math.atan2(road.x, road.y) * 180) / Math.PI) : 0;
}

/* `file(slug)` is a town's own file. The heading of each of `ids` */
export function headings(ids, file) {
  const plans = new Map();
  return Object.fromEntries(ids.map((id) => {
    const m = [...LOCALS, ...MARKS].find((o) => o.id === id);
    if (!m?.t) return [id, 0];
    if (!plans.has(m.t)) plans.set(m.t, unpack(Uint8Array.from(file(m.t)).buffer));
    return [id, facing(xy(m.x, m.y), plans.get(m.t)?.ways || [])];
  }));
}

/* how far from a building its roads are wanted, in map units */
const ROUND = 3.3;
/* The ways for wheels round each of `ids`, each stretch as [kind, x1, y1, x2, y2], for where it is stood (scripts/settle-places-map.js) */
export function roads(ids, file, round = ROUND) {
  const plans = new Map();
  const short = (v) => Math.round(v * 100) / 100;
  return Object.fromEntries(ids.map((id) => {
    const m = [...LOCALS, ...MARKS].find((o) => o.id === id);
    if (!m?.t) return [id, []];
    if (!plans.has(m.t)) plans.set(m.t, unpack(Uint8Array.from(file(m.t)).buffer));
    const [x, y] = xy(m.x, m.y);
    const near = (p) => Math.hypot(p[0] - x, p[1] - y) < round;
    return [id, (plans.get(m.t)?.ways || []).filter((w) => w.kind <= SERVICE).flatMap(({ kind, p }) =>
      p.slice(1).flatMap((b, i) => ((near(p[i]) || near(b)) && `${p[i].map(short)}` !== `${b.map(short)}` ? [[kind, ...p[i].map(short), ...b.map(short)]] : [])))];
  }));
}
