#!/usr/bin/env node
"use strict";
// Where every tree outside the large woods stands, from the National Trees Outside Woodland map (Forest Research and the Forestry
// Commission, Open Government Licence v3; made from lidar): places-map/data/crowns.bin.gz, which scripts/build-places-towns.js
// reads and the app never does. A lone tree is at the middle of its crown; a group or a small wood is as many trees as its
// outline holds, spread inside it. Woods over half a hectare are not in the map.
//
//   node scripts/build-places-towns.js --fetch    (or node scripts/build-places-crowns.js, for this file alone)
//
// Raw answers are kept in CROWNS_RAW (the system's temporary folder), and are not asked for twice.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const zlib = require("node:zlib");

const FILE = path.join(__dirname, "../places-map/data/crowns.bin.gz");
const RAW = process.env.CROWNS_RAW || path.join(os.tmpdir(), "places-crowns");
const WFS = "https://environment.data.gov.uk/spatialdata/national-trees-outside-woodland-map/wfs";
const LAYERS = ["Eastern", "London"].map((region) => `dataset-d00ed613-f860-471a-942f-b2c331fa3a2a:FR_TOW_V1_${region}`);
const KX = Math.cos((51.65 * Math.PI) / 180);
/* the file's step: a hundredth of a map unit, a little over a metre */
const Q = 0.01;
/* the ground one tree of a group and of a small wood has, in square metres */
const ROOM = { group: 50, wood: 90 };

// ---- the British National Grid to latitude and longitude: inverse Mercator on Airy's ellipsoid and a Helmert shift, to within 5 m ----
const rad = Math.PI / 180;
function lonLat(E, N) {
  const a = 6377563.396, b = 6356256.909, F0 = 0.9996012717, lat0 = 49 * rad, lon0 = -2 * rad;
  const e2 = 1 - (b * b) / (a * a), n = (a - b) / (a + b);
  const arc = (lat) => b * F0 * ((1 + n + 1.25 * n * n + 1.25 * n ** 3) * (lat - lat0) - (3 * n + 3 * n * n + 2.625 * n ** 3) * Math.sin(lat - lat0) * Math.cos(lat + lat0)
    + (1.875 * n * n + 1.875 * n ** 3) * Math.sin(2 * (lat - lat0)) * Math.cos(2 * (lat + lat0)) - (35 / 24) * n ** 3 * Math.sin(3 * (lat - lat0)) * Math.cos(3 * (lat + lat0)));
  let lat = lat0 + (N + 100000) / (a * F0);
  for (let i = 0; i < 8; i++) lat += (N + 100000 - arc(lat)) / (a * F0);
  const s = Math.sin(lat), nu = (a * F0) / Math.sqrt(1 - e2 * s * s), rho = (a * F0 * (1 - e2)) / (1 - e2 * s * s) ** 1.5, eta = nu / rho - 1;
  const t = Math.tan(lat), c = 1 / Math.cos(lat), d = E - 400000;
  const phi = lat - (t / (2 * rho * nu)) * d ** 2 + (t / (24 * rho * nu ** 3)) * (5 + 3 * t * t + eta - 9 * t * t * eta) * d ** 4;
  const lam = lon0 + (c / nu) * d - (c / (6 * nu ** 3)) * (nu / rho + 2 * t * t) * d ** 3 + (c / (120 * nu ** 5)) * (5 + 28 * t * t + 24 * t ** 4) * d ** 5;
  // OSGB36 to WGS84
  const v = a / Math.sqrt(1 - e2 * Math.sin(phi) ** 2);
  const p = [v * Math.cos(phi) * Math.cos(lam), v * Math.cos(phi) * Math.sin(lam), v * (1 - e2) * Math.sin(phi)];
  const k = 1 - 20.4894e-6, [rx, ry, rz] = [0.1502, 0.247, 0.8421].map((sec) => (sec / 3600) * rad);
  const x = 446.448 + k * p[0] - rz * p[1] + ry * p[2], y = -125.157 + rz * p[0] + k * p[1] - rx * p[2], z = 542.06 - ry * p[0] + rx * p[1] + k * p[2];
  const A = 6378137, f2 = 1 - (6356752.3142 / A) ** 2, h = Math.hypot(x, y);
  let out = Math.atan2(z, h * (1 - f2));
  for (let i = 0; i < 6; i++) out = Math.atan2(z + (f2 * A * Math.sin(out)) / Math.sqrt(1 - f2 * Math.sin(out) ** 2), h);
  return [Math.atan2(y, x) / rad, out / rad];
}
function grid([lon, lat]) {
  let E = 540000, N = 195000;
  for (let i = 0; i < 6; i++) {
    const [o, a] = lonLat(E, N);
    E += (lon - o) * rad * 6378137 * Math.cos(lat * rad);
    N += (lat - a) * rad * 6371000;
  }
  return [E, N];
}
const toMap = ([lon, lat]) => [(lon - 0.035) * KX * 1000, (51.64 - lat) * 1000];
const toLonLat = ([x, y]) => [x / KX / 1000 + 0.035, 51.64 - y / 1000];

