// @ts-check
// Every change of what the map frames is eased, in 3D, flat heading-up and 2D: no draw moves or zooms far more than the
// draws either side of it. With reduced motion the map is at its new framing at once.
const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle, dragMapFrom } = require("./helpers");

test.use({ viewport: { width: 393, height: 780 }, geolocation: { latitude: 51.6606, longitude: 0.0498, accuracy: 6 }, permissions: ["geolocation"] });

const HEADING = 130;
const PLACE = "/find/lidl/";
const VIEWS = [
  { view: "in 3D", pitch: 62, compass: true },
  { view: "heading-up and flat", pitch: 0, compass: true },
  { view: "in 2D with no compass", pitch: 0, compass: false },
];
const COMPASS_VIEWS = VIEWS.filter((v) => v.compass);

/** Opens `path` with a phone facing HEADING and held at `pitch` degrees (no compass at all with compass: false). */
async function openFacing(page, path, { pitch = 0, motion = "no-preference", compass = true, laysFlat = false } = {}) {
  await page.emulateMedia({ reducedMotion: /** @type {any} */ (motion) });
  await skipOnboarding(page);
  // A geometry comparison of the previous tilted camera explicitly chooses Always.
  await page.addInitScript(() => { if (localStorage.getItem("ff-3d-off-v1") === null) localStorage.setItem("ff-3d-off-v1", "0"); });
  if (compass) {
    await page.addInitScript(({ alpha, beta }) => {
      if (window.top !== window) return;
      setInterval(() => {
        window.dispatchEvent(Object.assign(new Event("deviceorientationabsolute"), { alpha, beta, gamma: 0, absolute: true }));
      }, 60);
    }, { alpha: 360 - HEADING, beta: pitch });
  }
  await mockCowApi(page);
  await gotoAndWaitForMap(page, path);
  await page.waitForFunction(() => Boolean(state.userLocation));
  if (compass) await expect.poll(() => page.evaluate(() => Math.round(state.compassHeading)), { timeout: 20000 }).toBe(HEADING);
  // A walk page is flat with reduced motion only; laysFlat skips waiting for the lean where the walk's own steps wait.
  if (pitch && !laysFlat) await expect.poll(() => page.evaluate(() => tiltRotateXDeg()), { timeout: 20000 }).toBeGreaterThan(40);
  // A walking route arrives seconds after the place opens and reframes it: wait for it, so each test sees only its own change.
  if (await page.evaluate(() => Boolean(selectedCompassTarget()))) await routeFramed(page, compass);
  await settle(page);
}

/** The open place's route is its last one (the buildings, loaded when idle, can bend it) and the compass has framed it. */
async function routeFramed(page, compass) {
  await page.waitForFunction(() => state.routingGraphReady && state.buildingsLoaded && state.selectedRouteCache?.buildingsLoaded, null, { timeout: 30000 });
  if (!compass) return;
  // A still map looks settled until the compass next frames it: wait for a framing made after the route was in.
  const from = await page.evaluate(() => performance.now());
  await page.waitForFunction((since) => state.compassViewportAlignmentAt > since, from, { timeout: 20000 });
}

async function settle(page) {
  // A zoom ease cut off by a drag keeps its latch on until the map follows again (the follow is what carries it on):
  // on a map the reader has panned, the latch moves nothing.
  await page.waitForFunction(() => !state.viewportAnimationTo && !state.headingUpEntryAnim && (state.freePan || !state.headingUpScaleEasing));
  await waitForUiToSettle(page);
}

/** Every frame from now on is 16 ms after the last, whatever the machine is doing, and every draw is recorded. */
async function recordDraws(page) {
  await page.evaluate(() => {
    if (!window.__frameClock) {
      window.__frameClock = true;
      let now = performance.now();
      const nextFrame = window.requestAnimationFrame.bind(window);
      performance.now = () => now;
      const tick = () => { now += 16; nextFrame(tick); };
      nextFrame(tick);
      window.requestAnimationFrame = (callback) => nextFrame(() => callback(now));
    }
    const original = window.__prepareCanvas || window.prepareCanvasForDraw;
    window.__prepareCanvas = original;
    const show = () => {
      const you = worldToScreen(state.userLocation.point);
      window.__draws.push({
        t: performance.now(), scale: state.viewport.scale, x: you.x / pixelRatio(), y: you.y / pixelRatio(),
        pitch: tiltRotateXDeg(), moving: state.viewportAnimationTo != null, width: els.canvas.clientWidth,
      });
    };
    window.__draws = [];
    show();
    // Only the last draw of a frame is read, and the change may be drawn in this same frame: the starting draw is timed
    // apart so it is never replaced, while a draw on the next frame is still judged as one frame's move.
    window.__draws[0].t -= 1;
    window.prepareCanvasForDraw = function (...args) { original.apply(this, args); show(); };
  });
}

