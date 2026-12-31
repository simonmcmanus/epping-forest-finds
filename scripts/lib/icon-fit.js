"use strict";

/**
 * The one rule the map pointer imposes on artwork, and the PNG reading needed
 * to check it.
 *
 * drawPngMapIcon() (js/renderer.js) draws a white pointer whose head has
 * radius R, then paints the artwork centred in that head at 1.85R across. So
 * a pixel at normalised radius p -- its distance from the image centre over
 * the image width -- lands at 1.85pR, and anything past p = 1/1.85 spills out
 * of the pointer. Both scripts/generate-map-icons.js (new artwork, from SVG)
 * and scripts/refit-map-icons.js (the original PNGs) measure against that.
 */

const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");

// Where the artwork actually overflows the pointer. Keep in sync with the
// draw multiplier in drawPngMapIcon() (js/renderer.js) -- this is
// documentation only, not read by that code, so a change there needs the
// same change here.
const SPILL_POINT = 1 / 1.85;

// What both scripts hold icons to, leaving room for the antialiased edge.
const FIT_LIMIT = 0.52;

// The icons that are app chrome rather than map pins: the nav buttons, the
// filter group and chip icons, and the generated launcher icons. They are
// drawn in a button, a chip, a page's <link> or the manifest, where filling
// their box is right, so the pointer rule does not apply to them.
const UI_ONLY_ICONS = new Set([
  "feedback", "filter", "home", "nearby", "pin", "settings", "tick", "walking",
  "food", "nature", "history", "stories", "campsite", "logo", "walk-start",
  "walks-walking", "walks-waymarked", "walking-small", "walking-large", "walking-far", "walking-detail", "walk-start-large",
  "difficulty-mountain", "walk-stat-stops", "walk-stat-distance", "walk-stat-time",
  "walk-open-in-maps", "walk-share", "did-you-know", "ui-search", "ui-community",
  "ui-settings-heritage",
]);

/** The registry entries that are drawn inside the map pointer. */
// A town's landmark picture (town-<slug>) is the About figure: trimmed, non-square page artwork, never a map pin.
const TOWN_LANDMARK_PICTURE = /^town-(epping|buckhurst-hill|loughton|theydon-bois|chingford|woodford|wanstead|leytonstone|walthamstow|leyton|waltham-abbey|high-beach)$/;

function mapIconEntries(iconPaths) {
  // town-*-badge and walk-badge-* are page/UI artwork, never map pins. monarch-* are the tree
  // history card's portraits: drawn in a badge in the inspector, never in a pin.
  return Object.entries(iconPaths).filter(([slug]) => !UI_ONLY_ICONS.has(slug) && !slug.startsWith("monarch-") &&
    !/^town-[a-z-]+-badge$/.test(slug) && !TOWN_LANDMARK_PICTURE.test(slug) && !/^walk-badge-[a-z0-9-]+$/.test(slug));
}

/**
 * Decode a PNG to RGBA bytes: 8-bit RGB or RGBA, or a palette PNG (1, 2, 4 or 8 bits, with tRNS), which is
 * what scripts/optimise_images.py ships.
 */
function pngPixels(buffer) {
  let offset = 8;
  let width = 0;
  let height = 0;
  let depth = 0;
  let colourType = 0;
  let palette = null;
  let alphas = null;
  const chunks = [];
  while (offset < buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString("ascii", offset + 4, offset + 8);
    const data = buffer.subarray(offset + 8, offset + 8 + length);
    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      depth = data[8];
      colourType = data[9];
      const supported = colourType === 3 ? [1, 2, 4, 8].includes(depth) : depth === 8 && (colourType === 2 || colourType === 6);
      if (!supported) throw new Error("expected an 8-bit RGB, RGBA or palette PNG");
      if (data[12]) throw new Error("interlaced PNGs are not supported");
    } else if (type === "PLTE") {
      palette = data;
    } else if (type === "tRNS") {
      alphas = data;
    } else if (type === "IDAT") {
      chunks.push(data);
    } else if (type === "IEND") break;
    offset += 12 + length;
  }

  const raw = zlib.inflateSync(Buffer.concat(chunks));
  const channels = colourType === 6 ? 4 : colourType === 2 ? 3 : 1;
  const bpp = colourType === 3 ? 1 : channels; // the filters' "pixel to the left", in bytes
  const stride = Math.ceil((width * channels * depth) / 8);
  const lines = Buffer.alloc(height * stride);
  let pos = 0;
  for (let y = 0; y < height; y++) {
    const filter = raw[pos++];
    const line = raw.subarray(pos, pos + stride);
    pos += stride;
    const prev = y > 0 ? lines.subarray((y - 1) * stride, y * stride) : Buffer.alloc(stride);
    const cur = lines.subarray(y * stride, (y + 1) * stride);
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? cur[i - bpp] : 0;
      const b = prev[i];
      const c = i >= bpp ? prev[i - bpp] : 0;
      let v = line[i];
      if (filter === 1) v = (v + a) & 255;
      else if (filter === 2) v = (v + b) & 255;
      else if (filter === 3) v = (v + ((a + b) >> 1)) & 255;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        v = (v + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 255;
      } else if (filter !== 0) throw new Error(`unsupported PNG filter ${filter}`);
      cur[i] = v;
    }
  }
  if (colourType === 6) return { width, height, data: lines };

  const out = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      if (colourType === 2) {
        lines.copy(out, o, y * stride + x * 3, y * stride + x * 3 + 3);
        out[o + 3] = 255;
      } else {
        const bit = x * depth;
        const index = (lines[y * stride + (bit >> 3)] >> (8 - depth - (bit % 8))) & ((1 << depth) - 1);
        palette.copy(out, o, index * 3, index * 3 + 3);
        out[o + 3] = alphas && index < alphas.length ? alphas[index] : 255;
      }
    }
  }
  return { width, height, data: out };
}

/**
 * The distance from the image centre to its furthest visible pixel, over the
 * image width. Compare against FIT_LIMIT.
 */
function pngContentRadius(buffer) {
  const { width, height, data } = pngPixels(buffer);
  const cx = (width - 1) / 2;
  const cy = (height - 1) / 2;
  let max = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3] < 32) continue;
      const r = Math.hypot(x - cx, y - cy) / width;
      if (r > max) max = r;
    }
  }
  return max;
}

/**
 * Playwright's own browser where it is installed, or the one a sandbox
 * provides via PLAYWRIGHT_CHROMIUM_EXECUTABLE / PLAYWRIGHT_BROWSERS_PATH.
 * Returns null to let Playwright pick for itself.
 */
function chromiumExecutable() {
  const configured = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE;
  if (configured && fs.existsSync(configured)) return configured;
  const root = process.env.PLAYWRIGHT_BROWSERS_PATH;
  if (!root || !fs.existsSync(root)) return null;
  for (const entry of fs.readdirSync(root)) {
    if (!entry.startsWith("chromium-")) continue;
    const candidate = path.join(root, entry, "chrome-linux/chrome");
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

module.exports = {
  SPILL_POINT,
  FIT_LIMIT,
  UI_ONLY_ICONS,
  mapIconEntries,
  pngPixels,
  pngContentRadius,
  chromiumExecutable,
};
