/**
 * The in-app town context: /towns/<slug>/walks/ (the town sheet with the Walks chip), the walk cards and their progress
 * ring, the "Part of <Town>" and "On the <walk>" rows on a place, and the town picker.
 * spec/spec-data-rendering.md "Town sheet and Walks", spec/spec-marketing.md section 6.8.
 */

const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle, settleMapIconsAndDraw } = require("./helpers");

const FIXED_NOW = new Date("2026-06-01T12:00:00Z");
const SHEET_TITLE = "#inspectorTitle";

async function open(page, urlPath, { progress = null } = {}) {
  await skipOnboarding(page);
  await mockCowApi(page);
  if (progress) {
    await page.addInitScript((value) => localStorage.setItem("ff-walk-progress-v1", JSON.stringify(value)), progress);
  }
  await gotoAndWaitForMap(page, urlPath);
  await page.waitForFunction(() => loadedTowns() && loadedWalks());
  await waitForUiToSettle(page);
}

async function openCarpenters(page) {
  await page.evaluate(() => focusOverviewItem("landmark", placeHashKey(state.landmarks.find((candidate) => placeTitle(candidate) === "Carpenters Arms"))));
}

test.describe("town sheet and walks", () => {
  test("/towns/loughton/walks/ shows the town sheet with the Walks chip on and the walk cards", async ({ page }) => {
    await open(page, "/towns/loughton/walks/");
    await expect(page.locator(SHEET_TITLE)).toHaveText("Loughton");
    await expect(page.locator("#inspectorBody .nearby-walks h3")).toHaveText("Walks starting here");
    await expect(page.locator('#inspectorBody .rail-ico[data-rail-key="events"]')).toHaveClass(/is-on/);
    const titles = await page.locator("#inspectorBody .walk-card-title").allTextContents();
    expect(titles).toContain("Loughton pub crawl");
    expect(titles).not.toContain("Epping pub crawl");
    await expect(page.locator("#inspectorBody .walk-card-meta").first()).toHaveText(/^\d+ stops · [\d.]+ km · about (\d+ min|\d+ hr)/);
    await expect(page.locator("#inspectorBody .walk-progress-none").first()).toHaveText("Not started");
    await expect(page.getByRole("link", { name: "Town page" })).toHaveAttribute("href", "/towns/loughton/");
    await expect(page).toHaveURL(/\/towns\/loughton\/walks\/$/);
  });

  test.describe("with a location", () => {
    test.use({ geolocation: { latitude: 51.6415, longitude: 0.0780, accuracy: 10 }, permissions: ["geolocation"] });

  test("the town sheet opens at about half the screen, with the header, rail and first walk card in view, and grows when a filter is tapped", async ({ page }) => {
    for (const size of [{ width: 390, height: 844 }, { width: 360, height: 640 }]) {
      await page.setViewportSize(size);
      await open(page, "/towns/loughton/walks/");
      // The first-run location card makes the sheet shorter by design (34%); this is the sheet once it is out of the way.
      await page.evaluate(() => { const card = document.getElementById("consentBanner"); if (card) card.hidden = true; });
      const sheet = page.locator("#inspector");
      await expect(sheet).toBeVisible();
      if (size.width > 760) continue;
      const fraction = async () => (await sheet.evaluate((el) => el.getBoundingClientRect().height)) / size.height;
      await expect.poll(fraction, `${size.width}x${size.height}: about half the screen`).toBeGreaterThan(0.4);
      expect(await fraction()).toBeLessThan(0.6);
      const within = async (locator) => {
        const box = await locator.boundingBox();
        const frame = await sheet.boundingBox();
        expect(box, "visible").not.toBeNull();
        expect(box.y).toBeGreaterThanOrEqual(frame.y - 0.5);
        expect(box.y + Math.min(box.height, 24), "at least the top of it is inside the sheet").toBeLessThanOrEqual(frame.y + frame.height + 0.5);
      };
      await within(page.locator(SHEET_TITLE));
      await within(page.locator("#inspectorBody .filter-rail"));
      await within(page.locator("#inspectorBody .walk-card").first());
      const before = await sheet.evaluate((el) => el.getBoundingClientRect().height);
      await page.locator('#inspectorBody .rail-ico[data-rail-key="food"]').click();
      await expect.poll(() => sheet.evaluate((el) => el.getBoundingClientRect().height), "tapping a filter grows the sheet").toBeGreaterThan(before + 20);
    }
  });
  });

  test("the generated /towns/loughton/walks/ page hands off to the live list: the same walks, now with progress", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await page.addInitScript(() => localStorage.setItem("ff-walk-progress-v1", JSON.stringify({ "loughton-pub-crawl": { reached: [0], startedAt: 1, completedAt: null } })));
    const response = await page.goto("/towns/loughton/walks/");
    const served = await response.text();
    expect(served).toContain("Loughton pub crawl");
    await page.waitForFunction(() => typeof loadedWalks === "function" && loadedWalks() && loadedTowns());
    await waitForUiToSettle(page);
    await expect(page.locator(SHEET_TITLE)).toHaveText("Loughton");
    await expect(page.locator("#inspectorBody .walk-card-title", { hasText: "Loughton pub crawl" })).toBeVisible();
    await expect(page.locator("#inspectorBody .walk-progress-ring").first()).toBeVisible();
  });

  test("an unknown town's address, and the old ?town= query, are ordinary Nearby", async ({ page }) => {
    for (const address of ["/towns/atlantis/walks/", "/nearby?town=loughton"]) {
      await skipOnboarding(page);
      await mockCowApi(page);
      await gotoAndWaitForMap(page, address);
      await page.waitForFunction(() => loadedTowns());
      await waitForUiToSettle(page);
      await expect(page.locator(SHEET_TITLE)).toHaveText("Nearby");
      await expect(page.locator("#inspectorBody .nearby-walks")).toHaveCount(0);
    }
  });

  test("a walk card's progress ring reads the stored progress", async ({ page }) => {
    await open(page, "/towns/loughton/walks/", { progress: { "loughton-pub-crawl": { reached: [0], startedAt: 1, completedAt: null } } });
    const card = page.locator('#inspectorBody .walk-card[data-walk-id="loughton-pub-crawl"]');
    await expect(card.locator(".walk-progress-text")).toHaveText("1/5");
    await expect(card.locator(".walk-progress-ring")).toHaveAttribute("aria-label", "1 of 5 stops reached");
  });

  test("a town with no walks says so and offers the town page and the picker", async ({ page }) => {
    await open(page, "/towns/theydon-bois/walks/");
    await expect(page.locator("#inspectorBody .nearby-walks .empty")).toHaveText("No walks start in Theydon Bois yet.");
    await expect(page.getByRole("link", { name: "Theydon Bois town page" })).toHaveAttribute("href", "/towns/theydon-bois/");
    await expect(page.getByRole("button", { name: "Choose another town" })).toBeVisible();
  });

  test("a place inside a town links to the town page, and a walk stop links to its walk", async ({ page }) => {
    await open(page, "/towns/loughton/walks/");
    await openCarpenters(page);
    await expect(page.locator(".place-part-of")).toContainText("Part of");
    await expect(page.locator(".place-part-of")).toContainText("Loughton");
    await expect(page.locator(".place-part-of")).toHaveAttribute("href", "/towns/loughton/");
    await expect(page.locator(".place-walk-row")).toContainText("On the Loughton pub crawl");
    await expect(page.locator(".place-walk-row")).toContainText(/Stop 4 of 5/);
    // Non-vacuous: the same scope does hold real controls (the walk row is one), and none of them is a save control.
    await expect(page.locator(".place-detail").getByRole("button", { name: /See this walk/ })).toHaveCount(1);
    await expect(page.locator(".place-detail").getByRole("button", { name: /^(save|bookmark|favourite)/i })).toHaveCount(0);
    await Promise.all([page.waitForURL("**/towns/loughton/"), page.locator(".place-part-of").click()]);
  });

  test("the town picker selects a town, updates the address and returns focus", async ({ page }) => {
    await open(page, "/towns/loughton/walks/");
    const opener = page.locator("#inspectorTitle .town-sheet-name");
    await opener.click();
    const dialog = page.getByRole("dialog", { name: "Choose a town" });
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(opener).toBeFocused();
    await opener.click();
    await dialog.locator(".town-picker-chip", { hasText: "Epping" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.locator(SHEET_TITLE)).toHaveText("Epping");
    await expect(page).toHaveURL(/\/towns\/epping\/walks\/$/);
    await expect(page.locator("#inspectorBody .walk-card-title")).toContainText(["Epping pub crawl"]);
  });

  test("the town sheet frames the whole town above the sheet and draws the town's border", async ({ page }) => {
    await open(page, "/towns/loughton/walks/");
    await page.evaluate(() => draw());
    await settleMapIconsAndDraw(page);
    const result = await page.evaluate(() => {
      const town = loadedTownBySlug("loughton");
      const canvas = els.canvas;
      const scale = state.canvasMotion.scale;
      const ctx = canvas.getContext("2d");
      const sheet = els.inspector.getBoundingClientRect();
      // The canvas can be larger than the screen and offset from it: measure in viewport coordinates.
      const box = canvas.getBoundingClientRect();
      const factor = box.width / state.canvasLogicalWidth;
      const toView = (point) => ({ x: box.left + point.x * factor, y: box.top + point.y * factor });
      const view = { width: window.innerWidth, height: window.innerHeight };
      // The part of the viewport the sheet does not cover: above it on a phone, beside it on a wide screen.
      const bottomSheet = isBottomSheetLayout();
      const visible = bottomSheet ? { left: 0, top: 0, right: view.width, bottom: sheet.top } : { left: 0, top: 0, right: sheet.left, bottom: view.height };
      const [west, south, east, north] = town.bounds;
      const corners = [[west, south], [east, south], [east, north], [west, north]].map(([lon, lat]) => toView(worldToScreen(projectLonLat(lon, lat))));
      const cornersInside = corners.filter((p) => p.x >= visible.left && p.x <= visible.right && p.y >= visible.top && p.y <= visible.bottom).length;
      let inView = 0;
      let painted = 0;
      for (const [lon, lat] of town.border) {
        const canvasPoint = worldToScreen(projectLonLat(lon, lat));
        const p = toView(canvasPoint);
        if (p.x < visible.left + 3 || p.x > visible.right - 3 || p.y < visible.top + 3 || p.y > visible.bottom - 3) continue;
        inView += 1;
        const [r, g, b] = ctx.getImageData(Math.round(canvasPoint.x * scale), Math.round(canvasPoint.y * scale), 1, 1).data;
        if (Math.abs(r - 134) < 30 && Math.abs(g - 102) < 30 && Math.abs(b - 12) < 45) painted += 1;
      }
      // The town should fill the free area, not sit as a speck in it.
      const widths = corners.map((p) => p.x);
      const heights = corners.map((p) => p.y);
      const fill = Math.max((Math.max(...widths) - Math.min(...widths)) / (visible.right - visible.left), (Math.max(...heights) - Math.min(...heights)) / (visible.bottom - visible.top));
      return { cornersInside, inView, painted, fill, borderVertices: town.border.length };
    });
    expect(result.cornersInside, "all four corners of the town's bounds are on screen above or beside the sheet").toBe(4);
    expect(result.fill).toBeGreaterThan(0.4);
    expect(result.inView).toBeGreaterThan(result.borderVertices * 0.9);
    expect(result.painted / Math.max(1, result.inView), "the town's border is drawn").toBeGreaterThan(0.6);
  });

  test("snapshot: app on load with a town, Loughton walks", async ({ page }) => {
    await page.clock.setFixedTime(FIXED_NOW);
    await open(page, "/towns/loughton/walks/");
    await expect(page.locator("#inspectorBody .walk-card").first()).toBeVisible();
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("town-sheet-loughton-walks.png");
  });

  test("snapshot: walks list with progress, Loughton", async ({ page }) => {
    await page.clock.setFixedTime(FIXED_NOW);
    await open(page, "/towns/loughton/walks/", { progress: { "loughton-pub-crawl": { reached: [0], startedAt: 1, completedAt: null } } });
    await expect(page.locator(".walk-progress-ring")).toBeVisible();
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("walks-list-progress-loughton.png");
  });

  test("snapshot: walks list empty, Theydon Bois", async ({ page }) => {
    await page.clock.setFixedTime(FIXED_NOW);
    await open(page, "/towns/theydon-bois/walks/");
    await expect(page.locator("#inspectorBody .nearby-walks .empty")).toBeVisible();
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("walks-list-empty-theydon-bois.png");
  });

  test("snapshot: town picker", async ({ page }) => {
    await page.clock.setFixedTime(FIXED_NOW);
    await open(page, "/towns/loughton/walks/");
    await page.locator("#inspectorTitle .town-sheet-name").click();
    await expect(page.getByRole("dialog", { name: "Choose a town" })).toBeVisible();
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("town-picker.png");
  });

  // A towns file that arrives, with the walks file held, failed or slow. The clock is installed so the loader's 4 s bound
  // only passes when the test says so (page.clock.runFor).
  async function openWalks(page, { walks, offline = false }) {
    await skipOnboarding(page);
    await mockCowApi(page);
    if (offline) await page.addInitScript(() => Object.defineProperty(navigator, "onLine", { configurable: true, get: () => false }));
    await page.clock.install();
    await page.route("**/data/walks.json", walks);
    await page.goto("/towns/loughton/walks/");
    await page.waitForFunction(() => typeof loadedTowns === "function" && loadedTowns());
  }
  const hang = () => {};
  const abort = (route) => route.abort();

  // The loader's 4 s bound can pass while a slow phone is still booting, so the loading view is put on screen directly: the
  // registry says no attempt has settled (as it does for the first seconds of every boot) and the list redraws.
  // The loader gives up after its 4 s bound (the fake clock is run past it first, so nothing flips the state again), then the
  // loading view is put back on screen directly: no attempt has settled, as in the first seconds of every boot.
  const showWalksLoading = async (page) => {
    await page.clock.runFor(5000);
    await expect(page.locator("#inspectorBody .nearby-walks")).toContainText("Walks couldn't be loaded.");
    await page.evaluate(() => { walksRegistry.walks = null; walksRegistry.settled = false; selectOverview(); });
  };

  test("walks still loading say 'Finding walks…'; a file that never arrives ends as 'Walks couldn't be loaded.' with Retry, which recovers the list", async ({ page }) => {
    await openWalks(page, { walks: hang });
    await showWalksLoading(page);
    await expect(page.locator("#inspectorBody .nearby-walks")).toContainText("Finding walks…");
    await page.evaluate(() => { setLoadedWalks(null); selectOverview(); });
    await expect(page.locator("#inspectorBody .nearby-walks")).toContainText("Walks couldn't be loaded.");
    await expect(page.locator("#inspectorBody .nearby-walks").getByRole("button", { name: "Retry" })).toBeVisible();
    // The loader's one slower background retry (60 s bound) also hangs; once it has run out, Retry looks again.
    await page.clock.runFor(61000);
    await page.unroute("**/data/walks.json");
    await page.locator("#inspectorBody .nearby-walks").getByRole("button", { name: "Retry" }).click();
    await expect(page.locator("#inspectorBody .walk-card-title")).toContainText(["Loughton pub crawl"]);
  });

  test("a walks file that fails online says it could not be loaded; the browser coming back online recovers it", async ({ page }) => {
    await openWalks(page, { walks: abort });
    await page.clock.runFor(5000);
    const section = page.locator("#inspectorBody .nearby-walks");
    await expect(section).toContainText("Walks couldn't be loaded.");
    await expect(section).not.toContainText("offline");
    await page.unroute("**/data/walks.json");
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    await expect(page.locator("#inspectorBody .walk-card-title")).toContainText(["Loughton pub crawl"]);
  });

  test("the one slower background retry brings a late walks file in without any tap", async ({ page }) => {
    let attempts = 0;
    await openWalks(page, { walks: (route) => { attempts += 1; return attempts === 1 ? route.abort() : route.continue(); } });
    await expect(page.locator("#inspectorBody .walk-card-title")).toContainText(["Loughton pub crawl"]);
    expect(attempts).toBe(2);
  });

  test("a walks file that fails while the device is offline says the walks need a connection", async ({ page }) => {
    await openWalks(page, { walks: abort, offline: true });
    await page.clock.runFor(5000);
    await expect(page.locator("#inspectorBody .nearby-walks")).toContainText("Walks aren't available offline.");
    await expect(page.getByRole("button", { name: "Retry" })).toHaveCount(0);
  });

  test("snapshot: walks list loading", async ({ page }) => {
    await openWalks(page, { walks: hang });
    await showWalksLoading(page);
    await expect(page.locator("#inspectorBody .nearby-walks")).toContainText("Finding walks…");
    await page.clock.setFixedTime(FIXED_NOW);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("walks-list-loading.png");
  });

  test("snapshot: walks list unavailable", async ({ page }) => {
    await openWalks(page, { walks: abort });
    await page.clock.runFor(5000);
    await expect(page.locator("#inspectorBody .nearby-walks")).toContainText("Walks couldn't be loaded.");
    await page.clock.setFixedTime(FIXED_NOW);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("walks-list-unavailable.png");
  });

  test("snapshot: walks list offline", async ({ page }) => {
    await openWalks(page, { walks: abort, offline: true });
    await page.clock.runFor(5000);
    await expect(page.locator("#inspectorBody .nearby-walks")).toContainText("Walks aren't available offline.");
    await page.clock.setFixedTime(FIXED_NOW);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("walks-list-offline.png");
  });

  test("Back and Forward move between the towns chosen with the picker", async ({ page }) => {
    await open(page, "/towns/loughton/walks/");
    await page.locator("#inspectorTitle .town-sheet-name").click();
    await page.getByRole("dialog", { name: "Choose a town" }).locator(".town-picker-chip", { hasText: "Epping" }).click();
    await expect(page.locator(SHEET_TITLE)).toHaveText("Epping");
    await page.goBack();
    await expect(page).toHaveURL(/\/towns\/loughton\/walks\/$/);
    await expect(page.locator(SHEET_TITLE)).toHaveText("Loughton");
    await page.goForward();
    await expect(page).toHaveURL(/\/towns\/epping\/walks\/$/);
    await expect(page.locator(SHEET_TITLE)).toHaveText("Epping");
  });

  test("Forward onto the picker's own history entry opens the picker again rather than showing nothing", async ({ page }) => {
    await open(page, "/towns/loughton/walks/");
    await page.locator("#inspectorTitle .town-sheet-name").click();
    const dialog = page.getByRole("dialog", { name: "Choose a town" });
    await expect(dialog).toBeVisible();
    await page.goBack();
    await expect(dialog).toHaveCount(0);
    await page.goForward();
    await expect(dialog).toBeVisible();
  });

  test("the picker holds the page behind it inert and Tab stays inside it", async ({ page }) => {
    await open(page, "/towns/loughton/walks/");
    await page.locator("#inspectorTitle .town-sheet-name").click();
    const dialog = page.getByRole("dialog", { name: "Choose a town" });
    await expect(dialog).toBeVisible();
    expect(await page.evaluate(() => Array.from(document.body.children).filter((el) => !el.classList.contains("town-picker") && el.tagName !== "SCRIPT").every((el) => el.inert))).toBe(true);
    for (let i = 0; i < 40; i += 1) {
      await page.keyboard.press("Tab");
      expect(await page.evaluate(() => Boolean(document.activeElement.closest(".town-picker")))).toBe(true);
    }
    for (let i = 0; i < 5; i += 1) {
      await page.keyboard.press("Shift+Tab");
      expect(await page.evaluate(() => Boolean(document.activeElement.closest(".town-picker")))).toBe(true);
    }
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    expect(await page.evaluate(() => Array.from(document.body.children).some((el) => el.inert))).toBe(false);
  });

  test("the picker's chips and clear button follow the theme and the legend explains dashed outlines", async ({ page }) => {
    await open(page, "/towns/loughton/walks/");
    await page.emulateMedia({ colorScheme: "dark" });
    await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
    await page.locator("#inspectorTitle .town-sheet-name").click();
    const dialog = page.getByRole("dialog", { name: "Choose a town" });
    await expect(dialog.getByText("Dashed outline = approximate boundary")).toBeVisible();
    const sameAsTokens = await dialog.locator(".town-picker-chip:not(.is-current)").first().evaluate((el) => {
      const probe = document.createElement("span");
      probe.style.cssText = "background: var(--surface); color: var(--ink)";
      document.body.appendChild(probe);
      const want = getComputedStyle(probe);
      const style = getComputedStyle(el);
      const result = { background: style.backgroundColor === want.backgroundColor, color: style.color === want.color };
      probe.remove();
      return result;
    });
    expect(sameAsTokens).toEqual({ background: true, color: true });
  });

  test("with no town set, the 'Choose a town' opener opens the picker and choosing a town sets it", async ({ page }) => {
    await open(page, "/nearby");
    // The generated /nearby page keeps its own list until the reader moves; the live list (with the opener) takes over then.
    await page.evaluate(() => goToInitialView());
    const opener = page.locator(".nearby-choose-town-btn");
    await expect(opener).toHaveCount(1);
    await opener.scrollIntoViewIfNeeded();
    await opener.click();
    const dialog = page.getByRole("dialog", { name: "Choose a town" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Show the whole forest" })).toHaveCount(0);
    await dialog.locator(".town-picker-chip", { hasText: "Loughton" }).click();
    await expect(page.locator(SHEET_TITLE)).toHaveText("Loughton");
    await expect(page).toHaveURL(/\/towns\/loughton\/walks\/$/);
  });

  test("the town address with ?show= keeps the link's own categories instead of the Walks default", async ({ page }) => {
    await open(page, "/towns/loughton/walks/?show=pubs");
    await expect(page.locator(SHEET_TITLE)).toHaveText("Loughton");
    await expect(page.locator("#inspectorBody .nearby-walks")).toHaveCount(0);
    expect(await page.evaluate(() => state.overviewFilters)).toEqual(["pubs"]);
  });

  test("the Walks chip with no town lists 'Walks, nearest first' with its origin caption", async ({ page }) => {
    await open(page, "/nearby");
    await page.evaluate(() => setOverviewFilters(["walks"], { persist: false }));
    await expect(page.locator("#inspectorBody .nearby-walks h3")).toHaveText("Walks, nearest first");
    await expect(page.locator("#inspectorBody .walks-caption")).toHaveText(/^Nearest (you|High Beach) first$/);
    expect(await page.locator("#inspectorBody .walk-card").count()).toBeGreaterThan(1);
  });

  test("a place outside every town has no 'Part of' row", async ({ page }) => {
    await open(page, "/nearby");
    const found = await page.evaluate(() => {
      const outside = state.landmarks.find((place) => !townForPoint(loadedTowns(), Number(place.longitude), Number(place.latitude)));
      if (!outside) return false;
      focusOverviewItem("landmark", placeHashKey(outside));
      return true;
    });
    expect(found).toBe(true);
    await expect(page.locator(".place-detail")).toBeVisible();
    await expect(page.locator(".place-part-of")).toHaveCount(0);
  });

  test("the town is named by /towns/<slug>/walks/ only: a category landing keeps its category and a place sets no town", async ({ page }) => {
    await open(page, "/nearby/pubs/?town=loughton");
    expect(await page.evaluate(() => state.townSlug)).toBeNull();
    expect(await page.evaluate(() => state.overviewFilters)).toEqual(["pubs"]);
    await expect(page.locator("#inspectorBody .nearby-walks")).toHaveCount(0);
    await page.goto("/find/042/?town=loughton");
    await page.waitForFunction(() => loadedTowns());
    expect(await page.evaluate(() => state.townSlug)).toBeNull();
  });

  test("the town frame follows the reader: on Nearby and on a place in that town, gone on Search and on a place elsewhere", async ({ page }) => {
    await open(page, "/towns/loughton/walks/");
    const framed = () => page.evaluate(() => Boolean(townFrameScope()));
    expect(await framed()).toBe(true);
    await openCarpenters(page);
    expect(await framed(), "a place inside the town keeps its frame").toBe(true);
    await page.evaluate(() => goToInitialView());
    expect(await framed()).toBe(true);
    await page.evaluate(() => openSearchScreen());
    await expect(page).toHaveURL(/\/nearby\/search/);
    expect(await framed(), "Search leaves the town frame").toBe(false);
    await expect(page).not.toHaveURL(/towns\/loughton/);
    await page.goBack();
    await expect(page).toHaveURL(/\/towns\/loughton\/walks\//);
    expect(await framed(), "Back onto the sheet's address restores it").toBe(true);
    const elsewhere = await page.evaluate(() => {
      const outside = state.landmarks.find((place) => { const town = townForPoint(loadedTowns(), Number(place.longitude), Number(place.latitude)); return !town || town.slug !== "loughton"; });
      focusOverviewItem("landmark", placeHashKey(outside));
      return Boolean(townFrameScope());
    });
    expect(elsewhere, "a place in another town is not framed as Loughton").toBe(false);
  });

  test("snapshot: place screen, part of town and on a walk", async ({ page }) => {
    await page.clock.setFixedTime(FIXED_NOW);
    await open(page, "/towns/loughton/walks/");
    await openCarpenters(page);
    await expect(page.locator(".place-part-of")).toBeVisible();
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("place-screen-part-of-loughton.png");
  });
});

