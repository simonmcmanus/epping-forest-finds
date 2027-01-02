/**
 * Walks are a beta feature (Community on): without it there is no Walks chip, tab, start pin or page, and
 * /places/<town>/walks/ is the town page. spec/spec.md "Walks beta".
 */

const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const path = require("node:path");
const { goNearbyOpen, skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle, waitForNearbyListStable, settleMapIconsAndDraw, settleCamera, holdBootReadsOpen, dragMapFrom } = require("./helpers");
const FIXED_NOW = new Date("2026-06-01T12:00:00Z");

async function panMap(page, dx, dy) {
  // Press on bare map: the first point on a coarse grid that is the canvas itself, not a card, banner or the sheet.
  const from = await page.evaluate(() => {
    const box = els.canvas.getBoundingClientRect();
    for (const fy of [0.45, 0.35, 0.55, 0.25, 0.65]) for (const fx of [0.3, 0.5, 0.7]) {
      const x = box.x + box.width * fx;
      const y = box.y + box.height * fy;
      if (document.elementFromPoint(x, y) === els.canvas) return { x, y };
    }
    return null;
  });
  expect(from, "some bare map to drag").not.toBeNull();
  await dragMapFrom(page, { x: from.x, y: from.y }, { x: from.x + dx, y: from.y + dy }, { steps: 8 });
  await page.mouse.move(from.x + dx, from.y + dy);
  // A card that the drag sends away has gone before anything is pressed.
  await waitForUiToSettle(page);
}
// The far-from-the-forest card and the 3D prompt sit in the corner the button takes on a phone; answering them clears it.
/** How many of the open walk's route points and stops are outside the map the sheet leaves (0 = the whole route is in view). */
function routePointsOutsideVisibleMap(page, walkId = "loughton-pub-crawl") {
  return page.evaluate((id) => {
    const walk = loadedWalkById(id);
    const box = els.canvas.getBoundingClientRect();
    const f = box.width / state.canvasLogicalWidth;
    const sheet = els.inspector.getBoundingClientRect();
    const bottom = isBottomSheetLayout();
    return walkRoutePoints(walk).concat(walk.stops.map((stop) => [stop.lon, stop.lat])).filter(([lon, lat]) => {
      const at = worldToScreen(projectLonLat(lon, lat));
      const x = box.left + at.x * f;
      const y = box.top + at.y * f;
      return !(x >= 0 && y >= 0 && x <= window.innerWidth && y <= (bottom ? sheet.top : window.innerHeight) && (bottom || x <= sheet.left));
    }).length;
  }, walkId);
}

async function clearPrompts(page) {
  for (const name of ["OK", "Not now"]) {
    const answer = page.getByRole("button", { name, exact: true });
    if (await answer.first().isVisible()) await answer.first().click();
  }
}

async function open(page, urlPath, { beta }) {
  await skipOnboarding(page);
  await mockCowApi(page);
  // Set before the helper's own default (it only fills the key when absent); the server's answer agrees.
  await page.addInitScript((community) => localStorage.setItem("ff-features-v1", JSON.stringify({ community })), beta);
  await page.route("**/api/features**", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ community: beta }) }));
  await gotoAndWaitForMap(page, urlPath);
  await page.waitForFunction(() => loadedTowns());
  await waitForUiToSettle(page);
}

