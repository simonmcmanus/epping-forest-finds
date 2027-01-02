#!/usr/bin/env node
/**
 * Draws the still pictures of the 3D Places map that stand in for it until it is there: data/places-map/still/*.webp, and the
 * numbers and small seeds of them in js/places-map.js (those of the towns in js/places-town-still.js, which has one up
 * at the page's first paint), between "stills:start" and "stills:end". For each screen there are two:
 * `forest`, all of it standing, and `land`, flat and from straight above, which is the first frame of the opening. `town` is each
 * town raised by itself, as its own page has it, for a phone and for a wider screen. And `sight` is each building that a card of the homepage
 * tells of, its 3D shape alone on nothing: assets/home/story/sight-*.webp (scripts/lib/home-sights.js).
 *
 *   npm run build:places-map && npm run picture:places-map [-- land] [-- tall] [-- town] [-- town loughton phone] [-- town mouse] [-- sight]   (all of them, or only those)
 *   npm run picture:places-map -- stale   (only those whose data has changed since they were drawn: scripts/lib/places-map-stamps.js)
 *
 * Run it after anything that changes how the whole forest looks or lies: places-map/, its pictures, a town's outline. It opens
 * the app itself with the real engine, so the pictures are the live map's own first frame, wider than any screen shows it.
 * test/e2e/137-places-map-3d.spec.js checks that they still lie exactly where the live map does.
 */
const fs = require("fs");
const path = require("path");
const { spawn } = require("child_process");
const { chromium } = require("@playwright/test");
const { inBrowser } = require("./build-places-map.js");
const { SIGHTS } = require("./lib/home-sights.js");
const { commands, current, drew, stale, stamps } = require("./lib/places-map-stamps.js");

const ROOT = path.join(__dirname, "..");
const OUT = path.join(ROOT, "data/places-map/still");
const APP = path.join(ROOT, "js/places-map.js");
const HEAD = path.join(ROOT, "js/places-town-still.js");
const PORT = Number(process.env.PORT || 8127);
const QUALITY = 0.7;
// The whole forest's, which are twelve with one budget together, at a little less.
const FOREST_QUALITY = 0.66;
// The most a still picture may weigh, as the image budget test has it: one over it is written at a lower quality.
const { places3dStill: { maxFileBytes: MOST }, places3dStillTown: { maxFileBytes: TOWN_MOST } } = require("./image-budgets.json");
const SEED = { width: 36, quality: 0.5 };
// A row on the card draws it 64 px high (story.css), on a screen of up to three pixels to one.
const SIGHT = { high: 192, quality: 0.86 };
// How they are named: all of the forest standing, and the flat land that the opening begins with.
const KINDS = ["forest", "land"];
const only = process.argv.slice(2).filter((word) => word !== "stale");
// With the word `stale`: the names of those that are old.
let old = null;
const isOld = (name) => !old || [name, `${name}-light`, `${name}-dark`].some((of) => old.has(of));
const wanted = (name) => KINDS.filter((of) => only.every((word) => word === of || word === name) && isOld(`${of}-${name}`));
// The towns by themselves: `like` is the screen as above. They are drawn on one so many times as large, for the country round them, and
// what is kept of that is the town with so much of its own width on each side of it (`round`), all of which runs into the flat tone. On a
// wide one a town fills the height, so there its upper and its lower part are drawn by themselves, moved by so much of that (`by`), and
// on a phone it fills the width, so that is so many times as wide again (`wider`).
const TOWNS = {
  phone: { like: { width: 390, height: 844 }, touch: true, larger: 1.4, wider: 1.6, fine: 1.5, round: 0.12, by: 0 },
  wide: { like: { width: 1280, height: 800 }, touch: false, larger: 1.3, wider: 1, fine: 0.9, round: 0.12, by: 0.2 },
};
// How a town leans on a phone goes by the screen's height: measured on these, the shortest first.
const PHONES = [{ width: 390, height: 664 }, { width: 360, height: 740 }, { width: 390, height: 844 }, { width: 430, height: 932 }];
// How deep the land of a town looks, and how high its tallest building stands over it, by how large it is on the screen: measured on these screens,
// with a finger and with a mouse, under which a building has room to grow. Nothing is drawn for it.
const LEANS = {
  finger: [[820, 1180], [1024, 1366], [1180, 820]],
  mouse: [[820, 1180], [1024, 768], [1440, 900], [1920, 1080]],
};
const townWanted = (slug, shape) => only.every((word) => word === "town" || word === slug || word === shape) && isOld(`town-${slug}-${shape}`);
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