/** What was on screen at each frame, once `ms` of frames have passed and nothing is moving the camera. */
async function drawsOnceSettled(page, ms = 2000) {
  const from = await page.evaluate(() => performance.now());
  await page.waitForFunction((until) => performance.now() > until, from + ms, { timeout: 40000 });
  await settle(page);
  const draws = await page.evaluate(() => window.__draws);
  return draws.filter((d, i) => i === draws.length - 1 || draws[i + 1].t !== d.t);
}

/** No snap: from one draw to the next, the zoom's and the marker's speed change only a little. */
function expectSmooth(draws, label) {
  let zoomSpeed = 0;
  let dx = 0;
  let dy = 0;
  for (let i = 1; i < draws.length; i += 1) {
    const zoom = Math.log(draws[i].scale / draws[i - 1].scale);
    const x = draws[i].x - draws[i - 1].x;
    const y = draws[i].y - draws[i - 1].y;
    // A draw a few frames late may carry that many frames' movement, or only one (the draw paints the step taken on the
    // frame before it), so either reading may be smooth. A longer wait is a still map, and moving after it is judged as
    // one frame's move: dividing by the whole wait would let a jump from a still map pass.
    const late = Math.round((draws[i].t - draws[i - 1].t) / 16);
    const readings = late >= 2 && late <= 3 ? [1, late] : [1];
    const jerk = (n) => Math.abs(zoom / n - zoomSpeed);
    const push = (n) => Math.hypot(x / n - dx, y / n - dy);
    const frames = readings.reduce((best, n) => (jerk(n) < jerk(best) ? n : best));
    expect(jerk(frames), `${label}: the zoom snaps at draw ${i} (${Math.exp(zoom).toFixed(3)}x)`).toBeLessThan(0.045);
    expect(Math.min(...readings.map(push)), `${label}: the map snaps at draw ${i} (${Math.round(Math.hypot(x, y))} px)`).toBeLessThan(28);
    zoomSpeed = zoom / frames;
    dx = x / frames;
    dy = y / frames;
  }
}

const zoomedBy = (draws) => Math.abs(Math.log(draws[draws.length - 1].scale / draws[0].scale));
/** How many times the zoom changed: once, at most, when nothing is animated. */
const zoomSteps = (draws) => draws.filter((d, i) => i && Math.abs(Math.log(d.scale / draws[i - 1].scale)) > 0.02).length;

async function dragSheet(page, dy) {
  const box = await page.locator("#inspectorDragHandle").boundingBox();
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (let i = 1; i <= 8; i += 1) {
    await page.mouse.move(x, y + (dy * i) / 8);
    await page.evaluate(() => new Promise((drawn) => requestAnimationFrame(() => requestAnimationFrame(drawn))));
  }
  await page.mouse.up();
}

const go = (page, path) => page.evaluate((to) => navigateInApp(to), path);

// One drag per test: every wait here is a count of rendered frames, so a 3D map on a slow runner takes most of a
// test's time for one drag and both directions do not fit in one.
for (const { view, pitch, compass } of VIEWS) {
  for (const [direction, dy] of [["up", -150], ["down", 220]]) {
    test(`dragging the sheet ${direction} on an open place ${view} moves the map once, smoothly, on release`, async ({ page }) => {
      await openFacing(page, PLACE, { pitch, compass });
      await recordDraws(page);
      await dragSheet(page, /** @type {number} */ (dy));
      expectSmooth(await drawsOnceSettled(page), `dragged ${direction}`);
    });
  }
}

