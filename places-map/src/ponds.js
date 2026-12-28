/* The lakes and ponds, each at its real size, shape and place (scripts/build-places-land.js). They are painted as the rivers are, over
   the land and under the paths, roads and railways: the streets are drawn wider than they are, and where one so drawn reaches the
   water it is the water that gives way. Where one does cross, it stays above, as a causeway. */
import WATER from '../data/water.json';
import { box, chaikin, trace } from './util.js';

/* A shore: what is left of the water's edge by the page's own pixels from near, and all that it has in map units from far off. The least that it
   has, in map units, and in pixels. It is no wider than the pond is from its middle to its edge (`r`), so a tiny one stays tiny */
const SHORE = [[0.03, 14], [0.012, 6]];
const shore = (wide, i, ppu, r) => Math.min(wide, r, Math.max(SHORE[i][0], SHORE[i][1] / ppu));

/* `on(a, b)`: is anything between these heights on this strip? `close`: is it painted for close to? `sides`: the strip's west and east */
export function ponds(g, on, ppu, close, sides) {
  g.lineJoin = 'round';
  for (const v of WATER) {
    const b = box(v.o);
    if (!on(b[1] - 1, b[3] + 1) || (sides && (b[2] < sides[0] - 1 || b[0] > sides[1] + 1))) continue;
    const k = Math.min(1, v.r / 1.3);
    /* from close to the few corners that the map's data has are no pond's */
    const round = (o) => (close ? chaikin(o.slice(0, -1), true, 3) : o);
    g.beginPath();
    trace(g, round(v.o));
    g.strokeStyle = '#8a9a55';
    g.lineWidth = shore(0.3 + 0.6 * k, 0, ppu, v.r);
    g.stroke();
    g.strokeStyle = '#dbe3bd';
    g.lineWidth = shore(0.14 + 0.3 * k, 1, ppu, v.r);
    g.stroke();
    g.fillStyle = '#4f9ab4';
    g.fill();
    g.save();
    g.clip();
    const q = g.createLinearGradient(b[0], b[1], b[2], b[3]);
    q.addColorStop(0, 'rgba(24,84,116,.55)');
    q.addColorStop(0.6, 'rgba(130,200,218,.4)');
    q.addColorStop(1, 'rgba(220,243,246,.6)');
    g.fillStyle = q;
    g.fillRect(b[0], b[1], b[2] - b[0], b[3] - b[1]);
    /* it is deeper away from its shore */
    if (close)
      for (const wide of [0.05, 0.028, 0.012]) {
        g.strokeStyle = 'rgba(190,226,214,.2)';
        g.lineWidth = Math.min(wide, v.r / 2);
        g.stroke();
      }
    for (const i of v.h) {
      g.beginPath();
      trace(g, round(i));
      g.strokeStyle = '#dbe3bd';
      g.lineWidth = shore(0.12, 1, ppu, v.r / 2);
      g.stroke();
      g.fillStyle = '#7fa648';
      g.fill();
    }
    g.restore();
  }
}
