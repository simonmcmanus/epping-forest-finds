/* Where a line leaves the land: at the edge of the map, and of a town that stands raised by itself. A line and its trains fade out on the
   way there, over the last of the land, so that nothing of them stops dead, is cut off or hangs over the edge. */
import { YAW } from './constants.js';
import { inPoly, lerp } from './util.js';

/* How far before its end a line is gone, and how far before it it is still whole, in map units: [from far off, from close to] */
const GONE = [0.1, 0.05];
const WHOLE = [4.4, 1.1];
/* half as wide as a line is drawn, from far off and from close to: all of that is on the land where it ends */
const HALF = [1.7, 0.5];
/* as many ends as there can be at a time */
const MOST = 12;

/* The words where a line goes into London: how far their middle is to the right of its end and towards us, as the forest rests, and how far
   down, beside the land and not on it */
const SIGNS = { chingford: [-10.5, 10], main: [-0.8, 8] };
const DOWN = -3;

/* The last place on the way off this land where all of the line's width is on it. `d` is a place along it just past the edge, and `way` which
   way that is, 1 or -1 */
function last(W, t, r, d, way, half) {
  for (let k = 0; k < 40; k++) {
    const [a, q, b] = [-0.3, 0, 0.3].map((v) => W.where(r, d + v));
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const [x, y] = [(-(b[1] - a[1]) / l) * half, ((b[0] - a[0]) / l) * half];
    if (inPoly(q[0] + x, q[1] + y, t.poly) && inPoly(q[0] - x, q[1] - y, t.poly)) break;
    d -= way * 0.1;
  }
  return d;
}
const endOf = (W, r, s, way) => ({ r, way, at: HALF.map((half) => last(W, s.t, r, way > 0 ? s.b : s.a, way, half)) });
/* every end of these stretches of line. A line that begins at its last station does not leave the land there */
function endsOf(W, wanted) {
  const list = [];
  for (const r of W.routes)
    for (const [i, s] of r.runs.entries()) {
      if (!s.t || !r.trains) continue;
      for (const way of [-1, 1]) {
        const next = r.runs[i + way];
        if (!next || !wanted(s, next, r.runs[i + way * 2])) continue;
        const e = endOf(W, r, s, way);
        list.push({ ...e, p: W.where(r, e.at[0]) });
      }
    }
  return list;
}

const kept = new WeakMap();
function stateOf(W) {
  if (!kept.has(W)) {
    const uniforms = { leaves: { value: new Array(MOST * 4).fill(0) }, whose: { value: new Array(MOST * 2).fill(0) }, ebbing: { value: [0, 0] } };
    kept.set(W, { uniforms, map: endsOf(W, (s, next, then) => !next.t && !then), towns: new Map(), key: '' });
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
/* Where they fade now: at the ends of the map, and at the cut edges of the town `t` that stands by itself, as far as it does (`alone`, 0 to 1).
   `close`: how near that is seen from, 0 to 1. A line is narrower then, so it goes on a little further, and is gone in a shorter way */
export function fades(W, t, alone, close) {
  const state = stateOf(W);
  const key = `${t?.slug},${alone.toFixed(3)},${close.toFixed(3)}`;
  if (state.key === key) return;
  state.key = key;
  if (t && !state.towns.has(t)) state.towns.set(t, endsOf(W, (s) => s.t === t));
  const own = t ? state.towns.get(t) : [];
  const same = (a) => (b) => a.r === b.r && a.way === b.way && Math.abs(a.at[0] - b.at[0]) < 1;
  const list = [...state.map.map((e) => [e, 1]), ...own.filter((e) => !state.map.some(same(e))).map((e) => [e, alone])].slice(0, MOST);
  const { leaves, whose, ebbing } = state.uniforms;
  whose.value.fill(0);
  list.forEach(([{ r, way, at }, share], i) => {
    const d = lerp(...at, close);
    const [p, q] = [W.where(r, d), W.where(r, d - way * 2)];
    const l = Math.hypot(p[0] - q[0], p[1] - q[1]) || 1;
    leaves.value.splice(i * 4, 4, ...p, (p[0] - q[0]) / l, (p[1] - q[1]) / l);
    whose.value.splice(i * 2, 2, lineOf(W, r), share);
  });
  ebbing.value = [lerp(...GONE, close), lerp(...WHOLE, close)];
}
/* which line something belongs to, as the shader below knows it: its attribute `line` */
export const lineOf = (W, r) => W.routes.indexOf(r) + 1;
/* That for a shader, `p` being the place on the map of what it draws, and its attribute `line` the line it belongs to: another one that passes
   there is not touched. It is measured along the line, so what is past the end is gone as well */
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
      .replace('#include <common>', `#include <common>\nvarying vec3 lies;uniform vec4 leaves[${MOST}];uniform vec2 whose[${MOST}],ebbing;
        float ebb(){float e=1.;for(int i=0;i<${MOST};i++){if(whose[i].y<=0.||abs(whose[i].x-lies.z)>.5)continue;vec4 k=leaves[i];vec2 d=lies.xy-k.xy;
          float to=-dot(d,k.zw),side=abs(d.x*k.w-d.y*k.z);if(to>-12.)e=min(e,mix(1.,max(smoothstep(ebbing.x,ebbing.y,to),smoothstep(3.,4.,side)),whose[i].y));}return e;}`)
      .replace('#include <alphatest_fragment>', '#include <alphatest_fragment>\nfloat rest=ebb();if(rest<.02)discard;diffuseColor.a*=rest;');
  };
  return material;
}
