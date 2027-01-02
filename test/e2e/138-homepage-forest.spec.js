// @ts-check
/**
 * The homepage's own 3D forest (places-map/src with its story), as the page has it: what it does while the reader is
 * further down the page, or has stopped everything that moves by itself. The page's side has its own tests, with a stand-in
 * for the forest (18-homepage-story.spec.js).
 */
const { test, expect } = require("@playwright/test");
const { waitForFrames } = require("./helpers");
const ARRIVALS = require("../fixtures/leytonstone-arrivals.json");

const INSETS = { left: 0, right: 0, top: 8, bottom: 392 };
// The veteran trees as the page has them, and the walk round them.
const VETERANS = [...require("node:fs").readFileSync(require("node:path").join(__dirname, "../../index.html"), "utf8").matchAll(/<li data-tag="(\d+)" data-at="([^"]+)" data-kind="(\w+)"/g)].map(([, tag, at, kind]) => ({ tag, at: at.split(",").map(Number), kind }));
const ROUND = require("../../assets/home/story/veteran-walk.json");
/* all of them from above, `lit`: the one that the card tells of */
const above = (lit) => ({ veterans: true, lit, yaw: -0.9, pitch: 0.75, share: [0.9, 0.84] });
const MET = above(5);
const HERD = { herd: true, yaw: -0.25, pitch: 0.5, dist: 30 };
/* the search for the cows once the nearest has been picked */
const SEARCH = { herd: true, yaw: -0.25, hunt: { pitch: 0.75, share: [0.62, 0.56], out: {}, known: true, picked: true } };
/* A clock that goes no faster than the frames do, so that the forest is drawn as finely as on a device that keeps up: a slow one has it plainer, which is another picture. Before the page is opened */
const keepsUp = (page) => page.addInitScript(() => {
  const [now, frame] = [performance.now.bind(performance), requestAnimationFrame.bind(window)];
  let [clock, from, real] = [now(), now(), 0];
  performance.now = () => clock + Math.min(16, now() - from);
  window.requestAnimationFrame = (f) => frame((t) => { if (t !== real) { real = t; clock += 16.7; from = now(); } f(clock); });
});
// The forest alone on a page. `drawn: false`: all of its work but the last step, which takes nearly all of a frame in software.
// `quick`: as on a device that keeps up (`keepsUp`).
// `late`: every frame carries a time 2 ms before the one that the page's clock had until then, as a frame does that began just before the page drew something.
// `london: false`: the painted London is left out, as on the homepage.
async function forest(page, { drawn = false, quick = false, late = false, size = [390, 664], insets = INSETS, london = undefined, is = {}, wakes = false, app = false } = {}) {
  const [width, height] = size;
  await page.setViewportSize({ width, height });
  if (quick) await keepsUp(page);
  if (late) await page.addInitScript(() => {
    const frame = requestAnimationFrame.bind(window);
    let [clock, began, real] = [performance.now(), 0, 0];
    performance.now = () => clock;
    window.requestAnimationFrame = (f) => frame((t) => { if (t !== real) { real = t; began = clock - 2; clock += 16.7; } f(began); });
  });
  await page.route("**/forest-alone", (route) => route.fulfill({ contentType: "text/html", body: `<!doctype html><style>body{margin:0}</style><div id="stage" style="position:relative;width:${width}px;height:${height}px"></div><script src="${app ? "/js/places-map-3d.js" : "/assets/home/forest-3d.js"}"></script>` }));
  await page.goto("/forest-alone");
  await page.evaluate(async ([insets, drawn, london, veterans, is, wakes]) => {
    if (!drawn) for (const name of ["drawElements", "drawElementsInstanced", "drawArrays", "drawArraysInstanced"]) WebGL2RenderingContext.prototype[name] = () => {};
    // With nothing drawn this browser stops giving out frames after a while, unless the page itself asks for them.
    (function frames() { requestAnimationFrame(frames); })();
    const w = /** @type {any} */ (window);
    w.is = { unseen: false, until: false, stirs: undefined, watch: false, stopped: false, calm: false, you: null, errors: [], ...is };
    // Where You is in every frame, from the one in which the forest covers its picture: { ms, up: the lower edge of its bubble over its place, wide, high, foot, rise }
    w.seen = [];
    let fail = () => {};
    const failed = new Promise((done) => { fail = () => done(null); });
    const api = (w.api = await (w.HomeForest3d || w.PlacesMap3d).create({
      stage: document.getElementById("stage"), assetBase: "/data/places-map/", insets: () => insets, pins: () => [], dark: () => false, london, calm: () => w.is.calm, busy: () => false, waiting: () => true,
      herdSign: (metres) => ({ text: `${metres} m`, icon: "/assets/home/cow.png" }), veterans, free: () => false, unseen: () => w.is.unseen, you: () => w.is.you, ...(w.PlacesMap3d && { cows: () => [], names: () => [] }), stirs: () => w.is.stirs, follow: () => w.is.follow, stopped: () => w.is.stopped, onError: (error) => { w.is.errors.push(String(error)); fail(); },
    }));
    w.go = (look, k = 0) => api.look?.({ mix: [[look, k, insets], [look, k, insets], 0], names: 0 });
    w.go({});
    await api.prepare("forest");
    // One that has failed is never there.
    await Promise.race([api.open({ wakes, until: () => w.is.until }), failed]);
    const from = performance.now();
    // As the page has it on a wide screen: from the view of the still picture to that of the opening, which takes so long.
    if (w.is.turns) (function turn() {
      const { still, rests, ms } = w.is.turns;
      const u = Math.min(1, (performance.now() - from) / ms);
      api.look({ mix: [[still, 0, insets], [rests, 0, insets], u * u * (3 - 2 * u)], names: 1 });
      if (u < 1) requestAnimationFrame(turn);
    })();
    (function look() {
      const you = api.state.you;
      const [, top, wide, high] = you?.bubble || [0, 0, 0, 0];
      w.seen.push({ ms: performance.now() - from, stand: w.is.both ? api.spots().filter((m) => w.is.both.includes(m.id)).map((m) => [m.id, m.seen ? m.pop : 0]) : [], towns: w.is.watch ? api.state.towns.map(({ slug, y }) => [slug, y]) : [], names: w.is.watch ? api.state.names.length : 0, you: !!you, bottom: top + high, wide, high, foot: you?.foot, rise: you?.rise });
      requestAnimationFrame(look);
    })();
  }, /** @type {const} */ ([insets, drawn, london, VETERANS, is, wakes]));
}
const go = (page, look) => page.evaluate((look) => void window.go(look), look);
const set = (page, is) => page.evaluate((is) => void Object.assign(window.is, is), is);
const state = (page, ...names) => page.evaluate((names) => names.map((name) => window.api.state[name]), names);
const frames = async (page) => (await state(page, "frames"))[0];
/* Until the forest has drawn nothing for a second and more, and what it did draw is there. On a slow machine a second is less than one frame, the graphics are behind the page, and before the
   forest is drawn more plainly it lets a few frames go by empty (places-map/src/quality.js). So all that was drawn is waited for (a pixel of it is read), and a good many of the browser's own frames too */
async function atRest(page) {
  let was = -1;
  await expect.poll(async () => {
    await page.evaluate(() => {
      const gl = /** @type {HTMLCanvasElement} */ (document.querySelector(".places-map-3d-scene")).getContext("webgl2");
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    });
    await waitForFrames(page, 12);
    const now = await frames(page);
    const rests = now === was;
    was = now;
    return rests;
  }, { intervals: [1000], timeout: 45_000 }).toBe(true);
}

// until the streets and houses of these towns stand there, and what is in view is as fine as it is going to be
const streetsThere = (page, ...towns) => expect.poll(async () => {
  const [detailed, streets] = await state(page, "detailed", "streets");
  return detailed && towns.every((town) => (streets.find(({ slug }) => slug === town)?.there ?? 0) >= 1);
}, { timeout: 90_000 }).toBe(true);
// The page on a clock that stands from before it is there: no time goes by on it but what is wound on, however long the machine takes over anything
async function standing(page) {
  const now = Date.now();
  await page.clock.install({ time: now });
  await page.clock.pauseAt(now + 1);
}
/* on until it `is`: a frame for each `ms`, as that is what a slow machine takes longest over, and so much real time between them (`every`) */
async function windUntil(page, is, { ms = 50, every = 10 } = {}) {
  await expect.poll(async () => {
    if (await is()) return true;
    await page.clock.fastForward(ms);
    return false;
  }, { intervals: [every], timeout: 90_000 }).toBe(true);
}
/* the reader stops it there, and time goes by again */
async function stopThere(page) {
  await page.getByRole("button", { name: "Pause", exact: true }).evaluate((el) => /** @type {HTMLElement} */ (el).click());
  await page.clock.resume();
}
/* The forest is there. Its files take real time to come, and the page does without them after eight seconds of its own, so those go by far slower than real ones */
const covered = (page) => windUntil(page, () => page.locator(".story").evaluate((el) => el.matches(".is-covered")), { every: 250 });
/* From here on nothing is drawn on the screen until it is `shown`: a wind-up to a moment is a hundred frames or so that nobody looks at, and a machine without a graphics card may take a second to
   draw one. All else is done as ever, with what the forest draws for itself (its shadows). Before the page is opened */
