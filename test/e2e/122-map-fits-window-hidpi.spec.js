/**
 * On a large high-density screen the map is drawn at a capped resolution. It must still cover exactly the window: a
 * canvas taller than the window frames the chosen place in the part nobody can see.
 */

const { test, expect } = require("@playwright/test");
const { FIXTURE_TREE, skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle, settleCamera } = require("./helpers");

test.use({
  viewport: { width: 2560, height: 1080 },
  deviceScaleFactor: 2,
  // Due north of the tree and well away from it, so the two are framed top and bottom.
  geolocation: { latitude: 51.668, longitude: 0.0237, accuracy: 10 },
  permissions: ["geolocation"],
});

test("a chosen place is framed inside the window on a large high-density screen", async ({ page }) => {
  await skipOnboarding(page);
  await mockCowApi(page);
  await gotoAndWaitForMap(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
  await page.waitForFunction(() => state.userLocation);
  await waitForUiToSettle(page);
  await settleCamera(page);

  for (const selector of ["#mapCanvas", "#overlayCanvas"]) {
    const box = await page.locator(selector).boundingBox();
    expect(Math.abs(box.width - 2560), `${selector} width ${box.width}`).toBeLessThanOrEqual(2);
    expect(Math.abs(box.height - 1080), `${selector} height ${box.height}`).toBeLessThanOrEqual(2);
  }

  const pin = await page.evaluate(() => {
    const box = els.canvas.getBoundingClientRect();
    const at = worldToScreen(state.selected.item.point);
    return { x: box.left + at.x / pixelRatio(), y: box.top + at.y / pixelRatio() };
  });
  expect(pin.x).toBeGreaterThan(0);
  expect(pin.x).toBeLessThan(2560);
  expect(pin.y).toBeGreaterThan(0);
  expect(pin.y, "the chosen place is not below the bottom of the window").toBeLessThan(1080);
});
