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
async function pinchCanvas(page, startHalfGap, endHalfGap) {
  await page.evaluate(({ startHalfGap, endHalfGap }) => {
    const canvas = els.canvas;
    canvas.setPointerCapture = () => {};
    canvas.releasePointerCapture = () => {};
    const rect = canvas.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + 120;
    const fire = (type, id, x) => canvas.dispatchEvent(new PointerEvent(type, {
      pointerId: id, clientX: x, clientY: cy, bubbles: true, cancelable: true, pointerType: "touch",
    }));
    const step = endHalfGap >= startHalfGap ? 10 : -10;
    fire("pointerdown", 1001, cx - startHalfGap);
    fire("pointerdown", 1002, cx + startHalfGap);
    for (let gap = startHalfGap + step; step > 0 ? gap <= endHalfGap : gap >= endHalfGap; gap += step) {
      fire("pointermove", 1001, cx - gap);
      fire("pointermove", 1002, cx + gap);
    }
    fire("pointerup", 1001, cx - endHalfGap);
    fire("pointerup", 1002, cx + endHalfGap);
  }, { startHalfGap, endHalfGap });
  await page.waitForTimeout(400);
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
  await page.waitForTimeout(600);
}

const readZoom = (page) => page.evaluate(() => ({ scale: state.viewport.scale, minutes: state.walkingDistanceMinutes }));

for (const [label, location] of [
  ["in the forest", FOREST_LOCATION],
  ["far from the forest", { latitude: 51.5074, longitude: -0.1278, accuracy: 10 }],
]) {
  test.describe(`Community zoom ${label}`, () => {
    test.use({ geolocation: location, permissions: ["geolocation"] });

    test.beforeEach(async ({ page }) => {
      await skipOnboarding(page);
      await page.addInitScript(() => localStorage.setItem("ff-features-v1", JSON.stringify({ community: true })));
      await mockCowApi(page);
      await gotoAndWaitForMap(page);
      await page.click("#reportToggle");
      await waitForUiToSettle(page);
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

    test("scroll-wheel and trackpad pinch zoom the Community map out and back in", async ({ page }) => {
      const start = await readZoom(page);
      await wheelCanvas(page, 40, true);
      const out = await readZoom(page);
      expect(out.scale).toBeLessThan(start.scale);
      await wheelCanvas(page, -40, true);
      const back = await readZoom(page);
      expect(back.scale).toBeGreaterThan(out.scale);
      expect(back.scale / start.scale).toBeGreaterThan(0.9);
      for (const reading of [out, back]) expect(reading.minutes).toBe(start.minutes);
    });
  });
}

