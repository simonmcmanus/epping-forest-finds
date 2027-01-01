const { test, expect } = require("@playwright/test");
const { skipOnboarding, gotoAndWaitForMap } = require("./helpers");

// /places/ (Explore) on a phone: the map has the room, with the sheet folded to its title and the section tabs. A panel beside
// the map never folds (146-desktop-panel-full.spec.js).
const panel = (page) => page.locator("#inspector");
const tabs = (page) => page.locator("#inspectorBody .town-tabs");
const list = (page) => page.locator("[data-forest-panel]");
const height = (page) => panel(page).evaluate((el) => el.getBoundingClientRect().height);

async function folded(page) {
  await expect(panel(page)).toHaveClass(/\bminimized\b/);
  await expect(page.locator("#inspectorTitle")).toBeInViewport();
  await expect(tabs(page).getByRole("link", { name: "Nearby" })).toBeInViewport({ ratio: 1 });
  await expect(list(page)).toBeHidden();
  await expect(page.locator("#inspectorDragHandle")).toHaveAttribute("aria-expanded", "false");
  await expect.poll(() => height(page)).toBeLessThan(160);
}

test.beforeEach(async ({ page, isMobile }) => {
  test.skip(!isMobile, "only a phone's sheet folds");
  await skipOnboarding(page);
});

test("Explore opens folded with the tabs in reach, opens by hand, and folds again on coming back", async ({ page }) => {
  await gotoAndWaitForMap(page, "/places/");
  await folded(page);
  // The question about location rests over the panel until it is answered.
  await page.locator("#consentBannerDecline").click();
  await page.locator("#inspectorDragHandle").click();
  await expect(list(page)).toBeVisible();
  await page.locator('[data-forest-town="epping"]').click();
  await expect(page).toHaveURL(/\/places\/epping\/$/);
  await expect(panel(page)).not.toHaveClass(/\bminimized\b/);
  await page.goBack();
  await folded(page);
  await tabs(page).getByRole("link", { name: "Nearby" }).click();
  await expect(page).toHaveURL(/\/nearby$/);
  await expect(panel(page)).not.toHaveClass(/\bminimized\b/);
  await expect.poll(() => height(page)).toBeGreaterThan(300);
});

test("the folded panel of Explore is opened by the keyboard", async ({ page }) => {
  await gotoAndWaitForMap(page, "/places/");
  await folded(page);
  await page.locator("#inspectorDragHandle").focus();
  await page.keyboard.press("Enter");
  await expect(list(page)).toBeVisible();
});

test("a direct load of /places/ is folded from the first paint", async ({ page }) => {
  await page.addInitScript(() => {
    window.__tallest = 0;
    const look = () => {
      const sheet = document.getElementById("inspector");
      if (sheet) window.__tallest = Math.max(window.__tallest, sheet.getBoundingClientRect().height);
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
  await gotoAndWaitForMap(page, "/places/");
  await folded(page);
  expect(await page.evaluate(() => window.__tallest)).toBeLessThan(160);
});

test("snapshot: Explore with its panel folded", async ({ page }) => {
  await gotoAndWaitForMap(page, "/places/");
  await folded(page);
  await expect(page).toHaveScreenshot("explore-folded.png");
});
