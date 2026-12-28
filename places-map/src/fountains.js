/* The historic drinking fountains. They have no painting: each is modelled here, out of a few simple solids, and stands on its raised
   town as a pub's 3D shape does (shaped.js). Everything about them is in this file: where each is (FOUNTAINS), how tall it is drawn
   (`high`, in map units of about 111 m, so that a pub beside it stays the larger), what it is made of (COLOURS) and its own form
   (MODELS, measured in metres, standing on y = 0 with its front towards +z, which is turned to the nearest road).
   No three.js here: scripts/build-places-map.js and the settle script run it too. */

/* A fountain is far smaller than the buildings, whose shapes take much more land than they do: it is drawn before any that is within
   this far of it (in map units), at the same place on the screen. So none is lost inside one, and no building is made smaller for it */
export const AHEAD = 1.2;

export const FOUNTAINS = [
  /* on the paved corner by Lopping Hall, south of where Station Road leaves the High Road: the point is read off an aerial view, to 5 to 10 m */
  { id: 'fountain-loughton', t: 'loughton', n: 'Drinking fountain, Lopping Hall', x: 0.053679, y: 51.645856, model: 'shelter', high: 2, link: '/places/loughton/' },
  { id: 'fountain-snaresbrook', t: 'wanstead', n: 'Drinking fountain, Hollybush Hill', x: 0.020361, y: 51.581784, model: 'canopy', high: 1.9, link: '/nearby#place=id:way/1069430785' },
  { id: 'fountain-wanstead', t: 'wanstead', n: 'Jubilee drinking fountain, The Green', x: 0.027936, y: 51.575382, model: 'threeSided', high: 1.9, link: '/nearby#place=id:node/4313670399' },
  { id: 'fountain-chingford', t: 'chingford', n: 'Drinking fountain, Rangers Road', x: 0.018797, y: 51.634664, model: 'granite', high: 2, link: '/places/chingford/' },
  { id: 'fountain-leytonstone', t: 'leytonstone', n: 'Drinking fountain, Davies Lane', x: 0.014304, y: 51.563775, model: 'urn', high: 1.6, link: '/nearby#place=id:node/608688087' },
  /* on the High Street's western pavement: read off a photograph and an aerial view, to 5 to 10 m */
  { id: 'fountain-epping', t: 'epping', n: 'Golden Jubilee drinking fountain, High Street', x: 0.111274, y: 51.699123, model: 'lamp', high: 1.4, link: '/places/epping/' },
  { id: 'fountain-fry', t: 'wanstead', n: 'Joseph Fry Memorial Drinking Fountain', x: 0.025579, y: 51.554287, model: 'obelisk', high: 1.9, link: '/nearby#place=id:node/10018641866' },
].map((m) => ({ ...m, k: 'fountain', fountain: true, pic: `fountain/${m.id}` }));

const COLOURS = {
  stone: '#d9ceb2',
  portland: '#ebe6d6',
  grey: '#aaa69c',
  red: '#a65245',
  redDark: '#8d4037',
  brick: '#b9583f',
  timber: '#6f4a32',
  shingle: '#855a43',
  shingleDark: '#6f4a38',
  lead: '#4c4f52',
  water: '#5fa6bd',
  shade: '#8d8270',
  blackOak: '#453a31',
  tile: '#8c5844',
  tileDark: '#684234',
  render: '#ece5d3',
  pink: '#cf9480',
  pinkDark: '#b97f6d',
  speckled: '#a7877e',
  speckledDark: '#8f706a',
  buff: '#c5b596',
  iron: '#2f2e2d',
  lamplight: '#efe6bd',
};
const INK = '#4a3b2d';
/* how thick the line round each solid is, as a share of the whole height */
const LINE = 0.009;
/* how much light each face of a solid takes, as a pub's shape does (scripts/lib/pub-shape.js) */
const tone = ([x, y, z]) => (y > 0.5 ? 1.08 : y < -0.5 ? 0.78 : z > 0.5 ? 1 : z < -0.5 ? 0.92 : 0.86 + 0.14 * Math.max(0, z));

/* ---------- the solids: each a list of faces, each face its corners ---------- */
const box = (colour, x0, x1, y0, y1, z0, z1) => ({
  colour,
  faces: [
    [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]],
    [[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]],
    [[x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]],
    [[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]],
    [[x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]],
    [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]],
  ],
});
/* a round or many-sided trunk, `r0` across at its foot and `r1` at its head (0 for a point). `spin`: its first corner, in turns;
   with four sides 1/8 gives a square that faces the front */
