"use strict";

// How the 3D Places map frames the reader, the way and the place (places-map/src/guide.js), and where the towns' names stand round the whole
// forest (places-map/src/names.js): only sums, so they are checked here without a browser.
const test = require("node:test");
const assert = require("node:assert/strict");
const { engine } = require("../scripts/build-places-map.js");

const TURN = Math.PI / 180;
// A phone: the clear part is 374 by 250 pixels with 19 left free at the edges, and the camera leans at 40 degrees.
const lens = (more = {}) => ({ f: 1575, pitch: () => 40 * TURN, near: 13.5, far: 200, room: { w: 168, t: 106, b: 106 }, key: "phone", ...more });
// The reader, a place so many map units off in a direction from north, and a way with a corner in it.
const scene = (off, degrees) => {
  const [x, z] = [Math.sin(degrees * TURN) * off, -Math.cos(degrees * TURN) * off];
  return [[0, 0, 50], [x, z, 48], [x * 0.5 + z * 0.15, z * 0.5 - x * 0.15, 4]];
};
const steps = (guide, n, at) => Array.from({ length: n }, (_, i) => guide.step(1 / 60, { at: [0, 0], live: true, lens: lens(), calm: false, ...at(i) }));

test("the fit holds everything, as near as that allows, half way between top and bottom", async () => {
  const { fit, holds, turned } = await import("../places-map/src/guide.js");
  for (const off of [0.7, 2.3, 8]) {
    for (let degrees = 0; degrees < 360; degrees += 15) {
      for (const mid of [true, false]) {
        const points = turned(scene(off, degrees), 0);
        const at = fit(points, lens(), mid);
        assert.ok(holds(points, lens(), at, 0.5), `${off} units off at ${degrees}`);
        if (mid) assert.ok(Math.abs(at.x) < 1e-6, "in the middle across");
        // Any nearer something would leave it, unless it is as near as it goes.
        if (at.far > lens().near * 1.001) assert.ok(!holds(points, lens(), { ...at, far: at.far * 0.9 }, 0), `${off} at ${degrees} could be nearer`);
      }
    }
  }
});

test("turning on the spot changes nothing at first, then goes further off once, and never in and out", async () => {
  const { guide, holds, turned, headed } = await import("../places-map/src/guide.js");
  const g = guide();
  const points = scene(2.3, 0);
  let yaw = 0;
  const seen = steps(g, 720, (i) => { yaw = headed(i, yaw); return { points, yaw }; });
  seen.forEach((now, i) => {
    assert.ok(holds(turned(points, -i * TURN), lens(), now, 8), `turned by ${i}`);
    assert.ok(!i || now.far >= seen[i - 1].far - 1e-6, `nearer again at ${i}`);
    assert.ok(Math.abs(now.x) < 1e-9, "in the middle across");
  });
  assert.deepEqual(seen[25], seen[0]);
  assert.deepEqual(seen[719], seen[300]);
  assert.ok(seen[719].far < seen[0].far * 2.2);
});

test("a hand that shakes moves nothing but the heading", async () => {
  const { guide } = await import("../places-map/src/guide.js");
  const g = guide();
  const points = scene(2.3, 40);
  const seen = steps(g, 600, (i) => ({ points, yaw: Math.sin(i / 9) * 12 * TURN }));
  for (const now of seen) assert.deepEqual(now, seen[0]);
});

test("a walk to the place comes nearer in calm steps, with all of it in view", async () => {
  const { guide, holds, turned } = await import("../places-map/src/guide.js");
  const g = guide();
  const far = 5;
  // 1.4 metres a second, 60 frames a second.
  const seen = steps(g, 60 * 60 * 5, (i) => ({ points: scene(Math.max(0.2, far - i * (1.4 / 111 / 60)), 5), at: [0, -i * (1.4 / 111 / 60)], yaw: 0 }));
  seen.forEach((now, i) => {
    assert.ok(holds(turned(scene(Math.max(0.2, far - i * (1.4 / 111 / 60)), 5), 0), lens(), now, 8), `frame ${i}`);
    if (i) assert.ok(Math.abs(Math.log(now.far / seen[i - 1].far)) < 0.02 && Math.abs(now.y - seen[i - 1].y) < 4, `a jump at ${i}`);
  });
  const nearer = seen.filter((now, i) => i && now.far < seen[i - 1].far - 1e-9).length;
  const back = seen.filter((now, i) => i && now.far > seen[i - 1].far + 1e-3).length;
  assert.ok(seen.at(-1).far < seen[0].far / 2);
  assert.ok(nearer > 0 && back === 0, `${back} frames further off again`);
});

