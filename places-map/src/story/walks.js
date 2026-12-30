/* One walk at a time, as a line that lies on the land along its own streets and paths: whole at once with its stops coming up on it one after another, as the page goes by one walk after the other, or drawn along with the camera or from its start
   to its end. The trees that stand in its way make room for it (story.js) */
import * as T from 'three';
import { seat } from '../buildings.js';
import { LINES } from '../cutouts.js';
import { COLOURS, laid, paced, passing } from './walk-lines.js';
import { POINT, SHEET as PICTURE, pinPicture } from './stop-pins.js';
import { smooth, xy } from '../util.js';

/* in seconds: the walk before goes, the camera is nearly there, and the line sets out (`paced`), and all is told so long after that */
const GOING = 0.25;
const WAIT = 0.5;
const OFF = 0.5;
const POP = 0.42;
const LATER = 0.2;
const TOLD = 1;
/* It lies close to the ground, or from the camera's slant it would be beside its street. Trees have made way this far behind its head */
export const HIGH = 0.03;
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
/* the map's own light spring, from 0 to 1 */
const spring = (k) => {
  const q = Math.min(1, k) - 1;
  return Math.max(1e-4, 1 + 2.7 * q * q * q + 1.7 * q * q);
};

/* A walk that only goes by has its line there whole. It comes up in so many seconds while the one before it goes, and the trees make way for it after that. Its stops come up from when the
   camera is nearly there (`after`, as the page has it), each so many seconds after the one before */
const FADE = 0.3;
/* From one walk to the next it takes as long as most of the camera's way, so that the one goes as the camera sets off, the other is there as it arrives, and there is always one of them on the map */
const SWAP = 0.7;
const EACH = 0.1;
const atOnce = ({ long }) => ({ ends: 0, at: () => long, when: () => 0 });

