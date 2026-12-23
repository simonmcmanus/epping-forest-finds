// @ts-check
const { test, expect } = require("@playwright/test");
const { setup, skipOnboarding, mockCowApi, gotoAndWaitForMap, FIXTURE_TREE, settleMapIconsAndDraw, waitForFrames, waitForUiToSettle, renderedColor, waitForNearbyListStable, token, transparent, openMapSetup } = require("./helpers");


const FOREST_LOCATION = { latitude: 51.665, longitude: 0.045, accuracy: 10 };

// Fires trusted-enough PointerEvents directly at the map canvas to drive the pinch handlers in
// js/nav.js. setPointerCapture/releasePointerCapture throw for a synthetic (non-active) pointer
// id, so they're stubbed here -- harmless, since the pinch logic itself never depends on real
// capture behaviour, only on the pointerdown/pointermove/pointerup sequence.
async function firePinch(page, { startHalfGap, endHalfGap, step = 10 }) {
  await page.evaluate(({ startHalfGap, endHalfGap, step }) => {
    const canvas = els.canvas;
    canvas.setPointerCapture = () => {};
    canvas.releasePointerCapture = () => {};
    const rect = canvas.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const fire = (type, id, x, y) => canvas.dispatchEvent(new PointerEvent(type, {
      pointerId: id, clientX: x, clientY: y, bubbles: true, cancelable: true, pointerType: "touch",
    }));
    const direction = endHalfGap >= startHalfGap ? step : -step;
    fire("pointerdown", 1001, cx - startHalfGap, cy);
    fire("pointerdown", 1002, cx + startHalfGap, cy);
    for (let gap = startHalfGap + direction; direction > 0 ? gap <= endHalfGap : gap >= endHalfGap; gap += direction) {
      fire("pointermove", 1001, cx - gap, cy);
      fire("pointermove", 1002, cx + gap, cy);
    }
    fire("pointerup", 1001, cx - endHalfGap, cy);
    fire("pointerup", 1002, cx + endHalfGap, cy);
  }, { startHalfGap, endHalfGap, step });
}

