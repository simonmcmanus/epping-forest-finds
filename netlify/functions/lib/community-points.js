// The one place every community point value and rank threshold lives. Change a number here and the
// scoring, the reward check and the Community screen all follow (docs/community-points.md explains
// each line in plain language; test/forest-finds.test.js checks js/community.js ranks still match).
const POINTS = {
  verify: 1,              // verify a tree you are standing next to
  adventure: 10,          // complete the first nearby-tree adventure
  verifyConfirmed: 1,     // extra, when a different person independently confirms the same tree
  firstCheck: 1,          // extra, to the first counted verify of a tree nobody had checked before (once per tree)
  newTree: 1,             // add a missing tree (tag number + accurate GPS)
  newTreeSecondFinder: 3, // extra, when a second person finds the same new tree
  correction: 2,          // a "this is wrong" report that others agree with
  movedConfirm: 10,       // stand at a moved tree's reported spot and confirm it is really there
  register: 10,           // after the fact: the City of London register now agrees with your report
  fix: 1,                 // after the fact: your feedback / bug report was fixed
  placeConfirmed: 3,      // after the fact: your "this place is wrong" report was confirmed
};

// Highest threshold first match wins; keep ascending. `coin` is the id of the rank's level coin picture (data/icons/coin/levels/, js/points-currency.js).
const RANKS = [
  { min: 0, name: "Seedling", coin: "seedling" },
  { min: 25, name: "Sapling", coin: "sapling" },
  { min: 60, name: "Woodward", coin: "woodward" },
  { min: 120, name: "Warden", coin: "warden" },
  { min: 250, name: "Verderer", coin: "verderer" },
  { min: 500, name: "Conservator", coin: "conservator" },
  { min: 1000, name: "Master of the Forest", coin: "master-of-the-forest" },
];

// The rank targets before they were raised, in RANKS order. Coins paid under them (unmarked ledger entries,
// community-coins.js) keep the rank they had reached: nobody loses a rank. Mirrored in js/community.js.
const KEPT_RANK_MINS = [0, 5, 20, 50, 100, 250, 500];

// Index into RANKS of the rank those earlier coins had reached (0 is Seedling, nothing to keep).
function keptRankOf(legacyCoins) {
  let index = 0;
  KEPT_RANK_MINS.forEach((min, i) => { if (legacyCoins >= min) index = i; });
  return index;
}

// A reporter further than this from the thing they report is not counted as an independent check.
const NEAR_METRES = 10;
// Places are buildings and GPS is poor beside them, so a place report counts from further away (the app's
// place check zone is the same 40 m).
const PLACE_NEAR_METRES = 40;

// Only the first this-many counted MOVED_CONFIRMED confirmations per tree earn POINTS.movedConfirm (earliest
// report first). Later ones still count towards the tree's `mv` but earn nothing, so minting fresh device
// ids cannot farm the reward.
const MOVED_CONFIRM_PAID_MAX = 2;

// A tree MOVED correction ("I'm standing next to this tree") is made from the true spot, so it is
// checked against the spot it claims, not the listed one: the reporter must be this close to it. The
// register validation uses the same reach for a moved record (community-validation.js).
const MOVED_TO_REPORTED_METRES = 30;

// A tree MOVED claim must also stay within this distance of the tree's position in the register
// (the server looks the position up itself; the browser's own copy of it is never trusted). This is a
// product parameter for the owner to confirm: 3000 m admits a tree the register placed in the wrong
// part of a wood but not a claim from the other side of the Forest.
const MOVED_MAX_METRES = 3000;

// Where a tree MOVED claim (newLat/newLon) may be at all: a box around the Forest. The extent is that of
// data/epping-forest-land.geojson (about 51.553 to 51.738 N, -0.034 to 0.143 E) padded by roughly 5 km
// each side, so it rejects claims from elsewhere on Earth but never a real tree at the Forest's edge.
const FOREST_BOX = { minLat: 51.5, maxLat: 51.79, minLon: -0.11, maxLon: 0.22 };

module.exports = { POINTS, RANKS, KEPT_RANK_MINS, keptRankOf, NEAR_METRES, PLACE_NEAR_METRES, MOVED_TO_REPORTED_METRES, MOVED_MAX_METRES, MOVED_CONFIRM_PAID_MAX, FOREST_BOX };
