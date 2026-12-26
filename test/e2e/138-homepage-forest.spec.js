// @ts-check
/**
 * The homepage's own 3D forest (places-map/src with its story), as the page has it: what it does while the reader is
 * further down the page, or has stopped everything that moves by itself. The page's side has its own tests, with a stand-in
 * for the forest (18-homepage-story.spec.js).
 */
const { test, expect } = require("@playwright/test");

const INSETS = { left: 0, right: 0, top: 8, bottom: 392 };
const HERD = { herd: true, yaw: -0.25, pitch: 0.5, dist: 30 };
// The forest alone on a page. `drawn: false`: all of its work but the last step, which takes nearly all of a frame in software.
async function forest(page, { drawn = false } = {}) {
  await page.setViewportSize({ width: 390, height: 664 });
  await page.route("**/forest-alone", (route) => route.fulfill({ contentType: "text/html", body: `<!doctype html><style>body{margin:0}</style><div id="stage" style="position:relative;width:390px;height:664px"></div><script src="/assets/home/forest-3d.js"></script>` }));
  await page.goto("/forest-alone");
  await page.evaluate(async ([insets, drawn]) => {
    if (!drawn) for (const name of ["drawElements", "drawElementsInstanced", "drawArrays", "drawArraysInstanced"]) WebGL2RenderingContext.prototype[name] = () => {};
    // With nothing drawn this browser stops giving out frames after a while, unless the page itself asks for them.
    (function frames() { requestAnimationFrame(frames); })();
    const w = /** @type {any} */ (window);
    w.is = { unseen: false, stopped: false, errors: [] };
    const api = (w.api = await w.HomeForest3d.create({
      stage: document.getElementById("stage"), assetBase: "/data/places-map/", insets: () => insets, pins: () => [], dark: () => false, calm: () => false, busy: () => false, waiting: () => true,
      free: () => false, unseen: () => w.is.unseen, stopped: () => w.is.stopped, onError: (error) => w.is.errors.push(String(error)),
    }));
    w.go = (look) => api.look({ mix: [[look, 0, insets], [look, 0, insets], 0], names: 0 });
    w.go({});
    await api.prepare("forest");
    await api.open({ wakes: false });
  }, [INSETS, drawn]);
}
const go = (page, look) => page.evaluate((look) => void window.go(look), look);
const set = (page, is) => page.evaluate((is) => void Object.assign(window.is, is), is);
const state = (page, ...names) => page.evaluate((names) => names.map((name) => window.api.state[name]), names);
const frames = async (page) => (await state(page, "frames"))[0];
// until no frame has been drawn for a second
async function atRest(page) {
  let was = -1;
  await expect.poll(async () => { const now = await frames(page); const rests = now === was; was = now; return rests; }, { intervals: [1000], timeout: 45_000 }).toBe(true);
}

test.describe("the homepage's 3D forest", () => {
  test.beforeEach(({}, info) => { test.skip(info.project.name !== "mobile", "one engine, the same on every screen"); });

  test("draws nothing while the reader is further down the page, gives its canvas back after a while, and is whole as soon as it is in view again", async ({ page }) => {
    test.setTimeout(180_000);
    await forest(page);
    const before = await frames(page);
    await expect.poll(() => frames(page), "in view its trains and cows go on").toBeGreaterThan(before + 2);
    await set(page, { unseen: true });
    await page.waitForTimeout(300);
    const [left, trains] = await state(page, "frames", "carriages");
    // The page goes on asking for things, as when it is resized or a list has come.
    await go(page, HERD);
    await page.evaluate(() => window.api.resize());
    await page.waitForTimeout(1500);
    expect(await state(page, "frames", "carriages")).toEqual([left, trains]);
    const scene = page.locator(".places-map-3d-scene");
    const size = () => scene.evaluate((c) => [c.width, c.height]);
    const whole = await size();
    expect(whole[0]).toBeGreaterThan(300);
    await expect.poll(size, { timeout: 20_000 }).toEqual([2, 2]);
    // In the first frame that is drawn the canvas has its size, and shows.
    await set(page, { unseen: false });
    const first = await page.evaluate((left) => new Promise((done) => {
      const look = () => (window.api.state.frames > left ? done([document.querySelector(".places-map-3d-scene").width, getComputedStyle(document.querySelector(".places-map-3d-scene")).visibility]) : requestAnimationFrame(look));
      look();
    }), left);
    expect(first).toEqual([whole[0], "visible"]);
    // And its ground is painted finely again, and the streets that are in view there.
    await expect.poll(async () => (await state(page, "sharp"))[0], { timeout: 30_000 }).toBe(1);
    await expect.poll(async () => (await state(page, "near"))[0], { timeout: 45_000 }).toBeGreaterThan(0);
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
});
