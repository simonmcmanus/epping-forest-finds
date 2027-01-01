#!/usr/bin/env node
// Where each painted building stands in a raised town: npm run settle:places-map writes places-map/data/spots.json, which the
// 3D map is built with. Run it after adding a building or a road, or changing a building's scale, turn, move or shape in
// data/places-map/buildings.json.
//
// Its spot is its real place (with the owner's move), or at most 15 m off it, clear of the roads as they are from close to. With a
// whole town in view a building stands for far more land than from close to, so it is not drawn about its middle but about a point
// of its foot by its road, which stays where it is at every zoom, and it grows away from the road (`hold`, frontage.js). It also
// steps back from a road by as much as that road is painted wider from further off. Both are chosen here for as little of its
// foot on a road with its town in view as can be, without crossing to the other side of one, clear of the rails, on its town's
// land and hiding little of the others; and where that is not enough it is drawn smaller. A line's `settled` fixes that share
// instead. A drinking fountain only steps off the road.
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
/* how much clear of the paint its middle is made, where there is room, and the furthest it may step off its place, in map units */
const [CLEAR, MOST] = [METRE, 15 * METRE];
/* and how far from where its pin is, the owner's move and all, one still stands for its place (buildings.js) */
const AT_PLACE = 24.5 * METRE;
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
/* how much of its foot may be on a carriageway with its town in view, and what more than that weighs */
const [OVER_ROAD, TOO_MUCH, DEEPER] = [0.095, 2, 12];
/* how many times nearer than the town view a building is looked at from, to weigh what of its foot is on a road, and how much */
const SEEN_FROM = [[1, 1], [2, 0.5], [4, 0.4], [12, 0.6]];
/* the most of its foot that may be on a main road, and what is aimed at, as the outlines are rough */
const MOST_ON_ROAD = 0.1;
/* a little of a foot over the edge of the land, at most this share of it, is put up with only where it would else stand in a road.
   More than `SEEN_OVER` of it shows, as if it floated, and a pub is then tried smaller still (`SMALLEST`) */
const [BEYOND, OVERHANG] = [0.3, 1.4];
const [SEEN_OVER, FLOATS] = [0.05, 1.5];
const SMALLEST = [0.3, 0.27, 0.25];
/* how far a building may step from its place to get off the railway, and how near the line it is for that to be asked at all */
const RAIL_STEP = 60 * METRE;
/* how many times nearer than the town view the rails are looked at, as they and the buildings beside them are drawn there */
const RAIL_VIEWS = [1, 1.25, 1.5, 2, 2.5, 3, 4, 5, 7, 9, 12, 20, 40];
/* from the middle of a line: how far a platform beside it reaches, for the line's width, and at the least (scripts/lib/platform-shape.js),
   and how far along the line from its station it goes */
const [PLATFORM_REACH, PLATFORM_LEAST, PLATFORM_LONG] = [2.03, 0.17, 3];
/* the sizes then tried, only where no step clears it: much smaller only where not even a little on a road or a neighbour will do */
const RAIL_SMALLER = [[1, 0.9, 0.8, 0.7, 0.6], [0.5, 0.45, 0.4, 0.35, 0.3]];
/* more of its foot than this off its town's land, with the town in view, and it seems to stand in the air */
const MOSTLY_OFF = 0.25;
/* how high a drinking fountain is seen at the least, in map units */
const SEEN_FOUNTAIN = 0.5505;
/* how far apart the middles of two churches are kept where they can be, in map units */
const APART = 0.6;
/* what hiding another, or being hidden, weighs, and each metre its spot is off its place, against the same on the road */
const [HIDES, SHIFT] = [0.3, 0.5];
/* what a foot that is not clear of the rails weighs: more than any smaller size, less than a building that stands in a road */
const ON_RAIL = 1.2;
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
    ? [m.fixedRealWidth ? [real[0] - dx, real[1] - dy] : platform.on, platform.n.map((v) => v * (side * (-p.v * platform.n[0] + p.u * platform.n[1]) < 0 ? -1 : 1))]
    : [[real[0] - dx, real[1] - dy], [-p.v * side, p.u * side]];
  /* its size and the line's at `z` times the town view, as the map draws them */
  const grown = (z) => m.fixedRealWidth ? 1 : (stature.landmark(z, 0.4, 1) / stature.landmark(1, 0.4, 1)) * (stature.fullSize(m, z, 1) / stature.fullSize(m, 1, 1));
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
  const back = NEAR * stature.line(30, 0.4, 1, 0.3) + (PLATFORM_BACK - NEAR) * BIG;
  const platformBack = (z) => {
    const slim=stature.line(z,0.4,1,0.3);
    return NEAR*slim+(PLATFORM_BACK-NEAR)*Math.max(slim,BIG);
  };
  const least = Math.max(half(30), behind || m.fixedRealWidth ? back : 0) + STATION_GAP;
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
  for (let next = 0.8; next <= 30; next += 0.05) if (!clear(at, next, Math.max(half(next), m.fixedRealWidth ? platformBack(next) : 0) + CLEAR / 4, hold)) z = next + 0.05;
  return { at, hold: [...hold, size], from: z > 0.85 ? rounded(m.fixedRealWidth ? z * 1.08 : z) : 0 };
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

/* A surveyed placement is an explicit editor-owned row in the generated spots format. It is
   used only where a known frontage/footprint cannot be kept by the automatic search. Keeping the
   row in buildings.json, instead of hard-coding a special case or editing the generated file
   alone, makes each adjustment reproducible and independently revertible. */
