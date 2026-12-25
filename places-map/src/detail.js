/* One town seen from near: its real streets, every building, its parks and its trees, from data/places-map/towns/ (made by
   scripts/build-places-towns.js). It is fetched when the town is gone into, and comes up out of the ground in place of the
   few houses and large trees that stand for it from far off. streets.js paints its ground. */
import * as T from 'three';
import { cutouts } from './cutouts.js';
import { GONE } from './pace.js';
import { S } from './settings.js';
import { KINDS } from './constants.js';
import { houseGap, kerb, treeGap, treeSize } from './stature.js';
import { box, distLine, inPoly, rnd, smooth } from './util.js';

const MAGIC = 0x31544650;
const HEAD = 16 + 8 * 4;
const METRE = 1 / 111.2;
const gapOf = (v) => 0.04 * Math.exp(v / 64);

/* The file as lists of numbers in map units. Anything that is not such a file is null */
export function unpack(buffer) {
  if (buffer.byteLength < HEAD) return null;
  const head = new DataView(buffer);
  if (head.getUint32(0, true) !== MAGIC) return null;
  const [x0, y0, unit] = [4, 8, 12].map((i) => head.getFloat32(i, true));
  const [homes, trees, shapes, shapePoints, ways, wayPoints, areas, areaPoints] = Array.from({ length: 8 }, (_, i) => head.getUint32(16 + i * 4, true));
  const twos = homes * 2 + trees * 2 + shapes + shapePoints * 2 + ways + wayPoints * 2 + areas + areaPoints * 2;
  if (buffer.byteLength !== HEAD + twos * 2 + homes * 7 + trees * 2 + shapes + ways + areas) return null;
  const two = new Uint16Array(buffer, HEAD, twos);
  const one = new Uint8Array(buffer, HEAD + twos * 2);
  let i = 0;
  let k = 0;
  const spots = (n) => {
    const x = new Float32Array(n);
    const y = new Float32Array(n);
    for (let j = 0; j < n; j++, i += 2) [x[j], y[j]] = [x0 + two[i] * unit, y0 + two[i + 1] * unit];
    return { n, x, y };
  };
  const lines = (n, points) => {
    let at = i + n;
    const list = Array.from({ length: n }, (_, j) => {
      const p = [];
      for (let q = 0; q < two[i + j]; q++, at += 2) p.push([x0 + two[at] * unit, y0 + two[at + 1] * unit]);
      return { p, box: box(p) };
    });
    i += n + points * 2;
    return list;
  };
  const h = spots(homes);
  const w = spots(trees);
  const s = lines(shapes, shapePoints);
  const v = lines(ways, wayPoints);
  const a = lines(areas, areaPoints);
  for (const key of ['long', 'short', 'an', 'gap', 'from', 'off']) h[key] = new Float32Array(homes);
  h.kind = new Uint8Array(homes);
  h.levels = new Uint8Array(homes);
  h.road = new Uint8Array(homes);
  for (let j = 0; j < homes; j++, k += 7) {
    h.long[j] = one[k] * 0.5 * METRE;
    h.short[j] = one[k + 1] * 0.5 * METRE;
    h.an[j] = (one[k + 2] / 256) * Math.PI;
    h.gap[j] = gapOf(one[k + 3]);
    h.from[j] = (one[k + 4] / 128) * Math.PI;
    h.off[j] = one[k + 5] / 400;
    h.kind[j] = one[k + 6] & 3;
    h.levels[j] = (one[k + 6] >> 2) & 7;
    h.road[j] = 1 + (one[k + 6] >> 5);
  }
  w.gap = new Float32Array(trees);
  w.kind = new Uint8Array(trees);
  w.wood = new Uint8Array(trees);
  for (let j = 0; j < trees; j++, k += 2) {
    w.kind[j] = one[k] & 7;
    w.wood[j] = one[k] >> 3;
    /* a garden's or a street's tree waits until it is seen from nearer than one of the forest's */
    w.gap[j] = gapOf(one[k + 1]) * (w.wood[j] ? 1 : 0.5);
  }
  for (const o of s) [o.kind, o.levels] = [one[k] & 7, one[k++] >> 3];
  for (const o of v) o.kind = one[k++];
  for (const o of a) o.kind = one[k++];
  return { homes: h, trees: w, shapes: s, ways: v, areas: a };
}

/* storeys, where the map does not say: house, shop, works, hall */
const STOREYS = [2, 3, 2.4, 2.6];
const STOREY = 3 * METRE * 1.25;

