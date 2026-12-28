#!/usr/bin/env node
// Where each painted building stands in a raised town: npm run settle:places-map writes places-map/data/spots.json, which the
// 3D map is built with. Run it after adding a building or a road, or changing a building's scale, turn, move or shape in
// data/places-map/buildings.json.
//
// Each stands on its real place (with the owner's move). What moves it: its foot, as large as it is at rest with its town in
// view, being on the carriageway, over the rails or off its town's land. It then steps as little as it takes, on the same side
// of the road as the place is and never more than 60 m, and is drawn a little smaller where that is what it takes.
const fs = require("node:fs");
const path = require("node:path");
const { engine } = require("./build-places-map.js");

const ROOT = path.join(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(ROOT, file));
const OUT = "places-map/data/spots.json";

const METRE = 1 / 111.2;
/* pixels of the screen to a map unit on a phone with a town in view, or a little more than the widest paint of its roads needs */
const TOWN_PPU = 8.5;
/* how much clear of the paint its middle is, and the furthest it may step off its place, in map units */
const [CLEAR, MOST] = [3 * METRE, 60 * METRE];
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
/* and how much of one is aimed at, where there is room, over the `SHOWS` it has at the least: the outlines are rough */
const AIM = 0.42;
/* how near a main building another stands to be on its site */
const SITE = 100 * METRE;
/* one whose 3D shape is wider than this, for its height, is drawn smaller for it, or a long low one is the largest thing in town */
const WIDE = 1.1;
/* The most land a 3D shape stands on, in square map units, for a main building and for one of a town's others: a long or deep
   church drawn as tall as the rest has a roof that dwarfs the town */
const LAND = { main: 4.5, other: 3 };
/* The sizes tried, against its own, to have its foot clear of the roads and the rails and on its town's land, and how far a
   move a tenth smaller is as much of a change as: size gives way before the place does */
const FIT = [1, 0.9, 0.8, 0.7, 0.6, 0.55, 0.5, 0.45, 0.4, 0.35];
const TENTH = 10 * METRE;
/* how tall a main church and a pub stay with their town in view, made to fit, in map units, or they are not to be made out */
const [LEAST_CHURCH, LEAST_PUB] = [1.25, 0.55];
/* the most of its size that a pub is drawn at where nothing within reach is clear of the rails, so that as little of it as can be is
   over the line */
const SQUEEZED = 0.45;
/* A station's building stands beside its line by nature, and the line is drawn many times wider than life, so few can be clear of
   it. It is moved and made smaller, never under this much of its size, for as little of its foot over the line as can be */
const STATION_LEAST = 0.7;
/* a station with a line this near its real place stands beside it, within so far of that place, and is made smaller only to save this much of a move */
const BY_LINE = 2.5;
const REACH = 8;
const SMALL_COSTS = 2;
const ON_LINE = 0.25;
const BESIDE = 1.8;
/* where the real building or entrance is (OpenStreetMap), for a station whose own place is on the drawn line: its side of it */
const SIDE = {
  "station-buckhurst-hill": [0.046599, 51.6266],
  "station-debden": [0.083728, 51.645488],
  "station-epping": [0.113829, 51.693704],
  "station-leyton": [-0.005667, 51.556477],
  "station-leyton-midland-road": [-0.007799, 51.569628],
  "station-leytonstone": [0.008057, 51.568358],
  "station-snaresbrook": [0.021458, 51.580944],
  "station-south-woodford": [0.027282, 51.591973],
  "station-theydon-bois": [0.103089, 51.671785],
  "station-walthamstow-central": [-0.019852, 51.582808],
  "station-woodford": [0.034005, 51.607117],
};
/* what a foot that is all on the carriageway is as bad as, as a move; and one that is not clear of the rails or not all on
   the land, which is put up with only where there is nothing else */
