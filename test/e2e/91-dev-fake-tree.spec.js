// @ts-check
const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap } = require("./helpers");

// Snapshot exemption: dev/fake-tree.js is a local-only dev tool injected by server.js and not reachable
// by players, so it has no "snapshot: ..." tests (docs/agents/testing.md, "Screen-state snapshot coverage").

// Bedford's Oak, the fake tree's default (dev/fake-tree.js).
const TREE_HASH = "r23941";

test.describe("Dev fake tree (local dev server only)", () => {
  test.beforeEach(async ({ page }) => {
    await page.route("**/api/community/overlay", (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ generatedAt: 1, entries: {} }) })
    );
    await skipOnboarding(page);
    await mockCowApi(page);
  });

  test("with ?fakeTree=1 the app boots standing at the tree and offers to verify it", async ({ page }) => {
    await gotoAndWaitForMap(page, `/nearby?fakeTree=1#tree=${TREE_HASH}`);
    await expect(page.locator("[data-dev-fake-tree]")).toContainText("DEV fake tree");
    expect(await page.evaluate(() => hasRealLocation())).toBe(true);
    await expect(page.locator("#inspectorBody")).toContainText("You can verify it now");
  });

  test("moving the fake position 50m away asks the walker to come within 10m", async ({ page }) => {
    await gotoAndWaitForMap(page, `/nearby?fakeTree=1#tree=${TREE_HASH}`);
    await expect(page.locator("#inspectorBody")).toContainText("You can verify it now");
    await page.locator("[data-dev-fake-tree]").getByRole("button", { name: "50m", exact: true }).click();
    await expect(page.locator("#inspectorBody")).toContainText("Walk within 10m to verify", { timeout: 15_000 });
    await page.locator("[data-dev-fake-tree]").getByRole("button", { name: "At tree" }).click();
    await expect(page.locator("#inspectorBody")).toContainText("You can verify it now", { timeout: 15_000 });
  });

  test("the fake tree stays on after a reload and ?fakeTree=off removes it", async ({ page }) => {
    await gotoAndWaitForMap(page, `/nearby?fakeTree=1#tree=${TREE_HASH}`);
    await page.reload();
    await expect(page.locator("[data-dev-fake-tree]")).toBeVisible();
    await page.goto("/nearby?fakeTree=off");
    await expect(page.locator("#mapCanvas")).toBeAttached();
    await expect(page.locator("[data-dev-fake-tree]")).toHaveCount(0);
    expect(await page.evaluate(() => localStorage.getItem("ff-dev-fake-tree"))).toBeNull();
  });

  test("without the parameter the dev tools add nothing to the page", async ({ page }) => {
    await gotoAndWaitForMap(page, "/nearby");
    await expect(page.locator("[data-dev-fake-tree]")).toHaveCount(0);
    expect(await page.evaluate(() => Object.getOwnPropertyDescriptor(navigator, "geolocation"))).toBeUndefined();
  });
});
