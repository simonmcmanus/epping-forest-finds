// @ts-check
// Heading-up on a phone with location and compass (issue #60): opening Filters and tapping Nearby straight
// away, or after closing it, brings the tight nearby foraging framing back and it stays there.
const { test, expect } = require("@playwright/test");
const { setup, waitForUiToSettle } = require("./helpers");

const FOREST_LOCATION = { latitude: 51.6538, longitude: 0.0400, accuracy: 10 };

test.use({ geolocation: FOREST_LOCATION, permissions: ["geolocation"] });
test.beforeEach(async ({ page }) => { await page.emulateMedia({ reducedMotion: "no-preference" }); });

async function waitForCameraStill(page) {
  await page.waitForFunction(() => {
    const v = state.viewport;
    const key = `${v.scale.toFixed(5)}|${v.tx.toFixed(1)}|${v.ty.toFixed(1)}`;
    if (window.__stillKey === key && state.viewportAnimationTo == null) window.__stillRuns = (window.__stillRuns || 0) + 1;
    else { window.__stillKey = key; window.__stillRuns = 0; }
    return window.__stillRuns >= 20;
  }, null, { polling: "raf", timeout: 15000 });
}

const scale = (page) => page.evaluate(() => state.viewport.scale);

/** Heading-up nearby with a live compass and the 3D tilt on, settled on the first Nearby framing. */
async function enterHeadingUpNearby(page) {
  await setup(page, "/nearby");
  await page.evaluate(() => {
    state.compassHeadingTarget = 40;
    state.compassHeading = 40;
    state.renderedNavigationHeading = 40;
    window.__keepCompassFresh = setInterval(() => { state.compassLastEventAt = performance.now(); }, 50);
    state.compassLastEventAt = performance.now();
    startCompassSmoothing();
    state.map3dEnabled = true;
    state.tiltBetaTarget = 60;
    state.tiltBetaSmoothed = 60;
  });
  await waitForUiToSettle(page);
  await page.evaluate(() => goToInitialView());
  await waitForCameraStill(page);
  return scale(page);
}

function expectSameZoom(actual, expected, label) {
  expect(Math.abs(actual - expected) / expected, label).toBeLessThan(0.02);
}

test("heading-up: returning to Nearby from Filters re-fits the tight nearby zoom", async ({ page }) => {
  const nearbyScale = await enterHeadingUpNearby(page);

  await page.click("#filterToggle");
  await expect(page.locator("#onboardingOverlay")).toBeVisible();
  await waitForCameraStill(page);
  await page.keyboard.press("Escape");
  await expect(page.locator("#onboardingOverlay")).toBeHidden();
  await page.click("#nearbyToggle");
  await waitForCameraStill(page);

  expectSameZoom(await scale(page), nearbyScale, "Nearby zoom after Filters matches the first Nearby framing");
});

test("heading-up: tapping Nearby straight after opening Filters keeps the tight nearby zoom", async ({ page }) => {
  const nearbyScale = await enterHeadingUpNearby(page);

  await page.evaluate(() => document.getElementById("filterToggle").click());
  await page.waitForTimeout(150);
  await page.evaluate(() => document.getElementById("nearbyToggle").click());
  await waitForCameraStill(page);

  expectSameZoom(await scale(page), nearbyScale, "Nearby zoom after a quick Filters visit matches the first Nearby framing");
});
