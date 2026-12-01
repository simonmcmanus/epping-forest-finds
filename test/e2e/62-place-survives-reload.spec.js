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

async function delayPlaceData(page, ms) {
  await page.route("**/data/local-landmarks-*.geojson", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, ms));
    await route.continue();
  });
}

// fixDelayMs: null means no fix at all (denied); otherwise the fix arrives that long after the
// request. placesDelayMs holds the landmark data back by that long (the places are what name a
// /find/<slug>/ place), so a fix of 0ms lands well before the data that resolves the place does.
const SCENARIOS = [
  { title: "without a location fix", fixDelayMs: null, placesDelayMs: 0 },
  { title: "with a location fix after 0ms", fixDelayMs: 0, placesDelayMs: 0 },
  { title: "with a location fix after 0ms and slow place data", fixDelayMs: 0, placesDelayMs: 1500 },
  { title: "with a location fix after 2500ms", fixDelayMs: 2500, placesDelayMs: 0 },
];
for (const { title, fixDelayMs, placesDelayMs } of SCENARIOS) {
  const located = fixDelayMs !== null;
  test.describe(title, () => {
    if (located) {
      test.use({
        permissions: ["geolocation"],
        geolocation: { latitude: 51.6592, longitude: 0.0626 },
      });
    }
    if (placesDelayMs) test.use({ serviceWorkers: "block" });

    test.beforeEach(async ({ page }) => {
      await skipOnboarding(page);
      await mockCowApi(page);
      await denyGeolocationUnlessGranted(page);
      if (placesDelayMs) await delayPlaceData(page, placesDelayMs);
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
      // Boot ends without waiting for every place file, and a place the data has not named yet cannot be
      // opened (nor could the reader tap it): open it once it is on the map.
      await page.waitForFunction(() => Boolean(findPlaceByFindSlug("the-foresters-arms")));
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

// A fix the test releases itself, so a tap on Nearby is certain to come first. Install it on the page that
// makes the launch under test.
async function holdLocationFix(page) {
  await page.addInitScript(() => {
    const real = navigator.geolocation.getCurrentPosition.bind(navigator.geolocation);
    navigator.geolocation.getCurrentPosition = (ok, err, opts) => {
      window.releaseFix = () => real(ok, err, opts);
    };
  });
}

test.describe("leaving the place while the first location fix is still on its way", () => {
  test.use({
    permissions: ["geolocation"],
    geolocation: { latitude: 51.6592, longitude: 0.0626 },
  });

  const LAUNCHES = [
    { title: "/find/<slug>/", url: async () => "/find/the-foresters-arms/" },
    {
      title: "/nearby#place=<key>",
      url: async (page) => {
        await page.goto("/find/the-foresters-arms/");
        await waitForBootToFinish(page);
        const hashKey = await page.evaluate(() => placeHashKey(findPlaceByFindSlug("the-foresters-arms")));
        return `/nearby#place=${hashKey}`;
      },
    },
  ];
  for (const launch of LAUNCHES) {
    test(`tapping Nearby before the fix arrives is not undone when the fix lands (${launch.title})`, async ({ page, context }) => {
      await skipOnboarding(page);
      await mockCowApi(page);
      await denyGeolocationUnlessGranted(page);
      const launchUrl = await launch.url(page);
      const launchPage = await context.newPage();
      await skipOnboarding(launchPage);
      await mockCowApi(launchPage);
      await denyGeolocationUnlessGranted(launchPage);
      await holdLocationFix(launchPage);
      await launchPage.goto(launchUrl);
      await launchPage.waitForFunction(() => state.dataLoaded === true && typeof releaseFix === "function");
      await expectPlaceShown(launchPage);

      await launchPage.locator("#nearbyToggle").click();
      await expect(launchPage.locator("#inspectorTitle")).toHaveText("Nearby");

      await launchPage.evaluate(() => releaseFix());
      await waitForBootToFinish(launchPage);
      await launchPage.waitForFunction(() => state.userLocation && !state.userLocation.isDefault);
      await expect(launchPage.locator("#inspectorTitle")).toHaveText("Nearby");
      await expect(launchPage.locator("#inspectorBody > .place-detail")).toHaveCount(0);
      expect(new URL(launchPage.url()).pathname).toBe("/nearby");
      expect(new URL(launchPage.url()).hash).toBe("");
    });
  }
});
