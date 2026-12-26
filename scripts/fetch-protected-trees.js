#!/usr/bin/env node
"use strict";
// Takes the species of the protected trees of the Essex towns from Epping Forest District Council's Tree Preservation Order
// layer and writes places-map/data/protected-trees.json, which scripts/build-places-towns.js reads. Then run
// node scripts/build-places-towns.js loughton epping buckhurst-hill theydon-bois waltham-abbey high-beach
//
//   node scripts/fetch-protected-trees.js
//
// Only the species and the place, rounded, are asked for and kept. No address, order reference or date. A group's outline is
// kept roughened, to about 10 m, so that it does not trace anyone's boundary.

const fs = require("node:fs");
const path = require("node:path");
const { simplerRing } = require("./build-places-towns.js");

const ROOT = path.join(__dirname, "..");
const OUT = path.join(ROOT, "places-map/data/protected-trees.json");
const ESSEX = ["loughton", "epping", "buckhurst-hill", "theydon-bois", "waltham-abbey", "high-beach"];
const LAYER = "https://services-eu1.arcgis.com/SDWAhoV6ICvQHz6h/arcgis/rest/services/Policies_Map_Web_Version_view/FeatureServer/49/query";

// The layer's short names, each as far as it can be read with confidence. What is not here (MIX, WEEPING, RED, SWEET,
// CHESTNUT, an address) is left out
const LATIN = new Map(Object.entries({
  OAK: "Quercus", "FAS OAK": "Quercus robur", HOLM: "Quercus ilex", TURKEY: "Quercus cerris",
  HORSE: "Aesculus hippocastanum", INDIANHC: "Aesculus indica", BUCKEYE: "Aesculus",
  HORNBEAM: "Carpinus betulus", BEECH: "Fagus sylvatica", COPPB: "Fagus sylvatica",
  LIME: "Tilia", ASH: "Fraxinus excelsior", ALDER: "Alnus", ELM: "Ulmus", ZELKOVA: "Zelkova",
  SYCAMORE: "Acer pseudoplatanus", SYCA: "Acer pseudoplatanus", FIELDM: "Acer campestre", MAPLE: "Acer",
  "NORWAY MAP": "Acer platanoides", "CAP MAPLE": "Acer cappadocicum", "SIL MAPLE": "Acer saccharinum",
  LONDON: "Platanus × hispanica", BIRCH: "Betula", SILVER: "Betula pendula", POPLAR: "Populus", WILLOW: "Salix", GOATW: "Salix caprea",
  PINE: "Pinus", "SCOTS PINE": "Pinus sylvestris", CORS: "Pinus nigra", CEDAR: "Cedrus", DEODAR: "Cedrus deodara",
  "ATLAS CED": "Cedrus atlantica", LEB: "Cedrus libani", YEW: "Taxus baccata", HOLLY: "Ilex aquifolium",
  REDWOOD: "Sequoia", SEQ: "Sequoia", WELLING: "Sequoiadendron giganteum", "SWAMP CYP": "Taxodium distichum",
  LAWSON: "Chamaecyparis lawsoniana", "LEY CYP": "Cuprocyparis leylandii", CYPRESS: "Cupressus", "W RED CED": "Thuja plicata",
  SPRUCE: "Picea", "NOR SPRUCE": "Picea abies", LARCH: "Larix", MONKEY: "Araucaria araucana",
  CHERRY: "Prunus", "ORN CHERRY": "Prunus", CHERRYPLUM: "Prunus cerasifera", PLUM: "Prunus", BIRD: "Prunus padus",
  HAWTHORN: "Crataegus", "CRAB APPLE": "Malus sylvestris", PEAR: "Pyrus", MULBERRY: "Morus", WHITEBEAM: "Sorbus aria", ROWAN: "Sorbus aucuparia",
  HAZEL: "Corylus avellana", WALNUT: "Juglans", ROBINIA: "Robinia pseudoacacia", "HONEY LOCU": "Gleditsia triacanthos",
  "BAY LAUREL": "Laurus nobilis", EUCALYPTUS: "Eucalyptus", GINKGO: "Ginkgo biloba", MAGNOLIA: "Magnolia", CATALPA: "Catalpa",
  TUL: "Liriodendron tulipifera", SGUM: "Liquidambar styraciflua", HEAVEN: "Ailanthus altissima", JUDAS: "Cercis siliquastrum",
  "PERSIAN IR": "Parrotia persica", "WING NUT": "Pterocarya",
}));

// "8 PINE" is eight pines, "1 OAK" one oak, "0 OAK" oaks not counted. Null for two kinds at once or one that cannot be read
function readSpecies(value) {
  const found = /^(\d+)\s+([A-Z][A-Z ]*)$/.exec(String(value || "").trim().toUpperCase());
  const latin = found && LATIN.get(found[2].replace(/\s+/g, " "));
  return latin ? { count: Number(found[1]), latin } : null;
}

