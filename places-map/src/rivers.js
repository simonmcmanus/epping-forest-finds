/* The rivers and canals: each a line as wide as it is, or from far off as wide as it takes to be seen. They are painted over
   the land and under the roads, so that a road has its bridge (scripts/build-places-land.js makes the lines). */
import RIVERS from '../data/rivers.json';
import { box } from './util.js';

/* from far off: so many times as wide as it is, or as wide as so many pixels, whichever is less */
const FAR = 2.1;
const SEEN = 2.4;
/* its two banks, and the water */
const BANK = ['#8a9a55', '#dbe3bd'];
const WATER = '#5aa3bc';

for (const r of RIVERS) r.box = box(r.p);

/* the water's edge as a ring, to ask what stands in it */
export function banksOf({ p, w }) {
  const side = (s) =>
    p.map((q, i) => {
      const [a, b] = [p[Math.max(0, i - 1)], p[Math.min(p.length - 1, i + 1)]];
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      return [q[0] - ((b[1] - a[1]) / l) * (w / 2) * s, q[1] + ((b[0] - a[0]) / l) * (w / 2) * s];
    });
  return [...side(1), ...side(-1).reverse()];
}

/* `on(a, b)`: is anything between these heights on this strip? `ppu`: pixels of the page to a map unit, or 0 for the painting
   of all the ground */
export function rivers(g, on, ppu) {
  const list = RIVERS.filter((r) => on(r.box[1] - 1, r.box[3] + 1));
  const wide = (r) => Math.max(r.w, Math.min(r.w * FAR, ppu ? SEEN / ppu : 1));
  const rim = ppu ? Math.min(0.16, Math.max(0.02, 1.3 / ppu)) : 0.16;
  g.lineCap = g.lineJoin = 'round';
  for (const [extra, colour] of [[rim * 2, BANK[0]], [rim, BANK[1]], [0, WATER]]) {
    g.strokeStyle = colour;
    for (const r of list) {
      g.lineWidth = wide(r) + extra;
      g.beginPath();
      r.p.forEach((q, i) => (i ? g.lineTo(q[0], q[1]) : g.moveTo(q[0], q[1])));
      g.stroke();
    }
  }
}
