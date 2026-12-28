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
  // Sample the camera, with each frame's own time, from before the click until the move has landed, so a single-frame jump
  // cannot hide between samples and a slow click cannot outlast the sampling.
  await page.evaluate(() => {
    window.__backCamera = [];
    const sample = (time) => {
      window.__backCamera.push({ time, scale: state.viewport.scale });
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
  await page.locator("#inspectorBack").click();
  await expect(page).toHaveURL(/\/places\/?$/);
  await page.waitForFunction(() => {
    const frames = window.__backCamera;
    return frames.length > 1 && frames.at(-1).scale !== frames[0].scale && !state.viewportAnimationTo;
  });
  const { frames, final, duration } = await page.evaluate(() => ({
    frames: window.__backCamera.slice(),
    final: state.viewport.scale,
    duration: OVERVIEW_REFIT_ANIMATION_MS,
  }));
  const start = frames[0].scale;
  const moved = frames.findIndex((frame) => frame.scale !== start);
  // The towns map is far wider than one town, so there is a real move to judge.
  // The folded panel leaves the forest more of the screen, so it is drawn less small than beside an open one.
  expect(final / start).toBeLessThan(0.7);
  // How much of the zoom the first moving frame has covered, against how much a smooth ease can cover in the time that frame
  // took. A slow machine's long first frame covers more of the ease honestly; a cut covers nearly all of it whatever the time.
  // The sample may read a frame before or after the camera's own step, so the time runs from two samples back.
  const covered = Math.log(frames[moved].scale / start) / Math.log(final / start);
  const progress = Math.min(1, (frames[moved].time - frames[Math.max(0, moved - 2)].time) / duration);
  const eased = progress < 0.5 ? 4 * progress ** 3 : 1 - (2 - 2 * progress) ** 3 / 2;
  expect(covered).toBeLessThan(eased + 0.05);
});
