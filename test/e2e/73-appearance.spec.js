// @ts-check
// Appearance (Auto / Light / Dark): the choice in Settings, that it is applied before the first paint, that it
// persists, and that Auto follows the phone live. The dark snapshots at the end cover each screen state that
// reads differently in dark; the map canvas follows the theme too (see "Map canvas appearance").
const { test, expect } = require("@playwright/test");
const { setup, skipOnboarding, mockCowApi, denyGeolocationUnlessGranted, FIXTURE_TREE, settleMapIconsAndDraw, waitForUiToSettle } = require("./helpers");

const theme = (page) => page.evaluate(() => document.documentElement.dataset.theme);
const panelBackground = (page) => page.evaluate(() => getComputedStyle(document.getElementById("inspector")).backgroundColor);
const isDark = (rgb) => {
  const [r, g, b] = (rgb.match(/\d+(\.\d+)?/g) || []).slice(0, 3).map(Number);
  return (r + g + b) / 3 < 100;
};

async function openSettings(page) {
  await page.route("**/api/features**", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ community: true }) }));
  await page.route("**/api/auth/me", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ signedIn: false }) }));
  await setup(page);
  await page.click("#settingsToggle");
  await expect(page.locator("#settingsWalkMins")).toBeVisible();
}

test.describe("Appearance setting", () => {
  test("Settings offers Auto, Light and Dark, with Auto chosen on a first visit", async ({ page }) => {
    await openSettings(page);
    const group = page.getByRole("group", { name: "Colour theme" });
    await expect(group.getByRole("radio")).toHaveCount(3);
    await expect(group.getByRole("radio", { name: "Auto" })).toBeChecked();
    await expect(page.locator("#settingsAppearanceHelp")).toContainText("follows your phone");
  });

  test("each choice is a 44px touch target", async ({ page }) => {
    await openSettings(page);
    for (const label of await page.locator(".settings-segment").all()) {
      const box = await label.boundingBox();
      expect(box && box.height).toBeGreaterThanOrEqual(44);
      expect(box && box.width).toBeGreaterThanOrEqual(44);
    }
  });

  test("choosing Dark turns the app dark at once, and Light turns it back", async ({ page }) => {
    await openSettings(page);
    expect(isDark(await panelBackground(page))).toBe(false);
    await page.getByRole("radio", { name: "Dark" }).check({ force: true });
    await expect.poll(() => theme(page)).toBe("dark");
    expect(isDark(await panelBackground(page))).toBe(true);
    await expect(page.locator('meta[name="theme-color"]')).not.toHaveAttribute("content", "#24382f");
    await page.getByRole("radio", { name: "Light" }).check({ force: true });
    await expect.poll(() => theme(page)).toBe("light");
    expect(isDark(await panelBackground(page))).toBe(false);
    await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute("content", "#24382f");
  });

  test("the choice can be made from the keyboard", async ({ page }) => {
    await openSettings(page);
    await page.getByRole("radio", { name: "Auto" }).focus();
    await page.keyboard.press("ArrowRight"); // Auto -> Light
    await expect.poll(() => theme(page)).toBe("light");
    await page.keyboard.press("ArrowRight"); // Light -> Dark
    await expect.poll(() => theme(page)).toBe("dark");
    await expect(page.getByRole("radio", { name: "Dark" })).toBeChecked();
  });

  test("Dark is still chosen after a reload, and Settings shows it", async ({ page }) => {
    await openSettings(page);
    await page.getByRole("radio", { name: "Dark" }).check({ force: true });
    await expect.poll(() => theme(page)).toBe("dark");
    await page.reload();
    await expect(page.locator("#settingsWalkMins")).toBeVisible();
    expect(await theme(page)).toBe("dark");
    await expect(page.getByRole("radio", { name: "Dark" })).toBeChecked();
  });

  test("a saved Dark choice is on the page before it first paints", async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem("ff-theme", "dark");
      // DOMContentLoaded is the last moment before the app's own scripts run; the theme must already be there.
      document.addEventListener("DOMContentLoaded", () => { window.__themeAtDomReady = document.documentElement.dataset.theme; });
    });
    await setup(page);
    expect(await page.evaluate(() => window.__themeAtDomReady)).toBe("dark");
  });

  test("Auto follows the phone's setting as it changes", async ({ page }) => {
    await page.emulateMedia({ colorScheme: "light" });
    await setup(page);
    expect(await theme(page)).toBe("light");
    await page.emulateMedia({ colorScheme: "dark" });
    await expect.poll(() => theme(page)).toBe("dark");
    expect(isDark(await panelBackground(page))).toBe(true);
    await page.emulateMedia({ colorScheme: "light" });
    await expect.poll(() => theme(page)).toBe("light");
  });

  test("Auto starts dark on a dark phone", async ({ page }) => {
    await page.emulateMedia({ colorScheme: "dark" });
    await setup(page);
    expect(await theme(page)).toBe("dark");
  });

  test("Light overrides a dark phone, and Dark overrides a light one", async ({ page }) => {
    await page.emulateMedia({ colorScheme: "dark" });
    await openSettings(page);
    await page.getByRole("radio", { name: "Light" }).check({ force: true });
    await expect.poll(() => theme(page)).toBe("light");
    await page.emulateMedia({ colorScheme: "light" });
    await page.emulateMedia({ colorScheme: "dark" });
    expect(await theme(page)).toBe("light");
    await page.getByRole("radio", { name: "Dark" }).check({ force: true });
    await page.emulateMedia({ colorScheme: "light" });
    expect(await theme(page)).toBe("dark");
  });
});

