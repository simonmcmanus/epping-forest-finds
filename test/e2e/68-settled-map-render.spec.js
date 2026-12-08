// @ts-check
// A map screenshot is only a fair comparison if the resting picture depends on where the camera
// ended up, not on the frames it drew on the way. The "You" label and the pin groups both keep
// what they chose last frame so they do not flicker while the map moves; a screenshot has to start
// from a clean slate, or two identical runs land on different labels and groupings by timing alone.
const { test, expect } = require("@playwright/test");
const { setup, settleMapIconsAndDraw, waitForUiToSettle, FIXTURE_TREE } = require("./helpers");

// Chosen so the "You" label has a real choice of side at the desktop and the phone framing alike. The
// label goes beside the dot on the first of right, left, below, above that no pin covers, and the
// phone's pins crowd it: at the old 51.665, 0.045 a pin sat on the phone's dot and only "below" was
// open (and at 51.666, 0.046 nothing was), so every starting side gave the same picture there. Here
// "above" is open as well as the default side, so a label that remembers it paints differently.
const FOREST_LOCATION = { latitude: 51.6665, longitude: 0.0465, accuracy: 10 };

test.use({ geolocation: FOREST_LOCATION, permissions: ["geolocation"] });

// The map as drawn right after the label last sat on `side`, with no clean slate before it.
async function mapAsLastDrawnWithLabelOn(page, side) {
  await page.evaluate((s) => { stopViewportAnimation(); _userLabelSide = s; draw(); }, side);
  const png = await page.locator("#mapCanvas").screenshot({ animations: "disabled" });
  return png.toString("base64");
}

async function settledMap(page) {
  await waitForUiToSettle(page);
  await settleMapIconsAndDraw(page);
  const png = await page.locator("#mapCanvas").screenshot({ animations: "disabled" });
  return png.toString("base64");
}

test.describe("Settled map render", () => {
  test.beforeEach(async ({ page }) => {
    await page.clock.setFixedTime(new Date("2026-06-13T11:00:00Z"));
    await setup(page, "/nearby");
    await page.waitForFunction(() => state.userLocation && !state.userLocation.isDefault && state.trees.length > 0);
    await waitForUiToSettle(page);
    // The same drag the free-pan snapshots make: the map ends beside the "You" dot, among pins.
    const box = await page.locator("#mapCanvas").boundingBox();
    await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.25);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.3, { steps: 6 });
    await page.mouse.up();
    await expect(page.getByRole("button", { name: "Recentre map" })).toBeVisible();
    await page.waitForFunction(() => state.freePan && !markerGroupingPaused() && mapPinFadeOpacity() === 1 && state.panReach != null && walkingRingOpacity() === 0);
  });

  test("the resting map is identical whichever side the You label last sat on", async ({ page }) => {
    const reference = await settledMap(page);
    // Guard the set-up: the label really can sit on a side other than the one a clean slate picks, and
    // that shows. Otherwise the loop below would pass whether or not the settle forgets the side.
    expect(await mapAsLastDrawnWithLabelOn(page, "above") === reference, "an unsettled label on the open side above changes the picture").toBe(false);
    for (const side of ["left", "below", "above", "right"]) {
      await page.evaluate((s) => { _userLabelSide = s; draw(); }, side);
      // base64 strings: a failing toEqual on two raw PNG Buffers spends minutes diffing them.
      expect(await settledMap(page) === reference, `label last on the ${side}`).toBe(true);
    }
  });
});

// The route to a selected place is worked out from a routing graph that loads lazily. A map frozen before it
// lands shows the straight-line walk and no route line, and the camera refit it triggers would be frozen
// mid-move, so the settled picture must wait for it.
test.describe("Settled map render, selected place", () => {
  test.skip(({ isMobile }) => isMobile, "desktop only");

  test("the settled map of a selected place shows its worked-out walking route", async ({ page }) => {
    await page.addInitScript(() => {
      const timer = setInterval(() => {
        if (typeof buildRoutingGraphAsync !== "function") return;
        clearInterval(timer);
        const original = window.buildRoutingGraphAsync;
        window.buildRoutingGraphAsync = (...args) => new Promise((resolve, reject) => {
          const built = original.apply(window, args);
          setTimeout(() => Promise.resolve(built).then(resolve, reject), 6000);
        });
      }, 1);
    });
    await setup(page, "/nearby#tree=" + FIXTURE_TREE.hashKey);
    await expect(page.locator("#inspectorTitle")).toContainText(FIXTURE_TREE.commonName);
    // A real fix, or canGuideToPlaces() is false and the helper would skip the route wait.
    await page.waitForFunction(() => state.userLocation && !state.userLocation.isDefault);
    await settleMapIconsAndDraw(page);
    const outcome = await page.evaluate(() => ({
      chip: document.querySelector('#inspectorBody [data-live-field="distance"] .walk-chip-values')?.textContent || "",
      expected: formatDistance(selectedRouteMetres(selectedCompassTarget())),
      ready: state.routingGraphReady === true,
    }));
    expect(outcome.ready, "the routing graph has landed").toBe(true);
    expect(outcome.chip, "the walk chip shows the routed distance").toContain(outcome.expected);
  });
});
