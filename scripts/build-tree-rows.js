#!/usr/bin/env node
"use strict";
// Finds the rows of trees that people know, such as the oaks along the road across Theydon Bois' green, and writes them to
// places-map/data/tree-rows.json. scripts/build-places-towns.js plants them before all other trees of the 3D Places map.
//
//   node scripts/build-tree-rows.js --fetch           asks for the pictures of the heights again, one every 5 seconds, and finds the rows
//   node scripts/build-tree-rows.js --from <folder>   finds them in pictures that were kept (th.png, wg.png, bh.png, and green.json from OpenStreetMap)
//
// How high every tree in England is comes from the Environment Agency's Vegetation Object Model (Open Government Licence v3), a
// picture of it with one pixel to a metre. GUIDES says where to look: a line drawn by hand along each row, in metres of the National
// Grid. The crowns within a few metres of it say where the row really is, where it begins and ends and how many trees it has.

const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");

const OUT = path.join(__dirname, "../places-map/data/tree-rows.json");
const SERVICE = "https://environment.data.gov.uk/spatialdata/vegetation-object-model/wms";
const LAYER = "Vegetation_Object_Model_Elevation_2022";
// west, south, east, north of each picture
const PICTURES = { th: [544800, 198900, 545900, 199900], wg: [539900, 191300, 541100, 193100], bh: [540500, 193000, 542100, 195000] };
// the colours of the picture and the heights they stand for, in metres, with straight lines between
const HEIGHTS = [[0, 0xffffff], [1, 0xfdff7d], [5, 0x30c922], [10, 0x1d9142], [62, 0x00734d]];

