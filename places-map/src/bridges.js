/* Where a street or a path meets the railway and which is on top (data/rail-crossings.json, from OpenStreetMap's bridges,
   made by scripts/build-rail-crossings.js): the road's bridge over the line, the line's over the road, the footbridge and
   the level crossing.

   The road on a deck is painted by the land's own material, from the very place of the painting that lies under it, so it is
   the road: as wide, the same colour by day and night, with its edges and its middle line. The walls are one shape for all of a
   town. Both are placed here, again whenever the line or the trains are drawn larger or smaller */
import * as T from 'three';
import ROWS from '../data/rail-crossings.json';
import { BED, CAR, GH, GW, PAD } from './constants.js';
import { box, chaikin, clamp, distLine, fine, inPoly, smooth } from './util.js';
import { PICTURE, wide } from './stature.js';
import { FLOOR, REACH, deepAt, halfAt, cut } from './cutting.js';
import { LEVEL_BRIDGES } from 'places-map:story';
import { stationFootbridge, stationBridgeFaces, stationBridgeDimensions } from './station-footbridges.js';

/* half the width of the line's bed and how long a ramp is, at a line's full width. A train is 1.66 high with its wheels and
   roof (carriages.js) and its outer side is 0.87 of the way to the edge of the bed. A road's deck is `THICK`, and the crown of
   its hump is only as high as lets a train through */
const HALF = 1.6,
  RAMP = 8.4,
  /* where it is built up beside the road: short, about as long as a bridge needs to be */
  SHORT = 4.8,
  ROOF = 1.66,
  TRAIN = 0.87,
  THICK = 0.1,
  /* how far out a bank reaches for its height, and never more than half the road's width */
  SPREAD = 0.4,
  /* a ramp is this many times as long as its bridge is high at least: then a road is never steeper than 6 degrees */
  GENTLE = 15.2,
  /* how far inside the town's outline all of a bridge stays, for the rounded rim */
  MARGIN = 0.15,
  /* a road's bridge is at most this much wider than its road, to each side */
  OUTER = 0.18,
  /* how near the outline a footbridge, a way under the line or a level crossing may be and still be drawn: as far as it reaches */
  CLEAR = { foot: 2.4, under: 1.4, level: 1.4 },
  /* a road that turns by more than this at one point has its ramp end there */
  SHARP = Math.cos((40 * Math.PI) / 180);
const BRICK = '#9d6248',
  SHADED = '#7d4d3a',
  STONE = '#d9ccae',
  IRON = '#4d6355',
  DARK = '#2a241f';

export const CROSSINGS = ROWS.map(([town, how, kind, x, y, dx, dy, slant, name, way, grass, built]) => ({ town, how, kind, x, y, dx, dy, slant, name, way, grass, built }));
/* A road with no room for a ramp stays level, with a hump hardly seen, and the train goes under it: it is cut away over the
   deck, and sinks on its way there (`trainsUnder`). Half the hump's length, its height, the parapet's on it (with a train as
   large as `big`), the most the train sinks and the fewest units it takes, the slope of that, and a station this near stops it */
const LEVEL = 3,
  HUMP = 0.19,
  RAILS = 0.11,
  PARAPET = 0.42,
  SINK = 0.6,
  DIP = 4,
  STEEP = Math.tan((8 * Math.PI) / 180),
  BY_STATION = 2.5,
  /* a level bridge is this far inside its town's edge at least. Its road crosses the line at `ACROSS` or more (the sine of
     35 degrees) and runs on `ON` each way on its own line: else it would not read as a road going over */
  INLAND = 1,
  ACROSS = Math.sin((35 * Math.PI) / 180),
  ON = 1.4,
  MOST = 20,
  /* a footbridge is drawn only where the line is this far down: on flat ground its stairs make a great grey block */
  SUNK = 0.4,
  /* a level crossing's road: just over the track, which is painted at 0.09, and under a train's wheels (`BED`). And half the
     width of the track's bed, ballast and verge, at a line's full width */
  LEVELLED = 0.094,
  VERGE = 1.75;
/* the level ones, and for the trains' shader: [x, z, the road's normal], [the line's way, half the deck's width, how deep] */
let level = [];
const UNDER = { decks: { value: Array.from({ length: MOST }, () => new T.Vector4()) }, lines: { value: Array.from({ length: MOST }, () => new T.Vector4()) }, reaches: { value: new Float32Array(MOST) } };

/* the line goes down into its cuttings (cutting.js), and each crossing learns how deep it is under it */
export function cuttings(W) {
  /* over a tunnel there is only the road */
  const by = (c, open) => W.routes.some((r) => (open ? r.up : r.p).some((p) => Math.hypot(p[0] - c.x, p[1] - c.y) < 0.6));
  for (const c of CROSSINGS) c.buried = by(c) && !by(c, true);
  const fitted = (list) => {
    cut(W, list);
    for (const c of CROSSINGS) {
      c.deep = deepAt(W, c);
      c.line = lineBy(W, c.x, c.y).dir;
      fit(W.townOf([c.x, c.y]), c);
    }
    apart(CROSSINGS.filter((c) => c.how === 'over' && !c.none));
  };
  fitted(CROSSINGS);
  /* no cutting without a bridge: where none of those it was dug for is drawn, the line stays on the ground */
  const bare = new Set(
    W.routes.flatMap((r) => (r.dips || []).filter((m) => m.c.none && !r.dips.some((n) => !n.c.none && n.town === m.town && Math.abs(n.at - m.at) < REACH)).map((m) => m.c)),
  );
  if (bare.size) fitted(CROSSINGS.filter((c) => !bare.has(c)));
  /* the homepage draws its train too large to go under a bridge with no room to rise: there the road is the painted one, and the train goes over it */
  if (!LEVEL_BRIDGES) for (const c of CROSSINGS) if (c.flat) c.none = true;
  level = CROSSINGS.filter((c) => c.flat && !c.none).slice(0, MOST);
  for (const c of level) {
    /* the way across the road where the line meets it */
    const [from, to] = [along(c).at(-0.4), along(c).at(0.4)];
    const l = Math.hypot(to[0] - from[0], to[1] - from[1]) || 1;
    c.side = [-(to[1] - from[1]) / l, (to[0] - from[0]) / l];
    c.station = W.routes.some((r) => r.stops.some((s) => Math.hypot(...W.where(r, s).map((v, i) => v - [c.x, c.y][i])) < BY_STATION));
  }
}
/* How each level bridge takes a train, with the line as wide as `slim` and a train as large as `big`, and fills the shader's
   numbers with it: the train is not drawn within `half` of the road's middle, and has sunk `sink` there, from `reach` away */
