// @ts-check
// Opening Search makes the panel taller. The map follows, so the reader's own location (and a place
// they had open) is never left underneath it.
const { test, expect } = require("@playwright/test");
const { setup, waitForUiToSettle } = require("./helpers");

test.use({
  geolocation: { latitude: 51.665, longitude: 0.045, accuracy: 10 },
  permissions: ["geolocation"],
  viewport: { width: 390, height: 844 },
});

/** Whether a world point sits inside the map area the open panel leaves clear. */
const insideVisibleMap = (page, which) => page.evaluate((kind) => {
  const rect = bestVisibleCanvasRect();
  const point = worldToScreen(kind === "user" ? state.userLocation.point : selectedCompassTarget().point);
  return {
    inside: point.x >= rect.x && point.x <= rect.x + rect.width && point.y >= rect.y && point.y <= rect.y + rect.height,
    pointY: Math.round(point.y), rectBottom: Math.round(rect.y + rect.height),
  };
}, which);

/** Drags the sheet's handle down, as a reader does to see more of the map. */
async function pullPanelDown(page) {
  const handle = await page.locator("#inspectorDragHandle").boundingBox();
  if (!handle) throw new Error("drag handle is not on screen");
  const x = handle.x + handle.width / 2;
  const y = handle.y + handle.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + 200, { steps: 8 });
  await page.mouse.move(x, y + 600, { steps: 8 });
  await page.mouse.up();
  await waitForUiToSettle(page);
}

test.describe("Opening Search keeps the map in view above the panel", () => {
  test.beforeEach(async ({ page }) => {
    await setup(page, "/nearby");
    await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
    await waitForUiToSettle(page);
  });

  test("the user's location stays above the Search panel", async ({ page }) => {
    await page.click("#searchToggle");
    await expect(page.locator("#mapSearchInput")).toBeVisible();
    await waitForUiToSettle(page);
    await page.waitForTimeout(1200);
    const result = await insideVisibleMap(page, "user");
    expect(result.inside, `user marker at y=${result.pointY}, visible map ends at y=${result.rectBottom}`).toBe(true);
  });

  test("a place that was open stays above the Search panel", async ({ page }) => {
    await page.locator("#inspectorBody .nearest-item").first().click();
    await waitForUiToSettle(page);
    await page.waitForTimeout(1200);
    await page.click("#searchToggle");
    await expect(page.locator("#mapSearchInput")).toBeVisible();
    await waitForUiToSettle(page);
    await page.waitForTimeout(1200);
    const result = await insideVisibleMap(page, "user");
    expect(result.inside, `user marker at y=${result.pointY}, visible map ends at y=${result.rectBottom}`).toBe(true);
  });

  for (const heading of [null, 40]) {
    test(`the user's location stays above Search after the panel was pulled down${heading == null ? "" : " with the compass on"}`, async ({ page }) => {
      if (heading != null) {
        await page.evaluate((deg) => { state.compassHeading = deg; requestDraw(); }, heading);
        await page.waitForTimeout(800);
      }
      await pullPanelDown(page);
      await page.click("#searchToggle");
      await expect(page.locator("#mapSearchInput")).toBeVisible();
      await waitForUiToSettle(page);
      await page.waitForTimeout(1200);
      const result = await insideVisibleMap(page, "user");
      expect(result.inside, `user marker at y=${result.pointY}, visible map ends at y=${result.rectBottom}`).toBe(true);
    });
  }
});
