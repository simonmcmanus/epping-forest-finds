// @ts-check
const { test, expect } = require("@playwright/test");
const { mockCowApi, gotoAndWaitForMap, openMapSetup } = require("./helpers");

test.describe("Onboarding", () => {
  test.describe("first visit", () => {
    test.use({ storageState: { cookies: [], origins: [] } });

    // Do NOT call skipOnboarding() — we want the real first-visit behaviour
    test.beforeEach(async ({ page }) => {
      await mockCowApi(page);
      await page.addInitScript(() => {
        const originalQuery = navigator.permissions?.query?.bind(navigator.permissions);
        if (!originalQuery) return;
        navigator.permissions.query = (descriptor) => descriptor && descriptor.name === "geolocation"
          ? Promise.resolve({ state: "prompt", onchange: null })
          : originalQuery(descriptor);
      });
    });

    test("the map remains usable and the first-run ask sits in the inspector", async ({ page }) => {
      await page.goto("/nearby");
      await expect(page.locator("#consentBanner")).toBeVisible();
      await expect(page.locator("#onboardingOverlay")).toBeHidden();
    });

    test("the guided dialog is announced after the reader asks for setup", async ({ page }) => {
      await page.goto("/nearby");
      await page.locator("#consentBannerAccept").click();
      await expect(page.locator("#consentBannerMapSetupArrow")).toBeVisible();
      await openMapSetup(page);
      const dialog = page.getByRole("dialog", { name: "Set up Epping Forest Finds" });
      await expect(dialog).toBeVisible();
      await expect(dialog.getByRole("heading", { name: "What would you like to see?" })).toBeVisible();
      await expect(dialog).toHaveAttribute("aria-modal", "true");
    });

    for (const viewport of [{ width: 390, height: 727 }, { width: 1280, height: 800 }]) {
      test(`the map setup invite is fully on screen at ${viewport.width} wide, and its arrow points at the Nearby rail`, async ({ page }) => {
        await page.setViewportSize(viewport);
        await page.goto("/nearby");
        await page.locator("#consentBannerAccept").click();
        await expect(page.locator("#consentBannerMapSetupArrow")).toBeVisible();
        await expect(page.locator("#inspectorBody .filter-rail")).toBeVisible();
        const m = await page.evaluate(() => {
          const box = (selector) => { const r = document.querySelector(selector).getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; };
          return { card: box("#consentBanner"), arrow: box("#consentBannerMapSetupArrow"), rail: box("#inspectorBody .filter-rail"), rotation: new DOMMatrix(getComputedStyle(document.querySelector("#consentBannerMapSetupArrow")).transform).b, width: window.innerWidth, height: window.innerHeight };
        });
        expect(m.card.top, "the invite's top is on screen").toBeGreaterThanOrEqual(0);
        expect(m.card.bottom, "the invite's bottom is above the fold").toBeLessThanOrEqual(m.height);
        expect(m.card.left).toBeGreaterThanOrEqual(0);
        expect(m.card.right).toBeLessThanOrEqual(m.width);
        const arrowCentre = (m.arrow.left + m.arrow.right) / 2;
        if (m.rail.left >= m.card.right) {
          // Side-by-side layout: the rail is in the column right of the invite, so the arrow turns toward it.
          expect(m.rotation, "the arrow turns to point down and to the right, at the rail").toBeLessThan(-0.3);
          expect(m.arrow.right, "the arrow is at the invite's edge nearest the rail").toBeGreaterThan(m.card.right - 60);
        } else {
          expect(Math.abs(m.rotation), "a plain down arrow when the rail is below").toBeLessThan(0.01);
          expect(arrowCentre, "the arrow is over the rail's icons").toBeGreaterThan(m.rail.left);
          expect(arrowCentre).toBeLessThan(m.rail.right);
          expect(m.arrow.bottom, "the arrow is above the rail it points down at").toBeLessThanOrEqual(m.rail.top);
        }
      });
    }

    test("the map setup hint floats over the map and stays put while the Nearby list scrolls", async ({ page }) => {
      await page.goto("/nearby");
      await page.locator("#consentBannerAccept").click();
      await expect(page.locator("#consentBannerMapSetupArrow")).toBeVisible();
      const scroller = page.locator(".inspector-scroll");
      const hintTop = () => page.evaluate(() => document.querySelector("#consentBanner").getBoundingClientRect().top);
      const before = await hintTop();
      await scroller.evaluate((el) => { el.scrollTop = 60; });
      await expect.poll(() => scroller.evaluate((el) => el.scrollTop)).toBe(60);
      expect(await hintTop(), "the hint is not carried along with the list").toBe(before);
    });

    test.describe("with location available", () => {
      test.use({ geolocation: { latitude: 51.665, longitude: 0.045, accuracy: 10 }, permissions: ["geolocation"] });
      test("accepting the first-visit card while Search is open does not show the Map setup hint over Search", async ({ page }) => {
        await page.goto("/nearby");
        await expect(page.locator("#consentBanner")).toBeVisible();
        await page.locator("#searchToggle").click();
        await expect(page.locator("#mapSearchInput")).toBeVisible();
        await page.locator("#consentBannerAccept").click();
        // Wait for the settled post-accept state (the ask answered, the location fix in, the card's
        // accept button gone) so the negative checks below cannot pass before the hint would be drawn.
        await expect.poll(() => page.evaluate(() => state.userLocation && !state.userLocation.isDefault)).toBe(true);
        await expect(page.locator("#consentBannerAccept")).toBeHidden();
        // The Map setup hint must not appear while Search is the screen.
        await expect(page.locator("#consentBannerMapSetupArrow")).toBeHidden();
        await expect(page.locator("#consentBanner")).not.toContainText("Tap a category below");
        await expect(page.locator("#mapSearchInput")).toBeVisible();
      });
    });

    test("the first-run invite points at the categories below and fades after a pause", async ({ page }) => {
      await page.goto("/nearby");
      await page.locator("#consentBannerAccept").click();
      await expect(page.locator("#consentBannerText")).toContainText("Tap a category below to choose what shows in Nearby and on the map.");
      await expect(page.locator("#consentBannerMapSetupArrow")).toBeVisible();
      await expect(page.locator("#consentBannerDecline")).toHaveAccessibleName("Dismiss map setup hint");
      await expect(page.locator("#consentBannerAccept")).toBeHidden();
      await expect(page.locator("#inspectorBody .rail-strip")).toBeVisible();
      await page.waitForFunction(() => document.querySelector("#consentBanner")?.classList.contains("onboarding-attention"));
      await expect(page.locator("#consentBanner")).toBeHidden();
      await page.reload();
      await expect(page.locator("#consentBanner")).toBeHidden();
    });

    test("the first-run invite leaves a rail the reader folded folded", async ({ page }) => {
      await page.addInitScript(() => localStorage.setItem("forest-finds-rail-collapsed-v1", "1"));
      await page.goto("/nearby");
      await page.locator("#consentBannerAccept").click();
      await expect(page.locator("#consentBannerText")).toContainText("Tap a category below");
      await expect(page.locator("#inspectorBody .filter-rail")).toHaveClass(/is-collapsed/);
      await page.waitForFunction(() => document.querySelector("#consentBanner")?.classList.contains("onboarding-attention"));
      await expect(page.locator("#consentBanner")).toBeHidden();
      await expect(page.locator("#inspectorBody .filter-rail"), "the invite's end does not unfold the rail").toHaveClass(/is-collapsed/);
    });

    test("Escape does not accidentally finish first-run setup", async ({ page }) => {
      await page.goto("/nearby");
      await page.locator("#consentBannerDecline").click();
      await openMapSetup(page);
      await expect(page.locator("#onboardingOverlay")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(page.locator("#onboardingOverlay")).toBeHidden();
      expect(await page.evaluate(() => localStorage.getItem("forest-finds-onboarding-v1"))).toBe("declined");
      expect(await page.evaluate(() => state.overviewFilters.length)).toBeGreaterThan(0);
    });

    test("the non-blocking first-run card explains location and cookies", async ({ page }) => {
      await page.goto("/nearby");
      await expect(page.locator("#consentBanner")).toBeVisible();
      await expect(page.locator("#consentBanner")).toContainText("cookies");
    });

    test("map data loads in the background while the first-run ask is visible", async ({ page }) => {
      await page.goto("/nearby");
      await expect(page.locator("#consentBanner")).toBeVisible();
      // The map data loads behind the card, which stays in the inspector while the map remains usable.
      await page.waitForFunction(() => {
        const step = document.querySelector('[data-load-step="places"]');
        return step && /done|error/.test(step.className);
      });
      await expect(page.locator("#consentBanner")).toBeVisible();
    });

    test("one first-run action records location and analytics together", async ({ page }) => {
      await page.goto("/nearby");
      await expect(page.locator("#consentBanner")).toBeVisible();
      await expect(page.locator("#consentBannerAccept")).toHaveText("Enable location & cookies");
      await page.locator("#consentBannerAccept").click();
      await expect(page.locator("#consentBannerAccept")).toBeHidden();
      await expect(page.locator("#consentBannerMapSetupArrow")).toBeVisible();
      // The harness refuses the system dialog, so the location answer is recorded as refused;
      // cookies still follow the same tap.
      expect(await page.evaluate(() => localStorage.getItem("ff-location-v1"))).toBe("declined");
      expect(await page.evaluate(() => localStorage.getItem("ff-track-v1"))).toBe("1");
    });

    test("the first-run actions remain available without blocking the map", async ({ page }) => {
      await page.goto("/nearby");
      await expect(page.locator("#consentBanner")).toContainText("Allow location & cookies");
      await page.locator("#consentBannerAccept").click();
      await expect(page.locator("#consentBannerText")).toContainText("Tap a category below to choose what shows in Nearby and on the map.");
      await expect(page.locator("#consentBannerMapSetupArrow")).toBeVisible();
    });

    test("the guided flow toggles a chip and can go back to its welcome step", async ({ page }) => {
      await page.goto("/nearby");
      await page.locator("#consentBannerDecline").click();
      await openMapSetup(page);
      await page.getByRole("button", { name: "Review each category" }).click();
      const dialog = page.getByRole("dialog", { name: "Set up Epping Forest Finds" });
      await expect(dialog).toContainText("Nature");
      const trees = dialog.locator('.onboarding-chip[data-key="trees"]');
      await expect(trees).toHaveAttribute("aria-pressed", "true");
      await trees.click();
      await expect(trees).toHaveAttribute("aria-pressed", "false");
      await dialog.locator(".ob-back").click();
      await expect(dialog.getByRole("heading", { name: "What would you like to see?" })).toBeVisible();
    });

    test("the first Map setup step shows its whole question and per-group counts in words", async ({ page }) => {
      await page.goto("/nearby");
      await page.locator("#consentBannerDecline").click();
      await openMapSetup(page);
      const dialog = page.getByRole("dialog", { name: "Set up Epping Forest Finds" });
      const title = dialog.getByRole("heading", { name: "What would you like to see?" });
      await expect(title).toBeVisible();
      await expect(dialog.getByRole("button", { name: "Review each category" })).toBeVisible();
      // The question wraps rather than clipping: it sits fully inside the clipping content box and no line is cut off.
      const fit = await title.evaluate((el) => {
        const box = el.getBoundingClientRect();
        const card = el.closest(".onboarding-content").getBoundingClientRect();
        return { insideContent: box.left >= card.left && box.right <= card.right, noOverflow: el.scrollWidth <= el.clientWidth + 1 };
      });
      expect(fit).toEqual({ insideContent: true, noOverflow: true });
      const nature = dialog.locator('.onboarding-selection-item[data-group-key="nature"]');
      await expect(nature).toContainText(/^\s*Nature\s+\d+ of \d+ shown\s*$/);
      await expect(nature).not.toContainText(/\d+\/\d+/);
    });

    test("selected chips are filled with a visible check and unselected chips are plain", async ({ page }) => {
      await page.goto("/nearby");
      await page.locator("#consentBannerDecline").click();
      await openMapSetup(page);
      await page.getByRole("button", { name: "Review each category" }).click();
      const dialog = page.getByRole("dialog", { name: "Set up Epping Forest Finds" });
      const chip = dialog.locator('.onboarding-chip[data-key="trees"]');
      await expect(chip).toHaveAttribute("aria-pressed", "true");
      const look = (c) => c.evaluate((el) => {
        const cs = getComputedStyle(el);
        const lum = (rgb) => {
          const [r, g, b] = rgb.match(/[\d.]+/g).slice(0, 3).map(Number).map((v) => {
            v /= 255;
            return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
          });
          return 0.2126 * r + 0.7152 * g + 0.0722 * b;
        };
        const a = lum(cs.backgroundColor);
        const b = lum(cs.color);
        const edge = lum(cs.borderTopColor);
        return {
          bg: cs.backgroundColor,
          edgeOnWhite: 1.05 / (edge + 0.05),
          fillLuminance: a,
          whiteOnFill: 1.05 / (a + 0.05),
          contrast: (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05),
          tick: getComputedStyle(el.querySelector(".chip-tick")).opacity,
        };
      });
      const on = await look(chip);
      expect(on.tick).toBe("1");
      expect(on.contrast).toBeGreaterThanOrEqual(4.5);
      await chip.click();
      await expect(chip).toHaveAttribute("aria-pressed", "false");
      await expect(chip.locator(".chip-tick")).toHaveCSS("opacity", "0");
      const off = await look(chip);
      // Unselected is the plain one: it is lighter than the filled chip and its text is muted but readable.
      expect(off.fillLuminance).toBeGreaterThan(0.9);
      expect(off.contrast).toBeGreaterThanOrEqual(4.5);
      expect(on.bg).not.toBe(off.bg);
      // The unselected chip's border is a visible boundary against the white panel (WCAG 1.4.11, 3:1).
      expect(off.edgeOnWhite).toBeGreaterThanOrEqual(3);
      // Selected is the strongly filled one: a dark fill that white text clears AA on.
      expect(on.whiteOnFill).toBeGreaterThanOrEqual(4.5);
    });

    test("Map setup group tiles show the whole label and count on a narrow phone", async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto("/nearby");
      await page.locator("#consentBannerDecline").click();
      await openMapSetup(page);
      const dialog = page.getByRole("dialog", { name: "Set up Epping Forest Finds" });
      const tiles = dialog.locator(".onboarding-selection-item");
      await expect(tiles.first()).toBeVisible();
      const results = await tiles.evaluateAll((els) => els.map((el) => {
        const read = (sel) => {
          const n = el.querySelector(sel);
          return { text: n.textContent.trim(), clipped: n.scrollWidth > n.clientWidth + 1, size: parseFloat(getComputedStyle(n).fontSize) };
        };
        return { label: read(".onboarding-selection-item-label"), count: read(".onboarding-selection-item-group") };
      }));
      expect(results.length).toBeGreaterThanOrEqual(4);
      for (const r of results) {
        expect(r.label.clipped).toBe(false);
        expect(r.count.clipped).toBe(false);
        expect(r.count.text).toMatch(/^\d+ of \d+ shown$/);
        expect(r.count.size).toBeGreaterThanOrEqual(10);
      }
    });

    test("the Location is off notice steps aside while Map setup is open", async ({ page }) => {
      await page.goto("/nearby");
      await page.locator("#consentBannerDecline").click();
      await expect(page.locator("#consentBanner")).toContainText("Location is off");
      await openMapSetup(page);
      const dialog = page.getByRole("dialog", { name: "Set up Epping Forest Finds" });
      await expect(dialog).toBeVisible();
      await expect(page.locator("#consentBanner")).toBeHidden();
      await dialog.getByRole("button", { name: "Close map setup" }).click();
      await expect(page.locator("#onboardingOverlay")).toBeHidden();
    });

    test("the final first-run step has no empty secondary action", async ({ page }) => {
      await page.goto("/nearby");
      await page.locator("#consentBannerDecline").click();
      await openMapSetup(page);
      await page.getByRole("button", { name: "Review each category" }).click();
      for (let i = 0; i < 6; i += 1) await page.getByRole("button", { name: "Next" }).click();
      const dialog = page.getByRole("dialog", { name: "Set up Epping Forest Finds" });
      await expect(dialog.getByRole("heading", { name: "Events" })).toBeVisible();
      await expect(dialog.locator(".onboarding-skip-btn")).toHaveCount(0);
      await expect(dialog.getByRole("button", { name: "Done" })).toBeVisible();
    });

    test("the close button dismisses the setup invitation across visits", async ({ page }) => {
      await page.goto("/nearby");
      await page.locator("#consentBannerDecline").click();
      await page.locator("#consentBannerDecline").click();
      await expect(page.locator("#consentBanner")).toBeHidden();
      expect(await page.evaluate(() => localStorage.getItem("forest-finds-onboarding-v1"))).toBe("declined");
      await page.reload();
      await expect(page.locator("#consentBanner")).toBeHidden();
    });
  });

  test.describe("landing-page arrival", () => {
    // Do NOT call skipOnboarding() — this is still a first-ever visit, just one that already
    // names its own category (a /nearby/<slug> page's path, or a first-touch ?show= link).
    test.beforeEach(async ({ page }) => {
      await mockCowApi(page);
    });

    test("the legacy filter route opens filter setup without permission steps", async ({ page }) => {
      await gotoAndWaitForMap(page, "/nearby/filter?show=pubs");
      await expect(page.getByRole("heading", { name: "What would you like to see?" })).toBeVisible();
      await expect(page.locator("#onboardingOverlay")).not.toContainText("Allow location");
    });

    test("category landing pages do not show the Nearby setup hint", async ({ page }) => {
      await gotoAndWaitForMap(page, "/nearby/food");
      await expect(page.locator("#consentBanner")).not.toContainText("Tap a category below");
      await expect(page.locator("#consentBanner")).not.toHaveClass(/onboarding-invite/);
    });

    test("onboarding is skipped on a first visit that selects a location via a hash", async ({ page }) => {
      await gotoAndWaitForMap(page, "/nearby#tree=r17338");
      await expect(page.locator("#onboardingOverlay")).toBeHidden();
      await expect(page.locator("#inspector")).toContainText("English Oak");
    });

    test("closing filter setup does not mark first-visit onboarding as completed", async ({ page }) => {
      await gotoAndWaitForMap(page, "/nearby/filter?show=pubs");
      await page.getByRole("button", { name: "Close map setup" }).click();
      await expect(page.locator("#onboardingOverlay")).toBeHidden();
      expect(await page.evaluate(() => localStorage.getItem("forest-finds-onboarding-v1"))).toBeNull();
    });
  });

  test.describe("returning visit", () => {
    test("onboarding is skipped entirely on a returning visit", async ({ page }) => {
      await mockCowApi(page);
      await page.addInitScript(() => {
        localStorage.setItem("forest-finds-onboarding-v1", "done");
      });
      await page.goto("/nearby");
      // Onboarding overlay must remain hidden
      await expect(page.locator("#onboardingOverlay")).toBeHidden();
    });

    test("map reveals directly without onboarding on return visit", async ({ page }) => {
      await mockCowApi(page);
      await page.addInitScript(() => {
        localStorage.setItem("forest-finds-onboarding-v1", "done");
      });
      await page.goto("/nearby");
      await page.waitForFunction(
        () => { const el = document.getElementById("loadingOverlay"); return !el || el.hidden === true; },
        { timeout: 30_000 }
      );
      await expect(page.locator("#mapCanvas")).toBeVisible();
    });

    test("a returning visitor who already answered location and cookies is not shown the map setup card", async ({ page }) => {
      await mockCowApi(page);
      await page.addInitScript(() => {
        localStorage.setItem("ff-location-v1", "declined");
        localStorage.setItem("ff-track-v1", "0");
        localStorage.removeItem("forest-finds-onboarding-v1");
      });
      await page.goto("/nearby");
      await page.waitForFunction(
        () => { const el = document.getElementById("loadingOverlay"); return !el || el.hidden === true; },
        { timeout: 30_000 }
      );
      await expect(page.locator("#consentBanner")).toBeHidden();
      await expect(page.locator("#consentBannerTitle")).not.toHaveText("Choose what you see");
    });
  });
});

