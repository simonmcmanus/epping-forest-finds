/* The owner's own adjustments to the painted buildings, data/places-map/buildings.json, fetched as the map is made: an edit of
   that file shows with no rebuild. For each building: `scale`, how large it is drawn (1 as it is), and `eastMetres` and
   `northMetres`, how far it is moved; and `turnDegrees`, for a pub with a 3D shape (shaped.js), how much further round it is turned,
   clockwise seen from above; and `bounce`, how much it
   springs and squashes as it comes up or is nudged: 0 not at all, 1 as the buildings do; and `shape`, false to draw a pub that has a 3D shape as its flat
   painting; and `sizes`, how large it is in a raised town (stature.js `SIZES`), for all of them at the top of the file and for one
   in its line. Anything missing or wrong is the default, so the file can never stop the map. */
import SHAPES from 'places-map:shapes';
import PAINTED from 'places-map:pictures';
import { lines } from './beside.js';
import { BEFORE, screens } from './frontage.js';
import { METRE } from './plan.js';
import { SIZES } from './stature.js';
import { YAW } from './constants.js';
import { clamp, xy } from './util.js';

export const FILE = 'buildings.json';
/* How long the map waits for it, in ms: it is made without it rather than late, and takes it when it comes. And how long
   until it is given up */
export const HOLD = 700;
const WAIT = 30000;
/* of the far-off trees, which are as tall as hills: from this far behind its foot to this far in front */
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
/* A source point on the mapped carriageway, not the building's real pin. It can be set on a shape whose street-facing
   edge should stay at the drawn kerb while its volume grows or shrinks. Reject malformed coordinates or road kinds. */
const roadAnchor = (v) => {
  const lon = number(v?.lon, NaN), lat = number(v?.lat, NaN), kind = number(v?.kind, NaN);
  return Math.abs(lon) <= 180 && Math.abs(lat) <= 90 && Number.isInteger(kind) && kind >= 0 && kind <= 4
    ? { at: xy(lon, lat), kind } : null;
};
export function parse(file) {
  const all = sized(file?.sizes, SIZES);
  const list = Array.isArray(file?.buildings) ? file.buildings : [];
  const by = new Map(list.filter((b) => typeof b?.id === 'string').map((b) => [b.id, {
    scale: number(b.scale, 1) > 0 ? clamp(number(b.scale, 1), 0.2, 5) : 1,
    overviewScale: number(b.overviewScale, 0) > 0 ? clamp(b.overviewScale, 0.2, 5) : 1,
    realWidthMetres: number(b.realWidthMetres, 0) > 0 ? clamp(b.realWidthMetres, 1, 2000) : null,
    fixedRealWidth: b.fixedRealWidth === true && number(b.realWidthMetres,0)>0,
    latePhysicalWidth: b.latePhysicalWidth === true,
    exteriorSite: b.exteriorSite === true,
    roadAnchor: roadAnchor(b.roadAnchor),
    east: clamp(number(b.eastMetres, 0), -2000, 2000),
    north: clamp(number(b.northMetres, 0), -2000, 2000),
    turn: number(b.turnDegrees, 0) % 360,
    bounce: clamp(number(b.bounce, 1), 0, 3),
    flat: b.shape === false,
    sizes: sized(b.sizes, all),
    settled: Math.max(0, number(b.settled, 0)),
  }]));
  /* and for one with no line of its own */
  by.sizes = all;
  return by;
}

/* Which way a building with a 3D shape faces, in radians (shaped.js `swing`, and map.js `frontOf`): its front is the side the shape's heading
   points to. Opening it turns the camera here, so the reader sees its front, not its side or back. Null for one with no shape. */
export function facing(m) {
  const shape = m && SHAPES[m.id];
  return shape ? ((shape.heading - (m.spin || 0)) * Math.PI) / 180 : null;
}

/* Where a pub with a 3D shape stands: the middle of it on its real place, or just off the road there (spots.json), at every
   size, and `front.n` which way it faces. It is left until its town is gone to */
export function seat(W, m) {
  const by = m.unsettled;
  if (!by) return;
  m.unsettled = null;
  const shape = SHAPES[m.id];
  const turn = ((shape.heading - by.spin) * Math.PI) / 180;
  const spot = m.spot || m.real;
  m.unmoved = m.real;
  m.front = { n: [Math.sin(turn), Math.cos(turn)], deep: shape.deep };
  m.p = [spot[0] + by.east * METRE, spot[1] - by.north * METRE];
  m.stand = [...m.p];
  m.q = [...m.p];
  m.v = { Y: m.p[0] * Math.sin(YAW) + m.p[1] * Math.cos(YAW) };
}

