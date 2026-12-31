// @ts-check
// A reader who shrinks the panel to see more of the map gets it back at its default size as soon as
// they pick a place or change screen, so what they chose is never left behind a sliver of panel.
const { test, expect } = require("@playwright/test");
const { setup, waitForUiToSettle, tapCanvasPoint, FIXTURE_TREE, openMapSetup } = require("./helpers");

test.use({
  geolocation: { latitude: 51.665, longitude: 0.045, accuracy: 10 },
  permissions: ["geolocation"],
  viewport: { width: 390, height: 844 },
});

const inspector = (page) => page.locator("#inspector");
const heightOf = async (page) => (await inspector(page).boundingBox())?.height ?? 0;

/** Drags the sheet's own handle down to its smallest, as a reader does to see the map. */
async function shrinkPanel(page) {
  const handle = await page.locator("#inspectorDragHandle").boundingBox();
  if (!handle) throw new Error("drag handle is not on screen");
  const x = handle.x + handle.width / 2;
  const y = handle.y + handle.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + 200, { steps: 8 });
  await page.mouse.move(x, y + 600, { steps: 8 });
  await page.mouse.up();
  await waitForUiToSettle(page);
}

async function expectDefaultSize(page, defaultHeight) {
  await expect.poll(() => heightOf(page), { message: "the panel is back at its default size" })
    .toBeGreaterThan(defaultHeight - 4);
  await expect.poll(() => heightOf(page)).toBeLessThan(defaultHeight + 4);
  await expect(inspector(page)).not.toHaveClass(/minimized/);
  await expect(page.locator("#inspectorBody")).toBeVisible();
}

