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
  /* most cows drawn in one herd */
  cows: 9,
};

/* The opening (opening.js), in seconds, radians and map units */
export const OPENING = {
  /* when the camera is at each point of its way, the last being all of the forest, and how it looks at the others: its
     tilt, how far it is turned from how it rests, and how many times further off it is than at the first */
  at: [0, 1.3, 2.6, 5],
  pitch: [0.43, 0.48, 0.63],
  yaw: [0.16, -0.06, -0.12],
  dist: [1, 1.16, 2.1],
  /* how much land it sees across at the start, and how much of the height a church takes there, at most */
  across: 14,
  tall: 0.44,
  /* until the rest of the forest has been made it goes at this share of its speed, but for no longer than `wait`; then it
     is up to speed in about `gather` */
  drift: 0.2,
  wait: 6,
  gather: 0.45,
  /* the names come in over the last of it */
  names: 0.7,
  /* a landmark this near its way hops as it goes by, and stirs the trees */
  beside: 14,
  hop: 4.6,
  stir: 0.32,
  /* the share of the finest painting of the ground that its first stretch has: it is never still over it */
  share: 0.6,
  /* how long it waits for the large pictures of what is at the start before it begins without them, in ms */
  patience: 900,
};