const unseen = (page) => page.addInitScript(() => {
  const w = /** @type {any} */ (window);
  const gl = /** @type {any} */ (WebGL2RenderingContext.prototype);
  const own = new WeakSet();
  const { bindFramebuffer } = gl;
  gl.bindFramebuffer = function (target, buffer) {
    if (target !== this.READ_FRAMEBUFFER) own[buffer ? "add" : "delete"](this);
    return bindFramebuffer.call(this, target, buffer);
  };
  for (const name of ["drawElements", "drawElementsInstanced", "drawArrays", "drawArraysInstanced"]) {
    const draw = gl[name];
    gl[name] = function (...args) { if (w.shown || own.has(this)) draw.apply(this, args); };
  }
});
/* It has come to rest unseen, and is drawn: as the page comes into view again the forest draws what is there */
async function shown(page) {
  await atRest(page);
  const before = await frames(page);
  await page.evaluate(() => { /** @type {any} */ (window).shown = true; document.dispatchEvent(new Event("visibilitychange")); });
  await expect.poll(() => frames(page), { timeout: 30_000 }).toBeGreaterThan(before);
  await atRest(page);
}
test.describe("the homepage's 3D forest", () => {
  test.beforeEach(({}, info) => { test.skip(info.project.name !== "mobile", "one engine, the same on every screen"); });

  for (const [name, size, insets] of /** @type {const} */ ([["a phone", [390, 664], INSETS], ["a wide screen", [1280, 800], { left: 540, right: 10, top: 16, bottom: 66 }]])) test(`on ${name} Bancroft's School and Loughton Station are what they are in the app with all of the forest in view, from the first frame on: as large, in the same place and of the same shape`, async ({ page }) => {
    test.setTimeout(90_000);
    // Beside the church next to it, as the two maps may lie a little differently on the screen: how wide and high it is, and how far to its side and over it.
    const seen = () => page.evaluate(() => {
      const all = /** @type {any} */ (window).api.spots();
      return Object.fromEntries([["historic-bancrofts-school", "church-all-saints"], ["station-loughton", "church-loughton"]].map(([id, by]) => {
        const [m, church] = [id, by].map((name) => all.find((v) => v.id === name));
        const tall = church.at[1] - church.top[1];
        const { box: [left, top, right, foot] } = m.shape || { box: [0, 0, 0, 0] };
        return [id, m.shape && m.pop > 0.98 ? [right - left, foot - top, (left + right) / 2 - church.at[0], foot - church.at[1]].map((v) => v / tall) : "not there"];
      }));
    });
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await forest(page, { size, insets });
    const first = await seen();
    const checkStationSize = async () => {
      const metres = await page.evaluate(() => /** @type {any} */ (window).api.spots().find((m) => m.id === "station-loughton").metres);
      expect(metres).toHaveLength(3);
      metres.forEach((m, i) => expect(m).toBeLessThanOrEqual([32.25, 44.25, 10.5][i] + .02));
    };
    await checkStationSize();
    await waitForFrames(page, 60);
    const home = await seen();
    await checkStationSize();
    await forest(page, { size, insets, app: true });
    await expect.poll(async () => Object.values(await seen()).includes("not there"), { timeout: 40_000 }).toBe(false);
    await waitForFrames(page, 60);
    const app = await seen();
    await checkStationSize();
    for (const [when, is] of /** @type {const} */ ([["in the first frame", first], ["at rest", home]])) for (const [id, own] of Object.entries(app)) {
      expect(is[id], `${id} ${when}`).not.toBe("not there");
      own.forEach((v, i) => expect(Math.abs(is[id][i] - v), `${id} ${when}: ${["its width", "its height", "how far to its side", "how far up"][i]}, ${is[id]} and in the app ${own}`).toBeLessThan(0.2));
    }
  });

  for (const calm of [false, true]) test(`Bancroft's School and Loughton Station stay up all the while where the 3D picture of one is late and that of the other does not come, and the late one is then its 3D shape${calm ? ", with reduced motion too" : ""}`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.emulateMedia({ reducedMotion: calm ? "reduce" : "no-preference" });
    const both = ["historic-bancrofts-school", "station-loughton"];
    for (const [late, missing] of [both, [...both].reverse()]) {
      const sheet = (id) => `**/shapes/shaped/${id}.webp`;
      await page.unrouteAll({ behavior: "ignoreErrors" });
      // On its way until the forest has been up for a while, however fast that was made.
      let comes = () => {};
      const held = new Promise((done) => { comes = () => done(null); });
      await page.route(sheet(late), async (route) => { await held; await route.continue().catch(() => {}); });
      await page.route(sheet(missing), (route) => route.abort());
      await forest(page, { is: { calm, both } });
      const shape = (id) => page.evaluate((id) => !!(/** @type {any} */ (window).api.spots().find((m) => m.id === id).shape), id);
      expect(await shape(late), `the picture of ${late} is still on its way as the forest comes up`).toBe(false);
      await page.waitForTimeout(2500);
      comes();
      await expect.poll(() => shape(late), { timeout: 20_000 }).toBe(true);
      await waitForFrames(page, 60);
      expect(await shape(missing)).toBe(false);
      const gone = await page.evaluate(() => /** @type {any} */ (window).seen.flatMap(({ ms, stand }) => stand.filter(([, pop]) => pop < 0.9).map(([id, pop]) => `${id} ${pop.toFixed(2)} after ${Math.round(ms)} ms`)));
      expect(gone.slice(0, 4), `${late} late, ${missing} missing: frames without one of them`).toEqual([]);
    }
  });

  test("comes up and is drawn on where a frame began a little before the last picture was drawn, and goes as fast as the clock does", async ({ page }) => {
    test.setTimeout(60_000);
    await forest(page, { late: true });
    const errors = () => page.evaluate(() => window.is.errors);
    expect(await errors()).toEqual([]);
    await expect(page.locator(".places-map-3d-scene")).toHaveCSS("opacity", "1");
    const before = await frames(page);
    await expect.poll(() => frames(page), "its trains and cows go on").toBeGreaterThan(before + 5);
    // It fades away in 0.3 s, also with a picture drawn at once in every frame, as while the page is resized: no time goes back, and none is counted twice.
    const [took, faded] = await page.evaluate(() => new Promise((done) => {
      const { api } = /** @type {any} */ (window);
      let [n, from, full] = [0, 0, 0];
      api.hide();
      (function on() {
        api.resize();
        if (!n) [from, full] = [performance.now(), api.state.fade];
        if (n++ < 10) requestAnimationFrame(on);
        else done([performance.now() - from, full - api.state.fade]);
      })();
    }));
    expect(faded * 300).toBeCloseTo(took, 0);
    expect(await errors()).toEqual([]);
  });

  test("draws nothing while the reader is further down the page, gives its canvas back after a while, and is whole as soon as it is in view again", async ({ page }) => {
    test.setTimeout(180_000);
    await forest(page);
    const before = await frames(page);
    await expect.poll(() => frames(page), "in view its trains and cows go on").toBeGreaterThan(before + 2);
    await set(page, { unseen: true });
    await waitForFrames(page, 20);
    const [left, trains] = await state(page, "frames", "carriages");
    // The page goes on asking for things, as when it is resized or a list has come.
    await go(page, HERD);
    const resize = () => page.evaluate(() => window.api.resize());
    await resize();
    await waitForFrames(page, 90);
    expect(await state(page, "frames", "carriages")).toEqual([left, trains]);
    const scene = page.locator(".places-map-3d-scene");
    const size = () => scene.evaluate((c) => [c.width, c.height]);
    const whole = await size();
    expect(whole[0]).toBeGreaterThan(300);
    await expect.poll(size, { timeout: 20_000 }).toEqual([2, 2]);
    // The browser's bars come back there, and the cows answer: nobody sees it, so it stays as small as that.
    await page.evaluate(() => { document.getElementById("stage").style.height = "600px"; });
    await resize();
    await waitForFrames(page, 20);
    expect(await size()).toEqual([2, 2]);
    // The page resizes it as it comes into view. In the first frame that is drawn the canvas has its size, and shows. It has been given that once: each time takes its memory anew.
    const first = await page.evaluate((left) => new Promise((done) => {
      const scene = /** @type {HTMLCanvasElement} */ (document.querySelector(".places-map-3d-scene"));
      const own = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, "width");
      let times = 0;
      Object.defineProperty(scene, "width", { configurable: true, get: own.get, set(v) { times++; own.set.call(this, v); } });
      window.is.unseen = false;
      window.api.resize();
      const look = () => (window.api.state.frames > left ? done([scene.width, scene.height, getComputedStyle(scene).visibility, times]) : requestAnimationFrame(look));
      look();
    }), left);
    expect(first).toEqual([whole[0], Math.floor((whole[1] * 600) / 664), "visible", 1]);
    // And its ground is painted finely again, and the streets that are in view there.
    await expect.poll(async () => (await state(page, "sharp"))[0], { timeout: 30_000 }).toBe(1);
    await expect.poll(async () => (await state(page, "near"))[0], { timeout: 60_000 }).toBeGreaterThan(0);
    expect(await page.evaluate(() => window.is.errors)).toEqual([]);
  });

  test("a reader who has stopped what moves by itself has the forest stand still and drawn no more, but the camera still goes where the page does", async ({ page }) => {
    test.setTimeout(180_000);
    await forest(page);
    const apart = (a, b) => Math.max(...a.map((p, i) => Math.hypot(p[0] - b[i][0], p[1] - b[i][1])));
    const trains = async () => (await state(page, "carriages"))[0];
    const running = await trains();
    await expect.poll(async () => apart(running, await trains())).toBeGreaterThan(2);
    await set(page, { stopped: true });
    await atRest(page);
    const stand = await trains();
    await go(page, { box: [0.0165, 51.601, 0.037, 51.617], yaw: -0.35, pitch: 0.55 });
    await atRest(page);
    expect((await state(page, "dist"))[0]).toBeLessThan(150);
    await go(page, {});
    await atRest(page);
    expect(apart(stand, await trains()), "no train has gone on meanwhile").toBeLessThan(0.5);
    await set(page, { stopped: false });
    const steps = await page.evaluate(() => new Promise((done) => {
      const seen = [];
      const look = () => { seen.push(window.api.state.carriages); if (seen.length < 60) requestAnimationFrame(look); else done(seen); };
      look();
    }));
    expect(apart(steps[0], stand), "and it goes on from there").toBeLessThan(1);
    expect(Math.max(...steps.slice(1).map((at, i) => apart(at, steps[i])))).toBeLessThan(2);
    await expect.poll(async () => apart(stand, await trains())).toBeGreaterThan(2);
  });

  test("no real train is ever on the map, TfL is not asked for any, and the followed one is the only train in the picture at Leytonstone", async ({ page }) => {
    test.setTimeout(240_000);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.addInitScript(() => { const w = /** @type {any} */ (window); w.__ffLiveTrainsOn = w.__ffLiveBusesOn = true; });
    const asked = new Set();
    await page.route("https://api.tfl.gov.uk/**", (route) => { asked.add(new URL(route.request().url()).pathname); return route.fulfill({ json: ARRIVALS["940GZZLULYS"].map((train) => ({ ...train, timestamp: new Date().toISOString() })) }); });
    await forest(page, { quick: true });
    expect(await page.evaluate(() => "asks" in /** @type {any} */ (window).api)).toBe(false);
    // The trains in the clear part of the picture, by how far each of their carriages is from the station.
    const trains = () => page.evaluate(() => {
      const { api } = /** @type {any} */ (window);
      const [x, y] = api.place(0.0082, 51.5683);
      return api.state.carriages.filter((c) => c[0] > 0 && c[0] < innerWidth && c[1] > 0 && c[1] < innerHeight).map((c) => Math.round(Math.hypot(c[0] - x, c[1] - y)));
    });
    expect((await trains()).length, "over the whole forest there are several").toBeGreaterThan(6);
    const LEYTONSTONE = { box: [0.0055, 51.566, 0.0105, 51.5708], yaw: 0.5, pitch: 0.85, share: [0.27, 0.3], train: ["main", "Leytonstone"] };
    await page.evaluate(([from, to, insets]) => new Promise((done) => {
      let k = 0;
      (function on() {
        k = Math.min(1, k + 0.004);
        /** @type {any} */ (window).api.look({ mix: [[from, k, insets], [to, 0, insets], 0], names: 0 });
        if (k < 1) requestAnimationFrame(on);
        else done(null);
      })();
    }), /** @type {const} */ ([{ rail: "main", between: ["Leyton", "Leytonstone"], pitch: 0.5, dist: 46 }, LEYTONSTONE, INSETS]));
    await page.evaluate(() => { const w = /** @type {any} */ (window); w.api.station({ onBoard: (board) => { w.board = board; } }).start(); });
    await go(page, LEYTONSTONE);
    await expect.poll(() => page.evaluate(() => /** @type {any} */ (window).board?.rows.length)).toBeGreaterThan(3);
    await expect.poll(async () => (await trains()).length, { timeout: 60_000 }).toBe(3);
    for (let i = 0; i < 8; i++) {
      await waitForFrames(page, 40);
      const cars = await trains();
      expect(cars).toHaveLength(3);
      expect(Math.max(...cars)).toBeLessThan(90);
    }
    // For one who jumps there from over the whole forest the others are gone before the camera has come near.
    await go(page, {});
    await expect.poll(async () => (await trains()).length, { timeout: 60_000 }).toBeGreaterThan(6);
    await go(page, LEYTONSTONE);
    await expect.poll(async () => (await trains()).length, { timeout: 5_000 }).toBe(3);
    expect([...asked].every((path) => path.startsWith("/StopPoint/")), [...asked].join()).toBe(true);
    await go(page, {});
    await expect.poll(async () => (await trains()).length, { timeout: 60_000 }).toBeGreaterThan(6);
    expect(await page.evaluate(() => /** @type {any} */ (window).is.errors)).toEqual([]);
  });

  test("the followed train goes cleanly under what crosses its line on the way into Leytonstone", async ({ page }) => {
    test.setTimeout(120_000);
    await forest(page, { quick: true });
    await go(page, { rail: "main", between: ["Leyton", "Leytonstone"], pitch: 0.5, dist: 46 });
    const over = () => page.evaluate(() => /** @type {any} */ (window).api.state.overhead);
    await expect.poll(async () => (await over())?.tall, { timeout: 60_000 }).toBeGreaterThan(0.9);
    const { sinking, openings, clear, tall } = await over();
    expect(sinking, "level bridges that cut a train down").toBe(0);
    expect(openings).toBeGreaterThan(0);
    expect(clear - tall, "room over its roof under the arches").toBeGreaterThan(0.05);
  });

  test("the followed train is the only one to be seen at Woodford and at Loughton", async ({ page }) => {
    test.setTimeout(240_000);
    await forest(page, { quick: true });
    const seen = () => page.evaluate(() => {
      const { state } = /** @type {any} */ (window).api;
      const inView = (all) => all.filter(([x, y]) => x > 0 && x < innerWidth && y > 0 && y < innerHeight).length;
      return inView(state.carriages);
    });
    for (const station of ["Woodford", "Loughton"]) {
      await go(page, { found: "all", yaw: -0.2, pitch: 0.65, share: [0.94, 0.94], train: ["main", station] });
      await expect.poll(seen, { timeout: 90_000 }).toBe(3);
    }
  });

  test("the real buses at Leytonstone station are on their streets while the story stands there, drive on, and are gone once it leaves", async ({ page }) => {
    test.setTimeout(240_000);
    await page.addInitScript(() => { /** @type {any} */ (window).__ffLiveBusesOn = true; });
    await page.emulateMedia({ reducedMotion: "no-preference" });
    let answers = 0;
    let down = true;
    await page.route("https://api.tfl.gov.uk/**", (route) => {
      answers++;
      const stop = route.request().url().split("/").at(-2);
      const now = new Date().toISOString();
      return down ? route.abort() : route.fulfill({ json: ARRIVALS[stop].map((bus) => ({ ...bus, timestamp: now })) });
    });
    await forest(page, { quick: true });
    const buses = () => page.evaluate(() => { const { api } = /** @type {any} */ (window); const [x, y] = api.place(0.0082, 51.5683); return api.state.buses.map((b) => Math.round(Math.hypot(b[0] - x, b[1] - y))).sort((a, b) => a - b); });
    const visit = () => page.evaluate(() => { const w = /** @type {any} */ (window); w.boards = []; w.station = w.api.station({ onBoard: (board) => w.boards.push(board) }); w.station.start(); });
    await go(page, { box: [0.0055, 51.566, 0.0105, 51.5708], yaw: 0.5, pitch: 0.85, share: [0.27, 0.3], train: ["main", "Leytonstone"] });
    // Without an answer there is no board, and no bus is made up.
    await visit();
    await expect.poll(() => answers).toBeGreaterThan(0);
    await expect.poll(() => page.evaluate(() => /** @type {any} */ (window).boards)).toEqual([null]);
    expect(await buses()).toEqual([]);
    await page.evaluate(() => /** @type {any} */ (window).station.stop());
    down = false;
    await visit();
    await expect.poll(async () => (await buses()).filter((far) => far < 200).length, { timeout: 60_000 }).toBeGreaterThan(1);
    const [board] = await page.evaluate(() => /** @type {any} */ (window).boards);
    expect(board.rows.slice(0, 2).map(({ kind, line, to }) => `${kind} ${line} ${to}`)).toEqual(["tube Central Hainault", "bus W15 North Walthamstow"]);
    const there = await buses();
    await expect.poll(buses, { timeout: 30_000 }).not.toEqual(there);
    await page.evaluate(() => /** @type {any} */ (window).station.stop());
    await expect.poll(buses, { timeout: 30_000 }).toEqual([]);
    const asked = answers;
    await go(page, { box: [0.0165, 51.601, 0.037, 51.617], yaw: -0.35, pitch: 0.55, train: ["main", "Woodford"] });
    await waitForFrames(page, 60);
    expect(await buses()).toEqual([]);
    expect(answers).toBe(asked);
    expect(await page.evaluate(() => /** @type {any} */ (window).is.errors)).toEqual([]);
  });
  test("a reader who has stopped the movement has the real buses at once, whole and standing still, and none once their times are too old", async ({ page }) => {
    test.setTimeout(240_000);
    await page.addInitScript(() => { /** @type {any} */ (window).__ffLiveBusesOn = true; });
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.route("https://api.tfl.gov.uk/**", (route) => {
      const now = new Date().toISOString();
      return route.fulfill({ json: ARRIVALS[route.request().url().split("/").at(-2)].map((bus) => ({ ...bus, timestamp: now })) });
    });
    await forest(page, { quick: true, is: { stopped: true } });
    await go(page, { box: [0.0055, 51.566, 0.0105, 51.5708], yaw: 0.5, pitch: 0.85, share: [0.27, 0.3], train: ["main", "Leytonstone"] });
    // `old()` lets the two minutes pass after which the times are too old.
    await page.evaluate(() => {
      const w = /** @type {any} */ (window);
      const setTimeout = (run, ms) => { if (ms > 60_000) w.old = run; return w.setTimeout(run, ms); };
      w.boards = [];
      w.api.station({ onBoard: (board) => w.boards.push(!!board), setTimeout }).start();
    });
    const sizes = () => page.evaluate(() => /** @type {any} */ (window).api.state.busesUp);
    const places = () => page.evaluate(() => /** @type {any} */ (window).api.state.buses);
    await expect.poll(async () => (await sizes()).filter(Boolean).length, { timeout: 60_000 }).toBeGreaterThan(1);
    // The first time that any is there all in view are there, and as large as they stay, and the camera then comes to rest over them.
    const first = await sizes();
    let at;
    await expect.poll(async () => {
      const was = JSON.stringify(at);
      at = await places();
      return JSON.stringify(at) === was;
    }, { timeout: 30_000, intervals: [1000] }).toBe(true);
    expect(await sizes()).toEqual(first);
    await set(page, { stopped: false });
    await expect.poll(places, { timeout: 30_000 }).not.toEqual(at);
    expect(Math.min(...(await sizes()).filter(Boolean)), "none comes up again").toBeGreaterThan(Math.min(...first.filter(Boolean)) * 0.99);
    await set(page, { stopped: true });
    await page.evaluate(() => /** @type {any} */ (window).old());
    await expect.poll(places).toEqual([]);
    expect(await page.evaluate(() => /** @type {any} */ (window).boards.at(-1))).toBe(false);
    expect(await page.evaluate(() => /** @type {any} */ (window).is.errors)).toEqual([]);
  });
  test("where the train waits the forest has the app's 3D shapes, platforms and pubs, with their paintings from far off, and a shape that does not come leaves its painting", async ({ page }) => {
    test.setTimeout(240_000);
    const asked = [];
    page.on("request", (request) => { const [, name] = request.url().match(/(?:places-map|home\/shapes)\/(shaped\/.+|platforms\/.+|local\/.+)\.webp/) || []; if (name) asked.push(name); });
    await page.route("**/shaped/church-loughton.webp", (route) => route.abort());
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await forest(page, { size: [1280, 720], insets: { left: 540, right: 10, top: 16, bottom: 66 } });
    const FAR = ["historic-bancrofts-school", "station-loughton"];
    const there = () => page.evaluate(() => { const { api } = /** @type {any} */ (window); const [marks, { platforms }] = [api.spots(), api.state]; return { shapes: marks.filter((m) => m.shape && m.pop > 0.5).map((m) => m.id), flat: marks.filter((m) => !m.shape && m.pop > 0.5).map((m) => m.id), platforms: platforms.map((p) => p.id) }; });
    await expect.poll(async () => (await there()).shapes, { message: "only what the app has in 3D over all of the forest", timeout: 60_000 }).toEqual(FAR);
    await page.evaluate(() => {
      const w = /** @type {any} */ (window);
      const look = { towns: ["loughton"], yaw: -0.2, pitch: 0.62, share: [1.6, 1.45], train: ["main", "Loughton"] };
      const insets = { left: 540, right: 10, top: 16, bottom: 66 };
      // as the page has it: read about at the stop before, then flown to
      w.api.look({ mix: [[{}, 0, insets], [look, 0, insets], 0], names: 0 });
      w.fly = () => { const from = performance.now(); (function on() { const t = Math.min(1, (performance.now() - from) / 2500); w.api.look({ mix: t < 1 ? [[{}, 0, insets], [look, 0, insets], t] : [[look, 0, insets], [look, 0, insets], 0], names: 0 }); if (t < 1) requestAnimationFrame(on); else w.flown = true; })(); };
    });
    await expect.poll(() => asked.includes("shaped/lopping-hall") && asked.includes("platforms/station-loughton"), { timeout: 60_000 }).toBe(true);
    await waitForFrames(page, 60);
    expect((await there()).shapes, "nothing turns while it is looked at").toEqual(FAR);
    await page.evaluate(() => /** @type {any} */ (window).fly());
    await expect.poll(async () => (await there()).shapes, { timeout: 60_000 }).toEqual(expect.arrayContaining(["station-loughton", "lopping-hall"]));
    await expect.poll(async () => (await there()).shapes.filter((id) => /^pub-|^church-/.test(id)).length, { message: "and some of the town's other buildings", timeout: 60_000 }).toBeGreaterThan(0);
    expect((await there()).flat).toContain("church-loughton");
    // Until the flight there has ended, its next frame would take the camera back from wherever it is sent.
    await expect.poll(() => page.evaluate(() => /** @type {any} */ (window).flown), { timeout: 60_000 }).toBe(true);
    // A measured platform stands only once its line is drawn narrow enough to leave it room beside its rails (platforms.js `maxSlim`):
    // from this far off it does not yet, and from nearer the station it does.
    await go(page, { towns: ["loughton"], yaw: -0.2, pitch: 0.62, share: [3, 3], train: ["main", "Loughton"] });
    await expect.poll(async () => (await there()).platforms, { timeout: 60_000 }).toContain("station-loughton");
    // The other pubs and churches go as the camera does.
    await go(page, {});
    await expect.poll(async () => { const { shapes, flat } = await there(); return [...shapes, ...flat].filter((id) => /baptist|methodist|hair-of-the-dog/.test(id)); }, { timeout: 60_000 }).toEqual([]);
    expect(await page.evaluate(() => /** @type {any} */ (window).is.errors)).toEqual([]);
  });
  test("a reader who goes on from Leytonstone and comes back has its station there again, and nothing of it is fetched twice", async ({ page }) => {
    test.setTimeout(240_000);
    const asked = [];
    page.on("request", (request) => { const [, name] = request.url().match(/home\/shapes\/(.+)\.webp/) || []; if (name) asked.push(name); });
    await page.emulateMedia({ reducedMotion: "no-preference" });
    const insets = { left: 540, right: 10, top: 16, bottom: 66 };
    await forest(page, { size: [1280, 720], insets });
    const STOPS = { leytonstone: { box: [0.0055, 51.566, 0.0105, 51.5708], yaw: 0.5, pitch: 0.85, share: [0.27, 0.3], train: ["main", "Leytonstone"] }, loughton: { towns: ["loughton"], yaw: -0.2, pitch: 0.62, share: [1.6, 1.45], train: ["main", "Loughton"] } };
    const fly = (from, to) => page.evaluate(([from, to, insets]) => { const w = /** @type {any} */ (window); const start = performance.now(); (function on() { const t = Math.min(1, (performance.now() - start) / 3000); w.api.look({ mix: t < 1 ? [[from, 0, insets], [to, 0, insets], t] : [[to, 0, insets], [to, 0, insets], 0], names: 0 }); if (t < 1) requestAnimationFrame(on); })(); }, /** @type {const} */ ([from, to, insets]));
    const there = () => page.evaluate(() => { const { api } = /** @type {any} */ (window); return [...api.spots().filter((m) => m.shape && m.pop > 0.5).map((m) => m.id), ...api.state.platforms.map((p) => `platform ${p.id}`)]; });
    const own = ["station-leytonstone", "church-leytonstone", "platform station-leytonstone"];
    await fly({}, STOPS.leytonstone);
    await expect.poll(there, { timeout: 90_000 }).toEqual(expect.arrayContaining(own));
    await fly(STOPS.leytonstone, STOPS.loughton);
    await expect.poll(async () => { const all = await there(); return all.includes("lopping-hall") && !own.some((id) => all.includes(id)); }, { timeout: 90_000 }).toBe(true);
    await waitForFrames(page, 30);
    await fly(STOPS.loughton, STOPS.leytonstone);
    await expect.poll(there, { timeout: 90_000 }).toEqual(expect.arrayContaining(own));
    expect(asked.filter((name) => /leytonstone$/.test(name)).sort()).toEqual([...new Set(asked.filter((name) => /leytonstone$/.test(name)))].sort());
    expect(await page.evaluate(() => /** @type {any} */ (window).is.errors)).toEqual([]);
  });
  test("the train comes out from behind London at the south end of the land, London then goes, and it is not there before, after, at another stop or for a tap where it would stand", async ({ page }) => {
    test.setTimeout(180_000);
    await forest(page, { quick: true, london: false });
    const box = async () => (await state(page, "london"))[0];
    // How the page comes to a stop, `k` of the way through it.
    const at = (look, k = 0) => page.evaluate(([look, k, insets]) => void /** @type {any} */ (window).api.look({ mix: [[look, k, insets], [look, k, insets], 0], names: 0 }), /** @type {const} */ ([look, k, INSETS]));
    const train = { rail: "main", between: ["Leytonstone", "Woodford"], pitch: 0.5, dist: 46, london: 0.25 };
    const never = async (why, tap) => {
      for (let i = 0; i < 6; i++) { if (tap) await page.mouse.click(...tap); await waitForFrames(page, 20); expect(await box(), why).toBeNull(); }
    };
    // How many carriages there are over London's roofs, in the part of the picture that the line goes through, and how many beside its feet or below them.
    const carriages = async () => {
      const [b, all] = await state(page, "london", "carriages");
      if (!b) return null;
      const [x, y, w, h] = b;
      const near = all.filter((p) => p[0] > x - 30 && p[0] < x + w + 30 && p[1] > y - 0.9 * h && p[1] < y + h + 30);
      return { out: near.filter((p) => p[1] < y + 0.42 * h).length, astray: near.filter((p) => p[1] > y + h || (p[1] > y + 0.55 * h && (p[0] < x + 0.3 * w || p[0] > x + 0.75 * w))).length };
    };
    const there = async (k, wanted, why) => {
      await at(train, k);
      await expect.poll(carriages, { timeout: 40_000, message: why }).toEqual({ out: wanted, astray: 0 });
    };
    await never("as the forest begins", [195, 280]);
    for (const again of [false, true]) {
      await at(train);
      await expect.poll(box, { timeout: 40_000, message: again ? "and again for one who comes back" : "as the camera comes" }).not.toBeNull();
      // It stands whole in what the card leaves clear.
      await expect.poll(async () => { const b = await box(); return b[0] >= 0 && b[1] >= INSETS.top && b[0] + b[2] <= 390 && b[1] + b[3] <= 664 - INSETS.bottom + 1; }, { timeout: 40_000 }).toBe(true);
      await there(0, 0, "nothing of the train is to be seen yet");
      await there(0.24, 1, "its first carriage");
      await there(0.38, 3, "all of it");
      await there(0, 0, "and behind London again for one who goes back");
      await there(0.38, 3, "and out once more");
      await at(train, 0.41);
      await expect.poll(box, { timeout: 40_000, message: "gone once the train is out" }).toBeNull();
      await at(train, 0.7);
      await never("on the way to Woodford");
      await at(HERD);
      await never("at another stop");
      await at({});
      await never("with all of the forest in view");
    }
    // A reader who goes on while it stands there.
    await at(train);
    await expect.poll(box, { timeout: 40_000 }).not.toBeNull();
    await at({});
    await expect.poll(box).toBeNull();
    await never("after that", [195, 280]);
    expect(await page.evaluate(() => /** @type {any} */ (window).is.errors)).toEqual([]);
  });

  test("the ground that is looked at from near is painted once more, finer, but never while the camera moves", async ({ browser, baseURL }) => {
    test.setTimeout(180_000);
    const page = await browser.newPage({ baseURL, deviceScaleFactor: 2 });
    try {
      await page.addInitScript(() => {
        // The paintings go to the graphics card a strip at a time, all of a painting's strips into one place that is made for it first.
        const w = /** @type {any} */ (window);
        w.card = { wide: 0, strips: 0 };
        const { texStorage2D, texSubImage2D } = WebGL2RenderingContext.prototype;
        WebGL2RenderingContext.prototype.texStorage2D = function (...a) { if (a[3] * a[4] > 3e6) w.onMade?.(a[3]); return texStorage2D.apply(this, a); };
        WebGL2RenderingContext.prototype.texSubImage2D = function (...a) { if (a[4] === w.card.wide) w.card.strips++; return texSubImage2D.apply(this, a); };
      });
      const insets = { left: 476, right: 10, top: 16, bottom: 10 };
      await forest(page, { quick: true, size: [1404, 749], insets });
      const TAG = { tagged: true, yaw: -0.3, pitch: 0.36, dist: 8, tall: 0.6 };
      // Once the first is there, as fine as it gets, the next that is begun is the second. The camera sets off at once then, and is on its way for a second and a half.
      const strips = await page.evaluate(([look, insets]) => new Promise((done) => {
        const w = /** @type {any} */ (window);
        const go = (yaw) => w.api.look({ mix: [[{ ...look, yaw }, 1, insets], [{ ...look, yaw }, 1, insets], 0], names: 0 });
        w.onMade = (wide) => {
          if (w.api.state.near < 500) return;
          w.onMade = null;
          w.card.wide = wide;
          let [n, from] = [0, 0];
          (function on() {
            go(look.yaw + Math.sin(n / 15) * 0.02);
            if (n === 3) from = w.card.strips;
            if (n++ < 90) requestAnimationFrame(on);
            else done([w.card.strips - from, w.api.state.nearest]), go(look.yaw);
          })();
        };
        go(look.yaw);
      }), /** @type {const} */ ([{ tagged: true, yaw: -0.3, pitch: 0.36, dist: 8, tall: 0.6 }, insets]));
      expect(strips).toEqual([0, 0]);
      await expect.poll(async () => (await state(page, "nearest"))[0], { timeout: 60_000 }).toBeGreaterThan(0);
      const [near, nearest, fine] = await state(page, "near", "nearest", "fine");
      expect([fine, nearest > near * 1.2]).toEqual([0, true]);
    } finally {
      await page.close();
    }
  });

  const LOUGHTON = { lon: 0.0733, lat: 51.6494 };
  // The frames with You in them, once it has been there for so long that nothing more of its coming can follow. `anew`: only those from now on.
  async function comes(page, { ms = 2600, anew = false } = {}) {
    if (anew) await page.evaluate(() => void (/** @type {any} */ (window).seen.length = 0));
    await page.waitForFunction((ms) => { const there = /** @type {any} */ (window).seen.filter((f) => f.you); return there.length > 1 && there.at(-1).ms - there[0].ms > ms; }, ms, { timeout: 60_000 });
    return page.evaluate(() => /** @type {any} */ (window).seen.filter((f) => f.you));
  }

  test("You falls onto the map from above the screen once the forest has woken up, lands on its place, and only the first time", async ({ page }) => {
    test.setTimeout(120_000);
    await forest(page, { quick: true, is: { you: LOUGHTON }, wakes: true });
    const seen = await comes(page);
    const end = seen.at(-1);
    expect(seen[0].ms, "the forest wakes up first").toBeGreaterThan(1600);
    expect(seen[0].bottom, "all of it is above the screen").toBeLessThan(0);
    const lands = seen.findIndex((f) => f.high < f.wide * 0.5);
    expect(lands, "it is squashed as it lands").toBeGreaterThan(0);
    const took = seen[lands].ms - seen[0].ms;
    expect(took > 700 && took < 1150, `it lands after ${took} ms`).toBe(true);
    for (let i = 1; i < lands; i++) expect(seen[i].bottom, "it only comes down").toBeGreaterThanOrEqual(seen[i - 1].bottom);
    for (const f of seen) for (const i of [0, 1]) expect(Math.abs(f.foot[i] - end.foot[i]), "its place never moves").toBeLessThan(1.5);
    // Over within 1.8 s of the start of the fall, and from then on the marker as it always was.
    const after = seen.filter((f) => f.ms - seen[0].ms > 2150);
    expect(after.length).toBeGreaterThan(5);
    for (const f of after) expect([Math.abs(f.wide - end.wide) < 0.5, Math.abs(f.high - end.high) < 0.5]).toEqual([true, true]);
    // Gone and back, it is simply there.
    await set(page, { you: null });
    await expect.poll(async () => (await state(page, "you"))[0], { timeout: 30_000 }).toBe(null);
    await page.evaluate(() => void (/** @type {any} */ (window).seen.length = 0));
    await set(page, { you: LOUGHTON });
    for (const f of await comes(page, { ms: 700 })) expect([Math.abs(f.wide - end.wide) < 1, Math.abs(f.bottom - end.bottom) < 6]).toEqual([true, true]);
    expect(await page.evaluate(() => /** @type {any} */ (window).is.errors)).toEqual([]);
  });

  for (const [who, is] of /** @type {const} */ ([["wants no movement", { calm: true }], ["has stopped the movement", { stopped: true }]])) {
    test(`You is simply there for a reader who ${who}, just where it comes to stand for the others`, async ({ page }) => {
      test.setTimeout(120_000);
      await forest(page, { quick: true, is: { ...is, you: LOUGHTON } });
      await page.evaluate(() => void setInterval(() => /** @type {any} */ (window).api.resize(), 100));
      const still = await comes(page, { ms: 900 });
      const end = still.at(-1);
      for (const f of still) expect([Math.abs(f.wide - end.wide) < 0.5, Math.abs(f.bottom - end.bottom) < 1]).toEqual([true, true]);
      await forest(page, { quick: true, is: { you: LOUGHTON } });
      const fell = (await comes(page, { ms: 3500 })).at(-1);
      for (const key of ["wide", "high", "bottom"]) expect(Math.abs(fell[key] - end[key]), key).toBeLessThan(2);
      for (const i of [0, 1]) expect(Math.abs(fell.foot[i] - end.foot[i])).toBeLessThan(1);
    });
  }

  test("You waits for its place to be in view with the camera at rest, and falls then", async ({ page }) => {
    test.setTimeout(120_000);
    // Under the card, which has all but the top of the screen.
    await forest(page, { quick: true, is: { you: { lon: 0.028, lat: 51.576 } }, insets: { left: 0, right: 0, top: 8, bottom: 392 } });
    await go(page, above(0));
    await page.evaluate(() => void (/** @type {any} */ (window).seen.length = 0));
    await waitForFrames(page, 120);
    expect(await page.evaluate(() => /** @type {any} */ (window).seen.filter((f) => f.you && f.bottom > 0).length), "there is nothing of it at another stop").toBe(0);
    await go(page, {});
    const seen = await comes(page, { anew: true });
    expect(seen[0].bottom).toBeLessThan(0);
    for (const f of seen) for (const i of [0, 1]) expect(Math.abs(f.foot[i] - seen.at(-1).foot[i]), "the camera has come to rest").toBeLessThan(8);
  });

  const hears = (page) => page.evaluate((you) => { const w = /** @type {any} */ (window); w.seen.length = 0; w.is.you = you; w.began = performance.now(); w.api.resize(); }, LOUGHTON);

  test("You comes by itself, with no scroll and no press, however late its place is known", async ({ page }) => {
    test.setTimeout(120_000);
    await forest(page, { quick: true, wakes: true });
    await page.waitForFunction(() => /** @type {any} */ (window).seen.at(-1).ms > 6000, null, { timeout: 60_000 });
    const from = await page.evaluate(() => /** @type {any} */ (window).seen.at(-1).ms);
    await hears(page);
    const seen = await comes(page);
    expect(seen[0].ms - from, "it sets off at once").toBeLessThan(700);
    expect(seen[0].bottom).toBeLessThan(0);
  });

  test("You has landed within a second and a half of the forest's waking up, where its place was known by then", async ({ page }) => {
    test.setTimeout(120_000);
    await forest(page, { quick: true, is: { you: LOUGHTON }, wakes: true });
    const seen = await comes(page);
    expect(seen.find((f) => f.high < f.wide * 0.5).ms).toBeLessThan(1600 + 1500);
  });

  /* when each town has hopped for the first time since `from`, in ms, the first of them first */
  const hopped = (seen, from = 0) => {
    const first = new Map();
    for (const { ms, towns } of seen) for (const [slug, y] of towns) if (ms >= from && Math.abs(y) > 0.02 && !first.has(slug)) first.set(slug, ms);
    return [...first].sort((a, b) => a[1] - b[1]);
  };
  const landsAt = (seen) => seen.find((f) => f.you && f.high < f.wide * 0.6)?.ms;
  const all = (page) => page.evaluate(() => /** @type {any} */ (window).seen);

  test("where You lands the forest's places start to shake, and that runs out from there over all of it, once, and never where it is not waited for", async ({ page }) => {
    test.setTimeout(150_000);
    await forest(page, { quick: true, is: { you: LOUGHTON, until: true, stirs: true, watch: true }, wakes: true });
    await comes(page, { ms: 4200 });
    const seen = await all(page);
    const [lands, hops] = [landsAt(seen), hopped(seen)];
    expect(lands, "it is not waited for long").toBeLessThan(1500);
    expect(hops.length).toBe(12);
    expect(hops[0][0]).toBe("loughton");
    /* the bubble is seen to be squashed a frame or two after it has hit the ground */
    expect(hops[0][1] - lands, "nothing shakes before that").toBeGreaterThan(-120);
    expect(hops[0][1] - lands).toBeLessThan(120);
    const took = hops.at(-1)[1] - hops[0][1];
    expect(took > 500 && took < 1000, `it is ${took} ms on its way`).toBe(true);
    expect(seen.filter((f) => f.ms < lands - 120).every((f) => !f.names), "the names come with it").toBe(true);
    /* all is still again, where it was, and stays so */
    const end = seen.filter((f) => f.ms > lands + 2400);
    expect(end.length).toBeGreaterThan(3);
    for (const f of end) for (const [slug, y] of f.towns) expect(y, slug).toBe(0);
    expect(end.at(-1).names).toBeGreaterThan(5);

    /* one that is known only later finds the forest awake, and shakes it a little */
    await forest(page, { quick: true, is: { stirs: true, watch: true }, wakes: true });
    await page.waitForFunction(() => /** @type {any} */ (window).seen.at(-1).ms > 4000, null, { timeout: 60_000 });
    const woke = await all(page);
    expect(hopped(woke)[0][0], "from the south as ever").toBe("leyton");
    expect(hopped(woke)[0][1], "at once").toBeLessThan(300);
    const most = (list) => Math.max(...list.flatMap((f) => f.towns.map(([, y]) => Math.abs(y))));
    await hears(page);
    await comes(page);
    const later = await all(page);
    expect(hopped(later)[0][0]).toBe("loughton");
    expect(Math.abs(hopped(later)[0][1] - landsAt(later))).toBeLessThan(120);
    expect(most(later)).toBeGreaterThan(0.05);
    expect(most(later)).toBeLessThan(most(woke) * 0.7);
    expect(Math.min(...later.map((f) => f.names)), "the names stay").toBeGreaterThan(5);
  });

  for (const [place, slug, you] of /** @type {const} */ ([["Loughton", "loughton", LOUGHTON], ["Epping, at the edge of the map", "epping", { lon: 0.1113, lat: 51.7005 }], ["Leyton, at the other", "leyton", { lon: -0.015, lat: 51.5555 }]])) {
    test(`on a wide screen You lands at ${place}, and sets the forest off, while the camera still turns to where the opening rests`, async ({ page }) => {
      test.setTimeout(150_000);
      const turns = { still: { share: [0.75, 0.88, -0.02] }, rests: { yaw: -0.62, pitch: 0.7, share: [0.98, 0.88, -0.02] }, ms: 1500 };
      await forest(page, { quick: true, size: [1404, 749], insets: { left: 476, right: 10, top: 16, bottom: 10 }, is: { you, until: true, stirs: true, watch: true, turns, follow: 14 }, wakes: true });
      await comes(page);
      const seen = await all(page);
      const [lands, hops] = [landsAt(seen), hopped(seen)];
      const moved = (from, to) => { const [a, b] = [from, to].map((ms) => seen.find((f) => f.foot && f.ms >= ms).foot); return Math.hypot(a[0] - b[0], a[1] - b[1]); };
      expect(moved(lands - 700, lands), "the camera is on its way as it falls").toBeGreaterThan(5);
      expect(lands, "it is not waited for long").toBeLessThan(1700);
      expect([hops.length, hops[0][0]]).toEqual([12, slug]);
      expect(Math.abs(hops[0][1] - lands)).toBeLessThan(120);
    });
  }

  test("You comes too while the camera creeps on and never rests", async ({ page }) => {
    test.setTimeout(120_000);
    await forest(page, { quick: true });
    await page.evaluate(() => {
      const w = /** @type {any} */ (window);
      let from = 0;
      (function on() { from ||= performance.now(); w.go({ yaw: 0.25 + ((performance.now() - from) / 1000) * 1.5, pitch: 0.75 }); requestAnimationFrame(on); })();
    });
    await waitForFrames(page, 60);
    await hears(page);
    await page.waitForFunction(() => { const w = /** @type {any} */ (window); return w.seen.some((f) => f.you) || w.seen.at(-1).ms - w.seen[0].ms > 6000; }, null, { timeout: 60_000 });
    const [first, began] = await page.evaluate(() => { const w = /** @type {any} */ (window); return [w.seen.find((f) => f.you)?.ms ?? null, w.seen[0].ms]; });
    expect(first, "it is there").not.toBe(null);
    expect(first - began).toBeLessThan(2500);
  });

  test("You is there at once where the movement was stopped before its place was known", async ({ page }) => {
    test.setTimeout(120_000);
    await forest(page, { is: { stopped: true } });
    await atRest(page);
    await hears(page);
    await expect.poll(async () => (await state(page, "you"))[0]?.bubble?.[1] ?? 0, { timeout: 10_000 }).toBeGreaterThan(20);
  });

  test("the You that the way to the cows sets out from drops in quickly, before the way is drawn, and is simply there once that is on its way", async ({ page }) => {
    test.setTimeout(120_000);
    await forest(page, { quick: true });
    const ways = () => page.evaluate(async () => { const w = /** @type {any} */ (window); w.api.ways(await (await fetch("/assets/home/story/cow-routes.json")).json()); });
    await go(page, SEARCH);
    await ways();
    const seen = await comes(page, { ms: 1500 });
    const end = seen.at(-1);
    expect(seen[0].bottom, "from above the screen").toBeLessThan(0);
    /* the dot comes up first, then the bubble falls and springs: all of that is over within a second */
    const late = seen.filter((f) => f.ms - seen[0].ms > 1100);
    for (const f of late) expect(Math.abs(f.wide - end.wide), "over within a second").toBeLessThan(0.5);
    await forest(page, { quick: true });
    await page.evaluate((look) => void /** @type {any} */ (window).go(look, 0.4), SEARCH);
    await ways();
    expect((await comes(page, { ms: 700 }))[0].bottom, "the line is on its way already").toBeGreaterThan(20);
  });

  test("the way to the cows begins where You stands, and nothing of it is left once the reader has gone on", async ({ page }) => {
    test.setTimeout(90_000);
    await forest(page);
    const herds = () => page.evaluate(() => /** @type {any} */ (window).api.herds());
    const [made, ...pastures] = (await herds()).map(({ metres, cows }) => [metres, cows.length]);
    expect([made, pastures.map(String)], "before the ways have come they have no distance, the made-up herd first").toEqual([[null, 5], [",0", ",0"]]);
    await go(page, SEARCH);
    await page.evaluate(async () => { const w = /** @type {any} */ (window); w.api.ways(await (await fetch("/assets/home/story/cow-routes.json")).json()); });
    // With no collars it is the pastures that are found, the nearest first.
    const found = await herds();
    expect(found.map(({ from, seen }) => [from, seen]), "the made-up herd first, then the pastures").toEqual([["Loughton station", true], ["Loughton station", false], ["Loughton station", false]]);
    expect(found[1].metres).toBeLessThan(found[2].metres);
    await expect.poll(async () => !!(await state(page, "you"))[0], { timeout: 30_000 }).toBe(true);
    await go(page, { yaw: 0.25, pitch: 0.62 });
    await expect.poll(async () => (await state(page, "you"))[0], { timeout: 30_000 }).toBe(null);
    expect(await page.evaluate(() => /** @type {any} */ (window).is.errors)).toEqual([]);
  });

  test("a line that goes through a herd goes under its cows, and not over them", async ({ page }) => {
    test.setTimeout(150_000);
    await forest(page, { drawn: true, is: { calm: true } });
    /* some ways there and back, close beside one another, through the middle of the nearest field, in a colour that nothing on the land has */
    const line = [-6, -4, -2, 0, 2, 4, 6].flatMap((n, i) => [0.0534, 0.0566].map((lon, k) => [i % 2 ? [0.0566, 0.0534][k] : lon, 51.65305 + n * 0.00008]));
    await page.evaluate((line) => /** @type {any} */ (window).api.veterans({ line, colour: "magenta" }), line);
    /* the picture of the herd, from near, as [r, g, b] in turn */
    const draw = async (name) => {
      await go(page, { ...HERD, dist: 12 });
      await atRest(page);
      const png = (await page.screenshot({ scale: "css" })).toString("base64");
      await page.evaluate(async ([name, png]) => {
        const img = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob());
        const g = new OffscreenCanvas(img.width, img.height).getContext("2d");
        g.drawImage(img, 0, 0);
        const w = /** @type {any} */ (window);
        (w.pictures ||= {})[name] = g.getImageData(0, 0, img.width, img.height).data;
      }, [name, png]);
    };
    await draw("without");
    await page.evaluate(() => /** @type {any} */ (window).api.stroll("veterans", { bare: true }));
    await draw("with");
    const { brown, over, lined } = await page.evaluate(() => {
      const { without, with: lines } = /** @type {any} */ (window).pictures;
      let [brown, over, lined] = [0, 0, 0];
      for (let i = 0; i < without.length; i += 4) {
        const [r, g, b] = without.slice(i, i + 3);
        const pink = Math.min(lines[i], lines[i + 2]) - lines[i + 1] > 60;
        /* the red of a longhorn's coat, which no turf has */
        const coat = r > 110 && r - g > 50 && r - b > 60;
        brown += coat;
        over += coat && pink;
        lined += !coat && pink;
      }
      return { brown, over, lined };
    });
    expect(brown, "the cows are there").toBeGreaterThan(300);
    expect(lined, "and so are the lines").toBeGreaterThan(300);
    expect(over / brown, "and none of the cows has one over it").toBeLessThan(0.01);
    expect(await page.evaluate(() => /** @type {any} */ (window).is.errors)).toEqual([]);
  });

  test("the walk at Woodford is drawn from the station to the statue and then on to the church, all of it in the clear part of the screen, and nothing of it is left after", async ({ page }) => {
    test.setTimeout(180_000);
    const insets = { left: 0, right: 0, top: 60, bottom: 320 };
    const TOWN = { box: [0.0165, 51.601, 0.037, 51.617], yaw: -0.35, pitch: 0.55, train: ["main", "Woodford"] };
    // Only the settled pictures are compared. Keep the real renderer and its terrain/shadow
    // buffers, but do not rasterise all the intermediate screen frames on software WebGL.
    await unseen(page);
    await forest(page, { drawn: true, insets, is: { calm: true } });
    await page.evaluate(async () => { const w = /** @type {any} */ (window); w.api.sights(await (await fetch("/assets/home/story/sights.json")).json()); await w.api.streets(["woodford"]); });
    /* The picture of the map where the page asks for this look is kept there under a name. `between`: how much of it is another than in a second one, and between which edges that is */
    const draw = async (name, look) => {
      await page.evaluate(() => { /** @type {any} */ (window).shown = false; });
      await go(page, look);
      // Explicitly wait for the town and finished detail before requesting an actual full
      // screen frame. shown() also waits for the renderer to rest before and after that frame.
      await streetsThere(page, "woodford");
      await shown(page);
      const png = (await page.screenshot({ scale: "css" })).toString("base64");
      await page.evaluate(async ([name, png]) => {
        const img = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob());
        const g = new OffscreenCanvas(img.width, img.height).getContext("2d");
        g.drawImage(img, 0, 0);
        const w = /** @type {any} */ (window);
        (w.pictures ||= {})[name] = g.getImageData(0, 0, img.width, img.height);
      }, [name, png]);
    };
    const between = (a, b) => page.evaluate(([a, b]) => {
      const [p, q] = [a, b].map((name) => /** @type {any} */ (window).pictures[name]);
      const out = { n: 0, left: Infinity, right: -1, top: Infinity, bottom: -1 };
      for (let i = 0; i < p.data.length; i += 4) {
        if (![0, 1, 2].some((k) => Math.abs(p.data[i + k] - q.data[i + k]) > 60)) continue;
        const [x, y] = [(i / 4) % p.width, Math.floor(i / 4 / p.width)];
        Object.assign(out, { n: out.n + 1, left: Math.min(out.left, x), right: Math.max(out.right, x), top: Math.min(out.top, y), bottom: Math.max(out.bottom, y) });
      }
      return out;
    }, [a, b]);
    /* the streets of the towns in view have come, and nothing else of the map does */
    await draw("again", TOWN);
    await expect.poll(async () => {
      await draw("station", TOWN);
      const { n } = await between("again", "station");
      await draw("again", TOWN);
      return n + Number(!(await state(page, "detailed"))[0]);
    }, { intervals: [1500], timeout: 90_000 }).toBe(0);
    for (const [name, trace] of [["station", 0], ["statue", 1], ["church", 2]]) await draw(String(name), { ...TOWN, trace });
    expect((await state(page, "you"))[0], "You is at the station").toBeTruthy();
    const [first, second] = [await between("station", "statue"), await between("statue", "church")];
    expect(first.n, "to the statue").toBeGreaterThan(200);
    expect(first.right - first.left, "from the station across the town").toBeGreaterThan(80);
    expect(second.n, "and to the church").toBeGreaterThan(100);
    expect(second.top, "which is further up").toBeLessThan(first.top - 20);
    for (const { left, right, top, bottom } of [first, second]) {
      expect(left).toBeGreaterThan(0);
      expect(right).toBeLessThan(390);
      expect(top).toBeGreaterThan(insets.top);
      expect(bottom).toBeLessThan(664 - insets.bottom);
    }
    await go(page, TOWN);
    await expect.poll(async () => (await state(page, "you"))[0], { timeout: 30_000 }).toBe(null);
    await draw("after", TOWN);
    expect((await between("again", "after")).n, "the map is as it was before").toBeLessThan(60);
    expect(await page.evaluate(() => /** @type {any} */ (window).is.errors)).toEqual([]);
  });


  // On a phone, one of the smallest, and beside the card on a laptop.
  for (const [size, insets] of [[[390, 664], { left: 0, right: 0, top: 98, bottom: 408 }], [[320, 568], { left: 0, right: 0, top: 98, bottom: 409 }], [[1404, 749], { left: 476, right: 10, top: 16, bottom: 66 }]]) {
    test(`at ${size.join("x")} each herd has its sign once the search has found them, clear of the others, of You and of what lies over the map, and only the nearest keeps it as the camera comes in`, async ({ page }) => {
      test.setTimeout(120_000);
      await forest(page, { size, insets });
      await page.evaluate(async () => { const w = /** @type {any} */ (window); w.api.ways(await (await fetch("/assets/home/story/cow-routes.json")).json()); });
      const signs = async () => (await state(page, "signs"))[0];
      const at = (known, picked, k) => page.evaluate(([look, k]) => void window.go(look, k), [{ ...SEARCH, hunt: { ...SEARCH.hunt, known, picked } }, k]);
      await at(false, false, 0);
      await expect.poll(async () => !!(await state(page, "you"))[0], { timeout: 30_000 }).toBe(true);
      expect(await signs(), "none before the search has found any").toEqual([]);
      await at(true, false, 0.1);
      await expect.poll(async () => (await signs()).length, { timeout: 30_000 }).toBe(2);
      // The made-up herd's sign speaks for the pasture of its own town too.
      const far = await page.evaluate(() => /** @type {any} */ (window).api.herds().map(({ metres }) => `${metres} m`).filter((_, i) => i !== 1));
      // The cows graze on, but the signs hold still once they are up and the camera has come to rest.
      let was = "";
      await expect.poll(async () => { const now = JSON.stringify((await signs()).map(({ box }) => box.map(Math.round))); const held = now === was; was = now; return held; }, { intervals: [900], timeout: 30_000 }).toBe(true);
      const found = await signs();
      expect(found.map(({ text }) => text)).toEqual(far);
      const boxes = found.map(({ box }) => box);
      const [left, top, wide, high] = (await state(page, "you"))[0].bubble;
      const you = [left, top, left + wide, top + high];
      const over = (a, b) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
      expect(boxes.filter((a, i) => boxes.slice(0, i).some((b) => over(a, b))), `one lies over another: ${JSON.stringify(boxes)}`).toEqual([]);
      for (const box of boxes) {
        expect(over(box, you), `${box} lies over You at ${you}`).toBe(false);
        expect(box[0]).toBeGreaterThanOrEqual(insets.left);
        expect(box[2]).toBeLessThanOrEqual(size[0] - insets.right);
        expect(box[1], "under the journey's buttons").toBeGreaterThanOrEqual(insets.left ? 0 : 52);
        expect(box[3]).toBeLessThanOrEqual(size[1] - insets.bottom);
      }
      await at(true, true, 1);
      await expect.poll(async () => (await signs()).map(({ text }) => text), { timeout: 45_000 }).toEqual([far[0]]);
      expect(await page.evaluate(() => /** @type {any} */ (window).is.errors)).toEqual([]);
    });
  }

  test("a reader who is on the land has the one You there is, wherever the camera is, but while it stands at the station for the way to the cows", async ({ page }) => {
    test.setTimeout(120_000);
    await forest(page);
    const you = async () => (await state(page, "you"))[0];
    const far = (at) => page.evaluate((at) => /** @type {any} */ (window).api.far(at), at);
    const HIGH_BEACH = { lon: 0.0405, lat: 51.6625 };
    expect(await you()).toBe(null);
    expect(await far(HIGH_BEACH)).toBe(0);
    // Charing Cross is some eight kilometres from Leyton, and the middle of Cambridge some fifty from Epping.
    expect(await far({ lon: -0.1246, lat: 51.508 })).toBeGreaterThan(6000);
    expect(await far({ lon: -0.1246, lat: 51.508 })).toBeLessThan(12000);
    expect(Math.abs((await far({ lon: 0.1218, lat: 52.2053 })) - 55000)).toBeLessThan(5000);
    await set(page, { you: HIGH_BEACH });
    await page.evaluate(() => /** @type {any} */ (window).api.resize());
    await expect.poll(async () => !!(await you()), { timeout: 30_000 }).toBe(true);
    // Where its foot is on the screen.
    const stands = () => page.evaluate(() => /** @type {any} */ (window).api.state.you?.foot.map(Math.round));
    // The trains and the cows go on, but that holds still once the camera does: three equal readings in a row.
    let [at, held] = [null, 0];
    await expect.poll(async () => { const now = await stands(); held = now && String(now) === String(at) ? held + 1 : 0; at = now; return held; }, { intervals: [700], timeout: 30_000 }).toBe(2);
    await page.evaluate(async () => { const w = /** @type {any} */ (window); w.api.ways(await (await fetch("/assets/home/story/cow-routes.json")).json()); });
    await go(page, SEARCH);
    await expect.poll(stands, { timeout: 30_000 }).not.toEqual(at);
    await go(page, {});
    await expect.poll(async () => { const now = await stands(); return !!now && Math.hypot(now[0] - at[0], now[1] - at[1]) < 3; }, { timeout: 45_000 }).toBe(true);
    // One that is a long way off is not on it.
    await set(page, { you: { lon: -0.1246, lat: 51.508 } });
    await page.evaluate(() => /** @type {any} */ (window).api.resize());
    await expect.poll(you, { timeout: 30_000 }).toBe(null);
    expect(await page.evaluate(() => /** @type {any} */ (window).is.errors)).toEqual([]);
  });

  for (const [name, size, insets] of /** @type {const} */ ([["a phone", [390, 844], { left: 24, right: 24, top: 96, bottom: 340 }], ["a wide screen", [1280, 800], { left: 448, right: 24, top: 96, bottom: 66 }]])) test(`on ${name} the walk whose route is shown has its numbered stops on the map in their order, clear of the card, and the buildings among them stand there in 3D, large enough to be known`, async ({ page }) => {
    test.setTimeout(180_000);
    await forest(page, { size, insets, is: { calm: true } });
    const list = await page.evaluate(async () => {
      const w = /** @type {any} */ (window);
      const all = await (await fetch("/assets/home/story/walks.json")).json();
      w.api.walks(all);
      return all.filter(({ line }) => line).map(({ id, stops }) => [id, stops.length]);
    });
    const known = {
      "save-the-forest": { 1: "lopping-hall", 2: "church-loughton" },
    };
    const [left, right, top, bottom] = [insets.left, size[0] - insets.right, insets.top, size[1] - insets.bottom];
    for (const [i, [id, n]] of list.entries()) {
      await page.evaluate((i) => /** @type {any} */ (window).api.stroll(i, { bare: true, from: 0.7, each: 0.5 }), i);
      await go(page, { walk: i, yaw: [-0.9, 0.3], pitch: 0.75, share: [0.94, 0.94] });
      const there = () => page.evaluate(() => { const { api } = /** @type {any} */ (window); return { stops: api.stops(), spots: Object.fromEntries(api.spots().filter((m) => m.shape && m.pop > 0).map((m) => [m.id, m.shape.box])) }; });
      await expect.poll(async () => { const { stops, spots } = await there(); return [stops.length, Object.values(known[id]).filter((m) => !spots[m])]; }, { timeout: 30_000 }).toEqual([n, []]);
      await atRest(page);
      const { stops, spots } = await there();
      expect(stops.map((s) => s.n)).toEqual(Array.from({ length: n }, (_, k) => k + 1));
      for (const { n: which, at: [x, y] } of stops) {
        /* the whole of its pin */
        expect([x - 12 >= left, x + 12 <= right, y - 29 >= top, y <= bottom], `${id}: stop ${which} at ${Math.round(x)}, ${Math.round(y)}`).toEqual([true, true, true, true]);
        const box = spots[known[id][which]];
        if (!box) continue;
        const [l, t, r, b] = box;
        expect(r - l, `${known[id][which]} is large enough to be known`).toBeGreaterThan(24);
        expect([l >= left, r <= right, t >= top, b <= bottom], `${known[id][which]} ${box.map(Math.round)}`).toEqual([true, true, true, true]);
        expect([x > l - 4, x < r + 4, y > t - 12, y < b], `the pin of stop ${which} is on the roof of ${known[id][which]}`).toEqual([true, true, true, true]);
      }
    }
    expect(await page.evaluate(() => window.is.errors)).toEqual([]);
  });

  test("all eight veteran trees are in the clear part of the screen with the whole of the walk round them, large enough to be made out, and the one that is told of has its tag up", async ({ page }) => {
    test.setTimeout(170_000);
    await forest(page, { drawn: true });
    const met = () => page.evaluate(() => Array.from({ length: 8 }, (_, i) => /** @type {any} */ (window).api.met(i)));
    expect((await met()).filter(({ lit }) => lit), "none has its tag up over the whole forest").toEqual([]);
    /* in a colour that nothing else on the land has, so that a picture tells where it is */
    await page.evaluate((round) => { const { api } = /** @type {any} */ (window); api.veterans(round); api.stroll("veterans", { bare: true }); }, { ...ROUND, colour: "magenta" });
    /* the trees that have the walk's line by their feet, as it is drawn */
    const passed = async () => {
      const png = (await page.screenshot()).toString("base64");
      return page.evaluate(async (png) => {
        const img = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob());
        const g = new OffscreenCanvas(img.width, img.height).getContext("2d");
        g.drawImage(img, 0, 0);
        const { api } = /** @type {any} */ (window);
        /* a phone shows this page, which is made for no phone, smaller than it is */
        const k = img.width / visualViewport.width;
        return Array.from({ length: 8 }, (_, i) => i).filter((i) => {
          const [x, y] = api.met(i).foot.map((v) => v * k);
          const r = 18 * k;
          const { data } = g.getImageData(x - r, y - r, 2 * r, 2 * r);
          let n = 0;
          for (let k = 0; k < data.length; k += 4) if (data[k] > 130 && data[k + 2] > 130 && data[k + 1] < 0.6 * Math.min(data[k], data[k + 2])) n++;
          return n > 12;
        });
      }, png);
    };
    const feet = [];
    for (const lit of [0, 5]) {
      await go(page, above(lit));
      await expect.poll(async () => (await met()).flatMap(({ lit }, i) => (lit ? [i] : [])), { timeout: 45_000 }).toEqual([lit]);
      await expect.poll(async () => (await met()).every(({ foot, top }) => foot[0] > 0 && foot[0] < 390 && top[1] > 0 && foot[1] < 664 - INSETS.bottom && foot[1] - top[1] > 45), { timeout: 45_000 }).toBe(true);
      await expect.poll(passed, { intervals: [1500], timeout: 60_000 }).toHaveLength(8);
      feet.push((await met()).map(({ foot }) => foot).flat());
    }
    feet[0].forEach((v, i) => expect(Math.abs(v - feet[1][i]), "the camera has stayed where it was").toBeLessThan(3));
    await go(page, HERD);
    await expect.poll(async () => (await met()).some(({ lit }) => lit), { timeout: 30_000 }).toBe(false);
    expect(await page.evaluate(() => /** @type {any} */ (window).is.errors)).toEqual([]);
  });

  for (const [from, look] of /** @type {const} */ ([
    ["the veteran trees", MET],
    ["the cows", HERD],
  ])) test(`the ground at the tagged tree is sharp, paths and all, before the camera is there from ${from}, and is not painted again`, async ({ page }) => {
    test.setTimeout(150_000);
    await forest(page, { quick: true });
    await go(page, look);
    // The streets come up as the reader looks at them.
    await expect.poll(async () => (await state(page, "detailed"))[0], { timeout: 60_000 }).toBe(true);
    const [was] = await state(page, "near");
    // The camera is on its way, and never still, until the ground is there. However slow this computer is, it is then only a little of the way, and it
    // keeps so close to one place there that how far off it is when the ground arrives is not left to chance.
    const [early, moving, far] = await page.evaluate(([from, insets, was]) => new Promise((done) => {
      const w = /** @type {any} */ (window);
      const tag = { tagged: true, yaw: -0.3, pitch: 0.36, dist: 8, tall: 0.6 };
      const mix = (t, k) => w.api.look({ mix: [[from, 0, insets], [tag, k, insets], t], names: 0 });
      let n = 0;
      (function on() {
        mix(0.3 + Math.sin(n++ / 12) * 0.03, 0);
        const { near, moving, dist } = w.api.state;
        if (near < 400 || near === was) return requestAnimationFrame(on);
        done([near, moving, dist]);
        mix(1, 1);
      })();
    }), /** @type {const} */ ([look, INSETS, was]));
    /* that of the last veteran tree is as fine, but it is of the ground round there */
    if (look === HERD) expect(was, "nothing is this fine yet").toBeLessThan(400);
    expect(early).toBeGreaterThan(400);
    expect(moving).toBe(true);
    await expect.poll(async () => (await state(page, "detailed"))[0], { timeout: 60_000 }).toBe(true);
    const [near, dist, errors] = await page.evaluate(() => { const w = /** @type {any} */ (window); return [w.api.state.near, w.api.state.dist, w.is.errors]; });
    expect([near, errors]).toEqual([early, []]);
    /* the trees are themselves seen from near */
    expect(far, "it was there from further off").toBeGreaterThan(dist * (look === HERD ? 3 : 1));
    // Once at rest there, the painting that was made on the way is left as it is: none of it is painted over.
    const [on] = await state(page, "paintedOn");
    await waitForFrames(page, 120);
    expect(await state(page, "paintedOn")).toEqual([on]);
    expect(on).toBe(0);
  });

  test("as the camera comes in from all of the forest and goes back out, no building slides over the land: each is on one of its two places, and changes them once", async ({ page }) => {
    test.setTimeout(90_000);
    await forest(page, { quick: true });
    await waitForFrames(page, 30);
    // Every frame of the way: where each building stands, for as much of it as there is to see.
    const way = (look) => page.evaluate((look) => new Promise((done) => {
      const { api, go } = /** @type {any} */ (window);
      const seen = [];
      let still = 0;
      go(look);
      (function on() {
        seen.push(api.spots().map(({ id, on: at, clearing, true: real, pop }) => ({ id, pop, clearing, real, off: [clearing, real].map((p) => Math.hypot(at[0] - p[0], at[1] - p[1])) })));
        still = api.state.dist === still ? 0 : api.state.dist;
        if (seen.length < 40 || still || api.spots().some(({ pop }) => Math.abs(pop - 1) > 0.02)) requestAnimationFrame(on);
        else done(seen);
      })();
    }), look);
    // At rest each is in its clearing, on whichever side of a railway that is. The 3D shapes that stand there, Loughton Station and Bancroft's School, grow about their side by the line or the road, as in the app, so their middle moves.
    // A surveyed exterior site (`exteriorSite`, data/places-map/buildings.json), All Saints Old Church among them, has no clearing to go to: it is on its real place at every zoom, as in the app.
    const surveyed = require("../../data/places-map/buildings.json").buildings.filter((b) => b.exteriorSite).map((b) => b.id);
    const rests = await page.evaluate((surveyed) => window.api.spots().filter(({ shape }) => !shape).map(({ id, on, clearing, true: real }) => { const at = surveyed.includes(id) ? real : clearing; return [id, Math.hypot(on[0] - at[0], on[1] - at[1])]; }), surveyed);
    expect(rests.filter(([, off]) => off > 1.5)).toEqual([]);
    for (const [look, end] of [[{ herd: true, yaw: -0.25, pitch: 0.8, dist: 60 }, 1], [{}, 0]]) {
      const seen = await way(look);
      const far = seen[0].flatMap(({ clearing, real }, i) => (Math.hypot(clearing[0] - real[0], clearing[1] - real[1]) > 8 ? [i] : []));
      expect(far.length).toBeGreaterThan(5);
      for (const i of far) {
        const own = seen.map((all) => all[i]).filter(({ pop }) => pop > 0.01);
        // A railway beside it moves it a little off its place.
        expect(Math.max(...own.map(({ off }) => Math.min(...off))), `${own[0].id} on its way`).toBeLessThan(4);
        const sides = own.map(({ off }) => (off[1] < off[0] ? 1 : 0));
        expect(sides.filter((side, k) => k && side !== sides[k - 1]), own[0].id).toEqual([end]);
      }
    }
    expect(await page.evaluate(() => window.is.errors)).toEqual([]);
  });

  test("what the mouse points at beside a line does not go to and fro under a pointer that lies still", async ({ page }) => {
    await forest(page);
    await page.clock.install();
    const spot = await page.evaluate(() => window.api.spots().find(({ id }) => id === "church-leytonstone"));
    const high = spot.at[1] - spot.top[1];
    const over = () => page.evaluate(() => JSON.stringify(window.api.state.over));
    for (const [across, up] of [[0, 0.5], [0, 0.2], [-0.25, 0.2]]) {
      const [x, y] = [spot.at[0] + across * high, spot.at[1] - up * high];
      await page.mouse.move(2, 2);
      await page.clock.runFor(900);
      await page.mouse.move(x, y);
      await page.clock.runFor(1000);
      const seen = [];
      for (let i = 1; i <= 4; i += 1) {
        await page.mouse.move(x + (i % 2), y);
        await page.clock.runFor(200);
        seen.push(await over());
      }
      expect(new Set(seen).size, seen.join(" then ")).toBe(1);
      if (!across) expect(JSON.parse(seen[0]).mark).toBe("church-leytonstone");
    }
  });
});

