/* Where the herds stand: each gets a clearing as near as possible to where it really is, clear of buildings, rails and
   water, and the trees and houses that were in it go. */
import { YAW } from './constants.js';
import { distLine } from './util.js';

const co = Math.cos(YAW);
const si = Math.sin(YAW);
const view = (x, y) => [x * co - y * si, x * si + y * co];

export function meadows(W) {
  const line = [];
  for (const r of W.routes) for (let i = 0; i < r.p.length; i += 2) line.push(view(...r.p[i]));

  function clearing(h) {
    const free = (x, y) => {
      const [X, Y] = view(x, y);
      return (
        W.townOf([x, y]) === h.town &&
        distLine(x, y, h.town.poly, true) > 0.9 &&
        !line.some((v) => Math.hypot(v[0] - X, v[1] - Y) < 1.9) &&
        !W.marks.some(({ v }) => Math.abs(v.X - X) < v.w + 0.7 && Y > v.Y - v.up * 1.02 && Y < v.Y + 1.1) &&
        !W.inWater(x, y, 0.35) &&
        !W.onGreen(x, y, 0.3)
      );
    };
    h.ok = free;
    for (const z of [1, 0.8, 0.62, 0.45]) {
      const R = h.R * z;
      for (let r = 0; r < 26; r += 0.7) {
        for (let i = 0; i < (r ? 24 : 1); i++) {
          const x = h.c[0] + Math.cos(i * 0.2618) * r;
          const y = h.c[1] + Math.sin(i * 0.2618) * r;
          if (!free(x, y)) continue;
          let all = true;
          for (let k = 0; k < 12 && all; k++)
            all = free(x + Math.cos(k * 0.5236) * R * (k % 2 ? 1 : 0.6), y + Math.sin(k * 0.5236) * R * 0.8 * (k % 2 ? 1 : 0.6));
          if (all) return Object.assign(h, { q: [x, y], R, v: view(x, y) });
        }
      }
    }
    return null;
  }
  const stands = (list, x, y, h) => {
    const [X, Y] = view(x, y);
    return !list.some((m) => {
      const dy = Y - m.v[1];
      const R = m.R + 0.5;
      return Math.abs(X - m.v[0]) < R + h * 0.26 && dy > -R * 0.8 && dy < R * 0.8 + h * 0.8;
    });
  };
  return { clearing, stands };
}
