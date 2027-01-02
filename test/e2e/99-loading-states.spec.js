// @ts-check
// Honest loading states while map data is still arriving (progressive enhancement, spec-data-rendering.md
// "Loading states"): the nearest list says its trees are on their way, a walking route says it is being
// worked out instead of showing a crow-flies figure, and Search says paths and roads are still loading.
// Each test holds the relevant requests with page.route and releases them at the end, so the state is
// deterministic. A paused fake clock is not needed: nothing here waits on a timer except the 2s tree bound.
const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, FIXTURE_TREE, waitForUiToSettle, settleMapIconsAndDraw } = require("./helpers");

const FOREST_FIX = { latitude: 51.665, longitude: 0.045, accuracy: 10 };
const TREES = /data\/trees\/|Veteran_Tree_Register/;
const PATHS_AND_ROADS = /data\/local-(paths|roads)\.geojson/;

test.use({ serviceWorkers: "block", geolocation: FOREST_FIX, permissions: ["geolocation"] });

/** Holds every request matching `pattern` until the returned function is called. */
async function hold(page, pattern) {
  let release = () => {};
  const released = new Promise((resolve) => { release = resolve; });
  await page.route(pattern, async (route) => { await released; await route.continue().catch(() => {}); });
  return release;
}

async function stepStatus(page, key) {
  return page.evaluate((k) => document.querySelector(`[data-load-step="${k}"]`)?.className || "", key);
}

async function settle(page, options) {
  await waitForUiToSettle(page);
  await settleMapIconsAndDraw(page, options);
}

async function prepare(page) {
  // Snapshots never depend on the time of day (opening hours, greetings): Date is fixed, timers still run.
  await page.clock.setFixedTime(new Date("2026-06-13T11:00:00Z"));
  await skipOnboarding(page);
  await mockCowApi(page);
  await page.addInitScript(() => localStorage.setItem("ff-tree-adventure-seen-v1", "1"));
}

async function nearbyWhileTreesLoad(page) {
  await prepare(page);
  const release = await hold(page, TREES);
  await page.goto("/app.html");
  await expect(page.locator('[data-load-step="trees"]')).toHaveClass(/loading/);
  // The list draws once position is known and the (bounded) wait for the trees has passed.
  await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
  return release;
}

test.describe("Nearby while the veteran trees are still loading", () => {
  test("the line above the list says its trees are on their way, and goes once they land", async ({ page }) => {
    const release = await nearbyWhileTreesLoad(page);
    const summary = page.locator("#inspectorBody .nearby-summary-loading");
    await expect(summary).toContainText("Loading veteran trees\u2026");
    // It stands in the summary line above the list, so it is on screen with the first rows.
    await expect(page.locator("#inspectorBody .nearby-summary .nearby-summary-loading")).toBeVisible();
    // Nothing is added below the list.
    await expect(page.locator("#inspectorBody .nearby-loading-note")).toHaveCount(0);
    // Announced through the one persistent live region: a line inserted into a list that is rewritten wholesale is not reliably read out.
    await expect(page.locator("#inspectorStatus")).toHaveText("Loading veteran trees\u2026");
    release();
    await expect(summary).toHaveCount(0);
    await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
    await expect(page.locator("#inspectorStatus")).not.toHaveText("Loading veteran trees\u2026");
  });

  test("a heading that really changes is still announced over the loading line", async ({ page }) => {
    const release = await nearbyWhileTreesLoad(page);
    try {
      await settle(page);
      const status = page.locator("#inspectorStatus");
      await expect(status).toHaveText("Loading veteran trees\u2026");
      await page.evaluate(() => {
        // A queued loading line can overwrite the heading just after it lands, so record every announcement.
        window.__announced = [];
        const region = document.getElementById("inspectorStatus");
        new MutationObserver(() => window.__announced.push(region.textContent))
          .observe(region, { childList: true, characterData: true, subtree: true });
        // Stand in for the heading the app writes, so a Nearby re-render cannot put the old one back before this one is announced.
        const title = document.getElementById("inspectorTitle");
        els.inspectorTitle = document.createElement("h1");
        title.textContent = "A different heading";
      });
      await expect.poll(() => page.evaluate(() => window.__announced)).toContain("A different heading");
    } finally { release(); }
  });

  test("the first row does not move when the trees land and the line goes, leaving an empty unannounced space", async ({ page }) => {
    const release = await nearbyWhileTreesLoad(page);
    const summary = page.locator("#inspectorBody .nearby-summary-loading");
    await expect(summary).toContainText("Loading veteran trees");
    const top = () => page.locator("#inspectorBody .nearest-item").first().evaluate((el) => Math.round(el.getBoundingClientRect().top));
    await settle(page);
    const before = await top();
    release();
    await expect(summary).toHaveCount(0);
    await settle(page);
    expect(await top()).toBe(before);
    const held = page.locator("#inspectorBody .nearby-summary-held");
    await expect(held).toHaveText(/^\s*$/);
    await expect(held).toHaveAttribute("aria-hidden", "true");
  });

  test("snapshot: nearby list while the veteran trees are still loading", async ({ page }) => {
    const release = await nearbyWhileTreesLoad(page);
    await expect(page.locator("#inspectorBody .nearby-summary-loading")).toContainText("Loading veteran trees\u2026");
    await settle(page);
    try {
      await expect(page).toHaveScreenshot("nearby-trees-loading.png", { fullPage: false });
    } finally { release(); }
  });
});

