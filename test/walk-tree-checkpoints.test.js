const test = require("node:test");
const assert = require("node:assert/strict");
const data = require("../data/walk-checkpoints.json");
const { checkpointsFor } = require("../js/walk-checkpoints.js");

const MIN_SPACING_M = 1600; // about 20 minutes at a steady 80 m/min
const MAX_DETOUR_M = 30;
const earning = data.checkpoints.filter((cp) => cp.feature && cp.feature.points);
const walks = [...new Set(earning.map((cp) => cp.walk))];

test("trail walks have tree checkpoints a walker can verify for points", () => {
  assert.ok(walks.length >= 9, `only ${walks.length} walks have a verifiable tree`);
  for (const cp of earning) assert.equal(cp.feature.points, 10, `${cp.walk}#${cp.order} earns 10 points`);
});

test("consecutive tree checkpoints on a walk are at least 20 minutes (1600 m) apart along the route", () => {
  for (const walk of walks) {
    const trees = checkpointsFor(walk, data).filter((cp) => cp.feature.points);
    for (let i = 1; i < trees.length; i++) {
      assert.ok(trees[i].alongM - trees[i - 1].alongM >= MIN_SPACING_M, `${walk}: trees ${i} and ${i + 1} are ${trees[i].alongM - trees[i - 1].alongM} m apart`);
    }
  }
});

test("every tree checkpoint names its tree with a tag and a fact, and is within 30 m of the route", () => {
  for (const cp of earning) {
    const f = cp.feature;
    const id = `${cp.walk}#${cp.order}`;
    assert.equal(f.type, "veteran-tree", id);
    assert.match(f.tag || "", /^T-\d+$/, `${id} has a tag`);
    assert.equal(f.tag, `T-${f.recordNumber}`, `${id} tag is its register record number`);
    assert.ok(typeof f.info === "string" && f.info.includes(f.name), `${id} has info naming the tree`);
    assert.ok(!f.latin || f.info.includes(f.latin), `${id} info gives the Latin name`);
    assert.ok(!(f.girthMetres > 0) || f.info.includes(`${f.girthMetres} m`), `${id} info gives the girth`);
    assert.ok(f.treeOffsetM <= MAX_DETOUR_M, `${id} detour ${f.treeOffsetM} m`);
  }
});

test("a tree is a checkpoint once per walk", () => {
  for (const walk of walks) {
    const numbers = checkpointsFor(walk, data).filter((cp) => cp.feature.points).map((cp) => cp.feature.recordNumber);
    assert.equal(new Set(numbers).size, numbers.length, walk);
  }
});
