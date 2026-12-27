"use strict";
// The shape of a painted church from the measurements of its front, side and back elevation pictures (scripts/pub-shapes.json, an
// entry with "kind": "church"), as faces for the 3D map, laid out as lib/pub-shape.js has a pub's. A nave runs back from the front
// gable, with a lower chancel behind it, a porch before it, a cross gable on the left seen from the front, and a square belfry with an
// eight-sided spire and its cross. Porch, chancel and transept are left out where the entry has none. y is in heights of the front
// picture, up to the top of the cross. There is no picture of the far end: the back picture's cross gable stands in for both its gables.

const round = (v) => Math.round(v * 10000) / 10000;
const SHADE = { front: 1, side: 0.86, back: 0.92, under: 0.8 };
const OVER = 4;

function church(m, views, atlas) {
  const { front: F, side: S, back: B, porch: P, chancel: C, transept: T, tower: W } = m;
  const unit = views.front.box[3] - views.front.box[1];
  const uv = (view, [px, py]) => {
    const { box, at, scale } = views[view];
    const within = (v, a, b) => Math.max(a, Math.min(b, v));
    return [(at[0] + (within(px, box[0], box[2]) - box[0]) * scale) / atlas[0], (at[1] + (within(py, box[1], box[3]) - box[1]) * scale) / atlas[1]];
  };
  const out = [];
  const add = (view, tone, corners) => out.push([tone, ...corners.flatMap(([x, y, z, p]) => [x / unit, y / unit, z / unit, ...uv(view, p)].map(round))]);
  /* a flat rectangle of a picture, [left, top, right, bottom], on corners given from its top left, clockwise */
  const patch = (view, tone, [l, t, r, b], [a, c, d, e]) => add(view, tone, [[...a, [l, t]], [...c, [r, t]], [...d, [r, b]], [...e, [l, b]]]);

  const half = (F.wall[1] - F.wall[0]) / 2;
  const eave = S.base - S.eave;
  const ridge = S.base - S.ridge;
  const [frontEnd, naveEnd, chancelEnd] = S.wall;
  const long = (C ? chancelEnd : naveEnd) - frontEnd;
  const zAt = (px) => long / 2 - (px - frontEnd);
  const front = long / 2;
  const nave = zAt(naveEnd);

  /* the front gable, with its buttresses flat in its plane */
  add("front", SHADE.front, [
    [F.outline[0], F.base], [F.outline[0], F.eave], [F.centre, F.apex], [F.outline[1], F.eave], [F.outline[1], F.base],
  ].map(([px, py]) => [px - F.centre, F.base - py, front, [px, py]]));

  /* a gable of the back picture's cross gable, `wide` to each side, its eaves and apex so high, in the plane `z` */
  const G = B.gable;
  const endGable = (z, wide, high, top, tone) => {
    const [l, r] = G.wall;
    add("back", tone, [[-wide, 0, [l, B.base]], [-wide, high, [l, G.eave]], [0, top, [(l + r) / 2, G.apex]], [wide, high, [r, G.eave]], [wide, 0, [r, B.base]]].map(([x, y, p]) => [x, y, z, p]));
  };
  endGable(nave, half, eave + 12, ridge + 22, SHADE.back);

  /* the long walls: one side picture on the right, the back picture about the cross gable on the left */
  const wall = (view, tone, x, z0, z1, h, [u0, u1], [top, base]) => patch(view, tone, [u0, top, u1, base], [[x, h, z0], [x, h, z1], [x, 0, z1], [x, 0, z0]]);
  wall("side", SHADE.side, half, front, nave, eave, [frontEnd, naveEnd], [S.eave, S.base]);
  if (T) {
    wall("back", SHADE.side, -half, nave, T.at - T.half, eave, [B.wall[0], G.wall[0]], [B.eave, B.base]);
    wall("back", SHADE.side, -half, T.at + T.half, front, eave, [G.wall[1], B.wall[1]], [B.eave, B.base]);
  } else {
    wall("side", SHADE.side, -half, front, nave, eave, [frontEnd, naveEnd], [S.eave, S.base]);
  }

  /* two roof slopes, each a little past its wall */
  const roof = (z0, z1, wide, low, top, [u0, u1], [v0, v1]) => {
    for (const way of [-1, 1]) patch("side", way > 0 ? SHADE.side : SHADE.back, [u0, v0, u1, v1], [[0, top, z0], [0, top, z1], [way * (wide + OVER), low - 3, z1], [way * (wide + OVER), low - 3, z0]]);
  };
  roof(front - 1, nave, half, eave, ridge, S.roof, [S.ridge + 2, S.eave - 2]);

  if (C) {
    const [low, top] = [S.base - C.eave, S.base - C.ridge];
    const end = zAt(chancelEnd);
    for (const x of [-C.half, C.half]) wall("side", SHADE.side, x, nave, end, low, [naveEnd, chancelEnd], [C.eave, S.base]);
    roof(nave, end + 1, C.half, low, top, C.roof, [C.ridge + 2, C.eave - 1]);
    endGable(end, C.half, low + 5, top + 14, SHADE.back);
  }

  if (T) {
    const x = -(half + T.out);
    const [z0, z1] = [T.at - T.half, T.at + T.half];
    const top = B.base - G.apex;
    const low = B.base - G.eave;
    /* the back picture is seen from behind, so its right is towards the front */
    add("back", SHADE.back, [[z0, 0, [G.wall[0], B.base]], [z0, low, [G.wall[0], G.eave]], [T.at, top, [(G.wall[0] + G.wall[1]) / 2, G.apex]], [z1, low, [G.wall[1], G.eave]], [z1, 0, [G.wall[1], B.base]]].map(([z, y, p]) => [x, y, z, p]));
    for (const z of [z0, z1]) patch("back", SHADE.under, B.stone, [[x, eave, z], [-half, eave, z], [-half, 0, z], [x, 0, z]]);
    /* its two slopes run back to where they meet the nave's */
    const high = Math.min(ridge - 4, top - 14);
    const back = -half * ((ridge - high) / (ridge - eave));
    for (const z of [z0 - OVER, z1 + OVER]) patch("side", SHADE.under, [S.roof[0], S.ridge + 2, S.roof[0] + T.half, S.eave - 2], [[x - 1, high, T.at], [back, high, T.at], [-half, eave - 3, z], [x - 1, eave - 3, z]]);
  }

  if (P) {
    const wide = (P.wall[1] - P.wall[0]) / 2;
    const z = front + P.depth;
    const low = F.base - P.eave;
    const top = F.base - P.apex;
    add("front", SHADE.front, [[P.wall[0], F.base], [P.wall[0], P.eave], [F.centre, P.apex], [P.wall[1], P.eave], [P.wall[1], F.base]].map(([px, py]) => [px - F.centre, F.base - py, z, [px, py]]));
    for (const way of [-1, 1]) {
      const x = way * (wide - 3);
      patch("front", SHADE.side, P.stone, [[x, low, front], [x, low, z], [x, 0, z], [x, 0, front]]);
      patch("side", SHADE.under, [S.roof[0], S.ridge + 20, S.roof[0] + P.depth * 2, S.eave - 20], [[0, top - 4, front], [0, top - 4, z + 2], [way * (wide + 1), low - 2, z + 2], [way * (wide + 1), low - 2, front]]);
    }
  }

  /* the belfry, the same on all four sides, its front just behind the front gable */
  const b = (W.x[1] - W.x[0]) / 2;
  const mid = front - W.back - b;
  const [foot, belfry, tip] = [F.base - W.foot, F.base - W.top, F.base - W.spire];
  const face = [W.x[0], W.top, W.x[1], W.foot];
  for (const [tone, [ax, az], [cx, cz]] of [[SHADE.front, [-b, b], [b, b]], [SHADE.side, [b, b], [b, -b]], [SHADE.back, [b, -b], [-b, -b]], [SHADE.side, [-b, -b], [-b, b]]]) {
    patch("front", tone, face, [[ax, belfry, mid + az], [cx, belfry, mid + cz], [cx, foot, mid + cz], [ax, foot, mid + az]]);
  }
  /* the spire: eight sides, one of them to the front */
  const r = (b + 2) / Math.cos(Math.PI / 8);
  const corner = (i) => {
    const a = (i - 0.5) * (Math.PI / 4);
    return [Math.sin(a) * r, belfry, mid + Math.cos(a) * r];
  };
  for (let i = 0; i < 8; i++) {
    const tone = round(0.9 + 0.1 * Math.cos(i * (Math.PI / 4)) - 0.06 * Math.abs(Math.sin(i * (Math.PI / 4))));
    add("front", tone, [[...corner(i), [W.roof[0], W.top - 2]], [...corner(i + 1), [W.roof[1], W.top - 2]], [0, tip, mid, [(W.x[0] + W.x[1]) / 2, W.spire + 3]]]);
  }
  /* and the cross, seen from any side */
  const c = W.cross;
  const arm = (c.x[1] - c.x[0]) / 2;
  const [up, down] = [F.base - c.top, tip - 4];
  const rect = [c.x[0], c.top, c.x[1], F.base - down];
  patch("front", SHADE.front, rect, [[-arm, up, mid], [arm, up, mid], [arm, down, mid], [-arm, down, mid]]);
  patch("front", SHADE.side, rect, [[0, up, mid + arm], [0, up, mid - arm], [0, down, mid - arm], [0, down, mid + arm]]);

  const all = out.flatMap((f) => Array.from({ length: (f.length - 1) / 5 }, (_, i) => f.slice(1 + i * 5, 4 + i * 5)));
  const reach = (k) => round(Math.max(...all.map((q) => Math.abs(q[k]))));
  /* `heading` and `size`: how it is turned and drawn (places-map/src/shaped.js), in place of a pub's nearest road and usual size */
  return { wide: reach(0) * 2, high: reach(1), deep: reach(2) * 2, heading: m.heading, size: m.size, faces: out };
}

module.exports = { church };
