/* How "You" comes onto the homepage's map: a soft shadow gathers on the ground, the bubble falls onto it from above the top of the screen, and its landing is felt. It is squashed and springs
   back on its point, blue rings run out over the land, and the trees and the buildings round it are pushed away from the hit. After that it is the marker that it always was (you.js, which
   asks for `step` and `bubble` in every frame). The app has none of this. */
import * as T from 'three';
import { clamp, lerp, smooth } from '../util.js';

/* In seconds. `gathers`: how long the shadow is there by itself. `falls`: from above the screen to the ground. `settles`: from the hit until nothing of it is left. `quick`: how many times
   faster than the reader's own the springs go, and `rings`: when each sets out after the hit */
export const WHOLE = { gathers: 0.3, falls: 0.6, settles: 1.2, quick: 1, rings: [0, 0.13, 0.28] };
/* at the station from where the cows are looked for: soon over, with one ring */
export const SHORT = { gathers: 0, falls: 0.28, settles: 0.4, quick: 2, rings: [0] };
/* a frame counts for no more than this, so that on a slow phone the fall is seen too */
const FRAME = 0.05;
/* the bubble at the end of its fall: so many times as tall as it is. And at the start of it: so many times as large, as it is nearer to the reader */
const STRETCH = 1.3;
const NEARER = 1.7;
/* the spring that it stands on: how deep it is pressed, how often it swings in a second, and how soon that is over */
const [DEEP, OFTEN, DIES] = [0.86, 2.7, 4.4];
/* everything on the ground goes by how wide the bubble is: how far the rings run, how wide the shadow is, and how far off a tree still feels it */
const RUNS = 3.4;
const SHADE = 0.62;
const FEELS = 2.6;
/* one ring is on its way for this long. The push goes out as fast as the first of them does at its start */
const RING = 0.9;
/* how far the top of the nearest tree is pushed over, as a share of its height, and what a building's spring gets */
const PUSH = 0.95;
const KICK = 8;
/* the camera stands once the place has moved less than this on the screen, in pixels a second, for so long */
const [STILL, HOLDS] = [14, 0.18];

/* What there is of it `t` seconds after it began, written into `out`: `up`, 1 above the screen and 0 on the ground, `wide` and `high`, the bubble's shape, `dot`, how much of the dot there
   is, `shade`, how dark the shadow is, and `hit`, how long ago it landed (below nothing before that). True while there is more to come */
export function fall(t, how, out) {
  const u = clamp((t - how.gathers) / how.falls, 0, 1);
  const hit = t - how.gathers - how.falls;
  const b = Math.max(0, hit) * how.quick;
  out.hit = hit;
  out.up = 1 - u * (0.2 + 0.8 * u * u);
  if (hit < 0) {
    const size = lerp(NEARER, 1, u);
    const high = lerp(1, STRETCH, u);
    out.high = high * size;
    out.wide = size / Math.sqrt(high);
  } else {
    const q = 2 * Math.PI * OFTEN * b;
    const rests = 1 - smooth(how.settles * how.quick * 0.6, how.settles * how.quick, b);
    out.high = 1 + rests * Math.exp(-DIES * b) * ((STRETCH - 1) * Math.cos(q) - DEEP * Math.sin(q));
    out.wide = 1 / Math.sqrt(out.high);
  }
  out.dot = hit < 0 ? 0 : 1 - Math.exp(-7 * b) * Math.cos(12 * b);
  out.shade = hit < 0 ? smooth(0, how.gathers + how.falls, t) : 1 - smooth(0, 0.5, b);
  return hit < how.settles;
}

/* The trees' part of it: each leans away from the hit and swings back, the less the further off it is. `hit`: where, how long ago and how strong; `span`: how far that is felt */
export const PUSHED = {
  uniforms: 'uniform vec4 hit;uniform float span;',
  glsl: `vec2 hd=at.xz-hit.xy;float hr=length(hd),hw=hit.z-hr/span*.16,hs=hw>0.?hit.w*exp(-1.1*hr/span)*exp(-3.6*hw)*sin(13.*hw):0.;vec3 hp=vec3(hd.x,0.,hd.y)/max(hr,.01)*hs*uv.y*uv.y*at.w*gr;`,
};

