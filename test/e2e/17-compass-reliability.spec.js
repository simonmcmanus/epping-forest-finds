// @ts-check
const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap } = require("./helpers");

// A GPS fix inside Epping Forest, so heading-up navigation can engage.
const FOREST_LOCATION = { latitude: 51.6538, longitude: 0.0400, accuracy: 10 };

test.describe("compass reliability", () => {
  test.use({ geolocation: FOREST_LOCATION, permissions: ["geolocation"] });

  test.beforeEach(async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await gotoAndWaitForMap(page);
    await page.evaluate(() => {
      state.compassHeadingSource = HEADING_SOURCE_NONE;
      state.compassHeading = null;
      state.compassHeadingTarget = null;
      state.compassLastEventAt = null;
      resetCompassCalibration();
    });
  });

  test("the map keeps pointing where the user is facing while a drifting sensor stream fires alongside the real one", async ({ page }) => {
    // On Android both events fire, interleaved, many times a second. Only the absolute one
    // measures from north; the other starts from an arbitrary zero and drifts. Feeding both
    // into one heading is what made the compass read "a bit off" one moment and completely
    // wrong the next.
    const readings = await page.evaluate(async () => {
      const targets = [];
      for (let i = 0; i < 8; i += 1) {
        window.dispatchEvent(new DeviceOrientationEvent("deviceorientationabsolute", {
          alpha: 270, beta: 10, gamma: 0, absolute: true,
        })); // facing east
        targets.push(state.compassHeadingTarget);
        window.dispatchEvent(new DeviceOrientationEvent("deviceorientation", {
          alpha: 0, beta: 10, gamma: 0, absolute: false,
        })); // the drifting stream, a quarter-turn out
        targets.push(state.compassHeadingTarget);
        await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
      }
      return { targets, heading: state.compassHeading, source: state.compassHeadingSource };
    });

    expect(readings.source, "the north-referenced stream must win").toBe(2);
    const settled = readings.targets.filter((value) => value !== null);
    expect(settled.length, "sanity: the absolute readings should have been trusted").toBeGreaterThan(0);
    for (const target of settled) {
      expect(target, "the heading must never swing to the drifting stream's bearing").toBe(90);
    }
    expect(Math.abs(readings.heading - 90), "the smoothed heading settles on east, not between the two").toBeLessThan(5);
  });

  test("sensor wobble does not shake the map, but a real turn still rotates it", async ({ page }) => {
    // Reported from the field on iPhone as the map feeling jumpy while the phone was held and tilted.
    // Readings within a degree or two of the current target are noise; a deliberate turn is not.
    const result = await page.evaluate(async () => {
      const fire = (heading) => window.dispatchEvent(new DeviceOrientationEvent("deviceorientationabsolute", {
        alpha: 360 - heading, beta: 30, gamma: 0, absolute: true,
      }));
      const frame = () => new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
      // Trust a steady heading of 100 first (the calibration gate needs agreeing readings).
      for (let i = 0; i < 6; i += 1) { fire(100); await frame(); }
      const steady = state.compassHeadingTarget;
      const targets = [];
      // Back to back, well inside the window after which a held reading is accepted as the new heading.
      for (const wobble of [100.8, 99.4, 100.5, 99.7, 100.9, 99.2]) {
        fire(wobble);
        targets.push(state.compassHeadingTarget);
      }
      fire(130); // a deliberate 30 degree turn
      await frame();
      return { steady, targets, afterTurn: state.compassHeadingTarget };
    });

    expect(result.steady, "sanity: a steady heading should have been trusted").toBeCloseTo(100, 0);
    for (const target of result.targets) {
      expect(target, "wobble inside the deadband must not move the target").toBe(result.steady);
    }
    expect(result.afterTurn, "a deliberate turn must move the target").toBeCloseTo(130, 0);
  });

  test("a heading already trusted from the drifting stream is dropped the moment a real bearing arrives", async ({ page }) => {
    const result = await page.evaluate(async () => {
      // A phone whose relative stream starts first: the app trusts it rather than leaving the
      // user with no compass at all. Gaps between dispatches are a microtask tick rather than
      // a real setTimeout: the calibration gate only trusts samples inside a trailing 900ms
      // window, and a CPU-starved runner can stretch five 20ms real timers past that window,
      // evicting the earliest sample before a fourth ever arrives -- flaking a test that has
      // nothing to do with real elapsed time.
      for (let i = 0; i < 5; i += 1) {
        window.dispatchEvent(new DeviceOrientationEvent("deviceorientation", {
          alpha: 0, beta: 10, gamma: 0, absolute: false,
        }));
        await Promise.resolve();
      }
      const relativeHeading = state.compassHeading;

      window.dispatchEvent(new DeviceOrientationEvent("deviceorientationabsolute", {
        alpha: 180, beta: 10, gamma: 0, absolute: true,
      }));
      return { relativeHeading, afterUpgrade: state.compassHeading, source: state.compassHeadingSource };
    });

    expect(result.relativeHeading, "a drifting heading beats no heading at all").not.toBeNull();
    expect(result.source).toBe(2);
    expect(
      result.afterUpgrade,
      "the two streams measure from different zeroes, so the map goes north-up and re-calibrates rather than keeping a bearing it now knows is arbitrary"
    ).toBeNull();
  });

  test("an iPhone does not rotate the map to a bearing its own magnetometer calls invalid", async ({ page }) => {
    await page.evaluate(() => setMap3dPreference(true)); // explicitly exercise Always tilt
    // iOS hands over webkitCompassAccuracy with every reading, and a negative value is its
    // documented way of saying the heading next to it is meaningless. Acting on one anyway is
    // how the map ended up pointing somewhere arbitrary on an iPhone.
    //
    // The assertion deliberately hangs on compassLastEventAt rather than on whether a heading
    // got trusted. Trusting one goes through the calibration gate, which needs four readings
    // inside a 900ms window -- and how many of these synthetic events land inside one window
    // depends on how fast the machine runs the dispatches. An earlier version of this test
    // asserted only the heading and passed against the unfixed code whenever the gate happened
    // not to fill. compassLastEventAt is written synchronously by the one line that accepts a
    // reading, so it says "this bearing was taken seriously" with no timing in the answer.
    const result = await page.evaluate(async () => {
      const fire = (accuracy) => {
        const event = new Event("deviceorientation");
        // webkitCompassHeading/Accuracy are iOS-only and not in the standard init dict, so
        // they go on the instance the way Safari itself exposes them.
        event.webkitCompassHeading = 210;
        event.webkitCompassAccuracy = accuracy;
        event.alpha = 90;
        event.beta = 20;
        event.gamma = 0;
        window.dispatchEvent(event);
      };

      for (let i = 0; i < 6; i += 1) {
        fire(-1); // magnetometer not calibrated
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      const whileInvalid = {
        accepted: state.compassLastEventAt !== null,
        heading: state.compassHeading,
        rotation: navigationMapRotationDegrees(),
        tiltBeta: state.tiltBetaTarget,
        sensorSeen: state.orientationLastEventAt !== null,
      };

      for (let i = 0; i < 6; i += 1) {
        fire(15); // magnetometer settles
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      return { whileInvalid, acceptedOnceValid: state.compassLastEventAt !== null };
    });

    expect(result.whileInvalid.accepted, "an invalid bearing must never be accepted as a compass reading").toBe(false);
    expect(result.whileInvalid.heading, "so it can never become the heading").toBeNull();
    expect(result.whileInvalid.rotation, "and the map stays north-up rather than rotating to nonsense").toBe(0);
    expect(result.whileInvalid.tiltBeta, "a bad magnetometer says nothing about pitch, so tilt still tracks").toBe(20);
    expect(
      result.whileInvalid.sensorSeen,
      "the sensor is still alive -- this is what makes the watchdog ask for a figure-8 instead of thrashing listeners"
    ).toBe(true);
    expect(result.acceptedOnceValid, "and a real bearing is taken as soon as the sensor settles").toBe(true);
  });

  test("the map starts redrawing again after an animation frame is dropped", async ({ page }) => {
    // Every loop in the app parks its pending rAF handle on state as a duplicate-loop guard.
    // A frame that never runs -- dropped on an app switch iOS never announced, or a callback
    // that threw -- leaves the handle set for ever and the guard becomes a "no loop at all"
    // lock: the map stops moving and only a reload brings it back.
    //
    // The dropped frame has to be a real one. Planting a made-up handle would leave any frame the
    // app already queued free to run later: it calls the original draw behind the paint counter's
    // back and cancels the recovery's frame, so nothing repaints. So queue a real frame and drop it.
    // The frames are driven from the test: requestAnimationFrame is replaced by a queue that only runs when the test
    // flushes it, so no frame the app queued earlier can run behind the paint counter, cancel the recovery's frame or
    // land after a real tick the test happened to wait for.
    const result = await page.evaluate(() => {
      releaseStrandedAnimationFrames(); // whatever real frames the app had queued are gone before the stub goes in
      const realRaf = window.requestAnimationFrame;
      const realCancel = window.cancelAnimationFrame;
      const queue = new Map();
      let nextId = 1000000;
      window.requestAnimationFrame = (callback) => { nextId += 1; queue.set(nextId, callback); return nextId; };
      window.cancelAnimationFrame = (id) => { queue.delete(id); };
      const flushFrame = () => {
        const due = [...queue.values()];
        queue.clear();
        due.forEach((callback) => callback(performance.now()));
      };
      const originalDraw = draw;
      try {
        requestDraw(); // the app has a frame queued...
        const wedgedHandle = state.animationFrame;
        cancelAnimationFrame(wedgedHandle); // ...and it is dropped: it will never run
        state.animationFrameRequestedAt = performance.now() - (ANIMATION_FRAME_WEDGED_MS + 1000);
        state.viewportAnimationTo = { scale: state.viewport.scale, tx: state.viewport.tx, ty: state.viewport.ty };

        requestDraw();
        const handleWhileWedged = state.animationFrame;
        const queuedWhileWedged = queue.size; // requestDraw refused to queue: the stale handle holds the guard

        let paints = 0;
        draw = function countingDraw(...args) {
          paints += 1;
          return originalDraw.apply(this, args);
        };

        const recovered = recoverWedgedAnimationFrames();
        const cameraFitBlocked = selectionCameraTransitionActive();

        requestDraw();
        flushFrame(); // the next frame runs what the recovery queued
        return { handleWhileWedged, wedgedHandle, paints, queuedWhileWedged, recovered, cameraFitBlocked };
      } finally {
        draw = originalDraw;
        window.requestAnimationFrame = realRaf;
        window.cancelAnimationFrame = realCancel;
        releaseStrandedAnimationFrames(); // stub handles out, real loops back in
        startCompassSmoothing();
        requestDraw();
      }
    });

    expect(result.queuedWhileWedged, "requestDraw queues no frame while the stale handle holds the guard").toBe(0);
    expect(
      result.handleWhileWedged,
      "the stale handle is the duplicate-loop guard, so requestDraw refuses to queue anything -- this is the freeze"
    ).toBe(result.wedgedHandle);
    expect(result.recovered, "the foreground watchdog should recognise the wedge").toBe(true);
    expect(result.paints, "the map must paint again without a reload").toBeGreaterThan(0);
    expect(
      result.cameraFitBlocked,
      "a stranded camera animation keeps alignHeadingUpNavigationViewport bailing on every call"
    ).toBe(false);
  });

  // Both of these look again within a few frames, long before the 10 second watchdog could.
  for (const { when, loops } of [
    { when: "the next compass reading", loops: ["animationFrame", "compassAnimationFrame"] },
    { when: "a finger on the map", loops: ["animationFrame"] },
  ]) {
    test(`a map left still by a dropped frame moves again at ${when}`, async ({ page }) => {
      const result = await page.evaluate(async ({ touch, dropped }) => {
        const fire = (heading) => window.dispatchEvent(new DeviceOrientationEvent("deviceorientationabsolute", {
          alpha: 360 - heading, beta: 0, gamma: 0, absolute: true,
        }));
        const frames = async (count) => {
          for (let i = 0; i < count; i += 1) await new Promise((resolve) => requestAnimationFrame(resolve));
        };
        for (let i = 0; i < 6; i += 1) { fire(90); await frames(1); }
        // Real queued frames, dropped: they will never run, and have been waiting longer than any busy page would make them.
        requestDraw();
        for (const loop of dropped) {
          cancelAnimationFrame(state[loop]);
          state[`${loop}RequestedAt`] = performance.now() - (ANIMATION_FRAME_WEDGED_MS + 1000);
        }
        const originalDraw = draw;
        let paints = 0;
        draw = function countingDraw(...args) { paints += 1; return originalDraw.apply(this, args); };
        try {
          if (touch) {
            const box = els.canvas.getBoundingClientRect();
            const press = (type) => els.canvas.dispatchEvent(new PointerEvent(type, {
              pointerId: 61, pointerType: "touch", isPrimary: true, bubbles: true, cancelable: true,
              clientX: box.left + box.width / 2, clientY: box.top + box.height / 5,
            }));
            press("pointerdown");
            await frames(3);
            press("pointercancel");
          } else {
            fire(180);
            // Waits for the turn itself, however many frames a busy runner takes over it.
            const deadline = performance.now() + 10000;
            while (!(state.compassHeading > 100 && paints > 0) && performance.now() < deadline) await frames(1);
          }
          return { paints, heading: state.compassHeading };
        } finally {
          draw = originalDraw;
        }
      }, { touch: when === "a finger on the map", dropped: loops });

      expect(result.paints, "the map paints again").toBeGreaterThan(0);
      if (when === "the next compass reading") expect(result.heading, "the compass turns to the new direction").toBeGreaterThan(100);
    });
  }

  test("directions resume after a compass frame fails while new readings keep arriving", async ({ page }) => {
    const result = await page.evaluate(async () => {
      const fire = (heading) => window.dispatchEvent(new DeviceOrientationEvent("deviceorientationabsolute", {
        alpha: 360 - heading, beta: 0, gamma: 0, absolute: true,
      }));
      for (let i = 0; i < 6; i += 1) fire(90);
      const originalUpdate = updateOverviewDirectionArrows;
      let failed = false;
      updateOverviewDirectionArrows = function () {
        failed = true;
        throw new Error("simulated transient compass render failure");
      };
      await new Promise((resolve) => requestAnimationFrame(resolve));
      updateOverviewDirectionArrows = originalUpdate;
      const frozen = state.compassHeading;
      fire(180);
      const recovered = recoverWedgedAnimationFrames(performance.now() + ANIMATION_FRAME_WEDGED_MS + 1000);
      return { failed, frozen, recovered };
    });
    expect(result.frozen).toBeCloseTo(90, 0);
    expect(result.failed, "the actual compass animation callback must have failed").toBe(true);
    expect(result.recovered, "the watchdog must restart directions even though the sensor never stopped").toBe(true);
    await expect.poll(() => page.evaluate(() => state.compassHeading)).toBeGreaterThan(170);
    // Flat navigation finishes the live turn with a CSS rotation over the last painted map.
    await expect.poll(() => page.evaluate(() => {
      const matrix = new DOMMatrix(getComputedStyle(els.canvas).transform);
      const cssRotation = Math.atan2(matrix.b, matrix.a) * 180 / Math.PI;
      return Math.abs(shortestCompassDelta(-180, navigationMapRotationDegrees() + cssRotation));
    })).toBeLessThan(5);
  });

  test("a failed camera animation does not leave compass following permanently blocked", async ({ page }) => {
    const result = await page.evaluate(async () => {
      const originalRequestDraw = requestDraw;
      let failed = false;
      requestDraw = () => {
        failed = true;
        throw new Error("simulated transient camera render failure");
      };
      moveCamera({ ...state.viewport, tx: state.viewport.tx + 100 }, 500);
      await new Promise((resolve) => requestAnimationFrame(resolve));
      requestDraw = originalRequestDraw;
      const blockedBefore = selectionCameraTransitionActive();
      const recovered = recoverWedgedAnimationFrames(performance.now() + ANIMATION_FRAME_WEDGED_MS + 1000);
      return { failed, blockedBefore, recovered, blockedAfter: selectionCameraTransitionActive() };
    });
    expect(result.failed).toBe(true);
    expect(result.blockedBefore).toBe(true);
    expect(result.recovered, "a failed camera frame must remain visible to the watchdog").toBe(true);
    expect(result.blockedAfter, "compass following must be allowed to fit the camera again").toBe(false);
  });

  test("returning to the app in the same spot keeps the heading instead of spinning back to north", async ({ page }) => {
    // Reported from the field: putting the phone down (sensor goes stale) and picking it back
    // up re-rotated the map from north even though the walker had not moved an inch.
    const result = await page.evaluate(async () => {
      state.compassHeading = 90;
      state.compassHeadingTarget = 90;
      state.renderedNavigationHeading = 90;
      const staleAt = performance.now() - (COMPASS_STALE_MS + 1000);
      state.compassLastEventAt = staleAt;
      state.orientationLastEventAt = staleAt;
      // pauseBackgroundedTracking snapshots this on the way out; simulate the walker having
      // stayed exactly where they were the whole time.
      state.backgroundedUserLocation = { latitude: state.userLocation.latitude, longitude: state.userLocation.longitude };

      recoverStalledCompass();
      return { heading: state.compassHeading, rendered: state.renderedNavigationHeading };
    });

    expect(result.heading, "an unchanged position means the last heading is still a good guess").toBe(90);
    expect(result.rendered, "so nothing should spin back to north with no movement to justify it").toBe(90);
  });

  test("returning to the app after genuinely moving still resets the heading", async ({ page }) => {
    const result = await page.evaluate(async () => {
      state.compassHeading = 90;
      state.compassHeadingTarget = 90;
      state.renderedNavigationHeading = 90;
      const staleAt = performance.now() - (COMPASS_STALE_MS + 1000);
      state.compassLastEventAt = staleAt;
      state.orientationLastEventAt = staleAt;
      // Roughly 200m south of where the app actually is now -- a real relocation, not GPS wander.
      state.backgroundedUserLocation = { latitude: state.userLocation.latitude - 0.0018, longitude: state.userLocation.longitude };

      recoverStalledCompass();
      return { heading: state.compassHeading, rendered: state.renderedNavigationHeading };
    });

    expect(result.heading, "a real relocation makes the old heading untrustworthy").toBeNull();
    expect(result.rendered).toBeNull();
  });

  test("losing the compass heading turns the map back to north instead of snapping", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.evaluate(() => {
      state.selected = null;
      state.compassHeading = 90;
      state.compassHeadingTarget = 90;
      state.compassLastEventAt = performance.now();
      state.renderedNavigationHeading = 90;
      state.headingUpEntryAnim = null;
      // The walker has moved since the app was last foregrounded and the sensor has gone quiet.
      const staleAt = performance.now() - (COMPASS_STALE_MS + 1000);
      state.compassLastEventAt = staleAt;
      state.orientationLastEventAt = staleAt;
      state.backgroundedUserLocation = { latitude: state.userLocation.latitude - 0.0018, longitude: state.userLocation.longitude };
      // The ease is timed from performance.now(), so a slow frame on a loaded runner could carry it past the
      // first sample. Drive the clock from the test instead: it only moves when a sampled frame advances it.
      const realNow = performance.now.bind(performance);
      let fakeNow = realNow();
      window.__realPerfNow = realNow;
      window.__advanceClock = (ms) => { fakeNow += ms; };
      performance.now = () => fakeNow;
      recoverStalledCompass();
    });
    expect(await page.evaluate(() => state.compassHeading), "the heading is gone").toBeNull();
    // The drawn heading is still part-way round on the next frames rather than already at north.
    const seen = await page.evaluate(async () => {
      const drawn = [];
      try {
        for (let i = 0; i < 40; i += 1) {
          await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
          drawn.push(state.renderedNavigationHeading);
          window.__advanceClock(16);
        }
      } finally {
        performance.now = window.__realPerfNow;
      }
      return drawn;
    });
    expect(seen[0], "the first frame is still near the heading it was drawn at").toBeGreaterThan(45);
    expect(seen.some((value) => value > 0 && value < 90), "the map turns through the angles between").toBe(true);
    const angles = seen.filter((value) => value != null);
    expect(angles.every((value, i) => i === 0 || value <= angles[i - 1]), "it only ever turns toward north").toBe(true);
    await expect.poll(() => page.evaluate(() => state.renderedNavigationHeading), "it lands north-up").toBeNull();
  });

  test("the first heading-up activation of a session turns in from north instead of jumping to the heading", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    const result = await page.evaluate(async () => {
      state.renderedNavigationHeading = null;
      state.headingUpEntryAnim = null;
      state.compassHeading = 90;
      state.compassHeadingTarget = 90;
      state.selected = null; // nearby overview, not a selected destination

      prepareCanvasForDraw();
      return { entryAnim: Boolean(state.headingUpEntryAnim), rendered: state.renderedNavigationHeading };
    });

    expect(result.entryAnim, "the heading is eased in").toBe(true);
    expect(result.rendered, "the first frame is still the north-up map that was on screen").toBe(0);
  });
});

