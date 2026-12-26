/* Where a street or a path meets the railway and which is on top (data/rail-crossings.json, from OpenStreetMap's bridges,
   made by scripts/build-rail-crossings.js): the road's bridge over the line, the line's over the road, the footbridge and
   the level crossing.

   The road on a deck is painted by the land's own material, from the very place of the painting that lies under it, so it is
   the road: as wide, the same colour by day and night, with its edges and its middle line. The walls are one shape for all of a
   town. Both are placed here, again whenever the line or the trains are drawn larger or smaller */
import * as T from 'three';
import ROWS from '../data/rail-crossings.json';
import { BED, GH, GW, PAD } from './constants.js';
import { clamp, smooth } from './util.js';
import { PICTURE, wide } from './stature.js';

/* half the width of the line's bed and how long a ramp is, at a line's full width; how high the crown of a road's deck is for
   a train of full size, and how thick: a train is 1.66 high with its wheels and roof (carriages.js) */
const HALF = 1.6,
  RAMP = 4.2,
  HIGH = 1.94,
  THICK = 0.14;
const BRICK = '#9d6248',
  SHADED = '#7d4d3a',
  STONE = '#d9ccae',
  BANK = '#a9bd78',
  IRON = '#4d6355',
  DARK = '#2a241f';

export const CROSSINGS = ROWS.map(([town, how, kind, x, y, dx, dy, slant, name]) => ({ town, how, kind, x, y, dx, dy, slant, name }));

/* how much of its height a bridge has: from the view of a town out to all of the forest it sinks into the painted road
   (`mapped`, 0 to 1, stature.js). Footbridges and those of service lanes are there from close to only */
const raised = (c, slim, mapped) => (1 - smooth(0, 0.8, mapped)) * (c.kind >= 5 ? 1 - smooth(0.25, 0.42, slim) : 1);
/* a road's hump, `a` along it from its middle: `span` is half of what goes over the line, `end` where the ramps meet the ground */
function hump(a, span, end, high) {
  const u = Math.abs(a);
  if (u <= span) return high * (1 - 0.07 * (u / span) ** 2);
  const s = clamp((end - u) / (end - span), 0, 1);
  return high * 0.93 * s * s * (3 - 2 * s);
}

/* How high a bus at [x, y] stands on a road's bridge (0 off it), or null while it is under the line's: with the line as
   wide as `slim`, a train as large as `big` and so much of it drawn as a map */
