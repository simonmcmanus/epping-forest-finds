// @ts-check
const { test, expect } = require("@playwright/test");
const { setup, skipOnboarding, mockCowApi, FIXTURE_TREE, waitForFrames, openMapSetup, expandAllCategoryGroups, tapCanvasPoint, gotoAndWaitForMap } = require("./helpers");

// A real pub and a real street from the shipped datasets. "Forest Road" arrives from
// OpenStreetMap as 164 separate ways, which is exactly the case the results list has to
// collapse into one row.
const FIXTURE_PLACE = "Railway Bell";
const LEDGER_FEATURED_PLACE = "Fishfellas";
const FIXTURE_ROAD = "Forest Road";
const FOREST_LOCATION = { latitude: 51.665, longitude: 0.045, accuracy: 10 };

// Observe actual canvas draw calls, not a second marker build. Cluster members count as represented
// only if the cluster was drawn in clear map room at full opacity.
async function observePaintedSearch(page) {
  await page.evaluate(() => {
    const draw = window.drawMapMarkers;
    const drawItem = window.drawItemPin;
    const drawGroup = window.drawClusterMarker;
    let actualItems = new Set(), actualGroups = [];
    window.__searchPainted = [];
    window.drawItemPin = function (ctx, type, item) {
      const alpha = ctx.globalAlpha;
      const result = drawItem.apply(this, arguments);
      // Underground and rail roundels draw directly and return false; all other pins must
      // return a successful paint (not merely be scheduled while their bitmap is loading).
      const vectorStation = type === "landmark" && isTransportCategory(item) &&
        ["underground", "national_rail"].includes(getTransportType(item));
      if (alpha >= 0.95 && (result || vectorStation)) actualItems.add(item);
      return result;
    };
    window.drawClusterMarker = function (ctx, x, y, count) {
      const alpha = ctx.globalAlpha;
      const result = drawGroup.apply(this, arguments);
      if (alpha >= 0.95) actualGroups.push({ x, y, count });
      return result;
    };
    window.drawMapMarkers = function (ctx, markers, toScreen, tilted, options) {
      actualItems = new Set();
      actualGroups = [];
      const result = draw.apply(this, arguments);
      if (!state.searchScreenOpen || options?.allowSelectionExit) return result;
      const rect = bestVisibleCanvasRect();
      window.__searchPainted = markers.filter(marker =>
        (marker.items.length === 1 ? actualItems.has(marker.items[0]) : actualGroups.some(group => group.count === marker.items.length && Math.hypot(group.x - marker.screenPt.x, group.y - marker.screenPt.y) < 2)) &&
        _drawnMarkerSpecs.some(spec => spec.worldPt === marker.worldPt && spec.count === marker.items.length) &&
        marker.screenPt.x >= rect.x && marker.screenPt.x <= rect.x + rect.width &&
        marker.screenPt.y >= rect.y && marker.screenPt.y <= rect.y + rect.height
      ).flatMap(marker => Object.entries(marker.itemsByType).flatMap(([type, items]) => items.map(item =>
        type === SEARCH_MARKER_TYPE ? { key: `${item.result.type}:${item.result.key}`, type: item.result.type, x: marker.screenPt.x, y: marker.screenPt.y, count: marker.items.length }
          : { key: `${type}:${searchResultKey(type, item)}`, type, x: marker.screenPt.x, y: marker.screenPt.y, count: marker.items.length }
      )));
      return result;
    };
    requestDraw();
  });
}

async function waitForPaintedSearch(page) {
  await page.waitForFunction(() => {
    if (searchCameraFitTimer != null || state.viewportAnimationTo != null || markerGroupingPaused() || mapPinFadeOpacity() < 0.95) return false;
    const expected = state.searchHighlightResults.filter(r => searchResultPoint(r.type, r.item)).map(r => `${r.type}:${r.key}`).sort();
    return expected.length > 0 && JSON.stringify((window.__searchPainted || []).map(r => r.key).sort()) === JSON.stringify(expected);
  }, undefined, { timeout: 15000 });
}

test("a direct Search route paints the actual road match rather than an unmarked base road", async ({ page }) => {
  // Unlike setup(), retain the production boot camera and default-location fallback;
  // setup's artificial no-location fixture deliberately replaces it with fitToBounds.
  await skipOnboarding(page);
  await mockCowApi(page);
  await gotoAndWaitForMap(page, "/nearby/search?q=Robin%20Hood");
  await observePaintedSearch(page);
  await expect(page.locator("#mapSearchResults .nearest-item").first()).toContainText("Robin Hood");
  await expect(page.locator('#mapSearchResults [data-search-type="road"]').first()).toBeVisible();
  await waitForPaintedSearch(page);
  expect(await page.evaluate(() => window.__searchPainted.some(r => r.type === "road"))).toBe(true);
});

test.describe("Search cold route with a delayed real fix", () => {
  test.use({ geolocation: { latitude: 51.5074, longitude: -0.1278, accuracy: 10 }, permissions: ["geolocation"] });
  test("late GPS outside the forest keeps query markers framed", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await page.addInitScript(() => {
      const get = navigator.geolocation.getCurrentPosition.bind(navigator.geolocation);
      navigator.geolocation.getCurrentPosition = (ok, fail, options) => setTimeout(() => get(ok, fail, options), 2500);
    });
    await gotoAndWaitForMap(page, "/nearby/search?q=Robin%20Hood", { suppressAdventure: true });
    await observePaintedSearch(page);
    await expect(page.locator("#mapSearchResults .nearest-item").first()).toContainText("Robin Hood");
    await expect(page.locator('#mapSearchResults [data-search-type="road"]').first()).toBeVisible();
    await page.waitForFunction(() => hasRealLocation() && state.farFromForest && !routerBooting);
    await waitForPaintedSearch(page);
    expect(await page.evaluate(() => window.__searchPainted.some(r => r.type === "road"))).toBe(true);
  });
});

