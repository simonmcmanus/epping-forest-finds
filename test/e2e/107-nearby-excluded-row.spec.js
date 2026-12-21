/**
 * The foot of the Nearby list says how many in-radius results the category filters left out and offers
 * "Show everything" (spec/spec-data-rendering.md, "Nearby list: the excluded line").
 */
const { test, expect } = require("@playwright/test");
const { setup, waitForUiToSettle, settleMapIconsAndDraw } = require("./helpers");

test.use({ geolocation: { latitude: 51.6405, longitude: 0.0485, accuracy: 10 }, permissions: ["geolocation"] });

const EXCLUDED = "#inspectorBody .nearest-excluded";

// Trees alone is a narrower set than Everything, so the default High Beach area has plenty it leaves out.
async function narrowToTrees(page) {
  await page.evaluate(() => setOverviewFilters(["trees"]));
  await waitForUiToSettle(page);
}

test.describe("Nearby excluded-results line", () => {
  test.beforeEach(async ({ page }) => {
    await setup(page);
  });

  test("a narrowed list ends with the count and a Show everything button that restores the full list at the top", async ({ page }) => {
    await narrowToTrees(page);
    const line = page.locator(EXCLUDED);
    await line.scrollIntoViewIfNeeded();
    await expect(line).toBeVisible();
    await expect(line).toContainText(/Excluded [\d,]+ results? that didn't match your filters\./);
    const button = line.getByRole("button", { name: /^Show everything, including [\d,]+ excluded results?$/ });
    await expect(button).toBeVisible();
    expect((await button.boundingBox()).height).toBeGreaterThanOrEqual(44);
    expect(await page.locator("#inspectorBody .nearest-list > li:last-child").evaluate((li) => li.classList.contains("nearest-excluded"))).toBe(true);
    const before = await page.locator("#inspectorBody .nearest-list > li:not(.nearest-excluded)").count();
    await button.focus();
    await page.keyboard.press("Enter");
    await expect(line).toHaveCount(0);
    expect(await page.evaluate(() => state.overviewFilters.length === everythingFilterKeys().length)).toBe(true);
    expect(await page.locator("#inspectorBody .nearest-list > li").count()).toBeGreaterThanOrEqual(before);
    expect(await page.locator(".inspector-scroll").evaluate((el) => el.scrollTop)).toBe(0);
    await expect.poll(() => page.evaluate(() => Boolean(document.activeElement && document.activeElement.closest("#inspectorBody .nearest-list > li")))).toBe(true);
    expect(await page.locator(".inspector-scroll").evaluate((el) => el.scrollTop)).toBe(0);
  });

  test("Show everything tapped with focus elsewhere resets the filters and leaves focus where it was", async ({ page }) => {
    await narrowToTrees(page);
    const line = page.locator(EXCLUDED);
    await line.scrollIntoViewIfNeeded();
    await expect(line).toBeVisible();
    // A pointer tap that never focused the button: focus rests on the document body.
    await page.evaluate(() => { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); });
    expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);
    await line.getByRole("button", { name: /^Show everything/ }).dispatchEvent("click");
    await expect(line).toHaveCount(0);
    expect(await page.evaluate(() => state.overviewFilters.length === everythingFilterKeys().length)).toBe(true);
    expect(await page.locator(".inspector-scroll").evaluate((el) => el.scrollTop)).toBe(0);
    // The deferred focus move (a timer) must not fire for a tap that had no focus on the button.
    await page.waitForTimeout(150);
    expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);
  });

  test("no excluded line when every category is on", async ({ page }) => {
    await page.evaluate(() => setOverviewFilters(everythingFilterKeys()));
    await waitForUiToSettle(page);
    await expect(page.locator("#inspectorBody .nearest-list")).toBeVisible();
    await expect(page.locator(EXCLUDED)).toHaveCount(0);
  });

  test("snapshot: nearby list foot, excluded results line", async ({ page }) => {
    await narrowToTrees(page);
    await page.locator(EXCLUDED).scrollIntoViewIfNeeded();
    await expect(page.locator(EXCLUDED)).toContainText("Excluded");
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("nearby-excluded-results.png");
  });
});
