/* One town seen from near: its real streets, every building, its parks and its trees, from data/places-map/towns/ (made by
   scripts/build-places-towns.js). It is fetched when the town is gone into, and comes up out of the ground in place of the
   few houses and large trees that stand for it from far off. streets.js paints its ground. */
import * as T from 'three';
import { cutouts, GONE_DECL, high, inFront, inView, OPEN_DECL } from './cutouts.js';
import { BAYS, HOUSES, PAINTED, SHEET, SHOPS, SIDES, STRIP, WINDOW, laid } from './fronts.js';
import { GONE } from './pace.js';
import { PLOTS, cleared, plotsOf } from './plots.js';
import { S } from './settings.js';
import { TREE_CELLS } from './constants.js';
import { townSize } from './frontage.js';
import { METRE, homesOf, treesOf, without } from './plan.js';
import { paddockTrees } from './paddock.js';
import { SHAPE_SIZE, closeness, houseGap, kerb, least, rowGap, rowSize, rows, treeGap, treeSize } from './stature.js';
import { lived } from './streets.js';
import { TOWN } from './wayside.js';
import { thicken } from './thicket.js';
import { groveScales } from './groves.js';
import { box, clamp, distLine, inPoly, rnd, smooth } from './util.js';

const MAGIC = 0x32544650;
const HEAD = 16 + 8 * 4;
/* how wide the squares are, in map units, that the trees there from close to are drawn by */
const BLOCK = 5.12;

/* The file as lists of numbers in map units. Anything that is not such a file is null */
export function unpack(buffer) {
  if (buffer.byteLength < HEAD) return null;
  const head = new DataView(buffer);
  if (head.getUint32(0, true) !== MAGIC) return null;
  const [x0, y0, unit] = [4, 8, 12].map((i) => head.getFloat32(i, true));
  const [homes, trees, shapes, shapePoints, ways, wayPoints, areas, areaPoints] = Array.from({ length: 8 }, (_, i) => head.getUint32(16 + i * 4, true));
  const twos = homes * 2 + trees * 2 + shapes + shapePoints * 2 + ways + wayPoints * 2 + areas + areaPoints * 2;
  const end = HEAD + twos * 2 + homes * 7 + trees * 2 + shapes + ways + areas;
  /* after it, the trees that are there from close to only: how many, the squares across and down, how many are in each, three bytes a tree */
  if (buffer.byteLength < end + 8) return null;
  const tail = new DataView(buffer, end);
  const [close, across, down] = [tail.getUint32(0, true), tail.getUint16(4, true), tail.getUint16(6, true)];
  const first = end + 8 + across * down * 2;
  if (buffer.byteLength !== first + close * 3) return null;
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
  const far = spots(trees);
  const w = { n: trees + close, x: new Float32Array(trees + close), y: new Float32Array(trees + close) };
  w.x.set(far.x);
  w.y.set(far.y);
  const last = new Uint8Array(buffer, first);
  for (let square = 0, j = trees, b = 0; square < across * down; square++)
    for (let c = tail.getUint16(8 + square * 2, true); c > 0; c--, j++, b += 3) {
      w.x[j] = x0 + (square % across) * 2.56 + last[b] * 0.01;
      w.y[j] = y0 + Math.floor(square / across) * 2.56 + last[b + 1] * 0.01;
    }
  const s = lines(shapes, shapePoints);
  const v = lines(ways, wayPoints);
  const a = lines(areas, areaPoints);
  const bytes = (each, from = k) => Array.from({ length: each }, (_, b) => (j) => one[from + j * each + b]);
  homesOf(h, bytes(7));
  k += homes * 7;
  const [is, gap] = bytes(2);
  treesOf(w, [(j) => (j < trees ? is(j) : last[(j - trees) * 3 + 2]), (j) => (j < trees ? gap(j) : 0)]);
  k += trees * 2;
  for (const o of s) [o.kind, o.levels] = [one[k] & 7, one[k++] >> 3];
  for (const o of v) o.kind = one[k++];
  for (const o of a) o.kind = one[k++];
  return { homes: h, trees: w, shapes: s, ways: v, areas: a };
}

/* the light in a window at night */
const WINDOWS = 'vec3(.72,.52,.23)';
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
/* From close to: the brick of a terrace, in one of a few colours (the plaster on it is the colour of the house's own walls),
   and what the walls round the corner from a painted front have, that over each of the eight shops and that of a large building */
const TERRACE = ['#ca6642', '#b8623f', '#cda36c', '#a9583f', '#c98a5c'];
const OVER = ['#dfa267', '#ebc99e', '#d9976b', '#ebc79e', '#e8caa4', '#dfa267', '#ecca9f', '#d99469'];
const LARGE = ['#e6b46e', '#c67c58', '#dcc49a', '#b98a66'];

