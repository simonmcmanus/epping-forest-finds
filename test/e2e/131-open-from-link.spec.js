// @ts-check
// A link that opens the iPhone app lands on its screen (spec/spec-native.md "Opening a screen from outside" and "Universal
// links (iOS)"). window.__FORCE_NATIVE_SHIM__ stands in for the Capacitor shell.
const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForFrames } = require("./helpers");

async function runAsIPhoneApp(page, { permission = "granted", launchUrl = null, walks = true } = {}) {
  await skipOnboarding(page);
  await mockCowApi(page);
  await page.addInitScript((community) => localStorage.setItem("ff-features-v1", JSON.stringify({ community, at: Date.now(), v: 2 })), walks);
  await page.route("**/api/features**", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ community: walks }) }));
  await page.addInitScript(({ permission, launchUrl }) => {
    window.__native = { open: null };
    const fix = () => ({ timestamp: Date.now(), coords: { latitude: 51.665, longitude: 0.045, accuracy: 8 } });
    window.__FORCE_NATIVE_SHIM__ = {
      platform: "ios",
      plugins: {
        Geolocation: {
          checkPermissions: async () => ({ location: permission }),
          getCurrentPosition: async () => { if (permission === "denied") throw new Error("Location permission was denied"); return fix(); },
          watchPosition: (options, callback) => { if (permission !== "denied") setTimeout(() => callback(fix()), 0); return "w1"; },
          clearWatch: async () => {},
        },
        App: {
          addListener: (event, callback) => { if (event === "appUrlOpen") window.__native.open = (url) => callback({ url }); return Promise.resolve({ remove() {} }); },
          getLaunchUrl: async () => (launchUrl ? { url: launchUrl } : null),
          getInfo: async () => ({ version: "1.0.0", build: "7" }),
        },
      },
    };
    navigator.geolocation.getCurrentPosition = () => {};
    navigator.geolocation.watchPosition = () => 1;
    if (navigator.serviceWorker) navigator.serviceWorker.register = () => new Promise(() => {});
  }, { permission, launchUrl });
}

const ready = (page) => page.waitForFunction(() => typeof routerBooting !== "undefined" && !routerBooting && loadedWalks() && loadedTowns());

test.describe("opening the iPhone app from a link", () => {
  const WEB = "https://www.eppingforestfinds.uk";
  const openWebLink = (page, path) => page.evaluate((url) => window.__native.open(url), `${WEB}${path}`);
  // A tree and a place as the app itself would share them.
  const shareable = (page) => page.evaluate(() => {
    const link = (type, item) => {
      const route = SELECTION_ROUTES.find((entry) => entry.type === type);
      return `/nearby#${routeParam(route.param, route.toKey(item))}`;
    };
    const place = state.landmarks.find((item) => item.name && !item.plaqueSlug);
    return { tree: link("tree", state.trees[0]), place: link("landmark", place), placeName: place.name };
  });
  const selected = (page) => page.evaluate(() => {
    if (!state.selected) return null;
    const route = SELECTION_ROUTES.find((entry) => entry.type === state.selected.type);
    return `/nearby#${routeParam(route.param, route.toKey(state.selected.item))}`;
  });

  test("a shared tree or place link lands on that tree or place while the app is running", async ({ page }) => {
    await runAsIPhoneApp(page);
    await gotoAndWaitForMap(page);
    await ready(page);
    const links = await shareable(page);
    await openWebLink(page, links.tree);
    await expect.poll(() => selected(page)).toBe(links.tree);
    await openWebLink(page, links.place);
    await expect.poll(() => selected(page)).toBe(links.place);
    await expect(page.locator("#inspectorTitle")).toContainText(links.placeName);
  });

  test("a shared tree or place link lands on that tree or place on a cold launch", async ({ page }) => {
    await runAsIPhoneApp(page);
    await gotoAndWaitForMap(page);
    await ready(page);
    const links = await shareable(page);
    for (const path of [links.tree, links.place]) {
      const app = await page.context().newPage();
      await runAsIPhoneApp(app, { launchUrl: `${WEB}${path}` });
      await gotoAndWaitForMap(app);
      await expect.poll(() => selected(app)).toBe(path);
      await app.close();
    }
  });
});
