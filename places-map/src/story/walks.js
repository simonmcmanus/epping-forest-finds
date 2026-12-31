/* One walk at a time, as a line that lies on the land along its own streets and paths. As the page goes by one walk after the other it is drawn from stop to stop, with the pin of each as it comes there and its name
   over that for a moment. Or it is drawn along with the camera, or from its start to its end. The trees that stand in its way make room for it (story.js) */
import * as T from 'three';
import { seat } from '../buildings.js';
import { LINES } from '../cutouts.js';
import { COLOURS, calling, laid, over, paced, passing } from './walk-lines.js';
import { SIGNS, signs } from './signs.js';
import { CALLED, POINT, SHEET as PICTURE, TAKES, pinPicture } from './stop-pins.js';
import { smooth, xy } from '../util.js';

/* in seconds: the walk before goes, the camera is nearly there, and the line sets out (`paced`), and all is told so long after that */
const GOING = 0.25;
const WAIT = 0.5;
const OFF = 0.5;
const LATER = 0.2;
const TOLD = 1;
/* It lies close to the ground, or from the camera's slant it would be beside its street. Trees have made way this far behind its head */
export const HIGH = 0.03;
const ROOM = 1.5;
/* Half as wide as its colour is, and its pale edge, in pixels. The ribbon has room for its shadow, and for the head of one in dashes (`DASHES`), which is larger. That has so much of its width on a phone */
const [INK, EDGE] = [2.5, 4];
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

/* A walk that goes by. The one before it goes in `GOING` seconds, and it sets out after that (`calling`). A pin comes up in `UP` seconds, and grows for as long as it is that stop's turn; its name comes up over it in
   `POP`, goes in the last `OUT` before the next, and that of the last stop stays for `STAYS` */
const UP = 0.3;
const GROWS = 0.15;
const POP = 0.18;
const OUT = 0.1;
const STAYS = 1.2;
/* the end of a sign's pointer is so many pixels over its pin, and with all of them there at once so many are between two */
const OVER = 2;
const GAP = 3;
/* A sign's own pixels, of which its picture has so many in its height */
const FINE = 108;
/* the camera is at rest where nothing has moved by so much of a pixel */
const STILL = 0.5;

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
  /* how far a place is from the line that there is so far. The head of one in dashes is larger while it goes */
  fragmentShader: `uniform float on,share,head,going,unit,night,dashed,turn;uniform vec3 ink,dusky;varying vec3 at;varying vec2 ends;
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
        float pale=smoothstep(${dec(EDGE)}+.5,${dec(EDGE)}-.5,off);
        c=mix(vec3(.03,.06,.02),cream,pale);a=max(pale,smoothstep(${dec(EDGE)}+2.,${dec(EDGE)}-.5,off)*.42);
      }else{
        c=mix(ink,min(ink*${GLOW[0]}+${GLOW[1]},1.),night);a=smoothstep(${INK}+.5,${INK}-.5,off);
      }
      a*=on*share;
      if(a<.01)discard;
      gl_FragColor=vec4(c,a);
      #include <colorspace_fragment>
    }`,
});

