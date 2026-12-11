// @ts-check
// Visual snapshots of the two single-question stages of the first-run consent card. The combined
// first-visit stage is covered by "snapshot: onboarding on a first visit" (38-screen-snapshots).
const { test, expect } = require("@playwright/test");
const { mockCowApi, denyGeolocationUnlessGranted, waitForUiToSettle } = require("./helpers");

test.use({ storageState: { cookies: [], origins: [] } });

// Which questions are already answered decides which single stage shows.
async function openConsentStage(page, { locationAllowed, analyticsAnswered }) {
  await page.addInitScript(({ locationAllowed, analyticsAnswered }) => {
    localStorage.removeItem("ff-cookie-consent");
    localStorage.removeItem("ff-track-v1");
    if (analyticsAnswered) localStorage.setItem("ff-track-v1", "0");
    const originalQuery = navigator.permissions?.query?.bind(navigator.permissions);
    if (originalQuery) {
      navigator.permissions.query = (descriptor) => descriptor && descriptor.name === "geolocation"
        ? Promise.resolve({ state: locationAllowed ? "granted" : "prompt", onchange: null })
        : originalQuery(descriptor);
    }
  }, { locationAllowed, analyticsAnswered });
  await mockCowApi(page);
  await denyGeolocationUnlessGranted(page);
  await page.goto("/nearby");
  for (const step of ["trees", "places", "paths", "roads", "environment", "forest"]) {
    await expect(page.locator(`[data-load-step="${step}"]`)).toHaveClass(/\b(done|error)\b/);
  }
}

test("snapshot: consent card location-only stage", async ({ page }) => {
  await openConsentStage(page, { locationAllowed: false, analyticsAnswered: true });
  await expect(page.locator("#consentBannerTitle")).toHaveText("See what's near you");
  await expect(page.locator("#consentBanner")).toBeVisible();
  await waitForUiToSettle(page);
  await expect(page).toHaveScreenshot("consent-card-location-only.png", { fullPage: false });
});

test("snapshot: consent card analytics-only stage", async ({ page }) => {
  await openConsentStage(page, { locationAllowed: true, analyticsAnswered: false });
  await expect(page.locator("#consentBannerTitle")).toHaveText("Help improve the map?");
  await expect(page.locator("#consentBanner")).toBeVisible();
  await waitForUiToSettle(page);
  await expect(page).toHaveScreenshot("consent-card-analytics-only.png", { fullPage: false });
});

// The narrowest supported phone: the card's buttons and labels wrap rather than run off the edge.
test.describe("first-run consent card on the narrowest phone", () => {
  test.use({ viewport: { width: 320, height: 568 } });

  test("snapshot: first-run consent card at 320px with wrapped labels", async ({ page }) => {
    await openConsentStage(page, { locationAllowed: false, analyticsAnswered: false });
    await expect(page.locator("#consentBanner")).toContainText("Allow location & cookies");
    await expect(page.locator("#consentBanner")).toBeVisible();
    await waitForUiToSettle(page);
    await expect(page).toHaveScreenshot("consent-card-first-run-320.png", { fullPage: false });
  });
});

// The floating card also carries two one-button notices. Both are reached by a real tap on the way
// there, with the geolocation answer stubbed so the state is the same every run.
const SNAPSHOT_NOW = "2026-10-22T13:00:00Z";

test("snapshot: consent card Location is off notice after Not now", async ({ page }) => {
  await page.clock.setFixedTime(new Date(SNAPSHOT_NOW));
  await openConsentStage(page, { locationAllowed: false, analyticsAnswered: false });
  await page.locator("#consentBannerDecline").click();
  await expect(page.locator("#consentBannerTitle")).toHaveText("Location is off");
  await expect(page.locator("#consentBanner")).toContainText("We'll set your location as High Beach");
  await expect(page.getByRole("button", { name: "OK" })).toBeVisible();
  await waitForUiToSettle(page);
  await expect(page).toHaveScreenshot("consent-card-location-off-notice.png", { fullPage: false });
});

test("snapshot: consent card Can't find your location notice after a failed request", async ({ page }) => {
  await page.clock.setFixedTime(new Date(SNAPSHOT_NOW));
  await page.addInitScript(() => {
    localStorage.setItem("ff-track-v1", "0");
    localStorage.setItem("ff-location-v1", "declined");
    window.__forestFindsGeolocationStubbed = true;
    navigator.geolocation.getCurrentPosition = (success, error) => {
      setTimeout(() => error({ code: 2, POSITION_UNAVAILABLE: 2, message: "unavailable" }), 0);
    };
    navigator.geolocation.watchPosition = () => 1;
    navigator.geolocation.clearWatch = () => {};
  });
  await mockCowApi(page);
  await page.goto("/nearby/search");
  for (const step of ["trees", "places", "paths", "roads", "environment", "forest"]) {
    await expect(page.locator(`[data-load-step="${step}"]`)).toHaveClass(/\b(done|error)\b/);
  }
  // The invite's Enable location is an explicit request, so its failure is explained in the card.
  await page.evaluate(() => {
    els.consentBanner.hidden = true;
    showLocationInviteBanner("Share your location", { canRequest: true });
  });
  await page.locator("#locationInviteButton").click();
  await expect(page.locator("#consentBannerTitle")).toHaveText("Can't find your location");
  await expect(page.locator("#consentBanner")).toContainText("We couldn't get your location just now");
  await expect(page.getByRole("button", { name: "OK" })).toBeVisible();
  await waitForUiToSettle(page);
  await expect(page).toHaveScreenshot("consent-card-cant-find-location-notice.png", { fullPage: false });
});
