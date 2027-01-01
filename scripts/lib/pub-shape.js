"use strict";
// The shape of a painted pub, from the measurements of its three elevation pictures (scripts/pub-shapes.json), as faces for the 3D map:
// each [tone, x,y,z,u,v, x,y,z,u,v, ...], a flat polygon. x is to the right seen from the front, y up from the ground, z towards the
// front, in heights of the front picture. u and v are places on the packed picture, from its top left.

const round = (v) => Math.round(v * 10000) / 10000;
const SHADE = { front: 1, side: 0.86, back: 0.92, under: 0.8 };
const ROOF_OUT = 22;
// A tile of roof is drawn up to this much larger than it is painted: smaller ones would be more faces than they are worth.
const GROWN = 2.5;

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
  const add = (view, tone, corners) => out.push([tone, ...corners.flatMap(([x, y, z, p]) => [(x * (m.long ?? 1)) / unit, y / unit, z / unit, ...uv(view, p)].map(round))]);
  /* A roof, from its corners: top left, top right, bottom right, bottom left. One that is `tiled` is cut into pieces near the size of its
     patch of tiles, each painted with the whole of it, every other one mirrored so that no seam shows. Else the patch is stretched over it */
  const roof = (view, tone, corners, patch, tiled) => {
    if (!tiled || !patch) return add(view, tone, corners);
    const [u0, v0, u1, v1] = patch;
    const points = corners.map((c) => c.slice(0, 3));
    const long = (a, b) => Math.hypot(...points[a].map((k, i) => k - points[b][i]));
    const [across, down] = [Math.ceil((long(0, 1) + long(3, 2)) / 2 / ((u1 - u0) * GROWN)), Math.ceil((long(0, 3) + long(1, 2)) / 2 / ((v1 - v0) * GROWN))];
    const mix = (a, b, k) => a.map((q, i) => q + (b[i] - q) * k);
    const at = (i, j) => mix(mix(points[0], points[1], i / across), mix(points[3], points[2], i / across), j / down);
    for (let i = 0; i < across; i++) {
      for (let j = 0; j < down; j++) {
        const [l, r] = i % 2 ? [u1, u0] : [u0, u1];
        const [t, b] = j % 2 ? [v1, v0] : [v0, v1];
        add(view, tone, [[...at(i, j), [l, t]], [...at(i + 1, j), [r, t]], [...at(i + 1, j + 1), [r, b]], [...at(i, j + 1), [l, b]]]);
      }
    }
  };

  const cx = (F.wall[0] + F.wall[1]) / 2;
  const half = (F.wall[1] - F.wall[0]) / 2;
  const eave = F.base - F.eave;
  const ridge = F.base - F.ridge;
  // As deep as the end wall of the side picture, at the front's own scale.
  const hipped = !!m.hipped;
  // A hipped or flat roof hides no apex in the side picture, so there its eaves give the scale.
  const sideScale = hipped || m.flat ? eave / (S.base - S.eaves[0]) : ridge / (S.base - S.apex[1]);
  const deep = ((S.wall[1] - S.wall[0]) * sideScale) / 2;
  const flat = !!m.flat;

  // The side picture is of the left end, and mirrored at the right one. With words on it (`lettered`) it is turned round there to be read.
  const endOf = (x) => (S.lettered && x > 0 ? { ...S, wall: [S.wall[1], S.wall[0]], eaves: [S.eaves[1], S.eaves[0]] } : S);
  /* What stands above a wall's eaves: a parapet with words on it, a shaped gable, turrets. An upright strip of the wall's own picture from
     the row `top` down to the eaves, across the wall or only across `x`; the clear parts of the picture are not drawn. `place` puts a part
     of the way along the wall */
  const crest = (view, tone, c, wall, eaves, base, place) => {
    if (!c) return;
    const high = (eave * (base - c.top)) / (base - (eaves[0] + eaves[1]) / 2);
    const [p0, p1] = c.x || wall;
    const along = (px) => place((px - wall[0]) / (wall[1] - wall[0]));
    const corner = (px, y, row) => [along(px)[0], y, along(px)[1], [px, row]];
    add(view, tone, [corner(p0, high, c.top), corner(p1, high, c.top), corner(p1, eave, eaves[1]), corner(p0, eave, eaves[0])]);
  };
  /* the two end walls of a flat or hipped roof, up to the eaves and what stands above them */
  const end = (x) => {
    const E = endOf(x);
    add("side", SHADE.side, [[x, 0, -deep, [E.wall[0], E.base]], [x, eave, -deep, [E.wall[0], E.eaves[0]]], [x, eave, deep, [E.wall[1], E.eaves[1]]], [x, 0, deep, [E.wall[1], E.base]]]);
    crest("side", SHADE.side, E.crest, E.wall, E.eaves, E.base, (k) => [x, (2 * k - 1) * deep]);
  };
  // Front and back walls, from the ground to the eaves. The back picture is seen from behind, so its left is our right.
  const walls = (view, v, z, turn) => {
    add(view, SHADE[view], [
      [-half * turn, eave, z, [v.wall[0], v.eave]], [half * turn, eave, z, [v.wall[1], v.eave]],
      [half * turn, 0, z, [v.wall[1], v.base]], [-half * turn, 0, z, [v.wall[0], v.base]],
    ]);
    crest(view, SHADE[view], v.crest, v.wall, [v.eave, v.eave], v.base, (k) => [(2 * k - 1) * half * turn, z]);
  };
  walls("front", F, deep, 1);
  walls("back", B, -deep, -1);

  if (flat) {
    for (const x of [-half, half]) end(x);
    const p = F.roofPatch || [F.wall[0], F.eave, F.wall[0] + 40, F.eave + 40];
    roof("front", SHADE.under, [[-half, eave, -deep, [p[0], p[1]]], [half, eave, -deep, [p[2], p[1]]], [half, eave, deep, [p[2], p[3]]], [-half, eave, deep, [p[0], p[3]]]], p, F.tiled);
  } else if (hipped) {
    // Four slopes: from the outline of the roof at the eaves up to its outline at the top, which may be a ridge. The ends are walls up to
    // the eaves, and a flat floor closes what a parapet leaves open.
    for (const x of [-half, half]) end(x);
    const wide = (r) => (r[1] - r[0]) / 2;
    const [lowX, topX, lowZ, topZ] = [wide(F.roof), wide(F.ridgeRoof), wide(S.roof) * sideScale, wide(S.ridgeRoof) * sideScale];
    for (const [view, v, way] of [["front", F, 1], ["back", B, -1]]) {
      const patch = v.roofPatch;
      const [u0, u1, u2, u3, top1, low1] = patch ? [patch[0], patch[2], patch[0], patch[2], patch[1], patch[3]] : [...v.ridgeRoof, ...v.roof, v.ridge, v.eave];
      roof(view, SHADE[view], [[-topX * way, ridge, topZ * way, [u0, top1]], [topX * way, ridge, topZ * way, [u1, top1]], [lowX * way, eave, lowZ * way, [u3, low1]], [-lowX * way, eave, lowZ * way, [u2, low1]]], patch, v.tiled);
    }
    for (const way of [-1, 1]) {
      const ends = [[way * topX, ridge, -topZ, [S.ridgeRoof[0], S.ridge]], [way * topX, ridge, topZ, [S.ridgeRoof[1], S.ridge]], [way * lowX, eave, lowZ, [S.roof[1], S.eaves[1]]], [way * lowX, eave, -lowZ, [S.roof[0], S.eaves[0]]]];
      // tiled ends take the front's own tiles
      if (F.tiled && F.roofPatch) roof("front", SHADE.side, ends, F.roofPatch, true);
      else add("side", SHADE.side, ends);
    }
    const p = F.roofPatch || [F.ridgeRoof[0], F.ridge, F.ridgeRoof[1], F.eave];
    // Slopes that stop short of a ridge leave a flat top, which is closed with tiles.
    if (topX > 4 && topZ > 4) roof("front", SHADE.front, [[-topX, ridge, -topZ, [p[0], p[1]]], [topX, ridge, -topZ, [p[2], p[1]]], [topX, ridge, topZ, [p[2], p[3]]], [-topX, ridge, topZ, [p[0], p[3]]]], F.roofPatch, F.tiled);
    add("front", SHADE.under, [[-half, eave - 2, -deep, [p[0], p[1]]], [half, eave - 2, -deep, [p[2], p[1]]], [half, eave - 2, deep, [p[2], p[3]]], [-half, eave - 2, deep, [p[0], p[3]]]]);
  } else {
    // The two roof slopes, each a little past its wall.
    const slope = (view, v, way, patch) => {
      const top = ((v.ridgeRoof || v.roof)[1] - (v.ridgeRoof || v.roof)[0]) / 2;
      const low = (v.roof[1] - v.roof[0]) / 2;
      const [z, y] = [way * (deep + ROOF_OUT), eave - 6];
      // With cross gables painted on the roof, its own patch of plain tiles is used instead.
      const [u0, u1, u2, u3, top1, low1] = patch ? [patch[0], patch[2], patch[0], patch[2], patch[1], patch[3]] : [...(v.ridgeRoof || v.roof), ...v.roof, v.ridge, v.eave];
      roof(view, SHADE[view], [[-top * way, ridge, 0, [u0, top1]], [top * way, ridge, 0, [u1, top1]], [low * way, y, z, [u3, low1]], [-low * way, y, z, [u2, low1]]], patch, v.tiled);
    };
    slope("front", F, 1, F.roofPatch);
    slope("back", B, -1, B.roofPatch);
    // The two gable ends.
    for (const x of [-half, half]) {
      const E = endOf(x);
      add("side", SHADE.side, [
        [x, 0, -deep, [E.wall[0], E.base]], [x, eave, -deep, [E.wall[0], E.eaves[0]]], [x, ridge, 0, E.apex],
        [x, eave, deep, [E.wall[1], E.eaves[1]]], [x, 0, deep, [E.wall[1], E.base]],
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
        // A tall one rises above the main ridge, as it is painted; any other stops there.
        const high = g.tall ? Y(g.apex[1]) : Math.min(ridge, Y(g.apex[1]));
        const back = way * deep * Math.max(0, (ridge - high) / (ridge - eave));
        const left = [X(g.left[0]), Y(g.left[1]), z, g.left];
        const right = [X(g.right[0]), Y(g.right[1]), z, g.right];
        const tip = [X(g.apex[0]), high, z, g.apex];
        add(view, SHADE[view], [left, tip, right]);
        const p = v.roofPatch || [v.roof[0], v.ridge, v.roof[0] + 200, v.eave];
        for (const foot of [left, right]) {
          const above = high > ridge ? [[tip[0], ridge, back, [p[2], p[3]]]] : [];
          add(view, SHADE.under, [[foot[0], foot[1], z, [p[0], p[3]]], [tip[0], high, z, [p[0], p[1]]], [tip[0], high, back, [p[2], p[1]]], ...above]);
        }
      }
    };
    cross("front", F, 1);
    cross("back", B, -1);
  }
  // Wings, lean-tos and verandahs: each a low box with a hipped roof of its own, painted on the front picture (and its ends on the side's).
  for (const b of m.blocks || []) {
    const [x0, x1] = b.x;
    const base = b.base || F.base;
    const [low, high] = [base - b.eave, base - b.top];
    const [z0, z1] = (b.z || [-1, 1]).map((k) => k * deep);
    const inset = b.inset ?? b.eave - b.top;
    const [i, j] = [Math.min(inset, (x1 - x0) / 2), Math.min(inset, (z1 - z0) / 2)];
    const [l, r] = [x0 - cx, x1 - cx];
    for (const [z, tone] of [[z1, SHADE.front], [z0, SHADE.back]]) {
      add("front", tone, [[l, low, z, [x0, b.eave]], [r, low, z, [x1, b.eave]], [r, 0, z, [x1, base]], [l, 0, z, [x0, base]]]);
    }
    const [view, end] = b.side ? ["side", b.side] : ["front", { x: b.x, eave: b.eave, base }];
    for (const x of [l, r]) add(view, SHADE.side, [[x, low, z0, [end.x[0], end.eave]], [x, low, z1, [end.x[1], end.eave]], [x, 0, z1, [end.x[1], end.base]], [x, 0, z0, [end.x[0], end.base]]]);
    // Its roof: four slopes and the flat they end on, all of the painted band between its eaves and its top.
    const [p0, q0, p1, q1] = b.patch || [];
    const tiles = b.patch ? [[p0, q0], [p1, q0], [p1, q1], [p0, q1]] : [[x0 + i, b.top], [x1 - i, b.top], [x1, b.eave], [x0, b.eave]];
    const slope = (tone, corners) => add("front", tone, corners.map((c, k) => [...c, tiles[k]]));
    slope(SHADE.front, [[l + i, high, z1 - j], [r - i, high, z1 - j], [r, low, z1], [l, low, z1]]);
    slope(SHADE.back, [[r - i, high, z0 + j], [l + i, high, z0 + j], [l, low, z0], [r, low, z0]]);
    slope(SHADE.side, [[l + i, high, z0 + j], [l + i, high, z1 - j], [l, low, z1], [l, low, z0]]);
    slope(SHADE.side, [[r - i, high, z1 - j], [r - i, high, z0 + j], [r, low, z0], [r, low, z1]]);
    // the flat takes the middle of the band, clear of the gutter along its eaves
    const [up, low1] = [b.top + (b.eave - b.top) * 0.2, b.top + (b.eave - b.top) * 0.6];
    const flatAt = b.patch ? tiles : [[x0 + i, up], [x1 - i, up], [x1 - i, low1], [x0 + i, low1]];
    add("front", SHADE.side, [[l + i, high, z0 + j], [r - i, high, z0 + j], [r - i, high, z1 - j], [l + i, high, z1 - j]].map((c, k) => [...c, flatAt[k]]));
  }
  // Chimneys, on the ridge unless `z` puts one nearer the front or the back, from the front picture.
  for (const c of m.chimneys || []) {
    const [x0, x1] = c.x;
    const x = (x0 + x1) / 2 - cx;
    const w = (x1 - x0) / 2;
    const d = w * 0.7;
    const at = (c.z || 0) * (deep - d);
    const foot = c.foot ? F.base - c.foot : flat || hipped ? eave : ridge - 60;
    const high = F.base - Math.max(c.top, views.front.box[1]);
    const v = [F.base - high, F.base - foot];
    const side = (a, b, tone) => add("front", tone, [[a[0], high, a[1] + at, [x0, v[0]]], [b[0], high, b[1] + at, [x1, v[0]]], [b[0], foot, b[1] + at, [x1, v[1]]], [a[0], foot, a[1] + at, [x0, v[1]]]]);
    side([x - w, d], [x + w, d], 1);
    side([x + w, -d], [x - w, -d], 0.88);
    side([x - w, -d], [x - w, d], 0.8);
    side([x + w, d], [x + w, -d], 0.8);
  }
  const all = out.flatMap((f) => Array.from({ length: (f.length - 1) / 5 }, (_, i) => f.slice(1 + i * 5, 4 + i * 5)));
  const reach = (k) => round(Math.max(...all.map((q) => Math.abs(q[k]))));
  /* `size`: how tall it is drawn, in place of a pub's usual size (places-map/src/shaped.js): a single-storey hall stands lower */
  return { wide: reach(0) * 2, high: reach(1), deep: reach(2) * 2, ...(m.size && { size: m.size }), faces: out };
}

module.exports = { faces };
