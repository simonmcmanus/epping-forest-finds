// @ts-check
const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, tapCanvasPoint, setup } = require("./helpers");

// A GPS fix inside Epping Forest
const FOREST_LOCATION = { latitude: 51.6538, longitude: 0.0400, accuracy: 10 };

// The full tilt range the device orientation handler can produce: flat, through the
// activation threshold, to the maximum 3D angle.
const TILT_SWEEP = [0, 12, 20, 30, 40, 50, 60, 70, 80, 85];

/**
 * Put the app into heading-up mode at a given tilt, then draw and settle a frame.
 * Drives the same state the compass/orientation handlers write, so this exercises the
 * real projection rather than a test-only path.
 */
async function tiltTo(page, beta) {
  await page.evaluate(async (b) => {
    state.compassHeadingTarget = 0;
    state.compassHeading = 0;
    state.renderedNavigationHeading = 0;
    state.compassLastEventAt = performance.now();
    state.tiltBetaTarget = b;
    state.tiltBetaSmoothed = b;
    alignHeadingUpNavigationViewport();
    draw();
    await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
  }, beta);
}

/**
 * tiltTo, then settle the camera on the fit this tilt angle actually asks for.
 *
 * Deliberately separate from tiltTo rather than folded into it: every other test in this file
 * measures pixels the camera has already painted, and moving that camera changes what they are
 * looking at -- folding the settle into the shared helper broke the dimming-edge measurement on
 * a phone viewport. Only a test whose subject *is* the fit wants this.
 *
 * `stopViewportAnimation()` because a boot reveal still in flight keeps moving the viewport out
 * from under the measurement; `force: true` because resolveHeadingUpTargetScale otherwise eases
 * the scale in over about a second while the compass sensor reads as live (it does here --
 * compassLastEventAt is set in tiltTo), so an un-forced call leaves the viewport a fraction of
 * the way there and the measurement reads the ease rather than the camera, differently each run
 * depending on how loaded the machine is. The align/draw pair repeats because
 * prepareCanvasForDraw can still adjust the fit on the first draw after a tilt change.
 */
async function tiltToSettled(page, beta) {
  await tiltTo(page, beta);
  await page.evaluate(async () => {
    stopViewportAnimation();
    for (let i = 0; i < 3; i += 1) {
      alignHeadingUpNavigationViewport({ force: true });
      draw();
    }
    await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
  });
  // Settled means still: the canvas stays at its capped resolution until the camera has been
  // still for MOTION_STILL_MS, so wait for that restore before anything measures the frame.
  await expect.poll(() => page.evaluate(() => state.canvasMotion.capped)).toBe(false);
}

/**
 * Freeze the page's clock so a test steps time itself. The camera's zoom reads elapsed time (a recorded fit pitch
 * counts as the phone still moving for HEADING_UP_SCALE_TILT_FIT_FRESH_MS, the pitch spring and the zoom ease
 * integrate per frame), so a test that measures the zoom through a lift gets a different answer on a machine slow
 * enough to stretch a frame or a step, and that is load, not behaviour.
 */
async function freezeClock(page) {
  await page.clock.install();
  await page.clock.pauseAt(new Date(Date.now() + 1000));
}

/**
 * One degree of a lift on the frozen clock: the phone is at `beta` with the compass live, the camera is fitted for it
 * (forced, as tiltToSettled does, so the scale is the fit's and not a part-way ease), and 50 fake milliseconds pass
 * before the next degree, as they would while someone lifts a phone steadily. Needs freezeClock first.
 */
async function liftStepOnClock(page, beta) {
  await page.evaluate((b) => {
    state.compassHeadingTarget = 0;
    state.compassHeading = 0;
    state.renderedNavigationHeading = 0;
    state.compassLastEventAt = performance.now();
    state.tiltBetaTarget = b;
    state.tiltBetaSmoothed = b;
    stopViewportAnimation();
    for (let i = 0; i < 4; i += 1) {
      alignHeadingUpNavigationViewport({ force: i > 0 });
      draw();
    }
  }, beta);
  await page.clock.runFor(50);
}

