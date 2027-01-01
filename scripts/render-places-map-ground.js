#!/usr/bin/env node
"use strict";
/**
 * Paints all the land of the 3D Places map as it is seen from far off, with every house, tree and street on it:
 * data/places-map/ground/phone.webp and wide.webp.
 *
 *   npm run ground:places-map            both, or: npm run ground:places-map -- wide
 *
 * Run it after `node scripts/build-places-towns.js`, and after anything that changes how a town's ground, houses or small trees are
 * drawn (places-map/src/: streets.js, detail.js, stature.js, ground.js, planting.js) or a town's outline. It runs places-map/src/painting.js in a
 * browser, which draws with the engine's own code. test/places-map-stills.test.js says when its data has changed since. The still pictures of the
 * forest lie on it, so those come after it: npm run picture:places-map -- stale
 */
const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { chromium } = require("@playwright/test");
const { inBrowser } = require("./build-places-map.js");
const { current, drew, stamps } = require("./lib/places-map-stamps.js");

const ROOT = path.join(__dirname, "..");
const OUT = path.join(ROOT, "data/places-map/ground");
const PORT = Number(process.env.PORT || 8128);
const NAMES = ["phone", "wide"];
const { maxFileBytes } = require("./image-budgets.json").places3dGround;

async function main() {
  const wanted = process.argv.slice(2).filter((a) => !a.startsWith("--"));
  await current();
  const from = await stamps();
  const code = await inBrowser("painting.js", "Painting");
  const server = spawn(process.execPath, ["server.js"], { cwd: ROOT, env: { ...process.env, PORT: String(PORT) }, stdio: "ignore" });
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined });
  try {
    await new Promise((done) => setTimeout(done, 1200));
    fs.mkdirSync(OUT, { recursive: true });
    const context = await browser.newContext({ deviceScaleFactor: 2, serviceWorkers: "block" });
    await Promise.all(NAMES.map(async (name, index) => {
      if (wanted.length && !wanted.includes(name)) return;
      const page = await context.newPage();
      page.on("pageerror", (error) => console.error(error.message));
      page.on("console", (message) => message.type() === "error" && console.error(message.text()));
      await page.goto(`http://localhost:${PORT}/data/places-map/panes.txt`).catch(() => {});
      await page.setContent("<!doctype html><title>The ground</title>");
      await page.addScriptTag({ content: code });
      const made = await page.evaluate(async ({ index, most, base }) => {
        const { canvas, houses, trees } = await Painting.painting({ index, base });
        const put = (quality) => new Promise((done) => canvas.toBlob(done, "image/webp", quality));
        // a step less fine at a time until it fits
        let quality = 0.8;
        let file = await put(quality);
        while (file.size > most && quality > 0.2) file = await put((quality -= 0.04));
        const read = (blob) => new Promise((done) => { const r = new FileReader(); r.onload = () => done(r.result.split(",")[1]); r.readAsDataURL(blob); });
        const whole = await new Promise((done) => canvas.toBlob(done, "image/png"));
        return { width: canvas.width, height: canvas.height, houses, trees, quality, file: await read(file), whole: await read(whole) };
      }, { index, most: maxFileBytes[name], base: `http://localhost:${PORT}/data/places-map/` });
      fs.writeFileSync(path.join(OUT, `${name}.webp`), Buffer.from(made.file, "base64"));
      if (process.env.KEEP) fs.writeFileSync(path.join(process.env.KEEP, `${name}.png`), Buffer.from(made.whole, "base64"));
      console.log(`${name}.webp: ${made.width}x${made.height}, ${Math.round(fs.statSync(path.join(OUT, `${name}.webp`)).size / 1024)} KB at quality ${made.quality.toFixed(2)}; ${made.houses} houses, ${made.trees} trees`);
      drew([`ground-${name}`], from);
    }));
  } finally {
    await browser.close();
    server.kill();
  }
}

main().catch((error) => { console.error(error); process.exit(1); });