// The page itself with its 3D forest, for a reader who wants no movement: the train is half out from behind London.
for (const colorScheme of /** @type {const} */ (["light", "dark"])) {
  test(`snapshot: homepage story, the train half out from behind London at the south end of the 3D forest, ${colorScheme} colour scheme`, async ({ page }) => {
    test.setTimeout(180_000);
    await keepsUp(page);
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    await page.addInitScript(() => {
      const w = /** @type {any} */ (window);
      w.__homeForest3dForce = true;
      localStorage.setItem("ff-location-v1", "declined");
      let own;
      Object.defineProperty(w, "HomeForest3d", { get: () => own && { ...own, create: async (host) => (w.api = await own.create(host)) }, set: (v) => { own = v; } });
    });
    await page.route("**/api/cows**", (route) => route.abort());
    await page.goto("/");
    await expect(page.locator(".story")).toHaveClass(/\bis-covered\b/, { timeout: 60_000 });
    await page.evaluate(() => scrollTo({ top: document.querySelector('.stop[data-stop="train"]').getBoundingClientRect().top + scrollY + 2, behavior: "instant" }));
    await expect(page.locator('.stop[data-stop="train"]')).toHaveClass(/\bhere\b/);
    await expect.poll(async () => (await state(page, "london"))[0], { timeout: 30_000 }).not.toBeNull();
    await streetsThere(page, "leytonstone");
    await atRest(page);
    await expect(page).toHaveScreenshot(`homepage-story-train-london-${colorScheme}.png`, { caret: "hide" });
  });
}

