"use strict";
// The shape of a painted church from the measurements of its front, side and back elevation pictures (scripts/pub-shapes.json, an
// entry with "kind": "church"), as faces for the 3D map, laid out as lib/pub-shape.js has a pub's. A nave runs back from the front
// gable, with a lower chancel behind it, a porch before it, a cross gable on the left seen from the front, and a square belfry with an
// eight-sided spire and its cross. Porch, chancel and transept are left out where the entry has none. y is in heights of the front
// picture, up to the top of the cross. There is no picture of the far end: the back picture's cross gable stands in for both its gables.
// A church laid out otherwise (a tower to one side or over the crossing, aisles, transepts, an apse) lists its own `parts` instead,
// built by `assembled` below.

const round = (v) => Math.round(v * 10000) / 10000;
const SHADE = { front: 1, side: 0.86, back: 0.92, under: 0.8 };
const OVER = 4;

function church(m, views, atlas) {
  if (m.parts) return assembled(m, views, atlas);
  const { front: F, side: S, back: B, porch: P, chancel: C, transept: T, tower: W } = m;
  const unit = views.front.box[3] - views.front.box[1];
  const uv = onSheet(views, atlas);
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

  return shaped(m, out);
}

/* a point of one of the pictures, in its own pixels, as where it is on the sheet */
const onSheet = (views, atlas) => (view, [px, py]) => {
  const { box, at, scale } = views[view];
  const within = (v, a, b) => Math.max(a, Math.min(b, v));
  return [(at[0] + (within(px, box[0], box[2]) - box[0]) * scale) / atlas[0], (at[1] + (within(py, box[1], box[3]) - box[1]) * scale) / atlas[1]];
};

/* `heading` and `size`: how it is turned and drawn (places-map/src/shaped.js), in place of a pub's nearest road and usual size */
function shaped(m, faces) {
  const all = faces.flatMap((f) => Array.from({ length: (f.length - 1) / 5 }, (_, i) => f.slice(1 + i * 5, 4 + i * 5)));
  const reach = (k) => round(Math.max(...all.map((q) => Math.abs(q[k]))));
  return { wide: reach(0) * 2, high: reach(1), deep: reach(2) * 2, heading: m.heading, size: m.size, faces };
}

/* A church of the parts its entry lists, in the order given. A place is [x, y, z]: x to the right seen from the front, y up from the
   ground, z towards the front, all in any one unit (the whole is measured to its own height afterwards, and set about its middle).
   A picture's part is [view, left, top, right, bottom] in its pixels, laid over the face's own width and height as seen from outside;
   one whose left is past its right is mirrored.
     card    a painting's own outline stood up flat, facing `side`, `at` so far that way: `pts` of the picture `view`, its column
             `centre` at `along`, its row `base` on the ground, `scale` [across, up]; `across` below 0 mirrors it
     gable   a house of walls `x` [from, to] by `z` [from, to], to `eave`, under a roof to `ridge` running along `axis`; `front`, `back`,
             `left`, `right` are its walls' pictures (one along the roof's ends is a gable), `roof` its slopes'; `over` their overhang
     lean    an aisle: from `inner` to `outer` x, along `z`, its outer wall to `eave` and its roof up to `top`; `wall`, `roof`
     hip     a roof sloping on all four sides over walls `x` by `z`, from `eave` (`over` past them) up to `ridge`, `inset` [x, z] in from
             the walls, flat there with `top` where that leaves any; `roof` is one picture, or [front, back, left, right]
     ring    walls round the corners `plan` [x, z], listed left to right as seen from outside, from `foot` to `eave`, and, with
             an `apex`, a roof up to it: towers, spires, turrets, an apse. `walls` and `roof` are one picture or one for each side
     cross   two flat pictures through each other at [x, z], `y` [from, to], `half` wide to each side */
const SIDES = { front: [0, 1], back: [0, -1], left: [-1, 0], right: [1, 0] };

