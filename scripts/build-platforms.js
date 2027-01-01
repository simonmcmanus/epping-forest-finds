#!/usr/bin/env node
"use strict";
/**
 * The stations' platforms on the 3D map, from their front, side and back pictures (station-<name>-platform-front.png and so on, not
 * kept in this repository):
 *
 *   node scripts/build-platforms.js <folder of PNGs> [station-<name> ...]
 *
 * To add a station's: put its pictures in the folder, give it an entry in scripts/platform-shapes.json (lib/platform-shape.js says
 * what is measured), run this and `npm run build:places-map`. Its station has to be one of the map's (locals.json, monuments.js),
 * and it stands on the drawn line nearest to it. Writes data/places-map/platforms/<id>.webp and places-map/data/platforms.json.
 */
const fs = require("node:fs");
const path = require("node:path");
const { platform } = require("./lib/platform-shape.js");
const { look, pack, VIEWS, FINE, GAP } = require("./build-pub-shapes.js");

const ROOT = path.join(__dirname, "..");
const measures = require("./platform-shapes.json");
const SHAPES = path.join(ROOT, "places-map/data/platforms.json");
const OUT = path.join(ROOT, "data/places-map/platforms");
const { maxFileBytes } = require("./image-budgets.json").places3dPlatforms;
/* drawn small on the map, so packed no finer than this */
const SMALL = Math.min(FINE, 192);

async function main() {
  const [from, ...wanted] = process.argv.slice(2);
  if (!from) throw new Error("Which folder are the elevation pictures in?");
  const shapes = fs.existsSync(SHAPES) ? JSON.parse(fs.readFileSync(SHAPES, "utf8")) : {};
  const { chromium } = require("@playwright/test");
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined });
  try {
    const page = await browser.newPage();
    fs.mkdirSync(OUT, { recursive: true });
    for (const id of wanted.length ? wanted : Object.keys(measures)) {
      const sources = Object.fromEntries(VIEWS.map((view) => [view, `data:image/png;base64,${fs.readFileSync(path.join(from, `${id}-platform-${view}.png`)).toString("base64")}`]));
      const read = await page.evaluate(look, sources);
      const plan = {};
      let x = 0;
      const tall = read.front.box[3] - read.front.box[1];
      for (const view of VIEWS) {
        const { box } = read[view];
        const scale = Math.min(1, SMALL / tall);
        plan[view] = { box, at: [x, 0], scale };
        x += Math.ceil((box[2] - box[0]) * scale) + GAP;
      }
      const size = [x - GAP, Math.max(...VIEWS.map((view) => Math.round((plan[view].box[3] - plan[view].box[1]) * plan[view].scale)))];
      const made = await page.evaluate(pack, { sources, plan, size, most: maxFileBytes, hard: true });
      fs.writeFileSync(path.join(OUT, `${id}.webp`), Buffer.from(made.file, "base64"));
      shapes[id] = platform(measures[id], plan, size);
      console.log(`${id}: ${size.join(" x ")}, ${made.size} bytes, ${shapes[id].long} long`);
    }
  } finally {
    await browser.close();
  }
  fs.writeFileSync(SHAPES, `{\n${Object.keys(shapes).sort().map((id) => ` ${JSON.stringify(id)}: ${JSON.stringify(shapes[id])}`).join(",\n")}\n}\n`);
}

main().catch((error) => { console.error(error); process.exit(1); });
