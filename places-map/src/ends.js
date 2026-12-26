/* Where a line leaves the land: at the edge of the map, and of a town that stands raised by itself. A line and its trains fade out on the
   way there, over the last of the land, so that nothing of them stops dead, is cut off or hangs over the edge. */
import { YAW } from './constants.js';
import { inPoly, lerp } from './util.js';

/* How far before its end a line is gone, and how far before it it is still whole, in map units: [from far off, from close to] */
const GONE = [0.1, 0.05];
const WHOLE = [4.4, 1.1];
/* half as wide as a line is drawn, from far off and from close to: all of that is on the land where it ends */
const HALF = [1.7, 0.5];
/* where it is looked at for that, across it: there can be a gap between two towns under its middle */
const ACROSS = [-1, -0.7, -0.4, 0, 0.4, 0.7, 1];
/* how much of that it has with a whole town in view (stature.js) */
const DRAWN = 0.45;
/* how far past an end a line is still kept out of sight */
const BEYOND = 14;
/* as many ends as there can be at a time */
const MOST = 12;

/* The words where a line goes into London: how far their middle is to the right of its end and towards us, as the forest rests, and how far
   down, beside the land and not on it */
const SIGNS = { chingford: [-10.5, 10], main: [-0.8, 8] };
const DOWN = -3;

/* The last place on the way off the land where all of the line's width is on it (`on`), or all of it as a town at rest is seen, or its middle.
   `d` is a place along it just past the edge, `way` which way that is, 1 or -1, and `most` how many tenths of a unit back it is looked for: further
   where the land ends there than where another town goes on */
function last(W, on, r, d, way, half, most) {
  for (const across of [ACROSS, ACROSS.map((v) => v * DRAWN), [0]])
    for (let k = 0; k < most; k++) if (whole(W, on, r, d - way * k * 0.1, half, across)) return d - way * k * 0.1;
  return d;
}
/* whether the line is on the land at this place along it, across all its width */
function whole(W, on, r, at, half, across = ACROSS) {
  const [a, q, b] = [-0.3, 0, 0.3].map((v) => W.where(r, at + v));
  const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  const [x, y] = [(-(b[1] - a[1]) / l) * half, ((b[0] - a[0]) / l) * half];
  return across.every((v) => on([q[0] + x * v, q[1] + y * v]));
}
/* A bit of a line at the very edge of its town, too short to be whole anywhere, with the rest of it there again after a stretch past the edge: it
   has no ends of its own, and is gone with what lies past the end of the rest */
function scrap(r, i) {
  const s = r.runs[i];
  return s.b - s.a < WHOLE[0] && [-1, 1].some((way) => {
    const v = !r.runs[i + way]?.t && r.runs[i + way * 2];
    return v && v.t === s.t && v.b - v.a > WHOLE[0] && (way > 0 ? v.a - s.a : s.b - v.b) < BEYOND - WHOLE[0] / 2;
  });
}
/* A line that runs along the edge of the land for more than `LONG`, with a part of its width over it, leaves the land where that begins: the last
   place before it, or null where this stretch of it has none. From there on all of it is gone. It is looked at a unit at a time, as this is in the
   first frame of a town that rises */
const LONG = 6;
function edged(W, on, r, s, half) {
  const over = (d) => !whole(W, on, r, d, half, [-1, 1]);
  let n = 0;
  for (let d = s.a + WHOLE[0]; d < s.b - WHOLE[0]; d++) {
    n = over(d) ? n + 1 : 0;
    if (n <= LONG) continue;
    d -= LONG;
    while (over(d)) d -= 0.1;
    return d;
  }
  return null;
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
        const at = HALF.map((half) => (rest && edged(W, on, r, s, half)) || last(W, on, r, way > 0 ? s.b : s.a, way, half, next.t && !alone ? 40 : 64));
        list.push({ r, way, at, rest, p: W.where(r, at[0]) });
      }
    }
  return list;
}

