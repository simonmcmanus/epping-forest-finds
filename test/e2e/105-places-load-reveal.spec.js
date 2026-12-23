/**
 * A direct /places/ load frames the towns with a gentle push, not a sweep from the forest's dot (js/town-sheet.js townsPageLoadReveal).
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

test("leaving a town for Epping Forest pans the map out from the town's own view, with no cut", async ({ page }) => {
  // Motion on: the harness defaults to reduced motion, and a cut only exists when the camera is allowed to move.
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await skipOnboarding(page);
  await mockCowApi(page);
  await page.route("**/api/features*", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ community: true }) }));
  await page.goto("/places/loughton/");
  await page.waitForFunction(() => typeof state !== "undefined" && state.dataLoaded && !state.viewportAnimationTo);
  await waitForUiToSettle(page);
  // Sample the camera on every frame from before the click on, so a single-frame jump cannot hide between samples. The app
  // clock advances one 16 ms frame per sampled frame, so how long a loaded machine takes to draw a frame cannot move the first
  // eased step: only the move itself decides the ratio.
  await page.evaluate(() => {
    const realNow = performance.now.bind(performance);
    const t0 = realNow();
    let steps = 0;
    performance.now = () => t0 + steps * 16;
    window.__restoreClock = () => { performance.now = realNow; };
    window.__backCamera = [];
    const sample = () => {
      window.__backCamera.push(state.viewport.scale);
      steps += 1;
      if (window.__backCamera.length < 120) requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
  await page.locator("#inspectorBack").click();
  await expect(page).toHaveURL(/\/places\/?$/);
  await page.waitForFunction(() => window.__backCamera.length >= 120 || (!state.viewportAnimationTo && window.__backCamera.length > 30));
  const frames = await page.evaluate(() => { window.__restoreClock(); return window.__backCamera.slice(); });
  // The first frame that moves away from the town's scale must still be close to it. An eased move starts with a few percent
  // of change in its first frame; the old one-frame cut landed on a scale about a quarter of the town's. This does not depend
  // on how fast frames are drawn, unlike a limit on the change between neighbouring frames.
  const start = frames[0];
  const firstMove = frames.find((scale) => scale !== start);
  expect(firstMove).toBeDefined();
  expect(firstMove / start).toBeGreaterThan(0.8);
});