/* ---------- houses: all of them one shape, stretched and turned on the graphics card ---------- */
/* Each corner is a place along (x), up (0 the ground, 1 the eaves, 2 the ridge, 3 and 4 a chimney) and across (z) */
function gable() {
  const at = [];
  const way = [];
  const tri = (n, ...p) => p.forEach((q) => (at.push(...q), way.push(...n)));
  const quad = (n, a, b, c, d) => tri(n, a, b, c, a, c, d);
  const e = 0.5;
  for (const s of [-1, 1]) {
    quad([0, 0, s], [-e * s, 0, e * s], [e * s, 0, e * s], [e * s, 1, e * s], [-e * s, 1, e * s]);
    quad([s, 0, 0], [e * s, 0, e * s], [e * s, 0, -e * s], [e * s, 1, -e * s], [e * s, 1, e * s]);
    tri([s, 0, 0], [e * s, 1, e * s], [e * s, 1, -e * s], [e * s, 2, 0]);
    /* the roof: a normal with something up in it */
    quad([0, 1, s], [-e * s, 1.001, e * s], [e * s, 1.001, e * s], [e * s, 2.001, 0], [-e * s, 2.001, 0]);
  }
  const c = [0.3, 0.42, -0.07, 0.07];
  quad([0, 0, 1], [c[0], 3, c[3]], [c[1], 3, c[3]], [c[1], 4, c[3]], [c[0], 4, c[3]]);
  quad([1, 0, 0], [c[1], 3, c[3]], [c[1], 3, c[2]], [c[1], 4, c[2]], [c[1], 4, c[3]]);
  quad([-1, 0, 0], [c[0], 3, c[2]], [c[0], 3, c[3]], [c[0], 4, c[3]], [c[0], 4, c[2]]);
  quad([0, 1, 0], [c[0], 4, c[3]], [c[1], 4, c[3]], [c[1], 4, c[2]], [c[0], 4, c[2]]);
  const g = new T.InstancedBufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(at, 3));
  g.setAttribute('normal', new T.Float32BufferAttribute(way, 3));
  return g;
}
const rgb = (c) => { const q = new T.Color(c); return `vec3(${[q.r, q.g, q.b].map((v) => v.toFixed(4)).join()})`; };
const list = (name, all) => `vec3 ${name}(float k){int i=int(k*${all.length.toFixed(1)});${all.slice(1).map((c, i) => `if(i==${i + 1})return ${rgb(c)};`).join('')}return ${rgb(all[0])};}`;
const WALLS = ['#f0e4cb', '#f7efdd', '#dcae8a', '#cf9877', '#ead9b8', '#e4d3bd'];
const ROOFS = ['#b0603f', '#97503a', '#c17150', '#6d6f77', '#855a43', '#a86a4c', '#7b6a60'];
const PLAIN = ['#bfc4c6', '#a9afb3', '#d3d0c6', '#98a0a6'];