const [ON_ROAD, OFF_LAND] = [120 * METRE, 1000 * METRE];
/* how much of the half width of a road its middle keeps clear of it, tried in turn */
const MIDDLE = [1, 0.75, 0.5, 0.25, 0];
/* and what keeping none of it clear is as bad as, as a move */
const NEARER = 400 * METRE;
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

/* `at`, or the nearest place beside the roads that it stands on, without going over one; where every such place is on a road too,
   as between the arms of a fork, the nearest one that is off them all */
function beside(at, roads, half) {
  const inRoad = (p) => roads.some((road) => off(p, road) < half(road[0]));
  if (!inRoad(at)) return at;
  for (const sameSide of [true, false])
    for (let r = METRE; r <= MOST; r += METRE)
      for (let i = 0; i < 180; i++) {
        const turn = (i / 180) * 2 * Math.PI;
        const q = [at[0] + Math.cos(turn) * r, at[1] + Math.sin(turn) * r];
        if (!inRoad(q) && !(sameSide && roads.some((road) => off(at, road) > METRE && crosses(at, q, road)))) return q;
      }
  /* none: it is left to the search below */
  return at;
}

async function main() {
  const [{ buildWorld }, { YAW }, stature, { roads, headings }, { xy, inPoly, inland }, { lines }, { adjust, parse }, { townSize, screens, fits, footprint, pictured, shows, SHOWS, RAILS, PLATFORM_EDGE }] = await Promise.all(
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
  const half = (kind) => stature.kerb(TOWN_PPU, kind) + CLEAR;
  const [co, si] = [Math.cos(YAW), Math.sin(YAW)];

  const placed = all.map((m) => {
    const { scale = 1, turn = 0, east = 0, north = 0, flat = false } = own.get(m.id) || {};
    /* a station past the edge of its town's land, or right at it, stands just in from it */
    const [x, y] = m.k === "station" ? inland(xy(m.x, m.y), m.town.poly, stature.ASHORE) : xy(m.x, m.y);
    const move = [east * METRE, -north * METRE];
    const real = [x + move[0], y + move[1]];
    const at = beside(real, ways[m.id].filter(([kind]) => kind <= ROAD), half);
    const shape = !flat && shapes[m.id];
    const n = shape ? (((shape.heading ?? facing[m.id]) - turn) * Math.PI) / 180 : null;
    /* the land its shape would stand on at its full size */
    const full = shape ? (townSize({ ...m, raise: 1 }, scale) * (shape.size ?? stature.SHAPE_SIZE)) / stature.SHAPE_SIZE : 0;
    /* (a station's is a long low one by nature, and is already lower for it: locals.js) */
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
  const large = (m, size) => m.k === "station" && m.local ? size >= STATION_LEAST : (m.local ? m.k !== "pub" || tall(m, size) >= LEAST_PUB : m.k !== "church" || tall(m, size) >= LEAST_CHURCH);
  /* Then each is made to fit: its middle off the carriageway and on the same side of it, never more than `MOST` from its real
     place, and there with as much of its foot off the carriageway, clear of the rails and on its town's land as there is
     room for, for as little a move as that takes */
  const crowded = [];
  const settledStations = new Set();
  /* how far a place is from the nearest piece of a line, that piece, and which side of it the place is on */
  const nearest = (line, [x, y]) => line.pieces.reduce((best, p) => {
    const on = Math.max(0, Math.min(p.long, (x - p.x) * p.u + (y - p.y) * p.v));
    const d = Math.hypot(x - p.x - p.u * on, y - p.y - p.v * on);
    return d < best.d ? { d, p, side: Math.sign((y - p.y) * p.u - (x - p.x) * p.v) || 1 } : best;
  }, { d: Infinity });
  /* A station's building stands beside its line, clear of the tracks and of the room for a platform, on the side its real building
     is on: square to the line, its back to it, as near its real place as that allows (however far that is) */
  const besideLine = (one) => {
    const { m, real } = one;
    const all = lines(W, real);
    const own = all.map((line) => ({ line, ...nearest(line, real) })).sort((a, b) => a.d - b.d)[0];
    if (!own || own.d > BY_LINE) return null;
    /* where the drawn line runs over its real place and nothing says which side, whichever side is nearer */
    const side = SIDE[m.id] ? nearest(own.line, xy(...SIDE[m.id])).side : own.d < ON_LINE ? 0 : own.side;
    let [best, least] = [null, Infinity];
    for (let r = 0; r <= REACH && r < least; r += 0.05)
      for (let i = 0; i < (r ? 120 : 1); i++) {
        const turn = (i / 120) * 2 * Math.PI;
        const q = [real[0] + Math.cos(turn) * r, real[1] + Math.sin(turn) * r].map(rounded);
        if (!inPoly(...q, m.town.poly)) continue;
        const here = nearest(own.line, q);
        if ((side && here.side !== side) || here.d < PLATFORM_EDGE) continue;
        /* its middle is not in a road */
        if (ways[m.id].some((road) => road[0] <= ROAD && off(q, road) < stature.kerb(TOWN_PPU, road[0]) + CLEAR)) continue;
        /* straight away from the line */
        /* to the whole degree, as it is written to the file */
        const facing = Math.round((Math.atan2(-here.p.v * here.side, here.p.u * here.side) * 180) / Math.PI);
        const n = [Math.sin((facing * Math.PI) / 180), Math.cos((facing * Math.PI) / 180)];
        const near = lines(W, q);
        for (const size of [1, 0.9, 0.8, STATION_LEAST]) {
          /* beside its line, not only somewhere off it */
          let cost = r + (1 - size) * SMALL_COSTS + Math.max(0, here.d - BESIDE);
          if (cost >= least) continue;
          const as = { ...m, raise: rounded(one.base * size), front: { n } };
          const points = footprint(as, q);
          if (near.some((line) => nearest(line, q).d < PLATFORM_EDGE || points.some((p) => nearest(line, p).d < PLATFORM_EDGE))) continue;
          const onRoads = points.filter((p) => ways[m.id].some((road) => road[0] <= ROAD && off(p, road) < stature.kerb(TOWN_PPU, road[0]))).length;
          /* and all of its foot on the land */
          if (!fits(W, as, q, []).land) continue;
          const mine = box({ ...one, at: q, n }, as.raise);
          const over = others(one).filter((o) => o.m.k !== "station" || settledStations.has(o.m.id)).reduce((most, o) => Math.max(most, shared(box(o, o.k), mine)), 0);
          cost += (onRoads / points.length) * ON_ROAD + over * OFF_LAND;
          if (cost < least) [best, least] = [{ at: q, k: as.raise, n, facing }, cost];
        }
      }
    return best;
  };
  for (const one of placed) {
    const { m, at, real, k, n } = one;
    if (m.k === "station") {
      settledStations.add(m.id);
      const found = besideLine(one);
      if (found) {
        Object.assign(one, found);
        /* kept with its spot: which way it faces, before the owner's turn (world.js) */
        one.heading = one.facing + (own.get(m.id)?.turn || 0);
        continue;
      }
    }
    /* the roads that its foot can come to from any place within reach, which are few of the town's thousands of stretches */
    const reach = MOST + METRE + Math.max(...footprint({ ...m, raise: k, front: n && { n } }, real).map((p) => Math.hypot(p[0] - real[0], p[1] - real[1])));
    const carriageways = ways[m.id].filter(([kind]) => kind <= ROAD).map((road) => [road, stature.kerb(TOWN_PPU, road[0])])
      .filter(([road, half]) => off(real, road) < reach + half);
    const between = carriageways.map(([road]) => road).filter((road) => off(real, road) > METRE);
    const theirs = (p) => !between.some((road) => crosses(real, p, road));
    const onRoad = (p, part = 1) => carriageways.some(([road, half]) => off(p, road) < half * part);
    const sizes = FIT.filter((size) => size === 1 || large(m, k * size));
    let [found, least, over] = [null, Infinity, 1];
    /* a main road is painted so wide that there may be no room beside it: its middle then keeps as much clear of the paint as it can */
    for (const [again, part] of MIDDLE.entries()) {
      /* one clear of the rails and on the land is not given up for more room from the road */
      if (least < OFF_LAND) break;
      for (let r = 0; r <= MOST && r < least; r += 2 * METRE)
        for (let i = 0; i < (r ? 36 : 1); i++) {
          const turn = (i / 36) * 2 * Math.PI;
          /* as it is written to the file, or the rounding of it there puts it over */
          const q = [real[0] + Math.cos(turn) * r, real[1] + Math.sin(turn) * r].map(rounded);
          if (Math.hypot(q[0] - real[0], q[1] - real[1]) > MOST || !theirs(q) || onRoad(q, part)) continue;
          /* it was tried with more room from the road, and costs only more with less */
          if (again && !onRoad(q, MIDDLE[again - 1])) continue;
          let near;
          for (const size of sizes) {
            const move = r + (1 - size) * 10 * TENTH + (1 - part) * NEARER;
            if (move >= least) continue;
            const as = { ...m, raise: rounded(k * size), front: n && { n } };
            const points = footprint(as, q);
            const share = points.filter((p) => onRoad(p)).length / points.length;
            let cost = move + share * ON_ROAD;
            if (cost >= least) continue;
            /* asked last, as it takes longest */
            const { land, rails } = fits(W, as, q, (near ??= lines(W, q)));
            /* where a foot cannot all be on the land, as little of it as can be hangs over the edge: it would seem to float */
            const beyond = land ? 0 : points.filter((p) => !inPoly(...p, m.town.poly)).length / points.length;
            cost += (land ? 0 : OFF_LAND * (1 + beyond)) + (rails ? 0 : OFF_LAND);
            if (cost < least) [found, least, over] = [[q, as.raise], cost, share];
          }
        }
    }
    if (found) [one.at, one.k] = found;
    if (m.local && m.k === "pub" && !fits(W, { ...m, raise: one.k, front: n && { n } }, one.at).rails)
      one.k = Math.min(one.k, Math.max(SQUEEZED, Math.ceil((LEAST_PUB / tall(m, 1)) * 1000) / 1000));
    if (!found || over > 0.2) crowded.push(`${m.id}:${found ? Math.round(over * 100) + "%" : "none"}`);
  }
  /* Last, what all the nearer ones hide together: those in front of one that hardly shows are drawn smaller where they stand,
     the one that hides most of it first, never so small that they cannot be made out */
  const as = (one, k = one.k) => pictured({ ...one.m, raise: k, front: one.n && { n: one.n }, outline: { ...one.m.outline, shape: one.shape || undefined } }, one.at);
  const floor = (one) => {
    if (one.m.k === "station" && one.m.local) return Math.min(one.was, STATION_LEAST);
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
  if (hard.size) console.log(`still mostly hidden: ${[...hard].map((one) => one.m.id).join(" ")}`);
  for (const one of placed) if (one.k < one.was) console.log(`shrunk\t${one.m.id}\t${one.was} -> ${one.k}\t${Math.round((1 - one.k / one.was) * 100)}%`);

  if (crowded.length) console.log(`foot still on the road: ${crowded.join(" ")}`);

  const spots = {};
  for (const one of placed) {
    const { m, move, real, at, k } = one;
    spots[m.id] = [at[0] - move[0], at[1] - move[1], k].map((v) => Math.round(v * 1000) / 1000);
    if (one.heading !== undefined) spots[m.id].push(one.heading);
    console.log(`${m.t}\t${m.id}\t${Math.round(Math.hypot(at[0] - real[0], at[1] - real[1]) * 111.2)} m\t${k}`);
  }
  fs.writeFileSync(path.join(ROOT, OUT), `{\n${Object.entries(spots).map(([id, spot]) => `  ${JSON.stringify(id)}: ${JSON.stringify(spot)}`).join(",\n")}\n}\n`);
}

if (require.main === module) main();
