"use strict";
// The homepage's story over the 3D map (places-map/src/story): the walks drawn on the land, where the camera goes for each
// stop, and what the page keeps for itself. The pure parts, run on the map's real land.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const { engine } = require("../scripts/build-places-map.js");

const real = ["walks", "walks-trails"].flatMap((file) => JSON.parse(fs.readFileSync(path.join(ROOT, `data/${file}.json`), "utf8")).walks);
let world;
const forest = () => (world ||= engine("world.js").then(({ buildWorld }) => buildWorld()));

test("every walk with a route on the land is given a colour of its own", async () => {
  const W = await forest();
  const { layWalks } = await engine("story/walk-lines.js");
  const list = [...real.map(({ route = [] }) => ({ line: route })), { line: [] }, { line: [[1, 50], [1.001, 50.001]] }];
  list.push({ at: [list[0].line[0][0], list[0].line[0][1]], line: [] });
  layWalks(W, list);
  assert.equal(list.pop().near, true);
  const shown = list.filter((walk) => walk.shown);
  assert.ok(shown.length >= 20, `${shown.length} walks are on the land`);
  assert.equal(new Set(shown.map((walk) => walk.colour)).size, shown.length);
  for (const walk of shown) assert.match(walk.colour, /^#[0-9a-f]{6}$/);
  assert.deepEqual(list.slice(-2).map((walk) => [walk.shown, walk.colour]), [[false, undefined], [false, undefined]]);
});

test("walks that share a path run side by side, not one over another", async () => {
  const { network, lanes } = await engine("story/walk-lines.js");
  const path1 = Array.from({ length: 80 }, (_, i) => [i * 0.5, 0]);
  const { net, own } = network([[path1], [path1.map(([x, y]) => [x, y + 0.3])], [path1.map(([x]) => [x, 30])]]);
  lanes(net, own);
  const aside = (id) => own[id][0].aside[own[id][0].aside.length >> 1][1];
  assert.ok(Math.abs(aside(0) - aside(1)) > 0.9, `${aside(0)} and ${aside(1)}`);
  assert.equal(Math.abs(aside(2)), 0);
});

// The looks the page asks for, one of each kind.
const LOOKS = {
  train: { rail: "main", between: ["Leytonstone", "Woodford"], pitch: 0.5, dist: 46 },
  town: { towns: ["woodford"], yaw: -0.35, pitch: 0.62, share: [0.96, 0.86] },
  trees: { path: [[0.098, 51.688], [0.068, 51.676], [0.05, 51.668]], yaw: [-0.75, -0.35], pitch: 0.46, far: 104, dist: 60 },
  tag: { tagged: true, yaw: 0.4, pitch: 0.42, dist: 32, near: 5.4 },
  cows: { herd: true, yaw: -0.25, pitch: 0.5, dist: 30 },
  walks: { from: { pitch: 1.12, yaw: -0.45 }, into: { box: [-0.002, 51.612, 0.112, 51.708], pitch: 0.98, yaw: -0.45, share: [1, 1] } },
  news: {},
};

// The two pastures that lie on the land, with this many collars in one of them or in none.
const PASTURES = { loughton: [0.0759, 51.6399], north: [0.0768, 51.6916] };
const collars = (name, many) => Array.from({ length: many }, (_, i) => ({ lon: PASTURES[name][0] + Math.cos(i) * 0.0003, lat: PASTURES[name][1] + Math.sin(i) * 0.0002, serial: i + 1 }));
async function herdsAt(seen) {
  const W = await forest();
  const [{ meadows }, { herds }, story] = await Promise.all(["meadows.js", "cows.js", "story/stops.js"].map(engine));
  const { clearing } = meadows(W);
  return herds(seen).filter(clearing).map((herd) => story.apart(herd));
}

test("the herd that the page comes to see stands about its own field, no cow over another", async () => {
  const { view } = await engine("field.js");
  for (const [name, seen, least] of [["no collars", [], 6], ["a narrow field", collars("loughton", 12), 5], ["a wide field", collars("north", 12), 12]]) {
    const placed = await herdsAt(seen);
    assert.ok(placed.length, name);
    for (const herd of placed) {
      assert.ok(herd.spots.length >= least, `${name}: ${herd.spots.length} cows`);
      const at = herd.spots.map((spot) => spot.at);
      const { room, x: left, y: top, w, cell } = herd.field;
      for (const [x, y] of at) assert.ok(room[Math.floor((y - top) / cell) * w + Math.floor((x - left) / cell)] > 0 && herd.ok(x, y), `${name}: a cow at ${x},${y} is off the open ground`);
      const seenAt = at.map(([x, y]) => view(x, y));
      seenAt.forEach((a, i) => seenAt.slice(0, i).forEach((b) => assert.ok(Math.hypot(a[0] - b[0], (a[1] - b[1]) * 2) > 0.7, `${name}: two cows stand at ${a} and ${b}`)));
    }
  }
});

test("the camera sees a herd with its land behind it, not the cut edge of the forest", async () => {
  const W = await forest();
  const { overHerd } = await engine("story/stops.js");
  for (const [name, seen] of [["loughton", collars("loughton", 7)], ["north", collars("north", 7)]]) {
    const [herd] = await herdsAt(seen);
    const from = overHerd(W, herd, -0.25);
    assert.ok(Math.abs(from.yaw + 0.25) <= 0.61, `${name}: it does not turn far, ${from.yaw}`);
    /* what is in the middle of the picture and beyond it */
    const beyond = Array.from({ length: 9 }, (_, i) => [from.x - Math.sin(from.yaw) * i, from.z - Math.cos(from.yaw) * i]);
    assert.ok(beyond.every((p) => W.townOf(p)), `${name}: there is land behind the herd`);
    const mid = [0, 1].map((k) => herd.spots.reduce((sum, spot) => sum + spot.at[k], 0) / herd.spots.length);
    const low = (mid[0] - from.x) * Math.sin(from.yaw) + (mid[1] - from.z) * Math.cos(from.yaw);
    assert.ok(low > -1e-9 && low < 4, `${name}: the herd is in the lower half of the picture, ${low}`);
  }
});

// A canvas that only remembers where it has been painted, a cell to a pixel, which is all that the search for the names' places asks of one.
function paper() {
  let [scale, path, cells] = [1, [], null];
  const canvas = { width: 1, height: 1 };
  const put = (inside, box) => {
    cells ||= new Uint8ClampedArray(canvas.width * canvas.height * 4);
    const [l, t, r, b] = box.map((v) => v * scale);
    for (let y = Math.max(0, Math.floor(t)); y < Math.min(canvas.height, Math.ceil(b)); y++)
      for (let x = Math.max(0, Math.floor(l)); x < Math.min(canvas.width, Math.ceil(r)); x++) if (inside((x + 0.5) / scale, (y + 0.5) / scale)) cells[(y * canvas.width + x) * 4 + 3] = 255;
  };
  const box = (points, pad = 0) => [Math.min(...points.map((p) => p[0])) - pad, Math.min(...points.map((p) => p[1])) - pad, Math.max(...points.map((p) => p[0])) + pad, Math.max(...points.map((p) => p[1])) + pad];
  const own = {
    canvas,
    setTransform: (a) => { scale = a; },
    beginPath: () => { path = []; },
    moveTo: (x, y) => path.push([x, y]),
    lineTo: (x, y) => path.push([x, y]),
    quadraticCurveTo: (a, b, x, y) => path.push([a, b], [x, y]),
    fill: () => path.length && put((x, y) => within(x, y, path), box(path)),
    stroke: () => path.slice(1).forEach((q, i) => put((x, y) => beside(x, y, path[i], q) < 8, box([path[i], q], 8))),
    fillRect: (x, y, w, h) => put(() => true, [x, y, x + w, y + h]),
    getImageData: () => ({ data: cells }),
    measureText: (text) => ({ width: text.length * 7 }),
  };
  canvas.getContext = () => new Proxy(own, { get: (o, name) => (name in o ? o[name] : () => ({ addColorStop() {} })), set: () => true });
  return canvas;
}
const within = (x, y, ring) => ring.reduce((is, [a, b], i) => { const [c, d] = ring.at(i - 1); return b > y !== d > y && x < ((c - a) * (y - b)) / (d - b) + a ? !is : is; }, false);
const beside = (x, y, a, b) => { const l = (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2 || 1; const u = Math.max(0, Math.min(1, ((x - a[0]) * (b[0] - a[0]) + (y - a[1]) * (b[1] - a[1])) / l)); return Math.hypot(x - a[0] - u * (b[0] - a[0]), y - a[1] - u * (b[1] - a[1])); };

test("under the homepage's words on a phone only the towns whose names fit are named: none on the land, and no pointer over another", async () => {
  const W = await forest();
  const [{ names }, { story }, { view }] = await Promise.all(["names.js", "story/story.js", "field.js"].map(engine));
  const { few } = story({ W, host: { within: (insets, work) => work() }, canvas: { style: {} } });
  const TILT = 0.9876;
  globalThis.document = { createElement: paper };
  try {
    for (const [w, h, top] of [[390, 844, 411], [412, 915, 390], [375, 812, 411]]) {
      /* the camera from a very long way off, with the land in the space under the words */
      const free = { x: 8, y: top, w: w - 16, h: h - top - 66 };
      const all = W.towns.flatMap((t) => t.poly.map((p) => view(...p)));
      const ends = (k) => [Math.min(...all.map((p) => p[k])), Math.max(...all.map((p) => p[k]))];
      const [[l, r], [t, b]] = [ends(0), ends(1)];
      const scale = (free.h * 0.9) / ((b - t) * Math.sin(TILT));
      const pr = (x, y, z) => { const [X, Y] = view(x, z); return [w / 2 + (X - (l + r) / 2) * scale, free.y + free.h / 2 + (Y - (t + b) / 2) * scale * Math.sin(TILT) - y * scale * Math.cos(TILT)]; };
      const ground = (px, py) => { const [X, Y] = [(px - w / 2) / scale + (l + r) / 2, (py - free.y - free.h / 2) / (scale * Math.sin(TILT)) + (t + b) / 2]; return [X * Math.cos(-0.3) + Y * Math.sin(-0.3), Y * Math.cos(-0.3) - X * Math.sin(-0.3)]; };
      const camera = { fov: 20, matrixWorld: { elements: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] } };
      const seen = { x: 0, z: 0, dist: 845, yaw: -0.3, pitch: TILT, free: 1 };
      const no = () => null;
      const label = names({
        g: paper().getContext("2d"), W: { ...W, marks: W.marks.map((m) => ({ ...m, q: m.stand })) }, ends: [], cam: camera, probe: camera, aim: no, pr, ground, to: seen, view: seen, off: { x: 0, y: 0 },
        size: () => ({ w, h }), free: () => free, taken: no, perch: no, sees: () => true, phone: () => true, always: () => true, calm: () => true, dark: () => false, heightOf: () => 0, trainNear: () => false, pointed: no, few,
      });
      const shown = (o) => { label.forget(); label.draw(performance.now(), { dpr: 1, labels: 1, moving: false, ...o }); return label.placed; };
      await label.prepare(async () => {});
      const placed = shown({ framed: true, loose: false });
      assert.ok(placed.length >= 5 && placed.length < W.towns.length, `${w}px: ${placed.length} names`);
      const lands = W.towns.map((town) => town.poly.map((p) => pr(p[0], 0, p[1])));
      const side = (p, q, o) => Math.sign((q[0] - p[0]) * (o[1] - p[1]) - (q[1] - p[1]) * (o[0] - p[0]));
      placed.forEach(({ slug, box: [x, y, wide, tall], line: [a, c] }, i) => {
        assert.ok(x >= 0 && x + wide <= w && y >= top && y + tall <= h, `${w}px: ${slug} is in the picture`);
        for (const u of [0, 0.5, 1]) for (const v of [0, 0.5, 1]) assert.ok(!lands.some((ring) => within(x + wide * u, y + tall * v, ring)), `${w}px: ${slug} lies on the land`);
        assert.ok(Math.hypot(a[0] - c[0], a[1] - c[1]) < free.h * 0.5, `${w}px: ${slug} has a long pointer`);
        for (const { slug: other, line: [d, e] } of placed.slice(0, i)) assert.ok(side(a, c, d) === side(a, c, e) || side(d, e, a) === side(d, e, c), `${w}px: the pointers of ${slug} and ${other} cross`);
      });
      /* and the others do not show while the opening is still on its way there either */
      assert.deepEqual(shown({ framed: false, loose: true }).map((n) => n.slug), placed.map((n) => n.slug));
    }
  } finally {
    delete globalThis.document;
  }
});

test("the pictures of the homepage's story are no taller than they are drawn, and download within their budget together", () => {
  const { root, maxHeight, maxFileBytes, maxTotalBytes } = JSON.parse(fs.readFileSync(path.join(ROOT, "scripts/image-budgets.json"), "utf8")).homeStory;
  const webpSize = require("../scripts/lib/webp-size.js");
  const pictures = fs.readdirSync(path.join(ROOT, root)).filter((name) => name.endsWith(".webp")).map((name) => {
    const bytes = fs.readFileSync(path.join(ROOT, root, name));
    return { name, bytes: bytes.length, height: webpSize(bytes).height };
  });
  for (const name of ["oak-tagged.webp", "tag-ring.webp", "tag-6664.webp", "walk-badges.webp"]) assert.ok(pictures.some((picture) => picture.name === name), `${name} is there`);
  assert.deepEqual(pictures.filter(({ bytes, height }) => height > maxHeight || bytes > maxFileBytes), []);
  const total = pictures.reduce((sum, { bytes }) => sum + bytes, 0);
  assert.ok(total <= maxTotalBytes, `${total} bytes together, over ${maxTotalBytes}`);
});

test("the app's stand-in for the story answers everything that the story does for the map", async () => {
  const W = await forest();
  const quiet = (await engine("story/quiet.js")).story();
  const { story } = await engine("story/story.js");
  const real = story({ W, host: { within: (insets, work) => work() }, canvas: { style: {} } });
  for (const [name, value] of Object.entries(quiet)) assert.equal(typeof real[name], typeof value, name);
});

test("every stop of the story has a view to go to, on a phone and on a desktop", async () => {
  const W = await forest();
  const { stops, PARTS } = await engine("story/stops.js");
  for (const [w, h] of [[390, 800], [1440, 856]]) {
    let fitted = 0;
    const view = stops({
      W,
      size: () => ({ w, h }),
      phone: () => w < 800,
      tilt: () => 0.9,
      // Stands in for the camera's fitting: the middle of what is to be seen.
      fit: (points, yaw, pitch) => {
        fitted++;
        assert.ok(points.length > 0 && points.flat().every(Number.isFinite));
        const mean = (k) => points.reduce((sum, p) => sum + p[k], 0) / points.length;
        return { x: mean(0), z: mean(2), dist: 200, yaw, pitch, free: 1 };
      },
      within: (insets, work) => work(),
      everything: () => W.towns.flatMap((town) => town.poly.map((p) => [p[0], 0, p[1]])),
      arrived: () => 1,
    });
    const looks = Object.entries(LOOKS);
    for (const [i, [name, look]] of looks.entries()) {
      const next = looks[Math.min(i + 1, looks.length - 1)][1];
      for (const [k, t] of [[0, 0], [0.6, 0], [1, 0.5]]) {
        const to = {};
        view.aim(to, [[look, k, null], [next, 0, null], t]);
        for (const part of [...PARTS, "dist"]) assert.ok(Number.isFinite(to[part]), `${name} ${w}px k=${k} t=${t}: ${part} is ${to[part]}`);
        assert.ok(to.dist > 0);
      }
    }
    assert.ok(fitted > 0);
    const at = (look, k) => {
      const to = {};
      return { to, ...view.aim(to, [[look, k, null], [look, k, null], 0]) };
    };
    assert.ok(at(LOOKS.tag, 1).to.dist < at(LOOKS.tag, 0).to.dist / 2, "the camera zooms in on the tagged tree");
    assert.equal(at(LOOKS.train, 0.5).riding.r.n, "main");
    assert.ok(at(LOOKS.train, 1).riding.d !== at(LOOKS.train, 0).riding.d, "the train goes as the page is scrolled");
  }
});

test("the followed train goes where the page has been scrolled to, at once for a reader who wants no movement", async () => {
  const { leader } = await engine("story/story.js");
  const train = { r: { n: "main" }, d: 10, dir: -1, lane: -1 };
  const lead = leader([train]);
  lead.hold({ r: { n: "main" }, d: 20, way: 1 });
  assert.equal(train.d, 10);
  lead.drive(1);
  assert.ok(train.d > 19.9 && lead.has(train));
  lead.hold({ r: { n: "main" }, d: 30, way: 1 }, true);
  assert.equal(train.d, 30);
  lead.hold(null);
  assert.ok(!lead.has(train));
});

test("trees make way in front of the tagged tree, and no others", async () => {
  const { dress, inFront } = await engine("story/story.js");
  const { TAGGED } = await engine("constants.js");
  const { xy } = await engine("util.js");
  const [x, y] = xy(TAGGED.lon, TAGGED.lat);
  const spots = [[x + 1, y + 2], [x, y - 8], [x + 30, y]];
  const attributes = { at: { count: spots.length, getX: (i) => spots[i][0], getZ: (i) => spots[i][1] } };
  const mesh = { userData: {}, geometry: { attributes, setAttribute: (name, value) => { attributes[name] = value; } }, material: { uniforms: {}, vertexShader: "" } };
  dress(mesh, false, { value: null });
  assert.deepEqual([...attributes.room.array], [0, 1, 1]);
  assert.ok(inFront(...spots[0]) && !inFront(...spots[1]));
});

test("a drag or a wheel stays the page's own, and a tap opens the town under it", async () => {
  const W = await forest();
  const { story } = await engine("story/story.js");
  let free = false;
  const canvas = { style: {} };
  const tale = story({ W, host: { free: () => free, within: (insets, work) => work() }, canvas, reframe: () => false });
  const heard = [];
  const names = ["pointerdown", "pointerup", "pointercancel", "pointermove", "pointerleave", "wheel", "contextmenu", "gesturestart", "gesturechange", "gestureend"];
  const listeners = Object.fromEntries(names.map((name) => [name, () => heard.push(name)]));
  tale.guard(listeners, (x, y) => heard.push(`tap ${x},${y}`));
  const at = (offsetX, offsetY) => ({ offsetX, offsetY, pointerType: "touch" });
  tale.look({ mix: [] });
  assert.equal(canvas.style.touchAction, "pan-y");
  listeners.wheel(at(0, 0));
  listeners.pointerdown(at(10, 10));
  listeners.pointerup(at(10, 90));
  assert.deepEqual(heard, []);
  listeners.pointerdown(at(10, 10));
  listeners.pointerup(at(12, 11));
  assert.deepEqual(heard, ["tap 12,11"]);
  free = true;
  listeners.wheel(at(0, 0));
  assert.deepEqual(heard, ["tap 12,11", "wheel"]);
});
