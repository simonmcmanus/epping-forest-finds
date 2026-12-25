/* One walk at a time, as a line that lies on the land along its own streets and paths. It draws itself from its start to its end,
   with its badge where it sets out and a numbered pin at each of its stops as it comes by, and the trees that stand in its way
   make room for it (story.js) */
import * as T from 'three';
import { COLOURS, badgeOver, laid, parted, passing, stretches } from './walk-lines.js';
import { LOOK } from './signs.js';
import { smooth, xy } from '../util.js';

/* the badges' sheet: this many across, each this large */
const ACROSS = 11;
const BADGE = 96;
/* how large the badge is on the screen, and a pin on a wide one and on a phone */
export const SIGN = 56;
export const PIN = [26, 30];
/* in seconds: the walk before goes, the camera is nearly there, and then the line takes so long from its start to its end */
const GOING = 0.25;
const WAIT = 0.5;
const DRAWN = 2.4;
const POP = 0.42;
/* It lies close to the ground, or from the camera's slant it would be beside its street. Trees have made way this far behind its head */
const HIGH = 0.03;
const ROOM = 1.5;
/* Half as wide as its colour is, and its pale edge, in pixels, with so much of that on a phone. The ribbon has room for its shadow, and for
   its head, which is larger */
const [INK, EDGE] = [4.6, 7.1];
const SLIM = 0.8;
const REACH = 14;
/* and how much of it is seen through what stands in front of it */
const THROUGH = 0.7;
/* the colours of the walks are for a pale ground, and at night they glow a little */
const GLOW = [1.4, 0.04];
const FONT = '700 52px "Roboto Slab", serif';
/* a pin's picture is this large, and the pin in it */
const SHEET = 112;
const DISC = 96;

const canvas = (size) => {
  const c = Object.assign(document.createElement('canvas'), { width: size, height: size });
  const g = c.getContext('2d');
  g.shadowColor = 'rgba(10,20,5,.55)';
  g.shadowBlur = 7;
  return [c, g];
};
function pin(n, colour, dusk) {
  const [c, g] = canvas(SHEET);
  const [mid, r] = [SHEET / 2, DISC / 2];
  g.fillStyle = LOOK[dusk][0];
  g.beginPath();
  g.arc(mid, mid, r, 0, 7);
  g.fill();
  g.shadowColor = 'transparent';
  const ring = new T.Color(colour);
  if (dusk) ring.multiplyScalar(GLOW[0]).addScalar(GLOW[1]);
  g.strokeStyle = ring.getStyle();
  g.lineWidth = 10;
  g.beginPath();
  g.arc(mid, mid, r - 5, 0, 7);
  g.stroke();
  g.fillStyle = dusk ? LOOK[1][1] : colour;
  g.font = FONT;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(n, mid, mid + 3);
  return c;
}

/* The line is a ribbon as wide on the screen from anywhere, laid twice: its pale edge, and its colour over all of that, so that it
   is one line round a corner and where it crosses itself. Each corner has how far along it is, its side, and where its stretch begins and ends */
