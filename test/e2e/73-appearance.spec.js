// @ts-check
// Appearance (Auto / Light / Dark): the choice in Settings, that it is applied before the first paint, that it
// persists, and that Auto follows the phone live. The dark snapshots at the end cover each screen state that
// reads differently in dark; the map canvas follows the theme too (see "Map canvas appearance").
const { test, expect } = require("@playwright/test");
const { setup, openMapSetup, skipOnboarding, mockCowApi, denyGeolocationUnlessGranted, FIXTURE_TREE, settleMapIconsAndDraw, waitForUiToSettle } = require("./helpers");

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
    await expect.poll(async () => isDark(await panelBackground(page))).toBe(true);
    await expect(page.locator('meta[name="theme-color"]')).not.toHaveAttribute("content", "#24382f");
    await page.getByRole("radio", { name: "Light" }).check({ force: true });
    await expect.poll(() => theme(page)).toBe("light");
    await expect.poll(async () => isDark(await panelBackground(page))).toBe(false);
    await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute("content", "#24382f");
  });

  test("in dark, the keyboard focus ring on the chosen segment stands out from its fill", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("ff-theme", "dark"));
    await openSettings(page);
    await expect(page.getByRole("radio", { name: "Dark" })).toBeChecked();
    await page.getByRole("radio", { name: "Dark" }).focus();
    await page.keyboard.press("Shift"); // keyboard modality, so :focus-visible applies
    const look = () => page.evaluate(() => {
      const span = document.querySelector('.settings-segment input:checked + span');
      const style = getComputedStyle(span);
      return { outline: style.outlineColor, width: parseFloat(style.outlineWidth), style: style.outlineStyle, fill: style.backgroundColor };
    });
    await expect.poll(async () => (await look()).style).toBe("solid");
    const { outline, width, fill } = await look();
    const luminance = (rgb) => {
      const [r, g, b] = (rgb.match(/\d+(\.\d+)?/g) || []).slice(0, 3).map((v) => {
        const c = Number(v) / 255;
        return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const [hi, lo] = [luminance(outline), luminance(fill)].sort((a, b) => b - a);
    expect(width).toBeGreaterThanOrEqual(2);
    expect((hi + 0.05) / (lo + 0.05), `focus ring ${outline} on ${fill}`).toBeGreaterThanOrEqual(3);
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
      // The theme must already be on <html> when the page body starts to exist, and at the first animation frame
      // (the earliest a paint can happen). A script that ran after the body (deferred, or at its end) would be late
      // for both, and a dark phone would flash light first.
      window.__themeAtFirstContent = null;
      window.__themeAtFirstFrame = null;
      const sample = () => document.documentElement.dataset.theme || "none";
      new MutationObserver((records, observer) => {
        if (document.body) { window.__themeAtFirstContent = sample(); observer.disconnect(); }
      }).observe(document, { childList: true, subtree: true });
      requestAnimationFrame(() => { window.__themeAtFirstFrame = sample(); });
    });
    await setup(page);
    expect(await page.evaluate(() => window.__themeAtFirstContent)).toBe("dark");
    expect(await page.evaluate(() => window.__themeAtFirstFrame)).toBe("dark");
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
    // The corner sits under the walking-radius wash, so the floor only has to tell a drawn dark ground from pure black.
    expect(dark.luma, "dark ground is drawn, not an empty black canvas").toBeGreaterThan(2);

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

// The pin every marker sits in: white in light, midnight navy with a thin pale rim in dark. Painted on an offscreen
// canvas and read back as pixels, so this is what a person sees, and it follows the theme at runtime.
test.describe("Map pin head appearance", () => {
  const paintPins = (page) => page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 300;
    const ctx = canvas.getContext("2d");
    drawMapPinShape(ctx, 100, 200, 100);
    const px = (x, y) => Array.from(ctx.getImageData(x, y, 1, 1).data);
    // Head centre is (100, 200 - R - R*0.3) with R = 32; its left edge is 38.4px out. Sample inside the rim.
    const head = px(100, 158), rim = px(62, 158);
    const fills = [];
    const rec = document.createElement("canvas").getContext("2d");
    rec.fill = () => fills.push(rec.fillStyle);
    rec.stroke = () => {};
    rec.fillText = () => {};
    drawClusterMarker(rec, 100, 100, 12, [iconPath("tree")], 1);
    const probe = document.createElement("canvas").getContext("2d");
    const normal = (c) => { probe.fillStyle = c; return probe.fillStyle; };
    return { head, rim, clusterFace: fills[0], navy: normal("#2b3a55"), white: normal("white") };
  });

  test("dark draws the pin head midnight navy with a thin pale rim, and light restores white", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await setup(page);
    await settleMapIconsAndDraw(page);

    const light = await paintPins(page);
    expect(light.head.slice(0, 3)).toEqual([255, 255, 255]);
    expect(light.clusterFace).toBe(light.white);

    await page.evaluate(() => window.ForestFindsTheme.set("dark"));
    const dark = await paintPins(page);
    expect(dark.head.slice(0, 3), "the head is midnight navy").toEqual([43, 58, 85]);
    expect(dark.rim[0], "the rim is paler than the head").toBeGreaterThan(dark.head[0] + 15);
    expect(dark.clusterFace, "a group marker's face is navy too").toBe(dark.navy);

    await page.evaluate(() => window.ForestFindsTheme.set("light"));
    const back = await paintPins(page);
    expect(back.head.slice(0, 3)).toEqual([255, 255, 255]);
    expect(back.clusterFace).toBe(back.white);
  });

  test("in dark the generic-place dot stays legible on the navy head", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await setup(page);
    await page.evaluate(() => window.ForestFindsTheme.set("dark"));
    const ratio = await page.evaluate(() => {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 300;
      const ctx = canvas.getContext("2d");
      drawEmojiMapPin(ctx, "\u{1F4CD}", 100, 200, 100);
      const [r, g, b] = ctx.getImageData(100, 158, 1, 1).data;
      const lin = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
      const L = 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
      const N = 0.2126 * lin(43) + 0.7152 * lin(58) + 0.0722 * lin(85);
      return (Math.max(L, N) + 0.05) / (Math.min(L, N) + 0.05);
    });
    expect(ratio).toBeGreaterThanOrEqual(3);
  });
});

