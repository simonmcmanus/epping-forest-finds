// @ts-check
// Every point the app asks for a permission or a consent (spec.md "Permissions and consent"):
// the app asks in its own words before any system dialog and a "not now" is remembered. A first
// visit asks nothing: location is asked at the Nearby tap, and usage data is on until turned off
// in Settings, which the first-visit card only says.
const { test, expect } = require("@playwright/test");
const { installPhoneMotion, skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForFrames, waitForUiToSettle, settleMapIconsAndDraw } = require("./helpers");

// Starts every test from a profile that has answered nothing (playwright.config.js pre-answers
// cookies and usage analytics for every other spec).
test.use({ storageState: { cookies: [], origins: [] } });

// A phone: a touch screen and a motion sensor that reports pitch once motion access is granted (helpers.js). The
// tests at the end of the file switch either off (window.__noMotionData, window.__noTouch) to stand in for a desktop.
test.beforeEach(async ({ page }) => {
  await installPhoneMotion(page);
});

const FOREST_FIX = { coords: { latitude: 51.665, longitude: 0.045, accuracy: 10 }, timestamp: 0 };

// Stands in for the browser at the boundary: what the Permissions API reports for geolocation, and
// how a request is answered. Counts requests, since a request whose permission is "prompt" is a
// system dialog on screen.
async function stubLocation(page, { permission = "prompt", answer = "deny" } = {}) {
  await page.addInitScript(({ permission, answer, fix }) => {
    window.__forestFindsGeolocationStubbed = true;
    window.__locationRequests = 0;
    navigator.geolocation.getCurrentPosition = (success, error) => {
      window.__locationRequests += 1;
      if (answer === "grant") setTimeout(() => success({ ...fix, timestamp: Date.now() }), 0);
      else if (answer === "hold") window.__heldLocation = { success: () => success({ ...fix, timestamp: Date.now() }), error };
      else if (answer === "deny") setTimeout(() => error({ code: 1, PERMISSION_DENIED: 1, message: "User denied Geolocation" }), 0);
    };
    navigator.geolocation.watchPosition = () => 1;
    navigator.geolocation.clearWatch = () => {};
    const query = navigator.permissions.query.bind(navigator.permissions);
    navigator.permissions.query = (descriptor) => (descriptor && descriptor.name === "geolocation"
      ? Promise.resolve({ state: permission })
      : query(descriptor));
  }, { permission, answer, fix: FOREST_FIX });
}

// Answers a request the stub was told to hold ("hold"), at the moment the test chooses.
const answerHeldLocation = (page, kind) => page.evaluate((k) => {
  const held = window.__heldLocation;
  if (k === "grant") held.success();
  else if (k === "timeout") held.error({ code: 3, TIMEOUT: 3, message: "Timeout expired" });
  else held.error({ code: 2, POSITION_UNAVAILABLE: 2, message: "Position unavailable" });
}, kind);

// Fails the test on any uncaught script error the page raises (a thrown handler is invisible to the
// reader until a card sticks or a camera move never happens).
function collectPageErrors(page) {
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  return errors;
}

const locationRequests = (page) => page.evaluate(() => window.__locationRequests);
const stored = (page, key) => page.evaluate((k) => localStorage.getItem(k), key);

// A visitor who has never answered the usage data question.
const freshVisitor = (page) => page.addInitScript(() => {
  localStorage.removeItem("ff-track-v1");
  localStorage.removeItem("ff-cookie-consent");
});

const tapNearby = (page) => page.locator("#nearbyToggle").click();

// Written once, on the first page load only, so a reload sees what the app itself stored since.
async function setStored(page, entries) {
  await page.addInitScript((pairs) => {
    if (sessionStorage.getItem("__seeded:" + Object.keys(pairs).join())) return;
    sessionStorage.setItem("__seeded:" + Object.keys(pairs).join(), "1");
    for (const [key, value] of Object.entries(pairs)) localStorage.setItem(key, value);
  }, entries);
}

// Chromium itself exposes DeviceOrientationEvent.requestPermission, which the app reads as "motion access can be
// asked for" (the iPhone case). Flows about location and analytics alone run as a browser without that ask, so the
// 3D offer does not join them; the iPhone flows stub it back in themselves, after this.
async function withoutMotionPermission(page) {
  await page.addInitScript(() => {
    if (window.DeviceOrientationEvent) delete window.DeviceOrientationEvent.requestPermission;
  });
}