function homesMaterial(uniforms) {
  const m = new T.MeshLambertMaterial();
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, uniforms);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec4 spot,how,look;uniform float gap,come;uniform vec4 edge;uniform vec2 hub;
        varying vec3 tint;varying vec3 face;varying float roofed;
        ${list('wallOf', WALLS)}${list('roofOf', ROOFS)}${list('plainOf', PLAIN)}
        vec3 stretched;float tallness;mat2 turned;`)
      .replace('#include <beginnormal_vertex>', `
        float there=smoothstep(gap,gap*1.18,how.y);
        /* they come up from the middle of the town outwards */
        float wave=clamp(come*2.2-distance(spot.xy,hub)*.045,0.,1.);there*=wave*wave*(3.-2.*wave)*(1.+.5*sin(wave*3.14159)*(1.-wave));
        float L=max(spot.z,gap*.76),D=max(spot.w,min(gap*.54,L));
        float flat1=step(1.5,look.y);
        tallness=look.z*max(1.,D/spot.w*.85);
        float ridge=min(D*.42,tallness*.9)*mix(1.,.22,flat1);
        float up=position.y<.5?0.:position.y<1.5?tallness:position.y<2.5?tallness+ridge:position.y<3.5?tallness+ridge*.5:(tallness+ridge*1.35)*(1.-flat1);
        roofed=position.y>1.0005&&position.y<2.5&&normal.y>.5?1.:position.y>2.5?.5:0.;
        float over=roofed>.75?1.09:1.;
        float cs=cos(how.x),sn=sin(how.x);turned=mat2(cs,sn,-sn,cs);
        vec2 on=turned*vec2(position.x*L*mix(1.,1.03,step(1.05,over)),position.z*D*over)*there;
        float turnBy=how.z-how.x,room=(abs(cos(turnBy))*L+abs(sin(turnBy))*D)*.5;
        on+=vec2(cos(how.z),sin(how.z))*max(0.,edge[int(look.w)-1]+room-how.w);
        stretched=vec3(spot.x+on.x,(up-(over>1.05&&position.y<1.5?ridge*.16:0.))*there,spot.y+on.y);
        vec3 wayOut=roofed>.75?normalize(vec3(0.,D*.5,normal.z*ridge)):normal;
        vec3 objectNormal=vec3(turned*wayOut.xz,wayOut.y).xzy;
        tint=roofed>.75?(flat1>.5?plainOf(look.x):roofOf(look.x)):roofed>.25?${rgb('#a4573d')}:wallOf(fract(look.x*7.3));
        if(flat1>.5&&roofed<.25)tint=mix(tint,plainOf(fract(look.x*3.1)),.6);
        face=vec3(abs(normal.x)>.5?position.z*D:position.x*L,up,look.x);`)
      .replace('#include <begin_vertex>', 'vec3 transformed=stretched;');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform float dusk;varying vec3 tint;varying vec3 face;varying float roofed;float pane;`)
      .replace('#include <map_fragment>', `
        diffuseColor.rgb*=tint;
        /* windows, once there are pixels enough for them */
        vec2 cellAt=face.xy/vec2(.031,.0337);vec2 q=fract(cellAt+vec2(face.z*3.,0.));vec2 fw=fwidth(cellAt);
        pane=roofed>.2?0.:step(.28,q.x)*step(q.x,.72)*step(.3,q.y)*step(q.y,.76)*smoothstep(.45,.2,max(fw.x,fw.y));
        diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.1,.14,.19),pane*.8);
        /* tiles */
        if(roofed>.75)diffuseColor.rgb*=1.-.13*step(.5,fract(face.x/.012))*smoothstep(.6,.2,fwidth(face.x/.012));`)
      .replace('#include <emissivemap_fragment>', `
        float in1=step(.35,fract(sin(dot(floor(cellAt),vec2(12.9,78.2))+face.z*91.)*4375.5));
        float far1=1.-smoothstep(.2,.45,max(fw.x,fw.y));
        totalEmissiveRadiance+=dusk*(roofed>.2?diffuseColor.rgb*vec3(.10,.07,.05):mix(vec3(.62,.36,.12)*step(.3,face.z),vec3(1.,.66,.25)*pane*in1*1.5+diffuseColor.rgb*vec3(.22,.13,.05),far1));`);
  };
  return m;
}

/* ---------- the larger buildings, by their real outline ---------- */
async function larger(shapes, turn) {
  const [at, way, tint] = [[], [], []];
  const c = new T.Color();
  for (const o of shapes) {
    const p = o.p.map(([x, y]) => new T.Vector2(x, y));
    if (T.ShapeUtils.area(p) < 0) p.reverse();
    const k = rnd(o.p[0][0], o.p[0][1]);
    const high = (o.levels || STOREYS[o.kind]) * STOREY;
    const roof = c.set(o.kind === 0 || (o.kind === 3 && k < 0.6) ? ROOFS[Math.floor(k * 7)] : PLAIN[Math.floor(k * 4)]).toArray();
    const walls = c.set(o.kind === 2 ? PLAIN[Math.floor((k * 9) % 4)] : WALLS[Math.floor((k * 13) % 6)]).toArray();
    const put = (q, y, n, col) => (at.push(q.x, y, q.y), way.push(...n), tint.push(...col));
    p.forEach((a, i) => {
      const b = p[(i + 1) % p.length];
      const l = a.distanceTo(b) || 1;
      const n = [(b.y - a.y) / l, 0, -(b.x - a.x) / l];
      for (const [q, y] of [[a, 0], [b, high], [b, 0], [a, 0], [a, high], [b, high]]) put(q, y, n, walls);
    });
    for (const f of T.ShapeUtils.triangulateShape(p, [])) for (const i of [f[0], f[2], f[1]]) put(p[i], high, [0, 1, 0], roof);
    await turn();
  }
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(at, 3));
  g.setAttribute('normal', new T.Float32BufferAttribute(way, 3));
  g.setAttribute('color', new T.Float32BufferAttribute(tint, 3));
  return g;
}