// The sensor reports where the phone's top edge points; the map must follow where the SCREEN's top
// points. Turned sideways those differ by screen.orientation.angle. Physical scene: the user stands
// facing east holding the phone so that the top of the screen is toward east, whichever way the
// phone is turned. Rotated counter-clockwise to landscape (angle 90) the top edge points north;
// rotated clockwise (angle 270) it points south. The map must show the same orientation each time.
test.describe("compass heading while the phone is turned sideways", () => {
  test.use({ geolocation: FOREST_LOCATION, permissions: ["geolocation"] });

  const cases = [
    { name: "portrait", angle: 0, alpha: 270, viewport: { width: 390, height: 844 } },
    { name: "landscape rotated counter-clockwise", angle: 90, alpha: 0, viewport: { width: 844, height: 390 } },
    { name: "landscape rotated clockwise", angle: 270, alpha: 180, viewport: { width: 844, height: 390 } },
  ];

  for (const scene of cases) {
    test(`facing east gives the same map orientation in ${scene.name} (screen angle ${scene.angle})`, async ({ page }) => {
      await page.addInitScript((angle) => {
        Object.defineProperty(window.screen, "orientation", {
          configurable: true,
          get: () => ({ angle, type: angle === 0 ? "portrait-primary" : "landscape-primary", addEventListener() {}, removeEventListener() {} }),
        });
      }, scene.angle);
      await page.setViewportSize(scene.viewport);
      await skipOnboarding(page);
      await mockCowApi(page);
      await gotoAndWaitForMap(page);
      await page.evaluate(() => {
        state.compassHeadingSource = HEADING_SOURCE_NONE;
        state.compassHeading = null;
        state.compassHeadingTarget = null;
        state.compassLastEventAt = null;
        resetCompassCalibration();
      });

      const result = await page.evaluate(async (alpha) => {
        for (let i = 0; i < 8; i += 1) {
          window.dispatchEvent(new DeviceOrientationEvent("deviceorientationabsolute", {
            alpha, beta: 10, gamma: 0, absolute: true,
          }));
          await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
        }
        return { heading: state.compassHeading, rotationOffEast: Math.abs(shortestCompassDelta(-90, navigationMapRotationDegrees())) };
      }, scene.alpha);

      expect(result.heading, "the heading is where the screen's top points, not the phone's top edge").toBeCloseTo(90, 0);
      expect(result.rotationOffEast, "the map is turned to put east at the top of the screen").toBeLessThan(1);
    });
  }
});