// And for the same reader, Woodford with the walk from its station to the statue and on to the church.
for (const colorScheme of /** @type {const} */ (["light", "dark"])) {
  test(`snapshot: homepage story, the walk to Woodford's landmarks on the 3D forest, ${colorScheme} colour scheme`, async ({ page }) => {
    test.setTimeout(180_000);
    await keepsUp(page);
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    await page.addInitScript(() => {
      const w = /** @type {any} */ (window);
      w.__homeForest3dForce = true;
      localStorage.setItem("ff-location-v1", "declined");
      let own;
      Object.defineProperty(w, "HomeForest3d", { get: () => own && { ...own, create: async (host) => (w.api = await own.create(host)) }, set: (v) => { own = v; } });
    });
    await page.route("**/api/cows**", (route) => route.abort());
    await page.goto("/");
    await expect(page.locator(".story")).toHaveClass(/\bis-covered\b/, { timeout: 60_000 });
    await page.evaluate(() => scrollTo({ top: document.querySelector("[data-each]").getBoundingClientRect().top + scrollY + innerHeight + 2, behavior: "instant" }));
    await expect(page.locator('.stop[data-stop="woodford"]')).toHaveClass(/\bhere\b/);
    await expect.poll(async () => !!(await state(page, "you"))[0], { timeout: 45_000 }).toBe(true);
    await streetsThere(page, "woodford");
    await atRest(page);
    await expect(page).toHaveScreenshot(`homepage-story-woodford-walk-${colorScheme}.png`, { caret: "hide" });
  });
}