// The picture, the kind of tree, and the line, in pixels of that picture (metres east of its left edge and south of its top)
// The kind at Woodford is the one that most of the app's own recorded street trees along those lines have, horse chestnut, which has no picture
// of its own on the map: it is drawn as a lime, as everywhere else there. The three rows across the green have none recorded, and are taken to be the same.
// At Buckhurst Hill hardly any are recorded: they are drawn as limes too, as the map draws the trees along any main road that it knows no more of
const GUIDES = [
  { in: "th", kind: "oak", apart: 19, at: [[250, 885], [345, 860], [476, 818]] },
  { in: "th", kind: "oak", apart: 19, at: [[262, 896], [360, 868], [492, 826]], half: true },
  // the avenue across Woodford Green, two rows, and the third beside it. The first is moved four metres aside, so that there is a way between them
  { in: "wg", kind: "lime", at: [[242, 1246], [139, 1462], [36, 1678]], aside: 4 },
  { in: "wg", kind: "lime", at: [[256, 1252], [153, 1467], [50, 1682]] },
  { in: "wg", kind: "lime", at: [[238, 1336], [198, 1415], [180, 1440], [138, 1531], [127, 1562]] },
  // the High Road beside that green, west and east of it, and Broadmead Road
  { in: "wg", kind: "lime", at: [[127, 1181], [86, 1292]] },
  { in: "wg", kind: "lime", at: [[137, 1236], [110, 1308], [95, 1335], [55, 1398], [22, 1458]] },
  { in: "wg", kind: "lime", at: [[137, 1212], [206, 1237], [229, 1248]] },
  // the High Road north of it, towards Buckhurst Hill
  { in: "wg", kind: "lime", at: [[229, 1010], [272, 910], [302, 833], [323, 777], [342, 728]] },
  { in: "wg", kind: "lime", at: [[351, 703], [367, 657], [387, 603], [403, 545], [414, 495]] },
  { in: "wg", kind: "lime", at: [[353, 630], [385, 527], [396, 470]] },
  { in: "wg", kind: "lime", at: [[498, 165], [512, 125], [526, 78]] },
  { in: "wg", kind: "lime", at: [[553, 3], [532, 79], [500, 184]] },
  // Buckhurst Hill: the High Road, from the edge of Loughton through the forest down to Church Road, west side and then east side
  { in: "bh", kind: "lime", apart: 17, at: [[720, 66], [697, 115], [656, 207], [614, 298], [574, 386]] },
  { in: "bh", kind: "lime", apart: 17, at: [[742, 72], [717, 125], [676, 217], [634, 308], [592, 399], [553, 486], [520, 562]] },
  // past the forest land north of Church Road
  { in: "bh", kind: "lime", apart: 17, at: [[520, 508], [494, 570], [478, 600], [446, 666]] },
  { in: "bh", kind: "lime", apart: 17, at: [[388, 790], [366, 843]] },
  // and on down past the greens north and south of Queens Road to Monkhams
  { in: "bh", kind: "lime", apart: 17, at: [[406, 800], [379, 876], [366, 912]] },
  { in: "bh", kind: "lime", apart: 17, at: [[338, 978], [323, 1037], [302, 1083], [280, 1129]] },
  { in: "bh", kind: "lime", apart: 17, at: [[229, 1247], [212, 1297]] },
  { in: "bh", kind: "lime", apart: 17, at: [[172, 1336], [148, 1392]] },
  // and Epping New Road, west and east
  { in: "bh", kind: "lime", apart: 17, at: [[259, 6], [241, 110], [222, 215]] },
  { in: "bh", kind: "lime", apart: 17, at: [[204, 310], [190, 385], [170, 492]] },
  { in: "bh", kind: "lime", apart: 17, at: [[165, 507], [152, 580], [143, 650]] },
  { in: "bh", kind: "lime", apart: 17, at: [[260, 143], [246, 212], [227, 311], [210, 378], [188, 470]] },
  { in: "bh", kind: "lime", apart: 17, at: [[168, 590], [163, 640], [152, 690]] },
];
// The green at Theydon Bois also has trees that stand by themselves: OpenStreetMap has them one by one. `west, south, east, north` of the green;
// those of the avenue, nearer than so many metres to its trees, are the rows' own. What kind they are it does not say: they are taken to be
// oaks, as those of the avenue are
const GREEN = { box: [0.088, 51.664, 0.106, 51.676], kind: "oak", clear: 45 };
const greenAsk = `[out:json][timeout:40];(node["natural"="tree"](${[1, 0, 3, 2].map((i) => GREEN.box[i])});way["landuse"="village_green"](${[1, 0, 3, 2].map((i) => GREEN.box[i])}););out body geom;`;
const within = ([x, y], p) => p.reduce((c, [a, b], i) => { const [d, e] = p[(i + 1) % p.length]; return b > y !== e > y && x < ((d - a) * (y - b)) / (e - b) + a ? !c : c; }, false);
function byThemselves(elements, rows) {
  const green = elements.filter((e) => e.tags?.landuse === "village_green").map((e) => e.geometry.map((g) => grid([g.lon, g.lat])));
  const lined = rows.flatMap((r) => r.at.slice(1).map((b, k) => [grid(r.at[k]), grid(b)]));
  const off = ([x, y], [a, b]) => { const [u, v] = [b[0] - a[0], b[1] - a[1]]; const t = Math.max(0, Math.min(1, ((x - a[0]) * u + (y - a[1]) * v) / (u * u + v * v))); return Math.hypot(x - a[0] - t * u, y - a[1] - t * v); };
  return elements.filter((e) => e.tags?.natural === "tree").filter((e) => { const q = grid([e.lon, e.lat]); return green.some((p) => within(q, p)) && lined.every((l) => off(q, l) > GREEN.clear); }).map((e) => [e.lon, e.lat].map((v) => Number(v.toFixed(6))));
}
// how far to either side of the line a crown may be, how high it is at least, how long a hole may be before the row is broken there, and how
// far apart its trees are drawn at least, all in metres
const BAND = 7;
const LEAST = 4;
const HOLE = 34;
const APART = 21;
const AWAY = 0.5;

