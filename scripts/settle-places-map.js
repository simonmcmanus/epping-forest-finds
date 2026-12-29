#!/usr/bin/env node
// Where each painted building stands in a raised town: npm run settle:places-map writes places-map/data/spots.json, which the
// 3D map is built with. Run it after adding a building or a road, or changing a building's scale, turn, move or shape in
// data/places-map/buildings.json.
//
// Each stands on its real place (with the owner's move). The one thing that moves it is a carriageway under its middle: it then
// steps off the paint, on the same side of the road as the place is, only as far as that takes and never more than 15 m. Where
// that is not far enough it stays on its place and lies over the road. Nothing else moves it: for the rails, the edge of its
// town's land and the buildings round it, it is drawn smaller where it stands. A line's `settled` fixes that share instead.
//
// A station is placed by its line instead: its side just beyond the platform, on its real side of the line, as the line is
// drawn from close to, at its full size whatever is near: it is never made smaller. The line is drawn wider the further off it
// is seen from, so each also gets how near it has to be seen, as times the town view, to be clear; until then it is not shown (map.js).
const fs = require("node:fs");
const path = require("node:path");
const { engine, allShapes } = require("./build-places-map.js");

const ROOT = path.join(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(ROOT, file));
const OUT = "places-map/data/spots.json";

const METRE = 1 / 111.2;
/* pixels of the screen to a map unit on a phone with a town in view, or a little more than the widest paint of its roads needs */
const TOWN_PPU = 8.5;
/* and from close to, where the roads are near their real width. A drinking fountain stands on the pavement: it steps off the road
   as it is then, or it could not do so within `MOST` */
const CLOSE_PPU = 60;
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
/* A station's side is placed as the line is drawn from this many times nearer than the town view on, where the line is at its
   narrowest: the gap it leaves, and how far out from the middle of the line a platform reaches with the line at its full width
   (scripts/lib/platform-shape.js). From close to a platform keeps `BIG` of that depth (platforms.js) */
const [STATION_TOUCH, STATION_GAP, PLATFORM_BACK] = [7, METRE, 2.03];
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

/* Where a town's station stands: with its side by the line just beyond the drawn platform, on its real side of the line, as
   the line is drawn from close to. The map draws it about that side (`hold`, shaped.js), so the gap is the same at every zoom.
   `{ at, hold: [x, y, size], from }`: `at`, its middle when it is `size` large, as it is `STATION_TOUCH` times nearer than the
   town view, and `[x, y]` how far the middle moves out for each unit larger. `from`: how near it has to be seen, as times the
   town view, to be clear of the drawn rails from there on (0: from the town view itself). Null with no line by it */