test.describe("a first visit", () => {
  test.beforeEach(async ({ page }) => {
    await withoutMotionPermission(page);
    await mockCowApi(page);
    await freshVisitor(page);
  });

  test("asks nothing: one notice says usage data is on, and OK closes it for good", async ({ page }) => {
    await stubLocation(page);
    await gotoAndWaitForMap(page, "/nearby");
    const card = page.locator("#consentBanner");
    await expect(card).toContainText("Usage data is on");
    await expect(card).toContainText("never sold or used for advertising");
    await expect(card).toContainText("Turn it off in Settings");
    await expect(card.getByRole("link", { name: "Privacy Policy" })).toBeVisible();
    await expect(card.getByRole("button")).toHaveText(["OK"]);
    await expect(page.locator("#locationInviteBanner")).toBeHidden();
    await expect(page.locator("#onboardingOverlay")).toBeHidden();
    await expect(page.locator("#cookieConsentBanner")).toHaveCount(0);
    expect(await locationRequests(page)).toBe(0);

    await card.getByRole("button", { name: "OK" }).click();
    await expect(card).toBeHidden();
    await page.reload();
    await gotoAndWaitForMap(page, "/nearby");
    await expect(card).toBeHidden();
  });

  test("a landing-page arrival gets the same notice and no location ask", async ({ page }) => {
    await stubLocation(page);
    await gotoAndWaitForMap(page, "/nearby?show=pubs");
    const card = page.locator("#consentBanner");
    await expect(card).toContainText("Usage data is on");
    // Led by the same oak logo as every other notice (spec.md "Logo on notices").
    const logo = card.locator("img.consent-banner-logo");
    await expect(logo).toBeVisible();
    expect(await logo.evaluate((img) => img.complete && img.naturalWidth > 0)).toBe(true);
    await expect(page.locator("#locationInviteBanner")).toBeHidden();
    expect(await locationRequests(page)).toBe(0);
  });

  test("the notice floats over the map, outside the Nearby panel, and leaves it visible on a phone", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await stubLocation(page);
    await page.goto("/nearby");
    const card = page.locator("#consentBanner");
    await expect(card).toBeVisible();
    expect(await card.evaluate((el) => Boolean(el.closest("#inspector")))).toBe(false);
    await waitForFrames(page, 3);
    const gap = () => page.evaluate(() => document.querySelector(".inspector").getBoundingClientRect().top
      - document.getElementById("consentBanner").getBoundingClientRect().bottom);
    await expect.poll(gap).toBeGreaterThan(100);
  });

  test("a Nearby tap takes the notice away and offers location in its place", async ({ page }) => {
    await stubLocation(page, { answer: "grant" });
    await gotoAndWaitForMap(page, "/nearby");
    await expect(page.locator("#consentBanner")).toContainText("Usage data is on");
    await tapNearby(page);
    const invite = page.locator("#locationInviteBanner");
    await expect(invite).toContainText("Share your location");
    await expect(page.locator("#consentBanner")).toBeHidden();
    expect(await locationRequests(page)).toBe(0);
    await invite.getByRole("button", { name: "Enable location" }).click();
    await expect.poll(() => page.evaluate(() => Boolean(state.userLocation && !state.userLocation.isDefault))).toBe(true);
    expect(await locationRequests(page)).toBe(1);
    expect(await stored(page, "ff-location-v1")).toBe("granted");
  });

  test("a refused system dialog after the Nearby tap stops the asking", async ({ page }) => {
    await stubLocation(page, { answer: "deny" });
    await gotoAndWaitForMap(page, "/nearby");
    await tapNearby(page);
    await page.locator("#locationInviteButton").click();
    const card = page.locator("#consentBanner");
    await expect(page.locator("#consentBannerTitle")).toHaveText("Location is off");
    await expect(card).toContainText("blocked for this site");
    await card.getByRole("button", { name: "OK" }).click();
    await tapNearby(page);
    await waitForFrames(page, 30);
    await expect(page.locator("#locationInviteBanner")).toBeHidden();
    expect(await locationRequests(page)).toBe(1);
  });

  test("the location-off notice after Not now clears itself after a minute", async ({ page }) => {
    // Fake clock: time still flows, so the first check stays well inside the minute.
    await page.clock.install();
    await stubLocation(page);
    await page.goto("/nearby");
    await expect(page.locator("#consentBanner")).toBeVisible();
    await tapNearby(page);
    await page.locator("#locationInviteDismiss").click();
    const card = page.locator("#consentBanner");
    await expect(card).toContainText("We'll set your location as High Beach");
    await page.clock.runFor(55_000);
    await expect(card).toBeVisible();
    await page.clock.runFor(10_000);
    await expect(card).toBeHidden();
  });

  test("on iPhone, OK on the notice is followed by the 3D offer, unanswered", async ({ page }) => {
    await page.addInitScript(() => {
      if (!window.DeviceOrientationEvent) window.DeviceOrientationEvent = class {};
      window.DeviceOrientationEvent.requestPermission = () => Promise.resolve("granted");
    });
    await stubLocation(page);
    await page.goto("/nearby");
    const card = page.locator("#consentBanner");
    await card.getByRole("button", { name: "OK" }).click();
    await expect(card).toContainText("Turn on the 3D view");
    expect(await stored(page, "ff-motion-v1")).toBeNull();
  });

  test("someone who already declined cookies sees no notice and stays off", async ({ page }) => {
    await stubLocation(page);
    await setStored(page, { "ff-track-v1": "0", "ff-cookie-consent": "denied" });
    await page.addInitScript(() => { window.__keep = true; });
    await gotoAndWaitForMap(page, "/nearby");
    await expect(page.locator("#consentBanner")).toBeHidden();
  });
});

test.describe("a returning visit", () => {
  test.beforeEach(async ({ page }) => {
    await withoutMotionPermission(page);
    await skipOnboarding(page);
    await mockCowApi(page);
    await setStored(page, { "ff-track-v1": "0" });
  });

  test("asks nothing at boot; the Nearby tap offers location in the app's own words", async ({ page }) => {
    await stubLocation(page, { permission: "prompt" });
    await gotoAndWaitForMap(page, "/nearby/search");
    expect(await locationRequests(page)).toBe(0);
    await expect(page.locator("#consentBanner")).toBeHidden();
    await expect(page.locator("#locationInviteBanner")).toBeHidden();
    await tapNearby(page);
    await expect(page.locator("#locationInviteButton")).toHaveText("Enable location");
    expect(await locationRequests(page)).toBe(0);
  });

  test("asks for a position straight away when the permission is already granted", async ({ page }) => {
    await stubLocation(page, { permission: "granted", answer: "grant" });
    await gotoAndWaitForMap(page, "/nearby/search");
    expect(await locationRequests(page)).toBe(1);
    await expect.poll(() => page.evaluate(() => Boolean(state.userLocation && !state.userLocation.isDefault))).toBe(true);
    await expect(page.locator("#locationInviteBanner")).toBeHidden();
  });

  test("asks for a position straight away for someone who turned location on in the app before", async ({ page }) => {
    // Some browsers re-ask every session; that prompt answers a request this person made.
    await stubLocation(page, { permission: "prompt", answer: "grant" });
    await setStored(page, { "ff-location-v1": "granted" });
    await gotoAndWaitForMap(page, "/nearby/search");
    expect(await locationRequests(page)).toBe(1);
  });

  test("a refused system dialog is the answer: no in-app card follows it, and the next visit does not ask", async ({ page }) => {
    await stubLocation(page, { permission: "prompt", answer: "deny" });
    await setStored(page, { "ff-location-v1": "granted" });
    await gotoAndWaitForMap(page, "/nearby/search");
    expect(await locationRequests(page)).toBe(1);
    await expect(page.locator("#locationInviteBanner")).toBeHidden();
    expect(await stored(page, "ff-location-v1")).toBe("declined");

    await page.reload();
    await gotoAndWaitForMap(page, "/nearby/search");
    expect(await locationRequests(page)).toBe(0);
    await expect(page.locator("#locationInviteBanner")).toBeHidden();
  });

  test("'Not now' on the location ask is remembered across visits", async ({ page }) => {
    await stubLocation(page, { permission: "prompt" });
    await gotoAndWaitForMap(page, "/nearby/search");
    await tapNearby(page);
    await page.locator("#locationInviteDismiss").click();
    await expect(page.locator("#consentBannerTitle")).toHaveText("Location is off");
    await page.locator("#consentBannerDecline").click();
    await expect(page.locator("#consentBanner")).toBeHidden();

    await page.reload();
    await gotoAndWaitForMap(page, "/nearby/search");
    await tapNearby(page);
    await waitForFrames(page, 30);
    await expect(page.locator("#consentBanner")).toBeHidden();
    await expect(page.locator("#locationInviteBanner")).toBeHidden();
    expect(await locationRequests(page)).toBe(0);
  });

  test("location blocked in browser settings is explained once at the Nearby tap, with no button that could not work", async ({ page }) => {
    await stubLocation(page, { permission: "denied" });
    await gotoAndWaitForMap(page, "/nearby/search");
    await expect(page.locator("#locationInviteBanner")).toBeHidden();
    await tapNearby(page);
    await expect(page.locator("#locationInviteMessage")).toContainText("blocked for this site");
    await expect(page.locator("#locationInviteButton")).toBeHidden();
    await page.locator("#locationInviteDismiss").click();
    await expect(page.locator("#locationInviteBanner")).toBeHidden();
    await tapNearby(page);
    await waitForFrames(page, 30);
    await expect(page.locator("#locationInviteBanner")).toBeHidden();
    expect(await locationRequests(page)).toBe(0);
  });

  test("opening the feedback form does not ask for location", async ({ page }) => {
    await stubLocation(page, { permission: "prompt" });
    await gotoAndWaitForMap(page, "/feedback");
    await expect(page.locator("#reportForm")).toBeVisible();
    expect(await locationRequests(page)).toBe(0);
  });
});

