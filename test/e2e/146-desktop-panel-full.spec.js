const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle, settleMapIconsAndDraw, dragMapFrom } = require("./helpers");

// Beside the map (a desktop's layout) the panel never shrinks: it is at its full height on every screen, with all of its content
// there to be scrolled to, and nothing to fold it with. Only a phone's sheet folds (138-explore-folded-panel.spec.js).
const panel = (page) => page.locator("#inspector");
const handle = (page) => page.locator("#inspectorDragHandle");

async function full(page) {
  await expect(panel(page)).not.toHaveClass(/\bminimized\b/);
  await expect(page.locator("#inspectorTitle")).toBeInViewport();
  await expect(page.locator("#inspectorBody")).toBeVisible();
  await expect(handle(page)).toBeHidden();
  await expect(page.getByRole("button", { name: /^Show the (list of places|panel)$/ })).toHaveCount(0);
  const tall = await page.evaluate(() => window.innerHeight * 0.75);
  await expect.poll(() => panel(page).evaluate((el) => el.getBoundingClientRect().height)).toBeGreaterThan(tall);
  expect(await page.locator("#inspector .inspector-scroll").evaluate((el) => getComputedStyle(el).overflowY)).not.toBe("hidden");
}
// The list of towns, the first of them in sight.
async function places(page) {
  await full(page);
  await expect(page.locator("#inspectorBody .town-row").first()).toBeInViewport();
}

test.beforeEach(async ({ page }) => { await skipOnboarding(page); });

test("Explore has its panel full from the first paint of a first visit @desktop", async ({ page, isMobile }) => {
  test.skip(isMobile, "a phone's sheet starts folded");
  await page.addInitScript(() => {
    window.__shortest = Infinity;
    const look = () => {
      const sheet = document.getElementById("inspector");
      if (sheet && sheet.getBoundingClientRect().height) window.__shortest = Math.min(window.__shortest, sheet.getBoundingClientRect().height);
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
  await gotoAndWaitForMap(page, "/places/");
  await places(page);
  expect(await page.evaluate(() => window.__shortest)).toBeGreaterThan(await page.evaluate(() => window.innerHeight * 0.75));
});

test("a town, the way back to Explore, Nearby and Explore tapped all have the panel full @desktop", async ({ page, isMobile }) => {
  test.skip(isMobile, "a phone's sheet folds on Explore");
  await gotoAndWaitForMap(page, "/places/");
  await page.locator('[data-forest-town="epping"]').click();
  await expect(page).toHaveURL(/\/places\/epping\/$/);
  await full(page);
  await page.goBack();
  await places(page);
  await page.locator("#nearbyToggle").click();
  await expect(page).toHaveURL(/\/nearby$/);
  await full(page);
  await page.locator("#nearbyToggle").click();
  await full(page);
});

test("a place has the panel full @desktop", async ({ page, isMobile }) => {
  test.skip(isMobile, "a phone's sheet can be folded");
  await gotoAndWaitForMap(page, "/places/loughton/pubs/");
  await full(page);
  await page.locator("#inspectorBody .nearest-item").first().click();
  await expect.poll(() => page.evaluate(() => state.selected?.type)).not.toBeUndefined();
  await full(page);
  await expect(page.locator("#inspectorBody .place-detail")).toBeVisible();
});

test("the panel stays full when the map is dragged, zoomed and tapped @desktop", async ({ page, isMobile }) => {
  test.skip(isMobile, "a phone's sheet");
  await gotoAndWaitForMap(page, "/places/");
  await places(page);
  await dragMapFrom(page, { x: 300, y: 400 }, { x: 420, y: 480 }, { steps: 8 });
  await page.mouse.move(420, 480);
  await page.mouse.wheel(0, -400);
  await page.mouse.click(120, 300);
  await waitForUiToSettle(page);
  await full(page);
});

test("a panel folded at a phone's width is full again on a wider window, and folds as a phone's does when it narrows @desktop", async ({ page, isMobile }) => {
  test.skip(isMobile, "a window is resized on a desktop");
  const wide = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 844 });
  await gotoAndWaitForMap(page, "/places/");
  await expect(panel(page)).toHaveClass(/\bminimized\b/);
  await page.setViewportSize(wide);
  await places(page);
  // Narrow again, the handle is back and it can be pulled down to its line as on any phone.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator("#consentBannerDecline").click({ timeout: 2000 }).catch(() => {});
  await expect(handle(page)).toBeVisible();
  await handle(page).focus();
  for (let i = 0; i < 8; i += 1) await page.keyboard.press("ArrowDown");
  await expect(panel(page)).toHaveClass(/\bminimized\b/);
  await page.setViewportSize(wide);
  await places(page);
});

test("snapshot: Explore with its list beside the map @desktop", async ({ page, isMobile }) => {
  test.skip(isMobile, "a phone has its folded sheet (138-explore-folded-panel.spec.js)");
  await page.clock.setFixedTime(new Date("2026-06-01T12:00:00Z"));
  await mockCowApi(page);
  await gotoAndWaitForMap(page, "/places/");
  await places(page);
  // The settled Explore screen also covers the choosing-map names and server list.
  // Do not capture the thin loading strip before its last background load has finished.
  await page.waitForFunction(() => loadedTowns());
  await expect(page.locator("body")).toHaveClass(/town-choosing/);
  await expect(page.locator("#inspectorBody .town-tab[data-town-tab='places']")).toHaveAttribute("aria-current", "page");
  await expect(page.locator("#loadingOverlay")).toBeHidden();
  await waitForUiToSettle(page);
  await settleMapIconsAndDraw(page);
  await expect(page).toHaveScreenshot("explore-beside-map.png");
});