test("only the corners of a long way are looked at, and they hold the rest", async () => {
  const { outline } = await import("../places-map/src/guide.js");
  const way = Array.from({ length: 400 }, (_, i) => [Math.sin(i * 1.7) * (i % 7), Math.cos(i * 2.3) * (i % 5)]);
  const corners = outline(way);
  assert.ok(corners.length < 40);
  for (let a = 0; a < 360; a += 10) {
    const reach = (list) => Math.max(...list.map(([x, z]) => x * Math.cos(a * TURN) + z * Math.sin(a * TURN)));
    assert.ok(Math.abs(reach(way) - reach(corners)) < 1e-9);
  }
});

test("with reduced motion it is there at once", async () => {
  const { guide } = await import("../places-map/src/guide.js");
  const g = guide();
  const [first] = steps(g, 1, () => ({ points: scene(1, 0), yaw: 0, calm: true }));
  const [next] = steps(g, 1, () => ({ points: scene(6, 0), yaw: 0, calm: true }));
  assert.deepEqual(next, steps(g, 1, () => ({ points: scene(6, 0), yaw: 0, calm: true }))[0]);
  assert.ok(next.far > first.far * 1.5);
});

test("over the whole forest a full circle with the phone keeps all of a long way in view, no further off than half as far again", async () => {
  const { guide, holds, turned, headed } = await import("../places-map/src/guide.js");
  const g = guide();
  // From Loughton station to Leyton: nine kilometres as the crow flies, with the reader at one end of it.
  const points = scene(85, 205);
  const wide = lens({ near: 6.5, far: 1800 });
  let yaw = 0;
  const seen = steps(g, 720, (i) => { yaw = headed(i, yaw); return { points, yaw, wide: true, lens: wide }; });
  seen.forEach((now, i) => assert.ok(holds(turned(points, -i * TURN), wide, now, 8), `turned by ${i}`));
  const off = seen.map(({ far }) => far);
  assert.ok(Math.max(...off) < Math.min(...off) * 1.6, `from ${Math.min(...off)} to ${Math.max(...off)}`);
});

test("over the whole forest the way is in the middle, and not one end of it", async () => {
  const { guide } = await import("../places-map/src/guide.js");
  const points = scene(85, 60);
  const step = (wide) => guide().step(1 / 60, { points, at: [0, 0], yaw: 0, live: true, wide, lens: lens({ near: 6.5, far: 1800 }), calm: false });
  assert.ok(step(true).far < step(false).far * 0.7);
});

test("a reader who turns on the spot, or stands still, is framed as one whose view is worked out anew every time", async () => {
  const { guide, fit, turned, outer } = await import("../places-map/src/guide.js");
  for (const off of [0.7, 2.3, 8]) {
    for (const wide of [false, true]) {
      for (const sways of [[0], [-0.5, 0, 0.5], Array.from({ length: 16 }, (_, i) => (i * Math.PI) / 8)]) {
        const points = turned([...scene(off, 70), [off * 0.4, -off * 0.2, 4], [off * 0.3, off * 0.1, 4], [off * 0.1, off * 0.3, 4]], 0.4, sways);
        const [all, few] = [fit(points, lens(), !wide), fit(outer(points), lens(), !wide)];
        for (const key of ["far", "x", "y"]) assert.ok(Math.abs(all[key] - few[key]) < 1e-6, `${key} at ${off}`);
      }
    }
  }
  // What it is framed by is looked at again as soon as any of it changes: the lean, the place, the panel.
  const g = guide();
  const points = scene(2.3, 40);
  const at = (more) => g.step(1 / 60, { points, at: [0, 0], yaw: 0, live: true, lens: lens(), calm: true, ...more });
  const first = at();
  assert.deepEqual(at(), first);
  assert.notDeepEqual(at({ points: scene(6, 40) }), first);
  assert.notDeepEqual(at({ lens: lens({ room: { w: 168, t: 60, b: 60 }, key: "panel" }) }), first);
  assert.deepEqual(at({ lens: lens({ key: "phone" }) }), first);
});

