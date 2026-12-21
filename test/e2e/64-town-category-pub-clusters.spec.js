// @ts-check
// A town category page frames the places it lists, and a compact patch of them is spread over several clusters: the
// phone view of "Pubs in Loughton" was one "10" cluster for the whole town.
const { test, expect } = require("@playwright/test");
const { useSourcePlaces, skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle, settleMapIconsAndDraw } = require("./helpers");

test.use({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
test.beforeEach(async ({ page }) => { await useSourcePlaces(page); });

test.describe("Pubs in Loughton on a phone", () => {
  // The phone project only: a desktop window is not 390px wide, so the patch is not the same size on screen there.
  test("the pubs are not one cluster for the whole town: several markers, none stacked", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "mobile", "phone viewport only");
    await skipOnboarding(page);
    await mockCowApi(page);
    await page.context().grantPermissions(["geolocation"]);
    await page.context().setGeolocation({ latitude: 51.6482, longitude: 0.0556 });
    await gotoAndWaitForMap(page, "/places/loughton/pubs/");
    await page.waitForFunction(() => document.querySelector(".inspector-title-section .town-crumb"));
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    const measure = () => page.evaluate(() => {
      const markers = buildActiveMapMarkers(worldToScreen);
      return { markers: markers.length, places: markers.reduce((n, m) => n + m.items.length, 0), largest: Math.max(...markers.map((m) => m.items.length)) };
    });
    // (The camera's last settle can land a moment after the page reports ready.)
    await expect.poll(async () => (await measure()).markers, { message: "the pubs show how they are spread, not one cluster", timeout: 8000 }).toBeGreaterThanOrEqual(3);
    const layout = await measure();
    expect(layout.places, "every pub is on the map").toBeGreaterThanOrEqual(8);
    expect(layout.largest, "no single cluster holds all of them").toBeLessThan(layout.places);
  });
});
