/* Sizes and colours. One map unit is a thousandth of a degree of latitude, about 111 m. */
export const RED = '#dc241f',
  ORANGE = '#ee7c10',
  BLUE = '#0019a8',
  RAIL_BLUE = '#1c3f94';
/* how thick the land is, how high the track lies, and the turn the forest rests at */
export const DEPTH = 5,
  BED = 0.12,
  YAW = -0.3;
/* The painted cut edge of the land (data/places-map/edge/cliff.webp, scripts/build_places_edge.py): two strips, one above the
   other, the second the rare one, one repeat in five. `long` is how far along the outline one repeat goes. `grass` is where, in
   the height of a strip, the ground's level is: what is above it, the ferns and the flowers, stands `tufts` high over the rim */
const GRASS = 0.155,
  CONTENT = DEPTH / (1 - GRASS);
export const EDGE = { long: (4096 / 920) * CONTENT, grass: GRASS, tufts: CONTENT * GRASS, row: 230, pad: 13, rare: 5 };
/* one carriage: length, width, height, the gap to the next, how far its track is from the middle of the line, scale */
export const CAR = { L: 4.5, W: 1.55, H: 1.75, gap: 0.26, lane: 0.6, K: 0.74 };
CAR.S = (CAR.L + CAR.gap) * CAR.K;
/* how far a line goes on past the land, unseen: a train is on it until all of it is out of sight (ends.js) */
export const PAST = 3;
/* a stretch of line shorter than this is too short to stand by itself: a dip over a border that short stays with the town round it
   (shapes.js), and at the edge of the land it can be a scrap (ends.js) */
export const SHORT = 4.4;
/* the two branches of the Central line are one line from Leytonstone to London, for this last part of each: there a train of the other one is on the same tracks */
export const SHARED = 26;
/* The ground painting's edges: west, north, east, south, a little past the land. The far-off trees are planted in rows from its
   corner, 2.05 and 1.64 apart (planting.js), so it grows by whole rows, two at a time down, and those that stood stay */
export const PAD = [-64.45, -89.12, 68, 94],
  GW = PAD[2] - PAD[0],
  GH = PAD[3] - PAD[1];
/* the kinds of tree in the picture of trees (trees.webp), in the order they are painted there */
export const KINDS = ['beech', 'oak', 'hornbeam', 'holly', 'birch', 'lime', 'plane', 'ash', 'cherry', 'hawthorn', 'maple', 'rowan'];
/* where each is on that picture, six to a row in two rows: left, bottom, width and height, as shares of the whole */
export const TREE_CELLS = KINDS.map((_, i) => [(i % 6) / 6, i < 6 ? 0.5 : 0, 1 / 6, 0.5]);
/* No other tree is this near to one of a row along a road: neither those of the towns' files (scripts/build-places-towns.js) nor those between them (thicket.js) */
export const AGAINST = 0.42;
/* the sun: where it is, where it shines, and how far a shadow runs, across and down the map, for each unit of height */
export const SUN = [-70, 120, 55],
  LIT = [4, 0, 14],
  SLOPE = [(LIT[0] - SUN[0]) / SUN[1], (LIT[2] - SUN[2]) / SUN[1]];
/* the homepage's tagged oak (story/), which the rule in scripts/build-home-story.js finds and writes here, and how tall it is drawn against the
   usual height of the trees round it, which is a third taller than most of them */
export const TAGGED = { number: '18236', lon: 0.0544114, lat: 51.6532421, over: 1.4 };
/* the homepage's made-up herd, which the reader walks to before the tree is seen (story/): where each cow stands, 35 to 60 m beside the tagged tree, on open ground off
   every path, and how tall a cow is there, in map units */
export const MADE_HERD = [[0.05475, 51.65303], [0.05489, 51.65321], [0.05485, 51.65289], [0.05499, 51.65307], [0.0551, 51.65293]];
export const MADE_COW = 0.16;
