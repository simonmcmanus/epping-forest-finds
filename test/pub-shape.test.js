// What a painted pub's 3D shape can be made of (scripts/lib/pub-shape.js).
const test = require("node:test");
const assert = require("node:assert/strict");
const { faces } = require("../scripts/lib/pub-shape.js");

/* three pictures, each 100 by 100 and laid side by side */
const VIEWS = Object.fromEntries(["front", "side", "back"].map((view, i) => [view, { box: [0, 0, 100, 100], at: [i * 100, 0], scale: 1 }]));
const face = { wall: [20, 80], eave: 60, base: 100, ridge: 40, roof: [20, 80], ridgeRoof: [20, 80] };
const HOUSE = { front: face, back: face, side: { wall: [30, 70], base: 100, eaves: [60, 60], apex: [50, 40] } };
const shape = (more) => faces({ ...HOUSE, ...more }, VIEWS, [300, 100]);
const corners = (made) => made.faces.flatMap(([, ...all]) => Array.from({ length: all.length / 5 }, (_, i) => all.slice(i * 5, i * 5 + 3)));

test("a pub's wing or verandah stands out beside its walls, lower than they are", () => {
  const plain = shape({});
  const winged = shape({ blocks: [{ x: [80, 100], eave: 80, top: 70 }] });
  assert.equal(plain.wide, 0.6);
  assert.equal(winged.wide, 1, "it reaches as far as it is painted");
  const beyond = corners(winged).filter(([x]) => x > 0.31);
  assert.equal(Math.max(...beyond.map(([, y]) => y)), 0.3);
  assert.equal(Math.min(...beyond.map(([, y]) => y)), 0);
});

test("a tall gable stands as high as it is painted, above the main ridge", () => {
  const gable = { left: [30, 60], apex: [50, 10], right: [70, 60] };
  assert.equal(shape({ front: { ...face, gables: [gable] } }).high, 0.6, "else it stops at the ridge");
  assert.equal(shape({ front: { ...face, gables: [{ ...gable, tall: true }] } }).high, 0.9);
});

test("a pub's turret stands at its front, not on the ridge in the middle", () => {
  const made = shape({ chimneys: [{ x: [20, 30], top: 5, foot: 60, z: 1 }] });
  const top = corners(made).filter(([, y]) => y === 0.95);
  const deep = Math.max(...corners(shape({})).filter(([, y]) => y === 0).map(([, , z]) => z));
  assert.equal(Math.max(...top.map(([, , z]) => z)), deep);
});

test("a flat-roofed pub is as deep as its side picture, whatever that says of an apex", () => {
  const flat = (apex) => shape({ flat: true, front: { ...face, ridge: 60 }, side: { ...HOUSE.side, apex: [50, apex] } }).deep;
  assert.equal(flat(40), 0.4);
  assert.equal(flat(10), 0.4);
});

test("a tiled roof repeats its patch of tiles near its own size, and is not one patch stretched over the whole slope", () => {
  const roofed = (tiled) => shape({ front: { ...face, roofPatch: [30, 40, 40, 50], tiled } });
  // the same ground covered, from the same patch of the picture
  assert.deepEqual([roofed(true).wide, roofed(true).deep], [roofed(false).wide, roofed(false).deep]);
  // The front slope: all of it in front of the ridge and above the walls' eaves, less their overhang.
  const slope = (made) => made.faces.map(([, ...all]) => Array.from({ length: all.length / 5 }, (_, i) => all.slice(i * 5, i * 5 + 5)))
    .filter((corners) => corners.every(([, y, z]) => y > 0.33 && z >= 0));
  assert.equal(slope(roofed(false)).length, 1);
  const tiles = slope(roofed(true));
  assert.ok(tiles.length > 1, `${tiles.length} tiles`);
  // every tile is painted with the whole of the patch, and nothing outside it
  for (const tile of tiles) {
    assert.deepEqual([...new Set(tile.map(([, , , u]) => u))].sort(), [0.1, 0.1333]);
    assert.deepEqual([...new Set(tile.map(([, , , , v]) => v))].sort(), [0.4, 0.5]);
  }
});