test("a screen redrawn under the same heading does not talk over a loading line", async ({ page }) => {
  await prepare(page);
  await page.goto("/app.html");
  await settle(page);
  const said = await page.evaluate(async () => {
    const status = document.getElementById("inspectorStatus");
    const title = document.getElementById("inspectorTitle");
    // Longer than the announcers' debounce, so nothing queued by boot lands after the line.
    const pause = () => new Promise((resolve) => setTimeout(resolve, 600));
    await pause();
    announceLoadingStatus("Loading test\u2026", "*");
    await pause();
    title.textContent = `${title.textContent}`;
    await pause();
    return status.textContent;
  });
  expect(said).toBe("Loading test\u2026");
});

test("clearing one loading line does not cancel another line's pending announcement", async ({ page }) => {
  await prepare(page);
  await page.goto("/app.html");
  await settle(page);
  await page.evaluate(() => {
    const status = document.getElementById("inspectorStatus");
    // Stand in for the list while the announcement is pending, so the line stays "shown" however the app re-renders under load.
    const realBody = els.inspectorBody;
    els.inspectorBody = { querySelector: (sel) => (sel === ".test-loading-line" ? {} : null) };
    window.__restoreInspectorBody = () => { els.inspectorBody = realBody; };
    // The heading announcer may rewrite the region afterwards, so watch for the line ever being spoken.
    window.__loadingLineSpoken = false;
    new MutationObserver(() => { if (status.textContent === "Loading test\u2026") window.__loadingLineSpoken = true; }).observe(status, { childList: true, characterData: true, subtree: true });
    status.textContent = "";
    announceLoadingStatus("Loading test\u2026", ".test-loading-line");
    // A different line going away (the trees have landed) must leave this one's announcement alone.
    clearLoadingStatus("Loading veteran trees\u2026");
  });
  await expect.poll(() => page.evaluate(() => window.__loadingLineSpoken)).toBe(true);
  await page.evaluate(() => window.__restoreInspectorBody());
});