// The map canvas follows the theme at runtime: the ground is sampled from the canvas itself (what a person sees),
// so this fails if the renderer does not repaint, or keeps painting the light palette, after the switch.
test.describe("Map canvas appearance", () => {
  const groundPixel = (page) => page.evaluate(() => {
    const canvas = document.getElementById("mapCanvas");
    const x = Math.floor(canvas.width * 0.02), y = Math.floor(canvas.height * 0.02);
    const [r, g, b, a] = canvas.getContext("2d").getImageData(x, y, 1, 1).data;
    return { r, g, b, a, luma: (r * 0.2126 + g * 0.7152 + b * 0.0722) };
  });

  test("switching to Dark repaints the map ground dark, and back to Light restores it exactly", async ({ page }) => {
    await page.route("**/api/community/overlay", (route) => route.abort("failed"));
    await skipOnboarding(page);
    await mockCowApi(page);
    await setup(page);
    await settleMapIconsAndDraw(page);
    const light = await groundPixel(page);
    expect(light.luma, "light ground is pale").toBeGreaterThan(170);

    await page.evaluate(() => window.ForestFindsTheme.set("dark"));
    await expect.poll(async () => (await groundPixel(page)).luma).toBeLessThan(70);
    const dark = await groundPixel(page);
    expect(dark.luma, "dark ground stays calm, not black").toBeGreaterThan(8);

    await page.evaluate(() => window.ForestFindsTheme.set("light"));
    await expect.poll(async () => (await groundPixel(page)).luma).toBeGreaterThan(170);
    expect(await groundPixel(page)).toEqual(light);
  });

  test("a dark phone gets a dark map on first paint, with no switch needed", async ({ page }) => {
    await page.emulateMedia({ colorScheme: "dark" });
    await page.route("**/api/community/overlay", (route) => route.abort("failed"));
    await skipOnboarding(page);
    await mockCowApi(page);
    await setup(page);
    await settleMapIconsAndDraw(page);
    expect((await groundPixel(page)).luma).toBeLessThan(70);
  });
});