// The installed app restarting with no network: theme.js is part of the cached shell, so a saved Dark choice must still apply.
test.describe("Appearance offline", () => {
  test.use({ serviceWorkers: "allow" });

  test("a warmed app restarts offline in the saved Dark choice, with no theme error", async ({ page, context }) => {
    const themeErrors = [];
    page.on("console", (message) => { if (message.type() === "error" && /ForestFindsTheme/.test(message.text())) themeErrors.push(message.text()); });
    page.on("pageerror", (error) => { if (/ForestFindsTheme/.test(error.message)) themeErrors.push(error.message); });
    await page.addInitScript(() => {
      localStorage.setItem("forest-finds-onboarding-v1", "done");
      localStorage.setItem("ff-cookie-consent", "granted");
    });
    await page.goto("/nearby");
    await page.waitForFunction(() => state.dataLoaded === true && state.trees.length > 0, null, { timeout: 60_000 });
    await page.waitForFunction(() => navigator.serviceWorker?.controller, null, { timeout: 30_000 });
    await page.evaluate(() => window.ForestFindsTheme.set("dark"));
    await expect.poll(() => theme(page)).toBe("dark");
    // One online restart so the shell and data are in the caches before the network goes.
    await page.reload();
    await page.waitForFunction(() => state.dataLoaded === true && state.trees.length > 0, null, { timeout: 60_000 });

    await context.setOffline(true);
    await page.reload();
    await page.waitForFunction(() => state.dataLoaded === true, null, { timeout: 30_000 });
    await page.waitForFunction(() => document.getElementById("loadingOverlay")?.hidden === true, null, { timeout: 30_000 });
    expect(await theme(page)).toBe("dark");
    await expect.poll(async () => isDark(await panelBackground(page))).toBe(true);
    expect(themeErrors).toEqual([]);
  });
});

// Midnight navy (#2b3a55) pin heads painted on the map canvases: the pixels of the head the artwork leaves uncovered, so a
// scene that claims to show pins can prove at least one is drawn. The floor is far below the measured counts.
const NAVY_HEAD_PIXEL_FLOOR = 300;
async function navyPinHeadPixels(page) {
  return page.evaluate(() => {
    // The pins are on the map canvas; the selected one is on the overlay canvas above it.
    let n = 0;
    for (const id of ["mapCanvas", "overlayCanvas"]) {
      const canvas = document.getElementById(id);
      if (!canvas.width || !canvas.height) continue;
      const data = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data;
      for (let i = 0; i < data.length; i += 4) if (data[i] === 43 && data[i + 1] === 58 && data[i + 2] === 85) n += 1;
    }
    return n;
  });
}
async function expectNavyPinHeads(page, message) {
  const count = await navyPinHeadPixels(page);
  test.info().annotations.push({ type: "navy-pixels", description: `${test.info().title}: ${count}` });
  expect(count, message).toBeGreaterThan(NAVY_HEAD_PIXEL_FLOOR);
}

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
    // This is the zoomed-out overview with no location: no pins are drawn (measured: 0 navy head pixels on mobile and desktop).
    // Dark pins are covered by "dark, Nearby list" and "dark, place inspector" here, and by the dark scenes in
    // 38-screen-snapshots, 65-high-value-trees and 35-community-snapshots.
    await expect(page).toHaveScreenshot("dark-map-ready.png", { fullPage: false });
  });

  test("snapshot: dark, place inspector", async ({ page }) => {
    await page.route("**/api/community/overlay", (route) => route.abort("failed"));
    await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
    await expect(page.locator("#inspectorTitle")).toContainText(FIXTURE_TREE.commonName);
    await settle(page);
    await expectNavyPinHeads(page, "the selected tree's pin is drawn on the dark map");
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
    await openMapSetup(page);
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
    await expectNavyPinHeads(page, "pins with navy heads are on the dark map");
    await expect(page).toHaveScreenshot("dark-nearby.png", { fullPage: false });
  });
});

