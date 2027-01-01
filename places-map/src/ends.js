/* Where a line leaves the land: at the edge of the map, and of a town that stands raised by itself. A line is whole right to the edge and gone a
   very short piece past it, where it has nothing under it. A carriage or a bus fades as it crosses the edge, over about its own length */
import * as T from 'three';
import { clamp, inPoly, lerp, smooth, xy } from './util.js';
import { CAR, SHORT } from './constants.js';
import STATION_SITES from '../data/station-sites.json' with { type: 'json' };

/* how far past the edge a line is gone, in map units: [from far off, from close to] */
const PAST_EDGE = [0.6, 0.3];
/* half as wide as a line is drawn, from far off and from close to */
const HALF = [1.7, 0.5];
/* how much of a carriage's length is still to come to the edge when it begins to fade, and how far past it its middle is when it is gone */
const [SOON, LATE] = [0.3, 1];
/* how far past an end a line is still kept out of sight */
const BEYOND = 14;
/* as many ends as there can be at a time */
const MOST = 12;

/* Terminal stops use the same surveyed railway projection and length as the
   painted platform (platforms.js). The former extra 2.4 map units moved a
   stopped train hundreds of metres beyond the newly measured platforms. */
const TERMINALS = { main: 'station-epping', chingford: 'station-chingford' };
const turnouts = new WeakMap();
export function crossover(r) {
  if (!r.trains || r.startOpen) return null;
  if (turnouts.has(r)) return turnouts.get(r);
  const surveyed = STATION_SITES[TERMINALS[r.n]];
  if (!surveyed) {
    const stand = r.stops[0] + 2.4;
    const result = { stand, from: stand + 2.5, to: stand + 5.5 };
    turnouts.set(r, result);
    return result;
  }
  const point = xy(...surveyed.platformCentre);
  let nearest = { distance: Infinity, s: 0 };
  for (let i = 1; i < r.p.length; i++) {
    const [a, b] = [r.p[i - 1], r.p[i]];
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const t = clamp(((point[0] - a[0]) * dx + (point[1] - a[1]) * dy) / (dx * dx + dy * dy || 1), 0, 1);
    const distance = Math.hypot(a[0] + dx * t - point[0], a[1] + dy * t - point[1]);
    if (distance < nearest.distance) nearest = { distance, s: lerp(r.cum[i - 1], r.cum[i], t) };
  }
  const half = surveyed.platformLengthMetres / 111.2 / 2;
  const start = Math.max(0, nearest.s - half);
  const end = Math.min(r.len, nearest.s + half);
  const stand = (start + end) / 2;
  // The visible platform stops at the buffer end; the schematic crossover is
  // well outside its other end and has room for all three model carriages.
  const from = Math.max(stand + 4.9, end + 2.5);
  const result = { stand, from, to: from + 3, start, end };
  turnouts.set(r, result);
  return result;
}
/* The map enlarges moving trains at a distance. At a surveyed terminal that
   would put most of a train beyond the buffers or the physical platform.
   Reduce that exaggeration smoothly on the approach, keep the three cars in
   proportion, then restore their usual size once out on the route. */
export function terminalScale(x, d, usual) {
  if (!x || x.start === undefined) return usual;
  const fit = 0.96 * (x.end - x.start) / (3 * CAR.S);
  return fit >= usual ? usual : lerp(fit, usual, smooth(x.end, x.to + 3, d));
}
/* which track is under `d` on the way out over that crossover: -1 the one it came in on, 1 the other, and between them on the way over */
export const laneAt = ({ from, to }, d) => 2 * smooth(from, to, d) - 1;

/* Where the middle of the line goes off the land (`on`), `from` being about there and `way` which way off is, 1 or -1 */
function edge(W, on, r, from, way) {
  let d = from - way * 2;
  while ((d - from) * way < 2 && on(W.where(r, d + way * 0.05))) d += way * 0.05;
  return d;
}
/* whether the line is on the land at this place along it, across all its width */
function whole(W, on, r, at, half) {
  const [a, q, b] = [-0.3, 0, 0.3].map((v) => W.where(r, at + v));
  const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  const [x, y] = [(-(b[1] - a[1]) / l) * half, ((b[0] - a[0]) / l) * half];
  return [-1, 1].every((v) => on([q[0] + x * v, q[1] + y * v]));
}
/* A bit of a line at the very edge of its town, too short to be whole anywhere, with the rest of it there again after a stretch past the edge: it
   has no ends of its own, and is gone with what lies past the end of the rest */
