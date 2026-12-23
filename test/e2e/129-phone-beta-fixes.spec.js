// @ts-check
// Behaviour a phone tester meets: no location prompt on return, a way out of a half-loaded app, honest far-away
// wording, Back after Map setup and from a place, a still compass that stops painting, page zoom off the map, and a
// map that can be driven from the keyboard.
const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, setup, gotoAndWaitForMap, openMapSetup, waitForUiToSettle, waitForFrames, FIXTURE_TREE } = require("./helpers");

const FOREST = { latitude: 51.6585, longitude: 0.0413, accuracy: 10 };
const TRAFALGAR = { latitude: 51.508, longitude: -0.1281, accuracy: 10 };

// A browser whose location permission is still "prompt": every request or watch is a system dialog.
async function stubUnaskedLocation(page) {
  await page.addInitScript(() => {
    window.__forestFindsGeolocationStubbed = true;
    window.__watches = 0;
    navigator.geolocation.getCurrentPosition = (success) => {
      setTimeout(() => success({ coords: { latitude: 51.6585, longitude: 0.0413, accuracy: 10 }, timestamp: Date.now() }), 0);
    };
    navigator.geolocation.watchPosition = () => { window.__watches += 1; return window.__watches; };
    navigator.geolocation.clearWatch = () => {};
    navigator.permissions.query = () => Promise.resolve({ state: "prompt" });
    let visibility = "visible";
    Object.defineProperty(document, "visibilityState", { get: () => visibility, configurable: true });
    window.__setVisibility = (next) => { visibility = next; document.dispatchEvent(new Event("visibilitychange")); };
  });
}

const leaveAndReturn = async (page) => {
  await page.evaluate(() => window.__setVisibility("hidden"));
  await page.evaluate(() => window.__setVisibility("visible"));
  await waitForFrames(page, 3);
};

test.describe("coming back to the app", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test.beforeEach(async ({ page }) => {
    await stubUnaskedLocation(page);
    await mockCowApi(page);
  });

  test("does not ask for location before the question is answered", async ({ page }) => {
    await page.goto("/nearby");
    await expect(page.locator("#consentBanner")).toBeVisible();
    await leaveAndReturn(page);
    expect(await page.evaluate(() => window.__watches)).toBe(0);
  });

  test("does not ask for location after Not now", async ({ page }) => {
    await page.goto("/nearby");
    await page.locator("#consentBannerDecline").click();
    await leaveAndReturn(page);
    expect(await page.evaluate(() => window.__watches)).toBe(0);
  });

  test("picks location up again when it was in use", async ({ page }) => {
    await page.goto("/nearby");
    await page.locator("#consentBannerAccept").click();
    await expect.poll(() => page.evaluate(() => window.__watches)).toBeGreaterThan(0);
    const before = await page.evaluate(() => window.__watches);
    await leaveAndReturn(page);
    await expect.poll(() => page.evaluate(() => window.__watches)).toBeGreaterThan(before);
  });
});

test.describe("when part of the app fails to load", () => {
  test.beforeEach(async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
  });

  for (const script of ["js/native.js", "js/walks.js", "js/app.js"]) {
    test(`a plain reload message shows when ${script} is missing, and Reload recovers`, async ({ page }) => {
      await page.route(`**/${script}*`, (route) => route.abort());
      await page.goto("/nearby");
      const notice = page.getByRole("alert").filter({ hasText: "didn't load" });
      await expect(notice).toBeVisible();
      await page.unroute(`**/${script}*`);
      await notice.getByRole("button", { name: "Reload" }).click();
      await page.waitForFunction(() => typeof state !== "undefined" && state.dataLoaded);
      await expect(notice).toBeHidden();
    });
  }

  test("the message also shows when a script arrives cut short", async ({ page }) => {
    await page.route("**/js/walks.js*", (route) => route.fulfill({ contentType: "text/javascript", body: "function half(" }));
    await page.goto("/nearby");
    await expect(page.getByRole("button", { name: "Reload" })).toBeVisible();
  });

  test("an app that loads shows no such message", async ({ page }) => {
    await gotoAndWaitForMap(page);
    await expect(page.getByRole("button", { name: "Reload" })).toHaveCount(0);
  });
});

