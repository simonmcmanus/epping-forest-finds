/* Every number behind the motion. Lifts are in map units, times in ms unless they say otherwise. */
export const S = {
  /* everything runs at this share of real time */
  speed: 0.95,
  /* pointing at a town: how far it rises, its first kick, how big its buildings and the one pointed at grow */
  hoverLift: 5.88,
  hoverKick: 9.45,
  hoverPop: 1.35,
  hoverOne: 2.1875,
  hoverGap: 70,
  hoverTrees: 0.525,
  hoverDim: 1,
  /* pressing and opening a town */
  press: 1.7,
  lift: 10.5,
  kick: 27.3,
  pop: 1.45,
  /* the building pointed at in a town by itself, on top of that */
  townOne: 1.22,
  trees: 0.9625,
  leaves: 30,
  /* springs: stiffness, and bounce as a percentage */
  townStiff: 190,
  townBounce: 60.9,
  markStiff: 210,
  markBounce: 63,
  squash: 1.05,
  /* a town coming up out of the ground: its hop, and the spring of what stands on it */
  outKick: 20,
  outStiff: 230,
  outBounce: 58,
  /* the hop a building gives when it has nowhere to go */
  markKick: 9,
  /* the wind, and the ripple a tap sends through the trees (seconds a unit, fade per second, wobble) */
  sway: 0.055 * 1.75,
  ripple: [0.022, 1000 / 240, 15],
  /* the camera: how fast it follows, and its tilt over the whole forest */
  follow: 4.4,
  tilt: (52 * Math.PI) / 180,
  /* trains: top speed and pulling away in units a second, and seconds at each station */
  trainSpeed: 21,
  trainPull: 14,
  trainStop: 1.3,
};

/* The opening (opening.js): when each thing happens in it, in seconds */
export const OPENING = {
  /* all of it is over by then */
  length: 2.3,
  /* it comes in over the still picture of its own first frame in this long, and has begun by then */
  fade: 0.12,
  /* the camera leans down from straight above to where it rests */
  camera: [0.05, 2.05],
  /* The southernmost town springs up then, each of the others this long after the one south of it, and the viaducts between them */
  first: 0.14,
  apart: 0.07,
  bridge: 0.62,
  /* the first of a town's landmarks hops up this long after its land, and the others this long after one another, with so many leaves */
  marks: 0.21,
  next: 0.065,
  leaves: 9,
  /* a tree comes up this much later for each map unit that it is from the middle of its town */
  ripple: 0.014,
  /* the trains, the clouds and the names come in, and the ends of the viaducts, which go into the clouds, come up with them */
  trains: [1.2, 1.5],
  clouds: [0.95, 1.5],
  tips: 1.2,
  names: [1.7, 2.3],
  /* when the reader takes over, what is not up yet springs up at once, and all of it goes this many times as fast */
  hurry: 2,
};