test("with reduced motion, releasing the sheet fits the map at once", async ({ page }) => {
  await openFacing(page, PLACE, { pitch: 62, motion: "reduce" });
  await recordDraws(page);
  await dragSheet(page, 220);
  const draws = await drawsOnceSettled(page);
  expect(zoomedBy(draws), "sanity: the map was fitted to the smaller sheet").toBeGreaterThan(0.1);
  expect(zoomSteps(draws), "the zoom changes in one step").toBeLessThanOrEqual(1);
});

test("turning 3D view off and on again at an open place eases the zoom with the pitch", async ({ page }) => {
  await openFacing(page, PLACE, { pitch: 62 });
  for (const on of [false, true]) {
    await recordDraws(page);
    await page.evaluate((value) => setMap3dPreference(value), on);
    const draws = await drawsOnceSettled(page, 2500);
    expect(Math.abs(draws[draws.length - 1].pitch - draws[0].pitch), "sanity: the map tilted").toBeGreaterThan(40);
    expectSmooth(draws, on ? "3D on" : "3D off");
  }
});

test("with reduced motion, turning 3D view off lays the map flat at once", async ({ page }) => {
  await openFacing(page, PLACE, { pitch: 62, motion: "reduce" });
  await recordDraws(page);
  await page.evaluate(() => setMap3dPreference(false));
  const draws = await drawsOnceSettled(page);
  expect(draws.filter((d) => d.pitch > 1 && d.pitch < draws[0].pitch - 1), "no pitch between is drawn").toEqual([]);
  expect(draws[draws.length - 1].pitch, "sanity: the map was laid flat").toBeLessThan(1);
  expect(zoomedBy(draws), "sanity: the zoom was fitted to the flat map").toBeGreaterThan(0.02);
  expect(zoomSteps(draws)).toBeLessThanOrEqual(1);
});

for (const { view, pitch, compass } of VIEWS) {
  for (const from of ["/settings", "/nearby/search", "/places/loughton/"]) {
    test(`going from ${from} to a place ${view} never snaps, during the move or after it`, async ({ page }) => {
      const fromSearch = from === "/nearby/search";
      await openFacing(page, from, { pitch: from.startsWith("/places") ? 0 : pitch, compass, laysFlat: fromSearch });
      if (fromSearch && pitch) await expect.poll(() => page.evaluate(() => tiltRotateXDeg())).toBeLessThan(1);
      await recordDraws(page);
      await go(page, PLACE);
      const draws = await drawsOnceSettled(page, 3000);
      expectSmooth(draws, `${from} to a place`);
      if (fromSearch && pitch) expect(draws[draws.length - 1].pitch, "the opened place returns to the raised phone's tilt").toBeGreaterThan(40);
    });
  }
  for (const to of ["/walks", "/nearby"]) {
    test(`going from Search to ${to} ${view} never snaps, during the move or after it`, async ({ page }) => {
      await openFacing(page, "/nearby/search", { pitch, compass, laysFlat: true });
      if (pitch) await expect.poll(() => page.evaluate(() => tiltRotateXDeg())).toBeLessThan(1);
      await recordDraws(page);
      await go(page, to);
      const draws = await drawsOnceSettled(page, 3000);
      expectSmooth(draws, `Search to ${to}`);
      if (pitch && to === "/nearby") expect(draws[draws.length - 1].pitch, "Nearby returns to the raised phone's tilt").toBeGreaterThan(40);
    });
  }
}

