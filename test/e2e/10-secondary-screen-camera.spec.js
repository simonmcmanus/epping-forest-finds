// @ts-check
const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle } = require("./helpers");

const FOREST_LOCATION = { latitude: 51.6650, longitude: 0.0450, accuracy: 10 };

// Map setup is a modal over Nearby; Settings and Feedback (the Community screen) remain inspector
// screens. Map setup keeps the walking-radius ring visible behind it, and so does Settings, where the
// slider and pinch resize the radius the ring shows. The Community screen draws no ring.
test.describe("Secondary screens preserve a consistent map view", () => {
  test.use({ geolocation: FOREST_LOCATION, permissions: ["geolocation"] });

  test.beforeEach(async ({ page }) => {
    await skipOnboarding(page);
    // The Feedback tab is the Community tab only while Community is on for this person; say so here
    // rather than relying on the helper's default.
    await page.addInitScript(() => localStorage.setItem("ff-features-v1", JSON.stringify({ community: true })));
    await mockCowApi(page);
    await gotoAndWaitForMap(page);
    await expect(page.locator("[data-load-step='location']")).toHaveClass(/done/);
  });

  async function readViewport(page) {
    await waitForUiToSettle(page);
    return page.evaluate(() => ({
      scale: state.viewport.scale,
      tx: state.viewport.tx,
      ty: state.viewport.ty,
    }));
  }

  test("Settings and Feedback preserve the same camera fit after Map setup closes", async ({ page }) => {
    await page.click("#filterToggle");
    await expect(page.locator("#onboardingOverlay")).toBeVisible();
    await page.getByRole("button", { name: "Close map setup" }).click();
    await expect(page.locator("#onboardingOverlay")).toBeHidden();

    await page.click("#settingsToggle");
    await expect(page.locator("#settingsWalkMins")).toBeVisible();
    const settingsViewport = await readViewport(page);

    await page.click("#reportToggle");
    await page.click(".community-feedback-link");
    await expect(page.locator("#reportDetails")).toBeVisible();
    const feedbackViewport = await readViewport(page);

    const tolerance = 0.5;
    // Map setup is a modal over the full Nearby map, while inspector screens refit the map
    // around their taller visible rail. The two inspector screens should still share that fit.
    for (const key of ["scale", "tx", "ty"]) {
      expect(Math.abs(feedbackViewport[key] - settingsViewport[key])).toBeLessThan(tolerance);
    }
  });

  test("opening Map setup does not change the Nearby camera", async ({ page }) => {
    const before = await readViewport(page);
    await page.click("#filterToggle");
    await expect(page.locator("#onboardingOverlay")).toBeVisible();
    await expect(page.locator("#inspectorTitle")).toContainText("Nearby");
    const during = await readViewport(page);
    expect(Math.abs(during.scale - before.scale)).toBeLessThan(0.5);
    expect(Math.abs(during.tx - before.tx)).toBeLessThan(0.5);
    expect(Math.abs(during.ty - before.ty)).toBeLessThan(0.5);
  });

  test("resizing the walking radius from Settings re-derives highlighted locations", async ({ page }) => {
    await page.click("#settingsToggle");
    await expect(page.locator("#settingsWalkMins")).toBeVisible();

    const readHighlights = () => page.evaluate(() => {
      const lookup = buildNearbyIconLookup();
      const origin = nearbyOrigin();
      const keys = [];
      let furthestInRadius = 0;
      for (const type of ["tree", "landmark", "cow"]) {
        for (const item of lookup[type]) {
          if (!Number.isFinite(item.latitude) || !Number.isFinite(item.longitude)) continue;
          keys.push(`${type}:${item.latitude},${item.longitude}`);
          if (lookup.outOfRadius.has(item)) continue;
          const metres = distanceMetres(origin.latitude, origin.longitude, item.latitude, item.longitude);
          if (metres > furthestInRadius) furthestInRadius = metres;
        }
      }
      return {
        keys,
        furthestInRadius,
        radiusMetres: walkingDistanceToMetres(state.walkingDistanceMinutes),
      };
    });

    const setRadius = (minutes) => page.evaluate((value) => {
      const range = document.getElementById("settingsWalkMins");
      range.value = String(value);
      range.dispatchEvent(new Event("input", { bubbles: true }));
      range.dispatchEvent(new Event("change", { bubbles: true }));
    }, minutes);

    await setRadius(15);
    const wide = await readHighlights();
    await setRadius(3);
    const tight = await readHighlights();

    expect(wide.keys.length, "the wide ring should highlight something").toBeGreaterThan(0);
    expect(wide.furthestInRadius).toBeLessThanOrEqual(wide.radiusMetres);
    expect(tight.furthestInRadius).toBeLessThanOrEqual(tight.radiusMetres);
    expect(wide.furthestInRadius).toBeGreaterThan(tight.furthestInRadius);
    expect(
      tight.keys.some((key) => !wide.keys.includes(key)) || wide.keys.some((key) => !tight.keys.includes(key)),
    ).toBe(true);
  });

  test("the walking radius is drawn behind Map setup and Settings, and not on Feedback (the Community screen)", async ({ page }) => {
    const screens = [
      { toggleId: "#filterToggle", ringDrawn: true },
      { toggleId: "#settingsToggle", ringDrawn: true },
      { toggleId: "#reportToggle", ringDrawn: false },
    ];
    for (const { toggleId, ringDrawn } of screens) {
      await page.click(toggleId);
      if (toggleId === "#filterToggle") {
        await expect(page.locator("#onboardingOverlay")).toBeVisible();
        await page.getByRole("button", { name: "Close map setup" }).click();
        await expect(page.locator("#onboardingOverlay")).toBeHidden();
      }
      await waitForUiToSettle(page);
      const radiusDrawn = await page.evaluate(() => {
        let arcCount = 0;
        drawWalkingRadius({
          save() {}, restore() {}, beginPath() {}, closePath() {}, rect() {},
          arc() { arcCount += 1; },
          fill() {}, fillRect() {}, stroke() {}, setLineDash() {},
          createRadialGradient() { return { addColorStop() {} }; },
          createLinearGradient() { return { addColorStop() {} }; },
        });
        return arcCount > 0;
      });
      expect(radiusDrawn).toBe(ringDrawn);
    }
  });
});

