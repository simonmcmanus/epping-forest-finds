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

  test("the pinch hint is readable: it sits on the map, clear of the Nearby panel", async ({ page }) => {
    await trackpadPinch(page);
    await expect(page.locator("#radiusGestureHint")).toBeVisible();
    const hint = await page.locator("#radiusGestureLabel").boundingBox();
    const panel = await page.locator("#inspector").boundingBox();
    expect(hint).not.toBeNull();
    const overlaps = hint.x < panel.x + panel.width && hint.x + hint.width > panel.x
      && hint.y < panel.y + panel.height && hint.y + hint.height > panel.y;
    expect(overlaps, "the hint should not sit under the Nearby panel").toBe(false);
    // The label is pointer-events: none, so hit-testing cannot see it: check it is on the map, inside the viewport.
    const viewport = page.viewportSize();
    expect(hint.x).toBeGreaterThanOrEqual(0);
    expect(hint.x + hint.width).toBeLessThanOrEqual(viewport.width);
    expect(hint.y).toBeGreaterThanOrEqual(0);
  });

  test("the radius label stays on one line, with the walking figure beside the minutes, even at three digits", async ({ page }) => {
    await trackpadPinch(page);
    await expect(radiusLabel(page)).toBeVisible();
    await page.evaluate(() => showRadiusGestureLabel(100));
    const figure = await page.locator(".radius-gesture-figure").boundingBox();
    const icon = await page.locator("#radiusGestureIcon img").boundingBox();
    const value = await page.locator("#radiusGestureValue").boundingBox();
    const label = await radiusLabel(page).boundingBox();
    expect(icon, "the walking picture is drawn").not.toBeNull();
    // One line: the icon and the number share a row, and the figure is about one text line tall.
    expect(Math.abs((icon.y + icon.height / 2) - (value.y + value.height / 2))).toBeLessThan(4);
    expect(figure.height).toBeLessThan(40);
    // The label is wider than its three-digit figure needs to wrap: its height is one figure plus the hint's padding only.
    expect(label.height).toBeLessThan(120);
  });

  test("the radius label sits on top of the ring and follows it as the radius changes", async ({ page }) => {
    await trackpadPinch(page);
    await expect(radiusLabel(page)).toBeVisible();
    const gapAndDrift = async () => page.evaluate(() => {
      const geometry = walkingRadiusScreenGeometry();
      const stage = els.mapStage.getBoundingClientRect();
      const canvas = els.canvas.getBoundingClientRect();
      const scale = canvas.width / state.canvasLogicalWidth;
      const ringTop = canvas.top - stage.top + (geometry.center.y - geometry.radiusPx) * scale;
      const box = els.radiusGestureLabel.getBoundingClientRect();
      // A ring whose top is off the screen keeps its label on the screen edge, so the gap is only checked when the top shows.
      return { gap: ringTop - box.bottom, ringTopShows: ringTop > stage.top + 80, onScreen: box.top >= stage.top && box.bottom <= stage.bottom + 1 };
    });
    const first = await gapAndDrift();
    expect(first.onScreen).toBe(true);
    if (first.ringTopShows) {
      expect(first.gap).toBeGreaterThanOrEqual(0);
      expect(first.gap).toBeLessThan(24);
    }
    await trackpadPinch(page, 40);
    const second = await gapAndDrift();
    expect(second.onScreen).toBe(true);
    if (second.ringTopShows) {
      expect(second.gap).toBeGreaterThanOrEqual(0);
      expect(second.gap).toBeLessThan(24);
    }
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