export function trainsUnder(slim, big, mapped) {
  return level.map((c, i) => {
    const up = raised(c, slim, mapped),
      { high } = hump(c, slim, big, up),
      wall = PARAPET * big * up,
      half = halfRoad(c.kind, 20) + 0.07;
    /* beside a station the platforms stay where they are, and the train with them */
    const sink = c.station ? 0 : Math.min(SINK, Math.max(0, BED + ROOF * big - (c.deep || 0) * slim - high - wall)) * up,
      reach = Math.max(DIP, (1.05 * sink) / STEEP);
    UNDER.decks.value[i].set(c.x, c.y, c.side[0], c.side[1]);
    UNDER.lines.value[i].set(c.line[0], c.line[1], up > 0.5 ? half : 0, sink);
    UNDER.reaches.value[i] = reach;
    return { c, half, sink, reach, wall, station: c.station };
  });
}
/* how many level bridges cut a train down as it goes through, for a test to read */
export const sinking = () => level.length;
/* Has these materials of the carriages and their shadows go under the level bridges: no new draw, a few numbers */
export function goUnder(materials) {
  const head = `uniform vec4 decks[${MOST}],lines[${MOST}];uniform float reaches[${MOST}];varying vec2 onLand;`;
  for (const m of new Set(materials)) {
    const was = m.onBeforeCompile;
    m.onBeforeCompile = (s, R) => {
      was?.(s, R);
      Object.assign(s.uniforms, UNDER);
      s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\n${head}`).replace('#include <project_vertex>', `#include <project_vertex>
        {vec4 w=modelMatrix*instanceMatrix*vec4(transformed,1.);onLand=w.xz;float sunk=0.;
        for(int i=0;i<${MOST};i++){vec2 d=w.xz-decks[i].xy;if(lines[i].w<=0.||abs(d.x*lines[i].y-d.y*lines[i].x)>1.2)continue;
          sunk=max(sunk,lines[i].w*(1.-smoothstep(lines[i].z,lines[i].z+reaches[i],abs(dot(d,decks[i].zw)))));}
        w.y-=sunk;gl_Position=projectionMatrix*viewMatrix*w;}`);
      s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\n${head}`).replace('#include <alphatest_fragment>', `#include <alphatest_fragment>
        for(int i=0;i<${MOST};i++){vec2 d=onLand-decks[i].xy;if(lines[i].z>0.&&abs(dot(d,decks[i].zw))<lines[i].z&&abs(d.x*lines[i].y-d.y*lines[i].x)<1.2)discard;}`);
    };
    m.customProgramCacheKey = () => 'under';
  }
}
/* Would a footbridge's deck or stairs, at the size they are seen whole (they fade as the line grows past it), lie on a road that goes over the line: on
   its bridge, on a level crossing or on the painted road */
function onRoad(c) {
  const { over, w, run } = footSize(c, 0.25, 0.25);
  const roads = CROSSINGS.filter((o) => o.kind < 6 && ['over', 'level', 'unsaid'].includes(o.how) && Math.hypot(o.x - c.x, o.y - c.y) < 8);
  if (!roads.length) return false;
  /* the deck, and each flight with its landing */
  const parts = [[-over, over, -w, w], [over, over + 2 * w, -w, w + run], [-over - 2 * w, -over, -w - run, w]];
  return roads.some((road) => {
    const { at } = along(road),
      half = halfRoad(road.kind, 20);
    for (let d = -5; d <= 5; d += 0.05) {
      const [x, y] = at(d);
      const a = (x - c.x) * c.dx + (y - c.y) * c.dy,
        q = (y - c.y) * c.dx - (x - c.x) * c.dy;
      if (parts.some(([a0, a1, q0, q1]) => a > a0 - half && a < a1 + half && q > q0 - half && q < q1 + half)) return true;
    }
    return false;
  });
}
/* a footbridge over the line: how high its deck is, how far it reaches to each side, half its width and how far its stairs go */
function footSize(c, slim, big, up = 1, g = 1) {
  const h = Math.max(0.1, BED + (ROOF + 0.12) * big - (c.deep || 0) * slim) * up;
  return { h, over: Math.max(HALF, halfAt(c.deep || 0)) * c.slant * slim, w: 0.42 * slim * g, run: Math.max(1.2 * slim, 2.4 * h) };
}
/* What of a crossing there is room for in its town: nothing of it hangs over the town's edge. A road's bridge has `room` each way
   along its road, and is not there at all (`none`) where that is too little to be gentle: the road stays flat */
function fit(town, c) {
  const inner = ([x, y], by) => inPoly(x, y, town.poly) && distLine(x, y, town.poly, true) >= by;
  c.room = undefined;
  c.flat = false;
  c.none = !town || c.buried || (c.how !== 'over' && !inner([c.x, c.y], CLEAR[c.how] ?? 0));
  if (c.how === 'foot' && !stationFootbridge(c)) c.none ||= (c.deep || 0) < SUNK || onRoad(c);
  if (c.how !== 'over' || c.none) return;
  const { at, ends } = along(c),
    wide = halfRoad(c.kind, 20) + OUTER;
  const reach = (far, i) => {
    let a = 0;
    while (a < far && [-wide, 0, wide].every((q) => inner(at((i ? 1 : -1) * Math.min(far, a + 0.1), q), MARGIN))) a += 0.1;
    return Math.min(a, far);
  };
  c.room = ends.map(reach);
  const h = hump(c, 0.45, 0.45);
  c.none = Math.min(...h.ends) < Math.max(h.span * 1.2, GENTLE * h.high - 0.01);
  /* no room for a ramp: it stays level, unless it is by the town's edge */
  if (c.none && inner([c.x, c.y], INLAND)) {
    c.flat = true;
    const [from, to] = [at(-0.4), at(0.4)],
      [u, v] = [to[0] - from[0], to[1] - from[1]];
    const across = Math.abs(u * c.line[1] - v * c.line[0]) / (Math.hypot(u, v) || 1);
    /* never straight on past the road's end */
    c.none = across < ACROSS || Math.min(...ends) < ON || Math.min(...c.room) < 1;
  }
}
/* Where two bridges would touch, parapet on parapet, only the larger road's is there: of two alike, the one whose road runs
   on further */
function apart(list) {
  const run = (c) => Math.min(...along(c).ends);
  const kept = [];
  for (const c of list.sort((a, b) => a.kind - b.kind || run(b) - run(a))) {
    const { ends } = hump(c, 0.45, 0.45),
      { at } = along(c);
    const mine = [];
    for (let a = -Math.min(DECK, ends[0]); a <= Math.min(DECK, ends[1]); a += 0.1) mine.push(at(a));
    const half = halfRoad(c.kind, 20) + OUTER;
    const touches = kept.find((k) => mine.some(([x, y]) => k.points.some(([u, v]) => Math.hypot(x - u, y - v) < half + k.half)));
    if (touches) c.none = true;
    else kept.push({ points: mine, half });
  }
}
/* a road's own line as far as it goes without turning sharply, from the crossing both ways */
function straightish(c, p) {
  let near = 1;
  for (let i = 2; i < p.length; i++) if (distLine(c.x, c.y, [p[i - 1], p[i]], false) < distLine(c.x, c.y, [p[near - 1], p[near]], false)) near = i;
  const turns = (i) => {
    const [u, v] = [[p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]], [p[i + 1][0] - p[i][0], p[i + 1][1] - p[i][1]]];
    return u[0] * v[0] + u[1] * v[1] < SHARP * Math.hypot(...u) * Math.hypot(...v);
  };
  let [from, to] = [near - 1, near];
  while (from > 0 && !turns(from)) from--;
  while (to < p.length - 1 && !turns(to)) to++;
  return p.slice(from, to + 1);
}

/* how much of its height a bridge has: from the view of a town out to all of the forest it sinks into the painted road
   (`mapped`, 0 to 1, stature.js). Footbridges and those of service lanes are there from close to only */
const raised = (c, slim, mapped) => (1 - smooth(0, 0.8, mapped)) * (c.kind >= 5 ? 1 - smooth(0.25, 0.42, slim) : 1);
/* The line a road's bridge follows: the road's own (`way`, x and y in turn), or straight on. `at(a, q)` is the point `a`
   along it from the crossing and `q` across it, `near(x, y)` is where [x, y] is in the same two numbers, and `ends` is how
   far it goes each way */
