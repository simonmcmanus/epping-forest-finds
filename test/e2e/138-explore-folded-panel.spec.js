const { test, expect } = require("@playwright/test");
const { skipOnboarding, gotoAndWaitForMap } = require("./helpers");

// /places/ (Explore): the map has the room, with the panel folded to its title and the section tabs.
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

test.beforeEach(async ({ page }) => { await skipOnboarding(page); });

test("Explore opens folded with the tabs in reach, opens by hand, and folds again on coming back @desktop", async ({ page }) => {
  await gotoAndWaitForMap(page, "/places/");
  await folded(page);
  // On a phone the question about location rests over the panel until it is answered.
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

test("the folded panel of Explore is opened by the keyboard @desktop", async ({ page }) => {
  await gotoAndWaitForMap(page, "/places/");
  await folded(page);
  await page.locator("#inspectorDragHandle").focus();
  await page.keyboard.press("Enter");
  await expect(list(page)).toBeVisible();
});

test("a direct load of /places/ is folded from the first paint @desktop", async ({ page }) => {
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

test("snapshot: Explore with its panel folded @desktop", async ({ page }) => {
  await gotoAndWaitForMap(page, "/places/");
  await folded(page);
  await expect(page).toHaveScreenshot("explore-folded.png");
});
