/**
 * The map keeps its land, roads and paths as one bitmap once the camera has been still for two paints (js/renderer.js
 * staticDetailLayer), so repaints at rest are cheap. The bitmap must never go stale: a theme change and a resize
 * repaint the map from scratch, and a camera move shows the new view.
 * spec/spec-data-rendering.md map rendering.
 */
const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle } = require("./helpers");

test.use({ viewport: { width: 390, height: 844 } });

// Mean brightness (0-255) of the map canvas, sampled on a coarse grid.
const mapBrightness = (page) => page.evaluate(() => {
  const canvas = document.querySelector("canvas");
  const scratch = document.createElement("canvas");
  scratch.width = 48; scratch.height = 48;
  const ctx = scratch.getContext("2d");
  ctx.drawImage(canvas, 0, 0, 48, 48);
  const data = ctx.getImageData(0, 0, 48, 48).data;
  let total = 0;
  for (let i = 0; i < data.length; i += 4) total += (data[i] + data[i + 1] + data[i + 2]) / 3;
  return total / (data.length / 4);
});
const signature = (page) => page.evaluate(() => {
  const canvas = document.querySelector("canvas");
  const scratch = document.createElement("canvas");
  scratch.width = 16; scratch.height = 16;
  const ctx = scratch.getContext("2d");
  ctx.drawImage(canvas, 0, 0, 16, 16);
  return Array.from(ctx.getImageData(0, 0, 16, 16).data).join(",");
});

// One repaint per frame (requestDraw coalesces within a frame), so the bitmap is built by the second and used by the third.
const settleRepaints = (page) => page.evaluate(async () => {
  for (let i = 0; i < 4; i += 1) {
    requestDraw();
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  }
});

test.describe("static map layer cache", () => {
  test.beforeEach(async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await gotoAndWaitForMap(page, "/nearby");
    await waitForUiToSettle(page);
    // Let the camera sit still across several repaints, so the bitmap is in use.
    await settleRepaints(page);
  });

  test("a theme change repaints the resting map in the new palette", async ({ page }) => {
    await page.evaluate(() => window.ForestFindsTheme.set("light"));
    await page.waitForTimeout(500);
    const light = await mapBrightness(page);
    await page.evaluate(() => window.ForestFindsTheme.set("dark"));
    await settleRepaints(page);
    const dark = await mapBrightness(page);
    expect(dark, "the dark map is darker than the light one, not the old bitmap").toBeLessThan(light - 15);
    // The resting map after the switch equals a map painted from scratch in the dark theme (a reload), so no part is the old bitmap.
    await page.reload();
    await gotoAndWaitForMap(page, "/nearby");
    await waitForUiToSettle(page);
    await page.waitForTimeout(500);
    expect(Math.abs((await mapBrightness(page)) - dark), "a switched map matches a freshly painted dark map").toBeLessThan(2);
    await page.evaluate(() => window.ForestFindsTheme.set("light"));
    await page.waitForTimeout(800);
    expect(Math.abs((await mapBrightness(page)) - light), "back to light matches the first light paint").toBeLessThan(8);
  });

  test("a resize repaints the map to fill the new stage", async ({ page }) => {
    await page.setViewportSize({ width: 600, height: 700 });
    await page.waitForTimeout(500);
    await settleRepaints(page);
    const box = await page.locator("canvas").first().boundingBox();
    expect(box.width).toBeGreaterThan(560);
    expect(await mapBrightness(page), "the map is painted, not blank").toBeGreaterThan(20);
  });

  test("moving the camera shows a different map", async ({ page }) => {
    const before = await signature(page);
    await page.evaluate(() => {
      state.viewport.scale *= 3;
      requestDraw();
    });
    await page.waitForTimeout(500);
    expect(await signature(page), "zooming in changes what is drawn").not.toBe(before);
  });
});
