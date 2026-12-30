/* Cut-out paintings that always face us, sharing the scene's depth so they sit in front of and behind each other.
   Pictures are held the right way up (flipY off, so they can be decoded off the main thread) and turned over here.
   `sprouts`: trees that come up in a ripple, from this place on the map and for so many seconds now (opening.js).
   `stood`: how large each of a town's pubs and churches is drawn (plots.js). A tree that one covers is drawn as much smaller.
   `panes` makes it a building: at night it is a little lighter and warmer than the trees, and some light is on in its
   windows (data/panes.json). `about` makes them bushes about a building: each is `off` from the building's foot, along the
   view and up it, in the building's own size, and `off.z` nearer to us or further without moving on the screen. `heading` is how far its foot is turned from facing us, as a cosine and a sine (beside.js). */
import { CANOPY, GLSL as THINNING, thinned } from './wayside.js';
import * as T from 'three';
import { PLOTS, REAL, SOFT, SPOT, STEPS, cleared } from './plots.js';
import { STANDS } from './opening.js';
import { closeTree } from './stature.js';
import { OPENING } from './settings.js';
import { lerp, smooth } from './util.js';
/* `taken()` for a shader: how much of a thing with this mark (`gone`, plots.js, whose `cleared` it is) has made way, 0 to 1 */
export const GONE_DECL = `attribute float gone;uniform float stood[${2 * PLOTS + 1}];float hidden(float c){if(c<.5)return 0.;float need=floor(c/${SPOT}.)/${STEPS}.;return smoothstep(need*${SOFT},need,stood[int(mod(c,${SPOT}.)+.5)-1]);}float taken(){float far=floor(gone/${REAL}.),near=gone-far*${REAL}.;if(near<0.){far-=1.;near+=${REAL}.;}else if(near>=${REAL}.){far+=1.;near-=${REAL}.;}return max(hidden(near),hidden(far));}`;
/* What stands between the camera and the building of the place that is open sinks while it is, or a tree or a house would hide the front that the
   camera has turned to (map.js `unblock`). `openAt`: the middle of its front on the land, and the way out of the front to the camera. `openBy`: half its
   width, how far the building goes back from its front, how far in front a thing hides it for each unit of the thing's height (from the camera's
   pitch), and how much of the sinking is done, 0 to 1. `inFront` is this sum for who asks what is on the screen: `h` tall and `w` wide, standing at x, z.
   Nothing beside the building or behind it goes, nor what stands too far off to reach it */
export const OPEN_DECL = `uniform vec4 openAt,openBy;float inFront(vec2 p,float h,float w){if(openBy.w<=0.)return 0.;vec2 o=p-openAt.xy;float d=dot(o,openAt.zw),u=abs(o.x*openAt.w-o.y*openAt.z);return d>-openBy.y&&d<h*openBy.z&&u<openBy.x+(d>0.?w*.25:0.)?openBy.w:0.;}`;
export function inFront(open, x, z, h, w) {
  const { x: fx, y: fz, z: nx, w: nz } = open.openAt.value;
  const { x: half, y: deep, z: run, w: done } = open.openBy.value;
  const d = (x - fx) * nx + (z - fz) * nz;
  return d > -deep && d < h * run && Math.abs((x - fx) * nz - (z - fz) * nx) < half + (d > 0 ? w * 0.25 : 0) ? done : 0;
}
const PANES = 16;
const panesOf = (list) => Array.from({ length: PANES }, (_, i) => new T.Vector4(...(list[i] || [2, 2, 2, 2])));
/* the light of the night on a painting: moonlight on the trees and cows, and on a building a little more of it, not as blue
   and a trace lighter at its foot, with a soft light in its windows. By that light brick is less red than it is by day */
