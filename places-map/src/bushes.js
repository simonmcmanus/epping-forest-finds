/* A few low bushes at the foot of some of the painted buildings, so that they stand in the land. Which building has them, how
   many, their sizes and sides all come from its id, so they are always the same. They stand before its lower corners and never
   before its door (data/bushes.json: of each painting its two lower corners, its door, and its width for its height). */
import PAINTING from '../data/bushes.json';
import { S } from './settings.js';
import { clamp, lerp } from './util.js';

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

/* When its building bounces, each bush bounces for itself, so that it does not seem stuck to it: a little later (40 to 160 ms,
   those further out later), more or less strongly (0.6 to 1.1) and on a spring a little softer or stiffer, all from its place.
   `step(lead, dt)`: how large the building is now, and the seconds since the last time. It answers with each bush's width and
   height against what the building alone would make them, both exactly 1 once all is at rest, and `moving`, how far off that
   the furthest of them is, and `changed`, whether any size is other than the last time. It answers with the same arrays each
   time, and once at rest does nothing until the building is another size. A bush is never much smaller than its share, or the
   foot of the building would look bare */
export function stirring(list) {
  const own = list.map(({ x, h }) => {
    const n = Math.sin(x * 91.7 + h * 437.3) * 43758.5453;
    const a = n - Math.floor(n),
      b = a * 57.31 - Math.floor(a * 57.31);
    return { wait: 0.04 + 0.12 * clamp((Math.abs(x) - 0.2) / 0.35, 0, 1), much: 0.6 + 0.5 * a, stiff: S.markStiff * (0.7 + 0.45 * b), p: null, v: 0 };
  });
  const out = { sizes: list.map(() => [1, 1]), moving: 0, changed: false };
  /* all at rest, and at this size of the building */
  let rest = null;
  /* what the building has been, the newest last */
  let past = [],
    t = 0;
  const then = (at) => {
    let i = past.length - 1;
    while (i > 0 && past[i - 1][0] >= at) i--;
    const [t1, v1] = past[i],
      [t0, v0] = past[i - 1] || past[i];
    return t1 > t0 ? lerp(v0, v1, clamp((at - t0) / (t1 - t0), 0, 1)) : v1;
  };
  return {
    step(lead, dt) {
      out.changed = false;
      if (rest !== null && Math.abs(lead - rest) <= 0.001 * rest) return out;
      t += dt;
      if (!past.length) past = [[t, lead]];
      else past.push([t, lead]);
      while (past.length > 2 && past[1][0] < t - 0.2) past.shift();
      let moving = 0,
        still = true;
      const set = (i, wide, tall) => {
        const size = out.sizes[i];
        if (size[0] === wide && size[1] === tall) return;
        size[0] = wide;
        size[1] = tall;
        out.changed = true;
      };
      own.forEach((o, i) => {
        if (o.p === null) o.p = lead;
        const goal = then(t - o.wait);
        const damp = 2 * Math.sqrt(o.stiff) * (1 - S.markBounce / 100);
        const n = Math.max(1, Math.ceil(dt / 0.008));
        for (let i = 0; i < n; i++) {
          o.v += (((goal - o.p) * o.stiff - o.v * damp) * dt) / n;
          o.p += (o.v * dt) / n;
        }
        const off = Math.abs(goal - o.p) + Math.abs(o.v) * 0.05 + Math.abs(lead - goal);
        if (off < 0.004 * Math.max(lead, 0.05)) {
          o.p = lead;
          o.v = 0;
          return set(i, 1, 1);
        }
        still = false;
        const late = lead > 0.01 ? o.much * (o.p / lead - 1) : 0;
        /* a large hop brings it up to its limit softly, so that they still differ */
        const e = (late < 0 ? 0.14 : 0.28) * Math.tanh((late * 0.6) / (late < 0 ? 0.14 : 0.28));
        moving = Math.max(moving, off);
        set(i, clamp(1 - e * 0.5, 0.95, 1.1), 1 + e);
      });
      rest = still ? lead : null;
      if (still) past = [[t, lead]];
      out.moving = moving;
      return out;
    },
  };
}
