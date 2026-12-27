/* The seams between the towns: one thin quiet line along each border two of them share, as wide on the page from far off as from near. It is
   there while the land on both its sides is there and lies level. It goes as soon as one of them rises, and with the first of them that sinks into
   the country, as much as that one's land does. It has a soft light line along each side, so that it is found again over woods and between houses.
   It only darkens and lightens what is under it, by day and by night */
import * as T from 'three';
import { distLine } from './util.js';
/* Half as wide as it is, in pixels of the page, how far out the light line beside it goes, and how much of the light is left on the one and the
   other. `NEAR`: how much of all that there is from close to, where the towns are easily told apart */
const HALF = 0.9;
const OUT = 2.3;
const TONE = [0.42, 0.51, 0.36];
const LIGHT = [1.32, 1.3, 1.2];
const NEAR = 0.6;
/* From far off it goes on over the trees that stand at it, drawn this much nearer to the eye, in map units: not by a railway, where a train
   would have it across its roof */
const OVER = 1.7;
const BY_RAIL = 2.4;
const fixed = (list) => list.map((v) => v.toFixed(3));

export function seams(W, size) {
  const [at, along, side, pair, over, index] = [[], [], [], [], [], []];
  const clear = (p) => (W.routes.some((r) => distLine(...p, r.up, false) < BY_RAIL) ? 0 : OVER);
  for (const t of W.towns) {
    const n = t.poly.length;
    /* each stretch once, by the town that comes first */
    const mine = (k) => t.beside[(k + n) % n] > t.i;
    for (let k = 0; k < n; k++) {
      if (!mine(k)) continue;
      const [a, b] = [t.poly[k], t.poly[(k + 1) % n]];
      const before = mine(k - 1) ? t.poly[(k + n - 1) % n] : a;
      const after = mine(k + 1) ? t.poly[(k + 2) % n] : b;
      const v = at.length / 3;
      const lift = [a, b].map(clear);
      for (const [p, from, to] of [[a, before, b], [b, a, after]])
        for (const s of [-1, 1]) {
          const l = Math.hypot(to[0] - from[0], to[1] - from[1]) || 1;
          at.push(p[0], 0, p[1]);
          along.push((to[0] - from[0]) / l, (to[1] - from[1]) / l);
          side.push(s);
          over.push(lift[p === a ? 0 : 1]);
          pair.push(t.i, t.beside[k]);
        }
      index.push(v, v + 1, v + 2, v + 2, v + 1, v + 3);
    }
  }
  const g = new T.BufferGeometry();
  for (const [name, list, n] of [['position', at, 3], ['along', along, 2], ['side', side, 1], ['pair', pair, 2], ['lift', over, 1]]) g.setAttribute(name, new T.Float32BufferAttribute(list, n));
  g.setIndex(index);
  /* the towns on both sides of each border */
  const pairs = W.towns.flatMap((t) => [...new Set(t.beside)].filter((k) => k > t.i).map((k) => [t.i, k]));
  const high = { value: new Array(W.towns.length).fill(0) };
  const stands = { value: new Array(W.towns.length).fill(0) };
  const share = { value: 1 };
  const page = { value: new T.Vector2(1, 1) };
  const mesh = new T.Mesh(
    g,
    new T.ShaderMaterial({
      uniforms: { high, stands, page, share },
      transparent: true,
      depthWrite: false,
      side: T.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -4,
      blending: T.CustomBlending,
      /* twice what is drawn, times what is there: a half leaves it as it is */
      blendSrc: T.DstColorFactor,
      blendDst: T.SrcColorFactor,
      blendSrcAlpha: T.ZeroFactor,
      blendDstAlpha: T.OneFactor,
      vertexShader: `attribute vec2 along,pair;attribute float side,lift;uniform float high[${W.towns.length}],stands[${W.towns.length}],share;uniform vec2 page;varying float over,there;
        void main(){
          float a=high[int(pair.x)],b=high[int(pair.y)];there=min(stands[int(pair.x)],stands[int(pair.y)])*(1.-smoothstep(.02,.3,abs(a-b)));
          vec4 p=modelViewMatrix*vec4(position.x,max(a,b)+.004,position.z,1.),q=p+modelViewMatrix*vec4(along.x,0.,along.y,0.)*.05;
          vec4 c=projectionMatrix*p,d=projectionMatrix*q;
          vec2 way=normalize((d.xy/d.w-c.xy/c.w)*page+vec2(1e-6,0.));
          over=side*${OUT.toFixed(2)};
          c.xy+=vec2(-way.y,way.x)*over*2./page*c.w;
          p.z+=lift*smoothstep(.75,1.,share);d=projectionMatrix*p;c.z=d.z/d.w*c.w;gl_Position=c;}`,
      fragmentShader: `varying float over,there;uniform float share;
        void main(){float d=abs(over),dark=1.-smoothstep(${(HALF - 0.45).toFixed(2)},${(HALF + 0.45).toFixed(2)},d),light=(1.-dark)*(1.-smoothstep(${HALF.toFixed(2)},${OUT.toFixed(2)},d));
          vec3 c=vec3(1.)+(dark*vec3(${fixed(TONE.map((v) => v - 1))})+light*vec3(${fixed(LIGHT.map((v) => v - 1))}))*there*share;
          if(there<.01)discard;gl_FragColor=vec4(c*.5,1.);}`,
    }),
  );
  mesh.renderOrder = 3;
  mesh.frustumCulled = false;
  return {
    mesh,
    /* `heights`: how high the land of each town is now, `shown` how much of it is there, and `close` how near it is seen from, 0 to 1. Nothing is
       drawn while no two of them that share a border are there, as with one town raised by itself */
    lie(heights, shown, close) {
      share.value = 1 + (NEAR - 1) * close;
      heights.forEach((v, i) => (high.value[i] = v));
      shown.forEach((v, i) => (stands.value[i] = v));
      page.value.set(size().w, size().h);
      mesh.visible = pairs.some(([a, b]) => Math.min(shown[a], shown[b]) > 0.01);
    },
    /* how many borders have their line now */
    get there() {
      return mesh.visible ? pairs.filter(([a, b]) => Math.min(stands.value[a], stands.value[b]) > 0.01 && Math.abs(high.value[a] - high.value[b]) < 0.3).length : 0;
    },
  };
}