function homesMaterial(uniforms) {
  const m = new T.MeshLambertMaterial();
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, uniforms);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec4 spot,how,look;${GONE_DECL}${OPEN_DECL}uniform float gap,bed,close;uniform vec3 row;uniform vec4 edge;
        varying vec3 tint;varying vec3 face;varying float roofed;varying vec3 front,kindly;
        ${STRIP}
        ${list('wallOf', WALLS)}${list('roofOf', ROOFS)}${list('plainOf', PLAIN)}${list('overOf', OVER)}${list('largeOf', LARGE)}
        vec3 stretched;float tallness;mat2 turned;`)
      .replace('#include <beginnormal_vertex>', `
        float there=smoothstep(gap,gap*1.18,how.y);
        /* the railway is wider from far off than it is, and the houses beside it wait until it has drawn in */
        there*=smoothstep(bed,bed+.12,fract(look.w)*4.);
        /* and one that a pub or church covers is as much smaller: it grows back as that draws in */
        there*=1.-taken();
        float L=max(spot.z,row.x),D=max(spot.w,min(row.y,L));
        float flat1=step(1.5,look.y);
        tallness=look.z*max(1.,D/spot.w*.85);
        float ridge=min(D*.42,tallness*.9)*mix(1.,.22,flat1);
        float up=position.y<.5?0.:position.y<1.5?tallness:position.y<2.5?tallness+ridge:position.y<3.5?tallness+ridge*.5:(tallness+ridge*1.35)*(1.-flat1);
        roofed=position.y>1.0005&&position.y<2.5&&normal.y>.5?1.:position.y>2.5?.5:0.;
        /* the head of a wall is under the eaves, or a line of it would show along the roof */
        if(roofed<.1&&position.y>.5&&position.y<1.5)up-=ridge*.1;
        /* and one between the camera and the open building sinks */
        there*=1.-inFront(spot.xy,(tallness+ridge)*modelMatrix[1][1],(L+D)*.5);
        float over=roofed>.75?1.09:1.;
        float cs=cos(how.x),sn=sin(how.x);turned=mat2(cs,sn,-sn,cs);
        vec2 on=turned*vec2(position.x*L*mix(1.,1.03,step(1.05,over)),position.z*D*over)*there;
        float turnBy=how.z-how.x,room=(abs(cos(turnBy))*L+abs(sin(turnBy))*D)*.5;
        on+=vec2(cos(how.z),sin(how.z))*max(0.,edge[int(look.w)-1]+room-how.w);
        stretched=vec3(spot.x+on.x,(up-(over>1.05&&position.y<1.5?ridge*.16:0.))*there,spot.y+on.y);
        /* one that has made way has all its corners in one place */
        if(there<=0.)stretched=vec3(spot.x,0.,spot.y);
        vec3 wayOut=roofed>.75?normalize(vec3(0.,D*.5,normal.z*ridge)):normal;
        vec3 objectNormal=vec3(turned*wayOut.xz,wayOut.y).xzy;
        /* from far off a row is its roofs, all of a kind, and its pale walls are held back until it is come nearer to */
        vec3 top=mix(flat1>.5?plainOf(look.x):roofOf(look.x),flat1>.5?${rgb('#c4ac90')}:${rgb('#c57a56')},row.z*.68);
        tint=roofed>.75?top:roofed>.25?${rgb('#a4573d')}:wallOf(fract(look.x*7.3));
        if(flat1>.5&&roofed<.25)tint=mix(tint,plainOf(fract(look.x*3.1)),.6);
        if(roofed<.75)tint=mix(tint,top*.8,row.z*.8);
        face=vec3(abs(normal.x)>.5?position.z*D:position.x*L,up,look.x);
        /* the painted front, on the wall that looks to the street, or all round a hall, a works or flats: so many along it, whole ones. The
           other walls have windows only */
        front=kindly=vec3(0.);
        if(roofed<.1){
          float own=floor(look.x*512.)/512.,k=max(1.,floor(look.z/${STOREY.toFixed(5)}+.5));
          float hall=look.y>1.5||look.y<.5&&k>3.5?1.:0.,shop=step(.5,look.y)*step(look.y,1.5),s=shop>.5?0.:hall>.5?2.:1.;
          vec4 p=strip(s);
          vec2 street=-vec2(cos(how.z),sin(how.z)),wall=turned*normal.xz;
          float high=highOf(p,k),one=tallness/high*p.w,broad=abs(normal.x)>.5?D:L,room=broad/one,n=max(1.,floor(room+.586)),part=min(1.,room/.7);
          if(hall<.5&&dot(wall,street)<.7071||room<.45){s=3.;high=k;n=max(1.,floor(broad/${WINDOW}+.5));part=1.;}
          float along=abs(normal.x)>.5?-sign(normal.x)*position.z:sign(normal.z)*position.x;
          front=vec3((along*part+.5)*n,up/tallness*high,high);
          kindly=vec3(s,k,own);
          /* and round the corner the colour of the front's own wall: of a row of shops, that of the one at this end */
          float many=max(1.,floor((abs(dot(turned*vec2(0.,1.),street))>.7071?L:D)/one+.586)),end=dot(wall,vec2(street.y,-street.x))>.5?many-1.:0.;
          if(shop+hall>.5)tint=mix(tint,shop>.5?overOf((mod(floor(own*8.)+end,8.)+.5)/8.):largeOf(fract(own*5.3)),close);
        }`)
      .replace('#include <begin_vertex>', 'vec3 transformed=stretched;');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform float dusk;uniform vec3 row;varying vec3 tint;varying vec3 face;varying float roofed;varying vec3 front,kindly;float pane,shown;
        ${PAINTED}${list('terraceOf', TERRACE)}${list('largeOf', LARGE)}`)
      .replace('#include <map_fragment>', `
        diffuseColor.rgb*=tint;
        /* windows, once there are pixels enough for them */
        vec2 cellAt=face.xy/vec2(.031,.0337);vec2 q=fract(cellAt+vec2(face.z*3.,0.));vec2 fw=fwidth(cellAt);
        pane=roofed>.2?0.:step(.28,q.x)*step(q.x,.72)*step(.3,q.y)*step(q.y,.76)*smoothstep(.45,.2,max(fw.x,fw.y));
        /* none in a gable from close to, where those under it are painted */
        pane*=1.-close*step(front.z,front.y);
        diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.1,.14,.19),pane*.8);
        /* tiles */
        if(roofed>.75)diffuseColor.rgb*=1.-.13*step(.5,fract(face.x/.012))*smoothstep(.6,.2,fwidth(face.x/.012));
        /* the painted front in place of all that */
        shown=0.;vec2 ax=dFdx(front.xy),ay=dFdy(front.xy);
        if(close>0.&&roofed<.1&&front.y<front.z){
          float own=floor(kindly.z*512.+.5)/512.,s=floor(kindly.x+.5);
          vec3 c=painted(s,floor(kindly.y+.5),front.xy,ax,ay,own);
          float which=fract(own*(s>1.5&&s<2.5?5.3:11.7));
          if(s>1.5&&s<2.5)c=which<.25?c:rebrick(c,largeOf(which),.45,.64,.545);
          else if(s>.5)c=rebrick(which<.2?c:rebrick(c,terraceOf(which),-1.,.34,.261),tint,.72,2.,.806);
          diffuseColor.rgb=mix(diffuseColor.rgb,c,close);shown=close;
        }`)
      .replace('#include <emissivemap_fragment>', `
        float in1=step(.35,fract(sin(dot(floor(cellAt),vec2(12.9,78.2))+floor(face.z*128.+.5)*.71)*4375.5));
        float far1=1.-smoothstep(.2,.45,max(fw.x,fw.y));
        /* from close to the windows of a street are what is lit, and shine a little on its walls; from further off only a few show */
        float near1=roofed>.2?0.:far1;
        totalEmissiveRadiance+=dusk*mix(diffuseColor.rgb*vec3(.07,.06,.045)+(roofed>.2?vec3(0.):${WINDOWS}*.3*step(.74,face.z)),vec3(1.,.66,.25)*mix(pane*in1,glass*lamp,shown)*1.5+diffuseColor.rgb*vec3(.22,.13,.05),near1);`);
  };
  return m;
}