const paths = new WeakMap();
export function along(c) {
  if (paths.has(c)) return paths.get(c);
  const own = c.way ? Array.from({ length: c.way.length / 2 }, (_, i) => [c.way[2 * i], c.way[2 * i + 1]]) : [[c.x - c.dx * 20, c.y - c.dy * 20], [c.x + c.dx * 20, c.y + c.dy * 20]];
  /* a level crossing's road is the painted road itself, so its line is not smoothed away from it */
  const p = c.how === 'level' ? straightish(c, own) : chaikin(c.way ? straightish(c, own) : own, false, 3);
  const cum = [0];
  for (let i = 1; i < p.length; i++) cum.push(cum[i - 1] + Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]));
  const nearest = (x, y) => {
    let best = { d: 1e9, s: 0, q: 0 };
    for (let i = 1; i < p.length; i++) {
      const [u, v] = [p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]];
      const l = Math.hypot(u, v);
      if (!l) continue;
      /* past either end it goes straight on, as a short road's ramp does */
      const k = clamp(((x - p[i - 1][0]) * u + (y - p[i - 1][1]) * v) / l, i === 1 ? -20 : 0, i === p.length - 1 ? l + 20 : l);
      const [ox, oy] = [x - p[i - 1][0] - (u * k) / l, y - p[i - 1][1] - (v * k) / l];
      const d = Math.hypot(ox, oy);
      if (d < best.d) best = { d, s: cum[i - 1] + k, q: (u * oy - v * ox) / l };
    }
    return best;
  };
  const zero = nearest(c.x, c.y).s;
  const point = (s, out) => {
    /* halved down to it: a bridge's walls ask for thousands of points along a road */
    let [i, to] = [1, p.length - 1];
    while (i < to) {
      const mid = (i + to) >> 1;
      if (cum[mid] < s) i = mid + 1;
      else to = mid;
    }
    const k = (s - cum[i - 1]) / (cum[i] - cum[i - 1] || 1);
    out[0] = p[i - 1][0] + (p[i][0] - p[i - 1][0]) * k;
    out[1] = p[i - 1][1] + (p[i][1] - p[i - 1][1]) * k;
  };
  /* the last few places asked for, and the way to the side there: a shape asks for each of them many times over */
  const known = Array.from({ length: 4 }, () => ({ a: NaN, mid: [0, 0], side: [0, 0] }));
  const from = [0, 0],
    to = [0, 0];
  let next = 0;
  const at = (a, q = 0) => {
    let k = known[0].a === a ? known[0] : known[1].a === a ? known[1] : known[2].a === a ? known[2] : known[3].a === a ? known[3] : null;
    if (!k) {
      k = known[(next = (next + 1) & 3)];
      k.a = a;
      point(zero + a - 0.3, from);
      point(zero + a, k.mid);
      point(zero + a + 0.3, to);
      const l = Math.hypot(to[0] - from[0], to[1] - from[1]) || 1;
      k.side[0] = -(to[1] - from[1]) / l;
      k.side[1] = (to[0] - from[0]) / l;
    }
    return [k.mid[0] + k.side[0] * q, k.mid[1] + k.side[1] * q];
  };
  const made = {
    at,
    ends: [zero, cum[cum.length - 1] - zero],
    near: (x, y) => {
      const n = nearest(x, y);
      return { a: n.s - zero, q: n.q, d: n.d };
    },
  };
  paths.set(c, made);
  return made;
}

/* half the road's width as it is painted (streets.js): its width and its edge */
export const halfRoad = (kind, ppu) => (wide(Math.min(kind, 5), Math.max(PICTURE, ppu)) + Math.max(0.018, 1.1 / Math.max(PICTURE, ppu))) / 2;

/* A road's hump, with the line as wide as `slim` and a train as large as `big`: a raised cosine to each side, so that there is
   no corner in it anywhere. `h(a)` is the road on it and `low(a)` its underside over the line */
export function hump(c, slim, big, up = 1) {
  const span = HALF * c.slant * slim;
  if (c.flat) {
    const ends = c.room.map((far) => Math.min(far, LEVEL)),
      /* lower from near, where all is nearer its real size, but never under the rails */
      high = c.none ? 0 : Math.min(RAILS + (HUMP - RAILS) * Math.min(1, slim / 0.45), 0.063 * Math.min(...ends)) * up;
    const h = (a) => {
      const end = ends[a < 0 ? 0 : 1];
      return Math.abs(a) >= end ? 0 : high * Math.cos((Math.PI * a) / (2 * end)) ** 2;
    };
    return { span, ends, high, thick: 0, h, low: h };
  }
  /* a small street's ramps are shorter, and all are short where it is built up: the houses beside the road stay */
  const ramp = (c.built ? SHORT : c.kind >= 4 ? RAMP * 0.5 : RAMP) * slim;
  /* a road that ends soon after the line goes straight on, for no corner to show at the top */
  const least = c.kind >= 4 ? 0.6 * ramp : c.built ? ramp : 0.6 * RAMP * slim;
  const own = along(c).ends.map((far) => clamp(far, span + least, span + ramp));
  /* the line is down in its cutting here, so the road has that much less to rise */
  const need = Math.max(0.01, BED + (ROOF + THICK + 0.02) * big - (c.deep || 0) * slim);
  const crown = (ends) => need / Math.cos((Math.PI * TRAIN * span) / (2 * Math.max(span * 1.05, Math.min(...ends)))) ** 2;
  /* and its ramps are long enough to be gentle */
  /* but never past the end of its road or the edge of its town (`room`) */
  const ends = own.map((end, i) => Math.min(c.room?.[i] ?? Infinity, Math.max(end, GENTLE * crown(own))));
  const high = c.none ? 0 : crown(ends) * up;
  const h = (a) => {
    const end = ends[a < 0 ? 0 : 1];
    return Math.abs(a) >= end ? 0 : high * Math.cos((Math.PI * a) / (2 * end)) ** 2;
  };
  const thick = THICK * big * up;
  /* flat over the train, and then an arch's haunch down to the foot of the abutments */
  const floor = -(c.deep || 0) * slim * up;
  const low = (a) => {
    const under = h(a) - thick;
    return under - (under - floor) * clamp((Math.abs(a) / span - TRAIN) / (1 - TRAIN), 0, 1) ** 2;
  };
  return { span, ends, high, thick, h, low };
}

/* A level crossing with the line as wide as `slim`: the road is flat for `flat` each way from its middle, which is all of the
   track's bed however they cross, and ramps down to the ground by `end` */
function crossingRoad(c, slim, up = 1) {
  const { at, ends } = along(c),
    half = halfRoad(c.kind, 20);
  const across = (a, q) => {
    const [x, y] = at(a, q);
    return (x - c.x) * c.line[1] - (y - c.y) * c.line[0];
  };
  /* how far along the road, `e` way, all its width is `off` from the middle of the line or further: walked, as the road bends */
  const reach = (off, e) => {
    const far = Math.min(3, ends[e < 0 ? 0 : 1]);
    let a = 0;
    while (a < far && [-half, half].some((q) => Math.abs(across(e * a, q)) < off)) a += 0.02;
    return a;
  };
  const flat = [-1, 1].map((e) => reach(VERGE * slim, e) + 0.02),
    end = flat.map((a) => a + 0.25 + 0.6 * slim);
  const h = (a) => {
    const e = a < 0 ? 0 : 1;
    return 0.002 + (LEVELLED - 0.002) * up * (1 - smooth(flat[e], end[e], Math.abs(a)));
  };
  return { flat, end, reach, h };
}

