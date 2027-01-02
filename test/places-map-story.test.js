"use strict";
// The homepage's story over the 3D map (places-map/src/story): the walks drawn on the land, where the camera goes for each
// stop, and what the page keeps for itself. The pure parts, run on the map's real land.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const T = require("three");

const ROOT = path.join(__dirname, "..");
const { engine } = require("../scripts/build-places-map.js");
const webpSize = require("../scripts/lib/webp-size.js");
const { walkRoutePieces } = require("../js/walks.js");

const real = ["walks", "walks-trails"].flatMap((file) => JSON.parse(fs.readFileSync(path.join(ROOT, `data/${file}.json`), "utf8")).walks);
let world;
const forest = () => (world ||= engine("world.js").then(({ buildWorld }) => {
  const W = buildWorld();
  /* as wide as their pictures are */
  for (const mark of W.marks) {
    const { width, height } = webpSize(fs.readFileSync(path.join(ROOT, `data/places-map/${mark.id}.webp`)));
    mark.W = (mark.H * width) / height;
  }
  return W;
}));

// Walks as the page hands them over: three of its own, all the others, and one that is nowhere near the land; and what the page itself has.
/* four real walks with their stops, short ones and long ones: the page itself has the route of the first of them only */
const PAGE_WALKS = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures/homepage-walks.json"), "utf8"));
const FEATURED = ["turpins-trail", "royal-hunting-forest", "loughton-pub-trail"];
function handed() {
  const lead = FEATURED.map((id) => real.find((walk) => walk.id === id));
  const list = [...lead, ...real.filter((walk) => !lead.includes(walk))].map((walk) => ({ name: walk.title, line: walkRoutePieces(walk).sort((a, b) => b.length - a.length)[0] || [] }));
  return [...list, { line: [[1, 50], [1.001, 50.001]] }];
}

// Safari on an iPhone, the same with the journey's buttons over the map, a taller phone, a small desktop, a laptop's window, a phone on its side and a large window, with what the page's words leave clear of each, and the map's own camera over the land: how it is
// aimed and how it fits points into that clear part (`aim`, `pr` and `fit` in map.js).
const SCREENS = [[390, 664, { left: 0, right: 0, top: 8, bottom: 392 }], [390, 664, { left: 0, right: 0, top: 60, bottom: 383 }], [390, 844, { left: 0, right: 0, top: 8, bottom: 380 }], [1280, 720, { left: 540, right: 10, top: 16, bottom: 10 }], [1404, 749, { left: 476, right: 10, top: 16, bottom: 10 }], [844, 390, { left: 350, right: 10, top: 10, bottom: 10 }], [1710, 980, { left: 629, right: 10, top: 16, bottom: 10 }]];
function lens([w, h, insets]) {
  const cam = new T.PerspectiveCamera(24, w / h, 1, 1400);
  const clear = [insets.left + 8, insets.top + 8, w - insets.right - 8, h - insets.bottom - 8];
  const mid = [(clear[0] + clear[2]) / 2, (clear[1] + clear[3]) / 2];
  const aim = (v) => {
    cam.position.set(v.x + Math.sin(v.yaw) * Math.cos(v.pitch) * v.dist, Math.sin(v.pitch) * v.dist, v.z + Math.cos(v.yaw) * Math.cos(v.pitch) * v.dist);
    cam.lookAt(v.x, 0, v.z);
    cam.setViewOffset(w, h, w / 2 - mid[0], h / 2 - mid[1], w, h);
    cam.updateMatrixWorld();
  };
  const pr = (x, y, z) => {
    const q = new T.Vector3(x, y, z).project(cam);
    return [((q.x + 1) / 2) * w, ((1 - q.y) / 2) * h];
  };
  const fit = (points, yaw, pitch, share) => {
    const mean = (k) => points.reduce((sum, p) => sum + p[k], 0) / points.length;
    const v = { x: mean(0), z: mean(2), dist: 300, yaw, pitch, free: 1 };
    for (let i = 0; i < 14; i++) {
      aim(v);
      const seen = points.map((p) => pr(...p));
      const ends = [0, 1].map((k) => [Math.min(...seen.map((p) => p[k])), Math.max(...seen.map((p) => p[k]))]);
      const per = (2 * v.dist * Math.tan((cam.fov * Math.PI) / 360)) / h;
      const [dx, dy] = ends.map(([from, to], k) => ((from + to) / 2 - mid[k] - (k ? 0 : (clear[2] - clear[0]) * (share[2] || 0))) * per);
      v.x += dx * Math.cos(yaw) + (dy / Math.sin(pitch)) * Math.sin(yaw);
      v.z += (dy / Math.sin(pitch)) * Math.cos(yaw) - dx * Math.sin(yaw);
      v.dist *= 0.1 + 0.9 * Math.max(...ends.map(([from, to], k) => (to - from) / ((clear[k + 2] - clear[k]) * share[k])));
    }
    return v;
  };
  return { cam, clear, aim, pr, fit };
}

// What the story asks of a page: canvases, and pictures that are there at once.
function inPage(t) {
  globalThis.document = { createElement: paper };
  globalThis.Image = class { decode() { return Promise.resolve(); } };
  t.after(() => { delete globalThis.document; delete globalThis.Image; });
}
// Paper on which letters are as wide as they are in bold Roboto Slab, in hundredths of its size.
const WIDTHS = Object.fromEntries("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ' :.".split("").map((letter, i) => [letter, [56, 58, 53, 59, 53, 39, 58, 64, 32, 29, 64, 32, 94, 64, 56, 61, 56, 43, 50, 36, 62, 61, 89, 64, 63, 54, 74, 66, 65, 70, 64, 62, 67, 78, 35, 59, 75, 59, 101, 78, 71, 65, 71, 69, 61, 68, 76, 75, 108, 74, 74, 60, 22, 25, 22, 25][i]]));
function lettered() {
  const canvas = paper();
  const context = canvas.getContext("2d");
  let font = 10;
  canvas.getContext = () => new Proxy({}, {
    get: (_, name) => (name === "measureText" ? (text) => ({ width: [...text].reduce((sum, letter) => sum + (WIDTHS[letter] || 70), 0) * font * 0.01 }) : context[name]),
    set: (_, name, value) => { if (name === "font") font = Number(/(\S+)px/.exec(value)[1]); return true; },
  });
  return canvas;
}
// The walks over the land on one of these screens, as the page shows them there. `go(i)` has the camera at a walk, `stroll(i)` picks it, `after(seconds)` lets time go by, and `drawn()` is what
// there is to see: the points of its line, how far along that it is there (`head`), and `names`, the box of each of its stops that is up.
// TOLD is long enough for a walk that is drawn along to be all there. `late`: the page has yet to hand its walks over, with `take()`.
const TOLD = 6;
async function strolling(t, screen, late = false, list = handed()) {
  inPage(t);
  const [W, { walks }, { stops }, { landmark }] = await Promise.all([forest(), engine("story/walks.js"), engine("story/stops.js"), engine("stature.js")]);
  const [w, h, insets] = screen;
  const { cam, clear, aim, pr, fit } = lens(screen);
  const scene = new T.Scene();
  const [size, phone] = [() => ({ w, h }), () => w < 800];
  document.createElement = lettered;
  const there = lens(screen);
  const rest = {};
  const settled = (id) => (rest[id] ||= { on(x, y) { there.aim(view.view(look(id), 0, insets)); return there.pr(x, 0.03, y); }, room: clear });
  /* as tall as the map draws its landmarks (map.js) */
  const [far, town] = w < 800 ? [3.2, 7.8] : [5.3, 21.5];
  const tall = (m, ppu) => m.H * landmark(ppu, far, town, m.life, m.small);
  const strolls = walks({ W, scene, night: { value: 0 }, cam, size, phone, settled, tall });
  const view = stops({
    W, size, phone, cam, fit, tilt: () => 0.9, insets: () => insets, within: (_, work) => work(), walk: strolls.route, arrived: () => 1,
    everything: () => W.towns.flatMap((town) => town.poly.map((p) => [p[0], 0, p[1]])),
  });
  const take = () => strolls.take(list);
  if (!late) take();
  const look = (i) => ({ walk: i, yaw: -0.3, pitch: 0.95, share: [0.82, 0.8] });
  const seen = (a, b = a, far = 0) => {
    const to = {};
    view.aim(to, [[a, 0, insets], [b, 0, insets], far]);
    return to;
  };
  let to = seen({});
  aim(to);
  const after = (seconds, calm = false, halted = false, trail = null) => {
    let busy = false;
    for (let left = seconds; left > 1e-6; left -= 0.05) busy = strolls.step(Math.min(left, 0.05), 1, to.dist, calm, halted, trail);
    return busy;
  };
  const drawn = () => {
    const there = scene.children.filter((o) => o.visible);
    const ribbon = there.find((o) => o.isMesh);
    const { array = [] } = ribbon?.geometry.attributes.position || {};
    const line = Array.from({ length: array.length / 3 }, (_, i) => array.slice(i * 3, i * 3 + 3)).filter(([x, layer, y]) => (x || y) && !layer).map(([x, , y]) => [x, y]);
    const pixel = (2 * Math.tan((cam.fov * Math.PI) / 360)) / h;
    const boxes = there.filter((o) => o.isSprite).map((o) => {
      const [x, y] = pr(o.position.x, o.position.y, o.position.z);
      const [wide, high] = [o.scale.x / pixel, o.scale.y / pixel];
      return { name: o.name, x: x + (0.5 - o.center.x) * wide, y: y - (0.5 - o.center.y) * high, wide, high };
    });
    const names = Object.fromEntries(boxes.map(({ name, x, y, wide, high }) => [name, [x - wide / 2, y - high / 2, x + wide / 2, y + high / 2]]));
    return { line, head: line.length ? ribbon.material.uniforms.head.value : 0, names };
  };
  return { W, list, clear, pr, look, seen, strolls, take, after, drawn, stroll: strolls.pick, go: (i) => aim((to = seen(look(i)))) };
}
const landOf = (W, { line }) => line.map(([lon, lat]) => [(lon - 0.035) * Math.cos((51.65 * Math.PI) / 180) * 1000, (51.64 - lat) * 1000]);
/* a map unit is 111 m */
const metresOff = ([x, y], line) => Math.min(...line.slice(1).map((b, i) => beside(x, y, line[i], b))) * 111.2;

test("only the walk that is picked is drawn, on its own streets and paths, and it goes before the next one comes", async (t) => {
  for (const screen of SCREENS) {
    const { W, list, stroll, after, drawn, go } = await strolling(t, screen);
    after(1);
    assert.deepEqual(drawn(), { line: [], head: 0, names: {} }, "none before one is picked");
    for (const i of [0, 1, 2]) {
      const route = landOf(W, list[i]);
      go(i);
      stroll(i);
      after(TOLD);
      const { line, names } = drawn();
      assert.ok(line.length > 100);
      assert.ok(Math.max(...line.map((p) => metresOff(p, route))) < 10, `${list[i].name} is drawn off its route`);
      assert.ok(Math.max(...route.map((p) => metresOff(p, line))) < 10, `${list[i].name} is drawn without all of its route`);
      assert.deepEqual(names, {}, "and nothing else");
    }
    stroll(-1);
    after(0.4);
    assert.deepEqual(drawn(), { line: [], head: 0, names: {} }, "none once it is let go");
  }
});

test("a reader who is at the walks before their routes have come is taken to the first of them once they have", async (t) => {
  const { look, seen, take, stroll, after, drawn, go } = await strolling(t, SCREENS[0], true);
  const whole = seen({});
  stroll(0);
  after(1);
  assert.deepEqual(seen(look(0)), whole, "all of the forest until then");
  take();
  assert.ok(seen(look(0)).dist < whole.dist / 2.5, "the camera goes to the walk");
  go(0);
  after(1);
  assert.ok(drawn().line.length > 100, "and it is drawn");
});

// The painted London as the map hands it over, which writes down what it is told: `here` once its picture is.
const noLondon = (here = false) => ({ here, lively: false, told: [], load() {}, stand(at) { this.told.push(at ? `stands at ${Math.round(at.width)}` : "goes"); } });

// Trees that stand at these places on the land, as the map has them.
function wood(spots) {
  const attributes = { at: { count: spots.length, getX: (i) => spots[i][0], getZ: (i) => spots[i][1] } };
  return { userData: {}, geometry: { attributes, setAttribute: (name, value) => { attributes[name] = value; } }, material: { uniforms: {}, vertexShader: "" } };
}
// The story as the map tells it over this land, on one of these screens, for a reader who wants no movement.
let told;
async function telling(t, W, screen, calm = true, host = {}, london = noLondon()) {
  inPage(t);
  document.createElement = lettered;
  const { story } = await (told ||= engine("story/story.js"));
  const [w, h, insets] = screen;
  const box = { w, h };
  const seen = lens(screen);
  const groups = W.towns.map(() => new T.Group());
  const scene = new T.Scene().add(...groups);
  /* the landmarks are in the picture too, with room over them for a mouse, and so are the signs at the ends of the lines: with those it is seen from this much further off */
  const everything = [...W.towns.flatMap((town) => town.poly.map((p) => [p[0], 0, p[1]])), ...W.marks.map((m) => [m.stand[0], w < 800 ? m.H * 1.35 : 5.88 + m.H * 2.19, m.stand[1]])];
  seen.whole = (...a) => { const v = seen.fit(...a); return { ...v, dist: v.dist * 1.048 }; };
  const tale = story({
    W, london, groups, scene, host: { within: (_, work) => work(), insets: () => insets, onError(error) { throw error; }, ...host }, art: { texture: () => new T.Texture(), soon: () => Promise.resolve(), drop() {} }, framed: () => 8, standing: (m) => m.H, canvas: { style: {} }, cam: seen.cam, to: { dist: 400 }, size: () => box, phone: () => w < 800,
    calm: () => calm, night: { value: 0 }, changed() {}, dive: { on: false }, reframe: () => false, tilt: () => 0.99, fit: seen.whole,
    aim: (eye, v) => { seen.aim(v); if (eye !== seen.cam) eye.copy(seen.cam); }, everything: () => everything,
  });
  return { tale, scene, seen, everything, box };
}

for (const [who, calm] of [["wants no movement", true], ["has stopped it", false]]) test(`for a reader who ${who} all the trees along a walk have made way for it in its first frame`, async (t) => {
  const land = await forest();
  const list = handed();
  const walk = landOf(land, list[0]);
  /* each town has three lots of trees: those from far off and in between, and its own */
  const towns = land.towns.map((town) => {
    const [trees, far, fine] = [1, 2, 3].map(() => wood(walk.filter((p) => land.townOf(p) === town)));
    return { ...town, trees, far: { trees: far }, fine: { trees: fine } };
  });
  const { tale } = await telling(t, { ...land, towns }, SCREENS[0], calm);
  tale.walks(list);
  tale.stroll(0);
  assert.equal(tale.step(0.016, 1, 100, !calm), false, "nothing is still on its way, so there may be no other frame");
  const lots = towns.flatMap((town) => [town.trees, town.far.trees, town.fine.trees]).filter((lot) => lot.geometry.attributes.at.count);
  assert.ok(lots.length >= 3);
  for (const { geometry, material } of lots) {
    const { x: head, y: there } = material.uniforms.trod.value;
    assert.equal(there, 1);
    assert.ok([...geometry.attributes.path.array].every((d) => d + 1.5 <= head), "a tree still stands in the way of the line");
  }
});

/* The order in which the graphics card is given these: what is solid before what can be seen through, as three.js sorts them, and what comes later is painted over what was there, where nothing
   stands in front of it */
const inTurn = (meshes) => {
  const seen = (m) => ([m.material].flat().some((of) => of.transparent) ? 1 : 0);
  return [...meshes].sort((a, b) => seen(a) - seen(b) || a.renderOrder - b.renderOrder);
};
const hides = (m) => [m.material].flat().every((of) => of.depthTest && of.depthWrite);

test("a line on the land goes under the cows, the veteran trees and the train that the page tells of, and shines through what else stands in its way", async (t) => {
  const land = await forest();
  const { pasture } = await engine("scenery.js");
  const train = Object.assign(new T.Mesh(new T.BufferGeometry(), [new T.MeshBasicMaterial({ transparent: true })]), { name: "train" });
  const shadow = Object.assign(new T.Mesh(new T.BufferGeometry(), new T.MeshBasicMaterial({ transparent: true, depthWrite: false })), { renderOrder: 2 });
  const { tale, scene, seen } = await telling(t, land, SCREENS[0], true, { veterans: VETERANS });
  const [herd] = await herdsAt(collars("loughton", 12));
  const group = new T.Group();
  scene.add(group);
  pasture(herd, { art: { texture: () => new T.Texture() }, group, night: { value: 0 } });
  tale.ready({ fleet: Object.assign([], { meshes: [train, shadow] }) });
  tale.walks(handed());
  tale.veterans(ROUND);
  tale.stroll("veterans", { bare: true });
  const look = [LOOKS.trees, 0, SCREENS[0][2]];
  const to = {};
  tale.look({ mix: [look, look, 0], names: 0 });
  tale.aim(to);
  seen.aim(to);
  tale.step(0.016, 1, to.dist, true);
  const all = [];
  scene.traverse((o) => { if (o.isMesh) all.push(o); });
  const lines = all.filter((o) => o.material.uniforms?.dashed);
  assert.ok(lines.length >= 4 && lines.some((o) => !o.material.depthTest), "some of it is seen through what stands in front of it");
  const trees = all.filter((o) => o.geometry.attributes.at && o !== herd.mesh);
  assert.ok(trees.length >= VETERANS.length);
  const order = inTurn([...all, train, shadow]);
  const last = Math.max(...lines.map((o) => order.indexOf(o)));
  for (const [what, mesh] of [["the cows", herd.mesh], ["the train", train], ...trees.map((o) => ["a veteran tree", o])]) {
    assert.ok(order.indexOf(mesh) > last, `the line is painted over ${what}`);
    assert.ok(hides(mesh), `${what} still go behind what stands in front of them`);
  }
  for (const [what, mesh] of [["the cows' shadows", herd.shade], ["the train's shadow", shadow]]) assert.ok(order.indexOf(mesh) < Math.min(...lines.map((o) => order.indexOf(o))), `${what} lie on the ground, under the line`);
});

test("a walk that is drawn along and is stopped stays where it is and goes on from there, and one that is come to with the movement stopped, or by a reader who wants none, is all there at once", async (t) => {
  const { strolls, stroll, after, drawn, go } = await strolling(t, SCREENS[0], false, structuredClone(PAGE_WALKS));
  const { long } = strolls.route(0);
  go(0);
  stroll(0, { quick: 0.6 });
  after(1.5);
  after(3, false, true);
  const stands = drawn();
  assert.ok(stands.head > 0 && stands.head < long, "it is stopped half way");
  assert.equal(after(5, false, true), false, "it has come to rest");
  assert.deepEqual(drawn(), stands);
  after(TOLD);
  assert.equal(drawn().head, long);
  for (const [who, calm, halted] of [["stopped", false, true], ["wants none", true, false]]) {
    stroll(-1);
    after(1);
    stroll(0, { quick: 0.6 });
    assert.equal(after(0.05, calm, halted), false, who);
    assert.equal(drawn().head, long, `${who}: all of it is there`);
    after(4, calm, halted);
    assert.equal(drawn().head, long);
  }
});

/* what the page asks for as a walk goes by: when its first name is up, and how long after that the next */
const GOES_BY = { bare: true, from: 0.7, each: 0.5 };
/* the signs with the stops' names are painted once their letters are there, which are asked for as the walk begins, 0.05 s after it was picked */
const lettersCome = (after) => { after(0.05); return new Promise((done) => setTimeout(done)); };

test("one walk is gone from the map before the next sets out on it, and one that has gone by is there with all of its stops", async (t) => {
  const { list, strolls, stroll, after, drawn } = await strolling(t, SCREENS[0], false, structuredClone(PAGE_WALKS));
  for (const i of PAGE_WALKS.keys()) {
    stroll(i, GOES_BY);
    await lettersCome(after);
    after(5);
    const { head, names } = drawn();
    const stops = PAGE_WALKS[i].stops.map((_, n) => `stop ${n + 1}`);
    assert.deepEqual([head, Object.keys(names).filter((name) => name)], [strolls.route(i).long, stops], `${list[i].id}: its stops are on its line`);
    assert.deepEqual(strolls.names, [], "and no name stays up");
  }
  const inks = () => strolls.objects().filter((o) => o.isMesh && o.visible && o.material.uniforms.on.value > 0 && o.material.uniforms.share.value === 1).map(({ material: { uniforms: u } }) => ({ on: u.on.value, going: u.going.value, ink: u.ink.value.getHexString() }));
  const [from, to] = [PAGE_WALKS.length - 2, PAGE_WALKS.length - 1];
  stroll(from, GOES_BY);
  after(5);
  const [before] = inks();
  assert.deepEqual([before.on, before.going], [1, 0], "its head is no larger than it is");
  stroll(to, GOES_BY);
  let last = 1;
  for (let at = 0.05; at < 0.24; at += 0.05) {
    after(0.05);
    const now = inks();
    assert.deepEqual(now.map(({ ink }) => ink), [before.ink], "only the one that goes is there");
    assert.ok(now[0].on < last, "it goes");
    last = now[0].on;
  }
  after(0.1);
  assert.ok(inks().every(({ ink }) => ink !== before.ink), "it has gone");
  after(0.4);
  assert.deepEqual(inks().map(({ on }) => on), [1], "and the next is on its way");
  stroll(-1);
  after(0.5);
  assert.deepEqual(strolls.objects().filter((o) => o.visible && o.geometry?.attributes.position.count > 3), [], "nothing of it is left");
});

test("a walk's line is a quiet one: thin, with no steps on it, and without the shakes of whoever walked it, but never far off its route", async (t) => {
  const { W, strolls, stroll, after } = await strolling(t, SCREENS[0], false, structuredClone(PAGE_WALKS));
  const { steadied } = await engine("story/walk-lines.js");
  const shaken = Array.from({ length: 41 }, (_, i) => [i * 0.2, i % 2 ? 0.02 : -0.02]);
  assert.deepEqual(steadied(shaken), [shaken[0], shaken.at(-1)], "a few metres to each side are no way of its own");
  assert.deepEqual(steadied([[0, 0], [5, 0], [5, 5]]), [[0, 0], [5, 0], [5, 5]], "a corner is");
  for (const [i, walk] of PAGE_WALKS.entries()) {
    const [route, line] = [landOf(W, walk), strolls.route(i).runs.flat()];
    assert.ok(Math.max(...line.map((p) => metresOff(p, route))) < 8, walk.id);
    assert.ok(Math.max(...route.map((p) => metresOff(p, line))) < 12, `${walk.id}: all of the route is there`);
  }
  stroll(0, GOES_BY);
  after(2);
  const { fragmentShader: paint } = strolls.objects().find((o) => o.isMesh && o.visible).material;
  const [edge, ink] = [...paint.matchAll(/smoothstep\(([\d.]+)\+\.5,\1-\.5,off\)/g)].map(([, wide]) => Number(wide));
  assert.ok(edge <= 4 && ink <= 2.5, `${2 * edge} pixels wide with its edge, and ${2 * ink} of them its colour`);
});

/* What the page leaves clear of a phone, a small one, a laptop, a larger screen and a phone on its side at the walks */
const RAIL_SCREENS = [[390, 844, { left: 24, right: 24, top: 96, bottom: 340 }], [360, 640, { left: 24, right: 24, top: 96, bottom: 340 }], [320, 568, { left: 24, right: 24, top: 96, bottom: 363 }], [1280, 800, { left: 448, right: 24, top: 96, bottom: 66 }], [1440, 900, { left: 520, right: 24, top: 96, bottom: 66 }], [844, 390, { left: 380, right: 24, top: 96, bottom: 66 }]];
const RAIL_LOOK = { yaw: [-0.9, 0.3], pitch: 0.75, share: [0.94, 0.94] };
const ALL_WALKS = { box: [0.009, 51.6275, 0.062, 51.673], yaw: -0.3, pitch: 0.95, share: [0.96, 0.94] };