const inPoly = (x, y, p) => p.reduce((odd, [a, b], i) => { const [c, d] = p[(i || p.length) - 1]; return b > y !== d > y && x < ((c - a) * (y - b)) / (d - b) + a ? !odd : odd; }, false);
const area = (p) => p.reduce((s, [x, y], i) => { const [a, b] = p[(i + 1) % p.length]; return s + x * b - a * y; }, 0) / 2;
const rnd = (a, b) => Math.abs(Math.sin(a * 12.9898 + b * 78.233) * 43758.5453) % 1;
function middle(p) {
  const [ox, oy] = p[0];
  let s = 0, u = 0, v = 0;
  p.forEach(([x, y], i) => { const [a, b] = p[(i + 1) % p.length]; const k = (x - ox) * (b - oy) - (a - ox) * (y - oy); s += k; u += (x - ox + a - ox) * k; v += (y - oy + b - oy) * k; });
  return Math.abs(s) < 1e-9 ? p[0] : [ox + u / (3 * s), oy + v / (3 * s)];
}
// the trees of one outline of the map, on the grid, in metres: [E, N, height, crown width, lone]
function treesIn({ geometry, properties }) {
  const out = [];
  for (const rings of geometry.type === "MultiPolygon" ? geometry.coordinates : [geometry.coordinates]) {
    const p = rings[0].slice(0, -1);
    const size = Math.abs(area(p)) - rings.slice(1).reduce((s, r) => s + Math.abs(area(r)), 0);
    const tall = properties.meanht || properties.maxht || 4;
    const lone = properties.woodland_type === "Lone Tree";
    const room = properties.woodland_type === "Small Woodland" ? ROOM.wood : ROOM.group;
    const many = lone ? 1 : Math.max(1, Math.round(size / room));
    if (many === 1) { out.push([...middle(p), lone ? properties.maxht || tall : tall, 2 * Math.sqrt(size / Math.PI), 1]); continue; }
    const xs = p.map((q) => q[0]), ys = p.map((q) => q[1]);
    let found = [];
    for (let step = Math.sqrt(size / many); found.length < many && step > 1.5; step *= 0.92) {
      found = [];
      for (let y = Math.min(...ys) + step / 2, row = 0; y < Math.max(...ys); y += step, row++)
        for (let x = Math.min(...xs) + step * (row % 2 ? 0.75 : 0.25); x < Math.max(...xs); x += step) {
          const q = [x + (rnd(x, y) - 0.5) * step * 0.5, y + (rnd(y, x) - 0.5) * step * 0.5];
          if (inPoly(...q, p) && !rings.slice(1).some((r) => inPoly(...q, r))) found.push(q);
        }
    }
    if (!found.length) found = [middle(p)];
    for (const q of found.slice(0, many)) out.push([...q, tall * (0.85 + rnd(q[0], q[1]) * 0.3), Math.sqrt(room), 0]);
  }
  return out;
}

// ---- the file: how many, then for each its step east and south from the one before (varints), its height and its crown's width in metres ----
function pack(list) {
  const at = list.map(([x, y, tall, wide]) => [Math.round(x / Q), Math.round(y / Q), tall, wide]).sort((a, b) => (a[0] >> 8) - (b[0] >> 8) || ((a[0] >> 8) % 2 ? b[1] - a[1] : a[1] - b[1]) || a[0] - b[0]);
  const out = [];
  const put = (v) => { let u = v < 0 ? -v * 2 - 1 : v * 2; for (; u > 127; u >>>= 7) out.push((u & 127) | 128); out.push(u); };
  put(at.length);
  let was = [0, 0];
  for (const [x, y, tall, wide] of at) {
    put(x - was[0]);
    put(y - was[1]);
    out.push(Math.max(1, Math.min(255, Math.round(tall))), Math.max(1, Math.min(255, Math.round(wide))));
    was = [x, y];
  }
  return zlib.gzipSync(Buffer.from(out), { level: 9 });
}
/* [x, y, height in metres, crown width in metres], in map units */
function crowns(file = FILE) {
  const b = zlib.gunzipSync(fs.readFileSync(file));
  let i = 0, x = 0, y = 0;
  const take = () => { let u = 0, s = 0, c; do { c = b[i++]; u |= (c & 127) << s; s += 7; } while (c & 128); return u % 2 ? -(u + 1) / 2 : u / 2; };
  return Array.from({ length: take() }, () => { x += take(); y += take(); return [x * Q, y * Q, b[i++], b[i++]]; });
}