test("with no movement wanted, only what is to be seen of the way wakes the map", async () => {
  const { changed } = await import("../places-map/src/guide.js");
  const way = [[0.07, 51.65]];
  const was = { you: [0.06, 51.65], way, heading: 90, lean: 0.3, wide: false };
  assert.equal(changed(was, { ...was, you: [0.06, 51.65] }), false);
  assert.equal(changed(was, { ...was, heading: 90.01, lean: 0.301 }), false, "a phone that lies still says a little of something else all the time");
  assert.equal(changed(null, null), false);
  for (const other of [{ heading: 91 }, { heading: null }, { lean: 0.4 }, { you: null }, { you: [0.0601, 51.65] }, { way: [...way] }, { wide: true }]) assert.equal(changed(was, { ...was, ...other }), true, JSON.stringify(other));
  assert.equal(changed(was, null), true);
  assert.equal(changed(null, was), true);
});

// ---------- the names round the whole forest ----------
// Screens where nothing can be pointed at, so that every name stays: width and height, what the panel takes at the right or the sheet at its peek
// at the foot, and the camera as the map frames the forest there: its x and z, how far off it is and how it leans.
const TOUCH = [
  [320, 568, 0, 172, -7.90, 7.56, 1039.2, 0.988],
  [360, 640, 0, 172, -8.71, 14.43, 721.7, 0.988],
  [375, 667, 0, 172, -8.63, 14.22, 716.6, 0.988],
  [390, 664, 0, 172, -8.76, 14.20, 720.2, 0.988],
  [390, 844, 0, 172, -8.46, 10.25, 620.1, 0.988],
  [402, 874, 0, 172, -8.36, 10.62, 591.3, 0.988],
  [430, 932, 0, 172, -8.37, 10.67, 587.7, 0.988],
  [600, 960, 0, 172, -10.24, 28.61, 592.6, 0.988],
  [768, 1024, 404, 0, -8.66, 7.56, 983.8, 0.988],
  [820, 1180, 404, 0, -8.80, 7.94, 998.9, 0.908],
  [1024, 768, 404, 0, -10.38, 30.22, 441.8, 0.908],
  [1280, 800, 404, 0, -10.00, 29.38, 399.2, 0.908],
  [1440, 900, 404, 0, -9.93, 29.15, 397.4, 0.908],
  [1920, 1080, 404, 0, -9.40, 27.53, 390.3, 0.908],
];
// A laptop, where a name comes when its town is pointed at.
const LAPTOP_SCREEN = [1440, 900, 404, 0, -8.30, 23.59, 435.0, 0.908];
// How wide each word is for its size, in the bold Roboto Slab that the app has.
const WIDE = { Loughton: 4.53, Epping: 3.37, "Buckhurst Hill": 6.97, Buckhurst: 4.98, Hill: 1.74, "Theydon Bois": 6.53, Theydon: 4.23, Bois: 2.05, Chingford: 4.79, Woodford: 4.76, Wanstead: 4.79, Leytonstone: 5.85, Walthamstow: 6.73, Leyton: 3.28, "Waltham Abbey": 7.72, Waltham: 4.44, Abbey: 3.04, "High Beach": 5.48, High: 2.32, Beach: 2.91 };

