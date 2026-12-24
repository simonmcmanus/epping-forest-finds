/* The cloud a line runs into where it leaves the map. */
import { rnd, cnv } from './util.js';
export const cloudPaint = () => {
  const c = cnv(512, 320),
    g = c.getContext('2d');
  for (let i = 0; i < 46; i++) {
    const u = rnd(i, 1) * 2 - 1,
      x = 256 + u * 165,
      y = 205 - Math.sqrt(1 - u * u) * 95 * rnd(i, 2) + rnd(i, 4) * 24,
      r = (38 + rnd(i, 3) * 44) * (1 - Math.abs(u) * 0.35),
      q = g.createRadialGradient(x - r * 0.2, y - r * 0.3, r * 0.05, x, y, r);
    q.addColorStop(0, 'rgba(255,255,255,.95)');
    q.addColorStop(0.5, 'rgba(250,252,252,.62)');
    q.addColorStop(1, 'rgba(226,236,238,0)');
    g.fillStyle = q;
    g.beginPath();
    g.arc(x, y, r, 0, 7);
    g.fill();
  }
  return c;
};