const kept = new WeakMap();
function stateOf(W) {
  if (!kept.has(W)) {
    const uniforms = { leaves: { value: new Array(MOST * 4).fill(0) }, whose: { value: new Array(MOST * 2).fill(0) }, ebbing: { value: [0, 0] } };
    kept.set(W, { uniforms, map: endsOf(W, W.townOf, (s, next, then) => !next.t && !then), towns: new Map(), key: '', now: [] });
    fades(W, null, 0, 0);
  }
  return kept.get(W);
}
/* where the lines leave the map, with the words that stand there */
export const mapEnds = (W) => {
  const [C, N] = [Math.cos(YAW), Math.sin(YAW)];
  /* two lines that have become one by then leave it at one place */
  const places = stateOf(W).map.filter(({ p }, i, all) => !all.slice(0, i).some((e) => Math.hypot(e.p[0] - p[0], e.p[1] - p[1]) < 1));
  return places.map(({ r, p, way }) => {
    const [right, near] = (way > 0 && SIGNS[r.n]) || [];
    return { p, sign: right !== undefined && { x: p[0] + right * C + near * N, y: p[1] - right * N + near * C, z0: DOWN } };
  });
};
/* Where they fade now: at the ends of the map, and at the cut edges of the town `up` that stands by itself, or did until now, as far as it does
   (`alone`, 0 to 1). `close`: how near that is seen from, 0 to 1. A line is narrower then, so it goes on a little further, and is gone in a
   shorter way */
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
  const uncut = lerp(...WHOLE, close);
  state.now = [];
  list.forEach(([{ r, way, at, rest }, share], i) => {
    const d = lerp(...at, close);
    const [p, q] = [W.where(r, d), W.where(r, d - way * 2)];
    const l = Math.hypot(p[0] - q[0], p[1] - q[1]) || 1;
    leaves.value.splice(i * 4, 4, ...p, (p[0] - q[0]) / l, (p[1] - q[1]) / l);
    whose.value.splice(i * 2, 2, lineOf(W, r) + (rest ? 0.25 : 0), share);
    if (share === 1) state.now.push([p, W.where(r, d - way * uncut)]);
  });
  ebbing.value = [lerp(...GONE, close), uncut];
}
/* the ends as they are now: where each line is gone, and where it is still whole */
export const leaving = (W) => stateOf(W).now;
/* which line something belongs to, as the shader below knows it: its attribute `line` */
export const lineOf = (W, r) => W.routes.indexOf(r) + 1;
/* That for a shader, `p` being the place on the map of what it draws, and its attribute `line` the line it belongs to: another one that passes
   there is not touched. It is measured along the line, so what is past the end is gone as well. `least`: with less of it left than this nothing
   is drawn */
export function thin(material, W, p, before, least = '.02') {
  const { uniforms } = stateOf(W);
  material.transparent = true;
  material.onBeforeCompile = (s, R) => {
    before?.(s, R);
    Object.assign(s.uniforms, uniforms);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float line;varying vec3 lies;')
      .replace('#include <project_vertex>', `#include <project_vertex>\nlies=vec3(${p},line);`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 lies;uniform vec4 leaves[${MOST}];uniform vec2 whose[${MOST}],ebbing;
        float ebb(){float e=1.;for(int i=0;i<${MOST};i++){if(whose[i].y<=0.||abs(whose[i].x-lies.z)>.5)continue;vec4 k=leaves[i];vec2 d=lies.xy-k.xy;
          float to=-dot(d,k.zw),side=fract(whose[i].x)>.1?0.:abs(d.x*k.w-d.y*k.z);if(to>-${BEYOND.toFixed(1)}||side==0.)e=min(e,mix(1.,max(smoothstep(ebbing.x,ebbing.y,to),smoothstep(3.,4.,side)),whose[i].y));}return e;}`)
      .replace('#include <alphatest_fragment>', `#include <alphatest_fragment>\nfloat rest=ebb();if(rest<${least})discard;diffuseColor.a*=rest;`);
  };
  return material;
}