/* The line's own strip of track by [x, y], as rails.js draws it: `offset(u, slim)` is the line `u` across it */
function trackBy(W, x, y) {
  const town = W.townOf([x, y]);
  let best = null;
  for (const r of W.routes)
    for (const s of r.runs) {
      if (s.t !== town || s.p.length < 2) continue;
      const d = distLine(x, y, s.p, false);
      if (!best || d < best.d) best = { d, p: r.dips?.length || r.under ? fine(s.p) : s.p };
    }
  const near = best.p.flatMap((q, i, p) => {
    const [a, b] = [p[Math.max(0, i - 1)], p[Math.min(p.length - 1, i + 1)]];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return [{ q, n: [-(b[1] - a[1]) / l, (b[0] - a[0]) / l] }];
  });
  /* only the stretches that come by the crossing */
  const by = near.map((_, i) => i).filter((i) => i && distLine(x, y, [near[i - 1].q, near[i].q], false) < 3);
  const points = near.slice(Math.max(0, by[0] - 1), by[by.length - 1] + 1);
  return { offset: (u, slim) => points.map(({ q, n }) => [q[0] + n[0] * u * slim, q[1] + n[1] * u * slim]) };
}

/* what of the line `p` lies on the road, `half` to each side of its middle: its points from one edge to the other */
function onto(c, p, half) {
  const { at } = along(c);
  const edges = [-half, half].map((q) => Array.from({ length: 81 }, (_, i) => at(i / 20 - 2, q)));
  const cum = [0];
  for (let i = 1; i < p.length; i++) cum.push(cum[i - 1] + Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]));
  /* how far along `p` it meets each edge */
  const meets = edges.map((edge) => {
    let found = null;
    for (let i = 1; i < p.length; i++)
      for (let j = 1; j < edge.length; j++) {
        const [a, b, d, e] = [p[i - 1], p[i], edge[j - 1], edge[j]];
        const [rx, ry, sx, sy] = [b[0] - a[0], b[1] - a[1], e[0] - d[0], e[1] - d[1]];
        const k = rx * sy - ry * sx;
        if (!k) continue;
        const t = ((d[0] - a[0]) * sy - (d[1] - a[1]) * sx) / k,
          w = ((d[0] - a[0]) * ry - (d[1] - a[1]) * rx) / k;
        if (t < 0 || t > 1 || w < 0 || w > 1) continue;
        const s = cum[i - 1] + (cum[i] - cum[i - 1]) * t;
        const off = Math.hypot(a[0] + rx * t - c.x, a[1] + ry * t - c.y);
        if (!found || off < found.off) found = { s, off };
      }
    return found?.s;
  });
  if (meets.includes(undefined)) return [];
  const [from, to] = meets.sort((a, b) => a - b);
  const point = (s) => {
    let i = 1;
    while (i < p.length - 1 && cum[i] < s) i++;
    const k = (s - cum[i - 1]) / (cum[i] - cum[i - 1] || 1);
    return [p[i - 1][0] + (p[i][0] - p[i - 1][0]) * k, p[i - 1][1] + (p[i][1] - p[i - 1][1]) * k];
  };
  return [point(from), ...p.filter((_, i) => cum[i] > from && cum[i] < to), point(to)];
}

/* a deck is this far each way from its crossing at the most, in map units */
const DECK = 3;

/* What of a town stands on a road's deck, for `without` (plan.js): only a house or a tree whose own ground, `size` across,
   reaches well onto the deck is left out. One that just touches its edge stands at the kerb, and stays */
export function decksOn(poly) {
  return CROSSINGS.filter((c) => c.how === 'over' && !c.none && inPoly(c.x, c.y, poly)).map((c) => {
    const { near, at } = along(c),
      { h } = hump(c, 0.45, 0.45),
      /* the road from close to, where each house stands by itself */
      half = halfRoad(c.kind, 60);
    /* The box the deck lies in. `near` goes along the whole road, and a town has many thousands of houses and trees:
       only those by the box are asked about */
    const deck = box(Array.from({ length: 2 * DECK * 10 + 1 }, (_, i) => at(i / 10 - DECK)));
    return {
      foot: [c.x, c.y],
      at: (x, y, size = 0.06) => {
        const pad = half + size / 2;
        if (x < deck[0] - pad || x > deck[2] + pad || y < deck[1] - pad || y > deck[3] + pad) return false;
        const { a, d } = near(x, y);
        /* where the deck has hardly left the ground it is the road as it was */
        return d < pad - 0.03 && h(a) > 0.2 && Math.abs(a) < DECK;
      },
    };
  });
}

/* How high a bus at [x, y] stands on a road's bridge (0 off it), or null while it is under the line's: with the line as
   wide as `slim`, a train as large as `big` and so much of it drawn as a map */
export function overBridge(list, x, y, slim, big, mapped) {
  for (const c of list) {
    if (c.kind === 6 || (c.none && c.how !== 'under') || !['over', 'under', 'level'].includes(c.how) || Math.abs(x - c.x) > 16 || Math.abs(y - c.y) > 16) continue;
    if (c.how === 'level') {
      const { a, d } = along(c).near(x, y);
      if (d > 0.2 + 0.4 * slim) continue;
      /* a bus stands `BED` and a bit over its height on a road that is raised, and half of `BED` over one that is not (busfleet.js) */
      const height = crossingRoad(c, slim, raised(c, slim, mapped)).h(a) - BED * 0.6;
      if (height > 0) return height;
    } else if (c.how === 'under') {
      const a = (x - c.x) * c.dx + (y - c.y) * c.dy,
        b = Math.abs((y - c.y) * c.dx - (x - c.x) * c.dy);
      if (b <= 0.2 + 0.4 * slim && Math.abs(a) < HALF * c.slant * slim) return null;
    } else {
      const { a, d } = along(c).near(x, y);
      if (d > 0.2 + 0.4 * slim) continue;
      const height = hump(c, slim, big, raised(c, slim, mapped)).h(a);
      if (height > 0) return height;
    }
  }
  return 0;
}

/* How far a bus at [x, y] is on a road that is drawn crossing the line there, 1 on it to 0 away from it: on a road's bridge, or on a level crossing while its arms are up.
   With the line as wide as `slim` and so much of it drawn as a map. A bridge that has sunk into the painted road, under the track, is none.
   `down`: how far the arms are, for one who asks about some other time than now */
export function onDeck(x, y, slim, mapped, list = CROSSINGS, down = barriersDown() || 0) {
  let most = 0;
  for (const c of list) {
    if (c.none || (c.how !== 'over' && c.how !== 'level')) continue;
    /* only by the crossing itself: its road may run on beside the line */
    const off = Math.hypot(x - c.x, y - c.y);
    if (off >= BY_DECK + 0.6) continue;
    const { d } = along(c).near(x, y);
    const wide = 0.2 + 0.4 * slim;
    let on = (1 - smooth(wide, wide + 0.15, d)) * (1 - smooth(BY_DECK, BY_DECK + 0.6, off)) * smooth(0.2, 0.6, raised(c, slim, mapped));
    if (c.how === 'level') on *= 1 - down;
    if (on > most) most = on;
  }
  return most;
}
const BY_DECK = 2;

/* which way the line runs where it is nearest [x, y], and whether it is up on arches there */
function lineBy(W, x, y) {
  let best = { d: 1e9, dir: [1, 0], high: false };
  for (const r of W.routes)
    for (let i = 1; i < r.p.length; i++) {
      if (r.cum[i] <= r.under) continue;
      const [a, b] = [r.p[i - 1], r.p[i]];
      const [u, v] = [b[0] - a[0], b[1] - a[1]];
      const l = u * u + v * v || 1;
      const k = Math.max(0, Math.min(1, ((x - a[0]) * u + (y - a[1]) * v) / l));
      const d = Math.hypot(x - a[0] - u * k, y - a[1] - v * k);
      if (d < best.d) {
        const at = r.cum[i - 1] + Math.sqrt(l) * k;
        best = { d, dir: [u / Math.sqrt(l), v / Math.sqrt(l)], high: !!r.high && at > r.high[0] - 4 && at < r.high[1] + 4 };
      }
    }
  return best;
}