test.describe("Settings → Privacy", () => {
  test.beforeEach(async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
  });

  test("'Use my location' is the way back after saying not now", async ({ page }) => {
    await stubLocation(page, { permission: "prompt", answer: "grant" });
    await setStored(page, { "ff-location-v1": "declined", "ff-track-v1": "0" });
    await gotoAndWaitForMap(page, "/settings");
    await expect(page.locator("#locationStatus")).toHaveText("off");
    await page.locator("#settingsLocateButton").click();
    await expect(page.locator("#locationStatus")).toHaveText("on");
    await expect(page.locator("#settingsLocateButton")).toBeHidden();
    expect(await stored(page, "ff-location-v1")).toBe("granted");
  });

  test("Settings shows a finding-you state, not Off with a Use my location button, while a request is pending", async ({ page }) => {
    await stubLocation(page, { permission: "prompt", answer: "hang" });
    await gotoAndWaitForMap(page, "/nearby/search");
    await tapNearby(page);
    await page.locator("#locationInviteButton").click();
    await page.locator("#settingsToggle").click();
    await expect(page.locator("#locationStatus")).toHaveText("finding you…");
    await expect(page.locator("#settingsLocateButton")).toBeHidden();
  });

  test("Settings opened during a failing boot request ends with the button back", async ({ page }) => {
    await page.addInitScript(() => {
      window.__forestFindsGeolocationStubbed = true;
      window.__failBoot = null;
      navigator.geolocation.getCurrentPosition = (success, error) => {
        window.__failBoot = () => error({ code: 2, message: "unavailable" });
      };
      navigator.geolocation.watchPosition = () => 1;
      navigator.geolocation.clearWatch = () => {};
      const query = navigator.permissions.query.bind(navigator.permissions);
      navigator.permissions.query = (d) => (d && d.name === "geolocation" ? Promise.resolve({ state: "granted" }) : query(d));
    });
    await page.goto("/settings");
    await expect(page.locator("#locationStatus")).toHaveText("finding you…");
    await expect(page.locator("#settingsLocateButton")).toBeHidden();
    await page.waitForFunction(() => typeof window.__failBoot === "function");
    await page.evaluate(() => window.__failBoot());
    await expect(page.locator("#locationStatus")).toHaveText("off");
    await expect(page.locator("#settingsLocateButton")).toBeVisible();
  });

  test("tapping Use my location in Settings keeps keyboard focus on the page, not the body", async ({ page }) => {
    await stubLocation(page, { permission: "prompt", answer: "hang" });
    await setStored(page, { "ff-location-v1": "declined", "ff-track-v1": "0" });
    await gotoAndWaitForMap(page, "/settings");
    await page.locator("#settingsLocateButton").focus();
    await page.keyboard.press("Enter");
    await expect(page.locator("#locationStatus")).toHaveText("finding you…");
    await expect(page.locator("#settingsLocateButton")).toBeHidden();
    await expect(page.locator("#locationStatusLine")).toBeFocused();
    await expect(page.locator("#locationStatusLine")).toHaveAttribute("aria-live", "polite");
  });

  test("a refused location request from Settings explains the block and takes the button away", async ({ page }) => {
    await stubLocation(page, { permission: "prompt", answer: "deny" });
    await setStored(page, { "ff-location-v1": "declined", "ff-track-v1": "0" });
    await gotoAndWaitForMap(page, "/settings");
    await expect(page.locator("#settingsLocateButton")).toBeVisible();
    await page.locator("#settingsLocateButton").click();
    await expect(page.locator("#locationBlockedNote")).toContainText("blocked for this site");
    await expect(page.locator("#settingsLocateButton")).toBeHidden();
    await expect(page.locator("#locationStatus")).toHaveText("off");
  });

  test("location blocked in browser settings is explained instead of offered", async ({ page }) => {
    await stubLocation(page, { permission: "denied" });
    await setStored(page, { "ff-track-v1": "0" });
    await gotoAndWaitForMap(page, "/settings");
    await expect(page.locator("#locationBlockedNote")).toContainText("blocked for this site");
    await expect(page.locator("#settingsLocateButton")).toBeHidden();
  });

  test("usage data is one switch covering usage data and analytics cookies", async ({ page }) => {
    await stubLocation(page);
    await setStored(page, { "ff-track-v1": "0", "ff-location-v1": "declined" });
    await gotoAndWaitForMap(page, "/settings");
    const toggle = page.getByRole("checkbox", { name: /Usage data/ });
    await expect(toggle).not.toBeChecked();
    await toggle.check();
    expect(await stored(page, "ff-track-v1")).toBe("1");
    expect(await stored(page, "ff-cookie-consent")).toBe("granted");
    await toggle.uncheck();
    expect(await stored(page, "ff-track-v1")).toBe("0");
    expect(await stored(page, "ff-cookie-consent")).toBe("denied");
  });

  test("usage data is on for a new visitor, and Settings says so", async ({ page }) => {
    await stubLocation(page);
    await freshVisitor(page);
    await gotoAndWaitForMap(page, "/settings");
    await expect(page.getByRole("checkbox", { name: /Usage data/ })).toBeChecked();
    await expect(page.locator(".settings-form")).toContainText("Never sold or used for advertising");
  });

  test("snapshot: Settings privacy section with usage data on", async ({ page }) => {
    await stubLocation(page);
    await setStored(page, { "ff-track-v1": "1", "ff-location-v1": "declined" });
    await gotoAndWaitForMap(page, "/settings");
    await page.getByRole("checkbox", { name: /Usage data/ }).scrollIntoViewIfNeeded();
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("settings-privacy-usage-data-on.png");
  });
});

