// @ts-check
// The inspector panel title is one size on every screen and every viewport, so it never jumps when a
// screen swaps in.
const { test, expect } = require("@playwright/test");
const { setup } = require("./helpers");

const FOREST_LOCATION = { latitude: 51.6650, longitude: 0.0450, accuracy: 10 };
test.use({ geolocation: FOREST_LOCATION, permissions: ["geolocation"] });

const titleStyle = (page) => page.locator("#inspectorTitle").evaluate((el) => {
  const s = getComputedStyle(el);
  const rootPx = parseFloat(getComputedStyle(document.documentElement).fontSize);
  return { rem: parseFloat(s.fontSize) / rootPx, lineHeight: s.lineHeight, letterSpacing: s.letterSpacing, fontFamily: s.fontFamily };
});

test.describe("Inspector title size", () => {
  test("the panel title is 20px on Nearby and keeps the same size on a place screen", async ({ page }) => {
    await setup(page, "/nearby");
    const row = page.locator("#inspectorBody .nearest-item").first();
    await expect(row).toBeVisible();
    const nearby = await titleStyle(page);
    expect(nearby.rem).toBe(1.4); // the shared panel heading size
    expect(nearby.fontFamily).toContain("Bodoni Moda SC");

    await row.click();
    await expect(page.locator("#inspectorTitle")).not.toHaveText("Epping Forest");
    await expect(page.locator(".inspector:has(.place-detail), .inspector:has(.tree-detail)")).toBeVisible();
    expect(await titleStyle(page)).toEqual(nearby);
  });
});
