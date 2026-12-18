// @ts-check
const { test, expect } = require("@playwright/test");

test.describe("Location tile prototype", () => {
  test("starts with the balanced nearby gallery and exposes the key tile states", async ({ page }) => {
    await page.goto("/dev/location-tiles.html");

    await expect(page).toHaveTitle("Location tile explorations");
    await expect(page.getByRole("button", { name: /Balanced/ })).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator(".stage[data-view='nearby']")).toBeVisible();
    await expect(page.locator(".tile[data-state='attention']").first()).toContainText("Needs attention");
    await expect(page.locator(".stage[data-view='nearby'] .tile[data-state='verified']")).toContainText("Verified here");
    await expect(page.locator(".tile[data-state='loading']")).toHaveAttribute("aria-label", "Loading location");
    await expect(page.locator(".tile[data-state='empty']")).toContainText("No more locations nearby");
  });

  test("switches layout direction and keeps the selected option visible", async ({ page }) => {
    await page.goto("/dev/location-tiles.html");

    await page.getByRole("button", { name: /Status-forward/ }).click();
    await expect(page.locator("body")).toHaveAttribute("data-layout", "status");
    await expect(page.locator(".option-card[data-option='status']")).toHaveClass(/is-selected/);
    await expect(page.getByRole("button", { name: /Status-forward/ })).toHaveAttribute("aria-pressed", "true");

    await page.getByRole("button", { name: "Search", exact: true }).click();
    await expect(page.locator(".stage[data-view='search']")).toBeVisible();
    await expect(page.locator(".stage[data-view='nearby']")).toBeHidden();
    await expect(page.getByRole("textbox", { name: "Search places" })).toHaveValue("df");
  });

  test("shows community verification records with the same action affordance", async ({ page }) => {
    await page.goto("/dev/location-tiles.html");
    await page.getByRole("button", { name: "Community", exact: true }).click();

    const community = page.locator(".stage[data-view='community']");
    await expect(community).toBeVisible();
    await expect(community.locator(".tile[data-state='verified']")).toContainText("Verified here");
    await expect(community.locator(".tile[data-state='attention']")).toContainText("Reported wrong");
    await expect(community.locator(".tile-action").first()).toHaveAccessibleName(/Open verified community record/);
  });

  test("keeps long titles and actions inside the mobile tile bounds", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/dev/location-tiles.html");

    const overflowing = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
    expect(overflowing).toBe(false);
    const longTile = page.locator(".stage[data-view='nearby'] .tile[data-state='attention']");
    await expect(longTile).toContainText("Former Loughton Baptist Church");
    await expect(longTile.locator(".tile-action")).toBeVisible();
  });
});
