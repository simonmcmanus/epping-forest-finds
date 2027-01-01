/* How "You" comes onto the homepage's map: a soft shadow gathers on the ground, the bubble falls onto it from above the top of the screen, and its landing is felt. It is squashed and springs
   back on its point, blue rings run out over the land, and the trees and the buildings round it are pushed away from the hit. After that it is the marker that it always was (you.js, which
   asks for its `step` in every frame). The app has none of this. */
import * as T from 'three';
import { clamp, lerp, smooth } from '../util.js';

/* In seconds. `gathers`: how long the shadow is there by itself. `falls`: from above the screen to the ground. `settles`: from the hit until nothing of it is left. `quick`: how many times
   faster than the reader's own the springs go, and `rings`: when each sets out after the hit */
export const WHOLE = { gathers: 0.3, falls: 0.6, settles: 1.2, quick: 1, rings: [0, 0.13, 0.28] };
/* at the station from where the cows are looked for: soon over, with one ring. The dot comes up in its gathering time, before the wording */
export const SHORT = { gathers: 0.3, falls: 0.28, settles: 0.4, quick: 2, rings: [0] };
/* the dot comes up in this long, before any wording. The wording falls with the bubble, stays for HOLD seconds after it lands, then fades in FADE seconds, leaving the dot */
const [DOTS, HOLD, FADE] = [0.3, 0.5, 0.6];
export const WORD_END = HOLD + FADE;
/* a frame counts for no more than this, so that on a slow phone the fall is seen too */
const FRAME = 0.05;
/* the bubble at the end of its fall: so many times as tall as it is. The marker is small on the whole forest, and is to be seen to land: it is so many times as large then, or this share of
   the screen's shorter side where that is more, and larger again at the start, as it is nearer to the reader */
const STRETCH = 1.3;
const [LANDS, SHARE] = [1.75, 0.115];
const NEARER = 1.5;
/* the spring that it stands on: how deep it is pressed, how often it swings in a second, and how soon that is over */
const [DEEP, OFTEN, DIES] = [0.86, 2.7, 4.4];
/* so many times as far as the bubble is wide the rings run, or this share of the screen's shorter side where that is more. Of that: how wide the shadow is, and how far off a tree still
   feels the hit */
const [RUNS, FAR] = [3.4, 0.27];
const SHADE = 0.17;
const FEELS = 0.75;
/* how many leaves are thrown up, and for how long they fly */
const LEAVES = 28;
const FLY = 1.1;
/* one ring is on its way for this long. The push goes out as fast as the first of them does at its start */
const RING = 0.9;
/* how far the top of the nearest tree is pushed over, as a share of its height, and what a building's spring gets */
const PUSH = 0.95;
const KICK = 8;
/* the camera stands once the place has moved less than this on the screen, in pixels a second, for so long */
const [STILL, HOLDS] = [14, 0.18];
/* but a camera that only creeps, or a place that is no more than so many pixels outside of what is clear, is not waited for longer than this */
const [CREEPS, NEAR, WAITS] = [140, 40, 1.2];

/* What there is of it `t` seconds after it began, written into `out`: `up`, 1 above the screen and 0 on the ground, `wide` and `high`, the bubble's shape, `dot`, how much of the dot there
   is, `shade`, how dark the shadow is, and `hit`, how long ago it landed (below nothing before that). True while there is more to come */
export function fall(t, how, out, large = LANDS) {
  const u = clamp((t - how.gathers) / how.falls, 0, 1);
  const hit = t - how.gathers - how.falls;
  const b = Math.max(0, hit) * how.quick;
  out.hit = hit;
  out.up = 1 - u * (0.2 + 0.8 * u * u);
  if (hit < 0) {
    const size = large * lerp(NEARER, 1, u);
    const high = lerp(1, STRETCH, u);
    out.high = high * size;
    out.wide = size / Math.sqrt(high);
  } else {
    const q = 2 * Math.PI * OFTEN * b;
    const rests = 1 - smooth(how.settles * how.quick * 0.6, how.settles * how.quick, b);
    const high = 1 + rests * Math.exp(-DIES * b) * ((STRETCH - 1) * Math.cos(q) - DEEP * Math.sin(q));
    const size = lerp(large, 1, smooth(0.1, 0.75, b));
    out.high = high * size;
    out.wide = size / Math.sqrt(high);
  }
  /* the dot is whole before the bubble falls, and gives a small pop as it lands; the wording is on the bubble only from the start of its fall, and is gone by WORD_END after it lands */
  out.dot = hit < 0 ? smooth(0, DOTS, t) : 1 + 0.25 * Math.exp(-7 * b) * Math.sin(12 * b);
  out.word = hit < 0 ? (t >= how.gathers ? 1 : 0) : 1 - smooth(HOLD, WORD_END, hit);
  out.shade = hit < 0 ? smooth(0, how.gathers + how.falls, t) : 1 - smooth(0, 0.5, b);
  return hit < Math.max(how.settles, WORD_END);
}