test("the Nearby loading skeleton is announced as \"Loading places\" and hides its shapes", async ({ page }) => {
  await prepare(page);
  const release = await hold(page, TREES);
  try {
    await page.goto("/app.html");
    const skeleton = page.locator("#inspectorBody .nearby-skeleton");
    await expect(skeleton).toBeVisible();
    await expect(skeleton).toContainText("Loading places");
    // Announced through the persistent #inspectorStatus; the skeleton itself is replaced wholesale, so it is no live region.
    await expect(page.locator("#inspectorStatus")).toHaveText("Loading places\u2026");
    await expect(skeleton).not.toHaveAttribute("role", "status");
    await expect(skeleton.locator(".nearby-skel-rail")).toHaveAttribute("aria-hidden", "true");
    await expect(skeleton.locator(".nearby-skel-list")).toHaveAttribute("aria-hidden", "true");
  } finally { release(); }
});

test.describe("A walking route asked for before paths and roads have arrived", () => {
  async function selectTreeWhilePathsLoad(page) {
    await prepare(page);
    const release = await hold(page, PATHS_AND_ROADS);
    await page.goto(`/nearby#tree=${FIXTURE_TREE.hashKey}`);
    await expect(page.locator("#inspectorTitle")).toContainText(FIXTURE_TREE.commonName);
    return release;
  }

  test("the chip says the route is being worked out, not a straight-line walk, then shows the routed figure", async ({ page }) => {
    const release = await selectTreeWhilePathsLoad(page);
    const chip = page.locator('[data-live-field="distance"]').first();
    await expect(chip).toContainText("Working out the walking route\u2026");
    expect(await stepStatus(page, "paths")).toMatch(/loading/);
    await expect(chip).not.toContainText(/\bmin\b/);
    release();
    await expect(chip).toContainText(/\bmin\b/, { timeout: 30_000 });
    await expect(chip).not.toContainText("Working out");
  });

  test("snapshot: place panel while the walking route is being worked out", async ({ page }) => {
    const release = await selectTreeWhilePathsLoad(page);
    await expect(page.locator('[data-live-field="distance"]').first()).toContainText("Working out the walking route");
    await settle(page, { pathsHeld: true });
    try {
      await expect(page).toHaveScreenshot("place-route-working-out.png", { fullPage: false });
    } finally { release(); }
  });
});