// ---- the National Grid (Helmert, good to a few metres) ----
const rad = (d) => (d * Math.PI) / 180;
function grid([lon, lat]) {
  const h = 45;
  let [a, b] = [6378137, 6356752.3142];
  let e2 = 1 - (b * b) / (a * a);
  const [p0, l0] = [rad(lat), rad(lon)];
  let nu = a / Math.sqrt(1 - e2 * Math.sin(p0) ** 2);
  const [x, y, z] = [(nu + h) * Math.cos(p0) * Math.cos(l0), (nu + h) * Math.cos(p0) * Math.sin(l0), ((1 - e2) * nu + h) * Math.sin(p0)];
  const s = 1 + 20.4894e-6;
  const [rx, ry, rz] = [-0.1502, -0.247, -0.8421].map((v) => rad(v / 3600));
  const [x2, y2, z2] = [-446.448 + s * x - rz * y + ry * z, 125.157 + rz * x + s * y - rx * z, -542.06 - ry * x + rx * y + s * z];
  [a, b] = [6377563.396, 6356256.909];
  e2 = 1 - (b * b) / (a * a);
  const q = Math.hypot(x2, y2);
  let p = Math.atan2(z2, q * (1 - e2));
  for (let i = 0; i < 8; i++) p = Math.atan2(z2 + (e2 * a * Math.sin(p)) / Math.sqrt(1 - e2 * Math.sin(p) ** 2), q);
  const F0 = 0.9996012717, P0 = rad(49), n = (a - b) / (a + b), d = Math.atan2(y2, x2) - rad(-2);
  nu = (a * F0) / Math.sqrt(1 - e2 * Math.sin(p) ** 2);
  const rho = (a * F0 * (1 - e2)) / (1 - e2 * Math.sin(p) ** 2) ** 1.5, eta = nu / rho - 1;
  const M = b * F0 * ((1 + n + 1.25 * n * n + 1.25 * n ** 3) * (p - P0) - (3 * n + 3 * n * n + 2.625 * n ** 3) * Math.sin(p - P0) * Math.cos(p + P0) + (1.875 * n * n + 1.875 * n ** 3) * Math.sin(2 * (p - P0)) * Math.cos(2 * (p + P0)) - (35 / 24) * n ** 3 * Math.sin(3 * (p - P0)) * Math.cos(3 * (p + P0)));
  const [c, si, t] = [Math.cos(p), Math.sin(p), Math.tan(p)];
  return [
    400000 + nu * c * d + (nu / 6) * c ** 3 * (nu / rho - t * t) * d ** 3 + (nu / 120) * c ** 5 * (5 - 18 * t * t + t ** 4 + 14 * eta - 58 * t * t * eta) * d ** 5,
    -100000 + M + (nu / 2) * si * c * d * d + (nu / 24) * si * c ** 3 * (5 - t * t + 9 * eta) * d ** 4 + (nu / 720) * si * c ** 5 * (61 - 58 * t * t + t ** 4) * d ** 6,
  ];
}
// and back, by closing in on it
function lonlat([e, n]) {
  const at = [0.05, 51.63];
  for (let i = 0; i < 6; i++) {
    const [u, v] = grid(at), k = 1e-4;
    const [a, b] = [grid([at[0] + k, at[1]]), grid([at[0], at[1] + k])];
    const [ax, ay, bx, by] = [(a[0] - u) / k, (a[1] - v) / k, (b[0] - u) / k, (b[1] - v) / k];
    const det = ax * by - ay * bx;
    at[0] += ((e - u) * by - (n - v) * bx) / det;
    at[1] += ((n - v) * ax - (e - u) * ay) / det;
  }
  return at;
}