test.describe("compass access on motion-permission browsers", () => {
  test.use({ geolocation: { latitude: 51.665, longitude: 0.045 }, permissions: ["geolocation"] });

  test.beforeEach(async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await setStored(page, { "ff-track-v1": "0" });
    await page.addInitScript(() => {
      if (!window.DeviceOrientationEvent) window.DeviceOrientationEvent = class {};
      window.__compassRequests = 0;
      window.DeviceOrientationEvent.requestPermission = () => {
        window.__compassRequests += 1;
        return Promise.resolve("granted");
      };
    });
  });

  test("a returning visitor with a slow compass is never shown a separate permission card", async ({ page }) => {
    await setStored(page, { "forest-finds-compass-permission-v1": "granted" });
    await gotoAndWaitForMap(page);
    // Past the old 1.2-second sensor probe: no readings do not mean permission was denied.
    await waitForFrames(page, 150);
    await expect(page.locator("#compassCalibrationBanner")).toBeHidden();
    await page.reload();
    await gotoAndWaitForMap(page);
    await waitForFrames(page, 150);
    await expect(page.locator("#compassCalibrationBanner")).toBeHidden();
  });

  test("a late heading confirms access before calibration settles", async ({ page }) => {
    await setStored(page, { "forest-finds-compass-permission-v1": "granted" });
    await gotoAndWaitForMap(page);
    await waitForFrames(page, 150);
    await page.evaluate(() => {
      const event = new Event("deviceorientation");
      Object.assign(event, { alpha: 120, beta: 10, gamma: 0, webkitCompassHeading: 240, webkitCompassAccuracy: 10 });
      window.dispatchEvent(event);
    });
    await expect.poll(() => page.evaluate(() => state.compassPermission)).toBe("granted");
    expect(await stored(page, "forest-finds-compass-permission-v1")).toBe("granted");
    await expect(page.locator("#compassCalibrationBanner")).toBeHidden();
  });

  test("a navigation tap can request compass access when the browser needs it again", async ({ page }) => {
    await gotoAndWaitForMap(page);
    expect(await page.evaluate(() => window.__compassRequests)).toBe(0);
    await page.locator("#inspectorBody .nearest-item").first().click();
    await expect.poll(() => page.evaluate(() => window.__compassRequests)).toBe(1);
    await expect.poll(() => page.evaluate(() => state.compassPermission)).toBe("granted");
    await expect(page.locator("#compassCalibrationBanner")).toBeHidden();
  });

  test("a grant the browser still remembers is not asked for again", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("forest-finds-compass-permission-v1", "granted"));
    await page.addInitScript(() => {
      // The remembered grant delivering headings with no new request.
      setInterval(() => {
        const event = new Event("deviceorientation");
        Object.assign(event, { alpha: 120, beta: 10, gamma: 0, webkitCompassHeading: 240, webkitCompassAccuracy: 10 });
        window.dispatchEvent(event);
      }, 100);
    });
    await gotoAndWaitForMap(page);
    await expect.poll(() => page.evaluate(() => state.compassPermission)).toBe("granted");
    await page.locator("#inspectorBody .nearest-item").first().click();
    await expect.poll(() => page.evaluate(() => Boolean(selectedCompassTarget()))).toBe(true);
    expect(await page.evaluate(() => window.__compassRequests)).toBe(0);
    await expect(page.locator("#compassCalibrationBanner")).toBeHidden();
  });
});

test.describe("3D view for a returning visitor on iPhone", () => {
  test.use({ geolocation: { latitude: 51.665, longitude: 0.045 }, permissions: ["geolocation"] });

  test.beforeEach(async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await setStored(page, { "ff-track-v1": "0", "ff-location-v1": "granted" });
    await page.addInitScript(() => {
      if (!window.DeviceOrientationEvent) window.DeviceOrientationEvent = class {};
      window.__compassRequests = 0;
      window.DeviceOrientationEvent.requestPermission = () => {
        window.__compassRequests += 1;
        return Promise.resolve("granted");
      };
    });
  });

  test("with location already allowed, one tap on the card turns on 3D and only that tap asks for motion", async ({ page }) => {
    await gotoAndWaitForMap(page);
    const card = page.locator("#consentBanner");
    await expect(card).toContainText("Turn on the 3D view");
    expect(await page.evaluate(() => window.__compassRequests)).toBe(0);
    await page.locator("#consentBannerAccept").click();
    await expect(card).toBeHidden();
    expect(await page.evaluate(() => window.__compassRequests)).toBe(1);
  });

  test("with the Settings 3D view switch off, the 3D card is not offered; with it on, it is", async ({ page }) => {
    await setStored(page, { "ff-3d-off-v1": "1" });
    await gotoAndWaitForMap(page);
    await waitForFrames(page, 60);
    await expect(page.locator("#consentBanner")).toBeHidden();
    expect(await page.evaluate(() => window.__compassRequests)).toBe(0);
    await page.evaluate(() => localStorage.removeItem("ff-3d-off-v1"));
    await page.reload();
    await gotoAndWaitForMap(page);
    await expect(page.locator("#consentBanner")).toContainText("Turn on the 3D view");
  });

  test("after motion access is refused, the 3D card is not offered on the next visit", async ({ page }) => {
    await setStored(page, { "forest-finds-compass-permission-v1": "denied" });
    await gotoAndWaitForMap(page);
    await expect(page.locator("#consentBanner")).toBeHidden();
    await page.reload();
    await gotoAndWaitForMap(page);
    await expect(page.locator("#consentBanner")).toBeHidden();
    expect(await page.evaluate(() => window.__compassRequests)).toBe(0);
  });

  test("'Not now' on the 3D card is remembered across visits", async ({ page }) => {
    await gotoAndWaitForMap(page);
    await page.locator("#consentBannerDecline").click();
    await expect(page.locator("#consentBanner")).toBeHidden();
    await page.reload();
    await gotoAndWaitForMap(page);
    await expect(page.locator("#consentBanner")).toBeHidden();
    expect(await page.evaluate(() => window.__compassRequests)).toBe(0);
  });
});

