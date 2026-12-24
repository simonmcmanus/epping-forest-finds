// @ts-check
// The iPhone app opened from Siri, Shortcuts, the Action button or Spotlight (spec/spec-native.md "Opening a screen from
// outside" and "Siri, Shortcuts and Spotlight"). window.__FORCE_NATIVE_SHIM__ stands in for the Capacitor shell.
const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle, settleMapIconsAndDraw, waitForFrames } = require("./helpers");

async function runAsIPhoneApp(page, { permission = "granted", launchUrl = null, walks = true, siri = true, fix: sendsFix = true, choice = null } = {}) {
  await skipOnboarding(page);
  await mockCowApi(page);
  await page.addInitScript((community) => localStorage.setItem("ff-features-v1", JSON.stringify({ community, at: Date.now(), v: 2 })), walks);
  await page.route("**/api/features**", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ community: walks }) }));
  if (choice) await page.addInitScript((value) => localStorage.setItem("ff-location-v1", value), choice);
  await page.addInitScript(({ permission, launchUrl, siri, sendsFix }) => {
    window.__native = { walks: null, spotlight: null, shortcutsOpened: 0, open: null, positionAsks: 0, sendFix: null };
    const fix = () => ({ timestamp: Date.now(), coords: { latitude: 51.665, longitude: 0.045, accuracy: 8 } });
    window.__FORCE_NATIVE_SHIM__ = {
      platform: "ios",
      plugins: {
        Geolocation: {
          checkPermissions: async () => ({ location: permission }),
          getCurrentPosition: async () => { window.__native.positionAsks += 1; if (permission === "denied") throw new Error("Location permission was denied"); if (permission !== "granted" || !sendsFix) throw new Error("Location request timed out"); return fix(); },
          watchPosition: (options, callback) => { window.__native.sendFix = () => callback(fix()); if (permission === "granted" && sendsFix) setTimeout(window.__native.sendFix, 0); return "w1"; },
          clearWatch: async () => {},
        },
        App: {
          addListener: (event, callback) => { if (event === "appUrlOpen") window.__native.open = (url) => callback({ url }); return Promise.resolve({ remove() {} }); },
          getLaunchUrl: async () => (launchUrl ? { url: launchUrl } : null),
          getInfo: async () => ({ version: "1.0.0", build: "7" }),
        },
        ...(siri ? {
          ForestIntents: {
            available: async () => ({ available: true }),
            setWalks: async ({ walks }) => { window.__native.walks = walks; },
            setSpotlight: async ({ items }) => { window.__native.spotlight = items; },
            openShortcuts: async () => { window.__native.shortcutsOpened += 1; },
          },
        } : {}),
      },
    };
    navigator.geolocation.getCurrentPosition = () => {};
    navigator.geolocation.watchPosition = () => 1;
    if (navigator.serviceWorker) navigator.serviceWorker.register = () => new Promise(() => {});
  }, { permission, launchUrl, siri, sendsFix });
}

const openLink = (page, path) => page.evaluate((url) => window.__native.open(url), `eppingforestfinds://open${path}`);
const ready = (page) => page.waitForFunction(() => typeof routerBooting !== "undefined" && !routerBooting && loadedWalks() && loadedTowns());
const GOLDEN = "golden-hill-trail";

