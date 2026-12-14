/**
 * The town page's tabs (About | Nearby | Walks), leaving a town, and the towns page.
 * spec/spec-data-rendering.md "Town page tabs".
 */

const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle, settleMapIconsAndDraw } = require("./helpers");

const FIXED_NOW = new Date("2026-06-01T12:00:00Z");
const TITLE = "#inspectorTitle";

async function open(page, urlPath) {
  await skipOnboarding(page);
  await mockCowApi(page);
  await gotoAndWaitForMap(page, urlPath);
  await page.waitForFunction(() => loadedTowns() && loadedWalks());
  await waitForUiToSettle(page);
}

const tabs = (page) => page.locator("#inspectorBody .town-tabs");

test.describe("town page tabs", () => {
  test("a town opens on About; the tabs About, Nearby and Walks each change the page and the address", async ({ page }) => {
    await open(page, "/towns/loughton/");
    await expect(page.locator(TITLE)).toContainText("Loughton");
    await expect(tabs(page).getByRole("link")).toHaveText(["About", "Nearby", "Walks"]);
    await expect(tabs(page).locator("[aria-current='page']")).toHaveText("About");
    await expect(page.locator("#inspectorBody .town-about")).toBeVisible();
    await expect(page.locator("#inspectorBody .nearby-walks")).toHaveCount(0);

    await tabs(page).getByRole("link", { name: "Walks" }).click();
    await expect(page).toHaveURL(/\/towns\/loughton\/walks\/$/);
    await expect(page.locator("#inspectorBody .nearby-walks h3")).toHaveText("Walks starting here");
    await expect(page.locator("#inspectorBody .town-about")).toHaveCount(0);
    // The walks tab lists walks, never an empty places list.
    await expect(page.locator("#inspectorBody .nearby-category-results")).toHaveCount(0);
    await expect(page.locator("#inspectorBody")).not.toContainText("No places found");
    await expect(tabs(page).locator("[aria-current='page']")).toHaveText("Walks");

    await tabs(page).getByRole("link", { name: "Nearby" }).click();
    await expect(page).toHaveURL(/\/towns\/loughton\/nearby\/$/);
    await expect(page.locator("#inspectorBody .nearest-list .nearest-item").first()).toBeVisible();
    await expect(page.locator("#inspectorBody .nearby-walks")).toHaveCount(0);

    await page.goBack();
    await expect(page).toHaveURL(/\/towns\/loughton\/walks\/$/);
    await expect(page.locator("#inspectorBody .nearby-walks h3")).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(/\/towns\/loughton\/$/);
    await expect(page.locator("#inspectorBody .town-about")).toBeVisible();
  });

  test("the Nearby button always goes to /nearby, from every tab of a town", async ({ page }) => {
    for (const path of ["/towns/loughton/", "/towns/loughton/nearby/", "/towns/loughton/walks/", "/towns/loughton/pubs/"]) {
      await open(page, path);
      await page.locator("#nearbyToggle").click();
      await expect(page).toHaveURL(/\/nearby(\?.*)?$/);
      await expect(page.locator(TITLE)).toHaveText("Nearby");
      await expect(page.locator("#inspectorBody .town-tabs")).toHaveCount(0);
    }
  });

  test("a place's town list has no street addresses and no Choose a town button", async ({ page }) => {
    await open(page, "/towns/loughton/nearby/");
    await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
    await expect(page.locator("#inspectorBody .nearest-address")).toHaveCount(0);
    await open(page, "/nearby");
    await expect(page.getByRole("button", { name: "Choose a town" })).toHaveCount(0);
  });
});
