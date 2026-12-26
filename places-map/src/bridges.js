/* Where a street or a path meets the railway and which is on top (data/rail-crossings.json, from OpenStreetMap's bridges,
   made by scripts/build-rail-crossings.js): the road's bridge over the line, the line's over the road, the footbridge and
   the level crossing. All of one town's are one shape, so they cost one draw.

   Each corner of it is placed by the card, as it is seen from: `way` is which way its own two arms run, and `arm` how far
   out it is along that and across it, in shares of the line's width as drawn (slim) and of the road's */
import * as T from 'three';
import ROWS from '../data/rail-crossings.json';
import { BED } from './constants.js';
import { smooth } from './util.js';
import { PICTURE, SEEN, WIDE } from './stature.js';

/* half the width of the line's bed, and how long a ramp is, at a line's full width; how high a road's deck is over the
   bed for a train of full size: a train is 1.3 high (CAR) */
const HALF = 1.6,
  RAMP = 3.2,
  HIGH = 1.52;
const ROAD = ['#f2d79c', '#fffaf0', '#fdf5e4', '#fbf3e0', '#f1e8d2', '#dfd6bd', '#dfcb97'];
const BRICK = '#a86a4a',
  STONE = '#dccdae',
  IRON = '#3f464d',
  PAINT = '#7d8a90';
export const CROSSINGS = ROWS.map(([town, how, kind, x, y, dx, dy, slant, name]) => ({ town, how, kind, x, y, dx, dy, slant, name }));

/* How high a bus at [x, y] stands on a road's bridge (0 off it), or null while it is under the line's: with the line as
   wide as `slim` and a train as large as `big` */
export function overBridge(list, x, y, slim, big, mapped) {
  for (const c of list) {
    if (c.kind === 6 || (c.how !== 'over' && c.how !== 'under')) continue;
    const a = (x - c.x) * c.dx + (y - c.y) * c.dy,
      b = Math.abs((y - c.y) * c.dx - (x - c.x) * c.dy);
    if (b > 0.2 + 0.4 * slim) continue;
    const half = HALF * c.slant * slim;
    if (c.how === 'under') {
      if (Math.abs(a) < half) return null;
    } else if (Math.abs(a) < half + RAMP * slim) return HIGH * big * Math.max(0.03, 1 - smooth(0.5, 0.9, slim)) * Math.min(1, (half + RAMP * slim - Math.abs(a)) / (RAMP * slim));
  }
  return 0;
}

/* which way the line runs where it is nearest [x, y], and whether it is up on arches there */
function lineBy(W, x, y) {
  let best = { d: 1e9, dir: [1, 0], high: false };
  for (const r of W.routes)
    for (let i = 1; i < r.p.length; i++) {
      const [a, b] = [r.p[i - 1], r.p[i]];
      const [u, v] = [b[0] - a[0], b[1] - a[1]];
      const l = u * u + v * v || 1;
      const k = Math.max(0, Math.min(1, ((x - a[0]) * u + (y - a[1]) * v) / l));
      const d = Math.hypot(x - a[0] - u * k, y - a[1] - v * k);
      if (d < best.d) {
        const at = r.cum[i - 1] + Math.sqrt(l) * k;
        best = { d, dir: [u / Math.sqrt(l), v / Math.sqrt(l)], high: !!r.high && at > r.high[0] - 4 && at < r.high[1] + 4 };
      }
    }
  return best;
}

