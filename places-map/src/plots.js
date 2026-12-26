/* The ground that each pub and church of a raised town stands on (locals.js). No house, large building or tree of the town is drawn
   there while it stands, or one would be lost among them. Which of them are on a plot is worked out once, when the town is made: from
   then on the graphics card only goes by whether that pub stands (`t.stood`, one number for each). */
import { YAW } from './constants.js';
import { inPoly } from './util.js';

/* how many a town can have */
export const PLOTS = 16;
/* how much of its height with all of the forest in view one is drawn with its town in view (locals.js), and from near */
const [RAISED, NEAR] = [0.34 * 1.12, 0.17];
/* of its width to each side, and of its height behind its foot and in front of it */
const [SIDE, BACK, FRONT] = [0.5, 0.3, 0.3];

const [co, si] = [Math.cos(YAW), Math.sin(YAW)];
/* as it is seen from the camera's resting turn: across, and towards us */
const view = (x, y) => [x * co - y * si, x * si + y * co];

/* `locals`: those of one town, each with `shape`, how wide its painting is for its height. Each has a plot where it stands with the town in view, and a smaller one on its real place, where it is
   from near. Returns `at(x, y, pad)` and `under(outline)`: the number of the plot that is there, from 1, or 0 */
export function plotsOf(locals) {
  const all = locals.flatMap((m) => {
    return [[m.stand, m.H * RAISED], [m.p, m.H * NEAR]].map(([p, high]) => {
      const [X, Y] = view(...p);
      return { p, X, Y, wide: SIDE * high * m.shape, back: BACK * high, front: FRONT * high, is: m.plot + 1 };
    });
  });
  const at = (x, y, pad = 0) => {
    const [X, Y] = view(x, y);
    return all.find((q) => Math.abs(X - q.X) <= q.wide + pad && Y - q.Y >= -q.back - pad && Y - q.Y <= q.front + pad)?.is || 0;
  };
  const under = (outline) => outline.reduce((is, q) => is || at(...q), 0) || all.find((q) => inPoly(...q.p, outline))?.is || 0;
  return { at, under };
}
