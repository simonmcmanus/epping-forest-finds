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
 *   npm run gen:icons -- badge     # only the town badges
 *
 * Town badge masters (town-<slug>-badge.png) are not map icons: each yields only the
 * trimmed badge files, compressed with pngquant (which must be installed).
 *
 * It also enforces the one rule the renderer cares about, which lives in
 * scripts/lib/icon-fit.js: artwork is drawn at 1.85x the pin head's radius,
 * so content past 1/1.85 of its own half-width spills out of the pointer.
 * Icons are designed to r=128 of the 256 viewBox (0.5, which draws to 0.925R)
 * and this fails the build past FIT_LIMIT rather than letting one ship.
 * scripts/refit-map-icons.js holds the original PNGs to the same ceiling.
 */

const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const { FIT_LIMIT, pngContentRadius, pngPixels, chromiumExecutable } = require("./lib/icon-fit");

const APP_ROOT = path.join(__dirname, "..");
const SRC_DIR = path.join(APP_ROOT, "data/icons/src");
const OUT_DIR = path.join(APP_ROOT, "data/icons");
const SIZE = 256;
// Illustrated masters are fitted consistently while preserving their proportions.
const RASTER_RADIUS = 0.48;

// A town badge is written as town-<slug>-badge.png at BADGE_WIDTH and as -96, -192 and -384 files of that many pixels
// wide (the srcset descriptors in js/categories.js); each height follows its artwork.
const BADGE_WIDTH = 160;
const BADGE_DERIVATIVE_WIDTHS = [96, 192, 384];

function isTownBadgeSource(file) {
  return /^town-[a-z-]+-badge\.png$/.test(file);
}

function quantise(png) {
  try {
    return execFileSync("pngquant", ["--quality", "70-95", "--speed", "1", "-"], { input: png, maxBuffer: 16 * 1024 * 1024 });
  } catch (error) {
    throw new Error(`pngquant could not compress a badge: ${error.message}`);
  }
}

// A town's landmark picture (town-<slug>.png) is the About figure, not a map icon: its master is already the trimmed, non-square file that is served, and js/towns.js TOWN_FIGURE_SIZES gives its display size.
function isTownLandmarkPicture(file) {
  return /^town-(epping|buckhurst-hill|loughton|theydon-bois|chingford|woodford|wanstead|leytonstone|walthamstow|leyton|forest-gate|waltham-abbey|high-beach)\.png$/.test(file);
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
    .filter((f) => !isTownLandmarkPicture(path.basename(f)))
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

  // A town badge master yields only the badge files (UI art, see UI_ONLY_ICONS, never drawn in a pin): trimmed
  // tight, no pin padding, for lists, headers, buttons and tiles.
  const jobs = sources.flatMap((file) => {
    const name = file.replace(/\.(svg|png)$/, "");
    if (!isTownBadgeSource(file)) return [{ file, name, badge: null }];
    return [{ file, name, badge: BADGE_WIDTH },
      ...BADGE_DERIVATIVE_WIDTHS.map((width) => ({ file, name: `${name}-${width}`, badge: width }))];
  });
  // Fail before launching a browser when pngquant is missing.
  if (jobs.some((job) => job.badge)) {
    try {
      execFileSync("pngquant", ["--version"], { stdio: "ignore" });
    } catch {
      throw new Error("pngquant is required to build the town badges: install it (apt-get install pngquant / brew install pngquant).");
    }
  }

  const failures = [];
  for (const { file, name, badge } of jobs) {
    const source = fs.readFileSync(path.join(SRC_DIR, file));
    const raster = file.endsWith(".png");
    let artwork;
    let badgeSize = null;
    if (raster) {
      const sourceRadius = pngContentRadius(source);
      if (!sourceRadius) throw new Error(`${file} has no visible artwork`);
      const { width: srcWidth, height: srcHeight, data } = pngPixels(source);
      let width = SIZE * RASTER_RADIUS / sourceRadius;
      let left = (SIZE - width) / 2;
      let top = (SIZE - width * srcHeight / srcWidth) / 2;
      if (badge) {
        // Every town badge file of one size has the same pixel width, trimmed tight to its artwork, height by aspect.
        const box = contentBox(data, srcWidth, srcHeight);
        const scale = badge / (box.right - box.left + 1);
        width = srcWidth * scale;
        left = -box.left * scale;
        top = -box.top * scale;
        badgeSize = { width: badge, height: Math.ceil((box.bottom - box.top + 1) * scale) };
      }
      const height = width * srcHeight / srcWidth;
      artwork = `<img src="data:image/png;base64,${source.toString("base64")}" ` +
        `style="position:absolute;left:${left}px;top:${top}px;width:${width}px;height:${height}px">`;
    } else {
      artwork = source.toString("utf8");
    }
    await page.setViewportSize(badgeSize || { width: SIZE, height: SIZE });
    await page.setContent(
      `<!DOCTYPE html><style>html,body{margin:0;padding:0;background:transparent}` +
      `svg{display:block;width:${SIZE}px;height:${SIZE}px}</style>${artwork}`
    );
    if (raster) await page.locator("img").evaluate((img) => img.decode());
    const png = await page.screenshot({ omitBackground: true });
    const radius = pngContentRadius(png);
    const spills = !badge && radius > FIT_LIMIT;
    if (spills) failures.push({ name, radius });
    else {
      const output = path.join(OUT_DIR, `${name}.png`);
      fs.mkdirSync(path.dirname(output), { recursive: true });
      fs.writeFileSync(output, badge ? quantise(png) : png);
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