test("each walk that goes by fills the clear part of the screen, much nearer than all of them together, with its line and all of its stops in there", async () => {
  const [W, { laid }] = await Promise.all([forest(), engine("story/walk-lines.js")]);
  const routes = PAGE_WALKS.map((walk) => laid(W, walk));
  for (const screen of RAIL_SCREENS) {
    for (const [i, route] of routes.entries()) {
      const share = (seen) => {
        const at = route.runs.flat().map(([x, y]) => seen.pr(x, 0, y));
        const [l, t, r, b] = seen.clear;
        return { at, fills: Math.max(...[[0, r - l], [1, b - t]].map(([k, room]) => (Math.max(...at.map((p) => p[k])) - Math.min(...at.map((p) => p[k]))) / room)) };
      };
      const close = await viewOf({ ...RAIL_LOOK, walk: i }, 1, screen, 1, (id) => routes[id]);
      const { at, fills } = share(close);
      const { fills: before } = share(await viewOf(ALL_WALKS, 1, screen));
      const what = `${PAGE_WALKS[i].id} at ${screen.slice(0, 2)}`;
      /* on the smallest phone the pins take much of what little is clear */
      assert.ok(fills > (screen[1] < 600 ? 0.4 : 0.55), `${what} fills only ${fills.toFixed(2)}`);
      assert.ok(fills > before * 1.35, `${what}: ${fills.toFixed(2)}, and ${before.toFixed(2)} with all of them in view`);
      const [l, t, r, b] = close.clear.map((v, k) => v + (k < 2 ? -8 : 8));
      const inside = ([x, y], who) => assert.ok(x >= l && x <= r && y >= t && y <= b, `${what}: ${who} at ${Math.round(x)}, ${Math.round(y)} is not in ${[l, t, r, b]}`);
      for (const p of at) inside(p, "its line");
      assert.equal(route.stops.length, PAGE_WALKS[i].stops.length);
      const raised = close.view.aim({}, [[{ ...RAIL_LOOK, walk: i }, 1, screen[2]], [{ ...RAIL_LOOK, walk: i }, 1, screen[2]], 0]).raised;
      for (const [n, { at: place, m }] of route.stops.entries()) {
        const [x, y] = close.pr(place[0], 0, place[1]);
        /* the pin, or the building with the pin on its roof */
        const px = (raised.find((o) => o.m === m)?.px || 0) * Math.cos(RAIL_LOOK.pitch);
        for (const p of [[x - 12, y - px - 28], [x + 12, y - px - 28], [x, y]]) if (m?.k !== "station") inside(p, `stop ${n + 1}`);
        /* over a phone's map the buttons are 52 pixels down, and the name over the pin takes 80 from its point */
        if (screen[0] < 640 && m?.k !== "station") assert.ok(y - px - 80 >= 52, `${what}: the name of stop ${n + 1} would be under the buttons, ${Math.round(y - px - 80)}`);
      }
      const known = { "save-the-forest": ["lopping-hall", "church-loughton"], "turpins-trail": ["pub-kings-oak"], "royal-hunting-forest": ["station-chingford", "pub-royal-forest", "hunting-lodge"],
        "loughton-pub-trail": ["station-loughton", "pub-victoria-tavern", "pub-gardeners-arms", "pub-the-foresters-arms", "restaurant-robin-hood", "pub-hollybush-loughton"] };
      assert.deepEqual(raised.map(({ m }) => m.id), screen[1] < 600 && screen[0] < 600 ? [] : known[PAGE_WALKS[i].id], "the buildings that it stops at, where there is room for them");
      if (screen[1] > 600) for (const { m, px, wide } of raised) assert.ok(px * wide > (screen[1] < 700 ? 24 : 34), `${m.id} is large enough to be known at ${screen.slice(0, 2)}: ${px} by ${px * wide}`);
    }
  }
});

test("from one walk to the next the camera goes straight, and never further off than the further of the two", async () => {
  const [W, { laid }] = await Promise.all([forest(), engine("story/walk-lines.js")]);
  const routes = PAGE_WALKS.map((walk) => laid(W, walk));
  const looks = [0, 1, PAGE_WALKS.findIndex(({ id }) => id === "royal-hunting-forest"), PAGE_WALKS.findIndex(({ id }) => id === "loughton-pub-trail")].map((walk) => ({ ...RAIL_LOOK, walk }));
  const walk = (id) => routes[id] || null;
  for (const screen of RAIL_SCREENS) {
    const { view } = await viewOf(looks[0], 1, screen, 1, walk);
    for (const [i, to] of [...looks.slice(1), LOOKS.trees].entries()) {
      const way = Array.from({ length: 21 }, (_, n) => { const v = {}; view.aim(v, [[looks[i], 1, screen[2]], [to, 1, screen[2]], n / 20]); return v; });
      const most = Math.max(way[0].dist, way.at(-1).dist);
      for (const { dist } of way) assert.ok(dist <= most + 1e-6, `${dist} on the way from walk ${i} at ${screen.slice(0, 2)}, with ${most} at its ends`);
    }
  }
});

test("a walk that goes by is drawn from stop to stop: as it comes to each the pin comes up with the stop's name over it, one name at a time, and the map stands still under them", async (t) => {
  for (const screen of [SCREENS[2], SCREENS[3]]) {
    const { W, strolls, stroll, after, drawn, clear, go } = await strolling(t, screen, false, structuredClone(PAGE_WALKS));
    const room = [clear[0], clear[2]];
    for (const [i, { id, stops }] of PAGE_WALKS.entries()) {
      go(i);
      stroll(-1);
      after(1);
      const each = stops.filter(([, , name]) => name).length > 3 ? 0.5 : 0.55;
      stroll(i, { bare: true, from: 0.7, each, room });
      await lettersCome(after);
      const [came, pins, heads] = [[], [], []];
      for (let at = 0.1; at < 4.5; at += 0.05) {
        after(0.05);
        const { names, head } = drawn();
        heads.push(head);
        for (const pin of Object.keys(names).filter((name) => name)) if (!pins.some(({ name }) => name === pin)) pins.push({ name: pin, at, head });
        const up = strolls.names;
        assert.ok(up.length < 2, `${id}: ${up.map(({ name }) => name)} at once`);
        const [one] = up;
        if (!one) continue;
        const last = came.at(-1);
        if (last?.name !== one.name) came.push({ name: one.name, at, till: at });
        else last.till = at;
        const [l, top, r, foot] = one.box;
        assert.ok(l >= room[0] - 1 && r <= room[1] + 1, `${id}: ${one.name} goes from ${l} to ${r}`);
        const n = stops.findIndex(([, , name]) => name === one.name) + 1;
        const pin = names[`stop ${n}`];
        assert.ok(foot <= pin[1] + 8 && top < foot, `${one.name} is over its own pin`);
      }
      assert.deepEqual(came.map(({ name }) => name), stops.flatMap(([, , name]) => name || []), "in the order of the walk");
      came.forEach(({ name, at, till }, n) => {
        assert.ok(Math.abs(at - 0.7 - n * each) < 0.11, `${name} comes up at ${at}`);
        assert.ok(till - at >= 0.3, `${name} is there for only ${till - at} s`);
      });
      assert.deepEqual(pins.map(({ name }) => name), stops.map((_, n) => `stop ${n + 1}`));
      const route = strolls.route(i);
      for (const [n, { head }] of pins.entries()) assert.ok(Math.abs(head - route.stops[n].along) < 0.12 * route.long, `${id}: the line has just come to stop ${n + 1}`);
      assert.ok(heads.every((head, n) => !n || head >= heads[n - 1]), "it never goes back");
      assert.equal(heads.at(-1), route.long);
      for (const { n, at } of strolls.stops) {
        const [x, y] = landOf(W, { line: [stops[n - 1]] })[0];
        assert.ok(Math.hypot(at.x - x, at.z - y) < 0.01, `stop ${n} is on its place`);
      }
    }
  }
});

test("the stop that a walk has come to has a larger pin, and pressed again the walk goes by once more", async (t) => {
  const { strolls, stroll, after, drawn, go } = await strolling(t, SCREENS[2], false, structuredClone(PAGE_WALKS));
  const wide = (n) => { const [l, , r] = drawn().names[`stop ${n}`]; return r - l; };
  go(2);
  stroll(2, GOES_BY);
  await lettersCome(after);
  after(1.5);
  assert.ok(wide(3) > 1.4 * wide(2), "the third is the one");
  after(4);
  assert.ok(Math.abs(wide(3) - wide(2)) < 0.01, "and then they are alike");
  stroll(2, { ...GOES_BY, again: true });
  await lettersCome(after);
  after(0.35);
  assert.deepEqual(Object.keys(drawn().names).filter((name) => name), ["stop 1"], "it has set out once more");
  after(0.45);
  assert.deepEqual(strolls.names.map(({ name }) => name), [PAGE_WALKS[2].stops[1][2]]);
});

test("a walk that goes by stands with its name while the reader has stopped it, and goes on from there; one that is come to with the movement stopped, or by a reader who wants none, is all there at once with the names that have room", async (t) => {
  const { strolls, stroll, after, drawn, go, clear } = await strolling(t, SCREENS[2], false, structuredClone(PAGE_WALKS));
  const now = () => ({ head: drawn().head, names: strolls.names });
  go(2);
  stroll(2, GOES_BY);
  await lettersCome(after);
  after(1.45);
  const stands = now();
  assert.equal(stands.names.length, 1);
  after(2, false, true);
  assert.deepEqual(now(), stands);
  assert.equal(after(1, false, true), false, "it has come to rest");
  after(0.5);
  assert.ok(now().head > stands.head);
  assert.notDeepEqual(now().names.map(({ name }) => name), stands.names.map(({ name }) => name));
  for (const [who, calm, halted] of [["stopped", false, true], ["wants none", true, false]])
    for (const [i, { id, stops }] of PAGE_WALKS.entries()) {
      stroll(-1);
      after(1);
      go(i);
      stroll(i, { ...GOES_BY, room: [clear[0], clear[2]] });
      await lettersCome(() => after(0.05, calm, halted));
      after(0.15, calm, halted);
      const { head, names } = now();
      assert.equal(head, strolls.route(i).long, `${id}, ${who}: all of the line`);
      assert.equal(strolls.stops.length, stops.length, "and all of the pins");
      assert.ok(names.length >= 2, `${id}, ${who}: ${names.map(({ name }) => name)}`);
      const pins = Object.values(Object.fromEntries(Object.entries(drawn().names).filter(([name]) => name)));
      for (const [n, { name, box }] of names.entries()) {
        assert.ok(names.slice(0, n).every(({ box: b }) => box[0] >= b[2] || box[2] <= b[0] || box[1] >= b[3] || box[3] <= b[1]), `${name} lies over another`);
        assert.ok(box[0] >= clear[0] - 1 && box[2] <= clear[2] + 1, `${name} is cut off`);
      }
      assert.ok(pins.length === stops.length);
      assert.equal(after(0.5, calm, halted), false, "and it is at rest");
    }
});

test("a stop's pin is the app's own", async () => {
  const { drawPin, HEAD, LOOKS } = await engine("story/stop-pins.js");
  const source = fs.readFileSync(path.join(ROOT, "js/renderer.js"), "utf8");
  const [app] = /^function drawWalkPin\([\s\S]*?^}$/m.exec(source);
  const record = (draw) => {
    const all = [];
    draw(new Proxy({}, { get: (_, name) => (...args) => all.push([name, ...args.map((v) => (typeof v === "number" ? Number(v.toFixed(6)) : v))]), set: (_, name, value) => all.push([name, value]) > 0 }));
    return all;
  };
  const colours = (name) => [...source.matchAll(new RegExp(`${name}: "([^"]+)"`, "g"))].map(([, colour]) => colour);
  const [todo, rim, ink] = ["walkStopTodo", "walkStopRim", "walkStopInk"].map(colours);
  /* how large the pins of a walk's stops are there */
  const [, radius, letters] = /chosen \? 17 [^:]*: (\d+)\) \* dpr[\s\S]*?chosen \? 16 : (\d+)\) \* dpr/.exec(source).map(Number);
  assert.equal(HEAD, radius);
  for (const dusk of [0, 1]) {
    const MP = { walkStopTodo: todo[dusk], walkStopRim: rim[dusk], walkStopInk: ink[dusk] };
    const theirs = record((g) => new Function("MP", `${app} return drawWalkPin;`)(MP)(g, { x: 15, y: 31 }, radius, false, 1, letters, "4"));
    assert.deepEqual(record((g) => drawPin(g, [15, 31], 4, LOOKS[dusk])), theirs);
  }
});

test("a walk goes over the narrow gap between two towns to a place that lies in it, and one that leaves the land ends at its edge", async () => {
  const [W, { laid }, { distLine }] = await Promise.all([forest(), engine("story/walk-lines.js"), engine("util.js")]);
  const walk = (id) => handed().find(({ name }) => name === real.find((o) => o.id === id).title);
  const end = (id) => laid(W, walk(id)).runs.at(-1).at(-1);
  /* both go to Connaught Water */
  for (const id of ["royal-hunting-forest", "lodge-and-connaught-water"]) {
    const [[x, y], [a, b]] = [end(id), landOf(W, walk(id)).at(-1)];
    assert.ok(Math.hypot(x - a, y - b) < 0.1, id);
  }
  /* two that go on for kilometres beyond the last town */
  for (const id of ["essex-way-epping-start", "london-loop-section-19"]) {
    const [x, y] = end(id);
    assert.ok(W.townOf([x, y]) || Math.min(...W.towns.map((town) => distLine(x, y, town.poly, true))) < 0.2, `${id} hangs in the air at its end`);
  }
});

test("only the trees along the walk that is there make way for it", async (t) => {
  const { W, list, strolls, stroll, after, go } = await strolling(t, SCREENS[0]);
  const { dress, makeWay } = await engine("story/story.js");
  const [turpin, pubs] = [0, 2].map((i) => landOf(W, list[i]));
  const spots = [turpin[turpin.length >> 1], [turpin[0][0] - 8, turpin[0][1] - 8], pubs[pubs.length >> 1]];
  const mesh = wood(spots);
  dress(mesh, true, { value: null });
  const parting = () => [...mesh.geometry.attributes.path.array].map((d) => d < 1000);
  for (const [i, way] of [[0, [true, false, false]], [2, [false, false, true]]]) {
    go(i);
    stroll(i);
    after(1);
    makeWay(mesh, strolls.by);
    assert.deepEqual(parting(), way);
  }
});

test("each walk has a colour that its number can be read in, none like the green land, and the three that lead are easily told apart", async (t) => {
  const { list, strolls } = await strolling(t, SCREENS[0]);
  assert.ok(list.filter((_, i) => strolls.route(i)).length >= 20, "most walks with a route are on the land");
  assert.equal(strolls.route(list.length - 1), null, "and one that is nowhere near it has no line");
  const light = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const linear = (colour) => new T.Color(colour).toArray();
  const paper = light(linear("#fffdf7"));
  for (const { colour } of list) {
    assert.match(colour, /^#[0-9a-f]{6}$/);
    assert.ok((paper + 0.05) / (light(linear(colour)) + 0.05) >= 4.5, `${colour} is too pale for a number on a pin`);
    const { h, s } = new T.Color(colour).getHSL({}, T.SRGBColorSpace);
    assert.ok(s > 0.4 && (h < 0.17 || h > 0.5), `${colour} is a green`);
  }
  const lead = list.slice(0, 3).map(({ colour }) => new T.Color(colour).getHSL({}, T.SRGBColorSpace).h * 360);
  for (const [a, b] of [[0, 1], [1, 2], [2, 0]]) assert.ok(Math.abs(((lead[a] - lead[b] + 540) % 360) - 180) > 35, `${lead}`);
});

// What the page hands over for a kind of place, or for a group of them (`pointsFor`, assets/home/story.js): how many there are in each cell of its grid, at a spot in it that looks scattered.
const { bounds, cols, cellLon, cellLat, groups: GROUPS, cells: CELLS } = JSON.parse(fs.readFileSync(path.join(ROOT, "assets/home/story/grid.json"), "utf8"));
function onThePage(key) {
  const several = { eat: ["pubs", "restaurants", "cafes"], wild: ["trees", "ponds_streams"] }[key];
  if (several) return several.flatMap(onThePage);
  const [found, icons] = [{}, {}];
  for (const [name, list] of Object.entries(CELLS))
    for (let i = 0, at = 0; (name === key || GROUPS[name] === key) && i < list.length; i += 2) {
      at += list[i];
      found[at] = (found[at] || 0) + list[i + 1];
      if (!icons[at] || list[i + 1] > icons[at][1]) icons[at] = [`${name}.png`, list[i + 1]];
    }
  return Object.entries(found).map(([at, n]) => {
    const v = Math.abs(Math.sin(at * 12.9898) * 43758.5) % 1;
    return [bounds.west + ((at % cols) + 0.2 + v * 0.6) * cellLon, bounds.south + (Math.floor(at / cols) + 0.2 + ((v * 7) % 1) * 0.6) * cellLat, n, icons[at][0]];
  });
}
// What the page lights at nature, food and history, and for each tile of the filters, with what the card leaves clear there on each of these screens, and how all of the forest is seen.
const WIDE = [{ left: 476, right: 10, top: 16, bottom: 10 }, { left: 629, right: 10, top: 16, bottom: 10 }];
const LIT = [
  [["wild", "eat", "history"], [[390, 664, { left: 0, right: 0, top: 46, bottom: 295 }], [390, 844, { left: 0, right: 0, top: 46, bottom: 295 }], [1404, 749, WIDE[0]], [1710, 980, WIDE[1]]]],
  [["nature", "food", "transport", "history", "locations", "stories"], [[390, 664, { left: 0, right: 0, top: 8, bottom: 395 }], [390, 844, { left: 0, right: 0, top: 8, bottom: 395 }], [1404, 749, WIDE[0]], [1710, 980, WIDE[1]]]],
];
const FAR = (w) => (w < 800 ? {} : { yaw: -0.62, pitch: 0.7, share: [0.98, 0.88, -0.02] });

test("no sign lies over the icon or the number of another at nature, food, history or the filters, and together they count every place on the land", async (t) => {
  const W = await forest();
  const { xy } = await engine("util.js");
  for (const [keys, screens] of LIT) for (const screen of screens) {
    const [w, h, insets] = screen;
    const { tale, scene, seen, everything } = await telling(t, W, screen);
    tale.ready({ fleet: [] });
    const here = [FAR(w), 0, insets];
    /* the page is still at the train, near to the ground, as it asks for them, and goes on to the stop from there */
    const train = [{ rail: "main", between: ["Leytonstone", "Woodford"], pitch: 0.5, dist: 46 }, 0, insets];
    for (const key of keys) {
      const what = `${key} at ${w}x${h}`;
      const points = onThePage(key);
      tale.look({ mix: [train, train, 0], names: 0 });
      tale.light(key, points);
      tale.step(1, 1, 400);
      for (const look of [[train, here, 0.12], [here, train, 0.05]]) {
        tale.look({ mix: look, names: 0 });
        for (let i = 0; i < 2; i++) { tale.step(1, 1, 400); await new Promise(setImmediate); }
      }
      seen.aim(seen.whole(everything, here[0].yaw ?? -0.3, here[0].pitch ?? 0.99, here[0].share ?? [0.98, 0.97]));
      const signs = [];
      scene.updateMatrixWorld();
      scene.traverse((o) => {
        if (!o.isSprite || !o.visible) return;
        const [x, y] = seen.pr(o.position.x, o.position.y, o.position.z);
        const { width, height, said } = o.material.map.image;
        const s = (o.scale.y / ((2 * Math.tan((12 * Math.PI) / 180)) / h)) / height;
        const [l, top] = [x - o.center.x * width * s, y - (1 - o.center.y) * height * s];
        const part = (a, b, c, d) => [l + a * s, top + b * s, l + c * s, top + d * s];
        /* its card, its pointer, and what it says: the icon and the number (`card`, signs.js) */
        signs.push({ said, card: part(8, 6, width - 8, 74), pointer: part(width / 2 - 14, 74, width / 2 + 14, 94), says: part(18, 12, width - 20, 68) });
      });
      const over = (a, b) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];
      for (const a of signs) {
        assert.ok(a.card[0] >= 0 && a.card[1] >= 0 && a.card[2] <= w && a.card[3] <= h - insets.bottom, `${what}: ${a.said} is cut off, ${a.card.map(Math.round)}`);
        for (const b of signs) if (a !== b) assert.ok(!over(a.card, b.says) && !over(a.pointer, b.says), `${what}: ${a.said} lies over ${b.said}`);
      }
      const land = points.filter(([lon, lat]) => W.townOf(xy(lon, lat))).reduce((sum, [, , n]) => sum + n, 0);
      const thousands = signs.filter(({ said }) => said.endsWith("k")).length;
      const count = signs.reduce((sum, { said }) => sum + (said.endsWith("k") ? parseInt(said, 10) * 1000 : Number(said.replace(/,/g, ""))), 0);
      assert.ok(Math.abs(count - land) <= 500 * thousands, `${what}: they count ${count} of ${land}`);
      assert.ok(signs.length >= 6 && signs.length <= (w < 800 ? 18 : 30), `${what}: ${signs.length} signs`);
      if (process.env.SHOW) console.log(what, "| dist", Math.round(seen.cam.position.length()), "|", signs.length, "signs:", signs.map(({ said }) => said).join(" "));
    }
  }
});

test("a sign with no room near it is counted on the nearest of its kind, and the only one of a kind is left out rather than laid over another", async () => {
  const { gather, spaced } = await engine("story/signs.js");
  const lie = (...kinds) => spaced(kinds.map((points) => gather(points, 5, 9)), { on: (x) => [x, 60], under: () => null, room: [0, 0, 500, 100] }, 40).map(({ x, n, icon }) => [Math.round(x), n, icon]);
  const trees = [[100, 0, 50, "tree"], [300, 0, 40, "tree"]];
  assert.deepEqual(lie([...trees, [310, 0, 10, "tree"]]), [[100, 50, "tree"], [302, 50, "tree"]]);
  assert.deepEqual(lie(trees, [[100, 0, 1, "pond"]]), [[100, 50, "tree"], [300, 40, "tree"]]);
  assert.deepEqual(lie(trees, [[100, 0, 1, "pond"], [200, 0, 2, "pond"]]).at(-1), [167, 3, "pond"]);
});

test("the signs of a stop come up once, and stay while the camera is on its way there from the opening and as the page leans over to the next stop", async (t) => {
  const W = await forest();
  const [phone, , desktop] = LIT[0][1];
  /* the opening: on a phone just as the still picture has the forest, and on a desktop beside its wider words */
  for (const [screen, opening, from] of [[phone, [{ share: [0.51, 0.72, 0] }, 0, { left: 0, right: 0, top: 240, bottom: 70 }], 0], [desktop, [FAR(1404), 0, { left: 640, right: 10, top: 16, bottom: 10 }], 0.12]]) {
    const { tale, scene, box } = await telling(t, W, screen, false);
    tale.ready({ fleet: [] });
    const here = [FAR(screen[0]), 0, screen[2]];
    const next = [{ rail: "main", between: ["Leytonstone", "Woodford"], pitch: 0.5, dist: 46 }, 0, screen[2]];
    const up = () => { const found = []; scene.traverse((o) => { if (o.isSprite) found.push(o); }); return found; };
    const go = async (...mix) => { if (mix.length) tale.look({ mix, names: 0 }); tale.step(0.05, 1, 400); await new Promise(setImmediate); };
    await go(opening, here, 0.05);
    tale.light("wild", onThePage("wild"));
    /* the forest may be drawn once more before the page has said where it goes */
    await go();
    await go(opening, here, from);
    /* one after another */
    for (let i = 0; i < 20; i++) await go();
    const signs = up();
    assert.ok(signs.length > 10, `${signs.length} signs at ${screen[0]}px`);
    const stay = (what) => assert.ok(up().length === signs.length && up().every((o, i) => o === signs[i]), `at ${screen[0]}px other signs have come up ${what}`);
    for (let far = from; far <= 1; far += 0.05) { await go(opening, here, far); stay(`${Math.round(far * 100)}% of the way there`); }
    for (const lean of [0, 0.06, 0.119]) { await go(here, next, lean); stay("as the page leans over"); }
    /* on a screen half as wide they would lie over one another, also before the page has said anything of it */
    box.w /= 2;
    for (let i = 0; i < 10; i++) await go();
    assert.ok(up().length < signs.length && !up().some((o) => signs.includes(o)), `${up().length} signs of ${signs.length} at half of ${screen[0]}px`);
    tale.light(null, []);
    for (let i = 0; i < 10; i++) await go();
    assert.equal(up().length, 0, "and they go together");
  }
});

test("a place is in the town whose outline goes round it, also right at a corner of that, and in none beside the land", async () => {
  const W = await forest();
  const places = W.towns.flatMap(({ poly }) => poly.flatMap(([x, y]) => [[0, 0], [1e-6, 0], [-1e-6, 0], [0, 1e-6], [0, -1e-6], [1, 0.5]].map(([a, b]) => [x + a, y + b])));
  for (let x = -66; x < 70; x += 1.3) for (let y = -90; y < 95; y += 1.7) places.push([x, y]);
  let [inside, other] = [0, 0];
  for (const p of places) {
    const town = W.towns.find(({ poly }) => within(...p, poly));
    inside += town ? 1 : 0;
    other += W.townOf(p) === town ? 0 : 1;
  }
  assert.ok(inside > 5000 && inside < places.length - 3000, `${inside} of ${places.length} places are on the land`);
  assert.equal(other, 0, `${other} of ${places.length} places are in another town`);
});

// The looks the page asks for, one of each kind.
const LOOKS = {
  train: { rail: "main", between: ["Leytonstone", "Woodford"], pitch: 0.5, dist: 46, london: 0.25 },
  woodford: { box: [0.0165, 51.601, 0.037, 51.617], yaw: -0.35, pitch: 0.55, train: ["main", "Woodford"] },
  statue: { mark: "churchill", yaw: -0.35, pitch: 0.6, scale: 70, train: ["main", "Woodford"] },
  church: { mark: "church-all-saints", yaw: -0.35, pitch: 0.6, scale: 70, train: ["main", "Woodford"] },
  town: { towns: ["loughton"], yaw: -0.2, pitch: 0.62, share: [1.6, 1.45], train: ["main", "Loughton"] },
  trees: { veterans: true, lit: 0, yaw: -0.9, pitch: 0.75, share: [0.9, 0.84] },
  halt: { found: "all", yaw: -0.2, pitch: 0.65, share: [0.94, 0.94], train: ["main", "Loughton"] },
  tag: { tagged: true, yaw: -0.45, pitch: 0.26, tall: 0.6, train: ["main", "Loughton"] },
  cows: { herd: true, yaw: -0.25, pitch: 0.5, dist: 30 },
  walks: { walk: 0, yaw: -0.3, pitch: 0.95, share: [0.82, 0.8] },
  news: {},
};

