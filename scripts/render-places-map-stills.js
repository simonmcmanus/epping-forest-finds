#!/usr/bin/env node
/**
 * Draws the still pictures of the 3D Places map that stand in for it until it is there: data/places-map/still/*.webp, and the
 * numbers and small seeds of them in js/places-map.js (between "stills:start" and "stills:end"). For each screen there are two:
 * `forest`, all of it standing, and `land`, flat and from straight above, which is the first frame of the opening.
 *
 *   npm run build:places-map && npm run picture:places-map [-- land] [-- tall]   (all of them, or only those)
 *
 * Run it after anything that changes how the whole forest looks or lies: places-map/, its pictures, a town's outline. It opens
 * the app itself with the real engine, so the pictures are the live map's own first frame, wider than any screen shows it.
 * test/e2e/137-places-map-3d.spec.js checks that they still lie exactly where the live map does.
 */
const fs = require("fs");
const path = require("path");
const { spawn } = require("child_process");
const { chromium } = require("@playwright/test");

const ROOT = path.join(__dirname, "..");
const OUT = path.join(ROOT, "data/places-map/still");
const APP = path.join(ROOT, "js/places-map.js");
const PORT = Number(process.env.PORT || 8127);
const QUALITY = 0.7;
// The most a still picture may weigh, as the image budget test has it: one over it is written at a lower quality.
const MOST = require("./image-budgets.json").places3dStill.maxFileBytes;
const SEED = { width: 36, quality: 0.5 };
// How they are named: all of the forest standing, and the flat land that the opening begins with.
const KINDS = ["forest", "land"];
const only = process.argv.slice(2);
const wanted = (name) => KINDS.filter((of) => only.every((word) => word === of || word === name));
// `like`: the screen whose view of the forest this is, seen from as far off. `size`: the screen it is drawn on, `centre` where
// on that its middle is (shares), and `fine` its pixels to a CSS pixel. `crop` is the part of it that is
// kept (shares), all of it if not said. The country runs into one flat tone over `edge` of each side.
const SHOTS = {
  phone: { like: { width: 390, height: 844 }, touch: true, size: { width: 780, height: 1040 }, centre: [0.5, 0.46], fine: 1.6, edge: 0.1 },
  wide: { like: { width: 1280, height: 800 }, touch: false, size: { width: 1240, height: 860 }, centre: [0.5, 0.5], fine: 1.4, edge: 0.05 },
  tall: { like: { width: 820, height: 1180 }, touch: true, size: { width: 960, height: 1180 }, centre: [0.5, 0.44], fine: 2, edge: 0.08, crop: [0.1, 0.06, 0.9, 0.82] },
};

// Only the picture itself out of a WebP: what the browser wraps round it is as large as a seed.
function bare(url) {
  const file = Buffer.from(url.split(",")[1], "base64");
  for (let at = 12; at < file.length; at += 8 + file.readUInt32LE(at + 4) + (file.readUInt32LE(at + 4) % 2)) {
    if (file.toString("latin1", at, at + 4) !== "VP8 ") continue;
    const body = file.subarray(at, at + 8 + file.readUInt32LE(at + 4) + (file.readUInt32LE(at + 4) % 2));
    const head = Buffer.from("RIFF\0\0\0\0WEBP", "latin1");
    head.writeUInt32LE(body.length + 4, 4);
    return Buffer.concat([head, body]);
  }
  throw new Error("not the WebP that was expected");
}

