// @ts-check
// The Nearby list used to repaint several times while the app booted (the High Beach stand-in, then the
// real fix, then tree chunks). It now shows a calm skeleton from first paint and renders the real list
// once position and data have settled, and never holds the skeleton past a bound.
const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, waitForUiToSettle } = require("./helpers");

const FOREST_FIX = { latitude: 51.665, longitude: 0.045, accuracy: 10 };

test.use({ permissions: ["geolocation"] });

// Replaces the browser's geolocation with one that never answers until the test does, so the
// pending-location state can be held on screen; and counts every time a Nearby list is drawn.
async function holdLocationAndCountListRenders(page) {
  await page.addInitScript(() => {
    window.__geo = [];
    const stub = { getCurrentPosition: (ok, err) => { window.__geo.push({ ok, err }); }, watchPosition: () => 1, clearWatch() {} };
    Object.defineProperty(navigator, "geolocation", { value: stub, configurable: true });
    window.__listRenders = 0;
    document.addEventListener("DOMContentLoaded", () => {
      new MutationObserver((records) => {
        for (const record of records) {
          for (const node of record.addedNodes) {
            if (node.nodeType === 1 && (node.matches(".nearest-list") || node.querySelector(".nearest-list"))) window.__listRenders += 1;
          }
        }
      }).observe(document.getElementById("inspectorBody"), { childList: true, subtree: true });
    });
  });
  await skipOnboarding(page);
  await mockCowApi(page);
}

async function waitForDatasets(page) {
  await page.waitForFunction(() => state.dataLoaded === true
    && ["trees", "places", "paths", "roads", "environment", "forest"].every((key) => {
      const step = document.querySelector('[data-load-step="' + key + '"]');
      return step && (step.classList.contains("done") || step.classList.contains("error"));
    }));
  await page.waitForFunction(() => window.__geo.length > 0);
}

test.describe("Nearby loading skeleton", () => {
  test("shows a skeleton instead of a churning list while location is pending, then the real list once", async ({ page }) => {
    await holdLocationAndCountListRenders(page);
    await page.goto("/nearby");
    const skeleton = page.locator("#inspectorBody .nearby-skeleton");
    await expect(skeleton).toBeVisible();
    await waitForDatasets(page);
    // Data is in and the map is up, but the fix is still pending: no stand-in list, no rows.
    await expect(skeleton).toBeVisible();
    await expect(page.locator("#inspectorBody .nearest-item")).toHaveCount(0);
    expect(await page.evaluate(() => window.__listRenders)).toBe(0);

    await page.evaluate((fix) => window.__geo[0].ok({ coords: fix, timestamp: Date.now() }), FOREST_FIX);
    await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
    await expect(skeleton).toHaveCount(0);
    await waitForUiToSettle(page);
    expect(await page.evaluate(() => window.__listRenders)).toBe(1);
  });

  test("the skeleton is hidden from assistive tech and has no focusable placeholders", async ({ page }) => {
    await holdLocationAndCountListRenders(page);
    await page.goto("/nearby");
    const skeleton = page.locator("#inspectorBody .nearby-skeleton");
    await expect(skeleton).toBeVisible();
    await expect(skeleton).toHaveAttribute("aria-hidden", "true");
    await expect(skeleton.locator("a, button, input, [tabindex]")).toHaveCount(0);
    await expect(page.locator("#inspectorType")).toHaveText("Finding places near you…");
  });

  test("a stalled location request cannot hold the skeleton for ever", async ({ page }) => {
    test.setTimeout(60_000);
    await holdLocationAndCountListRenders(page);
    await page.goto("/nearby");
    await expect(page.locator("#inspectorBody .nearby-skeleton")).toBeVisible();
    await waitForDatasets(page);
    await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible({ timeout: 20_000 });
    await expect(page.locator("#inspectorBody .nearby-skeleton")).toHaveCount(0);
  });

  test("a refused location falls straight through to the real list", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await page.addInitScript(() => {
      const stub = { getCurrentPosition: (ok, err) => err({ code: 1, message: "denied" }), watchPosition: () => 1, clearWatch() {} };
      Object.defineProperty(navigator, "geolocation", { value: stub, configurable: true });
    });
    await page.goto("/nearby");
    await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
    await expect(page.locator("#inspectorBody .nearby-skeleton")).toHaveCount(0);
  });

  test("snapshot: Nearby, loading skeleton", async ({ page }) => {
    await holdLocationAndCountListRenders(page);
    await page.goto("/nearby");
    await waitForDatasets(page);
    await expect(page.locator("#inspectorBody .nearby-skeleton")).toBeVisible();
    await expect(page.locator("#inspectorBody .nearest-item")).toHaveCount(0);
    await expect(page.locator("#inspector")).toHaveScreenshot("nearby-loading-skeleton.png");
  });
});
