/**
 * A trail sign's QR code is /sign/<id>, which redirects to /walks/<id>?from=sign. A beta member gets the walk with a welcome card; anyone else sees
 * exactly what they see today. spec/spec.md "Arriving from a trail sign".
 */

const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle, settleMapIconsAndDraw, settleCamera } = require("./helpers");

const SIGN_URL = "/sign/save-the-forest";
const START = "Lopping Hall";
const card = (page) => page.locator("#signWelcomeBanner");

async function open(page, urlPath, { beta, location = "declined", motion = false } = {}) {
  await skipOnboarding(page);
  await mockCowApi(page);
  await page.addInitScript(({ community, location: choice }) => {
    localStorage.setItem("ff-features-v1", JSON.stringify({ community }));
    if (choice) localStorage.setItem("ff-location-v1", choice);
  }, { community: beta, location });
  // A browser that can be asked for motion access (iPhone Safari), so the 3D offer is due.
  if (motion) {
    await page.addInitScript(() => {
      DeviceOrientationEvent.requestPermission = () => Promise.resolve("granted");
    });
  }
  await page.route("**/api/features**", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ community: beta }) }));
  await gotoAndWaitForMap(page, urlPath);
}

async function openSign(page, options) {
  await open(page, SIGN_URL, options);
  await expect(page.locator("#inspectorBody [data-walk-start]")).toBeVisible();
}

test.describe("arriving from a trail sign", () => {
  test("a beta member sees the walk with a welcome card, and the address drops from=sign", async ({ page }) => {
    await openSign(page, { beta: true });
    await expect(card(page)).toBeVisible();
    await expect(card(page)).toContainText("You're at the start");
    await expect(card(page)).toContainText(`${START}. Follow the line to the first stop.`);
    await expect(page).toHaveURL(/\/walks\/save-the-forest$/);
  });

  test("the close button removes the card and a reload does not bring it back", async ({ page }) => {
    await openSign(page, { beta: true });
    await card(page).getByRole("button", { name: "Close" }).click();
    await expect(card(page)).toHaveCount(0);
    await page.reload();
    await expect(page.locator("#inspectorBody [data-walk-start]")).toBeVisible();
    await expect(card(page)).toHaveCount(0);
  });

  test("starting the walk removes the card", async ({ page }) => {
    await openSign(page, { beta: true });
    await expect(card(page)).toBeVisible();
    await page.locator("#inspectorBody [data-walk-start]").click();
    await expect(card(page)).toHaveCount(0);
  });

  test("leaving the walk removes the card, and coming back does not show it again", async ({ page }) => {
    await openSign(page, { beta: true });
    await expect(card(page)).toBeVisible();
    await page.locator("#nearbyToggle").click();
    await expect(card(page)).toHaveCount(0);
    await page.goBack();
    await expect(page.locator("#inspectorBody [data-walk-start]")).toBeVisible();
    await expect(card(page)).toHaveCount(0);
  });

  test("the card waits while the location question is up", async ({ page }) => {
    await openSign(page, { beta: true, location: null });
    await expect(page.locator("#consentBanner")).toBeVisible();
    await expect(card(page)).not.toBeVisible();
    await page.locator("#consentBannerDecline").click();
    // "Location is off" takes the same slot next.
    await page.locator("#consentBanner").getByRole("button", { name: "OK" }).click();
    await expect(card(page)).toBeVisible();
  });

  test("restarting for an update before the card could show does not lose it", async ({ page }) => {
    // A "New map data" banner already up when the sign's walk opens, on the first load only.
    await page.addInitScript(() => document.addEventListener("DOMContentLoaded", () => {
      if (sessionStorage.getItem("test-banner-shown")) return;
      sessionStorage.setItem("test-banner-shown", "1");
      showUpdateBanner();
    }));
    await openSign(page, { beta: true });
    await expect(card(page)).not.toBeVisible();
    await page.locator("#updateBannerButton").click();
    await expect(card(page)).toBeVisible();
    // Shown now, so it does not come back again.
    await page.reload();
    await expect(page.locator("#inspectorBody [data-walk-start]")).toBeVisible();
    await waitForUiToSettle(page);
    await expect(card(page)).toHaveCount(0);
  });

  test("no 3D view offer on a sign arrival, though the same walk opened normally offers it", async ({ page }) => {
    await openSign(page, { beta: true, motion: true });
    await expect(card(page)).toBeVisible();
    await waitForUiToSettle(page);
    await expect(page.getByRole("button", { name: "Turn on 3D view" })).toHaveCount(0);
    await page.goto("/walks/save-the-forest");
    await expect(page.getByRole("button", { name: "Turn on 3D view" })).toBeVisible();
  });

  test("a walk opened without from=sign has no welcome card", async ({ page }) => {
    await open(page, "/walks/save-the-forest", { beta: true });
    await expect(page.locator("#inspectorBody [data-walk-start]")).toBeVisible();
    await waitForUiToSettle(page);
    await expect(card(page)).toHaveCount(0);
  });

  test("someone outside the beta lands on Nearby with no card, as before", async ({ page }) => {
    await open(page, SIGN_URL, { beta: false });
    await expect(page).toHaveURL(/\/nearby$/);
    await expect(page.locator("#inspectorBody .nearest-list").first()).toBeVisible();
    await waitForUiToSettle(page);
    await expect(card(page)).toHaveCount(0);
    await expect(page.getByText("You're at the start")).toHaveCount(0);
  });

  test("snapshot: a trail sign arrival shows the walk with its welcome card", async ({ page }) => {
    await page.clock.setFixedTime(new Date("2026-06-01T12:00:00Z"));
    await openSign(page, { beta: true });
    await expect(card(page)).toBeVisible();
    await waitForUiToSettle(page);
    await settleCamera(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("walk-sign-arrival-welcome.png");
  });
});

// The iOS App Clip's web view has no sign-in of its own: the server answers it "not a member", and the script the Clip
// injects (after its native check) is what keeps the walk open. native/ios/App/Clip/beta-gate.js.
test.describe("the App Clip's web view", () => {
  test("the sign's walk and welcome card stay open although the page itself has no sign-in", async ({ page }) => {
    await page.addInitScript({ path: require("node:path").join(__dirname, "..", "..", "native", "ios", "App", "Clip", "beta-gate.js") });
    await skipOnboarding(page);
    await mockCowApi(page);
    await page.addInitScript(() => localStorage.setItem("ff-location-v1", "declined"));
    await page.route("**/api/features**", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ community: false }) }));
    await gotoAndWaitForMap(page, SIGN_URL);
    await expect(page.locator("#inspectorBody [data-walk-start]")).toBeVisible();
    await expect(card(page)).toBeVisible();
    await waitForUiToSettle(page);
    await expect(page).toHaveURL(/\/walks\/save-the-forest$/);
  });
});