// The view of one of those looks on a screen, `k` of the way through it. `arrived`: how much of the town's own streets and trees there is.
// The veteran trees as the page hands them over, from its own list of them, and the walk round them as the forest has it.
const VETERANS = [...fs.readFileSync(path.join(ROOT, "index.html"), "utf8").matchAll(/<li data-tag="(\d+)" data-at="([^"]+)" data-kind="(\w+)"/g)].map(([, tag, at, kind]) => ({ tag, at: at.split(",").map(Number), kind }));
const ROUND = { ...JSON.parse(fs.readFileSync(path.join(ROOT, "assets/home/story/veteran-walk.json"), "utf8")), colour: "#6a4220" };
/* tagged trees round Loughton, for the look that lights them up together, which no page asks for now: the one that is looked up is the first */
const FINDS = [[0.05441, 51.65324], [0.03038, 51.64684], [0.03111, 51.63461], [0.05933, 51.65742], [0.05247, 51.65955], [0.04561, 51.65243], [0.04192, 51.65753], [0.0375, 51.63509]];
/* the line of the walk round them, as the forest has it once the page has handed it over */
async function roundLine() {
  const [W, { laid }, { AMONG }] = await Promise.all([forest(), engine("story/walk-lines.js"), engine("story/hunt.js")]);
  const line = laid(W, ROUND);
  return (id) => (id === AMONG ? line : null);
}
async function viewOf(look, k, screen, arrived = 1, walk = () => null, calm = () => false) {
  const [W, { stops }] = await Promise.all([forest(), engine("story/stops.js")]);
  const [w, h, insets] = screen;
  const seen = lens(screen);
  const view = stops({ W, size: () => ({ w, h }), phone: () => w < 800, tilt: () => 0.9, cam: seen.cam, fit: seen.fit, insets: () => insets, within: (_, work) => work(), everything: () => [], arrived: () => arrived, walk, calm, veterans: VETERANS, finds: FINDS });
  const to = {};
  view.aim(to, [[look, k, insets], [look, k, insets], 0]);
  seen.aim(to);
  return { W, to, view, ...seen };
}
test("the walk to Woodford's landmarks is on the land while the camera goes from one to the other, and goes as the camera sets off with the train", async () => {
  const W = await forest();
  const { stops } = await engine("story/stops.js");
  const insets = { left: 0, right: 0, top: 60, bottom: 420 };
  const seen = lens([390, 844, insets]);
  const view = stops({ W, size: () => ({ w: 390, h: 844 }), phone: () => true, tilt: () => 0.9, cam: seen.cam, fit: seen.fit, insets: () => insets, within: (_, work) => work(), everything: () => [], arrived: () => 1, walk: () => null, traced: (k) => ({ id: "sights", head: k }), veterans: VETERANS });
  const head = (a, b, t) => view.aim({}, [[a, 0, insets], [b, 0, insets], t]).trail?.head ?? null;
  const [town, statue, church] = [{ ...LOOKS.woodford, trace: 0.5 }, { ...LOOKS.statue, trace: 1 }, { ...LOOKS.church, trace: 2 }];
  assert.deepEqual([head(town, town, 0), head(town, statue, 0.5), head(statue, { ...town, trace: 1.4 }, 0.5), head(church, church, 0)], [0.5, 1, 1.4, 2]);
  const ride = { ride: [LOOKS.woodford, LOOKS.town], rail: "main", between: ["Woodford", "Loughton"], yaw: [-0.35, -0.2], pitch: 0.5, dist: 46 };
  for (const from of [town, church]) assert.equal(head(from, ride, 0.2), null, "it is gone before the train leaves");
  assert.equal(head(LOOKS.woodford, LOOKS.woodford, 0), null);
});

// What of the painted London nothing can be seen through, in its own widths from the middle of its foot: St Paul's with the bridge before it, its dome, and the
// Shard and the Gherkin with their bushes, as [left, right, foot, top].
const SOLID = [[-0.19, 0.13, 0.03, 0.43], [-0.11, 0.05, 0.4, 0.54], [0.1, 0.4, 0.03, 0.42]];
// The followed train as it is drawn at `d` along its line: of each of its three carriages that is there at all, the corners of its box on the ground and on its roof.
async function carsOf(W) {
  const [{ thereOf, toLondon }, { CAR }] = await Promise.all([engine("ends.js"), engine("constants.js")]);
  toLondon(W);
  const main = W.routes.find((r) => r.n === "main");
  const size = CAR.K * 0.56;
  const on = (d) => {
    const [p, a, b] = [0, -0.35, 0.35].map((v) => W.where(main, d + v));
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    /* it keeps to the left of the two tracks as it goes north */
    return [p[0] - ((b[1] - a[1]) / l) * CAR.lane * 0.56, p[1] + ((b[0] - a[0]) / l) * CAR.lane * 0.56];
  };
  return (d) => [1, 0, -1].flatMap((k) => {
    const mid = d + k * CAR.S * 0.56;
    if (thereOf(W, main, mid, CAR.L * size) < 0.08 || mid > main.len + 0.4) return [];
    const [a, b] = [on(mid + CAR.L * size * 0.34), on(mid - CAR.L * size * 0.34)];
    const l = Math.hypot(a[0] - b[0], a[1] - b[1]);
    const [u, v] = [(a[0] - b[0]) / l, (a[1] - b[1]) / l];
    const [long, wide] = [(CAR.L * size) / 2, (CAR.W * size) / 2];
    return [[-1, -1], [-1, 1], [1, -1], [1, 1], [0, -1], [0, 1]].flatMap(([i, j]) => [0.12, 0.12 + CAR.H * size].map((y) => [(a[0] + b[0]) / 2 + u * long * i - v * wide * j, y, (a[1] + b[1]) / 2 + v * long * i + u * wide * j]));
  });
}
test("the train is hidden behind London at the south end of the land, comes out over it carriage after carriage in a second or two, and only then London goes and the camera rides on with the train to Woodford in one move", async () => {
  for (const screen of [...SCREENS, [390, 664, { left: 0, right: 0, top: 60, bottom: 400 }], [390, 844, { left: 0, right: 0, top: 60, bottom: 400 }], [360, 640, { left: 0, right: 0, top: 60, bottom: 385 }]]) {
    const [w, h, insets] = screen;
    const what = `${w}x${h}, ${h - insets.top - insets.bottom} clear`;
    const { W, view, pr, to, aim } = await viewOf(LOOKS.train, 0, screen);
    const carriages = await carsOf(W);
    const told = (k) => { const eye = {}; const { london, riding } = view.aim(eye, [[LOOKS.train, k, insets], [LOOKS.train, k, insets], 0]); return { eye, london, riding }; };
    const clear = (x, y) => x >= insets.left && x <= w - insets.right && y >= insets.top && y <= h - insets.bottom;
    const first = told(0);
    assert.ok(first.london.on, `${what}: London is there as the stop begins`);
    const { base, width } = first.london.at;
    const [x, y] = pr(base[0], 0, base[1]);
    const box = [x - 0.55 * width, y - 0.92 * width, x + 0.55 * width, y];
    assert.ok(clear(box[0], box[1]) && clear(box[2], box[3]), `${what}: London is cut off, ${box.map(Math.round)}`);
    assert.ok(width >= Math.min(300, 0.6 * (h - insets.top - insets.bottom), 0.48 * (w - insets.left - insets.right), 0.43 * h), `${what}: only ${Math.round(width)}px wide`);
    /* the end of the line and the edge of the land there are behind it */
    const inLondon = ([a, b]) => [(a - x) / width, (y - b) / width];
    const [end] = (await engine("ends.js")).toLondon(W);
    const edge = inLondon(pr(end[0], 0, end[1]));
    assert.ok(Math.abs(edge[0]) < 0.2 && edge[1] > 0.1 && edge[1] < 0.35, `${what}: the line ends at ${edge}`);
    const hidden = ([a, b]) => SOLID.some(([l, r, foot, top]) => a > l && a < r && b > foot && b < top);
    const seen = (k) => carriages(told(k).riding.d).map((p) => inLondon(pr(...p))).filter((p) => !hidden(p));
    assert.deepEqual(seen(0), [], `${what}: some of the train is to be seen before it comes out`);
    /* from then on: what is seen is over London and never beside or below it, the train goes one way, and the camera makes no jump */
    let [last, move, out, gone, sets] = [first, 0, null, null, null];
    for (let k = 0.005; k <= 1.0001; k += 0.005) {
      const now = told(Math.min(1, k));
      if (now.london.on) {
        const parts = seen(k);
        if (parts.length) out ??= k;
        for (const [a, b] of parts) assert.ok(b > 0.4 && a > -0.3 && (a < 0.13 || b > 0.65), `${what}: at ${k.toFixed(3)} some of the train is seen at ${a.toFixed(2)}, ${b.toFixed(2)} of London`);
        for (const p of carriages(now.riding.d)) if (!hidden(inLondon(pr(...p)))) assert.ok(clear(...pr(...p)), `${what}: at ${k.toFixed(3)} the train is cut off`);
      } else if (gone === null) {
        gone = k;
        assert.ok(carriages(now.riding.d).every((p) => { const [a, b] = inLondon(pr(...p)); return b > 0.62 || Math.abs(a + 0.03) > 0.25; }), `${what}: London goes with some of the train still behind it`);
      }
      const step = Math.hypot(now.eye.x - last.eye.x, now.eye.z - last.eye.z);
      if (step > 1e-6) sets ??= k;
      assert.ok(now.riding.d < last.riding.d, `${what}: the train stands or goes back at ${k.toFixed(3)}`);
      assert.ok(Math.abs(step - move) < 0.1 && Math.abs(Math.log(now.eye.dist / last.eye.dist)) < 0.03, `${what}: a jerk at ${k.toFixed(3)}, from ${move.toFixed(2)} to ${step.toFixed(2)}`);
      const pace = [last, now].map((v) => v.riding.d);
      assert.ok(pace[0] - pace[1] < 0.9, `${what}: the train leaps at ${k.toFixed(3)}`);
      [last, move] = [now, step];
    }
    /* as long as the page plays it */
    const lasts = Number(/train: \{ ms: (\d+)/.exec(fs.readFileSync(path.join(ROOT, "assets/home/story.js"), "utf8"))[1]) / 1000;
    const seconds = (gone - out) * lasts;
    assert.ok(out * lasts > 0.5 && out * lasts < 1.2 && seconds > 1 && seconds < 2.5, `${what}: it comes out at ${(out * lasts).toFixed(1)}s, for ${seconds.toFixed(1)}s`);
    assert.ok((sets - gone) * lasts >= 0.18, `${what}: the camera sets off ${((sets - gone) * lasts).toFixed(2)}s after London begins to go`);
    assert.equal(first.riding.next, "Leytonstone");
    assert.equal(last.riding.next, "Woodford");
    /* with no movement wanted it is half out, wherever the page is, and so it is for one who has stopped it */
    const still = await viewOf(LOOKS.train, 1, screen, 1, () => null, () => true);
    const rests = still.view.aim({}, [[LOOKS.train, 1, insets], [LOOKS.train, 1, insets], 0]);
    assert.ok(rests.london.on, what);
    assert.equal(rests.riding.d, told(LOOKS.train.london).riding.d);
    const half = carriages(rests.riding.d).map((p) => hidden(inLondon(pr(...p))));
    const share = half.filter(Boolean).length / half.length;
    assert.ok(share > 0.25 && share < 0.65, `${what}: ${Math.round(share * 100)}% of the train is hidden`);
    aim(to);
    assert.ok(to.dist < 200, `${what}: from ${Math.round(to.dist)} off a train is only a mark on the land`);
  }
});

test("London stands there before the camera does, goes once the train is out of it, comes back as the page goes back, and is nowhere else: not at another stop, or for one who scrolls on or back", async (t) => {
  const W = await forest();
  const screen = SCREENS[1];
  const spot = (look, k = 0) => [look, k, screen[2]];
  const [train, news, woodford] = [(k) => spot(LOOKS.train, k), spot({}), spot(LOOKS.woodford)];
  const start = async (calm = false) => {
    const london = noLondon(true);
    const { tale } = await telling(t, W, screen, calm, {}, london);
    tale.ready({ fleet: [] });
    const to = {};
    const go = (a, b, far) => { tale.look({ mix: [a, b, far], names: 0 }); tale.aim(to); tale.step(0.02, 1, 400); return london.told.splice(0).join().replace(/ at \d+/g, ""); };
    return { go, london, tale };
  };
  const { go, london, tale } = await start();
  assert.equal(go(news, news, 0), "");
  assert.equal(go(news, train(0), 0.1), "", "as the page leans over to it");
  assert.equal(go(news, train(0), 0.5), "stands", "on the way");
  assert.equal(tale.alone, true, "with none of the names, which are on the same canvas");
  assert.equal(go(train(0), train(0), 0), "", "and is there as the camera comes to rest");
  assert.equal(go(train(0.3), train(0.3), 0), "", "while the train comes out");
  assert.equal(go(train(0.4), train(0.4), 0), "goes");
  assert.equal(tale.alone, false);
  assert.equal(go(train(0.2), train(0.2), 0), "stands", "it goes back in behind them");
  assert.equal(go(train(0.5), train(0.5), 0), "goes");
  assert.equal(go(train(1), woodford, 0.1), "");
  assert.equal(go(train(1), woodford, 0.6), "");
  assert.equal(go(woodford, woodford, 0), "");
  assert.equal(go(woodford, train(0), 0.9), "stands", "back from Woodford it is as it is from above");
  assert.equal(go(train(0.2), news, 0.05), "", "leaning over to the next");
  assert.equal(go(train(0.2), news, 0.2), "goes", "the reader has gone on");
  assert.equal(go(news, news, 0), "");
  const banner = [LOOKS.train, 0, { ...screen[2], bottom: screen[2].bottom + 60 }];
  assert.equal(go(train(0), train(0), 0), "stands");
  assert.equal(go(banner, banner, 0), "stands", "with less room it stands where that has it");
  assert.equal(go(banner, banner, 0), "");
  assert.equal(go(news, news, 0), "goes");
  london.here = false;
  assert.equal(go(train(0), train(0), 0), "", "its picture is not there yet");
  london.here = true;
  assert.equal(go(train(0.1), train(0.1), 0), "stands");
  const still = await start(true);
  assert.equal(still.go(train(1), train(1), 0), "stands", "with no movement wanted it is there, and stays");
  assert.equal(still.go(woodford, woodford, 0), "goes");
});

// A town's own file, as the map reads it, with the trees that are only there from near.
async function streetsOf(slug) {
  const [W, { unpack }, { thicken }] = await Promise.all([forest(), engine("detail.js"), engine("thicket.js")]);
  const { poly } = W.towns.find((town) => town.slug === slug);
  return thicken(unpack(Uint8Array.from(fs.readFileSync(path.join(ROOT, `data/places-map/towns/${slug}.bin`))).buffer), poly, async () => {}, W.inWater);
}

test("the last look on the way into a town has its middle and its edges on the same pixels as the app's first picture of it, and the whole forest is the app's own view", async () => {
  const [W, { stops }, { S }] = await Promise.all([forest(), engine("story/stops.js"), engine("settings.js")]);
  /* the page's words lie over the bottom of a phone, and beside the map on a computer. The app's panel lies elsewhere */
  for (const [w, h, page, panel] of [
    [390, 664, { left: 0, right: 0, top: 8, bottom: 40 }, { left: 0, right: 0, top: 0, bottom: 428 }],
    [1404, 749, { left: 476, right: 10, top: 16, bottom: 10 }, { left: 420, right: 0, top: 0, bottom: 0 }],
    [1710, 980, { left: 560, right: 10, top: 16, bottom: 10 }, { left: 420, right: 0, top: 0, bottom: 0 }],
  ]) {
    const app = lens([w, h, panel]);
    /* as the app rests: each town raised, and the forest lying */
    const rest = (slug) => {
      const towns = slug ? [W.towns.find((town) => town.slug === slug)] : W.towns;
      return app.fit(towns.flatMap((town) => town.poly.map((p) => [p[0], slug ? S.lift : 0, p[1]])), -0.3, slug ? 0.77 : 0.99, [0.95, 0.94]);
    };
    let clear = page;
    let under = null;
    const view = stops({
      W, size: () => ({ w, h }), phone: () => w < 800, tilt: () => 0.9, insets: () => clear, walk: () => null, arrived: () => 1, everything: () => [],
      fit: () => assert.fail("a view of the story's own"),
      within: (insets, work) => { clear = insets; const made = work(); clear = page; return made; },
      whole: (slug) => { under = clear; return rest(slug); },
    });
    for (const slug of ["loughton", "epping", "chingford", "waltham-abbey", ""]) {
      const end = [{ app: slug }, 0, panel];
      const to = {};
      view.aim(to, [end, end, 0]);
      assert.deepEqual(under, panel);
      const poly = slug ? W.towns.find((town) => town.slug === slug).poly : W.towns.flatMap((town) => town.poly);
      const middle = [0, 1].map((k) => poly.reduce((sum, p) => sum + p[k], 0) / poly.length);
      const seen = (v, high) => { app.aim(v); return [middle, ...poly].map((p) => app.pr(p[0], high, p[1])); };
      const there = seen(rest(slug), slug ? S.lift : 0);
      const here = seen(to, 0);
      const off = Math.max(...here.map((p, i) => Math.hypot(p[0] - there[i][0], p[1] - there[i][1])));
      assert.ok(off < 0.5, `${w}px, ${slug || "all"}: ${off.toFixed(1)}px from where the app has it`);
    }
  }
});

const FRONTS = [[390, 664, { left: 0, right: 0, top: 60, bottom: 442 }], [390, 844, { left: 0, right: 0, top: 60, bottom: 515 }], [844, 390, { left: 350, right: 10, top: 16, bottom: 66 }], [1404, 749, { left: 476, right: 10, top: 16, bottom: 66 }], [1710, 980, { left: 629, right: 10, top: 16, bottom: 66 }]];
const standing = (land, towns) => ({ ...land, towns, townOf: (p) => towns.find(({ slug }) => slug === land.townOf(p)?.slug) });
test("at the veteran trees all of the walk with every one of them is in the clear part of the screen, and the camera stays there from the first to the last of them", async () => {
  const [W, { xy }, walk] = await Promise.all([forest(), engine("util.js"), roundLine()]);
  const way = walk("veterans").runs.flat();
  assert.equal(VETERANS.length, 8);
  assert.ok(Math.hypot(way[0][0] - way.at(-1)[0], way[0][1] - way.at(-1)[1]) < 0.05, "it is a round");
  for (const screen of FRONTS) {
    const [w, h, insets] = screen;
    /* as it is seen before the town there has its own trees, and once the page has the walk's line */
    for (const [come, line] of [[1, walk], [0, walk], [1, () => null]]) {
      const { view, to, cam, pr, clear } = await viewOf(LOOKS.trees, 0, screen, come, line);
      const inside = ([x, y], what) => assert.ok(x >= clear[0] && x <= clear[2] && y >= clear[1] && y <= clear[3], `${w}x${h}, ${what}: ${x}, ${y} is not in ${clear}`);
      if (line === walk) for (const [x, y] of way) inside(pr(x, 0, y), "the walk");
      /* a little more than a tree is tall on a phone, and than that on a wider screen */
      const pixel = to.dist * 2 * Math.tan((cam.fov * Math.PI) / 360) / h;
      for (const { at, tag } of VETERANS) {
        const [x, y] = xy(...at);
        inside(pr(x, 0, y), tag);
        inside(pr(x, (w < 800 ? 60 : 80) * pixel, y), `the top of ${tag}`);
      }
      const seen = (look, k) => { const to = {}; view.aim(to, [[look, k, insets], [look, k, insets], 0]); return to; };
      for (const lit of [-1, 0, 2, 5]) for (const k of [0, 0.5, 1]) assert.deepEqual(seen({ ...LOOKS.trees, lit }, k), to, "the camera does not go from tree to tree");
      /* and so no picture is asked for that only a nearer view would need */
      for (const rest of view.rests({ ...LOOKS.trees, lit: 2 }, insets)) assert.ok(Math.abs(rest.dist - to.dist) < 1e-9);
    }
  }
});

test("from the walks' own view the camera comes in to the veteran trees in one move, and does not draw back first", async () => {
  const walk = await roundLine();
  const walks = { box: [0.009, 51.6275, 0.062, 51.673], yaw: -0.3, pitch: 0.95, share: [0.96, 0.94] };
  for (const screen of FRONTS) {
    const { view } = await viewOf(walks, 0, screen, 1, walk);
    const dists = Array.from({ length: 41 }, (_, i) => { const to = {}; view.aim(to, [[walks, 1, screen[2]], [LOOKS.trees, 0, screen[2]], i / 40]); return to.dist; });
    assert.ok(dists.every((dist, i) => !i || dist < dists[i - 1] + 1e-6), `${screen[0]}x${screen[1]}: ${dists.map((d) => d.toFixed(1))}`);
  }
});

test("every veteran tree stands out of the wood from above, several times as tall as the trees round it, and the one that is told of is larger still and has its tag up", async (t) => {
  const [{ TREE }, { xy }] = await Promise.all(["stature.js", "util.js"].map(engine));
  const land = await forest();
  for (const screen of FRONTS) {
    const [w, h, insets] = screen;
    /* its town's own trees are there, and are this large */
    const towns = land.towns.map((town) => ({ ...town, arrive: 1, fine: { trees: { ...wood([]), visible: true, material: { vertexShader: "", uniforms: { grow: { value: 1 }, bulk: { value: TREE }, giant: { value: new T.Vector2() } } } } } }));
    const { tale, scene, seen } = await telling(t, standing(land, towns), screen, false, { veterans: VETERANS });
    tale.veterans(ROUND);
    const step = (lit, seconds = 2) => {
      const look = [{ ...LOOKS.trees, lit }, 0, insets];
      const to = {};
      tale.look({ mix: [look, look, 0], names: 0 });
      tale.aim(to);
      seen.aim(to);
      const tags = [];
      for (let i = 0; i < seconds * 20; i++) {
        tale.step(0.05, 1, to.dist);
        const all = [];
        scene.traverse((o) => { if (o.isSprite && o.visible && /^tag \d/.test(o.name)) all.push(o); });
        tags.push(all.map((o) => [o.name, o.material.opacity]));
      }
      return tags;
    };
    const high = (i) => { const { foot, top } = tale.met(i); return foot[1] - top[1]; };
    for (const lit of [0, 2, 5]) {
      const { tag } = VETERANS[lit];
      const tags = step(lit);
      assert.deepEqual(tags.at(-1), [[`tag ${tag}`, 1]], "only the one that is told of has its tag up");
      const rise = tags.map((all) => all.find(([name]) => name === `tag ${tag}`)?.[1] || 0);
      assert.ok(rise.slice(1).every((v, n) => v - rise[n] < 0.35), `it does not pop up: ${rise.slice(0, 6)}`);
      for (const [i, { at }] of VETERANS.entries()) {
        const { foot, top, lit: told } = tale.met(i);
        const what = `${w}x${h}, ${VETERANS[i].tag}: from ${top.map(Math.round)} to ${foot.map(Math.round)}`;
        assert.equal(told, i === lit, what);
        assert.ok(foot[0] > seen.clear[0] && foot[0] < seen.clear[2] && top[1] > insets.top - 10 && foot[1] < seen.clear[3], what);
        /* beside one of those that stands in the same place */
        const [x, y] = xy(...at);
        const tall = high(i) / (seen.pr(x, 0, y)[1] - seen.pr(x, TREE, y)[1]);
        assert.ok(tall > 2, `${what}, ${tall} of those round it`);
        assert.ok(high(i) > (w < 800 ? 45 : 60), `${what}: ${high(i)} pixels`);
        if (i !== lit) assert.ok(high(lit) > high(i) * 1.1, `${what}: the one that is told of is the largest`);
      }
    }
    /* none is told of any more */
    assert.deepEqual(step(-1).at(-1), []);
  }
});

test("a reader who wants no movement has the first frame of a veteran tree with its tag as it stays, and nothing about it moves", async (t) => {
  const land = await forest();
  const towns = land.towns.map((town) => ({ ...town, fine: { trees: { ...wood([]), visible: true, material: { vertexShader: "", uniforms: { grow: { value: 1 }, bulk: { value: 0.3 }, giant: { value: new T.Vector2() } } } } } }));
  const { tale, scene, seen } = await telling(t, standing(land, towns), FRONTS[0], true, { veterans: VETERANS });
  const look = [LOOKS.trees, 0, FRONTS[0][2]];
  const to = {};
  tale.look({ mix: [look, look, 0], names: 0 });
  tale.aim(to);
  seen.aim(to);
  const looks = () => {
    const all = [];
    scene.traverse((o) => { if (o.isSprite && o.visible) all.push([o.name, o.material.opacity, ...o.scale.toArray()]); });
    return all;
  };
  assert.equal(tale.step(0.016, 1, to.dist), false, "there may be no other frame");
  const first = looks();
  assert.deepEqual(first.map(([name, there]) => [name, there]), [["tag 4694", 1]]);
  tale.step(0.4, 1, to.dist);
  assert.deepEqual(looks(), first);
});

test("from over Loughton's station the camera goes over to the tagged tree in one short way, and does not draw back first", async () => {
  for (const screen of FRONTS) {
    const { view } = await viewOf(LOOKS.halt, 1, screen);
    const ways = Array.from({ length: 41 }, (_, i) => {
      const to = {};
      view.aim(to, [[LOOKS.halt, 1, screen[2]], [LOOKS.tag, 0, screen[2]], i / 40]);
      return { ...to, left: Math.hypot(to.x - view.at[0], to.z - view.at[1]) };
    });
    const [first, last] = [ways[0], ways.at(-1)];
    assert.ok(Math.max(...ways.map(({ dist }) => dist)) < Math.max(first.dist, last.dist) * 1.05, `${screen[0]}x${screen[1]}: from ${first.dist} by ${Math.max(...ways.map(({ dist }) => dist))} to ${last.dist}`);
    assert.ok(first.left < first.dist * 0.4, `${screen[0]}x${screen[1]}: the tree is ${first.left} from the middle of the view of the station, from ${first.dist} off`);
    assert.ok(Math.abs(first.yaw - last.yaw) < 0.5, "and it hardly turns");
  }
});

test("the tagged trees light up together at Loughton, a handful or more with their signs clear of one another and the train there. Then only the one that is looked up stays, and none is there any more at the tree", async (t) => {
  const { SIGNS } = await engine("story/signs.js");
  const { xy } = await engine("util.js");
  const land = await forest();
  assert.ok(FINDS.length >= 5 && FINDS.length <= 12, `${FINDS.length} trees`);
  for (const screen of [...FRONTS, [390, 844, { left: 0, right: 0, top: 8, bottom: 545 }]]) {
    const { tale, scene, seen } = await telling(t, land, screen, false, { finds: { icon: "tree.png", places: FINDS } });
    tale.ready({ fleet: [] });
    /* the places of the signs that are up, the one that is looked up as 0 */
    const go = async (a, b = a, far = 0, seconds = 1.2) => {
      const to = {};
      tale.look({ mix: [[a, 0, screen[2]], [b, 0, screen[2]], far], names: 0 });
      tale.aim(to);
      seen.aim(to);
      for (let s = 0; s < seconds; s += 0.1) { tale.step(0.1, 1, to.dist); await new Promise((done) => setTimeout(done, 1)); }
      const cards = [];
      scene.traverse((o) => { if (o.isSprite && o.visible) cards.push(o); });
      return FINDS.flatMap((at, i) => (cards.some(({ position: { x, z } }) => Math.hypot(x - xy(...at)[0], z - xy(...at)[1]) < 1e-6) ? [i] : []));
    };
    const name = `${screen[0]}x${screen[1]}`;
    assert.deepEqual(await go(LOOKS.woodford), [], name);
    const up = await go(LOOKS.halt, LOOKS.halt, 0, 0.9);
    assert.ok(up.length >= (screen[1] - screen[2].top - screen[2].bottom < 220 ? 4 : 6) && up[0] === 0, `${name}: trees ${up} are up within a second`);
    const { pr, clear } = await viewOf(LOOKS.halt, 1, screen);
    const px = SIGNS[screen[0] < 800 ? 0 : 1] / 108;
    const signs = up.map((i) => { const [x, y] = xy(...FINDS[i]); const p = pr(x, 1.2, y); return { l: p[0] - 38 * px, r: p[0] + 38 * px, t: p[1] - 89 * px, b: p[1] - 21 * px }; });
    signs.forEach((a, i) => {
      assert.ok(a.l > clear[0] && a.r < clear[2] && a.t > clear[1] - 8 && a.b < clear[3], `${name}: sign ${i} is out of the picture, ${JSON.stringify(a)}`);
      for (const [n, b] of signs.slice(0, i).entries()) assert.ok(a.l > b.r || a.r < b.l || a.t > b.b || a.b < b.t, `${name}: sign ${i} lies on sign ${n}`);
    });
    const { p: [sx, sy] } = land.stations.find((s) => s.n === "Loughton");
    const [x, y] = pr(sx, 0, sy);
    assert.ok(x > clear[0] && x < clear[2] && y > clear[1] && y < clear[3], "the station is in it");
    assert.deepEqual(await go({ ...LOOKS.halt, found: "one" }), [0], name);
    assert.deepEqual(await go({ ...LOOKS.halt, found: "one" }, LOOKS.tag, 0.8), [], name);
  }
});

test("on the way over from the station the tagged tree comes to its place on the screen without a way round, and the camera is then at rest there while the tree is looked up", async () => {
  for (const screen of FRONTS) {
    const { view, aim, pr } = await viewOf(LOOKS.halt, 1, screen);
    const seen = (a, b, t) => {
      const to = {};
      const { part } = view.aim(to, [a, b, t]);
      aim(to);
      return { to, tag: part.tag, at: pr(view.at[0], 0, view.at[1]) };
    };
    const [halt, tree] = [LOOKS.halt, LOOKS.tag].map((look) => [look, 0, screen[2]]);
    const end = seen(tree, tree, 0);
    const far = Array.from({ length: 41 }, (_, i) => seen(halt, tree, i / 40).at).map(([x, y]) => Math.hypot(x - end.at[0], y - end.at[1]));
    for (const [i, now] of far.entries()) if (i) assert.ok(now < far[i - 1] + 1, `${screen[0]}x${screen[1]}, ${i} of 40: ${now} pixels from its place, after ${far[i - 1]}`);
    assert.ok(far.at(-1) < 1e-6);
    for (const k of [0.1, 0.35, 0.6, 1]) assert.deepEqual(seen([LOOKS.tag, k, screen[2]], tree, 0).to, end.to, "it does not go on from there");
    /* the number has been typed in by the time that the camera leaves, and the tag is up as it comes near */
    assert.deepEqual([0, 0.5].map((t) => seen(halt, tree, t).tag), [0, 0]);
    assert.deepEqual([0.9, 1].map((t) => seen(halt, tree, t).tag), [1, 1]);
    assert.equal(seen(tree, tree, 0).tag, 1);
  }
});

test("a veteran tree stands in a glade of its own, with open ground round it on every side, and the wood stands beyond that", async () => {
  const [{ room }, { xy }] = await Promise.all(["story/story.js", "util.js"].map(engine));
  const met = { places: VETERANS.map(({ at }) => xy(...at)), yaw: LOOKS.trees.yaw };
  for (const [x, y] of met.places) {
    const at = (ahead, side) => room(x + Math.sin(met.yaw) * ahead + Math.cos(met.yaw) * side, y + Math.cos(met.yaw) * ahead - Math.sin(met.yaw) * side, true, -0.3, met);
    assert.equal(at(0, 0), 0, "no other tree stands in its place");
    assert.deepEqual([at(0.3, 0), at(0.8, 0.2), at(-0.3, 0), at(0, 0.5), at(0, -0.5)], [0.5, 0.5, 0.5, 0.5, 0.5], "close round it, and in front of it");
    /* some of the others stand near one another */
    if (y === met.places[0][1]) assert.deepEqual([at(-1.5, 0), at(0, 1.5), at(0, -1.5), at(3, 0)], [1, 1, 1, 1], "behind it, beside it and further off");
  }
});

test("a line that the camera goes along, as on the way to the cows, is drawn as far as that has come, and begins again from its start", async (t) => {
  const { strolls, stroll, after, drawn } = await strolling(t, SCREENS[0]);
  const at = (head, seconds = 1.2, ...how) => { after(seconds, how[0], how[1], { id: 0, head }); return drawn().head; };
  const { long } = strolls.route(0);
  stroll(2);
  at(0, 2);
  assert.ok(drawn().line.every((p) => strolls.route(0).runs.flat().some(([x, y]) => Math.hypot(p[0] - x, p[1] - y) < 0.01)), "it is there although the page has picked another");
  const [one, some, all] = [at(1, 9), at(8, 9), at(200, 20)];
  assert.ok(one < some && some < all && all >= long, `${one}, ${some}, ${all} of ${long}`);
  assert.equal(at(1, 9), one, "it begins again where it sets out");
  assert.equal(at(1, 0.05, false, true), one, "stopped, it goes no further");
  assert.ok(at(1, 0.05, true) >= long, "with no movement wanted all of it is there");
});

test("the tagged oak is a third taller than the trees round it, those are two and a half houses tall, and all of it is in the clear part of the screen", async () => {
  const { treeSize, treeGap, PAINTED } = await engine("stature.js");
  /* the trees of a file are this much of that size, one with another (detail.js) */
  const usual = 1.024 * 1.02;
  /* two storeys and a roof */
  const house = 9.5 / 111.2;
  for (const screen of [[390, 664, { left: 0, right: 0, top: 8, bottom: 397 }], [1404, 749, { left: 497, right: 10, top: 16, bottom: 10 }], [1710, 980, { left: 560, right: 10, top: 16, bottom: 10 }]]) {
    for (const arrived of [0, 1]) {
      const { to, view, pr, clear } = await viewOf(LOOKS.tag, 1, screen, arrived);
      const ppu = screen[1] / (2 * Math.tan((12 * Math.PI) / 180) * to.dist);
      const beside = usual * treeSize(arrived ? treeGap(ppu, ppu) : PAINTED[screen[0] < 800 ? 0 : 1].trees);
      const oak = view.oakTall();
      assert.ok(oak / beside > 1.25 && oak / beside < 1.45, `${screen[0]}px, ${arrived}: ${oak} beside ${beside}`);
      if (arrived) assert.ok(beside / house > 2.2 && beside / house < 3.2, `a tree is ${beside / house} houses tall`);
      const [foot, top] = [pr(view.at[0], 0, view.at[1]), pr(view.at[0], oak, view.at[1])];
      const share = (foot[1] - top[1]) / (clear[3] - clear[1] + 16);
      assert.ok(share > 0.5 && share < 0.72, `${screen[0]}px, ${arrived}: it takes ${share} of the clear height`);
      assert.ok(top[1] > clear[1] && foot[1] < clear[3] && foot[0] > clear[0] && foot[0] < clear[2], `${screen[0]}px, ${arrived}: from ${top} to ${foot}`);
    }
  }
});

test("the ground that is painted on the way to the tagged oak is that of the view the camera comes to, also while the trees there are still on their way", async () => {
  for (const screen of SCREENS) {
    const there = await viewOf(LOOKS.tag, 1, screen, 1);
    for (const arrived of [0, 0.5, 1]) {
      const { view } = await viewOf(LOOKS.tag, 0, screen, arrived);
      const ahead = view.last(LOOKS.tag, screen[2]);
      for (const key of ["x", "z", "dist", "yaw", "pitch"]) assert.ok(Math.abs(ahead[key] - there.to[key]) < 1e-9, `${screen[0]}x${screen[1]}, ${arrived} of the trees: ${key} is ${ahead[key]}, not ${there.to[key]}`);
    }
  }
});

test("as the page first comes near to the veteran trees only the trees of the towns that they stand in are looked at again", async (t) => {
  const land = await forest();
  const towns = land.towns.map((town) => ({ ...town, trees: wood([[(town.box[0] + town.box[2]) / 2, (town.box[1] + town.box[3]) / 2]]) }));
  const { tale, seen } = await telling(t, standing(land, towns), FRONTS[0], false, { veterans: VETERANS });
  const go = (look) => {
    const to = {};
    tale.look({ mix: [[look, 0, FRONTS[0][2]], [look, 0, FRONTS[0][2]], 0], names: 0 });
    tale.aim(to);
    seen.aim(to);
    tale.step(0.05, 1, to.dist);
    return towns.map((town) => town.trees.geometry.attributes.room.version);
  };
  const before = go({ share: [0.9, 0.9] });
  const after = go(LOOKS.trees);
  const turned = towns.filter((_, i) => after[i] !== before[i]).map(({ slug }) => slug);
  const homes = new Set((await Promise.all(VETERANS.map(async ({ at }) => land.townOf((await engine("util.js")).xy(...at)).slug))));
  for (const slug of homes) assert.ok(turned.includes(slug), `${slug} has one of them`);
  assert.ok(turned.length <= 3, `${turned.length} towns: ${turned}`);
});

test("a veteran tree that is as tall and as light as before is not sent to the graphics card again", async (t) => {
  const land = await forest();
  const towns = land.towns.map((town) => ({ ...town, arrive: 1, fine: { trees: { ...wood([]), visible: true, material: { vertexShader: "", uniforms: { grow: { value: 1 }, bulk: { value: 1 }, giant: { value: new T.Vector2() } } } } } }));
  const { tale, scene, seen } = await telling(t, standing(land, towns), FRONTS[0], false, { veterans: VETERANS });
  const look = [LOOKS.trees, 0, FRONTS[0][2]];
  const to = {};
  tale.look({ mix: [look, look, 0], names: 0 });
  tale.aim(to);
  seen.aim(to);
  const sent = () => {
    const all = [];
    scene.traverse((o) => { if (o.isMesh && o.geometry.attributes.more && o.visible) all.push(o.geometry.attributes); });
    assert.ok(all.length >= VETERANS.length);
    return all.map(({ at, more }) => [at.version, more.version]).flat();
  };
  /* the one that is told of has come to its size */
  for (let i = 0; i < 60; i++) tale.step(0.05, 1, to.dist);
  const once = sent();
  for (let i = 0; i < 10; i++) tale.step(0.05, 1, to.dist);
  assert.deepEqual(sent(), once);
  /* they are as tall on the screen from wherever they are seen */
  seen.aim({ ...to, dist: to.dist * 1.3 });
  tale.step(0.05, 1, to.dist);
  assert.ok(sent().every((n, i) => n > once[i]), "but as the camera draws back they are");
});

test("the glade in front of the tagged oak opens to the side that it is seen from, and only while the reader is there", async () => {
  const [{ dress, room }, { xy }, { TAGGED }] = await Promise.all(["story/story.js", "util.js", "constants.js"].map(engine));
  const [x, y] = xy(TAGGED.lon, TAGGED.lat);
  for (const yaw of [-0.3, 0.4, 2]) {
    const at = (ahead, side) => [x + Math.sin(yaw) * ahead + Math.cos(yaw) * side, y + Math.cos(yaw) * ahead - Math.sin(yaw) * side];
    for (const near of [true, false]) {
      assert.equal(room(...at(0, 0), near, yaw), 0, "no other tree stands in its place");
      for (const ahead of [0.3, 0.8, 1.3]) assert.equal(room(...at(ahead, 0), near, yaw), 0.5, `${ahead} in front of it`);
      assert.equal(room(...at(-1.2, 0), near, yaw), 1, "the wood behind it stays");
      assert.equal(room(...at(0, 1), near, yaw), 1, "and beside it");
    }
  }
  const mesh = wood([[x, y], [x + 0.5, y], [x + 9, y]]);
  dress(mesh, true, { value: null }, { value: 0 }, Math.PI / 2);
  assert.deepEqual([...mesh.geometry.attributes.room.array], [0, 0.5, 1]);
});

test("woodland candidates and low groves keep paths and ponds clear, and further off only the file supplies trees", async () => {
  const [W, { distLine, xy }, { TAGGED }, { treeGap }, { groveScales }] = await Promise.all([forest(), engine("util.js"), engine("constants.js"), engine("stature.js"), engine("groves.js")]);
  for (const { lon, lat, yaw, least } of [{ lon: 0.0428472, lat: 51.665398, yaw: 0.3, least: 3000 }, { ...TAGGED, yaw: 0.75, least: 300 }]) {
    const [ox, oy] = xy(lon, lat);
    const plan = await streetsOf(W.townOf([ox, oy]).slug);
    const { trees, ways: all1 } = plan;
    const ways = all1.filter((way) => way.box[0] < ox + 6 && way.box[2] > ox - 6 && way.box[1] < oy + 6 && way.box[3] > oy - 6);
    const all = Array.from({ length: trees.n }, (_, i) => [trees.x[i], trees.y[i]]);
    const more = all.slice(trees.first, trees.near);
    const here = all.filter(([x, y]) => Math.hypot(x - ox, y - oy) < 6);
    assert.ok(more.length > least, `${more.length} more, besides those with a real place`);
    for (let i = trees.first; i < trees.near; i++) assert.ok(trees.wood[i] && trees.gap[i] < treeGap(60 * 3, 60) && trees.gap[i] > treeGap(400, 400) * 1.18, "one that is there from further off, or not even from near");
    const round = more.filter(([x, y]) => Math.hypot(x - ox, y - oy) < 5);
    for (const [x, y] of round) {
      assert.ok(!W.inWater(x, y, 0.03), `${x},${y} is in a pond`);
      assert.ok(ways.every((way) => distLine(x, y, way.p) > 0.03), `${x},${y} is in a path`);
      assert.ok(here.filter(([a, b]) => Math.hypot(a - x, b - y) < 0.07).length === 1, `${x},${y} is in another tree`);
    }
    // Only a sparse subset remains raised in the low-grove treatment; the woodland ground
    // provides the background instead of requiring dense model coverage.
    const factors = groveScales(plan, W.inWater);
    const candidates = all.map(([x, y], i) => ({ x, y, i })).filter(({ x, y, i }) => trees.wood[i] && !trees.own?.[i] && !trees.row[i] && Math.hypot(x - ox, y - oy) < 5);
    const visible = candidates.filter(({ i }) => factors[i] > 0);
    assert.ok(visible.length > 0 && visible.length < candidates.length, "low groves remain sparse");
    for (const { x, y, i } of visible) {
      assert.ok(factors[i] >= 0.27 && factors[i] <= 0.43, "a decorative grove stays low");
      assert.ok(!W.inWater(x, y, 0.22), "raised scenery does not cover water");
      assert.ok(ways.every((way) => distLine(x, y, way.p) > 0.03), "raised scenery does not cover a path");
    }
  }
});

test("the ride goes from station to station, and from a landmark or the tagged tree the reader is behind the train from the start, whichever way it goes", async () => {
  const W = await forest();
  const line = W.routes.find((r) => r.n === "main");
  const [leytonstone, woodford, loughton] = ["Leytonstone", "Woodford", "Loughton"].map((name) => {
    const { p } = W.stations.find((s) => s.n === name);
    return line.cum[line.p.reduce((best, q, i) => (Math.hypot(q[0] - p[0], q[1] - p[1]) < Math.hypot(line.p[best][0] - p[0], line.p[best][1] - p[1]) ? i : best), 0)];
  });
  /* where the page has each station on the train's way */
  const halts = /data-halts="([^"]+)"/.exec(fs.readFileSync(path.join(ROOT, "index.html"), "utf8"))[1].split(" ").map(Number);
  assert.deepEqual(halts, [0, halts[1], 1], "at Leytonstone, at Woodford and at Loughton, and nowhere else");
  const share = (woodford - leytonstone) / (loughton - leytonstone);
  assert.ok(Math.abs(share - halts[1]) < 0.02, `Woodford is ${share} of the way from Leytonstone to Loughton`);
  const OUT = { ...RIDE, aboard: true };
  const HOME = { ...RIDE, aboard: true, back: true };
  for (const screen of FRONTS) for (const [look, k] of [[OUT, 0], [HOME, 1]]) {
    const { to } = await viewOf(look, k, screen);
    assert.ok(Math.abs(to.dist - 46) < 1, `${look.between} on ${screen[0]}: from ${to.dist}`);
    const { to: slow } = await viewOf({ ...look, aboard: false }, k, screen);
    assert.ok(Math.hypot(slow.x - to.x, slow.z - to.z, slow.dist - to.dist) > 1, "and else the station is seen first");
  }
});

