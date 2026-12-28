#!/usr/bin/env node
"use strict";
/**
 * The painted landmarks of the 3D Places map as the icons of their places in the app: which place has which picture, and the pictures.
 *
 *   npm run icons:places              the table PLACE_PAINTINGS in js/categories.js, from places-map/src/monuments.js
 *   npm run icons:places -- --paint   and the pictures, data/icons/places/<id>.webp (or some: --paint temple obelisk)
 *
 * Run it after a landmark is added or its page changes there, or its painting does. test/place-paintings.test.js fails when the table
 * is out of date, a picture is missing or one is too heavy (scripts/image-budgets.json).
 */
const fs = require("node:fs");
const path = require("node:path");
const { engine } = require("./build-places-map.js");

const ROOT = path.join(__dirname, "..");
const TABLE = path.join(ROOT, "js/categories.js");
const FROM = path.join(ROOT, "data/places-map/close");
const { root, maxSide, maxFileBytes } = require("./image-budgets.json").placePaintings;
const OUT = path.join(ROOT, root);
const START = "// <place-paintings>\n";
const END = "// </place-paintings>\n";

// What of the picture fills a pin's face, where that is not all of it: its left, top, right and bottom in hundredths. What is outside
// runs on to the edge of the pin. A long building is shown by its tower or its front, which is what tells it from another at that size.
const FACES = {
  churchill: [0, 0, 100, 68],
  "church-waltham-abbey": [0, 0, 78, 100],
  "church-walthamstow": [0, 0, 80, 100],
  "church-leyton": [0, 0, 80, 100],
  "church-chingford": [0, 0, 92, 100],
  "pub-kings-oak": [8, 0, 90, 100],
  "gunpowder-mills": [14, 0, 80, 100],
  "station-loughton": [10, 0, 90, 100],
  "engine-house": [0, 0, 88, 100],
  "walthamstow-town-hall": [24, 0, 76, 100],
  "snaresbrook-crown-court": [22, 0, 78, 100],
  "ripley-grange": [38, 0, 100, 100],
};

// The painted buildings that show in every view of the map, and the pubs and churches that only a raised town has (or only their icons).
const landmarks = async () => {
  const { MARKS, LOCALS } = await engine("monuments.js");
  /* a drinking fountain is modelled and has no painting (places-map/src/fountains.js) */
  return [...MARKS, ...LOCALS.filter((m) => !m.fountain)];
};
// Every landmark that has a page of its own in the app. One that opens its town is no place.
const table = (marks) => marks
  .filter(({ link }) => link.startsWith("/find/") || link.startsWith("/nearby#place="))
  .map(({ id, link }) => [link, [id, ...(FACES[id] || [])]]);

// js/categories.js with the table for these landmarks in it.
function withTable(source, marks) {
  const [before, rest] = source.split(START);
  const after = rest && rest.split(END)[1];
  if (after === undefined) throw new Error("js/categories.js has no place for the table");
  const lines = table(marks).map(([link, painting]) => `  ${JSON.stringify(link)}: ${JSON.stringify(painting).replaceAll(",", ", ")},\n`);
  return `${before}${START}const PLACE_PAINTINGS = {\n${lines.join("")}};\n${END}${after}`;
}

async function paint(wanted) {
  const { chromium } = require("@playwright/test");
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined });
  let total = 0;
  try {
    const page = await browser.newPage();
    fs.mkdirSync(OUT, { recursive: true });
    for (const [, [id]] of table(await landmarks())) {
      if (wanted.length && !wanted.includes(id)) continue;
      // A pub or church that stands on no town has no picture for the map: its icon is painted with the others of its kind (build-local-pictures.js).
      const from = [path.join(FROM, `${id}.webp`), path.join(FROM, "local", `${id}.webp`)].find((file) => fs.existsSync(file));
      if (!from) continue;
      const source = `data:image/webp;base64,${fs.readFileSync(from).toString("base64")}`;
      // The pubs' and churches' paintings are nearly, but not quite, solid all over, which weighs as much as the colours.
      const made = await page.evaluate(smaller, { source, side: maxSide, most: maxFileBytes, clean: from.includes("local") });
      fs.writeFileSync(path.join(OUT, `${id}.webp`), Buffer.from(made.file, "base64"));
      total += made.size;
      console.log(`${id}.webp: ${made.width}x${made.height}, ${made.size} bytes at quality ${made.quality.toFixed(2)}`);
    }
  } finally {
    await browser.close();
  }
  console.log(`${total} bytes together`);
}

