/* How much of what is in view is land: what keeps a reader who has come near to the edge over the land (`bounds` in map.js). */
import { clamp, lerp } from './util.js';

/* a step of this table of the land, in map units */
const CELL = 0.25;
/* it looks this many times for a place with land enough round it, each a step up the slope */
const STEPS = 12;
/* where a step of half the view would bring no more land in than this, it is as far in as it gets: on the ridge of a narrow tip */
const FLAT = 0.16;

/* `polys`: the outlines of the land, none over another. Each cell of the table holds how much land there is to the west and north of it */
export function shore(polys, box) {
  const [nx, nz] = [Math.ceil((box[2] - box[0]) / CELL), Math.ceil((box[3] - box[1]) / CELL)];
  const sum = new Float64Array((nx + 1) * (nz + 1));
  const line = new Float32Array(nx);
  for (let r = 0; r < nz; r++) {
    const z = box[1] + (r + 0.5) * CELL;
    line.fill(0);
    for (const p of polys) {
      const at = [];
      for (let i = 0, j = p.length - 1; i < p.length; j = i++)
        if (p[i][1] > z !== p[j][1] > z) at.push((p[i][0] + ((z - p[i][1]) * (p[j][0] - p[i][0])) / (p[j][1] - p[i][1]) - box[0]) / CELL);
      at.sort((a, b) => a - b);
      for (let i = 0; i + 1 < at.length; i += 2)
        for (let c = Math.max(0, Math.floor(at[i])); c < Math.min(nx, at[i + 1]); c++) line[c] += clamp(at[i + 1] - c, 0, 1) - clamp(at[i] - c, 0, 1);
    }
    let west = 0;
    for (let c = 0; c < nx; c++) {
      west += line[c];
      sum[(r + 1) * (nx + 1) + c + 1] = sum[r * (nx + 1) + c + 1] + west;
    }
  }
  function upTo(x, z) {
    const [u, v] = [clamp((x - box[0]) / CELL, 0, nx), clamp((z - box[1]) / CELL, 0, nz)];
    const [c, r] = [Math.min(nx - 1, Math.floor(u)), Math.min(nz - 1, Math.floor(v))];
    const k = r * (nx + 1) + c;
    return lerp(lerp(sum[k], sum[k + 1], u - c), lerp(sum[k + nx + 1], sum[k + nx + 2], u - c), v - r);
  }
  const part = (x, z, w, d) => ((upTo(x + w, z + d) - upTo(x - w, z + d) - upTo(x + w, z - d) + upTo(x - w, z - d)) * CELL * CELL) / (4 * w * d);
  /* the share of land in a view of this half width and half depth round a place, what is near the middle of it counting for more */
  const share = (x, z, w, d) => (part(x, z, w, d) + part(x, z, w / 2, d / 2)) / 2;
  /* moves `out`, a place on the land, inland until that share is as much as `least` */
  function inland(out, w, d, least) {
    for (let i = 0; i < STEPS; i++) {
      const is = share(out.x, out.z, w, d);
      if (is >= least - 0.002) return;
      const [a, b] = [w * 0.12, d * 0.12];
      /* how much more land there is half a view further, across and down */
      const u = ((share(out.x + a, out.z, w, d) - share(out.x - a, out.z, w, d)) * w) / (2 * a);
      const v = ((share(out.x, out.z + b, w, d) - share(out.x, out.z - b, w, d)) * d) / (2 * b);
      const up = Math.hypot(u, v);
      if (up < FLAT) return;
      const far = Math.min(0.35, (least - is) / up);
      out.x += (u / up) * far * w;
      out.z += (v / up) * far * d;
    }
  }
  return { share, inland };
}
