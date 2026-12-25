"use strict";
// What a visitor downloads: no served image bigger, in pixels or bytes, than scripts/image-budgets.json allows.
// Fix a failure by running python3 scripts/optimise_images.py (spec/spec-icons.md, "Image size budgets").
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const ROOT = path.join(__dirname, "..");
const BUDGETS = require("../scripts/image-budgets.json");
const MANIFEST = require("../scripts/image-manifest.json");
const webpSize = require("../scripts/lib/webp-size.js");
const RUN = "run python3 scripts/optimise_images.py";

const excluded = BUDGETS.exclude.map((pattern) => new RegExp(pattern));
function walk(dir) {
  return fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? walk(`${dir}/${entry.name}`) : [`${dir}/${entry.name}`]);
}
const files = BUDGETS.roots.flatMap(walk).filter((file) => file.endsWith(".png") && !excluded.some((re) => re.test(file)));

function png(file) {
  const bytes = fs.readFileSync(path.join(ROOT, file));
  return { bytes: bytes.length, width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20), palette: bytes[25] === 3 };
}
const maxSide = (file) => BUDGETS.rules.find((rule) => new RegExp(rule.match).test(file))?.max;

test("every served PNG is no larger on screen than it is shown", () => {
  assert.ok(files.length > 300, `found the served images (${files.length})`);
  const oversize = files.filter((file) => { const { width, height } = png(file); return !(Math.max(width, height) <= maxSide(file)); });
  assert.deepEqual(oversize, [], `larger than the size rule: ${RUN}`);
});

test("every served PNG downloads within its byte budget", () => {
  const { bytesPerPixel, overheadBytes, paletteRequiredAboveBytes } = BUDGETS.budget;
  const heavy = files.filter((file) => {
    const { bytes, width, height, palette } = png(file);
    return bytes > width * height * bytesPerPixel + overheadBytes || (!palette && bytes > paletteRequiredAboveBytes);
  });
  assert.deepEqual(heavy, [], `heavier than the budget: ${RUN}`);
});

test("every optimised image keeps its original, which is at least as big", () => {
  const wrong = files.filter((file) => {
    const served = png(file);
    const original = `image-originals/${file}`;
    if (!fs.existsSync(path.join(ROOT, original))) return served.palette;
    const kept = png(original);
    return served.width > kept.width || served.height > kept.height
      || served.bytes > Math.max(kept.bytes, BUDGETS.budget.paletteRequiredAboveBytes);
  });
  assert.deepEqual(wrong, [], `original missing from image-originals/, or smaller than the served file: ${RUN}`);
});

test("large homepage photos have smaller WebP copies for the size they are shown at", () => {
  for (const entry of BUDGETS.responsive) {
    for (const { file, size, maxBytes } of entry.outputs) {
      assert.ok(fs.existsSync(path.join(ROOT, file)), `${file} exists: ${RUN}`);
      const bytes = fs.readFileSync(path.join(ROOT, file));
      assert.equal(bytes.toString("ascii", 8, 16), "WEBPVP8 ", `${file} is a lossy WebP`);
      assert.deepEqual([bytes.readUInt16LE(26) & 0x3fff, bytes.readUInt16LE(28) & 0x3fff], [size, size], `${file} is ${size}px square`);
      assert.ok(bytes.length <= maxBytes, `${file} is ${bytes.length} bytes, over ${maxBytes}`);
    }
  }
});

for (const [which, budget, count] of [["", "places3d", 18], [" large", "places3dClose", 18], [" still", "places3dStill", 6]]) {
  test(`the 3D Places map's${which} pictures are no taller than they are drawn, and download within their budget together`, () => {
    const { root, maxHeight, maxFileBytes, maxTotalBytes } = BUDGETS[budget];
    const pictures = fs.readdirSync(path.join(ROOT, root)).filter((name) => name.endsWith(".webp")).map((name) => {
      const file = `${root}/${name}`;
      const bytes = fs.readFileSync(path.join(ROOT, file));
      return { file, bytes: bytes.length, height: webpSize(bytes).height };
    });
    assert.ok(pictures.length >= count, `found the pictures (${pictures.length})`);
    assert.deepEqual(pictures.filter(({ bytes, height }) => height > maxHeight || bytes > maxFileBytes), []);
    const total = pictures.reduce((sum, { bytes }) => sum + bytes, 0);
    assert.ok(total <= maxTotalBytes, `${total} bytes together, over ${maxTotalBytes}`);
  });
}

test("every served image with a kept original is the file the optimiser wrote from it", () => {
  const stale = files.filter((file) => fs.existsSync(path.join(ROOT, "image-originals", file))
    && MANIFEST[file] !== crypto.createHash("sha256").update(fs.readFileSync(path.join(ROOT, file))).digest("hex"));
  assert.deepEqual(stale, [], `changed since the optimiser ran, so its original is stale: ${RUN}`);
});
