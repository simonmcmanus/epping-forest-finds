// @ts-check
// Nearby's category rail: group icons and a peek card whose chips narrow the list in place (no panel slide).
// The strip and card journeys themselves are in 71-nearby-category-strip.spec.js.
// See spec-data-rendering.md "Nearby filter rail".
const { test, expect } = require("@playwright/test");
const { setup, waitForUiToSettle, waitForFrames, settleMapIconsAndDraw } = require("./helpers");

// A GPS fix inside Epping Forest, with trees, ponds and pubs around it.
const FOREST_LOCATION = { latitude: 51.6650, longitude: 0.0450, accuracy: 10 };

test.use({ geolocation: FOREST_LOCATION, permissions: ["geolocation"] });

const rail = (page) => page.locator("#inspectorBody .filter-rail");
const icon = (page, key) => page.locator(`#inspectorBody .rail-ico[data-rail-key="${key}"]`);
const chip = (page, key) => page.locator(`#inspectorBody .rail-chip[data-rail-sub="${key}"]`);

/** Starts from the show-everything view, so a chip tap is the first narrowing. */
async function showAll(page) {
  await setup(page, "/nearby?filters=false");
  await expect(rail(page)).toBeVisible();
}

/** Taps each chosen chip off (so the view is Everything again) and closes the card: `picks` is [group, chip] pairs. */
async function backToEverything(page, picks) {
  for (const [group, key] of picks) {
    if ((await icon(page, group).getAttribute("aria-expanded")) !== "true") await icon(page, group).click();
    await chip(page, key).click();
    await expect(chip(page, key)).toHaveAttribute("aria-pressed", "false");
  }
  await expect(page.locator("#inspectorBody .rail-ico.is-on")).toHaveCount(0);
  const open = picks[picks.length - 1][0];
  await icon(page, open).click();
  await expect(icon(page, open)).toHaveAttribute("aria-expanded", "false");
}

/** Counts every outgoing-screen ghost the panel slide would create from now on. */
async function watchForPanelSlide(page) {
  await page.evaluate(() => {
    window.__slides = 0;
    new MutationObserver((records) => {
      for (const record of records) {
        record.addedNodes.forEach((node) => {
          if (node instanceof HTMLElement && node.classList.contains("inspector-screen-ghost")) window.__slides += 1;
        });
      }
    }).observe(document.querySelector(".inspector-scroll"), { childList: true, subtree: true });
  });
}

