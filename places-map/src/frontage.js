/* How much of the land a building takes as it is drawn on its raised town. Where each stands is worked out ahead, by
   scripts/settle-places-map.js, and kept in places-map/data/spots.json. */
import { lines } from './beside.js';
import { SHAPE_SIZE, TOWN_POP, fullSize, landmark, measuredSize, kerb, towerHeight } from './stature.js';
import { CAR, YAW } from './constants.js';
import { distLine, inPoly } from './util.js';
/* how large its shape is with its town in view, for one of its own height */
export const townSize = (m, scale) => m.H * measuredSize(m, landmark(1, 0.4, 1, 1, m.small) * fullSize(m, 1, 1), 1, scale) * scale * TOWN_POP * SHAPE_SIZE;
/* The model centre is behind its street-facing edge, which follows the drawn width of the road.
   scale is the actual map-unit scale of the shape (not its painting), including its horizontal spring.
   This mirrors shaped.js's centered box, so the frontage stays at the kerb even while the model bounces. */
export function roadPosition(m, scale, ppu) {
  const shape = !m.flat && m.outline?.shape;
  if (!m.roadAnchor || !shape) return null;
  const { at, kind } = m.roadAnchor;
  const turn = (((shape.heading ?? 0) - (m.spin || 0)) * Math.PI) / 180;
  const depth = shape.deep * Math.max(0, scale) / 2;
  const back = kerb(ppu, kind) + depth;
  return [at[0] - Math.sin(turn) * back, at[1] - Math.cos(turn) * back];
}
/* The overview footprint used by the plot, visibility and placement calculations uses the same street anchor.
   TOWN_PPU is the town view on a phone, where the widest streets are drawn. */
const anchoredTown = (m, at, size) => roadPosition(m, size, TOWN_PPU) || at;

/* pixels to a map unit on a phone with a town in view; and how many times nearer than that a building stands on its spot */
export const TOWN_PPU = 8.5;
export const CLOSE_AT = 12;
/* how tall its shape is, or its painting's as much of one, with its town in view: what its foot goes by, and what map.js draws it as */
const townTall = (m) => (townSize(m, m.scale ?? 1) * ((!m.flat && m.outline.shape?.size) || SHAPE_SIZE)) / SHAPE_SIZE;
/* and `z` times nearer than that, as a share of it */
export const grown = (m, z) => m.fixedRealWidth && !m.flat && m.outline?.shape ? 1 : (landmark(z, 0.4, 1, m.life, m.small) / landmark(1, 0.4, 1, 1, m.small)) * (fullSize(m, z, 1) / fullSize(m, 1, 1));
export const tallAt = (m, z) => m.k === 'tower'
  ? m.H * measuredSize(m, 1, TOWN_PPU * z) * (m.scale ?? 1) * TOWN_POP * (m.outline.shape?.size ?? SHAPE_SIZE)
  : townTall(m) * grown(m, z);

/* A building is not drawn about its middle but about a point of its foot by its road (`hold`, scripts/settle-places-map.js), which
   so stays where it is as it grows with the zoom: `by`, how far the middle goes from it for each unit of its height, and `at`, the
   height at which its middle is on its spot. Its road is painted wider the further off it is seen from, so it also steps back from
   each of `push` ([x, y, kind of road]) by as much as that road's kerb grows. How far its middle is from its spot, drawn `tall` with
   `ppu` pixels to a map unit */
export function held(hold, tall, ppu) {
  const off = hold.by.map((v) => v * (tall - hold.at));
  for (const [x, y, kind] of hold.push || []) {
    const wider = kerb(ppu, kind) - kerb(TOWN_PPU * CLOSE_AT, kind);
    off[0] += x * wider;
    off[1] += y * wider;
  }
  return off;
}
/* where the middle of `m` is drawn, `z` times nearer than the town view, with its spot at `at` */
export function middle(m, at, z = 1) {
  if (m.roadAnchor) return roadPosition(m, tallAt(m, z), TOWN_PPU * z) || at;
  if (!m.hold) return at;
  const off = held(m.hold, tallAt(m, z), TOWN_PPU * z);
  return [at[0] + off[0], at[1] + off[1]];
}

