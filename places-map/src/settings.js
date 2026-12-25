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

/* The opening, "growing out of the map": how long it takes, when each town's woods and buildings come up (counted
   from the south), and when the app's map has faded into the land. */
export const OPENING = {
  length: 3000,
  land: (rank, towns) => 450 + (towns - 1 - rank) * 95,
  marks: 520,
  sheet: [1150, 2100],
  camera: [500, 2700],
};