// As much of a canvas as the names' sum paints the land on: flat shapes, and which dots they cover.
function flatCanvas() {
  const canvas = { width: 0, height: 0 };
  let [ink, scale, path, line] = [null, 1, [], 1];
  const cover = (y, from, to) => { if (y >= 0 && y < canvas.height) ink.fill(255, y * canvas.width + Math.max(0, Math.min(canvas.width, from)), y * canvas.width + Math.max(0, Math.min(canvas.width, to))); };
  const known = {
    setTransform: (a) => { scale = a; ink ||= new Uint8Array(canvas.width * canvas.height); },
    beginPath: () => { path = []; },
    moveTo: (x, y) => path.push([[x * scale, y * scale]]),
    lineTo: (x, y) => path.at(-1).push([x * scale, y * scale]),
    closePath: () => path.at(-1).push(path.at(-1)[0]),
    fill() {
      for (let y = 0; y < canvas.height; y += 1) {
        const cuts = path.flatMap((shape) => shape.slice(1).flatMap((b, i) => { const a = shape[i]; return a[1] > y + 0.5 !== b[1] > y + 0.5 ? [a[0] + ((y + 0.5 - a[1]) * (b[0] - a[0])) / (b[1] - a[1])] : []; })).sort((a, b) => a - b);
        for (let i = 0; i + 1 < cuts.length; i += 2) cover(y, Math.floor(cuts[i]), Math.ceil(cuts[i + 1]));
      }
    },
    stroke() {
      const half = (line * scale) / 2;
      for (const shape of path) shape.slice(1).forEach((b, i) => {
        const a = shape[i];
        const n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1])) || 1;
        for (let k = 0; k <= n; k += 1) {
          const [x, y] = [0, 1].map((j) => a[j] + ((b[j] - a[j]) * k) / n);
          for (let row = Math.floor(y - half); row < y + half; row += 1) cover(row, Math.floor(x - half), Math.ceil(x + half));
        }
      });
    },
    fillRect(x, y, w, h) { for (let row = Math.floor(y * scale); row < (y + h) * scale; row += 1) cover(row, Math.floor(x * scale), Math.ceil((x + w) * scale)); },
    getImageData: () => { const data = new Uint8Array(ink.length * 4); ink.forEach((dot, i) => { data[i * 4 + 3] = dot; }); return { data }; },
  };
  const g = new Proxy({}, { get: (_, name) => known[name] || (() => {}), set: (_, name, value) => { if (name === "lineWidth") line = value; return true; } });
  return Object.assign(canvas, { getContext: () => g });
}

let forest = null;
// Where the names and their pointers are on a screen, the land, and any words written on the map besides the names (which are painted apart).
async function named([w, h, right, foot, x, z, dist, pitch], more = {}) {
  globalThis.document ||= { createElement: flatCanvas };
  forest ||= Promise.all([import("three"), ...["names.js", "world.js"].map(engine)]).then(([T, { names }, { buildWorld }]) => ({ T, names, W: buildWorld() }));
  const { T, names, W } = await forest;
  const FOV = 24;
  const view = { x, z, dist, yaw: -0.3, pitch, free: 1 };
  const area = { x: 8, y: 8, w: w - right - 16, h: h - foot - 16 };
  const off = { x: w / 2 - area.x - area.w / 2, y: h / 2 - area.y - area.h / 2 };
  const [sp, cp, sy, cy] = [Math.sin(pitch), Math.cos(pitch), Math.sin(view.yaw), Math.cos(view.yaw)];
  const cam = new T.PerspectiveCamera(FOV, w / h, dist * 0.1, Math.max(1400, dist * 1.6));
  cam.rotation.order = "YXZ";
  const aim = (camera) => {
    camera.position.set(x + sy * cp * dist, sp * dist, z + cy * cp * dist);
    camera.rotation.set(-pitch, view.yaw, 0);
    camera.setViewOffset(w, h, off.x, off.y, w, h);
    camera.updateMatrixWorld();
  };
  aim(cam);
  const pr = (px, py, pz, camera = cam) => { const at = new T.Vector3(px, py, pz).project(camera); return [((at.x + 1) / 2) * w, ((1 - at.y) / 2) * h]; };
  // The spot on the ground under a point of the screen.
  const ground = (px, py) => {
    const at = new T.Vector3((px / w) * 2 - 1, 1 - (py / h) * 2, 0.5).unproject(cam);
    const u = cam.position.y / (cam.position.y - at.y);
    return [cam.position.x + (at.x - cam.position.x) * u, cam.position.z + (at.z - cam.position.z) * u];
  };
  let size = 0;
  let wiped = 0;
  const written = [];
  const g = new Proxy({}, { get: (_, name) => (name === "measureText" ? (text) => ({ width: WIDE[text] * size }) : name === "clearRect" ? () => (wiped += 1) : name === "fillText" || name === "strokeText" ? (text) => written.push(text) : () => {}), set: (_, name, value) => { if (name === "font") size = Number(value.match(/([\d.]+)px/)[1]); return true; } });
  const label = names({
    g, W, cam, probe: cam.clone(), aim, pr, ground, to: view, view, off, size: () => ({ w, h }), free: () => area, taken: () => null, perch: () => null, sees: () => true,
    phone: () => w < 800, always: () => true, calm: () => true, dark: () => false, heightOf: () => 0, trainNear: () => false, pointed: () => null, ...more,
  });
  await label.prepare(async () => {});
  label.draw(0, { dpr: 1, labels: 1, moving: false, framed: true, loose: false });
  return { label, wiped: () => wiped, names: label.placed, written, area, land: W.towns.map((t) => t.poly.map((p) => pr(p[0], 0, p[1]))) };
}