test.describe("walks beta guard", () => {
  test("without the beta the town page has no Walks tab and /places/<town>/walks/ shows the town page", async ({ page }) => {
    await open(page, "/places/loughton/walks/", { beta: false });
    await expect(page.locator("#inspectorTitle")).toContainText("Loughton");
    await expect(page.locator("#inspectorBody .town-tabs").getByRole("link")).toHaveText(["About", "Nearby"]);
    await expect(page.locator("#inspectorBody .town-about")).toBeVisible();
    await expect(page.locator("#inspectorBody .nearby-walks, #inspectorBody .walk-card")).toHaveCount(0);
    await expect(page).toHaveURL(/\/places\/loughton\/$/);
  });

  test("without the beta /places/<town>/ still hands over to the live town sheet once the places are in", async ({ page }) => {
    await open(page, "/places/loughton/", { beta: false });
    await expect(page.locator("#inspectorTitle [data-town-picker-open], #inspectorTitle button.town-sheet-name").first(), "the town name is the live picker button").toBeVisible();
    await expect(page.locator("#inspectorBody .town-about")).toBeVisible();
  });

  test("a shared walk link with the walks unavailable keeps its address and offers Retry", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await page.addInitScript(() => localStorage.setItem("ff-features-v1", JSON.stringify({ community: true })));
    await page.route("**/api/features**", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ community: true }) }));
    await page.route("**/data/walks.json", (route) => route.abort());
    await gotoAndWaitForMap(page, "/walks/save-the-forest");
    await expect(page.getByText("Walks couldn't be loaded.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Retry" })).toBeVisible();
    await expect(page).toHaveURL(/\/walks\/save-the-forest$/);
  });

  test("a walk link whose walks fail after the map is up keeps its address through a redraw", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await page.route("**/api/features**", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ community: true }) }));
    let failWalks;
    const held = new Promise((resolve) => { failWalks = resolve; });
    await page.route("**/data/walks.json", async (route) => { await held; await route.abort(); });
    await gotoAndWaitForMap(page, "/walks/save-the-forest");
    // The Nearby list redraws (as a cattle refresh or a location fix makes it) on the first frame after the download fails.
    await page.evaluate(() => {
      const tick = () => { if (walksRegistry.settled) selectOverview(); else requestAnimationFrame(tick); };
      requestAnimationFrame(tick);
    });
    failWalks();
    await expect(page.getByText("Walks couldn't be loaded.")).toBeVisible();
    await expect(page).toHaveURL(/\/walks\/save-the-forest$/);
  });

  test("a walk link whose walks time out on a slow connection keeps its address and opens the walk once they arrive", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await page.route("**/api/features**", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ community: true }) }));
    let arrived = false;
    await page.route("**/data/walks.json", (route) => (arrived ? route.continue() : route.abort()));
    await gotoAndWaitForMap(page, "/walks/save-the-forest");
    await expect(page.getByText("Walks couldn't be loaded.")).toBeVisible();
    // Boot is over, so a later redraw that changes the list (a location fix on its way in) is free to write the address.
    await page.waitForFunction(() => !routerBooting);
    await page.evaluate(() => { invalidateOverviewListKey(); selectOverview(); });
    await expect(page).toHaveURL(/\/walks\/save-the-forest$/);
    arrived = true;
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    await expect(page.locator("#inspectorBody .walk-detail")).toBeVisible();
    await expect(page).toHaveURL(/\/walks\/save-the-forest$/);
  });

  test("leaving for Nearby while a walk link's Retry is still looking keeps the reader on Nearby when the walks arrive", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await page.route("**/api/features**", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ community: true }) }));
    let holding = false;
    let held = null;
    await page.route("**/data/walks.json", (route) => {
      if (holding) held = route;
      else return route.abort();
    });
    await gotoAndWaitForMap(page, "/walks/save-the-forest");
    await expect(page.getByText("Walks couldn't be loaded.")).toBeVisible();
    await page.waitForFunction(() => !routerBooting);
    holding = true;
    await page.getByRole("button", { name: "Retry" }).click();
    await expect.poll(() => Boolean(held)).toBe(true);
    await page.locator("#nearbyToggle").click();
    await held.continue();
    await page.waitForFunction(() => loadedWalks());
    await waitForUiToSettle(page);
    await expect(page.locator("#inspectorBody .walk-detail")).toHaveCount(0);
    await expect(page).toHaveURL(/\/nearby$/);
  });

  for (const sheet of ["open", "minimised"]) {
    test(`tapping Explore on the ${sheet} sheet while a walk link's walks are still downloading keeps the reader on Nearby when they arrive`, async ({ page }) => {
      await skipOnboarding(page);
      await mockCowApi(page);
      await page.route("**/api/features**", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ community: true }) }));
      // A slow connection: the walks' first 4 s bound is stretched so the download is still under way at the tap, however slow the runner.
      await page.addInitScript(() => {
        const later = window.setTimeout.bind(window);
        window.setTimeout = (run, ms, ...args) => later(run, ms === 4000 ? 60000 : ms, ...args);
      });
      let held = null;
      await page.route("**/data/walks.json", (route) => { held = route; });
      await gotoAndWaitForMap(page, "/walks/save-the-forest");
      await expect.poll(() => Boolean(held)).toBe(true);
      // The list has been drawn as it stands (a location fix redraws it like this), so the tap finds nothing new to draw.
      await page.evaluate(() => selectOverview());
      await expect(page).toHaveURL(/\/walks\/save-the-forest$/);
      if (sheet === "minimised") await page.evaluate(() => setInspectorMinimized(true));
      await page.locator("#nearbyToggle").click();
      await held.continue();
      await page.waitForFunction(() => loadedWalks());
      await waitForUiToSettle(page);
      await expect(page.locator("#inspectorBody .walk-detail")).toHaveCount(0);
      await expect(page).toHaveURL(/\/nearby$/);
    });
  }

  test("a walk link standing in on the Walks page still opens its walk when the list redraws as the walks arrive", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await page.route("**/api/features**", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ community: true }) }));
    let arrived = false;
    await page.route("**/data/walks.json", (route) => (arrived ? route.continue() : route.abort()));
    await gotoAndWaitForMap(page, "/walks/save-the-forest");
    await expect(page.getByText("Walks couldn't be loaded.")).toBeVisible();
    await page.waitForFunction(() => !routerBooting);
    // A location fix or the cattle can redraw the list the moment the walks land, before the batched refresh.
    await page.evaluate(() => {
      const land = window.setLoadedWalks;
      window.setLoadedWalks = (walks) => {
        land(walks);
        queueMicrotask(() => { invalidateOverviewListKey(); selectOverview(); });
      };
    });
    arrived = true;
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    await expect(page.locator("#inspectorBody .walk-detail")).toBeVisible();
    await expect(page).toHaveURL(/\/walks\/save-the-forest$/);
  });

  test("without the beta Nearby's Events group wears the event icon, has no Walks chip and loads no walks", async ({ page }) => {
    const requested = [];
    page.on("request", (request) => { if (/data\/walks/.test(request.url())) requested.push(request.url()); });
    await open(page, "/nearby", { beta: false });
    await test.step("the rail's Events group wears the event icon with the beta off: walks are not a category", async () => {
      await expect(page.locator(".rail-ico[data-rail-key='events'] img")).toHaveAttribute("src", /\/event\.png$/);
    });
    await test.step("without the beta Nearby has no Walks chip and no walks are loaded", async () => {
      await page.locator(".rail-ico[data-rail-key='events']").click();
      await expect(page.locator("[data-filter-key='walks'], .rail-chip[data-key='walks']")).toHaveCount(0);
      await expect(page.locator("#appRail, body")).not.toContainText("Events & walks");
      expect(await page.evaluate(() => ({ chip: FILTER_SUBFILTERS.some((s) => s.key === "walks"), walks: loadedWalks() }))).toEqual({ chip: false, walks: null });
      expect(requested).toEqual([]);
    });
  });

  test("the rail's Events group wears the event icon with the beta on: walks are not a category", async ({ page }) => {
    await open(page, "/nearby", { beta: true });
    await expect(page.locator(".rail-ico[data-rail-key='events'] img")).toHaveAttribute("src", /\/event\.png$/);
  });

  test("the no-JS rail's Events group wears the event icon: the generated page is the page for a reader without the beta", async ({ browser, baseURL }) => {
    const context = await browser.newContext({ javaScriptEnabled: false, baseURL });
    const noJsPage = await context.newPage();
    await noJsPage.goto("/nearby/events/");
    await expect(noJsPage.locator(".rail-ico[data-rail-key='events'] img")).toHaveAttribute("src", /\/event\.png$/);
    await context.close();
  });

  test("with the beta a town has a Walks tab with cards, and its slim category bar says what a tap does", async ({ page }) => {
    await open(page, "/places/loughton/walks/", { beta: true });
    await page.waitForFunction(() => loadedWalks());
    await test.step("with the beta the Walks tab and the walks list are there", async () => {
      await expect(page.locator("#inspectorBody .town-tabs").getByRole("link")).toHaveText(["About", "Nearby", "Walks"]);
      await expect(page.locator("#inspectorBody .walk-card").first()).toBeVisible();
      await expect(page).toHaveURL(/\/places\/loughton\/walks\/$/);
    });
    await test.step("on a place's Walks tab the slim category bar says what a tap does", async () => {
      const fold = page.locator("#inspectorBody .rail-fold");
      if ((await fold.getAttribute("aria-expanded")) === "true") await fold.click();
      await expect(page.locator("#inspectorBody .rail-summary")).toHaveText("Click to show locations");
    });
  });
  test("the Walks list survives a restore without rebuilding its cards, and has no category bar while Nearby does", async ({ page }) => {
    await open(page, "/walks", { beta: true });
    await page.waitForFunction(() => loadedWalks());
    await test.step("the Walks list re-renders after a back-forward cache restore", async () => {
      // Simulates the bfcache restore (a stale empty Nearby state on /walks); it is not real Safari.
      await expect(page.locator("#inspectorBody .walk-card").first()).toBeVisible();
      // A scheduled background redraw can restore the cards between two Playwright calls.
      // Install and verify the stale DOM and dispatch the real restore event in one browser
      // task, checking its synchronous render before another task can do the work for it.
      const restored = await page.evaluate(() => {
        els.inspectorBody.innerHTML = '<p class="empty">No nearby places found.</p>';
        const stale = els.inspectorBody.querySelector("p.empty");
        const staleVisible = stale?.textContent === "No nearby places found." && stale.getClientRects().length > 0;
        window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
        return { staleVisible, cards: els.inspectorBody.querySelectorAll(".walk-card").length,
          staleGone: !els.inspectorBody.textContent.includes("No nearby places found.") };
      });
      expect(restored.staleVisible, "the stale Nearby paragraph was visible just before pageshow").toBe(true);
      expect(restored.cards, "the actual restore event synchronously re-renders walk cards").toBeGreaterThan(0);
      expect(restored.staleGone).toBe(true);
      await expect(page.locator("#inspectorBody .walk-card").first()).toBeVisible();
      await expect(page.getByText("No nearby places found.")).toHaveCount(0);
    });
    await test.step("walk cards are not rebuilt on a refresh when nothing they show has changed", async () => {
      const rebuilt = await page.evaluate(() => {
        const entries = loadedWalks().map((walk) => ({ walk }));
        walkCardsHtml(entries);
        let calls = 0;
        const original = window.walkCardMarkup;
        window.walkCardMarkup = (...args) => { calls += 1; return original(...args); };
        const first = walkCardsHtml(entries);
        const second = walkCardsHtml(entries);
        window.walkCardMarkup = original;
        return { calls, same: first === second };
      });
      expect(rebuilt).toEqual({ calls: 0, same: true });
    });
    await test.step("the /walks tab has no category filter bar under the tabs, while Nearby keeps it", async () => {
      await expect(page.locator("#inspectorBody .walk-card").first()).toBeVisible();
      await expect(page.getByRole("navigation", { name: "Filter nearby places" })).toHaveCount(0);
      await expect(page.getByRole("button", { name: /^(Hide|Show) categories/ })).toHaveCount(0);
      await page.locator("#nearbyToggle").click();
      await expect(page).toHaveURL(/\/nearby/);
      await expect(page.getByRole("navigation", { name: "Filter nearby places" })).toBeVisible();
      await expect(page.getByRole("button", { name: /^(Hide|Show) categories/ })).toBeVisible();
    });
  });
  test("a first visit straight to a town's Walks tab shows the coin chip on a walk with tree checkpoints", async ({ page }) => {
    // The checkpoints arrive after the list has drawn and everything else has settled, as on a slow connection.
    let releaseCheckpoints;
    const checkpointsHeld = new Promise((resolve) => { releaseCheckpoints = resolve; });
    await page.route("**/data/walk-checkpoints.json", async (route) => { await checkpointsHeld; await route.continue(); });
    await open(page, "/places/loughton/walks/", { beta: true });
    await page.waitForFunction(() => loadedWalks());
    const card = page.locator("#inspectorBody .walk-card", { hasText: "Golden Hill" }).first();
    await expect(card).toBeVisible();
    await waitForUiToSettle(page);
    await expect(card.locator(".walk-card-coin-total"), "nothing to show until the checkpoints have loaded").toHaveCount(0);
    releaseCheckpoints();
    // The chip must appear when they land, with no other prompt.
    await expect(card.locator(".walk-card-coin-total")).toBeVisible();
    await expect(card.locator(".walk-card-coin-total")).toContainText(/\+\d+/);
  });
  test("the main search finds a walk by name, shown as the walk card, and opens it", async ({ page }) => {
    await open(page, "/places/loughton/", { beta: true });
    await page.waitForFunction(() => loadedWalks());
    await page.evaluate(() => openSearchScreen());
    await page.getByRole("searchbox", { name: "Search the map" }).fill("golden hill");
    await page.locator('#mapSearchResults [data-search-tab="walks"]').click();
    // A walk hit is the standard walk card (ac8699df), so it carries the walk's summary and chips rather than a "Walk" label.
    const result = page.locator("#mapSearchResults .walk-card").filter({ hasText: "Golden Hill" }).first();
    await expect(result).toBeVisible();
    await expect(result).toContainText(/\d+(\.\d+)? km/);
    await result.click();
    await expect(page).toHaveURL(/\/walks\/[^/]+/);
    await expect(page.locator("#inspectorBody .walk-detail")).toBeVisible();
  });
  test("a town's Walks tab and /walks list walks without a Search walks box", async ({ page }) => {
    await open(page, "/places/loughton/walks/", { beta: true });
    await page.waitForFunction(() => loadedWalks());
    await expect(page.locator("#inspectorBody .walk-card").first()).toBeVisible();
    await expect(page.getByRole("searchbox", { name: "Search walks" })).toHaveCount(0);
    await open(page, "/walks", { beta: true });
    await page.waitForFunction(() => loadedWalks());
    await expect(page.locator("#inspectorBody .walk-card").first()).toBeVisible();
    await expect(page.getByRole("searchbox", { name: "Search walks" })).toHaveCount(0);
  });
  test("a beta visitor whose feature answer is still unknown keeps /places/<town>/walks/ and sees the walks once it arrives", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await page.addInitScript(() => { try { localStorage.removeItem("ff-features-v1"); } catch {} });
    await page.route("**/api/features**", async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 1200));
      await route.fulfill({ contentType: "application/json", body: JSON.stringify({ community: true }) });
    });
    await page.goto("/places/loughton/walks/");
    await expect(page.locator("#inspectorBody .walk-card").first()).toBeVisible({ timeout: 20000 });
    await expect(page).toHaveURL(/\/places\/loughton\/walks\/$/);
    await expect(page.locator("#inspectorBody .town-tabs").getByRole("link")).toHaveText(["About", "Nearby", "Walks"]);
  });

  test("a /walks/<id> link on a first visit whose feature answer is still unknown opens the walk once the beta answer arrives", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await page.addInitScript(() => { try { localStorage.removeItem("ff-features-v1"); } catch {} });
    await page.route("**/api/features**", async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 1200));
      await route.fulfill({ contentType: "application/json", body: JSON.stringify({ community: true }) });
    });
    await page.goto("/walks/save-the-forest");
    await expect(page.locator("#inspectorTitle")).toHaveText("Save the forest", { timeout: 20000 });
    await expect(page).toHaveURL(/\/walks\/save-the-forest$/);
  });

  test("a reader who goes back to Nearby while a walk link's feature answer is unknown is not pulled to the walk", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await page.addInitScript(() => { try { localStorage.removeItem("ff-features-v1"); } catch {} });
    let answer;
    const answered = new Promise((resolve) => { answer = resolve; });
    await page.route("**/api/features**", async (route) => {
      await answered;
      await route.fulfill({ contentType: "application/json", body: JSON.stringify({ community: true }) });
    });
    await page.goto("/walks/save-the-forest");
    await page.waitForFunction(() => routerBooting === false, null, { timeout: 30000 });
    await page.locator("#nearbyToggle").click();
    await expect(page).toHaveURL(/\/nearby$/);
    answer();
    await page.waitForFunction(() => communityFeaturesKnown());
    await waitForUiToSettle(page);
    await expect(page).toHaveURL(/\/nearby$/);
    await expect(page.locator("#inspectorTitle")).not.toHaveText("Save the forest");
  });

  test("a /walks/<id> link on a first visit whose feature answer never arrives lands on Nearby instead of waiting for ever", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await page.addInitScript(() => { try { localStorage.removeItem("ff-features-v1"); } catch {} });
    await page.route("**/api/features**", (route) => route.abort("failed"));
    await page.goto("/walks/save-the-forest");
    await page.waitForFunction(() => !/^\/walks/.test(window.location.pathname), null, { timeout: 30000 });
    await expect(page.locator("#inspectorTitle")).not.toHaveText("Save the forest");
    await expect(page.locator(".walk-detail")).toHaveCount(0);
    await expect(page.locator("#inspectorBody")).not.toContainText("Finding walks");
  });

  test("walks that fail to load again after the beta gate reopens leave one watch for the connection coming back, not one per failure", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await page.addInitScript(() => {
      localStorage.setItem("ff-features-v1", JSON.stringify({ community: true }));
      window.__loaderOnlineWatches = 0;
      const original = window.addEventListener.bind(window);
      window.addEventListener = (type, ...rest) => {
        if (type === "online" && /loader\.js/.test(new Error().stack || "")) window.__loaderOnlineWatches += 1;
        return original(type, ...rest);
      };
    });
    await page.route("**/api/features**", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ community: true }) }));
    await page.route("**/data/walks*.json", (route) => route.abort("failed"));
    await gotoAndWaitForMap(page, "/nearby");
    await page.waitForFunction(() => walksRegistry.settled && !loadedWalks());
    const afterFirstFailure = await page.evaluate(() => window.__loaderOnlineWatches);
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      // The gate closing and reopening starts the walks again, and this attempt fails too.
      await page.evaluate(() => { walksRegistry.settled = false; walksFeatureChanged(); });
      await page.waitForFunction(() => walksRegistry.settled && !loadedWalks());
    }
    expect(await page.evaluate(() => window.__loaderOnlineWatches), "more failures add no more watches").toBe(afterFirstFailure);
  });

  test("the Walks list keeps its walks after a load-time popstate and after opening a walk then Back", async ({ page }) => {
    // WebKit fires popstate as the page finishes loading, while the app is still booting.
    await page.addInitScript(() => {
      const fire = () => window.dispatchEvent(new PopStateEvent("popstate", { state: null }));
      document.addEventListener("DOMContentLoaded", fire);
      window.addEventListener("load", fire);
      let n = 0;
      const timer = setInterval(() => { fire(); if (++n > 40) clearInterval(timer); }, 20);
    });
    await open(page, "/walks", { beta: true });
    const cards = page.locator("#inspectorBody .walk-card");
    await expect(cards.first()).toBeVisible();
    const count = await cards.count();
    // WebKit fires popstate on load with no navigation behind it.
    await page.evaluate(() => window.dispatchEvent(new PopStateEvent("popstate", { state: null })));
    await waitForUiToSettle(page);
    await expect(page).toHaveURL(/\/walks\/?$/);
    await expect(page.getByText("No nearby places found.")).toHaveCount(0);
    await expect(cards).toHaveCount(count);
    await cards.filter({ hasText: "Save the forest" }).first().click();
    await expect(page.locator("#inspectorTitle")).toHaveText("Save the forest");
    await page.goBack();
    await waitForUiToSettle(page);
    await expect(page).toHaveURL(/\/walks\/?$/);
    await expect(page.getByText("No nearby places found.")).toHaveCount(0);
    await expect(cards).toHaveCount(count);
  });

  test("when the beta closes on an open walk screen the reader is back on Nearby and the address drops the walk", async ({ page }) => {
    await open(page, "/walks/save-the-forest", { beta: true });
    await expect(page.locator("#inspectorTitle")).toHaveText("Save the forest");
    await page.evaluate(() => { communityFeaturesMemory = { community: false, at: Date.now(), v: 2 }; applyFeatureGates(); });
    await expect(page.locator(".walk-detail")).toHaveCount(0);
    await expect(page.locator("#inspectorTitle")).not.toHaveText("Save the forest");
    await expect(page).not.toHaveURL(/\/walks\/save-the-forest/);
  });

  async function holdFeatures(page, community) {
    let release;
    const held = new Promise((resolve) => { release = resolve; });
    await skipOnboarding(page);
    await mockCowApi(page);
    await page.addInitScript(() => { try { localStorage.removeItem("ff-features-v1"); } catch {} });
    await page.route("**/api/features**", async (route) => {
      await held;
      await route.fulfill({ contentType: "application/json", body: JSON.stringify({ community }) });
    });
    return release;
  }

  test("while the feature answer is unknown /places/<town>/walks/ shows the Walks tab selected with a loading line, then the walks", async ({ page }) => {
    const release = await holdFeatures(page, true);
    await page.goto("/places/loughton/walks/");
    await page.waitForFunction(() => typeof loadedTowns === "function" && loadedTowns());
    const tabs = page.locator("#inspectorBody .town-tabs");
    await expect(tabs.getByRole("link")).toHaveText(["About", "Nearby", "Walks"]);
    await expect(tabs.locator("[aria-current=page]")).toHaveText("Walks");
    await expect(page.locator("#inspectorBody")).toContainText("Finding walks");
    release();
    await expect(page.locator("#inspectorBody .walk-card").first()).toBeVisible({ timeout: 20000 });
    await expect(tabs.locator("[aria-current=page]")).toHaveText("Walks");
  });

  test("a first visit whose first feature request is lost still gets the walks on /places/<town>/walks/", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await page.addInitScript(() => { try { localStorage.removeItem("ff-features-v1"); } catch {} });
    let asked = 0;
    await page.route("**/api/features**", async (route) => {
      asked += 1;
      if (asked === 1) { await route.abort("failed"); return; }
      await route.fulfill({ contentType: "application/json", body: JSON.stringify({ community: true }) });
    });
    await page.goto("/places/loughton/walks/");
    await expect(page.locator("#inspectorBody .walk-card").first()).toBeVisible({ timeout: 20000 });
    await expect(page.locator("#inspectorBody .town-tabs [aria-current=page]")).toHaveText("Walks");
  });

  test("while the feature answer is unknown /places/<town>/walks/ settles on the town page when the answer is no", async ({ page }) => {
    const release = await holdFeatures(page, false);
    await page.goto("/places/loughton/walks/");
    await page.waitForFunction(() => typeof loadedTowns === "function" && loadedTowns());
    await expect(page.locator("#inspectorBody .town-tabs [aria-current=page]")).toHaveText("Walks");
    release();
    await expect(page).toHaveURL(/\/places\/loughton\/$/, { timeout: 20000 });
    await expect(page.locator("#inspectorBody .town-tabs").getByRole("link")).toHaveText(["About", "Nearby"]);
  });

  test("snapshot: interim Walks tab, Finding walks while the feature answer is unknown", async ({ page }) => {
    await page.clock.setFixedTime(FIXED_NOW);
    await holdFeatures(page, true); // never released: the screen under test is the wait
    await page.goto("/places/loughton/walks/");
    await page.waitForFunction(() => typeof loadedTowns === "function" && loadedTowns());
    await expect(page.locator("#inspectorBody .town-tabs [aria-current=page]")).toHaveText("Walks");
    await expect(page.locator("#inspectorBody")).toContainText("Finding walks");
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("walks-tab-finding-walks.png");
  });

  test("/walks with a 'no' answer ends on Nearby with the address saying so", async ({ page }) => {
    const release = await holdFeatures(page, false);
    await page.goto("/walks");
    await page.waitForFunction(() => typeof loadedTowns === "function" && loadedTowns());
    release();
    await expect(page).toHaveURL(/\/nearby$/, { timeout: 20000 });
    await expect(page.locator("#inspectorBody .nearby-walks, #inspectorBody .walk-card")).toHaveCount(0);
  });

  test("without the beta a /walks/<id> link does not show the walk: it ends on Nearby", async ({ page }) => {
    const release = await holdFeatures(page, false);
    await page.goto("/walks/save-the-forest");
    await page.waitForFunction(() => typeof loadedTowns === "function" && loadedTowns());
    release();
    await expect(page).toHaveURL(/\/nearby$/, { timeout: 20000 });
    await expect(page.locator("#inspectorBody .walk-card, #inspectorBody .walk-screen")).toHaveCount(0);
    await expect(page.locator("#inspectorBody")).not.toContainText(/save the forest/i);
  });

  test("a visitor the server answers 'not in the beta' ends on the town page", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await page.addInitScript(() => { try { localStorage.removeItem("ff-features-v1"); } catch {} });
    await page.route("**/api/features**", async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 600));
      await route.fulfill({ contentType: "application/json", body: JSON.stringify({ community: false }) });
    });
    await page.goto("/places/loughton/walks/");
    await expect(page).toHaveURL(/\/places\/loughton\/$/, { timeout: 20000 });
    await expect(page.locator("#inspectorBody .town-about")).toBeVisible();
    await expect(page.locator("#inspectorBody .walk-card")).toHaveCount(0);
  });

});