function trunk(colour, y0, y1, r0, r1 = r0, sides = 4, spin = 1 / 8, [cx, cz] = [0, 0]) {
  const ring = (y, r) => Array.from({ length: sides }, (_, i) => {
    const a = (spin + i / sides) * 2 * Math.PI;
    return [cx + Math.sin(a) * r, y, cz + Math.cos(a) * r];
  });
  const [low, top] = [ring(y0, r0), ring(y1, r1)];
  const faces = low.map((p, i) => {
    const j = (i + 1) % sides;
    return r1 ? [p, low[j], top[j], top[i]] : [p, low[j], top[i]];
  });
  faces.push(low);
  if (r1) faces.push(top);
  return { colour, faces };
}
/* a square of side `w` */
const block = (colour, y0, y1, w, top = w, at) => trunk(colour, y0, y1, w * Math.SQRT1_2, top * Math.SQRT1_2, 4, 1 / 8, at);
/* a plate of this outline in x and y, from `z0` to `z1` */
const plate = (colour, outline, z0, z1) => ({
  colour,
  faces: [
    outline.map(([x, y]) => [x, y, z1]),
    outline.map(([x, y]) => [x, y, z0]),
    ...outline.map(([x, y], i) => {
      const [x2, y2] = outline[(i + 1) % outline.length];
      return [[x, y, z0], [x2, y2, z0], [x2, y2, z1], [x, y, z1]];
    }),
  ],
});
/* a solid turned about the middle, `turns` of a whole one, from the front towards the east */
const turn = (turns, ...solids) => {
  const [c, s] = [Math.cos(turns * 2 * Math.PI), Math.sin(turns * 2 * Math.PI)];
  return solids.flat().map(({ colour, faces }) => ({ colour, faces: faces.map((f) => f.map(([x, y, z]) => [x * c + z * s, y, z * c - x * s])) }));
};
/* a bowl with water in it, standing out from a face at `z` */
const bowl = (colour, y, z, r) => [
  trunk(colour, y - r * 0.8, y, r * 0.35, r, 8, 1 / 16, [0, z]),
  trunk(colour, y, y + r * 0.22, r, r, 8, 1 / 16, [0, z]),
  trunk(COLOURS.water, y + r * 0.22, y + r * 0.26, r * 0.78, r * 0.78, 8, 1 / 16, [0, z]),
];
/* a flat Gothic arch and the gable over it, between two posts `half` out, at `z` from the middle: brackets fill the corners */
const archedGable = ({ wall, roof, half, spring, eave, apex, z }) => [
  plate(wall, [[-half, spring], [-half * 0.45, eave - 0.2], [-half, eave]], z - 0.08, z + 0.02),
  plate(wall, [[half, spring], [half, eave], [half * 0.45, eave - 0.2]], z - 0.08, z + 0.02),
  plate(wall, [[-half, eave - 0.2], [0, eave - 0.06], [half, eave - 0.2], [half, eave], [0, apex - 0.18], [-half, eave]], z - 0.08, z + 0.02),
  ...[-1, 1].map((side) => plate(roof, [[side * (half + 0.18), eave - 0.08], [0, apex], [0, apex - 0.22], [side * (half + 0.18), eave - 0.3]], z - 0.3, z + 0.12)),
];

/* a square bar `w` thick from the point `a` to the point `b`, which is not straight above it */
const bar = (colour, a, b, w) => {
  const [dx, dz] = [b[0] - a[0], b[2] - a[2]];
  const long = Math.hypot(dx, dz) || 1;
  const [sx, sz] = [(-dz / long) * (w / 2), (dx / long) * (w / 2)];
  const end = ([x, y, z]) => [[x + sx, y, z + sz], [x - sx, y, z - sz], [x - sx, y + w, z - sz], [x + sx, y + w, z + sz]];
  const [p, q] = [end(a), end(b)];
  return { colour, faces: [p, q, ...[0, 1, 2, 3].map((i) => [p[i], p[(i + 1) % 4], q[(i + 1) % 4], q[i]])] };
};
/* a pyramid roof of side `2 * out`, its eaves at `eave` and lifted by `brow` in the middle of each side, running up to a small
   flat head of side `2 * head` at `apex` */
