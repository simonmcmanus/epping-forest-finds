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
const { walkRoutePieces, checkpointEarnsCoin } = require("../js/walks.js");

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

const { checkpoints } = JSON.parse(fs.readFileSync(path.join(ROOT, "data/walk-checkpoints.json"), "utf8"));
// The walks as the page hands them over: those that it turns through by itself, the others, and one that is nowhere near the land.
// and what the page itself has of its walks
const PAGE_WALKS = JSON.parse(fs.readFileSync(path.join(ROOT, "assets/home/story/walks.json"), "utf8"));
const FEATURED = ["turpins-trail", "royal-hunting-forest", "loughton-pub-trail"];
function handed() {
  const lead = FEATURED.map((id) => real.find((walk) => walk.id === id));
  const list = [...lead, ...real.filter((walk) => !lead.includes(walk))].map((walk) => {
    const line = walkRoutePieces(walk).sort((a, b) => b.length - a.length)[0] || [];
    return { name: walk.title, at: line[0], line, stops: (walk.stops || []).map((stop) => [stop.lon, stop.lat, stop.name, ...(walk.tag === "pubs" && !/station/i.test(stop.name) ? [{ pub: true }] : [])]), trees: checkpoints.filter((c) => c.walk === walk.id && checkpointEarnsCoin(c)).map((c) => [c.lon, c.lat, c.feature.name, c.feature.recordNumber]) };
  });
  return [...list, { at: [1, 50], line: [[1, 50], [1.001, 50.001]] }];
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

// how large a pin is on this screen, a coin's card, and the beer over a pub's pin
const PIN = ([w]) => (w < 800 ? 37 : 32);
const COIN = [41, 22];
const BEER = () => 24;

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
// The walks over the land on one of these screens, as the page shows them there. `go(i)` has the camera at a walk, `stroll(i)` picks it,
// `after(seconds)` lets time go by, and `drawn()` is what there is to see: the points of its line, its pins as places on the screen,
// each with how large it is there, and `names`, the box of each name that is up. `told` is what the page has been told of its stops,
// and TOLD how long the longest walk takes to be all there. `late`: the page has yet to hand its walks over, with `take()`.
const TOLD = 13;
async function strolling(t, screen, late = false) {
  inPage(t);
  const [W, { walks }, { stops }, { landmark }] = await Promise.all([forest(), engine("story/walks.js"), engine("story/stops.js"), engine("stature.js")]);
  const [w, h, insets] = screen;
  const { cam, clear, aim, pr, fit } = lens(screen);
  const scene = new T.Scene();
  const [size, phone] = [() => ({ w, h }), () => w < 800];
  document.createElement = lettered;
  const told = [];
  const ways = [];
  const there = lens(screen);
  const rest = {};
  const settled = (id) => (rest[id] ||= { on(x, y) { there.aim(view.view(look(id), 0, insets)); return there.pr(x, 0.03, y); }, room: clear });
  /* as tall as the map draws its landmarks (map.js), and the faces of those round a walk: [left, top, right, foot, name] */
  const [far, town] = w < 800 ? [3.2, 7.8] : [5.3, 21.5];
  const tall = (m, ppu) => m.H * landmark(ppu, far, town, m.life, m.small);
  const faces = () => {
    const ppu = h / (2 * Math.tan((cam.fov * Math.PI) / 360) * to.dist);
    return W.marks.map((m) => {
      const [[x, foot], high] = [pr(m.p[0], 0, m.p[1]), tall(m, ppu) * ppu];
      const half = Math.min(0.4, (0.45 * m.W) / m.H) * high;
      return [x - half, foot - high, x + half, foot, m.id];
    });
  };
  const strolls = walks({ W, scene, base: "/", night: { value: 0 }, changed() {}, cam, size, phone, settled, tall, reached: (...a) => told.push(a), comes: (...a) => ways.push(a) });
  const view = stops({
    W, size, phone, cam, fit, tilt: () => 0.9, insets: () => insets, within: (_, work) => work(), walk: strolls.route, way: strolls.way, lead: strolls.lead, arrived: () => 1,
    everything: () => W.towns.flatMap((town) => town.poly.map((p) => [p[0], 0, p[1]])),
  });
  const list = handed();
  const take = () => strolls.take(list);
  if (!late) take();
  /* the page has looked their way, and the pictures of the coin and the beer have come */
  strolls.near();
  await new Promise(setImmediate);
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
    const { array = [] } = there.find((o) => o.isMesh)?.geometry.attributes.position || {};
    const line = Array.from({ length: array.length / 3 }, (_, i) => array.slice(i * 3, i * 3 + 3)).filter(([x, layer, y]) => (x || y) && !layer).map(([x, , y]) => [x, y]);
    const pixel = (2 * Math.tan((cam.fov * Math.PI) / 360)) / h;
    const boxes = there.filter((o) => o.isSprite).map((o) => {
      const [x, y] = pr(o.position.x, o.position.y, o.position.z);
      const [wide, high] = [o.scale.x / pixel, o.scale.y / pixel];
      return { name: o.name, order: o.renderOrder, x: x + (0.5 - o.center.x) * wide, y: y - (0.5 - o.center.y) * high, wide, high };
    });
    const beers = boxes.filter(({ name }) => /^beer \d+$/.test(name)).map(({ name, x, y, wide }) => ({ n: Number(name.slice(5)), x, y, size: (wide * 96) / 104 }));
    const sizes = Object.fromEntries(boxes.map(({ name, wide }) => [name, wide]));
    const isMark = ({ name }) => /^pin \d+$/.test(name);
    const marks = boxes.filter(isMark).map(({ name, x, y }) => [x, y, PIN(screen), Number(name.slice(4))]);
    /* a card has six pixels of shadow round it */
    const names = Object.fromEntries(boxes.filter((o) => !isMark(o) && !/^(beer|coin) /.test(o.name)).map(({ name, x, y, wide, high }) => [name, [x - wide / 2 + 6, y - high / 2 + 6, x + wide / 2 - 6, y + high / 2 - 6]]));
    const coins = Object.fromEntries(boxes.filter(({ name }) => /^coin \d+$/.test(name)).map(({ name, x, y, wide, high }) => [name, { x, y, grown: wide / (COIN[0] + 12), box: [x - (wide / 2) * (COIN[0] / (COIN[0] + 12)), y - (high / 2) * (COIN[1] / (COIN[1] + 12)), x + (wide / 2) * (COIN[0] / (COIN[0] + 12)), y + (high / 2) * (COIN[1] / (COIN[1] + 12))] }]));
    return { line, marks, names, beers, coins, sizes };
  };
  /* the landmarks that are drawn larger at a walk */
  const lifted = (i) => view.aim({}, [[look(i), 0, insets], [look(i), 0, insets], 0]).raised;
  /* the camera comes to rest somewhere else, from where the walk is so much smaller on the screen */
  const rests = (id, share) => {
    const { on, room } = settled(id);
    const mid = [(room[0] + room[2]) / 2, (room[1] + room[3]) / 2];
    rest[id] = { on: (x, y) => on(x, y).map((v, k) => mid[k] + (v - mid[k]) * share), room };
  };
  return { W, list, told, ways, rests, clear, faces, pr, look, seen, lifted, strolls, take, after, drawn, stroll: strolls.pick, go: (i) => aim((to = seen(look(i)))) };
}
// the stops of a walk, with one that it comes back to only once
const placesOf = ({ stops }) => stops.filter(([lon, lat], i) => stops.findIndex((o) => o[0] === lon && o[1] === lat) === i);
const landOf = (W, { line }) => line.map(([lon, lat]) => [(lon - 0.035) * Math.cos((51.65 * Math.PI) / 180) * 1000, (51.64 - lat) * 1000]);
/* a map unit is 111 m */
const metresOff = ([x, y], line) => Math.min(...line.slice(1).map((b, i) => beside(x, y, line[i], b))) * 111.2;

