/**
 * Choosing another town re-frames the map and shows that town's pins only, never the previous town's.
 * spec/spec-data-rendering.md, town map pins.
 */
const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle } = require("./helpers");

const FIXED_NOW = new Date("2026-06-01T12:00:00Z");

async function openTown(page, slug) {
  await page.addInitScript(() => {
    localStorage.setItem("ff-location-v1", "granted");
    localStorage.setItem("ff-cookie-consent", "denied");
  });
  await skipOnboarding(page);
  await mockCowApi(page);
  await page.clock.setFixedTime(FIXED_NOW);
  await gotoAndWaitForMap(page, `/places/${slug}/`);
  await page.waitForFunction(() => loadedTowns() && state.dataLoaded);
  await page.waitForFunction(() => state.userLocation && !state.userLocation.isDefault);
  await waitForUiToSettle(page);
}

async function pinsOutsideTown(page, slug) {
  await page.evaluate((s) => chooseTown(s), slug);
  await page.waitForFunction((s) => state.townSlug === s, slug);
  await waitForUiToSettle(page);
  return page.evaluate((s) => {
    const towns = loadedTowns();
    const items = (_lastMarkerBuild || []).flatMap((m) => m.items || []);
    const inTown = (it) => {
      const ll = it.point ? unprojectPoint(it.point) : it;
      const t = townForPoint(towns, Number(ll.longitude), Number(ll.latitude));
      return Boolean(t && t.slug === s);
    };
    return { total: items.length, outside: items.filter((it) => !inTown(it)).length };
  }, slug);
}

test.describe("Town pins follow the town", () => {
  test.use({ geolocation: { latitude: 51.6, longitude: 0.03, accuracy: 10 }, permissions: ["geolocation"] });

  test("choosing Loughton after High Beach shows only Loughton's pins", async ({ page }) => {
    await openTown(page, "high-beach");
    await page.evaluate(() => chooseTown("high-beach"));
    await waitForUiToSettle(page);
    const result = await pinsOutsideTown(page, "loughton");
    expect(result.total).toBeGreaterThan(0);
    expect(result.outside).toBe(0);
  });

  test("choosing High Beach after Loughton shows only High Beach's pins", async ({ page }) => {
    await openTown(page, "loughton");
    const result = await pinsOutsideTown(page, "high-beach");
    expect(result.total).toBeGreaterThan(0);
    expect(result.outside).toBe(0);
  });
});
