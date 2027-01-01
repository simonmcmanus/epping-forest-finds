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

for (const [which, budget, count] of [["", "places3d", 28], [" distant landmarks", "places3dFar", 15], [" shaped pubs'", "places3dShaped", 6], [" edge of the land", "places3dEdge", 1], [" large", "places3dClose", 28], [" town pubs' and churches'", "places3dLocal", 70], [" town pubs' and churches' large", "places3dLocalClose", 70], [" station platforms'", "places3dPlatforms", 18], [" still", "places3dStill", 12], [" still town", "places3dStillTown", 48]]) {
  test(`the 3D Places map's${which} pictures are no taller than they are drawn, and download within their budget together`, () => {
    const { root, match = "", maxHeight, maxFileBytes, maxTotalBytes } = BUDGETS[budget];
    const pictures = fs.readdirSync(path.join(ROOT, root)).filter((name) => name.endsWith(".webp") && new RegExp(match).test(name)).map((name) => {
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

test("a shaped pub is as sharp from close to as its pictures allow, up to 512px tall", () => {
  const { root } = BUDGETS.places3dShaped;
  const sheets = fs.readdirSync(path.join(ROOT, root)).filter((name) => name.startsWith("pub-"));
  assert.ok(sheets.length >= 19, `found the sheets (${sheets.length})`);
  const tall = sheets.map((name) => [name, webpSize(fs.readFileSync(path.join(ROOT, root, name))).height]);
  // some were painted less than 512 tall, and none is scaled up to it, but every one is well over the 256 they were once cut down to
  // These buildings were painted low and wide, under 256 tall on a 512px picture, so that is all there is of them.
  const low = ["pub-gardeners-arms.webp", "pub-woodford-wells-club.webp", "pub-the-plough-e4.webp", "pub-leytonstone-tavern.webp", "pub-the-queen-s-head.webp", "pub-royal-oak-e4.webp", "pub-united-services-chingford-club.webp", "pub-oneills.webp", "pub-wanstead-house-community-assoc.webp", "pub-prince-of-wales-leyton.webp",
    "pub-break-lounge.webp", "pub-fishers-green-sailing-club.webp", "pub-the-800-club.webp", "pub-walthamstow-cricket-and-lawntennis-club.webp",
    // The six Waltham Abbey artworks were painted on 512px source sheets with compact low-resolution UV crops.
    "pub-angel-waltham-abbey.webp", "pub-crown-waltham-abbey.webp", "pub-queens-arms-waltham-abbey.webp", "pub-sultan-waltham-abbey.webp", "pub-sun-inn-waltham-abbey.webp", "pub-welsh-harp.webp"];
  assert.deepEqual(tall.filter(([name, height]) => (height <= 256 && !low.includes(name)) || height > 512), []);
  // Of those painted on larger pictures than 512px, most are 512 tall: the others named here were painted on 512px ones.
  const small = ["gardeners-arms", "garnon-bushes", "hair-of-the-dog", "the-loughton-club", "lokkum-of-woodford", "monkhams", "the-george", "woodford-wells-club",
    "bald-faced-stag", "carpenters-arms", "gunmakers-arms", "kings-oak", "the-horseshoes", "the-plough-e4", "warren-wood", "woodbine-inn", "the-three-colts",
    "belgian-brewer-epping", "bell-leytonstone", "bull-wanstead", "castle-e17", "chop-shop-tavern", "county-arms", "cuckfield", "dovecote", "duke-of-wellington", "duke-wanstead",
    "forest-gate-inn", "george-dragon-wanstead",
    "greene-man", "kings-head", "larkshall", "leytonstone-ex-servicemens-club", "leytonstone-tavern", "nightingale", "north-star", "old-crown", "queen-elizabeth", "railway-bar-grill", "red-lion", "rusty-bike", "the-queen-s-head", "the-rookwood-village", "royal-oak-e4", "the-stag-and-lantern", "toby-carvery-e11", "united-services-chingford-club", "walnut-tree", "wanstead-house-community-assoc", "holly-tree", "oneills", "prince-of-wales-leyton",
    "auctioneer", "break-lounge", "european", "fishers-green-sailing-club", "king-william-iv", "linkside-lawn-tennis-club", "raglan", "the-800-club", "epping-roof-garden", "walthamstow-cricket-and-lawntennis-club", "angel-waltham-abbey", "crown-waltham-abbey", "queens-arms-waltham-abbey", "sultan-waltham-abbey", "sun-inn-waltham-abbey", "welsh-harp"].map((name) => `pub-${name}.webp`);
  const large = tall.filter(([name]) => !small.includes(name));
  assert.ok(large.filter(([, height]) => height === 512).length > large.length / 2, "most were painted finer than 512 tall, and are kept at it");
});

test("the 3D Places map's painted land is as fine as it is seen, one picture for a phone and one for a wider map, within their budgets", () => {
  const { root, maxHeight, maxFileBytes, maxTotalBytes } = BUDGETS.places3dGround;
  const names = fs.readdirSync(path.join(ROOT, root)).sort();
  assert.deepEqual(names, Object.keys(maxFileBytes).map((name) => `${name}.webp`).sort());
  let total = 0;
  for (const name of names) {
    const bytes = fs.readFileSync(path.join(ROOT, root, name));
    const { width, height } = webpSize(bytes);
    total += bytes.length;
    assert.ok(bytes.length <= maxFileBytes[path.basename(name, ".webp")], `${name} is ${bytes.length} bytes`);
    assert.ok(height <= maxHeight, `${name} is ${height} pixels tall`);
    // The land is 183 map units from north to south, and the live town takes over at 2.7 times the size it has with all of it in view.
    assert.ok(height / 183.12 > (name === "phone.webp" ? 13 : 19), `${name} has ${(height / 183.12).toFixed(1)} pixels to a map unit`);
    assert.ok(Math.abs(width / height - 132.45 / 183.12) < 0.001, `${name} covers the land`);
  }
  assert.ok(total <= maxTotalBytes, `${total} bytes together, over ${maxTotalBytes}`);
});

test("every served image with a kept original is the file the optimiser wrote from it", () => {
  const stale = files.filter((file) => fs.existsSync(path.join(ROOT, "image-originals", file))
    && MANIFEST[file] !== crypto.createHash("sha256").update(fs.readFileSync(path.join(ROOT, file))).digest("hex"));
  assert.deepEqual(stale, [], `changed since the optimiser ran, so its original is stale: ${RUN}`);
});

test("the homepage's half-size copy of every 3D shape's and platform's picture is there, up to date, half as tall and light", () => {
  const again = "run python3 scripts/build_home_shapes.py";
  const [from, root] = [path.join(ROOT, "data/places-map"), path.join(ROOT, "assets/home/shapes")];
  const names = (dir) => ["shaped", "platforms"].flatMap((folder) => fs.readdirSync(path.join(dir, folder)).filter((name) => name.endsWith(".webp")).map((name) => `${folder}/${name}`)).sort();
  const sources = names(from);
  assert.ok(sources.length >= 200, `found the app's sheets (${sources.length})`);
  assert.deepEqual(names(root), sources, `one is missing or left over: ${again}`);
  const made = JSON.parse(fs.readFileSync(path.join(root, "from.json"), "utf8"));
  const behind = sources.filter((name) => made[name] !== crypto.createHash("sha256").update(fs.readFileSync(path.join(from, name))).digest("hex").slice(0, 16));
  assert.deepEqual(behind, [], `made from an older picture: ${again}`);
  assert.deepEqual(Object.keys(made).sort(), sources, `one is missing or left over: ${again}`);
  const wrong = sources.filter((name) => {
    const [full, half] = [from, root].map((dir) => fs.readFileSync(path.join(dir, name)));
    return Math.abs(webpSize(half).height - webpSize(full).height / 2) > 1 || half.length > 64e3 || half.length > full.length * 0.75;
  });
  assert.deepEqual(wrong, [], `not half as tall, or too heavy: ${again}`);
});