for (const { view, pitch } of COMPASS_VIEWS) {
  test(`a place whose framing changes under a still phone ${view} is eased into frame`, async ({ page }) => {
    await openFacing(page, PLACE, { pitch });
    await recordDraws(page);
    // Zoomed well past what fits, as a late route or a shrunken sheet leaves it: the follow has to bring it back.
    await page.evaluate(() => {
      const you = state.userLocation.point;
      const at = worldToScreen(you);
      const before = rawWorldToScreen(you);
      state.viewport.scale *= 1.8;
      state.viewport.tx = before.x - you.x * state.viewport.scale;
      state.viewport.ty = before.y - you.y * state.viewport.scale;
      window.__draws = [{ t: performance.now(), scale: state.viewport.scale, x: at.x / pixelRatio(), y: at.y / pixelRatio() }];
      // Every zoom step the app takes, drawn or not: two can land before one draw and read as a single fast first step.
      const viewport = state.viewport;
      let scale = viewport.scale;
      window.__zooms = [scale];
      Object.defineProperty(viewport, "scale", {
        configurable: true,
        enumerable: true,
        get: () => scale,
        set: (next) => {
          if (next !== scale) window.__zooms.push(next);
          scale = next;
        },
      });
    });
    const draws = await drawsOnceSettled(page);
    expect(zoomedBy(draws), "sanity: the follow zoomed back").toBeGreaterThan(0.4);
    expectSmooth(draws, "back into frame");
    const zooms = await page.evaluate(() => window.__zooms);
    const changes = zooms.slice(1).map((scale, i) => Math.abs(Math.log(scale / zooms[i])));
    const steps = changes.slice(changes.findIndex((change) => change > 0.0001));
    expect(steps.length, "sanity: the zoom was recorded step by step").toBeGreaterThan(5);
    expect(steps[0], "it eases in: the first step is not the biggest").toBeLessThan(Math.max(...steps) * 0.75);
  });
}

for (const { view, pitch, compass } of VIEWS) {
  test(`turning the phone to landscape while the map is moving to a town ${view} does not cut the move short`, async ({ page }) => {
    await openFacing(page, PLACE, { pitch, compass });
    await recordDraws(page);
    await go(page, "/places/loughton/");
    await page.waitForFunction(() => window.__draws.some((d) => d.moving));
    await page.setViewportSize({ width: 780, height: 393 });
    expectSmooth(await drawsOnceSettled(page, 3000), "rotated mid-move");
  });
}

for (const { view, pitch, compass } of VIEWS) {
  test(`turning the phone just after leaving Nearby for a town ${view} moves on to the new framing`, async ({ page }) => {
    await openFacing(page, "/nearby", { pitch, compass });
    await recordDraws(page);
    await go(page, "/places/loughton/");
    const from = await page.evaluate(() => performance.now());
    await page.waitForFunction((until) => performance.now() >= until, from + 250);
    await page.setViewportSize({ width: 780, height: 393 });
    expectSmooth(await drawsOnceSettled(page, 3000), "rotated 250 ms in");
    // Every place of the town is in the room the sheet leaves, centred in it.
    const off = await page.evaluate(() => {
      const rect = townFocusRect();
      const points = townFitPoints(townFrameScope()).map((point) => worldToScreen(point));
      const [xs, ys] = [points.map((p) => p.x), points.map((p) => p.y)];
      const slack = Math.min(rect.width, rect.height) * 0.04;
      const outside = Math.max(rect.x - Math.min(...xs), Math.max(...xs) - rect.x - rect.width, rect.y - Math.min(...ys), Math.max(...ys) - rect.y - rect.height);
      const offCentre = Math.hypot((Math.min(...xs) + Math.max(...xs)) / 2 - rect.x - rect.width / 2, (Math.min(...ys) + Math.max(...ys)) / 2 - rect.y - rect.height / 2);
      return Math.max(outside, offCentre) - slack;
    });
    expect(off, "the town is framed on the turned phone").toBeLessThanOrEqual(0);
  });
}

for (const { view, pitch } of COMPASS_VIEWS) {
  test(`resizing while the map is moving to a place ${view} does not cut the move short`, async ({ page }) => {
    await openFacing(page, "/settings", { pitch });
    await recordDraws(page);
    await go(page, PLACE);
    await page.waitForFunction(() => window.__draws.some((d) => d.moving));
    await page.setViewportSize({ width: 393, height: 640 });
    expectSmooth(await drawsOnceSettled(page, 3000), "resized mid-move");
  });
}

test("with reduced motion, turning the phone at a town fits it at once", async ({ page }) => {
  await openFacing(page, "/places/loughton/", { motion: "reduce" });
  await recordDraws(page);
  await page.setViewportSize({ width: 780, height: 393 });
  const draws = await drawsOnceSettled(page);
  expect(zoomedBy(draws), "sanity: the town was fitted to the turned phone").toBeGreaterThan(0.1);
  expect(zoomSteps(draws)).toBeLessThanOrEqual(1);
});