const inside = ([x, y], ring) => ring.reduce((odd, [a, b], i) => { const [c, d] = ring[(i || ring.length) - 1]; return b > y !== d > y && x < ((c - a) * (y - b)) / (d - b) + a ? !odd : odd; }, false);
const signed = (p) => p.reduce((s, [x, y], i) => { const [a, b] = p[(i + 1) % p.length]; return s + x * b - a * y; }, 0) / 2;
function middle(ring) {
  const [x0, y0] = ring[0];
  const p = ring.map(([x, y]) => [x - x0, y - y0]);
  const a = signed(p);
  if (!a) return ring[0];
  const c = [0, 0];
  p.forEach(([x, y], i) => { const [u, v] = p[(i + 1) % p.length]; const k = x * v - u * y; c[0] += (x + u) * k; c[1] += (y + v) * k; });
  return [x0 + c[0] / (6 * a), y0 + c[1] / (6 * a)];
}
const fine = (q) => q.map((v) => Math.round(v * 1e5));
/* An outline without what is finer than about 10 m, and its corners to 4 decimal places (still counted in hundred-thousandths).
   One too small to have a shape left is the box of that grid round it, so that the group is not lost */
function rough(ring) {
  // about alike both ways: a step east is some 0.62 of one north, and 9 north are 10 m
  const flat = ring.map(([x, y]) => [x * 1e5 * 0.62, y * 1e5]);
  const kept = new Set(simplerRing(flat, 9));
  const p = ring.filter((_, i) => kept.has(flat[i])).map((q) => q.map((v) => Math.round(v * 1e4) * 10))
    .filter((q, i, all) => `${q}` !== `${all[(i || all.length) - 1]}`);
  if (p.length > 2 && signed(p.map(([x, y]) => [x - p[0][0], y - p[0][1]]))) return p;
  const [xs, ys] = [0, 1].map((k) => ring.map((q) => q[k] * 1e4));
  const [w, s, e, n] = [Math.floor(Math.min(...xs)), Math.floor(Math.min(...ys)), Math.ceil(Math.max(...xs)), Math.ceil(Math.max(...ys))].map((v) => v * 10);
  return [[w, s], [e, s], [e, n], [w, n]];
}
const byPlace = (a, b) => a[0] - b[0] || a[1] - b[1] || (a[2] < b[2] ? -1 : a[2] > b[2] ? 1 : 0);

/* `towns`: each with its `border`, [lon, lat] round it. One tree by itself is [lon, lat, latin] at the middle of its outline;
   a group is [latin, [lon, lat, dlon, dlat, ...]], its rough outline; all in hundred-thousandths of a degree */
function snapshot(features, towns) {
  const trees = [], groups = [];
  const onTowns = (q) => towns.some((t) => inside(q, t.border));
  for (const { attributes, geometry } of features) {
    const read = readSpecies(attributes.FIELD2);
    if (!read || !geometry?.rings?.length) continue;
    if (read.count === 1) {
      const at = middle(geometry.rings[0].slice(0, -1));
      if (onTowns(at)) trees.push([...fine(at), read.latin]);
      continue;
    }
    for (const ring of geometry.rings) {
      // clockwise is land, the other way round a hole in it
      if (signed(ring.map(([x, y]) => [x - ring[0][0], y - ring[0][1]])) > 0 && geometry.rings.length > 1) continue;
      if (!ring.some(onTowns) && !onTowns(middle(ring))) continue;
      // the outline closes on its first corner, which is wanted once
      const p = rough(ring.slice(0, -1));
      groups.push([read.latin, p.flatMap((q, i) => (i ? [q[0] - p[i - 1][0], q[1] - p[i - 1][1]] : q))]);
    }
  }
  const unique = (list) => [...new Map(list.map((v) => [JSON.stringify(v), v])).values()];
  return {
    trees: unique(trees).sort(byPlace),
    groups: unique(groups).sort((a, b) => byPlace([...a[1].slice(0, 2), JSON.stringify(a)], [...b[1].slice(0, 2), JSON.stringify(b)])),
  };
}

async function fetchFeatures() {
  const all = [];
  for (;;) {
    const query = new URLSearchParams({ where: "1=1", outFields: "FIELD2", outSR: "4326", f: "json", resultOffset: String(all.length), resultRecordCount: "1000" });
    const answer = await fetch(`${LAYER}?${query}`, { headers: { "User-Agent": "places-map-build/1.0" } });
    const data = answer.ok ? await answer.json() : null;
    if (!data?.features) throw new Error(`The council's layer did not answer: ${data?.error?.message || answer.status}`);
    all.push(...data.features);
    if (!data.exceededTransferLimit || !data.features.length) return all;
  }
}

module.exports = { readSpecies, snapshot };

if (require.main === module) {
  (async () => {
    const towns = JSON.parse(fs.readFileSync(path.join(ROOT, "data/towns.json"), "utf8")).towns.filter((t) => ESSEX.includes(t.slug));
    const made = snapshot(await fetchFeatures(), towns);
    if (!made.trees.length) throw new Error("No protected tree was found: the layer may have changed");
    fs.writeFileSync(OUT, `${JSON.stringify(made)}\n`);
    console.log(`${made.trees.length} single trees and ${made.groups.length} groups`);
  })().catch((error) => { console.error(error.message); process.exitCode = 1; });
}
