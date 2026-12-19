// @ts-check
const { test, expect } = require("@playwright/test");
const { useSourcePlaces, skipOnboarding, mockCowApi, settleMapIconsAndDraw, waitForUiToSettle } = require("./helpers");

// These specs serve their own fixtures for the place source files, so the loader reads those, not the boot file.
test.beforeEach(async ({ page }) => { await useSourcePlaces(page); });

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

  test("while data loads the progress bar never covers the map or nav, and tapping still works", async ({ page }) => {
    let releasePlaces;
    const placesReleased = new Promise((resolve) => { releasePlaces = resolve; });
    await page.route("**/data/local-landmarks-food.geojson", async (route) => {
      await placesReleased;
      await route.continue();
    });
    await page.goto("/nearby");
    const overlay = page.locator("#loadingOverlay");
    await expect(overlay).toBeVisible();
    const box = await overlay.boundingBox();
    expect(box.height).toBeLessThanOrEqual(4);
    await expect(overlay).toHaveCSS("pointer-events", "none");
    const covered = await page.evaluate(() => {
      const overlayEl = document.getElementById("loadingOverlay");
      const nav = document.getElementById("settingsToggle");
      const navRect = nav.getBoundingClientRect();
      const points = [
        [innerWidth / 2, innerHeight / 2],
        [navRect.left + navRect.width / 2, navRect.top + navRect.height / 2]
      ];
      return points.map(([x, y]) => overlayEl.contains(document.elementFromPoint(x, y)));
    });
    expect(covered).toEqual([false, false]);
    await page.locator("#settingsToggle").click();
    await expect(page).toHaveURL(/settings/);
    releasePlaces();
  });

  test("in an installed or native launch the progress bar still never covers the map or nav", async ({ page }) => {
    await page.addInitScript(() => {
      window.Capacitor = { isNativePlatform: () => true, getPlatform: () => "android" };
      const original = window.matchMedia.bind(window);
      window.matchMedia = (query) => (/display-mode:\s*standalone/.test(query)
        ? { ...original("all"), matches: true, media: query }
        : original(query));
    });
    let releasePlaces;
    const placesReleased = new Promise((resolve) => { releasePlaces = resolve; });
    await page.route("**/data/local-landmarks-food.geojson", async (route) => {
      await placesReleased;
      await route.continue();
    });
    await page.goto("/nearby");
    const overlay = page.locator("#loadingOverlay");
    await expect(overlay).toBeVisible();
    expect((await overlay.boundingBox()).height).toBeLessThanOrEqual(4);
    await expect(overlay).toHaveCSS("pointer-events", "none");
    await page.locator("#settingsToggle").click();
    await expect(page).toHaveURL(/settings/);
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

  test("installs as Forest Finds with the homepage's oak as its logo", async ({ page, request }) => {
    await page.goto("/nearby");
    await expect(page.locator(".loading-logo")).toBeVisible();

    // The name a phone puts under the home screen icon: the manifest's short_name on
    // Android, the apple-mobile-web-app-title meta on iOS.
    const manifestHref = await page.locator('link[rel="manifest"]').getAttribute("href");
    const manifest = await (await request.get(new URL(manifestHref, page.url()).href)).json();
    expect(manifest.name).toBe("Forest Finds");
    expect(manifest.short_name).toBe("Forest Finds");
    await expect(page.locator('meta[name="apple-mobile-web-app-title"]')).toHaveAttribute("content", "Forest Finds");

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

  test("snapshot: boot loading state, inline progress over the map shell", async ({ page }) => {
    // Hold a data file so the overlay stays in its inline boot state for the screenshot.
    let releasePlaces;
    const placesReleased = new Promise((resolve) => { releasePlaces = resolve; });
    await page.route("**/data/local-landmarks-food.geojson", async (route) => {
      await placesReleased;
      await route.continue();
    });
    await page.clock.setFixedTime(new Date("2026-06-15T10:00:00Z"));
    await page.route("**/api/community/overlay", (route) => route.abort("failed"));
    await page.goto("/nearby");
    await expect(page.locator("#loadingOverlay")).toBeVisible();
    await expect(page.locator("#loadingOverlay")).toHaveClass(/inline/);
    await expect(page.locator("#mapCanvas")).toBeVisible();
    await expect(page.locator('[data-load-step="places"]')).not.toHaveClass(/done/);
    // Wait for exactly the steps that can finish while places is held. Forest also waits on the
    // place sources, so it stays pending with places; every other step must be done or failed.
    await page.waitForFunction(() => {
      const steps = [...document.querySelectorAll("[data-load-step]")];
      const rest = steps.filter((el) => !["places", "forest"].includes(el.dataset.loadStep));
      if (!rest.length || !rest.every((el) => /\b(done|error)\b/.test(el.className))) return false;
      const expected = Math.round((rest.length / steps.length) * 100);
      return document.querySelector('[role="progressbar"]')?.getAttribute("aria-valuenow") === String(expected);
    }, null, { timeout: 30_000 });
    await expect(page.locator('[data-load-step="places"]')).not.toHaveClass(/done/);
    await expect(page.locator('[data-load-step="forest"]')).not.toHaveClass(/done/);
    // Then confirm the strip has rested (unchanged across 30 frames) before the capture.
    await page.waitForFunction(() => {
      const now = document.querySelector('[role="progressbar"]')?.getAttribute("aria-valuenow");
      const same = now === window.__bootProgress;
      window.__bootProgress = now;
      window.__bootProgressFrames = same ? (window.__bootProgressFrames || 0) + 1 : 0;
      return window.__bootProgressFrames >= 30;
    }, null, { polling: "raf" });
    await waitForUiToSettle(page);
    await expect(page.locator("#loadingOverlay")).toHaveClass(/inline/);
    await expect(page).toHaveScreenshot("boot-loading-inline.png", { fullPage: false });
    releasePlaces();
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
  test("the loading overlay is a named group whose progress bar and steps expose their state to screen readers", async ({ page }) => {
    let releasePlaces;
    const placesReleased = new Promise((resolve) => { releasePlaces = resolve; });
    await page.route("**/data/boot-places.json", async (route) => {
      await placesReleased;
      await route.continue();
    });
    await page.goto("/nearby");
    await expect(page.locator("#loadingOverlay")).toBeVisible();
    await expect(page.getByRole("group", { name: "Loading map data" })).toBeVisible();
    // Not a live region: each step's hidden "done" text would otherwise be read out as a stray fragment.
    await expect(page.locator("#loadingOverlay")).not.toHaveAttribute("aria-live", /.*/);
    const bar = page.getByRole("progressbar", { name: "Loading progress" });
    await expect(bar).toHaveAttribute("aria-valuemin", "0");
    await expect(bar).toHaveAttribute("aria-valuemax", "100");
    await expect(bar).toHaveAttribute("aria-valuenow", /^\d+$/);
    const finished = page.locator(".loading-step.done").first();
    await expect(finished).toBeVisible();
    await expect(finished).toContainText("done");
    expect(Number(await bar.getAttribute("aria-valuenow"))).toBeGreaterThan(0);
    await expect(page.locator('[data-load-step="places"]')).not.toContainText("done");
    releasePlaces();
  });
});
