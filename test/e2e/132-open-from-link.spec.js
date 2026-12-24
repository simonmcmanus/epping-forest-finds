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

const openLink = (page, path) => page.evaluate((url) => window.__native.open(url), `eppingforestfinds://open${path}`);
const ready = (page) => page.waitForFunction(() => typeof routerBooting !== "undefined" && !routerBooting && loadedWalks() && loadedTowns());
const GOLDEN = "golden-hill-trail";

test.describe("opening the iPhone app from a link", () => {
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
    const first = page.locator("#inspectorBody .nearest-list.overview-list .nearest-item").first();
    await expect(first).toBeVisible();
    await openLink(page, "/nearby/search");
    await expect(page.locator("#mapSearchInput")).toBeVisible();
    await openLink(page, "/nearby?nearest=1");
    await page.waitForFunction(() => Boolean(state.selected && state.selected.item));
    await expect(page).not.toHaveURL(/nearest=/);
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

  test("a trail sign's link opens its walk, still marked as arriving from the sign", async ({ page }) => {
    await runAsIPhoneApp(page);
    await gotoAndWaitForMap(page);
    await ready(page);
    await openLink(page, `/sign/${GOLDEN}`);
    await expect(page.locator("#inspectorBody .walk-detail")).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`/walks/${GOLDEN}\\?from=sign$`));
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
});
