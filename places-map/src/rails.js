/* The railway: ballast, sleepers and rails on the land, and a brick viaduct where a line crosses open ground, or the streets
   of a town. */
import * as T from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { CROSSINGS, bridgeMaterial, bridgeShape, onDeck, overBridge, posted, sinking, trainsUnder } from './bridges.js';
import { MOUTH, deepAt, halfAt } from './cutting.js';
import { crossover, laneAt, lineOf, thin } from './ends.js';
import { TALL, bend, ends as platformEnds, geometry, sheet, sites } from './platforms.js';
import { outAt, yards } from './sidings.js';
import { fine, smooth } from './util.js';
const PER = 4.8,
  ARCH = 3.4;
/* a line that runs on arches through a town: how high, how wide each arch, and how long its way up is. From near it is as
   much lower as it is narrower */
const HIGH = 1.7,
  SPAN = 2.1,
  CLIMB = 9;
/* Where a line passes under it (`r.over`, cutting.js): how much higher it is there, how far each way it is so and by where it is down
   again, half the width of the opening, and how deep the iron girder is over that */
const LIFT = 0.75,
  LEVELLY = 2,
  DOWN = 7,
  OPENING = 1.6,
  GIRDER = 0.22;
/* how high its underside is over a line that passes there, with the line as wide as `slim` */
export const headroom = (slim) => (HIGH + LIFT - GIRDER) * slim;
/* The stretches from `from` to `to` along a line that are not in an opening: each is how far along its points are, those of `d` and where the openings begin and end */
export function unbroken(d, over) {
  const edges = over.flatMap((o) => [o - OPENING, o + OPENING]).filter((v) => v > d[0] && v < d[d.length - 1]);
  const pieces = [];
  let piece = [];
  for (const v of [...d, ...edges].sort((a, b) => a - b)) {
    if (!over.some((o) => Math.abs(v - o) < OPENING - 1e-6)) piece.push(v);
    else if (piece.length) pieces.push(piece.splice(0));
  }
  pieces.push(piece);
  return pieces.filter((p) => p.length > 1);
}
/* how high a line is `d` along it, over the land it lies on */
const raisedBy = (r, d) => (r.over || []).reduce((most, o) => Math.max(most, LIFT * (1 - smooth(LEVELLY, DOWN, Math.abs(d - o)))), 0);
export const rise = (r, d) => (r.high ? HIGH * smooth(r.high[0] - CLIMB, r.high[0], d) * (1 - smooth(r.high[1], r.high[1] + CLIMB, d)) + raisedBy(r, d) : 0) - (r.cut?.(d) || 0);
/* the same as it is drawn: all of it as much narrower as the line is, and a cutting closes as the view gets like a map (`flat` 0) */
export const lifted = (r, d, slim, flat = 1) => {
  const v = rise(r, d);
  return v * slim * (v < 0 ? flat : 1);
};
/* a change in size smaller than this share is not seen, so no bridge is shaped again for it while the view is moving */
const SEEN = 0.015;
/* Are the sizes `now` (line, train, pixels a unit, how much a map) other than those `built` for? `much`: by more than what
   is seen; with 0, at all */
export const resized = (now, built, much) => !built.length || now.some((v, i) => Math.abs(v - built[i]) > much * (i < 3 ? built[i] : 1));
// Visible town crossings need re-shaping even when the town itself fails the coarse sight test.
export const bridgeInSight = (town, crossings, sees, crossingSeen) => sees(town) || crossings.some((c) => !c.none && crossingSeen(town, c.x, c.y));
const cnv = (w, h) => {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
};
/* a strip along the line: u runs across, v along it by distance, so sleepers keep their spacing. `mid` is the middle of
   the line beside each of its points: from near all of it draws in towards that (`slim`), to the width it really has. `up`:
   how high the line is at each */