// The Community screen draws no ring, so a pinch or wheel there is a map zoom, never a Nearby radius
// resize: the radius is a saved setting the user would be changing without seeing it, and the map
// would not move. Zooming out and back in must return to where it started.
//
// Waits poll the app's own state (no gesture or glide live, no animation running), never fixed timeouts.
async function waitForCameraIdle(page) {
  await page.waitForFunction(() => state.zoomChase == null && state.freePanPinch == null
    && state.viewportAnimationTo == null && !zoomGestureLive());
}

// Two fingers on the canvas, in three steps so a test can act while they are down.
async function touchCanvas(page, action, { startHalfGap = 0, endHalfGap = 0 } = {}) {
  await page.evaluate(({ action, startHalfGap, endHalfGap }) => {
    const canvas = els.canvas;
    canvas.setPointerCapture = () => {};
    canvas.releasePointerCapture = () => {};
    const rect = canvas.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + 120;
    const fire = (type, id, x) => canvas.dispatchEvent(new PointerEvent(type, {
      pointerId: id, clientX: x, clientY: cy, bubbles: true, cancelable: true, pointerType: "touch",
    }));
    if (action === "down") {
      fire("pointerdown", 1001, cx - startHalfGap);
      fire("pointerdown", 1002, cx + startHalfGap);
    } else if (action === "move") {
      const step = endHalfGap >= startHalfGap ? 10 : -10;
      for (let gap = startHalfGap + step; step > 0 ? gap <= endHalfGap : gap >= endHalfGap; gap += step) {
        fire("pointermove", 1001, cx - gap);
        fire("pointermove", 1002, cx + gap);
      }
    } else {
      fire("pointerup", 1001, cx - endHalfGap);
      fire("pointerup", 1002, cx + endHalfGap);
    }
  }, { action, startHalfGap, endHalfGap });
}