function browed(colour, { out, eave, brow, apex, head, span }) {
  const lift = (x) => eave + (Math.abs(x) < span ? brow * Math.cos((x / span) * (Math.PI / 2)) ** 2 : 0);
  const steps = 12;
  const faces = [];
  for (let side = 0; side < 4; side++) {
    const [c, s] = [Math.round(Math.cos((side * Math.PI) / 2)), Math.round(Math.sin((side * Math.PI) / 2))];
    const at = (x, y, z) => [x * c + z * s, y, z * c - x * s];
    for (let i = 0; i < steps; i++) {
      const [x0, x1] = [i, i + 1].map((k) => (k / steps) * 2 * out - out);
      const [low0, low1] = [at(x0, lift(x0), out), at(x1, lift(x1), out)];
      const [top0, top1] = [at((x0 / out) * head, apex, head), at((x1 / out) * head, apex, head)];
      faces.push([low0, low1, top1], [low0, top1, top0], [[0, eave + 0.05, 0], low1, low0]);
    }
  }
  faces.push([[-head, apex, head], [head, apex, head], [head, apex, -head], [-head, apex, -head]]);
  return { colour, faces };
}

/* ---------- the fountains ---------- */
export const MODELS = {
  /* Loughton, 1935: an open square shelter of dark timber on four corner posts, under a pyramid of clay tiles with an eyebrow
     curve over each side, white panels between studs below it, and an eight-sided stone fountain inside */
  shelter() {
    const post = 1.25;
    const roof = { out: 1.88, eave: 2.85, brow: 0.38, apex: 4.07, head: 0.14, span: 1.3 };
    const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
    const face = [
      box(COLOURS.blackOak, -post - 0.16, post + 0.16, 2.66, 2.88, post - 0.1, post + 0.1),
      plate(COLOURS.render, [[-1.15, 2.86], [1.15, 2.86], [0.85, 3.08], [0, 3.18], [-0.85, 3.08]], post - 0.04, post + 0.04),
      ...[-0.72, -0.36, 0, 0.36, 0.72].map((x) => box(COLOURS.blackOak, x - 0.05, x + 0.05, 2.86, 3.14, post - 0.02, post + 0.07)),
      /* the curved braces under the beam */
      ...[-1, 1].map((side) => plate(COLOURS.blackOak, [[1.1, 1.95], [1.0, 2.35], [0.8, 2.56], [0.5, 2.66], [1.1, 2.68]].map(([x, y]) => [side * x, y]), post - 0.07, post + 0.07)),
    ];
    return [
      ...corners.flatMap(([x, z]) => [
        block(COLOURS.blackOak, 0, 2.7, 0.32, 0.32, [x * post, z * post]),
        block(COLOURS.grey, 0, 0.24, 0.48, 0.4, [x * post, z * post]),
      ]),
      ...[0, 0.25, 0.5, 0.75].flatMap((t) => turn(t, face)),
      browed(COLOURS.tile, roof),
      ...corners.map(([x, z]) => bar(COLOURS.tileDark, [x * roof.out, roof.eave, z * roof.out], [x * roof.head, roof.apex, z * roof.head], 0.12)),
      trunk(COLOURS.lead, 4.05, 4.17, 0.22, 0.09, 8),
      trunk(COLOURS.grey, 4.17, 4.27, 0.06, 0.12, 8),
      trunk(COLOURS.grey, 4.27, 4.39, 0.12, 0.04, 8),
      /* the fountain: a stepped foot, the eight-sided stem and its head */
      trunk(COLOURS.stone, 0, 0.3, 0.64, 0.6, 8, 1 / 16),
      box(COLOURS.stone, -0.16, 0.16, 0, 0.42, 0.3, 0.62),
      trunk(COLOURS.stone, 0.3, 0.44, 0.36, 0.34, 8, 1 / 16),
      trunk(COLOURS.portland, 0.44, 1.4, 0.29, 0.27, 8, 1 / 16),
      trunk(COLOURS.stone, 1.4, 1.54, 0.33, 0.33, 8, 1 / 16),
      trunk(COLOURS.lead, 1.54, 1.61, 0.19, 0.16, 8, 1 / 16),
    ];
  },
  /* Snaresbrook, 1872: an open canopy on four timber posts with hipped gables, a Portland stone base on a splayed granite
     plinth, and a round shingled spire with a weather vane */
  canopy() {
    const half = 1.15;
    return [
      block(COLOURS.grey, 0, 0.45, 3.5, 2.9),
      block(COLOURS.portland, 0.45, 0.85, 2.3),
      block(COLOURS.portland, 0.85, 1.5, 0.9, 0.8),
      ...bowl(COLOURS.portland, 1.55, 0.5, 0.36),
      block(COLOURS.portland, 1.5, 2.05, 0.45, 0.3),
      ...[[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, z]) => block(COLOURS.timber, 0.45, 3, 0.24, 0.24, [x * half, z * half])),
      ...[0, 0.25, 0.5, 0.75].flatMap((t) => turn(t, archedGable({ wall: COLOURS.timber, roof: COLOURS.shingle, half: half + 0.1, spring: 2.3, eave: 3, apex: 4.15, z: half + 0.05 }))),
      /* the hips over the gables, and the spire out of them */
      block(COLOURS.shingleDark, 2.95, 3.9, 2.65, 1.5),
      trunk(COLOURS.shingle, 3.8, 4.5, 0.85, 0.62, 10, 0),
      trunk(COLOURS.shingleDark, 4.5, 4.62, 0.7, 0.62, 10, 0),
      trunk(COLOURS.shingle, 4.62, 6.1, 0.58, 0.05, 10, 0),
      block(COLOURS.lead, 6.05, 6.75, 0.07),
      plate(COLOURS.lead, [[-0.4, 6.45], [0.15, 6.45], [0.15, 6.35], [0.45, 6.52], [0.15, 6.69], [0.15, 6.59], [-0.4, 6.59]], -0.03, 0.03),
    ];
  },
  /* Wanstead, 1897: an open three-sided structure of hard red brick with bracketed gables over flat Gothic arches, a round
     shingled spirelet and a splayed granite plinth, with the fountain on one side and a horse trough on the road side */
  threeSided() {
    const out = 0.75;
    const half = out * Math.sqrt(3);
    return [
      trunk(COLOURS.grey, 0, 0.4, 2.3, 1.95, 3, 1 / 6),
      ...[0, 1, 2].map((i) => {
        const a = (1 / 6 + i / 3) * 2 * Math.PI;
        return trunk(COLOURS.brick, 0.4, 3, 0.3, 0.3, 6, 0, [Math.sin(a) * out * 1.9, Math.cos(a) * out * 1.9]);
      }),
      ...[0, 1 / 3, 2 / 3].flatMap((t) => turn(t, archedGable({ wall: COLOURS.brick, roof: COLOURS.shingle, half: half - 0.18, spring: 2.2, eave: 3, apex: 4.2, z: out }))),
      trunk(COLOURS.shingleDark, 2.95, 3.75, 1.35, 0.7, 3, 1 / 6),
      trunk(COLOURS.shingle, 3.65, 4.25, 0.7, 0.55, 8),
      trunk(COLOURS.shingle, 4.25, 5.55, 0.62, 0.03, 8),
      trunk(COLOURS.lead, 5.5, 5.95, 0.05, 0.02, 6),
      trunk(COLOURS.portland, 0.4, 1.7, 0.36, 0.28, 8),
      ...turn(2 / 3, bowl(COLOURS.portland, 1.45, 0.45, 0.33)),
      /* the trough, before the side that faces the road */
      box(COLOURS.grey, -1.2, 1.2, 0, 0.62, out + 0.55, out + 1.15),
      box(COLOURS.water, -1.05, 1.05, 0.62, 0.65, out + 0.68, out + 1.02),
    ];
  },
  /* Chingford, 1899: polished pink granite, a gift of Sir Edwin Durning-Lawrence: an obelisk on a square pedestal over a round
     bowl, on two eight-sided steps */
  granite() {
    const round = (colour, y0, y1, r0, r1 = r0) => trunk(colour, y0, y1, r0, r1, 10, 0);
    return [
      trunk(COLOURS.pinkDark, 0, 0.11, 0.9, 0.9, 8, 1 / 16),
      trunk(COLOURS.pink, 0.11, 0.23, 0.72, 0.72, 8, 1 / 16),
      round(COLOURS.pinkDark, 0.23, 0.38, 0.38),
      round(COLOURS.pink, 0.38, 0.66, 0.31),
      round(COLOURS.pink, 0.66, 0.84, 0.31, 0.53),
      round(COLOURS.pinkDark, 0.84, 0.94, 0.55),
      block(COLOURS.pink, 0.94, 1.45, 0.44),
      block(COLOURS.pinkDark, 1.45, 1.57, 0.54),
      block(COLOURS.pink, 1.57, 2.52, 0.32, 0.2),
      block(COLOURS.pink, 2.52, 2.66, 0.2, 0),
    ];
  },
  /* Leytonstone: red granite, a round bowl on a stout stem, with an urn over it */
  urn() {
    const round = (colour, y0, y1, r0, r1 = r0) => trunk(colour, y0, y1, r0, r1, 10, 0);
    return [
      round(COLOURS.speckledDark, 0, 0.38, 0.65),
      round(COLOURS.speckled, 0.38, 0.54, 0.6, 0.46),
      round(COLOURS.speckled, 0.54, 1.22, 0.42),
      round(COLOURS.speckled, 1.22, 1.46, 0.42, 0.66),
      round(COLOURS.speckledDark, 1.46, 1.76, 0.69),
      round(COLOURS.speckled, 1.76, 1.86, 0.2),
      round(COLOURS.speckled, 1.86, 2.04, 0.12),
      round(COLOURS.speckled, 2.04, 2.3, 0.14, 0.32),
      round(COLOURS.speckled, 2.3, 2.52, 0.32),
      round(COLOURS.speckledDark, 2.52, 2.6, 0.35),
      ...[-1, 1].map((side) => box(COLOURS.speckled, side * 0.36 - 0.06, side * 0.36 + 0.06, 2.3, 2.44, -0.07, 0.07)),
    ];
  },
  /* the Joseph Fry memorial: a stone obelisk on a square shaft, over a round bowl and inscribed drum, on an eight-sided slab */
  obelisk() {
    const round = (colour, y0, y1, r0, r1 = r0) => trunk(colour, y0, y1, r0, r1, 10, 0);
    return [
      trunk(COLOURS.buff, 0, 0.16, 0.95, 0.92, 8, 1 / 16),
      round(COLOURS.buff, 0.16, 0.3, 0.45, 0.4),
      round(COLOURS.stone, 0.3, 0.9, 0.36),
      round(COLOURS.buff, 0.9, 1.08, 0.36, 0.54),
      round(COLOURS.stone, 1.08, 1.22, 0.56),
      block(COLOURS.buff, 1.22, 1.68, 0.42),
      block(COLOURS.stone, 1.68, 1.8, 0.56),
      block(COLOURS.buff, 1.8, 2.48, 0.34, 0.22),
      block(COLOURS.buff, 2.48, 2.62, 0.22, 0),
    ];
  },
  /* Epping, 1887: a granite pedestal with a basin on one side and a horse trough behind, and on it an iron post with two lamps */
  lamp() {
    return [
      block(COLOURS.grey, 0, 0.1, 0.72),
      block(COLOURS.speckledDark, 0.1, 0.52, 0.54),
      block(COLOURS.redDark, 0.52, 0.86, 0.46),
      plate(COLOURS.shade, [[-0.14, 0.56], [0.14, 0.56], [0.14, 0.72], [0, 0.82], [-0.14, 0.72]], 0.22, 0.24),
      block(COLOURS.grey, 0.86, 1.3, 0.36, 0.2),
      ...turn(0.75, bowl(COLOURS.speckled, 0.5, 0.34, 0.16)),
      box(COLOURS.grey, -0.26, 0.26, 0.1, 0.4, -1.15, -0.34),
      box(COLOURS.water, -0.18, 0.18, 0.4, 0.42, -1.06, -0.43),
      trunk(COLOURS.iron, 1.3, 2.42, 0.085, 0.065, 6),
      box(COLOURS.iron, -0.34, 0.34, 2.34, 2.39, -0.03, 0.03),
      ...[-0.3, 0.3].flatMap((x) => [
        trunk(COLOURS.lamplight, 2.04, 2.26, 0.09, 0.13, 6, 0, [x, 0]),
        trunk(COLOURS.iron, 2.26, 2.35, 0.19, 0.05, 6, 0, [x, 0]),
      ]),
      trunk(COLOURS.iron, 2.42, 2.58, 0.07, 0.01, 6),
    ];
  },
};

