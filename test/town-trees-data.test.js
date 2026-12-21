const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");

const ROOT = path.join(__dirname, "..");
const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "town-trees-"));
execFileSync("node", [path.join(ROOT, "scripts", "build-town-trees.js"), "--out", outDir], { cwd: ROOT });

const index = JSON.parse(fs.readFileSync(path.join(outDir, "index.json"), "utf8"));
const chunks = index.chunks.map((entry) => ({
  entry,
  data: JSON.parse(fs.readFileSync(path.join(outDir, path.basename(entry.url)), "utf8")),
}));
const trees = chunks.flatMap((c) => c.data.trees);

// Counts below come from the current borders in data/towns.json: each tree is
// assigned once, to the first of epping, theydon-bois, woodford, wanstead,
// leytonstone (file order) whose border contains it.
test("town trees: OpenStreetMap trees total 2915 with the expected per-town counts", () => {
  const osm = trees.filter((t) => t.source === "osm");
  assert.equal(osm.length, 2915);
  const byTown = {};
  for (const t of osm) byTown[t.town] = (byTown[t.town] || 0) + 1;
  assert.deepEqual(byTown, { leytonstone: 1992, wanstead: 468, woodford: 289, "theydon-bois": 144, epping: 22 });
  assert.equal(index.sources.osm.recordCount, 2915);
});

test("town trees: 1199 Leytonstone trees gained a species from the GLA public realm data, and Wanstead gained none", () => {
  const withSpecies = (town) => trees.filter((t) => t.source === "osm" && t.town === town && t.species).length;
  const osmSpecies = trees.filter((t) => t.source === "osm" && t.species).length;
  // 10 OpenStreetMap trees already named a species before the merge.
  assert.equal(osmSpecies, 1199 + 10);
  assert.ok(withSpecies("leytonstone") >= 1199);
  // Platanus hispanica trees in Leytonstone: species now shown for a tree OpenStreetMap had no species for.
  const tree = trees.find((t) => t.id === "osm:leytonstone:10176224204");
  assert.equal(tree.species, "Platanus hispanica");
  // Only the merged species are marked as GLA; the 10 OpenStreetMap-named species are not.
  assert.equal(trees.filter((t) => t.speciesSource === "gla").length, 1199);
  assert.ok(trees.every((t) => t.speciesSource !== "gla" || (t.source === "osm" && t.town === "leytonstone" && t.species)));
});

test("town trees: Waltham Forest has 269 protected trees, 233 current, all inside the Leytonstone border", () => {
  const wf = trees.filter((t) => t.source === "waltham-forest");
  assert.equal(wf.length, 269);
  assert.equal(wf.filter((t) => t.current).length, 233);
  assert.equal(index.sources["waltham-forest"].recordCount, 269);
  assert.ok(wf.every((t) => t.town === "leytonstone"));
});

test("town trees: every tree sits inside the index bounds with unique ids per town", () => {
  const b = index.bounds;
  for (const t of trees) {
    assert.ok(Number.isFinite(t.lat) && Number.isFinite(t.lon), t.id);
    assert.ok(t.lat >= b.minLat && t.lat <= b.maxLat && t.lon >= b.minLon && t.lon <= b.maxLon, t.id);
  }
  assert.equal(new Set(trees.map((t) => `${t.town}/${t.id}`)).size, trees.length);
});

test("town trees: every chunk file count matches its index entry", () => {
  for (const { entry, data } of chunks) {
    assert.equal(data.trees.length, entry.count, entry.key);
    assert.equal(data.count, entry.count, entry.key);
  }
  assert.equal(chunks.reduce((s, c) => s + c.entry.count, 0), 2915 + 269);
});

test("town trees: every tree id is unique across the whole index, so no tree is listed under two towns", () => {
  const ids = trees.map((t) => t.id);
  assert.equal(new Set(ids).size, ids.length);
  const osmIds = {};
  for (const t of trees.filter((x) => x.source === "osm")) {
    const raw = t.id.split(":").pop();
    (osmIds[raw] = osmIds[raw] || []).push(t);
  }
  const shared = Object.values(osmIds).filter((list) => list.length > 1);
  assert.equal(shared.length, 0);
});

test("town trees: the committed data/town-trees is exactly a fresh build", () => {
  const committed = path.join(ROOT, "data", "town-trees");
  const wanted = fs.readdirSync(outDir).sort();
  assert.deepEqual(fs.readdirSync(committed).filter((f) => /^(chunk-|index\.json)/.test(f)).sort(), wanted);
  for (const f of wanted) {
    assert.ok(fs.readFileSync(path.join(committed, f)).equals(fs.readFileSync(path.join(outDir, f))), `${f} is stale: run npm run build:town-trees`);
  }
});