test.describe("Panel springs back to its default size", () => {
  let defaultHeight = 0;

  test.beforeEach(async ({ page }) => {
    await setup(page, "/nearby");
    await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
    await waitForUiToSettle(page);
    defaultHeight = await heightOf(page);
    await shrinkPanel(page);
    expect(await heightOf(page), "the panel was shrunk").toBeLessThan(defaultHeight - 100);
  });

  for (const [name, selector, url] of [
    ["Search", "#searchToggle", /\/nearby\/search$/],
    ["Community", "#reportToggle", /\/community/],
    ["Settings", "#settingsToggle", /\/settings/],
  ]) {
    test(`opening ${name} from the nav returns the panel to its default size`, async ({ page }) => {
      await page.locator(selector).click();
      await expect(page).toHaveURL(url);
      await expectDefaultSize(page, defaultHeight);
    });
  }

  test("returning to Nearby from another screen returns the panel to its default size", async ({ page }) => {
    await page.locator("#settingsToggle").click();
    await expectDefaultSize(page, defaultHeight);
    await shrinkPanel(page);
    await page.locator("#nearbyToggle").click();
    await expect(page.locator("#inspectorTitle")).toHaveText("Epping Forest Finds");
    // That tap is Explore, which folds a phone's panel: it is at its default size when opened again.
    await expect(inspector(page)).toHaveClass(/minimized/);
    await page.locator("#inspectorDragHandle").click();
    await expectDefaultSize(page, defaultHeight);
  });

  test("going back to an earlier screen returns the panel to its default size", async ({ page }) => {
    await page.locator("#settingsToggle").click();
    await expectDefaultSize(page, defaultHeight);
    await shrinkPanel(page);
    await page.goBack();
    await expect(page.locator("#inspectorTitle")).toHaveText("Epping Forest Finds");
    await expectDefaultSize(page, defaultHeight);
  });

  test("picking a place from the Nearby list returns the panel to its default size", async ({ page }) => {
    await page.locator("#inspectorBody .nearest-item").first().click();
    await expect(page.locator("#inspectorTitle")).not.toHaveText("Epping Forest");
    await expectDefaultSize(page, defaultHeight);
  });

  test("picking a search result returns the panel to its default size", async ({ page }) => {
    await page.locator("#searchToggle").click();
    await expectDefaultSize(page, defaultHeight);
    await page.fill("#mapSearchInput", "oak");
    const result = page.locator("#mapSearchResults .nearest-item").first();
    await expect(result).toBeVisible();
    await shrinkPanel(page);
    await result.click();
    await expect(page.locator("#inspectorTitle")).not.toHaveText("Search");
    await expectDefaultSize(page, defaultHeight);
  });

  test("tapping a place on the map returns the panel to its default size", async ({ page }) => {
    // A single pin that is clear of the shrunken sheet.
    const target = await page.evaluate(() => {
      stopViewportAnimation();
      const sheetTop = els.inspector.getBoundingClientRect().top;
      const canvasTop = els.canvas.getBoundingClientRect().top;
      const markers = buildMapMarkers(activeIconLookup(), worldToScreen);
      const pin = markers.find((marker) => marker.items.length === 1
        && (canvasTop + marker.screenPt.y / pixelRatio()) < sheetTop - 40
        && marker.screenPt.y > 80 && marker.screenPt.x > 40);
      return pin ? { x: pin.screenPt.x, y: pin.screenPt.y } : null;
    });
    expect(target, "a single pin is visible above the shrunken sheet").not.toBeNull();
    await tapCanvasPoint(page, target);
    await expect(page.locator("#inspectorTitle")).not.toHaveText("Epping Forest");
    await expectDefaultSize(page, defaultHeight);
  });

  test("a hidden panel is brought back by a list pick, once, with the place in view", async ({ page }) => {
    await page.evaluate(() => setInspectorMinimized(true));
    await expect(inspector(page)).toHaveClass(/minimized/);
    const key = await page.evaluate(() => {
      const button = document.querySelector("#inspectorBody .nearest-item");
      return { type: button.dataset.overviewType, key: button.dataset.overviewKey };
    });
    await page.evaluate(({ type, key: hashKey }) => focusOverviewItem(type, hashKey), key);
    await expectDefaultSize(page, defaultHeight);
    await waitForUiToSettle(page);
    expect(await inspector(page).evaluate((el) => el.classList.contains("minimized"))).toBe(false);
    const visible = await page.evaluate(() => {
      const rect = bestVisibleCanvasRect();
      const point = worldToScreen(selectedCompassTarget().point);
      return point.x >= rect.x && point.x <= rect.x + rect.width && point.y >= rect.y && point.y <= rect.y + rect.height;
    });
    expect(visible, "the selected place is not left under the panel").toBe(true);
  });

  test("a hidden panel is brought back by a search result pick", async ({ page }) => {
    await page.locator("#searchToggle").click();
    await page.fill("#mapSearchInput", "oak");
    await expect(page.locator("#mapSearchResults .nearest-item").first()).toBeVisible();
    const pick = await page.evaluate(() => {
      const button = document.querySelector("#mapSearchResults [data-search-type]");
      return { type: button.dataset.searchType, key: button.dataset.searchKey };
    });
    await page.evaluate(() => setInspectorMinimized(true));
    await expect(inspector(page)).toHaveClass(/minimized/);
    await page.evaluate(({ type, key }) => openSearchResult(type, key), pick);
    await expectDefaultSize(page, defaultHeight);
  });
});