/* A list of numbers, `size` a point, that is filled again and again: nothing is made anew in a frame */
class Sink {
  constructor(size) {
    this.size = size;
    this.a = new Float32Array(1024 * size);
    this.n = 0;
  }
  push(x, y, z, w) {
    if (this.n + 4 > this.a.length) {
      const more = new Float32Array(this.a.length * 2);
      more.set(this.a);
      this.a = more;
    }
    const { a, n, size } = this;
    a[n] = x;
    a[n + 1] = y;
    if (size > 2) a[n + 2] = z;
    if (size > 3) a[n + 3] = w;
    this.n += size;
  }
}
/* what every shape is written into: the road on the decks (`ROAD`), then all the rest (`WALLS`) */
const ROAD = { position: new Sink(3), normal: new Sink(3), uv: new Sink(2), rim: new Sink(2), beside: new Sink(2) };
/* `arm`, of the walls: zero but for a level crossing's arms, [the way it falls over the road (x, z), how far that way and how
   high over its pivot the point is with the arm up], and for its lamps [0, 0, which of the two, 0] */
const WALLS = { position: new Sink(3), normal: new Sink(3), color: new Sink(4), arm: new Sink(4) };
/* what has no `arm` of its own gets none, up to the last point there is */
const still = (v) => {
  while (v.arm.n / 4 < v.position.n / 3) v.arm.push(0, 0, 0, 0);
};

/* The level crossing's arms: how far down they are (0 up, 1 across the road), and how brightly each of its two lamps shines */
const ARMS = { swing: { value: 0 }, lamps: { value: new T.Vector2() } };
/* seconds an arm takes, and how long before a train gets there it begins to fall. Down, they stay so for one that is this soon */
export const SWING = 1.2,
  LEAD = 1.8,
  HOLD = LEAD + 2 * SWING;
let lowered = null,
  blinked = 0;
/* how much of the arms and their posts is there: from close to only */
export const posted = (c, slim, mapped) => (1 - smooth(0.25, 0.42, slim)) * raised(c, slim, mapped);
/* how far down they are, 0 to 1, or null while nobody can see them */
export const barriersDown = () => lowered;
/* `seen`: are they in view; `due`: is a train on the crossing or about to be; `dt`: how far the trains have gone on, in seconds.
   With reduced motion (`calm`) there is no swing and no blinking. Out of view nothing is kept: they are found as they should be */
export function barriers(seen, due, dt, calm = false) {
  if (!seen) return void (lowered = null);
  const want = due ? 1 : 0;
  lowered = lowered === null || calm ? want : lowered + clamp(want - lowered, -dt / SWING, dt / SWING);
  ARMS.swing.value = smooth(0, 1, lowered) * (Math.PI / 2);
  blinked = lowered ? (blinked + dt) % 1 : 0;
  const on = lowered ? 0.75 : 0;
  ARMS.lamps.value.set(calm || blinked < 0.5 ? on : on * 0.2, calm || blinked >= 0.5 ? on : on * 0.2);
}
const colours = new Map();
const colourOf = (rgb) => colours.get(rgb) || colours.set(rgb, new T.Color(rgb)).get(rgb);

/* the two triangles of a face with four corners */
const CORNERS = [0, 1, 2, 0, 2, 3];

/* the shape of one town's, or null with none: `top` the road on its decks, `walls` all the rest, and `place` for how large the
   line and the trains are now */