function strip(p, w, y, from, per, mid = p, up) {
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
  return geo(v, uv, ix, m);
}
function wall(p, top, bottom, from, mid, up, span = ARCH) {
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
  const g = geo(v, uv, ix, m);
  if (up) for (let i = 0; i < p.length; i++) g.attributes.position.setY(i * 2, top);
  return g;
}
function geo(v, uv, ix, mid) {
  const g = new T.BufferGeometry();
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
/* the crossover `x` of the line `r` (`crossover`, ends.js): one track of the painted pair, from one of its places to the other */
function turnout(W, r, x, lane) {
  const mid = [],
    p = [];
  for (let i = 0; i <= 32; i++) {
    const d = x.from + ((x.to - x.from) * i) / 32;
    const [a, q, b] = [W.where(r, d - 0.35), W.where(r, d), W.where(r, d + 0.35)];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const out = laneAt(x, d) * lane;
    mid.push(q);
    p.push([q[0] + ((b[1] - a[1]) / l) * out, q[1] - ((b[0] - a[0]) / l) * out]);
  }
  const wide = 0.96;
  const g = strip(p, wide, 0.095, x.from, PER, mid);
  /* of the picture, only the width round one of its tracks */
  const { uv } = g.attributes;
  for (let i = 0; i < uv.count; i++) uv.setX(i, 0.5 + (lane + (uv.getX(i) - 0.5) * wide) / WIDE);
  return g;
}
/* one track of a yard (sidings.js), laid as a crossover is, but narrower, and `lane` of the painted picture's two cropped out of it; and
   the buffers at its end */
function road(W, r, side, way, lane, [from, to]) {
  const mid = [],
    p = [];
  const n = Math.ceil(Math.abs(to - from) / 0.4);
  for (let i = 0; i <= n; i++) {
    const d = from + ((to - from) * i) / n;
    const [a, q, b] = [W.where(r, d - 0.35), W.where(r, d), W.where(r, d + 0.35)];
    const l = (Math.hypot(b[0] - a[0], b[1] - a[1]) || 1) * side;
    const out = outAt(way, d);
    mid.push(q);
    p.push([q[0] + ((b[1] - a[1]) / l) * out, q[1] - ((b[0] - a[0]) / l) * out]);
  }
  const wide = 0.72;
  const g = strip(p, wide, 0.085, from, PER, mid);
  const { uv } = g.attributes;
  for (let i = 0; i < uv.count; i++) uv.setX(i, 0.5 + (lane + (uv.getX(i) - 0.5) * wide) / WIDE);
  const [end, back] = [p[n], p[n - 1]];
  const stop = new T.BoxGeometry(0.6, 0.3, 0.16);
  stop.rotateY(Math.atan2(end[0] - back[0], end[1] - back[1]));
  stop.translate(end[0], 0.15, end[1]);
  return [g, plain(stop, '#8a3a2c', mid[n])];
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
    g.setAttribute('mid', new T.Float32BufferAttribute(Array.from({ length: position.count }, (_, i) => [mid[0], mid[1], up < 0 || position.getY(i) > 0 ? up : 0]).flat(), 3));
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
/* Where a line goes into its tunnel: a wall of brick across the end of its cutting, with a stone top and a dark arch in it, into which
   the track and the trains go. Its heights are those of the cutting, so it is as wide, as deep and as flat as that. `p`: the middle of
   the line there, `[u, v]` the way out of the tunnel */
function portal(p, [u, v]) {
  const half = halfAt(MOUTH) + 0.25,
    open = 1.55,
    spring = -0.75,
    foot = -MOUTH,
    /* a low wall over the ground, no taller: a road goes over the mouth by Leytonstone */
    top = 0.3;
  const arched = (w, low) => {
    const s = new T.Shape();
    s.moveTo(-w, low);
    s.lineTo(-w, spring);
    s.absellipse(0, spring, w, w * 0.45, Math.PI, 0, true);
    s.lineTo(w, low);
    return s;
  };
  const slab = (w, low, high) => new T.Shape([new T.Vector2(-w, low), new T.Vector2(w, low), new T.Vector2(w, high), new T.Vector2(-w, high)]);
  const wall = slab(half, foot, top);
  wall.holes.push(arched(open, foot + 0.001));
  const band = arched(open + 0.24, foot);
  band.holes.push(arched(open, foot + 0.001));
  const coping = slab(half + 0.1, top, top + 0.18);
  const facing = (shape, out) => {
    const g = new T.ShapeGeometry(shape, 8);
    g.translate(0, 0, out);
    return g;
  };
  return [
    [facing(wall, 0), '#9a5f43'],
    [facing(band, 0.02), '#d2bd99'],
    [facing(arched(open, foot), -0.02), '#2b211d'],
    [facing(coping, 0.04), '#dccdae'],
  ].map(([g, colour]) => {
    g.rotateY(Math.atan2(u, v));
    g.translate(p[0], 0, p[1]);
    const at = g.attributes.position;
    /* every height goes by the line's width, as a cutting's does */
    g.setAttribute('mid', new T.Float32BufferAttribute(Array.from({ length: at.count }, (_, i) => [p[0], p[1], at.getY(i)]).flat(), 3));
    for (let i = 0; i < at.count; i++) at.setY(i, 0);
    return plain(g, colour);
  });
}
export async function railway({ W, groups, links, shift, depth, aniso, rnd, lane, turn, art, changed }) {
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
  /* `along`: which way its picture is repeated along the line. `tall`: a platform's shape, all as much lower as it is narrower, and
     standing on the track's strip (0.09), under which it would be from near */
  const L = ({ along, tall, ...o }) => {
    /* `forceSinglePass`: three.js would draw all that can be seen through twice, its back and then its front, and look its shader up again
       for both, in every frame. No two sides of these are ever seen one through the other */
    const m = new T.MeshLambertMaterial({ side: T.DoubleSide, forceSinglePass: true, ...o });
    const narrowed = (s) => {
      Object.assign(s.uniforms, { slim, mapped });
      s.vertexShader = s.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec3 mid;uniform float slim,mapped;')
        .replace('#include <begin_vertex>', `vec3 transformed=position;${tall ? `transformed.y=position.y*max(slim,${TALL})+.092;` : 'transformed.xz=mix(mid.xy,position.xz,slim);' + (o.vertexColors ? 'if(position.y>0.&&position.y<.4)transformed.y*=slim;' : '')}transformed.y+=mid.z*slim*(mid.z<0.?1.-smoothstep(0.,.8,mapped):1.);`)
        /* more sleepers, and arches, as they get smaller, twice as many at a time so that they do not creep along the line */
        .replace('#include <uv_vertex>', `#include <uv_vertex>${along ? `\nvMapUv.${along}*=exp2(floor(.5-log2(slim)));` : ''}`);
    };
    const before = (s) => {
      narrowed(s);
      /* a platform's shape is lit as the ground is from both its sides: three.js would turn its upward normals over on the back ones */
      if (tall) s.fragmentShader = s.fragmentShader.replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal=normalize(vNormal);');
      /* From far off a sleeper is less than a pixel. There it is drawn as a map would: one calm line of warm grey with a darker edge, a hint of
         sleepers across it, fewer and larger than they are, and a pale line for each track. The same line up to the edge, so that it is a
         railway and no road */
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
    m.customProgramCacheKey = () => `line,${along},${!!o.vertexColors},${!!tall}`;
    return thin(m, W, 'mid.xy', before);
  };
  const ties = track(rnd, lane);
  await turn();
  const [bed, brick, dim] = [tex(ties), tex(arch(rnd), false), tex(arch(rnd, true), false)];
  const M = {
    track: L({
      map: bed,
      along: 'y',
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    }),
    arch: L({ map: brick, alphaTest: 0.5 }),
    shut: L({ map: dim, along: 'x' }),
    plain: L({ vertexColors: true }),
  };
  /* a yard's tracks are fainter than the running line, and gone with the whole forest in view */
  M.sidings = L({ map: bed, along: 'y', depthWrite: false, transparent: true, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const FAINT = 0.85;
  let faded = 1;
  /* drawn as the track is, over it */
  M.points = M.track;
  const bridgeWalls = bridgeMaterial();
  const decks = [];
  let seen = [1, 1, 0];
  /* the sizes of the frame before, and those the trains go under the level bridges by */
  const last = [],
    under = [];
  let next = 0,
    drawn = false,
    flat = false;
  /* on a map there are no bridges, only the painted road, so none are drawn or shaped */
  const dress = () => {
    for (const { town, top, walls } of decks) {
      /* a deck wears its town's own painting, once that land is made */
      const turf = town.mesh?.material[0];
      walls.visible = drawn && !flat;
      top.visible = drawn && !flat && !!turf;
      if (turf) worn(top, turf);
    }
  };
  await turn();
  const pieces = [];
  const done = new Set();
  /* how far along the line each point of one of its stretches is */
  const along = (s) => {
    let d = s.a;
    return s.p.map((q, i) => (i ? (d += Math.hypot(q[0] - s.p[i - 1][0], q[1] - s.p[i - 1][1])) : d));
  };
  /* the stretches of line on this town, or with no town the ones that cross the country between them. Past the last of the land there is none */
  async function lines(town, all) {
    for (const r of W.routes)
      for (const s of r.runs) {
        const put = (kind, g) => all(kind, g, r);
        const past = !s.t && ((r.startOpen && s.a <= 0.01) || (r.trains && s.b >= r.len - 0.01));
        if (past || s.t !== town || s.p.length < 2 || (!r.trains && s.t && s.b - s.a < 3.5)) continue;
        const key = [s.p[0], s.p[s.p.length - 1]]
          .flat()
          .map((v) => v.toFixed(0))
          .join();
        if (done.has(key)) continue;
        done.add(key);
        const w = 1.5;
        /* none of it under the ground */
        if (r.under && s.b <= r.under) continue;
        const from0 = Math.max(s.a, r.under || 0);
        const open = from0 > s.a ? [W.where(r, from0), ...s.p.filter((_, i) => along(s)[i] > from0)] : s.p;
        const line = r.dips?.length || r.under || r.over?.length ? fine(open) : open;
        const at = along({ a: from0, p: line });
        const up = (r.high || r.dips?.length || r.under) && at.map((d) => rise(r, d));
        put('track', strip(line, WIDE, 0.09, from0, PER, line, up));
        if (from0 > s.a) {
          const [a, b] = [W.where(r, r.under), W.where(r, r.under + 0.6)];
          const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
          for (const g of portal(a, [(b[0] - a[0]) / l, (b[1] - a[1]) / l])) put('plain', g);
        }
        /* on arches through a town, for as far as it is over the ground: the brick of both its sides, a stone edge to each,
           and a dark floor under the track */
        const [first, last] = up ? [up.findIndex((v) => v > 0.02), up.findLastIndex((v) => v > 0.02)] : [-1, -1];
        if (last > first) {
          const cut = (list) => list.slice(Math.max(0, first - 1), last + 2);
          const from = at[Math.max(0, first - 1)];
          const [mid, high] = [cut(line), cut(up)];
          const far = cut(at),
            over = (r.over || []).filter((o) => o > far[0] - OPENING && o < far[far.length - 1] + OPENING);
          for (const sd of [-w, w]) {
            const p = cut(shift(line, sd));
            /* the brick of its side, broken where a line goes under: an iron girder carries it over that */
            for (const piece of unbroken(far, over)) {
              /* `list` has something for each of `far`: what it has `d` along the line */
              const at = (list, d) => {
                const i = Math.max(1, far.findIndex((v) => v >= d));
                const k = (d - far[i - 1]) / (far[i] - far[i - 1] || 1);
                return [].concat(list[i - 1]).map((v, n) => v + ([].concat(list[i])[n] - v) * k);
              };
              put('shut', wall(piece.map((d) => at(p, d)), 0, 0, piece[0], piece.map((d) => at(mid, d)), piece.map((d) => at(high, d)[0] + 0.24), SPAN));
            }
            put('plain', plain(strip(p, 0.26, 0.25, from, PER, mid, high), '#dccdae'));
          }
          for (const o of over) {
            const spot = (d, sd) => {
              const [a, c] = [W.where(r, d - 0.3), W.where(r, d + 0.3)];
              const q = W.where(r, d),
                l = Math.hypot(c[0] - a[0], c[1] - a[1]) || 1;
              return [q[0] - ((c[1] - a[1]) / l) * sd, q[1] + ((c[0] - a[0]) / l) * sd];
            };
            /* a face of brick or of iron from `a` to `b`, from `low` under the deck (or from the ground) to a little over it */
            const face = (a, b, mids, heights, low, colour) => {
              const g = wall([a, b], 0, 0, 0, mids, heights.map((v) => v + 0.24), SPAN);
              if (low !== null) [1, 3].forEach((i, k) => g.attributes.mid.setZ(i, heights[k] - low));
              put('plain', plain(g, colour));
            };
            const ends = [o - OPENING, o + OPENING];
            for (const d of ends) face(spot(d, -w), spot(d, w), [W.where(r, d), W.where(r, d)], [rise(r, d) - 0.24, rise(r, d) - 0.24], null, '#7d4d3a');
            for (const sd of [-w, w])
              face(spot(ends[0], sd), spot(ends[1], sd), ends.map((d) => W.where(r, d)), ends.map((d) => rise(r, d)), GIRDER, '#4d6355');
          }
          put('plain', plain(strip(mid, w * 2, 0.02, from, PER, mid, high), '#a89d8b'));
        }
        if (s.t || s.b - s.a <= 1.2) continue;
        put('plain', plain(strip(s.p, w * 2, 0.0, s.a, PER), '#a89d8b'));
        /* its arches, from one pier to another */
        for (const sd of [-w, w]) {
          const p = shift(s.p, sd);
          put('arch', wall(p, 0.42, -depth, s.a, s.p));
          put('plain', plain(strip(p, 0.26, 0.43, s.a, PER, s.p), '#dccdae'));
        }
        for (let d = Math.ceil(s.a / ARCH) * ARCH; d < s.b; d += ARCH) {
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
  /* The stations' platforms that are 3D shapes (platforms.js): `mesh` while its town is raised and its picture here, and `boxes`,
     the part of the plain platform that it then stands in place of */
  const shaped = sites(W);
  const stage = (p, on) => {
    if (on && !p.mesh && art.ready(sheet(p.id))) {
      const material = L({ map: art.texture(sheet(p.id)), vertexColors: true, alphaTest: 0.5, tall: true });
      /* laid along its line at the width that is drawn now, and again whenever that changes (platforms.js `bend`) */
      p.slim = slim.value;
      p.mesh = new T.Mesh(bend(geometry(p, rise(p.r, p.s)), p, p.slim), material);
      p.mesh.geometry.setAttribute('line', new T.Float32BufferAttribute(new Float32Array(p.mesh.geometry.attributes.position.count).fill(lineOf(W, p.r)), 1));
      /* the shader moves it: its own bounds say nothing of where */
      p.mesh.frustumCulled = false;
      groups[p.town.i].add(p.mesh);
    } else if (!on && p.mesh) {
      groups[p.town.i].remove(p.mesh);
      p.mesh.geometry.dispose();
      p.mesh.material.dispose();
      p.mesh = null;
    }
    if (p.mesh) p.mesh.visible = drawn && !flat && (p.maxSlim == null || slim.value <= p.maxSlim);
    if (p.boxes) p.boxes.visible = drawn && !(p.mesh && !flat) && (p.maxSlim == null || slim.value <= p.maxSlim);
  };
  /* short platforms either side of each of its stations, following the bend of the line */
  function platforms(t, put) {
    const seen = [];
    for (const r of W.routes)
      for (const at of r.stops) {
        const c = W.where(r, at);
        if (at < r.under || W.townOf(c) !== t || seen.some((q) => Math.hypot(q[0] - c[0], q[1] - c[1]) < 2.5)) continue;
        seen.push(c);
        const up = rise(r, at);
        const own = shaped.filter((p) => p.town === t && Math.hypot(p.at[0] - c[0], p.at[1] - c[1]) < 2.5);
        for (const sd of [-1, 1])
          for (let k = -4; k <= 4; k++) {
            const a = W.where(r, at + k * 0.62 - 0.31),
              b = W.where(r, at + k * 0.62 + 0.31),
              l = Math.hypot(b[0] - a[0], b[1] - a[1]);
            if (l < 0.2) continue;
            const nx = (-(b[1] - a[1]) / l) * sd,
              ny = ((b[0] - a[0]) / l) * sd,
              yaw = Math.atan2(b[0] - a[0], b[1] - a[1]),
              /* a piece that a platform's shape takes the place of: on its side and within its length */
              under = own.find((o) => nx * o.n[0] + ny * o.n[1] > 0 && Math.abs(at + k * 0.62 - o.s) < o.half + 0.31);
            // Measured platform geometry already has its real length and site.
            // Do not duplicate an oversized generic deck around an old stop.
            if (own.some(p=>p.alongScale && nx*p.n[0]+ny*p.n[1]>0)) continue;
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
              if (under) (under.stubs ||= []).push(plain(g, col, c, up));
              else put('plain', plain(g, col, c, up), r);
              if (under) under.stubs.at(-1).setAttribute('line', new T.Float32BufferAttribute(new Float32Array(under.stubs.at(-1).attributes.position.count).fill(lineOf(W, r)), 1));
            }
          }
      }
  }
  /* the land's material, but for the flattening of all that stands on the land's own shape: a deck stands above it */
  const worn = (top, turf) => {
    if (top.userData.turf !== turf) {
      const m = turf.clone();
      m.onBeforeCompile = (s, R) => {
        turf.onBeforeCompile(s, R);
        s.vertexShader = s.vertexShader.replace('transformed.y*=lip.x;', '');
      };
      m.customProgramCacheKey = () => 'deck';
      /* a level crossing's road is hardly above the track, which is itself drawn a little nearer than it lies */
      Object.assign(m, { polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
      top.userData.turf = turf;
      top.material = m;
    }
    /* what changes of the land's as the town comes and goes, or a finer painting of it comes */
    top.material.map = turf.map;
    top.material.color.copy(turf.color);
    top.material.emissive.copy(turf.emissive);
  };
  return {
    textures: [bed, brick, dim],
    /* one town's railway, or with no town the viaducts between them */
    async lay(town) {
      const kinds = {};
      const put = (kind, g, r) => {
        g.setAttribute('line', new T.Float32BufferAttribute(new Float32Array(g.attributes.position.count).fill(lineOf(W, r)), 1));
        (kinds[kind] ||= []).push(g);
      };
      await lines(town, put);
      if (town) platforms(town, put);
      for (const p of shaped)
        if (p.stubs && p.town === town && !p.boxes) {
          p.boxes = new T.Mesh(mergeGeometries(p.stubs), M.plain);
          for (const g of p.stubs) g.dispose();
          p.stubs = null;
          p.boxes.visible = false;
          groups[town.i].add(p.boxes);
        }
      for (const r of W.routes) {
        const x = crossover(r);
        if (x && town && W.townOf(W.where(r, x.from)) === town) put('points', turnout(W, r, x, lane), r);
      }
      /* each town has as much of a yard as lies beside its own stretch of the line */
      for (const { r, side, roads } of yards(W))
        for (const run of r.runs.filter((run) => town && run.t === town))
          for (const way of roads) {
            const [a, b] = [Math.max(run.a, Math.min(way.from, way.to)), Math.min(run.b, Math.max(way.from, way.to))];
            if (b - a < 0.4) continue;
            const [g, stop] = road(W, r, side, way, lane, way.from < way.to ? [a, b] : [b, a]);
            put('sidings', g, r);
            /* its buffers, where this is the end of it */
            if (way.to >= a && way.to <= b) put('plain', stop, r);
            else stop.dispose();
          }
      await turn();
      for (const [kind, list] of Object.entries(kinds)) {
        const q = new T.Mesh(mergeGeometries(list), M[kind]);
        for (const g of list) g.dispose();
        q.receiveShadow = true;
        if (kind === 'track') q.renderOrder = 1;
        if (kind === 'points') q.renderOrder = 1.5;
        q.visible = false;
        (town ? groups[town.i] : links).add(q);
        pieces.push(q);
        await turn();
      }
      const crossings = town ? CROSSINGS.filter((c) => W.townOf([c.x, c.y]) === town) : [];
      const deck = town && bridgeShape(W, crossings, town.cuts);
      if (deck) {
        const walls = new T.Mesh(deck.walls, bridgeWalls);
        /* over the track, which is laid on the land without depth of its own */
        walls.renderOrder = 2;
        /* the road on the decks, painted as the land is */
        const top = new T.Mesh(deck.top);
        top.receiveShadow = true;
        for (const q of [top, walls]) {
          q.frustumCulled = false;
          q.visible = false;
          groups[town.i].add(q);
        }
        decks.push({ town, top, walls, place: deck.place, built: [], crossings });
      }
    },
    /* the level crossing's [x, y, town] while its arms are drawn, or null */
    arms() {
      if (!drawn || flat) return null;
      const c = CROSSINGS.find((c) => c.how === 'level' && !c.none);
      const deck = c && decks.find((d) => d.town === W.townOf([c.x, c.y]));
      return deck && groups[deck.town.i].visible && posted(c, seen[0], seen[2]) >= 0.05 ? [c.x, c.y, deck.town] : null;
    },
    /* how high a bus at [x, y] stands on a bridge, or null under one */
    bus: (x, y) => overBridge(CROSSINGS, x, y, ...seen),
    /* how far one there is on a road that is drawn crossing the line (`onDeck`, bridges.js) */
    deck: (x, y) => onDeck(x, y, seen[0], seen[2]),
    /* a town's bridges over and under the line, as [name, how, x, y, how high its deck is over the track] */
    bridges: (town) =>
      CROSSINGS.filter((c) => !c.none && c.how !== 'unsaid' && c.how !== 'tunnel' && W.townOf([c.x, c.y]) === town).map((c) => [
        c.name,
        c.how,
        c.x,
        c.y,
        overBridge([c], c.x, c.y, ...seen) || 0,
        (c.deep || 0) * W.carve.value,
      ]),
    fade(v) {
      M.track.opacity = bridgeWalls.opacity = faded = v;
    },
    /* the share of its full width that it has, seen from here, and how much of it is drawn as on a map */
    /* A bridge's shape is made again only where it is in view (`sees(town)`), one town a frame: while the view moves, only when
       the sizes have changed by what is seen; once it rests, exactly. True while another is still to be made */
    narrow(v, afar, big = v, ppu = 1, sees = () => true, crossingSeen = () => false) {
      slim.value = v;
      M.sidings.opacity = faded * FAINT * (1 - smooth(0.2, 0.8, afar));
      M.sidings.visible = afar < 0.8;
      for (const p of shaped) {
        if (p.mesh && p.slim !== v) {
          p.slim = v;
          bend(p.mesh.geometry, p, v);
        }
        if (p.maxSlim != null) {
          if (p.mesh) p.mesh.visible = drawn && afar < 0.8 && v <= p.maxSlim;
          if (p.boxes) p.boxes.visible = drawn && afar < 0.8 && v <= p.maxSlim && !p.mesh;
        }
      }
      mapped.value = afar;
      seen = [v, big, afar];
      W.carve.value = v * (1 - smooth(0, 0.8, afar));
      flat = afar >= 0.8;
      const now = [v, big, ppu, afar];
      const much = resized(now, last, 0) ? SEEN : 0;
      now.forEach((x, i) => (last[i] = x));
      dress();
      /* also on a map, where none is under anything: or one sunk in a town stays so after a jump to it */
      if (resized(now, under, much)) {
        now.forEach((x, i) => (under[i] = x));
        trainsUnder(v, big, afar);
      }
      if (flat) return false;
      let made = false;
      for (let k = 0; k < decks.length; k++) {
        const i = (next + k) % decks.length,
          d = decks[i];
        if (!groups[d.town.i].visible || !resized(now, d.built, much)) continue;
        // In a street-level view near a town edge, its centre and outline can
        // both be outside the sight test even while its crossing is on screen.
        // Keep that visible bridge at the same scale as its railway.
        if (!bridgeInSight(d.town, d.crossings, sees, crossingSeen)) continue;
        if (made) {
          next = i;
          return true;
        }
        d.place(v, big, ppu, afar);
        now.forEach((x, j) => (d.built[j] = x));
        made = true;
      }
      return false;
    },
    show(on) {
      drawn = on;
      for (const q of pieces) q.visible = on;
      for (const p of shaped) stage(p, !!p.mesh);
      dress();
    },
    /* the platforms that are to stand (`stands(p)`), those of the town that is raised: their pictures are fetched then, and given back after (`give(id)`). `gone(town)`:
       that town is down, and its shapes may be taken */
    raise(stands, gone, give) {
      for (const p of shaped) {
        const on = stands(p);
        if (on && !p.wanted) {
          p.wanted = true;
          art.soon([sheet(p.id)]).then(changed, changed);
        } else if (p.wanted && !on && gone(p.town)) {
          p.wanted = false;
          stage(p, false);
          give(sheet(p.id));
        }
        stage(p, p.wanted);
      }
    },
    uses: (id) => shaped.some((p) => p.wanted && sheet(p.id) === id),
    /* over the lines that trains run on, for a test to read: how many level bridges cut a train down, and how high the underside is where a line passes under another's arches */
    overhead: () => ({ sinking: sinking(), clear: headroom(slim.value), openings: W.routes.reduce((n, r) => n + (r.over?.length || 0), 0) }),
    /* those that stand now, for a test to read */
    platforms: () => shaped.filter((p) => p.mesh?.visible).map((p) => ({ id: p.id, ends: platformEnds(p, slim.value), up: rise(p.r, p.s) * slim.value })),
  };
}