// Counts how many separate times the 3D offer comes up on the shared card, so "exactly once" can be asserted
// rather than just "is showing now". Installed before load; read with window.__motionOfferCount.
async function countMotionOffers(page) {
  await page.addInitScript(() => {
    window.__motionOfferCount = 0;
    let showing = false;
    new MutationObserver(() => {
      const card = document.getElementById("consentBanner");
      const title = document.getElementById("consentBannerTitle");
      const now = Boolean(card && !card.hidden && title && /3D/.test(title.textContent || ""));
      if (now && !showing) window.__motionOfferCount += 1;
      showing = now;
    }).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  });
}

const motionOfferCount = (page) => page.evaluate(() => window.__motionOfferCount);

test.describe("the 3D offer after a blocking card leaves, on iPhone", () => {
  test.beforeEach(async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await countMotionOffers(page);
    await page.addInitScript(() => {
      if (!window.DeviceOrientationEvent) window.DeviceOrientationEvent = class {};
      window.DeviceOrientationEvent.requestPermission = () => Promise.resolve("granted");
    });
  });

  test("a late real fix over the retry invite closes it and the 3D offer appears once", async ({ page }) => {
    await setStored(page, { "ff-track-v1": "0", "ff-location-v1": "granted" });
    // The first request fails (the invite offers a retry); the live watch then delivers the first real fix.
    await page.addInitScript((fix) => {
      window.__forestFindsGeolocationStubbed = true;
      navigator.geolocation.getCurrentPosition = (success, error) => {
        setTimeout(() => error({ code: 2, POSITION_UNAVAILABLE: 2, message: "Position unavailable" }), 0);
      };
      navigator.geolocation.watchPosition = (success) => {
        window.__deliverFix = () => success({ ...fix, timestamp: Date.now() });
        return 1;
      };
      navigator.geolocation.clearWatch = () => {};
      const query = navigator.permissions.query.bind(navigator.permissions);
      navigator.permissions.query = (d) => (d && d.name === "geolocation" ? Promise.resolve({ state: "granted" }) : query(d));
    }, FOREST_FIX);
    await gotoAndWaitForMap(page, "/nearby");
    const invite = page.locator("#locationInviteBanner");
    await expect(invite).toBeVisible();
    // The invite holds the slot, so the offer waits.
    await expect(page.locator("#consentBanner")).toBeHidden();
    expect(await motionOfferCount(page)).toBe(0);

    await page.waitForFunction(() => typeof window.__deliverFix === "function");
    await page.evaluate(() => window.__deliverFix());
    await expect(invite).toBeHidden();
    await expect(page.locator("#consentBanner")).toContainText("Turn on the 3D view");
    await waitForFrames(page, 30);
    expect(await motionOfferCount(page), "the offer comes up once, not twice").toBe(1);
  });

  test("closing the beta welcome brings up the 3D offer once", async ({ page }) => {
    await setStored(page, { "ff-track-v1": "0", "ff-location-v1": "granted", "ff-beta-welcome-v1": "pending" });
    await page.addInitScript(() => {
      window.__forestFindsGeolocationStubbed = true;
      navigator.geolocation.getCurrentPosition = (success) => {
        setTimeout(() => success({ coords: { latitude: 51.665, longitude: 0.045, accuracy: 10 }, timestamp: Date.now() }), 0);
      };
      navigator.geolocation.watchPosition = () => 1;
      navigator.geolocation.clearWatch = () => {};
      const query = navigator.permissions.query.bind(navigator.permissions);
      navigator.permissions.query = (d) => (d && d.name === "geolocation" ? Promise.resolve({ state: "granted" }) : query(d));
    });
    await gotoAndWaitForMap(page, "/nearby");
    const welcome = page.getByRole("dialog", { name: "You’re in the beta" });
    await expect(welcome).toBeVisible();
    // The modal holds the slot, so the offer waits.
    await expect(page.locator("#consentBanner")).toBeHidden();
    expect(await motionOfferCount(page)).toBe(0);

    await welcome.getByRole("button", { name: "Close" }).click();
    await expect(welcome).toHaveCount(0);
    await expect(page.locator("#consentBanner")).toContainText("Turn on the 3D view");
    await waitForFrames(page, 30);
    expect(await motionOfferCount(page), "the offer comes up once, not twice").toBe(1);
  });
  test("the 3D offer never covers a train's panel: it leaves unanswered, waits, and comes back once the panel is closed", async ({ page }) => {
    await setStored(page, { "ff-track-v1": "0", "ff-location-v1": "granted" });
    await stubLocation(page, { permission: "granted", answer: "grant" });
    await gotoAndWaitForMap(page, "/places/loughton/");
    const card = page.locator("#consentBanner");
    await expect(card).toContainText("Turn on the 3D view");
    // A tap on a train, as the 3D map reports it.
    await page.evaluate(() => document.dispatchEvent(new CustomEvent("places-train-pick", { detail: { id: "T1", line: "central" } })));
    const panel = page.locator(".transit-screen");
    await expect(panel.locator(".transit-title")).toHaveText("Central line");
    await expect(card).toBeHidden();
    // Whatever else would raise the offer meanwhile, it waits.
    await page.evaluate(() => showMotionPrompt());
    await expect(card).toBeHidden();
    expect(await stored(page, "ff-motion-v1")).toBeNull();
    await panel.getByRole("button", { name: "Close" }).click();
    await expect(card).toContainText("Turn on the 3D view");
    await waitForFrames(page, 30);
    expect(await motionOfferCount(page), "once before the panel and once after it").toBe(2);
  });
});

