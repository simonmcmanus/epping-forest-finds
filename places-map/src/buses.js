/* Where the real buses are, on this map. The app says which stop each is coming to and how soon (js/tfl-live-buses.js):
   TfL predicts arrivals, it does not give positions. The routes and where their stops are along them come from
   scripts/build-places-buses.js, in tenths of a map unit. Nothing here draws (busfleet.js). */
import BUSES from '../data/bus-routes.json';
import { MARK } from './opening.js';
import { clamp, lonLat, smooth } from './util.js';

/* how far a bus goes in a second, in map units: about 18 km an hour */
export const SPEED = 0.045;
/* further than this from where it is now said to be, it is simply there */
const JUMP = 15;
/* TfL's clock can be a little ahead of the bus, which waits rather than backing up, up to this far */
const BACK = 3;
/* how long, in seconds, one that TfL no longer lists takes to fade */
export const FADE = 1.5;
/* one that comes onto the map springs up from the road, with the bounce of the map's buildings, this long after the one before it, and is at rest after so many seconds */
const APART = 0.13;
const SPRUNG = 1.2;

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

/* [{ id, line, stop, seconds, way }] as [{ key, route, at, seconds }]: the stop it is coming to, as a distance along its
   way. Routes and stops that the map does not have are left out */
export function busTargets(list) {
  const out = [];
  for (const { id, line, stop, seconds, way } of list) {
    const route = routeFor(line, [stop], way);
    if (!route) continue;
    const i = route.stops.findIndex((s) => s.stop === stop);
    out.push({ key: `${line}:${id}`, route, at: route.stops[i].d, seconds });
  }
  return out;
}

/* the way of a line that has these stops on it (that which TfL says, where both do), or null */
const routeFor = (line, stops, way) => {
  const has = ROUTES.filter((r) => r.line === line && r.stops.some((s) => stops.includes(s.stop)));
  return has.find((r) => r.way === way) || has[0] || null;
};

/* Every stop of that way, in order, as the panel lists them (js/transit.js): [{ stop, name, town, at, geo, d }], `d` how
   far along the way it is, `town`, `at`
   and `geo` (its [longitude, latitude], for the app's pin) null where the stop is off the land */
export function stopsOf(line, stops, way) {
  return (routeFor(line, stops, way)?.stops || []).map(({ stop, d }) => {
    const spot = where(routeFor(line, stops, way), d);
    return { stop, d, name: BUSES.names[stop] || '', town: spot ? spot[4] : null, at: spot ? [spot[0], spot[1]] : null, geo: spot ? lonLat(spot[0], spot[1]) : null };
  });
}

/* how far along its way a bus is that is due in `seconds`: as far back from that stop as it would go in that time at SPEED,
   however many stops that is, so it keeps moving, but never before the start of its way. One that is overdue (less than no
   seconds) has gone on past the stop at the same speed, no further than the last stop of its way */
export const along = ({ route, at, seconds }) => Math.min(route.stops[route.stops.length - 1].d, Math.max(0, at - seconds * SPEED));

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

/* Where the way goes off a stretch of land that it is on, as [d, which way off, the town it goes on in or null]: not where it begins or ends
   at its first or last stop, and a gap at a border is no edge of the land */
const cutsOf = ({ stops, pieces }) =>
  pieces.flatMap(({ town, points }) =>
    [[points[0][2], -1], [points[points.length - 1][2], 1]]
      .filter(([d, way]) => (way > 0 ? d < stops[stops.length - 1].d - 0.3 : d > stops[0].d + 0.3))
      .map(([d, way]) => {
        const next = pieces.find((o) => o.town !== town && [0.3, 1, 2].some((more) => d + way * more >= o.points[0][2] && d + way * more <= o.points[o.points.length - 1][2]));
        return [d, way, next?.town || null];
      }),
  );
const CUTS = new WeakMap();
/* A bus `long` whose middle is `d` along its way, as { at: as `where` has it, there: how much of it there is, 0 to 1 }, or null where there is
   nothing of it. It is whole until its nose is over the edge of the land, and fades from there until it is its own length past (as a carriage
   does, ends.js). `stands(town)`: how much of a town is, as one that goes on into a town that is away leaves the land there too */
export function crossing(route, d, long, stands = () => 1) {
  if (!CUTS.has(route)) CUTS.set(route, cutsOf(route));
  let cut = null;
  for (const c of CUTS.get(route)) if (!cut || Math.abs(c[0] - d) < Math.abs(cut[0] - d)) cut = c;
  let at = where(route, d);
  if (!cut) return at && { at, there: 1 };
  const [end, way, next] = cut;
  const inside = (end - d) * way;
  const share = next ? 1 - stands(next) : 1;
  const there = 1 - share * (1 - clamp((inside / long + 1) / 1.3, 0, 1));
  if (!at) {
    const last = where(route, end);
    at = last && inside > -long && [last[0] - last[2] * inside * way, last[1] - last[3] * inside * way, last[2], last[3], last[4]];
  }
  return at && there ? { at, there } : null;
}

/* What is left of a bus's way from `d` along it to its last stop, as the stretches of it that are on the land:
   [{ town, points }], with points as in ROUTES */
