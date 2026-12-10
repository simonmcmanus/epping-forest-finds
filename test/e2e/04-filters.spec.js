// @ts-check
const { test, expect } = require("@playwright/test");
const { setup, waitForUiToSettle, token } = require("./helpers");

test.describe("Map setup", () => {
  test.beforeEach(async ({ page }) => {
    await setup(page);
  });

  test("map setup control opens the guided filter setup", async ({ page }) => {
    await page.click("#filterToggle");
    await expect(page.locator("#onboardingOverlay")).toBeVisible();
    await expect(page.getByRole("heading", { name: "What would you like to see?" })).toBeVisible();
  });

  test("the first setup step explains what changing filters affects", async ({ page }) => {
    await page.click("#filterToggle");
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
    await page.click("#filterToggle");
    await page.locator('.onboarding-selection-item[data-group-key="food"]').click();
    await expect(page.getByRole("heading", { name: "Food" })).toBeVisible();
    await expect(page.locator(".onboarding-chip")).toHaveCount(4);
    await page.locator(".onboarding-nav .ob-back").click();
    await expect(page.getByRole("heading", { name: "What would you like to see?" })).toBeVisible();
  });

  test("the control reads as map setup and uses the layers icon", async ({ page }) => {
    const toggle = page.locator("#filterToggle");
    await expect(toggle).toHaveAttribute("aria-label", /Map setup/);
    await expect(toggle).toHaveAttribute("title", "Choose what appears on the map");
    await expect(toggle.locator("svg path").first()).toHaveAttribute("d", /m3\.5 7 8\.5/);
  });

  test("the layers count is named for hover and screen readers", async ({ page }) => {
    const count = page.locator("#filterCount");
    await expect(count).toBeVisible();
    const shown = (await count.textContent()).trim();
    await expect(count).toHaveAttribute("title", `${shown} categor${shown === "1" ? "y" : "ies"} shown`);
    await expect(page.locator("#filterToggle")).toHaveAccessibleName(new RegExp(`Map setup: ${shown} top-level filter`));
  });

  test("the close button preserves staged filter choices", async ({ page }) => {
    await page.click("#filterToggle");
    await page.getByRole("button", { name: "Review each category" }).click();
    const chip = page.locator('.onboarding-chip[aria-pressed="true"]').first();
    const key = await chip.getAttribute("data-key");
    await chip.click();
    await page.getByRole("button", { name: "Close map setup" }).click();
    await expect(page.locator("#onboardingOverlay")).toBeHidden();
    expect(await page.evaluate((filterKey) => state.overviewFilters.includes(filterKey), key)).toBe(false);
  });

  test("closing Map setup with no change on a category landing keeps the landing, its list and the saved set", async ({ page }) => {
    await setup(page, "/nearby/food");
    const listedNames = page.locator("#inspectorBody .nearest-item .nearest-name");
    await expect(listedNames.first()).toBeVisible();
    const listBefore = await listedNames.allTextContents();
    expect(listBefore.length, "the landing lists places before Map setup opens").toBeGreaterThan(0);
    const urlBefore = page.url();
    const savedBefore = await page.evaluate(() => localStorage.getItem("forest-finds-filter-state-v1"));

    await page.click("#filterToggle");
    await expect(page.locator("#onboardingOverlay")).toBeVisible();
    await page.getByRole("button", { name: "Close map setup" }).click();
    await expect(page.locator("#onboardingOverlay")).toBeHidden();

    expect(page.url()).toBe(urlBefore);
    await expect(listedNames).toHaveText(listBefore);
    expect(await page.evaluate(() => localStorage.getItem("forest-finds-filter-state-v1"))).toBe(savedBefore);
  });

  test("closing Map setup with a change on a category landing saves it and moves the landing to plain Nearby", async ({ page }) => {
    await setup(page, "/nearby/food");
    await page.click("#filterToggle");
    await page.locator('.onboarding-selection-item[data-group-key="food"]').click();
    await page.locator('.onboarding-chip[data-key="pubs"]').click();
    await page.getByRole("button", { name: "Close map setup" }).click();
    await expect(page.locator("#onboardingOverlay")).toBeHidden();

    await expect(page).toHaveURL(/\/nearby(?:\?radius=30)?$/);
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem("forest-finds-filter-state-v1")).filters.includes("pubs"))).toBe(false);
  });

  test("filter changes apply when the guided setup is done", async ({ page }) => {
    await page.click("#filterToggle");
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
    await page.click("#filterToggle");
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
    await page.click("#filterToggle");
    await expect(page.locator("#onboardingOverlay")).toBeVisible();
    await page.goBack();
    await expect(page.locator("#onboardingOverlay")).toBeHidden();
    await expect(page.locator("#inspector")).toContainText("Nearby");
  });

  test("the map stays visible behind the setup dialog", async ({ page }) => {
    await page.click("#filterToggle");
    await expect(page.locator("#mapCanvas")).toBeVisible();
    await expect(page.locator("#onboardingOverlay")).toBeVisible();
  });

  test("keeps the category step compact with its actions visible", async ({ page }) => {
    await page.click("#filterToggle");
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
    await page.click("#filterToggle");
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
    await page.click("#filterToggle");
    // Close and reopen in one browser task, so the reopen lands inside the fade however loaded
    // the runner is; separate Playwright calls can outlast the fade itself.
    const fadingWhenReopened = await page.evaluate(() => {
      const overlay = document.getElementById("onboardingOverlay");
      overlay.querySelector('[aria-label="Close map setup"]').click();
      const fading = overlay.classList.contains("fading-out");
      document.getElementById("filterToggle").click();
      return fading;
    });
    expect(fadingWhenReopened).toBe(true);
    await expect(page.locator("#onboardingOverlay")).toBeVisible();
    await expect(page.locator("#onboardingOverlay")).not.toHaveClass(/fading-out/);
    await expect(page.getByRole("heading", { name: "What would you like to see?" })).toBeVisible();
  });

  test("plays the card exit animation before closing", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.click("#filterToggle");
    const overlay = page.locator("#onboardingOverlay");
    await page.getByRole("button", { name: "Close map setup" }).dispatchEvent("click");
    expect(await overlay.evaluate((el) => el.hidden || el.classList.contains("fading-out"))).toBe(true);
    await expect(overlay).toBeHidden();
  });

  test("keeps the Nearby panel in place behind the setup dialog", async ({ page }) => {
    await page.click("#filterToggle");
    await expect(page.locator("#inspectorTitle")).toHaveText("Nearby");
    await expect(page.locator("#inspector")).toHaveClass(/nearby-overview/);
  });

  test("clicking the translucent backdrop returns to the map", async ({ page }) => {
    await page.click("#filterToggle");
    await page.getByRole("button", { name: "Review each category" }).click();
    const chip = page.locator('.onboarding-chip[aria-pressed="true"]').first();
    const key = await chip.getAttribute("data-key");
    await chip.click();
    await page.locator("#onboardingOverlay").click({ position: { x: 4, y: 4 } });
    await expect(page.locator("#onboardingOverlay")).toBeHidden();
    await expect(page.locator("#inspectorTitle")).toHaveText("Nearby");
    expect(await page.evaluate((filterKey) => state.overviewFilters.includes(filterKey), key)).toBe(false);
  });

  test("pressing Escape closes the setup modal", async ({ page }) => {
    await page.click("#filterToggle");
    await expect(page.locator("#onboardingOverlay")).toBeVisible();
    await page.getByRole("button", { name: "Review each category" }).click();
    const chip = page.locator('.onboarding-chip[aria-pressed="true"]').first();
    const key = await chip.getAttribute("data-key");
    await chip.click();
    await page.keyboard.press("Escape");
    await expect(page.locator("#onboardingOverlay")).toBeHidden();
    await expect(page.locator("#inspectorTitle")).toHaveText("Nearby");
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

  test("the map setup count badge uses the accent colour while filters are active", async ({ page }) => {
    const toggle = page.locator("#filterToggle");
    const badge = page.locator("#filterCount");
    await expect(badge).toBeVisible();
    // setNavScreenActive() strips .active on every nav render, so the "pop" state is only reachable by
    // holding the class here; the colour of that state is what the palette must own.
    await toggle.evaluate((el) => { el.classList.remove("screen-active"); el.classList.add("active"); });
    const accent = await token(page, "accent");
    const badgeBackground = await badge.evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(badgeBackground).toBe(accent);
  });


});