async function open(browser, { viewport, touch, theme, fine = 1 }) {
  const context = await browser.newContext({ viewport, hasTouch: touch, isMobile: touch, deviceScaleFactor: fine, colorScheme: theme, reducedMotion: "reduce", serviceWorkers: "block" });
  await context.addInitScript(() => { window.__placesMap3dForce = true; });
  const page = await context.newPage();
  await page.route("**/api/cows*", (route) => route.fulfill({ contentType: "application/json", body: "[]" }));
  await page.goto(`http://localhost:${PORT}/places/`);
  await page.waitForFunction(() => typeof placesMap3d !== "undefined" && placesMap3d.mode === "forest" && placesMap3d.map.has("forest"), null, { timeout: 120000 });
  if ((await page.evaluate(() => window.ForestFindsTheme.resolved())) !== theme) throw new Error(`the app is not ${theme}`);
  await page.addStyleTag({ content: "body > *:not(:has(#placesMapStage)), .map-stage > *:not(#placesMapStage), .places-map-3d-names, .places-map-still, .christmas-robin { visibility: hidden !important; } #placesMapStage { z-index: 2147483647 !important; }" });
  return page;
}
const still = (page) => page.waitForFunction(() => { const { moving, sharp } = placesMap3d.map.state; return !moving && sharp === 1; }, null, { timeout: 60000 });
// All of it standing, or flat as the opening begins.
const pose = async (page, of) => { await page.evaluate((flat) => { placesMap3d.map.open({ still: flat }); }, of === "land"); await still(page); };
const lies = (page) => page.evaluate(() => {
  const middles = loadedTowns().map(({ bounds: [w, s, e, n] }) => [(w + e) / 2, (s + n) / 2]);
  const { boxes, at } = placesMap3d.map.lies(middles);
  return { boxes, at, towns: loadedTowns().map((town) => town.slug), far: placesMap3d.map.state.dist };
});

async function shoot(browser, name, theme) {
  const { like, touch, size, fine } = SHOTS[name];
  const model = await open(browser, { viewport: like, touch, theme });
  await pose(model, "forest");
  const { far } = await lies(model);
  await model.context().close();
  const page = await open(browser, { viewport: size, touch, theme, fine });
  await settle(page, name, far);
  const made = {};
  for (const of of wanted(name)) made[of] = await draw(page, of, name, theme);
  await page.context().close();
  return made;
}

// The part of the screen that both pictures may use: made larger or smaller until the forest is seen from as far off as on the
// screen it is like. The flat land lies in the same part.
async function settle(page, name, far) {
  const { size, centre } = SHOTS[name];
  await pose(page, "forest");
  let [w, h] = [size.width * 0.6, size.height * 0.7];
  for (let i = 0; i < 12; i += 1) {
    const now = await page.evaluate(({ w, h, centre }) => {
      const stage = placesMapStage().getBoundingClientRect();
      const [x, y] = [stage.width * centre[0] - w / 2, stage.height * centre[1] - h / 2];
      window.placesMapMeasure = () => false;
      placesMap3d.insets = { left: x - 8, top: y - 8, right: stage.width - x - w - 8, bottom: stage.height - y - h - 8 };
      placesMap3d.map.resize();
      return new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(placesMap3d.map.state.dist))));
    }, { w, h, centre });
    if (Math.abs(now / far - 1) < 0.0005) break;
    w *= now / far;
    h *= now / far;
  }
}

