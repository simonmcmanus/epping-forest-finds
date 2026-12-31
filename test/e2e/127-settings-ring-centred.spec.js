// @ts-check
// Settings and Feedback, loaded or refitted, frame the walking-radius ring on its own. A direct load used to keep the
// reveal's opening snapshot (the Nearby frame, under a panel of a different size), and a later refit reached past the
// ring for each selected filter's nearest match: both left the ring off centre.
const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle, waitForFrames, dragMapFrom } = require("./helpers");

const LOCATION = { latitude: 51.668, longitude: 0.048, accuracy: 10 };

test.use({ geolocation: LOCATION, permissions: ["geolocation"], deviceScaleFactor: 2 });

// The ring against the part of the map that is not under the panel or sheet, in CSS pixels.
const readRing = (page) => page.evaluate(() => {
  const ratio = pixelRatio();
  const map = bestVisibleCanvasRect();
  const points = walkingRadiusCirclePoints(64).map((point) => worldToScreen(point));
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  return {
    offX: ((Math.min(...xs) + Math.max(...xs)) / 2 - (map.x + map.width / 2)) / ratio,
    offY: ((Math.min(...ys) + Math.max(...ys)) / 2 - (map.y + map.height / 2)) / ratio,
    spillX: Math.max(map.x - Math.min(...xs), Math.max(...xs) - (map.x + map.width)) / ratio,
    spillY: Math.max(map.y - Math.min(...ys), Math.max(...ys) - (map.y + map.height)) / ratio,
  };
});

const camera = (page) => page.evaluate(() => [state.viewport.scale, state.viewport.tx, state.viewport.ty].map(Math.round));

async function settle(page) {
  await waitForUiToSettle(page);
  await waitForFrames(page, 6);
  await waitForUiToSettle(page);
}

async function expectRingCentred(page) {
  await settle(page);
  await expect.poll(async () => {
    const ring = await readRing(page);
    return Math.max(Math.abs(ring.offX), Math.abs(ring.offY));
  }, { message: "ring centre against the visible map centre, CSS px" }).toBeLessThan(8);
  const ring = await readRing(page);
  expect(ring.spillX, "ring past the sides of the visible map").toBeLessThanOrEqual(1);
  expect(ring.spillY, "ring past the top or bottom of the visible map").toBeLessThanOrEqual(1);
}

// Without a selected category whose nearest match is outside the ring these journeys would prove nothing.
async function expectAFilterBeyondTheRing(page) {
  await expect.poll(() => page.evaluate(() => nearestSelectedFilterEntries()
    .some((entry) => entry.metres > walkingDistanceToMetres(state.walkingDistanceMinutes)))).toBe(true);
}

async function open(page, path) {
  await skipOnboarding(page);
  await page.addInitScript(() => localStorage.setItem("ff-motion-v1", "declined"));
  await mockCowApi(page);
  await gotoAndWaitForMap(page, path);
  await expect(page.locator("[data-load-step='location']")).toHaveClass(/done/);
}

// The same journeys on a phone and in a wide desktop window (the desktop project runs only the tagged set).
for (const [where, tag, viewport] of [
  ["on a phone", [], null],
  ["in a desktop window", ["@desktop"], { width: 1710, height: 983 }],
]) {
  test.describe(where, () => {
    if (viewport) {
      test.use({ viewport });
      test.skip(({ isMobile }) => isMobile, "a desktop window");
    }

    for (const [screen, route, ready] of [
      ["Settings", "/settings", "#settingsWalkMins"],
      ["Feedback", "/feedback", "#reportDetails"],
    ]) {
      // 54 minutes holds every selected kind; at 8 minutes some have their nearest match outside the ring.
      for (const minutes of [54, 8]) {
        test(`loading ${screen} directly shows the ${minutes}-minute ring centred and whole`, { tag }, async ({ page }) => {
          await open(page, `${route}?radius=${minutes}`);
          await expect(page.locator(ready)).toBeVisible();
          if (minutes === 8) await expectAFilterBeyondTheRing(page);
          await expectRingCentred(page);
        });
      }

      test(`resizing the window on ${screen} keeps the walking radius ring centred and whole`, { tag }, async ({ page, isMobile }) => {
        await open(page, `${route}?radius=8`);
        await expect(page.locator(ready)).toBeVisible();
        await expectAFilterBeyondTheRing(page);
        await settle(page);
        // A phone is rotated, with Feedback's field still focused; a desktop window can change its height alone.
        if (screen === "Feedback") await page.locator(ready).focus();
        const size = page.viewportSize();
        await page.setViewportSize(isMobile
          ? { width: size.height, height: size.width }
          : { width: size.width, height: size.height - 60 });
        await expectRingCentred(page);
      });
    }

    test("free-panned Settings stays where it was left when the window is resized", { tag }, async ({ page }) => {
      await open(page, "/settings?radius=8");
      await expectRingCentred(page);
      const box = await page.locator("#mapCanvas").boundingBox();
      const from = { x: box.x + box.width * 0.3, y: box.y + box.height * 0.15 };
      await dragMapFrom(page, { x: from.x, y: from.y }, { x: from.x + 90, y: from.y + 60 }, { steps: 8 });
      await page.mouse.move(from.x + 90, from.y + 60);
      await expect.poll(() => page.evaluate(() => state.freePan)).toBe(true);
      await settle(page);
      const before = await camera(page);
      const size = page.viewportSize();
      await page.setViewportSize({ width: size.width - 40, height: size.height });
      await settle(page);
      expect(await camera(page)).toEqual(before);
    });

    test("a window resized while the map flies to the first fix ends with the ring centred", { tag }, async ({ page }) => {
      // The fix is held back until the test asks, so the resize can land in the middle of the fly-to.
      await page.addInitScript(() => {
        const real = navigator.geolocation.getCurrentPosition.bind(navigator.geolocation);
        const held = [];
        navigator.geolocation.getCurrentPosition = (...args) => held.push(args);
        window.deliverFix = () => held.splice(0).forEach((args) => real(...args));
        window.fixRequested = () => held.length > 0;
      });
      await skipOnboarding(page);
      await page.addInitScript(() => localStorage.setItem("ff-motion-v1", "declined"));
      await mockCowApi(page);
      // Not gotoAndWaitForMap, which waits for boot to finish and so for the fix to be given up on.
      await page.goto("/settings?radius=8");
      // Deliver inside the boot's own wait for the fix, once the High Beach view is up.
      await page.waitForFunction(() => window.fixRequested() && state.dataLoaded && els.mapStage.classList.contains("map-revealed"));
      await page.evaluate(() => window.deliverFix());
      await page.waitForFunction(() => state.viewportAnimationTo != null && state.locationRevealAnimationActive);
      const size = page.viewportSize();
      await page.setViewportSize({ width: size.width - 40, height: size.height - 100 });
      await expectRingCentred(page);
    });

    test("the on-screen keyboard opening and closing on the Feedback form leaves the map where it is", async ({ page, isMobile }) => {
      test.skip(!isMobile, "only a touch screen has an on-screen keyboard");
      await open(page, "/feedback?radius=8");
      await expectRingCentred(page);
      await page.locator("#reportDetails").focus();
      const before = await camera(page);
      const size = page.viewportSize();
      await page.setViewportSize({ width: size.width, height: size.height - 300 });
      await settle(page);
      expect(await camera(page)).toEqual(before);
      // The field is blurred before the keyboard has finished closing.
      await page.locator("#reportDetails").blur();
      await page.setViewportSize({ width: size.width, height: size.height - 100 });
      await settle(page);
      expect(await camera(page)).toEqual(before);
    });
  });
}
