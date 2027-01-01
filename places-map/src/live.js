/* Where the real Central line and Overground trains are, on this map. The app says which station each is coming to and how soon
   (js/tfl-live-trains.js): TfL predicts arrivals, it does not give positions. */
import { clamp } from './util.js';

/* a train this many seconds from a station, or more, is drawn this far short of it */
const OUT = 90;
const SHORT = 3;

/* Which branch each real train was last known to be on, by its id */
const known = new WeakMap();

/* The lines with trains that have this station: two from Leytonstone on towards London */
const linesOf = (W, dist) => Object.keys(dist || {}).filter((n) => W.routes.some((r) => r.n === n && r.k === 'central' && r.trains));

/* The one branch that is named in TfL's words for where a train is ("Between Wanstead and Leytonstone"), or undefined */
function namedIn(W, location) {
  if (!location) return undefined;
  const lines = new Set(W.stations.flatMap((s) => {
    const on = linesOf(W, s.dist);
    return on.length === 1 && location.includes(s.n) ? on : [];
  }));
  return lines.size === 1 ? [...lines][0] : undefined;
}

/* TfL's Overground lines, by their line on this map */
const OVER = { weaver: 'chingford', suffragette: 'barking' };
/* the name of TfL's line that runs on a route */
export const lineOf = (r) => (r.k === 'central' ? 'central' : Object.keys(OVER).find((line) => OVER[line] === r.n));

/* TfL writes Queens Road where the map has Queen’s Road */
const plain = (name) => String(name || '').replace(/[’']/g, '').toLowerCase();
const stationOn = (W, name, n) => W.stations.find((s) => plain(s.n) === plain(name) && s.dist?.[n] !== undefined);

/* An Overground train: the way it goes is that of its next two stops in time, and failing that of where it goes. The
   Weaver line's other branches call at no station of this one, so their trains are not placed */
function overground(W, { id, line, station, seconds, then, to }) {
  const n = OVER[line];
  const at = stationOn(W, station, n);
  if (!at) return null;
  const towards = (name) => Math.sign((stationOn(W, name, n)?.dist[n] ?? at.dist[n]) - at.dist[n]);
  /* off this map: London is beyond the far end of the Chingford branch, Gospel Oak before the near end of the other */
  const home = n === 'chingford' && plain(to) === plain(at.n);
  const beyond = home || (n === 'barking' && /gospel oak/i.test(to)) ? -1 : 1;
  const dir = towards(then) || towards(to) || beyond;
  const short = clamp(seconds / OUT, 0, 1) * SHORT;
  return { id, line: n, dir, d: clamp(at.dist[n] - dir * short, 0, W.routes.find((r) => r.n === n).len) };
}

/* [{ id, station, seconds, east, location }] as [{ id, line, d, dir }]. Distances along the two lines with trains grow
   towards London, so an eastbound one runs down them. Stations that are not on the map are left out, and so is a train
   coming in to where the branches meet when nothing says, or has said, which one it is on. */
export function targetsFor(W, list) {
  const out = [];
  if (!known.has(W)) known.set(W, new Map());
  const branches = known.get(W);
  /* where the branches meet: the first station, coming from the far end, that both have */
  const junction = W.stations.filter((s) => linesOf(W, s.dist).length > 1).sort((a, b) => a.dist.main - b.dist.main)[0];
  for (const train of list) {
    const { id, station, seconds, east, location } = train;
    if (OVER[train.line]) {
      const target = overground(W, train);
      if (target) out.push(target);
      continue;
    }
    const at = W.stations.find((s) => s.n === station && s.dist);
    const lines = linesOf(W, at?.dist);
    if (!lines.length) continue;
    const dir = east === undefined ? null : east ? -1 : 1;
    const short = clamp(seconds / OUT, 0, 1) * SHORT;
    const branch = lines.length === 1 ? lines[0] : namedIn(W, location) || branches.get(id);
    if (branch) branches.set(id, branch);
    /* short of the junction from the far end, it is on one branch or the other and main would be a guess */
    else if (at === junction && dir !== -1 && short > 0) continue;
    const line = lines.includes(branch) ? branch : 'main';
    out.push({ id, line, dir, d: clamp(at.dist[line] - (dir || 1) * short, 0, W.routes.find((r) => r.n === line).len) });
  }
  return out;
}

/* further than this from where any real train is said to be, a carriage is a made-up one */
const REAL = 6;

/* The id of the real train that a carriage at [x, y] is, of those `targetsFor` gave: the nearest, or null. `on` is the
   route of the carriage: it is a train of its own TfL line */
export function trainAt(W, targets, [x, y], on) {
  let best = null;
  let near = REAL;
  for (const { id, line, d } of targets) {
    if (on && lineOf(on) !== lineOf(W.routes.find((r) => r.n === line))) continue;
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

/* on towards where the real one is, no further than `max` at once, and coming down the line no nearer its start than `least` */
export function follow(f, max, least = 0) {
  const to = f.live < f.d ? Math.max(f.live, Math.min(least, f.d)) : f.live;
  f.d += clamp(to - f.d, -max, max);
}