test.describe("trail walks in the app", () => {
  test("a start-marker walk says its route is approximate, links its source and starts without a 0.0 km", async ({ page }) => {
    await open(page, "/walks/nazeing-country-walk", { beta: true });
    await page.waitForFunction(() => loadedWalks());
    const detail = page.locator("#inspectorBody .walk-detail");
    await expect(detail).toBeVisible();
    await expect(detail).not.toContainText("0.0 km");
    await expect(detail).toContainText("Start marker only; check the linked source for the route");
    await expect(detail.locator("a[href^='https://www.visiteppingforest.org/']").first()).toBeVisible();
    await expect(detail).toContainText("Epping Forest District Countrycare");
    await expect(detail.getByRole("button", { name: "Start the walk" })).toBeVisible();
  });

  test("a walk page keeps its stops and Start button after late data redraws it", async ({ page }) => {
    await open(page, "/walks/save-the-forest", { beta: true });
    await page.waitForFunction(() => loadedWalks());
    const detail = page.locator("#inspectorBody .walk-detail");
    const start = detail.getByRole("button", { name: "Start the walk" });
    await expect(start).toBeVisible();
    const stops = await detail.locator("li").count();
    expect(stops).toBeGreaterThan(0);
    // The redraw the app does when late checkpoint data, a filter or a tick arrives.
    await page.evaluate(() => renderWalkScreen({ inPlace: true }));
    await expect(detail).toBeVisible();
    await expect(start).toBeVisible();
    await expect(detail.locator("li")).toHaveCount(stops);
  });

  test("an official-route walk shows its length and time from the data", async ({ page }) => {
    await open(page, "/walks/golden-hill-trail", { beta: true });
    await page.waitForFunction(() => loadedWalks());
    const detail = page.locator("#inspectorBody .walk-detail");
    await expect(detail).toContainText("2.6 km");
    await expect(detail).toContainText("30 minutes");
    await expect(detail).toContainText("City of London Corporation");
  });

  test.describe("navigating to a stop, in the app", () => {
    test.use({ geolocation: { latitude: 51.6415, longitude: 0.0780, accuracy: 10 }, permissions: ["geolocation"] });
    test("Start the walk navigates to the first point by itself: it draws the walking route from the reader to it on the map, in the app, with no Navigate, Open in Maps or Share buttons", async ({ page, context }) => {
      await open(page, "/walks/nazeing-country-walk", { beta: true });
      await page.waitForFunction(() => loadedWalks());
      const pages = context.pages().length;
      await page.locator("#inspectorBody").getByRole("button", { name: "Start the walk" }).click();
      await expect(page.locator("#inspectorBody .walk-stop-title")).toBeVisible();
      await expect(page.locator("#inspectorBody [data-walk-navigate], #inspectorBody a[data-walk-directions], #inspectorBody [data-walk-share]")).toHaveCount(0);
      await expect.poll(() => page.evaluate(() => Boolean(state.selected && state.selected.navTarget && state.userLocation && selectedRoutePoints(state.selected.navTarget).length >= 2)), "the in-app route is drawn").toBe(true);
      expect(context.pages().length, "no page was opened: the route is in the app").toBe(pages);
      // The camera frames the reader and the stop together.
      await expect.poll(() => page.evaluate(() => {
        const box = els.canvas.getBoundingClientRect();
        const f = box.width / state.canvasLogicalWidth;
        const inside = (point) => { const at = worldToScreen(point); const x = box.left + at.x * f; const y = box.top + at.y * f; return x > 0 && y > 0 && x < window.innerWidth && y < window.innerHeight; };
        return inside(state.userLocation.point) && inside(state.selected.navTarget.point);
      })).toBe(true);
    });

    test("a stop the reader was navigated to is let go when the walk moves on: All stops frames the walk again, holds it through a new fix, and Back to the walk returns after the map is moved", async ({ page, context }) => {
      await open(page, "/walks/nazeing-country-walk", { beta: true });
      await page.waitForFunction(() => loadedWalks() && state.userLocation);
      await page.locator("#inspectorBody").getByRole("button", { name: "Start the walk" }).click();
      await expect.poll(() => page.evaluate(() => Boolean(selectedCompassTarget())), "Start the walk navigates to the first stop").toBe(true);
      await page.locator("#inspectorBody [data-walk-end]").click();
      await expect(page.locator("#inspectorBody .walk-detail [data-walk-navigate]")).toHaveCount(0);
      await expect.poll(() => page.evaluate(() => selectedCompassTarget()), "no stop is being navigated to any more").toBeNull();
      await clearPrompts(page);
      await settleCamera(page);
      const viewport = () => page.evaluate(() => ({ scale: state.viewport.scale, tx: state.viewport.tx, ty: state.viewport.ty }));
      const framed = await viewport();
      await context.setGeolocation({ latitude: 51.6432, longitude: 0.0801, accuracy: 10 });
      await settleCamera(page);
      const afterFix = await viewport();
      expect(Math.abs(afterFix.scale / framed.scale - 1), "a new fix does not re-frame the walk").toBeLessThan(0.01);
      expect(Math.abs(afterFix.tx - framed.tx) + Math.abs(afterFix.ty - framed.ty), "the walk stays framed").toBeLessThan(5);
      await panMap(page, 90, 60);
      await expect(page.getByRole("button", { name: "Back to the walk" })).toBeVisible();
    });
  });
});