for (const { view, pitch } of COMPASS_VIEWS) {
  test(`navigating to a walk stop ${view} turns and frames the map in one smooth move`, async ({ page }) => {
    await openFacing(page, "/walks/golden-hill-trail", { pitch, laysFlat: true });
    await page.waitForFunction(() => Boolean(loadedWalkById("golden-hill-trail")));
    // The route is in before the stop opens: a route arriving late is a second, separate reframe.
    await page.evaluate(() => ensureRoutingGraph());
    await page.waitForFunction(() => state.routingGraphReady, null, { timeout: 30000 });
    await recordDraws(page);
    await page.evaluate(() => setWalkView({ stopIndex: 0 }));
    await page.waitForFunction(() => state.selected && state.selected.navTarget && state.routingGraphReady);
    const draws = await drawsOnceSettled(page, 3000);
    expectSmooth(draws, "to the stop");
    // A second move starts with a camera tween after an earlier one has landed.
    const moves = draws.filter((d, i) => d.moving && !(i && draws[i - 1].moving)).length;
    expect(moves, "one camera move").toBeLessThanOrEqual(1);
  });
}

test("a town frame found cut off after a late sheet or location change is eased back, not jumped to", async ({ page }) => {
  await openFacing(page, "/places/loughton/", { compass: false });
  await recordDraws(page);
  await page.evaluate(() => {
    // Twice as close about the middle of the map, so the town no longer fits it.
    const x = els.canvas.width / 2;
    const y = els.canvas.height / 4;
    state.viewport = { scale: state.viewport.scale * 2, tx: x - (x - state.viewport.tx) * 2, ty: y - (y - state.viewport.ty) * 2 };
    window.__draws = [];
    window.prepareCanvasForDraw();
    refitFramesIfOff();
  });
  const draws = await drawsOnceSettled(page);
  expect(zoomedBy(draws), "sanity: the town was fitted again").toBeGreaterThan(0.4);
  expectSmooth(draws, "town refit");
});

for (const { view, pitch, compass } of VIEWS) {
  test(`opening Settings straight after loading Search ${view} widens the map to its ring smoothly @desktop`, async ({ page }, testInfo) => {
    // The desktop's side panel and top-right nav take a different fit from the phone's sheet.
    if (testInfo.project.name === "desktop") await page.setViewportSize({ width: 1280, height: 800 });
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await skipOnboarding(page);
    if (compass) {
      await page.addInitScript((beta) => {
        localStorage.setItem("ff-3d-off-v1", "0");
        setInterval(() => window.dispatchEvent(Object.assign(new Event("deviceorientationabsolute"), { alpha: 230, beta, gamma: 0, absolute: true })), 60);
      }, pitch);
    } else {
      await page.addInitScript(() => localStorage.setItem("ff-3d-off-v1", "1"));
    }
    await mockCowApi(page);
    // Settings widens the ring to the nearest find only while nothing is within it: the trees, the nearest finds here, are
    // held back for the whole test, so they cannot arrive first on a slow runner and leave nothing to widen.
    await page.route("**/data/trees/**", () => {});
    await page.goto("/nearby/search");
    // No waiting for the screen to settle: the walking radius has not yet been widened to what Settings' slider allows.
    await page.waitForFunction(() => state.dataLoaded && state.searchScreenOpen && state.userLocation);
    await recordDraws(page);
    await go(page, "/settings");
    const draws = await drawsOnceSettled(page, 3000);
    // A tilted map mostly slides to the ring's framing; a flat one mostly zooms.
    const [first, last] = [draws[0], draws[draws.length - 1]];
    expect(zoomedBy(draws) > 0.1 || Math.hypot(last.x - first.x, last.y - first.y) > 100, "sanity: the map was framed on the ring").toBe(true);
    expectSmooth(draws, "Search to Settings");
  });
}

test("with reduced motion, turning the phone at a place in 2D fits it at once", async ({ page }) => {
  await openFacing(page, PLACE, { compass: false, motion: "reduce" });
  await recordDraws(page);
  await page.setViewportSize({ width: 780, height: 393 });
  const draws = await drawsOnceSettled(page);
  expect(zoomedBy(draws), "sanity: the place was fitted to the turned phone").toBeGreaterThan(0.1);
  expect(zoomSteps(draws), "the zoom changes in one step").toBeLessThanOrEqual(1);
});

