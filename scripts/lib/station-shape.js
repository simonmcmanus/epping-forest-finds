"use strict";
// The shape of a station's building from its front, side and back pictures (scripts/pub-shapes.json, an entry with "kind": "station"),
// as faces for the 3D map, like those of pub-shape.js. Station buildings are too unlike each other for one plan, so each is a list of
// `parts`, boxes that may have a roof, and every face is painted with what the picture from that side shows there.

const round = (v) => Math.round(v * 10000) / 10000;
const SHADE = { front: 1, side: 0.86, back: 0.92, top: 0.8 };
const mix = (a, b, k) => a + (b - a) * k;
/* `m.side.wall`: the columns of the side picture from the back of the building to its front; `m.side.flip`: true where that picture is of
   the right end, with the front on its left. A part:
     x [left, right] on the front picture, eave (the row of its top), z [two columns of the side picture] for how deep it is
     from: the row its walls start at, where that is not the ground
     ridge (a row), rx [left, right] on the front picture, rz [two columns of the side picture]: a roof up to that rectangle
     round: how much is cut off each corner, in pixels, for a rounded one
     patch [left, top, right, bottom] on the front picture: what a flat top, and the slopes of a front gable (gable: true), are painted with
     roofPatch {view, box}: an optional dedicated source roof texture for sloping and flat roof faces; unchanged legacy UVs otherwise
     back [left, right] on the back picture, where that is not the mirror of x
     skin "front": painted all round from the front picture (a chimney)
     open: faces left out ("front", "back", "left", "right", "top") */
