// @ts-check
const { test, expect } = require("@playwright/test");
const { setup, skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle, openMapSetup } = require("./helpers");

test.describe("Map setup", () => {
  test.beforeEach(async ({ page }) => {
    await setup(page);
  });

  const dialog = (page) => page.locator("#onboardingOverlay");
  const chip = (page, key) => page.locator(`#onboardingOverlay .rail-chip[data-key="${key}"]`);

  async function openFromSettings(page) {
    await page.locator("#settingsToggle").click();
    await page.getByRole("button", { name: "Map setup" }).click();
    await expect(dialog(page)).toBeVisible();
  }

  test("Settings Map setup opens one list of every category under its group heading, with Done", async ({ page }) => {
    await openFromSettings(page);
    const groups = await page.evaluate(() => FILTER_GROUPS.map((group) => ({
      // The Walks chip lists walks rather than places, so the list leaves it out and the merged group reads "Events".
      label: group.key === "events" ? "Events" : group.label,
      categories: group.subfilters.filter((sub) => !WALK_FILTER_KEYS.has(sub.key)).map((sub) => sub.label),
    })));
    await expect(dialog(page).getByRole("heading", { level: 3 })).toHaveText(groups.map((group) => group.label));
    for (const group of groups) {
      const section = dialog(page).getByRole("group", { name: group.label, exact: true });
      await expect(section.getByRole("button")).toHaveText(group.categories);
      for (const button of await section.getByRole("button").all()) await expect(button).toHaveAttribute("aria-pressed", /^(true|false)$/);
    }
    await expect(dialog(page).getByRole("button", { name: "Done" })).toBeInViewport();
    await expect(dialog(page).getByRole("button", { name: /^(Next|Back|← Back|Review each category|Skip the rest)$/ })).toHaveCount(0);
  });

  test("Done saves the chosen categories, returns to Settings and a reload keeps them", async ({ page }) => {
    await openFromSettings(page);
    await expect(chip(page, "events")).toHaveAttribute("aria-pressed", "true");
    await expect(chip(page, "parking"), "car parks are on by default").toHaveAttribute("aria-pressed", "true");
    await chip(page, "events").click();
    await expect(chip(page, "events")).toHaveAttribute("aria-pressed", "false");
    await chip(page, "underground").click();
    await expect(chip(page, "underground")).toHaveAttribute("aria-pressed", "true");
    await dialog(page).getByRole("button", { name: "Done" }).click();
    await expect(dialog(page)).toBeHidden();
    await expect(page).toHaveURL(/\/settings(?:\?.*)?$/);
    await expect(page.getByRole("button", { name: "Map setup" })).toBeFocused();

    await page.reload();
    await page.waitForFunction(() => typeof state !== "undefined" && state.dataLoaded === true);
    await waitForUiToSettle(page);
    const saved = await page.evaluate(() => loadStoredOverviewFilters());
    expect(saved).not.toContain("events");
    expect(saved).toContain("underground");
  });

  test("categories can be toggled from the keyboard", async ({ page }) => {
    await openFromSettings(page);
    await chip(page, "trees").focus();
    await page.keyboard.press("Space");
    await expect(chip(page, "trees")).toHaveAttribute("aria-pressed", "false");
    await page.keyboard.press("Tab");
    await expect(chip(page, "cows")).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(chip(page, "cows")).toHaveAttribute("aria-pressed", "false");
  });

  test("on a small phone the list scrolls to the last category while Done stays on screen", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await openFromSettings(page);
    const done = dialog(page).getByRole("button", { name: "Done" });
    await expect(done).toBeInViewport({ ratio: 1 });
    await expect(chip(page, "events")).not.toBeInViewport();
    await chip(page, "events").scrollIntoViewIfNeeded();
    await expect(chip(page, "events")).toBeInViewport({ ratio: 1 });
    await expect(done).toBeInViewport({ ratio: 1 });
    const sideways = await dialog(page).locator(".category-list").evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(sideways).toBeLessThanOrEqual(0);
  });

  test("on a short screen Map setup reopens at its heading after being scrolled and closed", async ({ page }) => {
    await page.setViewportSize({ width: 844, height: 390 });
    await openFromSettings(page);
    const heading = dialog(page).getByRole("heading", { name: "What would you like to see?" });
    await chip(page, "events").scrollIntoViewIfNeeded();
    await expect(heading).not.toBeInViewport();
    await dialog(page).getByRole("button", { name: "Done" }).click();
    await expect(dialog(page)).toBeHidden();

    await page.getByRole("button", { name: "Map setup" }).click();
    await expect(dialog(page)).toBeVisible();
    await expect(heading).toBeInViewport({ ratio: 1 });
  });

  test("the Nearby rail has no Map setup link, caption or Everything link; Map setup is in Settings", async ({ page }) => {
    await expect(page.locator("#inspectorBody .filter-rail")).toBeVisible();
    await expect(page.locator("#inspectorBody .filter-rail").getByRole("button", { name: /Map setup/ })).toHaveCount(0);
    await expect(page.locator("#inspectorBody .filter-rail").getByText("Everything", { exact: true })).toHaveCount(0);
    await expect(page.locator("#inspectorBody .filter-rail").getByText("Tap a group", { exact: false })).toHaveCount(0);
  });

  test("the close button preserves staged filter choices", async ({ page }) => {
    await openMapSetup(page);
    const first = page.locator('#onboardingOverlay .rail-chip[aria-pressed="true"]').first();
    const key = await first.getAttribute("data-key");
    await first.click();
    await page.getByRole("button", { name: "Close map setup" }).click();
    await expect(page.locator("#onboardingOverlay")).toBeHidden();
    expect(await page.evaluate((filterKey) => state.overviewFilters.includes(filterKey), key)).toBe(false);
  });

  test("closing Map setup with no change on a category landing keeps the landing, its list and the saved set", async ({ page }) => {
    await setup(page, "/nearby/food");
    const listedNames = page.locator("#inspectorBody .nearest-item .nearest-name");
    await expect(listedNames.first()).toBeVisible();
    // The landing's first rows are the shipped placeholder; the real list replaces them once the places have arrived.
    await page.waitForFunction(() => state.dataLoaded && !document.querySelector(".nearby-skeleton") && !_nearbySkeletonHold);
    const listBefore = await listedNames.allTextContents();
    expect(listBefore.length, "the landing lists places before Map setup opens").toBeGreaterThan(0);
    const urlBefore = page.url();
    const savedBefore = await page.evaluate(() => localStorage.getItem("forest-finds-filter-state-v1"));

    await openMapSetup(page);
    await expect(page.locator("#onboardingOverlay")).toBeVisible();
    await page.getByRole("button", { name: "Close map setup" }).click();
    await expect(page.locator("#onboardingOverlay")).toBeHidden();

    expect(page.url()).toBe(urlBefore);
    await expect(listedNames).toHaveText(listBefore);
    expect(await page.evaluate(() => localStorage.getItem("forest-finds-filter-state-v1"))).toBe(savedBefore);
  });

  test("closing Map setup with a change on a category landing saves it and moves the landing to plain Nearby", async ({ page }) => {
    await setup(page, "/nearby/food");
    await openMapSetup(page);
    await chip(page, "pubs").click();
    await page.getByRole("button", { name: "Close map setup" }).click();
    await expect(page.locator("#onboardingOverlay")).toBeHidden();

    await expect(page).toHaveURL(/\/nearby(?:\?radius=30)?$/);
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem("forest-finds-filter-state-v1")).filters.includes("pubs"))).toBe(false);
  });

  test("the legacy filter URL opens the single category list", async ({ page }) => {
    await page.goto("/nearby/filter");
    await expect(page.locator("#onboardingOverlay")).toBeVisible();
    await expect(page.getByRole("heading", { name: "What would you like to see?" })).toBeVisible();
    await expect(chip(page, "trees")).toBeVisible();
    await page.getByRole("button", { name: "Done" }).click();
    await expect(dialog(page)).toBeHidden();
    await expect(page).toHaveURL(/\/nearby(?:\?.*)?$/);
  });

  test("browser Back dismisses setup before returning to Nearby", async ({ page }) => {
    await openMapSetup(page);
    await expect(page.locator("#onboardingOverlay")).toBeVisible();
    await page.goBack();
    await expect(page.locator("#onboardingOverlay")).toBeHidden();
    await expect(page.locator("#inspector")).toContainText("Nearby");
  });

  for (const [how, close] of [
    ["browser Back", (page) => page.goBack()],
    ["the close button", (page) => page.getByRole("button", { name: "Close map setup" }).click()],
  ]) {
    test(`leaving Map setup from Settings by ${how} saves the change, stays on Settings and shows it on reopening`, async ({ page }) => {
      await openFromSettings(page);
      await expect(chip(page, "events")).toHaveAttribute("aria-pressed", "true");
      await chip(page, "events").click();
      await close(page);
      await expect(dialog(page)).toBeHidden();
      await expect(page).toHaveURL(/\/settings(?:\?.*)?$/);
      expect(await page.evaluate(() => loadStoredOverviewFilters())).not.toContain("events");

      await page.getByRole("button", { name: "Map setup" }).click();
      await expect(dialog(page)).toBeVisible();
      await expect(chip(page, "events")).toHaveAttribute("aria-pressed", "false");
      await expect(chip(page, "trees")).toHaveAttribute("aria-pressed", "true");
    });
  }

  for (const { width, height } of [{ width: 844, height: 390 }, { width: 568, height: 320 }, { width: 320, height: 568 }]) {
    test(`at ${width}x${height} with 200% text the list keeps more than one row of categories and Done stays on screen`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await openFromSettings(page);
      await page.addStyleTag({ content: "html { font-size: 200%; }" });
      await expect(dialog(page).getByRole("button", { name: "Done" })).toBeInViewport({ ratio: 1 });
      const fit = await dialog(page).evaluate((overlay) => {
        const list = overlay.querySelector(".category-list");
        const card = overlay.querySelector(".onboarding-card");
        const content = overlay.querySelector(".onboarding-content");
        // Where the heading scrolls with the list, scroll it away as a reader would.
        if (getComputedStyle(content).overflowY === "auto") content.scrollTop += list.getBoundingClientRect().top - content.getBoundingClientRect().top;
        // What is really visible of the list: inside itself and inside every scroller around it.
        let top = 0, bottom = window.innerHeight;
        for (let el = list; el !== overlay; el = el.parentElement) {
          if (getComputedStyle(el).overflowY === "visible") continue;
          top = Math.max(top, el.getBoundingClientRect().top);
          bottom = Math.min(bottom, el.getBoundingClientRect().bottom);
        }
        const first = list.querySelector(".rail-chip");
        return {
          visible: bottom - top,
          chip: first.getBoundingClientRect().height,
          sideways: Math.max(...[card, list, content].map((el) => el.scrollWidth - el.clientWidth)),
        };
      });
      expect(fit.visible, "more than one chip row of list is visible").toBeGreaterThan(fit.chip * 2);
      expect(fit.sideways).toBeLessThanOrEqual(0);
      const last = chip(page, "events");
      await last.scrollIntoViewIfNeeded();
      await expect(last).toBeInViewport({ ratio: 1 });
      await expect(dialog(page).getByRole("button", { name: "Done" })).toBeInViewport({ ratio: 1 });
      await expect(page.getByRole("button", { name: "Close map setup" })).toBeInViewport({ ratio: 1 });
    });
  }

  test("the map stays visible behind the setup dialog", async ({ page }) => {
    await openMapSetup(page);
    await expect(page.locator("#mapCanvas")).toBeVisible();
    await expect(page.locator("#onboardingOverlay")).toBeVisible();
  });

  test("can reopen setup while the previous modal is fading out", async ({ page }) => {
    // The suite runs with reduced motion, where the fade is skipped and its class never lingers.
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await openMapSetup(page);
    // Close and reopen in one browser task, so the reopen lands inside the fade however loaded
    // the runner is; separate Playwright calls can outlast the fade itself.
    const fadingWhenReopened = await page.evaluate(() => {
      const overlay = document.getElementById("onboardingOverlay");
      overlay.querySelector('[aria-label="Close map setup"]').click();
      const fading = overlay.classList.contains("fading-out");
      openFiltersScreen();
      return fading;
    });
    expect(fadingWhenReopened).toBe(true);
    await expect(page.locator("#onboardingOverlay")).toBeVisible();
    await expect(page.locator("#onboardingOverlay")).not.toHaveClass(/fading-out/);
    await expect(page.getByRole("heading", { name: "What would you like to see?" })).toBeVisible();
  });

  test("plays the card exit animation before closing", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await openMapSetup(page);
    const overlay = page.locator("#onboardingOverlay");
    await page.getByRole("button", { name: "Close map setup" }).dispatchEvent("click");
    expect(await overlay.evaluate((el) => el.hidden || el.classList.contains("fading-out"))).toBe(true);
    await expect(overlay).toBeHidden();
  });

  test("keeps the Nearby panel in place behind the setup dialog", async ({ page }) => {
    await openMapSetup(page);
    await expect(page.locator("#inspectorTitle")).toHaveText("Epping Forest Finds");
    await expect(page.locator("#inspector")).toHaveClass(/nearby-overview/);
  });

  test("clicking the translucent backdrop returns to the map", async ({ page }) => {
    await openMapSetup(page);
    const first = page.locator('#onboardingOverlay .rail-chip[aria-pressed="true"]').first();
    const key = await first.getAttribute("data-key");
    await first.click();
    await page.locator("#onboardingOverlay").click({ position: { x: 4, y: 4 } });
    await expect(page.locator("#onboardingOverlay")).toBeHidden();
    await expect(page.locator("#inspectorTitle")).toHaveText("Epping Forest Finds");
    expect(await page.evaluate((filterKey) => state.overviewFilters.includes(filterKey), key)).toBe(false);
  });

  test("pressing Escape closes the setup modal", async ({ page }) => {
    await openMapSetup(page);
    await expect(page.locator("#onboardingOverlay")).toBeVisible();
    const first = page.locator('#onboardingOverlay .rail-chip[aria-pressed="true"]').first();
    const key = await first.getAttribute("data-key");
    await first.click();
    await page.keyboard.press("Escape");
    await expect(page.locator("#onboardingOverlay")).toBeHidden();
    await expect(page.locator("#inspectorTitle")).toHaveText("Epping Forest Finds");
    expect(await page.evaluate((filterKey) => state.overviewFilters.includes(filterKey), key)).toBe(false);
  });

  test.describe("adding a filter whose matches are all outside the radius", () => {
    test.use({
      geolocation: { latitude: 51.665, longitude: 0.045, accuracy: 10 },
      permissions: ["geolocation"],
    });

    // The Nearby list still falls back to naming the closest match for a filter with nothing
    // inside the walking radius, but the map remains a survey of that radius. A distant fallback
    // must not make checking a category zoom the camera out to a place that is not shown.
    test("the map stays focused on the walking radius", async ({ page }) => {
      await setup(page);
      await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();

      const framing = await page.evaluate(async () => {
        const settle = async () => {
          for (let i = 0; i < 200; i += 1) {
            await new Promise((resolve) => setTimeout(resolve, 25));
            if (state.viewportAnimationTo == null) return;
          }
        };

        state.walkingDistanceMinutes = 5;
        setOverviewFilters(["trees"]);
        await settle();
        prepareCanvasForDraw();
        const ringOnlyScale = state.viewport.scale;

        const origin = nearbyOrigin();
        const radiusMetres = walkingDistanceToMetres(state.walkingDistanceMinutes);
        const candidate = ["underground", "national_rail", "bus"].find((key) => {
          const nearest = nearestOverviewEntryForFilter(key, origin.latitude, origin.longitude);
          return nearest && nearest.metres > radiusMetres;
        });
        if (!candidate) return null;

        setOverviewFilters(["trees", candidate]);
        await settle();
        prepareCanvasForDraw();

        const nearest = nearestOverviewEntryForFilter(candidate, origin.latitude, origin.longitude);
        const rect = bestVisibleCanvasRect();
        const screen = worldToScreen(nearest.item.point);
        return {
          candidate,
          ringOnlyScale,
          afterFilterScale: state.viewport.scale,
          onScreen: screen.x >= rect.x && screen.x <= rect.x + rect.width
            && screen.y >= rect.y && screen.y <= rect.y + rect.height,
        };
      });

      expect(framing, "the dataset should have at least one transport kind outside a 5 min walk").not.toBeNull();
      expect(framing.afterFilterScale, "checking a distant fallback must not zoom out the Nearby map")
        .toBeGreaterThanOrEqual(framing.ringOnlyScale * 0.999);
    });
  });


});