test("only the walk that is picked is drawn, on its own streets and paths, and it goes before the next one comes", async (t) => {
  for (const screen of SCREENS) {
    const { W, list, stroll, after, drawn, go } = await strolling(t, screen);
    after(1);
    assert.deepEqual(drawn(), { line: [], marks: [], names: {}, beers: [], coins: {}, sizes: {} }, "none before one is picked");
    for (const i of [0, 1, 2]) {
      const route = landOf(W, list[i]);
      go(i);
      stroll(i);
      after(TOLD);
      const { line, marks } = drawn();
      assert.ok(line.length > 100);
      assert.ok(Math.max(...line.map((p) => metresOff(p, route))) < 10, `${list[i].name} is drawn off its route`);
      assert.ok(Math.max(...route.map((p) => metresOff(p, line))) < 10, `${list[i].name} is drawn without all of its route`);
      assert.equal(marks.length, placesOf(list[i]).length, "a pin for each stop, and nothing else");
    }
    stroll(-1);
    after(0.4);
    assert.deepEqual(drawn(), { line: [], marks: [], names: {}, beers: [], coins: {}, sizes: {} }, "none once it is let go");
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

test("a walk draws itself from its start to its end, and each stop's pin comes up as it is passed", async (t) => {
  const { list, stroll, after, drawn, go } = await strolling(t, SCREENS[0]);
  go(0);
  stroll(0);
  after(0.4);
  assert.equal(drawn().marks.length, 0, "the camera is on its way there");
  const counts = [];
  for (let n = 0; n < TOLD * 10; n++) {
    after(0.1);
    counts.push(drawn().marks.length);
  }
  assert.deepEqual(counts, [...counts].sort((a, b) => a - b));
  assert.ok(counts.some((n) => n > 1 && n < list[0].stops.length) && counts.at(-1) === list[0].stops.length, `${counts}`);
  assert.equal(after(0.1), false, "it has come to rest");
  /* and for a reader who wants no movement all of it is there at once */
  stroll(1);
  assert.equal(after(0.05, true), false);
  assert.equal(drawn().marks.length, placesOf(list[1]).length);
  assert.deepEqual(drawn().names, {}, "with only its pins: the page has all of the stops in a list");
});

test("a walk that is stopped on its way stays where it is and goes on from there, and one that is come to with the movement stopped is all there, and does not begin again by itself", async (t) => {
  const { list, told, stroll, after, drawn, go } = await strolling(t, SCREENS[0]);
  const names = ({ stops }) => stops.map(([lon, lat]) => stops.findIndex((o) => o[0] === lon && o[1] === lat));
  const rests = (what, i) => {
    const all = drawn();
    assert.equal(all.marks.length, placesOf(list[i]).length, `${what}: every pin`);
    assert.deepEqual([told.at(-1)[0], told.at(-1)[1], [...told.at(-1)[2]].sort()], [i, null, names(list[i]).sort()], `${what}: the page has all of its stops`);
    const count = told.length;
    for (const halted of [true, false]) {
      after(4, false, halted);
      assert.deepEqual(drawn(), all, `${what}: it stands, ${halted ? "stopped" : "and once the movement is started again"}`);
      assert.equal(told.length, count, `${what}: nothing more is told`);
    }
  };
  go(0);
  stroll(0);
  after(3.5);
  const part = drawn().marks.length;
  assert.ok(part > 1 && part < list[0].stops.length, "it is stopped half way");
  after(3, false, true);
  const [stands, count] = [drawn(), told.length];
  assert.equal(after(5, false, true), false, "it has come to rest");
  assert.deepEqual([drawn(), told.length], [stands, count], "the line and the page stay at the stop that is being read");
  assert.ok(stands.marks.length < list[0].stops.length);
  assert.equal(Object.keys(stands.names).length, 1, "with its name");
  after(TOLD);
  rests("told to its end once it goes on", 0);
  go(1);
  stroll(1);
  assert.equal(after(0.05, false, true), false);
  rests("picked while all is stopped", 1);
});

test("the camera has all of a walk in the clear part of the screen with its pins, none over another, and comes near to it", async (t) => {
  for (const screen of SCREENS) {
    const { W, list, clear, pr, look, seen, stroll, after, drawn, go } = await strolling(t, screen);
    const whole = seen({});
    const rounds = [];
    for (const i of [0, 1, 2]) {
      const name = `${list[i].name} at ${screen[0]}px`;
      go(i);
      stroll(i);
      after(TOLD);
      const inside = ([x, y], half) => x - half >= clear[0] && y - half >= clear[1] && x + half <= clear[2] && y + half <= clear[3];
      for (const p of landOf(W, list[i])) assert.ok(inside(pr(p[0], 0, p[1]), 6), `${name}: ${p} is out of the picture`);
      const { marks } = drawn();
      assert.deepEqual(marks.map(([, , size]) => size), placesOf(list[i]).map(() => PIN(screen)), `${name}: a pin for each stop`);
      marks.forEach((at, n) => {
        assert.ok(inside(at, at[2] / 2), `${name}: mark ${n} at ${at} is out of the picture`);
        for (const [o, other] of marks.slice(0, n).entries()) assert.ok(Math.hypot(at[0] - other[0], at[1] - other[1]) >= (at[2] + other[2]) / 2 - 0.5, `${name}: marks ${o} and ${n} lie over each other`);
      });
      const { dist } = seen(look(i));
      assert.ok(dist < whole.dist / 2.5, `${name}: seen from ${dist}, and all of the forest from ${whole.dist}`);
      const across = (((Math.min(clear[2] - clear[0], clear[3] - clear[1]) + 16) * 2 * dist * Math.tan((12 * Math.PI) / 180)) / screen[1]) * 111.2;
      assert.ok(across > 1000, `${name}: only ${across} m of the land round it is in view`);
      rounds.push(across);
      /* from one walk to the next the camera goes up a little and down again, unless one is far larger and it goes one way all the time */
      if (i > 1) continue;
      const next = seen(look(1 - i)).dist;
      assert.ok(Math.max(next / dist, dist / next) > 1.3 || seen(look(i), look(1 - i), 0.5).dist > Math.sqrt(dist * next) * 1.02, `${name}: the flight to the next one is level`);
    }
    assert.ok(Math.min(...rounds) < 1700, `at ${screen[0]}px the shortest of them is seen from as near as houses can be made out: ${rounds} m across`);
    assert.deepEqual(seen(look(list.length - 1)), whole, "a walk that is off the land is seen with all of the forest");
  }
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
    W, london, groups, scene, host: { within: (_, work) => work(), insets: () => insets, onError(error) { throw error; }, ...host }, art: { texture: () => new T.Texture() }, canvas: { style: {} }, cam: seen.cam, to: { dist: 400 }, size: () => box, phone: () => w < 800,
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

test("only the stop that is being told has its name on the map, clear of every pin, coin, beer, landmark and You, and neither the walk's own name nor its badge is there", async (t) => {
  const { xy } = await engine("util.js");
  const homes = JSON.parse(fs.readFileSync(path.join(ROOT, "assets/home/story/walks.json"), "utf8")).filter(({ dashes }) => !dashes);
  const over = (a, b, by = 0) => a[0] < b[2] - by && a[2] > b[0] + by && a[1] < b[3] - by && a[3] > b[1] + by;
  const on = ([l, top, r, foot], x, y) => Math.hypot(x - Math.max(l, Math.min(r, x)), y - Math.max(top, Math.min(foot, y)));
  for (const screen of SCREENS) {
    const { list, told, take, clear, faces, lifted, pr, strolls, stroll, after, drawn, go } = await strolling(t, screen, true);
    const at = homes.map(({ id }) => list.findIndex(({ name }) => name === real.find((walk) => walk.id === id).title));
    at.forEach((i, n) => { if (homes[n].way) list[i].way = homes[n].way; });
    take();
    for (const i of at) {
      const title = `${list[i].name} at ${screen.slice(0, 2)}`;
      /* the card has the whole of a long name, and the map what comes before its colon */
      const stops = placesOf(list[i]).map((s) => s[2].split(":")[0]);
      stroll(-1);
      after(1);
      told.length = 0;
      go(i);
      const secs = stroll(i, { reads: true, trees: 1 });
      const [raised] = lifted(i) || [];
      const own = strolls.route(i).pins.flatMap(({ mark }) => mark?.id || []);
      const seen = new Set();
      const [wrong, brushed] = [new Set(), new Set()];
      let [came, now, quiet] = [0, null, 0];
      for (let at = 0; at < secs + 1; at += 0.1) {
        /* the camera comes from all of the way there to the walk */
        go(i);
        after(0.1);
        const { names, marks, beers, coins } = drawn();
        const up = Object.keys(names);
        if (told.length > came) {
          const [, stop, , , tree] = told.at(-1);
          /* once all is told the last one stays to be read */
          if (told.at(-1)[2].length && (stop !== null || (tree ?? null) !== null)) [now, quiet] = [tree === 0 ? null : stop, 0];
          came = told.length;
        }
        quiet += 0.1;
        for (const name of up) seen.add(name);
        if (up.length > 1) wrong.add(`${up.join(" and ")} are there together`);
        /* it has come to rest, and the one before has gone */
        if (quiet < 0.8) continue;
        const wanted = now === null ? [] : [stops[now]];
        if (up.join() !== wanted.join()) wrong.add(`${up.join() || "no name"} while ${wanted.join() || "none"} is told`);
        /* where it lies is for where the camera comes to rest */
        if (now === null || strolls.lead(i) < 1) continue;
        const box = names[stops[now]];
        if (!box) continue;
        const what = stops[now];
        if (box[0] < clear[0] - 1 || box[1] < clear[1] - 1 || box[2] > clear[2] + 1 || box[3] > clear[3] + 1) wrong.add(`${what} is cut off`);
        for (const [x, y, size, n] of marks) if (n !== list[i].stops.findIndex((s) => s[2].startsWith(what)) + 1 && on(box, x, y) < size / 2 - 4) wrong.add(`pin ${n} is on ${what}`);
        for (const b of beers) if (on(box, b.x, b.y) < b.size / 2 - 4) wrong.add(`the beer of ${b.n} is on ${what}`);
        for (const [name, c] of Object.entries(coins)) if (over(box, c.box, 3)) wrong.add(`${name} is on ${what}`);
        const looks = faces().filter(([, , , , id]) => id !== raised?.m.id);
        if (raised) {
          const [x, foot] = pr(raised.m.p[0], 0, raised.m.p[1]);
          looks.push([x - raised.px * 0.4, foot - raised.px, x + raised.px * 0.4, foot, raised.m.id]);
        }
        for (const face of looks) if (over(box, face, 6)) (own.includes(face[4]) ? wrong : brushed).add(`${what} is over the face of ${face[4]}`);
        for (const face of looks.filter(([, , , , id]) => own.includes(id))) for (const [x, y, size, n] of marks) if (on(face, x, y) < size / 2 - 9) wrong.add(`pin ${n} is on the face of ${face[4]}`);
        if (list[i].way) {
          const [[lon, lat]] = list[i].way.line;
          const [x, y] = pr(xy(lon, lat)[0], 0.03, xy(lon, lat)[1]);
          if (over(box, [x - 24, y - 62, x + 24, y], 3)) wrong.add(`${what} is over You`);
        }
      }
      assert.deepEqual([...wrong], [], title);
      /* a phone may have no other room for one of them than over small landmarks that are no stops of the walk */
      assert.ok(brushed.size <= (screen[0] < 800 ? 2 : 0), `${title}: ${[...brushed]}`);
      assert.deepEqual([...seen].sort(), [...stops].sort(), `${title}: each has been up, and no other`);
      assert.equal(drawn().names[stops.at(-1)] || drawn().names[stops[0]] ? 1 : 0, 1, `${title}: the last one stays`);
    }
  }
});

for (const screen of SCREENS.slice(0, 3)) test(`at ${screen[0]}x${screen[1]}, clear to ${screen[2].bottom}px from its foot, the pins of a walk stand beside a painted landmark that it stops at and over no part of that, also while one is the newest`, async (t) => {
  const { xy } = await engine("util.js");
  const { W, list, faces, stroll, after, drawn, go } = await strolling(t, screen);
  const over = [];
  for (const i of [0, 1]) {
    go(i);
    stroll(i);
    after(TOLD, true);
    const stops = list[i].stops.map(([lon, lat]) => xy(lon, lat));
    const its = faces().filter(([, , , , id]) => { const { p } = W.marks.find((m) => m.id === id); return stops.some((q) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 1); });
    assert.ok(its.length, `${list[i].name} stops at one`);
    for (const [x, y, size, n] of drawn().marks) for (const [l, top, r, foot, id] of its) {
      const [dx, dy] = [Math.max(l - x, 0, x - r), Math.max(top - y, 0, y - foot)];
      const far = Math.hypot(dx, dy) - (size * 1.28) / 2;
      if (far < -1) over.push(`${list[i].name}: pin ${n} is ${(-far).toFixed(1)}px over ${id}`);
    }
  }
  assert.deepEqual(over, []);
});

test("the pin that the line has come to is clearly larger than the others for as long as it is the newest, and pulses twice as it comes", async (t) => {
  for (const screen of SCREENS) {
    const { stroll, after, drawn, go } = await strolling(t, screen);
    go(0);
    stroll(0);
    const sizes = [];
    for (let n = 0; n < TOLD * 50; n++) {
      after(0.02);
      sizes.push(drawn().sizes);
    }
    const usual = sizes.at(-1)["pin 2"];
    assert.ok(usual >= 31, "a pin is a quarter larger than it was");
    assert.ok(sizes.at(-1)["pin 5"] < usual * 1.01, "in the end none is larger than the others");
    const second = sizes.map((s) => (s["pin 2"] || 0) / usual);
    const newest = second.slice(0, sizes.findIndex((s) => s["pin 3"]));
    const peaks = newest.filter((v, i) => i && v > 1.45 && v > newest[i - 1] && v >= (newest[i + 1] ?? 0));
    assert.equal(peaks.length, 2, `it pulses ${peaks.length} times`);
    assert.ok(newest.at(-1) > 1.25, `it is only ${newest.at(-1)} as large as the others`);
  }
});

test("the app's dashed way comes from the station to where a walk sets out, with both in view, and then the camera goes to the walk while its own line sets out", async (t) => {
  const { xy } = await engine("util.js");
  const homes = JSON.parse(fs.readFileSync(path.join(ROOT, "assets/home/story/walks.json"), "utf8"));
  for (const screen of [SCREENS[0], SCREENS[4], SCREENS[6]]) {
    const { list, told, take, strolls, stroll, after, drawn, go, seen, look, pr, clear } = await strolling(t, screen, true);
    const ids = [...FEATURED, "save-the-forest"];
    const at = ids.map((id) => list.findIndex(({ name }) => name === real.find((walk) => walk.id === id).title));
    const plain = at.map((i) => ({ ...list[i] }));
    take();
    const alone = at.map((i) => stroll(i, { reads: true }));
    at.forEach((i, n) => { list[i] = Object.assign(plain[n], { way: homes.find(({ id }) => id === ids[n]).way }); });
    take();
    const dashes = () => strolls.objects().filter((o) => o.name === "way" && o.visible && o.geometry.attributes.position.count > 10);
    for (const [n, i] of at.entries()) {
      const what = `${ids[n]} at ${screen.slice(0, 2)}`;
      const { way } = list[i];
      stroll(-1);
      after(1);
      told.length = 0;
      const secs = stroll(i, { reads: true });
      if (!way) {
        assert.equal(secs, alone[n], `${what} sets out from a station, and at once`);
        after(1.5);
        assert.equal(dashes().length, 0, what);
        continue;
      }
      assert.ok(secs - alone[n] > 1.5 && secs - alone[n] <= 2.5, `${what}: it takes ${secs - alone[n]} seconds more`);
      const from = seen(look(i));
      go(i);
      const [station, start] = [way.line[0], way.line.at(-1)].map((p) => pr(xy(...p)[0], 0, xy(...p)[1]));
      for (const p of [station, start]) assert.ok(p[0] > clear[0] && p[0] < clear[2] && p[1] > clear[1] && p[1] < clear[3], `${what}: ${p} is out of the picture ${clear}`);
      after(2);
      const { head } = dashes()[0].material.uniforms;
      const half = head.value;
      assert.ok(half > 0, what);
      assert.deepEqual(drawn().marks.filter(([, , , pin]) => pin), [], `${what}: no stop is come to yet`);
      after(1);
      const long = head.value;
      assert.ok(long > half, what);
      after(3);
      assert.equal(head.value, long, `${what}: the way is all there as the walk sets out`);
      assert.equal(told.at(-1)[1], 0, `${what}: the first stop is come to`);
      assert.equal(dashes().length, 2, `${what}: and the way stays on the map`);
      const to = seen(look(i));
      assert.ok(Math.hypot(to.x - from.x, to.z - from.z) > 0.5, `${what}: the camera goes from the way to the walk`);
      after(30);
      assert.equal(dashes().length, 2, what);
      stroll(-1);
      after(1);
      assert.equal(dashes().length, 0, `${what}: nothing of it is left`);
      stroll(i, { reads: true });
      after(0.05, true);
      assert.deepEqual([dashes().length, head.value, strolls.lead(i)], [2, long, 1], `${what}: with no movement wanted it is there at once, and the camera at the walk`);
    }
  }
});

test("a walk that only goes by has its line at once and in full, with no pin, coin, train or way, and the page hears of no stop, and when it is told after that it begins anew", async (t) => {
  const { list, told, take, strolls, stroll, after, drawn, go } = await strolling(t, SCREENS[0], true);
  const homes = JSON.parse(fs.readFileSync(path.join(ROOT, "assets/home/story/walks.json"), "utf8"));
  const at = [...FEATURED, "save-the-forest"].map((id) => list.findIndex(({ name }) => name === real.find((walk) => walk.id === id).title));
  for (const [n, i] of at.entries()) Object.assign(list[i], { way: homes.find(({ id }) => id === [...FEATURED, "save-the-forest"][n]).way });
  take();
  told.length = 0;
  for (const i of at) {
    assert.ok(stroll(i, { bare: true }) < 1, "it is quick");
    after(1.2);
    const { marks } = drawn();
    assert.deepEqual(marks.filter(([, , , pin]) => pin), [], `${list[i].name}: no pin`);
    assert.equal(strolls.objects().filter((o) => o.name === "way" && o.visible).length, 0, `${list[i].name}: no way to it`);
    assert.ok(strolls.objects().some((o) => o.visible), `${list[i].name}: its line is there`);
  }
  assert.deepEqual(told.filter(([, stop, been = []]) => stop !== null || been.length), []);
  /* one gives way to the next: both are there whole for a moment, the one going as the other comes, and none is drawn along */
  const inks = () => strolls.objects().filter((o) => o.isMesh && o.visible && o.name !== "way" && o.material.uniforms.share.value === 1).map(({ material: { uniforms: u } }) => ({ on: u.on.value, head: u.head.value, going: u.going.value, ink: u.ink.value.getHexString() }));
  const [from, to] = at.slice(-2);
  stroll(from, { bare: true });
  after(1.5);
  const [before] = inks();
  assert.equal(before.on, 1);
  stroll(to, { bare: true });
  const both = Array.from({ length: 5 }, () => { after(0.05); return inks(); });
  for (const pair of both) {
    assert.equal(pair.length, 2, "both are there");
    assert.deepEqual(pair.map(({ head }) => head), [strolls.route(to).long, strolls.route(from).long], "each whole");
    assert.deepEqual(pair.map(({ going }) => going), [0, 0]);
    assert.ok(Math.abs(pair[0].on + pair[1].on - 1) < 0.02, "one goes as the other comes");
  }
  assert.ok(both.every(([a, b], i) => !i || (a.on > both[i - 1][0].on && b.on < both[i - 1][1].on)));
  assert.equal(both[0][1].ink, before.ink, "in its own colour");
  after(0.15);
  assert.deepEqual(inks().map(({ on }) => on), [1], "and then there is one");
  assert.equal(after(1), false, "and nothing more to draw");
  /* also while the movement is stopped, and at once where none is wanted */
  stroll(from, { bare: true });
  strolls.step(0.05, 1, 10, false, true);
  assert.equal(inks().length, 2);
  after(1, false, true);
  stroll(to, { bare: true });
  strolls.step(0.05, 1, 10, true);
  assert.deepEqual(inks().map(({ on, head }) => [on, head]), [[1, strolls.route(to).long]]);
  stroll(-1);
  after(0.5);
  assert.deepEqual(strolls.objects().filter((o) => o.visible && o.geometry?.attributes.position.count > 3), [], "nothing of it is left");
  const last = at.at(-1);
  assert.ok(stroll(last, { reads: true }) > 5, "in full it takes its time");
  go(last);
  after(12);
  assert.ok(told.some(([id, stop]) => id === last && stop === 0), "the first stop is come to");
});

test("at the walks card the line waits at each stop that has something to tell until that can be read, with a calm pulse on its pin, and the page knows how long the walk takes", async (t) => {
  const { list, told, take, strolls, stroll, after, drawn, go } = await strolling(t, SCREENS[0], true);
  /* what the page has to tell of each stop */
  const tells = new Map(JSON.parse(fs.readFileSync(path.join(ROOT, "assets/home/story/walks.json"), "utf8")).flatMap((walk) => (walk.stops || []).map((stop) => [stop[2], stop[3]?.tells])));
  /* its trees have a test of their own */
  for (const walk of list) walk.trees = [];
  for (const { stops = [] } of list) for (const stop of stops) if (tells.get(stop[2])) stop[3] = { ...stop[3], tells: tells.get(stop[2]) };
  take();
  const played = (i, how) => {
    stroll(-1);
    after(0.5);
    told.length = 0;
    go(i);
    const secs = stroll(i, how);
    const [calls, frames] = [[], []];
    for (let n = 0; n < 40 * 50; n++) {
      after(0.02);
      frames.push({ far: strolls.trod.x, sizes: drawn().sizes });
      while (calls.length < told.length) calls.push(n / 50);
      if (calls.length > 1 && told.at(-1)[1] === null) break;
    }
    return { secs, calls, frames, stops: calls.slice(1, -1), all: calls.at(-1) };
  };
  const words = (...all) => all.join(" ").split(/\s+/).length;
  for (const i of [0, 1, 2]) {
    const [read, quick] = [played(i, { reads: true }), played(i)];
    const { name, stops } = list[i];
    for (const it of [read, quick]) assert.ok(Math.abs(it.secs - it.all) < 0.15, `${name}: the page is told ${it.secs} seconds, and it takes ${it.all}`);
    read.stops.slice(1).forEach((at, n) => {
      const [here, as] = [at - read.stops[n], quick.stops[n + 1] - quick.stops[n]];
      const tells = stops[n][3]?.tells;
      /* 0.28 seconds for each word and never less than three, or a moment for a name by itself */
      const reads = tells ? Math.max(3, 0.28 * words(stops[n][2], tells)) : 1.8;
      assert.ok(here > reads && Math.abs(here - as - reads + 0.15) < 0.2, `${name}: it goes on from stop ${n + 1} to the next in ${here} seconds, and with nothing to read in ${as}`);
      const waits = read.frames.slice(Math.round((read.stops[n] + 0.3) * 50), Math.round((read.stops[n] + reads - 0.1) * 50));
      assert.ok(waits.at(-1).far - waits[0].far < 0.02, `${name}: the line goes on while the reader reads`);
      if (!tells) return;
      const big = waits.slice(50).map(({ sizes }) => sizes[`pin ${n + 1}`]);
      assert.ok(Math.max(...big) > Math.min(...big) * 1.06 && Math.max(...big) < Math.min(...big) * 1.15, `${name}: its pin is from ${Math.min(...big)} to ${Math.max(...big)} large`);
    });
  }
  assert.equal(stroll(list.length - 1, { reads: true }), null, "a walk that is nowhere on the land takes no time");
});

test("on a pub crawl a beer comes up over each pub's pin once that is there, stays by it, and lies over no name, and no other pin", async (t) => {
  for (const screen of SCREENS) {
    const { list, stroll, after, drawn, go } = await strolling(t, screen);
    /* the featured one, and the four crawls */
    const crawls = list.flatMap((w, n) => (/pub (trail|crawl)$/i.test(w.name) ? [n] : []));
    assert.ok(crawls.length, "no pub crawl to stroll");
    for (const i of crawls) {
      const what = `${list[i].name} at ${screen.slice(0, 2)}`;
      const pubs = placesOf(list[i]).flatMap((s, n) => (s[3]?.pub ? [n + 1] : []));
      stroll(-1);
      after(0.5);
      go(i);
      stroll(i);
      let most = 0;
      for (let n = 0; n < TOLD * 10; n++) {
        after(0.1);
        const { beers, marks } = drawn();
        assert.ok(beers.every((b) => marks.some((m) => m[3] === b.n)), `${what}: a beer before its pin`);
        most = Math.max(most, ...beers.map((b) => b.size));
      }
      const { beers, marks, names } = drawn();
      assert.ok(pubs.length >= 3);
      assert.deepEqual(beers.map((b) => b.n).sort((a, b) => a - b), pubs, what);
      assert.ok(most > BEER() * 1.1, `${what}: they do not bounce`);
      for (const { n, x, y, size } of beers) {
        assert.ok(Math.abs(size - BEER()) < 0.5);
        for (const [mx, my, wide, pin] of marks) {
          const far = Math.hypot(x - mx, y - my) - (wide + size) / 2;
          if (pin === n) assert.ok(far > -14 && far < 1, `${what}: the beer of ${n} is not at its pin`);
          else assert.ok(far > -3, `${what}: the beer of ${n} is on ${pin} by ${-far}`);
        }
        for (const [name, b] of Object.entries(names)) assert.ok(Math.hypot(x - Math.max(b[0], Math.min(b[2], x)), y - Math.max(b[1], Math.min(b[3], y))) > size / 2 - 4, `${what}: the beer of ${n} is on ${name}`);
      }
    }
  }
});

test("at each tree by a walk that pays a coin a small coin comes up as the line gets there, bounces, pulses once and rests, clear of the pins, the beers and the names, and on the screen", async (t) => {
  for (const screen of SCREENS) {
    const { list, told, clear, pr, stroll, after, drawn, go } = await strolling(t, screen);
    const paying = list.flatMap((w, n) => (w.trees?.length && w.shown && w.trees.length < 7 ? [n] : []));
    assert.ok(paying.length, "no walk with a coin tree");
    for (const i of paying) {
      const what = `${list[i].name} at ${screen.slice(0, 2)}`;
      const all = list[i].trees.length;
      stroll(-1);
      after(0.5);
      go(i);
      told.length = 0;
      stroll(i);
      const grown = {};
      for (let n = 0; n < TOLD * 20; n++) {
        after(0.05);
        const { coins } = drawn();
        assert.equal(Object.keys(coins).length, told.at(-1)[3].length, `${what}: a coin is there when the page is told of its tree`);
        for (const [name, c] of Object.entries(coins)) (grown[name] ||= []).push(c.grown);
      }
      const { coins, marks, names, beers } = drawn();
      assert.equal(Object.keys(coins).length, all, what);
      for (const sizes of Object.values(grown)) {
        assert.ok(sizes[0] < 0.8 && Math.max(...sizes.slice(0, 16)) > 1.1, `${what}: it bounces`);
        const later = sizes.slice(21);
        assert.ok(Math.max(...later.slice(0, 9)) > 1.15, `${what}: it pulses`);
        assert.ok(later.slice(10).every((s) => Math.abs(s - 1) < 0.01), `${what}: once`);
      }
      const boxes = Object.entries(coins);
      const apart = ([l, t, r, b], [x, y], half) => Math.hypot(x - Math.max(l, Math.min(r, x)), y - Math.max(t, Math.min(b, y))) - half;
      const crossed = (a, b) => Math.min(a[2] - b[0], b[2] - a[0], a[3] - b[1], b[3] - a[1]);
      boxes.forEach(([name, { x, y, box }], n) => {
        assert.ok(box[3] - box[1] < PIN(screen), "smaller than a pin");
        assert.ok(box[0] >= clear[0] - 1 && box[1] >= clear[1] - 1 && box[2] <= clear[2] + 1 && box[3] <= clear[3] + 1, `${what}: ${name} is cut off`);
        const [lon, lat] = list[i].trees[Number(name.slice(5)) - 1];
        const [px, py] = pr((lon - 0.035) * Math.cos((51.65 * Math.PI) / 180) * 1000, 0.03, (51.64 - lat) * 1000);
        assert.ok(Math.hypot(x - px, y - py) < 90, `${what}: ${name} is ${Math.hypot(x - px, y - py)} from its tree`);
        for (const [mx, my, wide, pin] of marks) assert.ok(apart(box, [mx, my], wide / 2) > -3, `${what}: ${name} is on ${pin}`);
        for (const b of beers) assert.ok(apart(box, [b.x, b.y], b.size / 2) > -3, `${what}: ${name} is on a beer`);
        for (const [text, b] of Object.entries(names)) assert.ok(crossed(box, b) < 3, `${what}: ${name} is on ${text}`);
        for (const [other, o] of boxes.slice(n + 1)) assert.ok(crossed(box, o.box) < 1, `${what}: ${name} is on ${other}`);
      });
    }
  }
});

test("the page is told of each tree that pays a coin as the line comes to it, in walking order with the stops, and the line waits there while it is read", async (t) => {
  const { list, told, stroll, after, go } = await strolling(t, SCREENS[0]);
  const i = list.findIndex((w) => /^Loughton: save the forest|save the forest/i.test(w.name));
  go(i);
  const quick = stroll(i);
  const secs = stroll(i, { reads: true });
  assert.ok(secs > quick + 4, "there is time to read of two trees");
  let at = 0;
  const heard = [];
  for (; at < secs; at += 0.05) {
    after(0.05);
    while (told.length) heard.push([at, ...told.shift()]);
  }
  assert.deepEqual(heard.map(([, , ...what]) => what), [
    [null, [], []], [0, [0], [], null], [1, [0, 1], [], null], [1, [0, 1], [0], 0], [1, [0, 1], [0, 1], 1], [2, [0, 1, 2], [0, 1], null], [null, [0, 1, 2], [0, 1], null],
  ]);
  const when = heard.map(([s]) => s);
  assert.ok(when[4] - when[3] > 2.5 && when[5] - when[4] > 2.5);
});

test("the line waits at the first tree that pays a coin only, or at none, and goes by the others, which come up and are told of all the same", async (t) => {
  const { list, told, stroll, after, go } = await strolling(t, SCREENS[0]);
  for (const i of [list.findIndex((w) => /save the forest/i.test(w.name)), 2]) {
    go(i);
    const heard = (trees) => {
      const secs = stroll(i, { reads: true, trees });
      told.length = 0;
      const all = [];
      for (let at = 0; at < secs + 0.5; at += 0.05) {
        after(0.05);
        while (told.length) all.push([at, ...told.shift()]);
      }
      stroll(-1);
      after(2);
      told.length = 0;
      return { secs, order: all.filter(([, id]) => id === i).map(([, , ...what]) => what), when: all.map(([at]) => at), trees: all.flatMap(([at, , , , , tree], n) => (tree === null || tree === undefined ? [] : [all[n + 1][0] - at])) };
    };
    const [all, first, none] = [heard(Infinity), heard(1), heard(0)];
    assert.deepEqual(first.order, all.order);
    assert.deepEqual(none.order, all.order);
    assert.ok(first.trees[0] > 2.5, `there is time to read of the first: ${first.trees}`);
    for (const wait of [...first.trees.slice(1), ...none.trees]) assert.ok(wait < 2.4, `it goes on: ${first.trees}, ${none.trees}`);
    assert.ok(all.secs > first.secs + 2 && first.secs > none.secs + 2);
  }
});

test("with reduced motion a walk stays, with only its pins, as the camera comes to rest somewhere else", async (t) => {
  for (const screen of SCREENS) {
    const { list, rests, stroll, go, strolls, drawn } = await strolling(t, screen);
    for (const i of [0, 1, 2]) {
      go(i);
      stroll(i);
      for (let n = 0; n < 3; n++) strolls.step(1 / 60, 1, 20, true);
      rests(i, 0.15);
      for (let n = 0; n < 3; n++) strolls.step(1 / 60, 1, 20, true);
      assert.ok(drawn().marks.length > 1, list[i].name);
      assert.deepEqual(drawn().names, {}, list[i].name);
    }
  }
});

test("the page is told where the coin of a tree is once it has come up on the map, and not before", async (t) => {
  const { list, told, stroll, after, go, strolls, clear } = await strolling(t, SCREENS[0]);
  const i = list.findIndex((w) => /save the forest/i.test(w.name));
  go(i);
  stroll(i, { reads: true, trees: 1 });
  assert.equal(strolls.coin(0), null);
  for (let n = 0; n < 40 * 20 && !told.some(([, , , , tree]) => tree === 0); n++) after(0.05);
  after(0.4);
  const [x, y] = strolls.coin(0);
  assert.ok(x > clear[0] && x < clear[2] && y > clear[1] && y < clear[3], `${x}, ${y}`);
  assert.equal(strolls.coin(1), null);
});

test("the page is told how far the line is between a walk's stops and trees, so that its own line fills as that goes on", async (t) => {
  const { list, told, ways, stroll, after, go } = await strolling(t, SCREENS[0]);
  for (const [i, last] of [[0, 5], [1, 4], [2, 10]]) {
    ways.length = told.length = 0;
    go(i);
    const secs = stroll(i, { reads: true });
    let marks = -1;
    for (let at = 0; at < secs + 0.5; at += 0.05) {
      after(0.05);
      for (; told.length; told.shift()) if (told[0][0] === i && told[0][2].length + told[0][3].length > marks + 1) marks++;
      const [id, far] = ways.at(-1) || [i, 0];
      if (id === i && marks > 0) assert.ok(far > marks - 0.1 && far < marks + 1, `${list[i].name}: the line is at ${far} and mark ${marks} has been told`);
    }
    const mine = ways.filter(([id]) => id === i).map(([, far]) => far);
    assert.deepEqual(mine, [...mine].sort((a, b) => a - b), "it never goes back");
    assert.ok(mine.length > 20 && mine.at(-1) === last, `${list[i].name}: ${mine.at(-1)}`);
  }
});

test("the walk from Loughton sets out from Lopping Hall, whose painting stands clear of the pins and every name", async (t) => {
  for (const screen of SCREENS) {
    const { W, list, clear, pr, lifted, stroll, after, drawn, go } = await strolling(t, screen);
    const i = list.findIndex((w) => w.name === real.find((o) => o.id === "save-the-forest").title);
    const hall = W.marks.find((m) => m.id === "lopping-hall");
    go(i);
    stroll(i);
    const [raised] = lifted(i);
    assert.equal(raised.m, hall);
    const [x, foot] = pr(hall.p[0], 0, hall.p[1]);
    const [l, top, r] = [x - raised.px * 0.4, foot - raised.px, x + raised.px * 0.4];
    assert.ok(l > clear[0] && r < clear[2] && top > clear[1] - 2, `${screen.slice(0, 2)}: it is cut off`);
    for (let n = 0; n < TOLD * 5; n++) {
      after(0.2);
      const { marks, names } = drawn();
      for (const [mx, my, size] of marks) assert.ok(Math.hypot(mx - Math.max(l, Math.min(r, mx)), my - Math.max(top, Math.min(foot, my))) > size / 2 - 9, `${screen.slice(0, 2)}: a mark at ${mx},${my} is on it, ${[l, top, r, foot].map(Math.round)}, ${JSON.stringify(marks.map((m) => m.map(Math.round)))}`);
      for (const [name, b] of Object.entries(names)) assert.ok(!(b[0] < r - 6 && b[2] > l + 6 && b[1] < foot - 3 && b[3] > top + 6), `${screen.slice(0, 2)}: ${name} is on it, ${b.map(Math.round)} over ${[l, top, r, foot].map(Math.round)}`);
    }
  }
});

test("a round has one pin and one name at the station that it begins and ends at", async (t) => {
  const { list, stroll, after, drawn, go } = await strolling(t, SCREENS[0]);
  go(2);
  stroll(2);
  after(TOLD);
  const { marks, names } = drawn();
  assert.equal(list[2].stops.filter((s) => s[2] === "Loughton station").length, 2);
  assert.equal(marks.length, 6, "the station and the five pubs");
  assert.deepEqual(Object.keys(names), ["Loughton station"], "and it is told of as the round ends there");
});

test("a walk goes over the narrow gap between two towns to a stop that lies in it, and one that leaves the land ends at its edge", async () => {
  const [W, { laid }, { distLine }] = await Promise.all([forest(), engine("story/walk-lines.js"), engine("util.js")]);
  const walk = (id) => laid(W, handed().find(({ name }) => name === real.find((o) => o.id === id).title));
  for (const id of ["royal-hunting-forest", "lodge-and-connaught-water"]) assert.equal(walk(id).pins.at(-1).name, "Connaught Water", id);
  /* two that go on for kilometres beyond the last town */
  for (const id of ["essex-way-epping-start", "london-loop-section-19"]) {
    const [x, y] = walk(id).runs.at(-1).at(-1);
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
  const { list } = await strolling(t, SCREENS[0]);
  assert.ok(list.filter((walk) => walk.shown).length >= 20, "most walks with a route are on the land");
  assert.deepEqual([list.at(-1).shown, list.at(-1).near, list[0].shown, list[0].near], [false, false, true, true]);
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
  trees: { veterans: [0.1246, 0.4797, 0.6181], round: 0, on: 0, lift: 0, yaw: [-0.3, -0.46], pitch: 0.36, tall: [0.54, 0.46], whole: { yaw: -0.9, pitch: 0.75, share: [0.9, 0.84] } },
  halt: { box: [0.0385, 51.6195, 0.0525, 51.6305], yaw: -0.3, pitch: 0.55, train: ["main", "Buckhurst Hill"] },
  tag: { tagged: true, yaw: -0.45, pitch: 0.26, tall: 0.6, train: ["main", "Buckhurst Hill"] },
  cows: { herd: true, yaw: -0.25, pitch: 0.5, dist: 30 },
  walks: { walk: 0, yaw: -0.3, pitch: 0.95, share: [0.82, 0.8] },
  news: {},
};

// The view of one of those looks on a screen, `k` of the way through it. `arrived`: how much of the town's own streets and trees there is.
// The veteran trees as the page hands them over, from its own list of them, and the walk round them as the forest has it.
const VETERANS = [...fs.readFileSync(path.join(ROOT, "index.html"), "utf8").matchAll(/<li data-tag="(\d+)" data-at="([^"]+)" data-along="([^"]+)" data-kind="(\w+)"/g)].map(([, tag, at, along, kind]) => ({ tag, at: at.split(",").map(Number), along: Number(along), kind }));
const ROUND = { ...JSON.parse(fs.readFileSync(path.join(ROOT, "assets/home/story/veteran-walk.json"), "utf8")), colour: "#6a4220" };
async function rounding() {
  const [W, { laid }, { circuit, placesOf }] = await Promise.all([forest(), engine("story/walk-lines.js"), engine("story/veterans.js")]);
  const way = circuit(laid(W, ROUND).runs.flat(), placesOf(VETERANS), VETERANS.map(({ along }) => along));
  return () => ({ id: "veterans", way });
}
async function viewOf(look, k, screen, arrived = 1, walk = () => null, calm = () => false) {
  const [W, { stops }] = await Promise.all([forest(), engine("story/stops.js")]);
  const [w, h, insets] = screen;
  const seen = lens(screen);
  const view = stops({ W, size: () => ({ w, h }), phone: () => w < 800, tilt: () => 0.9, cam: seen.cam, fit: seen.fit, insets: () => insets, within: (_, work) => work(), everything: () => [], arrived: () => arrived, walk, calm, veterans: VETERANS, circuit: await rounding() });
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
  const ride = { ride: [LOOKS.woodford, LOOKS.halt], rail: "main", between: ["Woodford", "Buckhurst Hill"], yaw: [-0.35, -0.3], pitch: 0.5, dist: 46 };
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
test("the train is hidden behind London at the south end of the land, comes out over it carriage after carriage for about 3 seconds, and only then London goes and the camera rides on with the train to Woodford in one move", async () => {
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
    const seconds = (gone - out) * 13;
    assert.ok(out * 13 > 1.2 && out * 13 < 2 && seconds > 2.5 && seconds < 4, `${what}: it comes out at ${(out * 13).toFixed(1)}s, for ${seconds.toFixed(1)}s`);
    assert.ok((sets - gone) * 13 >= 0.45, `${what}: the camera sets off ${((sets - gone) * 13).toFixed(2)}s after London begins to go`);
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
/* the page's clock for it, in seconds: from when to when it stands, and where on the round (STOPS.trees, story.js) */
const HALTS = [[0, 0.3, 0], [2.9, 6.1, 0.1246], [9.7, 12.7, 0.4797], [14.9, 18, 0.6181], [20.1, 21.5, 1]];
const roundAt = (s) => {
  const n = HALTS.findLastIndex(([from]) => s >= from);
  const [[, leaves, a], [comes, , b] = HALTS[n]] = [HALTS[n], HALTS[n + 1]];
  const u = Math.min(1, Math.max(0, (s - leaves) / (comes - leaves || 1)));
  return n === HALTS.length - 1 ? 1 : a + (b - a) * u * u * (3 - 2 * u);
};
const standing = (land, towns) => ({ ...land, towns, townOf: (p) => towns.find(({ slug }) => slug === land.townOf(p)?.slug) });
test("the camera goes along with the line of the veteran tree walk, low over the woods, stands at three of its trees for three seconds, and never starts or stops with a jerk or shows the sky or the land's end", async () => {
  const [W, { xy }] = await Promise.all([forest(), engine("util.js")]);
  const land = ([x, y]) => [[0, 0], [0.4, 0], [-0.4, 0], [0, 0.4], [0, -0.4]].some(([a, b]) => W.townOf([x + a, y + b]));
  assert.equal(VETERANS.length, 8);
  for (const screen of FRONTS) {
    const [w, h] = screen;
    const steps = [];
    const n = 18 * 20;
    const { view, cam, aim, clear } = await viewOf(LOOKS.trees, 0, screen);
    let head = -1;
    for (let i = 0; i <= n; i++) {
      const to = {};
      const look = [{ ...LOOKS.trees, round: roundAt(i / 20) }, 0, screen[2]];
      const { trail } = view.aim(to, [look, look, 0]);
      assert.ok(trail.id === "veterans" && trail.head >= head, "the line only goes on");
      head = trail.head;
      steps.push(to);
      assert.ok(to.dist < steps[0].dist * 2.61 && to.pitch < 0.4, `${w}x${h}: it is seen from ${to.dist} at ${to.pitch}, and from ${steps[0].dist} at rest`);
      if (i % 20) continue;
      aim(to);
      for (let x = 0; x <= w; x += w / 12)
        for (let y = 0; y <= (w < 640 ? clear[3] : h); y += h / 12) {
          const way = new T.Vector3((x / w) * 2 - 1, 1 - (y / h) * 2, 0.5).unproject(cam).sub(cam.position);
          assert.ok(way.y < 0, `${w}x${h}, ${i}: the sky is in view`);
          const at = cam.position.clone().addScaledVector(way, -cam.position.y / way.y);
          assert.ok(land([at.x, at.z]), `${w}x${h}, ${i}: the land ends in view`);
        }
    }
    /* how far it goes in a twentieth of a second, as seen from where it is, and how much that changes in one */
    const paces = steps.slice(1).map((to, i) => Math.hypot(to.x - steps[i].x, to.z - steps[i].z) / to.dist);
    assert.ok(Math.max(...paces) < 0.05, `${w}x${h}: ${Math.max(...paces)}`);
    const jerk = Math.max(...paces.slice(1).map((v, i) => Math.abs(v - paces[i])));
    /* most of it where the way goes out to a tree and back again */
    assert.ok(jerk < 0.0095, `${w}x${h}: a jerk, ${jerk}`);
    for (const [from, to] of HALTS.slice(1, 4)) {
      const rest = paces.slice(Math.ceil(from * 20), Math.floor(to * 20));
      assert.ok(rest.length >= 58 && Math.max(...rest) < 0.0005, `${w}x${h}: it stands there`);
    }
  }
});

test("after the last of the trees that are told of the camera goes up until all of the walk is in the clear part of the screen, with its line all round", async () => {
  const [{ laid }, W] = await Promise.all([engine("story/walk-lines.js"), forest()]);
  const way = laid(W, ROUND).runs.flat();
  assert.ok(Math.hypot(way[0][0] - way.at(-1)[0], way[0][1] - way.at(-1)[1]) < 0.05, "it is a round");
  for (const screen of FRONTS) {
    const { view, pr, clear } = await viewOf({ ...LOOKS.trees, round: 1, on: -1, lift: 1 }, 0, screen);
    for (const [x, y] of way) {
      const [a, b] = pr(x, 0, y);
      assert.ok(a >= clear[0] && a <= clear[2] && b >= clear[1] && b <= clear[3], `${screen[0]}x${screen[1]}: ${a}, ${b}`);
    }
    const ups = [0, 0.25, 0.5, 0.75, 1].map((lift) => {
      const look = [{ ...LOOKS.trees, round: 0.6181 + 0.3819 * lift, on: -1, lift }, 0, screen[2]];
      const to = {};
      const { trail } = view.aim(to, [look, look, 0]);
      return [to.dist, trail.head];
    });
    assert.ok(ups.every(([dist, head], i) => !i || (dist > ups[i - 1][0] && head > ups[i - 1][1])), "up and on all the time");
    assert.ok(Math.abs(ups.at(-1)[1] - way.at(-1)[2]) < 1e-6);
  }
});

test("at each veteran tree all of that tree is in the middle of the clear part of the screen and takes about half of its height, with its tag on its trunk, a little taller than those round it", async (t) => {
  const [{ TREE }, { xy }] = await Promise.all(["stature.js", "util.js"].map(engine));
  const land = await forest();
  for (const screen of FRONTS) {
    const [w, h, insets] = screen;
    const size = TREE;
    /* its town's own trees are there, and are this large */
    const towns = land.towns.map((town) => ({ ...town, arrive: 1, fine: { trees: { ...wood([]), visible: true, material: { vertexShader: "", uniforms: { grow: { value: 1 }, bulk: { value: size }, giant: { value: new T.Vector2() } } } } } }));
    const { tale, scene, seen } = await telling(t, standing(land, towns), screen, false, { veterans: VETERANS });
    tale.veterans(ROUND);
    const step = (round, on, seconds = 2) => {
      const look = [{ ...LOOKS.trees, veterans: VETERANS.map(({ along }) => along), round, on }, 0, insets];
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
      return { tags };
    };
    for (const [i, { tag }] of VETERANS.entries()) {
      const { tags } = step(VETERANS[i].along, i);
      assert.deepEqual(tags.at(-1), [[`tag ${tag}`, 1]], "only the one that is told of has its tag up");
      const rise = tags.map((all) => all.find(([name]) => name === `tag ${tag}`)?.[1] || 0);
      assert.ok(rise.slice(1).every((v, n) => v - rise[n] < 0.35), `it does not pop up: ${rise.slice(0, 6)}`);
      const { on, foot, top, tag: { at: hangs, wide } } = tale.met();
      assert.equal(on, i);
      const what = `${w}x${h}, ${tag}: from ${top.map(Math.round)} to ${foot.map(Math.round)}`;
      assert.ok(top[1] >= seen.clear[1] && foot[1] <= seen.clear[3] && Math.abs(foot[0] - (seen.clear[0] + seen.clear[2]) / 2) < 12, what);
      const share = (foot[1] - top[1]) / (h - insets.top - insets.bottom);
      assert.ok(share > 0.38 && share < 0.56, `${what}: ${share} of the clear height`);
      const up = (foot[1] - hangs[1]) / (foot[1] - top[1]);
      assert.ok(up > 0.08 && up < 0.3 && Math.abs(hangs[0] - foot[0]) < 4 && wide < (foot[1] - top[1]) * 0.66, `${what}: its tag is ${up} of the way up, ${wide} wide`);
      /* beside one of those that stands in the same place */
      const [x, y] = xy(...VETERANS[i].at);
      const tall = (foot[1] - top[1]) / (seen.pr(x, 0, y)[1] - seen.pr(x, TREE, y)[1]);
      assert.ok(tall > 1.1 && tall < 1.4 && foot[1] - top[1] > 60, `${what}, ${tall} of those round it`);
    }
    /* back at the first, as for a reader who scrolls up again */
    assert.deepEqual(step(VETERANS[0].along, 0).tags.at(-1).map(([name]) => name), [`tag ${VETERANS[0].tag}`]);
  }
});

test("until the town's own trees have come, when all trees are larger, the veteran trees are seen from as much further off, whole as well", async () => {
  const { treeSize, PAINTED } = await engine("stature.js");
  const W = await forest();
  const { xy } = await engine("util.js");
  assert.equal(new Set(VETERANS.map(({ at }) => W.townOf(xy(...at)).slug)).size, 1, "all of them come with one town");
  for (const screen of FRONTS) for (const [i, { at }] of VETERANS.entries()) {
    const { pr, clear } = await viewOf({ ...LOOKS.trees, veterans: VETERANS.map(({ along }) => along), round: VETERANS[i].along }, 0, screen, 0);
    const [x, y] = xy(...at);
    const tall = 1.3 * treeSize(PAINTED[screen[0] < 800 ? 0 : 1].trees);
    const [foot, top] = [pr(x, 0, y), pr(x, tall, y)];
    assert.ok(top[1] > clear[1] && foot[1] < clear[3] && foot[1] - top[1] > 55, `${screen[0]}x${screen[1]}, ${i}: from ${top.map(Math.round)} to ${foot.map(Math.round)}`);
  }
});

test("the camera goes by the size that the veteran trees' own town has its trees at, whether the tagged tree's town has come or not, and the ground of the next of them is asked for as it leaves the one before", async () => {
  const [W, { stops }, { xy }] = await Promise.all([forest(), engine("story/stops.js"), engine("util.js")]);
  const screen = FRONTS[0];
  const [w, h, insets] = screen;
  const seen = lens(screen);
  const theirs = W.townOf(xy(...VETERANS[0].at));
  const circuit = await rounding();
  const viewWith = (come) => stops({ W, size: () => ({ w, h }), phone: () => true, tilt: () => 0.9, cam: seen.cam, fit: seen.fit, insets: () => insets, within: (_, work) => work(), everything: () => [], arrived: (town) => (come(town) ? 1 : 0), veterans: VETERANS, circuit });
  const off = (come) => viewWith(come).view(LOOKS.trees, 0, insets).dist;
  assert.equal(off((town) => town === theirs), off(() => true));
  assert.ok(off((town) => town !== theirs) > off(() => true) * 1.5);
  const view = viewWith(() => false);
  const places = VETERANS.map(({ at }) => xy(...at));
  const next = (round) => {
    const { x, z, dist } = view.last({ ...LOOKS.trees, round }, insets);
    if (dist > 2 * off(() => false)) return "all";
    const far = places.map(([a, b]) => Math.hypot(a - x, b - z));
    return far.indexOf(Math.min(...far));
  };
  assert.deepEqual([0, 0.1, 0.2, 0.4797, 0.5, 0.6181, 0.7, 1].map(next), [0, 0, 2, 2, 5, 5, "all", "all"]);
});

test("a reader who wants no movement has the first frame of a veteran tree with its tag as it stays, and nothing about it moves", async (t) => {
  const land = await forest();
  const towns = land.towns.map((town) => ({ ...town, fine: { trees: { ...wood([]), visible: true, material: { vertexShader: "", uniforms: { grow: { value: 1 }, bulk: { value: 0.3 }, giant: { value: new T.Vector2() } } } } } }));
  const { tale, scene, seen } = await telling(t, standing(land, towns), FRONTS[0], true, { veterans: VETERANS });
  const look = [{ ...LOOKS.trees, round: 0.1246 }, 0, FRONTS[0][2]];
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

test("from the station at Buckhurst Hill the camera goes over to the tagged tree in one short way, and does not draw back first", async () => {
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
    /* the number is whole from 0.335 of the way through, and the plate with the wood's name is gone by then (`lookup` and `PLATE`, assets/home/story.js) */
    assert.deepEqual([0, 0.2, 0.34].map((k) => seen([LOOKS.tag, k, screen[2]], tree, 0).tag), [0, 0, 0]);
    assert.equal(seen([LOOKS.tag, 0.5, screen[2]], tree, 0).tag, 1);
  }
});

test("the town that the tagged tree is beside is in the picture behind its wood, on a screen with room for that", async () => {
  for (const screen of FRONTS.filter(([w]) => w > 1000)) {
    const { W, view, pr, clear } = await viewOf(LOOKS.tag, 1, screen);
    const { buildings } = JSON.parse(require("node:zlib").gunzipSync(fs.readFileSync(path.join(ROOT, "places-map/data/osm-towns.json.gz"))));
    const { xy } = await engine("util.js");
    const houses = buildings.map(([, , [lon, lat]]) => xy(lon / 1e5, lat / 1e5)).filter(([x, y]) => Math.hypot(x - view.at[0], y - view.at[1]) < 14 && W.townOf([x, y])?.slug === "buckhurst-hill");
    const seen = houses.map(([x, y]) => pr(x, 0, y)).filter(([x, y]) => x > clear[0] && x < clear[2] && y > 0 && y < pr(view.at[0], 0, view.at[1])[1]);
    assert.ok(seen.length > 100, `${screen[0]}x${screen[1]}: ${seen.length} houses of Buckhurst Hill`);
  }
});

test("a veteran tree stands in a small glade of its own: the trees round it make way for it, and all of those between it and the camera", async () => {
  const [{ room }, { xy }] = await Promise.all(["story/story.js", "util.js"].map(engine));
  const met = { places: VETERANS.map(({ at }) => xy(...at)), yaw: -0.46 };
  for (const [x, y] of met.places) {
    const at = (ahead, side) => room(x + Math.sin(met.yaw) * ahead + Math.cos(met.yaw) * side, y + Math.cos(met.yaw) * ahead - Math.sin(met.yaw) * side, true, -0.3, met);
    assert.equal(at(0, 0), 0, "no other tree stands in its place");
    assert.equal(at(0.3, 0), 0.5, "in front of it");
    /* some of the others stand near one another */
    if (y === met.places[0][1]) {
      assert.deepEqual([at(-0.2, 0), at(0, 0.3), at(0, -0.3), at(0.8, 0.2), at(1.4, 0)], [0.5, 0.5, 0.5, 0.5, 0.5], "close round it, and in front of it");
      assert.deepEqual([at(-0.4, 0), at(0, 0.5), at(0, -0.5), at(1.7, 0)], [1, 1, 1, 1], "behind it, beside it and further off");
    }
  }
});

test("a line that the camera goes along, as on the way to the cows, is drawn as far as that has come, with its pins as it comes by, and begins again from its start", async (t) => {
  const { stroll, after, drawn } = await strolling(t, SCREENS[0]);
  const at = (head, seconds = 1.2, ...how) => { after(seconds, how[0], how[1], { id: 0, head }); return drawn(); };
  stroll(2);
  assert.ok(at(0, 2).names["King's Oak"], "it is there although the page has picked another");
  const pins = (all) => all.marks.length;
  const [one, some, all] = [at(1, 9), at(30, 9), at(200, 20)].map(pins);
  assert.ok(one >= 1 && some > one && all === 5, `${one}, ${some}, ${all} pins`);
  assert.equal(pins(at(1, 9)), one, "it begins again where it sets out");
  assert.equal(pins(at(1, 0.05, false, true)), one, "stopped, it goes no further");
  assert.equal(pins(at(1, 0.05, true)), 5, "with no movement wanted all of it is there");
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
  const after = go({ ...LOOKS.trees, on: 0 });
  const turned = towns.filter((_, i) => after[i] !== before[i]).map(({ slug }) => slug);
  const homes = new Set((await Promise.all(VETERANS.map(async ({ at }) => land.townOf((await engine("util.js")).xy(...at)).slug))));
  for (const slug of homes) assert.ok(turned.includes(slug), `${slug} has one of them`);
  assert.ok(turned.length <= 3, `${turned.length} towns: ${turned}`);
});

test("a veteran tree that is as tall and as light as before is not sent to the graphics card again", async (t) => {
  const land = await forest();
  const grow = { value: 1 };
  const towns = land.towns.map((town) => ({ ...town, arrive: 1, fine: { trees: { ...wood([]), visible: true, material: { vertexShader: "", uniforms: { grow, bulk: { value: 1 }, giant: { value: new T.Vector2() } } } } } }));
  const { tale, scene, seen } = await telling(t, standing(land, towns), FRONTS[0], false, { veterans: VETERANS });
  const look = [{ ...LOOKS.trees, on: 0 }, 0, FRONTS[0][2]];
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
  for (let i = 0; i < 3; i++) tale.step(0.05, 1, to.dist);
  const once = sent();
  for (let i = 0; i < 10; i++) tale.step(0.05, 1, to.dist);
  assert.deepEqual(sent(), once);
  grow.value = 0.9;
  tale.step(0.05, 1, to.dist);
  assert.ok(sent().every((n, i) => n > once[i]), "but a larger or a smaller one is");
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

test("from near a wood has a tree wherever there is room for one, none of them in a path or a pond, and further off only those of the file", async () => {
  const [W, { distLine, xy }, { TAGGED }, { treeGap }] = await Promise.all([forest(), engine("util.js"), engine("constants.js"), engine("stature.js")]);
  for (const { lon, lat, yaw, least } of [{ lon: 0.0428472, lat: 51.665398, yaw: 0.3, least: 3000 }, { ...TAGGED, yaw: 0.75, least: 300 }]) {
    const [ox, oy] = xy(lon, lat);
    const { trees, ways: all1 } = await streetsOf(W.townOf([ox, oy]).slug);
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
    /* behind an oak there: how far it is from anywhere in the wood to a tree */
    const bare = [];
    for (let back = 0.5; back < 4; back += 0.1) for (let side = -1.5; side <= 1.5; side += 0.1) {
      const p = [ox + Math.sin(yaw) * back + Math.cos(yaw) * side, oy - Math.cos(yaw) * back + Math.sin(yaw) * side];
      if (W.inWater(...p, 0.15) || ways.some((way) => distLine(...p, way.p) < 0.15)) continue;
      bare.push(Math.min(...here.map(([x, y]) => Math.hypot(x - p[0], y - p[1]))));
    }
    bare.sort((a, b) => a - b);
    assert.ok(bare[Math.floor(bare.length * 0.95)] < 0.24, `95% of it is within ${bare[Math.floor(bare.length * 0.95)]} of a tree`);
  }
});

test("the ride goes from station to station, and from the tagged tree the reader is behind the train from the start, whichever way it goes", async () => {
  const W = await forest();
  const line = W.routes.find((r) => r.n === "main");
  const [leytonstone, woodford, hill, loughton] = ["Leytonstone", "Woodford", "Buckhurst Hill", "Loughton"].map((name) => {
    const { p } = W.stations.find((s) => s.n === name);
    return line.cum[line.p.reduce((best, q, i) => (Math.hypot(q[0] - p[0], q[1] - p[1]) < Math.hypot(line.p[best][0] - p[0], line.p[best][1] - p[1]) ? i : best), 0)];
  });
  /* where the page has each station on the train's way */
  const halts = /data-halts="([^"]+)"/.exec(fs.readFileSync(path.join(ROOT, "index.html"), "utf8"))[1].split(" ").map(Number);
  assert.deepEqual(halts, [0, halts[1], halts[2], halts[2], halts[2], 1], "at Leytonstone, at Woodford, at Buckhurst Hill for that and for its trees, and at Loughton");
  for (const [name, at, halt] of [["Woodford", woodford, halts[1]], ["Buckhurst Hill", hill, halts[2]]]) {
    const share = (at - leytonstone) / (loughton - leytonstone);
    assert.ok(Math.abs(share - halt) < 0.02, `${name} is ${share} of the way from Leytonstone to Loughton`);
  }
  const OUT = { ...RIDE, ride: [LOOKS.halt, LOOKS.town], between: ["Buckhurst Hill", "Loughton"], yaw: [-0.3, -0.2], aboard: true };
  const HOME = { ...RIDE, ride: [LOOKS.woodford, LOOKS.halt], between: ["Woodford", "Buckhurst Hill"], yaw: [-0.35, -0.3], aboard: true, back: true };
  for (const screen of FRONTS) for (const [look, k] of [[OUT, 0], [HOME, 1]]) {
    const { to } = await viewOf(look, k, screen);
    assert.ok(Math.abs(to.dist - 46) < 1, `${look.between} on ${screen[0]}: from ${to.dist}`);
    const { to: slow } = await viewOf({ ...look, aboard: false }, k, screen);
    assert.ok(Math.abs(slow.dist - 46) > 1, "and else the station is seen first");
  }
});

test("while the veteran trees are met the train goes from Buckhurst Hill to Loughton, and stands there when the camera comes back to it", async () => {
  const [W, { xy }] = await Promise.all([forest(), engine("util.js")]);
  const { view } = await viewOf(LOOKS.trees, 0, FRONTS[0]);
  const train = (far) => view.aim({}, Array(2).fill([{ ...LOOKS.trees, train: ["main", "Buckhurst Hill", "Loughton", far] }, far, FRONTS[0][2]]).concat(0)).riding;
  const waits = (look) => view.aim({}, [[look, 0, FRONTS[0][2]], [look, 0, FRONTS[0][2]], 0]).riding;
  assert.equal(train(0).d, waits(LOOKS.halt).d);
  assert.equal(train(1).d, waits(LOOKS.town).d);
  const way = Math.sign(train(1).d - train(0).d);
  const all = [0.2, 0.4, 0.6, 0.8].map(train);
  all.forEach(({ d, way: goes }, i) => assert.ok(goes === way && (d - (all[i - 1] || train(0)).d) * way > 0, "on and on, with its head to Loughton"));
});

test("the way from Buckhurst Hill's station to the wood is drawn in the app's dashes, with the wood's name at its end and no number", async (t) => {
  const { tale, at } = await cast(t, SCREENS[0]);
  const wood = PAGE_WALKS.findIndex(({ id }) => id === "knighton-wood");
  tale.walks(structuredClone(PAGE_WALKS));
  const secs = tale.stroll(wood, { quick: 0.6 });
  assert.ok(secs > 2 && secs < 5, `${secs} seconds`);
  const { laid } = await engine("story/walk-lines.js");
  const { pins, runs, long } = laid(await forest(), PAGE_WALKS[wood]);
  assert.deepEqual(pins.map(({ name, n }) => [name, n]), [["Knighton Wood", ""]]);
  assert.equal(runs.length, 1);
  assert.ok(Math.abs(long * 111.2 - PAGE_WALKS[wood].metres) < 25, `${long * 111.2} m`);
  assert.ok(at);
});

test("no walk of the page takes longer to tell than it is given, each of its stops is still there to be read, and the last has as long as ever", async () => {
  const [W, { laid, paced }] = await Promise.all([forest(), engine("story/walk-lines.js")]);
  for (const walk of PAGE_WALKS.filter(({ dashes }) => !dashes)) {
    const route = laid(W, walk);
    const slow = paced(route, true, 0);
    const { ends, calls } = paced(route, true, 0, { quick: 0.8, within: 18 });
    assert.ok(ends <= 18.01 && ends < slow.ends, `${walk.id}: ${ends} seconds, and ${slow.ends} before`);
    calls.slice(1).forEach((at, i) => assert.ok(at - calls[i] > 1.6, `${walk.id}: stop ${i + 1} is there for ${at - calls[i]} seconds`));
    assert.deepEqual(paced(route, true, 0, { within: 1000 }).calls, slow.calls, "with time enough it is as it was");
  }
});

test("the tagged oak stands in a wood, with no house near it, and the camera looks into that", async () => {
  const [W, { xy }, { TAGGED }] = await Promise.all([forest(), engine("util.js"), engine("constants.js")]);
  const [x, y] = xy(TAGGED.lon, TAGGED.lat);
  assert.equal(W.townOf([x, y])?.slug, "buckhurst-hill");
  const { yaw } = LOOKS.tag;
  /* a hundred metres to each side of it and in front of it, and three hundred behind */
  const all = [];
  for (let far = -0.9; far <= 2.7; far += 0.3) for (let side = -0.9; side <= 0.9; side += 0.3) all.push([x - Math.sin(yaw) * far + Math.cos(yaw) * side, y - Math.cos(yaw) * far - Math.sin(yaw) * side]);
  const { buildings } = JSON.parse(require("node:zlib").gunzipSync(fs.readFileSync(path.join(ROOT, "places-map/data/osm-towns.json.gz"))));
  const near = buildings.map(([, , [lon, lat]]) => xy(lon / 1e5, lat / 1e5)).filter(([a, b]) => Math.hypot(a - x, b - y) < 0.9);
  assert.deepEqual(near, []);
  const { trees } = await streetsOf("buckhurst-hill");
  const stand = Array.from({ length: trees.n }, (_, i) => [trees.x[i], trees.y[i]]);
  const bare = all.filter(([a, b]) => W.townOf([a, b])?.slug === "buckhurst-hill" && !W.inWater(a, b, 0.4) && !stand.some(([u, v]) => Math.hypot(u - a, v - b) < 0.6));
  assert.ok(bare.length < all.length * 0.1, `${bare.length} of ${all.length} places have no tree near them`);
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
  const north = (await hunting(SCREENS[2], collars("north", 9))).herd;
  const [, there] = COW_WAYS;
  assert.equal(wayTo(COW_WAYS, north).metres, there.metres, "one that the map shows on another field is as far as its own pasture is");
  assert.equal(wayTo([{ ...there, metres: undefined }], north).metres, null, "and has no distance where that is not known");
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
  for (const name of ["oak-1056.webp", "tag-ring.webp", "tag-1056.webp", "walk-badges.webp"]) assert.ok(pictures.some((picture) => picture.name === name), `${name} is there`);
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
  assert.deepEqual(Object.keys(real).filter((name) => !(name in quiet)), ["wake", "ahead", "look", "rested", "aim", "drop", "few", "light", "walks", "stroll", "coin", "ways", "sights", "veterans", "herds", "far", "cheer", "met", "tag", "point", "streets"]);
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
  const OAK = "oak-1056.webp,tag-1056.webp,tag-ring.webp";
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

test("a coin and a beer that did not come are asked for again as the next walk sets out, not in every frame, and never once they have come", async (t) => {
  const { list, strolls, take, stroll, go, after, drawn } = await strolling(t, SCREENS[0], true);
  const net = patchy();
  take();
  const PUBS = list.findIndex((w) => w.trees?.length && w.stops.some((s) => s[3]?.pub));
  const walk = async (i) => {
    stroll(-1);
    after(0.5);
    net.asked.length = 0;
    go(i);
    stroll(i);
    after(0.1);
    await new Promise(setImmediate);
    after(TOLD * 2);
    await new Promise(setImmediate);
    return net.asked.sort();
  };
  const PAY = ["beer.png", "coin-front.webp"];
  assert.deepEqual(await walk(PUBS), PAY);
  assert.deepEqual([drawn().coins, drawn().beers], [{}, []], "the walk goes on without them");
  assert.deepEqual(await walk(PUBS), PAY, "once for each time that a walk sets out");
  net.signal = true;
  assert.deepEqual(await walk(PUBS), PAY);
  assert.ok(Object.keys(drawn().coins).length && drawn().beers.length, "they are there");
  assert.deepEqual(await walk(PUBS), []);
  strolls.dispose();
});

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
  const view = stops({ W, size: () => ({ w, h }), phone: () => w < 800, cam, fit, tilt: () => 0.9, insets: () => insets, within: (_, work) => work(), walk: () => null, arrived: () => 1, everything: () => [] });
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
const RIDE = { ride: [LOOKS.woodford, LOOKS.town], rail: "main", between: ["Woodford", "Loughton"], yaw: [-0.35, -0.2], pitch: 0.5, dist: 46 };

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
  return { W, tale, at, step, calls, told, view, cam, ready: () => tale.ready({ fleet }) };
}
const ALL = { yaw: -0.62, pitch: 0.7, share: [0.98, 0.88, -0.02] };

/* The walks that set out from a station, with the train that the page's own list has for each, and a fleet of plain trains that the story leads. `play(seconds)` lets time go by as the page
   and the camera do, and writes down after every frame where the train is, how much of it there is, and where "You" stands */
const TO_WALKS = PAGE_WALKS.filter(({ id }) => FEATURED.includes(id));
async function comingIn(t, screen, n, how = {}) {
  const { leader } = await engine("story/story.js");
  const [plates, stands, frames] = [[], [], []];
  const W = await forest();
  const trains = W.routes.filter(({ trains }) => trains).map((r) => ({ r, d: r.len / 2, dir: 1, lane: 1, v: 5, dwell: 0 }));
  const fleet = { lead: leader(trains) };
  const list = structuredClone(TO_WALKS);
  const { tale, at, view, cam } = await cast(t, screen, { ...how, fleet, host: { onHalt: (id, on) => plates.push(id === null ? null : [id, on]), stand: (to) => stands.push(to) } });
  document.createElement = lettered;
  tale.walks(list);
  const look = (i) => ({ walk: i, yaw: -0.3, pitch: 0.95, share: [0.82, 0.8] });
  const { line, station, from } = list[n].train;
  const ours = trains.find(({ r }) => r.n === line);
  const place = (name) => { const { p } = W.stations.find((s) => s.n === name); const all = Array.from({ length: Math.ceil(ours.r.len * 20) }, (_, i) => i / 20); return all.reduce((a, b) => { const far = (d) => Math.hypot(W.where(ours.r, d)[0] - p[0], W.where(ours.r, d)[1] - p[1]); return far(b) < far(a) ? b : a; }); };
  const secs = tale.stroll(n, { reads: true });
  const play = (seconds, i = n) => { for (let s = 0; s < seconds - 1e-6; s += 0.05) { at(look(i), look(i), 0, 1); if (!how.calm) fleet.lead.drive(0.05); frames.push({ d: ours.d, here: ours.here ?? 1, led: fleet.lead.has(ours), you: stands.at(-1), plate: plates.at(-1) }); } };
  return { W, tale, view, cam, list, ours, secs, play, frames, plates, stands, end: place(station), before: place(from) };
}
for (const [n, screen] of [[2, SCREENS[1]], [2, SCREENS[4]]]) test(`a walk that sets out from a station begins with its train, which comes in, brakes and stands there, and only then "You" gets off and the walk sets out: ${TO_WALKS[n].id} on ${screen[0]}px`, async (t) => {
  const { W, tale, cam, list, play, frames, plates, stands, secs, end, before, view } = await comingIn(t, screen, n);
  const way = Math.sign(end - before);
  play(5.3);
  /* it goes out of sight where it was, and is seen again only on its way in */
  frames.slice(1).forEach(({ d, here }, i) => assert.ok(Math.abs(d - frames[i].d) < 0.6 || frames[i].here < 0.2 || here < 0.2, `it jumps from ${frames[i].d} to ${d}`));
  const seen = frames.filter(({ here }) => here === 1).slice(-70);
  seen.slice(1).forEach(({ d }, i) => assert.ok((d - seen[i].d) * way > -1e-3, "it never goes back"));
  const pace = seen.slice(1).map(({ d }, i) => Math.abs(d - seen[i].d));
  assert.ok(pace[5] > 0.05, "it is still well on its way");
  assert.ok(pace.at(-1) < 0.005, "and stands in the end");
  assert.ok(pace.slice(15).every((v, i, all) => !i || v <= all[i - 1] + 0.004), "braking all the while");
  assert.ok(Math.abs(seen.at(-1).d - end) < 3, `it stands at ${seen.at(-1).d}, and the station is at ${end}`);
  /* its name is over it, clear of the card and of the journey's buttons */
  const [, [x, y]] = plates[0];
  const [w, h, { left, right, top, bottom }] = screen;
  assert.equal(plates[0][0], n);
  assert.ok(x - 115 >= left && x + 115 <= w - right && y - 100 >= top && y <= h - bottom, `${[x, y]}`);
  const [px, py] = W.stations.find(({ n: name }) => name === list[n].train.station).p;
  const q = new T.Vector3(px, 0, py).project(cam);
  assert.ok(Math.hypot(((q.x + 1) / 2) * w - x, ((1 - q.y) / 2) * h - y) < 25, "and it is where the camera then shows the station");
  /* "You" is there once the train stands, in the place of the name */
  assert.equal(plates.length, 2);
  assert.equal(plates[1], null);
  const off = frames.findIndex(({ you }) => you);
  assert.ok(off > 0 && Math.abs(frames[off].d - frames.at(-1).d) < 0.05, "nobody gets off a train that still goes");
  assert.equal(frames[off].plate, null);
  assert.ok(Math.hypot((frames[off].you.lon - list[n].at[0]) * 69000, (frames[off].you.lat - list[n].at[1]) * 111195) < 60, "at the station");
  const near = { ...view };
  play(4);
  assert.ok(!stands.at(-1), "and is gone once the walk is on its way");
  assert.ok(Math.hypot(view.x - near.x, view.z - near.z) > 3 && view.pitch > near.pitch + 0.2, "the camera has gone back to all of the walk");
  assert.equal(frames.at(-1).led, false, "and the train is let go of");
  const plain = structuredClone(list);
  delete plain[n].train;
  tale.stroll(-1);
  tale.walks(plain);
  const { TRAIN } = await engine("story/walks.js");
  assert.ok(Math.abs(secs - tale.stroll(n, { reads: true }) - TRAIN.leads) < 1e-6, "and the page is told how much longer the walk takes");
});

test("a reader who goes on to another walk while the train comes in leaves nothing of it behind, and it comes in again for one who comes back", async (t) => {
  const { tale, play, frames, plates, stands } = await comingIn(t, SCREENS[1], 2);
  play(2.5);
  assert.deepEqual([frames.at(-1).led, plates.length], [true, 1]);
  tale.stroll(0, { reads: true });
  play(1.2, 0);
  assert.deepEqual([frames.at(-1).led, plates.at(-1)], [false, null]);
  assert.ok(stands.at(-1)?.lon > 0.05, "You stands where the way to the other walk begins");
  tale.stroll(2, { reads: true });
  play(3);
  assert.equal(frames.at(-1).led, true);
  assert.equal(plates.at(-1)?.[0], 2);
});

for (const [who, how] of [["wants no movement", { calm: true }], ["has stopped it", { halted: () => true }]]) test(`for a reader who ${who} the train stands at the platform at once and stays there, with the walk`, async (t) => {
  const { play, frames, plates, end, view } = await comingIn(t, SCREENS[1], 2, how);
  play(2);
  const { dist } = view;
  assert.ok(Math.abs(frames.at(-1).d - end) < 3);
  play(8);
  assert.ok(Math.abs(frames.at(-1).d - end) < 3 && frames.at(-1).led);
  assert.ok(Math.abs(view.dist - dist) < dist * 0.02, "the camera has nothing to wait for");
  assert.ok(plates.every((v) => v === null), "and no name comes and goes");
});

test("the followed train has Leytonstone to itself: one in the picture drives on out of it without a stop, one out of it is put away, and they are back only out of the picture", async () => {
  const { leader, alone } = await engine("story/story.js");
  const at = (look, next = look) => alone({ mix: [[look, 0], [next, 0], 0] });
  const waits = { box: [], train: ["main", "Leytonstone"] };
  assert.ok(at(waits) && at({ rail: "main", between: ["Leyton", "Leytonstone"] }, waits) && at({ ride: [waits, LOOKS.woodford], rail: "main", between: ["Leytonstone", "Woodford"] }));
  assert.ok(!at(ALL) && !at(LOOKS.woodford) && !at(RIDE));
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
    const [from, into] = [look(LOOKS.woodford), look(LOOKS.town)];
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
  const { fall, WHOLE, SHORT } = await engine("story/drop.js");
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
    assert.equal(at(lands + how.settles + 1e-6).more, false);
    assert.ok(how.falls + how.settles <= most + 1e-9);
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
