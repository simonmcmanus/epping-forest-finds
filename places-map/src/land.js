/* One town's block of land, with its turf on top and the cut earth down its sides. */
import * as T from 'three';
import { toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { DEPTH, PAD, GW, GH } from './constants.js';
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
/* The turf on top, cut into triangles by the outline itself. ExtrudeGeometry cuts it by the inner edge of the rounded rim, and drawn out to
   the outline those triangles leave holes, through which the cut earth is seen */
function topped(g) {
  const [lids, side] = [0, 1].map((k) => g.groups.find((x) => x.materialIndex === k));
  const p = g.attributes.position.array;
  const at = (i) => p.subarray(i * 3, i * 3 + 3);
  const starts = Array.from({ length: side.count / (6 * ROWS) }, (_, n) => side.start + n * 6 * ROWS);
  const out = starts.map((i) => at(i + 6 * ((ROWS - 1) / 2)));
  const inner = starts.map((i) => at(i + 6 * (ROWS - 1) + 2));
  const foot = p.subarray(0, (lids.count / 2) * 3);
  const top = T.ShapeUtils.triangulateShape(out.map(([x, y]) => new T.Vector2(x, y)), []).flatMap(([a, b, c]) => {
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
  g = topped(g);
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
  /* side: run the paint along the wall by distance, not by x or y, so it never smears */
  const side = groups.find((x) => x.materialIndex === 1);
  for (let i = side.start; i < side.start + side.count; i += 3) {
    const nx = Math.abs(nr.getX(i) + nr.getX(i + 1) + nr.getX(i + 2)),
      nz = Math.abs(nr.getZ(i) + nr.getZ(i + 1) + nr.getZ(i + 2));
    for (let k = i; k < i + 3; k++) uv.setXY(k, (nx > nz ? p.getZ(k) : p.getX(k)) / 17, 1 + p.getY(k) / DEPTH);
  }
  g.setAttribute('rim', reach(p, side));
  g.setAttribute('beside', shared(t, p, g.attributes.rim));
  return g;
}