test.describe("Nearby filter rail", () => {
  test.beforeEach(async ({ page }) => {
    await page.route("**/api/community/overlay", (route) => route.abort("failed")); // pre-feature pixels: the overlay never lands, so no tree carries the cue
    await setup(page, "/nearby");
    await expect(rail(page)).toBeVisible();
  });

  test("a returning reader's saved Everything (every category from before Walks was added) still reads as Everything", async ({ page }) => {
    // The key list a device saved when "Everything" meant every category there was: all of them, and no Walks chip.
    await page.evaluate(() => {
      const everything = FILTER_SUBFILTERS.map((subfilter) => subfilter.key).filter((key) => !WALK_FILTER_KEYS.has(key));
      localStorage.setItem(FILTER_STATE_KEY, JSON.stringify({ filters: everything, expandedGroups: [] }));
    });
    await page.reload();
    await expect(rail(page)).toBeVisible();
    await waitForUiToSettle(page);
    expect(await page.evaluate(() => railSelection())).toEqual([]);
    expect(await page.evaluate(() => railNextFilters([], ["pubs"]))).toEqual(["pubs"]);
    // Turning the only chosen chip off lands on Everything, which never includes the Walks list.
    expect(await page.evaluate(() => railNextFilters(["pubs"], ["pubs"]).includes("walks"))).toBe(false);
  });

  test("the header, rail band and list gap stay compact on mobile and desktop while icons keep a 44px touch target", { tag: "@desktop" }, async ({ page }) => {
    const m = await page.evaluate(() => {
      const rect = (sel) => document.querySelector(sel).getBoundingClientRect();
      const railBox = rect("#inspectorBody .filter-rail");
      return {
        title: rect(".inspector-title-section").height,
        rail: railBox.height,
        icon: rect("#inspectorBody .rail-ico").height,
        gap: document.querySelector("#inspectorBody .filter-rail").nextElementSibling.getBoundingClientRect().top - railBox.bottom,
      };
    });
    expect(m.icon).toBeGreaterThanOrEqual(44);
    expect(m.rail, "rail band height: just the strip row").toBeLessThanOrEqual(76); // up-to-48px disc + 8px icon padding each side + 8px strip air above and below + the two rules on a wide sheet
    // The shared panel header: the 84px icon box plus its 8px above and below (and a rule), the same on every panel.
    expect(m.title, "title section height").toBeLessThanOrEqual(104);
    expect(m.gap, "gap between rail and list").toBeLessThanOrEqual(16); // --space-4, as the spec says
  });

  test("the plain Nearby rail matches its server-rendered size, lists its groups and narrows from its icons", async ({ page, browser }) => {
    await test.step("the server-rendered Nearby header and rail are as tall before the app boots as after", async () => {
      const booted = await page.evaluate(() => ({
        title: document.querySelector(".inspector-title-section").getBoundingClientRect().height,
        rail: document.querySelector("#inspectorBody .filter-rail").getBoundingClientRect().height,
      }));
      // JavaScript off: this is exactly what the visitor sees before the app boots.
      const context = await browser.newContext({ viewport: page.viewportSize(), javaScriptEnabled: false });
      const bare = await context.newPage();
      await bare.goto("/nearby");
      await expect(bare.locator("#inspectorBody .filter-rail")).toBeVisible();
      const title = await bare.locator(".inspector-title-section").boundingBox();
      const rail = await bare.locator("#inspectorBody .filter-rail").boundingBox();
      await context.close();
      expect(title.height).toBeCloseTo(booted.title, 0);
      expect(rail.height).toBeCloseTo(booted.rail, 0);
    });
    await test.step("a press that starts on a rail control cannot start a text selection", async () => {
      const started = await icon(page, "food").evaluate((el) =>
        !el.dispatchEvent(new Event("selectstart", { bubbles: true, cancelable: true }))
      );
      expect(started).toBe(true);
    });
    await test.step("the rail's controls are the seven group icons (Events, with no walks entry) and the fold chevron, in that order", async () => {
      const keys = await rail(page).getByRole("button").evaluateAll((els) => els.map((el) => el.dataset.railKey || el.dataset.railAct));
      expect(keys).toEqual(["nature", "food", "transport", "history", "locations", "stories", "events", "fold"]);
      await icon(page, "events").click();
      await expect(rail(page)).not.toContainText(/walks/i);
      await expect(page.locator("[data-rail-key='walks'], [data-key='walks']")).toHaveCount(0);
    });
    await test.step("rapidly toggling a chip off and on keeps the returning rows visible", async () => {
      await icon(page, "nature").click();
      await chip(page, "trees").click();
      await chip(page, "trees").click();
      await expect(chip(page, "trees")).toHaveAttribute("aria-pressed", "true");
      await expect(page.locator(".nearest-list .nearest-item")).not.toHaveCount(0);
    });
    await test.step("adding Transport does not widen the walking radius to an invisible fallback", async () => {
      const before = await page.evaluate(() => state.walkingDistanceMinutes);
      await icon(page, "transport").click();
      await chip(page, "bus").click();
      await expect(chip(page, "bus")).toHaveAttribute("aria-pressed", "true");
      await expect.poll(() => page.evaluate(() => state.walkingDistanceMinutes)).toBe(before);
    });
  });

  for (const path of ["/nearby/food/", "/nearby/pubs/"]) {
    test(`the server-rendered ${path} header and rail are as tall before the app boots as after`, async ({ page, browser }) => {
      await page.goto(path);
      await expect(page.locator("#inspectorBody .filter-rail .rail-fold")).toBeVisible();
      await expect(page.locator("#inspectorBody .rail-peek:not([hidden])")).toBeVisible();
      const booted = await page.evaluate(() => ({
        title: document.querySelector(".inspector-title-section").getBoundingClientRect().height,
        rail: document.querySelector("#inspectorBody .filter-rail").getBoundingClientRect().height,
      }));
      const context = await browser.newContext({ viewport: page.viewportSize(), javaScriptEnabled: false });
      const bare = await context.newPage();
      await bare.goto(path);
      await expect(bare.locator("#inspectorBody .filter-rail")).toBeVisible();
      const title = await bare.locator(".inspector-title-section").boundingBox();
      const rail = await bare.locator("#inspectorBody .filter-rail").boundingBox();
      await context.close();
      expect(title.height).toBeCloseTo(booted.title, 0);
      expect(rail.height).toBeCloseTo(booted.rail, 0);
    });
  }

  for (const width of [360, 390]) {
    test(`the open chip row and the chevron placeholder line up, and the chips that are on match, when /nearby/food/ boots, at ${width}px`, async ({ page, browser }) => {
      await page.setViewportSize({ width, height: 800 });
      await page.goto("/nearby/food/");
      await expect(page.locator("#inspectorBody .filter-rail .rail-fold")).toBeVisible();
      await expect(page.locator("#inspectorBody .rail-peek:not([hidden])")).toBeVisible();
      // The first visit's permission card does not change the sheet height, and the
      // no-JavaScript page never has it: hide it so both pages are compared on the same footprint.
      await page.evaluate(() => { const card = document.getElementById("consentBanner"); if (card) card.hidden = true; });
      await waitForUiToSettle(page);
      const geometry = (p) => p.evaluate(() => {
        const e = (selector) => { const r = document.querySelector(selector).getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, width: r.width, height: r.height }; };
        const ticks = Array.from(document.querySelectorAll("#inspectorBody .rail-chip"), (chipEl) => {
          const r = chipEl.getBoundingClientRect();
          return { on: chipEl.classList.contains("is-on"), filled: getComputedStyle(chipEl).backgroundColor, left: Math.round(r.left), top: Math.round(r.top) };
        });
        return {
          card: e("#inspectorBody .rail-peek"),
          count: e("#inspectorBody .rail-peek-count"),
          fold: e("#inspectorBody .rail-fold"),
          rail: e("#inspectorBody .filter-rail"),
          icons: Array.from(document.querySelectorAll("#inspectorBody .rail-ico"), (el) => el.getBoundingClientRect().left),
          counttext: document.querySelector("#inspectorBody .rail-peek-count").textContent,
          ticks,
          meta: document.querySelectorAll("#inspectorBody .rail-meta, #inspectorBody .rail-link, #inspectorBody .rail-caption").length,
        };
      });
      const booted = await geometry(page);
      const context = await browser.newContext({ viewport: { width, height: 800 }, javaScriptEnabled: false });
      const bare = await context.newPage();
      await bare.goto("/nearby/food/");
      await expect(bare.locator("#inspectorBody .filter-rail")).toBeVisible();
      const before = await geometry(bare);
      await context.close();
      for (const part of ["card", "fold", "rail"]) {
        for (const edge of ["left", "right", "top", "height"]) expect(before[part][edge], `${part} ${edge}`).toBeCloseTo(booted[part][edge], 0);
      }
      before.icons.forEach((left, index) => expect(left).toBeCloseTo(booted.icons[index], 0));
      expect(before.counttext).toBe(booted.counttext);
      expect(before.ticks, "the chips, their fill and their places match across boot").toEqual(booted.ticks);
      expect(new Set(booted.ticks.map((t) => t.top)).size, "the chips sit in one row").toBe(1);
      expect(before.meta + booted.meta, "neither rail has a meta row, link or caption").toBe(0);
    });
  }

  test("with JavaScript off the rail placeholders are inert and a chip that is on says so in its name", async ({ browser, baseURL }) => {
    for (const path of ["/nearby", "/nearby/food/"]) {
      await test.step(`with JavaScript off every rail placeholder on ${path} is hidden from assistive technology, inert and not tabbable`, async () => {
        const context = await browser.newContext({ javaScriptEnabled: false, baseURL });
        const page = await context.newPage();
        await page.goto(path);
        const info = await page.evaluate(() => Array.from(document.querySelectorAll("#inspectorBody .rail-ph"), (el) => ({
          ariaHidden: el.getAttribute("aria-hidden"),
          inert: el.hasAttribute("inert"),
          tabbable: el.tabIndex >= 0 && ["A", "BUTTON", "INPUT"].includes(el.tagName),
          focusable: el.matches("a[href], button, input, [tabindex]"),
        })));
        expect(info.length, "the chevron placeholder at least").toBeGreaterThanOrEqual(1);
        for (const item of info) expect(item).toEqual({ ariaHidden: "true", inert: true, tabbable: false, focusable: false });
        await context.close();
      });
    }
    await test.step("with JavaScript off a chip that is on says so in its accessible name, and one that is off does not", async () => {
      const context = await browser.newContext({ javaScriptEnabled: false, baseURL });
      const page = await context.newPage();
      await page.goto("/nearby/pubs/");
      const on = page.locator("#inspectorBody .rail-chip.is-on");
      await expect(on).toHaveCount(1);
      await expect(on).toHaveAccessibleName(/^Pubs.* \(shown\)$/);
      const off = page.locator("#inspectorBody .rail-chip:not(.is-on)").first();
      await expect(off).not.toHaveAccessibleName(/shown/);
      await context.close();
    });
  });

  test("narrowing from the show-everything view works in place, announces itself and keeps the place-data note above", async ({ page }) => {
    await showAll(page);
    await test.step("a category change is announced through the screen-reader status with its result count", async () => {
      await icon(page, "nature").click();
      await chip(page, "trees").click();
      await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
      await expect(page.locator("#inspectorStatus")).toHaveText(/nearby: \d+ results?$/i, { timeout: 5000 });
    });
    await backToEverything(page, [["nature", "trees"]]);
    await test.step("a chip narrows in place without a panel slide and keeps the URL on plain Nearby", async () => {
      await watchForPanelSlide(page);
      await icon(page, "nature").click();
      await chip(page, "trees").click();
      await expect(page).toHaveURL(/\/nearby(?:\?radius=30)?$/);
      await expect(chip(page, "trees")).toHaveAttribute("aria-pressed", "true");
      await expect(icon(page, "nature")).toHaveClass(/is-on/);
      await expect(page.locator("#inspectorBody .nearest-item")).not.toHaveCount(0);
      expect(await page.evaluate(() => window.__slides)).toBe(0);
      expect(await page.evaluate(() => state.overviewFilters.join())).toBe("trees");
    });
    await backToEverything(page, [["nature", "trees"]]);
    await test.step("a second group can be added without closing the first group's progress", async () => {
      await icon(page, "nature").click();
      await chip(page, "trees").click();
      await icon(page, "food").click();
      await chip(page, "pubs").click();
      await expect(icon(page, "nature")).toHaveClass(/is-on/);
      await expect(icon(page, "food")).toHaveClass(/is-on/);
      expect(await page.evaluate(() => state.overviewFilters.slice().sort().join())).toBe("pubs,trees");
    });
    await backToEverything(page, [["food", "pubs"], ["nature", "trees"]]);
    await test.step("the place-data note stays above the filter rail after a rail tap on ordinary Nearby", async () => {
      // The note is what Nearby shows in place of a remembered place whose data file failed to load.
      await page.evaluate(() => { keepLastPlaceKey = true; selectOverview(); });
      const note = page.locator("#placeDataNote");
      await expect(note).toBeVisible();
      // A later list refresh redraws the note with a new element, so both boxes are read in one go from the page as it
      // is drawn: two locator.boundingBox() calls can straddle that redraw and answer null.
      const above = async () => {
        await expect(note).toBeVisible();
        await expect(rail(page)).toBeVisible();
        const { noteBottom, railTop } = await page.evaluate(() => ({
          noteBottom: document.querySelector("#inspectorBody #placeDataNote").getBoundingClientRect().bottom,
          railTop: document.querySelector("#inspectorBody .filter-rail").getBoundingClientRect().top,
        }));
        expect(noteBottom, "the note sits above the rail").toBeLessThanOrEqual(railTop + 0.5);
      };
      await above();
      await icon(page, "nature").click();
      await expect(chip(page, "trees")).toBeVisible();
      await chip(page, "trees").click();
      await expect(page.locator("#inspectorBody #placeDataNote")).toHaveCount(1);
      await expect(note).toBeVisible();
      await above();
    });
  });

  test("a category page opens its card and toggling a chip changes only that subcategory", async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem("forest-finds-filter-state-v1", JSON.stringify({ filters: ["pubs", "restaurants", "cafes", "shops"] }));
    });
    await setup(page, "/nearby/food");
    await expect(rail(page)).toBeVisible();
    for (const key of ["pubs", "restaurants", "cafes", "shops"]) await expect(chip(page, key)).toHaveAttribute("aria-pressed", "true");
    await expect(chip(page, "trees")).toHaveCount(0);
    await watchForPanelSlide(page);
    await chip(page, "cafes").click();
    await expect(page).toHaveURL(/\/nearby\?(?:radius=30&)?show=pubs,restaurants,shops$/);
    await expect(chip(page, "cafes")).toHaveAttribute("aria-pressed", "false");
    await expect(chip(page, "pubs")).toHaveCount(1);
    expect(await page.evaluate(() => window.__slides)).toBe(0);

    // The card stays open after another toggle: the URL is plain Nearby now.
    await chip(page, "restaurants").click();
    await expect(chip(page, "restaurants")).toHaveAttribute("aria-pressed", "false");
    await expect(chip(page, "shops")).toHaveAttribute("aria-pressed", "true");
  });

  test("switching the last chip off on a category landing saves Everything, leaves the landing's card open, and a reload keeps it", async ({ page }) => {
    await setup(page, "/nearby/food");
    for (const key of ["pubs", "restaurants", "shops"]) await chip(page, key).click();
    await expect(chip(page, "cafes")).toHaveAttribute("aria-pressed", "true");
    await chip(page, "cafes").click();
    await expect(page).toHaveURL(/\/nearby(?:\?radius=30)?$/);
    await expect(page.locator("#inspectorBody .rail-ico.is-on")).toHaveCount(0);
    await expect(page.locator("#inspectorBody .rail-peek-count")).toHaveText("Everything shown · tap one to narrow");
    await expect(chip(page, "pubs")).toHaveCount(1);
    const every = await page.evaluate(() => everythingFilterKeys().length);
    expect(await page.evaluate(() => loadStoredOverviewFilters().length)).toBe(every);

    await page.reload();
    await page.waitForFunction(() => typeof state !== "undefined" && state.dataLoaded === true);
    await waitForUiToSettle(page);
    expect(await page.evaluate(() => state.overviewFilters.length)).toBe(every);
  });

  test("un-pressing the only category on its landing selects Everything and saves it", async ({ page }) => {
    // The landing's pressed state is its own view. Un-pressing its only category leaves no empty set:
    // the view and the saved set both become every category.
    await setup(page, "/nearby/trees");
    await expect(chip(page, "trees")).toHaveAttribute("aria-pressed", "true");
    await chip(page, "trees").click();
    await expect(page).toHaveURL(/\/nearby(?:\?radius=30)?$/);
    await expect(page.locator("#inspectorBody .rail-ico.is-on")).toHaveCount(0);
    expect(await page.evaluate(() => state.overviewFilters.length)).toBe(await page.evaluate(() => everythingFilterKeys().length));
    expect(await page.evaluate(() => loadStoredOverviewFilters().length)).toBe(await page.evaluate(() => everythingFilterKeys().length));
  });

  test("the Nearby title icon links back to plain Nearby", async ({ page }) => {
    await setup(page, "/nearby/food");
    const titleLink = page.locator("#inspectorTitleEmoji a.inspector-title-link");
    await expect(titleLink).toHaveAttribute("href", "/nearby");
    await titleLink.click();
    await expect(page).toHaveURL(/\/nearby(?:\?.*)?$/);
    await expect(icon(page, "nature")).toHaveCount(1);
    await expect(page.locator("#inspectorBody .rail-peek:not([hidden])")).toHaveCount(0);
  });

  test("the Nearby nav button leaves a category landing at plain Nearby", async ({ page }) => {
    await setup(page, "/nearby/nature/");
    await page.locator("#nearbyToggle").click();
    await expect(page).toHaveURL(/\/nearby(?:\?.*)?$/);
  });

  test("snapshot: nearby with a rail pick", async ({ page }) => {
    // A pick saves the filter set, so the Nearby list and map show the picked categories.
    await icon(page, "nature").click();
    await chip(page, "ponds_streams").click();
    await expect(icon(page, "nature")).toHaveAttribute("aria-expanded", "true");
    await expect(chip(page, "ponds_streams")).toHaveAttribute("aria-pressed", "true");
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("nearby-with-a-rail-pick.png", { fullPage: false });
  });

  test("snapshot: Pixel 5 category strip with the Locations and Stories groups in view", async ({ page, isMobile }) => {
    test.skip(!isMobile, "the phone-strip capture is mobile-only");
    // The strip does not scroll, so on a phone every group, Locations and Stories included, is in view at rest and its
    // artwork is in this capture of the rail on its own.
    await page.setViewportSize({ width: 393, height: 727 });
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    const fits = await page.evaluate(() => {
      const railBox = document.querySelector("#inspectorBody .filter-rail").getBoundingClientRect();
      return ["locations", "stories"].map((key) => {
        const box = document.querySelector(`#inspectorBody .rail-ico[data-rail-key="${key}"]`).getBoundingClientRect();
        return { key, left: Math.round(box.left - railBox.left), right: Math.round(railBox.right - box.right) };
      });
    });
    for (const f of fits) { expect(f.left, `${f.key} clear of the left edge`).toBeGreaterThanOrEqual(0); expect(f.right, `${f.key} clear of the right edge`).toBeGreaterThanOrEqual(0); }
    await expect(icon(page, "locations").locator("img")).toBeVisible();
    await expect(icon(page, "stories").locator("img")).toBeVisible();
    await expect(rail(page)).toHaveScreenshot("nearby-strip-locations-stories-pixel5.png");
  });

  test("snapshot: Pixel 5 filter rail and navigation alignment", async ({ page, isMobile }) => {
    test.skip(!isMobile, "the alignment capture is mobile-only");
    // Keep these focused captures at the renderer's actual Pixel 5 viewport. The full-sheet
    // snapshot can hide a one-line alignment regression behind map and list pixels; these images
    // make the rail strip and tab labels independently reviewable.
    await page.setViewportSize({ width: 393, height: 727 });
    await icon(page, "nature").click();
    await chip(page, "ponds_streams").click();
    await icon(page, "nature").click();
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);

    const navAlignment = await page.locator(".inspector-actions > a").evaluateAll((tabs) => {
      const boxes = tabs.map((tab) => {
        const tabBox = tab.getBoundingClientRect();
        const label = tab.querySelector(".nav-label").getBoundingClientRect();
        return {
          fits: label.left >= tabBox.left && label.right <= tabBox.right,
          centerY: (label.top + label.bottom) / 2,
        };
      });
      return {
        allFit: boxes.every((box) => box.fits),
        centerSpread: Math.max(...boxes.map((box) => box.centerY)) - Math.min(...boxes.map((box) => box.centerY)),
      };
    });
    expect(navAlignment.allFit).toBe(true);
    expect(navAlignment.centerSpread).toBeLessThanOrEqual(1);

    await expect(rail(page)).toHaveScreenshot("nearby-pixel5-filter-rail.png", { scale: "device" });
    await expect(page.locator(".inspector-actions")).toHaveScreenshot("nearby-pixel5-navigation.png", { scale: "device" });
  });
});

