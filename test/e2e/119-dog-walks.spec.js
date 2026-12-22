// @ts-check
// Nature > Dog walks: choosing the category lists the dog walking spots, and opening one shows the dog rules.
const { test, expect } = require("@playwright/test");
const { useSourcePlaces, setup, waitForUiToSettle, settleMapIconsAndDraw } = require("./helpers");

test.beforeEach(async ({ page }) => { await useSourcePlaces(page); });
test.use({ geolocation: { latitude: 51.665, longitude: 0.045, accuracy: 10 }, permissions: ["geolocation"] });

const RULE = "Keep your dog under effective control, on a lead if it does not come back when called";

test("choosing Dog walks lists the spots, and opening one shows the dog rules and sources", async ({ page }) => {
  // Only campsites to start with, so trees and cows do not push the spots below the list's cap.
  await page.addInitScript(() => localStorage.setItem("forest-finds-filter-state-v1", JSON.stringify({ filters: ["campsites"] })));
  await setup(page, "/nearby");
  await expect(page.locator("#inspectorBody .nearest-item", { hasText: "dog walk" })).toHaveCount(0);
  await page.locator('.rail-ico[data-rail-key="nature"]').click();
  await page.locator('.rail-chip[data-rail-sub="dog_walks"]').click();
  const rows = page.locator("#inspectorBody .nearest-item", { hasText: "dog walk" });
  await expect(rows.first()).toBeVisible();
  await rows.filter({ hasText: "High Beach" }).first().click();
  await expect(page.locator("#inspectorType")).toHaveText("Dog walk");
  await expect(page.locator("#inspectorTitleEmoji img")).toHaveAttribute("src", /dog-walk\.png$/);
  await expect(page.locator("#inspectorBody")).toContainText(RULE);
  await expect(page.locator('#inspectorBody a[href*="dog-walking-in-epping-forest"]').first()).toBeAttached();
});

test("snapshot: nearby list with the Dog walks category chosen", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-06-13T11:00:00Z"));
  await setup(page, "/nearby/dog-walks");
  await expect(page.locator("#inspectorBody .nearest-item", { hasText: "High Beach dog walk" })).toBeVisible();
  await waitForUiToSettle(page);
  await settleMapIconsAndDraw(page);
  await expect(page).toHaveScreenshot("nearby-dog-walks.png", { fullPage: false });
});

test("snapshot: dog walk place screen", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-06-13T11:00:00Z"));
  await setup(page, "/nearby/dog-walks");
  await page.locator("#inspectorBody .nearest-item", { hasText: "High Beach dog walk" }).click();
  await expect(page.locator("#inspectorType")).toHaveText("Dog walk");
  await waitForUiToSettle(page);
  await settleMapIconsAndDraw(page);
  await expect(page).toHaveScreenshot("dog-walk-detail.png", { fullPage: false });
});