test.describe("far from the forest", () => {
  test.use({ geolocation: TRAFALGAR, permissions: ["geolocation"] });

  test.beforeEach(async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
  });

  test("the notice names the town it opened", async ({ page }) => {
    await gotoAndWaitForMap(page);
    await expect(page).toHaveURL(/\/places\/[a-z-]+\/$/);
    const town = await page.evaluate(() => loadedTownBySlug(state.townSlug).name);
    const notice = page.locator("#locationInviteBanner");
    await expect(notice).toContainText(`We're showing you ${town}`);
    await expect(notice).not.toContainText("High Beach");
  });

  test("a walk stop says too far to walk instead of hours", async ({ page }) => {
    await gotoAndWaitForMap(page, "/walks/loughton-pub-crawl");
    await page.waitForFunction(() => loadedWalks() && hasRealLocation());
    await expect(page.locator(".walk-start-line")).toHaveText("Too far to walk");
    await page.getByRole("button", { name: "Start the walk" }).click();
    await expect(page.locator(".walk-travel")).toContainText("Too far to walk");
  });
});

test.describe("Back", () => {
  test("leaves Settings in one press after Map setup is closed", async ({ page }) => {
    await setup(page);
    await page.locator("#settingsToggle").click();
    await expect(page).toHaveURL(/\/settings$/);
    await openMapSetup(page);
    await expect(page.getByRole("dialog", { name: "Map setup" })).toBeVisible();
    await page.getByRole("button", { name: "Close map setup" }).click();
    await expect(page).toHaveURL(/\/settings$/);
    await page.goBack();
    await expect(page).toHaveURL(/\/nearby(\?[^#]*)?$/);
  });

  test("leaves Nearby for the place before it in one press after Map setup is closed", async ({ page }) => {
    await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
    await page.locator("#nearbyToggle").click();
    await expect(page).not.toHaveURL(/#tree=/);
    await openMapSetup(page);
    await page.getByRole("button", { name: "Close map setup" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page).not.toHaveURL(/filter/);
    await page.goBack();
    await expect(page).toHaveURL(new RegExp(`#tree=${FIXTURE_TREE.hashKey}$`));
  });

  test("slides from a place back to the spot that was being browsed", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await skipOnboarding(page);
    await mockCowApi(page);
    await gotoAndWaitForMap(page);
    await page.evaluate(() => {
      focusNearbyOnMapPoint({ longitude: 0.0413, latitude: 51.6585 }, projectLonLat(0.0413, 51.6585));
      pushNearbyAnchorHistory();
    });
    await expect(page).toHaveURL(/#near=/);
    await waitForUiToSettle(page);
    await page.evaluate((key) => { window.location.hash = `tree=${key}`; }, FIXTURE_TREE.hashKey);
    await expect(page.locator("#inspectorBody .tree-detail")).toBeVisible();
    await waitForUiToSettle(page);
    const before = await page.evaluate(() => screenSlideSeq());
    await page.goBack();
    await expect(page).toHaveURL(/#near=/);
    await expect(page.locator("#inspectorBody .tree-detail")).toHaveCount(0);
    expect(await page.evaluate(() => screenSlideSeq())).toBeGreaterThan(before);
  });
});

test.describe("a phone lying still", () => {
  test.use({ geolocation: FOREST, permissions: ["geolocation"] });

  test("stops repainting the map while the compass repeats itself", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await page.addInitScript(() => {
      window.__overlayPaints = 0;
      const clear = CanvasRenderingContext2D.prototype.clearRect;
      CanvasRenderingContext2D.prototype.clearRect = function (...args) {
        if (this.canvas.id === "overlayCanvas") window.__overlayPaints += 1;
        return clear.apply(this, args);
      };
    });
    await gotoAndWaitForMap(page);
    await page.waitForFunction(() => hasRealLocation());
    await page.evaluate(() => {
      window.__sensor = setInterval(() => window.dispatchEvent(new DeviceOrientationEvent("deviceorientationabsolute", {
        alpha: 270, beta: 5, gamma: 0, absolute: true,
      })), 30);
    });
    await page.waitForFunction(() => Number.isFinite(state.compassHeading));
    const paintsOver = async () => {
      await page.evaluate(() => { window.__overlayPaints = 0; });
      await waitForFrames(page, 40);
      return page.evaluate(() => window.__overlayPaints);
    };
    await expect.poll(paintsOver, { timeout: 15_000 }).toBeLessThan(5);
    // A turn still moves the map.
    await page.evaluate(() => {
      clearInterval(window.__sensor);
      window.__overlayPaints = 0;
      window.__sensor = setInterval(() => window.dispatchEvent(new DeviceOrientationEvent("deviceorientationabsolute", {
        alpha: 180, beta: 5, gamma: 0, absolute: true,
      })), 30);
    });
    await waitForFrames(page, 40);
    expect(await page.evaluate(() => window.__overlayPaints)).toBeGreaterThan(5);
  });
});

test.describe("pinch and keys @desktop", () => {
  test.use({ hasTouch: true });

  // Whether the app cancels the browser's own page zoom for this gesture on this element.
  const zoomCancelled = (page, selector) => page.evaluate((target) => {
    const el = document.querySelector(target);
    const touches = [1, 2].map((id) => new Touch({ identifier: id, target: el, clientX: 40 * id, clientY: 40 }));
    const pinch = new TouchEvent("touchmove", { touches, bubbles: true, cancelable: true });
    const wheel = new WheelEvent("wheel", { deltaY: -10, ctrlKey: true, bubbles: true, cancelable: true });
    el.dispatchEvent(pinch);
    el.dispatchEvent(wheel);
    return { pinch: pinch.defaultPrevented, wheel: wheel.defaultPrevented };
  }, selector);

  test("the page can be pinch zoomed over the panel but not over the map", async ({ page }) => {
    await setup(page);
    expect(await zoomCancelled(page, "#inspectorBody")).toEqual({ pinch: false, wheel: false });
    expect(await zoomCancelled(page, "#mapCanvas")).toEqual({ pinch: true, wheel: true });
  });

  test("the direction arrow is read out", async ({ page }) => {
    await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
    await page.evaluate(() => { els.compassArrow.hidden = false; });
    await expect(page.getByRole("img", { name: "Direction to selected location" })).toBeVisible();
  });

  test("arrow keys move the map and plus and minus resize the search area", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await gotoAndWaitForMap(page);
    const map = page.getByRole("application", { name: /map of veteran trees/i });
    await map.focus();
    await expect(map).toBeFocused();
    const radius = () => page.evaluate(() => state.walkingDistanceMinutes);
    const before = await radius();
    await page.keyboard.press("-");
    await expect.poll(radius).toBeGreaterThan(before);
    const widened = await radius();
    await page.keyboard.press("+");
    await expect.poll(radius).toBeLessThan(widened);
    await waitForUiToSettle(page);
    const tx = () => page.evaluate(() => state.viewport.tx);
    const from = await tx();
    await page.keyboard.press("ArrowRight");
    await expect.poll(tx).toBeLessThan(from);
    await expect(page.getByRole("button", { name: "Recentre map" })).toBeVisible();
    // Once panned, plus zooms the map itself rather than the search area.
    const scale = await page.evaluate(() => state.viewport.scale);
    await page.keyboard.press("+");
    await expect.poll(() => page.evaluate(() => state.viewport.scale)).toBeGreaterThan(scale);
  });
});

test("a departure's line name is shown in full @desktop", async ({ page }) => {
  await skipOnboarding(page);
  await mockCowApi(page);
  await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
  await expect(page.locator("#inspectorBody .tree-detail")).toBeVisible();
  // Any open panel will do as the host of the departures block; the answer is a stubbed station board.
  await page.evaluate(() => {
    window.fetchTransportDeparturesData = async () => ({ departures: [
      { line: "Central", direction: "Ealing Broadway via Newbury Park", minutesAway: 4 },
      { line: "397", direction: "Debden Broadway", due: true },
    ] });
    return loadTransportDepartures(state.selected.item);
  });
  const lines = page.locator(".departure-line");
  await expect(lines).toHaveText(["Central", "397"]);
  expect(await lines.evaluateAll((els) => els.filter((el) => el.scrollWidth > el.clientWidth).map((el) => el.textContent))).toEqual([]);
});
