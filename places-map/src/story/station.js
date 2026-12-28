/* What really runs at Leytonstone station, for the page's board and for the map: the Central line and the buses, asked of TfL with the app's own files, which are
   in this bundle. One question for each stop: one for whole lines is ten times as large by day. The buses are put where they are expected to be (buses.js), and only
   ever real ones: with nothing true to show there is no board and no bus */
import live from '../../../js/tfl-live-trains.js';
import buses from '../../../js/tfl-live-buses.js';
import { SPEED, along, busTargets, where } from '../buses.js';
import { clamp, smooth } from '../util.js';
import STATION from '../../data/station-buses.json';

const WAYS = STATION.routes;
const TUBE = '940GZZLULYS';
const API = 'https://api.tfl.gov.uk/StopPoint/';
/* the last word on the tube platforms and on the station's own stops, and then the stops where the buses that have just set off come next */
export const ASKED = [TUBE, ...STATION.stops, ...STATION.beyond];
/* asked again once, so late, for a reader who is still there, in ms */
const AGAIN = 30000;
const ROUNDS = 2;
/* an answer says nothing after so long, in ms */
const STALE = 120000;
/* a bus that was due this soon, in seconds, and is on no list any more has been and gone: it drives on */
const GONE = 20;

/* where it goes, in as few words as its own sign: 'Hackney, Town Hall' goes to Hackney */
const named = (name) => String(name || '').replace(/ (Underground|Rail) Station$/, '').split(',')[0].trim();
/* the next train or bus of each kind that sets off from the station, the soonest first: [{ kind, line, to, seconds }]. One that ends its way here goes nowhere */
export function board(arrivals, now) {
  const at = live.serverNow(arrivals, now);
  const next = new Map();
  for (const { vehicleId, naptanId, lineId, lineName, destinationName, timeToStation, timestamp } of arrivals) {
    const kind = naptanId === TUBE ? 'tube' : STATION.stops.includes(naptanId) ? 'bus' : null;
    const to = named(destinationName);
    if (!kind || !vehicleId || !to || /^Leytonstone\b(?! House)/.test(to) || !Number.isFinite(timeToStation)) continue;
    const age = Math.max(0, at - Date.parse(timestamp)) || 0;
    const seconds = Math.round(timeToStation - age / 1000);
    if (age > STALE || seconds < 0) continue;
    const key = `${lineId}:${vehicleId}`;
    if (!(next.get(key)?.seconds <= seconds)) next.set(key, { kind, line: lineName || lineId, to, seconds });
  }
  return [...next.values()].sort((a, b) => a.seconds - b.seconds);
}

/* the buses of an answer, with those of the list before it, `secs` seconds ago, that have since called where they were due and are on no list now. One
   that ends its way there does not */
export function onward(now, before, secs) {
  const has = new Set(now.map(({ id, line }) => `${line}:${id}`));
  const ends = ({ line, stop }) => WAYS[line].some((way) => way.stops[way.stops.length - 1][0] === stop);
  return [...now, ...before.map((bus) => ({ ...bus, seconds: bus.seconds - secs })).filter((bus) => !has.has(`${bus.line}:${bus.id}`) && bus.seconds < GONE && !ends(bus))];
}

/* is this bus on its way yet? One that is only due to set out is nowhere on the road */
export const under = ({ line, stop, seconds, way }) => {
  const its = WAYS[line] || [];
  const at = [its[way], ...its].map((w) => w?.stops.find(([id]) => id === stop)).find(Boolean);
  return !!at && at[1] / 10 >= seconds * SPEED;
};

/* No bus is drawn in another. TfL's times do not say where in a queue each of them is, so of two that come out closer than `ROOM`, in map units, now or in one of the next
   seconds of `SOON`, the one that is due later waits a little further back, and it is left out where there is no room for that. Two that pass one another have a side of the road each */
const ROOM = 1;
const SOON = [0, 8, 16, 24, 32];
const BACK = 5;
export function queued(list) {
  const kept = [];
  const out = [];
  for (const bus of [...list].sort((a, b) => a.seconds - b.seconds)) {
    const [target] = busTargets([bus]);
    if (!target) continue;
    const path = (late) => SOON.map((t) => where(target.route, along({ ...target, seconds: bus.seconds + late - t })));
    for (let i = 0; i <= BACK; i++) {
      const late = (i * ROOM) / 2 / SPEED;
      const mine = path(late);
      if (kept.some((other) => other.some((q, k) => q && mine[k] && Math.hypot(q[0] - mine[k][0], q[1] - mine[k][1]) < ROOM && q[2] * mine[k][2] + q[3] * mine[k][3] > -0.5))) continue;
      kept.push(mine);
      out.push({ ...bus, seconds: bus.seconds + late });
      break;
    }
  }
  return out;
}

