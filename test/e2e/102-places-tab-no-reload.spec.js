/**
 * The Places tab is an in-app navigation even before the towns are loaded (spec/spec-data-rendering.md "Place page tabs").
 */

const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi } = require("./helpers");

async function openNearbyWithTowns(page, townsRoute) {
  await skipOnboarding(page);
  await mockCowApi(page);
  await page.route("**/api/features*", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ community: true }) }));
  await page.route("**/data/towns.json*", townsRoute);
  await page.goto("/nearby");
}

for (const [label, townsRoute] of [
  ["cannot be read", (route) => route.abort()],
  ["never arrive", () => new Promise(() => {})],
]) {
  test(`the Places tab opens the places page without reloading the document while the towns ${label}`, async ({ page }) => {
    await openNearbyWithTowns(page, townsRoute);
    const tab = page.locator("a[data-town-tab=places]");
    await expect(tab).toBeVisible();
    await page.evaluate(() => { window.__sameDocument = true; });
    await tab.click();
    await expect(page).toHaveURL(/\/places\/$/);
    // The same screen a deep link to /places/ shows while the towns are unavailable: the tabs and the whole forest's list, not a blank panel.
    await expect(page.locator("#inspector a[data-town-tab=walks]")).toBeVisible();
    await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
    expect(await page.evaluate(() => window.__sameDocument === true)).toBe(true);
  });
}
