/**
 * Opening a walk stop from far away is one continuous camera move to one final framing (you plus the route), the same whether the
 * stop is reached through "Start the walk" or a stage tap. Run with motion on (the suite default of reduced motion hides it).
 * spec/spec-data-rendering.md "Walks as quests".
 */

const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle } = require("./helpers");

test.use({ viewport: { width: 393, height: 851 }, hasTouch: true, permissions: ["geolocation"], geolocation: { latitude: 51.63, longitude: 0.09 } });

async function openWalk(page) {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await skipOnboarding(page);
  await mockCowApi(page);
  await gotoAndWaitForMap(page, "/nearby");
  await page.locator("#exploreToggle").click();
  await page.locator("#inspectorBody .town-tabs").getByRole("link", { name: "Walks", exact: true }).first().click();
  await page.waitForFunction(() => loadedWalks());
  await waitForUiToSettle(page);
  await page.locator(".walk-card[data-walk-id='save-the-forest']").first().click();
  await expect(page.locator("#inspectorTitle")).toContainText(/save the forest/i);
  await waitForUiToSettle(page);
}

async function settled(page) {
  await page.waitForFunction(() => !state.viewportAnimationTo, null, { timeout: 15000 });
  await waitForUiToSettle(page);
}

async function sampleMove(page, action) {
  await page.evaluate(() => {
    window.__scales = [];
    const tick = () => { window.__scales.push(state.viewport.scale); window.__raf = requestAnimationFrame(tick); };
    tick();
  });
  await action();
  await page.waitForFunction(() => state.viewportAnimationTo, null, { timeout: 5000 }).catch(() => {});
  await settled(page);
  return page.evaluate(() => { cancelAnimationFrame(window.__raf); return window.__scales; });
}

// Count direction reversals in the zoom: a move that overshoots and comes back reverses, one move does not.
function reversals(scales) {
  const moves = scales.filter((v, i) => i === 0 || Math.abs(v - scales[i - 1]) > scales[0] * 0.002);
  let flips = 0;
  for (let i = 2; i < moves.length; i += 1) if (Math.sign(moves[i] - moves[i - 1]) * Math.sign(moves[i - 1] - moves[i - 2]) < 0) flips += 1;
  return flips;
}

test("Start the walk from far away is one camera move that ends with you and the route on screen", async ({ page }) => {
  await openWalk(page);
  const scales = await sampleMove(page, () => page.locator("[data-walk-start]").first().click());
  expect(Math.abs(scales[scales.length - 1] - scales[0]) / scales[0], "the camera moved").toBeGreaterThan(0.05);
  expect(reversals(scales), "the zoom never reverses").toBe(0);
  const onScreen = await page.evaluate(() => {
    const p = worldToScreen(state.userLocation.point);
    return p.x >= 0 && p.x <= window.innerWidth && p.y >= 0 && p.y <= window.innerHeight;
  });
  expect(onScreen, "you are in the final frame").toBe(true);
});

test("a stage tap frames the first stop the same as Start the walk", async ({ page }) => {
  await openWalk(page);
  await page.locator("[data-walk-start]").first().click();
  await settled(page);
  const viaStart = await page.evaluate(() => state.viewport.scale);
  await page.locator("[data-walk-segment]").nth(2).click();
  await settled(page);
  await page.locator("[data-walk-segment]").nth(0).click();
  await settled(page);
  const viaTap = await page.evaluate(() => state.viewport.scale);
  expect(Math.abs(viaStart - viaTap) / viaTap).toBeLessThan(0.05);
});
