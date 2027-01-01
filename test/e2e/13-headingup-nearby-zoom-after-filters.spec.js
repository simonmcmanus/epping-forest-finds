// @ts-check
// Heading-up on a phone with location and compass (issue #60): opening Map setup and tapping Nearby straight
// away, or after closing it, brings the tight nearby foraging framing back and it stays there. The dedicated
// Nearby tab opens the panel, so the camera must fit its settled open footprint (not the folded Explore sheet).
const { test, expect } = require("@playwright/test");
const { setup, waitForUiToSettle, openMapSetup } = require("./helpers");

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

/** The tap's framing is the open panel's own: fitting again, once the panel has come to rest, changes nothing. */
async function expectOpenFraming(page, label, { setupStillOpen = false } = {}) {
  // The second case deliberately calls the button behind the modal in JS, as a stress test.
  // The actual dialog remains open and owns the filter route until dismissed.
  if (setupStillOpen) {
    await expect(page).toHaveURL(/\/nearby\/filter(?:\?.*)?$/);
    await expect(page.locator("#onboardingOverlay")).toBeVisible();
  } else {
    await expect(page).toHaveURL(/\/nearby(?:\?.*)?$/);
    await expect(page.locator("#nearbyToggle")).toHaveAttribute("aria-current", "page");
  }
  await expect(page.locator("#inspector")).not.toHaveClass(/\bminimized\b/);
  const landed = await scale(page);
  await page.evaluate(() => Promise.all(document.getElementById("inspector").getAnimations().map((animation) => animation.finished)));
  await page.evaluate(() => { resizeCanvas(); alignHeadingUpNavigationViewport({ force: true }); });
  const opened = await scale(page);
  expect(Math.abs(landed - opened) / opened, label).toBeLessThan(0.02);
}

test("heading-up: returning to Nearby from Map setup re-fits the tight nearby zoom", async ({ page }) => {
  await enterHeadingUpNearby(page);

  await openMapSetup(page);
  await expect(page.locator("#onboardingOverlay")).toBeVisible();
  await waitForCameraStill(page);
  await page.keyboard.press("Escape");
  await expect(page.locator("#onboardingOverlay")).toBeHidden();
  await page.click("#nearbyToggle");
  await waitForCameraStill(page);

  await expectOpenFraming(page, "Nearby zoom after Map setup fits the open panel");
});

test("heading-up: tapping Nearby straight after opening Map setup keeps the tight nearby zoom", async ({ page }) => {
  await enterHeadingUpNearby(page);

  await openMapSetup(page);
  await page.waitForTimeout(150);
  await page.evaluate(() => document.getElementById("nearbyToggle").click());
  await waitForCameraStill(page);

  await expectOpenFraming(page, "Nearby zoom after a quick Map setup visit fits the open panel", { setupStillOpen: true });
});