/* ---------- the larger buildings, by their real outline ---------- */
const BRICK = ['#c98a67', '#b9714f', '#dcc6a0', '#e9dfca', '#cfa482', '#d9b48c'];
const SHEETS = ['#dcd9cc', '#bccac8', '#e0d3b6', '#c6cdb6', '#d3b497'];
const FELT = ['#cbbd9f', '#bda98c', '#c9c2b1', '#a9b08a', '#c39c80', '#b4ada0'];
const METAL = ['#c3c6bd', '#a9b9b8', '#cdc3aa', '#a8b596', '#c4a084'];
/* an outline drawn in by `w` all round, or null where it is too narrow for that. `least`: of its area, this much stays */
function drawnIn(p, w, least) {
  const n = p.length;
  const out = [];
  for (let i = 0; i < n; i++) {
    const [a, b, c] = [p[(i + n - 1) % n], p[i], p[(i + 1) % n]];
    const u = b.clone().sub(a).normalize();
    const v = c.clone().sub(b).normalize();
    const m = new T.Vector2(-(u.y + v.y), u.x + v.x);
    const l = m.length();
    if (l < 0.25) return null;
    m.multiplyScalar(1 / l);
    out.push(b.clone().addScaledVector(m, Math.min(w / Math.max(0.35, m.y * u.x - m.x * u.y), w * 2.4)));
  }
  if (T.ShapeUtils.area(out) < T.ShapeUtils.area(p) * least) return null;
  for (let i = 0; i < n; i++) if (p[(i + 1) % n].clone().sub(p[i]).dot(out[(i + 1) % n].clone().sub(out[i])) <= 0) return null;
  return out;
}
/* the ground that a shop covers when the walls at its back are those of a large building, in square map units */
const WIDE = 0.05;
/* Is there a street in front of this side of a building? `n`: which way the side looks */
const FACES = 0.24;
function streetBy(near, a, b, n) {
  const [x, y] = [(a.x + b.x) / 2, (a.y + b.y) / 2];
  for (const w of near)
    for (let i = 1; i < w.p.length; i++) {
      const [p, q] = [w.p[i - 1], w.p[i]];
      const [u, v] = [q[0] - p[0], q[1] - p[1]];
      const k = clamp(((x - p[0]) * u + (y - p[1]) * v) / (u * u + v * v || 1), 0, 1);
      const [dx, dy] = [p[0] + u * k - x, p[1] + v * k - y];
      const off = Math.hypot(dx, dy);
      if (off < FACES && dx * n[0] + dy * n[1] > off * 0.8) return true;
    }
  return false;
}
/* Every corner has `how`: where it is, along and up its wall or along and across its roof, what that is, and the building's
   kind and own chance. What it is: 1 a flat roof, 2 tiles, 3 a parapet or a box, and from 4 on a wall with that strip of
   painted fronts (fronts.js), with eight for each of its storeys. A wall's places are in fronts and in heights of the strip,
   and all others in map units. `own`: the colour of a wall from close to */