test.describe("Searching the map", () => {
  test.beforeEach(async ({ page }) => {
    await setup(page);
  });

  test("a town is found by part of its name and Back returns to Search, where picking a result releases the field", async ({ page }) => {
    await test.step("a town's name, even part of it, finds the town: sign-post icon, 'Place', opens its page, and Back returns to Search", async () => {
      await page.waitForFunction(() => typeof loadedTowns === "function" && loadedTowns());
      await page.click("#searchToggle");
      await page.fill("#mapSearchInput", "lough");
      const row = page.locator("#mapSearchResults .search-town").first();
      await expect(row).toContainText("Loughton");
      await expect(row).toContainText("Place");
      await expect(row.locator(".town-link-icon img")).toHaveCount(1);
      await row.locator("a").click();
      await expect(page).toHaveURL(/\/places\/loughton\/$/);
      await page.goBack();
      await expect(page).toHaveURL(/\/nearby\/search/);
      await expect(page.locator("#mapSearchInput")).toBeVisible();
    });
    await test.step("picking a search result dismisses the keyboard by releasing the search field", async () => {
      await page.click("#searchToggle");
      await page.fill("#mapSearchInput", FIXTURE_PLACE);
      await page.focus("#mapSearchInput");
      await expect(page.locator("#mapSearchResults .nearest-item").first()).toContainText(FIXTURE_PLACE);
      // Record whether the field still holds focus at the moment the place opens; once the
      // results screen is replaced the field is gone, so the end state alone proves nothing.
      await page.evaluate(() => {
        window.__focusWhenOpened = null;
        const original = window.openSearchResult;
        window.openSearchResult = function (...args) {
          window.__focusWhenOpened = document.activeElement === document.getElementById("mapSearchInput");
          return original.apply(this, args);
        };
      });

      // iOS Safari does not move focus to a tapped button, so the field keeps it unless the app
      // lets go. A scripted click reproduces that (Playwright's own click would focus the button).
      await page.evaluate(() => document.querySelector("#mapSearchResults .nearest-item").click());

      await page.waitForFunction(
        () => document.getElementById("inspectorTitle")?.textContent?.includes("Railway Bell")
      );
      expect(await page.evaluate(() => window.__focusWhenOpened)).toBe(false);
    });
  });

  for (const size of [{ name: "phone", width: 390, height: 844 }, { name: "desktop", width: 1280, height: 900 }]) {
    test(`a walk's name finds the walk as the same card the walk lists use, inside the panel with no sideways overflow (${size.name})`, { tag: size.name === "desktop" ? "@desktop" : [] }, async ({ page }) => {
      await page.setViewportSize({ width: size.width, height: size.height });
      await page.waitForFunction(() => typeof loadedWalks === "function" && loadedWalks());
      await page.click("#searchToggle");
      await page.fill("#mapSearchInput", "Turpin");
      await page.click('#mapSearchResults [data-search-tab="walks"]');
      const card = page.locator("#mapSearchResults .walk-card").first();
      await expect(card).toBeVisible();
      await expect(card.locator(".walk-card-title")).toContainText("Turpin");
      await expect(card.locator(".walk-card-map svg")).toBeVisible();
      await expect(card.locator(".walk-card-foot .walk-place-shield"), "a search result tile shows no place shields").toHaveCount(0);
      await expect(card).not.toContainText("High Beach");
      const fit = await page.evaluate(() => {
        const panel = document.querySelector("#mapSearchResults").getBoundingClientRect();
        const body = document.querySelector(".inspector-body");
        const c = document.querySelector("#mapSearchResults .walk-card").getBoundingClientRect();
        return { cardLeft: c.left, cardRight: c.right, panelLeft: panel.left, panelRight: panel.right, overflow: body.scrollWidth - body.clientWidth };
      });
      expect(fit.cardRight).toBeLessThanOrEqual(fit.panelRight + 0.5);
      expect(fit.cardLeft).toBeGreaterThanOrEqual(fit.panelLeft - 0.5);
      expect(fit.overflow).toBeLessThanOrEqual(0);
      await card.dispatchEvent("click");
      await expect(page.locator("#inspectorTitle")).toContainText("Turpin");
    });
  }
  test("a walk's name finds the walk as the standard walk card, inside the results box, and opens it", async ({ page }) => {
    await page.waitForFunction(() => typeof loadedWalks === "function" && loadedWalks());
    await page.click("#searchToggle");
    await page.fill("#mapSearchInput", "Turpin");
    await page.click('#mapSearchResults [data-search-tab="walks"]');
    const card = page.locator("#mapSearchResults .walk-card").first();
    await expect(card).toBeVisible();
    await expect(card.locator(".walk-card-title")).toContainText("Turpin");
    await expect(card.locator(".walk-card-foot .walk-place-shield"), "a search result tile shows no place shields").toHaveCount(0);
    await expect(card).not.toContainText("High Beach");
    await expect(card.locator(".walk-card-map svg")).toHaveCount(1);
    const fit = await page.evaluate(() => {
      const box = document.getElementById("mapSearchResults");
      const inner = box.getBoundingClientRect();
      const bad = [...box.querySelectorAll(".walk-card, .walk-card-chips > *, .walk-card-map")].filter((el) => {
        const r = el.getBoundingClientRect();
        return r.right > inner.right + 0.5 || r.left < inner.left - 0.5;
      }).length;
      return { scroll: box.scrollWidth, client: box.clientWidth, bad, pageScroll: document.documentElement.scrollWidth, pageClient: document.documentElement.clientWidth };
    });
    expect(fit.scroll).toBeLessThanOrEqual(fit.client);
    expect(fit.bad).toBe(0);
    expect(fit.pageScroll).toBeLessThanOrEqual(fit.pageClient);
    await card.click();
    await expect(page).toHaveURL(/\/walks\//);
  });

  test("Back from a walk opened from the Walks tab returns to that tab, and opening Search again starts at places", async ({ page }) => {
    await page.waitForFunction(() => typeof loadedWalks === "function" && loadedWalks());
    await page.click("#searchToggle");
    await page.fill("#mapSearchInput", "Turpin");
    const walks = page.locator('#mapSearchResults [data-search-tab="walks"]');
    await walks.click();
    await page.locator("#mapSearchResults .walk-card").first().click();
    await expect(page).toHaveURL(/\/walks\//);
    await page.goBack();
    await expect(page).toHaveURL(/\/nearby\/search/);
    await expect(walks).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("#mapSearchResults .walk-card").first()).toBeVisible();
    await page.click("#nearbyToggle");
    await page.click("#searchToggle");
    await expect(page.locator('#mapSearchResults [data-search-tab="places"]')).toHaveAttribute("aria-pressed", "true");
  });

  test.describe("with a location", () => {
  test.use({ geolocation: FOREST_LOCATION, permissions: ["geolocation"] });
  test("a searched walk's difficulty chip is the place page's stat chip: the shared stat-chip height, same corners and type size", async ({ page }) => {
    await page.waitForFunction(() => typeof loadedWalks === "function" && loadedWalks());
    const measure = (locator) => locator.evaluate((el) => {
      const box = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      return { h: box.height, radius: parseFloat(style.borderTopLeftRadius), font: parseFloat(style.fontSize) };
    });
    await page.click("#searchToggle");
    await page.fill("#mapSearchInput", "Rowan");
    await page.click('#mapSearchResults [data-search-tab="walks"]');
    const chip = page.locator("#mapSearchResults .walk-card .walk-card-difficulty").first();
    await expect(chip).toBeVisible();
    await expect.poll(async () => (await measure(chip)).h, { message: "the chip has been laid out" }).toBeGreaterThan(10);
    const found = await measure(chip);
    await page.evaluate(() => focusOverviewItem("landmark", placeHashKey(state.landmarks.find((candidate) => placeTitle(candidate) === "Carpenters Arms"))));
    const place = page.locator(".place-detail .walk-chip--ready").first();
    await expect(place).toBeVisible();
    const stat = await measure(place);
    // The place page's chip grows with its larger walker icon, so only the walk surfaces share the token's height.
    const token = await page.evaluate(() => { const probe = document.createElement("i"); probe.style.cssText = "position:absolute;height:var(--stat-chip-h)"; document.body.appendChild(probe); const h = probe.getBoundingClientRect().height; probe.remove(); return h; });
    expect(Math.abs(found.h - token), `search chip height ${found.h} vs the shared stat chip ${token}`).toBeLessThanOrEqual(1);
    expect(stat.h, "the place page's chip is at least the shared height").toBeGreaterThanOrEqual(token - 1);
    expect(found.radius, "corner radius").toBe(stat.radius);
    expect(Math.abs(found.font - stat.font), "type size").toBeLessThanOrEqual(0.5);
  });
  });

  test("the dark Search panel is one colour, and arrow keys step through the results", async ({ page }) => {
    await test.step("the search panel is one dark colour to its bottom edge, with no grey showing under the results", async () => {
      await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
      await page.click("#searchToggle");
      await page.fill("#mapSearchInput", "zzzzq");
      await expect(page.locator("#mapSearchResults")).toContainText("Nothing on the map");
      const colours = await page.evaluate(() => {
        const bg = (q) => getComputedStyle(document.querySelector(q)).backgroundColor;
        return { panel: bg("aside.inspector"), body: bg(".inspector-body") };
      });
      expect(colours.panel).toBe(colours.body);
    });
    await test.step("arrow keys step from the search field into the results, and Enter opens the focused row", async () => {
      await page.click("#searchToggle");
      await page.fill("#mapSearchInput", "oak");

      const rows = page.locator("#mapSearchResults .nearest-item");
      await expect(rows.first()).toBeVisible();
      const rowCount = await rows.count();
      expect(rowCount, "enough oak results in the fixture data to step through").toBeGreaterThanOrEqual(3);

      const input = page.locator("#mapSearchInput");
      await input.focus();
      await page.keyboard.press("ArrowDown");
      await expect(rows.first()).toBeFocused();
      await page.keyboard.press("ArrowDown");
      await expect(rows.nth(1)).toBeFocused();
      await page.keyboard.press("ArrowDown");
      await expect(rows.nth(2)).toBeFocused();

      await page.keyboard.press("ArrowUp");
      await expect(rows.nth(1)).toBeFocused();
      // ArrowUp from the first row goes back up into the search field, unlike the plain Nearby
      // list which has no field above it.
      await page.keyboard.press("ArrowUp");
      await expect(rows.first()).toBeFocused();
      await page.keyboard.press("ArrowUp");
      await expect(input).toBeFocused();

      const secondRowInfo = await rows.nth(1).evaluate((el) => ({ type: el.dataset.searchType, key: el.dataset.searchKey }));
      await page.keyboard.press("ArrowDown");
      await page.keyboard.press("ArrowDown");
      await expect(rows.nth(1)).toBeFocused();
      await page.keyboard.press("Enter");

      await page.waitForFunction(() => Boolean(state.selected));
      const selectedMatches = await page.evaluate((expected) => {
        const key = expected.type === "tree" ? treeHashKey(state.selected.item)
          : expected.type === "landmark" ? placeHashKey(state.selected.item)
          : null;
        return state.selected?.type === expected.type && key === expected.key;
      }, secondRowInfo);
      expect(selectedMatches).toBe(true);
    });
  });

  test("snapshot: search results with a walk card", async ({ page }) => {
    await page.waitForFunction(() => typeof loadedWalks === "function" && loadedWalks());
    await page.click("#searchToggle");
    await page.fill("#mapSearchInput", "Golden Hill");
    await page.click('#mapSearchResults [data-search-tab="walks"]');
    await expect(page.locator("#mapSearchResults .walk-card").first()).toBeVisible();
    // The checkpoint coins load after the results first draw and join the open results when they land.
    await expect(page.locator("#mapSearchResults .walk-card .walk-card-coin-total").first()).toBeVisible();
    await expect(page).toHaveScreenshot("search-results-walk.png");
  });

  test("snapshot: search results with a town", async ({ page }) => {
    await page.waitForFunction(() => typeof loadedTowns === "function" && loadedTowns());
    await page.click("#searchToggle");
    await page.fill("#mapSearchInput", "epping");
    await expect(page.locator("#mapSearchResults .search-town")).toBeVisible();
    await expect(page).toHaveScreenshot("search-results-town.png");
  });

  test("snapshot: search results with walks", async ({ page }) => {
    await page.waitForFunction(() => typeof loadedWalks === "function" && loadedWalks());
    await page.click("#searchToggle");
    await page.fill("#mapSearchInput", "Turpin");
    await page.click('#mapSearchResults [data-search-tab="walks"]');
    await expect(page.locator("#mapSearchResults .walk-card").first()).toBeVisible();
    await expect(page).toHaveScreenshot("search-results-walks.png");
  });

  test("Escape in Search opened over Places clears the query, leaving Search open at the same address", { tag: "@desktop" }, async ({ page }) => {
    await page.goto("/places/");
    await page.waitForFunction(() => townsPageMapShowing());
    await page.click("#searchToggle");
    const input = page.locator("#mapSearchInput");
    await input.fill("oak");
    await expect(page.locator("#mapSearchResults .nearest-item").first()).toBeVisible();
    // The query now lives in the address (?q=), so clearing it drops the query string
    // but keeps the same search path.
    const address = page.url().split("?")[0];

    for (const press of ["first", "second"]) {
      await input.press("Escape");
      expect(page.url(), `${press} Escape`).toBe(address);
      await expect(input, `${press} Escape`).toHaveValue("");
      await expect(page.locator("#inspectorTitle"), `${press} Escape`).toHaveText("Find");
      await expect(page.locator("#mapSearchResults .search-examples"), `${press} Escape`).toBeVisible();
    }
  });

  test("Escape in Settings opened over Places leaves Settings open at the same address", { tag: "@desktop" }, async ({ page }) => {
    await page.goto("/places/");
    await page.waitForFunction(() => townsPageMapShowing());
    await page.click("#settingsToggle");
    await expect(page.locator("#settingsWalkMins")).toBeVisible();
    const address = page.url();

    await page.keyboard.press("Escape");

    expect(page.url()).toBe(address);
    await expect(page.locator("#inspectorTitle")).toHaveText("Settings");
    await expect(page.locator("#settingsWalkMins")).toBeVisible();
  });

  test("the search icon opens Search, with its glyph, focus ring and example searches", async ({ page }) => {
    await test.step("the search icon in the main navigation opens the search screen", async () => {
      await expect(page.locator("#searchToggle")).toBeVisible();

      await page.click("#searchToggle");

      await page.waitForFunction(
        () => document.getElementById("inspectorTitle")?.textContent?.includes("Find")
      );
      await expect(page.locator("#mapSearchInput")).toBeVisible();
      await expect(page.locator("#searchToggle")).toHaveClass(/screen-active/);
      await expect(page).toHaveURL(/\/nearby\/search$/);
    });
    await test.step("the Search header shows the restrained magnifier glyph", async () => {
      await page.click("#searchToggle");
      const icon = page.locator("#inspectorTitleEmoji svg.header-ui-icon--search");
      await expect(icon).toBeVisible();
      // Half the 84px sign size used by the town and forest panels.
      await expect.poll(async () => Math.round((await icon.boundingBox())?.height || 0)).toBe(42);
      expect(Math.round((await icon.boundingBox())?.width || 0)).toBe(42);
    });
    await test.step("the focused search field shows a solid ring that contrasts with the idle field by at least 3:1", async () => {
      await page.click("#searchToggle");
      const input = page.locator("#mapSearchInput");
      await expect(input).toBeVisible();
      await page.evaluate(() => /** @type {HTMLElement} */ (document.activeElement)?.blur());
      const read = () => page.evaluate(() => {
        const field = document.querySelector(".search-field");
        const inputEl = document.getElementById("mapSearchInput");
        const rgb = (c) => (c.match(/[\d.]+/g) || []).slice(0, 3).map(Number);
        const lum = ([r, g, b]) => {
          const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
          return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
        };
        const ringOf = (el) => {
          const s = getComputedStyle(el);
          return s.outlineStyle !== "none" && parseFloat(s.outlineWidth) > 0
            ? { width: parseFloat(s.outlineWidth), color: s.outlineColor } : null;
        };
        // The ring may sit on the field wrapper or the input itself; take whichever is drawn.
        const ring = ringOf(field) || ringOf(inputEl);
        return { ring, ringLum: ring ? lum(rgb(ring.color)) : null };
      });
      const idle = await read();
      expect(idle.ring).toBeNull();
      await input.focus();
      const focused = await read();
      expect(focused.ring).not.toBeNull();
      expect(focused.ring.width).toBeGreaterThanOrEqual(3);
      const [hi, lo] = [Math.max(focused.ringLum, 1), Math.min(focused.ringLum, 1)];
      // Ring against a white surface (the idle field's own background).
      expect((hi + 0.05) / (lo + 0.05)).toBeGreaterThanOrEqual(3);
    });
    await test.step("the empty search screen offers example searches that can be tapped", async () => {
      await page.click("#searchToggle");

      const examples = page.locator("#mapSearchResults .search-example");
      await expect(examples).toHaveCount(5);
      await expect(page.getByRole("button", { name: "Pub", exact: true })).toBeVisible();
      await expect(page.locator("#mapSearchResults .nearest-item")).toHaveCount(0);

      // The examples sit inside the dashed prompt box, not below it.
      const box = await page.locator("#mapSearchResults .empty").boundingBox();
      for (let i = 0; i < 5; i += 1) {
        const chip = await examples.nth(i).boundingBox();
        expect(chip.y).toBeGreaterThanOrEqual(box.y);
        expect(chip.y + chip.height).toBeLessThanOrEqual(box.y + box.height);
      }

      for (const label of ["Oak", "Pub", "Café", "Cow", "Forest Road"]) {
        await page.fill("#mapSearchInput", "");
        await page.getByRole("button", { name: label, exact: true }).click();
        await expect(page.locator("#mapSearchInput")).toHaveValue(label);
        await expect(page.locator("#mapSearchClear")).toBeVisible();
        await expect(page.locator("#mapSearchResults .nearest-item").first(), `${label} finds results`).toBeVisible();
      }
    });
  });

  test("a place featured in the Ledger links back to its edition", async ({ page }) => {
    await page.click("#searchToggle");
    await page.fill("#mapSearchInput", LEDGER_FEATURED_PLACE);
    await page.locator("#mapSearchResults .nearest-item").first().click();

    await expect(page.locator(".ledger-mention a")).toHaveAttribute("href", "/reports/epping-forest-ledger-2026-09-03.html");
  });

  test("category words find places, and a query with no match offers Browse by town", async ({ page }) => {
    await test.step("category groups and subcategories discover places whose names are unknown", async () => {
      await page.click("#searchToggle");
      await page.fill("#mapSearchInput", "Cafés");

      await expect(page.locator('#mapSearchResults [data-search-type="landmark"]').first()).toBeVisible();
      const matchesCafe = await page.evaluate(() => {
        return state.searchHighlightResults.some((result) => result.item?.category === "cafe");
      });
      expect(matchesCafe).toBe(true);

      await page.fill("#mapSearchInput", "Food");
      await expect(page.locator('#mapSearchResults [data-search-type="landmark"]').first()).toBeVisible();
    });
    await test.step("a query that matches nothing offers Browse by town, which opens the places list", async () => {
      await page.click("#searchToggle");
      await page.fill("#mapSearchInput", "zzzqqqnothinghere");

      const link = page.locator("#mapSearchResults").getByRole("link", { name: "Browse by town" });
      await expect(link).toBeVisible();
      await expect(page.locator("#mapSearchResults .town-sheet-row, #mapSearchResults [data-town-slug]")).toHaveCount(0);
      await link.click();
      await expect(page).toHaveURL(/\/places\/?$/);
    });
  });

  test("keyboard focus stays visible inside the scrollable results list", { tag: "@desktop" }, async ({ page }) => {
    await page.click("#searchToggle");
    await page.fill("#mapSearchInput", "oak");

    const rows = page.locator("#mapSearchResults .nearest-item");
    await expect(rows.first()).toBeVisible();
    const rowCount = await rows.count();
    expect(rowCount, "enough oak results in the fixture data to scroll through").toBeGreaterThanOrEqual(5);

    // Step deep enough into the list that a focused row without scroll-into-view behaviour
    // would land below the visible results panel.
    await page.locator("#mapSearchInput").focus();
    for (let i = 0; i < rowCount; i++) {
      await page.keyboard.press("ArrowDown");
    }
    const lastRow = rows.last();
    await expect(lastRow).toBeFocused();
    const inView = await lastRow.evaluate((el) => {
      const rowRect = el.getBoundingClientRect();
      const listRect = document.getElementById("mapSearchResults").getBoundingClientRect();
      return rowRect.top >= listRect.top - 1 && rowRect.bottom <= listRect.bottom + 1;
    });
    expect(inView).toBe(true);

    // Tabbing (rather than arrow keys) through the list must keep the same guarantee -- it hits
    // the browser's native focus order, not the ArrowDown/ArrowUp handler.
    await page.locator("#mapSearchInput").focus();
    for (let i = 0; i < rowCount + 1; i++) {
      await page.keyboard.press("Tab");
    }
    const focusedViaTab = await page.evaluate(() => document.activeElement?.classList?.contains("nearest-item"));
    expect(focusedViaTab).toBe(true);
    const tabInView = await page.evaluate(() => {
      const el = document.activeElement;
      const rowRect = el.getBoundingClientRect();
      const listRect = document.getElementById("mapSearchResults").getBoundingClientRect();
      return rowRect.top >= listRect.top - 1 && rowRect.bottom <= listRect.bottom + 1;
    });
    expect(tabInView).toBe(true);
  });

  test("picking a live cow with no serial number opens its stable friendly name", async ({ page }) => {
    // The live feed gives collars a position and a type only; registered last, so it replaces the fixture feed.
    await page.route("**/api/cows**", (route) => route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ collars: [
        { type: "cattle", position: { type: "Point", coordinates: [0.0450, 51.6650] } },
        { type: "cattle", position: { type: "Point", coordinates: [0.0480, 51.6670] } },
      ], pastures: [] }),
    }));
    await page.evaluate(() => refreshCowData({ force: true }));
    await page.click("#searchToggle");
    await page.fill("#mapSearchInput", "cow");
    const rows = page.locator('#mapSearchResults [data-search-type="cow"]');
    await expect(rows).toHaveCount(2);
    await expect(rows.first()).not.toContainText("Not recorded");

    await rows.nth(1).click();

    await expect(page.locator("#inspectorTitle")).toHaveText("Lottie");
    await expect(page.locator("#inspectorBody .place-detail--cow")).not.toContainText("Not recorded");
    const picked = await page.evaluate(() => state.cows.indexOf(state.selected.item));
    expect(picked).toBeGreaterThanOrEqual(0);
    const key = await page.evaluate(() => cowKey(state.selected.item));
    await page.reload();
    await page.waitForFunction((expected) => state.selected && state.selected.type === "cow" && cowKey(state.selected.item) === expected, key);
  });

  test("Search lists species, places and tags, says when nothing matches and puts the prompt back when cleared", async ({ page }) => {
    await test.step("a species and generic tree type can be searched together", async () => {
      await page.click("#searchToggle");
      await page.fill("#mapSearchInput", "oak tree");

      const first = page.locator('#mapSearchResults [data-search-type="tree"]').first();
      await expect(first).toBeVisible();
      await expect(first).toContainText(/oak/i);
    });
    await test.step("results are listed the way the nearby view lists places", async () => {
      await page.click("#searchToggle");
      await page.fill("#mapSearchInput", FIXTURE_PLACE);

      const result = page.locator("#mapSearchResults .nearest-item").first();
      await expect(result).toContainText(FIXTURE_PLACE);
      await expect(result).toContainText("Pubs");
      await expect(result.locator(":scope > .nearest-icon + .nearest-content")).toBeVisible();
    });
    await test.step("a query that matches nothing says so rather than showing an empty list", async () => {
      await page.click("#searchToggle");
      await page.fill("#mapSearchInput", "zzzqqqnothinghere");

      await expect(page.locator("#mapSearchResults")).toContainText("Nothing on the map matches");
      await expect(page.locator("#mapSearchResults .nearest-item")).toHaveCount(0);
    });
    await test.step("clearing the field puts the prompt back", async () => {
      await page.click("#searchToggle");
      await page.fill("#mapSearchInput", FIXTURE_PLACE);
      await expect(page.locator("#mapSearchResults .nearest-item").first()).toBeVisible();

      await page.click("#mapSearchClear");

      await expect(page.locator("#mapSearchInput")).toHaveValue("");
      await expect(page.locator("#mapSearchResults")).toContainText("Search for a tree tag");
    });
    await test.step("searching a tree tag finds that tree, and choosing it navigates there", async () => {
      await page.click("#searchToggle");
      await page.fill("#mapSearchInput", FIXTURE_TREE.tagNumber);

      const result = page.locator("#mapSearchResults .nearest-item").first();
      await expect(result).toContainText(FIXTURE_TREE.commonName);
      await expect(result).toContainText(FIXTURE_TREE.tagNumber);

      await result.click();

      await page.waitForFunction(
        (name) => document.getElementById("inspectorTitle")?.textContent?.includes(name),
        FIXTURE_TREE.commonName
      );
      await expect(page).toHaveURL(new RegExp(`tree=${FIXTURE_TREE.hashKey}`));
    });
  });

  test("tapping an example search runs it without raising the keyboard, and the field still takes focus when tapped", async ({ page }) => {
    await page.click("#searchToggle");
    await page.getByRole("button", { name: "Pub", exact: true }).click();

    await expect(page.locator("#mapSearchInput")).toHaveValue("Pub");
    await expect(page.locator("#mapSearchResults .nearest-item").first()).toBeVisible();
    expect(await page.evaluate(() => document.activeElement && document.activeElement.id)).not.toBe("mapSearchInput");

    await page.locator("#mapSearchInput").click();
    await expect(page.locator("#mapSearchInput")).toBeFocused();
  });

  test("typing a query highlights the top matches and frames all of them, live", async ({ page }) => {
    await page.click("#searchToggle");

    await page.fill("#mapSearchInput", FIXTURE_ROAD);
    // renderSearchResults debounces to one rAF; wait for that recompute rather than the input event.
    await page.waitForFunction(
      (name) => state.searchHighlightResults.some((r) => r.item?.name === name),
      FIXTURE_ROAD
    );

    // The camera fit is debounced past a typing pause (SEARCH_CAMERA_FIT_DEBOUNCE_MS) and then
    // animates (DEFAULT_VIEWPORT_ANIMATION_MS) -- wait for it to actually land rather than
    // asserting on the pre-fit viewport.
    await page.waitForFunction(() => {
      const points = state.searchHighlightResults
        .map((r) => searchResultPoint(r.type, r.item))
        .filter(Boolean)
        .map((p) => worldToScreen(p));
      return points.length > 0 && points.every((p) => p.x >= 0 && p.x <= els.canvas.width && p.y >= 0 && p.y <= els.canvas.height);
    });

    const afterRoad = await page.evaluate(() => ({
      count: state.searchHighlightResults.length,
      fitScale: state.fitScale,
      keys: state.searchHighlightResults.map((r) => r.key),
      rows: document.querySelectorAll("#mapSearchResults [data-search-type], #mapSearchResults [data-search-town]").length,
    }));
    expect(afterRoad.count).toBeGreaterThan(0);
    expect(afterRoad.count).toEqual(afterRoad.rows);

    // Narrowing to a single, local match re-fits tighter and swaps the highlighted set.
    await page.fill("#mapSearchInput", FIXTURE_TREE.tagNumber);
    await page.waitForFunction(
      (tag) => state.searchHighlightResults.some((r) => r.item?.tagNumber === tag),
      FIXTURE_TREE.tagNumber
    );
    const afterTree = await page.evaluate(() => ({
      count: state.searchHighlightResults.length,
      keys: state.searchHighlightResults.map((r) => r.key),
    }));
    expect(afterTree.keys).not.toEqual(afterRoad.keys);

    // Clearing the query drops the highlight entirely.
    await page.click("#mapSearchClear");
    await page.waitForFunction(() => state.searchHighlightResults.length === 0);
    // Empty/one-letter states must have no Nearby marker flash, even while a
    // query fit is in flight. The next real query still owns its actual pins.
    await observePaintedSearch(page);
    await page.fill("#mapSearchInput", "p");
    await expect(page.locator("#mapSearchResults")).toContainText("Keep typing");
    await expect.poll(() => page.evaluate(() => Object.values(activeIconLookup()).every(set => set.size === 0))).toBe(true);
    await waitForFrames(page, 3);
    expect(await page.evaluate(() => window.__searchPainted)).toEqual([]);
    await page.fill("#mapSearchInput", "pub");
    await waitForPaintedSearch(page);
  });

  test("actual drawn search markers match every listed spatial result and stale labels clear after fitting", async ({ page }) => {
    await page.click("#searchToggle");
    await observePaintedSearch(page);
    const input = page.locator("#mapSearchInput");
    await input.fill("Forest Road");
    await expect(page.locator('#mapSearchResults [data-search-type="road"]').first()).toBeVisible();
    await page.waitForFunction(() => !treesOrPlacesLoading() && !pathsOrRoadsLoading());
    await waitForPaintedSearch(page);
    let broad;
    // Read list keys, location availability and actual drawn keys in the same browser task.
    // A late data refresh may replace the result list between two separate Playwright reads.
    await expect.poll(async () => {
      broad = await page.evaluate(() => {
        const rows = [...document.querySelectorAll("#mapSearchResults [data-search-type], #mapSearchResults [data-search-town]")];
        const expected = state.searchHighlightResults.filter(r => searchResultPoint(r.type, r.item)).map(r => `${r.type}:${r.key}`).sort();
        const missing = state.searchHighlightResults.filter(r => !searchResultPoint(r.type, r.item));
        const unknownRows = rows.filter(r => r.textContent.includes("Location unavailable"));
        const painted = window.__searchPainted || [];
        return { rows: rows.length, painted, expected, missing: missing.length, unknownRows: unknownRows.length,
          aligned: JSON.stringify(painted.map(r => r.key).sort()) === JSON.stringify(expected) &&
            expected.length + missing.length === rows.length && unknownRows.length === missing.length };
      });
      return broad.aligned;
    }).toBe(true);
    expect(broad.rows).toBeGreaterThan(10);
    expect(broad.painted.length + broad.missing).toBe(broad.rows);
    expect(broad.painted.some(r => r.type === "road")).toBe(true);
    const map = await page.evaluate(() => {
      window.__searchOriginalRow = document.querySelector("#mapSearchResults [data-search-type]");
      const rect = bestVisibleCanvasRect(), dpr = pixelRatio();
      return { x: (rect.x + rect.width / 2) / dpr, y: (rect.y + rect.height / 2) / dpr, scale: state.viewport.scale };
    });
    await page.mouse.move(map.x, map.y);
    await page.mouse.wheel(0, -900);
    await page.waitForFunction(scale => state.viewport.scale > scale && searchCameraMoved && !state.viewportAnimationTo && !markerGroupingPaused(), map.scale);
    // Move the actual map, not the row scroller, after zooming. Zoom further if all the
    // points still fit in the viewport's original padding.
    await page.mouse.move(map.x, map.y);
    await page.mouse.down();
    await page.mouse.move(map.x + 90, map.y + 50, { steps: 8 });
    await page.mouse.up();
    await page.waitForFunction(() => !state.viewportAnimationTo && !markerGroupingPaused());
    for (let tries = 0; tries < 3; tries++) {
      if (await page.evaluate(() => state.searchHighlightResults.some(r => searchResultOffMap(r, bestVisibleCanvasRect())))) break;
      await page.mouse.move(map.x, map.y);
      await page.mouse.wheel(0, -600);
      await page.waitForFunction(() => !state.viewportAnimationTo && !markerGroupingPaused());
    }
    expect(await page.evaluate(() => state.searchHighlightResults.some(r => searchResultOffMap(r, bestVisibleCanvasRect())))).toBe(true);
    await expect.poll(() => page.evaluate(() => {
      const rows = [...document.querySelectorAll("#mapSearchResults [data-search-off-map]")];
      const rect = bestVisibleCanvasRect();
      return rows.every(hint => {
        const row = hint.closest("[data-search-type][data-search-key], [data-search-town]");
        const r = state.searchHighlightResults.find(r => row?.dataset.searchTown ? r.type === "town" && r.key === row.dataset.searchTown : r.type === row?.dataset.searchType && r.key === row?.dataset.searchKey);
        return r && Boolean(hint.textContent.trim()) === searchResultOffMap(r, rect);
      });
    })).toBe(true);
    await expect(page.locator("#mapSearchResults [data-search-off-map]").filter({ hasText: "Off the map" }).first()).toBeAttached();
    expect(await page.evaluate(() => window.__searchOriginalRow === document.querySelector("#mapSearchResults [data-search-type]"))).toBe(true);
    // Retyping the same geographic results with different whitespace must not
    // take the camera out of the manual view the reader just chose.
    const panned = await page.evaluate(() => ({ ...state.viewport }));
    await input.fill("  Forest Road  ");
    await page.waitForFunction(() => state.searchQuery === "  Forest Road  " && _searchSliceTimer == null && _searchRenderFrame == null);
    await waitForFrames(page, 20);
    expect(await page.evaluate(() => ({ ...state.viewport }))).toEqual(panned);
    expect(await page.evaluate(() => searchCameraMoved)).toBe(true);
    // The previous result set must not remain painted after quick successive edits.
    await input.fill("Loughton station");
    await input.fill("church");
    await input.fill("Railway Bell");
    await expect(page.locator("#mapSearchResults .nearest-item").first()).toContainText("Railway Bell");
    await waitForPaintedSearch(page);
    expect(await page.evaluate(() => window.__searchPainted.every(r => state.searchHighlightResults.some(e => r.key === `${e.type}:${e.key}`)))).toBe(true);
    await expect(page.locator("#mapSearchResults [data-search-off-map]").filter({ hasText: "Off the map" })).toHaveCount(0);
  });

  test("Back from a selected place eases to the exact Search camera instead of snapping", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.click("#searchToggle");
    await page.fill("#mapSearchInput", "Robin Hood");
    await observePaintedSearch(page);
    await waitForPaintedSearch(page);
    const saved = await page.evaluate(() => ({ ...state.viewport }));
    await page.locator('#mapSearchResults [data-search-type="landmark"]').filter({ hasText: /Robin Hood/i }).first().click();
    await expect(page.locator("#inspectorTitle")).toContainText("Robin Hood");
    await page.waitForFunction(() => !state.viewportAnimationFrame && !selectionCameraTransitionActive());
    const close = await page.evaluate(() => ({ ...state.viewport }));
    expect(Math.abs(Math.log(close.scale / saved.scale)) + Math.hypot(close.tx - saved.tx, close.ty - saved.ty)).toBeGreaterThan(1);
    await page.evaluate(() => {
      window.__returnFrames = [];
      window.addEventListener("popstate", () => {
        const sample = () => {
          window.__returnFrames.push({ scale: state.viewport.scale, tx: state.viewport.tx, ty: state.viewport.ty, moving: Boolean(state.viewportAnimationTo) });
          if (state.viewportAnimationTo) requestAnimationFrame(sample);
        };
        requestAnimationFrame(sample);
      }, { capture: true, once: true });
    });
    await page.goBack();
    await expect(page.locator("#mapSearchInput")).toHaveValue("Robin Hood");
    await expect.poll(() => page.evaluate(() => ({ ...state.viewport }))).toEqual(saved);
    const frames = await page.evaluate(() => window.__returnFrames);
    expect(frames.some(frame => frame.moving && (frame.scale !== saved.scale || frame.tx !== saved.tx || frame.ty !== saved.ty))).toBe(true);
    await waitForPaintedSearch(page);
  });

  test("the matching town and walk start have actual painted markers and Back restores the Search tab", async ({ page }) => {
    await page.click("#searchToggle");
    await observePaintedSearch(page);
    await page.fill("#mapSearchInput", "Loughton");
    await expect(page.locator("#mapSearchResults [data-search-town=loughton]")).toBeVisible();
    await waitForPaintedSearch(page);
    expect(await page.evaluate(() => window.__searchPainted.some(r => r.key === "town:loughton"))).toBe(true);
    await page.fill("#mapSearchInput", "Turpin");
    await page.locator('#mapSearchResults [data-search-tab="walks"]').click();
    await expect(page.locator("#mapSearchResults .walk-card").first()).toBeVisible();
    await waitForPaintedSearch(page);
    const pin = await page.evaluate(() => window.__searchPainted.find(r => r.type === "walk" && r.count === 1));
    expect(pin).toBeTruthy();
    await tapCanvasPoint(page, { x: pin.x, y: pin.y - 10 });
    await expect(page).toHaveURL(/\/walks\//);
    await page.goBack();
    await expect(page.locator("#mapSearchInput")).toHaveValue("Turpin");
    await expect(page.locator('#mapSearchResults [data-search-tab="walks"]')).toHaveAttribute("aria-pressed", "true");
    await waitForPaintedSearch(page);
  });

  test("a co-located Search result badge spreads its matching pins in place and Back returns to the query", async ({ page }) => {
    await page.evaluate(() => {
      const place = state.landmarks.find((p) => placeTitle(p) === "Railway Bell");
      for (const label of ["A", "B"]) state.landmarks.push({
        ...place, id: "search-cluster-fixture-" + label, findSlug: null, name: "Search Cluster Fixture " + label,
      });
    });
    await page.click("#searchToggle");
    await page.fill("#mapSearchInput", "Search Cluster Fixture");
    await page.locator("#mapSearchInput").blur();
    await expect(page.locator("#mapSearchResults [data-search-type=landmark]")).toHaveCount(2);
    await page.waitForFunction(() => !state.viewportAnimationFrame && searchCameraFitTimer == null);
    const badge = await page.evaluate(() => {
      const projection = pinProjection();
      const found = buildMapMarkers(activeIconLookup(), projection.toScreen, projection.tilted)
        .find((m) => m.items.length === 2 && m.items.every((item) => item.name.startsWith("Search Cluster Fixture")));
      if (!found) return null;
      const box = clusterBadgeGeometry(found.screenPt.x, found.screenPt.y, found.items.length, pixelRatio());
      return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
    });
    expect(badge).not.toBeNull();
    await tapCanvasPoint(page, badge);
    await expect(page.locator("#inspectorTitle")).toHaveText("Find");
    await expect(page.locator(".pin-spread button")).toHaveCount(2);
    await page.getByRole("button", { name: "Search Cluster Fixture A", exact: true }).click();
    await expect(page.locator("#inspectorTitle")).toHaveText("Search Cluster Fixture A");
    await page.goBack();
    await expect(page.locator("#mapSearchInput")).toHaveValue("Search Cluster Fixture");
    await expect(page.locator("#mapSearchResults [data-search-type=landmark]")).toHaveCount(2);
  });

  test("a complete query with no results shows no unrelated pins", async ({ page }) => {
    await page.click("#searchToggle");
    await page.fill("#mapSearchInput", "zzzzq");
    await expect(page.locator("#mapSearchResults")).toContainText("Nothing on the map matches");
    expect(await page.evaluate(() => {
      const lookup = activeIconLookup();
      return lookup.landmark.size + lookup.tree.size + lookup.cow.size + lookup.path.size + lookup.water.size;
    })).toBe(0);
  });

  test("the map shows only the matching pin for a search, ignoring the active filters", async ({ page }) => {
    await openMapSetup(page);
    await expandAllCategoryGroups(page);
    await page.getByRole("checkbox", { name: "Show Events" }).uncheck();
    const chips = page.locator("#onboardingOverlay .rail-chip");
    for (const chip of await chips.all()) {
      const key = await chip.getAttribute("data-key");
      if ((key === "cows") !== (await chip.getAttribute("aria-pressed") === "true")) await chip.click();
    }
    await page.getByRole("button", { name: "Done" }).click();
    await page.click("#searchToggle");
    await page.fill("#mapSearchInput", FIXTURE_PLACE);
    await page.waitForFunction(
      (name) => state.searchHighlightResults.some((r) => r.item?.name === name),
      FIXTURE_PLACE
    );

    const lookup = await page.evaluate(() => {
      const active = activeIconLookup();
      return {
        landmarkCount: active.landmark.size,
        treeCount: active.tree.size,
        opacity: markerOpacityFor("landmark", Array.from(active.landmark)[0]),
      };
    });
    expect(lookup.landmarkCount).toBe(1);
    expect(lookup.treeCount).toBe(0);
    expect(lookup.opacity).toBe(1);
  });

  test("Nearby is the way out of Search, and a street is offered once and can be navigated to", async ({ page }) => {
    await test.step("the nearby button is the way back out of search", async () => {
      await page.click("#searchToggle");
      await page.waitForFunction(
        () => document.getElementById("inspectorTitle")?.textContent?.includes("Find")
      );

      await page.click("#nearbyToggle");

      await page.waitForFunction(
        () => document.getElementById("inspectorTitle")?.textContent?.includes("Epping Forest")
      );
      await expect(page).not.toHaveURL(/\/search/);
    });
    await test.step("a street split across many map ways is offered once, and can be navigated to", async () => {
      await page.click("#searchToggle");
      await page.fill("#mapSearchInput", FIXTURE_ROAD);

      // Roads are not in the nearby list at all, so search is the only way to steer to one.
      const roadRows = page.locator('#mapSearchResults [data-search-type="road"]');
      await expect(roadRows.first()).toBeVisible();

      // OpenStreetMap splits this street into 164 separate ways; the list offers it once.
      const named = await page.evaluate((name) => {
        const ways = state.roads.filter((road) => road.name === name).length;
        const rows = searchMapFeatures(name)
          .filter((result) => result.type === "road" && result.item.name === name).length;
        return { ways, rows };
      }, FIXTURE_ROAD);
      expect(named.ways).toBeGreaterThan(1);
      expect(named.rows).toBe(1);

      await roadRows.first().click();

      await expect(page).toHaveURL(/#road=/);
    });
  });
});

