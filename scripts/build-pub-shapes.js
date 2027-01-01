#!/usr/bin/env node
"use strict";
/**
 * The 3D shapes of the painted pubs that have FRONT, SIDE and BACK elevation pictures (transparent PNGs, pub-<name>-front.png and so
 * on, not kept in this repository):
 *
 *   node scripts/build-pub-shapes.js <folder of PNGs> [id ...]     e.g. ... /tmp/art pub-the-bull-cm16
 *
 * For each it crops and packs the three into data/places-map/shaped/<id>.webp, as fine as they were painted up to 512px tall, and writes its faces to places-map/data/shapes.json.
 * The measurements, in pixels of the source pictures, are in scripts/pub-shapes.json: one that has none there gets a guess written
 * into it, to be checked against the pictures and corrected by hand. Then run this again and `npm run build:places-map`.
 *
 *   front, back: wall [left, right], eave, base, ridge (rows), roof [left, right] at the eaves, ridgeRoof [left, right] at the ridge,
 *     and, where there are cross gables, gables [{ left: [x, y], apex: [x, y], right: [x, y] }] and roofPatch [left, top, right,
 *     bottom] of plain tiles
 *   side: wall [left, right], base, eaves [row on the left, on the right], apex [x, y]
 *     lettered: true where words are painted on it, so that they read at both ends
 *   front, back, and the side of a flat or hipped one: crest: { top, x: [left, right] } for what stands above the eaves (a parapet with words,
 *     a shaped gable, turrets), drawn upright from the row `top`, across the wall or only across `x`; the clear parts are not drawn
 *   chimneys: [{ x: [left, right], top }] on the front picture
 *   long: how much of its length from end to end a long, low range is drawn at, so that it can be drawn tall enough to make out
 *   flat: true for a flat roof (eave is then the top of the wall)
 *   size: in place of a pub's usual height on the map (0.82), for a single-storey hall
 *   tiled: true on front or back repeats its roofPatch over the roof at its own size, where no patch is large enough to stretch
 *   a gable may be tall: true, to rise above the main ridge as it is painted
 *   hipped: true for a roof that slopes on all four sides, or walls to a parapet with such a roof behind (eave is then the parapet's top).
 *     front, back and side then each have eave(s), ridge (row), roof and ridgeRoof [left, right]; side needs no apex
 *   a chimney may have `foot`, the row it starts at, and `z`, from -1 (against the back) to 1 (against the front): a turret, say
 *   blocks: wings, lean-tos and verandahs, lower than the walls: [{ x: [left, right], eave, top (of its roof), on the front picture,
 *     z: [back, front] as parts of half the building's depth, inset (of its roof's top), side: { x, eave, base } on the side picture for its ends,
 *     patch: [left, top, right, bottom] of plain roof on the front picture, where the painted roof is no rectangle }]
 * A station's building (ids "station-...") has an entry with "kind": "station", a list of parts (scripts/lib/station-shape.js),
 * measured by hand; its `heading` is given where its entrance is not towards the nearest road.
 * A church (ids "church-...") has an entry with "kind": "church", whose parts are those of scripts/lib/church-shape.js. It is
 * measured by hand and keeps its own `heading` and `size`. `bytes`: a smaller cap for its sheet than its kind's.
 * `fine`: a lower tallest picture than 512px, for a sheet that is still over its cap at the lowest quality.
 */
const fs = require("node:fs");
const path = require("node:path");
const { faces } = require("./lib/pub-shape.js");
const { church } = require("./lib/church-shape.js");
const { station, fittedStation } = require("./lib/station-shape.js");
const STATION_SITES = require("../places-map/data/station-sites.json");

const ROOT = path.join(__dirname, "..");
const MEASURES = path.join(ROOT, "scripts/pub-shapes.json");
const SHAPES = path.join(ROOT, "places-map/data/shapes.json");
const OUT = path.join(ROOT, "data/places-map/shaped");
const { maxFileBytes } = require("./image-budgets.json").places3dShaped;
const VIEWS = ["front", "side", "back"];
// The pictures are kept as fine as they were painted, up to this tall.
const FINE = 512;
const GAP = 2;
// What a pub's sheet is painted down to, so that all of them together stay within their budget.
const PUB_BYTES = 100 * 1024;
// Station sheets are of small, plain buildings, and there are many of them.
const STATION_BYTES = 64 * 1024;