test.describe("The route figure arriving does not move the page under the reader", () => {
  const PAGES = {
    tree: async (page) => {
      await page.goto(`/nearby#tree=${FIXTURE_TREE.hashKey}`);
      await expect(page.locator("#inspectorTitle")).toContainText(FIXTURE_TREE.commonName);
    },
    place: async (page) => {
      await page.goto("/nearby");
      await page.waitForFunction(() => state.landmarks.some((p) => p.name === "Railway Bell"));
      await page.evaluate(() => { location.hash = `place=${placeHashKey(state.landmarks.find((p) => p.name === "Railway Bell"))}`; });
      await expect(page.locator("#inspectorBody .place-detail")).toBeVisible();
    },
  };
  // A tree the community has confirmed carries a count chip, one more control beside the pill.
  const confirmed = (page) => page.route("**/api/community/overlay", (route) => route.fulfill({ status: 200, contentType: "application/json",
    body: JSON.stringify({ generatedAt: 1, entries: { [`tree:${FIXTURE_TREE.recordNumber}`]: { s: "confirmed", n: 3 } } }) }));
  const VERIFIED_VIEWS = [
    { width: 360, height: 740 }, { width: 390, height: 844 }, { width: 414, height: 896 }, { width: 1280, height: 800 },
    { width: 320, height: 640, textSize: "200%" },
  ];
  // Phone widths, the desktop side panel, and large text.
  const VIEWS = [
    { width: 320, height: 640 }, { width: 375, height: 667 }, { width: 390, height: 844 }, { width: 414, height: 896 }, { width: 430, height: 900 },
    { width: 1280, height: 800 }, { width: 390, height: 844, textSize: "200%" },
  ];

  const CASES = [
    ...Object.entries(PAGES).flatMap(([kind, open]) => VIEWS.map((view) => ({ kind, open, ...view }))),
    ...VERIFIED_VIEWS.map((view) => ({ kind: "confirmed tree", open: PAGES.tree, verified: true, ...view })),
  ];

  for (const { kind, open, verified, width, height, textSize } of CASES) {
      const at = `${width}px${textSize ? ` with ${textSize} text` : ""}`;
      test(`a ${kind} page's related cards stay put when the route arrives, at ${at} @desktop`, async ({ page }) => {
        await page.setViewportSize({ width, height });
        await prepare(page);
        if (verified) await confirmed(page);
        const release = await hold(page, PATHS_AND_ROADS);
        await open(page);
        if (verified) await expect(page.locator("#inspectorBody .detail-top-row .community-verified-chip")).toBeVisible();
        if (textSize) await page.evaluate((size) => { document.documentElement.style.fontSize = size; window.dispatchEvent(new Event("resize")); }, textSize);
        const chip = page.locator('#inspectorBody [data-live-field="distance"] .walk-chip');
        await expect(chip).toHaveRole("status");
        await expect(chip).toHaveText("Working out the walking route\u2026");
        // Where the first related card sits within the page, so scrolling cannot change the answer.
        const cardTop = () => page.locator("#inspectorBody .nearest-item").first().evaluate((el) =>
          Math.round(el.getBoundingClientRect().top - document.getElementById("inspectorBody").getBoundingClientRect().top));
        // Any line of the chip's words outside the chip's own box (its scroll size also counts the 44px hit area).
        const clipped = () => chip.evaluate((el) => {
          const box = el.getBoundingClientRect();
          const words = document.createRange();
          words.selectNodeContents(el.querySelector(".walk-chip-values"));
          return [...words.getClientRects()].some((r) => r.left < box.left - 1 || r.right > box.right + 1 || r.top < box.top - 1 || r.bottom > box.bottom + 1);
        });
        await settle(page, { pathsHeld: true });
        const before = await cardTop();
        expect(await clipped(), "pending words cut off").toBe(false);
        const rowHeight = () => page.locator("#inspectorBody .detail-top-row").evaluate((el) => Math.round(el.getBoundingClientRect().height));
        const rowBefore = await rowHeight();
        release();
        await expect(chip).toContainText(/min\b/, { timeout: 30_000 });
        await expect(chip).not.toHaveClass(/walk-chip--enter/);
        await settle(page);
        expect(await rowHeight()).toBe(rowBefore);
        expect(await cardTop()).toBe(before);
        expect(await clipped(), "figure cut off").toBe(false);
      });
  }

  test.describe("with no location shared", () => {
    test.use({ geolocation: undefined, permissions: [] });

    for (const width of [320, 360, 390]) {
      test(`a place page's buttons have no empty line above them, at ${width}px`, async ({ page }) => {
        await page.setViewportSize({ width, height: 740 });
        await prepare(page);
        await PAGES.place(page);
        await settle(page);
        await expect(page.locator('#inspectorBody .detail-top-row [data-action="walk-from-my-location"]')).toBeVisible();
        const gaps = await page.locator("#inspectorBody .detail-top-row").evaluate((row) => {
          const slot = row.querySelector('[data-live-field="distance"]').getBoundingClientRect();
          const actions = row.querySelector(".detail-top-actions").getBoundingClientRect();
          // Where the slot wraps onto its own line, the buttons follow straight on from it.
          return {
            above: Math.min(slot.top, actions.top) - row.getBoundingClientRect().top,
            between: actions.top >= slot.bottom ? actions.top - slot.bottom : 0,
            rowGap: parseFloat(getComputedStyle(row).rowGap),
          };
        });
        expect(gaps.above).toBeLessThanOrEqual(1);
        expect(gaps.between).toBeLessThanOrEqual(gaps.rowGap + 1);
      });
    }
  });
});