test.describe("3D tilt view", () => {
  test.use({ geolocation: FOREST_LOCATION, permissions: ["geolocation"] });

  test.beforeEach(async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await gotoAndWaitForMap(page);
    // Boot hands its one-shot fix over to a location watch, and the watch's first callback lands a moment later:
    // it replaces the user's location and starts its own 200ms refit. A test that sets up its own location or
    // camera while that is still pending has it rewritten mid-measurement (the entry tests read a pitch that was
    // already eased in; the lift tests read a refit as a zoom change). Wait for it, and for its refit to land.
    await page.waitForFunction(() => state.lastLocationUpdateAt != null);
    await page.waitForFunction(() => state.viewportAnimationFrame == null);
    // Full 3D is never offered to users, so this file switches its code path on directly.
    await page.evaluate(() => {
      state.map3dEnabled = true;
      const gate = document.getElementById("locationGate");
      if (gate && !gate.hidden) gate.hidden = true;
    });
  });

  for (const full3d of [false, true]) {
    test(`entering ${full3d ? "full 3D" : "gentle tilt"} after location arrives eases from the flat map`, async ({ page }) => {
      const result = await page.evaluate(async ({ location, full3d }) => {
        stopViewportAnimation();
        state.map3dEnabled = full3d;
        applyDefaultLocation();
        state.compassHeading = null;
        state.compassHeadingTarget = null;
        const event = new Event("deviceorientation");
        event.beta = 60;
        window.dispatchEvent(event);
        // Let pitch settle while the location gate still keeps the map flat.
        while (Math.abs(state.tiltBetaSmoothed - 60) > 0.1) {
          await new Promise(requestAnimationFrame);
        }
        draw();
        const before = state.renderedTiltRotateXDeg;
        applyLocationFix({ coords: location });
        draw();
        const entry = state.renderedTiltRotateXDeg;
        const samples = [];
        for (let frame = 0; frame < 30; frame += 1) {
          await new Promise(requestAnimationFrame);
          samples.push(state.renderedTiltRotateXDeg);
        }
        return { before, entry, samples };
      }, { location: FOREST_LOCATION, full3d });

      expect(result.before).toBe(0);
      expect(result.entry, "the first real fix must not jump to the settled pitch").toBe(0);
      expect(result.samples.some(angle => angle > 0 && angle < 20), "paint intermediate camera angles").toBe(true);
      expect(result.samples.at(-1), "continue toward the raised-phone view").toBeGreaterThan(20);
    });
  }

  test("tilting the map leaves the user where a fresh heading-up fit puts them", async ({ page }) => {
    // Tilting solves the heading-up fit, then the canvas can change its visible origin. A fit
    // solved against the old origin is stale until the next compass reading, so the user's
    // marker would sit away from where the same fit lands when run again. A settled fit is
    // stable: refitting it must not move the user relative to the visible map.
    const userInVisibleMap = () => page.evaluate(() => {
      const rect = visibleCanvasRect();
      const user = worldToScreen(state.userLocation.point);
      return { x: user.x - rect.x, y: user.y - rect.y };
    });

    await tiltTo(page, 55);
    const afterTilt = await userInVisibleMap();
    await page.evaluate(() => {
      alignHeadingUpNavigationViewport({ force: true });
      draw();
    });
    const afterRefit = await userInVisibleMap();

    expect(Math.abs(afterTilt.x - afterRefit.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(afterTilt.y - afterRefit.y)).toBeLessThanOrEqual(1);
  });

  test("responds to a phone pitch even before a compass heading is available", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "mobile", "Device orientation is only exercised in the mobile project");

    const result = await page.evaluate(async () => {
      state.compassHeading = null;
      state.compassHeadingTarget = null;
      state.compassLastEventAt = null;
      state.tiltBetaTarget = 0;
      state.tiltBetaSmoothed = 0;

      const event = new Event("deviceorientation");
      event.alpha = null;
      event.beta = 55;
      event.gamma = 0;
      window.dispatchEvent(event);

      for (let frame = 0; frame < 18; frame += 1) {
        await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
      }
      return {
        target: state.tiltBetaTarget,
        smoothed: state.tiltBetaSmoothed,
        active: tiltActive(),
        rendered: state.renderedTiltRotateXDeg,
      };
    });

    expect(result.target).toBe(55);
    expect(result.smoothed, "pitch should ease even while heading is unavailable").toBeGreaterThan(20);
    expect(result.active, "the lifted-phone 3D view should not wait for a compass heading").toBe(true);
    expect(result.rendered, "the map should be repainted at a tilted angle").toBeGreaterThan(0);
  });

  test("raising the phone one degree at a time through the ease-out of flat never zooms the map back out", async ({ page }) => {
    // Lifting the phone out of flat eases the tilt in gently; the zoom that comes with it must keep
    // up, or the map zooms out a little just past the threshold before zooming in.
    await freezeClock(page);
    await liftStepOnClock(page, 10);
    let previous = (await page.evaluate(() => state.viewport.scale));
    const ratios = [];
    for (let beta = 11; beta <= 30; beta += 1) {
      await liftStepOnClock(page, beta);
      const scale = await page.evaluate(() => state.viewport.scale);
      ratios.push(`${beta}:${(scale / previous).toFixed(4)}`);
      expect(scale, `beta=${beta}: zoom must not fall as the phone rises (${ratios.join(" ")})`).toBeGreaterThanOrEqual(previous * 0.999);
      previous = scale;
    }
  });

  test("the fit itself, with no hold applied, never zooms out as the phone rises through the ease-out of flat", async ({ page }, testInfo) => {
    // The camera holds a scale inside a 2% settle tolerance, which hides a small dip in the fit it is asked for: the
    // unfixed dip is about 2.4% on a desktop viewport (so the held-scale test above caught it there) but only about
    // 1.1% on a phone-shaped one, inside that tolerance, so it passed on the unfixed code. So measure the fit, not the held scale: handing the camera a scale far past the fit makes
    // resolveHeadingUpTargetScale land exactly on it, every degree.
    const fits = [];
    for (let beta = 10; beta <= 30; beta += 1) {
      await tiltToSettled(page, beta);
      await page.evaluate(async () => {
        for (let i = 0; i < 3; i += 1) {
          state.viewport.scale *= 2;
          alignHeadingUpNavigationViewport({ force: true });
          draw();
        }
        await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
      });
      fits.push(await page.evaluate(() => state.viewport.scale));
    }
    let peak = fits[0];
    let worstFall = 0;
    let worstAt = 10;
    fits.forEach((fit, i) => {
      peak = Math.max(peak, fit);
      if (1 - fit / peak > worstFall) { worstFall = 1 - fit / peak; worstAt = 10 + i; }
    });
    // What the fit still dips today (about 0.4% on a phone, 1.1% on desktop, absorbed by the camera's 2% hold) is
    // allowed; the unfixed 1.1% on a phone and 2.4% on desktop are not.
    const allowed = testInfo.project.name === "mobile" ? 0.007 : 0.015;
    expect(worstFall, `fit fell ${(worstFall * 100).toFixed(2)}% below its peak at beta ${worstAt} (${fits.map(Math.round).join(" ")})`).toBeLessThan(allowed);
    expect(fits[fits.length - 1], "and the lift does zoom in").toBeGreaterThan(fits[0] * 1.1);
  });

  test("a live compass lift zooms in as the phone rises instead of holding the zoom and then gliding", async ({ page }) => {
    // The 13% hold that guards a walking heading against jitter must not govern a phone that is actually being
    // lifted: with the compass events arriving, the zoom follows the pitch in small steps and never zooms out.
    await tiltToSettled(page, 10);
    // The lift is stepped on a fake clock, one 33ms frame per step, so every run sees identical frames. On the real
    // clock a loaded machine stretches frames to 40-400ms; the pitch spring and the zoom ease each integrate a
    // clamped step per frame, so they fall behind a lift timed in real seconds by different amounts, and the zoom
    // measured at 25 degrees (the thing asserted) shifted with how slow the frames were, not with the behaviour.
    await freezeClock(page);
    const FRAME_MS = 33;
    await page.evaluate(() => {
      state.compassHeadingTarget = 40;
      state.compassHeading = 40;
      state.renderedNavigationHeading = 40;
    });
    // One round trip per frame: each call reads the frame the previous step painted, then sets the next input.
    const FRAME_COUNT = 60;
    const readAndLift = (seconds) => page.evaluate((s) => {
      const seen = { beta: state.tiltBetaSmoothed, scale: state.viewport.scale };
      state.compassLastEventAt = performance.now();
      state.tiltBetaTarget = Math.min(40, 10 + 20 * s); // a 1.5 second lift from 10 to 40 degrees
      startCompassSmoothing();
      return seen;
    }, seconds);
    const frames = [];
    for (let i = 0; i <= FRAME_COUNT; i += 1) {
      const seen = await readAndLift((i * FRAME_MS) / 1000);
      if (i > 0) frames.push(seen);
      await page.clock.runFor(FRAME_MS);
    }
    const start = frames[0].scale;
    const end = frames[frames.length - 1].scale;
    const at = (beta) => frames.find((frame) => frame.beta >= beta)?.scale ?? end;
    let worstStep = 0;
    let falls = 0;
    for (let i = 1; i < frames.length; i += 1) {
      worstStep = Math.max(worstStep, frames[i].scale / frames[i - 1].scale - 1);
      if (frames[i].scale < frames[i - 1].scale * 0.999) falls += 1;
    }
    const label = [20, 25, 30, 35].map((beta) => `${beta}:${(at(beta) / start).toFixed(3)}`).join(" ");
    expect(falls, `the zoom never falls during the lift (${label})`).toBe(0);
    expect(at(25) / start, `zoom has already started following by beta 25 (${label})`).toBeGreaterThan(1.03);
    // A loose backstop against a frame-sized jump, not the smoothness measure: that is the gain by 25 degrees above.
    expect(worstStep, "no single frame steps the zoom by a large jump").toBeLessThan(0.06);
    expect(end, "and the lift does zoom in").toBeGreaterThan(start * 1.1);
  });

  test("raising the phone one degree at a time eases the zoom in instead of holding and then stepping", async ({ page }) => {
    // The zoom used to sit still inside a 2% settle tolerance and then jump across it, so it moved 0%, 0%, then
    // 2% to 4% in one degree as the phone rose. It now follows the lift: no one degree changes it by much more than
    // the degree before did, and no one degree moves it by more than the steepest the fit itself climbs.
    await freezeClock(page);
    await liftStepOnClock(page, 10);
    const scales = [await page.evaluate(() => state.viewport.scale)];
    for (let beta = 11; beta <= 30; beta += 1) {
      await liftStepOnClock(page, beta);
      scales.push(await page.evaluate(() => state.viewport.scale));
    }
    const steps = scales.slice(1).map((scale, i) => scale / scales[i] - 1);
    const label = steps.map((step, i) => `${11 + i}:${(step * 100).toFixed(1)}%`).join(" ");
    expect(Math.max(...steps), `largest one-degree zoom increase (${label})`).toBeLessThan(0.037);
    for (let i = 1; i < steps.length; i += 1) {
      expect(steps[i] - steps[i - 1], `beta=${11 + i}: the zoom does not suddenly speed up (${label})`).toBeLessThan(0.02);
    }
    expect(scales[scales.length - 1], "and the lift does zoom in").toBeGreaterThan(scales[0] * 1.1);
  });

  test("gentle tilt, the shipped mode: lifting the phone widens the Nearby fit by about 7-13% (depending on the viewport) as one continuous move", async ({ page }) => {
    // Owner-decided framing (issue #1092), pinned rather than changed: in gentle tilt the Nearby camera first widens by
    // about 7-13% (depending on the viewport) as the phone leaves flat (the tilted fit is a little wider than the level frame), then zooms back in
    // (by 50 degrees between 94% and 105% of the start) as the lift continues. Measured one degree at a time from 10 to 50 degrees (CI's phone viewport widens only 6.6%, reaches its low at 25 degrees and is 5% above the start by 50; the figures here are from a local run): desktop 53307 down to
    // 46474 (-12.8%) then up to 51487 at 50 degrees; mobile 73031 down to 65050 (-10.9%) then up to 68828 at 50 degrees. The camera holds its
    // scale inside a 2% tolerance, so the move is a staircase of 2% to 3% steps rather than a smooth ramp.
    await page.evaluate(() => { state.map3dEnabled = false; });
    await tiltToSettled(page, 10);
    const scales = [await page.evaluate(() => state.viewport.scale)];
    for (let beta = 11; beta <= 50; beta += 1) {
      await tiltToSettled(page, beta);
      scales.push(await page.evaluate(() => state.viewport.scale));
    }
    const start = scales[0];
    const steps = scales.slice(1).map((scale, i) => scale / scales[i] - 1);
    const label = scales.map((scale, i) => `${10 + i}:${(scale / start).toFixed(3)}`).join(" ");
    let troughAt = 0;
    scales.forEach((scale, i) => { if (scale < scales[troughAt]) troughAt = i; });
    const widening = 1 - scales[troughAt] / start;

    expect(widening, `the fit widens by the intended amount over a lift (${label})`).toBeGreaterThan(0.04);
    expect(widening, `and by no more than about 13% plus margin (${label})`).toBeLessThan(0.16);
    expect(10 + troughAt, `the widening bottoms out before the phone is at 35 degrees (${label})`).toBeLessThan(35);
    // One continuous move: no single degree jumps the zoom (measured worst one-degree change 3.0%).
    expect(Math.max(...steps.map(Math.abs)), `no single degree changes the zoom abruptly (${label})`).toBeLessThan(0.04);
    // Direction: down to the trough without ever rising, then back up without falling beyond the camera's hold
    // tolerance (the measured worst fall after the trough is 2.0% on a phone viewport).
    for (let i = 0; i < troughAt; i += 1) {
      expect(steps[i], `beta=${11 + i}: the widening never reverses before its trough (${label})`).toBeLessThan(0.001);
    }
    for (let i = troughAt; i < steps.length; i += 1) {
      expect(steps[i], `beta=${11 + i}: after the trough the zoom only comes back in (${label})`).toBeGreaterThan(-0.025);
    }
    expect(scales[scales.length - 1], `the lift reaches back near the level fit by 50 degrees (${label})`).toBeGreaterThan(start * 0.9);
    expect(scales[scales.length - 1], `and zoomed back in from the trough (measured +5.8% on a phone, +10.8% on desktop at 50 degrees) (${label})`).toBeGreaterThan(scales[troughAt] * 1.02);
  });

  test("raising the phone walks you into the walking radius instead of showing it from outside", async ({ page }) => {
    // The "still way too zoomed out in 3D" report, twice over. The Nearby camera frames the
    // radius circle, and the circle's behind half is never drawn in 3D (isBehindTiltHeading
    // culls it) -- but the fit used to force that hidden half into the few pixels below the
    // deep-tilt anchor, which collapsed the scale to roughly a third of what the visible half
    // needed and left a tiny circle adrift in the middle of the screen. Fixing that still left
    // 3D framing the ring exactly, edges and all, so the search area read as a disc of forest
    // being looked at from outside. Flat 2D is the view that is about seeing the whole ring;
    // raising the phone must zoom in past its sides (NEARBY_TILT_FIT_ZOOM), monotonically, so
    // you end up standing inside the radius looking down it.
    const measure = () => page.evaluate(() => {
      const rect = bestVisibleCanvasRect({ assumeInspectorOpen: true });
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      for (const point of walkingRadiusCirclePoints()) {
        const screen = worldToScreen(point);
        minX = Math.min(minX, screen.x);
        maxX = Math.max(maxX, screen.x);
        minY = Math.min(minY, screen.y);
        maxY = Math.max(maxY, screen.y);
      }
      return {
        widthFraction: (maxX - minX) / rect.width,
        // Whichever screen dimension the flat fit is actually up against: the map area is
        // portrait on a phone and landscape on a desktop, and a circle framed inside a
        // landscape rect is constrained by its height, so width alone says nothing about
        // whether the fit is tight.
        fillFraction: Math.max((maxX - minX) / rect.width, (maxY - minY) / rect.height),
        scale: state.viewport.scale,
      };
    });

    // This is about the 3D ring framing: raising the phone zooms in past the ring's sides. With auto
    // zoom on, Nearby frames the five nearest rows at every pitch (a tighter circle than the ring, fitted whole),
    // so pin the ring by taking the zoom by hand with no held ratio, and compare ring with ring.
    await page.evaluate(() => { state.nearbyAutoZoomOff = true; state.nearbyZoomOffByGesture = true; state.nearbyZoomRatio = null; });
    await tiltToSettled(page, 0);
    const flat = await measure();

    // Flat 2D is the one view that is *about* the whole ring, so it must still frame all of it.
    expect(flat.widthFraction, "flat: the whole radius circle is on screen").toBeLessThanOrEqual(1.001);
    expect(flat.fillFraction, "flat: and it fills the map rather than floating in it").toBeGreaterThan(0.6);

    // Seeded from the sweep's own first angle rather than from `flat` above: the two are the
    // same tilt but a second GPS fix can land between them and move the origin the ring is
    // fitted around, which is a percent or so of scale and nothing to do with tilt.
    let previousScale = null;
    for (const beta of TILT_SWEEP) {
      await tiltToSettled(page, beta);
      const { fillFraction, scale } = await measure();

      // Pre-fix this sat around a quarter of the map width once tilt engaged.
      expect(fillFraction, `beta=${beta}: fraction of the map the radius circle spans`).toBeGreaterThan(0.6);
      // Raising the phone only ever zooms in -- never out, and never back and forth on the way.
      if (previousScale !== null) {
        expect(scale, `beta=${beta}: tilting further must not zoom back out`).toBeGreaterThanOrEqual(previousScale * 0.99);
      }
      previousScale = scale;
    }

    // At full 3D you are inside the radius: its left and right edges run off the sides of the
    // screen rather than being drawn across it.
    const full = await measure();
    expect(full.widthFraction, "full 3D: the radius runs off both sides").toBeGreaterThan(1);
    expect(full.scale, "full 3D: meaningfully closer in than the flat survey view").toBeGreaterThan(flat.scale * 1.4);
  });

  test("map items stay visible at every tilt angle, from flat to full 3D", async ({ page }) => {
    // Tilting used to progressively empty the map: the radar and destination pointer went
    // first, then buildings and streets, until at maximum tilt almost nothing was left.
    //
    // This test reads the canvas, so it guards the half of that caused by the ground plane
    // running out before the horizon. It cannot see the other half — CSS clipping a
    // 3D-rotated bitmap at the camera plane — because that happened during compositing,
    // with the canvas bitmap itself fully painted. The three tests below are what guard
    // that failure mode, by pinning the conditions it needed: no CSS 3D transform on the
    // canvas, no tilt overscan, and no unguarded perspective divide.
    for (const beta of TILT_SWEEP) {
      await tiltTo(page, beta);

      const { groundCoverage, hazeFraction, horizonFraction } = await page.evaluate(() => {
        const rect = bestVisibleCanvasRect();
        // Derived here from the camera angle and distance rather than read from
        // tiltHorizonCanvasY(), so this measures observable behaviour and stays valid
        // across any future change to how the projection is implemented.
        const tiltDeg = tiltRotateXDeg();
        const horizon = tiltDeg > 0
          ? rawWorldToScreen(state.userLocation.point).y
            - (tiltPerspectivePx() / Math.tan(tiltDeg * Math.PI / 180)) * pixelRatio()
          : null;
        // Everything below the horizon is ground and must be painted. Above it is sky,
        // which is correctly empty — so the ground band is the honest thing to measure.
        // The horizon falls between pixel rows. Start at the first complete row below it so
        // the shared sky/ground boundary pixel is not treated as missing terrain by the alpha
        // coverage check.
        const top = Math.max(Math.ceil(rect.y), horizon == null ? -Infinity : Math.ceil(horizon), 0);
        const bottom = Math.min(Math.round(rect.y + rect.height), els.canvas.height);
        const x = Math.max(0, Math.round(rect.x));
        const width = Math.min(els.canvas.width - x, Math.round(rect.width));
        const pixels = els.canvas.getContext("2d").getImageData(x, top, width, bottom - top).data;

        // The horizon itself is a deliberate haze: drawTiltDistanceFade fades the ground out as
        // it meets the horizon, so the first few rows below it are transparent by design. Measure
        // coverage from the first painted row instead, and separately require that row to sit
        // right at the horizon -- ground that ran out early would leave a far deeper gap.
        const rowPainted = (row) => {
          let painted = 0;
          let total = 0;
          for (let col = 0; col < width; col += 4) {
            total += 1;
            if (pixels[((row * width) + col) * 4 + 3] > 8) painted += 1;
          }
          return { painted, total };
        };
        let firstGroundRow = 0;
        while (firstGroundRow < bottom - top) {
          const { painted, total } = rowPainted(firstGroundRow);
          if (painted / total > 0.5) break;
          firstGroundRow += 4;
        }
        let painted = 0;
        let total = 0;
        for (let row = firstGroundRow; row < bottom - top; row += 4) {
          const counts = rowPainted(row);
          painted += counts.painted;
          total += counts.total;
        }
        return {
          groundCoverage: total ? (painted / total) * 100 : 0,
          hazeFraction: firstGroundRow / els.canvas.height,
          horizonFraction: horizon == null ? null : (horizon - rect.y) / rect.height,
        };
      });

      expect(hazeFraction, `ground must reach up to the horizon haze at beta ${beta}`).toBeLessThan(0.03);
      expect(groundCoverage, `ground must stay painted at beta ${beta}`).toBeGreaterThan(95);
      if (horizonFraction !== null && horizonFraction > 0) {
        // Once the horizon is on screen it must stay in the upper half — a horizon that
        // crept down the screen would mean the ground was running out early again.
        expect(horizonFraction, `horizon should sit high at beta ${beta}`).toBeLessThan(0.5);
      }
    }
  });

  test("the perspective projection never goes singular while tilting", async ({ page }) => {
    for (const beta of TILT_SWEEP) {
      await tiltTo(page, beta);

      const bad = await page.evaluate(() => {
        const origin = rawWorldToScreen(state.userLocation.point);
        const failures = [];
        // Well beyond the canvas in both directions: ahead towards the horizon, and
        // behind the pivot where the old divide-by-(P - dz) blew up and mirrored points.
        for (let offset = -20000; offset <= 20000; offset += 200) {
          const point = projectCanvasPoint(origin.x, origin.y + offset);
          if (!Number.isFinite(point.x) || !Number.isFinite(point.y) || point.scale <= 0) {
            failures.push({ offset, x: point.x, y: point.y, scale: point.scale });
          }
        }
        return failures;
      });

      expect(bad, `projection must stay finite and forward-facing at beta ${beta}`).toEqual([]);
    }
  });

  test("tilting never grows the canvas beyond the visible stage", async ({ page }) => {
    // Tilt is projected per point now, so it needs no canvas overscan. Oversizing for
    // tilt is what used to push the rotated plane through the camera plane. The measure is the
    // canvas's CSS size: the device-pixel bitmap also follows the moving-camera resolution cap
    // (syncCanvasMotionResolution), a deliberate, temporary change of pixel ratio and not overscan.
    await tiltTo(page, 0);
    const cssSize = () => page.evaluate(() => ({ w: parseFloat(els.canvas.style.width), h: parseFloat(els.canvas.style.height) }));
    const flat = await cssSize();

    for (const beta of TILT_SWEEP) {
      await tiltTo(page, beta);
      const size = await cssSize();
      expect(size.w, `canvas CSS width must not grow at beta ${beta}`).toBeLessThanOrEqual(flat.w + 1);
      expect(size.h, `canvas CSS height must not grow at beta ${beta}`).toBeLessThanOrEqual(flat.h + 1);
    }
  });

  test("the walking radius dimming edge lies on the ground plane and foreshortens with it", async ({ page }) => {
    // drawWalkingRadiusDimming cuts the radius shape out of a canvas-wide dark wash, leaving a
    // crisp edge (no separate boundary line).
    // ctx.arc() takes one scalar radius, so if that cutout were drawn as a plain screen-space
    // circle the edge would look identical at every tilt angle instead of foreshortening with
    // the ground. Measured by walking straight up the screen from the shape's own centre to where the
    // before/after delta first rises above a small fixed noise floor: the ahead edge of the dimmed
    // area. A fixed threshold avoids needing a 'fully dark' reference sampled at a canvas corner,
    // where something else redraws slightly differently between the two draw() calls.
    // tiltToSettled, and a forced converge loop below: what this measures is the shape the
    // ground plane projects the radius into, which depends on the camera actually being on this
    // tilt angle's fit. An un-forced settle leaves resolveHeadingUpTargetScale part-way through
    // easing the scale in, and the radii come out of a projection still in transit -- measured
    // on a loaded machine as an aspect of 0.44 at beta 40 where a settled camera gives 0.75, and
    // the strictly-flattening check then failed at beta 60. Settled, the sweep is bit-identical
    // run to run. Ahead-edge ratios on mobile at beta 0 / 40 / 60 / 85: 1.00 / 0.71 / 0.49 / 0.18.
    // The camera frames the five nearest rows by default, a circle well inside the drawn walking
    // radius, so the radius edge is off screen. This measures the edge itself, so it takes the
    // zoom by hand first (auto zoom off frames the ring, as before the five-row frame existed).
    await page.evaluate(() => { state.nearbyAutoZoomOff = true; state.nearbyZoomOffByGesture = true; state.nearbyZoomRatio = null; });
    const measure = async (beta) => {
      await tiltToSettled(page, beta);
      return page.evaluate(() => {
        const canvas = els.canvas;
        const context = canvas.getContext("2d");
        // Let the viewport converge first: prepareCanvasForDraw can still adjust the fit on
        // the first draw after a tilt change, which would swamp the diff.
        for (let i = 0; i < 4; i += 1) { alignHeadingUpNavigationViewport({ force: true }); draw(); }

        const real = window.drawWalkingRadiusDimming;
        window.drawWalkingRadiusDimming = () => {};
        draw();
        const without = context.getImageData(0, 0, canvas.width, canvas.height).data;
        window.drawWalkingRadiusDimming = real;
        draw();
        const withDimming = context.getImageData(0, 0, canvas.width, canvas.height).data;

        const deltaAt = (x, y) => {
          x = Math.max(0, Math.min(canvas.width - 1, Math.round(x)));
          y = Math.max(0, Math.min(canvas.height - 1, Math.round(y)));
          const i = ((y * canvas.width) + x) * 4;
          return Math.abs(withDimming[i] - without[i])
            + Math.abs(withDimming[i + 1] - without[i + 1])
            + Math.abs(withDimming[i + 2] - without[i + 2]);
        };

        // The app's own screen-space centre for the shape, so this measures what was actually
        // rendered rather than re-deriving the projection independently.
        const centre = worldToScreenFlat(nearbyOrigin().point);
        const NOISE_FLOOR = 20;
        const edgeDistance = (dx, dy) => {
          const maxR = Math.max(canvas.width, canvas.height);
          for (let r = 0; r < maxR; r += 1) {
            if (deltaAt(centre.x + dx * r, centre.y + dy * r) > NOISE_FLOOR) return r;
          }
          return null;
        };

        return {
          up: edgeDistance(0, -1),
          // The ring's full radius at this zoom, which the ahead edge is compared against.
          radiusPx: walkingRadiusWorldUnits() * state.viewport.scale,
        };
      });
    };

    // Only the ahead edge is measured. At steep tilt the ring is wider than the stage, so its
    // sideways edges fall off screen: the canvas (which is the stage, with no overscan) has no
    // pixels there to find. The foreshortening is the ahead edge against the full radius at this
    // zoom: flat it is a circle (1.0), and it compresses towards the horizon as the ground tilts
    // away. The behind edge is not used either, since it runs off the bottom of the screen by design.
    const foreshortening = (edges) => {
      expect(edges.up, "the ahead edge of the walking radius must be on screen").not.toBeNull();
      return edges.up / edges.radiusPx;
    };

    const flatRatio = foreshortening(await measure(0));
    expect(flatRatio, "a flat map should paint the edge as a circle").toBeCloseTo(1, 1);

    let previous = flatRatio;
    for (const beta of [40, 60, 85]) {
      const ratio = foreshortening(await measure(beta));
      expect(ratio, `the edge should flatten further by beta ${beta}`).toBeLessThan(previous);
      previous = ratio;
    }
    expect(previous, "at max tilt the edge should be strongly foreshortened").toBeLessThan(0.45);
  });

  test("the veteran tree adventure highlight lies on the ground in tilt: foreshortened like the map, round when flat", async ({ page }) => {
    // The gold disc used to stay a flat screen-space circle in tilt while the pins and the "You" dot
    // followed the tilt. Measured on the overlay canvas: below the pin tip (the pin body covers the
    // disc above it) how far the gold reaches down against how far it reaches sideways.
    // The overlay paints the highlight over a few frames on a starved runner: re-read every PAINT_POLL_MS for up to
    // PAINT_WAIT_MS until the disc reaches the width the caller asserts (minHalf), instead of trusting one draw.
    const PAINT_WAIT_MS = 5000;
    const PAINT_POLL_MS = 50;
    const measure = async (minHalf) => page.evaluate(async ({ minHalf, PAINT_WAIT_MS, PAINT_POLL_MS }) => {
      const toScreen = tiltRotateXDeg() > 0 ? worldToScreenForOverlayTilted : worldToScreen;
      const dpr = pixelRatio();
      const inView = (p) => p.x > 60 * dpr && p.x < state.canvasLogicalWidth - 60 * dpr
        && p.y > 80 * dpr && p.y < state.canvasLogicalHeight - 80 * dpr;
      // A tagged tree (alone or grouped) clear of the edges, kept for the next measurement so both name the same one.
      if (!window.__highlightTree) {
        const markers = () => mapMarkersToPaint(toScreen, tiltRotateXDeg() > 0);
        const lone = () => markers().find((m) => m.items.length === 1 && m.itemType === "tree" && inView(m.screenPt)
          && tiltPinScale(m.worldPt) > 0.9 && m.items[0].point && treeAdventureTag(m.items[0]));
        let found = lone();
        if (!found) {
          // Pointers merge only where they overlap, and the tilt crowds the far ground together, so the tagged trees in
          // view may all sit inside groups: take the most isolated tagged tree among the 40 nearest the walker that the tilt
          // draws at full size (one with the widest gap to any other tree, so it parts from its group at the least zoom
          // whatever the face metrics of the machine), hold it a little up the map, and zoom in on it, step by step as a user
          // pinching would, until it stands alone.
          const origin = cameraOriginPoint();
          const near = [];
          for (const tree of state.trees) {
            if (!tree.point || !treeAdventureTag(tree) || !(tiltPinScale(tree.point) > 0.95)) continue;
            near.push({ tree, d: Math.hypot(tree.point.x - origin.x, tree.point.y - origin.y) });
          }
          near.sort((x, y) => x.d - y.d);
          let target = null;
          let widest = -1;
          for (const { tree } of near.slice(0, 40)) {
            let gap = Infinity;
            for (const other of state.trees) {
              if (other === tree || !other.point) continue;
              const g = Math.hypot(other.point.x - tree.point.x, other.point.y - tree.point.y);
              if (g < gap) gap = g;
            }
            if (gap > widest) { widest = gap; target = tree; }
          }
          const spot = { x: state.canvasLogicalWidth / 2, y: state.canvasLogicalHeight * 0.4 };
          for (let step = 0; step < 40 && target && !found; step++) {
            stopViewportAnimation();
            if (step) state.viewport.scale *= 1.2;
            for (let i = 0; i < 5; i++) {
              const now = toScreen(target.point);
              state.viewport.tx += spot.x - now.x;
              state.viewport.ty += spot.y - now.y;
            }
            state.emojiScaleAnimated = zoomEmojiScaleTarget();
            // Grouping is rebuilt at most once per MARKER_REBUILD_MIN_MS, and this loop runs faster than that on a quick machine
            // (and remembers the last grouping): forget it each step so every zoom is grouped afresh, whatever the machine's speed.
            resetMarkerGroupMemory();
            settleClusterJoinAnimations();
            draw();
            found = lone();
            if (found && found.items[0] !== target) found = null;
          }
        }
        if (!found) return null;
        window.__highlightTree = found.items[0];
      }
      const tree = window.__highlightTree;
      treeAdventureTargetItem = tree;
      treeAdventureHighlightStart();
      draw();
      // A map the camera has just been moved on is drawn at a reduced bitmap size until it settles: read the full-size one.
      for (let wait = 0; wait < 100 && state.canvasMotion && state.canvasMotion.scale !== 1; wait++) await new Promise((resolve) => setTimeout(resolve, 50));
      // The highlight is painted over a few frames on a starved runner, so a single draw and read can land on an
      // overlay that has not shown the disc yet: read again, frame by frame, until it is painted or time runs out.
      const sample = async () => {
        draw();
        await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
        const marker = mapMarkersToPaint(toScreen, tiltRotateXDeg() > 0)
          .find((m) => m.items && m.items.includes(tree));
        const tip = marker ? marker.screenPt : toScreen(tree.point);
        const c = els.overlayCanvas;
        const { width, height } = c;
        const data = c.getContext("2d").getImageData(0, 0, width, height).data;
        const gold = (x, y) => {
          if (x < 0 || y < 0 || x >= width || y >= height) return false;
          const i = (y * width + x) * 4;
          return data[i + 3] > 200 && data[i] > data[i + 2] + 60 && data[i + 1] > data[i + 2] + 40;
        };
        const cx = Math.round(tip.x);
        const cy = Math.round(tip.y);
        const reach = Math.round(40 * dpr);
        // Contiguous run of gold from the tip outward, so neighbouring warm pixels beyond a gap cannot
        // inflate the measurement. The pin and the disc's own rim leave hairline gaps of a pixel or
        // two, so a gap under 2 CSS px does not end the run; a few leading pixels may be unpainted.
        const lead = Math.round(3 * dpr);
        const gap = Math.round(2 * dpr);
        const run = (dx, dy, x0, y0) => {
          let started = false;
          let len = 0;
          for (let k = 0; k < reach; k += 1) {
            if (gold(x0 + dx * k, y0 + dy * k)) { started = true; len = k; }
            else if (started ? k - len > gap : k >= lead) break;
          }
          return len;
        };
        const down = run(0, 1, cx, cy);
        const row = cy + Math.round(2 * dpr);
        const left = run(-1, 0, cx, row);
        const right = run(1, 0, cx, row);
        return { down, half: (left + right) / 2, tilt: tiltRotateXDeg() };
      };
      const deadline = performance.now() + PAINT_WAIT_MS;
      let result = await sample();
      while (result.half <= minHalf && performance.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, PAINT_POLL_MS));
        result = await sample();
      }
      return result;
    }, { minHalf, PAINT_WAIT_MS, PAINT_POLL_MS });

    await expect.poll(() => page.evaluate(() => Boolean(treeAdventureTarget())), { message: "a veteran tree to name" }).toBe(true);
    // Tilted first: that is where a tree must be well inside the view to be named, and the flat
    // measurement then names the same one.
    await tiltToSettled(page, 60);
    const TILTED_MIN_HALF = 3;
    const tilted = await measure(TILTED_MIN_HALF);
    expect(tilted, "a veteran tree in view at tilt to name").not.toBeNull();
    expect(tilted.tilt, "sanity: the map is tilted").toBeGreaterThan(20);
    expect(tilted.half, "the tilted disc is painted").toBeGreaterThan(TILTED_MIN_HALF);
    expect(tilted.down / tilted.half, "tilted, the disc lies on the ground, flatter than it is wide").toBeLessThan(0.75);

    await tiltToSettled(page, 0);
    const FLAT_MIN_HALF = 5;
    const flat = await measure(FLAT_MIN_HALF);
    expect(flat.tilt).toBe(0);
    expect(flat.half, "the flat disc is painted").toBeGreaterThan(FLAT_MIN_HALF);
    expect(flat.down / flat.half, "flat, the disc is round").toBeGreaterThan(0.85);
  });

  for (const noticeOpen of [false, true]) {
  test(`pitching the phone up and down moves the map and the "You" marker together${noticeOpen ? " with the adventure notice open" : ""}`, async ({ page }) => {
    // Reported from the field as the "You" marker feeling detached from the map: lifting and
    // lowering the phone slid it up and down the screen while the map under it stood still.
    // Only the heading and the viewport used to trigger a main-canvas redraw, so a pure pitch
    // change repainted the overlay alone -- pins, radar and the "You" dot re-projected at the
    // new tilt on top of terrain still drawn at the old one. Anything far from the pivot sits
    // near the horizon, where a fraction of a degree moves it tens of pixels.
    const result = await page.evaluate(async (noticeOpen) => {
      state.compassHeading = 0;
      state.compassHeadingTarget = 0;
      state.renderedNavigationHeading = 0;
      state.compassLastEventAt = performance.now();
      state.tiltBetaTarget = 20;
      state.tiltBetaSmoothed = 20;
      // Browsing a spot away from the GPS fix, as in the report: with the camera settled on a
      // browse anchor the heading-up fit stops changing, so the viewport-changed test that used
      // to be the only trigger for a main-canvas redraw reports nothing to do on every frame.
      const anchorLatitude = 51.6538 + 0.0135;
      const anchorLongitude = 0.0400;
      focusNearbyOnMapPoint(
        { longitude: anchorLongitude, latitude: anchorLatitude },
        projectLonLat(anchorLongitude, anchorLatitude)
      );
      await new Promise((resolve) => setTimeout(resolve, 900)); // let the browse slide land
      if (noticeOpen) {
        // The notice repaints the overlay on its own pulse timer while it is open.
        const target = treeAdventureTarget();
        // The cue needs the Nearby list on screen; this test is about the map highlight, so start that directly.
        if (target) { treeAdventureTargetItem = target.tree; treeAdventureHighlightStart(); }
        await new Promise((resolve) => setTimeout(resolve, 300));
      }
      draw();
      await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));

      // Every overlay paint is checked against the tilt the map underneath it was last drawn
      // at: that is what "the two canvases share one camera" means in pixels.
      let overlayPaints = 0;
      let mismatchedPaints = 0;
      let worstGapDeg = 0;
      let userMarkerTravelPx = 0;
      let lastUserMarkerY = null;
      const originalDrawOverlay = drawOverlay;
      drawOverlay = function instrumentedDrawOverlay(...args) {
        overlayPaints += 1;
        const gap = Math.abs(tiltRotateXDeg() - state.renderedTiltRotateXDeg);
        worstGapDeg = Math.max(worstGapDeg, gap);
        if (gap > 0.05) mismatchedPaints += 1;
        const markerY = worldToScreenForOverlayTilted(state.userLocation.point).y;
        if (lastUserMarkerY !== null) userMarkerTravelPx += Math.abs(markerY - lastUserMarkerY);
        lastUserMarkerY = markerY;
        return originalDrawOverlay.apply(this, args);
      };

      // The phone is lifted, then lowered, with no turn at all -- webkitCompassHeading is held
      // at 0 throughout, so nothing but the pitch is moving.
      const sweep = [25, 35, 45, 55, 65, 55, 45, 35, 25, 20];
      for (const beta of sweep) {
        onDeviceOrientation({ beta, gamma: 0, alpha: 0, webkitCompassHeading: 0 });
        for (let frame = 0; frame < 4; frame += 1) {
          await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
        }
      }

      drawOverlay = originalDrawOverlay;
      return { overlayPaints, mismatchedPaints, worstGapDeg, userMarkerTravelPx, noticeShown: treeAdventureHighlightOn };
    }, noticeOpen);

    if (noticeOpen) expect(result.noticeShown, "sanity: the adventure notice should be open").toBe(true);
    expect(result.overlayPaints, "the overlay should have been repainted while the phone pitched").toBeGreaterThan(0);
    // The marker really does travel a long way up and down the screen as the camera pitches --
    // that is the perspective doing its job. What must never happen is it travelling while the
    // map it sits on stays where it was.
    expect(result.userMarkerTravelPx, "sanity: the pitch sweep should move the marker at all").toBeGreaterThan(50);
    expect(result.mismatchedPaints, "no overlay frame may be painted over a map drawn at a different tilt").toBe(0);
    expect(result.worstGapDeg).toBeLessThanOrEqual(0.05);
  });
  }

  test("tapping a spot in 3D slides the map there smoothly", async ({ page }) => {
    // The browse-origin slide holds the walking-radius circle still and moves the map behind it.
    // Two separate things used to break that in 3D, both reported as the move "jumping" rather
    // than repositioning:
    //
    //  - the camera switched between its two framings -- the first-person one, which lets the
    //    ground behind you run off the bottom edge, and the browse one, which frames the whole
    //    area around the tapped spot -- the moment the tap landed, a whole slide before the pivot
    //    had moved, throwing the map several-fold out of zoom on one frame;
    //  - the map was repainted four times per animation frame for the whole slide, so it
    //    actually moved at a fraction of the frame rate (see draw(), js/renderer.js).
    await tiltToSettled(page, 60);

    // Open ground well off to one side of the pivot, so the tap moves the browse origin (rather
    // than selecting whatever it landed on) and there is a real move for the camera to make.
    // Which pixels are open ground depends on the live dataset and the settled 3D camera, so the
    // spot is found by asking the same hit test the tap itself will run.
    const target = await page.evaluate(() => {
      stopViewportAnimation();
      const rect = bestVisibleCanvasRect({ assumeInspectorOpen: true });
      for (const fx of [0.2, 0.25, 0.15, 0.3, 0.75, 0.8]) {
        for (const fy of [0.35, 0.3, 0.4, 0.25, 0.45]) {
          const point = { x: rect.x + rect.width * fx, y: rect.y + rect.height * fy };
          if (findHit(point, screenToWorld(point.x, point.y)).type === "none") return point;
        }
      }
      return null;
    });
    expect(target, "open ground is on screen at this camera").not.toBeNull();

    // The framing the camera is on before the tap. The slide has to travel from here to the
    // browse framing and stop, without visiting anything outside the two.
    const startScale = await page.evaluate(() => state.viewport.scale);

    // Watch the zoom and the repaint count on every animation frame from the tap until the
    // slide has landed.
    const samplingDone = page.evaluate(() => new Promise((resolve) => {
      const frames = [];
      const originalDraw = window.draw;
      let paints = 0;
      window.draw = function patchedDraw(...args) {
        paints += 1;
        return originalDraw.apply(this, args);
      };
      const startedAt = performance.now();
      const sample = () => {
        frames.push({ scale: state.viewport.scale, paints });
        paints = 0;
        if (performance.now() - startedAt < 1200) requestAnimationFrame(sample);
        else {
          window.draw = originalDraw;
          resolve(frames);
        }
      };
      requestAnimationFrame(sample);
    }));

    await tapCanvasPoint(page, target);
    const frames = await samplingDone;

    const anchored = await page.evaluate(() => Boolean(state.nearbyAnchor));
    expect(anchored, "sanity: the tap should have moved the nearby browse origin").toBe(true);

    // How many animation frames a 1200ms window yields is the machine's business, not this
    // app's: a 2-vCPU CI runner repainting a full canvas delivers a handful where a dev machine
    // delivers seventy. Requiring three painted samples was really requiring a fast machine, and
    // it is what failed this test on CI while it passed everywhere else. One painted frame is
    // enough to sanity-check that the slide ran; the assertion that matters is the next one, and
    // it holds on however many samples arrive.
    const painted = frames.filter((frame) => frame.paints > 0);
    expect(painted.length, "sanity: the slide should have painted the map").toBeGreaterThanOrEqual(1);
    const worstPaints = Math.max(...painted.map((frame) => frame.paints));
    expect(worstPaints, "the map must be painted once per frame, not several times over").toBe(1);

    // Headless rAF runs at a few frames a second under a full canvas repaint, so this cannot
    // measure per-frame smoothness -- it measures where the zoom *goes*. Both ends of the slide
    // are legitimate framings; the jump this test exists for was the camera solving one end
    // against the other end's pivot and landing on a scale neither would choose, then creeping
    // back over the whole slide. So: the zoom must stay within the two framings, and no single
    // sample may move it further than the whole distance between them. (The easing itself is
    // covered by "in 3D the nearby zoom eases across a browse slide instead of switching
    // framings" in the unit suite, where frame timing is deterministic.)
    const endScale = frames[frames.length - 1].scale;
    const low = Math.min(startScale, endScale);
    const high = Math.max(startScale, endScale);
    for (const frame of frames) {
      expect(frame.scale, `zoom left the two framings (${low.toFixed(0)}..${high.toFixed(0)})`).toBeGreaterThan(low * 0.98);
      expect(frame.scale, `zoom left the two framings (${low.toFixed(0)}..${high.toFixed(0)})`).toBeLessThan(high * 1.02);
    }

    let worstStep = 1;
    for (let i = 1; i < frames.length; i += 1) {
      worstStep = Math.max(worstStep, frames[i].scale / frames[i - 1].scale, frames[i - 1].scale / frames[i].scale);
    }
    expect(
      worstStep,
      `worst single-frame zoom step was ${worstStep.toFixed(2)}x against a ${(high / low).toFixed(2)}x slide`,
    ).toBeLessThanOrEqual((high / low) * 1.02);
  });

  test("the canvas carries no CSS 3D transform of its own", async ({ page }) => {
    // A leftover perspective()/rotateX() would tilt the already-projected pixels twice.
    await tiltTo(page, 85);
    const transform = await page.evaluate(() => els.canvas.style.transform || "");
    expect(transform).not.toMatch(/perspective\(|rotateX\(/);
  });

  test("moving the map draws it at a lower canvas resolution, and full resolution returns once it is still", async ({ page }, testInfo) => {
    // The cap is 1.5 device pixels; desktop renders at 1, so there is nothing to cap there.
    test.skip(testInfo.project.name !== "mobile", "Only phones render above the 1.5 device-pixel cap");
    await tiltToSettled(page, 55);
    const bitmap = () => page.evaluate(() => ({ w: els.canvas.width, h: els.canvas.height, logicalW: state.canvasLogicalWidth }));
    const still = await bitmap();
    expect(still.w, "a still map is drawn at full resolution").toBe(still.logicalW);

    // A tilt change is camera movement: the very next frame is drawn into a smaller bitmap.
    await page.evaluate(() => {
      state.tiltBetaTarget = 62;
      state.tiltBetaSmoothed = 62;
      state.compassLastEventAt = performance.now();
      draw();
    });
    const moving = await bitmap();
    expect(moving.w, "a moving map is drawn into a smaller bitmap").toBeLessThan(still.w);

    // Nothing else moves the camera, so the restoring frame must come from the still timer alone.
    await expect.poll(async () => (await bitmap()).w).toBe(still.w);
  });
});