const MOON = 'k*mix(vec3(1.),vec3(.34,.43,.5),night)';
/* the woods of the whole forest are a little darker than one tree is, or they would be the lightest thing on the land */
const WOODS = 'k*mix(vec3(1.),mix(vec3(.34,.43,.5),vec3(.235,.335,.42),giant.y),night)';
export const DUSK = `mix(k,mix(mix(vec3(dot(k,vec3(.3,.59,.11))),k,.72)/mix(.72,1.06,smoothstep(0.,.45,hh))*mix(1.05,1.,smoothstep(0.,.5,hh))*vec3(.45,.413,.368),vec3(.68,.51,.25),glass()),night)`;
export function cutouts(tex, items, o = {}) {
  const geo = new T.InstancedBufferGeometry();
  geo.setAttribute('position', new T.BufferAttribute(new Float32Array([-0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0]), 3));
  geo.setAttribute('uv', new T.BufferAttribute(new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), 2));
  geo.setIndex([0, 1, 2, 0, 2, 3]);
  const n = items.length,
    at = new Float32Array(n * 4),
    cell = new Float32Array(n * 4),
    more = new Float32Array(n * 3);
  items.forEach((t, i) => {
    at.set([t.x, t.z0 || 0, t.y, t.h], i * 4);
    cell.set(t.cell || [0, 0, 1, 1], i * 4);
    /* the last: turned round or not, and 2 for one that is only there over the app's map */
    more.set([t.w, t.tone ?? 1, (t.flip ? -1 : 1) * (t.flat ? 2 : 1)], i * 3);
  });
  geo.setAttribute('at', new T.InstancedBufferAttribute(at, 4));
  geo.setAttribute('cell', new T.InstancedBufferAttribute(cell, 4));
  geo.setAttribute('stay', new T.InstancedBufferAttribute(new Float32Array(n).fill(1), 1));
  geo.setAttribute('more', new T.InstancedBufferAttribute(more, 3));
  if (o.about) geo.setAttribute('off', new T.InstancedBufferAttribute(Float32Array.from(items.flatMap((t) => t.off)), 3));
  if (o.grazed) geo.setAttribute('gap', new T.InstancedBufferAttribute(Float32Array.from(items.flatMap((t) => [t.gap, t.tall, t.own || 0])), 3));
  if (o.stood) geo.setAttribute('gone', new T.InstancedBufferAttribute(Float32Array.from(items, (t) => t.gone || 0), 1));
  if (o.thin) geo.setAttribute('wild', new T.InstancedBufferAttribute(Float32Array.from(items, (t) => t.wild || 0), 1));
  /* `bed`: a town's trees keep off the drawn railway, as its houses do (detail.js): `rail` is how far each is from it */
  if (o.bed) geo.setAttribute('rail', new T.InstancedBufferAttribute(Float32Array.from(items, (t) => t.rail), 1));
  geo.instanceCount = n;
  const mat = new T.ShaderMaterial({
    uniforms: {
      map: { value: tex },
      time: { value: 0 },
      sway: { value: o.sway || 0 },
      dim: { value: 0 },
      grow: { value: 1 },
      away: { value: 0 },
      keep: { value: 1 },
      kick: { value: 99 },
      amp: { value: 0 },
      from: { value: new T.Vector2() },
      rip: { value: new T.Vector3(0.022, 4.2, 15) },
      lean: { value: 0.55 },
      pop: { value: 1 },
      give: { value: 0 },
      /* a town's own trees (detail.js): one stands for those less than `apart` from it, and is `bulk` large. Those of a row have a gap below
         nothing, and `rowed` is both of these for them. From far off some are larger
         than life (`gap.y`, woods.js): `giant` is how large the tallest of them is, and how much of that is left. None stand
         in front of a herd (`grazed`, from meadows.js) */
      ...(o.grazed ? { apart: { value: 1 }, close: { value: 0 }, bulk: { value: 1 }, rowed: { value: new T.Vector2(1, 1) }, giant: { value: new T.Vector2() }, grazed: o.grazed.map, grazedBox: o.grazed.box, grazedNear: o.grazed.near } : {}),
      night: o.night || { value: 0 },
      ...(o.stood ? { stood: o.stood } : {}),
      ...(o.bed ? { bed: o.bed } : {}),
      ...(o.open || {}),
      ...(o.sprouts ? { sprouts: o.sprouts } : {}),
      ...(o.panes ? { panes: { value: panesOf(o.panes) }, heading: { value: new T.Vector2(1, 0) } } : {}),
      ...(o.about || {}),
      ...(o.thin ? { thin: o.thin.thin } : {}),
    },
    side: T.DoubleSide,
    alphaToCoverage: true,
    /* a soft edge must never thin the picture's own alpha: the app's map is right behind this canvas */
    blending: T.CustomBlending,
    blendSrc: T.OneFactor,
    blendDst: T.ZeroFactor,
    blendSrcAlpha: T.OneFactor,
    blendDstAlpha: T.OneFactor,
    vertexShader: `${o.panes || o.about ? 'uniform vec2 heading;' : ''}${o.about ? 'attribute vec3 off;' : ''}${o.stood ? GONE_DECL : ''}${o.open ? OPEN_DECL : ''}${o.bed ? 'attribute float rail;uniform float bed;' : ''}attribute vec4 at,cell;attribute vec3 more;attribute float stay;${o.grazed ? 'attribute vec3 gap;uniform float close;uniform vec2 giant;uniform vec2 rowed;uniform float apart,bulk,grazedNear;uniform sampler2D grazed;uniform vec4 grazedBox;' : ''}uniform float away,keep;varying vec2 vUv;varying float tone,hh;uniform float time,sway,grow,lean,pop,give,kick,amp;uniform vec2 from;uniform vec3 rip;${o.sprouts ? `uniform vec3 sprouts;float sprung(float t){return ${STANDS.glsl};}` : ''}${o.thin ? THINNING(o.thin.way) : ''}
      void main(){vec3 r=vec3(viewMatrix[0][0],viewMatrix[1][0],viewMatrix[2][0]),u=vec3(viewMatrix[0][1],viewMatrix[1][1],viewMatrix[2][1]);
      ${o.panes || o.about ? 'r=r*heading.x+vec3(r.z,0.,-r.x)*heading.y;' : ''}u=normalize(mix(vec3(0.,1.,0.),u,lean));float gr=grow*mix(abs(more.z)>1.5?0.:1.,stay*keep,away)${o.grazed ? ';vec2 as=gap.x<0.?rowed:vec2(apart,bulk);if(gap.z>0.)as=mix(as,vec2(.03,.24*gap.z),close);float own=as.y*max(smoothstep(as.x,as.x*1.18,abs(gap.x)),step(.001,gap.y));gr*=mix(own,max(own,gap.y*giant.x),giant.y);vec4 herd=texture2D(grazed,(at.xz-grazedBox.xy)*grazedBox.zw);gr*=1.-smoothstep(.3,.7,mix(herd.g,herd.b,grazedNear))' : ''};${o.sprouts ? `gr*=sprung(sprouts.z-distance(at.xz,sprouts.xy)*${OPENING.ripple}-fract(sin(at.x*12.9+at.z*78.2)*43758.5)*.1);` : ''}${o.stood ? 'gr*=1.-taken();' : ''}${o.bed ? 'gr*=mix(smoothstep(bed,bed+.12,rail),1.,step(.001,gap.z)*close);' : ''}${o.open ? 'gr*=1.-inFront(at.xz,at.w*gr,more.x*gr);' : ''}${o.thin ? 'float q=thinq(at.xz);gr*=thinsize(q);' : ''}float kw=kick-distance(at.xz,from)*rip.x,kb=kw>0.?amp*exp(-kw*rip.y)*sin(kw*rip.z):0.;${o.grazed ? 'kb*=1.+.4*giant.y;' : ''}float s=sway*uv.y*uv.y*sin(time*1.3+at.x*.35+at.z*.2)${o.about ? '+(1.-more.x/at.w)*.45*uv.y*uv.y*sign(off.x)' : ''};
      vec3 a=${o.grazed ? 'vec3(at.x,mix(-.018,at.y,smoothstep(.13,.25,apart))*gr,at.z)' : 'at.xyz'}+vec3(0.,away*.6,0.);a.xz=mix(a.xz,cameraPosition.xz,away*a.y/cameraPosition.y);
      ${o.thin ? (o.thin.way === 'sink' ? 'float sk=min(q,.999);fl=.35*q;' : o.thin.way === 'shrink' ? 'fl=smoothstep(0.,.55,q);' : 'fl=smoothstep(0.,.55,q);u=normalize(mix(u,vec3(-r.z,0.,r.x)*-1.,smoothstep(0.,.7,q)));a.y+=.012*q;') : ''}vec3 p=a+r*(${o.about ? 'off.x+' : ''}position.x*more.x+s)*gr*pop*(1.-give-kb*.45)+u*(${o.about ? 'off.y+' : ''}position.y*at.w${o.thin?.way === 'sink' ? '*(1.-sk)' : ''})*gr*pop*(1.+give+kb);${o.about ? 'p+=normalize(cameraPosition-p)*off.z*gr*pop;' : ''}vUv=cell.xy+vec2(more.z<0.?1.-uv.x:uv.x,${o.thin?.way === 'sink' ? 'uv.y*(1.-sk)+sk' : 'uv.y'})*cell.zw;${tex.flipY ? '' : 'vUv.y=1.-vUv.y;'}tone=more.y;hh=uv.y;gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);}`,
    fragmentShader: `uniform sampler2D map;uniform float dim,night;${o.grazed ? 'uniform vec2 giant;' : ''}varying vec2 vUv;varying float tone,hh;${o.thin ? 'varying float fl;' : ''}
      ${o.panes ? `uniform vec4 panes[${PANES}];vec4 c;
      float glass(){float w=0.;for(int i=0;i<${PANES};i++){vec4 p=panes[i];w=max(w,step(p.x,vUv.x)*step(vUv.x,p.z)*step(p.y,vUv.y)*step(vUv.y,p.w));}
        return w*smoothstep(.13,.04,dot(c.rgb,vec3(.3,.59,.11)));}` : 'vec4 c;'}
      void main(){c=texture2D(map,vUv);float a=c.a;a=clamp((a-.42)/max(fwidth(a),.0001)+.5,0.,1.);if(a<.02)discard;c.a=a;
      vec3 k=c.rgb*tone;k*=mix(.72,1.06,smoothstep(0.,.45,hh));k=mix(k,k*vec3(.62,.72,.74),dim);k=${o.panes ? DUSK : o.grazed ? WOODS : MOON};${o.thin ? `k=mix(k,${CANOPY}*(1.-.55*night),fl);` : ''}gl_FragColor=vec4(k,c.a);
#include <colorspace_fragment>
      }`,
  });
  const m = new T.Mesh(geo, mat);
  m.frustumCulled = false;
  return m;
}
/* A line on the land is drawn after all that stands there, and shines through that a little, so that it is not lost behind a house or a wood (story/walks.js): the four parts of it begin at
   this place in the order. What is told of, or is gone to, is drawn after them, behind what stands in front of it as ever: a line goes under its feet and behind it, and never over it */
