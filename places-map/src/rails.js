/* The railway: ballast, sleepers and rails on the land, and a brick viaduct where a line crosses open ground, or the streets
   of a town. */
import * as T from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { thin } from './clouds.js';
import { smooth } from './util.js';
const PER = 4.8,
  ARCH = 3.4;
/* the last arch of a line that leaves the map stands this far before its end, where its cloud begins */
const HIDDEN = 4.5;
/* a line that runs on arches through a town: how high, how wide each arch, and how long its way up is. From near it is as
   much lower as it is narrower */
const HIGH = 1.7,
  SPAN = 2.1,
  CLIMB = 9;
/* how high a line is `d` along it, over the land it lies on */
export const rise = (r, d) => (r.high ? HIGH * smooth(r.high[0] - CLIMB, r.high[0], d) * (1 - smooth(r.high[1], r.high[1] + CLIMB, d)) : 0);
const cnv = (w, h) => {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
};
/* On a town that stands raised by itself, seen from close to, a line does not stop dead where the land is cut: it thins out over its last bit
   (`near` in the shader below). That is this far, in map units, and `ROOM` is what a point has that is nowhere near such an end */
const MELT = 0.7;
const ROOM = 9;
/* the points of this stretch of line with one more where that begins, and how far each is from the end of the land. A line that begins or ends
   on the land, at its last station, does not do this there */
function melting(s, r) {
  const at = [s.a];
  s.p.forEach((q, i) => i && at.push(at[i - 1] + Math.hypot(q[0] - s.p[i - 1][0], q[1] - s.p[i - 1][1])));
  const p = s.p.slice();
  const [from, to] = [at[0], at[at.length - 1]];
  const [first, last] = [s.a > 0.01, s.b < r.len - 0.01];
  for (const d of [...(first ? [from + MELT] : []), ...(last ? [to - MELT] : [])]) {
    const i = at.findIndex((v) => v > d);
    if (i < 1 || d - at[i - 1] < 0.01 || at[i] - d < 0.01) continue;
    const u = (d - at[i - 1]) / (at[i] - at[i - 1]);
    p.splice(i, 0, [p[i - 1][0] + (p[i][0] - p[i - 1][0]) * u, p[i - 1][1] + (p[i][1] - p[i - 1][1]) * u]);
    at.splice(i, 0, d);
  }
  return { p, at, off: at.map((d) => Math.min(first ? d - from : ROOM, last ? to - d : ROOM)) };
}
/* a strip along the line: u runs across, v along it by distance, so sleepers keep their spacing. `mid` is the middle of
   the line beside each of its points: from near all of it draws in towards that (`slim`), to the width it really has. `up`:
   how high the line is at each */
