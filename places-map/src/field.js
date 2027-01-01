/* The open ground a herd may stand on, on a small grid: its pasture without the houses, streets, railways, water, woods and
   landmarks in it and, because a cow is a picture that stands up, without the places where she would cover a house behind her.
   For the pastures that are known it is worked out when the bundle is built (fields.js), from all that a town's own file has;
   for any other as the map runs, from what is known of every town from far off (sketch.js). */
import { YAW } from './constants.js';
import { drawn, wide } from './stature.js';
import { box, distLine, inPoly } from './util.js';

const CELL = 0.1;
/* `room` in a cell: 0 is no open ground, and above it how large a cow may be there, up to all of her size */
export const FULL = 16;
/* A cow as she is painted, for all of her size: half as wide, and how much of the ground behind her she covers */
const HALF = 1.4;
const TALL = 2.2;
/* how far cows keep from the edge of the land, a house, a street, a wood, the middle of a railway, and water */
const EDGE = 0.45;
const WALL = 0.14;
const VERGE = 0.05;
const LEAF = 0.08;
const TRACK = 1.75;
const BANK = 0.12;
/* A pasture that is off the land has its cows on the nearest open field, no further off than this: 1.6 km */
const REACH = 14.4;
/* and they have this much of it on each side of its middle */
const ROUND = 2.6;
/* the kinds of area (AREAS in scripts/build-places-towns.js) that no cow stands on, and those that are open fields */
const CLOSED = new Set([3, 6, 7, 8, 9, 10, 11, 12, 13, 16]);
const FIELDS = new Set([0, 1, 5, 14]);
const [PATH, STREAM] = [6, 7];

const [co, si] = [Math.cos(YAW), Math.sin(YAW)];
export const view = (x, y) => [x * co - y * si, x * si + y * co];
const meet = (a, b, pad) => a[0] < b[2] + pad && a[2] > b[0] - pad && a[1] < b[3] + pad && a[3] > b[1] - pad;

/* a house on the ground, as it is and as large and as far from its street as it is drawn from far off */
function footprints(h, i) {
  const at = (x, y, l, s) => [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => {
    const [c, n] = [Math.cos(h.an[i]), Math.sin(h.an[i])];
    return [x + (c * a * l - n * b * s) / 2, y + (n * a * l + c * b * s) / 2];
  });
  const real = at(h.x[i], h.y[i], h.long[i], h.short[i]);
  if (h.gap[i] < 0.75) return [real];
  const [l, s, back] = drawn(h.long[i], h.short[i], h.from[i] - h.an[i], h.off[i], h.road[i], 1, 1, []);
  return [real, at(h.x[i] + Math.cos(h.from[i]) * back, h.y[i] + Math.sin(h.from[i]) * back, l, s)];
}

