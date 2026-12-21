// @ts-check
// Pinch, trackpad pinch and wheel resize the walking-radius ring on Nearby and the screens that keep it behind
// them, with or without a location fix, showing the minutes as they go (and a one-time hint the first time).
// The Nearby panel also carries the Settings slider as another way to set it.
const { test, expect } = require("@playwright/test");
const { setup, skipOnboarding, mockCowApi, gotoAndWaitForMap, settleMapIconsAndDraw, waitForUiToSettle } = require("./helpers");

const FOREST_LOCATION = { latitude: 51.665, longitude: 0.045, accuracy: 10 };
const HINT_TEXT = "Pinch to change how far you're searching";

// A desktop trackpad pinch: ctrl+wheel in small deltas (dispatched, so it behaves the same on the phone project).
async function trackpadPinch(page, deltaY = -40, steps = 6) {
  await page.evaluate(({ deltaY, steps }) => {
    const rect = els.canvas.getBoundingClientRect();
    for (let i = 0; i < steps; i += 1) {
      els.canvas.dispatchEvent(new WheelEvent("wheel", {
        deltaY, ctrlKey: true, deltaMode: 0, clientX: rect.left + rect.width / 2, clientY: rect.top + 120, bubbles: true, cancelable: true,
      }));
    }
  }, { deltaY, steps });
}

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

const radiusLabel = (page) => page.locator("#radiusGestureLabel");
const minutes = (page) => page.evaluate(() => state.walkingDistanceMinutes);

// Holds the label on screen (a test cannot race its short linger) once a gesture has put it there.
async function holdRadiusLabel(page) {
  await page.evaluate(() => { clearTimeout(radiusGestureLabelTimer); radiusGestureLabelTimer = null; });
}

// A pinch leaves the radius between the slider's steps; the thumb sits on the nearest one.
async function expectSliderToMatchRadius(page, selector) {
  await expect.poll(async () => {
    const [value, radius] = await Promise.all([page.locator(selector).inputValue(), minutes(page)]);
    return Math.abs(Number(value) - radius) <= 0.25;
  }).toBe(true);
}

async function markHintSeen(page) {
  await page.addInitScript(() => localStorage.setItem("ff-radius-pinch-hint-seen-v1", "1"));
}

test.describe("Radius gesture with no location fix", () => {
  test.beforeEach(async ({ page }) => {
    await setup(page);
    expect(await page.evaluate(() => state.userLocation)).toBeNull();
  });

  test("a trackpad pinch with no fix resizes the ring and shows its minutes", async ({ page }) => {
    const before = await minutes(page);
    await trackpadPinch(page);
    await expect(radiusLabel(page)).toBeVisible();
    await expect.poll(() => minutes(page)).toBeLessThan(before);
    // The label follows the ring's glide and settles on its final minutes.
    await expect.poll(() => page.evaluate(() => (
      document.getElementById("radiusGestureValue").textContent === formatWalkingRadius(state.walkingDistanceMinutes)
    ))).toBe(true);
  });

  test("a two-finger pinch with no fix resizes the ring", async ({ page }) => {
    const before = await minutes(page);
    await touchCanvas(page, "down", { startHalfGap: 40 });
    await touchCanvas(page, "move", { startHalfGap: 40, endHalfGap: 140 });
    await expect(radiusLabel(page)).toBeVisible();
    await touchCanvas(page, "up", { endHalfGap: 140 });
    await expect.poll(() => minutes(page)).toBeLessThan(before);
  });
});

