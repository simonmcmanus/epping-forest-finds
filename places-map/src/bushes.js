/* A few low bushes at the foot of some of the painted buildings, so that they stand in the land. Which building has them, how
   many, their sizes and sides all come from its id, so they are always the same. They stand before its lower corners and never
   before its door (data/bushes.json: of each painting its two lower corners, its door, and its width for its height). */
import PAINTING from '../data/bushes.json';

/* the three on their sheet, as they are painted: width for height, and how much of the sheet's square they are tall */
export const SHAPES = [
  { wide: 1.074, tall: 0.902 } /* round */,
  { wide: 1.984, tall: 0.488 } /* a cluster */,
  { wide: 0.911, tall: 0.969 } /* young wood, for behind a corner */,
];
/* how far the sheet goes on below a bush's foot, of its square */
export const FOOT = 4 / 256;
const [ROUND, CLUSTER, WOOD] = [0, 1, 2];

function dice(id) {
  let n = 2166136261;
  for (const c of `${id} hazel`) n = Math.imul(n ^ c.charCodeAt(0), 16777619);
  return () => {
    n = (n + 0x6d2b79f5) | 0;
    let t = Math.imul(n ^ (n >>> 15), n | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* `x`: from the middle of the painting, in parts of its width. `y`, its foot, and `h`, its height, in parts of the building's.
   None at a station, whose front lies along the rails, or at the town hall, which has its own garden painted with it */
export function bushesOf({ id, k }) {
  const painted = PAINTING[id];
  if (!painted || k === 'station') return [];
  const [left, leftUp, right, rightUp, doorFrom, doorTo, shape] = painted;
  const roll = dice(id);
  const small = k === 'statue' || k === 'obelisk';
  if (roll() < (small ? 0.4 : 0.24)) return [];
  const bush = (side, kind, h, back = false) => {
    const half = (h * SHAPES[kind].wide) / shape / 2;
    const [corner, up] = side < 0 ? [left, leftUp] : [right, rightUp];
    /* a little inside the corner, and further out where the door is near it. Behind, most of it shows beside the wall */
    let x = corner - side * half * (back ? 0.1 : 0.45);
    if (!back && !small) x = side < 0 ? Math.min(x, doorFrom - 0.01 - half) : Math.max(x, doorTo + 0.01 + half);
    /* one that would have to stand well away from it is left out */
    if (x - 0.5 < -0.55 || x - 0.5 > 0.55) return null;
    return { kind, x: x - 0.5, y: Math.max(0, up - (back ? 0 : h * 0.3)), h, back, flip: roll() < 0.5 };
  };
  const side = roll() < 0.5 ? -1 : 1;
  if (small) return [bush(side, ROUND, 0.07 + roll() * 0.02)].filter(Boolean);
  const front = (s) => (roll() < 0.55 ? bush(s, CLUSTER, 0.115 + roll() * 0.035) : bush(s, ROUND, 0.125 + roll() * 0.045));
  const out = [front(side)];
  if (roll() < 0.5) out.push(front(-side));
  if (roll() < 0.35) out.push(bush(roll() < 0.5 ? side : -side, WOOD, 0.18 + roll() * 0.02, true));
  /* the one behind is drawn first */
  return out.filter(Boolean).sort((a, b) => b.back - a.back);
}
