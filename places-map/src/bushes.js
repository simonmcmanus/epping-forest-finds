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
   Every painted building has them, which grow with it. A large one has 3 to 5, on both sides and behind, a small one 1 or 2 low
   ones. A station has them only behind, as its front lies along the rails */
export function bushesOf({ id, k }) {
  const painted = PAINTING[id];
  if (!painted) return [];
  const [left, leftUp, right, rightUp, doorFrom, doorTo, shape] = painted;
  const roll = dice(id);
  const small = k === 'statue' || k === 'obelisk';
  /* `in`: how far inside the corner its middle is, in halves of its width; under nothing it is outside it */
  const bush = (side, kind, h, inset, back = false) => {
    const half = (h * SHAPES[kind].wide) / shape / 2;
    const [corner, up] = side < 0 ? [left, leftUp] : [right, rightUp];
    let x = corner - side * half * inset;
    /* further out where the door is near the corner */
    if (!back && !small) x = side < 0 ? Math.min(x, doorFrom - 0.01 - half) : Math.max(x, doorTo + 0.01 + half);
    /* one that would have to stand well away from it is left out */
    if (x - 0.5 < -0.55 || x - 0.5 > 0.55) return null;
    return { kind, x: x - 0.5, y: Math.max(0, up - (back ? 0 : h * 0.3)), h, back, flip: roll() < 0.5 };
  };
  const side = roll() < 0.5 ? -1 : 1;
  if (small) return [bush(side, ROUND, 0.07 + roll() * 0.02, 0.45), roll() < 0.5 ? bush(-side, CLUSTER, 0.055 + roll() * 0.015, 0.45) : null].filter(Boolean);
  const front = (s, inset = 0.45) => (roll() < 0.55 ? bush(s, CLUSTER, 0.11 + roll() * 0.04, inset) : bush(s, ROUND, 0.115 + roll() * 0.055, inset));
  const behind = (s) => (roll() < 0.6 ? bush(s, WOOD, 0.17 + roll() * 0.03, 0.1, true) : bush(s, ROUND, 0.14 + roll() * 0.04, -0.2, true));
  const out = [behind(side)];
  if (roll() < 0.5) out.push(behind(-side));
  if (k === 'station') out.push(behind(-side));
  else {
    out.push(front(side), front(-side));
    if (roll() < 0.4) out.push(bush(roll() < 0.5 ? side : -side, ROUND, 0.07 + roll() * 0.025, -0.3));
  }
  /* those behind are drawn first */
  return out.filter(Boolean).slice(0, 5).sort((a, b) => b.back - a.back);
}