test.describe("Nearby without a location fix", () => {
  test.use({ geolocation: undefined, permissions: [] });

  test("a saved single category without a location asks for location instead of listing every place in it", async ({ page }) => {
    // A saved set of one category is the reader's own choice, not a view of a landing, so it is not
    // listed in full without a location: the list asks for one instead.
    await page.addInitScript(() => {
      if (sessionStorage.getItem("seeded-filters")) return;
      sessionStorage.setItem("seeded-filters", "1");
      localStorage.setItem("forest-finds-filter-state-v1", JSON.stringify({ filters: ["cafes"] }));
    });
    await setup(page, "/nearby");
    await expect(rail(page)).toBeVisible();
    expect(await page.evaluate(() => state.userLocation)).toBeNull();
    await expect(page.locator("#inspectorBody .empty", { hasText: "Use your location" })).toBeVisible();
    await expect(page.locator("#inspectorBody .nearest-item")).toHaveCount(0);
  });
});

test("a category link opens with its card open and its subcategories available", async ({ page }) => {
  await setup(page, "/nearby/food?show=pubs");
  await expect(chip(page, "pubs")).toHaveAttribute("aria-pressed", "true");
  await expect(chip(page, "trees")).toHaveCount(0);
  await chip(page, "cafes").click();
  await expect(page).toHaveURL(/\/nearby\?(?:radius=30&)?show=pubs,restaurants,shops$/);
  await expect(chip(page, "pubs")).toHaveCount(1);
});

test("narrow phones keep every navigation label inside its tab", async ({ page, isMobile }) => {
  test.skip(!isMobile, "the narrow-phone layout is mobile-only");
  await setup(page, "/nearby");
  await page.setViewportSize({ width: 280, height: 844 });
  await expect.poll(() => page.locator(".inspector-actions > a").count()).toBe(4);
  const tabLayout = () => page.locator(".inspector-actions > a").evaluateAll((tabs) => tabs.map((tab) => {
    const tabBox = tab.getBoundingClientRect();
    const label = tab.querySelector(".nav-label").getBoundingClientRect();
    return {
      left: tabBox.left,
      right: tabBox.right,
      fits: label.left >= tabBox.left && label.right <= tabBox.right && label.height <= tabBox.height,
    };
  }));
  const before = await tabLayout();
  expect(before.every((tab) => tab.fits)).toBe(true);

  // Enabling Back from a real nearby result must not resize or shift the four tabs.
  await page.locator(".nearest-item").first().click();
  await expect(page.locator(".nav-back")).toBeEnabled();
  const after = await tabLayout();
  expect(after.every((tab) => tab.fits)).toBe(true);
  expect(after.map(({ left, right }) => [left, right])).toEqual(before.map(({ left, right }) => [left, right]));
});