test.describe("a walk's camera", () => {
  // The reader stands inside the forest: a fix more than 1250 m from it shows the too-far state on Nearby, which is not the screen this camera test opens a walk from.
  test.use({ geolocation: { latitude: 51.65, longitude: 0.06, accuracy: 10 }, permissions: ["geolocation"] });
  const lean = (page, beta) => page.evaluate((value) => {
    state.tiltBetaSensor = state.tiltBetaTarget = value;
    startCompassSmoothing();
    requestDraw();
  }, beta);
  const leaned = async (page, label) => {
    await expect.poll(() => page.evaluate(() => Math.abs(tiltBetaTargetNow() - state.tiltBetaSmoothed) < 0.2), label).toBe(true);
    await waitForUiToSettle(page);
    await settleCamera(page);
  };
  for (const scheme of ["light", "dark"]) {
    test(`a walk leans back with the phone, with the whole route still in the map the sheet leaves, ${scheme}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: "no-preference" });
      await open(page, "/nearby", { beta: true });
      await page.waitForFunction(() => loadedWalks() && state.userLocation);
      await lean(page, 60);
      await page.evaluate(() => openWalk("loughton-pub-crawl"));
      await leaned(page, "the pitch is the phone's");
      expect(await page.evaluate(() => tiltRotateXDeg()), "the walk is drawn leaned back").toBeGreaterThan(40);
      await expect.poll(() => routePointsOutsideVisibleMap(page), "every route point and stop is inside the visible map").toBe(0);
      for (const [beta, label] of [[35, "lowered"], [70, "raised"], [0, "laid flat"]]) {
        await lean(page, beta);
        await leaned(page, label);
        await expect.poll(() => routePointsOutsideVisibleMap(page), `the route stays in view ${label}`).toBe(0);
      }
      expect(await page.evaluate(() => tiltRotateXDeg()), "a flat phone looks straight down").toBe(0);
    });
  }
  test("a tap on a stop of a leaned walk opens that stop", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await open(page, "/nearby", { beta: true });
    await page.waitForFunction(() => loadedWalks() && state.userLocation);
    await lean(page, 60);
    await page.evaluate(() => openWalk("loughton-pub-crawl"));
    await leaned(page, "leaned");
    await clearPrompts(page);
    const stop = await page.evaluate(() => {
      const last = loadedWalkById("loughton-pub-crawl").stops.length - 1;
      const { lon, lat } = loadedWalkById("loughton-pub-crawl").stops[last];
      const point = worldToScreen(projectLonLat(lon, lat));
      const box = els.canvas.getBoundingClientRect();
      return { index: last, x: box.x + point.x / pixelRatio(), y: box.y + point.y / pixelRatio() - 12 };
    });
    await page.mouse.click(stop.x, stop.y);
    await expect.poll(() => page.evaluate(() => walkScreen().stopIndex)).toBe(stop.index);
  });
  test("with reduced motion a walk is flat however the phone is held", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await open(page, "/nearby", { beta: true });
    await page.waitForFunction(() => loadedWalks() && state.userLocation);
    await lean(page, 60);
    await page.evaluate(() => openWalk("loughton-pub-crawl"));
    await leaned(page, "flat");
    expect(await page.evaluate(() => tiltActive())).toBe(false);
    await expect.poll(() => routePointsOutsideVisibleMap(page)).toBe(0);
  });
  test("an unreached stop, the route page and a reached stop all follow the phone's tilt", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await open(page, "/nearby", { beta: true });
    await page.waitForFunction(() => loadedWalks() && state.userLocation);
    await lean(page, 60);
    for (const [label, script] of [
      ["an unreached stop", () => openWalk("loughton-pub-crawl", { stopIndex: 0 })],
      ["the route page", () => openWalk("loughton-pub-crawl")],
      ["a reached stop", () => { markStopReached("loughton-pub-crawl", 0, loadedWalkById("loughton-pub-crawl").stops.length); openWalk("loughton-pub-crawl", { stopIndex: 0 }); }],
    ]) {
      await page.evaluate(script);
      await leaned(page, label);
      expect(await page.evaluate(() => tiltActive()), `${label} is drawn in 3D`).toBe(true);
    }
  });
  for (const [name, beta, file] of [["flat on a flat phone", 0, "walk-flat-whole-route.png"], ["leaned back on a raised phone", 60, "walk-leaned-whole-route.png"]]) {
    test(`snapshot: a walk opened ${name}, with its whole route in view`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await page.clock.setFixedTime(FIXED_NOW);
      await open(page, "/nearby", { beta: true });
      await page.waitForFunction(() => loadedWalks() && state.userLocation);
      await lean(page, beta);
      await page.evaluate(() => openWalk("loughton-pub-crawl"));
      await leaned(page, name);
      await settleMapIconsAndDraw(page);
      await expect(page.getByRole("button", { name: "Show my location" })).toBeVisible();
      await expect(page).toHaveScreenshot(file);
    });
  }
});

test.describe("a walk's map once the reader has moved it", () => {
  test.use({ geolocation: { latitude: 51.6415, longitude: 0.0780, accuracy: 10 }, permissions: ["geolocation"] });
  const canvasViewport = (page) => page.evaluate(() => ({ scale: state.viewport.scale, tx: state.viewport.tx, ty: state.viewport.ty }));
  async function openWalkAndSettle(page, scheme = "light") {
    await page.emulateMedia({ colorScheme: scheme });
    await open(page, "/nearby", { beta: true });
    await page.waitForFunction(() => loadedWalks() && state.userLocation);
    await page.evaluate(() => openWalk("loughton-pub-crawl"));
    await waitForUiToSettle(page);
    await settleCamera(page);
    await clearPrompts(page);
    await settleCamera(page);
  }

  test("a moved walk map offers Back to the walk, and leaving the walk takes it away", async ({ page }) => {
    await openWalkAndSettle(page);
    await test.step("there is no Back to the walk button until the map is moved, and it frames the whole route again", async () => {
      const back = page.getByRole("button", { name: "Back to the walk" });
      await expect(back).toBeHidden();
      await panMap(page, 400, 300);
      await expect(back).toBeVisible();
      await clearPrompts(page);
      const moved = await canvasViewport(page);
      expect(await routePointsOutsideVisibleMap(page), "the reader has moved the route out of view").toBeGreaterThan(0);
      const size = await back.boundingBox();
      expect(size.height, "a touch-sized control").toBeGreaterThanOrEqual(44);
      await back.click();
      await expect(back).toBeHidden();
      // The whole route is in the map the sheet leaves *now*: the sheet's height is not the one it had when the walk first opened
      // (a phone's consent banner and location invite come and go), so the frame is judged by what is in view, not by the first camera.
      await expect.poll(() => routePointsOutsideVisibleMap(page), "the whole route is in view above the sheet again").toBe(0);
      await settleCamera(page);
      const framed = await canvasViewport(page);
      expect(Math.abs(framed.tx - moved.tx) + Math.abs(framed.ty - moved.ty), "the map came back from where it was moved to").toBeGreaterThan(10);
    });
    await test.step("leaving the walk takes the Back to the walk button away", async () => {
      await panMap(page, 80, 50);
      await expect(page.getByRole("button", { name: "Back to the walk" })).toBeVisible();
      await page.locator("#inspectorBack").click();
      await expect(page.locator(".walk-detail")).toHaveCount(0);
      await expect(page.getByRole("button", { name: "Back to the walk" })).toBeHidden();
    });
  });

  test("a map the reader has moved stays where they put it: a new GPS fix and a resize neither snap it to them nor to the whole route", async ({ page, context }) => {
    await openWalkAndSettle(page);
    await panMap(page, -120, -70);
    await expect(page.getByRole("button", { name: "Back to the walk" })).toBeVisible();
    const placed = await canvasViewport(page);
    await context.setGeolocation({ latitude: 51.6432, longitude: 0.0801, accuracy: 10 });
    await settleCamera(page);
    const size = page.viewportSize();
    await page.setViewportSize({ width: size.width, height: size.height - 60 });
    await settleCamera(page);
    const after = await canvasViewport(page);
    expect(Math.abs(after.scale / placed.scale - 1), "zoom is where it was left").toBeLessThan(0.01);
    expect(Math.abs(after.tx - placed.tx) + Math.abs(after.ty - placed.ty) / 1000, "position is where it was left").toBeLessThan(60);
    await expect(page.getByRole("button", { name: "Back to the walk" })).toBeVisible();
  });

  for (const scheme of ["light", "dark"]) {
    test(`snapshot: a walk with its map moved away shows Back to the walk, ${scheme}`, async ({ page }) => {
      await page.clock.setFixedTime(FIXED_NOW);
      await openWalkAndSettle(page, scheme);
      await panMap(page, 110, 70);
      await expect(page.getByRole("button", { name: "Back to the walk" })).toBeVisible();
      await settleMapIconsAndDraw(page);
      await expect(page).toHaveScreenshot(`walk-back-to-the-walk-${scheme}.png`);
    });
  }
});

test.describe("the /walks page", () => {
  test("the top-level Walks page frames the forest itself (routes that run beyond it leave the map) and draws no walking radius", async ({ page }) => {
    await open(page, "/walks", { beta: true });
    await page.waitForFunction(() => loadedWalks() && loadedTowns() && loadedTowns().length);
    await waitForUiToSettle(page);
    await settleCamera(page);
    const view = await page.evaluate(() => {
      const box = els.canvas.getBoundingClientRect();
      const f = box.width / state.canvasLogicalWidth;
      const sheet = els.inspector.getBoundingClientRect();
      const bottom = isBottomSheetLayout();
      const visible = (lon, lat) => {
        const at = worldToScreen(projectLonLat(lon, lat));
        const x = box.left + at.x * f;
        const y = box.top + at.y * f;
        const covered = bottom ? y > sheet.top : x > sheet.left;
        return x >= box.left && x <= box.right && y >= box.top && y <= box.bottom && !covered;
      };
      // The map is on the forest: its widest stretch of towns shares the screen, not the whole route set.
      const towns = loadedTowns();
      const centres = towns.map((town) => visible((town.bounds[0] + town.bounds[2]) / 2, (town.bounds[1] + town.bounds[3]) / 2));
      return { visibleTowns: centres.filter(Boolean).length, towns: centres.length, ringOff: walkingRadiusOff() };
    });
    expect(view.towns).toBeGreaterThan(0);
    expect(view.visibleTowns, "every town of the forest is on the visible map").toBe(view.towns);
    expect(view.ringOff, "no walking radius on the all-walks page").toBe(true);
  });

  test("the /walks page frames the forest, lists every walk under its towns and hands over to Nearby", async ({ page }) => {
    await open(page, "/walks", { beta: true });
    await test.step("opens straight from the address and without the beta is Nearby", async () => {
      await page.waitForFunction(() => loadedWalks());
      await expect(page.locator("#inspectorBody .walks-town-group").first()).toBeVisible();
      await expect(page).toHaveURL(/\/walks$/);
    });
    await test.step("lists every walk under each town it passes through on the /walks page", async () => {
      await page.waitForFunction(() => loadedWalks());
      const groups = page.locator("#inspectorBody .walks-town-group");
      expect(await groups.count()).toBeGreaterThanOrEqual(9);
      // The Boudica walk passes through Loughton and Theydon Bois: it is listed under both.
      for (const slug of ["loughton", "theydon-bois"]) {
        await expect(page.locator(`#inspectorBody [data-walks-town="${slug}"] .walk-card[data-walk-id="boudica-and-the-hillforts"]`)).toHaveCount(1);
      }
      const total = await page.evaluate(() => loadedWalks().length);
      expect(total).toBeGreaterThanOrEqual(45);
    });
    await test.step("the /walks page has no title, no walk total and no nearest-to-you line, and heads each place's walks with the shared section heading", async () => {
      await page.waitForFunction(() => loadedWalks());
      const group = page.locator("#inspectorBody .walks-town-group").first();
      await expect(group).toBeVisible();
      const body = page.locator("#inspectorBody");
      await expect(body.locator(".nearby-walks > .nearby-walks-head h3")).toHaveCount(1);
      expect((await body.locator(".nearby-walks > .nearby-walks-head h3").boundingBox()).height, "the heading is for screen readers only").toBeLessThanOrEqual(1);
      await expect(body.locator(".walks-count")).toHaveCount(0);
      await expect(page.locator("#inspectorType")).not.toContainText(/nearest|around/i);
      const heading = group.locator(".detail-section-heading");
      await expect(heading).toBeVisible();
      await expect(heading).not.toBeEmpty();
      const headBox = await heading.boundingBox();
      const card = await group.locator(".walk-card").first().boundingBox();
      expect(card.y, "the walks sit below the heading").toBeGreaterThanOrEqual(headBox.y + headBox.height - 1);
    });
    await test.step("ends with an Explore other places link to the towns map", async () => {
      await page.waitForFunction(() => loadedWalks());
      const link = page.locator("#inspectorBody").getByRole("link", { name: "Explore other places" });
      await expect(link).toHaveAttribute("href", "/places/");
    });
    await test.step("the Walks page frames the whole forest, not a walking-radius area, while the walks are still loading", async () => {
      await page.waitForFunction(() => loadedWalks());
      await waitForUiToSettle(page);
      const points = await page.evaluate(() => {
        const real = walksRegistry.walks;
        walksRegistry.walks = null;
        try {
          const box = (list) => ({ minX: Math.min(...list.map((p) => p.x)), maxX: Math.max(...list.map((p) => p.x)), minY: Math.min(...list.map((p) => p.y)), maxY: Math.max(...list.map((p) => p.y)) });
          return { loading: box(nearbyCameraFitPoints()), towns: box(allTownsFitPoints()), ringOff: walkingRadiusOff() };
        } finally { walksRegistry.walks = real; }
      });
      expect(points.ringOff).toBe(true);
      for (const side of ["minX", "maxX", "minY", "maxY"]) {
        expect(points.loading[side], `the forest's towns frame the map (${side}) until the walks arrive`).toBeCloseTo(points.towns[side], 6);
      }
    });
    await test.step("tapping Nearby on the /walks page switches the panel to the Nearby list", async () => {
      await page.waitForFunction(() => loadedWalks());
      await expect(page.locator("#inspectorBody .walks-town-group").first()).toBeVisible();
      await goNearbyOpen(page);
      await expect(page).toHaveURL(/\/nearby/);
      await expect(page.locator("#inspectorBody .walk-card, #inspectorBody .walks-town-group, #inspectorBody .nearby-walks")).toHaveCount(0);
      await expect(page.getByRole("navigation", { name: "Filter nearby places" })).toBeVisible();
    });
  });

  test("choosing another chip on the Walks page brings the walking radius back", async ({ page }) => {
    await open(page, "/walks", { beta: true });
    await page.waitForFunction(() => loadedWalks());
    await waitForUiToSettle(page);
    expect(await page.evaluate(() => walkingRadiusOff())).toBe(true);
    await page.evaluate(() => setOverviewFilters(["trees"], { persist: false }));
    await waitForUiToSettle(page);
    expect(await page.evaluate(() => walkingRadiusOff()), "the ring applies to another filter").toBe(false);
  });

  test("All walks from an open walk returns to the grouped walks page without stacking history", async ({ page }) => {
    await open(page, "/walks", { beta: true });
    await page.waitForFunction(() => loadedWalks());
    await test.step("All walks from a walk opened on /walks does not stack a second /walks entry; Back goes to the walk's page before", async () => {
      const before = await page.evaluate(() => history.length);
      await page.locator("#inspectorBody .walk-card").first().click();
      await expect(page.locator("#inspectorBody .walk-detail")).toBeVisible();
      await page.evaluate(() => openWalksPage());
      await expect(page).toHaveURL(/\/walks$/);
      await waitForUiToSettle(page);
      expect(await page.evaluate(() => history.length), "the walk, then one /walks entry").toBe(before + 2);
      await page.goBack();
      await expect(page).toHaveURL(/\/walks\/[^/]+$/);
      await page.goBack();
      await expect(page).toHaveURL(/\/walks$/);
    });
    await test.step("All walks from an open walk shows the grouped walks page, not the plain Nearby list", async () => {
      await page.locator("#inspectorBody .walk-card").first().click();
      await expect(page.locator("#inspectorBody .walk-detail")).toBeVisible();
      await page.evaluate(() => openWalksPage());
      await expect(page).toHaveURL(/\/walks$/);
      await expect(page.locator("#inspectorBody .walks-town-group").first()).toBeVisible();
      await expect(page.getByRole("heading", { name: "Nearby", level: 2 })).toHaveCount(0);
    });
  });

  test("a hard load of /nearby shows the Nearby list, not the walks, even when the Walks chip was the saved filter", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("forest-finds-filter-state-v1", JSON.stringify({ filters: ["walks"], expandedGroups: [] })));
    await open(page, "/nearby", { beta: true });
    await expect(page).toHaveURL(/\/nearby/);
    await expect(page.locator("#inspectorBody .walk-card, #inspectorBody .walks-town-group, #inspectorBody .nearby-walks")).toHaveCount(0);
    await expect(page.getByRole("navigation", { name: "Filter nearby places" })).toBeVisible();
  });

  test("without the beta /walks shows Nearby, not the walks", async ({ page }) => {
    await open(page, "/walks", { beta: false });
    await expect(page).toHaveURL(/\/nearby$/);
    await expect(page.locator("#inspectorBody .walk-card, #inspectorBody .walks-town-group")).toHaveCount(0);
  });

  test("a /walks/<id> link on an offline first visit does not wait for ever: it ends on Nearby with a notice", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await page.addInitScript(() => {
      try { localStorage.removeItem("ff-features-v1"); } catch {}
      Object.defineProperty(Navigator.prototype, "onLine", { get: () => false, configurable: true });
    });
    await page.route("**/api/features**", (route) => route.abort());
    await page.goto("/walks/save-the-forest");
    await expect(page).not.toHaveURL(/\/walks\/save-the-forest/, { timeout: 20000 });
    await expect(page.locator("#inspectorTitle")).not.toHaveText("Save the forest");
  });

  test("walk route lines take taps on Nearby only: on Settings a tap on a line does not open the walk", async ({ page }) => {
    await open(page, "/walks", { beta: true });
    await page.waitForFunction(() => loadedWalks() && walkMapLines().length > 0);
    const lineAt = () => page.evaluate(() => {
      const [{ route }] = walkMapLines();
      const rect = (els.mapStage || els.canvas).getBoundingClientRect();
      const at = worldToScreen(route[Math.floor(route.length / 2)]);
      const dpr = pixelRatio();
      return { x: rect.left + at.x / dpr, y: rect.top + at.y / dpr, onNearby: walkStartAtScreenPoint(at) !== null };
    });
    expect((await lineAt()).onNearby, "on Nearby the line is a tap target").toBe(true);
    await page.evaluate(() => openSettings());
    await waitForUiToSettle(page);
    expect(await page.evaluate(() => walkMapLines().length), "no route lines on Settings").toBe(0);
    const point = await page.evaluate(() => {
      const walk = loadedWalks().find((w) => w.route && w.route.length >= 2);
      const rect = (els.mapStage || els.canvas).getBoundingClientRect();
      const at = worldToScreen(walkWorldPoints(walk).route[Math.floor(walk.route.length / 2)]);
      const dpr = pixelRatio();
      return { x: rect.left + at.x / dpr, y: rect.top + at.y / dpr };
    });
    await page.mouse.click(point.x, point.y);
    await expect(page.locator("#inspectorBody .walk-detail")).toHaveCount(0);
    await expect(page).not.toHaveURL(/\/walks\/[a-z]/);
  });

  test("checking in again quickly leaves one confetti canvas, not a stack", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await open(page, "/walks/save-the-forest", { beta: true });
    await page.evaluate(() => { for (let i = 0; i < 4; i += 1) walkConfettiBurst({ x: 100 + i, y: 200 }); });
    await expect(page.locator("canvas.walk-confetti")).toHaveCount(1);
  });

  test("on an open walk the page stays inert behind a share sheet, and a stop pin opens its stop", async ({ page }) => {
    await open(page, "/walks/save-the-forest", { beta: true });
    await test.step("closing the town picker leaves the page behind an open share sheet inert", async () => {
      const stillInert = await page.evaluate(() => {
        const sheet = document.createElement("div");
        document.body.appendChild(sheet);
        inertPageBehind(sheet);
        const picker = document.createElement("div");
        document.body.appendChild(picker);
        restorePageBehind(picker); // what dismissing the picker does
        const result = Boolean(document.getElementById("inspector").closest("[inert]"));
        restorePageBehind(sheet);
        sheet.remove(); picker.remove();
        return { whileSheetOpen: result, afterSheetCloses: Boolean(document.getElementById("inspector").closest("[inert]")) };
      });
      expect(stillInert).toEqual({ whileSheetOpen: true, afterSheetCloses: false });
    });
    await test.step("tapping a numbered stop pin on the walk map opens that stop, not the place beside it", async () => {
      await settleCamera(page);
      const at = await page.evaluate(() => {
        const walk = loadedWalkById(state.selected.walkId);
        const p = worldToScreen(projectLonLat(walk.stops[2].lon, walk.stops[2].lat));
        const box = els.canvas.getBoundingClientRect();
        const factor = box.width / state.canvasLogicalWidth;
        return { x: box.left + p.x * factor, y: box.top + (p.y - 14 * pixelRatio()) * factor };
      });
      await page.evaluate(() => { const banner = document.getElementById("consentBanner"); if (banner) banner.remove(); }); // it would cover the pin
      await page.mouse.click(at.x, at.y);
      expect(await page.evaluate(() => ({ type: state.selected.type, stop: state.selected.stopIndex }))).toEqual({ type: "walk", stop: 2 });
    });
  });

  test("a town's Walks tab says 'Walks in <Town>', with no ordering caption, no Explore button, no distance chip and no location marker", async ({ page, context }) => {
    await context.grantPermissions(["geolocation"]);
    await context.setGeolocation({ latitude: 51.6415, longitude: 0.0780, accuracy: 10 });
    await open(page, "/places/buckhurst-hill/walks/", { beta: true });
    await expect(page.locator("#inspectorBody .nearby-walks h3")).toHaveText("Walks in Buckhurst Hill");
    const headingBox = await page.locator("#inspectorBody .nearby-walks h3").boundingBox();
    expect(headingBox.height, "the town's Walks tab shows no visible title: the heading is for screen readers only").toBeLessThanOrEqual(1);
    await expect(page.locator("#inspectorBody")).not.toContainText(/nearest .* first|walks through/i);
    await expect(page.locator("#inspectorType .list-cta-link[data-explore-forest], #inspectorType [data-town-away]")).toHaveCount(0);
    const drawn = await page.evaluate(() => { const real = hasRealLocation(); return { real, shown: walksPageShowing() }; });
    expect(drawn.shown, "the walks page is on and does not draw the reader").toBe(true);
  });

  test("on a walk the step bars open any stop, and a stop chosen in the list shows its route and a bigger pulsing pin", async ({ page, context }) => {
    await context.grantPermissions(["geolocation"]);
    await context.setGeolocation({ latitude: 51.6415, longitude: 0.0780, accuracy: 10 });
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await open(page, "/walks/save-the-forest", { beta: true });
    await page.waitForFunction(() => hasRealLocation());
    await page.locator("[data-walk-stop='1']").click();
    await expect(page.locator(".walk-stop-title")).toContainText(/\S/);
    const bars = page.locator("[data-walk-segment]");
    expect(await bars.count()).toBeGreaterThan(2);
    const state = await page.evaluate(() => ({ stop: state.selected.stopIndex, target: state.selected.navTarget && state.selected.navTarget.name, type: state.selected.type }));
    expect(state.stop).toBe(1);
    expect(state.type, "stays on the walk, not a nearby place").toBe("walk");
    expect(state.target, "routes to that stop").toBe(await page.evaluate(() => loadedWalkById(state.selected.walkId).stops[1].name));
    const last = (await bars.count()) - 1;
    await page.evaluate(() => { const banner = document.getElementById("consentBanner"); if (banner) banner.remove(); }); // the 3D-view card sits over the step bars on a phone
    await bars.nth(last).click();
    expect(await page.evaluate(() => state.selected.stopIndex)).toBe(last);
    await bars.nth(0).click();
    expect(await page.evaluate(() => state.selected.stopIndex)).toBe(0);
    await expect(bars.nth(0)).toHaveAttribute("aria-current", "step");
  });

  // A town tile in the walk screen keeps its tagline on one line with an ellipsis (c6c5fdbcd), so it is clipped by design: every other line must fit.
  test("the walk screen keeps every line inside its box and offers a single Start the walk button", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await open(page, "/walks/save-the-forest", { beta: true });
    await expect(page.getByRole("button", { name: "Start the walk" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Navigate to the start" })).toHaveCount(0);
    const overflow = await page.evaluate(() => Array.from(document.querySelectorAll("#inspectorBody .walk-detail *")).filter((el) => el.scrollWidth > el.clientWidth + 1 && !el.closest(".sr-only") && !el.closest(".town-row") && getComputedStyle(el).overflow !== "visible" ).map((el) => el.className));
    expect(overflow).toEqual([]);
    await page.locator("[data-walk-stop='1']").click();
    const box = await page.evaluate(() => { const fact = document.querySelector(".walk-fact"); return { fact: fact ? fact.scrollWidth <= fact.clientWidth + 1 : true }; });
    expect(box).toEqual({ fact: true });
  });

  test("snapshot: beta off, /places/loughton/walks/ shows the town page without the Walks tab", async ({ page }) => {
    await page.clock.setFixedTime(FIXED_NOW);
    await open(page, "/places/loughton/walks/", { beta: false });
    await expect(page.locator("#inspectorBody .town-about")).toBeVisible();
    await expect(page.locator("#inspectorBody .town-tabs").getByRole("link")).toHaveText(["About", "Nearby"]);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("walks-beta-off-town-page.png");
  });

  test("snapshot: walks page loading", async ({ page }) => {
    await page.clock.setFixedTime(FIXED_NOW);
    await holdBootReadsOpen(page);
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    await page.route("**/data/towns.json", async (route) => { await gate; await route.continue(); });
    // Not open(): that waits for the towns this holds back.
    await skipOnboarding(page);
    await mockCowApi(page);
    await page.route("**/api/features**", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ community: true }) }));
    await gotoAndWaitForMap(page, "/walks");
    await page.waitForFunction(() => loadedWalks() && state.dataLoaded && !loadedTowns());
    await expect(page.locator("#inspectorBody .walks-skeleton .walk-skel-heading")).toBeVisible();
    await expect(page.locator("#inspectorBody .walks-skeleton .walk-skel-map").first()).toBeVisible();
    await expect(page.locator("#inspectorBody .walk-list:not([aria-hidden]) > li")).toHaveCount(0);
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("walks-page-loading.png");
    release();
  });

  test("snapshot: walks page", async ({ page }) => {
    await page.clock.setFixedTime(FIXED_NOW);
    await open(page, "/walks", { beta: true });
    await page.waitForFunction(() => loadedWalks());
    await expect(page.locator("#inspectorBody .walks-town-group").first()).toBeVisible();
    const coinChip = page.locator("#inspectorBody .walk-card .walk-card-coin-total").first();
    await expect(coinChip, "a curated walk card shows what it can earn").toBeVisible();
    await expect(coinChip).toContainText(/\+\d+/);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("walks-page.png");
  });

  for (const scheme of ["light", "dark"]) {
    test(`snapshot: walks page bottom with the Explore other places row, ${scheme}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await page.clock.setFixedTime(FIXED_NOW);
      await open(page, "/walks", { beta: true });
      await page.waitForFunction(() => loadedWalks());
      const link = page.locator("#inspectorBody .list-cta-link[data-explore-forest]");
      await expect(link).toBeVisible();
      await page.evaluate(() => { document.querySelector(".inspector-scroll").scrollTop = 1e6; });
      await link.scrollIntoViewIfNeeded();
      await settleMapIconsAndDraw(page);
      await expect(page).toHaveScreenshot(`walks-page-explore-row-${scheme}.png`);
    });
  }

  // Walks are picked by the state they are in, not by id, so regenerating the routes cannot leave a snapshot on the wrong walk.
  const WALK_DOC = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "..", "data", "walks.json"), "utf8"));
  const walkInState = (state, predicate) => {
    const walk = WALK_DOC.walks.find(predicate);
    if (!walk) throw new Error(`data/walks.json has no walk ${state}; this snapshot needs one`);
    return walk;
  };
  const GAP_STATES = [
    ["a walk with no walkable route shows its stops and no line", "with no route", (w) => !w.route && !w.routeKind, "walk-no-route.png"],
    ["a walk with one leg undrawn shows the gap, not a straight line", "with a gap inside its route", (w) => w.route && (w.routeGaps || []).some((g) => g < w.route.length - 1), "walk-route-gap.png"],
  ];
  for (const [label, state, predicate, shot] of GAP_STATES) {
    test(`snapshot: ${label}`, async ({ page }) => {
      const { id } = walkInState(state, predicate);
      await page.clock.setFixedTime(FIXED_NOW);
      await open(page, `/walks/${id}`, { beta: true });
      await page.waitForFunction(() => loadedWalks());
      await expect(page.locator("#inspectorBody .walk-detail")).toBeVisible();
      await settleMapIconsAndDraw(page);
      await expect(page).toHaveScreenshot(shot);
    });
  }

  // No walk in today's data ends on an undrawn leg, so one is made: a walk's line is cut short of its end and the last point
  // kept, with the leg between them marked as a gap. A straight line drawn across it would show.
  test("snapshot: a walk whose last leg is undrawn ends where the road does", async ({ page }) => {
    const doc = structuredClone(WALK_DOC);
    const walk = doc.walks.find((w) => w.id === "veteran-tree-walk");
    walk.route = [...walk.route.slice(0, -40), walk.route.at(-1)];
    walk.routeGaps = [walk.route.length - 1];
    await page.route("**/data/walks.json", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify(doc) }));
    await page.clock.setFixedTime(FIXED_NOW);
    await open(page, `/walks/${walk.id}`, { beta: true });
    await page.waitForFunction(() => loadedWalks());
    await expect(page.locator("#inspectorBody .walk-detail")).toBeVisible();
    expect(await page.evaluate((id) => walkRoutePieces(loadedWalkById(id)).map((piece) => piece.length), walk.id)).toEqual([walk.route.length - 1]);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("walk-route-end-gap.png");
  });

  test("snapshot: trail walk, start marker only", async ({ page }) => {
    await page.clock.setFixedTime(FIXED_NOW);
    await open(page, "/walks/nazeing-country-walk", { beta: true });
    await page.waitForFunction(() => loadedWalks());
    await expect(page.locator("#inspectorBody .walk-detail")).toBeVisible();
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("walk-trail-start-only.png");
  });

  test("a trail walk lists its route source as a Sources row that opens in a new tab", async ({ page }) => {
    await page.clock.setFixedTime(FIXED_NOW);
    await open(page, "/walks/nazeing-country-walk", { beta: true });
    await page.waitForFunction(() => loadedWalks());
    const block = page.locator("#inspectorBody .walk-detail .sources-block");
    await expect(block.getByRole("heading", { name: "Sources" })).toBeVisible();
    const row = block.getByRole("link", { name: /Route source/ });
    await expect(row).toHaveAttribute("target", "_blank");
    await expect(row).toHaveAttribute("href", /^https:\/\//);
    expect((await row.boundingBox()).height).toBeGreaterThanOrEqual(44);
  });

  test("a direct visit of /walks/<id>/ without script shows no walk (walks are beta-only), and the beta app then keeps its address", async ({ browser, baseURL, page }) => {
    const context = await browser.newContext({ baseURL, javaScriptEnabled: false });
    const staticPage = await context.newPage();
    try {
      const response = await staticPage.goto("/walks/buckhurst-hill-pub-crawl/");
      expect(response.status()).toBe(200);
      await expect(staticPage.locator("#inspectorBody .walk-static, #inspectorBody .walk-static-stops")).toHaveCount(0);
      expect(await staticPage.content()).not.toMatch(/Buckhurst Hill pub crawl/i);
    } finally {
      await context.close();
    }
    await open(page, "/walks/buckhurst-hill-pub-crawl/", { beta: true });
    await page.waitForFunction(() => loadedWalks());
    await expect(page.locator("#inspectorBody .walk-detail")).toBeVisible();
    await expect(page).toHaveURL(/\/walks\/buckhurst-hill-pub-crawl\/?$/);
  });
});

test.describe("walk lines on the map", () => {
  // The canvas pixel under a point of a walk's own route that no other walk's route comes near: what that walk's line looks like on the map.
  async function pixelOnOwnLine(page, walkId) {
    return page.evaluate((id) => {
      const lines = walkMapLines();
      const mine = lines.find((line) => line.walk.id === id);
      const others = lines.filter((line) => line.walk.id !== id).flatMap((line) => line.pieces.flat().map((world) => worldToScreen(world)));
      const near = (point) => others.some((other) => Math.hypot(other.x - point.x, other.y - point.y) < 24 * pixelRatio());
      const rect = els.canvas.getBoundingClientRect();
      const f = rect.width / els.canvas.width;
      // The drawn runs only: a leg with no walkable route is a gap between runs, so a point across it has no line.
      const segments = mine.pieces.flatMap((piece) => piece.slice(1).map((point, i) => [piece[i], point]));
      for (const [from, to] of segments) {
        const a = worldToScreen(from);
        const b = worldToScreen(to);
        const at = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        if (!Number.isFinite(at.x) || at.x < 8 || at.y < 8 || at.x > els.canvas.width - 8 || at.y > els.canvas.height - 8 || near(at)) continue;
        if (walkStartAtScreenPoint(at) === null) continue;
        const sheet = els.inspector.getBoundingClientRect();
        const cx = rect.left + at.x * f;
        const cy = rect.top + at.y * f;
        if (cy > sheet.top && cx > sheet.left && cx < sheet.right) continue;
        return { screen: at, client: { x: cx, y: cy } };
      }
      return null;
    }, walkId);
  }
  // Walk lines are painted on the overlay canvas above the map, so read that layer; its alpha carries the fade, so flatten the pixel over white.
  const lineColourAt = (page, at) => page.evaluate(({ x, y }) => {
    const canvas = els.overlayCanvas;
    const data = canvas.getContext("2d").getImageData(Math.round(x) - 1, Math.round(y) - 1, 3, 3).data;
    let r = 0, g = 0, b = 0;
    for (let i = 0; i < data.length; i += 4) {
      const a = data[i + 3] / 255;
      r += data[i] * a + 255 * (1 - a); g += data[i + 1] * a + 255 * (1 - a); b += data[i + 2] * a + 255 * (1 - a);
    }
    const n = data.length / 4;
    return [r / n, g / n, b / n];
  }, at);
  const settleDraw = (page) => page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(resolve))))));

  test("hovering a walk's line fades the other walks, and leaving the line brings them back", { tag: "@desktop" }, async ({ page, isMobile }) => {
    test.skip(isMobile, "the touch twin is the long-press test below");
    await open(page, "/walks", { beta: true });
    await page.waitForFunction(() => loadedWalks() && walkMapLines().length > 1);
    const ids = await page.evaluate(() => walkMapLines().map((line) => line.walk.id));
    let hovered = null;
    let other = null;
    for (const a of ids) {
      const first = await pixelOnOwnLine(page, a);
      if (!first) continue;
      for (const b of ids) {
        if (b === a) continue;
        const second = await pixelOnOwnLine(page, b);
        if (second) { hovered = { id: a, ...first }; other = { id: b, ...second }; break; }
      }
      if (hovered) break;
    }
    expect(hovered && other, "two walks with a stretch of their own on screen").toBeTruthy();
    await settleDraw(page);
    const before = await lineColourAt(page, other.screen);
    await page.mouse.move(hovered.client.x, hovered.client.y);
    await page.mouse.move(hovered.client.x + 1, hovered.client.y);
    await settleDraw(page);
    const during = await lineColourAt(page, other.screen);
    expect(Math.abs(during[0] - before[0]) + Math.abs(during[1] - before[1]) + Math.abs(during[2] - before[2]), "the other walk's line fades").toBeGreaterThan(30);
    const stays = await lineColourAt(page, hovered.screen);
    await page.mouse.move(2, 2);
    await settleDraw(page);
    const after = await lineColourAt(page, other.screen);
    expect(Math.abs(after[0] - before[0]) + Math.abs(after[1] - before[1]) + Math.abs(after[2] - before[2]), "the fade clears when the pointer leaves").toBeLessThan(6);
    expect(stays, "the hovered walk keeps its colour").toBeTruthy();
  });

  test("a long press on a walk's line fades the other walks until the finger lifts", async ({ page, isMobile }) => {
    test.skip(!isMobile, "touch only");
    await open(page, "/walks", { beta: true });
    await page.waitForFunction(() => loadedWalks() && walkMapLines().length > 1);
    const ids = await page.evaluate(() => walkMapLines().map((line) => line.walk.id));
    let hovered = null;
    let other = null;
    for (const a of ids) {
      const first = await pixelOnOwnLine(page, a);
      if (!first) continue;
      for (const b of ids) {
        if (b === a) continue;
        const second = await pixelOnOwnLine(page, b);
        if (second) { hovered = { id: a, ...first }; other = { id: b, ...second }; break; }
      }
      if (hovered) break;
    }
    expect(hovered && other, "two walks with a stretch of their own on screen").toBeTruthy();
    await settleDraw(page);
    const before = await lineColourAt(page, other.screen);
    const url = page.url();
    // The first-visit location card would sit over the line and take the touch.
    await page.evaluate(() => { const banner = document.getElementById("consentBanner"); if (banner) banner.remove(); });
    // A touch held still on the line (CDP touch events: the real long-press gesture).
    const client = await page.context().newCDPSession(page);
    await client.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: hovered.client.x, y: hovered.client.y }] });
    await page.waitForTimeout(700);
    await settleDraw(page);
    const during = await lineColourAt(page, other.screen);
    expect(Math.abs(during[0] - before[0]) + Math.abs(during[1] - before[1]) + Math.abs(during[2] - before[2]), "the other walk's line fades while pressed").toBeGreaterThan(30);
    await client.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await settleDraw(page);
    const after = await lineColourAt(page, other.screen);
    expect(Math.abs(after[0] - before[0]) + Math.abs(after[1] - before[1]) + Math.abs(after[2] - before[2]), "lifting the finger clears the fade").toBeLessThan(6);
    expect(page.url(), "the long press opens nothing").toBe(url);
  });

  test("Nearby draws no walk lines, even with the Walks chip on", async ({ page }) => {
    await open(page, "/walks", { beta: true });
    await page.waitForFunction(() => loadedWalks() && walkMapLines().length > 0);
    await page.evaluate(() => { state.walksPage = false; state.townSlug = null; history.replaceState({}, "", "/nearby"); setOverviewFilters([WALKS_FILTER_KEY], { persist: false }); });
    await waitForUiToSettle(page);
    expect(await page.evaluate(() => walkMapLines().length), "no walk line on Nearby").toBe(0);
  });

  test("each walk keeps its own route colour, while an open walk's button stays gold", async ({ page }) => {
    await open(page, "/walks", { beta: true });
    await page.waitForFunction(() => loadedWalks() && walkMapLines().length > 1);
    await test.step("on the walks page each walk has its own route colour, shared by its card and its map line", async () => {
      const lines = await page.evaluate(() => walkMapLines().map((line) => ({ id: line.walk.id, colour: line.colour })));
      expect(new Set(lines.map((line) => line.colour)).size, "different walks, different colours").toBeGreaterThan(1);
      const card = await page.evaluate((id) => {
        const el = document.querySelector(`.walk-card[data-walk-id="${id}"]`);
        return el ? getComputedStyle(el).getPropertyValue("--walk-colour").trim() : null;
      }, lines[0].id);
      expect(card, "the card carries the same colour as its line").toBe(lines[0].colour);
    });
    await test.step("an open walk's primary button is the shared gold, whatever the walk's colour", async () => {
      const id = await page.evaluate(() => walkMapLines()[1].walk.id);
      await page.evaluate((walkId) => openWalk(walkId), id);
      await expect(page.locator("#inspectorBody .walk-detail")).toBeVisible();
      await waitForUiToSettle(page);
      const gold = await page.evaluate(() => { const probe = document.createElement("i"); probe.style.color = "var(--cta)"; document.body.append(probe); const out = getComputedStyle(probe).color; probe.remove(); return out; });
      await expect(page.locator("#inspectorBody .walk-btn-primary").first()).toHaveCSS("background-color", gold);
    });
  });

});

test.describe("the walks lists keep their pictures while the reader's location updates", () => {
  test.use({ geolocation: { latitude: 51.6415, longitude: 0.0780, accuracy: 10 }, permissions: ["geolocation"] });
  for (const urlPath of ["/walks", "/places/loughton/walks/"]) {
    test(`${urlPath}: a walk card's badge picture is the same node after a new location fix`, async ({ page, context }) => {
      await open(page, urlPath, { beta: true });
      await page.waitForFunction(() => loadedWalks() && document.querySelector("#inspectorBody .walk-card .walk-card-icon img"));
      // Checkpoint coins and late map data legitimately change the initial cards; wait for that handover
      // before measuring whether a location fix alone replaces an otherwise unchanged badge.
      await page.evaluate(() => ensureWalkCheckpointsLoaded());
      await waitForNearbyListStable(page);
      await page.evaluate(() => { window.__badge = document.querySelector("#inspectorBody .walk-card .walk-card-icon img"); });
      for (const dLat of [0.0007, 0.0014]) {
        await context.setGeolocation({ latitude: 51.6415 + dLat, longitude: 0.0780, accuracy: 10 });
        await page.waitForFunction((lat) => state.rawUserLocation && Math.abs(state.rawUserLocation.latitude - lat) < 1e-6, 51.6415 + dLat);
      }
      await waitForUiToSettle(page);
      expect(await page.evaluate(() => window.__badge.isConnected && window.__badge === document.querySelector("#inspectorBody .walk-card .walk-card-icon img")), "the badge picture was not re-created").toBe(true);
    });
  }
});