function assembled(m, views, atlas) {
  const uv = onSheet(views, atlas);
  const out = [];
  const tone = ([, nz]) => (nz > 0 ? SHADE.side + (SHADE.front - SHADE.side) * nz : SHADE.side + (SHADE.back - SHADE.side) * -nz) ;
  /* a flat face looking `n` [x, z], with a picture's part laid over it */
  const face = (tex, n, pts, shade = tone(n)) => {
    if (!tex) return;
    const [view, l, t, r, b] = tex;
    const along = pts.map(([x, , z]) => x * n[1] - z * n[0]);
    const up = pts.map(([, y]) => y);
    const share = (v, list) => (v - Math.min(...list)) / (Math.max(...list) - Math.min(...list) || 1);
    out.push([round(shade), ...pts.map((p, i) => [...p, l + (r - l) * share(along[i], along), b - (b - t) * share(up[i], up), view])]);
  };
  const toward = (dx, dz) => [-dz / Math.hypot(dx, dz), dx / Math.hypot(dx, dz)];
  const made = {
    card({ view, side, at, along = 0, centre, base, scale: [sx, sy], pts }) {
      const n = SIDES[side];
      const flat = n[0] === 0;
      out.push([round(tone(n)), ...pts.map(([px, py]) => {
        const h = along + (px - centre) * sx;
        return [flat ? h : at, (base - py) * sy, flat ? at : h, px, py, view];
      })]);
    },
    gable(g) {
      const { x: [x0, x1], z: [z0, z1], eave, ridge, axis = "z", foot = 0, over = 4, roof } = g;
      /* worked out as if the ridge ran to the front, and turned where it runs across */
      const turn = axis === "x";
      const [u0, u1, w0, w1] = turn ? [z0, z1, x0, x1] : [x0, x1, z0, z1];
      const at = (u, y, w) => (turn ? [w, y, u] : [u, y, w]);
      const look = (nu, nw) => (turn ? [nw, nu] : [nu, nw]);
      const mid = (u0 + u1) / 2;
      const ends = turn ? [[g.left, w0, -1], [g.right, w1, 1]] : [[g.back, w0, -1], [g.front, w1, 1]];
      for (const [tex, w, way] of ends) face(tex, look(0, way), [at(u0, foot, w), at(u0, eave, w), at(mid, ridge, w), at(u1, eave, w), at(u1, foot, w)]);
      const walls = turn ? [[g.back, u0, -1], [g.front, u1, 1]] : [[g.left, u0, -1], [g.right, u1, 1]];
      for (const [tex, u, way] of walls) face(tex, look(way, 0), [at(u, eave, w0), at(u, eave, w1), at(u, foot, w1), at(u, foot, w0)]);
      for (const [u, way] of [[u0, -1], [u1, 1]]) {
        const [eu, low] = [u + way * over, eave - (over * 3) / 4];
        const n = look(way, 0);
        face(Array.isArray(roof?.[0]) ? roof[way < 0 ? 0 : 1] : roof, n, [at(mid, ridge, w0), at(mid, ridge, w1), at(eu, low, w1), at(eu, low, w0)], way > 0 ? SHADE.side : SHADE.back);
      }
    },
    lean({ inner, outer, z: [z0, z1], eave, top, wall, roof, front, back }) {
      const way = Math.sign(outer - inner);
      face(wall, [way, 0], [[outer, eave, z0], [outer, eave, z1], [outer, 0, z1], [outer, 0, z0]]);
      face(roof, [way, 0], [[inner, top, z0], [inner, top, z1], [outer + way * 4, eave - 3, z1], [outer + way * 4, eave - 3, z0]]);
      for (const [tex, z, n] of [[front, z1, 1], [back, z0, -1]]) face(tex, [0, n], [[inner, 0, z], [inner, top, z], [outer, eave, z], [outer, 0, z]]);
    },
    hip({ x: [x0, x1], z: [z0, z1], eave, ridge, inset: [ix, iz], over = 4, roof, top }) {
      const [a, b, c, d] = [x0 + ix, x1 - ix, z0 + iz, z1 - iz];
      const [l, r, k, f, low] = [x0 - over, x1 + over, z0 - over, z1 + over, eave - (over * ridge - over * eave) / Math.max(ix, iz, over, 1)];
      const slopes = [
        [[0, 1], [[a, ridge, d], [b, ridge, d], [r, low, f], [l, low, f]]],
        [[0, -1], [[b, ridge, c], [a, ridge, c], [l, low, k], [r, low, k]]],
        [[-1, 0], [[a, ridge, c], [a, ridge, d], [l, low, f], [l, low, k]]],
        [[1, 0], [[b, ridge, d], [b, ridge, c], [r, low, k], [r, low, f]]],
      ];
      slopes.forEach(([n, pts], i) => face(Array.isArray(roof?.[0]) ? roof[i] : roof, n, pts));
      if (top && b > a && d > c) {
        const [view, u0, v0, u1, v1] = top;
        out.push([1, [a, ridge, c, u0, v0, view], [b, ridge, c, u1, v0, view], [b, ridge, d, u1, v1, view], [a, ridge, d, u0, v1, view]]);
      }
    },
    ring({ plan, closed, foot = 0, eave, apex, walls, roof }) {
      const many = closed ? plan.length : plan.length - 1;
      const pick = (tex, i) => (Array.isArray(tex) && typeof tex[0] !== "string" ? tex[i % tex.length] : tex);
      for (let i = 0; i < many; i++) {
        const [[ax, az], [cx, cz]] = [plan[i], plan[(i + 1) % plan.length]];
        const n = toward(cx - ax, cz - az);
        face(pick(walls, i), n, [[ax, eave, az], [cx, eave, cz], [cx, foot, cz], [ax, foot, az]]);
        if (apex) face(pick(roof, i), n, [[ax, eave, az], apex, [cx, eave, cz]]);
      }
    },
    cross({ at: [x, z], y: [y0, y1], half, tex }) {
      face(tex, [0, 1], [[x - half, y1, z], [x + half, y1, z], [x + half, y0, z], [x - half, y0, z]]);
      face(tex, [1, 0], [[x, y1, z + half], [x, y1, z - half], [x, y0, z - half], [x, y0, z + half]]);
    },
  };
  for (const { part, ...rest } of m.parts) made[part](rest);

  const corners = out.flatMap(([, ...c]) => c);
  const span = (k) => [Math.min(...corners.map((c) => c[k])), Math.max(...corners.map((c) => c[k]))];
  const unit = span(1)[1];
  const [mx, mz] = [0, 2].map((k) => (span(k)[0] + span(k)[1]) / 2);
  return shaped(m, out.map(([shade, ...c]) => [shade, ...c.flatMap(([x, y, z, px, py, view]) => [(x - mx) / unit, y / unit, (z - mz) / unit, ...uv(view, [px, py])].map(round))]));
}

module.exports = { church };
