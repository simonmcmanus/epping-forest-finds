// @ts-check
const { test, expect } = require("@playwright/test");
const { setup, skipOnboarding, mockCowApi, gotoAndWaitForMap, FIXTURE_TREE, openMapSetup } = require("./helpers");

test.describe("URL navigation", () => {
  test.describe("a URL opens the screen it names", () => {
    test("navigating to /nearby/filter opens the Map setup modal over Nearby", async ({ page }) => {
      await skipOnboarding(page);
      await mockCowApi(page);
      await gotoAndWaitForMap(page, "/nearby/filter");
      await expect(page).toHaveURL(/\/nearby\/filter(\?|$)/);
      await expect(page.locator("#onboardingOverlay")).toBeVisible();
      await expect(page.getByRole("heading", { name: "What would you like to see?" })).toBeVisible();
      await expect(page.locator("#nearbyToggle")).toHaveClass(/screen-active/);
    });

    test("navigating to /settings opens the settings screen on load", async ({ page }) => {
      await skipOnboarding(page);
      await mockCowApi(page);
      await gotoAndWaitForMap(page, "/settings");
      await expect(page).toHaveURL(/\/settings$/);
      await expect(page.locator("#settingsToggle")).toHaveClass(/screen-active/);
      await expect(page.locator("#settingsWalkMins")).toBeVisible();
    });

    test("navigating to /community opens the Community screen on load", async ({ page }) => {
      await skipOnboarding(page);
      await mockCowApi(page);
      await gotoAndWaitForMap(page, "/community");
      await expect(page).toHaveURL(/\/community$/);
      await expect(page.locator("#reportToggle")).toHaveClass(/screen-active/);
      await expect(page.locator("#inspectorTitle").last()).toContainText("Community");
      await expect(page.locator(".community-intro")).toContainText("Help keep the map right");
    });

    test("navigating to /feedback opens the feedback screen on load", async ({ page }) => {
      await skipOnboarding(page);
      await mockCowApi(page);
      await gotoAndWaitForMap(page, "/feedback");
      await expect(page).toHaveURL(/\/feedback$/);
      await expect(page.locator("#reportToggle")).toHaveClass(/screen-active/);
      await expect(page.locator("#reportDetails")).toBeVisible();
    });
  });

  test.describe("hash #tree=<key>", () => {
    test("navigating with a tree hash selects that tree", async ({ page }) => {
      await skipOnboarding(page);
      await mockCowApi(page);
      await gotoAndWaitForMap(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
      await expect(page.locator("#inspectorTitle")).toContainText(FIXTURE_TREE.commonName);
    });

    test("a link shared before the tree key changed still opens the tree it named", async ({ page }) => {
      // The old key was the tag number. Those links are out in the world, so findTreeByHashKey
      // still accepts them -- and must not resolve them to the unrelated record that happens
      // to share the number.
      await skipOnboarding(page);
      await mockCowApi(page);
      await gotoAndWaitForMap(page, `/nearby#tree=${FIXTURE_TREE.legacyHashKey}`);
      await expect(page.locator("#inspectorTitle")).toContainText(FIXTURE_TREE.commonName);
    });

    test("selecting a tree puts it in the URL and leaves a history entry behind it", async ({ page }) => {
      await setup(page);
      const historyBefore = await page.evaluate(() => window.history.length);

      // Select the tree from the search screen. Search is a screen in its own right, so the
      // trail is Nearby → Search → tree and back retraces it one screen at a time.
      await page.click("#searchToggle");
      await expect(page).toHaveURL(/\/nearby\/search$/);
      await page.fill("#mapSearchInput", FIXTURE_TREE.tagNumber);
      await page.locator("#mapSearchResults .nearest-item").first().click();
      await expect(page).toHaveURL(new RegExp(`tree=${FIXTURE_TREE.hashKey}`));

      // Each screen change is a navigation, so back has somewhere to go.
      const historyAfter = await page.evaluate(() => window.history.length);
      expect(historyAfter).toBe(historyBefore + 2);

      await page.goBack();
      await expect(page).toHaveURL(/\/nearby\/search(\?|$)/);

      await page.goBack();
      await page.waitForFunction(
        () => document.getElementById("inspectorTitle")?.textContent?.includes("Epping Forest")
      );
      await expect(page).toHaveURL(/\/nearby$/);
    });
  });

  test.describe("a place's Everything button without a location fix", () => {
    test("lists what is around the place within the walking radius, not every place, and keeps the saved filters", async ({ page }) => {
      await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
      await expect.poll(() => page.evaluate(() => state.selected?.type)).toBe("tree");
      expect(await page.evaluate(() => state.userLocation)).toBeNull();
      const savedBefore = await page.evaluate(() => localStorage.getItem("forest-finds-filter-state-v1"));

      await page.locator("#inspectorBody [data-action='walk-radius']").click();

      await expect.poll(() => page.evaluate(() => state.selected)).toBeNull();
      // With no fix of the reader's own, the list is centred on the place the button was on (a #near= address).
      await expect(page).toHaveURL(/#near=/);
      await expect(page.locator("#inspectorBody p.empty", { hasText: "Use your location to list the nearest" })).toHaveCount(0);
      const rows = page.locator("#inspectorBody .nearest-item[data-overview-type]");
      await expect(rows.first()).toBeVisible();
      // Within the walking radius of that place, so far fewer than every place in the forest.
      expect(await rows.count()).toBeLessThan(await page.evaluate(() => state.landmarks.length + state.trees.length));
      // The screen keeps the reader's own saved set rather than switching to every category.
      expect(await page.evaluate(() => state.overviewFilters.slice().sort().join(","))).toBe(
        await page.evaluate(() => loadStoredOverviewFilters().slice().sort().join(",")),
      );
      expect(await page.evaluate(() => localStorage.getItem("forest-finds-filter-state-v1"))).toBe(savedBefore);
    });
  });

  test.describe("back retraces the trail", () => {
    test("browser Back dismisses Map setup and returns to Nearby", async ({ page }) => {
      await setup(page);

      await openMapSetup(page);
      await expect(page).toHaveURL(/\/nearby\/filter(\?|$)/);
      await page.goBack();
      await expect(page).toHaveURL(/\/nearby$/);
      await expect(page.locator("#onboardingOverlay")).toBeHidden();
      await expect(page.locator("#nearbyToggle")).toHaveClass(/screen-active/);
    });

    test("forward replays it", async ({ page }) => {
      await setup(page);
      await openMapSetup(page);
      await expect(page).toHaveURL(/\/nearby\/filter(\?|$)/);
      await page.goBack();
      await expect(page).toHaveURL(/\/nearby$/);

      await page.goForward();
      await expect(page).toHaveURL(/\/nearby\/filter(\?|$)/);
      await expect(page.locator("#onboardingOverlay")).toBeVisible();
      await expect(page.locator("#nearbyToggle")).toHaveClass(/screen-active/);
    });

    test("the inspector back arrow still returns from Settings to Nearby", async ({ page }) => {
      await setup(page);
      await page.click("#settingsToggle");
      await expect(page.locator("#inspectorBack")).toBeVisible();

      await page.click("#inspectorBack");
      await expect(page).toHaveURL(/\/nearby$/);
      await expect(page.locator("#nearbyToggle")).toHaveClass(/screen-active/);
    });

    test("the inspector back arrow returns to Nearby when the app was opened straight onto a screen", async ({ page }) => {
      // Nothing of this app's own sits behind a link opened in a fresh tab, so the arrow must
      // not hand the user back to whatever they were browsing before.
      await setup(page, "/settings");
      await page.click("#inspectorBack");
      await expect(page).toHaveURL(/\/nearby$/);
      await expect(page.locator("#nearbyToggle")).toHaveClass(/screen-active/);
    });
  });

  test.describe("a hash edited by hand still drives the app", () => {
    test("clearing the hash returns to Nearby", async ({ page }) => {
      await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
      await expect(page.locator("#inspectorTitle")).toContainText(FIXTURE_TREE.commonName);
      await page.evaluate(() => { window.location.hash = ""; });
      // transitionInspectorBody() briefly creates two #inspectorTitle elements; use waitForFunction
      await page.waitForFunction(
        () => document.getElementById("inspectorTitle")?.textContent?.includes("Epping Forest")
      );
    });

    test("going back from the filter screen's own path returns to Nearby", async ({ page }) => {
      // Filters now lives at its own path (/filter) rather than a hash on top of Nearby, so
      // there is no hash left to hand-edit here -- back is the way to leave it in-page.
      await setup(page);
      await openMapSetup(page);
      await expect(page).toHaveURL(/\/nearby\/filter(\?|$)/);
      await page.goBack();
      await expect(page.locator("#nearbyToggle")).toHaveClass(/screen-active/);
      await expect(page.locator("#inspectorBody .rail-strip")).toBeVisible();
    });
  });

  test.describe("keyboard accessibility", () => {
    test("Nearby, Search, Feedback and Settings are always reachable by Tab, and so are the rail's seven group icons and its fold chevron, which ends the row", async ({ page }) => {
      // The nav row (#nearbyToggle/#searchToggle/#reportToggle/#settingsToggle) sits at the top
      // of #inspector, before any per-screen content, so it is the first thing Tab reaches after
      // the skip link on every screen. The rail follows: seven group icons, then the fold chevron that ends
      // the same row (see spec-data-rendering.md, "Nearby filter rail"). Location retry stays in its focused permission prompt instead of adding a
      // second inspector button ahead of the Nearby controls.
      await setup(page);
      await page.locator("body").evaluate((el) => el.focus());
      for (const id of ["nearbyToggle", "exploreToggle", "searchToggle", "settingsToggle", "reportToggle"]) {
        await page.keyboard.press("Tab");
        await expect(page.locator(`#${id}`)).toBeFocused();
      }
      await expect(page.locator("#inspectorBody .rail-strip")).toBeVisible();
      // Anything else the screen offers before the rail (a location prompt, say) may take a Tab or two first.
      for (let attempt = 0; attempt < 14; attempt += 1) {
        await page.keyboard.press("Tab");
        if (await page.evaluate(() => document.activeElement?.dataset?.railKey === "nature")) break;
      }
      await expect(page.locator('#inspectorBody .rail-ico[data-rail-key="nature"]')).toBeFocused();
      for (const key of ["food", "transport", "history", "locations", "stories", "events"]) {
        await page.keyboard.press("Tab");
        await expect(page.locator(`#inspectorBody .rail-ico[data-rail-key="${key}"]`)).toBeFocused();
      }
      await page.keyboard.press("Tab");
      await expect(page.getByRole("button", { name: "Hide categories", exact: true })).toBeFocused();
    });

    test("the nav row stays reachable with a place selected, and the rail drops out of the order", async ({ page }) => {
      // The rail only ever changes what Nearby shows, so it is not there -- and so
      // skipped by Tab -- whenever a place is selected.
      await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
      await page.locator("body").evaluate((el) => el.focus());
      await expect(page.locator("#inspectorBody .rail-strip")).toHaveCount(0);
      const order = ["inspectorBack", "nearbyToggle", "exploreToggle", "searchToggle", "settingsToggle", "reportToggle"];
      for (const id of order) {
        await page.keyboard.press("Tab");
        await expect(page.locator(`#${id}`)).toBeFocused();
      }
      // The map remains keyboard-operable, but never comes in front of the main nav's focus order.
      const url = page.url();
      await page.keyboard.press("Tab");
      await expect(page.locator("#mapCanvas")).toBeFocused();
      expect(await page.evaluate(() => getComputedStyle(els.mapStage, "::after").boxShadow)).not.toBe("none");
      await page.waitForFunction(() => !state.viewportAnimationTo);
      const scale = await page.evaluate(() => state.viewport.scale);
      await page.keyboard.press("-");
      await expect.poll(() => page.evaluate(() => state.viewport.scale)).toBeLessThan(scale * 0.95);
      expect(page.url()).toBe(url);
      await page.keyboard.press("Tab");
      await expect(page.locator("#recentreMapButton")).toBeFocused();
      // Visible zoom controls follow the GPS button (any compass/renderer action is skipped only when it is absent).
      for (let i = 0; i < 3 && !await page.locator("#mapZoomIn").evaluate((el) => el === document.activeElement); i++) await page.keyboard.press("Tab");
      await expect(page.locator("#mapZoomIn")).toBeFocused();
      await page.waitForFunction(() => !state.viewportAnimationTo);
      const beforeZoom = await page.evaluate(() => state.viewport.scale);
      await page.keyboard.press("Enter");
      await expect.poll(() => page.evaluate(() => state.viewport.scale)).toBeGreaterThan(beforeZoom * 1.05);
      expect(page.url()).toBe(url);
    });

    test("the focus ring is solid, not the low-contrast translucent one", async ({ page }) => {
      await setup(page);
      await page.locator("#nearbyToggle").focus();
      const outline = await page.locator("#nearbyToggle").evaluate((el) => getComputedStyle(el).outlineColor);
      // The old rgba(60, 99, 130, 0.35)/0.6 rings blended down to under the 3:1 contrast WCAG
      // 2.4.11 requires against the app's light backgrounds -- a keyboard user's focus was
      // moving, but nothing on screen showed it. An opaque colour computes as rgb(...), a translucent one as rgba(...).
      expect(outline).toMatch(/^rgb\(/);
    });
  });
  test.describe("quick taps on the nav tabs", () => {
    test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

    test("a second tap on a different tab right after the first still changes screen", async ({ page }) => {
      await setup(page);
      const settings = page.locator("#settingsToggle");
      const search = page.locator("#searchToggle");
      const [sBox, qBox] = await Promise.all([settings.boundingBox(), search.boundingBox()]);
      // Back-to-back taps with no wait between them, well inside the old 320ms double-tap window.
      const cdp = await page.context().newCDPSession(page);
      const tapAt = (box) => {
        const touchPoints = [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }];
        return [
          cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints }),
          cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }),
        ];
      };
      // Queue both taps at once so they land well inside the old 320ms double-tap window.
      await Promise.all([...tapAt(sBox), ...tapAt(qBox)]);
      await expect(search).toHaveClass(/screen-active/);
      await expect(settings).not.toHaveClass(/screen-active/);
      await expect(page).toHaveURL(/\/search/);
    });
  });
});