/* what is in the way in this part of a town: `shut(x, y)`, and `size(x, y)`, how large a cow there may be drawn, 0 to 1 */
function ground(t, b, W, plan) {
  const near = (o, pad) => meet(o.box, b, pad);
  const boxed = (p) => ({ p, box: box(p) });
  const houses = [];
  const { homes } = plan;
  for (let i = 0; i < homes.n; i++) if (homes.x[i] > b[0] - 4 && homes.x[i] < b[2] + 4 && homes.y[i] > b[1] - 4 && homes.y[i] < b[3] + 4) houses.push(...footprints(homes, i).map(boxed));
  houses.push(...plan.shapes.filter((o) => near(o, 4)));
  const ways = plan.ways.filter((w) => w.kind !== PATH && near(w, 1)).map((w) => ({ ...w, off: wide(w.kind, 1) / 2 + (w.kind === STREAM ? BANK : VERGE) }));
  const areas = plan.areas.filter((a) => (CLOSED.has(a.kind) || a.kind >= 32) && near(a, 0));
  const woods = W.forest.map(boxed).filter((o) => near(o, 0));
  const rails = W.routes.map((r) => r.up.filter(([x, y]) => x > b[0] - 5 && x < b[2] + 5 && y > b[1] - 5 && y < b[3] + 5)).filter((p) => p.length > 1);
  /* the towns' sketches have no small streets and no single houses, only the ground that is built on */
  const { built } = plan;
  const lived = (x, y) => {
    const [i, j] = [Math.floor((x - built.x) / built.cell), Math.floor((y - built.y) / built.cell)];
    return i >= 0 && j >= 0 && i < built.across && j < built.down && !!built.at(j * built.across + i);
  };
  const grown = ({ p, box: o }, x, y) => x > o[0] - LEAF && x < o[2] + LEAF && y > o[1] - LEAF && y < o[3] + LEAF && (inPoly(x, y, p) || distLine(x, y, p, true) < LEAF);
  /* every point along the walls that she could cover, as it lies in the view: across, and down */
  const walls = [];
  for (const { p } of houses)
    p.forEach((q, i) => {
      const r = p[(i + 1) % p.length];
      const n = Math.ceil(Math.hypot(r[0] - q[0], r[1] - q[1]) / 0.12) || 1;
      for (let k = 0; k < n; k++) walls.push(view(q[0] + ((r[0] - q[0]) * k) / n, q[1] + ((r[1] - q[1]) * k) / n));
    });
  if (built)
    for (let x = b[0] - 2; x < b[2] + 2; x += built.cell / 2) for (let y = b[1] - 3; y < b[3] + 1; y += built.cell / 2) if (lived(x, y)) walls.push(view(x, y));
  /* a landmark is as high as a hill from far off, and at its real place from near */
  const marks = W.marks.filter((m) => m.t === t.slug);
  for (const { v, p } of marks) for (let x = -v.w; x <= v.w; x += 0.1) walls.push([v.X + x, v.Y], [view(...p)[0] + x * 0.4, view(...p)[1]]);
  return {
    shut: (x, y) => {
      const [X, Y] = view(x, y);
      return (
        !inPoly(x, y, t.poly) ||
        distLine(x, y, t.poly, true) < EDGE ||
        houses.some(({ p, box: o }) => x > o[0] - WALL && x < o[2] + WALL && y > o[1] - WALL && y < o[3] + WALL && (inPoly(x, y, p) || distLine(x, y, p, true) < WALL)) ||
        (!!built && lived(x, y)) ||
        ways.some((w) => x > w.box[0] - w.off && x < w.box[2] + w.off && y > w.box[1] - w.off && y < w.box[3] + w.off && distLine(x, y, w.p) < w.off) ||
        areas.some((a) => grown(a, x, y)) ||
        woods.some((a) => grown(a, x, y)) ||
        rails.some((p) => distLine(x, y, p) < TRACK) ||
        W.inWater(x, y, BANK) ||
        marks.some(({ v }) => Math.abs(v.X - X) < v.w + 0.5 && Y > v.Y - v.up * 1.02 && Y < v.Y + 0.6)
      );
    },
    size: (x, y) => {
      const [X, Y] = view(x, y);
      let most = 1;
      for (const [a, c] of walls) if (c < Y + 0.1 && Y - c < TALL && Math.abs(a - X) < HALF) most = Math.min(most, Math.max(Math.abs(a - X) / HALF, (Y - c) / TALL));
      return most;
    },
  };
}
/* the part of a town in this box that `inside(x, y)` is true of */
function part(t, b, W, plan, inside) {
  const { shut, size } = ground(t, b, W, plan);
  const [w, h] = [Math.ceil((b[2] - b[0]) / CELL), Math.ceil((b[3] - b[1]) / CELL)];
  const room = new Uint8Array(w * h);
  let open = 0;
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++) {
      const [x, y] = [b[0] + (i + 0.5) * CELL, b[1] + (j + 0.5) * CELL];
      if (!inside(x, y) || shut(x, y)) continue;
      room[j * w + i] = 1 + Math.floor(size(x, y) * (FULL - 1));
      open++;
    }
  return { town: t.slug, x: b[0], y: b[1], cell: CELL, w, h, room, open };
}

/* The field of a pasture (its outline in map units), or null when it is too far off the land. `plan(t)` is what is known of
   a town. `at` is the middle of a field that only stands for it */
export function fieldOf(ring, W, plan) {
  const b = box(ring);
  const on = W.towns.filter((t) => meet(t.box, b, 0)).map((t) => part(t, b, W, plan(t), (x, y) => inPoly(x, y, ring)));
  const best = on.sort((p, q) => q.open - p.open)[0];
  /* a fifth of a square unit is a hectare or two: less than that is no more than a corner of it */
  if (best && best.open * CELL * CELL > 0.6) return { ...best, at: null };
  /* the nearest open field: a place with this much of it all round */
  for (const r of [0.95, 0.7]) {
    let found = null;
    for (const t of W.towns) {
      if (!meet(t.box, b, REACH)) continue;
      const area = [Math.max(t.box[0], b[0] - REACH), Math.max(t.box[1], b[1] - REACH), Math.min(t.box[2], b[2] + REACH), Math.min(t.box[3], b[3] + REACH)];
      const { shut, size } = ground(t, area, W, plan(t));
      const fields = plan(t).areas.filter((a) => FIELDS.has(a.kind) && meet(a.box, area, 0));
      const free = (x, y) => fields.some((a) => x > a.box[0] && x < a.box[2] && y > a.box[1] && y < a.box[3] && inPoly(x, y, a.p)) && !shut(x, y);
      for (let y = area[1]; y < area[3]; y += 0.3)
        for (let x = area[0]; x < area[2]; x += 0.3) {
          const d = Math.max(0, distLine(x, y, ring, true));
          if (d > REACH || (found && d >= found.d) || !free(x, y) || size(x, y) < 0.8) continue;
          let all = true;
          for (let k = 0; k < 12 && all; k++) all = free(x + Math.cos(k * 0.5236) * r, y + Math.sin(k * 0.5236) * r) && (k % 2 || free(x + Math.cos(k * 0.5236) * r * 0.5, y + Math.sin(k * 0.5236) * r * 0.5));
          if (all) found = { t, d, at: [x, y], free };
        }
    }
    if (!found) continue;
    const { t, at, free } = found;
    return { ...part(t, [at[0] - ROUND, at[1] - ROUND, at[0] + ROUND, at[1] + ROUND], W, plan(t), free), at };
  }
  return null;
}
