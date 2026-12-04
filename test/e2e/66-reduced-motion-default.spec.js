const { test, expect } = require("@playwright/test");
const { setup, FIXTURE_TREE, waitForFrames, waitForUiToSettle } = require("./helpers");

// The suite's default context carries the reduced-motion preference, so screenshots and ordinary
// assertions see the stationary artwork. Playwright only honours the preference when it reaches the
// browser context (`use.contextOptions`); a bare `use.reducedMotion` is ignored without a warning,
// which once left every screenshot frozen at a different phase of the selected tree's icon motion.
const reducedMotionPreferred = (page) => page.evaluate(() => matchMedia("(prefers-reduced-motion: reduce)").matches);

test.describe("Reduced motion in the default test context", () => {
  test("the app runs with the reduced-motion preference on", async ({ page }) => {
    await setup(page);
    expect(await reducedMotionPreferred(page)).toBe(true);
  });

  test("a selected tree's sheet header shows its plain artwork, not an animated canvas", async ({ page }) => {
    await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
    await waitForUiToSettle(page);
    // Give the selected icon's motion every chance to swap the image for a canvas before asserting it did not.
    await waitForFrames(page, 10);
    const header = page.locator("#inspector #inspectorTitleEmoji");
    await expect(header.locator("img")).toBeVisible();
    await expect(header.locator("img")).toHaveAttribute("src", /data\/icons\/trees\/oak\.png$/);
    await expect(header.locator("canvas:visible")).toHaveCount(0);
  });

  test.describe("a motion scenario that opts in", () => {
    test.use({ contextOptions: { reducedMotion: "no-preference" } });

    test("the opt-in turns the preference off and animates the selected tree's header artwork", async ({ page }) => {
      await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
      expect(await reducedMotionPreferred(page)).toBe(false);
      const header = page.locator("#inspector #inspectorTitleEmoji");
      await expect(header.locator("canvas")).toBeVisible();
      await expect(header.locator("img")).toBeHidden();
    });
  });
});