function scrap(r, i) {
  const s = r.runs[i];
  return s.b - s.a < SHORT && [-1, 1].some((way) => {
    const v = !r.runs[i + way]?.t && r.runs[i + way * 2];
    return v && v.t === s.t && v.b - v.a > SHORT && (way > 0 ? v.a - s.a : s.b - v.b) < BEYOND - SHORT / 2;
  });
}
/* A line that runs along the edge of the land for more than `LONG`, with a part of its width over it, and is not wholly back on the land for a
   stretch (`SHORT`) after that, leaves the land where that begins: the last place before it, or null where this stretch of it has none. From there on all of it is gone. It is
   looked at a unit at a time, as this is in the first frame of a town that rises */
const LONG = 6;
function edged(W, on, r, s, half) {
  const over = (d) => !whole(W, on, r, d, half);
  let [n, back, from] = [0, 0, null];
  for (let d = s.a + SHORT; d < s.b - SHORT; d++) {
    [n, back] = over(d) ? [n + 1, 0] : [0, back + 1];
    if (from === null && n > LONG) from = d - LONG;
    else if (back > SHORT) from = null;
  }
  if (from === null) return null;
  while (over(from)) from -= 0.1;
  return from;
}
/* Every end of these stretches of line, on the land that they lie `on`. A line that begins at its last station does not leave the land there */
function endsOf(W, on, wanted, alone) {
  const list = [];
  for (const r of W.routes)
    for (const [i, s] of r.runs.entries()) {
      if (!s.t || !r.trains || scrap(r, i)) continue;
      for (const way of [-1, 1]) {
        const next = r.runs[i + way];
        if (!next || !wanted(s, next, r.runs[i + way * 2])) continue;
        const rest = alone && way > 0 && edged(W, on, r, s, HALF[0]) !== null;
        const off = edge(W, on, r, way > 0 ? s.b : s.a, way);
        /* none by the mouth of a tunnel or in it: a train goes in there whole, and does not fade */
        if (r.under && off < r.under + 3) continue;
        const at = HALF.map((half) => (rest && edged(W, on, r, s, half)) || off);
        /* there is no more of this line on the town past this end */
        const last = rest || !(way > 0 ? r.runs.slice(i + 1) : r.runs.slice(0, i)).some((v) => v.t === s.t && !scrap(r, r.runs.indexOf(v)));
        list.push({ r, way, at, rest, last, p: W.where(r, at[0]) });
      }
    }
  return list;
}

const kept = new WeakMap();
function stateOf(W) {
  if (!kept.has(W)) {
    const uniforms = { leaves: { value: new Array(MOST * 4).fill(0) }, whose: { value: new Array(MOST * 2).fill(0) }, ebbing: { value: 0 } };
    kept.set(W, { uniforms, map: endsOf(W, W.townOf, (s, next, then) => !next.t && !then), towns: new Map(), key: '', now: [] });
    fades(W, null, 0, 0);
  }
  return kept.get(W);
}
/* Where the Central line leaves the map to the south, for London, and a place some way back up it: the way it goes there */
export const toLondon = (W) => {
  const e = stateOf(W).map.find((e) => e.way > 0 && e.r.n === 'main');
  return e ? [e.p, W.where(e.r, e.at[0] - 6)] : null;
};
/* Where they fade now: at the ends of the map, and at the cut edges of the town `up` that stands by itself, or did until now, as far as it does
   (`alone`, 0 to 1). `close`: how near that is seen from, 0 to 1 */
export function fades(W, up, alone, close) {
  const state = stateOf(W);
  const key = `${up?.slug},${alone.toFixed(3)},${close.toFixed(3)}`;
  if (state.key === key) return;
  const t = up || (alone > 0 ? state.town : null);
  Object.assign(state, { key, town: t });
  if (t && !state.towns.has(t)) state.towns.set(t, endsOf(W, (p) => inPoly(...p, t.poly), (s) => s.t === t, true));
  const own = t ? state.towns.get(t) : [];
  const same = (a) => (b) => a.r === b.r && a.way === b.way && Math.abs(a.at[0] - b.at[0]) < 1;
  const list = (!t || alone < 1 ? [...state.map.map((e) => [e, 1]), ...own.filter((e) => !state.map.some(same(e))).map((e) => [e, alone])] : own.map((e) => [e, 1])).slice(0, MOST);
  const { leaves, whose, ebbing } = state.uniforms;
  whose.value.fill(0);
  const past = lerp(...PAST_EDGE, close);
  state.now = [];
  state.cuts = list.map(([{ r, way, at, rest, last }, share], i) => {
    const d = lerp(...at, close);
    const [p, q] = [W.where(r, d), W.where(r, d - way * 2)];
    const l = Math.hypot(p[0] - q[0], p[1] - q[1]) || 1;
    leaves.value.splice(i * 4, 4, ...p, (p[0] - q[0]) / l, (p[1] - q[1]) / l);
    whose.value.splice(i * 2, 2, lineOf(W, r) + (rest ? 0.25 : 0), share);
    if (share === 1) state.now.push([W.where(r, d + way * past), p]);
    return { r, way, d, share, last };
  });
  ebbing.value = past;
}
/* the ends as they are now: where each line is gone, and the edge, to which it is whole */
export const leaving = (W) => stateOf(W).now;
/* How much there is, 0 to 1, of a carriage `long` whose middle is `d` along the line `r`: all of it until its nose is over the edge, and less
   evenly from there, until it is its own length past */