test.describe("compass access before any real location", () => {
  test("the High Beach stand-in never brings up the compass card on top of the location ask", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await setStored(page, { "ff-track-v1": "0" });
    await page.addInitScript(() => {
      if (!window.DeviceOrientationEvent) window.DeviceOrientationEvent = class {};
      window.DeviceOrientationEvent.requestPermission = () => Promise.resolve("granted");
    });
    await stubLocation(page, { permission: "prompt" });
    await gotoAndWaitForMap(page, "/nearby?show=pubs");
    await tapNearby(page);
    await expect(page.locator("#locationInviteBanner")).toBeVisible();
    // Past the former permission probe window.
    await waitForFrames(page, 150);
    await expect(page.locator("#compassCalibrationBanner")).toBeHidden();
  });
});

test.describe("touch targets on the permission cards", () => {
  // The first-run consent card and the location invite card are tapped one-handed on a phone, so
  // every control on them is at least 44px tall, and the card still fits the smallest screens.
  const MIN_TOUCH = 44;
  for (const viewport of [{ width: 320, height: 568 }, { width: 360, height: 640 }]) {
    test.describe(`${viewport.width}x${viewport.height}`, () => {
      test.use({ viewport });
      test.beforeEach(async ({ page }) => {
        await mockCowApi(page);
      });

      test("the first-visit card's OK button is at least 44px tall", async ({ page }) => {
        await freshVisitor(page);
        await stubLocation(page, { permission: "prompt" });
        await gotoAndWaitForMap(page, "/nearby?show=pubs");
        await expect(page.locator("#consentBanner")).toBeVisible();
        for (const id of ["#consentBannerDecline"]) {
          const box = await page.locator(id).boundingBox();
          expect(box.height, id).toBeGreaterThanOrEqual(MIN_TOUCH);
        }
        const card = await page.locator("#consentBanner").boundingBox();
        expect(card.y).toBeGreaterThanOrEqual(0);
        expect(card.y + card.height).toBeLessThanOrEqual(viewport.height);
      });

      test("the location invite card's enable and dismiss controls are at least 44px tall", async ({ page }) => {
        await skipOnboarding(page);
        await setStored(page, { "ff-track-v1": "0", "ff-location-v1": "declined" });
        await stubLocation(page, { permission: "prompt" });
        await gotoAndWaitForMap(page, "/nearby/search");
        await page.evaluate(() => {
          els.consentBanner.hidden = true;
          showLocationInviteBanner("Share your location", { canRequest: true });
        });
        await expect(page.locator("#locationInviteBanner")).toBeVisible();
        for (const id of ["#locationInviteButton", "#locationInviteDismiss"]) {
          const box = await page.locator(id).boundingBox();
          expect(box.height, id).toBeGreaterThanOrEqual(MIN_TOUCH);
        }
        const card = await page.locator("#locationInviteBanner").boundingBox();
        expect(card.y + card.height).toBeLessThanOrEqual(viewport.height);
      });
    });
  }
});

