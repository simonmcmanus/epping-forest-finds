// @ts-check
const { test, expect } = require("@playwright/test");
const { setup, FIXTURE_TREE } = require("./helpers");

const FOREST_LOCATION = { latitude: 51.6650, longitude: 0.0450, accuracy: 10 };

// The walking route follows paths and roads only once the regional routing graph is built. On a tilted,
// heading-up map each yield of that build waits behind a full 3D frame, so building it only after a place is
// picked made the route arrive seconds late. The app builds it when idle after boot instead.
test.describe("Walking route is ready when a place is picked", () => {
  test.use({ geolocation: FOREST_LOCATION, permissions: ["geolocation"] });

  test("on a tilted heading-up map, picking a place shows the walking route promptly after boot", async ({ page }) => {
    await setup(page, "/nearby");
    await page.evaluate(async () => {
      state.compassHeadingTarget = 0;
      state.compassHeading = 0;
      state.renderedNavigationHeading = 0;
      state.compassLastEventAt = performance.now();
      state.tiltBetaTarget = 60;
      state.tiltBetaSmoothed = 60;
      alignHeadingUpNavigationViewport();
      draw();
    });
    expect(await page.evaluate(() => state.selected)).toBeFalsy();

    // Nothing has been picked, yet the app builds the graph in the background once idle.
    await page.waitForFunction(() => state.routingGraphReady === true, null, { timeout: 15_000 });

    await page.evaluate((key) => { location.hash = `#tree=${key}`; }, FIXTURE_TREE.hashKey);
    await expect(page.locator("#inspectorTitle")).toContainText(FIXTURE_TREE.commonName);
    await page.waitForFunction(
      () => Boolean(state.selectedRouteCache && state.selectedRouteCache.tail && state.selectedRouteCache.tail.length > 10),
      null,
      { timeout: 1500 }
    );
  });
});
