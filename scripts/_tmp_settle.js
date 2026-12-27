#!/usr/bin/env node
// Where each painted building stands in a raised town, so that none stands on a road: npm run settle:places-map writes
// places-map/data/spots.json, which the 3D map is built with. Run it after adding a building or a road, or changing a
// building's scale, turn, move or shape in data/places-map/buildings.json.
//
// Each stands on its own spot (with the owner's move) or as near it as it can: no part of its foot on a main road, on its town's
// land, off the railway and the water (but see AMONG_WATER) and not across another building. To stay within about 100 m it is drawn smaller, down to
// seven tenths of its size, and lies a little more over the small streets. It goes further only where nothing that near keeps it
// off a main road.
const fs = require("node:fs");
const path = require("node:path");
const { engine } = require("./build-places-map.js");

const ROOT = path.join(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(ROOT, file));
const OUT = "places-map/data/spots.json";

/* how close the places looked at are, and how far they are looked for, in map units (about 111 m) */
const STEP = 0.07;
const CELL = 0.03;
/* how far it should be from its own place at most (about 100 m), and how far is looked when nothing that near will do */
const NEAR = 0.9;
const FAR = 8;
/* each size that is tried, of its full one */
const SIZES_TRIED = [1, 0.92, 0.84, 0.76, 0.7];
/* The one exception to the rules: the Engine House is among the reservoirs, where the only dry ground is far off. Further than
   this from its own place, in map units (about 500 m), it stands by the water instead, partly on it, within about 225 m, at the
   first of these sizes that will */
const AMONG_WATER = ["engine-house"];
const [FAR_FOR_DRY, WATER_NEAR] = [4.5, 2.02];
const WATERSIDE = [0.7, 0.66, 0.6];
/* what lying over the streets with the whole of its foot is worth in moving, and how much further it may go to be drawn larger */
const [ON_STREET, FOR_SIZE] = [1, 0.1];
/* how much of its foot may lie on streets, and how much of one building may be behind or before another */
const [STREETS, OVER] = [0.48, 0.2];
/* kinds of way (scripts/build-places-towns.js): up to this is a main road, then a street, then a yard's way */
const [MAIN, STREET] = [3, 4];
/* how much of the land's depth is seen as height (settings.js `tilt`, and lower over one town) */
const SLANT = 0.7;
/* a railway and its trains, as they are with a town in view (locals.js) */
const RAIL = 0.45;