test.describe("Searching the map with a location fix", () => {
  test.use({ geolocation: FOREST_LOCATION, permissions: ["geolocation"] });

  test.beforeEach(async ({ page }) => {
    await setup(page);
  });

  // The camera fit starts SEARCH_CAMERA_FIT_DEBOUNCE_MS after the last results recompute, then
  // animates. Wait for the viewport to actually change from its pre-search value, then for the
  // animation to finish (viewportAnimationTo clears once it lands), so it is never read mid-flight.
  async function waitForSearchFitToSettle(page, before) {
    await page.waitForFunction(
      (prev) => state.viewport.scale !== prev.scale || state.viewport.tx !== prev.tx || state.viewport.ty !== prev.ty,
      before
    );
    await page.waitForFunction(() => state.viewportAnimationTo == null);
  }

  test("the camera fit keeps the user's own position on screen alongside the matches", async ({ page }) => {
    await page.click("#searchToggle");
    const before = await page.evaluate(() => ({ scale: state.viewport.scale, tx: state.viewport.tx, ty: state.viewport.ty }));
    await page.fill("#mapSearchInput", FIXTURE_ROAD);
    await page.waitForFunction(
      (name) => state.searchHighlightResults.some((r) => r.item?.name === name),
      FIXTURE_ROAD
    );
    await waitForSearchFitToSettle(page, before);

    const onscreen = await page.evaluate(() => {
      const origin = nearbyOrigin();
      const point = worldToScreen(origin.point);
      // worldToScreen is in full-resolution canvas pixels (visibleCanvasRect). els.canvas.width is
      // not that space: the bitmap drops to a lower motion resolution while the camera moves, so
      // right after the fit lands it can still be half the size and reject an on-screen point.
      const rect = visibleCanvasRect();
      return point.x >= rect.x && point.x <= rect.x + rect.width && point.y >= rect.y && point.y <= rect.y + rect.height;
    });
    expect(onscreen).toBe(true);
  });

  test("a later GPS fix does not snap the camera back to the Nearby ring", async ({ page, context }) => {
    await page.click("#searchToggle");
    const before = await page.evaluate(() => ({ scale: state.viewport.scale, tx: state.viewport.tx, ty: state.viewport.ty }));
    await page.fill("#mapSearchInput", FIXTURE_ROAD);
    await page.waitForFunction(
      (name) => state.searchHighlightResults.some((r) => r.item?.name === name),
      FIXTURE_ROAD
    );
    await waitForSearchFitToSettle(page, before);
    const settledScale = await page.evaluate(() => state.viewport.scale);

    // A fresh GPS fix -- exactly what a real watchPosition update, or the foreground sensor
    // watchdog restarting a stale watch, delivers periodically regardless of whether the user
    // has actually moved.
    const nudged = { latitude: FOREST_LOCATION.latitude + 0.0003, longitude: FOREST_LOCATION.longitude };
    await context.setGeolocation({ ...nudged, accuracy: 5 });
    await page.waitForFunction(
      (target) => Math.abs(state.userLocation.latitude - target.latitude) < 0.0001,
      nudged
    );
    // Give any (wrongly re-triggered) ring fit's own animation time to finish landing, so a
    // regression would be caught here rather than racing this assertion.
    await waitForFrames(page, 60);

    const after = await page.evaluate(() => {
      const origin = nearbyOrigin();
      const point = worldToScreen(origin.point);
      const rect = visibleCanvasRect();
      return {
        scale: state.viewport.scale,
        userOnscreen: point.x >= rect.x && point.x <= rect.x + rect.width && point.y >= rect.y && point.y <= rect.y + rect.height,
      };
    });
    // The ring fit is a much wider/tighter scale than the search fit settled on above -- a
    // regression shows up as this scale jumping, not just as staying similar by coincidence.
    expect(after.scale).toBeCloseTo(settledScale, 1);
    expect(after.userOnscreen).toBe(true);
  });
});