async function draw(page, of, name, theme) {
  const { size, edge, crop = [0, 0, 1, 1] } = SHOTS[name];
  await pose(page, of);
  await page.waitForTimeout(600);
  await still(page);
  await page.waitForTimeout(300);
  const at = await lies(page);
  const png = (await page.locator(".places-map-3d-scene").screenshot({ type: "png" })).toString("base64");
  const made = await page.evaluate(async ({ png, edge, crop, seed, quality, most }) => {
    const image = new Image();
    image.src = `data:image/png;base64,${png}`;
    await image.decode();
    const [left, top, right, bottom] = crop.map((v, i) => Math.round(v * (i % 2 ? image.height : image.width)));
    const canvas = Object.assign(document.createElement("canvas"), { width: right - left, height: bottom - top });
    const g = canvas.getContext("2d");
    g.drawImage(image, -left, -top);
    // The tone of the country: the average of what is round the edge.
    const { width: W, height: H } = canvas;
    const { data } = g.getImageData(0, 0, W, H);
    const sum = [0, 0, 0, 0];
    for (let y = 0; y < H; y += 3) for (let x = 0; x < W; x += 3) {
      if (Math.min(x / W, 1 - x / W, y / H, 1 - y / H) > edge / 2) continue;
      for (let c = 0; c < 3; c += 1) sum[c] += data[(y * W + x) * 4 + c];
      sum[3] += 1;
    }
    const tone = `#${sum.slice(0, 3).map((v) => Math.round(v / sum[3]).toString(16).padStart(2, "0")).join("")}`;
    for (const [x0, y0, x1, y1] of [[0, 0, edge * W, 0], [W, 0, W - edge * W, 0], [0, 0, 0, edge * W], [0, H, 0, H - edge * W]]) {
      const fade = g.createLinearGradient(x0, y0, x1, y1);
      for (let i = 0; i <= 8; i += 1) fade.addColorStop(i / 8, tone + Math.round(255 * (1 - (i / 8) ** 2 * (3 - i / 4))).toString(16).padStart(2, "0"));
      g.fillStyle = fade;
      g.fillRect(0, 0, W, H);
    }
    const small = Object.assign(document.createElement("canvas"), { width: seed.width, height: Math.round((seed.width * H) / W) });
    const s = small.getContext("2d");
    s.imageSmoothingQuality = "high";
    s.drawImage(canvas, 0, 0, small.width, small.height);
    // a step less fine at a time until it fits
    let picture = canvas.toDataURL("image/webp", quality);
    for (let q = quality - 0.04; q > 0.1 && atob(picture.split(",")[1]).length > most; q -= 0.04) picture = canvas.toDataURL("image/webp", q);
    return { tone, width: W, height: H, seed: small.toDataURL("image/webp", seed.quality), picture };
  }, { png, edge, crop, seed: SEED, quality: QUALITY, most: MOST });
  const file = `${of}-${name}-${theme}.webp`;
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, file), bare(made.picture));
  const [across, down] = [crop[2] - crop[0], crop[3] - crop[1]];
  const share = ([x, y]) => [(x / size.width - crop[0]) / across, (y / size.height - crop[1]) / down].map((v) => Math.round(v * 1e4) / 1e4);
  console.log(`${file}: ${made.width}x${made.height}, ${Math.round(fs.statSync(path.join(OUT, file)).size / 1024)} KB`);
  return {
    size: [size.width * across, size.height * down].map(Math.round),
    boxes: at.boxes.map(([a, b, c, d]) => [...share([a, b]), ...share([c, d])]),
    towns: Object.fromEntries(at.towns.map((slug, i) => [slug, share(at.at[i])])),
    look: { tone: made.tone, seed: `data:image/webp;base64,${bare(made.seed).toString("base64")}` },
  };
}

async function main() {
  const server = spawn(process.execPath, ["server.js"], { cwd: ROOT, env: { ...process.env, PORT: String(PORT) }, stdio: "ignore" });
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined });
  try {
    await new Promise((done) => setTimeout(done, 1500));
    const text = fs.readFileSync(APP, "utf8");
    const table = /(\/\/ stills:start.*\n)([\s\S]*?)(\/\/ stills:end)/;
    const all = new Function(`${table.exec(text)[2]}; return PLACES_MAP_STILLS;`)();
    for (const name of Object.keys(SHOTS)) {
      if (!wanted(name).length) continue;
      const [light, dark] = await Promise.all(["light", "dark"].map((theme) => shoot(browser, name, theme)));
      for (const of of wanted(name)) {
        const { size, boxes, towns, look } = light[of];
        (all[of] ||= {})[name] = { size, boxes, towns, light: look, dark: dark[of].look };
      }
    }
    const lines = (of) => Object.entries(all[of]).map(([name, { size, boxes, towns, light, dark }]) => [
      `    ${name}: {`,
      `      size: ${JSON.stringify(size)}, boxes: ${JSON.stringify(boxes)},`,
      `      towns: ${JSON.stringify(towns)},`,
      `      light: ${JSON.stringify(light)},`,
      `      dark: ${JSON.stringify(dark)},`,
      "    },",
    ].join("\n"));
    fs.writeFileSync(APP, text.replace(table, (_, a, was, b) => `${a}const PLACES_MAP_STILLS = {\n${KINDS.map((of) => `  ${of}: {\n${lines(of).join("\n")}\n  },\n`).join("")}};\n${b}`));
  } finally {
    await browser.close();
    server.kill();
  }
}

main().catch((error) => { console.error(error); process.exit(1); });
