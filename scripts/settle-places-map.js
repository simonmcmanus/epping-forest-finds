#!/usr/bin/env node
// Where each painted building stands in a raised town: npm run settle:places-map writes places-map/data/spots.json, which the
// 3D map is built with. Run it after adding a building or a road, or changing a building's scale, turn, move or shape in
// data/places-map/buildings.json.
//
// Each stands on its real place (with the owner's move). The one thing that moves it is a carriageway under its middle: it then
// steps off the paint, on the same side of the road as the place is, only as far as that takes and never more than 15 m. Where
// that is not far enough it stays on its place and lies over the road. Nothing else moves it: for the rails, the edge of its
// town's land and the buildings round it, it is drawn smaller where it stands. A station's building beside its line is put there
// by the owner's move (buildings.json); it is long by nature and so not made smaller for that, and never below `STATION_LEAST`.
const fs = require("node:fs");
const path = require("node:path");
const { engine } = require("./build-places-map.js");

const ROOT = path.join(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(ROOT, file));
const OUT = "places-map/data/spots.json";

const METRE = 1 / 111.2;
/* pixels of the screen to a map unit on a phone with a town in view, or a little more than the widest paint of its roads needs */
const TOWN_PPU = 8.5;
/* how much clear of the paint its middle is made, where there is room, and the furthest it may step off its place, in map units */
const [CLEAR, MOST] = [METRE, 15 * METRE];
/* the roads with a carriageway: motorway to residential (scripts/build-places-towns.js) */
const ROAD = 4;
/* how much of one may be hidden behind a nearer one before that nearer one is drawn smaller, and the sizes then tried */
const OVER = 0.75;
const SMALLER = [0.9, 0.8, 0.75];
/* and further for a church that another stands under: a main one is still larger than any pub */
const CHURCH = [0.65, 0.55, 0.5];
const BURIED = 0.5;
/* the least of its settled size that one is drawn at to let another behind it show */
const KEEP = 0.6;
/* but a main church that a pub stands right behind is drawn down to this much of the height of the town's middle pub, where that
   is what it takes for the pub to show */
const HEMMED = 0.74;
/* and how much of one is aimed at, where there is room, over the `SHOWS` it has at the least: the outlines are rough */
const AIM = 0.42;
/* how near a main building another stands to be on its site */
const SITE = 100 * METRE;
/* one whose 3D shape is wider than this, for its height, is drawn smaller for it, or a long low one is the largest thing in town */
const WIDE = 1.1;
/* The most land a 3D shape stands on, in square map units, for a main building and for one of a town's others: a long or deep
   church drawn as tall as the rest has a roof that dwarfs the town */
const LAND = { main: 4.5, other: 3 };
/* The sizes tried, against its own, to have its foot clear of the roads and the rails and on its town's land, and how much a size
   a tenth smaller weighs, against the foot on the road */
const FIT = [1, 0.9, 0.8, 0.7, 0.6, 0.55, 0.5, 0.45, 0.4, 0.35];
const TENTH = 10 * METRE;
/* how tall a main church and a pub stay with their town in view, made to fit, in map units, or they are not to be made out */
const [LEAST_CHURCH, LEAST_PUB] = [1.25, 0.55];
/* the most of its size that a pub on the rails or off the land is drawn at, so that as little of it as can be is over */
const SQUEEZED = 0.45;
/* a station's building is drawn no smaller than this, or it is not to be made out */
const STATION_LEAST = 0.7;
/* what a foot that is all on the carriageway weighs; and one that is not clear of the rails or not all on the land, which is put up
   with only where no size is */
const [ON_ROAD, OFF_LAND] = [120 * METRE, 1000 * METRE];
const rounded = (v) => Math.round(v * 1000) / 1000;
/* how much of the land's depth is seen as height (settings.js `tilt`, and lower over one town) */
const SLANT = 0.7;

