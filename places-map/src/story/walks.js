/* Every walk with a route, as a line lying on the land in a colour of its own: all of them together, side by side where
   they share a path. `pick` is the walk that stands out, drawn broad along its way with its badge at its start. */
import * as T from 'three';
import { grid, layWalks, length } from './walk-lines.js';
import { xy } from '../util.js';

/* the badges' sheet: this many across, each this large */
const ACROSS = 11;
const BADGE = 96;
/* the three times each walk is drawn: every pale edge first, then every colour, then the one that stands out over them all */
const [EDGE, INK, PICKED] = [3000, 2000, 1000];

export function walks({ W, scene, base, night, changed }) {
  let mesh = null;
  let behind = null;
  let age = 0;
  let want = 0;
  let since = 0;
  let named = [];
  let sheet = null;
  let flag = null;
  let dead = false;
  const u = { age: { value: 0 }, on: { value: 0 }, pick: { value: -1 }, since: { value: 0 }, unit: { value: 0.2 }, now: { value: 0 }, hub: { value: new T.Vector2() }, night };
  /* the paths, by the square of ground, for which trees make way */
  const trails = grid(2.6);
  const trod = new T.Vector2();

  const dropFlag = () => {
    if (!flag) return;
    flag.o.removeFromParent();
    flag.o.material.map.dispose();
    flag.o.material.dispose();
    flag = null;
  };
  /* the badge of the walk that stands out, if it starts on this land */
  function badge() {
    const w = named[u.pick.value];
    if (flag?.walk === w) return;
    dropFlag();
    if (!sheet || !w || !W.townOf(xy(...w.at))) return;
    const c = document.createElement('canvas');
    c.width = c.height = BADGE + 8;
    const g = c.getContext('2d');
    g.shadowColor = 'rgba(10,20,5,.6)';
    g.shadowBlur = 7;
    const n = w.badge ?? u.pick.value;
    g.drawImage(sheet, (n % ACROSS) * BADGE, Math.floor(n / ACROSS) * BADGE, BADGE, BADGE, 4, 2, BADGE, BADGE);
    const map = new T.CanvasTexture(c);
    map.colorSpace = T.SRGBColorSpace;
    const o = new T.Sprite(new T.SpriteMaterial({ map, depthTest: false, depthWrite: false, fog: false, toneMapped: false }));
    o.center.set(0.5, 0.08);
    const p = xy(...w.at);
    o.position.set(p[0], 0.5, p[1]);
    o.renderOrder = 40;
    scene.add(o);
    flag = { walk: w, o, age: 0 };
    changed();
  }

  function build(list) {
    named = list;
    const img = new Image();
    img.src = `${base}walk-badges.webp`;
    img.decode().then(
      () => {
        if (dead) return;
        sheet = img;
        badge();
      },
      () => {},
    );
    const { net, own } = layWalks(W, list);
    const [pos, side, along, who, aside, tint, index] = [[], [], [], [], [], [], []];
    const add = (id, runs, paint) => {
      const total = runs.reduce((n, r) => n + length(r), 0);
      let d = 0;
      for (const r of runs) {
        r.forEach((p, i) => {
          const [a, b] = [r[Math.max(0, i - 1)], r[Math.min(r.length - 1, i + 1)]];
          const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
          if (i) d += Math.hypot(p[0] - a[0], p[1] - a[1]);
          const n = pos.length / 3;
          for (const s of [-1, 1]) {
            pos.push(p[0], 0.35, p[1]);
            side.push((-(b[1] - a[1]) / l) * s, ((b[0] - a[0]) / l) * s, s);
            along.push(d, total);
            who.push(id);
            aside.push(...(r.aside?.[i] || [0, 0]));
            tint.push(...paint);
          }
          if (i) index.push(n - 2, n - 1, n, n, n - 1, n + 1);
        });
      }
    };
    for (const layer of [EDGE, INK, PICKED]) own.forEach((runs, id) => add(layer + id, runs, new T.Color(list[id].colour || '#fff').toArray()));
    const all = net.flat();
    if (!all.length) return;
    for (const p of all) trails.add(p);
    /* the network grows outwards from the path nearest its middle */
    const mid = [0, 1].map((k) => all.reduce((n, p) => n + p[k], 0) / all.length);
    u.hub.value.set(...all.reduce((a, b) => (Math.hypot(a[0] - mid[0], a[1] - mid[1]) < Math.hypot(b[0] - mid[0], b[1] - mid[1]) ? a : b)));
    const g = new T.BufferGeometry();
    for (const [name, values, size] of [['position', pos, 3], ['side', side, 3], ['along', along, 2], ['who', who, 1], ['aside', aside, 2], ['tint', tint, 3]]) g.setAttribute(name, new T.Float32BufferAttribute(values, size));
    g.setIndex(index);
    const m = new T.ShaderMaterial({
      uniforms: { ...u, under: { value: 0 } },
      transparent: true,
      depthWrite: false,
      side: T.DoubleSide,
      /* the land's own alpha is kept */
      blending: T.CustomBlending,
      blendSrc: T.SrcAlphaFactor,
      blendDst: T.OneMinusSrcAlphaFactor,
      blendSrcAlpha: T.ZeroFactor,
      blendDstAlpha: T.OneFactor,
      vertexShader: `attribute vec3 side,tint;attribute vec2 along,aside;attribute float who;uniform float unit,pick;uniform vec2 hub;varying float v,d,L,mine,out_,edge;varying vec3 ink;
        void main(){
          out_=distance(position.xz,hub);v=side.z;d=along.x;L=along.y;ink=tint;
          mine=pick>=0.&&abs(who-pick-${PICKED}.)<.5?1.:0.;
          edge=who>${EDGE - 1}.?1.:0.;
          if(mine<.5&&who<${INK}.){gl_Position=vec4(2.,2.,2.,1.);return;}
          vec3 p=position+vec3(aside.x,0.,aside.y)*4.4*unit+vec3(side.x,0.,side.y)*12.*unit;
          gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);
        }`,
      fragmentShader: `uniform float age,on,since,unit,now,under,night;varying float v,d,L,mine,out_,edge;varying vec3 ink;
        void main(){
          float x=abs(v)*12.,a;vec3 c,cream=mix(vec3(1.,.97,.87),vec3(.5,.55,.58),night),dark=vec3(.03,.06,.02),own=ink*mix(1.,.72,night);
          if(mine<.5){
            /* one lane: its colour, with a pale edge that also parts it from the lane beside it */
            float seen=smoothstep(0.,14.,age*(24.+age*9.)-out_);
            if(edge>.5){float pale=smoothstep(3.3,2.5,x);c=mix(dark,cream,pale);a=max(pale,smoothstep(6.,2.8,x)*.3)*seen;}
            else{c=own;a=smoothstep(2.1,1.3,x)*seen;}
          }else{
            /* the one that stands out is drawn along its way, broad, and steps go along it */
            float head=smoothstep(0.,2.6,since)*L,core=smoothstep(4.1,3.3,x),pale=smoothstep(6.1,5.3,x);
            c=mix(mix(dark,cream,pale),own,core);a=max(pale,smoothstep(9.5,5.6,x)*.42)*smoothstep(0.,2.*unit,head-d);
            if(since>1.2){
              float f=fract(d/unit/15.-now*.9)-.5;
              c=mix(c,cream,smoothstep(2.2,1.4,length(vec2(f*15.*.62,x)))*smoothstep(1.2,2.8,since));
            }
            if(since<3.){
              float far=length(vec2(x,(d-head)/unit)),dot=smoothstep(8.,7.,far)*smoothstep(3.,2.4,since);
              c=mix(c,mix(cream,own,smoothstep(5.4,4.4,far)),dot);a=max(a,dot);
            }
          }
          a*=on*(under>.5?(mine>.5?.85:.6):1.);
          if(a<.01)discard;
          gl_FragColor=vec4(c,a);
          #include <colorspace_fragment>
        }`,
    });
    mesh = new T.Mesh(g, m);
    /* where trees stand in front of a path it is still there, faintly */
    const under = m.clone();
    under.uniforms = { ...u, under: { value: 1 } };
    under.depthTest = false;
    behind = new T.Mesh(g, under);
    for (const [o, order] of [[behind, 19], [mesh, 20]]) {
      Object.assign(o, { renderOrder: order, frustumCulled: false, visible: false });
      scene.add(o);
    }
  }

  return {
    /* how far out from where the walks begin the trees have made way, and how much of the walks there is */
    trod,
    /* how far from where the walks begin the nearest path is that `near` says a tree at (x, y) is on */
    beside(x, y, near) {
      let best = 1e6;
      for (const p of trails.round([x, y])) if (near(x - p[0], y - p[1])) best = Math.min(best, Math.hypot(p[0] - u.hub.value.x, p[1] - u.hub.value.y));
      return best;
    },
    /* true once there are lines to draw */
    get built() {
      return !!mesh;
    },
    show(list) {
      if (list && !mesh) build(list);
      if (list && !want) age = 0;
      want = list ? 1 : 0;
    },
    pick(id) {
      if (id === u.pick.value) return;
      since = 0;
      u.pick.value = id;
      badge();
    },
    /* `unit`: map units to a pixel. True while something of them is on its way */
    step(dt, there, unit, calm) {
      if (!mesh) return false;
      const goal = want * there;
      const on = u.on;
      on.value = calm || Math.abs(goal - on.value) < 0.01 ? goal : on.value + (goal - on.value) * (1 - Math.exp(-6 * dt));
      mesh.visible = behind.visible = on.value > 0;
      if (flag) {
        flag.age += calm ? 9 : dt;
        const q = Math.min(1, flag.age / 0.5) - 1;
        const k = on.value * (1 + 2.7 * q * q * q + 1.7 * q * q) * 56 * unit;
        flag.o.visible = k > 0;
        flag.o.scale.set(k, k, 1);
      }
      trod.set(age * (24 + age * 9), on.value);
      if (!mesh.visible) return on.value !== goal;
      if (there > 0.9) age += calm ? 99 : dt;
      since += calm ? 99 : dt;
      u.age.value = age;
      u.since.value = since;
      u.unit.value = unit;
      if (!calm) u.now.value += dt;
      return on.value !== goal || (there > 0.9 && (age < 6 || (u.pick.value >= 0 && since < 3)));
    },
    objects: () => [behind, mesh, flag?.o].filter(Boolean),
    dispose() {
      dead = true;
      dropFlag();
      for (const o of [behind, mesh]) {
        if (!o) continue;
        o.removeFromParent();
        o.geometry.dispose();
        o.material.dispose();
      }
      mesh = behind = null;
    },
  };
}