test("the tagged oak stands in a wood, with no house near it, and the camera looks into that", async () => {
  const [W, { xy, inPoly }, { TAGGED }] = await Promise.all([forest(), engine("util.js"), engine("constants.js")]);
  const [x, y] = xy(TAGGED.lon, TAGGED.lat);
  assert.equal(W.townOf([x, y])?.slug, "loughton");
  assert.ok(W.forest.some((wood) => inPoly(x, y, wood)), "the tagged oak lies in the actual forest");
  const { yaw } = LOOKS.tag;
  /* a hundred metres to each side of it and in front of it, and three hundred behind */
  const all = [];
  for (let far = -0.9; far <= 2.7; far += 0.3) for (let side = -0.9; side <= 0.9; side += 0.3) all.push([x - Math.sin(yaw) * far + Math.cos(yaw) * side, y - Math.cos(yaw) * far - Math.sin(yaw) * side]);
  const { buildings } = JSON.parse(require("node:zlib").gunzipSync(fs.readFileSync(path.join(ROOT, "places-map/data/osm-towns.json.gz"))));
  const near = buildings.map(([, , [lon, lat]]) => xy(lon / 1e5, lat / 1e5)).filter(([a, b]) => Math.hypot(a - x, b - y) < 0.9);
  assert.deepEqual(near, []);
  const woodland = all.filter(([a, b]) => W.forest.some((wood) => inPoly(a, b, wood)));
  assert.ok(woodland.length > all.length / 2, "the story camera is looking mainly into woodland, regardless of its decorative tree density");
});

test("none of the trees that come up in a wood from near stands against a row of trees along a road, in any town", async () => {
  const { towns } = await forest();
  assert.equal(towns.length, 12);
  let rowed = 0;
  for (const { slug } of towns) {
    const { trees } = await streetsOf(slug);
    const all = Array.from({ length: trees.n }, (_, i) => [trees.x[i], trees.y[i]]);
    const rows = all.filter((_, i) => trees.row[i]);
    rowed += rows.length ? 1 : 0;
    /* no other tree of a town's file is nearer than this to one of a row: 47 m, so that it is seen to be a row */
    const against = all.slice(trees.first, trees.near).filter(([x, y]) => rows.some(([a, b]) => Math.hypot(a - x, b - y) < 0.42));
    assert.equal(against.length, 0, `${slug}: ${against.length} of ${trees.near - trees.first} more trees stand against a row`);
  }
  assert.ok(rowed > 2, `${rowed} towns with a row`);
});

test("with a wood filled out, every recorded tree keeps its size and those there from close to only still come after all the others", async () => {
  const { unpack } = await engine("detail.js");
  const file = unpack(Uint8Array.from(fs.readFileSync(path.join(ROOT, "data/places-map/towns/walthamstow.bin"))).buffer).trees;
  const { trees } = await streetsOf("walthamstow");
  const added = trees.n - file.n;
  assert.ok(added > 0 && file.near < file.n, `${added} added, ${file.n - file.near} from close to only`);
  assert.equal(trees.near, file.near + added);
  const kept = (w, from, to) => ["x", "y", "gap", "own", "kind"].map((name) => Array.from(w[name].slice(from, to)));
  assert.deepEqual(kept(trees, 0, file.near), kept(file, 0, file.near));
  assert.deepEqual(kept(trees, trees.near, trees.n), kept(file, file.near, file.n));
});

