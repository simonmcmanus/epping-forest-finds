/**
 * The forest-wide screens (the Places map and the Walks page) never zoom out past the point where the drawn forest
 * fills the visible map: no wide margin of empty canvas around a small island of forest.
 */

const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle, settleCamera } = require("./helpers");

async function open(page, urlPath) {
  await skipOnboarding(page);
  await mockCowApi(page);
  await page.addInitScript(() => localStorage.setItem("ff-features-v1", JSON.stringify({ community: true })));
  await page.route("**/api/features**", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ community: true }) }));
  await gotoAndWaitForMap(page, urlPath);
  await page.waitForFunction(() => loadedTowns() && loadedWalks());
  await waitForUiToSettle(page);
  await settleCamera(page);
}

/** How much of the visible map (the canvas the sheet leaves) the drawn forest spans on its better-covered axis, 0..1+. */
function forestCoverage(page) {
  return page.evaluate(() => {
    const rect = bestVisibleCanvasRect();
    const a = worldToScreen({ x: state.bounds.minX, y: state.bounds.minY });
    const b = worldToScreen({ x: state.bounds.maxX, y: state.bounds.maxY });
    return Math.max(Math.abs(b.x - a.x) / rect.width, Math.abs(b.y - a.y) / rect.height);
  });
}

test.describe("forest-wide screens fill the map", () => {
  for (const urlPath of ["/walks", "/places"]) {
    test(`${urlPath} is not zoomed out past the forest filling the map`, async ({ page }) => {
      await open(page, urlPath);
      expect(await forestCoverage(page)).toBeGreaterThanOrEqual(0.8);
      // ...and not zoomed in past it either (the drawn forest, plus the pan margin, stays within reach of the map).
      expect(await forestCoverage(page)).toBeLessThanOrEqual(1.3);
    });
  }
});
