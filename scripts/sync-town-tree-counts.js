#!/usr/bin/env node
// Writes each town's `treeCount` (the veteran trees inside its border, the same first-town-in-file-order rule as a place) into
// data/towns.json, so the About tab's Trees tile needs no tree data at load. `--check` only reports drift (test/towns.test.js runs it).
const fs = require("fs");
const path = require("path");
const { townForPoint } = require("../js/towns.js");

const ROOT = path.join(__dirname, "..");
const TOWNS_FILE = path.join(ROOT, "data", "towns.json");
const TREE_DIR = path.join(ROOT, "data", "trees");

/** Map<town slug, count> of the register's trees by the town whose border holds them (every town present, 0 when empty). */
function treeCountsByTown(towns, treeDir = TREE_DIR) {
  const counts = new Map(towns.map((town) => [town.slug, 0]));
  for (const file of fs.readdirSync(treeDir).filter((name) => /^chunk-.*\.json$/.test(name))) {
    for (const tree of JSON.parse(fs.readFileSync(path.join(treeDir, file), "utf8")).trees || []) {
      const point = tree.location && tree.location.wgs84;
      if (!point) continue;
      const town = townForPoint(towns, Number(point.longitude), Number(point.latitude));
      if (town) counts.set(town.slug, counts.get(town.slug) + 1);
    }
  }
  return counts;
}

/** data/towns.json's text with each town's `"treeCount":N,` set right after its slug (the file's own compact layout is kept). */
function withTreeCounts(text, counts) {
  let out = text;
  for (const [slug, count] of counts) {
    const pattern = new RegExp(`("slug":"${slug}",)(?:"treeCount":\\d+,)?`);
    if (!pattern.test(out)) throw new Error(`towns.json has no town "${slug}"`);
    out = out.replace(pattern, `$1"treeCount":${count},`);
  }
  return out;
}

function main() {
  const text = fs.readFileSync(TOWNS_FILE, "utf8");
  const { towns } = JSON.parse(text);
  const next = withTreeCounts(text, treeCountsByTown(towns));
  if (process.argv.includes("--check")) {
    if (next !== text) { console.error("data/towns.json treeCount is out of date: run npm run sync:tree-counts"); process.exit(1); }
    return;
  }
  if (next !== text) fs.writeFileSync(TOWNS_FILE, next);
}

if (require.main === module) main();
module.exports = { treeCountsByTown, withTreeCounts };
