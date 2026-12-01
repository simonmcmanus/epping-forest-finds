"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");

const ROOT = path.join(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p));

// Minimal PNG decoder (8-bit RGB/RGBA, non-interlaced): enough to read pixels.
function decodePng(buf) {
  let pos = 8, width = 0, height = 0, channels = 0;
  const idat = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString("ascii", pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      assert.equal(data[8], 8);
      channels = data[9] === 6 ? 4 : data[9] === 2 ? 3 : 0;
      assert.ok(channels, "RGB or RGBA expected");
    } else if (type === "IDAT") idat.push(data);
    pos += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const px = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)];
    for (let i = 0; i < stride; i++) {
      const x = raw[y * (stride + 1) + 1 + i];
      const a = i >= channels ? px[y * stride + i - channels] : 0;
      const b = y ? px[(y - 1) * stride + i] : 0;
      const c = y && i >= channels ? px[(y - 1) * stride + i - channels] : 0;
      let v;
      if (f === 0) v = x;
      else if (f === 1) v = x + a;
      else if (f === 2) v = x + b;
      else if (f === 3) v = x + ((a + b) >> 1);
      else {
        const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        v = x + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
      }
      px[y * stride + i] = v & 255;
    }
  }
  const at = (x, y) => {
    const o = y * stride + x * channels;
    return { r: px[o], g: px[o + 1], b: px[o + 2], a: channels === 4 ? px[o + 3] : 255 };
  };
  return { width, height, at };
}

// The tile colour near the top-left, inside any rounded corner.
const tile = (img) => img.at(Math.round(img.width * 0.25), Math.round(img.height * 0.06));
const luma = (c) => 0.299 * c.r + 0.587 * c.g + 0.114 * c.b;
const dist = (p, q) => Math.hypot(p.r - q.r, p.g - q.g, p.b - q.b);

for (const [admin, app, size, opaque] of [
  ["data/icons/admin-favicon.png", "data/icons/favicon.png", 128, false],
  ["data/icons/admin-apple-touch-icon.png", "data/icons/apple-touch-icon.png", 180, true],
]) {
  test(`the admin ${path.basename(admin)} is the app icon on a clearly different teal tile`, () => {
    assert.ok(fs.existsSync(path.join(ROOT, admin)), `${admin} exists`);
    const a = decodePng(read(admin));
    const g = decodePng(read(app));
    assert.equal(a.width, size);
    assert.equal(a.height, size);
    // Noticeably different background: far apart in colour and a green-blue (teal) rather than gold.
    assert.ok(dist(tile(a), tile(g)) > 100, "background differs clearly from the gold app icon");
    assert.ok(tile(a).g > tile(a).r + 15 && tile(a).b > tile(a).r + 15 && tile(g).r > tile(g).b + 60, "green-blue tile against gold");
    // The oak leaf still shows: wherever the app icon draws the leaf's dark outline, the admin
    // icon must be clearly darker than its own tile (a dark leaf on a light enough tile).
    let outline = 0, shown = 0;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const p = g.at(x, y);
        if (p.a < 255 || luma(p) > 80) continue;
        outline++;
        const q = a.at(x, y);
        const bare = a.at(x, Math.min(size - 1, 3)); // tile colour in the corner-free top strip
        if (luma(q) < luma(bare) - 40 || q.a === 255 && luma(q) < 90) shown++;
      }
    }
    assert.ok(outline > size * size * 0.02, "the app icon has a leaf outline to compare");
    assert.ok(shown / outline > 0.95, `leaf outline visible on the admin tile (${shown}/${outline})`);
    if (opaque) assert.equal(a.at(0, 0).a, 255, "iOS needs a fully opaque square");
    else assert.equal(a.at(0, 0).a, 0, "favicon corners are rounded");
  });
}

test("admin.html shows the admin favicon and iOS home-screen icon, not the app ones", () => {
  const html = read("admin.html").toString();
  const head = html.slice(0, html.indexOf("</head>"));
  const link = (rel) => (head.match(new RegExp(`<link[^>]*rel="${rel}"[^>]*>`)) || [""])[0];
  assert.match(link("icon"), /href="data\/icons\/admin-favicon\.png"/);
  assert.match(link("apple-touch-icon"), /href="data\/icons\/admin-apple-touch-icon\.png"/);
  assert.doesNotMatch(head, /rel="manifest"/);
});

test("the admin icons are available offline", () => {
  const sw = read("sw.js").toString();
  assert.ok(sw.includes("./data/icons/admin-favicon.png"));
  assert.ok(sw.includes("./data/icons/admin-apple-touch-icon.png"));
});
