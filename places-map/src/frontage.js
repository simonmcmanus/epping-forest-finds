/* How much of the land a building takes and how much of that is road. Where each stands is worked out ahead, by
   scripts/settle-places-map.js, which keeps them off the roads, and kept in places-map/data/spots.json. */
import { SHAPE_SIZE, TOWN_POP, kerb, PICTURE, fullSize, landmark } from './stature.js';
/* how much of a road counts against a place: a main road (up to tertiary), a street, a yard's way */
const WEIGHT = [4, 4, 4, 4, 1, 0.25];
/* how large its shape is with its town in view, for one of its own height */
export const townSize = (m, scale) => m.H * landmark(1, 0.4, 1) * fullSize(m, 1, 1) * scale * TOWN_POP * SHAPE_SIZE;

/* the points of a footprint about its middle `c`, `wide` across the front and `deep` from it */
export function footprint(c, [nx, ny], wide, deep) {
  const out = [];
  for (let i = 0; i <= 8; i++) for (let k = 0; k <= 5; k++) {
    const [a, b] = [(i / 8 - 0.5) * wide, (k / 5 - 0.5) * deep];
    out.push([c[0] + a * ny + b * nx, c[1] - a * nx + b * ny]);
  }
  return out;
}

const nearest = ([x, y], [, ax, ay, bx, by]) => {
  const [dx, dy] = [bx - ax, by - ay];
  const u = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
  return [ax + dx * u, ay + dy * u];
};
/* how much of these points lie on a road as it is painted, weighed by what road it is */
export function covered(points, roads) {
  let sum = 0;
  for (const p of points) {
    let most = 0;
    for (const road of roads) {
      if (WEIGHT[road[0]] <= most) continue;
      const q = nearest(p, road);
      if (Math.hypot(q[0] - p[0], q[1] - p[1]) < kerb(PICTURE, road[0])) most = WEIGHT[road[0]];
    }
    sum += most;
  }
  return sum / points.length;
}
