/* The owner's own adjustments to the painted buildings, data/places-map/buildings.json, fetched as the map is made: an edit of
   that file shows with no rebuild. For each building: `scale`, how large it is drawn (1 as it is), and `eastMetres` and
   `northMetres`, how far it is moved. Anything missing or wrong is the default, so the file can never stop the map. */
import { METRE } from './plan.js';
import { YAW } from './constants.js';
import { clamp, xy } from './util.js';

export const FILE = 'buildings.json';
/* how long it is waited for, in ms: the map is made without it rather than late */
const WAIT = 3000;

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
export function parse(file) {
  const list = Array.isArray(file?.buildings) ? file.buildings : [];
  return new Map(list.filter((b) => typeof b?.id === 'string').map((b) => [b.id, {
    scale: number(b.scale, 1) > 0 ? clamp(number(b.scale, 1), 0.2, 5) : 1,
    east: clamp(number(b.eastMetres, 0), -2000, 2000),
    north: clamp(number(b.northMetres, 0), -2000, 2000),
  }]));
}

/* Moves and sizes the buildings of a map that has just been made (world.js): their real places and where they stand with all of
   the forest or their town in view, so their bushes, taps and the plots they clear (plots.js) go with them. Each has its `scale`,
   which map.js takes its size times. The trees that were planted before one that is moved or enlarged here are taken away */
export function adjust(W, by) {
  const [co, si] = [Math.cos(YAW), Math.sin(YAW)];
  const view = ([x, y]) => [x * co - y * si, x * si + y * co];
  for (const m of [...W.marks, ...W.locals]) {
    const { scale = 1, east = 0, north = 0 } = by.get(m.id) || {};
    m.scale = scale;
    if (scale === 1 && !east && !north) continue;
    const move = ([x, y]) => [x + east * METRE, y - north * METRE];
    m.p = move(m.p);
    m.stand = move(m.stand);
    m.q = [...m.stand];
    if (m.local) {
      m.v = { Y: view(m.stand)[1] };
      continue;
    }
    /* what stands behind a landmark, for the woods and the herds */
    const [X, Y] = view(move(xy(m.x, m.y)));
    m.v = { X, Y, w: m.v.w * scale, up: m.v.up * scale };
    if (!m.town) continue;
    const before = ([U, V]) => Math.abs(U - X) < m.v.w && V > Y - m.v.up && V < Y + 0.4;
    m.town.wood = m.town.wood.filter((q) => q.flat || !before(view([q.x, q.y])));
  }
}
