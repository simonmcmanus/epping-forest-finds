/* The opening. The camera begins low and close among the buildings and trees of one town, glides past two or three landmarks
   on the way towards the middle of the forest, and rises until all of it is in view: one smooth curve through a few views,
   so it never stops or turns a corner. While the rest of the forest is still being made it only drifts along the start of
   that curve. map.js moves the camera by it. */
import { YAW } from './constants.js';
import { OPENING } from './settings.js';
import { clamp } from './util.js';

/* From each town, the ground it looks at on the way, west to east and north to south in map units: where it begins, the
   landmarks it goes by, and where it is as it begins to rise */
const WAYS = {
  woodford: [[-5, 35.5], [-2.6, 24.6], [1.5, 11]],
  'buckhurst-hill': [[1.4, 6.5], [6, -3], [13, -13]],
  loughton: [[12.6, -8], [15, -17], [4, -23]],
  'high-beach': [[3, -33], [1, -23], [8, -9]],
  chingford: [[-25.6, 13], [-13.5, 3], [-1, 2]],
  'theydon-bois': [[37, -37.5], [27, -23], [15, -12]],
  epping: [[47, -63], [39.5, -40], [25, -20]],
  wanstead: [[1, 71], [-6, 56], [-6, 38]],
  leytonstone: [[-13, 75], [-9, 58], [-6, 39]],
  walthamstow: [[-31, 51], [-20, 37], [-9, 21]],
  leyton: [[-28, 78], [-18, 60], [-8, 40]],
  'waltham-abbey': [[-23.5, -46], [-9, -39], [2, -23]],
};
/* the finest view there is, for a reader who is somewhere else */
const FINEST = 'woodford';

/* A smooth curve through `keys` ([at, ...values], in order), whose speed never jumps either. It sets off as fast as it is
   going to the second key and has stopped at the last. curve(at, out) */
export function curve(keys) {
  const n = keys.length - 1;
  const size = keys[0].length - 1;
  const h = keys.slice(1).map((k, i) => k[0] - keys[i][0]);
  const bends = Array.from({ length: size }, (_, c) => {
    const y = keys.map((k) => k[c + 1]);
    const slope = h.map((s, i) => (y[i + 1] - y[i]) / s);
    /* the usual three-term sum for a cubic spline, with the slope given at both ends */
    const a = [];
    const b = [];
    for (let i = 0; i <= n; i++) {
      const [l, r] = [h[i - 1] || 0, h[i] || 0];
      const want = 6 * ((i < n ? slope[i] : 0) - (i ? slope[i - 1] : slope[0]));
      const m = 2 * (l + r) - l * (a[i - 1] || 0);
      a.push(r / m);
      b.push((want - l * (b[i - 1] || 0)) / m);
    }
    for (let i = n - 1; i >= 0; i--) b[i] -= a[i] * b[i + 1];
    return b;
  });
  return (at, out) => {
    let i = 0;
    while (i < n - 1 && at > keys[i + 1][0]) i++;
    const u = clamp(at, keys[0][0], keys[n][0]) - keys[i][0];
    const s = h[i];
    const v = s - u;
    for (let c = 0; c < size; c++) {
      const [p, q] = [bends[c][i], bends[c][i + 1]];
      out[c] = (p * v * v * v + q * u * u * u) / (6 * s) + (keys[i][c + 1] / s - (p * s) / 6) * v + (keys[i + 1][c + 1] / s - (q * s) / 6) * u;
    }
    return out;
  };
}

/* Where it begins and the way it goes. `spot`: where the reader is, if that is known */
export function way(W, spot) {
  const t = spot && W.townOf(spot);
  const slug = t && WAYS[t.slug] ? t.slug : FINEST;
  const points = WAYS[slug];
  const near = (m) => Math.min(...points.map(([x, z]) => Math.hypot(m.stand[0] - x, m.stand[1] - 2 - z)));
  return { slug, points, marks: W.marks.filter((m) => near(m) < OPENING.beside) };
}

/* The camera's curve along that way. `close` is how far off it begins, `rests` the view it ends at */
export function flight(points, close, rests) {
  const [a, b, c] = points;
  const { at, pitch, yaw, dist } = OPENING;
  const key = (i, p) => [at[i], p[0], p[1], Math.log(close * dist[i]), YAW + yaw[i], pitch[i]];
  return curve([key(0, a), key(1, b), key(2, c), [at[3], rests.x, rests.z, Math.log(rests.dist), rests.yaw, rests.pitch]]);
}

/* the ground it is seen going over from close to: west, north, east, south */
export function ground(points, wide, deep) {
  const box = [1e9, 1e9, -1e9, -1e9];
  for (const [x, z] of points.slice(0, 2)) {
    box[0] = Math.min(box[0], x - wide);
    box[1] = Math.min(box[1], z - deep);
    box[2] = Math.max(box[2], x + wide);
    box[3] = Math.max(box[3], z + deep * 0.6);
  }
  return box;
}