test.describe("Overview / Nearby screen", () => {
  test.beforeEach(async ({ page }) => {
    await page.route("**/api/community/overlay", (route) => route.abort("failed")); // pre-feature pixels: the overlay never lands, so no tree carries the cue
    await setup(page);
  });

  test("homepage title uses the product name in overview mode", async ({ page }) => {
    await expect(page.locator("#inspectorTitle")).toHaveText("Epping Forest Finds");
  });

  test("labelled navigation stays readable and separate from the inspector panel at narrow widths", async ({ page }) => {
    await page.click("#settingsToggle");
    await expect(page.locator("#inspectorBack")).toBeVisible();
    await expect(page.locator(".inspector-actions .nav-label")).toHaveText(["Explore", "Search", "Settings", "Community"]);
    await page.locator(".inspector-actions").evaluate(nav => nav.getAnimations({ subtree: true }).forEach(animation => animation.finish()));
    for (const width of [320, 390, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      await expect.poll(async () => page.locator(".inspector-actions").evaluate(nav => {
        // The nav items are real links (app.html), not buttons.
        const buttons = [...nav.querySelectorAll("a")];
        const navBox = nav.getBoundingClientRect();
        // The nav bar is its own card now (see app.html), not part of #inspector -- above the
        // panel on desktop, below it (pinned to the bottom of the screen) on mobile. Either way
        // the two must never overlap, which is the whole point of separating them.
        const panel = document.getElementById("inspector").getBoundingClientRect();
        return buttons.map((button, i) => {
          const box = button.getBoundingClientRect();
          const label = button.querySelector(".nav-label").getBoundingClientRect();
          const icon = button.querySelector(".nav-icon").getBoundingClientRect();
          return { target: box.width >= 44 && box.height >= 44,
            artwork: icon.width === 22 && icon.height === 22,
            fits: box.left >= navBox.left && box.right <= navBox.right && label.left >= box.left && label.right <= box.right,
            separate: (!i || buttons[i - 1].getBoundingClientRect().right <= box.left)
              && (navBox.bottom <= panel.top || navBox.top >= panel.bottom) };
        });
      })).toEqual(Array(4).fill({ target: true, artwork: true, fits: true, separate: true }));
    }
  });

  test("mobile navigation clears the device safe area and keeps its sheet separated", async ({ page }) => {
    const session = await page.context().newCDPSession(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await session.send("Emulation.setSafeAreaInsetsOverride", {
      insets: { top: 0, left: 0, right: 0, bottom: 34 },
    });
    const nav = page.locator(".inspector-actions");
    const navBottom = () => nav.evaluate((el) => parseFloat(getComputedStyle(el).bottom));
    // The same nav with no inset is the baseline; with a 34px inset it must sit exactly the inset higher.
    await session.send("Emulation.setSafeAreaInsetsOverride", { insets: { bottom: 0 } });
    await expect.poll(async () => page.evaluate(() => !!document.querySelector(".inspector-actions"))).toBe(true);
    const resting = await navBottom();
    const restingGap = await page.evaluate(() => Math.round(document.querySelector(".inspector-actions").getBoundingClientRect().top - document.getElementById("inspector").getBoundingClientRect().bottom));
    await session.send("Emulation.setSafeAreaInsetsOverride", { insets: { top: 0, left: 0, right: 0, bottom: 34 } });
    await expect.poll(navBottom).toBe(resting + 34);
    await expect.poll(async () => page.evaluate(() => {
      const nav = document.querySelector(".inspector-actions").getBoundingClientRect();
      const sheet = document.getElementById("inspector").getBoundingClientRect();
      return Math.round(nav.top - sheet.bottom);
    })).toBe(restingGap);
    expect(restingGap, "the sheet and the nav are separated").toBeGreaterThan(0);
    await session.send("Emulation.setSafeAreaInsetsOverride", { insets: { bottom: 0 } });
    await expect.poll(navBottom).toBe(resting);
  });

  test("mobile inspector keeps space below its title and can be manually resized", async ({ page }) => {
    const mobileSheet = await page.evaluate(() => window.innerWidth <= 760
      || window.matchMedia("(orientation: landscape) and (pointer: coarse) and (max-height: 500px)").matches);
    test.skip(!mobileSheet, "the inspector is a side panel on desktop");

    // The Nearby filter rail sits flush against the title by design (its negative top margin), so
    // the space that matters is between the rail and the content below it (the section tab strip sits above
    // the rail, so it is not "content below"); without a rail, between the title and the first content.
    const title = await page.locator(".inspector-title-section").boundingBox();
    const rail = page.locator("#inspectorBody > .filter-rail");
    const above = (await rail.count()) ? await rail.boundingBox() : title;
    const firstBodyChild = await ((await rail.count())
      ? page.locator("#inspectorBody > .filter-rail ~ *").first()
      : page.locator("#inspectorBody > :not(.town-tabs)").first()).boundingBox();
    expect(firstBodyChild.y - (above.y + above.height)).toBeGreaterThanOrEqual(13);

    const panel = page.locator("#inspector");
    const before = (await panel.boundingBox()).height;
    const handleLocator = page.locator("#inspectorDragHandle");
    await expect(handleLocator).toHaveAttribute("aria-valuemin", "20");
    await expect(handleLocator).toHaveAttribute("aria-valuemax", "85");
    await expect(handleLocator).toHaveAttribute("aria-valuenow", "50");
    const handle = await handleLocator.boundingBox();
    await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
    await page.mouse.down();
    await page.mouse.move(handle.x + handle.width / 2, handle.y - 120, { steps: 5 });
    await page.mouse.up();
    await expect(handleLocator).toHaveAttribute("aria-valuenow", /^(6[0-9]|7[0-9])$/);
    await expect.poll(async () => (await panel.boundingBox()).height).toBeGreaterThan(before + 80);

    await handleLocator.focus();
    await page.keyboard.press("Home");
    await expect(handleLocator).toHaveAttribute("aria-valuenow", "20");
    await page.keyboard.press("End");
    await expect(handleLocator).toHaveAttribute("aria-valuenow", "85");
  });

  test("screen title icons match the back button size even when Back is hidden", async ({ page }) => {
    for (const id of ["settingsToggle", "searchToggle", "nearbyToggle", "reportToggle"]) {
      await page.locator(`#${id}`).click();
      const icon = page.locator("#inspectorTitleEmoji .title-icon").last();
      await expect(icon).toBeVisible();
      // The glyph is decorative (not tappable) and half the shared 84px title slot, so the 44px minimum
      // applies to the slot the icon sits in; the glyph itself only has to stay clearly visible.
      // The icon is replaced as the screen switches, so read it through a retrying poll: a read that
      // lands on a detached icon (null box) is retried against the one now on screen.
      const slot = page.locator("#inspectorTitleEmoji");
      await expect.poll(async () => (await slot.boundingBox())?.width ?? 0).toBeGreaterThanOrEqual(44);
      await expect.poll(async () => (await slot.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
      await expect.poll(async () => (await icon.boundingBox())?.width ?? 0).toBeGreaterThanOrEqual(42);
    }
  });

  test("screen title icons are drawn bare, with no border or tile behind them", async ({ page }) => {
    for (const id of ["settingsToggle", "searchToggle", "nearbyToggle", "reportToggle"]) {
      await page.locator(`#${id}`).click();
      const wrapper = page.locator("#inspectorTitleEmoji");
      await expect(wrapper.locator(".title-icon").last()).toBeVisible();
      expect(await wrapper.evaluate((el) => parseFloat(getComputedStyle(el).borderTopWidth))).toBe(0);
      expect(await wrapper.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe(await transparent(page));
    }
  });

  test("navigation keeps Map setup as an overlay over Nearby", async ({ page }) => {
    const nav = page.getByRole("navigation", { name: "Main navigation" });
    for (const [id, title] of [["searchToggle", "Search"], ["reportToggle", "Community"], ["settingsToggle", "Settings"], ["nearbyToggle", "Epping Forest Finds"]]) {
      await page.locator(`#${id}`).click();
      await expect(nav.locator('[aria-current="page"]')).toHaveCount(1);
      await expect(page.locator(`#${id}`)).toHaveAttribute("aria-current", "page");
      await expect(page.locator("#inspectorTitle").last()).toContainText(title);
    }

    // Map setup opens a modal, so Nearby stays the current screen while the map setup is in progress.
    await openMapSetup(page);
    await expect(page.getByRole("dialog", { name: "Set up Epping Forest Finds" })).toBeVisible();
    await expect(page.locator("#inspectorTitle").last()).toContainText("Epping Forest Finds");
    await expect(page.locator("#nearbyToggle")).toHaveAttribute("aria-current", "page");
    await page.getByRole("button", { name: "Review each category" }).click();
    await page.locator('.onboarding-chip[data-key="trees"]').click();
    await page.getByRole("button", { name: "Close map setup" }).click();
    await page.click("#nearbyToggle");
    await expect(page.locator("#nearbyToggle")).toHaveAttribute("aria-current", "page");
    await expect(page.locator("#inspectorBody .rail-strip")).toBeVisible();
  });

  test("nav press previews clear when released outside, but remain through the tab click", async ({ page }) => {
    const search = page.locator("#searchToggle");
    await search.dispatchEvent("pointerdown", { bubbles: true, pointerId: 1, pointerType: "touch" });
    await page.dispatchEvent("body", "pointerup", { bubbles: true, pointerId: 1, pointerType: "touch" });
    await expect(search).not.toHaveClass(/nav-pressing/);

    await search.dispatchEvent("pointerdown", { bubbles: true, pointerId: 2, pointerType: "touch" });
    await search.dispatchEvent("pointerup", { bubbles: true, pointerId: 2, pointerType: "touch" });
    await expect(search).toHaveClass(/nav-pressing/);
    await search.click();
    await expect(search).toHaveClass(/screen-active/);
  });

  test("selection camera refit does not wait for a removed inspector height transition", async ({ page }) => {
    const elapsedMs = await page.evaluate(() => new Promise((resolve) => {
      const inspector = els.inspector;
      inspector.classList.add("minimized");
      const original = window.ensureUserAndSelectionVisible;
      const startedAt = performance.now();
      window.ensureUserAndSelectionVisible = () => {
        window.ensureUserAndSelectionVisible = original;
        inspector.classList.remove("minimized");
        resolve(performance.now() - startedAt);
      };
      zoomToSelection();
    }));
    expect(elapsedMs, "fixed-height inspector should refit on the next layout frame").toBeLessThan(150);
  });

  test("the nav bar stays usable regardless of the inspector sheet's minimized state", async ({ page }) => {
    // The nav bar is no longer part of #inspector (see app.html), so minimizing the sheet must
    // not affect it at all -- unlike the sheet's own chrome (header, body), which does hide.
    await page.evaluate(() => setInspectorMinimized(true));
    await expect(page.locator("#inspector")).toHaveClass(/minimized/);
    const fits = await page.locator(".inspector-actions > a, .inspector-actions > button").evaluateAll(buttons => buttons.every(button => {
      const nav = button.closest(".inspector-actions").getBoundingClientRect();
      const box = button.getBoundingClientRect();
      return box.top >= nav.top && box.bottom <= nav.bottom && box.height >= 44;
    }));
    expect(fits).toBe(true);
    await page.click("#settingsToggle");
    await expect(page.locator("#inspector")).not.toHaveClass(/minimized/);
    await expect(page.locator("#settingsToggle")).toHaveAttribute("aria-current", "page");
  });

  test("inspector body prompts for location when GPS is not available", async ({ page }) => {
    // Without geolocation, overviewNearestHtml() returns an empty-state message
    await expect(page.locator("#inspectorBody .empty")).toBeVisible();
  });

  test.describe("with mocked GPS inside the forest", () => {
    test.use({
      geolocation: { latitude: 51.665, longitude: 0.045, accuracy: 10 },
      permissions: ["geolocation"],
    });

    test("inspector body shows nearest items when location is available", async ({ page }) => {
      await setup(page);
      await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
    });

    test("Nearby with one filter heads the panel with its name and has no walking-radius chip", async ({ page }) => {
      await setup(page);
      await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();

      // One filter selected: the panel title names the kind and the results heading says "Trees nearby".
      await page.evaluate(() => {
        state.walkingDistanceMinutes = 5;
        setOverviewFilters(["trees"]);
        selectOverview();
      });

      await expect(page.locator("#inspectorTitle")).toHaveText("Trees");
      await expect(page.locator("#inspectorType")).toContainText("Trees around");
      await expect(page.locator("#inspectorBody .nearby-category-results h3")).toHaveText("Trees nearby");
      await expect(page.locator("#inspectorBody .nearby-radius-row")).toHaveCount(0);
      await expect(page.locator("[data-action='toggle-radius']")).toHaveCount(0);
    });

    test("distant fallback cows are not counted as within the walking radius", async ({ page }) => {
      await page.evaluate(() => {
        const origin = nearbyOrigin();
        state.cows = [0.04, 0.05, 0.06].map((offset, index) => {
          const latitude = origin.latitude + offset;
          const longitude = origin.longitude;
          return { serialNo: `far-cow-${index}`, latitude, longitude, point: projectLonLat(longitude, latitude) };
        });
        state.walkingDistanceMinutes = 30;
        setOverviewFilters(["cows"]);
        selectOverview();
      });

      await expect(page.locator("#inspectorBody .nearby-category-results h3")).toHaveText("Cows nearby");
      await expect(page.locator("#inspectorBody")).toContainText("No cows found nearby.");
      await expect(page.locator("#inspectorBody .nearest-item.out-of-radius")).toHaveCount(3);
      await page.screenshot({ path: `/tmp/nearby-cows-${test.info().project.name}.png` });
    });

    test("nearby entries show passive distance and walk-time metadata", async ({ page }) => {
      await setup(page);
      const walkInfo = page.locator("#inspectorBody .nearest-item .nearest-walk").first();
      await expect(walkInfo).toBeVisible();
      await expect(walkInfo).not.toHaveClass(/walk-chip/);
      await expect(walkInfo).toContainText(/\b(?:\d+\s*m|\d+(?:\.\d+)?\s*km)\s*·\s*(?:<\s*1\s*min|\d+\s*min|\d+h(?:\s*\d+min)?)/);
    });

    test("the Nearby list has no walking-radius chip, and its heading sentence shows instead", async ({ page }) => {
      await setup(page);
      await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
      await expect(page.locator("#inspectorBody .nearby-radius-row")).toHaveCount(0);
      await expect(page.locator("[data-action='toggle-radius']")).toHaveCount(0);
      await expect(page.locator("#inspectorBody .nearby-summary")).toHaveText(/around/);
    });

    test("arrow keys step through the nearby list, and Enter opens the focused row", async ({ page }) => {
      await setup(page);
      const rows = page.locator("#inspectorBody .nearest-item");
      await expect(rows.first()).toBeVisible();
      const rowCount = await rows.count();
      expect(rowCount, "the fixture data produces enough nearby rows to step through").toBeGreaterThanOrEqual(3);

      await rows.first().focus();
      const firstItem = await rows.first().evaluate((el) => ({ type: el.dataset.overviewType, key: el.dataset.overviewKey }));

      await page.keyboard.press("ArrowDown");
      await expect(rows.nth(1)).toBeFocused();
      await page.keyboard.press("ArrowDown");
      await expect(rows.nth(2)).toBeFocused();

      await page.keyboard.press("ArrowUp");
      await expect(rows.nth(1)).toBeFocused();
      await page.keyboard.press("ArrowUp");
      await expect(rows.first()).toBeFocused();
      // Nearby has no field above the list -- ArrowUp on the first row is a no-op.
      await page.keyboard.press("ArrowUp");
      await expect(rows.first()).toBeFocused();

      await page.keyboard.press("Enter");
      await page.waitForFunction(() => Boolean(state.selected));
      const selectedMatches = await page.evaluate((item) => {
        const key = (() => {
          switch (item.type) {
            case "tree": return typeof treeHashKey === "function" && treeHashKey(state.selected.item);
            case "landmark": return typeof placeHashKey === "function" && placeHashKey(state.selected.item);
            case "cow": return typeof cowKey === "function" && cowKey(state.selected.item);
            case "path": return typeof pathHashKey === "function" && pathHashKey(state.selected.item);
            default: return null;
          }
        })();
        return state.selected?.type === item.type && key === item.key;
      }, firstItem);
      expect(selectedMatches).toBe(true);
    });
  });

  test("the Nearby rail at rest is just the one strip row of icons and chevron, and only Nearby shows it", async ({ page }) => {
    // It only ever changes what Nearby and the map show. Map setup is in Settings, not a rail link.
    const rail = page.locator("#inspectorBody .filter-rail");
    await expect(rail).toBeVisible();
    const heights = await rail.evaluate((nav) => ({
      nav: nav.getBoundingClientRect().height,
      strip: nav.querySelector(".rail-strip").getBoundingClientRect().height,
      kids: Array.from(nav.children, (el) => el.className),
    }));
    expect(heights.nav, "the rail is the strip row plus its borders and padding, nothing under it").toBeLessThan(heights.strip + 6);
    await expect(rail.getByRole("button", { name: /Map setup/ })).toHaveCount(0);

    await page.click("#searchToggle");
    await expect(rail).toBeHidden();
    await page.click("#settingsToggle");
    await expect(rail).toBeHidden();
    await expect(page.getByRole("button", { name: "Map setup" })).toBeVisible();
    await page.click("#reportToggle");
    await expect(rail).toBeHidden();

    await page.click("#nearbyToggle");
    await expect(rail).toBeVisible();
  });

  test("Map setup keeps Nearby and the header controls in place behind the modal", async ({ page }) => {
    await openMapSetup(page);
    await expect(page.locator("#inspectorBody .rail-strip")).toBeVisible();
    await expect(page.locator("#inspectorBack")).toBeDisabled();
    await expect(page.locator("#inspectorTitle")).toHaveText("Epping Forest Finds");
    await expect(page.locator("#inspectorBody .rail-strip")).toBeVisible();
  });

  test("settings button is visible in overview mode", async ({ page }) => {
    await expect(page.locator("#settingsToggle")).toBeVisible();
  });

  test("feedback button is visible in overview mode", async ({ page }) => {
    await expect(page.locator("#reportToggle")).toBeVisible();
  });

  test("nav buttons read left to right: back, nearby, search, settings, community", async ({ page }) => {
    const ids = await page.locator(".inspector-actions > a, .inspector-actions > button").evaluateAll((els) => els.map((el) => el.id));
    expect(ids).toEqual(["inspectorBack", "nearbyToggle", "searchToggle", "settingsToggle", "reportToggle"]);
  });

  test("the four tabs stay put when Back is enabled or disabled, and the highlight stays on the active tab", async ({ page }) => {
    const geometry = () => page.evaluate(() => {
      const box = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, width: r.width, height: r.height }; };
      const nav = document.querySelector(".inspector-actions");
      return { back: box(document.getElementById("inspectorBack")), tabs: [...nav.querySelectorAll(":scope > a")].map(box), active: box(nav.querySelector(".screen-active")), highlight: box(nav.querySelector(".nav-highlight")) };
    });
    await expect(page.locator("#inspectorBack")).toBeDisabled();
    const first = await geometry();
    // Back's cell is reserved even while it is disabled, so the tabs start after it.
    expect(first.back.width).toBeGreaterThanOrEqual(26);
    expect(first.tabs[0].left).toBeGreaterThanOrEqual(first.back.right - 1);

    await page.click("#settingsToggle");
    await expect(page.locator("#inspectorBack")).toBeEnabled();
    await expect.poll(async () => {
      const g = await geometry();
      return Math.max(...g.tabs.flatMap((tab, i) => [Math.abs(tab.left - first.tabs[i].left), Math.abs(tab.right - first.tabs[i].right)]));
    }).toBeLessThan(0.5);
    const withBack = await geometry();
    expect(withBack.back.width).toBeCloseTo(first.back.width, 0);
    expect(withBack.back.height).toBeGreaterThanOrEqual(44);
    await expect.poll(async () => {
      const g = await geometry();
      return Math.max(Math.abs(g.highlight.left - g.active.left), Math.abs(g.highlight.right - g.active.right), Math.abs(g.highlight.top - g.active.top));
    }, { timeout: 3000 }).toBeLessThan(1);
  });

  test("inactive nav tabs have no fill in dark mode", async ({ page }) => {
    await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
    const fills = await page.locator(".inspector-actions > a:not(.screen-active)").evaluateAll((tabs) => tabs.map((tab) => getComputedStyle(tab).backgroundColor));
    expect(fills).toHaveLength(3);
    const none = await transparent(page);
    for (const fill of fills) expect(fill).toBe(none);
  });

  test("snapshot: overview state", async ({ page }) => {
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("overview.png", { fullPage: false });
  });

  test.describe("Browsing another spot", () => {
    test.use({ geolocation: FOREST_LOCATION, permissions: ["geolocation"] });

    test("tapping open map ground previews that spot instead of resetting to overview", async ({ page }) => {
      await setup(page);
      await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();

      // Which screen pixels are open ground (rather than a pin or a road) varies with the live
      // dataset, viewport shape, and in-flight GPS-follow animations -- hunting for a safe click
      // target is exactly the kind of geometry-dependent flakiness this app's own tilt/heading-up
      // e2e specs avoid by driving the underlying function directly instead of simulating the
      // real-world input that would trigger it.
      const after = await page.evaluate(() => {
        const origin = nearbyOrigin();
        const lonLat = { latitude: origin.latitude + 0.002, longitude: origin.longitude + 0.002 };
        const world = projectLonLat(lonLat.longitude, lonLat.latitude);
        const related = isOverviewScreenActive() && focusNearbyOnMapPoint(lonLat, world);
        return { related, hasAnchor: state.nearbyAnchor !== null, selected: state.selected };
      });
      expect(after.related, "focusNearbyOnMapPoint should have handled the tap").toBe(true);
      expect(after.hasAnchor).toBe(true);
      expect(after.selected).toBeNull();

      await expect(page.locator("#inspectorTitle")).toContainText("Epping Forest Finds");
      await expect(page.locator("[data-action='reset-nearby-anchor']")).toBeVisible();
      await expect(page.locator("#inspectorBack")).toBeVisible();
    });

    test("the inspector back arrow appears once the Nearby view is moved, and undoes the move", async ({ page }) => {
      await setup(page);
      await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
      // On the first screen there is nothing to go back to, so Back is not drawn at all.
      await expect(page.locator("#inspectorBack")).toBeHidden();

      const originalAnchor = await page.evaluate(() => {
        const origin = nearbyOrigin();
        const lonLat = { latitude: origin.latitude + 0.002, longitude: origin.longitude + 0.002 };
        focusNearbyOnMapPoint(lonLat, projectLonLat(lonLat.longitude, lonLat.latitude));
        return state.nearbyAnchor;
      });
      expect(originalAnchor).not.toBeNull();
      await expect(page.locator("#inspectorBack")).toBeVisible();

      await page.click("#inspectorBack");
      await expect.poll(() => page.evaluate(() => state.nearbyAnchor)).toBeNull();
      await expect(page.locator("#inspectorBack")).toBeDisabled();
    });

    test("the back arrow is live on a plain Nearby screen once a step behind it, and returns to the previous page", async ({ page }) => {
      await setup(page);
      await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
      await expect(page.locator("#inspectorBack")).toBeDisabled();

      // A link tapped from one Nearby page to another is a Nearby-to-Nearby step with no browse
      // anchor, so the arrow has to offer the way back rather than staying disabled.
      await page.evaluate(() => navigateInApp("/nearby/nature/"));
      await expect(page).toHaveURL(/\/nearby\/nature\//);
      await expect(page.locator("#inspectorBack")).toBeEnabled();

      await page.click("#inspectorBack");
      await expect(page).toHaveURL(/\/nearby(\?|#|$|\/$)/);
    });

    test("tapping open map ground while a tree is selected returns to nearby, focused on that spot", async ({ page }) => {
      await setup(page);
      await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();

      await page.evaluate((hashKey) => {
        const tree = findTreeByHashKey(hashKey);
        state.selected = { type: "tree", item: tree };
        showTreeDetails(tree, distanceFromUser(tree), "Tree record");
      }, FIXTURE_TREE.hashKey);
      // transitionInspectorBody() briefly renders two #inspectorTitle elements during the slide
      // animation; getElementById (first match) avoids Playwright's strict-mode violation.
      await page.waitForFunction(
        (name) => document.getElementById("inspectorTitle")?.textContent?.includes(name),
        FIXTURE_TREE.commonName
      );

      const tapped = await page.evaluate(() => {
        const lonLat = { latitude: state.userLocation.latitude + 0.003, longitude: state.userLocation.longitude + 0.003 };
        focusNearbyOnMapPoint(lonLat, projectLonLat(lonLat.longitude, lonLat.latitude));
        return { selected: state.selected, anchor: state.nearbyAnchor, expected: lonLat };
      });

      expect(tapped.selected, "the selection is dropped for nearby mode").toBeNull();
      expect(tapped.anchor.latitude).toBeCloseTo(tapped.expected.latitude, 6);
      await page.waitForFunction(
        () => document.getElementById("inspectorTitle")?.textContent?.includes("Epping Forest Finds")
      );
      await expect(page.locator("[data-action='reset-nearby-anchor']")).toBeVisible();
    });

    test("'Use my location' clears the browse anchor and restores the real nearest list", async ({ page }) => {
      await setup(page);
      await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();

      await page.evaluate(() => {
        const origin = state.userLocation;
        // Well outside any walking-radius option, so the anchor's own list clearly differs
        // from the real-location list.
        const latitude = origin.latitude + 0.02;
        const longitude = origin.longitude;
        setNearbyAnchor(latitude, longitude, projectLonLat(longitude, latitude));
      });
      await expect(page.locator("[data-action='reset-nearby-anchor']")).toBeVisible();

      await page.click("[data-action='reset-nearby-anchor']");

      await expect(page.locator("[data-action='reset-nearby-anchor']")).toBeHidden();
      expect(await page.evaluate(() => state.nearbyAnchor)).toBeNull();
    });

    test("the browse notice sits clear of the drag handle, with its button beside the text", async ({ page }) => {
      await setup(page);
      await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
      await page.evaluate(() => {
        const latitude = state.userLocation.latitude + 0.02;
        const longitude = state.userLocation.longitude;
        setNearbyAnchor(latitude, longitude, projectLonLat(longitude, latitude));
      });
      const button = page.locator("[data-action='reset-nearby-anchor']");
      await expect(button).toBeVisible();

      // The bar slides in from 6px above; measure where it comes to rest, not a frame mid-slide.
      await page.evaluate(() => Promise.all(
        document.getElementById("nearbyAnchorBar").getAnimations().map((animation) => animation.finished)
      ));

      const boxes = await page.evaluate(() => {
        const rect = (el) => el.getBoundingClientRect().toJSON();
        return {
          bar: rect(document.getElementById("nearbyAnchorBar")),
          text: rect(document.querySelector(".nearby-anchor-bar-text")),
          button: rect(document.querySelector("[data-action='reset-nearby-anchor']")),
        };
      });

      expect(boxes.button.left, "the button sits beside the text, not wrapped under it").toBeGreaterThanOrEqual(boxes.text.right);
      expect(boxes.button.height, "the button is a comfortable tap target").toBeGreaterThanOrEqual(36);
    });

    test("moving the browsed spot updates the URL hash so it can be shared", async ({ page }) => {
      await setup(page);
      await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();

      const moved = await page.evaluate(() => {
        const origin = state.userLocation;
        // Well outside any walking-radius option -- same offset the other anchor tests in this
        // file use -- so the Nearby list content always differs from the real-location one and
        // selectOverview()'s own "nothing changed" short-circuit can never mask a missed push.
        const latitude = origin.latitude + 0.02;
        const longitude = origin.longitude;
        setNearbyAnchor(latitude, longitude, projectLonLat(longitude, latitude));
        return { latitude, longitude, hash: window.location.hash };
      });

      const params = new URLSearchParams(moved.hash.replace(/^#/, ""));
      const [hashLat, hashLon] = (params.get("near") || "").split(",").map(Number);
      expect(hashLat, "the hash names the anchor's own latitude").toBeCloseTo(moved.latitude, 5);
      expect(hashLon, "the hash names the anchor's own longitude").toBeCloseTo(moved.longitude, 5);

      // Clearing the anchor takes the hash back to plain Nearby.
      await page.click("[data-action='reset-nearby-anchor']");
      await expect.poll(() => page.evaluate(() => window.location.hash)).toBe("");
    });

    test("a link carrying a browse anchor in its hash restores that spot on a fresh load", async ({ page }) => {
      const latitude = FOREST_LOCATION.latitude + 0.02;
      const longitude = FOREST_LOCATION.longitude;
      await setup(page, `/nearby#near=${latitude},${longitude}`);

      const anchor = await page.evaluate(() => state.nearbyAnchor);
      expect(anchor, "the shared link's anchor is restored").not.toBeNull();
      expect(anchor.latitude).toBeCloseTo(latitude, 5);
      expect(anchor.longitude).toBeCloseTo(longitude, 5);
      await expect(page.locator("[data-action='reset-nearby-anchor']")).toBeVisible();
    });
  });

  // Filters, Settings and Report keep drawing the walking-radius ring around the browse anchor
  // behind them, so everything that removes or adjusts that ring has to work from them
  // too -- otherwise opening one of the three strands the user on a browsed spot with nothing
  // on screen offering to undo it.
  test.describe("Adjusting the browsed spot from Filters, Settings and Report", () => {
    test.use({ geolocation: FOREST_LOCATION, permissions: ["geolocation"] });

    test.beforeEach(async ({ page }) => {
      await setup(page);
      await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
      await page.evaluate(() => {
        const latitude = state.userLocation.latitude + 0.02;
        const longitude = state.userLocation.longitude;
        setNearbyAnchor(latitude, longitude, projectLonLat(longitude, latitude));
      });
      await expect(page.locator("[data-action='reset-nearby-anchor']")).toBeVisible();
    });

    test("'Use my location' stays on screen across all three, and works from any of them", async ({ page }) => {
      for (const toggle of ["map-setup", "#settingsToggle", "#reportToggle"]) {
        if (toggle === "map-setup") await openMapSetup(page);
        else await page.click(toggle);
        await expect(page.locator("[data-action='reset-nearby-anchor']")).toBeVisible();
        if (toggle === "map-setup") {
          await page.getByRole("button", { name: "Close map setup" }).click();
          await expect(page.locator("#onboardingOverlay")).toBeHidden();
        }
      }

      // Cleared from the Report screen, which is the furthest from where the browse started.
      await page.click("[data-action='reset-nearby-anchor']");
      await expect(page.locator("[data-action='reset-nearby-anchor']")).toBeHidden();
      expect(await page.evaluate(() => state.nearbyAnchor)).toBeNull();
      await expect(page.locator("#reportToggle")).toHaveClass(/screen-active/);
    });

    test("tapping open ground moves the browsed spot without closing the settings screen", async ({ page }) => {
      await page.click("#settingsToggle");
      await expect(page.locator("#settingsToggle")).toHaveClass(/screen-active/);

      const moved = await page.evaluate(() => {
        const before = { ...state.nearbyAnchor };
        const lonLat = { latitude: before.latitude - 0.004, longitude: before.longitude + 0.004 };
        focusNearbyOnMapPoint(lonLat, projectLonLat(lonLat.longitude, lonLat.latitude));
        return { before, after: { ...state.nearbyAnchor }, expected: lonLat };
      });
      expect(moved.after.latitude).toBeCloseTo(moved.expected.latitude, 6);
      expect(moved.after.latitude).not.toBeCloseTo(moved.before.latitude, 6);

      await expect(page.locator("#settingsToggle")).toHaveClass(/screen-active/);
      await expect(page.locator("#inspectorTitle")).toContainText("Settings");
    });

    test("pinching resizes the walking radius from the settings screen", async ({ page }) => {
      await page.click("#settingsToggle");
      await expect(page).toHaveURL(/\/settings(\?|$)/);

      const before = await page.evaluate(() => state.walkingDistanceMinutes);
      await firePinch(page, { startHalfGap: 140, endHalfGap: 20 });
      const grown = await page.evaluate(() => state.walkingDistanceMinutes);

      expect(grown).toBeGreaterThan(before);
      // The screen it was performed on survives: refreshNearbyRadiusView must not navigate away.
      await expect(page).toHaveURL(/\/settings(\?|$)/);
      await expect(page.locator("#inspectorTitle")).toContainText("Settings");
    });
  });

  test.describe("Camera framing", () => {
    test.use({ geolocation: FOREST_LOCATION, permissions: ["geolocation"] });

    // The Nearby camera frames the walking-radius circle and nothing else. Earlier designs
    // fitted the nearby item cluster, so the camera chased whichever matches happened to be
    // nearest: zoomed in past the ring and clipped it when they were clustered close, zoomed
    // out past it when one sat near the edge.
    // setup() closes the first-visit card, which leaves the sheet height alone. Wait for the camera to settle
    // and take the Nearby fit the app makes.
    async function settleOnNearbyFit(page) {
      await page.waitForFunction(() => Boolean(state.userLocation));
      await waitForUiToSettle(page);
      await page.evaluate(() => goToInitialView());
      await waitForUiToSettle(page);
    }

    async function measureRing(page) {
      await settleOnNearbyFit(page);
      return page.evaluate(() => {
        stopViewportAnimation();
        const rect = bestVisibleCanvasRect({ assumeInspectorOpen: true });
        const user = worldToScreen(nearbyOrigin().point);
        const ring = walkingRadiusCirclePoints().map((p) => worldToScreen(p));
        const outside = ring.filter((s) => (
          s.x < rect.x || s.x > rect.x + rect.width || s.y < rect.y || s.y > rect.y + rect.height
        )).length;
        const radiusPx = walkingRadiusWorldUnits() * state.viewport.scale;
        const corners = [
          { x: rect.x, y: rect.y },
          { x: rect.x + rect.width, y: rect.y },
          { x: rect.x, y: rect.y + rect.height },
          { x: rect.x + rect.width, y: rect.y + rect.height },
        ];
        return {
          outside,
          cornersInsideRing: corners.filter((c) => Math.hypot(c.x - user.x, c.y - user.y) <= radiusPx).length,
          widthFraction: (radiusPx * 2) / rect.width,
          heightFraction: (radiusPx * 2) / rect.height,
          // The visible map can be wider than tall (a phone with the sheet open) or taller than
          // wide, so "the smaller screen dimension" is whichever side is shorter.
          smallerDimensionFraction: (radiusPx * 2) / Math.min(rect.width, rect.height),
          scale: state.viewport.scale,
        };
      });
    }

    test("the whole walking-radius circle is on screen, and the four corners fall outside it", async ({ page }) => {
      await setup(page);
      const ring = await measureRing(page);

      expect(ring.outside).toBe(0);
      expect(ring.cornersInsideRing).toBe(0);
      // Framed, not merely contained: the circle fills most of the smaller screen dimension.
      expect(ring.smallerDimensionFraction).toBeGreaterThan(0.6);
      expect(ring.smallerDimensionFraction).toBeLessThanOrEqual(1);
    });

    test("on a portrait phone with the sheet open, the walking-radius circle sits on the map's bottom edge with a label strip above", async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await setup(page);
      await settleOnNearbyFit(page);

      const edges = await page.evaluate(() => {
        stopViewportAnimation();
        const rect = bestVisibleCanvasRect({ assumeInspectorOpen: true });
        const ring = walkingRadiusCirclePoints(64).map((p) => worldToScreen(p));
        const xs = ring.map((p) => p.x);
        const ys = ring.map((p) => p.y);
        return {
          leftGap: Math.min(...xs) - rect.x,
          rightGap: rect.x + rect.width - Math.max(...xs),
          bottomGap: rect.y + rect.height - Math.max(...ys),
          topRoom: Math.min(...ys) - rect.y,
          pr: pixelRatio(),
          tolerance: 12 * pixelRatio(),
        };
      });

      // The open sheet leaves a short map, so the height is the constraint: the whole circle stays
      // inside the visible map, resting on its bottom edge, with a strip above for the label.
      expect(edges.leftGap).toBeGreaterThanOrEqual(0);
      expect(edges.rightGap).toBeGreaterThanOrEqual(0);
      expect(edges.bottomGap).toBeGreaterThanOrEqual(0);
      expect(edges.bottomGap).toBeLessThanOrEqual(edges.tolerance);
      expect(edges.topRoom).toBeGreaterThan(20 * edges.pr);
    });

    test("the zoom does not change as the compass heading turns", async ({ page }) => {
      // A circle centred on the user looks the same from every heading, so the fit is
      // heading-invariant by construction and the map must not breathe as you turn on the spot.
      await setup(page);
      await page.waitForFunction(() => Boolean(state.userLocation));
      await waitForUiToSettle(page);

      const scales = await page.evaluate(() => {
        const out = [];
        for (const heading of [0, 37, 90, 180, 271]) {
          state.compassHeading = heading;
          state.compassHeadingTarget = heading;
          state.renderedNavigationHeading = heading;
          state.compassLastEventAt = null;
          state.headingUpScaleEaseAt = null;
          stopViewportAnimation();
          alignHeadingUpNavigationViewport({ force: true });
          out.push(state.viewport.scale);
        }
        return out;
      });

      const spread = (Math.max(...scales) - Math.min(...scales)) / Math.min(...scales);
      expect(spread).toBeLessThan(0.005);
    });

    test("a settled compass frame reports no viewport change, so nothing is redrawn", async ({ page }) => {
      // "It doesn't need to re-render the things in the circle unless the circle moves": once
      // the fit has landed, the per-frame compass tick must be a no-op for the viewport.
      await setup(page);
      await page.waitForFunction(() => Boolean(state.userLocation));
      await waitForUiToSettle(page);

      const changedOnRepeat = await page.evaluate(() => {
        state.compassHeading = 90;
        state.compassHeadingTarget = 90;
        state.renderedNavigationHeading = 90;
        state.compassLastEventAt = null;
        stopViewportAnimation();
        alignHeadingUpNavigationViewport({ force: true });
        return alignHeadingUpNavigationViewport();
      });

      expect(changedOnRepeat).toBe(false);
    });
  });

  test.describe("Pinch to resize the walking radius", () => {
    test.use({ geolocation: FOREST_LOCATION, permissions: ["geolocation"] });

    test("spreading two fingers apart shrinks the radius; pinching together grows it", async ({ page }) => {
      await setup(page);
      await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();

      const before = await page.evaluate(() => state.walkingDistanceMinutes);
      await firePinch(page, { startHalfGap: 20, endHalfGap: 140 });
      const shrunk = await page.evaluate(() => state.walkingDistanceMinutes);
      expect(shrunk).toBeLessThan(before);

      // A pinch must never be mistaken for a tap: no stray selection/reset, and every
      // pointer is fully released.
      const afterShrink = await page.evaluate(() => ({ selected: state.selected, activePointers: state.activePointers.size }));
      expect(afterShrink.selected).toBeNull();
      expect(afterShrink.activePointers).toBe(0);
      await expect(page.locator("#inspectorTitle")).toContainText("Epping Forest Finds");

      await firePinch(page, { startHalfGap: 140, endHalfGap: 20 });
      const grown = await page.evaluate(() => state.walkingDistanceMinutes);
      expect(grown).toBeGreaterThan(shrunk);
    });

    test("pinching well past the floor pins the radius there and shows a visual limit", async ({ page }) => {
      await setup(page);
      await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();

      // Inspects state mid-gesture (before the fingers lift) by dispatching the pointer
      // sequence inline rather than through firePinch, which only returns once the gesture --
      // and its "settle" reset of state.walkingRadiusAtFloor -- has already finished.
      const result = await page.evaluate(async () => {
        const canvas = els.canvas;
        canvas.setPointerCapture = () => {};
        canvas.releasePointerCapture = () => {};
        const rect = canvas.getBoundingClientRect();
        const cx = rect.left + rect.width / 2;
        const cy = rect.top + rect.height / 2;
        const fire = (type, id, x, y) => canvas.dispatchEvent(new PointerEvent(type, {
          pointerId: id, clientX: x, clientY: y, bubbles: true, cancelable: true, pointerType: "touch",
        }));
        fire("pointerdown", 1001, cx - 20, cy);
        fire("pointerdown", 1002, cx + 20, cy);
        // 20 -> 600 is a 30x spread, driving the requested radius far below any real item's
        // distance regardless of the live dataset, so this reliably overshoots the floor.
        for (let gap = 30; gap <= 600; gap += 10) {
          fire("pointermove", 1001, cx - gap, cy);
          fire("pointermove", 1002, cx + gap, cy);
        }
        // The pinch applies its latest radius once per animation frame.
        await new Promise((resolve) => requestAnimationFrame(resolve));
        const mid = {
          minutes: state.walkingDistanceMinutes,
          floor: walkingRadiusFloorMinutes(nearbyOrigin()),
          atFloor: state.walkingRadiusAtFloor,
          noticeVisible: Boolean(document.querySelector(".walk-radius-floor-notice")),
        };
        fire("pointerup", 1001, cx - 600, cy);
        fire("pointerup", 1002, cx + 600, cy);
        return { mid, afterAtFloor: state.walkingRadiusAtFloor };
      });

      expect(result.mid.atFloor).toBe(true);
      expect(result.mid.noticeVisible).toBe(true);
      expect(result.mid.minutes).toBeGreaterThanOrEqual(result.mid.floor);
      // Pinned at the floor, not merely clamped somewhere above it.
      expect(result.mid.minutes).toBeLessThan(result.mid.floor + 1);

      // The notice is transient -- releasing the gesture clears it again.
      expect(result.afterAtFloor).toBe(false);
      await expect(page.locator(".walk-radius-floor-notice")).toHaveCount(0);
    });

    // Stands the user right next to whatever is nearest, so "the closest thing to me" is
    // seconds away rather than minutes -- the case the sub-minute floor exists for.
    async function standBesideTheNearestFind(page, context) {
      const spot = await page.evaluate(() => {
        const nearest = nearestFallbackEntriesForActiveFilter(state.userLocation.latitude, state.userLocation.longitude)[0];
        return { latitude: nearest.item.latitude + 0.0002, longitude: nearest.item.longitude };
      });
      await context.setGeolocation({ ...spot, accuracy: 5 });
      await page.waitForFunction(
        (target) => Math.abs(state.userLocation.latitude - target.latitude) < 0.00005,
        spot
      );
      return spot;
    }

    test("a find closer than a minute's walk can be zoomed in on past the one-minute limit", async ({ page, context }) => {
      await setup(page);
      await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
      await standBesideTheNearestFind(page, context);

      const floor = await page.evaluate(() => walkingRadiusFloorMinutes(nearbyOrigin()));
      expect(floor).toBeLessThan(1);

      const beforeScale = await page.evaluate(() => state.viewport.scale);
      await firePinch(page, { startHalfGap: 20, endHalfGap: 600, step: 20 });

      const after = await page.evaluate(() => ({
        minutes: state.walkingDistanceMinutes,
        scale: state.viewport.scale,
        listed: document.querySelectorAll("#inspectorBody .nearest-item").length,
      }));
      expect(after.minutes).toBeLessThan(1);
      expect(after.minutes).toBeGreaterThanOrEqual(floor);
      // The map follows the ring in: zoomed in past where a one-minute radius would have stopped.
      expect(after.scale).toBeGreaterThan(beforeScale);
      // And what is that close is still listed -- the ring never closes past its own contents.
      expect(after.listed).toBeGreaterThan(0);
    });

    test("walking away from the last find in the ring widens it again", async ({ page, context }) => {
      await setup(page);
      await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
      await standBesideTheNearestFind(page, context);
      await firePinch(page, { startHalfGap: 20, endHalfGap: 600, step: 20 });
      const tight = await page.evaluate(() => state.walkingDistanceMinutes);
      expect(tight).toBeLessThan(1);

      // Somewhere in the forest with nothing within a few tens of metres, so the tight ring the
      // pinch left behind really does empty out on arrival.
      const emptySpot = await page.evaluate((origin) => {
        let best = null;
        for (let dLat = -0.01; dLat <= 0.0101; dLat += 0.005) {
          for (let dLon = -0.01; dLon <= 0.0101; dLon += 0.005) {
            const latitude = origin.latitude + dLat;
            const longitude = origin.longitude + dLon;
            const nearest = nearestFallbackEntriesForActiveFilter(latitude, longitude)[0];
            if (!nearest) continue;
            if (!best || nearest.metres > best.metres) best = { latitude, longitude, metres: nearest.metres };
          }
        }
        return best;
      }, FOREST_LOCATION);
      expect(emptySpot.metres).toBeGreaterThan(100);

      await context.setGeolocation({ latitude: emptySpot.latitude, longitude: emptySpot.longitude, accuracy: 5 });

      // The radius grows itself back out to whatever is nearest now, and the list fills again --
      // no pinching, no "nothing found" dead end.
      await expect.poll(() => page.evaluate(() => state.walkingDistanceMinutes)).toBeGreaterThan(tight);
      expect(await page.evaluate(() => state.overviewOutsideRadiusFallback)).toBe(false);
      await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();

      // Grow-only: the radius the user chose is never quietly pulled back in.
      await page.evaluate(() => { state.walkingDistanceMinutes = 30; });
      await context.setGeolocation({ latitude: FOREST_LOCATION.latitude, longitude: FOREST_LOCATION.longitude, accuracy: 5 });
      await page.waitForFunction(
        (target) => Math.abs(state.userLocation.latitude - target.latitude) < 0.00005,
        FOREST_LOCATION
      );
      expect(await page.evaluate(() => state.walkingDistanceMinutes)).toBe(30);
    });

    test("pinching is ignored while a real selection is open", async ({ page }) => {
      await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
      await page.waitForFunction(
        (name) => document.getElementById("inspectorTitle")?.textContent?.includes(name),
        FIXTURE_TREE.commonName
      );

      const before = await page.evaluate(() => state.walkingDistanceMinutes);
      await firePinch(page, { startHalfGap: 20, endHalfGap: 150 });

      // Pinch being ignored means none of the radius-changing code ran at all, so the
      // selection needs no settling time -- check state directly rather than the rendered DOM
      // title, which can lag behind for unrelated transition-timing reasons on some devices.
      const after = await page.evaluate(() => ({
        minutes: state.walkingDistanceMinutes,
        selectedType: state.selected && state.selected.type,
      }));
      expect(after.minutes).toBe(before);
      expect(after.selectedType).toBe("tree");
    });
  });
});


test.describe("Browsing a spot without a real location", () => {
  // No geolocation grant: the map stands in at High Beach, so the chip has nothing real to return to.
  // setup() would drop that stand-in, so this journey loads the page itself and keeps it.
  test.beforeEach(async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await gotoAndWaitForMap(page, "/nearby");
    await page.evaluate(() => {
      for (const id of ["locationInviteBanner", "consentBanner"]) {
        const el = document.getElementById(id);
        if (el && !el.hidden) el.hidden = true;
      }
    });
    await expect.poll(() => page.evaluate(() => Boolean(state.userLocation && state.userLocation.isDefault))).toBe(true);
  });

  test("the browse chip says it goes back to High Beach, and a tap returns the map there", async ({ page }) => {
    await page.evaluate(() => {
      const latitude = state.userLocation.latitude + 0.02;
      const longitude = state.userLocation.longitude;
      setNearbyAnchor(latitude, longitude, projectLonLat(longitude, latitude));
    });
    const chip = page.locator("[data-action='reset-nearby-anchor']");
    await expect(chip).toBeVisible();
    await expect(chip).toHaveText(/Back to High Beach/);
    await expect(chip).not.toHaveText(/Use my location/);

    await chip.click();

    await expect(chip).toBeHidden();
    expect(await page.evaluate(() => state.nearbyAnchor)).toBeNull();
    expect(await page.evaluate(() => state.userLocation.isDefault)).toBe(true);
  });
});

test.describe("Resize-grip clearance", () => {
  test.beforeEach(async ({ page }) => { await setup(page); });

  test("the inspector reserves room for the resize grip only where it can be resized", async ({ page }, testInfo) => {
    const handleBox = await page.locator("#inspectorDragHandle").boundingBox();
    const panel = await page.locator("#inspector").boundingBox();
    const title = await page.locator(".inspector-title-section").boundingBox();
    if (testInfo.project.name === "mobile") {
      expect(handleBox, "the grip is shown").not.toBeNull();
      expect(title.y - panel.y, "the heading starts below the grip").toBeGreaterThanOrEqual(handleBox.height);
    } else {
      expect(handleBox, "desktop has no grip").toBeNull();
      expect(title.y - panel.y, "desktop spends no space on it").toBeLessThan(10);
    }
  });
});

// Pulling the sheet's content down past its top (an iOS rubber-band or trackpad bounce) uncovers the
// scroller's own background above the heading. That band must take the heading's colour, not the
// white panel. Playwright cannot trigger a native bounce, so the test moves the scrolled content down
// by the distance a bounce would, then reads the pixels a visitor would see.
test.describe("Sheet overscroll colour", () => {
  // The phone bottom sheet is where the bounce shows. On the desktop side panel the nav bar's own
  // box-shadow falls across the top of the panel and darkens the sampled pixels, which would measure
  // that shadow rather than the band.
  test.skip(({ isMobile }) => !isMobile, "the bottom sheet is the phone layout");
  test.beforeEach(async ({ page }) => { await setup(page, "/settings"); });

  test("pulling the sheet past its top shows the heading's colour, not white", async ({ page }) => {
    const pull = 40;
    const scroll = await page.locator(".inspector-scroll").boundingBox();
    expect(scroll, "the sheet's scroller is rendered").not.toBeNull();
    await page.evaluate((px) => {
      document.querySelector(".inspector-screen").style.transform = `translateY(${px}px)`;
    }, pull);
    await waitForFrames(page, 2);
    const shot = await page.screenshot({
      clip: { x: scroll.x, y: scroll.y, width: scroll.width, height: pull + 12 },
    });
    const dpr = await page.evaluate(() => window.devicePixelRatio);
    // Sample x inside the sheet's left gutter, clear of any text: the band above the heading, and
    // the heading's own top padding, which the pull has moved down by `pull` px.
    const x = Math.round(20 * dpr);
    const [band, heading] = await page.evaluate(async ({ b64, dpr, x, pull }) => {
      const img = new Image();
      img.src = `data:image/png;base64,${b64}`;
      await img.decode();
      const canvas = document.createElement("canvas");
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext("2d");
      ctx.drawImage(img, 0, 0);
      const pixelAt = (cssY) => Array.from(ctx.getImageData(x, Math.round(cssY * dpr), 1, 1).data).slice(0, 3);
      return [pixelAt(4), pixelAt(pull + 6)];
    }, { b64: shot.toString("base64"), dpr, x, pull });
    expect(band, "the exposed band matches the heading").toEqual(heading);
    expect(band, "the exposed band is not the white panel").not.toEqual([255, 255, 255]);
  });
});

test.describe("Nearby scroll position during live updates", () => {
  test.use({ geolocation: FOREST_LOCATION, permissions: ["geolocation"] });

  test("entering Nearby without animation resets a scrolled Settings screen", async ({ page }) => {
    await setup(page, "/settings");
    await waitForUiToSettle(page);
    const scroll = page.locator(".inspector-scroll");
    await expect.poll(() => scroll.evaluate(el => el.scrollHeight - el.clientHeight)).toBeGreaterThan(100);
    await scroll.evaluate(el => el.scrollTop = 180);
    await expect.poll(() => scroll.evaluate(el => el.scrollTop)).toBe(180);
    // Non-animated fallbacks clear the previous selection before entering Nearby.
    await page.evaluate(() => {
      state.selected = null;
      selectOverview();
    });
    await expect(page.locator("#inspectorTitle")).toHaveText("Epping Forest Finds");
    await waitForUiToSettle(page);
    await expect.poll(() => scroll.evaluate(el => el.scrollTop)).toBe(0);
  });

  for (const path of ["/nearby?radius=30", "/nearby/pubs/?radius=30"]) {
    test(`keeps the scrolled list in view after a location update on ${path}`, async ({ page, context }) => {
      await setup(page, path);
      await waitForUiToSettle(page);
      const scroll = page.locator(".inspector-scroll");
      await expect.poll(() => scroll.evaluate(el => el.scrollHeight - el.clientHeight)).toBeGreaterThan(100);
      // The reader scrolls with the wheel over the sheet; a scroll the page makes by itself never closes the card.
      const box = await scroll.boundingBox();
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.wheel(0, 180);
      // Scrolling the list down closes a landing's open category card (spec: "Scroll closes the card"), and the
      // changed sheet may clamp the scroll. That is the reader's own move; the refresh below must keep whatever
      // position the reader is left at, and must not bring the card back.
      await expect(page.locator("#inspectorBody .rail-peek")).toBeHidden();
      await waitForUiToSettle(page);
      const position = await scroll.evaluate(el => el.scrollTop);
      expect(position, "the reader is scrolled down").toBeGreaterThan(0);
      const previousList = await page.locator("#inspectorBody").innerHTML();
      await context.setGeolocation({ ...FOREST_LOCATION, latitude: FOREST_LOCATION.latitude + 0.0003 });
      await expect.poll(() => page.locator("#inspectorBody").innerHTML()).not.toBe(previousList);
      await waitForUiToSettle(page);
      await expect.poll(() => scroll.evaluate(el => el.scrollTop)).toBeCloseTo(position, 0);
      await expect(page.locator("#inspectorBody .rail-peek")).toBeHidden();
      await page.click("#settingsToggle");
      await page.click("#nearbyToggle");
      await waitForUiToSettle(page);
      await expect.poll(() => scroll.evaluate(el => el.scrollTop)).toBe(0);
    });
  }

  test("a location update on a category landing keeps its card open and the list where the reader left it", async ({ page, context }) => {
    await setup(page, "/nearby/pubs/?radius=30");
    await waitForUiToSettle(page);
    const scroll = page.locator(".inspector-scroll");
    await expect(page.locator("#inspectorBody .rail-peek")).toBeVisible();
    await expect.poll(() => scroll.evaluate(el => el.scrollHeight - el.clientHeight)).toBeGreaterThan(100);
    // A nudge short of the scroll-closes-the-card threshold (40px from the top).
    await scroll.evaluate(el => { el.scrollTop = 30; });
    await waitForUiToSettle(page);
    await expect.poll(() => scroll.evaluate(el => el.scrollTop)).toBe(30);
    const previousList = await page.locator("#inspectorBody").innerHTML();
    await context.setGeolocation({ ...FOREST_LOCATION, latitude: FOREST_LOCATION.latitude + 0.0003 });
    await expect.poll(() => page.locator("#inspectorBody").innerHTML()).not.toBe(previousList);
    await waitForUiToSettle(page);
    await expect(page.locator("#inspectorBody .rail-peek")).toBeVisible();
    await expect.poll(() => scroll.evaluate(el => el.scrollTop)).toBe(30);
  });
});

// A Nearby row held down with the mouse looks the same as under a finger. The colours the browser has actually
// resolved are read back, so these assert what a walker sees. A flat grey fill is how a disabled card looks, and the
// beyond-radius rows are grey already, so a pressed row has to read as engaged instead: a green tint, a border
// deeper than the hover's, and a small sink for visitors who allow motion.
//
// Why this is a held mouse button and not a held finger (#719, still open): the pressed look is the CSS :active
// state, and the Playwright/Chromium emulator never applies :active to a touch. On the mobile project
// (maxTouchPoints 1), a CDP Input.dispatchTouchEvent touchStart held for 700 ms delivers pointerdown and
// touchstart but leaves element.matches(":active") false, and so does Input.emulateTouchFromMouseEvent
// (re-checked on this project). A finger press can only be checked on a real device.
test.describe("Pressing a Nearby row", () => {
  test.use({ geolocation: FOREST_LOCATION, permissions: ["geolocation"] });

  const rgba = (css) => {
    const [r, g, b, a = 1] = /** @type {string[]} */ (css.match(/[\d.]+/g)).map(Number);
    return { r, g, b, a };
  };
  const over = (top, under) => ({
    r: top.r * top.a + under.r * (1 - top.a),
    g: top.g * top.a + under.g * (1 - top.a),
    b: top.b * top.a + under.b * (1 - top.a),
    a: 1,
  });
  const luminance = ({ r, g, b }) => {
    const [lr, lg, lb] = [r, g, b].map((c) => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; });
    return 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
  };
  const contrast = (a, b) => {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
  };

  /** What the row looks like right now: the values the browser has resolved, once its transitions have ended. */
  async function looks(page, row) {
    await waitForUiToSettle(page);
    // The row's own transitions and entrance have ended, so the values are the ones a walker is left looking at.
    await expect.poll(() => row.evaluate((el) => el.getAnimations().filter((a) => a.effect && a.effect.getComputedTiming().iterations !== Infinity).length)).toBe(0);
    return row.evaluate((el) => {
      const cs = getComputedStyle(el);
      // Related cards on a place's page have no arrow; the Nearby list's rows do.
      const arrowEl = el.querySelector(".nearest-arrow");
      const arrow = arrowEl && getComputedStyle(arrowEl);
      // What the row sits on: the first opaque background up the tree (a row's own opacity blends with it).
      let panel = (() => { const probe = document.createElement("span"); probe.style.color = "Canvas"; document.body.appendChild(probe); const c = getComputedStyle(probe).color; probe.remove(); return c; })();
      for (let up = el.parentElement; up; up = up.parentElement) {
        const bg = getComputedStyle(up).backgroundColor;
        const alpha = bg.match(/[\d.]+/g)[3];
        if (alpha === undefined || Number(alpha) > 0.99) { if (!/rgba\(.*, 0\)/.test(bg)) { panel = bg; break; } }
      }
      return {
        panel,
        background: cs.backgroundColor,
        border: cs.borderTopColor,
        opacity: Number(cs.opacity),
        width: el.getBoundingClientRect().width,
        name: getComputedStyle(el.querySelector(".nearest-name")).color,
        meta: getComputedStyle(el.querySelector(".nearest-meta")).color,
        arrowDisc: arrow && arrow.backgroundColor,
        arrowGlyph: arrow && arrow.color,
      };
    });
  }

  async function pressAndHold(page, row) {
    await row.hover();
    await page.mouse.down();
    await expect.poll(() => row.evaluate((el) => el.matches(":active"))).toBe(true);
    return looks(page, row);
  }

  async function letGo(page) {
    // Off the row first, so releasing does not open it.
    await page.mouse.move(1, 1);
    await page.mouse.up();
  }

  /** Rest, hover and held-down looks of one row. */
  async function restHoverPressed(page, row) {
    await expect(row).toBeVisible();
    await page.mouse.move(1, 1);
    const rest = await looks(page, row);
    await row.hover();
    const hover = await looks(page, row);
    const pressed = await pressAndHold(page, row);
    await letGo(page);
    return { rest, hover, pressed };
  }

  function expectEngaged({ rest, hover, pressed }) {
    expect(pressed.background, "pressing changes the fill").not.toBe(rest.background);
    expect(pressed.background, "and it is not the hover fill").not.toBe(hover.background);
    const fill = rgba(pressed.background);
    expect(fill.g, "the pressed fill leans green, not the neutral grey of a disabled card").toBeGreaterThan(fill.r);
    expect(fill.g).toBeGreaterThan(fill.b);
    expect(rgba(pressed.border).a, "the pressed border is deeper than the hover border").toBeGreaterThan(rgba(hover.border).a);
  }

  const FAR_COWS = (page) => page.evaluate(() => {
    const origin = nearbyOrigin();
    state.cows = [0.04, 0.05, 0.06].map((offset, index) => {
      const latitude = origin.latitude + offset;
      const longitude = origin.longitude;
      return { serialNo: `far-cow-${index}`, latitude, longitude, point: projectLonLat(longitude, latitude) };
    });
    state.walkingDistanceMinutes = 30;
    setOverviewFilters(["cows"]);
    selectOverview();
  });

  test("pressing a Nearby row fills it with a green tint and deepens its border, instead of greying it", async ({ page }) => {
    await setup(page);
    const row = page.locator("#inspectorBody .nearest-item:not(.out-of-radius)").first();
    expectEngaged(await restHoverPressed(page, row));
  });

  test("a pressed Nearby row keeps its text and its arrow legible", async ({ page }) => {
    await setup(page);
    const row = page.locator("#inspectorBody .nearest-item:not(.out-of-radius)").first();
    await expect(row).toBeVisible();
    const { pressed } = await restHoverPressed(page, row);
    const fill = rgba(pressed.background);
    expect(contrast(rgba(pressed.name), fill), "the name on the pressed fill").toBeGreaterThanOrEqual(4.5);
    expect(contrast(rgba(pressed.meta), fill), "the distance line on the pressed fill").toBeGreaterThanOrEqual(4.5);
    const disc = over(rgba(pressed.arrowDisc), fill);
    expect(contrast(disc, fill), "the arrow's disc shows against the pressed fill instead of vanishing into it").toBeGreaterThan(1.1);
    expect(contrast(rgba(pressed.arrowGlyph), disc), "the arrow on its disc").toBeGreaterThanOrEqual(4.5);
  });

  test("pressing a beyond-radius row responds too, more quietly than a row inside the radius", async ({ page }) => {
    await setup(page);
    const inside = page.locator("#inspectorBody .nearest-item:not(.out-of-radius)").first();
    const insideLooks = await restHoverPressed(page, inside);

    await FAR_COWS(page);
    const beyond = page.locator("#inspectorBody .nearest-item.out-of-radius").first();
    await expect(page.locator("#inspectorBody .nearest-item.out-of-radius")).toHaveCount(3);
    // Settled at the quieter beyond-radius look before it is read: the list swap fades its rows in.
    await expect(beyond.locator(".nearest-icon")).toHaveCSS("opacity", "0.7");
    const beyondLooks = await restHoverPressed(page, beyond);

    expect(insideLooks.pressed.background, "an inside row does not take the beyond-radius fill when pressed").not.toBe(beyondLooks.rest.background);
    expect(beyondLooks.pressed.background, "pressing a beyond-radius row changes its own fill").not.toBe(beyondLooks.rest.background);
    expect(beyondLooks.pressed.border, "and its border").not.toBe(beyondLooks.rest.border);
    expect(rgba(beyondLooks.pressed.border).a, "but its border stays lighter than a pressed inside row's").toBeLessThan(rgba(insideLooks.pressed.border).a);
    expect(beyondLooks.pressed.opacity, "the row is not faded as a whole, which would drag its text below legible contrast").toBe(1);
    expect(beyondLooks.rest.opacity).toBe(1);
    expect(beyondLooks.pressed.arrowDisc, "its arrow circle takes a tint instead of staying the grey disc it rests as").not.toBe(beyondLooks.rest.arrowDisc);
    expect(rgba(beyondLooks.pressed.arrowDisc).g, "a green one").toBeGreaterThan(rgba(beyondLooks.pressed.arrowDisc).r);
    expect(rgba(beyondLooks.pressed.arrowDisc).a, "quieter than the circle of a pressed inside row").toBeLessThan(rgba(insideLooks.pressed.arrowDisc).a);
  });

  /** The colour a walker sees for `fg` on a row's `bg`, with the row's own opacity blended onto what it sits on. */
  function seen(look, fg, bg) {
    const panel = rgba(look.panel);
    const mix = (color) => over({ ...color, a: look.opacity }, panel);
    return { text: mix(over(rgba(fg), over(rgba(bg), panel))), fill: mix(over(rgba(bg), panel)) };
  }

  test("a beyond-radius row keeps its text and arrow legible at rest, hovered and pressed, and still reads quieter", async ({ page }) => {
    await setup(page);
    const inside = page.locator("#inspectorBody .nearest-item:not(.out-of-radius)").first();
    const insideLooks = await restHoverPressed(page, inside);
    await FAR_COWS(page);
    const beyond = page.locator("#inspectorBody .nearest-item.out-of-radius").first();
    await expect(page.locator("#inspectorBody .nearest-item.out-of-radius")).toHaveCount(3);
    const looksOf = await restHoverPressed(page, beyond);
    for (const state of ["rest", "hover", "pressed"]) {
      const look = looksOf[state];
      const meta = seen(look, look.meta, look.background);
      const name = seen(look, look.name, look.background);
      expect(contrast(meta.text, meta.fill), `the distance line, ${state}`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(name.text, name.fill), `the name, ${state}`).toBeGreaterThanOrEqual(4.5);
    }
    for (const state of ["rest", "pressed"]) {
      const look = looksOf[state];
      const rowFill = seen(look, look.background, look.background).fill;
      const disc = over(rgba(look.arrowDisc), rowFill);
      const glyph = seen(look, look.arrowGlyph, look.arrowDisc);
      expect(contrast(over(rgba(look.arrowGlyph), disc), disc), `the arrow glyph on its disc, ${state}`).toBeGreaterThanOrEqual(3);
      expect(glyph.fill).toBeTruthy();
    }
    await expect(beyond.locator(".nearest-icon"), "its icon is softened, not the row").toHaveCSS("opacity", "0.7");
    // Quieter than a row inside the radius: a lighter surface edge and a lighter arrow than the inside row's.
    expect(rgba(looksOf.rest.border).a, "its border is lighter").toBeLessThanOrEqual(rgba(insideLooks.rest.border).a);
    expect(looksOf.rest.arrowGlyph, "its arrow glyph is not the inside row's dark one").not.toBe(insideLooks.rest.arrowGlyph);
    expect(looksOf.rest.background, "it rests on the neutral surface, not the inside row's white").not.toBe(insideLooks.rest.background);
  });

  test("hovering a beyond-radius row tints its arrow circle, more quietly than a row inside the radius, and the arrow stays legible", async ({ page }) => {
    await setup(page);
    const inside = page.locator("#inspectorBody .nearest-item:not(.out-of-radius)").first();
    const insideLooks = await restHoverPressed(page, inside);
    await FAR_COWS(page);
    const beyond = page.locator("#inspectorBody .nearest-item.out-of-radius").first();
    await expect(page.locator("#inspectorBody .nearest-item.out-of-radius")).toHaveCount(3);
    const beyondLooks = await restHoverPressed(page, beyond);
    expect(beyondLooks.hover.arrowDisc, "hovering changes the beyond-radius arrow circle").not.toBe(beyondLooks.rest.arrowDisc);
    const fillOf = (look) => over(rgba(look.background), rgba(look.panel));
    const discOf = (look) => over(rgba(look.arrowDisc), fillOf(look));
    expect(contrast(discOf(beyondLooks.hover), fillOf(beyondLooks.hover)), "the beyond-radius hover disc is quieter than the inside row's")
      .toBeLessThan(contrast(discOf(insideLooks.hover), fillOf(insideLooks.hover)));
    const disc = discOf(beyondLooks.hover);
    expect(contrast(over(rgba(beyondLooks.hover.arrowGlyph), disc), disc), "the arrow on its hovered disc").toBeGreaterThanOrEqual(3);
  });

  for (const [motion, expected] of [["no-preference", "matrix(1, 0, 0, 1, 0, -1)"], ["reduce", "none"]]) {
    test(`a hovered Nearby tile ${expected === "none" ? "stays put" : "lifts 1px"} when the visitor's motion preference is ${motion}`, async ({ page }) => {
      await setup(page);
      await page.emulateMedia({ reducedMotion: /** @type {"no-preference" | "reduce"} */ (motion) });
      const row = page.locator("#inspectorBody .nearest-item:not(.out-of-radius)").first();
      await expect(row).toBeVisible();
      await row.hover();
      await expect(row).toHaveCSS("transform", expected);
    });
  }

  for (const [motion, label] of [["no-preference", "sinks a little"], ["reduce", "does not change size"]]) {
    test(`a pressed Nearby row ${label} when the visitor's motion preference is ${motion}`, async ({ page }) => {
      await setup(page);
      await page.emulateMedia({ reducedMotion: /** @type {"no-preference" | "reduce"} */ (motion) });
      const row = page.locator("#inspectorBody .nearest-item:not(.out-of-radius)").first();
      const { rest, pressed } = await restHoverPressed(page, row);
      if (motion === "reduce") expect(pressed.width).toBeCloseTo(rest.width, 1);
      else expect(pressed.width).toBeLessThan(rest.width - 2);
    });
  }

  test("pressing a search result responds like a Nearby row", async ({ page }) => {
    await setup(page);
    await page.click("#searchToggle");
    await page.fill("#mapSearchInput", "Railway Bell");
    expectEngaged(await restHoverPressed(page, page.locator("#mapSearchResults .nearest-item").first()));
  });

  test("pressing a related card on a place's page responds like a Nearby row, though the card rests flat", async ({ page }) => {
    await setup(page);
    await page.click("#searchToggle");
    await page.fill("#mapSearchInput", "Railway Bell");
    await page.locator("#mapSearchResults .nearest-item").first().click();
    await expect(page.locator(".place-detail")).toBeVisible();
    expectEngaged(await restHoverPressed(page, page.locator(".place-detail a.nearest-item").first()));
  });

  test("pressing a related card on a tree's page responds like a Nearby row, though the card rests flat", async ({ page }) => {
    await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
    await expect(page.locator(".tree-detail")).toBeVisible();
    expectEngaged(await restHoverPressed(page, page.locator(".tree-detail a.nearest-item").first()));
  });

  /** Held down, what the tile shows: the pressed fill, border, shadow and size, against the same tile at rest. */
  async function restAndPressedFeel(page, row, motion) {
    await page.emulateMedia({ reducedMotion: motion });
    await expect(row).toBeVisible();
    await page.mouse.move(1, 1);
    const feel = () => row.evaluate((el) => { const cs = getComputedStyle(el); return { background: cs.backgroundColor, border: cs.borderTopColor, shadow: cs.boxShadow, transform: cs.transform }; });
    await looks(page, row);
    const rest = await feel();
    await pressAndHold(page, row);
    const pressed = await feel();
    await letGo(page);
    return { rest, pressed };
  }

  const PRESSED_FILL = (page) => token(page, "tile-press-bg");
  const PRESSED_BORDER = (page) => token(page, "tile-press-border");
  const SUNK = "matrix(0.985, 0, 0, 0.985, 0, 0)";

  const TILES = {
    "a search result": async (page) => {
      await setup(page);
      await page.click("#searchToggle");
      await page.fill("#mapSearchInput", "Railway Bell");
      return page.locator("#mapSearchResults .nearest-item").first();
    },
    "a related card on a place's page": async (page) => {
      await setup(page);
      await page.click("#searchToggle");
      await page.fill("#mapSearchInput", "Railway Bell");
      await page.locator("#mapSearchResults .nearest-item").first().click();
      await expect(page.locator(".place-detail")).toBeVisible();
      return page.locator(".place-detail a.nearest-item").first();
    },
    "a related card on a tree's page": async (page) => {
      await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
      await expect(page.locator(".tree-detail")).toBeVisible();
      return page.locator(".tree-detail a.nearest-item").first();
    },
  };
  for (const [name, reach] of Object.entries(TILES)) {
    test(`${name} pressed takes the green fill and border, gains a small shadow and sinks a little`, async ({ page }) => {
      const row = await reach(page);
      const { rest, pressed } = await restAndPressedFeel(page, row, "no-preference");
      expect(pressed.background).toBe(await PRESSED_FILL(page));
      expect(pressed.border).toBe(await PRESSED_BORDER(page));
      expect(pressed.shadow, "a pressed tile has a shadow, even where it rests flat").not.toBe("none");
      expect(pressed.shadow).not.toBe(rest.shadow);
      expect(rest.transform).toBe("none");
      expect(pressed.transform, "and sinks").toBe(SUNK);
    });
  }

  test("a keyboard-focused Nearby row has a solid ring in the tree ink, thicker than its border and clear of the row", async ({ page }) => {
    await setup(page);
    const row = page.locator("#inspectorBody .nearest-item:not(.out-of-radius)").first();
    await expect(row).toBeVisible();
    await waitForNearbyListStable(page);
    await row.focus();
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Tab");
    await expect(row).toBeFocused();
    await expect.poll(() => row.evaluate((el) => getComputedStyle(el).outlineStyle)).toBe("solid");
    await expect.poll(() => row.evaluate((el) => getComputedStyle(el).outlineColor), "the tree ink").toBe(await renderedColor(page, "var(--tree)"));
    const seen = await row.evaluate((el) => { const cs = getComputedStyle(el); return { width: cs.outlineWidth, color: cs.outlineColor, offset: cs.outlineOffset, own: cs.borderTopWidth }; });
    expect(parseFloat(seen.width), "a ring thicker than the row's own border").toBeGreaterThan(parseFloat(seen.own));
    expect(parseFloat(seen.offset), "clear of the row, not touching it").toBeGreaterThan(0);
  });

  // Focuses a row by keyboard (so it shows its ring), then scrolls the list until that row is out of view.
  async function focusRowThenScrollPast(page, row) {
    await row.focus();
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Tab");
    await expect(row).toBeFocused();
    const scroll = page.locator(".inspector-scroll");
    await scroll.evaluate((el) => { el.scrollTop += 900; });
    await expect(row).not.toBeInViewport();
    await waitForUiToSettle(page);
    // A refresh that arrives mid-scroll waits for the list to come to rest; start from a resting list.
    await expect.poll(() => page.evaluate(() => overviewListIsScrolling())).toBe(false);
    return { scroll, top: await scroll.evaluate((el) => el.scrollTop) };
  }

  test("a keyboard-focused Nearby row keeps its focus and ring, and the list stays put, when a new location fix refreshes the list", async ({ page, context }) => {
    await setup(page);
    const first = page.locator('#inspectorBody .nearest-item[data-overview-type="tree"]:not(.out-of-radius)').first(); // trees stay put; a cow can leave the list
    await expect(first).toBeVisible();
    await waitForNearbyListStable(page);
    const key = await first.getAttribute("data-overview-key");
    const row = page.locator(`#inspectorBody .nearest-item[data-overview-key="${key}"]`);
    const { scroll, top } = await focusRowThenScrollPast(page, row);
    const before = await page.locator("#inspectorBody .nearest-list").innerText();
    // About 33 m north.
    await context.setGeolocation({ ...FOREST_LOCATION, latitude: FOREST_LOCATION.latitude + 0.0003 });
    await expect.poll(() => page.locator("#inspectorBody .nearest-list").innerText()).not.toBe(before);
    await waitForNearbyListStable(page);
    await expect(row).toBeFocused();
    await expect(row).toHaveCSS("outline-style", "solid");
    // The browser may shift the offset by a few pixels as rows above change height (scroll anchoring); going back to the row is hundreds.
    expect(Math.abs(await scroll.evaluate((el) => el.scrollTop) - top), "the list did not scroll back to the row").toBeLessThan(44);
  });

  test("a keyboard-focused row keeps its focus, and the list stays put, when a town's long list adds its next stretch", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("forest-finds-rail-collapsed-v2", "0"));
    await gotoAndWaitForMap(page, "/places/loughton/nearby/");
    await page.locator("#inspectorBody .filter-rail:not(.nearby-category-nav) .rail-ico").first().click();
    await page.locator('#inspectorBody .rail-chip[data-rail-sub="trees"]').click();
    await expect(page.locator("#inspectorBody [data-nearby-more]")).toBeAttached();
    await waitForUiToSettle(page);
    await waitForNearbyListStable(page);
    const rows = page.locator("#inspectorBody .nearest-list > li:not([aria-hidden]):not(.nearest-more)");
    const count = await rows.count();
    const key = await rows.first().locator("[data-overview-key]").getAttribute("data-overview-key");
    const row = page.locator(`#inspectorBody .nearest-item[data-overview-key="${key}"]`);
    const { scroll, top } = await focusRowThenScrollPast(page, row);
    // What the list does when its foot comes near (a taller window, say) while the reader is not scrolling.
    await page.evaluate(() => loadMoreTownListRows());
    await expect.poll(() => rows.count()).toBeGreaterThan(count);
    await expect(row).toBeFocused();
    expect(await scroll.evaluate((el) => el.scrollTop)).toBe(top);
  });

  test("a pressed Nearby row keeps its pressed fill, border and shadow for a visitor who asks for reduced motion, but does not sink", async ({ page }) => {
    await setup(page);
    const row = page.locator("#inspectorBody .nearest-item:not(.out-of-radius)").first();
    const { rest, pressed } = await restAndPressedFeel(page, row, "reduce");
    expect(pressed.background).toBe(await PRESSED_FILL(page));
    expect(pressed.border).toBe(await PRESSED_BORDER(page));
    expect(pressed.shadow).not.toBe(rest.shadow);
    expect(pressed.transform, "no sink").toBe("none");
  });
});
