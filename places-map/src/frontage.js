/* How much of the land a building takes as it is drawn on its raised town. Where each stands is worked out ahead, by
   scripts/settle-places-map.js, and kept in places-map/data/spots.json. */
import { lines } from './beside.js';
import { SHAPE_SIZE, TOWN_POP, fullSize, landmark, measuredSize, kerb } from './stature.js';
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
   8.5 is the road paint at the town view on a phone, the widest streets are drawn. */
const anchoredTown = (m, at, size) => roadPosition(m, size, 8.5) || at;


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
/* What would hide `m` or stand in it with its town raised, standing at `at`: (x, y, before) is how large it has to be drawn, as a
   share of its size at rest, for a thing to be under its foot, or within `before` in front of it (that strip is as much smaller
   as it is), or, with its `cover` (COVER), straight in front of it and near enough to be seen over it. More than 1: it never is */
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
  return (x, y, before = 0, cover) => {
    const [dx, dy] = [x - at[0], y - at[1]];
    const under = Math.max(Math.abs(dx * ny - dy * nx) / (wide / 2), Math.abs(dx * nx + dy * ny) / (deep / 2));
    const [right, nearer] = [dx * co - dy * si, dx * si + dy * co];
    if (nearer < 0) return under;
    const inStrip = Math.max(Math.abs(right) / across, nearer / (down + before));
    const covering = cover ? Math.max(0, (Math.abs(right) - cover.half) / face, (nearer - cover.half - cover.far) / down) : Infinity;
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
    high = size * RISE;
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