test.describe("Searching while the tree data is still loading", () => {
  // Holds every tree request at the network boundary until the test releases it, so Search can be
  // opened while the trees are still on their way.
  async function holdTreeData(page) {
    let release;
    const released = new Promise((resolve) => { release = resolve; });
    await page.route(/data\/trees\/|Veteran_Tree_Register/, async (route) => {
      await released;
      await route.continue();
    });
    return release;
  }

  async function openSearchWithTreesHeld(page) {
    await skipOnboarding(page);
    await mockCowApi(page);
    const releaseTrees = await holdTreeData(page);
    await page.goto("/nearby");
    await expect(page.locator("#searchToggle")).toBeVisible();
    await expect(page.locator('[data-load-step="trees"]')).toHaveClass(/loading/);
    await page.click("#searchToggle");
    await page.fill("#mapSearchInput", "oak tree");
    return releaseTrees;
  }

  test("Search says the trees are still loading, then updates its results when they arrive while it is open", async ({ page }) => {
    const releaseTrees = await openSearchWithTreesHeld(page);
    await test.step("Search says results may be incomplete while the trees are still loading", async () => {
      await expect(page.locator("#mapSearchResults")).toContainText("Still loading trees, results may be incomplete");
      await expect(page.locator("#mapSearchResults")).not.toContainText("Nothing on the map matches");
    });
    await test.step("Search updates its results when the tree data arrives while it is open", async () => {
      await expect(page.locator("#mapSearchResults")).toContainText("Still loading trees");
      // The other map layers parse on the same main thread as the trees. Let them finish first, so the
      // time left after the trees are let go is the trees' own (on a slow machine it is otherwise spent on roads).
      for (const step of ["places", "paths", "roads", "environment"]) {
        await expect(page.locator(`[data-load-step="${step}"]`)).toHaveClass(/done/);
      }
      releaseTrees();
      await expect(page.locator('#mapSearchResults [data-search-type="tree"]').first()).toBeVisible();
      await expect(page.locator("#mapSearchResults")).not.toContainText("Still loading trees");
      await expect(page.locator("#mapSearchResults")).toContainText(/oak/i);
    });
  });

  // The note is about trees and places only. A slow roads, paths or environment download (the
  // biggest files, so the usual cause of a slow load) must not keep it on screen once both have landed.
  test("Search drops its still-loading note once trees and places land, even while the big map layers are still downloading", async ({ page }) => {
    await page.route(/data\/local-(roads|paths|environment)/, () => { /* never answered */ });
    const releaseTrees = await openSearchWithTreesHeld(page);
    await expect(page.locator("#mapSearchResults")).toContainText("Still loading trees");
    releaseTrees();
    await expect(page.locator('#mapSearchResults [data-search-type="tree"]').first()).toBeVisible();
    await expect(page.locator("#mapSearchResults")).not.toContainText("Still loading trees");
  });
});

