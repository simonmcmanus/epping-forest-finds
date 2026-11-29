/**
 * A place the reader is viewing stays selected across a restart. Reloading /find/<slug>/ or
 * /nearby#place=<key> (the app restarting after an update) must land back on that place, not on the
 * Nearby list.
 */

const { test, expect } = require("@playwright/test");
const path = require("node:path");
const { generate: generateBusinessPages } = require("../../scripts/generate-business-pages.js");
const { skipOnboarding, mockCowApi, denyGeolocationUnlessGranted } = require("./helpers");

// The /find/<slug>/ pages are gitignored build output and CI's e2e job does not build, so generate
// them (same as 30-find-pages). One worker, so none reads a page while another rewrites it.
test.describe.configure({ mode: "default" });
test.beforeAll(() => generateBusinessPages(path.join(__dirname, "..", "..")));

const PLACE_NAME = "The Foresters Arms";

async function waitForBootToFinish(page) {
  await page.waitForFunction(
    () => typeof routerBooting !== "undefined" && routerBooting === false && state.dataLoaded === true
  );
}

async function expectPlaceShown(page) {
  await expect(page.locator("#inspectorTitle")).toHaveText(PLACE_NAME);
  await expect(page.locator("#inspectorBody > .place-detail")).toBeVisible();
}

// fixDelayMs: null means no fix at all (denied); otherwise the fix arrives that long after the
// request, so the same journey is covered when the fix lands before and after the map data does.
for (const fixDelayMs of [null, 0, 2500]) {
  const located = fixDelayMs !== null;
  test.describe(located ? `with a location fix after ${fixDelayMs}ms` : "without a location fix", () => {
    if (located) {
      test.use({
        permissions: ["geolocation"],
        geolocation: { latitude: 51.6592, longitude: 0.0626 },
      });
    }

    test.beforeEach(async ({ page }) => {
      await skipOnboarding(page);
      await mockCowApi(page);
      await denyGeolocationUnlessGranted(page);
      if (located) {
        await page.addInitScript((delay) => {
          const real = navigator.geolocation.getCurrentPosition.bind(navigator.geolocation);
          navigator.geolocation.getCurrentPosition = (ok, err, opts) => setTimeout(() => real(ok, err, opts), delay);
        }, fixDelayMs);
      }
    });

    test("reloading /find/<slug>/ keeps the place open", async ({ page }) => {
      await page.goto("/find/the-foresters-arms/");
      await waitForBootToFinish(page);
      await expectPlaceShown(page);

      await page.reload();
      await waitForBootToFinish(page);
      await expectPlaceShown(page);
      expect(new URL(page.url()).pathname).toMatch(/^\/find\/the-foresters-arms\/?$/);
    });

    test("a place opened from inside the app is still open after a reload", async ({ page }) => {
      await page.goto("/nearby");
      await waitForBootToFinish(page);
      await page.evaluate(() => navigateInApp("/find/the-foresters-arms/"));
      await expectPlaceShown(page);
      const openUrl = new URL(page.url()).pathname;

      await page.reload();
      await waitForBootToFinish(page);
      expect(new URL(page.url()).pathname).toBe(openUrl);
      await expectPlaceShown(page);
    });

    test("reloading /nearby#place=<key> keeps the place open", async ({ page }) => {
      await page.goto("/find/the-foresters-arms/");
      await waitForBootToFinish(page);
      const hashKey = await page.evaluate(() => placeHashKey(findPlaceByFindSlug("the-foresters-arms")));
      await page.goto(`/nearby#place=${hashKey}`);
      await waitForBootToFinish(page);
      await expectPlaceShown(page);

      await page.reload();
      await waitForBootToFinish(page);
      await expectPlaceShown(page);
    });
  });
}
