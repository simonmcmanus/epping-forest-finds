/* A painted building has two places. With all of the forest in view it stands in a clearing (`stand`), where there is room for as large as it is
   drawn there, and from near on its real place (`p`), which can be over a mile from it. It never glides from one to the other, over streets and
   railways and other buildings: as the zoom passes a point it goes down where it stands and springs up where it belongs, once. Only one whose
   places are next to each other, for how wide it is drawn, eases over. map.js moves everything that hangs on a building by it. */
import { lively } from './opening.js';
import { clamp, smooth } from './util.js';

/* How many times nearer than all of the forest that point is, on the way out and on the way in: with room between them, so that a camera which rests
   near it has nothing go to and fro. And the same against a raised town, for the pubs and churches that only that has */
export const TURNS = [1.4, 1.6];
export const LOCAL_TURNS = [1.8, 2.1];
/* The further off it is seen from, the larger a building is drawn for the land, and one beside a railway stands further off from that then. So that it is not seen to be pushed over the
   land, that point is where a building is no more than so many map units from its real place, and for no building nearer than so many times */
const PUSHED = 2;
const NEAREST = 4;
/* `push(near)`: how far from its real place it stands clear of the railways, seen from `near` times nearer */
export function turns(push) {
  let out = TURNS[0];
  while (out < NEAREST && push(out) > PUSHED) out = Math.min(NEAREST, out * 1.06);
  return out === TURNS[0] ? TURNS : [out, (out * TURNS[1]) / TURNS[0]];
}
/* less than this share of its drawn width apart it eases over */
const SMALL = 0.2;
/* It is down in so many seconds, and comes up with this spring: stiffness, and bounce as a percentage. It is up in a third of a second */
const DOWN = 0.11;
const UP = { stiff: 260, bounce: 45 };
const damp = (bounce) => 2 * Math.sqrt(UP.stiff) * (1 - lively(UP.bounce, bounce) / 100);
/* one sets off no sooner than this after another, and after another of its own town, in ms */
const AFTER = [15, 60];
/* a map that is held by a building goes along with it in this long, and by then the building is up */
const ALONG = 0.36;
/* smaller than this it is not there */
const GONE = 0.003;

export const far = (m, size) => Math.hypot(m.p[0] - m.stand[0], m.p[1] - m.stand[1]) > SMALL * m.W * size;
/* on which of its places one is to be, 0 or 1, that is on `side` now, seen from `near` times nearer */
export const turn = (side, near, [out, into]) => (near < out ? 0 : near > into ? 1 : (side ?? (near * near > out * into ? 1 : 0)));

/* there, with nothing to be seen of it */
export function put(m, side) {
  if (m.side !== side) m.over = undefined;
  Object.assign(m, { side, hop: null, gone: side, way: side });
}
/* One frame of a building that is to be on this side. `now` in ms. `still`: nothing moves, or nobody sees it. `first`: it waits for no other. `queue`: when
   the next may set off, `next`, and in each town. True while it is on its way or waits to be. Until it is down `m.pop`, how much of it there is, goes by this alone, and then by `rise` */
export function hop(m, side, { now, dt, still, first }, queue) {
  if (m.side === undefined || still || (!m.hop && m.pop <= GONE)) {
    put(m, side);
    return false;
  }
  if (!m.hop && side !== m.side && (first || (now >= queue.next && now >= (queue[m.t] || 0)))) {
    m.hop = { t: 0, from: m.pop, up: false };
    [queue.next, queue[m.t]] = [now + AFTER[0], now + AFTER[1]];
  }
  const h = m.hop;
  if (h) {
    h.t += dt;
    if (!h.up && side === m.side) h.up = true;
    else if (!h.up && h.t < DOWN) {
      m.pop = h.from * (1 - (h.t / DOWN) ** 2);
      m.speed = (-2 * h.from * h.t) / DOWN ** 2;
    } else if (!h.up) {
      h.up = true;
      Object.assign(m, { side, pop: 0, speed: 0, over: undefined });
    }
  }
  const to = h && !h.up ? side : m.side;
  m.gone = clamp(m.gone + Math.sign(to - m.gone) * Math.min(dt / ALONG, Math.abs(to - m.gone)), 0, 1);
  m.way = smooth(0, 1, m.gone);
  return !!m.hop || side !== m.side || m.gone !== to;
}
export const falling = (m) => !!m.hop && !m.hop.up;
/* it comes up to this size */
export function rise(m, goal, dt) {
  const by = damp(m.bounce ?? 1);
  for (let n = 0; n < 4; n++) {
    m.speed += (((goal - m.pop) * UP.stiff - m.speed * by) * dt) / 4;
    m.pop = Math.max(0, m.pop + (m.speed * dt) / 4);
  }
  if (Math.abs(goal - m.pop) + Math.abs(m.speed) * 0.05 < 0.008) Object.assign(m, { hop: null, pop: goal, speed: 0 });
}
