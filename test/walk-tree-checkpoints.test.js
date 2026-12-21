"use strict";

// Every tree checkpoint on a walk is a tree the walker can verify, so it must carry a real tag number.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const data = require("../data/walk-checkpoints.json");

const register = new Map();
for (const file of fs.readdirSync(path.join(__dirname, "..", "data", "trees"))) {
  if (!/^chunk-.*\.json$/.test(file)) continue;
  for (const tree of require(`../data/trees/${file}`).trees) register.set(String(tree.recordNumber), tree);
}

function hasRealTag(tree) {
  const text = String(tree && tree.tagNumber != null ? tree.tagNumber : "").trim();
  return Boolean(text) && Number(text) !== 0 && !/^no\s*tag/i.test(text);
}

test("every veteran-tree checkpoint on a walk is a register tree with a real tag number", () => {
  const trees = data.checkpoints.filter((cp) => cp.feature.type === "veteran-tree");
  assert.ok(trees.length > 0);
  for (const cp of trees) {
    const tree = register.get(String(cp.feature.recordNumber));
    assert.ok(tree, `${cp.walk}#${cp.order} is in the register`);
    assert.ok(hasRealTag(tree), `${cp.walk}#${cp.order} (record ${cp.feature.recordNumber}) has tag ${JSON.stringify(tree.tagNumber)}`);
  }
});
