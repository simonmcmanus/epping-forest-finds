// @ts-check
// Opening a town, the all-places map or a walk with a live compass: those screens are north-up and flat, so the map turns
// (and, in 3D, lays down) from the way it faced as part of the camera move, never in one frame. Back is one move too.
const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle, dragMapFrom } = require("./helpers");

test.use({ geolocation: { latitude: 51.6606, longitude: 0.0498, accuracy: 6 }, permissions: ["geolocation"] });

const HEADING = 130;

/** Opens `path` with a phone facing HEADING and held at `pitch` degrees, and waits for the map to be drawn that way. */
async function openFacing(page, path, { pitch = 0, motion = "no-preference" } = {}) {
  await page.emulateMedia({ reducedMotion: /** @type {any} */ (motion) });
  await skipOnboarding(page);
  // A geometry comparison of the previous tilted camera explicitly chooses Always.
  await page.addInitScript(() => { if (localStorage.getItem("ff-3d-off-v1") === null) localStorage.setItem("ff-3d-off-v1", "0"); });
  await page.addInitScript(({ alpha, beta }) => {
    if (window.top !== window) return;
    window.__alpha = alpha;
    setInterval(() => {
      window.dispatchEvent(Object.assign(new Event("deviceorientationabsolute"), { alpha: window.__alpha, beta, gamma: 0, absolute: true }));
    }, 60);
  }, { alpha: 360 - HEADING, beta: pitch });
  await mockCowApi(page);
  await gotoAndWaitForMap(page, path);
  await expect.poll(() => page.evaluate(() => Math.round(state.renderedNavigationHeading)), { timeout: 20000, message: "the map faces the way the phone does" }).toBe(HEADING);
  if (pitch) await expect.poll(() => page.evaluate(() => tiltRotateXDeg()), { timeout: 20000, message: "the map is tilted" }).toBeGreaterThan(40);
  // A walking route can arrive seconds after its place opens and reframes it: wait for it, and run the compass follow that
  // eases to its fit, so that zoom is over before the test starts and is never recorded as part of a later move.
  if (await page.evaluate(() => Boolean(selectedCompassTarget()))) {
    await page.waitForFunction(() => state.routingGraphReady, null, { timeout: 20000 });
    await page.evaluate(() => { alignHeadingUpNavigationViewport({ follow: true }); });
  }
  await page.waitForFunction(() => !state.viewportAnimationTo && !state.headingUpEntryAnim && !state.headingUpScaleEasing);
  await waitForUiToSettle(page);
}

/** Every frame from now on is 32 ms after the last, whatever the machine is doing, so a turn is judged by its steps and not by
 * how late a loaded machine drew them. Animation frames are told the same time as performance.now(). */
const useFrameClock = (page) => page.evaluate(() => {
  if (window.__frameClock) return;
  window.__frameClock = true;
  let now = performance.now();
  const nextFrame = window.requestAnimationFrame.bind(window);
  performance.now = () => now;
  const tick = () => { now += 32; nextFrame(tick); };
  nextFrame(tick);
  window.requestAnimationFrame = (callback) => nextFrame(() => callback(now));
});

/** Records what every draw shows from now on: how far the map is turned, its pitch, its zoom and the You marker. */
async function recordDraws(page) {
  await useFrameClock(page);
  await page.evaluate(() => {
    const original = window.__prepareCanvas || window.prepareCanvasForDraw;
    window.__prepareCanvas = original;
    const show = () => {
      const you = worldToScreen(state.userLocation.point);
      window.__draws.push({
        t: performance.now(), turned: Math.abs(navigationMapRotationDegrees()),
        pitch: tiltRotateXDeg(), scale: state.viewport.scale, x: you.x, y: you.y, moving: state.viewportAnimationTo != null,
      });
    };
    window.__draws = [];
    show();
    window.prepareCanvasForDraw = function (...args) { original.apply(this, args); show(); };
  });
}

async function drawsOnceLanded(page) {
  await page.waitForFunction(() => window.__draws.some((d) => d.moving) && !state.viewportAnimationTo
    && !state.headingUpEntryAnim && !(navigationAnchorActive() && state.headingUpScaleEasing) && Math.abs(tiltBetaTargetNow() - state.tiltBetaSmoothed) < 0.5, null, { timeout: 20000 });
  await waitForUiToSettle(page);
  return page.evaluate(() => window.__draws);
}

