/**
 * Moving to another view in the panel starts at its top: tabs, a category page, another town.
 * spec/spec-data-rendering.md "Panel scroll on arrival".
 */

const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle } = require("./helpers");

const SCROLL = "#inspector .inspector-scroll";

async function open(page, urlPath) {
  await skipOnboarding(page);
  await mockCowApi(page);
  await gotoAndWaitForMap(page, urlPath);
  await page.waitForFunction(() => loadedTowns() && loadedWalks());
  await waitForUiToSettle(page);
}

const scrollTop = (page) => page.evaluate((sel) => document.querySelector(sel).scrollTop, SCROLL);
async function scrollDown(page) {
  await page.evaluate((sel) => { document.querySelector(sel).scrollTop = 400; }, SCROLL);
  await expect.poll(() => scrollTop(page)).toBeGreaterThan(300);
}

test.describe("panel scroll position", () => {
  test("a town's category page opens at the top", async ({ page }) => {
    await open(page, "/places/loughton/");
    await scrollDown(page);
    await page.locator("#inspectorBody a[href='/places/loughton/pubs/']").first().click();
    await expect(page).toHaveURL(/\/places\/loughton\/pubs\/$/);
    await expect.poll(() => scrollTop(page)).toBe(0);
  });

  test("switching the town's tabs starts each tab at the top", async ({ page }) => {
    await open(page, "/places/loughton/");
    for (const tab of ["nearby", "walks", "places"]) {
      await scrollDown(page);
      await page.locator(`#inspectorBody .town-tab[data-town-tab='${tab}']`).first().click();
      await expect.poll(() => scrollTop(page)).toBe(0);
    }
  });

  test("a place opened from a list starts at the top", async ({ page }) => {
    await open(page, "/places/loughton/nearby/");
    await scrollDown(page);
    await page.locator("#inspectorBody .nearest-list a, #inspectorBody .nearest-list button").nth(3).click();
    await expect.poll(() => scrollTop(page)).toBe(0);
  });
});
