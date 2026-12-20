/**
 * A plaque's own page, /plaques/<slug>/, as the app routes it on phone and desktop. The no-JS page is in
 * 30-find-pages.spec.js (desktop only). See spec/spec-marketing.md section 6.7.
 */

const path = require("node:path");
const fs = require("node:fs");
const { test, expect } = require("@playwright/test");
const { gotoAndWaitForMap, skipOnboarding, mockCowApi } = require("./helpers");

const plaqueIndex = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "..", "data", "plaque-slugs.json"), "utf8"));
const KEN_CAMPBELL = plaqueIndex.entries.find((e) => e.slug === "ken-campbell");

test.describe("plaque pages in the app", () => {
  test.beforeEach(async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
  });

  test("landing on a plaque page selects that plaque on the map", async ({ page }) => {
    await gotoAndWaitForMap(page, "/plaques/ken-campbell/");
    await expect(page.locator("#inspectorTitle")).toHaveText("Ken Campbell");
    await expect(page.locator("#inspectorType")).toHaveText("Blue plaque");
    await expect(page.locator("#inspectorBody")).toContainText("Ken Campbell lived here");
    await expect(page.locator("#inspectorBody .sources-heading")).toHaveCount(1);
    await expect(page).toHaveURL(/\/plaques\/ken-campbell\/$/);
  });

  test("an old #place= link to a plaque ends on the plaque's own page without adding a history entry", async ({ page }) => {
    await gotoAndWaitForMap(page, `/nearby#place=id:${KEN_CAMPBELL.id}`);
    await expect(page.locator("#inspectorTitle")).toHaveText("Ken Campbell");
    await expect(page.locator("#inspectorBody")).toContainText("Ken Campbell lived here");
    await expect(page).toHaveURL(/\/plaques\/ken-campbell\/$/);
    expect(await page.evaluate(() => history.length)).toBeLessThanOrEqual(2);
  });

  test("a plaque opened from the Plaques list is addressed by its /plaques/ page, and Back returns to the list", async ({ page }) => {
    await gotoAndWaitForMap(page, "/nearby/plaques/");
    const card = page.locator("#inspectorBody .nearest-item").first();
    await expect(card).toBeVisible();
    await card.click();
    await expect(page).toHaveURL(/\/plaques\/[a-z0-9-]+\/$/);
    await expect(page.locator("#inspectorType")).toHaveText(/plaque/i);
    await page.goBack();
    await expect(page).toHaveURL(/\/nearby\/plaques\/?$/);
    await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
  });

  test("Back then Forward from a selected plaque re-selects that plaque at its /plaques/ page", async ({ page }) => {
    await gotoAndWaitForMap(page, "/nearby/plaques/");
    await page.locator("#inspectorBody .nearest-item").first().click();
    await expect(page).toHaveURL(/\/plaques\/[a-z0-9-]+\/$/);
    const url = page.url();
    const title = await page.locator("#inspectorTitle").textContent();
    await page.goBack();
    await expect(page).toHaveURL(/\/nearby\/plaques\/?$/);
    await page.goForward();
    await expect(page).toHaveURL(url);
    await expect(page.locator("#inspectorTitle")).toHaveText(title);
    await expect(page.locator("#inspectorType")).toHaveText(/plaque/i);
  });
});