// Runs in the browser. Each picture's painted part, and guesses at what is measured on it.
async function look(sources) {
  const read = {};
  for (const [view, source] of Object.entries(sources)) {
    const image = new Image();
    image.src = source;
    await image.decode();
    const { naturalWidth: w, naturalHeight: h } = image;
    const pen = Object.assign(document.createElement("canvas"), { width: w, height: h }).getContext("2d", { willReadFrequently: true });
    pen.drawImage(image, 0, 0);
    const { data } = pen.getImageData(0, 0, w, h);
    const solid = (x, y) => data[(y * w + x) * 4 + 3] > 128;
    const span = (y) => {
      let [a, b] = [-1, -1];
      for (let x = 0; x < w; x++) if (solid(x, y)) { if (a < 0) a = x; b = x + 1; }
      return a < 0 ? null : [a, b];
    };
    const rows = Array.from({ length: h }, (_, y) => span(y));
    const painted = rows.map((r, y) => (r ? y : -1)).filter((y) => y >= 0);
    const top = painted[0], base = painted[painted.length - 1] + 1;
    const left = Math.min(...painted.map((y) => rows[y][0])), right = Math.max(...painted.map((y) => rows[y][1]));
    const count = (y) => { let n = 0; for (let x = left; x < right; x++) n += solid(x, y); return n; };
    const wall = rows[Math.round(top + (base - top) * 0.85)];
    // The ridge: the first row painted across most of the building.
    const ridge = painted.find((y) => count(y) > (right - left) * 0.6) ?? Math.round(top + (base - top) * 0.2);
    // The eaves: the lowest row, well above the ground, where the roof still overhangs the wall.
    let eave = Math.round(base - (base - ridge) * 0.6);
    for (let y = Math.round(base - (base - ridge) * 0.3); y > ridge; y--) if (rows[y] && rows[y][0] < wall[0] - 4 && rows[y][1] > wall[1] + 4) { eave = y; break; }
    // Chimneys: runs of painted columns above the ridge.
    const chimneys = [];
    let from = -1;
    for (let x = left; x <= right; x++) {
      const up = x < right && ridge - 12 > 0 && solid(x, ridge - 12);
      if (up && from < 0) from = x;
      if (!up && from >= 0) {
        if (x - from > 12) {
          let y = top;
          while (y < ridge && ![...Array(x - from)].some((_, i) => solid(from + i, y))) y++;
          chimneys.push({ x: [from, x], top: y });
        }
        from = -1;
      }
    }
    const roofAt = rows[Math.max(0, eave - 5)] || wall;
    read[view] = { box: [left, top, right, base], wall, eave, base, ridge, roof: roofAt, ridgeRoof: rows[ridge + 6] || roofAt, chimneys };
  }
  return read;
}

function guess(read) {
  const face = ({ wall, eave, base, ridge, roof, ridgeRoof }) => ({ wall, eave, base, ridge, roof, ridgeRoof });
  const { front, back, side } = read;
  const apexY = Math.round(side.base - (front.base - front.ridge) * ((side.wall[1] - side.wall[0]) / (front.wall[1] - front.wall[0])) * 1.3);
  const eaveY = Math.round(side.base - (front.base - front.eave) * ((side.base - apexY) / (front.base - front.ridge)));
  return {
    front: face(front),
    back: face(back),
    side: { wall: side.wall, base: side.base, eaves: [eaveY, eaveY], apex: [Math.round((side.wall[0] + side.wall[1]) / 2), apexY] },
    chimneys: front.chimneys,
  };
}

// Runs in the browser: the three cropped, scaled and laid side by side, as a small webp.
async function pack({ sources, plan, size, most, hard }) {
  const canvas = Object.assign(document.createElement("canvas"), { width: size[0], height: size[1] });
  const pen = canvas.getContext("2d");
  pen.imageSmoothingQuality = "high";
  for (const [view, { box, at, scale }] of Object.entries(plan)) {
    const image = new Image();
    image.src = sources[view];
    await image.decode();
    let [w, h] = [box[2] - box[0], box[3] - box[1]];
    let from = Object.assign(document.createElement("canvas"), { width: w, height: h });
    from.getContext("2d").drawImage(image, -box[0], -box[1]);
    // Half at a time, so that no line of the painting is skipped.
    while (from.width > w * scale * 2) {
      const half = Object.assign(document.createElement("canvas"), { width: Math.round(from.width / 2), height: Math.round(from.height / 2) });
      const c = half.getContext("2d");
      c.imageSmoothingQuality = "high";
      c.drawImage(from, 0, 0, half.width, half.height);
      from = half;
    }
    pen.drawImage(from, at[0], at[1], w * scale, h * scale);
  }
  // What is all but solid is solid and all but clear is clear, or the speckle in a painting's edges alone outweighs its colours.
  const painted = pen.getImageData(0, 0, size[0], size[1]);
  // A pub's is all one or the other, cut where the map cuts it (shaped.js smooths the edge it draws): the in-between weighs the most.
  for (let i = 3; i < painted.data.length; i += 4) {
    const [clear, solid] = hard ? [106, 107] : [24, 232];
    if (painted.data[i] >= solid) painted.data[i] = 255; else if (painted.data[i] <= clear) painted.data[i] = 0;
  }
  pen.putImageData(painted, 0, 0);
  let quality = 0.86;
  let file;
  do { quality -= 0.02; file = await new Promise((done) => canvas.toBlob(done, "image/webp", quality)); } while (file.size > most && quality > 0.4);
  const bytes = await new Promise((done) => { const r = new FileReader(); r.onload = () => done(r.result.split(",")[1]); r.readAsDataURL(file); });
  return { size: file.size, file: bytes };
}