test.describe("Search field visibility", () => {
  // WCAG 1.4.11: the outline of an input must reach 3:1 against what it sits next to.
  async function measureSearchFieldBorder(page) {
    return page.evaluate(() => {
      const parse = (c) => {
        const m = c.match(/rgba?\(([^)]+)\)/);
        const [r, g, b, a = 1] = m[1].split(/[ ,/]+/).filter(Boolean).map(Number);
        return { r, g, b, a };
      };
      const over = (top, under) => ({
        r: top.r * top.a + under.r * (1 - top.a),
        g: top.g * top.a + under.g * (1 - top.a),
        b: top.b * top.a + under.b * (1 - top.a),
        a: 1,
      });
      const lum = ({ r, g, b }) => {
        const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
        return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
      };
      const ratio = (a, b) => {
        const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
        return (hi + 0.05) / (lo + 0.05);
      };
      const field = document.querySelector(".search-field");
      const input = document.getElementById("mapSearchInput");
      const solidBg = (el) => {
        for (let n = el; n; n = n.parentElement) {
          const c = parse(getComputedStyle(n).backgroundColor);
          if (c.a > 0) return over(c, { r: 255, g: 255, b: 255, a: 1 });
        }
        return { r: 255, g: 255, b: 255, a: 1 };
      };
      // The outline a person sees: the wrapper's border when the input has none of its own.
      const visible = parseFloat(getComputedStyle(input).borderTopWidth) > 0 ? input : field;
      const cs = getComputedStyle(visible);
      const inside = solidBg(visible);
      const outside = solidBg(visible.parentElement);
      const border = over(parse(cs.borderTopColor), inside);
      return {
        width: parseFloat(cs.borderTopWidth),
        insideRatio: ratio(border, inside),
        outsideRatio: ratio(border, outside),
      };
    });
  }

  test("the search field outline stands out from the panel and the field fill (3:1)", async ({ page }) => {
    await setup(page);
    await page.click("#searchToggle");
    await expect(page.locator("#mapSearchInput")).toBeVisible();
    const m = await measureSearchFieldBorder(page);
    expect(m.width).toBeGreaterThan(0);
    expect(m.insideRatio).toBeGreaterThanOrEqual(3);
    expect(m.outsideRatio).toBeGreaterThanOrEqual(3);
  });
});