// Judged against the time between two draws on the frame clock: one frame unless nothing asked for a draw.
function expectEasedTurn(draws, label) {
  // The ease starts on the first draw after the tap, so that one still shows the map as it was, however late it is.
  expect(Math.abs(draws[1].turned - draws[0].turned), `${label}: the first draw after the tap has not turned yet`).toBeLessThan(5);
  expect(Math.abs(draws[1].pitch - draws[0].pitch), `${label}: nor has it laid down`).toBeLessThan(10);
  for (let i = 2; i < draws.length; i += 1) {
    const ms = draws[i].t - draws[i - 1].t;
    // The fastest eased turn: HEADING degrees in the shortest turn's 650 ms, peaking at 1.875 times its average.
    expect(Math.abs(draws[i].turned - draws[i - 1].turned), `${label}: turned in ${Math.round(ms)} ms at draw ${i}`).toBeLessThan(3 + 0.4 * ms);
    expect(Math.abs(draws[i].pitch - draws[i - 1].pitch), `${label}: pitched in ${Math.round(ms)} ms at draw ${i}`).toBeLessThan(5 + 0.4 * ms);
  }
  expect(draws.filter((d) => d.turned > 10 && d.turned < HEADING - 10).length, `${label}: angles between are drawn`).toBeGreaterThan(1);
  expect(draws[draws.length - 1].turned, `${label}: ends north-up`).toBe(0);
  expect(draws[draws.length - 1].pitch, `${label}: ends flat`).toBe(0);
}

const loughtonLink = (page) => page.locator("#inspector a[href='/places/loughton/']").first();

for (const pitch of [0, 62]) {
  const view = pitch ? "in 3D" : "on a flat map";
  test(`tapping Loughton from an open place ${view} turns the map to north-up smoothly, and Back is one move`, async ({ page }) => {
    await openFacing(page, "/find/lidl/", { pitch });
    await recordDraws(page);
    await loughtonLink(page).evaluate((link) => /** @type {HTMLElement} */ (link).click());
    expectEasedTurn(await drawsOnceLanded(page), "to Loughton");

    await recordDraws(page);
    await page.goBack();
    await page.waitForFunction(() => state.selected && state.selected.item);
    const back = await drawsOnceLanded(page);
    const landed = back[back.length - 1];
    expect(Math.abs(landed.turned - HEADING), "the map faces the phone's way again").toBeLessThan(2);
    const tweenEnd = back.findLastIndex((d) => d.moving);
    expect(Math.abs(Math.log(back[tweenEnd].scale / landed.scale)), "the zoom lands once, with no second zoom after the move").toBeLessThan(0.15);
    for (let i = 1; i < back.length; i += 1) {
      const ms = back[i].t - back[i - 1].t;
      expect(Math.hypot(back[i].x - back[i - 1].x, back[i].y - back[i - 1].y), `the You marker never jumps (draw ${i}, ${Math.round(ms)} ms)`).toBeLessThan(15 + 1.2 * ms);
    }
  });
}

test("opening the all-places map from Nearby in 3D turns the map to north-up smoothly", async ({ page }) => {
  await openFacing(page, "/nearby", { pitch: 62 });
  await page.waitForFunction(() => loadedTowns());
  await recordDraws(page);
  await page.evaluate(() => openTownPicker(null));
  expectEasedTurn(await drawsOnceLanded(page), "to the all-places map");
});

test("opening the all-places map from a map panned by hand turns it from the way it is drawn, not from where the phone now points", async ({ page }) => {
  await openFacing(page, "/nearby");
  await page.waitForFunction(() => loadedTowns());
  const box = await page.locator("#mapCanvas").boundingBox();
  await dragMapFrom(page, { x: box.x + 200, y: box.y + 100 }, { x: box.x + 240, y: box.y + 160 }, { steps: 4 });
  await page.mouse.move(box.x + 240, box.y + 160);
  await page.waitForFunction(() => state.freePan);
  // The reader turns while they look around: a panned map stays as it is.
  await page.evaluate(() => { window.__alpha = 360 - 220; });
  await page.waitForFunction(() => Math.abs(shortestCompassDelta(state.compassHeading, 220)) < 1);
  expect(await page.evaluate(() => Math.round(Math.abs(navigationMapRotationDegrees()))), "sanity: drawn as it was").toBe(HEADING);
  await recordDraws(page);
  await page.evaluate(() => openTownPicker(null));
  expectEasedTurn(await drawsOnceLanded(page), "to the all-places map");
});

test("with reduced motion tapping Loughton shows the map north-up and flat with no spin", async ({ page }) => {
  await openFacing(page, "/find/lidl/", { pitch: 62, motion: "reduce" });
  await recordDraws(page);
  await loughtonLink(page).evaluate((link) => /** @type {HTMLElement} */ (link).click());
  await page.waitForFunction(() => window.location.pathname === "/places/loughton/" && window.__draws.length > 1);
  await waitForUiToSettle(page);
  const draws = await page.evaluate(() => window.__draws);
  expect(draws.filter((d) => d.turned > 2 && d.turned < HEADING - 2), "no angle between is drawn").toEqual([]);
  expect(draws[draws.length - 1].turned).toBe(0);
  expect(draws[draws.length - 1].pitch).toBe(0);
});