test.describe("Search while paths and roads are still loading", () => {
  async function openSearchWhilePathsLoad(page) {
    await prepare(page);
    const release = await hold(page, PATHS_AND_ROADS);
    await page.goto("/nearby/search");
    await expect(page.locator("#mapSearchInput")).toBeVisible();
    await page.waitForFunction(() => ["trees", "places"].every((k) => /done|error/.test(document.querySelector(`[data-load-step="${k}"]`)?.className || "")));
    return release;
  }

  test("says paths and roads are still loading, then drops the note", async ({ page }) => {
    const release = await openSearchWhilePathsLoad(page);
    const results = page.locator("#mapSearchResults");
    await expect(results).toContainText("Still loading paths and roads, results may be incomplete");
    await page.fill("#mapSearchInput", "zzzzqq");
    await expect(results).not.toContainText("Nothing on the map matches");
    release();
    await expect(results).not.toContainText("Still loading", { timeout: 30_000 });
    await expect(results).toContainText("Nothing on the map matches");
  });

  test("snapshot: search screen while paths and roads are still loading", async ({ page }) => {
    const release = await openSearchWhilePathsLoad(page);
    await expect(page.locator("#mapSearchResults")).toContainText("Still loading paths and roads");
    await settle(page);
    try {
      await expect(page).toHaveScreenshot("search-screen-paths-loading.png", { fullPage: false });
    } finally { release(); }
  });
});