// The Nearby sheet rests at the same height with or without the first-run card (css/map-ui.css), so
// closing the card leaves the sheet alone and the rings stay framed for it, with no extra camera move.
test.describe("Nearby framing when the first-run card closes", () => {
  test.beforeEach(async ({ page }) => {
    await withoutMotionPermission(page);
    await mockCowApi(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(() => {
      localStorage.removeItem("ff-track-v1");
      localStorage.removeItem("ff-cookie-consent");
    });
  });

  const camera = (page) => page.evaluate(() => ({
    scale: state.viewport.scale,
    sheetHeight: document.getElementById("inspector").getBoundingClientRect().height,
  }));

  // What the Nearby ring fit would be for the sheet as it now stands: the camera the map should be at.
  const freshFitScale = (page) => page.evaluate(() => {
    const before = { ...state.viewport };
    ensureOverviewTargetsVisible({ animate: false, force: true });
    const scale = state.viewport.scale;
    Object.assign(state.viewport, before);
    return scale;
  });

  async function expectFramedForTheSheet(page, heightWithCard) {
    // Closing the card does not change the sheet height.
    await waitForUiToSettle(page);
    expect((await camera(page)).sheetHeight, "the sheet keeps its height when the card closes").toBe(heightWithCard);
    const shown = await camera(page);
    const fresh = await freshFitScale(page);
    expect(Math.abs(shown.scale / fresh - 1), "the rings stay framed for the sheet").toBeLessThan(0.02);
  }

  test("OK on the first-visit notice leaves the rings framed for the sheet", async ({ page }) => {
    await stubLocation(page);
    await page.goto("/nearby");
    const card = page.locator("#consentBanner");
    await expect(card).toBeVisible();
    await waitForUiToSettle(page);
    const heightWithCard = (await camera(page)).sheetHeight;
    expect(heightWithCard / 844, "the sheet is about half the screen under the card").toBeGreaterThan(0.45);
    await card.getByRole("button", { name: "OK" }).click();
    await expectFramedForTheSheet(page, heightWithCard);
  });

  // A returning visitor whose location is already allowed has boot's own request in flight when the
  // first-visit notice is closed. However that request ends, the map ends framed for the grown sheet.
  for (const outcome of ["grant", "timeout", "error"]) {
    test(`OK while the boot location request is out, then ${outcome}, keeps the rings framed for the sheet in at most one camera move`, async ({ page }) => {
      await stubLocation(page, { permission: "granted", answer: "hold" });
      await page.goto("/nearby");
      const card = page.locator("#consentBanner");
      await expect(card).toContainText("Usage data is on");
      await waitForUiToSettle(page);
      const heightWithCard = (await camera(page)).sheetHeight;
      expect(heightWithCard / 844, "the sheet is about half the screen under the card").toBeGreaterThan(0.45);
      await page.evaluate(() => {
        window.__cameraMoves = 0;
        const original = window.moveCamera;
        window.moveCamera = function (...args) {
          const result = original.apply(this, args);
          if (result !== "ignored") window.__cameraMoves += 1;
          return result;
        };
      });
      await card.getByRole("button", { name: "OK" }).click();
      await expect(card).toBeHidden();
      await answerHeldLocation(page, outcome);
      await expectFramedForTheSheet(page, heightWithCard);
      expect(await page.evaluate(() => window.__cameraMoves), "the camera reaches the framing in at most one move").toBeLessThanOrEqual(1);
    });
  }

  // On iPhone the 3D offer follows the notice.
  test("on iPhone, OK on the notice while the boot location request is out, then the 3D offer, then the fix, frames the rings once and offers 3D once", async ({ page }) => {
    await page.addInitScript(() => {
      if (!window.DeviceOrientationEvent) window.DeviceOrientationEvent = class {};
      window.DeviceOrientationEvent.requestPermission = () => Promise.resolve("granted");
    });
    await stubLocation(page, { permission: "granted", answer: "hold" });
    await page.goto("/nearby");
    const card = page.locator("#consentBanner");
    await expect(card).toContainText("Usage data is on");
    await waitForUiToSettle(page);
    await page.evaluate(() => {
      window.__cameraMoves = 0;
      const original = window.moveCamera;
      window.moveCamera = function (...args) {
        const result = original.apply(this, args);
        if (result !== "ignored") window.__cameraMoves += 1;
        return result;
      };
      // Counts each time the 3D offer comes up, however long it stays.
      window.__offerShown = 0;
      let showing = false;
      const watch = () => {
        const button = document.querySelector("#consentBanner");
        const now = !!button && button.getBoundingClientRect().height > 0 && /Turn on 3D view/.test(button.textContent || "");
        if (now && !showing) window.__offerShown += 1;
        showing = now;
        requestAnimationFrame(watch);
      };
      watch();
    });
    await card.getByRole("button", { name: "OK" }).click();
    await expect(card.getByRole("button", { name: "Turn on 3D view" })).toBeVisible();
    await answerHeldLocation(page, "grant");
    await waitForUiToSettle(page);
    await waitForFrames(page, 30);
    await waitForUiToSettle(page);
    const shown = await camera(page);
    const fresh = await freshFitScale(page);
    expect(Math.abs(shown.scale / fresh - 1), "the rings are framed for the sheet as it now stands").toBeLessThan(0.02);
    expect(await page.evaluate(() => window.__cameraMoves), "the camera reaches the framing in at most one move").toBeLessThanOrEqual(1);
    expect(await page.evaluate(() => window.__offerShown), "the 3D offer is shown once").toBe(1);
  });

});

test.describe("answering the first-visit card raises no script error", () => {
  test("OK hides the card cleanly", async ({ page }) => {
    await withoutMotionPermission(page);
    await mockCowApi(page);
    await freshVisitor(page);
    const errors = collectPageErrors(page);
    await stubLocation(page);
    await page.goto("/nearby");
    const card = page.locator("#consentBanner");
    await card.getByRole("button", { name: "OK" }).click();
    await expect(card).toBeHidden();
    expect(errors).toEqual([]);
  });
});

test.describe("permission card copy and the way back from a decline", () => {
  test.beforeEach(async ({ page }) => {
    await mockCowApi(page);
  });

  test("the invite for blocked location is titled 'Location is off'", async ({ page }) => {
    await skipOnboarding(page);
    await setStored(page, { "ff-track-v1": "0", "ff-cookie-consent": "denied" });
    await stubLocation(page, { permission: "denied" });
    await gotoAndWaitForMap(page, "/nearby/search");
    await tapNearby(page);
    const card = page.locator("#consentBanner, #locationInviteBanner").filter({ hasText: "Location is off" });
    await expect(card.first()).toBeVisible();
    await expect(page.getByText("Get a more custom experience")).toBeHidden();
  });

  test("the invite for a browser without location is titled 'Location isn't available'", async ({ page }) => {
    await skipOnboarding(page);
    await setStored(page, { "ff-track-v1": "0", "ff-cookie-consent": "denied" });
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "geolocation", { value: undefined, configurable: true });
    });
    await gotoAndWaitForMap(page, "/nearby/search");
    await tapNearby(page);
    const invite = page.locator("#locationInviteBanner");
    await expect(invite).toBeVisible();
    await expect(invite).toContainText("Location isn't available");
    await expect(invite).toContainText("does not support location");
  });

  test("on iPhone, someone who declined the 3D card can turn 3D on from Settings", async ({ page }) => {
    await skipOnboarding(page);
    await setStored(page, { "ff-track-v1": "0", "ff-cookie-consent": "denied", "ff-motion-v1": "declined" });
    await page.addInitScript(() => {
      if (!window.DeviceOrientationEvent) window.DeviceOrientationEvent = class {};
      window.__compassRequests = 0;
      window.DeviceOrientationEvent.requestPermission = () => {
        window.__compassRequests += 1;
        return Promise.resolve("granted");
      };
    });
    await stubLocation(page, { permission: "granted", answer: "grant" });
    await gotoAndWaitForMap(page, "/nearby/search");
    await expect(page.locator("#consentBanner")).toBeHidden();
    await page.locator("#settingsToggle").click();
    await expect(page.locator("#settingsMotionRow")).toContainText("Allow it for the compass and 3D map motion.");
    await page.getByRole("button", { name: "Turn on 3D view" }).click();
    await expect.poll(() => page.evaluate(() => window.__compassRequests)).toBe(1);
    expect(await stored(page, "ff-motion-v1")).toBeNull();
    await expect(page.getByRole("status").filter({ hasText: "Motion access is on. Lift your phone to tilt the map." })).toBeVisible();
    await expect(page.getByRole("button", { name: "Turn on 3D view" })).toBeHidden();
    // Focus stays in the row rather than falling to the page.
    expect(await page.evaluate(() => document.activeElement && document.activeElement.id)).toBe("settingsMotionStatus");
  });

  test("on iPhone, a double tap on Turn on 3D view asks once and keeps focus", async ({ page }) => {
    await skipOnboarding(page);
    await setStored(page, { "ff-track-v1": "0", "ff-cookie-consent": "denied", "ff-motion-v1": "declined" });
    await page.addInitScript(() => {
      if (!window.DeviceOrientationEvent) window.DeviceOrientationEvent = class {};
      window.__compassRequests = 0;
      window.DeviceOrientationEvent.requestPermission = () => {
        window.__compassRequests += 1;
        return new Promise((resolve) => setTimeout(() => resolve("granted"), 400));
      };
    });
    await gotoAndWaitForMap(page, "/nearby/search");
    await page.locator("#settingsToggle").click();
    await page.getByRole("button", { name: "Turn on 3D view" }).dblclick();
    await expect(page.locator("#settingsMotionStatus")).toContainText("Motion access is on.");
    expect(await page.evaluate(() => window.__compassRequests)).toBe(1);
    expect(await page.evaluate(() => document.activeElement === document.body)).toBe(false);
  });

  test("on iPhone with motion access refused, Settings says to reopen the browser and asks again on a tap", async ({ page }) => {
    await skipOnboarding(page);
    await setStored(page, { "ff-track-v1": "0", "ff-cookie-consent": "denied", "forest-finds-compass-permission-v1": "denied" });
    await page.addInitScript(() => {
      if (!window.DeviceOrientationEvent) window.DeviceOrientationEvent = class {};
      window.__compassRequests = 0;
      window.DeviceOrientationEvent.requestPermission = () => {
        window.__compassRequests += 1;
        return Promise.resolve("granted");
      };
    });
    await gotoAndWaitForMap(page, "/nearby/search");
    await page.locator("#settingsToggle").click();
    await expect(page.getByText("Motion access was turned down. Close and reopen your browser, then tap Turn on 3D view to be asked again.")).toBeVisible();
    await page.getByRole("button", { name: "Turn on 3D view" }).click();
    await expect.poll(() => page.evaluate(() => window.__compassRequests)).toBe(1);
    await expect(page.locator("#settingsMotionStatus")).toContainText("Motion access is on.");
  });

  const motionRowPage = async (page, stored) => {
    await skipOnboarding(page);
    await setStored(page, { "ff-track-v1": "0", "ff-cookie-consent": "denied", "ff-motion-v1": "declined", ...stored });
    await page.addInitScript(() => {
      if (!window.DeviceOrientationEvent) window.DeviceOrientationEvent = class {};
      window.DeviceOrientationEvent.requestPermission = () => Promise.resolve("granted");
    });
    await gotoAndWaitForMap(page, "/nearby/search");
    await page.locator("#settingsToggle").click();
  };

  test("on iPhone with the 3D view switch off, Settings hides the motion row from the start", async ({ page }) => {
    await motionRowPage(page, { "ff-3d-off-v1": "1" });
    await expect(page.locator('input[name="settingsMap3d"][value="off"]')).toBeChecked();
    await expect(page.locator("#settingsMotionRow")).toBeHidden();
    await expect(page.getByRole("button", { name: "Turn on 3D view" })).toBeHidden();
  });

  test("on iPhone, flipping the 3D view switch hides and shows the motion row", async ({ page }) => {
    await motionRowPage(page, {});
    const row = page.locator("#settingsMotionRow");
    await expect(row).toBeVisible();
    await page.locator('input[name="settingsMap3d"][value="off"]').check();
    await expect(row).toBeHidden();
    await page.locator('input[name="settingsMap3d"][value="auto"]').check();
    await expect(row).toBeVisible();
    await expect(page.getByRole("button", { name: "Turn on 3D view" })).toBeVisible();
  });

  test("where motion access cannot be asked for, Settings has no 3D view row", async ({ page }) => {
    await skipOnboarding(page);
    await setStored(page, { "ff-track-v1": "0", "ff-cookie-consent": "denied", "ff-motion-v1": "declined" });
    await page.addInitScript(() => {
      if (window.DeviceOrientationEvent) delete window.DeviceOrientationEvent.requestPermission;
    });
    await gotoAndWaitForMap(page, "/nearby/search");
    await page.locator("#settingsToggle").click();
    await expect(page.locator("#settingsWalkMins")).toBeVisible();
    await expect(page.locator("#settingsMotionRow")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Turn on 3D view" })).toHaveCount(0);
  });
});