/* the shape of one town's, or null with none */
export function bridgeShape(W, list) {
  const v = { position: [], mid: [], way: [], arm: [], road: [], color: [] };
  const colour = new T.Color();
  let c, dir, road, foot;
  /* a corner: [along slim, across slim, along road, across road], and how high over the bed for a train of full size */
  const corner = ([a, b, p, q, h], rgb, alpha, lit) => {
    v.position.push(c.x, h, c.y);
    v.mid.push(c.x, c.y);
    v.way.push(...dir);
    v.arm.push(a, b, p, q);
    v.road.push(road[0], road[1], c.kind >= 5 ? 1 : 0);
    colour.set(rgb).multiplyScalar(lit);
    v.color.push(colour.r, colour.g, colour.b, alpha);
  };
  /* one whose corners are not all of a height stands up: it is in a little shade */
  const quad = (p, rgb, alpha = 1) => {
    const upright = p.some((q) => q[4] !== p[0][4]) && p.some((q) => q[0] === p[0][0] && q[1] === p[0][1] && q[3] === p[0][3] && q[4] !== p[0][4]);
    for (const i of [0, 1, 2, 0, 2, 3]) corner(p[i], rgb, alpha, upright ? 0.8 : 1);
  };
  for (c of list) {
    const under = c.how === 'under';
    if (!under && !['over', 'foot', 'level'].includes(c.how)) continue;
    const line = lineBy(W, c.x, c.y);
    if (under && line.high) continue;
    dir = under ? line.dir : [c.dx, c.dy];
    /* its width near to, and in pixels from far off (stature.js) */
    road = [WIDE[c.kind], SEEN[c.kind]];
    foot = c.kind === 6 ? 1 : 0;
    /* a footbridge, and a bridge of a lane that is not seen from far off, are there from close to only */
    const half = HALF * c.slant;
    /* a flat strip from one end to the other, `q` across in road widths, its ends `h0` and `h1` high */
    const flat = (a0, a1, q0, q1, h0, h1, rgb, alpha) =>
      quad([[a0, 0, 0, q0, h0], [a1, 0, 0, q0, h1], [a1, 0, 0, q1, h1], [a0, 0, 0, q1, h0]], rgb, alpha);
    const side = (a0, a1, q, low0, low1, top0, top1, rgb) => quad([[a0, 0, 0, q, low0], [a1, 0, 0, q, low1], [a1, 0, 0, q, top1], [a0, 0, 0, q, top0]], rgb);
    if (c.how === 'level') {
      flat(-half, half, -0.56, 0.56, 0.005, 0.005, ROAD[c.kind]);
    } else if (!under) {
      const h = foot ? HIGH + 0.15 : HIGH,
        end = half + RAMP * (foot ? 0.6 : 1),
        rail = foot ? 0.14 : 0.26,
        deep = foot ? 0.08 : 0.22;
      /* its shadow on the track */
      flat(-half * 0.85, half * 0.85, -0.7, 1.1, 0.004, 0.004, '#000000', 0.36);
      flat(-half, half, -0.5, 0.5, h, h, foot ? '#cfc8b8' : ROAD[c.kind]);
      for (const s of [-1, 1]) {
        flat(s * end, s * half, -0.5, 0.5, 0, h, foot ? '#b9b3a6' : ROAD[c.kind]);
        /* the abutment that the deck rests on, beside the track: a footbridge has two thin posts */
        for (const [q0, q1] of foot ? [[-0.55, -0.4], [0.4, 0.55]] : [[-0.55, 0.55]])
          quad([[s * half, 0, 0, q0, 0], [s * half, 0, 0, q1, 0], [s * half, 0, 0, q1, h], [s * half, 0, 0, q0, h]], foot ? PAINT : '#8a583f');
      }
      /* its sides: brick parapets and solid ramps for a road, thin painted rails for a footbridge */
      for (const q of [-0.55, 0.55])
        for (const [a0, a1, h0, h1] of [[-end, -half, 0, h], [-half, half, h, h], [half, end, h, 0]]) {
          const low = (at) => (foot ? Math.max(0, at - deep) : a0 === -half ? h - deep : 0);
          side(a0, a1, q, low(h0), low(h1), h0 + rail, h1 + rail, foot ? PAINT : BRICK);
          side(a0, a1, q, h0 + rail, h1 + rail, h0 + rail + 0.07, h1 + rail + 0.07, foot ? '#e4e0d6' : STONE);
        }
    } else {
      /* the line carries on over the road: an iron girder down each side of it, on brick piers either side of the road */
      const reach = 0.62 * c.slant;
      for (const s of [-1, 1]) {
        const b = s * HALF * 0.92;
        quad([[0, b, -reach, 0, 0.02], [0, b, reach, 0, 0.02], [0, b, reach, 0, 0.55], [0, b, -reach, 0, 0.55]], IRON);
        quad([[0, b, -reach, 0, 0.55], [0, b, reach, 0, 0.55], [0, b + s * 0.22, reach, 0, 0.55], [0, b + s * 0.22, -reach, 0, 0.55]], STONE);
        /* the shade under it, on the road */
        quad([[0, b, -0.5, 0, 0.004], [0, b, 0.5, 0, 0.004], [0, b + s * 0.9, 0.5, 0, 0.004], [0, b + s * 0.9, -0.5, 0, 0.004]], '#000000', 0.34);
        for (const e of [-1, 1]) {
          const p = e * reach;
          quad([[-0.35, b, p, 0, 0], [0.35, b, p, 0, 0], [0.35, b, p, 0, 0.72], [-0.35, b, p, 0, 0.72]], BRICK);
          quad([[0, b - 0.3, p, 0, 0], [0, b + 0.3, p, 0, 0], [0, b + 0.3, p, 0, 0.72], [0, b - 0.3, p, 0, 0.72]], BRICK);
          quad([[-0.35, b - 0.3, p, 0, 0.72], [0.35, b - 0.3, p, 0, 0.72], [0.35, b + 0.3, p, 0, 0.72], [-0.35, b + 0.3, p, 0, 0.72]], STONE);
        }
      }
    }
  }
  if (!v.position.length) return null;
  const g = new T.BufferGeometry();
  for (const [name, size] of [['position', 3], ['mid', 2], ['way', 2], ['arm', 4], ['road', 3], ['color', 4]])
    g.setAttribute(name, new T.Float32BufferAttribute(v[name], size));
  g.computeVertexNormals();
  /* every face is lit as if it looked up: the card does not know which way they face until it has placed them */
  const n = g.attributes.normal;
  for (let i = 0; i < n.count; i++) n.setXYZ(i, 0, 1, 0);
  return g;
}

/* the material, and `set` for how it is seen now */
export function bridgeMaterial() {
  const u = { slim: { value: 1 }, big: { value: 1 }, ppu: { value: 1 }, mapped: { value: 0 } };
  const m = new T.MeshLambertMaterial({ vertexColors: true, transparent: true, side: T.DoubleSide, forceSinglePass: true });
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, u);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 mid,way;attribute vec4 arm;attribute vec3 road;uniform float slim,big,ppu,mapped;')
      .replace(
        '#include <begin_vertex>',
        `float w=max(road.x,road.y/max(ppu,1.));
         vec2 at=mid+way*(arm.x*slim+arm.z*w)+vec2(-way.y,way.x)*(arm.y*slim+arm.w*w);
         vec3 transformed=vec3(at.x,${BED.toFixed(3)}+position.y*big*max(.03,1.-smoothstep(.5,.9,slim)),at.y);
         if(road.z>.5&&slim>.3)transformed=vec3(mid.x,-1.,mid.y);`,
      );
    /* a face seen from behind is not lit from below */
    s.fragmentShader = s.fragmentShader.replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal=normalize(vNormal);');
  };
  m.customProgramCacheKey = () => 'bridge';
  return {
    material: m,
    set(slim, big, ppu, mapped) {
      u.slim.value = slim;
      u.big.value = big;
      u.ppu.value = Math.max(PICTURE, ppu);
      u.mapped.value = mapped;
    },
  };
}