const over = (a, b) => a[0] < b[0] + b[2] && a[0] + a[2] > b[0] && a[1] < b[1] + b[3] && a[1] + a[3] > b[1];
const inLand = ([x, y], ring) => ring.reduce((is, [a, b], i) => { const [c, d] = ring[(i + 1) % ring.length]; return b > y !== d > y && x < ((c - a) * (y - b)) / (d - b) + a ? !is : is; }, false);
const along = ([from, to]) => Array.from({ length: 201 }, (_, i) => [0, 1].map((k) => from[k] + ((to[k] - from[k]) * i) / 200));
const cross = ([a, b], [c, d]) => {
  const turn = (p, q, r) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
  return turn(a, b, c) !== turn(a, b, d) && turn(c, d, a) !== turn(c, d, b);
};

for (const screen of TOUCH) {
  test(`every town has its name beside the forest on ${screen.slice(0, 2).join(" by ")}, and no pointer runs over another or a name`, async () => {
    const { names, written, area, land } = await named(screen);
    assert.equal(names.length, 12);
    assert.deepEqual(written, [], "no words on the map but the towns' names");
    const boxes = names.map(({ slug, box }) => [slug, box]);
    boxes.forEach(([name, box], i) => {
      assert.ok(box[0] >= area.x && box[1] >= area.y && box[0] + box[2] <= area.x + area.w && box[1] + box[3] <= area.y + area.h, `${name} is in the clear part of the screen: ${box}`);
      for (const [other, its] of boxes.slice(i + 1)) assert.ok(!over(box, its), `${name} is over ${other}`);
      for (let u = 0; u <= 1; u += 0.05) for (let v = 0; v <= 1; v += 0.25) assert.ok(!land.some((ring) => inLand([box[0] + box[2] * u, box[1] + box[3] * v], ring)), `${name} is over the land`);
    });
    names.forEach(({ slug, line }, i) => {
      for (const other of names.slice(i + 1)) assert.ok(!cross(line, other.line), `the pointers of ${slug} and ${other.slug} cross`);
      for (const [name, box] of boxes) if (name !== slug) assert.ok(!along(line).some((at) => over([...at, 0, 0], box)), `the pointer of ${slug} runs over ${name}`);
      assert.ok(Math.hypot(line[0][0] - line[1][0], line[0][1] - line[1][1]) < 210, `the pointer of ${slug} is a long one`);
    });
  });
}

test("London only pokes up from the bottom edge, small, clear of the land, the names and their pointers, or not at all", async () => {
  const some = [];
  for (const screen of [...TOUCH, LAPTOP_SCREEN]) {
    const at = screen.slice(0, 2).join(" by ");
    const { label, names, area, land } = await named(screen, screen === LAPTOP_SCREEN ? { always: () => false, pointed: () => null } : {});
    const box = label.london;
    if (screen === LAPTOP_SCREEN) assert.ok(box, "London is there on a laptop with a mouse");
    if (!box) continue;
    some.push(at);
    assert.ok(Math.abs(box[1] + box[3] - (area.y + area.h)) < 1.5, `${at}: London pokes up from the bottom edge: ${box}`);
    assert.ok(box[3] <= 55 && box[3] <= area.h * 0.1, `${at}: London takes little room, ${Math.round(box[3])}px of ${area.h}`);
    if (process.env.SHOW) console.error("LONDON", at, box.map(Math.round).join(" "));
    assert.ok(box[0] >= area.x - 0.5 && box[1] >= area.y - 0.5 && box[0] + box[2] <= area.x + area.w + 0.5 && box[1] + box[3] <= area.y + area.h + 0.5, `${at}: London is in the clear part: ${box}`);
    for (let u = 0; u <= 1; u += 0.05) for (let v = 0; v <= 1; v += 0.05) assert.ok(!land.some((ring) => inLand([box[0] + box[2] * u, box[1] + box[3] * v], ring)), `${at}: London is over the land`);
    for (const { slug, box: its, line } of names) {
      assert.ok(!over(box, its), `${at}: the name of ${slug} is over London`);
      assert.ok(!along(line).some((p) => over([...p, 0, 0], box)), `${at}: the pointer of ${slug} runs over London`);
    }
  }
  assert.ok(["360 by 640", "375 by 667", "390 by 664", "390 by 844", "430 by 932", "768 by 1024", "1440 by 900"].every((s) => some.includes(s)), `London is there on ${some}`);
});

