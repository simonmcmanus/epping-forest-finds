/**
 * Going Back from a walk shows the Walks list at once: never "No nearby places found", no location wait.
 * spec/spec-data-rendering.md "Walks as quests".
 */

const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle } = require("./helpers");

test.use({ permissions: ["geolocation"], geolocation: { latitude: 51.6486, longitude: 0.0307 } });

for (const how of ["the Walks pill", "the browser Back button", "the header arrow"]) {
  test(`Back from a walk with ${how} shows the Walks list with no empty state`, async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await gotoAndWaitForMap(page, "/walks");
    await page.waitForFunction(() => loadedWalks());
    await waitForUiToSettle(page);
    await page.locator(".walk-card[data-walk-id='save-the-forest']").first().click();
    await expect(page.locator("#inspectorTitle")).toContainText(/save the forest/i);
    await waitForUiToSettle(page);
    await page.evaluate(() => {
      window.__emptySeen = false;
      const check = () => { if (document.body.innerText.includes("No nearby places found")) window.__emptySeen = true; };
      new MutationObserver(check).observe(document.body, { childList: true, subtree: true, characterData: true });
    });
    if (how === "the browser Back button") await page.goBack();
    else if (how === "the Walks pill") await page.locator(".panel-header .town-crumb-link").first().click();
    else await page.locator("#inspectorBack").click();
    await expect(page.locator(".walk-card").first()).toBeVisible({ timeout: 1500 });
    expect(await page.evaluate(() => window.__emptySeen), "no empty state flashed").toBe(false);
    await expect(page.getByText("No nearby places found")).toHaveCount(0);
  });
}