function ribbon({ runs }) {
  const [pos, side, along, index] = [[], [], [], []];
  for (const layer of [0, 1])
    for (const r of runs)
      r.forEach((p, i) => {
        const [a, b] = [r[Math.max(0, i - 1)], r[Math.min(r.length - 1, i + 1)]];
        const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
        const n = pos.length / 3;
        for (const s of [-1, 1]) {
          pos.push(p[0], layer, p[1]);
          side.push(((a[1] - b[1]) / l) * s, ((b[0] - a[0]) / l) * s);
          along.push(p[2], s, r[0][2], r.at(-1)[2]);
        }
        if (i) index.push(n - 2, n - 1, n, n, n - 1, n + 1);
      });
  const g = new T.BufferGeometry();
  for (const [name, values, size] of [['position', pos, 3], ['side', side, 2], ['along', along, 4]]) g.setAttribute(name, new T.Float32BufferAttribute(values, size));
  return g.setIndex(index);
}
const inking = (uniforms, under) => new T.ShaderMaterial({
  uniforms: { ...uniforms, share: { value: under ? THROUGH : 1 } },
  depthTest: !under,
  transparent: true,
  depthWrite: false,
  side: T.DoubleSide,
  /* the land's own alpha is kept */
  blending: T.CustomBlending,
  blendSrc: T.SrcAlphaFactor,
  blendDst: T.OneMinusSrcAlphaFactor,
  blendSrcAlpha: T.ZeroFactor,
  blendDstAlpha: T.OneFactor,
  /* it goes on a little past its ends, which are round */
  vertexShader: `attribute vec2 side;attribute vec4 along;uniform float unit;varying vec3 at;varying vec2 ends;
    void main(){
      float end=along.x==along.z?-1.:along.x==along.w?1.:0.,far=${REACH}.*unit;
      at=vec3(along.y*${REACH}.,along.x+end*far,position.y);ends=along.zw;
      vec2 p=position.xz+(side+vec2(side.y,-side.x)*along.y*end)*far;
      gl_Position=projectionMatrix*modelViewMatrix*vec4(p.x,${HIGH},p.y,1.);
    }`,
  /* how far a place is from the line that there is so far, whose head is larger while it goes; and steps go along it */
  fragmentShader: `uniform float on,share,head,going,unit,now,night;uniform vec3 ink;varying vec3 at;varying vec2 ends;
    void main(){
      float x=abs(at.x),past=max(ends.x-at.y,at.y-min(head,ends.y))/unit,a;
      float off=min(past>0.?length(vec2(x,past)):x,length(vec2(x,(at.y-head)/unit))-2.4*going);
      vec3 c,cream=mix(vec3(1.,.97,.87),vec3(.5,.55,.58),night);
      if(at.z<.5){
        float pale=smoothstep(${EDGE}+.5,${EDGE}-.5,off);
        c=mix(vec3(.03,.06,.02),cream,pale);a=max(pale,smoothstep(${EDGE}+3.4,${EDGE}-.5,off)*.42);
      }else{
        c=mix(ink,min(ink*${GLOW[0]}+${GLOW[1]},1.),night);a=smoothstep(${INK}+.5,${INK}-.5,off);
        float f=fract(at.y/unit/16.-now*.9)-.5;
        c=mix(c,cream,smoothstep(2.6,1.8,length(vec2(f*16.*.62,x))));
      }
      a*=on*share;
      if(a<.01)discard;
      gl_FragColor=vec4(c,a);
      #include <colorspace_fragment>
    }`,
});

