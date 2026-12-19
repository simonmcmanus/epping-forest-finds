/**
 * At a town zoom (the 5 minute walking radius) the roads and land stay drawn through a place opening and Back; they only
 * drop when the map is zoomed out past the detail threshold. js/renderer.js overviewDetailTarget.
 */
const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle } = require("./helpers");

test.use({ viewport: { width: 390, height: 844 }, geolocation: { latitude: 51.665, longitude: 0.045, accuracy: 10 }, permissions: ["geolocation"] });

test.describe("Map detail through camera moves", () => {
  test("the roads stay drawn while a place opens and Back at the 5 minute radius, and drop when zoomed far out", async ({ page }) => {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await skipOnboarding(page);
    await mockCowApi(page);
    await gotoAndWaitForMap(page, "/nearby");
    await page.waitForFunction(() => state.userLocation && !state.userLocation.isDefault && state.roads.length > 0);
    await page.evaluate(() => {
      state.walkingDistanceMinutes = 5;
      if (typeof refitNearby === "function") refitNearby();
    });
    await page.waitForFunction(() => _overviewDetail && _overviewDetail.value === 1 && metresPerPixelAt(state.viewport.scale) < DETAIL_HIDE_METRES_PER_PX, null, { timeout: 15_000 });
    await page.evaluate(() => {
      window.__minDetail = 1;
      window.__minExtra = 1;
      const sample = () => {
        window.__minDetail = Math.min(window.__minDetail, _overviewDetail.value);
        window.__minExtra = Math.min(window.__minExtra, _lodExtraMix);
        requestAnimationFrame(sample);
      };
      sample();
    });
    await page.locator("#inspectorBody .nearest-item").first().click();
    await page.waitForFunction(() => !!state.selected);
    await waitForUiToSettle(page);
    await page.goBack();
    await page.waitForFunction(() => !state.selected);
    await waitForUiToSettle(page);
    expect(await page.evaluate(() => window.__minDetail), "detail never dipped while opening a place and Back").toBe(1);
    expect(await page.evaluate(() => window.__minExtra), "minor roads, paths and buildings never faded while opening a place and Back").toBe(1);

    // Zooming out far still removes the detail.
    await page.evaluate(() => {
      state.viewport.scale = state.viewport.scale * (metresPerPixelAt(state.viewport.scale) / 60);
      requestDraw();
    });
    await page.waitForFunction(() => _overviewDetail.value === 0, null, { timeout: 5_000 });
  });
});
