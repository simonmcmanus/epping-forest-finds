/* How the homepage's forest wakes up: a soft wave in which each town hops a little and its trees ripple. All of it is over in about a second and a half.
   Where "You" comes down on it (drop.js) that sets it off, and it runs out over the land from there. With no "You" to wait for it goes from the south to the north. */
import { fromSouth, spring } from '../opening.js';

/* a town's name comes out with a lighter spring than the town hops with */
export const NAME = spring(260, 45);

/* The first town hops this long after the forest is there, in seconds, and each of the others this long after the one south of it */
const FIRST = 0.08;
const APART = 0.07;

/* From where "You" has landed the wave is this long on its way to the farthest town. How long the forest waits for that landing, unless "You" is on the way down already, and how strong
   the wave is of one that lands on a forest that is awake */
const SPREADS = 0.85;
export const HOLD = 1.2;
export const LATER = 0.45;

/* where the wave comes to a town first, [x, y], and how far that is: at once and where it was set off for the town that it was set off on */
function nears({ poly }, [x, y]) {
  let [best, inside] = [{ far: Infinity }, false];
  poly.forEach(([bx, by], i) => {
    const [ax, ay] = poly[(i || poly.length) - 1];
    if (by > y !== ay > y && x < ((ax - bx) * (y - by)) / (ay - by) + bx) inside = !inside;
    const far = Math.hypot(bx - x, by - y);
    if (far < best.far) best = { far, from: [bx, by] };
  });
  return inside ? { far: 0, from: [x, y] } : best;
}

/* `towns`: when it comes to each and where first, `marks`: when to each landmark. From a point `from`, [x, y], each has it as it comes there, the nearest first */
function timed(W, from) {
  if (!from) return { towns: fromSouth(W).map((t, i) => ({ t, at: FIRST + i * APART })), marks: null };
  const towns = W.towns.map((t) => ({ t, ...nears(t, from) }));
  const pace = SPREADS / Math.max(...towns.map(({ far }) => far), 1);
  return {
    towns: towns.map(({ t, far, from: at }) => ({ t, at: far * pace, from: at })).sort((a, b) => a.at - b.at),
    marks: W.marks.map((m) => ({ m, at: Math.min(SPREADS, Math.hypot(m.stand[0] - from[0], m.stand[1] - from[1]) * pace) })),
  };
}

export const wave = (W, from = null) => ({
  ...timed(W, from),
  /* the kick each gets, in map units a second ([phone, wider]: the land is smaller on a phone), and its buildings on top of that, how much its trees
     ripple, and how long after that its name comes out */
  hop: [84, 52],
  kick: 4,
  trees: 0.75,
  name: 0.12,
  length: 1.6,
});