/* ---------- street lamps, along the main roads at night ---------- */
async function lamps(ways, poly, uniforms, turn) {
  const at = [];
  for (const w of ways) {
    if (w.kind < 1 || w.kind > 4) continue;
    const step = w.kind < 4 ? 0.3 : 0.62;
    let left = step / 2;
    for (let i = 1; i < w.p.length; i++) {
      const [a, b] = [w.p[i - 1], w.p[i]];
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
      for (; left < l; left += step) {
        const [x, y] = [a[0] + ((b[0] - a[0]) * left) / l, a[1] + ((b[1] - a[1]) * left) / l];
        /* a road goes on past the edge of the land, and its lamps do not */
        if (inPoly(x, y, poly) && distLine(x, y, poly, true) > 0.6) at.push(x, w.kind < 4 ? 1 : 0.55, y);
      }
      left -= l;
    }
    await turn();
  }
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(at, 3));
  const m = new T.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    blending: T.CustomBlending,
    blendSrc: T.OneFactor,
    blendDst: T.OneFactor,
    blendSrcAlpha: T.ZeroFactor,
    blendDstAlpha: T.OneFactor,
    vertexShader: `uniform float dusk,come,size;varying float much;void main(){much=position.y*dusk*come;gl_Position=projectionMatrix*modelViewMatrix*vec4(position.x,.05,position.z,1.);gl_PointSize=much>0.01?size*(.6+.4*position.y):0.;}`,
    fragmentShader: `varying float much;void main(){float d=1.-min(1.,length(gl_PointCoord-.5)*2.);if(d<=0.)discard;gl_FragColor=vec4(vec3(1.,.62,.24)*(d*d*.42+pow(d,9.)*1.1)*much,0.);}`,
  });
  return new T.Points(g, m);
}

const cells = KINDS.map((_, i) => [(i % 4) / 4, i < 4 ? 0.5 : 0, 1 / 4, 0.5]);

