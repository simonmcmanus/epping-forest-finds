const { test, expect } = require("@playwright/test");
const {
  setup, skipOnboarding, mockCowApi, gotoAndWaitForMap, FIXTURE_TREE, waitForFrames, waitForCameraStill, waitForUiToSettle,
} = require("./helpers");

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

  test.describe("the first reveal of the map", () => {
    // Every distinct framing the camera holds on a painted frame once boot has an origin to frame.
    const recordCamera = (page) => page.addInitScript(() => {
      window.__framings = [];
      const sample = () => {
        try {
          if (state.userLocation) {
            const { scale, tx, ty } = state.viewport;
            const last = window.__framings[window.__framings.length - 1];
            if (!last || Math.abs(last.scale / scale - 1) > 1e-6 || Math.abs(last.tx - tx) > 0.5 || Math.abs(last.ty - ty) > 0.5) {
              window.__framings.push({ scale, tx, ty });
            }
          }
        } catch { /* the app's scripts have not run yet */ }
        requestAnimationFrame(sample);
      };
      requestAnimationFrame(sample);
    });
    const boot = async (page, path, reducedMotion) => {
      await page.emulateMedia({ reducedMotion });
      await skipOnboarding(page);
      await mockCowApi(page);
      await recordCamera(page);
      await gotoAndWaitForMap(page, path);
      await waitForCameraStill(page);
      return page.evaluate(() => window.__framings);
    };

    // The plain map, a shared place (no location to guide from) and a screen that holds the camera.
    for (const path of ["/nearby", `/nearby#tree=${FIXTURE_TREE.hashKey}`, "/nearby/filter"]) {
      test(`opens ${path} on its final framing with no camera movement, the same framing as with motion on`, async ({ page, context }) => {
        const still = await boot(page, path, "reduce");
        const movingPage = await context.newPage();
        const moving = await boot(movingPage, path, "no-preference");

        expect(still).toHaveLength(1);
        expect(moving.length).toBeGreaterThan(1);
        const end = moving[moving.length - 1];
        expect(still[0].scale / end.scale).toBeCloseTo(1, 3);
        expect(Math.abs(still[0].tx - end.tx)).toBeLessThan(1);
        expect(Math.abs(still[0].ty - end.ty)).toBeLessThan(1);
      });
    }
  });
});