/* ---------- as the map draws one ---------- */
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (a) => {
  const long = Math.hypot(...a) || 1;
  return a.map((v) => v / long);
};
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);

/* the faces of a solid, each wound to face out of it, with which way that is. A plate's outline may bend inwards, so which side
   is out is worked out from the face's own corners, not from the middle of the solid alone */
function facing({ faces }) {
  const all = faces.flat();
  const middle = [0, 1, 2].map((k) => all.reduce((sum, p) => sum + p[k], 0) / all.length);
  return faces.map((face) => {
    /* Newell's way, right for a face of any outline */
    const n = unit(face.reduce((sum, a, i) => {
      const b = face[(i + 1) % face.length];
      return [sum[0] + (a[1] - b[1]) * (a[2] + b[2]), sum[1] + (a[2] - b[2]) * (a[0] + b[0]), sum[2] + (a[0] - b[0]) * (a[1] + b[1])];
    }, [0, 0, 0]));
    const c = [0, 1, 2].map((k) => face.reduce((sum, p) => sum + p[k], 0) / face.length);
    return dot(n, sub(c, middle)) >= 0 ? { face, n } : { face: [...face].reverse(), n: n.map((v) => -v) };
  });
}

/* a face as triangles, also where its outline bends inwards (ear clipping) */
function triangles(face, n) {
  const left = face.map((_, i) => i);
  const out = [];
  const turns = (a, b, c) => dot(cross(sub(face[b], face[a]), sub(face[c], face[a])), n);
  while (left.length > 3) {
    const ear = left.findIndex((b, i) => {
      const [a, c] = [left[(i + left.length - 1) % left.length], left[(i + 1) % left.length]];
      return turns(a, b, c) > 0 && !left.some((p) => p !== a && p !== b && p !== c && [[a, b], [b, c], [c, a]].every(([u, v]) => dot(cross(sub(face[v], face[u]), sub(face[p], face[u])), n) >= 0));
    });
    if (ear < 0) break;
    out.push([left[(ear + left.length - 1) % left.length], left[ear], left[(ear + 1) % left.length]]);
    left.splice(ear, 1);
  }
  out.push([left[0], left[1], left[2]]);
  return out.map((t) => t.map((i) => face[i]));
}