function validSurveyedSpot(row) {
  if (!Array.isArray(row) || ![3, 4].includes(row.length) && !(row.length >= 7 && (row.length - 7) % 3 === 0)) return false;
  if (!row.every((v) => typeof v === "number" && Number.isFinite(v))) return false;
  const [x, y, k, from = 0, , , tall = 0, ...push] = row;
  if (Math.abs(x) > 5000 || Math.abs(y) > 5000 || k <= 0 || k > 1 || from < 0 || from > 40 || tall < 0) return false;
  return push.every((v, i) => i % 3 !== 2 || Number.isInteger(v) && v >= 0 && v <= 7);
}
function badSurveyedSpots(file) {
  return file.buildings.filter((b) => b.surveyedSpot !== undefined && !validSurveyedSpot(b.surveyedSpot))
    .map((b) => `${b.id}: surveyedSpot must be a valid spots.json row (map x/y, settled share, optional clearFrom and hold/push), not ${JSON.stringify(b.surveyedSpot)}`);
}
function surveyedPlacements(file) {
  const bad = badSurveyedSpots(file);
  if (bad.length) throw new Error(`data/places-map/buildings.json\n${bad.join("\n")}`);
  return new Map(file.buildings.filter((b) => b.surveyedSpot !== undefined).map((b) => [b.id, [...b.surveyedSpot]]));
}