// With nothing to point with the towns have their names up in the opening. On a phone there is no room for all of them, and Epping, at the land's far end, went without.
test("in the opening every town has its name up on a wide screen, and on a phone Epping has its own among those that fit, clear of the page's words and of the cue", { tag: "@desktop" }, async ({ browser, baseURL }, { project }) => {
  test.setTimeout(400_000);
  const phone = project.name === "mobile";
  for (const [width, height, colorScheme] of /** @type {const} */ (phone ? [[390, 844, "light"], [390, 844, "dark"], [375, 667, "light"], [360, 740, "dark"]] : [[820, 1180, "light"], [1280, 720, "dark"], [1440, 900, "light"], [1920, 1080, "light"]])) {
    const context = await browser.newContext({ baseURL, viewport: { width, height }, hasTouch: true, isMobile: true, colorScheme, reducedMotion: "reduce" });
    try {
      const page = await context.newPage();
      await page.addInitScript(() => {
        const w = /** @type {any} */ (window);
        w.__homeForest3dForce = true;
        localStorage.setItem("ff-cookie-consent", "denied");
        localStorage.setItem("ff-location-v1", "declined");
        let own;
        Object.defineProperty(w, "HomeForest3d", { get: () => own && { ...own, create: async (host) => (w.api = await own.create(host)) }, set: (v) => { own = v; } });
      });
      await page.route("**/api/cows**", (route) => route.abort());
      await page.goto("/");
      await expect(page.locator(".story")).toHaveClass(/\bis-covered\b/, { timeout: 60_000 });
      const at = `${width}x${height}, ${colorScheme}`;
      const up = async () => (await state(page, "names"))[0];
      await expect.poll(async () => (await up()).length, { timeout: 30_000, message: at }).toBeGreaterThan(phone ? 6 : 11);
      /* they are laid out again as the last of the towns comes, and some are away for that long */
      await atRest(page);
      const names = await up();
      expect(names.length, at).toBeGreaterThan(phone ? 6 : 11);
      expect(names.map(({ slug }) => slug), at).toContain("epping");
      const over = await page.evaluate((names) => {
        const lines = ["h1", ".hero-intro"].flatMap((of) => {
          const text = document.createTreeWalker(document.querySelector(of), NodeFilter.SHOW_TEXT);
          const all = [];
          while (text.nextNode()) {
            const range = document.createRange();
            range.selectNodeContents(text.currentNode);
            all.push(...range.getClientRects());
          }
          return all;
        });
        const kept = [...lines, ...[...document.querySelectorAll(".cue, .site-head a")].map((el) => el.getBoundingClientRect())].filter((box) => box.width > 1 && box.height > 1);
        return names.filter(({ box: [x, y, w, h] }) => x < 0 || y < 0 || x + w > innerWidth || y + h > innerHeight || kept.some((o) => x < o.right && x + w > o.left && y < o.bottom && y + h > o.top)).map(({ slug }) => slug);
      }, names);
      expect(over, `${at}: a name is off the screen or over what the page says`).toEqual([]);
    } finally {
      await context.close();
    }
  }
});