test.describe("3D tilt selection from the Nearby list", () => {
  test.use({ geolocation: { latitude: 51.665, longitude: 0.045, accuracy: 10 }, permissions: ["geolocation"] });

  test("selecting a close place behind the heading keeps you and it off the top edge of the map", async ({ page }) => {
    await setup(page, "/nearby");
    await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();

    // A listed tree within 30 m: turn the phone so it is dead behind the heading.
    const key = await page.evaluate(() => {
      for (const button of document.querySelectorAll('.nearest-item[data-overview-type="tree"]')) {
        const tree = findTreeByHashKey(button.dataset.overviewKey);
        if (!tree || !tree.point) continue;
        const metres = distanceMetres(state.userLocation.latitude, state.userLocation.longitude, tree.latitude, tree.longitude);
        if (metres > 30 || metres < 5) continue;
        const origin = state.userLocation.point;
        const bearing = Math.atan2(tree.point.x - origin.x, -(tree.point.y - origin.y)) * 180 / Math.PI;
        const heading = (bearing + 180 + 360) % 360;
        // Phone held up: heading-up with a gentle tilt and a live compass, facing away from the tree.
        state.compassHeadingTarget = heading;
        state.compassHeading = heading;
        state.renderedNavigationHeading = heading;
        state.compassLastEventAt = performance.now();
        state.tiltBetaTarget = 60;
        state.tiltBetaSmoothed = 60;
        return button.dataset.overviewKey;
      }
      return null;
    });
    expect(key, "a listed tree within 30 m and behind the heading").not.toBeNull();

    await page.locator(`.nearest-item[data-overview-type="tree"][data-overview-key="${key}"]`).click();
    await expect.poll(() => page.evaluate(() => state.selected?.type)).toBe("tree");
    // Settled: the selection camera move has started and finished, and the viewport has held
    // still for several frames (the move begins a frame after the tap).
    await expect.poll(() => page.evaluate(async () => {
      if (state.viewportAnimationTo != null || state.selectionTransition.viewportPending) return false;
      const read = () => JSON.stringify([state.viewport.scale, state.viewport.tx, state.viewport.ty]);
      const before = read();
      for (let i = 0; i < 12; i += 1) await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
      return read() === before && state.viewportAnimationTo == null;
    }), { timeout: 15000 }).toBe(true);
    await expect.poll(() => page.evaluate(() => state.canvasMotion.capped)).toBe(false);

    const fractions = await page.evaluate(() => {
      draw();
      const rect = bestVisibleCanvasRect();
      const user = worldToScreen(state.userLocation.point);
      const place = worldToScreen(state.selected.item.point);
      return {
        user: (user.y - rect.y) / rect.height,
        place: (place.y - rect.y) / rect.height,
      };
    });
    expect(fractions.user, "the You marker sits well below the top edge").toBeGreaterThanOrEqual(0.25);
    expect(fractions.place, "the selected place sits well below the top edge").toBeGreaterThanOrEqual(0.25);
  });
});