test.describe("the walks pages keep the map in 2D", () => {
  test.use({ geolocation: { latitude: 51.6415, longitude: 0.0780, accuracy: 10 }, permissions: ["geolocation"] });
  test("/places/loughton/walks/ flattens a tilted map and holds it flat", async ({ page }) => {
    await open(page, "/places/loughton/walks/", { beta: true });
    await page.waitForFunction(() => loadedWalks() && state.userLocation);
    await page.evaluate(() => { state.tiltBetaSensor = state.tiltBetaTarget = state.tiltBetaSmoothed = 60; requestDraw(); startCompassSmoothing(); });
    await expect.poll(() => page.evaluate(() => Math.round(state.tiltBetaSmoothed)), { message: "the pitch eases to flat", timeout: 20_000 }).toBe(0);
    expect(await page.evaluate(() => tiltActive()), "the map is not drawn in 3D").toBe(false);
  });
  test("/walks flattens a tilted map and holds it flat, and leaving it gives the 3D view back", async ({ page }) => {
    await open(page, "/walks", { beta: true });
    await test.step("/walks flattens a tilted map and holds it flat", async () => {
      await page.waitForFunction(() => loadedWalks() && state.userLocation);
      await page.evaluate(() => { state.tiltBetaSensor = state.tiltBetaTarget = state.tiltBetaSmoothed = 60; requestDraw(); startCompassSmoothing(); });
      await expect.poll(() => page.evaluate(() => Math.round(state.tiltBetaSmoothed)), { message: "the pitch eases to flat", timeout: 20_000 }).toBe(0);
      expect(await page.evaluate(() => tiltActive()), "the map is not drawn in 3D").toBe(false);
    });
    await test.step("leaving the walks page gives the 3D view back", async () => {
      await page.waitForFunction(() => loadedWalks() && state.userLocation);
      await page.evaluate(() => { state.tiltBetaSensor = state.tiltBetaTarget = state.tiltBetaSmoothed = 60; requestDraw(); startCompassSmoothing(); });
      await expect.poll(() => page.evaluate(() => Math.round(state.tiltBetaSmoothed))).toBe(0);
      await page.evaluate(() => { state.walksPage = false; state.townSlug = null; history.replaceState({}, "", "/nearby"); setOverviewFilters([], { persist: false }); });
      await expect.poll(() => page.evaluate(() => Math.round(state.tiltBetaSmoothed))).toBeGreaterThan(30);
    });
  });
});

