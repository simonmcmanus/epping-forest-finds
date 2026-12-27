/* How much of the land a building takes as it is drawn on its raised town. Where each stands is worked out ahead, by
   scripts/settle-places-map.js, and kept in places-map/data/spots.json. */
import { SHAPE_SIZE, TOWN_POP, fullSize, landmark } from './stature.js';
import { YAW } from './constants.js';
/* how large its shape is with its town in view, for one of its own height */
export const townSize = (m, scale) => m.H * landmark(1, 0.4, 1) * fullSize(m, 1, 1) * scale * TOWN_POP * SHAPE_SIZE;

/* how far before a building, towards whoever looks, a house and a tree are low enough to hide nothing of it worth seeing, in
   map units; and how deep a flat painting's foot is */
export const BEFORE = { house: 0.12, tree: 0.25 };
const STRIP = 0.2;
/* of a shape's footprint, how much is filled: its walls stand in from the box round it */
const FILLED = 0.7;
/* What would hide `m` or stand in it, as large as it is at rest with its town raised, standing at `at`: (x, y, before) is
   true for a thing under its foot, or within `before` in front of it */
export function screens(m, at) {
  const [co, si] = [Math.cos(YAW), Math.sin(YAW)];
  /* (its shape and its painting's size, as buildings.js `adjust` notes them: this is read while the shapes are still being made) */
  const shape = !m.flat && m.outline?.shape;
  const size = townSize(m, m.scale ?? 1) * (shape ? (shape.size ?? SHAPE_SIZE) / SHAPE_SIZE : 1 / SHAPE_SIZE);
  const picture = m.outline?.picture || [1, 1];
  const turn = shape ? (((shape.heading ?? 0) - (m.spin || 0)) * Math.PI) / 180 : 0;
  const [nx, ny] = shape ? m.front?.n || [Math.sin(turn), Math.cos(turn)] : [si, co];
  const wide = shape ? shape.wide * size * FILLED : (size * picture[0]) / picture[1];
  const deep = shape ? shape.deep * size * FILLED : STRIP;
  /* across the picture and down it: how far its foot reaches */
  const [across, down] = [(Math.abs(nx * si + ny * co) * wide + Math.abs(nx * co - ny * si) * deep) / 2, (Math.abs(nx * co - ny * si) * wide + Math.abs(nx * si + ny * co) * deep) / 2];
  return (x, y, before = 0) => {
    const [dx, dy] = [x - at[0], y - at[1]];
    if (Math.abs(dx * ny - dy * nx) <= wide / 2 && Math.abs(dx * nx + dy * ny) <= deep / 2) return true;
    const [right, nearer] = [dx * co - dy * si, dx * si + dy * co];
    return Math.abs(right) <= across && nearer >= 0 && nearer <= down + before;
  };
}