test.describe("3D tilt moving between two nearby places", () => {
  test.use({ geolocation: { latitude: 51.6555, longitude: 0.0662, accuracy: 10 }, permissions: ["geolocation"] });

  // minFraction: how far down the visible map the user must land. At 270 the pub used to put the user at
  // 37% of the map band (anchor 0.368, mirrored toward the horizon); the fix lands them in the lower half.
  for (const [heading, minFraction] of [[135, 0.25], [270, 0.45]]) {
    test(`going pub to Lidl to pub at heading ${heading} keeps you and the place well below the top edge`, async ({ page }) => {
      await setup(page, "/nearby");
      await expect.poll(() => page.evaluate(() => Math.abs((state.userLocation?.latitude ?? 0) - 51.6555) < 1e-6 && !state.userLocation.isDefault)).toBe(true);
      await page.evaluate((h) => {
        state.compassHeadingTarget = h;
        state.compassHeading = h;
        state.renderedNavigationHeading = h;
        state.compassLastEventAt = performance.now();
        state.tiltBetaTarget = 60;
        state.tiltBetaSmoothed = 60;
      }, heading);

      const select = async (path, type) => {
        await page.evaluate((p) => navigateInApp(p), path);
        await expect.poll(() => page.evaluate(() => state.selected?.type)).toBe(type);
        await expect.poll(() => page.evaluate(async () => {
          if (state.viewportAnimationTo != null || state.selectionTransition.viewportPending) return false;
          const read = () => JSON.stringify([state.viewport.scale, state.viewport.tx, state.viewport.ty]);
          const before = read();
          for (let i = 0; i < 12; i += 1) await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
          return read() === before && state.viewportAnimationTo == null;
        }), { timeout: 15000 }).toBe(true);
        return page.evaluate(() => {
          draw();
          const panelTop = bestVisibleCanvasRect().height; // the visible map height the camera frames
          const user = worldToScreen(state.userLocation.point);
          const place = worldToScreen(state.selected.item.point);
          return { anchor: headingUpAnchorFraction(true), panelTop, userY: user.y, placeY: place.y };
        });
      };

      const steps = [];
      for (const [path, type] of [["/find/the-plume-of-feathers/", "landmark"], ["/find/lidl/", "landmark"], ["/find/the-plume-of-feathers/", "landmark"]]) {
        steps.push({ path, ...(await select(path, type)) });
      }
      for (const step of steps) {
        expect(step.userY, `${step.path} user marker`).toBeGreaterThanOrEqual(step.panelTop * minFraction);
        expect(step.placeY, `${step.path} place`).toBeGreaterThanOrEqual(step.panelTop * 0.25);
      }
      const ys = steps.map((x) => x.userY);
      const swing = Math.max(...ys) - Math.min(...ys);
      expect(swing, "the user marker does not swing between the two places").toBeLessThan(steps[0].panelTop * 0.5);
    });
  }

});