function strip(p, w, y, from, per, mid = p, up, off) {
  const v = [],
    uv = [],
    m = [],
    ix = [];
  let d = from;
  p.forEach((q, i) => {
    const a = p[Math.max(0, i - 1)],
      b = p[Math.min(p.length - 1, i + 1)],
      l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1,
      nx = ((-(b[1] - a[1]) / l) * w) / 2,
      ny = (((b[0] - a[0]) / l) * w) / 2;
    if (i) d += Math.hypot(q[0] - p[i - 1][0], q[1] - p[i - 1][1]);
    v.push(q[0] + nx, y, q[1] + ny, q[0] - nx, y, q[1] - ny);
    uv.push(0, d / per, 1, d / per);
    m.push(...mid[i], up?.[i] || 0, ...mid[i], up?.[i] || 0);
    if (i) {
      const k = i * 2;
      ix.push(k - 2, k, k - 1, k - 1, k, k + 1);
    }
  });
  return geo(v, uv, ix, m, off);
}
function wall(p, top, bottom, from, mid, up, span = ARCH, off = undefined) {
  const v = [],
    uv = [],
    m = [],
    ix = [];
  let d = from;
  p.forEach((q, i) => {
    if (i) d += Math.hypot(q[0] - p[i - 1][0], q[1] - p[i - 1][1]);
    /* one that is as high as the line is (`up`) has that height only as it is drawn, so it is given one here to be lit by */
    v.push(q[0], up ? 1 : top, q[1], q[0], bottom, q[1]);
    /* on its way up only the top of an arch that is as low as this is there */
    uv.push(d / span, 1, d / span, up ? 1 - Math.max(0.24, up[i] / HIGH) : 0);
    m.push(...mid[i], up?.[i] || 0, ...mid[i], 0);
    if (i) {
      const k = i * 2;
      ix.push(k - 2, k - 1, k, k - 1, k + 1, k);
    }
  });
  const g = geo(v, uv, ix, m, off);
  if (up) for (let i = 0; i < p.length; i++) g.attributes.position.setY(i * 2, top);
  return g;
}
/* `off`: how far each point of the line is from where the land is cut, two points of the shape for each */
function geo(v, uv, ix, mid, off) {
  const g = new T.BufferGeometry();
  g.setAttribute('off', new T.Float32BufferAttribute(Array.from({ length: v.length / 3 }, (_, i) => off?.[i >> 1] ?? ROOM), 1));
  g.setAttribute('mid', new T.Float32BufferAttribute(mid, 3));
  g.setAttribute('position', new T.Float32BufferAttribute(v, 3));
  g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
  g.setIndex(ix);
  g.computeVertexNormals();
  return g;
}
/* WIDE units of ground across, PER along: worn grass, stone ballast, eighteen sleepers a track, four steel rails */
const WIDE = 3.4;
function track(rnd, lane) {
  const W = 544,
    H = 768,
    c = cnv(W, H),
    g = c.getContext('2d'),
    X = (u) => (u / WIDE + 0.5) * W;
  const edge = (y, s) => 1.32 + 0.13 * Math.sin((y / H) * Math.PI * 4 + s) + 0.09 * Math.sin((y / H) * Math.PI * 10 + s * 3);
  for (let i = 0; i < 9500; i++) {
    const y = rnd(i, 1) * H,
      side = rnd(i, 2) > 0.5 ? 1 : -1,
      k = Math.pow(rnd(i, 3), 0.72),
      e = edge(y, side),
      u = side * k * (e + 0.22 * rnd(i, 4) * k),
      out = Math.abs(u) / e,
      s = 3.2 + rnd(i, 5) * 5;
    const pal = out > 0.86 ? ['#8c8a63', '#99946b', '#7f8259', '#a59b78'] : ['#a89d8b', '#94897a', '#b9af9c', '#857b6e', '#a08f79'];
    g.globalAlpha = out > 0.95 ? 0.55 : 0.95;
    g.fillStyle = pal[Math.floor(rnd(i, 6) * pal.length)];
    for (const o of [-H, 0, H]) {
      if (y + o < -9 || y + o > H + 9) continue;
      g.beginPath();
      g.ellipse(X(u), y + o, s, s * 0.8, rnd(i, 7) * 3, 0, 7);
      g.fill();
    }
  }
  g.globalAlpha = 1;
  for (const l of [-lane, lane]) {
    const q = g.createLinearGradient(X(l - 0.55), 0, X(l + 0.55), 0);
    q.addColorStop(0, 'rgba(52,42,32,0)');
    q.addColorStop(0.5, 'rgba(52,42,32,.32)');
    q.addColorStop(1, 'rgba(52,42,32,0)');
    g.fillStyle = q;
    g.fillRect(X(l - 0.55), 0, X(l + 0.55) - X(l - 0.55), H);
    const n = 16;
    for (let i = 0; i < n; i++) {
      const y = ((i + 0.5) * H) / n,
        j = (rnd(i, l * 50) - 0.5) * 3,
        w = X(l + 0.43) - X(l - 0.43);
      g.fillStyle = 'rgba(30,22,16,.45)';
      g.fillRect(X(l - 0.43) + 3 + j, y - 7, w, 19);
      g.fillStyle = ['#6d5644', '#5e4a3a', '#7a6350', '#665141'][Math.floor(rnd(i, l * 9) * 4)];
      g.fillRect(X(l - 0.43) + j, y - 9, w, 17);
      g.fillStyle = 'rgba(255,236,205,.18)';
      g.fillRect(X(l - 0.43) + j, y - 9, w, 4);
    }
    for (const r of [-0.25, 0.25]) {
      const x = X(l + r);
      g.fillStyle = 'rgba(24,18,14,.6)';
      g.fillRect(x - 3, 0, 13, H);
      g.fillStyle = '#6b4a36';
      g.fillRect(x - 5, 0, 10, H);
      g.fillStyle = '#dfe4e8';
      g.fillRect(x - 3.5, 0, 6, H);
      g.fillStyle = '#fff';
      g.fillRect(x - 3, 0, 2, H);
    }
  }
  return c;
}
/* one arch of a brick viaduct, open underneath. `shut`: one in a town, which is small: it is dark inside instead, so that it
   is still an arch from far off */
