/* One town's block of land, with its turf on top and the cut earth down its sides. */
import * as T from 'three';
import { toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { DEPTH, PAD, GW, GH, EDGE } from './constants.js';
import { mouth } from './cutting.js';
/* From close to the edge is drawn in to a thin lip (`lands` in scenery.js): how far each point of the rounded rim, and of the turf that ends
   at it, then moves out, to the wall under it. The sides come in `ROWS` rows of two triangles for each stretch of the outline, from the foot up, and
   the middle one of those is the wall, which is furthest out */
const ROWS = 7;
const PAIR = [0, 1, 0, 1, 1, 0];
function reach(p, side) {
  const out = new Float32Array(p.count * 2);
  const turf = new Map();
  const wall = 6 * ((ROWS - 1) / 2);
  const move = (i, k) => out.set([p.getX(k) - p.getX(i), p.getZ(k) - p.getZ(i)], i * 2);
  for (let i = side.start; i < side.start + side.count; i += 6 * ROWS)
    for (let k = 0; k < 6 * ROWS; k++) {
      const far = i + wall + PAIR[k % 6];
      move(i + k, far);
      turf.set(`${p.getX(i + k)},${p.getZ(i + k)}`, far);
    }
  for (let i = 0; i < p.count; i++) {
    const far = i < side.start || i >= side.start + side.count ? turf.get(`${p.getX(i)},${p.getZ(i)}`) : undefined;
    if (far !== undefined) move(i, far);
  }
  return new T.BufferAttribute(out, 2);
}
/* The towns that each point of the edge is shared with, two at most, and -1 for none (`shared` in scenery.js): along such a border the rounded rim
   is out at the wall as long as both lie still, so the land goes straight on from the one to the other */
function shared(t, p, rim) {
  const key = (x, y) => `${Math.round(x * 1000)},${Math.round(y * 1000)}`;
  const n = t.poly.length;
  const known = new Map(t.poly.map((q, k) => [key(...q), [...new Set([t.beside[k], t.beside[(k + n - 1) % n]])].filter((i) => i >= 0)]));
  const out = new Float32Array(p.count * 2).fill(-1);
  for (let i = 0; i < p.count; i++) out.set(known.get(key(p.getX(i) + rim.getX(i), p.getZ(i) + rim.getY(i))) || [], i * 2);
  return new T.BufferAttribute(out, 2);
}
/* The paint runs along the wall by the true distance along the outline, left to right as it is seen from outside, so it never
   stretches or jumps at a corner. A whole number of repeats goes round, so there is no join. `seed`: where round the strips a
   town begins, so that they do not all have the rare one in the same place. Gives back the stretches of the outline: the
   first of the vertices of each, its two ends and how far along the paint is at them */
function along(p, uv, side, seed) {
  const WALL = 6 * ((ROWS - 1) / 2);
  const walls = [];
  let long = 0,
    turning = 0;
  for (let i = side.start; i < side.start + side.count; i += 6 * ROWS) {
    const [a, b] = [i + WALL, i + WALL + 1].map((k) => [p.getX(k), p.getZ(k)]);
    const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
    walls.push({ i, a, b, from: long, to: long + d });
    long += d;
    /* twice the area that the outline goes round: which way it goes */
    turning += a[0] * b[1] - b[0] * a[1];
  }
  const repeats = Math.max(1, Math.round(long / EDGE.long));
  const first = (seed * 3) % EDGE.rare;
  for (const w of walls) {
    [w.from, w.to] = [w.from, w.to].map((d) => first + (turning > 0 ? long - d : d) * (repeats / long));
    for (let k = 0; k < 6 * ROWS; k++) uv.setXY(w.i + k, PAIR[k % 6] ? w.to : w.from, 1 + p.getY(w.i + k) / DEPTH);
  }
  return walls;
}
/* The ferns and flowers of the painted turf stand up from the inner edge of the rounded rim, leaning out a little: one more
   strip of two triangles for each stretch of the outline, in the same piece and with the same material as the wall below */
function tufted(g, side, walls) {
  const LEAN = 0.3;
  const key = (q) => `${q[0].toFixed(3)},${q[1].toFixed(3)}`;
  const out = new Map();
  for (const w of walls) {
    const [dx, dz] = [w.b[0] - w.a[0], w.b[1] - w.a[1]];
    /* outwards from the land: to the left of the way along for a viewer outside, as the paint runs to the right */
    const d = (w.to < w.from ? -1 : 1) * (Math.hypot(dx, dz) || 1);
    w.n = [-dz / d, dx / d];
    for (const q of [w.a, w.b]) {
      const n = out.get(key(q)) || [0, 0];
      out.set(key(q), [n[0] + w.n[0], n[1] + w.n[1]]);
    }
  }
  const names = Object.keys(g.attributes);
  const was = g.attributes.position.count;
  const made = new T.BufferGeometry();
  for (const name of names) {
    const { array, itemSize } = g.attributes[name];
    const all = new Float32Array(array.length + walls.length * 6 * itemSize);
    all.set(array);
    made.setAttribute(name, new T.BufferAttribute(all, itemSize));
  }
  const at = made.attributes;
  walls.forEach((w, n) => {
    /* the two points of the top row of the rounded rim */
    const ends = [w.i + 6 * (ROWS - 1) + 2, w.i + 6 * (ROWS - 1) + 4];
    PAIR.forEach((end, k) => {
      const up = k === 2 || k === 4 || k === 5;
      const from = ends[end],
        to = was + n * 6 + k;
      for (const name of names) {
        const { itemSize, array } = g.attributes[name];
        at[name].array.set(array.subarray(from * itemSize, (from + 1) * itemSize), to * itemSize);
      }
      const [ox, oz] = out.get(key(end ? w.b : w.a));
      const l = Math.hypot(ox, oz) || 1;
      if (up) at.position.setXYZ(to, at.position.getX(to) + (ox / l) * LEAN, EDGE.tufts, at.position.getZ(to) + (oz / l) * LEAN);
      /* lit mostly from above, as the turf that it grows from */
      const soft = new T.Vector3((ox / l) * 0.45, 0.9, (oz / l) * 0.45).normalize();
      at.normal.setXYZ(to, soft.x, soft.y, soft.z);
      at.uv.setXY(to, end ? w.to : w.from, up ? 1 + EDGE.tufts / DEPTH : 1);
    });
  });
  for (const gr of g.groups) made.addGroup(gr.start, gr === side ? gr.count + walls.length * 6 : gr.count, gr.materialIndex);
  return made;
}
/* The turf on top, cut into triangles by the outline itself. ExtrudeGeometry cuts it by the inner edge of the rounded rim, and drawn out to
   the outline those triangles leave holes, through which the cut earth is seen */
function topped(g, holes) {
  const [lids, side] = [0, 1].map((k) => g.groups.find((x) => x.materialIndex === k));
  const p = g.attributes.position.array;
  const at = (i) => p.subarray(i * 3, i * 3 + 3);
  const starts = Array.from({ length: side.count / (6 * ROWS) }, (_, n) => side.start + n * 6 * ROWS);
  const out = starts.map((i) => at(i + 6 * ((ROWS - 1) / 2)));
  const inner = starts.map((i) => at(i + 6 * (ROWS - 1) + 2));
  const foot = p.subarray(0, (lids.count / 2) * 3);
  /* a cutting's mouth is a hole in the turf. Its points are given north up here, as the outline is */
  const cut = holes.map((h) => h.map((q) => new T.Vector2(q.x, -q.z)));
  const all2 = [...out.map(([x, y]) => new T.Vector2(x, y)), ...cut.flat()];
  const tris = T.ShapeUtils.triangulateShape(all2.slice(0, out.length), cut);
  for (const h of cut) for (const q of h) {
    out.push([q.x, q.y]);
    inner.push([q.x, q.y, inner[0][2]]);
  }
  const top = tris.flatMap(([a, b, c]) => {
    const up = (out[b][0] - out[a][0]) * (out[c][1] - out[a][1]) - (out[b][1] - out[a][1]) * (out[c][0] - out[a][0]) > 0;
    return (up ? [a, b, c] : [a, c, b]).flatMap((k) => [...inner[k]]);
  });
  const made = new T.BufferGeometry();
  const all = new Float32Array(foot.length + top.length + side.count * 3);
  all.set(foot);
  all.set(top, foot.length);
  all.set(p.subarray(side.start * 3, (side.start + side.count) * 3), foot.length + top.length);
  made.setAttribute('position', new T.BufferAttribute(all, 3));
  made.setAttribute('uv', new T.BufferAttribute(new Float32Array((all.length / 3) * 2), 2));
  const lid = (foot.length + top.length) / 3;
  made.addGroup(0, lid, 0);
  made.addGroup(lid, side.count, 1);
  return made;
}
export async function land(t, turn) {
  const s = new T.Shape(t.poly.map(([x, y]) => new T.Vector2(x, -y)));
  const B = 0.55;
  let g = new T.ExtrudeGeometry(s, {
    depth: DEPTH - B * 2,
    bevelEnabled: true,
    bevelThickness: B,
    bevelSize: 0.5,
    bevelOffset: -0.5,
    bevelSegments: 3,
    curveSegments: 1,
  });
  const holes = (t.cuts || []).map(mouth);
  g = topped(g, holes);
  await turn();
  g.translate(0, 0, B - DEPTH);
  g.rotateX(-Math.PI / 2);
  const groups = g.groups.slice();
  g = toCreasedNormals(g, 0.9);
  await turn();
  g.groups = groups;
  const p = g.attributes.position,
    uv = g.attributes.uv,
    nr = g.attributes.normal;
  /* a thin piece of the turf that the rounded rim has turned over looks up like the rest of it */
  for (let i = 0; i < p.count; i++) if (p.getY(i) > -0.001 && nr.getY(i) < 0) nr.setXYZ(i, 0, 1, 0);
  for (const gr of groups)
    for (let i = gr.start; i < gr.start + gr.count; i++) {
      if (gr.materialIndex === 0) uv.setXY(i, (p.getX(i) - PAD[0]) / GW, 1 - (p.getZ(i) - PAD[1]) / GH);
    }
  const side = groups.find((x) => x.materialIndex === 1);
  const walls = along(p, uv, side, t.i);
  g.setAttribute('rim', reach(p, side));
  g.setAttribute('beside', shared(t, p, g.attributes.rim));
  /* how far each point of a mouth is out from the middle of the line: it closes by that (scenery.js) */
  const key = (x, z) => `${Math.round(x * 500)},${Math.round(z * 500)}`;
  const open = new Map(holes.flat().map((q) => [key(q.x, q.z), q.out]));
  const hole = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) if (p.getY(i) > -0.001) hole.set(open.get(key(p.getX(i), p.getZ(i))) || [0, 0], i * 2);
  g.setAttribute('hole', new T.BufferAttribute(hole, 2));
  return tufted(g, side, walls);
}
