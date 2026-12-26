/* Where the real Central line trains are, on this map. The app says which station each is coming to and how soon
   (js/tfl-live-trains.js): TfL predicts arrivals, it does not give positions. */
import { clamp } from './util.js';

/* a train this many seconds from a station, or more, is drawn this far short of it */
const OUT = 90;
const SHORT = 3;

/* [{ id, station, seconds, east }] as [{ id, line, d, dir }]. Distances along the two lines with trains grow towards London,
   so an eastbound one runs down them. Stations that are not on the map are left out. */
export function targetsFor(W, list) {
  const out = [];
  for (const { id, station, seconds, east } of list) {
    const dist = W.stations.find((s) => s.n === station && s.dist)?.dist;
    const line = dist && (dist.main !== undefined ? 'main' : Object.keys(dist).find((n) => W.routes.some((r) => r.n === n && r.k === 'central' && r.trains)));
    if (!line) continue;
    const dir = east === undefined ? null : east ? -1 : 1;
    const short = clamp(seconds / OUT, 0, 1) * SHORT;
    out.push({ id, line, dir, d: clamp(dist[line] - (dir || 1) * short, 0, W.routes.find((r) => r.n === line).len) });
  }
  return out;
}

/* further than this from where any real train is said to be, a carriage is a made-up one */
const REAL = 6;

/* The id of the real train that a carriage at [x, y] is, of those `targetsFor` gave: the nearest, or null */
export function trainAt(W, targets, [x, y]) {
  let best = null;
  let near = REAL;
  for (const { id, line, d } of targets) {
    const p = W.where(W.routes.find((r) => r.n === line), d);
    const far = Math.hypot(p[0] - x, p[1] - y);
    if (far < near) [best, near] = [id, far];
  }
  return best;
}

/* Gives each train on the map a real one to be: the one it had, or else the nearest on its line. One with none has
   `live` null, and goes on pretending */
export function pair(fleet, targets) {
  const free = new Set(targets);
  const had = fleet.map((f) => targets.find((t) => t.line === f.r.n && t.id === f.id));
  for (const t of had) free.delete(t);
  const near = fleet.flatMap((f, i) => (had[i] ? [] : [...free].filter((t) => t.line === f.r.n).map((t) => ({ i, t, far: Math.abs(t.d - f.d) }))));
  for (const { i, t } of near.sort((a, b) => a.far - b.far)) {
    if (had[i] || !free.has(t)) continue;
    had[i] = t;
    free.delete(t);
  }
  fleet.forEach((f, i) => {
    const t = had[i];
    f.id = t ? t.id : null;
    f.live = t ? t.d : null;
    if (t?.dir) f.dir = t.dir;
  });
}

/* on towards where the real one is, no further than `max` at once */
export function follow(f, max) {
  f.d += clamp(f.live - f.d, -max, max);
}
