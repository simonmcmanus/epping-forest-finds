"use strict";
// The shape of a painted pub, from the measurements of its three elevation pictures (scripts/pub-shapes.json), as faces for the 3D map:
// each [tone, x,y,z,u,v, x,y,z,u,v, ...], a flat polygon. x is to the right seen from the front, y up from the ground, z towards the
// front, in heights of the front picture. u and v are places on the packed picture, from its top left.

const round = (v) => Math.round(v * 10000) / 10000;
const SHADE = { front: 1, side: 0.86, back: 0.92, under: 0.8 };
const ROOF_OUT = 22;

// `views`: for front, side and back where its crop lies on the packed picture: { box: [left, top, right, bottom] in the source, at: [x, y], scale }.
function faces(m, views, atlas) {
  const { front: F, back: B, side: S } = m;
  const unit = views.front.box[3] - views.front.box[1];
  const uv = (view, [px, py]) => {
    const { box, at, scale } = views[view];
    // A measurement a pixel outside the painted part is taken as its edge.
    const within = (v, a, b) => Math.max(a, Math.min(b, v));
    return [(at[0] + (within(px, box[0], box[2]) - box[0]) * scale) / atlas[0], (at[1] + (within(py, box[1], box[3]) - box[1]) * scale) / atlas[1]];
  };
  const out = [];
  const add = (view, tone, corners) => out.push([tone, ...corners.flatMap(([x, y, z, p]) => [x / unit, y / unit, z / unit, ...uv(view, p)].map(round))]);

  const cx = (F.wall[0] + F.wall[1]) / 2;
  const half = (F.wall[1] - F.wall[0]) / 2;
  const eave = F.base - F.eave;
  const ridge = F.base - F.ridge;
  // As deep as the end wall of the side picture, at the front's own scale.
  const hipped = !!m.hipped;
  // A hipped roof hides no apex in the side picture, so there its eaves give the scale.
  const sideScale = hipped ? eave / (S.base - S.eaves[0]) : ridge / (S.base - S.apex[1]);
  const deep = ((S.wall[1] - S.wall[0]) * sideScale) / 2;
  const flat = !!m.flat;

  // Front and back walls, from the ground to the eaves. The back picture is seen from behind, so its left is our right.
  const walls = (view, v, z, turn) => {
    add(view, SHADE[view], [
      [-half * turn, eave, z, [v.wall[0], v.eave]], [half * turn, eave, z, [v.wall[1], v.eave]],
      [half * turn, 0, z, [v.wall[1], v.base]], [-half * turn, 0, z, [v.wall[0], v.base]],
    ]);
  };
  walls("front", F, deep, 1);
  walls("back", B, -deep, -1);

  if (flat) {
    for (const x of [-half, half]) add("side", SHADE.side, [[x, 0, -deep, [S.wall[0], S.base]], [x, eave, -deep, [S.wall[0], S.eaves[0]]], [x, eave, deep, [S.wall[1], S.eaves[1]]], [x, 0, deep, [S.wall[1], S.base]]]);
    const p = m.roofPatch || [F.wall[0], F.eave, F.wall[0] + 40, F.eave + 40];
    add("front", SHADE.under, [[-half, eave, -deep, [p[0], p[1]]], [half, eave, -deep, [p[2], p[1]]], [half, eave, deep, [p[2], p[3]]], [-half, eave, deep, [p[0], p[3]]]]);
  } else if (hipped) {
    // Four slopes: from the outline of the roof at the eaves up to its outline at the top, which may be a ridge. The ends are walls up to
    // the eaves, and a flat floor closes what a parapet leaves open.
    for (const x of [-half, half]) add("side", SHADE.side, [[x, 0, -deep, [S.wall[0], S.base]], [x, eave, -deep, [S.wall[0], S.eaves[0]]], [x, eave, deep, [S.wall[1], S.eaves[1]]], [x, 0, deep, [S.wall[1], S.base]]]);
    const wide = (r) => (r[1] - r[0]) / 2;
    const [lowX, topX, lowZ, topZ] = [wide(F.roof), wide(F.ridgeRoof), wide(S.roof) * sideScale, wide(S.ridgeRoof) * sideScale];
    for (const [view, v, way] of [["front", F, 1], ["back", B, -1]]) {
      const patch = v.roofPatch;
      const [u0, u1, u2, u3, top1, low1] = patch ? [patch[0], patch[2], patch[0], patch[2], patch[1], patch[3]] : [...v.ridgeRoof, ...v.roof, v.ridge, v.eave];
      add(view, SHADE[view], [[-topX * way, ridge, topZ * way, [u0, top1]], [topX * way, ridge, topZ * way, [u1, top1]], [lowX * way, eave, lowZ * way, [u3, low1]], [-lowX * way, eave, lowZ * way, [u2, low1]]]);
    }
    for (const way of [-1, 1]) {
      add("side", SHADE.side, [[way * topX, ridge, -topZ, [S.ridgeRoof[0], S.ridge]], [way * topX, ridge, topZ, [S.ridgeRoof[1], S.ridge]], [way * lowX, eave, lowZ, [S.roof[1], S.eaves[1]]], [way * lowX, eave, -lowZ, [S.roof[0], S.eaves[0]]]]);
    }
    const p = F.roofPatch || [F.ridgeRoof[0], F.ridge, F.ridgeRoof[1], F.eave];
    add("front", SHADE.under, [[-half, eave - 2, -deep, [p[0], p[1]]], [half, eave - 2, -deep, [p[2], p[1]]], [half, eave - 2, deep, [p[2], p[3]]], [-half, eave - 2, deep, [p[0], p[3]]]]);
  } else {
    // The two roof slopes, each a little past its wall.
    const slope = (view, v, way, patch) => {
      const top = ((v.ridgeRoof || v.roof)[1] - (v.ridgeRoof || v.roof)[0]) / 2;
      const low = (v.roof[1] - v.roof[0]) / 2;
      const [z, y] = [way * (deep + ROOF_OUT), eave - 6];
      // With cross gables painted on the roof, its own patch of plain tiles is used instead.
      const [u0, u1, u2, u3, top1, low1] = patch ? [patch[0], patch[2], patch[0], patch[2], patch[1], patch[3]] : [...(v.ridgeRoof || v.roof), ...v.roof, v.ridge, v.eave];
      add(view, SHADE[view], [[-top * way, ridge, 0, [u0, top1]], [top * way, ridge, 0, [u1, top1]], [low * way, y, z, [u3, low1]], [-low * way, y, z, [u2, low1]]]);
    };
    slope("front", F, 1, F.roofPatch);
    slope("back", B, -1, B.roofPatch);
    // The two gable ends.
    for (const x of [-half, half]) {
      add("side", SHADE.side, [
        [x, 0, -deep, [S.wall[0], S.base]], [x, eave, -deep, [S.wall[0], S.eaves[0]]], [x, ridge, 0, S.apex],
        [x, eave, deep, [S.wall[1], S.eaves[1]]], [x, 0, deep, [S.wall[1], S.base]],
      ]);
    }
  }
  if (!flat) {
    // Cross gables: an upright gable in a wall's plane, with two slopes of its own running back into the main roof.
    const cross = (view, v, way) => {
      const centre = (v.wall[0] + v.wall[1]) / 2;
      const scale = (2 * half) / (v.wall[1] - v.wall[0]);
      const Y = (py) => ((v.base - py) * eave) / (v.base - v.eave);
      for (const g of v.gables || []) {
        const X = (px) => (px - centre) * scale * way;
        const z = way * (deep + ROOF_OUT + 2);
        const high = Math.min(ridge, Y(g.apex[1]));
        const back = way * deep * Math.max(0, (ridge - high) / (ridge - eave));
        const left = [X(g.left[0]), Y(g.left[1]), z, g.left];
        const right = [X(g.right[0]), Y(g.right[1]), z, g.right];
        const tip = [X(g.apex[0]), high, z, g.apex];
        add(view, SHADE[view], [left, tip, right]);
        const p = v.roofPatch || [v.roof[0], v.ridge, v.roof[0] + 200, v.eave];
        for (const foot of [left, right]) {
          add(view, SHADE.under, [[foot[0], foot[1], z, [p[0], p[3]]], [tip[0], high, z, [p[0], p[1]]], [tip[0], high, back, [p[2], p[1]]]]);
        }
      }
    };
    cross("front", F, 1);
    cross("back", B, -1);
  }
  // Chimneys, on the ridge, from the front picture.
  for (const c of m.chimneys || []) {
    const [x0, x1] = c.x;
    const x = (x0 + x1) / 2 - cx;
    const w = (x1 - x0) / 2;
    const d = w * 0.7;
    const foot = c.foot ? F.base - c.foot : flat || hipped ? eave : ridge - 60;
    const high = F.base - Math.max(c.top, views.front.box[1]);
    const v = [F.base - high, F.base - foot];
    const side = (a, b, tone) => add("front", tone, [[a[0], high, a[1], [x0, v[0]]], [b[0], high, b[1], [x1, v[0]]], [b[0], foot, b[1], [x1, v[1]]], [a[0], foot, a[1], [x0, v[1]]]]);
    side([x - w, d], [x + w, d], 1);
    side([x + w, -d], [x - w, -d], 0.88);
    side([x - w, -d], [x - w, d], 0.8);
    side([x + w, d], [x + w, -d], 0.8);
  }
  const all = out.flatMap((f) => Array.from({ length: (f.length - 1) / 5 }, (_, i) => f.slice(1 + i * 5, 4 + i * 5)));
  const reach = (k) => round(Math.max(...all.map((q) => Math.abs(q[k]))));
  return { wide: reach(0) * 2, high: reach(1), deep: reach(2) * 2, faces: out };
}

module.exports = { faces };