export function walks({ W, scene, base, night, changed, cam, size, phone }) {
  let list = [];
  const routes = new Map();
  let want = -1;
  /* seconds since that one was asked for */
  let asked = 0;
  /* the walk that there is: { id, route, by, age, on, dusk, marks }, with a mark for each of its pins and then one for its badge */
  let now = null;
  let sheet = null;
  let lines = [];
  /* what the lines have to draw while there is no walk: nothing that can be seen, only so that their shader is there before the first */
  const nothing = ribbon({ runs: [] }).setAttribute('position', new T.Float32BufferAttribute(3, 3));
  let dead = false;
  const u = { ink: { value: new T.Color() }, on: { value: 0 }, head: { value: 0 }, going: { value: 0 }, unit: { value: 0.03 }, now: { value: 0 }, night };
  const trod = new T.Vector2();
  const V = new T.Vector3();

  /* The page may look at a walk before it has handed them over. There is nothing to remember of it then */
  function route(id) {
    if (!routes.has(id) && list[id]) routes.set(id, laid(W, list[id]));
    return routes.get(id) || null;
  }
  /* a picture that keeps its size on the screen, over all else. It is made as it comes up, so they are not all made in one frame */
  function picture({ at, order, draw }) {
    const map = new T.CanvasTexture(draw());
    map.colorSpace = T.SRGBColorSpace;
    const o = new T.Sprite(new T.SpriteMaterial({ map, depthTest: false, depthWrite: false, sizeAttenuation: false, fog: false, toneMapped: false }));
    o.position.set(at[0], HIGH, at[1]);
    o.renderOrder = order;
    scene.add(o);
    return o;
  }
  function badge() {
    const { id, route: { start } } = now;
    if (!sheet || !start) return;
    const n = list[id].badge ?? id;
    const draw = () => {
      const [c, g] = canvas(BADGE + 8);
      g.drawImage(sheet, (n % ACROSS) * BADGE, Math.floor(n / ACROSS) * BADGE, BADGE, BADGE, 4, 2, BADGE, BADGE);
      return c;
    };
    now.marks.push({ at: start, d: 0, order: 40, draw, age: 0 });
  }
  function begin(id) {
    const { colour } = list[id];
    const it = { id, route: route(id), by: passing(route(id)), age: asked - WAIT, on: 1, dusk: night.value > 0.5 ? 1 : 0 };
    it.marks = it.route.pins.map(({ at, d, n }) => ({ at, d, order: 60 - n, draw: () => pin(n, colour, it.dusk), age: 0 }));
    now = it;
    const g = ribbon(now.route);
    for (const o of lines) o.geometry = g;
    u.ink.value.set(colour);
    badge();
  }
  function end() {
    if (!now) return;
    for (const o of lines) {
      o.geometry.dispose();
      o.geometry = nothing;
    }
    for (const { o } of now.marks) {
      if (!o) continue;
      o.removeFromParent();
      o.material.map.dispose();
      o.material.dispose();
    }
    now = null;
  }

  /* `px`: a pixel of the page, for what keeps its size on the screen */
  function stand(dt, there, head, px) {
    const { w, h } = size();
    const wide = PIN[phone() ? 1 : 0];
    const { pins } = now.route;
    const on = pins.map(({ at }) => {
      V.set(at[0], HIGH, at[1]).project(cam);
      return [((V.x + 1) / 2) * w, ((1 - V.y) / 2) * h];
    });
    const over = badgeOver(now.route, SIGN, wide);
    const badged = now.marks.length > pins.length && pins[0]?.n === 1;
    const put = parted(on, wide + 2, ...(badged ? [over, (SIGN + wide) / 2 + 2] : []));
    let busy = false;
    now.marks.forEach((m, i) => {
      if (head < m.d - 0.01 || now.age <= 0) return;
      m.o ||= picture(m);
      m.age += dt;
      const isPin = i < pins.length;
      const full = isPin ? (wide * SHEET) / DISC : (SIGN * (BADGE + 8)) / BADGE;
      /* how far aside it is of the place that it stands for */
      const k = isPin ? i : 0;
      const [x, y] = isPin || badged ? [put[k][0] - on[k][0], put[k][1] - on[k][1]] : [0, 0];
      m.o.center.set(0.5 - (isPin ? x : x + over[0]) / full, 0.5 + (isPin ? y : y + over[1] + 2) / full);
      const q = Math.min(1, m.age / POP) - 1;
      m.o.scale.setScalar(Math.max(1e-4, 1 + 2.7 * q * q * q + 1.7 * q * q) * full * px);
      m.o.material.opacity = now.on * there;
      if (!isPin) m.o.material.color.setScalar(1 - 0.25 * night.value);
      m.o.visible = there > 0;
      busy ||= m.age < POP;
    });
    return busy;
  }

  return {
    /* how far along the walk the trees have made way, and how much of it there is */
    trod,
    route,
    /* how far along it the walk that is there comes by a tree, or null with none */
    get by() {
      return now?.by || null;
    },
    /* The page's walks, once: each is told if some of it is on this land, if it sets out there, and its colour. The lines have nothing to
       draw yet, but the graphics card makes their shader for that now, while nothing moves */
    take(all) {
      list = all;
      all.forEach((w, i) => Object.assign(w, { shown: stretches(W, w.line).length > 0, near: !!(w.at && W.townOf(xy(...w.at))), colour: COLOURS[i % COLOURS.length] }));
      lines = [true, false].map((under, i) => Object.assign(new T.Mesh(nothing, inking(u, under)), { renderOrder: 19 + i, frustumCulled: false }));
      scene.add(...lines);
      document.fonts?.load(FONT).catch(() => {});
      const img = new Image();
      img.src = `${base}walk-badges.webp`;
      img.decode().then(
        () => {
          if (dead) return;
          sheet = img;
          if (now) badge();
          changed();
        },
        () => {},
      );
    },
    pick(id) {
      if (id === want) return;
      want = id;
      asked = 0;
    },
    /* `dist`: how far off the camera is. True while something of it is on its way */
    step(dt, there, dist, calm) {
      const t = calm ? 9 : dt;
      asked += t;
      if (now) now.on = Math.max(0, Math.min(1, now.on + ((now.id === want ? 1 : -1) * t) / GOING));
      if (now && !now.on) end();
      if (!now && route(want)) begin(want);
      for (const o of lines) o.visible = !now || (now.age > 0 && there > 0);
      trod.y = 0;
      if (!now) return false;
      now.age += t;
      const { long } = now.route;
      const drawn = smooth(0, DRAWN, now.age);
      const px = (2 * Math.tan((cam.fov * Math.PI) / 360)) / size().h;
      if (night.value > 0.5 !== !!now.dusk) {
        now.dusk = 1 - now.dusk;
        for (const { o, draw } of now.marks) if (o) Object.assign(o.material.map, { image: draw(), needsUpdate: true });
      }
      u.on.value = now.on * there;
      u.head.value = drawn * long;
      u.going.value = 1 - smooth(DRAWN, DRAWN + 0.4, now.age);
      u.unit.value = dist * px * (phone() ? SLIM : 1);
      if (!calm) u.now.value += dt;
      trod.set(drawn * (long + ROOM), u.on.value);
      return stand(t, there, u.head.value, px) || now.id !== want || now.on < 1 || now.age < DRAWN + 0.4;
    },
    objects: () => [...lines, ...(now?.marks.flatMap(({ o }) => o || []) || [])],
    dispose() {
      dead = true;
      end();
      for (const o of lines) {
        o.removeFromParent();
        o.geometry.dispose();
        o.material.dispose();
      }
      lines = [];
    },
  };
}
