const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const { FIT_LIMIT, SPILL_POINT, mapIconEntries, pngContentRadius, pngPixels } = require("../scripts/lib/icon-fit.js");

const APP_ROOT = path.join(__dirname, "..");

function loadIconRegistry() {
  const context = { console, projectLonLat: () => null };
  vm.createContext(context);
  for (const file of ["js/shared.js", "js/categories.js", "js/normalize.js"]) {
    vm.runInContext(fs.readFileSync(path.join(APP_ROOT, file), "utf8"), context, { filename: file });
  }
  return vm.runInContext("ICON_PATHS", context);
}

function renderIcon(name, className) {
  const context = { console, projectLonLat: () => null };
  vm.createContext(context);
  for (const file of ["js/shared.js", "js/categories.js", "js/normalize.js"]) {
    vm.runInContext(fs.readFileSync(path.join(APP_ROOT, file), "utf8"), context, { filename: file });
  }
  return vm.runInContext(`appIconHtml(${JSON.stringify(name)}, ${JSON.stringify(className)})`, context);
}

const iconRegistry = loadIconRegistry();
const mapIcons = mapIconEntries(iconRegistry);

test("only the Everything card explicitly requests the natural walker; all compact walker files remain unchanged", () => {
  for (const slug of ["walking", "walking-small", "walking-large", "walks-walking"]) {
    assert.match(renderIcon(slug, "app-icon title-icon"), /src="data\/icons\/walking-large\.png"/);
    assert.match(renderIcon(slug, "app-icon walk-panel-icon"), /src="data\/icons\/walking-large\.png"/);
    assert.ok(renderIcon(slug, "app-icon walk-icon").includes(`src="data/icons/${slug}.png"`));
    assert.ok(renderIcon(slug, "app-icon").includes(`src="data/icons/${slug}.png"`));
  }
  const crypto = require("node:crypto");
  const approvedCompact = {
    "walking.png": "457076680aa920aa38d269a89baefa47a789f50da7d5f2a0d9055f9dc9d3c90e",
    "walking-small.png": "2af1d112d3d857712fb0ce5b9a383e1fc1e6479d09f0694a478ba05cad944aed",
    "walking-large.png": "dd7daca501ef56bcf55f382ac5b30ecabe97d263e1854dc0c9b1650cba3aa57b",
    "walks-walking.png": "457076680aa920aa38d269a89baefa47a789f50da7d5f2a0d9055f9dc9d3c90e",
  };
  for (const [file, hash] of Object.entries(approvedCompact)) {
    assert.equal(crypto.createHash("sha256").update(fs.readFileSync(path.join(APP_ROOT, "data/icons", file))).digest("hex"), hash, file);
  }
  assert.equal(crypto.createHash("sha256").update(fs.readFileSync(path.join(APP_ROOT, "data/icons/src/walking-detail.png"))).digest("hex"),
    "f95ff3107352f4272e854b2c990510b4137557f7f38f961572ff40412ddff7a0", "the Everything card restores the exact approved natural figure master");
  assert.match(renderIcon("walking-detail", "app-icon"), /src="data\/icons\/walking-detail\.png"/);
  const detail = fs.readFileSync(path.join(APP_ROOT, "data/icons/walking-detail.png"));
  assert.equal(crypto.createHash("sha256").update(detail).digest("hex"), "f19f75e53d96a5f8f2f4929073d1552999852c2af9e662d86b19203a10236848");
  const { width, height } = pngPixels(detail);
  assert.equal(width, 256);
  assert.equal(height, 256);
  assert.ok(pngContentRadius(detail) >= 0.42 && pngContentRadius(detail) <= FIT_LIMIT,
    "the large rendition remains legible and fits its icon box");
});

test("the approved whole-body walk cycle is a small on-demand atlas with its original source retained", () => {
  const { createHash } = require("node:crypto");
  const webpSize = require("../scripts/lib/webp-size.js");
  const sprite = fs.readFileSync(path.join(APP_ROOT, "data/icons/motion/walking-detail-sprite-v1.webp"));
  const master = fs.readFileSync(path.join(APP_ROOT, "image-originals/data/icons/motion/walking-detail-sprite-v1.png"));
  assert.deepEqual(webpSize(sprite), { width: 768, height: 384 });
  assert.ok(sprite.length <= 65536, "all eight frames together stay below 64 KiB");
  assert.equal(createHash("sha256").update(master).digest("hex"),
    "772e733d25f99141d06eca52823f8483d67fd8dfa0cff3dc3cb5955c30865b60",
    "the full original approved source sheet is kept byte-for-byte");
  assert.ok(!fs.readFileSync(path.join(APP_ROOT, "sw.js"), "utf8").includes("walking-detail-sprite-v1.webp"),
    "the optional animation never adds to core precache");
});

