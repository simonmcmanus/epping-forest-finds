"use strict";
// The streets, houses and trees that each town on the 3D Places map has from close to: the files the app is served
// (data/places-map/towns), read the way the app reads them, and how large things are drawn on the way in to them.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const { town, pack, sources, WAYS, AREAS } = require("../scripts/build-places-towns.js");
const slugs = JSON.parse(fs.readFileSync(path.join(ROOT, "data/towns.json"), "utf8")).towns.map((t) => t.slug);
const served = (slug) => fs.readFileSync(path.join(ROOT, `data/places-map/towns/${slug}.bin`));
const read = async (file) => (await import("../places-map/src/detail.js")).unpack(Uint8Array.from(file).buffer);
const xy = (lon, lat) => [(lon - 0.035) * Math.cos((51.65 * Math.PI) / 180) * 1000, (51.64 - lat) * 1000];
const toLine = ([x, y], p) => Math.min(...p.slice(1).map((b, k) => {
  const a = p[k];
  const d = [b[0] - a[0], b[1] - a[1]];
  const u = Math.max(0, Math.min(1, ((x - a[0]) * d[0] + (y - a[1]) * d[1]) / (d[0] ** 2 + d[1] ** 2 || 1)));
  return Math.hypot(a[0] + d[0] * u - x, a[1] + d[1] * u - y);
}));

test("every town has its file, small enough to fetch as the town is opened", () => {
  for (const slug of slugs) assert.ok(served(slug).length < 250 * 1024, `${slug} is ${Math.round(served(slug).length / 1024)} KB`);
  assert.deepEqual(fs.readdirSync(path.join(ROOT, "data/places-map/towns")).sort(), slugs.map((slug) => `${slug}.bin`).sort());
});

test("the committed files are what the app's data builds", async () => {
  const from = await sources();
  for (const slug of slugs) assert.ok(served(slug).equals(pack(await town(slug, from))), `${slug} is out of date: run node scripts/build-places-towns.js and commit data/places-map/towns`);
});

test("what is packed comes back out as it was", async () => {
  const made = await town("loughton", await sources());
  const back = await read(pack(made));
  assert.equal(back.homes.n, made.homes.length);
  assert.equal(back.trees.n, made.trees.length);
  for (const i of [0, 700, made.homes.length - 1]) {
    const [was, turned] = [made.homes[i], (v) => Math.abs(Math.sin(v))];
    assert.ok(Math.hypot(back.homes.x[i] - was.x, back.homes.y[i] - was.y) < 0.002, "within 20 cm of its place");
    assert.ok(Math.abs(back.homes.long[i] - was.long) < 0.003 && Math.abs(back.homes.short[i] - was.short) < 0.003, "the same size");
    assert.ok(turned(back.homes.an[i] - was.an) < 0.02, "facing the same way");
    assert.equal(back.homes.road[i], was.road);
  }
  for (const kind of ["shapes", "ways", "areas"]) {
    assert.deepEqual(back[kind].map((o) => [o.kind, o.p.length]), made[kind].map((o) => [o.kind, o.p.length]));
    const [a, b] = [back[kind].at(-1).p.at(-1), made[kind].at(-1).p.at(-1)];
    assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.002);
  }
});

test("a wifi sign-in page, an empty answer or half a file is no town", async () => {
  assert.equal(await read(Buffer.from("<!doctype html><title>Sign in to the wifi</title>".repeat(4))), null);
  assert.equal(await read(Buffer.alloc(0)), null);
  assert.equal(await read(served("loughton").subarray(0, 60000)), null);
});

test("Loughton is laid out as Loughton is", async () => {
  const t = await read(served("loughton"));
  const main = t.ways.filter((w) => w.kind === WAYS.primary);
  // along the High Road, Church Hill and Goldings Hill
  for (const [name, at] of Object.entries({ "Lopping Hall": [0.0551, 51.6463], "St John's church": [0.0657, 51.6563] })) {
    const d = Math.min(...main.map((w) => toLine(xy(...at), w.p)));
    assert.ok(d < 2, `the High Road goes by ${name}: ${(d * 111).toFixed()} m off`);
  }
  const { map } = await sources();
  const rails = map.routes.map((r) => Array.from({ length: r.p.length / 2 }, (_, k) => [r.p[k * 2], r.p[k * 2 + 1]]));
  let onLine = 0;
  for (let i = 0; i < t.homes.n; i++) if (rails.some((p) => toLine([t.homes.x[i], t.homes.y[i]], p) < 0.05)) onLine++;
  assert.equal(onLine, 0, "no house stands on the railway");
  assert.ok(t.homes.n > 4500, `${t.homes.n} houses`);
  for (const kind of ["pitch", "parking", "allotments", "churchyard", "school"]) assert.ok(t.areas.some((a) => a.kind === AREAS[kind]), `it has its ${kind}`);
});

test("landmarks are giants over the forest, about a third of that over a town and near their real size in the street, with no jump between", async () => {
  const { landmark } = await import("../places-map/src/stature.js");
  // pixels to a map unit with the forest in view, and with a town: a phone with its sheet half up and down, and a desktop
  for (const [far, over] of [[1.15, 8], [2.6, 8], [4, 18]]) {
    assert.equal(landmark(far, far, over), 1);
    assert.ok(landmark(over, far, over) > 0.25 && landmark(over, far, over) < 0.4);
    assert.ok(landmark(over * 12, far, over) < 0.08);
    let was = 1;
    for (let ppu = far; ppu < 230; ppu *= 1.01) {
      const now = landmark(ppu, far, over);
      assert.ok(now <= was && now > was * 0.98, `at ${ppu.toFixed(1)}: ${was} to ${now}`);
      was = now;
    }
  }
});
