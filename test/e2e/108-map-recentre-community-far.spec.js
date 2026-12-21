/**
 * One Recentre wherever the map can be dragged away: Community far from the forest has no free pan, so the shared
 * "back" pill (#walkBackButton, the corner the walk and town pills use) offers the way home once the map is moved,
 * and goes when it is taken (spec/spec-data-rendering.md, "Recentre button").
 */
const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle } = require("./helpers");

test.use({ geolocation: { latitude: 51.5074, longitude: -0.1278, accuracy: 10 }, permissions: ["geolocation"] });

const PILL = "#walkBackButton";

async function openCommunityFar(page) {
  await skipOnboarding(page);
  await page.addInitScript(() => localStorage.setItem("ff-features-v1", JSON.stringify({ community: true })));
  await mockCowApi(page);
  await gotoAndWaitForMap(page);
  await page.click("#reportToggle");
  await expect.poll(() => page.evaluate(() => state.selected?.type === "community")).toBe(true);
  await waitForUiToSettle(page);
  // The "too far away" notice sits over the map's top corner: the reader has read it.
  const notice = page.getByRole("button", { name: "OK", exact: true });
  if (await notice.isVisible()) await notice.click();
  await waitForCameraAtRest(page);
}

// The camera has stopped moving: no tween running and the same viewport on several frames running.
const waitForCameraAtRest = (page) => page.waitForFunction(() => {
  const key = () => `${state.viewport.scale}|${state.viewport.tx}|${state.viewport.ty}`;
  const before = key();
  return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(state.viewportAnimationTo == null && key() === before))));
}, null, { timeout: 15000, polling: 100 });

const highBeachOnScreen = (page) => page.evaluate(() => {
  const stand = highBeachStandIn();
  const at = worldToScreen(projectLonLat(stand.longitude, stand.latitude));
  // The part of the map the sheet and the chrome leave free.
  const free = bestVisibleCanvasRect({ assumeInspectorOpen: true });
  return at.x >= free.x && at.y >= free.y && at.x <= free.x + free.width && at.y <= free.y + free.height;
});

// Permission cards (the 3D view ask) that open over the map's corner are not what is under test.
const hideAsks = (page) => page.evaluate(() => {
  for (const id of ["consentBanner", "locationInviteBanner", "compassCalibrationBanner"]) {
    const el = document.getElementById(id);
    if (el) el.hidden = true;
  }
});

async function dragMap(page) {
  await hideAsks(page);
  const box = await page.locator("#mapCanvas").boundingBox();
  const from = { x: box.x + box.width * 0.5, y: box.y + box.height * 0.2 };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  for (let i = 1; i <= 8; i += 1) await page.mouse.move(from.x + i * 12, from.y + i * 6);
  await page.mouse.up();
}

test.describe("Community far from the forest", () => {
  test.beforeEach(async ({ page }) => { await openCommunityFar(page); });

  test("a map dragged away offers Back to High Beach, and the button takes it home", async ({ page }) => {
    await expect(page.locator(PILL)).toBeHidden();
    const home = await page.evaluate(() => ({ tx: state.viewport.tx, ty: state.viewport.ty }));
    expect(await highBeachOnScreen(page), "far away, the forest is off the map to begin with").toBe(false);
    await dragMap(page);
    await expect(page.locator(PILL)).toBeVisible();
    await expect(page.locator(PILL)).toHaveAccessibleName("Back to High Beach");
    const away = await page.evaluate(() => ({ tx: state.viewport.tx, ty: state.viewport.ty }));
    expect(Math.abs(away.tx - home.tx) + Math.abs(away.ty - home.ty)).toBeGreaterThan(20);
    await hideAsks(page);
    await page.locator(PILL).click();
    await expect(page.locator(PILL)).toBeHidden();
    await waitForUiToSettle(page);
    await waitForCameraAtRest(page);
    // Home is the forest: High Beach is on the map again.
    expect(await highBeachOnScreen(page)).toBe(true);
  });

  test("a wheel zoom also offers the way back", async ({ page }) => {
    await hideAsks(page);
    const box = await page.locator("#mapCanvas").boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + 40);
    await page.mouse.wheel(0, -300);
    await expect(page.locator(PILL)).toBeVisible();
  });

  test("snapshot: community far from the forest with the map moved and Back to High Beach", async ({ page }) => {
    await dragMap(page);
    await expect(page.locator(PILL)).toBeVisible();
    await waitForUiToSettle(page);
    await expect(page).toHaveScreenshot("community-far-back-to-high-beach.png");
  });
});