async function open(browser, { viewport, touch, theme, fine = 1, path = "/places/", drawn = true }) {
  const context = await browser.newContext({ viewport, hasTouch: touch, isMobile: touch, deviceScaleFactor: fine, colorScheme: theme, reducedMotion: "reduce", serviceWorkers: "block" });
  await context.addInitScript(() => { window.__placesMap3dForce = true; window.__placesMap3dFullPictures = true; });
  // The question about location is answered: the forest makes room for it while it stands, and the picture is without it.
  await context.addInitScript(() => { localStorage.setItem("ff-location-v1", "declined"); localStorage.setItem("ff-cookie-consent", "denied"); });
  if (!drawn) await context.addInitScript(() => { for (const name of ["drawElements", "drawElementsInstanced", "drawArrays", "drawArraysInstanced"]) WebGL2RenderingContext.prototype[name] = () => {}; });
  const page = await context.newPage();
  await page.route("**/api/cows*", (route) => route.fulfill({ contentType: "application/json", body: "[]" }));
  await page.goto(`http://localhost:${PORT}${path}`);
  await page.waitForFunction((mode) => typeof placesMap3d !== "undefined" && placesMap3d.mode === mode && placesMap3d.map.has(mode), path === "/places/" ? "forest" : `town:${path.split("/")[2]}`, { timeout: 120000 });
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
  // where the Central line leaves the forest, for London's room below it
  return { boxes, at, end: placesMap3d.map.state.toLondon?.[0], towns: loadedTowns().map((town) => town.slug), far: placesMap3d.map.state.dist };
});

async function shoot(browser, name, theme) {
  const { like, touch, size, fine } = SHOTS[name];
  const model = await open(browser, { viewport: like, touch, theme });
  await pose(model, "forest");
  const { far } = await lies(model);
  // On a phone how the engine shares out the clear part of the map turns at this width (`share`, places-map/src/map.js).
  const narrow = await model.evaluate(() => placesMapStage().clientWidth - placesMap3d.insets.left - placesMap3d.insets.right - 16 < 560);
  await model.context().close();
  const page = await open(browser, { viewport: size, touch, theme, fine });
  await settle(page, name, far, narrow);
  const made = {};
  for (const of of wanted(name)) made[of] = await draw(page, of, name, theme);
  await page.context().close();
  return made;
}

// The part of the screen that both pictures may use: made larger or smaller until the forest is seen from as far off as on the
// screen it is like. The flat land lies in the same part.
async function settle(page, name, far, narrow) {
  const { size, centre } = SHOTS[name];
  await pose(page, "forest");
  const [w, h] = [size.width * 0.6, size.height * 0.7];
  // Halved between: the larger the part the nearer the forest is seen, or for a while as near. A phone (`phone`, places-map/src/map.js) has a
  // turn in that, and the part is kept on the same side of it as on the screen it is like: a step that goes by how far off it is jumps to and fro over it.
  const turn = 560 / w;
  let [least, most] = size.width >= 800 ? [0.2, 3] : narrow ? [0.2, turn - 1e-3] : [turn, 3];
  let now = 0;
  for (let i = 0; i < 24 && Math.abs(now / far - 1) >= 0.0005; i += 1) {
    const by = (least + most) / 2;
    now = await page.evaluate(({ w, h, centre }) => {
      const stage = placesMapStage().getBoundingClientRect();
      const [x, y] = [stage.width * centre[0] - w / 2, stage.height * centre[1] - h / 2];
      window.placesMapMeasure = () => false;
      placesMap3d.insets = { left: x - 8, top: y - 8, right: stage.width - x - w - 8, bottom: stage.height - y - h - 8 };
      placesMap3d.map.resize();
      return new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(placesMap3d.map.state.dist))));
    }, { w: w * by, h: h * by, centre });
    if (now > far) least = by;
    else most = by;
  }
  if (Math.abs(now / far - 1) >= 0.0005) throw new Error(`${name} cannot be seen from as far off as its screen: ${now}, not ${far}`);
}