test.describe("Onboarding on a touch laptop-sized screen", () => {
  test.use({ storageState: { cookies: [], origins: [] }, viewport: { width: 1280, height: 720 }, hasTouch: true, isMobile: true });

  test("opening Map setup and moving between its steps does not scroll the app shell", async ({ page }) => {
    await mockCowApi(page);
    await page.goto("/nearby");
    await page.locator("#consentBannerDecline").click();
    // Open a place from Search and come back, so the sheet has been on a detail screen first.
    await page.locator("#searchToggle").click();
    await page.locator("#mapSearchInput").fill("oak");
    await page.locator("#mapSearchResults button, #mapSearchResults a").first().click();
    await page.locator("#inspectorBack").click();
    await page.locator("#nearbyToggle").click();
    await openMapSetup(page);
    const dialog = page.getByRole("dialog", { name: "Set up Epping Forest Finds" });
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Review each category" }).click();
    await expect(dialog.locator(".onboarding-chip").first()).toBeVisible();
    // Nothing outside the dialog's own scroller (the page, body, app shell, map stage, sheet) has moved.
    const scrolled = await page.evaluate(() => [...document.querySelectorAll("html, body, body *")]
      .filter((el) => !el.closest("#onboardingOverlay") && (el.scrollTop > 0 || el.scrollLeft > 0))
      .map((el) => el.id || el.className || el.tagName));
    expect(scrolled).toEqual([]);
  });
});
