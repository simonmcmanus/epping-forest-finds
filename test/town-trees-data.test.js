"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pointInTown } = require("../js/towns.js");
const { buildTownTrees, metresBetween, chunkKey } = require("../scripts/build-town-trees.js");

const ROOT = path.join(__dirname, "..");
const readJson = (file) => JSON.parse(fs.readFileSync(path.join(ROOT, file), "utf8"));

const index = readJson("data/town-trees/index.json");
const chunks = index.chunks.map((entry) => ({ entry, chunk: readJson(`data/town-trees/${entry.file}`) }));
const records = chunks.flatMap(({ chunk }) => chunk.trees);
const towns = readJson("data/towns.json").towns;
const sourceIdsOf = (tree) => tree.sourceIds || [tree.id];
// The towns a tree counts in, by the same borders the build uses.
const townsOf = (tree) => towns.filter((t) => Object.hasOwn(index.towns, t.slug) && pointInTown(t, tree.lon, tree.lat)).map((t) => t.slug);
const veterans = readJson("data/trees/index.json").chunks.flatMap((c) => readJson(c.url).trees)
  .map((t) => ({ lat: t.location.wgs84.latitude, lon: t.location.wgs84.longitude }));

test("every listed chunk is on disk and no other chunk file is", () => {
  const onDisk = fs.readdirSync(path.join(ROOT, "data/town-trees")).filter((f) => f.startsWith("chunk-")).sort();
  assert.deepEqual(index.chunks.map((c) => c.file).sort(), onDisk);
  assert.ok(records.length > 0);
});

test("every tree has an id and keeps its source ids, and no id is used twice", () => {
  const ids = new Set();
  const sourceIds = new Set();
  for (const tree of records) {
    assert.ok(tree.id);
    assert.ok(sourceIdsOf(tree).includes(tree.id), tree.id);
    assert.ok(!ids.has(tree.id), `duplicate id ${tree.id}`);
    ids.add(tree.id);
    for (const source of sourceIdsOf(tree)) {
      assert.ok(!sourceIds.has(source), `source id ${source} appears twice`);
      sourceIds.add(source);
    }
  }
});

test("an ordinary tree always shows a species, never just a genus", () => {
  for (const tree of records.filter((t) => t.kind === "ordinary")) {
    assert.match(tree.species.latin, /^[A-Z][a-z]+ [a-z×]/, tree.id);
    assert.equal(tree.tpo, undefined, tree.id);
  }
});

test("a protected tree always names its TPO record, and its order unless the source gives none", () => {
  for (const tree of records.filter((t) => t.kind !== "ordinary")) {
    assert.equal(tree.kind, "protected", tree.id);
    assert.equal(tree.species, undefined, `${tree.id} shows a species`);
    assert.ok(tree.tpo.reference, tree.id);
    assert.ok(["matched", "order-not-in-snapshot"].includes(tree.tpo.orderStatus), tree.id);
    // A few source records carry no order reference; those are never shown as matched to an order.
    if (!tree.tpo.order) assert.equal(tree.tpo.orderStatus, "order-not-in-snapshot", tree.id);
  }
});

test("every tree lies inside one of the four towns' borders", () => {
  for (const tree of records) assert.ok(townsOf(tree).length >= 1, tree.id);
});

test("no tree sits within 10 m of a veteran register tree", () => {
  const grid = new Map();
  for (const v of veterans) {
    const key = `${Math.floor(v.lat * 1000)}:${Math.floor(v.lon * 1000)}`;
    if (!grid.has(key)) grid.set(key, []);
    grid.get(key).push(v);
  }
  for (const tree of records) {
    for (let i = -1; i <= 1; i += 1) {
      for (let j = -1; j <= 1; j += 1) {
        const near = grid.get(`${Math.floor(tree.lat * 1000) + i}:${Math.floor(tree.lon * 1000) + j}`) || [];
        for (const v of near) assert.ok(metresBetween(tree, v) > 10, `${tree.id} duplicates a veteran tree`);
      }
    }
  }
});

test("town counts and chunk counts match the trees in the chunks", () => {
  const counts = {};
  for (const slug of Object.keys(index.towns)) counts[slug] = { ordinary: 0, protected: 0 };
  for (const tree of records) for (const slug of townsOf(tree)) counts[slug][tree.kind] += 1;
  assert.deepEqual(Object.keys(index.towns).sort(), ["chingford", "leyton", "leytonstone", "walthamstow", "wanstead", "woodford"]);
  assert.deepEqual(index.towns, counts);
  for (const { entry, chunk } of chunks) {
    assert.equal(chunk.count, chunk.trees.length, entry.file);
    assert.equal(entry.count, chunk.trees.length, entry.file);
    for (const tree of chunk.trees) assert.equal(chunkKey(tree.lat, tree.lon), chunk.chunkKey, tree.id);
  }
});

test("both sources carry a licence and attribution to show", () => {
  assert.deepEqual(index.sources.map((s) => s.id), ["gla-public-realm-2025-11", "waltham-forest-tpo"]);
  for (const source of index.sources) {
    for (const key of ["name", "licence", "attribution", "url", "retrieved"]) assert.ok(source[key], `${source.id} ${key}`);
  }
});

test("the protected trees' source carries the council page its order records document", () => {
  const orders = readJson("docs/research/tree-data-2026-12-22/waltham-forest-tpo-orders.json");
  const [documented] = orders.map((order) => order["documentation-url"]);
  assert.equal(index.sources.find((s) => s.id === "waltham-forest-tpo").orderUrl, documented);
});