function station(m, views, atlas) {
  const [front, side, back] = [views.front.box, views.side.box, views.back.box];
  const unit = front[3] - front[1];
  const centre = (front[0] + front[2]) / 2;
  const behind = (back[0] + back[2]) / 2;
  const deepest = (m.side.wall[0] + m.side.wall[1]) / 2;
  const way = m.side.flip ? -1 : 1;
  const uv = (view, px, py) => {
    const { box, at, scale } = views[view];
    const within = (v, a, b) => Math.max(a, Math.min(b, v));
    return [(at[0] + (within(px, box[0], box[2]) - box[0]) * scale) / atlas[0], (at[1] + (within(py, box[1], box[3]) - box[1]) * scale) / atlas[1]];
  };
  const out = [];
  for (const part of m.parts) {
    const [x0, x1] = part.x.map((px) => px - centre);
    const Z = (cols) => cols.map((c) => (c - deepest) * way).sort((a, b) => a - b);
    const [z0, z1] = Z(part.z);
    const high = front[3] - part.eave;
    const low = part.from === undefined ? 0 : front[3] - part.from;
    const open = new Set(part.open);
    const patch = part.patch || [part.x[0], part.eave, part.x[1], part.eave + 4];
    /* where a point of the building is on the picture that sees it from `view` */
    const on = {
      front: (x, y) => uv("front", x + centre, front[3] - y),
      back: (x, y) => {
        const [left, right] = part.back || [behind - (part.x[1] - centre), behind - (part.x[0] - centre)];
        return uv("back", mix(right, left, (x - x0) / (x1 - x0 || 1)), back[3] - y);
      },
      side: (x, y, z) => uv("side", z * way + deepest, side[3] - y),
    };
    const add = (view, tone, corners, tex = (x, y, z) => on[part.faceSkins?.[view] || (part.skin === "front" ? "front" : view)](part.skin === "front" && view === "side" ? x0 + ((z - z0) / (z1 - z0 || 1)) * (x1 - x0) : x, y, z)) =>
      out.push([tone, ...corners.flatMap(([x, y, z]) => [x / unit, y / unit, z / unit, ...tex(x, y, z)].map(round))]);
    /* a flat top, painted with its patch stretched over the box round it */
    const roofTexture = (corners, tone, view = "front") => {
      const { view: from = "front", box: crop } = part.roofPatch || {};
      if (!crop || (view === "front" && part.roofPatch.keepFront) || (view === "back" && part.roofPatch.keepBack) || (view === "side" && part.roofPatch.keepSide)) return false;
      const xs = corners.map((p) => p[0]), zs = corners.map((p) => p[2]), ys = corners.map((p) => p[1]);
      const map = (v, a, b, lo, hi) => mix(lo, hi, (v - a) / (b - a || 1));
      const x0 = Math.min(...xs), x1 = Math.max(...xs), z0 = Math.min(...zs), z1 = Math.max(...zs), y0 = Math.min(...ys), y1 = Math.max(...ys);
      add(view, tone, corners, (x, y, z) => uv(from,
        x1 - x0 > 0.01 ? map(x, x0, x1, crop[0], crop[2]) : map(z, z0, z1, crop[0], crop[2]),
        z1 - z0 > 0.01 && x1 - x0 > 0.01 ? map(z, z0, z1, crop[1], crop[3]) : map(y, y0, y1, crop[1], crop[3])));
      return true;
    };
    const lid = (corners, y) => {
      if (roofTexture(corners.map(([x,z]) => [x,y,z]), SHADE.top)) return;
      const [xs, zs] = [corners.map((c) => c[0]), corners.map((c) => c[1])];
      const along = (v, list, a, b) => mix(a, b, (v - Math.min(...list)) / (Math.max(...list) - Math.min(...list) || 1));
      add("front", SHADE.top, corners.map(([x, z]) => [x, y, z]), (x, _, z) => uv("front", along(x, xs, patch[0], patch[2]), along(z, zs, patch[1], patch[3])));
    };
    const rectangle = (l, r, a, b) => [[l, a], [r, a], [r, b], [l, b]];
    const cut = Math.min(part.round || 0, (x1 - x0) / 2, (z1 - z0) / 2);
    const wall = (view, tone, [ax, az], [bx, bz], name) => {
      if (high > low && !open.has(name)) add(view, tone, [[ax, high, az], [bx, high, bz], [bx, low, bz], [ax, low, az]]);
    };
    wall("front", SHADE.front, [x0 + cut, z1], [x1 - cut, z1], "front");
    wall("back", SHADE.back, [x1 - cut, z0], [x0 + cut, z0], "back");
    wall("side", SHADE.side, [x0, z0 + cut], [x0, z1 - cut], "left");
    wall("side", SHADE.side, [x1, z1 - cut], [x1, z0 + cut], "right");
    if (cut) {
      wall("front", SHADE.side, [x0, z1 - cut], [x0 + cut, z1], "left");
      wall("front", SHADE.side, [x1 - cut, z1], [x1, z1 - cut], "right");
      wall("back", SHADE.side, [x0 + cut, z0], [x0, z0 + cut], "left");
      wall("back", SHADE.side, [x1, z0 + cut], [x1 - cut, z0], "right");
    }
    if (part.ridge === undefined) {
      /* its corners cut as its walls are */
      const corners = [[x0 + cut, z0], [x1 - cut, z0], [x1, z0 + cut], [x1, z1 - cut], [x1 - cut, z1], [x0 + cut, z1], [x0, z1 - cut], [x0, z0 + cut]];
      if (!open.has("top")) lid(cut ? corners : rectangle(x0, x1, z0, z1), high);
      continue;
    }
    const top = front[3] - part.ridge;
    const inset = Math.min((x1 - x0) / 2, (z1 - z0) / 2);
    const [l, r] = part.rx ? part.rx.map((px) => px - centre) : [x0 + inset, x1 - inset];
    const [a, b] = part.rz ? Z(part.rz) : [(z0 + z1) / 2, (z0 + z1) / 2];
    const frontRoof = [[x0, high, z1], [x1, high, z1], [r, top, b], [l, top, b]];
    if (!roofTexture(frontRoof, SHADE.front, "front")) add("front", SHADE.front, frontRoof);
    const backRoof = [[x1, high, z0], [x0, high, z0], [l, top, a], [r, top, a]];
    if (!roofTexture(backRoof, SHADE.back, "back")) add("back", SHADE.back, backRoof);
    for (const [x, ridge, from, to] of [[x0, l, z0, z1], [x1, r, z1, z0]]) {
      const corners = [[x, high, from], [x, high, to], [ridge, top, to > from ? b : a], [ridge, top, to > from ? a : b]];
      /* the slopes of a gable that faces the front are seen from the side over another roof: plain tiles */
      if (roofTexture(corners, SHADE.side, "side")) continue;
      if (part.gable) add("front", SHADE.side, corners, (cx, y) => uv("front", cx === x ? patch[0] : patch[2], y === high ? patch[3] : patch[1]));
      else add("side", SHADE.side, corners);
    }
    if (r > l && b > a) lid(rectangle(l, r, a, b), top);
  }
  const all = out.flatMap((f) => Array.from({ length: (f.length - 1) / 5 }, (_, i) => f.slice(1 + i * 5, 4 + i * 5)));
  const reach = (k) => round(Math.max(...all.map((q) => Math.abs(q[k]))));
  return { ...(m.heading === undefined ? {} : { heading: m.heading }), size: 1, wide: reach(0) * 2, high: reach(1), deep: reach(2) * 2, faces: out };
}

// The existing elevations remain the textures. At surveyed sites give the
// illustrated model the mapped long/short axis and close physical proportions,
// without stretching or replacing the picture atlas. Roof heights remain an
// explicitly illustrative estimate, not a measured elevation.
function fittedStation(shape, site) {
  if (!site) return shape;
  const depth = site.depthMetres / site.widthMetres * shape.wide;
  const high = site.illustrativeHeightMetres / site.widthMetres * shape.wide;
  const normal = Math.max(1, high), dy = high / shape.high / normal, dz = depth / shape.deep / normal;
  const f = shape.faces.map(([shade, ...corners]) => [shade, ...corners.map((v, i) => i % 5 === 0 ? round(v / normal) : i % 5 === 1 ? round(v * dy) : i % 5 === 2 ? round(v * dz) : v)]);
  return {...shape, heading:site.heading, wide:round(shape.wide/normal), high:round(high/normal), deep:round(depth/normal), faces:f};
}

module.exports = { station, fittedStation };