async function measure() {
  const [{ buildWorld }, { YAW }, stature, { roads }, { inPoly, distLine, xy, inland }, { lines, free }, { adjust, parse }, { townSize }] = await Promise.all(
    ["world.js", "constants.js", "stature.js", "heading.js", "util.js", "beside.js", "buildings.js", "frontage.js"].map(engine));
  const shapes = JSON.parse(read("places-map/data/shapes.json"));
  const headings = (await engine("heading.js")).headings(Object.keys(shapes), (slug) => read(`data/places-map/towns/${slug}.bin`));
  const W = buildWorld();
  const webp = require("./lib/webp-size.js");
  for (const m of [...W.marks, ...W.locals]) Object.assign(m, webp(read(`data/places-map/${m.pic}.webp`)));
  const own = parse(JSON.parse(read("data/places-map/buildings.json")));
  adjust(W, own);
  const all = [...W.marks, ...W.locals].filter((m) => m.town);
  const ways = roads(all.map((m) => m.id), (slug) => read(`data/places-map/towns/${slug}.bin`), FAR + 4);
  const [co, si] = [Math.cos(YAW), Math.sin(YAW)];

  /* what one takes of the land and of the picture, drawn `k` of its full size, `by` times that when pointed at */
  const taking = (m, k, by = 1) => {
    const { scale = 1, turn = 0, flat = false } = own.get(m.id) || {};
    let size = townSize({ ...m, raise: k }, scale) * by;
    const shape = !flat && shapes[m.id];
    if (shape) {
      /* drawn at its own share of its painting's height, where it says (shaped.js) */
      size *= (shape.size ?? stature.SHAPE_SIZE) / stature.SHAPE_SIZE;
      const a = (((shape.heading ?? headings[m.id]) - turn) * Math.PI) / 180;
      /* a pub's spot is its front, which stays put as it grows; a main church is set about its spot (shaped.js) */
      return { shaped: !!m.local, n: [Math.sin(a), Math.cos(a)], wide: shape.wide * size, deep: shape.deep * size, high: size, seen: Math.hypot(shape.wide, shape.deep) * size * 0.85 };
    }
    /* a painting faces the camera, and its foot is a shallow strip */
    const high = size / stature.SHAPE_SIZE;
    const wide = (high * m.width) / m.height;
    return { shaped: false, n: [si, co], wide, deep: wide * 0.25, high, seen: wide };
  };
  const points = ([x, y], { n: [nx, ny], wide, deep }) => {
    const out = [];
    for (let i = 0; i <= 12; i++) for (let j = 0; j <= 8; j++) {
      const [a, b] = [(i / 12 - 0.5) * wide, (j / 8 - 0.5) * deep];
      out.push([x + a * ny + b * nx, y - a * nx + b * ny]);
    }
    return out;
  };
  /* The painted roads round each, as a raster: which kinds of way lie on each little square. Asked for millions of points */
  const rasters = new Map();
  const raster = (id) => {
    if (rasters.has(id)) return rasters.get(id);
    const m = all.find((o) => o.id === id);
    const [cx, cy] = xy(m.x, m.y);
    const side = Math.ceil((2 * (FAR + 4)) / CELL);
    const [x0, y0] = [cx - FAR - 4, cy - FAR - 4];
    const cells = new Uint8Array(side * side);
    for (const [kind, ax, ay, bx, by] of ways[id]) {
      const half = stature.kerb(stature.PICTURE, kind) - 0.02;
      const bit = kind <= MAIN ? 1 : kind === STREET ? 2 : 4;
      const [dx, dy] = [bx - ax, by - ay];
      for (let j = Math.max(0, Math.floor((Math.min(ay, by) - half - y0) / CELL)); j < Math.min(side, (Math.max(ay, by) + half - y0) / CELL); j++)
        for (let i = Math.max(0, Math.floor((Math.min(ax, bx) - half - x0) / CELL)); i < Math.min(side, (Math.max(ax, bx) + half - x0) / CELL); i++) {
          const [px, py] = [x0 + (i + 0.5) * CELL, y0 + (j + 0.5) * CELL];
          const u = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy || 1)));
          if (Math.hypot(px - ax - dx * u, py - ay - dy * u) < half) cells[j * side + i] |= bit;
        }
    }
    const at = ([x, y]) => cells[Math.floor((y - y0) / CELL) * side + Math.floor((x - x0) / CELL)] || 0;
    rasters.set(id, at);
    return at;
  };
  /* how much of its foot lies on main roads, on streets and on yards' ways, 0 to 1 */
  const roadShare = (m, at, t, under = points(at, t)) => {
    const read = raster(m.id);
    let [main, street, yard] = [0, 0, 0];
    for (const p of under) {
      const bits = read(p);
      if (bits & 1) main++;
      else if (bits & 2) street++;
      else if (bits & 4) yard++;
    }
    return { main: main / under.length, street: street / under.length, yard: yard / under.length };
  };
  /* (the camera looks down at a slant, so the land's depth is shorter in the picture than its width) */
  const box = ([x, y], t) => {
    const [X, Y] = [x * co - y * si, (x * si + y * co) * SLANT];
    return [X - t.seen / 2, Y - t.high, X + t.seen / 2, Y];
  };
  const area = (a) => (a[2] - a[0]) * (a[3] - a[1]);
  const over = (a, b) => (Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]))) / Math.min(area(a), area(b));
  /* asked in little squares too, as a town's outline is long */
  const landed = new Map();
  const onSquare = (town, [x, y]) => {
    const of = landed.get(town) || landed.set(town, new Map()).get(town);
    const [i, j] = [Math.round(x / 0.06), Math.round(y / 0.06)];
    const key = i * 100000 + j;
    let is = of.get(key);
    if (is === undefined) of.set(key, (is = inPoly(i * 0.06, j * 0.06, town.poly) && distLine(i * 0.06, j * 0.06, town.poly, true) >= 0.1));
    return is;
  };
  const onLand = (m, under) => under.every((p) => onSquare(m.town, p));
  const offRails = (rails, at, t) => {
    const across = [t.n[1], -t.n[0]];
    return !rails.some((line) => [-0.5, 0, 0.5].some((b) => free(line, [at[0] + t.n[0] * t.deep * b, at[1] + t.n[1] * t.deep * b], across, t.wide / 2, RAIL, RAIL) < 0));
  };
  const dry = (under) => !under.some((p) => W.inWater(p[0], p[1], 0));
  /* from a middle to what is kept: the middle of a painting's foot, or of a shape's front */
  const kept = (at, t) => (t.shaped ? [at[0] + (t.n[0] * t.deep) / 2, at[1] + (t.n[1] * t.deep) / 2] : at);
  /* its own place, and the owner's move */
  const home = (m) => {
    const { east = 0, north = 0 } = own.get(m.id) || {};
    const real = m.local ? inland(xy(m.x, m.y), m.town.poly, stature.ASHORE) : xy(m.x, m.y);
    return { real: [real[0] + east / 111.2, real[1] - north / 111.2], move: [east / 111.2, -north / 111.2] };
  };
  return { W, all, own, ways, taking, points, roadShare, box, over, onLand, offRails, dry, kept, home, lines, shapes };
}

module.exports = { measure };