export function bridgeShape(W, list, cuts = []) {
  const mine = list.flatMap((c) => {
    if (c.none || !['over', 'under', 'foot', 'level'].includes(c.how)) return [];
    const line = lineBy(W, c.x, c.y);
    return c.how === 'under' && line.high ? [] : [{ c, dir: c.how === 'under' ? line.dir : [c.dx, c.dy] }];
  });
  /* a cutting has its floor even with no bridge on it */
  if (!mine.length && !cuts.length) return null;
  const top = new T.BufferGeometry(),
    walls = new T.BufferGeometry();
  let was = null;
  function place(slim, big, ppu, mapped) {
    if (was && was[0] === slim && was[1] === big && was[2] === ppu && was[3] === mapped) return;
    was = [slim, big, ppu, mapped];
    const deck = ROAD,
      v = WALLS;
    for (const out of [deck, v]) for (const name in out) out[name].n = 0;
    /* how much of its width and depth a cutting has: it closes as the view gets like a map */
    const open = slim * (1 - smooth(0, 0.8, mapped));
    const grass = mine.find(({ c }) => c.grass)?.c.grass;
    /* a face of the land's own painting, its front up: each corner [x, height, z, at x, at z of the painting] */
    const turf = (p, n) => {
      for (const i of [[0, 1, 2], [0, 2, 3]]) {
        const [a, b, c] = i.map((k) => p[k]);
        const up = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
        for (const [x, y, z, u, w] of up < 0 ? [a, c, b] : [a, b, c]) {
          deck.position.push(x, y, z);
          deck.normal.push(n[0], n[1], n[2]);
          deck.uv.push((u - PAD[0]) / GW, 1 - (w - PAD[1]) / GH);
          deck.rim.push(0, 0);
          deck.beside.push(-1, -1);
        }
      }
    };
    /* the painted grass of one spot, gone over to and fro so that there is no seam */
    const patch = (v) => Math.abs((((v / 0.4) % 2) + 2) % 2 - 1) * 0.2 - 0.1;
    if (open > 0.01)
      for (const pts of cuts)
        for (let i = 1; i < pts.length; i++) {
          const ends = [pts[i - 1], pts[i]];
          const at = (e, q, y) => [ends[e][0] + ends[e][2] * q * open, y, ends[e][1] + ends[e][3] * q * open];
          const floor = (e) => -ends[e][4] * open + 0.004;
          /* its floor is the ground as it is painted there, ballast and all */
          turf([[0, -1], [0, 1], [1, 1], [1, -1]].map(([e, s]) => { const p = at(e, s * FLOOR, floor(e)); return [...p, p[0], p[2]]; }), [0, 1, 0]);
          for (const s of [-1, 1]) {
            const p = [[0, FLOOR], [0, 0], [1, 0], [1, FLOOR]].map(([e, foot]) => at(e, s * (foot || halfAt(ends[e][4])), foot ? floor(e) : 0.002));
            const [nx, nz] = [-s * pts[i][2], -s * pts[i][3]];
            turf(p.map((q) => [...q, ...(grass ? [grass[0] + patch(q[0]), grass[1] + patch(q[2])] : [q[0], q[2]])]), [nx * 0.45, 0.89, nz * 0.45]);
            /* the bank is darker towards its foot */
            for (const k of [0, 3, 2, 0, 2, 1]) {
              v.position.push(p[k][0], p[k][1] + 0.003, p[k][2]);
              v.normal.push(0, 1, 0);
              v.color.push(0.008, 0.028, 0.004, (k === 0 || k === 3 ? 0.66 : 0.3) * (s > 0 ? 1 : 0.7));
            }
          }
        }
    for (const { c, dir } of mine) {
      /* a point `a` along the way it lies and `q` across it: a road's bridge lies along the road */
      const at = c.how === 'over' || c.how === 'level' ? along(c).at : (a, q) => [c.x + dir[0] * a - dir[1] * q, c.y + dir[1] * a + dir[0] * q];
      /* four corners, each [a, q, height] */
      const quad = (p, rgb, alpha = 1, lit = 1) => {
        const each = Array.isArray(alpha);
        const colour = colourOf(rgb);
        for (const i of CORNERS) {
          const [a, q, h] = p[i];
          const [x, z] = at(a, q);
          v.position.push(x, h, z);
          v.normal.push(0, 1, 0);
          v.color.push(colour.r * lit, colour.g * lit, colour.b * lit, each ? alpha[i] : alpha);
        }
      };
      /* the painted road from a0 to a1, as high as `h` says, `half` to each side */
      const road = (a0, a1, half, h) => {
        const [y0, y1] = [h(a0), h(a1)];
        const [s0, s1] = [(h(a0 + 0.02) - h(a0 - 0.02)) / 0.04, (h(a1 + 0.02) - h(a1 - 0.02)) / 0.04];
        const corner = (a, q, y, slope) => {
          const [x, z] = at(a, q);
          const n = 1 / Math.hypot(slope, 1);
          const [fx, fz] = at(a + 0.1, q);
          const f = Math.hypot(fx - x, fz - z) || 1;
          deck.position.push(x, y, z);
          deck.normal.push(((-slope * (fx - x)) / f) * n, n, ((-slope * (fz - z)) / f) * n);
          deck.uv.push((x - PAD[0]) / GW, 1 - (z - PAD[1]) / GH);
          deck.rim.push(0, 0);
          deck.beside.push(-1, -1);
        };
        corner(a0, -half, y0, s0);
        corner(a0, half, y0, s0);
        corner(a1, half, y1, s1);
        corner(a0, -half, y0, s0);
        corner(a1, half, y1, s1);
        corner(a1, -half, y1, s1);
      };
      const span = HALF * c.slant * slim;
      const half = halfRoad(c.kind, ppu);
      const up = raised(c, slim, mapped);
      if (c.how === 'level') {
        /* The road runs on flat over the line, in its own paint, with the rails in it just where the track has them */
        const { end, reach, h } = crossingRoad(c, slim, up),
          wide = half + 0.006,
          on = along(c);
        const from = -Math.min(end[0], on.ends[0]),
          to = Math.min(end[1], on.ends[1]),
          n = Math.ceil((to - from) / 0.05);
        for (let i = 0; i < n; i++) road(from + ((to - from) * i) / n, from + ((to - from) * (i + 1)) / n, wide, h);
        if (up < 0.02) continue;
        /* a flat face on the road, its corners [x, z] */
        const lay = (corners, y, rgb, alpha) => {
          const colour = colourOf(rgb);
          for (const i of CORNERS) {
            v.position.push(corners[i][0], y, corners[i][1]);
            v.normal.push(0, 1, 0);
            v.color.push(colour.r, colour.g, colour.b, alpha);
          }
        };
        /* a strip along the track from edge to edge of the road, `w` wide and `u` across the line */
        const track = trackBy(W, c.x, c.y),
          top = h(0);
        const strip = (u, w, y, rgb, alpha = up) => {
          const [one, other] = [u - w / 2, u + w / 2].map((o) => onto(c, track.offset(o, slim), wide));
          if (!one.length || !other.length) return;
          /* the two sides may have a different number of bends */
          const many = Math.max(one.length, other.length) - 1;
          const pick = (list, i) => list[Math.round((i * (list.length - 1)) / many)];
          for (let i = 0; i < many; i++) lay([pick(one, i), pick(one, i + 1), pick(other, i + 1), pick(other, i)], y, rgb, alpha);
        };
        for (const lane of [-CAR.lane, CAR.lane]) {
          strip(lane, 0.86, top + 0.0005, '#2f2a26', 0.3 * up);
          for (const s of [-1, 1]) {
            const rail = lane + s * 0.25;
            strip(rail - s * 0.062, 0.038, top + 0.001, '#241e1a', 0.85 * up);
            strip(rail, 0.064, top + 0.0015, '#6b4a36');
            strip(rail, 0.048, top + 0.002, '#eef2f5');
          }
        }
        /* a white stop line across the lane that comes up to it, on the left as traffic here drives, and barriers that stand
           up: a post with a red light and a striped arm at each side of the road, there from close to only */
        const post = posted(c, slim, mapped);
        for (const e of [-1, 1]) {
          const line = reach(1.95 * slim, e) + 0.02,
            thick = Math.max(0.007, 0.04 * slim);
          /* (white on a pale road, so it has a darker edge) */
          const bar = (a0, a1, q0, q1, y, rgb) => quad([[e * a0, e * q0, h(a0) + y], [e * a1, e * q0, h(a1) + y], [e * a1, e * q1, h(a1) + y], [e * a0, e * q1, h(a0) + y]], rgb, up);
          const rim = thick * 0.3;
          if (line + thick + rim < (e < 0 ? -from : to)) {
            bar(line - rim, line + thick + rim, 0.003, half - 0.004, 0.001, '#8a7f66');
            bar(line, line + thick, 0.008, half - 0.009, 0.002, '#ffffff');
          }
          if (post < 0.05) continue;
          const a = e * (reach(1.3 * slim, e) + 0.01),
            foot = h(a),
            tall = big * post;
          for (const s of [-1, 1]) {
            const q = s * (wide + 0.09 * tall),
              pivot = foot + 0.55 * tall,
              /* the arm is hung on the road's side of its post, and each is as long as to all but meet the one across */
              hinge = q - s * 0.09 * tall,
              long = Math.abs(hinge) - 0.012 * tall;
            /* the way over the road, from this side of it */
            const [x0, z0] = at(a, q),
              [x1, z1] = at(a, 0);
            const off = Math.hypot(x1 - x0, z1 - z0) || 1,
              fall = [(x1 - x0) / off, (z1 - z0) / off];
            /* an upright block from `y0` to `y1`, `w` to each side of `mid` across the road. `turns`: what `arm` says of a point */
            const block = (mid, y0, y1, w, rgb, turns) => {
              const corner = [[-w, -w], [w, -w], [w, w], [-w, w]];
              const face = (points, lit) => {
                still(v);
                quad(points, rgb, 1, lit);
                for (const i of turns ? CORNERS : []) v.arm.push(...turns((hinge - points[i][1]) * s, points[i][2] - pivot));
              };
              for (let i = 0; i < 4; i++) {
                const [[a0, q0], [a1, q1]] = [corner[i], corner[(i + 1) % 4]];
                face([[a + a0, mid + q0, y0], [a + a1, mid + q1, y0], [a + a1, mid + q1, y1], [a + a0, mid + q0, y1]], 1 - 0.12 * (i % 2));
              }
              face(corner.map(([u, w]) => [a + u, mid + w, y1]), 1);
            };
            block(q, foot, foot + 0.7 * tall, 0.075 * tall, '#d7d4cc');
            /* its lamp is dull until the arms move (`bridgeMaterial`) */
            block(q, foot + 0.7 * tall, foot + 0.95 * tall, 0.12 * tall, '#8c211a', () => [0, 0, s < 0 ? 1 : 2, 0]);
            for (let i = 0; i < 5; i++)
              block(hinge, pivot + (long * i) / 5, pivot + (long * (i + 1)) / 5, 0.05 * tall, i % 2 ? '#f6f1e6' : '#cf2b21', (u, h) => [...fall, u, h]);
          }
        }
      } else if (c.how === 'under') {
        /* a footpath's way under a line that has gone down is out of sight */
        if (c.deep) continue;
        /* the line carries on over the road: a low brick wall with a stone top to each side of it, and the dark way through */
        const reach = half * c.slant + 0.5 * slim,
          tall = 0.65 * slim * up;
        if (tall < 0.01) continue;
        for (const s of [-1, 1]) {
          const q = s * HALF * 0.98 * slim,
            out = q + s * 0.02 * slim,
            mouth = Math.max(half, 0.45 * slim);
          /* `a` runs along the line here and `q` across it */
          quad([[-reach, q, 0.1], [reach, q, 0.1], [reach, q + s * 1.7 * slim, 0.005], [-reach, q + s * 1.7 * slim, 0.005]], '#000000', [0.55, 0.55, 0, 0]);
          quad([[-reach, q, 0], [reach, q, 0], [reach, q, tall], [-reach, q, tall]], BRICK, 1, s > 0 ? 0.95 : 0.75);
          quad([[-reach, q - s * 0.34 * slim, tall], [reach, q - s * 0.34 * slim, tall], [reach, q + s * 0.08 * slim, tall], [-reach, q + s * 0.08 * slim, tall]], STONE);
          /* a stone-capped pier at each end of it */
          for (const e of [-1, 1]) {
            const [a0, a1, up1] = [e * reach - 0.2 * slim, e * reach + 0.2 * slim, tall * 1.35];
            quad([[a0, out, 0], [a1, out, 0], [a1, out, up1], [a0, out, up1]], SHADED);
            quad([[a0, q - s * 0.36 * slim, up1], [a1, q - s * 0.36 * slim, up1], [a1, q + s * 0.14 * slim, up1], [a0, q + s * 0.14 * slim, up1]], STONE);
          }
          const arc = Array.from({ length: 9 }, (_, i) => [mouth * Math.cos((i / 8) * Math.PI), tall * 0.82 * Math.sqrt(Math.sin((i / 8) * Math.PI))]);
          for (let i = 0; i < 8; i++) {
            const [[a0, h0], [a1, h1]] = [arc[i], arc[i + 1]];
            quad([[a0, out, 0], [a1, out, 0], [a1, out, h1], [a0, out, h0]], DARK);
            quad([[a0, out, h0], [a1, out, h1], [a1 * 1.12, out, h1 + tall * 0.11], [a0 * 1.12, out, h0 + tall * 0.11]], STONE);
          }
          for (const e of [-1, 1]) quad([[e * reach, q - s * 0.2 * slim, 0], [e * reach, q, 0], [e * reach, q, tall], [e * reach, q - s * 0.2 * slim, tall]], SHADED);
        }
      } else if (c.how === 'foot') {
        /* a flat footbridge from bank to bank: its deck, a parapet to each side and a solid flight of stairs down from each end */
        const g = 1 - smooth(0.25, 0.42, slim);
        if (g < 0.02 || up < 0.02) continue;
        // The two source-verified Theydon Bois bridges have real open iron
        // or blue steel rails, and different flights from the generic stairs.
        const model = stationFootbridge(c);
        if (model) {
          const dims = stationBridgeDimensions(model.kind, { slim, big, deep: c.deep || 0, open, bed: BED, roof: ROOF });
          for (const { pts, col, shade } of stationBridgeFaces(model.kind, dims)) quad(pts, col, g * up, shade);
          continue;
        }
        const { h, over, w, run } = footSize(c, slim, big, up, g),
          wall = 0.2 * big * up,
          deep = -(c.deep || 0) * open;
        const parapet = (a0, h0, a1, h1, q) => {
          quad([[a0, q, h0 - 0.1 * big], [a1, q, h1 - 0.1 * big], [a1, q, h1 + wall], [a0, q, h0 + wall]], '#b8ad97', 1, q > 0 ? 1 : 0.8);
          quad([[a0, q - 0.05 * slim, h0 + wall], [a1, q - 0.05 * slim, h1 + wall], [a1, q + 0.05 * slim, h1 + wall], [a0, q + 0.05 * slim, h0 + wall]], STONE);
        };
        quad([[-over, -w, deep + 0.1], [over, -w, deep + 0.1], [over, w * 1.6, deep + 0.1], [-over, w * 1.6, deep + 0.1]], '#000000', 0.14);
        quad([[-over, -w, h], [over, -w, h], [over, w, h], [-over, w, h]], '#d4d2c6');
        for (const q of [-w, w]) parapet(-over, h, over, h, q);
        /* its stairs turn and go down beside the line, one each way */
        for (const s of [-1, 1]) {
          const [a0, a1] = [s * over, s * (over + 2 * w)];
          const at = (k) => [s * (-w + (2 * w + run) * k), h * (1 - Math.max(0, k * (2 * w + run) - 2 * w) / run)];
          quad([[a0, -w, h], [a1, -w, h], [a1, w, h], [a0, w, h]], '#d4d2c6');
          for (let i = 0; i < 6; i++) {
            const step = (k) => [s * (w + run * k), h * (1 - k)];
            const [[q0, h0], [q1, h1]] = [step(i / 6), step((i + 1) / 6)];
            quad([[a0, q0, h0], [a1, q0, h0], [a1, q1, h1], [a0, q1, h1]], i % 2 ? '#d4d2c6' : '#c4c2b6');
            for (const a of [a0, a1]) quad([[a, q0, 0], [a, q1, 0], [a, q1, h1 + wall * 0.6], [a, q0, h0 + wall * 0.6]], '#b8ad97', 1, 0.85);
          }
          for (const a of [a0, a1]) quad([[a, -w, 0], [a, w, 0], [a, w, h + wall * 0.6], [a, -w, h + wall * 0.6]], '#b8ad97', 1, 0.85);
        }
      } else if (c.flat) {
        const { ends, high, h: rise } = hump(c, slim, big, up),
          deck = half + 0.05,
          wall = PARAPET * big * up,
          down = -(c.deep || 0) * open,
          h = (a) => rise(a) + 0.004,
          /* the way through, and the walls a little beyond it */
          mouth = Math.min(Math.min(...ends), span * 1.05),
          far = Math.min(Math.min(...ends), mouth + 0.6 * slim);
        const steps = [-ends[0], -far, -mouth, -mouth / 2, 0, mouth / 2, mouth, far, ends[1]];
        for (let i = 1; i < steps.length; i++) for (let k = 0; k < 4; k++) road(steps[i - 1] + ((steps[i] - steps[i - 1]) * k) / 4, steps[i - 1] + ((steps[i] - steps[i - 1]) * (k + 1)) / 4, deck, h);
        if (high < 0.02) continue;
        for (const s of [-1, 1]) {
          const q = s * deck,
            o = s * (deck + 0.05),
            lit = s > 0 ? 1 : 0.8;
          /* the track goes dark as it goes under, in a grassy hollow */
          quad([[-mouth, o, 0.1], [mouth, o, 0.1], [mouth, o + s * 0.05, 0.1], [-mouth, o + s * 0.05, 0.1]], '#000000', [0.5, 0.5, 0, 0]);
          for (const e of [-1, 1]) quad([[e * mouth, o, 0.1], [e * far, o, 0.1], [e * far, o + s * 0.05, 0.1], [e * mouth, o + s * 0.05, 0.1]], '#2c4a1c', [0.55, 0.3, 0, 0]);
          /* the portal: brick, its dark opening, and a low parapet with a stone top */
          quad([[-far, o, down], [far, o, down], [far, o, h(far)], [-far, o, h(far)]], BRICK, 1, lit);
          quad([[-mouth, o + s * 0.004, down], [mouth, o + s * 0.004, down], [mouth * 0.8, o + s * 0.004, h(0) * 0.8], [-mouth * 0.8, o + s * 0.004, h(0) * 0.8]],
          /* in a cutting the opening is tall, and black would read as a hole in the line: shaded brick there */
          c.deep ? SHADED : DARK, 1, c.deep ? 0.6 : 1);
          for (const [a0, a1] of [[-far, 0], [0, far]]) {
            quad([[a0, o, h(a0)], [a1, o, h(a1)], [a1, o, h(a1) + wall], [a0, o, h(a0) + wall]], BRICK, 1, lit);
            quad([[a0, q, h(a0) + wall], [a1, q, h(a1) + wall], [a1, o, h(a1) + wall], [a0, o, h(a0) + wall]], STONE);
          }
        }
      } else {
        const { ends, high, thick, h: rise, low } = hump(c, slim, big, up),
          small = c.kind >= 4,
          wall = (small ? 0.06 : 0.09) * big * up,
          /* a bank's reach at a point of the ramp */
          /* (a hair wider than the deck: streets and houses are right beside it) */
          reach = (a) => Math.min(rise(a) * SPREAD, 0.15),
          t = 0.14 * slim;
        const h = (a) => rise(a) + 0.004,
          /* how far from the middle the banks of the cutting end */
          top = halfAt(c.deep || 0) * c.slant * slim + 0.05;
        const ramp = (from, to, n) => Array.from({ length: n }, (_, i) => from + ((to - from) * i) / n);
        const steps = [...ramp(-ends[0], -span, 22), ...ramp(-span, span, 16), ...ramp(span, ends[1], 22), ends[1]];
        /* a bank, in the land's own painting of the grass where it lies, a little darker towards its foot */
        const bank = (a0, a1, s, o) => {
          const out = (a, share) => [a, o + s * reach(a) * share, rise(a) * (1 - share) * (1 - 0.3 * share) - thick * (1 - share) + 0.006];
          for (const [k0, k1] of [[0, 0.5], [0.5, 1]]) {
            const p = [out(a0, k0), out(a1, k0), out(a1, k1), out(a0, k1)].map(([a, q, y]) => [a, q, Math.max(0.006, y)]);
            for (const i of CORNERS) {
              const [a, q, y] = p[i];
              const [x, z] = at(a, q),
                [nx, nz] = at(a, q + s);
              const n = 1 / Math.hypot(1, SPREAD);
              deck.position.push(x, y, z);
              deck.normal.push((nx - x) * n * 0.5, SPREAD * n + 0.4, (nz - z) * n * 0.5);
              /* the painted grass of its spot, gone over to and fro so that there is no seam */
              const patch = (v) => Math.abs((((v / 0.4) % 2) + 2) % 2 - 1) * 0.2 - 0.1;
              deck.uv.push((c.grass[0] + patch(x) - PAD[0]) / GW, 1 - (c.grass[1] + patch(z) - PAD[1]) / GH);
              deck.rim.push(0, 0);
              deck.beside.push(-1, -1);
            }
            const shade = [k0, k0, k1, k1].map((k) => (0.04 + 0.16 * k) * up);
            quad(p.map(([a, q, y]) => [a, q, y + 0.004]), '#1d3a12', shade);
          }
        };
        /* its shadow on the track, soft to every side */
        for (const [q0, q1, a0, a1] of [[-half, half * 0.3, 0, 0.32], [half * 0.3, half + OUTER / 2, 0.32, 0.32], [half + OUTER / 2, half + OUTER, 0.32, 0]])
          quad([[-span * 0.85, q0, 0.1], [span * 0.85, q0, 0.1], [span * 0.85, q1, 0.1], [-span * 0.85, q1, 0.1]], '#000000', [a0 * up, a0 * up, a1 * up, a1 * up]);
        for (let i = 1; i < steps.length; i++) {
          const [a0, a1] = [steps[i - 1], steps[i]];
          road(a0, a1, half, h);
          if (high < 0.02) continue;
          const over = Math.abs(a0 + a1) / 2 < span;
          /* the wall dies away down the ramps */
          const rail = (a) => wall * clamp((top + 1.2 * slim - Math.abs(a)) / (1.2 * slim), 0, 1);
          const by = Math.abs(a0 + a1) / 2 < top + 1.2 * slim;
          for (const s of [-1, 1]) {
            const [q, o] = [s * half, s * (half + t)];
            const lit = s > 0 ? 1 : 0.8;
            if (!by) {
              /* up its long ramps the road lies on a low bank of grass, with no wall to shut it off from its street */
              bank(a0, a1, s, q);
              continue;
            }
            const foot = (a) => (over ? low(a) : 0);
            quad([[a0, o, foot(a0)], [a1, o, foot(a1)], [a1, o, h(a1) + rail(a1)], [a0, o, h(a0) + rail(a0)]], BRICK, 1, lit);
            quad([[a0, q, h(a0)], [a1, q, h(a1)], [a1, q, h(a1) + rail(a1)], [a0, q, h(a0) + rail(a0)]], BRICK, 1, lit * 0.9);
            quad([[a0, q, h(a0) + rail(a0)], [a1, q, h(a1) + rail(a1)], [a1, o, h(a1) + rail(a1)], [a0, o, h(a0) + rail(a0)]], STONE);
            if (over) quad([[a0, o, low(a0)], [a1, o, low(a1)], [a1, o, low(a1) + 0.05 * big * up], [a0, o, low(a0) + 0.05 * big * up]], STONE, 1, lit);
          }
        }
        const down = -(c.deep || 0) * open,
          /* how far the brick goes on along the cutting, each side of the road, and where the banks' tops are */
          wing = half + Math.min(t + 0.9 * slim, OUTER);
        if (high >= 0.02)
          for (const e of [-1, 1]) {
            const a = e * span;
            quad([[a, -half - t, down], [a, half + t, down], [a, half + t, low(e * span * TRAIN)], [a, -half - t, low(e * span * TRAIN)]], SHADED);
            if (down < -0.02) {
              /* short brick walls hold the cutting beside the bridge, with a stone top, and the ground goes on behind them */
              for (const s of [-1, 1]) {
                const [q0, q1] = [s * (half + t), s * wing];
                const cap = 0.1 * big * up;
                quad([[a, q0, down], [a, q1, down], [a, q1, cap], [a, q0, cap]], BRICK, 1, e > 0 ? 0.95 : 0.8);
                quad([[a, q0, cap], [a, q1, cap], [a + e * 0.14 * slim, q1, cap], [a + e * 0.14 * slim, q0, cap]], STONE);
                quad([[a, q1, down], [e * top, q1, 0.004], [e * top, q1, cap], [a, q1, cap]], BRICK, 1, 0.75);
              }
              for (const [a0, a1] of [[span, top]]) road(Math.min(e * a0, e * a1), Math.max(e * a0, e * a1), wing, () => 0.003);
            }
          }
      }
    }
    still(v);
    for (const [g, from] of [[top, deck], [walls, v]]) {
      /* one size for all the while: what is not filled is not drawn */
      let count = 0;
      for (const name in from) {
        const { a, n, size } = from[name];
        count = n / size;
        let held = g.attributes[name];
        if (!held || held.array.length < n) {
          g.dispose();
          held = new T.BufferAttribute(new Float32Array(n * 2), size);
          g.setAttribute(name, held);
        }
        for (let i = 0; i < n; i++) held.array[i] = a[i];
        held.needsUpdate = true;
      }
      g.setDrawRange(0, count);
    }
  }
  place(0.45, 0.45, 20, 0);
  return { top, walls, place };
}

/* the material of the walls: every face is lit as if it looked up, and those that stand are painted darker. A level crossing's
   arms are turned about their pivots here, and its lamps lit: nothing is shaped again as they move */
export function bridgeMaterial() {
  const m = new T.MeshLambertMaterial({ vertexColors: true, transparent: true, side: T.DoubleSide, forceSinglePass: true, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, ARMS);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 arm;uniform float swing;uniform vec2 lamps;varying float glow;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        {float turns=step(.5,dot(arm.xy,arm.xy)),c=cos(swing)-1.,n=sin(swing),over=arm.z*c+arm.w*n;
        transformed+=turns*vec3(arm.x*over,arm.w*c-arm.z*n,arm.y*over);
        glow=(1.-turns)*(arm.z>1.5?lamps.y:arm.z>.5?lamps.x:0.);}`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float glow;')
      .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal=normalize(vNormal);')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance+=vec3(1.,.1,.05)*glow;');
  };
  m.customProgramCacheKey = () => 'bridge';
  return m;
}
