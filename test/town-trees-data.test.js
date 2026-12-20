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

test("town trees: OpenStreetMap trees total 1857 with the expected per-town counts", () => {
  const osm = trees.filter((t) => t.source === "osm");
  assert.equal(osm.length, 1857);
  const byTown = {};
  for (const t of osm) byTown[t.town] = (byTown[t.town] || 0) + 1;
  assert.deepEqual(byTown, { leytonstone: 800, wanstead: 391, woodford: 500, "theydon-bois": 144, epping: 22 });
  assert.equal(index.sources.osm.recordCount, 1857);
});

test("town trees: Waltham Forest has 385 protected trees, 344 current", () => {
  const wf = trees.filter((t) => t.source === "waltham-forest");
  assert.equal(wf.length, 385);
  assert.equal(wf.filter((t) => t.current).length, 344);
  assert.equal(index.sources["waltham-forest"].recordCount, 385);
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
  assert.equal(chunks.reduce((s, c) => s + c.entry.count, 0), 1857 + 385);
});

test("town trees: every tree id is unique across the whole index, including trees shared by two towns", () => {
  const ids = trees.map((t) => t.id);
  assert.equal(new Set(ids).size, ids.length);
  const osmIds = {};
  for (const t of trees.filter((x) => x.source === "osm")) {
    const raw = t.id.split(":").pop();
    (osmIds[raw] = osmIds[raw] || []).push(t);
  }
  const shared = Object.values(osmIds).filter((list) => list.length > 1);
  assert.equal(shared.length, 7);
  for (const list of shared) assert.equal(new Set(list.map((t) => t.id)).size, list.length);
});

test("town trees: the committed data/town-trees is exactly a fresh build", () => {
  const committed = path.join(ROOT, "data", "town-trees");
  const wanted = fs.readdirSync(outDir).sort();
  assert.deepEqual(fs.readdirSync(committed).filter((f) => /^(chunk-|index\.json)/.test(f)).sort(), wanted);
  for (const f of wanted) {
    assert.ok(fs.readFileSync(path.join(committed, f)).equals(fs.readFileSync(path.join(outDir, f))), `${f} is stale: run npm run build:town-trees`);
  }
});