export function drop({ W, cam, size, host, calm, waking, night }) {
  const hit = { value: new T.Vector4(0, 0, 99, 0) };
  const span = { value: 1 };
  const pose = { waits: false, busy: false, up: 0, wide: 1, high: 1, dot: 1, shade: 0, hit: 0 };
  /* all that is on the ground is one sheet: its shadow, and the rings, each with how far out it is and how much of it there is */
  const rings = [new T.Vector2(), new T.Vector2(), new T.Vector2()];
  const sheet = new T.PlaneGeometry(2, 2);
  sheet.rotateX(-Math.PI / 2);
  const land = new T.Mesh(
    sheet,
    new T.ShaderMaterial({
      uniforms: { tone: { value: new T.Color() }, shade: { value: 0 }, shadow: { value: 0.1 }, rings: { value: rings }, night },
      transparent: true,
      depthWrite: false,
      /* it goes over the trees and the houses, which would hide nearly all of it */
      depthTest: false,
      vertexShader: 'varying vec2 p;void main(){p=position.xz;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
      fragmentShader: `varying vec2 p;uniform vec3 tone;uniform float shade,shadow,night;uniform vec2 rings[3];
      void main(){float d=length(p),a=shade*(1.-smoothstep(.15,1.,d/shadow));vec4 c=vec4(0.,0.,0.,a);
      for(int i=0;i<3;i++){float w=(d-rings[i].x)/.055,line=exp(-w*w*3.),fill=smoothstep(rings[i].x-.5,rings[i].x,d)*step(d,rings[i].x)*.3,k=max(line,fill)*rings[i].y;
      c=mix(c,vec4(mix(tone,vec3(1.),line*line*.45),1.),k);}
      if(c.a<.004)discard;gl_FragColor=vec4(c.rgb/max(c.a,.001)*min(1.,c.a),c.a);
#include <colorspace_fragment>
      }`,
    }),
  );
  land.renderOrder = 18;
  land.frustumCulled = false;
  land.visible = false;
  /* who has come onto the map already, whose turn it is, what is on its way, how long that has been so, and how long the camera has stood */
  const been = new Set();
  let whose = null;
  let how = null;
  let t = 0;
  let stood = 0;
  let toned = '';
  const was = new T.Vector2();
  const on = new T.Vector3();
  /* the buildings, each with how far from the hit it is until that has come to it */
  const due = new Float32Array(W.marks.length).fill(-1);
  function over() {
    how = null;
    stood = 0;
    land.visible = false;
    hit.value.w = 0;
    due.fill(-1);
  }
  /* is its place in the part of the screen that is clear, with the camera at rest? */
  function comes(dt, foot) {
    const { w, h } = size();
    on.copy(foot).project(cam);
    const [x, y] = [((on.x + 1) / 2) * w, ((1 - on.y) / 2) * h];
    const moved = Math.hypot(x - was.x, y - was.y);
    was.set(x, y);
    const i = host.insets() || {};
    const seen = x > (i.left || 0) && x < w - (i.right || 0) && y > (i.top || 0) && y < h - (i.bottom || 0);
    stood = seen && !waking() && dt > 0 && moved < STILL * dt ? stood + dt : 0;
    return stood > HOLDS;
  }
  function struck(foot, W1) {
    hit.value.set(foot.x, foot.z, 0, PUSH);
    span.value = W1 * FEELS;
    W.marks.forEach((m, i) => {
      const far = Math.hypot(lerp(m.stand[0], m.p[0], m.way || 0) - foot.x, lerp(m.stand[1], m.p[1], m.way || 0) - foot.z) / span.value;
      due[i] = far < 2.2 ? far : -1;
    });
  }
  return {
    land,
    hit,
    span,
    /* whose place it is that "You" stands on now: 'reader', 'cows', or null for one that is simply there. `late`: it is too late to begin */
    turn(who, late) {
      if (who !== whose) {
        whose = who;
        over();
      }
      if (late && !how) been.add(who);
    },
    /* `foot`: where it stands. `wide`: how wide the bubble is, in map units. Null where it is simply there */
    step(dt, foot, wide, tone) {
      if (!how && (!whose || been.has(whose))) return null;
      if (calm() || host.stopped?.()) {
        been.add(whose);
        over();
        return null;
      }
      const secs = Math.min(dt, FRAME);
      if (!how) {
        pose.waits = !comes(dt, foot);
        pose.busy = stood > 0;
        if (pose.waits) return pose;
        how = whose === 'reader' ? WHOLE : SHORT;
        t = 0;
        been.add(whose);
      } else t += secs;
      const more = fall(t, how, pose);
      if (!more) {
        over();
        return null;
      }
      pose.busy = true;
      if (pose.hit >= 0 && pose.hit < secs) struck(foot, wide);
      if (pose.hit >= 0) {
        hit.value.z = pose.hit * how.quick;
        hit.value.w = PUSH * (1 - smooth(0.5, 1, pose.hit / how.settles));
        for (let i = 0; i < due.length; i++) {
          if (due[i] < 0 || pose.hit < due[i] * 0.16) continue;
          W.marks[i].speed += KICK * Math.exp(-1.1 * due[i]) * PUSH;
          due[i] = -1;
        }
      }
      if (tone !== toned) land.material.uniforms.tone.value.setStyle(`rgb(${(toned = tone).replace(/ /g, '')})`);
      const { shade, shadow } = land.material.uniforms;
      shade.value = 0.42 * pose.shade;
      /* it draws together under what comes down */
      shadow.value = (SHADE / RUNS) * (1 + 0.9 * pose.up);
      for (let i = 0; i < rings.length; i++) {
        const v = i < how.rings.length ? ((pose.hit - how.rings[i]) / RING) * (how === SHORT ? RING / how.settles : 1) : -1;
        rings[i].set(v > 0 ? (0.96 - 0.1 * i) * (1 - (1 - Math.min(1, v)) ** 2.4) : -1, v > 0 && v < 1 ? (1 - v) ** 1.1 * 0.95 : 0);
      }
      land.visible = true;
      land.scale.setScalar(wide * RUNS);
      return pose;
    },
  };
}
