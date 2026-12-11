// @ts-check
// Issue #684. The Nearby camera has one framing for a level phone and another for a pitched one;
// raising the phone through the pitch where tilt engages (12 degrees) must move the zoom and the
// "You" marker continuously, not step either of them in one frame.
const { test, expect } = require("@playwright/test");
const { setup } = require("./helpers");

const FOREST_LOCATION = { latitude: 51.6538, longitude: 0.0400, accuracy: 10 };

test.use({ geolocation: FOREST_LOCATION, permissions: ["geolocation"] });

/** Pitch values (degrees) swept across the tilt threshold, in 0.1 degree frames. */
const SWEEP = Array.from({ length: 31 }, (_, i) => Math.round((11 + i * 0.1) * 10) / 10);

/**
 * Raises the phone one pitch value per frame with nothing else changing, and returns the zoom and the
 * "You" marker's screen position the camera shows at each one. `live` keeps the compass sensor
 * reporting (so the scale deadband and ease are in play); otherwise it is quiet.
 */
async function sweepPitch(page, { live, heading }) {
  return page.evaluate(async ({ sweep, live, heading }) => {
    stopViewportAnimation();
    state.map3dEnabled = false;
    if (Number.isFinite(heading)) {
      state.compassHeadingTarget = heading;
      state.compassHeading = heading;
      state.renderedNavigationHeading = heading;
    } else {
      state.compassHeadingTarget = NaN;
      state.compassHeading = NaN;
      state.renderedNavigationHeading = null;
    }
    state.compassLastEventAt = live ? performance.now() : performance.now() - 60000;
    // Start from the level phone's settled framing, as a visitor raising it would.
    state.tiltBetaTarget = sweep[0];
    state.tiltBetaSmoothed = sweep[0];
    let still = 0;
    let lastScale = -1;
    for (let i = 0; i < 120 && still < 8; i += 1) {
      alignHeadingUpNavigationViewport({ force: true });
      draw();
      await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
      still = state.viewport.scale === lastScale ? still + 1 : 0;
      lastScale = state.viewport.scale;
    }
    const frames = [];
    for (const beta of sweep) {
      if (live) state.compassLastEventAt = performance.now();
      state.tiltBetaTarget = beta;
      state.tiltBetaSmoothed = beta;
      alignHeadingUpNavigationViewport();
      draw();
      await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
      const you = worldToScreenForOverlay(state.userLocation.point);
      frames.push({ beta, tilted: tiltActive(), scale: state.viewport.scale, x: you.x, y: you.y });
    }
    return frames;
  }, { sweep: SWEEP, live, heading });
}

for (const [label, opts] of [
  ["no compass heading, sensor quiet", { live: false, heading: undefined }],
  ["compass heading, sensor quiet", { live: false, heading: 40 }],
  ["compass heading, sensor live", { live: true, heading: 40 }],
]) {
  test(`raising the phone through the tilt threshold steps neither the zoom nor the You marker (${label})`, async ({ page }) => {
    await setup(page, "/nearby");
    await page.waitForFunction(() => state.userLocation && hasRealLocation());
    const frames = await sweepPitch(page, opts);
    expect(frames.some((f) => !f.tilted) && frames.some((f) => f.tilted), "the sweep crosses the tilt threshold").toBe(true);
    let worstScale = 0;
    let worstMarker = 0;
    for (let i = 1; i < frames.length; i += 1) {
      worstScale = Math.max(worstScale, Math.abs(frames[i].scale - frames[i - 1].scale) / frames[i - 1].scale);
      worstMarker = Math.max(worstMarker, Math.hypot(frames[i].x - frames[i - 1].x, frames[i].y - frames[i - 1].y));
    }
    // 0.1 degree of pitch per frame. The zoom's own 2% settle tolerance is the coarsest step it takes while
    // easing; a level-to-tilted switch used to land 3% to 7% and about 50px of marker in one frame.
    expect(worstScale, "zoom change in any one frame").toBeLessThan(0.025);
    expect(worstMarker, "You marker travel in any one frame (px)").toBeLessThan(3);
  });
}