// ---- asking for the map: a square kilometre at a time, one request at a time ----
async function ask(layer, [e, n]) {
  const file = path.join(RAW, `${layer.split("_").at(-1)}-${e}-${n}.json.gz`);
  if (fs.existsSync(file)) return JSON.parse(zlib.gunzipSync(fs.readFileSync(file)));
  const all = [];
  for (let from = 0; ; from += 5000) {
    const url = `${WFS}?service=WFS&version=2.0.0&request=GetFeature&typeNames=${layer}&srsName=EPSG:27700&outputFormat=application/json&count=5000&startIndex=${from}&bbox=${e * 1000},${n * 1000},${e * 1000 + 1000},${n * 1000 + 1000},EPSG:27700`;
    let features = null;
    for (let round = 0; !features; round++) {
      try {
        const answer = await fetch(url, { headers: { "User-Agent": "tree-map/1.0" }, signal: AbortSignal.timeout(60000) });
        if (!answer.ok) throw new Error(`${answer.status}`);
        features = (await answer.json()).features.map(({ id, geometry, properties: { woodland_type, maxht, meanht } }) => ({ id, geometry, properties: { woodland_type, maxht, meanht } }));
      } catch (error) {
        if (round === 3) throw new Error(`The tree map did not answer: ${error.message}`);
      }
      await new Promise((done) => setTimeout(done, 200));
    }
    all.push(...features);
    if (features.length < 5000) break;
  }
  fs.writeFileSync(file, zlib.gzipSync(JSON.stringify(all)));
  return all;
}
/* `lands`: the outline of each town, in map units */
async function fetchCrowns(lands) {
  fs.mkdirSync(RAW, { recursive: true });
  const tiles = new Map();
  for (const land of lands) {
    const on = land.map((q) => grid(toLonLat(q)).map((v) => v / 1000));
    const [e0, n0, e1, n1] = [0, 1, 0, 1].map((k, i) => Math.floor(Math[i < 2 ? "min" : "max"](...on.map((q) => q[k]))));
    for (let e = e0; e <= e1; e++)
      for (let n = n0; n <= n1; n++) {
        const touches = on.some(([x, y]) => x >= e && x < e + 1 && y >= n && y < n + 1) || [0, 0.25, 0.5, 0.75, 1].some((i) => [0, 0.25, 0.5, 0.75, 1].some((j) => inPoly(e + i, n + j, on)));
        if (touches) tiles.set(`${e},${n}`, [e, n]);
      }
  }
  const seen = new Set();
  const list = [];
  let k = 0;
  for (const tile of tiles.values()) {
    for (const layer of LAYERS)
      for (const f of await ask(layer, tile)) {
        if (seen.has(f.id)) continue;
        seen.add(f.id);
        for (const [E, N, tall, wide] of treesIn(f)) {
          const q = toMap(lonLat(E, N));
          if (lands.some((land) => inPoly(...q, land))) list.push([...q, tall, wide]);
        }
      }
    if (++k % 20 === 0) console.log(`${k} of ${tiles.size} squares, ${list.length} trees`);
  }
  fs.writeFileSync(FILE, pack(list));
  console.log(`${list.length} trees from ${seen.size} outlines in ${tiles.size} square kilometres`);
}
const landsOf = async () => (await require("./build-places-map.js").layout()).towns.map((t) => Array.from({ length: t.poly.length / 2 }, (_, k) => [t.poly[k * 2], t.poly[k * 2 + 1]]));

module.exports = { crowns, fetchCrowns, landsOf, lonLat, grid, pack, FILE };

if (require.main === module) (async () => fetchCrowns(await landsOf()))().catch((error) => { console.error(error); process.exitCode = 1; });