// The two pastures that lie on the land, with this many collars in one of them or in none.
const PASTURES = { loughton: [0.0759, 51.6399], north: [0.0768, 51.6916] };
const collars = (name, many) => Array.from({ length: many }, (_, i) => ({ lon: PASTURES[name][0] + Math.cos(i) * 0.0003, lat: PASTURES[name][1] + Math.sin(i) * 0.0002, serial: i + 1 }));
// The map works out the open ground of a pasture once, and so do these tests between them.
let grazing;
async function herdsAt(seen) {
  const W = await forest();
  const [{ clearing }, { herds }, story] = await Promise.all([(grazing ||= engine("meadows.js").then(({ meadows }) => meadows(W))), ...["cows.js", "story/stops.js"].map(engine)]);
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

// The way to the herd that the page goes to, over the real land: what the camera has in view at `k` of the way through the stop.
const COW_WAYS = JSON.parse(fs.readFileSync(path.join(ROOT, "assets/home/story/cow-routes.json"), "utf8"));
async function hunting(screen, seen, calm = false, all = false) {
  const [W, { stops }, { wayTo }, { laid }] = await Promise.all([forest(), ...["stops", "hunt", "walk-lines"].map((name) => engine(`story/${name}.js`))]);
  const [w, h, insets] = screen;
  const { aim, pr, fit, clear } = lens(screen);
  const placed = await herdsAt(seen);
  const world = Object.assign(Object.create(W), { herds: placed });
  const land = W.towns.flatMap((t) => t.poly.filter((_, i) => i % 6 === 0).map((p) => [p[0], 0, p[1]]));
  const ways = new Map(placed.map((herd) => [herd, wayTo(COW_WAYS, herd)]));
  const routes = new Map([...ways].map(([herd, way]) => [herd, way && laid(W, way)]));
  const view = stops({
    W: world, size: () => ({ w, h }), phone: () => w < 800, cam: { fov: 24 }, tilt: () => 0.9, fit, within: (_, work) => work(), insets: () => insets, walk: () => null, arrived: () => 1, calm: () => calm, everything: () => land,
    far: (herd) => ways.get(herd)?.metres ?? Infinity, hunt: (herd) => routes.get(herd) && { id: "cows", route: routes.get(herd), ...ways.get(herd) },
  });
  /* the page's own clock: the herds are known, and the nearest is picked, from so far through it */
  const lookAt = (k) => ({ herd: true, yaw: -0.25, hunt: { pitch: 0.75, share: [0.62, 0.56], out: w < 800 ? {} : { yaw: -0.62, pitch: 0.7, share: [0.98, 0.88, -0.02] }, known: k >= 0.1, picked: k >= 0.26, all: !!all } });
  const at = (k) => {
    const to = {};
    const look = lookAt(k);
    const found = view.aim(to, [[look, k, insets], [look, k, insets], 0]);
    aim(to);
    return { to, ...found };
  };
  const herd = view.herd();
  return { W, world, land, view, herd, way: ways.get(herd), route: routes.get(herd), ways, at, pr, clear };
}
const inside = ([x, y], [l, t, r, b], by = 0) => x > l - by && x < r + by && y > t - by && y < b + by;

test("the reader walks from Loughton station to the homepage's own herd by the tagged tree, on from where the search ended, and has both in view", async () => {
  const [{ stops }, { wayTo, madeHerd }, { laid }, { xy }, { TAGGED }, { METRE }, W] = await Promise.all([...["story/stops.js", "story/hunt.js", "story/walk-lines.js", "util.js", "constants.js", "plan.js"].map((name) => engine(name)), forest()]);
  const made = madeHerd(W);
  const tree = xy(TAGGED.lon, TAGGED.lat);
  assert.ok(made.spots.length >= 4 && made.spots.length <= 6);
  for (const { at } of made.spots) {
    const metres = Math.hypot(at[0] - tree[0], at[1] - tree[1]) / METRE;
    assert.ok(metres > 20 && metres < 65, `a cow is ${metres} m from the tree`);
  }
  const way = wayTo(COW_WAYS, made);
  const route = laid(W, way);
  for (const screen of [SCREENS[2], SCREENS[3]]) {
    const [w, h, insets] = screen;
    const { aim, pr, fit, clear } = lens(screen);
    const viewing = (more) => stops({
      W: Object.assign(Object.create(W), { herds: [made] }), size: () => ({ w, h }), phone: () => w < 800, cam: { fov: 24 }, tilt: () => 0.9, fit, within: (_, work) => work(), insets: () => insets, walk: () => null, arrived: () => 1,
      everything: () => W.towns.flatMap((t) => t.poly.map((p) => [p[0], 0, p[1]])), ...more,
    });
    const view = viewing({ far: () => way.metres, hunt: () => ({ id: "cows", route, ...way }) });
    const at = (look, view_ = view) => {
      const to = {};
      const found = view_.aim(to, [[look, 1, insets], [look, 1, insets], 0]);
      return { to, ...found };
    };
    const searched = at({ herd: true, yaw: -0.25, hunt: { pitch: 0.75, share: [0.62, 0.56], out: {}, known: true, picked: true } });
    const [sets, mid, arrives] = [0, 0.5, 1].map((along) => at({ herd: true, along }));
    for (const key of ["x", "z", "dist"]) assert.ok(Math.abs(sets.to[key] - searched.to[key]) < 1e-6, `the walk begins where the search ended: ${key}`);
    assert.ok(mid.to.dist < sets.to.dist && arrives.to.dist < mid.to.dist, "it comes nearer all the way");
    assert.equal(mid.trail.head, route.long);
    /* who comes to the herd before its way has come, or never gets it, stands at the end of that all the same */
    const waits = at({ herd: true, along: 1 }, viewing({ far: () => Infinity, hunt: () => null }));
    for (const key of ["x", "z", "dist", "yaw", "pitch"]) assert.ok(Math.abs(waits.to[key] - arrives.to[key]) < 1e-9, `without the way ${key} is ${waits.to[key]}, and with it ${arrives.to[key]}`);
    assert.equal(waits.trail, null);
    aim(arrives.to);
    for (const [x, y] of [tree, ...made.spots.map((s) => s.at)]) assert.ok(inside(pr(x, 0, y), clear), `${screen.slice(0, 2)}: ${[x, y]} is out of the picture, at ${pr(x, 0, y)}`);
  }
});

// The tagged tree comes down to its size as the streets of its town do, and that takes no move of the page: nor may the camera wait for one.
for (const [stop, look] of [["beside the nearest herd", { herd: true, along: 1 }], ["at the tagged tree", { tagged: true, yaw: -0.3, pitch: 0.36, dist: 8, tall: 0.6 }]]) {
  for (const [who, given, moves] of [["wants no movement", { calm: true }, false], ["has stopped it", { halted: () => true }, false], ["wants it", {}, true]]) test(`the camera ends in the same place ${stop} whether the streets there come before it or after it, for a reader who ${who}`, async (t) => {
    const { madeHerd } = await engine("story/hunt.js");
    for (const screen of [SCREENS[2], SCREENS[3]]) {
      const page = await cast(t, screen, given);
      const home = page.W.townOf(madeHerd(page.W).spots[0].at);
      const [arrive, herds] = [home.arrive, page.W.herds];
      t.after(() => Object.assign(page.W, { herds }) && Object.assign(home, { arrive }));
      page.W.herds = [madeHerd(page.W)];
      const comesTo = (there) => {
        home.arrive = there;
        page.at(ALL);
        page.at(look, look, 0, 200);
        return { ...page.view };
      };
      const [early, late] = [comesTo(1), comesTo(0)];
      assert.ok(late.dist > early.dist * 1.02 || late.dist < early.dist * 0.98, "the tree is of another size until then");
      /* and now they come, over 0.75 seconds, or at once where nothing moves */
      let was = late.dist;
      for (let i = 1; i <= 200; i++) {
        home.arrive = given.calm ? 1 : Math.min(1, i / 15);
        page.on();
        if (moves) assert.ok(Math.abs(page.view.dist - was) < Math.abs(late.dist - early.dist) / 4, `it goes from ${was} to ${page.view.dist} in one frame, of ${late.dist} to ${early.dist}`);
        was = page.view.dist;
      }
      for (const key of ["x", "z", "dist", "yaw", "pitch"]) assert.ok(Math.abs(page.view[key] - early[key]) < 1e-3, `${screen.slice(0, 2)}: ${key} is ${page.view[key]}, and with the streets there first ${early[key]}`);
    }
  });
}

test("there is a way on the land to every herd that the homepage's forest shows, to where its cows stand", async () => {
  for (const [name, seen] of [["no collars", []], ["loughton", collars("loughton", 3)], ["north", collars("north", 9)]]) {
    const { ways, W } = await hunting(SCREENS[2], seen);
    const { onLand } = await engine("story/walk-lines.js");
    const { xy } = await engine("util.js");
    assert.ok(ways.size, name);
    for (const [herd, way] of ways) {
      assert.ok(way, `${name}: no way to the herd at ${herd.q}`);
      const line = way.line.map((p) => xy(...p));
      assert.ok(line.every((p) => onLand(W, p)), `${name}: the way leaves the land`);
      assert.ok(Math.min(...herd.spots.map(({ at }) => Math.hypot(at[0] - line.at(-1)[0], at[1] - line.at(-1)[1]))) < 0.01, `${name}: it does not end at a cow`);
      assert.ok(Math.hypot(line.at(-1)[0] - line.at(-2)[0], line.at(-1)[1] - line.at(-2)[1]) * 111.2 < 250, `${name}: too far over the grass`);
      assert.equal(way.from, "Loughton station", `${name}: all of them are from one place, so that they can be compared`);
      const [low, high] = herd.town.slug === "loughton" ? [1000, 3000] : [6000, 8000];
      assert.ok(way.metres > low && way.metres < high, `${name}: ${way.metres} m`);
    }
  }
});

test("the nearest herd is the one that is gone to, however many there are of another", async () => {
  const { herd, way } = await hunting(SCREENS[2], [...collars("north", 12), ...collars("loughton", 3).map((c) => ({ ...c, serial: c.serial + 50 }))]);
  assert.equal(herd.town.slug, "loughton");
  assert.deepEqual([way.from, way.own, way.seen], ["Loughton station", true, true]);
  assert.equal((await hunting(SCREENS[2], [])).way.seen, false, "a pasture has cows as scenery with no collar");
  const { view, ways } = await hunting(SCREENS[2], [...collars("north", 12), ...collars("loughton", 3)]);
  const far = view.herds().map((h) => ways.get(h).metres);
  assert.equal(far.length, 2);
  assert.ok(far[0] < far[1], "and the others come after it");
  const { wayTo } = await engine("story/hunt.js");
  /* and each cow of a herd is as far as the way to her is, the nearest first */
  const { way: { cows, metres } } = await hunting(SCREENS[2], collars("loughton", 3));
  assert.equal(cows.length, 3);
  assert.equal(new Set(cows.map(({ serial }) => serial)).size, 3);
  assert.deepEqual(cows.map((cow) => cow.metres), cows.map((cow) => cow.metres).sort((a, b) => a - b));
  assert.equal(cows[0].metres, metres);
  assert.deepEqual((await hunting(SCREENS[2], [])).way.cows, [], "no cow is made up where none was reported");
  const north = (await hunting(SCREENS[2], collars("north", 9))).herd;
  const [, , there] = COW_WAYS;
  assert.equal(wayTo(COW_WAYS, north).metres, there.metres, "one that the map shows on another field is as far as its own pasture is");
  assert.equal(wayTo([{ ...there, metres: undefined }], north).metres, null, "and has no distance where that is not known");
});

test("each cow is as far as her own collar is, however few of them are drawn, and the way goes to the one that is drawn nearest to the nearest", async () => {
  const { xy, lonLat } = await engine("util.js");
  const { METRE } = await engine("plan.js");
  const line = COW_WAYS[1].line.map((p) => xy(...p));
  // as far along the way as to where it comes nearest to that place, looked for step by step, and then straight there
  const metres = ([x, y]) => {
    let [best, gone, long] = [Infinity, 0, 0];
    line.slice(1).forEach((b, i) => {
      const a = line[i];
      const piece = Math.hypot(b[0] - a[0], b[1] - a[1]);
      for (let k = 0; k <= 200; k++) {
        const d = Math.hypot(a[0] + ((b[0] - a[0]) * k) / 200 - x, a[1] + ((b[1] - a[1]) * k) / 200 - y);
        if (d < best) [best, long] = [d, gone + (piece * k) / 200 + d];
      }
      gone += piece;
    });
    return long / METRE;
  };
  // Twenty of them, the furthest first, over the whole of the pasture and not in the order of how far they are.
  const [x, y] = xy(...PASTURES.loughton);
  const seen = Array.from({ length: 20 }, (_, i) => [x + Math.cos(i * 2.4) * (2 - i * 0.09), y + Math.sin(i * 2.4) * (2 - i * 0.09)]).map((p, i) => ({ lon: lonLat(...p)[0], lat: lonLat(...p)[1], serial: 100 + i }));
  const { herd, way } = await hunting(SCREENS[2], seen);
  assert.ok(herd.spots.length < seen.length, `${herd.spots.length} are drawn`);
  const real = new Map(seen.map((c) => [c.serial, metres(xy(c.lon, c.lat))]));
  assert.ok(Math.max(...real.values()) - Math.min(...real.values()) > 100, "they are not all as far");
  assert.deepEqual(way.cows.map(({ serial }) => serial), [...real].sort((a, b) => a[1] - b[1]).map(([serial]) => serial), "all of them, the nearest first");
  for (const { serial, metres, at } of way.cows) {
    assert.ok(Math.abs(metres - real.get(serial)) < 3, `cow ${serial}: ${metres} for ${real.get(serial)}`);
    const { lon, lat } = seen.find((c) => c.serial === serial);
    assert.ok(Math.hypot(at[0] - lon, at[1] - lat) < 1e-6, `cow ${serial} is where her collar is`);
  }
  assert.equal(way.metres, way.cows[0].metres);
  const [first, end] = [xy(...way.cows[0].at), xy(...way.line.at(-1))];
  const off = (p) => Math.hypot(p[0] - first[0], p[1] - first[1]);
  assert.ok(Math.abs(off(end) - Math.min(...herd.spots.map(({ at }) => off(at)))) < 1e-6);
});

test("once other herds have come the camera goes to the first of those", async () => {
  const { world: land, view, herd } = await hunting(SCREENS[2], collars("loughton", 3));
  assert.equal(view.herd(), herd);
  const [other] = await herdsAt(collars("loughton", 5));
  herd.going = true;
  land.herds.push(other);
  assert.equal(view.herd(), other, "the old one shrinks away");
  land.herds.splice(0, land.herds.length - 1);
  assert.equal(view.herd(), other);
  land.herds.splice(0);
  assert.equal(view.herd(), undefined);
});

test("the cows are searched for with all of the forest in view, and the camera then comes in once, with the line, to all of the way and the herd", async () => {
  for (const screen of SCREENS) {
    const { herd, view, route, land, at, pr, clear } = await hunting(screen, [...collars("loughton", 3), ...collars("north", 9)]);
    const name = `${screen[0]}x${screen[1]}`;
    const run = route.runs.flat();
    const far = at(0);
    for (const p of land) assert.ok(inside(pr(...p), clear, 1), `${name}: some of the forest is out of view`);
    assert.deepEqual([far.search.known, far.search.picked, far.trail.head], [false, false, 0]);
    const found = at(0.2);
    assert.deepEqual([found.search.known, found.search.picked], [true, false]);
    assert.deepEqual(found.to, far.to, `${name}: it moves before the herds have been seen`);
    assert.equal(view.herds().length, 2);
    for (const h of view.herds()) assert.ok(inside(pr(h.q[0], 0, h.q[1]), clear), `${name}: a herd is out of view`);
    let was = { head: 0, dist: far.to.dist };
    for (let k = 0.3; k <= 1.0001; k += 0.02) {
      const { to, trail: { head } } = at(k);
      assert.ok(head >= was.head, `${name}: the line goes back at ${k}`);
      assert.ok(to.dist <= was.dist + 1e-6, `${name}: the camera goes out again at ${k}`);
      was = { head, dist: to.dist };
      const [x, y] = run.find((p) => p[2] >= head) || run.at(-1);
      assert.ok(inside(pr(x, 0, y), clear), `${name}: the head of the line is out of view at ${k.toFixed(2)}`);
    }
    const end = at(1);
    assert.ok(Math.abs(end.trail.head - route.long) < 1e-6);
    assert.ok(end.to.dist > 40, `${name}: it goes in among the cows, ${end.to.dist}`);
    for (const p of [...run, ...herd.spots.map((s) => s.at)]) assert.ok(inside(pr(p[0], 0, p[1]), clear), `${name}: some of the way is out of view at the end`);
  }
});

test("a reader who wants no movement, or has stopped it, has all of the forest with the herds and the way to the nearest at once", async () => {
  for (const screen of SCREENS) for (const [calm, all] of [[true, false], [false, true]]) {
    const { view, route, land, at, pr, clear } = await hunting(screen, [...collars("loughton", 3), ...collars("north", 9)], calm, all);
    const [first, last] = [at(0), at(1)];
    assert.deepEqual(first.to, last.to);
    assert.equal(first.trail.head, route.long);
    assert.deepEqual([first.search.known, first.search.picked], [true, true]);
    for (const p of [...land, ...route.runs.flat().map(([x, y]) => [x, 0, y]), ...view.herds().map(({ q }) => [q[0], 0, q[1]])]) assert.ok(inside(pr(...p), clear, 1), `${screen[0]}x${screen[1]}: ${p}`);
  }
});

test("with no way to any herd the camera stays over all of the forest", async () => {
  const { stops } = await engine("story/stops.js");
  const [w, h, insets] = SCREENS[4];
  const { fit } = lens(SCREENS[4]);
  const W = Object.assign(Object.create(await forest()), { herds: [] });
  const land = W.towns.flatMap((t) => t.poly.filter((_, i) => i % 6 === 0).map((p) => [p[0], 0, p[1]]));
  const view = stops({ W, size: () => ({ w, h }), phone: () => false, cam: { fov: 24 }, tilt: () => 0.9, fit, within: (_, work) => work(), insets: () => insets, walk: () => null, arrived: () => 1, everything: () => land });
  const at = (k) => { const to = {}; const look = { herd: true, yaw: -0.25, hunt: { pitch: 0.75, share: [0.62, 0.56], out: {}, known: true, picked: true } }; return { to, ...view.aim(to, [[look, k, insets], [look, k, insets], 0]) }; };
  assert.deepEqual(at(1).to, at(0).to);
  assert.equal(at(1).trail, null);
  assert.equal(at(1).search.picked, false);
});

test("until the ways have come the herds are found all the same, the forest's own first and with no distance, and none has a sign with nothing on it", async (t) => {
  const land = await forest();
  const { madeHerd } = await engine("story/hunt.js");
  const herds = [{ ...madeHerd(land), scale: 1 }, ...(await herdsAt([])).map((herd) => ({ ...herd, scale: 1 }))];
  const screen = SCREENS[4];
  const { tale, scene, seen } = await telling(t, Object.assign(Object.create(land), { herds }), screen, false, { herdSign: (metres) => ({ icon: "cow.png", text: metres === null ? "" : `${metres} m` }) });
  tale.ready({ fleet: [] });
  const search = [{ herd: true, yaw: -0.25, hunt: { pitch: 0.75, share: [0.62, 0.56], out: {}, known: true, picked: false } }, 0.2, screen[2]];
  const signs = async () => {
    const to = {};
    tale.look({ mix: [search, search, 0], names: 0 });
    tale.aim(to);
    seen.aim(to);
    for (let i = 0; i < 20; i++) { tale.step(0.1, 1, to.dist); await new Promise((done) => setTimeout(done, 1)); }
    let up = 0;
    scene.traverse((o) => { if (o.isSprite && o.visible) up++; });
    return up;
  };
  assert.equal(await signs(), 0);
  const [first, ...others] = tale.herds();
  assert.deepEqual([first.metres, first.seen, first.cows.map(({ serial, metres }) => [serial, metres])], [null, true, [0, 1, 2, 3, 4].map((i) => [`made-${i}`, null])]);
  assert.deepEqual(others.map(({ metres, seen: reported, cows }) => [metres, reported, cows.length]), herds.slice(1).map(() => [null, false, 0]));
  assert.equal(tale.herds()[0], first, "the same for as long as nothing changes");
  tale.ways(COW_WAYS);
  assert.ok(await signs() >= 2, "each has its sign once there is a way to it");
  const [near] = tale.herds();
  assert.ok(near.metres > 1000 && near.cows.every(({ metres }) => metres === near.metres), `${near.metres} m`);
});

test("a herd's sign lies to the right of it, moves aside for the edge of the screen, and is lifted clear of the one below", async () => {
  const { leans, lifts } = await engine("story/signs.js");
  /* how much of a card 400 of its own pixels wide, 0.4 of the screen's to each, is to the right of its pointer */
  const right = (room) => (1 - leans(400, 0.4, room)) * 160;
  assert.ok(right(500) > 130, "to the right of it");
  assert.ok(right(90) <= 90 + 1e-9, "no further than there is room");
  assert.ok(right(0) > 0, "but its pointer stays under it");
  assert.equal(lifts(60, 0.4), 0);
  assert.equal(lifts(-20, 0.4), 0, "one that is further down does not need it");
  assert.ok(lifts(20, 0.4) + 20 >= 32, "the whole card is clear of the next");
});

// The app's own route to a place as js/renderer.js strokes it, its halo and then its line, on a canvas with one pixel to each of the screen's.
function appRoute(theme) {
  const strokes = [];
  let dash = [];
  const ctx = new Proxy({}, { get: (on, key) => ({ setLineDash: (d) => { dash = [...d]; }, stroke: () => strokes.push({ colour: on.strokeStyle, wide: on.lineWidth, dash, cap: on.lineCap }) })[key] || on[key] || (() => {}) });
  const target = {};
  const context = vm.createContext({
    window: { addEventListener() {} }, document: { addEventListener() {} }, console, performance, ICON_PATHS: {}, els: {}, COMMUNITY_MOVED_COPY: {}, ForestFindsTheme: { resolved: () => theme, onChange() {} },
    state: { routingGraphReady: true }, pixelRatio: () => 1, worldToScreen: (p) => p, canGuideToPlaces: () => true, selectedCompassTarget: () => target,
  });
  for (const file of ["js/categories.js", "js/renderer.js"]) vm.runInContext(fs.readFileSync(path.join(ROOT, file), "utf8"), context, { filename: file });
  Object.assign(context, { selectedRouteIsFallback: () => false, selectedRoutePoints: () => [{ x: 0, y: 0 }, { x: 90, y: 0 }] });
  context.drawSelectedRoute(ctx);
  return strokes;
}

test("the way to the cows has the colours and the dashes of the app's own route", async () => {
  const { ROUTE } = await engine("story/hunt.js");
  const { DASHES } = await engine("story/walks.js");
  const hex = (colour) => `#${colour.match(/[\d.]+/g).slice(0, 3).map((v) => Number(v).toString(16).padStart(2, "0")).join("")}`;
  const looks = ["light", "dark"].map(appRoute);
  for (const strokes of looks) assert.equal(strokes.length, 2);
  assert.deepEqual(looks.map(([, line]) => hex(line.colour)), ROUTE);
  assert.deepEqual(looks.map(([, line]) => line.wide / 2), DASHES.ink);
  assert.deepEqual(looks.map(([halo]) => halo.wide / 2), DASHES.edge);
  for (const { dash: [on, off], cap } of looks.flat()) assert.deepEqual([on, on + off, cap], [DASHES.long, DASHES.apart, "round"]);
});

test("collars that are in none of the pastures on this land leave the forest its own cows, and You stands where the way begins", async () => {
  const { hosted } = await engine("story/story.js");
  globalThis.document = { createElement: paper };
  try {
    let seen = [{ lon: -0.14, lat: 51.652, serial: 1 }];
    const host = hosted({ cows: () => seen, you: () => null });
    assert.deepEqual(host.cows(), []);
    seen = [...seen, ...collars("loughton", 1)];
    assert.deepEqual(host.cows(), seen);
    assert.equal(host.you(), null);
    host.stand({ lon: 0.05, lat: 51.64 });
    assert.deepEqual(host.you(), { lon: 0.05, lat: 51.64 });
  } finally {
    delete globalThis.document;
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
    fillText: (text) => { canvas.said = text; },
  };
  canvas.getContext = () => new Proxy(own, { get: (o, name) => (name in o ? o[name] : () => ({ addColorStop() {} })), set: () => true });
  return canvas;
}
const within = (x, y, ring) => ring.reduce((is, [a, b], i) => { const [c, d] = ring.at(i - 1); return b > y !== d > y && x < ((c - a) * (y - b)) / (d - b) + a ? !is : is; }, false);
const beside = (x, y, a, b) => { const l = (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2 || 1; const u = Math.max(0, Math.min(1, ((x - a[0]) * (b[0] - a[0]) + (y - a[1]) * (b[1] - a[1])) / l)); return Math.hypot(x - a[0] - u * (b[0] - a[0]), y - a[1] - u * (b[1] - a[1])); };

test("under the homepage's words on a phone only the towns whose names fit are named: none on the land, and no pointer over another", async () => {
  const W = await forest();
  const [{ names }, { story }, { view }] = await Promise.all(["names.js", "story/story.js", "field.js"].map(engine));
  const { few } = story({ W, london: noLondon(), host: { within: (insets, work) => work() }, canvas: { style: {} } });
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
  for (const name of ["oak.webp", "walk-badges.webp"]) assert.ok(pictures.some((picture) => picture.name === name), `${name} is there`);
  assert.deepEqual(pictures.filter(({ bytes, height }) => height > maxHeight || bytes > maxFileBytes), []);
  const total = pictures.reduce((sum, { bytes }) => sum + bytes, 0);
  assert.ok(total <= maxTotalBytes, `${total} bytes together, over ${maxTotalBytes}`);
});

test("the app's stand-in for the story answers everything that the story does for the map", async () => {
  const W = await forest();
  const quiet = (await engine("story/quiet.js")).story();
  const { story } = await engine("story/story.js");
  const real = story({ W, london: noLondon(), host: { within: (insets, work) => work() }, canvas: { style: {} } });
  // The app's buses have no kerb to keep to.
  assert.deepEqual([quiet.kerb, typeof real.kerb], [null, "function"]);
  for (const [name, value] of Object.entries(quiet)) if (name !== "kerb") assert.equal(typeof real[name], typeof value, name);
  // And the other way round: all that the stand-in leaves out is what only the homepage asks for. (Object.keys reads no getter.)
  assert.deepEqual(Object.keys(real).filter((name) => !(name in quiet)), ["wake", "ahead", "look", "rested", "aim", "drop", "few", "first", "light", "walks", "stroll", "ways", "sights", "veterans", "herds", "far", "cheer", "met", "stops", "signed", "tag", "point", "streets"]);
});

test("every stop of the story has a view to go to, on a phone and on a desktop", async () => {
  const W = await forest();
  const { stops, PARTS } = await engine("story/stops.js");
  const { laid } = await engine("story/walk-lines.js");
  const [walked] = handed().map((walk) => laid(W, walk));
  for (const [w, h] of [[390, 800], [1440, 856]]) {
    let fitted = 0;
    const view = stops({
      W,
      size: () => ({ w, h }),
      phone: () => w < 800,
      cam: { fov: 24 },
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
      walk: () => walked,
      insets: () => null,
      arrived: () => 1,
      veterans: VETERANS,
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
    assert.deepEqual(at(LOOKS.tag, 1).to, at(LOOKS.tag, 0).to, "the camera is at rest at the tagged tree");
    assert.equal(at(LOOKS.train, 0.5).riding.r.n, "main");
    assert.ok(at(LOOKS.train, 1).riding.d !== at(LOOKS.train, 0).riding.d, "the train goes as the page is scrolled");
  }
});

test("the forest wakes once it covers the still picture: town after town hops from the south to the north, its name comes out after it, and it is over within two seconds", async (t) => {
  inPage(t);
  const W = await forest();
  const { story } = await engine("story/story.js");
  // `wakes`: what the page asks for, `calm`: no movement wanted. Gives when each town hopped, when its name came, and when the page was told.
  async function morning({ wakes = true, calm = false }) {
    let covered = false;
    let now = 0;
    let told = null;
    const [hops, names] = [new Map(), new Map()];
    const tale = story({
      W, london: noLondon(), host: { within: (_, work) => work(), onError() {} }, canvas: { style: {} }, groups: W.towns.map(() => new T.Group()), scene: new T.Scene(), night: { value: 0 }, changed() {},
      cam: lens(SCREENS[0]).cam, size: () => ({ w: 390, h: 664 }), phone: () => true, calm: () => calm, dive: { on: false }, covers: () => covered, hop: (town) => hops.set(town, now),
    });
    tale.wake(wakes).then((done) => (told ??= [done, now]));
    const go = async (seconds) => {
      for (const end = now + seconds; now < end - 1e-6;) {
        now += 0.02;
        tale.step(0.02, 1, 400);
        await null;
        for (const town of W.towns) if (tale.called(town) && !names.has(town)) names.set(town, now);
      }
    };
    await go(1);
    const before = { told, asleep: tale.asleep, hops: hops.size, names: names.size };
    covered = true;
    await go(3);
    return { before, told, hops, names, waking: tale.waking };
  }
  const south = [...W.towns].sort((a, b) => b.c[1] - a.c[1]).map((town) => town.slug);
  const { before, told, hops, names, waking } = await morning({});
  assert.deepEqual(before, { told: null, asleep: true, hops: 0, names: 0 }, "nothing stirs while the picture can still be seen");
  assert.ok(told[0] && told[1] < 1.05, "the page is told at once when it is covered");
  assert.deepEqual([...hops.keys()].map((town) => town.slug), south);
  for (const town of W.towns) assert.ok(names.get(town) > hops.get(town), `${town.slug}'s name comes after it`);
  assert.ok(Math.max(...names.values()) < 2.2 && !waking, "about a second and a half, and then no more");
  for (const how of [{ wakes: false }, { calm: true }]) {
    const { before, told, hops } = await morning(how);
    assert.ok(!before.asleep && before.names === W.towns.length && told[0] && !hops.size, JSON.stringify(how));
  }
});

/* the forest over its picture, with "You" at `at` from `known` seconds on, and what hops when. `until`: what the page says as long as "You" may still come, `is`: the reader's and the page's state */
async function landing(t, { at = [0.0733, 51.6494], known = 0, until = () => true, is = {}, lasts = 6 } = {}) {
  inPage(t);
  const [W, { story }, { xy }] = await Promise.all([forest(), engine("story/story.js"), engine("util.js")]);
  for (const m of W.marks) Object.assign(m, { speed: 0, pop: 1, bounce: m.bounce ?? 1 });
  const { cam } = lens(SCREENS[0]);
  const [x, y] = xy(...at);
  cam.position.set(x, 200, y + 60);
  cam.lookAt(x, 0, y);
  cam.updateMatrixWorld();
  const [hops, kicks, names] = [[], [], new Map()];
  let [now, lands] = [0, null];
  const tale = story({
    W, london: noLondon(), host: { within: (_, work) => work(), onError() {}, insets: () => ({}), stirs: () => is.start ?? true, stopped: () => !!is.stopped }, canvas: { style: {} }, groups: W.towns.map(() => new T.Group()),
    scene: new T.Scene(), night: { value: 0 }, changed() {}, cam, size: () => ({ w: 390, h: 664 }), phone: () => true, calm: () => !!is.calm, dive: { on: false }, covers: () => true, hop: (town, trees, jump, kick, from) => hops.push({ town, now, jump, from }),
  });
  tale.drop.turn("reader");
  tale.wake(true, until && (() => until(now)));
  const foot = new T.Vector3(x, 0, y);
  while (now < lasts) {
    now += 0.02;
    is.at?.(now, is);
    const before = W.marks.map((m) => m.speed);
    tale.step(0.02, 1, 400);
    W.marks.forEach((m, i) => { if (m.speed !== before[i]) kicks.push({ m, now }); });
    const pose = now >= known ? tale.drop.step(0.02, foot, 8, 0.5, "0, 0, 0") : null;
    if (lands === null && pose && !pose.waits && pose.hit >= 0) lands = now;
    for (const town of W.towns) if (tale.called(town) && !names.has(town)) names.set(town, now);
  }
  return { W, hops, kicks, names, lands, from: [x, y], waking: tale.waking };
}
const byTime = (hops) => hops.map(({ town }) => town.slug);
const southFirst = (W) => [...W.towns].sort((a, b) => b.c[1] - a.c[1]).map((town) => town.slug);

test('where "You" comes down sets the forest off: the wave runs out from there over all of it in half a second to a second, the nearest first, and each name comes out as it has passed', async (t) => {
  const { W, hops, kicks, names, lands, from, waking } = await landing(t);
  assert.ok(lands < 1.4, `it lands after ${lands} s`);
  assert.equal(new Set(byTime(hops)).size, W.towns.length);
  assert.equal(hops.length, W.towns.length, "once each");
  assert.ok(hops[0].now - lands < 0.05, "at once where it lands");
  assert.deepEqual([hops[0].town.slug, hops[0].from], ["loughton", from]);
  const last = hops.at(-1).now - lands;
  assert.ok(last >= 0.5 && last <= 1, `it is ${last} s on its way`);
  const nearest = (town) => (town.slug === "loughton" ? 0 : Math.min(...town.poly.map(([x, y]) => Math.hypot(x - from[0], y - from[1]))));
  hops.slice(1).forEach(({ town }, i) => assert.ok(nearest(town) >= nearest(hops[i].town) - 1e-6, `${town.slug} is further off than ${hops[i].town.slug}`));
  for (const { town, now } of hops) assert.ok(names.get(town) > now && names.get(town) < now + 0.3, `${town.slug}'s name`);
  /* each landmark by itself, as the wave comes to it */
  const first = new Map();
  for (const { m, now } of kicks) if (!first.has(m)) first.set(m, now);
  assert.equal(first.size, W.marks.filter((m) => m.bounce).length);
  const far = (m) => Math.hypot(m.stand[0] - from[0], m.stand[1] - from[1]);
  const [near, off] = [Math.min(...W.marks.map(far)), Math.max(...W.marks.map(far))];
  assert.ok(first.get(W.marks.find((m) => far(m) === near)) - lands < 0.15);
  assert.ok(first.get(W.marks.find((m) => far(m) === off)) - lands > 0.5);
  assert.ok(!waking);
});

test('the forest waits no longer than about a second for a "You" that does not come, and not at all where none can, and wakes up from the south then', async (t) => {
  for (const [how, from, to] of [
    [{ until: null, known: 99 }, 0, 0.2],
    [{ until: () => false, known: 99 }, 0, 0.2],
    [{ known: 99 }, 1.2, 1.4],
    [{ until: (now) => now < 0.5, known: 99 }, 0.5, 0.7],
  ]) {
    const { W, hops } = await landing(t, how);
    assert.deepEqual(byTime(hops), southFirst(W));
    assert.ok(hops[0].now >= from && hops[0].now <= to, `${JSON.stringify(how)} at ${hops[0].now}`);
  }
  /* the movement stopped, or the reader on the way on, while it is waited for or on its way down already */
  for (const known of [99, 0]) for (const [what, state] of [["stopped", (is) => { is.stopped = true; }], ["gone on", (is) => { is.start = false; }]]) {
    const is = { at: (now, is) => { if (now > 0.4) state(is); } };
    const { W, hops, kicks, names, waking } = await landing(t, { known, is, until: () => is.start !== false });
    assert.deepEqual([hops.length, kicks.length, waking], [0, 0, false], `${what}: nothing shakes`);
    assert.ok(names.size === W.towns.length && Math.max(...names.values()) < 0.5, `${what}: all the names are there`);
  }
  /* and as much so where that was while the forest was still coming in over its picture, before anything was waited for */
  for (const known of [99, 0]) for (const [what, is] of [["stopped", { stopped: true }], ["gone on", { start: false }]]) {
    const { W, hops, kicks, names, waking } = await landing(t, { known, is, until: () => is.start !== false });
    assert.deepEqual([what, hops.length, kicks.length, waking], [what, 0, 0, false], "nothing shakes from the first frame on");
    assert.ok(names.size === W.towns.length && Math.max(...names.values()) < 0.1, `${what}: all the names are there`);
  }
  const { hops } = await landing(t, { is: { calm: true } });
  assert.equal(hops.length, 0, "with no movement wanted all stands");
});

test('a "You" that lands on a forest that is awake sets off one smaller wave from there, and none for a reader who has gone on', async (t) => {
  const { W, hops, lands, names } = await landing(t, { known: 3, lasts: 9 });
  const [woke, later] = [hops.slice(0, 12), hops.slice(12)];
  assert.deepEqual(byTime(woke), southFirst(W));
  assert.deepEqual([later.length, later[0].town.slug], [12, "loughton"]);
  assert.ok(later[0].now >= lands && later.at(-1).now - lands <= 1);
  assert.ok(later.every(({ jump }) => jump > 0 && jump < woke[0].jump * 0.6));
  assert.ok(Math.max(...names.values()) < 3.2, "the names have been there since it woke up");
  const gone = await landing(t, { known: 3, lasts: 9, is: { at: (now, is) => { is.start = now < 3.5; } } });
  assert.ok(gone.lands > 3.5);
  assert.equal(gone.hops.length, 12);
});

test("the tagged oak is asked for when it is first wanted, and again if it did not come, and the forest goes on without it and asks for no badges of the walks", async (t) => {
  const asked = [];
  let signal = false;
  // Pictures as a browser has them: for a texture an element that says when it has loaded, and for the others one that is decoded.
  globalThis.document = { createElement: paper, createElementNS: () => {
    const hears = {};
    return { width: 460, height: 597, addEventListener: (name, f) => { hears[name] = f; }, removeEventListener() {}, set src(url) { asked.push(path.basename(url)); const ok = signal; setImmediate(() => hears[ok ? "load" : "error"].call(this, new Error("no signal"))); } };
  } };
  globalThis.Image = class { set src(url) { asked.push(path.basename(url)); } decode() { return signal ? Promise.resolve() : Promise.reject(new Error("no signal")); } };
  t.after(() => { delete globalThis.document; delete globalThis.Image; });
  const W = await forest();
  const { story } = await engine("story/story.js");
  const errors = [];
  const groups = W.towns.map(() => new T.Group());
  const tale = story({
    W, london: noLondon(), host: { within: (_, work) => work(), onError: (error) => errors.push(error) }, canvas: { style: {} }, groups, scene: new T.Scene(), night: { value: 0 }, changed() {}, reframe: () => false, art: { texture: () => new T.Texture() },
    cam: lens(SCREENS[0]).cam, size: () => ({ w: 390, h: 664 }), phone: () => true, calm: () => false, dive: { on: false }, covers: () => true, hop() {},
  });
  const planted = () => groups.some((group) => group.children.length > 0);
  // `far`: how far the page is on its way from one stop to the next. Gives what has been asked for by then.
  const go = async (from, to, far = 0) => {
    asked.length = 0;
    tale.look({ mix: [[LOOKS[from], 0], [LOOKS[to], 0], far] });
    await new Promise((done) => setTimeout(done, 10));
    return asked.sort().join();
  };
  const OAK = "oak.webp";
  tale.wake(false);
  tale.step(0.02, 1, 400);
  await new Promise((done) => setTimeout(done, 10));
  assert.equal(asked.sort().join(), OAK, "the oak comes once the forest is up");
  assert.equal(await go("news", "town"), "");
  assert.equal(await go("town", "trees"), "");
  assert.equal(await go("trees", "tag"), OAK, "it did not come, so it is asked for again on the way to it");
  assert.equal(await go("trees", "tag", 0.1), "", "and not with every step of the page");
  assert.deepEqual([errors, planted()], [[], false], "the forest is not given up for it");
  signal = true;
  assert.equal(await go("tag", "cows"), OAK);
  assert.equal(planted(), true);
  signal = false;
  assert.equal(await go("cows", "walks"), "", "the page's own card has the badge");
  signal = true;
  assert.equal(await go("tag", "cows"), "");
  assert.equal(await go("cows", "walks"), "", "what has come is not asked for again");
});

// Pictures that come only while there is a signal; `asked` has the name of each that is asked for.
function patchy() {
  const net = { asked: [], signal: false };
  globalThis.Image = class { set src(url) { net.asked.push(path.basename(url)); } decode() { return net.signal ? Promise.resolve() : Promise.reject(new Error("no signal")); } };
  return net;
}

test("a sign whose icon did not come stands without it, and the next signs ask for it again, once for all of them", async (t) => {
  inPage(t);
  document.createElement = lettered;
  const net = patchy();
  const { signs } = await engine("story/signs.js");
  const list = [[0, 0, 12], [9, 0, 7]].map(([x, y, n]) => ({ x, y, n, icon: "/assets/map-icons/oak.png" }));
  const widths = async () => {
    net.asked.length = 0;
    const flags = await signs(list, () => new T.Group(), 40, 0);
    for (let i = 0; i < 60; i++) flags.step(i / 20, 1, 1);
    const wide = flags.objects().map((o) => o.scale.x);
    flags.drop();
    return wide;
  };
  const bare = await widths();
  assert.deepEqual([bare.length, net.asked], [2, ["oak.png"]]);
  await widths();
  assert.deepEqual(net.asked, ["oak.png"]);
  net.signal = true;
  const whole = await widths();
  assert.deepEqual(net.asked, ["oak.png"]);
  assert.ok(whole.every((w, i) => w > bare[i] + 20), "with its icon each is wider");
  await widths();
  assert.deepEqual(net.asked, [], "what has come is not asked for again");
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

test("back over all of the forest the trains that were put away come again, though they are all in the picture", async () => {
  const { leader } = await engine("story/story.js");
  const other = { r: { n: "branch" }, d: 5, dir: 1, lane: 1, cars: [{}] };
  const lead = leader([other]);
  lead.alone(true, () => false, false);
  lead.drive(1);
  assert.equal(other.here, 0);
  /* the camera is far off before a frame has been drawn: every train is in the picture from then on */
  lead.alone(false, () => true, false);
  lead.far = true;
  for (let i = 0; i < 20; i++) lead.drive(0.05);
  assert.equal(other.here, 1);
});

test("a train that waits at a station stands as it came, and goes over to the other track as it draws away the other way", async () => {
  const { leader } = await engine("story/story.js");
  const train = { r: { n: "main" }, d: 21, dir: -1, lane: -1 };
  const lead = leader([train]);
  const go = (o, seconds) => { for (let t = 0; t < seconds; t += 0.05) { lead.hold(o); lead.drive(0.05); } };
  go({ r: { n: "main" }, d: 20 }, 3);
  assert.ok(Math.abs(train.d - 20) < 0.01);
  assert.deepEqual([train.dir, train.lane], [-1, -1], "it does not change tracks while it stands");
  go({ r: { n: "main" }, d: 22, way: 1 }, 0.3);
  assert.ok(train.lane > -1 && train.lane < 0, "nor in one jump");
  go({ r: { n: "main" }, d: 30, way: 1 }, 2);
  assert.equal(train.lane, 1);
});

test("a train that is ahead of the followed one and going its way turns back, and any other is left alone", async () => {
  const { leader } = await engine("story/story.js");
  const at = (n, d, dir) => ({ r: { n }, d, dir, lane: dir, v: 5, dwell: 1 });
  const [led, ahead, behind, meeting, branch] = [at("main", 100, -1), at("main", 80, -1), at("main", 110, -1), at("main", 90, 1), at("wanstead", 90, -1)];
  const lead = leader([led, ahead, behind, meeting, branch]);
  lead.hold({ r: { n: "main" }, d: 98, way: -1 });
  lead.drive(0.05);
  assert.deepEqual([ahead.dir, ahead.v, ahead.dwell], [1, 0, 0]);
  for (const [other, dir] of [[behind, -1], [meeting, 1], [branch, -1]]) assert.deepEqual([other.dir, other.v, other.dwell], [dir, 5, 1]);
});

test("near the far end of its line a followed Overground train leaves the other Overground line's train alone", async () => {
  const { leader } = await engine("story/story.js");
  const at = (n, len, d) => ({ r: { n, k: "over", len }, d, dir: 1, lane: 1, v: 5, dwell: 1 });
  /* going on, and waiting */
  for (const way of [1, undefined]) {
    const [led, other] = [at("chingford", 88, 82), at("barking", 65, 62)];
    const lead = leader([led, other]);
    lead.hold({ r: { n: "chingford" }, d: 82, way });
    lead.drive(0.05);
    assert.deepEqual([other.dir, other.v, other.dwell, !!other.through], [1, 5, 1, false]);
  }
});

test("while the followed train waits at Woodford no other comes to stand there: one that is there goes on, and the rest turn back before it", async () => {
  const { leader } = await engine("story/story.js");
  const { r, d } = (await journey(SCREENS[3])).look(LOOKS.woodford).riding;
  /* how trains.js runs one: it slows down for a station and stands there for a while, unless it is told to go through */
  const run = (o, dt) => {
    if (o.dwell > 0) { o.dwell -= dt; o.v = 0; return; }
    const was = o.d;
    const next = Math.min(99, ...(o.through ? [] : r.stops).map((s) => (s - o.d) * o.dir).filter((far) => far > 0.05));
    o.v = Math.min(21, 1.1 + next * 1.5, o.v + 9 * dt);
    o.d += o.dir * o.v * dt * 0.3;
    const at = r.stops.find((s) => (s - was) * o.dir > 1e-4 && (s - o.d) * o.dir <= 0.02);
    if (at !== undefined) Object.assign(o, { d: at, dwell: 1.3 });
    if (o.d < 0 || o.d > r.len) o.dir = o.d < 0 ? 1 : -1;
  };
  for (const way of [1, -1])
    for (const dir of [1, -1])
      for (let from = -60; from <= 60; from += 2.5) {
        const ours = { r, d, dir: way, lane: way, v: 0, dwell: 0 };
        const other = { r, d: d + from, dir, lane: dir, v: 5, dwell: 0 };
        const lead = leader([ours, other]);
        let beside = 0;
        for (let t = 0; t < 20; t += 0.05) {
          const was = other.d;
          lead.hold({ r, d });
          lead.drive(0.05);
          run(other, 0.05);
          assert.ok(Math.abs(other.d - was) < 0.5, "it goes there, in no jump");
          if (Math.abs(other.d - d) < 2.5) beside += 0.05;
        }
        assert.equal(ours.d, d);
        assert.ok(beside < 2.5, `one from ${from} going ${dir} is beside ours for ${beside.toFixed(1)} s of 20`);
      }
});

// The camera of the journey from Woodford to Loughton over the map's real land, on one of the screens above.
async function journey(screen) {
  const [W, { stops }] = await Promise.all([forest(), engine("story/stops.js")]);
  const [w, h, insets] = screen;
  const { cam, clear, aim, pr, fit } = lens(screen);
  const view = stops({ W, finds: FINDS, size: () => ({ w, h }), phone: () => w < 800, cam, fit, tilt: () => 0.9, insets: () => insets, within: (_, work) => work(), walk: () => null, arrived: () => 1, everything: () => [] });
  const look = (o, k = 0) => {
    const to = {};
    const found = view.aim(to, [[o, k, insets], [o, k, insets], 0]);
    aim(to);
    return { to, ...found };
  };
  /* the top of a painting this tall, which leans back towards us (`crown`, map.js) */
  const crown = ([x, y], tall) => {
    const v = new T.Vector3().setFromMatrixColumn(cam.matrixWorld, 1).multiplyScalar(0.55).add(new T.Vector3(0, 0.45, 0)).normalize().multiplyScalar(tall);
    return pr(x + v.x, v.y, y + v.z);
  };
  return { W, clear, pr, look, view, insets, crown };
}
const RIDE = { ride: [LOOKS.woodford, LOOKS.halt], rail: "main", between: ["Woodford", "Loughton"], yaw: [-0.35, -0.2], pitch: 0.5, dist: 46 };

// The page at 60 frames a second, as it flies in 1.5 seconds from one look to the next with the camera a little behind: at each, how much of its way the page has and the camera has, and what
// share of its full size a landmark is drawn at, on the spring that all of the buildings are on. `turns`: so many ms after setting off the page goes back to where it came from.
async function comes(screen, from, into, id, { turns = Infinity, long = 3000 } = {}) {
  const [{ W, view, insets }, { grows }, S] = await Promise.all([journey(screen), engine("story/grows.js"), engine("settings.js").then((all) => all.default || all.S || all.SETTINGS)]);
  const m = W.marks.find((v) => v.id === id);
  const damp = 2 * Math.sqrt(S.markStiff) * (1 - S.markBounce / 100);
  const [cam, by, rows] = [{}, grows(), []];
  let [speed, flown, a, b] = [0, 0, from, into];
  // How tall one is that is to be so many pixels tall from there.
  const units = (px, { dist }) => (px * 2 * Math.tan((12 * Math.PI) / 180) * dist) / screen[1];
  const end = {};
  const there = view.aim(end, [[into, 0, insets], [into, 0, insets], 0]);
  let whole = there.star?.tall || units(there.raised.find((v) => v.m === m).px, end);
  const [own, last] = [whole * 0.2, whole];
  let size = own;
  Object.assign(cam, view.view(from, 0, insets));
  const all = Math.abs(Math.log(cam.dist / view.view(into, 0, insets).dist)) || 1;
  // It has stood there for a second before that.
  for (let ms = -1000; ms < long; ms += 1000 / 60) {
    if (ms >= turns && b === into) [a, b, flown] = [into, from, 0];
    if (ms >= 0) flown = Math.min(1, flown + 1 / 60 / 1.5);
    const t = flown === 1 ? 0 : flown * flown * (3 - 2 * flown);
    const to = {};
    const { star, raised } = view.aim(to, flown === 1 ? [[b, 0, insets], [b, 0, insets], 0] : [[a, 0, insets], [b, 0, insets], t]);
    for (const k of ["x", "z", "dist"]) cam[k] += (to[k] - cam[k]) * (1 - Math.exp(-3.4 / 60));
    const known = raised.find((v) => v.m === m);
    if (known && !there.star) whole = units(known.px, cam);
    by.step(known && { share: known.share, tall: units(known.px, cam) }, star?.m === m ? star : null, 1 / 60);
    const goal = by.on ? by.size(own, 1) : own;
    for (let n = 0; n < 4; n++) {
      speed += ((goal - size) * S.markStiff - speed * damp) / 240;
      size += speed / 240;
    }
    if (ms >= 0) rows.push({ ms, flown, size: size / whole, drawn: size / last, left: Math.abs(Math.log(cam.dist / view.view(into, 0, insets).dist)) / all });
  }
  return rows;
}

for (const screen of SCREENS) test(`at ${screen[0]}x${screen[1]} a landmark that is told of grows as the camera comes to it, and is as large as it gets by the time its words do, before the camera is there`, async () => {
  const phone = Math.min(screen[0], screen[1]) < 500;
  const TOWN = { ...LOOKS.woodford, trace: 0 };
  for (const [from, into, id] of [[TOWN, LOOKS.statue, "churchill"], [TOWN, LOOKS.church, "church-all-saints"], ...(phone ? [[LOOKS.town, TOWN, "churchill"], [LOOKS.town, TOWN, "church-all-saints"]] : [])]) {
    const rows = await comes(screen, from, into, id);
    const said = rows.find((v) => v.flown >= 0.8);
    assert.ok(said.size > 0.95, `${id}: ${said.size.toFixed(2)} of its size as its words come`);
    assert.ok(said.left > 0.1, `the camera has ${said.left.toFixed(2)} of its way to go then`);
    assert.ok(rows.every((v) => v.size < Math.max(1.15, rows[0].size + 0.01)), `it does not go far past its size, but to ${Math.max(...rows.map((v) => v.size)).toFixed(2)}`);
    assert.ok(rows.every((v, i) => !i || Math.abs(v.drawn - rows[i - 1].drawn) < 0.1), "it never jumps");
    if (rows[0].size < 0.25) assert.ok(rows.find((v) => v.size > 0.6).ms - rows.find((v) => v.size > 0.25).ms > 80, "it is seen to grow");
    // The page turns round half way there.
    const back = await comes(screen, from, into, id, { turns: 700, long: 4000 });
    assert.ok(back.every((v, i) => !i || Math.abs(v.drawn - back[i - 1].drawn) < 0.1), "nor as the page turns round");
    // On a phone the two of them are large from all of the town as well.
    if (!phone || from !== TOWN) assert.ok(back.at(-1).size < 0.6, `${back.at(-1).size.toFixed(2)} of it is left`);
  }
});

test("on a phone the statue and the church grow as the train comes to Woodford, and are as large as they get before it stands", async () => {
  for (const screen of SCREENS.filter(([w, h]) => Math.min(w, h) < 500)) {
    const { look } = await journey(screen);
    const into = { ...RIDE, ride: [LOOKS.town, LOOKS.woodford], between: ["Loughton", "Woodford"] };
    const shares = (k) => look(into, k).raised.map((v) => v.share);
    assert.deepEqual(shares(0.4), []);
    assert.ok(shares(0.7).length === 2 && shares(0.7).every((v) => v > 0.2 && v < 0.8));
    assert.deepEqual(shares(0.9), [1, 1]);
    assert.deepEqual(look(LOOKS.woodford).raised.map((v) => v.share), [1, 1]);
    assert.deepEqual(look({ ...into, ride: [LOOKS.woodford, LOOKS.town] }, 0.9).raised, []);
  }
});

// The page over the real land, with a fleet that notes what it is told. `at` moves the page to so far between two looks and lets the camera come after it, for as many frames as asked.
// `calls` is what the fleet has heard, each with how far off the camera was and whether any of the railway was in view then.
async function cast(t, screen, { late = false, calm = false, fleet: plain, host = {}, halted = () => false } = {}) {
  inPage(t);
  const [W, { story }] = await Promise.all([forest(), engine("story/story.js")]);
  const [w, h, insets] = screen;
  const { cam, fit, aim } = lens(screen);
  const everything = () => W.towns.flatMap((town) => town.poly.map((p) => [p[0], 0, p[1]]));
  const [to, view, calls] = [{ x: 0, z: 0, yaw: 0, pitch: 0.7, dist: 330, free: 1 }, {}, []];
  const other = lens(screen);
  const line = W.routes.flatMap((r) => Array.from({ length: Math.ceil(r.len) }, (_, d) => W.where(r, d)));
  const railway = () => line.some(([x, z]) => { const q = new T.Vector3(x, 0, z).project(cam); return Math.abs(q.x) < 1 && Math.abs(q.y) < 1 && Math.abs(q.z) < 1; });
  const fleet = plain || { lead: null };
  const tale = story({
    W, london: noLondon(), host: { insets: () => insets, within: (_, work) => work(), veterans: VETERANS, ...host }, canvas: { style: {} }, groups: W.towns.map(() => new T.Group()), scene: new T.Scene(), night: { value: 0 }, changed() {}, to, cam, fit, everything, art: { texture: () => new T.Texture() },
    size: () => ({ w, h }), phone: () => w < 800, tilt: () => 0.9, calm: () => calm, dive: { on: false }, covers: () => true, hop() {}, larger() {}, reframe: () => { if (tale.on) tale.aim(to); return true; }, aim: (eye, v) => { other.aim(v); eye.copy(other.cam); },
  });
  const step = (share) => { for (const k of Object.keys(to)) view[k] = view[k] === undefined ? to[k] : view[k] + (to[k] - view[k]) * share; aim(view); tale.step(0.05, 1, view.dist, halted()); };
  step(1);
  if (!late) tale.ready({ fleet });
  const at = (a, b = a, far = 0, frames = 60) => {
    tale.look({ mix: [[a, 0, insets], [b, 0, insets], far] });
    for (let i = 0; i < frames; i++) step(calm ? 1 : 0.12);
    return told();
  };
  const told = () => calls.map(({ on }) => on);
  /* a frame in which the page has not moved */
  const on = () => step(calm ? 1 : 0.12);
  return { W, tale, at, on, step, calls, told, view, cam, ready: () => tale.ready({ fleet }) };
}
const ALL = { yaw: -0.62, pitch: 0.7, share: [0.98, 0.88, -0.02] };

test("the followed train has its journey to itself: one in the picture drives on out of it without a stop, one out of it is put away, and they are back only out of the picture", async () => {
  const { leader, alone } = await engine("story/story.js");
  const at = (look, next = look) => alone({ mix: [[look, 0], [next, 0], 0] });
  const waits = { box: [], train: ["main", "Leytonstone"] };
  assert.ok(at(waits) && at({ rail: "main", between: ["Leyton", "Leytonstone"] }, waits) && at({ ride: [waits, LOOKS.woodford], rail: "main", between: ["Leytonstone", "Woodford"] }));
  assert.ok(at(LOOKS.woodford) && at(RIDE) && at({ tagged: true, train: ["main", "Loughton"] }));
  assert.ok(!at(ALL) && !at({ veterans: true }));
  const W = await forest();
  const [main, over] = ["main", "barking"].map((n) => W.routes.find((r) => r.n === n));
  const fleet = [[main, 149], [main, 40], [over, 30], [over, 60]].map(([r, d]) => ({ r, d, dir: 1, lane: 1, v: 0, dwell: 2, cars: [{ d }] }));
  const [ours, far, near, off] = fleet;
  const seen = new Set([ours.cars[0], near.cars[0]]);
  const lead = leader(fleet);
  const all = () => fleet.map((f) => f.here ?? 1);
  lead.hold({ r: main, d: 149.4 }, false);
  lead.alone(true, (c) => seen.has(c), false);
  lead.drive(0.05);
  assert.deepEqual(all(), [1, 0, 1, 0]);
  assert.ok(near.through && !ours.through);
  seen.delete(near.cars[0]);
  lead.drive(0.05);
  assert.deepEqual(all(), [1, 0, 0, 0]);
  seen.add(off.cars[0]);
  lead.alone(false, (c) => seen.has(c), false);
  for (let i = 0; i < 20; i++) lead.drive(0.05);
  assert.deepEqual(all(), [1, 1, 1, 0], "one would come up in the middle of the picture");
  seen.clear();
  for (let i = 0; i < 20; i++) lead.drive(0.05);
  assert.deepEqual(all(), [1, 1, 1, 1]);
  // With no movement wanted they are gone at once, and there again at once. Where it has been stopped one in the picture fades.
  lead.alone(true, () => true, true);
  assert.deepEqual(all(), [1, 0, 0, 0]);
  lead.alone(false, () => true, true);
  assert.deepEqual(all(), [1, 1, 1, 1]);
  lead.alone(true, () => true, false);
  lead.drive(0.05, true);
  assert.ok(far.here > 0 && far.here < 1);
  for (let i = 0; i < 10; i++) lead.drive(0.05, true);
  assert.deepEqual(all(), [1, 0, 0, 0]);
  // From so far off that they are only marks on the land they fade as well, before the camera has come near.
  lead.alone(false, () => false, true);
  lead.alone(true, () => true, false);
  lead.far = true;
  for (let i = 0; i < 10; i++) lead.drive(0.05);
  assert.deepEqual(all(), [1, 0, 0, 0]);
});

test("the followed train, drawn large, goes cleanly under what crosses its line: no level bridge cuts it down, and the Overground's arches are open and high enough for it", async () => {
  const src = (names, file) => `export { ${names} } from './${file}';`;
  const { buildWorld, cuttings, sinking, rise, headroom, unbroken, CAR, BED } = await engine([src("buildWorld", "world.js"), src("cuttings, sinking", "bridges.js"), src("rise, headroom, unbroken", "rails.js"), src("CAR, BED", "constants.js")].join(""), { home: true });
  const W = buildWorld();
  cuttings(W);
  assert.equal(sinking(), 0);
  const [over, main] = ["barking", "main"].map((n) => W.routes.find((r) => r.n === n));
  const crossing = over.over.find((d) => Math.hypot(...W.where(over, d).map((v, i) => v - W.where(main, 154.6)[i])) < 0.5);
  assert.ok(crossing !== undefined, "the Central line passes under the Overground just before Leytonstone");
  /* the roof of a carriage with its boxes, drawn as large as on the homepage */
  const roof = BED + CAR.K * 0.56 * (0.34 + CAR.H + 0.13);
  assert.ok(headroom(0.56) + (rise(over, crossing) - 2.45) * 0.56 > roof + 0.1);
  const pieces = unbroken([crossing - 4, crossing - 2, crossing, crossing + 2, crossing + 4], over.over);
  assert.equal(pieces.length, 2, "the brick of the arches stops at each side of the line");
  assert.ok(pieces.flat().every((d) => Math.abs(d - crossing) > 1.5));
});

test("the buses come up once the camera is nearly at Leytonstone, not while it is on its way over the land, and stay as it leaves", async (t) => {
  const { tale, at } = await cast(t, SCREENS[0]);
  const waits = { box: [0.0055, 51.566, 0.0105, 51.5708], yaw: 0.5, pitch: 0.85, share: [0.27, 0.3], train: ["main", "Leytonstone"] };
  const up = () => tale.calls(() => true)();
  at(ALL);
  assert.equal(up(), false);
  at(waits, waits, 0, 3);
  assert.equal(up(), false, "the camera is still far off");
  at(waits);
  assert.equal(up(), true);
  at(waits, LOOKS.woodford, 0.5, 1);
  assert.equal(up(), true);
  at(LOOKS.woodford);
  assert.equal(up(), false);
});

test("a train of the other branch turns back before the followed one too, where both run on the same tracks", async () => {
  const { leader } = await engine("story/story.js");
  const W = await forest();
  const [main, branch] = ["main", "wanstead"].map((n) => W.routes.find((r) => r.n === n));
  const turned = (from, d) => {
    const fleet = [{ r: main, d: from, dir: -1, lane: -1, v: 5, dwell: 0 }, { r: branch, d, dir: -1, lane: -1, v: 5, dwell: 0 }];
    const lead = leader(fleet);
    lead.hold({ r: main, d: from, way: -1 }, false);
    lead.drive(0.05);
    return fleet[1].dir === 1;
  };
  // at Leyton, with the other one ten units ahead of it on the way to Leytonstone
  assert.ok(turned(main.len - 9, branch.len - 19));
  assert.ok(!turned(main.len / 2, branch.len - 19), "it is far from there");
});

test("on a phone the first view of Woodford has the station, the statue and the church, both large enough to be recognised", async () => {
  for (const screen of SCREENS.filter(([w, h]) => Math.min(w, h) < 500)) {
    const { W, clear: [left, top, right, bottom], pr, look, crown } = await journey(screen);
    const { to, raised } = look(LOOKS.woodford);
    assert.deepEqual(raised.map(({ m }) => m.id).sort(), ["church-all-saints", "churchill"]);
    const unit = (2 * Math.tan((12 * Math.PI) / 180) * to.dist) / screen[1];
    for (const { m, px } of raised) {
      assert.ok(px > 45, `${m.id} is ${px}px tall`);
      const [foot, head] = [pr(m.p[0], 0, m.p[1]), crown(m.p, px * unit)];
      assert.ok(foot[0] - px * 0.4 > left - 2 && foot[0] + px * 0.4 < right + 2 && head[1] > top - 4 && foot[1] < bottom + 2, `${screen.slice(0, 2)}: ${m.id} is cut off, from ${head} to ${foot}`);
    }
    const [x, y] = pr(...(({ p }) => [p[0], 0, p[1]])(W.stations.find((s) => s.n === "Woodford")));
    assert.ok(x > left + 20 && x < right - 20 && y > top + 30 && y < bottom - 30, `the train is at ${x},${y}`);
  }
});

test("a landmark that is shown stands in the middle of the foot of the clear part of the screen, and fills nearly all of its height", async () => {
  for (const screen of SCREENS) {
    const { W, clear: [left, top, right, bottom], pr, look, crown } = await journey(screen);
    for (const name of ["statue", "church"]) {
      const { star } = look(LOOKS[name]);
      const m = W.marks.find((mark) => mark.id === LOOKS[name].mark);
      assert.equal(star.m, m);
      const foot = pr(m.p[0], 0, m.p[1]);
      assert.ok(Math.abs(foot[0] - (left + right) / 2) < 1, `${name}: across, ${foot[0]}`);
      assert.ok(Math.abs(foot[1] - bottom) < 1, `${name}: its foot, ${foot[1]} for ${bottom}`);
      const share = (foot[1] - crown(m.p, star.tall)[1]) / (bottom - top);
      assert.ok(Math.abs(share - 0.94) < 0.005, `${name}: ${share} of the height`);
    }
    assert.equal(look(LOOKS.woodford).star, null);
  }
});

test("the ride leaves the view of Woodford, keeps its train in the clear part of the screen all the way, and comes to the view of Loughton, as it does the other way round", async () => {
  for (const screen of SCREENS) {
    const { clear: [left, top, right, bottom], pr, look, W } = await journey(screen);
    const [from, into] = [look(LOOKS.woodford), look(LOOKS.halt)];
    const near = (a, b, what) => { for (const k of ["x", "z", "yaw", "pitch", "dist"]) assert.ok(Math.abs(a[k] - b[k]) < 1e-6, `${what}: ${k}`); };
    near(look(RIDE, 0).to, from.to, "from Woodford");
    near(look(RIDE, 1).to, into.to, "to Loughton");
    let last = null;
    for (let k = 0; k <= 1.0001; k += 0.05) {
      const { to, part, riding } = look(RIDE, k);
      const [x, y] = W.where(riding.r, riding.d);
      const at = pr(x, 0, y);
      assert.ok(at[0] > left && at[0] < right && at[1] > top && at[1] < bottom + 8, `${screen[0]}px, ${k.toFixed(2)} of the way: ${at.map(Math.round)}`);
      /* evenly along the line, and no jump of the camera */
      if (last) {
        assert.ok(Math.abs(last.riding.d - riding.d - (from.riding.d - into.riding.d) / 20) < 0.01);
        assert.ok(Math.abs(Math.log(to.dist / last.to.dist)) < 0.35 && Math.abs(to.yaw - last.to.yaw) < 0.05, `the camera at ${k.toFixed(2)}`);
      }
      assert.ok(part.rail >= 0 && part.rail <= 1 && part.rail + part.stand > 0.99, "there is a train to be drawn large all the way");
      last = { to, riding };
      const back = look({ ...RIDE, back: true }, k);
      near(back.to, to, "the way back is the same way");
      assert.deepEqual([back.riding.d, back.riding.way], [riding.d, -riding.way]);
    }
  }
});

test("the train is where the ride has it from its first moment to its last, whatever the camera is coming from", async () => {
  const { view, insets } = await journey(SCREENS[0]);
  for (const from of [LOOKS.woodford, LOOKS.church]) {
    for (const t of [0, 0.02, 0.2, 0.5, 1]) {
      const here = [RIDE, 0.3, insets];
      const { riding } = view.aim({}, [t ? [from, 0, insets] : here, here, t]);
      assert.ok(riding && Math.abs(riding.d - view.aim({}, [here, here, 0]).riding.d) < 1e-9, `${t} of the way in`);
      assert.equal(riding.way, -1);
    }
  }
});

test("no main building is pushed further than two map units over the land by a railway before it changes places, or has changed them by four times nearer than all of the forest", async () => {
  const W = await forest();
  const all = await engine("export { pushed, sides } from './beside.js'; export { landmark, line, train, PAINTED } from './stature.js'; export { far, turns, TURNS } from './spots.js';");
  // How many pixels a map unit is with all of the forest in view and with one town, on a phone and on a wider screen.
  for (const [i, [far, framed]] of [[2.09, 7.8], [2.64, 26]].entries()) {
    const pushes = (m, near) => {
      const px = near * far;
      return all.pushed(all.sides(W, m.p, m.stand).near, m.p, (m.W * (m.scale || 1) * all.landmark(px, far, framed, m.life, m.small)) / 2, all.line(px, far, framed, all.PAINTED[i].rails), all.train(px, far, framed));
    };
    const main = W.marks.filter((m) => m.k !== "station" && all.far(m, all.landmark(far, far, framed)));
    const found = new Map(main.map((m) => [m.id, all.turns((near) => pushes(m, near))]));
    const hall = main.find((m) => m.id === "leyton-town-hall");
    assert.ok(pushes(hall, all.TURNS[0]) > 5, "the town hall would be");
    for (const m of main) assert.ok(found.get(m.id)[0] >= 4 || pushes(m, found.get(m.id)[0]) <= 2, m.id);
    assert.ok(pushes(hall, found.get("leyton-town-hall")[0]) < 3.5);
  }
});

test("a drag, a pinch or a wheel stays the page's own, and a tap opens the town under it", async () => {
  const W = await forest();
  const { story } = await engine("story/story.js");
  let free = false;
  const canvas = { style: {} };
  const tale = story({ W, london: noLondon(), host: { free: () => free, within: (insets, work) => work() }, canvas, reframe: () => false });
  const heard = [];
  const names = ["pointerdown", "pointerup", "pointercancel", "pointermove", "pointerleave", "wheel", "contextmenu", "gesturestart", "gesturechange", "gestureend"];
  const listeners = Object.fromEntries(names.map((name) => [name, () => heard.push(name)]));
  tale.guard(listeners, (x, y) => heard.push(`tap ${x},${y}`));
  const at = (offsetX, offsetY) => ({ offsetX, offsetY, pointerType: "touch" });
  tale.look({ mix: [] });
  assert.equal(canvas.style.touchAction, "manipulation", "a finger scrolls the page and two of them zoom it, over the forest as anywhere");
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
  tale.look({ mix: [] });
  assert.equal(canvas.style.touchAction, "none", "a map that is let loose has the fingers to itself");
});

test("a tree that has been checked swings and stretches on its spring, is itself again, and has its tag back once the coin has flown", async () => {
  const { cheer } = await engine("story/cheer.js");
  const uniforms = { sway: { value: 0 }, time: { value: 0 }, from: { value: new T.Vector2() }, kick: { value: 99 }, amp: { value: 0 }, pop: { value: 1 } };
  const mesh = { material: { uniforms } };
  const joy = cheer();
  /* how far the top of it is moved to the side, as the shader works that out */
  const top = () => uniforms.sway.value * Math.sin(uniforms.time.value * 1.3 + 3 * 0.35 + 4 * 0.2);
  assert.equal(joy.step(0.1, mesh, 3, 4, 2, false), false, "it stands until then");
  assert.equal(joy.tag(), 1);
  joy.start();
  const seen = [];
  let took = 0;
  while (joy.step(0.02, mesh, 3, 4, 2, false) && took < 10) {
    took += 0.02;
    seen.push(top());
  }
  assert.ok(Math.max(...seen) > 0.05 && Math.min(...seen) < -0.05, "to both sides");
  assert.ok(Math.max(...seen.slice(40).map(Math.abs)) < Math.max(...seen.map(Math.abs)) / 3, "and less and less");
  assert.ok(took < 3, "for a moment");
  assert.deepEqual([uniforms.sway.value, uniforms.amp.value, uniforms.pop.value, joy.tag()], [0, 0, 1, 1]);
  joy.start();
  joy.step(1, mesh, 3, 4, 2, false);
  assert.equal(joy.tag(), 0, "the tag is the coin meanwhile");
  joy.start();
  joy.step(0.02, mesh, 3, 4, 2, true);
  assert.deepEqual([uniforms.sway.value, uniforms.amp.value, uniforms.pop.value, joy.tag()], [0, 0, 1, 1], "with no movement wanted it stands");
});

test('"You" speeds up as it falls, is squashed as it lands with its shape springing back, and is over in time', async () => {
  const { fall, WHOLE, SHORT, WORD_END } = await engine("story/drop.js");
  for (const [how, most] of [[WHOLE, 1.8], [SHORT, 0.7]]) {
    const at = (t) => {
      const out = {};
      const more = fall(t, how, out);
      return { ...out, more };
    };
    assert.equal(at(0).up, 1, "it begins above the screen");
    assert.equal(at(0).dot, 0, "with no dot on the ground");
    const lands = how.gathers + how.falls;
    const steps = Array.from({ length: 10 }, (_, i) => at(how.gathers + (how.falls * i) / 10).up - at(how.gathers + (how.falls * (i + 1)) / 10).up);
    steps.slice(1).forEach((step, i) => assert.ok(step > steps[i], "each part of the way is faster than the one before"));
    assert.ok(Math.abs(at(lands).up) < 1e-9);
    const after = Array.from({ length: 200 }, (_, i) => at(lands + (how.settles * i) / 200));
    assert.ok(after.every(({ up }) => Math.abs(up) < 1e-9), "its point stays on the spot");
    const flat = after.map(({ high, wide }) => high / wide);
    assert.ok(Math.min(...flat) < 0.45, "it is squashed");
    assert.ok(Math.min(...after.map(({ high }) => high)) > 0.2, "but never to nothing");
    assert.ok(Math.max(...flat.slice(flat.indexOf(Math.min(...flat)))) > 1.15, "and springs up again");
    /* no jump at the moment that it lands, nor at the end */
    for (const key of ["high", "wide"]) assert.ok(Math.abs(at(lands - 1e-4)[key] - at(lands + 1e-4)[key]) < 0.02, key);
    const end = at(lands + how.settles - 1e-6);
    for (const key of ["high", "wide", "dot"]) assert.ok(Math.abs(end[key] - 1) < 0.02, `${key} is ${end[key]} at the end`);
    assert.ok(end.shade < 0.01 && end.more);
    assert.equal(at(lands + Math.max(how.settles, WORD_END) + 1e-6).more, false);
    assert.ok(how.falls + how.settles <= most + 1e-9);
  }
});

test('"You" comes up as its dot first, then its wording falls with the bubble, and the wording fades away to leave the dot', async () => {
  const { fall, WHOLE, SHORT, WORD_END } = await engine("story/drop.js");
  for (const how of [WHOLE, SHORT]) {
    const at = (t) => {
      const out = {};
      fall(t, how, out);
      return out;
    };
    const steps = Array.from({ length: 400 }, (_, i) => i * 0.005);
    const first = steps.find((t) => at(t).word > 0);
    assert.ok(first !== undefined, "the wording does show");
    assert.ok(at(first).dot >= 0.99, "the dot is whole before the wording shows");
    assert.ok(at(0.05).dot > 0 && at(0.05).word === 0, "the dot starts to come up with no wording on it");
    const lands = how.gathers + how.falls;
    assert.equal(at(lands - 1e-3).word, 1, "the wording is there as the bubble falls");
    assert.ok(at(lands + 0.01).word > 0.99, "and it is still there as it lands");
    assert.ok(at(lands + WORD_END).word < 0.01, "then it has faded away");
    const rest = Array.from({ length: 50 }, (_, i) => at(lands + WORD_END + i * 0.01));
    assert.ok(rest.every(({ word }) => word < 0.01), "and stays away");
    assert.ok(Math.abs(at(lands + WORD_END).dot - 1) < 0.02, "leaving the dot");
  }
});

test("in all twelve towns no cow stands in a pond or a lake, and no bush of a painted building grows out of one", async () => {
  const [W, { bushesOf }] = await Promise.all([forest(), engine("bushes.js")]);
  assert.equal(W.towns.length, 12);
  /* the fields' own cows, and a herd of collars in the middle of each field */
  const fields = require("../places-map/data/grazing-areas.json");
  const collars = fields.map((ring, i) => ({ serial: `c${i}`, lon: ring.reduce((sum, p) => sum + p[0], 0) / ring.length, lat: ring.reduce((sum, p) => sum + p[1], 0) / ring.length }));
  const herds = [...(await herdsAt([])), ...(await herdsAt(collars))];
  assert.ok(herds.length >= fields.length, `${herds.length} herds`);
  for (const herd of herds) for (const { at } of herd.spots) assert.ok(!W.inWater(...at, 0.03), `a cow at ${at} is in the water`);
  /* The buildings as the engine makes them. One faces the camera, so its bushes stand beside it along the camera's right */
  const [{ building }, { buildWorld }, T] = await Promise.all([engine("scenery.js"), engine("world.js"), import("three")]);
  const fresh = buildWorld();
  const [rx, ry] = [Math.cos(-0.3), -Math.sin(-0.3)];
  /* a painting's width for each height, from its file */
  const shaped = (file) => {
    const b = fs.readFileSync(path.join(ROOT, `data/places-map/${file}.webp`));
    const chunk = b.toString("ascii", 12, 16);
    if (chunk === "VP8X") return (1 + b.readUIntLE(24, 3)) / (1 + b.readUIntLE(27, 3));
    if (chunk === "VP8L") return (1 + (b.readUInt32LE(21) & 16383)) / (1 + ((b.readUInt32LE(21) >> 14) & 16383));
    return (b.readUInt16LE(26) & 16383) / (b.readUInt16LE(28) & 16383);
  };
  let grown = 0;
  const wet = [];
  for (const m of [...fresh.marks, ...fresh.locals]) {
    const sizes = { [m.pic]: [m.shape ?? shaped(m.pic), 1] };
    building(m, { art: { texture: () => new T.Texture() }, sizes, group: new T.Group(), night: { value: 0 }, wind: { time: { value: 0 }, sway: { value: 0 } }, inWater: fresh.inWater });
    const off = m.mesh.children[0]?.geometry.attributes.off;
    for (let n = 0; n < (off?.count ?? 0); n++) {
      const at = [m.q[0] + rx * off.getX(n), m.q[1] + ry * off.getX(n)];
      if (fresh.inWater(...at, 0.02)) wet.push(`${m.id} at ${at.map((v) => v.toFixed(2))}`);
      grown++;
    }
  }
  assert.deepEqual(wet, []);
  assert.ok(grown > 40, `${grown} bushes`);
});

// The rule for the app's 3D shapes at the page's stops (story/near.js), run on the whole list of buildings. `STAYS`: the three places the train waits at, as the page has them.
const STAYS = {
  Leytonstone: { box: [0.0055, 51.566, 0.0105, 51.5708], yaw: 0.5, pitch: 0.85, share: [0.27, 0.3], train: ["main", "Leytonstone"] },
  Woodford: { box: [0.0165, 51.601, 0.037, 51.617], yaw: -0.35, pitch: 0.55, train: ["main", "Woodford"] },
  Loughton: LOOKS.halt,
};
async function standsAt(W, screen, { calm = false, art = {}, walk = () => null, ...host } = {}) {
  const file = await engine("export { nearby, pictureOf } from './story/near.js'; export { stops } from './story/stops.js'; export { sheet, sites } from './platforms.js'; export { shapeSheet } from './shaped.js'; export { landmark, fullSize } from './stature.js'; export { default as SHAPES } from 'places-map:shapes';", { home: true });
  const [w, h, insets] = screen;
  const seen = lens(screen);
  const { cam } = seen;
  const phone = () => w < 800;
  const unit = h / (2 * Math.tan((cam.fov * Math.PI) / 360));
  const framed = (w - insets.left - insets.right) / 48;
  // as large as map.js has them
  const tall = (m, ppu) => m.H * file.landmark(ppu, unit / (phone() ? 900 : 390), framed, m.life, m.small) * (m.local ? file.fullSize(m, ppu, framed) : 1);
  const view = file.stops({ W, finds: FINDS, size: () => ({ w, h }), phone, tilt: () => 0.9, cam, fit: seen.fit, insets: () => insets, within: (_, work) => work(), everything: () => W.towns.flatMap((t) => t.poly.map((p) => [p[0], 0, p[1]])), arrived: () => 1, walk, calm: () => calm });
  const [asked, dropped, to] = [[], [], {}];
  const near = file.nearby({
    W, cam, to, tall, size: () => ({ w, h }), phone, calm: () => calm, framed: () => framed, rests: view.rests, within: (_, work) => work(), ways: () => [], covers: () => true, changed() {},
    aim: (eye, v) => { const was = cam.clone(); seen.aim(v); eye.copy(cam); if (eye !== cam) cam.copy(was); },
    art: { soon: ([id]) => { asked.push(id); return Promise.resolve(); }, drop: (id) => dropped.push(id), ...art }, ...host,
  });
  // The camera is over that look, and what has been asked for has come.
  const over = (look) => { Object.assign(to, view.view(look, 1, insets)); seen.aim(to); };
  const settle = async () => { for (let i = 0; i < 60; i++) { near.step(); await new Promise(setImmediate); } };
  const px = (m, look) => { const v = view.view(look, 1, insets); seen.aim(v); const at = seen.pr(m.p[0], 0, m.p[1]); return { at, tall: tall(m, unit / v.dist) * (unit / v.dist) }; };
  return { ...file, near, over, settle, asked, dropped, px, insets, look: (a, b = a, t = 0) => near.turn([[a, 1, insets], [b, 0, insets], t]) };
}

for (const screen of [[390, 844, { left: 0, right: 0, top: 60, bottom: 400 }], [1404, 749, { left: 560, right: 10, top: 16, bottom: 66 }]]) test(`at ${screen[0]}x${screen[1]} every main building with a 3D shape that is large where the train waits stands as that, every platform near is there, and none of the other buildings is over the budget or before the train`, async () => {
  const W = await forest();
  const budget = screen[0] < 800 ? 150e3 : 300e3;
  let others = 0;
  for (const [name, look] of Object.entries(STAYS)) {
    const it = await standsAt(W, screen);
    it.over({});
    it.look({}, look, 0.5);
    await it.settle();
    const main = W.marks.filter((m) => it.shapeSheet(m)).filter((m) => {
      const { at, tall } = it.px(m, look);
      return tall > 60 && at[0] > 0 && at[0] < screen[0] && at[1] > 0 && at[1] < screen[1] - (screen[2].left ? 0 : screen[2].bottom);
    });
    for (const m of main) assert.ok(it.near.has(it.shapeSheet(m)), `${m.id} at ${name}`);
    const station = `platforms/station-${name.toLowerCase().replace(" ", "-")}`;
    assert.ok(it.near.has(station), station);
    const bytes = it.near.now.others.filter((m) => !m.fountain).map((m) => fs.statSync(path.join(ROOT, `${it.shapeSheet(m) ? "assets/home/shapes" : "data/places-map"}/${it.pictureOf(m)}.webp`)).size);
    assert.ok(bytes.reduce((a, b) => a + b, 0) <= budget, `${name}: ${bytes}`);
    others += bytes.length;
    for (const m of it.near.now.others) assert.ok(it.near.has(it.pictureOf(m)), m.id);
  }
  assert.ok(others > 0, "some of the towns' other buildings are there");
});

test("the station that the train waits at stands there, and no other stop's does", async () => {
  const W = await forest();
  for (const screen of [[390, 844, { left: 0, right: 0, top: 60, bottom: 440 }], [1404, 749, { left: 560, right: 10, top: 16, bottom: 66 }]]) {
    const it = await standsAt(W, screen);
    for (const name of ["Leytonstone", "Woodford"]) {
      const own = it.near.plan(STAYS[name], screen[2]).others.filter((m) => m.k === "station").map((m) => m.id);
      assert.deepEqual(own, [`station-${name.toLowerCase()}`], `${screen[0]} ${name}`);
    }
  }
});

test("a station keeps clear of its line however wide that is drawn, on its own side of it", async () => {
  const { lines, wider } = await engine("beside.js");
  const line = { n: "main", p: [[0, -10], [0, 0], [0, 10]], cum: [0, 10, 20], under: -1, stops: [10] };
  for (const side of [-1, 1]) {
    // 3 from the line, and 2 of that is half of itself
    const [at, hold] = [[3 * side, 0], { by: [0.5 * side, 0], at: 4 }];
    const all = lines({ routes: [line] }, at);
    assert.deepEqual(wider(all, at, hold, 0.3).map(Math.abs), [0, 0], "where there is room it stays");
    const [x, y] = wider(all, at, hold, 1);
    assert.ok(Math.abs(x * side - 1.7) < 1e-9 && Math.abs(y) < 1e-9, `${x},${y}`);
  }
});

test("what the page says comes next is fetched while the reader is still at the stop before", async () => {
  const W = await forest();
  const screen = [390, 844, { left: 0, right: 0, top: 60, bottom: 400 }];
  const it = await standsAt(W, screen);
  it.over(STAYS.Leytonstone);
  it.near.turn([[STAYS.Leytonstone, 0, screen[2]], [STAYS.Leytonstone, 0, screen[2]], 0], [STAYS.Woodford, 0, screen[2]]);
  await it.settle();
  assert.ok(it.asked.includes("platforms/station-woodford") && it.asked.includes("shaped/station-woodford"), `${it.asked}`);
  assert.ok(it.asked.indexOf("platforms/station-leytonstone") < it.asked.indexOf("platforms/station-woodford"), "after what is wanted here");
  assert.ok(!it.asked.includes("platforms/station-loughton"));
});

test("what stands at a stop goes by what is clear of its own card", async () => {
  const W = await forest();
  const [w, h, insets] = [390, 844, { left: 0, right: 0, top: 60, bottom: 460 }];
  const it = await standsAt(W, [w, h, insets]);
  const ids = (p) => [...p.large.map(({ id }) => id), ...p.others.map((m) => m.id)];
  const other = await standsAt(W, [w, h, insets]);
  const low = { ...insets, bottom: 200 };
  const alone = ids(other.near.plan(STAYS.Loughton, low));
  assert.notDeepEqual(ids(it.near.plan(STAYS.Loughton, insets)), alone, "a lower card has room for others");
  assert.deepEqual(ids(it.near.plan(STAYS.Loughton, low)), alone, "though it was looked at beside a taller one first");
});

test("a picture that the map is done with is kept for a stop that the reader comes back to, and is given back once: by the story, and never while the map shows it", async () => {
  const W = await forest();
  const screen = [390, 844, { left: 0, right: 0, top: 60, bottom: 400 }];
  const shown = new Set();
  const it = await standsAt(W, screen, { using: (id) => shown.has(id) });
  const goes = async (look) => { it.over(look); it.look({}, look, 0.5); await it.settle(); };
  const own = "shaped/station-leytonstone";
  await goes(STAYS.Leytonstone);
  assert.ok(it.near.has(own));
  shown.add(own);
  await goes(STAYS.Loughton);
  assert.ok(!it.near.has(own), "it does not stand at the next");
  shown.delete(own);
  assert.equal(it.near.gives(own), true, "the map has taken it down, and its picture is kept");
  const before = it.asked.length;
  await goes(STAYS.Leytonstone);
  assert.ok(it.near.has(own));
  assert.deepEqual(it.asked.slice(before).filter((id) => id === own), [], "and nothing is fetched again");
  shown.add(own);
  // gone from for so many stops that it is not kept: the map still shows it, and then does not
  for (const look of [STAYS.Loughton, {}, { yaw: 1 }, { yaw: 2 }, { yaw: 3 }, { yaw: 4 }, { yaw: 5 }]) await goes(look);
  assert.ok(!it.dropped.includes(own), "not from under the map");
  assert.equal(it.near.gives(own), false, "the map is to drop it");
  await goes(STAYS.Leytonstone);
  assert.ok(it.asked.slice(before).includes(own), "it is fetched again then");
  // and with the plain map in place of the story none of them is left
  it.near.leave();
  shown.clear();
  it.near.step();
  assert.ok(it.dropped.includes(own));
});

test("a new 3D shape, a new pub and a new platform are there with nothing done for the homepage", async () => {
  const world = await forest();
  const screen = [1404, 749, { left: 560, right: 10, top: 16, bottom: 66 }];
  const statue = world.marks.find((m) => m.id === "churchill");
  const plain = world.locals.find((m) => m.t === "woodford" && m.k === "pub");
  const fake = { ...plain, id: "pub-new", pic: "local/pub-new", H: plain.H * 2, p: [statue.p[0] + 6, statue.p[1]], mesh: null };
  const W = { ...world, locals: [...world.locals, fake] };
  const it = await standsAt(W, screen, { weights: { "shaped/pub-new": 50e3, "local/pub-new": 50e3 } });
  // Churchill is now a real 3D landmark. Simulate the time before its
  // sheet is added instead of relying on an out-of-date asset inventory.
  const statueShape = it.SHAPES.churchill;
  assert.ok(statueShape, "Churchill has its real shape");
  delete it.SHAPES.churchill;
  it.over({});
  it.look({}, STAYS.Woodford, 0.5);
  await it.settle();
  assert.ok(!it.near.has("shaped/churchill"));
  assert.ok(it.near.has("local/pub-new"));
  const next = await standsAt(W, screen, { weights: { "shaped/pub-new": 50e3 } });
  next.SHAPES.churchill = statueShape;
  next.SHAPES["pub-new"] = { wide: 1, deep: 1, high: 1, heading: 0 };
  next.over({});
  next.look({}, STAYS.Woodford, 0.5);
  await next.settle();
  assert.ok(next.near.has("shaped/churchill") && next.near.has("shaped/pub-new"));
});

test("a painting turns into its shape only while the camera flies, one that comes too late stays for that stop, one that fails stays, and for a reader who wants no movement it is there at once", async () => {
  const W = await forest();
  const screen = [1404, 749, { left: 560, right: 10, top: 16, bottom: 66 }];
  const lopping = "shaped/lopping-hall";
  let come;
  const late = await standsAt(W, screen, { art: { soon: () => new Promise((is) => { (come ||= []).push(is); }) } });
  late.over(STAYS.Loughton);
  late.look(STAYS.Loughton);
  late.near.step();
  for (let i = 0; i < 40; i++) { come.splice(0).forEach((is) => is()); await new Promise(setImmediate); late.near.step(); }
  assert.ok(!late.near.has(lopping), "it is not changed before the reader's eyes");
  late.look({}, STAYS.Loughton, 0.5);
  late.near.step();
  assert.ok(late.near.has(lopping), "but with the next flight");
  const none = await standsAt(W, screen, { art: { soon: () => Promise.reject(new Error("no signal")) } });
  none.look({}, STAYS.Loughton, 0.5);
  none.over({});
  await none.settle();
  assert.ok(!none.near.has(lopping) && none.near.failed(lopping));
  const still = await standsAt(W, screen, { calm: true });
  still.over(STAYS.Loughton);
  still.look(STAYS.Loughton);
  await still.settle();
  assert.ok(still.near.has(lopping));
  // On a poor connection nothing is asked for.
  const poor = await standsAt(W, screen, { spare: () => false });
  poor.over({});
  poor.look({}, STAYS.Loughton, 0.5);
  await poor.settle();
  assert.deepEqual(poor.asked, []);
});

// `told`: the landmarks that the page's cards tell of.
test("a landmark that a card tells of is its 3D shape from the stop's beginning on a phone: asked for before the forest covers its still picture and on a poor connection, and its painting is held back for it", async () => {
  const world = await forest();
  const phone = [390, 844, { left: 0, right: 0, top: 60, bottom: 400 }];
  const church = world.marks.find((m) => m.id === "church-all-saints");
  const statue = world.marks.find((m) => m.id === "churchill");
  // Both landmarks now have shapes. Also give the story a painted-only
  // landmark to exercise its fallback without assuming Churchill is flat.
  const painted = { ...statue, id: "fixture-painted-sight", flat: true };
  const W = { ...world, marks: [...world.marks, painted] };
  const shaped = ["shaped/church-all-saints", "shaped/churchill"].sort();
  const others = (it) => it.near.now.large.map((v) => v.id).filter((id) => !shaped.includes(id));
  const told = ["churchill", "church-all-saints", painted.id];
  let come;
  const it = await standsAt(W, phone, { told, covers: () => false, spare: () => false, art: { soon: ([id]) => new Promise((is) => { (come ||= []).push([id, is]); }) } });
  it.over(STAYS.Woodford);
  it.look(STAYS.Woodford);
  it.near.step();
  assert.deepEqual(come.map(([id]) => id).sort(), shaped, "both told shapes, and nothing else");
  assert.ok(others(it).length > 0);
  assert.ok(it.near.waits(church));
  assert.ok(!it.near.waits(painted), "one without a shape has its painting at once");
  come.forEach(([, is]) => is());
  await new Promise(setImmediate);
  it.near.step();
  assert.ok(it.near.has("shaped/church-all-saints"));
  assert.ok(it.near.has("shaped/churchill"));
  assert.ok(!it.near.waits(church));

  // It comes while the reader looks on, with the map at rest: as nothing large has stood there, it may.
  const late = await standsAt(W, phone, { told, art: { soon: ([id]) => new Promise((is) => { (come ||= []).push([id, is]); }) } });
  come = [];
  late.over(STAYS.Woodford);
  late.look(STAYS.Woodford);
  late.near.step();
  const own = come.find(([id]) => id === "shaped/church-all-saints");
  come.forEach(([, is]) => is());
  await new Promise(setImmediate);
  late.near.step();
  assert.ok(own && late.near.has("shaped/church-all-saints"));
  const large = others(late).filter((id) => id.startsWith("shaped/"));
  for (const id of large) assert.ok(!late.near.has(id), `${id}, which no card tells of, stays as it was`);
});

test("a landmark that a card tells of has its painting once its shape fails or is too long on its way, and keeps it until the camera flies again", async (t) => {
  const W = await forest();
  const phone = [390, 844, { left: 0, right: 0, top: 60, bottom: 400 }];
  const church = W.marks.find((m) => m.id === "church-all-saints");
  const told = ["church-all-saints"];
  const none = await standsAt(W, phone, { told, art: { soon: () => Promise.reject(new Error("no signal")) } });
  none.over(STAYS.Woodford);
  none.look(STAYS.Woodford);
  await none.settle();
  assert.ok(!none.near.waits(church) && !none.near.has("shaped/church-all-saints"));
  none.look({ ...STAYS.Woodford, yaw: 0 });
  none.near.step();
  assert.ok(!none.near.waits(church), "the painting that stands is not taken away for another try");

  let now = performance.now();
  t.mock.method(performance, "now", () => now);
  let come = null;
  const slow = await standsAt(W, phone, { told, art: { soon: ([id]) => new Promise((is) => { if (id === "shaped/church-all-saints") come = is; }) } });
  slow.over(STAYS.Woodford);
  slow.look(STAYS.Woodford);
  slow.near.step();
  assert.ok(slow.near.waits(church));
  now += 5000;
  slow.near.step();
  assert.ok(!slow.near.waits(church));
  come();
  await new Promise(setImmediate);
  slow.near.step();
  assert.ok(!slow.near.has("shaped/church-all-saints"), "it is not changed before the reader's eyes");
  slow.look({}, STAYS.Woodford, 0.5);
  slow.near.step();
  assert.ok(slow.near.has("shaped/church-all-saints"), "but with the next flight");
});

for (const screen of SCREENS) test(`at ${screen[0]}x${screen[1]}, clear to ${screen[2].bottom}px from its foot, a landmark that is told of and stands as its 3D shape is whole in the clear part, as large as that lets it be`, async () => {
  const W = await forest();
  const { spread } = await engine("shaped.js");
  const { stops } = await engine("story/stops.js");
  const [w, h, insets] = screen;
  const seen = lens(screen);
  const view = stops({ W, finds: FINDS, size: () => ({ w, h }), phone: () => w < 800, tilt: () => 0.9, cam: seen.cam, fit: seen.fit, insets: () => insets, within: (_, work) => work(), everything: () => [], arrived: () => 1, walk: () => null, traced: () => null, shaped: spread });
  const v = view.view(LOOKS.church, 0, insets);
  seen.aim(v);
  const { m, tall } = v.star;
  const { across, near, high } = spread(m, v.yaw);
  const [c, s] = [Math.cos(v.yaw), Math.sin(v.yaw)];
  const spots = [-0.5, 0.5].flatMap((i) => [-0.5, 0.5].flatMap((k) => [0, high].map((y) => seen.pr(m.p[0] + (c * across * i + s * near * k) * tall, y * tall, m.p[1] + (-s * across * i + c * near * k) * tall))));
  const box = [0, 1].map((k) => [Math.min(...spots.map((p) => p[k])), Math.max(...spots.map((p) => p[k]))]);
  assert.ok(box[0][0] >= insets.left && box[0][1] <= w - insets.right, `${box[0]}`);
  assert.ok(box[1][0] >= insets.top && box[1][1] <= h - insets.bottom + 4, `${box[1]}`);
  assert.ok((box[1][1] - box[1][0]) / (h - insets.top - insets.bottom) > 0.6 || (box[0][1] - box[0][0]) / (w - insets.left - insets.right) > 0.6);
});

test("with all of the forest in view the buildings are their paintings, but for those that the app has in 3D over all of it, and what no stop of late had is given back", async () => {
  const W = await forest();
  for (const screen of [[390, 844, { left: 0, right: 0, top: 60, bottom: 400 }], [1404, 749, { left: 560, right: 10, top: 16, bottom: 66 }]]) {
    const it = await standsAt(W, screen);
    it.over({});
    it.look({ yaw: -0.62, pitch: 0.7, share: [0.98, 0.88] });
    await it.settle();
    // Loughton Station, and Bancroft's School, which is the widest building there by the owner's own scale for it (spec-data-rendering.md).
    assert.deepEqual([...it.asked].sort(), ["shaped/historic-bancrofts-school", "shaped/station-loughton"]);
    it.look({}, STAYS.Loughton, 0.5);
    await it.settle();
    assert.ok(it.near.has("platforms/station-loughton"));
    for (const look of [STAYS.Leytonstone, {}, { yaw: 1 }, { yaw: 2 }, { yaw: 3 }, { yaw: 4 }]) {
      it.over(look);
      it.look(look, look, 0);
      await it.settle();
    }
    assert.ok(it.dropped.includes("platforms/station-loughton"));
    assert.ok(!it.dropped.includes("shaped/station-loughton"));
  }
});

/* The map's own trains, run as they are (trains.js) and watched by the middle carriage of each. `from(starts)` puts them
   at [line, how far along, which way] by way of the real trains that they follow, then lets them run on by themselves. */
async function railway() {
  const [{ trains }, W] = await Promise.all([engine("trains.js"), forest()]);
  const run = await trains({ W, scene: { add() {} }, aniso: 1, night: { value: 0 }, liftAt: () => 0, heightOf: () => 0, turn: async () => {} });
  const lines = W.routes.filter((r) => r.trains);
  const place = (slim) => run.place(() => 1, () => 1, slim);
  const middles = new Set();
  return {
    lines,
    from(starts, slim) {
      place(slim);
      run.steer(starts.map(([line, d, dir], id) => ({ id, line, d, dir })));
      /* two on one line may each go to the nearer of its two */
      run.drive(1000);
      run.steer([]);
    },
    /* every train, where it is after `seconds` more */
    step(seconds, slim) {
      for (let i = 0; i < 4; i++) run.drive(seconds / 4);
      place(slim);
      for (const c of run.running) if (c.kind.endsWith("false")) middles.add(c);
      return [...middles];
    },
  };
}

test("no train stands for longer than a stop or a turn explains, and none runs through another on its track", async (t) => {
  inPage(t);
  const length = Object.fromEntries((await railway()).lines.map((r) => [r.n, r.len]));
  /* every train of the map: on each line as far along as this share of it, going this way */
  const fleet = (main, wanstead, chingford, barking) => [["main", ...main], ["main", ...main.slice(2)], ["wanstead", ...wanstead], ["chingford", ...chingford], ["barking", ...barking]].map(([n, share, dir]) => [n, share * length[n], dir]);
  const shares = [0.15, 0.4];
  const STARTS = [null];
  for (const a of shares) for (const b of shares) STARTS.push(fleet([a, 1, 1 - a, -1], [b, 1], [a, 1], [b, -1]), fleet([a, -1, 1 - b / 2, 1], [b, -1], [a, -1], [b, 1]));
  const stuck = [];
  const through = [];
  /* it runs in twentieths of a second and is looked at every fifth of one */
  const DT = 1 / 5;
  for (const slim of [1, 0.14]) {
    /* the first from where the map has them */
    const rail = await railway();
    for (const [n, start] of STARTS.entries()) {
      if (start) rail.from(start, slim);
      const still = new Map();
      const apart = new Set();
      /* at 0.14 they are that much slower over the ground */
      for (let time = 0; time < (slim < 1 ? 150 : 60); time += DT) {
        const cars = rail.step(DT, slim);
        for (const c of cars) {
          /* out of sight, past the end of its line or in the tunnel, it may be anywhere */
          if (!c.visible || c.inside) {
            still.delete(c);
            continue;
          }
          const was = still.get(c) || { x: c.x, z: c.z, since: time };
          if (Math.hypot(c.x - was.x, c.z - was.z) > 1e-3) Object.assign(was, { x: c.x, z: c.z, since: time, way: Math.sign((c.x - was.x) * c.dx + (c.z - was.z) * c.dz) });
          still.set(c, was);
          if (time - was.since > 20 && !was.told) stuck.push(`${c.r.n} at width ${slim}, start ${n}: ${(was.told = c.r.n)} at ${c.x.toFixed(1)}, ${c.z.toFixed(1)}`);
        }
        /* two on one track that have been well apart are never on top of one another on the same side of it, the side for the way they go.
           Each is as long as three carriages, and the two Central line branches share their track into London */
        cars.forEach((a, i) => cars.slice(i + 1).forEach((b) => {
          if (a.r.k !== b.r.k || (a.r.k !== "central" && a.r.n !== b.r.n) || !a.visible || !b.visible) return;
          const gap = Math.hypot(a.x - b.x, a.z - b.z) / slim;
          const across = Math.abs(a.dx * (b.z - a.z) - a.dz * (b.x - a.x)) / slim;
          const key = `${i} ${b.r.n} ${b.slot}`;
          if (gap > 12) apart.add(key);
          else if (gap < 3 && across < 0.3 && a.dx * b.dx + a.dz * b.dz > 0.95 && !(still.get(a)?.way * still.get(b)?.way < 0) && apart.delete(key)) through.push(`${a.r.n} and ${b.r.n} at width ${slim}, start ${n}`);
        }));
      }
    }
  }
  assert.deepEqual(stuck.slice(0, 12), [], `${stuck.length} trains stood still for good`);
  assert.deepEqual(through.slice(0, 12), [], `${through.length} times one train ran through another`);
});

/* "You" as the map draws it, with a house standing before it, so that its bubble is up on its stem to be seen over that. A frame at a time: what of it is drawn and stands up from the ground */
async function standingBehindAHouse({ calm = false } = {}) {
  const [{ youMarker }, { drop }] = await Promise.all([engine("you.js"), engine("story/drop.js")]);
  const brush = new Proxy(function () {}, { get: (_, key) => (key === Symbol.toPrimitive ? () => 0 : brush), apply: () => brush, set: () => true });
  const had = [globalThis.document, globalThis.Path2D];
  globalThis.document = { createElement: () => ({ getContext: () => brush }) };
  globalThis.Path2D = function () { return brush; };
  try {
    const size = () => ({ w: 390, h: 844 });
    const cam = new T.PerspectiveCamera(24, 390 / 844, 1, 1400);
    cam.position.set(0, 60, 80);
    cam.lookAt(0, 0, 0);
    cam.updateMatrixWorld();
    const pr = (x, y, z) => {
      const v = new T.Vector3(x, y, z).project(cam);
      return [((v.x + 1) / 2) * 390, ((1 - v.y) / 2) * 844];
    };
    const falls = drop({ W: { marks: [] }, cam, size, host: { insets: () => null }, calm: () => calm, waking: () => false, night: { value: 0 } });
    const house = { x: 0, z: 1.5, w: () => 3, h: () => 6, lift: () => 0, stiff: true };
    const you = youMarker({ aniso: 1, calm: () => calm, font: () => "", pr, cam, size, things: () => [house], lean: () => 0, facing: () => null, dark: () => false, opened: () => null, drop: falls });
    you.place([0, 0], new T.Group(), 0);
    falls.turn("reader", false);
    let now = 0;
    const frame = () => {
      you.step(0.05, (now += 50), { px: 8, raised: 1, shown: 1, still: true, town: null, built: null });
      const up = [];
      you.root.traverseVisible((o) => {
        /* the fall's own shadow, rings and leaves are over with the fall */
        if (o === falls.land || o.parent === falls.land) return;
        if (!o.material || o.material.opacity === 0 || !o.visible) return;
        if (!o.isSprite && new T.Box3().setFromBufferAttribute(o.geometry.attributes.position).getSize(new T.Vector3()).y * o.scale.y < 0.01) return;
        up.push({ sprite: !!o.isSprite, opacity: o.material.opacity });
      });
      return up;
    };
    return Array.from({ length: 80 }, frame);
  } finally {
    [globalThis.document, globalThis.Path2D] = had;
  }
}

test("once the word You has faded nothing that stood it up is left over the blue dot", async () => {
  const frames = await standingBehindAHouse();
  const worded = frames.filter((up) => up.some((o) => o.sprite));
  assert.ok(worded.some((up) => up.length === 3), "the bubble stands on its stem, white and blue, while the word is there");
  /* the stem fades with the bubble, and does not stay behind it */
  const fading = worded.filter((up) => up.find((o) => o.sprite).opacity < 0.9);
  assert.ok(fading.length > 2);
  for (const up of fading) for (const o of up) assert.ok(o.opacity <= up.find((s) => s.sprite).opacity + 1e-9, JSON.stringify(up));
  assert.deepEqual(frames.at(-1), []);
});

test("where the word You is not to fade, for a reader who wants no movement, it stays on its stem", async () => {
  const frames = await standingBehindAHouse({ calm: true });
  assert.deepEqual(frames.at(-1), [{ sprite: false, opacity: 1 }, { sprite: false, opacity: 1 }, { sprite: true, opacity: 1 }]);
});

test("as the train goes past a part of the forest by the line, a sign stands over it with its walk, and goes when the camera goes on", async (t) => {
  const { xy } = await engine("util.js");
  const land = await forest();
  const screen = FRONTS[0];
  const { tale, scene, seen } = await telling(t, land, screen, false);
  tale.ready({ fleet: [] });
  const at = [0.009747, 51.578492];
  const go = async (look) => {
    const to = {};
    tale.look({ mix: [[look, 0, screen[2]], [look, 0, screen[2]], 0], names: 0 });
    tale.aim(to);
    seen.aim(to);
    for (let s = 0; s < 1.5; s += 0.1) { tale.step(0.1, 1, to.dist); await new Promise((done) => setTimeout(done, 1)); }
    const cards = [];
    scene.traverse((o) => { if (o.isSprite && o.visible) cards.push(o); });
    return cards.filter(({ position: { x, z } }) => Math.hypot(x - xy(...at)[0], z - xy(...at)[1]) < 1e-6).length;
  };
  const passing = { rail: "main", between: ["Leyton", "Leytonstone"], pitch: 0.5, dist: 46, spots: [{ at, text: "Hollow Ponds · 23 min walk" }] };
  assert.ok(await go(passing) > 0, "no sign stands over it");
  assert.equal(await go(LOOKS.woodford), 0, "the sign is still there further on");
});

test('at the walks "You" is simply there: it does not fall onto the map', async (t) => {
  inPage(t);
  const [W, { story }] = await Promise.all([forest(), engine("story/story.js")]);
  const { cam } = lens(SCREENS[0]);
  const tale = story({
    W, london: noLondon(), host: { within: (_, work) => work(), onError() {}, insets: () => ({}), stopped: () => false }, canvas: { style: {} }, groups: W.towns.map(() => new T.Group()),
    scene: new T.Scene(), night: { value: 0 }, changed() {}, reframe: () => false, cam, size: () => ({ w: 390, h: 664 }), phone: () => true, calm: () => false, dive: { on: false }, covers: () => true,
  });
  tale.drop.turn("reader");
  const walks = [{ box: [0, 51.6, 0.1, 51.7], placed: true }, 0, {}];
  tale.look({ mix: [walks, walks, 0] });
  assert.equal(tale.drop.step(0.02, new T.Vector3(), 8, 0.5, "0, 0, 0"), null);
});