export const LINES = 17;
export function overLines(mesh) {
  mesh.renderOrder = LINES + 3.5;
  /* among what can be seen through, all of which is drawn after the rest. It is as solid as before */
  for (const m of [mesh.material].flat()) m.transparent = true;
  return mesh;
}
/* A painting that stands at [x, z] is drawn only while some of it may be in the view: how large it is shows only on the graphics
   card, so three.js is told the ball that it is in, `reach` round a point `up` from the land */
export function inView(mesh, x, up, z, reach) {
  mesh.frustumCulled = true;
  const ball = (mesh.geometry.boundingSphere ||= new T.Sphere());
  ball.center.set(x, up, z);
  ball.radius = reach;
}
/* How tall one of a town's own trees is drawn now, in map units, with the wind's and a shove's part in it: the sum that is in the shader
   above, for who asks what is on the screen */
export function high(mesh, i, whole = mesh) {
  /* a town's trees that are there from close to are in parts of their own (detail.js) */
  const { near, at: parts } = mesh.userData;
  if (parts && i >= near) [mesh, i] = parts[i - near];
  const { at, gap } = mesh.geometry.attributes;
  const u = whole.material.uniforms;
  const [apart, bulk] = gap.getX(i) < 0 ? u.rowed.value.toArray() : closeTree(u.close.value, u.apart.value, u.bulk.value, gap.getZ(i));
  const is = mesh.geometry.attributes.gone?.getX(i);
  const left = is ? 1 - cleared(is, whole.material.uniforms.stood.value) : 1;
  const own = bulk * (gap.getY(i) > 0 ? 1 : smooth(apart, apart * 1.18, Math.abs(gap.getX(i))));
  const size = u.grow.value * lerp(own, Math.max(own, gap.getY(i) * u.giant.value.x), u.giant.value.y);
  const since = u.kick.value - Math.hypot(at.getX(i) - u.from.value.x, at.getZ(i) - u.from.value.y) * u.rip.value.x;
  const kick = since > 0 ? u.amp.value * Math.exp(-since * u.rip.value.y) * Math.sin(since * u.rip.value.z) * (1 + 0.4 * u.giant.value.y) : 0;
  const sunk = whole.material.uniforms.openBy ? inFront(whole.material.uniforms, at.getX(i), at.getZ(i), at.getW(i) * size * left, mesh.geometry.attributes.more.getX(i) * size * left) : 0;
  const wild = mesh.geometry.attributes.wild;
  const thin = wild ? thinned(at.getX(i), at.getZ(i), wild.getX(i), u.thin.value.toArray(), whole.userData.way) : 1;
  const rail = mesh.geometry.attributes.rail;
  const offRail = rail ? lerp(smooth(u.bed.value, u.bed.value + 0.12, rail.getX(i)), 1, gap.getZ(i) > 0 ? u.close.value : 0) : 1;
  return at.getW(i) * size * (1 + kick) * left * (1 - sunk) * thin * offRail;
}
