// @ts-check
// The developer `?tilt=` switch (spec/spec.md "3D tilt mode"): off by default, read once at boot, every value clamped.
// It exists to tune how the tilt feels on a real phone without a build, so it must change what is drawn when given,
// and change nothing when absent or unusable.
const { test, expect } = require("@playwright/test");
const { setup } = require("./helpers");

const FOREST_LOCATION = { latitude: 51.6538, longitude: 0.0400, accuracy: 10 };

test.use({ geolocation: FOREST_LOCATION, permissions: ["geolocation"] });

/** Holds the phone well past where the tilt reaches its cap, settles, and returns the camera angle that was drawn. */
async function drawnCapAfterLift(page) {
  await page.waitForFunction(() => state.userLocation && hasRealLocation());
  await page.evaluate(async () => {
    stopViewportAnimation();
    state.compassHeadingTarget = 0;
    state.compassHeading = 0;
    state.renderedNavigationHeading = 0;
    state.tiltBetaTarget = 85;
    state.tiltBetaSmoothed = 85;
    state.tiltLimitBounceSeconds = null;
    alignHeadingUpNavigationViewport({ force: true });
    draw();
    await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
  });
  return page.evaluate(() => state.renderedTiltRotateXDeg);
}

test("without ?tilt= the lifted phone reaches the shipped 70 degree cap", async ({ page }) => {
  await setup(page, "/nearby");
  expect(await drawnCapAfterLift(page)).toBeCloseTo(70, 3);
});

test("?tilt=cap:50 draws a lifted phone at 50 degrees", async ({ page }) => {
  await setup(page, "/nearby?tilt=cap:50");
  expect(await drawnCapAfterLift(page)).toBeCloseTo(50, 3);
});

test("a ?tilt= cap past the largest camera angle is held to it, and the other values take effect", async ({ page }) => {
  await setup(page, "/nearby?tilt=cap:200,beta:80,ease:0,rate:9");
  // cap is clamped to the 75 degree maximum the horizon is calibrated to; the cap angle is reached at 80 degrees of pitch.
  expect(await drawnCapAfterLift(page)).toBeCloseTo(75, 3);
  const halfway = await page.evaluate(() => {
    state.tiltBetaSmoothed = 46; // half way between the threshold and the tuned 80 degree limit, no ease-in
    return tiltRotateXDeg();
  });
  expect(halfway, "the tuned pitch limit and ease-in change the curve").toBeGreaterThan(30);
  expect(halfway).toBeLessThan(45);
});

test("unusable ?tilt= values fall back to the shipped tilt", async ({ page }) => {
  await setup(page, "/nearby?tilt=cap:abc,rate:,foo:3,beta:Infinity,ease");
  expect(await drawnCapAfterLift(page)).toBeCloseTo(70, 3);
});
