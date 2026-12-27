#!/usr/bin/env node
// Where each painted building stands in a raised town: npm run settle:places-map writes places-map/data/spots.json, which the
// 3D map is built with. Run it after adding a building or a road, or changing a building's scale, turn, move or shape in
// data/places-map/buildings.json.
//
// Each stands on its real place (with the owner's move). The one thing that moves it: where that is on the carriageway as a
// phone paints it with its town in view, it steps sideways off it, on the same side of the road as the place is, by as little
// as it takes and never more than 60 m. Real position first, size second: it is drawn at its full size, and only one that
// would be badly hidden by a neighbour, or hide one, is drawn smaller.
const fs = require("node:fs");
const path = require("node:path");
const { engine } = require("./build-places-map.js");

const ROOT = path.join(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(ROOT, file));
const OUT = "places-map/data/spots.json";

const METRE = 1 / 111.2;
/* pixels of the screen to a map unit on a phone with a town in view, or a little more than the widest paint of its roads needs */
const TOWN_PPU = 8.5;
/* how much clear of the paint its middle is, in map units */
const CLEAR = 3 * METRE;
/* the roads with a carriageway: motorway to residential (scripts/build-places-towns.js) */
const ROAD = 4;
/* how much of one may be hidden behind a nearer one before that nearer one is drawn smaller, and the sizes then tried */
const OVER = 0.75;
const SMALLER = [0.9, 0.8, 0.75];
/* and further for a church that another stands under: a main one is still larger than any pub */
const CHURCH = [0.65, 0.55, 0.5];
const BURIED = 0.5;
/* how much of the land's depth is seen as height (settings.js `tilt`, and lower over one town) */
const SLANT = 0.7;

/* how far a place is from a stretch of road, and which side of it it is on */
function off([x, y], [, ax, ay, bx, by]) {
  const [dx, dy] = [bx - ax, by - ay];
  const u = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(x - ax - dx * u, y - ay - dy * u);
}
const side = ([x, y], [, ax, ay, bx, by]) => Math.sign((bx - ax) * (y - ay) - (by - ay) * (x - ax));
/* does the step from `a` to `b` go over this stretch of road? */
const crosses = (a, b, road) => {
  const step = [0, ...a, ...b];
  return side(a, road) * side(b, road) < 0 && side([road[1], road[2]], step) * side([road[3], road[4]], step) <= 0;
};

/* `at`, or the nearest place beside the roads that it stands on, without going over one; where every such place is on a road too,
   as between the arms of a fork, the nearest one that is off them all */
function beside(at, roads, half, furthest) {
  const inRoad = (p) => roads.some((road) => off(p, road) < half(road[0]));
  if (!inRoad(at)) return at;
  for (const sameSide of [true, false])
    for (let r = METRE; r <= furthest; r += METRE)
      for (let i = 0; i < 180; i++) {
        const turn = (i / 180) * 2 * Math.PI;
        const q = [at[0] + Math.cos(turn) * r, at[1] + Math.sin(turn) * r];
        if (!inRoad(q) && !(sameSide && roads.some((road) => off(at, road) > METRE && crosses(at, q, road)))) return q;
      }
  throw new Error(`nowhere off the road within ${Math.round(furthest / METRE)} m of ${at}`);
}

