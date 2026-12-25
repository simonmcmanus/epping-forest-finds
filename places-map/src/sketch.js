/* The whole forest from far off: the first houses and trees of every town, its streets and its land made simpler, and the
   ground that is built on. scripts/build-places-towns.js cuts it from the towns' own files, and it comes in the bundle.
   Each is a `plan` like one of those files (detail.js), so that both are drawn and painted by the same hands. */
import { homesOf, treesOf } from './plan.js';
import { box } from './util.js';

const STEP = 0.05;

/* one to call for each town: it is read when it is first wanted, so that no one step is long */
export function read(bytes) {
  const all = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const plans = [];
  for (let from = 0; from < bytes.length; ) {
    const at = from + 4;
    plans.push(() => one(all, bytes, at));
    from = at + all.getUint32(from, true);
  }
  return plans;
}
function one(all, bytes, at) {
  const [x0, y0, unit] = [0, 4, 8].map((i) => all.getFloat32(at + i, true));
  at += 12;
  const two = () => all.getUint16((at += 2) - 2, true);
  const [homes, trees] = [two(), two()];
  const spots = (n) => {
    const x = new Float32Array(n);
    const y = new Float32Array(n);
    for (let j = 0; j < n; j++) [x[j], y[j]] = [x0 + two() * unit, y0 + two() * unit];
    return { n, x, y };
  };
  const [h, w] = [spots(homes), spots(trees)];
  const column = (n) => {
    const start = at;
    at += n;
    return (j) => bytes[start + j];
  };
  homesOf(h, Array.from({ length: 7 }, () => column(homes)));
  treesOf(w, Array.from({ length: 2 }, () => column(trees)));
  const lines = () =>
    Array.from({ length: two() }, () => {
      const kind = bytes[at++];
      const n = bytes[at++];
      let [x, y] = [all.getInt16(at, true), all.getInt16(at + 2, true)];
      at += 4;
      const p = [[x0 + x * STEP, y0 + y * STEP]];
      for (let j = 1; j < n; j++, at += 2) p.push([x0 + (x += all.getInt8(at)) * STEP, y0 + (y += all.getInt8(at + 1)) * STEP]);
      return { kind, p, box: box(p) };
    });
  const [ways, areas] = [lines(), lines()];
  const [across, down] = [two(), two()];
  const built = { x: x0, y: y0, cell: 0.33, across, down, at: (i) => (bytes[at + (i >> 3)] >> (i & 7)) & 1 };
  return { homes: h, trees: w, shapes: [], ways, areas, built, sketch: true };
}

/* as it comes in the bundle */
export function sketches(text) {
  const letters = atob(text);
  const bytes = new Uint8Array(letters.length);
  for (let i = 0; i < bytes.length; i++) bytes[i] = letters.charCodeAt(i);
  return read(bytes);
}
