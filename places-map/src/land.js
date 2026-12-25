/* One town's block of land, with its turf on top and the cut earth down its sides. */
import * as T from 'three';
import { toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { DEPTH, PAD, GW, GH } from './constants.js';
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
  return g;
}
