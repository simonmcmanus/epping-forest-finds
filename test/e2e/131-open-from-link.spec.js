// @ts-check
// A link that opens the iPhone app lands on its screen (spec/spec-native.md "Opening a screen from outside" and "Universal
// links (iOS)"). window.__FORCE_NATIVE_SHIM__ stands in for the Capacitor shell.
const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForFrames } = require("./helpers");

async function runAsIPhoneApp(page, { permission = "granted", launchUrl = null, walks = true, holdBootFix = false, choice = null } = {}) {
  await skipOnboarding(page);
  await mockCowApi(page);
  await page.addInitScript((community) => localStorage.setItem("ff-features-v1", JSON.stringify({ community, at: Date.now(), v: 2 })), walks);
  await page.route("**/api/features**", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ community: walks }) }));
  if (choice) await page.addInitScript((value) => localStorage.setItem("ff-location-v1", value), choice);
  await page.addInitScript(({ permission, launchUrl, holdBootFix }) => {
    // Every call that would raise the system location prompt, or follow the reader. holdBootFix keeps boot waiting on
    // its first fix until releaseBoot().
    window.__native = { open: null, positionAsks: 0, releaseBoot: () => {} };
    const booted = holdBootFix ? new Promise((resolve) => { window.__native.releaseBoot = resolve; }) : null;
    const fix = () => ({ timestamp: Date.now(), coords: { latitude: 51.665, longitude: 0.045, accuracy: 8 } });
    window.__FORCE_NATIVE_SHIM__ = {
      platform: "ios",
      plugins: {
        Geolocation: {
          checkPermissions: async () => ({ location: permission }),
          getCurrentPosition: async () => { window.__native.positionAsks += 1; await booted; if (permission === "denied") throw new Error("Location permission was denied"); if (permission !== "granted") throw new Error("Location request timed out"); return fix(); },
          watchPosition: (options, callback) => { window.__native.positionAsks += 1; if (permission === "granted") setTimeout(() => callback(fix()), 0); return "w1"; },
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
  }, { permission, launchUrl, holdBootFix });
}

const ready = (page) => page.waitForFunction(() => typeof routerBooting !== "undefined" && !routerBooting && loadedWalks() && loadedTowns());

test.describe("opening the iPhone app from a link", () => {
  test("a trail sign's link opens its walk, still marked as arriving from the sign", async ({ page }) => {
    await runAsIPhoneApp(page);
    await gotoAndWaitForMap(page);
    await ready(page);
    await openLink(page, `/sign/${GOLDEN}`);
    await expect(page.locator("#inspectorBody .walk-detail")).toBeVisible();
    // Only an arrival from a sign gets the welcome card; the address then drops from=sign.
    await expect(page.locator("#signWelcomeBanner")).toContainText("You're at the start");
    await expect(page).toHaveURL(new RegExp(`/walks/${GOLDEN}$`));
  });

  const GOLDEN = "golden-hill-trail";
  const openLink = (page, path) => page.evaluate((url) => window.__native.open(url), `eppingforestfinds://open${path}`);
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

  // A tree in a town's own file, which is only fetched once the link asks for it: the file is held until the link is in.
  async function holdTownTree(page) {
    const tree = { id: "gla:1", kind: "ordinary", lat: 51.63205, lon: 0.00952, towns: ["chingford"], species: { latin: "Acer campestre", common: "Field Maple" }, attributes: {} };
    let release;
    const released = new Promise((resolve) => { release = resolve; });
    await page.route(/\/data\/town-trees\//, async (route) => {
      if (route.request().url().endsWith("index.json")) {
        return route.fulfill({ json: { version: 1, sources: [], towns: {}, chunks: [{ key: "lat5163_lon0", count: 1, file: "chunk-lat5163_lon0.json" }] } });
      }
      await released;
      return route.fulfill({ json: { trees: [tree] } });
    });
    return release;
  }
  const TOWN_TREE = "/nearby#towntree=lat5163_lon0~gla:1";
  // The reader taps Explore before boot has finished.
  async function tapWhileBooting(page) {
    await page.waitForFunction(() => state.dataLoaded && routerBooting);
    await page.locator("#nearbyToggle").click();
    await page.evaluate(() => window.__native.releaseBoot());
    await ready(page);
  }

  for (const cold of [true, false]) {
    test(`a town tree link opens the tree after a tap during loading, ${cold ? "on a cold launch" : "while the app is running"}`, async ({ page }) => {
      await runAsIPhoneApp(page, { holdBootFix: true, launchUrl: cold ? `${WEB}${TOWN_TREE}` : null });
      const release = await holdTownTree(page);
      try {
        await page.goto("/nearby");
        await tapWhileBooting(page);
        if (!cold) await openWebLink(page, TOWN_TREE);
        await expect(page).toHaveURL(/#towntree=/);
      } finally {
        release();
      }
      await expect(page.locator("#inspectorTitle")).toHaveText("Field Maple");
    });
  }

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

  // The app's cold launch starts on the bare Nearby screen, so the first-load entrance has begun by the time the link is handed over.
  test.describe("with motion allowed", () => {
    test.use({ contextOptions: { reducedMotion: "no-preference" } });

    test("a link on a cold launch shows its target without the first-load entrance over it", async ({ page }) => {
      await runAsIPhoneApp(page, { launchUrl: `${WEB}/walks/${GOLDEN}` });
      // Long enough that the entrance could not have ended by itself.
      await page.addInitScript(() => {
        new MutationObserver((_, observer) => {
          if (!document.head) return;
          const style = document.createElement("style");
          style.textContent = ":root{--motion-entrance:60000ms !important;--motion-screen:20000ms !important}";
          document.head.prepend(style);
          observer.disconnect();
        }).observe(document, { childList: true, subtree: true });
      });
      await page.goto("/nearby");
      await expect(page.locator("#inspectorBody .walk-detail")).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.dataset.entrance)).toBe("done");
    });
  });
});