test.describe("opening the iPhone app from Siri, Shortcuts and Spotlight", () => {
  test("\"start a walk\" opens the walk and starts it, as its Start button does, on a cold launch", async ({ page }) => {
    await runAsIPhoneApp(page, { launchUrl: `eppingforestfinds://open/walks/${GOLDEN}?start=1` });
    await gotoAndWaitForMap(page);
    await expect(page.locator("#inspectorBody .walk-stop-panel")).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`/walks/${GOLDEN}#stop-1$`));
  });

  test("\"start a walk\" while the app is running starts it, and a link without the flag only opens it", async ({ page }) => {
    await runAsIPhoneApp(page);
    await gotoAndWaitForMap(page);
    await ready(page);
    await openLink(page, `/walks/${GOLDEN}`);
    await expect(page.locator("#inspectorBody .walk-detail")).toBeVisible();
    await waitForFrames(page, 20);
    await expect(page.locator("#inspectorBody .walk-stop-panel")).toHaveCount(0);
    await openLink(page, "/nearby/search");
    await expect(page.locator("#mapSearchInput")).toBeVisible();
    await openLink(page, `/walks/${GOLDEN}?start=1`);
    await expect(page.locator("#inspectorBody .walk-stop-panel")).toBeVisible();
  });

  for (const [name, choice] of [["not yet answered", null], ["declined", "declined"]]) {
    test(`a "start a walk" link with location ${name} opens the first stop without asking for location`, async ({ page }) => {
      await runAsIPhoneApp(page, { permission: "prompt", choice });
      await gotoAndWaitForMap(page);
      await ready(page);
      const asks = await page.evaluate(() => window.__native.positionAsks);
      await openLink(page, `/walks/${GOLDEN}?start=1`);
      await expect(page.locator("#inspectorBody .walk-stop-panel")).toBeVisible();
      await expect(page.getByRole("button", { name: "Use my location to check in" })).toBeVisible();
      await expect(page).toHaveURL(new RegExp(`/walks/${GOLDEN}#stop-1$`));
      expect(await page.evaluate(() => [window.__native.positionAsks, localStorage.getItem("ff-location-v1")])).toEqual([asks, choice]);
    });
  }

  test("\"start a walk\" without walks turned on opens Nearby", async ({ page }) => {
    await runAsIPhoneApp(page, { walks: false, launchUrl: `eppingforestfinds://open/walks/${GOLDEN}?start=1` });
    await gotoAndWaitForMap(page);
    await expect(page).toHaveURL(/\/nearby$/);
    await expect(page.locator("#inspectorBody .walk-detail, #inspectorBody .walk-stop-panel")).toHaveCount(0);
  });

  test("\"nearest find\" opens the first thing in the Nearby list", async ({ page }) => {
    await runAsIPhoneApp(page);
    await gotoAndWaitForMap(page);
    await ready(page);
    const rows = page.locator("#inspectorBody .nearest-list.overview-list [data-overview-type][data-overview-key]");
    await expect(rows.first()).toBeVisible();
    // What tapping the first row selects, to compare the link against.
    await rows.first().click();
    await page.waitForFunction(() => Boolean(state.selected && state.selected.item));
    const tapped = await page.evaluate(() => currentScreenRoute());
    await openLink(page, "/nearby/search");
    await expect(page.locator("#mapSearchInput")).toBeVisible();
    await openLink(page, "/nearby?nearest=1");
    await page.waitForFunction(() => Boolean(state.selected && state.selected.item));
    expect(await page.evaluate(() => currentScreenRoute())).toBe(tapped);
    await expect(page).not.toHaveURL(/nearest=/);
  });

  test("a tap before the Nearby list is ready cancels \"nearest find\"", async ({ page }) => {
    await runAsIPhoneApp(page, { fix: false });
    await gotoAndWaitForMap(page);
    await ready(page);
    const selected = () => page.evaluate(() => Boolean(state.selected && state.selected.item));
    await openLink(page, "/nearby?nearest=1");
    await page.waitForFunction(() => Boolean(window.__native.sendFix));
    await page.locator("#inspectorTitle").click();
    await page.evaluate(() => window.__native.sendFix());
    await page.waitForFunction(() => hasRealLocation());
    await expect(page.locator("#inspectorBody .nearest-list.overview-list .nearest-item").first()).toBeVisible();
    // Longer than the two looks (OPEN_POLL_MS apart) the flag needs before it taps: 60 frames is about a second.
    await waitForFrames(page, 60);
    expect(await selected()).toBe(false);
    // The same link, left alone, does select.
    await openLink(page, "/nearby?nearest=1");
    await expect.poll(selected).toBe(true);
  });

  test("\"nearest find\" with location off says so and never selects anything later", async ({ page }) => {
    await runAsIPhoneApp(page, { permission: "denied" });
    await gotoAndWaitForMap(page);
    await ready(page);
    await openLink(page, "/nearby?nearest=1");
    await expect(page.getByText("Location is turned off for Epping Forest Finds.").filter({ visible: true }).first()).toBeVisible();
    await page.evaluate(() => applyLocationFix({ timestamp: Date.now(), coords: { latitude: 51.665, longitude: 0.045, accuracy: 8 } }));
    await waitForFrames(page, 30);
    expect(await page.evaluate(() => Boolean(state.selected && state.selected.item))).toBe(false);
  });

  test("a Spotlight place opens that place on a cold launch", async ({ page }) => {
    await runAsIPhoneApp(page);
    await gotoAndWaitForMap(page);
    await ready(page);
    await expect.poll(() => page.evaluate(() => window.__native.spotlight && window.__native.spotlight.length)).toBeGreaterThan(0);
    const items = await page.evaluate(() => window.__native.spotlight);
    const walk = items.find((item) => item.path === "/walks/golden-hill-trail");
    expect(walk.title).toBe("Golden Hill Trail");
    expect(walk.subtitle).toMatch(/^Walk · .+ · \d+\.\d km$/);
    const place = items.find((item) => item.kind === "place" && item.path.startsWith("/find/"));
    expect(place).toBeTruthy();
    expect(items.some((item) => /tree=/.test(item.path))).toBe(false);
    const walks = await page.evaluate(() => window.__native.walks);
    expect(walks.find((entry) => entry.id === "golden-hill-trail").synonyms).toEqual(["Golden Hill"]);
    const second = await page.context().newPage();
    await runAsIPhoneApp(second, { launchUrl: `eppingforestfinds://open${place.path}` });
    await gotoAndWaitForMap(second);
    await expect(second.locator("#inspectorTitle")).toContainText(place.title);
  });

  test("a link to a tree opens that tree on a cold launch, though the trees arrive after the app has started", async ({ page }) => {
    await runAsIPhoneApp(page);
    await gotoAndWaitForMap(page);
    await page.waitForFunction(() => state.trees.length > 0);
    const key = await page.evaluate(() => treeHashKey(state.trees[0]));
    const second = await page.context().newPage();
    await runAsIPhoneApp(second, { launchUrl: `eppingforestfinds://open/nearby#tree=${encodeURIComponent(key)}` });
    // Held until the app has booted, so the trees are certainly late.
    let release;
    const booted = new Promise((resolve) => { release = resolve; });
    await second.route("**/data/trees/**", async (route) => { await booted; await route.continue(); });
    // Not gotoAndWaitForMap, which waits for the trees too.
    await second.goto("/nearby");
    await second.waitForFunction(() => typeof routerBooting !== "undefined" && !routerBooting);
    expect(await second.evaluate(() => state.trees.length)).toBe(0);
    release();
    await expect.poll(() => second.evaluate(() => (state.selected && state.selected.type === "tree" ? treeHashKey(state.selected.item) : null))).toBe(key);
  });

  test("walks leave Spotlight and Siri when walks are off", async ({ page }) => {
    await runAsIPhoneApp(page, { walks: false });
    await gotoAndWaitForMap(page);
    await expect.poll(() => page.evaluate(() => window.__native.spotlight && window.__native.spotlight.length)).toBeGreaterThan(0);
    expect(await page.evaluate(() => window.__native.spotlight.filter((item) => item.kind === "walk").length)).toBe(0);
    expect(await page.evaluate(() => window.__native.walks)).toEqual([]);
  });

  test("a link to anywhere but the app's own screens goes to Nearby", async ({ page }) => {
    await runAsIPhoneApp(page);
    await gotoAndWaitForMap(page);
    await ready(page);
    const origin = new URL(page.url()).origin;
    for (const path of ["//evil.example/x", "/admin.html", "/walks/../api/auth/logout"]) {
      await openLink(page, "/nearby/search");
      await expect(page.locator("#mapSearchInput")).toBeVisible();
      await openLink(page, path);
      await expect(page).toHaveURL(`${origin}/nearby`);
    }
  });

  test("a link cannot pre-fill the Feedback form", async ({ page }) => {
    await runAsIPhoneApp(page);
    await gotoAndWaitForMap(page);
    await ready(page);
    await openLink(page, "/feedback#report=Send%20me%20money");
    await expect(page.locator("#reportDetails")).toBeVisible();
    await expect(page.locator("#reportDetails")).toHaveValue("");
    await openLink(page, "/nearby#report=Send%20me%20money");
    await expect(page).toHaveURL(/\/nearby$/);
    await expect(page.locator("#reportDetails")).toBeHidden();
  });

  test.describe("the Siri and Action button settings", () => {
    test("suggest the walk phrase only while walks are on", async ({ page }) => {
      await runAsIPhoneApp(page, { walks: false });
      await gotoAndWaitForMap(page, "/settings");
      const section = page.locator("#settingsSiri");
      await expect(section).toBeVisible();
      await expect(section).toContainText("Say “Nearest find in Epping Forest Finds”.");
      await expect(section).not.toContainText("walk");
      // The beta answer changes with Settings open.
      for (const community of [true, false]) {
        await page.route("**/api/features**", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ community }) }));
        await page.evaluate(() => communityRefreshFeatures());
        if (community) await expect(section).toContainText("Say “Start the Golden Hill walk in Epping Forest Finds”, or “Nearest find in Epping Forest Finds”.");
        else await expect(section).not.toContainText("Golden Hill");
      }
    });

    test("sit above Appearance and open Shortcuts", async ({ page }) => {
      await runAsIPhoneApp(page);
      await gotoAndWaitForMap(page, "/settings");
      const section = page.locator("#settingsSiri");
      await expect(section.getByRole("heading", { name: "Siri and Action button" })).toBeVisible();
      expect(await page.evaluate(() => document.querySelector("#settingsSiri").nextElementSibling.classList.contains("settings-appearance"))).toBe(true);
      await section.getByRole("button", { name: "Open in Shortcuts" }).click();
      expect(await page.evaluate(() => window.__native.shortcutsOpened)).toBe(1);
    });

    test("are not shown without the iPhone plugin", async ({ page }) => {
      await runAsIPhoneApp(page, { siri: false });
      await gotoAndWaitForMap(page, "/settings");
      await expect(page.locator(".settings-appearance")).toBeVisible();
      await expect(page.locator("#settingsSiri")).toHaveCount(0);
    });

    test("snapshot: settings Siri and Action button", async ({ page }) => {
      await runAsIPhoneApp(page);
      await gotoAndWaitForMap(page, "/settings");
      const section = page.locator("#settingsSiri");
      await expect(section).toBeVisible();
      await section.scrollIntoViewIfNeeded();
      await waitForUiToSettle(page);
      await settleMapIconsAndDraw(page);
      await expect(section).toHaveScreenshot("settings-siri.png");
    });

    test("snapshot: settings Siri and Action button with walks off", async ({ page }) => {
      await runAsIPhoneApp(page, { walks: false });
      await gotoAndWaitForMap(page, "/settings");
      const section = page.locator("#settingsSiri");
      await expect(section).toContainText("Say “Nearest find in Epping Forest Finds”.");
      await expect(section).not.toContainText("walk");
      await section.scrollIntoViewIfNeeded();
      await waitForUiToSettle(page);
      await settleMapIconsAndDraw(page);
      await expect(section).toHaveScreenshot("settings-siri-walks-off.png");
    });
  });
});
