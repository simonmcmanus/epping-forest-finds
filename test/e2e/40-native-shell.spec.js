// @ts-check
// The app as it runs inside the iOS/Android shell (spec/spec-native.md). window.__FORCE_NATIVE_SHIM__
// stands in for what Capacitor injects -- the platform and a Geolocation plugin -- so the client's
// native branches run in a desktop browser. The native half itself is covered by the manual device
// checklist in the spec; this guards the part ordinary web edits can break.
const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForFrames } = require("./helpers");

const PRODUCTION_ORIGIN = "https://www.eppingforestfinds.uk";

async function runAsNativeApp(page, { permission = "granted" } = {}) {
  await page.addInitScript(({ permission }) => {
    window.__nativeCalls = { getCurrentPosition: 0, watchPosition: 0, browserGeolocation: 0, serviceWorker: 0, compassAsked: 0, keepAwake: [], haptics: [], shared: [], opened: [] };
    const fix = (where = { latitude: 51.665, longitude: 0.045 }) => ({ timestamp: Date.now(), coords: { ...where, accuracy: 8 } });
    let watchCallback = null;
    let headingListener = null;
    // Test hooks: move the walker, turn the phone.
    window.__emitFix = (latitude, longitude) => watchCallback && watchCallback(fix({ latitude, longitude }));
    window.__emitHeading = (reading) => headingListener && headingListener(reading);
    window.__FOREST_FINDS_BUNDLE__ = { dataVersion: "v43", generatedAt: "2026-10-27T00:00:00.000Z" };
    window.open = (url, target) => { window.__nativeCalls.opened.push({ url, target }); return null; };
    window.__FORCE_NATIVE_SHIM__ = {
      platform: "ios",
      plugins: {
        Geolocation: {
          checkPermissions: async () => ({ location: permission }),
          getCurrentPosition: async () => { window.__nativeCalls.getCurrentPosition += 1; return fix(); },
          watchPosition: (options, callback) => { window.__nativeCalls.watchPosition += 1; watchCallback = callback; setTimeout(() => callback(fix()), 0); return "w1"; },
          clearWatch: async () => {},
        },
        ForestHeading: {
          addListener: (event, callback) => { headingListener = callback; return { remove() {} }; },
          start: async () => ({ started: true }),
          stop: async () => {},
          setLocation: async () => {},
        },
        KeepAwake: {
          keepAwake: async () => { window.__nativeCalls.keepAwake.push("awake"); },
          allowSleep: async () => { window.__nativeCalls.keepAwake.push("sleep"); },
        },
        Haptics: {
          impact: async ({ style }) => { window.__nativeCalls.haptics.push(`impact:${style}`); },
          // Arriving and ticking a walk checkpoint are both a success notification.
          notification: async () => { window.__nativeCalls.haptics.push("arrive"); },
        },
        Share: { share: async (what) => { window.__nativeCalls.shared.push(what); } },
        App: { getInfo: async () => ({ version: "1.0.0", build: "7" }) },
        Filesystem: { writeFile: async ({ path }) => ({ uri: `file:///data/${path}` }) },
      },
    };
    // Anything reaching the browser's own geolocation inside the shell would be WebKit's second prompt.
    window.__forestFindsGeolocationStubbed = true;
    navigator.geolocation.getCurrentPosition = () => { window.__nativeCalls.browserGeolocation += 1; };
    navigator.geolocation.watchPosition = () => { window.__nativeCalls.browserGeolocation += 1; return 1; };
    if (navigator.serviceWorker) navigator.serviceWorker.register = () => { window.__nativeCalls.serviceWorker += 1; return new Promise(() => {}); };
    // An iOS-style WebView, where the web build would need an in-app compass ask.
    window.DeviceOrientationEvent = window.DeviceOrientationEvent || class {};
    window.DeviceOrientationEvent.requestPermission = () => { window.__nativeCalls.compassAsked += 1; return Promise.resolve("granted"); };
  }, { permission });
}

const calls = (page) => page.evaluate(() => window.__nativeCalls);
const CELEBRATION = ["impact:HEAVY", "impact:HEAVY", "impact:HEAVY", "impact:HEAVY", "arrive"];