/* The fountain `model` as triangles, `high` 1 tall, the middle of its foot at the origin: `at`, `colour` (each three numbers to
   a corner) and `wide` and `deep`, in heights. Each solid has a dark line round it: itself again, a little larger and inside out */
export function mesh(model) {
  const solids = MODELS[model]();
  const points = solids.flatMap((s) => s.faces.flat());
  const span = (k) => [Math.min(...points.map((p) => p[k])), Math.max(...points.map((p) => p[k]))];
  const [[x0, x1], [y0, y1], [z0, z1]] = [span(0), span(1), span(2)];
  const high = y1 - y0;
  const fit = ([x, y, z]) => [(x - (x0 + x1) / 2) / high, (y - y0) / high, (z - (z0 + z1) / 2) / high];
  const at = [], colour = [];
  const put = (corners, c) => {
    for (const p of corners) {
      at.push(...p);
      colour.push(...c);
    }
  };
  for (const solid of solids) {
    const faces = facing({ faces: solid.faces.map((f) => f.map(fit)) });
    const base = rgb(solid.colour);
    /* how far each corner moves out for the line: out of every face that meets there */
    const out = new Map();
    for (const { face, n } of faces) {
      for (const p of face) {
        const list = out.get(`${p}`) || out.set(`${p}`, []).get(`${p}`);
        if (!list.some((m) => dot(m, n) > 0.99)) list.push(n);
      }
    }
    const grown = (p) => {
      const sum = out.get(`${p}`).reduce((a, n) => [a[0] + n[0], a[1] + n[1], a[2] + n[2]], [0, 0, 0]);
      const by = Math.min(Math.hypot(...sum), 1.8);
      return unit(sum).map((v, k) => p[k] + v * by * LINE);
    };
    for (const { face, n } of faces) {
      for (const t of triangles(face, n)) {
        put(t, base.map((v) => Math.min(1, v * tone(n))));
        /* none under the ground, where it would show round the foot */
        put([t[2], t[1], t[0]].map(grown).map(([x, y, z]) => [x, Math.max(0, y), z]), rgb(INK));
      }
    }
  }
  return { at, colour, wide: (x1 - x0) / high, deep: (z1 - z0) / high };
}

/* what the map goes by of each fountain's shape, as of a pub's (places-map/data/shapes.json): the build adds which way it faces */
export const measures = () => Object.fromEntries(FOUNTAINS.map(({ id, model }) => {
  const { wide, deep } = mesh(model);
  const cut = (v) => Math.round(v * 1000) / 1000;
  return [id, { wide: cut(wide), high: 1, deep: cut(deep), size: 1 }];
}));