function arch(rnd, shut) {
  const S = 340,
    H = 512,
    fine = shut ? 0.5 : 1,
    c = cnv(S * fine, H * fine),
    g = c.getContext('2d');
  g.scale(fine, fine);
  g.fillStyle = '#8d5a40';
  g.fillRect(0, 0, S, H);
  for (let r = 0; r < 46; r++)
    for (let k = -1; k < 13; k++) {
      const x = k * 28 + (r % 2) * 14,
        y = r * 11.2;
      g.fillStyle = ['#a86a4a', '#b57553', '#9a5f43', '#a1664b', '#bd8360'][Math.floor(rnd(k + r * 13, r) * 5)];
      g.fillRect(x + 1, y + 1, 26, 9.4);
    }
  g.fillStyle = '#d9c8a8';
  g.fillRect(0, 0, S, 22);
  g.fillStyle = 'rgba(60,35,20,.4)';
  g.fillRect(0, 22, S, 6);
  g.fillStyle = '#c9b594';
  g.fillRect(0, 74, S, 13);
  g.fillStyle = 'rgba(60,35,20,.35)';
  g.fillRect(0, 87, S, 5);
  const hole = (m) => {
    g.beginPath();
    g.moveTo(44 - m, H);
    g.lineTo(44 - m, 232);
    g.arc(S / 2, 232, S / 2 - 44 + m, Math.PI, 0);
    g.lineTo(S - 44 + m, H);
    g.closePath();
  };
  hole(16);
  g.fillStyle = '#d2bd99';
  g.fill();
  hole(12);
  g.strokeStyle = 'rgba(90,55,35,.4)';
  g.lineWidth = 2;
  for (let i = 0; i <= 16; i++) {
    const a = Math.PI + (i / 16) * Math.PI,
      R = S / 2 - 44;
    g.beginPath();
    g.moveTo(S / 2 + Math.cos(a) * R, 232 + Math.sin(a) * R);
    g.lineTo(S / 2 + Math.cos(a) * (R + 16), 232 + Math.sin(a) * (R + 16));
    g.stroke();
  }
  hole(0);
  if (shut) {
    const inside = g.createLinearGradient(0, 74, 0, H);
    inside.addColorStop(0, '#3d2c24');
    inside.addColorStop(1, '#6b5543');
    g.fillStyle = inside;
  } else g.globalCompositeOperation = 'destination-out';
  g.fill();
  return c;
}
/* a plain-coloured piece: these are all joined into one shape for each town, so they cost one draw between them. `mid`: the
   point that it draws in to, if it is not a strip, and `up` how high the line is there: what is over the ground goes up by it */
