// @ts-check
// Nearby's five nearest finds are ordinary pins, like every other find (no dots, digits or list chips); tilted, the camera
// fits the five in front of you on screen.
const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle, settleMapIconsAndDraw, waitForNearbyDataLanded } = require("./helpers");

const SPOT = { latitude: 51.65216, longitude: 0.02605, accuracy: 10 };
test.use({ reducedMotion: "reduce", geolocation: SPOT, permissions: ["geolocation"] });

test.beforeEach(async ({ page }) => {
  await page.route("**/api/community/overlay", (route) => route.fulfill({
    status: 200, contentType: "application/json", body: JSON.stringify({ generatedAt: 1, entries: {} }),
  }));
});

async function openNearby(page) {
  await skipOnboarding(page);
  await mockCowApi(page);
  await gotoAndWaitForMap(page, "/nearby", { suppressAdventure: true });
  await expect(page.locator("[data-load-step='location']")).toHaveClass(/done/);
  await waitForNearbyDataLanded(page);
  await expect(page.locator(".nearest-list .nearest-item").first()).toBeVisible();
  await page.evaluate(() => {
    for (const id of ["consentBanner", "locationInviteBanner", "adventureBanner"]) {
      const el = document.getElementById(id);
      if (el) el.hidden = true;
    }
  });
  await waitForUiToSettle(page);
}

async function holdPhoneUp(page) {
  await page.evaluate(() => {
    state.map3dEnabled = false;
    state.compassHeadingTarget = 0; state.compassHeading = 0; state.renderedNavigationHeading = 0;
    state.compassLastEventAt = performance.now();
    window.__keepCompassFresh = setInterval(() => { state.compassLastEventAt = performance.now(); }, 50);
    state.tiltBetaTarget = 35; state.tiltBetaSmoothed = 35;
    requestDraw();
  });
  await page.waitForFunction(() => tiltActive());
  await page.evaluate(() => { stopViewportAnimation(); ensureOverviewTargetsVisible({ animate: false, force: true }); });
  await waitForUiToSettle(page);
  await settleMapIconsAndDraw(page);
}

test.describe("Nearby nearest five as pins", () => {
  for (const tilted of [false, true]) {
    test(`${tilted ? "gentle tilt" : "flat"}: the nearest five are ordinary pins on screen, and the list rows carry no number chip`, async ({ page }) => {
      await openNearby(page);
      if (tilted) await holdPhoneUp(page);
      const seen = await page.evaluate(() => {
        const rect = bestVisibleCanvasRect({ assumeInspectorOpen: true });
        const toScreen = tiltActive() ? worldToScreenForOverlayTilted : worldToScreen;
        const rows = nearbyFrameRows();
        const lookup = activeIconLookup();
        return {
          rows: rows.length,
          pins: rows.filter((row) => lookup[row.type].has(row.item)).length,
          onScreen: rows.map((row) => toScreen(row.item.point)).filter((p) => p.x >= rect.x && p.x <= rect.x + rect.width && p.y >= rect.y && p.y <= rect.y + rect.height).length,
        };
      });
      expect(seen.rows).toBeGreaterThan(0);
      expect(seen.pins, "every framed find is among the pins").toBe(seen.rows);
      expect(seen.onScreen, "and is on screen").toBe(seen.rows);
      await expect(page.locator(".nearest-rank")).toHaveCount(0);
    });
  }
});
