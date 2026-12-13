// @ts-check
const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap } = require("./helpers");

// Snapshot exemption: dev/fake-tree.js is a local-only dev tool (a section at the bottom of Settings) injected by
// server.js and not reachable by players, so it has no "snapshot: ..." tests (docs/agents/testing.md, "Screen-state snapshot coverage").

// Bedford's Oak, the fake tree's default (dev/fake-tree.js).
const TREE_HASH = "r23941";

const SECTION = "[data-dev-fake-location]";

test.describe("Dev fake location (local dev server only)", () => {
  test.beforeEach(async ({ page }) => {
    await page.route("**/api/community/overlay", (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ generatedAt: 1, entries: {} }) })
    );
    await skipOnboarding(page);
    await mockCowApi(page);
  });

  test("with ?fakeTree=1 Settings ends with the fake location section", async ({ page }) => {
    await gotoAndWaitForMap(page, "/settings?fakeTree=1");
    const section = page.locator(SECTION);
    await expect(section).toBeVisible();
    await expect(section.getByRole("heading", { name: "Dev: fake location (local and preview only)" })).toBeVisible();
    await expect(page.locator(".settings-form > :last-child")).toHaveAttribute("data-dev-fake-location", "");
    await expect(section).toContainText("Bedford's Oak");
    expect(await page.evaluate(() => hasRealLocation())).toBe(true);
  });

  test("the section comes back at the bottom after Settings is reopened", async ({ page }) => {
    await gotoAndWaitForMap(page, "/settings?fakeTree=1");
    await expect(page.locator(SECTION)).toBeVisible();
    await page.evaluate(() => { openSettings(); });
    await expect(page.locator(SECTION)).toHaveCount(1);
    await expect(page.locator(".settings-form > :last-child")).toHaveAttribute("data-dev-fake-location", "");
  });

  test("choosing a place from the search sets the fake location to it", async ({ page }) => {
    await gotoAndWaitForMap(page, "/settings?fakeTree=1");
    await page.locator(SECTION).getByRole("searchbox").fill("23941");
    await page.locator(SECTION).getByRole("button", { name: /#23941/ }).click();
    await expect(page.locator(SECTION)).toContainText("0 m away");
    const landmark = await page.evaluate(() => state.landmarks.find((p) => p.name && Number.isFinite(p.latitude)).name);
    await page.locator(SECTION).getByRole("searchbox").fill(landmark);
    await page.locator(SECTION).getByRole("button", { name: landmark }).first().click();
    await expect(page.locator(SECTION)).toContainText(landmark);
  });

  test("100 m away asks the walker to come within 10m, and At the place lets them verify", async ({ page }) => {
    await gotoAndWaitForMap(page, "/settings?fakeTree=1");
    await page.locator(SECTION).getByRole("button", { name: "100 m away" }).click();
    await gotoAndWaitForMap(page, `/nearby#tree=${TREE_HASH}`);
    await expect(page.locator("#inspectorBody")).toContainText("Walk within 10m to verify");
    await gotoAndWaitForMap(page, "/settings");
    await page.locator(SECTION).getByRole("button", { name: "At the place" }).click();
    await gotoAndWaitForMap(page, `/nearby#tree=${TREE_HASH}`);
    await expect(page.locator("#inspectorBody")).toContainText("You can verify it now");
  });

  test("the fake location stays on after a reload and ?fakeTree=off removes it", async ({ page }) => {
    await gotoAndWaitForMap(page, "/settings?fakeTree=1");
    await page.reload();
    await expect(page.locator(SECTION)).toBeVisible();
    await page.goto("/settings?fakeTree=off");
    await expect(page.locator(".settings-form")).toBeVisible();
    await expect(page.locator(SECTION)).toHaveCount(0);
    expect(await page.evaluate(() => localStorage.getItem("ff-dev-fake-tree"))).toBeNull();
  });

  test("without the parameter Settings has no fake location section and geolocation is untouched", async ({ page }) => {
    await gotoAndWaitForMap(page, "/settings");
    await expect(page.locator(".settings-form")).toBeVisible();
    await expect(page.locator(SECTION)).toHaveCount(0);
    expect(await page.evaluate(() => Object.getOwnPropertyDescriptor(navigator, "geolocation"))).toBeUndefined();
  });
});