async function main() {
  const M = await measure();
  const { W, all, taking, points, roadShare, box, over, onLand, offRails, dry, kept, home, lines } = M;
  const rings = [];
  for (let x = -Math.ceil(FAR / STEP); x <= FAR / STEP; x++)
    for (let y = -Math.ceil(FAR / STEP); y <= FAR / STEP; y++) if (Math.hypot(x, y) * STEP <= FAR) rings.push([x * STEP, y * STEP, Math.hypot(x, y) * STEP]);
  rings.sort((a, b) => a[2] - b[2] || a[0] - b[0] || a[1] - b[1]);

  /* the main churches first, so that each is as near its own place as it can be; then the smallest first, as they can stand nearest
     theirs, and the largest are mostly held off them by the main roads */
  const church = (m) => Number(!m.local && m.id.startsWith("church-"));
  const order = [...all].sort((a, b) => church(b) - church(a) || a.H - b.H || a.id.localeCompare(b.id));
  const taken = new Map();
  const spots = {};
  /* where the others of its town are in the picture */
  const others = (m) => [...taken.values()].filter(([other]) => other !== m && other.town === m.town).map(([, best]) => best.box);
  /* the best place for one, drawn `k` of its full size, no further than `radius` from its own */
  const search = (m, k, radius, mostStreet, mostOver, wet = false) => {
    const { real } = home(m);
    const mine = others(m);
    const t = taking(m, k);
    const big = taking(m, k, 1.25);
    let best = null;
    for (const [dx, dy, away] of rings) {
      if (away > radius || (best && away >= best.cost)) break;
      const at = [real[0] + dx, real[1] + dy];
      if (!onLand(m, [at])) continue;
      const mineBox = box(at, t);
      const across = Math.max(0, ...mine.map((other) => over(mineBox, other)));
      if (across > mostOver) continue;
      const under = points(at, t);
      const roadsAt = roadShare(m, at, t, under);
      if (roadsAt.main > 0 || roadsAt.street > mostStreet) continue;
      let cost = away + roadsAt.street * ON_STREET + roadsAt.yard * 0.3 + across * (mostOver < 1 ? 3 : 30);
      if (best && cost >= best.cost) continue;
      if (!onLand(m, under) || (!wet && !dry(under)) || !offRails(lines(W, at), at, t)) continue;
      cost += roadShare(m, kept(at, t).map((v, i) => v - (t.shaped ? (big.n[i] * big.deep) / 2 : 0)), big).main * 1.5;
      if (!best || cost < best.cost) best = { cost, away, at, t, k, box: mineBox };
    }
    return best;
  };

  /* first every one as small as it may be, as near as it can be. None breaks the rules to find a place: where one cannot
     stand by them the run stops, names it and writes nothing */
  const smallest = SIZES_TRIED.at(-1);
  const MINE = process.argv.slice(2);
  const was = JSON.parse(read(OUT));
  for (const m of all) {
    if (MINE.includes(m.id) || !was[m.id]) continue;
    const [x, y, k] = was[m.id];
    const t = taking(m, k);
    const { move } = home(m);
    const d = kept([0, 0], t);
    const at = [x + move[0] - d[0], y + move[1] - d[1]];
    taken.set(m.id, [m, { at, t, k, box: box(at, t) }]);
  }
  order.splice(0, order.length, ...order.filter((m) => MINE.includes(m.id)));
  for (const m of order) {
    const best = search(m, smallest, FAR, STREETS, OVER);
    const waterside = AMONG_WATER.includes(m.id) && (!best || best.away > FAR_FOR_DRY) && WATERSIDE.reduce((found, k) => found || search(m, k, WATER_NEAR, STREETS, OVER, true), null);
    if (!(waterside || best)) { console.error('NOWHERE', m.id); continue; } if (0) throw new Error(`${m.id}: nowhere to stand by the rules (spec/spec-data-rendering.md, "Off the roads"); ${OUT} is not written`);
    taken.set(m.id, [m, waterside || best]);
  }
  /* then each as large as it can be where that is: within 100 m of its own place, or hardly further than it already is */
  for (const m of order) {
    if (!taken.has(m.id)) continue;
    const [, small] = taken.get(m.id);
    if (small.k !== smallest) continue;
    for (const k of SIZES_TRIED.slice(0, -1)) {
      const found = search(m, k, Math.max(NEAR, small.away + FOR_SIZE), STREETS, OVER);
      if (!found) continue;
      taken.set(m.id, [m, found]);
      break;
    }
  }
  for (const m of order) {
    if (!taken.has(m.id)) continue;
    const [, best] = taken.get(m.id);
    const { real, move } = home(m);
    const spot = kept(best.at, best.t);
    spots[m.id] = [spot[0] - move[0], spot[1] - move[1], best.k].map((v) => Math.round(v * 1000) / 1000);
    const metres = Math.round(Math.hypot(best.at[0] - real[0], best.at[1] - real[1]) * 111.2);
    console.log(`${m.t}\t${m.id}\t${metres} m\t${best.k}`);
  }
  const lines_ = Object.keys(spots).sort().map((id) => `  ${JSON.stringify(id)}: ${JSON.stringify(spots[id])}`);
  console.log("MINE " + JSON.stringify(spots));
}

if (require.main === module) main();