const readJson = (file, or) => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : or);
const writeJson = (file, pubs, wrap = (p) => p) => fs.writeFileSync(file, `${JSON.stringify(wrap(pubs), null, 1).replace(/\[\s+((?:[-\d.,\s]|"[a-z]*")+?)\s+\]/g, (_, list) => `[${list.split(/,\s*/).join(", ")}]`).replace(/\{\s+("(?:x|left)": [^{}]+?)\s+\}/g, (_, body) => `{ ${body.split(/,\s*\n\s*/).join(", ")} }`)}\n`);

async function main() {
  const [from, ...wanted] = process.argv.slice(2);
  if (!from) throw new Error("Which folder are the elevation pictures in?");
  const ids = wanted.length ? wanted : fs.readdirSync(from).map((f) => /^((?:pub|church|station)-(?:(?!-platform).)+)-front\.png$/.exec(f)?.[1]).filter(Boolean).sort();
  const measures = readJson(MEASURES, { pubs: {} });
  const shapes = readJson(SHAPES, {});
  const { chromium } = require("@playwright/test");
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined });
  try {
    const page = await browser.newPage();
    fs.mkdirSync(OUT, { recursive: true });
    for (const id of ids) {
      // The three new station entrance volumes have dedicated original
      // procedural geometry. Their source PNGs are not generic extrusions.
      // St Mary’s surveyed solid has bespoke authored textures and geometry,
      // not a guessed generic extrusion of elevation PNGs.
      if (id === 'church-woodford') {
        console.log("church-woodford: retaining surveyed mesh; rebuild with docs/research/st-marys-woodford/build_st_marys.py");
        continue;
      }
      if (!measures.pubs[id] && STATION_SITES[id]?.generator) {
        console.log(`${id}: retaining custom source mesh; rebuild with ${STATION_SITES[id].generator}`);
        continue;
      }
      const views = VIEWS.concat(measures.pubs[id]?.extraViews || []);
      const sources = Object.fromEntries(views.map((view) => [view, `data:image/png;base64,${fs.readFileSync(path.join(from, `${id}-${view}.png`)).toString("base64")}`]));
      const read = await page.evaluate(look, sources);
      const m = measures.pubs[id];
      if (!m && /^(church|station)-/.test(id)) throw new Error(`${id}: measure it in scripts/pub-shapes.json first`);
      if (!m) {
        measures.pubs[id] = guess(read);
        console.log(`${id}: measurements guessed, check them in scripts/pub-shapes.json`);
      }
      const plan = {};
      let x = 0;
      for (const view of views) {
        const { box } = read[view];
        const scale = Math.min(1, (measures.pubs[id].fine ?? FINE) / (box[3] - box[1]));
        plan[view] = { box, at: [x, 0], scale };
        x += Math.ceil((box[2] - box[0]) * scale) + GAP;
      }
      const size = [x - GAP, Math.max(...views.map((view) => Math.round((plan[view].box[3] - plan[view].box[1]) * plan[view].scale)))];
      const { kind, bytes } = measures.pubs[id];
      const hard = kind !== "church";
      const made = await page.evaluate(pack, { sources, plan, size, most: bytes ?? (kind === "station" ? STATION_BYTES : hard ? PUB_BYTES : maxFileBytes), hard });
      fs.writeFileSync(path.join(OUT, `${id}.webp`), Buffer.from(made.file, "base64"));
      shapes[id] = ({ church, station }[kind] || faces)(measures.pubs[id], plan, size);
      if (kind === "station") shapes[id] = fittedStation(shapes[id], STATION_SITES[id]);
      console.log(`${id}: ${size.join(" x ")}, ${made.size} bytes`);
    }
  } finally {
    await browser.close();
  }
  writeJson(MEASURES, measures);
  const sorted = Object.fromEntries(Object.keys(shapes).sort().map((id) => [id, shapes[id]]));
  fs.writeFileSync(SHAPES, `{\n${Object.entries(sorted).map(([id, v]) => ` ${JSON.stringify(id)}: ${JSON.stringify(v)}`).join(",\n")}\n}\n`);
}

/* (the platforms' sheets are read and packed the same way: build-platforms.js) */
module.exports = { look, pack, VIEWS, FINE, GAP };
if (require.main === module) main().catch((error) => { console.error(error); process.exit(1); });
