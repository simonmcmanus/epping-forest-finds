// @ts-check
// A place's "Places close by" lists its neighbours as the same tile the Nearby list uses: passive walking metadata, category and
// direction arrow, not a bare name and "51m away". See spec/spec-data-rendering.md "Place tile".
const { test, expect } = require("@playwright/test");
const { loadAppRules } = require("../../scripts/report/map-inventory.js");
const businessIndex = require("../../data/business-slugs.json");
const { gotoAndWaitForMap, skipOnboarding, settleMapIconsAndDraw, waitForUiToSettle } = require("./helpers");

const rules = loadAppRules();
// A real business that has another business page within 1 km (the "Places close by" radius).
const HOST = businessIndex.entries.find((entry) => entry.lat != null && entry.lon != null && businessIndex.entries.some((other) =>
  other.slug !== entry.slug && other.lat != null && rules.distanceMetres(entry.lat, entry.lon, other.lat, other.lon) <= 1000));

async function openHost(page) {
  await skipOnboarding(page);
  await gotoAndWaitForMap(page, `/find/${HOST.slug}/`);
  await expect(page.locator("#inspectorTitle")).toHaveText(HOST.name);
}

test.describe("Places close by", () => {
  test("a neighbour is the full Nearby tile: passive walking metadata, category and a direction arrow", async ({ page }) => {
    await openHost(page);
    const tile = page.locator("#inspectorBody .related-cards .nearest-item[data-overview-type='landmark']").first();
    await expect(tile).toBeVisible();
    await expect(tile.locator(".nearest-footer .nearest-walk")).toContainText(/\d.*min/);
    await expect(tile.locator(".nearest-footer .nearest-meta")).not.toHaveText(/away$/);
    await expect(tile.locator(".nearest-footer .nearest-arrow")).toHaveAttribute("data-item-lat", /\d/);
    await expect(tile.locator(".nearest-icon")).toBeVisible();
  });

  test("tapping a neighbour opens that place in the app", async ({ page }) => {
    await openHost(page);
    const tile = page.locator("#inspectorBody .related-cards .nearest-item[data-overview-type='landmark']").first();
    const name = (await tile.locator(".nearest-name").textContent()) || "";
    await tile.click();
    await expect(page.locator("#inspectorTitle")).toContainText(name.trim());
  });

  test("snapshot: place panel with Places close by", async ({ page }) => {
    await page.clock.setFixedTime(new Date("2026-06-13T11:00:00Z"));
    await openHost(page);
    await expect(page.locator("#inspectorBody .related-cards .nearest-item").first()).toBeVisible();
    await page.locator("#inspectorBody .related-cards .nearest-item").first().scrollIntoViewIfNeeded();
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("place-panel-places-close-by.png", { fullPage: false });
  });
});
