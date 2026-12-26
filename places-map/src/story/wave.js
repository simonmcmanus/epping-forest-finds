/* How the homepage's forest wakes up: a soft wave from the south to the north, in which each town hops a little and its trees ripple.
   All of it is over in about a second and a half. */
import { fromSouth, spring } from '../opening.js';

/* a town's name comes out with a lighter spring than the town hops with */
export const NAME = spring(260, 45);

/* The first town hops this long after the forest is there, in seconds, and each of the others this long after the one south of it */
const FIRST = 0.08;
const APART = 0.07;

export const wave = (W) => ({
  towns: fromSouth(W).map((t, i) => ({ t, at: FIRST + i * APART })),
  /* the kick each gets, in map units a second ([phone, wider]: the land is smaller on a phone), and its buildings on top of that, how much its trees
     ripple, and how long after that its name comes out */
  hop: [84, 52],
  kick: 4,
  trees: 0.75,
  name: 0.12,
  length: 1.6,
});
