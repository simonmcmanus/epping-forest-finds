/* The owner's own adjustments to the painted buildings, data/places-map/buildings.json, fetched as the map is made: an edit of
   that file shows with no rebuild. For each building: `scale`, how large it is drawn (1 as it is), and `eastMetres` and
   `northMetres`, how far it is moved; and `turnDegrees`, for a pub with a 3D shape (shaped.js), how much further round it is turned,
   clockwise seen from above; and `bounce`, how much it
   springs and squashes as it comes up or is nudged: 0 not at all, 1 as the buildings do; and `shape`, false to draw a pub that has a 3D shape as its flat
   painting; and `sizes`, how large it is in a raised town (stature.js `SIZES`), for all of them at the top of the file and for one
   in its line. Anything missing or wrong is the default, so the file can never stop the map. */
import SHAPES from 'places-map:shapes';
import { townSize } from './frontage.js';
import { METRE } from './plan.js';
import { SIZES } from './stature.js';
import { YAW } from './constants.js';
import { clamp, xy } from './util.js';

export const FILE = 'buildings.json';
/* How long the map waits for it, in ms: it is made without it rather than late, and takes it when it comes. And how long
   until it is given up */
export const HOLD = 700;
const WAIT = 30000;
/* what is cleared at a landmark's foot, in map units (about 111 m): to each side, behind and in front of it */
const FOOT = { wide: 0.2, back: 0.2, front: 0.25 };
/* and of the far-off trees, which are as tall as hills: from this far behind its foot to this far in front */
const FAR = { back: 0.5, front: 2.5 };

export async function adjustments(base, wait = WAIT) {
  const stop = new AbortController();
  const late = setTimeout(() => stop.abort(), wait);
  try {
    const answer = await fetch(`${base}${FILE}`, { signal: stop.signal });
    return answer.ok ? parse(await answer.json()) : new Map();
  } catch {
    return new Map();
  } finally {
    clearTimeout(late);
  }
}

const number = (v, or) => (typeof v === 'number' && Number.isFinite(v) ? v : or);
/* each of `or`'s sizes, as `v` has it where that is a number above nothing */
const sized = (v, or) => Object.fromEntries(Object.entries(or).map(([key, usual]) => [key, number(v?.[key], 0) > 0 ? clamp(v[key], 0.2, 5) : usual]));
export function parse(file) {
  const all = sized(file?.sizes, SIZES);
  const list = Array.isArray(file?.buildings) ? file.buildings : [];
  const by = new Map(list.filter((b) => typeof b?.id === 'string').map((b) => [b.id, {
    scale: number(b.scale, 1) > 0 ? clamp(number(b.scale, 1), 0.2, 5) : 1,
    east: clamp(number(b.eastMetres, 0), -2000, 2000),
    north: clamp(number(b.northMetres, 0), -2000, 2000),
    turn: number(b.turnDegrees, 0) % 360,
    bounce: clamp(number(b.bounce, 1), 0, 3),
    flat: b.shape === false,
    sizes: sized(b.sizes, all),
  }]));
  /* and for one with no line of its own */
  by.sizes = all;
  return by;
}

/* Where a pub with a 3D shape stands: `front` is the middle of its front, which keeps still, just off the streets (spots.json), and
   which way that faces; `p` the middle of it as it is with its town in view, grown back from there. It is left until its town is gone to */
export function seat(W, m) {
  const by = m.unsettled;
  if (!by) return;
  m.unsettled = null;
  const shape = SHAPES[m.id];
  const turn = ((shape.heading - by.spin) * Math.PI) / 180;
  const n = [Math.sin(turn), Math.cos(turn)];
  const spot = m.spot || m.real;
  const at = [spot[0] + by.east * METRE, spot[1] - by.north * METRE];
  const back = (shape.deep * townSize(m, by.scale)) / 2;
  m.unmoved = m.real;
  m.front = { at, n, deep: shape.deep };
  m.p = [at[0] - n[0] * back, at[1] - n[1] * back];
  m.stand = [...m.p];
  m.q = [...m.p];
  m.v = { Y: m.p[0] * Math.sin(YAW) + m.p[1] * Math.cos(YAW) };
}

/* metres from its place within which a painted building stands for it */
const AT_PLACE = 40;

/* Moves and sizes the buildings of a map (world.js) that have not been yet: their real places and where they stand with all of
   the forest or their town in view, so their bushes, taps and the plots they clear (plots.js) go with them. Each has its `scale`,
   which map.js takes its size times. A landmark that is moved or enlarged here also clears the houses and trees at its foot, and the far-off
   trees before it */
export function adjust(W, by) {
  const [co, si] = [Math.cos(YAW), Math.sin(YAW)];
  const view = ([x, y]) => [x * co - y * si, x * si + y * co];
  for (const m of [...W.marks, ...W.locals]) {
    const { scale = 1, east = 0, north = 0, turn = 0, bounce = 1, flat = false, sizes = by.sizes || SIZES } = by.get(m.id) || {};
    m.sizes = sizes;
    m.scale = scale;
    m.spin = turn;
    m.bounce = bounce;
    m.flat = flat;
    /* a pub with a 3D shape stands with its front to its road, which is worked out once it is wanted (`seat`) */
    /* kept from before anything moved it: a file that comes late places it anew from here */
    m.real ||= [...m.p];
    m.stood ||= [...m.stand];
    const move = ([x, y]) => [x + east * METRE, y - north * METRE];
    /* one that stands this far from its place does not stand for it while the place is open: the app's pin is at the real one */
    const [to, real] = [move(m.spot || m.real), xy(m.x, m.y)];
    m.off = Math.hypot(to[0] - real[0], to[1] - real[1]) > AT_PLACE * METRE;
    if (m.local && SHAPES[m.id]) {
      m.unsettled = { scale, spin: turn, east, north };
      if (scale === 1 && !east && !north) continue;
    }
    if (!m.spot && scale === 1 && !east && !north) continue;
    /* where it stands in a raised town is off its streets (spots.json); the owner's move is from there */
    m.unmoved = m.real;
    m.p = move(m.spot || m.real);
    if (m.local) {
      m.stand = m.spot ? [...m.p] : move(m.stood);
      m.q = [...m.stand];
      m.v = { Y: view(m.stand)[1] };
      continue;
    }
    m.stand = move(m.stood);
    m.q = [...m.stand];
    /* what stands behind a landmark, for the woods and the herds */
    const [X, Y] = view(move(xy(m.x, m.y)));
    m.v = { X, Y, w: m.v.w * scale, up: m.v.up * scale };
    if (!m.town) continue;
    /* the town's own houses and trees at its foot, when it is come near to (detail.js) */
    const [fx, fy] = view(m.p);
    const at = (x, y) => {
      const [U, V] = view([x, y]);
      return Math.abs(U - fx) < FOOT.wide * scale && V > fy - FOOT.back * scale && V < fy + FOOT.front * scale;
    };
    (m.town.under ||= []).push({ at, foot: m.p });
    if (scale === 1 && !east && !north) continue;
    const before = ([U, V]) => Math.abs(U - X) < m.v.w && V > Y - m.v.up && V < Y + 0.4;
    m.town.wood = m.town.wood.filter((q) => q.flat || !before(view([q.x, q.y])));
    /* the far-off trees that would stand before it (world.js) */
    const hides = (x, y) => {
      const [U, V] = view([x, y]);
      return Math.abs(U - X) < m.v.w && V > Y - FAR.back && V < Y + FAR.front;
    };
    (m.town.before ||= []).push({ at: hides });
  }
}