/* how far a place is from a stretch of road, and which side of it it is on */
function off([x, y], [, ax, ay, bx, by]) {
  const [dx, dy] = [bx - ax, by - ay];
  const u = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
  const [ox, oy] = [x - ax - dx * u, y - ay - dy * u];
  return Math.sqrt(ox * ox + oy * oy);
}
const side = ([x, y], [, ax, ay, bx, by]) => Math.sign((bx - ax) * (y - ay) - (by - ay) * (x - ax));
/* does the step from `a` to `b` go over this stretch of road? */
const crosses = (a, b, road) => {
  const step = [0, ...a, ...b];
  return side(a, road) * side(b, road) < 0 && side([road[1], road[2]], step) * side([road[3], road[4]], step) <= 0;
};

/* `real`, or the nearest place off the paint of every road, on the same side of each as `real` is and within `MOST` of it: clear of
   the paint by `CLEAR`, or else only just off it. `real` itself where there is neither */
function cleared(real, roads, kerb) {
  const between = roads.filter((road) => off(real, road) > METRE);
  for (const spare of [CLEAR, 0]) {
    const free = (p) => roads.every((road) => off(p, road) >= kerb(road[0]) + spare);
    if (free(real)) return real;
    for (let r = METRE / 2; r <= MOST; r += METRE / 2)
      for (let i = 0; i < 180; i++) {
        const turn = (i / 180) * 2 * Math.PI;
        /* as it is written to the file, or the rounding of it there puts it over */
        const q = [real[0] + Math.cos(turn) * r, real[1] + Math.sin(turn) * r].map(rounded);
        if (Math.hypot(q[0] - real[0], q[1] - real[1]) <= MOST && free(q) && !between.some((road) => crosses(real, q, road))) return q;
      }
  }
  return real;
}

