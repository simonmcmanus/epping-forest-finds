/**
 * The forest Places list (the nine towns under the map on /places/) is ordered nearest town first from the reader's real
 * GPS fix. Rows never show the distance, only the order carries it. With no real fix (location declined or
 * denied) it keeps the file order. spec/spec-data-rendering.md, "Places list snippet" and "Places list order".
 */
const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle, settleMapIconsAndDraw } = require("./helpers");

const FIXED_NOW = new Date("2026-06-01T12:00:00Z");
const CHINGFORD = { latitude: 51.632, longitude: 0.0095, accuracy: 10 };
const EPPING = { latitude: 51.6993, longitude: 0.1111, accuracy: 10 };

async function openPlaces(page, location) {
  await page.addInitScript((value) => {
    localStorage.setItem("ff-location-v1", value);
    localStorage.setItem("ff-cookie-consent", "denied");
  }, location);
  await skipOnboarding(page);
  await mockCowApi(page);
  await page.clock.setFixedTime(FIXED_NOW);
  await gotoAndWaitForMap(page, "/places/");
  await page.waitForFunction(() => loadedTowns());
  await waitForUiToSettle(page);
}

async function expectNoDistances(page) {
  const metas = await page.locator("[data-forest-panel] .town-row .nearest-meta").allTextContents();
  expect(metas.length).toBeGreaterThan(0);
  for (const meta of metas) expect(meta).not.toMatch(/^\s*\d+(\.\d+)?\s*(m|km)\b/);
}

const rowNames = (page) => page.locator("[data-forest-panel] .town-row .nearest-name").allTextContents();

test.describe("Places list nearest first", () => {
  test.describe("near Chingford", () => {
    test.use({ geolocation: CHINGFORD, permissions: ["geolocation"] });

    test("lists Chingford first, then the rest nearest first, with no distance shown", async ({ page }) => {
      await openPlaces(page, "granted");
      await page.waitForFunction(() => state.userLocation && !state.userLocation.isDefault);
      const first = page.locator("[data-forest-panel] .town-row").first();
      await expect(first).toContainText("Chingford");
      await expectNoDistances(page);
      const names = await rowNames(page);
      expect(names).toHaveLength(9);
      expect(names.slice(0, 3)).toEqual(["Chingford", "Woodford", "Buckhurst Hill"]);
      expect(names[8]).toBe("Epping");
    });

    test("keeps the row order steady for small GPS drift and re-sorts after moving to another town", async ({ page }) => {
      await openPlaces(page, "granted");
      await page.waitForFunction(() => state.userLocation && !state.userLocation.isDefault);
      const first = page.locator("[data-forest-panel] .town-row").first();
      await expect(first).toContainText("Chingford");
      const namesBefore = await rowNames(page);

      // About 100 m north: well inside the drift threshold, so nothing visible changes.
      await page.context().setGeolocation({ latitude: CHINGFORD.latitude + 0.0009, longitude: CHINGFORD.longitude, accuracy: 10 });
      await page.waitForFunction(
        (lat) => state.userLocation.latitude > lat + 0.0003,
        CHINGFORD.latitude,
      );
      expect(await rowNames(page)).toEqual(namesBefore);

      // Moving to Epping changes the nearest town, so the list re-sorts.
      await page.context().setGeolocation(EPPING);
      await expect.poll(async () => (await rowNames(page))[0], { timeout: 15_000 }).toBe("Epping");
      await expect(page.locator("[data-forest-panel] .town-row").first()).toContainText("Epping");
    });

    for (const project of ["mobile", "desktop"]) {
      test(`snapshot: places list nearest first (${project})`, async ({ page }, testInfo) => {
        test.skip(testInfo.project.name !== project, `${project} run`);
        await openPlaces(page, "granted");
        await page.waitForFunction(() => state.userLocation && !state.userLocation.isDefault);
        await expect(page.locator("[data-forest-panel] .town-row").first()).toContainText("Chingford");
        await waitForUiToSettle(page);
        await settleMapIconsAndDraw(page);
        await expect(page).toHaveScreenshot(`places-list-nearest-first-${project}.png`);
      });
    }
  });

  test.describe("near Epping", () => {
    test.use({ geolocation: EPPING, permissions: ["geolocation"] });

    test("lists Epping first", async ({ page }) => {
      await openPlaces(page, "granted");
      await page.waitForFunction(() => state.userLocation && !state.userLocation.isDefault);
      await expect(page.locator("[data-forest-panel] .town-row").first()).toContainText("Epping");
      expect((await rowNames(page))[0]).toBe("Epping");
      await expectNoDistances(page);
    });
  });

  test.describe("location declined", () => {
    test("keeps the usual order", async ({ page }) => {
      await openPlaces(page, "declined");
      await expect(page.locator("[data-forest-panel] .town-row").first()).toContainText("Loughton");
      const names = await rowNames(page);
      expect(names.slice(0, 2)).toEqual(["Loughton", "Epping"]);
      await expectNoDistances(page);
    });
  });
});
