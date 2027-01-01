/**
 * Back from a walk to the Walks page, with motion on (the suite's default is reduced motion, which hid this), lists the walks and
 * never shows "No nearby places found" while the page is drawn. spec/spec-data-rendering.md "Walks as quests".
 */

const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle } = require("./helpers");

test.use({ viewport: { width: 393, height: 851 }, hasTouch: true });

for (const how of ["the header arrow", "the browser Back button"]) {
  test(`Back from a walk with ${how} shows the walks, never the empty places list`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await skipOnboarding(page);
    await mockCowApi(page);
    await gotoAndWaitForMap(page, "/nearby");
    await page.locator("#exploreToggle").click();
    await page.locator("#inspectorBody .town-tabs").getByRole("link", { name: "Walks", exact: true }).first().click();
    await page.waitForFunction(() => loadedWalks());
    await waitForUiToSettle(page);
    await page.locator(".walk-card[data-walk-id='save-the-forest']").first().click();
    await expect(page.locator("#inspectorTitle")).toContainText(/save the forest/i);
    await waitForUiToSettle(page);
    await page.evaluate(() => {
      window.__emptySeen = false;
      const check = () => { if (/No nearby/.test(document.body.innerText)) window.__emptySeen = true; };
      new MutationObserver(check).observe(document.body, { childList: true, subtree: true, characterData: true });
    });
    if (how === "the header arrow") await page.locator("#inspectorBack").click();
    else await page.goBack();
    await expect(page.locator(".walk-card").first()).toBeVisible();
    await waitForUiToSettle(page);
    expect(await page.evaluate(() => window.__emptySeen), "no empty state flashed").toBe(false);
    await expect(page.getByText(/No nearby/)).toHaveCount(0);
  });
}