export function overBridge(list, x, y, slim, big, mapped) {
  for (const c of list) {
    if (c.kind === 6 || (c.how !== 'over' && c.how !== 'under')) continue;
    const a = (x - c.x) * c.dx + (y - c.y) * c.dy,
      b = Math.abs((y - c.y) * c.dx - (x - c.x) * c.dy);
    if (b > 0.2 + 0.4 * slim) continue;
    const span = HALF * c.slant * slim;
    if (c.how === 'under') {
      if (Math.abs(a) < span) return null;
    } else if (Math.abs(a) < span + RAMP * slim) return hump(a, span, span + RAMP * slim, HIGH * big * raised(c, slim, mapped));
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

/* the shape of one town's, or null with none: `top` the road on its decks, `walls` all the rest, and `place` for how large the
   line and the trains are now */
export function bridgeShape(W, list) {
  const mine = list.flatMap((c) => {
    if (!['over', 'under', 'foot', 'level'].includes(c.how)) return [];
    const line = lineBy(W, c.x, c.y);
    return c.how === 'under' && line.high ? [] : [{ c, dir: c.how === 'under' ? line.dir : [c.dx, c.dy] }];
  });
  if (!mine.length) return null;
  const top = new T.BufferGeometry(),
    walls = new T.BufferGeometry();
  const colour = new T.Color();
  let was = '';
  function place(slim, big, ppu, mapped) {
    const key = [slim, big, ppu, mapped].map((v) => v.toPrecision(3)).join();
    if (key === was) return;
    was = key;
    const deck = { position: [], normal: [], uv: [], rim: [], beside: [] };
    const v = { position: [], normal: [], color: [] };
    for (const { c, dir } of mine) {
      /* a point `a` along the way it lies and `q` across it */
      const at = (a, q) => [c.x + dir[0] * a - dir[1] * q, c.y + dir[1] * a + dir[0] * q];
      /* four corners, each [a, q, height] */
      const quad = (p, rgb, alpha = 1, lit = 1) => {
        const alphas = Array.isArray(alpha) ? alpha : [alpha, alpha, alpha, alpha];
        colour.set(rgb).multiplyScalar(lit);
        for (const i of [0, 1, 2, 0, 2, 3]) {
          const [a, q, h] = p[i];
          const [x, z] = at(a, q);
          v.position.push(x, h, z);
          v.normal.push(0, 1, 0);
          v.color.push(colour.r, colour.g, colour.b, alphas[i]);
        }
      };
      /* the painted road from a0 to a1, as high as `h` says, `half` to each side */
      const road = (a0, a1, half, h) => {
        for (const [a, q] of [[a0, -half], [a0, half], [a1, half], [a0, -half], [a1, half], [a1, -half]]) {
          const [x, z] = at(a, q);
          const slope = (h(a + 0.02) - h(a - 0.02)) / 0.04;
          const n = 1 / Math.hypot(slope, 1);
          deck.position.push(x, h(a), z);
          deck.normal.push(-slope * dir[0] * n, n, -slope * dir[1] * n);
          deck.uv.push((x - PAD[0]) / GW, 1 - (z - PAD[1]) / GH);
          deck.rim.push(0, 0);
          deck.beside.push(-1, -1);
        }
      };
      const span = HALF * c.slant * slim;
      /* as the road is painted (streets.js): its width and its edge */
      const half = (wide(Math.min(c.kind, 5), Math.max(PICTURE, ppu)) + Math.max(0.018, 1.1 / Math.max(PICTURE, ppu))) / 2;
      const up = raised(c, slim, mapped);
      if (c.how === 'level') {
        road(-span, span, half, () => 0.1);
      } else if (c.how === 'under') {
        /* the line carries on over the road: a low brick wall with a stone top to each side of it, and the dark way through */
        const reach = half * c.slant + 0.5 * slim,
          tall = 0.5 * slim * up;
        if (tall < 0.01) continue;
        for (const s of [-1, 1]) {
          const q = s * HALF * 0.98 * slim,
            out = q + s * 0.02 * slim,
            mouth = Math.max(half, 0.45 * slim);
          /* `a` runs along the line here and `q` across it */
          quad([[-0.9 * mouth, q, 0.1], [0.9 * mouth, q, 0.1], [0.9 * mouth, q + s * 0.9 * slim, 0.005], [-0.9 * mouth, q + s * 0.9 * slim, 0.005]], '#000000', [0.4, 0.4, 0, 0]);
          quad([[-reach, q, 0], [reach, q, 0], [reach, q, tall], [-reach, q, tall]], BRICK, 1, s > 0 ? 0.95 : 0.75);
          quad([[-reach, q - s * 0.2 * slim, tall], [reach, q - s * 0.2 * slim, tall], [reach, q + s * 0.05 * slim, tall], [-reach, q + s * 0.05 * slim, tall]], STONE);
          const arc = Array.from({ length: 9 }, (_, i) => [mouth * Math.cos((i / 8) * Math.PI), tall * 0.82 * Math.sqrt(Math.sin((i / 8) * Math.PI))]);
          for (let i = 0; i < 8; i++) {
            const [[a0, h0], [a1, h1]] = [arc[i], arc[i + 1]];
            quad([[a0, out, 0], [a1, out, 0], [a1, out, h1], [a0, out, h0]], DARK);
            quad([[a0, out, h0], [a1, out, h1], [a1 * 1.12, out, h1 + tall * 0.11], [a0 * 1.12, out, h0 + tall * 0.11]], STONE);
          }
          for (const e of [-1, 1]) quad([[e * reach, q - s * 0.2 * slim, 0], [e * reach, q, 0], [e * reach, q, tall], [e * reach, q - s * 0.2 * slim, tall]], SHADED);
        }
      } else if (c.how === 'foot') {
        /* a thin painted footbridge: its deck, its stairs, a rail to each side */
        const g = 1 - smooth(0.25, 0.42, slim);
        if (g < 0.02 || up < 0.02) continue;
        const h = (BED + HIGH * big) * up,
          w = 0.2 * slim * g,
          run = span + 2 * slim;
        const way = [[-run, 0], [-span, h], [0, h], [span, h], [run, 0]];
        quad([[-span, -w, 0.1], [span, -w, 0.1], [span, w * 1.6, 0.1], [-span, w * 1.6, 0.1]], '#000000', 0.14);
        for (let i = 0; i < 4; i++) {
          const [[a0, h0], [a1, h1]] = [way[i], way[i + 1]];
          quad([[a0, -w, h0], [a1, -w, h1], [a1, w, h1], [a0, w, h0]], '#a9aca2');
          for (const q of [-w, w]) {
            quad([[a0, q, h0 - 0.07 * big], [a1, q, h1 - 0.07 * big], [a1, q, h1], [a0, q, h0]], IRON);
            quad([[a0, q, h0 + 0.24 * big], [a1, q, h1 + 0.24 * big], [a1, q, h1 + 0.29 * big], [a0, q, h0 + 0.29 * big]], IRON);
          }
        }
        for (const a of [-span * 2, -span, 0, span, span * 2]) {
          const on = Math.abs(a) <= span ? h : (h * (run - Math.abs(a))) / (run - span);
          for (const q of [-w, w]) {
            quad([[a - 0.03 * slim, q, on], [a + 0.03 * slim, q, on], [a + 0.03 * slim, q, on + 0.27 * big], [a - 0.03 * slim, q, on + 0.27 * big]], IRON);
            /* the two legs that it stands on */
            if (Math.abs(a) === span) quad([[a - 0.06 * slim, q, 0], [a + 0.06 * slim, q, 0], [a + 0.06 * slim, q, h], [a - 0.06 * slim, q, h]], IRON);
          }
        }
      } else {
        const high = (BED + HIGH * big) * up,
          end = span + RAMP * slim,
          thick = THICK * big * up,
          wall = 0.13 * big * up,
          t = 0.14 * slim;
        const h = (a) => hump(a, span, end, high) + 0.004;
        /* the underside: an arch from one abutment to the other */
        const low = (a) => Math.max(0, h(a) - thick - 0.4 * high * (Math.abs(a) / span) ** 4);
        const ramp = (from, to, n) => Array.from({ length: n }, (_, i) => from + ((to - from) * i) / n);
        const along = [...ramp(-end, -span, 7), ...ramp(-span, span, 10), ...ramp(span, end, 7), end];
        /* its shadow on the track, soft to every side */
        for (const [q0, q1, a0, a1] of [[-half, half * 0.3, 0, 0.32], [half * 0.3, half + 0.5 * big, 0.32, 0.32], [half + 0.5 * big, half + 1.2 * big, 0.32, 0]])
          quad([[-span * 0.85, q0, 0.1], [span * 0.85, q0, 0.1], [span * 0.85, q1, 0.1], [-span * 0.85, q1, 0.1]], '#000000', [a0 * up, a0 * up, a1 * up, a1 * up]);
        for (let i = 1; i < along.length; i++) {
          const [a0, a1] = [along[i - 1], along[i]];
          road(a0, a1, half, h);
          if (high < 0.02) continue;
          const over = Math.abs(a0 + a1) / 2 < span;
          /* the wall dies away down the ramps */
          const rail = (a) => wall * clamp((end - Math.abs(a)) / ((end - span) * 0.6), 0, 1);
          for (const s of [-1, 1]) {
            const [q, o] = [s * half, s * (half + t)];
            const foot = (a) => (over ? low(a) : Math.max(0, h(a) - thick));
            const lit = s > 0 ? 1 : 0.8;
            quad([[a0, o, foot(a0)], [a1, o, foot(a1)], [a1, o, h(a1) + rail(a1)], [a0, o, h(a0) + rail(a0)]], BRICK, 1, lit);
            quad([[a0, q, h(a0)], [a1, q, h(a1)], [a1, q, h(a1) + rail(a1)], [a0, q, h(a0) + rail(a0)]], BRICK, 1, lit * 0.9);
            quad([[a0, q, h(a0) + rail(a0)], [a1, q, h(a1) + rail(a1)], [a1, o, h(a1) + rail(a1)], [a0, o, h(a0) + rail(a0)]], STONE);
            if (over) quad([[a0, o, low(a0)], [a1, o, low(a1)], [a1, o, low(a1) + 0.05 * big * up], [a0, o, low(a0) + 0.05 * big * up]], STONE, 1, lit);
            /* a grassy bank under each ramp */
            else quad([[a0, o, foot(a0)], [a1, o, foot(a1)], [a1, o + s * foot(a1) * 0.4, 0], [a0, o + s * foot(a0) * 0.4, 0]], BANK, [1, 1, 0.3, 0.3], lit);
          }
        }
        if (high >= 0.02)
          for (const e of [-1, 1]) {
            const a = e * span;
            quad([[a, -half - t, 0], [a, half + t, 0], [a, half + t, low(a)], [a, -half - t, low(a)]], SHADED);
            for (const s of [-1, 1]) {
              const o = s * (half + t),
                under = Math.max(0, h(a) - thick);
              quad([[a, o, 0], [a, o + s * under * 0.4, 0], [a, o, under], [a, o, under]], BRICK, 1, 0.85);
            }
          }
      }
    }
    for (const [g, from] of [[top, deck], [walls, v]]) {
      /* one size for all the while: what is not filled is not drawn */
      let count = 0;
      for (const [name, list] of Object.entries(from)) {
        const size = { uv: 2, rim: 2, beside: 2, color: 4 }[name] || 3;
        count = list.length / size;
        let held = g.attributes[name];
        if (!held || held.array.length < list.length) {
          g.dispose();
          held = new T.BufferAttribute(new Float32Array(list.length * 2), size);
          g.setAttribute(name, held);
        }
        held.array.set(list);
        held.needsUpdate = true;
      }
      g.setDrawRange(0, count);
    }
  }
  place(0.45, 0.45, 20, 0);
  return { top, walls, place };
}

/* the material of the walls: every face is lit as if it looked up, and those that stand are painted darker */
export function bridgeMaterial() {
  const m = new T.MeshLambertMaterial({ vertexColors: true, transparent: true, side: T.DoubleSide, forceSinglePass: true });
  m.onBeforeCompile = (s) => {
    s.fragmentShader = s.fragmentShader.replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal=normalize(vNormal);');
  };
  m.customProgramCacheKey = () => 'bridge';
  return m;
}
