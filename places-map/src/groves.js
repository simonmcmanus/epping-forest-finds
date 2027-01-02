/* Low, scattered groves over the painted woodland. Only decorative woodland trees
   are changed; recorded town trees and roadside rows keep their usual size. Veteran
   register trees are excluded from the scenery during the town-data build.
   The pattern is deterministic in map space and the clear corridors are indexed
   once per plan, so nothing is selected or searched on each camera frame. */
import { rnd } from './util.js';

const CELL = 0.20;
const PATCH = 0.65;
const KEEP = 0.24;
const corridors = new WeakMap();
const scales = new WeakMap();
const key = (x, y) => `${Math.floor(x / CELL)},${Math.floor(y / CELL)}`;

function clearance(ways) {
  if (corridors.has(ways)) return corridors.get(ways);
  const open = new Set();
  for (const { p } of ways) for (let i = 1; i < p.length; i++) {
    const [a, b] = [p[i - 1], p[i]];
    const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / (CELL * 0.6)));
    for (let j = 0; j <= n; j++) {
      const x = a[0] + (b[0] - a[0]) * j / n;
      const y = a[1] + (b[1] - a[1]) * j / n;
      // Keep the path's own cell and a belt of ground on either side.
      for (let u = -1; u <= 1; u++) for (let v = -1; v <= 1; v++) open.add(key(x + u * CELL, y + v * CELL));
    }
  }
  corridors.set(ways, open);
  return open;
}

export function groveAt(plan, wet, x, y) {
  const patch = rnd(Math.floor(x / PATCH) + 0.19, Math.floor(y / PATCH) + 0.73);
  if (patch >= KEEP || clearance(plan.ways).has(key(x, y)) || wet?.(x, y, 0.22)) return 0;
  return 0.28 + 0.14 * rnd(x + 2.81, y + 1.47);
}

export function groveScales(plan, wet) {
  if (scales.has(plan)) return scales.get(plan);
  const w = plan.trees;
  const factors = Float32Array.from({ length: w.n }, (_, i) =>
    w.wood[i] && !w.row[i] && !w.own?.[i] ? groveAt(plan, wet, w.x[i], w.y[i]) : 1);
  scales.set(plan, factors);
  return factors;
}
