// @ts-check
const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle, waitForFrames, setup, openMapSetup, openNearby, sampleEvery } = require("./helpers");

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

  test("the Nearby camera and walking radius stay consistent through Map setup, Settings and Feedback", async ({ page }) => {
    await test.step("opening Map setup does not change the Nearby camera", async () => {
      const before = await readViewport(page);
      await openMapSetup(page);
      await expect(page.locator("#onboardingOverlay")).toBeVisible();
      await expect(page.locator("#inspectorTitle")).toContainText("Epping Forest");
      const during = await readViewport(page);
      expect(Math.abs(during.scale - before.scale)).toBeLessThan(0.5);
      expect(Math.abs(during.tx - before.tx)).toBeLessThan(0.5);
      expect(Math.abs(during.ty - before.ty)).toBeLessThan(0.5);
    });
    await page.getByRole("button", { name: "Close map setup" }).click();
    await expect(page.locator("#onboardingOverlay")).toBeHidden();
    await test.step("Settings and Feedback preserve the same camera fit after Map setup closes", async () => {
      await openMapSetup(page);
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
    await page.click("#nearbyToggle");
    await waitForUiToSettle(page);
    await test.step("the walking radius is drawn behind Map setup and Settings, and not on Feedback (the Community screen)", async () => {
      const screens = [
        { toggleId: "map-setup", ringDrawn: true },
        { toggleId: "#settingsToggle", ringDrawn: true },
        { toggleId: "#reportToggle", ringDrawn: false },
      ];
      for (const { toggleId, ringDrawn } of screens) {
        if (toggleId === "map-setup") await openMapSetup(page);
        else await page.click(toggleId);
        if (toggleId === "map-setup") {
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
    await test.step("resizing the walking radius from Settings re-derives highlighted locations", async () => {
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

    // Back from Nearby to Community in the page, as the beforeEach does after its boot.
    const toCommunity = async (page) => {
      await page.click("#reportToggle");
      await waitForUiToSettle(page);
      await waitForCameraIdle(page);
    };

    test.beforeEach(async ({ page }) => {
      await skipOnboarding(page);
      // A returning walker who has already said no to the 3D ask: its prompt would otherwise sit over the
      // recentre button on a phone and change the room the camera fits, and hiding it by hand skips that refit.
      await page.addInitScript(() => localStorage.setItem("ff-motion-v1", "declined"));
      await page.addInitScript(() => localStorage.setItem("ff-features-v1", JSON.stringify({ community: true })));
      await mockCowApi(page);
      await gotoAndWaitForMap(page);
      await waitForUiToSettle(page);
      await waitForCameraIdle(page);
      await waitForUiToSettle(page);
      await waitForCameraIdle(page);
      if (!inForest) {
        // Far from the forest the visitor is taken to their nearest town's screen (with the far-away notice over it):
        // these tests are about Community opened from Nearby, so go there first.
        await expect(page).toHaveURL(/\/places\//);
        await page.click("#nearbyToggle");
        await waitForUiToSettle(page);
        await waitForCameraIdle(page);
      }
      nearbyFit = await readZoom(page);
      await page.click("#reportToggle");
      await waitForUiToSettle(page);
      await waitForCameraIdle(page);
    });

    test("on Community a zoom stays a map zoom: recentring, leaving, going Back and pinching", async ({ page }) => {
      await test.step(inForest
        ? "after a Community zoom in the forest the recentre button appears and brings the pins back"
        : "after a Community zoom far from the forest there is no recentre button and the pins come back", async () => {
        await pinchCanvas(page, 40, 140);
        if (inForest) await expect(page.locator("#recentreMapButton")).toBeVisible();
        else await expect(page.locator("#recentreMapButton")).toBeHidden();
        await expect.poll(() => readPinsAndGestures(page)).toMatchObject({ gestureLive: false, grouping: false, pinch: false });
        if (inForest) {
          await page.click("#recentreMapButton");
          await expect(page.locator("#recentreMapButton")).toBeHidden();
        }
      });
      await test.step("leaving Community after a zoom restores the Nearby framing, radius and pins", async () => {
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
      await toCommunity(page);
      await test.step("going Back from Community after a zoom restores the Nearby framing", async () => {
        await pinchCanvas(page, 40, 140);
        await page.goBack();
        await waitForUiToSettle(page);
        await expect.poll(() => readPinsAndGestures(page)).toMatchObject({ gestureLive: false, grouping: false, pinch: false });
        await waitForCameraIdle(page);
        await expect(page.locator("#recentreMapButton")).toBeHidden();
        expectSameFit(await readZoom(page), nearbyFit);
      });
      await toCommunity(page);
      await test.step("pinching out and spreading back in on Community zooms the map and leaves the walking radius alone", async () => {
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
    });

    test("wheel and trackpad zoom on Community stays a map zoom, with one set of limits", { tag: "@desktop" }, async ({ page }) => {
      for (const [name, ctrlKey] of [["scroll-wheel", false], ["trackpad pinch", true]]) {
        await test.step(`${name} zooms the Community map out and back in, leaving the walking radius alone`, async () => {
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
      await test.step("Safari's trackpad pinch zooms the Community map and ends cleanly", async () => {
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
      await test.step("wheel and pinch reach the same zoom-in limit on Community", async () => {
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
      await test.step("wheel and pinch reach the same zoom limits on Community, so either input recovers the other", async () => {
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
    });

    test("a pinch left unfinished on Community leaves no live gesture behind", async ({ page }) => {
      for (const [how, leave] of [
        ["the Nearby tab", (page) => page.click("#nearbyToggle")],
        ["Back", (page) => page.goBack()],
      ]) {
        await test.step(`a pinch cut short by ${how} leaves no live gesture and lands on the new screen's framing`, async () => {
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
        await toCommunity(page);
      }
      await test.step("a pinch is ended by the next frame once its screen is gone, even where no free pan exists to end it", async () => {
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

  test("pinch and wheel on Search and on Map setup change the walking radius", { tag: "@desktop" }, async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await gotoAndWaitForMap(page);
    await waitForUiToSettle(page);
    for (const [name, open] of [
      ["Search", async (page) => { await page.click("#searchToggle"); await expect(page.locator("#mapSearchInput")).toBeVisible(); }],
      ["Map setup", async (page) => {
        await openMapSetup(page);
        await expect(page.locator("#onboardingOverlay")).toBeVisible();
      }],
    ]) {
      await test.step(`pinch and wheel on ${name} change the walking radius`, async () => {
        await open(page);
        await waitForCameraIdle(page);
        const start = await readZoom(page);
        await pinchCanvas(page, 40, 140);
        await page.waitForFunction((minutes) => state.walkingDistanceMinutes !== minutes, start.minutes);
        const afterPinch = await readZoom(page);
        await wheelCanvas(page, 120);
        await page.waitForFunction((minutes) => state.walkingDistanceMinutes !== minutes, afterPinch.minutes);
      });
      // Map setup is the last step and a modal: only Search has a way on to make.
      if (name === "Search") {
        await page.click("#nearbyToggle");
        await waitForUiToSettle(page);
      }
    }
  });
});

// Screens that draw the ring frame it on their own (a taller visible area, and on Search's recentre the
// survey reach of the selected filters), but while the ring is being resized the camera follows the ring
// alone, so the pinch or wheel visibly zooms the map the way it does on Nearby.
test.describe("A radius pinch or wheel on Settings and Search zooms the map with the ring", () => {
  test.use({ geolocation: FOREST_LOCATION, permissions: ["geolocation"] });

  test("Settings and Search: a radius pinch or wheel zooms the map with the ring", { tag: "@desktop" }, async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await gotoAndWaitForMap(page);
    await waitForUiToSettle(page);
    for (const [name, open, ready] of [
      ["Settings", "#settingsToggle", "#settingsWalkMins"],
      ["Search", "#searchToggle", "#mapSearchInput"],
    ]) {
      await test.step(`${name}: spreading two fingers zooms in, pinching them together zooms out, and the wheel follows`, async () => {
        await page.click(open);
        await expect(page.locator(ready)).toBeVisible();
        await waitForUiToSettle(page);
        await waitForCameraIdle(page);
        const start = await readZoom(page);
        await pinchCanvas(page, 40, 140);
        await waitForUiToSettle(page);
        const spread = await readZoom(page);
        expect(spread.minutes).toBeLessThan(start.minutes);
        expect(spread.scale).toBeGreaterThan(start.scale * 1.3);
        await pinchCanvas(page, 140, 30);
        await waitForUiToSettle(page);
        const pinched = await readZoom(page);
        expect(pinched.minutes).toBeGreaterThan(spread.minutes);
        expect(pinched.scale).toBeLessThan(spread.scale / 1.3);
        await wheelCanvas(page, 120);
        await waitForUiToSettle(page);
        const wheeled = await readZoom(page);
        expect(wheeled.minutes).toBeGreaterThan(pinched.minutes);
        expect(wheeled.scale).toBeLessThan(pinched.scale);
      });
      await page.click("#nearbyToggle");
      await waitForUiToSettle(page);
    }
  });

  test("dragging the Settings slider zooms the map with the ring", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await gotoAndWaitForMap(page);
    await waitForUiToSettle(page);
    await page.click("#settingsToggle");
    await expect(page.locator("#settingsWalkMins")).toBeVisible();
    await waitForUiToSettle(page);
    const setRadius = (value) => page.evaluate((v) => {
      const range = document.getElementById("settingsWalkMins");
      range.value = String(v);
      range.dispatchEvent(new Event("input", { bubbles: true }));
      range.dispatchEvent(new Event("change", { bubbles: true }));
    }, value);
    await setRadius(10);
    await waitForUiToSettle(page);
    const wide = await readZoom(page);
    await setRadius(25);
    await waitForUiToSettle(page);
    const wider = await readZoom(page);
    expect(wider.scale).toBeLessThan(wide.scale * 0.8);
  });
});

async function dragNearbyMap(page, dx, dy) {
  const box = await page.locator("#mapCanvas").boundingBox();
  const from = { x: box.x + box.width * 0.5, y: box.y + box.height * 0.25 };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  for (let i = 1; i <= 8; i += 1) await page.mouse.move(from.x + (dx * i) / 8, from.y + (dy * i) / 8);
  await page.mouse.up();
  // Zoomed in on the ground the pan reached, as a walker looking closely at one spot would be.
  await wheelCanvas(page, -300, true);
  await wheelCanvas(page, -300, true);
}

const userScreenPoint = (page) => page.evaluate(() => {
  // worldToScreen is in canvas pixels (CSS pixels times the pixel ratio); the rect is CSS pixels.
  const point = worldToScreen(state.userLocation.point);
  const rect = els.canvas.getBoundingClientRect();
  return { x: point.x / pixelRatio(), y: point.y / pixelRatio(), width: rect.width, height: rect.height };
});

async function expectFramedWithUser(page) {
  await waitForUiToSettle(page);
  await waitForCameraIdle(page);
  const user = await userScreenPoint(page);
  expect(user.x).toBeGreaterThan(0);
  expect(user.x).toBeLessThan(user.width);
  expect(user.y).toBeGreaterThan(0);
  expect(user.y).toBeLessThan(user.height);
  await expect(page.locator("#recentreMapButton")).toBeHidden();
  expect(await page.evaluate(() => state.freePan)).toBe(false);
  // The whole ring is on the map, not just the user.
  const ring = await page.evaluate(() => {
    const rect = els.canvas.getBoundingClientRect();
    const ratio = pixelRatio();
    return walkingRadiusCirclePoints(64).map((point) => worldToScreen(point))
      .filter((p) => p.x < 0 || p.y < 0 || p.x / ratio > rect.width || p.y / ratio > rect.height).length;
  });
  expect(ring).toBe(0);
}


// Back to a settled, un-panned Nearby for the next step of a combined test.
async function backToNearby(page) {
  await page.click("#nearbyToggle");
  await waitForUiToSettle(page);
  await waitForCameraIdle(page);
  await expect(page.locator("#recentreMapButton")).toBeHidden();
}

// The camera as two samples a few frames apart: a screen that has landed does not move again.
async function expectNoSecondMove(page) {
  await waitForCameraIdle(page);
  const first = await readZoom(page);
  await waitForFrames(page, 12);
  await waitForCameraIdle(page);
  const second = await readZoom(page);
  // Sub-pixel and sub-0.1% drift is float noise; a second camera move is far bigger.
  expect(Math.abs(second.scale / first.scale - 1)).toBeLessThan(0.001);
  expect(Math.abs(second.tx - first.tx)).toBeLessThan(0.5);
  expect(Math.abs(second.ty - first.ty)).toBeLessThan(0.5);
}

// Opening a ring screen from a camera the user has moved off the ring (a free pan on Nearby, or a zoom on
// Community) refits to that screen's framing in one move: otherwise the map showed blank ground with the user,
// the ring and the recentre button all off screen.
test.describe("Opening a ring screen from a panned or zoomed camera refits to it", () => {
  test.use({ geolocation: FOREST_LOCATION, permissions: ["geolocation"] });

  test("Settings and Search after a free pan on Nearby show the user and the ring", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await gotoAndWaitForMap(page);
    await waitForUiToSettle(page);
    for (const [name, open, ready] of [
      ["Settings", "#settingsToggle", "#settingsWalkMins"],
      ["Search", "#searchToggle", "#mapSearchInput"],
    ]) {
      await test.step(`${name} after a free pan on Nearby shows the user and the ring`, async () => {
        await dragNearbyMap(page, -260, -200);
        await expect(page.locator("#recentreMapButton")).toBeVisible();
        await page.click(open);
        await expect(page.locator(ready)).toBeVisible();
        await expectFramedWithUser(page);
      });
      await page.click("#nearbyToggle");
      await waitForUiToSettle(page);
      await waitForCameraIdle(page);
      await expect(page.locator("#recentreMapButton")).toBeHidden();
    }
  });

  test("Settings after a Community zoom shows the user and the ring", async ({ page }) => {
    await skipOnboarding(page);
    await page.addInitScript(() => localStorage.setItem("ff-features-v1", JSON.stringify({ community: true })));
    await mockCowApi(page);
    await gotoAndWaitForMap(page);
    await waitForUiToSettle(page);
    await page.click("#reportToggle");
    await waitForUiToSettle(page);
    await waitForCameraIdle(page);
    await pinchCanvas(page, 40, 200);
    await page.click("#settingsToggle");
    await expect(page.locator("#settingsWalkMins")).toBeVisible();
    await expectFramedWithUser(page);
  });
  test("Report and Search opened from a panned map refit in one move", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await skipOnboarding(page);
    await mockCowApi(page);
    await gotoAndWaitForMap(page);
    await waitForUiToSettle(page);
    await test.step("a panned map opening Report lands near where an un-panned one does", async () => {
      await page.evaluate(() => openReportModal());
      await expect(page.locator("#reportDetails")).toBeVisible();
      await waitForUiToSettle(page);
      await waitForCameraIdle(page);
      const unpanned = await readZoom(page);
      await page.click("#nearbyToggle");
      await waitForUiToSettle(page);
      await waitForCameraIdle(page);
      await dragNearbyMap(page, -260, -200);
      await page.evaluate(() => openReportModal());
      await expect(page.locator("#reportDetails")).toBeVisible();
      await waitForUiToSettle(page);
      await waitForCameraIdle(page);
      // Opening Report from an un-panned Nearby leaves the camera on the ring's framing; a panned map lands close to
      // that (the taller rail changes it a little), not zoomed out to every filter's nearest match.
      const panned = await readZoom(page);
      expect(panned.scale / unpanned.scale).toBeGreaterThan(0.85);
      expect(panned.scale / unpanned.scale).toBeLessThan(1.15);
    });
    await backToNearby(page);
    await test.step("Report after a free pan on Nearby shows the user, hides the recentre button and does not move again", async () => {
      await dragNearbyMap(page, -260, -200);
      await expect(page.locator("#recentreMapButton")).toBeVisible();
      await page.evaluate(() => openReportModal());
      await expect(page.locator("#reportDetails")).toBeVisible();
      await expectFramedWithUser(page);
      await expectNoSecondMove(page);
    });
    await backToNearby(page);
    await test.step("Search after a free pan on Nearby shows the user, hides the recentre button and does not move again", async () => {
      await dragNearbyMap(page, -260, -200);
      await expect(page.locator("#recentreMapButton")).toBeVisible();
      await page.click("#searchToggle");
      await expect(page.locator("#mapSearchInput")).toBeVisible();
      await expectFramedWithUser(page);
      await expectNoSecondMove(page);
    });
  });

  test("Settings and Map setup over a panned map keep the pins, the camera and the way back", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await skipOnboarding(page);
    await mockCowApi(page);
    await gotoAndWaitForMap(page);
    await waitForUiToSettle(page);
    await test.step("the pan-reach pins are held until the camera has landed when Settings opens from a panned map", async () => {
      await dragNearbyMap(page, -260, -200);
      await page.waitForFunction(() => state.freePan && state.panReach != null && !markerGroupingPaused());
      await page.evaluate(() => {
        window.__moving = [];
        const tick = () => {
          window.__moving.push({ animating: state.viewportAnimationTo != null, held: _markerPauseSources.has("pan") });
          window.__movingRaf = requestAnimationFrame(tick);
        };
        tick();
      });
      await page.click("#settingsToggle");
      await expect(page.locator("#settingsWalkMins")).toBeVisible();
      await waitForCameraIdle(page);
      await waitForUiToSettle(page);
      const samples = await page.evaluate(() => { cancelAnimationFrame(window.__movingRaf); return window.__moving; });
      const animating = samples.filter((sample) => sample.animating);
      // Every frame the camera is still moving has the pan-reach pause held (the pause source itself, not any pause).
      expect(animating.length).toBeGreaterThan(0);
      expect(animating.every((sample) => sample.held)).toBe(true);
      // And they are back once it has landed.
      await expect.poll(() => page.evaluate(() => _markerPauseSources.has("pan"))).toBe(false);
    });
    await backToNearby(page);
    await test.step("Settings then Back quickly after a pan ends in the Nearby framing with no live gesture", async () => {
      await waitForCameraIdle(page);
      const nearbyFit = await readZoom(page);
      await dragNearbyMap(page, -260, -200);
      await page.click("#settingsToggle");
      await expect(page.locator("#settingsWalkMins")).toBeVisible();
      await page.goBack();
      await waitForUiToSettle(page);
      await waitForCameraIdle(page);
      await expect(page.locator("#recentreMapButton")).toBeHidden();
      expect(await page.evaluate(() => state.freePan)).toBe(false);
      expect(await readPinsAndGestures(page)).toMatchObject({ gestureLive: false, pinch: false });
      expectSameFit(await readZoom(page), nearbyFit);
    });
    await test.step("Map setup opened over a panned Nearby leaves the camera and the way back alone, and does not move again", async () => {
      await dragNearbyMap(page, -260, -200);
      await openMapSetup(page);
      await expect(page.locator("#onboardingOverlay")).toBeVisible();
      await page.getByRole("button", { name: "Close map setup" }).click();
      await expect(page.locator("#onboardingOverlay")).toBeHidden();
      await expectNoSecondMove(page);
      // Closing the dialog changes nothing about the pan: the way back is still on offer, or the user is framed.
      const stillPanned = await page.evaluate(() => state.freePan);
      await expect(page.locator("#recentreMapButton")).toBeVisible({ visible: stillPanned });
    });
  });
});

// A selected filter whose nearest match lies far outside the ring, and Settings on a wide "survey" camera (the
// ring plus that match; Settings no longer frames it itself). A radius gesture from there frames the ring alone on every frame, including the frames after it goes quiet:
// the scale follows the pinch in one direction and settles on the ring's fit, with no step back towards the survey.
test.describe("A radius gesture from a survey fit on Settings follows the ring all the way", () => {
  // Camera logic, not pixel density: the entry blend is paced by animation frames and a pause over
  // RADIUS_ENTRY_NEW_GESTURE_GAP_MS counts as a new gesture, so a software-rendered 2.75x phone canvas (frames
  // about 0.6s apart in headless emulation) cannot hold one. A 1x canvas keeps the phone viewport and touch.
  test.use({ geolocation: FOREST_LOCATION, permissions: ["geolocation"], deviceScaleFactor: 1 });

  // The blend is paced by frames, but its "new gesture" gap is wall-clock time. On a loaded runner frames can be
  // further apart than that gap (measured on the phone project: about 47ms idle at 1x, over 500ms mid-gesture with
  // four workers), which says nothing about the camera logic. Time advances 16ms per animation frame (callbacks that
  // share a frame share one timestamp, so it is counted once per frame), the way a 60fps phone would see it.
  // Slow-frame behaviour (frames further apart than the blend's 34ms step cap or the 400ms new-gesture gap) is
  // deliberately NOT exercised here, so none of that is covered by these tests.
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      const base = performance.now();
      let frames = 0;
      let lastStamp = null;
      const virtualNow = () => base + frames * 16;
      performance.now = virtualNow;
      const nativeRaf = window.requestAnimationFrame.bind(window);
      window.requestAnimationFrame = (callback) => nativeRaf((stamp) => {
        if (stamp !== lastStamp) { lastStamp = stamp; frames += 1; }
        callback(virtualNow());
      });
    });
  });

  async function openSettingsWithFarFilter(page) {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await skipOnboarding(page);
    await mockCowApi(page);
    await gotoAndWaitForMap(page);
    await waitForUiToSettle(page);
    await enterSettingsWithFarFilter(page);
  }

  // From a settled Nearby: a radius of 8 minutes, a far match, and Settings on the survey fit.
  async function enterSettingsWithFarFilter(page) {
    await page.evaluate(() => {
      const origin = nearbyOrigin();
      state.cows = [0.012, 0.02].map((offset, index) => {
        const latitude = origin.latitude + offset;
        return { serialNo: `far-cow-${index}`, latitude, longitude: origin.longitude, point: projectLonLat(origin.longitude, latitude) };
      });
      state.walkingDistanceMinutes = 8;
      setOverviewFilters(["trees", "cows"]);
    });
    await page.click("#settingsToggle");
    await expect(page.locator("#settingsWalkMins")).toBeVisible();
    await waitForUiToSettle(page);
    await waitForCameraIdle(page);
    // The camera on a survey framing: the ring plus the far match, set directly.
    await page.evaluate(() => fitToPoints(walkingRadiusCirclePoints(64).concat(nearestSelectedFilterPoints()), false,
      { focusVisibleArea: true, assumeInspectorOpen: true }));
    await waitForCameraIdle(page);
    // The fixture does what it says: the cows' nearest match is outside the ring, and the survey reach is past the ring.
    expect(await page.evaluate(() => nearestSelectedFilterEntries().some((entry) => entry.metres > walkingDistanceToMetres(state.walkingDistanceMinutes)))).toBe(true);
  }

  const startSampling = (page) => page.evaluate(() => {
    window.__scales = [];
    const tick = () => { window.__scales.push(state.viewport.scale); window.__scaleRaf = requestAnimationFrame(tick); };
    tick();
  });
  const stopSampling = (page) => page.evaluate(() => { cancelAnimationFrame(window.__scaleRaf); return window.__scales; });
  const ringFitScale = (page) => page.evaluate(() => {
    ensureOverviewTargetsVisible({ animate: false, force: true, ringOnly: true });
    return state.viewport.scale;
  });

  // What the camera is aiming at, read directly rather than inferred from sampled frames. Every un-animated fit the
  // app solves while the gesture runs (the gesture's own steps and whatever refits follow its last input) is
  // recorded with the ring-only fit for the same radius solved right beside it, and the camera is put back before
  // anything blends towards it. A fit that re-takes the survey (the ring plus the far match) is a different scale
  // from the ring's (half of it here), so this fails whenever a step aims at the survey, however the frames landed.
  const watchFitTargets = (page) => page.evaluate(() => {
    window.__fits = [];
    window.__gestureInputDone = false;
    const original = window.ensureOverviewTargetsVisible;
    window.ensureOverviewTargetsVisible = function (options) {
      const outcome = original.apply(this, arguments);
      if (options && options.force && !options.animate) {
        const aimed = state.viewport.scale;
        const held = { ...state.viewport };
        original.call(this, { animate: false, force: true, ringOnly: true });
        const ring = state.viewport.scale;
        Object.assign(state.viewport, held);
        window.__fits.push({ aimed, ring, afterInput: window.__gestureInputDone });
      }
      return outcome;
    };
  });
  async function expectCameraAimedOnTheRing(page) {
    const fits = await page.evaluate(() => window.__fits);
    expect(fits.some((fit) => fit.afterInput), "a fit must still be solved after the gesture's last input").toBe(true);
    for (const fit of fits) {
      expect(Math.abs(fit.aimed / fit.ring - 1), `fit aimed at ${fit.aimed}, the ring's fit is ${fit.ring}`).toBeLessThan(1e-6);
    }
  }

  // The pinch follows the ring exactly (no dip at all while the radius shrinks). The wheel's own easing wobbles by
  // up to ~0.06% frame to frame on a headless runner, so it is allowed 0.2%: far below a step back to the survey fit.
  // The entry blend is one step per frame, so after the gesture the camera is at rest only once the scale has held
  // still for several frames (a loaded runner may take many frames to finish it).
  // Polled with expect.poll: waitForFunction takes the promise an async predicate returns as already truthy.
  const waitForScaleAtRest = (page) => expect.poll(() => page.evaluate(async () => {
    const before = state.viewport.scale;
    for (let i = 0; i < 4; i += 1) await new Promise((resolve) => requestAnimationFrame(resolve));
    return Math.abs(state.viewport.scale / before - 1);
  }), { timeout: 30000 }).toBeLessThan(1e-6);

  function expectOneDirection(scales, tolerance = 1e-6) {
    let peak = scales[0];
    for (const scale of scales) {
      expect(scale).toBeGreaterThanOrEqual(peak * (1 - tolerance) - tolerance);
      peak = Math.max(peak, scale);
    }
  }

  test("a pinch and the slider from a survey fit on Settings follow the ring and rest on its fit", async ({ page }) => {
    await openSettingsWithFarFilter(page);
    await test.step("a pinch that spreads two fingers zooms in steadily and rests on the ring's fit", async () => {
      const start = await readZoom(page);
      await startSampling(page);
      await watchFitTargets(page);
      await touchCanvas(page, "down", { startHalfGap: 40 });
      // Fingers spreading steadily, one step per animation frame paced in the page itself: a round trip per step
      // can take longer than the gap after which a pause counts as a new gesture on a slow phone emulation.
      await page.evaluate(() => new Promise((resolve) => {
        const rect = els.canvas.getBoundingClientRect();
        const cx = rect.left + rect.width / 2;
        const cy = rect.top + 120;
        const fire = (id, x) => els.canvas.dispatchEvent(new PointerEvent("pointermove", {
          pointerId: id, clientX: x, clientY: cy, bubbles: true, cancelable: true, pointerType: "touch",
        }));
        let gap = 40;
        const step = () => {
          gap += 10;
          fire(1001, cx - gap);
          fire(1002, cx + gap);
          if (gap < 160) requestAnimationFrame(step);
          else { window.__gestureInputDone = true; resolve(); }
        };
        step();
      }));
      // The camera's entry blend carries on frame by frame while the fingers rest: it has zoomed in with them still down.
      await expect.poll(() => page.evaluate(() => state.viewport.scale), { timeout: 15000 }).toBeGreaterThan(start.scale * 1.3);
      await touchCanvas(page, "up", { endHalfGap: 160 });
      await waitForCameraIdle(page);
      await waitForUiToSettle(page);
      const scales = await stopSampling(page);
      await expectCameraAimedOnTheRing(page);
      expectOneDirection(scales);
      await waitForScaleAtRest(page);
      const settled = await readZoom(page);
      expect(Math.abs(settled.scale / (await ringFitScale(page)) - 1)).toBeLessThan(0.02);
    });
    await page.click("#nearbyToggle");
    await waitForUiToSettle(page);
    await waitForCameraIdle(page);
    await enterSettingsWithFarFilter(page);
    await test.step("dragging the Settings slider ends on the ring's fit for the final radius", async () => {
      expect(await page.evaluate(() => Number(document.getElementById("settingsWalkMins").min))).toBeLessThan(8);
      await page.evaluate(() => {
        const range = document.getElementById("settingsWalkMins");
        for (const value of [6, 8, 11, 15]) {
          range.value = String(value);
          range.dispatchEvent(new Event("input", { bubbles: true }));
        }
        range.dispatchEvent(new Event("change", { bubbles: true }));
      });
      await waitForUiToSettle(page);
      await waitForCameraIdle(page);
      await waitForScaleAtRest(page);
      expect((await readZoom(page)).minutes).toBe(15);
      const settled = await readZoom(page);
      expect(Math.abs(settled.scale / (await ringFitScale(page)) - 1)).toBeLessThan(0.02);
    });
  });

  test("wheel gestures from a survey fit on Settings follow the ring and rest on its fit", { tag: "@desktop" }, async ({ page }) => {
    await openSettingsWithFarFilter(page);
    await test.step("a steady scroll on the wheel zooms in steadily and rests on the ring's fit", async () => {
      const start = await readZoom(page);
      await startSampling(page);
      await watchFitTargets(page);
      // One notch per animation frame, paced in the page itself (no round trip between notches), so the notches stay
      // one gesture; the frames after the last one are the blend carrying on alone.
      await page.evaluate(() => new Promise((resolve) => {
        const rect = els.canvas.getBoundingClientRect();
        let count = 0;
        const notch = () => {
          count += 1;
          els.canvas.dispatchEvent(new WheelEvent("wheel", {
            deltaY: -40, deltaMode: 0, clientX: rect.left + rect.width / 2, clientY: rect.top + 120, bubbles: true, cancelable: true,
          }));
          if (count < 6) requestAnimationFrame(notch);
          else { window.__gestureInputDone = true; resolve(); }
        };
        notch();
      }));
      // The entry blend carries on frame by frame after the last notch; wait for it to arrive.
      await expect.poll(() => page.evaluate(() => state.viewport.scale), { timeout: 15000 }).toBeGreaterThan(start.scale * 1.2);
      await waitForCameraIdle(page);
      await waitForUiToSettle(page);
      const scales = await stopSampling(page);
      await expectCameraAimedOnTheRing(page);
      expectOneDirection(scales, 0.002);
      await waitForScaleAtRest(page);
      const settled = await readZoom(page);
      expect(settled.scale).toBeGreaterThan(start.scale * 1.2);
      expect(Math.abs(settled.scale / (await ringFitScale(page)) - 1)).toBeLessThan(0.02);
    });
    await page.click("#nearbyToggle");
    await waitForUiToSettle(page);
    await waitForCameraIdle(page);
    await enterSettingsWithFarFilter(page);
    await test.step("a single wheel notch carries on to the ring's fit after the wheel goes quiet", async () => {
      const start = await readZoom(page);
      await startSampling(page);
      await page.evaluate(() => {
        const rect = els.canvas.getBoundingClientRect();
        els.canvas.dispatchEvent(new WheelEvent("wheel", {
          deltaY: -40, deltaMode: 0, clientX: rect.left + rect.width / 2, clientY: rect.top + 120, bubbles: true, cancelable: true,
        }));
      });
      await expect.poll(async () => (await readZoom(page)).minutes).toBeLessThan(8);
      await waitForScaleAtRest(page);
      expectOneDirection(await stopSampling(page));
      const settled = await readZoom(page);
      expect(settled.scale).toBeGreaterThan(start.scale * 1.2);
      expect(Math.abs(settled.scale / (await ringFitScale(page)) - 1)).toBeLessThan(0.02);
    });
  });

});

// Leaving a screen after a radius pinch: one move onto Nearby's framing, radius and camera agreeing.
test.describe("Leaving Settings or Search after a radius pinch", () => {
  test.use({ geolocation: FOREST_LOCATION, permissions: ["geolocation"] });

  async function settled(page) {
    await waitForUiToSettle(page);
    await waitForCameraIdle(page);
    await waitForFrames(page, 12);
    await waitForCameraIdle(page);
    return readZoom(page);
  }

  test("leaving Settings and clearing Search after a radius pinch keep the camera on the ring", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await skipOnboarding(page);
    await mockCowApi(page);
    await gotoAndWaitForMap(page);
    await waitForUiToSettle(page);
    const bootMinutes = await page.evaluate(() => state.walkingDistanceMinutes);
    await test.step("closing Settings lands on the Nearby fit for the pinched radius and stays there", async () => {
      await page.click("#settingsToggle");
      await expect(page.locator("#settingsWalkMins")).toBeVisible();
      await waitForCameraIdle(page);
      await pinchCanvas(page, 40, 140);
      const pinched = await settled(page);
      await page.click("#nearbyToggle");
      const first = await settled(page);
      const second = await settled(page);
      expect(first.minutes).toBe(pinched.minutes);
      expectSameFit(second, first);
      const nearbyFit = await page.evaluate(() => {
        ensureOverviewTargetsVisible({ animate: false, force: true });
        return { scale: state.viewport.scale, tx: state.viewport.tx, ty: state.viewport.ty };
      });
      expectSameFit(first, nearbyFit);
      await expect(page.locator("#recentreMapButton")).toBeHidden();
    });
    // The next step starts from the radius the app booted with, as it did on its own app start.
    await page.evaluate((minutes) => {
    state.walkingDistanceMinutes = minutes;
    ensureOverviewTargetsVisible({ animate: false, force: true });
    }, bootMinutes);
    await waitForUiToSettle(page);
    await test.step("clearing Search after a radius pinch leaves the camera on the ring's fit", async () => {
      await page.click("#searchToggle");
      await expect(page.locator("#mapSearchInput")).toBeVisible();
      await waitForCameraIdle(page);
      await pinchCanvas(page, 40, 140);
      // Typed and cleared in the same beat, so the clear lands before the typed query's own camera fit (250ms after the
      // last recompute) can start, however slowly this runner draws frames. Cleared later, the camera has already flown
      // to the matches and stays there: that case is the next test's.
      await page.evaluate(() => {
        const input = document.getElementById("mapSearchInput");
        input.value = "oak";
        input.dispatchEvent(new Event("input", { bubbles: true }));
        document.getElementById("mapSearchClear").click();
      });
      const after = await settled(page);
      const again = await settled(page);
      expectSameFit(again, after);
      const ringFit = await page.evaluate(() => {
        ensureOverviewTargetsVisible({ animate: false, force: true, ringOnly: true });
        return { scale: state.viewport.scale, tx: state.viewport.tx, ty: state.viewport.ty };
      });
      expectSameFit(after, ringFit);
    });
  });

  // Slow frames are the phone's normal, not an edge case: the edit lands, but the frame that re-renders the results
  // (and cancels the pending search fit) arrives later than the fit's own 250ms timer. The camera must not fly to
  // the matches of a query the user has already cleared, blanked or cut below the minimum length. The frame delay
  // is injected, so this does not depend on how fast the runner draws.
  test("editing Search away before a slow frame renders it does not fly the camera to the old query's matches", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await skipOnboarding(page);
    await mockCowApi(page);
    await gotoAndWaitForMap(page);
    await waitForUiToSettle(page);
    // Each step injects slow frames and counts camera moves; both are put back before the next one.
    await page.evaluate(() => { window.__realRaf = window.requestAnimationFrame; window.__realMove = moveCamera; });
    for (const [what, edited] of [["clearing", ""], ["backspacing down to one character", "o"], ["replacing with spaces only", "  "]]) {
      await test.step(`${what} Search before a slow frame renders it does not fly the camera to the old query's matches`, async () => {
        expect(await page.evaluate(() => state.searchHighlightResults.length), "no matches left over before typing").toBe(0);
        await page.click("#searchToggle");
        await expect(page.locator("#mapSearchInput")).toBeVisible();
        await waitForUiToSettle(page);
        await waitForCameraIdle(page);
        const before = await readZoom(page);
        await page.evaluate(() => {
          // A stand-in for a phone whose frames arrive late: every frame requested from here on runs 700ms later.
          const native = window.requestAnimationFrame.bind(window);
          window.requestAnimationFrame = (callback) => native(() => setTimeout(() => callback(performance.now()), 700));
          window.__cameraMoves = 0;
          const orig = moveCamera;
          moveCamera = function (...args) { window.__cameraMoves += 1; return orig.apply(this, args); };
        });
        await page.fill("#mapSearchInput", "oak");
        // The slow frame has rendered the matches and their camera fit is pending: edit the query at once, while its
        // own (equally slow) frame is still on its way and the fit's 250ms timer is not.
        await page.evaluate((value) => new Promise((resolve) => {
          const poll = () => {
            if (!state.searchHighlightResults.length) { setTimeout(poll, 5); return; }
            const input = document.getElementById("mapSearchInput");
            input.value = value;
            input.dispatchEvent(new Event("input", { bubbles: true }));
            resolve();
          };
          poll();
        }), edited);
        // The delayed frame has now rendered the edited query, and a further one has run after it.
        await page.waitForFunction(() => state.searchHighlightResults.length === 0);
        await waitForFrames(page, 2);
        await waitForCameraIdle(page);
        expect(await page.evaluate(() => state.searchQuery)).toBe(edited);
        expect(await page.evaluate(() => window.__cameraMoves), "no camera move for a query that has been replaced").toBe(0);
        expectSameFit(await readZoom(page), before);
      });
      await page.evaluate(() => { window.requestAnimationFrame = window.__realRaf; moveCamera = window.__realMove; });
      await page.fill("#mapSearchInput", "");
      await page.click("#nearbyToggle");
      await waitForUiToSettle(page);
      await waitForCameraIdle(page);
    }
  });
});

test.describe("Opening a ring screen with no location fix", () => {
  test.use({ permissions: [] });

  test("Settings opens with no refit and no error", async ({ page }) => {
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await setup(page);
    await waitForUiToSettle(page);
    expect(await page.evaluate(() => state.userLocation == null)).toBe(true);
    await page.click("#settingsToggle");
    await expect(page.locator("#settingsWalkMins")).toBeVisible();
    await waitForUiToSettle(page);
    await waitForCameraIdle(page);
    await expect(page.locator("#recentreMapButton")).toBeHidden();
    expect(await page.evaluate(() => state.freePan)).toBe(false);
    expect(errors).toEqual([]);
  });
});

// The refit from a panned map in heading-up or tilt is one move: the held-heading ease and the pivot release that
// endFreePan starts run inside it. Sampled in the page on every animation frame, and read against the camera
// animation's own eased progress (not the clock), so a slow runner cannot make a smooth move look like a jump.
test.describe("The camera refit from a panned heading-up or tilted map is one smooth move", () => {
  test.use({
    geolocation: FOREST_LOCATION,
    permissions: ["geolocation"],
    contextOptions: { reducedMotion: "no-preference" },
    // Camera logic, not pixel density: the refit must be seen over several frames, and a software-rendered
    // 2.75x phone canvas (worst when tilted) draws too few frames inside the move. A 1x canvas keeps the phone
    // viewport and touch.
    deviceScaleFactor: 1,
  });

  // Per frame: the user's drawn position, the scale, and how far the camera animation is along its own ease.
  const frameSample = () => {
    const ratio = pixelRatio();
    const user = worldToScreen(state.userLocation.point);
    return {
      scale: state.viewport.scale,
      x: user.x / ratio,
      y: user.y / ratio,
      rotation: navigationMapRotationDegrees(),
      eased: _viewportTweenEased,
      moving: state.viewportAnimationTo != null,
    };
  };

  /**
   * How abruptly the camera moved between frames, as a multiple of what an even move would do. The scale and the
   * user's drawn offset from where they land (in map units, so a zoom does not read as a slide) each change by at
   * most about their whole range per unit of the animation's own progress; a one-frame jump is many times that.
   * Frames where the animation barely advanced are given a floor of progress, so a jump with no progress still shows.
   */
  function abruptness(frames) {
    const moving = frames.filter((f) => f.moving);
    expect(moving.length, "the refit should be seen running").toBeGreaterThan(4);
    const end = frames[frames.length - 1];
    const offset = (f) => Math.hypot(f.x - end.x, f.y - end.y) / f.scale;
    const first = moving[0];
    const scaleRange = Math.abs(Math.log(end.scale / first.scale));
    const offsetRange = Math.abs(offset(first));
    expect(scaleRange, "the refit should change the zoom").toBeGreaterThan(0.1);
    let scale = 0;
    let pivot = 0;
    for (let i = 1; i < moving.length; i += 1) {
      const progress = Math.max(moving[i].eased - moving[i - 1].eased, 0.005);
      scale = Math.max(scale, Math.abs(Math.log(moving[i].scale / moving[i - 1].scale)) / progress / scaleRange);
      pivot = Math.max(pivot, Math.abs(offset(moving[i]) - offset(moving[i - 1])) / progress / offsetRange);
    }
    return { scale, pivot };
  }

  async function tiltMap(page) {
    await page.evaluate(() => {
      state.tiltBetaTarget = 55;
      state.tiltBetaSmoothed = 55;
      alignHeadingUpNavigationViewport({ force: true });
    });
    await waitForUiToSettle(page);
    await waitForCameraIdle(page);
  }

  // Opens `screen` from a map panned and zoomed away, in the page, and reads every frame of the refit.
  async function refitFrom(page, open) {
    await dragNearbyMap(page, -260, -200);
    await expect(page.locator("#recentreMapButton")).toBeVisible();
    // The phone has turned since the map was left: the heading it was held at eases to the live one inside the move.
    await page.evaluate(() => {
      state.compassHeading = 160;
      state.compassHeadingTarget = 160;
      state.compassLastEventAt = performance.now();
    });
    return sampleEvery(page, open, frameSample, 60, 0);
  }

  async function expectOneSmoothMove(page, frames, { readPivot = true } = {}) {
    const { scale, pivot } = abruptness(frames);
    // An even move reads about 1 for the zoom and 4 for the drawn offset; a one-frame jump reads many times that.
    expect(scale, "the zoom changes evenly through the move").toBeLessThan(2);
    // Under tilt the perspective makes the drawn offset too uneven a curve to bound per frame; the zoom and the
    // heading still are.
    if (readPivot) expect(pivot, "the user's drawn offset changes evenly through the move").toBeLessThan(8);
    // The turn only ever goes the one way, to the live heading, and never overshoots it.
    const gaps = frames.map((f) => Math.abs(f.rotation - frames[frames.length - 1].rotation));
    expect(gaps[0], "the held heading had to ease to the live one").toBeGreaterThan(30);
    for (let i = 1; i < gaps.length; i += 1) expect(gaps[i], `frame ${i}: the turn keeps going the same way`).toBeLessThanOrEqual(gaps[i - 1] + 0.5);
    await expectFramedWithUser(page);
    await expectNoSecondMove(page);
  }

  for (const [screen, open, ready] of [
    ["Settings", () => document.getElementById("settingsToggle").click(), "#settingsWalkMins"],
    ["Search", () => document.getElementById("searchToggle").click(), "#mapSearchInput"],
    ["Report", () => openReportModal(), "#reportDetails"],
  ]) {
    test(`${screen} opened from a panned heading-up map refits in one smooth move that shows the user and the ring`, async ({ page }) => {
      await openNearby(page, { headingUp: true });
      const frames = await refitFrom(page, open);
      await expect(page.locator(ready)).toBeVisible();
      await expectOneSmoothMove(page, frames);
    });
  }

  test("Settings opened from a panned, tilted map refits in one smooth move that shows the user and the ring", async ({ page }) => {
    await openNearby(page, { headingUp: true });
    await page.evaluate(() => {
      state.tiltBetaTarget = 55;
      state.tiltBetaSmoothed = 55;
      alignHeadingUpNavigationViewport({ force: true });
    });
    await waitForUiToSettle(page);
    await waitForCameraIdle(page);
    expect(await page.evaluate(() => tiltActive())).toBe(true);
    const frames = await refitFrom(page, () => document.getElementById("settingsToggle").click());
    await expect(page.locator("#settingsWalkMins")).toBeVisible();
    await expectOneSmoothMove(page, frames, { readPivot: false });
  });

  test("resizing the walking radius from Settings on a heading-up map keeps the user and the whole ring on screen", async ({ page }) => {
    await openNearby(page, { headingUp: true });
    await page.click("#settingsToggle");
    await expect(page.locator("#settingsWalkMins")).toBeVisible();
    await waitForUiToSettle(page);
    await waitForCameraIdle(page);
    const scales = [];
    for (const minutes of [25, 3, 12]) {
      await page.evaluate((value) => {
        const range = document.getElementById("settingsWalkMins");
        range.value = String(value);
        range.dispatchEvent(new Event("input", { bubbles: true }));
        range.dispatchEvent(new Event("change", { bubbles: true }));
      }, minutes);
      await expectFramedWithUser(page);
      await expectNoSecondMove(page);
      scales.push((await readZoom(page)).scale);
    }
    // The ring is refitted for each radius: the wider the ring, the further out the map.
    expect(scales[0]).toBeLessThan(scales[2]);
    expect(scales[2]).toBeLessThan(scales[1]);
  });
});
