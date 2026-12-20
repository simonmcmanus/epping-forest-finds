/**
 * The Places tab is an in-app navigation even before the towns are loaded (spec/spec-data-rendering.md "Place page tabs").
 */

const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, waitForUiToSettle } = require("./helpers");

async function openNearbyWithTowns(page, townsRoute, path = "/nearby") {
  await skipOnboarding(page);
  await mockCowApi(page);
  await page.route("**/api/features*", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ community: true }) }));
  await page.route("**/data/towns.json*", townsRoute);
  await page.goto(path);
  // The towns failing (at once, or after the bounded first attempt) re-renders the list once; let that land before interacting.
  await page.waitForFunction(() => townsRegistry.failed === true);
  await expect(page.locator("#loadingOverlay")).toBeHidden();
  await waitForUiToSettle(page);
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

test("a modified click on the Places tab is left to the browser while the towns are unavailable", async ({ page, context }) => {
  await openNearbyWithTowns(page, (route) => route.abort());
  const tab = page.locator("a[data-town-tab=places]");
  await expect(tab).toBeVisible();
  await page.evaluate(() => { window.__sameDocument = true; });
  const opened = context.waitForEvent("page");
  await tab.click({ modifiers: ["ControlOrMeta"] });
  const other = await opened;
  await other.close();
  await expect(page).toHaveURL(/\/nearby$/);
  expect(await page.evaluate(() => window.__sameDocument === true)).toBe(true);
});

test("the Walks list Explore other places link opens the places page without reloading the document while the towns cannot be read", async ({ page }) => {
  await openNearbyWithTowns(page, (route) => route.abort(), "/walks");
  await expect(page).toHaveURL(/\/walks$/);
  // The list re-renders once the walks data and the towns failure land; wait for the walk cards, then for the UI to settle.
  await expect(page.locator("#inspectorBody .walk-card").first()).toBeVisible();
  await waitForUiToSettle(page);
  const cta = page.locator("a[data-explore-forest]").last();
  await cta.scrollIntoViewIfNeeded();
  await expect(cta).toBeVisible();
  await page.evaluate(() => { window.__sameDocument = true; });
  await cta.click();
  await expect(page).toHaveURL(/\/places\/$/);
  expect(await page.evaluate(() => window.__sameDocument === true)).toBe(true);
});