async function main() {
  const [{ buildWorld }, { YAW }, stature, { roads, headings }, { xy, inPoly }, { lines }, { adjust, parse }, { townSize, screens, fits, footprint, pictured, shows, SHOWS, PLATFORM_EDGE }] = await Promise.all(
    ["world.js", "constants.js", "stature.js", "heading.js", "util.js", "beside.js", "buildings.js", "frontage.js"].map(engine));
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
  const kerb = (kind) => stature.kerb(TOWN_PPU, kind);
  const [co, si] = [Math.cos(YAW), Math.sin(YAW)];

  const placed = all.map((m) => {
    const { scale = 1, turn = 0, east = 0, north = 0, flat = false } = own.get(m.id) || {};
    const [x, y] = xy(m.x, m.y);
    const move = [east * METRE, -north * METRE];
    const real = [x + move[0], y + move[1]];
    const at = cleared(real, ways[m.id].filter(([kind]) => kind <= ROAD), kerb);
    const shape = !flat && shapes[m.id];
    const n = shape ? (((shape.heading ?? facing[m.id]) - turn) * Math.PI) / 180 : null;
    /* the land its shape would stand on at its full size */
    const full = shape ? (townSize({ ...m, raise: 1 }, scale) * (shape.size ?? stature.SHAPE_SIZE)) / stature.SHAPE_SIZE : 0;
    const base = shape ? Math.min(1, m.k === "station" ? 1 : Math.sqrt(WIDE / shape.wide), Math.sqrt(LAND[m.local ? "other" : "main"] / (shape.wide * shape.deep * full * full))) : 1;
    return { m, scale, move, real, at, shape, n: shape ? [Math.sin(n), Math.cos(n)] : null, base, k: base };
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
  /* how much of `a` lies under or over `b`, 0 to 1, whichever is before the other: a long shape reaches past the middle of its foot */
  const shared = (a, b) => (Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]))) / ((a[2] - a[0]) * (a[3] - a[1]));
  const others = (one) => placed.filter((other) => other !== one && other.m.town === one.m.town);
  /* a church's shape is so much larger than a pub that it can stand over one altogether */
  const covers = (front, back) => front.shape && front.m.k === "church" && screens({ ...front.m, raise: front.k, outline: { shape: front.shape }, front: { n: front.n } }, front.at)(...back.at);
  /* the nearer of two that would hide the other badly is drawn smaller, and a main church that another stands under */
  const hides = (one) => others(one).some((back) => hidden(box(back, back.k), box(one, one.k)) > OVER);
  for (const k of SMALLER) for (const one of placed) if (hides(one) || others(one).some((other) => covers(one, other))) one.k = one.base * k;
  const buries = (one) => one.shape && one.m.k === "church" && others(one).some((other) => covers(one, other) || (other.m.local && hidden(box(other, other.k), box(one, one.k)) > BURIED));
  for (const k of CHURCH) for (const one of placed) if (buries(one) && (!one.m.local || k >= CHURCH[0])) one.k = one.base * k;

  /* a pub stays large enough to stand out, and a main church is not made small to fit */
  const tall = (m, size) => townSize({ ...m, raise: size }, m.scale ?? 1);
  /* a main church starts no lower than the middle pub, however much land its roof then takes */
  const pubs = placed.filter(({ m }) => m.local && m.k === "pub").map(({ m, k }) => tall(m, k)).sort((a, b) => a - b);
  const usual = Math.max(LEAST_CHURCH, pubs[pubs.length >> 1]);
  for (const one of placed) if (!one.m.local && one.m.k === "church" && tall(one.m, one.k) < usual) one.k = Math.ceil((usual / tall(one.m, 1)) * 1000) / 1000;
  /* one of a town's others that shares a main one's site keeps its height, or nothing of it shows above that one */
  for (const one of placed)
    if (one.shape && one.m.local && others(one).some((main) => !main.m.local && main.m.k === "church" && Math.hypot(main.at[0] - one.at[0], main.at[1] - one.at[1]) < SITE))
      one.k = Math.min(1, Math.sqrt(WIDE / one.shape.wide));
  const large = (m, size) => m.k === "station" ? size >= STATION_LEAST : (m.local ? m.k !== "pub" || tall(m, size) >= LEAST_PUB : m.k !== "church" || tall(m, size) >= LEAST_CHURCH);
  const stuck = placed.filter(({ m, at }) => ways[m.id].some((road) => road[0] <= ROAD && off(at, road) < kerb(road[0])));
  if (stuck.length) console.log(`middle still on the road: ${stuck.map((one) => one.m.id).join(" ")}`);

  /* Then each is made to fit where it stands: with as much of its foot off the carriageway, clear of the rails and on its town's
     land as a size gives, for as little made smaller as that takes */
  const crowded = [];
  for (const one of placed) {
    const { m, at, k, n } = one;
    const carriageways = ways[m.id].filter(([kind]) => kind <= ROAD).map((road) => [road, kerb(road[0])]);
    const onRoad = (p) => carriageways.some(([road, half]) => off(p, road) < half);
    const near = lines(W, at);
    let [found, least, over] = [k, Infinity, 0];
    for (const size of FIT.filter((size) => size === 1 || large(m, k * size))) {
      const as = { ...m, raise: rounded(k * size), front: n && { n } };
      const points = footprint(as, at);
      const share = points.filter(onRoad).length / points.length;
      const fit = fits(W, as, at, near);
      const { land } = fit;
      /* a station's beside its line also leaves the room for a platform there */
      const rails = m.k === "station" ? [at, ...points].every((p) => near.every((line) => line.pieces.every((q) => off(p, [0, q.x, q.y, q.x + q.u * q.long, q.y + q.v * q.long]) >= PLATFORM_EDGE))) : fit.rails;
      /* where a foot cannot all be on the land, as little of it as can be hangs over the edge: it would seem to float */
      const beyond = land ? 0 : points.filter((p) => !inPoly(...p, m.town.poly)).length / points.length;
      /* a station's also gives way to the buildings it would stand over, so that a tap there opens them */
      const mine = m.k === "station" ? box(one, as.raise) : null;
      const cover = mine ? others(one).reduce((most, other) => (other.m.k === "station" ? most : Math.max(most, shared(box(other, other.k), mine))), 0) : 0;
      const cost = cover * ON_ROAD + (1 - size) * 10 * TENTH + share * ON_ROAD + (land ? 0 : OFF_LAND * (1 + beyond)) + (rails ? 0 : OFF_LAND);
      if (cost < least) [found, least, over] = [as.raise, cost, share];
    }
    one.k = found;
    /* a pub that no size clears of the rails, or whose place is off its town's land, is drawn small */
    if (m.local && m.k === "pub" && (!inPoly(...at, m.town.poly) || !fits(W, { ...m, raise: one.k, front: n && { n } }, at).rails))
      one.k = Math.min(one.k, Math.max(SQUEEZED, Math.ceil((LEAST_PUB / tall(m, 1)) * 1000) / 1000));
    if (over > 0.2) crowded.push(`${m.id}:${Math.round(over * 100)}%`);
  }
  /* Last, what all the nearer ones hide together: those in front of one that hardly shows are drawn smaller where they stand,
     the one that hides most of it first, never so small that they cannot be made out */
  const as = (one, k = one.k) => pictured({ ...one.m, raise: k, front: one.n && { n: one.n }, outline: { ...one.m.outline, shape: one.shape || undefined } }, one.at);
  const floor = (one) => {
    if (one.m.k === "station") return Math.min(one.was, STATION_LEAST);
    const least = one.m.local ? (one.m.k === "pub" ? LEAST_PUB : 0) : one.m.k === "church" ? Math.max(LEAST_CHURCH, 0.8 * usual) : 0;
    return Math.min(one.was, Math.max(one.was * KEEP, Math.ceil((least / tall(one.m, 1)) * 1000) / 1000));
  };
  for (const one of placed) one.was = one.k;
  const hard = new Set();
  for (let again = true; again;) {
    again = false;
    for (const back of placed) {
      const mine = as(back), near = others(back);
      if (hard.has(back)) continue;
      const now = shows(mine, near.map((o) => as(o)));
      if (now >= AIM) continue;
      /* where even the least size of all of them would not do, none is made smaller for it */
      const best = shows(mine, near.map((o) => as(o, Math.min(o.k, floor(o)))));
      if (best < SHOWS) { hard.add(back); continue; }
      if (now >= Math.min(AIM, best)) continue;
      const [front] = near.filter((o) => o.k > floor(o)).map((o) => [o, shows(mine, [as(o)]), shows(mine, [as(o, floor(o))])])
        .filter(([, now, then]) => then > now).sort((a, b) => a[1] - b[1]);
      if (!front) { hard.add(back); continue; }
      front[0].k = Math.max(floor(front[0]), rounded(front[0].k * 0.95));
      again = true;
    }
  }
  for (const back of [...hard].filter((one) => one.m.local && one.m.k === "pub"))
    for (const front of others(back).filter((o) => !o.m.local && o.m.k === "church")) {
      const least = Math.ceil(((HEMMED * usual) / tall(front.m, 1)) * 1000) / 1000;
      let k = front.k;
      const then = () => shows(as(back), others(back).map((o) => as(o, o === front ? k : o.k)));
      while (k > least && then() < SHOWS) k = Math.max(least, rounded(k * 0.95));
      if (then() < SHOWS) continue;
      front.k = k;
      hard.delete(back);
    }
  if (hard.size) console.log(`still mostly hidden: ${[...hard].map((one) => one.m.id).join(" ")}`);
  for (const one of placed) if (one.k < one.was) console.log(`shrunk\t${one.m.id}\t${one.was} -> ${one.k}\t${Math.round((1 - one.k / one.was) * 100)}%`);

  if (crowded.length) console.log(`foot still on the road: ${crowded.join(" ")}`);

  const spots = {};
  for (const one of placed) {
    const { m, move, real, at, k } = one;
    spots[m.id] = [at[0] - move[0], at[1] - move[1], k].map((v) => Math.round(v * 1000) / 1000);
    console.log(`${m.t}\t${m.id}\t${Math.round(Math.hypot(at[0] - real[0], at[1] - real[1]) * 111.2)} m\t${k}`);
  }
  fs.writeFileSync(path.join(ROOT, OUT), `{\n${Object.entries(spots).map(([id, spot]) => `  ${JSON.stringify(id)}: ${JSON.stringify(spot)}`).join(",\n")}\n}\n`);
}

if (require.main === module) main();
