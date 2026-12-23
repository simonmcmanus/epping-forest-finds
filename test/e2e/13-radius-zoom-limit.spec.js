// @ts-check
const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap } = require("./helpers");

test.describe("Radius zoom limit feedback", () => {
  test.use({
    contextOptions: { reducedMotion: "no-preference" },
    geolocation: { latitude: 51.665, longitude: 0.045, accuracy: 10 },
    permissions: ["geolocation"],
  });

  for (const input of ["wheel", "pinch", "safari"]) {
    for (const limit of ["floor", "ceiling"]) {
      test(`${input} at the ${limit} gently throbs on the exact radius edge until released`, { tag: input !== "pinch" ? "@desktop" : [] }, async ({ page }, testInfo) => {
        await skipOnboarding(page);
        await mockCowApi(page);
        await gotoAndWaitForMap(page);
        await expect(page.locator("[data-load-step='location']")).toHaveClass(/done/);
        await expect.poll(() => page.evaluate(() => state.viewportAnimationFrame == null)).toBe(true);
        const clockTime = new Date("2026-11-15T12:00:00Z");
        await page.clock.install({ time: clockTime });
        await page.clock.pauseAt(new Date(clockTime.getTime() + 10_000));
        await page.evaluate((limit) => {
          state.walkingDistanceMinutes = limit === "floor" ? walkingRadiusFloorMinutes(nearbyOrigin()) : WALKING_RADIUS_MAX_MINUTES;
          ensureOverviewTargetsVisible({ animate: false, force: true });
          // Render the actual rim on a transparent canvas to measure the colour independently
          // of map tiles, labels and camera movement. The centre must remain transparent.
          window.__sampleRim = () => {
            const canvas = document.createElement("canvas");
            canvas.width = canvas.height = 160;
            const ctx = canvas.getContext("2d");
            drawWalkingRadiusLimitFeedback(ctx, { x: 80, y: 80 }, 60, false, 1);
            const data = ctx.getImageData(0, 0, 160, 160).data;
            let red = 0;
            for (let i = 0; i < data.length; i += 4) red += Math.max(0, data[i] - data[i + 1]) * data[i + 3] / 255;
            const alpha = (x) => ctx.getImageData(x, 80, 1, 1).data[3];
            let brightest = 0;
            for (let x = 120; x < 159; x++) if (alpha(x) > alpha(brightest)) brightest = x;
            return { red, brightest, edgeAlpha: Math.max(alpha(139), alpha(140)), nearAlpha: alpha(145), farAlpha: alpha(155), outsideAlpha: alpha(159), innerAlpha: alpha(130), outerAlpha: alpha(149), centreAlpha: alpha(80), core: Array.from(ctx.getImageData(140, 80, 1, 1).data), image: canvas.toDataURL() };
          };
        }, limit);
        const before = await page.evaluate(() => window.__sampleRim());
        await page.evaluate(({ input, limit }) => {
          const canvas = els.canvas;
          const rect = canvas.getBoundingClientRect();
          const x = rect.left + rect.width / 2, y = rect.top + rect.height / 3;
          if (input === "wheel") {
            canvas.dispatchEvent(new WheelEvent("wheel", { deltaY: limit === "floor" ? -100 : 100, clientX: x, clientY: y, bubbles: true, cancelable: true }));
          } else if (input === "safari") {
            canvas.dispatchEvent(new Event("gesturestart", { bubbles: true, cancelable: true }));
            const event = new Event("gesturechange", { bubbles: true, cancelable: true });
            Object.defineProperty(event, "scale", { value: limit === "floor" ? 2 : 0.5 });
            canvas.dispatchEvent(event);
          } else {
            canvas.setPointerCapture = () => {};
            for (const [type, id, dx] of [["pointerdown", 7101, -40], ["pointerdown", 7102, 40], ["pointermove", 7102, limit === "floor" ? 120 : 0]]) {
              canvas.dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: "touch", clientX: x + dx, clientY: y, bubbles: true, cancelable: true }));
            }
          }
        }, { input, limit });
        // Flush the pinch's coalesced request once, then advance time without rendering every
        // intermediate map frame. We sample the actual canvas at each visual milestone.
        await page.clock.runFor(16);
        const advance = async (ms) => {
          if (input === "wheel") {
            // Wheel input stays live only while the reader keeps trying to scroll.
            for (let elapsed = 0; elapsed < ms; elapsed += 200) {
              await page.evaluate((limit) => els.canvas.dispatchEvent(new WheelEvent("wheel", {
                deltaY: limit === "floor" ? -100 : 100, bubbles: true, cancelable: true,
              })), limit);
              await page.clock.fastForward(Math.min(200, ms - elapsed));
            }
          } else if (input === "safari") {
            for (let elapsed = 0; elapsed < ms; elapsed += 400) {
              await page.evaluate((limit) => {
                const event = new Event("gesturechange", { bubbles: true, cancelable: true });
                Object.defineProperty(event, "scale", { value: limit === "floor" ? 2 : 0.5 });
                els.canvas.dispatchEvent(event);
              }, limit);
              await page.clock.fastForward(Math.min(400, ms - elapsed));
            }
          } else await page.clock.fastForward(ms);
        };
        await advance(90);
        const rising = await page.evaluate(() => window.__sampleRim());
        expect(rising.red).toBeGreaterThan(before.red + 100);
        await advance(410);
        const peak = await page.evaluate(() => window.__sampleRim());
        expect(peak.red).toBeGreaterThan(rising.red);
        expect(Math.abs(peak.brightest - 140)).toBeLessThanOrEqual(1);
        expect(peak.edgeAlpha, "the edge is strong enough to read over the map").toBeGreaterThan(140);
        expect(peak.edgeAlpha).toBeGreaterThan(peak.nearAlpha);
        expect(peak.nearAlpha).toBeGreaterThan(peak.farAlpha);
        expect(peak.outerAlpha).toBeGreaterThan(peak.innerAlpha);
        expect(peak.farAlpha).toBeGreaterThanOrEqual(peak.outsideAlpha);
        expect(peak.centreAlpha).toBe(0);
        const [coreR, coreG, coreB] = peak.core;
        expect(coreR, "the limit core is a strong red").toBeGreaterThan(150);
        expect(coreB, "crimson-leaning garnet, not the orange-leaning error red").toBeGreaterThan(coreG);
        expect(coreG, "a deep garnet at the translucent peak, not the paler rose of the earlier look").toBeLessThan(70);
        await advance(1000);
        const trough = await page.evaluate(() => window.__sampleRim());
        expect(trough.red).toBeGreaterThan(before.red);
        expect(trough.red).toBeLessThan(peak.red);
        await advance(500);
        expect((await page.evaluate(() => window.__sampleRim())).red).toBeGreaterThan(trough.red);
        await page.evaluate((input) => {
          if (input === "pinch") {
            for (const id of [7101, 7102]) els.canvas.dispatchEvent(new PointerEvent("pointerup", {
              pointerId: id, pointerType: "touch", bubbles: true, cancelable: true,
            }));
          } else if (input === "safari") els.canvas.dispatchEvent(new Event("gestureend", { bubbles: true, cancelable: true }));
        }, input);
        await page.clock.fastForward(220);
        if (input === "wheel") await page.clock.fastForward(380);
        await page.clock.fastForward(280);
        const after = await page.evaluate(() => window.__sampleRim());
        expect(after.red).toBe(before.red);
        for (const [name, sample] of [["before", before], ["red-feedback", peak], ["after", after]]) {
          await testInfo.attach(name, { body: Buffer.from(sample.image.split(",")[1], "base64"), contentType: "image/png" });
        }
      });
    }
  }

  test("reduced motion keeps the edge steady while blocked and fades it on release", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await skipOnboarding(page);
    await mockCowApi(page);
    await gotoAndWaitForMap(page);
    await expect(page.locator("[data-load-step='location']")).toHaveClass(/done/);
    await expect.poll(() => page.evaluate(() => state.viewportAnimationFrame == null)).toBe(true);
    const time = new Date("2026-11-15T12:00:00Z");
    await page.clock.install({ time });
    await page.clock.pauseAt(new Date(time.getTime() + 10_000));
    await page.evaluate(() => {
      state.walkingDistanceMinutes = walkingRadiusFloorMinutes(nearbyOrigin());
      els.canvas.dispatchEvent(new Event("gesturestart", { bubbles: true, cancelable: true }));
      const change = new Event("gesturechange", { bubbles: true, cancelable: true });
      Object.defineProperty(change, "scale", { value: 2 });
      els.canvas.dispatchEvent(change);
    });
    const sample = () => page.evaluate(() => {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 160;
      const ctx = canvas.getContext("2d");
      drawWalkingRadiusLimitFeedback(ctx, { x: 80, y: 80 }, 60, false, 1);
      return ctx.getImageData(139, 80, 1, 1).data[3];
    });
    await page.clock.runFor(16);
    const notice = page.locator(".walk-radius-floor-notice");
    await expect(notice).toBeVisible();
    expect(await notice.evaluate((el) => el.getAnimations().filter((a) => a.playState === "running").length),
      "reduced motion also keeps the supporting notice still").toBe(0);
    await page.clock.fastForward(400);
    const steady = await sample();
    expect(steady, "reduced-motion feedback remains clearly visible").toBeGreaterThan(120);
    await page.clock.fastForward(380);
    expect(await sample()).toBe(steady);
    await page.evaluate(() => els.canvas.dispatchEvent(new Event("gestureend", { bubbles: true, cancelable: true })));
    await page.clock.fastForward(280);
    expect(await sample()).toBe(0);
  });


  for (const tilted of [false, true]) {
    test(`the visible ${tilted ? "tilted" : "flat"} overlay lights the radius edge and clears on release`, async ({ page }, testInfo) => {
      await skipOnboarding(page);
      await mockCowApi(page);
      await gotoAndWaitForMap(page);
      await expect(page.locator("[data-load-step='location']")).toHaveClass(/done/);
      await expect.poll(() => page.evaluate(() => state.viewportAnimationFrame == null)).toBe(true);
      await page.evaluate((tilted) => {
        if (tilted) {
          state.map3dEnabled = true;
          state.compassHeadingTarget = state.compassHeading = state.renderedNavigationHeading = 0;
          state.compassLastEventAt = performance.now();
          state.tiltBetaTarget = state.tiltBetaSmoothed = 50;
        }
        state.walkingDistanceMinutes = walkingRadiusFloorMinutes(nearbyOrigin());
        ensureOverviewTargetsVisible({ animate: false, force: true });
        draw();
      }, tilted);
      expect(await page.evaluate(() => tiltActive())).toBe(tilted);
      const time = new Date("2026-11-15T12:00:00Z");
      await page.clock.install({ time });
      await page.clock.pauseAt(new Date(time.getTime() + 10_000));
      // withoutLimitLight nulls the private _walkingRadiusLimitFeedback.startedAt for one draw
      // (walkingRadiusLimitOpacity returns 0 when it is null). If that convention changes, the lit
      // reading no longer exceeds the unlit one by 500 and the test fails loudly, never passes silently.
      // detail adds the overlay image and the per-point red, for the failure diagnostics only.
      const sample = (withoutLimitLight = false, detail = false) => page.evaluate(([withoutLimitLight, detail]) => {
        // Exercise the actual display integration, so dropping the feedback from drawOverlay
        // cannot pass merely because an isolated helper can still paint a red circle.
        // withoutLimitLight paints the same frame with the limit light switched off, so the ring
        // can be read as it looks with nothing but the rest of the map on it.
        const feedback = _walkingRadiusLimitFeedback, startedAt = feedback.startedAt;
        if (withoutLimitLight) feedback.startedAt = null;
        try { drawOverlay(); } finally { feedback.startedAt = startedAt; }
        const { center, radiusPx, tilted } = walkingRadiusScreenGeometry(true);
        const ctx = els.overlayCanvas.getContext("2d");
        const scale = state.canvasMotion.scale;
        let red = 0, samples = 0;
        const points = [];
        for (let i = 0; i < 64; i++) {
          const a = i * Math.PI * 2 / 64;
          const flat = { x: center.x + radiusPx * Math.cos(a), y: center.y + radiusPx * Math.sin(a) };
          const point = tilted ? tiltProjectScreenPoint(flat) : flat;
          const x = Math.round(point.x * scale), y = Math.round(point.y * scale);
          if (x < 1 || y < 1 || x >= ctx.canvas.width - 1 || y >= ctx.canvas.height - 1) continue;
          samples++;
          const data = ctx.getImageData(x - 1, y - 1, 3, 3).data;
          let pointRed = 0;
          for (let j = 0; j < data.length; j += 4) pointRed += Math.max(0, data[j] - data[j + 1]) * data[j + 3] / 255;
          red += pointRed;
          if (detail && pointRed > 1) points.push({ i, x, y, red: Math.round(pointRed * 10) / 10 });
        }
        const top = { x: center.x, y: center.y - radiusPx };
        const point = tilted ? tiltProjectScreenPoint(top) : top;
        const pixels = ctx.getImageData(Math.round(point.x * scale) - 1, Math.round(point.y * scale) - 1, 3, 3).data;
        let redOverBlue = -255;
        for (let i = 0; i < pixels.length; i += 4) redOverBlue = Math.max(redOverBlue, pixels[i] - pixels[i + 2]);
        return { red, samples, redOverBlue, ...(detail ? { points, image: els.overlayCanvas.toDataURL() } : {}) };
      }, [withoutLimitLight, detail]);
      expect((await sample()).samples).toBeGreaterThan(8);
      // Regression proof, not app behaviour: on CI, unidentified red content near the ring (cause not
      // established, see #587) appeared after the first reading and made it a poor unlit baseline.
      // This injected red mark reproduces that signature deterministically (red turning up on the
      // ring after the early reading, unrelated to the limit light).
      await page.evaluate(() => {
        // Hooked on a step that runs after the pins, so no pin can cover the mark.
        const drawOverlayHookOriginal = window.drawMovedReports;
        window.drawMovedReports = function (ctx, toScreen) {
          drawOverlayHookOriginal.call(this, ctx, toScreen);
          const { center, radiusPx, tilted } = walkingRadiusScreenGeometry(true);
          const side = { x: center.x + radiusPx * Math.SQRT1_2, y: center.y - radiusPx * Math.SQRT1_2 };
          const point = tilted ? tiltProjectScreenPoint(side) : side;
          ctx.save();
          ctx.fillStyle = "rgb(200, 30, 30)";
          ctx.fillRect(point.x - 6, point.y - 6, 12, 12);
          ctx.restore();
        };
      });
      await page.evaluate(() => {
        els.canvas.dispatchEvent(new Event("gesturestart", { bubbles: true, cancelable: true }));
        const change = new Event("gesturechange", { bubbles: true, cancelable: true });
        Object.defineProperty(change, "scale", { value: 2 });
        els.canvas.dispatchEvent(change);
      });
      await page.clock.runFor(16);
      await page.clock.fastForward(380);
      try {
        const lit = await sample();
        const litWithout = await sample(true);
        expect(lit.red).toBeGreaterThan(litWithout.red + 500);
        if (tilted) expect(lit.redOverBlue, "the radar wash must not turn the limit edge purple").toBeGreaterThan(20);
        await page.evaluate(() => els.canvas.dispatchEvent(new Event("gestureend", { bubbles: true, cancelable: true })));
        await page.clock.fastForward(280);
        // The release fade is a 260 ms curve on the app's own clock. Wait for the app to report the
        // light fully gone (stepping the paused clock a frame at a time) rather than trusting that one
        // jump landed past the end of the curve. Probable cause of the CI flake, not reproduced locally:
        // a sample taken a few tens of ms before the curve ends still carries about 1% of the lit colour.
        // The extra stepping is bounded: a release that is still lit after four more frames (about
        // 340 ms after the gesture ended, against a 260 ms curve) is a slow release, and fails here.
        for (let extraFrames = 0; ; extraFrames++) {
          const opacity = await page.evaluate(() => walkingRadiusLimitOpacity());
          if (opacity === 0) break;
          expect(extraFrames, "the radius edge light is gone within four frames of the 280 ms wait").toBeLessThan(4);
          await page.clock.runFor(16);
        }
        // Compared with the ring as it looks right now without the limit light, not with the reading
        // from before the gesture: other red on the ring is not a lingering light.
        const released = await sample();
        const releasedWithout = await sample(true);
        expect(released.red).toBeLessThan(releasedWithout.red + 100);
      } catch (error) {
        // Failure-only diagnostics: identify what is red on the ring. No effect on pass or fail.
        for (const [name, without] of [["ring-with-light", false], ["ring-without-light", true]]) {
          const detail = await sample(without, true).catch(() => null);
          if (!detail) continue;
          const { image, ...numbers } = detail;
          await testInfo.attach(`${name}-overlay.png`, { body: Buffer.from(image.split(",")[1], "base64"), contentType: "image/png" });
          await testInfo.attach(`${name}-points.json`, { body: JSON.stringify(numbers, null, 2), contentType: "application/json" });
        }
        throw error;
      }
    });
  }


  test("a new wheel attempt during release resumes the entire light without a visual jump", { tag: "@desktop" }, async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await gotoAndWaitForMap(page);
    await expect(page.locator("[data-load-step='location']")).toHaveClass(/done/);
    await expect.poll(() => page.evaluate(() => state.viewportAnimationFrame == null)).toBe(true);
    const time = new Date("2026-11-15T12:00:00Z");
    await page.clock.install({ time });
    await page.clock.pauseAt(new Date(time.getTime() + 10_000));
    await page.evaluate(() => { state.walkingDistanceMinutes = walkingRadiusFloorMinutes(nearbyOrigin()); });
    const wheel = () => page.evaluate(() => els.canvas.dispatchEvent(new WheelEvent("wheel", {
      deltaY: -100, bubbles: true, cancelable: true,
    })));
    const sample = () => page.evaluate(() => {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 160;
      drawWalkingRadiusLimitFeedback(canvas.getContext("2d"), { x: 80, y: 80 }, 60, false, 1);
      return canvas.toDataURL();
    });
    await wheel();
    await page.clock.fastForward(120);
    await page.clock.fastForward(100);
    await page.clock.fastForward(380);
    await page.clock.fastForward(80);
    const releasing = await sample();
    await wheel();
    expect(await sample(), "core and halo preserve their current light").toBe(releasing);
    await page.clock.fastForward(120);
    expect(await sample(), "the resumed light continues breathing").not.toBe(releasing);
  });


  for (const interval of [400, 560]) {
    test(`ordinary wheel notches ${interval}ms apart keep one continuous limit light`, { tag: "@desktop" }, async ({ page }) => {
      await skipOnboarding(page);
      await mockCowApi(page);
      await gotoAndWaitForMap(page);
      await expect(page.locator("[data-load-step='location']")).toHaveClass(/done/);
      await expect.poll(() => page.evaluate(() => state.viewportAnimationFrame == null)).toBe(true);
      await page.evaluate(() => {
        state.walkingDistanceMinutes = walkingRadiusFloorMinutes(nearbyOrigin());
        ensureOverviewTargetsVisible({ animate: false, force: true });
        draw();
      });
      const time = new Date("2026-11-15T12:00:00Z");
      await page.clock.install({ time });
      await page.clock.pauseAt(new Date(time.getTime() + 10_000));
      const samples = [];
      for (let elapsed = 0; elapsed < 1600; elapsed += 20) {
        if (elapsed % interval === 0) await page.evaluate(() => els.canvas.dispatchEvent(new WheelEvent("wheel", {
          deltaY: -100, bubbles: true, cancelable: true,
        })));
        await page.clock.fastForward(20);
        if (elapsed < 160) continue;
        samples.push(await page.evaluate(() => {
          drawOverlay();
          const { center, radiusPx } = walkingRadiusScreenGeometry(true);
          const ctx = els.overlayCanvas.getContext("2d"), scale = state.canvasMotion.scale;
          const edges = [];
          for (let i = 0; i < 8; i++) {
            const angle = i * Math.PI / 4;
            const x = Math.round((center.x + radiusPx * Math.cos(angle)) * scale);
            const y = Math.round((center.y + radiusPx * Math.sin(angle)) * scale);
            if (x < 1 || y < 1 || x >= ctx.canvas.width - 1 || y >= ctx.canvas.height - 1) continue;
            const pixels = ctx.getImageData(x - 1, y - 1, 3, 3).data;
            let alpha = 0;
            for (let j = 3; j < pixels.length; j += 4) alpha = Math.max(alpha, pixels[j] / 255);
            edges.push(alpha);
          }
          edges.sort((a, b) => a - b);
          return { light: walkingRadiusLimitOpacity(), edge: edges[Math.floor(edges.length / 2)] };
        }));
      }
      expect(Math.min(...samples.map((s) => s.light)), "regular input must not repeatedly fade and restart").toBeGreaterThan(0.5);
      expect(Math.min(...samples.map((s) => s.edge)), "the visible boundary stays lit between notches").toBeGreaterThan(0.5);
      if (interval === 400) {
        // Cancellation must end even a light whose wheel gesture has already settled.
        await page.evaluate(() => window.dispatchEvent(new Event("blur")));
        await page.clock.fastForward(280);
        expect(await page.evaluate(() => walkingRadiusLimitOpacity()), "blur cancels the pending visual grace").toBe(0);
      }
      await page.clock.fastForward(600);
      await page.clock.fastForward(280);
      expect(await page.evaluate(() => walkingRadiusLimitOpacity())).toBe(0);
    });
  }

  test("pressing the map after wheel settling cancels the remaining limit light", { tag: "@desktop" }, async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await gotoAndWaitForMap(page);
    await expect(page.locator("[data-load-step='location']")).toHaveClass(/done/);
    await expect.poll(() => page.evaluate(() => state.viewportAnimationFrame == null)).toBe(true);
    await page.evaluate(() => { state.walkingDistanceMinutes = walkingRadiusFloorMinutes(nearbyOrigin()); });
    const time = new Date("2026-11-15T12:00:00Z");
    await page.clock.install({ time });
    await page.clock.pauseAt(new Date(time.getTime() + 10_000));
    await page.evaluate(() => els.canvas.dispatchEvent(new WheelEvent("wheel", {
      deltaY: -100, bubbles: true, cancelable: true,
    })));
    await page.clock.fastForward(300);
    expect(await page.evaluate(() => walkingRadiusLimitOpacity())).toBeGreaterThan(0.5);
    await page.evaluate(() => {
      els.canvas.setPointerCapture = () => {};
      const rect = els.canvas.getBoundingClientRect();
      els.canvas.dispatchEvent(new PointerEvent("pointerdown", {
        pointerId: 7201, pointerType: "touch", clientX: rect.left + rect.width / 2,
        clientY: rect.top + rect.height / 3, bubbles: true, cancelable: true,
      }));
    });
    await page.clock.fastForward(280);
    expect(await page.evaluate(() => walkingRadiusLimitOpacity()), "a new drag releases the light immediately").toBe(0);
    await page.clock.fastForward(600);
    expect(await page.evaluate(() => walkingRadiusLimitOpacity()), "no pending wheel release revives it").toBe(0);
  });

});
