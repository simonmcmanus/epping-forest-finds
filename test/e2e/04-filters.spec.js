// @ts-check
const { test, expect } = require("@playwright/test");
const { openNearbyTab, setup, skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle, waitForNearbyListStable, openMapSetup, expandCategoryGroup, expandAllCategoryGroups } = require("./helpers");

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

  const groupToggle = (page, label) => dialog(page).getByRole("button", { name: new RegExp(`^${label}\\b`) });
  const groupSwitch = (page, label) => dialog(page).getByRole("checkbox", { name: `Show ${label}`, exact: true });

  test("the Nearby rail has no Map setup link; after browser Back Settings Map setup still opens one closed row per group", async ({ page }) => {
    await test.step("the Nearby rail has no Map setup link, caption or Everything link; Map setup is in Settings", async () => {
      await expect(page.locator("#inspectorBody .filter-rail")).toBeVisible();
      await expect(page.locator("#inspectorBody .filter-rail").getByRole("button", { name: /Map setup/ })).toHaveCount(0);
      await expect(page.locator("#inspectorBody .filter-rail").getByText("Everything", { exact: true })).toHaveCount(0);
      await expect(page.locator("#inspectorBody .filter-rail").getByText("Tap a group", { exact: false })).toHaveCount(0);
    });
    await test.step("browser Back dismisses setup before returning to Nearby", async () => {
      await openMapSetup(page);
      await expect(page.locator("#onboardingOverlay")).toBeVisible();
      await page.goBack();
      await expect(page.locator("#onboardingOverlay")).toBeHidden();
      await expect(page.locator("#nearbyToggle")).toHaveAttribute("aria-current", "page");
      await expect(page.locator("#inspectorBody .filter-rail")).toBeVisible();
    });
    await test.step("Settings Map setup opens one closed row per group, each with its count and switch, all on screen on a phone", async () => {
      await page.setViewportSize({ width: 390, height: 780 });
      await openFromSettings(page);
      for (const [label, count, on] of [["Nature", "2 of 3", true], ["Food", "1 of 4", true], ["Transport", "1 of 4", true],
        ["History", "1 of 4", true], ["Locations", "2 of 7", true], ["Stories", "Off", false]]) {
        await expect(groupToggle(page, label)).toContainText(count);
        await expect(groupToggle(page, label)).toHaveAttribute("aria-expanded", "false");
        await expect(groupSwitch(page, label)).toBeChecked({ checked: on });
        await expect(groupSwitch(page, label)).toBeInViewport({ ratio: 1 });
      }
      await expect(groupSwitch(page, "Events")).toBeChecked();
      await expect(groupSwitch(page, "Events")).toBeInViewport({ ratio: 1 });
      await expect(groupToggle(page, "Events"), "a single-type group has nothing to open").toHaveCount(0);
      await expect(dialog(page).getByRole("group", { name: "Events", exact: true })).toContainText("1 of 1");
      await expect(dialog(page).locator(".rail-chip:visible")).toHaveCount(0);
      await expect(dialog(page).getByRole("button", { name: "Done" })).toBeInViewport({ ratio: 1 });
      const overflow = await dialog(page).locator(".category-list").evaluate((el) => el.scrollHeight - el.clientHeight);
      expect(overflow, "nothing to scroll on a 390x780 phone").toBeLessThanOrEqual(0);
    });
  });

  test("a row opens and closes its group's types, and more than one group can be open", async ({ page }) => {
    await openFromSettings(page);
    const groups = await page.evaluate(() => FILTER_GROUPS.filter((group) => group.key !== "events").map((group) => ({
      label: group.label, categories: group.subfilters.map((sub) => sub.label),
    })));
    for (const group of groups) {
      await groupToggle(page, group.label).click();
      await expect(groupToggle(page, group.label)).toHaveAttribute("aria-expanded", "true");
      await expect(dialog(page).getByRole("group", { name: group.label, exact: true }).locator(".rail-chip:visible")).toHaveText(group.categories);
    }
    await expect(chip(page, "trees"), "the first group stays open").toBeVisible();
    await groupToggle(page, "Nature").click();
    await expect(groupToggle(page, "Nature")).toHaveAttribute("aria-expanded", "false");
    await expect(chip(page, "trees")).toBeHidden();
    await expect(chip(page, "pubs")).toBeVisible();
  });

  test("the legacy filter URL opens the category list, where turning a group off and on restores its types", async ({ page }) => {
    await test.step("the legacy filter URL opens the single category list", async () => {
      await page.goto("/nearby/filter");
      await expect(page.locator("#onboardingOverlay")).toBeVisible();
      await expect(page.getByRole("heading", { name: "What would you like to see?" })).toBeVisible();
      await expect(groupSwitch(page, "Nature")).toBeVisible();
      await page.getByRole("button", { name: "Done" }).click();
      await expect(dialog(page)).toBeHidden();
      await expect(page).toHaveURL(/\/nearby(?:\?.*)?$/);
    });
    await test.step("turning a group off clears its types and turning it back on restores what was chosen", async () => {
      await openFromSettings(page);
      await expandCategoryGroup(page, "Food");
      await chip(page, "cafes").click();
      await expect(groupToggle(page, "Food")).toContainText("2 of 4");
      await groupSwitch(page, "Food").click();
      await expect(groupSwitch(page, "Food")).not.toBeChecked();
      await expect(groupToggle(page, "Food")).toContainText("Off");
      for (const key of ["pubs", "restaurants", "cafes", "shops"]) await expect(chip(page, key)).toHaveAttribute("aria-pressed", "false");
      await groupSwitch(page, "Food").click();
      await expect(groupToggle(page, "Food")).toContainText("2 of 4");
      await expect(chip(page, "pubs")).toHaveAttribute("aria-pressed", "true");
      await expect(chip(page, "cafes")).toHaveAttribute("aria-pressed", "true");
      await expect(chip(page, "shops")).toHaveAttribute("aria-pressed", "false");
    });
  });

  test("turning the last type off turns the group switch off, and any type turns it on", async ({ page }) => {
    await openFromSettings(page);
    await expandCategoryGroup(page, "Food");
    await chip(page, "pubs").click();
    await expect(groupSwitch(page, "Food")).not.toBeChecked();
    await expect(groupToggle(page, "Food")).toContainText("Off");
    await chip(page, "shops").click();
    await expect(groupSwitch(page, "Food")).toBeChecked();
    await expect(groupToggle(page, "Food")).toContainText("1 of 4");
  });

  test("turning on a group that had nothing chosen picks its usual types, or all of them where it has none", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("forest-finds-filter-state-v1", JSON.stringify({ filters: ["trees"], version: 2 })));
    await page.reload();
    await page.waitForFunction(() => typeof state !== "undefined" && state.dataLoaded === true);
    await openFromSettings(page);
    await groupSwitch(page, "Locations").click();
    await expect(groupToggle(page, "Locations")).toContainText("2 of 7");
    await groupSwitch(page, "Stories").click();
    await expect(groupToggle(page, "Stories")).toContainText("4 of 4");
    await dialog(page).getByRole("button", { name: "Done" }).click();
    expect((await page.evaluate(() => loadStoredOverviewFilters())).sort())
      .toEqual(["art", "campsites", "churches", "film_tv", "legends", "literature", "trees"]);
  });

  test("Done saves the chosen categories, returns to Settings and a reload keeps them", async ({ page }) => {
    await openFromSettings(page);
    await expect(groupSwitch(page, "Events")).toBeChecked();
    await expandCategoryGroup(page, "Transport");
    await expect(chip(page, "parking"), "car parks are on by default").toHaveAttribute("aria-pressed", "true");
    await groupSwitch(page, "Events").click();
    await expect(groupSwitch(page, "Events")).not.toBeChecked();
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

  test("groups open, switch and toggle types from the keyboard", async ({ page }) => {
    await openFromSettings(page);
    const nature = groupToggle(page, "Nature");
    await nature.focus();
    await page.keyboard.press("Enter");
    await expect(nature).toHaveAttribute("aria-expanded", "true");
    await page.keyboard.press("Tab");
    await expect(groupSwitch(page, "Nature")).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(chip(page, "trees")).toBeFocused();
    await page.keyboard.press("Space");
    await expect(chip(page, "trees")).toHaveAttribute("aria-pressed", "false");
    await page.keyboard.press("Tab");
    await expect(chip(page, "cows")).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(chip(page, "cows")).toHaveAttribute("aria-pressed", "false");
    await groupSwitch(page, "Nature").focus();
    await page.keyboard.press("Space");
    await expect(groupSwitch(page, "Nature")).toBeChecked();
    await expect(groupSwitch(page, "Nature")).toBeFocused();
  });

  test("the close button and the backdrop keep staged choices, and a small phone scrolls the list with Done on screen", async ({ page }) => {
    await test.step("the close button preserves staged filter choices", async () => {
      await openMapSetup(page);
      await expandCategoryGroup(page, "Nature");
      const first = page.locator('#onboardingOverlay .rail-chip[aria-pressed="true"]').first();
      const key = await first.getAttribute("data-key");
      await first.click();
      await page.getByRole("button", { name: "Close map setup" }).click();
      await expect(page.locator("#onboardingOverlay")).toBeHidden();
      expect(await page.evaluate((filterKey) => state.overviewFilters.includes(filterKey), key)).toBe(false);
    });
    await test.step("clicking the translucent backdrop returns to the map", async () => {
      await openMapSetup(page);
      await expandCategoryGroup(page, "Nature");
      const first = page.locator('#onboardingOverlay .rail-chip[aria-pressed="true"]').first();
      const key = await first.getAttribute("data-key");
      await first.click();
      await page.locator("#onboardingOverlay").click({ position: { x: 4, y: 4 } });
      await expect(page.locator("#onboardingOverlay")).toBeHidden();
      await expect(page.locator("#inspectorTitle")).toHaveText("Epping Forest Finds");
      expect(await page.evaluate((filterKey) => state.overviewFilters.includes(filterKey), key)).toBe(false);
    });
    await test.step("on a small phone the list scrolls to the last group while Done stays on screen", async () => {
      await page.setViewportSize({ width: 320, height: 568 });
      await openFromSettings(page);
      await expandCategoryGroup(page, "Locations");
      const done = dialog(page).getByRole("button", { name: "Done" });
      await expect(done).toBeInViewport({ ratio: 1 });
      const last = groupSwitch(page, "Events");
      await expect(last).not.toBeInViewport();
      await last.scrollIntoViewIfNeeded();
      await expect(last).toBeInViewport({ ratio: 1 });
      await expect(done).toBeInViewport({ ratio: 1 });
      const sideways = await dialog(page).locator(".category-list").evaluate((el) => el.scrollWidth - el.clientWidth);
      expect(sideways).toBeLessThanOrEqual(0);
    });
  });

  test("opening a group low in the list brings its types into view", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 640 });
    await openFromSettings(page);
    await expandCategoryGroup(page, "Stories");
    await expect(chip(page, "art")).toBeInViewport({ ratio: 1 });
  });

  test("on a short screen Map setup reopens at its heading, closed again, after being scrolled and closed", async ({ page }) => {
    await page.setViewportSize({ width: 844, height: 390 });
    await openFromSettings(page);
    const heading = dialog(page).getByRole("heading", { name: "What would you like to see?" });
    await expandCategoryGroup(page, "Nature");
    await groupSwitch(page, "Events").scrollIntoViewIfNeeded();
    await expect(heading).not.toBeInViewport();
    await dialog(page).getByRole("button", { name: "Done" }).click();
    await expect(dialog(page)).toBeHidden();

    await page.getByRole("button", { name: "Map setup" }).click();
    await expect(dialog(page)).toBeVisible();
    await expect(heading).toBeInViewport({ ratio: 1 });
    await expect(groupToggle(page, "Nature")).toHaveAttribute("aria-expanded", "false");
  });

  test("closing Map setup with no change on a category landing keeps the landing, its list and the saved set", async ({ page }) => {
    // The state a visitor without a fix has (the default location), not setup()'s "no location at all", under which the
    // next redraw of any kind swaps the landing's shipped rows for every place on the map.
    await gotoAndWaitForMap(page, "/nearby/food");
    const listedNames = page.locator("#inspectorBody .nearest-item .nearest-name");
    await expect(listedNames.first()).toBeVisible();
    // The landing's first rows are the page's own shipped ones; wait until no late data refresh can still replace them.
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
    await expandCategoryGroup(page, "Food");
    await chip(page, "pubs").click();
    await page.getByRole("button", { name: "Close map setup" }).click();
    await expect(page.locator("#onboardingOverlay")).toBeHidden();

    await expect(page).toHaveURL(/\/nearby(?:\?radius=30)?$/);
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem("forest-finds-filter-state-v1")).filters.includes("pubs"))).toBe(false);
  });

  for (const [how, close] of [
    ["browser Back", (page) => page.goBack()],
    ["the close button", (page) => page.getByRole("button", { name: "Close map setup" }).click()],
  ]) {
    test(`leaving Map setup from Settings by ${how} saves the change, stays on Settings and shows it on reopening`, async ({ page }) => {
      await openFromSettings(page);
      await expect(groupSwitch(page, "Events")).toBeChecked();
      await groupSwitch(page, "Events").click();
      await close(page);
      await expect(dialog(page)).toBeHidden();
      await expect(page).toHaveURL(/\/settings(?:\?.*)?$/);
      expect(await page.evaluate(() => loadStoredOverviewFilters())).not.toContain("events");

      await page.getByRole("button", { name: "Map setup" }).click();
      await expect(dialog(page)).toBeVisible();
      await expect(groupSwitch(page, "Events")).not.toBeChecked();
      await expect(groupSwitch(page, "Nature")).toBeChecked();
    });
  }

  for (const { width, height } of [{ width: 844, height: 390 }, { width: 568, height: 320 }, { width: 320, height: 568 }]) {
    test(`at ${width}x${height} with 200% text the list keeps more than one group row and Done stays on screen`, async ({ page }) => {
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
        const first = list.querySelector(".category-list-row");
        return {
          visible: bottom - top,
          row: first.getBoundingClientRect().height,
          sideways: Math.max(...[card, list, content].map((el) => el.scrollWidth - el.clientWidth)),
        };
      });
      expect(fit.visible, "more than one group row of list is visible").toBeGreaterThan(fit.row * 1.5);
      expect(fit.sideways).toBeLessThanOrEqual(0);
      await expandAllCategoryGroups(page);
      expect(await dialog(page).locator(".category-list").evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
      const last = groupSwitch(page, "Events");
      await last.scrollIntoViewIfNeeded();
      await expect(last).toBeInViewport({ ratio: 1 });
      await expect(dialog(page).getByRole("button", { name: "Done" })).toBeInViewport({ ratio: 1 });
      await expect(page.getByRole("button", { name: "Close map setup" })).toBeInViewport({ ratio: 1 });
    });
  }

  const done = (page) => dialog(page).getByRole("button", { name: "Done" });
  const savedState = (page) => page.evaluate(() => ({
    stored: localStorage.getItem("forest-finds-filter-state-v1"),
    saved: loadStoredOverviewFilters(),
    shown: state.overviewFilters.slice(),
  }));

  async function switchEveryGroupOff(page) {
    const on = dialog(page).locator(".category-list input:checked");
    while (await on.count()) await on.first().click();
  }

  test("with everything off Done is disabled, and a saved Walks choice does not count as a pick", async ({ page }) => {
    await test.step("with everything switched off, Done is disabled and says Pick at least one until something is picked", async () => {
      await openFromSettings(page);
      await expect(done(page)).toBeEnabled();
      await expect(dialog(page).getByText("Pick at least one")).toHaveCount(0);

      await switchEveryGroupOff(page);
      await expect(done(page)).toBeDisabled();
      await expect(dialog(page).getByText("Pick at least one")).toBeVisible();
      await expect(dialog(page).getByRole("status")).toHaveText("Pick at least one");
      await expect(done(page)).toHaveAccessibleDescription("Pick at least one");

      await expandCategoryGroup(page, "Food");
      await chip(page, "cafes").click();
      await expect(done(page)).toBeEnabled();
      await expect(dialog(page).getByText("Pick at least one")).toHaveCount(0);
      await chip(page, "cafes").click();
      await expect(done(page)).toBeDisabled();

      await groupSwitch(page, "Events").click();
      await expect(done(page)).toBeEnabled();
      await expect(dialog(page).getByText("Pick at least one")).toHaveCount(0);
      await done(page).click();
      await expect(dialog(page)).toBeHidden();
      expect((await savedState(page)).saved).toEqual(["events"]);
    });
    await test.step("a saved Walks choice does not count as picking something in Map setup", async () => {
      await page.evaluate(() => saveFilterSet(["trees", "walks"]));
      await openMapSetup(page);
      await groupSwitch(page, "Nature").click();
      await expect(done(page)).toBeDisabled();
      await expect(dialog(page).getByText("Pick at least one")).toBeVisible();
    });
  });

  for (const [how, close] of [
    ["the close button", (page) => page.getByRole("button", { name: "Close map setup" }).click()],
    ["Escape", (page) => page.keyboard.press("Escape")],
    ["the backdrop", (page) => page.locator("#onboardingOverlay").click({ position: { x: 4, y: 4 } })],
    ["browser Back", (page) => page.goBack()],
  ]) {
    test(`leaving Map setup by ${how} with everything switched off keeps the choices saved before`, async ({ page }) => {
      await page.evaluate(() => saveFilterSet(["trees", "pubs"]));
      const before = await savedState(page);
      await openFromSettings(page);
      await switchEveryGroupOff(page);
      await close(page);
      await expect(dialog(page)).toBeHidden();
      await expect(page).toHaveURL(/\/settings(?:\?.*)?$/);
      expect(await savedState(page)).toEqual(before);

      await page.getByRole("button", { name: "Map setup" }).click();
      await expect(groupSwitch(page, "Nature")).toBeChecked();
      await expect(groupSwitch(page, "Food")).toBeChecked();
      await expect(groupSwitch(page, "Events")).not.toBeChecked();
      await expect(done(page)).toBeEnabled();
    });
  }

  test("Escape closes Map setup, and the map stays visible behind it when reopened", async ({ page }) => {
    await test.step("pressing Escape closes the setup modal", async () => {
      await openMapSetup(page);
      await expect(page.locator("#onboardingOverlay")).toBeVisible();
      await expandCategoryGroup(page, "Nature");
      const first = page.locator('#onboardingOverlay .rail-chip[aria-pressed="true"]').first();
      const key = await first.getAttribute("data-key");
      await first.click();
      await page.keyboard.press("Escape");
      await expect(page.locator("#onboardingOverlay")).toBeHidden();
      await expect(page.locator("#inspectorTitle")).toHaveText("Epping Forest Finds");
      expect(await page.evaluate((filterKey) => state.overviewFilters.includes(filterKey), key)).toBe(false);
    });
    await test.step("the map stays visible behind the setup dialog", async () => {
      await openMapSetup(page);
      await expect(page.locator("#mapCanvas")).toBeVisible();
      await expect(page.locator("#onboardingOverlay")).toBeVisible();
    });
  });

  test("Map setup plays its exit animation and can be reopened while fading out", async ({ page }) => {
    await test.step("plays the card exit animation before closing", async () => {
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await openMapSetup(page);
      const overlay = page.locator("#onboardingOverlay");
      await page.getByRole("button", { name: "Close map setup" }).dispatchEvent("click");
      expect(await overlay.evaluate((el) => el.hidden || el.classList.contains("fading-out"))).toBe(true);
      await expect(overlay).toBeHidden();
    });
    await test.step("can reopen setup while the previous modal is fading out", async () => {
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
  });

  test("keeps the Nearby panel in place behind the setup dialog", async ({ page }) => {
    await openMapSetup(page);
    await expect(page.locator("#inspectorTitle")).toHaveText("Epping Forest Finds");
    await expect(page.locator("#inspector")).toHaveClass(/nearby-overview/);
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

  test("a visitor who never chose filters keeps car parks in Nearby after visiting a category page", async ({ page }) => {
    await openNearby(page);
    await test.step("a visitor who never chose filters sees car parks in Nearby and on the map", async () => {
      await expect(carParkRows(page).first()).toBeVisible();
      expect(await carParkPins(page)).toBeGreaterThan(0);
    });
    await test.step("visiting a category page and leaving it does not fix the visitor's categories", async () => {
      await gotoAndWaitForMap(page, "/nearby/food");
      await page.waitForFunction(() => state.dataLoaded && !_nearbySkeletonHold);
      await page.locator("#nearbyToggle").click();
      await openNearbyTab(page);
      await expect(carParkRows(page).first()).toBeVisible();
      expect(await page.evaluate(() => localStorage.getItem("forest-finds-filter-state-v1"))).toBeNull();

      await page.reload();
      await page.waitForFunction(() => typeof state !== "undefined" && state.dataLoaded && !_nearbySkeletonHold);
      await expect(carParkRows(page).first()).toBeVisible();
    });
  });

  test("a saved choice without car parks is left alone", async ({ page }) => {
    await openNearby(page, ["trees", "pubs"]);
    await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
    await expect(carParkRows(page)).toHaveCount(0);
    expect(await carParkPins(page)).toBe(0);
  });
});