// ---- the picture: a PNG with a palette, eight bits to a pixel ----
function heights(file) {
  let at = 8, width = 0, height = 0, colours = null, clear = Buffer.alloc(0);
  const data = [];
  while (at < file.length) {
    const long = file.readUInt32BE(at), name = file.toString("latin1", at + 4, at + 8), body = file.subarray(at + 8, at + 8 + long);
    if (name === "IHDR") {
      [width, height] = [body.readUInt32BE(0), body.readUInt32BE(4)];
      if (body[8] !== 8 || body[9] !== 3 || body[12]) throw new Error("Not a picture with a palette");
    } else if (name === "PLTE") colours = body;
    else if (name === "tRNS") clear = body;
    else if (name === "IDAT") data.push(body);
    at += 12 + long;
  }
  const metres = Array.from({ length: colours.length / 3 }, (_, i) => {
    if (clear[i] !== undefined && clear[i] < 128) return 0;
    const c = [...colours.subarray(i * 3, i * 3 + 3)];
    let best = [1e9, 0];
    HEIGHTS.slice(1).forEach(([b, to], k) => {
      const [a, from] = HEIGHTS[k];
      const [p, q] = [from, to].map((v) => [v >> 16, (v >> 8) & 255, v & 255]);
      const d = q.map((v, j) => v - p[j]);
      const u = Math.max(0, Math.min(1, c.reduce((s, v, j) => s + (v - p[j]) * d[j], 0) / d.reduce((s, v) => s + v * v, 0)));
      const off = c.reduce((s, v, j) => s + (v - p[j] - u * d[j]) ** 2, 0);
      if (off < best[0]) best = [off, a + u * (b - a)];
    });
    return best[1];
  });
  const raw = zlib.inflateSync(Buffer.concat(data)), out = new Float32Array(width * height);
  let above = new Uint8Array(width);
  for (let y = 0; y < height; y++) {
    const how = raw[y * (width + 1)], row = Uint8Array.from(raw.subarray(y * (width + 1) + 1, (y + 1) * (width + 1)));
    for (let x = 0; x < width; x++) {
      const [a, b, c] = [x ? row[x - 1] : 0, above[x], x ? above[x - 1] : 0];
      const p = a + b - c, [pa, pb, pc] = [Math.abs(p - a), Math.abs(p - b), Math.abs(p - c)];
      row[x] += [0, a, b, (a + b) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? b : c][how];
      out[y * width + x] = metres[row[x]];
    }
    above = row;
  }
  return { width, height, at: (x, y) => (x < 0 || y < 0 || x >= width || y >= height ? 0 : out[Math.floor(y) * width + Math.floor(x)]) };
}

// ---- one row ----
// a point so far along a line, and the way the line goes there
function along(p, s) {
  for (let k = 1; k < p.length; k++) {
    const [dx, dy] = [p[k][0] - p[k - 1][0], p[k][1] - p[k - 1][1]], l = Math.hypot(dx, dy);
    if (s <= l || k === p.length - 1) return [p[k - 1][0] + (dx / l) * s, p[k - 1][1] + (dy / l) * s, dx / l, dy / l];
    s -= l;
  }
  return null;
}
const long = (p) => p.slice(1).reduce((s, q, k) => s + Math.hypot(q[0] - p[k][0], q[1] - p[k][1]), 0);
// the line moved onto the crowns: at each place the middle of those within reach, evened out over 40 m of it
function onCrowns(high, p, band) {
  const n = Math.round(long(p));
  const seen = Array.from({ length: n + 1 }, (_, s) => {
    const [x, y, dx, dy] = along(p, s);
    let [sum, off] = [0, 0];
    for (let o = -band; o <= band; o++) { const h = high.at(x - dy * o, y + dx * o); if (h >= LEAST) { sum += h; off += h * o; } }
    return { x, y, dx, dy, sum, off };
  });
  return seen.map((q, s) => {
    let [sum, off] = [0, 0];
    for (let k = Math.max(0, s - 20); k <= Math.min(n, s + 20); k++) { sum += seen[k].sum; off += seen[k].off; }
    const o = sum ? off / sum : 0;
    let there = 0;
    for (let w = -3; w <= 3; w++) there = Math.max(there, high.at(q.x - q.dy * (o + w), q.y + q.dx * (o + w)));
    return { x: q.x - q.dy * o, y: q.y + q.dx * o, there: there >= LEAST };
  });
}
function rowsOf(high, guide) {
  const line = onCrowns(high, onCrowns(high, guide.at, guide.band || BAND).filter((_, i, l) => i % 10 === 0 || i === l.length - 1).map((q) => [q.x, q.y]), 5);
  const parts = [];
  let [first, last] = [-1, -1];
  const done = () => { if (last - first > (guide.apart || APART) * 2) parts.push(line.slice(first, last + 1)); };
  line.forEach((q, s) => {
    if (!q.there) return;
    if (first < 0) first = s;
    else if (s - last > (guide.hole || HOLE)) { done(); first = s; }
    last = s;
  });
  done();
  // the first and the last tree stand half a crown in from the ends of the row
  return parts.map((part) => {
    const p = part.filter((_, i) => i % 5 === 0 || i === part.length - 1).map((q) => [q.x, q.y]), l = long(p) - 8;
    // one that runs away from us has its trees further apart, or on the screen they would close up into a hedge
    const [a, b] = [p[0], p.at(-1)];
    const away = Math.abs(b[1] - a[1]) / Math.hypot(b[0] - a[0], b[1] - a[1]);
    const n = Math.max(2, Math.floor(l / ((guide.apart || APART) * (1 + AWAY * away))) + 1);
    // seen from the south, trees that stand opposite those of the other side of a road are one above the other: `half` moves them half a step on
    const step = l / (n - 1);
    return Array.from({ length: guide.half ? n - 1 : n }, (_, i) => {
      const [x, y, dx, dy] = along(p, 4 + step * (i + (guide.half ? 0.5 : 0)));
      return [x - dy * (guide.aside || 0), y + dx * (guide.aside || 0)];
    });
  });
}

