/**
 * Town names on the /places/ map shrink with the room (plaque, chip, pins): a phone shows signpost pins, a desktop window the compact chips.
 * spec/spec-data-rendering.md, the towns map labels paragraph.
 */

const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle, settleMapIconsAndDraw } = require("./helpers");

const FIXED_NOW = new Date("2026-06-01T12:00:00Z");

async function openPlacesMap(page) {
  await skipOnboarding(page);
  await mockCowApi(page);
  await page.clock.setFixedTime(FIXED_NOW);
  await gotoAndWaitForMap(page, "/places/");
  await page.waitForFunction(() => loadedTowns());
  await waitForUiToSettle(page);
  await settleMapIconsAndDraw(page);
}

test.describe("places map town names", () => {
  test("snapshot: places map, town names as signpost pins on a phone", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "mobile", "The pins tier is what a phone shows");
    await openPlacesMap(page);
    await expect(page).toHaveScreenshot("places-map-labels-pins.png");
  });

  test("snapshot: places map, town names as compact chips on desktop", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop", "The chip tier is what a desktop window shows");
    await openPlacesMap(page);
    await expect(page).toHaveScreenshot("places-map-labels-chips.png");
  });
});