export function ahead({ stops, pieces }, d) {
  const end = stops[stops.length - 1].d;
  const out = [];
  for (const { town, points } of pieces) {
    const from = Math.max(d, points[0][2]);
    const to = Math.min(end, points[points.length - 1][2]);
    if (to <= from) continue;
    const cut = (at) => {
      let i = 1;
      while (i < points.length - 1 && points[i][2] < at) i++;
      const [ax, ay, a] = points[i - 1];
      const [bx, by, b] = points[i];
      const u = (at - a) / (b - a || 1);
      return [ax + (bx - ax) * u, ay + (by - ay) * u, at];
    };
    out.push({ town, points: [cut(from), ...points.filter((p) => p[2] > from && p[2] < to), cut(to)] });
  }
  return out;
}

/* The key of the bus or carriage that a point of the screen is on, or null. Each is [{ key, a, b, r }], as it is drawn: the
   line from one end of it to the other, and half its width; one given as `at` is a spot. The point is on it within `slack`
   of its sides and ends, or within `reach` of its middle line, so a small one far off can still be hit. Of two, the one
   whose side is nearest */
export function busAt(things, x, y, reach, slack = 0) {
  let best = null;
  let near = Infinity;
  for (const { key, at, a = at, b = at, r = 0 } of things) {
    const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
    const u = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1)));
    const d = Math.hypot(x - a[0] - dx * u, y - a[1] - dy * u);
    if (d <= Math.max(reach, r + slack) && d - r < near) [best, near] = [key, d - r];
  }
  return best;
}

/* A bus or a carriage as it shows on the screen, for `busAt`: it stands on (x, y, z), lies along [dx, dz], and is `long`
   and `wide` to either side of its middle and `high`. `screen(x, y, z)` is where a point of the scene is */
export function shownAs({ key, x, y, z, dx, dz, long, wide, high }, screen) {
  const up = y + high / 2;
  const mid = screen(x, up, z);
  const off = (p) => Math.hypot(p[0] - mid[0], p[1] - mid[1]);
  return {
    key,
    a: screen(x + dx * long, up, z + dz * long),
    b: screen(x - dx * long, up, z - dz * long),
    r: Math.max(off(screen(x - dz * wide, up, z + dx * wide)), off(screen(x, y + high, z))),
  };
}

/* which bus is picked after a tap on the bus `key`, or on none (null): a second tap on the same one lets it go */
export const picking = (picked, key) => (key && key !== picked ? key : null);

/* How much of a bus is there: it springs up once it is on the map. `age` is for how long it has been, less than nothing while those before it come, or null */
export const risen = ({ age }) => (age === null ? 0 : age >= SPRUNG ? 1 : MARK.at(age));
/* these buses come onto the map now, one shortly after the other */
export const arise = (buses) => buses.forEach((bus, i) => (bus.age = -i * APART));

/* while all of the movement is stopped nothing springs up or fades: those that are on the map are whole, now and after, and the ones that are to go have gone */
export function stand(fleet) {
  for (const [key, bus] of fleet) {
    if (bus.fading !== undefined) fleet.delete(key);
    else if (bus.age !== null) bus.age = Infinity;
  }
}

/* The buses there are, by key: those that are listed stay where they are and head for their new place, and the rest
   start to fade */
export function steer(fleet, targets) {
  const listed = new Set();
  for (const t of targets) {
    listed.add(t.key);
    const had = fleet.get(t.key);
    if (had && had.route === t.route) delete Object.assign(had, t).fading;
    else fleet.set(t.key, { ...t, d: along(t), age: null });
  }
  for (const [key, bus] of fleet) if (!listed.has(key)) bus.fading ??= FADE;
}

/* `dt` seconds on: each creeps to where it is due, catching up no faster than four times its speed, and never backwards
   for a small difference. A fading one goes on until it has faded */
export function drive(fleet, dt) {
  for (const [key, bus] of fleet) {
    bus.seconds -= dt;
    if (bus.age !== null) bus.age += dt;
    if (bus.fading !== undefined && (bus.fading -= dt) <= 0) {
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

/* Where a bus at [x, y] is drawn by a station's building, which is painted far larger than life and pushed off its line
   (beside.js): never between the building and the rails, or over them, but behind it, on the far side from them. `q` and
   `foot` are the middle of the building's foot and which way that lies, `half` half its drawn width, `off` straight away
   from its line and `rails` where that line is, as far that way from `q` (less than nothing). `reach`, of one with a 3D
   shape, is how far that goes from `q` that way, where a flat one goes as far as its foot is turned. The bus
   itself reaches [away from the line, along it]. It draws out as it comes to the building, so nothing jumps */
export function behind([x, y], { q, foot, half, off, rails, reach }, [deep, long]) {
  const [dx, dy] = [x - q[0], y - q[1]];
  const across = dx * off[0] + dy * off[1];
  const push = (reach ?? Math.abs(foot[0] * off[0] + foot[1] * off[1]) * half) + deep - across;
  if (push <= 0) return [x, y];
  const beside = Math.abs(dy * off[0] - dx * off[1]) - Math.abs(foot[1] * off[0] - foot[0] * off[1]) * half - long;
  /* a road well over on the other side of the line stays where it is */
  const by = push * (1 - smooth(0, Math.max(1.5, push), beside)) * smooth(rails - 2.5, rails - 1, across);
  return [x + off[0] * by, y + off[1] * by];
}