async function onGreen(from) {
  if (from) return JSON.parse(fs.readFileSync(path.join(from, "green.json"), "utf8")).elements;
  const answer = await fetch("https://overpass-api.de/api/interpreter", { method: "POST", body: new URLSearchParams({ data: greenAsk }), headers: { "User-Agent": "places-map-build/1.0" } });
  if (!answer.ok) throw new Error(`OpenStreetMap answered ${answer.status}`);
  return (await answer.json()).elements;
}
async function pictures(from) {
  const out = {};
  for (const [name, box] of Object.entries(PICTURES)) {
    if (from) { out[name] = fs.readFileSync(path.join(from, `${name}.png`)); continue; }
    const ask = new URLSearchParams({ service: "WMS", version: "1.3.0", request: "GetMap", layers: LAYER, styles: "", crs: "EPSG:27700", bbox: box.join(), width: box[2] - box[0], height: box[3] - box[1], format: "image/png" });
    const answer = await fetch(`${SERVICE}?${ask}`, { headers: { "User-Agent": "places-map-build/1.0" } });
    if (!answer.ok) throw new Error(`The Environment Agency's service answered ${answer.status}`);
    out[name] = Buffer.from(await answer.arrayBuffer());
    await new Promise((next) => setTimeout(next, 5000));
  }
  return out;
}

module.exports = { AWAY, grid, lonlat, heights, rowsOf, GUIDES, PICTURES };

if (require.main === module) {
  (async () => {
    const args = process.argv.slice(2), from = args[args.indexOf("--from") + 1];
    if (!args.includes("--fetch") && !args.includes("--from")) throw new Error("--fetch, or --from with a folder of pictures");
    const kept = args.includes("--from") ? from : null;
    const found = Object.fromEntries(Object.entries(await pictures(kept)).map(([k, v]) => [k, heights(v)]));
    const rows = GUIDES.flatMap((g) => rowsOf(found[g.in], g).filter((p) => p.length > 2).map((p) => ({ kind: g.kind, at: p.map(([x, y]) => lonlat([PICTURES[g.in][0] + x, PICTURES[g.in][3] - y]).map((v) => Number(v.toFixed(6)))) })));
    const single = { kind: GREEN.kind, at: byThemselves(await onGreen(kept), rows) };
    const text = JSON.stringify({ from: "Contains Environment Agency information © Environment Agency and database right: Vegetation Object Model 2022, Open Government Licence v3. The trees by themselves: © OpenStreetMap contributors, ODbL. Made by scripts/build-tree-rows.js", rows, single });
    fs.writeFileSync(OUT, `${text.replace(/\{"kind"/g, '\n{"kind"')}\n`);
    console.log(`${single.at.length} trees by themselves`);
    for (const r of rows) console.log(`${r.at.length} trees (${r.kind}), ${Math.round(Math.hypot(...grid(r.at[0]).map((v, i) => v - grid(r.at.at(-1))[i])))} m`);
  })().catch((error) => { console.error(error.message); process.exitCode = 1; });
}
