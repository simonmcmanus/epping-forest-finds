/* The gold boundary of the app's own map, carried on to the 3D one: round each town, and so along the borders two of them share, with the casing
   that the flat map draws beside it. As wide on the page from far off as from near, and on each town at its own height. Where two towns lie level
   their shared border is drawn once, by the town that comes first. It is drawn over what is under it in the app's own colours, by day or by night */
import * as T from 'three';
import { distLine } from './util.js';
/* Half as wide as the gold and its casing are, in pixels of the page: with the whole forest in view, and with one town raised by itself
   (the flat map's 1.5 and 2.5 pixels over 3.5, js/renderer.js) */
const LINE = [0.75, 1.25];
const CASING = 1.75;
/* Drawn this much nearer to the eye, in map units, so that it goes on over the trees that stand at it: not by a railway, where a train would have
   it across its roof */
const OVER = 1.7;
const BY_RAIL = 2.4;

/* "rgba(134, 102, 12, 0.92)": as the shader takes it, which writes the page's own colours */
const rgba = (css) => {
  const [r, g, b, a = 1] = String(css).match(/[\d.]+/g).map(Number);
  return new T.Vector4(r / 255, g / 255, b / 255, a);
};

/* `colours`: the line and its casing by day and by night, as the app gives them (`border`). `night`: how far it is night, 0 to 1 */
export function gold(W, size, colours, night) {
  const [day, dark] = colours.map(([line, casing]) => [rgba(line), rgba(casing)]);
  const [at, along, side, pair, over, index] = [[], [], [], [], [], []];
  const clear = (p) => (W.routes.some((r) => distLine(...p, r.up, false) < BY_RAIL) ? 0 : OVER);
  for (const t of W.towns) {
    const n = t.poly.length;
    for (let k = 0; k < n; k++) {
      const [before, a, b, after] = [-1, 0, 1, 2].map((d) => t.poly[(k + d + n) % n]);
      const v = at.length / 3;
      for (const [p, from, to] of [[a, before, b], [b, a, after]])
        for (const s of [-1, 1]) {
          const l = Math.hypot(to[0] - from[0], to[1] - from[1]) || 1;
          at.push(p[0], 0, p[1]);
          along.push((to[0] - from[0]) / l, (to[1] - from[1]) / l);
          side.push(s);
          over.push(clear(p));
          pair.push(t.i, t.beside[k]);
        }
      index.push(v, v + 1, v + 2, v + 2, v + 1, v + 3);
    }
  }
  const g = new T.BufferGeometry();
  for (const [name, list, n] of [['position', at, 3], ['along', along, 2], ['side', side, 1], ['pair', pair, 2], ['lift', over, 1]]) g.setAttribute(name, new T.Float32BufferAttribute(list, n));
  g.setIndex(index);
  const high = { value: new Array(W.towns.length).fill(0) };
  const stands = { value: new Array(W.towns.length).fill(0) };
  const page = { value: new T.Vector2(1, 1) };
  const wide = { value: LINE[0] };
  const mesh = new T.Mesh(
    g,
    new T.ShaderMaterial({
      uniforms: { high, stands, page, wide, night, dayLine: { value: day[0] }, dayCasing: { value: day[1] }, darkLine: { value: dark[0] }, darkCasing: { value: dark[1] } },
      transparent: true,
      depthWrite: false,
      side: T.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -6,
      vertexShader: `attribute vec2 along,pair;attribute float side,lift;uniform float high[${W.towns.length}],stands[${W.towns.length}];uniform vec2 page;varying float over,there;
        void main(){
          int own=int(pair.x),by=int(pair.y);float h=high[own];there=stands[own];
          if(by>=0&&by<own&&abs(h-high[by])<.02&&stands[by]>.02)there=0.;
          vec4 p=modelViewMatrix*vec4(position.x,h+.006,position.z,1.),q=p+modelViewMatrix*vec4(along.x,0.,along.y,0.)*.05;
          vec4 c=projectionMatrix*p,d=projectionMatrix*q;
          vec2 way=normalize((d.xy/d.w-c.xy/c.w)*page+vec2(1e-6,0.));
          over=side*${(CASING + 0.5).toFixed(2)};
          c.xy+=vec2(-way.y,way.x)*over*2./page*c.w;
          p.z+=lift;d=projectionMatrix*p;c.z=d.z/d.w*c.w;gl_Position=c;}`,
      fragmentShader: `uniform float wide,night;uniform vec4 dayLine,dayCasing,darkLine,darkCasing;varying float over,there;
        void main(){float d=abs(over),line=1.-smoothstep(wide-.4,wide+.4,d);
          vec4 c=mix(mix(dayCasing,darkCasing,night),mix(dayLine,darkLine,night),line);
          c.a*=(1.-smoothstep(${(CASING - 0.4).toFixed(2)},${(CASING + 0.4).toFixed(2)},d))*clamp(there,0.,1.);
          if(c.a<.01)discard;gl_FragColor=c;}`,
    }),
  );
  mesh.renderOrder = 3.5;
  mesh.frustumCulled = false;
  return {
    mesh,
    /* `heights` and `shown`: as the seams between the towns have them (seams.js) */
    lie(heights, shown) {
      heights.forEach((v, i) => (high.value[i] = v));
      shown.forEach((v, i) => (stands.value[i] = v));
      /* wider round a town that is up by itself */
      wide.value = LINE[shown.filter((v) => v > 0.5).length === 1 ? 1 : 0];
      page.value.set(size().w, size().h);
      mesh.visible = shown.some((v) => v > 0.01);
    },
  };
}
