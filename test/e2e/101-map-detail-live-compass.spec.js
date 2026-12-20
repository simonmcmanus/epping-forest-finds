/**
 * The graded map detail (land, roads, paths, buildings) comes back after it has dropped, even while a phone compass keeps
 * turning the map. It waits for a still camera, but only a bounded time. js/renderer.js detailRevealReady.
 */
const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap } = require("./helpers");

test.use({ viewport: { width: 390, height: 844 }, geolocation: { latitude: 51.665, longitude: 0.045, accuracy: 10 }, permissions: ["geolocation"] });

test.describe("Map detail with a live compass", () => {
  test("the detail returns while the compass keeps changing the heading", async ({ page }) => {
    // A phone is several times slower than the test machine; at full speed the camera can look still between two frames.
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    // The reveal wait is skipped for reduced motion, which the suite sets by default.
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await skipOnboarding(page);
    await mockCowApi(page);
    await gotoAndWaitForMap(page, "/nearby");
    await page.waitForFunction(() => state.userLocation && !state.userLocation.isDefault && state.roads.length > 0);
    await page.evaluate(() => {
      state.compassHeading = 90;
      state.compassHeadingTarget = 90;
      // No event time: one arms the stalled-compass watchdog, which would clear this driven heading.
      alignHeadingUpNavigationViewport({ force: true });
      requestDraw();
      startCompassSmoothing();
      // A phone reports its heading about every frame, never the same twice: the reader is turning, or the sensor is noisy.
      let tick = 0;
      window.__compassJitter = setInterval(() => {
        tick += 1;
        state.compassHeadingTarget = 90 + 8 * Math.sin(tick / 6);
        startCompassSmoothing();
      }, 16);
    });
    await page.waitForFunction(() => nearbyHeadingUpActive() && _overviewDetail && _overviewDetail.value === 1 && flatProjectionFrame().rotating, null, { timeout: 15_000 });
    // The map eases from north-up (rotation 0) into the heading, so it only reads as turning once that ease has begun.
    expect(await page.evaluate(() => flatProjectionFrame().rotating), "the map is turning with the compass").toBe(true);
    await page.evaluate(() => { _overviewDetail.value = 0; requestDraw(); });
    await page.waitForFunction(() => _overviewDetail.value === 1, null, { timeout: 5_000 });
    await page.evaluate(() => clearInterval(window.__compassJitter));
  });
});