/* The line of the way to the cows and of the walk to Woodford's landmarks: the app's own dashes (drawSelectedRoute, js/renderer.js), 10 pixels long and 8 apart with round ends, half as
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
  /* it goes by with its stops, as `how` says (`pick`), and anew if the reader has pressed it again */
  let bare = false;
  let how = null;
  let anew = false;
  /* that, or the way to the cows, and if only the line of that is wanted */
  let want = -1;
  let plain = false;
  /* seconds since that one was asked for */
  let asked = 0;
  /* the walk that there is: { id, route, pace, by, age, on, dusk, head, stops }, and of one that goes by if it is `all` there at once */
  let now = null;
  let lines = [];
  /* what the lines have to draw while there is no walk: nothing that can be seen, only so that their shader is there before the first */
  const nothing = ribbon({ runs: [] }).setAttribute('position', new T.Float32BufferAttribute(3, 3));
  /* the line that went by before, while it goes: { on, by, head, stops } */
  let past = [];
  let old = null;
  let dead = false;
  const u = { turn: { value: 0 }, ink: { value: new T.Color() }, on: { value: 0 }, head: { value: 0 }, going: { value: 0 }, unit: { value: 0.03 }, night, dashed: { value: 0 }, dusky: { value: new T.Color() } };
  const gone = { ...u, ink: { value: new T.Color() }, on: { value: 0 }, head: { value: 0 }, going: { value: 0 }, dashed: { value: 0 }, turn: { value: 0 } };
  const trod = new T.Vector2();

  /* The page may look at a walk before it has handed them over. There is nothing to remember of it then */
  function route(id) {
    if (!routes.has(id) && list[id]?.line) {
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
    it.off = plain ? 0 : OFF;
    const sets = how?.begins ?? GOING;
    it.pace = plain ? calling(it.route, how, sets) : paced(it.route, quick);
    if (plain) {
      it.age = 0;
      const { calls } = it.pace;
      it.sets = calls[0] ?? sets;
      it.stops = it.route.stops.map((stop, i) => ({ ...stop, order: 62 + i / 100, what: `stop ${i + 1}`, draw: () => pinPicture(i + 1, night.value > 0.5 ? 1 : 0), from: calls[i], until: stop.name && (calls[i + 1] !== undefined ? calls[i + 1] - OUT : calls[i] + STAYS), there: 0 }));
      it.ends = Math.max(it.pace.ends, ...it.stops.map(({ until }) => until || 0)) + GROWS;
      for (const stop of it.stops) naming(stop);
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
  /* the sign with a stop's name, by day or by night, which is painted as it comes up */
  function naming(stop) {
    stop.sign?.drop();
    stop.sign = null;
    if (!stop.name) return;
    const mine = (stop.asked = {});
    signs([{ x: stop.at[0], y: stop.at[1], text: stop.name }], () => scene, HIGH, night.value > 0.5 ? 1 : 0, POP).then((sign) => {
      if (stop.asked === mine) stop.sign = sign;
      else sign.drop();
    }, () => {
      if (stop.asked === mine) stop.asked = null;
    });
  }
  function end() {
    if (!now) return;
    lines[0].geometry.dispose();
    for (const o of lines) o.geometry = nothing;
    now.stops.forEach(drop);
    now = null;
  }
  /* the line that is on makes way for the next, which comes up as it goes */
  function part() {
    forget();
    for (const o of past) o.geometry = lines[0].geometry;
    for (const o of lines) o.geometry = nothing;
    gone.ink.value.copy(u.ink.value);
    gone.head.value = now.head;
    old = { on: now.on, by: now.by, head: now.head, stops: now.stops };
    now = null;
  }
  function forget() {
    if (!old) return;
    past[0].geometry.dispose();
    for (const o of past) {
      o.geometry = nothing;
      o.visible = false;
    }
    old.stops.forEach(drop);
    old = null;
  }
  function drop(stop) {
    stop.asked = null;
    stop.sign?.drop();
    const { o } = stop;
    if (!o) return;
    o.removeFromParent();
    o.material.map.dispose();
    o.material.dispose();
  }
  /* The stops of a walk that goes by, so much `on`, at this age of it: each comes up in its turn, on its place or on the roof of its building, and is larger for as long as it has its name over it. With `all` of
     them there at once those have their names that have room for them, once the camera has come to rest. True while that is still to come */
  const spot = new T.Vector3();
  function posts({ stops, age, all }, on, px) {
    const { w, h } = size();
    let moves = false;
    const pins = [];
    for (const s of stops) {
      if (!s.o && (!all && age < s.from || !on)) continue;
      s.o ||= picture(s);
      const turn = s.name && !all ? smooth(s.from, s.from + GROWS, age) * (1 - smooth(s.until, s.until + GROWS, age)) : 0;
      s.large = 1 + (CALLED - 1) * turn;
      s.there = on;
      s.o.position.set(...((s.m && roof(s.m)) || [s.at[0], HIGH, s.at[1]]));
      s.o.center.set(POINT[0] / PICTURE[0], 1 - POINT[1] / PICTURE[1]);
      s.o.scale.set(...PICTURE.map((v) => v * px * s.large * (all ? 1 : spring((age - s.from) / UP))), 1);
      s.o.renderOrder = s.order + (turn > 0 ? 1 : 0);
      s.o.material.opacity = on;
      s.o.visible = on > 0;
      spot.copy(s.o.position).project(cam);
      const seen = [((spot.x + 1) / 2) * w, ((1 - spot.y) / 2) * h];
      if (!s.seen || Math.hypot(seen[0] - s.seen[0], seen[1] - s.seen[1]) > STILL) moves = true;
      s.seen = seen;
      const [half, up] = [TAKES[0] / 2, TAKES[1]].map((v) => v * s.large);
      s.pin = [seen[0] - half, seen[1] - up, seen[0] + half, seen[1]];
      pins.push(s);
    }
    const tall = SIGNS[phone() ? 0 : 1] / FINE;
    const [left, right] = how?.room || [0, w];
    const put = [];
    for (const s of pins) {
      s.box = null;
      if (!s.sign) continue;
      const [x, y] = s.seen;
      /* `much`: how much of it there is to be, as it fades and does not shrink onto its pin, and `like`: which side of its pointer it would rather lie to */
      const stand = (much, like) => {
        s.sign.step(all ? 9 : age - s.from, much > 0 ? 1 : 0, px * tall);
        const lift = TAKES[1] * s.large + OVER;
        const it = s.sign.over(s.o.position.y, tall, [x - left, right - x], lift, like);
        for (const o of s.sign.objects()) {
          o.renderOrder = 70 + (o.renderOrder % 1);
          o.material.opacity = much;
          o.position.copy(s.o.position);
        }
        return it?.map((v, i) => v + (i % 2 ? y - lift : x));
      };
      if (!all) s.box = stand(on * (age < s.from ? 0 : 1 - smooth(s.until, s.until + OUT, age)), 0.5) || null;
      else {
        const free = (it) => it && it[0] >= left - 1 && it[2] <= right + 1 && put.every((o) => !over(it, o, GAP)) && pins.every((o) => o === s || !over(it, o.pin, GAP));
        const like = moves ? -1 : [0.5, 0, 1].find((side) => free(stand(on, side))) ?? -1;
        s.box = stand(like < 0 ? 0 : on, Math.max(0, like)) || null;
        if (s.box) put.push(s.box);
      }
    }
    return (all && moves) || stops.some(({ name, sign, asked: its }) => name && !sign && its);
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
    /* The page has gone to that walk, or to none with -1. `as`: { quick }, or { bare: true, from, each, begins, room } for one that goes by with its stops (`calling`), the line of which sets out after `begins` seconds where none of them has a name, and whose names keep between the two edges of `room`, in pixels
       across the screen. With `again` it goes by once more */
    pick(id, as = {}) {
      bare = !!as.bare;
      anew = !!as.again && id === picked;
      if (bare) how = { from: 0.7, each: 0.5, ...as };
      quick = as.quick;
      picked = id;
    },
    /* `dist`: how far off the camera is. True while something of it is on its way. With no movement wanted, or for as long as the reader has stopped it
       (`halted`), a walk is all there and told to its end at once, one that goes by with all of its names that have room, and one that was on its way as it was stopped stands and goes on from there. `trail`: the way to the cows that the camera goes along, or the walk to Woodford's landmarks, { id, head }, and how far along that its
       line is. That one is as far as the camera has it whatever the clock says, and there at once with no movement wanted: all of it, or as much as the page has of one with `turns` */
    step(dt, there, dist, calm, halted = false, trail = null) {
      const id = trail ? trail.id : picked;
      const plays = halted && !calm && !trail && now?.id === id && now.age > 0 && !anew;
      const held = plays && (now.bare ? !now.all && now.age > now.sets : now.age < now.off + now.pace.ends + TOLD);
      const t = held ? 0 : calm || halted ? 99 : dt;
      if (id !== want || plain !== (bare && !trail)) {
        want = id;
        plain = bare && !trail;
        asked = 0;
      }
      const wanted = () => now.id === want && now.bare === plain && !anew;
      asked += t;
      if (now?.bare && plain && !wanted() && route(want)) part();
      if (now) now.on = Math.max(0, Math.min(1, now.on + ((wanted() ? 1 : -1) * (held ? dt : t)) / GOING));
      const follows = trail && !calm && now?.id === trail.id;
      /* back where it set out from it begins again */
      if (now && (!now.on || (follows && trail.head < now.head - 1))) end();
      if (!now && route(want)) {
        begin(want);
        anew = false;
        if (plain) now.on = 1;
      }
      if (now?.bare && (calm || (halted && !held))) now.all = true;
      if (old) old.on -= (held ? dt : t) / GOING;
      if (old?.on <= 0) forget();
      for (const o of past) o.visible = !!old && there > 0;
      gone.on.value = old ? smooth(0, 1, old.on) * there : 0;
      for (const o of lines) o.visible = !now || ((now.bare ? now.all || now.age > now.sets : now.age > now.off) && there > 0);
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
        for (const stop of now.stops) {
          if (stop.o) Object.assign(stop.o.material.map, { image: stop.draw(), needsUpdate: true });
          naming(stop);
        }
      }
      if (now.bare) now.head = drawn * long;
      u.on.value = now.on * there;
      u.head.value = drawn * long;
      u.going.value = now.bare ? 0 : 1 - smooth(ends, ends + 0.4, age);
      u.unit.value = dist * px * (phone() && u.dashed.value ? SLIM : 1);
      trod.set(drawn * (long + ROOM), u.on.value);
      if (now.bare) {
        /* the trees along the one that goes are back up before those along the next make way */
        if (old) {
          trod.set(old.head + ROOM, gone.on.value);
          posts(old, gone.on.value, px);
        }
        const coming = posts(now, old && now.all ? 0 : u.on.value, px);
        return !wanted() || now.on < 1 || !!old || coming || (!held && !now.all && now.age < now.ends);
      }
      return !wanted() || now.on < 1 || (trail && (!calm || parts) ? now.age < OFF : !held && age < ends + TOLD);
    },
    /* the stops that are up on the land: { n, at: the place of its point, there } */
    get stops() {
      return (now?.stops || []).flatMap(({ o, there }, i) => (o ? { n: i + 1, at: o.position, there } : []));
    },
    /* the names that are up, and where the sign of each is on the screen */
    get names() {
      return (now?.stops || []).flatMap(({ name, box }) => (box ? { name, box } : []));
    },
    objects: () => [...lines, ...past, ...[...(now?.stops || []), ...(old?.stops || [])].flatMap(({ o, sign }) => [o, ...(sign?.objects() || [])].filter(Boolean))],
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
