/* At map scale Bancroft's gatehouse is its recognisable landmark. Its full
   quadrangle remains the same model at street level. Gatehouse faces are
   identified by their own measured bounds in that model, not by face order. */
import { smooth } from './util.js';

export const GATEHOUSE = 'historic-bancrofts-school';
export const landmarkDetail = (id, ppu) => id === GATEHOUSE ? smooth(24, 85, ppu) : 1;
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