test.describe("3D tilt first move from Nearby into a place", () => {
  test.use({
    geolocation: { latitude: 51.6555, longitude: 0.0662, accuracy: 10 },
    permissions: ["geolocation"],
    contextOptions: { reducedMotion: "no-preference" },
    viewport: { width: 393, height: 800 },
    hasTouch: true,
    isMobile: true,
  });

  for (const heading of [135, 270]) {
    test(`selecting the pub at heading ${heading} carries the You marker straight to its place instead of up the screen`, async ({ page }) => {
      await setup(page, "/nearby");
      await expect.poll(() => page.evaluate(() => Math.abs((state.userLocation?.latitude ?? 0) - 51.6555) < 1e-6 && !state.userLocation.isDefault)).toBe(true);
      const ready = await page.evaluate((h) => {
        state.compassHeadingTarget = h;
        state.compassHeading = h;
        state.renderedNavigationHeading = h;
        state.compassLastEventAt = performance.now();
        state.tiltBetaTarget = 60;
        state.tiltBetaSmoothed = 60;
        alignHeadingUpNavigationViewport({ force: true });
        draw();
        return { tilted: state.tiltBetaSmoothed === 60, user: Boolean(state.userLocation?.point) };
      }, heading);
      expect(ready, "tilted heading-up with a located user").toEqual({ tilted: true, user: true });
      await expect.poll(() => page.evaluate(() => state.viewportAnimationTo == null)).toBe(true);

      // Sample the marker on every animation frame from before the tap until the move settles.
      await page.evaluate(() => {
        window.__youYs = [];
        const tick = () => {
          window.__youYs.push(worldToScreen(state.userLocation.point).y);
          window.__youSampling = requestAnimationFrame(tick);
        };
        tick();
      });
      await page.evaluate(() => navigateInApp("/find/the-plume-of-feathers/"));
      await expect.poll(() => page.evaluate(() => state.selected?.type)).toBe("landmark");
      await expect.poll(() => page.evaluate(async () => {
        if (state.viewportAnimationTo != null || state.selectionTransition.viewportPending) return false;
        const read = () => JSON.stringify([state.viewport.scale, state.viewport.tx, state.viewport.ty]);
        const before = read();
        for (let i = 0; i < 12; i += 1) await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
        return read() === before && state.viewportAnimationTo == null;
      }), { timeout: 15000 }).toBe(true);

      const result = await page.evaluate(() => {
        cancelAnimationFrame(window.__youSampling);
        draw();
        return {
          ys: window.__youYs,
          panelTop: bestVisibleCanvasRect().height,
          settled: worldToScreen(state.userLocation.point).y,
        };
      });
      expect(result.ys.length, "frames were sampled through the move").toBeGreaterThan(10);
      const start = result.ys[0];
      const floor = Math.min(start, result.settled) - result.panelTop * 0.15;
      expect(Math.min(...result.ys), `You marker never rises more than 15% of the map band above ${start} -> ${result.settled}`).toBeGreaterThanOrEqual(floor);
      expect(Math.abs(result.ys[result.ys.length - 1] - result.settled), "the last sampled frame is the settled position").toBeLessThan(1);
    });

    test(`a first move from a far browse anchor at heading ${heading} keeps the You marker between where it starts and lands, with the horizon off the top`, async ({ page }) => {
      // Browsing a spot about a kilometre away, then tapping a place: the browse-origin slide and the
      // selection's camera move run together, and the camera origin they rotate and tilt about travels
      // through the screen on the way. The "You" marker used to be eased in raw screen space, so with the
      // origin in motion it swung well below both ends (the lowest sample sat ~700 canvas px under the
      // landing spot), and the horizon row was the origin's to carry. Frames are driven by hand here: this
      // test's subject is the path the marker takes, so how fast headless paints must not change the
      // samples.
      await setup(page, "/nearby");
      await expect.poll(() => page.evaluate(() => Math.abs((state.userLocation?.latitude ?? 0) - 51.6555) < 1e-6 && !state.userLocation.isDefault)).toBe(true);
      await page.evaluate((h) => {
        state.map3dEnabled = true;
        state.compassHeadingTarget = h;
        state.compassHeading = h;
        state.renderedNavigationHeading = h;
        state.compassLastEventAt = performance.now();
        state.tiltBetaTarget = 60;
        state.tiltBetaSmoothed = 60;
      }, heading);

      const result = await page.evaluate(() => {
        window.__now = performance.now();
        window.__frames = [];
        window.requestAnimationFrame = (callback) => { window.__frames.push(callback); return window.__frames.length; };
        performance.now = () => window.__now;
        const stepFrame = (ms) => {
          window.__now = ms;
          const batch = window.__frames;
          window.__frames = [];
          for (const callback of batch) callback(ms);
        };
        let clock = window.__now;
        const advance = (limit) => {
          for (let i = 0; i < limit && (state.viewportAnimationTo != null || state.nearbyOriginTransition || window.__frames.length); i += 1) {
            clock += 16;
            stepFrame(clock);
          }
        };

        setNearbyAnchor(state.userLocation.latitude + 0.012, state.userLocation.longitude + 0.012,
          projectLonLat(state.userLocation.longitude + 0.012, state.userLocation.latitude + 0.012));
        advance(400);
        stopViewportAnimation();
        alignHeadingUpNavigationViewport({ force: true });
        draw();

        const samples = [];
        const sample = () => {
          draw();
          samples.push({ y: worldToScreen(state.userLocation.point).y, horizon: tiltHorizonCanvasY() });
        };
        sample();
        navigateInApp("/find/lidl/");
        sample();
        for (let i = 0; i < 400 && (state.viewportAnimationTo != null || window.__frames.length); i += 1) {
          clock += 16;
          stepFrame(clock);
          sample();
        }
        return { samples, canvasHeight: els.canvas.height, selected: state.selected?.type ?? null };
      });

      expect(result.selected, "sanity: the place was selected").toBe("landmark");
      expect(result.samples.length, "frames were sampled through the move").toBeGreaterThan(10);
      const ys = result.samples.map((s) => s.y);
      const start = ys[0];
      const settled = ys[ys.length - 1];
      // A tenth of the canvas height is the room the marker may use on its way: a straight path with the
      // origin settling on its landing point stays within a few tens of pixels of that band.
      const slack = result.canvasHeight * 0.1;
      const low = Math.min(start, settled) - slack;
      const high = Math.max(start, settled) + slack;
      const worst = Math.max(...ys.map((y) => Math.max(low - y, y - high, 0)));
      expect(worst, `the You marker strayed ${worst.toFixed(0)}px outside ${start.toFixed(0)} -> ${settled.toFixed(0)}`).toBe(0);
      const horizonMax = Math.max(...result.samples.slice(1).map((s) => s.horizon));
      expect(horizonMax, "the horizon stays above the top of the canvas for the whole move").toBeLessThan(0);
    });
  }
});

