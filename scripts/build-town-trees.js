"use strict";

// Builds data/town-trees/ (ordinary public-realm trees and Waltham Forest TPO
// trees for the tree towns, in 0.01-degree chunks) from the committed source
// snapshots in docs/research/tree-data-2026-12-22/. No network; same input,
// same output. Run: npm run build:town-trees
//
// Rules, in order:
//  1. Town membership is recalculated from data/towns.json borders (the
//     snapshot's town_slugs column is ignored).
//  2. A public-realm (GLA) row is kept only with a species name (genus and
//     epithet). Ivy, bramble and Japanese knotweed are not trees and are left out.
//  3. A TPO record without a point is skipped, and so is one whose end date is a
//     real end. The publisher also writes a generic end date (flagged in the
//     record's notes, and earlier than its start date); that order stands.
//  4. GLA rows with the same coordinates (6 dp) and species collapse to one.
//  5. Anything within 10 m of a veteran register tree is dropped.
//  6. A GLA tree within 8 m of a TPO point OF THE SAME GENUS is one protected
//     tree. Closeness alone never confers protection; the current TPO snapshot
//     carries no species, so no real record merges until it does.

const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");
const { pointInTown } = require("../js/towns.js");

const ROOT = path.join(__dirname, "..");
const SOURCE_DIR = path.join(ROOT, "docs/research/tree-data-2026-12-22");
const OUT_DIR = path.join(ROOT, "data/town-trees");
const SNAPSHOT_DATE = "2026-12-22";
const TOWN_SLUGS = ["chingford", "woodford", "wanstead", "leytonstone", "walthamstow", "leyton"];
const VETERAN_METRES = 10;
const TPO_MERGE_METRES = 8;
const NOT_TREES = new Set(["Hedera helix", "Fallopia japonica", "Rubus fruticosus agg."]);
const UNKNOWN_VALUES = new Set(["", "NA", "Not recorded", "Not provided", "Undefined"]);

const SOURCES = [
  {
    id: "gla-public-realm-2025-11",
    name: "London public realm trees (November 2025)",
    licence: "Open Government Licence v3.0",
    attribution: "Greater London Authority / Greenspace Information for Greater London (GiGL)",
    url: "https://data.london.gov.uk/dataset/london-public-realm-trees-2r45m",
    retrieved: SNAPSHOT_DATE,
  },
  {
    id: "waltham-forest-tpo",
    name: "Waltham Forest tree preservation orders (Planning Data; not a definitive register)",
    licence: "Open Government Licence v3.0",
    attribution: "Contains public sector information licensed under the Open Government Licence v3.0. Crown copyright and database right (2026), London Borough of Waltham Forest via MHCLG Planning Data.",
    url: "https://www.planning.data.gov.uk/dataset/tree",
    retrieved: SNAPSHOT_DATE,
  },
];

const round6 = (value) => Number(Number(value).toFixed(6));
const chunkKey = (lat, lon) => `lat${Math.floor(lat * 100)}_lon${Math.floor(lon * 100)}`;
const byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const byId = (a, b) => a.localeCompare(b, "en", { numeric: true });

function metresBetween(a, b) {
  const dy = (a.lat - b.lat) * 111320;
  const dx = (a.lon - b.lon) * 111320 * Math.cos((a.lat * Math.PI) / 180);
  return Math.hypot(dx, dy);
}

/** Points bucketed on a ~100 m grid; near(p, radius) lists those within radius (radius under 60 m). */
function spatialIndex(points) {
  const cells = new Map();
  const cell = (p) => [Math.floor(p.lat * 1000), Math.floor(p.lon * 1000)];
  for (const point of points) {
    const key = cell(point).join(":");
    if (!cells.has(key)) cells.set(key, []);
    cells.get(key).push(point);
  }
  return (p, radius) => {
    const [y, x] = cell(p);
    const found = [];
    for (let i = -1; i <= 1; i += 1) {
      for (let j = -1; j <= 1; j += 1) {
        for (const other of cells.get(`${y + i}:${x + j}`) || []) {
          if (other !== p && metresBetween(p, other) <= radius) found.push(other);
        }
      }
    }
    return found;
  };
}

const known = (value) => {
  const text = String(value || "").trim();
  return UNKNOWN_VALUES.has(text) ? undefined : text;
};

// Whether a TPO record's end date really ends the order (rule 3).
function hasEnded(row) {
  const end = row["end-date"];
  if (!end || /end_date is generic/i.test(row.notes || "")) return false;
  return !(row["start-date"] && end < row["start-date"]);
}

/**
 * The whole filter and dedupe, pure. `towns` are data/towns.json entries,
 * `veterans` are { lat, lon }. A TPO record may carry `genus`.
 */