async function pinchCanvas(page, startHalfGap, endHalfGap) {
  await touchCanvas(page, "down", { startHalfGap });
  await touchCanvas(page, "move", { startHalfGap, endHalfGap });
  await touchCanvas(page, "up", { endHalfGap });
  await waitForCameraIdle(page);
}

async function wheelCanvas(page, deltaY, ctrlKey = false) {
  await page.evaluate(({ deltaY, ctrlKey }) => {
    const rect = els.canvas.getBoundingClientRect();
    for (let i = 0; i < 4; i += 1) {
      els.canvas.dispatchEvent(new WheelEvent("wheel", {
        deltaY, ctrlKey, deltaMode: 0, clientX: rect.left + rect.width / 2, clientY: rect.top + 120, bubbles: true, cancelable: true,
      }));
    }
  }, { deltaY, ctrlKey });
  await waitForCameraIdle(page);
}

// Safari's trackpad pinch: gesturestart, gesturechange (a running scale) and gestureend, on the canvas.
async function safariGesture(page, type, scale) {
  await page.evaluate(({ type, scale }) => {
    const rect = els.canvas.getBoundingClientRect();
    const event = new Event(type, { bubbles: true, cancelable: true });
    event.scale = scale;
    event.clientX = rect.left + rect.width / 2;
    event.clientY = rect.top + 120;
    els.canvas.dispatchEvent(event);
  }, { type, scale });
}

async function safariPinch(page, finalScale) {
  await safariGesture(page, "gesturestart", 1);
  for (let i = 1; i <= 5; i += 1) await safariGesture(page, "gesturechange", 1 + (finalScale - 1) * (i / 5));
  await safariGesture(page, "gestureend", finalScale);
  await waitForCameraIdle(page);
}

const readZoom = (page) => page.evaluate(() => ({
  scale: state.viewport.scale,
  tx: state.viewport.tx,
  ty: state.viewport.ty,
  minutes: state.walkingDistanceMinutes,
}));
const readPinsAndGestures = (page) => page.evaluate(() => ({
  gestureLive: zoomGestureLive(),
  grouping: markerGroupingPaused(),
  pinch: state.freePanPinch != null,
}));

function expectSameFit(actual, expected) {
  expect(Math.abs(actual.scale / expected.scale - 1)).toBeLessThan(0.02);
  expect(Math.abs(actual.tx - expected.tx)).toBeLessThan(3);
  expect(Math.abs(actual.ty - expected.ty)).toBeLessThan(3);
}