// Reported geometry: a phone-sized viewport (393x800 CSS px at 2.75x) moving between two places ~65 m
// apart in heading-up. Pinned explicitly so the desktop and Pixel 5 projects run the same camera path.
test.describe("3D tilt marker during moves between two places (phone geometry)", () => {
  test.use({
    viewport: { width: 393, height: 800 },
    deviceScaleFactor: 2.75,
    isMobile: true,
    hasTouch: true,
    geolocation: { latitude: 51.6555, longitude: 0.0662, accuracy: 10 },
    permissions: ["geolocation"],
  });

  // The settled checks above only sample the camera once it has stopped. A move is a tween that runs
  // for about half a second, so this samples the "You" marker on every animation frame of each move and
  // asserts it never travels outside the band between where it started and where it lands. A
  // mid-move excursion (the marker flying far off the bottom of the phone and back) is exactly what the
  // settled checks cannot see.
  test("the \"You\" marker never flies past its start or end while moving between two places", async ({ page }) => {
    await setup(page, "/nearby");
    await expect.poll(() => page.evaluate(() => Math.abs((state.userLocation?.latitude ?? 0) - 51.6555) < 1e-6 && !state.userLocation.isDefault)).toBe(true);
    await page.evaluate(() => {
      state.map3dEnabled = true;
      state.compassHeadingTarget = 90;
      state.compassHeading = 90;
      state.renderedNavigationHeading = 90;
      state.compassLastEventAt = performance.now();
      state.tiltBetaTarget = 60;
      state.tiltBetaSmoothed = 60;
    });

    // The first visit runs in real time; the sampled moves below run on a clock moved by hand, so how many
    // frames a loaded runner manages to paint cannot change what is sampled (same approach as the
    // far-browse-anchor test above).
    await page.evaluate(() => navigateInApp("/find/the-plume-of-feathers/"));
    await expect.poll(() => page.evaluate(() => state.selected?.type)).toBe("landmark");
    await expect.poll(() => page.evaluate(() => state.viewportAnimationTo == null && !state.selectionTransition.viewportPending)).toBe(true);
    await page.evaluate(() => {
      window.__now = performance.now();
      window.__frames = [];
      window.requestAnimationFrame = (callback) => { window.__frames.push(callback); return window.__frames.length; };
      performance.now = () => window.__now;
    });

    // Navigates, then steps 16 ms frames until the move has landed, sampling the "You" marker on each.
    // Timers (the selection's own holds) still fire between steps, so the loop yields to the event loop.
    const move = (path) => page.evaluate(async (p) => {
      const ys = [];
      const sample = () => ys.push(worldToScreen(projectLonLat(state.userLocation.longitude, state.userLocation.latitude)).y);
      const landed = () => state.selected?.type === "landmark" && location.pathname === p
        && state.viewportAnimationTo == null && !state.selectionTransition.viewportPending && window.__frames.length === 0;
      state.compassLastEventAt = performance.now();
      sample();
      navigateInApp(p);
      sample();
      for (let i = 0; i < 2000 && !landed(); i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 0));
        window.__now += 16;
        state.compassLastEventAt = window.__now;
        const batch = window.__frames;
        window.__frames = [];
        for (const callback of batch) callback(window.__now);
        sample();
      }
      return { ys, landed: landed() };
    }, path);

    for (const path of ["/find/lidl/", "/find/the-plume-of-feathers/", "/find/lidl/"]) {
      const { ys, landed } = await move(path);
      expect(landed, `${path}: the move landed`).toBe(true);
      expect(ys.length, `${path}: the move is sampled over several frames, not a single snap`).toBeGreaterThan(8);
      const start = ys[0];
      const end = ys[ys.length - 1];
      const lo = Math.min(start, end);
      const hi = Math.max(start, end);
      const tolerance = 12;
      const worst = ys.reduce((acc, y) => (y < lo - tolerance || y > hi + tolerance ? Math.max(acc, Math.abs(y - (y < lo ? lo : hi))) : acc), 0);
      expect(worst, `${path}: the marker stayed between ${lo.toFixed(0)} and ${hi.toFixed(0)} (worst overshoot ${worst.toFixed(0)}px, range ${Math.min(...ys).toFixed(0)}..${Math.max(...ys).toFixed(0)})`).toBe(0);
    }
  });
});

