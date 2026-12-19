/**
 * The installed app always launches on /nearby (manifest start_url). A reader who closed it on a place
 * comes back to that place; one who had gone back to Nearby comes back to Nearby.
 */

const { test, expect } = require("@playwright/test");
const { useSourcePlaces, skipOnboarding, mockCowApi, denyGeolocationUnlessGranted, settleMapIconsAndDraw, waitForUiToSettle } = require("./helpers");

// These specs serve their own fixtures for the place source files, so the loader reads those, not the boot file.
test.beforeEach(async ({ page }) => { await useSourcePlaces(page); });

// The /find/<slug>/ pages are gitignored build output, written once by global-setup.js.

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
  await expect(page.locator("#inspectorTitle")).toHaveText("Epping Forest Finds");
  await expect(page.locator("#inspectorBody > .place-detail")).toHaveCount(0);
}

async function prepare(page) {
  await skipOnboarding(page);
  await mockCowApi(page);
  await denyGeolocationUnlessGranted(page);
}

// A fix the test releases (releaseFix) or fails (failFix) itself, so what the reader does while boot is
// still waiting on the location is certain to come first. Install it on the page that makes the launch.
async function holdLocationFix(page) {
  await page.addInitScript(() => {
    const real = navigator.geolocation.getCurrentPosition.bind(navigator.geolocation);
    navigator.geolocation.getCurrentPosition = (ok, err, opts) => {
      window.releaseFix = () => real(ok, err, opts);
      window.failFix = () => err({ code: 2, message: "unavailable" });
    };
  });
}