test.describe("Car parks by default", () => {
  // Standing in a car park: the list shows only the nearest few, so this one ranks first.
  test.use({ geolocation: { latitude: 51.656769, longitude: 0.037018 }, permissions: ["geolocation"] });
  const carParkRows = (page) => page.locator("#inspectorBody .nearest-item").filter({ hasText: /car park|parking/i });
  async function openNearby(page, savedFilters) {
    await skipOnboarding(page);
    await mockCowApi(page);
    if (savedFilters) {
      await page.addInitScript((filters) => localStorage.setItem("forest-finds-filter-state-v1", JSON.stringify({ filters, version: 2 })), savedFilters);
    }
    await gotoAndWaitForMap(page, "/nearby?radius=30");
    await page.waitForFunction(() => state.dataLoaded && !_nearbySkeletonHold);
  }
  const carParkPins = (page) => page.evaluate(() => [...buildNearbyIconLookup().landmark].filter((item) => item.category === "parking").length);

  test("a visitor who never chose filters sees car parks in Nearby and on the map", async ({ page }) => {
    await openNearby(page);
    await expect(carParkRows(page).first()).toBeVisible();
    expect(await carParkPins(page)).toBeGreaterThan(0);
  });

  test("visiting a category page and leaving it does not fix the visitor's categories", async ({ page }) => {
    await openNearby(page);
    await gotoAndWaitForMap(page, "/nearby/food");
    await page.waitForFunction(() => state.dataLoaded && !_nearbySkeletonHold);
    await page.locator("#nearbyToggle").click();
    await expect(carParkRows(page).first()).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem("forest-finds-filter-state-v1"))).toBeNull();

    await page.reload();
    await page.waitForFunction(() => typeof state !== "undefined" && state.dataLoaded && !_nearbySkeletonHold);
    await expect(carParkRows(page).first()).toBeVisible();
  });

  test("a saved choice without car parks is left alone", async ({ page }) => {
    await openNearby(page, ["trees", "pubs"]);
    await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
    await expect(carParkRows(page)).toHaveCount(0);
    expect(await carParkPins(page)).toBe(0);
  });
});
