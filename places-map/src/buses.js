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

/* Where a bus at `at` drives that goes the way `on`, each [x, y], with the railway `slim` wide and the bus reaching `half` to its side. The line is drawn wider than life and
   covers part of a street that runs along it, as Grove Green Road does: there the bus keeps to the edge of it, on its own side. The more it turns to cross the line
   the less it is moved, so that nothing jumps. One right on the middle of it, which has no side of its own, is not moved: it is not seen there (`railway`) */
export const BED = 1.6;
const ALONG = [0.55, 0.85];
const CELL = 3;
/* the segments of a line, as [ax, ay, bx, by], by the squares of the land that each is in: `about(x, y, reach, take)` hands `take` those within `reach` of [x, y], and no
   more than the few beside them */
function sorted(line) {
  const cells = new Map();
  for (let i = 1; i < line.length; i++) {
    const [a, b] = [line[i - 1], line[i]];
    const seg = [a[0], a[1], b[0], b[1]];
    for (let cx = Math.floor(Math.min(a[0], b[0]) / CELL); cx <= Math.floor(Math.max(a[0], b[0]) / CELL); cx++)
      for (let cy = Math.floor(Math.min(a[1], b[1]) / CELL); cy <= Math.floor(Math.max(a[1], b[1]) / CELL); cy++) {
        const key = cx * 4096 + cy;
        if (!cells.has(key)) cells.set(key, []);
        cells.get(key).push(seg);
      }
  }
  return (x, y, reach, take) => {
    for (let cx = Math.floor((x - reach) / CELL); cx <= Math.floor((x + reach) / CELL); cx++)
      for (let cy = Math.floor((y - reach) / CELL); cy <= Math.floor((y + reach) / CELL); cy++) {
        const list = cells.get(cx * 4096 + cy);
        if (list) for (let i = 0; i < list.length; i++) take(list[i]);
      }
  };
}
export function kerbs(lines) {
  const about = lines.map(sorted);
  /* the nearest segment of a line so far, filled again for each */
  let [x, y, hx, hy, d, ox, oy, on] = [0, 0, 0, 0, 0, 0, 0, 0];
  const take = ([ax, ay, bx, by]) => {
    const [dx, dy] = [bx - ax, by - ay];
    const u = clamp(((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1), 0, 1);
    const [px, py] = [x - ax - dx * u, y - ay - dy * u];
    const far = Math.hypot(px, py);
    if (far < d) [d, ox, oy, on] = [far, px, py, Math.abs(dx * hx + dy * hy) / (Math.hypot(dx, dy) || 1)];
  };
  return (at, heading, slim, half) => {
    [x, y] = at;
    [hx, hy] = heading;
    const need = BED * slim + half;
    for (let i = 0; i < about.length; i++) {
      d = Infinity;
      about[i](x, y, need, take);
      if (!d || d >= need) continue;
      const by = ((need - d) * smooth(0, 0.15 * need, d) * smooth(...ALONG, on)) / d;
      [x, y] = [x + ox * by, y + oy * by];
    }
    return [x, y];
  };
}

/* How far to each side of a line's middle its rails and the platforms beside them reach, at its full width (NEAR, platforms.js), and how much further out a bus
   begins to fade as it comes to them. The kerb above keeps one along the line clear of both */
export const BAND = 1.28;
const RAMP = 0.3;

/* how far a point is from a box `l` by `w` to each side of [0, 0], and from the segment a to b */
const fromBox = (u, v, l, w) => Math.hypot(Math.max(0, Math.abs(u) - l), Math.max(0, Math.abs(v) - w));
function fromLine(u, v, au, av, bu, bv) {
  const [du, dv] = [bu - au, bv - av];
  const k = clamp(((u - au) * du + (v - av) * dv) / (du * du + dv * dv || 1), 0, 1);
  return Math.hypot(u - au - du * k, v - av - dv * k);
}
/* how far the segment a to b is from that box, 0 where it runs into it */
function apart(au, av, bu, bv, l, w) {
  /* cut down to the part of it that is inside the box, if any is */
  let [from, to] = [0, 1];
  for (let side = 0; side < 4 && from <= to; side++) {
    const p = side < 2 ? (side ? bu - au : au - bu) : side === 3 ? bv - av : av - bv;
    const q = side < 2 ? (side ? l - au : au + l) : side === 3 ? w - av : av + w;
    if (!p) to = q < 0 ? -1 : to;
    else if (p < 0) from = Math.max(from, q / p);
    else to = Math.min(to, q / p);
  }
  if (from <= to) return 0;
  return Math.min(fromBox(au, av, l, w), fromBox(bu, bv, l, w), fromLine(l, w, au, av, bu, bv), fromLine(l, -w, au, av, bu, bv), fromLine(-l, w, au, av, bu, bv), fromLine(-l, -w, au, av, bu, bv));
}

/* The drawn lines, each a list of [x, y], as a bus has to keep off them. Returns, for a bus with its middle at [x, y] that lies along [dx, dy] and reaches `long` to its ends
   and `side` to its sides, with the line `slim` wide: how much of it there is to be, from 1, clear of the rails, to 0, on any part of them. Nothing is made anew */
export function railway(lines) {
  const about = lines.map(sorted);
  let [x, y, dx, dy, long, side, near] = [0, 0, 0, 0, 0, 0, 0];
  const take = ([ax, ay, bx, by]) => {
    const d = apart((ax - x) * dx + (ay - y) * dy, (ay - y) * dx - (ax - x) * dy, (bx - x) * dx + (by - y) * dy, (by - y) * dx - (bx - x) * dy, long, side);
    if (d < near) near = d;
  };
  return (px, py, ux, uy, l, w, slim) => {
    [x, y, dx, dy, long, side] = [px, py, ux, uy, l, w];
    near = Infinity;
    const reach = Math.hypot(long, side) + (BAND + RAMP) * slim;
    for (let i = 0; i < about.length; i++) about[i](x, y, reach, take);
    return clamp((near - BAND * slim) / (RAMP * slim), 0, 1);
  };
}

/* The stretches of a way, as [from, to] along it, where a bus is not to stand: `clear(d)` is how much of one there is at `d` */
export function fouled({ stops }, clear, step = 0.1) {
  const out = [];
  const end = stops[stops.length - 1].d;
  let from = null;
  for (let d = stops[0].d; ; d = Math.min(end, d + step)) {
    const on = clear(d) < 0.98;
    if (on && from === null) from = d > stops[0].d ? d - step : d - 1;
    if (from !== null && (!on || d >= end)) {
      out.push([from, on ? d + 1 : d]);
      from = null;
    }
    if (d >= end) return out;
  }
}

/* Where a bus heads for, how far along its way: where it is due (`along`), but one that would wait on a crossing, at a stop there or at the end of its way, stands short
   of it, or goes on past it where it is on it already. `stretches`: `fouled`. `still`: nothing moves, so none is left anywhere on one */
export function waiting(bus, stretches, still = false) {
  const goal = along(bus);
  const on = stretches.find(([from, to]) => goal > from && goal < to);
  if (!on) return goal;
  const [from, to] = on;
  const { stops } = bus.route;
  const [first, last] = [stops[0].d, stops[stops.length - 1].d];
  if (!still && !(bus.at >= from && bus.at <= to) && to < last) return goal;
  return from <= first || (to < last && bus.d > from + 0.05) ? to : from;
}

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
  for (let n = 0; n < pieces.length; n++) {
    const { town, points } = pieces[n];
    /* a way's last stop may be a hair past where its line ends */
    if (d < points[0][2] || d > points[points.length - 1][2] + (n === pieces.length - 1 ? 0.2 : 0)) continue;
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
export function steer(fleet, targets, goal = along) {
  const listed = new Set();
  for (const t of targets) {
    listed.add(t.key);
    const had = fleet.get(t.key);
    if (had && had.route === t.route) delete Object.assign(had, t).fading;
    else fleet.set(t.key, { ...t, d: goal(t), age: null });
  }
  for (const [key, bus] of fleet) if (!listed.has(key)) bus.fading ??= FADE;
}

/* `dt` seconds on: each creeps to where it is due, catching up no faster than four times its speed, and never backwards
   for a small difference. A fading one goes on until it has faded */
export function drive(fleet, dt, goal = along) {
  for (const [key, bus] of fleet) {
    bus.seconds -= dt;
    if (bus.age !== null) bus.age += dt;
    if (bus.fading !== undefined && (bus.fading -= dt) <= 0) {
      fleet.delete(key);
      continue;
    }
    const to = goal(bus);
    const gap = to - bus.d;
    if (Math.abs(gap) > JUMP) bus.d = to;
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