test("parking and restaurant art are consistent across the map, homepage and watches", () => {
  const read = file => fs.readFileSync(path.join(APP_ROOT, file));
  for (const [slug, home] of [["landmark-parking", "parking"], ["restaurant", "restaurant"]]) {
    assert.deepEqual(read(`image-originals/data/icons/${slug}.png`),
      read(`image-originals/assets/home/map-icons/${home}.png`));
    const android = read(`native/android/wear/src/main/res/drawable-nodpi/place_${slug.replace(/-/g, "_")}.png`);
    const ios = read(`native/ios/App/ForestWatch/Assets.xcassets/Place-${slug}.imageset/${slug}.png`);
    assert.deepEqual(android, ios);
    assert.equal(pngPixels(android).width, 96);
    assert.equal(pngPixels(android).height, 96);
  }
});

test("the restaurant plate has an empty ivory centre rather than food", () => {
  const { width, data } = pngPixels(fs.readFileSync(path.join(APP_ROOT, "data/icons/restaurant.png")));
  let ivory = 0;
  for (let y = 96; y < 160; y++) for (let x = 96; x < 160; x++) {
    const [r, g, b, a] = data.subarray((y * width + x) * 4, (y * width + x) * 4 + 4);
    if (a > 200 && r > 210 && g > 195 && b > 155 && r - b < 75) ivory++;
  }
  assert.ok(ivory / (64 * 64) > 0.95, "the visible centre is clean cream ceramic");
});

test("walk badges render three responsive image sizes", () => {
  const html = renderIcon("walk-badge-save-the-forest", "app-icon walk-card-app-icon");
  assert.match(html, /src="data\/icons\/walk-badges\/save-the-forest-96\.png"/);
  assert.match(html, /srcset="[^"]*save-the-forest-96\.png 96w[^"]*save-the-forest-192\.png 192w[^"]*save-the-forest-384\.png 384w/);
  assert.match(html, /sizes="88px"/);
});

test("town badges keep their canonical source and render three responsive image sizes", () => {
  const html = renderIcon("town-loughton-badge", "app-icon");
  assert.match(html, /src="data\/icons\/town-loughton-badge\.png"/);
  assert.match(html, /srcset="[^"]*town-loughton-badge-96\.png 96w[^"]*town-loughton-badge-192\.png 192w[^"]*town-loughton-badge-384\.png 384w/);
  assert.match(html, /sizes="60px"/);
});

test("a town badge's declared size is the width its art is drawn at on each surface", () => {
  const sizes = (className) => renderIcon("town-loughton-badge", className).match(/sizes="([^"]+)"/)[1];
  assert.equal(sizes("app-icon title-icon"), "60px");
  assert.equal(sizes("app-icon walk-place-shield-icon"), "48px");
  assert.equal(sizes("app-icon town-link-badge"), "18px");
});

test("each town badge file is as many pixels wide as its srcset says, so rows are not blurry", () => {
  const slugs = Object.keys(iconRegistry).filter((slug) => /^town-[a-z-]+-badge$/.test(slug));
  assert.equal(slugs.length, 12);
  const wrong = [];
  for (const slug of slugs) {
    const candidates = renderIcon(slug, "app-icon").match(/srcset="([^"]+)"/)[1].split(",").map((c) => c.trim().split(" "));
    for (const [file, descriptor] of candidates) {
      const width = fs.readFileSync(path.join(APP_ROOT, file)).readUInt32BE(16);
      if (width !== parseInt(descriptor, 10)) wrong.push(`${file} is ${width}px wide, declared ${descriptor}`);
    }
  }
  assert.deepEqual(wrong, []);
});

test("every registered app icon has a transparent background around its artwork", () => {
  for (const [slug, file] of Object.entries(iconRegistry)) {
    const { width, height, data } = pngPixels(fs.readFileSync(path.join(APP_ROOT, file)));
    // A town badge is trimmed tight to its artwork (no side padding), so a rectangular sign can touch its
    // corners; it must still sit on a transparent background rather than a filled box.
    // A town's landmark picture is trimmed the same way.
    const trimmed = /^town-[a-z-]+-badge$/.test(slug) || /^town-(epping|buckhurst-hill|loughton|theydon-bois|chingford|woodford|wanstead|leytonstone|walthamstow|leyton|waltham-abbey|high-beach)$/.test(slug);
    let transparent = 0;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const alpha = data[(y * width + x) * 4 + 3];
        // Ignore barely visible antialiasing residue in illustrated masters.
        if (alpha < 16) transparent++;
        if (!trimmed && (x < width * 0.05 || x >= width * 0.95) &&
            (y < height * 0.05 || y >= height * 0.95)) {
          assert.ok(alpha < 16, `${slug} must have transparent corners`);
        }
      }
    }
    assert.ok(transparent > width * height * (trimmed ? 0.02 : 0.2), `${slug} must have empty space around its silhouette`);
  }
});

