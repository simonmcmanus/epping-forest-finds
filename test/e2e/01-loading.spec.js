// @ts-check
const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, settleMapIconsAndDraw, waitForUiToSettle } = require("./helpers");

// Resolve a CSS colour the way the page would: through a probe element's computed colour.
const pageColour = (page, css) => page.evaluate((value) => {
  const probe = document.createElement("span");
  probe.style.color = value;
  document.body.appendChild(probe);
  const resolved = getComputedStyle(probe).color;
  probe.remove();
  return resolved;
}, css);
const token = (page, name) => pageColour(page, `var(--${name})`);
const transparent = (page) => pageColour(page, "transparent");

test.describe("Loading experience", () => {
  test.beforeEach(async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
  });

  test("shows the loading overlay at startup before interactive data arrives", async ({ page }) => {
    // The map shell is interactive before the full locations batch completes, so delaying a
    // location file must leave the progress strip visible without blocking the map underneath.
    let releasePlaces;
    const placesReleased = new Promise((resolve) => { releasePlaces = resolve; });
    await page.route("**/data/local-landmarks-food.geojson", async (route) => {
      await placesReleased;
      await route.continue();
    });
    await page.goto("/nearby");
    await expect(page.locator("#loadingOverlay")).toBeVisible();
    await expect(page.locator("#loadingOverlay")).toHaveClass(/inline/);
    await expect(page.locator("#mapCanvas")).toBeVisible();
    releasePlaces();
  });

  test("allows browser zoom: the viewport does not disable pinch-zoom, and the map keeps its own touch gestures", async ({ page }) => {
    await page.goto("/nearby");
    const viewport = page.locator('meta[name="viewport"]');
    await expect(viewport).toHaveCount(1);
    const settings = Object.fromEntries((await viewport.getAttribute("content")).split(",")
      .map((part) => part.trim().split("=")));
    expect(settings["maximum-scale"]).toBeUndefined();
    expect(settings["user-scalable"]).not.toBe("no");
    await expect(page.locator("#mapCanvas")).toHaveCSS("touch-action", "none");
  });

  // The page cannot be pinch-zoomed or double-tap-zoomed by the browser (the app handles two fingers itself), but
  // it still scrolls and taps: only the pan values are allowed on the page, never the zoom ones.
  test("the page allows touch panning but not the browser's pinch or double-tap zoom", async ({ page }) => {
    await page.goto("/nearby");
    for (const selector of ["html", "body"]) {
      await expect(page.locator(selector)).toHaveCSS("touch-action", "pan-x pan-y");
    }
    await expect(page.locator("#mapCanvas")).toHaveCSS("touch-action", "none");
    // Two fingers moving anywhere on the page are not left to the browser to zoom with.
    const prevented = await page.evaluate(() => {
      const touch = (id, x) => new Touch({ identifier: id, target: document.body, clientX: x, clientY: 200 });
      const event = new TouchEvent("touchmove", {
        bubbles: true, cancelable: true, touches: [touch(1, 100), touch(2, 200)],
      });
      document.body.dispatchEvent(event);
      return event.defaultPrevented;
    });
    expect(prevented).toBe(true);
  });

  test("a one-finger swipe still scrolls the inspector list with the page zoom locked", async ({ browser }) => {
    const context = await browser.newContext({ hasTouch: true, isMobile: true, viewport: { width: 393, height: 851 },
      serviceWorkers: "block", storageState: test.info().project.use.storageState });
    const page = await context.newPage();
    await skipOnboarding(page);
    await mockCowApi(page);
    await page.goto("/nearby?radius=30");
    await page.waitForFunction(() => typeof state !== "undefined" && state.dataLoaded === true);
    await waitForUiToSettle(page);
    const scroll = page.locator(".inspector-scroll");
    await expect.poll(() => scroll.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeGreaterThan(100);
    const box = await scroll.boundingBox();
    const session = await context.newCDPSession(page);
    const x = Math.round(box.x + box.width / 2);
    const y = Math.round(box.y + box.height * 0.7);
    const touch = (type, dy) => session.send("Input.dispatchTouchEvent", {
      type, touchPoints: type === "touchEnd" ? [] : [{ x, y: y + dy, id: 1 }],
    });
    await touch("touchStart", 0);
    for (let dy = -20; dy >= -240; dy -= 20) await touch("touchMove", dy);
    await touch("touchEnd", 0);
    await expect.poll(() => scroll.evaluate((el) => el.scrollTop)).toBeGreaterThan(20);
    await context.close();
  });

  test("shows the High Beach map while location is still being requested", async ({ page }) => {
    await page.addInitScript(() => {
      // Leave the browser request unresolved to model an unanswered first-run permission prompt.
      // The map should still reveal at its fallback origin instead of waiting for the GPS branch.
      navigator.geolocation.getCurrentPosition = () => {};
    });
    await page.goto("/nearby");
    await page.waitForFunction(() => state.userLocation?.isDefault === true);
    await expect(page.locator("#mapCanvas")).toBeVisible();
    await expect(page.locator("#loadingOverlay")).toHaveClass(/inline/);
  });

  test("loading indicators use clear artwork and respect reduced motion", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.route("**/data/**/*.json", route => route.abort());
    await page.goto("/nearby");
    const indicators = await page.evaluate(async () => {
      setLoadStep("trees", "loading");
      setLoadStep("places", "done");
      const loading = document.querySelector('[data-load-step="trees"] .step-icon');
      const done = document.querySelector('[data-load-step="places"] .step-icon');
      const spinner = getComputedStyle(loading, "::before");
      const tick = getComputedStyle(done, "::after");
      const urls = [spinner.backgroundImage, tick.backgroundImage].map(value => value.match(/url\(["']?(.*?)["']?\)/)?.[1]);
      const decoded = await Promise.all(urls.map(async url => {
        if (!url) return false;
        const img = new Image(); img.src = url; await img.decode();
        return img.naturalWidth > 0;
      }));
      return { decoded, animation: spinner.animationName, width: parseFloat(tick.width), background: getComputedStyle(done).backgroundColor };
    });
    expect(indicators.decoded).toEqual([true, true]);
    expect(indicators.animation).toBe("none");
    expect(indicators.width).toBeGreaterThanOrEqual(20);
    expect(indicators.background).toBe(await transparent(page));
  });

  test("overlay dismisses automatically after all steps complete", async ({ page }) => {
    await page.goto("/nearby");
    await expect(page.locator("#loadingOverlay")).toBeHidden();
  });

  test("map canvas is visible once loading completes", async ({ page }) => {
    await page.goto("/nearby");
    await page.waitForFunction(() => { const el = document.getElementById("loadingOverlay"); return !el || el.hidden === true; }, { timeout: 30_000 });
    await expect(page.locator("#mapCanvas")).toBeVisible();
  });

  test("opens Map setup while tree chunks are still downloading", async ({ page }) => {
    // Hold the tree chunks until the assertions below have run, rather than for a fixed time.
    let releaseTrees;
    const treesReleased = new Promise((resolve) => { releaseTrees = resolve; });
    await page.route("**/data/trees/chunk-*.json", async (route) => {
      await treesReleased;
      await route.continue();
    });
    await page.goto("/app#filters");

    await page.waitForFunction(() => document.getElementById("loadingOverlay")?.classList.contains("inline"));
    await expect(page.locator("#onboardingOverlay")).toBeVisible();
    await expect(page.getByRole("heading", { name: "What would you like to see?" })).toBeVisible();
    await expect(page.locator('[data-load-step="trees"]')).toHaveClass(/loading/);
    await expect(page.locator("#mapCanvas")).toBeVisible();
    releaseTrees();
  });

  test("falls back to the full tree register when the chunked index cannot be fetched", async ({ page }) => {
    await page.route("**/data/trees/index.json", (route) => route.fulfill({ status: 500, body: "unavailable" }));
    await page.route("**/Veteran_Tree_Register*.json", (route) => route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({ trees: [{ id: "fallback-1", location: { wgs84: { latitude: 51.6465, longitude: 0.0545 } } }] }),
    }));
    await page.goto("/nearby");
    await expect(page.locator('[data-load-step="trees"]')).toHaveClass(/done/);
    await expect(page.locator("[data-step-count='trees']")).toHaveText("1");
  });

  test("the map still opens when every tree download fails", async ({ page }) => {
    await page.route("**/data/trees/**", (route) => route.abort());
    await page.route("**/Veteran_Tree_Register*.json", (route) => route.abort());
    await page.goto("/nearby");
    await expect(page.locator('[data-load-step="trees"]')).toHaveClass(/error/);
    await expect(page.locator("#mapCanvas")).toBeVisible();
    await expect(page.locator('[data-load-step="places"]')).toHaveClass(/done/);
  });

  test("cows step completes with fixture data count", async ({ page }) => {
    await page.goto("/nearby");
    await page.waitForFunction(() => { const el = document.getElementById("loadingOverlay"); return !el || el.hidden === true; }, { timeout: 30_000 });
    // The fixture has 2 cows; the step-count badge should reflect that
    await expect(page.locator("[data-step-count='cows']")).toContainText("2");
  });

  test("installs as Epping Forest Finds with the homepage's oak as its logo", async ({ page, request }) => {
    await page.goto("/nearby");
    await expect(page.locator(".loading-logo")).toBeVisible();

    // The name a phone puts under the home screen icon: the manifest's short_name on
    // Android, the apple-mobile-web-app-title meta on iOS.
    const manifestHref = await page.locator('link[rel="manifest"]').getAttribute("href");
    const manifest = await (await request.get(new URL(manifestHref, page.url()).href)).json();
    expect(manifest.name).toBe("Epping Forest Finds");
    expect(manifest.short_name).toBe("Epping Forest Finds");
    await expect(page.locator('meta[name="apple-mobile-web-app-title"]')).toHaveAttribute("content", "Epping Forest Finds");

    // Every home screen icon loads at the size it declares.
    for (const icon of manifest.icons) {
      const size = await page.evaluate(async (src) => {
        const img = new Image();
        img.src = src;
        await img.decode();
        return `${img.naturalWidth}x${img.naturalHeight}`;
      }, new URL(icon.src, page.url()).href);
      expect(size).toBe(icon.sizes);
    }

    // The app's logo is the same oak the homepage shows top left.
    const bytesOf = async (src) => (await request.get(new URL(src, page.url()).href)).body();
    const appLogo = await bytesOf(await page.locator(".loading-logo").getAttribute("src"));
    await page.goto("/");
    const homepageMark = await bytesOf(await page.locator(".brand-mark").getAttribute("src"));
    expect(appLogo.equals(homepageMark)).toBe(true);
  });

  test("snapshot: map ready state", async ({ page }) => {
    await page.route("**/api/community/overlay", (route) => route.abort("failed")); // pre-feature pixels: the overlay never lands, so no tree carries the cue
    await page.goto("/nearby");
    await page.waitForFunction(() => { const el = document.getElementById("loadingOverlay"); return !el || el.hidden === true; }, { timeout: 30_000 });
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("map-ready.png", { fullPage: false });
  });
});

test.describe("version badge", () => {
  test.use({ serviceWorkers: "allow" });
  test.beforeEach(async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
  });

  test("overlay does not show a version badge", async ({ page }) => {
    await page.goto("/nearby");
    // The old badge was filled once the service worker was ready and the versioned caches
    // existed, so wait for that condition; otherwise the absence check could pass too early.
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.waitForFunction(async () => (await caches.keys()).some((key) => /forest-finds-(dev-)?(app|data)-v\d+/.test(key)));
    await expect(page.locator("#loadingOverlay")).not.toContainText(/\bv\d+\b/);
    await expect(page.locator("#sw-version")).toHaveCount(0);
  });
});
