// @ts-check
const { test, expect } = require("@playwright/test");
const { installPhoneMotion, mockCowApi, gotoAndWaitForMap, openMapSetup, expandCategoryGroup, expandAllCategoryGroups } = require("./helpers");

// The 3D offer is a phone's: touch screen and a motion sensor once access is granted.
test.beforeEach(async ({ page }) => {
  await installPhoneMotion(page);
});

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
      await openMapSetup(page);
      const dialog = page.getByRole("dialog", { name: "Map setup" });
      await expect(dialog).toBeVisible();
      await expect(dialog.getByRole("heading", { name: "What would you like to see?" })).toBeVisible();
      await expect(dialog).toHaveAttribute("aria-modal", "true");
    });

    test.describe("with location available", () => {
      test.use({ geolocation: { latitude: 51.665, longitude: 0.045, accuracy: 10 }, permissions: ["geolocation"] });
      test("accepting location on a first visit shows no Choose what you see banner, and Nearby with its rail is usable", async ({ page }) => {
        await page.goto("/nearby");
        await page.locator("#consentBannerAccept").click();
        await expect.poll(() => page.evaluate(() => state.userLocation && !state.userLocation.isDefault)).toBe(true);
        await expect(page.locator("#consentBannerAccept")).toBeHidden();
        await expect(page.locator("#consentBanner")).toBeHidden();
        await expect(page.getByText("Choose what you see")).toHaveCount(0);
        await expect(page.locator("#onboardingOverlay")).toBeHidden();
        const rail = page.locator("#inspectorBody .filter-rail");
        await expect(rail).toBeVisible();
        // A first visit starts with the rail folded to its bar; tapping the bar opens the icons.
        await rail.locator(".rail-fold").click();
        const icon = rail.locator(".rail-ico").first();
        await expect(icon).toBeVisible();
        // Unfolding opens the first group's chip row with the strip.
        await expect(icon).toHaveAttribute("aria-expanded", "true");
        // The one-time nudge counts as met, so a reload does not bring any card back.
        expect(await page.evaluate(() => localStorage.getItem("forest-finds-onboarding-v1"))).toBe("declined");
      });

      test("accepting the first-visit card while Search is open leaves Search on screen", async ({ page }) => {
        await page.goto("/nearby");
        await expect(page.locator("#consentBanner")).toBeVisible();
        await page.locator("#searchToggle").click();
        await expect(page.locator("#mapSearchInput")).toBeVisible();
        await page.locator("#consentBannerAccept").click();
        // Wait for the settled post-accept state (the ask answered, the location fix in, the card's
        // accept button gone) so the negative checks below cannot pass before the hint would be drawn.
        await expect.poll(() => page.evaluate(() => state.userLocation && !state.userLocation.isDefault)).toBe(true);
        await expect(page.locator("#consentBannerAccept")).toBeHidden();
        await expect(page.locator("#consentBanner")).toBeHidden();
        await expect(page.locator("#mapSearchInput")).toBeVisible();
      });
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
      // The harness refuses the system dialog, so the location answer is recorded as refused;
      // cookies still follow the same tap.
      expect(await page.evaluate(() => localStorage.getItem("ff-location-v1"))).toBe("declined");
      expect(await page.evaluate(() => localStorage.getItem("ff-track-v1"))).toBe("1");
    });

    test("the first-run actions remain available without blocking the map", async ({ page }) => {
      await page.goto("/nearby");
      await expect(page.locator("#consentBanner")).toContainText("Allow location & cookies");
      await page.locator("#consentBannerAccept").click();
      await expect(page.locator("#consentBannerAccept")).toBeHidden();
      await expect(page.locator("#consentBannerTitle")).not.toHaveText("Choose what you see");
    });

    test("Map setup keeps its whole question on screen", async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto("/nearby");
      await page.locator("#consentBannerDecline").click();
      await openMapSetup(page);
      const dialog = page.getByRole("dialog", { name: "Map setup" });
      const title = dialog.getByRole("heading", { name: "What would you like to see?" });
      await expect(title).toBeVisible();
      // The question wraps rather than clipping, and stops short of the close button.
      const fit = await title.evaluate((el) => {
        const box = el.getBoundingClientRect();
        const card = el.closest(".onboarding-content").getBoundingClientRect();
        const close = document.querySelector(".onboarding-close").getBoundingClientRect();
        return { insideContent: box.left >= card.left && box.right <= card.right, clearOfClose: box.right <= close.left || box.top >= close.bottom, noOverflow: el.scrollWidth <= el.clientWidth + 1 };
      });
      expect(fit).toEqual({ insideContent: true, clearOfClose: true, noOverflow: true });
    });

    test("Map setup lists place categories only, with no Walks chip", async ({ page }) => {
      await page.goto("/nearby");
      await page.locator("#consentBannerDecline").click();
      await openMapSetup(page);
      const dialog = page.getByRole("dialog", { name: "Map setup" });
      await expandAllCategoryGroups(page);
      await expect(dialog.locator('.rail-chip[data-key="trees"]')).toBeVisible();
      await expect(dialog.locator('.rail-chip[data-key="walks"]')).toHaveCount(0);
      await expect(dialog.getByText(/^Walks\b/)).toHaveCount(0);
    });

    test("the Location is off notice steps aside while Map setup is open", async ({ page }) => {
      await page.goto("/nearby");
      await page.locator("#consentBannerDecline").click();
      await expect(page.locator("#consentBanner")).toContainText("Location is off");
      await openMapSetup(page);
      const dialog = page.getByRole("dialog", { name: "Map setup" });
      await expect(dialog).toBeVisible();
      await expect(page.locator("#consentBanner")).toBeHidden();
      await dialog.getByRole("button", { name: "Close map setup" }).click();
      await expect(page.locator("#onboardingOverlay")).toBeHidden();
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

    test("category landing pages do not show a Choose what you see banner", async ({ page }) => {
      await gotoAndWaitForMap(page, "/nearby/food");
      await expect(page.locator("#consentBanner")).not.toContainText("Choose what you see");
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
        undefined, { timeout: 30_000 }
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
        undefined, { timeout: 30_000 }
      );
      await expect(page.locator("#consentBanner")).toBeHidden();
      await expect(page.locator("#consentBannerTitle")).not.toHaveText("Choose what you see");
    });
  });
});

test.describe("Onboarding on a touch laptop-sized screen", () => {
  test.use({ storageState: { cookies: [], origins: [] }, viewport: { width: 1280, height: 720 }, hasTouch: true, isMobile: true });

  test("opening Map setup and toggling a category does not scroll the app shell", async ({ page }) => {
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
    const dialog = page.getByRole("dialog", { name: "Map setup" });
    await expect(dialog).toBeVisible();
    await expandCategoryGroup(page, "Stories");
    await dialog.locator('.rail-chip[data-key="legends"]').click();
    await expect(dialog.locator('.rail-chip[data-key="legends"]')).toBeVisible();
    // Nothing outside the dialog's own scroller (the page, body, app shell, map stage, sheet) has moved.
    const scrolled = await page.evaluate(() => [...document.querySelectorAll("html, body, body *")]
      .filter((el) => !el.closest("#onboardingOverlay") && (el.scrollTop > 0 || el.scrollLeft > 0))
      .map((el) => el.id || el.className || el.tagName));
    expect(scrolled).toEqual([]);
  });
});