// On a first visit the names came up, went again and came back: they had their places for a view that the page had moved on from by the time the forest opened.
test("on a phone each town's name that comes up in the opening stays up, though the words over the forest settle while it is on its way", async ({ browser, baseURL }, { project }) => {
  test.skip(project.name !== "mobile", "with a mouse a town's name is only up while its town is pointed at");
  test.setTimeout(180_000);
  const context = await browser.newContext({ baseURL, viewport: { width: 390, height: 664 }, hasTouch: true, isMobile: true, reducedMotion: "no-preference" });
  try {
    const page = await context.newPage();
    await page.addInitScript(() => {
      const w = /** @type {any} */ (window);
      w.__homeForest3dForce = true;
      localStorage.setItem("ff-location-v1", "declined");
      // The names that have come up, and those of them that have since gone, in any frame.
      w.up = new Set();
      w.gone = new Set();
      let own;
      Object.defineProperty(w, "HomeForest3d", { get: () => own && { ...own, create: async (host) => {
        const api = (w.api = await own.create(host));
        const prepare = api.prepare;
        api.prepare = (screen) => {
          // As a late web font can: the words end a little lower than when the forest was first told of its view, and nothing on the page has changed its size.
          const words = /** @type {HTMLElement} */ (document.querySelector(".hero-intro"));
          words.style.setProperty("position", "relative");
          words.style.setProperty("top", "6px");
          return prepare(screen);
        };
        (function look() {
          const shown = new Map(api.state.names.map(({ slug, shown }) => [slug, shown]));
          for (const [slug, share] of shown) if (share > 0.9) w.up.add(slug);
          for (const slug of w.up) if (!(shown.get(slug) > 0.5)) w.gone.add(slug);
          requestAnimationFrame(look);
        })();
        return api;
      } }, set: (v) => { own = v; } });
    });
    await page.route("**/api/cows**", (route) => route.abort());
    await page.goto("/");
    await expect(page.locator(".story")).toHaveClass(/\bis-covered\b/, { timeout: 60_000 });
    await expect.poll(() => page.evaluate(() => /** @type {any} */ (window).up.size), { timeout: 30_000 }).toBeGreaterThan(6);
    // The trains go on, so the forest never comes to rest: the names are watched for long after the wave that wakes it is over.
    await page.evaluate(() => { /** @type {any} */ (window).from = performance.now(); });
    await page.waitForFunction(() => performance.now() - /** @type {any} */ (window).from > 8000);
    expect(await page.evaluate(() => [.../** @type {any} */ (window).gone]), "names that came up and then went").toEqual([]);
    expect((await state(page, "names"))[0].length).toBeGreaterThan(6);
  } finally {
    await context.close();
  }
});

