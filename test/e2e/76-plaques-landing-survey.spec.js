// @ts-check
// /nearby/plaques with no real location opens as a survey of every plaque round Epping Forest:
// the camera frames them all, there is no radius ring or radius pill, and the list is the
// nearest-first "all" list. Sharing a real location brings the ordinary radius view back.
const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, settleMapIconsAndDraw, waitForUiToSettle } = require("./helpers");

const FOREST_LOCATION = { latitude: 51.665, longitude: 0.045, accuracy: 10 };

async function openPlaquesLanding(page, path = "/nearby/plaques/") {
  await skipOnboarding(page);
  await mockCowApi(page);
  await gotoAndWaitForMap(page, path);
  await waitForUiToSettle(page);
}

// Every plaque on the map, as a screen point, plus the part of the canvas the inspector leaves free.
function plaquePinsOnScreen(page) {
  return page.evaluate(() => {
    const rect = visibleCanvasRect();
    const pins = allEntriesForFilterKey("plaques").map((entry) => worldToScreen(projectLonLat(entry.item.longitude, entry.item.latitude)));
    return { rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height }, pins };
  });
}

test.describe("Plaques landing without a real location", () => {
  test("shows every plaque on the map and no radius pill", async ({ page }) => {
    await openPlaquesLanding(page);
    await expect(page.locator("#inspectorTitle")).toHaveText("Nearby Plaques");
    expect(await page.evaluate(() => state.userLocation && state.userLocation.isDefault)).toBe(true);
    await expect(page.locator('[data-action="toggle-radius"]')).toHaveCount(0);

    // The reveal eases the camera in, so wait for every pin to be framed rather than sampling mid-move.
    await expect.poll(async () => {
      const { rect, pins } = await plaquePinsOnScreen(page);
      expect(pins.length).toBeGreaterThan(10);
      return pins.filter((p) => p.x < rect.x || p.x > rect.x + rect.width || p.y < rect.y || p.y > rect.y + rect.height).length;
    }).toBe(0);
  });

  test("lists plaques from beyond the 30 minute walk, nearest first", async ({ page }) => {
    await openPlaquesLanding(page);
    const farthest = await page.evaluate(() => {
      const radiusMetres = walkingDistanceToMetres(LANDING_PAGE_WALKING_DISTANCE_MINUTES);
      return overviewItemsForActiveFilter().filter((entry) => entry.metres > radiusMetres).length;
    });
    expect(farthest).toBeGreaterThan(0);
    await expect(page.locator("#inspectorType")).toHaveText("Nearest Plaques around High Beach");
  });

  test("other category landings still open at the 30 minute radius, inside the walking ring", async ({ page }) => {
    await openPlaquesLanding(page, "/nearby/pubs/");
    expect(await page.evaluate(() => state.walkingDistanceMinutes)).toBe(30);
    // Every pin of the ring's own fit lies inside it, so the camera frames the ring, not the whole forest.
    const pubsOutsideView = await page.evaluate(() => {
      const rect = visibleCanvasRect();
      return allEntriesForFilterKey("pubs").map((e) => worldToScreen(projectLonLat(e.item.longitude, e.item.latitude)))
        .filter((p) => p.x < rect.x || p.x > rect.x + rect.width || p.y < rect.y || p.y > rect.y + rect.height).length;
    });
    expect(pubsOutsideView).toBeGreaterThan(0);
  });

  test("snapshot: nearby plaques landing, zoomed out over every plaque", async ({ page }) => {
    await openPlaquesLanding(page);
    await expect(page.locator('[data-action="toggle-radius"]')).toHaveCount(0);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("nearby-plaques-landing-survey.png", { fullPage: false });
  });
});

test.describe("Plaques landing with a real location", () => {
  test.use({ geolocation: FOREST_LOCATION, permissions: ["geolocation"] });

  test("brings back the radius pill and ring", async ({ page }) => {
    await openPlaquesLanding(page);
    await page.waitForFunction(() => state.userLocation && !state.userLocation.isDefault);
    await expect(page.locator('[data-action="toggle-radius"]')).toBeVisible();
    expect(await page.evaluate(() => state.walkingDistanceMinutes)).toBe(30);
  });

  test("snapshot: nearby plaques landing, with a real location and the radius", async ({ page }) => {
    await openPlaquesLanding(page);
    await page.waitForFunction(() => state.userLocation && !state.userLocation.isDefault);
    await expect(page.locator('[data-action="toggle-radius"]')).toBeVisible();
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("nearby-plaques-landing-radius.png", { fullPage: false });
  });
});