export async function larger(shapes, ways, turn, plots) {
  const [at, way, tint, how, own, gone] = [[], [], [], [], [], []];
  const streets = ways.filter((w) => w.kind > 0 && w.kind < 5);
  const parts = [];
  const c = new T.Color();
  const pick = (all, k) => c.set(all[Math.floor(k * all.length) % all.length]).toArray();
  for (const o of shapes) {
    const first = at.length;
    const is = plots?.get(o.p) || 0;
    /* which plot each of its corners is on */
    const marked = () => {
      parts.push([o.p, first / 3, (at.length - first) / 3]);
      for (let i = first; i < at.length; i += 3) gone.push(is);
    };
    const p = o.p.map(([x, y]) => new T.Vector2(x, y));
    if (T.ShapeUtils.area(p) < 0) p.reverse();
    const k = rnd(o.p[0][0], o.p[0][1]);
    const size = T.ShapeUtils.area(p);
    const high = (o.levels || STOREYS[o.kind]) * STOREY;
    const mark = o.kind + Math.min(0.99, k);
    const works = o.kind === 2;
    let [long, an] = [0, 0];
    p.forEach((a, i) => {
      const b = p[(i + 1) % p.length];
      const l = a.distanceTo(b);
      if (l > long) [long, an] = [l, Math.atan2(b.y - a.y, b.x - a.x)];
    });
    /* by whole quarter turns, so that what is painted on a roof stands up in the usual view, from the south */
    an -= Math.round(an / (Math.PI / 2)) * (Math.PI / 2);
    const [cs, sn] = [Math.cos(an), Math.sin(an)];
    const lies = (q) => [(q.x - p[0].x) * cs + (q.y - p[0].y) * sn, (q.y - p[0].y) * cs - (q.x - p[0].x) * sn];
    /* the colour that the building's walls have from close to, and what is on them */
    const storeys = Math.max(1, Math.round(high / STOREY));
    const flats = o.kind === 0 && storeys > 3;
    const put = (q, y, n, col, u, v, what, near = col) => (at.push(q.x, y, q.y), way.push(...n), tint.push(...col), how.push(u, v, what, mark), own.push(...near));
    /* one side of a ring: from the outline `p` at one height to the outline `r` at another */
    const side = (a, b, y0, a2, b2, y1, n, col, what, from = 0, near = col) => {
      const l = a.distanceTo(b);
      const run = Math.hypot(y1 - y0, a.distanceTo(a2) * 0.7);
      for (const [q, y, u, v] of [[a, y0, 0, 0], [b2, y1, l, run], [b, y0, l, 0], [a, y0, 0, 0], [a2, y1, 0, run], [b2, y1, l, run]]) put(q, y, n, col, u, from + v, what, near);
    };
    const outward = (a, b) => {
      const l = a.distanceTo(b) || 1;
      return [(b.y - a.y) / l, -(b.x - a.x) / l];
    };
    const each = (f) => p.forEach((a, i) => f(a, p[(i + 1) % p.length], i, (i + 1) % p.length));
    const lid = (r, y, col, what) => {
      for (const f of T.ShapeUtils.triangulateShape(r, [])) for (const i of [f[0], f[2], f[1]]) put(r[i], y, [0, 1, 0], col, ...lies(r[i]), what);
    };
    const walls = pick(works ? SHEETS : o.kind === 0 ? WALLS : BRICK, (k * 13) % 1);
    const mine = o.kind === 0 && !flats ? walls : pick(o.kind === 1 ? OVER : LARGE, k);
    const near = o.kind === 1 || (o.kind === 0 && !flats) ? streets.filter((w) => w.box[0] < o.box[2] + FACES && w.box[2] > o.box[0] - FACES && w.box[1] < o.box[3] + FACES && w.box[3] > o.box[1] - FACES) : [];
    each((a, b) => {
      const n = outward(a, b);
      const l = a.distanceTo(b);
      let strip = o.kind > 1 || flats ? BAYS : streetBy(near, a, b, n) ? (o.kind === 1 ? SHOPS : HOUSES) : o.kind === 1 && size > WIDE ? BAYS : SIDES;
      const f = laid(strip, storeys, l, high) || laid((strip = SIDES), storeys, l, high);
      /* a front goes from left to right for who looks at it, and a ring from right to left */
      const [from, to] = [((1 + f.part) / 2) * f.n, ((1 - f.part) / 2) * f.n];
      for (const [q, y, u, v] of [[a, 0, from, 0], [b, high, to, f.high], [b, 0, to, 0], [a, 0, from, 0], [a, high, from, f.high], [b, high, to, f.high]]) put(q, y, [n[0], 0, n[1]], walls, u, v, 4 + strip + 8 * storeys, mine);
    });
    /* tiles over a church hall, a small school, a house or a row of shops; felt or metal behind a parapet over the rest */
    let slopes = null;
    let wide = 0;
    if (o.kind === 0 || (o.kind === 3 && (size < 0.07 || k < 0.4)) || (o.kind === 1 && k < 0.55 && size < 0.08)) for (wide of [0.075, 0.055, 0.04, 0.028]) if ((slopes = drawnIn(p, wide, 0.015))) break;
    if (slopes) {
      const roof = pick(ROOFS, (k * 7) % 1);
      const up = high + wide * 0.62;
      each((a, b, i, j) => {
        const n = outward(a, b);
        side(a, b, high, slopes[i], slopes[j], up, [n[0] * 0.53, 0.85, n[1] * 0.53], roof, 2);
      });
      lid(slopes, up, roof, 2);
      marked();
      await turn();
      continue;
    }
    const roof = pick(works ? METAL : FELT, (k * 5) % 1);
    const rim = [0.0085, 0.005, 0.0028].reduce((r, w) => r || drawnIn(p, w, 0.3), null);
    if (!rim) {
      lid(p, high, roof, 1);
      marked();
      await turn();
      continue;
    }
    const pale = walls.map((v) => Math.min(1, v * 0.7 + 0.3));
    const low = high - 0.0075;
    each((a, b, i, j) => {
      const n = outward(a, b);
      side(a, b, high, rim[i], rim[j], high, [0, 1, 0], pale, 3);
      side(rim[j], rim[i], low, rim[j], rim[i], high, [-n[0], 0, -n[1]], walls, 3, 0, mine);
    });
    const inner = T.ShapeUtils.triangulateShape(rim, []);
    lid(rim, low, roof, 1);
    /* the boxes that stand on such a roof */
    if (size > 0.018) {
      const middles = inner
        .map((f) => f.map((i) => rim[i]))
        .map((f) => ({ q: new T.Vector2((f[0].x + f[1].x + f[2].x) / 3, (f[0].y + f[1].y + f[2].y) / 3), a: Math.abs(T.ShapeUtils.area(f)) }))
        .filter((f) => f.a > 0.004)
        .sort((a, b) => b.a - a.a)
        .slice(0, Math.min(5, 1 + Math.floor(size / 0.06)));
      for (const { q, a } of middles) {
        const [l, w, h] = [0.011 + 0.012 * rnd(a, k), 0.008 + 0.007 * rnd(k, a), 0.009 + 0.006 * rnd(q.x, q.y)];
        const r = [[-l, -w], [l, -w], [l, w], [-l, w]].map(([x, y]) => new T.Vector2(q.x + x * cs - y * sn, q.y + x * sn + y * cs));
        const box = pick(['#dfe0da', '#c8cccb', '#b9b2a2'], rnd(q.y, a));
        r.forEach((e, i) => {
          const f = r[(i + 1) % 4];
          const n = outward(e, f);
          side(e, f, low, e, f, low + h, [n[0], 0, n[1]], box, 3);
        });
        for (const i of [0, 2, 1, 0, 3, 2]) put(r[i], low + h, [0, 1, 0], box, 0, 0, 3);
      }
    }
    marked();
    await turn();
  }
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(at, 3));
  g.setAttribute('normal', new T.Float32BufferAttribute(way, 3));
  g.setAttribute('color', new T.Float32BufferAttribute(tint, 3));
  g.setAttribute('how', new T.Float32BufferAttribute(how, 4));
  g.setAttribute('own', new T.Float32BufferAttribute(own, 3));
  g.setAttribute('gone', new T.Float32BufferAttribute(gone, 1));
  g.userData.parts = parts;
  return g;
}
function largeMaterial(uniforms) {
  const m = new T.MeshLambertMaterial({ vertexColors: true });
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, uniforms);
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\nattribute vec4 how;attribute vec3 own;${GONE_DECL}uniform float close;varying vec4 lies;`).replace('#include <begin_vertex>', `#include <begin_vertex>\nlies=how;float left=1.-taken();transformed.y*=left;if(left<=0.)transformed=vec3(0.);`).replace('#include <color_vertex>', '#include <color_vertex>\nvColor.rgb=mix(vColor.rgb,own,close);');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform float dusk;varying vec4 lies;float lit;${PAINTED}${list('terraceOf', TERRACE)}
        float chance(vec2 c){return fract(sin(dot(c,vec2(12.9,78.2)))*4375.5);}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        /* what is one number all over a building comes to a pixel a hair off, which the chances below would make much of */
        lit=0.;float is=floor(lies.z+.5),storeys=floor(is/8.),what=is-storeys*8.,sort=floor(lies.w+.004),own=floor((lies.w-sort)*64.+.5)/64.;
        vec2 ax=dFdx(lies.xy),ay=dFdy(lies.xy);
        if(what>3.5){
          /* bands of windows, storey by storey; a works has them high up and far between */
          float works=step(1.5,sort)*step(sort,2.5);
          vec2 per=vec2(what>6.5||works>.5?1.:what>5.5?.34:.5,highOf(strip(what-4.),storeys)/storeys);
          vec2 cell=lies.xy/per;vec2 q=fract(cell),fw=(abs(ax)+abs(ay))/per;
          float clear=smoothstep(.5,.2,max(fw.x,fw.y));
          float pane=step(.12,q.x)*step(q.x,.88)*step(mix(.34,.62,works),q.y)*step(q.y,mix(.8,.86,works));
          float panel=step(.12,q.x)*step(q.x,.88)*step(.1,q.y)*step(q.y,.3)*step(.55,own)*(1.-works);
          diffuseColor.rgb=mix(diffuseColor.rgb,own>.8?vec3(.33,.5,.55):vec3(.52,.62,.5),panel*.6*clear);
          diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.1,.15,.2),mix(.3*(1.-works),pane*.82,clear));
          /* the side of a window that catches the sky */
          diffuseColor.rgb+=vec3(.1,.14,.16)*pane*clear*step(q.x+q.y*.4,.62);
          lit=pane*clear*step(.42,chance(floor(cell)+own*91.));
          if(close>0.){
            vec3 c=painted(what-4.,storeys,lies.xy,ax,ay,own);
            float which=lies.w-sort;
            if(what>5.5&&what<6.5)c=which<.25?c:rebrick(c,vColor.rgb,.45,.64,.545);
            else if(what>4.5)c=rebrick(which<.2?c:rebrick(c,terraceOf(which),-1.,.34,.261),vColor.rgb,.72,2.,.806);
            diffuseColor.rgb=mix(diffuseColor.rgb,c,close);lit=mix(lit,glass*lamp,close);
          }
        }else if(what<1.5){
          /* a flat roof: laid in strips, some of them newer, with a light let in here and there */
          vec2 felt=lies.xy/vec2(.21,.034);vec2 j=fract(felt),fw=fwidth(felt);
          vec3 plain=diffuseColor.rgb;
          diffuseColor.rgb*=.93+.13*chance(vec2(floor(felt.x*.5),floor(felt.y*.25))+own*37.);
          diffuseColor.rgb*=1.-.14*smoothstep(.9,.97,j.y)*smoothstep(.5,.15,fw.y);
          vec2 sky=lies.xy/vec2(.13,.1);vec2 r=abs(fract(sky)-.5);vec2 fs=fwidth(sky);
          float there=step(.52,chance(floor(sky*vec2(.5,1.))+own*53.))*smoothstep(.4,.14,max(fs.x,fs.y));
          diffuseColor.rgb=mix(diffuseColor.rgb,diffuseColor.rgb*.62,there*step(r.x,.27)*step(r.y,.16));
          float pane=there*step(r.x,.235)*step(r.y,.115)*step(.03,r.x);
          diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.5,.68,.74),pane);
          lit=pane*.35*(1.-close);
          /* the painted roof, the same size on every building and in the colour of this one's */
          if(close>0.){
            const float wide=.2;
            vec3 c=sheet(vec2(720.,304.)+fract(lies.xy/wide+own*vec2(3.,7.))*288.,ax/wide*288.,ay/wide*288.).rgb;
            diffuseColor.rgb=mix(diffuseColor.rgb,mix(c,plain*(dot(c,vec3(.3,.6,.1))/.277),.5),close);
          }
        }else if(what<2.5)diffuseColor.rgb*=(1.-.13*step(.5,fract(lies.y/.012))*smoothstep(.6,.2,fwidth(lies.y/.012)))*(.96+.08*step(.5,fract(lies.x/.09)));`)
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance+=dusk*(vec3(1.,.68,.3)*lit*1.35+diffuseColor.rgb*vec3(.09,.07,.05));');
  };
  return m;
}

/* ---------- street lamps, along the main roads at night ---------- */
async function lamps(ways, poly, uniforms, turn, beside) {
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
        /* a road goes on past the edge of the land and through the forest, and its lamps do not */
        if (beside(x, y) && inPoly(x, y, poly) && distLine(x, y, poly, true) > 0.6) at.push(x, w.kind < 4 ? 1 : 0.55, y);
      }
      left -= l;
    }
    await turn();
  }
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(at, 3));
  /* a little nearer to the camera than it stands, or the ground in front of it would cut the lower half of its glow off */
  const m = new T.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    blending: T.CustomBlending,
    blendSrc: T.OneFactor,
    blendDst: T.OneFactor,
    blendSrcAlpha: T.ZeroFactor,
    blendDstAlpha: T.OneFactor,
    vertexShader: `uniform float dusk,come,size;varying float much;void main(){much=position.y*dusk*come;vec4 at=modelViewMatrix*vec4(position.x,.05,position.z,1.);at.xyz*=1.-.24/length(at.xyz);gl_Position=projectionMatrix*at;gl_PointSize=much>0.01?size*(.6+.4*position.y):0.;}`,
    fragmentShader: `varying float much;void main(){float d=1.-min(1.,length(gl_PointCoord-.5)*2.);if(d<=0.)discard;gl_FragColor=vec4(vec3(1.,.79,.5)*(d*d*.09+pow(d,7.)*.42)*much,0.);}`,
  });
  return new T.Points(g, m);
}


/* half as wide as the railway's bed is from far off */
const BED = 1.55;
/* how far a place is from the nearest of these stretches of line, no more than counts */
function offLine(lines, x, y) {
  let best = 3.96;
  for (const p of lines) if (x > p.box[0] - best && x < p.box[2] + best && y > p.box[1] - best && y < p.box[3] + best) best = Math.min(best, distLine(x, y, p.p));
  return best;
}

/* The painted fronts come in between these, in pixels of the scene to a map unit: a wall of two storeys is then from about 9 to
   15 of them high. They are asked for a little before, once */
const COMING = [170, 290];
const ASKED = 130;
/* and over this long when they arrive later than that, in ms */
const FADE = 450;
const RETRY = 10000;

export function details({ art, groups, locals = [], routes, base, night, dusk, turn, changed, wet, yard, thin }) {
  const fronts = { fronts: { value: art.texture(SHEET) }, close: { value: 0 } };
  let [sent, since] = [false, 0];
  /* the parts of the towns' woods that are not drawn once their trees are gone */
  const wilds = new Set();
  function comeCloser(px, breeze) {
    /* without signal they are asked for again the next time that it is come near */
    if (px < ASKED * 0.8 && !since) sent = false;
    if (px > ASKED && !sent) {
      sent = true;
      art.load([SHEET]).then(() => {
        since = performance.now();
        changed();
      }, () => {});
    }
    const there = since ? (breeze ? smooth(0, FADE, performance.now() - since) : 1) : 0;
    fronts.close.value = there * smooth(...COMING, px);
  }
  /* the railway near a town, in short stretches */
  const rails = (t) => (t.rails ||= routes.flatMap((r) => {
    const out = [];
    for (let i = 0; i < r.p.length - 1; i += 6) {
      const p = r.p.slice(i, i + 7);
      const b = box(p);
      if (b[2] > t.box[0] - 4 && b[0] < t.box[2] + 4 && b[3] > t.box[1] - 4 && b[1] < t.box[3] + 4) out.push({ p, box: b });
    }
    return out;
  }));
  /* the plots of its pubs and churches, and which of them stand */
  const plots = (t) => (t.plots ||= plotsOf(locals.filter((m) => m.town === t && m.plot != null), yard));
  const stood = (t) => (t.stood ||= { value: new Array(2 * PLOTS + 1).fill(0) });
  /* the open building that what stands before it sinks for (cutouts.js `inFront`): one for the whole map, set by map.js */
  const open = { openAt: { value: new T.Vector4() }, openBy: { value: new T.Vector4() } };
  const asked = new Map();
  /* when a town's file last could not be had */
  const failed = new Map();
  /* the file, or null when it cannot be had: the town then stays as it is from far off, and is asked for again the next time that it
     is wanted, RETRY ms later at the soonest */
  function load(t, step = () => turn.along()) {
    if (t.plan) return Promise.resolve(t.plan);
    if (performance.now() - failed.get(t) < RETRY) return Promise.resolve(null);
    if (!asked.has(t))
      asked.set(
        t,
        (async () => {
          const answer = await fetch(`${base}towns/${t.slug}.bin`);
          const buffer = answer.ok ? await answer.arrayBuffer() : new ArrayBuffer(0);
          await step();
          const plan = unpack(buffer);
          await step();
          const whole = plan && paddockTrees(t.slug, await thicken(plan, t.poly, step, wet));
          t.plan = whole && t.under ? without(whole, t.under) : whole;
          /* the server's no, or what is no town's file */
          if (!t.plan) failed.set(t, performance.now());
          return t.plan;
        })()
          .catch((error) => {
            if (error === GONE) throw error;
            failed.set(t, performance.now());
            return null;
          })
          .finally(() => asked.delete(t)),
      );
    return asked.get(t);
  }

  /* the houses and the trees of a plan. From far off a town has the first few of them (sketch.js), and from near all */
  async function houses(h, t, turn) {
    const lines = rails(t);
    const g = gable();
    const spot = new Float32Array(h.n * 4);
    const how = new Float32Array(h.n * 4);
    const look = new Float32Array(h.n * 4);
    const gone = new Float32Array(h.n);
    const on = plots(t).made(t.plan).homes;
    for (let i = 0; i < h.n; i++) {
      gone[i] = on[i];
      spot.set([h.x[i], h.y[i], h.long[i], h.short[i]], i * 4);
      how.set([h.an[i], h.gap[i], h.from[i], h.off[i]], i * 4);
      /* the last: its street's kind, and after the point a quarter of how far off the railway is */
      look.set([rnd(h.x[i], h.y[i]), h.kind[i], (h.levels[i] || STOREYS[h.kind[i]]) * STOREY, h.road[i] + offLine(lines, h.x[i], h.y[i]) / 4], i * 4);
      if (i % 250 === 249) await turn();
    }
    g.setAttribute('spot', new T.InstancedBufferAttribute(spot, 4));
    g.setAttribute('how', new T.InstancedBufferAttribute(how, 4));
    g.setAttribute('look', new T.InstancedBufferAttribute(look, 4));
    g.setAttribute('gone', new T.InstancedBufferAttribute(gone, 1));
    return new T.Mesh(g, homesMaterial(sharing(t)));
  }
  async function wooded(w, t, turn) {
    const items = [];
    const lines = rails(t);
    /* the few that are larger than life from far off, by where they are */
    const { x: xs, y: ys, tall } = t.sketch.trees;
    const giants = (t.giants ||= new Map(Array.from(xs, (x, i) => [`${x},${ys[i]}`, tall[i]])));
    const groves = groveScales(w === t.sketch.trees ? t.sketch : t.plan, wet);
    for (let i = 0; i < w.n; i++) {
      const [x, y] = [w.x[i], w.y[i]];
      /* the trees of a row are of one size, and stand upright beside each other */
      const even = w.row[i] ? 0.25 : 1;
      const gone = w.row[i] ? 0 : plots(t).at(x, y);
      const k = groves[i] * (w.wood[i] ? 1 : 0.72) * (1.02 + (rnd(y, x) - 0.5) * 0.32 * even);
      items.push({ x, y, h: k * 1.024, w: k * 0.771, /* in the woods only the crowns are seen from above, and all of it from near (cutouts.js) */ z0: w.wood[i] ? -0.2 * groves[i] : -0.018, cell: TREE_CELLS[w.kind[i]], flip: rnd(x, y) > 0.5, tone: 0.97 + (rnd(x + 3, y) - 0.5) * 0.22 * even, gap: w.row[i] ? -w.gap[i] : w.gap[i], own: w.own?.[i] || 0, gone, tall: giants.get(`${x},${y}`) || 0, rail: offLine(lines, x, y), wild: w.own?.[i] ? 0 : w.wood[i] && !w.row[i] ? 1 : TOWN });
      if (i % 250 === 249) await turn();
    }
    const cut = (list) => cutouts(art.texture('trees'), list, { sway: S.sway, night, grazed: t.grazed, sprouts: t.sprouts, stood: stood(t), open, thin, bed: sharing(t).bed });
    const near = w.near ?? w.n;
    const trees = cut(items.slice(0, near));
    trees.userData.way = thin?.way;
    trees.renderOrder = 2;
    /* the wind and a shove go through them as through the trees round its landmarks */
    for (const k of ['time', 'kick', 'amp', 'from', 'dim']) trees.material.uniforms[k] = t.uniforms[0][k];
    /* Those that are there from close to only are many: they are drawn a few streets at a time, and only those that may be in the view, so
       that no more are drawn at once than a town had before. `at`: for each, its part and its place in that */
    const blocks = new Map();
    for (let i = near; i < w.n; i++) {
      const k = `${Math.floor(w.x[i] / BLOCK)},${Math.floor(w.y[i] / BLOCK)}`;
      (blocks.get(k) || blocks.set(k, []).get(k)).push(i);
    }
    const at = [];
    for (const list of blocks.values()) {
      const part = cut(list.map((i) => items[i]));
      part.material.dispose();
      part.material = trees.material;
      part.renderOrder = 2;
      part.visible = false;
      part.userData.wild = list.every((i) => items[i].wild === 1);
      inView(part, (Math.floor(w.x[list[0]] / BLOCK) + 0.5) * BLOCK, 0.5, (Math.floor(w.y[list[0]] / BLOCK) + 0.5) * BLOCK, BLOCK * 0.71 + 1);
      list.forEach((i, j) => { at[i - near] = [part, j]; });
      trees.add(part);
      await turn();
    }
    Object.assign(trees.userData, { near, at });
    return trees;
  }
  /* marks a town's things again, for a pub that has turned out to be drawn off its spot: only then, and never each frame */
  function remark(t) {
    const set = (attribute, from, n, mark) => {
      attribute.array.fill(mark, from, from + n);
      attribute.needsUpdate = true;
    };
    for (const trees of [t.far?.trees, t.fine?.trees]) {
      for (const part of trees ? [trees, ...trees.children] : []) {
        const { at, gone, gap } = part.geometry.attributes;
        /* (a gap below nothing: one of a row, which no building takes the place of) */
        for (let i = 0; i < gone.count; i++) set(gone, i, 1, gap.getX(i) < 0 ? 0 : plots(t).at(at.getX(i), at.getZ(i)));
      }
    }
    if (!t.fine) return;
    const { homes, large } = plots(t).made(t.plan);
    const { gone } = t.fine.homes.geometry.attributes;
    homes.forEach((mark, i) => set(gone, i, 1, mark));
    for (const [p, from, n] of t.fine.large.geometry.userData.parts) set(t.fine.large.geometry.attributes.gone, from, n, large.get(p) || 0);
  }
  const sharing = (t) => (t.shared ||= { gap: { value: 0.3 }, bed: { value: 0 }, row: { value: new T.Vector3() }, edge: { value: new T.Vector4() }, stood: stood(t), dusk, ...fronts, ...open });
  function add(t, parts) {
    const sphere = new T.Sphere(new T.Vector3(t.c[0], 1, t.c[1]), t.reach + 4);
    for (const o of parts) {
      o.geometry.boundingSphere = sphere;
      o.frustumCulled = true;
      o.visible = false;
      o.castShadow = o.receiveShadow = false;
      groups[t.i].add(o);
    }
  }
  /* The town as it is from far off is painted on its ground. The first trees of its woods stand on that live and larger than life, each just
     where it is painted, and the painted ones are their undergrowth: so it is a forest at a glance, and stirs in the wind */
  async function far(t) {
    if (t.far) return;
    const were = plots(t);
    const trees = await wooded(t.sketch.trees, t, turn);
    add(t, [trees]);
    t.far = { trees };
    if (plots(t) !== were) remark(t);
  }
  /* everything that stands on it, not yet to be seen. Resolves once it is in the scene. `turn`: the pace it is made at */
  async function build(t, turn) {
    if (t.fine || !t.plan) return;
    const { homes: h, trees: w, shapes, ways } = t.plan;
    const were = plots(t);
    const homes = await houses(h, t, turn);
    await turn();
    const large = new T.Mesh(await larger(shapes, ways, turn, plots(t).made(t.plan).large), largeMaterial({ stood: stood(t), dusk, ...fronts }));
    await turn();
    const trees = await wooded(w, t, turn);
    await turn();
    const lit = await lamps(ways, t.poly, { dusk, come: { value: 0 }, size: { value: 8 } }, turn, lived(t.plan));
    lit.renderOrder = 6;
    add(t, [homes, large, trees, lit]);
    t.fine = { homes, large, trees, lit, gaps: h.gap };
    if (plots(t) !== were) remark(t);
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
  /* how much of the i-th house of a town has sunk from before the open building */
  const sunkHome = (t, i) => {
    const { homes: h } = t.plan;
    const tall = (h.levels[i] || STOREYS[h.kind[i]]) * STOREY;
    return inFront(open, h.x[i], h.y[i], (tall + Math.min(h.short[i] * 0.42, tall * 0.9)) * t.fine.homes.scale.y, (h.long[i] + h.short[i]) / 2);
  };
  return {
    load,
    open,
    sift() {
      for (const part of wilds) part.visible = part.userData.near && !(thin?.thin.value.x >= 1);
    },
    /* A pub or church is `home` of the way from where it stands with the town in view to where it is from near (0 to 1), at `at` if it
       is at either, and drawn `size` times its own (0 where it is not): how large it is at its spot, against its size at rest, and so
       what makes way for it. On its way between two that are side by side it is at both */
    stands(m, home, at, size) {
      if (m.plot == null) return;
      const t = m.town;
      if (size > 0 && at && plots(t).moved(m, home < 0.5 ? 0 : 1, at)) remark(t);
      const share = size > 0 ? (size * m.H * SHAPE_SIZE) / townSize(m, m.scale) : 0;
      const { value } = stood(t);
      value[2 * m.plot] = share * Math.min(1, 2 - 2 * home);
      value[2 * m.plot + 1] = share * Math.min(1, 2 * home);
    },
    /* that one's place is open, or null: what its town's buildings take is worked out again, once (plots.js `opened`) */
    opened(m) {
      for (const t of new Set(locals.map((o) => o.town))) if (t.plots?.opened(m)) remark(t);
    },
    again: () => failed.clear(),
    /* the owner's sizes and places have come (buildings.js): what each pub and church clears is worked out anew */
    adjusted() {
      for (const t of new Set(locals.map((m) => m.town))) {
        t.plots = null;
        remark(t);
      }
    },
    far,
    build,
    /* What of a town stands within `r` of here, each as tall as it is drawn just then (0 while it is not): "You" comes up from behind it. The walls
       of a large building are so many posts */
    round(t, [x, z], r) {
      const { plan, fine } = t;
      if (!fine) return [];
      const { homes: h, trees: w, shapes } = plan;
      const out = [];
      const near = (a, b) => Math.abs(a - x) < r && Math.abs(b - z) < r;
      const lift = () => groups[t.i].position.y;
      const seen = (part) => t.fine === fine && fine[part].visible;
      const { gone } = fine.homes.geometry.attributes;
      const left = (mark) => 1 - cleared(mark, t.stood.value);
      for (let i = 0; i < h.n; i++) {
        if (!near(h.x[i], h.y[i])) continue;
        const tall = (h.levels[i] || STOREYS[h.kind[i]]) * STOREY;
        out.push({ x: h.x[i], z: h.y[i], stiff: true, lift, h: () => (seen('homes') && h.gap[i] >= t.shared.gap.value ? (tall + Math.min(h.short[i] * 0.42, tall * 0.9)) * fine.homes.scale.y * left(gone.getX(i)) * (1 - sunkHome(t, i)) : 0), w: () => Math.max(h.long[i], t.shared.row.value.x) * 1.25 });
      }
      for (let i = 0; i < w.n; i++) {
        if (near(w.x[i], w.y[i])) out.push({ x: w.x[i], z: w.y[i], lift, h: () => (seen('trees') ? high(fine.trees, i) : 0), w: () => high(fine.trees, i) * 0.75 });
      }
      for (const o of shapes) {
        const tall = (o.levels || STOREYS[o.kind]) * STOREY;
        const post = { stiff: true, lift, h: () => (seen('large') ? tall * fine.large.scale.y * left(plots(t).made(plan).large.get(o.p) || 0) : 0), w: () => 0.16 };
        o.p.forEach((a, i) => {
          const b = o.p[(i + 1) % o.p.length];
          const n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.1);
          for (let k = 0; k < n; k++) {
            const [px, pz] = [a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n];
            if (near(px, pz)) out.push({ ...post, x: px, z: pz });
          }
        });
      }
      return out;
    },
    /* the painted fronts are going to be near enough to be seen */
    ask: () => comeCloser(ASKED + 1, true),
    /* One of each thing that a town is made of, never seen, for the graphics card to make their shaders by. They stay: it
       keeps a shader for as long as something uses it */
    async samples(like) {
      const one = (n, keys) => ({ n, ...Object.fromEntries(keys.map((k) => [k, new Float32Array(n).fill(0.1)])) });
      const [x, y] = like.c;
      const p = [[x, y], [x + 0.1, y], [x + 0.1, y + 0.1]];
      const t = { ...like, fine: null, plan: { homes: { ...one(1, ['x', 'y', 'long', 'short', 'an', 'gap', 'from', 'off']), kind: [0], levels: [2], road: [1] }, trees: { ...one(1, ['x', 'y', 'gap']), kind: [0], wood: [0], row: [0] }, shapes: [{ p, kind: 0, levels: 2 }], ways: [] } };
      await build(t, turn);
      return ['homes', 'large', 'trees', 'lit'].map((k) => t.fine[k]);
    },
    /* `there`, 0 to 1: how far the painting of it from far off has given way to the live town. It begins as what is painted, every house and tree of
       it as large and in the same place (`like`, one of PAINTED), and from nearer than that view each shrinks towards its own size, and its
       neighbours come up between. `giant`: how much of their height the live trees of the woods have from here
       (stature.js), and `huge` how much of that is left beside the size of the town's own. `ppu`: pixels of the page to a map unit, `dpr` pixels of the scene to one of those, `tall`
       how much of the town has come up, and `roofs` how much of the height of its houses is left when nothing else of it is */
    show(t, { there, ppu, dpr, lean, tall, breeze, clump, slim, like, giant = 0, huge = 1, roofs = 0, yards = 0 }) {
      stood(t).value[2 * PLOTS] = yards;
      const [f, wood] = [t.fine, t.far];
      if (!f && !wood) return;
      const stands = tall > 0.01 && clump > 0;
      const on = stands || roofs > 0;
      const fine = !!f && there > 0.004;
      const px = ppu * dpr;
      if (on && fine) comeCloser(px, breeze);
      for (const k of ['homes', 'large']) if (f) f[k].visible = on && fine;
      if (f) f.trees.visible = stands && fine;
      if (f) f.lit.visible = stands && fine && dusk.value > 0.01;
      if (wood) wood.trees.visible = stands && !fine;
      t.drawn = on && !fine ? { painted: true, apart: like.homes } : null;
      if (!on) return;
      const from = (first, now) => first * Math.pow(Math.min(1, now / first), fine ? there : 0);
      const gap = from(like.homes, houseGap(px, ppu));
      const apart = from(like.trees, treeGap(px, ppu));
      const u = (fine ? f : wood).trees.material.uniforms;
      u.grow.value = tall * clump;
      u.apart.value = apart;
      u.close.value = fine ? closeness(ppu) * there : 0;
      /* those that are all of a wood are not drawn once all of those are gone */
      if (fine) for (const part of f.trees.children) {
        part.userData.near = u.close.value > 0;
        if (part.userData.wild) wilds.add(part);
        part.visible = part.userData.near && !(part.userData.wild && thin?.thin.value.x >= 1);
      }
      u.bulk.value = treeSize(apart);
      /* those that are only there from close to are the last of them */
      if (fine) f.trees.geometry.instanceCount = apart < 0.25 ? t.plan.trees.near : t.plan.trees.first;
      const lined = from(rowGap(like.roads), rowGap(ppu));
      u.rowed.value.set(lined, rowSize(lined));
      u.giant.value.set(giant * like.crowns, huge);
      u.lean.value = lean;
      u.sway.value = breeze ? S.sway * (0.8 + 0.4 * u.giant.value.y) : 0;
      /* the railway is wider from far off than it is: what stands beside it waits until it has drawn in */
      sharing(t).bed.value = BED * slim + gap * 0.25;
      if (!fine) return;
      const near = like.roads * Math.pow(Math.max(1, ppu / like.roads), there);
      const { shared } = t;
      shared.gap.value = gap;
      shared.row.value.set(...least(gap), rows(gap));
      shared.edge.value.set(kerb(near, 1), kerb(near, 2), kerb(near, 3), kerb(near, 4));
      f.homes.geometry.instanceCount = many(f.gaps, gap);
      f.homes.scale.y = Math.max(tall, roofs);
      t.drawn = { houses: f.homes.geometry.instanceCount, apart: gap };
      f.large.scale.y = Math.max(0.001, Math.max(tall, roofs) * (1.1 + Math.min(1.1, 7 / near)));
      f.lit.material.uniforms.come.value = smooth(0.5, 1, there);
      f.lit.material.uniforms.size.value = Math.max(5, Math.min(90, ppu * 0.42)) * dpr;
    },
    /* where each house, large building's corner and tree of it that is drawn now stands on the land, for tests */
    standing(t) {
      const { plan, fine } = t;
      if (!fine) return [];
      const { homes: h, shapes } = plan;
      const out = this.woods(t).map((q) => [q.x, q.y]);
      const { gone } = fine.homes.geometry.attributes;
      const stands = (mark = 0) => cleared(mark, t.stood.value) < 0.5;
      if (fine.homes.visible) for (let i = 0; i < h.n; i++) if (h.gap[i] >= t.shared.gap.value && stands(gone.getX(i)) && sunkHome(t, i) < 0.5) out.push([h.x[i], h.y[i]]);
      if (fine.large.visible) for (const o of shapes) if (stands(plots(t).made(plan).large.get(o.p))) for (const q of o.p) out.push(q);
      return out;
    },
    /* how many of a town's houses, large buildings and trees make way for its pubs and churches, for tests */
    taken(t) {
      const { plan, fine } = t;
      if (!fine) return null;
      const count = (part) => part.geometry.attributes.gone.array.reduce((n, is) => n + (is > 0), 0);
      /* `now`: the houses that have made way just now */
      const now = fine.homes.geometry.attributes.gone.array.reduce((n, is) => n + (cleared(is, t.stood.value) > 0.5), 0);
      /* `before`: the houses and trees that have sunk from before the open building */
      let before = plan.homes.gap.reduce((n, gap, i) => n + (gap >= t.shared.gap.value && sunkHome(t, i) > 0.5), 0);
      for (const part of [fine.trees, ...fine.trees.children]) {
        const { at, more } = part.geometry.attributes;
        for (let i = 0; i < at.count; i++) before += inFront(open, at.getX(i), at.getZ(i), at.getW(i) * fine.trees.material.uniforms.bulk.value, more.getX(i) * fine.trees.material.uniforms.bulk.value) > 0.5;
      }
      return { homes: count(fine.homes), large: plots(t).made(plan).large.size, trees: [fine.trees, ...fine.trees.children].reduce((n, part) => n + count(part), 0), now, before };
    },
    /* the trees of its woods that are on the screen now, how tall each is drawn, and whether it is one of those that are there from far off */
    woods(t) {
      const mesh = [t.fine?.trees, t.far?.trees].find((o) => o?.visible);
      if (!mesh) return [];
      return [mesh, ...mesh.children.filter((o) => o.visible)].flatMap((part) => {
        const { at, gap } = part.geometry.attributes;
        return Array.from({ length: gap.count }, (_, i) => ({ x: at.getX(i), y: at.getZ(i), high: high(part, i, mesh), first: gap.getY(i) > 0 })).filter((q) => q.high > 0.02);
      });
    },
    /* its memory goes back */
    drop(t) {
      if (!t.fine) return;
      for (const o of [t.fine.homes, t.fine.large, t.fine.trees, t.fine.lit]) {
        groups[t.i].remove(o);
        for (const part of o.children) {
          wilds.delete(part);
          part.geometry.dispose();
        }
        o.geometry.dispose();
        o.material.dispose();
      }
      t.fine = null;
    },
  };
}
