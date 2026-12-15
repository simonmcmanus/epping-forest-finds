// @ts-check
// In heading-up or tilted view a GPS fix moves the You marker by a glide. When the glide ends the camera has
// to be on the final position, so the marker sits at its anchor and is not left behind.
const { test, expect } = require("@playwright/test");
const { setup, waitForUiToSettle } = require("./helpers");

const FOREST_LOCATION = { latitude: 51.6538, longitude: 0.0400, accuracy: 10 };

test.use({ geolocation: FOREST_LOCATION, permissions: ["geolocation"] });
test.beforeEach(async ({ page }) => { await page.emulateMedia({ reducedMotion: "no-preference" }); });

async function liveCompass(page, { tilt }) {
  await page.evaluate((beta) => {
    state.compassHeadingTarget = 40;
    state.compassHeading = 40;
    state.renderedNavigationHeading = 40;
    if (beta) {
      state.map3dEnabled = true;
      state.tiltBetaTarget = beta;
      state.tiltBetaSmoothed = beta;
    }
    // The compass is live but quiet: fresh, and the heading does not change.
    window.__keepCompassFresh = setInterval(() => { state.compassLastEventAt = performance.now(); }, 50);
    state.compassLastEventAt = performance.now();
  }, tilt);
  await waitForUiToSettle(page);
  // The framing this view has on its own once the compass is live.
  await page.evaluate(() => { alignHeadingUpNavigationViewport({ force: true, animate: false }); requestDraw(); });
}

/** The camera has stopped: nothing is tweening and the viewport has held for a run of frames. */
async function waitForCameraStill(page) {
  await page.waitForFunction(() => {
    const v = state.viewport;
    const key = `${v.scale.toFixed(5)}|${v.tx.toFixed(1)}|${v.ty.toFixed(1)}`;
    if (window.__stillKey === key && state.viewportAnimationTo == null && state.locationGlide == null) window.__stillRuns = (window.__stillRuns || 0) + 1;
    else { window.__stillKey = key; window.__stillRuns = 0; }
    return window.__stillRuns >= 30;
  }, null, { polling: "raf", timeout: 15000 });
}

const marker = (page) => page.evaluate(() => {
  const p = rawWorldToScreen(state.userLocation.point);
  return { x: p.x, y: p.y, lat: state.userLocation.latitude };
});

for (const mode of [{ name: "heading-up", tilt: 0 }, { name: "3D", tilt: 60 }]) {
  test(`${mode.name}: after a 12 m GPS fix the You marker is back on its anchor once the glide ends`, async ({ page, context }) => {
    await setup(page, "/nearby");
    await liveCompass(page, { tilt: mode.tilt });
    expect(await page.evaluate(() => headingUpActive() || tiltActive()), "heading-up or tilted view").toBe(true);
    await waitForCameraStill(page);
    const anchor = await marker(page);
    await context.setGeolocation({ latitude: FOREST_LOCATION.latitude + 0.000108, longitude: FOREST_LOCATION.longitude, accuracy: 10 });
    await page.waitForFunction((lat) => state.userLocation.latitude !== lat, anchor.lat, { polling: "raf" });
    await page.waitForFunction(() => state.locationGlide == null, null, { polling: "raf" });
    await waitForCameraStill(page);
    const after = await marker(page);
    expect(after.lat, "the marker moved north").toBeGreaterThan(anchor.lat);
    expect(Math.abs(after.x - anchor.x), "marker x on its anchor").toBeLessThan(1);
    expect(Math.abs(after.y - anchor.y), "marker y on its anchor").toBeLessThan(1);
  });
}

test("heading-up: a GPS glide that lands during a camera tween still ends with the You marker on its anchor", async ({ page, context }) => {
  await setup(page, "/nearby");
  await liveCompass(page, { tilt: 0 });
  await waitForCameraStill(page);
  const anchor = await marker(page);
  // The page's clock is handed over and stepped one 60 Hz frame at a time, so a loaded runner cannot stretch the glide
  // past the tween (or the tween past the glide): the ordering below is the app's own, not how fast this machine ran.
  await page.clock.install();
  await page.clock.pauseAt(new Date(Date.now() + 1000));
  // The compass keep-alive was timed on the real clock: run it on the page's own.
  await page.evaluate(() => {
    clearInterval(window.__keepCompassFresh);
    window.__keepCompassFresh = setInterval(() => { state.compassLastEventAt = performance.now(); }, 50);
    state.compassLastEventAt = performance.now();
  });
  const step = async (until, what) => {
    // Ten frames between looks keeps the round trips few; the glide (seconds) and the tween (8 s) are far longer than that.
    for (let looks = 0; !(await page.evaluate(until)); looks += 1) {
      expect(looks, what).toBeLessThan(400);
      for (let frame = 0; frame < 10; frame += 1) await page.clock.runFor(16);
    }
  };
  await context.setGeolocation({ latitude: FOREST_LOCATION.latitude + 0.000108, longitude: FOREST_LOCATION.longitude, accuracy: 10 });
  // The fix reaches the page in real time; frames are stepped until it has been handled and its glide is under way.
  await step(() => state.locationGlide != null, "the fix arrived and began a glide");
  // Now a camera tween (a recentre or selection move) starts and outlasts the glide, so the glide lands inside it
  // with no refit queued for the fix.
  await page.evaluate(() => {
    const v = state.viewport;
    moveCamera({ scale: v.scale * 1.03, tx: v.tx, ty: v.ty }, 8000);
  });
  expect(await page.evaluate(() => state.locationGlide != null), "glide still under way when the tween starts").toBe(true);
  await step(() => state.locationGlide == null, "the glide landed");
  expect(await page.evaluate(() => state.viewportAnimationTo != null), "the glide landed inside the tween").toBe(true);
  await step(() => state.viewportAnimationFrame == null && state.viewportAnimationTo == null, "the tween landed");
  // Let the camera settle: a run of frames with nothing moving.
  for (let frames = 0; frames < 60; frames += 1) await page.clock.runFor(16);
  expect(await page.evaluate(() => state.viewportAnimationTo == null && state.locationGlide == null), "camera still").toBe(true);
  const after = await marker(page);
  expect(after.lat, "the marker moved north").toBeGreaterThan(anchor.lat);
  expect(Math.abs(after.x - anchor.x), "marker x on its anchor").toBeLessThan(1);
  expect(Math.abs(after.y - anchor.y), "marker y on its anchor").toBeLessThan(1);
});
