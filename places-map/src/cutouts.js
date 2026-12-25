/* Cut-out paintings that always face us, sharing the scene's depth so they sit in front of and behind each other.
   Pictures are held the right way up (flipY off, so they can be decoded off the main thread) and turned over here.
   `before`: it hides what is up to this much nearer to us than it is itself.
   `sprouts`: trees that come up in a ripple, from this place on the map and for so many seconds now (opening.js).
   `panes` makes it a building: at night it is a little lighter and warmer than the trees, and some light is on in its
   windows (data/panes.json). `heading` is how far its foot is turned from facing us, as a cosine and a sine (beside.js). */
import * as T from 'three';
import { STANDS } from './opening.js';
import { OPENING } from './settings.js';
import { lerp, smooth } from './util.js';
const PANES = 16;
const panesOf = (list) => Array.from({ length: PANES }, (_, i) => new T.Vector4(...(list[i] || [2, 2, 2, 2])));
/* the light of the night on a painting: moonlight on the trees and cows, and on a building a little more of it, not as blue
   and a trace lighter at its foot, with a soft light in its windows. By that light brick is less red than it is by day */
const MOON = 'k*mix(vec3(1.),vec3(.34,.43,.5),night)';
/* the woods of the whole forest are a little darker than one tree is, or they would be the lightest thing on the land */
const WOODS = 'k*mix(vec3(1.),mix(vec3(.34,.43,.5),vec3(.235,.335,.42),giant.y),night)';
const DUSK = `mix(k,mix(mix(vec3(dot(k,vec3(.3,.59,.11))),k,.72)/mix(.72,1.06,smoothstep(0.,.45,hh))*mix(1.05,1.,smoothstep(0.,.5,hh))*vec3(.45,.413,.368),vec3(.68,.51,.25),glass()),night)`;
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
  if (o.grazed) geo.setAttribute('gap', new T.InstancedBufferAttribute(Float32Array.from(items.flatMap((t) => [t.gap, t.tall])), 2));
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
      op: { value: 1 },
      /* a town's own trees (detail.js): one stands for those less than `apart` from it, and is `bulk` large. Those of a row have a gap below
         nothing, and `rowed` is both of these for them. From far off some are larger
         than life (`gap.y`, woods.js): `giant` is how large the tallest of them is, and how much of that is left. None stand
         in front of a herd (`grazed`, from meadows.js) */
      ...(o.grazed ? { apart: { value: 1 }, bulk: { value: 1 }, rowed: { value: new T.Vector2(1, 1) }, giant: { value: new T.Vector2() }, grazed: o.grazed.map, grazedBox: o.grazed.box, grazedNear: o.grazed.near } : {}),
      night: o.night || { value: 0 },
      ...(o.sprouts ? { sprouts: o.sprouts } : {}),
      ...(o.panes ? { panes: { value: panesOf(o.panes) }, heading: { value: new T.Vector2(1, 0) } } : {}),
    },
    transparent: !!o.cloud,
    depthWrite: !o.cloud,
    depthTest: !o.cloud || !!o.solid,
    side: T.DoubleSide,
    alphaToCoverage: !o.cloud,
    /* a soft edge must never thin the picture's own alpha: the app's map is right behind this canvas */
    ...(o.cloud
      ? {}
      : {
          blending: T.CustomBlending,
          blendSrc: T.OneFactor,
          blendDst: T.ZeroFactor,
          blendSrcAlpha: T.OneFactor,
          blendDstAlpha: T.OneFactor,
        }),
    vertexShader: `${o.panes ? 'uniform vec2 heading;' : ''}attribute vec4 at,cell;attribute vec3 more;attribute float stay;${o.grazed ? 'attribute vec2 gap;uniform vec2 giant;uniform vec2 rowed;uniform float apart,bulk,grazedNear;uniform sampler2D grazed;uniform vec4 grazedBox;' : ''}uniform float away,keep;varying vec2 vUv;varying float tone,hh;uniform float time,sway,grow,lean,pop,give,kick,amp;uniform vec2 from;uniform vec3 rip;${o.sprouts ? `uniform vec3 sprouts;float sprung(float t){return ${STANDS.glsl};}` : ''}
      void main(){vec3 r=vec3(viewMatrix[0][0],viewMatrix[1][0],viewMatrix[2][0]),u=vec3(viewMatrix[0][1],viewMatrix[1][1],viewMatrix[2][1]);
      ${o.panes ? 'r=r*heading.x+vec3(r.z,0.,-r.x)*heading.y;' : ''}u=normalize(mix(vec3(0.,1.,0.),u,lean));float gr=grow*mix(abs(more.z)>1.5?0.:1.,stay*keep,away)${o.grazed ? ';vec2 as=gap.x<0.?rowed:vec2(apart,bulk);float own=as.y*max(smoothstep(as.x,as.x*1.18,abs(gap.x)),step(.001,gap.y));gr*=mix(own,max(own,gap.y*giant.x),giant.y);vec4 herd=texture2D(grazed,(at.xz-grazedBox.xy)*grazedBox.zw);gr*=1.-smoothstep(.3,.7,mix(herd.g,herd.b,grazedNear))' : ''};${o.sprouts ? `gr*=sprung(sprouts.z-distance(at.xz,sprouts.xy)*${OPENING.ripple}-fract(sin(at.x*12.9+at.z*78.2)*43758.5)*.1);` : ''}float kw=kick-distance(at.xz,from)*rip.x,kb=kw>0.?amp*exp(-kw*rip.y)*sin(kw*rip.z):0.;${o.grazed ? 'kb*=1.+.4*giant.y;' : ''}float s=${o.cloud ? 'sway*sin(time*.12+at.x*.7)' : 'sway*uv.y*uv.y*sin(time*1.3+at.x*.35+at.z*.2)'};
      vec3 a=at.xyz${o.grazed ? '*vec3(1.,gr,1.)' : ''}+vec3(0.,away*.6,0.);a.xz=mix(a.xz,cameraPosition.xz,away*a.y/cameraPosition.y);
      vec3 p=a+r*(position.x*more.x+s)*gr*pop*(1.-give-kb*.45)+u*position.y*at.w*gr*pop*(1.+give+kb);vUv=cell.xy+vec2(more.z<0.?1.-uv.x:uv.x,uv.y)*cell.zw;${tex.flipY ? '' : 'vUv.y=1.-vUv.y;'}tone=more.y;hh=uv.y;gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);${o.before ? `vec4 q=projectionMatrix*(modelViewMatrix*vec4(p,1.)+vec4(0.,0.,${o.before.toFixed(1)},0.));gl_Position.z=q.z/q.w*gl_Position.w;` : ''}}`,
    fragmentShader: `uniform sampler2D map;uniform float dim,op,night;${o.grazed ? 'uniform vec2 giant;' : ''}varying vec2 vUv;varying float tone,hh;
      ${o.panes ? `uniform vec4 panes[${PANES}];vec4 c;
      float glass(){float w=0.;for(int i=0;i<${PANES};i++){vec4 p=panes[i];w=max(w,step(p.x,vUv.x)*step(vUv.x,p.z)*step(p.y,vUv.y)*step(vUv.y,p.w));}
        return w*smoothstep(.13,.04,dot(c.rgb,vec3(.3,.59,.11)));}` : 'vec4 c;'}
      void main(){c=texture2D(map,vUv);${o.cloud ? 'c.a*=op;if(c.a<.004)discard;' : 'float a=c.a;a=clamp((a-.42)/max(fwidth(a),.0001)+.5,0.,1.);if(a<.02)discard;c.a=a;'}
      vec3 k=c.rgb*tone;k*=mix(.72,1.06,smoothstep(0.,.45,hh))*${o.cloud ? '0.+1.' : '1.'};k=mix(k,k*vec3(.62,.72,.74),dim);k=${o.cloud ? 'c.rgb*mix(vec3(1.),vec3(.16,.19,.25),night)' : o.panes ? DUSK : o.grazed ? WOODS : MOON};gl_FragColor=vec4(k,c.a);
#include <colorspace_fragment>
      }`,
  });
  const m = new T.Mesh(geo, mat);
  m.frustumCulled = false;
  return m;
}
/* How tall one of a town's own trees is drawn now, in map units, with the wind's and a shove's part in it: the sum that is in the shader
   above, for who asks what is on the screen */
export function high(mesh, i) {
  const { at, gap } = mesh.geometry.attributes;
  const u = mesh.material.uniforms;
  const [apart, bulk] = gap.getX(i) < 0 ? u.rowed.value.toArray() : [u.apart.value, u.bulk.value];
  const own = bulk * (gap.getY(i) > 0 ? 1 : smooth(apart, apart * 1.18, Math.abs(gap.getX(i))));
  const size = u.grow.value * lerp(own, Math.max(own, gap.getY(i) * u.giant.value.x), u.giant.value.y);
  const since = u.kick.value - Math.hypot(at.getX(i) - u.from.value.x, at.getZ(i) - u.from.value.y) * u.rip.value.x;
  const kick = since > 0 ? u.amp.value * Math.exp(-since * u.rip.value.y) * Math.sin(since * u.rip.value.z) * (1 + 0.4 * u.giant.value.y) : 0;
  return at.getW(i) * size * (1 + kick);
}