// A sign's scanner is usually already sharing their location, so the first fix can land while the map is still moving to the
// walk. The fix is held back here and released in the middle of that move, so the timing is the same on every run.
test.describe("a location fix that lands while the map is moving to the walk", () => {
  test.use({
    geolocation: { latitude: 51.6325345, longitude: 0.009471, accuracy: 10 },
    permissions: ["geolocation"],
    contextOptions: { reducedMotion: "no-preference" },
  });

  test("the walk's route is still framed on the map above the sheet", async ({ page }) => {
    await page.addInitScript(() => {
      const real = navigator.geolocation.getCurrentPosition.bind(navigator.geolocation);
      navigator.geolocation.getCurrentPosition = (success, error, options) => real((position) => {
        const release = () => {
          if (typeof state !== "undefined" && state.selected?.type === "walk" && state.viewportAnimationFrame != null) {
            window.__fixReleasedMidMove = true;
            success(position);
          } else requestAnimationFrame(release);
        };
        release();
      }, error, options);
    });
    await open(page, "/walks/lodge-and-connaught-water", { beta: true, location: null });
    await page.waitForFunction(() => window.__fixReleasedMidMove === true);
    await waitForUiToSettle(page);
    await expect.poll(() => page.evaluate(() => {
      const walk = loadedWalkById(state.selected.walkId);
      const canvas = els.canvas.getBoundingClientRect();
      const sheetTop = els.inspector.getBoundingClientRect().top;
      const ratio = window.devicePixelRatio || 1;
      return walk.stops.filter((stop) => {
        const point = worldToScreen(projectLonLat(stop.lon, stop.lat));
        const x = point.x / (els.canvas.width / canvas.width);
        const y = point.y / (els.canvas.height / canvas.height);
        return x >= 0 && x <= canvas.width && y >= 0 && y <= (window.innerWidth < 700 ? sheetTop : canvas.height);
      }).length - walk.stops.length;
    }), { message: "stops off the visible map" }).toBe(0);
  });
});