test.describe("when trees or places fail to download", () => {
  const PLACE_FILES = /data\/(boot-places\.json|local-landmarks-[a-z]+\.geojson|epping_forest_folklore_locations\.json|events\.json)/;
  const FAILED_CHUNK = "**/data/trees/chunk-lat5164_lon2.json";
  const notice = (page) => page.locator("#inspectorBody .town-notice");
  const retry = (page) => page.getByRole("button", { name: "Retry" });

  async function placesFail(page) {
    await prepare(page);
    await page.route(PLACE_FILES, (route) => route.abort());
    await page.route(TREES, (route) => route.abort());
    await page.goto("/app.html");
    await expect(notice(page)).toContainText("Couldn't load places and veteran trees. Check your connection.");
  }

  async function oneChunkFails(page) {
    await prepare(page);
    await page.route(FAILED_CHUNK, (route) => route.abort());
    await page.route("**/Veteran_Tree_Register*.json", (route) => route.abort());
    await page.goto("/app.html");
    await expect(notice(page)).toContainText("Couldn't load some veteran trees. Check your connection.", { timeout: 20_000 });
  }

  test("Nearby says so and offers Retry instead of claiming there is nothing nearby", async ({ page }) => {
    await placesFail(page);
    await expect(retry(page)).toBeVisible();
    await expect(page.locator("#inspectorBody")).not.toContainText(/No nearby .* found/);
    await page.unroute(PLACE_FILES);
    await page.unroute(TREES);
    await retry(page).click();
    await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible({ timeout: 20_000 });
    await expect(notice(page)).toHaveCount(0, { timeout: 20_000 });
  });

  test("coming back online tries again by itself", async ({ page }) => {
    await placesFail(page);
    await page.unroute(PLACE_FILES);
    await page.unroute(TREES);
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    await expect(notice(page)).toHaveCount(0, { timeout: 20_000 });
    await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
  });

  test("one failed tree download keeps the other trees, and Retry brings the rest", async ({ page }) => {
    await oneChunkFails(page);
    const kept = await page.evaluate(() => state.trees.length);
    expect(kept).toBeGreaterThan(1000);
    await page.unroute(FAILED_CHUNK);
    await retry(page).click();
    await expect(notice(page)).toHaveCount(0, { timeout: 20_000 });
    expect(await page.evaluate(() => state.trees.length)).toBeGreaterThan(kept);
  });

  test("Retry reopens the remembered place and drops the note saying it could not be shown", async ({ page }) => {
    await prepare(page);
    await page.goto("/find/the-foresters-arms/");
    await page.waitForFunction(() => routerBooting === false && state.selected?.type === "landmark");
    const name = await page.evaluate(() => state.selected.item.name);

    await page.route(PLACE_FILES, (route) => route.abort());
    await page.goto("/nearby");
    await expect(page.locator("#placeDataNote")).toContainText("Couldn't load all place data. Showing Nearby.");
    await page.waitForFunction(() => routerBooting === false);

    await page.unroute(PLACE_FILES);
    await retry(page).click();
    await expect(page.locator("#inspectorTitle")).toContainText(name, { timeout: 20_000 });
    await expect(page.locator("#placeDataNote")).toHaveCount(0);
    await expect(page).toHaveURL(/\/find\/the-foresters-arms\//);
  });

  async function searchAfterFailure(page) {
    await placesFail(page);
    await page.locator("#searchToggle").click();
    await expect(page.locator("#mapSearchInput")).toBeVisible();
  }
  const results = (page) => page.locator("#mapSearchResults");

  test("Search says the download failed and offers Retry instead of saying nothing matches", async ({ page }) => {
    await searchAfterFailure(page);
    await page.fill("#mapSearchInput", "zzzzqq");
    await expect(results(page).locator(".town-notice")).toContainText("Couldn't load places and veteran trees. Check your connection.");
    await expect(results(page)).not.toContainText("No matches");
    // The species lens says the same, not that there are none.
    await page.evaluate(() => setSearchSpecies("oak"));
    await expect(results(page).locator(".town-notice")).toContainText("Couldn't load");
    await expect(results(page)).not.toContainText(/No .* trees found/);
    await page.unroute(PLACE_FILES);
    await page.unroute(TREES);
    await retry(page).click();
    await expect(results(page).locator(".town-notice")).toHaveCount(0, { timeout: 20_000 });
    await expect(results(page).locator(".nearest-item").first()).toBeVisible();
  });

  test("snapshot: search screen when places and trees could not be downloaded", async ({ page }) => {
    await searchAfterFailure(page);
    await page.fill("#mapSearchInput", "zzzzqq");
    await expect(results(page).locator(".town-notice")).toBeVisible();
    await settle(page);
    await expect(page).toHaveScreenshot("search-download-failed.png", { fullPage: false });
  });

  test("snapshot: nearby list when places and trees could not be downloaded", async ({ page }) => {
    await placesFail(page);
    await settle(page);
    await expect(page).toHaveScreenshot("nearby-download-failed.png", { fullPage: false });
  });

  test("snapshot: nearby list with some veteran trees that could not be downloaded", async ({ page, isMobile }) => {
    // Tall enough on a phone for the notice and the rows it still lists to share the sheet.
    if (isMobile) await page.setViewportSize({ width: 393, height: 1100 });
    await oneChunkFails(page);
    await expect(page.locator("#loadingOverlay")).toBeHidden();
    await settle(page);
    await expect(retry(page)).toBeInViewport();
    await expect(page.locator("#inspectorBody .nearest-item").first()).toBeInViewport();
    // The rail and result list sit below the notice, never over its bottom edge.
    const noticeBox = await notice(page).boundingBox();
    const railBox = await page.locator("#inspectorBody .filter-rail").boundingBox();
    const rowBox = await page.locator("#inspectorBody .nearest-item").first().boundingBox();
    expect(noticeBox.y + noticeBox.height).toBeLessThanOrEqual(railBox.y);
    expect(noticeBox.y + noticeBox.height).toBeLessThanOrEqual(rowBox.y);
    await expect(page).toHaveScreenshot("nearby-some-trees-failed.png", { fullPage: false });
  });

  test("snapshot: nearby list while retrying a failed download", async ({ page }) => {
    await placesFail(page);
    await page.unroute(TREES);
    await hold(page, TREES);
    await retry(page).click();
    await expect(page.getByRole("button", { name: "Retrying\u2026" })).toBeDisabled();
    await settle(page);
    await expect(page).toHaveScreenshot("nearby-download-retrying.png", { fullPage: false });
  });
});

test.describe("the generated /nearby page's High Beach line", () => {
  test.use({ permissions: [] });

  test("leaves its space behind when a real fix replaces it, so the first row does not move", async ({ page, context }) => {
    await prepare(page);
    await page.goto("/nearby");
    const line = page.locator("#inspectorBody .nearby-summary");
    await expect(line).toContainText("around High Beach");
    await page.waitForFunction(() => state.dataLoaded && !treesLoading());
    await settle(page);
    const top = () => page.locator("#inspectorBody .nearest-item").first().evaluate((el) => Math.round(el.getBoundingClientRect().top));
    const before = await top();
    await context.grantPermissions(["geolocation"]);
    await context.setGeolocation(FOREST_FIX);
    await page.evaluate(() => locateUser({ initial: false }));
    await page.waitForFunction(() => Boolean(state.userLocation) && !state.userLocation.isDefault);
    await expect(line).toHaveCount(0);
    await settle(page);
    expect(await top()).toBe(before);
    await expect(page.locator("#inspectorBody .nearby-summary-held")).toHaveAttribute("aria-hidden", "true");
  });
});

test.describe("A walking route when the download of the forest paths fails", () => {
  // The only road is far off; the one way from the walker to the tree is a path, so without the paths there is no route.
  const line = (coordinates, properties) => ({ type: "FeatureCollection", features: [{ type: "Feature", properties, geometry: { type: "LineString", coordinates } }] });
  const ROADS = line([[0.045, 51.69], [0.046, 51.69]], { highway: "residential", name: "Distant fixture road" });
  const PATHS = line([[FOREST_FIX.longitude, FOREST_FIX.latitude], [0.0236671, FOREST_FIX.latitude], [0.0236671, 51.6437884]], { highway: "footway" });

  /** Opens the tree while the paths download fails for as long as `fails(asked)` says so. */
  async function selectTree(page, fails) {
    await prepare(page);
    let asked = 0;
    await page.route(/data\/local-roads\.geojson/, (route) => route.fulfill({ json: ROADS }));
    await page.route(/data\/local-paths\.geojson/, (route) => (fails(++asked) ? route.abort() : route.fulfill({ json: PATHS })));
    // Every text the chip ever shows, however briefly.
    await page.addInitScript(() => {
      window.__chipTexts = [];
      new MutationObserver(() => {
        const chip = document.querySelector('[data-live-field="distance"]');
        if (chip) window.__chipTexts.push(chip.textContent);
      }).observe(document, { subtree: true, childList: true, characterData: true });
    });
    await page.goto(`/nearby#tree=${FIXTURE_TREE.hashKey}`);
    await expect(page.locator("#inspectorTitle")).toContainText(FIXTURE_TREE.commonName, { timeout: 30_000 });
    return page.locator('[data-live-field="distance"]').first();
  }
  const saidNoRoute = (page) => page.evaluate(() => window.__chipTexts.some((text) => text.includes("No walking route")));

  test("one failed download is tried again and the chip gives the walk", async ({ page }) => {
    const chip = await selectTree(page, (asked) => asked === 1);
    await expect(chip).toContainText(/\bmin\b/, { timeout: 30_000 });
    expect(await saidNoRoute(page)).toBe(false);
  });

  test("while the paths are missing the chip says it is working, and gives the walk once back online", async ({ page }) => {
    let offline = true;
    const chip = await selectTree(page, () => offline);
    await expect.poll(() => stepStatus(page, "paths"), { timeout: 30_000 }).toMatch(/error/);
    await page.waitForFunction(() => state.routingGraphReady === true);
    await expect(chip).toContainText("Working out the walking route\u2026");
    await expect(chip).not.toContainText(/\bmin\b/);
    expect(await saidNoRoute(page)).toBe(false);
    offline = false;
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    await expect(chip).toContainText(/\bmin\b/, { timeout: 30_000 });
    expect(await saidNoRoute(page)).toBe(false);
  });
});
