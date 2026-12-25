/* Where the real buses are, on this map. The app says which stop each is coming to and how soon (js/tfl-live-buses.js):
   TfL predicts arrivals, it does not give positions. The routes and where their stops are along them come from
   scripts/build-places-buses.js, in tenths of a map unit. Nothing here draws (busfleet.js). */
import BUSES from '../data/bus-routes.json';
import { clamp } from './util.js';

/* how far a bus goes in a second, in map units: about 18 km an hour */
export const SPEED = 0.045;
/* further than this from where it is now said to be, it is simply there */
const JUMP = 15;
/* TfL's clock can be a little ahead of the bus, which waits rather than backing up, up to this far */
const BACK = 3;
/* one that has been due this long, in seconds, is not about any more */
const GONE = -120;

export const ROUTES = BUSES.order.flatMap((id) =>
  BUSES.routes[id].map((way, i) => ({
    line: id,
    way: i,
    stops: way.stops.map(([stop, d]) => ({ stop, d: d / 10 })),
    pieces: way.pieces.map(({ t, a, p }) => {
      const points = [];
      let at = a / 10;
      for (let k = 0; k < p.length; k += 2) {
        const q = [p[k] / 10, p[k + 1] / 10];
        if (k) at += Math.hypot(q[0] - points[points.length - 1][0], q[1] - points[points.length - 1][1]);
        points.push([...q, at]);
      }
      return { town: t, points };
    }),
  })),
);

/* [{ id, line, stop, seconds, way }] as [{ key, route, at, from, seconds }]: the stop it is coming to and the one before,
   as distances along its way. Routes and stops that the map does not have are left out */
export function busTargets(list) {
  const out = [];
  for (const { id, line, stop, seconds, way } of list) {
    const ways = ROUTES.filter((r) => r.line === line && r.stops.some((s) => s.stop === stop));
    const route = ways.find((r) => r.way === way) || ways[0];
    if (!route) continue;
    const i = route.stops.findIndex((s) => s.stop === stop);
    out.push({ key: `${line}:${id}`, route, at: route.stops[i].d, from: route.stops[Math.max(0, i - 1)].d, seconds });
  }
  return out;
}

/* how far along its way a bus is that is due in `seconds`: no further back than the stop before */
export const along = ({ at, from, seconds }) => at - clamp(seconds * SPEED, 0, at - from);

/* [x, y, dx, dy, town] at `d` along a way, or null where the way is off the land */
export function where({ pieces }, d) {
  for (const { town, points } of pieces) {
    if (d < points[0][2] || d > points[points.length - 1][2]) continue;
    let i = 1;
    while (i < points.length - 1 && points[i][2] < d) i++;
    const [ax, ay, a] = points[i - 1];
    const [bx, by, b] = points[i];
    const u = (d - a) / (b - a || 1);
    const l = Math.hypot(bx - ax, by - ay) || 1;
    return [ax + (bx - ax) * u, ay + (by - ay) * u, (bx - ax) / l, (by - ay) / l, town];
  }
  return null;
}

/* The buses there are, by key: those that are listed stay where they are and head for their new place, and the rest go */
export function steer(fleet, targets) {
  const listed = new Set();
  for (const t of targets) {
    listed.add(t.key);
    const had = fleet.get(t.key);
    if (had && had.route === t.route) Object.assign(had, t);
    else fleet.set(t.key, { ...t, d: along(t) });
  }
  for (const key of [...fleet.keys()]) if (!listed.has(key)) fleet.delete(key);
}

/* `dt` seconds on: each creeps to where it is due, catching up no faster than four times its speed, and never backwards
   for a small difference */
export function drive(fleet, dt) {
  for (const [key, bus] of fleet) {
    bus.seconds -= dt;
    if (bus.seconds < GONE) {
      fleet.delete(key);
      continue;
    }
    const goal = along(bus);
    const gap = goal - bus.d;
    if (Math.abs(gap) > JUMP) bus.d = goal;
    else if (gap > 0) bus.d += Math.min(gap, 4 * SPEED * dt);
    else if (gap < -BACK) bus.d -= Math.min(-gap, 4 * SPEED * dt);
  }
}