// Dark variants of the screens a person lands on. The dark choice is stored before the page loads, as it would be
// on a return visit, so each capture is the app as it opens.
test.describe("Dark appearance snapshots", () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("ff-theme", "dark"));
  });

  async function settle(page) {
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    expect(await theme(page), "the dark theme is applied").toBe("dark");
  }

  test("snapshot: dark, map ready state", async ({ page }) => {
    await page.route("**/api/community/overlay", (route) => route.abort("failed"));
    await skipOnboarding(page);
    await mockCowApi(page);
    await setup(page);
    await settle(page);
    await expect(page).toHaveScreenshot("dark-map-ready.png", { fullPage: false });
  });

  test("snapshot: dark, place inspector", async ({ page }) => {
    await page.route("**/api/community/overlay", (route) => route.abort("failed"));
    await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
    await expect(page.locator("#inspectorTitle")).toContainText(FIXTURE_TREE.commonName);
    await settle(page);
    await expect(page).toHaveScreenshot("dark-tree-detail.png", { fullPage: false });
  });

  test("snapshot: dark, Settings with the Appearance row", async ({ page }) => {
    await openSettings(page);
    await expect(page.getByRole("radio", { name: "Dark" })).toBeChecked();
    await expect(page.locator("#testerIdDisplay")).not.toHaveText("…");
    await settle(page);
    await expect(page).toHaveScreenshot("dark-settings.png", {
      fullPage: false,
      mask: [page.locator("#testerIdDisplay"), page.locator("#appVersionDisplay")],
    });
  });

  test("snapshot: dark, Settings Appearance row scrolled into view", async ({ page }) => {
    await openSettings(page);
    await page.locator(".settings-appearance").scrollIntoViewIfNeeded();
    await expect(page.getByRole("radio", { name: "Dark" })).toBeChecked();
    await settle(page);
    await expect(page.locator(".settings-appearance")).toHaveScreenshot("dark-settings-appearance-row.png");
  });

  test("snapshot: dark, Filters (map setup)", async ({ page }) => {
    await setup(page);
    await page.locator("#filterToggle").click();
    await expect(page.getByRole("dialog", { name: "Set up Epping Forest Finds" })).toBeVisible();
    await waitForUiToSettle(page);
    expect(await theme(page)).toBe("dark");
    await expect(page).toHaveScreenshot("dark-map-setup.png", { fullPage: false });
  });

  test("snapshot: dark, Search before typing", async ({ page }) => {
    await setup(page, "/nearby/search");
    await expect(page.locator("#mapSearchInput")).toBeVisible();
    await expect(page.locator("#mapSearchResults")).toContainText("Search for a tree tag");
    await settle(page);
    await expect(page).toHaveScreenshot("dark-search.png", { fullPage: false });
  });

  test("snapshot: dark, onboarding on a first visit", async ({ page }) => {
    // No skipOnboarding(): the first-visit state, as in 38-screen-snapshots.spec.js.
    await page.addInitScript(() => {
      localStorage.removeItem("ff-track-v1");
      localStorage.removeItem("ff-cookie-consent");
      const originalQuery = navigator.permissions?.query?.bind(navigator.permissions);
      if (originalQuery) {
        navigator.permissions.query = (descriptor) => descriptor && descriptor.name === "geolocation"
          ? Promise.resolve({ state: "prompt", onchange: null })
          : originalQuery(descriptor);
      }
    });
    await mockCowApi(page);
    await denyGeolocationUnlessGranted(page);
    await page.goto("/nearby");
    await expect(page.locator("#consentBanner")).toContainText("Allow location & cookies");
    for (const step of ["trees", "places", "paths", "roads", "environment", "forest"]) {
      await expect(page.locator(`[data-load-step="${step}"]`)).toHaveClass(/\b(done|error)\b/);
    }
    await waitForUiToSettle(page);
    expect(await theme(page)).toBe("dark");
    await expect(page).toHaveScreenshot("dark-onboarding.png", { fullPage: false });
  });
});

test.describe("Dark appearance snapshot, Nearby with a location", () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("ff-theme", "dark"));
  });
  test.use({ geolocation: { latitude: 51.665, longitude: 0.045, accuracy: 10 }, permissions: ["geolocation"] });

  test("snapshot: dark, Nearby list", async ({ page }) => {
    await page.route("**/api/community/overlay", (route) => route.abort("failed"));
    await setup(page, "/nearby");
    await page.waitForFunction(() => state.userLocation && !state.userLocation.isDefault && state.trees.length > 0);
    await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    expect(await theme(page), "the dark theme is applied").toBe("dark");
    await expect(page).toHaveScreenshot("dark-nearby.png", { fullPage: false });
  });
});