test("every icon the map draws fits inside the pointer", () => {
  // drawPngMapIcon (js/renderer.js) paints artwork at 1.85x the pin head's
  // radius, so content past 1/1.85 of its own half-width pokes out of the
  // white pointer. The set the app shipped with was drawn without that
  // constraint and 18 of its icons genuinely overflowed -- the restaurant's
  // cutlery, the drinking-water tap, the beer froth. `npm run fit:icons`
  // scales an offender in; this stops one arriving unnoticed.
  assert.ok(FIT_LIMIT < SPILL_POINT, "the ceiling must leave room for the antialiased edge");

  const overflowing = [];
  for (const [slug, file] of mapIcons) {
    const full = path.join(APP_ROOT, file);
    assert.ok(fs.existsSync(full), `${slug} is in the registry but ${file} is missing`);
    const radius = pngContentRadius(fs.readFileSync(full));
    if (radius > FIT_LIMIT) overflowing.push(`${slug} (${radius.toFixed(3)})`);
  }

  assert.deepEqual(
    overflowing,
    [],
    `these reach outside the pointer; run \`npm run fit:icons\`:\n  ${overflowing.join("\n  ")}`
  );
});

test("the map icons are drawn at one consistent weight", () => {
  // They ranged from 0.43 to 0.67 before the refit, so a gate pin read as
  // half again the size of an art pin sitting next to it on the same map.
  const radii = mapIcons.map(([, file]) => pngContentRadius(fs.readFileSync(path.join(APP_ROOT, file))));
  const spread = Math.max(...radii) - Math.min(...radii);
  assert.ok(spread <= 0.1, `map icon sizes span ${spread.toFixed(3)}, which reads as inconsistent artwork`);
});

// A palette PNG built by hand: the optimiser ships these (scripts/optimise_images.py), at any of the four index depths.
function palettePng({ width, height, depth, palette, alpha, rows }) {
  const zlib = require("node:zlib");
  const chunk = (type, data) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(data.length, 0);
    head.write(type, 4, "ascii");
    return Buffer.concat([head, data, Buffer.alloc(4)]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = depth;
  header[9] = 3;
  const lines = rows.map((indexes, y) => {
    const line = Buffer.alloc(Math.ceil((width * depth) / 8));
    indexes.forEach((index, x) => { line[Math.floor((x * depth) / 8)] |= index << (8 - depth - ((x * depth) % 8)); });
    // Every second row uses the "up" filter, so filtering is undone on the packed bytes.
    if (!(y % 2)) return Buffer.concat([Buffer.from([0]), line]);
    const above = Buffer.alloc(line.length);
    rows[y - 1].forEach((index, x) => { above[Math.floor((x * depth) / 8)] |= index << (8 - depth - ((x * depth) % 8)); });
    return Buffer.concat([Buffer.from([2]), Buffer.from(line.map((byte, i) => (byte - above[i]) & 255))]);
  });
  return Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"), chunk("IHDR", header), chunk("PLTE", Buffer.from(palette.flat())),
    chunk("tRNS", Buffer.from(alpha)), chunk("IDAT", zlib.deflateSync(Buffer.concat(lines))), chunk("IEND", Buffer.alloc(0)),
  ]);
}

for (const depth of [1, 2, 4, 8]) {
  test(`the map-icon fit check reads a ${depth}-bit palette PNG with transparency`, () => {
    const rows = [[0, 1, 1, 0, 1], [1, 0, 0, 1, 1]];
    const png = palettePng({ width: 5, height: 2, depth, palette: [[10, 20, 30], [200, 150, 100]], alpha: [0], rows });
    const { width, height, data } = pngPixels(png);
    assert.deepEqual([width, height], [5, 2]);
    // Entry 1 has no tRNS byte, so it is opaque.
    const expected = rows.flat().flatMap((index) => (index ? [200, 150, 100, 255] : [10, 20, 30, 0]));
    assert.deepEqual([...data], expected);
  });
}