// States whose dark look is carried by dark-only rules in css/inspector.css (points chips, week dots, badge medals,
// the report form's notes, the update button), so each gets its own capture.
test.describe("Dark appearance snapshots, Community, Feedback and Settings update", () => {
  const json = (body, status = 200) => ({ status, contentType: "application/json", body: JSON.stringify(body) });
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("ff-theme", "dark"));
    await page.route("**/api/features**", (route) => route.fulfill(json({ community: true })));
  });

  async function settle(page) {
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    expect(await theme(page), "the dark theme is applied").toBe("dark");
  }

  test("snapshot: dark, Community", async ({ page }) => {
    // Signed out, with two finds on this phone: one the server confirmed (a gold points chip) and one too far to count
    // (a zero chip, which has its own dark rule). Seeded as in 35-community-snapshots.spec.js.
    const now = new Date("2026-06-15T10:00:00Z");
    await page.clock.setFixedTime(now);
    await page.addInitScript(({ at, key }) => {
      if (localStorage.getItem("seeded-dark-community")) return;
      localStorage.setItem("seeded-dark-community", "1");
      localStorage.setItem("ff-community-local-v1", JSON.stringify({
        [`tree:${key}`]: { id: "dark-points-tree", kind: "tree", status: "VERIFIED", ts: at - 60_000 },
        "tree:900001": { id: "dark-points-far", kind: "tree", status: "VERIFIED", far: true, ts: at - 120_000 },
      }));
    }, { at: now.getTime(), key: FIXTURE_TREE.recordNumber });
    await page.route("**/api/community/overlay", (route) => route.fulfill(json({ generatedAt: 1, entries: {} })));
    await page.route("**/api/auth/me", (route) => route.fulfill(json({ signedIn: false })));
    await page.route(/\/api\/community\/overlay\?me=/, (route) => {
      const url = new URL(route.request().url());
      return route.fulfill(url.searchParams.get("list")
        ? json({ generatedAt: 1, reports: [{ id: "dark-points-tree", kind: "tree", target: `tree:${FIXTURE_TREE.recordNumber}`, status: "VERIFIED", ts: 1, outcome: "confirmed" }] })
        : json({ points: 1, reports: 1, verified: 1, confirmed: 1, validated: 0, fixed: 0, generatedAt: 1 }));
    });
    await setup(page, "/community");
    await expect(page.locator(".community-log-item")).toHaveCount(2);
    await expect(page.locator(".community-log-item .community-points-chip.is-zero")).toHaveCount(1);
    await expect(page.locator(".community-log-item .community-points-chip:not(.is-zero)")).toHaveCount(1);
    await page.getByRole("heading", { name: /Your Finds/ }).scrollIntoViewIfNeeded();
    await settle(page);
    await expect(page).toHaveScreenshot("dark-community.png", { fullPage: false });
  });

  test("snapshot: dark, Feedback form", async ({ page }) => {
    await setup(page, "/feedback");
    await expect(page.locator("#reportForm")).toBeVisible();
    await page.fill("#reportDetails", "The bench by the pond is missing");
    await page.route("**/.netlify/functions/report-missing-data", (route) => route.fulfill(json({ ok: true })));
    await page.click("#reportSubmit");
    await expect(page.locator("#reportStatus")).toContainText("submitted successfully");
    await settle(page);
    await expect(page).toHaveScreenshot("dark-feedback.png", { fullPage: false });
  });

  test("snapshot: dark, Settings update ready", async ({ page }) => {
    await page.route("**/api/auth/me", (route) => route.fulfill(json({ signedIn: false })));
    await setup(page);
    await page.click("#settingsToggle");
    await expect(page.locator("#settingsWalkMins")).toBeVisible();
    // As in 05-settings.spec.js: a second controllerchange is a newer release taking over, so Restart is on offer.
    await page.evaluate(() => {
      navigator.serviceWorker.dispatchEvent(new Event("controllerchange"));
      navigator.serviceWorker.dispatchEvent(new Event("controllerchange"));
    });
    await expect(page.locator("#appUpdateButton")).toHaveText("Restart now");
    await page.locator("#appUpdateStatus").scrollIntoViewIfNeeded();
    await expect(page.locator("#testerIdDisplay")).not.toHaveText("…");
    await settle(page);
    await expect(page).toHaveScreenshot("dark-settings-update-ready.png", {
      fullPage: false,
      mask: [page.locator("#testerIdDisplay"), page.locator("#appVersionDisplay")],
    });
  });
});