/* a walk that the page has drawn by its own clock keeps up with that, also where frames are few */
const SOON = 2;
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
const dec = (v) => v.toFixed(1);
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
  fragmentShader: `uniform float on,share,head,going,unit,now,night,dashed,turn;uniform vec3 ink,dusky;varying vec3 at;varying vec2 ends;
    void main(){
      float x=abs(at.x),past=max(ends.x-at.y,at.y-min(head,ends.y))/unit,a;
      float off=min(past>0.?length(vec2(x,past)):x,length(vec2(x,(at.y-head)/unit))-2.4*going);
      vec3 c,cream=mix(vec3(1.,.97,.87),vec3(.5,.55,.58),night);
      if(dashed>.5){
        float wide=mix(${dec(DASHES.ink[0])},${dec(DASHES.ink[1])},night),edge=mix(${dec(DASHES.edge[0])},${dec(DASHES.edge[1])},night);
        if(at.z<.5){
          float pale=smoothstep(edge+.5,edge-.5,off);
          c=mix(vec3(.03,.06,.02),mix(vec3(1.),vec3(.003,.004,.005),night),pale);a=max(pale,smoothstep(edge+3.4,edge-.5,off)*.42);
        }else{
          float f=mod((at.y-turn)/unit+(turn>0.?${dec(DASHES.long / 2)}:0.),${dec(DASHES.apart)})-${dec(DASHES.long / 2)},g=abs(f>${dec(DASHES.apart / 2)}?f-${dec(DASHES.apart)}:f);
          float dash=max(off,length(vec2(max(0.,g-${dec(DASHES.long / 2)}),x)));
          c=mix(ink,dusky,night);a=smoothstep(wide+.5,wide-.5,min(dash,length(vec2(x,(at.y-head)/unit))-2.4*going));
        }
      }else if(at.z<.5){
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

/* What the line of the way to the cows has in place of the steps: the app's own dashes (drawSelectedRoute, js/renderer.js), 10 pixels long and 8 apart with round ends, half as
   wide as the line and as its edge are there, by day and at night */
export const DASHES = { long: 10, apart: 18, ink: [2.5, 1.5], edge: [4.5, 3] };

/* `roof(m)`: where the top of building `m` is now, [x, y, z], or null where it does not stand */
export function walks({ W, scene, night, cam, size, phone, roof = () => null }) {
  let list = [];
  const extra = {};
  const routes = new Map();
  let picked = -1;
  /* how quick it is (`paced`) */
  let quick;
  /* only its line and its stops are wanted, the line whole at once, as the page goes by one walk after the other */
  let bare = false;
  let after = 0;
  /* that, or the way to the cows, and if only the line of that is wanted */
  let want = -1;
  let plain = false;
  /* seconds since that one was asked for */
  let asked = 0;
  /* the walk that there is: { id, route, pace, by, age, on, dusk, head, stops } */
  let now = null;
  let lines = [];
  /* what the lines have to draw while there is no walk: nothing that can be seen, only so that their shader is there before the first */
  const nothing = ribbon({ runs: [] }).setAttribute('position', new T.Float32BufferAttribute(3, 3));
  /* the line that went by before, while it goes: { on, by, long } */
  let past = [];
  let old = null;
  let dead = false;
  const u = { turn: { value: 0 }, ink: { value: new T.Color() }, on: { value: 0 }, head: { value: 0 }, going: { value: 0 }, unit: { value: 0.03 }, now: { value: 0 }, night, dashed: { value: 0 }, dusky: { value: new T.Color() } };
  const gone = { ...u, ink: { value: new T.Color() }, on: { value: 0 }, head: { value: 0 }, going: { value: 0 }, dashed: { value: 0 }, turn: { value: 0 } };
  const trod = new T.Vector2();

  /* The page may look at a walk before it has handed them over. There is nothing to remember of it then */
  function route(id) {
    if (!routes.has(id) && list[id]) {
      const it = laid(W, list[id]);
      /* where each of its buildings stands is known from now on, for the view of it */
      for (const { m } of it?.stops || []) if (m) seat(W, m);
      routes.set(id, it);
    }
    return routes.get(id) || null;
  }
  /* a picture that keeps its size on the screen, over all else. It is made as it comes up */
  function picture({ at, order, draw, what }) {
    const map = new T.CanvasTexture(draw());
    map.colorSpace = T.SRGBColorSpace;
    const o = new T.Sprite(new T.SpriteMaterial({ map, depthTest: false, depthWrite: false, sizeAttenuation: false, fog: false, toneMapped: false }));
    o.position.set(at[0], HIGH, at[1]);
    o.renderOrder = order;
    o.name = what;
    scene.add(o);
    return o;
  }
  function begin(id) {
    const { colour, dusky, turns } = list[id];
    const it = { id, route: route(id), by: passing(route(id)), age: asked - WAIT, on: plain ? 0 : 1, dusk: night.value > 0.5 ? 1 : 0, head: 0, stops: [] };
    it.bare = plain;
    it.fade = old ? SWAP : FADE;
    it.off = plain ? 0 : OFF;
    it.pace = plain ? atOnce(it.route) : paced(it.route, quick);
    if (plain) {
      it.age = 0;
      it.stops = it.route.stops.map((stop, i) => ({ ...stop, order: 62 + i / 100, what: `stop ${i + 1}`, draw: () => pinPicture(i + 1, night.value > 0.5 ? 1 : 0), from: after + i * EACH, k: 0 }));
    }
    now = it;
    const g = ribbon(now.route);
    for (const o of lines) o.geometry = g;
    u.ink.value.set(colour);
    u.dashed.value = dusky ? 1 : 0;
    if (dusky) u.dusky.value.set(dusky);
    /* where a walk goes back along the way that it came, the dashes lie on those that are there: they are counted from the place where it turns */
    const [back] = turns || [];
    const to = back && xy(...back);
    u.turn.value = to ? now.route.runs.flat().reduce((a, b) => (Math.hypot(b[0] - to[0], b[1] - to[1]) < Math.hypot(a[0] - to[0], a[1] - to[1]) ? b : a))[2] : 0;
  }
  function end() {
    if (!now) return;
    lines[0].geometry.dispose();
    for (const o of lines) o.geometry = nothing;
    for (const { o } of now.stops) drop(o);
    now = null;
  }
  /* the line that is on makes way for the next, which comes up as it goes */
  function part() {
    forget();
    for (const o of past) o.geometry = lines[0].geometry;
    for (const o of lines) o.geometry = nothing;
    gone.ink.value.copy(u.ink.value);
    gone.head.value = now.route.long;
    old = { on: now.on, by: now.by, long: now.route.long, stops: now.stops };
    now = null;
  }
  function forget() {
    if (!old) return;
    past[0].geometry.dispose();
    for (const o of past) {
      o.geometry = nothing;
      o.visible = false;
    }
    for (const { o } of old.stops) drop(o);
    old = null;
  }
  function drop(o) {
    if (!o) return;
    o.removeFromParent();
    o.material.map.dispose();
    o.material.dispose();
  }
  /* The stops of a walk that goes by, so much `there`: each comes up in its turn, on its place or on the roof of its building. True while one is still to come */
  function posts(dt, { stops }, there, px, age) {
    for (const s of stops) {
      if (!s.o && age < s.from) continue;
      s.o ||= picture(s);
      s.k = Math.min(1, s.k + dt / POP);
      s.o.position.set(...((s.m && roof(s.m)) || [s.at[0], HIGH, s.at[1]]));
      s.o.center.set(POINT[0] / PICTURE[0], 1 - POINT[1] / PICTURE[1]);
      s.o.scale.set(...PICTURE.map((v) => v * px * spring(s.k)), 1);
      s.o.material.opacity = there;
      s.o.visible = there > 0;
    }
    return stops.some(({ k }) => k < 1);
  }

  /* The lines have nothing to draw yet, but the graphics card makes their shader for that now, while nothing moves */
  function rule() {
    if (lines.length || dead) return;
    lines = [true, false].map((under, i) => Object.assign(new T.Mesh(nothing, inking(u, under)), { renderOrder: LINES + 2 + i, frustumCulled: false }));
    past = [true, false].map((under, i) => Object.assign(new T.Mesh(nothing, inking(gone, under)), { renderOrder: LINES + i, frustumCulled: false, visible: false, name: 'past' }));
    scene.add(...lines, ...past);
  }

  return {
    /* how far along the walk the trees have made way, and how much of it there is */
    trod,
    route,
    /* how far along it the walk that is there comes by a tree, or null with none */
    get by() {
      return (old || now)?.by || null;
    },
    /* The page's walks, once: each is given its colour */
    take(all) {
      list = Object.assign([...all], extra);
      all.forEach((w, i) => Object.assign(w, { colour: COLOURS[i % COLOURS.length] }));
      rule();
    },
    /* one that is not among them, by its own name `id`: { line, colour, dusky }, in dashes where it has a `dusky`. It takes the place of the one before */
    lay(id, way) {
      extra[id] = list[id] = way;
      routes.delete(id);
      if (now?.id === id) end();
      rule();
    },
    /* the page has gone to that walk, or to none with -1. `how`: { quick }, or { bare: true, after } for its line and its stops, the first of them after so many seconds */
    pick(id, how = {}) {
      bare = !!how.bare;
      after = how.after || 0;
      quick = how.quick;
      picked = id;
    },
    /* `dist`: how far off the camera is. True while something of it is on its way. With no movement wanted, or for as long as the reader has stopped it
       (`halted`), a walk is all there and told to its end at once. `trail`: the way to the cows that the camera goes along, or the walk to Woodford's landmarks, { id, head }, and how far along that its
       line is. That one is as far as the camera has it whatever the clock says, and there at once with no movement wanted: all of it, or as much as the page has of one with `turns` */
    step(dt, there, dist, calm, halted = false, trail = null) {
      const id = trail ? trail.id : picked;
      /* one that is stopped on its way stays where it is, and goes on from there */
      const soft = bare && !trail && !calm;
      const held = !soft && halted && !calm && !trail && now?.id === id && now.age > 0 && now.age < now.off + now.pace.ends + TOLD;
      const t = held ? 0 : calm || (halted && !soft) ? 99 : dt;
      if (id !== want || plain !== (bare && !trail)) {
        want = id;
        plain = bare && !trail;
        asked = 0;
      }
      const wanted = () => now.id === want && now.bare === plain;
      asked += t;
      if (now?.bare && plain && !wanted() && route(want)) part();
      if (now) now.on = Math.max(0, Math.min(1, now.on + ((wanted() ? 1 : -1) * (held ? dt : t)) / (!now.bare ? GOING : wanted() ? now.fade : FADE)));
      const follows = trail && !calm && now?.id === trail.id;
      /* back where it set out from it begins again */
      if (now && (!now.on || (follows && trail.head < now.head - 1))) end();
      if (!now && route(want)) {
        begin(want);
        if (plain) now.on = Math.min(1, t / now.fade);
      }
      if (old) old.on -= t / SWAP;
      if (old?.on <= 0) forget();
      for (const o of past) o.visible = !!old && there > 0;
      gone.on.value = old ? smooth(0, 1, old.on) * there : 0;
      for (const o of lines) o.visible = !now || ((now.bare || now.age > now.off) && there > 0);
      trod.y = 0;
      if (!now) return !!old;
      const { long } = now.route;
      const { ends } = now.pace;
      /* the page may have only the first part of one that goes on from there, also with no movement wanted */
      const parts = trail && calm && list[now.id].turns && trail.head < long;
      if (trail && !calm) {
        now.head = trail.head;
        now.age = Math.min(now.age + t * (list[now.id].turns ? SOON : 1), OFF + Math.max(LATER, now.pace.when(trail.head)));
      } else now.age = parts ? OFF + now.pace.when(trail.head) : now.age + t;
      const age = now.age - now.off;
      const drawn = now.pace.at(age) / long;
      const px = (2 * Math.tan((cam.fov * Math.PI) / 360)) / size().h;
      if (night.value > 0.5 !== !!now.dusk) {
        now.dusk = 1 - now.dusk;
        for (const { o, draw } of now.stops) if (o) Object.assign(o.material.map, { image: draw(), needsUpdate: true });
      }
      u.on.value = (now.bare ? smooth(0, 1, now.on) : now.on) * there;
      u.head.value = drawn * long;
      u.going.value = now.bare ? 0 : 1 - smooth(ends, ends + 0.4, age);
      u.unit.value = dist * px * (phone() ? SLIM : 1);
      if (!calm && !halted) u.now.value += dt;
      trod.set(drawn * (long + ROOM), u.on.value);
      if (now.bare) {
        /* the trees along the one that goes are back up before those along the next make way */
        if (old) trod.set(old.long + ROOM, gone.on.value);
        else trod.y *= smooth(now.fade, now.fade + FADE, now.age);
        if (old) posts(0, old, gone.on.value, px, -1);
        const coming = posts(calm || halted ? 99 : dt, now, u.on.value, px, calm || halted ? Infinity : now.age);
        return !wanted() || now.on < 1 || !!old || now.age < now.fade + FADE || coming;
      }
      return !wanted() || now.on < 1 || (trail && (!calm || parts) ? now.age < OFF : !held && age < ends + TOLD);
    },
    /* the stops that are up on the land: { n, at: the place of its point, there } */
    get stops() {
      return (now?.stops || []).flatMap(({ o, k }, i) => (o && k ? { n: i + 1, at: o.position, there: k * o.material.opacity } : []));
    },
    objects: () => [...lines, ...past, ...[...(now?.stops || []), ...(old?.stops || [])].flatMap(({ o }) => o || [])],
    dispose() {
      dead = true;
      end();
      forget();
      for (const o of [...lines, ...past]) {
        o.removeFromParent();
        o.geometry.dispose();
        o.material.dispose();
      }
      lines = past = [];
    },
  };
}
