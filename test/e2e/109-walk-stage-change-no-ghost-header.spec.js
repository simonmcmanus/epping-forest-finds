/**
 * Stepping between stages of a stop walk slides only the stop's body: no outgoing copy of the header title or the progress row
 * is visible while it runs (they would ghost over the live ones). spec/spec.md "Walks beta".
 */

const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle } = require("./helpers");

test("a walk stage change shows no ghost of the header or progress row", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await skipOnboarding(page);
  await mockCowApi(page);
  await gotoAndWaitForMap(page, "/walks/buckhurst-hill-pub-crawl");
  await page.waitForFunction(() => loadedWalks());
  await waitForUiToSettle(page);
  await page.getByRole("button", { name: "Start the walk" }).click();
  await expect(page.locator(".walk-segments")).toBeVisible();
  await waitForUiToSettle(page);

  await page.getByRole("button", { name: "Next stop" }).click();
  const visible = await page.waitForFunction(() => {
    const ghost = document.querySelector(".inspector-screen-ghost");
    if (!ghost) return null;
    const shown = (sel) => Array.from(ghost.querySelectorAll(sel)).filter((n) => getComputedStyle(n).visibility !== "hidden").length;
    return { ghost: true, title: shown(".inspector-title-section"), row: shown(".walk-segments-row, .walk-segments") };
  }).then((h) => h.jsonValue());
  expect(visible.title, "no visible ghost of the header").toBe(0);
  expect(visible.row, "no visible ghost of the progress row").toBe(0);
});
