// @ts-check
const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap } = require("./helpers");

const FOREST_LOCATION = { latitude: 51.6538, longitude: 0.0400, accuracy: 10 };

// Tilting the phone from flat to upright must carry the "You" dot smoothly down the screen,
// ending near the bottom of the map with a small margin -- in the shipped build, where full 3D
// is off and only the gentle tilt range is offered.
test.describe("tilt: the You dot descends as the phone is raised", () => {
  test.use({ geolocation: FOREST_LOCATION, permissions: ["geolocation"] });

  test.beforeEach(async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await gotoAndWaitForMap(page);
    await page.evaluate(() => {
      const gate = document.getElementById("locationGate");
      if (gate && !gate.hidden) gate.hidden = true;
    });
  });

  test("You dot moves monotonically and smoothly to the bottom margin at upright", async ({ page }) => {
    const result = await page.evaluate(async () => {
      state.nearbyAnchor = null;
      state.compassHeadingTarget = 0;
      state.compassHeading = 0;
      state.renderedNavigationHeading = 0;
      const rows = [];
      // Settle the flat heading-up camera first so the first sample is the true flat position.
      state.tiltBetaTarget = 0;
      state.tiltBetaSmoothed = 0;
      for (let settle = 0; settle < 3; settle += 1) {
        state.compassLastEventAt = performance.now();
        alignHeadingUpNavigationViewport({ force: true });
        draw();
        await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
      }
      for (let beta = 0; beta <= 60; beta += 5) {
        state.compassLastEventAt = performance.now();
        state.tiltBetaTarget = beta;
        state.tiltBetaSmoothed = beta;
        alignHeadingUpNavigationViewport({ force: true });
        draw();
        await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
        const rect = bestVisibleCanvasRect();
        const dpr = pixelRatio();
        const you = worldToScreen(state.userLocation.point);
        rows.push({ beta, fraction: (you.y / dpr - rect.y / dpr) / (rect.height / dpr) });
      }
      return rows;
    });

    // Below the tilt threshold the camera is the untilted one (where the map was left), so the
    // smooth ramp is asserted from the first tilted sample on.
    for (let i = 1; i < result.length; i += 1) {
      if (result[i].beta <= 15) continue;
      const step = result[i].fraction - result[i - 1].fraction;
      expect(step, `beta ${result[i].beta}`).toBeGreaterThanOrEqual(-0.001);
      expect(step, `beta ${result[i].beta} jump`).toBeLessThan(0.12);
    }
    expect(result[0].fraction).toBeLessThan(0.6);
    expect(result.find((r) => r.beta === 15).fraction).toBeLessThan(0.6);
    const upright = result[result.length - 1].fraction;
    expect(upright).toBeGreaterThan(0.88);
    expect(upright).toBeLessThan(0.97);
  });

  // With full 3D off (the shipped build) and no browse anchor, the You pivot sits low on the
  // screen, so the camera must still frame the ring at a useful size rather than collapsing the
  // zoom as the phone is raised. Measured on the viewport scale, flat against upright.
  test("the Nearby zoom does not collapse as the phone is raised (3D off, no anchor)", async ({ page }) => {
    const scales = await page.evaluate(async () => {
      state.nearbyAnchor = null;
      state.compassHeadingTarget = 0;
      state.compassHeading = 0;
      state.renderedNavigationHeading = 0;
      const out = {};
      for (const beta of [0, 60]) {
        state.tiltBetaTarget = beta;
        state.tiltBetaSmoothed = beta;
        for (let settle = 0; settle < 4; settle += 1) {
          state.compassLastEventAt = performance.now();
          alignHeadingUpNavigationViewport({ force: true });
          draw();
          await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
        }
        out[beta] = state.viewport.scale;
      }
      return out;
    });
    expect(scales[60], 'upright scale against flat').toBeGreaterThanOrEqual(scales[0]);
  });

  // The zoom must rise continuously with the tilt: a fit that holds for a few degrees and then
  // jumps reads as the map stuttering. Samples every degree from the start of the tilt to upright.
  test("the Nearby zoom eases up with the tilt rather than holding and jumping", async ({ page }) => {
    const scales = await page.evaluate(async () => {
      state.nearbyAnchor = null;
      state.compassHeadingTarget = 0;
      state.compassHeading = 0;
      state.renderedNavigationHeading = 0;
      const out = [];
      for (let beta = 14; beta <= 60; beta += 1) {
        state.tiltBetaTarget = beta;
        state.tiltBetaSmoothed = beta;
        state.compassLastEventAt = performance.now();
        alignHeadingUpNavigationViewport({ force: true });
        draw();
        await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
        out.push(state.viewport.scale);
      }
      return out;
    });
    let heldRun = 0;
    for (let i = 1; i < scales.length; i += 1) {
      expect(scales[i], `beta ${14 + i} zoom eases out`).toBeGreaterThanOrEqual(scales[i - 1] - 1);
      heldRun = scales[i] === scales[i - 1] ? heldRun + 1 : 0;
      expect(heldRun, `beta ${14 + i} zoom held for more than a degree`).toBeLessThanOrEqual(1);
    }
  });
});
