/* At map scale Bancroft's gatehouse is its recognisable landmark. Its full
   quadrangle remains the same model at street level. Gatehouse faces are
   identified by their own measured bounds in that model, not by face order. */
import { smooth } from './util.js';

export const GATEHOUSE = 'historic-bancrofts-school';
/* from so many pixels to a map unit on all of it is there */
export const ENTIRE = 85;
export const landmarkDetail = (id, ppu) => id === GATEHOUSE ? smooth(24, ENTIRE, ppu) : 1;
/* Seen from above, as over the forest, its roofs are nearly all there is of it, and their slate paint made a dark hollow square. They
   are painted with a plain stretch of its own red brick instead, [u, v] on its sheet: what samples but a sliver of the sheet, high up,
   is a roof */
const [BRICK_U, BRICK_V] = [[0.795, 0.801], [0.565, 0.605]];
export function brickRoof(face) {
  const at = (k) => Array.from({ length: (face.length - 1) / 5 }, (_, i) => face[1 + i * 5 + k]);
  const [y, u, v] = [at(1), at(3), at(4)];
  const [u0, u1, v0, v1] = [Math.min(...u), Math.max(...u), Math.min(...v), Math.max(...v)];
  if (u1 - u0 > 0.02 || Math.max(...y) < 0.4) return face;
  const out = [...face];
  for (let i = 0; i < u.length; i++) {
    out[4 + i * 5] = BRICK_U[(u[i] - u0) * 2 > u1 - u0 ? 1 : 0];
    out[5 + i * 5] = BRICK_V[(v[i] - v0) * 2 > v1 - v0 ? 1 : 0];
  }
  return out;
}

export const gatehouseFace = (face) => {
  for (let i = 1; i < face.length; i += 5) {
    if (Math.abs(face[i]) > 0.322 || face[i + 2] < -0.48 || face[i + 2] > 0.502) return false;
  }
  return true;
};

/* Collapse only the surrounding ranges down and towards the gatehouse. The
   gatehouse vertices (including its two crenellated towers) never move. */
export function rangePosition(base, wing, centre, detail, out) {
  for (let i = 0; i < base.length; i += 3) {
    const k = wing[i / 3] ? detail : 1;
    out[i] = centre[0] + (base[i] - centre[0]) * k;
    out[i + 1] = base[i + 1] * k;
    out[i + 2] = centre[1] + (base[i + 2] - centre[1]) * k;
  }
}
