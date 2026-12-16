#!/usr/bin/env node
"use strict";

/**
 * Rasterises SVG and PNG masters in data/icons/src/ to 256x256 map assets.
 *
 * SVG drawings and illustrated PNG masters are retained as sources; the
 * 256px PNGs are build output committed alongside them. Re-run
 * after editing a source:
 *
 *   npm run gen:icons              # every source
 *   npm run gen:icons -- memorial  # only sources matching "memorial"
 *
 * It also enforces the one rule the renderer cares about, which lives in
 * scripts/lib/icon-fit.js: artwork is drawn at 1.85x the pin head's radius,
 * so content past 1/1.85 of its own half-width spills out of the pointer.
 * Icons are designed to r=128 of the 256 viewBox (0.5, which draws to 0.925R)
 * and this fails the build past FIT_LIMIT rather than letting one ship.
 * scripts/refit-map-icons.js holds the original PNGs to the same ceiling.
 */

const fs = require("node:fs");
const path = require("node:path");

const { FIT_LIMIT, pngContentRadius, pngPixels, chromiumExecutable } = require("./lib/icon-fit");

const APP_ROOT = path.join(__dirname, "..");
const SRC_DIR = path.join(APP_ROOT, "data/icons/src");
const OUT_DIR = path.join(APP_ROOT, "data/icons");
const SIZE = 256;
// Illustrated masters are fitted consistently while preserving their proportions.
const RASTER_RADIUS = 0.48;

// Town badges fill this much of a 256 canvas on their longer side (uniform scale), then are trimmed to the artwork.
const BADGE_BOX = 248;
const BADGE_CANVAS = 320; // room for the badge plus its margin

function isTownBadgeSource(file) {
  return /^town-(?!epping-forest)[a-z-]+-sign-no-post\.png$/.test(file);
}

function contentBox(data, width, height) {
  const box = { left: width, right: -1, top: height, bottom: -1 };
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3] < 32) continue;
      if (x < box.left) box.left = x;
      if (x > box.right) box.right = x;
      if (y < box.top) box.top = y;
      if (y > box.bottom) box.bottom = y;
    }
  }
  return box;
}

async function main() {
  const filter = process.argv.slice(2).filter((a) => !a.startsWith("-"));
  const sources = fs.readdirSync(SRC_DIR, { recursive: true })
    .filter((f) => /\.(svg|png)$/.test(f))
    // The monarch portrait masters (1024px, 768px or 384px) are served as 192px files in data/icons/monarchs/; they are not circular map icons.
    .filter((f) => !f.split(path.sep).includes("monarchs"))
    .filter((f) => !filter.length || filter.some((needle) => f.includes(needle)))
    .sort();

  if (!sources.length) {
    console.error(`No sources in ${SRC_DIR}${filter.length ? ` matching ${filter.join(", ")}` : ""}.`);
    process.exitCode = 1;
    return;
  }

  const names = sources.map((file) => file.replace(/\.(svg|png)$/, ""));
  if (new Set(names).size !== names.length) {
    throw new Error("Each icon must have just one SVG or PNG master, not both.");
  }

  const { chromium } = require("@playwright/test");
  const executablePath = chromiumExecutable();
  const browser = await chromium.launch(executablePath ? { executablePath } : {});
  const page = await browser.newPage({
    viewport: { width: SIZE, height: SIZE },
    deviceScaleFactor: 1,
  });

  // Each town's no-post sign also yields a "-badge": the same artwork filling a BADGE_BOX square (no pin
  // padding), for lists, headers, buttons and tiles. It is UI-only (see UI_ONLY_ICONS), never drawn in a pin.
  const jobs = sources.flatMap((file) => {
    const list = [{ file, badge: false }];
    if (isTownBadgeSource(file)) list.push({ file, badge: true });
    return list;
  });

  const failures = [];
  for (const { file, badge } of jobs) {
    const source = fs.readFileSync(path.join(SRC_DIR, file));
    const raster = file.endsWith(".png");
    let artwork;
    let clip = null;
    if (raster) {
      const sourceRadius = pngContentRadius(source);
      if (!sourceRadius) throw new Error(`${file} has no visible artwork`);
      const { width: srcWidth, height: srcHeight, data } = pngPixels(source);
      let width = SIZE * RASTER_RADIUS / sourceRadius;
      let left = (SIZE - width) / 2;
      let top = (SIZE - width * srcHeight / srcWidth) / 2;
      if (badge) {
        const box = contentBox(data, srcWidth, srcHeight);
        const artW = box.right - box.left + 1;
        const artH = box.bottom - box.top + 1;
        const scale = Math.min(BADGE_BOX / artW, BADGE_BOX / artH);
        width = srcWidth * scale;
        left = BADGE_CANVAS / 2 - ((box.left + box.right + 1) / 2) * scale;
        top = BADGE_CANVAS / 2 - ((box.top + box.bottom + 1) / 2) * scale;
        // Trim to the artwork plus a margin of 6% per side, so the corners stay transparent (the icon
        // registry test requires it) and the file carries no other hidden padding. The image is non-square.
        const cw = Math.ceil(artW * scale * 1.12);
        const ch = Math.ceil(artH * scale * 1.12);
        clip = { x: Math.round((BADGE_CANVAS - cw) / 2), y: Math.round((BADGE_CANVAS - ch) / 2), width: cw, height: ch };
      }
      const height = width * srcHeight / srcWidth;
      artwork = `<img src="data:image/png;base64,${source.toString("base64")}" ` +
        `style="position:absolute;left:${left}px;top:${top}px;width:${width}px;height:${height}px">`;
    } else {
      artwork = source.toString("utf8");
    }
    await page.setViewportSize({ width: badge ? BADGE_CANVAS : SIZE, height: badge ? BADGE_CANVAS : SIZE });
    await page.setContent(
      `<!DOCTYPE html><style>html,body{margin:0;padding:0;background:transparent}` +
      `svg{display:block;width:${SIZE}px;height:${SIZE}px}</style>${artwork}`
    );
    if (raster) await page.locator("img").evaluate((img) => img.decode());
    const png = await page.screenshot(clip ? { omitBackground: true, clip } : { omitBackground: true });
    const radius = pngContentRadius(png);
    const name = badge ? file.replace(/-sign-no-post\.png$/, "-badge") : file.replace(/\.(svg|png)$/, "");
    const spills = !badge && radius > FIT_LIMIT;
    if (spills) failures.push({ name, radius });
    else {
      const output = path.join(OUT_DIR, `${name}.png`);
      fs.mkdirSync(path.dirname(output), { recursive: true });
      fs.writeFileSync(output, png);
    }
    console.log(
      `${spills ? "SPILLS" : "  ok  "} ${name.padEnd(28)} content radius ${radius.toFixed(3)} / ${FIT_LIMIT}`
    );
  }

  await browser.close();

  if (failures.length) {
    console.error(
      `\n${failures.length} icon(s) reach outside the pointer and were not written:\n` +
      failures.map((f) => `  ${f.name} (${f.radius.toFixed(3)})`).join("\n") +
      `\nKeep the drawing inside a circle of radius 128 on the 256 viewBox.`
    );
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