// The map is already settled before a capture. Take exactly its bounds directly, without waiting for
// Playwright's element-stability check (a slow software WebGL renderer can keep a frame busy for seconds).
const shot = async (page) => {
  const clip = await page.locator(".places-map-3d-scene").boundingBox({ timeout: 120000 });
  if (!clip) throw new Error("the 3D scene is not visible");
  return (await page.screenshot({ type: "png", clip, timeout: 120000 })).toString("base64");
};
// What is on the screen now, or the `crop` of it (shares), with the country round it running into one tone. `lower`: what is seen `by` so
// much of the height further down, and the first picture that much further up.
// `soft`: towards all four sides at once, with no corners to it.
async function picture(page, { edge, crop, most, png, lower = null, by = 0, soft = false, quality = QUALITY }) {
  return page.evaluate(async ({ png, lower, by, soft, edge, crop, seed, quality, most }) => {
    const load = async (of) => { const image = Object.assign(new Image(), { src: `data:image/png;base64,${of}` }); await image.decode(); return image; };
    const image = await load(png);
    const [left, top, right, bottom] = crop.map((v, i) => Math.round(v * (i % 2 ? image.height : image.width)));
    const canvas = Object.assign(document.createElement("canvas"), { width: right - left, height: bottom - top });
    const g = canvas.getContext("2d");
    g.drawImage(image, -left, -top - by * image.height);
    if (lower) {
      const from = Math.round(image.height * (0.5 - by));
      g.drawImage(await load(lower), 0, from, image.width, image.height - from, -left, from + by * image.height - top, image.width, image.height - from);
    }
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
    if (soft) {
      const all = g.getImageData(0, 0, W, H);
      const flat = [1, 3, 5].map((i) => parseInt(tone.slice(i, i + 2), 16));
      for (let y = 0, i = 0; y < H; y += 1) for (let x = 0; x < W; x += 1, i += 4) {
        const [across, down] = [Math.abs((2 * x + 1) / W - 1), Math.abs((2 * y + 1) / H - 1)];
        const t = Math.min(1, Math.max(0, (Math.pow(across ** 5 + down ** 5, 0.2) - 1 + 2 * edge) / (2 * edge)));
        const a = t * t * (3 - 2 * t);
        for (let c = 0; c < 3; c += 1) all.data[i + c] += (flat[c] - all.data[i + c]) * a;
      }
      g.putImageData(all, 0, 0);
    } else for (const [x0, y0, x1, y1] of [[0, 0, edge * W, 0], [W, 0, W - edge * W, 0], [0, 0, 0, edge * W], [0, H, 0, H - edge * W]]) {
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
  }, { png, lower, by, soft, edge, crop, seed: SEED, quality, most });
}
function write(file, made) {
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, file), bare(made.picture));
  console.log(`${file}: ${made.width}x${made.height}, ${Math.round(fs.statSync(path.join(OUT, file)).size / 1024)} KB`);
}

async function draw(page, of, name, theme) {
  const { size, edge, crop = [0, 0, 1, 1] } = SHOTS[name];
  await pose(page, of);
  await page.waitForTimeout(600);
  await still(page);
  await page.waitForTimeout(300);
  const at = await lies(page);
  const made = await picture(page, { edge, crop, most: MOST, png: await shot(page), quality: FOREST_QUALITY });
  write(`${of}-${name}-${theme}.webp`, made);
  const [across, down] = [crop[2] - crop[0], crop[3] - crop[1]];
  const share = ([x, y]) => [(x / size.width - crop[0]) / across, (y / size.height - crop[1]) / down].map((v) => Math.round(v * 1e4) / 1e4);
  return {
    size: [size.width * across, size.height * down].map(Math.round),
    boxes: at.boxes.map(([a, b, c, d]) => [...share([a, b]), ...share([c, d])]),
    ...(of === "forest" ? { end: share(at.end) } : {}),
    towns: Object.fromEntries(at.towns.map((slug, i) => [slug, share(at.at[i])])),
    look: { tone: made.tone, seed: `data:image/webp;base64,${bare(made.seed).toString("base64")}` },
  };
}

