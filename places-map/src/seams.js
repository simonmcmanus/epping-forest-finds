/* The seams between the towns: one thin quiet line along each border two of them share, as wide on the page from far off as from near. It is
   there while the land on both its sides lies level, and gone as soon as one of them rises. It only darkens what is under it, by day and by night */
import * as T from 'three';
/* half as wide as it is, in pixels of the page, and what is left of the light on it */
const HALF = 0.7;
const TONE = [0.7, 0.78, 0.62];

export function seams(W, size) {
  const [at, along, side, pair, index] = [[], [], [], [], []];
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
      for (const [p, from, to] of [[a, before, b], [b, a, after]])
        for (const s of [-1, 1]) {
          const l = Math.hypot(to[0] - from[0], to[1] - from[1]) || 1;
          at.push(p[0], 0, p[1]);
          along.push((to[0] - from[0]) / l, (to[1] - from[1]) / l);
          side.push(s);
          pair.push(t.i, t.beside[k]);
        }
      index.push(v, v + 1, v + 2, v + 2, v + 1, v + 3);
    }
  }
  const g = new T.BufferGeometry();
  for (const [name, list, n] of [['position', at, 3], ['along', along, 2], ['side', side, 1], ['pair', pair, 2]]) g.setAttribute(name, new T.Float32BufferAttribute(list, n));
  g.setIndex(index);
  const high = { value: new Array(W.towns.length).fill(0) };
  const page = { value: new T.Vector2(1, 1) };
  const mesh = new T.Mesh(
    g,
    new T.ShaderMaterial({
      uniforms: { high, page },
      transparent: true,
      depthWrite: false,
      side: T.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -4,
      blending: T.CustomBlending,
      blendSrc: T.ZeroFactor,
      blendDst: T.SrcColorFactor,
      blendSrcAlpha: T.ZeroFactor,
      blendDstAlpha: T.OneFactor,
      vertexShader: `attribute vec2 along,pair;attribute float side;uniform float high[${W.towns.length}];uniform vec2 page;varying float over,there;
        void main(){
          float a=high[int(pair.x)],b=high[int(pair.y)];there=1.-smoothstep(.02,.3,abs(a-b));
          vec4 p=modelViewMatrix*vec4(position.x,max(a,b)+.004,position.z,1.),q=p+modelViewMatrix*vec4(along.x,0.,along.y,0.)*.05;
          vec4 c=projectionMatrix*p,d=projectionMatrix*q;
          vec2 way=normalize((d.xy/d.w-c.xy/c.w)*page+vec2(1e-6,0.));
          over=side*${(HALF + 0.7).toFixed(2)};
          c.xy+=vec2(-way.y,way.x)*over*2./page*c.w;gl_Position=c;}`,
      fragmentShader: `varying float over,there;
        void main(){float k=there*(1.-smoothstep(${(HALF - 0.4).toFixed(2)},${(HALF + 0.6).toFixed(2)},abs(over)));if(k<.01)discard;gl_FragColor=vec4(mix(vec3(1.),vec3(${TONE}),k),1.);}`,
    }),
  );
  mesh.frustumCulled = false;
  return {
    mesh,
    /* `heights`: how high the land of each town is now. True when any two that share a border are level enough for a line */
    lie(heights) {
      heights.forEach((v, i) => (high.value[i] = v));
      page.value.set(size().w, size().h);
    },
  };
}