// A long search is made in pieces (renderSearchResults), with the last query's rows left up meanwhile: Enter must open the
// typed query's first result, not the row that happens to be on screen.
for (const [when, frames] of [["before its search has started", 0], ["while its search is under way", 1]]) {
  test(`Enter pressed ${when} commits the typed query, not the old results`, async ({ page }) => {
    await setup(page);
    await page.click("#searchToggle");
    await page.fill("#mapSearchInput", "Turpin");
    await expect(page.locator("#mapSearchResults .nearest-item").first()).toContainText("Turpin");
    await page.evaluate(async (frames) => {
      // Every reading of the clock moves a whole slice on, so the search takes pieces however fast the machine is.
      let now = performance.now();
      performance.now = () => (now += 30);
      const input = document.getElementById("mapSearchInput");
      input.value = "Lidl";
      input.dispatchEvent(new Event("input", { bubbles: true }));
      for (let i = 0; i < frames; i += 1) await new Promise((resolve) => requestAnimationFrame(resolve));
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    }, frames);
    if (await page.evaluate(() => isBottomSheetLayout() && matchMedia("(pointer: coarse)").matches)) {
      await expect(page.locator("#mapSearchInput")).toHaveValue("Lidl");
      await expect(page.locator("#mapSearchResults .nearest-item").first()).toContainText("Lidl");
      await expect(page).toHaveURL(/nearby\/search/);
    } else await expect(page.locator("#inspectorTitle")).toContainText("Lidl");
  });
}