/* the furthest, in metres, that the settle script (scripts/settle-places-map.js) may step a building off its place, to clear a road */
export const STEP = 15;
/* metres from its place within which a painted building stands for it: more than that step, as the owner's file moves some a few
   metres further (data/places-map/buildings.json) */
const AT_PLACE = 25;
/* and from the spot's own distance, up to this: the settle script steps one further only to get it off the railway */
const RAIL_STEP = 61;
/* and only for one whose place is this near a line, in map units */
const BY_RAIL = 2;
const byRail = (W, [x, y]) => lines(W, [x, y]).some((line) => line.pieces.some((p) => { const on = Math.max(0, Math.min(p.long, (x - p.x) * p.u + (y - p.y) * p.v)); return Math.hypot(x - p.x - p.u * on, y - p.y - p.v * on) < BY_RAIL; }));

/* a building's real place with the owner's move, for one `adjust` has been over */
export const realPlace = (m) => (m.unmoved ? [m.unmoved[0] + m.nudge[0], m.unmoved[1] + m.nudge[1]] : m.p);

/* Moves and sizes the buildings of a map (world.js) that have not been yet: their real places and where they stand with all of
   the forest or their town in view, so their bushes, taps and the plots they clear (plots.js) go with them. Each has its `scale`,
   which map.js takes its size times. A landmark that is moved or enlarged here also clears the houses and trees at its foot, and the far-off
   trees before it */
export function adjust(W, by) {
  const [co, si] = [Math.cos(YAW), Math.sin(YAW)];
  const view = ([x, y]) => [x * co - y * si, x * si + y * co];
  for (const m of [...W.marks, ...W.locals]) {
    const { scale = 1, east = 0, north = 0, turn = 0, bounce = 1, flat = false, overviewScale = 1, realWidthMetres = null, fixedRealWidth = false, latePhysicalWidth = false, exteriorSite = false, roadAnchor = null, sizes = by.sizes || SIZES } = by.get(m.id) || {};
    m.outline = { shape: SHAPES[m.id], picture: PAINTED[m.pic || m.id] };
    m.sizes = sizes;
    m.overviewScale = overviewScale;
    m.realWidthMetres = realWidthMetres;
    m.fixedRealWidth = fixedRealWidth;
    m.latePhysicalWidth = latePhysicalWidth;
    /* Explicit public sites outside the raised town retain their true ground level. */
    m.exteriorSite = exteriorSite;
    const marked = xy(m.x, m.y);
    m.roadAnchor = roadAnchor && Math.hypot(roadAnchor.at[0] - marked[0], roadAnchor.at[1] - marked[1]) <= 250 * METRE ? roadAnchor : null;
    m.scale = scale;
    m.spin = turn;
    /* the owner's move, in map units */
    m.nudge = [east * METRE, -north * METRE];
    m.bounce = bounce;
    /* a fountain has no painting to be flat (fountains.js) */
    m.flat = flat && !m.fountain;
    /* a pub with a 3D shape faces its road, which is worked out once it is wanted (`seat`) */
    /* kept from before anything moved it: a file that comes late places it anew from here */
    m.real ||= [...m.p];
    m.stood ||= [...m.stand];
    const move = ([x, y]) => [x + east * METRE, y - north * METRE];
    /* one that stands this far from its place does not stand for it while the place is open: the app's pin is at the real one */
    const [to, real] = [move(m.spot || m.real), xy(m.x, m.y)];
    const stepped = m.spot ? Math.hypot(m.spot[0] - m.real[0], m.spot[1] - m.real[1]) : 0;
    m.off = Math.hypot(to[0] - real[0], to[1] - real[1]) > AT_PLACE * METRE && !(stepped > STEP * METRE && stepped <= RAIL_STEP * METRE && byRail(W, real));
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
    /* the town's own houses and trees under it and just before it, as large as it is on its raised town (detail.js) */
    const covers = screens(m, m.p);
    const at = (x, y, short) => covers(x, y, short === undefined ? BEFORE.tree : BEFORE.house);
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