// Every town that is wanted in this shape, by day and at night, one after another on one page.
async function towns(browser, shape, slugs) {
  const { like, touch, larger, wider, fine, round, by } = TOWNS[shape];
  const from = `/places/${slugs[0]}/`;
  const enter = (page, slug) => page.evaluate(async (slug) => { await placesMap3d.map.prepare(`town:${slug}`); await placesMap3d.map.enter({ slug, animate: false }); }, slug);
  const model = await open(browser, { viewport: like, touch, theme: "light", path: from });
  const far = {};
  // How the town leans as that screen itself sees it: its depth and its tallest building, for its width. There the camera looks past the
  // middle of the screen to the clear part, which the picture, drawn in its own middle, does not show.
  const lean = {};
  for (const slug of slugs) {
    await enter(model, slug);
    far[slug] = await model.evaluate(() => ({ dist: placesMap3d.map.lies([]).rests, insets: placesMap3d.insets }));
  }
  // It leans a little differently on each height of phone, and each is kept.
  for (const viewport of shape === "phone" ? PHONES : []) {
    await model.setViewportSize(viewport);
    for (const slug of slugs) {
      await enter(model, slug);
      const measured = await model.evaluate(async () => {
        await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
        const { town: [x0, top, x1, y1, land], painted } = placesMap3d.map.lies([]);
        return [y1 - land, land - top, (painted ? painted[3] : y1) - land].map((v) => v / (x1 - x0));
      });
      (lean[slug] ||= []).push([viewport.height, ...measured.map((v) => Math.round(v * 1e4) / 1e4)]);
    }
  }
  await model.context().close();
  const size = { width: Math.round(like.width * larger * wider), height: Math.round(like.height * larger) };
  const page = await open(browser, { viewport: size, touch, theme: "light", fine, path: from });
  await page.evaluate(() => placesMap3d.map.plain());
  const made = {};
  for (const slug of slugs) {
    await enter(page, slug);
    // seen from as far off as on the screen it is like, in the middle of this larger one
    await page.evaluate(({ dist, insets, like }) => {
      window.placesMapMeasure = () => false;
      const { width, height } = placesMapStage().getBoundingClientRect();
      let [w, h] = [like.width - insets.left - insets.right - 16, like.height - insets.top - insets.bottom - 16];
      for (let i = 0; i < 12; i += 1) {
        placesMap3d.insets = { left: (width - w) / 2 - 8, right: (width - w) / 2 - 8, top: (height - h) / 2 - 8, bottom: (height - h) / 2 - 8 };
        placesMap3d.map.resize();
        const now = placesMap3d.map.lies([]).rests / dist;
        if (Math.abs(now - 1) < 0.0002) break;
        w *= now;
        h *= now;
      }
    }, { ...far[slug], like });
    // The camera stays where it is, and what it shows moves down by this share of the height.
    const move = (by) => page.evaluate((by) => {
      const { insets, map } = placesMap3d;
      const down = by * placesMapStage().clientHeight;
      placesMap3d.insets = { ...insets, top: insets.top + down, bottom: insets.bottom - down };
      map.resize();
      return new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    }, by);
    for (const theme of ["light", "dark"]) {
      await page.emulateMedia({ colorScheme: theme });
      await page.waitForFunction(({ slug, theme }) => {
        const { moving, sharp, detailed, streets } = placesMap3d.map.state;
        return window.ForestFindsTheme.resolved() === theme && !moving && sharp === 1 && detailed && streets.some((town) => town.slug === slug && town.there === 1);
      }, { slug, theme }, { timeout: 60000 });
      await page.waitForTimeout(300);
      const { town: [x0, top, x1, y1, land], painted } = await page.evaluate(() => placesMap3d.map.lies([]));
      const m = (x1 - x0) * round;
      const box = [x0 - m, top - m, x1 + m, y1 + m].map(Math.round);
      if (box[0] < 0 || box[2] > size.width || box[1] < -by * size.height || box[3] > (1 + by) * size.height) throw new Error(`${slug} is cut off on ${shape}: ${box}`);
      await move(by);
      const png = await shot(page);
      if (by) await move(-2 * by);
      const drawn = await picture(page, { edge: m / (box[2] - box[0]), crop: box.map((v, i) => v / (i % 2 ? size.height : size.width)), most: TOWN_MOST, png, lower: by ? await shot(page) : null, by, soft: true });
      await move(by);
      write(`town-${slug}-${shape}-${theme}.webp`, drawn);
      made[slug] ||= [box[2] - box[0], box[3] - box[1], ...[x0 - box[0], top - box[1], x1 - box[0], y1 - box[1], land - box[1]].map((v) => Math.round(v * 10) / 10)];
      made[slug].push(drawn.tone);
      // a phone has the town closer, and keeps its painted buildings in: where those are in the picture
      if (theme === "dark" && shape === "phone" && painted) made[slug].push(...painted.map((v, i) => Math.round((v - box[i % 2]) * 10) / 10));
    }
  }
  await page.context().close();
  return { made, lean };
}