function besideLine({ BIG, NEAR, CAR, footprint, townSize, inPoly, lines, stature, YAW }, W, m, real, platform) {
  const near = lines(W, real);
  const from = (p, [x, y]) => {
    const on = Math.max(0, Math.min(p.long, (x - p.x) * p.u + (y - p.y) * p.v));
    return [Math.hypot(x - p.x - p.u * on, y - p.y - p.v * on), x - p.x - p.u * on, y - p.y - p.v * on];
  };
  const pieces = near.flatMap((line) => line.pieces);
  if (!pieces.some((p) => from(p, real)[0] <= 2)) return null;
  /* what of them is drawn with its own town raised: a line along its border is partly a neighbour's */
  /* (a stub of a line, too short to be a platform long, is not stood by) */
  const drawn = W.routes.flatMap((r) => r.runs.filter((run) => run.t?.slug === m.t && run.b - run.a > 2).flatMap((run) => {
    const [a, b] = [Math.max(run.a, r.under), run.b];
    const points = Array.from({ length: Math.max(0, Math.ceil((b - a) / 0.2)) + 1 }, (_, i) => W.where(r, Math.min(b, a + i * 0.2)));
    return points.slice(1).map(([x2, y2], i) => {
      const [x1, y1] = points[i];
      const long = Math.hypot(x2 - x1, y2 - y1) || 1;
      return { x: x1, y: y1, u: (x2 - x1) / long, v: (y2 - y1) / long, long };
    });
  }));
  /* where none of it is drawn anywhere near, it stands by where the line is */
  const shown = drawn.some((p) => from(p, real)[0] <= 4) ? drawn : pieces;
  const [, dx, dy, p] = shown.map((p) => [...from(p, real), p]).sort((a, b) => a[0] - b[0])[0];
  const side = dx * -p.v + dy * p.u < 0 ? -1 : 1;
  /* abreast of its station's platform where one stands (platforms.js), or else of its place */
  const [on, away] = platform
    ? [platform.on, platform.n.map((v) => v * (side * (-p.v * platform.n[0] + p.u * platform.n[1]) < 0 ? -1 : 1))]
    : [[real[0] - dx, real[1] - dy], [-p.v * side, p.u * side]];
  /* its size and the line's at `z` times the town view, as the map draws them */
  const grown = (z) => (stature.landmark(z, 0.4, 1) / stature.landmark(1, 0.4, 1)) * (stature.fullSize(m, z, 1) / stature.fullSize(m, 1, 1));
  const { shape } = m.outline;
  const unit = (z) => (townSize(m, m.scale ?? 1) * grown(z) * (shape.size ?? stature.SHAPE_SIZE)) / stature.SHAPE_SIZE;
  const size = unit(STATION_TOUCH);
  /* how far its side is from its middle towards the line, for each unit of its size */
  const turn = (((shape.heading ?? 0) - (m.spin || 0)) * Math.PI) / 180;
  const [fx, fy] = [Math.sin(turn), Math.cos(turn)];
  const reach = (Math.abs(away[0] * fx + away[1] * fy) * shape.deep + Math.abs(away[0] * fy - away[1] * fx) * shape.wide) / 2;
  const half = (z) => (CAR.lane + (CAR.W / 2) * CAR.K) * stature.line(z, 0.4, 1, 0.3);
  /* its foot when its middle is at `at`, `z` times nearer */
  const foot = (at, z) => footprint({ ...m, raise: (m.raise || 1) * grown(z) }, at);
  /* how its middle moves out for each unit larger, with its middle at `at` as large as `size`: it grows about the point of its
     foot that is nearest to the line there, which so stays put */
  const about = (at) => {
    const [, nearest] = foot(at, STATION_TOUCH).map((q) => [Math.min(...pieces.map((p) => from(p, q)[0])), q]).sort((a, b) => a[0] - b[0])[0];
    return [(at[0] - nearest[0]) / size, (at[1] - nearest[1]) / size];
  };
  const clear = (at, z, least, hold = [0, 0]) => foot([0, 1].map((k) => at[k] + hold[k] * (unit(z) - size)), z).every((q) => pieces.every((p) => from(p, q)[0] >= least));
  /* on the platform's side, the one away from the camera, it stands beyond the platform: on the other, beyond the rails */
  const behind = away[0] * Math.sin(YAW) + away[1] * Math.cos(YAW) < 0;
  const back = NEAR * stature.line(30, 0.4, 1, 0.3) + (PLATFORM_BACK - NEAR) * BIG + (platform ? Math.hypot(...platform.ease) : 0);
  const least = Math.max(half(30), behind ? back : 0) + STATION_GAP;
  const spot = (out, along) => [on[0] + away[0] * out - away[1] * along, on[1] + away[1] * out + away[0] * along];
  /* the nearest to the line it is clear at, abreast of there, or else as little along the line from there as will do */
  const town = W.towns.find((t) => t.slug === m.t);
  let found = null;
  let spare = null;
  for (let i = 0; i <= 80 && !found; i++) {
    const along = (i % 2 ? (i + 1) / 2 : -i / 2) * 0.1;
    for (let out = Math.max(least, least + reach * size - 0.3); out < least + reach * size + 0.3; out += 0.004) {
      const at = spot(out, along).map(rounded);
      if (!clear(at, STATION_TOUCH, least - 0.001)) continue;
      /* with its middle abreast of line that is drawn, and not past where that ends */
      const abreast = (p) => {
        const on = (at[0] - p.x) * p.u + (at[1] - p.y) * p.v;
        return on >= -0.05 && on <= p.long + 0.05 && from(p, at)[0] <= least + reach * size + 0.15;
      };
      if (!shown.some(abreast)) break;
      spare ||= at;
      if (inPoly(...at, town.poly)) found = at;
      break;
    }
  }
  const at = found || spare || spot(least + reach * size, 0);
  const hold = about(at).map(rounded);
  let z = 0.8;
  for (let next = 0.8; next <= 30; next += 0.05) if (!clear(at, next, half(next) + CLEAR / 4, hold)) z = next + 0.05;
  return { at, hold: [...hold, size], from: z > 0.85 ? rounded(z) : 0 };
}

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

/* the lines of the owner's file whose `settled` is not a share of a building's full size */
function badSettled(file) {
  return file.buildings
    .filter(({ settled }) => settled !== undefined && !(typeof settled === "number" && settled > 0 && settled <= 1))
    .map(({ id, settled }) => `${id}: settled must be a number above 0 and no more than 1, not ${JSON.stringify(settled)}`);
}