/* how far before a building, towards whoever looks, a house and a tree are low enough to hide nothing of it worth seeing, in
   map units; and how deep a flat painting's foot is */
export const BEFORE = { house: 0.12, tree: 0.25 };
/* What stands directly before one and would cover it is cleared however small the building is drawn: a house and a tree are as tall
   then as before, so how far in front they still cover it does not shrink with it. `far`: how far in front of its foot, beyond their
   own half `half`, the camera still sees one of them over it */
export const COVER = { house: { far: 0.12, half: 0.05 }, large: { far: 0.2, half: 0.02 }, tree: { far: 0.25, half: 0.08 } };
const STRIP = 0.2;
/* of a shape's footprint, how much is filled: its walls stand in from the box round it */
const FILLED = 0.7;
/* What would hide `m` or stand in it with its town raised, its spot at `at`: (x, y, before) is how large it has to be drawn, as a
   share of its size at rest, for a thing to be under its foot, or within `before` in front of it (that strip is as much smaller
   as it is), or, with its `cover` (COVER), straight in front of it and near enough to be seen over it. More than 1: it never is.
   One that grows about a point of its foot (`hold`) is measured from there */
export function reach(m, at) {
  const [co, si] = [Math.cos(YAW), Math.sin(YAW)];
  /* (its shape and its painting's size, as buildings.js `adjust` notes them: this is read while the shapes are still being made) */
  const shape = !m.flat && m.outline?.shape;
  const size = townSize(m, m.scale ?? 1) * (shape ? (shape.size ?? SHAPE_SIZE) / SHAPE_SIZE : 1 / SHAPE_SIZE);
  at = anchoredTown(m, at, size);
  const picture = m.outline?.picture || [1, 1];
  const turn = shape ? (((shape.heading ?? 0) - (m.spin || 0)) * Math.PI) / 180 : 0;
  const [nx, ny] = shape ? m.front?.n || [Math.sin(turn), Math.cos(turn)] : [si, co];
  const wide = shape ? shape.wide * size * FILLED : (size * picture[0]) / picture[1];
  const deep = shape ? shape.deep * size * FILLED : STRIP;
  /* across the picture and down it: how far its foot reaches */
  const [across, down] = [(Math.abs(nx * si + ny * co) * wide + Math.abs(nx * co - ny * si) * deep) / 2, (Math.abs(nx * co - ny * si) * wide + Math.abs(nx * si + ny * co) * deep) / 2];
  /* the whole of its width, a shape's walls and all */
  const face = shape ? across / FILLED : across;
  /* the point that it grows about, and from there to its middle at its size at rest */
  const hold = m.k !== 'station' && m.hold;
  const c = hold ? hold.by.map((v) => v * townTall(m)) : [0, 0];
  const off = hold ? held(hold, townTall(m), TOWN_PPU) : c;
  const from = [at[0] + off[0] - c[0], at[1] + off[1] - c[1]];
  const [cSide, cFront] = [c[0] * ny - c[1] * nx, c[0] * nx + c[1] * ny];
  const [cRight, cNearer] = [c[0] * co - c[1] * si, c[0] * si + c[1] * co];
  /* the least share of its size at which `v` is as far as something that reaches from `middle - half` to `middle + half` of it */
  const to = (v, middle, half) => {
    const edge = v > 0 ? middle + half : middle - half;
    return v === 0 ? 0 : v * edge > 0 ? v / edge : Infinity;
  };
  return (x, y, before = 0, cover) => {
    const [dx, dy] = [x - from[0], y - from[1]];
    const under = Math.max(to(dx * ny - dy * nx, cSide, wide / 2), to(dx * nx + dy * ny, cFront, deep / 2));
    const [right, nearer] = [dx * co - dy * si, dx * si + dy * co];
    if (nearer < Math.min(0, cNearer)) return under;
    /* behind the point that it grows about, only as far back as its foot goes */
    const inStrip = Math.max(to(right, cRight, across), to(nearer, cNearer, down + (nearer > 0 ? before : 0)));
    const past = (v, by) => Math.sign(v) * Math.max(0, Math.abs(v) - by);
    const covering = cover && nearer >= 0 ? Math.max(to(past(right, cover.half), cRight, face), nearer > cover.half + cover.far ? to(nearer - cover.half - cover.far, cNearer, down) : 0) : Infinity;
    return Math.min(under, inStrip, covering);
  };
}
/* the same as large as it is at rest: true of a thing that is in the way of it then */
export function screens(m, at) {
  const needs = reach(m, at);
  return (x, y, before, cover) => needs(x, y, before, cover) <= 1;
}