// --- Dedupe and filter rules on small fixtures ---

const square = { slug: "chingford", bounds: [-0.01, 51.62, 0.01, 51.64], border: [[-0.01, 51.62], [0.01, 51.62], [0.01, 51.64], [-0.01, 51.64]] };
const METRE = 1 / 111320; // degrees of latitude
const gla = (id, northMetres, over = {}) => ({
  uniqueid: id, lat: String(51.63 + northMetres * METRE), lon: "0", taxon_species: "Quercus robur", common_name: "Pedunculate Oak",
  location: "Parks", maintainer: "LB Waltham Forest", age_cat: "Young (0-15)", girth_dbh: "Not recorded", height_m: "4 m", ...over,
});
const tpo = (entity, northMetres, over = {}) => ({
  entity, reference: `TPO_point_ref_${entity}`, "tree-preservation-order": "1/02", quality: "authoritative",
  point: `POINT (0 ${51.63 + northMetres * METRE})`, "end-date": "", ...over,
});
const build = (input) => buildTownTrees({ glaRows: [], tpoRecords: [], orders: [{ reference: "1/02" }], towns: [square], veterans: [], ...input });

test("a public tree within 8 m of a protected point of the same genus is shown once, as protected", () => {
  const { records: out } = build({ glaRows: [gla("1", 0)], tpoRecords: [tpo(9, 6, { genus: "Quercus" })] });
  assert.equal(out.length, 1);
  assert.equal(out[0].kind, "protected");
  assert.equal(out[0].id, "gla:1");
  assert.deepEqual(out[0].sourceIds, ["gla:1", "tpo:9"]);
  assert.equal(out[0].species, null, "a protected tree shows no species");
  assert.equal(out[0].tpo.reference, "TPO_point_ref_9");
  assert.deepEqual(out[0].attributes, { location: "Parks", maintainer: "LB Waltham Forest", ageCategory: "Young (0-15)", heightM: "4 m" });
});

test("closeness alone, a different genus or more than 8 m never makes a public tree protected", () => {
  for (const point of [tpo(9, 3), tpo(9, 3, { genus: "Tilia" }), tpo(9, 9, { genus: "Quercus" })]) {
    const { records: out } = build({ glaRows: [gla("1", 0)], tpoRecords: [point] });
    assert.deepEqual(out.map((t) => t.kind).sort(), ["ordinary", "protected"]);
  }
});

test("a tree within 10 m of a veteran tree is dropped, one further away is kept", () => {
  const { records: out, stats } = build({
    glaRows: [gla("1", 9), gla("2", 12)], tpoRecords: [tpo(9, -9)], veterans: [{ lat: 51.63, lon: 0 }],
  });
  assert.deepEqual(out.map((t) => t.id), ["gla:2"]);
  assert.equal(stats.veteranOverlap.ordinary, 1);
  assert.equal(stats.veteranOverlap.protected, 1);
});

test("ivy, bramble and Japanese knotweed are not trees and are left out", () => {
  const { records: out } = build({
    glaRows: ["Hedera helix", "Rubus fruticosus agg.", "Fallopia japonica"].map((latin, i) => gla(String(i + 1), i * 40, { taxon_species: latin })),
  });
  assert.deepEqual(out, []);
});

test("genus-only trees, ended orders and pointless records are left out; identical rows collapse", () => {
  const { records: out, stats } = build({
    glaRows: [gla("10", 0), gla("2", 0), gla("3", 50, { taxon_species: "Prunus" }), gla("4", 80, { taxon_species: "Unknown Tree Species" })],
    tpoRecords: [tpo(5, 100, { "end-date": "2026-01-01" }), tpo(6, 100, { point: "" }), tpo(7, 200, { "tree-preservation-order": "9/99" })],
  });
  assert.deepEqual(out.map((t) => t.id).sort(), ["gla:2", "tpo:7"]);
  assert.deepEqual(out.find((t) => t.id === "gla:2").sourceIds, ["gla:2", "gla:10"]);
  assert.equal(out.find((t) => t.id === "tpo:7").tpo.orderStatus, "order-not-in-snapshot");
  assert.equal(stats.noSpecies.chingford, 2);
  assert.equal(stats.tpoEnded, 1);
  assert.equal(stats.tpoNoPoint, 1);
});

test("an order whose end date is only the publisher's generic one is still shown as protected", () => {
  const { records: out, stats } = build({
    tpoRecords: [
      tpo(1, 0, { "start-date": "2025-10-30", "end-date": "2025-03-20", notes: "end_date is generic and so not correct" }),
      tpo(2, 50, { "start-date": "2025-10-30", "end-date": "2025-03-20" }),
      tpo(3, 100, { "start-date": "2025-10-30", "end-date": "2026-01-01", notes: "end_date is generic and so not correct" }),
      tpo(4, 150, { "start-date": "2025-10-30", "end-date": "2026-01-01" }),
    ],
  });
  assert.deepEqual(out.map((t) => [t.id, t.kind]), [["tpo:1", "protected"], ["tpo:2", "protected"], ["tpo:3", "protected"]]);
  assert.equal(stats.tpoEnded, 1);
});

test("a reader at the edge of any tree town is close enough to have its trees fetched", () => {
  const { townTreeRingReachesRegion } = require("../js/town-trees.js");
  for (const town of towns.filter((t) => Object.hasOwn(index.towns, t.slug))) {
    for (const [lon, lat] of town.border) assert.ok(townTreeRingReachesRegion(lat, lon, 0), `${town.slug} at ${lat},${lon}`);
  }
});