/* The trees' part of it: each leans away from the hit and swings back, the less the further off it is. `hit`: where, how long ago and how strong; `span`: how far that is felt */
export const PUSHED = {
  uniforms: 'uniform vec4 hit;uniform float span;',
  glsl: `vec2 hd=at.xz-hit.xy;float hr=length(hd),hw=hit.z-hr/span*.16,hs=hw>0.?hit.w*exp(-1.1*hr/span)*exp(-3.6*hw)*sin(13.*hw):0.;vec3 hp=vec3(hd.x,0.,hd.y)/max(hr,.01)*hs*uv.y*uv.y*at.w*gr;`,
};

/* `waking`: the forest is waking up, and nothing falls onto it. `soon`: it is waiting for this. `lands`: told where the reader's own has hit the ground */
export function drop({ W, cam, size, host, calm, waking, soon = () => false, lands = () => {}, night }) {
  const hit = { value: new T.Vector4(0, 0, 99, 0) };
  const span = { value: 1 };
  const pose = { waits: false, busy: false, up: 0, wide: 1, high: 1, dot: 1, word: 0, shade: 0, hit: 0 };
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
      for(int i=0;i<3;i++){float w=(d-rings[i].x)/.05,line=exp(-w*w*2.5),fill=smoothstep(rings[i].x-.4,rings[i].x,d)*step(d,rings[i].x)*.16,k=max(line,fill)*rings[i].y;
      vec4 r=vec4(mix(tone,vec3(1.),.55*exp(-w*w*16.)),k);float a1=r.a+c.a*(1.-r.a);c=vec4((r.rgb*r.a+c.rgb*c.a*(1.-r.a))/max(a1,.001),a1);}
      if(c.a<.004)discard;gl_FragColor=c;
#include <colorspace_fragment>
      }`,
    }),
  );
  /* the leaves: each has its own way out, how far and how high it goes, and how it turns */
  const strewn = new T.InstancedBufferGeometry();
  strewn.setAttribute('position', new T.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
  strewn.setIndex([0, 1, 2, 0, 2, 3]);
  const some = (i, k) => (Math.sin(i * 12.9898 + k * 78.233) * 43758.5453) % 1;
  strewn.setAttribute('its', new T.InstancedBufferAttribute(Float32Array.from({ length: LEAVES * 4 }, (_, n) => (n % 4 ? Math.abs(some(n >> 2, n % 4)) : ((n >> 2) / LEAVES) * 2 * Math.PI)), 4));
  strewn.instanceCount = LEAVES;
  const leaves = new T.Mesh(
    strewn,
    new T.ShaderMaterial({
      uniforms: { age: { value: 0 }, one: { value: 0.042 }, night },
      transparent: true,
      depthWrite: false,
      depthTest: false,
      vertexShader: `attribute vec4 its;uniform float age,one;varying vec2 p;varying float kind,left;
      void main(){float a=clamp(age/(.7+.3*its.y),0.,1.),out1=(.2+.55*its.y)*(1.-pow(1.-a,1.8)),turn=its.w*6.3+age*(its.z-.5)*16.;p=position.xy;kind=its.w;left=1.-smoothstep(.7,1.,a);
      vec4 v=modelViewMatrix*vec4(cos(its.x)*out1,0.,sin(its.x)*out1,1.);float s=length(modelViewMatrix[0].xyz);
      v.y+=(.1+.26*its.z)*4.*a*(1.-a)*s;v.xy+=mat2(cos(turn),sin(turn),-sin(turn),cos(turn))*(position.xy*vec2(.55*(.35+.65*abs(cos(age*9.+its.z*6.))),1.))*one*(.75+.6*its.y)*s;gl_Position=projectionMatrix*v;}`,
      fragmentShader: `varying vec2 p;varying float kind,left;uniform float night;
      void main(){float w=1.-p.y*p.y,e=w-abs(p.x);if(e<0.)discard;vec3 k=mix(mix(vec3(.3,.46,.07),vec3(.52,.62,.12),step(.35,kind)),vec3(.62,.3,.06),step(.72,kind));
      gl_FragColor=vec4(k*(1.-.25*step(abs(p.x),.12))*mix(vec3(1.),vec3(.34,.43,.5),night),left);
#include <colorspace_fragment>
      }`,
    }),
  );
  leaves.renderOrder = 23.5;
  leaves.frustumCulled = false;
  land.add(leaves);
  land.renderOrder = 18;
  land.frustumCulled = false;
  land.visible = false;
  /* who has come onto the map already, whose turn it is, what is on its way, how long that has been so, and how long the camera has stood */
  const been = new Set();
  let whose = null;
  let how = null;
  let t = 0;
  let stood = 0;
  let waited = 0;
  let toned = '';
  /* whether one has come down in motion: with calm (reduced motion) there is no fall, so its wording stays as it always was */
  let ran = false;
  const was = new T.Vector2();
  const on = new T.Vector3();
  /* the buildings, each with how far from the hit it is until that has come to it */
  const due = new Float32Array(W.marks.length).fill(-1);
  function over() {
    how = null;
    stood = waited = 0;
    land.visible = false;
    hit.value.w = 0;
    due.fill(-1);
  }
  /* is its place in the part of the screen that is clear, with the camera at rest, or has it been near enough to that for long enough? */
  function comes(dt, foot) {
    const { w, h } = size();
    on.copy(foot).project(cam);
    const [x, y] = [((on.x + 1) / 2) * w, ((1 - on.y) / 2) * h];
    const moved = Math.hypot(x - was.x, y - was.y);
    was.set(x, y);
    const i = host.insets() || {};
    /* how far inside of what is clear it is */
    const inside = Math.min(x - (i.left || 0), w - (i.right || 0) - x, y - (i.top || 0), h - (i.bottom || 0) - y);
    const awake = !waking() && dt > 0;
    stood = awake && inside > 0 && moved < (soon() ? CREEPS : STILL) * dt ? stood + dt : 0;
    waited = awake && inside > -NEAR && x > 0 && x < w && y > 0 && y < h && moved < CREEPS * dt ? waited + dt : 0;
    return stood > HOLDS || waited > WAITS;
  }
  function struck(foot, reach) {
    hit.value.set(foot.x, foot.z, 0, PUSH);
    span.value = reach * FEELS;
    W.marks.forEach((m, i) => {
      const far = Math.hypot(lerp(m.stand[0], m.p[0], m.way || 0) - foot.x, lerp(m.stand[1], m.p[1], m.way || 0) - foot.z) / span.value;
      due[i] = far < 2.2 ? far : -1;
    });
  }
  return {
    land,
    hit,
    span,
    /* has a "You" already come down in motion, so that from now on it is the dot alone (its wording has been shown and faded) */
    get spent() {
      return ran;
    },
    /* one is on its way down, or has just landed */
    get falling() {
      return !!how;
    },
    /* whose place it is that "You" stands on now: 'reader', 'cows', or null for one that is simply there. `late`: it is too late to begin */
    turn(who, late) {
      if (who !== whose) {
        whose = who;
        over();
      }
      if (late && !how) been.add(who);
    },
    /* `foot`: where it stands. `wide`: how wide the bubble is, in map units, of which one is `px` pixels. Null where it is simply there */
    step(dt, foot, wide, px, tone) {
      if (!how && (!whose || been.has(whose))) return null;
      if (calm() || host.stopped?.()) {
        been.add(whose);
        over();
        return null;
      }
      const secs = Math.min(dt, FRAME);
      if (!how) {
        pose.waits = !comes(dt, foot);
        pose.busy = waited > 0;
        if (pose.waits) return pose;
        how = whose === 'reader' ? WHOLE : SHORT;
        t = 0;
        been.add(whose);
        ran = true;
      } else t += secs;
      const least = Math.min(size().w, size().h) / px;
      const more = fall(t, how, pose, Math.max(LANDS, (SHARE * least) / wide));
      const reach = Math.max(RUNS * wide, FAR * least) * (how === SHORT ? 0.55 : 1);
      if (!more) {
        over();
        return null;
      }
      pose.busy = true;
      if (pose.hit >= 0 && pose.hit < secs) {
        struck(foot, reach);
        if (whose === 'reader') lands([foot.x, foot.z]);
      }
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
      shadow.value = SHADE * (1 + 0.9 * pose.up);
      for (let i = 0; i < rings.length; i++) {
        const v = i < how.rings.length ? ((pose.hit - how.rings[i]) / RING) * (how === SHORT ? RING / how.settles : 1) : -1;
        rings[i].set(v > 0 ? (0.96 - 0.1 * i) * (1 - (1 - Math.min(1, v)) ** 2.4) : -1, v > 0 && v < 1 ? (1 - v) ** 0.8 : 0);
      }
      land.visible = true;
      land.scale.setScalar(reach);
      leaves.visible = pose.hit > 0 && pose.hit < FLY && how !== SHORT;
      leaves.material.uniforms.age.value = pose.hit / FLY;
      return pose;
    },
  };
}