export function details({ art, groups, base, night, dusk, turn }) {
  const asked = new Map();
  /* the file, or null when it cannot be had: the town then stays as it is from far off, and is asked for again the next time */
  function load(t) {
    if (t.plan) return Promise.resolve(t.plan);
    if (!asked.has(t))
      asked.set(
        t,
        (async () => {
          const answer = await fetch(`${base}towns/${t.slug}.bin`);
          const buffer = answer.ok ? await answer.arrayBuffer() : new ArrayBuffer(0);
          await turn.along();
          t.plan = unpack(buffer);
          return t.plan;
        })()
          .catch((error) => {
            if (error === GONE) throw error;
            return null;
          })
          .finally(() => asked.delete(t)),
      );
    return asked.get(t);
  }

  /* everything that stands on it, not yet to be seen. Resolves once it is in the scene. `turn`: the pace it is made at */
  async function build(t, turn) {
    if (t.fine || !t.plan) return;
    const { homes: h, trees: w, shapes, ways } = t.plan;
    const shared = { gap: { value: 0.3 }, edge: { value: new T.Vector4() }, come: { value: 0 }, hub: { value: new T.Vector2(...t.c) }, dusk };
    const g = gable();
    const spot = new Float32Array(h.n * 4);
    const how = new Float32Array(h.n * 4);
    const look = new Float32Array(h.n * 4);
    for (let i = 0; i < h.n; i++) {
      spot.set([h.x[i], h.y[i], h.long[i], h.short[i]], i * 4);
      how.set([h.an[i], h.gap[i], h.from[i], h.off[i]], i * 4);
      look.set([rnd(h.x[i], h.y[i]), h.kind[i], (h.levels[i] || STOREYS[h.kind[i]]) * STOREY, h.road[i]], i * 4);
      if (i % 1000 === 999) await turn();
    }
    g.setAttribute('spot', new T.InstancedBufferAttribute(spot, 4));
    g.setAttribute('how', new T.InstancedBufferAttribute(how, 4));
    g.setAttribute('look', new T.InstancedBufferAttribute(look, 4));
    const homes = new T.Mesh(g, homesMaterial(shared));
    await turn();
    const large = new T.Mesh(await larger(shapes, turn), new T.MeshLambertMaterial({ vertexColors: true }));
    await turn();
    const items = [];
    for (let i = 0; i < w.n; i++) {
      const [x, y] = [w.x[i], w.y[i]];
      const k = (w.wood[i] ? 1 : 0.72) * (0.86 + rnd(y, x) * 0.32);
      items.push({ x, y, h: k * 1.024, w: k * 0.771, /* in the woods only the crowns are seen from above */ z0: w.wood[i] ? -0.2 : -0.018, cell: cells[w.kind[i]], flip: rnd(x, y) > 0.5, tone: 0.86 + rnd(x + 3, y) * 0.22, gap: w.gap[i] });
      if (i % 1000 === 999) await turn();
    }
    const trees = cutouts(art.texture('trees'), items, { sway: S.sway, night, spread: t.meadows, hub: t.c });
    trees.renderOrder = 2;
    await turn();
    const lit = await lamps(ways, t.poly, { dusk, come: { value: 0 }, size: { value: 8 } }, turn);
    lit.renderOrder = 6;
    const sphere = new T.Sphere(new T.Vector3(t.c[0], 1, t.c[1]), t.reach + 4);
    for (const o of [homes, large, trees, lit]) {
      o.geometry.boundingSphere = sphere;
      o.frustumCulled = true;
      o.visible = false;
      o.castShadow = o.receiveShadow = false;
      groups[t.i].add(o);
    }
    t.fine = { homes, large, trees, lit, shared, come: 0, gaps: h.gap };
  }
  /* how many of them are shown at this gap: they are in order, the furthest apart first */
  function many(gaps, gap) {
    let [lo, hi] = [0, gaps.length];
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      gaps[m] >= gap ? (lo = m + 1) : (hi = m);
    }
    return lo;
  }
  return {
    load,
    build,
    /* One of each thing that a town is made of, never seen, for the graphics card to make their shaders by. They stay: it
       keeps a shader for as long as something uses it */
    async samples(like) {
      const one = (n, keys) => ({ n, ...Object.fromEntries(keys.map((k) => [k, new Float32Array(n).fill(0.1)])) });
      const [x, y] = like.c;
      const p = [[x, y], [x + 0.1, y], [x + 0.1, y + 0.1]];
      const t = { ...like, fine: null, plan: { homes: { ...one(1, ['x', 'y', 'long', 'short', 'an', 'gap', 'from', 'off']), kind: [0], levels: [2], road: [1] }, trees: { ...one(1, ['x', 'y', 'gap']), kind: [0], wood: [0] }, shapes: [{ p, kind: 0, levels: 2 }], ways: [] } };
      await build(t, turn);
      return ['homes', 'large', 'trees', 'lit'].map((k) => t.fine[k]);
    },
    /* `there`, 0 to 1, how much of it is, `ppu` pixels of the page to a map unit, `dpr` pixels of the scene to one of those */
    show(t, { there, ppu, dpr, lean, tall, breeze }) {
      const f = t.fine;
      if (!f) return;
      const on = there > 0.004;
      for (const k of ['homes', 'large', 'trees']) f[k].visible = on;
      f.lit.visible = on && dusk.value > 0.01;
      if (!on) return;
      const gap = houseGap(ppu * dpr);
      const apart = treeGap(ppu * dpr);
      f.shared.gap.value = gap;
      f.shared.edge.value.set(kerb(ppu, 1), kerb(ppu, 2), kerb(ppu, 3), kerb(ppu, 4));
      f.shared.come.value = there;
      f.homes.geometry.instanceCount = many(f.gaps, gap);
      f.homes.scale.y = tall;
      f.large.scale.y = Math.max(0.001, tall * smooth(0.1, 0.7, there) * (1.1 + Math.min(1.1, 7 / ppu)));
      const u = f.trees.material.uniforms;
      u.grow.value = tall;
      u.come.value = there;
      u.apart.value = apart;
      u.bulk.value = treeSize(apart);
      u.lean.value = lean;
      u.sway.value = breeze ? S.sway * 0.6 : 0;
      f.lit.material.uniforms.come.value = smooth(0.5, 1, there);
      f.lit.material.uniforms.size.value = Math.max(5, Math.min(90, ppu * 0.42)) * dpr;
    },
    /* its memory goes back */
    drop(t) {
      if (!t.fine) return;
      for (const o of [t.fine.homes, t.fine.large, t.fine.trees, t.fine.lit]) {
        groups[t.i].remove(o);
        o.geometry.dispose();
        o.material.dispose();
      }
      t.fine = null;
    },
  };
}
