// @ts-check
// Nearby's auto zoom: the camera frames you plus the first five rows of the list, stops as soon as the
// reader drags or zooms the map, and a "Zoom to nearest N" button on the map brings it back.
const { test, expect } = require("@playwright/test");
const {
  skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle, settleMapIconsAndDraw,
} = require("./helpers");

// Inside the forest, with trees, cows and places around: a full first five rows.
const FOREST_LOCATION = { latitude: 51.665, longitude: 0.045, accuracy: 10 };
// Deep in a part of the forest with very little around, so fewer than five rows are in the radius.
const QUIET_LOCATION = { latitude: 51.6385, longitude: 0.0525, accuracy: 10 };

test.use({
  reducedMotion: "no-preference",
  geolocation: FOREST_LOCATION,
  permissions: ["geolocation"],
});

async function openNearby(page) {
  await skipOnboarding(page);
  await mockCowApi(page);
  await gotoAndWaitForMap(page);
  await expect(page.locator("[data-load-step='location']")).toHaveClass(/done/);
  await expect(page.locator(".nearest-list .nearest-item").first()).toBeVisible();
  // The permission card floats over the top of the map and would take the drags below.
  await page.evaluate(() => {
    for (const id of ["consentBanner", "locationInviteBanner", "adventureBanner"]) {
      const el = document.getElementById(id);
      if (el) el.hidden = true;
    }
  });
  await waitForUiToSettle(page);
}

// Where the first five rows of the list sit on the map, against the part of the map the sheet leaves
// visible. Reads the list's own rows, in the order it shows them.
async function firstFiveRowsOnScreen(page) {
  return page.evaluate(() => {
    const rect = bestVisibleCanvasRect({ assumeInspectorOpen: true });
    const radius = walkingDistanceToMetres(state.walkingDistanceMinutes);
    const entries = headsUpSortedEntries(overviewItemsForActiveFilter())
      .filter((entry) => !entry.outOfRadius && entry.metres <= radius)
      .slice(0, 5);
    const inside = (point) => {
      const s = worldToScreen(point);
      return s.x >= rect.x && s.x <= rect.x + rect.width && s.y >= rect.y && s.y <= rect.y + rect.height;
    };
    return {
      total: entries.length,
      visible: entries.filter((entry) => inside(nearestFitPointForEntry(entry, nearbyOrigin().point))).length,
      scale: state.viewport.scale,
    };
  });
}

async function dragMap(page) {
  const box = await page.locator("#mapCanvas").boundingBox();
  if (!box) throw new Error("map canvas has no box");
  const from = { x: box.x + box.width * 0.5, y: box.y + box.height * 0.2 };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  for (let i = 1; i <= 6; i++) await page.mouse.move(from.x - i * 12, from.y + i * 8);
  await page.mouse.up();
}

const zoomButton = (page) => page.getByRole("button", { name: /^Zoom to nearest/ });