function plain(g, colour, mid, up = 0) {
  if (mid) {
    const { position } = g.attributes;
    g.setAttribute('mid', new T.Float32BufferAttribute(Array.from({ length: position.count }, (_, i) => [mid[0], mid[1], position.getY(i) > 0 ? up : 0]).flat(), 3));
    g.setAttribute('off', new T.Float32BufferAttribute(new Float32Array(position.count).fill(ROOM), 1));
  }
  g = g.index ? g.toNonIndexed() : g;
  g.deleteAttribute('uv');
  const c = new T.Color(colour);
  const n = g.attributes.position.count;
  const a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) a.set([c.r, c.g, c.b], i * 3);
  g.setAttribute('color', new T.BufferAttribute(a, 3));
  return g;
}
export async function railway({ W, groups, links, shift, depth, aniso, rnd, lane, turn }) {
  /* `down`: whether its picture is repeated up and down as well as along */
  const tex = (c, down = true) => {
    const t = new T.CanvasTexture(c);
    t.colorSpace = T.SRGBColorSpace;
    t.anisotropy = aniso;
    t.wrapS = T.RepeatWrapping;
    if (down) t.wrapT = T.RepeatWrapping;
    return t;
  };
  const slim = { value: 1 };
  /* how much of it is drawn as on a map, from far off (stature.js) */
  const mapped = { value: 0 };
  /* how near a town is that is raised by itself, 0 to 1 */
  const near = { value: 0 };
  /* `along`: which way its picture is repeated along the line */
  const L = ({ along, ebbs, ...o }) => {
    const m = new T.MeshLambertMaterial({ side: T.DoubleSide, ...o });
    /* `ebbs`: it goes out of sight on its way into the cloud at the end of its line */
    const before = (s) => {
      Object.assign(s.uniforms, { slim, mapped, near });
      s.vertexShader = s.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec3 mid;attribute float off;uniform float slim,near;varying float melt;')
        .replace('#include <begin_vertex>', `vec3 transformed=position;transformed.xz=mix(mid.xy,position.xz,slim);${o.vertexColors ? 'if(position.y>0.&&position.y<.4)transformed.y*=slim;' : ''}transformed.y+=mid.z*slim;melt=mix(1.,smoothstep(.06,${MELT},off),near);`)
        /* more sleepers, and arches, as they get smaller, twice as many at a time so that they do not creep along the line */
        .replace('#include <uv_vertex>', `#include <uv_vertex>${along ? `\nvMapUv.${along}*=exp2(floor(.5-log2(slim)));` : ''}`);
      /* From far off a sleeper is less than a pixel. There it is drawn as a map would: one calm line of warm grey with a darker edge, a hint of
         sleepers across it, fewer and larger than they are, and a pale line for each track. The same line up to the edge, so that it is a
         railway and no road */
      s.fragmentShader = s.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying float melt;')
        .replace('#include <alphatest_fragment>', '#include <alphatest_fragment>\nif(melt<.02)discard;diffuseColor.a*=melt;');
      if (along === 'y')
        s.fragmentShader = s.fragmentShader
          .replace('#include <common>', '#include <common>\nuniform float slim,mapped;')
          .replace('#include <map_fragment>', `#include <map_fragment>
            if(mapped>0.){
              float u=abs(vMapUv.x-.5)*${WIDE.toFixed(1)},v=vMapUv.y/exp2(floor(.5-log2(slim)))*5.;vec2 fw=vec2(fwidth(u),fwidth(v));
              float tie=smoothstep(.24+fw.y*.6,.24-fw.y*.6,abs(fract(v)-.5))*smoothstep(1.02+fw.x*.6,1.02-fw.x*.6,u);
              vec3 c=mix(vec3(.36,.315,.25),vec3(.21,.172,.13),max(tie*.42,.62*smoothstep(1.12-fw.x*.5,1.12+fw.x*.5,u)));
              c=mix(c,vec3(.6,.58,.52),.42*smoothstep(.1+fw.x*.6,.1-fw.x*.6,abs(u-${lane.toFixed(2)})));
              diffuseColor.rgb=mix(diffuseColor.rgb,c,.94*mapped);}`);
    };
    m.customProgramCacheKey = () => `line,${along},${!!ebbs},${!!o.vertexColors}`;
    if (ebbs) return thin(m, W, 'mid.xy', before);
    m.onBeforeCompile = before;
    return m;
  };
  const ties = track(rnd, lane);
  await turn();
  const [bed, brick, dim] = [tex(ties), tex(arch(rnd), false), tex(arch(rnd, true), false)];
  const kindsOf = (ebbs) => ({
    track: L({
      ebbs,
      map: bed,
      along: 'y',
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    }),
    arch: L({ ebbs, map: brick, alphaTest: 0.5 }),
    shut: L({ ebbs, map: dim, along: 'x', transparent: true }),
    plain: L({ ebbs, vertexColors: true, transparent: true }),
  });
  /* on the towns, and between and beyond them, where a line can go into a cloud */
  const M = kindsOf(false);
  const beyond = kindsOf(true);
  await turn();
  const pieces = [];
  /* those where a line goes on past the last of the land, into its cloud */
  const ends = [];
  const done = new Set();
  /* how far along the line each point of one of its stretches is */
  const along = (s) => {
    let d = s.a;
    return s.p.map((q, i) => (i ? (d += Math.hypot(q[0] - s.p[i - 1][0], q[1] - s.p[i - 1][1])) : d));
  };
  /* the stretches of line on this town, or with no town the ones that cross the country between them */
  async function lines(town, all) {
    for (const r of W.routes)
      for (const s of r.runs) {
        const end = !s.t && ((r.startOpen && s.a <= 0.01) || (r.trains && s.b >= r.len - 0.01));
        const put = (kind, g) => all(kind, g, end);
        if (s.t !== town || s.p.length < 2 || (!r.trains && s.t && s.b - s.a < 3.5)) continue;
        const key = [s.p[0], s.p[s.p.length - 1]]
          .flat()
          .map((v) => v.toFixed(0))
          .join();
        if (done.has(key)) continue;
        done.add(key);
        const w = 1.5;
        const { p: line, at, off } = town ? melting(s, r) : { p: s.p, at: along(s) };
        const up = r.high && at.map((d) => rise(r, d));
        put('track', strip(line, WIDE, 0.09, s.a, PER, line, up, off));
        /* on arches through a town, for as far as it is over the ground: the brick of both its sides, a stone edge to each,
           and a dark floor under the track */
        const [first, last] = up ? [up.findIndex((v) => v > 0.02), up.findLastIndex((v) => v > 0.02)] : [-1, -1];
        if (last > first) {
          const cut = (list) => list.slice(Math.max(0, first - 1), last + 2);
          const from = at[Math.max(0, first - 1)];
          const [mid, high, thin1] = [cut(line), cut(up), off && cut(off)];
          for (const sd of [-w, w]) {
            const p = cut(shift(line, sd));
            put('shut', wall(p, 0, 0, from, mid, high.map((v) => v + 0.24), SPAN, thin1));
            put('plain', plain(strip(p, 0.26, 0.25, from, PER, mid, high, thin1), '#dccdae'));
          }
          put('plain', plain(strip(mid, w * 2, 0.02, from, PER, mid, high, thin1), '#a89d8b'));
        }
        if (s.t || s.b - s.a <= 1.2) continue;
        put('plain', plain(strip(s.p, w * 2, 0.0, s.a, PER), '#a89d8b'));
        /* its arches, from one pier to another */
        const from = r.startOpen ? Math.ceil(HIDDEN / ARCH) * ARCH : 0;
        const to = r.trains ? Math.floor((r.len - HIDDEN) / ARCH) * ARCH : r.len;
        const shown = (list) => list.filter((_, i) => at[i] > from - 0.3 && at[i] < to + 0.3);
        const mid = shown(s.p);
        for (const sd of [-w, w]) {
          const p = shift(s.p, sd);
          if (mid.length > 1) put('arch', wall(shown(p), 0.42, -depth, shown(at)[0], mid));
          put('plain', plain(strip(p, 0.26, 0.43, s.a, PER, s.p), '#dccdae'));
        }
        for (let d = Math.ceil(Math.max(s.a, from) / ARCH) * ARCH; d < Math.min(s.b, to + 0.1); d += ARCH) {
          const a = W.where(r, d),
            b = W.where(r, d + 0.2);
          const g = new T.BoxGeometry(w * 2 - 0.06, depth - 0.2, 0.72);
          g.rotateY(Math.atan2(b[0] - a[0], b[1] - a[1]));
          g.translate(a[0], -depth / 2 - 0.2, a[1]);
          put('plain', plain(g, '#8a583f', a));
        }
        await turn();
      }
  }
  /* short platforms either side of each of its stations, following the bend of the line */
  function platforms(t, put) {
    const seen = [];
    for (const r of W.routes)
      for (const at of r.stops) {
        const c = W.where(r, at);
        if (W.townOf(c) !== t || seen.some((q) => Math.hypot(q[0] - c[0], q[1] - c[1]) < 2.5)) continue;
        seen.push(c);
        const up = rise(r, at);
        for (const sd of [-1, 1])
          for (let k = -4; k <= 4; k++) {
            const a = W.where(r, at + k * 0.62 - 0.31),
              b = W.where(r, at + k * 0.62 + 0.31),
              l = Math.hypot(b[0] - a[0], b[1] - a[1]);
            if (l < 0.2) continue;
            const nx = (-(b[1] - a[1]) / l) * sd,
              ny = ((b[0] - a[0]) / l) * sd,
              yaw = Math.atan2(b[0] - a[0], b[1] - a[1]);
            if (W.townOf([a[0] + nx * 2.7, a[1] + ny * 2.7]) !== t) continue;
            for (const [w, h, o, col] of [
              [0.62, 0.3, 1.72, '#b9b3a6'],
              [0.09, 0.32, 1.44, '#fbf6e6'],
              /* the brick that a platform beside a high line stands on */
              ...(up ? [[0.5, 0.2, 1.74, '#9a5f43']] : []),
            ]) {
              const g = new T.BoxGeometry(w, h, 0.68);
              g.rotateY(yaw);
              g.translate((a[0] + b[0]) / 2 + nx * o, h / 2 + (up && w !== 0.5 ? 0.02 : 0), (a[1] + b[1]) / 2 + ny * o);
              put('plain', plain(g, col, c, up));
            }
          }
      }
  }
  return {
    textures: [bed, brick, dim],
    /* one town's railway, or with no town the viaducts between them */
    async lay(town) {
      const kinds = {};
      const put = (kind, g, end) => (kinds[`${kind}${end ? ' end' : ''}`] ||= []).push(g);
      await lines(town, put);
      if (town) platforms(town, put);
      await turn();
      for (const [name, list] of Object.entries(kinds)) {
        const [kind, end] = name.split(' ');
        const q = new T.Mesh(mergeGeometries(list), (town ? M : beyond)[kind]);
        if (end) ends.push(q);
        for (const g of list) g.dispose();
        q.receiveShadow = true;
        q.castShadow = kind !== 'track';
        if (kind === 'track') q.renderOrder = 1;
        q.visible = false;
        (town ? groups[town.i] : links).add(q);
        pieces.push(q);
        await turn();
      }
    },
    fade(v) {
      M.track.opacity = beyond.track.opacity = v;
    },
    /* how high the ends of the lines are against the rest */
    tips(y) {
      for (const q of ends) q.position.y = y;
    },
    /* the share of its full width that it has, seen from here, and how much of it is drawn as on a map */
    narrow(v, afar) {
      slim.value = v;
      mapped.value = afar;
    },
    /* how near a raised town is seen from: its lines thin out where the land is cut */
    melt(v) {
      near.value = v;
    },
    show(on) {
      for (const q of pieces) q.visible = on;
    },
  };
}