async function main() {
  const [{ buildWorld }, { YAW, CAR }, stature, { roads, headings }, { xy, inPoly }, { lines }, { adjust, parse }, { townSize, screens, fits, footprint, pictured, shows, SHOWS }, { sites, BIG, NEAR }] = await Promise.all(
    ["world.js", "constants.js", "stature.js", "heading.js", "util.js", "beside.js", "buildings.js", "frontage.js", "platforms.js"].map(engine));
  const shapes = await allShapes();
  const town = (slug) => read(`data/places-map/towns/${slug}.bin`);
  const facing = headings(Object.keys(shapes), town);
  const W = buildWorld();
  /* each station's platform as it stands before any building moves it */
  const platforms = Object.fromEntries(sites(W, {}).filter((site) => !site.near).map((site) => [site.id, site]));
  const webp = require("./lib/webp-size.js");
  for (const m of [...W.marks, ...W.locals]) Object.assign(m, m.fountain ? { width: shapes[m.id].wide, height: 1 } : webp(read(`data/places-map/${m.pic}.webp`)));
  const file = JSON.parse(read("data/places-map/buildings.json"));
  const bad = badSettled(file);
  if (bad.length) throw new Error(`data/places-map/buildings.json\n${bad.join("\n")}`);
  const own = parse(file);
  adjust(W, own);
  const all = [...W.marks, ...W.locals].filter((m) => m.town).sort((a, b) => a.id.localeCompare(b.id));
  const ways = roads(all.map((m) => m.id), town, 3);
  const kerb = (kind) => stature.kerb(TOWN_PPU, kind);
  const kerbFor = (m) => (m.fountain ? (kind) => stature.kerb(CLOSE_PPU, kind) : kerb);
  const [co, si] = [Math.cos(YAW), Math.sin(YAW)];

  const placed = all.map((m) => {
    const { scale = 1, turn = 0, east = 0, north = 0, flat = false } = own.get(m.id) || {};
    const [x, y] = xy(m.x, m.y);
    const move = [east * METRE, -north * METRE];
    const real = [x + move[0], y + move[1]];
    const shape = !flat && shapes[m.id];
    const station = shape && m.k === "station"
      ? besideLine({ BIG, NEAR, CAR, YAW, footprint, townSize, inPoly, lines, stature }, W, { ...m, sizes: own.get(m.id)?.sizes, spin: turn, outline: { ...m.outline, shape: { ...shape, heading: shape.heading ?? facing[m.id] } } }, real, platforms[m.id]) : null;
    const at = station?.at || cleared(real, ways[m.id].filter(([kind]) => kind <= ROAD), kerbFor(m));
    const n = shape ? (((shape.heading ?? facing[m.id]) - turn) * Math.PI) / 180 : null;
    /* the land its shape would stand on at its full size */
    const full = shape ? (townSize({ ...m, raise: 1 }, scale) * (shape.size ?? stature.SHAPE_SIZE)) / stature.SHAPE_SIZE : 0;
    const base = m.k === "station" || !shape ? 1 : Math.min(1, Math.sqrt(WIDE / shape.wide), Math.sqrt(LAND[m.local ? "other" : "main"] / (shape.wide * shape.deep * full * full)));
    return { m, scale, move, real, at, shape, station, n: shape ? [Math.sin(n), Math.cos(n)] : null, base, k: base };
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
  /* One that is placed by its line is not shown with the whole town in view, so the others are not sized for it, nor it for them. A fountain is
     left out too, on both sides: it is drawn before what is close to it (fountains.js), so it is never hidden, and no building is made smaller to show it */
  const alone = (one) => one.station || one.m.fountain;
  const others = (one) => (alone(one) ? [] : placed.filter((other) => other !== one && other.m.town === one.m.town && !alone(other)));
  /* a church's shape is so much larger than a pub that it can stand over one altogether */
  const covers = (front, back) => front.shape && front.m.k === "church" && screens({ ...front.m, raise: front.k, outline: { shape: front.shape }, front: { n: front.n } }, front.at)(...back.at);
  /* the nearer of two that would hide the other badly is drawn smaller, and a main church that another stands under */
  const hides = (one) => others(one).some((back) => hidden(box(back, back.k), box(one, one.k)) > OVER);
  for (const k of SMALLER) for (const one of placed) if (one.m.k !== "station" && (hides(one) || others(one).some((other) => covers(one, other)))) one.k = one.base * k;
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
  const large = (m, size) => (m.local ? m.k !== "pub" || tall(m, size) >= LEAST_PUB : m.k !== "church" || tall(m, size) >= LEAST_CHURCH);
  const stuck = placed.filter(({ m, at }) => ways[m.id].some((road) => road[0] <= ROAD && off(at, road) < kerbFor(m)(road[0])));
  if (stuck.length) console.log(`middle still on the road: ${stuck.map((one) => one.m.id).join(" ")}`);

  /* Then each is made to fit where it stands: with as much of its foot off the carriageway, clear of the rails and on its town's
     land as a size gives, for as little made smaller as that takes */
  const crowded = [];
  for (const one of placed) {
    /* (a fountain is too small for a smaller size to make any odds: it keeps its own) */
    if (one.m.fountain) continue;
    const { m, at, k, n } = one;
    if (m.k === "station") continue;
    const fixed = own.get(m.id)?.settled;
    if (fixed) one.k = fixed;
    const carriageways = ways[m.id].filter(([kind]) => kind <= ROAD).map((road) => [road, kerbFor(m)(road[0])]);
    const onRoad = (p) => carriageways.some(([road, half]) => off(p, road) < half);
    const near = lines(W, at);
    let [found, least, over] = [k, Infinity, 0];
    if (fixed) [found, over] = [fixed, footprint({ ...m, raise: fixed, front: n && { n } }, at).filter(onRoad).length / footprint({ ...m, raise: fixed, front: n && { n } }, at).length];
    for (const size of fixed ? [] : FIT.filter((size) => size === 1 || large(m, k * size))) {
      const as = { ...m, raise: rounded(k * size), front: n && { n } };
      const points = footprint(as, at);
      const share = points.filter(onRoad).length / points.length;
      const fit = fits(W, as, at, near);
      const { land } = fit;
      const { rails } = fit;
      /* where a foot cannot all be on the land, as little of it as can be hangs over the edge: it would seem to float */
      const beyond = land ? 0 : points.filter((p) => !inPoly(...p, m.town.poly)).length / points.length;
      const cost = (1 - size) * 10 * TENTH + share * ON_ROAD + (land ? 0 : OFF_LAND * (1 + beyond)) + (rails ? 0 : OFF_LAND);
      if (cost < least) [found, least, over] = [as.raise, cost, share];
    }
    one.k = found;
    /* a pub that no size clears of the rails, or whose place is off its town's land, is drawn small */
    if (!fixed && m.local && m.k === "pub" && (!inPoly(...at, m.town.poly) || !fits(W, { ...m, raise: one.k, front: n && { n } }, at).rails))
      one.k = Math.min(one.k, Math.max(SQUEEZED, Math.ceil((LEAST_PUB / tall(m, 1)) * 1000) / 1000));
    if (over > 0.2) crowded.push(`${m.id}:${Math.round(over * 100)}%`);
  }
  /* Last, what all the nearer ones hide together: those in front of one that hardly shows are drawn smaller where they stand,
     the one that hides most of it first, never so small that they cannot be made out */
  const as = (one, k = one.k) => pictured({ ...one.m, raise: k, front: one.n && { n: one.n }, outline: { ...one.m.outline, shape: one.shape || undefined } }, one.at);
  const floor = (one) => {
    if (one.m.k === "station" || own.get(one.m.id)?.settled) return one.was;
    const least = one.m.local ? (one.m.k === "pub" ? LEAST_PUB : 0) : one.m.k === "church" ? Math.max(LEAST_CHURCH, 0.8 * usual) : 0;
    return Math.min(one.was, Math.max(one.was * KEEP, Math.ceil((least / tall(one.m, 1)) * 1000) / 1000));
  };
  for (const one of placed) one.was = one.k;
  const hard = new Set();
  for (let again = true; again;) {
    again = false;
    for (const back of placed) {
      if (back.m.k === "station") continue;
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

  /* stations whose spot is kept as it was, because the side of the line they settle on is not theirs (Walthamstow Queen's Road's
     building lands across the track beside its new platform, so it stays where it was set) */
  const KEPT = { "station-walthamstow-queens-road": [-36.047, 58.33, 1, 5.45, 0.489, -0.015, 0.725] };
  const spots = {};
  for (const one of placed) {
    const { m, move, real, at, k } = one;
    spots[m.id] = [at[0] - move[0], at[1] - move[1], k, ...(one.station ? [one.station.from, ...one.station.hold] : [])].map((v) => Math.round(v * 1000) / 1000);
    if (KEPT[m.id]) spots[m.id] = KEPT[m.id];
    console.log(`${m.t}\t${m.id}\t${Math.round(Math.hypot(at[0] - real[0], at[1] - real[1]) * 111.2)} m\t${k}`);
  }
  fs.writeFileSync(path.join(ROOT, OUT), `{\n${Object.entries(spots).map(([id, spot]) => `  ${JSON.stringify(id)}: ${JSON.stringify(spot)}`).join(",\n")}\n}\n`);
}

module.exports = { badSettled };

if (require.main === module) main();