test.describe("Nearby auto zoom", () => {
  test("Nearby opens with you and the first five rows all inside the visible map", async ({ page }) => {
    await openNearby(page);
    const shown = await firstFiveRowsOnScreen(page);
    expect(shown.total).toBe(5);
    expect(shown.visible).toBe(5);
  });

  test("the Zoom to nearest button is absent on a fresh Nearby", async ({ page }) => {
    await openNearby(page);
    await expect(zoomButton(page)).toBeHidden();
  });

  test("dragging the map offers Zoom to nearest 5 and the camera stops following the list", async ({ page }) => {
    await openNearby(page);
    await dragMap(page);
    await expect(zoomButton(page)).toBeVisible();
    await expect(zoomButton(page)).toHaveText("Zoom to nearest 5");
    await waitForUiToSettle(page);
    const before = await page.evaluate(() => ({ ...state.viewport }));
    // The list changes (a filter), which used to refit the camera.
    await page.evaluate(() => {
      setOverviewFilters(["trees"], { persist: false });
    });
    await waitForUiToSettle(page);
    const after = await page.evaluate(() => ({ ...state.viewport }));
    expect(after.scale).toBeCloseTo(before.scale, 6);
    expect(after.tx).toBeCloseTo(before.tx, 3);
    expect(after.ty).toBeCloseTo(before.ty, 3);
    await expect(zoomButton(page)).toBeVisible();
  });

  test("tapping Zoom to nearest brings the nearest five back into view and the button disappears", async ({ page }) => {
    await openNearby(page);
    await dragMap(page);
    // Dragged far enough that the nearest five are no longer all in view.
    await page.evaluate(() => {
      state.viewport.tx -= 900;
      state.viewport.ty += 900;
      requestDraw();
    });
    expect((await firstFiveRowsOnScreen(page)).visible).toBeLessThan(5);
    await zoomButton(page).click();
    await expect(zoomButton(page)).toBeHidden();
    await waitForUiToSettle(page);
    const shown = await firstFiveRowsOnScreen(page);
    expect(shown.visible).toBe(shown.total);
    expect(shown.total).toBe(5);
  });

  test("the button is a real button with a 44px touch target", async ({ page }) => {
    await openNearby(page);
    await dragMap(page);
    const button = zoomButton(page);
    await expect(button).toBeVisible();
    expect(await button.evaluate((el) => el.tagName)).toBe("BUTTON");
    const box = await button.boundingBox();
    expect(box && box.height).toBeGreaterThanOrEqual(44);
    expect(box && box.width).toBeGreaterThanOrEqual(44);
  });

  test("a tap on the map is not a gesture and leaves auto zoom on", async ({ page }) => {
    await openNearby(page);
    const box = await page.locator("#mapCanvas").boundingBox();
    if (!box) throw new Error("map canvas has no box");
    await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.15);
    await waitForUiToSettle(page);
    await expect(zoomButton(page)).toBeHidden();
  });

  test("returning to Nearby from Settings turns auto zoom on again", async ({ page }) => {
    await openNearby(page);
    await dragMap(page);
    await expect(zoomButton(page)).toBeVisible();
    await page.locator("#settingsToggle").click();
    await expect(zoomButton(page)).toBeHidden();
    await page.locator("#nearbyToggle").click();
    await waitForUiToSettle(page);
    await expect(zoomButton(page)).toBeHidden();
    const shown = await firstFiveRowsOnScreen(page);
    expect(shown.visible).toBe(shown.total);
  });

  test("with reduced motion the button cuts to the frame instead of easing", async ({ browser }) => {
    const context = await browser.newContext({
      reducedMotion: "reduce", geolocation: FOREST_LOCATION, permissions: ["geolocation"],
    });
    const page = await context.newPage();
    await openNearby(page);
    await dragMap(page);
    await page.evaluate(() => { state.viewport.tx -= 900; state.viewport.ty += 900; requestDraw(); });
    await zoomButton(page).click();
    // Cut, not eased: the nearest five are in view as soon as the click returns.
    const shown = await firstFiveRowsOnScreen(page);
    expect(shown.visible).toBe(shown.total);
    await context.close();
  });
});

test.describe("Nearby auto zoom with little around", () => {
  test.use({ geolocation: QUIET_LOCATION });

  test("the button names how many rows it will frame when fewer than five are in the radius", async ({ page }) => {
    await openNearby(page);
    const inRadius = await page.evaluate(() => {
      const radius = walkingDistanceToMetres(state.walkingDistanceMinutes);
      return overviewItemsForActiveFilter().filter((entry) => !entry.outOfRadius && entry.metres <= radius).length;
    });
    expect(inRadius).toBeGreaterThan(0);
    expect(inRadius).toBeLessThan(5);
    await dragMap(page);
    await expect(zoomButton(page)).toBeVisible();
    await expect(zoomButton(page)).toHaveText(inRadius > 1 ? `Zoom to nearest ${inRadius}` : "Zoom to nearest");
  });
});

test.describe("Nearby auto zoom zoom floor", () => {
  test("the view never zooms tighter than about 90 m across", async ({ page }) => {
    await openNearby(page);
    const metresAcross = await page.evaluate(() => {
      const rect = bestVisibleCanvasRect({ assumeInspectorOpen: true });
      const across = Math.min(rect.width, rect.height) / state.viewport.scale;
      return across * metresPerWorldUnit(nearbyOrigin().latitude);
    });
    expect(metresAcross).toBeGreaterThanOrEqual(85);
  });
});

test.describe("Nearby auto zoom snapshots", () => {
  test("snapshot: Nearby, free view with zoom button", async ({ page }) => {
    await openNearby(page);
    await dragMap(page);
    await expect(zoomButton(page)).toBeVisible();
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("nearby-free-view-zoom-button.png", { fullPage: false });
  });
});