export function thereOf(W, r, d, long) {
  let there = 1;
  for (const cut of stateOf(W).cuts) {
    if (cut.r !== r) continue;
    const inside = (cut.d - d) * cut.way;
    /* past the last end of it here there are no rails, however far on: no carriage is there either */
    if (cut.last || inside > -BEYOND) there = Math.min(there, lerp(1, clamp((inside / long + LATE) / (SOON + LATE), 0, 1), cut.share));
  }
  return there;
}
/* How much of the line `r` is drawn at [x, y], 0 to 1: what the shader below works out, for the tests */
export function inked(W, r, [x, y]) {
  const { leaves, whose, ebbing } = stateOf(W).uniforms;
  let e = 1;
  for (let i = 0; i < MOST; i++) {
    const [line, share] = [whose.value[i * 2], whose.value[i * 2 + 1]];
    if (share <= 0 || Math.abs(line - lineOf(W, r)) > 0.5) continue;
    const [px, py, ux, uy] = leaves.value.slice(i * 4, i * 4 + 4);
    const [dx, dy] = [x - px, y - py];
    const to = -(dx * ux + dy * uy);
    const side = line % 1 > 0.1 ? 0 : Math.abs(dx * uy - dy * ux);
    if (to > -BEYOND || side === 0) e = Math.min(e, lerp(1, Math.max(smooth(-ebbing.value, 0, to), smooth(3, 4, side)), share));
  }
  return e;
}
/* For what is drawn many at a time, each as much there as its own `there` says: `n` of them of these shapes, drawn with these materials */
export function fading(n, geometries, materials) {
  const there = new T.InstancedBufferAttribute(new Float32Array(n).fill(1), 1);
  for (const g of geometries) g.setAttribute('there', there);
  for (const m of materials) {
    m.transparent = true;
    m.onBeforeCompile = (s) => {
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float there;varying float howMuch;').replace('#include <project_vertex>', '#include <project_vertex>\nhowMuch=there;');
      s.fragmentShader = s.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying float howMuch;')
        .replace('#include <alphatest_fragment>', '#include <alphatest_fragment>\nif(howMuch<.02)discard;diffuseColor.a*=howMuch;');
    };
  }
  return there;
}
/* which line something belongs to, as the shader below knows it: its attribute `line` */
export const lineOf = (W, r) => W.routes.indexOf(r) + 1;
/* That for a shader, `p` being the place on the map of what it draws, and its attribute `line` the line it belongs to: another one that passes
   there is not touched. It is measured along the line, so what is past the end is gone as well. `least`: with less of it left than this nothing
   is drawn */
export function thin(material, W, p, before) {
  const { uniforms } = stateOf(W);
  material.transparent = true;
  material.onBeforeCompile = (s, R) => {
    before?.(s, R);
    Object.assign(s.uniforms, uniforms);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float line;varying vec3 lies;')
      .replace('#include <project_vertex>', `#include <project_vertex>\nlies=vec3(${p},line);`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 lies;uniform vec4 leaves[${MOST}];uniform vec2 whose[${MOST}];uniform float ebbing;
        float ebb(){float e=1.;for(int i=0;i<${MOST};i++){if(whose[i].y<=0.||abs(whose[i].x-lies.z)>.5)continue;vec4 k=leaves[i];vec2 d=lies.xy-k.xy;
          float to=-dot(d,k.zw),side=fract(whose[i].x)>.1?0.:abs(d.x*k.w-d.y*k.z);if(to>-${BEYOND.toFixed(1)}||side==0.)e=min(e,mix(1.,max(smoothstep(-ebbing,0.,to),smoothstep(3.,4.,side)),whose[i].y));}return e;}`)
      .replace('#include <alphatest_fragment>', `#include <alphatest_fragment>\nfloat rest=ebb();if(rest<.02)discard;diffuseColor.a*=rest;`);
  };
  return material;
}