// Far from the forest, a search for a common word matches thousands of trees and places. Ordering those by name used to rebuild
// the names on every comparison, so each keystroke froze the page (about 0.3 s on a desktop, more on a phone).
test.describe("Searching the map far from the forest", () => {
  test.use({ geolocation: { latitude: 51.5074, longitude: -0.1278, accuracy: 10 }, permissions: ["geolocation"] });

  test("typing a word that a walk title contains, far from the forest, does not stall the page", async ({ page }) => {
    await setup(page);
    await page.click("#searchToggle");
    await page.waitForFunction(() => state.searchScreenOpen);
    await page.evaluate(() => {
      window.__stalls = [];
      new PerformanceObserver((list) => { for (const entry of list.getEntries()) window.__stalls.push(entry.duration); })
        .observe({ entryTypes: ["longtask"] });
    });
    await page.locator("#mapSearchInput").pressSequentially("co", { delay: 150 });
    await expect(page.locator("#mapSearchResults .nearest-item").first()).toBeVisible();
    const stalls = await page.evaluate(() => window.__stalls);
    expect(Math.max(0, ...stalls), "longest stall while typing, ms").toBeLessThan(200);
  });
});

test.describe("Search's Walks tab", () => {
  test.beforeEach(async ({ page }) => { await setup(page); });

  test("reopening Search during a sliced tab change never focuses the previous screen's tab", async ({ page }) => {
    await page.waitForFunction(() => typeof loadedWalks === "function" && loadedWalks());
    await page.click("#searchToggle");
    await page.fill("#mapSearchInput", "Turpin");
    const walks = page.locator('#mapSearchResults [data-search-tab="walks"]');
    const places = page.locator('#mapSearchResults [data-search-tab="places"]');
    await walks.click();
    await expect(page.locator("#mapSearchResults .walk-card").first()).toBeVisible();

    const wasPending = await page.evaluate(() => {
      // Hold the *first* scan until its ordinary 24ms slice gives way. This makes the user action
      // sequence deterministic even on a fast computer; the real scan and rendering run unchanged.
      const scan = searchMapFeatureSteps;
      let held = true;
      searchMapFeatureSteps = function* (query) {
        while (held) yield;
        return yield* scan(query);
      };
      document.querySelector('#mapSearchResults [data-search-tab="places"]').click();
      const pending = _searchSliceTimer !== null;
      held = false;
      searchMapFeatureSteps = scan;
      document.getElementById("nearbyToggle").click();
      document.getElementById("searchToggle").click();
      // A focus from a previous screen is visible even if later focus moves elsewhere.
      window.__staleTabFocus = [];
      document.addEventListener("focusin", (event) => {
        if (event.target instanceof HTMLElement && event.target.matches("#mapSearchResults [data-search-tab]")) {
          window.__staleTabFocus.push(event.target.dataset.searchTab);
        }
      });
      return pending;
    });
    expect(wasPending, "the previous screen has a scan in progress").toBe(true);
    await expect(page.locator("#inspectorTitle")).toHaveText("Find");
    await expect(places).toHaveAttribute("aria-pressed", "true");
    await expect.poll(() => page.evaluate(() => _searchSliceTimer === null)).toBe(true);
    expect(await page.evaluate(() => window.__staleTabFocus)).toEqual([]);

    // Within the reopened screen, the current tab must still receive focus when explicitly selected.
    await walks.click();
    await expect(walks).toBeFocused();
    await places.click();
    await expect(places).toBeFocused();
  });

  test("walks sit under their own tab with a count, and the places and trees stay on the default tab", { tag: "@desktop" }, async ({ page }) => {
    await page.waitForFunction(() => typeof loadedWalks === "function" && loadedWalks());
    await page.click("#searchToggle");
    await page.fill("#mapSearchInput", "Turpin");
    const places = page.locator('#mapSearchResults [data-search-tab="places"]');
    const walks = page.locator('#mapSearchResults [data-search-tab="walks"]');
    await expect(walks).toContainText("Walks");
    // The count stands apart from its label ("Walks 1", never "Walks1").
    const gap = await walks.evaluate((tab) => {
      const label = document.createRange();
      label.selectNodeContents(tab.firstChild);
      return tab.querySelector(".search-tab-count").getBoundingClientRect().left - label.getBoundingClientRect().right;
    });
    expect(gap).toBeGreaterThanOrEqual(3);
    await expect(places).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("#mapSearchResults .walk-card")).toHaveCount(0);
    await walks.click();
    await expect(walks).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("#mapSearchResults .walk-card").first()).toContainText("Turpin");
    await places.click();
    await expect(page.locator("#mapSearchResults .walk-card")).toHaveCount(0);
  });
});


// Physical tags are not unique identifiers: the exact register record, not a shared number,
// is what each result opens. Real examples from the shipped register span kilometres.
test.describe("Repeated physical tree tags", () => {
  const near = {latitude:51.6316917, longitude:.0148862, accuracy:8};
  const far = {latitude:51.6846509, longitude:.0650528, accuracy:8};
  test.use({geolocation: near, permissions:["geolocation"]});
  test("GPS wins over a browse anchor for a reused tag, a later fix reorders and Enter does not choose for me", async ({page,context},testInfo) => {
    await setup(page);
    await page.waitForFunction(() => hasRealLocation() && state.trees.some(t => t.recordNumber === 19370 || String(t.recordNumber) === "19370") && state.trees.some(t => String(t.recordNumber) === "22859"));
    // The same state a deliberate pan/browse point leaves behind, at the other tree with the tag.
    await page.evaluate(pos => { state.nearbyAnchor={...pos,point:projectLonLat(pos.longitude,pos.latitude)}; },far);
    await page.click("#searchToggle");
    const input = page.locator("#mapSearchInput");
    const rows = page.locator("#mapSearchResults [data-search-type='tree'][data-search-key]");
    // Real Loughton tag reported by the owner. The third old result was an untagged Hornbeam
    // whose register record happens to be 15597, not another tree physically carrying the tag.
    await page.waitForFunction(() => state.trees.some(t=>String(t.recordNumber)==="15597") && state.trees.some(t=>String(t.recordNumber)==="24055") && state.trees.some(t=>String(t.recordNumber)==="430"));
    await input.fill("15597");
    await expect(rows).toHaveCount(2);
    await expect(page.locator("#mapSearchResults")).toContainText("2 tree records share this tag");
    expect((await rows.evaluateAll(elements=>elements.map(row=>row.dataset.searchKey))).sort()).toEqual(["r24055","r430"]);
    await expect(page.locator("#mapSearchResults")).not.toContainText("Off the map");
    await expect(page.locator("#mapSearchResults")).not.toContainText("Hornbeam");
    await page.screenshot({path:testInfo.outputPath("loughton-15597-exact.png")});
    await input.fill("02159");
    await expect(rows).toHaveCount(2);
    await expect(page.locator("#mapSearchResults")).toContainText("2 tree records share this tag");
    await expect(rows.first()).toHaveAttribute("data-search-key","r19370");
    await expect(rows.nth(1)).toHaveAttribute("data-search-key","r22859");
    await expect(rows.first()).toContainText("Hornbeam");
    await expect(rows.first()).toContainText("Record 19370");
    await expect(rows.first()).toContainText("from you");
    await expect(page.locator("#mapSearchResults")).not.toContainText("Off the map");
    await input.focus();
    // Accept a real new fix while the input remains untouched. It is the same query, with the
    // opposite record now nearest; the Search list, not just the direction arrow, must refresh.
    await context.setGeolocation(far);
    await expect.poll(() => page.evaluate(() => state.rawUserLocation?.latitude)).toBeCloseTo(far.latitude,5);
    await expect(rows.first()).toHaveAttribute("data-search-key","r22859",{timeout:15000});
    await expect(input).toHaveValue("02159");
    await expect(input).toBeFocused();
    await input.press("Enter");
    await expect(page).toHaveURL(/\/nearby\/search/);
    expect(await page.evaluate(() => state.selected)).toBeNull();
    await expect(rows.first()).toBeFocused();
    await page.screenshot({path:testInfo.outputPath("reused-tag-matches.png")});
    await rows.nth(1).click();
    await expect.poll(() => page.evaluate(() => String(state.selected?.item?.recordNumber))).toBe("19370");
    await expect(page.locator("#inspectorTitle")).toContainText("Hornbeam");
  });
});

