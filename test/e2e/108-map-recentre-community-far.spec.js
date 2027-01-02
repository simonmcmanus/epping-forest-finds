/**
 * One Recentre wherever the map can be dragged away: Community far from the forest has no free pan, so the shared
 * "back" pill (#walkBackButton, the corner the walk and town pills use) offers the way home once the map is moved,
 * and goes when it is taken (spec/spec-data-rendering.md, "Recentre button").
 */
const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle, dragMapFrom } = require("./helpers");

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
  await dragMapFrom(page, { x: from.x, y: from.y }, { x: from.x + 8 * 12, y: from.y + 8 * 6 }, { steps: 8 });
  await page.mouse.move(from.x + 8 * 12, from.y + 8 * 6);
}

// A wheel at a point the map canvas itself is under (no card or notice over it), then the pill must be there.
async function wheelOverMap(page) {
  await hideAsks(page);
  const box = await page.locator("#mapCanvas").boundingBox();
  const at = { x: box.x + box.width / 2, y: box.y + box.height * 0.2 };
  expect(await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.id, at), "the map canvas is under the wheel").toBe("mapCanvas");
  await page.mouse.move(at.x, at.y);
  await page.mouse.wheel(0, -300);
}

test.describe("Community far from the forest", () => {
  test.beforeEach(async ({ page }) => { await openCommunityFar(page); });

  test("a map dragged away offers Back to High Beach, and the button takes it home", async ({ page }) => {
    await expect(page.locator(PILL)).toBeHidden();
    const home = await page.evaluate(() => ({ tx: state.viewport.tx, ty: state.viewport.ty }));
    expect(await highBeachOnScreen(page), "far away, Community opens over the forest").toBe(true);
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

  test("a wheel zoom also offers the way back", { tag: "@desktop" }, async ({ page }) => {
    await wheelOverMap(page);
    await expect(page.locator(PILL)).toBeVisible();
  });

  test("snapshot: community far from the forest with the map moved and Back to High Beach", async ({ page }) => {
    await dragMap(page);
    await expect(page.locator(PILL)).toBeVisible();
    await waitForUiToSettle(page);
    await expect(page).toHaveScreenshot("community-far-back-to-high-beach.png");
  });
});

// The same pill on the walk and the town: each moved by a real drag. A selected place has no state of its own to snapshot:
// the stand-in location counts as a fix, so its map free-pans and the round Recentre control applies, never this pill.
async function openState(page, name) {
  await skipOnboarding(page);
  await mockCowApi(page);
  await page.addInitScript(() => localStorage.setItem("ff-features-v1", JSON.stringify({ community: true })));
  await page.route("**/api/features**", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ community: true }) }));
  await gotoAndWaitForMap(page, name === "walk" ? "/walks/golden-hill-trail" : "/places/loughton/");
  await page.waitForFunction(() => loadedWalks() && loadedTowns());
  await waitForUiToSettle(page);
  await waitForCameraAtRest(page);
}

const STATES = [
  { name: "walk", back: "Back to the walk" },
  { name: "town", back: "Back to Loughton" },
];

test.describe("Back pill on a walk and a town", () => {
  test.use({ geolocation: undefined, permissions: [] });
  for (const { name, back } of STATES) {
    test(`snapshot: ${name} with the map moved and ${back}`, async ({ page }) => {
      await openState(page, name);
      await expect(page.locator(PILL)).toBeHidden();
      await dragMap(page);
      await expect(page.locator(PILL)).toBeVisible();
      await expect(page.locator(PILL)).toHaveAccessibleName(back);
      await waitForUiToSettle(page);
      if (name === "town") {
        // The town's canvas wash returns after the drag, independently of UI animations.
        await page.waitForFunction(() => townEdgeDimWanted() && _townEdgeFade.to === 1
          && !easedFadeInProgress(_townEdgeFade, performance.now()));
        await page.evaluate(() => draw());
      }
      await expect(page).toHaveScreenshot(`back-pill-${name}.png`);
    });
  }
});

test.describe("The pill needs no further frame", () => {
  test("a wheel that moves the map shows Back to High Beach on the spot", { tag: "@desktop" }, async ({ page }) => {
    await openCommunityFar(page);
    await page.evaluate(() => { window.requestAnimationFrame = () => 0; });
    await wheelOverMap(page);
    await expect(page.locator(PILL)).toBeVisible();
  });
});
