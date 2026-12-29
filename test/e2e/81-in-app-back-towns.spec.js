/**
 * The in-app back arrow retraces towns and walks the way the browser back button does.
 * spec/spec-data-rendering.md "Place page tabs".
 */
const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle } = require("./helpers");
const { openPlacesList } = require("./helpers");

test.describe("in-app back through towns and walks", () => {
  test("the back arrow goes walk -> walks list -> town -> Places", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await page.addInitScript(() => localStorage.setItem("ff-features-v1", JSON.stringify({ community: true })));
    await page.route("**/api/features**", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ community: true }) }));
    await gotoAndWaitForMap(page, "/places/loughton/");
    await page.waitForFunction(() => loadedTowns() && loadedWalks());
    await waitForUiToSettle(page);
    await expect(page.locator("#inspectorBody .town-about")).toBeVisible();
    await page.locator("#inspectorBody .town-tabs").getByRole("link", { name: "Walks" }).click();
    await expect(page.locator("#inspectorBody .walk-card").first()).toBeVisible({ timeout: 20000 });
    await page.locator("#inspectorBody .walk-card").first().click();
    await expect(page).toHaveURL(/\/walks\//);

    const back = page.locator("#inspectorBack");
    await back.click();
    await expect(page).toHaveURL(/\/places\/loughton\/walks\/$/);
    await expect(page.locator("#inspectorBody .nearby-walks h3")).toHaveText("Walks in Loughton");
    await back.click();
    await expect(page).toHaveURL(/\/places\/loughton\/$/);
    await expect(page.locator("#inspectorBody .town-about")).toBeVisible();
    // Landed on the town directly, so Back falls back to the forest's Places page (not Nearby).
    await back.click();
    await expect(page).toHaveURL(/\/places\/$/);
    await openPlacesList(page);
    await expect(page.locator("[data-forest-town='loughton']").first()).toBeVisible();
  });

  test("Back from the places map returns to the page the reader came from, not Nearby", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await gotoAndWaitForMap(page, "/places/loughton/");
    await page.goto("/places/");
    await page.waitForFunction(() => typeof loadedTowns === "function" && loadedTowns());
    await waitForUiToSettle(page);
    await expect(page).toHaveURL(/\/places\/?$/);
    await expect(page.locator("body")).toHaveClass(/town-choosing/);
    await page.goBack();
    await expect(page).toHaveURL(/\/places\/loughton\/$/);
    await waitForUiToSettle(page);
    await expect(page).toHaveURL(/\/places\/loughton\/$/);
  });
});