for (const [label, location, inForest] of [
  ["in the forest", FOREST_LOCATION, true],
  ["far from the forest", { latitude: 51.5074, longitude: -0.1278, accuracy: 10 }, false],
]) {
  test.describe(`Community zoom ${label}`, () => {
    test.use({ geolocation: location, permissions: ["geolocation"] });
    let nearbyFit;

    test.beforeEach(async ({ page }) => {
      await skipOnboarding(page);
      await page.addInitScript(() => localStorage.setItem("ff-features-v1", JSON.stringify({ community: true })));
      await mockCowApi(page);
      await gotoAndWaitForMap(page);
      await waitForUiToSettle(page);
      await waitForCameraIdle(page);
      nearbyFit = await readZoom(page);
      await page.click("#reportToggle");
      await waitForUiToSettle(page);
      await waitForCameraIdle(page);
    });

    test("pinching out and spreading back in on Community zooms the map and leaves the walking radius alone", async ({ page }) => {
      const start = await readZoom(page);
      await pinchCanvas(page, 40, 140);
      const spread = await readZoom(page);
      expect(spread.scale).toBeGreaterThan(start.scale * 1.5);
      await pinchCanvas(page, 140, 30);
      const pinched = await readZoom(page);
      expect(pinched.scale).toBeLessThan(spread.scale / 1.5);
      await pinchCanvas(page, 30, 140);
      const again = await readZoom(page);
      expect(again.scale).toBeGreaterThan(pinched.scale * 1.5);
      for (const reading of [spread, pinched, again]) expect(reading.minutes).toBe(start.minutes);
    });

    for (const [name, ctrlKey] of [["scroll-wheel", false], ["trackpad pinch", true]]) {
      test(`${name} zooms the Community map out and back in, leaving the walking radius alone`, async ({ page }) => {
        const start = await readZoom(page);
        await wheelCanvas(page, 40, ctrlKey);
        const out = await readZoom(page);
        expect(out.scale).toBeLessThan(start.scale);
        await wheelCanvas(page, -40, ctrlKey);
        const back = await readZoom(page);
        expect(back.scale).toBeGreaterThan(out.scale);
        expect(Math.abs(back.scale / start.scale - 1)).toBeLessThan(0.1);
        for (const reading of [out, back]) expect(reading.minutes).toBe(start.minutes);
      });
    }

    test("wheel and pinch reach the same zoom limits on Community, so either input recovers the other", async ({ page }) => {
      const start = await readZoom(page);
      // Far past any limit by wheel, then by pinch: both stop at the one floor and one ceiling.
      await wheelCanvas(page, 300, true);
      await wheelCanvas(page, 300, true);
      await wheelCanvas(page, 300, true);
      const wheelFloor = await readZoom(page);
      await pinchCanvas(page, 300, 20);
      await pinchCanvas(page, 300, 20);
      const pinchFloor = await readZoom(page);
      expect(pinchFloor.scale).toBeLessThanOrEqual(wheelFloor.scale * 1.001);
      expect(Math.abs(pinchFloor.scale / wheelFloor.scale - 1)).toBeLessThan(0.02);
      // And each recovers from the other's extreme.
      await wheelCanvas(page, -300, true);
      await wheelCanvas(page, -300, true);
      const recovered = await readZoom(page);
      expect(recovered.scale).toBeGreaterThan(pinchFloor.scale * 2);
      expect(recovered.minutes).toBe(start.minutes);
    });

    test("wheel and pinch reach the same zoom-in limit on Community", async ({ page }) => {
      const settleAt = async (move) => {
        let last = (await readZoom(page)).scale;
        for (let i = 0; i < 40; i += 1) {
          await move();
          const now = (await readZoom(page)).scale;
          if (Math.abs(now / last - 1) < 0.005) return now;
          last = now;
        }
        return last;
      };
      const wheelCeiling = await settleAt(() => wheelCanvas(page, -300, true));
      const pinchCeiling = await settleAt(() => pinchCanvas(page, 20, 300));
      expect(Math.abs(pinchCeiling / wheelCeiling - 1)).toBeLessThan(0.02);
      // Zoomed in as far as it goes by either input, the other zooms back out.
      await wheelCanvas(page, 300, true);
      expect((await readZoom(page)).scale).toBeLessThan(pinchCeiling / 2);
    });

    test("Safari's trackpad pinch zooms the Community map and ends cleanly", async ({ page }) => {
      const start = await readZoom(page);
      await safariPinch(page, 2.5);
      const zoomedIn = await readZoom(page);
      expect(zoomedIn.scale / start.scale).toBeGreaterThan(2);
      expect(zoomedIn.minutes).toBe(start.minutes);
      await safariPinch(page, 0.3);
      const zoomedOut = await readZoom(page);
      expect(zoomedOut.scale).toBeLessThan(zoomedIn.scale / 2);
      expect(zoomedOut.minutes).toBe(start.minutes);
      const ended = await readPinsAndGestures(page);
      expect(ended.gestureLive).toBe(false);
      expect(ended.pinch).toBe(false);
    });

    test(inForest
      ? "after a Community zoom in the forest the recentre button appears and brings the pins back"
      : "after a Community zoom far from the forest there is no recentre button and the pins come back", async ({ page }) => {
      await pinchCanvas(page, 40, 140);
      if (inForest) await expect(page.locator("#recentreMapButton")).toBeVisible();
      else await expect(page.locator("#recentreMapButton")).toBeHidden();
      await expect.poll(() => readPinsAndGestures(page)).toMatchObject({ gestureLive: false, grouping: false, pinch: false });
      if (inForest) {
        await page.click("#recentreMapButton");
        await expect(page.locator("#recentreMapButton")).toBeHidden();
      }
    });

    test("leaving Community after a zoom restores the Nearby framing, radius and pins", async ({ page }) => {
      const start = await readZoom(page);
      await pinchCanvas(page, 40, 140);
      await page.click("#nearbyToggle");
      await waitForUiToSettle(page);
      await expect.poll(() => readPinsAndGestures(page)).toMatchObject({ gestureLive: false, grouping: false, pinch: false });
      await waitForCameraIdle(page);
      const after = await readZoom(page);
      expectSameFit(after, nearbyFit);
      expect(after.minutes).toBe(start.minutes);
      await expect(page.locator("#recentreMapButton")).toBeHidden();
    });

    test("going Back from Community after a zoom restores the Nearby framing", async ({ page }) => {
      await pinchCanvas(page, 40, 140);
      await page.goBack();
      await waitForUiToSettle(page);
      await expect.poll(() => readPinsAndGestures(page)).toMatchObject({ gestureLive: false, grouping: false, pinch: false });
      await waitForCameraIdle(page);
      await expect(page.locator("#recentreMapButton")).toBeHidden();
      expectSameFit(await readZoom(page), nearbyFit);
    });

    for (const [how, leave] of [
      ["the Nearby tab", (page) => page.click("#nearbyToggle")],
      ["Back", (page) => page.goBack()],
    ]) {
    test(`a pinch cut short by ${how} leaves no live gesture and lands on the new screen's framing`, async ({ page }) => {
      const start = await readZoom(page);
      await touchCanvas(page, "down", { startHalfGap: 40 });
      await touchCanvas(page, "move", { startHalfGap: 40, endHalfGap: 100 });
      await expect.poll(() => page.evaluate(() => state.freePanPinch != null)).toBe(true);
      await leave(page);
      // Fingers are still down and keep moving: they must not drive the camera of the screen just opened.
      await expect.poll(() => page.evaluate(() => state.freePanPinch)).toBeNull();
      await touchCanvas(page, "move", { startHalfGap: 100, endHalfGap: 160 });
      expect(await readPinsAndGestures(page)).toMatchObject({ gestureLive: false, pinch: false });
      await touchCanvas(page, "up", { endHalfGap: 160 });
      await waitForUiToSettle(page);
      await waitForCameraIdle(page);
      await expect.poll(() => readPinsAndGestures(page)).toMatchObject({ gestureLive: false, grouping: false, pinch: false });
      expectSameFit(await readZoom(page), nearbyFit);
      expect((await readZoom(page)).minutes).toBe(start.minutes);
    });
    }

    test("a pinch is ended by the next frame once its screen is gone, even where no free pan exists to end it", async ({ page }) => {
      await touchCanvas(page, "down", { startHalfGap: 40 });
      await touchCanvas(page, "move", { startHalfGap: 40, endHalfGap: 100 });
      await expect.poll(() => page.evaluate(() => state.freePanPinch != null)).toBe(true);
      // The screen goes without the inspector re-render that ends gestures on every normal route out
      // (a refresh path that swaps the selection underneath the fingers).
      await page.evaluate(() => { state.selected = null; requestDraw(); });
      await expect.poll(() => page.evaluate(() => state.freePanPinch)).toBeNull();
      await touchCanvas(page, "up", { endHalfGap: 100 });
      await expect.poll(() => readPinsAndGestures(page)).toMatchObject({ gestureLive: false, pinch: false });
    });

    if (inForest) {
      test("a pinch that lands just as the free pan loses its eligibility zooms in place instead of being cut off", async ({ page }) => {
        await wheelCanvas(page, -40, true);
        await expect(page.locator("#recentreMapButton")).toBeVisible();
        const before = (await readZoom(page)).scale;
        // Eligibility goes (a cluster opens) and the fingers land in the same moment, before the next frame.
        await page.evaluate(() => {
          state.clusterExpanded = true;
          const fire = (type, id, x) => els.canvas.dispatchEvent(new PointerEvent(type, {
            pointerId: id, clientX: x, clientY: 200, bubbles: true, cancelable: true, pointerType: "touch",
          }));
          els.canvas.setPointerCapture = () => {};
          fire("pointerdown", 1001, 300);
          fire("pointerdown", 1002, 340);
        });
        await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        expect(await page.evaluate(() => ({ pinch: state.freePanPinch != null, pan: state.freePan }))).toEqual({ pinch: true, pan: false });
        await expect(page.locator("#recentreMapButton")).toBeHidden();
        await touchCanvas(page, "move", { startHalfGap: 20, endHalfGap: 120 });
        expect((await readZoom(page)).scale).toBeGreaterThan(before * 1.5);
        await page.evaluate(() => {
          for (const id of [1001, 1002]) els.canvas.dispatchEvent(new PointerEvent("pointerup", { pointerId: id, bubbles: true, cancelable: true, pointerType: "touch" }));
        });
        await waitForCameraIdle(page);
      });
    }
  });
}