/* how much of its width a railway has, and its trains, with a town in view (stature.js `line`, `train`), and so how far from the middle
   of a line their outer side is */
const SHOWN = 0.45;
export const RAILS = (CAR.lane + (CAR.W / 2) * CAR.K) * SHOWN;
/* and how far from the middle of a line a platform beside it reaches, with a town in view (rails.js `platforms`: 0.62 wide, 1.72 out): a
   station's building stands beyond that */
export const PLATFORM_EDGE = (1.72 + 0.31) * SHOWN;
/* and how far in from the edge of its town's land all of a building's foot stays */
export const ASHORE_FOOT = 0.05;
const ALONG = 16;

const painted = (m, scale) => (townSize(m, scale) / SHAPE_SIZE) * ((m.outline.picture?.[0] || 1) / (m.outline.picture?.[1] || 1));

/* the outline of the land under it where it is drawn at `at`, as places along the sides: its shape's box, or the foot of its painting */
export function footprint(m, at) {
  const shape = !m.flat && m.outline.shape;
  const size = (townSize(m, m.scale ?? 1) * (shape?.size ?? SHAPE_SIZE)) / SHAPE_SIZE;
  at = anchoredTown(m, at, size);
  const turn = shape ? (((shape.heading ?? 0) - (m.spin || 0)) * Math.PI) / 180 : YAW;
  const [nx, ny] = shape ? m.front?.n || [Math.sin(turn), Math.cos(turn)] : [Math.sin(YAW), Math.cos(YAW)];
  const turnPoint = ([a, b]) => [at[0] + a * ny + b * nx, at[1] - a * nx + b * ny];
  /* An opt-in surveyed outline is more accurate than the enclosing rectangle
     for a curved parade. Sample all its walls in boundary order, retaining
     re-entrant corners and each real bend. All other shapes keep their old box. */
  if (shape?.footprint?.length >= 3) {
    const path = shape.footprint.map(([a, b]) => [a * size, b * size]);
    return path.flatMap((a, i) => {
      const b = path[(i + 1) % path.length];
      const n = Math.max(1, Math.ceil(Math.hypot(b[0]-a[0], b[1]-a[1]) / 0.025));
      return Array.from({ length: n }, (_, j) => turnPoint([a[0] + (b[0]-a[0])*j/n, a[1] + (b[1]-a[1])*j/n]));
    });
  }
  const wide = shape ? shape.wide * size : painted(m, m.scale ?? 1);
  const deep = shape ? shape.deep * size : STRIP;
  return Array.from({ length: ALONG + 1 }, (_, i) => i / ALONG - 0.5)
    .flatMap((k) => [[k * wide, -deep / 2], [k * wide, deep / 2], [-wide / 2, k * deep], [wide / 2, k * deep]])
    .map(([a, b]) => [at[0] + a * ny + b * nx, at[1] - a * nx + b * ny]);
}
/* Is the foot of `m`, put on `at`, clear of the rails and their trains, and all on its town's land? A station's own stands along its line */
export function fits(W, m, at, near) {
  const pts = footprint(m, at);
  if (m.roadAnchor) {
    const shape = !m.flat && m.outline?.shape;
    const size = (townSize(m, m.scale ?? 1) * (shape?.size ?? SHAPE_SIZE)) / SHAPE_SIZE;
    at = anchoredTown(m, at, size);
  }
  near ??= m.along ? [] : lines(W, at);
  /* what is further from `at` than any of its foot need not be asked about for each place of the foot */
  const reach = Math.max(...pts.map((p) => Math.hypot(p[0] - at[0], p[1] - at[1])));
  const inland = inPoly(...at, m.town.poly) && distLine(...at, m.town.poly, true) >= reach + ASHORE_FOOT;
  const land = inland || pts.every(([x, y]) => inPoly(x, y, m.town.poly) && distLine(x, y, m.town.poly, true) >= ASHORE_FOOT);
  const from = (p, x, y) => {
    const on = Math.max(0, Math.min(p.long, (x - p.x) * p.u + (y - p.y) * p.v));
    return Math.hypot(x - p.x - p.u * on, y - p.y - p.v * on);
  };
  const rails = !!m.along || near.every((line) => line.pieces.every((p) => from(p, ...at) >= reach + RAILS || pts.every(([x, y]) => from(p, x, y) >= RAILS)));
  return { land, rails };
}