test.describe("Radius gesture with a location fix", () => {
  test.use({ geolocation: FOREST_LOCATION, permissions: ["geolocation"] });

  test.beforeEach(async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await gotoAndWaitForMap(page, "/nearby", { suppressAdventure: true });
    await expect(page.locator("[data-load-step='location']")).toHaveClass(/done/);
  });

  test("a trackpad pinch with a fix resizes the ring and shows its minutes", async ({ page }) => {
    const before = await minutes(page);
    await trackpadPinch(page);
    await expect(radiusLabel(page)).toBeVisible();
    await expect.poll(() => minutes(page)).toBeLessThan(before);
  });

  test("the radius label goes away once the pinch has finished", async ({ page }) => {
    await trackpadPinch(page);
    await expect(radiusLabel(page)).toBeVisible();
    await expect(radiusLabel(page)).toBeHidden({ timeout: 8000 });
  });

  test("the pinch hint shows the first time only", async ({ page }) => {
    await trackpadPinch(page);
    await expect(page.locator("#radiusGestureHint")).toBeVisible();
    await expect(page.locator("#radiusGestureHint")).toHaveText(HINT_TEXT);
    await expect(radiusLabel(page)).toBeHidden({ timeout: 8000 });
    await trackpadPinch(page, 40);
    await expect(radiusLabel(page)).toBeVisible();
    await expect(page.locator("#radiusGestureHint")).toBeHidden();
    // Remembered across visits, too.
    await page.reload();
    await page.waitForFunction(() => state.dataLoaded === true);
    await trackpadPinch(page);
    await expect(radiusLabel(page)).toBeVisible();
    await expect(page.locator("#radiusGestureHint")).toBeHidden();
  });

  test("the Nearby panel has the Settings slider, and the two stay in step", async ({ page }) => {
    const slider = page.locator("#nearbyWalkMins");
    await expect(slider).toBeVisible();
    await expect(slider).toHaveAttribute("type", "range");
    await slider.evaluate((el) => {
      el.value = "10";
      el.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await expect(page.locator("#nearbyWalkMinsValue")).toHaveText("10 min");
    await expect.poll(() => minutes(page)).toBe(10);
    await slider.evaluate((el) => el.dispatchEvent(new Event("change", { bubbles: true })));
    // Dragging the slider is its own readout: no pinch label or hint.
    await expect(radiusLabel(page)).toBeHidden();
    await page.click("#settingsToggle");
    await expect(page.locator("#settingsWalkMins")).toHaveValue("10");
    await expect(page.locator("#settingsWalkMinsValue")).toHaveText("10 min");
    // And the other way: a pinch over Settings moves both.
    await trackpadPinch(page, 40);
    await expect.poll(() => minutes(page)).toBeGreaterThan(10);
    await expectSliderToMatchRadius(page, "#settingsWalkMins");
    await page.click("#nearbyToggle");
    await expectSliderToMatchRadius(page, "#nearbyWalkMins");
  });

  test("a pinch changes the Nearby slider to match", async ({ page }) => {
    await trackpadPinch(page, 40);
    await expect(radiusLabel(page)).toBeHidden({ timeout: 8000 });
    await expectSliderToMatchRadius(page, "#nearbyWalkMins");
  });

  test("snapshot: nearby walking radius slider", async ({ page }) => {
    await expect(page.locator("#nearbyWalkMins")).toBeVisible();
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("nearby-walking-radius-slider.png", { fullPage: false });
  });

  test("snapshot: radius label while pinching", async ({ page }) => {
    await markHintSeen(page);
    await page.reload();
    await page.waitForFunction(() => state.dataLoaded === true);
    await trackpadPinch(page);
    await expect(radiusLabel(page)).toBeVisible();
    await expect(page.locator("#radiusGestureHint")).toBeHidden();
    await holdRadiusLabel(page);
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("radius-label-while-pinching.png", { fullPage: false });
  });

  test("snapshot: radius pinch hint on first pinch", async ({ page }) => {
    await trackpadPinch(page);
    await expect(page.locator("#radiusGestureHint")).toBeVisible();
    await holdRadiusLabel(page);
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("radius-pinch-hint.png", { fullPage: false });
  });
});

test.describe("Radius gesture snapshots with no fix", () => {
  test("snapshot: nearby without a fix showing the ring", async ({ page }) => {
    await markHintSeen(page);
    await setup(page);
    await trackpadPinch(page);
    await expect(radiusLabel(page)).toBeVisible();
    await expect(radiusLabel(page)).toBeHidden({ timeout: 8000 });
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("nearby-no-fix-ring.png", { fullPage: false });
  });
});