test.describe("Community zoom far from the forest and a new location fix", () => {
  const FAR = { latitude: 51.5074, longitude: -0.1278, accuracy: 10 };
  test.use({ geolocation: FAR, permissions: ["geolocation"] });

  test("a zoom made on Community survives the next geolocation fix", async ({ page, context }) => {
    await skipOnboarding(page);
    await page.addInitScript(() => localStorage.setItem("ff-features-v1", JSON.stringify({ community: true })));
    await mockCowApi(page);
    await gotoAndWaitForMap(page);
    await page.click("#reportToggle");
    await waitForUiToSettle(page);
    await waitForCameraIdle(page);
    await pinchCanvas(page, 40, 140);
    const zoomed = await readZoom(page);
    await context.setGeolocation({ latitude: FAR.latitude + 0.0003, longitude: FAR.longitude + 0.0003, accuracy: 10 });
    await page.waitForFunction((latitude) => state.userLocation && Math.abs(state.userLocation.latitude - latitude) < 0.0001,
      FAR.latitude + 0.0003);
    await waitForCameraIdle(page);
    const after = await readZoom(page);
    expect(Math.abs(after.scale / zoomed.scale - 1)).toBeLessThan(0.02);
  });
});

// Nearby, Search and Map setup keep the ring, so the same inputs still resize the walking radius there.
// (Nearby and Settings pinch, and the Nearby wheel, are covered by 02-overview and 11-map-drag-and-wheel-input.)
test.describe("Screens that draw the ring still resize the radius", () => {
  test.use({ geolocation: FOREST_LOCATION, permissions: ["geolocation"] });

  for (const [name, open] of [
    ["Search", async (page) => { await page.click("#searchToggle"); await expect(page.locator("#mapSearchInput")).toBeVisible(); }],
    ["Map setup", async (page) => {
      await page.click("#filterToggle");
      await expect(page.locator("#onboardingOverlay")).toBeVisible();
    }],
  ]) {
    test(`pinch and wheel on ${name} change the walking radius`, async ({ page }) => {
      await skipOnboarding(page);
      await mockCowApi(page);
      await gotoAndWaitForMap(page);
      await waitForUiToSettle(page);
      await open(page);
      await waitForCameraIdle(page);
      const start = await readZoom(page);
      await pinchCanvas(page, 40, 140);
      await page.waitForFunction((minutes) => state.walkingDistanceMinutes !== minutes, start.minutes);
      const afterPinch = await readZoom(page);
      await wheelCanvas(page, 120);
      await page.waitForFunction((minutes) => state.walkingDistanceMinutes !== minutes, afterPinch.minutes);
    });
  }
});
