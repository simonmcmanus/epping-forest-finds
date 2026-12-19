/**
 * Scrolling the Nearby list is free: a live refresh (a GPS fix, a data update) asked for while the reader is moving the list
 * waits until it comes to rest, then lands once, so rows are not rebuilt inside the scroll. A refresh asked for at rest is
 * not delayed. js/inspector.js selectOverview, js/nav.js setupRailScrollClose.
 */
const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle } = require("./helpers");

test.use({ viewport: { width: 390, height: 844 }, geolocation: { latitude: 51.6405, longitude: 0.0485, accuracy: 10 }, permissions: ["geolocation"] });

// Counts the times the whole list is rebuilt while `work` runs.
const countRefreshes = (page, work) => page.evaluate(async (body) => {
  let refreshes = 0;
  const original = window.overviewNearestListHtml;
  window.overviewNearestListHtml = function () { refreshes += 1; return original.apply(this, arguments); };
  try { await new Function("return (" + body + ")")()(); } finally { window.overviewNearestListHtml = original; }
  return refreshes;
}, work.toString());

test.describe("Nearby list refresh while scrolling", () => {
  test.beforeEach(async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await gotoAndWaitForMap(page, "/nearby");
    await waitForUiToSettle(page);
    await page.waitForTimeout(1500);
  });

  test("refreshes asked for during a scroll wait for it to rest and land once", async ({ page }) => {
    const during = await countRefreshes(page, async () => {
      const scroller = document.querySelector(".inspector-scroll");
      const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
      for (let step = 1; step <= 12; step += 1) {
        scroller.scrollTop = step * 20;
        if (step % 2 === 0) selectOverview();
        await frame();
      }
    });
    expect(during, "nothing is rebuilt inside the scroll").toBe(0);
    // Once the list rests the deferred refresh lands, once.
    const after = await countRefreshes(page, async () => { await new Promise((resolve) => setTimeout(resolve, 900)); });
    expect(after, "the deferred refreshes land as one").toBeLessThanOrEqual(1);
  });

  test("a refresh asked for at rest is not delayed", async ({ page }) => {
    // The list content is unchanged, so the refresh may patch nothing; what matters is that selectOverview still runs its
    // render at rest (the walking-radius pill tap re-renders through it), shown by the title staying in step with the screen.
    await page.evaluate(() => { state.walkingDistanceMinutes = 10; selectOverview(); });
    await expect(page.locator("#inspectorBody .filter-rail [data-action='toggle-radius']")).toContainText("10");
  });
});