// Runs in the browser: the building cut out of its picture, `side` pixels at its longest, a little sharpened, as fine as fits.
async function smaller({ source, side, most, clean = false }) {
  const image = new Image();
  image.src = source;
  await image.decode();
  const canvasOf = (width, height) => Object.assign(document.createElement("canvas"), { width, height });
  const pen = (canvas) => {
    const c = canvas.getContext("2d", { willReadFrequently: true });
    c.imageSmoothingQuality = "high";
    return c;
  };
  const whole = canvasOf(image.naturalWidth, image.naturalHeight);
  pen(whole).drawImage(image, 0, 0);
  const { data } = pen(whole).getImageData(0, 0, whole.width, whole.height);
  let [left, top, right, bottom] = [whole.width, whole.height, 0, 0];
  for (let y = 0, i = 3; y < whole.height; y++) for (let x = 0; x < whole.width; x++, i += 4) {
    if (data[i] < 40) continue;
    left = Math.min(left, x); right = Math.max(right, x + 1); top = Math.min(top, y); bottom = Math.max(bottom, y + 1);
  }
  const scale = side / Math.max(right - left, bottom - top);
  const [width, height] = [Math.round((right - left) * scale), Math.round((bottom - top) * scale)];
  // Half the size at a time, so that no line of the painting is skipped.
  let from = canvasOf(right - left, bottom - top);
  pen(from).drawImage(whole, -left, -top);
  while (from.width > width * 2) {
    const half = canvasOf(Math.round(from.width / 2), Math.round(from.height / 2));
    pen(half).drawImage(from, 0, 0, half.width, half.height);
    from = half;
  }
  const small = canvasOf(width, height);
  pen(small).drawImage(from, 0, 0, width, height);
  const soft = pen(small).getImageData(0, 0, width, height);
  const sharp = pen(small).getImageData(0, 0, width, height);
  for (let y = 1; y < height - 1; y++) for (let x = 1; x < width - 1; x++) {
    const i = (y * width + x) * 4;
    const around = [i - 4, i + 4, i - width * 4, i + width * 4];
    if (soft.data[i + 3] < 255 || around.some((j) => soft.data[j + 3] < 255)) continue;
    for (let c = 0; c < 3; c++) sharp.data[i + c] = soft.data[i + c] + 0.22 * (4 * soft.data[i + c] - around.reduce((sum, j) => sum + soft.data[j + c], 0));
  }
  if (clean) for (let i = 3; i < sharp.data.length; i += 4) if (sharp.data[i] >= 240) sharp.data[i] = 255; else if (sharp.data[i] <= 16) sharp.data[i] = 0;
  pen(small).putImageData(sharp, 0, 0);
  let quality = 0.74;
  let file;
  do { quality -= 0.02; file = await new Promise((done) => small.toBlob(done, "image/webp", quality)); } while (file.size > most && quality > (clean ? 0.16 : 0.3));
  const read = await new Promise((done) => { const r = new FileReader(); r.onload = () => done(r.result.split(",")[1]); r.readAsDataURL(file); });
  return { width, height, quality, size: file.size, file: read };
}

async function main() {
  const [flag, ...wanted] = process.argv.slice(2);
  const source = fs.readFileSync(TABLE, "utf8");
  fs.writeFileSync(TABLE, withTable(source, await landmarks()));
  if (flag === "--paint") await paint(wanted);
}

if (require.main === module) main().catch((error) => { console.error(error); process.exit(1); });
module.exports = { withTable, smaller };