async function main() {
  const [{ buildWorld }, { YAW, CAR }, stature, { roads, headings }, { xy, inPoly }, { lines }, { adjust, parse }, { townSize, screens, fits, footprint, pictured, shows, held, grown, tallAt, SHOWS, TOWN_PPU, CLOSE_AT }, { sites, BIG, NEAR }] = await Promise.all(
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
  const bad = [...badSettled(file), ...badSurveyedSpots(file)];
  if (bad.length) throw new Error(`data/places-map/buildings.json\n${bad.join("\n")}`);
  const surveyedBy = surveyedPlacements(file);
  const own = parse(file);
  adjust(W, own);
  const townFilter = process.env.TOWNS?.split(",");
  const all = [...W.marks, ...W.locals].filter((m) => m.town && (!townFilter || townFilter.includes(m.t))).sort((a, b) => a.id.localeCompare(b.id));
  const ways = roads(all.map((m) => m.id), town, 3);
  const kerb = (kind) => stature.kerb(TOWN_PPU, kind);
  /* from close to, where the roads are near their real width. A drinking fountain stands on the pavement: it steps off the road as
     it is then, or it could not do so within `MOST` */
  const closeKerb = (kind) => stature.kerb(TOWN_PPU * CLOSE_AT, kind);
  const [co, si] = [Math.cos(YAW), Math.sin(YAW)];

  const placed = all.map((m) => {
    const { scale = 1, turn = 0, east = 0, north = 0, flat = false } = own.get(m.id) || {};
    const [x, y] = xy(m.x, m.y);
    const move = [east * METRE, -north * METRE];
    const real = [x + move[0], y + move[1]];
    const shape = !flat && shapes[m.id];
    let station = shape && m.k === "station"
      ? besideLine({ BIG, NEAR, CAR, YAW, footprint, townSize, inPoly, lines, stature }, W, { ...m, sizes: own.get(m.id)?.sizes, spin: turn, outline: { ...m.outline, shape: { ...shape, heading: shape.heading ?? facing[m.id] } } }, real, platforms[m.id]) : null;
    let at = station?.at || cleared(real, ways[m.id].filter(([kind]) => kind <= ROAD), closeKerb);
    const n = shape ? (((shape.heading ?? facing[m.id]) - turn) * Math.PI) / 180 : null;
    /* the land its shape would stand on at its full size */
    const full = shape ? (townSize({ ...m, raise: 1 }, scale) * (shape.size ?? stature.SHAPE_SIZE)) / stature.SHAPE_SIZE : 0;
    const base = m.k === "station" || !shape ? 1 : Math.min(1, Math.sqrt(WIDE / shape.wide), Math.sqrt(LAND[m.local ? "other" : "main"] / (shape.wide * shape.deep * full * full)));
    /* one with a `roadAnchor` in the owner's file keeps its front by that point of its road by itself (frontage.js `roadPosition`) */
    let k = (m.roadAnchor && own.get(m.id)?.settled) || base;
    const surveyed = surveyedBy.get(m.id);
    let hold;
    if (surveyed) {
      const [sx, sy, share, from = 0, hx = 0, hy = 0, h = 0, ...push] = surveyed;
      at = [sx + move[0], sy + move[1]];
      /* Keep the immutable source pin and prevent accidental far-away survey rows. */
      if (Math.hypot(at[0] - x, at[1] - y) > 250 * METRE) throw new Error(`${m.id}: surveyedSpot is more than 250m from its marked place`);
      k = share;
      if (m.k === "station") station = { at, from, hold: [hx, hy, h] };
      else if (surveyed.length >= 7) hold = { by: [hx, hy], at: h / share, push: Array.from({ length: push.length / 3 }, (_, i) => push.slice(i * 3, i * 3 + 3)) };
    }
    return { m, scale, move, marked: [x, y], real, at, shape, station, n: shape ? [Math.sin(n), Math.cos(n)] : null, base, k, surveyed, hold };
  });
  /* what one takes of the picture, drawn `k` of its full size with its middle at `at`: up from the middle of its foot, as it is seen */
  const box = ({ m, scale, shape, n }, k, at) => {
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
  const alone = (one) => one.station || one.m.fountain || one.m.k === "memorial";
  const others = (one) => (alone(one) ? [] : placed.filter((other) => other !== one && other.m.town === one.m.town && !alone(other)));
  /* a church's shape is so much larger than a pub that it can stand over one altogether */
  const covers = (front, back) => front.shape && front.m.k === "church" && screens({ ...front.m, raise: front.k, outline: { shape: front.shape }, front: { n: front.n } }, front.at)(...back.at);
  /* the nearer of two that would hide the other badly is drawn smaller, and a main church that another stands under */
  const hides = (one) => others(one).some((back) => hidden(box(back, back.k, back.at), box(one, one.k, one.at)) > OVER);
  for (const k of SMALLER) for (const one of placed) if (!one.surveyed && one.m.k !== "station" && !one.m.roadAnchor && (hides(one) || others(one).some((other) => covers(one, other)))) one.k = one.base * k;
  const buries = (one) => one.shape && one.m.k === "church" && others(one).some((other) => covers(one, other) || (other.m.local && hidden(box(other, other.k, other.at), box(one, one.k, one.at)) > BURIED));
  for (const k of CHURCH) for (const one of placed) if (!one.surveyed && buries(one) && (!one.m.local || k >= CHURCH[0])) one.k = one.base * k;

  /* a pub stays large enough to stand out, and a main church is not made small to fit */
  const tall = (m, size) => townSize({ ...m, raise: size }, m.scale ?? 1);
  /* a main church starts no lower than the middle pub, however much land its roof then takes */
  const pubs = placed.filter(({ m }) => m.local && m.k === "pub").map(({ m, k }) => tall(m, k)).sort((a, b) => a - b);
  const usual = Math.max(LEAST_CHURCH, pubs[pubs.length >> 1]);
  for (const one of placed) if (!one.surveyed && !one.m.local && one.m.k === "church" && tall(one.m, one.k) < usual) one.k = Math.ceil((usual / tall(one.m, 1)) * 1000) / 1000;
  /* one of a town's others that shares a main one's site keeps its height, or nothing of it shows above that one */
  for (const one of placed)
    if (!one.surveyed && one.shape && one.m.local && others(one).some((main) => !main.m.local && main.m.k === "church" && Math.hypot(main.at[0] - one.at[0], main.at[1] - one.at[1]) < SITE))
      one.k = Math.min(1, Math.sqrt(WIDE / one.shape.wide));
  /* and no lower than its town's drinking fountain, which is not made smaller */
  const large = (m, size) => (m.local ? m.k !== "pub" || tall(m, size) >= LEAST_PUB : m.k !== "church" || tall(m, size) >= LEAST_CHURCH);
  /* Then each is put where its foot by its road stays put and as little of it is on a road with its town in view (`hold`), and made
     to fit there: with as much of its foot off the carriageways, clear of the rails and on its town's land as a size gives, for as
     little made smaller as that takes. Twice over, so that each also goes by where the others have come to stand */
  const holds = (one) => !one.surveyed && !one.station && !one.m.fountain && !one.m.roadAnchor;
  /* how its middle goes from its spot with its town in view, drawn `k` of its full size */
  const stand = (one, k = one.k, z = 1) => {
    if (!one.hold) return one.at;
    const m = { ...one.m, raise: k, front: one.n && { n: one.n }, outline: { ...one.m.outline, shape: one.shape || undefined } };
    const off = held({ ...one.hold, at: one.hold.at * k }, tallAt(m, z), TOWN_PPU * z);
    return [one.at[0] + off[0], one.at[1] + off[1]];
  };
  /* the most of its foot that is on a main road with its town in view, or a step nearer, drawn `k` of its full size */
  const onRoad = (one, k = one.k) => {
    const main = ways[one.m.id].filter(([kind]) => kind < ROAD);
    const as = { ...one.m, raise: k, front: one.n && { n: one.n }, outline: { ...one.m.outline, shape: one.shape || undefined } };
    return Math.max(...[1, 1.5, 2].map((z) => {
      const foot = footprint({ ...as, raise: k * grown(as, z) }, stand(one, k, z));
      return foot.filter((p) => main.some((road) => off(p, road) < stature.kerb(TOWN_PPU * z, road[0]))).length / foot.length;
    }));
  };
  /* and whether it may be drawn `k` of its full size: a smaller one, which draws in towards the point it grows about, puts no more on a road */
  const may = (one, k) => !one.surveyed && (!holds(one) || onRoad(one, k) <= Math.max(MOST_ON_ROAD, onRoad(one)));
  /* draws one `k` of its full size, and puts it anew where that alone would have it on a road; false, and it is as it was, where
     it cannot be drawn so */
  const refused = new Set();
  const shrink = (one, k) => {
    if (may(one, k)) {
      one.k = k;
      return true;
    }
    const was = [one.k, one.at, one.hold];
    settle(one, k);
    if (onRoad(one) <= MOST_ON_ROAD) return true;
    [one.k, one.at, one.hold] = was;
    refused.add(one);
    return false;
  };
  /* the points of its foot that it may grow about, from its middle, for each unit of its height */
  const growAbout = ({ m, shape, n }) => {
    const [nx, ny] = n || [Math.sin(YAW), Math.cos(YAW)];
    const [w, d] = shape ? [shape.wide, shape.deep] : [m.outline.picture[0] / m.outline.picture[1] / stature.SHAPE_SIZE, 0];
    const points = [];
    for (const side of [0, -0.5, 0.5, -1, 1])
      for (const front of d ? [0, 0.5, 1, -0.5, -1] : [0]) points.push([-((front * d * nx) / 2 + (side * w * ny) / 2), -((front * d * ny) / 2 - (side * w * nx) / 2)].map(rounded));
    return points;
  };
  let thorough = false;
  /* how much heavier hiding another weighs where one is put anew to let another show */
  let shy = 1;
  /* and the one whose middle it is then kept away from */
  let under = null;
  const settle = (one, given) => {
    const { m, real, n, shape } = one;
    const fixed = given ?? own.get(m.id)?.settled;
    const [nx, ny] = one.n || [Math.sin(YAW), Math.cos(YAW)];
    const roadsBy = ways[m.id].filter((road) => road[0] <= ROAD && off(real, road) < 5);
    const main = roadsBy.filter(([kind]) => kind < ROAD);
    /* (one whose owner has moved it keeps near enough to its pin to stand for it) */
    const near = (q) => Math.hypot(q[0] - one.marked[0], q[1] - one.marked[1]) <= Math.max(AT_PLACE, Math.hypot(real[0] - one.marked[0], real[1] - one.marked[1]));
    const spots = [near(one.cleared) ? one.cleared : real];
    for (let far = 2.5; far <= 15; far += 2.5)
      for (let i = 0; i < 16; i++) {
        const turn = (i / 16) * 2 * Math.PI;
        const q = [real[0] + Math.cos(turn) * far * METRE, real[1] + Math.sin(turn) * far * METRE].map(rounded);
        if (Math.hypot(q[0] - real[0], q[1] - real[1]) <= MOST && near(q) && roadsBy.every((road) => off(q, road) >= closeKerb(road[0]))
          && !roadsBy.some((road) => off(real, road) > METRE && crosses(real, q, road))) spots.push(q);
      }
    /* the ways back from the roads nearest its place: from one, or from two at a corner */
    const by = [];
    for (const road of [...roadsBy].sort((a, b) => off(one.cleared, a) - off(one.cleared, b))) {
      const [kind, ax, ay, bx, by0] = road;
      const [dx, dy] = [bx - ax, by0 - ay];
      const u = Math.max(0, Math.min(1, ((one.cleared[0] - ax) * dx + (one.cleared[1] - ay) * dy) / (dx * dx + dy * dy || 1)));
      const v = [one.cleared[0] - ax - dx * u, one.cleared[1] - ay - dy * u];
      const d = Math.hypot(...v);
      if (d < 1e-4) continue;
      const push = [rounded(v[0] / d), rounded(v[1] / d), kind];
      if (!by.some(([x, y]) => x * push[0] + y * push[1] > 0.8)) by.push(push);
      if (by.length === 4) break;
    }
    const pushes = [[], ...by.map((p) => [p]), ...by.flatMap((p, i) => by.slice(i + 1).map((q) => [p, q]))];
    /* the point of its foot it may grow about, from its middle, for each unit of its height; a painting's foot is but a line */
    const picture = m.outline.picture;
    const [w, d] = shape ? [shape.wide, shape.deep] : [picture[0] / picture[1] / stature.SHAPE_SIZE, 0];
    const points = growAbout(one);
    const streets = roadsBy.filter(([kind]) => kind === ROAD);
    const lineBy = lines(W, one.cleared);
    const around = others(one).map((o) => box(o, o.k, stand(o)));
    let best = null;
    const sizes = fixed ? [1] : [...FIT, ...(m.local && m.k === "pub" ? SMALLEST : [])].filter((size) => size === 1 || large(m, one.sized * size));
    for (const size of sizes) {
      if (SMALLEST.includes(size) && !(best?.over > SEEN_OVER)) break;
      const raise = fixed || rounded(one.sized * size);
      const least = fixed ? 0 : (1 - size) * 10 * TENTH;
      if (best && least >= best.cost) break;
      const as = { ...m, raise, front: n && { n }, outline: { ...m.outline, shape: shape || undefined } };
      const unit = tallAt({ ...as, raise: 1 }, CLOSE_AT);
      /* its foot about its middle, with its town in view, a step nearer, and from close to */
      /* its foot about its middle, with its town in view, two steps nearer, and from close to */
      const views = SEEN_FROM.map(([z, weight]) => ({ z, weight, tall: tallAt(as, z), foot: footprint({ ...as, raise: raise * grown(as, z) }, [0, 0]), half: (kind) => stature.kerb(TOWN_PPU * z, kind) }));
      const reached = Math.max(...views[0].foot.map((p) => Math.hypot(...p)));
      /* the share of its foot on the paint of `those` roads, or 1 as soon as it is more than `most`, which is then of no use */
      const share = (view, middle, those, most = 1) => {
        const near = those.filter((road) => off(middle, road) < reached + view.half(road[0])).map(([kind, ax, ay, bx, by]) => {
          const [dx, dy] = [bx - ax, by - ay];
          return { ax: ax - middle[0], ay: ay - middle[1], dx, dy, per: 1 / (dx * dx + dy * dy || 1), half: view.half(kind) ** 2 };
        });
        if (!near.length) return 0;
        const { foot } = view;
        let count = 0;
        for (let i = 0; i < foot.length; i++) {
          const [x, y] = foot[i];
          for (const road of near) {
            const [px, py] = [x - road.ax, y - road.ay];
            const u = Math.max(0, Math.min(1, (px * road.dx + py * road.dy) * road.per));
            if ((px - road.dx * u) ** 2 + (py - road.dy * u) ** 2 < road.half) {
              if (++count > most * foot.length) return 1;
              break;
            }
          }
        }
        return count / foot.length;
      };
      let mine = null;
      const weigh = (at, point, push) => {
        const shift = Math.hypot(at[0] - real[0], at[1] - real[1]) * SHIFT;
        const hold = { by: point, at: unit * raise, push };
        let cost = least + shift + push.length * METRE;
        const most = () => Math.min(best?.cost ?? Infinity, mine?.cost ?? Infinity);
        if (cost >= most()) return;
        const middles = [];
        for (const [i, view] of views.entries()) {
          const out = held(hold, view.tall, TOWN_PPU * view.z);
          middles.push([at[0] + out[0], at[1] + out[1]]);
          const share1 = share(view, middles[i], main, (most() - cost) / (ON_ROAD * view.weight));
          cost += share1 * ON_ROAD * view.weight + (share1 > OVER_ROAD ? (TOO_MUCH + (share1 - OVER_ROAD) * DEEPER) * view.weight : 0);
          if (cost >= most()) return;
        }
        cost += share(views[0], middles[0], streets) * ON_ROAD * 0.2 + share(views[views.length - 1], middles[views.length - 1], streets) * ON_ROAD * 0.3;
        /* and it does not go over to the other side of a main road */
        if (main.some((road) => off(real, road) > METRE && crosses(real, middles[0], road))) cost += TOO_MUCH;
        if (cost >= most()) return;
        const drawn = box({ ...one, at }, raise, middles[0]);
        cost += around.reduce((sum, other) => sum + Math.max(0, hidden(other, drawn) - 0.3, hidden(drawn, other) - 0.3), 0) * HIDES * shy;
        if (under) cost += Math.max(0, APART - Math.hypot(middles[0][0] - under[0], middles[0][1] - under[1])) * 4;
        if (cost >= most()) return;
        const { land, rails } = fits(W, as, middles[0], lineBy);
        let over = 0;
        /* where a foot cannot all be on the land, as little of it as can be hangs over the edge: it would seem to float */
        if (!land) {
          const beyond = views[0].foot.filter(([x, y]) => !inPoly(middles[0][0] + x, middles[0][1] + y, m.town.poly)).length / views[0].foot.length;
          const inside = inPoly(...middles[0], m.town.poly);
          cost += inside && beyond <= BEYOND ? (beyond > SEEN_OVER ? FLOATS : 0) + OVERHANG + beyond * 2 : OFF_LAND * (1 + beyond + (inside ? 0 : 1));
          over = beyond;
        }
        if (!rails) cost += ON_RAIL;
        if (cost < most()) mine = { cost, over, raise, at, hold: { by: point, at: rounded(unit), push }, point, push };
      };
      /* the point and the steps back are tried at a few spots, then the best of those at every spot, and the others again there */
      const about = (at) => { for (const point of points) for (const push of pushes) weigh(at, point, push); };
      for (const at of [spots[0], ...spots.filter((_, i) => i % 17 === 8)]) about(at);
      if (mine) {
        for (const at of spots) weigh(at, mine.point, mine.push);
        about(mine.at);
      }
      /* and where that leaves it in a road, everything at every spot */
      if (thorough && (!mine || mine.cost >= TOO_MUCH * SEEN_FROM[1][1])) for (const at of spots.filter((_, i) => i % 2 === 0)) about(at);
      if (mine && (!best || mine.cost < best.cost)) best = mine;
    }
    [one.k, one.at, one.hold] = [best.raise, best.at, best.hold];
    if (process.env.ONLY) console.log(m.id, best, tall(m, best.raise), one.sized, fits(W, { ...m, raise: best.raise, front: n && { n } }, stand(one)));
  };
  const bare = placed.filter((one) => one.m.fountain).filter((one) => ways[one.m.id].some((road) => road[0] <= ROAD && off(one.at, road) < closeKerb(road[0])));
  if (bare.length) console.log(`fountains still on the road: ${bare.map((one) => one.m.id).join(" ")}`);
  /* Last of all, off the railway: none of its foot on the rails, under a train or on a platform, however near it is seen from */
  const offRails = () => {
    const [from, on] = [(p, [x, y]) => {
      const s = Math.max(0, Math.min(p.long, (x - p.x) * p.u + (y - p.y) * p.v));
      return Math.hypot(x - p.x - p.u * s, y - p.y - p.v * s);
    }, (one) => ({ ...one.m, front: one.n && { n: one.n }, outline: { ...one.m.outline, shape: one.shape || undefined } })];
    const footAt = (one, z) => {
      const as = on(one);
      return footprint({ ...as, raise: one.k * grown(as, z) }, stand(one, one.k, z));
    };
    /* the first view in which it is on the railway, or null */
    const over = (one, pieces) => RAIL_VIEWS.find((z) => {
      const slim = stature.line(z, 0.4, 1, 0.3);
      const rails = (CAR.lane + (CAR.W / 2) * CAR.K) * slim;
      const platform = Math.max(PLATFORM_REACH * slim, PLATFORM_LEAST);
      const foot = footAt(one, z);
      /* what is further from its middle than any of its foot reaches need not be asked about for each place of the foot */
      const middle = foot.reduce(([x, y], q) => [x + q[0] / foot.length, y + q[1] / foot.length], [0, 0]);
      const reach = Math.max(...foot.map((q) => Math.hypot(q[0] - middle[0], q[1] - middle[1])));
      return pieces.some((p) => {
        const least = p.stop < PLATFORM_LONG * slim ? Math.max(rails, platform) : rails;
        return from(p, middle) < reach + least && foot.some((q) => from(p, q) < least);
      });
    }) ?? null;
    const corners = (foot) => [foot[0], foot[64], foot[65], foot[1]];
    const inside = (a, b) => a.filter(([x, y]) => inPoly(x, y, corners(b))).length / a.length;
    /* a station's foot, as it is from close to (besideLine) */
    const stationFoot = (one, z = 12) => {
      const as = on(one);
      const [x, y, size] = one.station.hold;
      const by = (stature.landmark(z, 0.4, 1) / stature.landmark(1, 0.4, 1)) * (stature.fullSize(one.m, z, 1) / stature.fullSize(one.m, 1, 1));
      const unit = (townSize(one.m, one.m.scale ?? 1) * by * (one.shape.size ?? stature.SHAPE_SIZE)) / stature.SHAPE_SIZE;
      return footprint({ ...as, raise: (one.m.raise || 1) * by }, [one.at[0] + x * (unit - size), one.at[1] + y * (unit - size)]);
    };
    /* how much of it lies over the others and the stations, with the town in view and from close to */
    const crowds = (one) => placed.reduce((sum, other) => {
      if (other === one || other.m.town !== one.m.town || Math.hypot(other.at[0] - one.at[0], other.at[1] - one.at[1]) > 4) return sum;
      return sum + (other.station ? [12] : [1, 12]).reduce((most, z) => {
        const [mine, theirs] = [footAt(one, z), other.station ? stationFoot(other) : footAt(other, z)];
        return most + inside(mine, theirs) + inside(theirs, mine);
      }, 0);
    }, 0);
    const picture = (one) => pictured({ ...on(one), raise: one.k }, stand(one));
    const seenPast = (one) => shows(picture(one), others(one).map(picture));
    /* a main road that lies between its place and where its middle is, spot or drawn */
    const across = (one) => ways[one.m.id].filter((road) => off(one.real, road) > METRE
      && ((road[0] <= ROAD && crosses(one.real, one.at, road)) || (road[0] < ROAD && crosses(one.real, stand(one), road)))).length;
    /* does its foot hang mostly off its town's land with the town in view, or its middle past it at all? */
    const hangs = (one) => {
      const foot = footAt(one, 1);
      return !inPoly(...stand(one), one.m.town.poly) || foot.filter(([x, y]) => !inPoly(x, y, one.m.town.poly)).length > foot.length * MOSTLY_OFF;
    };
    const stranded = [];
    const moved = [];
    /* the largest first, as the hardest to fit */
    const list = placed.filter((one) => !one.station && !one.surveyed).sort((a, b) => townSize(b.m, b.m.scale ?? 1) * b.k - townSize(a.m, a.m.scale ?? 1) * a.k);
    for (const one of list.filter((o) => !process.env.ONLY || process.env.ONLY.split(",").includes(o.m.id))) {
      const pieces = lines(W, one.at).flatMap((line) => line.pieces);
      const hung = hangs(one) || (process.env.ONTO || "").split(",").includes(one.m.id);
      if (!hung && (!pieces.length || over(one, pieces) === null)) continue;
      const close = pieces.filter((p) => from(p, one.at) < 4);
      const nearest = (close.length ? close : pieces).map((p) => [from(p, one.real), p]).sort((a, b) => a[0] - b[0])[0]?.[1];
      if (!hung && !nearest) continue;
      /* straight away from the line, to the side of it that its place is on */
      const sign = nearest && (one.real[0] - nearest.x) * -nearest.v + (one.real[1] - nearest.y) * nearest.u < 0 ? -1 : 1;
      /* one that hangs off the land goes towards the middle of it instead */
      const inward = [one.m.town.c[0] - one.at[0], one.m.town.c[1] - one.at[1]];
      const away = hung ? inward.map((v) => v / (Math.hypot(...inward) || 1)) : [-nearest.v * sign, nearest.u * sign];
      /* straight away first, and then a little to either side of that */
      const slants = (hung ? [0, 0.6, -0.6, 1.2, -1.2, 1.8, -1.8] : [0, 0.6, -0.6]).map((a) => [away[0] * Math.cos(a) - away[1] * Math.sin(a), away[0] * Math.sin(a) + away[1] * Math.cos(a)]);
      const was = { seen: seenPast(one), k: one.k, at: one.at, hold: one.hold, road: onRoad(one), crowd: crowds(one), across: across(one), land: fits(W, { ...on(one), raise: one.k }, stand(one)).land };
      const unit = tallAt({ ...on(one), raise: 1 }, CLOSE_AT);
      const holds = one.hold ? [was.hold, ...growAbout(one).map((by) => ({ by, at: unit, push: [] }))] : [null];
      let found = false;
      /* How it may go: a step from its spot, and, as the line is drawn wider the further off it is seen from, a step back from the line
         that grows as that does (`push`, frontage.js `held`): `[step, way, back]`, the least of a move first */
      const back = stature.kerb(TOWN_PPU, 1) - stature.kerb(TOWN_PPU * CLOSE_AT, 1);
      const goes = [];
      for (const more of one.hold ? [0, 1.5, 3, 4.5, 6, 8] : [0])
        for (let d = 0; d <= RAIL_STEP + 1e-9; d += 2 * METRE) for (const [w, way] of slants.entries()) if (d || !w) goes.push([d, way, more, d + more * back + w * 4 * METRE]);
      goes.sort((a, b) => a[3] - b[3]);
      /* What gives way, a little at a time, until it is off the rails, which never does: `[sizes, over its neighbours, more over a main
         road than it was, as large as it must be to be made out, across a road, anywhere at all]`. It stays out of the roads for
         longer than it stays its own size */
      const [big, small] = RAIL_SMALLER;
      const tiers = [[big, 0.05, 0, true], [big, 0.3, 0, true], [small, 0.05, 0, true], [small, 0.5, 0, true],
        [big, 0.3, 0, true, true], [small, 0.5, 0, true, true], [big, 0.5, 0.5, true, true], [small, 0.5, 0.5, true, true], [small, 1, 1, false, true, true]];
      /* one that hangs off the land is never put on a road for it: it is drawn smaller */
      const onLand = [[big, 0.05, 0, true], [big, 0.3, 0, true], [small, 0.05, 0, true], [small, 0.5, 0, true], [big, 0.3, 0, true, true], [small, 0.5, 0, true, true],
        [big, 0.5, 0, false], [big, 0.5, 0, false, true], [small, 0.5, 0, false], [small, 0.5, 0, false, true], [small, 1, 1, false, true, true]];
      for (const [sizes, over_, road, seen, cross, anywhere] of hung ? onLand : tiers) {
        for (const size of sizes) {
          const k = rounded(was.k * size);
          if (seen && size < 1 && !large(one.m, k)) continue;
          /* a drinking fountain is kept at the height that it is seen at */
          if (one.m.fountain && size < 1) continue;
          for (const [d, way, more] of goes) {
            const at = [was.at[0] + way[0] * d, was.at[1] + way[1] * d].map(rounded);
            if (Math.hypot(at[0] - one.real[0], at[1] - one.real[1]) > RAIL_STEP) continue;
            /* a fountain stays out of every road as it is painted from close to */
            if (one.m.fountain && !anywhere && ways[one.m.id].some((r) => r[0] <= ROAD && off(at, r) < closeKerb(r[0]))) continue;
            for (const hold of holds) {
              const push = hold && (more ? [...hold.push, [rounded(away[0] * more), rounded(away[1] * more), 1]] : hold.push);
              Object.assign(one, { k, at, hold: hold && { ...hold, push, at: hold === was.hold ? hold.at : unit } });
              if ((hung && !anywhere ? !fits(W, { ...on(one), raise: k }, stand(one)).land : hangs(one)) || over(one, close) !== null || (!cross && across(one) > was.across) || onRoad(one) > Math.max(MOST_ON_ROAD, was.road) + road) continue;
              if (crowds(one) > was.crowd + over_) continue;
              /* and it can still be seen past the nearer ones, and tapped */
              if (!anywhere && seenPast(one) < Math.min(SHOWS, was.seen) && !one.m.fountain) continue;
              /* its middle never leaves the land, and its foot does only where there is nothing else for it */
              if (!anywhere && (!inPoly(...stand(one), one.m.town.poly) || (!cross && was.land && !fits(W, { ...on(one), raise: k }, stand(one)).land))) continue;
              found = true;
              break;
            }
            if (found) break;
          }
          if (found) break;
        }
        if (found) break;
      }
      if (!found) {
        Object.assign(one, { k: was.k, at: was.at, hold: was.hold });
        stranded.push(one.m.id);
        continue;
      }
      moved.push(one);
      console.log(`off the ${hung ? "edge" : "rails"}\t${one.m.id}\t${Math.round(Math.hypot(one.at[0] - was.at[0], one.at[1] - was.at[1]) / METRE)} m further, ${Math.round(Math.hypot(one.at[0] - one.real[0], one.at[1] - one.real[1]) / METRE)} m from its place\t${was.k} -> ${one.k}`);
    }
    if (stranded.length) console.log(`still on the rails: ${stranded.join(" ")}`);
    return moved;
  };
  /* a building's line of the file */
  const row = (one) => {
    if (one.surveyed) return [...one.surveyed];
    const { move, at, k } = one;
    const about = one.station ? [one.station.from, ...one.station.hold] : one.hold ? [0, ...one.hold.by, one.hold.at * k, ...one.hold.push.flat()] : [];
    return [at[0] - move[0], at[1] - move[1], k, ...about].map((v) => Math.round(v * 1000) / 1000);
  };
  const write = (spots) => fs.writeFileSync(path.join(ROOT, OUT), `{\n${Object.entries(spots).sort(([a],[b]) => a.localeCompare(b)).map(([id, spot]) => `  ${JSON.stringify(id)}: ${JSON.stringify(spot)}`).join(",\n")}\n}\n`);
  /* `RAILS_ONLY=1`: everything stays where the file has it, but for what is on the railway */
  if (process.env.RAILS_ONLY) {
    const spots = JSON.parse(read(OUT));
    for (const one of placed) {
      if (one.surveyed) { spots[one.m.id] = row(one); continue; }
      const [x, y, k, , bx, by, tall, ...push] = spots[one.m.id];
      [one.at, one.k] = [[x + one.move[0], y + one.move[1]], k];
      if (one.station) one.station = { ...one.station, from: spots[one.m.id][3], hold: spots[one.m.id].slice(4) };
      else if (tall !== undefined) one.hold = { by: [bx, by], at: tall / k, push: Array.from({ length: push.length / 3 }, (_, i) => push.slice(i * 3, i * 3 + 3)) };
    }
    for (const one of offRails()) spots[one.m.id] = row(one);
    if (!process.env.DRY) write(spots);
    return;
  }
  for (const one of placed) [one.cleared, one.sized] = [one.at, one.k];
  for (let pass = 0; pass < 2; pass++, thorough = true) for (const one of placed) if (holds(one) && (!process.env.ONLY || process.env.ONLY.split(",").includes(one.m.id))) settle(one);
  /* a pub that no size clears of the rails, or whose place is off its town's land, is drawn small */
  for (const one of placed.filter(holds)) {
    const { m, n } = one;
    if (own.get(m.id)?.settled || !m.local || m.k !== "pub") continue;
    if (inPoly(...one.at, m.town.poly) && fits(W, { ...m, raise: one.k, front: n && { n } }, stand(one)).rails) continue;
    const small = Math.max(SQUEEZED, Math.ceil((LEAST_PUB / tall(m, 1)) * 1000) / 1000);
    if (one.k <= small) continue;
    const [sized, was, road] = [one.sized, [one.k, one.at, one.hold], onRoad(one)];
    one.sized = Math.min(one.sized, small);
    settle(one);
    /* but not where that puts it on a road: better over the rails */
    if (onRoad(one) > Math.max(OVER_ROAD, road)) [one.sized, one.k, one.at, one.hold] = [sized, ...was];
  }
  /* Last, what all the nearer ones hide together: those in front of one that hardly shows are drawn smaller where they stand,
     the one that hides most of it first, never so small that they cannot be made out */
  const as = (one, k = one.k) => pictured({ ...one.m, raise: k, front: one.n && { n: one.n }, outline: { ...one.m.outline, shape: one.shape || undefined } }, stand(one, k));
  const floor = (one) => {
    if (one.surveyed || one.m.k === "station" || own.get(one.m.id)?.settled) return one.was;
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
      const [front] = near.filter((o) => o.k > floor(o) && !refused.has(o)).map((o) => [o, shows(mine, [as(o)]), shows(mine, [as(o, floor(o))])])
        .filter(([, now, then]) => then > now).sort((a, b) => a[1] - b[1]);
      if (!front) { hard.add(back); continue; }
      shrink(front[0], Math.max(floor(front[0]), rounded(front[0].k * 0.95)));
      again = true;
    }
  }
  for (const back of [...hard].filter((one) => one.m.local && one.m.k === "pub"))
    for (const front of others(back).filter((o) => !o.m.local && o.m.k === "church")) {
      const least = Math.ceil(((HEMMED * usual) / tall(front.m, 1)) * 1000) / 1000;
      let k = front.k;
      const then = () => shows(as(back), others(back).map((o) => as(o, o === front ? k : o.k)));
      while (k > least && then() < SHOWS) k = Math.max(least, rounded(k * 0.95));
      if (then() < SHOWS || !may(front, k)) continue;
      front.k = k;
      hard.delete(back);
    }
  /* a drinking fountain is drawn lower than every pub of its town, and so smaller where one there has been made small */
  const seenHigh = ({ m, k }) => {
    const shape = !m.flat && shapes[m.id];
    return (tall(m, k) * (shape ? (shape.size ?? stature.SHAPE_SIZE) * shape.high : 1)) / stature.SHAPE_SIZE;
  };
  for (const one of placed.filter(({ m, surveyed }) => m.fountain && !surveyed)) {
    const lowest = Math.min(...placed.filter(({ m }) => m.local && m.k === "pub" && m.t === one.m.t).map(seenHigh));
    const unit = seenHigh({ ...one, k: 1 });
    one.k = Math.min(one.k, Math.max(Math.ceil((SEEN_FOUNTAIN / unit) * 1000) / 1000, rounded((lowest - 0.001) / unit)));
  }
  /* one with a single building drawn all but on top of it, so that a tap on it may be taken by that one: the one before it is put
     further from it, if there is such a place off the roads for it */
  const shown = (back) => shows(as(back), others(back).map((o) => as(o)));
  const apart = (a, b) => Math.hypot(...[0, 1].map((k) => stand(a)[k] - stand(b)[k]));
  for (const back of placed.filter((one) => holds(one) && !one.m.local === false && one.m.k === "church")) {
    for (const front of others(back).filter((o) => holds(o) && !o.m.local && o.m.k === "church" && apart(o, back) < APART / 2)) {
      const [was, before, itself] = [[front.k, front.at, front.hold], apart(front, back), shown(front)];
      [shy, under] = [20, stand(back)];
      settle(front, front.k);
      [shy, under] = [1, null];
      if (onRoad(front) > MOST_ON_ROAD || apart(front, back) <= before + 0.1 || shown(front) < Math.min(itself, AIM)) [front.k, front.at, front.hold] = was;
    }
  }
  if (hard.size) console.log(`still mostly hidden: ${[...hard].map((one) => one.m.id).join(" ")}`);
  for (const one of placed) if (one.k < one.was) console.log(`shrunk\t${one.m.id}\t${one.was} -> ${one.k}\t${Math.round((1 - one.k / one.was) * 100)}%`);

  const crowded = placed.filter((one) => holds(one) && onRoad(one) > MOST_ON_ROAD).map((one) => `${one.m.id}:${Math.round(onRoad(one) * 100)}%`);
  if (crowded.length) console.log(`foot still on the road: ${crowded.join(" ")}`);

  /* stations whose spot is kept as it was, because the side of the line they settle on is not theirs (Walthamstow Queen's Road's
     building lands across the track beside its new platform, so it stays where it was set) */
  const KEPT = { "station-walthamstow-queens-road": [-36.047, 58.33, 1, 5.45, 0.489, -0.015, 0.725] };
  offRails();
  const spots = process.env.TOWNS ? JSON.parse(read(OUT)) : {};
  for (const one of placed) {
    const { m, real, at, k } = one;
    spots[m.id] = row(one);
    if (!one.surveyed && KEPT[m.id]) spots[m.id] = KEPT[m.id];
    console.log(`${m.t}\t${m.id}\t${Math.round(Math.hypot(at[0] - real[0], at[1] - real[1]) * 111.2)} m\t${k}`);
  }
  if (process.env.ONLY) return;
  write(spots);
}

module.exports = { badSettled, badSurveyedSpots, surveyedPlacements, validSurveyedSpot };

if (require.main === module) main();