test.describe("after first-run setup", () => {
  test.beforeEach(async ({ page }) => {
    await prepare(page);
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

  test("a tab left on Nearby does not make the app forget a place opened in another tab", async ({ page, context }) => {
    await page.goto("/nearby");
    await waitForBootToFinish(page);
    await expectNearbyShown(page);

    // A second tab of the same app opens a place.
    const other = await context.newPage();
    await other.goto("/nearby");
    await waitForBootToFinish(other);
    await other.evaluate(() => navigateInApp("/find/the-foresters-arms/"));
    await expectPlaceShown(other);

    // The first tab, still on Nearby, re-renders it (a filter pick settles in place).
    await page.evaluate(() => { selectOverview(false); syncHashFromSelection(); });
    await page.locator("#nearbyToggle").click();
    await expectNearbyShown(page);
    await other.close();

    // That tab never moved to Nearby by navigating away from a place, so the next launch still reopens the place.
    const relaunch = await context.newPage();
    await relaunch.goto("/nearby");
    await waitForBootToFinish(relaunch);
    await expectPlaceShown(relaunch);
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
});

test.describe("a first visit that arrived on a shared place link", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test("opening the app on /nearby still offers first-run setup instead of reopening that place", async ({ page }) => {
    await mockCowApi(page);
    await page.addInitScript(() => {
      const originalQuery = navigator.permissions?.query?.bind(navigator.permissions);
      if (!originalQuery) return;
      navigator.permissions.query = (descriptor) => descriptor && descriptor.name === "geolocation"
        ? Promise.resolve({ state: "prompt", onchange: null })
        : originalQuery(descriptor);
    });
    await page.goto("/find/the-foresters-arms/");
    await waitForBootToFinish(page);
    await expectPlaceShown(page);

    await page.goto("/nearby");
    await waitForBootToFinish(page);
    await expect(page.locator("#consentBanner")).toBeVisible();
    await expectNearbyShown(page);
    expect(new URL(page.url()).pathname).toBe("/nearby");
  });
});

test.describe("a remembered place and a slow or failed data source", () => {
  test.use({ serviceWorkers: "block" });

  test("a place whose data file failed to load is still remembered, and reopens once the file is back", async ({ page }) => {
    await prepare(page);
    await page.goto("/find/the-foresters-arms/");
    await waitForBootToFinish(page);
    await expectPlaceShown(page);

    // The file that names the place fails on the next launch, so the place cannot be found this time.
    await page.route("**/data/local-landmarks-*.geojson", (route) => route.fulfill({ status: 503, body: "unavailable" }));
    await page.goto("/nearby");
    await waitForBootToFinish(page);
    await expectNearbyShown(page);
    expect(new URL(page.url()).pathname).toBe("/nearby");
    await expect(page.locator("#placeDataNote")).toBeVisible();
    await expect(page.locator("#placeDataNote")).toContainText("Couldn't load all place data. Showing Nearby.");

    await page.unroute("**/data/local-landmarks-*.geojson");
    await page.goto("/nearby");
    await waitForBootToFinish(page);
    await expectPlaceShown(page);
    expect(new URL(page.url()).pathname).toMatch(FIND_PATH);
  });

  test("snapshot: nearby with the place data note", async ({ page }) => {
    await prepare(page);
    await page.goto("/find/the-foresters-arms/");
    await waitForBootToFinish(page);
    await expectPlaceShown(page);

    await page.route("**/data/local-landmarks-*.geojson", (route) => route.fulfill({ status: 503, body: "unavailable" }));
    await page.goto("/nearby");
    await waitForBootToFinish(page);
    await expectNearbyShown(page);
    await expect(page.locator("#placeDataNote")).toBeVisible();
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("nearby-place-data-note.png", { fullPage: false });
  });
});

// A real relaunch never has an earlier app instance still running. A document left open keeps
// re-rendering and, once its own deferred Nearby render lands, writes (or clears) the remembered
// place, which can overwrite what the launch under test stored. So the previous app document is
// unloaded before the next launch starts, and the launch is closed before the relaunch.
// Every test here that opens a second tab (`launch`) beside `page` calls this first.
async function endPreviousLaunch(page) {
  await page.goto("about:blank");
}

test.describe("what the reader does while the app is still starting", () => {
  test.use({
    permissions: ["geolocation"],
    geolocation: { latitude: 51.6592, longitude: 0.0626 },
  });

  test("tapping Nearby before the fix arrives is not undone when the fix lands (a relaunch on /nearby)", async ({ page, context }) => {
    await prepare(page);
    await page.goto("/find/the-foresters-arms/");
    await waitForBootToFinish(page);
    await expectPlaceShown(page);

    await endPreviousLaunch(page);
    const launch = await context.newPage();
    await prepare(launch);
    await holdLocationFix(launch);
    await launch.goto("/nearby");
    await launch.waitForFunction(() => state.dataLoaded === true && typeof releaseFix === "function");
    await expectPlaceShown(launch);

    await launch.locator("#nearbyToggle").click();
    await expectNearbyShown(launch);

    await launch.evaluate(() => releaseFix());
    await waitForBootToFinish(launch);
    await launch.waitForFunction(() => state.userLocation && !state.userLocation.isDefault);
    await expectNearbyShown(launch);
    expect(new URL(launch.url()).pathname).toBe("/nearby");
    expect(new URL(launch.url()).hash).toBe("");

    // And it is forgotten: the next launch is Nearby too.
    await launch.close();
    await page.goto("/nearby");
    await waitForBootToFinish(page);
    await expectNearbyShown(page);
  });

  test("opening Settings while starting up on /nearby leaves the address bar on Settings once the fix lands", async ({ page }) => {
    await prepare(page);
    await holdLocationFix(page);
    await page.goto("/nearby");
    await page.waitForFunction(() => state.dataLoaded === true && typeof releaseFix === "function");
    await page.locator("#settingsToggle").click();
    await expect(page.locator("#inspectorTitle")).toHaveText("Settings");

    await page.evaluate(() => releaseFix());
    await waitForBootToFinish(page);
    await expect(page.locator("#inspectorTitle")).toHaveText("Settings");
    expect(new URL(page.url()).pathname).toBe("/settings");
  });

  test("a different place opened while starting up is the one reopened on the next launch", async ({ page, context }) => {
    await prepare(page);
    await page.goto("/nearby");
    await waitForBootToFinish(page);
    const other = await page.evaluate(() => {
      const place = state.landmarks.find((p) => p.name && p.findSlug && p.findSlug !== "the-foresters-arms" && p.point
        && findPlaceByFindSlug(p.findSlug) === p);
      return place ? { name: place.name, slug: place.findSlug } : null;
    });
    expect(other).not.toBeNull();

    await endPreviousLaunch(page);
    const launch = await context.newPage();
    await prepare(launch);
    await holdLocationFix(launch);
    await launch.goto("/find/the-foresters-arms/");
    await launch.waitForFunction(() => state.dataLoaded === true && typeof failFix === "function");
    await expectPlaceShown(launch);

    // What a tap on that place's pin does (handleMapClick), while the location is still being waited on.
    await launch.evaluate((slug) => {
      const item = findPlaceByFindSlug(slug);
      state.selected = { type: "landmark", item };
      syncHashFromSelection();
      showLandmarkDetails(item, distanceFromUser(item));
    }, other.slug);
    await expectPlaceShown(launch, other.name);
    await launch.evaluate(() => failFix());
    await waitForBootToFinish(launch);
    await expectPlaceShown(launch, other.name);
    expect(new URL(launch.url()).pathname).toBe(`/find/${other.slug}/`);

    await launch.close();
    await page.goto("/nearby");
    await waitForBootToFinish(page);
    await expectPlaceShown(page, other.name);
  });

  test("a tree or cow picked while starting up leaves a #place= launch addressed as that screen", async ({ page, context }) => {
    await prepare(page);
    await page.goto("/find/the-foresters-arms/");
    await waitForBootToFinish(page);
    const hashKey = await page.evaluate(() => placeHashKey(findPlaceByFindSlug("the-foresters-arms")));

    await endPreviousLaunch(page);
    const launch = await context.newPage();
    await prepare(launch);
    await holdLocationFix(launch);
    await launch.goto(`/nearby#place=${hashKey}`);
    await launch.waitForFunction(() => state.dataLoaded === true && typeof failFix === "function");
    await expectPlaceShown(launch);
    await launch.waitForFunction(() => state.cows.length > 0);

    await launch.evaluate(() => {
      const item = state.cows[0];
      state.selected = { type: "cow", item };
      syncHashFromSelection();
      showCowDetails(item, distanceFromUser(item));
    });
    await launch.evaluate(() => failFix());
    await waitForBootToFinish(launch);
    await expect(launch.locator("#inspectorTitle")).not.toHaveText(PLACE_NAME);
    await expect(launch.locator("#inspectorTitle")).not.toHaveText("Epping Forest");
    expect(new URL(launch.url()).hash).not.toContain("place=");
    expect(new URL(launch.url()).hash).toContain("cow=");
  });
  // A pick made while boot still waits on the location must survive the fix that then arrives.
  async function launchOnPlaceAndHoldFix(page, context) {
    await prepare(page);
    await page.goto("/find/the-foresters-arms/");
    await waitForBootToFinish(page);
    const hashKey = await page.evaluate(() => placeHashKey(findPlaceByFindSlug("the-foresters-arms")));
    const other = await page.evaluate(() => {
      const place = state.landmarks.find((p) => p.name && p.name !== "The Foresters Arms" && p.point
        && !p.findSlug && findPlaceByHashKey(placeHashKey(p)) === p);
      return place ? { name: place.name, key: placeHashKey(place) } : null;
    });
    expect(other).not.toBeNull();
    await endPreviousLaunch(page);
    const launch = await context.newPage();
    await prepare(launch);
    await holdLocationFix(launch);
    await launch.goto(`/nearby#place=${encodeURIComponent(hashKey)}`);
    await launch.waitForFunction(() => state.dataLoaded === true && typeof releaseFix === "function");
    await expectPlaceShown(launch);
    return { launch, other };
  }

  test("a place tapped while starting up stays open when the first GPS fix arrives", async ({ page, context }) => {
    const { launch, other } = await launchOnPlaceAndHoldFix(page, context);
    await launch.evaluate((key) => {
      const item = findPlaceByHashKey(key);
      state.selected = { type: "landmark", item };
      syncHashFromSelection();
      showLandmarkDetails(item, distanceFromUser(item));
    }, other.key);
    await expectPlaceShown(launch, other.name);
    await launch.evaluate(() => releaseFix());
    await waitForBootToFinish(launch);
    await launch.waitForFunction(() => state.userLocation && !state.userLocation.isDefault);
    await expectPlaceShown(launch, other.name);
    await expect(launch.locator("#inspectorTitle")).toHaveText(other.name);
    expect(decodeURIComponent(new URL(launch.url()).hash)).toContain(`place=${other.key}`);
    expect(await launch.evaluate(() => localStorage.getItem("ff-last-place-v1"))).toBe(other.key);
  });

  test("a cow tapped while starting up stays open when the first GPS fix arrives", async ({ page, context }) => {
    const { launch } = await launchOnPlaceAndHoldFix(page, context);
    const launchKey = await launch.evaluate(() => localStorage.getItem("ff-last-place-v1"));
    expect(launchKey).toBeTruthy();
    await launch.waitForFunction(() => state.cows.length > 0);
    await launch.evaluate(() => {
      const item = state.cows[0];
      state.selected = { type: "cow", item };
      syncHashFromSelection();
      showCowDetails(item, distanceFromUser(item));
    });
    await expect(launch.locator("#inspectorTitle")).not.toHaveText(PLACE_NAME);
    await launch.evaluate(() => releaseFix());
    await waitForBootToFinish(launch);
    await launch.waitForFunction(() => state.userLocation && !state.userLocation.isDefault);
    await expect(launch.locator("#inspectorTitle")).not.toHaveText("Epping Forest");
    await expect(launch.locator("#inspectorTitle")).not.toHaveText(PLACE_NAME);
    expect(await launch.evaluate(() => state.selected?.type)).toBe("cow");
    expect(new URL(launch.url()).hash).toContain("cow=");
    expect(await launch.evaluate(() => localStorage.getItem("ff-last-place-v1"))).toBe(launchKey);
  });

  test("a place link with a raw, unencoded #place= key still opens its place when the fix arrives", async ({ page, context }) => {
    await prepare(page);
    await page.goto("/nearby");
    await waitForBootToFinish(page);
    const target = await page.evaluate(() => {
      const place = state.landmarks.find((p) => p.name && !p.findSlug && p.point
        && /[:/]/.test(placeHashKey(p)) && findPlaceByHashKey(placeHashKey(p)) === p);
      return place ? { name: place.name, key: placeHashKey(place) } : null;
    });
    expect(target).not.toBeNull();
    await endPreviousLaunch(page);
    const launch = await context.newPage();
    await prepare(launch);
    await holdLocationFix(launch);
    await launch.goto(`/nearby#place=${target.key}`);
    await launch.waitForFunction(() => state.dataLoaded === true && typeof releaseFix === "function");
    await expectPlaceShown(launch, target.name);
    await launch.evaluate(() => releaseFix());
    await waitForBootToFinish(launch);
    await launch.waitForFunction(() => state.userLocation && !state.userLocation.isDefault);
    await expectPlaceShown(launch, target.name);
    await expect(launch.locator("#inspectorTitle")).toHaveText(target.name);
  });

  test("tapping Nearby before the launch place's data has loaded keeps Nearby when the data arrives", async ({ page, context }) => {
    await prepare(page);
    await page.goto("/find/the-foresters-arms/");
    await waitForBootToFinish(page);
    const hashKey = await page.evaluate(() => placeHashKey(findPlaceByFindSlug("the-foresters-arms")));
    await page.evaluate(() => localStorage.removeItem("ff-last-place-v1"));

    await endPreviousLaunch(page);
    const launch = await context.newPage();
    await prepare(launch);
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    await launch.route("**/data/local-landmarks-*.geojson", async (route) => { await gate; await route.continue(); });
    await launch.goto(`/nearby#place=${encodeURIComponent(hashKey)}`);
    await launch.locator("#nearbyToggle").click();
    release();
    await waitForBootToFinish(launch);
    await expectNearbyShown(launch);
    expect(await launch.evaluate(() => localStorage.getItem("ff-last-place-v1"))).not.toBe(hashKey);
  });
});