test.describe("walk badges, online and offline", () => {
  test.use({ serviceWorkers: "allow" });

  test("idle card preparation does not fetch unseen walk badges; a shown badge is saved and works offline", async ({ page, context }) => {
    const requests = [];
    context.on("request", (request) => {
      if (new URL(request.url()).pathname.includes("/data/icons/walk-badges/")) requests.push(request.url());
    });
    await skipOnboarding(page);
    await mockCowApi(page);
    await page.addInitScript(() => localStorage.setItem("ff-offline-saved-toast-v1", "1"));
    await page.goto("/nearby");
    await page.waitForFunction(() => state.dataLoaded === true && navigator.serviceWorker?.controller, null, { timeout: 60_000 });
    await expect.poll(() => page.evaluate(async () => Boolean(await caches.match("/data/icons/walks-walking.png")))).toBe(true);
    await page.waitForFunction(() => loadedTowns() && loadedWalks());
    await waitForNearbyListStable(page);
    await expect(page.locator("#inspectorBody .walk-card")).toHaveCount(0);
    // Run the real idle queue to completion, including any requested second pass, not just the map's first load.
    await page.evaluate(() => prepareNavScreensWhenIdle());
    await page.waitForFunction(() => !_navScreensPrepareQueued && !_navScreensPrepareRerun);
    expect(await page.evaluate(() => walksEnabled() && walkCardMemo.size > 0), "the feature and idle card markup warm-up are active").toBe(true);
    expect(requests, "no walk-specific badge requests during complete idle preparation").toEqual([]);
    expect(await page.evaluate(async () => {
      const keys = (await Promise.all((await caches.keys()).map(async (name) => (await caches.open(name)).keys()))).flat();
      return keys.map((request) => request.url).filter((url) => url.includes("/data/icons/walk-badges/"));
    }), "no unseen walk badge saved").toEqual([]);

    await page.evaluate(() => chooseTown("loughton"));
    await page.locator("#inspectorBody .town-tabs").getByText("Walks").click();
    const badge = page.locator('#inspectorBody .walk-card img[src*="walk-badges/"]').first();
    const decodedBadge = () => badge.evaluate((img) => img.complete && img.naturalWidth > 0 ? img.currentSrc : "");
    await expect(badge).toBeVisible();
    await badge.scrollIntoViewIfNeeded();
    await expect(badge).toBeInViewport({ ratio: 1 });
    let src;
    await expect.poll(async () => Boolean(src = await decodedBadge())).toBe(true);
    expect(new URL(src).pathname).toMatch(/\/walk-badges\/[^/]+-(96|192|384)\.png$/);
    expect(requests).toContain(src);
    await expect.poll(() => page.evaluate(async (url) => Boolean(await caches.match(url)), src)).toBe(true);
    // Compare the cache's actual bytes before a fetch could itself save the badge.
    expect(await page.evaluate(async (url) => {
      const shown = new Uint8Array(await (await caches.match(url)).arrayBuffer());
      const fallback = new Uint8Array(await (await caches.match("/data/icons/walks-walking.png")).arrayBuffer());
      return shown.length > 0 && (shown.length !== fallback.length || shown.some((byte, i) => byte !== fallback[i]));
    }, src), "the visible card decoded and saved its real responsive badge, not the plain walking fallback").toBe(true);

    await context.setOffline(true);
    await page.waitForFunction(() => !navigator.onLine);
    await page.locator("#inspectorBody .town-tabs").getByText("About").click();
    await page.locator("#inspectorBody .town-tabs").getByText("Walks").click();
    await expect(badge).toBeVisible();
    await badge.scrollIntoViewIfNeeded();
    await expect(badge).toBeInViewport({ ratio: 1 });
    await expect.poll(decodedBadge).toBe(src);
    expect(await page.evaluate(async (url) => {
      const saved = new Uint8Array(await (await caches.match(url)).arrayBuffer());
      const offline = new Uint8Array(await (await fetch(url)).arrayBuffer());
      return saved.length === offline.length && saved.every((byte, i) => byte === offline[i]);
    }, src), "the previously shown badge still answers with its own saved bytes offline").toBe(true);
  });
});