// Where the app opens may itself be a visit, whose stamp is felt too: a test that counts ticks keeps no visit history.
const withoutVisitHistory = (page) => page.addInitScript(() => localStorage.setItem("ff-visit-log-enabled-v1", "0"));

test.describe("the native app shell", () => {
  test("on Android the map is drawn at a capped pixel ratio, without blurred panels, and clear of the system bars", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await runAsNativeApp(page);
    await page.addInitScript(() => {
      window.__FORCE_NATIVE_SHIM__.platform = "android";
      Object.defineProperty(window, "devicePixelRatio", { value: 3 });
    });
    await page.addInitScript(() => localStorage.setItem("ff-track-v1", "0"));
    await gotoAndWaitForMap(page);

    await expect(page.locator("html")).toHaveClass(/native-android/);
    await expect.poll(() => page.evaluate(() => Number(document.getElementById("mapCanvas").dataset.dpr))).toBeLessThanOrEqual(2);
    expect(await page.evaluate(() => getComputedStyle(document.querySelector(".inspector")).backdropFilter)).toBe("none");
    // What Capacitor injects on a WebView that reports env() as 0; an element sized by the
    // app's own inset must then measure at least that much.
    expect(await page.evaluate(() => {
      document.documentElement.style.setProperty("--safe-area-inset-bottom", "48px");
      const probe = document.createElement("div");
      probe.style.cssText = "position:absolute;visibility:hidden;height:var(--safe-bottom)";
      document.body.appendChild(probe);
      const height = probe.getBoundingClientRect().height;
      probe.remove();
      return height;
    })).toBeGreaterThanOrEqual(48);
  });

  test("locates through the native plugin only, with no service worker and no compass ask", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await runAsNativeApp(page);
    await page.addInitScript(() => localStorage.setItem("ff-track-v1", "0"));
    await gotoAndWaitForMap(page);

    await expect.poll(() => page.evaluate(() => Boolean(state.userLocation && !state.userLocation.isDefault))).toBe(true);
    const seen = await calls(page);
    expect(seen.getCurrentPosition).toBe(1);
    expect(seen.browserGeolocation).toBe(0);
    expect(seen.serviceWorker).toBe(0);
    await expect(page.locator("#compassCalibrationBanner")).toBeHidden();
    // The shell's grant is collected silently from the first tap, never with a card.
    await page.locator("#searchToggle").click();
    await expect.poll(async () => (await calls(page)).compassAsked).toBe(1);
    await expect(page.locator("#compassCalibrationBanner")).toBeHidden();
  });

  test("the app icon's quick actions include Walks only while the walks beta is on", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await runAsNativeApp(page);
    await page.addInitScript(() => {
      localStorage.setItem("ff-track-v1", "0");
      window.__shortcuts = [];
      window.__FORCE_NATIVE_SHIM__.plugins.ForestShortcuts = { set: async ({ items }) => { window.__shortcuts.push(items.map((item) => item.title)); } };
    });
    await gotoAndWaitForMap(page);
    const latest = () => page.evaluate(() => window.__shortcuts.at(-1));

    await expect.poll(latest).toEqual(["Nearby", "Walks", "Search"]);
    await page.route("**/api/features", (route) => route.fulfill({ json: { community: false } }));
    await page.evaluate(() => communityRefreshFeatures());
    await expect.poll(latest).toEqual(["Nearby", "Search"]);
  });

  test("a walk opened by its address stays open when a location fix lands just as the walks arrive", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await runAsNativeApp(page);
    // The beta answer comes from the test server, so walks are on.
    await page.addInitScript(() => { window.__FOREST_FINDS_API_BASE__ = window.location.origin; });
    let release;
    const held = new Promise((resolve) => { release = resolve; });
    await page.route("**/data/walks*.json", async (route) => { await held; await route.continue(); });
    await page.goto("/walks/save-the-forest");
    await page.waitForFunction(() => routerBooting === false && hasRealLocation());
    release();
    // The walker moves on the same frame the walks arrive.
    await page.waitForFunction(() => {
      if (!loadedWalks()) return false;
      window.__emitFix(51.666, 0.046);
      return true;
    });

    await expect(page.locator("#inspectorTitle")).toHaveText("Save the forest");
    await expect(page.locator("#inspectorBody .walk-detail")).toBeVisible();
    expect(new URL(page.url()).pathname).toBe("/walks/save-the-forest");
  });

  test("a waiting walk address does not replace Search the reader opened while the walks were still loading", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await runAsNativeApp(page);
    await page.addInitScript(() => { window.__FOREST_FINDS_API_BASE__ = window.location.origin; });
    let release;
    const held = new Promise((resolve) => { release = resolve; });
    await page.route("**/data/walks*.json", async (route) => { await held; await route.continue(); });
    await page.goto("/walks/save-the-forest");
    await page.waitForFunction(() => routerBooting === false && hasRealLocation());
    // The reader opens Search while the walk address is still waiting for its file.
    await page.locator("#searchToggle").click();
    await expect(page.locator("#inspectorTitle")).toHaveText("Search");
    release();
    await page.waitForFunction(() => Boolean(loadedWalks()));

    await expect(page.locator("#inspectorTitle")).toHaveText("Search");
    await expect(page.locator("#inspectorBody .walk-detail")).toHaveCount(0);
  });

  test("calls the website's API, not the app bundle, for live data", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await runAsNativeApp(page);
    await page.addInitScript(() => localStorage.setItem("ff-track-v1", "0"));
    const cowRequest = page.waitForRequest((request) => request.url().includes("/api/cows"));
    await page.goto("/nearby");
    expect((await cowRequest).url().startsWith(`${PRODUCTION_ORIGIN}/api/cows`)).toBe(true);
  });

  test("a Nearby tap offers location in the app's words, and asks through the plugin", async ({ page }) => {
    await mockCowApi(page);
    await runAsNativeApp(page, { permission: "prompt" });
    await page.goto("/nearby");
    await expect(page.locator("#consentBanner")).toContainText("Usage data is on");
    expect((await calls(page)).getCurrentPosition).toBe(0);
    await page.locator("#nearbyToggle").click();
    await page.locator("#locationInviteButton").click();
    await expect.poll(async () => (await calls(page)).getCurrentPosition).toBe(1);
    expect((await calls(page)).browserGeolocation).toBe(0);
  });

  test("Settings offers no sign-in that could not come back to the app, and no web update controls", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await runAsNativeApp(page);
    await page.addInitScript(() => localStorage.setItem("ff-track-v1", "0"));
    await gotoAndWaitForMap(page, "/settings");
    await expect(page.locator("#settingsAccountBody")).toContainText("not available in the app yet");
    await expect(page.locator("#settingsSignIn")).toHaveCount(0);
    // App updates come from the store; the web build's worker-driven refresh does nothing here.
    await expect(page.locator("#refreshAppButton")).toBeHidden();
  });

  test("Community, signed out in the native app, says coins stay on this device instead of waiting on a sign-in the app cannot reach", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await runAsNativeApp(page);
    await page.addInitScript(() => localStorage.setItem("ff-track-v1", "0"));
    // /api/auth/* is not open to the app's origins, so from the shell it fails the way CORS would.
    let identityChecks = 0;
    await page.route("**/api/auth/**", (route) => { identityChecks += 1; return route.abort(); });
    await gotoAndWaitForMap(page, "/community");
    const account = page.locator("#communityAccount");
    // Signed out by design here: the app cannot reach /api/auth/*, so the signed-out account card is what shows.
    await expect(account).toContainText("Your coins stay on this device");
    await expect(account.locator(".is-loading")).toHaveCount(0);
    await expect(account.locator("a[href^='/api/auth/login']")).toHaveCount(0);
    await expect(page.locator(".community-contributions")).toBeVisible();
    expect(identityChecks).toBe(0);
  });

  test("the true-north heading from the native plugin turns the map, and WebKit's own heading is then ignored", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await runAsNativeApp(page);
    await page.addInitScript(() => localStorage.setItem("ff-track-v1", "0"));
    await gotoAndWaitForMap(page);
    // An accurate reading is trusted at once, with no wait for agreeing samples.
    await page.evaluate(() => window.__emitHeading({ trueHeading: 90, magneticHeading: 89, accuracy: 5 }));
    await expect.poll(() => page.evaluate(() => state.compassHeading)).toBe(90);
    await page.evaluate(() => {
      const event = new Event("deviceorientation");
      Object.assign(event, { alpha: 10, beta: 20, gamma: 0, webkitCompassHeading: 250, webkitCompassAccuracy: 5 });
      window.dispatchEvent(event);
    });
    await waitForFrames(page, 10);
    expect(await page.evaluate(() => state.compassHeadingTarget)).toBe(90);
  });

  test("a native bearing marked invalid cannot acquire or change the compass heading", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await runAsNativeApp(page);
    await gotoAndWaitForMap(page);
    const result = await page.evaluate(() => {
      const fire = (heading, accuracy) => window.__emitHeading({ trueHeading: heading, magneticHeading: heading, accuracy });
      const invalidReadings = [
        { trueHeading: 210, magneticHeading: 210, accuracy: -1 },
        { trueHeading: 210, magneticHeading: 210, accuracy: null },
        { trueHeading: null, magneticHeading: null, accuracy: 5 },
      ];
      for (let i = 0; i < 6; i += 1) {
        for (const reading of invalidReadings) window.__emitHeading(reading);
      }
      const invalidStart = { heading: state.compassHeading, acceptedAt: state.compassLastEventAt };
      fire(90, 5);
      const goodAcceptedAt = state.compassLastEventAt;
      for (const reading of invalidReadings) window.__emitHeading(reading);
      return { invalidStart, target: state.compassHeadingTarget, acceptedAt: state.compassLastEventAt, goodAcceptedAt };
    });
    expect(result.invalidStart.heading, "agreement cannot make explicitly invalid readings trustworthy").toBeNull();
    expect(result.invalidStart.acceptedAt).toBeNull();
    expect(result.target, "an invalid sample must not replace the last valid direction").toBe(90);
    expect(result.acceptedAt, "an invalid sample must not refresh compass freshness").toBe(result.goodAcceptedAt);
  });

  const openWithNativeCompass = async (page) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await runAsNativeApp(page);
    await page.addInitScript(() => localStorage.setItem("ff-track-v1", "0"));
    await gotoAndWaitForMap(page);
  };
  const emitAccuracy = (page, accuracy) => page.evaluate((accuracy) => window.__emitHeading({ trueHeading: 90, magneticHeading: 90, accuracy }), accuracy);
  const stayUnreliableUntilAsked = async (page) => {
    await expect(async () => {
      await emitAccuracy(page, -1);
      await expect(page.locator("#compassCalibrationBanner")).toBeVisible({ timeout: 100 });
    }).toPass({ timeout: 10_000 });
  };

  test("a native compass that stays unreliable asks for a figure-8, and the ask goes once it recovers", async ({ page }) => {
    await openWithNativeCompass(page);
    const banner = page.locator("#compassCalibrationBanner");

    // A good heading first, so that recovery below is not the calibration gate finishing.
    await emitAccuracy(page, 10);
    await emitAccuracy(page, -1);
    await expect(banner, "one bad reading is not yet worth asking about").toBeHidden();
    await stayUnreliableUntilAsked(page);
    await expect(banner).toContainText("Move your phone in a figure-8");

    await emitAccuracy(page, 10);
    await expect(banner).toBeHidden();
    await emitAccuracy(page, -1);
    await expect(banner, "a new bad spell is timed from its own start").toBeHidden();
  });

  test("the figure-8 ask does not outlast a trip to the background", async ({ page }) => {
    await openWithNativeCompass(page);
    const banner = page.locator("#compassCalibrationBanner");
    const setVisibility = (value) => page.evaluate((value) => {
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => value });
      document.dispatchEvent(new Event("visibilitychange"));
    }, value);

    await emitAccuracy(page, 10);
    await stayUnreliableUntilAsked(page);
    await setVisibility("hidden");
    await setVisibility("visible");
    await expect(banner).toBeHidden();
    await emitAccuracy(page, 10);
    await expect(banner).toBeHidden();
    await stayUnreliableUntilAsked(page);
  });

  test("a figure-8 ask shown again while the last one is still fading stays on screen", async ({ page }) => {
    await openWithNativeCompass(page);
    const banner = page.locator("#compassCalibrationBanner");

    await stayUnreliableUntilAsked(page);
    // Fake timers from here, so the fade's fallback timer can be run past without waiting for it.
    await page.clock.install();
    await page.evaluate(() => { hideCompassCalibrationPrompt(); showCompassCalibrationPrompt(); });
    await page.clock.runFor(700);
    await expect(banner).toBeVisible();
  });

  test("an imprecise native magnetic fallback can still calibrate when true north is unavailable", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await runAsNativeApp(page);
    await gotoAndWaitForMap(page);
    const result = await page.evaluate(() => {
      const fire = () => window.__emitHeading({ trueHeading: -1, magneticHeading: 120, accuracy: 35 });
      fire();
      const firstHeading = state.compassHeading;
      for (let i = 0; i < 6; i += 1) fire();
      return { firstHeading, calibratedHeading: state.compassHeading };
    });
    expect(result.firstHeading, "an imprecise reading still waits for calibration").toBeNull();
    expect(result.calibratedHeading, "valid magnetic readings remain usable after calibration").toBe(120);
  });

  test("walking to a find, arriving is felt once, and the screen stays awake on leaving it", async ({ page }) => {
    // The suite runs under reduced motion: the arrival tick still plays (only the arrival celebration is skipped).
    await page.emulateMedia({ reducedMotion: "reduce" });
    await skipOnboarding(page);
    await mockCowApi(page);
    await runAsNativeApp(page);
    await page.addInitScript(() => localStorage.setItem("ff-track-v1", "0"));
    await gotoAndWaitForMap(page, "/nearby#tree=r17338");
    await expect.poll(async () => (await calls(page)).keepAwake.at(-1)).toBe("awake");

    const tree = await page.evaluate(() => ({ latitude: state.selected.item.latitude, longitude: state.selected.item.longitude }));
    // Walk in: the first fix is about 60 m away (outside the 10 m reach), then the fix at the tree.
    await page.evaluate(({ latitude, longitude }) => window.__emitFix(latitude + 0.00054, longitude), tree);
    await waitForFrames(page, 5);
    expect((await calls(page)).haptics.filter((h) => h === "arrive").length, "no tick while still walking up").toBe(0);
    await page.evaluate(({ latitude, longitude }) => window.__emitFix(latitude, longitude), tree);
    await expect.poll(async () => (await calls(page)).haptics.filter((h) => h === "arrive").length).toBe(1);
    await page.evaluate(({ latitude, longitude }) => window.__emitFix(latitude, longitude), tree);
    await waitForFrames(page, 5);
    expect((await calls(page)).haptics.filter((h) => h === "arrive").length).toBe(1);

    await page.locator("#nearbyToggle").click();
    await expect(page.locator("#inspectorBody .nearest-list")).toBeVisible();
    expect((await calls(page)).keepAwake.at(-1)).toBe("awake");
  });

  test("every tap on a control is felt once, and a tap on nothing is not", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await runAsNativeApp(page);
    await withoutVisitHistory(page);
    await page.addInitScript(() => localStorage.setItem("ff-track-v1", "0"));
    await gotoAndWaitForMap(page, "/nearby");
    const felt = async () => (await calls(page)).haptics;
    await page.locator("#settingsToggle").click();
    await expect.poll(felt).toEqual(["impact:LIGHT"]);
    // A segmented radio is pressed by its label, which clicks the input as well: still one.
    await page.locator('label.settings-segment').filter({ hasText: /^Always$/ }).click();
    await expect(page.locator('input[name="settingsMap3d"][value="always"]')).toBeChecked();
    await expect.poll(felt).toHaveLength(2);
    await page.locator(".settings-intro").click();
    await page.locator("#nearbyToggle").click();
    await expect.poll(felt).toHaveLength(3);
    // A row has a tick of its own, which is the only one felt.
    await page.locator("#inspectorBody .nearest-item").first().click();
    await expect.poll(felt).toHaveLength(4);
    await waitForFrames(page, 5);
    expect(await felt()).toEqual(Array(4).fill("impact:LIGHT"));
  });

  test("tapping a filter chip is felt as a light native impact", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await runAsNativeApp(page);
    await withoutVisitHistory(page);
    await page.addInitScript(() => localStorage.setItem("ff-track-v1", "0"));
    await gotoAndWaitForMap(page, "/nearby");
    await page.locator("#inspectorBody .rail-ico[data-rail-key]").first().click();
    await expect.poll(async () => (await calls(page)).haptics).toEqual(["impact:LIGHT"]);
    await page.locator("#inspectorBody .rail-chip[data-rail-sub]").first().click();
    await waitForFrames(page, 5);
    expect((await calls(page)).haptics, "the chip's own tick, not that and a tap's").toEqual(["impact:LIGHT", "impact:LIGHT"]);
  });

  for (const [status, name] of [["VERIFIED", "verifying a tree"], ["VERIFIED_OFFSET", "verifying a tree whose pin is a bit off"]]) test(`${name} is felt as the celebration, once`, async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await runAsNativeApp(page);
    await page.addInitScript(() => {
      localStorage.setItem("ff-track-v1", "0");
      localStorage.setItem("ff-features-v1", JSON.stringify({ community: true }));
    });
    // The shell calls the production origin, so the mocked answers carry the CORS header.
    const answer = (body) => (route) => route.fulfill({ contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(body) });
    await page.route("**/api/features**", answer({ community: true }));
    await page.route("**/api/auth/me", answer({ signedIn: false }));
    await page.route("**/api/community/overlay**", answer({ generatedAt: 1, entries: {}, points: 0 }));
    await page.route("**/api/community/report", answer({ ok: true }));
    await gotoAndWaitForMap(page, "/nearby#tree=r17338");
    const tree = await page.evaluate(() => ({ latitude: state.selected.item.latitude, longitude: state.selected.item.longitude }));
    const beforeArrival = (await calls(page)).haptics.length;
    await page.evaluate(({ latitude, longitude }) => window.__emitFix(latitude, longitude), tree);
    const verify = page.locator(`[data-action='community-report'][data-status='${status}']`);
    await expect(page.locator("#inspectorBody .community-check[data-tier='near']")).toBeAttached();
    // The arrival tick is asynchronous in the native bridge. Let it finish
    // before measuring either the unfold tap or the verification celebration.
    await expect.poll(async () => (await calls(page)).haptics.slice(beforeArrival)).toContain("arrive");
    if (status === "VERIFIED_OFFSET") {
      // Unfolding the other answers is an ordinary tap. Its generic light
      // haptic is deferred to a timer: an earlier LIGHT is not this tap.
      const beforeUnfold = (await calls(page)).haptics.length;
      await page.locator("#inspectorBody .community-check .community-or").click();
      await expect.poll(async () => (await calls(page)).haptics.slice(beforeUnfold)).toEqual(["impact:LIGHT"]);
    }
    // Arriving at the tree and unfolding have their own ticks.
    const before = (await calls(page)).haptics.length;
    const felt = async () => (await calls(page)).haptics.slice(before);
    await verify.click();
    await expect.poll(felt).toEqual(CELEBRATION);
    // The coins reaching the total are part of the same moment: nothing more is felt, and no light tap under it.
    await expect(page.locator("#navPoints")).toBeVisible();
    await page.waitForTimeout(1500);
    expect(await felt()).toEqual(CELEBRATION);
  });

  test("walking up to walk checkpoints is felt once per tick, however many checkpoints it covers", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await runAsNativeApp(page);
    await withoutVisitHistory(page);
    await page.addInitScript(() => {
      localStorage.setItem("ff-track-v1", "0");
      localStorage.setItem("ff-features-v1", JSON.stringify({ community: true }));
    });
    await page.route("**/api/features**", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ community: true }) }));
    await gotoAndWaitForMap(page, "/nearby");
    await page.waitForFunction(() => loadedWalks());
    await page.evaluate(() => openWalk("golden-hill-trail"));
    await page.locator("[data-walk-checkpoint]").first().waitFor();
    // Two checkpoints in one spot, then the walker arrives there twice.
    const arrive = () => page.evaluate(() => {
      const [first, second] = checkpointsFor("golden-hill-trail", walkCheckpointsData);
      second.lat = first.lat;
      second.lon = first.lon;
      window.__emitFix(first.lat, first.lon);
    });
    await page.waitForFunction(() => state.trees.length > 0);
    const before = (await calls(page)).haptics.length;
    const felt = async () => (await calls(page)).haptics.slice(before);
    await arrive();
    await expect.poll(felt).toEqual(CELEBRATION);
    expect(await page.evaluate(() => readWalkCheckpoints()["golden-hill-trail"].length)).toBeGreaterThanOrEqual(2);
    await arrive();
    await waitForFrames(page, 5);
    expect(await felt()).toEqual(CELEBRATION);
  });

  test("checking in at a walk stop is felt as the celebration, not as a light tap", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await runAsNativeApp(page);
    await page.addInitScript(() => {
      localStorage.setItem("ff-track-v1", "0");
      localStorage.setItem("ff-features-v1", JSON.stringify({ community: true }));
    });
    await page.route("**/api/features**", (route) => route.fulfill({ contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify({ community: true }) }));
    await gotoAndWaitForMap(page, "/nearby");
    await page.waitForFunction(() => loadedWalks());
    await page.evaluate(() => openWalk("save-the-forest", { stopIndex: 0 }));
    await page.evaluate(() => { const stop = loadedWalkById("save-the-forest").stops[0]; window.__emitFix(stop.lat, stop.lon); });
    const here = page.getByRole("button", { name: /I'm here/ });
    await expect(here).toBeVisible();
    const before = (await calls(page)).haptics.length;
    await here.click();
    await expect.poll(async () => (await calls(page)).haptics.slice(before)).toEqual(CELEBRATION);
  });

  test("sharing a find from the app shares its website address through the native share sheet", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await runAsNativeApp(page);
    await page.addInitScript(() => {
      localStorage.setItem("ff-track-v1", "0");
      // A WebView that is not a secure context exposes neither browser API; the plugin alone shares.
      delete Navigator.prototype.share;
      delete Navigator.prototype.clipboard;
    });
    await gotoAndWaitForMap(page, "/nearby#tree=r17338");
    await page.locator("[data-action='share-location']").first().click();
    await expect.poll(async () => (await calls(page)).shared.length).toBe(1);
    const [shared] = (await calls(page)).shared;
    expect(shared.url).toBe(`${PRODUCTION_ORIGIN}/nearby#tree=r17338`);
  });

  test("a page that only exists on the website opens there, in the browser, rather than inside the app", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await runAsNativeApp(page);
    await page.addInitScript(() => localStorage.setItem("ff-track-v1", "0"));
    await gotoAndWaitForMap(page, "/settings");
    const settingsUrl = page.url();
    await page.locator(".settings-section", { hasText: "Usage data" }).getByRole("link", { name: "Privacy Policy" }).click();
    await expect.poll(async () => (await calls(page)).opened.length).toBe(1);
    expect((await calls(page)).opened[0].url).toBe(`${PRODUCTION_ORIGIN}/terms.html`);
    expect(page.url()).toBe(settingsUrl);
  });

  test("Settings shows the store version with the map data release, and checks the website for newer data", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await runAsNativeApp(page);
    await page.addInitScript(() => localStorage.setItem("ff-track-v1", "0"));
    const manifest = { dataVersion: "v43", files: {} };
    await page.route(`${PRODUCTION_ORIGIN}/data/manifest.json`, (route) => route.fulfill({ json: manifest }));
    await page.route("**/data/manifest.json", (route) => route.fulfill({ json: manifest }));
    await gotoAndWaitForMap(page, "/settings");
    await expect(page.locator("#appVersionDisplay")).toHaveText("1.0.0 (7) · data v43");
    await page.locator("#nativeDataCheckButton").click();
    await expect(page.locator("#nativeDataStatus")).toHaveText("Map data is up to date.");
  });
});