// For every town that is wanted: its width as a share of the screen's height, and its depth and that building as shares of its width.
async function leans(browser, hand, slugs) {
  const made = Object.fromEntries(slugs.map((slug) => [slug, []]));
  for (const [width, height] of LEANS[hand]) {
    const page = await open(browser, { viewport: { width, height }, touch: hand === "finger", theme: "light", path: `/places/${slugs[0]}/`, drawn: false });
    for (const slug of slugs) {
      made[slug].push(await page.evaluate(async (slug) => {
        const { map } = placesMap3d;
        await map.prepare(`town:${slug}`);
        await map.enter({ slug, animate: false });
        await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
        const { town: [x0, top, x1, y1, land] } = map.lies([]);
        return [(x1 - x0) / placesMapStage().clientHeight, (y1 - land) / (x1 - x0), (land - top) / (x1 - x0)].map((v) => Math.round(v * 1e4) / 1e4);
      }, slug));
    }
    await page.context().close();
  }
  for (const rows of Object.values(made)) rows.sort((a, b) => a[0] - b[0]);
  return made;
}

// Each of these buildings by itself, by its shape's own front.
async function sights(browser, ids) {
  const page = await (await browser.newContext({ serviceWorkers: "block" })).newPage();
  await page.goto(`http://localhost:${PORT}/data/towns.json`);
  await page.addScriptTag({ content: await inBrowser("portrait.js", "Portrait") });
  for (const id of ids) {
    const { url, width, height } = await page.evaluate(([id, how]) => Portrait.portrait(id, how), [id, { ...SIGHT, base: "/data/places-map/" }]);
    const file = path.join(ROOT, SIGHTS, `sight-${id}.webp`);
    fs.writeFileSync(file, Buffer.from(url.split(",")[1], "base64"));
    console.log(`sight-${id}.webp: ${width}x${height}, ${Math.round(fs.statSync(file).size / 1024)} KB`);
  }
  await page.context().close();
}