// The panel's height transition only runs with motion allowed, so these opt out of the suite-wide
// reduced-motion default. The camera must head for its final framing from the first frame, in step
// with the panel growing, not be fitted again once the panel has finished.
test.describe("Panel and camera move together", () => {
  test.use({ contextOptions: { reducedMotion: "no-preference" } });

  /** Counts camera moves and notes how many had been made when the sheet's height transition ended. */
  async function watchCamera(page) {
    await page.evaluate(() => {
      window.__cameraMoves = [];
      window.__movesAtPanelEnd = null;
      window.__panelTransitions = 0;
      const original = window.moveCamera;
      window.moveCamera = function patchedMoveCamera(target, ...rest) {
        window.__cameraMoves.push({ scale: target.scale, tx: target.tx, ty: target.ty });
        return original.call(this, target, ...rest);
      };
      els.inspector.addEventListener("transitionend", (event) => {
        if (event.target !== els.inspector || event.propertyName !== "height") return;
        window.__panelTransitions += 1;
        window.__movesAtPanelEnd = window.__cameraMoves.length;
      });
    });
  }

  async function expectNoFitAfterPanelSettles(page) {
    await expect.poll(() => page.evaluate(() => window.__panelTransitions), { message: "the panel's height transition ran" })
      .toBeGreaterThan(0);
    await waitForUiToSettle(page);
    const result = await page.evaluate(() => ({
      atEnd: window.__movesAtPanelEnd,
      total: window.__cameraMoves.length,
      last: window.__cameraMoves[window.__cameraMoves.length - 1],
      viewport: { scale: state.viewport.scale, tx: state.viewport.tx, ty: state.viewport.ty },
    }));
    expect(result.total, "the camera was moved for the selection").toBeGreaterThan(0);
    expect(result.total, "no camera move was made after the panel finished growing").toBe(result.atEnd);
    expect(result.viewport.scale).toBeCloseTo(result.last.scale, 6);
    expect(Math.abs(result.viewport.tx - result.last.tx)).toBeLessThan(1);
    expect(Math.abs(result.viewport.ty - result.last.ty)).toBeLessThan(1);
  }

  test.beforeEach(async ({ page }) => {
    await setup(page, "/nearby");
    // The list when there is a location, the empty prompt when there is not.
    await expect(page.locator("#inspectorBody .nearest-item, #inspectorBody .empty").first()).toBeVisible();
    await waitForUiToSettle(page);
  });

  test("a list pick made from a shrunken panel is framed once, for the panel's final size", async ({ page }) => {
    await shrinkPanel(page);
    await watchCamera(page);
    await page.locator("#inspectorBody .nearest-item").first().click();
    await expectNoFitAfterPanelSettles(page);
  });

  test("a search pick made from a shrunken panel is framed once, for the panel's final size", async ({ page }) => {
    await page.locator("#searchToggle").click();
    await page.fill("#mapSearchInput", "oak");
    const result = page.locator("#mapSearchResults .nearest-item").first();
    await expect(result).toBeVisible();
    await shrinkPanel(page);
    await watchCamera(page);
    await result.click();
    await expectNoFitAfterPanelSettles(page);
  });

  test("a map tap made with a shrunken panel is framed once, for the panel's final size", async ({ page }) => {
    await shrinkPanel(page);
    const target = await page.evaluate(() => {
      stopViewportAnimation();
      const sheetTop = els.inspector.getBoundingClientRect().top;
      const canvasTop = els.canvas.getBoundingClientRect().top;
      const pin = buildMapMarkers(activeIconLookup(), worldToScreen).find((marker) => marker.items.length === 1
        && (canvasTop + marker.screenPt.y / pixelRatio()) < sheetTop - 40 && marker.screenPt.y > 80 && marker.screenPt.x > 40);
      return pin ? { x: pin.screenPt.x, y: pin.screenPt.y } : null;
    });
    expect(target).not.toBeNull();
    // The routing graph is built lazily and re-frames a selection when it lands; build it first so only the panel's own framing is counted.
    await page.evaluate(() => ensureRoutingGraph());
    await page.waitForFunction(() => state.routingGraphReady);
    await watchCamera(page);
    await tapCanvasPoint(page, target);
    await expectNoFitAfterPanelSettles(page);
  });

  test("a Nearby tap on a shrunken panel refits once, for the panel's final size", async ({ page }) => {
    await page.locator("#settingsToggle").click();
    await waitForUiToSettle(page);
    await shrinkPanel(page);
    await watchCamera(page);
    await page.locator("#nearbyToggle").click();
    await expectNoFitAfterPanelSettles(page);
  });

  /** Selects a place, then focuses a map group with the sheet open or hidden; returns the camera moves that call made. */
  async function cameraMovesForGroupFocus(page, hidden) {
    await setup(page, "/nearby");
    await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
    // The group is read while Nearby is up (a selection hides the group badges), then used after selecting.
    await page.evaluate(() => {
      window.__group = buildMapMarkers(activeIconLookup(), worldToScreen).find((marker) => marker.items.length >= 2) || null;
    });
    await page.locator("#inspectorBody .nearest-item").first().click();
    await expect(page.locator("#inspectorTitle")).not.toHaveText("Epping Forest");
    await waitForUiToSettle(page);
    return page.evaluate((hide) => {
      const group = window.__group;
      if (!group) return null;
      if (hide) setInspectorMinimized(true);
      let moves = 0;
      const original = window.moveCamera;
      window.moveCamera = function counted(...args) { moves += 1; return original.apply(this, args); };
      try {
        focusNearbyOnClusterGroup(group);
      } finally {
        window.moveCamera = original;
      }
      return { moves, minimized: els.inspector.classList.contains("minimized") };
    }, hidden);
  }

  test("expanding a hidden panel for a map group makes no extra camera move on the old selection", async ({ page }) => {
    const open = await cameraMovesForGroupFocus(page, false);
    const hidden = await cameraMovesForGroupFocus(page, true);
    expect(open, "a group is on the map").not.toBeNull();
    expect(hidden.minimized, "the panel came back").toBe(false);
    expect(hidden.moves, "the same camera moves as with the panel already open").toBe(open.moves);
  });

  test("the Filters toggle on a shrunken panel opens it at its default size with no camera move after it settles", async ({ page }) => {
    const defaultHeight = await heightOf(page);
    await shrinkPanel(page);
    await watchCamera(page);
    await openMapSetup(page);
    await expectDefaultSize(page, defaultHeight);
    await waitForUiToSettle(page);
    const moves = await page.evaluate(() => ({ atEnd: window.__movesAtPanelEnd, total: window.__cameraMoves.length }));
    expect(moves.total, "at most one camera move").toBeLessThanOrEqual(1);
    expect(moves.total, "nothing re-fits once the panel has finished growing").toBe(moves.atEnd ?? moves.total);
  });

  test("a linked place opened while the panel is shrunken is framed once, in view above the default-size panel", async ({ page }) => {
    const defaultHeight = await heightOf(page);
    await shrinkPanel(page);
    await watchCamera(page);
    await page.evaluate((hash) => navigateInApp(`/nearby#tree=${hash}`), FIXTURE_TREE.hashKey);
    await expect(page.locator("#inspectorTitle")).toContainText(FIXTURE_TREE.commonName);
    await expectDefaultSize(page, defaultHeight);
    await expectNoFitAfterPanelSettles(page);
    const visible = await page.evaluate(() => {
      const rect = bestVisibleCanvasRect();
      const point = worldToScreen(selectedCompassTarget().point);
      return point.x >= rect.x && point.x <= rect.x + rect.width && point.y >= rect.y && point.y <= rect.y + rect.height;
    });
    expect(visible, "the linked place is not left under the panel").toBe(true);
  });

  test.describe("without a location fix", () => {
    test.use({ geolocation: undefined, permissions: [] });

    test("a search pick made from a shrunken panel frames the place above the expanded panel, in one move", async ({ page }) => {
      await page.evaluate(() => { state.userLocation = null; });
      await page.locator("#searchToggle").click();
      await page.fill("#mapSearchInput", "oak");
      const result = page.locator("#mapSearchResults .nearest-item").first();
      await expect(result).toBeVisible();
      const defaultHeight = await heightOf(page);
      await shrinkPanel(page);
      await watchCamera(page);
      await result.click();
      await expect(page.locator("#inspectorTitle")).not.toHaveText("Search");
      await expectDefaultSize(page, defaultHeight);
      await expectNoFitAfterPanelSettles(page);
      const framing = await page.evaluate(() => {
        const rect = bestVisibleCanvasRect({ assumeInspectorOpen: true });
        const point = worldToScreen(selectedCompassTarget().point);
        return {
          noLocation: !state.userLocation,
          offCentre: Math.hypot(point.x - (rect.x + rect.width / 2), point.y - (rect.y + rect.height / 2)),
          inside: point.x >= rect.x && point.x <= rect.x + rect.width && point.y >= rect.y && point.y <= rect.y + rect.height,
        };
      });
      expect(framing.noLocation, "the pick was made without a location fix").toBe(true);
      expect(framing.inside, "the picked place sits above the expanded panel, not under it").toBe(true);
      expect(framing.offCentre, "centred in the area the expanded panel leaves, not in the area the small panel left").toBeLessThan(40);
    });
  });
});