async function main() {
  const [{ buildWorld }, { YAW }, stature, { roads, headings }, { xy }, { adjust, parse, STEP }, { townSize, screens }] = await Promise.all(
    ["world.js", "constants.js", "stature.js", "heading.js", "util.js", "buildings.js", "frontage.js"].map(engine));
  const shapes = JSON.parse(read("places-map/data/shapes.json"));
  const town = (slug) => read(`data/places-map/towns/${slug}.bin`);
  const facing = headings(Object.keys(shapes), town);
  const W = buildWorld();
  const webp = require("./lib/webp-size.js");
  for (const m of [...W.marks, ...W.locals]) Object.assign(m, webp(read(`data/places-map/${m.pic}.webp`)));
  const own = parse(JSON.parse(read("data/places-map/buildings.json")));
  adjust(W, own);
  const all = [...W.marks, ...W.locals].filter((m) => m.town).sort((a, b) => a.id.localeCompare(b.id));
  const ways = roads(all.map((m) => m.id), town, 3);
  const half = (kind) => stature.kerb(TOWN_PPU, kind) + CLEAR;
  const [co, si] = [Math.cos(YAW), Math.sin(YAW)];

  const placed = all.map((m) => {
    const { scale = 1, turn = 0, east = 0, north = 0, flat = false } = own.get(m.id) || {};
    const [x, y] = xy(m.x, m.y);
    const move = [east * METRE, -north * METRE];
    const real = [x + move[0], y + move[1]];
    const at = beside(real, ways[m.id].filter(([kind]) => kind <= ROAD), half, STEP * METRE);
    const shape = !flat && shapes[m.id];
    const n = shape ? (((shape.heading ?? facing[m.id]) - turn) * Math.PI) / 180 : null;
    return { m, scale, move, real, at, shape, n: shape ? [Math.sin(n), Math.cos(n)] : null, k: 1 };
  });
  /* what one takes of the picture, drawn `k` of its full size: up from the middle of its foot, as it is seen */
  const box = ({ m, scale, at, shape, n }, k) => {
    let size = townSize({ ...m, raise: k }, scale);
    if (shape) size *= (shape.size ?? stature.SHAPE_SIZE) / stature.SHAPE_SIZE;
    const high = shape ? size : size / stature.SHAPE_SIZE;
    const [right, down] = shape ? [n[0] * co - n[1] * si, n[0] * si + n[1] * co] : [0, 1];
    const wide = shape ? (Math.abs(down) * shape.wide + Math.abs(right) * shape.deep) * size : (high * m.width) / m.height;
    const [X, Y] = [at[0] * co - at[1] * si, (at[0] * si + at[1] * co) * SLANT];
    return [X - wide / 2, Y - high, X + wide / 2, Y];
  };
  /* how much of `back` is behind `front`, 0 to 1: the one that stands further down the picture is before the other */
  const hidden = (back, front) =>
    front[3] <= back[3] ? 0 : (Math.max(0, Math.min(back[2], front[2]) - Math.max(back[0], front[0])) * Math.max(0, Math.min(back[3], front[3]) - Math.max(back[1], front[1]))) / ((back[2] - back[0]) * (back[3] - back[1]));
  const others = (one) => placed.filter((other) => other !== one && other.m.town === one.m.town);
  /* a church's shape is so much larger than a pub that it can stand over one altogether */
  const covers = (front, back) => front.shape && front.m.k === "church" && screens({ ...front.m, raise: front.k, outline: { shape: front.shape }, front: { n: front.n } }, front.at)(...back.at);
  /* the nearer of two that would hide the other badly is drawn smaller, and a main church that another stands under */
  const hides = (one) => others(one).some((back) => hidden(box(back, back.k), box(one, one.k)) > OVER);
  for (const k of SMALLER) for (const one of placed) if (hides(one) || others(one).some((other) => covers(one, other))) one.k = k;
  const buries = (one) => one.shape && one.m.k === "church" && others(one).some((other) => covers(one, other) || (other.m.local && hidden(box(other, other.k), box(one, one.k)) > BURIED));
  /* but a main one never smaller than most pubs */
  const tall = ({ m, scale }, k) => townSize({ ...m, raise: k }, scale);
  const pubs = placed.filter(({ m }) => m.local && m.k === "pub").map((one) => tall(one, one.k)).sort((a, b) => a - b);
  const most = pubs[pubs.length >> 1];
  for (const k of CHURCH) for (const one of placed) if (buries(one) && (one.m.local ? k >= CHURCH[0] : tall(one, k) >= most)) one.k = k;

  const spots = {};
  for (const one of placed) {
    const { m, move, real, at, k } = one;
    spots[m.id] = [at[0] - move[0], at[1] - move[1], k].map((v) => Math.round(v * 1000) / 1000);
    console.log(`${m.t}\t${m.id}\t${Math.round(Math.hypot(at[0] - real[0], at[1] - real[1]) * 111.2)} m\t${k}`);
  }
  fs.writeFileSync(path.join(ROOT, OUT), `{\n${Object.entries(spots).map(([id, spot]) => `  ${JSON.stringify(id)}: ${JSON.stringify(spot)}`).join(",\n")}\n}\n`);
}

if (require.main === module) main();