/* Where a bus at `at` drives that goes the way `on`, each [x, y], with the railway `slim` wide and the bus reaching `half` to its side. The line is drawn wider than life and
   covers part of a street that runs along it, as Grove Green Road does: there the bus keeps to the edge of it, on its own side. The more it turns to cross the line
   the less it is moved, so that nothing jumps */
const BED = 1.6;
const ALONG = [0.55, 0.85];
export const kerbs = (lines) => (at, on, slim, half) => {
  let [x, y] = at;
  for (const line of lines) {
    let near = null;
    for (let i = 1; i < line.length; i++) {
      const [[ax, ay], [bx, by]] = [line[i - 1], line[i]];
      const [dx, dy] = [bx - ax, by - ay];
      const u = clamp(((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1), 0, 1);
      const off = [x - ax - dx * u, y - ay - dy * u];
      const d = Math.hypot(...off);
      if (!near || d < near.d) near = { d, off, along: Math.abs(dx * on[0] + dy * on[1]) / (Math.hypot(dx, dy) || 1) };
    }
    if (!near?.d) continue;
    const by = (Math.max(0, BED * slim + half - near.d) * smooth(...ALONG, near.along)) / near.d;
    [x, y] = [x + near.off[0] * by, y + near.off[1] * by];
  }
  return [x, y];
};

/* `onBoard({ rows, at })` with each answer, `at` being now by the reader's clock, and `onBoard(null)` when there is nothing true to show. `drive(list)` puts the
   buses on the map. `good(connection)`: may this one be asked over? The rest is for tests */
export function station({ onBoard = () => {}, good = () => true, drive, ...world }) {
  const fetch = world.fetch || ((...a) => globalThis.fetch(...a));
  const now = world.now || (() => Date.now());
  const later = world.setTimeout || ((run, ms) => globalThis.setTimeout(run, ms));
  const never = world.clearTimeout || ((id) => globalThis.clearTimeout(id));
  const calm = world.calm || (() => !!globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
  let on = false;
  let rounds = 0;
  /* the timer for when what is shown is too old, and when its answer came */
  let old = 0;
  let came = 0;
  /* the board is told of nothing once, not again and again */
  let said;
  let list = null;
  let heard = 0;
  const say = (board) => {
    if (!on || (!board && said === null)) return;
    onBoard((said = board));
  };
  const clear = () => {
    never(old);
    if (list) drive([]);
    list = null;
  };
  /* all of the stops as one answer. One that does not come is left out, and with none there is no answer */
  async function ask(_, how) {
    rounds++;
    const answers = await Promise.all(ASKED.map((id) => fetch(`${API}${id}/Arrivals`, how).then((r) => (r.ok ? r.json() : null)).catch(() => null)));
    const some = answers.filter(Array.isArray);
    came = now();
    return { ok: some.length > 0, json: async () => some.flat(), headers: null };
  }
  function onArrivals(arrivals) {
    /* a first answer is awaited */
    if (arrivals === undefined || !on) return;
    /* the last round is over: nothing more is asked */
    if (rounds >= ROUNDS) later(() => on && rounds >= ROUNDS && feed.stop(), 0);
    if (!arrivals) {
      /* what is still fresh stays when a round fails, and after the last one */
      if (!list) say(null);
      return;
    }
    const at = now();
    list = onward(buses.estimate(arrivals, at).filter(under), list || [], (at - heard) / 1000);
    heard = at;
    drive(queued(list));
    const rows = board(arrivals, at);
    say(rows.length ? { rows, at } : null);
    never(old);
    old = later(() => {
      clear();
      say(null);
    }, Math.max(0, came + STALE - at));
  }
  const feed = live.poller({ ...world, good: (c) => !calm() && good(c), fetch: ask, every: AGAIN, flag: '__ffLiveBusesOn', holds: true, read: () => [], onTrains: () => {}, onArrivals });
  return {
    start() {
      if (on) return;
      on = true;
      rounds = 0;
      said = undefined;
      feed.start();
    },
    stop() {
      if (!on) return;
      on = false;
      feed.stop();
      clear();
    },
  };
}