test.describe("Main navigation screen-reader semantics", () => {
  test("tabs are named once by their label and only the active tab carries aria-current", async ({ page }) => {
    await setup(page);
    const nav = page.getByRole("navigation", { name: "Main navigation" });
    for (const id of ["nearbyToggle", "exploreToggle", "searchToggle", "settingsToggle", "reportToggle"]) {
      await expect(page.locator(`#${id}`)).not.toHaveAttribute("aria-label", /.*/);
    }
    await expect(nav.getByRole("link", { name: "Search" })).toBeVisible();
    await expect(nav.getByRole("link", { name: "Nearby" })).toHaveAttribute("aria-current", "page");
    await expect(nav.locator('[aria-current="false"]')).toHaveCount(0);
    await expect(page.locator("#searchToggle")).not.toHaveAttribute("aria-current", /.*/);
    await page.click("#searchToggle");
    await expect(page.locator("#searchToggle")).toHaveAttribute("aria-current", "page");
    await expect(nav.locator('[aria-current="false"]')).toHaveCount(0);
    await expect(page.locator("#nearbyToggle")).not.toHaveAttribute("aria-current", /.*/);
  });

  test("on the Places screen Explore is selected and the primary Nearby tab remains available", async ({ page }) => {
    await setup(page, "/places/");
    const current = page.getByRole("navigation", { name: "Main navigation" }).locator('[aria-current="page"]');
    await expect(current).toHaveText("Explore");
    await expect(current).toHaveAccessibleName("Explore");
    await expect(page.getByRole("navigation", { name: "Main navigation" }).getByRole("link", { name: "Nearby" })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Epping Forest sections" }).getByRole("link", { name: "Nearby" })).toHaveCount(0);
  });

  test("the inspector is not a live region; screen changes are announced through a short status", async ({ page }) => {
    await setup(page);
    await expect(page.locator("#inspector")).not.toHaveAttribute("aria-live", /.*/);
    await page.click("#searchToggle");
    await expect(page.locator("#inspectorStatus")).toHaveText("Search");
    await expect(page.locator("#inspectorStatus")).toHaveAttribute("role", "status");
    await expect(page.locator("#inspector [aria-live]")).toHaveCount(0);
  });
  test("re-rendering Nearby with the same forest-wide title does not rewrite the status for screen readers", async ({ page }) => {
    await setup(page);
    await expect(page.locator("#inspectorStatus")).toHaveText("Epping Forest Finds");
    await page.evaluate(() => {
      window.__statusLog = [];
      new MutationObserver(() => { window.__statusLog.push(document.getElementById("inspectorStatus").textContent); })
        .observe(document.getElementById("inspectorStatus"), { childList: true, characterData: true, subtree: true });
      // Resolve once the debounced announcement for the re-render has run, so nothing is waited on by time.
      const realSetTimeout = window.setTimeout;
      window.__announceRan = new Promise((resolve) => {
        window.setTimeout = function (fn, delay, ...rest) {
          if (delay !== 250) return realSetTimeout.call(window, fn, delay, ...rest);
          window.setTimeout = realSetTimeout;
          return realSetTimeout.call(window, (...args) => { fn(...args); resolve(); }, delay, ...rest);
        };
      });
      selectOverview();
    });
    await page.evaluate(() => window.__announceRan);
    await page.click("#searchToggle");
    await expect(page.locator("#inspectorStatus")).toHaveText("Search");
    expect(await page.evaluate(() => window.__statusLog)).toEqual(["Search"]);
  });
});