// A laptop with a town pointed at. Frames are drawn a 60th of a second apart, as the map draws them while it is asked to.
const LAPTOP = [1440, 900, 0, 0, ...TOUCH[0].slice(4)];
const frames = (label, n, from = 1) => { for (let i = from; i < from + n; i += 1) label.draw(i * 16.7, { dpr: 1, labels: 1, moving: false, framed: true, loose: false }); };

for (const [wanted, calm] of [["with no movement wanted", true], ["while the scenery sleeps", false]]) {
  test(`${wanted}, a pointed town's name and its station's dot are drawn until they have come, and then left alone`, async () => {
    let on = null;
    let rise = 0;
    let train = false;
    const { label, wiped } = await named(LAPTOP, { phone: () => false, always: () => false, calm: () => calm, pointed: () => on, heightOf: () => rise, trainNear: () => train });
    frames(label, 5);
    on = "chingford";
    frames(label, 120, 10);
    assert.equal(label.lively, false, "nothing on it moves any more");
    const rested = wiped();
    frames(label, 30, 200);
    assert.equal(wiped(), rested, "and it is not drawn again");
    // The town comes up under them: they go up with it, and rest again.
    rise = 2;
    frames(label, 1, 300);
    assert.equal(wiped(), rested + 1, "a town that has moved is followed");
    frames(label, 120, 301);
    assert.equal(label.lively, false);
    on = null;
    frames(label, 120, 500);
    assert.equal(label.lively, false, "nor once it is no longer pointed at");
  });
}

test("a marker for You that is not to be seen asks for no more frames", async () => {
  globalThis.document ||= { createElement: flatCanvas };
  const nothing = () => new Proxy(function () {}, { get: () => nothing(), apply: () => nothing() });
  const [T, { youMarker }] = await Promise.all([import("three"), engine("you.js")]);
  const [create, path] = [globalThis.document.createElement, globalThis.Path2D];
  globalThis.document.createElement = () => ({ getContext: () => nothing() });
  globalThis.Path2D = function () { return nothing(); };
  const you = youMarker({ aniso: 1, calm: () => true, font: () => "", pr: () => [0, 0], cam: new T.PerspectiveCamera(), size: () => ({ w: 390, h: 844 }), things: () => [], lean: () => 0, facing: () => 90, dark: () => false, opened: () => null });
  [globalThis.document.createElement, globalThis.Path2D] = [create, path];
  you.place([1, 1], new T.Group(), 0);
  you.step(1 / 60, 0, { px: 10, raised: 1, shown: 0, still: true, town: null });
  assert.equal(you.due, false, "where the reader is");
  assert.equal(you.stale, false, "which way the phone faces");
});

test("London comes up picture by picture in the opening, and is there whole and at once with no movement wanted", async () => {
  const { skyline } = await engine("london.js");
  const before = [globalThis.Image, globalThis.document];
  let arrive;
  globalThis.Image = class { set src(_) { arrive = () => Object.assign(this, { width: 10, height: 10 }).onload(); } };
  globalThis.document = { createElement: () => ({ getContext: () => ({ drawImage() {}, fillRect() {} }) }) };
  try {
    const london = skyline("");
    let drawn = 0;
    const g = new Proxy({}, { get: (_, name) => (name === "drawImage" ? () => (drawn += 1) : () => {}), set: () => true });
    const paint = (grown) => {
      drawn = 0;
      london.paint(g, 200, 200, 100, { dark: false, grown });
      return drawn;
    };
    assert.equal(paint(null), 0, "nothing before its picture is here");
    arrive();
    assert.equal(paint(0.5), 0, "nothing while the forest is still flat");
    const half = paint(1);
    assert.ok(half > 0 && half < paint(2.3), "the back pictures come first");
    assert.equal(paint(null), 11);
  } finally {
    [globalThis.Image, globalThis.document] = before;
  }
});

