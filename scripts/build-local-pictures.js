#!/usr/bin/env node
"use strict";
/**
 * The pictures of the painted pubs and churches that only a raised town of the 3D Places map has (places-map/data/locals.json), from
 * their source paintings, transparent PNGs named <id>.png that are not kept in this repository:
 *
 *   node scripts/build-local-pictures.js <folder of PNGs> [id ...]
 *
 * One with no <id>.png is painted from <id>-front.png, the front of its three elevation pictures: the stations' buildings.
 * For each with a town: data/places-map/local/<id>.webp and data/places-map/close/local/<id>.webp, its width for its height in
 * locals.json, and where its bushes can stand in places-map/data/bushes.json. For each without one: its icon,
 * data/icons/places/<id>.webp (the icons of the others are painted by `npm run icons:places -- --paint`, run next). Then
 * `npm run build:places-map`. Sizes and weights: places3dLocal, places3dLocalClose and placePaintings in scripts/image-budgets.json.
 */
const fs = require("node:fs");
const path = require("node:path");
const { smaller } = require("./build-place-pictures.js");

const ROOT = path.join(__dirname, "..");
const LOCALS = path.join(ROOT, "places-map/data/locals.json");
const BUSHES = path.join(ROOT, "places-map/data/bushes.json");
const BUDGETS = require("./image-budgets.json");
const { places3dLocal, places3dLocalClose, placePaintings } = BUDGETS;
// Where the door is taken to be, across the painting: no bush stands before the middle of a building.
const DOOR = [0.36, 0.64];

const save = (file, made) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.from(made.file, "base64"));
};
const round = (v) => Math.round(v * 1000) / 1000;

// Runs in the browser: the two lower corners of a building, each as how far across and how far up from its foot, in parts of it.
async function corners(source) {
  const image = new Image();
  image.src = source;
  await image.decode();
  const { naturalWidth: w, naturalHeight: h } = image;
  const context = Object.assign(document.createElement("canvas"), { width: w, height: h }).getContext("2d", { willReadFrequently: true });
  context.drawImage(image, 0, 0);
  const { data } = context.getImageData(0, 0, w, h);
  const low = Array.from({ length: w }, (_, x) => {
    for (let y = h - 1; y >= 0; y--) if (data[(y * w + x) * 4 + 3] > 100) return (h - 1 - y) / h;
    return 1;
  });
  const near = low.map((up, x) => [x / w, up]).filter(([, up]) => up < 0.14);
  return { left: near[0] || [0.05, 0.03], right: near[near.length - 1] || [0.95, 0.03] };
}

// data/bushes.json with these lines in it, and the rest of it as it was.
function withBushes(source, bushes) {
  const kept = source.trimEnd().replace(/\}$/, "").trimEnd().split("\n").filter((line) => !bushes.has(/^\s*"([^"]+)": \[[^\]]*\],?$/.exec(line)?.[1]));
  const lines = [...bushes].map(([id, value]) => `  ${JSON.stringify(id)}: [${value.join(", ")}]`);
  return `${[kept.join("\n").replace(/,$/, ""), ...lines].join(",\n")}\n}\n`;
}

async function main() {
  const [from, ...wanted] = process.argv.slice(2);
  if (!from) throw new Error("Which folder are the source paintings in?");
  const list = JSON.parse(fs.readFileSync(LOCALS, "utf8"));
  const bushes = new Map();
  const { chromium } = require("@playwright/test");
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined });
  try {
    const page = await browser.newPage();
    // A busy one that would have to be painted coarsely to fit is painted a little smaller instead.
    const paint = async (source, { maxHeight, maxFileBytes }) => {
      for (let side = maxHeight; ; side = Math.round(side * 0.9)) {
        const made = await page.evaluate(smaller, { source, side, most: maxFileBytes, clean: true });
        if (made.size <= maxFileBytes && made.quality >= 0.42) return made;
        if (side < maxHeight / 2) throw new Error("a picture that cannot be made small enough");
      }
    };
    for (const entry of list) {
      if (wanted.length && !wanted.includes(entry.id)) continue;
      const painting = [`${entry.id}.png`, `${entry.id}-front.png`].map((name) => path.join(from, name)).find((file) => fs.existsSync(file)) || path.join(from, `${entry.id}.png`);
      const source = `data:image/png;base64,${fs.readFileSync(painting).toString("base64")}`;
      if (!entry.t) {
        save(path.join(ROOT, placePaintings.root, `${entry.id}.webp`), await paint(source, { maxHeight: placePaintings.maxSide, maxFileBytes: placePaintings.maxFileBytes }));
        continue;
      }
      const small = await paint(source, places3dLocal);
      save(path.join(ROOT, places3dLocal.root, `${entry.id}.webp`), small);
      const close = await paint(source, places3dLocalClose);
      save(path.join(ROOT, places3dLocalClose.root, `${entry.id}.webp`), close);
      entry.a = round(close.width / close.height);
      const { left, right } = await page.evaluate(corners, `data:image/webp;base64,${close.file}`);
      bushes.set(entry.id, [...left, ...right, ...DOOR, close.width / close.height].map(round));
      console.log(`${entry.id}: ${small.size} and ${close.size} bytes`);
    }
  } finally {
    await browser.close();
  }
  fs.writeFileSync(LOCALS, `[\n${list.map((entry) => ` ${JSON.stringify(entry)}`).join(",\n")}\n]\n`);
  fs.writeFileSync(BUSHES, withBushes(fs.readFileSync(BUSHES, "utf8"), bushes));
}

main().catch((error) => { console.error(error); process.exit(1); });