function buildTownTrees({ glaRows, tpoRecords, orders, towns, veterans }) {
  const wanted = towns.filter((town) => TOWN_SLUGS.includes(town.slug));
  const townsAt = (lat, lon) => wanted.filter((town) => pointInTown(town, lon, lat)).map((town) => town.slug);
  const perTown = () => Object.fromEntries(TOWN_SLUGS.map((slug) => [slug, 0]));
  const stats = {
    noSpecies: perTown(), notATree: perTown(), identicalDuplicates: 0, veteranOverlap: { ordinary: 0, protected: 0 },
    tpoEnded: 0, tpoNoPoint: 0, tpoOutsideTowns: 0, mergedWithTpo: 0,
  };
  const nearVeteran = spatialIndex(veterans);
  const overlapsVeteran = (tree) => nearVeteran(tree, VETERAN_METRES).length > 0;

  const identical = new Map();
  for (const row of [...glaRows].sort((a, b) => byId(a.uniqueid, b.uniqueid))) {
    if (!known(row.lat) || !known(row.lon)) continue;
    const lat = round6(row.lat);
    const lon = round6(row.lon);
    const slugs = townsAt(lat, lon);
    if (!slugs.length) continue;
    const latin = String(row.taxon_species || "").trim();
    if (!/^[A-Z][a-z]+ [a-z×]/.test(latin) || NOT_TREES.has(latin)) {
      const bucket = NOT_TREES.has(latin) ? stats.notATree : stats.noSpecies;
      for (const slug of slugs) bucket[slug] += 1;
      continue;
    }
    const id = `gla:${row.uniqueid}`;
    const key = `${lat},${lon},${latin}`;
    const same = identical.get(key);
    if (same) {
      same.sourceIds.push(id);
      stats.identicalDuplicates += 1;
      continue;
    }
    const attributes = {
      location: known(row.location),
      maintainer: known(row.maintainer),
      ageCategory: known(row.age_cat),
      trunkSize: known(row.girth_dbh),
      heightM: known(row.height_m),
    };
    for (const name of Object.keys(attributes)) if (attributes[name] === undefined) delete attributes[name];
    identical.set(key, {
      id, kind: "ordinary", sourceIds: [id], lat, lon, towns: slugs,
      species: { latin, common: known(row.common_name) || "" }, tpo: null, attributes,
    });
  }

  const ordinary = [...identical.values()].filter((tree) => {
    if (!overlapsVeteran(tree)) return true;
    stats.veteranOverlap.ordinary += 1;
    return false;
  });

  const orderRefs = new Set(orders.map((order) => order.reference));
  const protectedTrees = [];
  for (const row of [...tpoRecords].sort((a, b) => a.entity - b.entity)) {
    if (hasEnded(row)) { stats.tpoEnded += 1; continue; }
    const match = /^POINT\s*\(\s*(-?[\d.]+)\s+(-?[\d.]+)\s*\)$/.exec(row.point || "");
    if (!match) { stats.tpoNoPoint += 1; continue; }
    const lat = round6(match[2]);
    const lon = round6(match[1]);
    const slugs = townsAt(lat, lon);
    if (!slugs.length) { stats.tpoOutsideTowns += 1; continue; }
    const id = `tpo:${row.entity}`;
    const order = row["tree-preservation-order"];
    const tree = {
      id, kind: "protected", sourceIds: [id], lat, lon, towns: slugs, species: null,
      tpo: { reference: row.reference, order, orderStatus: orderRefs.has(order) ? "matched" : "order-not-in-snapshot" },
      attributes: {},
    };
    if (overlapsVeteran(tree)) { stats.veteranOverlap.protected += 1; continue; }
    protectedTrees.push({ tree, genus: row.genus });
  }

  // Closest pairs first, one public tree per order point.
  const nearOrdinary = spatialIndex(ordinary);
  const pairs = [];
  for (const point of protectedTrees) {
    if (!point.genus) continue;
    for (const tree of nearOrdinary(point.tree, TPO_MERGE_METRES)) {
      if (tree.species.latin.split(" ")[0] === point.genus) pairs.push({ tree, point, metres: metresBetween(tree, point.tree) });
    }
  }
  pairs.sort((a, b) => a.metres - b.metres || byId(a.tree.id, b.tree.id) || byId(a.point.tree.id, b.point.tree.id));
  const merged = new Set();
  for (const { tree, point } of pairs) {
    if (tree.kind === "protected" || merged.has(point)) continue;
    // A protected tree shows no species, so the public row's name is not carried over.
    Object.assign(tree, { kind: "protected", species: null, tpo: point.tree.tpo, sourceIds: [...tree.sourceIds, point.tree.id] });
    merged.add(point);
    stats.mergedWithTpo += 1;
  }

  const records = [...ordinary, ...protectedTrees.filter((point) => !merged.has(point)).map((point) => point.tree)]
    .sort((a, b) => byId(a.id, b.id));
  return { records, stats };
}

