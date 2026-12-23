// @ts-check
const { test, expect } = require("@playwright/test");
const { setup, skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle, waitForNearbyListStable, openMapSetup } = require("./helpers");

test.describe("Map setup", () => {
  test.beforeEach(async ({ page }) => {
    await setup(page);
  });

  test("the Settings Map setup row opens the guided filter setup", async ({ page }) => {
    await page.locator("#settingsToggle").click();
    await page.getByRole("button", { name: "Map setup" }).click();
    await expect(page.locator("#onboardingOverlay")).toBeVisible();
    await expect(page.getByRole("heading", { name: "What would you like to see?" })).toBeVisible();
  });

  test("the first setup step explains what changing filters affects", async ({ page }) => {
    await openMapSetup(page);
    await expect(page.locator("#onboardingOverlay")).toContainText("What would you like to see?");
    await expect(page.locator("#onboardingOverlay")).toContainText("Choose what appears on the map");
    await expect(page.locator("#onboardingOverlay")).toContainText("Tap a group to change it");
    await expect(page.locator("#onboardingOverlay")).toContainText("Nearby list");
    await expect(page.locator("#onboardingOverlay")).toContainText("Nature");
    await expect(page.locator("#onboardingOverlay")).not.toContainText("Currently set to");
    await expect(page.locator("#onboardingOverlay").locator(".onboarding-selection-item-group").first()).toHaveText(/^\d+ of \d+ shown$/);
    const summaryFits = await page.locator(".onboarding-selection-preview").evaluate((el) => el.scrollWidth <= el.clientWidth + 1);
    expect(summaryFits, "all category groups should fit without horizontal scrolling").toBe(true);
  });

  test("summary categories open their matching filter step", async ({ page }) => {
    await openMapSetup(page);
    await page.locator('.onboarding-selection-item[data-group-key="food"]').click();
    await expect(page.getByRole("heading", { name: "Food" })).toBeVisible();
    await expect(page.locator(".onboarding-chip")).toHaveCount(4);
    await page.locator(".onboarding-nav .ob-back").click();
    await expect(page.getByRole("heading", { name: "What would you like to see?" })).toBeVisible();
  });

  test("the Nearby rail has no Map setup link, caption or Everything link; Map setup is in Settings", async ({ page }) => {
    await expect(page.locator("#inspectorBody .filter-rail")).toBeVisible();
    await expect(page.locator("#inspectorBody .filter-rail").getByRole("button", { name: /Map setup/ })).toHaveCount(0);
    await expect(page.locator("#inspectorBody .filter-rail").getByText("Everything", { exact: true })).toHaveCount(0);
    await expect(page.locator("#inspectorBody .filter-rail").getByText("Tap a group", { exact: false })).toHaveCount(0);
  });

  test("the close button preserves staged filter choices", async ({ page }) => {
    await openMapSetup(page);
    await page.getByRole("button", { name: "Review each category" }).click();
    const chip = page.locator('.onboarding-chip[aria-pressed="true"]').first();
    const key = await chip.getAttribute("data-key");
    await chip.click();
    await page.getByRole("button", { name: "Close map setup" }).click();
    await expect(page.locator("#onboardingOverlay")).toBeHidden();
    expect(await page.evaluate((filterKey) => state.overviewFilters.includes(filterKey), key)).toBe(false);
  });

  test("closing Map setup with no change on a category landing keeps the landing, its list and the saved set", async ({ page }) => {
    // The state a visitor without a fix has (the default location), not setup()'s "no location at all", under which the
    // next redraw of any kind swaps the landing's shipped rows for every place on the map.
    await gotoAndWaitForMap(page, "/nearby/food");
    const listedNames = page.locator("#inspectorBody .nearest-item .nearest-name");
    await expect(listedNames.first()).toBeVisible();
    // Late datasets queue one more redraw after boot: let it land before the list is read.
    await waitForNearbyListStable(page);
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
    await page.locator('.onboarding-selection-item[data-group-key="food"]').click();
    await page.locator('.onboarding-chip[data-key="pubs"]').click();
    await page.getByRole("button", { name: "Close map setup" }).click();
    await expect(page.locator("#onboardingOverlay")).toBeHidden();

    await expect(page).toHaveURL(/\/nearby(?:\?radius=30)?$/);
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem("forest-finds-filter-state-v1")).filters.includes("pubs"))).toBe(false);
  });

  test("filter changes apply when the guided setup is done", async ({ page }) => {
    await openMapSetup(page);
    await page.getByRole("button", { name: "Review each category" }).click();
    // Move through Nature, Food, Transport, History, Locations and Stories to Events.
    for (let i = 0; i < 6; i += 1) {
      await page.getByRole("button", { name: "Next" }).click();
    }
    await page.locator('.onboarding-chip[data-key="events"]').click();
    await page.getByRole("button", { name: "Done" }).click();
    await expect(page.locator("#onboardingOverlay")).toBeHidden();
    await expect.poll(() => page.evaluate(() => state.overviewFilters.includes("events"))).toBe(false);
  });

  test("Done saves the chosen categories, and a reload shows the saved set", async ({ page }) => {
    await openMapSetup(page);
    await page.getByRole("button", { name: "Review each category" }).click();
    for (let i = 0; i < 6; i += 1) {
      await page.getByRole("button", { name: "Next" }).click();
    }
    await page.locator('.onboarding-chip[data-key="events"]').click();
    await page.getByRole("button", { name: "Done" }).click();
    await expect(page.locator("#onboardingOverlay")).toBeHidden();

    await page.reload();
    await page.waitForFunction(() => typeof state !== "undefined" && state.dataLoaded === true);
    await waitForUiToSettle(page);
    expect(await page.evaluate(() => state.overviewFilters.includes("events"))).toBe(false);
    expect(await page.evaluate(() => loadStoredOverviewFilters().includes("events"))).toBe(false);
  });

  test("the legacy filter URL opens the guided setup", async ({ page }) => {
    await page.goto("/nearby/filter");
    await expect(page.locator("#onboardingOverlay")).toBeVisible();
    await expect(page.getByRole("heading", { name: "What would you like to see?" })).toBeVisible();
  });

  test("browser Back dismisses setup before returning to Nearby", async ({ page }) => {
    await openMapSetup(page);
    await expect(page.locator("#onboardingOverlay")).toBeVisible();
    await page.goBack();
    await expect(page.locator("#onboardingOverlay")).toBeHidden();
    await expect(page.locator("#inspector")).toContainText("Nearby");
  });

  test("the map stays visible behind the setup dialog", async ({ page }) => {
    await openMapSetup(page);
    await expect(page.locator("#mapCanvas")).toBeVisible();
    await expect(page.locator("#onboardingOverlay")).toBeVisible();
  });

  test("keeps the category step compact with its actions visible", async ({ page }) => {
    await openMapSetup(page);
    const card = page.locator(".onboarding-card");
    await page.getByRole("button", { name: "Review each category" }).click();
    await expect(page.getByRole("heading", { name: "Nature" })).toBeVisible();
    const layout = await card.evaluate((el) => {
      const cardRect = el.getBoundingClientRect();
      const nextRect = el.querySelector(".ob-next").getBoundingClientRect();
      return {
        height: cardRect.height,
        actionsVisible: nextRect.bottom <= cardRect.bottom,
      };
    });
    expect(layout.height).toBeLessThanOrEqual(380);
    expect(layout.actionsVisible).toBe(true);
  });

  test("centers wrapped subcategories within the category step", async ({ page }) => {
    await openMapSetup(page);
    await page.getByRole("button", { name: "Review each category" }).click();
    await page.getByRole("button", { name: "Next" }).click();
    await expect(page.getByRole("heading", { name: "Food" })).toBeVisible();
    const measureRows = () => page.locator(".onboarding-chips").evaluate((el) => {
      const container = el.getBoundingClientRect();
      const chips = [...el.querySelectorAll(".onboarding-chip")].map((chip) => chip.getBoundingClientRect());
      const byTop = new Map();
      chips.forEach((chip) => {
        const top = Math.round(chip.top);
        const row = byTop.get(top) || [];
        row.push(chip);
        byTop.set(top, row);
      });
      return [...byTop.values()].map((row) => {
        const left = Math.min(...row.map((chip) => chip.left));
        const right = Math.max(...row.map((chip) => chip.right));
        return Math.abs((left + right) / 2 - (container.left + container.right) / 2);
      });
    });
    // The chips animate in, and a single read can land while they are still settling into rows. Wait for
    // the layout to reach two centred rows; if it never does, this still fails with what it measured.
    await expect.poll(async () => {
      const rows = await measureRows();
      return rows.length === 2 && rows.every((offset) => offset <= 1);
    }, { message: "the wrapped subcategories settle into two centred rows" }).toBe(true);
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
    await page.getByRole("button", { name: "Review each category" }).click();
    const chip = page.locator('.onboarding-chip[aria-pressed="true"]').first();
    const key = await chip.getAttribute("data-key");
    await chip.click();
    await page.locator("#onboardingOverlay").click({ position: { x: 4, y: 4 } });
    await expect(page.locator("#onboardingOverlay")).toBeHidden();
    await expect(page.locator("#inspectorTitle")).toHaveText("Epping Forest Finds");
    expect(await page.evaluate((filterKey) => state.overviewFilters.includes(filterKey), key)).toBe(false);
  });

  test("pressing Escape closes the setup modal", async ({ page }) => {
    await openMapSetup(page);
    await expect(page.locator("#onboardingOverlay")).toBeVisible();
    await page.getByRole("button", { name: "Review each category" }).click();
    const chip = page.locator('.onboarding-chip[aria-pressed="true"]').first();
    const key = await chip.getAttribute("data-key");
    await chip.click();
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