test.describe("Repeated tags with no location", () => {
  test.use({permissions:[]});
  test("three same-species records and a shared single-digit tag show all matches without invented distances", async ({page},testInfo) => {
    await page.addInitScript(() => {
      const denied = (_good,bad) => { bad?.({code:1,message:"No location permission"}); };
      navigator.geolocation.getCurrentPosition=denied;
      navigator.geolocation.watchPosition=(_good,bad)=>{denied(null,bad);return 1;};
    });
    await setup(page);
    await page.waitForFunction(() => state.trees.filter(t => String(t.tagNumber) === "15031").length === 3 && state.trees.filter(t => String(t.tagNumber) === "9").length === 2);
    expect(await page.evaluate(() => hasRealLocation())).toBe(false);
    await page.click("#searchToggle");
    const input=page.locator("#mapSearchInput");
    await input.fill("15031");
    const rows=page.locator("#mapSearchResults [data-search-type='tree'][data-search-key]");
    await expect(page.locator("#mapSearchResults")).toContainText("3 tree records share this tag");
    await expect(rows).toHaveCount(3);
    await expect(page.locator("#mapSearchResults")).not.toContainText("Off the map");
    await expect(page.locator("#mapSearchResults")).toContainText("Share your location to order them nearest first");
    // Every physical tag match has a stable exact record key and no imaginary distance.
    for (const [i,key] of ["r25","r24082","r24083"].entries()) {
      await expect(rows.nth(i)).toHaveAttribute("data-search-key",key);
      await expect(rows.nth(i)).not.toContainText("from you");
    }
    await input.press("Enter");
    await expect(page).toHaveURL(/\/nearby\/search/);
    expect(await page.evaluate(()=>state.selected)).toBeNull();
    await page.screenshot({path:testInfo.outputPath("reused-tag-no-location.png")});
    await input.fill("9");
    await expect(page.locator("#mapSearchResults")).toContainText("2 tree records share this tag");
    await expect(rows).toHaveCount(2);
    await expect(rows.first()).toHaveAttribute("data-search-key","r24675");
    await expect(rows.nth(1)).toHaveAttribute("data-search-key","r24676");
  });
});

// The dedicated numeric form is only an entry point to the existing search. It must never
// choose a register identity for a physical tag that occurs in more than one place.
test.describe("Find tag-first entry", () => {
  test.use({geolocation:{latitude:51.656,longitude:.0637,accuracy:8},permissions:["geolocation"]});
  test("numeric draft, exact matches, actual painted map, Back and Escape @desktop", async ({page},testInfo) => {
    await setup(page);
    await page.waitForFunction(() => hasRealLocation() && state.trees.some(t => String(t.recordNumber) === "24055"));
    await page.locator("#searchToggle").click();
    await expect(page.locator("#searchToggle")).toHaveAccessibleName("Find");
    await expect(page.locator("#inspectorTitle")).toHaveText("Find");
    await expect(page).toHaveURL(/\/nearby\/search$/);
    const tag=page.getByRole("textbox",{name:"Tree tag number"});
    const input=page.locator("#mapSearchInput");
    const button=page.locator("#mapTagFind");
    await expect(tag).toBeVisible();
    await expect(input).toBeVisible();
    await expect(tag).toHaveAttribute("inputmode","numeric");
    const example = page.locator("#mapTagLookup .physical-tree-tag--example");
    await expect(example).toHaveText("27400");
    expect(await example.evaluate(el=>getComputedStyle(el, "::before").backgroundImage)).toContain("/data/icons/detail/tree-tag-plate-02-moss-left.webp");
    const nav = page.locator("#searchToggle svg");
    await expect(nav.locator('path[d="m16.7 16.9 5.1 5.1"]')).toHaveCount(0);
    await expect(nav.locator('circle')).toHaveCount(2);
    await expect(nav).toHaveAttribute("stroke","currentColor");
    await expect(nav.locator("linearGradient")).toHaveCount(0);
    await expect(nav.locator(".nav-fill")).toHaveCount(1);
    for (const control of [tag,button]) {
      expect((await control.boundingBox()).height).toBeGreaterThanOrEqual(44);
    }
    await page.screenshot({path:testInfo.outputPath("find-empty.png")});
    await tag.fill("15597");
    await expect(page).toHaveURL(/\/nearby\/search$/);
    expect(await page.evaluate(()=>state.searchQuery)).toBe("");
    await tag.press("Escape");
    await expect(tag).toHaveValue("");
    await expect(page).toHaveURL(/\/nearby\/search$/);
    await tag.fill("15597");
    await observePaintedSearch(page);
    await button.click();
    await expect(page).toHaveURL(/\/nearby\/search\?q=15597$/);
    await expect(input).toHaveValue("15597");
    await expect(page.locator("#mapTagLookup")).toBeHidden();
    const rows=page.locator("#mapSearchResults [data-search-type='tree'][data-search-key]");
    await expect(rows).toHaveCount(2);
    await expect(rows.locator(".physical-tree-tag--compact .physical-tree-tag-number")).toHaveText(["15597","15597"]);
    expect((await rows.evaluateAll(els=>els.map(row=>row.dataset.searchKey))).sort()).toEqual(["r24055","r430"]);
    const distances=await rows.evaluateAll(els=>els.map(row=>searchTagDistance(state.trees.find(t=>searchResultKey("tree",t)===row.dataset.searchKey))));
    expect(distances[0]).toBeLessThan(distances[1]);
    await expect(page.locator("#mapSearchResults")).not.toContainText("Off the map");
    expect(await page.evaluate(()=>state.selected)).toBeNull();
    await waitForPaintedSearch(page);
    await page.screenshot({path:testInfo.outputPath("find-duplicate-tag.png")});
    const finishes = await rows.locator(".physical-tree-tag--compact").evaluateAll(els => els.map(el => el.dataset.tagFinish));
    expect(new Set(finishes).size).toBe(2);
    const record=await rows.first().getAttribute("data-search-key");
    await rows.first().click();
    await expect.poll(()=>page.evaluate(()=>searchResultKey("tree",state.selected?.item))).toBe(record);
    const plate = page.locator(".tree-facts .physical-tree-tag--detail");
    await expect(plate).toHaveText("15597");
    await expect(plate).toHaveAttribute("data-tag-finish", finishes[0]);
    const artwork = await plate.evaluate(async el => {
      const art = getComputedStyle(el, "::before");
      const image = new Image();
      image.src = art.backgroundImage.slice(5, -2);
      await image.decode();
      return { width: parseFloat(art.width), height: parseFloat(art.height), baseWidth: el.offsetWidth, baseHeight: el.offsetHeight, pixels: image.naturalWidth };
    });
    expect(artwork.width).toBeGreaterThan(artwork.baseWidth);
    expect(artwork.height).toBeGreaterThan(artwork.baseHeight);
    expect(artwork.pixels).toBe(320);
    await expect(plate.locator(".physical-tree-tag-stamp")).toHaveCount(0);
    await plate.scrollIntoViewIfNeeded();
    await page.screenshot({path:testInfo.outputPath("find-tree-detail-tag.png")});
    await page.goBack();
    await expect(page).toHaveURL(/\/nearby\/search\?q=15597$/);
    await expect(rows).toHaveCount(2);
    await input.focus();
    await input.press("Escape");
    await expect(page).toHaveURL(/\/nearby\/search$/);
    await expect(tag).toBeVisible();
    await expect(input).toHaveValue("");
    await input.evaluate(el=>window.__findUniversalEditor=el);
    await input.fill("Railway Bell");
    await expect(page.locator("#mapSearchResults .nearest-item").first()).toContainText("Railway Bell");
    expect(await input.evaluate(el=>window.__findUniversalEditor===el && document.activeElement===el)).toBe(true);
    await waitForPaintedSearch(page);
  });

  for (const width of [320,390]) {
    test("compact "+width+"px dark layout, no horizontal overflow @desktop",async({page},testInfo)=>{
      await page.setViewportSize({width,height:width===320?640:844});
      await page.emulateMedia({colorScheme:"dark"});
      await setup(page,"/nearby/search");
      await expect(page.locator("#mapTagInput")).toBeVisible();
      await expect(page.locator("#mapSearchInput")).toBeVisible();
      const card=page.locator("#mapTagLookup");
      expect(await card.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
      const generalVisible = await page.locator("#mapSearchInput").evaluate(el => {
        const field = el.getBoundingClientRect(), scroll = el.closest(".inspector-scroll").getBoundingClientRect();
        return field.bottom <= scroll.bottom + 1 && field.top >= scroll.top;
      });
      expect(generalVisible).toBe(true);
      await page.screenshot({path:testInfo.outputPath("find-"+width+"-dark.png")});
    });
  }
});
