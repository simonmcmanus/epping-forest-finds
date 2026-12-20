/**
 * A launch URL that names a tree or a cow is applied again by boot once the data and the location fix
 * arrive. A reader who taps Nearby while that is still going on has left the launch screen for good: the
 * fix landing afterwards must not bring the tree or cow back (readerLeftLaunchScreen, js/app.js).
 */

const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, FIXTURE_TREE } = require("./helpers");

test.use({ geolocation: { latitude: 51.665, longitude: 0.045, accuracy: 10 }, permissions: ["geolocation"] });

async function waitForBootToFinish(page) {
  await page.waitForFunction(
    () => typeof routerBooting !== "undefined" && routerBooting === false && state.dataLoaded === true
  );
}

// A fix the test releases itself, so tapping Nearby is certain to come before it. Install on the launching page.
async function holdLocationFix(page) {
  await page.addInitScript(() => {
    const real = navigator.geolocation.getCurrentPosition.bind(navigator.geolocation);
    navigator.geolocation.getCurrentPosition = (ok, err, opts) => {
      window.releaseFix = () => real(ok, err, opts);
    };
  });
}

async function expectNearbyShown(page) {
  await expect(page.locator("#inspectorTitle")).toHaveText("Epping Forest Finds");
  expect(await page.evaluate(() => state.selected)).toBeNull();
}

async function tapNearbyDuringBootThenLand(page, launchPath, { opens }) {
  await skipOnboarding(page);
  await mockCowApi(page);
  await holdLocationFix(page);
  await page.goto(launchPath);
  await page.waitForFunction(() => state.dataLoaded === true && typeof releaseFix === "function");
  // The launch screen is open: the data has already resolved the deep link.
  await page.waitForFunction(opens);

  await page.locator("#nearbyToggle").click();
  await expectNearbyShown(page);

  await page.evaluate(() => releaseFix());
  await waitForBootToFinish(page);
  await page.waitForFunction(() => state.userLocation && !state.userLocation.isDefault);
  await expectNearbyShown(page);
  expect(new URL(page.url()).hash).toBe("");
}

test.describe("Tapping Nearby while a deep link is still starting up", () => {
  test("a #tree= launch is not reopened when the location fix lands afterwards", async ({ page }) => {
    await tapNearbyDuringBootThenLand(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`, { opens: () => state.selected?.type === "tree" });
  });

  test("a #cow= launch is not reopened when the location fix lands afterwards", async ({ page, context }) => {
    // A cow's address is derived from the live herd, so read it from an ordinary boot first.
    const probe = await context.newPage();
    await skipOnboarding(probe);
    await mockCowApi(probe);
    await probe.goto("/nearby");
    await probe.waitForFunction(() => state.dataLoaded === true && state.cows.length > 0);
    const key = await probe.evaluate(() => cowKey(state.cows[0]));
    await probe.close();

    await tapNearbyDuringBootThenLand(page, `/nearby#cow=${encodeURIComponent(key)}`, { opens: () => state.selected?.type === "cow" });
  });
});
