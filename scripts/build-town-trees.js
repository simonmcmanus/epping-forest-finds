const fs = require("fs");
const path = require("path");

const ROOT = process.cwd();
const SOURCE_DIR = path.join(ROOT, "data", "town-trees", "source");
const OSM_CSV = "osm-trees-by-town.csv";
const WF_CSV = "waltham-forest-protected-trees-leytonstone.csv";
const TILE_SIZE_DEGREES = 0.01;

function outDirFromArgs() {
  const i = process.argv.indexOf("--out");
  return i > -1 ? path.resolve(process.argv[i + 1]) : path.join(ROOT, "data", "town-trees");
}

function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field); field = "";
      if (row.length > 1 || row[0] !== "") rows.push(row);
      row = [];
    } else field += c;
  }
  if (field !== "" || row.length) { row.push(field); rows.push(row); }
  const header = rows.shift();
  return rows.map((r) => Object.fromEntries(header.map((h, k) => [h, (r[k] || "").trim()])));
}

function readCsv(name) {
  return parseCsv(fs.readFileSync(path.join(SOURCE_DIR, name), "utf8"));
}

function tileKey(lat, lon) {
  return `lat${Math.floor(lat / TILE_SIZE_DEGREES)}_lon${Math.floor(lon / TILE_SIZE_DEGREES)}`;
}

function emptyBounds() {
  return { minLat: Infinity, maxLat: -Infinity, minLon: Infinity, maxLon: -Infinity };
}

function expand(b, lat, lon) {
  b.minLat = Math.min(b.minLat, lat);
  b.maxLat = Math.max(b.maxLat, lat);
  b.minLon = Math.min(b.minLon, lon);
  b.maxLon = Math.max(b.maxLon, lon);
}

function rounded(b) {
  const r = (n) => Number(n.toFixed(7));
  return { minLat: r(b.minLat), maxLat: r(b.maxLat), minLon: r(b.minLon), maxLon: r(b.maxLon) };
}

function osmTree(row) {
  const tree = {
    id: `osm:${row.town}:${row.osm_id}`,
    source: "osm",
    town: row.town,
    lat: Number(row.lat),
    lon: Number(row.lon),
  };
  if (row.leaf_type) tree.leafType = row.leaf_type;
  if (row.denotation) tree.denotation = row.denotation;
  const species = row.species || row["species:en"];
  if (species) tree.species = species;
  if (row.species) tree.latinName = row.species;
  if (species && row["species:en"]) tree.commonName = row["species:en"];
  if (species && row.species_source === "gla") tree.speciesSource = "gla";
  if (row["genus:en"]) tree.genus = row["genus:en"];
  return tree;
}

function wfTree(row) {
  const tree = {
    id: `tpo:${row.reference}`,
    source: "waltham-forest",
    town: row.town,
    lat: Number(row.lat),
    lon: Number(row.lon),
    reference: row.reference,
    tpoReference: row.tpo,
    current: row.end_date === "",
  };
  if (row.address) tree.address = row.address;
  if (/^\d{4}-\d{2}-\d{2}$/.test(row.order_date)) tree.orderDate = row.order_date;
  return tree;
}

function main() {
  const outDir = outDirFromArgs();
  const osm = readCsv(OSM_CSV).map(osmTree);
  const wf = readCsv(WF_CSV).map(wfTree);
  const all = osm.concat(wf).filter((t) => Number.isFinite(t.lat) && Number.isFinite(t.lon));

  const buckets = new Map();
  const global = emptyBounds();
  const townCounts = {};
  for (const t of all) {
    const key = tileKey(t.lat, t.lon);
    if (!buckets.has(key)) buckets.set(key, { key, trees: [], bounds: emptyBounds() });
    const b = buckets.get(key);
    b.trees.push(t);
    expand(b.bounds, t.lat, t.lon);
    expand(global, t.lat, t.lon);
    const tc = (townCounts[t.town] = townCounts[t.town] || { osm: 0, "waltham-forest": 0 });
    tc[t.source] += 1;
  }

  fs.mkdirSync(outDir, { recursive: true });
  for (const f of fs.readdirSync(outDir)) {
    if (/^(chunk-|index\.json)/.test(f)) fs.unlinkSync(path.join(outDir, f));
  }

  const dataset = "Town Trees";
  const chunks = Array.from(buckets.values())
    .sort((a, b) => a.key.localeCompare(b.key))
    .map((bucket) => {
      bucket.trees.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
      const fileName = `chunk-${bucket.key}.json`;
      const chunk = {
        dataset,
        chunkKey: bucket.key,
        count: bucket.trees.length,
        bounds: rounded(bucket.bounds),
        trees: bucket.trees,
      };
      fs.writeFileSync(path.join(outDir, fileName), `${JSON.stringify(chunk)}\n`);
      return { key: bucket.key, url: `data/town-trees/${fileName}`, count: chunk.count, bounds: chunk.bounds };
    });

  const sortedTowns = Object.fromEntries(Object.keys(townCounts).sort().map((k) => [k, townCounts[k]]));
  const index = {
    dataset,
    note: "Separate from the Veteran Tree Register in data/trees/.",
    sources: {
      osm: {
        name: "OpenStreetMap natural=tree points",
        file: `data/town-trees/source/${OSM_CSV}`,
        licence: "Open Database License (ODbL) 1.0",
        attribution: "Contains OpenStreetMap data © OpenStreetMap contributors, available under the Open Database License.",
        recordCount: osm.length,
      },
      "waltham-forest": {
        name: "Waltham Forest tree preservation order points (Leytonstone)",
        file: `data/town-trees/source/${WF_CSV}`,
        licence: "Open Government Licence v3.0",
        attribution: "Contains public sector information licensed under the Open Government Licence v3.0. © London Borough of Waltham Forest.",
        recordCount: wf.length,
      },
    },
    recordCount: chunks.reduce((s, c) => s + c.count, 0),
    towns: sortedTowns,
    tileSizeDegrees: TILE_SIZE_DEGREES,
    bounds: rounded(global),
    chunks,
  };
  fs.writeFileSync(path.join(outDir, "index.json"), `${JSON.stringify(index)}\n`);
  console.log(`Wrote ${chunks.length} town tree chunks for ${index.recordCount.toLocaleString()} records.`);
}

main();
