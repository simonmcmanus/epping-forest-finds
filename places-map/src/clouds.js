/* The clouds that the lines run into where they leave the map: three paintings and a soft shade, side by side in clouds.webp, and
   how each end is put together from them. */
import { DEPTH, YAW } from './constants.js';

/* how far down the feet of the clouds are, at the end of a line and at the edge of a town that stands alone */
export const LOW = -3;
const CUT_LOW = -1.4;

/* where each of them is in the picture: left, top, width and height in its pixels */
const SHEET = [1024, 320];
const CUT = { tall: [6, 7, 392, 306], bank: [404, 6, 614, 141], wisp: [404, 161, 614, 114], shade: [560, 283, 300, 34] };
const cells = Object.fromEntries(Object.entries(CUT).map(([kind, [x, y, w, h]]) => [kind, [x / SHEET[0], 1 - (y + h) / SHEET[1], w / SHEET[0], h / SHEET[1]]]));

/* the outline of what can be seen of each: across from its middle, and up from its foot, as shares of its width and height */
export const OUTLINE = {
  tall: [[-0.48, 0.18], [-0.33, 0.53], [-0.22, 0.87], [-0.11, 0.96], [0, 1], [0.11, 0.98], [0.22, 0.9], [0.33, 0.71], [0.47, 0.22], [0.33, 0.07], [0, 0.02], [-0.33, 0.08]],
  bank: [[-0.47, 0.25], [-0.36, 0.66], [-0.27, 0.94], [-0.18, 0.99], [-0.09, 0.91], [0, 0.82], [0.09, 0.69], [0.27, 0.65], [0.36, 0.48], [0.47, 0.2], [0.27, 0.03], [-0.27, 0.03]],
  wisp: [[-0.45, 0.08], [-0.27, 0.31], [-0.18, 0.49], [0, 0.94], [0.09, 0.99], [0.18, 0.93], [0.27, 0.54], [0.45, 0.45], [0.36, 0.2], [0, 0.14], [-0.18, 0.09]],
};

/* Every end, as a painter would build it: a tall one behind, a bank in front that the track goes into, a wisp drifting beside,
   and their shade on the country below. `behind` is drawn before the line and `front` over it. Each has its kind, how far it
   is to the right of the end and towards us as the forest rests, how wide it is, and -1 to be turned round. `sign`: the
   middle of the words under it, right and near, where the line goes into London */
export const ENDS = {
  /* Walthamstow and Leyton are close together: their banks run into each other as one long one */
  chingford: {
    behind: [['tall', -10, 3, 14, 1]],
    front: [['bank', 4.8, 1.6, 28, 1], ['wisp', -14, 5.4, 17, -1]],
    sign: [3.4, 3],
  },
  main: {
    behind: [['tall', 9.5, 1.4, 12.5, -1]],
    front: [['bank', -6, 0.8, 27, -1], ['wisp', 15.5, 3.2, 15, 1]],
    sign: [-0.8, 1.9],
  },
  barking: {
    behind: [['tall', 8, 0.6, 13, 1]],
    front: [['bank', 1.8, 0.9, 22, 1], ['wisp', 14, 4, 15, -1]],
  },
  /* its other end, in the west */
  west: {
    behind: [['tall', -7, 0, 14, -1]],
    front: [['bank', -2.4, 0.2, 18, -1], ['wisp', -9, 4.2, 14, 1]],
  },
  wanstead: {
    behind: [['tall', 5.5, -2.6, 10, 1]],
    front: [['bank', 1.4, -0.4, 14.5, 1], ['wisp', 8, 0.9, 12, -1]],
  },
};
/* and the small ones at the cut ends of a line on a town that stands alone */
const CUTS = [
  [['bank', 0, 0, 7.5, 1], ['wisp', 2.4, 0.9, 7.5, -1]],
  [['bank', 0, 0, 7, -1], ['wisp', -2.4, 0.9, 7, 1]],
];

const [C, N] = [Math.cos(YAW), Math.sin(YAW)];
/* these round the point `p`, as cutouts.js wants them. `low`: how far down their feet are */
export const placed = (p, list, low = 0) =>
  list.map(([kind, right, near, w, turned]) => {
    const [, , cw, ch] = CUT[kind];
    return {
      x: p[0] + right * C + near * N,
      y: p[1] - right * N + near * C,
      w,
      h: (w * ch) / cw,
      z0: low,
      flip: turned < 0,
      cell: cells[kind],
      kind,
    };
  });
/* where a line is cut off at `p`, on its way towards `out`: beside the land that way, and not over it. No two alike in a row */
export const cut = (p, [x, y], n) => {
  const [right, near] = [x * C - y * N, x * N + y * C];
  const list = CUTS[n % CUTS.length].map(([kind, a, b, w, turned]) => [kind, a + right * w * 0.36, b + Math.max(0, near) * 0.5, w, turned]);
  return placed([p[0] + x * 1.1, p[1] + y * 1.1], list, CUT_LOW);
};
/* the shade that these leave on the country, wide and soft, a little to the right as the sun has it */
export const shades = (p, list) =>
  list
    .filter(([kind]) => kind !== 'wisp')
    .map(([, right, near, w, turned]) => ({ ...placed(p, [['shade', right + w * 0.1, near + 1.5, w * 1.25, turned]], -DEPTH + 0.1)[0], h: w * 0.34 }));

/* Where the lines go into their clouds. A line and its trains thin out on the way in, so that they are gone before the end and
   nothing of them is cut off: this is that for a shader, `p` being the place on the map of what it draws */
const [GONE, WHOLE] = [0.8, 4];
export const lineEnds = (W) =>
  W.routes.filter((r) => r.trains).flatMap((r) => [...(r.n === 'wanstead' ? [] : [r.p[r.p.length - 1]]), ...(r.startOpen ? [r.p[0]] : [])]);
export function thin(material, W, p, before) {
  const ends = lineEnds(W);
  const value = ends.flat();
  material.transparent = true;
  material.onBeforeCompile = (s, R) => {
    before?.(s, R);
    s.uniforms.gone = { value };
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>\nuniform vec2 gone[${ends.length}];varying float ebb;`)
      .replace('#include <project_vertex>', `#include <project_vertex>\nebb=1.;for(int i=0;i<${ends.length};i++)ebb=min(ebb,smoothstep(${GONE.toFixed(1)},${WHOLE.toFixed(1)},distance(${p},gone[i])));`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float ebb;')
      .replace('#include <alphatest_fragment>', '#include <alphatest_fragment>\nif(ebb<.02)discard;diffuseColor.a*=ebb;');
  };
  return material;
}