test.describe("3D view is only offered where it can work", () => {
  test.use({ geolocation: { latitude: 51.665, longitude: 0.045 }, permissions: ["geolocation"] });

  const returningVisitor = async (page, { requestPermission }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await setStored(page, { "ff-track-v1": "0", "ff-location-v1": "granted" });
    await page.addInitScript((answer) => {
      if (!window.DeviceOrientationEvent) window.DeviceOrientationEvent = class {};
      window.DeviceOrientationEvent.requestPermission = () => Promise.resolve(answer);
    }, requestPermission);
  };

  test("a desktop browser that exposes the motion ask but has no sensor is never offered 3D", { tag: "@desktop" }, async ({ page }) => {
    await returningVisitor(page, { requestPermission: "granted" });
    await page.addInitScript(() => { window.__noTouch = true; window.__noMotionData = true; });
    await gotoAndWaitForMap(page);
    await waitForUiToSettle(page);
    await expect(page.locator("#consentBanner")).toBeHidden();
    await page.locator("#settingsToggle").click();
    await expect(page.locator("#settingsWalkMins")).toBeVisible();
    await expect(page.getByRole("button", { name: "Turn on 3D view" })).toHaveCount(0);
  });

  test("tapping Turn on 3D view when motion access is refused says so", async ({ page }) => {
    await returningVisitor(page, { requestPermission: "denied" });
    await gotoAndWaitForMap(page);
    const card = page.locator("#consentBanner");
    await expect(card).toContainText("Turn on the 3D view");
    await card.getByRole("button", { name: "Turn on 3D view" }).click();
    await expect(card).toContainText("3D view is off");
    await expect(card).toContainText("Motion access was turned down");
  });

  test("tapping Turn on 3D view when the browser allows it but sends no motion data says so", async ({ page }) => {
    await returningVisitor(page, { requestPermission: "granted" });
    await page.addInitScript(() => { window.__noMotionData = true; });
    await gotoAndWaitForMap(page);
    const card = page.locator("#consentBanner");
    await expect(card).toContainText("Turn on the 3D view");
    await card.getByRole("button", { name: "Turn on 3D view" }).click();
    await expect(card).toContainText("3D view isn't available", { timeout: 10_000 });
    await expect(card).toContainText("isn't sending motion data");
  });

  for (const [name, answer, noData, title, file] of [
    ["3D view off after motion access is refused", "denied", false, "3D view is off", "notice-3d-view-off.png"],
    ["3D view unavailable with no motion data", "granted", true, "3D view isn't available", "notice-3d-view-unavailable.png"],
  ]) {
    test(`snapshot: ${name}`, async ({ page }) => {
      await page.clock.setFixedTime(new Date("2026-06-13T11:00:00Z"));
      await returningVisitor(page, { requestPermission: answer });
      if (noData) await page.addInitScript(() => { window.__noMotionData = true; });
      await gotoAndWaitForMap(page);
      const card = page.locator("#consentBanner");
      await card.getByRole("button", { name: "Turn on 3D view" }).click();
      await expect(card).toContainText(title, { timeout: 10_000 });
      await waitForUiToSettle(page);
      await settleMapIconsAndDraw(page);
      await expect(page).toHaveScreenshot(file, { fullPage: false });
    });
  }
});