/** Pairs that could still be one physical tree; reported, never removed. */
function residualNearDuplicates(records) {
  const near = spatialIndex(records);
  const counts = { publicWithin8mOfProtectedPoint: 0, protectedPointsWithSameCoordinates: 0, sameSpeciesWithin2m: 0 };
  const points = new Set();
  for (const tree of records) {
    if (tree.id.startsWith("tpo:")) {
      const key = `${tree.lat},${tree.lon}`;
      if (points.has(key)) counts.protectedPointsWithSameCoordinates += 1;
      points.add(key);
    }
    if (tree.kind !== "ordinary") continue;
    if (near(tree, TPO_MERGE_METRES).some((o) => o.id.startsWith("tpo:"))) counts.publicWithin8mOfProtectedPoint += 1;
    if (near(tree, 2).some((o) => o.species && o.species.latin === tree.species.latin && byId(o.id, tree.id) > 0)) counts.sameSpeciesWithin2m += 1;
  }
  return counts;
}

/** A record as it is written: only what the app reads. A lone source id is the record's own id; empty fields are left out. */
function publishedRecord({ towns, sourceIds, species, tpo, ...record }) {
  return { ...record, ...(sourceIds.length > 1 && { sourceIds }), ...(species && { species }), ...(tpo && { tpo }) };
}

function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') field += c;
      else if (text[i + 1] === '"') { field += '"'; i += 1; }
      else quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i += 1;
      row.push(field); rows.push(row); row = []; field = "";
    } else field += c;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  const [header, ...body] = rows;
  return body.map((values) => Object.fromEntries(header.map((name, i) => [name, values[i]])));
}

function main() {
  const readJson = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
  const veteranDir = path.join(ROOT, "data/trees");
  const veterans = readJson(path.join(veteranDir, "index.json")).chunks
    .flatMap((chunk) => readJson(path.join(ROOT, chunk.url)).trees)
    .map((tree) => ({ lat: Number(tree.location.wgs84.latitude), lon: Number(tree.location.wgs84.longitude) }));
  const orders = readJson(path.join(SOURCE_DIR, "waltham-forest-tpo-orders.json"));
  // The council's page for its orders, when every order record documents the same one.
  const orderUrls = [...new Set(orders.map((order) => order["documentation-url"]).filter(Boolean))];
  const sources = SOURCES.map((source) => (source.id === "waltham-forest-tpo" && orderUrls.length === 1 ? { ...source, orderUrl: orderUrls[0] } : source));
  const { records, stats } = buildTownTrees({
    glaRows: parseCsv(zlib.gunzipSync(fs.readFileSync(path.join(SOURCE_DIR, "gla-redbridge-waltham-forest-2025-11.csv.gz"))).toString("utf8")),
    tpoRecords: readJson(path.join(SOURCE_DIR, "waltham-forest-tpo-tree-records.json")),
    orders,
    towns: readJson(path.join(ROOT, "data/towns.json")).towns,
    veterans,
  });

  const counts = Object.fromEntries(TOWN_SLUGS.map((slug) => [slug, { ordinary: 0, protected: 0 }]));
  const buckets = new Map();
  for (const tree of records) {
    for (const slug of tree.towns) counts[slug][tree.kind] += 1;
    const key = chunkKey(tree.lat, tree.lon);
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(tree);
  }

  fs.rmSync(OUT_DIR, { recursive: true, force: true });
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const chunks = [...buckets.keys()].sort(byText).map((key) => {
    const trees = buckets.get(key);
    const lats = trees.map((t) => t.lat);
    const lons = trees.map((t) => t.lon);
    const bounds = { minLat: Math.min(...lats), maxLat: Math.max(...lats), minLon: Math.min(...lons), maxLon: Math.max(...lons) };
    const file = `chunk-${key}.json`;
    fs.writeFileSync(path.join(OUT_DIR, file), `${JSON.stringify({ chunkKey: key, count: trees.length, bounds, trees: trees.map(publishedRecord) })}\n`);
    return { key, count: trees.length, file };
  });
  const index = { version: 1, generated: SNAPSHOT_DATE, sources, towns: counts, chunks };
  fs.writeFileSync(path.join(OUT_DIR, "index.json"), `${JSON.stringify(index, null, 2)}\n`);

  const bytes = fs.readdirSync(OUT_DIR).reduce((sum, file) => sum + fs.statSync(path.join(OUT_DIR, file)).size, 0);
  console.log(JSON.stringify({ trees: records.length, towns: counts, dropped: stats, residual: residualNearDuplicates(records), chunks: chunks.length, bytes }, null, 2));
}

module.exports = { publishedRecord, buildTownTrees, metresBetween, chunkKey };

if (require.main === module) main();