/* how much of a painted building's picture is to be seen past all the nearer ones together, at the least */
export const SHOWS = 0.33;
/* over a town at rest the camera looks down at 44 degrees (map.js TOWN_TILT): how much of the land's depth is seen as height, of a
   shape's height (its box is 0.85 of it: shaped.js `shapeBox`), and of a painting's, whose card leans towards the camera */
const SLANT = 0.7;
const [RISE, CARD] = [0.55, 0.9];
const SAMPLES = 24;

/* roughly what `m`, standing at `at`, takes of the picture of its town at rest: the outline of its shape's box, or of its painting,
   as places across and down, and how far down its front is at each place across, as the one further down there is in front */
export function pictured(m, at) {
  const [co, si] = [Math.cos(YAW), Math.sin(YAW)];
  const onto = ([x, y]) => [x * co - y * si, (x * si + y * co) * SLANT];
  const shape = !m.flat && m.outline.shape;
  const size = (townSize(m, m.scale ?? 1) * (shape?.size ?? SHAPE_SIZE)) / SHAPE_SIZE;
  at = anchoredTown(m, at, size);
  const [X, Y] = onto(at);
  let ground, high;
  if (shape) {
    const turn = (((shape.heading ?? 0) - (m.spin || 0)) * Math.PI) / 180;
    const [nx, ny] = m.front?.n || [Math.sin(turn), Math.cos(turn)];
    const [w, d] = [(shape.wide * size) / 2, (shape.deep * size) / 2];
    ground = [[-w, -d], [w, -d], [w, d], [-w, d]].map(([a, b]) => onto([at[0] + a * ny + b * nx, at[1] - a * nx + b * ny]));
    high = size * RISE * towerHeight(m, TOWN_PPU);
  } else {
    const w = painted(m, m.scale ?? 1) / 2;
    ground = [[X - w, Y], [X + w, Y]];
    high = (size / SHAPE_SIZE) * CARD;
  }
  /* the hull of its foot and of the same as far up as it is tall */
  const points = [...ground, ...ground.map(([x, y]) => [x, y - high])].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const turns = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const chain = (list) => list.reduce((out, p) => {
    while (out.length > 1 && turns(out[out.length - 2], out[out.length - 1], p) <= 0) out.pop();
    out.push(p);
    return out;
  }, []).slice(0, -1);
  /* how far down the picture the front of its foot is, straight under a place across */
  const front = (x) => ground.reduce((most, [ax, ay], i) => {
    const [bx, by] = ground[(i + 1) % ground.length];
    return (ax - x) * (bx - x) > 0 ? most : Math.max(most, ax === bx ? Math.max(ay, by) : ay + ((by - ay) * (x - ax)) / (bx - ax));
  }, -Infinity);
  return { hull: [...chain(points), ...chain([...points].reverse())], front };
}

/* how much of `back` (from `pictured`) is to be seen past those of `others` that are nearer, all of them together: 0 to 1 */
export function shows(back, others) {
  const xs = back.hull.map((p) => p[0]), ys = back.hull.map((p) => p[1]);
  const [left, top] = [Math.min(...xs), Math.min(...ys)];
  const [wide, high] = [Math.max(...xs) - left, Math.max(...ys) - top];
  let own = 0, seen = 0;
  for (let i = 0; i < SAMPLES; i++) for (let j = 0; j < SAMPLES; j++) {
    const [x, y] = [left + ((i + 0.5) / SAMPLES) * wide, top + ((j + 0.5) / SAMPLES) * high];
    if (!inPoly(x, y, back.hull)) continue;
    own++;
    if (!others.some((other) => inPoly(x, y, other.hull) && other.front(x) > back.front(x))) seen++;
  }
  return own ? seen / own : 0;
}