async function main() {
  await current();
  // as the data is now: what changes while they are drawn leaves them old
  const from = await stamps();
  if (process.argv.includes("stale")) {
    old = new Set(stale(from));
    const ground = [...old].filter((name) => name.startsWith("ground-"));
    if (ground.length) throw new Error(`the forest lies on the painted ground, which is old itself. First: ${commands(ground)[0]}`);
    if (!old.size) return console.log("Every still picture is as new as its data.");
  }
  const done = [];
  const server = spawn(process.execPath, ["server.js"], { cwd: ROOT, env: { ...process.env, PORT: String(PORT) }, stdio: "ignore" });
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined });
  try {
    await new Promise((done) => setTimeout(done, 1500));
    const table = /(\/\/ stills:start.*\n)([\s\S]*?)(\/\/ stills:end)/;
    const written = (file) => table.exec(fs.readFileSync(file, "utf8"))[2];
    const made = { town: {} };
    for (const name of Object.keys(SHOTS)) {
      if (!wanted(name).length) continue;
      const [light, dark] = await Promise.all(["light", "dark"].map((theme) => shoot(browser, name, theme)));
      for (const of of wanted(name)) {
        const { size, boxes, end, towns, look } = light[of];
        (made[of] ||= {})[name] = { size, boxes, end, towns, light: look, dark: dark[of].look };
        done.push(`${of}-${name}-light`, `${of}-${name}-dark`);
      }
    }
    const slugs = JSON.parse(fs.readFileSync(path.join(ROOT, "data/towns.json"), "utf8")).towns.map((town) => town.slug);
    await Promise.all(Object.keys(TOWNS).map(async (shape) => {
      const mine = slugs.filter((slug) => townWanted(slug, shape));
      if (!mine.length) return;
      const { made: rows, lean } = await towns(browser, shape, mine);
      for (const [slug, row] of Object.entries(rows)) (made.town[slug] ||= {})[shape] = row;
      for (const [slug, of] of Object.entries(lean)) made.town[slug].lean = of;
      done.push(...mine.flatMap((slug) => [`town-${slug}-${shape}-light`, `town-${slug}-${shape}-dark`]));
    }));
    await Promise.all(Object.keys(LEANS).map(async (hand) => {
      const mine = slugs.filter((slug) => townWanted(slug, hand));
      if (!mine.length) return;
      for (const [slug, rows] of Object.entries(await leans(browser, hand, mine))) (made.town[slug] ||= {})[hand] = rows;
      done.push(...mine.map((slug) => `town-${slug}-${hand}`));
    }));
    const alone = Object.keys(from).filter((name) => name.startsWith("sight-")).map((name) => name.slice(6)).filter((id) => only.every((word) => word === "sight" || word === id) && isOld(`sight-${id}`));
    if (alone.length) {
      await sights(browser, alone);
      done.push(...alone.map((id) => `sight-${id}`));
    }
    // The numbers of the others are read only now: another run may have drawn some of them meanwhile.
    const all = new Function(`${written(HEAD)}${written(APP)}; return PLACES_MAP_STILLS;`)();
    for (const of of KINDS) all[of] = { ...all[of], ...made[of] };
    all.town = { ...all.town };
    for (const [slug, own] of Object.entries(made.town)) all.town[slug] = { ...all.town[slug], ...own };
    const lines = (of) => Object.entries(all[of]).map(([name, { size, boxes, end, towns, light, dark }]) => [
      `    ${name}: {`,
      `      size: ${JSON.stringify(size)}, boxes: ${JSON.stringify(boxes)},${end ? ` end: ${JSON.stringify(end)},` : ""}`,
      `      towns: ${JSON.stringify(towns)},`,
      `      light: ${JSON.stringify(light)},`,
      `      dark: ${JSON.stringify(dark)},`,
      "    },",
    ].join("\n"));
    const write = (file, rows) => fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace(table, (_, a, was, b) => `${a}${rows}${b}`));
    write(APP, `const PLACES_MAP_STILLS = {\n${KINDS.map((of) => `  ${of}: {\n${lines(of).join("\n")}\n  },\n`).join("")}  // The towns' are in js/places-town-still.js, which has one of them up before the rest of the app is there.
  // Without that file the app starts all the same, with no picture of a town to show while it loads.
  town: typeof PLACES_TOWN_STILLS === "undefined" ? {} : PLACES_TOWN_STILLS,\n};\n`);
    write(HEAD, `// width, height, and in that the town: left, top, right, bottom, the top of its land; the tones by day and at night.
// lean: its depth and its tallest building as shares of its width, as a phone sees it.
// finger, mouse: its width as a share of the screen's height, and its depth and its tallest building as shares of its width, on four screens
const PLACES_TOWN_STILLS = {\n${slugs.filter((slug) => all.town?.[slug]).map((slug) => `  ${JSON.stringify(slug)}: ${JSON.stringify(all.town[slug])},\n`).join("")}};\n`);
    drew(done, from);
  } finally {
    await browser.close();
    server.kill();
  }
}

main().catch((error) => { console.error(error); process.exit(1); });