test("a flat roof is painted with the front picture's patch of roof", () => {
  const made = shape({ flat: true, front: { ...face, ridge: 60, roofPatch: [30, 70, 40, 80] } });
  const top = made.faces.map(([, ...all]) => Array.from({ length: all.length / 5 }, (_, i) => all.slice(i * 5, i * 5 + 5))).find((f) => f.every(([, y]) => y === 0.4));
  assert.deepEqual([...new Set(top.map(([, , , u]) => u))], [0.1, 0.1333]);
});

test("words painted on a pub's end wall read the right way round at both ends", () => {
  const ends = (lettered) => {
    const made = shape({ side: { ...HOUSE.side, lettered } });
    return [-0.3, 0.3].map((x) => {
      const corners = made.faces.map(([, ...all]) => Array.from({ length: all.length / 5 }, (_, i) => all.slice(i * 5, i * 5 + 5))).find((f) => f.length === 5 && f.every((c) => c[0] === x));
      /* seen from outside, the viewer's right is the front at the left end and the back at the right end */
      const across = (c) => (x < 0 ? c[2] : -c[2]);
      const [a, b] = [...corners].sort((p, q) => across(p) - across(q)).filter((c) => c[1] === 0);
      return b[3] > a[3];
    });
  };
  assert.deepEqual(ends(true), [true, true]);
  assert.deepEqual(ends(false), [true, false]);
});

test("an off-centre gable peak on a lettered end wall shows its painted tip at both ends", () => {
  const made = shape({ side: { ...HOUSE.side, apex: [45, 40], lettered: true } });
  const tips = [-0.3, 0.3].map((x) => made.faces.map(([, ...all]) => Array.from({ length: all.length / 5 }, (_, i) => all.slice(i * 5, i * 5 + 5)))
    /* the end wall: the five corners that all stand on that side */
    .find((f) => f.length === 5 && f.every((c) => c[0] === x)).find((c) => c[2] === 0));
  /* the side picture starts 100 along the packed 300 */
  assert.deepEqual(tips.map((c) => c[3]), [0.4833, 0.4833]);
});

test("a parapet or lettered crest that stands above a pub's eaves is drawn to its own height, not cut off at them", () => {
  const crest = { top: 30 };
  const made = shape({ front: { ...face, crest } });
  assert.equal(made.high, 0.7, "the front wall goes up to the crest");
  const narrow = corners(shape({ front: { ...face, crest: { top: 30, x: [40, 60] } } })).filter(([, y]) => y === 0.7);
  assert.equal(Math.max(...narrow.map(([x]) => Math.abs(x))), 0.1, "only as wide as it is painted");
  const flatPub = shape({ flat: true, side: { ...HOUSE.side, eaves: [60, 60], crest: { top: 30 } } });
  assert.ok(flatPub.high > 0.4, "and so does an end wall's");
});

test("a wing's roof can be painted from a patch of tiles picked for it", () => {
  const wing = { x: [80, 100], eave: 80, top: 70 };
  const places = (block) => new Set(shape({ blocks: [block] }).faces.flatMap(([, ...all]) => Array.from({ length: all.length / 5 }, (_, i) => `${all[i * 5 + 3]} ${all[i * 5 + 4]}`)));
  assert.ok(places({ ...wing, patch: [31, 41, 39, 49] }).has("0.1033 0.41"));
  assert.ok(!places(wing).has("0.1033 0.41"));
});

test("a single-storey hall can be drawn lower than a pub usually is", () => {
  assert.equal(shape({ size: 0.45 }).size, 0.45);
  assert.equal("size" in shape({}), false);
});

test("a hipped roof that stops at a flat top is closed there, with no hole to see into", () => {
  const eaves = { ...face, roof: [20, 80], ridgeRoof: [35, 65] };
  const hip = { hipped: true, front: eaves, back: eaves, side: { wall: [30, 70], base: 100, eaves: [60, 60], ridge: 40, roof: [30, 70], ridgeRoof: [40, 60] } };
  const top = (made) => made.faces.filter(([, ...all]) => Array.from({ length: all.length / 5 }, (_, i) => all[i * 5 + 1]).every((y) => y === 0.6));
  assert.equal(top(shape(hip)).length, 1);
  assert.equal(top(shape({ ...hip, side: { ...hip.side, ridgeRoof: [50, 50] } })).length, 0, "a ridge needs none");
});