test("turning the phone while a finger is on the map waits for it to lift before fitting", async ({ page }) => {
  await openFacing(page, PLACE, { compass: false });
  // Clear of the 3D view question at the top of the map.
  await page.mouse.move(200, 220);
  await page.mouse.down();
  expect(await page.evaluate(() => state.dragging), "sanity: the finger is on the map").toBe(true);
  const scale = () => page.evaluate(() => state.viewport.scale);
  const held = await scale();
  await recordDraws(page);
  await page.setViewportSize({ width: 780, height: 393 });
  const from = await page.evaluate(() => performance.now());
  await page.waitForFunction((until) => performance.now() > until, from + 1000);
  expect(await scale(), "the map holds under the finger").toBe(held);
  await page.mouse.up();
  await expect.poll(scale).not.toBe(held);
  expect(await page.evaluate(() => Boolean(state.selected && state.selected.item)), "the place stays open").toBe(true);
  expectSmooth(await drawsOnceSettled(page), "fitted once the finger lifted");
});

test("turning the phone while two fingers pinch the map waits for both to lift before fitting", async ({ page }) => {
  await openFacing(page, "/nearby", { compass: false });
  const touch = (type, pointerId, x) => page.evaluate((e) => {
    document.getElementById("mapCanvas").dispatchEvent(new PointerEvent(e.type, {
      pointerId: e.pointerId, pointerType: "touch", isPrimary: e.pointerId === 61, bubbles: true, cancelable: true, clientX: e.x, clientY: 220,
    }));
  }, { type, pointerId, x });
  const scale = () => page.evaluate(() => state.viewport.scale);
  await touch("pointerdown", 61, 120);
  await touch("pointerdown", 62, 270);
  expect(await page.evaluate(() => state.activePointers.size), "sanity: both fingers are on the map").toBe(2);
  const held = await scale();
  await recordDraws(page);
  await page.setViewportSize({ width: 780, height: 393 });
  const from = await page.evaluate(() => performance.now());
  await page.waitForFunction((until) => performance.now() > until, from + 1000);
  expect(await scale(), "the map holds under the fingers").toBe(held);
  await touch("pointerup", 62, 270);
  await touch("pointerup", 61, 120);
  await expect.poll(scale).not.toBe(held);
});

for (const { view, pitch } of COMPASS_VIEWS) {
  test(`choosing another walk stop after dragging the map ${view} turns back and follows in one smooth move`, async ({ page }) => {
    await openFacing(page, "/walks/golden-hill-trail", { pitch, laysFlat: true });
    await page.waitForFunction(() => Boolean(loadedWalkById("golden-hill-trail")));
    await page.evaluate(() => ensureRoutingGraph());
    await page.waitForFunction(() => state.routingGraphReady, null, { timeout: 30000 });
    await page.evaluate(() => setWalkView({ stopIndex: 0 }));
    await page.waitForFunction(() => state.selected && state.selected.navTarget);
    await settle(page);
    const map = await page.locator("#mapCanvas").boundingBox();
    // The finger lands on the map above the sheet, which at a stop can leave only a strip.
    const sheet = await page.locator("#inspector").boundingBox();
    const y = Math.min(map.y + map.height * 0.3, sheet.width > map.width / 2 ? sheet.y / 2 : map.height);
    await dragMapFrom(page, { x: map.x + map.width / 2, y: y }, { x: map.x + map.width / 2 + 90, y: y + 60 }, { steps: 6 });
    await page.mouse.move(map.x + map.width / 2 + 90, y + 60);
    await page.waitForFunction(() => state.freePan);
    await settle(page);
    await recordDraws(page);
    await page.evaluate(() => setWalkView({ stopIndex: 1 }));
    const draws = await drawsOnceSettled(page, 3000);
    expect(await page.evaluate(() => state.freePan), "the map follows again").toBe(false);
    expectSmooth(draws, "to the next stop");
    const moves = draws.filter((d, i) => d.moving && !(i && draws[i - 1].moving)).length;
    expect(moves, "one camera move").toBeLessThanOrEqual(1);
  });
}