/* London painted on a stand-in canvas, 100 wide with the middle of its foot at (200, 200): where the foot of each picture is put */
async function painted(without) {
  const { skyline } = await engine("london.js");
  const before = [globalThis.Image, globalThis.document];
  globalThis.Image = class { set src(_) { Object.assign(this, { width: 10, height: 10 }).onload(); } };
  globalThis.document = { createElement: () => ({ getContext: () => ({ drawImage() {}, fillRect() {} }) }) };
  const london = skyline("", () => {}, without);
  london.load();
  const paint = (now) => {
    const at = [];
    /* where each is, how much of its height there is, its turn in radians and the two ends of its foot as painted */
    let now_ = null;
    const calls = {
      translate: (x, y) => at.push((now_ = Object.assign([x, y], { turn: 0, wide: 1 }))),
      rotate: (turn) => (now_.turn = turn),
      scale: (wide, high) => { now_.wide = wide; now_.push(high); },
      drawImage: (...args) => {
        const half = (args[7] / 2) * now_.wide;
        now_.ends = [-half, half].map((end) => [now_[0] + end * Math.cos(now_.turn), now_[1] + end * Math.sin(now_.turn)]);
      },
    };
    const g = new Proxy({}, { get: (_, name) => calls[name] || (() => {}), set: (_, name, value) => { if (name === "globalAlpha") assert.equal(value, 1, "London is never see-through"); return true; } });
    london.paint(g, 200, 200, 100, { dark: true, now });
    return at;
  };
  paint(0);
  [globalThis.Image, globalThis.document] = before;
  return { london, paint: (now) => {
    const doc = globalThis.document;
    globalThis.document = { createElement: () => ({ getContext: () => ({ drawImage() {}, fillRect() {} }) }) };
    try { return paint(now); } finally { globalThis.document = doc; }
  } };
}
const furthest = (a, b) => Math.max(...a.map((p, i) => Math.hypot(p[0] - b[i][0], p[1] - b[i][1])));

test("pointed at, London gives a gentle pulse outwards, one picture after another, and no foot ever leaves the ground", async () => {
  const { london, paint } = await painted();
  const rest = paint(1000);
  assert.equal(london.lively(1000), false, "no frames at rest");
  london.point(200, 160, 2000, false);
  assert.ok(furthest(paint(2000), rest) < 0.01, "it starts where it rests");
  const first = paint(2020);
  assert.ok(first[0][0] < rest[0][0] && furthest([first[10]], [rest[10]]) < 0.01, "the back ones go first");
  let out = 0, grown = 0, turned = 0, risen = 0, before = first, step = 0;
  /* pointed at again as soon as a new one may begin, so that two lie on each other */
  for (let now = 2020; now <= 4000; now += 5) {
    if (now === 2750) { london.point(0, 0, now, false); london.point(200, 160, now, false); }
    const at = paint(now);
    step = Math.max(step, furthest(at, before));
    before = at;
    at.forEach((p, i) => {
      out = Math.max(out, Math.abs(p[0] - rest[i][0]));
      grown = Math.max(grown, p[2] / rest[i][2]);
      turned = Math.max(turned, (Math.abs(p.turn - rest[i].turn) * 180) / Math.PI);
      p.ends.forEach(([, y], end) => (risen = Math.max(risen, rest[i].ends[end][1] - y)));
    });
    if (now === 2845) assert.ok(london.lively(now), "the second one is under way");
  }
  assert.ok(risen < 0.01, `no end of a foot rises above where it rests: ${risen}`);
  assert.ok(grown > 1.06 && grown < 1.1, `it grows a little: ${grown}`);
  assert.ok(out > 3 && out < 5.5, `and spreads a little: ${out}`);
  assert.ok(turned > 1.5 && turned < 3.5, `with a small lean: ${turned}`);
  assert.ok(step < 2, `never a jump: ${step}`);
  assert.equal(london.lively(2750 + 850), false, "over in about 0.8 s");
  assert.ok(furthest(paint(4100), rest) < 0.01, "back where it was");
});

test("with no movement wanted London does not pulse", async () => {
  const { london, paint } = await painted();
  const rest = paint(1000);
  london.point(200, 160, 2000, true);
  assert.equal(london.lively(2100), false);
  assert.deepEqual(paint(2200), rest);
});