// The page at the walks, on a clock that stands, and unseen: from there to the names it is more than 80 frames, of at most 0.12 seconds of the forest's own time each
async function atWalks(page, colorScheme) {
  await unseen(page);
  await page.emulateMedia({ colorScheme, reducedMotion: "no-preference" });
  await page.addInitScript(() => {
    const w = /** @type {any} */ (window);
    w.__homeForest3dForce = true;
    localStorage.setItem("ff-location-v1", "declined");
    let own;
    Object.defineProperty(w, "HomeForest3d", { get: () => own && { ...own, create: async (host) => (w.api = await own.create(host)) }, set: (v) => { own = v; } });
  });
  await page.route("**/api/cows**", (route) => route.abort());
  await standing(page);
  await page.goto("/#walks");
  await covered(page);
}
const signed = (page) => page.evaluate(() => /** @type {any} */ (window).api.signed());
const CALLED = ["A royal hunting forest", "Loughton pub trail", "Turpin's trail"];
/* And on to where the three walks without a route all have their names up. Gives the names that the map has had by then, in the order in which they came.
   A sign waits for its badge and its letters in real time, which the clock would run past: they are there before it goes on */
const toTheNames = async (page) => {
  await page.evaluate(async () => {
    await Promise.all([Object.assign(new Image(), { src: "/assets/home/story/walk-badges.webp" }).decode(), ...[...document.fonts].filter(({ family }) => /Roboto Slab"?$/.test(family)).map((face) => face.load())]);
  });
  const seen = new Set();
  await windUntil(page, async () => {
    const names = (await signed(page)).map(({ name }) => name);
    for (const name of names) seen.add(name);
    return CALLED.every((name) => names.includes(name));
  }, { ms: 150, every: 50 });
  await page.clock.fastForward(400);
  return [...seen];
};

test("the three walks that go by without their route have their names on the map one after another, each whole in its clear part and none over another, with no pin and no line, over ground that stands still", { tag: "@desktop" }, async ({ page }) => {
  test.setTimeout(240_000);
  await atWalks(page, "light");
  expect(await toTheNames(page), "one after another").toEqual(["Lopping Hall", "Willingale plaque", "Loughton Camp", ...CALLED]);
  const names = await signed(page);
  expect(names.map(({ name }) => name).sort(), "all three at once, and no other").toEqual([...CALLED].sort());
  expect(await page.evaluate(() => /** @type {any} */ (window).api.stops()), "no pins").toEqual([]);
  const clear = await page.evaluate(() => {
    const card = document.querySelector('[data-stop="walks"] .stop-card').getBoundingClientRect();
    const pilot = document.querySelector(".pilot").getBoundingClientRect();
    return { w: innerWidth, h: innerHeight, off: [card, pilot].map(({ left, top, right, bottom }) => [left, top, right, bottom]) };
  });
  const over = (a, b) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
  for (const [i, { name, box }] of names.entries()) {
    expect([box[0] >= 0, box[1] >= 0, box[2] <= clear.w, box[3] <= clear.h], `${name} ${box}`).toEqual([true, true, true, true]);
    for (const [what, other] of [...clear.off.map((box) => ["the page", box]), ...names.slice(0, i).map(({ name, box }) => [name, box])]) expect(over(box, other), `${name} is over ${what}`).toBe(false);
  }
});

// The walks card over the map as the first walk goes by: its line has come to the second stop, whose name is over the pin, and stands there, as the reader has stopped it.
// And for a reader who wants no movement, all of the walk with every name that has room.
for (const colorScheme of /** @type {const} */ (["light", "dark"])) {
  for (const still of [false, true]) test(`snapshot: homepage story, a walk on the 3D forest with ${still ? "all of its names and reduced motion" : "the name of the stop that it has come to"}, ${colorScheme} colour scheme`, async ({ page }) => {
    test.setTimeout(180_000);
    await page.emulateMedia({ colorScheme, reducedMotion: still ? "reduce" : "no-preference" });
    await page.addInitScript(() => {
      const w = /** @type {any} */ (window);
      w.__homeForest3dForce = true;
      localStorage.setItem("ff-location-v1", "declined");
      let own;
      Object.defineProperty(w, "HomeForest3d", { get: () => own && { ...own, create: async (host) => (w.api = await own.create(host)) }, set: (v) => { own = v; } });
    });
    await page.route("**/api/cows**", (route) => route.abort());
    if (still) await keepsUp(page);
    else {
      await unseen(page);
      await standing(page);
    }
    await page.goto("/#walks");
    if (still) await expect(page.locator(".story")).toHaveClass(/\bis-covered\b/, { timeout: 60_000 });
    else await covered(page);
    await expect(page.locator('.stop[data-stop="walks"]')).toHaveClass(/\bhere\b/);
    const pins = () => page.evaluate(() => /** @type {any} */ (window).api.stops().length);
    if (still) await expect.poll(pins, { timeout: 45_000 }).toBe(3);
    else {
      /* up to the second pin, and a little further, so that it is all there */
      await windUntil(page, async () => await pins() >= 2);
      await page.clock.fastForward(200);
      await stopThere(page);
      expect(await pins()).toBe(2);
    }
    await streetsThere(page, "loughton");
    if (still) await atRest(page);
    else await shown(page);
    await expect(page).toHaveScreenshot(`homepage-story-walk-${still ? "still" : "names"}-${colorScheme}.png`, { caret: "hide" });
  });
  // The three walks after it have no route there, only their names over the ground of all of them.
  test(`snapshot: homepage story, the names of the walks that go by without their route, on the 3D forest, ${colorScheme} colour scheme`, async ({ page }) => {
    test.setTimeout(240_000);
    await atWalks(page, colorScheme);
    await toTheNames(page);
    await stopThere(page);
    await shown(page);
    await expect(page).toHaveScreenshot(`homepage-story-walk-called-${colorScheme}.png`, { caret: "hide" });
  });
}

// The page at the train's stop for the cows, with nothing known of where the collars are: the made-up herd is there, and the two pastures.
async function atCows(page, media, clock = false) {
  await page.emulateMedia(media);
  await page.addInitScript(() => {
    const w = /** @type {any} */ (window);
    w.__homeForest3dForce = true;
    localStorage.setItem("ff-location-v1", "declined");
    let own;
    Object.defineProperty(w, "HomeForest3d", { get: () => own && { ...own, create: async (host) => (w.api = await own.create(host)) }, set: (v) => { own = v; } });
  });
  await page.route("**/api/cows**", (route) => route.abort());
  if (clock) {
    await unseen(page);
    await standing(page);
  }
  await page.goto("/#cows");
  if (clock) await covered(page);
  else await expect(page.locator(".story")).toHaveClass(/\bis-covered\b/, { timeout: 60_000 });
}
const cowCard = (page) => page.locator('[data-stop="cows"] .stop-card');
const signTexts = async (page) => (await state(page, "signs"))[0].map(({ text }) => text);

// For a reader who wants no movement the search is whole: the camera is at the made-up herd by the tagged tree, whose one sign says what its row does.
for (const colorScheme of /** @type {const} */ (["light", "dark"])) {
  test(`snapshot: homepage story, the nearest herd by its tagged tree on the 3D forest with the search whole and reduced motion, ${colorScheme} colour scheme`, async ({ page }) => {
    test.setTimeout(180_000);
    await keepsUp(page);
    await atCows(page, { colorScheme, reducedMotion: "reduce" });
    const rows = cowCard(page).locator(".find:visible");
    await expect(rows).toHaveCount(await page.evaluate(() => (innerWidth < 640 || innerHeight < 700 ? 3 : 4)), { timeout: 30_000 });
    await expect(rows.first()).toContainText("Cow 1");
    const far = rows.first().locator(".far");
    await expect(far).toHaveText(/^[\d.]+km · \d+ min$/);
    await expect(cowCard(page)).toHaveClass(/\bfound\b/);
    await expect.poll(() => signTexts(page), { timeout: 45_000 }).toEqual([await far.textContent()]);
    await streetsThere(page, "loughton");
    await atRest(page);
    await expect(page).toHaveScreenshot(`homepage-story-herd-nearest-${colorScheme}.png`, { caret: "hide" });
  });
}

// And while it is still searched for: the herds have come up over all of the forest, each with its sign, and the reader has stopped it before the nearest is picked.
test("snapshot: homepage story, the herds with their signs over all of the 3D forest while the search runs, stopped before the nearest is picked", async ({ page }) => {
  test.setTimeout(180_000);
  await atCows(page, { colorScheme: "light", reducedMotion: "no-preference" }, true);
  await windUntil(page, () => cowCard(page).evaluate((el) => el.matches(".known")));
  await stopThere(page);
  await expect.poll(async () => (await signTexts(page)).length, { timeout: 45_000 }).toBe(2);
  await shown(page);
  await expect(cowCard(page)).toHaveClass(/\bknown\b/);
  await expect(cowCard(page), "none is picked yet").not.toHaveClass(/\b(picked|found)\b/);
  const [near, further] = await signTexts(page);
  expect(near, "the made-up herd's says what the first row does").toBe(await cowCard(page).locator(".find .far").first().textContent());
  expect(further, "and the other herd is further").toMatch(/^[\d.]+km · (\d+h )?\d+ ?min$/);
  expect(parseFloat(further)).toBeGreaterThan(parseFloat(near));
  await expect(page).toHaveScreenshot("homepage-story-herds-searched.png", { caret: "hide" });
});

/* a browser that does not say how much memory there is has good enough a device */
for (const [on, network, memory, asked] of /** @type {const} */ ([
  ["a 3g connection", "3g", undefined, false],
  ["a 4g connection", "4g", undefined, true],
  ["a device with 2 GB of memory", "4g", 2, false],
  ["a device with 4 GB of memory", "4g", 4, true],
])) {
  test(`the homepage ${asked ? "asks for" : "does not download"} the 3D forest on ${on} @desktop`, async ({ page }) => {
    await page.addInitScript(([effectiveType, deviceMemory]) => {
      /** @type {any} */ (window).__homeForest3dForce = true;
      Object.defineProperty(navigator, "connection", { value: { saveData: false, effectiveType } });
      Object.defineProperty(navigator, "deviceMemory", { value: deviceMemory ?? undefined });
    }, /** @type {const} */ ([network, memory]));
    const requests = [];
    page.on("request", (request) => requests.push(new URL(request.url()).pathname));
    await page.route("**/assets/home/forest-3d.js", (route) => route.abort());
    await page.goto("/");
    await page.waitForLoadState("networkidle");
    expect(requests.includes("/assets/home/forest-3d.js")).toBe(asked);
    await expect(page.locator(".story-still, .story picture img").first()).toBeVisible();
  });
}

/* The land as the reader sees it, and not only what the page asks of the forest (18-homepage-story.spec.js) */
for (const [width, height] of [[390, 844], [768, 1024]]) {
  test(`at ${width}x${height} the first card never comes up over the land`, async ({ page }) => {
    test.slow();
    await page.setViewportSize({ width, height });
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.addInitScript(() => {
      const w = /** @type {any} */ (window);
      w.__homeForest3dForce = true;
      localStorage.setItem("ff-location-v1", "declined");
      let own;
      Object.defineProperty(w, "HomeForest3d", { get: () => own && { ...own, create: async (host) => (w.__api = await own.create(host)) }, set: (v) => { own = v; } });
    });
    await page.goto("/");
    await expect(page.locator(".story")).toHaveClass(/\bis-covered\b/, { timeout: 45_000 });
    const landAndCard = () => page.evaluate(() => {
      const card = /** @type {HTMLElement} */ (document.querySelector(".stop-turns > .turns-card"));
      const land = /** @type {any} */ (window).__api.state.foot.flat().map((at) => at[1] ?? at.y);
      return [Math.max(...land), card.getBoundingClientRect().top + (parseFloat(card.style.getPropertyValue("--spare")) || 0)];
    });
    for (let i = 0; i <= 6; i++) {
      await page.evaluate((top) => scrollTo({ top, behavior: "instant" }), (height * 0.64 * i) / 6);
      /* the camera is a few frames behind the page. The forest is drawn slowly here, and a finger has not gone on for as long */
      await waitForFrames(page, 8);
      const [foot, head] = await landAndCard();
      expect(foot, `the land's foot is above the card, ${i} sixths of the way`).toBeLessThan(head);
    }
  });
}

test("at 390x844 the card that has been read does not go up over the land on the way to the train", async ({ page }) => {
  test.slow();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.addInitScript(() => {
    const w = /** @type {any} */ (window);
    w.__homeForest3dForce = true;
    localStorage.setItem("ff-location-v1", "declined");
    let own;
    Object.defineProperty(w, "HomeForest3d", { get: () => own && { ...own, create: async (host) => (w.__api = await own.create(host)) }, set: (v) => { own = v; } });
  });
  await page.goto("/");
  await expect(page.locator(".story")).toHaveClass(/\bis-covered\b/, { timeout: 45_000 });
  const seen = [];
  for (const way of [0, 20, 40, 64, 150]) {
    await page.evaluate((way) => scrollTo({ top: document.querySelector('.stop[data-stop="train"]').getBoundingClientRect().top + scrollY - innerHeight + way, behavior: "instant" }), way);
    await waitForFrames(page, way ? 6 : 20);
    seen.push({ way, ...await page.evaluate(() => {
      const card = /** @type {HTMLElement} */ (document.querySelector(".stop-turns > .turns-card"));
      const land = /** @type {any} */ (window).__api.state.foot.flat().map((at) => at[1] ?? at.y);
      return { over: Math.max(...land) - card.getBoundingClientRect().top - (parseFloat(card.style.getPropertyValue("--spare")) || 0), there: Number(getComputedStyle(card).opacity) };
    }) });
  }
  expect(seen[0].over, "at rest it is under the land").toBeLessThan(0);
  expect(seen[0].there).toBe(1);
  expect(seen.at(-1).over, "and it would have gone far up over it").toBeGreaterThan(80);
  for (const { way, over, there } of seen) if (over > 16) expect(there, `${way}px up, ${Math.round(over)}px over the land`).toBeLessThan(0.3);
  for (const { way, over, there } of seen) if (over > 48) expect(there, `${way}px up`).toBe(0);
});