// Two fingers that only rest on an open place leave the map following, so a pinch waits for them to move before it takes
// the camera. The distance they cross to get there is not zoomed in one go once it does.
for (const input of ["two fingers", "a Safari trackpad pinch"]) {
  test(`pinching an open place apart with ${input} zooms from where it starts, with no jump`, async ({ page }) => {
    await openFacing(page, PLACE);
    const scales = await page.evaluate((kind) => {
      els.canvas.setPointerCapture = () => {};
      els.canvas.releasePointerCapture = () => {};
      const rect = els.canvas.getBoundingClientRect();
      const x = rect.left + rect.width / 2;
      const y = rect.top + rect.height * 0.3;
      const seen = [state.viewport.scale];
      if (kind === "two fingers") {
        const send = (type, id, clientX) => els.canvas.dispatchEvent(new PointerEvent(type, {
          pointerId: id, pointerType: "touch", clientX, clientY: y, bubbles: true, cancelable: true,
        }));
        send("pointerdown", 6001, x - 75);
        send("pointerdown", 6002, x + 75);
        for (let i = 1; i <= 20; i += 1) {
          send("pointermove", 6001, x - 75 - i);
          send("pointermove", 6002, x + 75 + i);
          seen.push(state.viewport.scale);
        }
        send("pointerup", 6001, x - 95);
        send("pointerup", 6002, x + 95);
      } else {
        const send = (type, scale) => els.canvas.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), { scale, clientX: x, clientY: y }));
        send("gesturestart", 1);
        for (let i = 1; i <= 20; i += 1) {
          send("gesturechange", 1 + i / 100);
          seen.push(state.viewport.scale);
        }
        send("gestureend", 1.2);
      }
      return seen;
    }, input);
    const steps = scales.slice(1).map((scale, i) => Math.abs(Math.log(scale / scales[i])));
    expect(Math.log(scales[scales.length - 1] / scales[0]), "the pinch zoomed the map").toBeGreaterThan(0.08);
    expect(Math.max(...steps), "no one step jumps").toBeLessThan(0.03);
  });
}

test("three fingers resting on an open place leave it following when one of the first two lifts", async ({ page }) => {
  await openFacing(page, PLACE);
  const seen = await page.evaluate(() => {
    els.canvas.setPointerCapture = () => {};
    els.canvas.releasePointerCapture = () => {};
    const rect = els.canvas.getBoundingClientRect();
    const send = (type, id, dx) => els.canvas.dispatchEvent(new PointerEvent(type, {
      pointerId: id, pointerType: "touch", clientX: rect.left + rect.width / 2 + dx, clientY: rect.top + rect.height * 0.3,
      bubbles: true, cancelable: true,
    }));
    const before = state.viewport.scale;
    send("pointerdown", 6101, -20);
    send("pointerdown", 6102, 20);
    send("pointerdown", 6103, 140);
    send("pointerup", 6101, -20);
    // The jitter of a resting hand.
    send("pointermove", 6102, 21);
    send("pointermove", 6103, 141);
    const resting = { freePan: state.freePan, zoomed: state.viewport.scale / before };
    send("pointermove", 6103, 200);
    const pinched = { freePan: state.freePan, zoomed: state.viewport.scale / before };
    // Another finger down and one of the pair up, mid-pinch: the zoom carries on from where it is.
    send("pointerdown", 6104, -100);
    send("pointerup", 6102, 21);
    send("pointermove", 6104, -101);
    const swapped = state.viewport.scale / before;
    send("pointerup", 6103, 200);
    send("pointerup", 6104, -101);
    return { resting, pinched, swapped };
  });
  expect(seen.resting.freePan, "resting fingers do not stop the map following").toBe(false);
  expect(seen.resting.zoomed).toBeCloseTo(1, 5);
  expect(seen.pinched.freePan, "the two still down can pinch").toBe(true);
  expect(seen.pinched.zoomed).toBeGreaterThan(1.1);
  expect(Math.abs(Math.log(seen.swapped / seen.pinched.zoomed)), "swapping a finger does not jump the zoom").toBeLessThan(0.03);
});