test("London that is left out is only there where it is asked to stand: it comes up from its foot, the back pictures first, and goes down again, those last", async () => {
  const { london, paint } = await painted(true);
  const at = { base: [1, 2], width: 80, dist: 90 };
  assert.deepEqual(paint(1000), [], "left out");
  assert.equal(london.box, null);
  london.point(200, 160, 1100, false);
  assert.equal(london.burst({ now: 1200 }), false);
  assert.deepEqual(paint(1300), [], "nor does it burst");
  assert.equal(london.lively(1300), false);
  london.stand(at, 2000);
  assert.equal(london.seat, at);
  assert.deepEqual(paint(2000), []);
  const coming = paint(2300);
  assert.ok(coming.length > 1 && coming.length < 11, `one after another: ${coming.length}`);
  const there = paint(2700);
  assert.equal(there.length, 11);
  assert.ok(there.every(([, , high]) => high === 1) && !london.lively(2700), "all of it, and at rest");
  coming.forEach(([x, y, high], i) => { assert.deepEqual([x, y], there[i].slice(0, 2), "none of them moves from its foot"); assert.ok(!i || high <= coming[i - 1][2], "the back ones are ahead"); });
  assert.equal(london.over(200, 160), false, "a tap there is not for London");
  assert.equal(london.burst({ now: 3000 }), false, "nor does it leap away from what it hides");
  london.stand(null, 4000);
  assert.ok(london.lively(4100));
  const going = paint(4350);
  assert.ok(going.length > 1 && going.length < 11 && going.every(([x, y], i) => x === there[i][0] && y === there[i][1]), "the front ones go first");
  assert.deepEqual(paint(4500), [], "in half a second");
  assert.equal(london.box, null);
  assert.equal(london.seat, null);
  assert.equal(london.lively(4600), false);
});

test("London that is asked for again while it goes down turns round where it is, and with no movement wanted it is there or gone at once", async () => {
  const { london, paint } = await painted(true);
  const at = { base: [1, 2], width: 80, dist: 90 };
  london.stand(at, 1000);
  paint(2000);
  london.stand(null, 2000);
  const high = (now) => paint(now).reduce((sum, [, , v]) => sum + v, 0);
  const [before, back] = [high(2200), london.stand(at, 2200) || high(2210)];
  assert.ok(before > 1 && before < 10 && Math.abs(back - before) < 0.6, `no jump: ${before}, ${back}`);
  assert.equal(high(3000), 11);
  london.stand(null, 3000, true);
  assert.deepEqual(paint(3000), []);
  london.stand(at, 3100, true);
  assert.equal(high(3100), 11);
  assert.equal(london.lively(3100), false);
});

test("the reader is the same blue in the engine's own colours as in the app's token, by day and at night", async () => {
  const { YOU_BLUE } = await engine("you.js");
  const css = require("node:fs").readFileSync(require("node:path").join(__dirname, "../css/base.css"), "utf8");
  const [light, dark] = css.split(':root[data-theme="dark"] {').map((part) => /--you-blue-rgb: ([\d, ]+);/.exec(part)[1]);
  assert.deepEqual(YOU_BLUE, { day: light, night: dark });
});

test("once the view has snapped to where it was going, it sets off again from standing still", async () => {
  const { guide } = await import("../places-map/src/guide.js");
  const near = scene(2, 0);
  const far = scene(9, 0);
  const at = (points, more) => () => ({ points, yaw: 0, ...more });
  // How the view goes on from `near` to a place a little off it, after `before`.
  const onward = (before) => {
    const one = guide();
    steps(one, 1, at(near));
    before(one);
    return steps(one, 3, at(scene(3, 0))).map((v) => [v.far, v.x, v.y].map((n) => n.toFixed(6)));
  };
  const rest = onward(() => {});
  const moving = (one) => steps(one, 20, at(far));
  assert.deepEqual(onward((one) => { moving(one); steps(one, 1, at(near, { calm: true })); }), rest, "calm");
  assert.deepEqual(onward((one) => { moving(one); steps(one, 1, at(near)); one.land(); }), rest, "landed");
  assert.deepEqual(onward((one) => { moving(one); one.forget(); steps(one, 1, at(near)); }), rest, "forgotten");
});