test.describe("3D tilt pins when the compass heading is lost", () => {
  test.use({
    geolocation: FOREST_LOCATION,
    permissions: ["geolocation"],
    contextOptions: { reducedMotion: "no-preference" },
    viewport: { width: 393, height: 800 },
    hasTouch: true,
    isMobile: true,
  });

  test("pins behind the user grow back in step with the map easing north-up, with no jump at landing", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await gotoAndWaitForMap(page);
    await page.evaluate(() => {
      state.map3dEnabled = true;
      const gate = document.getElementById("locationGate");
      if (gate && !gate.hidden) gate.hidden = true;
    });
    await expect.poll(() => page.evaluate(() => Boolean(state.userLocation?.point))).toBe(true);
    await tiltTo(page, 80);
    const result = await page.evaluate(async () => {
      state.compassHeadingTarget = 120;
      state.compassHeading = 120;
      state.renderedNavigationHeading = 120;
      state.compassLastEventAt = performance.now();
      stopViewportAnimation();
      alignHeadingUpNavigationViewport({ force: true });
      draw();
      // The camera pivot sits on the ahead/behind boundary at every heading, so its scale depends only on the
      // influence and not on the heading turning underneath it.
      const point = () => cameraOriginPoint() || state.userLocation.point;
      const held = tiltPinScale(point());
      state.tiltBetaTarget = 80;
      dropCompassHeading();
      const easing = state.headingUpEntryAnim != null && state.headingUpEntryAnim.exit === true;
      const scales = [];
      const started = performance.now();
      while ((state.headingUpEntryAnim != null || scales.length < 3) && performance.now() - started < 5000) {
        scales.push(tiltPinScale(point()));
        await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
      }
      scales.push(tiltPinScale(point()));
      return { held, easing, scales };
    });
    expect(result.easing, "the heading exit eases rather than snapping").toBe(true);
    expect(result.held, "pins are collapsed while the heading is held at full tilt").toBeLessThan(0.95);
    expect(result.scales.length, "sampled while easing, then once more after landing").toBeGreaterThan(3);
    const scales = result.scales;
    const landed = scales[scales.length - 1];
    const lastEasing = scales[scales.length - 2];
    expect(landed, "pins are full size once the map has landed").toBeCloseTo(1, 5);
    // The frame before landing is at the very end of the ease; a per-frame step that is not tied to how many
    // frames a loaded machine managed would be flaky, so the landing step is what must stay small.
    expect(landed - lastEasing, `pin scale on the last eased frame ${lastEasing.toFixed(3)} against ${landed.toFixed(3)} after landing`).toBeLessThan(0.08);
    // Growing back, never collapsing further, and never overshooting full size.
    for (let i = 1; i < scales.length; i += 1) {
      expect(scales[i], `frame ${i} does not shrink the pins again`).toBeGreaterThanOrEqual(scales[i - 1] - 1e-6);
      expect(scales[i]).toBeLessThanOrEqual(1 + 1e-6);
    }
  });

  test("pins behind the user do not collapse in one frame when the heading returns mid-way through the exit ease", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await gotoAndWaitForMap(page);
    await page.evaluate(() => {
      state.map3dEnabled = true;
      const gate = document.getElementById("locationGate");
      if (gate && !gate.hidden) gate.hidden = true;
    });
    await expect.poll(() => page.evaluate(() => Boolean(state.userLocation?.point))).toBe(true);
    await tiltTo(page, 80);
    const result = await page.evaluate(async () => {
      state.compassHeadingTarget = 120;
      state.compassHeading = 120;
      state.renderedNavigationHeading = 120;
      state.compassLastEventAt = performance.now();
      stopViewportAnimation();
      alignHeadingUpNavigationViewport({ force: true });
      draw();
      const point = () => cameraOriginPoint() || state.userLocation.point;
      const nextFrame = () => new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
      const held = tiltPinScale(point());
      state.tiltBetaTarget = 80;
      dropCompassHeading();
      const anim = state.headingUpEntryAnim;
      const exiting = anim != null && anim.exit === true;
      // Stretch the exit so a frame is a small slice of it and any step at the return stands out.
      if (anim != null) anim.duration = 6000;
      const scales = [];
      // Each sample also keeps the wall-clock window it was taken in: tiltPinScale reads the clock somewhere inside
      // [before, after], so the time since the previous sample is at most after - previousBefore.
      const times = [];
      const sample = () => {
        const before = performance.now();
        scales.push(tiltPinScale(point()));
        times.push({ before, after: performance.now() });
      };
      // Ease until the exit is about half way, then bring the heading back.
      const started = performance.now();
      while (state.headingUpEntryAnim === anim && (performance.now() - anim.startTime) / anim.duration < 0.5 && performance.now() - started < 5000) {
        sample();
        await nextFrame();
      }
      const midExit = state.headingUpEntryAnim === anim;
      const beforeReturn = tiltPinScale(point());
      // Sampled straight before the heading returns, so the step across the return is timed from the return itself
      // rather than from the previous frame (the blend cannot have started any earlier).
      sample();
      state.compassHeadingTarget = 120;
      state.compassHeading = 120;
      state.compassLastEventAt = performance.now();
      alignHeadingUpNavigationViewport({ force: true });
      draw();
      sample();
      const settleStart = performance.now();
      while (scales.length < 400 && performance.now() - settleStart < 3000 && (state.headingUpEntryAnim != null || performance.now() - settleStart < 500)) {
        await nextFrame();
        sample();
      }
      return { held, exiting, midExit, beforeReturn, scales, times };
    });
    expect(result.exiting, "the heading exit eases rather than snapping").toBe(true);
    expect(result.midExit, "the heading returned while the exit ease was still running").toBe(true);
    expect(result.held, "pins are collapsed while the heading is held at full tilt").toBeLessThan(0.95);
    // The return blends over TILT_INFLUENCE_RETURN_MS (js/tilt.js) along a smootherstep, whose steepest slope is
    // 1.875 of the whole distance per unit of blend. Pin scale is linear in that blend, so the average rate of
    // change between any two samples can never exceed gap * 1.875 / 400 per millisecond, however coarse the
    // frames are. Judging the rate against the real elapsed time (not a fixed share of the gap per frame) keeps
    // a slow frame on a loaded machine from reading as a snap, while a one-frame collapse (the whole gap in the
    // few milliseconds around the return) is far above it. Nothing is skipped: a stalled frame has a large
    // elapsed time and so a large allowance, and the synchronous sample straight after the return has almost none.
    const RETURN_MS = 400;
    const MAX_BLEND_SLOPE = 1.875;
    const gap = result.beforeReturn - result.held;
    expect(gap, "the exit had relaxed the pins part of the way when the heading returned").toBeGreaterThan(0.05);
    const allowedPerMs = (gap * MAX_BLEND_SLOPE) / RETURN_MS;
    let worstRatio = 0;
    for (let i = 1; i < result.scales.length; i += 1) {
      const step = Math.abs(result.scales[i] - result.scales[i - 1]);
      const elapsed = Math.max(result.times[i].after - result.times[i - 1].before, 0);
      // 1.25x for the clock window and float noise, plus a rounding-sized floor so identical samples never fail.
      worstRatio = Math.max(worstRatio, (step - 1e-4) / Math.max(allowedPerMs * elapsed * 1.25, 1e-9));
    }
    expect(worstRatio, `pin scale moved ${worstRatio.toFixed(2)}x faster than the return blend allows (a gap of ${gap.toFixed(3)})`).toBeLessThanOrEqual(1);
  });
});
