/**
 * A direct /places/ load frames the towns with a gentle push, not a sweep from the forest's dot (js/app.js townsPageLoadReveal).
 */

const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, waitForUiToSettle } = require("./helpers");

async function openPlacesDirectly(page, { reducedMotion = false } = {}) {
  // The harness defaults to reduced motion (playwright.config.js); this spec drives the motion path itself.
  await page.emulateMedia({ reducedMotion: reducedMotion ? "reduce" : "no-preference" });
  await skipOnboarding(page);
  await mockCowApi(page);
  await page.route("**/api/features*", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ community: true }) }));
  // Sample the camera on every frame the towns map is open, from the first frame the page can run.
  await page.addInitScript(() => {
    window.__townsCamera = [];
    const sample = () => {
      if (typeof state !== "undefined" && state.townChoosing && state.viewport && state.viewport.scale > 0) {
        window.__townsCamera.push(state.viewport.scale);
      }
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
  await page.goto("/places/");
  await page.waitForFunction(() => typeof state !== "undefined" && state.dataLoaded && state.townChoosing && !state.viewportAnimationTo);
  await expect(page.locator("#loadingOverlay")).toBeHidden();
  await waitForUiToSettle(page);
}

test("a direct /places/ load eases the towns frame in from a near-final scale, never from the forest's dot", async ({ page }) => {
  await openPlacesDirectly(page);
  const { frames, final } = await page.evaluate(() => ({ frames: window.__townsCamera.slice(), final: state.viewport.scale }));
  expect(frames.length).toBeGreaterThan(0);
  // The whole ease starts within 10% of the frame it lands on; the dot the forest is drawn at before the towns arrive is ~0.2 of it.
  expect(Math.min(...frames) / final).toBeGreaterThan(0.9);
});

test("under reduced motion a direct /places/ load lands on the towns frame at once", async ({ page }) => {
  await openPlacesDirectly(page, { reducedMotion: true });
  const { frames, final } = await page.evaluate(() => ({ frames: window.__townsCamera.slice(), final: state.viewport.scale }));
  expect(frames.length).toBeGreaterThan(0);
  expect(Math.min(...frames) / final).toBeGreaterThan(0.999);
});
