/**
 * The installed app always launches on /nearby (manifest start_url). A reader who closed it on a place
 * comes back to that place; one who had gone back to Nearby comes back to Nearby.
 */

const { test, expect } = require("@playwright/test");
const path = require("node:path");
const { generate: generateBusinessPages } = require("../../scripts/generate-business-pages.js");
const { skipOnboarding, mockCowApi, denyGeolocationUnlessGranted } = require("./helpers");

// The /find/<slug>/ pages are gitignored build output (see 30-find-pages), so generate them, and keep
// one worker so none is read while another rewrites it.
test.describe.configure({ mode: "default" });
test.beforeAll(() => generateBusinessPages(path.join(__dirname, "..", "..")));

const PLACE_NAME = "The Foresters Arms";
const FIND_PATH = /^\/find\/the-foresters-arms\/?$/;

async function waitForBootToFinish(page) {
  await page.waitForFunction(
    () => typeof routerBooting !== "undefined" && routerBooting === false && state.dataLoaded === true
  );
}

async function expectPlaceShown(page, name = PLACE_NAME) {
  await expect(page.locator("#inspectorTitle")).toHaveText(name);
  await expect(page.locator("#inspectorBody > .place-detail")).toBeVisible();
}

async function expectNearbyShown(page) {
  await expect(page.locator("#inspectorTitle")).toHaveText("Nearby");
  await expect(page.locator("#inspectorBody > .place-detail")).toHaveCount(0);
}

test.beforeEach(async ({ page }) => {
  await skipOnboarding(page);
  await mockCowApi(page);
  await denyGeolocationUnlessGranted(page);
});

test("relaunching the app on /nearby reopens the place that was open", async ({ page }) => {
  await page.goto("/find/the-foresters-arms/");
  await waitForBootToFinish(page);
  await expectPlaceShown(page);

  // A fresh navigation to the start URL, as the installed app's next launch makes (not a reload).
  await page.goto("/nearby");
  await waitForBootToFinish(page);
  await expectPlaceShown(page);
  expect(new URL(page.url()).pathname).toMatch(FIND_PATH);
});

test("a first launch on /nearby with nothing remembered shows Nearby", async ({ page }) => {
  await page.goto("/nearby");
  await waitForBootToFinish(page);
  await expectNearbyShown(page);
  expect(new URL(page.url()).pathname).toBe("/nearby");
});

test("relaunching after going back to Nearby shows Nearby, not the earlier place", async ({ page }) => {
  await page.goto("/find/the-foresters-arms/");
  await waitForBootToFinish(page);
  await expectPlaceShown(page);
  await page.locator("#nearbyToggle").click();
  await expectNearbyShown(page);

  await page.goto("/nearby");
  await waitForBootToFinish(page);
  await expectNearbyShown(page);
  expect(new URL(page.url()).pathname).toBe("/nearby");
});

test("relaunching after leaving a place with the inspector back arrow shows Nearby", async ({ page }) => {
  await page.goto("/find/the-foresters-arms/");
  await waitForBootToFinish(page);
  await expectPlaceShown(page);
  await page.locator("#inspectorBack").click();
  await expectNearbyShown(page);

  await page.goto("/nearby");
  await waitForBootToFinish(page);
  await expectNearbyShown(page);
});

test("a place picked in the app is reopened on the next launch", async ({ page }) => {
  await page.goto("/nearby");
  await waitForBootToFinish(page);
  await page.evaluate(() => navigateInApp("/find/the-foresters-arms/"));
  await expectPlaceShown(page);

  await page.goto("/nearby");
  await waitForBootToFinish(page);
  await expectPlaceShown(page);
  expect(new URL(page.url()).pathname).toMatch(FIND_PATH);
});

test("a place with no page of its own (#place=<key>) is reopened on the next launch", async ({ page }) => {
  await page.goto("/nearby");
  await waitForBootToFinish(page);
  const target = await page.evaluate(() => {
    const place = state.landmarks.find((p) => p.name && !p.findSlug && p.point
      && findPlaceByHashKey(placeHashKey(p)) === p);
    return place ? { name: place.name, key: placeHashKey(place) } : null;
  });
  expect(target).not.toBeNull();
  await page.evaluate((key) => navigateInApp(`/nearby#place=${encodeURIComponent(key)}`), target.key);
  await expectPlaceShown(page, target.name);

  await page.goto("/nearby");
  await waitForBootToFinish(page);
  await expectPlaceShown(page, target.name);
  expect(new URL(page.url()).pathname).toBe("/nearby");
  expect(new URL(page.url()).hash).toContain("place=");
});

test("a remembered place the data no longer knows falls back to Nearby, and stays forgotten", async ({ page }) => {
  await page.goto("/nearby");
  await waitForBootToFinish(page);
  await page.evaluate(() => localStorage.setItem("ff-last-place-v1", "no-such-place-anywhere"));

  await page.goto("/nearby");
  await waitForBootToFinish(page);
  await expectNearbyShown(page);
  expect(new URL(page.url()).pathname).toBe("/nearby");
  expect(new URL(page.url()).hash).toBe("");

  await page.goto("/nearby");
  await waitForBootToFinish(page);
  await expectNearbyShown(page);
});

test("a launch that names something else is not replaced by the remembered place", async ({ page }) => {
  await page.goto("/find/the-foresters-arms/");
  await waitForBootToFinish(page);
  await expectPlaceShown(page);

  await page.goto("/nearby/filter");
  await waitForBootToFinish(page);
  expect(new URL(page.url()).pathname).toBe("/nearby/filter");
  await expect(page.locator("#inspectorBody > .place-detail")).toHaveCount(0);
});
